#!/usr/bin/env python3
"""VitalSense Pro - ML prediction service (Flask).

Serves the trained scikit-learn models on port 9100.

Endpoints
---------
GET  /                 service banner
GET  /health           service status + loaded models
GET  /metrics          evaluation metrics (?disease=diabetes|heart_disease)
POST /predict          predict a single disease
POST /predict/all      predict diabetes and heart disease from one payload

Every prediction is produced by ``model.predict_proba()`` on a serialised
Random Forest - never by heuristics, never by a language model. If the model
artifacts are missing the service answers 503 and tells the operator to run
``python train_model.py``; it never fabricates a probability.
"""

from __future__ import annotations

import json
import logging
import os
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

import joblib
import numpy as np
from flask import Flask, jsonify, request
from werkzeug.exceptions import HTTPException

# Make the package importable no matter where the script is launched from.
sys.path.insert(0, str(Path(__file__).resolve().parent))

from utils.dataset_generator import (  # noqa: E402
    DIABETES,
    DISEASE_LABELS,
    FEATURE_ORDER,
    HEART_DISEASE,
)
from utils.preprocessing import (  # noqa: E402
    DISCLAIMER,
    RISK_THRESHOLDS,
    ValidationError,
    classify_risk,
    explain_contributors,
    resolve_disease_key,
    to_percent,
    validate_payload,
)

BASE_DIR = Path(__file__).resolve().parent
MODEL_ROOT = Path(os.environ.get("ML_MODEL_DIR", BASE_DIR / "model"))

SERVICE_NAME = "vitalsense-ml-service"
SERVICE_VERSION = "1.0.0"

DEFAULT_PORT = int(os.environ.get("ML_PORT", "9100"))
DEFAULT_HOST = os.environ.get("ML_HOST", "127.0.0.1")

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)-7s %(name)s | %(message)s",
)
logger = logging.getLogger(SERVICE_NAME)

app = Flask(__name__)

# Keep dictionaries in the order they were built: the ``features`` map echoes
# the model's exact feature order, which callers rely on.
app.json.sort_keys = False


# ---------------------------------------------------------------------------
# Model registry
# ---------------------------------------------------------------------------
class ModelBundle:
    """A disease model plus its scaler and persisted metadata."""

    def __init__(self, disease_key: str, directory: Path) -> None:
        self.disease_key = disease_key
        self.disease = DISEASE_LABELS[disease_key]
        self.directory = directory
        self.model = None
        self.scaler = None
        self.metrics: Dict[str, Any] = {}
        self.features: List[str] = list(FEATURE_ORDER[disease_key])
        self.feature_importance: List[Dict[str, Any]] = []
        self.model_used = "not-loaded"
        self.model_label = "not-loaded"
        self.loaded = False
        self.error: Optional[str] = None
        self.load()

    def load(self) -> None:
        try:
            self.model = joblib.load(self.directory / "model.joblib")
            self.scaler = joblib.load(self.directory / "scaler.joblib")
            self.metrics = self._read_json("metrics.json")
            feature_names = self._read_json("feature_names.json")
            importance = self._read_json("feature_importance.json")
        except FileNotFoundError as exc:
            self.error = (
                f"Model artifacts for '{self.disease_key}' were not found "
                f"({exc.filename}). Run 'python train_model.py' in the "
                "ml-service folder first."
            )
            logger.error("[%s] %s", self.disease_key, self.error)
            return
        except Exception as exc:  # pragma: no cover - defensive
            self.error = f"Failed to load '{self.disease_key}' artifacts: {exc}"
            logger.exception("[%s] %s", self.disease_key, self.error)
            return

        self.features = list(feature_names.get("features", self.features))
        self.feature_importance = list(importance.get("features", []))
        self.model_used = type(self.model).__name__
        self.model_label = self.metrics.get(
            "deployedModelLabel", self.model_used
        )
        self.loaded = True

        if self.model.n_features_in_ != len(self.features):
            self.loaded = False
            self.error = (
                f"Feature mismatch for '{self.disease_key}': model expects "
                f"{self.model.n_features_in_}, metadata lists "
                f"{len(self.features)}."
            )
            logger.error("[%s] %s", self.disease_key, self.error)

    def _read_json(self, name: str) -> Dict[str, Any]:
        with (self.directory / name).open(encoding="utf-8") as handle:
            return json.load(handle)

    # -- helpers ----------------------------------------------------------
    @property
    def deployed_metrics(self) -> Dict[str, Any]:
        if not self.metrics:
            return {}
        return self.metrics.get("models", {}).get(
            self.metrics.get("deployedModel", ""), {}
        )

    def summary(self) -> Dict[str, Any]:
        metrics = self.deployed_metrics
        return {
            "diseaseKey": self.disease_key,
            "disease": self.disease,
            "loaded": self.loaded,
            "error": self.error,
            "modelUsed": self.model_used,
            "modelLabel": self.model_label,
            "featureCount": len(self.features),
            "features": self.features,
            "trainedAt": self.metrics.get("trainedAt"),
            "testAccuracy": metrics.get("accuracy"),
            "testF1Score": metrics.get("f1Score"),
        }


