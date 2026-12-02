/**
 * Central, validated environment configuration.
 *
 * Every other module reads configuration through `getConfig()` so that:
 *   - the .env file is resolved relative to this file (works regardless of the
 *     directory the process was started from), and
 *   - invalid or missing variables fail fast at startup with a clear message
 *     instead of producing confusing errors later.
 */

const path = require('path');
const dotenv = require('dotenv');

// Always load backend/.env, even when started from the repository root.
dotenv.config({ path: path.join(__dirname, '..', '.env') });

const PLACEHOLDER_SECRET = 'replace_with_a_secure_local_development_secret';

const DEFAULT_CLIENT_ORIGINS = [
  'http://localhost:4321',
  'http://127.0.0.1:4321',
];

let cachedConfig = null;

function isHttpUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

function toInteger(value, fallback) {
  const parsed = Number.parseInt(String(value), 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

/**
 * Parse, validate and freeze the application configuration.
 * @param {{force?: boolean}} [options] force re-validation (used by tests)
 */
function loadConfig(options = {}) {
  if (cachedConfig && !options.force) return cachedConfig;

  const nodeEnv = (process.env.NODE_ENV || 'development').trim().toLowerCase();
  const isProduction = nodeEnv === 'production';
  const problems = [];

  // ---- port -------------------------------------------------------------
  const port = toInteger(process.env.PORT, 7070);
  if (port < 1 || port > 65535) {
    problems.push(`PORT must be an integer between 1 and 65535 (received "${process.env.PORT}").`);
  }

  // ---- host ---------------------------------------------------------------
  const host = (process.env.HOST || '127.0.0.1').trim();
  if (!/^[a-zA-Z0-9.\-:]+$/.test(host)) {
    problems.push('HOST must be a hostname or IP address (for example 127.0.0.1 or 0.0.0.0).');
  }

  // ---- mongo ------------------------------------------------------------
  const mongoUri = (process.env.MONGO_URI || '').trim();
  if (!mongoUri) {
    problems.push('MONGO_URI is required, e.g. mongodb://127.0.0.1:27017/vitalsense_db');
  } else if (!/^mongodb(\+srv)?:\/\//.test(mongoUri)) {
    problems.push('MONGO_URI must start with "mongodb://" or "mongodb+srv://".');
  }

  // ---- jwt --------------------------------------------------------------
  const jwtSecret = (process.env.JWT_SECRET || '').trim();
  if (!jwtSecret) {
    problems.push('JWT_SECRET is required. Generate a long random string.');
  } else if (jwtSecret.length < 16) {
    problems.push('JWT_SECRET must be at least 16 characters long.');
  } else if (jwtSecret === PLACEHOLDER_SECRET) {
    if (isProduction) {
      problems.push('JWT_SECRET still uses the development placeholder; set a real secret in production.');
    } else {
      // eslint-disable-next-line no-console
      console.warn(
        '[config] WARNING: JWT_SECRET is the development placeholder. ' +
          'Replace it with a random string before deploying anywhere.'
      );
    }
  }

  const jwtExpiresIn = (process.env.JWT_EXPIRES_IN || '7d').trim();
  if (!/^\d+(ms|s|m|h|d|w|y)$/.test(jwtExpiresIn)) {
    problems.push('JWT_EXPIRES_IN must look like "7d", "12h" or "30m".');
  }

  // ---- ml service -------------------------------------------------------
  const mlServiceUrl = (process.env.ML_SERVICE_URL || 'http://127.0.0.1:9100').trim().replace(/\/+$/, '');
  if (!isHttpUrl(mlServiceUrl)) {
    problems.push('ML_SERVICE_URL must be a valid http(s) URL.');
  }

  // ---- cors -------------------------------------------------------------
  const rawOrigins = (process.env.CLIENT_URL || '').trim();
  const clientOrigins = rawOrigins
    ? rawOrigins
        .split(',')
        .map((origin) => origin.trim())
        .filter(Boolean)
    : DEFAULT_CLIENT_ORIGINS;

  const invalidOrigins = clientOrigins.filter((origin) => !isHttpUrl(origin));
  if (invalidOrigins.length) {
    problems.push(`CLIENT_URL contains invalid origins: ${invalidOrigins.join(', ')}`);
  }

  // ---- misc -------------------------------------------------------------
  const bcryptRounds = toInteger(process.env.BCRYPT_ROUNDS, 12);
  if (bcryptRounds < 10 || bcryptRounds > 15) {
    problems.push('BCRYPT_ROUNDS must be between 10 and 15.');
  }

  const geminiApiKey = (process.env.GEMINI_API_KEY || '').trim();
  const aiAssistantModel = (process.env.AI_ASSISTANT_MODEL || 'gemini-2.0-flash').trim();
  if (!/^[a-zA-Z0-9._-]{1,100}$/.test(aiAssistantModel)) {
    problems.push('AI_ASSISTANT_MODEL must be a simple model identifier.');
  }
  const maxUploadMb = toInteger(process.env.MAX_UPLOAD_MB, 10);
  if (maxUploadMb < 1 || maxUploadMb > 50) {
    problems.push('MAX_UPLOAD_MB must be between 1 and 50.');
  }

  if (problems.length) {
    const message = [
      'Invalid environment configuration - fix the following in backend/.env:',
      ...problems.map((problem) => `  - ${problem}`),
    ].join('\n');
    const error = new Error(message);
    error.code = 'ENV_INVALID';
    throw error;
  }

  cachedConfig = Object.freeze({
    nodeEnv,
    isProduction,
    host,
    port,
    mongoUri,
    jwtSecret,
    jwtExpiresIn,
    mlServiceUrl,
    mlServiceTimeoutMs: toInteger(process.env.ML_SERVICE_TIMEOUT_MS, 8000),
    clientOrigins: Object.freeze([...clientOrigins]),
    bcryptRounds,
    geminiApiKey,
    aiAssistantModel,
    maxUploadMb,
    uploadDir: path.join(__dirname, '..', 'uploads'),
    /** Reverse-proxy hop count for express-rate-limit (0 = direct connections). */
    trustProxy: toInteger(process.env.TRUST_PROXY, 0),
  });

  return cachedConfig;
}

/** Return the validated configuration (loads and caches it on first use). */
function getConfig() {
  return loadConfig();
}

module.exports = { loadConfig, getConfig };
