/**
 * Minute scheduler for medicine reminders.
 *
 * The scheduler uses the server's local timezone consistently with API date
 * normalization. A one-minute catch-up window makes a late cron tick or brief
 * restart idempotently recover the immediately preceding slot. Older missed
 * jobs are not backfilled with fabricated notifications.
 */

const cron = require('node-cron');
const Reminder = require('../models/Reminder');
const { isDatabaseConnected } = require('../config/db');
const { processReminderAlert } = require('./alertEngine');

const CATCH_UP_MINUTES = 1;
const MISSED_AFTER_MS = 2 * 60 * 60 * 1000;
const MAX_ACTIVE_REMINDERS_PER_TICK = 1000;

function floorLocalMinute(value) {
  const date = new Date(value);
  date.setSeconds(0, 0);
  return date;
}

function formatLocalTime(value) {
  const date = new Date(value);
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

function startOfLocalDay(value) {
  const date = new Date(value);
  date.setHours(0, 0, 0, 0);
  return date;
}

function endOfLocalDay(value) {
  const date = new Date(value);
  date.setHours(23, 59, 59, 999);
  return date;
}

function isReminderActiveForSlot(reminder, slot) {
  if (!reminder || reminder.active === false || reminder.frequency === 'as_needed' || !Array.isArray(reminder.reminderTimes)) {
    return false;
  }
  const scheduled = new Date(slot);
  const startDate = reminder.startDate ? startOfLocalDay(reminder.startDate) : null;
  const endDate = reminder.endDate ? startOfLocalDay(reminder.endDate) : null;
  const scheduledDay = startOfLocalDay(scheduled);
  if (!Number.isFinite(scheduled.getTime()) || !startDate || scheduledDay < startDate) return false;
  if (endDate && scheduledDay > endDate) return false;
  return reminder.reminderTimes.includes(formatLocalTime(scheduled));
}

function dueSlotsForReminder(reminder, now, catchUpMinutes = CATCH_UP_MINUTES) {
  const currentMinute = floorLocalMinute(now);
  const slots = [];
  for (let offset = 0; offset <= catchUpMinutes; offset += 1) {
    const slot = new Date(currentMinute.getTime() - offset * 60_000);
    if (isReminderActiveForSlot(reminder, slot)) slots.push(slot);
  }
  return slots;
}

function isDoseExpired(entry, now, graceMs = MISSED_AFTER_MS) {
  return Boolean(
    entry &&
      entry.status === 'pending' &&
      entry.scheduledFor &&
      new Date(entry.scheduledFor).getTime() <= new Date(now).getTime() - graceMs
  );
}

async function processReminderTick({
  now = new Date(),
  ReminderModel = Reminder,
  connected = isDatabaseConnected,
  emitHealthAlert,
  alertProcessor = processReminderAlert,
  catchUpMinutes = CATCH_UP_MINUTES,
  missedAfterMs = MISSED_AFTER_MS,
}) {
  if (!connected()) return { skipped: 'database_unavailable', scheduled: 0, missed: 0, checked: 0 };

  const tickTime = new Date(now);
  const todayStart = startOfLocalDay(tickTime);
  const todayEnd = endOfLocalDay(tickTime);
  const missedCutoff = new Date(tickTime.getTime() - missedAfterMs);
  const reminders = await ReminderModel.find({
    $or: [
      {
        active: true,
        startDate: { $lte: todayEnd },
        // API dates are normalized to local midnight. Compare against
        // todayStart, not the current minute, so the end date is inclusive.
        $or: [{ endDate: null }, { endDate: { $gte: todayStart } }],
      },
      // Still finalize pending doses if their reminder was deactivated or
      // its end date passed before this cron worker got a chance to run.
      { history: { $elemMatch: { status: 'pending', scheduledFor: { $lte: missedCutoff } } } },
    ],
  })
    .select('user medicineName dosage frequency reminderTimes startDate endDate active history')
    .sort({ _id: 1 })
    .limit(MAX_ACTIVE_REMINDERS_PER_TICK)
    .lean();

  let scheduled = 0;
  let missed = 0;
  for (const reminder of reminders) {
    const userId = String(reminder.user);

    for (const slot of dueSlotsForReminder(reminder, tickTime, catchUpMinutes)) {
      // The query is re-evaluated atomically by MongoDB, so simultaneous cron
      // workers cannot append the same dose twice.
      const inserted = await ReminderModel.updateOne(
        {
          _id: reminder._id,
          user: reminder.user,
          active: true,
          'history.scheduledFor': { $ne: slot },
        },
        { $push: { history: { scheduledFor: slot, status: 'pending', markedAt: null } } },
        { runValidators: true }
      );
      if ((inserted.modifiedCount || 0) > 0) scheduled += 1;
      // Alert writes are idempotent. Retry them on the next tick if an earlier
      // notification failed after the pending dose was persisted.
      await alertProcessor({ reminder, scheduledFor: slot, userId, emitHealthAlert });
    }

    const expired = (reminder.history || []).filter((entry) => isDoseExpired(entry, tickTime, missedAfterMs));
    for (const entry of expired) {
      const scheduledFor = new Date(entry.scheduledFor);
      const updated = await ReminderModel.updateOne(
        {
          _id: reminder._id,
          user: reminder.user,
          history: { $elemMatch: { scheduledFor, status: 'pending' } },
        },
        { $set: { 'history.$[dose].status': 'missed', 'history.$[dose].markedAt': tickTime } },
        {
          arrayFilters: [{ 'dose.scheduledFor': scheduledFor, 'dose.status': 'pending' }],
          runValidators: true,
        }
      );
      if ((updated.modifiedCount || 0) > 0) {
        missed += 1;
        await alertProcessor({ reminder, scheduledFor, userId, missed: true, emitHealthAlert });
      }
    }
  }

  await ReminderModel.updateMany(
    { active: true, endDate: { $ne: null, $lt: todayStart } },
    { $set: { active: false } }
  );

  return { skipped: null, checked: reminders.length, scheduled, missed };
}

function createReminderScheduler({
  emitHealthAlert,
  logger = console,
  scheduler = cron,
  processTick = processReminderTick,
} = {}) {
  let task = null;
  let running = false;

  async function runOnce(now = new Date()) {
    if (running) return { skipped: 'already_running', scheduled: 0, missed: 0, checked: 0 };
    running = true;
    try {
      return await processTick({ now, emitHealthAlert });
    } finally {
      running = false;
    }
  }

  function start() {
    if (task) return task;
    task = scheduler.schedule('* * * * *', () => {
      runOnce().catch((error) => {
        logger.error?.(`[reminders] Scheduler tick failed: ${error.message}`);
      });
    });
    return task;
  }

  function stop() {
    if (!task) return;
    task.stop();
    task = null;
  }

  return { start, stop, runOnce, get running() { return running; } };
}

module.exports = {
  CATCH_UP_MINUTES,
  MISSED_AFTER_MS,
  floorLocalMinute,
  formatLocalTime,
  startOfLocalDay,
  endOfLocalDay,
  isReminderActiveForSlot,
  dueSlotsForReminder,
  isDoseExpired,
  processReminderTick,
  createReminderScheduler,
};
