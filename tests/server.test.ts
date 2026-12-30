import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { get } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { strFromU8, unzipSync } from 'fflate'
import { Engine } from '../engine/engine.ts'
import type { Board } from '../engine/types.ts'
import { providers } from '../providers/registry.ts'
import { app } from '../server/http.ts'
import { authenticated, type client } from './session.ts'

async function start(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'relay-server-'))
  const engine = new Engine(dir, providers())
  const server = app(engine).listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    const closed = once(server, 'close')
    server.close()
    server.closeAllConnections()
    await closed
    engine.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  engine.port = address.port
  engine.tick()
  const url = 'http://127.0.0.1:' + address.port
  return authenticated(url)
}

async function events(request: ReturnType<typeof client>['request']) {
  const res = await request('/api/events', { signal: AbortSignal.timeout(35_000) })
  assert.match(res.headers.get('content-type') ?? '', /text\/event-stream/)
  const reader = res.body!.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  return async (accept: (state: Board) => boolean): Promise<Board> => {
    for (;;) {
      const end = buffer.indexOf('\n\n')
      if (end < 0) {
        const chunk = await reader.read()
        assert.equal(chunk.done, false)
        buffer += decoder.decode(chunk.value, { stream: true })
        continue
      }
      const frame = buffer.slice(0, end)
      buffer = buffer.slice(end + 2)
      if (!frame.startsWith('data: ')) continue
      const state: Board = JSON.parse(frame.slice(6))
      if (accept(state)) return state
    }
  }
}

test('mock build streams changes, requests approval and serves a sandboxed preview, diff and ZIP', async (t) => {
  const { request: read, post } = await start(t)
  const next = await events(read)
  const initial = await next(() => true)
  assert.equal(initial.tasks.length, 0)
  const response = await post('/api/chat', { text: 'Build a habit tracker and run tests' })
  assert.equal(response.status, 200)
  const pending = await next(
    (b) => b.approvals.length > 0 || b.tasks.some((task) => task.status === 'Failed'),
  )
  assert.ok(pending.revision > initial.revision)
  assert.equal(pending.chat.at(-1)?.from, 'A')
  assert.ok(pending.messages.length >= 2)
  assert.deepEqual(pending.files, ['app.mjs', 'index.html'])
  const [request] = pending.approvals
  assert.equal(request.verification, true)
  assert.equal(request.command, 'node --check app.mjs')
  assert.equal((await post('/api/approval', { id: request.id, allow: true })).status, 200)
  const final = await next((b) => b.tasks.every((task) => ['Done', 'Failed'].includes(task.status)))
  const checked = final.tasks.find((task) => task.id === request.task)!
  assert.equal(final.approvals.length, 0)
  if (checked.error?.includes('Sandbox unavailable')) {
    assert.equal(checked.status, 'Failed')
    assert.deepEqual(final.files, pending.files)
    t.diagnostic('Sandbox unavailable. Verified that the engine withheld untested changes.')
  } else {
    assert.ok(
      final.tasks.every((task) => task.status === 'Done'),
      checked.error,
    )
    assert.ok(checked.checks.includes('Approved command passed'))
    assert.deepEqual(final.files, ['README.md', 'app.mjs', 'index.html'])
  }

  const file = await (await read('/api/file?path=index.html')).json()
  assert.match(file.content, /Daily habits/)
  assert.match(file.patch, /^\+<title>Daily habits<\/title>/m)
  const preview = await read('/preview')
  const policy = preview.headers.get('content-security-policy') ?? ''
  assert.match(policy, /sandbox allow-scripts allow-forms;/)
  assert.doesNotMatch(policy, /allow-same-origin/)
  assert.match(policy, /connect-src 'none'/)
  assert.equal(await preview.text(), file.content)
  const download = await read('/api/download')
  assert.equal(download.headers.get('content-type'), 'application/zip')
  const archive = unzipSync(new Uint8Array(await download.arrayBuffer()))
  assert.deepEqual(Object.keys(archive).sort(), final.files)
  assert.equal(strFromU8(archive['index.html']), file.content)
})

test('HTTP enforces local host, origin, request headers and MCP authentication', async (t) => {
  const { url, request, post } = await start(t)
  const status = await new Promise<number | undefined>((resolve, reject) => {
    get(url + '/api/board', { headers: { host: 'other.invalid' } }, (res) => {
      res.resume()
      resolve(res.statusCode)
    }).on('error', reject)
  })
  assert.equal(status, 403)
  assert.equal((await post('/api/chat', { text: 'Hello' }, 'https://other.invalid')).status, 403)
  assert.equal(
    (
      await request('/api/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{"text":"Hello"}',
      })
    ).status,
    403,
  )
  assert.equal((await post('/internal/tools', { name: 'board', arguments: {} })).status, 401)
  assert.deepEqual((await (await request('/api/board')).json()).chat, [])
})

test('a saved key stays out of API and SSE responses and does not follow an endpoint change', async (t) => {
  const { request, post } = await start(t)
  const key = 'relay-fake-secret-for-local-test'
  const agent = {
    id: 'B',
    name: 'UI',
    role: 'Frontend',
    model: 'test',
    provider: 'openai',
    baseUrl: 'https://one.invalid/v1',
  }
  const saved = await post('/api/agent', { ...agent, key })
  assert.deepEqual(await saved.json(), { ok: true })
  const next = await events(request)
  const initial = await next(() => true)
  assert.equal(initial.agents.find((a) => a.id === 'B')?.hasKey, true)
  assert.ok(!JSON.stringify(initial).includes(key))
  await post('/api/chat', { text: 'Status? ' + key })
  const after = await next((b) => b.chat.some((m) => m.from === 'A'))
  assert.ok(!JSON.stringify(after).includes(key))
  assert.match(after.chat[0].text, /\[redacted\]/)
  assert.equal((await post('/api/agent', { ...agent, baseUrl: 'https://two.invalid/v1' })).status, 200)
  const board: Board = await (await request('/api/board')).json()
  assert.equal(board.agents.find((a) => a.id === 'B')?.hasKey, false)
  assert.ok(!JSON.stringify(board).includes(key))
})
