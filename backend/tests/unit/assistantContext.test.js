/**
 * Assistant health-context assembly.
 *
 * Covers two defects found in review:
 *   1. the controller read `systolicBP`/`diastolicBP`/`bloodSugar`/
 *      `oxygenSaturation`, none of which exist on the Vitals schema, so those
 *      values silently vanished from the model context;
 *   2. no personal-baseline information was offered at all.
 *
 * Only the two Mongoose models are stubbed; the real baseline module and the
 * real `summarizeDataUsed` are used, so the values under test are produced by
 * the same code that runs in production.
 */

const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const Module = require('node:module');

const BACKEND = path.resolve(__dirname, '../..');
const VITALS_MODEL = path.join(BACKEND, 'models/Vitals.js');
const PREDICTION_MODEL = path.join(BACKEND, 'models/Prediction.js');

const USER_ID = '64b000000000000000000001';
const DAY = 24 * 60 * 60 * 1000;
const START = Date.UTC(2026, 0, 1);

/**
 * Install stub models for the duration of `fn`, then restore the module cache.
 *
 * The restore must happen *after* the controller has been required, otherwise a
 * freshly required controller resolves the real Mongoose model and starts
 * buffering queries that never connect.
 */
async function withModelStubs({ readings = [], prediction = null } = {}, fn) {
  const resolvedVitals = require.resolve(VITALS_MODEL);
  const resolvedPrediction = require.resolve(PREDICTION_MODEL);
  const savedVitals = require.cache[resolvedVitals];
  const savedPrediction = require.cache[resolvedPrediction];

  // Mimic the Mongoose chain the controller uses: .sort().limit().lean()
  const chainFor = (result) => ({
    sort() { return this; },
    limit() { return this; },
    lean: async () => (Array.isArray(result) ? result.slice() : result),
  });

  require.cache[resolvedVitals] = {
    id: resolvedVitals,
    filename: resolvedVitals,
    loaded: true,
    exports: {
      findOne: () => chainFor(readings.length ? readings[readings.length - 1] : null),
      find: () => chainFor(readings),
    },
  };
  require.cache[resolvedPrediction] = {
    id: resolvedPrediction,
    filename: resolvedPrediction,
    loaded: true,
    exports: { findOne: () => chainFor(prediction) },
  };

  try {
    return await fn();
  } finally {
    if (savedVitals) require.cache[resolvedVitals] = savedVitals; else delete require.cache[resolvedVitals];
    if (savedPrediction) require.cache[resolvedPrediction] = savedPrediction; else delete require.cache[resolvedPrediction];
    delete require.cache[require.resolve(path.join(BACKEND, 'controllers/assistant.controller.js'))];
  }
}

/** Load the real controller against stubbed models. */
function loadControllerWith(options) {
  let controller;
  // Synchronous require inside the stub scope, then hand back the module.
  const done = withModelStubs(options, () => {
    const controllerPath = path.join(BACKEND, 'controllers/assistant.controller.js');
    delete require.cache[require.resolve(controllerPath)];
    controller = require(controllerPath);
    return null;
  });
  // withModelStubs is async but the body above is synchronous; the controller
  // reference is already captured, so awaiting is unnecessary.
  void done;
  return controller;
}

/** A realistic stored reading, shaped exactly like a Vitals document. */
function reading(index, overrides = {}) {
  return {
    _id: `reading-${index}`,
    user: USER_ID,
    recordedAt: new Date(START + index * DAY),
    systolic: 118,
    diastolic: 76,
    glucose: 98,
    heartRate: 72,
    spo2: 97,
    temperature: 98.6,
    symptoms: [],
    ...overrides,
  };
}

const { summarizeDataUsed } = require('../../services/assistantService');
const { analyzePersonalBaselines } = require('../../utils/personalBaseline');

// ---------------------------------------------------------------------------
// Task 1 — field mapping
// ---------------------------------------------------------------------------

test('all four corrected vitals fields reach the assistant context', async () => {
  const latest = reading(0, { systolic: 138, diastolic: 88, glucose: 143, spo2: 94 });
  const { loadRecentHealthContext } = loadControllerWith({ readings: [latest] });

  const context = await loadRecentHealthContext(USER_ID);

  assert.equal(context.latestVital.systolic, 138);
  assert.equal(context.latestVital.diastolic, 88);
  assert.equal(context.latestVital.glucose, 143);
  assert.equal(context.latestVital.spo2, 94);
  // Values that were already correct must keep working.
  assert.equal(context.latestVital.heartRate, 72);
  assert.equal(context.latestVital.temperature, 98.6);
});

