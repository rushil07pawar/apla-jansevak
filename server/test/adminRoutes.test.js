import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'

const appPath = new URL('../../client/src/App.jsx', import.meta.url)

test('administrator routes use real paths and the administrator authorization wrapper', async () => {
  const source = await readFile(appPath, 'utf8')
  const routes = [
    '/admin-dashboard',
    '/admin-dashboard/complaints',
    '/admin-dashboard/staff',
    '/admin-dashboard/departments',
    '/admin-dashboard/wards',
    '/admin-dashboard/reports',
    '/admin-dashboard/users',
    '/admin-dashboard/audit-logs',
    '/admin-dashboard/settings',
  ]
  for (const route of routes) {
    const escapedRoute = route.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    assert.match(source, new RegExp(`<Route path="${escapedRoute}" element=\\{<RequireMainAdministrator>`))
  }
  assert.match(source, /<Route path="\/staff\/management" element=\{<RequireMainAdministrator>/)
  assert.match(source, /<NavLink to="\/admin-dashboard" end>/)
  assert.match(source, /path="\/admin-dashboard\/\*"/)
})
