import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'

const appPath = new URL('../../client/src/App.jsx', import.meta.url)

test('administrator routes use one protected parent and nested child paths', async () => {
  const source = await readFile(appPath, 'utf8')
  assert.match(source, /<Route path="\/admin-dashboard" element=\{<RequireMainAdministrator><AdminRouteLayout \/><\/RequireMainAdministrator>\}>/)
  assert.match(source, /<Route index element=\{<StaffDashboard administratorOnly section="overview" \/>} \/>/)
  for (const route of [
    'complaints',
    'staff',
    'departments',
    'wards',
    'reports',
    'users',
    'audit-logs',
    'settings',
  ]) {
    assert.match(source, new RegExp(`<Route path="${route}" element=`))
  }
  assert.match(source, /<Outlet \/>/)
  assert.match(source, /<Route path="\/staff\/management" element=\{<RequireMainAdministrator>/)
  assert.match(source, /<NavLink to="\/admin-dashboard" end>/)
  assert.match(source, /<Route path="\*" element=\{<NotFound \/>} \/>/)
})
