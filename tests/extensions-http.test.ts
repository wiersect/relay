import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { Engine } from '../engine/engine.ts'
import type { Board } from '../engine/types.ts'
import { providers } from '../providers/registry.ts'
import { app } from '../server/http.ts'
import { authenticated, client } from './session.ts'

async function listen(server: Server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  return address.port
}
async function close(server: Server) {
  const done = once(server, 'close')
  server.close()
  server.closeAllConnections()
  await done
}

test('authenticated MCP connections survive restart, keep bearer secrets private and respect rejections', async (t) => {
  const token = 'private-mcp-token-for-local-test'
  const route = '/api/extensions'
  const name = 'lookup'
  let calls = 0,
    lists = 0,
    reflect = false
  const remote = createServer(async (req, res) => {
    if (req.headers.authorization !== 'Bearer ' + token) return res.writeHead(401).end()
    let raw = ''
    for await (const chunk of req) raw += chunk
    const { id, method } = JSON.parse(raw)
    if (method === 'notifications/initialized') return res.writeHead(202).end()
    if (method === 'tools/list') lists++
    if (method === 'tools/call') calls++
    const tool = {
      name: 'search',
      description: reflect ? token : 'Search docs',
      inputSchema: { type: 'object' },
    }
    const result =
      method === 'initialize'
        ? { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name, version: '1' } }
        : method === 'tools/list'
          ? { tools: [tool] }
          : { content: [{ type: 'text', text: token }] }
    res
      .writeHead(200, { 'content-type': 'application/json' })
      .end(JSON.stringify({ jsonrpc: '2.0', id, result }))
  })
  const url = 'http://127.0.0.1:' + (await listen(remote)) + '/mcp'
  const dir = mkdtempSync(join(tmpdir(), 'relay-ext-http-'))
  t.after(async () => {
    await close(remote)
    rmSync(dir, { recursive: true, force: true })
  })
  async function run(first: boolean, check: (user: ReturnType<typeof client>) => Promise<void>) {
    const engine = new Engine(dir, providers())
    const server = app(engine)
    engine.port = await listen(server)
    engine.tick()
    try {
      const origin = 'http://127.0.0.1:' + engine.port
      const guest = client(origin)
      assert.equal((await guest.request(route)).status, 401)
      assert.equal((await guest.post(route, { action: 'connect', name, url, token })).status, 401)
      await check(await authenticated(origin, first))
    } finally {
      await close(server)
      engine.close()
    }
  }
  async function safe(reply: Promise<Response>, status = 200) {
    const res = await reply
    const body = await res.text()
    assert.ok(!body.includes(token))
    assert.equal(res.status, status)
    return JSON.parse(body)
  }
  await run(true, async (user) => {
    await safe(user.post(route, { action: 'connect', name, url, token }))
    const saved = (await safe(user.request(route))).servers[0]
    assert.equal(saved.hasToken, true)
    assert.equal(saved.enabled, false)
    assert.equal(saved.tools[0].name, 'search')
    assert.equal(lists, 1)
  })
  for (const file of readdirSync(dir, { withFileTypes: true })) {
    if (file.isFile()) assert.ok(!readFileSync(join(dir, file.name)).includes(token))
  }
  await run(false, async (user) => {
    assert.equal((await safe(user.request(route))).servers[0].hasToken, true)
    await safe(user.post(route, { action: 'refresh', name }))
    assert.equal(lists, 2)
    reflect = true
    await safe(user.post(route, { action: 'refresh', name }), 400)
    await safe(user.post(route, { action: 'server', name, enabled: true, agents: ['A'] }))
    await safe(user.post('/api/chat', { text: '/mcp lookup unknown {}' }), 400)
    async function board(): Promise<Board> {
      return safe(user.request('/api/board'))
    }
    for (const allow of [false, true]) {
      await safe(user.post('/api/chat', { text: '/mcp lookup search ' + JSON.stringify({ query: token }) }))
      const [approval] = (await board()).approvals
      assert.equal(approval.mcp, 'lookup.search')
      assert.equal(calls, 0)
      await safe(user.post('/api/approval', { id: approval.id, allow }))
      let state = await board()
      for (let i = 0; i < 200 && state.replying; i++) {
        await delay(10)
        state = await board()
      }
      assert.equal(state.replying, 0)
      assert.equal(state.approvals.length, 0)
      assert.equal(calls, allow ? 1 : 0)
      assert.match(state.chat.at(-1)!.text, allow ? /MCP request failed/ : /rejected/i)
      assert.ok(state.logs.length > 0)
    }
    await safe(user.post(route, { action: 'delete-server', name }))
    assert.deepEqual((await safe(user.request(route))).servers, [])
  })
})
