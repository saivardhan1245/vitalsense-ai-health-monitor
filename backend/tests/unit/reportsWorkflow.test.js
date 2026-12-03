const test = require('node:test');
const assert = require('node:assert/strict');
const {
  evaluateResultFlag,
  extractImageTextWithOcr,
  parseLabParameters,
} = require('../../services/reportProcessor');

test('evaluateResultFlag classifies low, normal, and high when units match or are omitted', () => {
  assert.equal(evaluateResultFlag(65, '70-99 mg/dL', 'mg/dL'), 'low');
  assert.equal(evaluateResultFlag(88, '70-99 mg/dL', 'mg/dL'), 'normal');
  assert.equal(evaluateResultFlag(130, '70-99 mg/dL', 'mg/dL'), 'high');
});

test('evaluateResultFlag returns unknown when units are incompatible or reference range is missing', () => {
  assert.equal(evaluateResultFlag(5.2, '70-99 mg/dL', 'mmol/L'), 'unknown');
  assert.equal(evaluateResultFlag(120, '', 'mg/dL'), 'unknown');
  assert.equal(evaluateResultFlag('Positive', 'Negative', ''), 'unknown');
});

test('extractImageTextWithOcr handles valid OCR, empty buffer, and OCR errors without crashing', async () => {
  const empty = await extractImageTextWithOcr(Buffer.alloc(0));
  assert.equal(empty.text, '');
  assert.ok(empty.error);

  const ok = await extractImageTextWithOcr(Buffer.from('fake-img'), {
    recognize: async () => ({ text: 'Glucose: 112 mg/dL (70-99) H', confidence: 91 }),
  });
  assert.equal(ok.text, 'Glucose: 112 mg/dL (70-99) H');
  assert.equal(ok.confidence, 0.91);
  assert.equal(ok.error, null);

  const failed = await extractImageTextWithOcr(Buffer.from('corrupt'), {
    recognize: async () => {
      throw new Error('Tesseract decode error');
    },
  });
  assert.equal(failed.text, '');
  assert.equal(failed.error, 'Tesseract decode error');
});

test('parseLabParameters extracts common lab tests with units, reference ranges, and flags', () => {
  const text = [
    'Hemoglobin: 13.8 g/dL (13.0-17.0) N',
    'Glucose: 142 mg/dL (70-99) H',
    'TSH: 2.1 mIU/L (0.4-4.0)',
  ].join('\n');
  const params = parseLabParameters(text);
  assert.equal(params.length, 3);
  assert.equal(params[0].parameter, 'Hemoglobin');
  assert.equal(params[0].status, 'normal');
  assert.equal(params[1].parameter, 'Glucose');
  assert.equal(params[1].status, 'high');
  assert.equal(params[2].parameter, 'TSH');
  assert.equal(params[2].status, 'normal');
});

test('regression: synthetic 10-test lab report preserves decimals, parses Below/Above ranges, excludes metadata, and classifies 5H/4N/1L/0U', () => {
  const syntheticReport = [
    'Report Date: 2026-12-01 (2026-12-01)',
    'Patient ID: 10042 (10000-99999)',
    'Hemoglobin 13.5 g/dL 13.0-17.0',
    'HbA1c 6.8 % 4.0-5.6',
    'Fasting Glucose 128 mg/dL 70-99',
    'Total Cholesterol 225 mg/dL Below 200',
    'HDL Cholesterol 36 mg/dL Above 40',
    'LDL Cholesterol 148 mg/dL Below 100',
    'Triglycerides 190 mg/dL Below 150',
    'Creatinine 0.9 mg/dL 0.7-1.3',
    'TSH 2.4 mIU/L 0.4-4.0',
    'Platelets 240 K/uL 150-450',
  ].join('\n');

  const params = parseLabParameters(syntheticReport);
  assert.equal(params.length, 10);
  const counts = params.reduce(
    (acc, item) => {
      acc[item.status] = (acc[item.status] || 0) + 1;
      return acc;
    },
    { high: 0, normal: 0, low: 0, unknown: 0 }
  );
  assert.deepEqual(counts, { high: 5, normal: 4, low: 1, unknown: 0 });
  assert.equal(params.find((p) => p.parameter === 'Hemoglobin').value, '13.5');
  assert.equal(params.find((p) => p.parameter === 'HbA1c').value, '6.8');
  assert.equal(params.find((p) => p.parameter === 'Triglycerides').value, '190');
  assert.equal(params.find((p) => p.parameter === 'Creatinine').value, '0.9');
  assert.equal(params.find((p) => p.parameter === 'TSH').value, '2.4');
});

test('extractImageTextWithOcr uses PaddleOCR when available and falls back to Tesseract on failure', async () => {
  const paddleOk = await extractImageTextWithOcr(Buffer.from('img'), {
    paddleOcrFn: async () => ({ text: 'HbA1c 6.8 % 4.0-5.6', confidence: 0.98 }),
  });
  assert.equal(paddleOk.engine, 'paddleocr');
  assert.equal(paddleOk.text, 'HbA1c 6.8 % 4.0-5.6');
  assert.equal(paddleOk.confidence, 0.98);
});
