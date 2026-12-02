/**
 * Authentication middleware tests (no database required - the User lookup is
 * stubbed for the success path).
 */

const test = require('node:test');
const assert = require('node:assert');
const jwt = require('jsonwebtoken');

const User = require('../../models/User');
const { protect, requireDatabase } = require('../../middleware/auth');
const { signToken, ISSUER, AUDIENCE } = require('../../utils/jwt');
const { loadConfig } = require('../../config/env');

const config = loadConfig({ force: true });
const USER_ID = '64b000000000000000000001';

function runMiddleware(middleware, req) {
  return new Promise((resolve) => {
    middleware(req, {}, (error) => resolve(error || null));
  });
}

function stubUserLookup(user) {
  const original = User.findById;
  User.findById = () => ({
    select: () => ({
      lean: async () => user,
    }),
  });
  return () => {
    User.findById = original;
  };
}

test('protect rejects a request without an Authorization header', async () => {
  const error = await runMiddleware(protect, { headers: {} });

  assert.ok(error);
  assert.equal(error.statusCode, 401);
  assert.match(error.message, /Authentication required/);
});

test('protect rejects a malformed Authorization header', async () => {
  const error = await runMiddleware(protect, { headers: { authorization: 'Basic abc123' } });
  assert.equal(error.statusCode, 401);

  const empty = await runMiddleware(protect, { headers: { authorization: 'Bearer ' } });
  assert.equal(empty.statusCode, 401);
});

test('protect rejects an invalid token', async () => {
  const error = await runMiddleware(protect, { headers: { authorization: 'Bearer not-a-real-token' } });
  assert.equal(error.statusCode, 401);
  assert.match(error.message, /Invalid authentication token/);
});

test('protect rejects a token signed with a different secret', async () => {
  const foreign = jwt.sign({ id: USER_ID }, 'another-secret-value-0123456789', { expiresIn: '1h' });
  const error = await runMiddleware(protect, { headers: { authorization: `Bearer ${foreign}` } });
  assert.equal(error.statusCode, 401);
});

test('protect rejects an expired token and explains why', async () => {
  const expired = jwt.sign({ id: USER_ID }, config.jwtSecret, {
    expiresIn: '-1s',
    issuer: ISSUER,
    audience: AUDIENCE,
  });
  const error = await runMiddleware(protect, { headers: { authorization: `Bearer ${expired}` } });

  assert.equal(error.statusCode, 401);
  assert.match(error.message, /expired/i);
});

test('protect rejects a token whose subject is not a valid id', async () => {
  const token = signToken({ id: 'not-an-object-id' });
  const error = await runMiddleware(protect, { headers: { authorization: `Bearer ${token}` } });
  assert.equal(error.statusCode, 401);
});

test('protect rejects tokens for accounts that no longer exist', async () => {
  const restore = stubUserLookup(null);
  try {
    const token = signToken({ id: USER_ID });
    const error = await runMiddleware(protect, { headers: { authorization: `Bearer ${token}` } });

    assert.equal(error.statusCode, 401);
    assert.match(error.message, /no longer exists/);
  } finally {
    restore();
  }
});

test('protect attaches the patient to req.user for a valid token', async () => {
  const restore = stubUserLookup({ _id: USER_ID, email: 'demo@vitalsense.ai', name: 'Ananya Rao' });
  try {
    const req = { headers: { authorization: `Bearer ${signToken({ id: USER_ID })}` } };
    const error = await runMiddleware(protect, req);

    assert.equal(error, null);
    assert.deepEqual(req.user, { id: USER_ID, email: 'demo@vitalsense.ai', name: 'Ananya Rao' });
  } finally {
    restore();
  }
});

test('requireDatabase answers 503 when MongoDB is not connected', async () => {
  // No connection was opened in this test process.
  const error = await runMiddleware(requireDatabase, { headers: {} });

  assert.ok(error);
  assert.equal(error.statusCode, 503);
  assert.match(error.message, /database is not connected/i);
  assert.ok(Array.isArray(error.details));
});
