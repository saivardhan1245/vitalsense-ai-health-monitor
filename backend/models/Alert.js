/**
 * Alert model - a notification raised for one patient.
 *
 * Alerts are produced by the alert engine (abnormal vitals, worsening trends,
 * high ML risk, abnormal report parameters) and by the medicine reminder cron
 * job. They are pushed live to the patient's Socket.IO room as `health_alert`.
 *
 * Alerts are decision-support notifications: they never state or imply a
 * diagnosis.
 */

const mongoose = require('mongoose');

const { ALERT_SEVERITIES, ALERT_TYPES } = require('../config/constants');

const alertSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'A patient is required'],
      index: true,
    },
    type: {
      type: String,
      required: [true, 'Alert type is required'],
      enum: { values: ALERT_TYPES, message: '{VALUE} is not a supported alert type' },
      trim: true,
    },
    severity: {
      type: String,
      required: [true, 'Alert severity is required'],
      enum: { values: ALERT_SEVERITIES, message: '{VALUE} is not a supported severity' },
      trim: true,
    },
    message: {
      type: String,
      required: [true, 'Alert message is required'],
      trim: true,
      minlength: [3, 'Alert message is too short'],
      maxlength: [500, 'Alert message is too long'],
    },
    read: { type: Boolean, default: false, index: true },
    meta: { type: mongoose.Schema.Types.Mixed, default: {} },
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

alertSchema.index({ user: 1, createdAt: -1 });
alertSchema.index({ user: 1, read: 1, createdAt: -1 });
alertSchema.index(
  { user: 1, 'meta.dedupeKey': 1 },
  { unique: true, partialFilterExpression: { 'meta.dedupeKey': { $type: 'string' } } }
);

module.exports = mongoose.model('Alert', alertSchema);
