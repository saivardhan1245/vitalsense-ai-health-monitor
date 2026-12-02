/**
 * CSV export helper tests.
 *
 * json2csv quotes string values (headers and text fields) but leaves numbers
 * unquoted, which is valid RFC 4180 CSV and opens cleanly in Excel.
 */

const test = require('node:test');
const assert = require('node:assert');

const { toCsv, attachmentHeader } = require('../../utils/csv');

const FIELDS = [
  { label: 'recordedAt', value: 'recordedAt' },
  { label: 'systolic', value: 'systolic' },
  { label: 'glucose', value: 'glucose' },
  { label: 'symptoms', value: (row) => (row.symptoms || []).join('|') },
];

/** Strip the UTF-8 BOM (String.trim() would also remove it, so do it explicitly). */
function withoutBom(text) {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

test('produces a header row and one row per record', () => {
  const csv = toCsv(
    [
      { recordedAt: '2026-01-01T08:00:00.000Z', systolic: 130, glucose: 110, symptoms: ['fatigue'] },
      { recordedAt: '2026-01-02T08:00:00.000Z', systolic: 134, glucose: null, symptoms: [] },
    ],
    FIELDS
  );

  const lines = withoutBom(csv).trimEnd().split('\n');
  assert.equal(lines.length, 3);
  assert.equal(lines[0], '"recordedAt","systolic","glucose","symptoms"');
  assert.equal(lines[1], '"2026-01-01T08:00:00.000Z",130,110,"fatigue"');
  assert.equal(lines[2], '"2026-01-02T08:00:00.000Z",134,,""');
});

test('starts with a UTF-8 BOM so Excel renders non-ASCII correctly', () => {
  const csv = toCsv([{ recordedAt: 'x', systolic: 1, glucose: 2, symptoms: [] }], FIELDS);
  assert.equal(csv.charCodeAt(0), 0xfeff);
  assert.equal(withoutBom(csv).charCodeAt(0), 0x22, 'the BOM must be followed by the header');
});

test('quotes values containing commas and preserves non-ASCII text', () => {
  const csv = toCsv([{ recordedAt: 'a,b', systolic: 1, glucose: 2, symptoms: [] }], FIELDS);
  assert.ok(withoutBom(csv).includes('"a,b"'));

  const unicode = toCsv([{ recordedAt: 'Ünïcödé ✓', systolic: 1, glucose: 2, symptoms: [] }], FIELDS);
  assert.ok(unicode.includes('Ünïcödé ✓'));
});

test('joins multi-valued fields with a pipe separator', () => {
  const csv = toCsv([{ recordedAt: 'x', systolic: 1, glucose: 2, symptoms: ['fatigue', 'chest_pain'] }], FIELDS);
  assert.ok(withoutBom(csv).includes('"fatigue|chest_pain"'));
});

test('handles an empty row list by emitting only the header', () => {
  const csv = toCsv([], FIELDS);
  assert.equal(csv.charCodeAt(0), 0xfeff);
  assert.equal(withoutBom(csv).trim(), '"recordedAt","systolic","glucose","symptoms"');
});

test('builds a safe Content-Disposition header', () => {
  assert.equal(
    attachmentHeader('vitalsense-vitals-2026-12-01.csv'),
    `attachment; filename="vitalsense-vitals-2026-12-01.csv"; filename*=UTF-8''vitalsense-vitals-2026-12-01.csv`
  );
  // Quotes and newlines cannot break out of the header.
  const hostile = attachmentHeader('evil".csv\r\nX-Injected: 1');
  assert.ok(!hostile.includes('\r'));
  assert.ok(!hostile.includes('\n'));
  assert.equal(attachmentHeader(''), `attachment; filename="export.csv"; filename*=UTF-8''export.csv`);
});
