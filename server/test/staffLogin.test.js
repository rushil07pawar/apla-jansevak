import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { createApp } from '../src/app.js'
import { makePasswordCredential } from '../src/lib/customStaffAuth.js'
import { normalizeIndianMobile } from '../src/lib/staffAuth.js'

test('staff mobile normalization is idempotent and accepts only a valid national number', () => {
  assert.equal(normalizeIndianMobile('9876543210'), '+919876543210')
  assert.equal(normalizeIndianMobile('+919876543210'), '+919876543210')
  for (const mobile of ['987654321', '98765432100', '+91+919876543210', '987 6543210', '987-6543210']) {
    assert.equal(normalizeIndianMobile(mobile), null)
  }
})

test('custom staff login uses normalized mobile, hashed credentials, and revocable server sessions', async () => {
  const originalFetch = globalThis.fetch
  const originalError = console.error
  const originalEnv = Object.fromEntries([
    'SUPABASE_URL',
    'SUPABASE_PUBLISHABLE_KEY',
    'SUPABASE_SECRET_KEY',
    'NODE_ENV',
  ].map(key => [key, process.env[key]]))
  const logEntries = []
  const sessions = new Map()
  const password = 'test-only-password'
  const credential = await makePasswordCredential(password)
  let profileMode = 'staff'
  let authEndpointRequests = 0

  process.env.SUPABASE_URL = 'https://project-ref.supabase.co'
  process.env.SUPABASE_PUBLISHABLE_KEY = 'test-publishable-key'
  process.env.SUPABASE_SECRET_KEY = 'test-server-secret'
  process.env.NODE_ENV = 'test'
  console.error = (...args) => logEntries.push(args)

  globalThis.fetch = async (input, options = {}) => {
    const url = new URL(input)
    if (url.pathname.startsWith('/auth/v1/')) {
      authEndpointRequests += 1
      throw new Error('Custom staff login must not call Supabase Auth.')
    }

    if (url.pathname === '/rest/v1/staff_profiles') {
      if (profileMode === 'database_failure') {
        return Response.json({ message: 'database unavailable' }, { status: 500 })
      }
      const byMobile = url.searchParams.get('mobile_e164')
      const isAdmin = profileMode === 'administrator'
      const active = profileMode !== 'disabled'
      const profile = {
        user_id: 'auth-user-test',
        department_id: isAdmin ? null : 'department-test',
        role: isAdmin ? 'administrator' : 'assigned_staff',
        active,
        approved: true,
        force_password_change: false,
        is_main_system_admin: isAdmin,
        mobile_e164: '+919876543210',
        staff_id: 'staff-test',
        department: { id: 'department-test', code: 'test', name: 'Test department', name_mr: 'Test' },
      }
      if (url.searchParams.has('user_id')) return Response.json([profile])
      if (byMobile) {
        return byMobile === 'eq.+919876543210' && profileMode !== 'missing'
          ? Response.json([{ user_id: 'auth-user-test' }])
          : Response.json([])
      }
      return Response.json([profile])
    }

    if (url.pathname === '/rest/v1/staff_login_credentials') {
      return Response.json([{ password_salt: credential.password_salt, password_hash: credential.password_hash }])
    }

    if (url.pathname === '/rest/v1/rpc/create_staff_login_session') {
      const body = JSON.parse(options.body)
      const session = {
        token_hash: body.p_token_hash,
        user_id: body.p_user_id,
        expires_at: body.p_expires_at,
      }
      sessions.set(session.token_hash, session)
      return Response.json(null)
    }
    if (url.pathname === '/rest/v1/staff_login_sessions' && options.method === 'DELETE') {
      sessions.delete(url.searchParams.get('token_hash').slice(3))
      return new Response(null, { status: 204 })
    }
    if (url.pathname === '/rest/v1/staff_login_sessions') {
      const session = sessions.get(url.searchParams.get('token_hash').slice(3))
      return Response.json(session && Date.parse(session.expires_at) > Date.now()
        ? [{ user_id: session.user_id }]
        : [])
    }

    if (url.pathname === '/rest/v1/staff_ward_assignments') {
      return Response.json([{
        ward_id: 'ward-test',
        ward: { id: 'ward-test', ward_number: 1, ward_name: 'Test Ward', is_active: true },
      }])
    }
    if (url.pathname === '/rest/v1/staff_permissions') {
      return Response.json([{
        permission_code: 'complaints.read',
        department_id: 'department-test',
        ward_id: 'ward-test',
      }])
    }
    if (url.pathname === '/rest/v1/staff_hierarchy') return Response.json([])
    if (url.pathname === '/rest/v1/departments') return Response.json([])
    throw new Error(`Unexpected mocked Supabase path: ${url.pathname}`)
  }

  const server = createServer(createApp())
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    const origin = `http://127.0.0.1:${server.address().port}`
    async function login(mobile = '9876543210', attemptPassword = password) {
      return originalFetch(`${origin}/api/staff-auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ mobile, password: attemptPassword }),
      })
    }

    const unauthorized = await originalFetch(`${origin}/api/staff/dashboard`)
    assert.equal(unauthorized.status, 401)

    const success = await login('+919876543210')
    assert.equal(success.status, 200)
    const successData = await success.json()
    assert.equal(successData.session.token_type, 'bearer')
    assert.equal(Date.parse(successData.session.expires_at) > Date.now(), true)
    assert.equal(successData.staff.user_id, 'auth-user-test')
    assert.equal(successData.staff.is_main_system_admin, false)
    const successTokenHash = createHash('sha256')
      .update(successData.session.access_token)
      .digest('hex')
    const storedSession = sessions.get(successTokenHash)
    assert.ok(storedSession)
    assert.notEqual(storedSession.token_hash, successData.session.access_token)

    const invalidPassword = await login('9876543210', 'wrong-password')
    assert.equal(invalidPassword.status, 401)
    assert.match((await invalidPassword.json()).message, /credentials/i)

    const unknownMobile = await login('9123456789')
    assert.equal(unknownMobile.status, 401)
    assert.match((await unknownMobile.json()).message, /credentials/i)

    profileMode = 'disabled'
    const disabled = await login()
    assert.equal(disabled.status, 403)
    assert.match((await disabled.json()).message, /inactive/i)

    profileMode = 'missing'
    const missingAccount = await login()
    assert.equal(missingAccount.status, 401)

    profileMode = 'administrator'
    const administratorLogin = await login()
    assert.equal(administratorLogin.status, 200)
    const administratorData = await administratorLogin.json()
    assert.equal(administratorData.staff.role, 'administrator')
    assert.equal(administratorData.staff.is_main_system_admin, true)
    const administratorDashboard = await originalFetch(`${origin}/api/admin/departments`, {
      headers: { authorization: `Bearer ${administratorData.session.access_token}` },
    })
    assert.equal(administratorDashboard.status, 200)

    const logout = await originalFetch(`${origin}/api/staff-auth/logout`, {
      method: 'POST',
      headers: { authorization: `Bearer ${successData.session.access_token}` },
    })
    assert.equal(logout.status, 204)
    const revokedSessionRequest = await originalFetch(`${origin}/api/staff/dashboard`, {
      headers: { authorization: `Bearer ${successData.session.access_token}` },
    })
    assert.equal(revokedSessionRequest.status, 401)

    for (const invalidMobile of ['987654321', '98765432100', '+91+919876543210', '987 6543210']) {
      const response = await login(invalidMobile)
      assert.equal(response.status, 400)
    }
    assert.equal(authEndpointRequests, 0)
    assert.doesNotMatch(JSON.stringify(logEntries), /test-only-password|wrong-password|test-server-secret/)

    assert.equal(sessions.has(successTokenHash), false)
  } finally {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
    globalThis.fetch = originalFetch
    console.error = originalError
    for (const [key, value] of Object.entries(originalEnv)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
})
