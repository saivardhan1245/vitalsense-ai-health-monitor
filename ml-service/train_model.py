#!/usr/bin/env python3
"""VitalSense Pro - model training pipeline.

For each disease (diabetes, heart_disease) this script:

1. Generates the clinically informed synthetic dataset (4,000 records,
   fixed seed -> fully reproducible).
2. Performs a stratified 80/20 train-test split.
3. Fits a ``StandardScaler`` on the training split only and applies it to both
   splits (scaler is persisted next to the model so serving uses the exact
   same transformation).
4. Trains three class-weight-balanced classifiers:
   * Logistic Regression
   * Decision Tree      (max_depth=7)
   * Random Forest      (n_estimators=300, max_depth=9)  <- deployed model
5. Evaluates accuracy / precision / recall / F1 (plus ROC-AUC and the
   confusion matrix) on the held-out test split and prints a comparison table.
6. Serialises under ``model/<disease_key>/``:
   model.joblib, scaler.joblib, metrics.json, feature_names.json,
   feature_importance.json (sorted descending).

Usage
-----
    python train_model.py                  # both diseases, 4000 records, seed 42
    python train_model.py --samples 4000 --seed 42
    python train_model.py --disease diabetes

NOTE: the datasets are synthetic and exist to demonstrate the ML pipeline.
They do not represent clinical data and no real-world diagnostic performance
should be inferred from the reported metrics.
"""

from __future__ import annotations

import argparse
import json
import platform
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List

import joblib
import numpy as np
import sklearn
from sklearn.ensemble import RandomForestClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (
    accuracy_score,
    confusion_matrix,
    f1_score,
    precision_score,
    recall_score,
    roc_auc_score,
)
from sklearn.model_selection import train_test_split
from sklearn.preprocessing import StandardScaler
from sklearn.tree import DecisionTreeClassifier

# Make the package importable no matter where the script is launched from.
sys.path.insert(0, str(Path(__file__).resolve().parent))

from utils import dataset_generator  # noqa: E402
from utils.dataset_generator import (  # noqa: E402
    DEFAULT_SAMPLES,
    DEFAULT_SEED,
    DIABETES,
    DISEASE_LABELS,
    FEATURE_ORDER,
    HEART_DISEASE,
)
from utils.preprocessing import FEATURE_META  # noqa: E402

BASE_DIR = Path(__file__).resolve().parent
MODEL_ROOT = BASE_DIR / "model"

DEPLOYED_MODEL_KEY = "random_forest"

MODEL_DESCRIPTIONS: Dict[str, Dict[str, Any]] = {
    "logistic_regression": {
        "label": "Logistic Regression",
        "hyperparameters": {
            "solver": "lbfgs",
            "max_iter": 2000,
            "class_weight": "balanced",
        },
    },
    "decision_tree": {
        "label": "Decision Tree",
        "hyperparameters": {
            "max_depth": 7,
            "class_weight": "balanced",
            "criterion": "gini",
        },
    },
    "random_forest": {
        "label": "Random Forest",
        "hyperparameters": {
            "n_estimators": 300,
            "max_depth": 9,
            "class_weight": "balanced",
            "criterion": "gini",
        },
    },
}


# ---------------------------------------------------------------------------
# Model construction
# ---------------------------------------------------------------------------
def build_models(seed: int) -> Dict[str, Any]:
    """Return the three classifiers, all class-weight balanced."""
    return {
        "logistic_regression": LogisticRegression(
            solver="lbfgs",
            max_iter=2000,
            class_weight="balanced",
            random_state=seed,
        ),
        "decision_tree": DecisionTreeClassifier(
            max_depth=7,
            class_weight="balanced",
            random_state=seed,
        ),
        "random_forest": RandomForestClassifier(
            n_estimators=300,
            max_depth=9,
            class_weight="balanced",
            random_state=seed,
            n_jobs=-1,
        ),
    }


# ---------------------------------------------------------------------------
# Evaluation
# ---------------------------------------------------------------------------
def _round(value: float) -> float:
    return round(float(value), 4)


