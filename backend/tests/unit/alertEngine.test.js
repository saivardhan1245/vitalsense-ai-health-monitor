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
