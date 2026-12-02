/** Reminder schedule validation and cron slot calculations. */

const test = require('node:test');
const assert = require('node:assert');
const Reminder = require('../../models/Reminder');
const {
  validateReminderCreate,
  validateReminderUpdate,
  validateReminderListQuery,
  validateDoseMark,
} = require('../../middleware/phase3Validators');
const {
  dueSlotsForReminder,
  isReminderActiveForSlot,
  isDoseExpired,
  processReminderTick,
  createReminderScheduler,
} = require('../../services/reminderScheduler');

function expectBadRequest(fn) {
  assert.throws(fn, (error) => error.statusCode === 400);
}

const USER_ID = '64b000000000000000000001';

test('create validator enforces schedule frequency and normalizes times and dates', () => {
  const input = validateReminderCreate({
    medicineName: 'Medication A',
    dosage: '1 tablet',
    frequency: 'twice_daily',
    reminderTimes: ['20:00', '08:00', '08:00'],
    startDate: '2026-12-01',
    endDate: '2026-12-31',
    user: 'attacker',
    active: false,
  });
  assert.deepEqual(input.reminderTimes, ['08:00', '20:00']);
  assert.equal(input.active, true);
  assert.equal('user' in input, false);
  assert.equal(input.startDate.getHours(), 0);
  assert.equal(input.endDate.getHours(), 0);
  expectBadRequest(() => validateReminderCreate({ medicineName: 'A', dosage: '1', frequency: 'twice_daily', reminderTimes: ['08:00'], startDate: '2026-12-01' }));
  expectBadRequest(() => validateReminderCreate({ medicineName: 'A', dosage: '1', frequency: 'once_daily', reminderTimes: ['25:00'], startDate: '2026-12-01' }));
  expectBadRequest(() => validateReminderCreate({ medicineName: 'A', dosage: '1', frequency: 'once_daily', reminderTimes: ['08:00'], startDate: '2026-12-02', endDate: '2026-12-01' }));
});

test('as-needed reminders have no fixed slots and are excluded by cron logic', () => {
  const input = validateReminderCreate({ medicineName: 'Medication B', dosage: 'as directed', frequency: 'as_needed', startDate: '2026-12-01' });
  assert.deepEqual(input.reminderTimes, []);
  const reminder = { ...input, user: USER_ID, active: true };
  assert.deepEqual(dueSlotsForReminder(reminder, new Date(2026, 11, 1, 8, 0)), []);
  assert.ok(new Reminder({ ...reminder, user: USER_ID }).validateSync() === undefined);
});

test('update and dose validators whitelist fields and reject invalid transitions', () => {
  const patch = validateReminderUpdate({ medicineName: 'New name', active: false, user: 'attacker' });
  assert.deepEqual(patch, { medicineName: 'New name', active: false });
  expectBadRequest(() => validateReminderUpdate({ frequency: 'three_times_daily' }));
  assert.equal(validateReminderListQuery({ active: 'false' }).active, false);
  expectBadRequest(() => validateReminderListQuery({ active: 'sometimes' }));
  assert.equal(validateDoseMark({ scheduledFor: '2026-12-01T08:00:00.000Z', status: 'taken' }).status, 'taken');
  expectBadRequest(() => validateDoseMark({ scheduledFor: '2026-12-01T08:00:00.000Z', status: 'pending' }));
});

test('Mongoose reminder schema enforces frequency slot count and end-date order', () => {
  const base = {
    user: USER_ID,
    medicineName: 'Medication A',
    dosage: '1 tablet',
    frequency: 'once_daily',
    reminderTimes: ['08:00'],
    startDate: new Date('2026-12-02T00:00:00.000Z'),
  };
  assert.equal(new Reminder(base).validateSync(), undefined);
  assert.ok(new Reminder({ ...base, reminderTimes: ['08:00', '20:00'] }).validateSync().errors.reminderTimes);
  assert.ok(new Reminder({ ...base, endDate: new Date('2026-12-01T00:00:00.000Z') }).validateSync().errors.endDate);
});

test('cron due slots are local-time, bounded, date-aware, and idempotently addressable', () => {
  const now = new Date(2026, 11, 1, 8, 0, 42);
  const reminder = {
    active: true,
    frequency: 'once_daily',
    reminderTimes: ['07:59', '08:00'],
    startDate: new Date(2026, 11, 1, 0, 0),
    endDate: null,
  };
  const slots = dueSlotsForReminder(reminder, now, 1);
  assert.equal(slots.length, 2);
  assert.equal(slots[0].getMinutes(), 0);
  assert.equal(slots[1].getMinutes(), 59);
  assert.equal(isReminderActiveForSlot({ ...reminder, active: false }, slots[0]), false);
  assert.equal(isReminderActiveForSlot({ ...reminder, frequency: 'as_needed' }, slots[0]), false);
  assert.equal(isReminderActiveForSlot({ ...reminder, startDate: new Date(2026, 11, 2) }, slots[0]), false);
  assert.equal(isReminderActiveForSlot({ ...reminder, endDate: new Date(2026, 10, 30) }, slots[0]), false);
});

