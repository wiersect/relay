import assert from 'node:assert/strict'
import { createCipheriv, randomBytes } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test, type TestContext } from 'node:test'
import {
  appVersion,
  backupCount,
  checkIntegrity,
  configVersion,
  schemaVersion,
  setSetting,
  setting,
  snapshot,
  version,
} from '../engine/database.ts'
import { Store } from '../engine/storage.ts'

function directory(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'relay-migrate-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  return root
}
function inspect(root: string, read: (db: DatabaseSync) => void) {
  const db = new DatabaseSync(join(root, 'relay.sqlite'), { readOnly: true })
  try {
    checkIntegrity(db)
    read(db)
  } finally {
    db.close()
  }
}
function hasTable(db: DatabaseSync, name: string) {
  return !!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(name)
}

// Create the original unversioned schema directly, without invoking the new
// Store or migration helpers. The vault follows the original on-disk format.
function legacy(t: TestContext, modify?: (db: DatabaseSync) => void) {
  const root = directory(t)
  const key = randomBytes(32)
  const keyPath = join(root, 'key')
  const configPath = join(root, 'owner-settings.json')
  const config = '{\r\n  "maxCost": 5, "commands": {}\r\n}\r\n'
  writeFileSync(configPath, config)
  writeFileSync(keyPath, key)
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  cipher.setAAD(Buffer.from('A'))
  const token = 'local-v0-fixture-token'
  const ciphertext = Buffer.concat([cipher.update(token), cipher.final()])
  const vault = Buffer.concat([iv, cipher.getAuthTag(), ciphertext])
  const state = {
    agents: [
      {
        id: 'A',
        provider: 'mock',
        model: 'demo',
        role: 'Coordinator',
        name: 'Atlas',
        hasKey: true,
        baseUrl: '',
        inputRate: 0,
        outputRate: 0,
      },
    ],
    usage: { A: { input: 3, output: 2, cost: 0 } },
    logs: [],
    tasks: [],
    messages: [],
    approvals: [],
    jobs: {},
    chat: [{ id: 'message', from: 'user', text: 'Saved project', at: 123 }],
    paused: true,
    limits: { maxSteps: 20, maxCost: 2 },
    revision: 11,
    serial: 1,
    project: { 'index.html': '<h1>Saved</h1>' },
    previous: { 'index.html': '<h1>Before</h1>' },
  }
  const db = new DatabaseSync(join(root, 'relay.sqlite'))
  try {
    db.exec(`
      PRAGMA journal_mode=WAL;
      CREATE TABLE snapshot(id INTEGER PRIMARY KEY,data TEXT NOT NULL);
      CREATE TABLE vault(id TEXT PRIMARY KEY,data BLOB NOT NULL);
      CREATE TABLE attachments(id TEXT PRIMARY KEY,data BLOB NOT NULL);
    `)
    db.prepare('INSERT INTO snapshot VALUES(1,?)').run(JSON.stringify(state))
    db.prepare("INSERT INTO vault VALUES('A',?)").run(vault)
    db.prepare("INSERT INTO attachments VALUES('file',?)").run(Buffer.from('saved bytes'))
    modify?.(db)
  } finally {
    db.close()
  }
  const open = () => new Store(root, JSON.parse(config), ['mock'], configPath)
  return { root, open, key, keyPath, config, configPath, token, state, vault }
}

test('a v0 workspace upgrades once and retains an independently readable old database, key and exact config', (t) => {
  const f = legacy(t)
  const store = f.open()
  try {
    assert.equal(version(store.db), schemaVersion)
    assert.equal(setting(store.db, 'version'), appVersion)
    assert.deepEqual(store.state, f.state)
    assert.equal(store.key('A'), f.token)
    assert.equal(store.fileBytes('file')?.toString(), 'saved bytes')
    assert.equal(backupCount(f.root), 1)
    store.state.project['index.html'] = 'after migration'
    store.save()
  } finally {
    store.db.close()
  }
  const restart = f.open()
  try {
    assert.equal(backupCount(f.root), 1)
    assert.equal(restart.key('A'), f.token)
    assert.equal(restart.state.project['index.html'], 'after migration')
  } finally {
    restart.db.close()
  }

  const root = join(f.root, 'backups')
  const before = join(root, readdirSync(root)[0])
  assert.equal(readFileSync(f.configPath, 'utf8'), f.config)
  assert.equal(readFileSync(join(before, 'relay.config.json'), 'utf8'), f.config)
  assert.deepEqual(readFileSync(join(before, 'key')), f.key)
  const manifest = JSON.parse(readFileSync(join(before, 'manifest.json'), 'utf8'))
  assert.equal(manifest.reason, 'upgrade')
  assert.equal(manifest.schema, 0)
  inspect(before, (db) => {
    assert.equal(version(db), 0)
    assert.equal(hasTable(db, 'relay_settings'), false)
    assert.equal(db.prepare('SELECT data FROM snapshot WHERE id=1').get()?.data, JSON.stringify(f.state))
    assert.deepEqual(
      Buffer.from(db.prepare("SELECT data FROM vault WHERE id='A'").get()!.data as Uint8Array),
      f.vault,
    )
  })
})

test('manual snapshots include committed WAL changes and release upgrades preserve the old version marker', (t) => {
  const root = directory(t)
  const store = new Store(root, { configVersion: 0 }, ['mock'])
  try {
    assert.equal(backupCount(root), 0)
    store.state.project = { 'notes.txt': 'checkpoint' }
    store.save()
    const path = snapshot(store.db, root, 'manual')
    inspect(path, (db) => {
      assert.equal(version(db), schemaVersion)
      const saved = JSON.parse(String(db.prepare('SELECT data FROM snapshot WHERE id=1').get()?.data))
      assert.deepEqual(saved.project, store.state.project)
    })
    setSetting(store.db, 'version', '0.0.9')
  } finally {
    store.db.close()
  }
  const next = new Store(root, { configVersion }, ['mock'])
  try {
    assert.equal(setting(next.db, 'version'), appVersion)
    assert.equal(backupCount(root), 2)
    const backups = join(root, 'backups')
    const previous = readdirSync(backups).find((path) => path.includes('-upgrade-'))
    assert.ok(previous)
    inspect(join(backups, previous), (db) => assert.equal(setting(db, 'version'), '0.0.9'))
  } finally {
    next.db.close()
  }
})

