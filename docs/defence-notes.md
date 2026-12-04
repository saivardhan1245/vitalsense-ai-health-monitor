# Defence notes — VitalSense AI Health Monitor

Short, honest preparation material for presenting and defending this project.
Everything stated here was checked against the code in this repository. Where a
number is quoted it comes from an actual test or build run, not an estimate.

---

## 1. What the system is

A patient-facing health-monitoring application in three parts:

| Part | Technology | Port | Responsibility |
| --- | --- | --- | --- |
| Frontend | React (CRA), React Router, Axios | 3000 | All screens, forms, charts, QR generation |
| Backend | Node.js, Express, Mongoose, Socket.IO | 5000 | Auth, validation, persistence, alerts, PDF generation, scheduled reminders |
| ML service | Python, FastAPI, scikit-learn | 7070 | Risk estimates for four conditions |

MongoDB stores users, vitals, alerts, reminders and predictions. The browser
only ever talks to the Node API; the API is the only component that talks to
MongoDB and to the ML service. The ML service never sees patient identifiers —
it receives feature values only.

```
Browser ──REST+JWT──> Node/Express ──Mongoose──> MongoDB
                          │
                          └──HTTP──> Python ML service (features only)
```

---

## 2. Key workflows

### 2.1 Register → sign in → dashboard
1. `POST /api/auth/register` validates the body, hashes the password with bcrypt,
   creates the user and returns a JWT.
2. `AuthContext` stores the token and attaches it to every subsequent request.
3. Any `401` clears the token and returns the user to `/login`.
4. The dashboard loads the latest vitals, risk summary, alerts and reminders.

### 2.2 Recording a reading (owner-scoped)
1. **Manual form** — the only entry path. Only the fields the patient fills are
   sent; unfilled measurements stay absent rather than becoming zero.
2. After a save the backend recomputes the personal baseline and runs the alert
   engine, then pushes any new alert over Socket.IO.

### 2.3 Personal baseline anomaly detection
1. For each supported measurement the backend takes the patient's own history and
   computes a median and a MAD-based spread.
2. Fewer than the minimum number of readings produces an explicit
   "not enough data" state — never a guess.
3. A new reading is compared with the patient's own usual range, is **not**
   compared with a population reference range, and any alert is deduplicated.
4. The UI and the PDF both keep the two ideas apart: a personal baseline is what
   is normal *for this patient*, not a medical reference range.

### 2.4 Risk prediction
1. The frontend asks `POST /api/predictions` (optionally for a condition).
2. The backend assembles features from the signed-in patient's profile and latest
   vitals, calls the ML service, scores the result and stores a `Prediction`.
3. The response carries the probability, a risk band and the model version; every
   screen that shows it labels it **experimental**.

### 2.5 Doctor visit summary PDF
1. The patient presses **Visit summary PDF** on the Vitals page.
2. `GET /api/summary/visit.pdf` assembles the patient's own records — latest
   measurements, trends, personal baseline, recent readings with symptoms,
   current medicines, adherence and the latest model estimates.
3. `pdfkit` renders an A4 document with a disclaimer header and a per-page footer.
4. Unrecorded measurements print as "Not recorded"; empty sections say so.
   There is no laboratory section, because the Reports/OCR feature was removed.

### 2.6 Reminders and alerts
Scheduled reminders are materialised by a backend scheduler, marked taken or
missed by the patient, and feed the adherence figures in the visit summary.
Alerts are produced by the alert engine and delivered live over Socket.IO.

### 2.7 Emergency QR
Generated entirely in the browser from the fields the patient chooses to expose.
Nothing is uploaded; the QR encodes only the selected, populated fields.

---

## 3. Technical decisions and why

