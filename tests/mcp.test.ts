import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { execFile } from 'node:child_process'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtempSync, rmSync } from 'node:fs'
import { toolDefinitions, type ToolDefinition } from '../protocols/mcp.ts'

const entry = fileURLToPath(new URL('../protocols/mcp.ts', import.meta.url))
const token = 'test-session-token'
const start = [
  {
    id: 1,
    method: 'initialize',
    params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } },
  },
  { method: 'notifications/initialized' },
]
function call(id: number, name: string, args = {}) {
  return { id, method: 'tools/call', params: { name, arguments: args } }
}

// Exercise the executable across the same pipe boundary an actual CLI uses.
async function session(env: NodeJS.ProcessEnv, messages: (object | string)[]) {
  return new Promise<Map<number, ReturnType<typeof JSON.parse>>>((resolve, reject) => {
    const processHandle = execFile(
      process.execPath,
      [entry],
      {
        env: { RELAY_MCP_TOKEN: token, ...env },
        timeout: 8000,
        encoding: 'utf8',
      },
      (err, stdout) => {
        if (err) return reject(err)
        try {
          assert.equal(stdout.includes(token), false)
          const replies = stdout
            .trim()
            .split('\n')
            .map((line) => JSON.parse(line))
          for (const response of replies) assert.equal(response.jsonrpc, '2.0')
          resolve(new Map(replies.map((item) => [item.id, item])))
        } catch (error) {
          reject(error)
        }
      },
    )
    processHandle.stdin!.end(
      messages
        .map((msg) => (typeof msg === 'string' ? msg : JSON.stringify({ jsonrpc: '2.0', ...msg })))
        .join('\n') + '\n',
    )
  })
}

test('MCP negotiates the protocol and restricts the worker catalog', async () => {
  const results = await session({}, [
    ...start,
    { id: 2, method: 'tools/list' },
    call(3, 'plan'),
    call(4, 'write_file', { path: 'a.txt' }),
    { id: 5, method: 'missing' },
    call(6, 'board'),
    { id: 7, method: 'ping' },
    call(8, 'manage_agent', { action: 'restart', id: 'B' }),
    call(9, 'manage_task', { action: 'retry', id: 'T1', owner: '' }),
    call(10, 'add_task', { id: 'T1', owner: 'B', title: 'Review', details: 'Check results' }),
  ])
  assert.equal(results.size, 10)
  for (const id of [8, 9, 10]) assert.equal(results.get(id).error.code, -32602)
  assert.equal(results.get(1).result.protocolVersion, '2025-06-18')
  assert.deepEqual(results.get(2).result.tools, toolDefinitions(false))
  assert.equal(results.get(3).error.code, -32602)
  assert.match(results.get(4).result.content[0].text, /Invalid arguments/)
  assert.equal(results.get(5).error.code, -32601)
  assert.equal(results.get(6).result.isError, true)
  assert.deepEqual(results.get(7).result, {})
})

test('CLI Coordinator forwards valid plans over loopback and cannot use worker commands', async (t) => {
  const received: unknown[] = []
  const server = createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    received.push([req.method, req.url, req.headers.authorization, JSON.parse(body)])
    res.end(JSON.stringify({ accepted: 1 }))
  })
  server.listen(0, '127.0.0.1')
  t.after(() => {
    server.close()
  })
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  const task = { owner: 'B', title: 'UI', details: 'List notes', dependencies: [] }
  const plan = { contract: 'GET /notes returns strings', tasks: [task] }
  const result = await session({ RELAY_COORDINATOR: '1', RELAY_PORT: String(address.port) }, [
    ...start,
    { id: 2, method: 'tools/list' },
    call(3, 'plan', plan),
    call(4, 'shell', { command: 'pwd' }),
    call(5, 'plan', { ...plan, tasks: [{ ...task, dependencies: [-1] }] }),
    call(6, 'manage_agent', { action: 'reset', id: 'B' }),
    call(7, 'manage_task', { action: 'disable', id: 'T1', owner: 'C' }),
    call(8, 'manage_agent', { action: 'disable', id: 'B' }),
    call(9, 'manage_task', { action: 'retry', id: 'T1', owner: '' }),
    call(10, 'add_task', { id: 'T1', owner: 'C', title: 'Review', details: 'Check results' }),
  ])
  const names = result.get(2).result.tools.map((tool: ToolDefinition) => tool.name)
  assert.deepEqual(names, [
    'board',
    'message',
    'ask_help',
    'notes',
    'inbox',
    'list_files',
    'read_file',
    'list_extensions',
    'read_skill',
    'mcp_tools',
    'mcp_call',
    'plan',
    'manage_agent',
    'manage_task',
    'add_task',
    'reply',
  ])
  assert.equal(result.get(6).result.isError, true)
  assert.equal(result.get(7).result.isError, true)
  const requests = [
    { name: 'plan', arguments: plan },
    { name: 'manage_agent', arguments: { action: 'disable', id: 'B' } },
    { name: 'manage_task', arguments: { action: 'retry', id: 'T1', owner: '' } },
    { name: 'add_task', arguments: { id: 'T1', owner: 'C', title: 'Review', details: 'Check results' } },
  ]
  assert.deepEqual(
    received.map((row) => JSON.stringify(row)).sort(),
    requests
      .map((request) => JSON.stringify(['POST', '/internal/tools', 'Bearer ' + token, request]))
      .sort(),
  )
  assert.deepEqual(JSON.parse(result.get(3).result.content[0].text), { accepted: 1 })
  assert.equal(result.get(4).error.code, -32602)
  assert.equal(result.get(5).result.isError, true)
})

test(
  'Unix socket handles tool errors and redacts credentials',
  { skip: process.platform === 'win32' },
  async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'relay-mcp-'))
    const socket = join(dir, 'tools.sock')
    const server = createServer((_req, res) => {
      res.writeHead(403).end(JSON.stringify({ error: 'Expired ' + token }))
    })
    t.after(() => {
      server.close()
      rmSync(dir, { recursive: true, force: true })
    })
    server.listen(socket)
    await once(server, 'listening')
    const replies = await session({ RELAY_SOCKET: socket }, [...start, call(2, 'board')])
    assert.equal(replies.get(2).result.isError, true)
    assert.equal(replies.get(2).result.content[0].text, 'Expired [redacted]')
  },
)

test('a cancelled request emits no response, and parsing recovers after malformed JSON', async () => {
  const replies = await session({ RELAY_PORT: '1' }, [
    '{',
    ...start,
    call(2, 'board'),
    { method: 'notifications/cancelled', params: { requestId: 2 } },
    { id: 3, method: 'ping' },
  ])
  assert.equal([...replies.values()][0].error.code, -32700)
  assert.equal(replies.has(2), false)
  assert.deepEqual(replies.get(3).result, {})
})
