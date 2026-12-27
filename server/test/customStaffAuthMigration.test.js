import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'

test('custom staff credentials and sessions are additive and service-role-only', async () => {
  const migration = await readFile(
    new URL('../../database/migrations/20261227_015_custom_staff_password_sessions.sql', import.meta.url),
    'utf8',
  )

  assert.match(migration, /create table public\.staff_login_credentials/i)
  assert.match(migration, /references public\.staff_profiles\(user_id\) on delete cascade/i)
  assert.match(migration, /password_salt text not null/i)
  assert.match(migration, /password_hash text not null/i)
  assert.match(migration, /create table public\.staff_login_sessions/i)
  assert.match(migration, /token_hash text primary key/i)
  assert.match(migration, /expires_at timestamptz not null/i)
  assert.match(migration, /alter table public\.staff_login_credentials enable row level security/i)
  assert.match(migration, /alter table public\.staff_login_sessions enable row level security/i)
  assert.match(migration, /revoke all on public\.staff_login_credentials, public\.staff_login_sessions\s+from public, anon, authenticated/i)
  assert.match(migration, /grant all on public\.staff_login_credentials, public\.staff_login_sessions to service_role/i)
  assert.match(migration, /set_staff_custom_password/i)
  assert.match(migration, /create_staff_login_session/i)
})
