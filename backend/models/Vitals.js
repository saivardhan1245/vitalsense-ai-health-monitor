/**
 * Vitals model - one patient reading.
 *
 * Every measurement is optional (a reading may only contain weight, for
 * example) but the controller requires at least one measurement so that an
 * empty document can never be stored. BMI is derived automatically from
 * height + weight whenever both are present.
 */

const mongoose = require('mongoose');

const { SYMPTOM_KEYS } = require('../config/constants');
const { calculateBmi } = require('../utils/bmi');

const MEASUREMENT_FIELDS = [
  'systolic',
  'diastolic',
  'glucose',
  'heartRate',
  'spo2',
  'temperature',
  'height',
  'weight',
];

const vitalsSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'A patient is required'],
      index: true,
    },
    systolic: { type: Number, min: [50, 'Systolic is too low'], max: [260, 'Systolic is too high'] },
    diastolic: { type: Number, min: [30, 'Diastolic is too low'], max: [180, 'Diastolic is too high'] },
    glucose: { type: Number, min: [20, 'Glucose is too low'], max: [700, 'Glucose is too high'] },
    heartRate: { type: Number, min: [25, 'Heart rate is too low'], max: [250, 'Heart rate is too high'] },
    spo2: { type: Number, min: [50, 'SpO2 is too low'], max: [100, 'SpO2 cannot exceed 100'] },
    temperature: { type: Number, min: [90, 'Temperature is too low'], max: [110, 'Temperature is too high'] },
    height: { type: Number, min: [50, 'Height is too low'], max: [250, 'Height is too high'] },
    weight: { type: Number, min: [10, 'Weight is too low'], max: [300, 'Weight is too high'] },
    bmi: { type: Number, min: [5, 'BMI is too low'], max: [100, 'BMI is too high'] },
    symptoms: {
      type: [String],
      enum: {
        values: SYMPTOM_KEYS,
        message: '{VALUE} is not a recognised symptom',
      },
      default: [],
    },
    recordedAt: { type: Date, default: Date.now, index: true },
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

vitalsSchema.index({ user: 1, recordedAt: -1 });
vitalsSchema.index({ user: 1, createdAt: -1 });

/** Derive BMI automatically whenever height and weight are both present. */
vitalsSchema.pre('validate', function deriveBmi(next) {
  if (this.height && this.weight) {
    const bmi = calculateBmi(this.height, this.weight);
    if (bmi !== null) this.bmi = bmi;
  }
  next();
});

/** True when the reading carries at least one measurement. */
vitalsSchema.methods.hasMeasurements = function hasMeasurements() {
  return MEASUREMENT_FIELDS.some((field) => typeof this[field] === 'number' && Number.isFinite(this[field]));
};

vitalsSchema.statics.MEASUREMENT_FIELDS = MEASUREMENT_FIELDS;

module.exports = mongoose.model('Vitals', vitalsSchema);
