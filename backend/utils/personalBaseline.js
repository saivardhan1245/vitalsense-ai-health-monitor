/**
 * Personal baseline calculation and deviation detection.
 *
 * This module compares a patient's new reading against *their own* historical
 * pattern rather than against a population reference range. It is descriptive
 * monitoring: an unusual value is "different from what is usual for you", not a
 * diagnosis and not necessarily abnormal in a medical sense.
 *
 * Method (deliberately simple, transparent and testable)
 * ------------------------------------------------------
 * For each supported metric the historical values are summarised with the
 * median and the median absolute deviation (MAD):
 *
 *   median : robust centre of the patient's own values
 *   MAD    : robust spread; a single wildly wrong reading cannot inflate it
 *            the way a standard deviation would
 *
 * The deviation of a value is expressed as a robust z-score:
 *
 *   z = 0.6745 * (value - median) / scale
 *   scale = max(MAD, metric.scaleFloor)
 *
 * `0.6745` is the constant that makes the MAD comparable to a standard
 * deviation for normally distributed data. `scaleFloor` prevents a division by
 * zero (and an infinite z-score) when a patient's values are nearly identical.
 *
 * A value is reported as unusual only when BOTH conditions hold:
 *
 *   1. |z| >= metric.zThreshold      (statistically far from their centre)
 *   2. |value - median| >= metric.minAbsoluteDeviation
 *                                    (large enough to matter in that metric's
 *                                     own unit, so tiny meaningless wobbles in
 *                                     a very stable series are not flagged)
 *
 * Requiring both keeps alerts rare and explainable; either test alone would
 * either fire constantly on small noise or fire on trivial absolute changes.
 *
 * The personal "usual range" shown to the patient is median ± spread, where
 * spread = 1.4826 * max(MAD, scaleFloor). 1.4826 converts a MAD to a standard
 * deviation equivalent.
 *
 * This module is pure: it never touches the database. Every caller passes the
 * readings it is allowed to see, which is how patient ownership is enforced
 * (the controller queries with `{ user: req.user.id }`).
 */

const { VITAL_THRESHOLDS } = require('./vitalRanges');
const { slopePerDay } = require('./trendAnalysis');

/** Metrics with a personal-baseline model. Weight/BMI/temperature are excluded. */
const BASELINE_METRICS = Object.freeze(['systolic', 'diastolic', 'glucose', 'heartRate', 'spo2']);

/**
 * Per-metric tuning. `scaleFloor` and `minAbsoluteDeviation` are expressed in
 * the metric's own unit, so they are clinically meaningful thresholds rather
 * than arbitrary statistics.
 */
const BASELINE_CONFIG = Object.freeze({
  systolic: {
    scaleFloor: 4,
    minAbsoluteDeviation: 8,
    zThreshold: 3.5,
    trendFloorPerDay: 0.5,
  },
  diastolic: {
    scaleFloor: 3,
    minAbsoluteDeviation: 6,
    zThreshold: 3.5,
    trendFloorPerDay: 0.4,
  },
  glucose: {
    scaleFloor: 6,
    minAbsoluteDeviation: 20,
    zThreshold: 3.5,
    trendFloorPerDay: 1.5,
  },
  heartRate: {
    scaleFloor: 3,
    minAbsoluteDeviation: 6,
    zThreshold: 3.5,
    trendFloorPerDay: 0.8,
  },
  spo2: {
    scaleFloor: 1,
    minAbsoluteDeviation: 3,
    zThreshold: 3.5,
    trendFloorPerDay: 0.3,
  },
});

/** Minimum valid readings before a baseline is considered meaningful. */
const MIN_BASELINE_READINGS = 5;

/** How many of the newest readings are used to build a baseline. */
const BASELINE_HISTORY_LIMIT = 120;

/** How many values feed the "recent trend" direction. */
const TREND_WINDOW = 10;

const ROBUST_Z_CONSTANT = 0.6745;
const MAD_TO_SD = 1.4826;

const DAY_MS = 24 * 60 * 60 * 1000;

function round(value, places = 1) {
  if (!Number.isFinite(value)) return null;
  const factor = 10 ** places;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

function isUsableNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

/** Median of a non-empty numeric array. */
function median(values) {
  const sorted = values.filter(isUsableNumber).slice().sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle];
}

/** Median absolute deviation around a supplied median. */
function medianAbsoluteDeviation(values, centre) {
  if (!isUsableNumber(centre)) return null;
  const deviations = values.filter(isUsableNumber).map((value) => Math.abs(value - centre));
  return median(deviations);
}