test('scheduler includes a reminder through its inclusive local end date', async () => {
  const now = new Date(2026, 11, 1, 8, 0, 30);
  const reminder = {
    _id: 'reminder-1',
    user: USER_ID,
    medicineName: 'Medication A',
    dosage: '1 tablet',
    frequency: 'once_daily',
    reminderTimes: ['08:00'],
    startDate: new Date(2026, 11, 1, 0, 0),
    endDate: new Date(2026, 11, 1, 0, 0),
    active: true,
    history: [],
  };
  let query;
  const updates = [];
  const alerts = [];
  const model = {
    find(filter) {
      query = filter;
      return {
        select() { return this; },
        sort() { return this; },
        limit() { return this; },
        lean: async () => [reminder],
      };
    },
    async updateOne(filter, update, options) {
      updates.push({ filter, update, options });
      return { modifiedCount: 1 };
    },
    async updateMany() { return { modifiedCount: 0 }; },
  };

  const result = await processReminderTick({
    now,
    ReminderModel: model,
    connected: () => true,
    alertProcessor: async (event) => alerts.push(event),
  });

  assert.equal(query.$or[0].$or[1].endDate.$gte.getTime(), new Date(2026, 11, 1, 0, 0).getTime());
  assert.equal(result.scheduled, 1);
  assert.equal(updates.length, 1);
  assert.equal(updates[0].filter['history.scheduledFor'].$ne.getTime(), new Date(2026, 11, 1, 8, 0).getTime());
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].scheduledFor.getHours(), 8);
});

test('scheduler marks overdue pending doses missed even after a reminder is deactivated', async () => {
  const now = new Date(2026, 11, 1, 10, 0);
  const scheduledFor = new Date(now.getTime() - 3 * 60 * 60 * 1000);
  const reminder = {
    _id: 'reminder-inactive',
    user: USER_ID,
    medicineName: 'Medication A',
    dosage: '1 tablet',
    frequency: 'once_daily',
    reminderTimes: ['08:00'],
    startDate: new Date(2026, 10, 1),
    endDate: new Date(2026, 10, 30),
    active: false,
    history: [{ scheduledFor, status: 'pending', markedAt: null }],
  };
  let query;
  const updates = [];
  const alerts = [];
  const model = {
    find(filter) {
      query = filter;
      return {
        select() { return this; },
        sort() { return this; },
        limit() { return this; },
        lean: async () => [reminder],
      };
    },
    async updateOne(filter, update, options) {
      updates.push({ filter, update, options });
      return { modifiedCount: 1 };
    },
    async updateMany() { return { modifiedCount: 0 }; },
  };

  const result = await processReminderTick({
    now,
    ReminderModel: model,
    connected: () => true,
    alertProcessor: async (event) => alerts.push(event),
  });

  assert.ok(query.$or[1].history.$elemMatch.scheduledFor.$lte instanceof Date);
  assert.equal(query.$or[1].history.$elemMatch.scheduledFor.$lte.getTime(), now.getTime() - 2 * 60 * 60 * 1000);
  assert.equal(result.scheduled, 0);
  assert.equal(result.missed, 1);
  assert.equal(updates.length, 1);
  assert.equal(updates[0].update.$set['history.$[dose].status'], 'missed');
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].missed, true);
});

test('pending doses expire only after the configured grace interval', () => {
  const now = new Date(2026, 11, 1, 10, 0);
  assert.equal(isDoseExpired({ status: 'pending', scheduledFor: new Date(now.getTime() - 3 * 60 * 60 * 1000) }, now), true);
  assert.equal(isDoseExpired({ status: 'pending', scheduledFor: new Date(now.getTime() - 30 * 60 * 1000) }, now), false);
  assert.equal(isDoseExpired({ status: 'taken', scheduledFor: new Date(now.getTime() - 3 * 60 * 60 * 1000) }, now), false);
});

test('scheduler can be started/stopped and run once without an overlapping tick', async () => {
  let callback;
  let stopped = false;
  const schedule = (expression, task) => {
    assert.equal(expression, '* * * * *');
    callback = task;
    return { stop() { stopped = true; } };
  };
  let release;
  const processTick = () => new Promise((resolve) => { release = resolve; });
  const scheduler = createReminderScheduler({ scheduler: { schedule }, processTick });
  scheduler.start();
  const first = scheduler.runOnce(new Date());
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(await scheduler.runOnce(new Date()), { skipped: 'already_running', scheduled: 0, missed: 0, checked: 0 });
  release({ skipped: null, checked: 1, scheduled: 0, missed: 0 });
  assert.equal((await first).checked, 1);
  scheduler.stop();
  assert.equal(stopped, true);
  assert.equal(typeof callback, 'function');
});