def evaluate_model(
    key: str, model: Any, x_test: np.ndarray, y_test: np.ndarray
) -> Dict[str, Any]:
    """Evaluate one fitted model on the held-out test split."""
    predictions = model.predict(x_test)
    probabilities = model.predict_proba(x_test)[:, 1]

    tn, fp, fn, tp = confusion_matrix(y_test, predictions, labels=[0, 1]).ravel()

    return {
        "model": key,
        "label": MODEL_DESCRIPTIONS[key]["label"],
        "hyperparameters": MODEL_DESCRIPTIONS[key]["hyperparameters"],
        "accuracy": _round(accuracy_score(y_test, predictions)),
        "precision": _round(precision_score(y_test, predictions, zero_division=0)),
        "recall": _round(recall_score(y_test, predictions, zero_division=0)),
        "f1Score": _round(f1_score(y_test, predictions, zero_division=0)),
        "rocAuc": _round(roc_auc_score(y_test, probabilities)),
        "macroPrecision": _round(
            precision_score(y_test, predictions, average="macro", zero_division=0)
        ),
        "macroRecall": _round(
            recall_score(y_test, predictions, average="macro", zero_division=0)
        ),
        "macroF1Score": _round(
            f1_score(y_test, predictions, average="macro", zero_division=0)
        ),
        "confusionMatrix": {
            "trueNegative": int(tn),
            "falsePositive": int(fp),
            "falseNegative": int(fn),
            "truePositive": int(tp),
        },
        "testSamples": int(len(y_test)),
    }


