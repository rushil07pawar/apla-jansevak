# AplaJansevak | आपला जनसेवक

**Your Voice, Our Responsibility.**

AplaJansevak is a civic grievance-management platform being piloted for Ward No. 6 in Bhiwandi, Maharashtra. It includes a React citizen interface, an Express API foundation, and a production-oriented Supabase authentication/database design.

## Architecture

- `client/` — React + Vite citizen interface and Supabase Auth client
- `server/` — Express API for staff authentication, administrator management, complaint workflow, and health checks
- `database/migrations/` — version-controlled Supabase/Postgres schema and RLS policies
- `docs/` — project documentation

## Run locally

Open two terminals from the project root:

```powershell
cd client; npm run dev
cd server; npm run dev
```

The client runs at `http://localhost:5173`; the API health endpoint is `http://localhost:5000/api/health`.

## Supabase local configuration

Create `client/.env.local` from `client/.env.example`, then add values from **Supabase Dashboard → Project Settings → API**:

```text
VITE_SUPABASE_URL=https://your-project-ref.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=your_publishable_or_anon_key
```

Use only the publishable (or legacy anon) key in the Vite app. Never add a service-role key, database password, or personal token to any `VITE_` variable or commit it to Git.

## Database and security setup

1. Create a Supabase project and enable email/password Auth. Configure the local and deployed client URLs in Auth settings.
2. Review and follow the [database migration runbook](docs/database-migration-runbook.md) before manually applying [20261031_001_supabase_foundation.sql](database/migrations/20261031_001_supabase_foundation.sql) in the Supabase SQL Editor. The migration is not executed by the application and preserves existing Auth users.
3. Keep email confirmation enabled in production. If registration returns no session, the citizen must confirm their email before logging in.
4. The migration creates a private `complaint-photos` bucket, limits images to JPEG/PNG/WebP and 5 MB, and authorizes photos through linked complaint ownership or staff department-and-ward access. Use signed URLs or authenticated downloads—never public URLs—for photographs.
5. To enable staff management, review [staff-management.md](docs/staff-management.md) and manually apply its additive migration after the foundation. Bootstrap the first Main System Administrator explicitly; no staff account, hierarchy, ward access, or permissions are created automatically. Keep server secrets exclusively in backend deployment settings.

All application tables enable Row Level Security. Citizens can access only their own permitted profile and complaints. Staff complaint access requires active, approved staff status, matching department and ward assignment, and an explicit ward-scoped permission. Only the designated Main System Administrator has cross-department access. The browser cannot provision staff or mutate assignments, permissions, complaint status, or history.

## Current scope

- Responsive citizen homepage and civic-service overview
- Citizen email/password registration and login, with email-confirmation-aware redirects
- Protected geotagged complaint submission with a mandatory private photo and owner-only status view
- Separate municipal staff login, restricted to provisioned staff accounts
- Staff dashboard data and complaint actions are authorized by server checks and database RLS
- Main System Administrator-only department/staff directory, hierarchy, ward/permission management, and audit-log UI
- Server-verified staff complaint work queue with scoped status updates, assignments, escalation, history, and RLS-protected photos
- Client-side validation for username, E.164 phone number, residential address, photo format/size, and browser location
- `GET /api/health` API endpoint

Citizen complaint rows and photos use the existing Supabase schema and private `complaint-photos` bucket. The form uses the four category labels already present in the project; department routing requires a Main System Administrator's manual review, and no severity analysis or automatic routing is fabricated. A photo-upload failure after row creation leaves an incomplete citizen-owned row that can be retried from the same form. Citizen passwords are sent to Supabase Auth and are never stored by the application. Staff use a custom mobile Login ID with scrypt-hashed administrator-set passwords and expiring server-side sessions; staff sign-in does not use Supabase Phone Auth. There is no public staff registration.

## Database health checks

Use the read-only [database health-check procedure](docs/database-health-check.md) to verify schema, RLS policies, storage policies, and connection usage. Perform authorisation tests only in a non-production Supabase project.

Custom staff mobile login is described in [staff-mobile-auth.md](docs/staff-mobile-auth.md). The corrected foundation already defines the staff mobile and approval fields. Apply [20261227_015_custom_staff_password_sessions.sql](database/migrations/20261227_015_custom_staff_password_sessions.sql) only to a verified development project before deploying its matching API. Existing staff passwords must be reset through administrator-managed Staff Management after the migration. Keep Supabase Phone Auth disabled. Do not apply [20261105_002_staff_mobile_auth_PREPARE_ONLY.sql](database/migrations/20261105_002_staff_mobile_auth_PREPARE_ONLY.sql) with this foundation.

The additive [staff management migrations](database/migrations/20261106_003_staff_management.sql), [admin-managed staff password audit](database/migrations/20261106_004_admin_managed_staff_passwords.sql), and [staff designations and roles](database/migrations/20261106_005_staff_designations_and_roles.sql) and their application/bootstrap sequence are documented in [staff-management.md](docs/staff-management.md). Apply them manually only after review; no staff account, Main System Administrator, hierarchy entry, or permission grant is created automatically. Staff enter a 10-digit mobile number and an administrator-set password without Supabase Phone Auth, SMS, OTP, or staff email login.

## Deployment checklist

The frontend package is in `client/`; the repository root has no `package.json`. Set the Vercel project's **Root Directory** to `client`. The tracked `client/vercel.json` installs from `client/package-lock.json` including dev dependencies, runs `npm run build`, and serves `dist`. Do not override these commands with `vite build` or an install command that omits dev dependencies: Vite is a frontend dev dependency.

- Set the two `VITE_SUPABASE_*` values and `VITE_API_URL` in protected frontend-host environment settings and rebuild.
- Set `FRONTEND_URL` on the server to `https://apla-jansevak.vercel.app` for CORS. `CLIENT_ORIGIN` remains a supported legacy alias.
- Deploy the Express `server/` as a separate backend service with `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `FRONTEND_URL`, `ADMIN_SETUP_KEY`, and `NODE_ENV=production` configured in Render's private environment settings. Render supplies `PORT`; do not set server secret values in Vercel. Vercel's `client/` root does not deploy this API.
- Set Vercel's build-time `VITE_API_URL` to the Render service's HTTPS origin only (for example, `https://<service>.onrender.com`, without `/api`). A production build intentionally does not fall back to `localhost:5000`.
- Verify Render separately at `/api/health` (Express process) and `/api/health/supabase` (backend-to-Supabase REST connection). `GET /api/staff-auth/admin-setup/status` reports whether initial setup is open or closed.
- Before launch, test registration/email confirmation, profile isolation, complaint RLS, staff department access, and private-photo access against a non-production Supabase project.
