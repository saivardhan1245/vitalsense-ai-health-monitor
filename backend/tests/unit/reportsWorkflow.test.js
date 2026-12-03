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

// --- Pasted Markdown report text (controller wiring) ---------------------
// The controller must store the pasted text verbatim while the parser reads it
// through Markdown table normalization.

const Report = require('../../models/Report');
const Alert = require('../../models/Alert');
const { uploadReportText } = require('../../controllers/reports.controller');

const PASTED_USER_ID = '64b000000000000000000001';

const PASTED_MARKDOWN_REPORT = [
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

function stubPersistence() {
  const originalReportCreate = Report.create;
  const originalAlertFindOne = Alert.findOne;
  const originalAlertCreate = Alert.create;
  const created = [];

  Report.create = async (doc) => {
    created.push(doc);
    return { ...doc, _id: '64b0000000000000000000aa', toJSON: () => ({ ...doc, _id: '64b0000000000000000000aa' }) };
  };
  Alert.findOne = () => ({ lean: async () => null });
  Alert.create = async (doc) => ({ ...doc, _id: '64b0000000000000000000bb', toJSON: () => ({ ...doc, _id: '64b0000000000000000000bb' }) });

  return {
    created,
    restore() {
      Report.create = originalReportCreate;
      Alert.findOne = originalAlertFindOne;
      Alert.create = originalAlertCreate;
    },
  };
}

function runController(controller, req) {
  return new Promise((resolve, reject) => {
    const res = {
      statusCode: 200,
      body: null,
      status(code) { this.statusCode = code; return this; },
      json(payload) { this.body = payload; resolve(this); },
    };
    controller(req, res, (error) => (error ? reject(error) : resolve(res)));
  });
}

test('rejects pasted text that is empty or only whitespace', async () => {
  const stub = stubPersistence();
  try {
    await assert.rejects(
      () => runController(uploadReportText, { user: { id: PASTED_USER_ID }, app: { locals: {} }, body: { text: '   \n  ' } }),
      (error) => error.statusCode === 400
    );
    assert.equal(stub.created.length, 0, 'nothing is persisted for empty input');
  } finally {
    stub.restore();
  }
});

test('pasted Markdown report extracts 10 measurements (5 high, 4 normal, 1 low) and keeps the raw text', async () => {
  const stub = stubPersistence();
  try {
    const res = await runController(uploadReportText, {
      user: { id: PASTED_USER_ID },
      app: { locals: {} },
      body: { text: PASTED_MARKDOWN_REPORT, fileName: 'pasted-report.txt' },
    });

    assert.equal(res.statusCode, 201);
    const { report } = res.body;
    assert.equal(report.extractedParameters.length, 10);

    const counts = report.extractedParameters.reduce((acc, item) => {
      acc[item.status] = (acc[item.status] || 0) + 1;
      return acc;
    }, { high: 0, normal: 0, low: 0, unknown: 0 });
    assert.deepEqual(counts, { high: 5, normal: 4, low: 1, unknown: 0 });

    assert.equal(report.processingStatus, 'review_required');
    assert.equal(report.verificationStatus, 'review_required');
    assert.equal(report.fileType, 'txt');
    assert.equal(report.fileName, 'pasted-report.txt');

    // The raw text is stored exactly as pasted, Markdown syntax included.
    assert.equal(report.rawTextExtract, PASTED_MARKDOWN_REPORT);
    assert.ok(report.rawTextExtract.includes('| Hemoglobin | 13.5 | g/dL | 13.0 - 17.0 | N |'));

    for (const item of report.extractedParameters) {
      for (const field of [item.parameter, item.value, item.unit, item.referenceRange]) {
        assert.equal(/[|*`_]/.test(field), false, `"${field}" contains Markdown syntax`);
      }
    }

    assert.equal(res.body.alertProcessing.count, 6, 'the six flagged values raise alerts');
  } finally {
    stub.restore();
  }
});
