#!/usr/bin/env node
/**
 * VitalSense backend - integration test suite.
 *
 * REQUIRES a running MongoDB. The Python ML service is optional: when it is
 * running, the health/prediction integration paths are exercised too.
 *
 *   cd backend
 *   npm run test:api
 *
 * The suite starts the real Express server in-process against a dedicated test
 * database (TEST_MONGO_URI, default "<MONGO_URI>_test"), creates two throwaway
 * patients, exercises every Phase 2 endpoint - including cross-patient access
 * attempts and Socket.IO room isolation - and removes everything it created.
 */

const path = require('node:path');
const { randomUUID } = require('node:crypto');

// ---- environment must be prepared before any config module is loaded -------
const TEST_PORT = Number(process.env.TEST_PORT || 7071);
process.env.PORT = String(TEST_PORT);
process.env.HOST = process.env.HOST || '127.0.0.1';
process.env.NODE_ENV = process.env.NODE_ENV || 'test';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-secret-0123456789abcdef';
process.env.JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '7d';
process.env.DB_CONNECT_ATTEMPTS = process.env.DB_CONNECT_ATTEMPTS || '8';
process.env.DB_CONNECT_DELAY_MS = process.env.DB_CONNECT_DELAY_MS || '1000';

const BASE = `http://127.0.0.1:${TEST_PORT}`;

const results = [];

function check(condition, label, extra = '') {
  const ok = Boolean(condition);
  results.push({ ok, label });
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${extra ? ` - ${extra}` : ''}`);
  return ok;
}

function section(title) {
  console.log(`\n${title}`);
}

async function api(method, requestPath, { token, body } = {}) {
  const headers = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;

  const response = await fetch(`${BASE}${requestPath}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  const text = await response.text();
  let parsed = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = text;
  }

  return { status: response.status, headers: response.headers, body: parsed, text };
}

