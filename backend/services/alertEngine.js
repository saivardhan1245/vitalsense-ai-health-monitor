/**
 * Persistence layer for alerts generated from stored patient records.
 *
 * Every alert carries an idempotency key stored under its owner. A unique,
 * partial MongoDB index protects against duplicate alert writes when an HTTP
 * request, scheduler tick, or multiple API instances race.
 */

const Alert = require('../models/Alert');
const Vitals = require('../models/Vitals');
const { alertableFindings, evaluateVitals } = require('../utils/vitalRanges');
const { analyzeTrends } = require('../utils/trendAnalysis');
const { analyzePersonalBaselines, MIN_BASELINE_READINGS } = require('../utils/personalBaseline');

function isDuplicateKey(error) {
  return Boolean(error && error.code === 11000);
}

async function createAlertOnce({
  userId,
  type,
  severity,
  message,
  meta = {},
  dedupeKey,
  emitHealthAlert,
  AlertModel = Alert,
}) {
  if (!userId || !dedupeKey) throw new TypeError('An alert owner and dedupe key are required.');

  const filter = { user: userId, 'meta.dedupeKey': dedupeKey };
  const existing = await AlertModel.findOne(filter).lean();
  if (existing) return { alert: existing, created: false };

  let alert;
  try {
    alert = await AlertModel.create({
      user: userId,
      type,
      severity,
      message,
      read: false,
      meta: { ...meta, dedupeKey },
    });
  } catch (error) {
    if (!isDuplicateKey(error)) throw error;
    const raced = await AlertModel.findOne(filter).lean();
    if (!raced) throw error;
    return { alert: raced, created: false };
  }

  const publicAlert = alert.toJSON();
  if (typeof emitHealthAlert === 'function') {
    emitHealthAlert(String(userId), publicAlert);
  }
  return { alert: publicAlert, created: true };
}

async function processVitalsReading({ userId, reading, emitHealthAlert }) {
  if (!reading || !reading._id) throw new TypeError('A persisted vitals reading is required.');

  const generated = [];
  const findings = alertableFindings(evaluateVitals(reading).findings);
  for (const finding of findings) {
    const result = await createAlertOnce({
      userId,
      type: 'abnormal_vital',
      severity: finding.severity,
      message: finding.message,
      meta: {
        source: 'vitals',
        readingId: String(reading._id),
        field: finding.field,
        value: finding.value,
        unit: finding.unit,
        reference: finding.reference,
        recordedAt: reading.recordedAt,
      },
      dedupeKey: `vital:${reading._id}:${finding.field}`,
      emitHealthAlert,
    });
    if (result.created) generated.push(result.alert);
  }

  const history = await Vitals.find({
    user: userId,
    recordedAt: { $lte: reading.recordedAt || new Date() },
  })
    .sort({ recordedAt: -1, _id: -1 })
    .limit(100)
    .lean();
  history.reverse();

  const trends = analyzeTrends(history).filter((trend) => trend.worsening);
  for (const trend of trends) {
    const result = await createAlertOnce({
      userId,
      type: 'worsening_trend',
      severity: 'warning',
      message: `${trend.label} has moved further outside its application reference range by ${trend.changeInDeviation} ${trend.unit} across ${trend.dataPoints} readings.`,
      meta: {
        source: 'trend-analysis',
        field: trend.field,
        first: trend.first,
        latest: trend.latest,
        changeInDeviation: trend.changeInDeviation,
        unit: trend.unit,
        dataPoints: trend.dataPoints,
        windowStart: trend.windowStart,
        windowEnd: trend.windowEnd,
        slopePerDay: trend.slopePerDay,
        reference: trend.reference,
        readingId: String(reading._id),
      },
      dedupeKey: `trend:${reading._id}:${trend.field}`,
      emitHealthAlert,
    });
    if (result.created) generated.push(result.alert);
  }

  return { alerts: generated, trendSignals: trends };
}

/**
 * Raise one alert per metrics whose newest reading starts a personal-baseline
 * deviation episode.
 *
 * Deduplication is anchored to the reading where the episode began rather than
 * to the current reading, so a deviation that persists across many readings
 * produces a single alert instead of one per save. A new episode later produces
 * a new anchor and therefore a new alert.
 */
