# Demo Patient Account

VitalSense includes an idempotent backend seed script (`backend/seed.js`) that creates or resets a synthetic demonstration patient account for local UI testing and project demonstrations.

## Creating or Resetting the Demo Account

From the `backend/` directory (with MongoDB running and configured in `backend/.env`):

```bash
cd backend
npm run seed
```

### What `npm run seed` Does

- **Idempotent reset:** Finds any existing user with `demo@vitalsense.ai` and removes only that demo user's records (`Vitals`, `Prediction`, `Reminder`, `Alert`, and `User`). Real patient records are never modified.
- **Synthetic patient profile:** Creates `Ananya Rao` (`isDemo: true`) with sample demographics, allergies, conditions, current medications, and an emergency contact.
- **14-day vitals series:** Seeds 14 deterministic daily readings showing a gradual worsening pattern.
- **Prediction history:** Generates up to 2 prediction batches via the ML service (if the ML service is unavailable, prediction rows are skipped rather than fabricated).
- **Reminders and alerts:** Seeds 2 medication reminders with dose history and alerts derived from the seeded vitals and reminder events.

## Demo Credentials (Local / Controlled Demo Only)

- **Email:** `demo@vitalsense.ai`
- **Password:** `Demo@1234`

> **Security note:** Demo credentials are not hardcoded in `frontend/src/` and should not be exposed in production environments unless explicitly intended for a controlled demonstration.
