import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { listEligibleReportingOfficers, validateStaffPassword } from '../src/lib/staffManagement.js'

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

test('reporting-officer query is scoped to department and eligible roles', async () => {
  const originalFetch = globalThis.fetch
  const departmentId = '22222222-2222-4222-8222-222222222222'
  globalThis.fetch = async input => {
    const url = new URL(input)
    assert.equal(url.pathname, '/rest/v1/staff_profiles')
    assert.equal(url.searchParams.get('department_id'), `eq.${departmentId}`)
    assert.equal(url.searchParams.get('role'), 'in.(department_head,supervising_officer,supervisor)')
    assert.equal(url.searchParams.get('active'), 'eq.true')
    assert.equal(url.searchParams.get('approved'), 'eq.true')
    return Response.json([{
      user_id: '11111111-1111-4111-8111-111111111111',
      department_id: departmentId,
      role: 'supervising_officer',
      full_name_en: 'Example Officer',
      designation_en: 'Supervising Officer',
    }])
  }
  try {
    const rows = await listEligibleReportingOfficers(config, departmentId)
    assert.equal(rows.length, 1)
    assert.equal(rows[0].department_id, departmentId)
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
