import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import {
  createStaffAccount,
  listEligibleReportingOfficers,
  updateStaffAccount,
  validateStaffPassword,
} from '../src/lib/staffManagement.js'

const config = {
  url: 'https://project-ref.supabase.co',
  publishableKey: 'test-publishable-key',
  secretKey: 'test-server-secret',
}

test('eight-character staff passwords pass and seven-character passwords fail', () => {
  assert.equal(validateStaffPassword('Abcd1234'), 'Abcd1234')
  assert.throws(() => validateStaffPassword('Abcd123'), /between 8 and 128/)
  assert.throws(() => validateStaffPassword(''), /between 8 and 128/)
})

test('reporting officers are filtered by department, designation rank, and editing staff ID', async () => {
  const originalFetch = globalThis.fetch
  const departmentId = '22222222-2222-4222-8222-222222222222'
  const designationId = '33333333-3333-4333-8333-333333333333'
  const staffUserId = '44444444-4444-4444-8444-444444444444'
  const eligibleIds = [
    '11111111-1111-4111-8111-111111111111',
    '55555555-5555-4555-8555-555555555555',
  ]
  globalThis.fetch = async input => {
    const url = new URL(input)
    if (url.pathname === '/rest/v1/staff_designations') {
      assert.equal(url.searchParams.get('id'), `eq.${designationId}`)
      assert.equal(url.searchParams.get('department_id'), `eq.${departmentId}`)
      return Response.json([{
        id: designationId,
        department_id: departmentId,
        hierarchy_level: 4,
        account_role: 'assigned_staff',
        is_active: true,
      }])
    }
    assert.equal(url.pathname, '/rest/v1/staff_profiles')
    assert.equal(url.searchParams.get('department_id'), `eq.${departmentId}`)
    assert.equal(url.searchParams.get('active'), 'eq.true')
    assert.equal(url.searchParams.get('approved'), 'eq.true')
    assert.equal(url.searchParams.has('role'), false)
    return Response.json([
      ...eligibleIds.map((user_id, index) => ({
        user_id,
        department_id: departmentId,
        full_name_en: `Example Officer ${index}`,
        designation_en: 'Officer',
        active: true,
        approved: true,
        force_password_change: false,
        designation: {
          hierarchy_level: index ? 3 : 1,
          account_role: index ? 'supervising_officer' : 'department_head',
          is_active: true,
        },
      })),
      {
        user_id: staffUserId,
        department_id: departmentId,
        active: true,
        approved: true,
        force_password_change: false,
        designation: { hierarchy_level: 1, account_role: 'department_head', is_active: true },
      },
      {
        user_id: '66666666-6666-4666-8666-666666666666',
        department_id: departmentId,
        active: true,
        approved: true,
        force_password_change: false,
        designation: { hierarchy_level: 4, account_role: 'assigned_staff', is_active: true },
      },
      {
        user_id: '77777777-7777-4777-8777-777777777777',
        department_id: '88888888-8888-4888-8888-888888888888',
        active: true,
        approved: true,
        force_password_change: false,
        designation: { hierarchy_level: 1, account_role: 'department_head', is_active: true },
      },
      {
        user_id: '99999999-9999-4999-8999-999999999999',
        department_id: departmentId,
        active: false,
        approved: true,
        force_password_change: false,
        designation: { hierarchy_level: 1, account_role: 'department_head', is_active: true },
      },
    ])
  }
  try {
    const rows = await listEligibleReportingOfficers(config, departmentId, designationId, staffUserId)
    assert.deepEqual(rows.map(row => row.user_id), eligibleIds)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('unconfigured designations return an explicit hierarchy configuration error', async () => {
  const originalFetch = globalThis.fetch
  const departmentId = '22222222-2222-4222-8222-222222222222'
  const designationId = '33333333-3333-4333-8333-333333333333'
  globalThis.fetch = async input => {
    const url = new URL(input)
    assert.equal(url.pathname, '/rest/v1/staff_designations')
    return Response.json([{
      id: designationId,
      department_id: departmentId,
      hierarchy_level: null,
      account_role: null,
      is_active: true,
    }])
  }
  try {
    await assert.rejects(
      () => listEligibleReportingOfficers(config, departmentId, designationId),
      /no configured hierarchy level and account role/i,
    )
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('staff creation rejects a submitted role inconsistent with designation configuration', async () => {
  const originalFetch = globalThis.fetch
  const departmentId = '22222222-2222-4222-8222-222222222222'
  const designationId = '33333333-3333-4333-8333-333333333333'
  let authCreationAttempted = false
  globalThis.fetch = async input => {
    const url = new URL(input)
    if (url.pathname === '/rest/v1/staff_designations') {
      return Response.json([{
        id: designationId,
        department_id: departmentId,
        name_en: 'Configured Officer',
        hierarchy_level: 3,
        account_role: 'assigned_staff',
        is_active: true,
      }])
    }
    if (url.pathname === '/auth/v1/admin/users') authCreationAttempted = true
    throw new Error(`Unexpected mocked Supabase path: ${url.pathname}`)
  }
  try {
    await assert.rejects(
      () => createStaffAccount(config, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', {
        mobile_e164: '9876543210',
        department_id: departmentId,
        designation_id: designationId,
        full_name_en: 'Example Staff',
        role: 'administrator',
        ward_ids: [],
        permissions: [],
        password: 'Abcd1234',
      }),
      /must match the selected designation configuration/i,
    )
    assert.equal(authCreationAttempted, false)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('a created senior staff profile is immediately eligible for junior staff', async () => {
  const originalFetch = globalThis.fetch
  const departmentId = '22222222-2222-4222-8222-222222222222'
  const seniorDesignationId = '33333333-3333-4333-8333-333333333333'
  const juniorDesignationId = '44444444-4444-4444-8444-444444444444'
  const seniorUserId = '11111111-1111-4111-8111-111111111111'
  globalThis.fetch = async (input, options = {}) => {
    const url = new URL(input)
    if (url.pathname === '/rest/v1/staff_designations') {
      const isSenior = url.searchParams.get('id') === `eq.${seniorDesignationId}`
      return Response.json([{
        id: isSenior ? seniorDesignationId : juniorDesignationId,
        department_id: departmentId,
        name_en: isSenior ? 'Department Head' : 'Field Staff',
        hierarchy_level: isSenior ? 1 : 4,
        account_role: isSenior ? 'department_head' : 'assigned_staff',
        is_active: true,
      }])
    }
    if (url.pathname === '/auth/v1/admin/users') {
      assert.equal(options.method, 'POST')
      return Response.json({ id: seniorUserId })
    }
    if (url.pathname === '/rest/v1/rpc/manage_staff_directory_hierarchical') {
      const body = JSON.parse(options.body)
      assert.equal(body.p_staff_user_id, seniorUserId)
      assert.equal(body.p_profile.designation_id, seniorDesignationId)
      assert.equal(body.p_profile.role, 'department_head')
      assert.equal(body.p_reports_to_user_id, null)
      return Response.json({
        user_id: seniorUserId,
        department_id: departmentId,
        designation_id: seniorDesignationId,
        role: 'department_head',
        approved: true,
        active: true,
      })
    }
    if (url.pathname === '/rest/v1/rpc/set_staff_password_ready') return Response.json({})
    if (url.pathname === '/rest/v1/staff_profiles') {
      assert.equal(url.searchParams.get('department_id'), `eq.${departmentId}`)
      return Response.json([{
        user_id: seniorUserId,
        department_id: departmentId,
        full_name_en: 'Example Department Head',
        designation_en: 'Department Head',
        active: true,
        approved: true,
        force_password_change: false,
        designation: {
          hierarchy_level: 1,
          account_role: 'department_head',
          name_en: 'Department Head',
          is_active: true,
        },
      }])
    }
    throw new Error(`Unexpected mocked Supabase path: ${url.pathname}`)
  }
  try {
    const created = await createStaffAccount(config, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', {
      mobile_e164: '9876543210',
      department_id: departmentId,
      designation_id: seniorDesignationId,
      full_name_en: 'Example Department Head',
      profile_verified: true,
      ward_ids: [],
      permissions: [],
      password: 'Abcd1234',
    })
    assert.equal(created.profile.user_id, seniorUserId)
    const eligible = await listEligibleReportingOfficers(config, departmentId, juniorDesignationId)
    assert.deepEqual(eligible.map(row => row.user_id), [seniorUserId])
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('staff creation rejects same-level and lower-level reporting officers before creating Auth', async () => {
  const originalFetch = globalThis.fetch
  const departmentId = '22222222-2222-4222-8222-222222222222'
  const designationId = '33333333-3333-4333-8333-333333333333'
  const managerId = '11111111-1111-4111-8111-111111111111'
  try {
    for (const managerLevel of [3, 5]) {
      let authCreationAttempted = false
      globalThis.fetch = async input => {
        const url = new URL(input)
        if (url.pathname === '/rest/v1/staff_designations') {
          return Response.json([{
            id: designationId,
            department_id: departmentId,
            hierarchy_level: 3,
            account_role: 'junior_section_officer',
            is_active: true,
          }])
        }
        if (url.pathname === '/rest/v1/staff_profiles') {
          assert.equal(url.searchParams.get('user_id'), `eq.${managerId}`)
          return Response.json([{
            user_id: managerId,
            department_id: departmentId,
            active: true,
            approved: true,
            force_password_change: false,
            designation: {
              hierarchy_level: managerLevel,
              account_role: 'junior_section_officer',
              is_active: true,
            },
          }])
        }
        if (url.pathname === '/auth/v1/admin/users') authCreationAttempted = true
        throw new Error(`Unexpected mocked Supabase path: ${url.pathname}`)
      }
      await assert.rejects(
        () => createStaffAccount(config, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', {
          mobile_e164: '9876543210',
          department_id: departmentId,
          designation_id: designationId,
          full_name_en: 'Example Staff',
          role: 'junior_section_officer',
          reports_to_user_id: managerId,
          ward_ids: [],
          permissions: [],
          password: 'Abcd1234',
        }),
        /higher hierarchy rank/i,
      )
      assert.equal(authCreationAttempted, false)
    }
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('staff updates reject self-reporting', async () => {
  const originalFetch = globalThis.fetch
  const staffUserId = '11111111-1111-4111-8111-111111111111'
  const departmentId = '22222222-2222-4222-8222-222222222222'
  const designationId = '33333333-3333-4333-8333-333333333333'
  globalThis.fetch = async input => {
    const url = new URL(input)
    if (url.pathname === '/rest/v1/staff_profiles') {
      return Response.json([{
        user_id: staffUserId,
        mobile_e164: '+919876543210',
        role: 'assigned_staff',
        department_id: departmentId,
        designation_id: designationId,
      }])
    }
    if (url.pathname === '/rest/v1/staff_hierarchy') {
      return Response.json([{ reports_to_user_id: '44444444-4444-4444-8444-444444444444' }])
    }
    if (url.pathname === '/rest/v1/staff_designations') {
      return Response.json([{
        id: designationId,
        department_id: departmentId,
        hierarchy_level: 4,
        account_role: 'assigned_staff',
        is_active: true,
      }])
    }
    throw new Error(`Unexpected mocked Supabase path: ${url.pathname}`)
  }
  try {
    await assert.rejects(
      () => updateStaffAccount(config, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', staffUserId, {
        mobile_e164: '9876543210',
        department_id: departmentId,
        designation_id: designationId,
        full_name_en: 'Example Staff',
        role: 'assigned_staff',
        reports_to_user_id: staffUserId,
        ward_ids: [],
        permissions: [],
      }),
      /cannot be their own reporting officer/i,
    )
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('additive migration defines Nagarsevak and operational assignment behavior', async () => {
  const sql = await readFile(new URL('../../database/migrations/20261204_011_staff_hierarchy_nagarsevak.sql', import.meta.url), 'utf8')
  assert.match(sql, /nagarsevak/)
  assert.match(sql, /department_head/)
  assert.match(sql, /complaint_assignments/)
  assert.match(sql, /workload|active_assignment/i)
  assert.match(sql, /process_overdue_complaints/)
  assert.match(sql, /missing_department_head/)
  assert.match(sql, /Main System Administrator/)
  assert.doesNotMatch(sql, /drop table/i)
  assert.doesNotMatch(sql, /disable row level security/i)
})

test('Nagarsevak authorization uses ward assignment without department assignment', async () => {
  const sql = await readFile(new URL('../../database/migrations/20261204_011_staff_hierarchy_nagarsevak.sql', import.meta.url), 'utf8')
  assert.match(sql, /sp\.role = 'nagarsevak'/)
  assert.match(sql, /swa\.ward_id = target_ward/)
  assert.match(sql, /department_id is null/)
})

test('designation hierarchy migration is additive, role-scoped, and validates reporting ranks', async () => {
  const sql = await readFile(new URL('../../database/migrations/20261227_012_staff_designation_hierarchy.sql', import.meta.url), 'utf8')
  const staffSql = await readFile(new URL('../../database/migrations/20261106_003_staff_management.sql', import.meta.url), 'utf8')
  assert.match(sql, /add column if not exists hierarchy_level/)
  assert.match(sql, /add column if not exists account_role/)
  assert.match(sql, /'department_head'[\s\S]*'supervising_officer'[\s\S]*'junior_section_officer'[\s\S]*'assigned_staff'/)
  assert.match(sql, /manager_level >= v_hierarchy_level/)
  assert.match(sql, /public\.manage_staff_directory\(/)
  assert.match(staffSql, /with recursive manager_chain/)
  assert.match(staffSql, /Reporting relationship would create a cycle/)
  assert.match(sql, /to service_role/)
  assert.doesNotMatch(sql, /drop table/i)
  assert.doesNotMatch(sql, /disable row level security/i)
})
