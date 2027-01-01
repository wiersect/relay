// The portable format contains data rows, never SQL, database pages or host credentials.
// New formats must explicitly migrate these fields before entering the current validator.
import { createCipheriv, createDecipheriv, randomBytes, randomUUID, scrypt } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { chatTitle } from './chats.ts'
import { clearRouterOnImport } from './router-connection.ts'
import { locales } from '../i18n/core.ts'
import type { Entry } from './analytics.ts'
import { requestColumns, requestKeys } from './database.ts'
import { uploads } from './attachments.ts'
import type { Engine } from './engine.ts'
import type { Library } from './extensions.ts'
import { maxFiles } from './media.ts'
import { agent, limits, type State, type Store } from './storage.ts'
import type { Mail, Task } from './types.ts'
import { validateFiles } from './workspace.ts'

export const maxBackupBytes = 128 * 1024 * 1024
const invalid = 'Invalid backup, incompatible version or incorrect backup password.'
const large = 'The backup exceeds 128 MiB.'
const conflict = 'This backup requires unavailable providers or conflicts with local servers.'
const magic = Buffer.from('RELAYDB\x01', 'ascii')
const headerBytes = magic.length + 16 + 12
const overhead = headerBytes + 16
export type Portable = {
  schema: 1
  createdAt: number
  state: State
  requests: Entry[]
  attachments: Record<string, string>
  skills: Library['skills']
  servers: Pick<Library['servers'][number], 'name' | 'url' | 'agents'>[]
}

function derive(password: string, salt: Buffer) {
  if (
    typeof password !== 'string' ||
    password.length > 256 ||
    [...password.trim()].length < 8 ||
    [...password].length > 128
  )
    throw Error('Use a backup password with 8 to 128 characters.')
  return new Promise<Buffer>((resolve, reject) =>
    scrypt(
      password.normalize('NFC'),
      salt,
      32,
      { N: 131072, r: 8, p: 1, maxmem: 160 * 1024 * 1024 },
      (error, key) => (error ? reject(error) : resolve(key)),
    ),
  )
}

export function checkIdle(engine: Engine) {
  for (const chat of engine.allChats()) {
    if (
      chat.live.size ||
      chat.pendingChats().length ||
      chat.s.approvals.length ||
      chat.s.tasks.some((t) => t.status !== 'Done' && t.status !== 'Failed')
    )
      throw Error('Finish or stop all work before managing backups.')
  }
}

export function summary(data: Portable) {
  const { state } = data
  const result = {
    createdAt: data.createdAt,
    agents: state.agents.length,
    tasks: state.tasks.length,
    files: Object.keys(state.project).length,
    messages: state.chat.length,
  }
  for (const chat of state.threads ?? []) {
    result.tasks += chat.state.tasks.length
    result.files += Object.keys(chat.state.project).length
    result.messages += chat.state.chat.length
  }
  return result
}

function check(yes: unknown): asserts yes {
  if (!yes) throw Error(invalid)
}

function record(value: unknown) {
  check(value && typeof value === 'object' && !Array.isArray(value))
}
function fields(value: object, names: string) {
  record(value)
  const allowed = names.split(' ')
  check(Object.keys(value).every((name) => allowed.includes(name)))
}
function integer(n: number) {
  check(Number.isSafeInteger(n) && n >= 0)
}
function amount(n: number) {
  check(Number.isFinite(n) && n >= 0)
}
function time(n: number) {
  integer(n)
  check(n <= 8640000000000000)
}
function text(s: string, max: number) {
  check(typeof s === 'string' && s.length <= max)
}
function strings(list: string[], max: number) {
  check(Array.isArray(list))
  for (const s of list) text(s, max)
}
function uuid(s: string) {
  text(s, 36)
  check(/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(s))
}
function agentId(id: string) {
  text(id, 12)
  check(/^[A-Z]+$/.test(id))
}
function extensionName(name: string) {
  text(name, 64)
  check(/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name))
}

