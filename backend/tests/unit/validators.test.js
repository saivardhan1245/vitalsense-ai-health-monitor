/**
 * Request validator tests - the first line of defence for every endpoint.
 */

const test = require('node:test');
const assert = require('node:assert');

const {
  validateRegister,
  validateLogin,
  validateProfileUpdate,
  validateVitalsCreate,
  validateVitalsListQuery,
  validateTrendsQuery,
  validateAlertsQuery,
} = require('../../middleware/validators');

function expectApiError(fn, statusCode = 400) {
  try {
    fn();
  } catch (error) {
    assert.equal(error.statusCode, statusCode, `expected ${statusCode}, got ${error.statusCode}: ${error.message}`);
    return error;
  }
  throw new Error('expected the validator to throw');
}

// --- registration -----------------------------------------------------------
test('validateRegister accepts a valid payload and strips unknown keys', () => {
  const result = validateRegister({
    name: 'Ananya Rao',
    email: '  Ananya@Example.COM ',
    password: 'Demo@1234',
    age: 52,
    gender: 'female',
    bloodGroup: 'b+',
    isAdmin: true,
    latestRiskScore: 100,
    isDemo: true,
  });

  assert.equal(result.name, 'Ananya Rao');
  assert.equal(result.email, 'ananya@example.com');
  assert.equal(result.password, 'Demo@1234');
  assert.equal(result.age, 52);
  assert.equal(result.gender, 'Female');
  assert.equal(result.bloodGroup, 'B+');
  assert.equal('isAdmin' in result, false);
  assert.equal('latestRiskScore' in result, false);
  assert.equal('isDemo' in result, false);
});

test('validateRegister reports every problem at once', () => {
  const error = expectApiError(() => validateRegister({ name: '', email: 'nope', password: 'abc' }));
  const fields = error.details.map((detail) => detail.field);

  assert.ok(fields.includes('name'));
  assert.ok(fields.includes('email'));
  assert.ok(fields.includes('password'));
});

test('validateRegister enforces the password policy', () => {
  expectApiError(() => validateRegister({ name: 'A B', email: 'a@b.com', password: 'abcdefgh' }), 400);
  expectApiError(() => validateRegister({ name: 'A B', email: 'a@b.com', password: '12345678' }), 400);
  expectApiError(() => validateRegister({ name: 'A B', email: 'a@b.com', password: 'Ab1' }), 400);
  assert.doesNotThrow(() => validateRegister({ name: 'A B', email: 'a@b.com', password: 'Abcdef12' }));
});

test('validateRegister rejects out-of-range profile fields', () => {
  const error = expectApiError(() =>
    validateRegister({ name: 'A B', email: 'a@b.com', password: 'Abcdef12', age: 250, gender: 'Robot' })
  );
  const fields = error.details.map((detail) => detail.field);
  assert.ok(fields.includes('age'));
  assert.ok(fields.includes('gender'));
});

// --- login ------------------------------------------------------------------
test('validateLogin requires both email and password', () => {
  expectApiError(() => validateLogin({}));
  expectApiError(() => validateLogin({ email: 'a@b.com' }));
  expectApiError(() => validateLogin({ password: 'Abcdef12' }));

  const result = validateLogin({ email: 'A@B.com', password: 'Demo@1234' });
  assert.equal(result.email, 'a@b.com');
  assert.equal(result.password, 'Demo@1234');
});

// --- profile ----------------------------------------------------------------
test('validateProfileUpdate whitelists updatable fields and ignores email/password', () => {
  const patch = validateProfileUpdate({
    name: 'New Name',
    email: 'attacker@evil.com',
    password: 'Hacked@123',
    latestRiskScore: 100,
    isDemo: false,
    allergies: ['Penicillin'],
  });

  assert.equal(patch.name, 'New Name');
  assert.deepEqual(patch.allergies, ['Penicillin']);
  assert.equal('email' in patch, false);
  assert.equal('password' in patch, false);
  assert.equal('latestRiskScore' in patch, false);
  assert.equal('isDemo' in patch, false);
});

test('validateProfileUpdate rejects a body with no updatable fields', () => {
  expectApiError(() => validateProfileUpdate({ email: 'attacker@evil.com' }), 400);
  expectApiError(() => validateProfileUpdate({}), 400);
});

