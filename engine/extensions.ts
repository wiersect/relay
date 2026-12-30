import { createHash, randomUUID } from 'node:crypto'
import { parseSkill, type SkillFile } from './skill-import.ts'
import { listTools, callTool, type Target } from '../protocols/client.ts'
import type { Store } from './storage.ts'

type Access = { enabled: boolean; agents: string[] }
type Skill = SkillFile & Access
type Tool = Awaited<ReturnType<typeof listTools>>[number]
type Server = Access & {
  name: string
  url: string
  local: boolean
  hasToken: boolean
  tools: Tool[]
}
export type Library = { skills: Skill[]; servers: Server[] }
export type External = {
  server: string
  tool: string
  input: string
  version: string
  direct?: boolean
  issued?: boolean
  rejected?: boolean
}
type SavedServer = Server & { version: string; fingerprint?: string }
type Data = Record<string, unknown>
const unavailable = 'This extension is unavailable for this agent.'
const invalid = 'Check the extension name and settings.'
const exists = 'That name is already in use.'
const failed = 'MCP request failed. Check the server and tool settings.'
const noSecrets = 'Remove credentials from extension content.'
const badTool = 'Choose a listed MCP tool and enter a JSON object.'
const empty = () => ({ enabled: false, agents: [] as string[] })
const allowed = (a: Access, id: string) => a.enabled && (!a.agents.length || a.agents.includes(id))
const vaultId = (name: string) => 'mcp:' + name
const hash = (target: Target) => createHash('sha256').update(JSON.stringify(target)).digest('hex')
function validName(value: unknown) {
  if (typeof value !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value) || value.length > 64)
    throw Error(invalid)
  return value
}
function address(raw: unknown) {
  if (typeof raw !== 'string' || raw.length > 2048) throw Error(invalid)
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw Error(invalid)
  }
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (url.protocol !== 'https:' &&
      (url.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)))
  ) {
    throw Error('Use HTTPS or local HTTP without credentials, query or fragment.')
  }
  return url.href
}
function checked(input: unknown) {
  if (typeof input !== 'string' || input.length > 16000) throw Error(badTool)
  let obj: unknown
  try {
    obj = JSON.parse(input)
  } catch {
    throw Error(badTool)
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw Error(badTool)
  return obj as Data
}

export class Extensions {
  private store: Store
  private skills = new Map<string, Skill>()
  private servers = new Map<string, SavedServer>()
  private configured = new Map<string, Target>()
  private pending = new Set<string>()
  constructor(store: Store, config: Record<string, Target> = {}) {
    this.store = store
    const db = store.db
    for (const row of db.prepare('SELECT kind, data FROM extensions ORDER BY name').all()) {
      const item = JSON.parse(String(row.data))
      if (row.kind === 'skill') this.skills.set(item.name, item)
      else if (!item.local || Object.hasOwn(config, item.name)) this.servers.set(item.name, item)
    }
    for (const [name, target] of Object.entries(config)) {
      validName(name)
      if (!target || typeof target !== 'object') throw Error(invalid)
      if ('url' in target) {
        target.url = address(target.url)
        if (
          target.token &&
          (typeof target.token !== 'string' ||
            target.token.length < 6 ||
            target.url.includes(target.token) ||
            name.includes(target.token))
        )
          throw Error(invalid)
      } else {
        if (!target.args) target.args = []
        if (
          typeof target.command !== 'string' ||
          !target.command.trim() ||
          !Array.isArray(target.args) ||
          target.args.some((s) => typeof s !== 'string') ||
          (target.env && Object.values(target.env).some((v) => typeof v !== 'string'))
        )
          throw Error(invalid)
      }
      this.configured.set(name, target)
      const current = this.servers.get(name)
      if (current && !current.local) throw Error('MCP server name conflicts with a saved server')
      if (!current || current.fingerprint !== hash(target)) {
        this.writeServer({
          name,
          ...empty(),
          local: true,
          hasToken: 'url' in target && !!target.token,
          url: 'url' in target ? target.url : 'stdio',
          tools: [],
          fingerprint: hash(target),
        })
      }
    }
    for (const row of db.prepare("SELECT name,data FROM extensions WHERE kind='server'").all()) {
      if (JSON.parse(String(row.data)).local && !this.configured.has(String(row.name)))
        db.prepare("DELETE FROM extensions WHERE kind='server' AND name=?").run(row.name)
    }
  }

  private writeServer(server: Server & { fingerprint?: string }) {
    const saved = { ...server, version: randomUUID() }
    this.store.db
      .prepare("INSERT OR REPLACE INTO extensions VALUES('server',?,?)")
      .run(saved.name, JSON.stringify(saved))
    this.servers.set(saved.name, saved)
  }
  private writeSkill(skill: Skill) {
    this.store.db
      .prepare("INSERT OR REPLACE INTO extensions VALUES('skill',?,?)")
      .run(skill.name, JSON.stringify(skill))
    this.skills.set(skill.name, skill)
  }
  private target(server: Server): Target {
    if (server.local) {
      const target = this.configured.get(server.name)
      if (!target) throw Error(unavailable)
      return target
    }
    const token = server.hasToken ? this.store.key(vaultId(server.name)) : undefined
    if (server.hasToken && !token) throw Error(unavailable)
    return { url: server.url, token }
  }
  private safe(text: string, target?: Target) {
    if (this.store.clean(text) !== text) throw Error(noSecrets)
    if (target) {
      const secrets = 'url' in target ? [target.token] : Object.values(target.env ?? {})
      if (secrets.some((s) => s && (text.includes(s) || text.includes(JSON.stringify(s).slice(1, -1)))))
        throw Error(noSecrets)
    }
    return text
  }
  library(): Library {
    return {
      skills: [...this.skills.values()],
      servers: [...this.servers.values()].map(({ version, fingerprint, ...s }) => s),
    }
  }

  async update(data: Data, signal?: AbortSignal) {
    const { action } = data
    if (action === 'import') {
      const skill = parseSkill({ markdown: data.markdown as string, zip: data.zip as string })
      this.safe(JSON.stringify(skill))
      if (this.skills.has(skill.name)) throw Error(exists)
      this.writeSkill({ ...skill, ...empty() })
      return
    }
    const name = validName(data.name)
    if (this.pending.has(name)) throw Error('This MCP server is busy.')
    const skill = this.skills.get(name),
      server = this.servers.get(name)
    if (action === 'skill' || action === 'server') {
      const { enabled, agents } = data
      if (
        typeof enabled !== 'boolean' ||
        !Array.isArray(agents) ||
        agents.some((id) => !this.store.state.agents.some((a) => a.id === id))
      )
        throw Error(invalid)
      const access = { enabled, agents: [...new Set<string>(agents)] }
      if (action === 'skill' && skill) this.writeSkill({ ...skill, ...access })
      else if (action === 'server' && server) {
        if (enabled && !server.tools.length)
          throw Error('Refresh the tool list before enabling this server.')
        this.writeServer({ ...server, ...access })
      } else throw Error(invalid)
      return
    }
    if (action === 'delete-skill' && skill) {
      this.store.db.prepare("DELETE FROM extensions WHERE kind='skill' AND name=?").run(name)
      this.skills.delete(name)
      return
    }
    if (action === 'delete-server' && server && !server.local) {
      this.store.db.prepare("DELETE FROM extensions WHERE kind='server' AND name=?").run(name)
      this.store.setKey(vaultId(name), '')
      this.servers.delete(name)
      return
    }
    if (action !== 'connect' && action !== 'refresh') throw Error(invalid)
    if (action === 'connect' && server) throw Error(exists)
    if (action === 'refresh' && !server) throw Error(invalid)
    if (
      data.token !== undefined &&
      (typeof data.token !== 'string' || data.token.length > 4096 || /[\r\n\0]/.test(data.token))
    )
      throw Error(invalid)
    const token = typeof data.token === 'string' ? data.token.trim() : ''
    const target: Target = server ? this.target(server) : { url: address(data.url), token }
    if (!server) {
      if (token && token.length < 6) throw Error('API key is too short')
      this.safe(name + ' ' + ('url' in target ? target.url : ''), target)
    }
    this.pending.add(name)
    try {
      const tools = await listTools(target, signal)
      this.safe(JSON.stringify(tools), target)
      if (!tools.length) throw Error('No MCP tools were advertised.')
      if (server && this.servers.get(name)?.version !== server.version) throw Error(unavailable)
      if (!server) this.store.setKey(vaultId(name), token)
      this.writeServer(
        server
          ? { ...server, tools, enabled: false }
          : {
              name,
              ...empty(),
              local: false,
              url: 'url' in target ? target.url : '',
              hasToken: !!token,
              tools,
            },
      )
    } finally {
      this.pending.delete(name)
    }
  }

  // Grant changes replace complete library entries. A shallow copy can undo
  // a failed removal without resetting in-flight discovery requests.
  accessRollback() {
    const skills = new Map(this.skills)
    const servers = new Map(this.servers)
    return () => {
      this.skills = skills
      this.servers = servers
    }
  }
  removeAgent(id: string) {
    // Never widen access if the only agent granted access is removed.
    const without = (item: Access) => {
      const agents = item.agents.filter((a) => a !== id)
      return { agents, enabled: item.enabled && agents.length > 0 }
    }
    for (const skill of this.skills.values()) {
      if (skill.agents.includes(id)) this.writeSkill({ ...skill, ...without(skill) })
    }
    for (const server of this.servers.values()) {
      if (server.agents.includes(id)) this.writeServer({ ...server, ...without(server) })
    }
  }
  list(id: string) {
    return {
      skills: [...this.skills.values()]
        .filter((s) => allowed(s, id))
        .map(({ name, description }) => ({ name, description })),
      servers: [...this.servers.values()]
        .filter((s) => allowed(s, id))
        .map((s) => ({ name: s.name, tools: s.tools.map((t) => t.name) })),
    }
  }
  select(name: string) {
    const skill = this.skills.get(name)
    if (!skill?.enabled || !this.store.state.agents.some((a) => allowed(skill, a.id)))
      throw Error(unavailable)
    return skill.name
  }
  read(id: string, name: string, path = 'SKILL.md') {
    const skill = this.skills.get(name)
    if (!skill || !allowed(skill, id)) throw Error(unavailable)
    if (!path || path === 'SKILL.md')
      return { name, instructions: this.safe(skill.instructions), references: Object.keys(skill.files) }
    if (!Object.hasOwn(skill.files, path)) throw Error('File not found')
    return this.safe(skill.files[path])
  }
  context(id: string, selected?: string) {
    const list = this.list(id)
    const activate = selected && list.skills.some((s) => s.name === selected)
    if (!list.skills.length && !list.servers.length) return {}
    return {
      extensions: {
        skills: list.skills.slice(0, 64).map((s) => ({ ...s, description: s.description.slice(0, 240) })),
        servers: list.servers.slice(0, 32).map((s) => ({ ...s, tools: s.tools.slice(0, 32) })),
        ...(activate ? { selected: this.read(id, selected) } : {}),
      },
    }
  }
  tools(id: string, name: string, tool?: string) {
    const server = this.servers.get(name)
    if (!server || !allowed(server, id)) throw Error(unavailable)
    if (!tool) return server.tools.map((t) => ({ name: t.name, description: t.description.slice(0, 140) }))
    const match = server.tools.find((t) => t.name === tool)
    if (!match) throw Error(badTool)
    return match
  }
  prepare(id: string, server: string, tool: string, input: string, direct = false): External {
    if (!tool) throw Error(badTool)
    this.tools(id, server, tool)
    const version = this.servers.get(server)!.version
    const args = this.safe(JSON.stringify(checked(input)), this.target(this.servers.get(server)!))
    if (/[\u202a-\u202e\u2066-\u2069]/.test(args)) throw Error(badTool)
    return { server, tool, input: args, version, direct }
  }
  destination(id: string, request: External) {
    const server = this.servers.get(request.server)
    if (!server || server.version !== request.version) throw Error(unavailable)
    this.tools(id, request.server, request.tool)
    return server.url
  }
  async call(id: string, request: External, signal: AbortSignal) {
    this.destination(id, request)
    const server = this.servers.get(request.server)!
    const target = this.target(server)
    const args = checked(this.safe(request.input, target))
    try {
      const result = await callTool(target, request.tool, args, signal)
      return this.safe(result, target)
    } catch {
      throw Error(signal.aborted ? 'MCP request canceled.' : failed)
    }
  }
}
