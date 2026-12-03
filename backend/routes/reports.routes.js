/** Authenticated report upload and private file access. */

const express = require('express');
const {
  uploadReport,
  uploadReportText,
  listReports,
  getReport,
  downloadReport,
  deleteReport,
  verifyReportResults,
  cancelReportReview,
  getVerifiedLabTrends,
} = require('../controllers/reports.controller');
const { requireDatabase, protect } = require('../middleware/auth');
const { validateQuery } = require('../middleware/validateRequest');
const { validateReportListQuery } = require('../middleware/phase3Validators');
const { reportUpload } = require('../middleware/upload');

const router = express.Router();

router.get('/', validateQuery(validateReportListQuery), requireDatabase, protect, listReports);
router.get('/trends', requireDatabase, protect, getVerifiedLabTrends);
router.post('/', requireDatabase, protect, reportUpload.single('file'), uploadReport);
router.post('/text', requireDatabase, protect, uploadReportText);
router.post('/:id/verify', requireDatabase, protect, verifyReportResults);
router.post('/:id/cancel-review', requireDatabase, protect, cancelReportReview);
router.get('/:id/download', requireDatabase, protect, downloadReport);
router.get('/:id', requireDatabase, protect, getReport);
router.delete('/:id', requireDatabase, protect, deleteReport);

module.exports = router;
