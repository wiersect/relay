// Stable entry point. Upgrades live beside the database, never on top of an
// operator's checkout, local configuration, running code or installed modules.
import { spawnSync } from 'node:child_process'
import { chmodSync, copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { channel, publish, sourceDigest, sourceDir, type Install } from './updates.ts'
import { readConfig } from './config.ts'
import { appVersion, checkIntegrity } from '../engine/database.ts'

process.umask(0o077)
const root = process.cwd()
const dir = (process.env.RELAY_DATA = resolve(process.env.RELAY_DATA ?? '.relay'))
const config = (process.env.RELAY_CONFIG = resolve(process.env.RELAY_CONFIG ?? 'relay.config.json'))
const npm = process.env.npm_execpath
if (!npm) throw Error('Run the launcher with npm start.')
const state = channel(dir)
const options = readConfig(config)

function command(cwd: string, args: string[], data = dir) {
  const result = spawnSync(process.execPath, args, {
    cwd,
    env: { ...process.env, RELAY_DATA: data },
    stdio: 'inherit',
    timeout: 300000,
  })
  if (result.error || result.status !== 0) throw Error('Relay installation or startup check failed.')
}
function source(entry: Install) {
  const folder = sourceDir(dir, entry)
  if (
    sourceDigest(folder) !== entry.tree ||
    JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8')).version !== entry.version
  )
    throw Error('The installed source changed. Review it before starting Relay.')
  return folder
}
function preflight(folder: string) {
  const tmp = mkdtempSync(join(dir, 'updates', '.trial-'))
  try {
    const db = new DatabaseSync(join(dir, 'relay.sqlite'), { readOnly: true })
    try {
      checkIntegrity(db)
      db.prepare('VACUUM INTO ?').run(join(tmp, 'relay.sqlite'))
    } finally {
      db.close()
    }
    copyFileSync(join(dir, 'key'), join(tmp, 'key'))
    chmodSync(join(tmp, 'key'), 0o600)
    command(folder, ['server/main.ts', '--preflight'], tmp)
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
}

let next = state.pending
let folder = root
if (state.active && state.active.version.localeCompare(appVersion, 'en', { numeric: true }) > 0)
  folder = source(state.active)
if (next) {
  try {
    if (
      !options.updateRepository ||
      options.updateRepository !== next.repository ||
      !existsSync(join(dir, 'relay.sqlite'))
    )
      throw Error()
    const current = folder === root ? appVersion : state.active!.version
    if (next.version.localeCompare(current, 'en', { numeric: true }) <= 0) throw Error()
    console.log('Preparing Relay ' + next.version + ' in a separate directory.')
    const destination = source(next)
    command(destination, [npm, 'ci', '--ignore-scripts', '--include=dev', '--no-audit', '--no-fund'])
    command(destination, [npm, 'run', 'build'])
    preflight(destination)
    source(next)
    folder = destination
  } catch {
    console.error('Update canceled before activation. Starting the previous installation.')
    publish(dir, { active: state.active })
    next = undefined
  }
}
if (!next) command(folder, [npm, 'run', 'build'])
process.env.RELAY_LAUNCHED = '1'
process.chdir(folder)
await import(pathToFileURL(join(folder, 'server/main.ts')).href)
// main resolves after the loopback listener starts. A failure before this
// point leaves the previous version and its snapshot available for recovery.
if (next) publish(dir, { active: next })
