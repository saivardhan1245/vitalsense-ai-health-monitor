# VitalSense AI Health Monitor

A patient-facing health monitoring app with a React portal, an authenticated
Node/Express API, MongoDB persistence, and a Python ML service. Risk estimates
are experimental demonstrations trained on synthetic data; they are not
clinically validated and are not diagnoses.
## Contents

- [Features](#features) — accounts, vitals, risk prediction, reports, reminders, alerts, AI assistant, emergency QR
- [API reference](#api-reference)
- [Environment variables](#environment-variables)
- [Error responses](#error-responses)
- [Test coverage](#test-coverage)
- [Project layout](#project-layout)
- [Demo data](#demo-data)
- [Limitations](#limitations)
- [Local development](#local-development)
- [Default ports](#default-ports)

## Features

Everything below runs against the authenticated Node API; the browser never
talks to the ML service or MongoDB directly. Each area lists the API routes it
uses so the behaviour can be verified without reading the source.

### Accounts and session

- **Registration and login** with email + password, bcrypt hashing and JWT
  sessions (`POST /api/auth/register`, `POST /api/auth/login`,
  `GET /api/auth/me`).
- **Protected routes**: every health resource is scoped to the signed-in
  patient, so one account can never read another account's data.
- **Session expiry handling**: a `401` on any authenticated call clears the
  stored token and returns the user to the login screen.
- **Light and dark themes** with a persistent toggle in the app shell.
- **Patient profile** (name, date of birth, sex, height, weight, blood group,
  emergency contact and phone) used by BMI, the risk models and the emergency
  QR card (`GET|PUT /api/profile`).

### Vitals tracking

- **Log a reading** with systolic/diastolic blood pressure, blood glucose,
  heart rate, SpO₂, temperature, height, weight and optional symptoms
  (`POST /api/vitals`).
- **Automatic BMI** calculated from height and weight, plus a **health risk
  score** derived from the reading.
- **Out-of-range flagging** for each measurement against clinical thresholds,
  with per-field severity, so the response states which value is abnormal and
  why rather than only that something was (`abnormalities` in the response).
- **History, latest reading and trends** over a chosen window
  (`GET /api/vitals`, `GET /api/vitals/latest`, `GET /api/vitals/trends`),
  including deviation-based trend ranking.
- **CSV export** of the patient's full reading history
  (`GET /api/vitals/export/csv`).
- **Interactive charts** for every trended metric in the portal.

### Experimental risk prediction

- **Diabetes and heart-disease risk estimates** from two locally trained
  scikit-learn models served by the Python ML service
  (`POST /api/predictions/run`, `GET /api/predictions/latest`,
  `GET /api/predictions`, `GET /api/predictions/:batchId`).
- **Model source of truth**: every probability comes from
  `model.predict_proba()`; when the model artifacts are missing the API
  answers `503` instead of inventing a number.
- **Batch results** carry the feature values used, the risk band and the
  contributors behind the score.
- **Prominent disclaimer**: estimates are trained on synthetic data, are
  experimental and are not a diagnosis.

### Health reports and lab extraction

- **Upload a PDF, PNG or JPG** report. The file signature is verified, the
  media type must match the extension, and files are stored under private
  per-user keys and served only after an ownership lookup.
- **PDF text extraction** with the printed reference range and H/L/N flag
  parsed for each row (`POST /api/reports`).
- **PaddleOCR first, Tesseract fallback** for images: the recognizer is asked
  for the image text, and if the ML service is unavailable or returns nothing
  the request degrades to local Tesseract instead of failing.
- **Paste Report Text** (`POST /api/reports/text`): paste a printed report or a
  Markdown table instead of uploading a file. Markdown pipes, `|---|`
  separator rows, bold and backtick cell formatting are normalised before
  parsing, and the pasted text itself is stored verbatim.
- **Deterministic lab parser**: only explicitly printed numeric rows are
  extracted, and each value is classified from the report's own H/L/N flag or
  a numeric comparison against the range printed on that same line. Missing
  values are never filled in and never assumed normal.
- **Review-before-verify workflow**: extracted rows arrive as
  `review_required`, can be corrected or cancelled by the patient
  (`POST /api/reports/:id/verify`, `POST /api/reports/:id/cancel-review`) and
  only verified results feed trends and the AI assistant.
- **Report library** with per-report detail, extracted values, status badges,
  download of the original file and a confirmation dialog before deletion
  (`GET /api/reports`, `GET /api/reports/:id`,
  `GET /api/reports/:id/download`, `DELETE /api/reports/:id`).
- **Verified lab trends** across reports (`GET /api/reports/trends`).

### Medicine reminders

- **Create reminders** with medicine name, dose, frequency (once/twice/three
  times daily or as needed), times of day and an optional start/end date
  (`GET|POST /api/reminders`).
- **Minute-resolution scheduler** (`node-cron`) that creates a dose entry when
  a scheduled time arrives and catches up on a missed tick within one minute.
- **Dose tracking** — mark a dose taken or missed, which drives adherence
  history (`POST /api/reminders/:id/doses`).
- **Edit, pause and deactivate** a reminder without losing its history
  (`GET|PUT|DELETE /api/reminders/:id`).

### Alerts and notifications

- **Automatic alerts** for abnormal vitals, abnormal lab results, high risk
  predictions and due/missed medicine doses.
- **Idempotent generation** — every alert carries a dedupe key with a unique
  partial index, so retries, concurrent requests and multiple API instances
  cannot create duplicates.
- **Read/unread state** with mark-one and mark-all-read
  (`GET /api/alerts`, `PUT /api/alerts/:id/read`,
  `PUT /api/alerts/read-all`).
- **Live push over Socket.IO** to the owning patient only; unread counts and
  the alerts page update without a refresh.

### AI Health Assistant

- **Groq-backed assistant** (`POST /api/assistant/chat`) with a
  clinic-inspired "Medical Teal" chat UI, new-chat support and
  conversation-scoped history.
- **Grounded context**: the assistant is given the patient's latest vitals,
  latest *verified* lab results and latest experimental risk band, so answers
  refer to the patient's own recorded data.
- **Honest degradation**: with no `GROQ_API_KEY` the status endpoint reports
  the assistant as unconfigured and the UI says so instead of failing
  silently; an empty upstream response is logged and surfaced as such.
- **Safety framing**: the assistant explains results and suggests consulting a
  clinician; it does not diagnose and does not replace the deterministic
  parsers or the risk models.

### Emergency QR card

- **On-device QR generation** (`qrcode` in the browser) from profile fields
  the patient explicitly selects; only populated fields are included.
- **Nothing is stored** — the QR content is never sent to or saved by the
  backend, and the card can be downloaded as a PNG.
- **Explicit sharing warning** because anyone who scans or photographs the card
  can read its contents.

### API and platform behaviour

- **JSON body limits**, a strict CORS allow-list, Helmet security headers and
  rate limiting on the API and on the auth/assistant endpoints.
- **Centralised error handling** with consistent `{ message, details }`
  responses, including `503` while MongoDB is still connecting.
- **Request validation** on every write endpoint with field-level messages.
- **Health probe** at `GET /api/health` and `GET /ping` for deployment checks.
- **Graceful shutdown** of HTTP, Socket.IO, Mongo and the reminder scheduler.

## API reference

All routes are mounted under `/api` and require a `Bearer` token unless noted.

| Area | Method | Path | Purpose |
| --- | --- | --- | --- |
| Health | GET | `/health` | Service + database status (public) |
| Auth | POST | `/auth/register` | Create an account |
| Auth | POST | `/auth/login` | Obtain a JWT |
| Auth | GET | `/auth/me` | Current session |
| Profile | GET, PUT | `/profile` | Read or update the patient profile |
| Vitals | GET, POST | `/vitals` | List or log readings |
| Vitals | GET | `/vitals/latest` | Most recent reading |
| Vitals | GET | `/vitals/trends` | Trend analysis for a window |
| Vitals | GET | `/vitals/export/csv` | CSV export of all readings |
| Predictions | POST | `/predictions/run` | Run diabetes + heart risk |
| Predictions | GET | `/predictions/latest` | Most recent batch |
| Predictions | GET | `/predictions/:batchId` | One prediction batch |
| Reports | GET, POST | `/reports` | List reports or upload a file |
| Reports | POST | `/reports/text` | Parse pasted report text |
| Reports | GET | `/reports/trends` | Verified lab trends |
| Reports | POST | `/reports/:id/verify` | Confirm reviewed results |
| Reports | POST | `/reports/:id/cancel-review` | Reject extracted results |
| Reports | GET | `/reports/:id` | Report detail + extracted values |
| Reports | GET | `/reports/:id/download` | Original file |
| Reports | DELETE | `/reports/:id` | Delete a report |
| Reminders | GET, POST | `/reminders` | List or create reminders |
| Reminders | GET, PUT, DELETE | `/reminders/:id` | Read, edit or deactivate |
| Reminders | POST | `/reminders/:id/doses` | Mark a dose taken/missed |
| Alerts | GET | `/alerts` | List alerts |
| Alerts | PUT | `/alerts/:id/read` | Mark one alert read |
| Alerts | PUT | `/alerts/read-all` | Mark every alert read |
| Assistant | GET | `/assistant/status` | Assistant availability |
| Assistant | POST | `/assistant/chat` | Send a chat message |
| ML service | GET | `/`, `/health`, `/metrics` | Banner, status, model metrics |
| ML service | POST | `/predict` | Single disease prediction |
| ML service | POST | `/predict/all` | Both disease predictions |
| ML service | POST | `/ocr` | Image text recognition for reports |

## Environment variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `NODE_ENV` | `development` | Runtime mode |
| `HOST` | `127.0.0.1` | API bind address |
| `PORT` | `7070` | API port |
| `MONGO_URI` | `mongodb://127.0.0.1:27017/vitalsense_db` | Database |
| `JWT_SECRET` | – | Token signing secret (min 16 characters) |
| `JWT_EXPIRES_IN` | `7d` | Session lifetime |
| `ML_SERVICE_URL` | `http://127.0.0.1:9100` | Python ML service base URL |
| `ML_SERVICE_TIMEOUT_MS` | `8000` | ML request timeout |
| `GROQ_API_KEY` | – | Enables the AI assistant |
| `GROQ_MODEL` | `openai/gpt-oss-20b` | Assistant model |
| `CLIENT_URL` | – | Exact frontend origin allowed by CORS |

## Error responses

Failures use one shape, so the UI can surface a single message:

```json
{ "message": "Human-readable summary", "details": [{ "field": "glucose", "message": "Glucose is required" }] }
```

| Status | Meaning |
| ---: | --- |
| 400 | Validation failed; `details` lists the offending fields |
| 401 | Missing, expired or invalid session token |
| 403 | Authenticated but not allowed to act on this resource |
| 404 | Resource does not exist or is not owned by this patient |
| 413 | Upload exceeds the configured file size limit |
| 415 | File signature does not match the declared type |
| 429 | Rate limit reached (API, auth or assistant) |
| 503 | MongoDB or the ML service is not available yet |

## Test coverage

| Suite | Command | Scope |
| --- | --- | --- |
| Backend unit + HTTP | `cd backend && npm test` | Parsers, validators, auth, models, socket, ML client, reminders, reports |
| Backend API workflows | `cd backend && npm run test:api` | End-to-end flows against MongoDB (needs it running) |
| Frontend | `cd frontend && npm test -- --runInBand` | Pages, routing, theme and API error handling |
| ML service | `ml-service/tests/test_api.py` | Prediction endpoints (service must be running) |

The backend suite covers the areas most likely to cause silent data problems:
lab-row parsing and classification, Markdown table normalisation, report
upload/dedupe rules, alert idempotency, reminder scheduling windows, CSV
formatting and request validation.

## Project layout

```text
backend/        Express API, MongoDB models, services (parsers, alerts, ML client, scheduler)
frontend/       React 18 SPA (pages, components, theme, API client)
ml-service/     Flask service for scikit-learn predictions and image text recognition
docs/           Verification notes and the demo account guide
```

## Demo data

`node seed.js` in `backend/` creates a demo patient with vitals, reports,
predictions, reminders and alerts so every screen has content.
See [`docs/demo-account.md`](docs/demo-account.md) for the credentials.

## Limitations

- Risk models are trained on synthetic data and are demonstrations only.
- The lab parser extracts only printed numeric rows; it never infers a missing
  value, and scanned or skewed images may return fewer rows than the page shows.
- Image OCR needs text roughly 30 px tall after scaling; very low-resolution
  photos may still lose small glyphs such as decimal points.
- Pasted reports are text-only records and have no downloadable original file.
- The AI assistant requires a `GROQ_API_KEY`; without it the feature reports
  itself as unconfigured rather than answering.
- Email/SMS delivery is not implemented; alerts are delivered in-app and over
  the socket connection.

## Local development

### Requirements

- Node.js **18.17+** and npm
- Python 3.10+ and pip
- MongoDB running locally at `127.0.0.1:27017` (required for patient data and
  the full API integration suite)

Use four terminals. Start MongoDB using the service/installation instructions
for your OS first.

### 1. Configure and start the backend

```powershell
Copy-Item backend/.env.example backend/.env
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Put the generated value into `JWT_SECRET` in `backend/.env`; do not use the
placeholder outside local development. The default `MONGO_URI` points to the
local MongoDB instance. Then run:

```powershell
cd backend
npm install
npm run dev
```

The API listens at `http://127.0.0.1:7070`. It can start while MongoDB is down,
but database-backed routes return `503` until MongoDB connects.

### 2. Install/start the ML service

```powershell
cd ml-service
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
```

Model artifacts are generated locally and are not committed. If
`ml-service/model/diabetes/model.joblib` and
`ml-service/model/heart_disease/model.joblib` are absent, train the demo models
once, then start the service:

```powershell
python train_model.py
python app.py
```

The ML service listens at `http://127.0.0.1:9100`. It is for backend-to-backend
requests; the browser must use the authenticated Node API, not call port 9100.
The supplied training data is synthetic.

### 3. Start the frontend

```powershell
cd frontend
npm install
npm start
```

CRA serves the app at `http://localhost:3000` by default. Its same-origin
`/api` and `/socket.io` proxy targets the backend at port 7070; local browser
requests therefore do not need a wildcard CORS policy. If you change the API
port, set `API_PROXY_TARGET` before starting the frontend. For direct
cross-origin API access, set the backend's `CLIENT_URL` to the exact frontend
origin instead of allowing arbitrary origins.

### 4. Run checks

```powershell
cd backend
npm test                 # unit + HTTP/bootstrap tests; MongoDB not required
npm run test:api         # full API workflows; requires MongoDB

cd ..\frontend
npm test -- --runInBand
npm run build

cd ..\ml-service
.\.venv\Scripts\python.exe tests\test_api.py  # service must be running on port 9100
```

The Mongo-backed API suite uses a separate database ending in `_test`; see
[`backend/tests/README.md`](backend/tests/README.md) before running it. Detailed
Phase 5 integration results are in [`docs/phase5-verification.md`](docs/phase5-verification.md).
The Phase 6 final-check summary and source-package exclusions are in
[`docs/phase6-final-verification.md`](docs/phase6-final-verification.md).

## Default ports

| Service | Port | Browser access |
| --- | ---: | --- |
| React frontend | 3000 | Yes |
| Node API | 7070 | Through the frontend's same-origin proxy |
| Python ML API | 9100 | No; backend-to-backend only |
| MongoDB | 27017 | No; local persistence dependency |
