/**
 * JWT helpers. Tokens carry the patient id, are signed with JWT_SECRET and
 * expire after JWT_EXPIRES_IN (default 7 days).
 */

const jwt = require('jsonwebtoken');
const { getConfig } = require('../config/env');
const ApiError = require('./ApiError');

const ISSUER = 'vitalsense-api';
const AUDIENCE = 'vitalsense-client';

function signToken(payload) {
  const { jwtSecret, jwtExpiresIn } = getConfig();
  return jwt.sign(payload, jwtSecret, {
    expiresIn: jwtExpiresIn,
    issuer: ISSUER,
    audience: AUDIENCE,
  });
}

function verifyToken(token) {
  const { jwtSecret } = getConfig();
  return jwt.verify(token, jwtSecret, { issuer: ISSUER, audience: AUDIENCE });
}

/** Verify and translate every JWT failure into a 401 ApiError. */
function verifyAccessToken(token) {
  if (typeof token !== 'string' || token.trim().length === 0) {
    throw ApiError.unauthorized('Authentication token is missing.');
  }

  try {
    return verifyToken(token.trim());
  } catch (error) {
    if (error.name === 'TokenExpiredError') {
      throw ApiError.unauthorized('Your session has expired. Please sign in again.', [
        'The JWT lifetime is controlled by JWT_EXPIRES_IN.',
      ]);
    }
    throw ApiError.unauthorized('Invalid authentication token. Please sign in again.');
  }
}

module.exports = { signToken, verifyToken, verifyAccessToken, ISSUER, AUDIENCE };