// Attachment bytes live in a single table. A file can belong to exactly
// one message across the entire export. Replies must stay in their own chat.
type References = {
  attachments: Portable['attachments']
  files: Set<string>
  messages: Set<string>
  tasks: Set<string>
}
function validateMessages(state: State, refs: References, store?: Store) {
  const { attachments, files, messages } = refs
  check(Array.isArray(state.chat))
  const users = new Set<string>(),
    answered = new Set<string>()
  for (const m of state.chat) {
    fields(m, 'id from text at replyTo locale attachments direct skill')
    uuid(m.id)
    check(!messages.has(m.id))
    messages.add(m.id)
    time(m.at)
    text(m.text, 24000)
    if (m.locale !== undefined) check(locales.includes(m.locale))
    if (m.direct !== undefined) check(typeof m.direct === 'boolean')
    if (m.skill !== undefined) extensionName(m.skill)
    if (m.from === 'user') {
      check(m.replyTo === undefined)
      users.add(m.id)
    } else {
      check(m.from === 'A' && m.replyTo && users.has(m.replyTo) && !answered.has(m.replyTo))
      answered.add(m.replyTo)
    }
    if (m.attachments !== undefined) {
      check(m.from === 'user' && Array.isArray(m.attachments) && m.attachments.length <= maxFiles)
      const input = m.attachments.map((file) => {
        fields(file, 'id name mime size shared')
        uuid(file.id)
        check(Object.hasOwn(attachments, file.id) && !files.has(file.id))
        files.add(file.id)
        return { name: file.name, data: attachments[file.id], share: file.shared }
      })
      // Re-run the ordinary byte, MIME and filename checks. During decryption
      // there is no destination vault yet. Repeat with the real store at apply.
      const inspected = uploads(input, store ?? { clean: (s: string) => s, containsKey: () => false })
      m.attachments.forEach((file, index) => {
        const { meta } = inspected[index]
        check(
          file.mime === meta.mime &&
            file.size === meta.size &&
            file.shared === meta.shared &&
            file.name === meta.name,
        )
      })
    }
  }
  check(users.size === answered.size)
  return users
}

function validateTasks(s: State, users: Set<string>, agents: Set<string>) {
  check(Array.isArray(s.tasks))
  const tasks = new Map(s.tasks.map((t) => [t.id, t]))
  for (const [i, t] of s.tasks.entries()) {
    fields(
      t,
      'id title details owner dependencies status progress contract batch steps cost attempt error checks files created updated followUp',
    )
    // Both the task ID and owner become path segments when retrying a
    // failed task. Accept only IDs the engine itself could have generated.
    check(t.id === 'T' + (i + 1) && users.has(t.batch))
    agentId(t.owner)
    check(t.owner !== 'A' && (t.status === 'Done' || (t.status === 'Failed' && agents.has(t.owner))))
    if (t.followUp !== undefined) check(t.followUp === true && t.dependencies?.length === 1)
    text(t.title, 200)
    text(t.details, 12000)
    text(t.contract, 32000)
    integer(t.steps)
    integer(t.attempt)
    amount(t.cost)
    time(t.created)
    time(t.updated)
    if (t.error !== undefined) text(t.error, 1500)
    strings(t.progress, 1500)
    strings(t.checks, 1024)
    strings(t.files, 240)
    strings(t.dependencies, 32)
    for (const path of t.files) validateFiles({ [path]: '' })
  }
  const visiting = new Set<string>(),
    complete = new Set<string>()
  function visit(id: string) {
    if (complete.has(id)) return
    check(!visiting.has(id))
    const t = tasks.get(id)!
    visiting.add(id)
    for (const d of t.dependencies) {
      // A manual assignment can depend on earlier tasks from different
      // plans in this chat. A single plan may use forward references too.
      const dependency = tasks.get(d)
      check(dependency && (dependency.batch === t.batch || Number(d.slice(1)) < Number(id.slice(1))))
      visit(d)
    }
    visiting.delete(id)
    complete.add(id)
  }
  for (const id of tasks.keys()) visit(id)
  return tasks
}

