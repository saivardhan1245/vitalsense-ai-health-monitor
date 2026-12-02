/**
 * Client for the Python/Flask ML service (ml-service/app.py, port 9100).
 *
 * Rules enforced here:
 *   - Predictions always come from the ML service's `predict_proba` output.
 *   - If the service is unreachable, slow, or returns something malformed the
 *     caller receives a 502 ApiError. A probability is NEVER fabricated.
 */

const axios = require('axios');
const { getConfig } = require('../config/env');
const ApiError = require('../utils/ApiError');
const { safeEndpointLabel } = require('../utils/safeEndpointLabel');

const DISCLAIMER =
  'AI Assistant responses are for general educational information only. ' +
  'They are not a medical diagnosis or a substitute for professional medical advice.';
const PREDICTION_DISCLAIMER =
  'Experimental model-generated risk estimates based on synthetic demonstration data. ' +
  'These models are not clinically validated. Outputs are for education only, ' +
  'are not a medical diagnosis and do not replace advice from a qualified clinician.';

function createClient() {
  const { mlServiceUrl, mlServiceTimeoutMs } = getConfig();
  return axios.create({
    baseURL: mlServiceUrl,
    timeout: mlServiceTimeoutMs,
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
  });
}

function describeAxiosError(error) {
  if (error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT') {
    return `The ML service did not answer within ${getConfig().mlServiceTimeoutMs} ms.`;
  }
  if (error.response) {
    return `ML service responded with HTTP ${error.response.status}.`;
  }
  if (error.code === 'ECONNREFUSED') {
    return `Connection refused - is the ML service running at ${safeEndpointLabel(getConfig().mlServiceUrl)}?`;
  }
  // Axios messages can embed the complete request URL, including user-info or
  // secret query parameters. Return a stable diagnostic instead of echoing it.
  return `ML service request failed${error.code ? ` (${String(error.code).slice(0, 40)})` : ''}.`;
}

function toBadGateway(error, context) {
  if (error.response && error.response.status === 400) {
    const body = error.response.data || {};
    return ApiError.badRequest(
      `The ML service rejected the patient data for ${context}.`,
      Array.isArray(body.details) && body.details.length ? body.details : [body.error || 'Invalid input']
    );
  }
  if (error.response && error.response.status === 503) {
    return ApiError.serviceUnavailable(
      'The ML service has no trained models loaded. Run "python train_model.py" inside ml-service.',
      Array.isArray(error.response.data?.details) ? error.response.data.details : undefined
    );
  }
  return ApiError.badGateway(
    `The ML prediction service is unavailable (${describeAxiosError(error)}). Start it with "python app.py" inside the ml-service folder.`
  );
}

/** Liveness probe used by GET /api/health. Never throws. */
async function checkHealth() {
  try {
    const { data } = await createClient().get('/health', { timeout: 3000 });
    return {
      reachable: true,
      status: data.status,
      readyForPredictions: Boolean(data.readyForPredictions),
      models: data.models || {},
      serviceVersion: data.version || null,
    };
  } catch (error) {
    return {
      reachable: false,
      status: 'unreachable',
      readyForPredictions: false,
      models: {},
      error: describeAxiosError(error),
    };
  }
}

/** Model evaluation metrics for one or both diseases. */
async function getModelMetrics(disease = undefined) {
  try {
    const { data } = await createClient().get('/metrics', {
      params: disease ? { disease } : undefined,
    });
    return data;
  } catch (error) {
    throw toBadGateway(error, disease ? `the ${disease} model` : 'model metrics');
  }
}

function assertValidPrediction(prediction, diseaseKey) {
  const problems = [];
  if (!prediction || typeof prediction !== 'object') problems.push(`${diseaseKey}: response is not an object`);
  else {
    if (typeof prediction.probability !== 'number' || !Number.isFinite(prediction.probability)) {
      problems.push(`${diseaseKey}: probability is not a finite number`);
    } else if (prediction.probability < 0 || prediction.probability > 100) {
      problems.push(`${diseaseKey}: probability ${prediction.probability} is outside 0-100`);
    }
    if (!['Low', 'Moderate', 'High'].includes(prediction.riskLevel)) {
      problems.push(`${diseaseKey}: riskLevel "${prediction.riskLevel}" is not recognised`);
    }
    if (prediction.diseaseKey !== diseaseKey) {
      problems.push(`${diseaseKey}: service returned diseaseKey "${prediction.diseaseKey}"`);
    }
    if (typeof prediction.modelUsed !== 'string' || !prediction.modelUsed) {
      problems.push(`${diseaseKey}: modelUsed is missing`);
    }
  }
  return problems;
}

/**
 * Run both disease models for one patient payload.
 * @returns {{diabetes: object, heartDisease: object, predictions: object[], disclaimer: string, generatedAt: string}}
 */
async function predictAll(payload) {
  let data;
  try {
    const response = await createClient().post('/predict/all', payload);
    data = response.data;
  } catch (error) {
    throw toBadGateway(error, 'this prediction');
  }

  const predictions = Array.isArray(data && data.predictions) ? data.predictions : [];
  if (predictions.length !== 2) {
    throw ApiError.badGateway('The ML service returned an unexpected number of predictions.', [
      { field: 'predictions', message: `Expected 2 predictions, received ${predictions.length}.` },
    ]);
  }

  const problems = predictions.flatMap((prediction) =>
    assertValidPrediction(prediction, prediction && prediction.diseaseKey ? prediction.diseaseKey : 'unknown')
  );
  if (problems.length) {
    throw ApiError.badGateway('The ML service returned an invalid prediction payload.', problems);
  }

  const diabetes = predictions.find((prediction) => prediction.diseaseKey === 'diabetes');
  const heartDisease = predictions.find((prediction) => prediction.diseaseKey === 'heart_disease');

  if (!diabetes || !heartDisease) {
    throw ApiError.badGateway('The ML service did not return both disease predictions.');
  }

  return {
    diabetes,
    heartDisease,
    predictions,
    disclaimer: data.disclaimer || PREDICTION_DISCLAIMER,
    generatedAt: data.generatedAt || new Date().toISOString(),
  };
}

module.exports = {
  checkHealth,
  getModelMetrics,
  predictAll,
  DISCLAIMER,
  PREDICTION_DISCLAIMER,
  describeAxiosError,
};
