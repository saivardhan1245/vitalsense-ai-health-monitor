/**
 * Doctor Visit Summary: data assembly, PDF rendering, missing-data handling and
 * owner scoping.
 *
 * PDF assertions decode the generated document rather than trusting a byte
 * count, so a broken layout or a fabricated value would fail the test.
 */

const test = require('node:test');
const assert = require('node:assert');
const zlib = require('node:zlib');

const {
  summariseAdherence,
  renderVisitSummaryPdf,
  formatValue,
  formatDate,
  NOT_RECORDED,
  SUMMARY_FIELDS,
} = require('../../services/visitSummary');

const day = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-12-01T10:00:00.000Z');

/** Extract visible text runs from a PDFKit-produced PDF buffer. */
function extractPdfText(buffer) {
  const text = [];
  const source = buffer;
  let index = 0;

  while (index < source.length) {
    const start = source.indexOf('stream', index);
    if (start === -1) break;
    let dataStart = start + 'stream'.length;
    while (source[dataStart] === 0x0d || source[dataStart] === 0x0a) dataStart += 1;
    const end = source.indexOf('endstream', dataStart);
    if (end === -1) break;
    const raw = source.subarray(dataStart, end);

    let decoded = null;
    for (const candidate of [raw, raw.subarray(0, raw.length - 2)]) {
      try { decoded = zlib.inflateSync(candidate); break; } catch { /* try next */ }
    }
    index = end + 'endstream'.length;
    if (!decoded) continue;

    for (const line of decoded.toString('latin1').split('\n')) {
      if (!line.includes('TJ')) continue;
      const pattern = /<([0-9a-fA-F]+)>|\(((?:[^()\\]|\\.)*)\)/g;
      let match;
      let run = '';
      while ((match = pattern.exec(line)) !== null) {
        run += match[1] ? Buffer.from(match[1], 'hex').toString('latin1') : match[2];
      }
      if (run.trim()) text.push(run.trim());
    }
  }

  return text.join('\n');
}

function baseData(overrides = {}) {
  return {
    generatedAt: NOW.toISOString(),
    windowDays: 30,
    windowFrom: new Date(NOW.getTime() - 30 * day).toISOString(),
    windowTo: NOW.toISOString(),
    readingCount: 2,
    metrics: [
      { field: 'systolic', label: 'Systolic blood pressure', unit: 'mmHg', reference: '90-130 mmHg', latest: { value: 122, recordedAt: NOW } },
      { field: 'glucose', label: 'Blood glucose', unit: 'mg/dL', reference: '70-140 mg/dL', latest: null },
    ],
    readings: [
      {
        recordedAt: NOW,
        values: { systolic: 122, diastolic: 78, glucose: null, heartRate: 74, spo2: 98, temperature: 98.2 },
        symptoms: ['Fatigue'],
        findings: [],
      },
    ],
    trends: [],
    baseline: { metrics: [{ label: 'Systolic blood pressure', unit: 'mmHg', requiredDataPoints: 5, status: 'within_baseline', baseline: { usualLow: 118, usualHigh: 126 }, latest: { value: 122 }, recentTrend: { direction: 'stable' } }] },
    medicines: [{ medicineName: 'Metformin', dosage: '500 mg', frequency: 'twice_daily', times: ['08:00', '20:00'], active: true }],
    adherence: { taken: 5, missed: 1, pending: 0, overdue: [], decided: 6, adherencePercent: 83 },
    symptoms: [{ key: 'fatigue', label: 'Fatigue', occurrences: 2 }],
    predictions: [{ disease: 'Diabetes risk', probability: 42, riskLevel: 'Moderate', createdAt: NOW }],
    predictionBatchId: 'batch-1',
    ...overrides,
  };
}

// --- formatting helpers -----------------------------------------------------

test('formatValue reports missing values instead of inventing them', () => {
  assert.equal(formatValue(null, 'mmHg'), NOT_RECORDED);
  assert.equal(formatValue(undefined, 'mg/dL'), NOT_RECORDED);
  assert.equal(formatValue(NaN, 'bpm'), NOT_RECORDED);
  assert.equal(formatValue(122, 'mmHg'), '122 mmHg');
  assert.equal(formatValue(98.65, '%'), '98.7 %');
  assert.equal(formatValue(42.0, 'kg'), '42 kg');
});

test('formatDate handles missing and invalid dates', () => {
  assert.equal(formatDate(null), NOT_RECORDED);
  assert.equal(formatDate('not-a-date'), NOT_RECORDED);
  assert.equal(formatDate(new Date('2026-12-01T00:00:00Z')), '2026-12-01');
});

// --- adherence --------------------------------------------------------------

