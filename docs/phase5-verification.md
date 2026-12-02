# Phase 5 — Integration & Verification Report

This report records checks run against the current workspace. It distinguishes
unit/component checks from live service checks and from workflows blocked by
missing infrastructure.

## Results at a glance

| Group | Result | Notes |
| --- | --- | --- |
| Backend unit + HTTP/bootstrap tests | **171 passed, 0 failed** | `npm test`; exercises a spawned Express server, security headers, CORS, rate limits, validation, degraded health, auth/JWT, Socket.IO, alerts, trends, BMI/risk, report parsing/files, reminders, and utilities. |
| Frontend tests | **7 suites, 28 tests passed** | `npm test -- --runInBand`; covers auth/session persistence, all patient pages and not-found navigation, API helpers, realtime UI and theme persistence. Component tests intentionally use API fixtures; they are not live-database proof. |
| Frontend production build | **Passed** | `npm run build`; optimized JavaScript 222.86 kB gzipped and CSS 11.08 kB gzipped. |
| ML HTTP API suite | **163 checks passed, 0 failed** | `python tests/test_api.py` against the running service and real local model artifacts; includes predictions, validation, updated disclaimer, and no browser CORS permission. |
| Backend → live ML smoke | **Passed** | `mlService.predictAll` returned real outputs from both loaded Random Forest models and the experimental/synthetic-data disclaimer. |
| Frontend proxy → API → ML health | **Passed, degraded as expected** | `GET http://127.0.0.1:3000/api/health` returned 200 through CRA's proxy, with MongoDB disconnected and both ML models reachable/ready. A direct API request carrying the unlisted `http://localhost:3000` Origin returned 403, as intended; the proxy path worked without weakening the allow-list. |
| Socket.IO through the frontend proxy | **Passed** | Two signed test patients authenticated into token-derived rooms through the same-origin proxy; the polling-first connection upgraded to WebSocket; an emitted alert reached only its owner. Backend Socket.IO unit tests independently cover invalid/expired tokens and cross-patient delivery. |
| Mongo-backed API integration suite | **Blocked before assertions** | See [MongoDB limitation](#mongodb-limitation-and-required-local-rerun). No application assertion is counted as passed or failed. |
| Browser visual/responsive E2E | **Not run** | No Playwright/Puppeteer or browser executable is installed. Theme behavior is covered by a component test and responsive breakpoints were inspected in CSS; no real viewport screenshot/interaction claim is made. |

## Environment and integration findings

- Observed frontend: Create React App on **3000**. Its browser client uses relative
  `/api` and `/socket.io` paths; `frontend/src/setupProxy.js` forwards these to
  the API at **7070** and removes the preview `Origin` header. The Socket.IO
  client now starts with polling, allowing the proxy to register its upgrade
  handler before upgrading to WebSocket.
- Backend default: **7070**. The live health response correctly reports a
  degraded service when MongoDB is down, rather than pretending that patient
  routes are available.
- ML service: **9100**, bound to loopback by default. Both local model artifacts
  loaded and were ready. The Flask service no longer enables permissive CORS or
  depends on `flask-cors`; it is intended for backend-to-backend requests.
- MongoDB target: `127.0.0.1:27017`. There was no listener or local MongoDB
  runtime in this sandbox.
- The backend's direct-browser CORS policy remains an allow-list. Its default
  entries are localhost origins on 4321; the CRA dev/preview flow is
  same-origin-proxied and does not need those entries expanded to arbitrary
  origins. If a deployment bypasses the proxy, configure `CLIENT_URL` with its
  exact browser origin.

### Live model output

A real call through the backend ML HTTP client returned these outputs for the
smoke-test payload:

| Disease model | Probability | Model | Risk band |
| --- | ---: | --- | --- |
| Diabetes | 97.8% | RandomForestClassifier | High |
| Heart disease | 99.7% | RandomForestClassifier | High |

These figures are test data from **synthetic demonstration models**, are not
clinically validated, and are not a diagnosis or medical advice. No result was
fabricated by the backend. Prediction responses, the prediction page, and the
dashboard now label model outputs experimental and explain the data limitation.
The assistant keeps a separate general educational disclaimer.

### Feature coverage and limits

- **Auth/session:** frontend tests cover login/register actions, restoring a
  stored JWT through `/auth/me`, clearing invalid/expired sessions, and
  attaching the bearer token. Backend tests cover token verification and
  protected-route behavior. Database-backed account registration/login could
  not be run here.
- **Vitals, BMI, trends, risk and CSV:** unit tests cover validation, BMI,
  trends, risk thresholds and CSV formatting. The ML API and backend ML client
  were exercised live. Saving/querying patient readings and persisted
  predictions require MongoDB and remain unverified in this environment.
- **Reports and reminders:** report parsing/file validation and scheduler,
  schedule, and dose rules have unit coverage; frontend flows have component
  coverage. Real PDF upload/storage/ownership and Mongo-backed scheduling need
  the blocked API suite.
- **Alerts:** the alert engine unit tests cover idempotent owner-scoped writes;
  Socket.IO room authorization and owner-only event delivery passed against
  real local sockets. Persisted alert read/unread state and Mongo index behavior
  need the blocked API suite.
- **QR, profile, assistant, dashboard and navigation:** the component suite
  exercises QR generation from selected profile fields, profile updates,
  assistant fallback/context consent, the dashboard's API-backed empty state,
  and the 11 patient-facing pages (plus not-found routing). Fixtures verify UI
  behavior, not persisted data from an unavailable database.
- **Themes/responsiveness:** theme toggle and persistence are tested. CSS has
  responsive rules at 1100, 1080, 820, 680, 560 and 480 px; actual device/viewport
  rendering was not browser-tested here.
- **Security/reliability:** backend HTTP tests cover Helmet headers, strict
  CORS allow/deny, request validation, body limits, rate limits, degraded health
  and database-unavailable behavior. Live proxy tests verified same-origin API
  and socket forwarding without broadening CORS.

## MongoDB limitation and required local rerun

`cd backend && npm run test:api` started the real API test server on port 7071
and selected the isolated `vitalsense_db_test` database. MongoDB refused all
**8** connection attempts with `ECONNREFUSED 127.0.0.1:27017`, after which the
runner exited before creating test patients or executing business assertions.
The sandbox also has no `mongod`, `mongosh`, Docker, or Podman executable. It
cannot reach a MongoDB process on another machine, and no external Windows
machine was assumed or contacted.

After starting MongoDB locally, rerun `npm run test:api` from `backend/`. That
suite is the required verification for real database-backed auth, patient REST
data isolation, vitals/trends/CSV, persisted ML predictions, report upload and
ownership, reminders/dose scheduling, alert persistence/idempotency/read state,
and assistant context scoping. Use a database whose name ends in `_test`; the
runner defaults to `<MONGO_URI>_test` and rejects an explicitly configured
`TEST_MONGO_URI` that is not isolated.

The ML virtual environment does not have `pytest` installed. The repository's
standard-library `tests/test_api.py` was run successfully against the live
service; `pytest` itself is not counted as run or passed.

## Local run instructions

See the root [`README.md`](../README.md) for the quick start. In brief:

1. Start MongoDB on `127.0.0.1:27017`.
2. Copy `backend/.env.example` to `backend/.env`, set a fresh random
   `JWT_SECRET`, then run `npm install` and `npm run dev` in `backend/`.
3. In `ml-service/`, create/activate `.venv`, install `requirements.txt`, run
   `python train_model.py` only if the ignored model artifacts are absent, then
   run `python app.py`.
4. In `frontend/`, run `npm install` and `npm start`; open
   `http://localhost:3000`. The development proxy targets `http://127.0.0.1:7070`.
5. Run `npm test` in `backend/`, `npm run test:api` in `backend/` with MongoDB
   available, `npm test -- --runInBand` and `npm run build` in `frontend/`, and
   `python tests/test_api.py` in `ml-service/` while port 9100 is serving.

Do not deploy the synthetic model outputs as clinical decisions. Replace the
local JWT placeholder before deployment, and keep `CLIENT_URL` restricted to
trusted origins.