/**
 * Extract one metric's usable values in chronological order.
 *
 * Readings without the metric, with non-numeric values, or with an
 * unparseable timestamp are skipped rather than guessed at.
 */
function seriesFor(readings, metric) {
  if (!Array.isArray(readings)) return [];
  return readings
    .map((reading) => {
      if (!reading || typeof reading !== 'object') return null;
      const value = reading[metric];
      if (!isUsableNumber(value)) return null;
      const time = new Date(reading.recordedAt || reading.createdAt || NaN).getTime();
      if (!Number.isFinite(time)) return null;
      return { value, time, id: reading._id ? String(reading._id) : null };
    })
    .filter(Boolean)
    .sort((a, b) => a.time - b.time);
}

/** Recent direction of change, based on a least-squares slope over the last few values. */
function recentTrendFor(series, config) {
  const window = series.slice(-TREND_WINDOW);
  if (window.length < 3) {
    return { direction: 'unknown', changePerDay: null, dataPoints: window.length, basis: 'needs at least 3 values' };
  }
  const slope = slopePerDay(window);
  if (slope === null || !Number.isFinite(slope)) {
    return { direction: 'unknown', changePerDay: null, dataPoints: window.length, basis: 'no elapsed time between values' };
  }
  const floor = config.trendFloorPerDay;
  const direction = slope > floor ? 'rising' : slope < -floor ? 'falling' : 'stable';
  return {
    direction,
    changePerDay: round(slope, 2),
    dataPoints: window.length,
    basis: `least-squares slope over the last ${window.length} values; ` +
      `changes smaller than ${floor} per day are treated as stable`,
  };
}

/**
 * Compute the baseline for one metric, then classify every reading in the
 * series against it (including the newest one).
 */
function analyzeMetric(readings, metric) {
  const config = BASELINE_CONFIG[metric];
  const threshold = VITAL_THRESHOLDS[metric];
  if (!config || !threshold) throw new TypeError(`Unsupported baseline metric: ${metric}`);

  const series = seriesFor(readings, metric);
  const values = series.map((entry) => entry.value);
  const latestEntry = series.length ? series[series.length - 1] : null;

  const base = {
    metric,
    label: threshold.label,
    unit: threshold.unit,
    dataPoints: series.length,
    requiredDataPoints: MIN_BASELINE_READINGS,
    // The application reference range is reported separately and explicitly
    // labelled so it can never be confused with the patient's own baseline.
    referenceRange: threshold.reference,
  };

  if (series.length === 0) {
    return {
      ...base,
      status: 'no_reading',
      message: `No ${threshold.label.toLowerCase()} readings recorded yet.`,
    };
  }

  if (series.length < MIN_BASELINE_READINGS) {
    return {
      ...base,
      status: 'insufficient_data',
      latest: { value: latestEntry.value, recordedAt: new Date(latestEntry.time).toISOString() },
      message: `Record ${MIN_BASELINE_READINGS - series.length} more ${threshold.label.toLowerCase()} ` +
        `reading(s) to establish your personal baseline (${series.length} of ${MIN_BASELINE_READINGS}).`,
    };
  }

  const centre = median(values);
  const mad = medianAbsoluteDeviation(values, centre);
  const scale = Math.max(mad, config.scaleFloor);
  const spread = Math.max(MAD_TO_SD * mad, config.scaleFloor);
  const low = centre - spread;
  const high = centre + spread;

  const classify = (value) => {
    const absoluteDeviation = value - centre;
    const robustZ = (ROBUST_Z_CONSTANT * absoluteDeviation) / scale;
    const unusual =
      Math.abs(robustZ) >= config.zThreshold && Math.abs(absoluteDeviation) >= config.minAbsoluteDeviation;
    return {
      absoluteDeviation: round(absoluteDeviation, 1),
      robustZ: round(robustZ, 2),
      unusual,
      direction: absoluteDeviation > 0 ? 'above' : absoluteDeviation < 0 ? 'below' : 'at',
    };
  };

  const classified = series.map((entry) => ({ ...entry, ...classify(entry.value) }));

  // Identify the current "episode" of consecutive unusual readings ending at the
  // newest reading. The episode's first reading anchors alert deduplication, so
  // an ongoing deviation raises one alert rather than one per reading.
  let episodeStartIndex = -1;
  if (classified[classified.length - 1].unusual) {
    let index = classified.length - 1;
    while (index >= 0 && classified[index].unusual) index -= 1;
    episodeStartIndex = index + 1;
  }

  const latest = classified[classified.length - 1];
  const recentTrend = recentTrendFor(series, config);
  const latestIso = new Date(latest.time).toISOString();

  const withinReferenceRange =
    threshold.normal.min <= latest.value && latest.value <= threshold.normal.max;

  let status;
  let message;
  if (episodeStartIndex >= 0) {
    status = 'unusual';
    const direction = latest.absoluteDeviation > 0 ? 'above' : 'below';
    message =
      `Your ${threshold.label.toLowerCase()} of ${round(latest.value)} ${threshold.unit} is ${direction} ` +
      `your personal baseline of ${round(centre)} ${threshold.unit} ` +
      `(usual range about ${round(low)}-${round(high)} ${threshold.unit}). ` +
      'This is different from what is usual for you, not a diagnosis.';
  } else {
    status = 'within_baseline';
    message =
      `Your ${threshold.label.toLowerCase()} of ${round(latest.value)} ${threshold.unit} is close to ` +
      `your personal baseline of ${round(centre)} ${threshold.unit} ` +
      `(usual range about ${round(low)}-${round(high)} ${threshold.unit}).`;
  }

  return {
    ...base,
    status,
    baseline: {
      median: round(centre),
      medianAbsoluteDeviation: round(mad),
      scale: round(scale),
      usualLow: round(low),
      usualHigh: round(high),
      min: round(Math.min(...values)),
      max: round(Math.max(...values)),
      sampleCount: values.length,
      windowStart: new Date(series[0].time).toISOString(),
      windowEnd: latestIso,
      spanDays: round((latest.time - series[0].time) / DAY_MS, 2),
      method: 'median ± 1.4826 × MAD (robust to outliers); deviation scored as 0.6745 × (value − median) / max(MAD, floor)',
    },
    latest: {
      value: latest.value,
      recordedAt: latestIso,
      readingId: latest.id,
      absoluteDeviation: latest.absoluteDeviation,
      robustZ: latest.robustZ,
      direction: latest.direction,
    },
    recentTrend,
    deviation: {
      unusual: episodeStartIndex >= 0,
      episodeStartedAt: episodeStartIndex >= 0 ? new Date(classified[episodeStartIndex].time).toISOString() : null,
      episodeAnchorId: episodeStartIndex >= 0 ? classified[episodeStartIndex].id : null,
      episodeLength: episodeStartIndex >= 0 ? classified.length - episodeStartIndex : 0,
      zThreshold: config.zThreshold,
      minAbsoluteDeviation: config.minAbsoluteDeviation,
    },
    withinApplicationReferenceRange: withinReferenceRange,
    applicationReferenceRange: threshold.reference,
    message,
  };
}

