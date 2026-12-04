/**
 * Doctor Visit Summary - data assembly.
 *
 * Collects the patient's own stored records into a single, renderable structure
 * and renders it as a PDF with pdfkit.
 *
 * Design rules
 * ------------
 * - Only real stored values appear. A measurement the patient never recorded is
 *   reported as "not recorded" rather than being estimated, defaulted or left
 *   as a blank cell that could be misread as a zero.
 * - Experimental model estimates are labelled as estimates everywhere they
 *   appear, together with the non-clinical disclaimer.
 * - Owner scoping is the caller's responsibility and is enforced in the
 *   controller: every query in `collectVisitSummaryData` takes the authenticated
 *   user's id and never accepts one from the request body.
 */

const Vital = require('../models/Vitals');
const Prediction = require('../models/Prediction');
const Reminder = require('../models/Reminder');
const { VITAL_THRESHOLDS, evaluateVitals } = require('../utils/vitalRanges');
const { analyzeTrends } = require('../utils/trendAnalysis');
const { analyzePersonalBaselines } = require('../utils/personalBaseline');
const { SYMPTOM_OPTIONS } = require('../config/constants');

const DAY_MS = 24 * 60 * 60 * 1000;

/** Measurements shown in the readings table, in a stable display order. */
const SUMMARY_FIELDS = Object.freeze(['systolic', 'diastolic', 'glucose', 'heartRate', 'spo2', 'temperature']);

/** How far back the vitals table and trend analysis look. */
const SUMMARY_WINDOW_DAYS = 30;

/** How many readings are listed in the table. */
const SUMMARY_READING_LIMIT = 15;

const NOT_RECORDED = 'Not recorded';

/**
 * PDF standard fonts use WinAnsi encoding, which does not cover arrows or
 * typographic dashes reliably. Replace them with ASCII so nothing renders as a
 * missing glyph.
 */
function ascii(value) {
  return String(value)
    .replace(/\u2192/g, '->')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/\u2026/g, '...')
    .replace(/\u00b7/g, '|')
    .replace(/\u00f7/g, '/');
}

const SYMPTOM_LABELS = Object.fromEntries(SYMPTOM_OPTIONS.map((option) => [option.key, option.label]));

function formatValue(value, unit) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return NOT_RECORDED;
  const number = Number(value);
  const rendered = Number.isInteger(number) ? String(number) : String(Math.round(number * 10) / 10);
  return unit ? `${rendered} ${unit}` : rendered;
}

function formatDate(value) {
  if (!value) return NOT_RECORDED;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return NOT_RECORDED;
  return date.toISOString().slice(0, 10);
}

