/**
 * Deterministic extraction helpers for uploaded laboratory reports.
 *
 * Only explicit numeric rows with a reference range and/or a laboratory flag
 * are extracted. The parser never fills missing values or treats absent values
 * as normal. Status comes from the report's own H/L/N flag or a numeric
 * comparison with the reference range printed on that same line.
 */

const MAX_TEXT_LENGTH = 200_000;
const MAX_PARAMETERS = 100;
const NUMBER_SOURCE = '[+-]?(?:\\d+(?:\\.\\d+)?|\\.\\d+)';
const NUMBER_RE = new RegExp(`^${NUMBER_SOURCE}$`);
const REFERENCE_RE = new RegExp(
  `^(?:(?:<=|>=|<|>|below|under|less\\s+than|above|over|greater\\s+than)\\s*)?${NUMBER_SOURCE}(?:\\s*[-–]\\s*${NUMBER_SOURCE})?(?:\\s*[A-Za-zµμ%][A-Za-zµμ/%0-9^.-]*)?$`,
  'i'
);
const REFERENCE_UNIT_SUFFIX_RE = /\s*([A-Za-zµμ%][A-Za-zµμ/%0-9^.-]*)$/;
const METADATA_PARAMETER_RE = /^(?:report\s*date|sample\s*date|collection\s*date|date\s*of\s*birth|dob|patient\s*id|patient\s*name|mrn|age|gender|sex|phone|mobile|address|doctor|physician|referred\s*by|lab\s*id|specimen|page)\b/i;

