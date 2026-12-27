import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import {
  createStaffSession,
  makePasswordCredential,
  revokeStaffSession,
  staffSessionUserId,
  verifyPasswordCredential,
} from '../src/lib/customStaffAuth.js'

const config = {
  url: 'https://project-ref.supabase.co',
  secretKey: 'server-only-test-key',
}
const userId = '11111111-1111-4111-8111-111111111111'

test('staff passwords are stored as salted scrypt hashes and checked safely', async () => {
  const password = 'administrator-set-password'
  const credential = await makePasswordCredential(password)
  assert.notEqual(credential.password_hash, password)
  assert.match(credential.password_salt, /^[0-9a-f]{32}$/)
  assert.match(credential.password_hash, /^[0-9a-f]{128}$/)
  assert.equal(await verifyPasswordCredential(password, credential), true)
  assert.equal(await verifyPasswordCredential('incorrect-password', credential), false)
  assert.equal(await verifyPasswordCredential(password, null), false)
})

test('staff sessions store only a token hash and support expiry validation and logout revocation', async () => {
  const originalFetch = globalThis.fetch
  let savedSession
  let revoked = false
  globalThis.fetch = async (input, options = {}) => {
    const url = new URL(input)
    if (url.pathname === '/rest/v1/rpc/create_staff_login_session') {
      const body = JSON.parse(options.body)
      savedSession = {
        token_hash: body.p_token_hash,
        user_id: body.p_user_id,
        expires_at: body.p_expires_at,
      }
      assert.equal(options.headers.apikey, config.secretKey)
      assert.equal(body.p_user_id, userId)
      return Response.json(null)
    }
    if (url.pathname === '/rest/v1/staff_login_sessions' && !options.method) {
      assert.equal(url.searchParams.get('token_hash'), `eq.${savedSession.token_hash}`)
      assert.equal(url.searchParams.get('expires_at').startsWith('gt.'), true)
      return Response.json(Date.parse(savedSession.expires_at) > Date.now()
        ? [{ user_id: userId }]
        : [])
    }
    if (url.pathname === '/rest/v1/staff_login_sessions' && options.method === 'DELETE') {
      assert.equal(url.searchParams.get('token_hash'), `eq.${savedSession.token_hash}`)
      revoked = true
      return new Response(null, { status: 204 })
    }
    throw new Error(`Unexpected mocked Supabase path: ${url.pathname}`)
  }
  try {
    const session = await createStaffSession(config, userId)
    const tokenHash = createHash('sha256').update(session.access_token).digest('hex')
    assert.equal(session.token_type, 'bearer')
    assert.ok(Date.parse(session.expires_at) > Date.now())
    assert.equal(savedSession.token_hash, tokenHash)
    assert.equal(JSON.stringify(savedSession).includes(session.access_token), false)
    assert.equal(await staffSessionUserId(config, session.access_token), userId)
    savedSession.expires_at = new Date(0).toISOString()
    assert.equal(await staffSessionUserId(config, session.access_token), null)
    savedSession.expires_at = session.expires_at
    await revokeStaffSession(config, session.access_token)
    assert.equal(revoked, true)
    assert.equal(await staffSessionUserId(config, 'not-a-custom-session'), null)
  } finally {
    globalThis.fetch = originalFetch
  }
})
