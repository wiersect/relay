import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import type { Report } from '../engine/analytics.ts'
import { Engine } from '../engine/engine.ts'
import { routerDefault, type RouterCatalog } from '../engine/nine-router.ts'
import { preparePlan } from '../engine/planning.ts'
import { schedule } from '../engine/scheduler.ts'
import { job } from '../engine/storage.ts'
import { readDatabase } from '../engine/portable.ts'
import type { Board } from '../engine/types.ts'
import { providers } from '../providers/registry.ts'
import { app } from '../server/http.ts'
import { authenticated, client, testPassword } from './session.ts'

const route = '/api/9router'
const key = 'shared-test-key-for-9router'
const account = 'private-account@example.invalid'
const coordinator = {
  id: 'A',
  name: 'Atlas',
  role: 'Coordinator',
  provider: '9router',
  model: 'balanced',
  inputRate: 2,
  outputRate: 4,
}
const worker = { id: 'B', name: 'Nova', role: 'Designer', provider: '9router', model: 'example/fast' }

async function listen(server: Server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  return address.port
}

async function close(server: Server) {
  const closed = once(server, 'close')
  server.close()
  server.closeAllConnections()
  await closed
}

function checkPrivate(text: string | Buffer) {
  for (const secret of [key, 'wrong-key', account, testPassword]) assert.ok(!text.includes(secret))
}

async function safe(pending: Promise<Response>, status = 200) {
  const res = await pending
  const text = await res.text()
  checkPrivate(text)
  assert.equal(res.status, status, text.slice(0, 150))
  return JSON.parse(text)
}

async function gateway(t: TestContext) {
  const calls: { path: string; authorization?: string; body: string }[] = []
  let hold: Promise<void> | undefined
  const server = createServer(async (req, res) => {
    const wait = hold
    hold = undefined
    let body = ''
    for await (const chunk of req.setEncoding('utf8')) body += chunk
    calls.push({ path: req.url!, authorization: req.headers.authorization, body })
    assert.equal(req.headers.cookie, undefined)
    checkPrivate(body)
    await wait
    res.setHeader('content-type', 'application/json')
    if (req.url === '/v1/models') {
      if (req.headers.authorization && req.headers.authorization !== 'Bearer ' + key)
        return res.writeHead(401).end(JSON.stringify({ account, key }))
      return res.end(
        JSON.stringify({
          account,
          data: [
            {
              id: 'balanced',
              owned_by: 'combo',
              max_completion_tokens: 2048,
              accounts: [account],
              api_key: key,
            },
            { id: 'example/fast', capabilities: { tools: true, account } },
          ],
        }),
      )
    }
    if (req.url !== '/v1/chat/completions') return res.writeHead(404).end()
    res.end(
      JSON.stringify({
        choices: [{ message: { content: 'Ready to build.' } }],
        usage: { prompt_tokens: 50, prompt_tokens_details: { cached_tokens: 12 }, completion_tokens: 10 },
        account,
      }),
    )
  })
  const baseUrl = 'http://127.0.0.1:' + (await listen(server))
  t.after(() => close(server))
  return {
    baseUrl,
    calls,
    holdNext() {
      let release!: () => void
      hold = new Promise<void>((resolve) => {
        release = resolve
      })
      return { received: once(server, 'request', { signal: AbortSignal.timeout(5000) }), release }
    },
  }
}

async function workspace(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'relay-router-'))
  let engine: Engine, server: Server
  const stop = async () => {
    await close(server)
    engine.close()
  }
  async function start(first: boolean) {
    engine = new Engine(dir, providers())
    server = app(engine)
    engine.port = await listen(server)
    engine.tick()
    const user = await authenticated('http://127.0.0.1:' + engine.port, first)
    const board = (): Promise<Board> => safe(user.request('/api/board'))
    const catalog = (): Promise<RouterCatalog> => safe(user.request(route))
    const connect = async (baseUrl: string, secret?: string): Promise<RouterCatalog> =>
      safe(
        user.post(route, {
          action: 'connect',
          revision: (await catalog()).profile.revision,
          baseUrl,
          key: secret,
        }),
      )
    return { user, board, catalog, connect, engine }
  }
  t.after(async () => {
    await stop()
    rmSync(dir, { recursive: true, force: true })
  })
  return {
    ...(await start(true)),
    async restart() {
      await stop()
      for (const file of readdirSync(dir, { withFileTypes: true }))
        if (file.isFile()) checkPrivate(readFileSync(join(dir, file.name)))
      return start(false)
    },
  }
}