test('the context no longer contains the misspelled field names', async () => {
  const { loadRecentHealthContext } = loadControllerWith({ readings: [reading(0)] });
  const { latestVital } = await loadRecentHealthContext(USER_ID);

  assert.equal('systolicBP' in latestVital, false);
  assert.equal('diastolicBP' in latestVital, false);
  assert.equal('bloodSugar' in latestVital, false);
  assert.equal('oxygenSaturation' in latestVital, false);
});

test('every recorded measurement survives JSON serialisation to the model', async () => {
  const latest = reading(0, { systolic: 138, diastolic: 88, glucose: 143, spo2: 94 });
  const { loadRecentHealthContext } = loadControllerWith({ readings: [latest] });

  const { latestVital } = await loadRecentHealthContext(USER_ID);
  // JSON.stringify drops undefined keys, which is exactly how the original bug
  // became invisible: the numbers never reached the prompt.
  const roundTripped = JSON.parse(JSON.stringify(latestVital));

  assert.deepEqual(
    { systolic: roundTripped.systolic, diastolic: roundTripped.diastolic, glucose: roundTripped.glucose, spo2: roundTripped.spo2 },
    { systolic: 138, diastolic: 88, glucose: 143, spo2: 94 }
  );
});

test('a reading without a measurement does not invent one', async () => {
  const sparse = reading(0, { glucose: undefined, spo2: undefined });
  const { loadRecentHealthContext } = loadControllerWith({ readings: [sparse] });

  const { latestVital } = await loadRecentHealthContext(USER_ID);
  assert.equal(latestVital.glucose, undefined);
  assert.equal(latestVital.spo2, undefined);
  assert.equal(latestVital.systolic, 118);
});

test('no readings yields a null vital block rather than an empty object', async () => {
  const { loadRecentHealthContext } = loadControllerWith({ readings: [] });
  const context = await loadRecentHealthContext(USER_ID);
  assert.equal(context.latestVital, null);
});

// ---------------------------------------------------------------------------
// Task 1 — dataUsed accuracy
// ---------------------------------------------------------------------------

test('dataUsed names the vitals record only when one exists', () => {
  const withVital = summarizeDataUsed({ latestVital: { systolic: 120 }, latestExperimentalPrediction: null });
  assert.ok(withVital.includes('Latest vital signs record'));

  const withoutVital = summarizeDataUsed({ latestVital: null, latestExperimentalPrediction: null });
  assert.deepEqual(withoutVital, []);
});

test('dataUsed reports the baseline only when baseline content was supplied', async () => {
  // Six readings: enough for a heart-rate/systolic baseline.
  const history = Array.from({ length: 6 }, (_, index) => reading(index));
  const { loadRecentHealthContext } = loadControllerWith({ readings: history });
  const context = await loadRecentHealthContext(USER_ID);

  const used = summarizeDataUsed(context);
  assert.ok(used.some((entry) => /personal baseline/i.test(entry)));
  assert.ok(used.some((entry) => /vital signs record/i.test(entry)));

  // Insufficient history: the metric is listed as insufficient, and the label
  // still appears because that fact is itself useful context.
  const sparse = loadControllerWith({ readings: [reading(0)] });
  const sparseContext = await sparse.loadRecentHealthContext(USER_ID);
  const sparseUsed = summarizeDataUsed(sparseContext);
  assert.ok(sparseUsed.some((entry) => /personal baseline/i.test(entry)));

  // No context at all: nothing is claimed.
  assert.deepEqual(summarizeDataUsed(null), []);
});

// ---------------------------------------------------------------------------
// Task 2 — personal baseline in the opt-in context
// ---------------------------------------------------------------------------

