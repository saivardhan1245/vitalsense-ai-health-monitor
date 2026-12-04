/**
 * Personal baseline calculation and deviation detection.
 *
 * These tests are pure: they pass readings directly to the analyser, so they
 * exercise exactly the arithmetic a patient's data would go through without
 * needing a database.
 */

const test = require('node:test');
const assert = require('node:assert');

const {
  analyzePersonalBaselines,
  analyzeMetric,
  median,
  medianAbsoluteDeviation,
  seriesFor,
  recentTrendFor,
  BASELINE_METRICS,
  MIN_BASELINE_READINGS,
} = require('../../utils/personalBaseline');

const day = 24 * 60 * 60 * 1000;
const START = Date.UTC(2026, 0, 1);

/** Build readings with one metric recorded once per day. */
function seriesOf(metric, values, start = START) {
  return values.map((value, index) => ({
    _id: `reading-${index}`,
    recordedAt: new Date(start + index * day),
    [metric]: value,
  }));
}

// --- median helpers ---------------------------------------------------------

test('median handles odd, even and empty input', () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 3, 2]), 2.5);
  assert.equal(median([]), null);
  assert.equal(median([5]), 5);
});

test('median absolute deviation is robust to an extreme outlier', () => {
  const values = [70, 72, 71, 73, 72];
  const centre = median(values);
  assert.equal(medianAbsoluteDeviation(values, centre), 1);

  // One implausible value must not blow up the spread the way a standard
  // deviation would.
  const withOutlier = [70, 72, 71, 73, 72, 400];
  const outlierCentre = median(withOutlier);
  const mad = medianAbsoluteDeviation(withOutlier, outlierCentre);
  assert.ok(mad <= 2, `MAD should stay small, got ${mad}`);
});

// --- series extraction ------------------------------------------------------

test('seriesFor skips missing, non-numeric and undated readings', () => {
  const readings = [
    { heartRate: 70, recordedAt: new Date(START) },
    { heartRate: null, recordedAt: new Date(START + day) },
    { heartRate: 'not-a-number', recordedAt: new Date(START + 2 * day) },
    { heartRate: NaN, recordedAt: new Date(START + 3 * day) },
    { heartRate: 72, recordedAt: 'not-a-date' },
    { heartRate: 74, recordedAt: new Date(START + 4 * day) },
  ];
  const series = seriesFor(readings, 'heartRate');
  assert.equal(series.length, 2);
  assert.deepEqual(series.map((entry) => entry.value), [70, 74]);
});

test('seriesFor sorts chronologically regardless of input order', () => {
  const readings = [
    { heartRate: 90, recordedAt: new Date(START + 2 * day) },
    { heartRate: 70, recordedAt: new Date(START) },
    { heartRate: 80, recordedAt: new Date(START + day) },
  ];
  assert.deepEqual(seriesFor(readings, 'heartRate').map((entry) => entry.value), [70, 80, 90]);
});

// --- insufficient data ------------------------------------------------------

test('no baseline is created below the minimum number of readings', () => {
  const result = analyzeMetric(seriesOf('heartRate', [70, 71, 72, 73]), 'heartRate');
  assert.equal(result.status, 'insufficient_data');
  assert.equal(result.baseline, undefined);
  assert.equal(result.dataPoints, 4);
  assert.equal(result.requiredDataPoints, MIN_BASELINE_READINGS);
  assert.match(result.message, /1 more/i);
});

test('an empty history reports a distinct no-reading state, not a zero baseline', () => {
  const result = analyzeMetric([], 'glucose');
  assert.equal(result.status, 'no_reading');
  assert.equal(result.baseline, undefined);
  assert.equal(result.dataPoints, 0);
  assert.match(result.message, /no blood glucose readings/i);
});

test('readings missing the metric do not count towards the baseline', () => {
  const readings = [
    ...seriesOf('spo2', [97, 98]),
    // Three readings that carry other measurements only.
    { systolic: 120, recordedAt: new Date(START + 3 * day) },
    { systolic: 122, recordedAt: new Date(START + 4 * day) },
    { systolic: 118, recordedAt: new Date(START + 5 * day) },
  ];
  const result = analyzeMetric(readings, 'spo2');
  assert.equal(result.status, 'insufficient_data');
  assert.equal(result.dataPoints, 2);
});

