import { requestLimits } from './request-limits.ts'
import { migrate, readState, configVersion, snapshot, snapshotError } from './database.ts'
import { validateReasoning } from './reasoning.ts'
import type { SavedFile } from './attachments.ts'
import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, readFileSync, writeFileSync, existsSync, statSync, rmSync } from 'node:fs'
import { randomBytes, createCipheriv, createDecipheriv } from 'node:crypto'
import { resolve } from 'node:path'
import type { Board, Agent, Call } from './types.ts'
import type { Files } from './workspace.ts'
import type { CliConfig } from '../providers/cli.ts'
import type { Target } from '../protocols/client.ts'
import type { External } from './extensions.ts'

export type Config = {
  configVersion?: number
  updateRepository?: string
  mcpServers?: Record<string, Target>
  commands?: Record<string, CliConfig>
  agents?: Partial<Agent>[]
  modelTimeout?: number
  testTimeout?: number
  maxSteps?: number
  maxCost?: number
}
export type Job = {
  repair?: { error: string; advice?: string; consulted?: boolean }
  transientRetried?: boolean
  commandRan?: boolean
  rejectedCommands?: string[]
  external?: External
  history: string[]
  base: Files
  work: Files
  queue: Call[]
  agreed: boolean
  finished?: string
  initialized?: boolean
  planned?: string
  steps: number
  cost: number
  tested?: boolean
  issued?: boolean
  shell?: string
  verification?: boolean
}
export type StoredThread = { id: string; created: number; state: State }
export type State = Omit<
  Board,
  'activity' | 'files' | 'providers' | 'apiProviders' | 'replying' | 'nineRouter' | 'threads' | 'threadId'
> & {
  threads?: StoredThread[]
  chatTitle?: string
  project: Files
  previous: Files
  jobs: Record<string, Job>
  serial: number
}
export const job = (): Job => ({
  history: [],
  base: {},
  work: {},
  queue: [],
  agreed: false,
  steps: 0,
  cost: 0,
})
export function letter(n: number): string {
  return (n >= 26 ? letter(Math.floor(n / 26) - 1) : '') + String.fromCharCode(65 + (n % 26))
}
export function agent(id: string, raw: Partial<Agent>, providers: string[]): Agent {
  const str = (value: unknown, limit: number, empty = false) => {
    if (typeof value !== 'string' || (!empty && !value.trim()) || value.length > limit)
      throw Error('Check agent fields and lengths')
    return value.trim()
  }
  const provider = str(raw.provider, 64)
  if (!providers.includes(provider)) throw Error('Unknown provider')
  const reasoning = validateReasoning(provider, raw.reasoning)
  const baseUrl = str(raw.baseUrl ?? '', 1024, true).replace(/\/+$/, '')
  if (baseUrl) {
    const url = new URL(baseUrl)
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash)
      throw Error('Use a plain HTTP(S) base URL without credentials or query parameters')
  }
  const rate = (n = 0) => {
    if (!Number.isFinite(n) || n < 0 || n > 1e6) throw Error('Invalid price')
    return n
  }
  return {
    id,
    provider,
    baseUrl,
    name: str(raw.name, 42),
    role: str(raw.role, 600),
    model: str(raw.model ?? '', 150, true),
    ...(reasoning ? { reasoning } : {}),
    inputRate: rate(raw.inputRate),
    outputRate: rate(raw.outputRate),
    hasKey: false,
  }
}
export function limits(v: Board['limits']) {
  if (
    !Number.isInteger(v.maxSteps) ||
    v.maxSteps < 2 ||
    v.maxSteps > 1000 ||
    !Number.isFinite(v.maxCost) ||
    v.maxCost <= 0 ||
    v.maxCost > 10000
  )
    throw Error('Use 2–1000 steps and a positive dollar limit up to 10000')
  return { maxCost: v.maxCost, maxSteps: v.maxSteps, ...requestLimits(v) }
}
function initial(config: Config, providers: string[]): State {
  const defaults = [
    { name: 'Atlas', role: 'Coordinator' },
    { name: 'Nova', role: 'Frontend developer' },
    { name: 'Finn', role: 'Backend developer' },
  ]
  const agents = Array.from({ length: Math.max(3, config.agents?.length ?? 0) }, (_, i) =>
    agent(
      letter(i),
      {
        provider: 'mock',
        model: config.agents?.[i]?.provider && config.agents[i].provider !== 'mock' ? '' : 'relay-demo',
        ...defaults[i],
        ...config.agents?.[i],
      },
      providers,
    ),
  )
  return {
    agents,
    usage: {},
    logs: [],
    tasks: [],
    chat: [],
    messages: [],
    approvals: [],
    paused: false,
    limits: limits({
      maxCost: config.maxCost ?? 2,
      maxSteps: config.maxSteps ?? 30,
      modelTimeout: config.modelTimeout,
      testTimeout: config.testTimeout,
    }),
    revision: 0,
    project: {},
    previous: {},
    jobs: {},
    serial: agents.length,
  }
}

function unsealWith(master: Buffer, context: string, bytes: Uint8Array) {
  const b = Buffer.from(bytes)
  const dec = createDecipheriv('aes-256-gcm', master, b.subarray(0, 12))
  dec.setAAD(Buffer.from(context))
  dec.setAuthTag(b.subarray(12, 28))
  return Buffer.concat([dec.update(b.subarray(28)), dec.final()]).toString()
}

