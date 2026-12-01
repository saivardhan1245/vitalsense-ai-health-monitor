/**
 * CSV export helpers (json2csv).
 *
 * A UTF-8 BOM is prepended so Excel on Windows renders non-ASCII characters
 * correctly.
 */

const { Parser } = require('json2csv');

/**
 * @param {Array<object>} rows records to export
 * @param {Array<{value: string|Function, label: string}>} fields column definitions
 * @returns {string} CSV document
 */
function toCsv(rows, fields) {
  const parser = new Parser({
    fields,
    defaultValue: '',
    withBOM: true,
    header: true,
    excelStrings: false,
  });

  return parser.parse(rows || []);
}

/** Build a Content-Disposition header value that is safe for any filename. */
function attachmentHeader(filename) {
  const safe = String(filename || 'export.csv').replace(/["\\\r\n]/g, '_');
  return `attachment; filename="${safe}"; filename*=UTF-8''${encodeURIComponent(safe)}`;
}

module.exports = { toCsv, attachmentHeader };