// --- baseline arithmetic ----------------------------------------------------

test('a stable series produces a baseline and no deviation', () => {
  const result = analyzeMetric(seriesOf('heartRate', [70, 72, 71, 73, 72, 71]), 'heartRate');

  assert.equal(result.status, 'within_baseline');
  assert.ok(result.baseline);
  assert.equal(result.baseline.median, 71.5);
  assert.equal(result.baseline.sampleCount, 6);
  assert.ok(result.baseline.usualLow < result.baseline.median);
  assert.ok(result.baseline.usualHigh > result.baseline.median);
  assert.equal(result.deviation.unusual, false);
  assert.equal(result.latest.value, 71);
  assert.match(result.message, /close to your personal baseline/i);
});

test('baseline is the patient median, not a population reference range', () => {
  // Deliberately "low-normal" heart rates that are normal for this individual.
  const result = analyzeMetric(seriesOf('heartRate', [58, 59, 58, 60, 59, 58]), 'heartRate');
  assert.equal(result.baseline.median, 58.5);
  assert.equal(result.status, 'within_baseline');
  // The application reference range is still reported, clearly separated.
  assert.equal(result.applicationReferenceRange, '60-100 bpm');
});

// ---------------------------------------------------------------------------
// Hand-calculated robust z-score
//
// The formula is documented here independently of the implementation so the
// test fails if the code drifts away from the stated mathematics.
//
//   median        = middle value of the sorted series
//   MAD           = median of |value - median|
//   denominator   = max(MAD, metric.scaleFloor)          <- scaleFloor for systolic is 4
//   robust z      = 0.6745 * (value - median) / denominator
//
// Series: [118, 120, 119, 121, 120, 152]
//   sorted        : 118, 119, 120, 120, 121, 152  (6 values -> mean of the two middle)
//   median        : (120 + 120) / 2 = 120
//   deviations    : 2, 1, 0, 0, 1, 32 -> sorted 0, 0, 1, 1, 2, 32
//   MAD           : (1 + 1) / 2 = 1
//   denominator   : max(1, 4) = 4                       <- the floor applies here
//   absolute dev  : 152 - 120 = 32
//   robust z      : 0.6745 * 32 / 4 = 5.396 -> rounded to 5.4
//   flagged?      : |5.4| >= 3.5  AND  32 >= 8  -> yes
// ---------------------------------------------------------------------------
test('hand-calculated robust z-score matches the documented formula', () => {
  const series = [118, 120, 119, 121, 120, 152];
  const readings = series.map((value, index) => ({
    _id: `z-${index}`,
    systolic: value,
    recordedAt: new Date(Date.UTC(2026, 0, 1) + index * 86400000),
  }));

  const result = analyzeMetric(readings, 'systolic');

  // The intermediate values the derivation depends on.
  assert.equal(result.baseline.median, 120);
  assert.equal(result.baseline.medianAbsoluteDeviation, 1);
  assert.equal(result.baseline.scale, 4, 'systolic scaleFloor of 4 replaces the MAD of 1');
  assert.equal(result.baseline.usualLow, 116, 'median - 1.4826 * max(MAD, floor) = 120 - 4');
  assert.equal(result.baseline.usualHigh, 124);
  assert.equal(result.latest.value, 152);
  assert.equal(result.latest.absoluteDeviation, 32);

  // 0.6745 * 32 / 4 = 5.396, rounded to 2dp by the module.
  assert.equal(result.latest.robustZ, 5.4);
  assert.equal(result.status, 'unusual');
  assert.equal(result.deviation.episodeAnchorId, 'z-5');
});

test('the robust z-score is not inflated when the MAD is zero', () => {
  // Six identical readings give a MAD of exactly 0. Without the floor the
  // denominator would be 0 and the score infinite.
  const readings = [120, 120, 120, 120, 120, 152].map((value, index) => ({
    _id: `flat-${index}`,
    systolic: value,
    recordedAt: new Date(Date.UTC(2026, 0, 1) + index * 86400000),
  }));

  const result = analyzeMetric(readings, 'systolic');

  assert.equal(result.baseline.medianAbsoluteDeviation, 0);
  assert.equal(result.baseline.scale, 4, 'the scaleFloor keeps the denominator finite');
  // 0.6745 * 32 / 4 = 5.396 -> 5.4, identical to the MAD-of-1 case.
  assert.equal(result.latest.robustZ, 5.4);
  assert.ok(Number.isFinite(result.latest.robustZ));
  assert.equal(result.status, 'unusual');
});

