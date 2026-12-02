/**
 * Validation primitives shared by every request validator.
 *
 * Design: collect *all* problems for a request, then throw a single 400
 * ApiError whose `details` array names every offending field. Nothing is
 * silently coerced into a "normal" value - bad input is rejected.
 */

const ApiError = require('../utils/ApiError');

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

class FieldErrors {
  constructor() {
    this.items = [];
  }

  add(field, message) {
    this.items.push({ field, message });
    return this;
  }

  get isEmpty() {
    return this.items.length === 0;
  }

  get count() {
    return this.items.length;
  }

  throwIfAny(message = 'Validation failed for one or more fields.') {
    if (!this.isEmpty) {
      throw ApiError.badRequest(message, this.items);
    }
  }
}

function isBlank(value) {
  if (value === undefined || value === null) return true;
  if (typeof value === 'string') return value.trim().length === 0;
  return false;
}

function readString(value, { field, errors, required = false, min = 1, max = 255, trim = true, fallback = null }) {
  if (isBlank(value)) {
    if (required) errors.add(field, `${field} is required.`);
    return fallback;
  }
  if (typeof value !== 'string') {
    errors.add(field, `${field} must be a string.`);
    return fallback;
  }
  const output = trim ? value.trim() : value;
  if (output.length < min) errors.add(field, `${field} must be at least ${min} characters long.`);
  if (output.length > max) errors.add(field, `${field} must be at most ${max} characters long.`);
  return output;
}

function readNumber(value, { field, errors, required = false, min = -Infinity, max = Infinity, integer = false, fallback = null }) {
  if (isBlank(value)) {
    if (required) errors.add(field, `${field} is required.`);
    return fallback;
  }
  if (typeof value === 'boolean' || typeof value === 'object') {
    errors.add(field, `${field} must be a number.`);
    return fallback;
  }

  const number = typeof value === 'number' ? value : Number(String(value).trim());
  if (!Number.isFinite(number)) {
    errors.add(field, `${field} must be a number.`);
    return fallback;
  }
  if (integer && !Number.isInteger(number)) {
    errors.add(field, `${field} must be a whole number.`);
    return number;
  }
  if (number < min) errors.add(field, `${field} must be at least ${min}.`);
  if (number > max) errors.add(field, `${field} must be at most ${max}.`);
  return number;
}

function readEnum(value, { field, allowed, errors, required = false, fallback = null, caseInsensitive = false }) {
  if (isBlank(value)) {
    if (required) errors.add(field, `${field} is required.`);
    return fallback;
  }
  const raw = String(value).trim();
  const match = caseInsensitive
    ? allowed.find((option) => option.toLowerCase() === raw.toLowerCase())
    : allowed.find((option) => option === raw);

  if (match === undefined) {
    errors.add(field, `${field} must be one of: ${allowed.join(', ')}.`);
    return fallback;
  }
  return match;
}

function readBoolean(value, { field, errors, fallback = null }) {
  if (isBlank(value)) return fallback;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number' && (value === 0 || value === 1)) return value === 1;
  const text = String(value).trim().toLowerCase();
  if (text === 'true' || text === '1' || text === 'yes') return true;
  if (text === 'false' || text === '0' || text === 'no') return false;
  errors.add(field, `${field} must be true or false.`);
  return fallback;
}

function readEmail(value, { field = 'email', errors, required = true }) {
  const email = readString(value, { field, errors, required, min: 3, max: 160 });
  if (email === null || email === undefined) return null;
  if (!EMAIL_PATTERN.test(email)) {
    errors.add(field, 'Please provide a valid email address.');
    return null;
  }
  return email.toLowerCase();
}

/**
 * Password policy: minimum 8 characters with at least one letter and one digit.
 * Returns { value, issues } so callers can report every problem at once.
 */
function readPassword(value, { field = 'password', errors, required = true }) {
  const password = readString(value, { field, errors, required, min: 8, max: 128, trim: false });
  if (password === null || password === undefined) return null;

  if (!/[A-Za-z]/.test(password)) errors.add(field, 'Password must contain at least one letter.');
  if (!/[0-9]/.test(password)) errors.add(field, 'Password must contain at least one number.');
  return password;
}

function readDate(value, { field, errors, required = false, notAfter = null, notBefore = null, fallback = null }) {
  if (isBlank(value)) {
    if (required) errors.add(field, `${field} is required.`);
    return fallback;
  }

  const date = value instanceof Date ? value : new Date(String(value).trim());
  if (Number.isNaN(date.getTime())) {
    errors.add(field, `${field} must be a valid date.`);
    return fallback;
  }
  if (notBefore && date < notBefore) errors.add(field, `${field} cannot be before ${notBefore.toISOString()}.`);
  if (notAfter && date > notAfter) errors.add(field, `${field} cannot be in the future.`);
  return date;
}

/** Read a list of "HH:MM" strings (deduplicated, sorted, 24h format). */
function readTimeList(value, { field = 'reminderTimes', errors, required = true, maxItems = 6, fallback = null }) {
  if (isBlank(value)) {
    if (required) errors.add(field, `${field} is required.`);
    return fallback;
  }

  const rawList = Array.isArray(value) ? value : String(value).split(',');
  if (rawList.length === 0) {
    errors.add(field, `${field} must contain at least one time.`);
    return fallback;
  }
  if (rawList.length > maxItems) {
    errors.add(field, `${field} accepts at most ${maxItems} times.`);
    return fallback;
  }

  const times = rawList.map((entry) => String(entry).trim());
  const invalid = times.filter((time) => !TIME_PATTERN.test(time));
  if (invalid.length) {
    errors.add(field, `${field} must use the 24-hour HH:MM format (invalid: ${invalid.join(', ')}).`);
    return fallback;
  }

  return [...new Set(times)].sort();
}

/** Read a list of strings, optionally restricted to an allow-list. */
function readStringList(value, { field, errors, required = false, maxItems = 40, maxLength = 80, allowed = null, fallback = null }) {
  if (isBlank(value)) {
    if (required) errors.add(field, `${field} is required.`);
    return fallback;
  }

  const rawList = Array.isArray(value) ? value : [value];
  if (rawList.length > maxItems) {
    errors.add(field, `${field} accepts at most ${maxItems} entries.`);
    return fallback;
  }

  const list = [];
  rawList.forEach((entry, index) => {
    const item = readString(entry, {
      field: `${field}[${index}]`,
      errors,
      required: true,
      min: 1,
      max: maxLength,
    });
    if (item === null || item === undefined) return;
    if (allowed && !allowed.includes(item)) {
      errors.add(field, `"${item}" is not an allowed value for ${field}.`);
      return;
    }
    list.push(item);
  });

  return [...new Set(list)];
}

/** Integer query parameter with clamping to [min, max]. */
function readQueryInt(value, { field, fallback, min = 1, max = 1000 }) {
  if (isBlank(value)) return fallback;
  const parsed = Number.parseInt(String(value), 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(Math.max(parsed, min), max);
}

/** Boolean query parameter: "true"/"1" -> true, anything else -> false. */
function readQueryBoolean(value, fallback = false) {
  if (isBlank(value)) return fallback;
  return ['true', '1', 'yes'].includes(String(value).trim().toLowerCase());
}

module.exports = {
  FieldErrors,
  isBlank,
  readString,
  readNumber,
  readEnum,
  readBoolean,
  readEmail,
  readPassword,
  readDate,
  readTimeList,
  readStringList,
  readQueryInt,
  readQueryBoolean,
  EMAIL_PATTERN,
  TIME_PATTERN,
};
