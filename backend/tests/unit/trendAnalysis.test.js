/** Descriptive trend analysis uses observed timestamps and reference ranges. */

const test = require('node:test');
const assert = require('node:assert');
const { analyzeTrends, trendForField, distanceFromReference } = require('../../utils/trendAnalysis');

const day = 24 * 60 * 60 * 1000;
function readings(field, values, start = Date.UTC(2026, 0, 1)) {
  return values.map((value, index) => ({ recordedAt: new Date(start + index * day), [field]: value }));
}

test('detects a worsening high-side systolic trend from real dated readings', () => {
  const result = analyzeTrends(readings('systolic', [120, 131, 145]));
  const signal = result.find((item) => item.field === 'systolic');
  assert.ok(signal);
  assert.equal(signal.classification, 'worsening');
  assert.equal(signal.worsening, true);
  assert.equal(signal.dataPoints, 3);
  assert.equal(signal.first, 120);
  assert.equal(signal.latest, 145);
  assert.ok(signal.slopePerDay > 0);
  assert.equal(signal.latestDistanceFromReference, 15);
});

test('detects worsening low-side oxygen saturation and does not reverse direction', () => {
  const result = trendForField(readings('spo2', [98, 96, 92]), 'spo2');
  assert.equal(result.classification, 'worsening');
  assert.ok(result.slopePerDay < 0);
  assert.equal(result.latestDistanceFromReference, 3);
});

test('classifies a trend returning toward the reference range as improving', () => {
  const result = trendForField(readings('glucose', [220, 180, 145]), 'glucose');
  assert.equal(result.classification, 'improving');
  assert.equal(result.worsening, false);
  assert.ok(result.slopePerDay < 0);
});

test('stable normal measurements do not produce a worsening signal', () => {
  const result = analyzeTrends(readings('systolic', [118, 120, 119]));
  assert.equal(result.find((item) => item.field === 'systolic').classification, 'stable');
  assert.equal(result.some((item) => item.worsening), false);
});

test('requires at least three finite readings spanning one day', () => {
  assert.equal(trendForField(readings('glucose', [100, 160]), 'glucose'), null);
  const shortSpan = [0, 10, 20].map((minutes, index) => ({
    recordedAt: new Date(Date.UTC(2026, 0, 1) + minutes * 60_000),
    glucose: [100, 130, 160][index],
  }));
  assert.equal(trendForField(shortSpan, 'glucose'), null);
  assert.deepEqual(analyzeTrends(null), []);
});

test('missing and invalid measurements are excluded rather than defaulted', () => {
  const series = [
    { recordedAt: new Date(0), glucose: 100 },
    { recordedAt: new Date(day), glucose: null },
    { recordedAt: new Date(day * 2), glucose: 160 },
    { recordedAt: new Date(day * 3), glucose: 'unknown' },
  ];
  assert.equal(trendForField(series, 'glucose'), null);
  assert.equal(distanceFromReference('glucose', Number.NaN), null);
});
