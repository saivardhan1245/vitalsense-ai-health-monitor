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
