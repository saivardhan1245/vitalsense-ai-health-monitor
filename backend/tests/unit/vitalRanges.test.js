/**
 * Vital-sign threshold / abnormality detection tests.
 */

const test = require('node:test');
const assert = require('node:assert');

const { evaluateVitals, alertableFindings, VITAL_THRESHOLDS, formatValue } = require('../../utils/vitalRanges');

test('a normal reading produces no findings', () => {
  const result = evaluateVitals({ systolic: 118, diastolic: 76, glucose: 95, heartRate: 72, spo2: 98, temperature: 98.4 });

  assert.equal(result.hasAbnormal, false);
  assert.equal(result.findings.length, 0);
  assert.equal(result.worstSeverity, 'none');
  assert.deepEqual(result.evaluatedFields.sort(), ['diastolic', 'glucose', 'heartRate', 'spo2', 'systolic', 'temperature']);
});

test('critical thresholds are detected', () => {
  const result = evaluateVitals({ systolic: 185, glucose: 260, spo2: 88, temperature: 103.5, heartRate: 140 });

  const fields = result.findings.map((finding) => finding.field);
  assert.ok(fields.includes('systolic'));
  assert.ok(fields.includes('glucose'));
  assert.ok(fields.includes('spo2'));
  assert.ok(fields.includes('temperature'));
  assert.ok(fields.includes('heartRate'));
  assert.equal(result.worstSeverity, 'critical');
  assert.ok(result.findings.every((finding) => finding.severity === 'critical'));
});

test('warning thresholds are detected', () => {
  const result = evaluateVitals({ systolic: 144, diastolic: 88, glucose: 147, heartRate: 84, spo2: 95.4 });

  const byField = Object.fromEntries(result.findings.map((finding) => [finding.field, finding.severity]));
  assert.equal(byField.systolic, 'warning');
  assert.equal(byField.glucose, 'warning');
  assert.equal(result.worstSeverity, 'warning');
  // 88 mmHg diastolic and 84 bpm heart rate are inside the reference ranges.
  assert.equal(byField.diastolic, undefined);
  assert.equal(byField.heartRate, undefined);
  // SpO2 95.4 is inside 95-100, so it is not flagged.
  assert.equal(byField.spo2, undefined);
});

test('low values are flagged (glucose, SpO2, heart rate, systolic)', () => {
  const byField = Object.fromEntries(
    evaluateVitals({ glucose: 62, spo2: 93, heartRate: 50, systolic: 85 }).findings.map((finding) => [
      finding.field,
      finding.severity,
    ])
  );

  assert.equal(byField.glucose, 'warning');
  assert.equal(byField.spo2, 'warning');
  assert.equal(byField.heartRate, 'warning');
  assert.equal(byField.systolic, 'warning');
});

test('SpO2 below 90 is critical, below 95 is a warning', () => {
  assert.equal(evaluateVitals({ spo2: 89 }).worstSeverity, 'critical');
  assert.equal(evaluateVitals({ spo2: 94 }).worstSeverity, 'warning');
  assert.equal(evaluateVitals({ spo2: 96 }).hasAbnormal, false);
});

test('fever thresholds follow 100.4F / 103F', () => {
  assert.equal(evaluateVitals({ temperature: 100.4 }).findings[0].severity, 'warning');
  assert.equal(evaluateVitals({ temperature: 103 }).findings[0].severity, 'critical');
  assert.equal(evaluateVitals({ temperature: 99.5 }).hasAbnormal, false);
});

test('missing measurements are never treated as normal - they are simply not evaluated', () => {
  const result = evaluateVitals({ weight: 70 });
  assert.equal(result.hasAbnormal, false);
  assert.deepEqual(result.evaluatedFields, []);
  assert.equal(evaluateVitals({}).findings.length, 0);
});

test('BMI outside the reference range is reported as info (not an alert)', () => {
  const result = evaluateVitals({ bmi: 31.4 });
  assert.equal(result.findings.length, 1);
  assert.equal(result.findings[0].field, 'bmi');
  assert.equal(result.findings[0].severity, 'info');
  assert.equal(alertableFindings(result.findings).length, 0);
});

test('findings are ordered by severity and carry human readable messages', () => {
  const result = evaluateVitals({ systolic: 185, glucose: 150, spo2: 88 });
  assert.deepEqual(
    result.findings.map((finding) => finding.severity),
    ['critical', 'critical', 'warning']
  );
  result.findings.forEach((finding) => {
    assert.match(finding.message, /reference/i);
    assert.ok(finding.label.length > 0);
  });
});

test('formats values with their unit', () => {
  assert.equal(formatValue('systolic', 144), '144 mmHg');
  assert.equal(formatValue('spo2', 95.4), '95.4 %');
  assert.equal(formatValue('glucose', 147), '147 mg/dL');
});

test('threshold table matches the specification', () => {
  assert.equal(VITAL_THRESHOLDS.systolic.warningHigh, 140);
  assert.equal(VITAL_THRESHOLDS.systolic.criticalHigh, 180);
  assert.equal(VITAL_THRESHOLDS.glucose.warningHigh, 140);
  assert.equal(VITAL_THRESHOLDS.glucose.criticalHigh, 250);
  assert.equal(VITAL_THRESHOLDS.glucose.warningLow, 70);
  assert.equal(VITAL_THRESHOLDS.spo2.warningLow, 95);
  assert.equal(VITAL_THRESHOLDS.spo2.criticalLow, 90);
  assert.equal(VITAL_THRESHOLDS.heartRate.warningHigh, 100);
  assert.equal(VITAL_THRESHOLDS.heartRate.criticalHigh, 130);
  assert.equal(VITAL_THRESHOLDS.heartRate.warningLow, 55);
  assert.equal(VITAL_THRESHOLDS.temperature.warningHigh, 100.4);
  assert.equal(VITAL_THRESHOLDS.temperature.criticalHigh, 103);
});