/**
 * Analyse every supported metric for one patient's readings.
 *
 * @param {Array<object>} readings readings already scoped to a single patient
 * @param {{metrics?: string[]}} [options]
 */
function analyzePersonalBaselines(readings, { metrics = BASELINE_METRICS } = {}) {
  const list = Array.isArray(readings) ? readings.slice(-BASELINE_HISTORY_LIMIT) : [];
  const results = metrics.filter((metric) => BASELINE_CONFIG[metric]).map((metric) => analyzeMetric(list, metric));

  const unusual = results.filter((result) => result.status === 'unusual');
  const established = results.filter((result) => result.baseline);

  return {
    metrics: results,
    summary: {
      totalMetrics: results.length,
      establishedBaselines: established.length,
      unusualMetrics: unusual.map((result) => result.metric),
      hasUnusualDeviation: unusual.length > 0,
      readingsAnalyzed: list.length,
    },
    method: 'Personal baseline = median of your own readings; unusual = robust z-score at or beyond the threshold ' +
      'AND an absolute deviation large enough to matter. Descriptive monitoring, not a diagnosis.',
    disclaimer:
      'A personal-baseline deviation means a reading is unusual for you specifically. It is not a disease diagnosis ' +
      'and it is not the same as a standard medical reference range. Persistent or concerning changes should be ' +
      'discussed with a qualified healthcare professional.',
  };
}

module.exports = {
  BASELINE_METRICS,
  BASELINE_CONFIG,
  MIN_BASELINE_READINGS,
  BASELINE_HISTORY_LIMIT,
  TREND_WINDOW,
  ROBUST_Z_CONSTANT,
  MAD_TO_SD,
  median,
  medianAbsoluteDeviation,
  seriesFor,
  recentTrendFor,
  analyzeMetric,
  analyzePersonalBaselines,
};
