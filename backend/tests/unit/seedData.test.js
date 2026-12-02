/**
 * Demo-data generator tests (no database required).
 */

const test = require('node:test');
const assert = require('node:assert');

const {
  DEMO_CREDENTIALS,
  DEMO_USER,
  buildDemoVitalsSeries,
  buildDemoReport,
  buildDemoReminders,
  buildDemoAlerts,
  createDeterministicRandom,
  summariseParameters,
} = require('../../utils/seedData');

test('demo credentials match the specification', () => {
  assert.equal(DEMO_CREDENTIALS.email, 'demo@vitalsense.ai');
  assert.equal(DEMO_CREDENTIALS.password, 'Demo@1234');
  assert.equal(DEMO_USER.name, 'Ananya Rao');
  assert.equal(DEMO_USER.age, 52);
  assert.equal(DEMO_USER.gender, 'Female');
  assert.equal(DEMO_USER.bloodGroup, 'B+');
  assert.deepEqual(DEMO_USER.allergies, ['Penicillin', 'Peanuts']);
  assert.deepEqual(DEMO_USER.existingConditions, ['Pre-diabetes', 'Borderline hypertension']);
  assert.deepEqual(DEMO_USER.currentMedications, [
    { name: 'Metformin', dosage: '500 mg' },
    { name: 'Amlodipine', dosage: '5 mg' },
  ]);
  assert.ok(DEMO_USER.emergencyContact.name);
  assert.ok(DEMO_USER.emergencyContact.phone);
});

test('the vitals series covers 14 days with one reading per day', () => {
  const now = new Date('2026-12-01T10:00:00.000Z');
  const series = buildDemoVitalsSeries(now);

  assert.equal(series.length, 14);
  series.forEach((reading, index) => {
    assert.ok(reading.recordedAt instanceof Date);
    if (index > 0) {
      assert.ok(reading.recordedAt > series[index - 1].recordedAt, 'readings must be chronological');
    }
  });

  const days = new Set(series.map((reading) => reading.recordedAt.toISOString().slice(0, 10)));
  assert.equal(days.size, 14);
});

test('the series shows a gradual worsening pattern', () => {
  const series = buildDemoVitalsSeries(new Date('2026-12-01T10:00:00.000Z'));
  const first = series[0];
  const last = series[series.length - 1];

  assert.ok(first.systolic >= 119 && first.systolic <= 126, `first systolic ${first.systolic}`);
  assert.ok(last.systolic >= 141 && last.systolic <= 147, `last systolic ${last.systolic}`);
  assert.ok(first.diastolic >= 75 && first.diastolic <= 81);
  assert.ok(last.diastolic >= 85 && last.diastolic <= 91);
  assert.ok(first.glucose >= 98 && first.glucose <= 106);
  assert.ok(last.glucose >= 142 && last.glucose <= 152);
  assert.ok(first.spo2 >= 97 && first.spo2 <= 99);
  assert.ok(last.spo2 >= 94 && last.spo2 <= 96);
  assert.ok(last.weight > first.weight, 'weight should increase slightly');
  assert.ok(last.heartRate > first.heartRate);
});

test('symptoms only appear during the last few days', () => {
  const series = buildDemoVitalsSeries(new Date('2026-12-01T10:00:00.000Z'));

  series.slice(0, 11).forEach((reading) => assert.deepEqual(reading.symptoms, []));
  series.slice(11).forEach((reading) => assert.ok(reading.symptoms.length > 0));
  assert.ok(series[13].symptoms.includes('blurred_vision'));
});

test('every generated value is inside the physiological ranges used by the model', () => {
  const series = buildDemoVitalsSeries();

  series.forEach((reading) => {
    assert.ok(reading.systolic >= 50 && reading.systolic <= 260);
    assert.ok(reading.diastolic >= 30 && reading.diastolic <= 180);
    assert.ok(reading.diastolic < reading.systolic, 'diastolic must be below systolic');
    assert.ok(reading.glucose >= 20 && reading.glucose <= 700);
    assert.ok(reading.heartRate >= 25 && reading.heartRate <= 250);
    assert.ok(reading.spo2 >= 50 && reading.spo2 <= 100);
    assert.ok(reading.temperature >= 90 && reading.temperature <= 110);
    assert.ok(reading.height === 158);
    assert.ok(reading.weight >= 10 && reading.weight <= 300);
    assert.ok(reading.bmi > 0, 'BMI must be derived from height and weight');
  });
});