test('both conditions must hold for a reading to be flagged', () => {
  // A large z-score with a small absolute change (8 mmHg systolic rule).
  const tiny = [120, 120, 120, 120, 120, 126];
  const readings = tiny.map((value, index) => ({
    _id: `tiny-${index}`,
    systolic: value,
    recordedAt: new Date(Date.UTC(2026, 0, 1) + index * 86400000),
  }));
  const result = analyzeMetric(readings, 'systolic');

  // 0.6745 * 6 / 4 = 1.01 -> below the 3.5 threshold as well.
  assert.equal(result.latest.robustZ, 1.01);
  assert.equal(result.deviation.unusual, false);
  assert.equal(result.status, 'within_baseline');
});

test('a clear upward departure above the baseline is flagged unusual', () => {
  const result = analyzeMetric(seriesOf('heartRate', [68, 70, 69, 71, 70, 69, 112]), 'heartRate');

  assert.equal(result.status, 'unusual');
  assert.equal(result.deviation.unusual, true);
  assert.equal(result.latest.direction, 'above');
  assert.ok(result.latest.robustZ >= 3.5);
  assert.ok(result.latest.absoluteDeviation >= 6);
  assert.match(result.message, /above your personal baseline/i);
  assert.match(result.message, /not a diagnosis/i);
});

test('a clear downward departure below the baseline is flagged unusual', () => {
  const result = analyzeMetric(seriesOf('spo2', [97, 98, 97, 98, 97, 89]), 'spo2');
  assert.equal(result.status, 'unusual');
  assert.equal(result.latest.direction, 'below');
  assert.match(result.message, /below your personal baseline/i);
});

test('a statistically large but trivial absolute change is not flagged', () => {
  // A very stable glucose series: MAD is 1, so a 5 mg/dL move is >3.5 robust z
  // but far below the 20 mg/dL floor that matters clinically.
  const result = analyzeMetric(seriesOf('glucose', [95, 96, 95, 96, 95, 100]), 'glucose');
  assert.equal(result.status, 'within_baseline');
  assert.equal(result.deviation.unusual, false);
});

test('a large absolute change with a wide spread is not flagged', () => {
  // Highly variable glucose: a 25 mg/dL move is normal *for this patient*.
  const result = analyzeMetric(
    seriesOf('glucose', [80, 150, 90, 160, 85, 140, 110]),
    'glucose'
  );
  assert.equal(result.status, 'within_baseline');
});

test('nearly identical values stay safe from divide-by-zero', () => {
  const result = analyzeMetric(seriesOf('systolic', [120, 120, 120, 120, 120, 121]), 'systolic');
  assert.ok(Number.isFinite(result.baseline.median));
  assert.ok(Number.isFinite(result.latest.robustZ), 'robust z must stay finite');
  assert.ok(result.baseline.scale > 0);
});

// --- recent trend -----------------------------------------------------------

test('recent trend reports direction from dated values', () => {
  const rising = analyzeMetric(seriesOf('systolic', [120, 122, 125, 128, 131, 134]), 'systolic');
  assert.equal(rising.recentTrend.direction, 'rising');
  assert.ok(rising.recentTrend.changePerDay > 0.5);

  const falling = analyzeMetric(seriesOf('spo2', [99, 98, 97, 96, 95, 94]), 'spo2');
  assert.equal(falling.recentTrend.direction, 'falling');

  const stable = analyzeMetric(seriesOf('heartRate', [70, 70, 70, 70, 70, 70]), 'heartRate');
  assert.equal(stable.recentTrend.direction, 'stable');
});

test('recent trend is unknown with too few points or no elapsed time', () => {
  assert.equal(recentTrendFor([{ value: 1, time: 0 }], { trendFloorPerDay: 1 }).direction, 'unknown');
  const sameTime = [0, 1, 2].map((v) => ({ value: 70 + v, time: START }));
  assert.equal(recentTrendFor(sameTime, { trendFloorPerDay: 1 }).direction, 'unknown');
});

// --- episode detection (repeated alerts) ------------------------------------

