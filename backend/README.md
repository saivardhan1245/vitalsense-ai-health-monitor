# VitalSense Pro — Backend (Node.js + Express + MongoDB)

Patient-facing REST API for the VitalSense Pro health monitoring platform.
Disease predictions are served by the Python ML service (`../ml-service`, port
9100); this API never invents a probability.

## Quick start (Windows PowerShell)

```powershell
cd backend
npm install
# start MongoDB first (see the project README), then:
npm run seed      # optional: create the demo patient + 14 days of demo data
npm run dev       # nodemon, or: npm start
```

The API listens on **http://127.0.0.1:7070** (override with `PORT`/`HOST` in
`.env`). Environment variables are validated at startup — a missing or invalid
value stops the process with a message naming exactly what to fix. The browser
uses the frontend's same-origin `/api` and `/socket.io` proxy; it does not call
the ML service on port 9100 directly.

## Scripts

| Command | Purpose |
| --- | --- |
| `npm start` | start the API (`node server.js`) |
| `npm run dev` | start with nodemon (auto-restart on file changes) |
| `npm run seed` | (re)create the demo patient and demo data |
| `npm test` | Tier 1 tests — **no MongoDB required** |
| `npm run test:api` | Tier 2 integration tests — **requires MongoDB** |

See [`tests/README.md`](tests/README.md) for what each tier covers.

## Configuration

Copy `.env.example` to `.env`. Every variable has a safe local default:

| Variable | Default | Notes |
| --- | --- | --- |
| `NODE_ENV` | `development` | `production` rejects the placeholder JWT secret |
| `HOST` | `127.0.0.1` | use `0.0.0.0` only if another device must reach the API |
| `PORT` | `7070` | |
| `MONGO_URI` | — | **required**, `mongodb://` or `mongodb+srv://` |
| `JWT_SECRET` | — | **required**, ≥ 16 chars |
| `JWT_EXPIRES_IN` | `7d` | |
| `ML_SERVICE_URL` | `http://127.0.0.1:9100` | Python/Flask ML service; predictions fail honestly if unavailable |
| `GEMINI_API_KEY` | *(empty)* | optional assistant provider key; empty = explicit unavailable response |
| `AI_ASSISTANT_MODEL` | `gemini-2.0-flash` | validated Gemini model identifier |
| `CLIENT_URL` | `http://localhost:4321,...` | Strict CORS allow-list for direct browser calls; the CRA same-origin proxy strips `Origin` for local `/api` and `/socket.io` requests |
| `BCRYPT_ROUNDS` | `12` | password hashing cost |
| `TRUST_PROXY` | `0` | set `1` behind a reverse proxy so rate limits see real client IPs |
| `DB_CONNECT_ATTEMPTS` / `DB_CONNECT_DELAY_MS` | `10` / `3000` | startup retries |

## Endpoints

All responses are JSON. Errors share one shape:

```json
{ "success": false, "statusCode": 400, "error": "BAD_REQUEST",
  "message": "Validation failed for one or more fields.",
  "details": [{ "field": "systolic", "message": "must be at most 260" }],
  "timestamp": "2026-12-01T10:00:00.000Z" }
```

