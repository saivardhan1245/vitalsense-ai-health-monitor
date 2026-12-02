/**
 * Request validation middleware.
 *
 * A validator inspects the raw payload, throws a 400 ApiError (with per-field
 * details) when anything is wrong, and otherwise returns a *sanitized* object
 * containing only the fields the route may use.
 *
 * `validateBody` replaces `req.body` with that sanitized object, so controllers
 * can never see unexpected keys (mass-assignment protection at the boundary).
 * `validateQuery` stores the sanitized query on `req.validatedQuery`.
 */

function named(wrapper, name) {
  Object.defineProperty(wrapper, 'name', { value: name, configurable: true });
  return wrapper;
}

const validateBody = (validator) =>
  named(
    (req, _res, next) => {
      try {
        req.body = validator(req.body);
        return next();
      } catch (error) {
        return next(error);
      }
    },
    `validateBody(${validator.name})`
  );

const validateQuery = (validator) =>
  named(
    (req, _res, next) => {
      try {
        req.validatedQuery = validator(req.query);
        return next();
      } catch (error) {
        return next(error);
      }
    },
    `validateQuery(${validator.name})`
  );

module.exports = { validateBody, validateQuery };
