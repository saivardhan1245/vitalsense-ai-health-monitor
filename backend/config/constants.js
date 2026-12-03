/**
 * Shared constants: enumerations, limits and reference ranges.
 *
 * The clinical thresholds below are *decision-support* reference values used
 * by this application. They are configurable here in one place and they do not
 * establish a diagnosis.
 */

const GENDERS = ['Male', 'Female', 'Other'];

const BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];

const RELATIONSHIPS = [
  'Spouse',
  'Parent',
  'Child',
  'Sibling',
  'Relative',
  'Friend',
  'Caregiver',
  'Other',
];

const RISK_LEVELS = ['Low', 'Moderate', 'High'];

/** ML risk classification thresholds, in percent. */
const RISK_THRESHOLDS = Object.freeze({ high: 70, moderate: 35 });

const ALERT_TYPES = [
  'abnormal_vital',
  'worsening_trend',
  'high_ml_risk',
  'abnormal_report',
  'medicine_reminder',
];

const ALERT_SEVERITIES = ['info', 'warning', 'critical'];

const REMINDER_STATUSES = ['pending', 'taken', 'missed'];

const REMINDER_FREQUENCIES = [
  'once_daily',
  'twice_daily',
  'three_times_daily',
  'as_needed',
];

const REPORT_FILE_TYPES = ['pdf', 'png', 'jpg', 'txt'];

const REPORT_MIME_TYPES = ['application/pdf', 'image/png', 'image/jpeg'];

const REPORT_PROCESSING_STATUSES = [
  'uploaded',
  'processing',
  'review_required',
  'verified',
  'processed',
  'no_text',
  'metadata_only',
  'failed',
];

const REPORT_VERIFICATION_STATUSES = ['unverified', 'review_required', 'verified'];

const REPORT_PARAMETER_STATUSES = ['normal', 'high', 'low', 'unknown'];

/**
 * Canonical symptom keys. The frontend renders these as selectable chips and
 * the ML integration derives symptomsCount / chestPainFlag / breathlessnessFlag
 * from them, so the keys must stay stable.
 */
const SYMPTOM_OPTIONS = Object.freeze([
  { key: 'increased_thirst', label: 'Increased thirst' },
  { key: 'frequent_urination', label: 'Frequent urination' },
  { key: 'fatigue', label: 'Fatigue' },
  { key: 'blurred_vision', label: 'Blurred vision' },
  { key: 'chest_pain', label: 'Chest pain' },
  { key: 'breathlessness', label: 'Breathlessness' },
  { key: 'dizziness', label: 'Dizziness' },
  { key: 'headache', label: 'Headache' },
  { key: 'palpitations', label: 'Palpitations' },
  { key: 'swelling_feet', label: 'Swelling in feet' },
  { key: 'numbness_tingling', label: 'Numbness or tingling' },
  { key: 'slow_healing', label: 'Slow-healing wounds' },
  { key: 'unexplained_weight_loss', label: 'Unexplained weight loss' },
  { key: 'nausea', label: 'Nausea' },
]);

const SYMPTOM_KEYS = SYMPTOM_OPTIONS.map((option) => option.key);

/** Symptoms that map onto the heart-disease model's binary flags. */
const CHEST_PAIN_SYMPTOMS = ['chest_pain'];
const BREATHLESSNESS_SYMPTOMS = ['breathlessness'];

/** Pagination limits. */
const LIMITS = Object.freeze({
  vitalsDefault: 100,
  vitalsMax: 500,
  alertsDefault: 50,
  alertsMax: 200,
  predictionsDefault: 50,
  remindersMax: 100,
  reportsMax: 100,
});

module.exports = {
  GENDERS,
  BLOOD_GROUPS,
  RELATIONSHIPS,
  RISK_LEVELS,
  RISK_THRESHOLDS,
  ALERT_TYPES,
  ALERT_SEVERITIES,
  REMINDER_STATUSES,
  REMINDER_FREQUENCIES,
  REPORT_FILE_TYPES,
  REPORT_MIME_TYPES,
  REPORT_PROCESSING_STATUSES,
  REPORT_VERIFICATION_STATUSES,
  REPORT_PARAMETER_STATUSES,
  SYMPTOM_OPTIONS,
  SYMPTOM_KEYS,
  CHEST_PAIN_SYMPTOMS,
  BREATHLESSNESS_SYMPTOMS,
  LIMITS,
};
