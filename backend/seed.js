#!/usr/bin/env node
/**
 * VitalSense Pro - demo data seeder.
 *
 *   npm run seed
 *
 * Creates (or recreates) the demonstration patient and a realistic 14-day
 * worsening data set:
 *   - 14 days of vitals readings
 *   - up to 2 real-model prediction batches (omitted when the ML service is unavailable)
 *   - 1 synthetic demonstration report with explicitly identified sample values
 *   - 2 medicine reminders with dose history
 *   - alerts calculated from stored vitals, report findings and reminder events
 *
 * Every record is a real MongoDB document owned by the demo patient. The
 * account is flagged `isDemo: true` so the UI can label the data as a demo.
 *
 * Predictions and risk scores are produced only by the ML service. If it is
 * unavailable, prediction batches are skipped rather than replaced with
 * hard-coded probabilities; the rest of the demo account is still seeded.
 */

const { randomUUID } = require('crypto');

const { loadConfig } = require('./config/env');
const { connectDatabase, disconnectDatabase } = require('./config/db');
const User = require('./models/User');
const Vitals = require('./models/Vitals');
const Prediction = require('./models/Prediction');
const Report = require('./models/Report');
const Reminder = require('./models/Reminder');
const Alert = require('./models/Alert');
const mlService = require('./services/mlService');
const { calculateHealthRiskScore } = require('./services/riskScoring');
const { processVitalsReading, processHighRiskPrediction, processAbnormalReport } = require('./services/alertEngine');
const { processReminderTick } = require('./services/reminderScheduler');
const { buildPredictionPayload, describeInputSource } = require('./utils/mlFeatures');
const { safeEndpointLabel } = require('./utils/safeEndpointLabel');
const { DEMO_USER, buildDemoVitalsSeries, buildDemoReport, buildDemoReminders } = require('./utils/seedData');

const BANNER = `
==============================================================================
  VitalSense Pro - demo data seeder
==============================================================================
`;

function safeDatabaseLabel(value) {
  try {
    const url = new URL(value);
    const database = url.pathname.split('/').filter(Boolean).pop();
    return database ? decodeURIComponent(database) : 'configured database';
  } catch {
    return 'configured database';
  }
}

async function clearDemoData(userId) {
  const results = await Promise.all([
    Vitals.deleteMany({ user: userId }),
    Prediction.deleteMany({ user: userId }),
    Report.deleteMany({ user: userId }),
    Reminder.deleteMany({ user: userId }),
    Alert.deleteMany({ user: userId }),
  ]);
  await User.deleteOne({ _id: userId });

  const removed = results.reduce((total, result) => total + (result.deletedCount || 0), 0);
  return removed;
}

async function seedPredictions(user, readings, {
  predictAll = (payload) => mlService.predictAll(payload),
  PredictionModel = Prediction,
  UserModel = User,
  processHighRisk = processHighRiskPrediction,
  createBatchId = randomUUID,
  logger = console,
} = {}) {
  const candidates = [
    readings[Math.max(0, readings.length - 5)] || readings[0],
    readings[readings.length - 1],
  ].filter(Boolean);
  const seenTargets = new Set();
  const targets = candidates.filter((reading) => {
    const key = reading._id
      ? String(reading._id)
      : reading.recordedAt
        ? new Date(reading.recordedAt).toISOString()
        : reading;
    if (seenTargets.has(key)) return false;
    seenTargets.add(key);
    return true;
  });
  const batches = [];

  for (const reading of targets) {
    const payload = buildPredictionPayload({ user, reading });
    let result;
    try {
      result = await predictAll(payload);
    } catch {
      // A demo account may still be seeded while the ML service is offline,
      // but no made-up probability or risk score is persisted in its place.
      logger.warn?.('[seed] ML service unavailable - skipping this prediction batch; no score was generated.');
      continue;
    }

    const risk = calculateHealthRiskScore(result.predictions);
    const batchId = createBatchId();
    const documents = result.predictions.map((prediction) => ({
      user: user._id,
      disease: prediction.disease,
      diseaseKey: prediction.diseaseKey,
      probability: prediction.probability,
      riskLevel: prediction.riskLevel,
      contributingFactors: prediction.contributingFactors || [],
      featureImportance: prediction.featureImportance || [],
      modelUsed: prediction.modelUsed,
      inputSnapshot: {
        ...describeInputSource(reading),
        vitalsId: reading._id ? String(reading._id) : null,
        features: payload,
      },
      healthRiskScore: risk.score,
      batchId,
    }));

    const saved = await PredictionModel.insertMany(documents, { ordered: true });
    batches.push({ batchId, risk, count: saved.length });
    await processHighRisk({
      userId: user._id,
      batchId,
      score: risk.score,
      category: risk.category,
      components: risk.components,
    });
  }

  const latestBatch = batches[batches.length - 1];
  if (latestBatch) {
    await UserModel.updateOne(
      { _id: user._id },
      { $set: { latestRiskScore: latestBatch.risk.score, latestRiskCategory: latestBatch.risk.category } },
      { runValidators: true }
    );
  }

  return {
    count: batches.reduce((total, batch) => total + batch.count, 0),
    batches: batches.length,
    usedMlService: batches.length > 0,
    latestRisk: latestBatch ? latestBatch.risk : null,
  };
}

