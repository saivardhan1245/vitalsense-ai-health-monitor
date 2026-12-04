/**
 * Request validators. Each function inspects the incoming payload, collects
 * every problem, and returns a *sanitized* object containing only the fields
 * the route is allowed to use (mass-assignment protection).
 *
 * A validator throws a 400 ApiError with per-field details when the input is
 * invalid; controllers can therefore trust what they receive.
 */

const { LIMITS, GENDERS, BLOOD_GROUPS, ALERT_SEVERITIES, SYMPTOM_KEYS, RELATIONSHIPS } = require('../config/constants');
const ApiError = require('../utils/ApiError');
const {
  FieldErrors,
  readString,
  readNumber,
  readEnum,
  readBoolean,
  readEmail,
  readPassword,
  readDate,
  readStringList,
  readQueryInt,
  readQueryBoolean,
} = require('./validate');

const VITAL_RANGES = {
  systolic: { min: 50, max: 260 },
  diastolic: { min: 30, max: 180 },
  glucose: { min: 20, max: 700 },
  heartRate: { min: 25, max: 250 },
  spo2: { min: 50, max: 100 },
  temperature: { min: 90, max: 110 },
  height: { min: 50, max: 250 },
  weight: { min: 10, max: 300 },
};

const MEDICATION_KEYS = ['name', 'dosage'];

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------
function validateRegister(body) {
  const errors = new FieldErrors();
  const payload = body && typeof body === 'object' ? body : {};

  const name = readString(payload.name, { field: 'name', errors, required: true, min: 2, max: 80 });
  const email = readEmail(payload.email, { field: 'email', errors, required: true });
  const password = readPassword(payload.password, { field: 'password', errors, required: true });

  errors.throwIfAny('Registration failed validation.');

  // Profile fields are optional at registration and validated only if present.
  const profile = validateProfileFields(payload, errors, { partial: true });
  errors.throwIfAny('Registration failed validation.');

  return {
    name,
    email,
    password,
    ...profile,
  };
}

function validateLogin(body) {
  const errors = new FieldErrors();
  const payload = body && typeof body === 'object' ? body : {};

  const email = readEmail(payload.email, { field: 'email', errors, required: true });
  const password = readString(payload.password, {
    field: 'password',
    errors,
    required: true,
    min: 1,
    max: 128,
    trim: false,
  });

  errors.throwIfAny('Email and password are required.');
  return { email, password };
}

