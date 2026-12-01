/**
 * User (patient) model.
 *
 * Only patients exist in this application - there is no doctor/staff role.
 * Password hashes are never selected by default and are stripped from every
 * serialised representation (see `toSafeObject` and the toJSON transform).
 */

const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const { BLOOD_GROUPS, GENDERS, RISK_LEVELS, RELATIONSHIPS } = require('../config/constants');
const { getConfig } = require('../config/env');

const medicationSchema = new mongoose.Schema(
  {
    name: {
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
  },
  { _id: false }
);

const emergencyContactSchema = new mongoose.Schema(
  {
    name: { type: String, trim: true, maxlength: [120, 'Name is too long'], default: '' },
    phone: { type: String, trim: true, maxlength: [30, 'Phone number is too long'], default: '' },
    relation: { type: String, trim: true, maxlength: [40, 'Relation is too long'], default: '' },
  },
  { _id: false }
);

const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, 'Name is required'],
      trim: true,
      minlength: [2, 'Name must be at least 2 characters'],
      maxlength: [80, 'Name must be at most 80 characters'],
    },
    email: {
      type: String,
      required: [true, 'Email is required'],
      unique: true,
      lowercase: true,
      trim: true,
      maxlength: [160, 'Email is too long'],
      match: [/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/, 'Please provide a valid email address'],
    },
    password: {
      type: String,
      required: [true, 'Password is required'],
      minlength: [8, 'Password must be at least 8 characters'],
      maxlength: [128, 'Password is too long'],
      select: false,
    },
    age: {
      type: Number,
      min: [1, 'Age must be at least 1'],
      max: [120, 'Age must be at most 120'],
      default: null,
    },
    gender: { type: String, enum: GENDERS, default: null },
    bloodGroup: { type: String, enum: BLOOD_GROUPS, default: null },
    phone: {
      type: String,
      trim: true,
      maxlength: [30, 'Phone number is too long'],
      match: [/^[0-9+\-\s()]{6,30}$/, 'Please provide a valid phone number'],
      default: null,
    },
    emergencyContact: {
      type: emergencyContactSchema,
      default: () => ({}),
    },
    allergies: {
      type: [String],
      trim: true,
      maxlength: [40, 'Allergies list is too long'],
      default: [],
    },
    existingConditions: {
      type: [String],
      trim: true,
      maxlength: [40, 'Existing conditions list is too long'],
      default: [],
    },
    medicalHistory: { type: String, trim: true, maxlength: [5000, 'Medical history is too long'], default: '' },
    currentMedications: {
      type: [medicationSchema],
      default: [],
      validate: {
        validator: (list) => list.length <= 40,
        message: 'At most 40 medicines can be stored',
      },
    },
    latestRiskScore: { type: Number, min: 0, max: 100, default: null },
    latestRiskCategory: { type: String, enum: RISK_LEVELS, default: null },
    /** True for the account created by `npm run seed` (labels demo data in the UI). */
    isDemo: { type: Boolean, default: false },
  },
  {
    timestamps: true,
    toJSON: {
      transform: (_doc, ret) => {
        delete ret.password;
        delete ret.__v;
        return ret;
      },
    },
    toObject: {
      transform: (_doc, ret) => {
        delete ret.password;
        delete ret.__v;
        return ret;
      },
    },
  }
);

userSchema.virtual('emergencyContactSummary').get(function () {
  const contact = this.emergencyContact || {};
  if (!contact.name && !contact.phone) return '';
  return [contact.name, contact.relation, contact.phone].filter(Boolean).join(' - ');
});

/** Hash the password whenever it changes. */
userSchema.pre('save', async function hashPassword(next) {
  if (!this.isModified('password')) return next();

  try {
    const rounds = getConfig().bcryptRounds;
    const salt = await bcrypt.genSalt(rounds);
    this.password = await bcrypt.hash(this.password, salt);
    return next();
  } catch (error) {
    return next(error);
  }
});

/** Compare a plaintext candidate against the stored bcrypt hash. */
userSchema.methods.comparePassword = async function comparePassword(candidate) {
  if (typeof candidate !== 'string' || candidate.length === 0 || !this.password) {
    return false;
  }
  return bcrypt.compare(candidate, this.password);
};

/** Plain object that never contains the password hash or internal fields. */
userSchema.methods.toSafeObject = function toSafeObject() {
  const safe = this.toObject();
  delete safe.password;
  delete safe.__v;
  return safe;
};

userSchema.statics.RELATIONSHIPS = RELATIONSHIPS;

module.exports = mongoose.model('User', userSchema);
module.exports.schemas = { medicationSchema, emergencyContactSchema };
