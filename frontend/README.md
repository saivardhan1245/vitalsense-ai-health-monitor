# VitalSense Pro patient portal

React 18 / Create React App patient-facing frontend for the existing VitalSense API.

## Local development

1. Start the existing API from `backend/` using its normal setup. The default API target is `http://127.0.0.1:7070`.
2. In this directory, install packages and start the portal:

   ```sh
   npm install
   npm start
   ```

   To proxy to a different API URL, set `API_PROXY_TARGET` in the frontend process environment before running `npm start`. Browser requests use same-origin `/api` and `/socket.io` paths; only the development server forwards them to the API. No browser code calls a separate host.

3. Create an optimized bundle or run the frontend tests:

   ```sh
   npm run build
   npm test -- --runInBand
   ```

## Included patient pages

Login, registration, dashboard, vitals, model predictions, medication reminders, alerts, Emergency QR, assistant, and profile are routed in `src/App.js`. Protected pages require a token and a successful `/api/auth/me` session check. The stored bearer token is attached to API requests and to the authenticated Socket.IO handshake (`auth.token`).

The vitals screen shows a personal baseline panel (`components/BaselinePanel.js`) fed by `GET /api/vitals/baseline`: your own usual range, latest value, recent direction and whether a reading departed from your pattern. A “Visit summary PDF” action on the vitals page downloads the doctor visit summary from `GET /api/summary/visit.pdf`. The Emergency QR is generated in the browser from selected, populated profile fields; the backend does not provide a QR endpoint. The assistant may return its documented fallback when it is not configured. Prediction scores are displayed only when returned by the existing model-backed API.

## Verification notes

The frontend Jest suite covers route protection, JWT storage/expiry handling, theme persistence, authenticated Socket.IO notifications, API path/payload mappings, and the major page flows. Page tests mock the API and do not replace backend integration checks. MongoDB-backed API integration remains unverified when MongoDB is unavailable; consult the backend test documentation for that limitation.
