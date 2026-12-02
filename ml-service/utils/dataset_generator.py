"""Clinically informed synthetic dataset generation for VitalSense Pro.

Two datasets are produced (4,000 records each by default):

* ``diabetes``      - 9 features (age, systolic, diastolic, glucose,
                      heartRate, spo2, bmi, symptomsCount,
                      existingConditionsCount)
* ``heart_disease`` - 8 features (age, systolic, diastolic, heartRate, bmi,
                      chestPainFlag, breathlessnessFlag,
                      existingConditionsCount)

Generation strategy (per disease)
---------------------------------
1. Sample each physiological feature from a Gaussian distribution whose mean is
   shifted by clinically plausible correlates (e.g. glucose rises with BMI and
   age, systolic rises with age and BMI). Values are clipped to physiological
   bounds and rounded the way a real device/lab would report them.
2. Build a *latent risk score* as a weighted sum of standardised features plus
   Gaussian noise. The largest weights are given to the features that dominate
   the real-world risk picture (glucose/BMI/age/symptoms for diabetes,
   chest pain/breathlessness/BP/age for heart disease).
3. Pass the latent score through a logistic function to obtain a per-record
   risk probability, then threshold it at the quantile that yields the target
   class prevalence, producing the binary label.

IMPORTANT: these datasets are synthetic. They exist to demonstrate a complete,
reproducible ML pipeline (generation -> scaling -> training -> evaluation ->
serialisation -> serving) and for educational purposes. They are NOT clinical
data and must never be used to claim real-world diagnostic performance.

Everything is driven by a single random seed so the datasets, the trained
models and every reported metric are exactly reproducible.
"""

from __future__ import annotations

from typing import Dict, List

import numpy as np
import pandas as pd

# ---------------------------------------------------------------------------
# Feature contracts (single source of truth, imported by preprocessing.py too)
# ---------------------------------------------------------------------------

DIABETES = "diabetes"
HEART_DISEASE = "heart_disease"

DIABETES_FEATURES: List[str] = [
    "age",
    "systolic",
    "diastolic",
    "glucose",
    "heartRate",
    "spo2",
    "bmi",
    "symptomsCount",
    "existingConditionsCount",
]

HEART_DISEASE_FEATURES: List[str] = [
    "age",
    "systolic",
    "diastolic",
    "heartRate",
    "bmi",
    "chestPainFlag",
    "breathlessnessFlag",
    "existingConditionsCount",
]

FEATURE_ORDER: Dict[str, List[str]] = {
    DIABETES: DIABETES_FEATURES,
    HEART_DISEASE: HEART_DISEASE_FEATURES,
}

DISEASE_LABELS: Dict[str, str] = {
    DIABETES: "Diabetes",
    HEART_DISEASE: "Heart Disease",
}

# Target share of positive (disease present) labels. Both classes stay well
# represented so stratified splits and class-weighted training behave sanely.
TARGET_PREVALENCE: Dict[str, float] = {
    DIABETES: 0.38,
    HEART_DISEASE: 0.33,
}

DEFAULT_SAMPLES = 4000
DEFAULT_SEED = 42


# ---------------------------------------------------------------------------
# helpers
# ---------------------------------------------------------------------------
def _z(values: np.ndarray) -> np.ndarray:
    """Standardise an array (population std, safe for near-constant input)."""
    std = values.std()
    if std == 0:
        return np.zeros_like(values)
    return (values - values.mean()) / std


def _sigmoid(x: np.ndarray) -> np.ndarray:
    return 1.0 / (1.0 + np.exp(-x))


def _normalise_prevalence(latent: np.ndarray, target: float) -> np.ndarray:
    """Return the latent-score threshold giving the requested prevalence."""
    return float(np.quantile(latent, 1.0 - target))


