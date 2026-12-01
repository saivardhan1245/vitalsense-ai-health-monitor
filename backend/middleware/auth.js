/**
 * Authentication + database-availability middleware.
 *
 * `protect`       - verifies the "Authorization: Bearer <token>" header and
 *                   attaches `req.user = { id, email, name }`. Every private
 *                   route uses it; ownership is then enforced by scoping every
 *                   query to `req.user.id`.
 * `requireDatabase` - answers 503 with a clear message when MongoDB is not
 *                   reachable, instead of letting Mongoose buffer the query
 *                   until it times out.
 */

const User = require('../models/User');
const { isDatabaseConnected, getDatabaseStatus } = require('../config/db');
const { verifyAccessToken } = require('../utils/jwt');
const { isValidObjectId } = require('../utils/objectId');
const ApiError = require('../utils/ApiError');
const asyncHandler = require('../utils/asyncHandler');

const BEARER_PATTERN = /^Bearer\s+/i;

const protect = asyncHandler(async function protect(req, _res, next) {
  const header = req.headers.authorization || req.headers.Authorization;

  if (!header || !BEARER_PATTERN.test(header)) {
    throw ApiError.unauthorized('Authentication required. Send "Authorization: Bearer <token>".');
  }

  const token = header.replace(BEARER_PATTERN, '').trim();
  const payload = verifyAccessToken(token);

  if (!payload || !payload.id || !isValidObjectId(payload.id)) {
    throw ApiError.unauthorized('Invalid authentication token. Please sign in again.');
  }

  const user = await User.findById(payload.id).select('_id email name').lean();

  if (!user) {
    throw ApiError.unauthorized('This account no longer exists. Please register again.');
  }

  req.user = {
    id: String(user._id),
    email: user.email,
    name: user.name,
  };

  return next();
});

const requireDatabase = (req, _res, next) => {
  if (isDatabaseConnected()) return next();

  const status = getDatabaseStatus();
  return next(
    ApiError.serviceUnavailable(
      'The database is not connected. Start MongoDB, then retry the request.',
      [{ field: 'database', message: `Connection state: ${status.state}.` }]
    )
  );
};

module.exports = { protect, requireDatabase };