test('adherence counts only doses inside the window', () => {
  const inside = new Date(NOW.getTime() - 2 * day);
  const outside = new Date(NOW.getTime() - 90 * day);
  const reminders = [
    {
      medicineName: 'Metformin',
      dosage: '500 mg',
      history: [
        { scheduledFor: inside, status: 'taken' },
        { scheduledFor: inside, status: 'taken' },
        { scheduledFor: inside, status: 'missed' },
        { scheduledFor: outside, status: 'taken' },
      ],
    },
  ];
  const result = summariseAdherence(reminders, new Date(NOW.getTime() - 30 * day));
  assert.equal(result.taken, 2);
  assert.equal(result.missed, 1);
  assert.equal(result.decided, 3);
  assert.equal(result.adherencePercent, 67);
});

test('adherence is null rather than zero when no doses were decided', () => {
  const result = summariseAdherence([{ medicineName: 'A', dosage: '1', history: [] }], new Date(NOW.getTime() - 30 * day));
  assert.equal(result.decided, 0);
  assert.equal(result.adherencePercent, null);
});

test('adherence handles reminders with no history field', () => {
  const result = summariseAdherence([{ medicineName: 'A', dosage: '1' }], NOW);
  assert.equal(result.decided, 0);
  assert.equal(result.taken, 0);
});

// --- request contract -------------------------------------------------------

test('the days parameter is bounded so a PDF cannot assemble unbounded history', () => {
  const { validateVisitSummaryQuery } = require('../../middleware/validators');

  assert.deepEqual(validateVisitSummaryQuery({}), { days: 30 });
  assert.deepEqual(validateVisitSummaryQuery({ days: '14' }), { days: 14 });
  assert.deepEqual(validateVisitSummaryQuery({ days: '0' }), { days: 1 });
  assert.deepEqual(validateVisitSummaryQuery({ days: '9999' }), { days: 365 });
  assert.deepEqual(validateVisitSummaryQuery({ days: 'abc' }), { days: 30 });
});

// --- PDF generation ---------------------------------------------------------

test('generates a valid PDF for a fully populated summary', async () => {
  const pdf = await renderVisitSummaryPdf(baseData(), { patient: { name: 'Asha Rao', age: 52 } });

  assert.ok(Buffer.isBuffer(pdf));
  assert.ok(pdf.length > 1000, `expected a real document, got ${pdf.length} bytes`);
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
  assert.ok(pdf.subarray(-1024).toString('latin1').includes('%%EOF'), 'PDF must be terminated');

  const text = extractPdfText(pdf);
  assert.match(text, /Doctor Visit Summary/);
  assert.match(text, /Asha Rao/);
  assert.match(text, /Age:/);
  assert.match(text, /52 years/);
});

test('PDF contains the vitals, trends, medicines and adherence sections', async () => {
  const data = baseData({
    trends: [{ label: 'Systolic blood pressure', classification: 'stable', slopePerDay: 0.4, unit: 'mmHg', windowStart: NOW, windowEnd: NOW, dataPoints: 3 }],
  });
  const text = extractPdfText(await renderVisitSummaryPdf(data));

  assert.match(text, /LATEST RECORDED MEASUREMENTS/);
  assert.match(text, /122 mmHg/);
  assert.match(text, /TRENDS/);
  assert.match(text, /CURRENT MEDICINES/);
  assert.match(text, /Metformin/);
  assert.match(text, /MEDICATION ADHERENCE/);
  assert.match(text, /83%/);
  assert.match(text, /RECORDED SYMPTOMS/);
  assert.match(text, /Fatigue/);
});

test('PDF labels missing measurements instead of leaving blanks', async () => {
  const text = extractPdfText(await renderVisitSummaryPdf(baseData()));

  // Glucose has no recorded value and must be explicitly labelled.
  assert.match(text, /Blood glucose/);
  assert.match(text, /Not recorded/);
  // The reading table must not show a fabricated glucose number.
  assert.doesNotMatch(text, /Glucose\s*\n\s*\d+/, 'a glucose value must not be invented');
});

test('PDF states plainly when there is no data at all', async () => {
  const empty = baseData({
    readingCount: 0,
    metrics: SUMMARY_FIELDS.map((field) => ({ field, label: field, unit: '', reference: '', latest: null })),
    readings: [],
    trends: [],
    baseline: { metrics: [] },
    medicines: [],
    adherence: { taken: 0, missed: 0, pending: 0, overdue: [], decided: 0, adherencePercent: null },
    symptoms: [],
    predictions: [],
  });
  const text = extractPdfText(await renderVisitSummaryPdf(empty));

  assert.match(text, /No readings recorded in this period/);
  assert.match(text, /No medicines are recorded/);
  assert.match(text, /adherence cannot be calculated/i);
  assert.match(text, /No model estimate has been produced/i);
  // Still a valid, complete document.
  assert.match(text, /Doctor Visit Summary/);
});

