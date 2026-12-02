/**
 * Private medical-report upload middleware.
 *
 * Files are held in memory only for the bounded upload request, then the
 * report controller verifies magic bytes and writes them under a generated
 * server-side key. Original filenames and client paths are never used as
 * storage paths.
 */

const path = require('path');
const multer = require('multer');
const { getConfig } = require('../config/env');
const ApiError = require('../utils/ApiError');

const EXTENSIONS = new Set(['.pdf', '.png', '.jpg', '.jpeg']);
const MIME_TYPES = new Set(['application/pdf', 'image/png', 'image/jpeg', 'application/octet-stream']);

const reportUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: getConfig().maxUploadMb * 1024 * 1024,
    files: 1,
    fields: 0,
    parts: 1,
  },
  fileFilter(_req, file, callback) {
    const extension = path.extname(String(file.originalname || '')).toLowerCase();
    const contentType = String(file.mimetype || '').toLowerCase();
    if (!EXTENSIONS.has(extension) || !MIME_TYPES.has(contentType)) {
      return callback(new ApiError(415, 'Only PDF, PNG or JPG report files are supported.'));
    }
    return callback(null, true);
  },
});

module.exports = { reportUpload, EXTENSIONS, MIME_TYPES };