// ---------------------------------------------------------------------------
// Profile
// ---------------------------------------------------------------------------
function validateProfileFields(payload, errors, { partial = true } = {}) {
  const patch = {};

  if (!partial || payload.name !== undefined) {
    const name = readString(payload.name, { field: 'name', errors, required: !partial, min: 2, max: 80 });
    if (name !== null && name !== undefined) patch.name = name;
  }
  if (!partial || payload.age !== undefined) {
    const age = readNumber(payload.age, { field: 'age', errors, required: !partial, min: 1, max: 120, integer: true });
    if (age !== null && age !== undefined) patch.age = age;
  }
  if (!partial || payload.gender !== undefined) {
    const gender = readEnum(payload.gender, { field: 'gender', allowed: GENDERS, errors, caseInsensitive: true });
    if (gender) patch.gender = gender;
  }
  if (!partial || payload.bloodGroup !== undefined) {
    const bloodGroup = readEnum(payload.bloodGroup, {
      field: 'bloodGroup',
      allowed: BLOOD_GROUPS,
      errors,
      caseInsensitive: true,
    });
    if (bloodGroup) patch.bloodGroup = bloodGroup;
  }
  if (!partial || payload.phone !== undefined) {
    const phone = readString(payload.phone, { field: 'phone', errors, min: 6, max: 30 });
    if (phone) {
      if (!/^[0-9+\-\s()]{6,30}$/.test(phone)) errors.add('phone', 'Please provide a valid phone number.');
      else patch.phone = phone;
    }
  }
  if (!partial || payload.medicalHistory !== undefined) {
    const history = readString(payload.medicalHistory, { field: 'medicalHistory', errors, min: 0, max: 5000 });
    if (history !== null && history !== undefined) patch.medicalHistory = history;
  }
  if (!partial || payload.allergies !== undefined) {
    const allergies = readStringList(payload.allergies, { field: 'allergies', errors, maxItems: 40, maxLength: 60 });
    if (allergies !== null && allergies !== undefined) patch.allergies = allergies;
  }
  if (!partial || payload.existingConditions !== undefined) {
    const conditions = readStringList(payload.existingConditions, {
      field: 'existingConditions',
      errors,
      maxItems: 40,
      maxLength: 80,
    });
    if (conditions !== null && conditions !== undefined) patch.existingConditions = conditions;
  }

  if (payload.emergencyContact !== undefined) {
    const contact = payload.emergencyContact;
    if (contact === null) {
      patch.emergencyContact = { name: '', phone: '', relation: '' };
    } else if (typeof contact !== 'object' || Array.isArray(contact)) {
      errors.add('emergencyContact', 'emergencyContact must be an object with name, phone and relation.');
    } else {
      const name = readString(contact.name, { field: 'emergencyContact.name', errors, min: 0, max: 120 });
      const phone = readString(contact.phone, { field: 'emergencyContact.phone', errors, min: 0, max: 30 });
      const relation = readEnum(contact.relation, {
        field: 'emergencyContact.relation',
        allowed: RELATIONSHIPS,
        errors,
        caseInsensitive: true,
      });
      const hasAny = Boolean(name || phone || relation);
      if (hasAny && !name) errors.add('emergencyContact.name', 'Emergency contact name is required.');
      if (hasAny && !phone) errors.add('emergencyContact.phone', 'Emergency contact phone is required.');
      patch.emergencyContact = { name: name || '', phone: phone || '', relation: relation || '' };
    }
  }

  if (payload.currentMedications !== undefined) {
    const medications = payload.currentMedications;
    if (medications === null) {
      patch.currentMedications = [];
    } else if (!Array.isArray(medications)) {
      errors.add('currentMedications', 'currentMedications must be an array of { name, dosage } objects.');
    } else if (medications.length > 40) {
      errors.add('currentMedications', 'At most 40 medicines can be stored.');
    } else {
      const cleaned = [];
      medications.forEach((entry, index) => {
        const prefix = `currentMedications[${index}]`;
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
          errors.add(prefix, `${prefix} must be an object with name and dosage.`);
          return;
        }
        const unknownKeys = Object.keys(entry).filter((key) => !MEDICATION_KEYS.includes(key));
        if (unknownKeys.length) {
          errors.add(prefix, `${prefix} contains unsupported keys: ${unknownKeys.join(', ')}.`);
          return;
        }
        const name = readString(entry.name, { field: `${prefix}.name`, errors, required: true, min: 1, max: 120 });
        const dosage = readString(entry.dosage, { field: `${prefix}.dosage`, errors, required: true, min: 1, max: 60 });
        if (name && dosage) cleaned.push({ name, dosage });
      });
      patch.currentMedications = cleaned;
    }
  }

  return patch;
}

function validateProfileUpdate(body) {
  const errors = new FieldErrors();
  const payload = body && typeof body === 'object' ? body : {};

  if (!payload || Object.keys(payload).length === 0) {
    throw ApiError.badRequest('Provide at least one field to update.', [
      { field: 'body', message: 'The request body was empty.' },
    ]);
  }

  const patch = validateProfileFields(payload, errors);
  errors.throwIfAny('Profile update failed validation.');

  if (Object.keys(patch).length === 0) {
    throw ApiError.badRequest('None of the supplied fields can be updated.', [
      {
        field: 'body',
        message: 'Updatable fields: name, age, gender, bloodGroup, phone, allergies, existingConditions, medicalHistory, currentMedications, emergencyContact.',
      },
    ]);
  }

  return patch;
}

