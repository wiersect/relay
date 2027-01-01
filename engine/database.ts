import { DatabaseSync } from 'node:sqlite'
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
  existsSync,
  chmodSync,
} from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { chatTitle } from './chats.ts'
import { validateFiles } from './workspace.ts'
import type { State } from './storage.ts'
import type { Entry } from './analytics.ts'
import { appVersion } from './version.ts'

export { appVersion }
export const configVersion = 1
export const schemaVersion = 1
export const snapshotError = 'Could not create a local snapshot.'

export function checkIntegrity(db: DatabaseSync) {
  const rows = db.prepare('PRAGMA integrity_check(1)').all()
  if (rows.length !== 1 || rows[0].integrity_check !== 'ok') throw Error('SQLite integrity check failed')
}
export function version(db: DatabaseSync) {
  return Number(db.prepare('PRAGMA user_version').get()!.user_version)
}
export function setting(db: DatabaseSync, name: string) {
  return String(db.prepare('SELECT value FROM relay_settings WHERE name=?').get(name)?.value ?? '')
}
export function setSetting(db: DatabaseSync, name: string, value: string) {
  db.prepare('INSERT OR REPLACE INTO relay_settings(name,value) VALUES(?,?)').run(name, value)
}
export function backupCount(dir: string) {
  const root = join(dir, 'backups')
  return existsSync(root)
    ? readdirSync(root, { withFileTypes: true }).filter(
        (d) => d.isDirectory() && !d.name.startsWith('.') && existsSync(join(root, d.name, 'manifest.json')),
      ).length
    : 0
}
// The vault key and host configuration must stay on this machine. Never serve
// local recovery directories, SQLite pages or their manifests over HTTP.
export function snapshot(
  db: DatabaseSync,
  dir: string,
  reason: 'upgrade' | 'manual' | 'import' | 'update',
  configPath?: string,
) {
  let temp: string | undefined
  try {
    const root = join(dir, 'backups')
    mkdirSync(root, { recursive: true, mode: 0o700 })
    temp = mkdtempSync(join(root, '.partial-'))
    const file = join(temp, 'relay.sqlite')
    db.prepare('VACUUM INTO ?').run(file)
    chmodSync(file, 0o600)
    const copy = new DatabaseSync(file, { readOnly: true })
    const schema = version(db)
    try {
      checkIntegrity(copy)
      if (schema === schemaVersion) checkWorkspaceSchema(copy)
      if (version(copy) !== schema || !copy.prepare('SELECT id FROM snapshot WHERE id=1').get())
        throw Error(snapshotError)
    } finally {
      copy.close()
    }
    const write = (name: string, content: string | Buffer) =>
      writeFileSync(join(temp!, name), content, { mode: 0o600, flag: 'wx', flush: true })
    const key = readFileSync(join(dir, 'key'))
    if (key.length !== 32) throw Error(snapshotError)
    write('key', key)
    const hasConfig = !!configPath && existsSync(configPath)
    if (hasConfig) write('relay.config.json', readFileSync(configPath))
    const createdAt = new Date().toISOString()
    write(
      'manifest.json',
      JSON.stringify(
        { createdAt, schema, reason, hasConfig, version: schema ? setting(db, 'version') : 'legacy' },
        null,
        2,
      ),
    )
    const destination = join(
      root,
      createdAt.replace(/[:.]/g, '-') + '-' + reason + '-' + randomUUID().slice(0, 8),
    )
    renameSync(temp, destination)
    return destination
  } catch {
    if (temp) rmSync(temp, { recursive: true, force: true })
    throw Error(snapshotError)
  }
}

export function readState(db: DatabaseSync): State {
  const row = db.prepare('SELECT data FROM snapshot WHERE id=1').get()
  if (!row) throw Error('Missing workspace checkpoint')
  const s = JSON.parse(String(row.data)) as State
  validateState(s)
  if (s.threads !== undefined) {
    if (!Array.isArray(s.threads)) throw Error('Invalid chat history')
    const ids = new Set<string>()
    for (const { id, created, state } of s.threads) {
      if (
        typeof id !== 'string' ||
        !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id) ||
        ids.has(id) ||
        !Number.isSafeInteger(created) ||
        created < 0 ||
        !state ||
        state.threads !== undefined
      )
        throw Error('Invalid chat history')
      ids.add(id)
      validateState(state)
    }
  }
  return s
}

