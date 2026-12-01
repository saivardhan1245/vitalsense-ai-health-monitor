/**
 * Application error type carrying an HTTP status code and optional details.
 * Throwing an ApiError from anywhere in the request cycle is turned into a
 * consistent JSON error response by middleware/errorHandler.js.
 */

class ApiError extends Error {
  /**
   * @param {number} statusCode HTTP status code
   * @param {string} message human readable message
   * @param {Array<object|string>} [details] optional field level details
   * @param {string} [code] optional machine readable code
   */
  constructor(statusCode, message, details = undefined, code = undefined) {
    super(message);
    this.name = 'ApiError';
    this.statusCode = statusCode;
    this.isOperational = true;
    this.details = details;
    this.code = code || ApiError.codeFor(statusCode);
    Error.captureStackTrace(this, this.constructor);
  }

  static codeFor(statusCode) {
    const map = {
      400: 'BAD_REQUEST',
      401: 'UNAUTHORIZED',
      403: 'FORBIDDEN',
      404: 'NOT_FOUND',
      409: 'CONFLICT',
      413: 'PAYLOAD_TOO_LARGE',
      415: 'UNSUPPORTED_MEDIA_TYPE',
      422: 'UNPROCESSABLE',
      429: 'TOO_MANY_REQUESTS',
      500: 'INTERNAL_ERROR',
      502: 'BAD_GATEWAY',
      503: 'SERVICE_UNAVAILABLE',
    };
    return map[statusCode] || 'ERROR';
  }

  static badRequest(message, details) {
    return new ApiError(400, message, details);
  }

  static unauthorized(message = 'Authentication required', details) {
    return new ApiError(401, message, details);
  }

  static forbidden(message = 'You do not have access to this resource', details) {
    return new ApiError(403, message, details);
  }

  static notFound(message = 'Resource not found', details) {
    return new ApiError(404, message, details);
  }

  static conflict(message, details) {
    return new ApiError(409, message, details);
  }

  static unprocessable(message, details) {
    return new ApiError(422, message, details);
  }

  static payloadTooLarge(message, details) {
    return new ApiError(413, message, details);
  }

  static badGateway(message, details) {
    return new ApiError(502, message, details);
  }

  static serviceUnavailable(message, details) {
    return new ApiError(503, message, details);
  }
}

module.exports = ApiError;
