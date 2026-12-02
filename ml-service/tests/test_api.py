#!/usr/bin/env python3
"""Dependency-free API test suite for the VitalSense ML service.

Run the service first (``python app.py``), then:

    python tests/test_api.py [--base-url http://127.0.0.1:9100]

Uses only the standard library (urllib) so it works inside a bare virtualenv.
Every check prints PASS/FAIL and the script exits non-zero if anything failed.
"""

from __future__ import annotations

import argparse
import json
import sys
import urllib.error
import urllib.request
from typing import Any, Dict, List, Tuple

BASE_URL = "http://127.0.0.1:9100"

# A 52-year-old pre-diabetic patient with borderline hypertension - realistic
# "moderate/high risk" input used across several checks.
TYPICAL_PATIENT: Dict[str, Any] = {
    "age": 52,
    "systolic": 144,
    "diastolic": 88,
    "glucose": 147,
    "heartRate": 84,
    "spo2": 95.4,
    "temperature": 99.1,
    "bmi": 29.6,
    "symptomsCount": 2,
    "existingConditionsCount": 2,
    "chestPainFlag": 0,
    "breathlessnessFlag": 1,
}

HEALTHY_PATIENT: Dict[str, Any] = {
    "age": 29,
    "systolic": 114,
    "diastolic": 74,
    "glucose": 88,
    "heartRate": 68,
    "spo2": 98.6,
    "bmi": 22.4,
    "symptomsCount": 0,
    "existingConditionsCount": 0,
    "chestPainFlag": 0,
    "breathlessnessFlag": 0,
}

HIGH_RISK_PATIENT: Dict[str, Any] = {
    "age": 67,
    "systolic": 178,
    "diastolic": 104,
    "glucose": 246,
    "heartRate": 104,
    "spo2": 93.5,
    "bmi": 34.2,
    "symptomsCount": 4,
    "existingConditionsCount": 3,
    "chestPainFlag": 1,
    "breathlessnessFlag": 1,
}

DIABETES_FEATURES = [
    "age", "systolic", "diastolic", "glucose", "heartRate", "spo2", "bmi",
    "symptomsCount", "existingConditionsCount",
]
HEART_FEATURES = [
    "age", "systolic", "diastolic", "heartRate", "bmi", "chestPainFlag",
    "breathlessnessFlag", "existingConditionsCount",
]
EXPECTED_DISCLAIMER = (
    "Experimental model-generated risk estimates based on synthetic demonstration data. "
    "These models are not clinically validated. Outputs are for education only, "
    "are not a medical diagnosis and do not replace advice from a qualified clinician."
)

RESULTS: List[Tuple[bool, str]] = []


# ---------------------------------------------------------------------------
# helpers
# ---------------------------------------------------------------------------
def check(condition: bool, label: str, extra: str = "") -> bool:
    RESULTS.append((bool(condition), label if not extra else f"{label} ({extra})"))
    status = "PASS" if condition else "FAIL"
    suffix = f" - {extra}" if extra else ""
    print(f"  [{status}] {label}{suffix}")
    return bool(condition)


def request(method: str, path: str, body: Any = None,
            raw: str | None = None) -> Tuple[int, Any]:
    """Perform a request; returns (status, parsed_json_or_text)."""
    url = f"{BASE_URL}{path}"
    data = None
    headers = {"Accept": "application/json"}
    if raw is not None:
        data = raw.encode("utf-8")
        headers["Content-Type"] = "application/json"
    elif body is not None:
        data = json.dumps(body).encode("utf-8")
        headers["Content-Type"] = "application/json"

    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=30) as response:
            payload = response.read().decode("utf-8")
            return response.status, json.loads(payload)
    except urllib.error.HTTPError as exc:
        payload = exc.read().decode("utf-8")
        try:
            return exc.code, json.loads(payload)
        except json.JSONDecodeError:
            return exc.code, payload


