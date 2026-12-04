/**
 * Doctor Visit Summary controller.
 *
 * Every query is scoped to the authenticated patient (`req.user.id`). A patient
 * cannot request, and the PDF cannot contain, another patient's records: the
 * user id never comes from the request body or query string.
 */

const asyncHandler = require('../utils/asyncHandler');
const ApiError = require('../utils/ApiError');
const User = require('../models/User');
const { collectVisitSummaryData, renderVisitSummaryPdf, SUMMARY_WINDOW_DAYS } = require('../services/visitSummary');
const { attachmentHeader } = require('../utils/csv');

/** GET /api/summary/visit - the summary data as JSON (preview before download). */
const getVisitSummary = asyncHandler(async function getVisitSummary(req, res) {
  const days = (req.validatedQuery && req.validatedQuery.days) || SUMMARY_WINDOW_DAYS;
  const data = await collectVisitSummaryData(req.user.id, { days });

  // The service returns a `user: null` placeholder; never leak internal fields.
  const { user, ...safe } = data;
  res.json({
    ...safe,
    hasReadings: safe.readingCount > 0,
    note:
      'This summary is assembled from the records this patient entered. It is not a medical record, not a diagnosis, ' +
      'and the model estimates it contains are experimental and not clinically validated.',
  });
});

/** GET /api/summary/visit.pdf - the downloadable PDF. */
const downloadVisitSummary = asyncHandler(async function downloadVisitSummary(req, res) {
  if (!req.user) throw ApiError.unauthorized('Authentication is required.');

  const days = (req.validatedQuery && req.validatedQuery.days) || SUMMARY_WINDOW_DAYS;
  const data = await collectVisitSummaryData(req.user.id, { days });

  // Patients register with an age, not a date of birth, so record what actually
  // exists rather than deriving or inventing a birth date.
  const profile = await User.findById(req.user.id).select('name age gender bloodGroup').lean();
  const patient = {
    name: (profile && profile.name) || req.user.name || null,
    age: profile && typeof profile.age === 'number' ? profile.age : null,
    gender: (profile && profile.gender) || null,
    bloodGroup: (profile && profile.bloodGroup) || null,
  };

  const pdf = await renderVisitSummaryPdf(data, { patient });
  const filename = `vitalsense-visit-summary-${new Date().toISOString().slice(0, 10)}.pdf`;

  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', attachmentHeader(filename));
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.send(pdf);
});

module.exports = { getVisitSummary, downloadVisitSummary };
