import assert from 'node:assert/strict'
import { test } from 'node:test'
import { getStaffDashboard } from '../src/lib/staffManagement.js'

const config = {
  url: 'https://project-ref.supabase.co',
  publishableKey: 'test-publishable-key',
  secretKey: 'test-server-secret',
}

const administrator = {
  is_main_system_admin: true,
  role: 'administrator',
  active: true,
  approved: true,
  force_password_change: false,
}

test('administrator dashboard falls back to the legacy complaint schema', async () => {
  const originalFetch = globalThis.fetch
  let complaintQueryCount = 0
  globalThis.fetch = async input => {
    const url = new URL(input)
    if (url.pathname === '/rest/v1/departments') return Response.json([{ id: '22222222-2222-4222-8222-222222222222', name: 'Electrical', name_mr: 'विद्युत' }])
    if (url.pathname === '/rest/v1/wards') return Response.json([{ id: '33333333-3333-4333-8333-333333333333', ward_number: 6, ward_name: 'Ward 06', is_active: true }])
    if (url.pathname === '/rest/v1/staff_profiles') return Response.json([])
    if (url.pathname === '/rest/v1/complaints') {
      complaintQueryCount += 1
      if (url.searchParams.get('select')?.includes('reference_number')) {
        return new Response(JSON.stringify({ code: '42703', message: 'column complaints.reference_number does not exist' }), {
          status: 400,
          headers: { 'content-type': 'application/json' },
        })
      }
      return Response.json([{
        id: '11111111-1111-4111-8111-111111111111',
        department_id: '22222222-2222-4222-8222-222222222222',
        ward_id: '33333333-3333-4333-8333-333333333333',
        title: 'Streetlight failure',
        description: 'Streetlight is not working',
        category: 'Street lighting',
        severity: 1,
        status: 'submitted',
        latitude: 19.2967,
        longitude: 73.0631,
        photo_path: null,
        created_at: '2026-12-04T00:00:00Z',
        updated_at: '2026-12-04T00:00:00Z',
      }])
    }
    if (url.pathname === '/rest/v1/complaint_assignments') return Response.json([])
    if (url.pathname === '/rest/v1/complaint_status_history') return Response.json([])
    if (url.pathname === '/rest/v1/staff_hierarchy') return Response.json([])
    throw new Error(`Unexpected mocked Supabase path: ${url.pathname}`)
  }
  try {
    const data = await getStaffDashboard(config, '44444444-4444-4444-8444-444444444444', administrator)
    assert.equal(complaintQueryCount, 2)
    assert.equal(data.complaints.length, 1)
    assert.equal(data.complaints[0].title, 'Streetlight failure')
  } finally {
    globalThis.fetch = originalFetch
  }
})
