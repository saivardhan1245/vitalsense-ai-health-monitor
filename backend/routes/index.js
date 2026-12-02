/**
 * API router: mounts every resource under /api.
 *
 *   /api/health     -> service status (no auth)
 *   /api/auth       -> registration, login, session (rate limited to 200/15min)
 *   /api/profile    -> patient profile (protected)
 *   /api/vitals     -> readings (protected)
 *   /api/alerts     -> notifications (protected)
 *   /api/predictions, /reports, /reminders, /assistant -> Phase 3 resources
 *
 * Future non-Phase-3 resources (such as QR utilities or aggregate summaries)
 * are intentionally not mounted here yet.
 */

const express = require('express');

const healthRoutes = require('./health.routes');
const authRoutes = require('./auth.routes');
const profileRoutes = require('./profile.routes');
const vitalsRoutes = require('./vitals.routes');
const alertsRoutes = require('./alerts.routes');
const predictionsRoutes = require('./predictions.routes');
const reportsRoutes = require('./reports.routes');
const remindersRoutes = require('./reminders.routes');
const assistantRoutes = require('./assistant.routes');
const { authLimiter } = require('../middleware/rateLimiter');

const router = express.Router();

router.get('/', (_req, res) => {
  res.json({
    service: 'vitalsense-api',
    message: 'VitalSense Pro API is running.',
    documentation: 'See README.md for the full endpoint list.',
    endpoints: [
      'GET /api/health',
      'POST /api/auth/register',
      'POST /api/auth/login',
      'GET /api/auth/me',
      'GET|PUT /api/profile',
      'POST|GET /api/vitals',
      'GET /api/vitals/latest',
      'GET /api/vitals/trends',
      'GET /api/vitals/export/csv',
      'GET /api/alerts',
      'PUT /api/alerts/:id/read',
      'PUT /api/alerts/read-all',
      'POST /api/predictions/run',
      'GET /api/predictions',
      'GET /api/predictions/latest',
      'GET /api/predictions/:batchId',
      'POST /api/reports',
      'GET|DELETE /api/reports/:id',
      'GET /api/reports/:id/download',
      'GET|POST /api/reminders',
      'GET|PUT|DELETE /api/reminders/:id',
      'POST /api/reminders/:id/doses',
      'GET /api/assistant/status',
      'POST /api/assistant/chat',
    ],
  });
});

router.use('/health', healthRoutes);
router.use('/auth', authLimiter, authRoutes);
router.use('/profile', profileRoutes);
router.use('/vitals', vitalsRoutes);
router.use('/alerts', alertsRoutes);
router.use('/predictions', predictionsRoutes);
router.use('/reports', reportsRoutes);
router.use('/reminders', remindersRoutes);
router.use('/assistant', assistantRoutes);

module.exports = router;
