import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'

const appPath = new URL('../../client/src/App.jsx', import.meta.url)

test('administrator management navigation includes all named targets and tabs', async () => {
  const source = await readFile(appPath, 'utf8')
  for (const target of [
    'admin-overview',
    'all-complaints',
    'department-management',
    'ward-management',
    'user-management',
    'audit-logs',
    'system-settings',
  ]) {
    assert.match(source, new RegExp(target))
  }
  assert.match(source, /navigateManagement\('\/admin-dashboard\/staff#staff-management'\)/)
  assert.match(source, /navigateManagement\('\/admin-dashboard\/settings#system-settings'\)/)
  assert.match(source, /navigateManagement\('\/admin-dashboard\/audit-logs#audit-logs'\)/)
  assert.match(source, /setTab\(nextTab\)/)
})

test('administrator pages share a protected nested layout and render child failures safely', async () => {
  const source = await readFile(appPath, 'utf8')
  assert.match(source, /<Route path="\/admin-dashboard" element=\{<RequireMainAdministrator><AdminRouteLayout \/><\/RequireMainAdministrator>\}>/)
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
  assert.match(source, /<AdminPageErrorBoundary key=\{pathname\} route=\{pathname\}>\s*<Outlet \/>\s*<\/AdminPageErrorBoundary>/)
  assert.match(source, /Administrator subpage render failed\./)
  assert.match(source, /componentDidCatch\(error, info\)/)
  assert.match(source, /stack: redact\(error\.stack\)/)
  assert.match(source, /componentStack: redact\(componentStack\)/)
  assert.match(source, /failedComponent/)
  assert.match(source, /route: this\.props\.route/)
  assert.match(source, /setState\(\{ hasError: false, diagnostic: null \}\)/)
  assert.match(source, /<AdminPageErrorBoundary key=\{pathname\} route=\{pathname\}>/)
  assert.match(source, /error\.status === 401 \|\| error\.status === 403/)
  assert.match(source, /state\.status === 'error'.*Retry/s)
})

test('loaded staff directory always includes reporting officers and validates API list responses', async () => {
  const source = await readFile(appPath, 'utf8')
  assert.match(source, /return \{ status: 'loaded', \.\.\.directory, reportingOfficers: \[\] \}/)
  assert.match(source, /const invalidList = Object\.entries\(directory\)\.find\(\(\[, rows\]\) => !Array\.isArray\(rows\)\)/)
  assert.match(source, /setState\(current => \(\{ \.\.\.directory, reportingOfficers: current\.reportingOfficers \}\)\)/)
  assert.match(source, /if \(!Array\.isArray\(reportingOfficers\)\)/)
})
