/** Phase 3 request validation and mass-assignment protection. */

const test = require('node:test');
const assert = require('node:assert');
const {
  validatePredictionRun,
  validatePredictionQuery,
  validateReportListQuery,
  validateAssistantChat,
} = require('../../middleware/phase3Validators');

function expectBadRequest(fn) {
  assert.throws(fn, (error) => error.statusCode === 400);
}

test('prediction requests accept only an optional valid patient-owned reading id', () => {
  const result = validatePredictionRun({ vitalsId: '64b000000000000000000001', user: 'attacker', probability: 100 });
  assert.deepEqual(result, { vitalsId: '64b000000000000000000001' });
  assert.deepEqual(validatePredictionRun({ user: 'attacker' }), {});
  expectBadRequest(() => validatePredictionRun({ vitalsId: 'not-an-id' }));
  assert.deepEqual(validatePredictionQuery({ limit: '10', diseaseKey: 'diabetes', user: 'other' }), { limit: 10, diseaseKey: 'diabetes' });
  expectBadRequest(() => validatePredictionQuery({ diseaseKey: 'unknown' }));
});

test('report query accepts only bounded pagination and processing status', () => {
  assert.deepEqual(validateReportListQuery({ limit: '200', processingStatus: 'processed', user: 'other' }), {
    limit: 100,
    processingStatus: 'processed',
  });
  expectBadRequest(() => validateReportListQuery({ processingStatus: 'invented' }));
});
