/**
 * Alerts routes (protected).
 *
 *   GET  /api/alerts?limit=&severity=&unread=
 *   PUT  /api/alerts/read-all
 *   PUT  /api/alerts/:id/read
 */

const express = require('express');
const { listAlerts, markRead, markAllRead } = require('../controllers/alerts.controller');
const { protect, requireDatabase } = require('../middleware/auth');
const { validateQuery } = require('../middleware/validateRequest');
const { validateAlertsQuery } = require('../middleware/validators');

const router = express.Router();

router.get('/', validateQuery(validateAlertsQuery), requireDatabase, protect, listAlerts);
router.put('/read-all', requireDatabase, protect, markAllRead);
router.put('/:id/read', requireDatabase, protect, markRead);

module.exports = router;