// Recovery and startup must agree on which snapshot/key pairs are usable.
export function workspaceKeys(db: DatabaseSync, master: Buffer) {
  if (master.length !== 32) throw Error('Invalid workspace key')
  const keys = new Map<string, string>()
  const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all()
  if (tables.some((t) => t.name === 'vault')) {
    for (const row of db.prepare('SELECT * FROM vault').all())
      keys.set(String(row.id), unsealWith(master, String(row.id), row.data as Uint8Array))
  }
  if (tables.some((t) => t.name === 'auth_account')) {
    const row = db.prepare('SELECT data FROM auth_account WHERE id=1').get()
    const factor = row && JSON.parse(String(row.data)).factor
    if (factor) unsealWith(master, 'auth:totp', Buffer.from(factor, 'base64'))
  }
  return keys
}

// A single checkpoint transaction covers files, work queues, chat, budgets and permissions.
export class Store {
  dir: string
  db: DatabaseSync
  state!: State
  configPath?: string
  #master: Buffer
  #keys = new Map<string, string>()
  constructor(dir: string, config: Config, providers: string[], configPath?: string) {
    if (
      config.configVersion !== undefined &&
      config.configVersion !== 0 &&
      config.configVersion !== configVersion
    )
      throw Error('Unsupported configuration version')
    this.configPath = configPath
    this.dir = resolve(dir)
    mkdirSync(this.dir, { recursive: true, mode: 0o700 })
    const keyPath = resolve(dir, 'key')
    const file = resolve(dir, 'relay.sqlite')
    const fresh = !existsSync(keyPath)
    if (!fresh && (!existsSync(file) || !statSync(file).size))
      throw Error('Missing or empty workspace database. Restore a local snapshot.')
    if (fresh) {
      if (existsSync(file))
        throw Error('Missing workspace key. Restore the original key alongside the database.')
      writeFileSync(keyPath, randomBytes(32), { mode: 0o600, flag: 'wx' })
    }
    this.#master = readFileSync(keyPath)
    if (this.#master.length !== 32) throw Error('Invalid workspace key')
    this.db = new DatabaseSync(file)
    try {
      this.db.exec('PRAGMA busy_timeout=3000; PRAGMA locking_mode=EXCLUSIVE; PRAGMA trusted_schema=OFF')
      this.reloadKeys()
      migrate(this.db, this.dir, () => initial(config, providers), configPath, fresh)
      this.db.exec('PRAGMA journal_mode=WAL')
      this.state = readState(this.db)
    } catch (e) {
      this.db.close()
      if (fresh) {
        // Invalid first-run configuration must not leave a half-created workspace.
        rmSync(file, { force: true })
        rmSync(keyPath, { force: true })
      }
      throw e
    }
  }
  reloadKeys() {
    this.#keys = workspaceKeys(this.db, this.#master)
  }
  backup(reason: 'manual' | 'import' | 'update') {
    try {
      if (!this.#master.equals(readFileSync(resolve(this.dir, 'key')))) throw Error(snapshotError)
      return snapshot(this.db, this.dir, reason, this.configPath)
    } catch {
      throw Error(snapshotError)
    }
  }
  reload() {
    this.reloadKeys()
    this.state = readState(this.db)
  }
  seal(context: string, secret: string) {
    const iv = randomBytes(12)
    const enc = createCipheriv('aes-256-gcm', this.#master, iv)
    enc.setAAD(Buffer.from(context))
    const data = Buffer.concat([enc.update(secret), enc.final()])
    return Buffer.concat([iv, enc.getAuthTag(), data])
  }
  unseal(context: string, bytes: Uint8Array) {
    return unsealWith(this.#master, context, bytes)
  }
  key(id: string) {
    return this.#keys.get(id)
  }
  clean(s: string) {
    for (const k of this.#keys.values()) {
      s = s.replaceAll(k, '[redacted]')
      const escaped = JSON.stringify(k).slice(1, -1)
      if (escaped !== k) s = s.replaceAll(escaped, '[redacted]')
    }
    return s
  }
  containsKey(bytes: Buffer) {
    for (const key of this.#keys.values()) if (bytes.includes(key)) return true
    return false
  }
  fileBytes(id: string) {
    const row = this.db.prepare('SELECT data FROM attachments WHERE id=?').get(id)
    return row ? Buffer.from(row.data as Uint8Array) : undefined
  }
  saveMessage(files: SavedFile[]) {
    if (!files.length) return this.save()
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const insert = this.db.prepare('INSERT INTO attachments(id,data) VALUES(?,?)')
      for (const file of files) insert.run(file.meta.id, file.bytes)
      this.save()
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }
  setKey(id: string, secret: string) {
    if (secret) {
      this.db.prepare('INSERT OR REPLACE INTO vault VALUES(?,?)').run(id, this.seal(id, secret))
      this.#keys.set(id, secret)
    } else {
      this.db.prepare('DELETE FROM vault WHERE id=?').run(id)
      this.#keys.delete(id)
    }
  }
  save() {
    const revision = this.state.revision + 1
    this.db
      .prepare('INSERT OR REPLACE INTO snapshot VALUES(1,?)')
      .run(JSON.stringify({ ...this.state, revision }))
    this.state.revision = revision
  }
}
