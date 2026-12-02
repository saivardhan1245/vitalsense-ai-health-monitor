/**
 * Reminder model - a medicine schedule plus its dose history.
 *
 * `history` entries are created by the per-minute cron job (one entry per
 * scheduled slot) and updated when the patient marks the dose as taken or
 * missed. Times are stored as "HH:MM" strings interpreted in the server
 * timezone (documented in the README).
 */

const mongoose = require('mongoose');

const { REMINDER_FREQUENCIES, REMINDER_STATUSES } = require('../config/constants');

const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
const FREQUENCY_TIME_COUNTS = Object.freeze({
  once_daily: 1,
  twice_daily: 2,
  three_times_daily: 3,
  as_needed: 0,
});

const historySchema = new mongoose.Schema(
  {
    scheduledFor: { type: Date, required: [true, 'A scheduled time is required'] },
    status: {
      type: String,
      enum: {
        values: REMINDER_STATUSES,
        message: '{VALUE} is not a valid reminder status',
      },
      default: 'pending',
    },
    markedAt: { type: Date, default: null },
  },
  { _id: false }
);

const reminderSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'A patient is required'],
      index: true,
    },
    medicineName: {
      type: String,
      required: [true, 'Medicine name is required'],
      trim: true,
      minlength: [1, 'Medicine name cannot be empty'],
      maxlength: [120, 'Medicine name is too long'],
    },
    dosage: {
      type: String,
      required: [true, 'Dosage is required'],
      trim: true,
      minlength: [1, 'Dosage cannot be empty'],
      maxlength: [60, 'Dosage is too long'],
    },
    frequency: {
      type: String,
      required: [true, 'Frequency is required'],
      enum: { values: REMINDER_FREQUENCIES, message: '{VALUE} is not a supported frequency' },
      trim: true,
    },
    reminderTimes: {
      type: [String],
      required: [true, 'At least one reminder time is required'],
      validate: {
        validator: function validateReminderTimes(times) {
          if (!Array.isArray(times) || times.length > 6 || !times.every((time) => TIME_PATTERN.test(time))) return false;
          const expected = FREQUENCY_TIME_COUNTS[this.frequency];
          return Number.isInteger(expected) && times.length === expected;
        },
        message: 'Reminder times must match the frequency (HH:MM, 24-hour format); as-needed reminders have no fixed times.',
      },
      default: [],
    },
    startDate: { type: Date, required: [true, 'A start date is required'] },
    endDate: {
      type: Date,
      default: null,
      validate: {
        validator: function endDateIsNotBeforeStart(value) {
          return !value || !this.startDate || value >= this.startDate;
        },
        message: 'End date must be on or after the start date.',
      },
    },
    active: { type: Boolean, default: true },
    history: { type: [historySchema], default: [] },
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

reminderSchema.index({ user: 1, active: 1 });
reminderSchema.index({ user: 1, 'history.scheduledFor': -1 });

/** Most recent history entry (used for "last dose" display). */
reminderSchema.methods.lastDose = function lastDose() {
  if (!this.history || this.history.length === 0) return null;
  return this.history.reduce((latest, entry) =>
    !latest || entry.scheduledFor > latest.scheduledFor ? entry : latest
  , null);
};

reminderSchema.statics.TIME_PATTERN = TIME_PATTERN;
reminderSchema.statics.FREQUENCY_TIME_COUNTS = FREQUENCY_TIME_COUNTS;

module.exports = mongoose.model('Reminder', reminderSchema);
