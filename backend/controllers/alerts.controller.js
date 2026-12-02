/**
 * Alerts controller: list, mark one as read, mark all as read.
 *
 * Alerts are raised by the alert engine and the reminder cron job; this
 * controller only reads and updates them, always scoped to the authenticated
 * patient.
 */

const Alert = require('../models/Alert');
const { isValidObjectId } = require('../utils/objectId');
const ApiError = require('../utils/ApiError');
const asyncHandler = require('../utils/asyncHandler');

const listAlerts = asyncHandler(async function listAlerts(req, res) {
  const { limit, severity, unread } = req.validatedQuery;

  const filter = { user: req.user.id };
  if (severity) filter.severity = severity;
  if (unread) filter.read = false;

  const [alerts, unreadCount, totalCount] = await Promise.all([
    Alert.find(filter).sort({ createdAt: -1, _id: -1 }).limit(limit).lean(),
    Alert.countDocuments({ user: req.user.id, read: false }),
    Alert.countDocuments({ user: req.user.id }),
  ]);

  res.json({
    alerts,
    count: alerts.length,
    unreadCount,
    totalCount,
    filters: { severity: severity || 'all', unreadOnly: unread },
    note: 'Alerts are decision-support notifications and do not establish a diagnosis.',
  });
});

const markRead = asyncHandler(async function markRead(req, res) {
  const { id } = req.params;

  if (!isValidObjectId(id)) {
    throw ApiError.badRequest('Invalid alert identifier.', [
      { field: 'id', message: 'The alert id must be a valid identifier.' },
    ]);
  }

  const alert = await Alert.findOneAndUpdate({ _id: id, user: req.user.id }, { read: true }, { new: true }).lean();

  // A missing *or foreign* alert returns the same 404: no cross-patient leaks.
  if (!alert) {
    throw ApiError.notFound('Alert not found.');
  }

  res.json({
    alert,
    unreadCount: await Alert.countDocuments({ user: req.user.id, read: false }),
  });
});

const markAllRead = asyncHandler(async function markAllRead(req, res) {
  const result = await Alert.updateMany({ user: req.user.id, read: false }, { read: true });

  res.json({
    modifiedCount: result.modifiedCount || 0,
    matchedCount: result.matchedCount || 0,
    unreadCount: 0,
  });
});

module.exports = { listAlerts, markRead, markAllRead };
