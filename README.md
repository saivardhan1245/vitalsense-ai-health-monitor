# VitalSense AI Health Monitor

A patient-facing health monitoring app with a React portal, an authenticated
Node/Express API, MongoDB persistence, and a Python ML service. Risk estimates
are experimental demonstrations trained on synthetic data; they are not
clinically validated and are not diagnoses.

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
