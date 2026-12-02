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

async function processAbnormalReport({ userId, report, emitHealthAlert }) {
  const generated = [];
  const parameters = report.extractedParameters || [];
  for (const parameter of parameters) {
    if (!['high', 'low'].includes(parameter.status)) continue;
    const result = await createAlertOnce({
      userId,
      type: 'abnormal_report',
      severity: 'warning',
      message: `${parameter.parameter} was flagged ${parameter.status} in the uploaded report${parameter.referenceRange ? ` (reference ${parameter.referenceRange})` : ''}. Discuss it with a clinician.`,
      meta: {
        source: 'report',
        reportId: String(report._id),
        parameter: parameter.parameter,
        value: parameter.value,
        unit: parameter.unit,
        referenceRange: parameter.referenceRange,
        status: parameter.status,
      },
      dedupeKey: `report:${report._id}:${parameter.parameter.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
      emitHealthAlert,
    });
    if (result.created) generated.push(result.alert);
  }
  return generated;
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
  processHighRiskPrediction,
  processAbnormalReport,
  processReminderAlert,
};
