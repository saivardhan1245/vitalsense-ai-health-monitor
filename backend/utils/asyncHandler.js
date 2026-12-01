/**
 * Wrap an async route/controller so rejected promises reach the centralized
 * error handler instead of crashing the process or hanging the request.
 *
 *   router.get('/vitals', asyncHandler(controller.listVitals));
 */

const asyncHandler = (fn) => (req, res, next) => {
  Promise.resolve(fn(req, res, next)).catch(next);
};

module.exports = asyncHandler;
