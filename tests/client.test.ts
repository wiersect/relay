import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { createServer, type ServerResponse } from 'node:http'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { existsSync } from 'node:fs'
import { listTools, callTool } from '../protocols/client.ts'

const token = 'test-local-token-9b0f'
const sessionId = 'private-test-id-21c7'
type Packet = { id: number; method: string; params: Record<string, unknown> }
const init = {
  protocolVersion: '2025-06-18',
  capabilities: { tools: {} },
  serverInfo: { name: 'local', version: '1' },
}
const rpc = (id: number, result: unknown) => ({ jsonrpc: '2.0', id, result })
const tool = (name: string) => ({
  name,
  description: 'Test tool',
  inputSchema: { type: 'object', properties: {} },
})

async function local(t: TestContext, reply: (res: ServerResponse, packet: Packet) => void) {
  const requests: Packet[] = []
  const issues: string[] = []
  let closed = 0
  const server = createServer(async (req, res) => {
    if (req.headers.authorization !== 'Bearer ' + token) issues.push('missing authorization')
    if (req.url !== '/mcp') issues.push('redirected')
    if (req.method === 'DELETE') {
      if (req.headers['mcp-session-id'] !== sessionId) issues.push('bad DELETE session')
      closed++
      res.writeHead(204).end()
      return
    }
    if (req.method === 'GET') {
      if (
        req.headers['last-event-id'] !== 'resume-in-progress' ||
        req.headers['mcp-session-id'] !== sessionId
      )
        issues.push('bad stream resume')
      const result = rpc(requests.at(-1)?.id ?? 0, { content: [{ type: 'text', text: 'finished' }] })
      res
        .writeHead(200, { 'content-type': 'text/event-stream' })
        .end('data: ' + JSON.stringify(result) + '\n\n')
      return
    }
    let source = ''
    for await (const data of req) source += data
    const packet: Packet = JSON.parse(source)
    requests.push(packet)
    if (packet.method === 'initialize') {
      res.writeHead(200, { 'content-type': 'application/json', 'mcp-session-id': sessionId })
      res.end(JSON.stringify(rpc(packet.id, init)))
      return
    }
    if (
      req.headers['mcp-session-id'] !== sessionId ||
      req.headers['mcp-protocol-version'] !== init.protocolVersion
    )
      issues.push('bad headers')
    if (!packet.method || packet.method.startsWith('notifications/')) {
      res.writeHead(202).end()
      return
    }
    reply(res, packet)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    const done = once(server, 'close')
    server.close()
    server.closeAllConnections()
    await done
    assert.deepEqual(issues, [])
  })
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  return {
    target: { url: 'http://127.0.0.1:' + address.port + '/mcp', token },
    requests,
    closed: () => closed,
  }
}

test('outbound Streamable HTTP negotiates a session, follows tool pagination and reads structured results', async (t) => {
  const fixture = await local(t, (res, { id, method, params }) => {
    const result =
      method === 'tools/list'
        ? params.cursor === 'next'
          ? { tools: [tool('docs.search')] }
          : { tools: [tool('docs.read')], nextCursor: 'next' }
        : { structuredContent: { found: true }, content: [{ type: 'text', text: 'fallback' }] }
    res
      .writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
      .end(JSON.stringify(rpc(id, result)))
  })
  assert.deepEqual(await listTools(fixture.target), [tool('docs.read'), tool('docs.search')])
  assert.equal(fixture.closed(), 1)
  assert.equal(await callTool(fixture.target, 'docs.search', { question: 'Relay' }), '{"found":true}')
  assert.equal(fixture.closed(), 2)
  assert.deepEqual(
    fixture.requests.map((item) => item.method),
    [
      'initialize',
      'notifications/initialized',
      'tools/list',
      'tools/list',
      'initialize',
      'notifications/initialized',
      'tools/call',
    ],
  )
  assert.deepEqual(fixture.requests.at(-1)?.params, {
    name: 'docs.search',
    arguments: { question: 'Relay' },
  })
  assert.ok(!JSON.stringify(fixture.requests).includes(token))
})

test('SSE handles notifications, split frames and server pings without waiting for EOF', async (t) => {
  const fixture = await local(t, (res, { id }) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.write(': keep alive\r\n\r\nid: 1\ndata:\n\n')
    res.write('data: {"jsonrpc":"2.0","method":"notifications/tools/list_changed"}\n\n')
    res.write('data: {"jsonrpc":"2.0","id":99,"method":"ping"}\n\n')
    res.write(
      'event: message\r\ndata: {"jsonrpc":"2.0",\r\ndata: "id":' +
        id +
        ', "result":{"content":[{"type":"text","te',
    )
    res.write('xt":"Bonjour 🎉"},{"type":"resource","resource":{"text":"你好"}}]}}\r\n\r\n')
  })
  assert.equal(await callTool(fixture.target, 'hello', {}), 'Bonjour 🎉\n你好')
  assert.deepEqual(fixture.requests.at(-1), rpc(99, {}))
  assert.equal(fixture.closed(), 1)
})

