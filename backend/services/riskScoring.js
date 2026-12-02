/**
 * Overall health-risk score derived from real disease-specific ML outputs.
 *
 * This is deliberately not a fabricated weighted blend: it is the maximum
 * probability returned by the deployed diabetes and heart-disease models.
 * The score inherits the ML service's educational / decision-support limits.
 */

const { RISK_THRESHOLDS } = require('../config/constants');

function classifyRisk(score) {
  if (!Number.isFinite(score) || score < 0 || score > 100) {
    throw new TypeError('Risk score must be a finite percentage from 0 to 100.');
  }
  if (score >= RISK_THRESHOLDS.high) return 'High';
  if (score >= RISK_THRESHOLDS.moderate) return 'Moderate';
  return 'Low';
}

function calculateHealthRiskScore(predictions) {
  if (!Array.isArray(predictions)) {
    throw new TypeError('Disease predictions must be an array.');
  }

  const byDisease = new Map(predictions.map((prediction) => [prediction?.diseaseKey, prediction]));
  const diabetes = byDisease.get('diabetes');
  const heartDisease = byDisease.get('heart_disease');
  if (!diabetes || !heartDisease) {
    throw new TypeError('Both diabetes and heart_disease predictions are required to calculate the score.');
  }

  for (const prediction of [diabetes, heartDisease]) {
    if (typeof prediction.probability !== 'number' || !Number.isFinite(prediction.probability) || prediction.probability < 0 || prediction.probability > 100) {
      throw new TypeError(`The ${prediction.diseaseKey} prediction has an invalid probability.`);
    }
  }

  const score = Math.round(Math.max(diabetes.probability, heartDisease.probability) * 10) / 10;
  return {
    score,
    category: classifyRisk(score),
    method: 'maximum of the two ML-service disease probabilities',
    components: {
      diabetes: diabetes.probability,
      heartDisease: heartDisease.probability,
    },
  };
}

module.exports = { classifyRisk, calculateHealthRiskScore };
