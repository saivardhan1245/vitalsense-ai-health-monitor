/**
 * Authentication controller: registration, login and "who am I".
 *
 * The request body arrives already validated and sanitized (see
 * middleware/validateRequest.js), so only whitelisted fields are ever used.
 * Passwords are hashed with bcrypt by the User model's pre-save hook and are
 * never returned by any endpoint.
 */

const User = require('../models/User');
const { signToken } = require('../utils/jwt');
const ApiError = require('../utils/ApiError');
const asyncHandler = require('../utils/asyncHandler');

function buildAuthResponse(user) {
  return {
    token: signToken({ id: String(user._id), email: user.email }),
    tokenType: 'Bearer',
    expiresIn: '7d',
    user: user.toSafeObject(),
  };
}

const register = asyncHandler(async function register(req, res) {
  const input = req.body;

  const existing = await User.findOne({ email: input.email }).select('_id').lean();
  if (existing) {
    throw ApiError.conflict('An account with this email already exists. Try signing in instead.', [
      { field: 'email', message: 'This email is already registered.' },
    ]);
  }

  const user = await User.create({
    name: input.name,
    email: input.email,
    password: input.password,
    age: input.age,
    gender: input.gender,
    bloodGroup: input.bloodGroup,
    phone: input.phone,
    allergies: input.allergies,
    existingConditions: input.existingConditions,
    medicalHistory: input.medicalHistory,
    emergencyContact: input.emergencyContact,
    currentMedications: input.currentMedications,
    isDemo: false,
  });

  res.status(201).json(buildAuthResponse(user));
});

const login = asyncHandler(async function login(req, res) {
  const { email, password } = req.body;

  const user = await User.findOne({ email }).select('+password');
  if (!user) {
    // Identical message for unknown email and wrong password: no account enumeration.
    throw ApiError.unauthorized('Invalid email or password.');
  }

  const matches = await user.comparePassword(password);
  if (!matches) {
    throw ApiError.unauthorized('Invalid email or password.');
  }

  res.json(buildAuthResponse(user));
});

const me = asyncHandler(async function me(req, res) {
  const user = await User.findById(req.user.id);
  if (!user) {
    throw ApiError.unauthorized('This account no longer exists.');
  }

  res.json({ user: user.toSafeObject() });
});

module.exports = { register, login, me, buildAuthResponse };
