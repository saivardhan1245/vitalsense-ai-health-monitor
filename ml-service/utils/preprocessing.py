"""Validation, feature-vector construction and explainability helpers.

Responsibilities
----------------
* Validate incoming prediction payloads (type, plausibility, cross-field
  consistency). Invalid or impossible values are **rejected** with a clear
  message - they are never silently replaced by "normal" values.
* Apply defaults **only** for genuinely optional fields (symptom flags and
  counts). Every defaulted field is reported back so the caller can disclose
  incomplete data.
* Build the ordered feature vector expected by the trained scaler/model.
* Classify risk (Low / Moderate / High) and produce human-readable
  contributing factors.
"""

from __future__ import annotations

import math
from typing import Any, Callable, Dict, List, Optional, Sequence, Tuple

from utils.dataset_generator import (
    DIABETES,
    DISEASE_LABELS,
    FEATURE_ORDER,
    HEART_DISEASE,
)

# ---------------------------------------------------------------------------
# Constants
# ---------------------------------------------------------------------------

DISCLAIMER = (
    "Experimental model-generated risk estimates based on synthetic demonstration data. "
    "These models are not clinically validated. Outputs are for education only, "
    "are not a medical diagnosis and do not replace advice from a qualified clinician."
)

RISK_THRESHOLDS = {"high": 70.0, "moderate": 35.0}

RISK_LOW = "Low"
RISK_MODERATE = "Moderate"
RISK_HIGH = "High"

SEVERITY_RANK = {"low": 1, "moderate": 2, "high": 3, "critical": 4}

# Feature metadata: human label, unit and physiologically plausible bounds.
# Anything outside these bounds is treated as an impossible reading.
FEATURE_META: Dict[str, Dict[str, Any]] = {
    "age": {"label": "Age", "unit": "years", "min": 1, "max": 120},
    "systolic": {"label": "Systolic blood pressure", "unit": "mmHg",
                 "min": 50, "max": 260},
    "diastolic": {"label": "Diastolic blood pressure", "unit": "mmHg",
                  "min": 30, "max": 180},
    "glucose": {"label": "Blood glucose", "unit": "mg/dL", "min": 20, "max": 700},
    "heartRate": {"label": "Heart rate", "unit": "bpm", "min": 25, "max": 250},
    "spo2": {"label": "Oxygen saturation (SpO2)", "unit": "%", "min": 50, "max": 100},
    "bmi": {"label": "Body mass index (BMI)", "unit": "kg/m2", "min": 10, "max": 80},
    "symptomsCount": {"label": "Reported symptoms", "unit": "count",
                      "min": 0, "max": 60, "integer": True},
    "existingConditionsCount": {"label": "Existing conditions", "unit": "count",
                                "min": 0, "max": 40, "integer": True},
    "chestPainFlag": {"label": "Chest pain", "unit": "flag", "min": 0, "max": 1,
                      "integer": True, "boolean": True},
    "breathlessnessFlag": {"label": "Breathlessness", "unit": "flag", "min": 0,
                           "max": 1, "integer": True, "boolean": True},
}

# Fields that are genuinely optional: absence is meaningful (no symptoms
# reported / no flags raised) and defaults to zero, and is disclosed.
OPTIONAL_FEATURES: Dict[str, set] = {
    DIABETES: {"symptomsCount", "existingConditionsCount"},
    HEART_DISEASE: {"chestPainFlag", "breathlessnessFlag",
                    "existingConditionsCount"},
}

FLAG_ALIASES: Dict[str, int] = {
    "true": 1, "false": 0, "yes": 1, "no": 0, "y": 1, "n": 0,
    "1": 1, "0": 0, "positive": 1, "negative": 0, "present": 1, "absent": 0,
}


# ---------------------------------------------------------------------------
# Errors
# ---------------------------------------------------------------------------
class ValidationError(ValueError):
    """Raised when a prediction payload fails validation."""

    def __init__(self, message: str, details: Optional[Sequence[str]] = None):
        super().__init__(message)
        self.message = message
        self.details = list(details or [])


