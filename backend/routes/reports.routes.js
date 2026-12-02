/** Authenticated report upload and private file access. */

const express = require('express');
const {
  uploadReport,
  listReports,
  getReport,
  downloadReport,
  deleteReport,
} = require('../controllers/reports.controller');
const { requireDatabase, protect } = require('../middleware/auth');
const { validateQuery } = require('../middleware/validateRequest');
const { validateReportListQuery } = require('../middleware/phase3Validators');
const { reportUpload } = require('../middleware/upload');

const router = express.Router();

router.get('/', validateQuery(validateReportListQuery), requireDatabase, protect, listReports);
router.post('/', requireDatabase, protect, reportUpload.single('file'), uploadReport);
router.get('/:id/download', requireDatabase, protect, downloadReport);
router.get('/:id', requireDatabase, protect, getReport);
router.delete('/:id', requireDatabase, protect, deleteReport);

module.exports = router;
