import assert from 'node:assert/strict'
import { once } from 'node:events'
import { spawnSync } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdtempSync, rmSync, existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { test, type TestContext } from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import { Store } from '../engine/storage.ts'
import { setSetting, setting, backupCount } from '../engine/database.ts'

async function occupied(t: TestContext) {
  const used = createServer()
  used.listen(0, '127.0.0.1')
  await once(used, 'listening')
  const address = used.address()
  assert.ok(address && typeof address === 'object')
  const dir = mkdtempSync(join(tmpdir(), 'relay-startup-'))
  t.after(() => {
    used.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const env = {
    ...process.env,
    RELAY_CONFIG: join(dir, 'relay.config.json'),
    RELAY_DATA: dir,
    PORT: String(address.port),
  }
  function start() {
    const proc = spawnSync(process.execPath, ['server/main.ts'], { env, encoding: 'utf8', timeout: 10000 })
    assert.notEqual(proc.status, 0)
    assert.match(proc.stderr, /EADDRINUSE/)
  }
  return { start, dir, env }
}

test('an occupied port leaves an existing installation on its previous database version', async (t) => {
  const { start, dir } = await occupied(t)
  const store = new Store(dir, {}, ['mock'])
  setSetting(store.db, 'version', '1.0.0')
  store.db.close()
  start()
  const db = new DatabaseSync(join(dir, 'relay.sqlite'), { readOnly: true })
  try {
    assert.equal(setting(db, 'version'), '1.0.0')
    assert.equal(backupCount(dir), 0)
  } finally {
    db.close()
  }
})

test('an occupied port never creates a new workspace, while preflight needs no listener', async (t) => {
  const { start, dir, env } = await occupied(t)
  start()
  assert.equal(existsSync(join(dir, 'key')), false)
  assert.equal(existsSync(join(dir, 'relay.sqlite')), false)
  writeFileSync(env.RELAY_CONFIG, '{}')
  const trial = spawnSync(process.execPath, ['server/main.ts', '--preflight'], {
    env,
    encoding: 'utf8',
    timeout: 10000,
  })
  assert.equal(trial.status, 0, trial.stderr)
  assert.equal(existsSync(join(dir, 'relay.sqlite')), true)
})
