# Municipal staff mobile login

Staff login and account creation display a fixed, non-editable `+91` prefix and accept exactly 10 Indian mobile digits after it. Pasting a complete `+91XXXXXXXXXX` number removes the pasted prefix instead of duplicating it; other characters and incorrect lengths are rejected. The backend accepts either the 10-digit input or its canonical `+91XXXXXXXXXX` form, normalizes both to the same value, and uses that value for duplicate checks, the Auth user's phone field, staff profile storage, and login lookup. Login locates the existing staff profile/Auth user ID, verifies a salted scrypt password hash, and creates an opaque eight-hour server-side session. The session token is stored only as a SHA-256 hash in the database, checked on every staff API request, and revoked on logout, password reset, and account deactivation.

Municipal staff login does not use Supabase Phone Auth, OTP, SMS, or email. Phone Auth can remain disabled. Supabase Auth user IDs remain the identity keys referenced by staff profiles; their Auth password is not used for staff login. Citizen authentication is unchanged. The existing Main System Administrator email flow remains available separately.

## Required configuration and migration

1. Keep Supabase Phone Auth disabled. Store `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, and `SUPABASE_SECRET_KEY` only in backend deployment secrets. Never put the secret key in browser code or a `VITE_` variable.
2. Apply the foundation and staff-management migrations, including [admin-managed staff passwords](../database/migrations/20261106_004_admin_managed_staff_passwords.sql).
3. Apply the additive [custom staff password/session migration](../database/migrations/20261227_015_custom_staff_password_sessions.sql) in a verified development project before deploying the matching backend. It creates service-role-only password and session tables and password/session RPCs. Do not apply `20261105_002_staff_mobile_auth_PREPARE_ONLY.sql`.
4. Configure the Vercel `VITE_API_URL` as the HTTPS origin of the Express service; set the matching `FRONTEND_URL` on the backend for CORS.

## Provisioning and password reset

Only the designated Main System Administrator can create staff accounts through `/api/admin/staff` or set a staff password through Staff Management. The entered password is salted and hashed with scrypt; plaintext is never stored or logged. A random, undisclosed Auth password preserves the existing Auth user ID relationship, and the staff phone is not marked confirmed by the application.

Existing staff accounts and Auth users are preserved, but existing Supabase Auth passwords cannot be reused or imported into the custom credential store. After applying the migration, each staff member must receive a new password through the administrator's **Set password** action before custom mobile login will succeed. Password resets revoke that user's active custom sessions. Admins must share the new password through an appropriate secure channel.

The system does not verify control of the mobile number. Confirm staff identity and assigned mobile numbers through municipal procedures before provisioning them. The backend rate-limits sign-in attempts, checks active/approved status and existing department/ward/permission/reporting rules, and returns only short-lived signed photo URLs after authorization. Do not send passwords in chat or expose server credentials.

## Authorization and testing

The backend validates every custom session against the hashed session record and current staff profile. Staff and Main System Administrator access continues to use the existing server-side profile, ward, permission, and hierarchy checks; custom session tokens are not accepted as Supabase Auth JWTs. Main System Administrator database RPCs continue to validate the administrator actor. Citizens continue to authenticate and access their own complaint endpoints through Supabase Auth.

Test only with disposable development accounts: valid and invalid passwords, unknown mobile numbers, inactive/unapproved accounts, session expiry/revocation, administrator-only access, ward/department isolation, permissions, and private photo access. Do not apply the new migration to production as part of this change.
