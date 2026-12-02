/** Endpoint diagnostics must never expose credential-bearing URLs. */

const test = require('node:test');
const assert = require('node:assert');

process.env.ML_SERVICE_URL = 'https://ml-user:ml-password@ml.example:8443/private/path?token=query-secret';
const { safeEndpointLabel } = require('../../utils/safeEndpointLabel');
const { describeAxiosError } = require('../../services/mlService');

const PRIVATE_VALUES = ['ml-user', 'ml-password', '/private/path', 'query-secret'];

test('endpoint labels expose only the protocol, host and port', () => {
  const label = safeEndpointLabel(process.env.ML_SERVICE_URL);
  assert.equal(label, 'https://ml.example:8443');
  PRIVATE_VALUES.forEach((value) => assert.equal(label.includes(value), false));
});

test('malformed endpoints use a safe placeholder', () => {
  assert.equal(safeEndpointLabel('not a URL'), 'configured endpoint');
  assert.equal(safeEndpointLabel('file:///etc/passwd'), 'configured endpoint');
});

test('ML connection diagnostics sanitize credential-bearing URLs and Axios messages', () => {
  const refused = describeAxiosError({ code: 'ECONNREFUSED', message: 'connect ECONNREFUSED' });
  assert.equal(refused, 'Connection refused - is the ML service running at https://ml.example:8443?');

  const generic = describeAxiosError({ code: 'ENOTFOUND', message: `Request to ${process.env.ML_SERVICE_URL} failed` });
  assert.equal(generic, 'ML service request failed (ENOTFOUND).');
  PRIVATE_VALUES.forEach((value) => {
    assert.equal(refused.includes(value), false);
    assert.equal(generic.includes(value), false);
  });
});

test('upstream HTTP diagnostics omit arbitrary response bodies', () => {
  const message = describeAxiosError({
    response: { status: 500, data: { message: `failed at ${process.env.ML_SERVICE_URL}` } },
  });
  assert.equal(message, 'ML service responded with HTTP 500.');
  PRIVATE_VALUES.forEach((value) => assert.equal(message.includes(value), false));
});