test('9Router is opt-in and an endpoint change never forwards the previous key', async (t) => {
  const source = await gateway(t),
    target = await gateway(t)
  const { user, catalog, connect, board, engine } = await workspace(t)
  const guest = client(user.url)
  await safe(guest.request(route), 401)
  await safe(guest.request(route + '/detect'), 401)
  await safe(guest.post(route, { action: 'connect', baseUrl: source.baseUrl, revision: 'initial' }), 401)
  assert.equal((await catalog()).profile.choice, 'ask')
  assert.match((await safe(user.post('/api/agent', worker), 400)).error, /Connect 9Router/)
  assert.equal(source.calls.length, 0)

  const saved = await connect(source.baseUrl, key)
  assert.equal(saved.profile.baseUrl, source.baseUrl + '/v1')
  assert.equal(saved.profile.hasKey, true)
  assert.deepEqual(saved.models, [
    { id: 'balanced', owner: 'combo', combo: true, output: 2048 },
    { id: 'example/fast', owner: 'example', combo: false, tools: true },
  ])
  assert.deepEqual((await board()).nineRouter, saved.profile)
  assert.ok((await board()).agents.every((a) => a.provider === 'mock'))
  await safe(user.post('/api/agent', { ...worker, key }), 400)
  await safe(user.post('/api/test', { ...worker, baseUrl: target.baseUrl }), 400)
  await safe(user.post('/api/agent', { ...worker, routerRevision: saved.profile.revision }))
  const change = { action: 'connect', revision: saved.profile.revision, baseUrl: source.baseUrl }
  assert.match((await safe(user.post(route, { ...change, key: 'wrong-key' }), 400)).error, /valid API key/)
  assert.deepEqual(await catalog(), saved)
  assert.equal(target.calls.length, 0)

  const updated = await connect(target.baseUrl)
  assert.equal(updated.profile.hasKey, false)
  assert.equal(engine.store.key('9router:key'), undefined)
  const linked = (await board()).agents.find((a) => a.id === worker.id)!
  assert.equal(linked.baseUrl, target.baseUrl + '/v1')
  assert.equal(linked.hasKey, false)
  await safe(user.post('/api/test', linked))
  assert.deepEqual(
    target.calls.map((c) => c.path),
    ['/v1/models', '/v1/chat/completions'],
  )
  assert.ok(target.calls.every((c) => c.authorization === undefined))
  assert.match((await safe(user.post(route, change), 400)).error, /settings changed/)
  await safe(user.post('/api/agent', { ...worker, routerRevision: saved.profile.revision }), 400)
  assert.deepEqual(await catalog(), updated)

  await connect(target.baseUrl, key)
  const retained = await connect(target.baseUrl + '/v1/')
  assert.equal(target.calls.at(-1)?.authorization, 'Bearer ' + key)
  const remove = {
    action: 'connect',
    revision: retained.profile.revision,
    baseUrl: target.baseUrl,
    removeKey: true,
  }
  const cleared = await safe(user.post(route, remove))
  assert.equal(cleared.profile.hasKey, false)
  assert.equal(target.calls.at(-1)?.authorization, undefined)
  assert.equal((await board()).agents.find((a) => a.id === worker.id)?.hasKey, false)
})

