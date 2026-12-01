/**
 * Authentication routes.
 *
 *   POST /api/auth/register
 *   POST /api/auth/login
 *   GET  /api/auth/me        (protected)
 *
 * The request body is validated (and replaced by its sanitized form) before
 * anything touches the database.
 */

const express = require('express');
const { register, login, me } = require('../controllers/auth.controller');
const { protect, requireDatabase } = require('../middleware/auth');
const { validateBody } = require('../middleware/validateRequest');
const { validateRegister, validateLogin } = require('../middleware/validators');

const router = express.Router();

router.post('/register', validateBody(validateRegister), requireDatabase, register);
router.post('/login', validateBody(validateLogin), requireDatabase, login);
router.get('/me', requireDatabase, protect, me);

module.exports = router;