def validate_prediction_shape(item: Dict[str, Any], disease_key: str,
                              expected_features: List[str], label: str) -> None:
    check(item.get("diseaseKey") == disease_key,
          f"{label}: diseaseKey is '{disease_key}'",
          str(item.get("diseaseKey")))
    probability = item.get("probability")
    check(isinstance(probability, (int, float)),
          f"{label}: probability is numeric", str(probability))
    check(0.0 <= probability <= 100.0,
          f"{label}: probability within 0-100", str(probability))
    check(round(probability, 1) == probability,
          f"{label}: probability rounded to 1 decimal place", str(probability))
    check(0.0 <= item.get("probabilityRaw", -1) <= 1.0,
          f"{label}: probabilityRaw within 0-1", str(item.get("probabilityRaw")))
    check(item.get("riskLevel") in ("Low", "Moderate", "High"),
          f"{label}: riskLevel valid", str(item.get("riskLevel")))
    expected_level = (
        "High" if probability >= 70 else
        "Moderate" if probability >= 35 else "Low"
    )
    check(item.get("riskLevel") == expected_level,
          f"{label}: riskLevel matches thresholds", f"{expected_level} expected")
    check(item.get("modelUsed") == "RandomForestClassifier",
          f"{label}: served by the deployed Random Forest",
          str(item.get("modelUsed")))
    check(isinstance(item.get("contributingFactors"), list)
          and len(item["contributingFactors"]) > 0,
          f"{label}: contributingFactors returned",
          str(len(item.get("contributingFactors") or [])))
    for factor in item.get("contributingFactors") or []:
        check(
            all(k in factor for k in ("factor", "severity", "detail")),
            f"{label}: factor has factor/severity/detail",
            factor.get("factor", "?"),
        )
        break
    importance = item.get("featureImportance") or []
    check(len(importance) == len(expected_features),
          f"{label}: featureImportance covers every feature", str(len(importance)))
    scores = [entry.get("importance") for entry in importance]
    check(scores == sorted(scores, reverse=True),
          f"{label}: featureImportance sorted descending", str(scores[:3]))
    check(list((item.get("features") or {}).keys()) == expected_features,
          f"{label}: features echoed in exact model order")
    check(item.get("disclaimer") == EXPECTED_DISCLAIMER,
          f"{label}: medical disclaimer present verbatim")
    check(isinstance(item.get("dataCompleteness"), dict),
          f"{label}: dataCompleteness disclosed")


# ---------------------------------------------------------------------------
# test groups
# ---------------------------------------------------------------------------
def test_root_and_health() -> None:
    print("\n[1] Service root and health")
    status, body = request("GET", "/")
    check(status == 200, "GET / returns 200", str(status))
    check(isinstance(body, dict) and body.get("status") == "ok",
          "GET / reports status ok")

    status, body = request("GET", "/health")
    check(status == 200, "GET /health returns 200", str(status))
    check(body.get("status") == "ok", "health status is ok", str(body.get("status")))
    check(body.get("readyForPredictions") is True, "readyForPredictions is true")
    models = body.get("models") or {}
    check(set(models) == {"diabetes", "heart_disease"},
          "health lists both diseases", str(sorted(models)))
    check(all(m.get("loaded") for m in models.values()),
          "both models report loaded=true")
    check(models.get("diabetes", {}).get("featureCount") == 9,
          "diabetes model exposes 9 features")
    check(models.get("heart_disease", {}).get("featureCount") == 8,
          "heart_disease model exposes 8 features")


def test_cors_is_not_open() -> None:
    print("\n[CORS] ML API is server-to-server only (no permissive browser CORS)")
    req = urllib.request.Request(
        f"{BASE_URL}/health",
        headers={"Origin": "https://untrusted.example"},
    )
    with urllib.request.urlopen(req, timeout=30) as response:
        check(response.status == 200, "health remains reachable to backend clients")
        check(
            response.headers.get("Access-Control-Allow-Origin") is None,
            "untrusted browser origins receive no CORS permission",
        )


def test_metrics() -> None:
    print("\n[2] Metrics endpoint")
    status, body = request("GET", "/metrics")
    check(status == 200, "GET /metrics returns 200", str(status))
    metrics = body.get("metrics") or {}
    check(set(metrics) == {"diabetes", "heart_disease"},
          "GET /metrics returns both diseases", str(sorted(metrics)))

    for key in ("diabetes", "heart_disease"):
        entry = metrics[key]
        models = entry.get("models") or {}
        check(set(models) == {"logistic_regression", "decision_tree",
                              "random_forest"},
              f"{key}: three algorithms evaluated", str(sorted(models)))
        for name, row in models.items():
            for metric in ("accuracy", "precision", "recall", "f1Score"):
                check(isinstance(row.get(metric), (int, float))
                      and 0.0 <= row[metric] <= 1.0,
                      f"{key}/{name}: {metric} in 0-1", str(row.get(metric)))
        check(entry.get("deployedModel") == "random_forest",
              f"{key}: deployed model is random_forest",
              str(entry.get("deployedModel")))
        check(entry.get("split", {}).get("testSamples") == 800,
              f"{key}: stratified 80/20 split (800 test samples)",
              str(entry.get("split", {}).get("testSamples")))
        check(entry.get("preprocessing", {}).get("scaler") == "StandardScaler",
              f"{key}: StandardScaler recorded")
        check("featureOrder" in entry.get("preprocessing", {}),
              f"{key}: feature order recorded")

    status, body = request("GET", "/metrics?disease=diabetes")
    check(status == 200 and body.get("diseaseKey") == "diabetes",
          "GET /metrics?disease=diabetes filters to one disease")
    status, body = request("GET", "/metrics?disease=heart_disease")
    check(status == 200 and body.get("diseaseKey") == "heart_disease",
          "GET /metrics?disease=heart_disease filters to one disease")
    status, body = request("GET", "/metrics?disease=cancer")
    check(status == 400, "GET /metrics?disease=cancer rejected with 400",
          str(status))