test('the generator is deterministic for the same reference date', () => {
  const now = new Date('2026-12-01T10:00:00.000Z');
  assert.deepEqual(buildDemoVitalsSeries(now), buildDemoVitalsSeries(now));
});

test('the deterministic PRNG is reproducible and stays in [0,1)', () => {
  const a = createDeterministicRandom(7);
  const b = createDeterministicRandom(7);
  for (let index = 0; index < 50; index += 1) {
    const value = a();
    assert.equal(value, b());
    assert.ok(value >= 0 && value < 1);
  }
});

test('the demo report contains abnormal glucose and cholesterol values', () => {
  const report = buildDemoReport();

  assert.equal(report.fileType, 'pdf');
  assert.ok(report.fileName.endsWith('.pdf'));
  assert.ok(report.rawTextExtract.length > 0);

  const byName = Object.fromEntries(report.extractedParameters.map((parameter) => [parameter.parameter, parameter]));
  assert.equal(byName['Fasting glucose'].status, 'high');
  assert.equal(byName['Total cholesterol'].status, 'high');
  assert.equal(byName['LDL cholesterol'].status, 'high');
  assert.equal(byName.Hemoglobin.status, 'normal');

  report.extractedParameters.forEach((parameter) => {
    assert.ok(parameter.parameter && parameter.value, 'every parameter needs a name and value');
    assert.ok(parameter.referenceRange, 'reference ranges must be present, never invented as missing');
    assert.ok(['normal', 'high', 'low', 'unknown'].includes(parameter.status));
  });

  assert.match(report.aiSummary, /outside the reference range/);
  assert.match(report.aiSummary, /Reference ranges vary between laboratories/);
});

test('the demo reminders use 08:00, 09:00 and 20:00 with history', () => {
  const reminders = buildDemoReminders(new Date('2026-12-01T10:00:00.000Z'));

  assert.equal(reminders.length, 2);
  const times = reminders.flatMap((reminder) => reminder.reminderTimes).sort();
  assert.deepEqual(times, ['08:00', '09:00', '20:00']);

  reminders.forEach((reminder) => {
    assert.equal(reminder.active, true);
    assert.ok(reminder.history.length > 0);
    reminder.history.forEach((entry) => {
      assert.ok(['pending', 'taken', 'missed'].includes(entry.status));
      assert.ok(entry.scheduledFor instanceof Date);
      if (entry.status !== 'pending') assert.ok(entry.markedAt instanceof Date);
    });
  });

  assert.equal(reminders[0].medicineName, 'Metformin');
  assert.equal(reminders[0].dosage, '500 mg');
});

test('demo alert payloads are derived from observed abnormalities and dated trends', () => {
  const readings = buildDemoVitalsSeries(new Date('2026-12-01T10:00:00.000Z'));
  const alerts = buildDemoAlerts(readings);

  assert.ok(alerts.length >= 2);
  assert.ok(alerts.some((alert) => alert.type === 'abnormal_vital' && alert.meta.field === 'glucose' && alert.meta.value === readings.at(-1).glucose));
  assert.ok(alerts.some((alert) => alert.type === 'worsening_trend' && alert.meta.field === 'systolic'));
  alerts.forEach((alert) => {
    assert.ok(['abnormal_vital', 'worsening_trend'].includes(alert.type));
    assert.ok(['warning', 'critical'].includes(alert.severity));
    assert.ok(alert.message.length > 10);
    assert.equal(alert.read, false);
  });
  assert.deepEqual(buildDemoAlerts([]), []);
});

test('summariseParameters never invents values for an empty report', () => {
  const summary = summariseParameters([]);
  assert.match(summary, /No laboratory values were extracted/);
});
