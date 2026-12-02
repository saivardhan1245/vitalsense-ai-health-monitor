/** Return only the origin of a configured HTTP endpoint, never its credentials, path or query. */

function safeEndpointLabel(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return 'configured endpoint';
    return url.origin;
  } catch {
    return 'configured endpoint';
  }
}

module.exports = { safeEndpointLabel };