test('9Router keeps one encrypted key across restarts, routes a worker probe and counts coordinator usage', async (t) => {
  const remote = await gateway(t)
  const first = await workspace(t)
  const saved = await first.connect(remote.baseUrl, key)
  for (const agent of [coordinator, worker]) await safe(first.user.post('/api/agent', agent))
  const { user, board, catalog, engine } = await first.restart()
  assert.deepEqual(await catalog(), saved)
  for (const agent of [coordinator, worker]) {
    const restored = (await board()).agents.find((a) => a.id === agent.id)!
    assert.equal(restored.provider, '9router')
    assert.equal(restored.hasKey, true)
    assert.equal(restored.model, agent.model)
    assert.equal(engine.store.key(agent.id), undefined)
  }
  const refreshed = await safe(user.post(route, { action: 'refresh', revision: saved.profile.revision }))
  assert.deepEqual(refreshed.models, saved.models)
  await safe(user.post('/api/test', worker))
  const held = remote.holdNext()
  try {
    await safe(user.post('/api/chat', { text: 'Are you ready?' }))
    await held.received
    const blocked = await safe(
      user.post(route, { action: 'disable', revision: refreshed.profile.revision }),
      400,
    )
    assert.match(blocked.error, /finish before changing/)
  } finally {
    held.release()
  }
  let state = await board()
  for (let i = 0; i < 200 && state.replying; i++) {
    await delay(10)
    state = await board()
  }
  assert.equal(state.replying, 0)
  assert.equal(state.chat.at(-1)?.text, 'Ready to build.')
  assert.deepEqual(state.usage.A, { input: 50, cached: 12, output: 10, cost: 140 / 1e6 })
  assert.ok(remote.calls.every((c) => c.authorization === 'Bearer ' + key))
  assert.deepEqual(
    remote.calls.map((c) => c.path),
    ['/v1/models', '/v1/models', '/v1/chat/completions', '/v1/chat/completions'],
  )
  assert.deepEqual(
    remote.calls.slice(2).map((c) => JSON.parse(c.body).model),
    [worker.model, coordinator.model],
  )
  assert.equal(JSON.parse(remote.calls.at(-1)!.body).max_tokens, 2048)
  const report: Report = await safe(user.request('/api/analytics?period=all'))
  assert.deepEqual(
    report.recent.map((r) => [r.provider, r.agent, r.kind, r.status]),
    [
      ['9router', 'A', 'chat', 'ok'],
      ['9router', 'B', 'test', 'ok'],
    ],
  )
})

test('disconnect wins over an in-flight model refresh and stays off after restart', async (t) => {
  const remote = await gateway(t)
  const first = await workspace(t)
  const {
    profile: { revision },
  } = await first.connect(remote.baseUrl, key)
  await safe(first.user.post('/api/agent', worker))
  const held = remote.holdNext()
  const pending = first.user.post(route, { action: 'refresh', revision })
  try {
    await held.received
    await safe(first.user.post(route, { action: 'disable', revision }))
  } finally {
    held.release()
  }
  assert.match((await safe(pending, 400)).error, /settings changed/)
  const { user, engine, catalog, board } = await first.restart()
  const off = await catalog()
  assert.deepEqual(off.models, [])
  assert.equal(off.profile.choice, 'off')
  assert.equal(off.profile.baseUrl, routerDefault)
  assert.equal(engine.store.key('9router:key'), undefined)
  const linked = (await board()).agents.find((a) => a.id === worker.id)!
  assert.equal(linked.hasKey, false)
  assert.equal(linked.baseUrl, '')
  assert.match((await safe(user.post('/api/test', linked), 400)).error, /Connect 9Router/)
  assert.equal(remote.calls.length, 2)
})

test('portable import retains model choices but clears both source and destination 9Router connections', async (t) => {
  const source = await gateway(t),
    target = await gateway(t)
  const { user, engine, connect, board, catalog } = await workspace(t)
  await connect(source.baseUrl, key)
  await safe(user.post('/api/agent', worker))
  const passphrase = 'router backup fixture only'
  const exported = await user.post('/api/database/export', { passphrase })
  assert.equal(exported.status, 200)
  const backup = await exported.arrayBuffer()
  const decoded = JSON.stringify(await readDatabase(Buffer.from(backup), passphrase))
  checkPrivate(decoded)
  assert.ok(!decoded.includes(source.baseUrl))
  await connect(target.baseUrl, key)
  const { token } = await safe(
    user.request('/api/database/inspect', {
      method: 'POST',
      body: backup,
      headers: {
        'x-relay': '1',
        'content-type': 'application/octet-stream',
        'x-relay-passphrase': encodeURIComponent(passphrase),
      },
    }),
  )
  await safe(user.post('/api/database/import', { token, password: testPassword }))
  assert.equal(engine.store.key('9router:key'), undefined)
  const cleared = await catalog()
  assert.equal(cleared.profile.choice, 'off')
  assert.deepEqual(cleared.models, [])
  const imported = (await board()).agents.find((a) => a.id === worker.id)!
  assert.equal(imported.model, worker.model)
  assert.equal(imported.baseUrl, '')
  assert.equal(imported.hasKey, false)
  await safe(user.post('/api/test', imported), 400)
  assert.equal(target.calls.length, 1)
})

