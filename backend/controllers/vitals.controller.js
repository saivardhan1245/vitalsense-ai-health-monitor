/**
 * Vitals controller.
 *
 * Every query is scoped to the authenticated patient (`req.user.id`), so one
 * patient can never read or write another patient's readings. The request body
 * arrives validated and sanitized from middleware/validateRequest.js.
 */

const Vitals = require('../models/Vitals');
const { LIMITS, SYMPTOM_KEYS } = require('../config/constants');
const { evaluateVitals } = require('../utils/vitalRanges');
const { analyzeTrends } = require('../utils/trendAnalysis');
const { processVitalsReading, processPersonalBaselineDeviations } = require('../services/alertEngine');
const { analyzePersonalBaselines, BASELINE_METRICS, MIN_BASELINE_READINGS } = require('../utils/personalBaseline');
const { categorizeBmi } = require('../utils/bmi');
const { toCsv, attachmentHeader } = require('../utils/csv');
const ApiError = require('../utils/ApiError');
const asyncHandler = require('../utils/asyncHandler');

const TREND_METRICS = ['systolic', 'diastolic', 'glucose', 'heartRate', 'spo2', 'temperature', 'weight', 'bmi'];

const CSV_FIELDS = [
  { label: 'recordedAt', value: (row) => (row.recordedAt ? new Date(row.recordedAt).toISOString() : '') },
  { label: 'systolic', value: 'systolic' },
  { label: 'diastolic', value: 'diastolic' },
  { label: 'glucose', value: 'glucose' },
  { label: 'heartRate', value: 'heartRate' },
  { label: 'spo2', value: 'spo2' },
  { label: 'temperatureF', value: 'temperature' },
  { label: 'heightCm', value: 'height' },
  { label: 'weightKg', value: 'weight' },
  { label: 'bmi', value: 'bmi' },
  { label: 'symptoms', value: (row) => (Array.isArray(row.symptoms) ? row.symptoms.join('|') : '') },
];

/** Attach derived information (BMI category, out-of-range findings). */
function decorateReading(reading) {
  if (!reading) return null;
  const evaluation = evaluateVitals(reading);
  return {
    ...reading,
    bmiCategory: reading.bmi ? categorizeBmi(reading.bmi) : 'Unknown',
    abnormalities: evaluation.findings,
    worstSeverity: evaluation.worstSeverity,
  };
}

const createReading = asyncHandler(async function createReading(req, res) {
  const input = req.body;

  const reading = await Vitals.create({ ...input, user: req.user.id });
  const evaluation = evaluateVitals(reading);
  let alertProcessing = { status: 'complete', created: 0, trendSignals: [], baselineAlerts: 0 };
  try {
    const result = await processVitalsReading({
      userId: req.user.id,
      reading,
      emitHealthAlert: req.app.locals.emitHealthAlert,
    });
    alertProcessing.created = result.alerts.length;
    alertProcessing.trendSignals = result.trendSignals;
  } catch (error) {
    // Keep the successfully stored reading and report alert-engine status
    // honestly; a failed notification write must not make the client retry it.
    alertProcessing = { status: 'failed', created: 0, trendSignals: [], baselineAlerts: 0 };
    console.error(`[vitals] Alert processing failed for reading ${String(reading._id)}: ${error.message}`);
  }

  // Personal baseline deviations are evaluated separately so a failure in one
  // alert path cannot suppress the other, and so the client is told which
  // pathway raised what.
  let baselineProcessing = { status: 'complete', created: 0, unusualMetrics: [] };
  try {
    const baselineResult = await processPersonalBaselineDeviations({
      userId: req.user.id,
      reading,
      emitHealthAlert: req.app.locals.emitHealthAlert,
    });
    baselineProcessing.created = baselineResult.alerts.length;
    baselineProcessing.unusualMetrics = baselineResult.analysis.summary.unusualMetrics;
  } catch (error) {
    baselineProcessing = { status: 'failed', created: 0, unusualMetrics: [] };
    console.error(`[vitals] Personal baseline analysis failed for reading ${String(reading._id)}: ${error.message}`);
  }
  alertProcessing.baselineAlerts = baselineProcessing.created;

  res.status(201).json({
    reading: decorateReading(reading),
    abnormalities: evaluation.findings,
    hasAbnormalValues: evaluation.hasAbnormal,
    worstSeverity: evaluation.worstSeverity,
    alertProcessing,
    baselineProcessing,
    note: 'Thresholds and trend signals are application-defined decision-support references, not diagnostic criteria. ' +
      'Personal baseline deviations describe what is usual for you and are not a diagnosis.',
  });
});