# ---------------------------------------------------------------------------
# Scalar coercion helpers
# ---------------------------------------------------------------------------
def _coerce_number(field: str, raw: Any, errors: List[str]) -> Optional[float]:
    """Convert ``raw`` to float, appending an error message when impossible."""
    if isinstance(raw, bool):
        errors.append(f"'{field}' must be a number, received a boolean.")
        return None
    try:
        value = float(raw)
    except (TypeError, ValueError):
        errors.append(f"'{field}' must be a number, received {raw!r}.")
        return None
    if math.isnan(value) or math.isinf(value):
        errors.append(f"'{field}' must be a finite number.")
        return None
    return value


def _coerce_flag(field: str, raw: Any, errors: List[str]) -> Optional[int]:
    """Coerce a boolean-like flag to 0/1."""
    if isinstance(raw, bool):
        return int(raw)
    if isinstance(raw, (int, float)):
        if float(raw) in (0.0, 1.0):
            return int(raw)
        errors.append(f"'{field}' must be 0 or 1, received {raw!r}.")
        return None
    if isinstance(raw, str):
        key = raw.strip().lower()
        if key in FLAG_ALIASES:
            return FLAG_ALIASES[key]
    errors.append(f"'{field}' must be 0/1 or true/false, received {raw!r}.")
    return None


def _check_range(field: str, value: float, errors: List[str]) -> None:
    meta = FEATURE_META[field]
    if value < meta["min"] or value > meta["max"]:
        unit = f" {meta['unit']}" if meta["unit"] not in ("count", "flag") else ""
        errors.append(
            f"'{field}' value {value:g}{unit} is outside the plausible range "
            f"{meta['min']}-{meta['max']}{unit}. Please check the reading."
        )


def _check_integer(field: str, value: float, errors: List[str]) -> None:
    if abs(value - round(value)) > 1e-9:
        errors.append(f"'{field}' must be a whole number, received {value:g}.")


# ---------------------------------------------------------------------------
# Public validation API
# ---------------------------------------------------------------------------
def resolve_disease_key(raw: Any) -> str:
    """Normalise/validate a disease key supplied by the caller."""
    if raw is None:
        raise ValidationError(
            "A disease key is required.",
            ["Provide 'disease' as 'diabetes' or 'heart_disease'."],
        )
    key = str(raw).strip().lower().replace("-", "_").replace(" ", "_")
    aliases = {
        DIABETES: DIABETES,
        "diabetes_mellitus": DIABETES,
        "dbt": DIABETES,
        HEART_DISEASE: HEART_DISEASE,
        "heart": HEART_DISEASE,
        "cardiovascular": HEART_DISEASE,
        "cvd": HEART_DISEASE,
    }
    if key not in aliases:
        raise ValidationError(
            f"Unknown disease '{raw}'.",
            [f"Supported values: {DIABETES}, {HEART_DISEASE}."],
        )
    return aliases[key]


def validate_payload(payload: Any, disease_key: str) -> Dict[str, Any]:
    """Validate ``payload`` for ``disease_key`` and build the feature vector.

    Returns a dict with ``features`` (name -> value), ``vector`` (ordered
    list), ``provided``/``defaulted`` field names and completeness info.
    Raises :class:`ValidationError` on any problem.
    """
    disease_key = resolve_disease_key(disease_key)

    if not isinstance(payload, dict):
        raise ValidationError(
            "Request body must be a JSON object.",
            ["Send a JSON object containing the patient's measurements."],
        )

    features = FEATURE_ORDER[disease_key]
    optional = OPTIONAL_FEATURES[disease_key]
    errors: List[str] = []
    values: Dict[str, float] = {}
    provided: List[str] = []
    defaulted: List[str] = []

    for field in features:
        meta = FEATURE_META[field]
        raw = payload.get(field, None)

        if raw is None or (isinstance(raw, str) and raw.strip() == ""):
            if field in optional:
                values[field] = 0.0
                defaulted.append(field)
            else:
                errors.append(
                    f"'{field}' ({meta['label']}) is required for "
                    f"{DISEASE_LABELS[disease_key].lower()} prediction."
                )
            continue

        if meta.get("boolean"):
            flag = _coerce_flag(field, raw, errors)
            if flag is None:
                continue
            values[field] = float(flag)
        else:
            number = _coerce_number(field, raw, errors)
            if number is None:
                continue
            if meta.get("integer"):
                _check_integer(field, number, errors)
            _check_range(field, number, errors)
            values[field] = number

        provided.append(field)

    # Cross-field physiological consistency checks.
    if "systolic" in values and "diastolic" in values:
        if values["diastolic"] >= values["systolic"]:
            errors.append(
                "Diastolic pressure cannot be greater than or equal to "
                f"systolic pressure (received {values['systolic']:g}/"
                f"{values['diastolic']:g} mmHg)."
            )

    if errors:
        raise ValidationError(
            "Prediction input failed validation.", errors
        )

    total = len(features)
    completeness = {
        "providedFields": list(provided),
        "defaultedFields": list(defaulted),
        "providedCount": len(provided),
        "totalFeatures": total,
        "complete": len(defaulted) == 0,
        "note": (
            None
            if not defaulted
            else "Optional fields absent from the request were treated as "
                 "'not reported' (0). Treat the estimate with extra caution."
        ),
    }

    return {
        "diseaseKey": disease_key,
        "disease": DISEASE_LABELS[disease_key],
        "features": {name: values[name] for name in features},
        "vector": [values[name] for name in features],
        "provided": provided,
        "defaulted": defaulted,
        "dataCompleteness": completeness,
    }


