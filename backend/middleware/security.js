/**
 * Security middleware: Helmet hardening and a CORS allow-list.
 *
 * Browser origins must match CLIENT_URL (comma separated in backend/.env).
 * Non-browser clients (no Origin header, e.g. curl or a mobile app) are
 * allowed through - they cannot send credentials cross-origin anyway.
 */

const helmet = require('helmet');
const cors = require('cors');
const { getConfig } = require('../config/env');

function buildCorsOptions() {
  const { clientOrigins } = getConfig();

  return {
    origin(origin, callback) {
      // Requests without an Origin header are not cross-origin browser calls.
      if (!origin) return callback(null, true);
      if (clientOrigins.includes(origin)) return callback(null, true);

      const error = new Error('Not allowed by CORS');
      error.statusCode = 403;
      return callback(error);
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With'],
    exposedHeaders: ['Content-Disposition'],
    maxAge: 86400,
  };
}

const helmetMiddleware = helmet({
  // This API only serves JSON (and authenticated file downloads); a CSP is not
  // applicable, so it is disabled rather than misconfigured.
  contentSecurityPolicy: false,
  crossOriginResourcePolicy: { policy: 'cross-origin' },
  crossOriginEmbedderPolicy: false,
  referrerPolicy: { policy: 'no-referrer' },
  // Health data must never be framed by another site.
  xFrameOptions: { action: 'deny' },
});

const corsMiddleware = cors(buildCorsOptions());

module.exports = { helmetMiddleware, corsMiddleware, buildCorsOptions };
