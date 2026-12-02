/**
 * Deterministic demo-data builders used by `npm run seed`.
 *
 * Everything here is a pure function of `now` (plus a fixed internal random
 * seed), so re-running the seed script always produces the same 14-day
 * worsening pattern. Keeping the generators free of Mongoose makes them
 * unit-testable without a database connection.
 *
 * The vitals series shows a gradually worsening pattern:
 *   systolic 122 -> 144, diastolic 78 -> 88, glucose 102 -> 147,
 *   SpO2 98 -> 95, slight weight gain, symptoms appearing in the final days.
 */

const { calculateBmi } = require('./bmi');
const { alertableFindings, evaluateVitals } = require('./vitalRanges');
const { analyzeTrends } = require('./trendAnalysis');

const DEMO_CREDENTIALS = Object.freeze({
  email: 'demo@vitalsense.ai',
  password: 'Demo@1234',
});

const DEMO_USER = Object.freeze({
  name: 'Ananya Rao',
  email: DEMO_CREDENTIALS.email,
  password: DEMO_CREDENTIALS.password,
  age: 52,
  gender: 'Female',
  bloodGroup: 'B+',
  phone: '+91 98480 22331',
  allergies: ['Penicillin', 'Peanuts'],
  existingConditions: ['Pre-diabetes', 'Borderline hypertension'],
  medicalHistory:
    'Family history of type 2 diabetes (mother). Occasional tension headaches. ' +
    'No known heart condition. Non-smoker. Blood group B+.',
  currentMedications: [
    { name: 'Metformin', dosage: '500 mg' },
    { name: 'Amlodipine', dosage: '5 mg' },
  ],
  emergencyContact: { name: 'Rohan Rao', phone: '+91 98480 55662', relation: 'Spouse' },
});

const DEMO_HEIGHT_CM = 158;

