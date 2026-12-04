/**
 * Vitals routes (all protected, all scoped to the authenticated patient).
 *
 *   POST /api/vitals
 *   GET  /api/vitals?limit=&days=
 *   GET  /api/vitals/latest
 *   GET  /api/vitals/trends?days=&metric=
 *   GET  /api/vitals/baseline?days=
 *   GET  /api/vitals/export/csv
 */

const express = require('express');
const {
  createReading,
  listReadings,
  getLatestReading,
  getTrends,
  getPersonalBaseline,
  exportCsv,
} = require('../controllers/vitals.controller');
const { protect, requireDatabase } = require('../middleware/auth');
const { validateBody, validateQuery } = require('../middleware/validateRequest');
const { validateVitalsCreate, validateVitalsListQuery, validateTrendsQuery } = require('../middleware/validators');

const router = express.Router();

// Static paths are declared before the collection route.
router.get('/latest', requireDatabase, protect, getLatestReading);
router.get('/trends', validateQuery(validateTrendsQuery), requireDatabase, protect, getTrends);
router.get('/baseline', validateQuery(validateVitalsListQuery), requireDatabase, protect, getPersonalBaseline);
router.get('/export/csv', requireDatabase, protect, exportCsv);

router.post('/', validateBody(validateVitalsCreate), requireDatabase, protect, createReading);
router.get('/', validateQuery(validateVitalsListQuery), requireDatabase, protect, listReadings);

module.exports = router;
