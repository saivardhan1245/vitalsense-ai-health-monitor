#!/usr/bin/env node
/**
 * VitalSense Pro - demo data seeder.
 *
 *   npm run seed
 *
 * Creates (or recreates) the demonstration patient and a realistic 14-day
 * worsening data set:
 *   - 14 days of vitals readings
 *   - 2 prediction batches (diabetes + heart disease each)
 *   - 1 laboratory report with abnormal glucose and cholesterol values
 *   - 2 medicine reminders with dose history
 *   - 3 alerts
 *
 * Every record is a real MongoDB document owned by the demo patient. The
 * account is flagged `isDemo: true` so the UI can label the data as a demo.
 *
 * Predictions are produced by the ML service when it is running; when it is
 * not, the seed stores clearly-labelled placeholder values (modelUsed
 * "demo-seed") and says so on the console.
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
const { buildPredictionPayload, describeInputSource } = require('./utils/mlFeatures');
const {
  DEMO_USER,
  buildDemoVitalsSeries,
  buildDemoReport,
  buildDemoReminders,
  buildDemoAlerts,
} = require('./utils/seedData');

const BANNER = `
==============================================================================
  VitalSense Pro - demo data seeder
==============================================================================
`;

/** Placeholder predictions used only when the ML service is unreachable. */
function placeholderPredictions(reading) {
  return [
    {
      disease: 'Diabetes',
      diseaseKey: 'diabetes',
      probability: 62.5,
      riskLevel: 'High',
      contributingFactors: [
        {
          factor: 'Demo data',
          field: 'demo',
          value: '-',
          severity: 'moderate',
          detail: 'Placeholder value: the ML service was not reachable when the seed ran.',
        },
      ],
      featureImportance: [],
      modelUsed: 'demo-seed (ML service offline)',
    },
    {
      disease: 'Heart Disease',
      diseaseKey: 'heart_disease',
      probability: 41.0,
      riskLevel: 'Moderate',
      contributingFactors: [
        {
          factor: 'Demo data',
          field: 'demo',
          value: '-',
          severity: 'moderate',
          detail: 'Placeholder value: the ML service was not reachable when the seed ran.',
        },
      ],
      featureImportance: [],
      modelUsed: 'demo-seed (ML service offline)',
    },
  ];
  void reading;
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

async function seedPredictions(user, readings) {
  const documents = [];
  let usedMlService = null;

  const targets = [
    readings[Math.max(0, readings.length - 5)] || readings[0],
    readings[readings.length - 1],
  ];

  for (const reading of targets) {
    if (!reading) continue;

    const payload = buildPredictionPayload({ user, reading });
    const batchId = randomUUID();
    let predictions;

    try {
      const result = await mlService.predictAll(payload);
      predictions = result.predictions;
      usedMlService = true;
    } catch (error) {
      predictions = placeholderPredictions(reading);
      usedMlService = false;
      console.warn(`[seed] ML service unavailable (${error.message}) - storing labelled placeholder predictions.`);
    }

    for (const prediction of predictions) {
      documents.push({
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
          features: payload,
        },
        healthRiskScore: null,
        batchId,
      });
    }
  }

  if (documents.length) {
    await Prediction.create(documents);
  }

  return { count: documents.length, usedMlService };
}

async function main() {
  console.log(BANNER);

  const config = loadConfig();
  console.log(`  MongoDB      : ${config.mongoUri}`);
  console.log(`  ML service   : ${config.mlServiceUrl}`);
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

  const predictionSummary = await seedPredictions(user, series);
  console.log(
    `[seed] Created ${predictionSummary.count} prediction documents in 2 batches ` +
      `(ML service used: ${predictionSummary.usedMlService ? 'yes - genuine model output' : 'no - labelled placeholders'}).`
  );

  const report = await Report.create({ ...buildDemoReport(), user: user._id });
  const abnormalCount = report.extractedParameters.filter((parameter) => parameter.status !== 'normal').length;
  console.log(`[seed] Created 1 report (${report.fileName}) with ${abnormalCount} abnormal parameter(s).`);

  const reminders = await Reminder.create(
    buildDemoReminders(new Date()).map((reminder) => ({ ...reminder, user: user._id }))
  );
  const historyCount = reminders.reduce((total, reminder) => total + reminder.history.length, 0);
  console.log(`[seed] Created ${reminders.length} medicine reminders with ${historyCount} history entries.`);

  const alerts = await Alert.create(buildDemoAlerts(series).map((alert) => ({ ...alert, user: user._id })));
  console.log(`[seed] Created ${alerts.length} alerts.`);

  console.log(
    '\n[seed] Note: healthRiskScore/latestRiskScore are populated by the risk-score service ' +
      '(Phase 3). Re-run "npm run seed" after that phase to attach scores to demo data.'
  );

  console.log('\n[seed] Done. Sign in with:');
  console.log('         email    : demo@vitalsense.ai');
  console.log('         password : Demo@1234');
  console.log('\n==============================================================================');

  await disconnectDatabase();
}

main().catch(async (error) => {
  console.error('\n[seed] FAILED:', error.message);
  if (error.name === 'MongoServerError' || /ECONNREFUSED|server selection/.test(error.message)) {
    console.error('[seed] Is MongoDB running? Start it with "net start MongoDB" (Windows service) or "mongod".');
  }
  await disconnectDatabase().catch(() => {});
  process.exit(1);
});
