/**
 * Authenticated report upload, extraction, retrieval and deletion.
 *
 * The application stores files under generated private keys and serves them
 * only after a user-scoped database lookup. PDF text is parsed locally; images
 * are retained as metadata-only because this service has no OCR engine.
 */

const crypto = require('crypto');
const fs = require('fs/promises');
const path = require('path');
const { randomUUID } = require('crypto');
const pdfParse = require('pdf-parse');
const Report = require('../models/Report');
const { getConfig } = require('../config/env');
const { LIMITS, REPORT_MIME_TYPES } = require('../config/constants');
const {
  parseLabParameters,
  summarizeParameters,
  evaluateResultFlag,
  extractImageTextWithOcr,
  MAX_TEXT_LENGTH,
} = require('../services/reportProcessor');
const { processAbnormalReport } = require('../services/alertEngine');
const ApiError = require('../utils/ApiError');
const { isValidObjectId } = require('../utils/objectId');
const { attachmentHeader } = require('../utils/csv');
const asyncHandler = require('../utils/asyncHandler');

const MIME_BY_TYPE = Object.freeze({ pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg' });
const PDF_MAGIC = Buffer.from('%PDF-');
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function detectFileType(buffer) {
  if (!Buffer.isBuffer(buffer)) return null;
  if (buffer.subarray(0, PDF_MAGIC.length).equals(PDF_MAGIC)) return 'pdf';
  if (buffer.subarray(0, PNG_MAGIC.length).equals(PNG_MAGIC)) return 'png';
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'jpg';
  return null;
}

function sanitizeOriginalFileName(originalName, fileType) {
  const basename = path.basename(String(originalName || '').replace(/\\/g, '/'));
  const cleaned = basename
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[<>:"|?*]/g, '_')
    .trim()
    .slice(0, 240);
  return cleaned || `report.${fileType}`;
}

function getStoragePath(storageKey, userId) {
  if (!storageKey || typeof storageKey !== 'string') return null;
  const normalizedKey = storageKey.replace(/\\/g, '/');
  if (!normalizedKey.startsWith(`${String(userId)}/`) || normalizedKey.split('/').includes('..')) {
    throw ApiError.notFound('Report file not found.');
  }
  const root = path.resolve(getConfig().uploadDir);
  const absolute = path.resolve(root, normalizedKey);
  if (!absolute.startsWith(`${root}${path.sep}`)) throw ApiError.notFound('Report file not found.');
  return absolute;
}

function assertFileMatchesName(file, fileType) {
  const extension = path.extname(String(file.originalname || '')).toLowerCase();
  const validExtensions = fileType === 'jpg' ? ['.jpg', '.jpeg'] : [`.${fileType}`];
  const suppliedMime = String(file.mimetype || '').toLowerCase();
  if (!validExtensions.includes(extension) || (suppliedMime !== MIME_BY_TYPE[fileType] && suppliedMime !== 'application/octet-stream')) {
    throw new ApiError(415, 'The uploaded file content does not match its filename or media type.');
  }
}

async function extractPdfReport(buffer) {
  if (!Buffer.isBuffer(buffer)) throw new TypeError('PDF content must be supplied as a Buffer.');
  // pdf-parse's bundled PDF.js misidentifies Node's Buffer subclass on some
  // Node versions. Pass a Uint8Array view over the same bytes to keep the
  // parser's binary input handling correct without allocating another copy.
  const pdfBytes = new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  const parsed = await pdfParse(pdfBytes);
  const rawTextExtract = String(parsed.text || '').slice(0, MAX_TEXT_LENGTH).trim();
  if (!rawTextExtract) {
    return {
      rawTextExtract: '',
      extractedParameters: [],
      processingStatus: 'no_text',
      summary: 'No readable text was extracted from this PDF. No measurements were inferred.',
    };
  }

  const extractedParameters = parseLabParameters(rawTextExtract);
  return {
    rawTextExtract,
    extractedParameters,
    processingStatus: 'processed',
    summary: summarizeParameters(extractedParameters),
  };
}

async function lookupOwnedReport(id, userId) {
  if (!isValidObjectId(id)) throw ApiError.badRequest('Invalid report identifier.', [{ field: 'id', message: 'The report id must be a valid identifier.' }]);
  const report = await Report.findOne({ _id: id, user: userId });
  if (!report) throw ApiError.notFound('Report not found.');
  return report;
}

const uploadReport = asyncHandler(async function uploadReport(req, res) {
  if (!req.file || !Buffer.isBuffer(req.file.buffer) || req.file.buffer.length === 0) {
    throw ApiError.badRequest('Attach one PDF, PNG or JPG file using the "file" field.');
  }

  const fileType = detectFileType(req.file.buffer);
  if (!fileType) throw new ApiError(415, 'The uploaded file signature is not a supported PDF, PNG or JPG.');
  assertFileMatchesName(req.file, fileType);

  const userId = String(req.user.id);
  const fileName = sanitizeOriginalFileName(req.file.originalname, fileType);
  const storageKey = `${userId}/${randomUUID()}.${fileType}`;
  const filePath = getStoragePath(storageKey, userId);
  await fs.mkdir(path.dirname(filePath), { recursive: true, mode: 0o700 });
  await fs.writeFile(filePath, req.file.buffer, { flag: 'wx', mode: 0o600 });

  let rawTextExtract = '';
  let extractedParameters = [];
  let processingStatus = 'no_text';
  let verificationStatus = 'unverified';
  let summary;

  try {
    if (fileType === 'pdf') {
      const extraction = await extractPdfReport(req.file.buffer);
      rawTextExtract = extraction.rawTextExtract;
      extractedParameters = extraction.extractedParameters;
      processingStatus = extractedParameters.length > 0 ? 'review_required' : extraction.processingStatus;
      verificationStatus = extractedParameters.length > 0 ? 'review_required' : 'unverified';
      summary = extraction.summary;
    } else {
      const ocr = await extractImageTextWithOcr(req.file.buffer);
      rawTextExtract = ocr.text;
      extractedParameters = rawTextExtract ? parseLabParameters(rawTextExtract) : [];
      if (process.env.NODE_ENV !== 'production') {
        console.log('=== RAW OCR ===\n' + rawTextExtract);
        console.log('=== PARSED RESULTS ===\n' + JSON.stringify(extractedParameters, null, 2));
      }
      if (ocr.confidence !== null) {
        extractedParameters = extractedParameters.map((p) => ({ ...p, confidence: ocr.confidence }));
      }
      processingStatus = extractedParameters.length > 0 ? 'review_required' : (ocr.error ? 'failed' : 'no_text');
      verificationStatus = extractedParameters.length > 0 ? 'review_required' : 'unverified';
      summary = extractedParameters.length > 0
        ? summarizeParameters(extractedParameters)
        : (ocr.error
          ? 'Image stored securely, but OCR could not extract readable text.'
          : 'Image stored securely. No readable laboratory parameters were detected.');
    }
  } catch (_error) {
    processingStatus = 'failed';
    verificationStatus = 'unverified';
    rawTextExtract = '';
    extractedParameters = [];
    summary = 'Document extraction could not be completed. The original file is retained; no measurements were inferred.';
  }

  let report;
  try {
    report = await Report.create({
      user: req.user.id,
      fileName,
      fileType,
      mimeType: MIME_BY_TYPE[fileType],
      storageKey,
      fileSize: req.file.buffer.length,
      sha256: crypto.createHash('sha256').update(req.file.buffer).digest('hex'),
      processingStatus,
      verificationStatus,
      extractedParameters,
      summary,
      aiSummary: '',
      rawTextExtract,
    });
  } catch (error) {
    await fs.unlink(filePath).catch(() => {});
    throw error;
  }

  let alertProcessing = { status: 'complete', count: 0 };
  try {
    const alerts = await processAbnormalReport({
      userId: req.user.id,
      report,
      emitHealthAlert: req.app.locals.emitHealthAlert,
    });
    alertProcessing.count = alerts.length;
  } catch (error) {
    alertProcessing = { status: 'failed', count: 0 };
    console.error(`[reports] Alert generation failed for report ${String(report._id)}: ${error.message}`);
  }

  const responseReport = report.toJSON();
  delete responseReport.rawTextExtract;
  res.status(201).json({ report: responseReport, alertProcessing });
});

const listReports = asyncHandler(async function listReports(req, res) {
  const { limit, processingStatus } = req.validatedQuery;
  const filter = { user: req.user.id };
  if (processingStatus) filter.processingStatus = processingStatus;
  const reports = await Report.find(filter)
    .select('-rawTextExtract -storageKey -sha256')
    .sort({ createdAt: -1, _id: -1 })
    .limit(Math.min(limit, LIMITS.reportsMax))
    .lean();
  res.json({ reports, count: reports.length, limit });
});

const getReport = asyncHandler(async function getReport(req, res) {
  const report = await lookupOwnedReport(req.params.id, req.user.id);
  res.json({ report: report.toJSON() });
});

const downloadReport = asyncHandler(async function downloadReport(req, res) {
  const report = await lookupOwnedReport(req.params.id, req.user.id);
  const filePath = getStoragePath(report.storageKey, req.user.id);
  if (!filePath) throw ApiError.notFound('Report file not found.');

  let content;
  try {
    content = await fs.readFile(filePath);
  } catch (error) {
    if (error.code === 'ENOENT') throw ApiError.notFound('Report file not found.');
    throw error;
  }

  res.setHeader('Content-Type', REPORT_MIME_TYPES.includes(report.mimeType) ? report.mimeType : 'application/octet-stream');
  res.setHeader('Content-Disposition', attachmentHeader(report.fileName));
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Length', content.length);
  res.send(content);
});

const deleteReport = asyncHandler(async function deleteReport(req, res) {
  const report = await lookupOwnedReport(req.params.id, req.user.id);
  const filePath = getStoragePath(report.storageKey, req.user.id);
  if (filePath) {
    try {
      await fs.unlink(filePath);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  await Report.deleteOne({ _id: report._id, user: req.user.id });
  res.json({ deleted: true, reportId: String(report._id) });
});

const verifyReportResults = asyncHandler(async function verifyReportResults(req, res) {
  const report = await lookupOwnedReport(req.params.id, req.user.id);
  const incoming = Array.isArray(req.body?.results) ? req.body.results : null;
  if (!incoming || incoming.length === 0) {
    throw ApiError.badRequest('Provide at least one reviewed laboratory result to verify.');
  }

  const verifiedResults = [];
  for (let i = 0; i < incoming.length; i += 1) {
    const item = incoming[i] || {};
    const testName = String(item.testName || item.parameter || '').trim();
    const value = String(item.value ?? '').trim();
    if (!testName || !value) {
      throw ApiError.badRequest(`Row ${i + 1} must include both a test name and a result value.`);
    }
    const unit = String(item.unit || '').trim();
    const referenceRange = String(item.referenceRange || '').trim();
    const reportedFlag = String(item.reportedFlag || '').trim().toUpperCase();
    const numericVal = Number(value);
    const numericValue = Number.isFinite(numericVal) && value !== '' ? numericVal : null;
    const testDate = item.testDate ? new Date(item.testDate) : report.createdAt;
    const validDate = testDate instanceof Date && !Number.isNaN(testDate.getTime()) ? testDate : report.createdAt;
    const calculatedFlag = evaluateResultFlag(value, referenceRange, unit);

    verifiedResults.push({
      testName,
      value,
      numericValue,
      unit,
      referenceRange,
      testDate: validDate,
      reportedFlag: ['H', 'L', 'N'].includes(reportedFlag) ? reportedFlag : '',
      calculatedFlag,
      verificationStatus: 'verified',
    });
  }

  report.verifiedResults = verifiedResults;
  report.verificationStatus = 'verified';
  report.processingStatus = 'verified';
  report.verifiedAt = new Date();
  await report.save();

  res.json({ report: report.toJSON() });
});

const cancelReportReview = asyncHandler(async function cancelReportReview(req, res) {
  const report = await lookupOwnedReport(req.params.id, req.user.id);
  if (report.verificationStatus !== 'verified') {
    report.verificationStatus = 'unverified';
    await report.save();
  }
  res.json({ report: report.toJSON() });
});

const getVerifiedLabTrends = asyncHandler(async function getVerifiedLabTrends(req, res) {
  const reports = await Report.find({
    user: req.user.id,
    verificationStatus: 'verified',
    'verifiedResults.0': { $exists: true },
  })
    .select('fileName createdAt verifiedAt verifiedResults')
    .sort({ createdAt: 1 })
    .lean();

  const seriesMap = new Map();
  for (const report of reports) {
    for (const item of report.verifiedResults || []) {
      if (item.numericValue === null || !Number.isFinite(item.numericValue)) continue;
      const unitKey = String(item.unit || '').trim().toLowerCase();
      const key = `${item.testName.trim().toLowerCase()}::${unitKey}`;
      if (!seriesMap.has(key)) {
        seriesMap.set(key, {
          testName: item.testName.trim(),
          unit: String(item.unit || '').trim(),
          points: [],
        });
      }
      const date = item.testDate || report.verifiedAt || report.createdAt;
      seriesMap.get(key).points.push({
        date: new Date(date).toISOString(),
        value: item.numericValue,
        referenceRange: item.referenceRange || '',
        calculatedFlag: item.calculatedFlag || 'unknown',
        reportedFlag: item.reportedFlag || '',
        reportId: String(report._id),
        fileName: report.fileName,
      });
    }
  }

  const series = Array.from(seriesMap.values()).map((entry) => ({
    ...entry,
    points: entry.points.sort((a, b) => new Date(a.date) - new Date(b.date)),
  }));

  res.json({ series });
});

const uploadReportText = asyncHandler(async function uploadReportText(req, res) {
  const rawTextExtract = String(req.body?.text || '').slice(0, MAX_TEXT_LENGTH).trim();
  if (!rawTextExtract) {
    throw ApiError.badRequest('Paste laboratory report text before submitting.');
  }

  const fileName = sanitizeOriginalFileName(req.body?.fileName || 'pasted-report.txt', 'txt');
  const extractedParameters = parseLabParameters(rawTextExtract);
  const processingStatus = extractedParameters.length > 0 ? 'review_required' : 'no_text';
  const verificationStatus = extractedParameters.length > 0 ? 'review_required' : 'unverified';
  const summary = extractedParameters.length > 0
    ? summarizeParameters(extractedParameters)
    : 'No readable laboratory parameters were detected in the pasted text.';

  const report = await Report.create({
    user: req.user.id,
    fileName,
    fileType: 'txt',
    mimeType: null,
    storageKey: '',
    fileSize: Buffer.byteLength(rawTextExtract, 'utf8'),
    sha256: crypto.createHash('sha256').update(rawTextExtract, 'utf8').digest('hex'),
    processingStatus,
    verificationStatus,
    extractedParameters,
    summary,
    aiSummary: '',
    rawTextExtract,
  });

  let alertProcessing = { status: 'complete', count: 0 };
  try {
    const alerts = await processAbnormalReport({
      userId: req.user.id,
      report,
      emitHealthAlert: req.app.locals.emitHealthAlert,
    });
    alertProcessing = { status: 'complete', count: alerts.length };
  } catch (_error) {
    alertProcessing = { status: 'degraded', count: 0 };
  }

  res.status(201).json({ report: report.toJSON(), alertProcessing });
});

module.exports = {
  detectFileType,
  sanitizeOriginalFileName,
  getStoragePath,
  extractPdfReport,
  uploadReport,
  uploadReportText,
  listReports,
  getReport,
  downloadReport,
  deleteReport,
  verifyReportResults,
  cancelReportReview,
  getVerifiedLabTrends,
};
