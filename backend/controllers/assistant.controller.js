/** Authenticated assistant status and chat endpoints. */
const Vital = require('../models/Vitals');
const Prediction = require('../models/Prediction');
const asyncHandler = require('../utils/asyncHandler');
const { getConfig } = require('../config/env');
const { askAssistant, ASSISTANT_NAME, UNCONFIGURED_REPLY } = require('../services/assistantService');
const { analyzePersonalBaselines } = require('../utils/personalBaseline');

/** How many readings are considered when summarising the personal baseline. */
const BASELINE_CONTEXT_READINGS = 120;

/**
 * Reduce the existing `analyzePersonalBaselines` output to a compact summary
 * for the assistant. This does not compute anything new: it copies the values
 * the baseline module already produced and never fills in a missing one.
 *
 * Only metrics with an established baseline are listed. A metric without
 * enough history is reported as insufficient data rather than given an
 * invented range.
 */
function summariseBaselineForAssistant(analysis) {
  if (!analysis || !Array.isArray(analysis.metrics)) return null;

  const metrics = analysis.metrics;
  const established = metrics.filter((metric) => metric.baseline && metric.latest);

  return {
    kind: 'application-tuned personal baseline',
    disclaimer:
      'A personal baseline is computed from this patient\'s own recorded readings. It is application-tuned ' +
      'monitoring, not a clinical reference range and not a diagnosis.',
    metrics: established.map((metric) => ({
      metric: metric.metric,
      label: metric.label,
      unit: metric.unit,
      usualLow: metric.baseline.usualLow,
      usualHigh: metric.baseline.usualHigh,
      latest: metric.latest.value,
      status: metric.status,
      recentTrend: metric.recentTrend ? metric.recentTrend.direction : 'unknown',
      sampleCount: metric.baseline.sampleCount,
    })),
    insufficientData: metrics
      .filter((metric) => !metric.baseline)
      .map((metric) => ({
        metric: metric.metric,
        label: metric.label,
        status: metric.status,
        reason:
          metric.status === 'no_reading'
            ? 'no readings recorded'
            : `insufficient data (needs ${metric.requiredDataPoints} readings)`,
        dataPoints: metric.dataPoints,
      })),
  };
}

async function loadRecentHealthContext(userId) {
  const [latestVital, latestPrediction, baselineReadings] = await Promise.all([
    Vital.findOne({ user: userId }).sort({ recordedAt: -1 }).lean(),
    Prediction.findOne({ user: userId }).sort({ createdAt: -1 }).lean(),
    // Same owner-scoped history the alerts engine and the PDF use.
    Vital.find({ user: userId }).sort({ recordedAt: -1, _id: -1 }).limit(BASELINE_CONTEXT_READINGS).lean(),
  ]);

  const baselineHistory = Array.isArray(baselineReadings) ? baselineReadings.slice().reverse() : [];
  const baseline = baselineHistory.length
    ? summariseBaselineForAssistant(analyzePersonalBaselines(baselineHistory))
    : null;

  return {
    // Field names must match backend/models/Vitals.js exactly (`systolic`,
    // `glucose`, `spo2`), otherwise the values are undefined and silently drop
    // out of the JSON sent to the model.
    latestVital: latestVital
      ? {
          recordedAt: latestVital.recordedAt,
          heartRate: latestVital.heartRate,
          systolic: latestVital.systolic,
          diastolic: latestVital.diastolic,
          glucose: latestVital.glucose,
          spo2: latestVital.spo2,
          temperature: latestVital.temperature,
          symptoms: latestVital.symptoms,
        }
      : null,
    latestExperimentalPrediction: latestPrediction
      ? {
          disease: latestPrediction.disease,
          riskLevel: latestPrediction.riskLevel,
          disclaimer: 'Experimental ML prediction only; not clinically validated.',
        }
      : null,
    personalBaseline: baseline,
  };
}

const assistantStatus = asyncHandler(async function assistantStatus(_req, res) {
  const configured = Boolean(getConfig().groqApiKey);
  res.json({
    available: configured,
    assistantName: ASSISTANT_NAME,
    message: configured ? 'The assistant is configured.' : UNCONFIGURED_REPLY,
  });
});

const chat = asyncHandler(async function chat(req, res) {
  const healthContext = req.body.includeHealthContext
    ? await loadRecentHealthContext(req.user._id)
    : null;

  const result = await askAssistant({
    message: req.body.message,
    history: req.body.history,
    healthContext,
  });

  res.json(result);
});

module.exports = { loadRecentHealthContext, assistantStatus, chat };
