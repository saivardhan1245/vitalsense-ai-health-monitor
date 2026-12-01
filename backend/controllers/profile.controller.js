/**
 * Patient profile controller.
 *
 * The update patch is produced by validateProfileUpdate, which whitelists the
 * updatable fields: email, password, risk score and the demo flag can never be
 * modified through this endpoint.
 */

const User = require('../models/User');
const ApiError = require('../utils/ApiError');
const asyncHandler = require('../utils/asyncHandler');

const getProfile = asyncHandler(async function getProfile(req, res) {
  const user = await User.findById(req.user.id);
  if (!user) {
    throw ApiError.notFound('Profile not found.');
  }
  res.json({ user: user.toSafeObject() });
});

const updateProfile = asyncHandler(async function updateProfile(req, res) {
  const patch = req.body;

  const user = await User.findOneAndUpdate(
    { _id: req.user.id },
    { $set: patch },
    { new: true, runValidators: true, context: 'query' }
  );

  if (!user) {
    throw ApiError.notFound('Profile not found.');
  }

  res.json({ user: user.toSafeObject(), updatedFields: Object.keys(patch) });
});

module.exports = { getProfile, updateProfile };