MODEL_REGISTRY: Dict[str, ModelBundle] = {
    DIABETES: ModelBundle(DIABETES, MODEL_ROOT / DIABETES),
    HEART_DISEASE: ModelBundle(HEART_DISEASE, MODEL_ROOT / HEART_DISEASE),
}


class ServiceUnavailableError(RuntimeError):
    """Raised when a model needed for a request is not loaded."""


# ---------------------------------------------------------------------------
# Prediction core
# ---------------------------------------------------------------------------
def run_prediction(payload: Any, disease_key: str) -> Dict[str, Any]:
    """Validate, vectorise and score one disease. Raises on any failure."""
    disease_key = resolve_disease_key(disease_key)
    bundle = MODEL_REGISTRY[disease_key]

    if not bundle.loaded:
        raise ServiceUnavailableError(
            bundle.error
            or f"Model for '{disease_key}' is not available."
        )

    prepared = validate_payload(payload, disease_key)

    vector = np.asarray([prepared["vector"]], dtype=float)
    scaled = bundle.scaler.transform(vector)
    probability_raw = float(bundle.model.predict_proba(scaled)[0, 1])

    if not np.isfinite(probability_raw):
        raise RuntimeError("Model returned a non-finite probability.")

    probability_percent = to_percent(probability_raw)
    risk_level = classify_risk(probability_percent)
    contributing = explain_contributors(
        disease_key, prepared["features"], probability_percent
    )

    return {
        "disease": bundle.disease,
        "diseaseKey": disease_key,
        "probability": probability_percent,
        "probabilityRaw": round(probability_raw, 6),
        "riskLevel": risk_level,
        "contributingFactors": contributing,
        "modelUsed": bundle.model_used,
        "modelLabel": bundle.model_label,
        "featureImportance": bundle.feature_importance,
        "features": prepared["features"],
        "defaultedFields": prepared["defaulted"],
        "dataCompleteness": prepared["dataCompleteness"],
        "riskThresholds": dict(RISK_THRESHOLDS),
        "disclaimer": DISCLAIMER,
    }


# ---------------------------------------------------------------------------
# Error handling
# ---------------------------------------------------------------------------
def _error_payload(status: int, error: str, details: Optional[List[str]] = None,
                   hint: Optional[str] = None) -> Dict[str, Any]:
    body: Dict[str, Any] = {
        "statusCode": status,
        "error": error,
        "service": SERVICE_NAME,
        "timestamp": datetime.now(timezone.utc).isoformat(timespec="seconds"),
    }
    if details:
        body["details"] = details
    if hint:
        body["hint"] = hint
    return body


@app.errorhandler(ValidationError)
def handle_validation_error(exc: ValidationError):
    return jsonify(_error_payload(400, exc.message, exc.details)), 400


@app.errorhandler(ServiceUnavailableError)
def handle_service_unavailable(exc: ServiceUnavailableError):
    return (
        jsonify(
            _error_payload(
                503,
                "Prediction model unavailable.",
                [str(exc)],
                "Run 'python train_model.py' inside the ml-service folder, "
                "then restart this service.",
            )
        ),
        503,
    )


@app.errorhandler(HTTPException)
def handle_http_exception(exc: HTTPException):
    return (
        jsonify(
            _error_payload(
                exc.code or 500,
                exc.name or "Request failed",
                [exc.description] if exc.description else None,
            )
        ),
        exc.code or 500,
    )


@app.errorhandler(Exception)
def handle_unexpected_error(exc: Exception):
    logger.exception("Unhandled error: %s", exc)
    return (
        jsonify(
            _error_payload(500, "Internal server error while processing the request.")
        ),
        500,
    )


