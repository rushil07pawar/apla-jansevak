import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import {
  getAdminComplaintCatalog,
  listComplaintConfiguration,
  manageComplaintCatalog,
  submitComplaint,
} from '../src/lib/complaintManagement.js'

const categoryId = 'c0ffee00-0000-4000-8000-000000000001'
const otherCategoryId = 'c0ffee00-0000-4000-8000-000000000002'
const subcategoryId = 'c0ffee00-0000-4000-8000-000000000003'
const departmentId = 'c0ffee00-0000-4000-8000-000000000004'
const citizenId = 'c0ffee00-0000-4000-8000-000000000005'
const wardId = 'c0ffee00-0000-4000-8000-000000000006'
const complaintId = 'c0ffee00-0000-4000-8000-000000000007'

async function withSupabaseMock(mock, action) {
  const keys = ['SUPABASE_URL', 'SUPABASE_PUBLISHABLE_KEY', 'SUPABASE_SECRET_KEY', 'NODE_ENV']
  const previousEnv = Object.fromEntries(keys.map(key => [key, process.env[key]]))
  const previousFetch = globalThis.fetch
  process.env.SUPABASE_URL = 'https://development-project.supabase.co'
  process.env.SUPABASE_PUBLISHABLE_KEY = 'test-publishable-key'
  process.env.SUPABASE_SECRET_KEY = 'test-server-secret'
  process.env.NODE_ENV = 'test'
  globalThis.fetch = mock
  try {
    await action()
  } finally {
    globalThis.fetch = previousFetch
    for (const [key, value] of Object.entries(previousEnv)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
}

test('citizen configuration returns department ownership and only child subcategories', async () => {
  await withSupabaseMock(async input => {
    const url = new URL(input)
    if (url.pathname === '/rest/v1/complaint_categories') {
      assert.match(url.searchParams.get('select'), /department:departments/)
      return Response.json([{
        id: categoryId,
        department_id: departmentId,
        name: 'Road damage',
        department: { id: departmentId, name: 'Construction Department' },
      }])
    }
    if (url.pathname === '/rest/v1/complaint_subcategories') {
      assert.equal(url.searchParams.get('category_id'), `in.(${categoryId})`)
      return Response.json([{ id: subcategoryId, category_id: categoryId, name: 'Potholes' }])
    }
    if (url.pathname === '/rest/v1/wards') return Response.json([])
    throw new Error(`Unexpected mocked Supabase path: ${url.pathname}`)
  }, async () => {
    const catalog = await listComplaintConfiguration({
      url: 'https://development-project.supabase.co',
      secretKey: 'test-server-secret',
    })
    assert.equal(catalog.categories[0].department.name, 'Construction Department')
    assert.deepEqual(catalog.subcategories.map(row => row.category_id), [categoryId])
  })
})

test('administrator catalog API exposes departments with categories and subcategories', async () => {
  await withSupabaseMock(async input => {
    const url = new URL(input)
    if (url.pathname === '/rest/v1/departments') return Response.json([{ id: departmentId, name: 'Construction Department' }])
    if (url.pathname === '/rest/v1/complaint_categories') return Response.json([{ id: categoryId, department_id: departmentId }])
    if (url.pathname === '/rest/v1/complaint_subcategories') return Response.json([{ id: subcategoryId, category_id: categoryId }])
    throw new Error(`Unexpected mocked Supabase path: ${url.pathname}`)
  }, async () => {
    const result = await getAdminComplaintCatalog({
      url: 'https://development-project.supabase.co',
      secretKey: 'test-server-secret',
    })
    assert.deepEqual(Object.keys(result), ['departments', 'categories', 'subcategories'])
    assert.equal(result.categories[0].department_id, departmentId)
    assert.equal(result.subcategories[0].category_id, categoryId)
  })
})

test('complaint submission ignores a browser department and uses database-validated category IDs', async () => {
  let rpcBody
  await withSupabaseMock(async (input, options = {}) => {
    const url = new URL(input)
    if (url.pathname === '/auth/v1/user') return Response.json({ id: citizenId })
    if (url.pathname === '/rest/v1/profiles') return Response.json([{ id: citizenId }])
    if (url.pathname === '/rest/v1/complaint_categories') {
      assert.equal(url.searchParams.get('id'), `eq.${categoryId}`)
      return Response.json([{ id: categoryId, department_id: departmentId }])
    }
    if (url.pathname === '/rest/v1/complaint_subcategories') {
      assert.equal(url.searchParams.get('id'), `eq.${subcategoryId}`)
      return Response.json([{ id: subcategoryId, category_id: categoryId }])
    }
    if (url.pathname === '/rest/v1/rpc/submit_citizen_complaint') {
      rpcBody = JSON.parse(options.body)
      return Response.json({ id: complaintId, department_id: departmentId })
    }
    if (url.pathname.startsWith('/storage/v1/object/complaint-photos/')) return new Response(null, { status: 200 })
    if (url.pathname === '/rest/v1/complaint_attachments') return Response.json([])
    throw new Error(`Unexpected mocked Supabase path: ${url.pathname}`)
  }, async () => {
    const result = await submitComplaint({
      get: () => 'Bearer test-citizen-token',
      body: {
        category_id: categoryId,
        subcategory_id: subcategoryId,
        department_id: otherCategoryId,
        title: 'Road damage near school',
        description: 'A deep pothole is creating a dangerous road condition.',
        ward_id: wardId,
        latitude: 19.1,
        longitude: 73.1,
        location_verified: 'true',
        location_source: 'manual_pin',
      },
    }, [{
      buffer: Buffer.from([0xff, 0xd8, 0xff, 0xd9]),
      mimetype: 'image/jpeg',
      size: 4,
    }])
    assert.equal(result.department_id, departmentId)
    assert.equal(rpcBody.p_category_id, categoryId)
    assert.equal(rpcBody.p_subcategory_id, subcategoryId)
    assert.equal('department_id' in rpcBody, false)
  })
})

test('complaint submission rejects a subcategory from another category before routing', async () => {
  let submitted = false
  await withSupabaseMock(async input => {
    const url = new URL(input)
    if (url.pathname === '/auth/v1/user') return Response.json({ id: citizenId })
    if (url.pathname === '/rest/v1/profiles') return Response.json([{ id: citizenId }])
    if (url.pathname === '/rest/v1/complaint_categories') return Response.json([{ id: categoryId, department_id: departmentId }])
    if (url.pathname === '/rest/v1/complaint_subcategories') return Response.json([{ id: subcategoryId, category_id: otherCategoryId }])
    if (url.pathname === '/rest/v1/rpc/submit_citizen_complaint') submitted = true
    throw new Error(`Unexpected mocked Supabase path: ${url.pathname}`)
  }, async () => {
    await assert.rejects(submitComplaint({
      get: () => 'Bearer test-citizen-token',
      body: {
        category_id: categoryId,
        subcategory_id: subcategoryId,
        title: 'Road damage near school',
        description: 'A deep pothole is creating a dangerous road condition.',
        ward_id: wardId,
      },
    }, [{ buffer: Buffer.from([1]), mimetype: 'image/jpeg', size: 1 }]), {
      status: 400,
      message: 'Select an active subcategory belonging to the selected category.',
    })
    assert.equal(submitted, false)
  })
})

test('complaint catalog writes require valid input and send the administrator actor to the RPC', async () => {
  const actorId = citizenId
  await assert.rejects(manageComplaintCatalog({}, actorId, {
    entity: 'category',
    action: 'create',
    department_id: 'not-a-uuid',
    name: 'Road damage',
  }), { status: 400 })

  await withSupabaseMock(async (input, options = {}) => {
    const url = new URL(input)
    assert.equal(url.pathname, '/rest/v1/rpc/manage_complaint_catalog')
    const body = JSON.parse(options.body)
    assert.equal(body.p_actor, actorId)
    assert.equal(body.p_action, 'create')
    assert.equal(body.p_department_id, departmentId)
    return Response.json({ id: categoryId, department_id: departmentId })
  }, async () => {
    const result = await manageComplaintCatalog({
      url: 'https://development-project.supabase.co',
      secretKey: 'test-server-secret',
    }, actorId, {
      entity: 'category',
      action: 'create',
      department_id: departmentId,
      name: 'Road damage',
    })
    assert.equal(result.id, categoryId)
  })
})

test('department category migration preserves legacy data and derives assignment server-side', async () => {
  const sql = await readFile(new URL('../../database/migrations/20261227_016_department_complaint_categories.sql', import.meta.url), 'utf8')
  const submissionFunction = sql.slice(sql.indexOf('create or replace function public.submit_citizen_complaint'))
  assert.match(sql, /add column if not exists department_id uuid/)
  assert.match(sql, /add column if not exists category_id uuid/)
  assert.match(sql, /add column if not exists subcategory_id uuid/)
  assert.match(sql, /where category\.id = p_category_id and category\.is_active/)
  assert.match(sql, /category\.department_id/)
  assert.match(sql, /references public\.complaint_subcategories\(id, category_id\)/)
  assert.match(sql, /complaints_category_subcategory_pair_check/)
  assert.match(sql, /grant execute on function public\.manage_complaint_catalog/)
  assert.match(sql, /staff\.is_main_system_admin/)
  assert.match(sql, /'Road damage'/)
  assert.match(sql, /'Potholes'/)
  assert.match(sql, /join public\.departments department on department\.code/)
  assert.match(sql, /'complaint_catalog\.'/)
  assert.doesNotMatch(sql, /insert into public\.departments/i)
  assert.doesNotMatch(sql, /drop table|delete from public\.complaints/i)
  assert.doesNotMatch(submissionFunction, /p_department_id/)
})