| Decision | Reason | Trade-off admitted |
| --- | --- | --- |
| JWT in `localStorage`, `Authorization: Bearer` | Simple, stateless, easy to demonstrate | Vulnerable to XSS; a production system would prefer httpOnly cookies with CSRF protection |
| User id always from `req.user.id` | Removes the entire class of IDOR bugs | Endpoints cannot act on behalf of another user, including for admin use cases |
| Baseline = median + MAD, not mean + standard deviation | A few extreme readings do not drag the "normal" range, which matters for one patient's small history | Needs enough readings before it says anything; the app states that instead of guessing |
| PDF produced server-side with `pdfkit` | Layout is reproducible and testable; the font metrics are deterministic | Standard fonts are WinAnsi, so text is sanitised to ASCII before it is written |
| Unavailable data is labelled, never interpolated | A clinician reading the PDF must be able to tell "not measured" from "measured as zero" | Documents look sparser than a fabricated demo would |
| Validation server-side, mirrored in the UI | The API is the security boundary; the UI mirrors it only for ergonomics | Two sets of range constants must be kept in step |

---

## 4. Security and privacy posture

- Passwords: bcrypt hashes, never returned by any endpoint.
- Every health record carries an owner and every query filters on `req.user.id`.
- The visit summary PDF and its JSON twin are owner-scoped; the request cannot
  name a user.
- Input is validated before it reaches a model or the database.
- The AI assistant is optional and off unless a key is configured; it sends only
  the context the user chooses to attach.
- The PDF and JSON summary responses are sent with `no-store` so a shared
  machine does not cache health data.

**Known gaps, stated plainly:** no rate limiting on auth endpoints in this build,
no refresh-token rotation, no audit log, and no encryption at rest beyond what
MongoDB provides.

---

## 5. Limitations — say these before the examiner does

1. **The models are not clinically validated.** They are trained on synthetic
   demonstration data. Probabilities are illustrative and are labelled as such in
   every screen, in the assistant's system prompt, and in the PDF.
2. **Nothing here is a diagnosis or a medical device.** The application helps a
   patient record and review their own measurements.
3. **The personal baseline is not a reference range.** It describes the patient's
   own recent history and is displayed separately from medical ranges.
4. **The PDF has no laboratory section** — report upload and OCR were deliberately
   removed; only patient-recorded data appears.
5. **Adherence is only as good as the recorded dose history.** With no decided
   doses it shows "cannot be calculated" rather than 0%.
6. **The ML service must be running** for new predictions; without it the app
   reports the service as unavailable instead of inventing a probability.

---

## 6. Likely viva questions, with honest answers

**Q: How do you know one patient cannot see another patient's data?**
Every query is filtered by the authenticated user's id taken from the JWT, never
from the request body or URL, and there are unit tests for the owner-scoping of
vitals, alerts, reminders and the visit summary.

**Q: What happens when a patient has only two readings?**
The baseline reports insufficient data and does not flag an anomaly. That is a
tested case, not an oversight.

**Q: Is the anomaly detection a diagnosis?**
No. It compares a reading with the patient's own usual range and raises an
in-app alert for the patient to review. It is not diagnostic and is labelled as
such.

**Q: How accurate is the risk model?**
It is not clinically validated. Accuracy figures available from the ML service are
reported as model metrics for the demonstration dataset, not as clinical
performance.

**Q: What is in the PDF, and what is deliberately not?**
Patient details, latest measurements, trends, personal baseline, recent readings
with symptoms, medicines, adherence and experimental risk estimates. There is no
laboratory or uploaded-document section, and missing values are marked as such.

**Q: What would you do with more time?**
Refresh tokens with httpOnly cookies, rate limiting on auth, an audit trail for
record access, and a clinician review of the wording of every alert.

---

## 7. Verification status (as of this build)

| Check | Command | Result |
| --- | --- | --- |
| Backend unit + HTTP tests | `cd backend && npm test` | 209 passed, 0 failed |
| Frontend tests | `cd frontend && CI=true npm test -- --runInBand` | 77 passed in 10 suites, 0 failed |
| Production build | `cd frontend && CI=true npm run build` | Compiled successfully |
| PDF rendering | covered by `backend/tests/unit/visitSummary.test.js` | valid `%PDF`, expected sections, "Not recorded" for absent data, no laboratory section |

**Not verified in this environment:** the live API integration suite
(`backend/tests/api`, run via `npm run test:api`) needs a running MongoDB, which
was not available here. The ML service was not exercised end-to-end either.
