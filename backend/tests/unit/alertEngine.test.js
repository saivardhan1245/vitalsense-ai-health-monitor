/** Alert persistence remains idempotent across retries and unique-index races. */

const test = require('node:test');
const assert = require('node:assert');
const { createAlertOnce } = require('../../services/alertEngine');

const USER_ID = '64b000000000000000000001';

function makeAlertModel({ race = false } = {}) {
  let stored = null;
  let findCalls = 0;
  let createCalls = 0;
  const filters = [];
  return {
    filters,
    get createCalls() { return createCalls; },
    get findCalls() { return findCalls; },
    findOne(filter) {
      filters.push(filter);
      return {
        lean: async () => {
          findCalls += 1;
          return stored;
        },
      };
    },
    async create(document) {
      createCalls += 1;
      if (race) {
        stored = { ...document, _id: 'existing-after-race' };
        const error = new Error('duplicate key');
        error.code = 11000;
        throw error;
      }
      stored = { ...document, _id: 'persisted-alert' };
      return { toJSON: () => stored };
    },
  };
}

const payload = {
  userId: USER_ID,
  type: 'abnormal_vital',
  severity: 'warning',
  message: 'Blood glucose is above the reference range.',
  meta: { field: 'glucose', value: 168 },
  dedupeKey: 'vital:reading-1:glucose',
};

test('creates one owner-scoped alert and emits only after persistence', async () => {
  const AlertModel = makeAlertModel();
  const emitted = [];
  const first = await createAlertOnce({ ...payload, AlertModel, emitHealthAlert: (...args) => emitted.push(args) });
  const retry = await createAlertOnce({ ...payload, AlertModel, emitHealthAlert: (...args) => emitted.push(args) });

  assert.equal(first.created, true);
  assert.equal(first.alert._id, 'persisted-alert');
  assert.deepEqual(first.alert.meta, { field: 'glucose', value: 168, dedupeKey: payload.dedupeKey });
  assert.equal(retry.created, false);
  assert.equal(AlertModel.createCalls, 1);
  assert.equal(AlertModel.filters[0].user, USER_ID);
  assert.equal(AlertModel.filters[0]['meta.dedupeKey'], payload.dedupeKey);
  assert.equal(emitted.length, 1);
  assert.deepEqual(emitted[0], [USER_ID, first.alert]);
});

test('recovers a concurrent duplicate-key insert by loading the winning alert', async () => {
  const AlertModel = makeAlertModel({ race: true });
  const emitted = [];
  const result = await createAlertOnce({ ...payload, AlertModel, emitHealthAlert: (alert) => emitted.push(alert) });

  assert.equal(result.created, false);
  assert.equal(result.alert._id, 'existing-after-race');
  assert.equal(AlertModel.createCalls, 1);
  assert.equal(AlertModel.findCalls, 2);
  assert.deepEqual(emitted, []);
});

test('requires both an alert owner and a deduplication key', async () => {
  await assert.rejects(createAlertOnce({ ...payload, userId: null }), /owner and dedupe key/);
  await assert.rejects(createAlertOnce({ ...payload, dedupeKey: '' }), /owner and dedupe key/);
});

// ---------------------------------------------------------------------------
// Personal baseline deviation alerts (Phase 2)
// ---------------------------------------------------------------------------

const { processPersonalBaselineDeviations } = require('../../services/alertEngine');

const day = 24 * 60 * 60 * 1000;
const START = Date.UTC(2026, 0, 1);

/**
 * Minimal in-memory stand-in for the Vitals and Alert collections.
 * `find` mimics the Mongoose chain used by the engine: .sort().limit().lean().
 */