// ---------------------------------------------------------------------------
// Vitals
// ---------------------------------------------------------------------------
function validateVitalsCreate(body) {
  const errors = new FieldErrors();
  const payload = body && typeof body === 'object' ? body : {};
  const reading = {};
  const measurements = [];

  Object.entries(VITAL_RANGES).forEach(([field, range]) => {
    const value = readNumber(payload[field], { field, errors, min: range.min, max: range.max });
    if (value !== null && value !== undefined) {
      reading[field] = value;
      if (field !== 'height') measurements.push(field);
    }
  });

  if (payload.symptoms !== undefined) {
    const symptoms = readStringList(payload.symptoms, {
      field: 'symptoms',
      errors,
      maxItems: SYMPTOM_KEYS.length,
      maxLength: 60,
      allowed: SYMPTOM_KEYS,
      fallback: [],
    });
    reading.symptoms = symptoms || [];
  } else {
    reading.symptoms = [];
  }

  if (payload.recordedAt !== undefined) {
    const recordedAt = readDate(payload.recordedAt, {
      field: 'recordedAt',
      errors,
      notAfter: new Date(Date.now() + 5 * 60 * 1000),
    });
    if (recordedAt) reading.recordedAt = recordedAt;
  }

  if (reading.systolic !== undefined && reading.diastolic !== undefined && reading.diastolic >= reading.systolic) {
    errors.add('diastolic', 'Diastolic pressure must be lower than systolic pressure.');
  }

  if (measurements.length === 0) {
    errors.add(
      'measurements',
      'Provide at least one measurement (systolic, diastolic, glucose, heartRate, spo2, temperature, height or weight).'
    );
  }

  errors.throwIfAny('Vitals reading failed validation.');
  return reading;
}

function validateVitalsListQuery(query = {}) {
  const errors = new FieldErrors();
  const limit = readQueryInt(query.limit, {
    field: 'limit',
    fallback: LIMITS.vitalsDefault,
    min: 1,
    max: LIMITS.vitalsMax,
  });
  const days = readQueryInt(query.days, { field: 'days', fallback: null, min: 1, max: 3650 });

  if (query.days !== undefined && days === null) {
    errors.add('days', 'days must be a whole number of days.');
  }
  errors.throwIfAny('Invalid query parameters.');

  return { limit, days };
}

function validateTrendsQuery(query = {}) {
  const errors = new FieldErrors();
  const days = readQueryInt(query.days, { field: 'days', fallback: 14, min: 1, max: 365 });
  const metric = query.metric
    ? readEnum(query.metric, {
        field: 'metric',
        allowed: [...Object.keys(VITAL_RANGES), 'bmi'],
        errors,
        caseInsensitive: false,
      })
    : null;
  errors.throwIfAny('Invalid query parameters.');
  return { days, metric };
}

// ---------------------------------------------------------------------------
// Alerts
// ---------------------------------------------------------------------------
function validateAlertsQuery(query = {}) {
  const errors = new FieldErrors();
  const limit = readQueryInt(query.limit, {
    field: 'limit',
    fallback: LIMITS.alertsDefault,
    min: 1,
    max: LIMITS.alertsMax,
  });
  const severity = query.severity
    ? readEnum(query.severity, { field: 'severity', allowed: ALERT_SEVERITIES, errors, caseInsensitive: true })
    : null;
  const unread = readQueryBoolean(query.unread, false);

  errors.throwIfAny('Invalid query parameters.');
  return { limit, severity, unread };
}

/**
 * Visit summary query. `days` bounds the reporting window so a PDF cannot be
 * asked to assemble an unbounded amount of history.
 */
function validateVisitSummaryQuery(query = {}) {
  const errors = new FieldErrors();
  const days = readQueryInt(query.days, { field: 'days', fallback: 30, min: 1, max: 365 });
  errors.throwIfAny('Invalid query parameters.');
  return { days };
}

module.exports = {
  VITAL_RANGES,
  validateRegister,
  validateLogin,
  validateProfileFields,
  validateProfileUpdate,
  validateVitalsCreate,
  validateVitalsListQuery,
  validateTrendsQuery,
  validateAlertsQuery,
  validateVisitSummaryQuery,
};