test('a single spike is a one-reading episode', () => {
  const result = analyzeMetric(seriesOf('heartRate', [68, 70, 69, 71, 70, 112]), 'heartRate');
  assert.equal(result.deviation.episodeLength, 1);
  assert.equal(result.deviation.anchorId ?? result.deviation.episodeAnchorId, 'reading-5');
});

test('an ongoing deviation keeps the same episode anchor as it continues', () => {
  // Three consecutive high readings after a stable baseline.
  const result = analyzeMetric(seriesOf('heartRate', [68, 70, 69, 71, 105, 108, 112]), 'heartRate');
  assert.equal(result.status, 'unusual');
  assert.equal(result.deviation.episodeLength, 3);
  // The anchor is the first reading of the episode, so deduplication keys stay
  // identical while the deviation persists.
  assert.equal(result.deviation.episodeAnchorId, 'reading-4');
});

test('the episode anchor changes once the deviation resolves and returns', () => {
  const first = analyzeMetric(seriesOf('heartRate', [68, 70, 69, 71, 112]), 'heartRate');
  const recovered = analyzeMetric(seriesOf('heartRate', [68, 70, 69, 71, 112, 70]), 'heartRate');
  const again = analyzeMetric(seriesOf('heartRate', [68, 70, 69, 71, 112, 70, 110]), 'heartRate');

  assert.equal(recovered.status, 'within_baseline');
  assert.equal(again.status, 'unusual');
  assert.notEqual(again.deviation.episodeAnchorId, first.deviation.episodeAnchorId);
  assert.equal(again.deviation.episodeLength, 1);
});

// --- multi-metric aggregate -------------------------------------------------

test('aggregate analysis covers the supported metrics and summarises them', () => {
  const readings = [];
  for (let index = 0; index < 6; index += 1) {
    readings.push({
      _id: `r-${index}`,
      recordedAt: new Date(START + index * day),
      systolic: 118 + index,
      diastolic: 76 + index,
      glucose: 95,
      heartRate: 70,
      spo2: 98,
    });
  }
  const analysis = analyzePersonalBaselines(readings);

  assert.equal(analysis.metrics.length, BASELINE_METRICS.length);
  assert.equal(analysis.summary.establishedBaselines, BASELINE_METRICS.length);
  assert.equal(analysis.summary.hasUnusualDeviation, false);
  assert.deepEqual(analysis.summary.unusualMetrics, []);
  assert.match(analysis.disclaimer, /not a disease diagnosis/i);
});

test('aggregate analysis flags only the metric that deviated', () => {
  const readings = [];
  for (let index = 0; index < 6; index += 1) {
    readings.push({
      _id: `r-${index}`,
      recordedAt: new Date(START + index * day),
      heartRate: 70,
      spo2: index === 5 ? 84 : 98,
    });
  }
  const analysis = analyzePersonalBaselines(readings);
  assert.deepEqual(analysis.summary.unusualMetrics, ['spo2']);
  assert.equal(analysis.summary.hasUnusualDeviation, true);
});

test('metrics with no data are reported as such and do not block others', () => {
  const analysis = analyzePersonalBaselines(seriesOf('heartRate', [70, 71, 72, 73, 74, 75]));
  const glucose = analysis.metrics.find((metric) => metric.metric === 'glucose');
  const heartRate = analysis.metrics.find((metric) => metric.metric === 'heartRate');
  assert.equal(glucose.status, 'no_reading');
  assert.ok(heartRate.baseline);
});

test('invalid input is handled without throwing', () => {
  for (const input of [null, undefined, [], 'not-an-array', 42]) {
    const analysis = analyzePersonalBaselines(input);
    assert.equal(analysis.summary.hasUnusualDeviation, false);
    assert.equal(analysis.metrics.length, BASELINE_METRICS.length);
  }
});

test('malformed reading objects inside a valid array are skipped', () => {
  const readings = [
    null,
    'nonsense',
    { recordedAt: new Date(START) },
    ...seriesOf('heartRate', [70, 71, 72, 73, 74]),
  ];
  const result = analyzeMetric(readings, 'heartRate');
  assert.equal(result.dataPoints, 5);
  assert.ok(result.baseline);
});

test('an unsupported metric is rejected explicitly', () => {
  assert.throws(() => analyzeMetric([], 'weight'), /Unsupported baseline metric/);
});
