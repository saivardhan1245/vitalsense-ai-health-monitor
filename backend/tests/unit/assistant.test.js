/** Optional assistant behavior is honest when no provider key is configured. */

const test = require('node:test');
const assert = require('node:assert');
const { askAssistant, buildPrompt, UNCONFIGURED_REPLY, ASSISTANT_NAME } = require('../../services/assistantService');

test('assistant returns a clear unavailable response without making an external request', async () => {
  let called = false;
  const result = await askAssistant({
    message: 'What does this term mean?',
    config: { geminiApiKey: '', aiAssistantModel: 'ignored' },
    httpClient: { post: async () => { called = true; throw new Error('should not call'); } },
  });
  assert.equal(called, false);
  assert.equal(result.assistantName, ASSISTANT_NAME);
  assert.equal(result.available, false);
  assert.equal(result.fallback, true);
  assert.equal(result.reply, UNCONFIGURED_REPLY);
  assert.match(result.disclaimer, /not a medical diagnosis/);
});

test('health data is included in the prompt only when the caller explicitly supplies it', () => {
  const withoutContext = buildPrompt('General question?', null);
  const withContext = buildPrompt('Explain this reading', { latestVitals: { glucose: 147 } });
  assert.doesNotMatch(withoutContext, /latestVitals/);
  assert.match(withContext, /latestVitals/);
  assert.match(withContext, /Do not diagnose/);
  assert.match(withContext, /Do not invent measurements/);
});