function makeBaselineModels(readings, { user } = {}) {
  const alerts = [];
  const queries = [];
  const VitalsModel = {
    find(filter) {
      queries.push(filter);
      const filtered = readings.filter((r) => {
        if (filter.user !== undefined && String(r.user) !== String(filter.user)) return false;
        const bound = filter.recordedAt && filter.recordedAt.$lte;
        if (bound && new Date(r.recordedAt) > new Date(bound)) return false;
        return true;
      });
      const chain = {
        sort() { return chain; },
        limit(n) { chain._n = n; return chain; },
        lean: async () => filtered.slice().sort((a, b) => new Date(a.recordedAt) - new Date(b.recordedAt)).slice(-(chain._n || filtered.length)),
      };
      return chain;
    },
  };
  const AlertModel = {
    alerts,
    findOne(filter) {
      return {
        lean: async () => alerts.find((a) => a.user === filter.user && a.meta.dedupeKey === filter['meta.dedupeKey']) || null,
      };
    },
    async create(document) {
      const stored = { ...document, _id: `alert-${alerts.length + 1}` };
      alerts.push(stored);
      return { toJSON: () => stored };
    },
  };
  return { VitalsModel, AlertModel, queries, user };
}

function baselineReadings(user, heartRates, { start = START } = {}) {
  return heartRates.map((value, index) => ({
    _id: `r-${index}`,
    user,
    recordedAt: new Date(start + index * day),
    heartRate: value,
  }));
}

test('raises one baseline alert when a reading departs from the personal baseline', async () => {
  const user = USER_ID;
  const readings = baselineReadings(user, [68, 70, 69, 71, 70, 112]);
  const { VitalsModel, AlertModel } = makeBaselineModels(readings);
  const emitted = [];

  const result = await processPersonalBaselineDeviations({
    userId: user,
    reading: readings[readings.length - 1],
    emitHealthAlert: (...args) => emitted.push(args),
    VitalsModel,
    AlertModel,
  });

  assert.equal(result.alerts.length, 1);
  const alert = result.alerts[0];
  assert.equal(alert.type, 'personal_baseline_deviation');
  assert.equal(alert.meta.metric, 'heartRate');
  assert.equal(alert.meta.value, 112);
  assert.match(alert.message, /personal baseline/i);
  assert.match(alert.message, /not a diagnosis/i);
  assert.equal(emitted.length, 1);
  assert.equal(String(emitted[0][0]), user);
});

test('does not raise an alert while the deviation continues (no repeat alerts)', async () => {
  const user = USER_ID;
  const values = [68, 70, 69, 71, 105, 108, 112];
  const readings = baselineReadings(user, values);
  const { VitalsModel, AlertModel } = makeBaselineModels(readings);

  // First unusual reading starts the episode and alerts.
  const first = await processPersonalBaselineDeviations({
    userId: user,
    reading: readings[4],
    VitalsModel,
    AlertModel,
  });
  assert.equal(first.alerts.length, 1);

  // Subsequent readings inside the same episode must not alert again.
  const second = await processPersonalBaselineDeviations({
    userId: user,
    reading: readings[5],
    VitalsModel,
    AlertModel,
  });
  const third = await processPersonalBaselineDeviations({
    userId: user,
    reading: readings[6],
    VitalsModel,
    AlertModel,
  });
  assert.equal(second.alerts.length, 0);
  assert.equal(third.alerts.length, 0);
  assert.equal(AlertModel.alerts.length, 1, 'exactly one persisted alert for the episode');
});

test('a weight-only reading cannot re-raise an older baseline episode', async () => {
  const user = USER_ID;
  const readings = baselineReadings(user, [68, 70, 69, 71, 70, 112]);

  // A later reading arrives that carries no heart rate at all (weight only).
  readings.push({
    _id: 'r-weight',
    user,
    recordedAt: new Date(START + readings.length * day),
    weight: 70,
  });

  const { VitalsModel, AlertModel } = makeBaselineModels(readings);

  // The episode belongs to the 112 bpm reading, not to the weight entry.
  const result = await processPersonalBaselineDeviations({
    userId: user,
    reading: readings[readings.length - 1],
    VitalsModel,
    AlertModel,
  });

  assert.equal(result.alerts.length, 0, 'saving a weight reading must not raise a heart-rate alert');
  assert.equal(AlertModel.alerts.length, 0);
});

