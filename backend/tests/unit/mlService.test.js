/** Prediction and assistant notices must remain distinct and truthful. */

const test = require('node:test');
const assert = require('node:assert/strict');
const { DISCLAIMER, PREDICTION_DISCLAIMER } = require('../../services/mlService');

test('model estimates are explicitly identified as experimental and non-clinical', () => {
  assert.match(PREDICTION_DISCLAIMER, /experimental/i);
  assert.match(PREDICTION_DISCLAIMER, /synthetic demonstration data/i);
  assert.match(PREDICTION_DISCLAIMER, /not clinically validated/i);
  assert.match(PREDICTION_DISCLAIMER, /not a medical diagnosis/i);
});

test('assistant notice remains separate from the experimental model disclaimer', () => {
  assert.match(DISCLAIMER, /not a medical diagnosis/i);
  assert.doesNotMatch(DISCLAIMER, /synthetic demonstration data/i);
});