/** Small deterministic PRNG (LCG) so the demo series is reproducible. */
function createDeterministicRandom(seed = 20240917) {
  let state = seed >>> 0;
  return function next() {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function round(value, decimals = 1) {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

/**
 * Build the 14-day demonstration vitals series (oldest first).
 * @param {Date} [now] reference "today"
 * @param {{days?: number}} [options]
 */
function buildDemoVitalsSeries(now = new Date(), { days = 14 } = {}) {
  const random = createDeterministicRandom();
  const readings = [];

  for (let index = 0; index < days; index += 1) {
    const progress = days > 1 ? index / (days - 1) : 1;
    const jitter = (spread) => (random() - 0.5) * 2 * spread;

    const recordedAt = new Date(now);
    recordedAt.setHours(8, 0, 0, 0);
    recordedAt.setDate(recordedAt.getDate() - (days - 1 - index));

    const height = DEMO_HEIGHT_CM;
    const weight = round(68 + 2.4 * progress + jitter(0.15), 1);

    const symptoms = [];
    if (index >= days - 3) symptoms.push('fatigue', 'headache');
    if (index >= days - 2) symptoms.push('increased_thirst');
    if (index === days - 1) symptoms.push('blurred_vision');

    readings.push({
      recordedAt,
      systolic: Math.round(122 + 22 * progress + jitter(1.2)),
      diastolic: Math.round(78 + 10 * progress + jitter(0.8)),
      glucose: Math.round(102 + 45 * progress + jitter(1.8)),
      heartRate: Math.round(74 + 12 * progress + jitter(1.5)),
      spo2: round(98 - 3 * progress + jitter(0.25), 1),
      temperature: round(98.2 + 1.0 * progress + jitter(0.12), 1),
      height,
      weight,
      bmi: calculateBmi(height, weight),
      symptoms,
    });
  }

  return readings;
}

/**
 * Demonstration laboratory report: abnormal glucose and cholesterol values
 * alongside a few normal ones.
 */
function buildDemoReport() {
  const extractedParameters = [
    { parameter: 'Fasting glucose', value: '168', unit: 'mg/dL', referenceRange: '70-99', status: 'high' },
    { parameter: 'HbA1c', value: '6.9', unit: '%', referenceRange: '4.0-5.6', status: 'high' },
    { parameter: 'Total cholesterol', value: '236', unit: 'mg/dL', referenceRange: '< 200', status: 'high' },
    { parameter: 'HDL cholesterol', value: '38', unit: 'mg/dL', referenceRange: '> 40', status: 'low' },
    { parameter: 'LDL cholesterol', value: '158', unit: 'mg/dL', referenceRange: '< 100', status: 'high' },
    { parameter: 'Triglycerides', value: '186', unit: 'mg/dL', referenceRange: '< 150', status: 'high' },
    { parameter: 'Hemoglobin', value: '12.8', unit: 'g/dL', referenceRange: '12.0-15.5', status: 'normal' },
    { parameter: 'Creatinine', value: '0.9', unit: 'mg/dL', referenceRange: '0.6-1.1', status: 'normal' },
  ];

  return {
    fileName: 'demo-glucose-lipid-panel.pdf',
    fileType: 'pdf',
    extractedParameters,
    aiSummary: summariseParameters(extractedParameters, { prefix: 'Demo report summary' }),
    rawTextExtract: [
      'DEMO LABORATORY REPORT (sample data created by npm run seed)',
      'Patient: Ananya Rao   Age/Sex: 52 / Female   Collected: 07:40',
      '',
      'Fasting glucose        168 mg/dL      70-99        H',
      'HbA1c                  6.9 %          4.0-5.6      H',
      'Total cholesterol      236 mg/dL      < 200        H',
      'HDL cholesterol         38 mg/dL      > 40         L',
      'LDL cholesterol        158 mg/dL      < 100        H',
      'Triglycerides          186 mg/dL      < 150        H',
      'Hemoglobin             12.8 g/dL      12.0-15.5    N',
      'Creatinine              0.9 mg/dL     0.6-1.1      N',
      '',
      'Reference ranges vary between laboratories and patients.',
    ].join('\n'),
  };
}

/** Plain-language description derived strictly from the stored parameters. */
function summariseParameters(parameters, { prefix = 'Summary' } = {}) {
  const abnormal = parameters.filter((parameter) => parameter.status === 'high' || parameter.status === 'low');
  const normal = parameters.filter((parameter) => parameter.status === 'normal');

  const parts = [];
  if (abnormal.length) {
    parts.push(
      `${abnormal.length} value(s) outside the reference range: ${abnormal
        .map((parameter) => `${parameter.parameter} ${parameter.value}${parameter.unit ? ` ${parameter.unit}` : ''} (${parameter.status})`)
        .join(', ')}.`
    );
  }
  if (normal.length) {
    parts.push(`${normal.length} value(s) within range: ${normal.map((parameter) => parameter.parameter).join(', ')}.`);
  }
  if (parameters.length === 0) {
    parts.push('No laboratory values were extracted from this document.');
  }

  return `${prefix}: ${parts.join(' ')} Reference ranges vary between laboratories and patients; discuss the results with a clinician.`;
}

/**
 * Two demonstration reminders (Metformin 08:00/20:00, Amlodipine 09:00) with
 * a short dose history so the reminders screen has real "last dose" data.
 */
function buildDemoReminders(now = new Date()) {
  const startDate = new Date(now);
  startDate.setDate(startDate.getDate() - 30);
  startDate.setHours(0, 0, 0, 0);

  const historyFor = (times, statuses) => {
    const history = [];
    for (let dayOffset = 3; dayOffset >= 1; dayOffset -= 1) {
      times.forEach((time, timeIndex) => {
        const [hours, minutes] = time.split(':').map(Number);
        const scheduledFor = new Date(now);
        scheduledFor.setDate(scheduledFor.getDate() - dayOffset);
        scheduledFor.setHours(hours, minutes, 0, 0);

        const status = statuses[(dayOffset + timeIndex) % statuses.length];
        history.push({
          scheduledFor,
          status,
          markedAt: status === 'pending' ? null : new Date(scheduledFor.getTime() + 12 * 60 * 1000),
        });
      });
    }
    history.sort((a, b) => a.scheduledFor - b.scheduledFor);
    return history;
  };

  return [
    {
      medicineName: 'Metformin',
      dosage: '500 mg',
      frequency: 'twice_daily',
      reminderTimes: ['08:00', '20:00'],
      startDate,
      endDate: null,
      active: true,
      history: historyFor(['08:00', '20:00'], ['taken', 'taken', 'missed']),
    },
    {
      medicineName: 'Amlodipine',
      dosage: '5 mg',
      frequency: 'once_daily',
      reminderTimes: ['09:00'],
      startDate,
      endDate: null,
      active: true,
      history: historyFor(['09:00'], ['taken', 'missed']),
    },
  ];
}

/** Build alert payloads from the demo's actual generated observations. */
function buildDemoAlerts(readings = []) {
  if (!Array.isArray(readings) || readings.length === 0) return [];
  const latest = readings[readings.length - 1];
  const alerts = alertableFindings(evaluateVitals(latest).findings).map((finding) => ({
    type: 'abnormal_vital',
    severity: finding.severity,
    message: finding.message,
    read: false,
    meta: {
      source: 'vitals',
      field: finding.field,
      value: finding.value,
      unit: finding.unit,
      reference: finding.reference,
      recordedAt: latest.recordedAt || null,
    },
  }));

  for (const trend of analyzeTrends(readings).filter((item) => item.worsening)) {
    alerts.push({
      type: 'worsening_trend',
      severity: 'warning',
      message: `${trend.label} has moved further outside its application reference range by ${trend.changeInDeviation} ${trend.unit} across ${trend.dataPoints} readings.`,
      read: false,
      meta: {
        source: 'trend-analysis',
        field: trend.field,
        first: trend.first,
        latest: trend.latest,
        changeInDeviation: trend.changeInDeviation,
        slopePerDay: trend.slopePerDay,
        dataPoints: trend.dataPoints,
        windowStart: trend.windowStart,
        windowEnd: trend.windowEnd,
        reference: trend.reference,
      },
    });
  }

  return alerts;
}

module.exports = {
  DEMO_CREDENTIALS,
  DEMO_USER,
  DEMO_HEIGHT_CM,
  createDeterministicRandom,
  buildDemoVitalsSeries,
  buildDemoReport,
  buildDemoReminders,
  buildDemoAlerts,
  summariseParameters,
};
