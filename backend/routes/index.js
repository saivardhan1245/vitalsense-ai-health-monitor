/**
 * API router: mounts every resource under /api.
 *
 *   /api/health     -> service status (no auth)
 *   /api/auth       -> registration, login, session (rate limited to 200/15min)
 *   /api/profile    -> patient profile (protected)
 *   /api/vitals     -> readings (protected)
 *   /api/alerts     -> notifications (protected)
 *
 * Resource routers added in later phases (predictions, reports, reminders,
 * assistant, qr, summary) are mounted here so the contract stays in one place.
 */

const express = require('express');

const healthRoutes = require('./health.routes');
const authRoutes = require('./auth.routes');
const profileRoutes = require('./profile.routes');
const vitalsRoutes = require('./vitals.routes');
const alertsRoutes = require('./alerts.routes');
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
    ],
  });
});

router.use('/health', healthRoutes);
router.use('/auth', authLimiter, authRoutes);
router.use('/profile', profileRoutes);
router.use('/vitals', vitalsRoutes);
router.use('/alerts', alertsRoutes);

module.exports = router;