def _json_body() -> Dict[str, Any]:
    """Parse the request body, tolerating an empty body."""
    raw = request.get_data(cache=True, as_text=True)
    if not raw or not raw.strip():
        return {}
    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError as exc:
        raise ValidationError(
            "Request body is not valid JSON.", [f"Parser error: {exc.msg}"]
        ) from exc
    if not isinstance(parsed, dict):
        raise ValidationError(
            "Request body must be a JSON object.",
            [f"Received a JSON {type(parsed).__name__}; expected an object "
             "holding the patient's measurements."],
        )
    return parsed


# ---------------------------------------------------------------------------
# Routes
# ---------------------------------------------------------------------------
@app.get("/")
def index():
    return jsonify(
        {
            "service": SERVICE_NAME,
            "version": SERVICE_VERSION,
            "status": "ok",
            "endpoints": [
                "GET /health",
                "GET /metrics?disease=diabetes|heart_disease",
                "POST /predict",
                "POST /predict/all",
            ],
            "disclaimer": DISCLAIMER,
        }
    )


@app.get("/health")
def health():
    models = {
        key: {
            "loaded": bundle.loaded,
            "error": bundle.error,
            "modelUsed": bundle.model_used,
            "featureCount": len(bundle.features),
            "trainedAt": bundle.metrics.get("trainedAt"),
        }
        for key, bundle in MODEL_REGISTRY.items()
    }
    all_loaded = all(entry["loaded"] for entry in models.values())
    return jsonify(
        {
            "status": "ok" if all_loaded else "degraded",
            "service": SERVICE_NAME,
            "version": SERVICE_VERSION,
            "readyForPredictions": all_loaded,
            "models": models,
            "pythonVersion": sys.version.split()[0],
            "timestamp": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        }
    )


@app.get("/metrics")
def metrics():
    requested = request.args.get("disease")
    if requested is None:
        payload = {
            key: bundle.metrics for key, bundle in MODEL_REGISTRY.items()
        }
        return jsonify(
            {
                "service": SERVICE_NAME,
                "deployedModel": "random_forest",
                "metrics": payload,
                "dataNotice": (
                    "Synthetic datasets generated for pipeline demonstration. "
                    "Not clinically validated."
                ),
            }
        )

    disease_key = resolve_disease_key(requested)
    bundle = MODEL_REGISTRY[disease_key]
    if not bundle.metrics:
        return (
            jsonify(
                _error_payload(
                    404,
                    f"No metrics available for '{disease_key}'.",
                    [bundle.error or "Model artifacts not found."],
                    "Run 'python train_model.py' inside the ml-service folder.",
                )
            ),
            404,
        )
    return jsonify(bundle.metrics)


@app.post("/predict")
def predict():
    body = _json_body()
    disease_key = body.get("diseaseKey") or body.get("disease")
    if not disease_key:
        raise ValidationError(
            "A disease key is required.",
            ["Send 'diseaseKey' as 'diabetes' or 'heart_disease'."],
        )
    result = run_prediction(body, disease_key)
    result["generatedAt"] = datetime.now(timezone.utc).isoformat(
        timespec="seconds"
    )
    return jsonify(result)


@app.post("/predict/all")
def predict_all():
    body = _json_body()
    predictions = [
        run_prediction(body, DIABETES),
        run_prediction(body, HEART_DISEASE),
    ]
    return jsonify(
        {
            "predictions": predictions,
            "batchSize": len(predictions),
            "riskThresholds": dict(RISK_THRESHOLDS),
            "disclaimer": DISCLAIMER,
            "generatedAt": datetime.now(timezone.utc).isoformat(
                timespec="seconds"
            ),
        }
    )


# ---------------------------------------------------------------------------
# PaddleOCR (optional local OCR engine, initialized once)
# ---------------------------------------------------------------------------
_OCR_ENGINE = None
_OCR_LOAD_ERROR = None


def _get_ocr_engine():
    global _OCR_ENGINE, _OCR_LOAD_ERROR
    if _OCR_ENGINE is not None:
        return _OCR_ENGINE
    if _OCR_LOAD_ERROR is not None:
        return None
    try:
        from paddleocr import PaddleOCR  # type: ignore
        _OCR_ENGINE = PaddleOCR(use_angle_cls=True, lang="en", show_log=False)
        return _OCR_ENGINE
    except Exception as exc:  # pragma: no cover - optional dependency
        _OCR_LOAD_ERROR = str(exc)
        logger.warning("PaddleOCR unavailable: %s", _OCR_LOAD_ERROR)
        return None


