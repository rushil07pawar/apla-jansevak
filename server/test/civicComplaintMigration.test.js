import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'

const migrationPath = new URL('../../database/migrations/20261204_010_civic_complaint_workflow.sql', import.meta.url)

async function migrationSource() {
  return readFile(migrationPath, 'utf8')
}

test('civic complaint migration is additive and preserves existing lifecycle data', async () => {
  const sql = await migrationSource()
  assert.match(sql, /add column if not exists reference_number text/)
  assert.match(sql, /add column if not exists sla_due_at timestamptz/)
  assert.match(sql, /create table if not exists public\.complaint_attachments/)
  assert.match(sql, /create table if not exists public\.complaint_routing_rules/)
  assert.match(sql, /create table if not exists public\.complaint_escalations/)
  assert.match(sql, /create table if not exists public\.complaint_notifications/)
  assert.doesNotMatch(sql, /drop table/i)
  assert.doesNotMatch(sql, /delete from public\.complaints/i)
})

test('civic complaint migration defines exact workflow and seven-day SLA', async () => {
  const sql = await migrationSource()
  for (const status of ['submitted', 'assigned', 'accepted', 'in_progress', 'resolved', 'closed']) {
    assert.match(sql, new RegExp(status))
  }
  assert.match(sql, /interval '7 days'/)
  assert.match(sql, /pg_try_advisory_xact_lock/)
  assert.match(sql, /unique \(complaint_id, escalation_type, stage\)/)
})

test('civic complaint migration adds privacy and transition protections', async () => {
  const sql = await migrationSource()
  assert.match(sql, /recipient_user_id = auth\.uid\(\)/)
  assert.match(sql, /function public\.transition_complaint_status/)
  assert.match(sql, /Invalid complaint status transition/)
  assert.match(sql, /Only authorized supervisor or administrator can close complaints/)
  assert.match(sql, /revoke all on function public\.transition_complaint_status/)
})
