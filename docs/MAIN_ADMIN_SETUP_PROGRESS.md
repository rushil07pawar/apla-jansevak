# Main System Administrator setup — implementation handoff

Updated: 2026-11-06

## Summary

The local implementation supports promoting an existing, confirmed Citizen email-auth account to the one global Main System Administrator. It uses the Auth UUID from the verified Supabase session, does not create another Auth user, and does not change the account's password or Citizen profile.

The local changes have **not** been applied to the confirmed Supabase project. No account promotion, production migration, deployment, or push was performed in this work. The live setup-state row, migration state, policies, and promotion status remain unverified.

## Work completed

- Fixed a staff-auth error-redaction bug: the sanitizer now handles a missing mobile value without throwing. A regression test covers that case. Existing staff mobile/password authentication remains separate from administrator email/password login.
- Updated [20261106_007_permanent_main_admin_setup.sql](../database/migrations/20261106_007_permanent_main_admin_setup.sql):
  - The bootstrap accepts a confirmed email Auth account with an existing Citizen profile.
  - It no longer requires confirmed mobile or staff app metadata.
  - It reuses the supplied existing Auth UUID, creates a global administrator profile with null department/mobile/contact, and preserves the Citizen profile and Auth credentials.
- Updated [20261106_008_main_admin_citizen_promotion.sql](../database/migrations/20261106_008_main_admin_citizen_promotion.sql) to insert the singleton setup-state row with `ON CONFLICT DO NOTHING` before updating an existing administrator's latch state.
- Added [20261106_009_main_admin_setup_repair.sql](../database/migrations/20261106_009_main_admin_setup_repair.sql) as an additive repair for a missing setup-state row and to replace the bootstrap function with the existing-citizen flow.
- Added tests for successful promotion, invalid/unauthorized promotion attempts, missing setup-state responses, repeat requests, concurrent requests, and migration invariants.
- Reviewed the migration-level authorization design: the existing `is_main_system_administrator()` predicate requires the authenticated UUID to match an active, approved, non-forced-change administrator profile; the setup table is intended to be RLS-enabled with access limited to `service_role`; bootstrap and promotion RPCs are service-role-only. This is a source review only, not a live-project RLS verification.

## Reported Supabase error

The reported `42P07: relation "main_admin_setup_state" already exists` means the table exists in the project where the SQL was run. It does **not** show whether the singleton row exists, whether all setup functions are installed, or whether the transaction that previously created the table completed. A repeat run of migration 007 stops at its non-idempotent `CREATE TABLE`; do not rerun it as a repair.

The migration source does attempt to insert the singleton row after table creation. If the table was created separately or by a partial/earlier operation, that initialization may not have run. This is a plausible cause of a missing row, but has not been confirmed against Supabase. Use read-only catalog/data checks to establish the actual state before applying a migration.

Migration 009 assumes the table and relevant base schema already exist. Review it against the live schema and confirm no setup attempt is in progress before applying it. Do not manually edit roles, delete users/data, disable RLS, or reset the setup latch.

## Existing login and promotion flow

- Administrator sign-in is independent of staff mobile/password sign-in. The administrator authenticates with the existing email/password account; the Express API verifies the bearer token with Supabase Auth and then checks the linked global administrator profile.
- Promotion requires the confirmed existing Auth identity and its Citizen profile, plus the private setup key and an open setup latch. The browser does not choose the UUID.
- A database row lock serializes setup, the partial unique index on `staff_profiles.is_main_system_admin` prevents a second global administrator, and the setup latch is closed in the same RPC transaction as profile creation and audit logging.
- Successful promotion is not established by a browser response alone. Independently verify the existing Auth UUID's staff profile and closed setup state in the correct Supabase project.

## Validation performed

- Backend: `cd server; npm test -- --test-reporter=spec` — 14 tests passed, 0 failed.
- Frontend: `cd client; npm run build` — succeeded. Vite reported a chunk larger than 500 kB; this was a warning, not a build failure.

## Safe next steps

1. In the intended Supabase project, run read-only checks for the setup table's singleton row, any existing global administrator profile, installed RPC signatures, and relevant RLS/policy definitions.
2. Confirm which migrations actually completed. Do not infer completion from table existence or rerun migration 007.
3. Review migration 009 against that confirmed state. Obtain explicit project-owner approval before running any production SQL.
4. After an approved migration and backend/frontend release, promote the existing confirmed Citizen account through the intended UI.
5. Verify the same Auth UUID is linked to exactly one active, approved global administrator profile, and verify setup is closed. Remove the private setup key from the backend after successful first setup.

Never put passwords, setup keys, API keys, access/refresh tokens, or full Auth records in this document, source control, or chat.
