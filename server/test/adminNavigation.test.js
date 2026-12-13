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