# ---------------------------------------------------------------------------
# diabetes
# ---------------------------------------------------------------------------
def generate_diabetes_dataset(
    n_samples: int = DEFAULT_SAMPLES,
    seed: int = DEFAULT_SEED,
) -> pd.DataFrame:
    """Generate the synthetic diabetes dataset.

    Strongest influences: glucose, BMI, age and reported symptoms.
    """
    if n_samples < 100:
        raise ValueError("n_samples must be at least 100")

    rng = np.random.default_rng(seed)

    # --- physiology -------------------------------------------------------
    age = np.clip(rng.normal(52.0, 15.0, n_samples), 18, 90)
    bmi = np.clip(rng.normal(28.5, 6.0, n_samples), 15, 50)

    # Fasting glucose climbs with BMI and age (mg/dL). A minority of records
    # get an extra right-shifted tail so the elevated / very-high glucose
    # ranges (>=180, >=250 mg/dL) are genuinely represented in the data.
    glucose_tail = np.where(
        rng.random(n_samples) < 0.20,
        rng.normal(45.0, 24.0, n_samples),
        0.0,
    )
    glucose = np.clip(
        96.0
        + 1.90 * (bmi - 25.0)
        + 0.40 * (age - 45.0)
        + glucose_tail
        + rng.normal(0.0, 14.0, n_samples),
        58,
        330,
    )

    # Blood pressure climbs with age, BMI and, weakly, glucose.
    systolic = np.clip(
        120.0
        + 0.32 * (age - 45.0)
        + 0.55 * (bmi - 25.0)
        + 0.10 * (glucose - 96.0)
        + rng.normal(0.0, 11.0, n_samples),
        86,
        205,
    )
    diastolic = np.clip(
        74.0 + 0.30 * (systolic - 120.0) + rng.normal(0.0, 6.0, n_samples),
        48,
        125,
    )
    # Guarantee diastolic < systolic (physiologically impossible otherwise).
    diastolic = np.minimum(diastolic, systolic - 8.0)

    heart_rate = np.clip(
        74.0
        + 0.18 * (bmi - 25.0)
        + 0.06 * (glucose - 96.0)
        + rng.normal(0.0, 9.0, n_samples),
        44,
        150,
    )
    spo2 = np.clip(
        97.6
        - 0.012 * (age - 45.0)
        - 0.020 * (bmi - 25.0)
        + rng.normal(0.0, 1.1, n_samples),
        84,
        100,
    )

    # --- symptom / comorbidity counts track a preliminary risk proxy -------
    prelim = 0.55 * _z(glucose) + 0.40 * _z(bmi) + 0.30 * _z(age)
    prelim_p = np.clip(_sigmoid(1.05 * prelim - 0.45), 0.01, 0.99)

    symptoms_count = rng.poisson(0.35 + 2.6 * prelim_p)
    conditions_count = rng.poisson(0.25 + 1.9 * prelim_p)

    # --- latent risk score -> logistic probability -> threshold label ------
    latent = (
        1.35 * _z(glucose)          # dominant driver
        + 1.10 * _z(bmi)            # dominant driver
        + 0.80 * _z(age)            # dominant driver
        + 0.60 * _z(symptoms_count.astype(float))  # dominant driver
        + 0.40 * _z(conditions_count.astype(float))
        + 0.45 * _z(systolic)
        + 0.30 * _z(diastolic)
        + 0.20 * _z(heart_rate)
        - 0.25 * _z(spo2)
        + rng.normal(0.0, 0.85, n_samples)  # irreducible patient variability
    )

    threshold = _normalise_prevalence(latent, TARGET_PREVALENCE[DIABETES])
    probability = _sigmoid(1.25 * (latent - threshold))
    label = (latent >= threshold).astype(int)

    return pd.DataFrame(
        {
            "age": np.rint(age).astype(int),
            "systolic": np.rint(systolic).astype(int),
            "diastolic": np.rint(diastolic).astype(int),
            "glucose": np.rint(glucose).astype(int),
            "heartRate": np.rint(heart_rate).astype(int),
            "spo2": np.round(spo2, 1),
            "bmi": np.round(bmi, 1),
            "symptomsCount": symptoms_count.astype(int),
            "existingConditionsCount": conditions_count.astype(int),
            DIABETES: label.astype(int),
        }
    )


