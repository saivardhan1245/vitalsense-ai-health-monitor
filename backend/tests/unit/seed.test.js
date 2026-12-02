/** Seed predictions must persist only real ML-service output and derived scores. */

const test = require('node:test');
const assert = require('node:assert');
const { seedPredictions, safeDatabaseLabel, safeEndpointLabel } = require('../../seed');

const USER = { _id: '64b000000000000000000001', age: 52, existingConditions: ['Pre-diabetes'] };
const READINGS = [
  {
    _id: '64b000000000000000000010',
    recordedAt: new Date('2026-11-27T08:00:00.000Z'),
    systolic: 138,
    diastolic: 86,
    glucose: 142,
    heartRate: 80,
    spo2: 96,
    bmi: 28.1,
    symptoms: [],
  },
  {
    _id: '64b000000000000000000011',
    recordedAt: new Date('2026-12-01T08:00:00.000Z'),
    systolic: 145,
    diastolic: 88,
    glucose: 148,
    heartRate: 85,
    spo2: 94.8,
    bmi: 28.2,
    symptoms: ['fatigue'],
  },
];

const MODEL_OUTPUT = [
  { disease: 'Diabetes', diseaseKey: 'diabetes', probability: 42.34, riskLevel: 'Moderate', modelUsed: 'RandomForestClassifier' },
  { disease: 'Heart Disease', diseaseKey: 'heart_disease', probability: 73.26, riskLevel: 'High', modelUsed: 'RandomForestClassifier' },
];

test('seed writes real model probabilities and derives the score for both batches', async () => {
  const inserted = [];
  const profileUpdates = [];
  const riskAlerts = [];
  const calls = [];
  const summary = await seedPredictions(USER, READINGS, {
    predictAll: async (payload) => {
      calls.push(payload);
      return { predictions: MODEL_OUTPUT };
    },
    PredictionModel: {
      async insertMany(documents) {
        inserted.push(...documents);
        return documents;
      },
    },
    UserModel: {
      async updateOne(...args) { profileUpdates.push(args); },
    },
    processHighRisk: async (event) => { riskAlerts.push(event); },
    createBatchId: (() => {
      let next = 0;
      return () => `real-model-batch-${++next}`;
    })(),
    logger: { warn() { assert.fail('a successful model call should not warn'); } },
  });

  assert.equal(summary.count, 4);
  assert.equal(summary.batches, 2);
  assert.equal(summary.usedMlService, true);
  assert.equal(summary.latestRisk.score, 73.3);
  assert.equal(summary.latestRisk.category, 'High');
  assert.equal(calls.length, 2);
  assert.equal(inserted.length, 4);
  assert.deepEqual([...new Set(inserted.map((document) => document.healthRiskScore))], [73.3]);
  assert.deepEqual([...new Set(inserted.map((document) => document.modelUsed))], ['RandomForestClassifier']);
  assert.ok(inserted.some((document) => document.inputSnapshot.vitalsId === READINGS[0]._id));
  assert.ok(inserted.some((document) => document.inputSnapshot.vitalsId === READINGS[1]._id));
  assert.equal(new Set(inserted.map((document) => document.batchId)).size, 2);
  assert.equal(profileUpdates.length, 1);
  assert.deepEqual(profileUpdates[0][1], { $set: { latestRiskScore: 73.3, latestRiskCategory: 'High' } });
  assert.equal(riskAlerts.length, 2);
  assert.ok(riskAlerts.every((event) => event.score === 73.3));
});

test('offline ML seeding skips prediction rows and never invents a score', async () => {
  const warnings = [];
  let insertCalls = 0;
  let profileUpdates = 0;
  const summary = await seedPredictions(USER, [READINGS[1]], {
    predictAll: async () => { throw new Error('connection details must not be logged'); },
    PredictionModel: {
      async insertMany() { insertCalls += 1; return []; },
    },
    UserModel: {
      async updateOne() { profileUpdates += 1; },
    },
    processHighRisk: async () => assert.fail('no prediction means no risk alert'),
    logger: { warn(message) { warnings.push(message); } },
  });

  assert.deepEqual(summary, { count: 0, batches: 0, usedMlService: false, latestRisk: null });
  assert.equal(insertCalls, 0);
  assert.equal(profileUpdates, 0);
  assert.equal(warnings.length, 1);
  assert.doesNotMatch(warnings[0], /connection details/);
});

test('seed diagnostics hide URI credentials', () => {
  assert.equal(safeDatabaseLabel('mongodb://patient:secret@db.example:27017/vitalsense_test?authSource=admin'), 'vitalsense_test');
  assert.equal(safeEndpointLabel('https://user:secret@example.test:9100/path?token=private'), 'https://example.test:9100');
});