function validateMail(messages: Mail[], tasks: Map<string, Task>) {
  check(Array.isArray(messages))
  // A stopped consultation can have a question but no answer. Keep completed
  // thread IDs reserved so they cannot be reused for a second question.
  const threads = new Map<string, Mail | null>()
  for (const m of messages) {
    fields(m, 'at from to text task attempt kind related thread')
    time(m.at)
    agentId(m.from)
    agentId(m.to)
    text(m.text, 8000)
    // Participants may have since left the team or handed off the task.
    const task = m.task === undefined ? undefined : tasks.get(m.task)
    if (m.task !== undefined) check(task)
    if (m.attempt !== undefined) {
      integer(m.attempt)
      check(task && m.attempt >= 1 && m.attempt <= task.attempt)
    }
    if (m.related !== undefined) {
      check(m.kind === 'handoff' && task && tasks.get(m.related)?.dependencies.includes(task.id))
    }
    switch (m.kind) {
      case undefined: // Messages saved before the team view had no kind.
      case 'message':
      case 'alert':
      case 'handoff':
        check(m.thread === undefined)
        break
      case 'question':
      case 'repair':
        check(m.thread !== undefined)
        uuid(m.thread)
        check(!threads.has(m.thread))
        threads.set(m.thread, m)
        break
      case 'answer':
      case 'unavailable': {
        check(m.thread !== undefined)
        const request = threads.get(m.thread)
        check(request && request.from === m.to && request.to === m.from)
        check(request.task === m.task && request.attempt === m.attempt)
        threads.set(m.thread, null)
        break
      }
      default:
        throw Error(invalid)
    }
  }
}

function validateExtensions(data: Portable, agents: Set<string>) {
  check(Array.isArray(data.skills) && Array.isArray(data.servers))
  const names = new Set<string>()
  for (const row of [...data.skills, ...data.servers]) {
    extensionName(row.name)
    strings(row.agents, 12)
    check(row.agents.every((id) => agents.has(id)))
  }
  for (const skill of data.skills) {
    fields(skill, 'name description instructions files enabled agents')
    check(!names.has(skill.name) && skill.enabled === false)
    names.add(skill.name)
    text(skill.description, 2048)
    text(skill.instructions, 65536)
    check(skill.instructions.trim() && skill.description.trim() && [...skill.description].length <= 1024)
    validateFiles(skill.files)
    let size = Buffer.byteLength(skill.instructions)
    check(size <= 65536 && Object.keys(skill.files).length < 128)
    for (const [name, content] of Object.entries(skill.files)) {
      check(/\.(?:md|mdx|markdown|txt|rst|csv|json|ya?ml|toml)$/i.test(name))
      check(!/(^|\/)(?:\.|scripts\/|node_modules\/|vendor\/|SKILL\.md$)/i.test(name))
      size += Buffer.byteLength(content)
    }
    check(size <= 256 * 1024)
  }
  names.clear()
  for (const row of data.servers) {
    fields(row, 'name url agents')
    check(!names.has(row.name))
    names.add(row.name)
    text(row.url, 2048)
    const url = new URL(row.url)
    check(url.href === row.url && !url.username && !url.password && !url.search && !url.hash)
    check(
      url.protocol === 'https:' ||
        (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)),
    )
  }
}

