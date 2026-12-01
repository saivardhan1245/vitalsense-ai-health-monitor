/**
 * Report model - an uploaded medical report plus the parameters extracted
 * from it. Values that could not be found in the document are simply absent:
 * a missing laboratory value is never assumed to be normal.
 */

const mongoose = require('mongoose');

const { REPORT_FILE_TYPES, REPORT_PARAMETER_STATUSES } = require('../config/constants');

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
  },
  { _id: false }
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
    extractedParameters: { type: [extractedParameterSchema], default: [] },
    aiSummary: { type: String, trim: true, maxlength: [8000, 'Summary is too long'], default: '' },
    rawTextExtract: { type: String, trim: true, maxlength: [200000, 'Extracted text is too long'], default: '' },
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

reportSchema.index({ user: 1, createdAt: -1 });

module.exports = mongoose.model('Report', reportSchema);
