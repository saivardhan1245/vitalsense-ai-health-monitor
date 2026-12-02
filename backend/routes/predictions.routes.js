/** Patient-scoped ML prediction execution and history. */

const express = require('express');
const {
  runPrediction,
  listPredictions,
  getLatestPrediction,
  getPredictionBatch,
} = require('../controllers/predictions.controller');
const { requireDatabase, protect } = require('../middleware/auth');
const { validateBody, validateQuery } = require('../middleware/validateRequest');
const { validatePredictionRun, validatePredictionQuery } = require('../middleware/phase3Validators');

const router = express.Router();

router.post('/run', validateBody(validatePredictionRun), requireDatabase, protect, runPrediction);
router.get('/latest', requireDatabase, protect, getLatestPrediction);
router.get('/', validateQuery(validatePredictionQuery), requireDatabase, protect, listPredictions);
router.get('/:batchId', requireDatabase, protect, getPredictionBatch);

module.exports = router;
