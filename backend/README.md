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
value stops the process with a message naming exactly what to fix.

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
| `ML_SERVICE_URL` | `http://127.0.0.1:9100` | Python/Flask ML service |
| `GEMINI_API_KEY` | *(empty)* | optional; empty = AI features return friendly fallbacks |
| `CLIENT_URL` | `http://localhost:4321,...` | CORS allow-list (comma separated) |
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
| GET | `/api/vitals/export/csv` | Bearer | CSV download (`Content-Disposition: attachment`) |
| GET | `/api/alerts?limit=&severity=&unread=` | Bearer | alert history + `unreadCount` |
| PUT | `/api/alerts/:id/read` | Bearer | mark one alert read (404 for other patients' alerts) |
| PUT | `/api/alerts/read-all` | Bearer | mark every unread alert read |

Authentication uses `Authorization: Bearer <jwt>`; tokens expire after
`JWT_EXPIRES_IN` (7 days by default).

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
├── models/             User · Vitals · Prediction · Report · Reminder · Alert
├── controllers/        auth · profile · vitals · alerts · health   (HTTP layer only)
├── services/           mlService (Flask client: health, metrics, predictAll)
├── routes/             one router per resource, mounted in routes/index.js
└── utils/              ApiError · asyncHandler · jwt · bmi · vitalRanges · csv · mlFeatures · seedData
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
* **CORS**: allow-list from `CLIENT_URL`; other origins get 403.
* **Rate limits**: 200/15 min on `/api/auth`, 600/15 min on `/api`.
* **Body limit**: 1 MB JSON → 413 above that.
* **Secrets**: only in `.env` (git-ignored); nothing is hard-coded.

## Data isolation model

One collection per resource, each document carrying `user: ObjectId`. There is
no admin role and no cross-patient endpoint: the API is patient-only by design.
