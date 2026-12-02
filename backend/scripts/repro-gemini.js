require('dotenv').config();
const { buildPrompt } = require('../services/assistantService');

const apiKey = (process.env.GEMINI_API_KEY || '').trim();
const model = (process.env.AI_ASSISTANT_MODEL || 'gemini-3.5-flash').trim();
const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
const headers = { 'x-goog-api-key': apiKey, 'Content-Type': 'application/json' };

async function runTest(label, bodyObj) {
  const body = JSON.stringify(bodyObj);
  const bytes = Buffer.byteLength(body, 'utf8');
  const start = Date.now();
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers,
      body,
      signal: AbortSignal.timeout(30_000),
    });
    const elapsedMs = Date.now() - start;
    const text = await res.text();
    console.log(`[${label}] status=${res.status} bytes=${bytes} elapsedMs=${elapsedMs} responseBytes=${Buffer.byteLength(text, 'utf8')}`);
  } catch (err) {
    const elapsedMs = Date.now() - start;
    console.error(`[${label}] FAILED bytes=${bytes} elapsedMs=${elapsedMs} code=${err.code || ''} msg=${err.message}`);
  }
}

(async () => {
  await runTest('minimal', { contents: [{ parts: [{ text: 'Reply with OK' }] }] });
  await runTest('production-705b', { contents: [{ role: 'user', parts: [{ text: buildPrompt('Hi', null) }] }] });
})();