// Markdown tables separate cells with pipes and use a `|---|` alignment row.
// Flattening a row to its cell text lets the existing whitespace parsers read
// it unchanged; the separator row carries no values and is dropped.
const MARKDOWN_SEPARATOR_RE = /^\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*\|?$/;
const MARKDOWN_EMPHASIS_RE = /\*\*|__|`/g;

function normalizeMarkdownRow(line) {
  const trimmed = String(line || '').trim();
  if (!trimmed.includes('|')) return line;
  if (MARKDOWN_SEPARATOR_RE.test(trimmed)) return '';

  // A pipe inside ordinary prose is not a table row. Only lines that are
  // fenced by pipes, or that separate at least three cells, are flattened.
  const pipeCount = (trimmed.match(/\|/g) || []).length;
  if (!trimmed.startsWith('|') && !trimmed.endsWith('|') && pipeCount < 2) return line;

  const cells = trimmed
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.replace(MARKDOWN_EMPHASIS_RE, '').trim())
    .filter(Boolean);
  if (cells.length < 2) return line;
  return cells.join(' ');
}

const INLINE_LINE_RE = new RegExp(
  `^\\s*(?<parameter>[A-Za-z][A-Za-z0-9 /().,_-]{1,59}?)\\s*:\\s*(?<value>${NUMBER_SOURCE})\\s*(?<unit>[A-Za-zµμ%][A-Za-zµμ/%0-9^.-]*)?\\s*(?:\\(\\s*(?:ref(?:erence)?\\s*:?\\s*)?(?<reference>[^)]{1,40})\\s*\\))?\\s*(?<flag>[HLN])?\\s*$`,
  'i'
);

function parseReference(reference) {
  let value = String(reference || '').trim().replace(/^(?:ref(?:erence)?\s*:?\s*)/i, '').trim();
  if (!REFERENCE_RE.test(value)) return null;

  // Units printed beside the interval (for example "70-99 mg/dL" or
  // "4.0-5.6%") do not change the numeric comparison. Keep the original
  // source text on the extracted result, but remove the suffix for parsing.
  value = value.replace(REFERENCE_UNIT_SUFFIX_RE, '').trim();
  const wordOpMatch = /^(below|under|less\s+than|above|over|greater\s+than)\s+/i.exec(value);
  let operator = null;
  let numericPart = value;
  if (wordOpMatch) {
    const word = wordOpMatch[1].toLowerCase();
    operator = (word === 'below' || word === 'under' || word === 'less than') ? '<' : '>';
    numericPart = value.slice(wordOpMatch[0].length).trim();
  } else {
    const operatorMatch = /^(<=|>=|<|>)\s*/.exec(value);
    operator = operatorMatch ? operatorMatch[1] : null;
    numericPart = operator ? value.slice(operatorMatch[0].length).trim() : value;
  }
  const rangeMatch = new RegExp(`^(${NUMBER_SOURCE})\\s*[-–]\\s*(${NUMBER_SOURCE})$`).exec(numericPart);
  if (rangeMatch) {
    const first = Number(rangeMatch[1]);
    const second = Number(rangeMatch[2]);
    return { kind: 'range', min: Math.min(first, second), max: Math.max(first, second) };
  }

  const number = Number(numericPart);
  if (!Number.isFinite(number)) return null;
  if (operator) return { kind: 'operator', operator, value: number };
  return { kind: 'point', value: number };
}

function statusFromReference(value, reference) {
  const parsed = parseReference(reference);
  if (!parsed || !Number.isFinite(value)) return 'unknown';

  if (parsed.kind === 'range') {
    if (value < parsed.min) return 'low';
    if (value > parsed.max) return 'high';
    return 'normal';
  }
  if (parsed.kind === 'point') return value === parsed.value ? 'normal' : 'unknown';
  if (parsed.operator === '<') return value < parsed.value ? 'normal' : 'high';
  if (parsed.operator === '<=') return value <= parsed.value ? 'normal' : 'high';
  if (parsed.operator === '>') return value > parsed.value ? 'normal' : 'low';
  if (parsed.operator === '>=') return value >= parsed.value ? 'normal' : 'low';
  return 'unknown';
}

function normalizeFlag(flag) {
  const normalized = String(flag || '').trim().toUpperCase();
  if (normalized === 'H') return 'high';
  if (normalized === 'L') return 'low';
  if (normalized === 'N') return 'normal';
  return null;
}

function parseInlineLine(line) {
  const match = INLINE_LINE_RE.exec(line);
  if (!match) return null;
  let unit = (match.groups.unit || '').trim();
  let flag = match.groups.flag || '';
  if (!flag && /^[HLN]$/i.test(unit)) {
    flag = unit;
    unit = '';
  }
  const value = Number(match.groups.value);
  const referenceRange = (match.groups.reference || '').trim();
  if (!referenceRange && !normalizeFlag(flag)) return null;
  return {
    parameter: match.groups.parameter.trim().replace(/\s+/g, ' '),
    value: match.groups.value,
    numericValue: value,
    unit,
    referenceRange,
    status: normalizeFlag(flag) || statusFromReference(value, referenceRange),
  };
}

function parseTableLine(line) {
  const tokens = line.trim().split(/\s+/).filter(Boolean);
  if (tokens.length < 3) return null;

  let flag = '';
  if (/^[HLN]$/i.test(tokens[tokens.length - 1])) flag = tokens.pop();

  let referenceRange = '';
  let referenceTokenCount = 0;
  for (let count = Math.min(3, tokens.length); count >= 1; count -= 1) {
    const candidate = tokens.slice(-count).join(' ');
    if (REFERENCE_RE.test(candidate)) {
      referenceRange = candidate;
      referenceTokenCount = count;
      break;
    }
  }
  if (referenceTokenCount) tokens.splice(-referenceTokenCount, referenceTokenCount);

  const valueIndex = tokens.findIndex((token) => NUMBER_RE.test(token));
  if (valueIndex < 1 || (!referenceRange && !normalizeFlag(flag))) return null;

  const parameter = tokens.slice(0, valueIndex).join(' ').trim();
  const valueText = tokens[valueIndex];
  const unit = tokens.slice(valueIndex + 1).join(' ').trim();
  if (!parameter || parameter.length > 80) return null;

  const numericValue = Number(valueText);
  return {
    parameter: parameter.replace(/\s+/g, ' '),
    value: valueText,
    numericValue,
    unit,
    referenceRange,
    status: normalizeFlag(flag) || statusFromReference(numericValue, referenceRange),
  };
}

/** Extract a bounded set of explicitly reported laboratory values. */
function parseLabParameters(rawText) {
  const text = String(rawText || '').slice(0, MAX_TEXT_LENGTH);
  const parameters = [];
  const seen = new Set();

  for (const line of text.split(/\r?\n/)) {
    if (parameters.length >= MAX_PARAMETERS) break;
    const normalizedLine = normalizeMarkdownRow(line);
    const parsed = parseInlineLine(normalizedLine) || parseTableLine(normalizedLine);
    if (!parsed || !Number.isFinite(parsed.numericValue)) continue;
    if (METADATA_PARAMETER_RE.test(parsed.parameter)) continue;
    const key = parsed.parameter.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    parameters.push({
      parameter: parsed.parameter,
      value: parsed.value,
      unit: parsed.unit,
      referenceRange: parsed.referenceRange,
      status: parsed.status,
    });
  }

  return parameters;
}

/** A factual summary of extracted values; it is not an AI or clinical opinion. */
function summarizeParameters(parameters = []) {
  const abnormal = parameters.filter((item) => item.status === 'high' || item.status === 'low');
  const normal = parameters.filter((item) => item.status === 'normal');
  const unknown = parameters.filter((item) => item.status === 'unknown');

  if (!parameters.length) {
    return 'No laboratory values were extracted. No missing values were assumed to be normal.';
  }

  const parts = [`${parameters.length} value(s) extracted from the document.`];
  if (abnormal.length) {
    parts.push(
      `${abnormal.length} value(s) are outside the reference range printed in the report: ${abnormal
        .map((item) => `${item.parameter} ${item.value}${item.unit ? ` ${item.unit}` : ''} (${item.status})`)
        .join(', ')}.`
    );
  }
  if (normal.length) parts.push(`${normal.length} value(s) fall within the printed reference range.`);
  if (unknown.length) parts.push(`${unknown.length} value(s) could not be classified from the printed reference information.`);
  parts.push('Reference ranges vary; discuss results with a qualified clinician.');
  return parts.join(' ');
}

/**
 * Safe abnormal result detection for a single lab result.
 * Respects units: if the reference range specifies a unit that differs from
 * the result's unit, returns 'unknown' rather than comparing incompatible units.
 */
function evaluateResultFlag(value, referenceRange, unit = '') {
  const num = typeof value === 'number' ? value : Number(String(value || '').trim());
  if (!Number.isFinite(num)) return 'unknown';
  const refText = String(referenceRange || '').trim();
  if (!refText) return 'unknown';

  const unitMatch = REFERENCE_UNIT_SUFFIX_RE.exec(refText.replace(/^(?:ref(?:erence)?\s*:?\s*)/i, '').trim());
  const refUnit = unitMatch ? unitMatch[1].trim().toLowerCase() : '';
  const valUnit = String(unit || '').trim().toLowerCase();
  if (refUnit && valUnit && refUnit !== valUnit) {
    return 'unknown';
  }

  return statusFromReference(num, refText);
}

async function callPaddleOcr(buffer, options = {}) {
  const axios = require('axios');
  const baseUrl = String(options.mlServiceUrl || process.env.ML_SERVICE_URL || 'http://127.0.0.1:9100').replace(/\/$/, '');
  const response = await axios.post(`${baseUrl}/ocr`, buffer, {
    headers: { 'Content-Type': 'application/octet-stream' },
    timeout: options.timeoutMs || 15000,
    maxBodyLength: 20 * 1024 * 1024,
  });
  return response.data;
}

async function extractImageTextWithOcr(buffer, options = {}) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    return { text: '', confidence: null, engine: null, error: 'Empty image buffer' };
  }

  if (!options.recognize) {
    try {
      const paddle = options.paddleOcrFn
        ? await options.paddleOcrFn(buffer)
        : await callPaddleOcr(buffer, options);
      const paddleText = String(paddle?.text || '').slice(0, MAX_TEXT_LENGTH).trim();
      if (paddleText) {
        return {
          text: paddleText,
          confidence: typeof paddle?.confidence === 'number' ? paddle.confidence : null,
          engine: 'paddleocr',
          error: null,
        };
      }
    } catch (_paddleErr) {
      // Fall back to Tesseract when PaddleOCR is unavailable or times out.
    }
  }

  const recognize = options.recognize || (async (buf) => {
    const { createWorker } = require('tesseract.js');
    const worker = await createWorker('eng');
    try {
      await worker.setParameters({
        preserve_interword_spaces: '1',
        tessedit_pageseg_mode: '6',
        user_defined_dpi: '300',
      });
      const result = await worker.recognize(buf);
      return {
        text: result?.data?.text || '',
        confidence: typeof result?.data?.confidence === 'number' ? Math.round(result.data.confidence) / 100 : null,
      };
    } finally {
      await worker.terminate();
    }
  });

  try {
    const res = await recognize(buffer);
    return {
      text: String(res?.text || '').slice(0, MAX_TEXT_LENGTH),
      confidence: typeof res?.confidence === 'number'
        ? (res.confidence > 1 ? Math.round(res.confidence) / 100 : res.confidence)
        : null,
      engine: 'tesseract',
      error: null,
    };
  } catch (err) {
    return {
      text: '',
      confidence: null,
      engine: 'tesseract',
      error: err?.message || 'OCR extraction failed',
    };
  }
}

module.exports = {
  MAX_TEXT_LENGTH,
  MAX_PARAMETERS,
  parseReference,
  statusFromReference,
  evaluateResultFlag,
  normalizeMarkdownRow,
  parseLabParameters,
  summarizeParameters,
  extractImageTextWithOcr,
};
