/** Authenticated, optional AI-assisted educational chat. */

const User = require('../models/User');
const Vitals = require('../models/Vitals');
const Prediction = require('../models/Prediction');
const { getConfig } = require('../config/env');
const { askAssistant, ASSISTANT_NAME, UNCONFIGURED_REPLY } = require('../services/assistantService');
const asyncHandler = require('../utils/asyncHandler');

const CONTEXT_FIELDS = ['systolic', 'diastolic', 'glucose', 'heartRate', 'spo2', 'temperature', 'bmi', 'weight', 'symptoms'];

async function loadRecentHealthContext(userId) {
  const [user, reading, latestPrediction] = await Promise.all([
    User.findById(userId).select('isDemo').lean(),
    Vitals.findOne({ user: userId }).sort({ recordedAt: -1, _id: -1 }).lean(),
    Prediction.findOne({ user: userId }).sort({ createdAt: -1, _id: -1 }).lean(),
  ]);

  const context = {
    dataNotice: user?.isDemo ? 'This account is marked as demo data; its values are synthetic and not clinically validated.' : undefined,
    latestVitals: null,
    latestModelRisk: null,
  };

  if (reading) {
    const values = {};
    for (const field of CONTEXT_FIELDS) {
      if (field === 'symptoms') values.symptoms = Array.isArray(reading.symptoms) ? reading.symptoms : [];
      else if (typeof reading[field] === 'number' && Number.isFinite(reading[field])) values[field] = reading[field];
    }
    context.latestVitals = { recordedAt: reading.recordedAt, values };
  }

  if (latestPrediction && !String(latestPrediction.modelUsed || '').startsWith('demo-seed')) {
    const predictions = await Prediction.find({ user: userId, batchId: latestPrediction.batchId })
      .select('diseaseKey probability riskLevel healthRiskScore')
      .lean();
    context.latestModelRisk = {
      healthRiskScore: latestPrediction.healthRiskScore,
      predictions: predictions.map(({ diseaseKey, probability, riskLevel }) => ({ diseaseKey, probability, riskLevel })),
    };
  }

  return context;
}

const assistantStatus = asyncHandler(async function assistantStatus(_req, res) {
  const configured = Boolean(getConfig().geminiApiKey);
  res.json({
    assistantName: ASSISTANT_NAME,
    available: configured,
    message: configured ? 'The assistant is configured.' : UNCONFIGURED_REPLY,
  });
});

const chat = asyncHandler(async function chat(req, res) {
  const healthContext = req.body.includeHealthContext
    ? await loadRecentHealthContext(req.user.id)
    : null;
  const result = await askAssistant({ message: req.body.message, healthContext });
  res.json({ ...result, healthContextIncluded: Boolean(healthContext) });
});

module.exports = { loadRecentHealthContext, assistantStatus, chat };
