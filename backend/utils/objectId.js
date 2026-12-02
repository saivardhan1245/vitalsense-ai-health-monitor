/**
 * Small ObjectId helpers used by controllers and validators.
 */

const mongoose = require('mongoose');

function isValidObjectId(value) {
  return mongoose.isValidObjectId(value);
}

/** Convert to ObjectId or throw a 400-style result via the supplied error factory. */
function parseObjectId(value, errorFactory) {
  if (!isValidObjectId(value)) {
    if (typeof errorFactory === 'function') return errorFactory(value);
    return null;
  }
  return new mongoose.Types.ObjectId(String(value));
}

module.exports = { isValidObjectId, parseObjectId };
