import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'

const appPath = new URL('../../client/src/App.jsx', import.meta.url)

test('administrator routes use real paths and authorization wrapper', async () => {
  const source = await readFile(appPath, 'utf8')
  for (const route of [
    '/admin-dashboard',
    '/admin-dashboard/complaints',
    '/admin-dashboard/staff',
    '/admin-dashboard/departments',
    '/admin-dashboard/wards',
    '/admin-dashboard/reports',
    '/admin-dashboard/users',
    '/admin-dashboard/audit-logs',
    '/admin-dashboard/settings',
  ]) {
    assert.match(source, new RegExp(route.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
  }
  assert.match(source, /RequireMainAdministrator/)
  assert.match(source, /<NavLink to="\/admin-dashboard" end>/)
  assert.match(source, /path="\/admin-dashboard\/\*"/)
})
