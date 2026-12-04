/** Optional educational assistant powered by Groq. It never computes disease probabilities. */
const { getConfig } = require('../config/env');

const GROQ_ENDPOINT = 'https://api.groq.com/openai/v1/chat/completions';
const DEFAULT_GROQ_MODEL = 'openai/gpt-oss-20b';
const REQUEST_TIMEOUT_MS = 30_000;
const ASSISTANT_NAME = 'VitalSense Assistant';

const ASSISTANT_DISCLAIMER =
  'AI Assistant responses are for general educational information only. They are not a medical diagnosis or a substitute for professional medical advice.';

const UNCONFIGURED_REPLY =
  'The AI Assistant is not configured on this server, so no AI response was generated. Please discuss personal health concerns with a qualified clinician; seek urgent care for severe or rapidly worsening symptoms.';

const UNAVAILABLE_REPLY =
  'The AI Assistant is temporarily unavailable, so no AI response was generated. Please try again later or speak with a qualified clinician about personal health concerns.';

const SYSTEM_INSTRUCTION = [
  'You are an educational health-information assistant for VitalSense, not a clinician.',
  'Explain general health concepts, medical terminology, and—when authorized patient data is provided—help the user understand their recorded vitals and experimental risk summary.',
  'Never claim to diagnose any disease or condition.',
  'Never prescribe medications, treatments, or dosages.',
  'Recommend consulting a qualified healthcare professional when appropriate.',
  'If the user describes potentially serious or emergency symptoms (such as chest pain, severe shortness of breath, sudden weakness, or loss of consciousness), clearly advise seeking immediate emergency medical care.',
  'Clearly distinguish recorded health measurements from experimental machine-learning risk predictions, and never present experimental predictions as clinically validated.',
  'Keep responses clear, well-structured, and concise.',
].join(' ');

function summarizeDataUsed(healthContext) {
  if (!healthContext || typeof healthContext !== 'object') return [];
  const used = [];
  if (healthContext.latestVital) used.push('Latest vital signs record');
  if (healthContext.latestExperimentalPrediction) used.push('Latest experimental ML risk summary');
  // Only claim the baseline when it actually reached the prompt: a summary with
  // no established metric was deliberately omitted as insufficient data.
  const baseline = healthContext.personalBaseline;
  if (baseline && ((Array.isArray(baseline.metrics) && baseline.metrics.length)
    || (Array.isArray(baseline.insufficientData) && baseline.insufficientData.length))) {
    used.push('Application-tuned personal baseline (not clinically validated)');
  }
  return used;
}

function unavailableReply(reason, extra = {}) {
  return {
    available: false,
    fallback: true,
    reason,
    assistantName: ASSISTANT_NAME,
    reply: reason === 'unconfigured' ? UNCONFIGURED_REPLY : UNAVAILABLE_REPLY,
    disclaimer: ASSISTANT_DISCLAIMER,
    truncated: false,
    ...extra,
  };
}

function buildMessages({ message, history = [], healthContext = null }) {
  const messages = [{ role: 'system', content: SYSTEM_INSTRUCTION }];

  if (healthContext) {
    messages.push({
      role: 'system',
      content: `Authorized patient health context (recorded data; experimental ML predictions are NOT clinically validated): ${JSON.stringify(healthContext)}`,
    });
  }

  if (Array.isArray(history)) {
    for (const turn of history.slice(-16)) {
      if (turn && (turn.role === 'user' || turn.role === 'assistant') && typeof turn.content === 'string' && turn.content.trim()) {
        messages.push({ role: turn.role, content: turn.content.trim() });
      }
    }
  }

  messages.push({ role: 'user', content: String(message || '').trim() });
  return messages;
}

function extractVisibleContent(data) {
  const choice = data?.choices?.[0];
  if (!choice || !choice.message) return { content: '', finishReason: null };
  const raw = typeof choice.message.content === 'string' ? choice.message.content.trim() : '';
  return {
    content: raw,
    finishReason: choice.finish_reason || null,
  };
}

async function askAssistant({
  message,
  history = [],
  healthContext = null,
  config = getConfig(),
  httpClient = null,
} = {}) {
  if (!config.groqApiKey) return unavailableReply('unconfigured');

  const model = config.groqModel || DEFAULT_GROQ_MODEL;
  const payload = {
    model,
    messages: buildMessages({ message, history, healthContext }),
    temperature: 0.3,
    max_tokens: 1024,
  };

  try {
    let status;
    let data;

    if (httpClient) {
      const response = await httpClient.post(GROQ_ENDPOINT, payload, {
        headers: {
          Authorization: `Bearer ${config.groqApiKey}`,
          'Content-Type': 'application/json',
        },
        timeout: REQUEST_TIMEOUT_MS,
      });
      status = response?.status ?? 200;
      data = response?.data;
    } else {
      const response = await fetch(GROQ_ENDPOINT, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${config.groqApiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      status = response.status;
      if (!response.ok) {
        const err = new Error(`HTTP ${status}`);
        err.status = status;
        throw err;
      }
      data = await response.json();
    }

    if (status < 200 || status >= 300) {
      return unavailableReply(`http_${status}`);
    }

    const { content, finishReason } = extractVisibleContent(data);
    if (!content) {
      console.warn(`[assistant] Empty visible response from Groq model="${model}" finish_reason="${finishReason || 'unknown'}"`);
      return unavailableReply('empty_response');
    }

    const truncated = finishReason === 'length';
    const reply = truncated
      ? `${content}\n\n*(Response was truncated due to length limits. Ask a follow-up question to continue.)*`
      : content;

    return {
      available: true,
      fallback: false,
      assistantName: ASSISTANT_NAME,
      reply,
      disclaimer: ASSISTANT_DISCLAIMER,
      healthContextIncluded: Boolean(healthContext),
      dataUsed: summarizeDataUsed(healthContext),
      truncated,
    };
  } catch (error) {
    const status = error?.status || error?.response?.status;
    const isTimeout = error?.name === 'TimeoutError' || error?.name === 'AbortError' || error?.code === 'ECONNABORTED';
    console.warn(
      `[assistant] Groq request unavailable model="${model}"${status ? ` status=${status}` : ''}${isTimeout ? ' timeout=true' : ''}`
    );
    if (status === 401) return unavailableReply('unauthorized');
    if (status === 429) return unavailableReply('rate_limited');
    if (status >= 500) return unavailableReply('upstream_error');
    if (isTimeout) return unavailableReply('timeout');
    return unavailableReply('provider_unavailable');
  }
}

module.exports = {
  GROQ_ENDPOINT,
  DEFAULT_GROQ_MODEL,
  ASSISTANT_NAME,
  ASSISTANT_DISCLAIMER,
  UNCONFIGURED_REPLY,
  UNAVAILABLE_REPLY,
  SYSTEM_INSTRUCTION,
  buildMessages,
  extractVisibleContent,
  summarizeDataUsed,
  askAssistant,
};