test('the first unusual reading raises exactly one alert for its own episode', async () => {
  const user = USER_ID;
  const readings = baselineReadings(user, [68, 70, 69, 71, 70, 112]);
  const { VitalsModel, AlertModel } = makeBaselineModels(readings);

  const result = await processPersonalBaselineDeviations({
    userId: user,
    reading: readings[5],
    VitalsModel,
    AlertModel,
  });

  assert.equal(result.alerts.length, 1);
  assert.equal(AlertModel.alerts.length, 1);
  assert.equal(AlertModel.alerts[0].meta.readingId, 'r-5');
  // The dedupe key is anchored to the reading that started the episode.
  assert.match(AlertModel.alerts[0].meta.dedupeKey, /^baseline:heartRate:r-5$/);
});

test('an older unusual reading cannot raise an alert when a newer one is saved', async () => {
  const user = USER_ID;
  const readings = baselineReadings(user, [68, 70, 69, 71, 70, 112]);

  // Second reading of the same, ongoing episode.
  readings.push({ _id: 'r-6', user, recordedAt: new Date(START + 6 * day), heartRate: 115 });
  const { VitalsModel, AlertModel } = makeBaselineModels(readings);

  const result = await processPersonalBaselineDeviations({
    userId: user,
    reading: readings[6],
    VitalsModel,
    AlertModel,
  });

  assert.equal(result.alerts.length, 0);
  assert.equal(AlertModel.alerts.length, 0);
});

test('no baseline alert is raised with insufficient history', async () => {
  const user = USER_ID;
  const readings = baselineReadings(user, [70, 71, 140]);
  const { VitalsModel, AlertModel } = makeBaselineModels(readings);

  const result = await processPersonalBaselineDeviations({
    userId: user,
    reading: readings[2],
    VitalsModel,
    AlertModel,
  });
  assert.equal(result.alerts.length, 0);
  assert.equal(AlertModel.alerts.length, 0);
});

test('no baseline alert is raised for a reading inside the personal baseline', async () => {
  const user = USER_ID;
  const readings = baselineReadings(user, [70, 72, 71, 73, 72, 71]);
  const { VitalsModel, AlertModel } = makeBaselineModels(readings);

  const result = await processPersonalBaselineDeviations({
    userId: user,
    reading: readings[5],
    VitalsModel,
    AlertModel,
  });
  assert.equal(result.alerts.length, 0);
});

test('baseline analysis is scoped to the requesting patient only', async () => {
  const other = '64b000000000000000000002';
  // Patient A has a stable baseline; patient B's readings are wildly different.
  const readings = [
    ...baselineReadings(USER_ID, [70, 71, 70, 72, 71, 70]),
    ...baselineReadings(other, [120, 125, 118, 130, 122, 128]),
  ];
  const { VitalsModel, AlertModel, queries } = makeBaselineModels(readings);

  const result = await processPersonalBaselineDeviations({
    userId: USER_ID,
    reading: readings[5],
    VitalsModel,
    AlertModel,
  });

  // The query must be owner-scoped.
  assert.equal(queries[0].user, USER_ID);
  // Patient A's own stable reading is not unusual; B's values never entered the
  // calculation, so no alert can be derived from them.
  assert.equal(result.alerts.length, 0);
});

test('a deviation that resolves and recurs raises a fresh alert', async () => {
  const user = USER_ID;
  const readings = baselineReadings(user, [68, 70, 69, 71, 112, 70, 110]);
  const { VitalsModel, AlertModel } = makeBaselineModels(readings);

  const first = await processPersonalBaselineDeviations({ userId: user, reading: readings[4], VitalsModel, AlertModel });
  const middle = await processPersonalBaselineDeviations({ userId: user, reading: readings[5], VitalsModel, AlertModel });
  const again = await processPersonalBaselineDeviations({ userId: user, reading: readings[6], VitalsModel, AlertModel });

  assert.equal(first.alerts.length, 1);
  assert.equal(middle.alerts.length, 0);
  assert.equal(again.alerts.length, 1, 'a new episode warrants a new alert');
  assert.equal(AlertModel.alerts.length, 2);
});

test('a persisted reading is required', async () => {
  await assert.rejects(processPersonalBaselineDeviations({ userId: USER_ID, reading: null }), /persisted vitals reading/);
});
