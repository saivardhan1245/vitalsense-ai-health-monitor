/** Patient-scoped medicine reminder CRUD and dose-history actions. */

const Reminder = require('../models/Reminder');
const { LIMITS } = require('../config/constants');
const { isValidObjectId } = require('../utils/objectId');
const ApiError = require('../utils/ApiError');
const asyncHandler = require('../utils/asyncHandler');

function startOfLocalDay(value) {
  const date = new Date(value);
  date.setHours(0, 0, 0, 0);
  return date;
}

function atLocalTime(day, time) {
  const [hours, minutes] = time.split(':').map(Number);
  const slot = new Date(day);
  slot.setHours(hours, minutes, 0, 0);
  return slot;
}

function nextScheduledFor(reminder, now = new Date()) {
  if (!reminder.active || reminder.frequency === 'as_needed' || !reminder.reminderTimes?.length) return null;
  const firstDay = startOfLocalDay(new Date(Math.max(new Date(now).getTime(), new Date(reminder.startDate).getTime())));
  const endDay = reminder.endDate ? startOfLocalDay(reminder.endDate) : null;
  for (let offset = 0; offset <= 366; offset += 1) {
    const day = new Date(firstDay);
    day.setDate(day.getDate() + offset);
    if (endDay && day > endDay) return null;
    for (const time of reminder.reminderTimes) {
      const slot = atLocalTime(day, time);
      if (slot < now) continue;
      const alreadyRecorded = (reminder.history || []).some((entry) => new Date(entry.scheduledFor).getTime() === slot.getTime());
      if (!alreadyRecorded) return slot.toISOString();
    }
  }
  return null;
}

function decorateReminder(reminder, now = new Date()) {
  const source = typeof reminder?.toObject === 'function' ? reminder.toObject() : { ...reminder };
  const history = Array.isArray(source.history) ? source.history : [];
  const lastDose = history.reduce((latest, entry) => {
    if (!latest || new Date(entry.scheduledFor) > new Date(latest.scheduledFor)) return entry;
    return latest;
  }, null);
  return { ...source, lastDose, nextScheduledFor: nextScheduledFor(source, now) };
}

async function findOwnedReminder(id, userId) {
  if (!isValidObjectId(id)) {
    throw ApiError.badRequest('Invalid reminder identifier.', [
      { field: 'id', message: 'The reminder id must be a valid identifier.' },
    ]);
  }
  const reminder = await Reminder.findOne({ _id: id, user: userId });
  if (!reminder) throw ApiError.notFound('Reminder not found.');
  return reminder;
}

const createReminder = asyncHandler(async function createReminder(req, res) {
  const reminder = await Reminder.create({ ...req.body, user: req.user.id });
  res.status(201).json({ reminder: decorateReminder(reminder) });
});

const listReminders = asyncHandler(async function listReminders(req, res) {
  const { limit, active } = req.validatedQuery;
  const filter = { user: req.user.id };
  if (active !== null) filter.active = active;
  const reminders = await Reminder.find(filter)
    .sort({ active: -1, startDate: -1, createdAt: -1 })
    .limit(Math.min(limit, LIMITS.remindersMax))
    .lean();
  const now = new Date();
  res.json({ reminders: reminders.map((item) => decorateReminder(item, now)), count: reminders.length, limit });
});

const getReminder = asyncHandler(async function getReminder(req, res) {
  const reminder = await findOwnedReminder(req.params.id, req.user.id);
  res.json({ reminder: decorateReminder(reminder) });
});

const updateReminder = asyncHandler(async function updateReminder(req, res) {
  const reminder = await findOwnedReminder(req.params.id, req.user.id);
  reminder.set(req.body);
  if (reminder.startDate && reminder.endDate && reminder.endDate < reminder.startDate) {
    throw ApiError.badRequest('Reminder update failed validation.', [
      { field: 'endDate', message: 'End date must be on or after the start date.' },
    ]);
  }
  await reminder.save();
  res.json({ reminder: decorateReminder(reminder), updatedFields: Object.keys(req.body) });
});

const deactivateReminder = asyncHandler(async function deactivateReminder(req, res) {
  const reminder = await findOwnedReminder(req.params.id, req.user.id);
  reminder.active = false;
  await reminder.save();
  res.json({ deactivated: true, reminder: decorateReminder(reminder) });
});

const markDose = asyncHandler(async function markDose(req, res) {
  const reminder = await findOwnedReminder(req.params.id, req.user.id);
  const scheduledFor = new Date(req.body.scheduledFor);
  const scheduledTime = scheduledFor.getTime();
  const markedAt = new Date();

  // The pending-state predicate makes finalization atomic: two concurrent
  // clients cannot overwrite each other's taken/missed result.
  const updated = await Reminder.findOneAndUpdate(
    {
      _id: reminder._id,
      user: req.user.id,
      history: { $elemMatch: { scheduledFor, status: 'pending' } },
    },
    {
      $set: {
        'history.$[dose].status': req.body.status,
        'history.$[dose].markedAt': markedAt,
      },
    },
    {
      new: true,
      runValidators: true,
      arrayFilters: [{ 'dose.scheduledFor': scheduledFor, 'dose.status': 'pending' }],
    }
  );

  if (!updated) {
    const current = await Reminder.findOne({ _id: reminder._id, user: req.user.id }).select('history').lean();
    if (!current) throw ApiError.notFound('Reminder not found.');
    const dose = (current.history || []).find((entry) => new Date(entry.scheduledFor).getTime() === scheduledTime);
    if (!dose) throw ApiError.notFound('Scheduled dose not found.');
    throw ApiError.conflict('This dose already has a final status.', [
      { field: 'status', message: `The dose is already marked ${dose.status}.` },
    ]);
  }

  const dose = updated.history.find((entry) => new Date(entry.scheduledFor).getTime() === scheduledTime);
  res.json({ reminder: decorateReminder(updated), dose: dose.toObject ? dose.toObject() : dose });
});

module.exports = {
  nextScheduledFor,
  decorateReminder,
  createReminder,
  listReminders,
  getReminder,
  updateReminder,
  deactivateReminder,
  markDose,
};