# ---------------------------------------------------------------------------
# heart disease
# ---------------------------------------------------------------------------
def generate_heart_disease_dataset(
    n_samples: int = DEFAULT_SAMPLES,
    seed: int = DEFAULT_SEED,
) -> pd.DataFrame:
    """Generate the synthetic heart-disease dataset.

    Strongest influences: chest pain, breathlessness, blood pressure and age.
    """
    if n_samples < 100:
        raise ValueError("n_samples must be at least 100")

    rng = np.random.default_rng(seed + 1)

    # --- physiology -------------------------------------------------------
    age = np.clip(rng.normal(55.0, 14.0, n_samples), 18, 90)
    bmi = np.clip(rng.normal(27.5, 5.5, n_samples), 15, 50)

    systolic = np.clip(
        124.0
        + 0.40 * (age - 50.0)
        + 0.50 * (bmi - 25.0)
        + rng.normal(0.0, 13.0, n_samples),
        88,
        210,
    )
    diastolic = np.clip(
        76.0 + 0.30 * (systolic - 124.0) + rng.normal(0.0, 7.0, n_samples),
        46,
        128,
    )
    diastolic = np.minimum(diastolic, systolic - 8.0)

    heart_rate = np.clip(
        74.0
        + 0.12 * (bmi - 25.0)
        + 0.08 * (systolic - 124.0)
        + rng.normal(0.0, 11.0, n_samples),
        42,
        155,
    )

    # --- binary symptom flags are more likely when the proxy risk is high ---
    prelim = 0.70 * _z(systolic) + 0.45 * _z(diastolic) + 0.45 * _z(age)
    prelim_p = np.clip(_sigmoid(1.0 * prelim - 0.30), 0.01, 0.99)

    chest_pain = rng.binomial(1, np.clip(0.08 + 0.55 * prelim_p, 0.0, 0.95))
    breathlessness = rng.binomial(
        1, np.clip(0.10 + 0.50 * prelim_p, 0.0, 0.95)
    )
    conditions_count = rng.poisson(0.20 + 1.6 * prelim_p)

    # --- latent risk score -> logistic probability -> threshold label ------
    latent = (
        1.55 * _z(chest_pain.astype(float))       # dominant driver
        + 1.30 * _z(breathlessness.astype(float))  # dominant driver
        + 1.05 * _z(systolic)                     # dominant driver
        + 0.60 * _z(diastolic)                    # dominant driver
        + 0.95 * _z(age)                          # dominant driver
        + 0.45 * _z(heart_rate)
        + 0.45 * _z(bmi)
        + 0.50 * _z(conditions_count.astype(float))
        + rng.normal(0.0, 0.90, n_samples)
    )

    threshold = _normalise_prevalence(latent, TARGET_PREVALENCE[HEART_DISEASE])
    probability = _sigmoid(1.25 * (latent - threshold))
    label = (latent >= threshold).astype(int)

    return pd.DataFrame(
        {
            "age": np.rint(age).astype(int),
            "systolic": np.rint(systolic).astype(int),
            "diastolic": np.rint(diastolic).astype(int),
            "heartRate": np.rint(heart_rate).astype(int),
            "bmi": np.round(bmi, 1),
            "chestPainFlag": chest_pain.astype(int),
            "breathlessnessFlag": breathlessness.astype(int),
            "existingConditionsCount": conditions_count.astype(int),
            HEART_DISEASE: label.astype(int),
        }
    )


# ---------------------------------------------------------------------------
# public API
# ---------------------------------------------------------------------------
GENERATORS = {
    DIABETES: generate_diabetes_dataset,
    HEART_DISEASE: generate_heart_disease_dataset,
}


def generate_dataset(disease_key: str, n_samples: int = DEFAULT_SAMPLES,
                     seed: int = DEFAULT_SEED) -> pd.DataFrame:
    """Generate the dataset for ``disease_key`` ('diabetes'|'heart_disease')."""
    if disease_key not in GENERATORS:
        raise ValueError(
            f"Unknown disease key '{disease_key}'. "
            f"Expected one of: {', '.join(sorted(GENERATORS))}"
        )
    return GENERATORS[disease_key](n_samples=n_samples, seed=seed)


def summarise_dataset(frame: pd.DataFrame, disease_key: str) -> Dict[str, object]:
    """Return a JSON-serialisable description of a generated dataset."""
    target = disease_key
    features = FEATURE_ORDER[disease_key]
    positives = int(frame[target].sum())
    return {
        "diseaseKey": disease_key,
        "disease": DISEASE_LABELS[disease_key],
        "records": int(len(frame)),
        "positiveClass": positives,
        "negativeClass": int(len(frame) - positives),
        "positiveRate": round(float(frame[target].mean()), 4),
        "features": features,
        "featureSummary": {
            feature: {
                "mean": round(float(frame[feature].mean()), 2),
                "std": round(float(frame[feature].std()), 2),
                "min": round(float(frame[feature].min()), 2),
                "max": round(float(frame[feature].max()), 2),
            }
            for feature in features
        },
    }