function validateChat(s: State, refs: References, store?: Store, root?: State) {
  const names =
    'agents usage logs tasks chat messages approvals paused limits revision project previous jobs serial chatTitle'
  fields(s, root ? names : names + ' threads')
  if (s.chatTitle !== undefined) check(s.chatTitle === chatTitle(s.chatTitle))
  record(s.jobs)
  check(!Object.keys(s.jobs).length && Array.isArray(s.approvals) && !s.approvals.length)
  check(typeof s.paused === 'boolean')
  fields(s.limits, 'maxSteps maxCost modelTimeout testTimeout')
  limits(s.limits)
  integer(s.serial)
  integer(s.revision)
  check(s.serial < Number.MAX_SAFE_INTEGER)
  check(Array.isArray(s.agents) && s.agents[0].id === 'A')
  const agents = new Set<string>()
  s.agents = s.agents.map((a) => {
    fields(a, 'id name role provider model reasoning baseUrl inputRate outputRate hasKey disabled')
    agentId(a.id)
    const n = [...a.id].reduce((v, c) => v * 26 + c.charCodeAt(0) - 64, 0)
    check(n <= s.serial && !agents.has(a.id) && a.hasKey === false)
    if (a.provider === '9router') check(a.baseUrl === '')
    agents.add(a.id)
    if (a.disabled !== undefined) check(a.disabled === true && a.id !== 'A')
    return { ...agent(a.id, a, [a.provider]), ...(a.disabled && { disabled: true }) }
  })
  if (root) {
    // Workers may be disabled independently. Provider choices, credentials
    // and limits belong to the shared workspace.
    check(s.serial === root.serial && isDeepStrictEqual(s.limits, root.limits))
    check(s.agents.length === root.agents.length)
    for (const [i, a] of s.agents.entries())
      check(isDeepStrictEqual({ ...a, disabled: false }, { ...root.agents[i], disabled: false }))
  }
  validateFiles(s.project)
  record(s.previous)
  // Previous versions are historical and may contain mutually conflicting paths.
  for (const [name, content] of Object.entries(s.previous)) validateFiles({ [name]: content })
  const users = validateMessages(s, refs, store)
  const tasks = validateTasks(s, users, agents)
  record(s.usage)
  for (const [id, u] of Object.entries(s.usage)) {
    agentId(id)
    fields(u, 'input cached output cost estimated')
    integer(u.input)
    integer(u.output)
    amount(u.cost)
    if (u.cached !== undefined) integer(u.cached)
    if (u.estimated !== undefined) check(typeof u.estimated === 'boolean')
  }
  check(Array.isArray(s.logs) && s.logs.length <= 1000)
  for (const log of s.logs) {
    fields(log, 'at agent text task')
    time(log.at)
    agentId(log.agent)
    text(log.text, 2000)
    if (log.task !== undefined) check(tasks.has(log.task) || users.has(log.task))
  }
  validateMail(s.messages, tasks)
  // The usage ledger is shared and can contain the same task ID for many chats.
  for (const id of tasks.keys()) refs.tasks.add(id)
  return agents
}

function validate(data: Portable, store?: Store) {
  try {
    fields(data, 'schema createdAt state attachments requests skills servers')
    check(data.schema === 1)
    time(data.createdAt)
    const s = data.state
    record(data.attachments)
    const refs: References = {
      attachments: data.attachments,
      files: new Set(),
      messages: new Set(),
      tasks: new Set(),
    }
    const agents = validateChat(s, refs, store)
    if (s.threads !== undefined) {
      check(Array.isArray(s.threads))
      const ids = new Set<string>()
      for (const thread of s.threads) {
        fields(thread, 'id created state')
        uuid(thread.id)
        check(!ids.has(thread.id))
        ids.add(thread.id)
        time(thread.created)
        validateChat(thread.state, refs, store, s)
      }
    }
    check(refs.files.size === Object.keys(data.attachments).length)
    check(Array.isArray(data.requests))
    let last = 0
    for (const r of data.requests) {
      fields(r, requestKeys)
      integer(r.id)
      check(r.id > last && r.id < Number.MAX_SAFE_INTEGER)
      last = r.id
      time(r.at)
      integer(r.duration)
      integer(r.input)
      integer(r.output)
      amount(r.cost)
      if (r.cached !== null) integer(r.cached)
      if (r.inputCost !== null) amount(r.inputCost)
      if (r.outputCost !== null) amount(r.outputCost)
      text(r.agent, 64)
      text(r.name, 42)
      text(r.provider, 64)
      text(r.model, 150)
      check(['ok', 'error', 'canceled'].includes(r.status) && [0, 1].includes(r.estimated))
      check(
        ['chat', 'contract', 'task', 'help', 'test'].includes(r.kind) &&
          (r.task === null || refs.tasks.has(r.task)),
      )
    }
    validateExtensions(data, agents)
  } catch {
    throw Error(invalid)
  }
}

