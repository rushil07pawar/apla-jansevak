import assert from 'node:assert/strict'
import { test } from 'node:test'
import { getStaffDashboard, manageComplaint } from '../src/lib/staffManagement.js'

const config = {
  url: 'https://project-ref.supabase.co',
  publishableKey: 'test-publishable-key',
  secretKey: 'test-server-secret',
}

test('Nagarsevak complaint actions are rejected before database writes', async () => {
  const originalFetch = globalThis.fetch
  let requestCount = 0
  globalThis.fetch = async input => {
    const url = new URL(input)
    requestCount += 1
    assert.equal(url.pathname, '/rest/v1/staff_profiles')
    return Response.json([{
      role: 'nagarsevak',
      is_main_system_admin: false,
    }])
  }
  try {
    await assert.rejects(
      () => manageComplaint(config, '11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222', {
        action: 'status',
        status: 'resolved',
      }),
      error => error.status === 403 && /read-only/i.test(error.message),
    )
    assert.equal(requestCount, 1)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('Nagarsevak dashboard reads every page across departments only in assigned wards', async () => {
  const originalFetch = globalThis.fetch
  const departmentIds = [
    '33333333-3333-4333-8333-333333333333',
    '44444444-4444-4444-8444-444444444444',
  ]
  const wardId = '55555555-5555-4555-8555-555555555555'
  const userId = '66666666-6666-4666-8666-666666666666'
  const complaintRows = Array.from({ length: 501 }, (_, index) => ({
    id: `77777777-7777-4777-8777-${String(index).padStart(12, '0')}`,
    reference_number: `AJ-${index}`,
    department_id: index % 2 ? departmentIds[0] : departmentIds[1],
    ward_id: wardId,
    title: `Complaint ${index}`,
    description: 'Read-only oversight fixture',
    category: 'Roads',
    severity: 1,
    status: index % 2 ? 'pending_review' : 'resolved',
    sla_status: index === 0 ? 'overdue' : 'active',
    breached_at: index === 0 ? '2026-12-01T00:00:00Z' : null,
    escalation_status: index === 0 ? 'sent' : 'none',
    created_at: '2026-12-01T00:00:00Z',
  }))
  const rangeHeaders = []
  globalThis.fetch = async (input, options = {}) => {
    const url = new URL(input)
    if (url.pathname === '/rest/v1/departments') {
      return Response.json(departmentIds.map((id, index) => ({ id, name: `Department ${index + 1}`, name_mr: '' })))
    }
    if (url.pathname === '/rest/v1/staff_ward_assignments') {
      assert.equal(url.searchParams.get('staff_user_id'), `eq.${userId}`)
      return Response.json([{
        ward_id: wardId,
        ward: { id: wardId, ward_number: 2, ward_name: 'Ward 02', is_active: true },
      }])
    }
    if (url.pathname === '/rest/v1/staff_hierarchy') return Response.json([])
    if (url.pathname === '/rest/v1/complaints') {
      const filter = url.searchParams.get('or')
      assert.match(filter, /department_id\.eq\./)
      assert.match(filter, /department_id\.is\.null/)
      assert.match(filter, new RegExp(wardId))
      const range = options.headers.range
      rangeHeaders.push(range)
      const start = Number(range.split('-')[0])
      return Response.json(complaintRows.slice(start, start + 500))
    }
    if (url.pathname === '/rest/v1/complaint_assignments' ||
        url.pathname === '/rest/v1/complaint_status_history') {
      return Response.json([])
    }
    throw new Error(`Unexpected mocked Supabase path: ${url.pathname}`)
  }
  try {
    const data = await getStaffDashboard(config, userId, {
      role: 'nagarsevak',
      is_main_system_admin: false,
      active: true,
      approved: true,
      force_password_change: false,
    })
    assert.deepEqual(rangeHeaders, ['0-499', '500-999'])
    assert.equal(data.complaints.length, 501)
    assert.equal(data.stats.total, 501)
    assert.equal(data.staff.canUpdate, false)
    assert.equal(data.staff.canAssign, false)
    assert.equal(data.staff.canEscalate, false)
    assert.deepEqual(data.staff.authorized_wards.map(ward => ward.id), [wardId])
  } finally {
    globalThis.fetch = originalFetch
  }
})