test('the baseline summary reports range, latest value and status', async () => {
  const history = [
    reading(0, { systolic: 118 }), reading(1, { systolic: 120 }),
    reading(2, { systolic: 119 }), reading(3, { systolic: 121 }),
    reading(4, { systolic: 120 }), reading(5, { systolic: 152 }),
  ];
  const { loadRecentHealthContext } = loadControllerWith({ readings: history });
  const { personalBaseline } = await loadRecentHealthContext(USER_ID);

  const systolic = personalBaseline.metrics.find((metric) => metric.metric === 'systolic');
  assert.ok(systolic, 'systolic baseline should be available after six readings');
  assert.equal(systolic.metric, 'systolic');
  assert.equal(systolic.latest, 152);
  assert.equal(systolic.usualLow, 116);
  assert.equal(systolic.usualHigh, 124);
  assert.equal(systolic.status, 'unusual');
  assert.equal(systolic.sampleCount, 6);
  assert.equal(systolic.unit, 'mmHg');
});

test('the baseline summary is labelled as application-tuned, not clinical', async () => {
  const history = Array.from({ length: 6 }, (_, index) => reading(index));
  const { loadRecentHealthContext } = loadControllerWith({ readings: history });
  const { personalBaseline } = await loadRecentHealthContext(USER_ID);

  assert.equal(personalBaseline.kind, 'application-tuned personal baseline');
  assert.match(personalBaseline.disclaimer, /not a clinical reference range/i);
  assert.match(personalBaseline.disclaimer, /not a diagnosis/i);
});

test('insufficient history is reported explicitly and never given a range', async () => {
  const { loadRecentHealthContext } = loadControllerWith({ readings: [reading(0), reading(1)] });
  const { personalBaseline } = await loadRecentHealthContext(USER_ID);

  assert.deepEqual(personalBaseline.metrics, []);
  const systolic = personalBaseline.insufficientData.find((metric) => metric.metric === 'systolic');
  assert.equal(systolic.status, 'insufficient_data');
  assert.equal(systolic.dataPoints, 2);
  assert.match(systolic.reason, /insufficient data/i);
  // Crucially: no invented range.
  assert.equal('usualLow' in systolic, false);
  assert.equal('usualHigh' in systolic, false);
});

test('a metric with no readings at all is distinguished from sparse history', async () => {
  // Readings carry no glucose at all.
  const history = Array.from({ length: 6 }, (_, index) => reading(index, { glucose: undefined }));
  const { loadRecentHealthContext } = loadControllerWith({ readings: history });
  const { personalBaseline } = await loadRecentHealthContext(USER_ID);

  const glucose = personalBaseline.insufficientData.find((metric) => metric.metric === 'glucose');
  assert.equal(glucose.status, 'no_reading');
  assert.match(glucose.reason, /no readings recorded/i);
});

test('the baseline is derived from the existing module, not a new algorithm', async () => {
  const history = Array.from({ length: 6 }, (_, index) => reading(index));
  const { loadRecentHealthContext } = loadControllerWith({ readings: history });
  const { personalBaseline } = await loadRecentHealthContext(USER_ID);

  // Recompute independently with the real module and compare.
  const expected = analyzePersonalBaselines(history);
  const expectedHr = expected.metrics.find((metric) => metric.metric === 'heartRate');
  const actualHr = personalBaseline.metrics.find((metric) => metric.metric === 'heartRate');

  assert.equal(actualHr.usualLow, expectedHr.baseline.usualLow);
  assert.equal(actualHr.usualHigh, expectedHr.baseline.usualHigh);
  assert.equal(actualHr.latest, expectedHr.latest.value);
});

test('an empty history produces no baseline block at all', async () => {
  const { loadRecentHealthContext } = loadControllerWith({ readings: [] });
  const context = await loadRecentHealthContext(USER_ID);
  assert.equal(context.personalBaseline, null);
});

// ---------------------------------------------------------------------------
// Consent gating — includeHealthContext: false
//
// The existing tests check `buildMessages` and `summarizeDataUsed` in
// isolation, so they cannot detect a fault in the controller's ternary (or in
// the context loader being reached when it should not be). These tests drive
// the real `chat` handler and capture exactly what would be sent to the model.
// ---------------------------------------------------------------------------

/**
 * Call the real `chat` controller handler with a fake req/res.
 * `asyncHandler` resolves asynchronously, so we resolve on the first response.
 */
