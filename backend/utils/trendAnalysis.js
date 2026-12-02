/**
 * Time-series trend analysis for patient vitals.
 *
 * Trends are descriptive, not diagnostic: an ordinary least-squares slope is
 * fit against elapsed days, and a worsening signal is emitted only when at
 * least three readings span one day, the latest value is outside its
 * application reference range, and its distance from that range has increased
 * by a metric-specific noise floor.
 */

const { VITAL_THRESHOLDS } = require('./vitalRanges');

const TREND_FIELDS = Object.freeze(['systolic', 'diastolic', 'glucose', 'heartRate', 'spo2', 'temperature', 'bmi']);
const MIN_CHANGE_FROM_RANGE = Object.freeze({
  systolic: 5,
  diastolic: 4,
  glucose: 8,
  heartRate: 5,
  spo2: 1.5,
  temperature: 0.5,
  bmi: 0.8,
});
const DAY_MS = 24 * 60 * 60 * 1000;
const MIN_POINTS = 3;
const MIN_SPAN_DAYS = 1;

function round(value, places = 2) {
  const factor = 10 ** places;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

function distanceFromReference(field, value) {
  const range = VITAL_THRESHOLDS[field]?.normal;
  if (!range || !Number.isFinite(value)) return null;
  if (value < range.min) return range.min - value;
  if (value > range.max) return value - range.max;
  return 0;
}

function slopePerDay(points) {
  const origin = points[0].time;
  const pairs = points.map((point) => ({ x: (point.time - origin) / DAY_MS, y: point.value }));
  const meanX = pairs.reduce((sum, point) => sum + point.x, 0) / pairs.length;
  const meanY = pairs.reduce((sum, point) => sum + point.y, 0) / pairs.length;
  const numerator = pairs.reduce((sum, point) => sum + (point.x - meanX) * (point.y - meanY), 0);
  const denominator = pairs.reduce((sum, point) => sum + (point.x - meanX) ** 2, 0);
  return denominator === 0 ? null : numerator / denominator;
}

function trendForField(readings, field) {
  const points = readings
    .map((reading) => ({
      value: reading[field],
      time: new Date(reading.recordedAt || reading.createdAt || NaN).getTime(),
    }))
    .filter((point) => Number.isFinite(point.value) && Number.isFinite(point.time))
    .sort((a, b) => a.time - b.time);

  if (points.length < MIN_POINTS) return null;
  const spanDays = (points[points.length - 1].time - points[0].time) / DAY_MS;
  if (spanDays < MIN_SPAN_DAYS) return null;

  const slope = slopePerDay(points);
  if (slope === null || !Number.isFinite(slope)) return null;

  const first = points[0].value;
  const latest = points[points.length - 1].value;
  const firstDistance = distanceFromReference(field, first);
  const latestDistance = distanceFromReference(field, latest);
  if (firstDistance === null || latestDistance === null) return null;

  const changeInDeviation = latestDistance - firstDistance;
  const threshold = MIN_CHANGE_FROM_RANGE[field];
  const range = VITAL_THRESHOLDS[field].normal;
  const slopeMovesFurtherOutOfRange = latest > range.max ? slope > 0 : latest < range.min ? slope < 0 : false;
  const slopeMovesTowardRange = first > range.max ? slope < 0 : first < range.min ? slope > 0 : false;
  const worsening = latestDistance > 0 && slopeMovesFurtherOutOfRange && changeInDeviation >= threshold;
  const improving = firstDistance > 0 && slopeMovesTowardRange && changeInDeviation <= -threshold;

  return {
    field,
    label: VITAL_THRESHOLDS[field].label,
    unit: VITAL_THRESHOLDS[field].unit,
    classification: worsening ? 'worsening' : improving ? 'improving' : 'stable',
    worsening,
    dataPoints: points.length,
    windowStart: new Date(points[0].time).toISOString(),
    windowEnd: new Date(points[points.length - 1].time).toISOString(),
    spanDays: round(spanDays, 2),
    first,
    latest,
    change: round(latest - first),
    slopePerDay: round(slope),
    firstDistanceFromReference: round(firstDistance),
    latestDistanceFromReference: round(latestDistance),
    changeInDeviation: round(changeInDeviation),
    noiseFloor: threshold,
    reference: VITAL_THRESHOLDS[field].reference,
  };
}

/**
 * Analyze a chronological or unordered reading collection. Results are sorted
 * by greatest increase in distance from the reference range first.
 */
function analyzeTrends(readings = [], { fields = TREND_FIELDS } = {}) {
  if (!Array.isArray(readings)) return [];
  return fields
    .filter((field) => TREND_FIELDS.includes(field))
    .map((field) => trendForField(readings, field))
    .filter(Boolean)
    .sort((a, b) => b.changeInDeviation - a.changeInDeviation || a.field.localeCompare(b.field));
}

module.exports = {
  TREND_FIELDS,
  MIN_CHANGE_FROM_RANGE,
  MIN_POINTS,
  MIN_SPAN_DAYS,
  distanceFromReference,
  slopePerDay,
  trendForField,
  analyzeTrends,
};