// Project only transferable fields. Each chat drops pending jobs, proposals,
// approvals and credentials. Automatic repair requires a fresh local opt-in.
function portableChat(s: State): State {
  return {
    chatTitle: s.chatTitle,
    agents: s.agents.map((a) => ({
      ...a,
      ...(a.provider === '9router' && { baseUrl: '' }),
      hasKey: false,
    })),
    usage: s.usage,
    logs: s.logs,
    tasks: s.tasks,
    chat: s.chat,
    messages: s.messages,
    approvals: [],
    paused: s.paused,
    limits: s.limits,
    revision: s.revision,
    project: s.project,
    previous: s.previous,
    jobs: {},
    serial: s.serial,
  }
}

function collect(engine: Engine): Buffer {
  checkIdle(engine)
  const db = engine.store.db
  const bytes = Number(db.prepare('SELECT COALESCE(SUM(length(data)),0) AS n FROM attachments').get()!.n)
  if (4 * Math.ceil(bytes / 3) > maxBackupBytes) throw Error(large)

  // SQLite is exclusively owned by this process. Collect all rows synchronously
  // after password derivation, so no other request can change the data in between.
  const { skills, servers } = engine.extensions.library()
  const s = engine.store.state
  const data: Portable = {
    schema: 1,
    createdAt: Date.now(),
    state: {
      ...portableChat(s),
      ...(s.threads?.length && {
        threads: s.threads.map(({ id, created, state }) => ({ id, created, state: portableChat(state) })),
      }),
    },
    requests: [],
    attachments: Object.create(null),
    skills: skills.map((skill) => ({ ...skill, enabled: false })),
    servers: servers.filter((s) => !s.local).map(({ name, url, agents }) => ({ name, url, agents })),
  }
  let used = Buffer.byteLength(JSON.stringify(data)) + overhead
  if (used > maxBackupBytes) throw Error(large)
  for (const row of db.prepare('SELECT id,data FROM attachments').iterate()) {
    const id = String(row.id)
    const bytes = Buffer.from(row.data as Uint8Array)
    check(!engine.store.containsKey(bytes))
    const encoded = bytes.toString('base64')
    used += encoded.length + id.length + 6
    if (used > maxBackupBytes) throw Error(large)
    data.attachments[id] = encoded
  }
  for (const row of db
    .prepare('SELECT ' + requestColumns.join(',') + ' FROM requests ORDER BY id')
    .iterate()) {
    used += Buffer.byteLength(JSON.stringify(row)) + 1
    if (used > maxBackupBytes) throw Error(large)
    data.requests.push(row as Entry)
  }
  validate(data, engine.store)
  const serialized = JSON.stringify(data)
  check(engine.store.clean(serialized) === serialized)
  const plain = Buffer.from(serialized)
  if (plain.length + overhead > maxBackupBytes) throw Error(large)
  return plain
}

export async function exportDatabase(engine: Engine, passphrase: string): Promise<Buffer> {
  checkIdle(engine)
  const salt = randomBytes(16),
    nonce = randomBytes(12)
  const header = Buffer.concat([magic, salt, nonce])
  const key = await derive(passphrase, salt)
  let plain: Buffer | undefined
  try {
    plain = collect(engine)
    const cipher = createCipheriv('aes-256-gcm', key, nonce)
    cipher.setAAD(header)
    const encrypted = cipher.update(plain)
    cipher.final()
    return Buffer.concat([header, cipher.getAuthTag(), encrypted])
  } finally {
    key.fill(0)
    plain?.fill(0)
  }
}

