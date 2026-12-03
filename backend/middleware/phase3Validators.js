/**
 * Phase 3 route validators. Each validator returns a whitelist-only object so
 * callers cannot mass-assign owners, risk scores, storage paths or statuses.
 */

const {
  LIMITS,
  REMINDER_FREQUENCIES,
  REPORT_PROCESSING_STATUSES,
} = require('../config/constants');
const ApiError = require('../utils/ApiError');
const { isValidObjectId } = require('../utils/objectId');
const {
  FieldErrors,
  readString,
  readEnum,
  readBoolean,
  readDate,
  readTimeList,
  readQueryInt,
} = require('./validate');

const FREQUENCY_TIME_COUNTS = Object.freeze({
  once_daily: 1,
  twice_daily: 2,
  three_times_daily: 3,
  as_needed: 0,
});

function normalizeLocalDate(value) {
  const date = new Date(value);
  date.setHours(0, 0, 0, 0);
  return date;
}

function readReminderTimes(value, frequency, errors, { required = true } = {}) {
  if (frequency === 'as_needed') {
    if (value !== undefined && value !== null && !(Array.isArray(value) && value.length === 0)) {
      errors.add('reminderTimes', 'As-needed reminders do not use fixed reminder times.');
    }
    return [];
  }

  const times = readTimeList(value, { field: 'reminderTimes', errors, required, maxItems: 6 });
  if (times && frequency && FREQUENCY_TIME_COUNTS[frequency] !== times.length) {
    errors.add('reminderTimes', `${frequency} requires exactly ${FREQUENCY_TIME_COUNTS[frequency]} distinct time(s).`);
  }
  return times;
}

function validatePredictionRun(body) {
  const errors = new FieldErrors();
  const payload = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
  const result = {};

  if (payload.vitalsId !== undefined) {
    const vitalsId = readString(payload.vitalsId, { field: 'vitalsId', errors, required: true, min: 24, max: 24 });
    if (vitalsId && !isValidObjectId(vitalsId)) errors.add('vitalsId', 'vitalsId must be a valid identifier.');
    if (vitalsId) result.vitalsId = vitalsId;
  }

  errors.throwIfAny('Prediction request failed validation.');
  return result;
}

function validatePredictionQuery(query = {}) {
  const errors = new FieldErrors();
  const limit = readQueryInt(query.limit, {
    field: 'limit',
    fallback: LIMITS.predictionsDefault,
    min: 1,
    max: LIMITS.alertsMax,
  });
  const diseaseKey = query.diseaseKey
    ? readEnum(query.diseaseKey, { field: 'diseaseKey', allowed: ['diabetes', 'heart_disease'], errors })
    : null;
  errors.throwIfAny('Invalid prediction query parameters.');
  return { limit, diseaseKey };
}

function validateReminderCreate(body) {
  const errors = new FieldErrors();
  const payload = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
  const medicineName = readString(payload.medicineName, { field: 'medicineName', errors, required: true, min: 1, max: 120 });
  const dosage = readString(payload.dosage, { field: 'dosage', errors, required: true, min: 1, max: 60 });
  const frequency = readEnum(payload.frequency, {
    field: 'frequency',
    allowed: REMINDER_FREQUENCIES,
    errors,
    required: true,
    caseInsensitive: true,
  });
  const reminderTimes = readReminderTimes(payload.reminderTimes, frequency, errors, { required: frequency !== 'as_needed' });
  const startDateRaw = readDate(payload.startDate, { field: 'startDate', errors, required: true });
  const endDateRaw = payload.endDate === null || payload.endDate === undefined
    ? null
    : readDate(payload.endDate, { field: 'endDate', errors });
  const startDate = startDateRaw ? normalizeLocalDate(startDateRaw) : null;
  const endDate = endDateRaw ? normalizeLocalDate(endDateRaw) : null;
  if (startDate && endDate && endDate < startDate) errors.add('endDate', 'End date must be on or after the start date.');

  errors.throwIfAny('Reminder failed validation.');
  return { medicineName, dosage, frequency, reminderTimes, startDate, endDate, active: true };
}