async function processPersonalBaselineDeviations({
  userId,
  reading,
  emitHealthAlert,
  VitalsModel = Vitals,
  AlertModel = Alert,
}) {
  if (!reading || !reading._id) throw new TypeError('A persisted vitals reading is required.');

  const readingTime = new Date(reading.recordedAt || reading.createdAt || Date.now());
  const history = await VitalsModel.find({
    user: userId,
    recordedAt: { $lte: readingTime },
  })
    .sort({ recordedAt: -1, _id: -1 })
    .limit(120)
    .lean();
  history.reverse();

  const analysis = analyzePersonalBaselines(history);
  const generated = [];

  for (const result of analysis.metrics) {
    if (result.status !== 'unusual' || !result.deviation) continue;
    // Only alert when the reading being saved is the one that started the
    // episode. Comparing against this reading's own id (rather than the
    // series' newest entry) means a later reading that does not carry this
    // metric cannot re-raise an older episode's alert.
    if (result.deviation.episodeAnchorId !== String(reading._id)) continue;

    const anchor = result.deviation.episodeAnchorId || String(reading._id);
    const severity = result.withinApplicationReferenceRange ? 'info' : 'warning';
    const direction = result.latest.direction === 'above' ? 'above' : 'below';

    const alert = await createAlertOnce({
      userId,
      type: 'personal_baseline_deviation',
      severity,
      message:
        `Your ${result.label.toLowerCase()} of ${result.latest.value} ${result.unit} is ${direction} your personal ` +
        `baseline of ${result.baseline.median} ${result.unit}. This is unusual for you, not a diagnosis.`,
      meta: {
        source: 'personal-baseline',
        metric: result.metric,
        label: result.label,
        value: result.latest.value,
        unit: result.unit,
        baselineMedian: result.baseline.median,
        usualLow: result.baseline.usualLow,
        usualHigh: result.baseline.usualHigh,
        robustZ: result.latest.robustZ,
        template: result.baseline.sampleCount >= MIN_BASELINE_READINGS ? 'established' : 'sparse',
        readingId: String(reading._id),
        recordedAt: readingTime.toISOString(),
      },
      dedupeKey: `baseline:${result.metric}:${anchor}`,
      emitHealthAlert,
      AlertModel,
    });
    if (alert.created) generated.push(alert.alert);
  }

  return { alerts: generated, analysis };
}

async function processHighRiskPrediction({ userId, batchId, score, category, components, emitHealthAlert }) {
  if (score < 70) return { alert: null, created: false };
  const severity = score >= 85 ? 'critical' : 'warning';
  return createAlertOnce({
    userId,
    type: 'high_ml_risk',
    severity,
    message: `The model-derived overall risk score is ${score}% (${category}). This estimate is not a diagnosis.`,
    meta: { source: 'ml-prediction', batchId, healthRiskScore: score, components },
    dedupeKey: `prediction:${batchId}`,
    emitHealthAlert,
  });
}

async function processReminderAlert({ reminder, scheduledFor, userId, missed = false, emitHealthAlert }) {
  const when = new Date(scheduledFor);
  const time = `${String(when.getHours()).padStart(2, '0')}:${String(when.getMinutes()).padStart(2, '0')}`;
  const status = missed ? 'missed' : 'due';
  const message = missed
    ? `The ${reminder.medicineName} dose scheduled for ${time} was marked missed because no status was recorded within the reminder window.`
    : `Reminder: ${reminder.medicineName} ${reminder.dosage} is scheduled for ${time}.`;

  return createAlertOnce({
    userId: userId || reminder.user,
    type: 'medicine_reminder',
    severity: missed ? 'warning' : 'info',
    message,
    meta: {
      source: 'reminder-scheduler',
      reminderId: String(reminder._id),
      medicineName: reminder.medicineName,
      dosage: reminder.dosage,
      scheduledFor: when,
      status,
    },
    dedupeKey: `reminder:${reminder._id}:${when.toISOString()}:${status}`,
    emitHealthAlert,
  });
}

module.exports = {
  createAlertOnce,
  processVitalsReading,
  processPersonalBaselineDeviations,
  processHighRiskPrediction,
  processReminderAlert,
};
