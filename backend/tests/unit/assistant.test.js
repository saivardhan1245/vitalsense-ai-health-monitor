/** Unit tests for Groq-backed assistantService (mocked HTTP client; no live calls). */
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  askAssistant,
  buildMessages,
  UNCONFIGURED_REPLY,
  UNAVAILABLE_REPLY,
  ASSISTANT_NAME,
} = require('../../services/assistantService');

const BASE_CONFIG = { groqApiKey: 'test-groq-key', groqModel: 'openai/gpt-oss-20b' };

test('assistant returns a clear unavailable response when GROQ_API_KEY is missing', async () => {
  const result = await askAssistant({
    message: 'What is normal blood pressure?',
    config: { groqApiKey: '', groqModel: 'openai/gpt-oss-20b' },
  });
  assert.equal(result.available, false);
  assert.equal(result.fallback, true);
  assert.equal(result.reason, 'unconfigured');
  assert.equal(result.assistantName, ASSISTANT_NAME);
  assert.equal(result.reply, UNCONFIGURED_REPLY);
});

test('assistant returns visible content from Groq and ignores reasoning fields', async () => {
  const httpClient = {
    post: async () => ({
      status: 200,
      data: {
        choices: [
          {
            finish_reason: 'stop',
            message: {
              role: 'assistant',
              reasoning: 'internal chain of thought',
              content: 'Normal resting blood pressure is typically around 120/80 mmHg.',
            },
          },
        ],
      },
    }),
  };

  const result = await askAssistant({
    message: 'What is normal blood pressure?',
    config: BASE_CONFIG,
    httpClient,
  });

  assert.equal(result.available, true);
  assert.equal(result.fallback, false);
  assert.equal(result.truncated, false);
  assert.deepEqual(result.dataUsed, []);
  assert.equal(result.reply, 'Normal resting blood pressure is typically around 120/80 mmHg.');
});

test('assistant returns truthful dataUsed metadata matching included healthContext', async () => {
  const httpClient = {
    post: async () => ({
      status: 200,
      data: {
        choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'Educational summary.' } }],
      },
    }),
  };

  const withData = await askAssistant({
    message: 'Explain my records',
    healthContext: { latestVital: { heartRate: 76 }, latestReport: { fileName: 'lab.pdf' }, latestExperimentalPrediction: null },
    config: BASE_CONFIG,
    httpClient,
  });
  assert.equal(withData.healthContextIncluded, true);
  assert.deepEqual(withData.dataUsed, ['Latest vital signs record', 'Latest uploaded lab report']);

  const emptyData = await askAssistant({
    message: 'Explain my records',
    healthContext: { latestVital: null, latestReport: null, latestExperimentalPrediction: null },
    config: BASE_CONFIG,
    httpClient,
  });
  assert.equal(emptyData.healthContextIncluded, true);
  assert.deepEqual(emptyData.dataUsed, []);
});

test('assistant handles token-limit truncation cleanly', async () => {
  const httpClient = {
    post: async () => ({
      status: 200,
      data: {
        choices: [
          {
            finish_reason: 'length',
            message: { role: 'assistant', content: 'Partial answer' },
          },
        ],
      },
    }),
  };

  const result = await askAssistant({ message: 'Explain', config: BASE_CONFIG, httpClient });
  assert.equal(result.available, true);
  assert.equal(result.truncated, true);
  assert.match(result.reply, /Partial answer/);
  assert.match(result.reply, /truncated/i);
});

test('assistant never treats an empty response as success', async () => {
  const httpClient = {
    post: async () => ({
      status: 200,
      data: {
        choices: [{ finish_reason: 'stop', message: { role: 'assistant', reasoning: 'only reasoning', content: '   ' } }],
      },
    }),
  };

  const result = await askAssistant({ message: 'Hi', config: BASE_CONFIG, httpClient });
  assert.equal(result.available, false);
  assert.equal(result.fallback, true);
  assert.equal(result.reason, 'empty_response');
  assert.equal(result.reply, UNAVAILABLE_REPLY);
});

test('assistant handles HTTP 401, 429, 5xx and timeouts safely', async () => {
  for (const [status, expectedReason] of [
    [401, 'unauthorized'],
    [429, 'rate_limited'],
    [503, 'upstream_error'],
  ]) {
    const httpClient = {
      post: async () => {
        const err = new Error(`HTTP ${status}`);
        err.response = { status };
        throw err;
      },
    };
    const res = await askAssistant({ message: 'Hi', config: BASE_CONFIG, httpClient });
    assert.equal(res.available, false);
    assert.equal(res.fallback, true);
    assert.equal(res.reason, expectedReason);
  }

  const timeoutClient = {
    post: async () => {
      const err = new Error('The operation was aborted due to timeout');
      err.name = 'TimeoutError';
      throw err;
    },
  };
  const timeoutRes = await askAssistant({ message: 'Hi', config: BASE_CONFIG, httpClient: timeoutClient });
  assert.equal(timeoutRes.available, false);
  assert.equal(timeoutRes.reason, 'timeout');
});

test('buildMessages includes healthContext only when supplied and preserves history', () => {
  const withoutCtx = buildMessages({
    message: 'What is HbA1c?',
    history: [{ role: 'user', content: 'Hi' }, { role: 'assistant', content: 'Hello!' }],
    healthContext: null,
  });
  assert.equal(withoutCtx.length, 4);
  assert.equal(withoutCtx.some((m) => m.content.includes('Authorized patient health context')), false);

  const withCtx = buildMessages({
    message: 'Explain my latest reading',
    healthContext: { latestVital: { heartRate: 78 } },
  });
  assert.equal(withCtx.some((m) => m.content.includes('Authorized patient health context')), true);
});
