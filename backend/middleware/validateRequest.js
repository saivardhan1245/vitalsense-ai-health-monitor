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

const validateBody = (validator) => (req, _res, next) => {
  try {
    req.body = validator(req.body);
    return next();
  } catch (error) {
    return next(error);
  }
};

const validateQuery = (validator) => (req, _res, next) => {
  try {
    req.validatedQuery = validator(req.query);
    return next();
  } catch (error) {
    return next(error);
  }
};

module.exports = { validateBody, validateQuery };
