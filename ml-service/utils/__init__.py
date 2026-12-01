"""VitalSense Pro - ML service utilities.

Sub-modules
-----------
dataset_generator : clinically informed synthetic dataset generation.
preprocessing    : payload validation, feature vector building, risk
                   classification and contributing-factor explanations.
"""

from utils import dataset_generator, preprocessing  # noqa: F401

__all__ = ["dataset_generator", "preprocessing"]