function validateState(s: State) {
  if (s.chatTitle !== undefined) chatTitle(s.chatTitle)
  if (
    !Array.isArray(s.agents) ||
    s.agents[0]?.id !== 'A' ||
    !['tasks', 'messages', 'logs', 'chat', 'approvals'].every((field) =>
      Array.isArray(s[field as keyof State]),
    ) ||
    !s.jobs ||
    !s.limits ||
    !s.usage ||
    !Number.isSafeInteger(s.serial) ||
    !Number.isSafeInteger(s.revision)
  )
    throw Error('Invalid workspace checkpoint')
  validateFiles(s.project)
  // Previous revisions can contain files from more than one project snapshot.
  if (!s.previous || Array.isArray(s.previous) || typeof s.previous !== 'object')
    throw Error('Invalid file history')
}
export const requestKeys =
  'id at agent name provider model kind task status duration input cached output cost inputCost outputCost estimated'
export const requestColumns = requestKeys.split(' ') as (keyof Entry)[]

// A pre-existing table can have the right name and an incompatible shape.
// Compile the queries against the resulting schema before it is committed.
export function checkWorkspaceSchema(db: DatabaseSync) {
  for (const query of [
    'SELECT id,data FROM snapshot',
    'SELECT id,data FROM attachments',
    'SELECT id,data FROM vault',
    'SELECT name,value FROM relay_settings',
    'SELECT kind,name,data FROM extensions',
    'SELECT ' + requestColumns.join(',') + ' FROM requests',
  ])
    db.prepare(query)
}

const migrations = [
  (db: DatabaseSync) =>
    db.exec(`
    CREATE TABLE IF NOT EXISTS attachments (id TEXT PRIMARY KEY, data BLOB NOT NULL);
    CREATE TABLE IF NOT EXISTS snapshot (id INTEGER PRIMARY KEY, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS vault (id TEXT PRIMARY KEY, data BLOB NOT NULL);
    CREATE TABLE IF NOT EXISTS relay_settings (name TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS extensions(kind TEXT, name TEXT, data TEXT NOT NULL, PRIMARY KEY(kind,name));
    CREATE TABLE IF NOT EXISTS requests (
        id INTEGER PRIMARY KEY, at INTEGER NOT NULL,
        agent TEXT NOT NULL, name TEXT NOT NULL, provider TEXT NOT NULL, model TEXT NOT NULL,
        kind TEXT NOT NULL, task TEXT, status TEXT NOT NULL, duration INTEGER NOT NULL,
        input INTEGER NOT NULL, cached INTEGER, output INTEGER NOT NULL, cost REAL NOT NULL,
        inputCost REAL, outputCost REAL, estimated INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS requests_at ON requests(at DESC, id DESC);
  `),
]
export function migrate(
  db: DatabaseSync,
  dir: string,
  seed: () => State,
  configPath?: string,
  fresh = false,
) {
  const schema = version(db)
  if (schema < 0 || schema > schemaVersion)
    throw Error('Unsupported database version. Start a compatible Relay version.')
  const tables = db
    .prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%'")
    .all()
  const existing = tables.length !== 0
  if (existing && !tables.some((t) => t.name === 'snapshot')) throw Error('This is not a Relay database')
  if (!existing && (!fresh || schema !== 0)) throw Error('Missing database tables')
  const previous = schema ? setting(db, 'version') : ''
  if (previous && appVersion.localeCompare(previous, 'en', { numeric: true }) < 0)
    throw Error(
      'The workspace was created by a newer version of Relay. Use that version or recover an earlier snapshot.',
    )
  if (existing) readState(db)
  if (schema === schemaVersion && previous === appVersion) {
    checkWorkspaceSchema(db)
    return
  }
  if (existing) {
    checkIntegrity(db)
    snapshot(db, dir, 'upgrade', configPath)
  }
  db.exec('BEGIN IMMEDIATE')
  try {
    for (let i = schema; i < schemaVersion; i++) {
      migrations[i](db)
      db.exec('PRAGMA user_version = ' + (i + 1))
    }
    checkWorkspaceSchema(db)
    if (!existing) db.prepare('INSERT INTO snapshot VALUES(1,?)').run(JSON.stringify(seed()))
    setSetting(db, 'version', appVersion)
    readState(db)
    checkIntegrity(db)
    db.exec('COMMIT')
  } catch (e) {
    db.exec('ROLLBACK')
    throw e
  }
}
