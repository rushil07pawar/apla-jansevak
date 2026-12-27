import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { createApp } from '../src/app.js'

test('staff login authenticates by normalized phone and handles account and upstream failures', async () => {
  const originalFetch = globalThis.fetch
  const originalError = console.error
  const originalEnv = Object.fromEntries([
    'SUPABASE_URL',
    'SUPABASE_PUBLISHABLE_KEY',
    'SUPABASE_SECRET_KEY',
    'NODE_ENV',
  ].map(key => [key, process.env[key]]))
  const logEntries = []
  let authMode = 'success'
  let profileMode = 'staff'
  let authRequestBody
  let authRequestCount = 0

  process.env.SUPABASE_URL = 'https://project-ref.supabase.co'
  process.env.SUPABASE_PUBLISHABLE_KEY = 'test-publishable-key'
  process.env.SUPABASE_SECRET_KEY = 'test-server-secret'
  process.env.NODE_ENV = 'test'
  console.error = (...args) => logEntries.push(args)

  globalThis.fetch = async (input, options = {}) => {
    const url = new URL(input)
    if (url.pathname === '/auth/v1/token') {
      authRequestCount += 1
      authRequestBody = JSON.parse(options.body)
      assert.equal(options.headers.apikey, 'test-publishable-key')
      if (authMode === 'network_failure') {
        throw new TypeError('fetch failed', { cause: Object.assign(new Error('connection reset'), { code: 'ECONNRESET' }) })
      }
      if (authMode === 'invalid_credentials') {
        return Response.json({ code: 'invalid_credentials', msg: 'Invalid login credentials' }, { status: 400 })
      }
      return Response.json({
        access_token: 'test-access-token',
        refresh_token: 'test-refresh-token',
        expires_in: 3600,
        token_type: 'bearer',
        user: { id: 'auth-user-test' },
      })
    }

    if (url.pathname === '/rest/v1/staff_profiles') {
      if (profileMode === 'database_failure') {
        return Response.json({ message: 'database unavailable' }, { status: 500 })
      }
      if (profileMode === 'missing') return Response.json([])
      return Response.json([{
        user_id: 'auth-user-test',
        department_id: 'department-test',
        role: 'assigned_staff',
        active: true,
        approved: true,
        force_password_change: false,
        is_main_system_admin: false,
        mobile_e164: '+919876543210',
        staff_id: 'staff-test',
        department: { id: 'department-test', code: 'test', name: 'Test department', name_mr: 'Test' },
      }])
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
    throw new Error(`Unexpected mocked Supabase path: ${url.pathname}`)
  }

  const app = createApp()
  const server = createServer(app)
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    const origin = `http://127.0.0.1:${server.address().port}`
    async function login(mobile = '9876543210') {
      return originalFetch(`${origin}/api/staff-auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ mobile, password: 'test-only-password' }),
      })
    }

    const success = await login()
    assert.equal(success.status, 200)
    const successData = await success.json()
    assert.equal(authRequestBody.phone, '+919876543210')
    assert.equal(successData.staff.user_id, 'auth-user-test')
    assert.equal(successData.session.access_token, 'test-access-token')

    authMode = 'invalid_credentials'
    const invalidCredentials = await login()
    assert.equal(invalidCredentials.status, 401)
    assert.match((await invalidCredentials.json()).message, /credentials/i)

    authMode = 'success'
    profileMode = 'missing'
    const missingProfile = await login()
    assert.equal(missingProfile.status, 403)
    assert.match((await missingProfile.json()).message, /not registered as municipal staff/i)

    profileMode = 'database_failure'
    const databaseFailure = await login()
    assert.equal(databaseFailure.status, 503)
    assert.match((await databaseFailure.json()).message, /verify municipal staff authorization/i)

    profileMode = 'staff'
    authMode = 'network_failure'
    const backendFailure = await login()
    assert.equal(backendFailure.status, 503)
    assert.match((await backendFailure.json()).message, /could not reach supabase auth/i)

    const invalidMobile = await login('+919876543210')
    assert.equal(invalidMobile.status, 400)
    assert.match((await invalidMobile.json()).message, /exactly 10 digits/i)
    assert.equal(authRequestCount, 5)
    assert.doesNotMatch(JSON.stringify(logEntries), /test-only-password|test-access-token|test-server-secret/)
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