def test_single_predictions() -> None:
    print("\n[3] POST /predict")
    for disease, features in (("diabetes", DIABETES_FEATURES),
                              ("heart_disease", HEART_FEATURES)):
        status, body = request("POST", "/predict",
                               dict(TYPICAL_PATIENT, diseaseKey=disease))
        check(status == 200, f"POST /predict {disease} returns 200", str(status))
        if status == 200:
            validate_prediction_shape(body, disease, features, disease)
            print(f"         -> probability {body['probability']}% "
                  f"({body['riskLevel']}), factors: "
                  f"{[f['factor'] for f in body['contributingFactors']]}")

    # disease alias support
    status, body = request("POST", "/predict",
                           dict(TYPICAL_PATIENT, disease="Heart"))
    check(status == 200 and body.get("diseaseKey") == "heart_disease",
          "disease alias 'Heart' resolves to heart_disease", str(status))

    # missing disease key
    status, body = request("POST", "/predict", TYPICAL_PATIENT)
    check(status == 400, "POST /predict without diseaseKey returns 400",
          str(status))

    # healthy / high-risk calibration sanity
    status, healthy = request("POST", "/predict",
                              dict(HEALTHY_PATIENT, diseaseKey="diabetes"))
    status2, risky = request("POST", "/predict",
                             dict(HIGH_RISK_PATIENT, diseaseKey="diabetes"))
    if status == 200 and status2 == 200:
        check(healthy["probability"] < risky["probability"],
              "diabetes: unhealthy patient scores higher than healthy patient",
              f"{healthy['probability']}% < {risky['probability']}%")
        check(risky["riskLevel"] in ("Moderate", "High"),
              "diabetes: high-risk input is not classified Low",
              risky["riskLevel"])
        print(f"         -> healthy {healthy['probability']}% "
              f"({healthy['riskLevel']}), high-risk {risky['probability']}% "
              f"({risky['riskLevel']})")

    status, healthy_h = request("POST", "/predict",
                                dict(HEALTHY_PATIENT, diseaseKey="heart_disease"))
    status2, risky_h = request("POST", "/predict",
                               dict(HIGH_RISK_PATIENT, diseaseKey="heart_disease"))
    if status == 200 and status2 == 200:
        check(healthy_h["probability"] < risky_h["probability"],
              "heart: unhealthy patient scores higher than healthy patient",
              f"{healthy_h['probability']}% < {risky_h['probability']}%")
        factors = [f["factor"] for f in risky_h["contributingFactors"]]
        check("Chest pain" in factors and "Breathlessness" in factors,
              "heart: chest pain and breathlessness surfaced as factors",
              str(factors))
        print(f"         -> healthy {healthy_h['probability']}% "
              f"({healthy_h['riskLevel']}), high-risk {risky_h['probability']}% "
              f"({risky_h['riskLevel']}), factors {factors}")


def test_predict_all_and_reproducibility() -> None:
    print("\n[4] POST /predict/all and reproducibility")
    status, body = request("POST", "/predict/all", TYPICAL_PATIENT)
    check(status == 200, "POST /predict/all returns 200", str(status))
    predictions = body.get("predictions") or []
    check(len(predictions) == 2, "predict/all returns two predictions",
          str(len(predictions)))
    if len(predictions) == 2:
        validate_prediction_shape(predictions[0], "diabetes", DIABETES_FEATURES,
                                  "all/diabetes")
        validate_prediction_shape(predictions[1], "heart_disease",
                                  HEART_FEATURES, "all/heart_disease")
        print("         -> "
              + ", ".join(f"{p['diseaseKey']} {p['probability']}% "
                          f"({p['riskLevel']})" for p in predictions))
    check(body.get("disclaimer") == EXPECTED_DISCLAIMER,
          "predict/all carries the disclaimer")

    status, repeat = request("POST", "/predict/all", TYPICAL_PATIENT)
    if status == 200:
        check(
            [p["probability"] for p in repeat["predictions"]]
            == [p["probability"] for p in predictions],
            "identical inputs produce identical probabilities (reproducible)",
        )
        check([p["probabilityRaw"] for p in repeat["predictions"]]
              == [p["probabilityRaw"] for p in predictions],
              "raw probabilities are bit-identical across calls")


