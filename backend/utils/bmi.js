/**
 * Body mass index helpers.
 *
 * BMI = weight(kg) / height(m)^2, rounded to one decimal place.
 */

const BMI_CATEGORIES = Object.freeze({
  UNDERWEIGHT: 'Underweight',
  NORMAL: 'Normal',
  OVERWEIGHT: 'Overweight',
  OBESE: 'Obese',
  UNKNOWN: 'Unknown',
});

function calculateBmi(heightCm, weightKg) {
  const height = Number(heightCm);
  const weight = Number(weightKg);

  if (!Number.isFinite(height) || !Number.isFinite(weight)) return null;
  if (height <= 0 || weight <= 0) return null;

  const metres = height / 100;
  const bmi = weight / (metres * metres);
  if (!Number.isFinite(bmi)) return null;

  return Math.round(bmi * 10) / 10;
}

function categorizeBmi(bmi) {
  const value = Number(bmi);
  if (!Number.isFinite(value) || value <= 0) return BMI_CATEGORIES.UNKNOWN;
  if (value < 18.5) return BMI_CATEGORIES.UNDERWEIGHT;
  if (value < 25) return BMI_CATEGORIES.NORMAL;
  if (value < 30) return BMI_CATEGORIES.OVERWEIGHT;
  return BMI_CATEGORIES.OBESE;
}

module.exports = { calculateBmi, categorizeBmi, BMI_CATEGORIES };
