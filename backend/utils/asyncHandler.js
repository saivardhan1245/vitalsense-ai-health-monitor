/**
 * Wrap an async route/controller so rejected promises reach the centralized
 * error handler instead of crashing the process or hanging the request.
 *
 *   router.get('/vitals', asyncHandler(controller.listVitals));
 *
 * The wrapper takes the name of the function it wraps, which keeps stack traces
 * and route-table dumps readable ("protect", "listReadings", ...).
 */

const asyncHandler = (fn) => {
  const wrapper = (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };

  Object.defineProperty(wrapper, 'name', {
    value: fn && fn.name ? fn.name : 'asyncHandler',
    configurable: true,
  });

  return wrapper;
};

module.exports = asyncHandler;
