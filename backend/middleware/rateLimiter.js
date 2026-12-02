/**
 * Rate limiting.
 *
 *   /api/auth  -> 200 requests / 15 minutes
 *   /api       -> 600 requests / 15 minutes
 *
 * Limits are per client IP. When the API runs behind a reverse proxy set
 * TRUST_PROXY=1 in backend/.env so the real client IP is used.
 */

const rateLimit = require('express-rate-limit');

const WINDOW_MS = 15 * 60 * 1000;

function buildLimiter({ limit, message }) {
  return rateLimit({
    windowMs: WINDOW_MS,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler(_req, res) {
      res.status(429).json({
        success: false,
        statusCode: 429,
        error: 'TOO_MANY_REQUESTS',
        message,
        timestamp: new Date().toISOString(),
      });
    },
  });
}

const authLimiter = buildLimiter({
  limit: 200,
  message: 'Too many authentication attempts. Please wait 15 minutes and try again.',
});

const apiLimiter = buildLimiter({
  limit: 600,
  message: 'Too many requests. Please wait 15 minutes and try again.',
});

const assistantLimiter = buildLimiter({
  limit: 30,
  message: 'Too many assistant requests. Please wait 15 minutes and try again.',
});

module.exports = { authLimiter, apiLimiter, assistantLimiter, WINDOW_MS };
