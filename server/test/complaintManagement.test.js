import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createServer } from 'node:http'
import { createApp } from '../src/app.js'
import { extractExifLocation } from '../src/lib/complaintManagement.js'

test('EXIF extraction safely reports missing or invalid image GPS', async () => {
  const missing = await extractExifLocation([{ buffer: Buffer.from([0xff, 0xd8, 0xff, 0xd9]) }])
  assert.ok(['missing', 'invalid', 'not_processed'].includes(missing.status))
  assert.equal(missing.latitude, null)
  assert.equal(missing.longitude, null)
})

test('complaint configuration route is registered without requiring browser location data', async () => {
  const originalEnv = Object.fromEntries([
    'SUPABASE_URL', 'SUPABASE_PUBLISHABLE_KEY', 'SUPABASE_SECRET_KEY', 'NODE_ENV',
  ].map(key => [key, process.env[key]]))
  process.env.SUPABASE_URL = 'https://project-ref.supabase.co'
  process.env.SUPABASE_PUBLISHABLE_KEY = 'test-publishable-key'
  process.env.SUPABASE_SECRET_KEY = 'test-server-secret'
  process.env.NODE_ENV = 'test'

  const originalFetch = globalThis.fetch
  globalThis.fetch = async input => {
    const url = new URL(input)
    if (url.pathname === '/rest/v1/complaint_categories') return Response.json([])
    if (url.pathname === '/rest/v1/complaint_subcategories') return Response.json([])
    if (url.pathname === '/rest/v1/wards') return Response.json([])
    throw new Error(`Unexpected mocked Supabase path: ${url.pathname}`)
  }

  const app = createApp()
  const server = createServer(app)
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    const origin = `http://127.0.0.1:${server.address().port}`
    const response = await originalFetch(`${origin}/api/complaints/configuration`)
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), { categories: [], subcategories: [], wards: [] })
  } finally {
    await new Promise(resolve => server.close(resolve))
    globalThis.fetch = originalFetch
    for (const [key, value] of Object.entries(originalEnv)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
})
