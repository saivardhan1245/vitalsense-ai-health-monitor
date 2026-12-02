/**
 * Mongoose schema tests - run without a database connection.
 *
 * These verify the data contract (validators, enums, derived fields, password
 * handling). Persistence itself is covered by tests/api/run.js, which needs a
 * live MongoDB.
 */

const test = require('node:test');
const assert = require('node:assert');
const bcrypt = require('bcryptjs');

const User = require('../../models/User');
const Vitals = require('../../models/Vitals');
const Prediction = require('../../models/Prediction');
const Report = require('../../models/Report');
const Reminder = require('../../models/Reminder');
const Alert = require('../../models/Alert');

const USER_ID = '64b000000000000000000001';

// --- User -------------------------------------------------------------------
test('User stores a lowercased email and never exposes the password hash', async () => {
  const user = new User({
    name: 'Ananya Rao',
    email: 'Demo@Vitalsense.AI',
    password: 'Demo@1234',
    age: 52,
    gender: 'Female',
    bloodGroup: 'B+',
  });

  assert.equal(user.validateSync(), undefined);
  assert.equal(user.email, 'demo@vitalsense.ai');

  user.password = await bcrypt.hash('Demo@1234', 10);
  assert.equal(await user.comparePassword('Demo@1234'), true);
  assert.equal(await user.comparePassword('wrong-password'), false);
  assert.equal(await user.comparePassword(''), false);
  assert.equal(await user.comparePassword(null), false);

  assert.equal('password' in user.toSafeObject(), false);
  assert.equal('password' in user.toObject(), false);
  assert.equal('password' in user.toJSON(), false);
  assert.equal('password' in JSON.parse(JSON.stringify(user)), false);
  assert.equal(user.toSafeObject().email, 'demo@vitalsense.ai');
});

test('User rejects invalid data', () => {
  const invalid = new User({ name: 'A', email: 'not-an-email', password: 'short', age: 500, gender: 'Robot' });
  const error = invalid.validateSync();

  assert.ok(error, 'validation should fail');
  const paths = Object.keys(error.errors);
  ['name', 'email', 'password', 'age', 'gender'].forEach((path) => {
    assert.ok(paths.includes(path), `expected a validation error for ${path}`);
  });
});

test('User requires name, email and password', () => {
  const error = new User({}).validateSync();
  assert.ok(error);
  assert.deepEqual(
    Object.keys(error.errors).sort(),
    ['email', 'name', 'password']
  );
});

// --- Vitals -----------------------------------------------------------------
test('Vitals derives BMI automatically from height and weight', async () => {
  const reading = new Vitals({ user: USER_ID, height: 158, weight: 68, systolic: 130 });
  await reading.validate();

  assert.equal(reading.bmi, 27.2);
  assert.equal(reading.hasMeasurements(), true);
});

test('Vitals keeps BMI untouched when height or weight is missing', async () => {
  const reading = new Vitals({ user: USER_ID, weight: 70 });
  await reading.validate();
  assert.equal(reading.bmi, undefined);
});

test('Vitals enforces physiological ranges and symptom keys', () => {
  const impossible = new Vitals({ user: USER_ID, systolic: 480 });
  assert.ok(impossible.validateSync().errors.systolic);

  // Mongoose reports an invalid array element at its index (symptoms.0).
  const badSymptom = new Vitals({ user: USER_ID, weight: 70, symptoms: ['fatigue', 'not-a-symptom'] });
  const symptomErrors = badSymptom.validateSync().errors;
  assert.ok(Object.keys(symptomErrors).includes('symptoms.1'));
  assert.match(symptomErrors['symptoms.1'].message, /not a recognised symptom/);

  const valid = new Vitals({ user: USER_ID, weight: 70, symptoms: ['fatigue', 'chest_pain'] });
  assert.equal(valid.validateSync(), undefined);
});

test('Vitals requires a patient reference', () => {
  const error = new Vitals({ weight: 70 }).validateSync();
  assert.ok(error.errors.user);
});

// --- Prediction -------------------------------------------------------------
test('Prediction enforces probability bounds, risk level and disease key', () => {
  const valid = new Prediction({
    user: USER_ID,
    disease: 'Diabetes',
    diseaseKey: 'diabetes',
    probability: 62.4,
    riskLevel: 'High',
    contributingFactors: [{ factor: 'Blood glucose', severity: 'moderate', detail: 'Above range' }],
    featureImportance: [{ rank: 1, feature: 'glucose', label: 'Blood glucose', importance: 0.34 }],
    modelUsed: 'RandomForestClassifier',
    inputSnapshot: { age: 52 },
    batchId: 'batch-1',
  });
  assert.equal(valid.validateSync(), undefined);
  assert.equal(valid.contributingFactors.length, 1);

  assert.ok(new Prediction({ ...valid.toObject(), probability: 140 }).validateSync().errors.probability);
  assert.ok(new Prediction({ ...valid.toObject(), probability: -1 }).validateSync().errors.probability);
  assert.ok(new Prediction({ ...valid.toObject(), riskLevel: 'Extreme' }).validateSync().errors.riskLevel);
  assert.ok(new Prediction({ ...valid.toObject(), diseaseKey: 'cancer' }).validateSync().errors.diseaseKey);
});

