import assert from 'node:assert/strict'
import { test } from 'node:test'
import { listStaffDesignations, manageStaffDesignation } from '../src/lib/staffManagement.js'

function designationConfig() {
  return {
    url: 'https://project-ref.supabase.co',
    publishableKey: 'test-publishable-key',
    secretKey: 'test-server-secret',
  }
}

test('designation create confirms the exact staff_designations row and department', async () => {
  const originalFetch = globalThis.fetch
  const designationId = '11111111-1111-4111-8111-111111111111'
  const departmentId = '22222222-2222-4222-8222-222222222222'
  globalThis.fetch = async (input, options = {}) => {
    const url = new URL(input)
    if (url.pathname === '/rest/v1/rpc/manage_staff_designation_hierarchy') {
      assert.equal(options.method, 'POST')
      const body = JSON.parse(options.body)
      assert.equal(body.p_action, 'create')
      assert.equal(body.p_department_id, departmentId)
      assert.equal(body.p_name_mr, 'विद्युत अभियंता')
      assert.equal(body.p_name_en, 'Electrical Engineer')
      assert.equal(body.p_hierarchy_level, 2)
      assert.equal(body.p_account_role, null)
      return Response.json({
        id: designationId,
        department_id: departmentId,
        name_mr: 'विद्युत अभियंता',
        name_en: 'Electrical Engineer',
        hierarchy_level: 2,
        account_role: 'supervising_officer',
        is_active: true,
      })
    }
    if (url.pathname === '/rest/v1/staff_designations') {
      assert.equal(url.searchParams.get('id'), `eq.${designationId}`)
      return Response.json([{
        id: designationId,
        department_id: departmentId,
        name_mr: 'विद्युत अभियंता',
        name_en: 'Electrical Engineer',
        hierarchy_level: 2,
        account_role: 'supervising_officer',
        is_active: true,
        created_at: '2026-12-04T00:00:00Z',
        updated_at: '2026-12-04T00:00:00Z',
      }])
    }
    throw new Error(`Unexpected mocked Supabase path: ${url.pathname}`)
  }
  try {
    const confirmed = await manageStaffDesignation(designationConfig(), '33333333-3333-4333-8333-333333333333', 'create', {
      department_id: departmentId,
      name_mr: 'विद्युत अभियंता',
      name_en: 'Electrical Engineer',
      hierarchy_level: 2,
    })
    assert.equal(confirmed.id, designationId)
    assert.equal(confirmed.department_id, departmentId)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('designation create rejects a successful RPC response that cannot be confirmed', async () => {
  const originalFetch = globalThis.fetch
  const departmentId = '22222222-2222-4222-8222-222222222222'
  globalThis.fetch = async (input) => {
    const url = new URL(input)
    if (url.pathname === '/rest/v1/rpc/manage_staff_designation_hierarchy') {
      return Response.json({ id: '11111111-1111-4111-8111-111111111111' })
    }
    if (url.pathname === '/rest/v1/staff_designations') return Response.json([])
    throw new Error(`Unexpected mocked Supabase path: ${url.pathname}`)
  }
  try {
    await assert.rejects(
      () => manageStaffDesignation(designationConfig(), '33333333-3333-4333-8333-333333333333', 'create', {
        department_id: departmentId,
        name_mr: 'विद्युत अभियंता',
        name_en: 'Electrical Engineer',
        hierarchy_level: 2,
      }),
      /could not be found|did not return/i,
    )
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('designation configuration accepts an optional designation hierarchy level', async () => {
  const originalFetch = globalThis.fetch
  const designationId = '11111111-1111-4111-8111-111111111111'
  const departmentId = '22222222-2222-4222-8222-222222222222'
  globalThis.fetch = async (input, options = {}) => {
    const url = new URL(input)
    if (url.pathname === '/rest/v1/rpc/manage_staff_designation_hierarchy') {
      const body = JSON.parse(options.body)
      assert.equal(body.p_hierarchy_level, null)
      return Response.json({
        id: designationId,
        department_id: departmentId,
        name_mr: 'अग्निशमन अधिकारी',
        name_en: 'Fire Officer',
        hierarchy_level: null,
        account_role: null,
        is_active: true,
      })
    }
    if (url.pathname === '/rest/v1/staff_designations') {
      return Response.json([{
        id: designationId,
        department_id: departmentId,
        name_mr: 'अग्निशमन अधिकारी',
        name_en: 'Fire Officer',
        hierarchy_level: null,
        account_role: null,
        is_active: true,
      }])
    }
    throw new Error(`Unexpected mocked Supabase path: ${url.pathname}`)
  }
  try {
    const designation = await manageStaffDesignation(
      designationConfig(),
      '33333333-3333-4333-8333-333333333333',
      'create',
      { department_id: departmentId, name_mr: 'अग्निशमन अधिकारी', name_en: 'Fire Officer', hierarchy_level: '' },
    )
    assert.equal(designation.id, designationId)
    assert.equal(designation.hierarchy_level, null)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('staff creation designation list is restricted to active records in the selected department', async () => {
  const originalFetch = globalThis.fetch
  const departmentId = '22222222-2222-4222-8222-222222222222'
  globalThis.fetch = async input => {
    const url = new URL(input)
    assert.equal(url.pathname, '/rest/v1/staff_designations')
    assert.equal(url.searchParams.get('department_id'), `eq.${departmentId}`)
    assert.equal(url.searchParams.get('is_active'), 'eq.true')
    return Response.json([])
  }
  try {
    const { listStaffDesignations } = await import('../src/lib/staffManagement.js')
    assert.deepEqual(await listStaffDesignations(designationConfig(), departmentId), [])
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('designation list returns the exact staff_designations rows', async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = async input => {
    const url = new URL(input)
    assert.equal(url.pathname, '/rest/v1/staff_designations')
    assert.match(url.searchParams.get('select'), /department_id,name_mr,name_en,hierarchy_level,account_role,is_active/)
    return Response.json([{
      id: '11111111-1111-4111-8111-111111111111',
      department_id: '22222222-2222-4222-8222-222222222222',
      name_mr: 'विद्युत अभियंता',
      name_en: 'Electrical Engineer',
      hierarchy_level: 2,
      account_role: 'supervising_officer',
      is_active: true,
    }])
  }
  try {
    const rows = await listStaffDesignations(designationConfig())
    assert.equal(rows.length, 1)
    assert.equal(rows[0].name_mr, 'विद्युत अभियंता')
    assert.equal(rows[0].hierarchy_level, 2)
    assert.equal(rows[0].account_role, 'supervising_officer')
  } finally {
    globalThis.fetch = originalFetch
  }
})
