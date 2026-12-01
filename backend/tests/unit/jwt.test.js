/**
 * JWT and ApiError tests.
 */

const test = require('node:test');
const assert = require('node:assert');
const jwt = require('jsonwebtoken');

const { loadConfig } = require('../../config/env');
const { signToken, verifyToken, verifyAccessToken, ISSUER, AUDIENCE } = require('../../utils/jwt');
const ApiError = require('../../utils/ApiError');

const config = loadConfig({ force: true });

test('signs a token that verifies with the configured secret', () => {
  const token = signToken({ id: '64b000000000000000000001', email: 'a@b.com' });
  const payload = verifyToken(token);

  assert.equal(payload.id, '64b000000000000000000001');
  assert.equal(payload.email, 'a@b.com');
  assert.equal(payload.iss, ISSUER);
  assert.equal(payload.aud, AUDIENCE);
  assert.ok(typeof payload.exp === 'number');
});

test('the default lifetime is 7 days', () => {
  const token = signToken({ id: 'x' });
  const payload = verifyToken(token);
  const lifetimeSeconds = payload.exp - payload.iat;
  const days = Math.round(lifetimeSeconds / (24 * 60 * 60));
  assert.equal(days, 7);
});

test('verifyAccessToken rejects missing and malformed tokens with 401', () => {
  assert.throws(() => verifyAccessToken(''), (error) => error.statusCode === 401);
  assert.throws(() => verifyAccessToken(undefined), (error) => error.statusCode === 401);
  assert.throws(() => verifyAccessToken('not-a-jwt'), (error) => error.statusCode === 401);
});

test('verifyAccessToken rejects a token signed with another secret', () => {
  const foreign = jwt.sign({ id: 'x' }, 'a-completely-different-secret-value', { expiresIn: '1h' });
  assert.throws(() => verifyAccessToken(foreign), (error) => error.statusCode === 401);
});

test('verifyAccessToken rejects an expired token with an explanatory message', () => {
  const expired = jwt.sign({ id: 'x' }, config.jwtSecret, { expiresIn: '-1s', issuer: ISSUER, audience: AUDIENCE });
  assert.throws(
    () => verifyAccessToken(expired),
    (error) => error.statusCode === 401 && /expired/i.test(error.message)
  );
});

test('verifyAccessToken rejects tokens with the wrong audience', () => {
  const wrongAudience = jwt.sign({ id: 'x' }, config.jwtSecret, {
    expiresIn: '1h',
    issuer: ISSUER,
    audience: 'somebody-else',
  });
  assert.throws(() => verifyAccessToken(wrongAudience), (error) => error.statusCode === 401);
});

test('ApiError factories produce the expected status codes', () => {
  assert.equal(ApiError.badRequest('x').statusCode, 400);
  assert.equal(ApiError.unauthorized().statusCode, 401);
  assert.equal(ApiError.forbidden().statusCode, 403);
  assert.equal(ApiError.notFound().statusCode, 404);
  assert.equal(ApiError.conflict('x').statusCode, 409);
  assert.equal(ApiError.payloadTooLarge('x').statusCode, 413);
  assert.equal(ApiError.badGateway('x').statusCode, 502);
  assert.equal(ApiError.serviceUnavailable('x').statusCode, 503);
});

test('ApiError carries details and a machine readable code', () => {
  const error = ApiError.badRequest('Invalid input', [{ field: 'age', message: 'Required' }]);
  assert.equal(error.code, 'BAD_REQUEST');
  assert.equal(error.isOperational, true);
  assert.equal(error.details.length, 1);
  assert.equal(error.details[0].field, 'age');
});

test('ApiError codeFor maps unknown codes to ERROR', () => {
  assert.equal(ApiError.codeFor(418), 'ERROR');
  assert.equal(ApiError.codeFor(429), 'TOO_MANY_REQUESTS');
});
