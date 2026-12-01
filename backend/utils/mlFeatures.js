/**
 * Build the feature payload sent to the ML service from a patient's profile
 * and one vitals reading.
 *
 * Shared by the prediction controller and the seed script so both derive
 * exactly the same feature set:
 *   symptomsCount          -> number of reported symptoms
 *   existingConditionsCount-> number of conditions on the profile
 *   chestPainFlag          -> 1 when "chest_pain" was reported
 *   breathlessnessFlag     -> 1 when breathlessness was reported
 *
 * Fields with no measured value are omitted rather than defaulted, so the ML
 * service reports precisely which input is missing instead of silently
 * substituting a normal value.
 */

const { CHEST_PAIN_SYMPTOMS, BREATHLESSNESS_SYMPTOMS } = require('../config/constants');

function hasSymptom(symptoms, keys) {
  return Array.isArray(symptoms) && symptoms.some((symptom) => keys.includes(symptom));
}

/**
 * @param {{user: object, reading: object|null}} context
 * @returns {object} payload for POST /predict/all
 */
function buildPredictionPayload({ user, reading }) {
  const source = reading || {};
  const payload = {
    age: user.age,
    symptomsCount: Array.isArray(source.symptoms) ? source.symptoms.length : 0,
    existingConditionsCount: Array.isArray(user.existingConditions) ? user.existingConditions.length : 0,
    chestPainFlag: hasSymptom(source.symptoms, CHEST_PAIN_SYMPTOMS) ? 1 : 0,
    breathlessnessFlag: hasSymptom(source.symptoms, BREATHLESSNESS_SYMPTOMS) ? 1 : 0,
  };

  ['systolic', 'diastolic', 'glucose', 'heartRate', 'spo2', 'bmi', 'temperature'].forEach((field) => {
    if (typeof source[field] === 'number' && Number.isFinite(source[field])) {
      payload[field] = source[field];
    }
  });

  // Drop empty profile values so the ML service's validation is authoritative.
  Object.keys(payload).forEach((key) => {
    if (payload[key] === null || payload[key] === undefined || Number.isNaN(payload[key])) {
      delete payload[key];
    }
  });

  return payload;
}

/** Human-readable list of what the prediction was based on (stored as snapshot). */
function describeInputSource(reading) {
  if (!reading) return { source: 'profile-only', recordedAt: null };
  return {
    source: 'latest-vitals',
    recordedAt: reading.recordedAt || null,
    symptoms: Array.isArray(reading.symptoms) ? reading.symptoms : [],
  };
}

module.exports = { buildPredictionPayload, describeInputSource, hasSymptom };