test('the experimental-estimate disclaimer is always present', async () => {
  const text = extractPdfText(await renderVisitSummaryPdf(baseData()));
  assert.match(text, /EXPERIMENTAL/);
  assert.match(text, /not clinically validated/i);
  assert.match(text, /not a diagnosis/i);
  assert.match(text, /42%/);
});

test('a summary without predictions still warns about experimental estimates', async () => {
  const text = extractPdfText(await renderVisitSummaryPdf(baseData({ predictions: [], predictionBatchId: null })));
  assert.match(text, /No model estimate has been produced/i);
  // The document-level disclaimer must still be present.
  assert.match(text, /not clinically validated/i);
});

test('a medicine with no frequency renders a placeholder instead of failing the PDF', async () => {
  const data = baseData({
    medicines: [
      { medicineName: 'Metformin', dosage: '500 mg', frequency: undefined, times: ['08:00'], active: true },
      { medicineName: 'Amlodipine', dosage: '5 mg', frequency: '', times: [], active: false },
      { medicineName: 'Aspirin', dosage: '75 mg', frequency: 'once_daily', times: ['08:00'], active: true },
    ],
  });

  // Must not throw: one malformed row cannot fail the whole document.
  const pdf = await renderVisitSummaryPdf(data);
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');

  const text = extractPdfText(pdf);
  assert.match(text, /Metformin/);
  assert.match(text, /Amlodipine/);
  assert.match(text, /Aspirin/);
  // The missing frequencies fall back to the shared placeholder, not "undefined".
  assert.match(text, /Not recorded/);
  assert.doesNotMatch(text, /undefined/);
  // The valid frequency still renders in words.
  assert.match(text, /once daily/);
});

test('the PDF never contains laboratory or OCR sections', async () => {
  const text = extractPdfText(await renderVisitSummaryPdf(baseData()));

  // Section headings are rendered in upper case on their own line. The Reports /
  // OCR feature was removed in Phase 1 and must not reappear here.
  const headings = text.split('\n').filter((line) => line === line.toUpperCase() && /[A-Z]{4}/.test(line));
  assert.ok(!headings.some((line) => /LABORATORY|REPORT|OCR|UPLOAD/.test(line)),
    `unexpected section heading in PDF: ${headings.join(' | ')}`);

  // Any mention of laboratory work must be a negation, never a value.
  const laboratoryMentions = text.split('\n').filter((line) => /laborator/i.test(line));
  laboratoryMentions.forEach((line) => {
    assert.match(line, /no laboratory results/i, `laboratory content must only be negated: "${line}"`);
  });

  assert.doesNotMatch(text, /uploaded report/i);
});

test('personal baseline is presented separately from the reference range', async () => {
  const data = baseData({
    baseline: {
      metrics: [{
        label: 'Systolic blood pressure', unit: 'mmHg', requiredDataPoints: 5, status: 'unusual',
        baseline: { usualLow: 118, usualHigh: 126 }, latest: { value: 140 }, recentTrend: { direction: 'rising' },
      }],
    },
  });
  const text = extractPdfText(await renderVisitSummaryPdf(data));

  assert.match(text, /PERSONAL BASELINE/);
  assert.match(text, /118-126 mmHg/);
  assert.match(text, /Unusual for patient/);
  assert.match(text, /not a standard medical reference range/i);
});

test('a patient-less render still produces a document', async () => {
  const pdf = await renderVisitSummaryPdf(baseData(), { patient: null });
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
  const text = extractPdfText(pdf);
  assert.match(text, /Patient:/);
  assert.match(text, /Not provided/);
});

test('non-ASCII and punctuation in free text do not break rendering', async () => {
  const data = baseData({
    medicines: [{ medicineName: 'Métformine — 500 mg', dosage: '1 tab', frequency: 'once_daily', times: ['08:00'], active: true }],
  });
  const pdf = await renderVisitSummaryPdf(data);
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
});

test('an unsupported patient profile shape does not throw', async () => {
  const pdf = await renderVisitSummaryPdf(baseData(), { patient: { name: null, age: null, gender: null } });
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
});

test('the summary covers the five supported baseline metrics', () => {
  // Guards against silently narrowing the summary if constants change.
  assert.deepEqual(SUMMARY_FIELDS, ['systolic', 'diastolic', 'glucose', 'heartRate', 'spo2', 'temperature']);
});