def to_percent(probability: float) -> float:
    """Convert a 0-1 probability to a percentage rounded to 1 decimal."""
    if probability is None or math.isnan(probability):
        raise ValueError("probability must be a finite number")
    clamped = min(max(float(probability), 0.0), 1.0)
    return round(clamped * 100.0, 1)


def classify_risk(probability_percent: float) -> str:
    """Map a percentage to Low / Moderate / High (70+ / 35+ / below 35)."""
    if probability_percent >= RISK_THRESHOLDS["high"]:
        return RISK_HIGH
    if probability_percent >= RISK_THRESHOLDS["moderate"]:
        return RISK_MODERATE
    return RISK_LOW


# ---------------------------------------------------------------------------
# Contributing factors
# ---------------------------------------------------------------------------
Rule = Tuple[Callable[[float], bool], str, str]

_GLUCOSE_RULES: List[Rule] = [
    (lambda v: v >= 250, "critical",
     "Very high glucose ({v:g} mg/dL) - far above the 70-140 mg/dL reference range"),
    (lambda v: v >= 180, "high",
     "Elevated glucose ({v:g} mg/dL) - well above the 140 mg/dL reference limit"),
    (lambda v: v >= 140, "moderate",
     "Glucose above the reference range ({v:g} mg/dL vs 70-140 mg/dL)"),
    (lambda v: v < 70, "moderate",
     "Low glucose ({v:g} mg/dL) - below the 70 mg/dL reference limit"),
]

_SYSTOLIC_RULES: List[Rule] = [
    (lambda v: v >= 180, "critical",
     "Very high systolic pressure ({v:g} mmHg) - hypertensive crisis range"),
    (lambda v: v >= 140, "high",
     "High systolic pressure ({v:g} mmHg vs 90-130 mmHg reference)"),
    (lambda v: v >= 130, "moderate",
     "Elevated systolic pressure ({v:g} mmHg vs 90-130 mmHg reference)"),
    (lambda v: v < 90, "moderate",
     "Low systolic pressure ({v:g} mmHg - below the 90 mmHg reference)"),
]

_DIASTOLIC_RULES: List[Rule] = [
    (lambda v: v >= 120, "critical",
     "Very high diastolic pressure ({v:g} mmHg)"),
    (lambda v: v >= 90, "high",
     "High diastolic pressure ({v:g} mmHg vs 60-85 mmHg reference)"),
    (lambda v: v >= 85, "moderate",
     "Elevated diastolic pressure ({v:g} mmHg vs 60-85 mmHg reference)"),
    (lambda v: v < 60, "moderate",
     "Low diastolic pressure ({v:g} mmHg - below the 60 mmHg reference)"),
]

_BMI_RULES: List[Rule] = [
    (lambda v: v >= 35, "high",
     "High BMI ({v:g} kg/m2) - obesity range"),
    (lambda v: v >= 30, "high", "High BMI ({v:g} kg/m2) - above the 18.5-25 range"),
    (lambda v: v >= 25, "moderate",
     "Above-range BMI ({v:g} kg/m2 vs 18.5-25 reference)"),
    (lambda v: v < 18.5, "low",
     "Below-range BMI ({v:g} kg/m2 vs 18.5-25 reference)"),
]

