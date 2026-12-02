/** Patient-scoped prediction execution and history APIs. */

const { randomUUID } = require('crypto');
const Prediction = require('../models/Prediction');
const User = require('../models/User');
const Vitals = require('../models/Vitals');
const mlService = require('../services/mlService');
const { calculateHealthRiskScore, classifyRisk } = require('../services/riskScoring');
const { processHighRiskPrediction } = require('../services/alertEngine');
const { buildPredictionPayload, describeInputSource } = require('../utils/mlFeatures');
const { LIMITS } = require('../config/constants');
const ApiError = require('../utils/ApiError');
const asyncHandler = require('../utils/asyncHandler');

const BATCH_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function toPlainPrediction(prediction) {
  return typeof prediction?.toJSON === 'function' ? prediction.toJSON() : prediction;
}

function serializeBatch(batchId, predictions = []) {
  const ordered = [...predictions].sort((a, b) => a.diseaseKey.localeCompare(b.diseaseKey));
  const score = ordered.find((item) => Number.isFinite(item.healthRiskScore))?.healthRiskScore ?? null;
  const category = score === null ? null : classifyRisk(score);
  return {
    batchId,
    healthRiskScore: score,
    healthRiskCategory: category,
    scoreMethod: score === null ? null : 'maximum of the two ML-service disease probabilities',
    predictions: ordered.map(toPlainPrediction),
    generatedAt: ordered.reduce((latest, item) => {
      const current = item.createdAt ? new Date(item.createdAt) : null;
      return current && (!latest || current > latest) ? current : latest;
    }, null)?.toISOString() || null,
  };
}

const runPrediction = asyncHandler(async function runPrediction(req, res) {
  const userId = req.user.id;
  const user = await User.findById(userId).select('age existingConditions').lean();
  if (!user) throw ApiError.notFound('Patient profile not found.');

  let reading;
  if (req.body.vitalsId) {
    reading = await Vitals.findOne({ _id: req.body.vitalsId, user: userId }).lean();
    if (!reading) throw ApiError.notFound('Vitals reading not found.');
  } else {
    reading = await Vitals.findOne({ user: userId }).sort({ recordedAt: -1, _id: -1 }).lean();
  }
  if (!reading) {
    throw ApiError.unprocessable('Record a vitals reading before requesting a disease-risk estimate.', [
      { field: 'vitals', message: 'No patient-owned reading is available.' },
    ]);
  }

  const featurePayload = buildPredictionPayload({ user, reading });
  // This call is authoritative. An unavailable or rejecting ML service causes
  // an error response; no score, probability or record is fabricated here.
  const mlResult = await mlService.predictAll(featurePayload);
  const score = calculateHealthRiskScore(mlResult.predictions);
  const batchId = randomUUID();
  const inputSnapshot = {
    ...describeInputSource(reading),
    vitalsId: String(reading._id),
    features: featurePayload,
  };
  const documents = mlResult.predictions.map((prediction) => ({
    user: userId,
    disease: prediction.disease,
    diseaseKey: prediction.diseaseKey,
    probability: prediction.probability,
    riskLevel: prediction.riskLevel,
    contributingFactors: prediction.contributingFactors || [],
    featureImportance: prediction.featureImportance || [],
    modelUsed: prediction.modelUsed,
    inputSnapshot,
    healthRiskScore: score.score,
    batchId,
  }));

  let saved;
  try {
    saved = await Prediction.insertMany(documents, { ordered: true });
  } catch (error) {
    await Prediction.deleteMany({ user: userId, batchId }).catch(() => {});
    throw error;
  }

  await User.updateOne(
    { _id: userId },
    { $set: { latestRiskScore: score.score, latestRiskCategory: score.category } },
    { runValidators: true }
  );

  let alertProcessing = { status: 'complete', created: false };
  try {
    const result = await processHighRiskPrediction({
      userId,
      batchId,
      score: score.score,
      category: score.category,
      components: score.components,
      emitHealthAlert: req.app.locals.emitHealthAlert,
    });
    alertProcessing.created = result.created;
  } catch (error) {
    alertProcessing = { status: 'failed', created: false };
    console.error(`[predictions] Alert generation failed for batch ${batchId}: ${error.message}`);
  }

  res.status(201).json({
    ...serializeBatch(batchId, saved),
    components: score.components,
    disclaimer: mlResult.disclaimer,
    alertProcessing,
  });
});

const listPredictions = asyncHandler(async function listPredictions(req, res) {
  const { limit, diseaseKey } = req.validatedQuery;
  const filter = { user: req.user.id };
  if (diseaseKey) filter.diseaseKey = diseaseKey;
  const [predictions, totalCount] = await Promise.all([
    Prediction.find(filter).sort({ createdAt: -1, _id: -1 }).limit(Math.min(limit, LIMITS.alertsMax)).lean(),
    Prediction.countDocuments(filter),
  ]);
  res.json({ predictions, count: predictions.length, totalCount, limit, diseaseKey: diseaseKey || null });
});

const getLatestPrediction = asyncHandler(async function getLatestPrediction(req, res) {
  const latest = await Prediction.findOne({ user: req.user.id }).sort({ createdAt: -1, _id: -1 }).lean();
  if (!latest) return res.json({ hasData: false, batch: null });
  const predictions = await Prediction.find({ user: req.user.id, batchId: latest.batchId }).sort({ diseaseKey: 1 }).lean();
  res.json({ hasData: predictions.length > 0, batch: serializeBatch(latest.batchId, predictions) });
});

const getPredictionBatch = asyncHandler(async function getPredictionBatch(req, res) {
  const { batchId } = req.params;
  if (!BATCH_ID_PATTERN.test(batchId)) {
    throw ApiError.badRequest('Invalid prediction batch identifier.', [
      { field: 'batchId', message: 'A UUID batch identifier is required.' },
    ]);
  }
  const predictions = await Prediction.find({ user: req.user.id, batchId }).sort({ diseaseKey: 1 }).lean();
  if (!predictions.length) throw ApiError.notFound('Prediction batch not found.');
  res.json({ batch: serializeBatch(batchId, predictions) });
});

module.exports = { runPrediction, listPredictions, getLatestPrediction, getPredictionBatch, serializeBatch, BATCH_ID_PATTERN };
