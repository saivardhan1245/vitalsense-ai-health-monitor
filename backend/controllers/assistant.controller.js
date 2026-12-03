/** Authenticated assistant status and chat endpoints. */
const Vital = require('../models/Vitals');
const LabReport = require('../models/Report');
const Prediction = require('../models/Prediction');
const asyncHandler = require('../utils/asyncHandler');
const { getConfig } = require('../config/env');
const { askAssistant, ASSISTANT_NAME, UNCONFIGURED_REPLY } = require('../services/assistantService');

async function loadRecentHealthContext(userId) {
  const [latestVital, latestReport, latestPrediction] = await Promise.all([
    Vital.findOne({ user: userId }).sort({ recordedAt: -1 }).lean(),
    LabReport.findOne({
      user: userId,
      verificationStatus: 'verified',
      'verifiedResults.0': { $exists: true },
    })
      .sort({ verifiedAt: -1, createdAt: -1 })
      .lean(),
    Prediction.findOne({ user: userId }).sort({ createdAt: -1 }).lean(),
  ]);

  return {
    latestVital: latestVital
      ? {
          recordedAt: latestVital.recordedAt,
          heartRate: latestVital.heartRate,
          systolicBP: latestVital.systolicBP,
          diastolicBP: latestVital.diastolicBP,
          bloodSugar: latestVital.bloodSugar,
          oxygenSaturation: latestVital.oxygenSaturation,
          temperature: latestVital.temperature,
          symptoms: latestVital.symptoms,
        }
      : null,
    latestReport: latestReport
      ? {
          fileName: latestReport.fileName,
          verifiedAt: latestReport.verifiedAt,
          verifiedResults: (latestReport.verifiedResults || []).slice(0, 15).map((r) => ({
            testName: r.testName,
            value: r.value,
            unit: r.unit,
            referenceRange: r.referenceRange,
            calculatedFlag: r.calculatedFlag,
            reportedFlag: r.reportedFlag,
            testDate: r.testDate,
          })),
        }
      : null,
    latestExperimentalPrediction: latestPrediction
      ? {
          disease: latestPrediction.disease,
          riskLevel: latestPrediction.riskLevel,
          disclaimer: 'Experimental ML prediction only; not clinically validated.',
        }
      : null,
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