def test_validation() -> None:
    print("\n[5] Input validation")
    cases = [
        ("missing required field (no glucose)",
         {"diseaseKey": "diabetes", "age": 52, "systolic": 130, "diastolic": 82,
          "heartRate": 78, "spo2": 97, "bmi": 26}),
        ("impossible systolic reading",
         dict(TYPICAL_PATIENT, diseaseKey="diabetes", systolic=480)),
        ("impossible glucose reading",
         dict(TYPICAL_PATIENT, diseaseKey="diabetes", glucose=5000)),
        ("impossible SpO2 reading",
         dict(TYPICAL_PATIENT, diseaseKey="diabetes", spo2=140)),
        ("diastolic >= systolic",
         dict(TYPICAL_PATIENT, diseaseKey="diabetes", systolic=100,
              diastolic=120)),
        ("non-numeric value",
         dict(TYPICAL_PATIENT, diseaseKey="diabetes", bmi="obese")),
        ("negative age",
         dict(TYPICAL_PATIENT, diseaseKey="diabetes", age=-5)),
        ("fractional symptom count",
         dict(TYPICAL_PATIENT, diseaseKey="diabetes", symptomsCount=2.5)),
        ("unknown disease key",
         dict(TYPICAL_PATIENT, diseaseKey="malaria")),
        ("null glucose",
         dict(TYPICAL_PATIENT, diseaseKey="diabetes", glucose=None)),
    ]
    for label, payload in cases:
        status, body = request("POST", "/predict", payload)
        ok = check(status == 400, f"{label} -> 400", str(status))
        if ok:
            check(isinstance(body.get("details"), list) and body["details"],
                  f"{label} -> per-field details returned")
            check(body.get("error") is not None, f"{label} -> error message set")

    status, body = request("POST", "/predict", raw="{not json")
    check(status == 400, "malformed JSON body -> 400", str(status))
    status, body = request("POST", "/predict", raw="")
    check(status == 400, "empty body -> 400", str(status))
    status, body = request("POST", "/predict", raw="[1,2,3]")
    check(status == 400, "array body -> 400", str(status))

    status, body = request("POST", "/unknown-endpoint", {})
    check(status == 404, "unknown endpoint -> 404", str(status))
    status, body = request("GET", "/predict")
    check(status == 405, "GET /predict -> 405", str(status))

    # Optional-field defaults must be disclosed, never invented silently.
    minimal_heart = {k: TYPICAL_PATIENT[k] for k in
                     ("age", "systolic", "diastolic", "heartRate", "bmi")}
    status, body = request("POST", "/predict",
                           dict(minimal_heart, diseaseKey="heart_disease"))
    check(status == 200, "heart prediction with only required fields -> 200",
          str(status))
    if status == 200:
        check(sorted(body.get("defaultedFields") or [])
              == ["breathlessnessFlag", "chestPainFlag",
                  "existingConditionsCount"],
              "optional fields defaulted to 0 and disclosed",
              str(body.get("defaultedFields")))
        check(body["dataCompleteness"]["complete"] is False,
              "dataCompleteness.complete is false when fields were defaulted")
        check(body["dataCompleteness"]["note"] is not None,
              "incomplete-data note is present")
        print(f"         -> probability {body['probability']}% with "
              f"defaulted {body['defaultedFields']}")

    status, body = request("POST", "/predict",
                           dict(TYPICAL_PATIENT, diseaseKey="diabetes"))
    if status == 200:
        check(body["dataCompleteness"]["complete"] is True,
              "full payload reports complete=true")


# ---------------------------------------------------------------------------
# main
# ---------------------------------------------------------------------------
def main() -> int:
    global BASE_URL
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base-url", default=BASE_URL)
    args = parser.parse_args()
    BASE_URL = args.base_url.rstrip("/")

    print("=" * 78)
    print("VitalSense ML service - API test suite")
    print(f"target: {BASE_URL}")
    print("=" * 78)

    try:
        test_root_and_health()
        test_cors_is_not_open()
        test_metrics()
        test_single_predictions()
        test_predict_all_and_reproducibility()
        test_validation()
    except urllib.error.URLError as exc:
        print(f"\nERROR: could not reach {BASE_URL}: {exc}")
        return 2

    passed = sum(1 for ok, _ in RESULTS if ok)
    failed = [label for ok, label in RESULTS if not ok]
    print("\n" + "=" * 78)
    print(f"RESULT: {passed}/{len(RESULTS)} checks passed")
    if failed:
        print("Failed checks:")
        for label in failed:
            print(f"  - {label}")
    print("=" * 78)
    return 0 if not failed else 1


if __name__ == "__main__":
    raise SystemExit(main())
