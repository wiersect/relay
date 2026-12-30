import { DatabaseSync } from 'node:sqlite'
import { readFileSync, copyFileSync, chmodSync, constants, existsSync, mkdirSync, rmSync } from 'node:fs'
import { resolve, join } from 'node:path'
import {
  checkIntegrity,
  checkWorkspaceSchema,
  readState,
  version,
  schemaVersion,
} from '../engine/database.ts'
import { workspaceKeys } from '../engine/storage.ts'
import { randomUUID } from 'node:crypto'

process.umask(0o077)
if (process.argv.length !== 4)
  throw Error('Usage: npm run recover -- <local snapshot directory> <new directory>')
const src = resolve(process.argv[2])
const target = resolve(process.argv[3])
if (!existsSync(join(src, 'manifest.json')) || !existsSync(join(src, 'key')))
  throw Error('Choose an intact local Relay snapshot.')
const manifest = JSON.parse(readFileSync(join(src, 'manifest.json'), 'utf8'))
if (manifest.hasConfig === true && !existsSync(join(src, 'relay.config.json')))
  throw Error('This snapshot is missing its local configuration file.')
if (existsSync(target)) throw Error('Recovery requires a new directory. No files have been replaced.')
mkdirSync(target, { mode: 0o700 })
try {
  for (const name of ['key', 'relay.sqlite', 'relay.config.json']) {
    if (name === 'relay.config.json' && !existsSync(join(src, name))) continue
    copyFileSync(join(src, name), join(target, name), constants.COPYFILE_EXCL)
    chmodSync(join(target, name), 0o600)
  }
  const db = new DatabaseSync(join(target, 'relay.sqlite'))
  try {
    db.exec('PRAGMA trusted_schema=OFF')
    checkIntegrity(db)
    const schema = version(db)
    if (schema < 0 || schema > schemaVersion) throw Error('Use a newer version of Relay for this snapshot.')
    if (schema !== manifest.schema) throw Error('Database version does not match this snapshot.')
    if (schema === schemaVersion) checkWorkspaceSchema(db)
    try {
      workspaceKeys(db, readFileSync(join(target, 'key')))
    } catch {
      throw Error(
        'Cannot open saved credentials. Restore the original database and matching workspace key.',
      )
    }
    const state = readState(db)
    // Local recovery is an explicit rewind. Never resume pending actions or
    // restore stale browser sessions from an older point in time.
    for (const task of state.tasks) {
      if (!['Done', 'Failed'].includes(task.status)) {
        task.status = 'Failed'
        task.error = 'Interrupted by snapshot recovery. Inspect before retrying.'
      }
    }
    const answered = new Set(state.chat.map((m) => m.replyTo))
    for (const m of state.chat.filter((m) => m.from === 'user' && !answered.has(m.id))) {
      state.chat.push({
        from: 'A',
        id: randomUUID(),
        text: 'Stopped by user.',
        at: Date.now(),
        replyTo: m.id,
        direct: m.direct,
      })
    }
    state.jobs = {}
    state.approvals = []
    state.paused = false
    db.exec('BEGIN IMMEDIATE')
    if (db.prepare("SELECT name FROM sqlite_schema WHERE name='auth_sessions'").get())
      db.exec('DELETE FROM auth_sessions')
    db.prepare('UPDATE snapshot SET data=? WHERE id=1').run(JSON.stringify(state))
    db.exec('COMMIT')
  } finally {
    db.close()
  }
} catch (error) {
  rmSync(target, { recursive: true, force: true })
  throw error
}
console.log('Recovery copy created in ' + target + '. Original files were left in place.')
console.log(
  'Set RELAY_DATA to the new directory. Review the copied configuration before using RELAY_CONFIG.',
)