const listReadings = asyncHandler(async function listReadings(req, res) {
  const { limit, days } = req.validatedQuery;

  const filter = { user: req.user.id };
  if (days) {
    filter.recordedAt = { $gte: new Date(Date.now() - days * 24 * 60 * 60 * 1000) };
  }

  // Fetch newest first, then reverse so the client receives chronological order.
  const readings = await Vitals.find(filter).sort({ recordedAt: -1, _id: -1 }).limit(limit).lean();
  readings.reverse();

  res.json({
    readings: readings.map(decorateReading),
    count: readings.length,
    limit,
    days: days || null,
    order: 'chronological',
  });
});

const getLatestReading = asyncHandler(async function getLatestReading(req, res) {
  const reading = await Vitals.findOne({ user: req.user.id }).sort({ recordedAt: -1, _id: -1 }).lean();

  res.json({
    reading: decorateReading(reading),
    abnormalities: reading ? evaluateVitals(reading).findings : [],
    hasData: Boolean(reading),
  });
});

const getTrends = asyncHandler(async function getTrends(req, res) {
  const { days, metric } = req.validatedQuery;

  const from = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  const readings = await Vitals.find({ user: req.user.id, recordedAt: { $gte: from } })
    .sort({ recordedAt: -1, _id: -1 })
    .limit(LIMITS.vitalsMax)
    .lean();
  readings.reverse();

  const metrics = metric ? TREND_METRICS.filter((name) => name === metric) : TREND_METRICS;

  const points = readings.map((reading) => {
    const point = { recordedAt: reading.recordedAt };
    metrics.forEach((name) => {
      point[name] = typeof reading[name] === 'number' ? reading[name] : null;
    });
    return point;
  });

  const statistics = {};
  const missing = [];

  metrics.forEach((name) => {
    const values = readings
      .map((reading) => reading[name])
      .filter((value) => typeof value === 'number' && Number.isFinite(value));

    if (values.length === 0) {
      missing.push(name);
      statistics[name] = null;
      return;
    }

    statistics[name] = {
      dataPoints: values.length,
      min: Math.min(...values),
      max: Math.max(...values),
      average: Math.round((values.reduce((total, value) => total + value, 0) / values.length) * 10) / 10,
      first: values[0],
      latest: values[values.length - 1],
      change: Math.round((values[values.length - 1] - values[0]) * 10) / 10,
    };
  });

  const trendSignals = analyzeTrends(readings, { fields: metrics });

  res.json({
    range: { days, from: from.toISOString(), to: new Date().toISOString() },
    metrics,
    points,
    statistics,
    trendSignals,
    worseningTrends: trendSignals.filter((trend) => trend.worsening),
    trendMethod: 'least-squares slope over elapsed days; a signal requires increasing distance outside an application reference range',
    missingMetrics: missing,
    readingCount: readings.length,
    symptomOptions: SYMPTOM_KEYS,
  });
});

const getPersonalBaseline = asyncHandler(async function getPersonalBaseline(req, res) {
  const { days } = req.validatedQuery || {};
  const filter = { user: req.user.id };
  if (days) {
    filter.recordedAt = { $gte: new Date(Date.now() - days * 24 * 60 * 60 * 1000) };
  }

  const readings = await Vitals.find(filter)
    .sort({ recordedAt: -1, _id: -1 })
    .limit(LIMITS.vitalsMax)
    .lean();
  readings.reverse();

  const analysis = analyzePersonalBaselines(readings);

  res.json({
    ...analysis,
    range: days ? { days, from: new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString() } : null,
    supportedMetrics: BASELINE_METRICS,
    minimumReadings: MIN_BASELINE_READINGS,
    readingCount: readings.length,
  });
});

const exportCsv = asyncHandler(async function exportCsv(req, res) {
  const readings = await Vitals.find({ user: req.user.id })
    .sort({ recordedAt: 1, _id: 1 })
    .limit(LIMITS.vitalsMax * 2)
    .lean();

  if (readings.length === 0) {
    throw ApiError.notFound('No vitals readings to export yet.', [
      { field: 'vitals', message: 'Record at least one reading before exporting.' },
    ]);
  }

  const csv = toCsv(readings, CSV_FIELDS);
  const filename = `vitalsense-vitals-${new Date().toISOString().slice(0, 10)}.csv`;

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', attachmentHeader(filename));
  res.setHeader('Cache-Control', 'no-store');

  res.send(csv);
});

module.exports = {
  createReading,
  listReadings,
  getLatestReading,
  getTrends,
  getPersonalBaseline,
  exportCsv,
  decorateReading,
  TREND_METRICS,
};
