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
 * patients, exercises Phase 2 and Phase 3 endpoints - including cross-patient
 * isolation, uploads and reminder scheduling - and removes everything it created.
 */

const path = require('node:path');
const fs = require('node:fs/promises');
const { randomUUID } = require('node:crypto');
const { safeEndpointLabel } = require('../../utils/safeEndpointLabel');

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

async function makePdfBuffer(text) {
  const PDFDocument = require('pdfkit');
  const document = new PDFDocument({ margin: 48 });
  const chunks = [];
  const completed = new Promise((resolve, reject) => {
    document.on('data', (chunk) => chunks.push(chunk));
    document.on('end', () => resolve(Buffer.concat(chunks)));
    document.on('error', reject);
  });
  document.fontSize(12).text(text);
  document.end();
  return completed;
}

async function uploadFile(token, filename, buffer, contentType) {
  const form = new FormData();
  form.append('file', new Blob([buffer], { type: contentType }), filename);
  const response = await fetch(`${BASE}/api/reports`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
    body: form,
  });
  const text = await response.text();
  let body;
  try { body = JSON.parse(text); } catch { body = text; }
  return { status: response.status, headers: response.headers, body, text };
}

async function downloadFile(token, reportId) {
  const response = await fetch(`${BASE}/api/reports/${reportId}/download`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return { status: response.status, headers: response.headers, body: Buffer.from(await response.arrayBuffer()) };
}

function databaseNameFromUri(uri) {
  const parsed = new URL(uri);
  const pathParts = parsed.pathname.split('/').filter(Boolean);
  return pathParts.length ? decodeURIComponent(pathParts[pathParts.length - 1]) : '';
}

function uriWithDatabaseName(uri, name) {
  const parsed = new URL(uri);
  parsed.pathname = `/${encodeURIComponent(name)}`;
  return parsed.toString();
}

function getDedicatedTestDatabase() {
  if (process.env.TEST_MONGO_URI) {
    const uri = process.env.TEST_MONGO_URI;
    const name = databaseNameFromUri(uri);
    if (!name.endsWith('_test')) {
      throw new Error('TEST_MONGO_URI must point to a dedicated database whose name ends with _test.');
    }
    return { uri, name };
  }

  const baseUri = process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/vitalsense_db';
  const baseName = databaseNameFromUri(baseUri) || 'vitalsense_db';
  const name = `${baseName}_test`;
  return { uri: uriWithDatabaseName(baseUri, name), name };
}

async function waitForDatabase(databasePromise) {
  // The server already owns a bounded MongoDB retry loop. Wait for that result
  // instead of polling health for another 40 seconds after all retries fail.
  const connection = await databasePromise;
  if (!connection.connected) {
    throw new Error(`MongoDB did not become available after ${connection.attempts} connection attempt(s).`);
  }

  const response = await fetch(`${BASE}/api/health`);
  const health = await response.json();
  if (!health.database || !health.database.connected) {
    throw new Error(`MongoDB connection was not reflected by the health endpoint: ${JSON.stringify(health.database || null)}`);
  }
  return health;
}

async function main() {
  console.log('='.repeat(78));
  console.log(' VitalSense backend - integration tests (requires MongoDB)');
  console.log('='.repeat(78));

  // Load .env without validating/caching configuration yet, choose an isolated
  // test database, and override MONGO_URI before the server or models are
  // imported. Several server dependencies read configuration at module load.
  const { loadConfig } = require('../../config/env');
  const testDatabase = getDedicatedTestDatabase();
  process.env.MONGO_URI = testDatabase.uri;
  const config = loadConfig({ force: true });

  const { startServer } = require('../../server');
  const { disconnectDatabase } = require('../../config/db');
  const User = require('../../models/User');
  const Vitals = require('../../models/Vitals');
  const Prediction = require('../../models/Prediction');
  const Report = require('../../models/Report');
  const Reminder = require('../../models/Reminder');
  const Alert = require('../../models/Alert');
  const { io } = require('socket.io-client');
  const { processVitalsReading } = require('../../services/alertEngine');

  // Only print the database name; never expose credentials from a local URI.
  console.log(`  database   : ${testDatabase.name} (dedicated test database)`);
  console.log(`  api        : ${BASE}`);
  console.log(`  ml service : ${safeEndpointLabel(config.mlServiceUrl)}`);

  const server = await startServer({ database: { maxAttempts: 8, delayMs: 1000 }, reminderSchedulerEnabled: false });
  const health = await waitForDatabase(server.databasePromise);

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
  let createdReportId = null;
  let createdReminderId = null;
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
    const readingClock = Date.now();
    const readings = [
      { systolic: 122, diastolic: 78, glucose: 102, heartRate: 74, spo2: 98, temperature: 98.2, height: 158, weight: 68, symptoms: [] },
      { systolic: 131, diastolic: 82, glucose: 118, heartRate: 79, spo2: 97.2, temperature: 98.6, height: 158, weight: 68.8, symptoms: ['fatigue'] },
      { systolic: 144, diastolic: 88, glucose: 147, heartRate: 86, spo2: 95.4, temperature: 99.1, height: 158, weight: 70.2, symptoms: ['fatigue', 'increased_thirst'] },
    ].map((reading, index) => ({
      ...reading,
      recordedAt: new Date(readingClock - (2 - index) * 24 * 60 * 60 * 1000).toISOString(),
    }));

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
    check(trends.body.worseningTrends.some((item) => item.field === 'systolic'), 'worsening systolic trend is surfaced from timed readings');
    check(created[2].body.alertProcessing.status === 'complete' && created[2].body.alertProcessing.created >= 2, 'alert engine persists abnormal-value alerts');
    const storedLastReading = await Vitals.findById(created[2].body.reading._id);
    const alertCountBeforeRetry = await Alert.countDocuments({ user: idA });
    const repeatedAlertWork = await processVitalsReading({
      userId: idA,
      reading: storedLastReading,
      emitHealthAlert: server.app.locals.emitHealthAlert,
    });
    check(
      repeatedAlertWork.alerts.length === 0 && (await Alert.countDocuments({ user: idA })) === alertCountBeforeRetry,
      'reprocessing the same reading is idempotent in MongoDB'
    );

    const csv = await api('GET', '/api/vitals/export/csv', { token: tokenA });
    check(csv.status === 200, 'CSV export -> 200', String(csv.status));
    check((csv.headers.get('content-type') || '').includes('text/csv'), 'CSV export sets text/csv');
    check(/attachment/.test(csv.headers.get('content-disposition') || ''), 'CSV export sets Content-Disposition');
    check(typeof csv.text === 'string' && csv.text.split('\n').length >= 4, 'CSV contains a header plus 3 rows');

    // --- model-backed predictions ------------------------------------------
    section('[5] Predictions');
    const predictionRun = await api('POST', '/api/predictions/run', { token: tokenA, body: {} });
    if (health.mlService.readyForPredictions) {
      check(predictionRun.status === 201, 'POST /api/predictions/run -> 201 with loaded ML models', String(predictionRun.status));
      const predictions = Array.isArray(predictionRun.body.predictions) ? predictionRun.body.predictions : [];
      const probabilities = predictions.map((prediction) => prediction.probability);
      const validProbabilities = probabilities.length === 2 && probabilities.every((value) => Number.isFinite(value) && value >= 0 && value <= 100);
      check(validProbabilities, 'both model outputs contain real finite probabilities in [0,100]');
      if (validProbabilities) {
        const expectedScore = Math.round(Math.max(...probabilities) * 10) / 10;
        check(predictionRun.body.healthRiskScore === expectedScore, 'overall score is derived from the higher model probability', String(predictionRun.body.healthRiskScore));
      }
      check(predictions.map((prediction) => prediction.diseaseKey).sort().join(',') === 'diabetes,heart_disease', 'prediction batch contains both disease models');
      const persistedPredictions = await Prediction.find({ user: idA, batchId: predictionRun.body.batchId }).lean();
      check(persistedPredictions.length === 2, 'both model results are persisted under one batch id', String(persistedPredictions.length));
      const updatedRisk = await User.findById(idA).select('latestRiskScore latestRiskCategory').lean();
      check(updatedRisk.latestRiskScore === predictionRun.body.healthRiskScore && updatedRisk.latestRiskCategory === predictionRun.body.healthRiskCategory, 'patient latest-risk fields are updated from the stored batch');
      const latestPrediction = await api('GET', '/api/predictions/latest', { token: tokenA });
      check(latestPrediction.status === 200 && latestPrediction.body.batch.batchId === predictionRun.body.batchId, 'GET /api/predictions/latest groups the newest batch');
      const predictionHistory = await api('GET', '/api/predictions?limit=10', { token: tokenA });
      check(predictionHistory.status === 200 && predictionHistory.body.count === 2, 'GET /api/predictions returns persisted model outputs');
      const predictionBatch = await api('GET', `/api/predictions/${predictionRun.body.batchId}`, { token: tokenA });
      check(predictionBatch.status === 200 && predictionBatch.body.batch.predictions.length === 2, 'GET /api/predictions/:batchId returns the owner batch');
      const foreignBatch = await api('GET', `/api/predictions/${predictionRun.body.batchId}`, { token: tokenB });
      check(foreignBatch.status === 404, 'another patient cannot retrieve a prediction batch');
    } else {
      check([502, 503].includes(predictionRun.status), 'unavailable ML service returns 502/503 rather than a fabricated score', String(predictionRun.status));
      check(await Prediction.countDocuments({ user: idA }) === 0, 'no prediction is persisted without ready ML models');
    }

    // --- patient isolation --------------------------------------------------
    section('[6] Patient isolation');
    const readingB = await api('POST', '/api/vitals', { token: tokenB, body: { systolic: 118, glucose: 92, heartRate: 70 } });
    check(readingB.status === 201, 'patient B records a reading');

    const listA = await api('GET', '/api/vitals', { token: tokenA });
    const listB = await api('GET', '/api/vitals', { token: tokenB });
    check(listA.body.count === 3, 'patient A only sees their own readings', String(listA.body.count));
    check(listB.body.count === 1, 'patient B only sees their own readings', String(listB.body.count));

    const profileAasB = await api('GET', '/api/profile', { token: tokenB });
    check(profileAasB.body.user.email === userB.email, 'patient B cannot read patient A profile');

    // --- alerts -------------------------------------------------------------
    section('[7] Alerts');
    const engineAlertCount = await Alert.countDocuments({ user: idA });
    const alertDoc = await Alert.create({
      user: idA,
      type: 'abnormal_vital',
      severity: 'warning',
      message: 'Blood glucose is above the reference range at 147 mg/dL (reference 70-140 mg/dL).',
      meta: { field: 'glucose', value: 147 },
    });
    createdAlertId = String(alertDoc._id);

    const alertsA = await api('GET', '/api/alerts', { token: tokenA });
    check(alertsA.status === 200 && alertsA.body.count === engineAlertCount + 1, 'GET /api/alerts returns persisted engine alerts and the manually-created alert', String(alertsA.body.count));
    check(alertsA.body.unreadCount === engineAlertCount + 1, 'unread count includes persisted engine alerts', String(alertsA.body.unreadCount));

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

    await Alert.create({ user: idA, type: 'medicine_reminder', severity: 'info', message: 'Reminder: Metformin 500 mg at 20:00.' });
    const unreadBeforeAll = await Alert.countDocuments({ user: idA, read: false });
    const readAll = await api('PUT', '/api/alerts/read-all', { token: tokenA });
    check(readAll.status === 200 && readAll.body.modifiedCount === unreadBeforeAll, 'mark-all-read updates every unread alert', JSON.stringify(readAll.body));

    const filtered = await api('GET', '/api/alerts?severity=info', { token: tokenA });
    check(filtered.body.count === 1 && filtered.body.alerts[0].type === 'medicine_reminder', 'severity filter works');

    const unreadFilter = await api('GET', '/api/alerts?unread=true', { token: tokenA });
    check(unreadFilter.body.count === 0, 'unread filter works after mark-all-read');

    const alertIndexes = await Alert.collection.indexes();
    check(
      alertIndexes.some((index) => index.unique === true && index.partialFilterExpression && index.partialFilterExpression['meta.dedupeKey']?.$type === 'string' && index.key && index.key.user && index.key['meta.dedupeKey']),
      'alert model has an owner-scoped partial idempotency index'
    );

    // --- socket.io ----------------------------------------------------------
    section('[8] Socket.IO delivery');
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

    // --- reports ------------------------------------------------------------
    section('[9] Reports');
    const reportPdf = await makePdfBuffer([
      'Laboratory Report',
      'Patient: Test Patient A',
      'Fasting glucose: 168 mg/dL (Reference: 70-99 mg/dL) H',
      'HbA1c: 7.2% (Reference: 4.0-5.6%) H',
      'Total cholesterol: 182 mg/dL (Reference: < 200 mg/dL) N',
    ].join('\n'));
    const uploadedReport = await uploadFile(tokenA, 'phase3-lab-report.pdf', reportPdf, 'application/pdf');
    check(uploadedReport.status === 201, 'upload authenticated PDF report -> 201', String(uploadedReport.status));
    createdReportId = uploadedReport.body.report && uploadedReport.body.report._id;
    const extracted = uploadedReport.body.report && uploadedReport.body.report.extractedParameters;
    check(uploadedReport.body.report && uploadedReport.body.report.processingStatus === 'processed', 'report processor marks textual PDF extraction processed');
    check(Array.isArray(extracted) && extracted.some((measurement) => measurement.parameter === 'Fasting glucose' && measurement.value === '168' && measurement.unit === 'mg/dL' && measurement.status === 'high'), 'report processor extracts and classifies printed glucose');
    check(Array.isArray(extracted) && extracted.some((measurement) => measurement.parameter === 'HbA1c' && measurement.value === '7.2' && measurement.unit === '%' && measurement.status === 'high'), 'report processor extracts and classifies printed A1c');

    const reportsA = await api('GET', '/api/reports', { token: tokenA });
    check(reportsA.status === 200 && reportsA.body.reports.length === 1, 'GET /api/reports returns the owner report');
    const reportDetail = await api('GET', `/api/reports/${createdReportId}`, { token: tokenA });
    check(reportDetail.status === 200 && reportDetail.body.report.extractedParameters.length >= 2, 'GET /api/reports/:id returns persisted extracted values');
    const reportForB = await api('GET', `/api/reports/${createdReportId}`, { token: tokenB });
    check(reportForB.status === 404, 'another patient cannot retrieve a report');
    const downloadedReport = await downloadFile(tokenA, createdReportId);
    check(downloadedReport.status === 200 && downloadedReport.body.equals(reportPdf), 'report download returns original PDF bytes');
    check((downloadedReport.headers.get('content-type') || '').includes('application/pdf'), 'report download has the PDF media type');
    const invalidPdf = await uploadFile(tokenA, 'not-a-pdf.pdf', Buffer.from('not a PDF'), 'application/pdf');
    check(invalidPdf.status === 415, 'PDF with invalid signature is rejected -> 415', String(invalidPdf.status));
    const foreignDelete = await api('DELETE', `/api/reports/${createdReportId}`, { token: tokenB });
    check(foreignDelete.status === 404, 'another patient cannot delete a report');
    const ownerDelete = await api('DELETE', `/api/reports/${createdReportId}`, { token: tokenA });
    check(ownerDelete.status === 200 && ownerDelete.body.deleted === true, 'owner deletes the report and private file');
    createdReportId = null;

    // --- reminders ----------------------------------------------------------
    section('[10] Reminders');
    const scheduleNow = new Date();
    const scheduledTime = `${String(scheduleNow.getHours()).padStart(2, '0')}:${String(scheduleNow.getMinutes()).padStart(2, '0')}`;
    const reminderInput = {
      medicineName: 'Metformin',
      dosage: '500 mg',
      frequency: 'once_daily',
      reminderTimes: [scheduledTime],
      startDate: scheduleNow.toISOString(),
      endDate: new Date(scheduleNow.getTime() + 30 * 24 * 60 * 60 * 1000).toISOString(),
    };
    const reminderCreated = await api('POST', '/api/reminders', { token: tokenA, body: reminderInput });
    check(reminderCreated.status === 201, 'create medication reminder -> 201', String(reminderCreated.status));
    createdReminderId = reminderCreated.body.reminder && reminderCreated.body.reminder._id;
    const reminderId = createdReminderId;
    const remindersA = await api('GET', '/api/reminders', { token: tokenA });
    check(remindersA.status === 200 && remindersA.body.reminders.some((reminder) => reminder._id === reminderId), 'GET /api/reminders persists the owner reminder');
    const reminderForB = await api('GET', `/api/reminders/${reminderId}`, { token: tokenB });
    check(reminderForB.status === 404, 'another patient cannot retrieve a reminder');
    const invalidReminderDate = await api('PUT', `/api/reminders/${reminderId}`, {
      token: tokenA,
      body: { startDate: new Date(new Date(reminderInput.endDate).getTime() + 24 * 60 * 60 * 1000).toISOString() },
    });
    check(invalidReminderDate.status === 400, 'reminder update rejects a start date later than the stored end date');
    const invalidReminder = await api('POST', '/api/reminders', {
      token: tokenA,
      body: { ...reminderInput, frequency: 'custom', reminderTimes: [] },
    });
    check(invalidReminder.status === 400, 'invalid reminder frequency payload -> 400', String(invalidReminder.status));

    const schedulerResult = await server.reminderScheduler.runOnce(scheduleNow);
    check(schedulerResult.scheduled >= 1, 'cron scheduler persists the due dose for the current slot', String(schedulerResult.scheduled));
    const scheduledReminder = await api('GET', `/api/reminders/${reminderId}`, { token: tokenA });
    const scheduledDose = scheduledReminder.body.reminder.history.find((entry) => entry.status === 'pending');
    check(Boolean(scheduledDose), 'scheduler stores a pending dose in reminder history');
    const scheduledFor = scheduledDose ? scheduledDose.scheduledFor : undefined;
    const doseTaken = await api('POST', `/api/reminders/${reminderId}/doses`, {
      token: tokenA,
      body: { scheduledFor, status: 'taken' },
    });
    check(doseTaken.status === 200 && doseTaken.body.dose.status === 'taken', 'owner records a taken dose -> 200', String(doseTaken.status));
    const duplicateDose = await api('POST', `/api/reminders/${reminderId}/doses`, {
      token: tokenA,
      body: { scheduledFor, status: 'taken' },
    });
    check(duplicateDose.status === 409, 'a second final dose status is rejected rather than duplicated', String(duplicateDose.status));
    const reminderAfterDose = await api('GET', `/api/reminders/${reminderId}`, { token: tokenA });
    check(reminderAfterDose.body.reminder.history.length === 1, 'only one dose record persisted for the scheduled time');
    const reminderForForeignDose = await api('POST', `/api/reminders/${reminderId}/doses`, {
      token: tokenB,
      body: { scheduledFor, status: 'taken' },
    });
    check(reminderForForeignDose.status === 404, 'another patient cannot record a reminder dose');
    const deletedReminder = await api('DELETE', `/api/reminders/${reminderId}`, { token: tokenA });
    check(deletedReminder.status === 200 && deletedReminder.body.deactivated === true, 'owner deactivates medication reminder -> 200', String(deletedReminder.status));
    createdReminderId = null;

    // --- assistant ----------------------------------------------------------
    section('[11] Assistant');
    const assistantStatus = await api('GET', '/api/assistant/status', { token: tokenA });
    check(assistantStatus.status === 200 && assistantStatus.body.available === Boolean(config.geminiApiKey), 'assistant status reflects whether a provider key is configured');
    if (!config.geminiApiKey) {
      const generalChat = await api('POST', '/api/assistant/chat', {
        token: tokenA,
        body: { message: 'What does blood pressure measure?' },
      });
      check(generalChat.status === 200 && generalChat.body.available === false && generalChat.body.fallback === true, 'unconfigured assistant returns an honest fallback');
      check(generalChat.body.healthContextIncluded === false, 'health context is omitted unless explicitly requested');
      const contextualChat = await api('POST', '/api/assistant/chat', {
        token: tokenA,
        body: { message: 'Summarize my latest readings.', includeHealthContext: true },
      });
      check(contextualChat.status === 200 && contextualChat.body.healthContextIncluded === true, 'patient context loads only after explicit opt-in');
    }

    // --- errors -------------------------------------------------------------
    section('[12] Error handling');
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
        // Upload storage is private per patient; remove only this throwaway
        // account's generated files, including when an earlier assertion failed.
        await fs.rm(path.join(config.uploadDir, String(idA)), { recursive: true, force: true });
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
      server.reminderScheduler.stop();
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
