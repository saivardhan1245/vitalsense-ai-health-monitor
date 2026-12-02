/**
 * Environment configuration validation tests.
 * These run without MongoDB.
 */

const test = require('node:test');
const assert = require('node:assert');

const { loadConfig } = require('../../config/env');

const TOUCHED_KEYS = [
  'NODE_ENV',
  'PORT',
  'HOST',
  'MONGO_URI',
  'JWT_SECRET',
  'JWT_EXPIRES_IN',
  'ML_SERVICE_URL',
  'CLIENT_URL',
  'BCRYPT_ROUNDS',
  'AI_ASSISTANT_MODEL',
];

const ORIGINAL_VALUES = {};
TOUCHED_KEYS.forEach((key) => {
  ORIGINAL_VALUES[key] = process.env[key];
});

function setEnv(overrides) {
  const base = {
    NODE_ENV: 'development',
    PORT: '7070',
    HOST: '127.0.0.1',
    MONGO_URI: 'mongodb://127.0.0.1:27017/vitalsense_test',
    JWT_SECRET: 'unit-test-secret-value-0123456789',
    JWT_EXPIRES_IN: '7d',
    ML_SERVICE_URL: 'http://127.0.0.1:9100',
    CLIENT_URL: 'http://localhost:4321',
    BCRYPT_ROUNDS: '12',
    AI_ASSISTANT_MODEL: 'gemini-2.0-flash',
    ...overrides,
  };

  Object.entries(base).forEach(([key, value]) => {
    if (value === undefined || value === null) delete process.env[key];
    else process.env[key] = String(value);
  });
}

test.after(() => {
  TOUCHED_KEYS.forEach((key) => {
    if (ORIGINAL_VALUES[key] === undefined) delete process.env[key];
    else process.env[key] = ORIGINAL_VALUES[key];
  });
  loadConfig({ force: true });
});

test('loads a valid configuration', () => {
  setEnv({});
  const config = loadConfig({ force: true });

  assert.equal(config.port, 7070);
  assert.equal(config.host, '127.0.0.1');
  assert.equal(config.nodeEnv, 'development');
  assert.equal(config.isProduction, false);
  assert.equal(config.jwtExpiresIn, '7d');
  assert.equal(config.mlServiceUrl, 'http://127.0.0.1:9100');
  assert.deepEqual(config.clientOrigins, ['http://localhost:4321']);
  assert.equal(config.bcryptRounds, 12);
  assert.equal(config.geminiApiKey, '');
  assert.equal(config.aiAssistantModel, 'gemini-2.0-flash');
  assert.equal(config.trustProxy, 0);
  assert.ok(Object.isFrozen(config), 'configuration should be frozen');
});

test('parses a comma separated CLIENT_URL allow-list', () => {
  setEnv({ CLIENT_URL: 'http://localhost:4321, http://127.0.0.1:4321 ,https://app.example.com' });
  const config = loadConfig({ force: true });

  assert.deepEqual(config.clientOrigins, [
    'http://localhost:4321',
    'http://127.0.0.1:4321',
    'https://app.example.com',
  ]);
});

test('rejects a missing MONGO_URI', () => {
  setEnv({ MONGO_URI: '' });
  assert.throws(() => loadConfig({ force: true }), /MONGO_URI is required/);
});

test('rejects a malformed MONGO_URI', () => {
  setEnv({ MONGO_URI: 'postgres://localhost/vitalsense' });
  assert.throws(() => loadConfig({ force: true }), /must start with "mongodb/);
});

test('rejects a missing or short JWT_SECRET', () => {
  setEnv({ JWT_SECRET: '' });
  assert.throws(() => loadConfig({ force: true }), /JWT_SECRET is required/);

  setEnv({ JWT_SECRET: 'short' });
  assert.throws(() => loadConfig({ force: true }), /at least 16 characters/);
});

test('rejects the placeholder JWT_SECRET in production', () => {
  setEnv({ NODE_ENV: 'production', JWT_SECRET: 'replace_with_a_secure_local_development_secret' });
  assert.throws(() => loadConfig({ force: true }), /development placeholder/);
});

test('rejects an invalid port and invalid JWT lifetime', () => {
  setEnv({ PORT: '70000' });
  assert.throws(() => loadConfig({ force: true }), /PORT must be an integer/);

  setEnv({ JWT_EXPIRES_IN: 'one week' });
  assert.throws(() => loadConfig({ force: true }), /JWT_EXPIRES_IN/);
});

test('rejects a malformed ML_SERVICE_URL and invalid origins', () => {
  setEnv({ ML_SERVICE_URL: '127.0.0.1:9100' });
  assert.throws(() => loadConfig({ force: true }), /ML_SERVICE_URL/);

  setEnv({ CLIENT_URL: 'localhost:4321' });
  assert.throws(() => loadConfig({ force: true }), /CLIENT_URL contains invalid origins/);
});

test('rejects an invalid assistant model identifier', () => {
  setEnv({ AI_ASSISTANT_MODEL: 'invalid model/name' });
  assert.throws(() => loadConfig({ force: true }), /AI_ASSISTANT_MODEL/);
});

test('rejects an out-of-range bcrypt cost factor and malformed host', () => {
  setEnv({ BCRYPT_ROUNDS: '4' });
  assert.throws(() => loadConfig({ force: true }), /BCRYPT_ROUNDS/);

  setEnv({ HOST: 'bad host!' });
  assert.throws(() => loadConfig({ force: true }), /HOST must be a hostname/);
});

test('the placeholder secret is allowed (with a warning) outside production', () => {
  setEnv({ JWT_SECRET: 'replace_with_a_secure_local_development_secret' });
  const config = loadConfig({ force: true });
  assert.equal(config.isProduction, false);
});
