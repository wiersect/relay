import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, existsSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { Store } from '../engine/storage.ts'
import { Authentication } from '../server/auth.ts'

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'relay-recovery-'))
  const config = join(dir, 'settings.json')
  writeFileSync(config, '{"configVersion":1}')
  const source = new Store(dir, {}, ['mock'], config)
  const target = join(dir, 'copy')
  const recover = (path: string) =>
    spawnSync(process.execPath, ['server/recover.ts', path, target], { encoding: 'utf8' })
  t.after(() => {
    source.db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  return { source, target, recover }
}

test('recovery checks that the copied key can open the stored vault before reporting success', (t) => {
  const { source, target, recover } = fixture(t)
  source.setKey('A', 'source-only-fixture')
  const backup = source.backup('manual')
  writeFileSync(join(backup, 'key'), randomBytes(32))
  const failed = recover(backup)
  assert.notEqual(failed.status, 0)
  assert.equal(existsSync(target), false)
  assert.equal(source.key('A'), 'source-only-fixture')
  const good = recover(source.backup('manual'))
  assert.equal(good.status, 0, good.stderr)
  const restored = new Store(target, {}, ['mock'])
  try {
    assert.equal(restored.key('A'), 'source-only-fixture')
  } finally {
    restored.db.close()
  }
})

test('recovery checks the saved second factor even if no provider keys exist', (t) => {
  const { source, target, recover } = fixture(t)
  new Authentication(source)
  const factor = source.seal('auth:totp', 'test-only-factor').toString('base64')
  source.db
    .prepare('UPDATE auth_account SET data=?')
    .run(JSON.stringify({ factor, last: -1, recovery: [] }))
  const backup = source.backup('manual')
  writeFileSync(join(backup, 'key'), randomBytes(32))
  assert.notEqual(recover(backup).status, 0)
  assert.equal(existsSync(target), false)
})

test('recovery refuses an incomplete snapshot when its recorded configuration is missing', (t) => {
  const { source, target, recover } = fixture(t)
  const backup = source.backup('manual')
  rmSync(join(backup, 'relay.config.json'))
  assert.notEqual(recover(backup).status, 0)
  assert.equal(existsSync(target), false)
})

test('recovery rejects a structurally intact current database missing a required table', (t) => {
  const { source, target, recover } = fixture(t)
  const backup = source.backup('manual')
  const db = new DatabaseSync(join(backup, 'relay.sqlite'))
  try {
    db.exec('DROP TABLE attachments')
  } finally {
    db.close()
  }
  assert.notEqual(recover(backup).status, 0)
  assert.equal(existsSync(target), false)
})