test('changing 9Router preserves prior agreement on failed, held and disabled work', async (t) => {
  const remote = await gateway(t)
  const { user, connect, engine } = await workspace(t)
  await connect(remote.baseUrl, key)
  await safe(user.post('/api/agent', worker))
  await safe(user.post('/api/agent', { ...worker, id: undefined, name: 'Reviewer' }))
  const state = engine.s
  state.paused = true
  const { tasks } = preparePlan(
    {
      contract: 'GET /items returns an array',
      tasks: ['B', 'B', 'D', 'C'].map((owner) => ({
        owner,
        title: 'Review',
        details: 'Check the interface',
      })),
    },
    'demo',
    0,
    state.agents,
  )
  state.tasks = tasks
  for (const task of tasks) state.jobs[task.id] = { ...job(), agreed: true }
  state.tasks[0].status = 'Failed'
  state.tasks[1].held = true
  state.tasks[1].status = 'Blocked'
  engine.getAgent('D').disabled = true
  await connect(remote.baseUrl)
  assert.deepEqual(
    schedule(state, []).ready.map((task) => task.id),
    ['T4'],
  )
  assert.ok(tasks.every((task) => state.jobs[task.id].agreed))
  state.tasks[1].held = false
  await connect(remote.baseUrl)
  assert.equal(state.jobs.T2.agreed, false)
  assert.equal(state.jobs.T4.agreed, true)
})

test('9Router NVIDIA probes and agent requests preserve the public model ID and correct only short Nemotron routes on the wire', async (t) => {
  const remote = await gateway(t)
  const { user, connect, board } = await workspace(t)
  await connect(remote.baseUrl, key)
  const short = 'nvidia/nemotron-3.5-super-vl-120b-a12b'
  const native = 'nvidia/' + short
  const qwen = 'nvidia/qwen/qwen4-35b-a3b'
  const combo = 'nemotron-team'
  const openrouter = 'openrouter/nvidia/nemotron-3.5-lightning:free'
  for (const model of [short, native, qwen, combo, openrouter])
    await safe(user.post('/api/test', { ...worker, model }))
  await safe(user.post('/api/agent', { ...coordinator, model: short }))
  await safe(user.post('/api/chat', { text: 'Ready?' }))
  let state = await board()
  for (let i = 0; i < 200 && state.replying; i++) {
    await delay(10)
    state = await board()
  }
  assert.equal(state.agents[0].model, short)
  assert.equal(state.chat.at(-1)?.text, 'Ready to build.')
  assert.deepEqual(
    remote.calls.slice(1).map((c) => JSON.parse(c.body).model),
    [native, native, qwen, combo, openrouter, native],
  )
  const report: Report = await safe(user.request('/api/analytics?period=all'))
  assert.equal(report.recent[0].model, short)
})

test('canceling a connection test immediately frees its reservation without replaying the request', async (t) => {
  const remote = await gateway(t)
  const { engine, user, connect } = await workspace(t)
  await connect(remote.baseUrl, key)
  const pending = remote.holdNext()
  const canceled = new AbortController()
  try {
    const probe = engine.probe(worker, canceled.signal)
    await pending.received
    canceled.abort()
    await assert.rejects(probe, /Test canceled/)
  } finally {
    pending.release()
  }
  const report: Report = await safe(user.request('/api/analytics?period=all'))
  assert.equal(report.recent[0].status, 'canceled')
  await safe(user.post('/api/test', worker))
  assert.equal(remote.calls.length, 3)
})