_HEART_RATE_RULES: List[Rule] = [
    (lambda v: v >= 120, "high", "High resting heart rate ({v:g} bpm)"),
    (lambda v: v >= 100, "moderate",
     "Heart rate above the 60-100 bpm reference range ({v:g} bpm)"),
    (lambda v: v < 55, "low", "Low resting heart rate ({v:g} bpm)"),
]

_SPO2_RULES: List[Rule] = [
    (lambda v: v < 90, "critical",
     "Low oxygen saturation (SpO2 {v:g}% - below the 90% critical threshold)"),
    (lambda v: v < 95, "high",
     "Reduced oxygen saturation (SpO2 {v:g}% vs 95-100% reference)"),
]

_AGE_RULES: List[Rule] = [
    (lambda v: v >= 60, "moderate",
     "Age {v:g} years - risk rises steadily from 45 and further after 60"),
    (lambda v: v >= 45, "low",
     "Age {v:g} years - risk begins to rise from age 45"),
]

_SYMPTOM_RULES: List[Rule] = [
    (lambda v: v >= 3, "high", "{v:g} symptoms reported by the patient"),
    (lambda v: v >= 1, "moderate", "{v:g} symptom(s) reported by the patient"),
]

_CONDITION_RULES: List[Rule] = [
    (lambda v: v >= 2, "moderate",
     "{v:g} existing medical condition(s) on record"),
    (lambda v: v >= 1, "low", "1 existing medical condition on record"),
]

_FLAG_RULES: List[Rule] = [
    (lambda v: v >= 1, "high", "{label} reported by the patient"),
]

CONTRIBUTOR_RULES: Dict[str, List[Rule]] = {
    "glucose": _GLUCOSE_RULES,
    "systolic": _SYSTOLIC_RULES,
    "diastolic": _DIASTOLIC_RULES,
    "bmi": _BMI_RULES,
    "heartRate": _HEART_RATE_RULES,
    "spo2": _SPO2_RULES,
    "age": _AGE_RULES,
    "symptomsCount": _SYMPTOM_RULES,
    "existingConditionsCount": _CONDITION_RULES,
    "chestPainFlag": _FLAG_RULES,
    "breathlessnessFlag": _FLAG_RULES,
}


def explain_contributors(
    disease_key: str,
    features: Dict[str, float],
    probability_percent: float,
    limit: int = 6,
) -> List[Dict[str, str]]:
    """Return human-readable contributing factors, most severe first.

    Factors are rule-based descriptions of the *input measurements* that sit
    outside the reference ranges used by this decision-support tool. They are
    not causal claims and they are not the model's internal feature
    attributions (those are returned separately as ``featureImportance``).
    """
    factors: List[Dict[str, str]] = []

    for field in FEATURE_ORDER[disease_key]:
        value = features.get(field)
        if value is None:
            continue
        label = FEATURE_META[field]["label"]
        for predicate, severity, template in CONTRIBUTOR_RULES.get(field, []):
            if predicate(value):
                factors.append(
                    {
                        "factor": label,
                        "field": field,
                        "value": f"{value:g}",
                        "severity": severity,
                        "detail": template.format(v=value, label=label),
                    }
                )
                break

    factors.sort(
        key=lambda item: (-SEVERITY_RANK.get(item["severity"], 0), item["factor"])
    )

    if not factors:
        if probability_percent >= RISK_THRESHOLDS["moderate"]:
            factors.append(
                {
                    "factor": "Combined measurements",
                    "field": "composite",
                    "value": "-",
                    "severity": "low",
                    "detail": (
                        "No single measurement is far outside its reference "
                        "range; the estimate reflects the combined pattern of "
                        "several mildly unfavourable values."
                    ),
                }
            )
        else:
            factors.append(
                {
                    "factor": "Reference ranges",
                    "field": "composite",
                    "value": "-",
                    "severity": "low",
                    "detail": (
                        "All supplied measurements fall inside the reference "
                        "ranges used by this decision-support tool."
                    ),
                }
            )

    return factors[:limit]


# ---------------------------------------------------------------------------
# Convenience wrapper used by app.py
# ---------------------------------------------------------------------------
def prepare(payload: Any, disease_key: str) -> Dict[str, Any]:
    """Validate + vectorise; thin alias kept for readability in app.py."""
    return validate_payload(payload, disease_key)