function callChat(handler, body) {
  return new Promise((resolve, reject) => {
    const req = { body, user: { _id: USER_ID } };
    const res = { json: (payload) => resolve(payload) };
    handler(req, res, (error) => (error ? reject(error) : resolve(null)));
  });
}

/** Load the chat handler with both models stubbed and askAssistant captured. */
function loadChatWith(options) {
  const servicePath = require.resolve(path.join(BACKEND, 'services/assistantService.js'));
  const saved = require.cache[servicePath];
  const captured = [];

  const stubbedService = {
    id: servicePath,
    filename: servicePath,
    loaded: true,
    exports: {
      ...saved.exports,
      askAssistant: async (args) => {
        captured.push(args);
        return {
          available: true,
          fallback: false,
          reply: 'ok',
          healthContextIncluded: Boolean(args.healthContext),
          dataUsed: saved.exports.summarizeDataUsed(args.healthContext),
        };
      },
    },
  };

  let controller;
  withModelStubs(options, () => {
    require.cache[servicePath] = stubbedService;
    const controllerPath = path.join(BACKEND, 'controllers/assistant.controller.js');
    delete require.cache[require.resolve(controllerPath)];
    controller = require(controllerPath);
    return null;
  });
  // Restore the service for other suites.
  if (saved) require.cache[servicePath] = saved; else delete require.cache[servicePath];

  return { controller, captured };
}

test('includeHealthContext false sends no health context at all', async () => {
  const history = Array.from({ length: 6 }, (_, index) => reading(index));
  const { controller } = loadChatWith({ readings: history });

  const payload = await callChat(controller.chat, {
    message: 'What is HbA1c?',
    includeHealthContext: false,
  });

  assert.equal(payload.dataUsed.length, 0, 'no health data may be claimed');
  assert.equal(payload.healthContextIncluded, false);
});

test('includeHealthContext false excludes the personal baseline specifically', async () => {
  // Six readings are enough to establish a baseline, so if the gate were
  // missing the baseline summary would definitely be supplied.
  const history = Array.from({ length: 6 }, (_, index) => reading(index));
  const { controller } = loadChatWith({ readings: history });

  // First prove the data would otherwise be available.
  const loaderContext = await controller.loadRecentHealthContext(USER_ID);
  assert.ok(loaderContext.personalBaseline, 'precondition: a baseline exists for this history');
  assert.ok(loaderContext.personalBaseline.metrics.length > 0);

  const payload = await callChat(controller.chat, {
    message: 'How is my blood pressure trending?',
    includeHealthContext: false,
  });

  assert.ok(
    !payload.dataUsed.some((entry) => /baseline/i.test(entry)),
    `baseline must not be claimed, got: ${JSON.stringify(payload.dataUsed)}`
  );
});

test('the AI layer receives a null context when consent is not given', async () => {
  const history = Array.from({ length: 6 }, (_, index) => reading(index));
  const { controller, captured } = loadChatWith({ readings: history });

  await callChat(controller.chat, { message: 'Hello', includeHealthContext: false });

  assert.equal(captured.length, 1, 'askAssistant should be called once');
  assert.equal(captured[0].healthContext, null, 'context must be null, not an empty object');
});

test('the AI layer receives the full context when consent is given', async () => {
  const history = Array.from({ length: 6 }, (_, index) => reading(index));
  const { controller, captured } = loadChatWith({ readings: history });

  const payload = await callChat(controller.chat, {
    message: 'Explain my latest reading',
    includeHealthContext: true,
  });

  assert.equal(captured.length, 1);
  const context = captured[0].healthContext;
  assert.ok(context, 'context must be supplied when consent is given');
  assert.ok(context.latestVital, 'latest vital must be present');
  assert.equal(context.latestVital.systolic, 118);
  assert.ok(context.personalBaseline, 'baseline must be present');
  assert.ok(payload.dataUsed.some((entry) => /vital signs record/i.test(entry)));
  assert.ok(payload.dataUsed.some((entry) => /personal baseline/i.test(entry)));
});

test('omitting includeHealthContext entirely is treated as no consent', async () => {
  const { controller, captured } = loadChatWith({ readings: [reading(0)] });

  const payload = await callChat(controller.chat, { message: 'Hello' });

  assert.equal(captured[0].healthContext, null);
  assert.deepEqual(payload.dataUsed, []);
});