test('unsupported database, app and configuration versions are rejected without downgrading', (t) => {
  const f = legacy(t, (db) => db.exec('PRAGMA user_version=' + (schemaVersion + 1)))
  assert.throws(f.open, /Unsupported database version/)
  assert.equal(backupCount(f.root), 0)
  inspect(f.root, (db) => assert.equal(version(db), schemaVersion + 1))

  const root = directory(t)
  const store = new Store(root, {}, ['mock'])
  try {
    setSetting(store.db, 'version', '9999.0.0')
  } finally {
    store.db.close()
  }
  assert.throws(() => new Store(root, {}, ['mock']), /newer version/)
  assert.throws(
    () => new Store(root, { configVersion: configVersion + 1 }, ['mock']),
    /Unsupported configuration version/,
  )
  assert.equal(backupCount(root), 0)
  inspect(root, (db) => assert.equal(setting(db, 'version'), '9999.0.0'))
})

test('a damaged checkpoint or unrelated database is never seeded over', (t) => {
  for (const sql of [
    "UPDATE snapshot SET data='{}'",
    "UPDATE snapshot SET data='not JSON'",
    'DELETE FROM snapshot',
    'DROP TABLE snapshot',
  ]) {
    const f = legacy(t, (db) => db.exec(sql))
    const path = join(f.root, 'relay.sqlite')
    const before = readFileSync(path)
    assert.throws(f.open)
    assert.equal(backupCount(f.root), 0)
    assert.deepEqual(readFileSync(path), before)
  }
})

test('a failed migration rolls back all schema changes and leaves the pre-upgrade copy intact', (t) => {
  const f = legacy(t, (db) => db.exec('CREATE TABLE requests(id INTEGER PRIMARY KEY)'))
  assert.throws(f.open, /no such column: at/)
  assert.equal(backupCount(f.root), 1)
  const root = join(f.root, 'backups')
  for (const path of [f.root, join(root, readdirSync(root)[0])]) {
    inspect(path, (db) => {
      assert.equal(version(db), 0)
      assert.equal(hasTable(db, 'requests'), true)
      assert.equal(hasTable(db, 'extensions'), false)
      assert.equal(hasTable(db, 'relay_settings'), false)
      assert.equal(db.prepare('SELECT data FROM snapshot WHERE id=1').get()?.data, JSON.stringify(f.state))
    })
  }
})

test('failure to save a safety copy blocks migration without clobbering the conflicting file', (t) => {
  const f = legacy(t)
  const path = join(f.root, 'backups')
  writeFileSync(path, 'existing file')
  assert.throws(f.open, /local snapshot/)
  assert.equal(readFileSync(path, 'utf8'), 'existing file')
  inspect(f.root, (db) => assert.equal(version(db), 0))
})

test('missing, truncated and mismatched keys are never regenerated or accepted for existing vaults', (t) => {
  const f = legacy(t)
  rmSync(f.keyPath)
  assert.throws(f.open, /Missing workspace key/)
  assert.equal(existsSync(f.keyPath), false)
  for (const other of [randomBytes(11), randomBytes(32)]) {
    writeFileSync(f.keyPath, other)
    assert.throws(f.open)
    assert.deepEqual(readFileSync(f.keyPath), other)
    assert.equal(backupCount(f.root), 0)
    inspect(f.root, (db) => assert.equal(version(db), 0))
  }
  writeFileSync(f.keyPath, f.key)
  const store = f.open()
  try {
    assert.equal(store.key('A'), f.token)
  } finally {
    store.db.close()
  }
})

test('existing workspaces never silently reset after loss of their database or a key change', (t) => {
  const dir = directory(t)
  const store = new Store(dir, {}, ['mock'])
  const key = join(dir, 'key')
  writeFileSync(key, randomBytes(32))
  try {
    assert.throws(() => store.backup('manual'), /snapshot/)
  } finally {
    store.db.close()
  }
  const file = join(dir, 'relay.sqlite')
  rmSync(file)
  assert.throws(() => new Store(dir, {}, ['mock']), /Missing or empty/)
  assert.equal(existsSync(file), false)
  writeFileSync(file, '')
  assert.throws(() => new Store(dir, {}, ['mock']), /Missing or empty/)
  const empty = new DatabaseSync(file)
  empty.exec('VACUUM')
  empty.close()
  assert.throws(() => new Store(dir, {}, ['mock']), /Missing database tables/)
})

test('partially matching legacy tables never commit an unusable schema version', (t) => {
  // CREATE INDEX succeeds against these two columns. The request ledger still
  // cannot read or write the remaining fields after CREATE TABLE IF NOT EXISTS.
  const f = legacy(t, (db) => db.exec('CREATE TABLE requests(id INTEGER PRIMARY KEY, at INTEGER)'))
  const open = () => f.open().db.close()
  assert.throws(open, /no such column/)
  inspect(f.root, (db) => {
    assert.equal(version(db), 0)
    assert.equal(hasTable(db, 'relay_settings'), false)
    assert.equal(db.prepare('SELECT data FROM snapshot WHERE id=1').get()?.data, JSON.stringify(f.state))
  })
  assert.equal(backupCount(f.root), 1)
})
