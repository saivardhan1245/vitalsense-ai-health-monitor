/** File signature and path handling are independent of the database. */

const test = require('node:test');
const assert = require('node:assert');
const PDFDocument = require('pdfkit');
const { getConfig } = require('../../config/env');
const { detectFileType, sanitizeOriginalFileName, getStoragePath, extractPdfReport } = require('../../controllers/reports.controller');

const USER_ID = '64b000000000000000000001';

async function makePdfBuffer(text) {
  const document = new PDFDocument({ margin: 48 });
  const chunks = [];
  const completed = new Promise((resolve, reject) => {
    document.on('data', (chunk) => chunks.push(chunk));
    document.on('end', () => resolve(Buffer.concat(chunks)));
    document.on('error', reject);
  });
  document.fontSize(12).text(text);
  document.end();
  return completed;
}

test('recognizes supported file signatures rather than trusting extensions', () => {
  assert.equal(detectFileType(Buffer.from('%PDF-1.7\n')), 'pdf');
  assert.equal(detectFileType(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00])), 'png');
  assert.equal(detectFileType(Buffer.from([0xff, 0xd8, 0xff, 0xe0])), 'jpg');
  assert.equal(detectFileType(Buffer.from('not a report')), null);
});

test('extracts actual text from a PDF using the Buffer-compatible PDF.js input view', async () => {
  const pdf = await makePdfBuffer([
    'Laboratory Report',
    'Fasting glucose: 168 mg/dL (Reference: 70-99 mg/dL) H',
    'HbA1c: 7.2% (Reference: 4.0-5.6%)',
  ].join('\n'));
  const result = await extractPdfReport(pdf);

  assert.equal(result.processingStatus, 'processed');
  assert.match(result.rawTextExtract, /Laboratory Report/);
  assert.deepEqual(result.extractedParameters.map((item) => item.status), ['high', 'high']);
  assert.equal(result.extractedParameters[0].value, '168');
  assert.equal(result.extractedParameters[1].unit, '%');
});

test('sanitizes user filenames and keeps disk names independent of client paths', () => {
  assert.equal(sanitizeOriginalFileName('C:\\fakepath\\panel.pdf', 'pdf'), 'panel.pdf');
  assert.equal(sanitizeOriginalFileName('../../report<1>.pdf', 'pdf'), 'report_1_.pdf');
  assert.equal(sanitizeOriginalFileName('', 'png'), 'report.png');
});

test('storage keys are constrained to the authenticated patient directory', () => {
  const filePath = getStoragePath(`${USER_ID}/00000000-0000-4000-8000-000000000000.pdf`, USER_ID);
  assert.ok(filePath.startsWith(`${getConfig().uploadDir}${require('path').sep}`));
  assert.throws(() => getStoragePath('other-user/file.pdf', USER_ID), (error) => error.statusCode === 404);
  assert.throws(() => getStoragePath(`${USER_ID}/../secret.pdf`, USER_ID), (error) => error.statusCode === 404);
});
