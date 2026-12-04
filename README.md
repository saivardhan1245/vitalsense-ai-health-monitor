<div align="center">

![VitalSense AI Health Monitor banner](docs/screenshots/banner.jpg)

# 🩺 VitalSense AI Health Monitor

### Track your vitals. Learn your own normal. Get early, explainable heads-ups.

![Node](https://img.shields.io/badge/Node-18.17%2B-339933?logo=node.js&logoColor=white)
![React](https://img.shields.io/badge/React-18-61DAFB?logo=react&logoColor=black)
![Express](https://img.shields.io/badge/Express-API-000000?logo=express&logoColor=white)
![MongoDB](https://img.shields.io/badge/MongoDB-persistence-47A248?logo=mongodb&logoColor=white)
![Python](https://img.shields.io/badge/Python-3.10%2B-3776AB?logo=python&logoColor=white)
![scikit-learn](https://img.shields.io/badge/scikit--learn-ML-F7931E?logo=scikitlearn&logoColor=white)

**A personal health monitoring platform combining statistical analysis, machine learning, and AI-assisted health information.**

[Features](#-features) • [Architecture](#️-architecture) • [Quick Start](#-quick-start) • [Testing](#-testing) • [API Reference](#-api-reference)

</div>

> [!WARNING]
> **Not a medical device.** Risk estimates are experimental demonstrations trained on synthetic data. They are not clinically validated and are not diagnoses. Never use them to make treatment decisions.

---

## 📌 About the Project

VitalSense AI Health Monitor is a patient-facing web application designed to help users record health measurements, understand changes in their personal health patterns, manage medication reminders, and prepare health summaries.

Unlike systems that rely exclusively on general reference ranges, VitalSense includes a **Personal Baseline Anomaly Detection** module that compares new measurements against the user's own recorded history.

The application combines:

- A React-based patient portal.
- An authenticated Node.js and Express API.
- MongoDB for persistent storage.
- A Python Flask service for experimental ML predictions.
- A Groq-powered AI health assistant.

## 📑 Table of Contents

- [Features](#-features)
- [Architecture](#️-architecture)
- [Technology Stack](#-technology-stack)
- [Quick Start](#-quick-start)
- [Screenshots](#-screenshots)
- [Project Structure](#️-project-structure)
- [API Reference](#-api-reference)
- [Configuration](#️-configuration)
- [Error Responses](#-error-responses)
- [Testing](#-testing)
- [Demo Data](#-demo-data)
- [Limitations](#️-limitations)
- [Troubleshooting](#️-troubleshooting)
- [FAQ](#-faq)
- [Glossary](#-glossary)
- [Detailed Development Setup](#️-detailed-development-setup)
- [Documentation](#-documentation)

---

## ✨ Features

### 🔐 1. Authentication and Patient Profile

- User registration and login using email and password.
- Password hashing with bcrypt and JWT-based authentication.
- Protected API routes and owner-scoped patient data.
- Automatic session expiry handling.
- Patient profile with personal and emergency contact information.
- Persistent light and dark themes.

### ❤️ 2. Vitals Tracking

Record and monitor:

- Systolic and diastolic blood pressure.
- Blood glucose.
- Heart rate.
- Oxygen saturation (SpO₂).
- Body temperature.
- Height and weight.
- Optional symptoms.

Additional capabilities:

- Automatic BMI calculation.
- Health risk score derived from recorded measurements.
- Measurement-level abnormality indicators and severity.
- Latest reading and historical records.
- Interactive charts and health trends.
- CSV export of recorded vital history.

### 🧠 3. Experimental AI Risk Prediction

Provides experimental diabetes and heart-disease risk estimates using two locally trained scikit-learn models.

**How it works:**

- Python Flask service handles prediction requests.
- Probabilities are generated using `model.predict_proba()`.
- Results include risk bands, input feature values and contributing factors.
- Missing model artifacts produce an unavailable-service response instead of fabricated predictions.

> All models are trained on synthetic demonstration data. Predictions are experimental and not clinically validated.

### 📈 4. Personal Baseline Anomaly Detection

**Your own normal, not just a population reference range.**

VitalSense analyses a patient's historical readings to identify unusual changes from their personal baseline.

**Statistical approach:**

- **Median:** Estimates the patient's typical measurement.
- **Median Absolute Deviation (MAD):** Measures variability while reducing the influence of outliers.
- **Modified robust z-score:** Measures how unusual a new reading is compared with the historical pattern.

The scoring formula is `z = 0.6745 × (value − median) / max(MAD, scaleFloor)`. The `0.6745` constant makes a MAD-based scale comparable to a standard deviation, and the per-metric `scaleFloor` keeps the denominator finite when a patient's readings are nearly identical.

**Detection logic:**

A reading is flagged only when both conditions are satisfied:

1. Its robust z-score reaches the configured threshold (3.5).
2. Its absolute deviation reaches the metric-specific minimum (for example 8 mmHg systolic, 20 mg/dL glucose).

**Additional features:**

- Requires at least five valid readings per metric.
- Returns `insufficient_data` when there is not enough history.
- Displays the usual personal range, latest value and recent direction.
- Separates personal deviations from general reference ranges.
- Deduplicates alerts within the same deviation episode, anchored to the first unusual reading.
- Creates a new alert if a deviation resolves and later returns.

A personal deviation means **unusual for the patient**, not a medical diagnosis.

### 📊 5. Health Trend Analysis

- Analyses changes in vital measurements over time.
- Uses elapsed time between readings for trend calculations.
- Identifies worsening trends when configured conditions are met.
- Supports multiple health metrics.
- Reuses trend analysis in the Doctor Visit Summary.

### 📄 6. Doctor Visit Summary PDF

Generates a downloadable, printable health summary for medical appointments.

**The report can contain:**

- Patient details as recorded.
- Latest vital measurements and their dates.
- Health trends.
- Personal baseline status.
- Recent readings and symptoms.
- Current medicines.
- Recorded medication adherence.
- Experimental risk estimates.

**Designed for reliable reporting:**

- Generated server-side using PDFKit.
- Missing values appear as `Not recorded`.
- Empty sections are identified instead of displaying fabricated values.
- Uses authenticated patient data only.
- Includes no laboratory results or uploaded documents.

### 💊 7. Medicine Reminders and Adherence

- Create medication reminders with name, dosage and frequency.
- Supports once, twice, three times daily and as-needed schedules.
- Configure reminder times and optional start/end dates.
- Mark doses as taken or missed.
- Edit, pause or deactivate reminders.
- Maintain dose history.
- Calculate adherence from recorded taken and missed doses in the Doctor Visit Summary.

Adherence is based on user-reported information, not verified medication consumption.

### 🔔 8. Alerts and Notifications

Automatic alerts for:

- Abnormal vital measurements.
- High experimental risk predictions.
- Due or missed medication doses.
- Personal baseline deviations.

Additional capabilities:

- Read/unread alert status.
- Mark individual alerts or all alerts as read.
- Real-time Socket.IO notifications.
- Patient-specific notification delivery.
- Alert deduplication to prevent duplicate notifications.

### 🤖 9. AI Health Assistant

A Groq-powered assistant for health-related informational questions.

**Features:**

- Chat interface with conversation history.
- New conversation support.
- Optional patient health context.
- Context can include latest vitals, latest experimental prediction and personal baseline summary.
- Shows which health information was supplied to the assistant.
- Handles missing API configuration and unavailable or empty provider responses.

**Privacy-first context sharing:** Health information is included only when the patient explicitly enables health context for that message.

The assistant provides informational support. It does not diagnose or replace professional medical advice.

### 🆘 10. Emergency QR Card

- Generates a QR code directly in the browser.
- Includes only profile fields explicitly selected by the patient.
- Includes populated fields only.
- Allows downloading the QR card as a PNG.
- QR contents are not sent to or stored by the backend.

> Anyone who scans or photographs the QR code can read its contents. Share it carefully.

### 🛡️ 11. Security and API Reliability

- JWT authentication and protected routes.
- bcrypt password hashing.
- Owner-scoped patient data access.
- Request validation with field-level messages.
- Helmet security headers.
- Strict CORS allow-list.
- API and endpoint-specific rate limiting.
- Centralised error handling.
- Graceful shutdown of HTTP, Socket.IO, MongoDB and the reminder scheduler.

---

## 🏗️ Architecture

```mermaid
flowchart TD
    U[Patient] --> F[React Frontend]
    F -->|Authenticated API requests| A[Node.js / Express API]
    A --> DB[(MongoDB)]
    A --> ML[Python Flask ML Service]
    A -.-> G[Groq AI API]
    A -->|Socket.IO notifications| F
```

**Architecture principles:**

- The browser communicates with the authenticated Node.js API.
- MongoDB is accessed through the backend.
- The Python ML service handles backend-to-backend prediction requests.
- The AI assistant receives health context only with explicit per-message consent.
- Patient records and alerts are scoped to the authenticated user.

## 🧰 Technology Stack

| Layer | Technologies |
|---|---|
| Frontend | React 18, JavaScript, CSS |
| Backend | Node.js, Express.js |
| Database | MongoDB, Mongoose |
| Authentication | JWT, bcrypt |
| Machine Learning | Python, Flask, scikit-learn |
| AI Assistant | Groq API |
| PDF Generation | PDFKit |
| Real-time Communication | Socket.IO |
| Charts | Recharts |
| QR Generation | qrcode |
| Testing | `node:test` (backend), Jest (frontend), stdlib `urllib` (ML service) |

---

## 🚀 Quick Start

### Prerequisites

Install:

- Node.js 18.17+ and npm.
- Python 3.10+ and pip.
- MongoDB running locally at `127.0.0.1:27017`.

### 1. Clone the repository

```bash
git clone https://github.com/saivardhan1245/vitalsense-ai-health-monitor.git

cd vitalsense-ai-health-monitor
```

### 2. Configure the backend

```powershell
Copy-Item backend/.env.example backend/.env
```

Generate a secure JWT secret:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Add the generated value to `JWT_SECRET` in `backend/.env`.

Start the backend:

```powershell
cd backend
npm install
npm run dev
```

Backend: `http://127.0.0.1:7070`

### 3. Start the ML service

Open a new terminal:

```powershell
cd ml-service

python -m venv .venv

.\.venv\Scripts\Activate.ps1

pip install -r requirements.txt
```

If model artifacts are missing, train the demonstration models:

```powershell
python train_model.py
```

Start the service:

```powershell
python app.py
```

ML service: `http://127.0.0.1:9100`

### 4. Start the frontend

Open another terminal:

```powershell
cd frontend

npm install

npm start
```

Frontend: usually `http://localhost:3000`. `react-scripts` falls back to `http://localhost:4321` when port 3000 is already taken, which is why that origin is in the default CORS allow-list, so check the terminal output for the URL actually used.

### 5. Open the application

Visit:

[**http://localhost:3000**](http://localhost:3000) (or the port printed by `npm start`, commonly `4321`)

Optional demo data can be created using the seed script described below.

> [!TIP]
> The Groq-powered assistant requires a valid `GROQ_API_KEY`. The rest of the application can be explored without configuring the AI provider.

---

## 📸 Screenshots

> [!NOTE]
> **This section is intentionally empty.** The images must be captured from the running application on your own machine — nothing here is generated or mocked. The table below lists the filenames the README is ready for, so capturing a screen is all that is required.

| Screen | Save the file as | What to capture |
|---|---|---|
| Dashboard | `docs/screenshots/dashboard.png` | The logged-in overview with the latest reading and the vitals chart |
| Vitals entry | `docs/screenshots/vitals-entry.png` | The form immediately after a successful save |
| Baseline anomaly | `docs/screenshots/baseline-anomaly.png` | A metric flagged as unusual, showing the usual range |
| Risk prediction | `docs/screenshots/predictions.png` | A prediction card with its probability and risk band |
| Doctor Visit Summary | `docs/screenshots/visit-summary.png` | The summary page, and ideally the first page of the exported PDF |
| AI assistant | `docs/screenshots/assistant.png` | A reply that states whether health context was included |
| Emergency QR card | `docs/screenshots/emergency-qr.png` | The card with the QR code visible |

Once a file exists at one of those paths, embed it by replacing the line below the relevant heading. For example:

```markdown
### Dashboard

![VitalSense dashboard](docs/screenshots/dashboard.png)
```

Keep captures free of real patient information. Use the demonstration account described in [`docs/demo-account.md`](docs/demo-account.md), and crop or blur anything identifying.

---

## 🗂️ Project Structure

```text
vitalsense-ai-health-monitor/
│
├── backend/
│   ├── config/
│   ├── controllers/
│   ├── middleware/
│   ├── models/
│   ├── routes/
│   ├── services/
│   ├── utils/
│   └── tests/
│
├── frontend/
│   ├── public/
│   └── src/
│       ├── api/
│       ├── auth/
│       ├── components/
│       ├── pages/
│       ├── realtime/
│       ├── styles/
│       └── theme/
│
├── ml-service/
│   ├── model/
│   ├── tests/
│   ├── utils/
│   ├── app.py
│   ├── train_model.py
│   └── requirements.txt
│
├── docs/
│   ├── screenshots/
│   │   └── banner.jpg
│   ├── defence-notes.md
│   ├── demo-account.md
│   ├── phase5-verification.md
│   └── phase6-final-verification.md
│
└── README.md
```

---

## 📡 API Reference

All Node.js API routes are mounted under `/api`.

Protected routes require a valid Bearer token unless specified otherwise.

| Module | Method | Endpoint | Purpose |
|---|---|---|---|
| Health | GET | `/api/health` | Service and database status |
| Auth | POST | `/api/auth/register` | Create account |
| Auth | POST | `/api/auth/login` | Obtain JWT |
| Auth | GET | `/api/auth/me` | Current session |
| Profile | GET, PUT | `/api/profile` | Read or update profile |
| Vitals | GET, POST | `/api/vitals` | List or log readings |
| Vitals | GET | `/api/vitals/latest` | Latest reading |
| Vitals | GET | `/api/vitals/trends` | Trend analysis |
| Vitals | GET | `/api/vitals/baseline` | Personal baseline |
| Vitals | GET | `/api/vitals/export/csv` | CSV export |
| Predictions | POST | `/api/predictions/run` | Run risk predictions |
| Predictions | GET | `/api/predictions/latest` | Latest prediction batch |
| Predictions | GET | `/api/predictions` | List prediction batches |
| Predictions | GET | `/api/predictions/:batchId` | Retrieve a batch |
| Reminders | GET, POST | `/api/reminders` | List or create reminders |
| Reminders | GET, PUT, DELETE | `/api/reminders/:id` | Manage reminder |
| Reminders | POST | `/api/reminders/:id/doses` | Record dose status |
| Alerts | GET | `/api/alerts` | List alerts |
| Alerts | PUT | `/api/alerts/:id/read` | Mark one read |
| Alerts | PUT | `/api/alerts/read-all` | Mark all alerts read |
| Assistant | GET | `/api/assistant/status` | Assistant availability |
| Assistant | POST | `/api/assistant/chat` | Send chat message |
| Summary | GET | `/api/summary/visit` | Visit summary data |
| Summary | GET | `/api/summary/visit.pdf` | Download PDF |

### Python ML Service

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/` | Service information |
| GET | `/health` | Health status |
| GET | `/metrics` | Model metrics |
| POST | `/predict` | Single disease prediction |
| POST | `/predict/all` | Both disease predictions |

The ML service runs internally on port `9100`; the browser should not call it directly.

---

## ⚙️ Configuration

Backend configuration is stored in `backend/.env`.

| Variable | Default | Purpose |
|---|---|---|
| `NODE_ENV` | `development` | Runtime mode |
| `HOST` | `127.0.0.1` | API bind address |
| `PORT` | `7070` | API port |
| `MONGO_URI` | Required | MongoDB connection string; must start with `mongodb://` or `mongodb+srv://` |
| `JWT_SECRET` | Required | Token signing secret, minimum 16 characters |
| `JWT_EXPIRES_IN` | `7d` | Session lifetime |
| `ML_SERVICE_URL` | `http://127.0.0.1:9100` | ML service URL |
| `ML_SERVICE_TIMEOUT_MS` | `8000` | ML request timeout |
| `GROQ_API_KEY` | Optional | Enables AI assistant |
| `GROQ_MODEL` | `openai/gpt-oss-20b` | Assistant model |
| `CLIENT_URL` | `http://localhost:4321,http://127.0.0.1:4321` | Comma-separated CORS allow-list of exact frontend origins |
| `TRUST_PROXY` | `0` | Set to `1` behind a reverse proxy so rate limits use the real client IP |
| `BCRYPT_ROUNDS` | `12` | Password hashing cost, between 10 and 15 |

Never commit `.env` files or expose API keys and secrets.

---

## 🚨 Error Responses

API failures use a consistent response format:

```json
{
  "message": "Human-readable summary",
  "details": [
    {
      "field": "glucose",
      "message": "Glucose is required"
    }
  ]
}
```

| HTTP Status | Meaning |
|---|---|
| 400 | Request validation failed |
| 401 | Missing, expired or invalid session |
| 403 | Authenticated but access is not permitted (for example, an origin rejected by CORS) |
| 404 | Resource not found or not owned by the patient |
| 429 | Rate limit exceeded |
| 503 | MongoDB or ML service unavailable |

---

## 🧪 Testing

### Test Commands

**Backend unit and bootstrap tests** (`node:test` runner, no MongoDB required)

```powershell
cd backend
npm test
```

**Backend API integration tests** (custom HTTP harness against a live server)

```powershell
npm run test:api
```

Requires MongoDB and the test environment configuration.

**Frontend tests** (Jest via React Scripts; `CI` prevents watch mode)

PowerShell:

```powershell
cd frontend
$env:CI="true"
npm test -- --runInBand
```

**Frontend production build**

```powershell
cd frontend
npm run build
```

**Python ML service tests** (standard library only; start the service first)

```powershell
cd ml-service
.\.venv\Scripts\python.exe tests\test_api.py
```

### Important Test Coverage

| Module | Areas Tested |
|---|---|
| Authentication | Registration, login and token validation |
| Vitals | Validation and measurement processing |
| Personal Baseline | Median, MAD, hand-calculated z-scores, deviation thresholds and insufficient data |
| Assistant Context | Field mapping, consent gating and baseline context |
| Alerts | Alert creation and deduplication |
| Reminders | Scheduling and dose tracking |
| Visit Summary | PDF content and missing-value handling |
| Frontend | Components, routing and API error handling |
| ML Service | Prediction endpoints |

The backend tests cover important data-integrity paths, including baseline calculations, alert idempotency, reminder scheduling, CSV formatting and request validation.

The MongoDB-backed API suite uses a separate database ending in `_test`. Read `backend/tests/README.md` before running it.

---

## 🌱 Demo Data

To create a demonstration patient with sample vital readings, predictions, reminders and alerts:

```powershell
cd backend
node seed.js
```

See [`docs/demo-account.md`](docs/demo-account.md) for demonstration account details.

---

## ⚠️ Limitations

<details>
<summary><strong>View technical and project limitations</strong></summary>

1. **Experimental predictions:** Diabetes and heart-disease models are trained using synthetic demonstration data. Their probabilities and risk bands are illustrative and not clinically validated.

2. **Application-tuned anomaly thresholds:** The robust z-score threshold of 3.5, per-metric minimum absolute deviations and MAD scale floors are development choices, not clinically derived standards.

3. **Not a diagnosis:** A personal baseline deviation means a reading is unusual compared with the patient's recorded history. It does not establish a medical condition.

4. **Minimum historical data:** At least five valid readings are required to establish a personal baseline.

5. **Server-local timezone:** Reminder slots, daily reminder windows and the two-hour missed-dose grace period use the server's local clock. Different patient timezones may result in shifted dose slots.

6. **PDF character support:** The generated Visit Summary uses standard WinAnsi fonts. Some non-ASCII characters in names and symptom descriptions may not render exactly as entered.

7. **Self-reported adherence:** Adherence is calculated from recorded taken and missed doses. It does not independently verify medication consumption. The percentage appears in the Visit Summary, not on the Reminders page.

8. **AI assistant requirements:** A valid `GROQ_API_KEY` is required. The assistant receives the latest reading, latest prediction batch and personal-baseline summary only when the patient opts in per message.

9. **No external messaging:** Email and SMS notifications are not implemented. Alerts are delivered in-app and through Socket.IO.

</details>

---

## 🛠️ Troubleshooting

<details>
<summary><strong>Common startup and runtime problems</strong></summary>

| Symptom | Cause | Fix |
|---|---|---|
| `Invalid environment configuration` and `MONGO_URI is required` on startup | No `backend/.env`, or the file is present but empty | Create it with `cp backend/.env.example backend/.env` and set `MONGO_URI` and `JWT_SECRET` before starting the API. |
| `JWT_SECRET must be at least 16 characters long` | Placeholder secret left in `backend/.env` | Generate a real value, for example `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`. |
| Login succeeds but every later request returns `401` | The stored token expired, or `JWT_SECRET` changed since it was issued | Sign out and sign in again. Changing `JWT_SECRET` invalidates all existing sessions by design. |
| Browser requests to `/api` fail with `403 Not allowed by CORS` | The page origin is not in the CORS allow-list | Set `CLIENT_URL` in `backend/.env` to the exact origin, including scheme and port. Requests without an `Origin` header (curl, scripts) are always allowed. |
| Frontend loads but shows network errors | The API is not running, or it is on a different port from the proxy target | Start the API first (`/api/health` should respond). The dev proxy defaults to `http://127.0.0.1:7070`; override with `API_PROXY_TARGET` next to `setupProxy.js`. |
| Requests fail after a minute of testing | Rate limiting: 200 requests per 15 minutes on `/api/auth`, 600 on the rest of `/api`, 30 on the assistant | Wait for the window to pass, or raise the limits in development. The `429` response reports the reason. |
| Prediction requests time out or return `503` | The ML service is not running, or it started without trained models | Start `ml-service` and confirm `GET /health` on port 9100 returns `200`. The backend reports the reason in `GET /api/health` under `mlService`. |
| AI assistant replies that it is unavailable | `GROQ_API_KEY` is missing or invalid | Set the key in `backend/.env` and restart the API. All other features work without it. |
| `EADDRINUSE` when starting the API or ML service | The port is already held by another process | Stop the other process, or change `PORT` for the API and `ML_SERVICE_URL` to match. |
| Body text looks like a wall of running text with the wrong characters | The Visit Summary is opened as plain text instead of a PDF viewer | Open the downloaded `.pdf` in a PDF reader. Standard PDF fonts also cannot render every non-ASCII character in names. |

</details>

---

## ❓ FAQ

<details>
<summary><strong>Questions about what this project is and is not</strong></summary>

**Is this a medical device?**

No. It is an educational project. Risk estimates are experimental, trained on synthetic data, and neither validated nor intended for clinical use.

**Does an alert mean I have a medical condition?**

No. An alert means a reading is unusual compared with your own recorded history, or crosses a configured threshold. It is not a diagnosis. Personal baselines are descriptive summaries of your own past readings, not medical reference ranges.

**How is "unusual" decided?**

Each metric is compared against the patient's own median using a robust z-score that is resistant to outliers. See [Personal Baseline Anomaly Detection](#-4-personal-baseline-anomaly-detection) for the formula and thresholds.

**What happens before I have enough readings?**

With fewer than five valid readings for a metric, no personal baseline is established and no baseline deviation is reported. Population-level prediction models operate independently of this and can still produce a risk estimate.

**Does the AI assistant read my data automatically?**

No. It receives context only when the request opts in, message by message. With consent withheld, the assistant receives no readings, no predictions and no baseline summary, and it reports that no health data was used.

**Can it contact my doctor or an ambulance?**

No. Alerts are in-app and delivered over Socket.IO. There is no email, SMS or emergency-service integration. The Emergency QR card exists so that someone present can scan it and see the patient's emergency details.

**Why do reminder times look wrong?**

Reminder slots and the missed-dose grace period use the server's local clock. If the server and the patient are in different timezones, slots shift accordingly.

**How accurate are the machine-learning predictions?**

There is no meaningful accuracy claim. The models are trained on synthetic data generated for demonstration, so their probabilities show that the pipeline works, not how well it would perform on real patients.

**Is the adherence percentage a clinical measurement?**

No. It is arithmetic over what the patient recorded as taken or missed. It is self-reported and not independently verified.

**Can I use real patient data in this application?**

The application has no clinical compliance or audit features. Treat it as a demonstration system and do not store identifiable real patient data in it.

</details>

---

## 📖 Glossary

<details>
<summary><strong>Terms used in the code and documentation</strong></summary>

| Term | Meaning |
|---|---|
| **Personal baseline** | A summary of a patient's own past readings for one metric (median, spread, usual range), used for comparison instead of a fixed population range. |
| **Median** | The middle value of a set of readings. Unlike the mean, a single extreme reading does not move it much. |
| **MAD** (median absolute deviation) | The median distance of readings from their own median. A measure of spread that resists outliers. |
| **Scale floor** | A per-metric minimum value for the spread. It prevents division by a near-zero denominator when readings are unusually consistent. |
| **Robust z-score** | How far a reading sits from the patient's median, measured in units of the spread. Higher means more unusual for that patient. |
| **Usual range** | The band around the patient's median that ordinary variation is expected to fall inside. Readings outside it are candidates for review. |
| **Minimum absolute deviation** | A per-metric guard: a reading must differ from the median by at least this much before it can be flagged, so trivial changes are not reported. |
| **Anomaly episode** | A run of consecutive unusual readings treated as one event rather than repeated separate alerts. |
| **Risk band** | The coarse label (such as low, moderate or high) assigned to a prediction probability for display. An illustration, not a clinical category. |
| **Visit Summary** | A downloadable PDF summarising readings, alerts and adherence for a doctor's appointment. |
| **Adherence** | The proportion of scheduled doses recorded as taken. Self-reported. |
| **Socket.IO room** | A per-patient channel. Notifications are emitted only to the authenticated patient's room, never broadcast to others. |
| **Consent flag** | The per-message opt-in that decides whether the AI assistant receives health context. |
| **`dataUsed`** | The list the API returns describing which kinds of health data were actually supplied to the assistant. Empty when consent is withheld. |

</details>

---

## 🛠️ Detailed Development Setup

### Requirements

- Node.js 18.17+ and npm.
- Python 3.10+ and pip.
- MongoDB running locally at `127.0.0.1:27017`.

Start MongoDB before running database-dependent features.

### Backend

```powershell
Copy-Item backend/.env.example backend/.env

node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Set the generated value as `JWT_SECRET` in `backend/.env`.

Then:

```powershell
cd backend
npm install
npm run dev
```

The API listens at `http://127.0.0.1:7070`.

The backend can start while MongoDB is unavailable, but database-backed routes return `503` until the database connects.

### ML Service

```powershell
cd ml-service

python -m venv .venv

.\.venv\Scripts\Activate.ps1

pip install -r requirements.txt
```

Model artifacts are generated locally and are not committed. If the model files are missing:

```powershell
python train_model.py
python app.py
```

The ML service listens at `http://127.0.0.1:9100`.

### Frontend

```powershell
cd frontend

npm install
npm start
```

Create React App serves the application at `http://localhost:3000`.

The development server proxies `/api` and `/socket.io` requests to the backend on port `7070`.

If the API port changes, configure `API_PROXY_TARGET` before starting the frontend. For direct cross-origin API access, set `CLIENT_URL` to the exact frontend origin instead of allowing arbitrary origins.

### Run All Checks

```powershell
cd backend
npm test
npm run test:api

cd ..\frontend
$env:CI="true"
npm test -- --runInBand
npm run build

cd ..\ml-service
.\.venv\Scripts\python.exe tests\test_api.py
```

The MongoDB-backed API tests require a separate test database. See `backend/tests/README.md` before execution.

---

## 🔌 Default Ports

| Service | Port | Access |
|---|---:|---|
| React frontend | 3000 (falls back to 4321) | Browser |
| Node.js API | 7070 | Through frontend proxy |
| Python ML API | 9100 | Backend-to-backend only |
| MongoDB | 27017 | Local persistence |

---

## 📚 Documentation

Additional project documentation:

- [`docs/defence-notes.md`](docs/defence-notes.md) — Architecture, workflows, design decisions, limitations and likely viva questions.
- [`docs/demo-account.md`](docs/demo-account.md) — Demonstration account instructions.
- [`backend/tests/README.md`](backend/tests/README.md) — Backend testing instructions.

The lab-report upload and OCR module was removed from the current project scope. Vitals tracking, predictions, reminders, alerts, AI assistance, Emergency QR and CSV export remain part of the application.

---

<div align="center">

### VitalSense AI Health Monitor

**Making personal health information easier to record, understand and share.**

*An educational project — informative, not diagnostic.* 💙

</div>
