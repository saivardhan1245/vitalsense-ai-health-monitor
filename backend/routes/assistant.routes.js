/** Authenticated assistant status and question endpoints. */

const express = require('express');
const { assistantStatus, chat } = require('../controllers/assistant.controller');
const { requireDatabase, protect } = require('../middleware/auth');
const { validateBody } = require('../middleware/validateRequest');
const { validateAssistantChat } = require('../middleware/phase3Validators');
const { assistantLimiter } = require('../middleware/rateLimiter');

const router = express.Router();

router.get('/status', requireDatabase, protect, assistantStatus);
router.post('/chat', assistantLimiter, validateBody(validateAssistantChat), requireDatabase, protect, chat);

module.exports = router;
