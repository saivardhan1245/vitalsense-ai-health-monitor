/**
 * ML feature derivation tests - the contract with the Python service.
 */

const test = require('node:test');
const assert = require('node:assert');

const { buildPredictionPayload, describeInputSource, hasSymptom } = require('../../utils/mlFeatures');
const { SYMPTOM_KEYS } = require('../../config/constants');

const USER = {
  age: 52,
  existingConditions: ['Pre-diabetes', 'Borderline hypertension'],
  allergies: ['Penicillin'],
  currentMedications: [{ name: 'Metformin', dosage: '500 mg' }],
};

const READING = {
  recordedAt: new Date('2026-12-01T08:00:00.000Z'),
  systolic: 144,
  diastolic: 88,
  glucose: 147,
  heartRate: 84,
  spo2: 95.4,
  temperature: 99.1,
  bmi: 29.6,
  symptoms: ['chest_pain', 'breathlessness', 'fatigue'],
};

test('derives counts and flags from the profile and reading', () => {
  const payload = buildPredictionPayload({ user: USER, reading: READING });

  assert.equal(payload.age, 52);
  assert.equal(payload.systolic, 144);
  assert.equal(payload.diastolic, 88);
  assert.equal(payload.glucose, 147);
  assert.equal(payload.heartRate, 84);
  assert.equal(payload.spo2, 95.4);
  assert.equal(payload.bmi, 29.6);
  assert.equal(payload.symptomsCount, 3);
  assert.equal(payload.existingConditionsCount, 2);
  assert.equal(payload.chestPainFlag, 1);
  assert.equal(payload.breathlessnessFlag, 1);
});

test('flags are 0 when the symptom was not reported', () => {
  const payload = buildPredictionPayload({ user: USER, reading: { ...READING, symptoms: ['fatigue'] } });

  assert.equal(payload.symptomsCount, 1);
  assert.equal(payload.chestPainFlag, 0);
  assert.equal(payload.breathlessnessFlag, 0);
});

test('missing measurements are omitted instead of defaulted', () => {
  const payload = buildPredictionPayload({ user: USER, reading: { symptoms: [] } });

  assert.equal('systolic' in payload, false);
  assert.equal('glucose' in payload, false);
  assert.equal('bmi' in payload, false);
  assert.equal(payload.symptomsCount, 0);
  assert.equal(payload.chestPainFlag, 0);
});

test('a missing reading falls back to profile-only features', () => {
  const payload = buildPredictionPayload({ user: USER, reading: null });

  assert.equal(payload.age, 52);
  assert.equal(payload.existingConditionsCount, 2);
  assert.equal(payload.symptomsCount, 0);
  assert.deepEqual(describeInputSource(null), { source: 'profile-only', recordedAt: null });
});

test('profile fields are never leaked into the ML payload', () => {
  const payload = buildPredictionPayload({
    user: { ...USER, email: 'demo@vitalsense.ai', password: 'secret', name: 'Ananya Rao', phone: '+91 98480 22331' },
    reading: READING,
  });

  ['email', 'password', 'name', 'phone', 'allergies', 'currentMedications', 'emergencyContact'].forEach((key) => {
    assert.equal(key in payload, false, `${key} must not be sent to the ML service`);
  });
});

test('describeInputSource reports where the features came from', () => {
  const described = describeInputSource(READING);
  assert.equal(described.source, 'latest-vitals');
  assert.equal(described.recordedAt, READING.recordedAt);
  assert.deepEqual(described.symptoms, READING.symptoms);
});

test('hasSymptom only matches canonical symptom keys', () => {
  assert.equal(hasSymptom(['chest_pain'], ['chest_pain']), true);
  assert.equal(hasSymptom(['Chest Pain'], ['chest_pain']), false);
  assert.equal(hasSymptom(undefined, ['chest_pain']), false);
  assert.ok(SYMPTOM_KEYS.includes('chest_pain'));
});
