/**
 * Doctor Visit Summary routes (protected, owner-scoped).
 *
 *   GET /api/summary/visit       summary data as JSON (used to preview)
 *   GET /api/summary/visit.pdf   the downloadable PDF
 */

const express = require('express');
const { getVisitSummary, downloadVisitSummary } = require('../controllers/visitSummary.controller');
const { protect, requireDatabase } = require('../middleware/auth');
const { validateQuery } = require('../middleware/validateRequest');
const { validateVisitSummaryQuery } = require('../middleware/validators');

const router = express.Router();

router.get('/visit', validateQuery(validateVisitSummaryQuery), requireDatabase, protect, getVisitSummary);
router.get('/visit.pdf', validateQuery(validateVisitSummaryQuery), requireDatabase, protect, downloadVisitSummary);

module.exports = router;
