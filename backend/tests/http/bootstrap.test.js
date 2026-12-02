/**
 * HTTP bootstrap tests - run against a REAL spawned Express server with
 * MongoDB deliberately unreachable.
 *
 * Everything that does not need the database is verified here: boot behaviour,
 * security headers, the CORS allow-list, request validation, authentication
 * ordering, JSON error shapes, body-size limits, rate limiting and the
 * degraded-state health report (including the live ML service probe).
 *
 * Persistence-dependent behaviour is covered by tests/api/run.js.
 */

const test = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const path = require('node:path');
const http = require('node:http');
const jwt = require('jsonwebtoken');

const PORT = 7099;
const BASE = `http://127.0.0.1:${PORT}`;
const JWT_SECRET = 'bootstrap-test-secret-0123456789abcdef';
const ALLOWED_ORIGIN = 'http://localhost:4321';

let childProcess = null;
let serverOutput = '';

async function waitForServer(timeoutMs = 40000) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;

  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${BASE}/ping`);
      if (response.ok) return;
      lastError = new Error(`GET /ping returned ${response.status}`);
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }

  throw new Error(`Server did not start: ${lastError && lastError.message}\n--- server log ---\n${serverOutput}`);
}

async function rawRequest(method, requestPath, { body, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : typeof body === 'string' ? body : JSON.stringify(body);
    const request = http.request(
      `${BASE}${requestPath}`,
      {
        method,
        headers: {
          ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}),
          ...headers,
        },
      },
      (response) => {
        const chunks = [];
        response.on('data', (chunk) => chunks.push(chunk));
        response.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let parsed = null;
          try {
            parsed = JSON.parse(text);
          } catch {
            parsed = null;
          }
          resolve({ status: response.statusCode, headers: response.headers, text, body: parsed });
        });
      }
    );
    request.on('error', reject);
    if (payload) request.write(payload);
    request.end();
  });
}

test.before(async () => {
  childProcess = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..', '..'),
    env: {
      ...process.env,
      NODE_ENV: 'development',
      HOST: '127.0.0.1',
      PORT: String(PORT),
      // Port 1 is never listening: the API must boot anyway and report 503.
      MONGO_URI: 'mongodb://127.0.0.1:1/vitalsense_bootstrap_test',
      DB_CONNECT_ATTEMPTS: '1',
      DB_CONNECT_DELAY_MS: '100',
      JWT_SECRET,
      JWT_EXPIRES_IN: '7d',
      CLIENT_URL: ALLOWED_ORIGIN,
      BCRYPT_ROUNDS: '10',
      TRUST_PROXY: '0',
      ML_SERVICE_URL: process.env.ML_SERVICE_URL || 'http://127.0.0.1:9100',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  childProcess.stdout.on('data', (chunk) => {
    serverOutput += chunk.toString();
  });
  childProcess.stderr.on('data', (chunk) => {
    serverOutput += chunk.toString();
  });

  await waitForServer();
});

test.after(async () => {
  if (childProcess && !childProcess.killed) {
    childProcess.kill('SIGTERM');
    await new Promise((resolve) => {
      const timer = setTimeout(() => {
        childProcess.kill('SIGKILL');
        resolve();
      }, 4000);
      childProcess.on('exit', () => {
        clearTimeout(timer);
        resolve();
      });
    });
  }
});

// --- boot -------------------------------------------------------------------
test('the API boots even when MongoDB is unreachable', async () => {
  const response = await fetch(`${BASE}/ping`);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.ok, true);
  assert.equal(body.service, 'vitalsense-api');
});

test('GET /api/health reports the degraded state honestly', async () => {
  const { status, body } = await rawRequest('GET', '/api/health');

  assert.equal(status, 200);
  assert.equal(body.service, 'vitalsense-api');
  assert.equal(body.status, 'degraded');
  assert.equal(body.database.connected, false);
  assert.ok(['disconnected', 'connecting'].includes(body.database.state));
  assert.equal(typeof body.mlService.reachable, 'boolean');
  assert.ok(body.uptimeSeconds >= 0);
  assert.ok(body.timestamp);

  // When the Flask ML service happens to be running, this verifies the real
  // Express -> Flask integration path end to end.
  if (body.mlService.reachable) {
    assert.equal(body.mlService.readyForPredictions, true);
    assert.equal(body.mlService.models.diabetes.loaded, true);
    assert.equal(body.mlService.models.heart_disease.loaded, true);
  }
});

// --- security headers / CORS ------------------------------------------------
test('security headers are applied to every response', async () => {
  const { headers } = await rawRequest('GET', '/api/health');

  assert.equal(headers['x-content-type-options'], 'nosniff');
  assert.equal(headers['x-frame-options'], 'DENY');
  assert.equal(headers['x-powered-by'], undefined);
  assert.equal(headers['cross-origin-resource-policy'], 'cross-origin');
  assert.equal(headers['referrer-policy'], 'no-referrer');
  assert.ok(headers['x-dns-prefetch-control']);
});

test('CORS allows the configured browser origin and echoes it back', async () => {
  const preflight = await rawRequest('OPTIONS', '/api/auth/login', {
    headers: {
      Origin: ALLOWED_ORIGIN,
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'content-type,authorization',
    },
  });

  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers['access-control-allow-origin'], ALLOWED_ORIGIN);
  assert.equal(preflight.headers['access-control-allow-credentials'], 'true');
  assert.ok(preflight.headers['access-control-allow-methods']);

  const simple = await rawRequest('GET', '/api/health', { headers: { Origin: ALLOWED_ORIGIN } });
  assert.equal(simple.headers['access-control-allow-origin'], ALLOWED_ORIGIN);
});

test('CORS rejects origins that are not on the allow-list', async () => {
  const response = await rawRequest('GET', '/api/health', { headers: { Origin: 'https://evil.example.com' } });

  assert.equal(response.status, 403);
  assert.equal(response.body.success, false);
  assert.equal(response.body.error, 'FORBIDDEN');
  assert.match(response.body.message, /CLIENT_URL/);
});

// --- routing ----------------------------------------------------------------
test('unknown routes return the consistent JSON 404 shape', async () => {
  const response = await rawRequest('GET', '/api/does-not-exist');

  assert.equal(response.status, 404);
  assert.equal(response.body.success, false);
  assert.equal(response.body.statusCode, 404);
  assert.equal(response.body.error, 'NOT_FOUND');
  assert.match(response.body.message, /does not exist/);
  assert.ok(response.body.timestamp);
});

test('the API index lists the mounted endpoints', async () => {
  const { status, body } = await rawRequest('GET', '/api');

  assert.equal(status, 200);
  assert.ok(Array.isArray(body.endpoints));
  assert.ok(body.endpoints.includes('POST /api/auth/register'));
  assert.ok(body.endpoints.includes('GET /api/vitals/trends'));
});

// --- validation (runs before any database access) ---------------------------
test('registration validation returns 400 with per-field details', async () => {
  const response = await rawRequest('POST', '/api/auth/register', {
    body: { name: '', email: 'not-an-email', password: 'abc' },
  });

  assert.equal(response.status, 400);
  assert.equal(response.body.success, false);
  assert.equal(response.body.error, 'BAD_REQUEST');
  const fields = response.body.details.map((detail) => detail.field);
  assert.ok(fields.includes('name'));
  assert.ok(fields.includes('email'));
  assert.ok(fields.includes('password'));
});

test('login validation returns 400 when credentials are missing', async () => {
  const response = await rawRequest('POST', '/api/auth/login', { body: {} });

  assert.equal(response.status, 400);
  assert.ok(response.body.details.some((detail) => detail.field === 'email'));
  assert.ok(response.body.details.some((detail) => detail.field === 'password'));
});

test('profile updates reject bodies with no updatable fields', async () => {
  const response = await rawRequest('PUT', '/api/profile', { body: { email: 'attacker@evil.com' } });

  // Validation runs before authentication/database checks.
  assert.equal(response.status, 400);
  assert.equal(response.body.error, 'BAD_REQUEST');
});

test('vitals validation rejects impossible readings', async () => {
  const response = await rawRequest('POST', '/api/vitals', { body: { systolic: 900 } });

  assert.equal(response.status, 400);
  assert.ok(response.body.details.some((detail) => detail.field === 'systolic'));
});

test('vitals validation rejects diastolic >= systolic', async () => {
  const response = await rawRequest('POST', '/api/vitals', { body: { systolic: 100, diastolic: 120 } });

  assert.equal(response.status, 400);
  assert.ok(response.body.details.some((detail) => detail.field === 'diastolic'));
});

test('vitals validation requires at least one measurement', async () => {
  const response = await rawRequest('POST', '/api/vitals', { body: { symptoms: ['fatigue'] } });

  assert.equal(response.status, 400);
  assert.ok(response.body.details.some((detail) => detail.field === 'measurements'));
});

test('alerts query validation rejects unknown severity values', async () => {
  const response = await rawRequest('GET', '/api/alerts?severity=apocalyptic');

  assert.equal(response.status, 400);
  assert.ok(response.body.details.some((detail) => detail.field === 'severity'));
});

test('malformed JSON is rejected with 400', async () => {
  const response = await rawRequest('POST', '/api/auth/register', { body: '{"name": ' });

  assert.equal(response.status, 400);
  assert.equal(response.body.success, false);
  assert.match(response.body.message, /not valid JSON/);
});

test('oversized request bodies are rejected with 413', async () => {
  const response = await rawRequest('POST', '/api/auth/register', {
    body: { name: 'A B', email: 'a@b.com', password: 'Abcdef12', padding: 'x'.repeat(1_200_000) },
  });

  assert.equal(response.status, 413);
  assert.equal(response.body.error, 'PAYLOAD_TOO_LARGE');
});

// --- authentication ordering ------------------------------------------------
test('database-backed routes answer 503 while MongoDB is down', async () => {
  const profile = await rawRequest('GET', '/api/profile');
  assert.equal(profile.status, 503);
  assert.equal(profile.body.error, 'SERVICE_UNAVAILABLE');
  assert.match(profile.body.message, /database is not connected/i);

  const register = await rawRequest('POST', '/api/auth/register', {
    body: { name: 'Ananya Rao', email: 'ananya@example.com', password: 'Demo@1234' },
  });
  assert.equal(register.status, 503);

  const vitals = await rawRequest('GET', '/api/vitals');
  assert.equal(vitals.status, 503);
});

// --- rate limiting ----------------------------------------------------------
test('the auth limiter allows 200 requests per 15 minutes then answers 429', async () => {
  let limited = null;

  for (let attempt = 0; attempt < 260; attempt += 1) {
    const response = await rawRequest('POST', '/api/auth/login', { body: {} });
    if (response.status === 429) {
      limited = response;
      break;
    }
  }

  assert.ok(limited, 'expected the auth rate limiter to trip within 260 requests');
  assert.equal(limited.body.error, 'TOO_MANY_REQUESTS');
  assert.match(limited.body.message, /Too many authentication attempts/);

  // express-rate-limit draft-7 headers: a combined RateLimit value plus policy.
  assert.match(limited.headers.ratelimit || '', /remaining=0/);
  assert.match(limited.headers['ratelimit-policy'] || '', /200;w=900/);
});

test('rate limit headers are exposed on normal responses', async () => {
  const response = await rawRequest('GET', '/api/health');

  assert.match(response.headers.ratelimit || '', /limit=600/);
  assert.match(response.headers.ratelimit || '', /remaining=\d+/);
  assert.match(response.headers['ratelimit-policy'] || '', /600;w=900/);
});
