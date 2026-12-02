/**
 * Centralized error handling.
 *
 * Every failure - ApiError, Mongoose validation/cast/duplicate-key errors,
 * body-parser errors, CORS rejections and unexpected exceptions - leaves the
 * application through `errorHandler`, producing one consistent JSON shape:
 *
 *   { success: false, statusCode, error, message, details?, timestamp }
 */

const ApiError = require('../utils/ApiError');

function notFound(req, _res, next) {
  return next(ApiError.notFound(`Route ${req.method} ${req.originalUrl} does not exist.`));
}

function extractDuplicateField(error) {
  if (error && error.keyValue && typeof error.keyValue === 'object') {
    const field = Object.keys(error.keyValue)[0];
    if (field) return field;
  }
  const match = /index:\s+(\S+)\s+dup key/.exec(String(error && error.message));
  return match ? match[1] : null;
}

// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  let statusCode = err.statusCode || 500;
  let message = err.message || 'Internal server error';
  let details = err.details;
  let code = err.code && typeof err.code === 'string' ? err.code : undefined;

  // Mongoose / MongoDB errors ------------------------------------------------
  if (err.name === 'ValidationError') {
    statusCode = 400;
    message = 'Validation failed for one or more fields.';
    details = Object.values(err.errors || {}).map((fieldError) => ({
      field: fieldError.path || 'unknown',
      message: fieldError.message,
    }));
  } else if (err.name === 'CastError') {
    statusCode = 400;
    message = `Invalid value provided for "${err.path || 'id'}".`;
  } else if (err.code === 11000) {
    statusCode = 409;
    const field = extractDuplicateField(err);
    message = field
      ? `That ${field} is already registered. Please sign in or use a different value.`
      : 'A record with those unique values already exists.';
    details = field ? [{ field, message: 'Duplicate value' }] : undefined;
  } else if (err.type === 'entity.too.large') {
    statusCode = 413;
    message = 'The request body is too large.';
  } else if (err.type === 'entity.parse.failed') {
    statusCode = 400;
    message = 'The request body is not valid JSON.';
  } else if (err.message === 'Not allowed by CORS') {
    statusCode = 403;
    message = 'This origin is not allowed to call the API. Add it to CLIENT_URL in backend/.env.';
  }

  // Multer upload errors (report uploads) ------------------------------------
  if (err.name === 'MulterError') {
    statusCode = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
    message =
      err.code === 'LIMIT_FILE_SIZE'
        ? 'The uploaded file is too large.'
        : `Upload failed: ${err.message}`;
  }

  const isUnexpected = statusCode >= 500;
  if (isUnexpected) {
    console.error(`[error] ${req.method} ${req.originalUrl} -> ${statusCode}: ${err.message}`);
    if (err.stack) console.error(err.stack);
    message = statusCode === 502 || statusCode === 503 ? message : 'Internal server error.';
    details = undefined;
  }

  const body = {
    success: false,
    statusCode,
    error: code || ApiError.codeFor(statusCode),
    message,
    timestamp: new Date().toISOString(),
  };
  if (details) body.details = details;

  if (res.headersSent) {
    return next(err);
  }

  return res.status(statusCode).json(body);
}

module.exports = { notFound, errorHandler };