test('MCP failures, redirects, wrong response IDs, reflected secrets and oversized replies are rejected safely', async (t) => {
  const fixture = await local(t, (res, { id, params }) => {
    const name = params.name
    if (name === 'redirect') return res.writeHead(307, { location: '/other' }).end()
    res.writeHead(200, { 'content-type': 'application/json' })
    const text =
      name === 'token'
        ? token
        : name === 'session'
          ? sessionId
          : name === 'large'
            ? 'x'.repeat(2 * 1024 * 1024)
            : 'private detail'
    res.end(
      JSON.stringify(
        rpc(name === 'unknown-id' ? 77 : id, {
          isError: name === 'problem',
          content: [{ type: 'text', text }],
        }),
      ),
    )
  })
  for (const name of ['redirect', 'session', 'token', 'large', 'problem', 'unknown-id']) {
    await assert.rejects(callTool(fixture.target, name, {}), {
      message: 'MCP request failed. Check the server and tool settings.',
    })
  }
  for (const url of ['http://example.invalid', 'file:///tmp', 'https://login:password@example.invalid']) {
    await assert.rejects(listTools({ url }), /MCP request failed/)
  }
})

test('aborting a pending HTTP tool invocation ends the session', async (t) => {
  const controller = new AbortController()
  const fixture = await local(t, () => controller.abort())
  await assert.rejects(callTool(fixture.target, 'wait', {}, controller.signal), /MCP request canceled/)
  assert.equal(fixture.requests.at(-1)?.method, 'notifications/cancelled')
  assert.equal(fixture.requests.at(-1)?.params.requestId, fixture.requests.at(-2)?.id)
  assert.equal(fixture.closed(), 1)
})

test('resuming an interrupted event stream cannot duplicate an MCP tool POST', async (t) => {
  const fixture = await local(t, (res) => {
    res
      .writeHead(200, { 'content-type': 'text/event-stream' })
      .end('id: resume-in-progress\nretry: 5\ndata:\n\n')
  })
  assert.equal(await callTool(fixture.target, 'example', {}), 'finished')
  assert.equal(fixture.requests.filter((request) => request.method === 'tools/call').length, 1)
  assert.equal(fixture.closed(), 1)
})

test('stdio discovers Relay tools across an actual process boundary', async () => {
  const tools = await listTools({
    command: process.execPath,
    args: [fileURLToPath(new URL('../protocols/mcp.ts', import.meta.url))],
  })
  assert.ok(tools.some((tool) => tool.name === 'board'))
  assert.ok(tools.some((tool) => tool.name === 'write_file'))
})

const program = `
require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
  const {id,method,params}=JSON.parse(line)
  if (id==null) return
  if (method==='initialize') return console.log(JSON.stringify({jsonrpc:'2.0',id,result:${JSON.stringify(init)}}))
  if (params.name==='wait') return
  const text=params.name==='private'?process.env.KEY:JSON.stringify({cwd:process.cwd(),isolated:!process.env.RELAY_TEST_SENTINEL,setting:!!process.env.KEY,value:params.arguments.value})
  console.log(JSON.stringify({jsonrpc:'2.0',id,result:{content:[{type:'text',text}]}}))
})
`
const target = { command: process.execPath, args: ['-e', program], env: { KEY: token } }

test('stdio uses a disposable cwd, passes only configured env, and never exposes secrets or stderr', async (t) => {
  const previous = process.env.RELAY_TEST_SENTINEL
  process.env.RELAY_TEST_SENTINEL = 'sensitive'
  t.after(() => {
    if (previous === undefined) delete process.env.RELAY_TEST_SENTINEL
    else process.env.RELAY_TEST_SENTINEL = previous
  })
  const value = 'literal ; " spaces | pipes'
  const output = JSON.parse(await callTool(target, 'echo', { value }))
  assert.equal(output.isolated, true)
  assert.equal(output.setting, true)
  assert.equal(output.value, value)
  assert.equal(existsSync(output.cwd), false)
  await assert.rejects(callTool(target, 'private', {}), /MCP request failed/)
  for (const program of ['console.error("hidden"); process.exit(1)', 'console.log("bad response")']) {
    await assert.rejects(listTools({ command: process.execPath, args: ['-e', program] }), {
      message: 'MCP request failed. Check the server and tool settings.',
    })
  }
  await assert.rejects(
    listTools({ command: 'relay-no-such-mcp-test-program', args: [] }),
    /MCP request failed/,
  )
})

test('stdio aborts cleanly before launch and while waiting on a running program', async () => {
  await assert.rejects(listTools(target, AbortSignal.abort()), /MCP request canceled/)
  await assert.rejects(callTool(target, 'wait', {}, AbortSignal.timeout(350)), /MCP request canceled/)
})