// --- Report -----------------------------------------------------------------
test('Report stores extracted parameters with their status', () => {
  const report = new Report({
    user: USER_ID,
    fileName: 'panel.pdf',
    fileType: 'pdf',
    extractedParameters: [
      { parameter: 'Fasting glucose', value: '168', unit: 'mg/dL', referenceRange: '70-99', status: 'high' },
      { parameter: 'Hemoglobin', value: '12.8', unit: 'g/dL', referenceRange: '12.0-15.5', status: 'normal' },
    ],
    aiSummary: 'Two values outside range.',
    summary: 'Summary based on extracted parameters.',
    processingStatus: 'processed',
    mimeType: 'application/pdf',
    storageKey: `${USER_ID}/private-report.pdf`,
    fileSize: 128,
    sha256: 'a'.repeat(64),
    rawTextExtract: 'DEMO REPORT',
  });

  assert.equal(report.validateSync(), undefined);
  assert.equal(report.extractedParameters.length, 2);
  assert.equal('storageKey' in report.toJSON(), false);
  assert.equal('sha256' in report.toJSON(), false);

  assert.ok(new Report({ ...report.toObject(), fileType: 'exe' }).validateSync().errors.fileType);
  assert.ok(new Report({ ...report.toObject(), processingStatus: 'invented' }).validateSync().errors.processingStatus);
  assert.ok(new Report({ ...report.toObject(), sha256: 'not-a-checksum' }).validateSync().errors.sha256);

  const badStatus = new Report({
    ...report.toObject(),
    extractedParameters: [{ parameter: 'TSH', value: '2.1', status: 'elevated' }],
  }).validateSync();
  assert.ok(badStatus.errors['extractedParameters.0.status']);
});

// --- Reminder ---------------------------------------------------------------
test('Reminder validates HH:MM times, frequency and date order helpers', () => {
  const reminder = new Reminder({
    user: USER_ID,
    medicineName: 'Metformin',
    dosage: '500 mg',
    frequency: 'twice_daily',
    reminderTimes: ['08:00', '20:00'],
    startDate: new Date('2026-11-01T00:00:00.000Z'),
    history: [
      { scheduledFor: new Date('2026-11-30T08:00:00.000Z'), status: 'taken', markedAt: new Date('2026-11-30T08:12:00.000Z') },
      { scheduledFor: new Date('2026-12-01T08:00:00.000Z'), status: 'pending' },
    ],
  });

  assert.equal(reminder.validateSync(), undefined);
  assert.equal(reminder.lastDose().status, 'pending');
  assert.equal(reminder.active, true);

  assert.ok(Reminder.TIME_PATTERN.test('08:00'));
  assert.ok(!Reminder.TIME_PATTERN.test('24:00'));
  assert.ok(!Reminder.TIME_PATTERN.test('8:00'));

  assert.ok(new Reminder({ ...reminder.toObject(), reminderTimes: ['25:00'] }).validateSync().errors.reminderTimes);
  assert.ok(new Reminder({ ...reminder.toObject(), reminderTimes: [] }).validateSync().errors.reminderTimes);
  assert.ok(new Reminder({ ...reminder.toObject(), frequency: 'hourly' }).validateSync().errors.frequency);

  const badHistory = new Reminder({
    ...reminder.toObject(),
    history: [{ scheduledFor: new Date(), status: 'snoozed' }],
  }).validateSync();
  assert.ok(badHistory.errors['history.0.status']);
});

// --- Alert ------------------------------------------------------------------
test('Alert restricts type, severity and message length', () => {
  const alert = new Alert({
    user: USER_ID,
    type: 'abnormal_vital',
    severity: 'warning',
    message: 'Blood glucose is above the reference range.',
    meta: { field: 'glucose', value: 147 },
  });

  assert.equal(alert.validateSync(), undefined);
  assert.equal(alert.read, false);

  assert.ok(new Alert({ ...alert.toObject(), type: 'earthquake' }).validateSync().errors.type);
  assert.ok(new Alert({ ...alert.toObject(), severity: 'apocalyptic' }).validateSync().errors.severity);
  assert.ok(new Alert({ ...alert.toObject(), message: 'x' }).validateSync().errors.message);
});

test('Alert schema has a partial unique owner-scoped idempotency index', () => {
  const entry = Alert.schema.indexes().find(([keys]) => keys.user === 1 && keys['meta.dedupeKey'] === 1);
  assert.ok(entry);
  assert.equal(entry[1].unique, true);
  assert.equal(entry[1].partialFilterExpression['meta.dedupeKey'].$type, 'string');
});
