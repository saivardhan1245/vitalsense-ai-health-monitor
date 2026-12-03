/** Report parsing never infers values not printed in the source text. */

const test = require('node:test');
const assert = require('node:assert');
const {
  parseReference,
  statusFromReference,
  normalizeMarkdownRow,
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

// --- Markdown table rows -------------------------------------------------
// Pasted reports may be Markdown tables. Pipes and emphasis markers belong to
// the table syntax, never to the extracted parameter name, unit or range.

const MARKDOWN_TABLE_REPORT = [
  '# Comprehensive Metabolic Panel',
  '',
  '| Test | Result | Unit | Reference Range | Flag |',
  '|------|--------|------|-----------------|------|',
  '| Hemoglobin | 13.5 | g/dL | 13.0 - 17.0 | N |',
  '| HbA1c | 6.8 | % | 4.0 - 5.6 | H |',
  '| Fasting Glucose | 128 | mg/dL | 70 - 99 | H |',
  '| Total Cholesterol | 225 | mg/dL | 0 - 200 | H |',
  '| HDL Cholesterol | 36 | mg/dL | 40 - 60 | L |',
  '| LDL Cholesterol | 148 | mg/dL | 0 - 100 | H |',
  '| Triglycerides | 190 | mg/dL | 0 - 150 | H |',
  '| Creatinine | 0.9 | mg/dL | 0.7 - 1.3 | N |',
  '| TSH | 2.5 | mIU/L | 0.4 - 4.0 | N |',
  '| Platelets | 240 | K/uL | 150 - 450 | N |',
].join('\n');

test('parses Markdown table rows and matches the equivalent plain-text report', () => {
  const params = parseLabParameters(MARKDOWN_TABLE_REPORT);
  assert.equal(params.length, 10, 'all ten Markdown rows are extracted');

  const counts = params.reduce((acc, item) => {
    acc[item.status] = (acc[item.status] || 0) + 1;
    return acc;
  }, { high: 0, normal: 0, low: 0, unknown: 0 });
  assert.deepEqual(counts, { high: 5, normal: 4, low: 1, unknown: 0 });
});

test('Markdown table parsing preserves decimals and printed units exactly', () => {
  const params = parseLabParameters(MARKDOWN_TABLE_REPORT);
  const byName = (name) => params.find((item) => item.parameter === name);

  assert.equal(byName('Hemoglobin').value, '13.5');
  assert.equal(byName('HbA1c').value, '6.8');
  assert.equal(byName('Triglycerides').value, '190');
  assert.equal(byName('TSH').value, '2.5');
  assert.equal(byName('Creatinine').value, '0.9');
  assert.equal(byName('Creatinine').unit, 'mg/dL');
  assert.equal(byName('TSH').unit, 'mIU/L');
  assert.equal(byName('Platelets').referenceRange, '150 - 450');
});

test('Markdown table output never leaks pipes or emphasis markers into values', () => {
  const params = parseLabParameters(MARKDOWN_TABLE_REPORT);
  for (const item of params) {
    for (const field of [item.parameter, item.value, item.unit, item.referenceRange]) {
      assert.equal(/[|*`_]/.test(field), false, `"${field}" contains Markdown syntax`);
    }
  }
});

test('strips bold and code-span formatting from table cells', () => {
  const params = parseLabParameters([
    '| **Test** | **Result** | **Unit** | **Reference Range** | **Flag** |',
    '|:---|:---|---:|---:|:---|',
    '| **Hemoglobin** | **13.5** | **g/dL** | **13.0 - 17.0** | N |',
    '| `Platelets` | `240` | `K/uL` | `150 - 450` | N |',
  ].join('\n'));

  assert.deepEqual(params.map((item) => item.parameter), ['Hemoglobin', 'Platelets']);
  assert.deepEqual(params.map((item) => item.unit), ['g/dL', 'K/uL']);
  assert.deepEqual(params.map((item) => item.status), ['normal', 'normal']);
});

test('supports table rows without outer pipes and keeps header/separator rows empty', () => {
  const params = parseLabParameters([
    'Hemoglobin | 13.5 | g/dL | 13.0 - 17.0 | N',
    'HbA1c | 6.8 | % | 4.0 - 5.6 | H',
  ].join('\n'));
  assert.deepEqual(params.map((item) => item.status), ['normal', 'high']);

  const headingsOnly = parseLabParameters([
    '| Test | Result | Unit | Reference Range | Flag |',
    '|---|---|---|---|---|',
    '|:--|--:|:--|--:|:--|',
  ].join('\n'));
  assert.deepEqual(headingsOnly, [], 'a header or separator row never becomes a measurement');
});

test('Markdown normalization does not alter plain, colon-style or OCR rows', () => {
  const plainRows = [
    'Fasting glucose        168 mg/dL      70-99        H',
    'HbA1c                  6.9 %          4.0-5.6      H',
    'Hemoglobin: 13.8 g/dL (13.0-17.0) N',
    'Glucose: 142 mg/dL (70-99) H',
    'Note | collected at 08:00',
  ].join('\n');
  const params = parseLabParameters(plainRows);
  assert.deepEqual(params.map((item) => item.parameter), ['Fasting glucose', 'HbA1c', 'Hemoglobin', 'Glucose']);
  assert.deepEqual(params.map((item) => item.value), ['168', '6.9', '13.8', '142']);
  // A single pipe inside prose is not a table and stays on its original line.
  assert.equal(normalizeMarkdownRow('Note | collected at 08:00'), 'Note | collected at 08:00');
  assert.equal(normalizeMarkdownRow('Hemoglobin 13.5 g/dL 13.0-17.0 N'), 'Hemoglobin 13.5 g/dL 13.0-17.0 N');
});

test('normalizeMarkdownRow flattens cells and blanks separator rows', () => {
  assert.equal(normalizeMarkdownRow('| Hemoglobin | 13.5 | g/dL | N |'), 'Hemoglobin 13.5 g/dL N');
  assert.equal(normalizeMarkdownRow('|------|--------|------|'), '');
  assert.equal(normalizeMarkdownRow('|:---|:---:|---:|'), '');
  assert.equal(normalizeMarkdownRow('|---|'), '');
  assert.equal(normalizeMarkdownRow('**Total Cholesterol** | **225** | mg/dL | H'), 'Total Cholesterol 225 mg/dL H');
});
