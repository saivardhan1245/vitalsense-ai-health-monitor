# Backend tests

Two tiers, because the second one needs infrastructure that not every machine
has running.

## Tier 1 — no database required

```powershell
cd backend
npm test          # runs `node --test`
```

Covers everything that does not touch MongoDB:

| File | What it verifies |
| --- | --- |
| `tests/unit/env.test.js` | startup configuration validation (ports, URIs, secrets, CORS allow-list) |
| `tests/unit/validators.test.js` | every request validator: whitelists, mass-assignment protection, impossible readings |
| `tests/unit/models.test.js` | Mongoose schema contracts: enums, ranges, BMI derivation, password handling, never exposing hashes |
| `tests/unit/vitalRanges.test.js` | abnormal-value thresholds (warning/critical) and severity ordering |
| `tests/unit/bmi.test.js`, `csv.test.js`, `jwt.test.js` | BMI maths, CSV export format, token sign/verify/expiry |
| `tests/unit/seedData.test.js` | the 14-day demo series (worsening trend, valid ranges, determinism) |
| `tests/unit/mlFeatures.test.js` | the exact feature payload sent to the ML service |
| `tests/unit/auth.test.js` | the `protect` middleware (missing/invalid/expired/foreign tokens) |
| `tests/unit/socket.test.js` | real Socket.IO server: JWT handshake, room assignment, cross-patient isolation |
| `tests/http/bootstrap.test.js` | a **real spawned server** with MongoDB unreachable: security headers, CORS allow/deny, 404/400/401/413 shapes, rate limiting (429), degraded health report, and the live ML-service probe |

## Tier 2 — integration (requires MongoDB)

```powershell
# 1. start MongoDB
# 2. optionally start the ML service:  cd ml-service; python app.py
cd backend
npm run test:api
```

`tests/api/run.js` boots the real Express server in-process against a
**separate test database** (`TEST_MONGO_URI`, default `<MONGO_URI>_test`, so
developer data is never touched), creates two throwaway patients and verifies:

* registration, duplicate email, password policy, login, `/api/auth/me`
* profile read/update plus mass-assignment resistance
* vitals create/list/latest/trends/CSV export with BMI derivation and abnormality detection
* **patient isolation** — patient B cannot read or modify patient A's readings, profile or alerts (404, not 403, so nothing leaks)
* alerts list/filters/mark-read/mark-all-read with unread counts
* **Socket.IO delivery** — the owner's socket receives `health_alert`, the other patient's socket receives nothing, invalid tokens are rejected
* consistent JSON error shapes

Everything the suite creates is deleted at the end.

> If MongoDB is not installed you will see `Integration test run failed to
> start: ... ECONNREFUSED`. Install MongoDB (see the project README) and retry.
