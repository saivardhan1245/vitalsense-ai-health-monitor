/** The overall score is derived only from the two real ML probabilities. */

const test = require('node:test');
const assert = require('node:assert');
const { calculateHealthRiskScore, classifyRisk } = require('../../services/riskScoring');

test('overall risk score uses the maximum of the two model probabilities', () => {
  const result = calculateHealthRiskScore([
    { diseaseKey: 'diabetes', probability: 42.3 },
    { diseaseKey: 'heart_disease', probability: 71.26 },
  ]);
  assert.deepEqual(result, {
    score: 71.3,
    category: 'High',
    method: 'maximum of the two ML-service disease probabilities',
    components: { diabetes: 42.3, heartDisease: 71.26 },
  });
});

test('risk categories preserve the configured 35 and 70 percent boundaries', () => {
  assert.equal(classifyRisk(0), 'Low');
  assert.equal(classifyRisk(34.9), 'Low');
  assert.equal(classifyRisk(35), 'Moderate');
  assert.equal(classifyRisk(69.9), 'Moderate');
  assert.equal(classifyRisk(70), 'High');
  assert.equal(classifyRisk(100), 'High');
});

test('a missing model output or invalid probability is rejected, never defaulted', () => {
  assert.throws(() => calculateHealthRiskScore([{ diseaseKey: 'diabetes', probability: 20 }]), /Both diabetes and heart_disease/);
  assert.throws(() => calculateHealthRiskScore([
    { diseaseKey: 'diabetes', probability: 120 },
    { diseaseKey: 'heart_disease', probability: 20 },
  ]), /invalid probability/);
  assert.throws(() => classifyRisk(Number.NaN), /finite percentage/);
});
