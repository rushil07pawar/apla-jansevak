import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import {
  createStaffAccount,
  getStaffDashboard,
  listEligibleReportingOfficers,
  manageComplaint,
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

test('reporting officers are filtered by staff rank, department, and editing staff ID', async () => {
  const originalFetch = globalThis.fetch
  const departmentId = '22222222-2222-4222-8222-222222222222'
  const staffUserId = '44444444-4444-4444-8444-444444444444'
  const eligibleIds = [
    '11111111-1111-4111-8111-111111111111',
    '55555555-5555-4555-8555-555555555555',
  ]
  globalThis.fetch = async input => {
    const url = new URL(input)
    if (url.pathname !== '/rest/v1/staff_profiles') {
      throw new Error(`Unexpected mocked Supabase path: ${url.pathname}`)
    }
    if (url.searchParams.get('role') === 'eq.nagarsevak') return Response.json([])
    assert.equal(url.searchParams.get('department_id'), `eq.${departmentId}`)
    assert.equal(url.searchParams.get('active'), 'eq.true')
    assert.equal(url.searchParams.get('approved'), 'eq.true')
    assert.equal(url.searchParams.has('hierarchy_level'), false)
    return Response.json([
      ...eligibleIds.map((user_id, index) => ({
        user_id,
        department_id: departmentId,
        hierarchy_level: index ? 3 : 2,
        full_name_en: `Example Officer ${index}`,
        designation_en: 'Officer',
        role: index ? 'supervisor' : 'assigned_staff',
        active: true,
        approved: true,
        force_password_change: false,
      })),
      {
        user_id: staffUserId,
        department_id: departmentId,
        hierarchy_level: 2,
        role: 'assigned_staff',
        active: true,
        approved: true,
        force_password_change: false,
      },
      {
        user_id: '66666666-6666-4666-8666-666666666666',
        department_id: departmentId,
        hierarchy_level: 4,
        role: 'assigned_staff',
        active: true,
        approved: true,
        force_password_change: false,
      },
      {
        user_id: '77777777-7777-4777-8777-777777777777',
        department_id: '88888888-8888-4888-8888-888888888888',
        hierarchy_level: 1,
        role: 'assigned_staff',
        active: true,
        approved: true,
        force_password_change: false,
      },
      {
        user_id: '99999999-9999-4999-8999-999999999999',
        department_id: departmentId,
        hierarchy_level: 2,
        active: false,
        approved: true,
        force_password_change: false,
      },
      {
        user_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        department_id: departmentId,
        hierarchy_level: 1,
        role: 'administrator',
        active: true,
        approved: true,
        force_password_change: false,
      },
    ])
  }
  try {
    const rows = await listEligibleReportingOfficers(config, departmentId, 4, staffUserId)
    assert.deepEqual(rows.map(row => row.user_id), eligibleIds)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('staff account reporting eligibility does not require a designation hierarchy level', async () => {
  const originalFetch = globalThis.fetch
  const departmentId = '22222222-2222-4222-8222-222222222222'
  globalThis.fetch = async input => {
    const url = new URL(input)
    assert.equal(url.pathname, '/rest/v1/staff_profiles')
    return Response.json([])
  }
  try {
    assert.deepEqual(await listEligibleReportingOfficers(config, departmentId, 2), [])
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
        hierarchy_level: 2,
        full_name_en: 'Example Staff',
        role: 'administrator',
        ward_ids: [],
        permissions: [],
        password: 'Abcd1234',
      }),
      /submitted role does not match the server-derived account type/i,
    )
    assert.equal(authCreationAttempted, false)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('staff creation rejects missing, non-integer, and Nagarsevak-reserved hierarchy levels before Auth creation', async () => {
  const originalFetch = globalThis.fetch
  let requestCount = 0
  globalThis.fetch = async () => {
    requestCount += 1
    throw new Error('No database or Auth request should be made for an invalid hierarchy level.')
  }
  try {
    for (const hierarchyLevel of [undefined, 0, 1, 2.5, 2147483648, 'not-a-rank']) {
      await assert.rejects(
        () => createStaffAccount(config, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', {
          mobile_e164: '9876543210',
          department_id: '22222222-2222-4222-8222-222222222222',
          designation_id: '33333333-3333-4333-8333-333333333333',
          hierarchy_level: hierarchyLevel,
          full_name_en: 'Example Staff',
          ward_ids: [],
          permissions: [],
          password: 'Abcd1234',
        }),
        /valid account type.*hierarchy level/i,
      )
    }
    assert.equal(requestCount, 0)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('new departmental staff must select an eligible reporting officer before Auth creation', async () => {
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
        name_en: 'Department Head',
        account_role: 'department_head',
        is_active: true,
      }])
    }
    if (url.pathname === '/auth/v1/admin/users') authCreationAttempted = true
    throw new Error(`Unexpected request before rejection: ${url.pathname}`)
  }
  try {
    await assert.rejects(
      () => createStaffAccount(config, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', {
        mobile_e164: '9876543210',
        department_id: departmentId,
        designation_id: designationId,
        hierarchy_level: 2,
        full_name_en: 'Example Department Head',
        ward_ids: [],
        permissions: [],
        password: 'Abcd1234',
      }),
      /eligible reporting officer.*senior officer account first/i,
    )
    assert.equal(authCreationAttempted, false)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('staff profile rank is saved independently of designation hierarchy and is immediately reportable', async () => {
  const originalFetch = globalThis.fetch
  const departmentId = '22222222-2222-4222-8222-222222222222'
  const seniorDesignationId = '33333333-3333-4333-8333-333333333333'
  const seniorUserId = '11111111-1111-4111-8111-111111111111'
  const nagarsevakId = '99999999-9999-4999-8999-999999999999'
  let staffSaved = false
  let duplicateMobile = false
  let authCreationCount = 0
  globalThis.fetch = async (input, options = {}) => {
    const url = new URL(input)
    if (url.pathname === '/rest/v1/staff_designations') {
      return Response.json([{
        id: seniorDesignationId,
        department_id: departmentId,
        name_en: 'Department Head',
        hierarchy_level: null,
        account_role: null,
        is_active: true,
      }])
    }
    if (url.pathname === '/auth/v1/admin/users') {
      authCreationCount += 1
      assert.equal(options.method, 'POST')
      const body = JSON.parse(options.body)
      assert.match(body.email, /^staff-[0-9a-f]{24}@staff\.aplajansevak\.invalid$/)
      assert.equal(body.email_confirm, true)
      assert.equal(body.phone, undefined)
      assert.equal(body.phone_confirm, undefined)
      assert.equal(body.user_metadata.phone, '+919876543210')
      assert.equal(body.user_metadata.username, 'staff_9876543210')
      assert.notEqual(body.password, 'Abcd1234')
      return Response.json({ id: seniorUserId })
    }
    if (url.pathname === '/rest/v1/rpc/manage_staff_directory_hierarchical') {
      const body = JSON.parse(options.body)
      assert.equal(body.p_staff_user_id, seniorUserId)
      assert.equal(body.p_profile.mobile_e164, '+919876543210')
      assert.equal(body.p_profile.designation_id, seniorDesignationId)
      assert.equal(body.p_profile.role, 'assigned_staff')
      assert.equal(body.p_profile.hierarchy_level, 2)
      assert.equal(body.p_reports_to_user_id, nagarsevakId)
      staffSaved = true
      return Response.json({
        user_id: seniorUserId,
        department_id: departmentId,
        designation_id: seniorDesignationId,
        role: 'department_head',
        approved: true,
        active: true,
      })
    }
    if (url.pathname === '/rest/v1/rpc/set_staff_custom_password') {
      const body = JSON.parse(options.body)
      assert.equal(body.p_staff_user_id, seniorUserId)
      assert.equal(body.p_password_salt.length, 32)
      assert.equal(body.p_password_hash.length, 128)
      assert.equal(JSON.stringify(body).includes('Abcd1234'), false)
      return Response.json({})
    }
    if (url.pathname === '/rest/v1/staff_profiles') {
      if (url.searchParams.has('mobile_e164')) {
        return Response.json(duplicateMobile ? [{ user_id: 'existing-staff-user' }] : [])
      }
      if (url.searchParams.get('role') === 'eq.nagarsevak') {
        return Response.json([{
          user_id: nagarsevakId,
          department_id: null,
          hierarchy_level: 1,
          role: 'nagarsevak',
          active: true,
          approved: true,
          force_password_change: false,
        }])
      }
      assert.equal(url.searchParams.get('department_id'), `eq.${departmentId}`)
      return Response.json(staffSaved ? [{
        user_id: seniorUserId,
        department_id: departmentId,
        hierarchy_level: 2,
        full_name_en: 'Example Department Head',
        designation_en: 'Department Head',
        role: 'department_head',
        active: true,
        approved: true,
        force_password_change: false,
      }] : [])
    }
    throw new Error(`Unexpected mocked Supabase path: ${url.pathname}`)
  }
  try {
    const created = await createStaffAccount(config, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', {
      mobile_e164: '9876543210',
      department_id: departmentId,
      designation_id: seniorDesignationId,
      hierarchy_level: 2,
      reports_to_user_id: nagarsevakId,
      full_name_en: 'Example Department Head',
      profile_verified: true,
      ward_ids: [],
      permissions: [],
      password: 'Abcd1234',
    })
    assert.equal(created.profile.user_id, seniorUserId)
    duplicateMobile = true
    await assert.rejects(
      () => createStaffAccount(config, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', {
        mobile_e164: '+919876543210',
        department_id: departmentId,
        designation_id: seniorDesignationId,
        hierarchy_level: 2,
        reports_to_user_id: nagarsevakId,
        full_name_en: 'Duplicate Staff',
        profile_verified: true,
        ward_ids: [],
        permissions: [],
        password: 'Abcd1234',
      }),
      error => error.status === 409 && /already registered/i.test(error.message),
    )
    assert.equal(authCreationCount, 1)
    const eligible = await listEligibleReportingOfficers(config, departmentId, 3)
    assert.deepEqual(eligible.map(row => row.user_id), [nagarsevakId, seniorUserId])
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('staff creation saves the selected reporting officer profile ID with the staff rank', async () => {
  const originalFetch = globalThis.fetch
  const departmentId = '22222222-2222-4222-8222-222222222222'
  const designationId = '33333333-3333-4333-8333-333333333333'
  const managerId = '11111111-1111-4111-8111-111111111111'
  const staffId = '55555555-5555-4555-8555-555555555555'
  globalThis.fetch = async (input, options = {}) => {
    const url = new URL(input)
    if (url.pathname === '/rest/v1/staff_designations') {
      return Response.json([{
        id: designationId,
        department_id: departmentId,
        name_en: 'Junior Officer',
        hierarchy_level: null,
        account_role: null,
        is_active: true,
      }])
    }
    if (url.pathname === '/rest/v1/staff_profiles') {
      if (url.searchParams.has('mobile_e164')) return Response.json([])
      if (url.searchParams.get('role') === 'eq.nagarsevak') return Response.json([])
      return Response.json([{
        user_id: managerId,
        department_id: departmentId,
        hierarchy_level: 2,
        role: 'assigned_staff',
        role: 'department_head',
        full_name_en: 'Department Head',
        designation_en: 'Head',
        active: true,
        approved: true,
        force_password_change: false,
      }])
    }
    if (url.pathname === '/auth/v1/admin/users') return Response.json({ id: staffId })
    if (url.pathname === '/rest/v1/rpc/manage_staff_directory_hierarchical') {
      const body = JSON.parse(options.body)
      assert.equal(body.p_staff_user_id, staffId)
      assert.equal(body.p_profile.designation_id, designationId)
      assert.equal(body.p_profile.hierarchy_level, 3)
      assert.equal(body.p_reports_to_user_id, managerId)
      return Response.json({
        user_id: staffId,
        designation_id: designationId,
        hierarchy_level: 3,
        role: 'assigned_staff',
      })
    }
    if (url.pathname === '/rest/v1/rpc/set_staff_custom_password') return Response.json({})
    throw new Error(`Unexpected mocked Supabase path: ${url.pathname}`)
  }
  try {
    const created = await createStaffAccount(config, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', {
      mobile_e164: '9876543210',
      department_id: departmentId,
      designation_id: designationId,
      hierarchy_level: 3,
      full_name_en: 'Junior Officer',
      reports_to_user_id: managerId,
      ward_ids: [],
      permissions: [],
      password: 'Abcd1234',
    })
    assert.equal(created.profile.user_id, staffId)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('rank-1 Nagarsevak is offered as a cross-department reporting officer', async () => {
  const originalFetch = globalThis.fetch
  const departmentId = '22222222-2222-4222-8222-222222222222'
  const nagarsevakId = '11111111-1111-4111-8111-111111111111'
  globalThis.fetch = async input => {
    const url = new URL(input)
    if (url.pathname === '/rest/v1/staff_profiles' && url.searchParams.get('role') === 'eq.nagarsevak') {
      return Response.json([{
        user_id: nagarsevakId,
        role: 'nagarsevak',
        department_id: null,
        hierarchy_level: 1,
        full_name_en: 'Organization Nagarsevak',
        designation_en: 'Nagarsevak',
        active: true,
        approved: true,
        force_password_change: false,
      }])
    }
    if (url.pathname === '/rest/v1/staff_profiles') return Response.json([])
    throw new Error(`Unexpected mocked Supabase path: ${url.pathname}`)
  }
  try {
    const headOptions = await listEligibleReportingOfficers(config, departmentId, 2)
    assert.deepEqual(headOptions.map(row => row.user_id), [nagarsevakId])
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('Nagarsevak creation stores its actual Main System Administrator as reporting officer', async () => {
  const originalFetch = globalThis.fetch
  const adminId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
  const nagarsevakId = '11111111-1111-4111-8111-111111111111'
  const wardId = '22222222-2222-4222-8222-222222222222'
  globalThis.fetch = async (input, options = {}) => {
    const url = new URL(input)
    if (url.pathname === '/rest/v1/wards') {
      assert.equal(url.searchParams.get('id'), `in.(${wardId})`)
      assert.equal(url.searchParams.get('is_active'), 'eq.true')
      return Response.json([{ id: wardId }])
    }
    if (url.pathname === '/rest/v1/staff_profiles') {
      if (url.searchParams.has('mobile_e164')) return Response.json([])
      assert.equal(url.searchParams.get('is_main_system_admin'), 'eq.true')
      return Response.json([{
        user_id: adminId,
        role: 'administrator',
        is_main_system_admin: true,
        department_id: null,
        active: true,
        approved: true,
        force_password_change: false,
      }])
    }
    if (url.pathname === '/auth/v1/admin/users') {
      assert.equal(options.method, 'POST')
      return Response.json({ id: nagarsevakId })
    }
    if (url.pathname === '/rest/v1/rpc/manage_staff_directory_hierarchical') {
      const body = JSON.parse(options.body)
      assert.equal(body.p_staff_user_id, nagarsevakId)
      assert.equal(body.p_profile.account_type, 'nagarsevak')
      assert.equal(body.p_profile.department_id, null)
      assert.equal(body.p_profile.designation_id, null)
      assert.equal(body.p_profile.role, 'nagarsevak')
      assert.equal(body.p_profile.hierarchy_level, 1)
      assert.deepEqual(body.p_permissions, [])
      assert.equal(body.p_reports_to_user_id, adminId)
      return Response.json({
        user_id: nagarsevakId,
        role: 'nagarsevak',
        department_id: null,
        designation_id: null,
      })
    }
    if (url.pathname === '/rest/v1/rpc/set_staff_custom_password') return Response.json({})
    throw new Error(`Unexpected mocked Supabase path: ${url.pathname}`)
  }
  try {
    const created = await createStaffAccount(config, adminId, {
      account_type: 'nagarsevak',
      hierarchy_level: 1,
      mobile_e164: '9876543210',
      full_name_en: 'Organization Nagarsevak',
      profile_verified: true,
      ward_ids: [wardId],
      permissions: [],
      password: 'Abcd1234',
    })
    assert.equal(created.profile.user_id, nagarsevakId)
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
          if (url.searchParams.has('id')) {
            return Response.json([{
              id: designationId,
              department_id: departmentId,
              hierarchy_level: 3,
              account_role: 'junior_section_officer',
              is_active: true,
            }])
          }
          return Response.json([{ hierarchy_level: 1 }, { hierarchy_level: 3 }])
        }
        if (url.pathname === '/rest/v1/staff_profiles') {
          if (url.searchParams.get('role') === 'eq.nagarsevak') return Response.json([])
          assert.equal(url.searchParams.get('department_id'), `eq.${departmentId}`)
          return Response.json([{
            user_id: managerId,
            department_id: departmentId,
            hierarchy_level: managerLevel,
            active: true,
            approved: true,
            force_password_change: false,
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
          hierarchy_level: 3,
          full_name_en: 'Example Staff',
          role: 'junior_section_officer',
          reports_to_user_id: managerId,
          ward_ids: [],
          permissions: [],
          password: 'Abcd1234',
        }),
        /higher staff rank in the same department/i,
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
        hierarchy_level: 3,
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
        hierarchy_level: 3,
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

test('staff updates reject reporting relationships that would create a cycle', async () => {
  const originalFetch = globalThis.fetch
  const staffUserId = '11111111-1111-4111-8111-111111111111'
  const managerId = '22222222-2222-4222-8222-222222222222'
  const departmentId = '33333333-3333-4333-8333-333333333333'
  const designationId = '44444444-4444-4444-8444-444444444444'
  globalThis.fetch = async input => {
    const url = new URL(input)
    if (url.pathname === '/rest/v1/staff_profiles') {
      if (url.searchParams.has('user_id')) {
        return Response.json([{
          user_id: staffUserId,
          mobile_e164: '+919876543210',
          role: 'assigned_staff',
          department_id: departmentId,
          designation_id: designationId,
          hierarchy_level: 3,
        }])
      }
      if (url.searchParams.get('role') === 'eq.nagarsevak') return Response.json([])
      return Response.json([{
        user_id: managerId,
        department_id: departmentId,
        hierarchy_level: 2,
        role: 'assigned_staff',
        active: true,
        approved: true,
        force_password_change: false,
      }])
    }
    if (url.pathname === '/rest/v1/staff_hierarchy') {
      if (url.searchParams.has('staff_user_id')) return Response.json([])
      return Response.json([{ staff_user_id: managerId, reports_to_user_id: staffUserId }])
    }
    if (url.pathname === '/rest/v1/staff_designations') {
      if (url.searchParams.has('id')) {
        return Response.json([{
          id: designationId,
          department_id: departmentId,
          hierarchy_level: 3,
          account_role: 'junior_section_officer',
          is_active: true,
        }])
      }
      return Response.json([{ hierarchy_level: 1 }, { hierarchy_level: 3 }])
    }
    throw new Error(`Unexpected mocked Supabase path: ${url.pathname}`)
  }
  try {
    await assert.rejects(
      () => updateStaffAccount(config, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', staffUserId, {
        account_type: 'departmental',
        mobile_e164: '9876543210',
        department_id: departmentId,
        designation_id: designationId,
        hierarchy_level: 3,
        full_name_en: 'Example Staff',
        reports_to_user_id: managerId,
        ward_ids: [],
        permissions: [],
      }),
      /would create a cycle/i,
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

test('new migration derives departmental roles from rank and supports organization-level reporting', async () => {
  const sql = await readFile(new URL('../../database/migrations/20261227_013_staff_designation_and_nagarsevak_reporting.sql', import.meta.url), 'utf8')
  assert.match(sql, /alter column department_id drop not null/i)
  assert.match(sql, /dense_rank\(\) over \(order by levels\.hierarchy_level\)/i)
  assert.match(sql, /when 1 then 'department_head'[\s\S]*when 2 then 'supervising_officer'[\s\S]*when 3 then 'junior_section_officer'/i)
  assert.match(sql, /Nagarsevak must report directly to the Main System Administrator/i)
  assert.match(sql, /Only the department''s highest-ranking designation may report directly to Nagarsevak/i)
  assert.match(sql, /Reporting relationship would create a cycle/i)
  assert.match(sql, /p_permissions := '\[\]'::jsonb/i)
  assert.match(sql, /grant execute on function public\.manage_staff_directory_hierarchical[\s\S]*to service_role/i)
  assert.doesNotMatch(sql, /drop table/i)
  assert.doesNotMatch(sql, /disable row level security/i)
})

test('staff-wise hierarchy migration stores profile ranks and makes designation ranks optional', async () => {
  const sql = await readFile(new URL('../../database/migrations/20261227_014_staff_profile_hierarchy.sql', import.meta.url), 'utf8')
  assert.match(sql, /staff_profiles\s+add column if not exists hierarchy_level integer/i)
  assert.match(sql, /hierarchy_level is null or hierarchy_level > 0/i)
  assert.match(sql, /set hierarchy_level = 1[\s\S]*role = 'nagarsevak'/i)
  assert.match(sql, /p_hierarchy_level is not null and p_hierarchy_level < 1/i)
  assert.match(sql, /v_hierarchy_level < 2/i)
  assert.match(sql, /v_manager_hierarchy_level >= v_hierarchy_level/i)
  assert.match(sql, /new departmental staff must report to an eligible senior officer/i)
  assert.match(sql, /'supervisor',\s*'staff'/i)
  assert.match(sql, /department_id is distinct from v_department_id/i)
  assert.match(sql, /with recursive manager_chain/i)
  assert.match(sql, /Nagarsevak must report directly to the Main System Administrator/i)
  assert.match(sql, /grant execute on function public\.manage_staff_directory_hierarchical[\s\S]*to service_role/i)
  assert.doesNotMatch(sql, /drop table/i)
  assert.doesNotMatch(sql, /disable row level security/i)
})