test('validateProfileUpdate validates nested emergency contact and medications', () => {
  const error = expectApiError(() =>
    validateProfileUpdate({ emergencyContact: { relation: 'Spouse' } })
  );
  const fields = error.details.map((detail) => detail.field);
  assert.ok(fields.includes('emergencyContact.name'));
  assert.ok(fields.includes('emergencyContact.phone'));

  const patch = validateProfileUpdate({
    emergencyContact: { name: 'Rohan Rao', phone: '+91 98480 55662', relation: 'spouse' },
    currentMedications: [{ name: 'Metformin', dosage: '500 mg' }],
  });
  assert.equal(patch.emergencyContact.relation, 'Spouse');
  assert.deepEqual(patch.currentMedications, [{ name: 'Metformin', dosage: '500 mg' }]);

  const medicationError = expectApiError(() =>
    validateProfileUpdate({ currentMedications: [{ name: 'Metformin' }] })
  );
  assert.ok(medicationError.details.some((detail) => detail.field === 'currentMedications[0].dosage'));
});

// --- vitals -----------------------------------------------------------------
test('validateVitalsCreate accepts a full reading and rejects unknown symptoms', () => {
  const reading = validateVitalsCreate({
    systolic: 130,
    diastolic: 84,
    glucose: 110,
    heartRate: 76,
    spo2: 97.5,
    temperature: 98.6,
    height: 158,
    weight: 68,
    symptoms: ['fatigue', 'headache'],
  });

  assert.equal(reading.systolic, 130);
  assert.equal(reading.spo2, 97.5);
  assert.deepEqual(reading.symptoms, ['fatigue', 'headache']);

  const error = expectApiError(() =>
    validateVitalsCreate({ systolic: 120, symptoms: ['not-a-symptom'] })
  );
  assert.ok(error.details.some((detail) => detail.field === 'symptoms'));
});

test('validateVitalsCreate rejects impossible readings', () => {
  expectApiError(() => validateVitalsCreate({ systolic: 480 }));
  expectApiError(() => validateVitalsCreate({ spo2: 140 }));
  expectApiError(() => validateVitalsCreate({ glucose: 'high' }));
  expectApiError(() => validateVitalsCreate({ heartRate: true }));
});

test('validateVitalsCreate rejects diastolic >= systolic', () => {
  const error = expectApiError(() => validateVitalsCreate({ systolic: 100, diastolic: 120 }));
  assert.ok(error.details.some((detail) => detail.field === 'diastolic'));
});

test('validateVitalsCreate requires at least one measurement', () => {
  expectApiError(() => validateVitalsCreate({}));
  expectApiError(() => validateVitalsCreate({ symptoms: ['fatigue'] }));
});

test('validateVitalsCreate accepts a future-dated reading only within a small window', () => {
  expectApiError(() => validateVitalsCreate({ systolic: 120, recordedAt: new Date(Date.now() + 86400000).toISOString() }));
  assert.doesNotThrow(() =>
    validateVitalsCreate({ systolic: 120, recordedAt: new Date(Date.now() - 3600000).toISOString() })
  );
});

// --- query validators -------------------------------------------------------
test('validateVitalsListQuery clamps limit and rejects a bad days value', () => {
  assert.deepEqual(validateVitalsListQuery({}), { limit: 100, days: null });
  assert.equal(validateVitalsListQuery({ limit: 5000 }).limit, 500);
  assert.equal(validateVitalsListQuery({ limit: 0 }).limit, 1);
  assert.equal(validateVitalsListQuery({ days: 7 }).days, 7);
  expectApiError(() => validateVitalsListQuery({ days: 'abc' }));
});

test('validateTrendsQuery defaults to 14 days and validates the metric', () => {
  assert.deepEqual(validateTrendsQuery({}), { days: 14, metric: null });
  assert.equal(validateTrendsQuery({ days: 30, metric: 'glucose' }).metric, 'glucose');
  expectApiError(() => validateTrendsQuery({ metric: 'cholesterol' }));
});

test('validateAlertsQuery validates severity and limit', () => {
  assert.deepEqual(validateAlertsQuery({}), { limit: 50, severity: null, unread: false });
  assert.deepEqual(validateAlertsQuery({ severity: 'critical', unread: 'true' }), {
    limit: 50,
    severity: 'critical',
    unread: true,
  });
  expectApiError(() => validateAlertsQuery({ severity: 'deadly' }));
});
