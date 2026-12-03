/**
 * Report model - an uploaded medical report plus the parameters extracted
 * from it. Values that could not be found in the document are simply absent:
 * a missing laboratory value is never assumed to be normal.
 */

const mongoose = require('mongoose');

const {
  REPORT_FILE_TYPES,
  REPORT_MIME_TYPES,
  REPORT_PROCESSING_STATUSES,
  REPORT_VERIFICATION_STATUSES,
  REPORT_PARAMETER_STATUSES,
} = require('../config/constants');

const extractedParameterSchema = new mongoose.Schema(
  {
    parameter: { type: String, required: [true, 'Parameter name is required'], trim: true },
    value: { type: String, trim: true, default: '' },
    unit: { type: String, trim: true, default: '' },
    referenceRange: { type: String, trim: true, default: '' },
    status: {
      type: String,
      enum: {
        values: REPORT_PARAMETER_STATUSES,
        message: '{VALUE} is not a valid parameter status',
      },
      default: 'unknown',
    },
    reportedFlag: { type: String, trim: true, default: '' },
    calculatedFlag: {
      type: String,
      enum: REPORT_PARAMETER_STATUSES,
      default: 'unknown',
    },
    confidence: { type: Number, min: 0, max: 1, default: null },
    testDate: { type: Date, default: null },
    pageNumber: { type: Number, min: 1, default: null },
    sourceLocation: { type: String, trim: true, default: '' },
  },
  { _id: false }
);

const verifiedResultSchema = new mongoose.Schema(
  {
    testName: { type: String, required: [true, 'Test name is required'], trim: true, maxlength: 120 },
    value: { type: String, required: [true, 'Result value is required'], trim: true, maxlength: 80 },
    numericValue: { type: Number, default: null },
    unit: { type: String, trim: true, maxlength: 40, default: '' },
    referenceRange: { type: String, trim: true, maxlength: 80, default: '' },
    testDate: { type: Date, default: null },
    reportedFlag: { type: String, trim: true, maxlength: 10, default: '' },
    calculatedFlag: {
      type: String,
      enum: REPORT_PARAMETER_STATUSES,
      default: 'unknown',
    },
    verificationStatus: {
      type: String,
      enum: ['verified'],
      default: 'verified',
    },
  },
  { timestamps: true }
);

const reportSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'A patient is required'],
      index: true,
    },
    fileName: { type: String, required: [true, 'File name is required'], trim: true, maxlength: 255 },
    fileType: {
      type: String,
      required: [true, 'File type is required'],
      enum: { values: REPORT_FILE_TYPES, message: '{VALUE} is not a supported file type' },
      lowercase: true,
      trim: true,
    },
    mimeType: { type: String, enum: REPORT_MIME_TYPES, default: null },
    storageKey: { type: String, trim: true, maxlength: 255, default: '' },
    fileSize: { type: Number, min: 0, max: 50 * 1024 * 1024, default: null },
    sha256: {
      type: String,
      default: '',
      validate: {
        validator: (value) => !value || /^[a-f0-9]{64}$/i.test(value),
        message: 'File checksum must be a SHA-256 digest.',
      },
    },
    processingStatus: {
      type: String,
      enum: { values: REPORT_PROCESSING_STATUSES, message: '{VALUE} is not a valid processing status' },
      default: 'processed',
    },
    verificationStatus: {
      type: String,
      enum: { values: REPORT_VERIFICATION_STATUSES, message: '{VALUE} is not a valid verification status' },
      default: 'unverified',
    },
    verifiedAt: { type: Date, default: null },
    extractedParameters: { type: [extractedParameterSchema], default: [] },
    verifiedResults: { type: [verifiedResultSchema], default: [] },
    summary: { type: String, trim: true, maxlength: [8000, 'Summary is too long'], default: '' },
    aiSummary: { type: String, trim: true, maxlength: [8000, 'Summary is too long'], default: '' },
    rawTextExtract: { type: String, trim: true, maxlength: [200000, 'Extracted text is too long'], default: '' },
  },
  {
    timestamps: true,
    toJSON: {
      transform: (_doc, ret) => {
        delete ret.__v;
        delete ret.storageKey;
        delete ret.sha256;
        return ret;
      },
    },
  }
);

reportSchema.index({ user: 1, createdAt: -1 });

module.exports = mongoose.model('Report', reportSchema);
