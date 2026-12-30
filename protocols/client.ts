import { appVersion } from '../engine/version.ts'
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

type Http = { url: string; token?: string }
type Stdio = { command: string; args: string[]; env?: Record<string, string> }
export type Target = Http | Stdio
type Json = Record<string, unknown>
type Tool = { name: string; description: string; inputSchema: Json }
type Send = (message: Json) => Promise<void>
type Request = (method: string, params: Json) => Promise<Json>
type Transport = { exchange: (message: Json) => Promise<Json>; close: () => Promise<void> }
type Session = {
  signal: AbortSignal
  version?: string
  secrets: Set<string>
  remaining: number
}
const versions = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']
const toolName = /^[a-zA-Z0-9_.-]{1,128}$/

function object(value: unknown): value is Json {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

// Cap the entire interaction, including notifications and unterminated lines.
async function* chunks(source: AsyncIterable<Uint8Array>, state: Session) {
  const decoder = new TextDecoder('utf-8', { fatal: true })
  for await (const chunk of source) {
    state.remaining -= chunk.byteLength
    if (state.remaining < 0) throw Error()
    yield decoder.decode(chunk, { stream: true })
  }
  yield decoder.decode()
}

async function* lines(source: AsyncIterable<Uint8Array>, state: Session) {
  let rest = ''
  for await (const text of chunks(source, state)) {
    const parts = text.split('\n')
    parts[0] = rest + parts[0]
    rest = parts.pop()!
    for (const line of parts) yield line.replace(/\r$/, '')
  }
  if (rest) yield rest
}

function encode(message: Json) {
  const data = JSON.stringify({ jsonrpc: '2.0', ...message })
  if (Buffer.byteLength(data) > 128 * 1024) throw Error()
  return data
}

// We advertise no client capabilities. In particular a server cannot prompt a
// model, solicit user data or enumerate filesystem roots via this connection.
async function receive(raw: string, id: unknown, send: Send): Promise<Json | undefined> {
  const packet = JSON.parse(raw)
  if (!object(packet) || packet.jsonrpc !== '2.0') throw Error()
  if (typeof packet.method === 'string') {
    if (packet.id !== undefined) {
      if (typeof packet.id !== 'string' && typeof packet.id !== 'number') throw Error()
      await send(
        packet.method === 'ping'
          ? { id: packet.id, result: {} }
          : { id: packet.id, error: { code: -32601, message: 'Method not found' } },
      )
    }
    return
  }
  if (packet.id !== id || packet.error !== undefined || !object(packet.result)) throw Error()
  return packet.result
}

async function* body(response: Response) {
  const reader = response.body!.getReader()
  try {
    for (;;) {
      const next = await reader.read()
      if (next.done) return
      yield next.value
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
}

function http(target: Http, state: Session): Transport {
  const url = new URL(target.url)
  const local = url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if ((!local && url.protocol !== 'https:') || url.username || url.password || url.hash) throw Error()
  const headers: Record<string, string> = {
    accept: 'application/json, text/event-stream',
    'content-type': 'application/json',
  }
  if (target.token) {
    state.secrets.add(target.token)
    headers.authorization = 'Bearer ' + target.token
  }

  async function post(message: Json, signal = state.signal) {
    if (state.version) headers['mcp-protocol-version'] = state.version
    const response = await fetch(url, {
      signal,
      method: 'POST',
      headers,
      body: encode(message),
      redirect: 'error',
      credentials: 'omit',
    })
    if (!response.ok) {
      await response.body?.cancel()
      throw Error()
    }
    if (message.method === 'initialize') {
      const id = response.headers.get('mcp-session-id')
      if (id) {
        if (!/^[!-~]{1,2048}$/.test(id)) {
          await response.body?.cancel()
          throw Error()
        }
        headers['mcp-session-id'] = id
        state.secrets.add(id)
      }
    }
    return response
  }
  const send: Send = async (message) => {
    const response = await post(message)
    await response.body?.cancel()
  }
  async function exchange(message: Json) {
    if (message.id === undefined) {
      await send(message)
      return {}
    }
    try {
      return await readResponse(message)
    } catch (error) {
      // Closing an HTTP stream alone doesn't explicitly cancel an MCP call.
      // Don't issue a cancellation for the initial handshake.
      if (state.signal.aborted && state.version) {
        await post(
          { method: 'notifications/cancelled', params: { requestId: message.id } },
          AbortSignal.timeout(800),
        )
          .then((response) => response.body?.cancel())
          .catch(() => {})
      }
      throw error
    }
  }
  async function readResponse(message: Json) {
    let response = await post(message)
    // A reconnect is a GET for the outstanding response. Never replay the
    // tool POST, which might have had externally visible side effects.
    for (let attempt = 0; attempt < 4; attempt++) {
      const mime = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
      if (mime === 'application/json' && response.ok) {
        let raw = ''
        for await (const text of chunks(body(response), state)) raw += text
        const result = await receive(raw, message.id, send)
        if (result) return result
        throw Error()
      }
      if (mime !== 'text/event-stream' || !response.ok) {
        await response.body?.cancel()
        throw Error()
      }
      let data: string[] = [],
        eventId = '',
        retry = 1000
      for await (const line of lines(body(response), state)) {
        if (line.startsWith('id:')) eventId = line.slice(3).trim()
        else if (/^retry: *[0-9]+$/.test(line)) retry = Number(line.slice(6))
        else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''))
        else if (!line) {
          const raw = data.join('\n')
          data = []
          if (!raw.trim()) continue
          const result = await receive(raw, message.id, send)
          if (result) return result
        }
      }
      if (attempt === 3 || !/^[ -~]{1,2048}$/.test(eventId) || retry > 30000) throw Error()
      await delay(retry, undefined, { signal: state.signal })
      response = await fetch(url, {
        signal: state.signal,
        redirect: 'error',
        credentials: 'omit',
        headers: { ...headers, accept: 'text/event-stream', 'last-event-id': eventId },
      })
    }
    throw Error()
  }
  async function close() {
    if (headers['mcp-session-id']) {
      const response = await fetch(url, {
        method: 'DELETE',
        signal: AbortSignal.timeout(1000),
        headers,
        redirect: 'error',
        credentials: 'omit',
      })
      await response.body?.cancel()
    }
  }
  return { exchange, close }
}

// Only an administrator can supply a program, arguments and explicit env.
// A fresh directory limits accidental file reuse. Trusted programs still
// run with the server account's permissions.
function stdio(target: Stdio, state: Session, cwd: string): Transport {
  const env: NodeJS.ProcessEnv = { HOME: cwd, TMPDIR: cwd, USERPROFILE: cwd, TMP: cwd, TEMP: cwd }
  for (const key of ['PATH', 'SystemRoot', 'LANG']) if (process.env[key]) env[key] = process.env[key]
  for (const [key, value] of Object.entries(target.env ?? {})) {
    if (!/^[A-Za-z_][A-Za-z_0-9]*$/.test(key) || typeof value !== 'string') throw Error()
    env[key] = value
    if (value) state.secrets.add(value)
  }
  const child = spawn(target.command, target.args, {
    cwd,
    env,
    shell: false,
    windowsHide: true,
    detached: process.platform !== 'win32',
    stdio: ['pipe', 'pipe', 'ignore'],
  })
  const closed = new Promise<void>((resolve) => child.once('close', () => resolve()))
  const kill = () => {
    if (child.pid) {
      try {
        if (process.platform === 'win32') child.kill('SIGKILL')
        else process.kill(-child.pid, 'SIGKILL')
      } catch {
        /* Already stopped. */
      }
    }
    child.stdin.destroy()
    child.stdout.destroy()
  }
  child.once('error', kill)
  child.stdin.on('error', kill)
  child.stdout.on('error', kill)
  state.signal.addEventListener('abort', kill, { once: true })
  const source = lines(child.stdout, state)
  const send: Send = async (message) => {
    state.signal.throwIfAborted()
    child.stdin.write(encode(message) + '\n')
  }
  async function exchange(message: Json) {
    await send(message)
    if (message.id === undefined) return {}
    for (;;) {
      const next = await source.next()
      if (next.done) throw Error()
      if (!next.value.trim()) continue
      const result = await receive(next.value, message.id, send)
      if (result) return result
    }
  }
  async function close() {
    child.stdin.end()
    await Promise.race([closed, delay(200, undefined, { ref: false })])
    state.signal.removeEventListener('abort', kill)
    kill()
    await source.return(undefined)
  }
  return { exchange, close }
}

async function session<T>(
  target: Target,
  signal: AbortSignal | undefined,
  run: (request: Request) => Promise<T>,
) {
  const state: Session = {
    signal: AbortSignal.any([AbortSignal.timeout(30000), ...(signal ? [signal] : [])]),
    secrets: new Set<string>(),
    remaining: 2 * 1024 * 1024,
  }
  let wire: Transport | undefined, cwd: string | undefined
  try {
    state.signal.throwIfAborted()
    if ('url' in target) wire = http(target, state)
    else {
      cwd = mkdtempSync(join(tmpdir(), 'relay-mcp-'))
      wire = stdio(target, state, cwd)
    }
    let id = 0
    const request: Request = (method, params) => wire!.exchange({ id: ++id, method, params })
    const init = await request('initialize', {
      protocolVersion: versions[0],
      capabilities: {},
      clientInfo: { name: 'relay', version: appVersion },
    })
    if (
      typeof init.protocolVersion !== 'string' ||
      !versions.includes(init.protocolVersion) ||
      !object(init.capabilities) ||
      !object(init.capabilities.tools)
    )
      throw Error()
    state.version = init.protocolVersion
    await wire.exchange({ method: 'notifications/initialized' })
    const result = await run(request)
    state.signal.throwIfAborted()
    const serialized = JSON.stringify(result)
    for (const secret of state.secrets) {
      const escaped = JSON.stringify(secret).slice(1, -1)
      if (serialized.includes(escaped) || (typeof result === 'string' && result.includes(escaped)))
        throw Error()
    }
    return result
  } catch {
    throw Error(
      signal?.aborted ? 'MCP request canceled.' : 'MCP request failed. Check the server and tool settings.',
    )
  } finally {
    await wire?.close().catch(() => {})
    if (cwd) {
      try {
        rmSync(cwd, { recursive: true, force: true, maxRetries: 2 })
      } catch {
        throw Error('MCP request failed. Check the server and tool settings.')
      }
    }
  }
}

export async function listTools(target: Target, signal?: AbortSignal): Promise<Tool[]> {
  return session(target, signal, async (request) => {
    const tools: Tool[] = []
    const seen = new Set<string>()
    let cursor: string | undefined
    for (let page = 0; page < 20; page++) {
      const result = await request('tools/list', cursor ? { cursor } : {})
      if (!Array.isArray(result.tools)) throw Error()
      for (const row of result.tools) {
        if (
          !object(row) ||
          typeof row.name !== 'string' ||
          !toolName.test(row.name) ||
          seen.has(row.name) ||
          !object(row.inputSchema) ||
          row.inputSchema.type !== 'object' ||
          tools.length >= 256
        )
          throw Error()
        seen.add(row.name)
        tools.push({
          name: row.name,
          description: typeof row.description === 'string' ? row.description.slice(0, 2000) : '',
          inputSchema: row.inputSchema,
        })
      }
      if (result.nextCursor == null || result.nextCursor === '') return tools
      if (typeof result.nextCursor !== 'string' || result.nextCursor.length > 8192) throw Error()
      cursor = result.nextCursor
    }
    throw Error()
  })
}

export async function callTool(
  target: Target,
  name: string,
  args: Json,
  signal?: AbortSignal,
): Promise<string> {
  return session(target, signal, async (request) => {
    if (!toolName.test(name) || !object(args)) throw Error()
    const result = await request('tools/call', { name, arguments: args })
    if (result.isError) throw Error()
    let text = ''
    if (object(result.structuredContent)) text = JSON.stringify(result.structuredContent)
    else if (Array.isArray(result.content)) {
      text = result.content
        .map((block) => {
          if (!object(block)) throw Error()
          if (block.type === 'text' && typeof block.text === 'string') return block.text
          if (
            block.type === 'resource' &&
            object(block.resource) &&
            typeof block.resource.text === 'string'
          )
            return block.resource.text
          throw Error()
        })
        .join('\n')
    } else throw Error()
    if (text.length > 32000) throw Error()
    return text.trim()
  })
}
