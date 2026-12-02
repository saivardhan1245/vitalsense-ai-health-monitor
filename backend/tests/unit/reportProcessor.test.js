/** Report parsing never infers values not printed in the source text. */

const test = require('node:test');
const assert = require('node:assert');
const {
  parseReference,
  statusFromReference,
  parseLabParameters,
  summarizeParameters,
  MAX_PARAMETERS,
} = require('../../services/reportProcessor');

test('parses report rows with printed reference ranges and H/L/N flags', () => {
  const text = [
    'Fasting glucose        168 mg/dL      70-99        H',
    'HbA1c                  6.9 %          4.0-5.6      H',
    'Total cholesterol      236 mg/dL      < 200        H',
    'HDL cholesterol         38 mg/dL      > 40         L',
    'Hemoglobin             12.8 g/dL      12.0-15.5    N',
  ].join('\n');
  const parameters = parseLabParameters(text);
  assert.equal(parameters.length, 5);
  assert.deepEqual(parameters.map((item) => item.status), ['high', 'high', 'high', 'low', 'normal']);
  assert.equal(parameters[0].value, '168');
  assert.equal(parameters[0].unit, 'mg/dL');
  assert.equal(parameters[2].referenceRange, '< 200');
});

test('parses colon-style lines and compares against the report-provided interval', () => {
  const parameters = parseLabParameters([
    'Sodium: 138 mmol/L (reference 135-145)',
    'Potassium: 5.7 mmol/L (ref 3.5-5.1)',
    'HDL: 32 mg/dL (reference > 40)',
  ].join('\n'));
  assert.deepEqual(parameters.map((item) => item.status), ['normal', 'high', 'low']);
});

test('supports comparator and interval references with optional printed units', () => {
  assert.deepEqual(parseReference('< 200'), { kind: 'operator', operator: '<', value: 200 });
  assert.deepEqual(parseReference('>= 4.0'), { kind: 'operator', operator: '>=', value: 4 });
  assert.deepEqual(parseReference('3.5-5.0'), { kind: 'range', min: 3.5, max: 5 });
  assert.deepEqual(parseReference('70-99 mg/dL'), { kind: 'range', min: 70, max: 99 });
  assert.deepEqual(parseReference('4.0-5.6%'), { kind: 'range', min: 4, max: 5.6 });
  assert.equal(statusFromReference(200, '< 200'), 'high');
  assert.equal(statusFromReference(40, '> 40'), 'low');
  assert.equal(statusFromReference(4.2, '3.5-5.0'), 'normal');
  assert.equal(statusFromReference(5.8, '4.0-5.6%'), 'high');
});

test('parses colon-style lines with units inside the printed reference brackets', () => {
  const parameters = parseLabParameters([
    'Fasting glucose: 168 mg/dL (Reference: 70-99 mg/dL) H',
    'HbA1c: 7.2% (Reference: 4.0-5.6%)',
    'Total cholesterol: 182 mg/dL (Reference: < 200 mg/dL)',
  ].join('\n'));
  assert.deepEqual(parameters.map((item) => item.status), ['high', 'high', 'normal']);
  assert.deepEqual(parameters.map((item) => item.unit), ['mg/dL', '%', 'mg/dL']);
});

test('does not convert absent measurements or unreferenced numbers into normal values', () => {
  const parameters = parseLabParameters('Patient age: 52 years\nNo numeric lab values appear here.');
  assert.deepEqual(parameters, []);
  assert.match(summarizeParameters(parameters), /No laboratory values were extracted/);
});

test('deduplicates repeated lab labels and bounds extracted parameter count', () => {
  const text = Array.from({ length: MAX_PARAMETERS + 10 }, (_item, index) =>
    `Test ${index}: ${index + 1} mg/dL (reference 0-999)`
  ).join('\n');
  const parameters = parseLabParameters(text);
  assert.equal(parameters.length, MAX_PARAMETERS);
  assert.equal(parseLabParameters('Glucose: 100 mg/dL (70-140)\nGlucose: 110 mg/dL (70-140)').length, 1);
});

test('summary reports only extracted classifications and includes a clinician reminder', () => {
  const summary = summarizeParameters([
    { parameter: 'Glucose', value: '168', unit: 'mg/dL', status: 'high' },
    { parameter: 'Hemoglobin', value: '13.1', unit: 'g/dL', status: 'normal' },
    { parameter: 'Marker', value: '2.0', unit: '', status: 'unknown' },
  ]);
  assert.match(summary, /Glucose 168 mg\/dL \(high\)/);
  assert.match(summary, /within the printed reference range/);
  assert.match(summary, /could not be classified/);
  assert.match(summary, /qualified clinician/);
});