# ---------------------------------------------------------------------------
# Serialisation
# ---------------------------------------------------------------------------
def _write_json(path: Path, payload: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8") as handle:
        json.dump(payload, handle, indent=2)
        handle.write("\n")


def save_artifacts(
    disease_key: str,
    out_dir: Path,
    models: Dict[str, Any],
    scaler: StandardScaler,
    metrics: Dict[str, Any],
) -> None:
    """Persist model, scaler and metadata for one disease."""
    out_dir.mkdir(parents=True, exist_ok=True)
    deployed = models[DEPLOYED_MODEL_KEY]

    joblib.dump(deployed, out_dir / "model.joblib", compress=3)
    joblib.dump(scaler, out_dir / "scaler.joblib", compress=3)
    _write_json(out_dir / "metrics.json", metrics)
    _write_json(
        out_dir / "feature_names.json",
        {
            "diseaseKey": disease_key,
            "disease": DISEASE_LABELS[disease_key],
            "features": FEATURE_ORDER[disease_key],
            "featureLabels": {
                name: FEATURE_META[name]["label"] for name in FEATURE_ORDER[disease_key]
            },
        },
    )
    _write_json(
        out_dir / "feature_importance.json",
        {
            "diseaseKey": disease_key,
            "disease": DISEASE_LABELS[disease_key],
            "source": f"{type(deployed).__name__}.feature_importances_ "
                      "(mean decrease in impurity)",
            "note": (
                "Feature importance describes how much the model used each "
                "input when fitting the synthetic training data. It is not "
                "evidence of causation."
            ),
            "features": [
                {
                    "rank": index + 1,
                    "feature": name,
                    "label": FEATURE_META[name]["label"],
                    "importance": round(float(score), 6),
                }
                for index, (name, score) in enumerate(
                    sorted(
                        zip(FEATURE_ORDER[disease_key], deployed.feature_importances_),
                        key=lambda pair: pair[1],
                        reverse=True,
                    )
                )
            ],
        },
    )


# ---------------------------------------------------------------------------
# Training for a single disease
# ---------------------------------------------------------------------------
def train_disease(
    disease_key: str, n_samples: int, seed: int, out_root: Path
) -> Dict[str, Any]:
    features: List[str] = FEATURE_ORDER[disease_key]
    frame = dataset_generator.generate_dataset(
        disease_key, n_samples=n_samples, seed=seed
    )
    dataset_summary = dataset_generator.summarise_dataset(frame, disease_key)

    x = frame[features].to_numpy(dtype=float)
    y = frame[disease_key].to_numpy(dtype=int)

    if len(np.unique(y)) < 2:
        raise RuntimeError(
            f"{disease_key}: generated dataset contains a single class - "
            "cannot train."
        )

    x_train, x_test, y_train, y_test = train_test_split(
        x,
        y,
        test_size=0.2,
        random_state=seed,
        stratify=y,
    )

    scaler = StandardScaler().fit(x_train)
    x_train_scaled = scaler.transform(x_train)
    x_test_scaled = scaler.transform(x_test)

    models = build_models(seed)
    results: Dict[str, Any] = {}
    for key, model in models.items():
        model.fit(x_train_scaled, y_train)
        results[key] = evaluate_model(key, model, x_test_scaled, y_test)

    metrics = {
        "diseaseKey": disease_key,
        "disease": DISEASE_LABELS[disease_key],
        "target": disease_key,
        "trainedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "randomSeed": seed,
        "dataset": dataset_summary,
        "split": {
            "strategy": "stratified train_test_split",
            "testSize": 0.2,
            "trainSamples": int(len(y_train)),
            "testSamples": int(len(y_test)),
            "trainPositiveRate": round(float(y_train.mean()), 4),
            "testPositiveRate": round(float(y_test.mean()), 4),
        },
        "preprocessing": {
            "scaler": "StandardScaler",
            "scalerFitOn": "training split only",
            "featureOrder": features,
        },
        "models": results,
        "deployedModel": DEPLOYED_MODEL_KEY,
        "deployedModelLabel": (
            f"{MODEL_DESCRIPTIONS[DEPLOYED_MODEL_KEY]['label']} "
            "(300 trees, max_depth=9)"
        ),
        "environment": {
            "python": platform.python_version(),
            "scikitLearn": sklearn.__version__,
            "numpy": np.__version__,
            "pandas": __import__("pandas").__version__,
            "joblib": joblib.__version__,
        },
        "dataNotice": (
            "Synthetic dataset generated for pipeline demonstration and "
            "educational use only. Not clinically validated."
        ),
    }

    out_dir = out_root / disease_key
    save_artifacts(disease_key, out_dir, models, scaler, metrics)

    # --- console report ---------------------------------------------------
    print(f"\n{'=' * 78}")
    print(f"  {DISEASE_LABELS[disease_key]}  ({disease_key})")
    print(f"{'=' * 78}")
    print(
        f"  records        : {dataset_summary['records']}"
        f"  (positive {dataset_summary['positiveClass']}"
        f" / negative {dataset_summary['negativeClass']},"
        f" positive rate {dataset_summary['positiveRate']:.1%})"
    )
    print(
        f"  split          : train {metrics['split']['trainSamples']}"
        f" / test {metrics['split']['testSamples']} (stratified, seed {seed})"
    )
    print(f"  features       : {', '.join(features)}")
    print()
    header = f"  {'Model':<22}{'Accuracy':>10}{'Precision':>11}{'Recall':>9}{'F1':>8}{'ROC-AUC':>10}"
    print(header)
    print(f"  {'-' * 70}")
    for key in ("logistic_regression", "decision_tree", "random_forest"):
        row = results[key]
        marker = "  <- deployed" if key == DEPLOYED_MODEL_KEY else ""
        print(
            f"  {row['label']:<22}{row['accuracy']:>10.4f}{row['precision']:>11.4f}"
            f"{row['recall']:>9.4f}{row['f1Score']:>8.4f}{row['rocAuc']:>10.4f}"
            f"{marker}"
        )
    print(f"  {'-' * 70}")
    print(f"  artifacts      : {out_dir.relative_to(BASE_DIR)}")

    return metrics


# ---------------------------------------------------------------------------
# Post-training verification
# ---------------------------------------------------------------------------
def verify_artifacts(out_root: Path, seed: int) -> Dict[str, Any]:
    """Reload every artifact and confirm deterministic, reproducible scoring."""
    verification: Dict[str, Any] = {}
    frame_cache: Dict[str, Any] = {}

    for disease_key in (DIABETES, HEART_DISEASE):
        out_dir = out_root / disease_key
        required = [
            "model.joblib",
            "scaler.joblib",
            "metrics.json",
            "feature_names.json",
            "feature_importance.json",
        ]
        missing = [name for name in required if not (out_dir / name).exists()]
        if missing:
            raise RuntimeError(f"{disease_key}: missing artifacts {missing}")

        model = joblib.load(out_dir / "model.joblib")
        scaler = joblib.load(out_dir / "scaler.joblib")
        with (out_dir / "feature_names.json").open(encoding="utf-8") as handle:
            feature_names = json.load(handle)["features"]
        with (out_dir / "feature_importance.json").open(encoding="utf-8") as handle:
            importance = json.load(handle)["features"]

        assert feature_names == FEATURE_ORDER[disease_key], (
            f"{disease_key}: persisted feature order mismatch"
        )
        assert model.n_features_in_ == len(feature_names), (
            f"{disease_key}: model/scaler feature count mismatch"
        )
        importances = [entry["importance"] for entry in importance]
        assert importances == sorted(importances, reverse=True), (
            f"{disease_key}: feature importance is not sorted descending"
        )

        if disease_key not in frame_cache:
            frame_cache[disease_key] = dataset_generator.generate_dataset(
                disease_key, n_samples=DEFAULT_SAMPLES, seed=seed
            )
        frame = frame_cache[disease_key]
        sample = frame[FEATURE_ORDER[disease_key]].to_numpy(dtype=float)[:5]

        scaled = scaler.transform(sample)
        first = model.predict_proba(scaled)[:, 1]
        second = model.predict_proba(scaler.transform(sample))[:, 1]
        assert np.allclose(first, second), (
            f"{disease_key}: predictions are not reproducible"
        )
        assert np.all((first >= 0.0) & (first <= 1.0)), (
            f"{disease_key}: predict_proba outside [0, 1]"
        )

        verification[disease_key] = {
            "modelClass": type(model).__name__,
            "scalerClass": type(scaler).__name__,
            "features": len(feature_names),
            "sampleProbabilities": [round(float(p), 6) for p in first],
            "reproducible": True,
        }

    print(f"\n{'=' * 78}")
    print("  Artifact verification")
    print(f"{'=' * 78}")
    for disease_key, info in verification.items():
        print(
            f"  {disease_key:<14} {info['modelClass']} + {info['scalerClass']}, "
            f"{info['features']} features, reproducible={info['reproducible']}"
        )
        print(
            f"                 sample probabilities: "
            f"{info['sampleProbabilities']}"
        )
    return verification


# ---------------------------------------------------------------------------
# Entry point
# ---------------------------------------------------------------------------
def parse_args(argv: List[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Train and serialise the VitalSense disease-prediction models."
    )
    parser.add_argument(
        "--samples",
        type=int,
        default=DEFAULT_SAMPLES,
        help=f"Synthetic records per dataset (default {DEFAULT_SAMPLES}).",
    )
    parser.add_argument(
        "--seed",
        type=int,
        default=DEFAULT_SEED,
        help=f"Random seed (default {DEFAULT_SEED}).",
    )
    parser.add_argument(
        "--disease",
        choices=[DIABETES, HEART_DISEASE, "all"],
        default="all",
        help="Train a single disease or both (default all).",
    )
    return parser.parse_args(argv)


def main(argv: List[str] | None = None) -> int:
    args = parse_args(argv if argv is not None else sys.argv[1:])

    if args.samples < 100:
        print("ERROR: --samples must be at least 100.", file=sys.stderr)
        return 2

    diseases = [DIABETES, HEART_DISEASE]
    if args.disease != "all":
        diseases = [args.disease]

    print("VitalSense Pro - model training")
    print(f"  seed {args.seed} | {args.samples} records per dataset")
    print(
        "  NOTE: synthetic data, pipeline demonstration only - "
        "not clinically validated."
    )

    trained: Dict[str, Any] = {}
    for disease_key in diseases:
        trained[disease_key] = train_disease(
            disease_key, args.samples, args.seed, MODEL_ROOT
        )

    if args.disease == "all":
        verify_artifacts(MODEL_ROOT, args.seed)

    print(f"\n{'=' * 78}")
    print("  Training complete")
    print(f"{'=' * 78}")
    for disease_key, metrics in trained.items():
        best = max(
            metrics["models"].items(), key=lambda pair: pair[1]["f1Score"]
        )
        print(
            f"  {metrics['disease']:<16} deployed "
            f"{metrics['deployedModelLabel']:<36} "
            f"F1 {metrics['models'][DEPLOYED_MODEL_KEY]['f1Score']:.4f} "
            f"(best {best[1]['label']} F1 {best[1]['f1Score']:.4f})"
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