export async function readDatabase(data: Buffer, passphrase: string): Promise<Portable> {
  if (data.length > maxBackupBytes) throw Error(large)
  check(data.length > overhead && data.subarray(0, magic.length).equals(magic))
  const header = data.subarray(0, headerBytes)
  const salt = header.subarray(magic.length, magic.length + 16)
  const nonce = header.subarray(-12)
  const key = await derive(passphrase, salt)
  let plain: Buffer | undefined
  try {
    const cipher = createDecipheriv('aes-256-gcm', key, nonce)
    cipher.setAAD(header)
    cipher.setAuthTag(data.subarray(headerBytes, overhead))
    plain = cipher.update(data.subarray(overhead))
    cipher.final()
    const result = JSON.parse(new TextDecoder('utf8', { fatal: true }).decode(plain))
    validate(result)
    return result
  } catch {
    throw Error(invalid)
  } finally {
    key.fill(0)
    plain?.fill(0)
  }
}

// The caller must call engine.reloadAfterImport() immediately upon success. This
// rebuilds its in-memory credential vault, ledger cursor and extension registry.
export function applyDatabase(engine: Engine, data: Portable): void {
  checkIdle(engine)
  validate(data, engine.store)
  const serialized = JSON.stringify(data)
  check(engine.store.clean(serialized) === serialized)
  const db = engine.store.db
  const local = engine.extensions.library().servers.filter((server) => server.local)
  const reserved = new Set(local.map((server) => server.name))
  if (
    data.state.agents.some((a) => !Object.hasOwn(engine.adapters, a.provider)) ||
    data.servers.some((s) => reserved.has(s.name))
  )
    throw Error(conflict)

  db.exec('BEGIN IMMEDIATE')
  try {
    clearRouterOnImport(engine.store)
    // Never import the source's auth state or let new provider URLs inherit
    // credentials stored under the same agent ID on the destination.
    db.exec(
      "DELETE FROM vault;DELETE FROM requests;DELETE FROM attachments;DELETE FROM extensions WHERE kind='skill' OR COALESCE(json_extract(data,'$.local'),0)=0",
    )
    db.prepare('INSERT OR REPLACE INTO snapshot(id,data) VALUES(1,?)').run(
      JSON.stringify({ ...data.state, revision: engine.store.state.revision + 1 }),
    )
    const attachment = db.prepare('INSERT INTO attachments(id,data) VALUES(?,?)')
    for (const [id, encoded] of Object.entries(data.attachments))
      attachment.run(id, Buffer.from(encoded, 'base64'))
    const request = db.prepare(
      'INSERT INTO requests(' +
        requestColumns.join(',') +
        ') VALUES(' +
        requestColumns.map(() => '?').join(',') +
        ')',
    )
    for (const row of data.requests) request.run(...requestColumns.map((key) => row[key]))
    const extension = db.prepare('INSERT OR REPLACE INTO extensions(kind,name,data) VALUES(?,?,?)')
    // Imported agent IDs must never inherit access to a local server.
    const revoke = db.prepare(
      "UPDATE extensions SET data=json_set(data,'$.agents',json('[]'),'$.enabled',json('false'),'$.version',?) WHERE kind='server' AND name=?",
    )
    for (const row of local) revoke.run(randomUUID(), row.name)
    for (const skill of data.skills) extension.run('skill', skill.name, JSON.stringify(skill))
    for (const row of data.servers)
      extension.run(
        'server',
        row.name,
        JSON.stringify({
          ...row,
          enabled: false,
          local: false,
          hasToken: false,
          tools: [],
          version: randomUUID(),
        }),
      )
    db.exec('COMMIT')
  } catch {
    db.exec('ROLLBACK')
    throw Error(invalid)
  }
}
