/**
 * Health route - intentionally unauthenticated so monitoring tools (and the
 * frontend) can check service status without a token.
 *
 *   GET /api/health
 */

const express = require('express');
const { getHealth } = require('../controllers/health.controller');

const router = express.Router();

router.get('/', getHealth);

module.exports = router;