function validateReminderUpdate(body) {
  const errors = new FieldErrors();
  const payload = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
  if (Object.keys(payload).length === 0) {
    throw ApiError.badRequest('Provide at least one field to update.', [
      { field: 'body', message: 'The request body was empty.' },
    ]);
  }

  const patch = {};
  if (payload.medicineName !== undefined) {
    patch.medicineName = readString(payload.medicineName, { field: 'medicineName', errors, required: true, min: 1, max: 120 });
  }
  if (payload.dosage !== undefined) {
    patch.dosage = readString(payload.dosage, { field: 'dosage', errors, required: true, min: 1, max: 60 });
  }

  let frequency = null;
  if (payload.frequency !== undefined) {
    frequency = readEnum(payload.frequency, {
      field: 'frequency',
      allowed: REMINDER_FREQUENCIES,
      errors,
      required: true,
      caseInsensitive: true,
    });
    patch.frequency = frequency;
    if (frequency === 'as_needed' && payload.reminderTimes === undefined) {
      patch.reminderTimes = [];
    } else if (frequency !== 'as_needed' && payload.reminderTimes === undefined) {
      errors.add('reminderTimes', 'Provide reminderTimes when changing frequency.');
    }
  }

  if (payload.reminderTimes !== undefined) {
    patch.reminderTimes = readReminderTimes(payload.reminderTimes, frequency, errors, { required: true });
  }
  if (payload.startDate !== undefined) {
    const startDate = readDate(payload.startDate, { field: 'startDate', errors, required: true });
    if (startDate) patch.startDate = normalizeLocalDate(startDate);
  }
  if (payload.endDate !== undefined) {
    if (payload.endDate === null) patch.endDate = null;
    else {
      const endDate = readDate(payload.endDate, { field: 'endDate', errors, required: true });
      if (endDate) patch.endDate = normalizeLocalDate(endDate);
    }
  }
  if (payload.active !== undefined) {
    const active = readBoolean(payload.active, { field: 'active', errors });
    if (active !== null) patch.active = active;
  }

  errors.throwIfAny('Reminder update failed validation.');
  if (Object.keys(patch).length === 0) {
    throw ApiError.badRequest('None of the supplied fields can be updated.', [
      { field: 'body', message: 'Updatable fields: medicineName, dosage, frequency, reminderTimes, startDate, endDate, active.' },
    ]);
  }
  return patch;
}

function validateReminderListQuery(query = {}) {
  const errors = new FieldErrors();
  const limit = readQueryInt(query.limit, {
    field: 'limit',
    fallback: LIMITS.remindersMax,
    min: 1,
    max: LIMITS.remindersMax,
  });
  let active = null;
  if (query.active !== undefined) active = readBoolean(query.active, { field: 'active', errors });
  errors.throwIfAny('Invalid reminder query parameters.');
  return { limit, active };
}

function validateDoseMark(body) {
  const errors = new FieldErrors();
  const payload = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
  const scheduledFor = readDate(payload.scheduledFor, {
    field: 'scheduledFor',
    errors,
    required: true,
    notAfter: new Date(Date.now() + 5 * 60 * 1000),
  });
  const status = readEnum(payload.status, {
    field: 'status',
    allowed: ['taken', 'missed'],
    errors,
    required: true,
  });
  errors.throwIfAny('Dose status failed validation.');
  return { scheduledFor, status };
}

function validateReportListQuery(query = {}) {
  const errors = new FieldErrors();
  const limit = readQueryInt(query.limit, {
    field: 'limit',
    fallback: LIMITS.reportsMax,
    min: 1,
    max: LIMITS.reportsMax,
  });
  const processingStatus = query.processingStatus
    ? readEnum(query.processingStatus, { field: 'processingStatus', allowed: REPORT_PROCESSING_STATUSES, errors })
    : null;
  errors.throwIfAny('Invalid report query parameters.');
  return { limit, processingStatus };
}

function validateAssistantChat(body) {
  const errors = new FieldErrors();
  const payload = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
  const message = readString(payload.message, { field: 'message', errors, required: true, min: 1, max: 2000 });
  const includeHealthContext = payload.includeHealthContext === undefined
    ? false
    : readBoolean(payload.includeHealthContext, { field: 'includeHealthContext', errors, fallback: false });

  const history = [];
  if (payload.history !== undefined) {
    if (!Array.isArray(payload.history)) {
      errors.add('history', 'Conversation history must be an array.');
    } else {
      const recent = payload.history.slice(-20);
      for (const item of recent) {
        if (!item || typeof item !== 'object') continue;
        const role = item.role === 'assistant' ? 'assistant' : item.role === 'user' ? 'user' : null;
        const content = typeof item.content === 'string' ? item.content.trim().slice(0, 2000) : '';
        if (role && content) history.push({ role, content });
      }
    }
  }

  errors.throwIfAny('Assistant request failed validation.');
  return { message, includeHealthContext, history };
}

module.exports = {
  FREQUENCY_TIME_COUNTS,
  normalizeLocalDate,
  validatePredictionRun,
  validatePredictionQuery,
  validateReminderCreate,
  validateReminderUpdate,
  validateReminderListQuery,
  validateDoseMark,
  validateReportListQuery,
  validateAssistantChat,
};