async function main() {
  console.log(BANNER);

  const config = loadConfig();
  console.log(`  MongoDB      : ${safeDatabaseLabel(config.mongoUri)} (credentials hidden)`);
  console.log(`  ML service   : ${safeEndpointLabel(config.mlServiceUrl)}`);
  console.log(`  Demo account : ${DEMO_USER.email} / ${DEMO_USER.password}\n`);

  console.log('[seed] Connecting to MongoDB...');
  await connectDatabase(config.mongoUri, { serverSelectionTimeoutMS: 8000 });
  console.log('[seed] Connected.');

  const existing = await User.findOne({ email: DEMO_USER.email }).select('_id').lean();
  if (existing) {
    const removed = await clearDemoData(existing._id);
    console.log(`[seed] Removed previous demo account and ${removed} related document(s).`);
  }

  const user = await User.create({ ...DEMO_USER, isDemo: true });
  console.log(`[seed] Created demo patient ${user.name} <${user.email}> (id ${user._id}).`);

  const series = buildDemoVitalsSeries(new Date());
  const readings = await Vitals.create(series.map((reading) => ({ ...reading, user: user._id })));
  console.log(
    `[seed] Created ${readings.length} vitals readings over ${series.length} days ` +
      `(systolic ${series[0].systolic}->${series[series.length - 1].systolic}, ` +
      `glucose ${series[0].glucose}->${series[series.length - 1].glucose}).`
  );

  const predictionSummary = await seedPredictions(user, readings);
  console.log(
    `[seed] Created ${predictionSummary.count} prediction documents in ${predictionSummary.batches} real-model batch(es). ` +
      `(ML service used: ${predictionSummary.usedMlService ? 'yes' : 'no - no predictions fabricated'}).`
  );
  if (predictionSummary.latestRisk) {
    console.log(`[seed] Latest model-derived overall risk: ${predictionSummary.latestRisk.score}% (${predictionSummary.latestRisk.category}).`);
  } else {
    console.log('[seed] No overall risk score was written because no model batch was available.');
  }

  const report = await Report.create({ ...buildDemoReport(), user: user._id });
  const abnormalCount = report.extractedParameters.filter((parameter) => parameter.status === 'high' || parameter.status === 'low').length;
  const reportAlerts = await processAbnormalReport({ userId: user._id, report });
  console.log(`[seed] Created 1 demo report (${report.fileName}) with ${abnormalCount} flagged sample value(s); persisted ${reportAlerts.length} report alert(s).`);

  const reminders = await Reminder.create(
    buildDemoReminders(new Date()).map((reminder) => ({ ...reminder, user: user._id }))
  );
  const historyCount = reminders.reduce((total, reminder) => total + reminder.history.length, 0);
  console.log(`[seed] Created ${reminders.length} medicine reminders with ${historyCount} history entries.`);
  const reminderTick = await processReminderTick({ now: new Date() });
  console.log(`[seed] Reminder scheduler checked ${reminderTick.checked} schedule(s), created ${reminderTick.scheduled} due dose(s), and marked ${reminderTick.missed} missed dose(s).`);

  const latestReading = readings[readings.length - 1];
  const vitalProcessing = await processVitalsReading({ userId: user._id, reading: latestReading });
  const alertCount = await Alert.countDocuments({ user: user._id });
  console.log(`[seed] Processed latest vitals into ${vitalProcessing.alerts.length} alert(s) and ${vitalProcessing.trendSignals.length} trend signal(s); total persisted alerts: ${alertCount}.`);

  console.log('\n[seed] Done. Sign in with:');
  console.log('         email    : demo@vitalsense.ai');
  console.log('         password : Demo@1234');
  console.log('\n==============================================================================');

  await disconnectDatabase();
}

if (require.main === module) {
  main().catch(async (error) => {
    console.error('\n[seed] FAILED:', error.message);
    if (error.name === 'MongoServerError' || /ECONNREFUSED|server selection/.test(error.message)) {
      console.error('[seed] Is MongoDB running? Start it with "net start MongoDB" (Windows service) or "mongod".');
    }
    await disconnectDatabase().catch(() => {});
    process.exit(1);
  });
}

module.exports = { main, clearDemoData, seedPredictions, safeEndpointLabel, safeDatabaseLabel };
