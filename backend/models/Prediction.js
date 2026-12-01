/**
 * Prediction model - output of one disease model run.
 *
 * A single "run prediction" action stores one document per disease, both
 * sharing the same `batchId` so the UI can group them.
 *
 * `probability` is a percentage (0-100) produced by the ML service's
 * `predict_proba()`; the backend never invents or adjusts this number.
 */

const mongoose = require('mongoose');

const { RISK_LEVELS } = require('../config/constants');

const DISEASE_KEYS = ['diabetes', 'heart_disease'];

const contributingFactorSchema = new mongoose.Schema(
  {
    factor: { type: String, required: true, trim: true },
    field: { type: String, trim: true, default: '' },
    value: { type: String, trim: true, default: '' },
    severity: { type: String, trim: true, default: 'low' },
    detail: { type: String, required: true, trim: true },
  },
  { _id: false }
);

const featureImportanceSchema = new mongoose.Schema(
  {
    rank: { type: Number, min: 1 },
    feature: { type: String, required: true, trim: true },
    label: { type: String, trim: true, default: '' },
    importance: { type: Number, required: true, min: 0 },
  },
  { _id: false }
);

const predictionSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'A patient is required'],
      index: true,
    },
    disease: { type: String, required: [true, 'Disease label is required'], trim: true },
    diseaseKey: {
      type: String,
      required: [true, 'Disease key is required'],
      enum: { values: DISEASE_KEYS, message: '{VALUE} is not a supported disease' },
      lowercase: true,
      trim: true,
    },
    probability: {
      type: Number,
      required: [true, 'Probability is required'],
      min: [0, 'Probability cannot be negative'],
      max: [100, 'Probability cannot exceed 100'],
    },
    riskLevel: {
      type: String,
      required: [true, 'Risk level is required'],
      enum: { values: RISK_LEVELS, message: '{VALUE} is not a valid risk level' },
      trim: true,
    },
    contributingFactors: { type: [contributingFactorSchema], default: [] },
    featureImportance: { type: [featureImportanceSchema], default: [] },
    modelUsed: { type: String, required: [true, 'Model name is required'], trim: true },
    inputSnapshot: { type: mongoose.Schema.Types.Mixed, default: {} },
    healthRiskScore: { type: Number, min: 0, max: 100, default: null },
    batchId: { type: String, required: [true, 'A batch id is required'], trim: true, index: true },
  },
  {
    timestamps: true,
    toJSON: {
      transform: (_doc, ret) => {
        delete ret.__v;
        return ret;
      },
    },
  }
);

predictionSchema.index({ user: 1, createdAt: -1 });
predictionSchema.index({ user: 1, diseaseKey: 1, createdAt: -1 });

module.exports = mongoose.model('Prediction', predictionSchema);
