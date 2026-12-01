/**
 * Patient profile routes (both protected).
 *
 *   GET /api/profile
 *   PUT /api/profile
 */

const express = require('express');
const { getProfile, updateProfile } = require('../controllers/profile.controller');
const { protect, requireDatabase } = require('../middleware/auth');
const { validateBody } = require('../middleware/validateRequest');
const { validateProfileUpdate } = require('../middleware/validators');

const router = express.Router();

router.get('/', requireDatabase, protect, getProfile);
router.put('/', validateBody(validateProfileUpdate), requireDatabase, protect, updateProfile);

module.exports = router;