def _reconstruct_ocr_rows(lines):
    """Group PaddleOCR cell detections into horizontal rows sorted left-to-right."""
    if not lines:
        return ""

    items = []
    for item in lines:
        box = item.get("box")
        text = str(item.get("text") or "").strip()
        if not text:
            continue
        if box and len(box) >= 4:
            ys = [pt[1] for pt in box]
            xs = [pt[0] for pt in box]
            y_center = sum(ys) / len(ys)
            height = max(ys) - min(ys)
            x_left = min(xs)
        else:
            y_center = 0.0
            height = 12.0
            x_left = 0.0
        items.append({"text": text, "y": y_center, "h": max(height, 4.0), "x": x_left})

    items.sort(key=lambda d: d["y"])

    rows = []
    for item in items:
        placed = False
        for row in rows:
            row_y = sum(r["y"] for r in row) / len(row)
            row_h = sum(r["h"] for r in row) / len(row)
            tolerance = max(row_h, item["h"]) * 0.55
            if abs(item["y"] - row_y) <= tolerance:
                row.append(item)
                placed = True
                break
        if not placed:
            rows.append([item])

    reconstructed_lines = []
    for row in rows:
        row.sort(key=lambda d: d["x"])
        reconstructed_lines.append(" ".join(d["text"] for d in row))

    return "\n".join(reconstructed_lines)


@app.post("/ocr")
def run_ocr():
    engine = _get_ocr_engine()
    if engine is None:
        return jsonify({
            "error": "PaddleOCR is not available in this environment.",
            "details": _OCR_LOAD_ERROR or "paddleocr not installed",
        }), 503

    raw_bytes = None
    if "file" in request.files:
        raw_bytes = request.files["file"].read()
    elif request.data:
        raw_bytes = request.data

    if not raw_bytes:
        return jsonify({"error": "No image bytes provided."}), 400

    try:
        import cv2  # type: ignore
        import numpy as np  # type: ignore

        arr = np.frombuffer(raw_bytes, dtype=np.uint8)
        img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
        if img is None:
            return jsonify({"error": "Invalid or unsupported image data."}), 400

        result = engine.ocr(img, cls=True)
        lines = []
        confidences = []
        if result and isinstance(result, list):
            for page in result:
                if not page:
                    continue
                for entry in page:
                    if not entry or len(entry) < 2:
                        continue
                    box = entry[0]
                    text_val, conf = entry[1]
                    text_str = str(text_val or "").strip()
                    if not text_str:
                        continue
                    conf_num = float(conf) if conf is not None else None
                    if conf_num is not None:
                        confidences.append(conf_num)
                    lines.append({
                        "text": text_str,
                        "confidence": round(conf_num, 4) if conf_num is not None else None,
                        "box": box,
                    })

        full_text = _reconstruct_ocr_rows(lines)
        avg_conf = round(sum(confidences) / len(confidences), 4) if confidences else None
        return jsonify({
            "engine": "paddleocr",
            "text": full_text,
            "lines": lines,
            "confidence": avg_conf,
        })
    except Exception as exc:
        logger.exception("PaddleOCR processing failed")
        return jsonify({"error": "OCR processing failed.", "details": str(exc)}), 500


# ---------------------------------------------------------------------------
# Entry point
# ---------------------------------------------------------------------------
def main() -> None:
    loaded = [key for key, b in MODEL_REGISTRY.items() if b.loaded]
    logger.info(
        "%s v%s starting on %s:%s (models loaded: %s)",
        SERVICE_NAME,
        SERVICE_VERSION,
        DEFAULT_HOST,
        DEFAULT_PORT,
        ", ".join(loaded) if loaded else "none",
    )
    if not loaded:
        logger.warning(
            "No model artifacts loaded - run 'python train_model.py' first."
        )
    app.run(
        host=DEFAULT_HOST,
        port=DEFAULT_PORT,
        debug=os.environ.get("ML_DEBUG", "0") == "1",
        threaded=True,
        use_reloader=False,
    )


if __name__ == "__main__":
    main()
