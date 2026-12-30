import { createHash, randomUUID } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { stageRelease, type Release } from './releases.ts'
import { readConfig } from './config.ts'
import { appVersion } from '../engine/database.ts'

export const stageError = 'Could not verify or stage this release.'
export type Install = { id: string; repository: string; version: string; tree: string }
type Channel = { active?: Install; pending?: Install }
const path = (dir: string) => join(dir, 'updates', 'channel.json')
export function channel(dir: string): Channel {
  if (!existsSync(path(dir))) return {}
  const data = JSON.parse(readFileSync(path(dir), 'utf8'))
  for (const entry of [data.active, data.pending]) {
    if (
      entry !== undefined &&
      (!entry ||
        !/^[a-f0-9-]{36}$/.test(entry.id) ||
        !/^\d+\.\d+\.\d+$/.test(entry.version) ||
        !/^[a-f0-9]{64}$/.test(entry.tree))
    )
      throw Error(stageError)
  }
  return data
}
export function publish(dir: string, data: Channel) {
  const temp = path(dir) + '.' + randomUUID()
  writeFileSync(temp, JSON.stringify(data), { mode: 0o600, flag: 'wx', flush: true })
  renameSync(temp, path(dir))
}
export const sourceDir = (dir: string, entry: Install) => join(dir, 'updates', entry.id)

export function sourceDigest(root: string) {
  const hash = createHash('sha256')
  function walk(dir: string) {
    const entries = readdirSync(join(root, dir), { withFileTypes: true }).sort((a, b) =>
      a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
    )
    for (const entry of entries) {
      if (entry.isSymbolicLink()) throw Error(stageError)
      if (!dir && entry.isDirectory() && ['node_modules', 'dist'].includes(entry.name)) continue
      const name = dir + entry.name
      if (entry.isDirectory()) walk(name + '/')
      else if (entry.isFile()) {
        const data = readFileSync(join(root, name))
        hash.update(JSON.stringify([name, data.length])).update(data)
      } else throw Error(stageError)
    }
  }
  walk('')
  return hash.digest('hex')
}
export async function stage(
  dir: string,
  configPath: string,
  repository: string,
  release: Release,
  confirm: () => void,
) {
  if (
    !repository ||
    readConfig(configPath).updateRepository !== repository ||
    !release.canInstall ||
    !release.newer ||
    !release.digest ||
    release.version === appVersion
  )
    throw Error(stageError)
  const id = randomUUID()
  mkdirSync(join(dir, 'updates'), { recursive: true, mode: 0o700 })
  const target = join(dir, 'updates', id)
  await stageRelease(repository, release, target)
  try {
    const tree = sourceDigest(target)
    if (readConfig(configPath).updateRepository !== repository) throw Error(stageError)
    const state = channel(dir)
    if (state.pending) throw Error(stageError)
    confirm()
    publish(dir, { ...state, pending: { id, repository, version: release.version, tree } })
  } catch (e) {
    rmSync(target, { recursive: true, force: true })
    throw e
  }
}