| Method | Path | Auth | Description |
| --- | --- | :--- | --- |
| GET | `/ping` | – | liveness probe |
| GET | `/api` | – | list of mounted endpoints |
| GET | `/api/health` | – | API + MongoDB + ML service status (never throws) |
| POST | `/api/auth/register` | – | create a patient account → `{ token, user }` |
| POST | `/api/auth/login` | – | email + password → `{ token, user }` |
| GET | `/api/auth/me` | Bearer | current patient |
| GET | `/api/profile` | Bearer | patient profile |
| PUT | `/api/profile` | Bearer | update whitelisted profile fields only |
| POST | `/api/vitals` | Bearer | add a reading (BMI derived, abnormal values reported) |
| GET | `/api/vitals?limit=&days=` | Bearer | readings, chronological |
| GET | `/api/vitals/latest` | Bearer | most recent reading + abnormality findings |
| GET | `/api/vitals/trends?days=&metric=` | Bearer | chart series + per-metric statistics |
| GET | `/api/vitals/baseline?days=` | Bearer | personal baseline and deviation status |
| GET | `/api/vitals/export/csv` | Bearer | CSV download (`Content-Disposition: attachment`) |
| GET | `/api/alerts?limit=&severity=&unread=` | Bearer | persisted alert history + unread counts |
| PUT | `/api/alerts/:id/read` | Bearer | mark one alert read (404 for other patients' alerts) |
| PUT | `/api/alerts/read-all` | Bearer | mark every unread alert read |
| POST | `/api/predictions/run` | Bearer | call both real ML models, persist their outputs, derive the overall score |
| GET | `/api/predictions` | Bearer | owner-scoped prediction history |
| GET | `/api/predictions/latest` | Bearer | latest saved model batch |
| GET | `/api/predictions/:batchId` | Bearer | retrieve one owner-scoped prediction batch |
| GET/POST | `/api/reminders` | Bearer | list/create medication schedules |
| GET/PUT/DELETE | `/api/reminders/:id` | Bearer | read/update/deactivate an owner schedule |
| POST | `/api/reminders/:id/doses` | Bearer | mark one scheduled dose taken or missed |
| GET | `/api/summary/visit?days=` | Bearer | doctor visit summary data (owner only) |
| GET | `/api/summary/visit.pdf?days=` | Bearer | doctor visit summary PDF (owner only) |
| GET | `/api/assistant/status` | Bearer | report whether the optional assistant is configured |
| POST | `/api/assistant/chat` | Bearer | request educational information; health context is opt-in |

Authentication uses `Authorization: Bearer <jwt>`; tokens expire after
`JWT_EXPIRES_IN` (7 days by default).

### Phase 3 behavior and data handling

* **Prediction and overall risk**: `POST /api/predictions/run` calls the Python
  service for both diseases and persists the returned probabilities, model
  names, factors, feature importance and input snapshot. The overall score is
  the higher of the two real probabilities (not a separate fabricated model).
  Categories use the same 35% / 70% thresholds as the ML service. The models
  are experimental and trained on synthetic demonstration data, not clinically
  validated; the API and UI label the output accordingly. If the service is
  unavailable or not ready, the endpoint returns an error and writes no score.
* **Trends and alerts**: readings are analyzed against the configured reference
  ranges using a least-squares slope over elapsed time. A worsening signal needs
  at least three dated observations spanning a day, a value outside range and a
  change above the metric noise floor. Alerts are stored before being pushed to
  the owner's Socket.IO room. A partial unique index on owner plus deduplication
  key prevents duplicate alert writes across retries and concurrent workers.
* **Personal baseline**: each patient's own values for systolic, diastolic,
  glucose, heart rate and SpO2 are summarised with the median and the median
  absolute deviation (MAD). A reading is flagged only when its robust z-score
  reaches the metric threshold **and** the absolute change exceeds a per-metric
  floor, so small wobble in a very stable series does not alert. At least 5 valid
  readings per metric are required before a baseline exists. Alerts are
  deduplicated on the first reading of a deviation episode, giving one alert per
  episode rather than one per reading. This is descriptive monitoring of the
  patient's own pattern and is not a diagnosis.
* **Reminders**: frequencies are `once_daily`, `twice_daily`, `three_times_daily`
  or `as_needed`; fixed schedules require the matching number of unique `HH:MM`
  times. The cron worker runs each minute using the server's local timezone,
  creates dose history idempotently, retries idempotent due alerts, and marks
  unanswered doses missed after two hours. End dates are inclusive. A dose status
  can be finalized once as `taken` or `missed`; reminder deletion is a soft
  deactivation that preserves dose history.
* **Visit summary**: `services/visitSummary.js` assembles the patient's own
  records (readings, trends, personal baseline, medicines, adherence, symptoms,
  latest model estimates) and renders them with `pdfkit` into an A4 PDF. Every
  query is scoped to `req.user.id`; a user id is never read from the request.
  Unrecorded measurements print as "Not recorded" rather than being estimated.
  The document contains no laboratory section and labels model output as
  experimental and not clinically validated.
* **Assistant**: the Gemini-backed educational endpoint is optional. Without a
  configured key it reports that no response was generated. Patient context is
  read from owner-scoped records only when `includeHealthContext: true` is sent;
  assistant output is not a diagnosis or prescription.

### Socket.IO

```js
import { io } from 'socket.io-client';
const socket = io('http://localhost:7070', { auth: { token } });
socket.on('health_alert', (alert) => { /* live alert */ });
```

* The JWT is read from the handshake (`auth.token`) and verified before the
  connection is accepted.
* Each socket joins exactly one room, `user_<id>`, derived from the token.
  Clients cannot join, leave or subscribe to rooms — attempts receive an
  `error_message` event.
* `emitToUser(userId, 'health_alert', payload)` is the only push path, so an
  alert can never reach another patient's browser.

## Architecture

```
server.js               bootstrap: env → app → http server → socket.io → mongo (retries)
├── config/             env.js (validated config) · db.js (connection + status) · constants.js
├── middleware/         auth (JWT + requireDatabase) · validators · validateRequest
│                       security (helmet + CORS allow-list) · rateLimiter · errorHandler
├── models/             User · Vitals · Prediction · Reminder · Alert
├── controllers/        auth · profile · vitals · alerts · predictions · reminders · assistant · visitSummary
├── services/           mlService · riskScoring · alertEngine · reminderScheduler · assistantService · visitSummary
├── routes/             one router per resource, mounted in routes/index.js
└── utils/              ApiError · asyncHandler · jwt · bmi · vitalRanges · trendAnalysis · personalBaseline · csv · mlFeatures · seedData
```

Request flow: `rate limiter → body parser → validation middleware (sanitized
req.body) → requireDatabase (503 when MongoDB is down) → protect (JWT) →
controller → model (always scoped to req.user.id)`.

### Security

* **Ownership**: every query filters on the authenticated patient id; foreign
  ids return 404 (not 403) so document existence never leaks.
* **Mass assignment**: validators rebuild the payload from a whitelist; `email`,
  `password`, `isDemo` and risk scores cannot be written through the API.
* **Passwords**: bcrypt (cost 12), never selected by default, stripped by
  `toJSON`/`toObject`, never logged.
* **Headers**: Helmet (`X-Frame-Options: DENY`, `nosniff`, no-referrer, …).
* **CORS**: direct browser requests must match the `CLIENT_URL` allow-list; other origins get 403. The CRA development proxy forwards same-origin `/api` and `/socket.io` requests and removes the browser `Origin` header, so the allow-list need not be opened for the preview host.
* **Rate limits**: 200/15 min on `/api/auth`, 600/15 min on `/api`, and 30/15 min on `/api/assistant/chat`.
* **Body limits**: 1 MB JSON → 413 above that.
* **Secrets**: only in `.env` (git-ignored); nothing is hard-coded.

## Data isolation model

One collection per resource, each document carrying `user: ObjectId`. There is
no admin role and no cross-patient endpoint: the API is patient-only by design.
