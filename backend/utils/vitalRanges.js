/**
 * Configurable decision-support thresholds for vital signs, plus the
 * abnormality evaluator shared by the vitals API and the alert engine.
 *
 * These are application-defined reference ranges used to flag readings that
 * deserve attention. They are NOT diagnostic criteria.
 *
 * Severity mapping follows the alert specification:
 *   systolic  >=140 warning, >=180 critical
 *   diastolic >=90  warning, >=120 critical
 *   glucose   >=140 warning, >=250 critical, <70 warning
 *   heartRate >100  warning, >=130 critical, <55 warning
 *   spo2      <95   warning, <90  critical
 *   temperature >=100.4F warning (fever), >=103F critical
 */

const SEVERITY_ORDER = { none: 0, info: 1, warning: 2, critical: 3 };

const VITAL_THRESHOLDS = Object.freeze({
  systolic: {
    label: 'Systolic blood pressure',
    unit: 'mmHg',
    normal: { min: 90, max: 130 },
    warningHigh: 140,
    criticalHigh: 180,
    warningLow: 90,
    criticalLow: null,
    reference: '90-130 mmHg',
  },
  diastolic: {
    label: 'Diastolic blood pressure',
    unit: 'mmHg',
    normal: { min: 60, max: 85 },
    warningHigh: 90,
    criticalHigh: 120,
    warningLow: 60,
    criticalLow: null,
    reference: '60-85 mmHg',
  },
  glucose: {
    label: 'Blood glucose',
    unit: 'mg/dL',
    normal: { min: 70, max: 140 },
    warningHigh: 140,
    criticalHigh: 250,
    warningLow: 70,
    criticalLow: null,
    reference: '70-140 mg/dL',
  },
  heartRate: {
    label: 'Heart rate',
    unit: 'bpm',
    normal: { min: 60, max: 100 },
    warningHigh: 100,
    criticalHigh: 130,
    warningLow: 55,
    criticalLow: null,
    reference: '60-100 bpm',
  },
  spo2: {
    label: 'Oxygen saturation',
    unit: '%',
    normal: { min: 95, max: 100 },
    warningHigh: null,
    criticalHigh: null,
    warningLow: 95,
    criticalLow: 90,
    reference: '95-100%',
  },
  temperature: {
    label: 'Body temperature',
    unit: 'F',
    normal: { min: 97, max: 99.5 },
    warningHigh: 100.4,
    criticalHigh: 103,
    warningLow: 97,
    criticalLow: null,
    reference: '97-99.5 F',
  },
  bmi: {
    label: 'Body mass index',
    unit: 'kg/m2',
    normal: { min: 18.5, max: 25 },
    warningHigh: 30,
    criticalHigh: null,
    warningLow: 18.5,
    criticalLow: null,
    reference: '18.5-25 kg/m2',
    severity: 'info',
  },
});

const MEASURED_FIELDS = ['systolic', 'diastolic', 'glucose', 'heartRate', 'spo2', 'temperature', 'bmi'];

function formatValue(field, value) {
  const threshold = VITAL_THRESHOLDS[field];
  const number = Number(value);
  const rounded = Number.isInteger(number) ? String(number) : number.toFixed(1);
  return threshold && threshold.unit ? `${rounded} ${threshold.unit}` : rounded;
}

/**
 * Evaluate one reading and describe every out-of-range measurement.
 *
 * @param {object} reading partial vitals document
 * @returns {{findings: Array<object>, hasAbnormal: boolean, worstSeverity: string, evaluatedFields: string[]}}
 */
function evaluateVitals(reading = {}) {
  const findings = [];
  const evaluatedFields = [];

  for (const field of MEASURED_FIELDS) {
    const value = reading[field];
    if (typeof value !== 'number' || !Number.isFinite(value)) continue;
    evaluatedFields.push(field);

    const threshold = VITAL_THRESHOLDS[field];
    if (!threshold) continue;

    const { warningHigh, criticalHigh, warningLow, criticalLow } = threshold;
    let severity = null;
    let message = null;

    if (criticalHigh !== null && value >= criticalHigh) {
      severity = 'critical';
      message = `${threshold.label} is very high at ${formatValue(field, value)} (reference ${threshold.reference}).`;
    } else if (warningHigh !== null && value >= warningHigh) {
      severity = 'warning';
      message = `${threshold.label} is above the reference range at ${formatValue(field, value)} (reference ${threshold.reference}).`;
    } else if (criticalLow !== null && value <= criticalLow) {
      severity = 'critical';
      message = `${threshold.label} is dangerously low at ${formatValue(field, value)} (reference ${threshold.reference}).`;
    } else if (warningLow !== null && value < warningLow) {
      severity = 'warning';
      message = `${threshold.label} is below the reference range at ${formatValue(field, value)} (reference ${threshold.reference}).`;
    }

    if (severity) {
      findings.push({
        field,
        label: threshold.label,
        value,
        unit: threshold.unit,
        reference: threshold.reference,
        severity: threshold.severity || severity,
        message,
      });
    }
  }

  findings.sort((a, b) => SEVERITY_ORDER[b.severity] - SEVERITY_ORDER[a.severity]);

  const worstSeverity = findings.length
    ? findings.reduce(
        (worst, finding) => (SEVERITY_ORDER[finding.severity] > SEVERITY_ORDER[worst] ? finding.severity : worst),
        findings[0].severity
      )
    : 'none';

  return {
    findings,
    hasAbnormal: findings.length > 0,
    worstSeverity,
    evaluatedFields,
  };
}

/** Severity for the alert engine: findings with 'info' severity do not alert. */
function alertableFindings(findings = []) {
  return findings.filter((finding) => finding.severity === 'warning' || finding.severity === 'critical');
}

module.exports = {
  VITAL_THRESHOLDS,
  MEASURED_FIELDS,
  SEVERITY_ORDER,
  evaluateVitals,
  alertableFindings,
  formatValue,
};
