/** Patient-scoped reminder schedules and dose history. */

const express = require('express');
const {
  createReminder,
  listReminders,
  getReminder,
  updateReminder,
  deactivateReminder,
  markDose,
} = require('../controllers/reminders.controller');
const { requireDatabase, protect } = require('../middleware/auth');
const { validateBody, validateQuery } = require('../middleware/validateRequest');
const {
  validateReminderCreate,
  validateReminderUpdate,
  validateReminderListQuery,
  validateDoseMark,
} = require('../middleware/phase3Validators');

const router = express.Router();

router.get('/', validateQuery(validateReminderListQuery), requireDatabase, protect, listReminders);
router.post('/', validateBody(validateReminderCreate), requireDatabase, protect, createReminder);
router.post('/:id/doses', validateBody(validateDoseMark), requireDatabase, protect, markDose);
router.get('/:id', requireDatabase, protect, getReminder);
router.put('/:id', validateBody(validateReminderUpdate), requireDatabase, protect, updateReminder);
// Soft-deactivation preserves the patient's dose history.
router.delete('/:id', requireDatabase, protect, deactivateReminder);

module.exports = router;
