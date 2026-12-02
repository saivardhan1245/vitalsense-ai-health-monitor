/**
 * BMI calculation tests.
 */

const test = require('node:test');
const assert = require('node:assert');

const { calculateBmi, categorizeBmi, BMI_CATEGORIES } = require('../../utils/bmi');

test('calculates BMI from height (cm) and weight (kg)', () => {
  assert.equal(calculateBmi(158, 68), 27.2);
  assert.equal(calculateBmi(175, 70), 22.9);
  assert.equal(calculateBmi(180, 80), 24.7);
});

test('accepts numeric strings', () => {
  assert.equal(calculateBmi('158', '68'), 27.2);
});

test('returns null for missing or impossible input', () => {
  assert.equal(calculateBmi(null, 70), null);
  assert.equal(calculateBmi(170, undefined), null);
  assert.equal(calculateBmi(0, 70), null);
  assert.equal(calculateBmi(170, 0), null);
  assert.equal(calculateBmi('abc', 70), null);
  assert.equal(calculateBmi(170, -5), null);
});

test('categorises BMI values', () => {
  assert.equal(categorizeBmi(17.5), BMI_CATEGORIES.UNDERWEIGHT);
  assert.equal(categorizeBmi(22), BMI_CATEGORIES.NORMAL);
  assert.equal(categorizeBmi(27.2), BMI_CATEGORIES.OVERWEIGHT);
  assert.equal(categorizeBmi(31), BMI_CATEGORIES.OBESE);
  assert.equal(categorizeBmi(null), BMI_CATEGORIES.UNKNOWN);
  assert.equal(categorizeBmi(0), BMI_CATEGORIES.UNKNOWN);
});