async function waitForDatabase(timeoutMs = 40000) {
  const deadline = Date.now() + timeoutMs;
  let last = null;

  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${BASE}/api/health`);
      const body = await response.json();
      last = body;
      if (body.database && body.database.connected) return body;
    } catch (error) {
      last = error.message;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }

  throw new Error(`MongoDB did not become available. Last health report: ${JSON.stringify(last)}`);
}

async function main() {
  console.log('='.repeat(78));
  console.log(' VitalSense backend - integration tests (requires MongoDB)');
  console.log('='.repeat(78));

  const { startServer } = require('../../server');
  const { disconnectDatabase } = require('../../config/db');
  const { loadConfig } = require('../../config/env');
  const User = require('../../models/User');
  const Vitals = require('../../models/Vitals');
  const Prediction = require('../../models/Prediction');
  const Report = require('../../models/Report');
  const Reminder = require('../../models/Reminder');
  const Alert = require('../../models/Alert');
  const { io } = require('socket.io-client');

  // Point the suite at a dedicated test database so developer data is untouched.
  const baseUri = process.env.TEST_MONGO_URI || process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/vitalsense_db';
  process.env.MONGO_URI = process.env.TEST_MONGO_URI || `${baseUri.replace(/\/$/, '')}_test`;

  const config = loadConfig({ force: true });
  console.log(`  database   : ${config.mongoUri}`);
  console.log(`  api        : ${BASE}`);
  console.log(`  ml service : ${config.mlServiceUrl}`);

  const server = await startServer({ database: { maxAttempts: 8, delayMs: 1000 } });
  const health = await waitForDatabase();

  const suffix = randomUUID().slice(0, 8);
  const userA = {
    name: 'Test Patient A',
    email: `phase2-a-${suffix}@vitalsense.test`,
    password: 'Test@1234',
    age: 52,
    gender: 'Female',
    bloodGroup: 'B+',
    phone: '+91 90000 00001',
  };
  const userB = {
    name: 'Test Patient B',
    email: `phase2-b-${suffix}@vitalsense.test`,
    password: 'Test@1234',
    age: 34,
    gender: 'Male',
    bloodGroup: 'O+',
  };

  let tokenA = null;
  let tokenB = null;
  let idA = null;
  let idB = null;
  let createdAlertId = null;
  let socketClientA = null;
  let socketClientB = null;

  try {
    // --- health -------------------------------------------------------------
    section('[1] Service health');
    check(health.status === 'ok' || health.status === 'degraded', 'health endpoint responds', health.status);
    check(health.database.connected === true, 'MongoDB reports connected');
    check(typeof health.mlService.reachable === 'boolean', 'ML service probe executed', String(health.mlService.reachable));
    if (health.mlService.reachable) {
      check(health.mlService.readyForPredictions === true, 'ML service has both models loaded');
    }

    // --- registration / login ----------------------------------------------
    section('[2] Registration and login');
    const registerA = await api('POST', '/api/auth/register', { body: userA });
    check(registerA.status === 201, 'register patient A -> 201', String(registerA.status));
    check(typeof registerA.body.token === 'string' && registerA.body.token.length > 20, 'register returns a JWT');
    check(registerA.body.user && registerA.body.user.email === userA.email, 'register returns the patient');
    check(registerA.body.user && !('password' in registerA.body.user), 'password hash is never returned');
    tokenA = registerA.body.token;
    idA = registerA.body.user && registerA.body.user._id;

    const duplicate = await api('POST', '/api/auth/register', { body: userA });
    check(duplicate.status === 409, 'duplicate email -> 409', String(duplicate.status));

    const weak = await api('POST', '/api/auth/register', {
      body: { name: 'Weak Password', email: `weak-${suffix}@vitalsense.test`, password: 'abc' },
    });
    check(weak.status === 400, 'weak password -> 400', String(weak.status));

    const badLogin = await api('POST', '/api/auth/login', { body: { email: userA.email, password: 'Wrong@1234' } });
    check(badLogin.status === 401, 'wrong password -> 401', String(badLogin.status));
    check(/invalid email or password/i.test(badLogin.body.message || ''), 'login error does not reveal which field was wrong');

    const loginA = await api('POST', '/api/auth/login', { body: { email: userA.email, password: userA.password } });
    check(loginA.status === 200, 'login patient A -> 200', String(loginA.status));
    tokenA = loginA.body.token;

    const registerB = await api('POST', '/api/auth/register', { body: userB });
    check(registerB.status === 201, 'register patient B -> 201', String(registerB.status));
    tokenB = registerB.body.token;
    idB = registerB.body.user && registerB.body.user._id;

    const me = await api('GET', '/api/auth/me', { token: tokenA });
    check(me.status === 200 && me.body.user.email === userA.email, 'GET /api/auth/me returns the signed-in patient');

    const meUnauthorized = await api('GET', '/api/auth/me');
    check(meUnauthorized.status === 401, 'GET /api/auth/me without token -> 401', String(meUnauthorized.status));

    const meBadToken = await api('GET', '/api/auth/me', { token: 'garbage-token' });
    check(meBadToken.status === 401, 'GET /api/auth/me with invalid token -> 401', String(meBadToken.status));

    // --- profile ------------------------------------------------------------
    section('[3] Profile');
    const profile = await api('GET', '/api/profile', { token: tokenA });
    check(profile.status === 200 && profile.body.user.name === userA.name, 'GET /api/profile returns the profile');

    const update = await api('PUT', '/api/profile', {
      token: tokenA,
      body: {
        allergies: ['Penicillin', 'Peanuts'],
        existingConditions: ['Pre-diabetes'],
        medicalHistory: 'Mother has type 2 diabetes.',
        emergencyContact: { name: 'Rohan Rao', phone: '+91 90000 00002', relation: 'Spouse' },
        currentMedications: [{ name: 'Metformin', dosage: '500 mg' }],
      },
    });
    check(update.status === 200, 'PUT /api/profile -> 200', String(update.status));
    check(Array.isArray(update.body.updatedFields) && update.body.updatedFields.length === 5, 'update reports the fields it changed');

    const afterUpdate = await api('GET', '/api/profile', { token: tokenA });
    check(afterUpdate.body.user.allergies.length === 2, 'allergies persisted');
    check(afterUpdate.body.user.emergencyContact.name === 'Rohan Rao', 'emergency contact persisted');
    check(afterUpdate.body.user.currentMedications[0].name === 'Metformin', 'medication persisted');

    const massAssignment = await api('PUT', '/api/profile', {
      token: tokenA,
      body: { email: 'hacker@evil.com', password: 'Hacked@123', isDemo: true, latestRiskScore: 100 },
    });
    check(massAssignment.status === 400, 'mass-assignment attempt -> 400', String(massAssignment.status));
    const afterAttack = await api('GET', '/api/profile', { token: tokenA });
    check(afterAttack.body.user.email === userA.email, 'email could not be changed through the profile endpoint');
    check(afterAttack.body.user.isDemo === false, 'isDemo could not be flipped');

    // --- vitals -------------------------------------------------------------
    section('[4] Vitals');
    const readings = [
      { systolic: 122, diastolic: 78, glucose: 102, heartRate: 74, spo2: 98, temperature: 98.2, height: 158, weight: 68, symptoms: [] },
      { systolic: 131, diastolic: 82, glucose: 118, heartRate: 79, spo2: 97.2, temperature: 98.6, height: 158, weight: 68.8, symptoms: ['fatigue'] },
      { systolic: 144, diastolic: 88, glucose: 147, heartRate: 86, spo2: 95.4, temperature: 99.1, height: 158, weight: 70.2, symptoms: ['fatigue', 'increased_thirst'] },
    ];

    const created = [];
    for (const reading of readings) {
      const response = await api('POST', '/api/vitals', { token: tokenA, body: reading });
      created.push(response);
      check(response.status === 201, 'POST /api/vitals -> 201', String(response.status));
    }

    const last = created[created.length - 1];
    check(last.body.reading.bmi !== undefined && last.body.reading.bmi > 0, 'BMI derived from height and weight', String(last.body.reading.bmi));
    check(Array.isArray(last.body.abnormalities) && last.body.abnormalities.length > 0, 'abnormal values detected on the last reading');
    check(
      last.body.abnormalities.some((finding) => finding.field === 'glucose'),
      'elevated glucose reported as an abnormality'
    );

    const first = created[0];
    check(first.body.hasAbnormalValues === false, 'a normal reading reports no abnormalities');

    const invalidReading = await api('POST', '/api/vitals', { token: tokenA, body: { systolic: 900 } });
    check(invalidReading.status === 400, 'impossible systolic -> 400', String(invalidReading.status));

    const inverted = await api('POST', '/api/vitals', { token: tokenA, body: { systolic: 100, diastolic: 120 } });
    check(inverted.status === 400, 'diastolic >= systolic -> 400', String(inverted.status));

    const emptyReading = await api('POST', '/api/vitals', { token: tokenA, body: {} });
    check(emptyReading.status === 400, 'empty reading -> 400', String(emptyReading.status));

    const list = await api('GET', '/api/vitals', { token: tokenA });
    check(list.status === 200 && list.body.count === 3, 'GET /api/vitals returns the 3 readings', String(list.body.count));
    const times = list.body.readings.map((reading) => new Date(reading.recordedAt).getTime());
    check(times.every((value, index) => index === 0 || value >= times[index - 1]), 'readings are returned in chronological order');

    const limited = await api('GET', '/api/vitals?limit=2', { token: tokenA });
    check(limited.body.count === 2 && limited.body.readings[1].systolic === 144, 'limit returns the most recent readings');

    const latest = await api('GET', '/api/vitals/latest', { token: tokenA });
    check(latest.status === 200 && latest.body.reading.glucose === 147, 'GET /api/vitals/latest returns the newest reading');

    const trends = await api('GET', '/api/vitals/trends?days=30', { token: tokenA });
    check(trends.status === 200 && trends.body.points.length === 3, 'trends returns one point per reading');
    check(trends.body.statistics.systolic.latest === 144 && trends.body.statistics.systolic.change === 22, 'trend statistics computed', JSON.stringify(trends.body.statistics.systolic));

    const csv = await api('GET', '/api/vitals/export/csv', { token: tokenA });
    check(csv.status === 200, 'CSV export -> 200', String(csv.status));
    check((csv.headers.get('content-type') || '').includes('text/csv'), 'CSV export sets text/csv');
    check(/attachment/.test(csv.headers.get('content-disposition') || ''), 'CSV export sets Content-Disposition');
    check(typeof csv.text === 'string' && csv.text.split('\n').length >= 4, 'CSV contains a header plus 3 rows');

    // --- patient isolation --------------------------------------------------
    section('[5] Patient isolation');
    const readingB = await api('POST', '/api/vitals', { token: tokenB, body: { systolic: 118, glucose: 92, heartRate: 70 } });
    check(readingB.status === 201, 'patient B records a reading');

    const listA = await api('GET', '/api/vitals', { token: tokenA });
    const listB = await api('GET', '/api/vitals', { token: tokenB });
    check(listA.body.count === 3, 'patient A only sees their own readings', String(listA.body.count));
    check(listB.body.count === 1, 'patient B only sees their own readings', String(listB.body.count));

    const profileAasB = await api('GET', '/api/profile', { token: tokenB });
    check(profileAasB.body.user.email === userB.email, 'patient B cannot read patient A profile');

    // --- alerts -------------------------------------------------------------
    section('[6] Alerts');
    const alertDoc = await Alert.create({
      user: idA,
      type: 'abnormal_vital',
      severity: 'warning',
      message: 'Blood glucose is above the reference range at 147 mg/dL (reference 70-140 mg/dL).',
      meta: { field: 'glucose', value: 147 },
    });
    createdAlertId = String(alertDoc._id);

    const alertsA = await api('GET', '/api/alerts', { token: tokenA });
    check(alertsA.status === 200 && alertsA.body.count === 1, 'GET /api/alerts returns the alert', String(alertsA.body.count));
    check(alertsA.body.unreadCount === 1, 'unread count is reported', String(alertsA.body.unreadCount));

    const alertsB = await api('GET', '/api/alerts', { token: tokenB });
    check(alertsB.body.count === 0, 'patient B sees none of patient A alerts');

    const foreignRead = await api('PUT', `/api/alerts/${createdAlertId}/read`, { token: tokenB });
    check(foreignRead.status === 404, 'patient B cannot mark patient A alert as read -> 404', String(foreignRead.status));

    const stillUnread = await Alert.findById(createdAlertId).lean();
    check(stillUnread.read === false, 'the rejected request did not modify the alert');

    const markRead = await api('PUT', `/api/alerts/${createdAlertId}/read`, { token: tokenA });
    check(markRead.status === 200 && markRead.body.alert.read === true, 'owner marks the alert as read');

    const invalidId = await api('PUT', '/api/alerts/not-an-id/read', { token: tokenA });
    check(invalidId.status === 400, 'invalid alert id -> 400', String(invalidId.status));

    const secondAlert = await Alert.create({ user: idA, type: 'medicine_reminder', severity: 'info', message: 'Reminder: Metformin 500 mg at 20:00.' });
    const readAll = await api('PUT', '/api/alerts/read-all', { token: tokenA });
    check(readAll.status === 200 && readAll.body.modifiedCount === 1, 'mark-all-read updates the unread alerts', JSON.stringify(readAll.body));

    const filtered = await api('GET', '/api/alerts?severity=info', { token: tokenA });
    check(filtered.body.count === 1 && filtered.body.alerts[0].type === 'medicine_reminder', 'severity filter works');

    const unreadFilter = await api('GET', '/api/alerts?unread=true', { token: tokenA });
    check(unreadFilter.body.count === 0, 'unread filter works after mark-all-read');

    // --- socket.io ----------------------------------------------------------
    section('[7] Socket.IO delivery');
    const connectSocket = (token) =>
      new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('socket connect timeout')), 10000);
        const client = io(BASE, { auth: { token }, transports: ['websocket'], reconnection: false, forceNew: true });
        client.once('socket_connected', (payload) => {
          clearTimeout(timer);
          resolve({ client, payload });
        });
        client.once('connect_error', (error) => {
          clearTimeout(timer);
          reject(error);
        });
      });

    const connectionA = await connectSocket(tokenA);
    socketClientA = connectionA.client;
    check(connectionA.payload.room === `user_${idA}`, 'socket joins the room derived from the token', connectionA.payload.room);

    const connectionB = await connectSocket(tokenB);
    socketClientB = connectionB.client;

    const receivedA = new Promise((resolve) => socketClientA.once('health_alert', resolve));
    let leakedToB = false;
    socketClientB.once('health_alert', () => {
      leakedToB = true;
    });

    server.socket.emitToUser(idA, 'health_alert', { type: 'abnormal_vital', severity: 'warning', message: 'test alert' });

    const alertPayload = await Promise.race([receivedA, new Promise((resolve) => setTimeout(() => resolve(null), 5000))]);
    check(alertPayload && alertPayload.message === 'test alert', 'owner socket receives the health_alert event');
    await new Promise((resolve) => setTimeout(resolve, 800));
    check(leakedToB === false, 'the other patient socket receives nothing');

    const rejectedSocket = await connectSocket('invalid-token').catch((error) => error);
    check(rejectedSocket instanceof Error, 'socket with an invalid token is rejected', String(rejectedSocket.message || rejectedSocket));

    // --- errors -------------------------------------------------------------
    section('[8] Error handling');
    const notFound = await api('GET', '/api/nope');
    check(notFound.status === 404 && notFound.body.success === false, 'unknown route -> 404 JSON');
    const unauthorized = await api('GET', '/api/vitals/latest');
    check(unauthorized.status === 401, 'protected route without token -> 401', String(unauthorized.status));
  } finally {
    section('[cleanup]');
    if (socketClientA) socketClientA.close();
    if (socketClientB) socketClientB.close();

    try {
      if (idA) {
        await Promise.all([
          Vitals.deleteMany({ user: idA }),
          Prediction.deleteMany({ user: idA }),
          Report.deleteMany({ user: idA }),
          Reminder.deleteMany({ user: idA }),
          Alert.deleteMany({ user: idA }),
        ]);
      }
      if (idB) {
        await Promise.all([
          Vitals.deleteMany({ user: idB }),
          Prediction.deleteMany({ user: idB }),
          Report.deleteMany({ user: idB }),
          Reminder.deleteMany({ user: idB }),
          Alert.deleteMany({ user: idB }),
        ]);
      }
      await User.deleteMany({ email: { $in: [userA.email, userB.email, `weak-${suffix}@vitalsense.test`] } });
      console.log('  removed all documents created by this run');
    } catch (error) {
      console.log(`  cleanup warning: ${error.message}`);
    }

    try {
      await server.socket.close();
      await new Promise((resolve) => server.httpServer.close(() => resolve()));
      await disconnectDatabase();
    } catch (error) {
      console.log(`  shutdown warning: ${error.message}`);
    }
  }

  const passed = results.filter((entry) => entry.ok).length;
  const failed = results.filter((entry) => !entry.ok);

  console.log('\n' + '='.repeat(78));
  console.log(` RESULT: ${passed}/${results.length} checks passed`);
  failed.forEach((entry) => console.log(`   FAILED: ${entry.label}`));
  console.log('='.repeat(78));

  process.exit(failed.length ? 1 : 0);
}

main().catch((error) => {
  console.error('\nIntegration test run failed to start:');
  console.error(`  ${error.message}`);
  console.error('\nIs MongoDB running? Start it with "net start MongoDB" (Windows) or "mongod".');
  process.exit(2);
});