function formatDateTime(value) {
  if (!value) return NOT_RECORDED;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return NOT_RECORDED;
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.toISOString().slice(0, 10)} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())} UTC`;
}

/** Aggregate dose history into adherence numbers, or report unavailability. */
function summariseAdherence(reminders, since) {
  let taken = 0;
  let missed = 0;
  let pending = 0;
  const overdue = [];

  for (const reminder of reminders) {
    for (const entry of reminder.history || []) {
      const scheduled = new Date(entry.scheduledFor);
      if (Number.isNaN(scheduled.getTime()) || scheduled < since) continue;
      if (entry.status === 'taken') taken += 1;
      else if (entry.status === 'missed') missed += 1;
      else {
        pending += 1;
        if (scheduled.getTime() < Date.now()) {
          overdue.push({ medicineName: reminder.medicineName, dosage: reminder.dosage, scheduledFor: scheduled.toISOString() });
        }
      }
    }
  }

  const decided = taken + missed;
  return {
    taken,
    missed,
    pending,
    overdue: overdue.slice(0, 5),
    decided,
    adherencePercent: decided === 0 ? null : Math.round((taken / decided) * 100),
  };
}

/**
 * Collect everything the summary needs for one patient.
 *
 * @param {string|object} userId authenticated patient id
 * @param {{days?: number, now?: Date}} [options]
 */
async function collectVisitSummaryData(userId, { days = SUMMARY_WINDOW_DAYS, now = new Date() } = {}) {
  const since = new Date(now.getTime() - days * DAY_MS);

  const [user, readings, predictions, reminders] = await Promise.all([
    // Populated by the controller's auth lookup; a minimal projection is enough.
    Promise.resolve(null),
    Vital.find({ user: userId, recordedAt: { $gte: since } })
      .sort({ recordedAt: -1, _id: -1 })
      .limit(500)
      .lean(),
    Prediction.find({ user: userId }).sort({ createdAt: -1 }).limit(20).lean(),
    Reminder.find({ user: userId }).lean(),
  ]);

  const ordered = readings.slice().reverse();

  // Latest known value for each measurement, looking at the whole window.
  const latest = {};
  for (const field of SUMMARY_FIELDS) {
    const entry = [...ordered].reverse().find((reading) => typeof reading[field] === 'number');
    latest[field] = entry ? { value: entry[field], recordedAt: entry.recordedAt } : null;
  }

  const trendSignals = analyzeTrends(ordered);
  const baseline = analyzePersonalBaselines(ordered);
  const adherence = summariseAdherence(reminders, since);

  // Newest prediction batch only, so the summary shows one coherent estimate set.
  const latestBatchId = predictions.length ? predictions[0].batchId : null;
  const latestBatch = latestBatchId ? predictions.filter((item) => item.batchId === latestBatchId) : [];

  const symptomCounts = {};
  for (const reading of ordered) {
    for (const symptom of reading.symptoms || []) {
      symptomCounts[symptom] = (symptomCounts[symptom] || 0) + 1;
    }
  }

  return {
    generatedAt: now.toISOString(),
    windowDays: days,
    windowFrom: since.toISOString(),
    windowTo: now.toISOString(),
    readingCount: ordered.length,
    metrics: SUMMARY_FIELDS.map((field) => ({
      field,
      label: VITAL_THRESHOLDS[field] ? VITAL_THRESHOLDS[field].label : field,
      unit: VITAL_THRESHOLDS[field] ? VITAL_THRESHOLDS[field].unit : '',
      reference: VITAL_THRESHOLDS[field] ? VITAL_THRESHOLDS[field].reference : '',
      latest: latest[field],
    })),
    readings: ordered.slice(-SUMMARY_READING_LIMIT).map((reading) => ({
      recordedAt: reading.recordedAt,
      values: Object.fromEntries(SUMMARY_FIELDS.map((field) => [field, reading[field] ?? null])),
      symptoms: (reading.symptoms || []).map((key) => SYMPTOM_LABELS[key] || key),
      findings: evaluateVitals(reading).findings.map((finding) => finding.message),
    })),
    trends: trendSignals,
    baseline,
    medicines: reminders.map((reminder) => ({
      medicineName: reminder.medicineName,
      dosage: reminder.dosage,
      frequency: reminder.frequency,
      times: reminder.reminderTimes || [],
      active: reminder.active !== false,
      startDate: reminder.startDate,
      endDate: reminder.endDate || null,
    })),
    adherence,
    symptoms: Object.entries(symptomCounts)
      .map(([key, count]) => ({ key, label: SYMPTOM_LABELS[key] || key, occurrences: count }))
      .sort((a, b) => b.occurrences - a.occurrences),
    predictions: latestBatch.map((item) => ({
      disease: item.disease,
      diseaseKey: item.diseaseKey,
      probability: item.probability,
      riskLevel: item.riskLevel,
      healthRiskScore: item.healthRiskScore,
      createdAt: item.createdAt,
    })),
    predictionBatchId: latestBatchId,
    user,
  };
}

// ---------------------------------------------------------------------------
// PDF rendering
// ---------------------------------------------------------------------------

const PAGE_MARGIN = 46;
const COLORS = {
  text: '#16232b',
  muted: '#5b6b75',
  rule: '#d5dde2',
  accent: '#0f766e',
  warning: '#9a5b00',
  faint: '#f2f6f8',
};

function heading(doc, text) {
  doc.moveDown(0.9);
  ensureSpace(doc, 46);
  // Reset the cursor to the left margin: after a table doc.x sits at the last
  // column, which would wrap the heading into a narrow strip.
  doc.x = PAGE_MARGIN;
  doc.fillColor(COLORS.accent).font('Helvetica-Bold').fontSize(11)
    .text(ascii(text).toUpperCase(), PAGE_MARGIN, doc.y, { width: doc.page.width - PAGE_MARGIN * 2, characterSpacing: 0.6 });
  const y = doc.y + 3;
  doc.moveTo(PAGE_MARGIN, y).lineTo(doc.page.width - PAGE_MARGIN, y).lineWidth(0.7).strokeColor(COLORS.rule).stroke();
  doc.moveDown(0.5);
}

function ensureSpace(doc, needed) {
  const bottom = doc.page.height - PAGE_MARGIN - 24;
  if (doc.y + needed > bottom) doc.addPage();
}

function paragraph(doc, text, { color = COLORS.text, size = 9, bold = false } = {}) {
  const width = doc.page.width - PAGE_MARGIN * 2;
  ensureSpace(doc, size * 2.4);
  doc.x = PAGE_MARGIN;
  doc.fillColor(color).font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(size)
    .text(ascii(text), PAGE_MARGIN, doc.y, { width, align: 'left' });
}

function keyValueLine(doc, label, value) {
  const width = doc.page.width - PAGE_MARGIN * 2;
  ensureSpace(doc, 16);
  doc.x = PAGE_MARGIN;
  doc.font('Helvetica-Bold').fontSize(9).fillColor(COLORS.muted)
    .text(`${ascii(label)}: `, PAGE_MARGIN, doc.y, { continued: true, width });
  doc.font('Helvetica').fillColor(COLORS.text).text(ascii(value));
}

/** Draw a simple table. `columns` = [{ header, width, align }], `rows` = string[][]. */
function table(doc, columns, rows) {
  const totalWidth = doc.page.width - PAGE_MARGIN * 2;
  const scale = totalWidth / columns.reduce((sum, column) => sum + column.width, 0);
  const widths = columns.map((column) => column.width * scale);

  const drawRow = (cells, { header = false } = {}) => {
    ensureSpace(doc, 20);
    const rowTop = doc.y;
    let x = PAGE_MARGIN;
    const fontSize = header ? 8 : 8.5;
    const font = header ? 'Helvetica-Bold' : 'Helvetica';
    const color = header ? COLORS.muted : COLORS.text;
    let lineHeight = 12;

    cells.forEach((cell, index) => {
      const text = cell === null || cell === undefined || cell === '' ? '-' : ascii(cell);
      const width = widths[index] - 6;
      doc.font(font).fontSize(fontSize).fillColor(color);
      doc.text(text, x, rowTop, { width, align: columns[index].align || 'left' });
      lineHeight = Math.max(lineHeight, doc.heightOfString(text, { width }) + 4);
      x += widths[index];
    });

    doc.y = rowTop + lineHeight;
    doc.x = PAGE_MARGIN;
    if (header) {
      doc.moveTo(PAGE_MARGIN, doc.y).lineTo(doc.page.width - PAGE_MARGIN, doc.y).lineWidth(0.6).strokeColor(COLORS.rule).stroke();
      doc.y += 3;
    } else {
      doc.moveTo(PAGE_MARGIN, doc.y).lineTo(doc.page.width - PAGE_MARGIN, doc.y).lineWidth(0.3).strokeColor(COLORS.faint).stroke();
      doc.y += 2;
    }
  };

  drawRow(columns.map((column) => column.header), { header: true });
  rows.forEach((row) => drawRow(row));
}

function boxedNote(doc, title, body, color = COLORS.muted) {
  const width = doc.page.width - PAGE_MARGIN * 2;
  const padding = 9;
  const safeTitle = ascii(title);
  const safeBody = ascii(body);
  doc.font('Helvetica').fontSize(8);
  const bodyHeight = doc.heightOfString(safeBody, { width: width - padding * 2 });
  const height = bodyHeight + padding * 2 + 13;
  ensureSpace(doc, height + 8);

  const top = doc.y;
  doc.save()
    .rect(PAGE_MARGIN, top, width, height).fill(COLORS.faint)
    .restore();

  doc.fillColor(color).font('Helvetica-Bold').fontSize(8).text(safeTitle, PAGE_MARGIN + padding, top + padding, { width: width - padding * 2 });
  doc.fillColor(COLORS.text).font('Helvetica').fontSize(8).text(safeBody, PAGE_MARGIN + padding, doc.y + 2, { width: width - padding * 2 });
  doc.y = top + height + 8;
  doc.x = PAGE_MARGIN;
}

function renderFooter(doc) {
  const pages = doc.bufferedPageRange();
  for (let index = 0; index < pages.count; index += 1) {
    doc.switchToPage(pages.start + index);
    const bottom = doc.page.height - PAGE_MARGIN + 8;
    doc.font('Helvetica').fontSize(7).fillColor(COLORS.muted).text(
      `VitalSense AI Health Monitor | patient-generated summary | page ${index + 1} of ${pages.count}`,
      PAGE_MARGIN,
      bottom,
      { width: doc.page.width - PAGE_MARGIN * 2, align: 'center', lineBreak: false }
    );
  }
}

/**
 * Render the summary data as a PDF Buffer.
 *
 * @param {object} data result of collectVisitSummaryData
 * @param {{patient?: object}} [context] patient details for the header
 * @returns {Promise<Buffer>}
 */
function renderVisitSummaryPdf(data, { patient = null } = {}) {
  return new Promise((resolve, reject) => {
    const PDFDocument = require('pdfkit');
    const doc = new PDFDocument({
      size: 'A4',
      margin: PAGE_MARGIN,
      bufferPages: true,
      info: {
        Title: 'VitalSense Doctor Visit Summary',
        Author: 'VitalSense AI Health Monitor',
        Subject: 'Patient-generated health summary for a doctor visit',
      },
    });

    const chunks = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    try {
      // ---- Header -------------------------------------------------------
      const fullWidth = doc.page.width - PAGE_MARGIN * 2;
      doc.fillColor(COLORS.accent).font('Helvetica-Bold').fontSize(19).text('Doctor Visit Summary', PAGE_MARGIN, doc.y, { width: fullWidth });
      doc.fillColor(COLORS.muted).font('Helvetica').fontSize(9).text('VitalSense AI Health Monitor', PAGE_MARGIN, doc.y, { width: fullWidth });
      doc.moveDown(0.4);
      doc.fillColor(COLORS.text).fontSize(9).text(ascii(
        `Generated ${formatDateTime(data.generatedAt)} · covering the last ${data.windowDays} days ` +
        `(${formatDate(data.windowFrom)} to ${formatDate(data.windowTo)}) | ${data.readingCount} reading(s) recorded`
      ), PAGE_MARGIN, doc.y, { width: fullWidth });

      doc.moveDown(0.8);
      const name = patient && patient.name ? patient.name : 'Not provided';
      keyValueLine(doc, 'Patient', name);
      if (patient && typeof patient.age === 'number') keyValueLine(doc, 'Age', `${patient.age} years`);
      if (patient && patient.gender) keyValueLine(doc, 'Sex', patient.gender);
      if (patient && patient.bloodGroup) keyValueLine(doc, 'Blood group', patient.bloodGroup);

      // ---- Disclaimer ---------------------------------------------------
      doc.moveDown(0.7);
      boxedNote(
        doc,
        'IMPORTANT — PLEASE READ',
        'This summary was generated by a patient-facing application from data the patient recorded themselves. ' +
        'It is not a medical record and it is not a diagnosis. Values marked as estimates come from experimental ' +
        'machine-learning models trained on synthetic demonstration data and are not clinically validated. ' +
        'Measurements the patient did not record are shown as "Not recorded" and have not been estimated or filled in.'
      );

      // ---- Latest measurements -----------------------------------------
      heading(doc, 'Latest recorded measurements');
      const metricRows = data.metrics.map((metric) => [
        metric.label,
        metric.latest ? formatValue(metric.latest.value, metric.unit) : NOT_RECORDED,
        metric.latest ? formatDate(metric.latest.recordedAt) : '—',
        metric.reference || '—',
      ]);
      table(doc, [
        { header: 'Measurement', width: 150 },
        { header: 'Latest value', width: 100 },
        { header: 'Recorded', width: 80 },
        { header: 'Application reference range', width: 150 },
      ], metricRows);

      // ---- Trends -------------------------------------------------------
      heading(doc, 'Trends');
      if (!data.trends.length) {
        paragraph(doc, `No trend could be calculated: at least three readings across one day are needed. ${NOT_RECORDED} for now.`, { color: COLORS.muted });
      } else {
        paragraph(doc, 'Trends are a least-squares slope over the patient\'s dated readings. They describe direction only and are not a diagnosis.', { color: COLORS.muted, size: 8 });
        table(doc, [
          { header: 'Measurement', width: 130 },
          { header: 'Direction', width: 90 },
          { header: 'Change / day', width: 90 },
          { header: 'Reading span', width: 100 },
          { header: 'Points', width: 50, align: 'right' },
        ], data.trends.map((trend) => [
          trend.label,
          trend.classification,
          `${trend.slopePerDay > 0 ? '+' : ''}${trend.slopePerDay} ${trend.unit}`,
          `${formatDate(trend.windowStart)} to ${formatDate(trend.windowEnd)}`,
          String(trend.dataPoints),
        ]));
      }

      // ---- Personal baseline -------------------------------------------
      heading(doc, 'Personal baseline');
      const established = data.baseline.metrics.filter((metric) => metric.baseline);
      if (!established.length) {
        paragraph(
          doc,
          `No personal baseline yet — at least ${data.baseline.metrics[0] ? data.baseline.metrics[0].requiredDataPoints : 5} readings ` +
          'per measurement are needed. This is not a missing value, it is not enough history to describe a personal pattern.',
          { color: COLORS.muted }
        );
      } else {
        paragraph(doc, 'A personal baseline describes what is usual for this patient. It is not a standard medical reference range and not a diagnosis.', { color: COLORS.muted, size: 8 });
        table(doc, [
          { header: 'Measurement', width: 130 },
          { header: 'Personal usual range', width: 120 },
          { header: 'Latest', width: 80 },
          { header: 'Status', width: 90 },
          { header: 'Recent trend', width: 80 },
        ], established.map((metric) => [
          metric.label,
          `${metric.baseline.usualLow}-${metric.baseline.usualHigh} ${metric.unit}`.trim(),
          formatValue(metric.latest.value, metric.unit),
          metric.status === 'unusual' ? 'Unusual for patient' : 'Within patient range',
          metric.recentTrend.direction,
        ]));
      }

      // ---- Recent readings ---------------------------------------------
      heading(doc, 'Recent readings');
      if (!data.readings.length) {
        paragraph(doc, `No readings recorded in this period. ${NOT_RECORDED}.`, { color: COLORS.muted });
      } else {
        table(doc, [
          { header: 'Recorded', width: 90 },
          { header: 'BP', width: 70 },
          { header: 'Glucose', width: 65 },
          { header: 'HR', width: 55 },
          { header: 'SpO2', width: 55 },
          { header: 'Temp', width: 55 },
          { header: 'Symptoms', width: 140 },
        ], data.readings.slice().reverse().map((reading) => [
          formatDate(reading.recordedAt),
          reading.values.systolic || reading.values.diastolic
            ? `${reading.values.systolic ?? '—'}/${reading.values.diastolic ?? '—'}`
            : NOT_RECORDED,
          reading.values.glucose != null ? String(reading.values.glucose) : NOT_RECORDED,
          reading.values.heartRate != null ? String(reading.values.heartRate) : '—',
          reading.values.spo2 != null ? String(reading.values.spo2) : '—',
          reading.values.temperature != null ? String(reading.values.temperature) : '—',
          reading.symptoms.length ? reading.symptoms.join(', ') : 'None recorded',
        ]));
      }

      // ---- Symptoms -----------------------------------------------------
      heading(doc, 'Recorded symptoms');
      if (!data.symptoms.length) {
        paragraph(doc, 'No symptoms were recorded by the patient in this period.', { color: COLORS.muted });
      } else {
        table(doc, [
          { header: 'Symptom', width: 220 },
          { header: 'Readings reporting it', width: 140, align: 'right' },
        ], data.symptoms.map((symptom) => [symptom.label, String(symptom.occurrences)]));
      }

      // ---- Medicines and adherence -------------------------------------
      heading(doc, 'Current medicines');
      if (!data.medicines.length) {
        paragraph(doc, 'No medicines are recorded by the patient in this application.', { color: COLORS.muted });
      } else {
        table(doc, [
          { header: 'Medicine', width: 150 },
          { header: 'Dosage', width: 90 },
          { header: 'Frequency', width: 110 },
          { header: 'Times', width: 90 },
          { header: 'Status', width: 80 },
        ], data.medicines.map((medicine) => [
          medicine.medicineName,
          medicine.dosage,
          medicine.frequency ? String(medicine.frequency).replace(/_/g, ' ') : NOT_RECORDED,
          medicine.times.length ? medicine.times.join(', ') : 'as needed',
          medicine.active ? 'Active' : 'Stopped',
        ]));
      }

      heading(doc, 'Medication adherence');
      if (data.adherence.decided === 0) {
        paragraph(doc, 'No completed dose records in this period, so adherence cannot be calculated.', { color: COLORS.muted });
      } else {
        keyValueLine(doc, 'Doses taken', data.adherence.taken);
        keyValueLine(doc, 'Doses missed', data.adherence.missed);
        keyValueLine(doc, 'Adherence (taken / decided)', `${data.adherence.adherencePercent}%`);
        if (data.adherence.pending) keyValueLine(doc, 'Doses still pending', data.adherence.pending);
        if (data.adherence.overdue.length) {
          paragraph(doc, `Overdue: ${data.adherence.overdue.map((dose) => `${dose.medicineName} (${formatDateTime(dose.scheduledFor)})`).join('; ')}`, { color: COLORS.warning, size: 8 });
        }
      }

      // ---- Model estimates ----------------------------------------------
      heading(doc, 'Experimental risk estimates');
      if (!data.predictions.length) {
        paragraph(doc, 'No model estimate has been produced for this patient yet.', { color: COLORS.muted });
      } else {
        paragraph(doc, 'EXPERIMENTAL ESTIMATES ONLY — produced by machine-learning models trained on synthetic demonstration data. They are not clinically validated, are not a diagnosis, and must not be used to make treatment decisions.', { color: COLORS.warning, size: 8, bold: true });
        table(doc, [
          { header: 'Model', width: 150 },
          { header: 'Estimate', width: 90, align: 'right' },
          { header: 'Band', width: 90 },
          { header: 'Generated', width: 110 },
        ], data.predictions.map((prediction) => [
          prediction.disease,
          `${Math.round(prediction.probability)}%`,
          prediction.riskLevel,
          formatDate(prediction.createdAt),
        ]));
      }

      // ---- Closing note --------------------------------------------------
      doc.moveDown(0.8);
      paragraph(
        doc,
        'This document was assembled automatically from the data the patient entered. It contains no laboratory results ' +
        'and no uploaded documents. Please interpret it together with the patient and with formal clinical measurements.',
        { color: COLORS.muted, size: 8 }
      );

      renderFooter(doc);
      doc.end();
    } catch (error) {
      reject(error);
    }
  });
}

module.exports = {
  SUMMARY_FIELDS,
  SUMMARY_WINDOW_DAYS,
  SUMMARY_READING_LIMIT,
  NOT_RECORDED,
  formatValue,
  formatDate,
  formatDateTime,
  summariseAdherence,
  collectVisitSummaryData,
  renderVisitSummaryPdf,
};
