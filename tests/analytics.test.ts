import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Engine } from '../engine/engine.ts'
import { providers } from '../providers/registry.ts'
import { periods } from '../engine/analytics.ts'
import { analytics, buckets } from '../server/analytics.ts'
import { app } from '../server/http.ts'
import { authenticated } from './session.ts'

const now = new Date(2026, 11, 30, 13, 10).getTime()
const hour = 3600000
function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'relay-report-'))
  const engine = new Engine(dir, providers())
  const db = engine.store.db
  t.after(() => {
    engine.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const statement = db.prepare(`INSERT INTO requests
    (at,agent,name,provider,model,kind,status,duration,input,cached,output,cost,inputCost,outputCost,estimated)
    VALUES(?,?,?,?,?,'chat',?,850,100,?,20,0.75,?,?,0)`)
  function add(
    at: number,
    provider = 'openai',
    agent = 'A',
    model = 'example',
    cached: number | null = 30,
    error = false,
  ) {
    statement.run(
      at,
      agent,
      'Agent ' + agent,
      provider,
      model,
      error ? 'error' : 'ok',
      cached,
      cached === null ? null : 0.25,
      cached === null ? null : 0.5,
    )
  }
  const read = (query = '') => analytics(db, new URLSearchParams(query), now)
  return { engine, add, read }
}

test('calendar ranges, rolling hours and month buckets include each request exactly once', (t) => {
  const { add, read } = fixture(t)
  const midnight = new Date(2026, 11, 30).getTime()
  for (const at of [
    now,
    now + 1,
    midnight,
    midnight - 1,
    now - 24 * hour,
    now - 24 * hour + 1,
    now - 10 * 24 * hour,
    now - 40 * 24 * hour,
    now - 365 * 24 * hour,
  ])
    add(at)
  const expected = { today: 2, '24h': 4, '7d': 5, '30d': 6, '60d': 7, all: 8 }
  for (const period of periods) {
    const r = read('period=' + period)
    const n = expected[period]
    assert.equal(r.totals.requests, n, period)
    for (const key of ['cost', 'input', 'output', 'requests'] as const)
      assert.equal(
        r.series.reduce((sum, row) => sum + row[key], 0),
        r.totals[key],
      )
    assert.equal(r.totals.cached, 30 * n)
    assert.equal(r.totals.input, 100 * n)
    assert.equal(r.totals.cost, 0.75 * n)
    assert.equal(r.recent[0].at, now)
  }
  assert.equal(read('period=all').unit, 'month')
  assert.equal(read('period=24h').series.length, 24)
  assert.equal(buckets('today', midnight).starts.length, 1)
  assert.equal(read('period=60d').series.length, 60)
})

test('grouping preserves unknown cache counts, unsplit charges, distinct providers and latest status', (t) => {
  const { read, add } = fixture(t)
  assert.equal(read().totals.cached, null)
  add(now, 'openai', 'A', 'chat', null, true)
  add(now - 400, 'local', 'B', 'chat', 0)
  add(now - 800, 'openai', 'B', 'chat', 20)
  const r = read()
  assert.equal(r.models.length, 1)
  assert.deepEqual(r.models[0].providers.split(',').sort(), ['local', 'openai'])
  assert.equal(r.models[0].last, now)
  assert.equal(r.models[0].status, 'error')
  assert.equal(r.totals.errors, 1)
  assert.equal(r.totals.cacheReports, 2)
  assert.equal(r.totals.cached, 20)
  assert.equal(r.totals.inputCost, null)
  assert.equal(r.totals.outputCost, null)
  assert.equal(r.totals.cost, 2.25)
  assert.equal(r.agents[0].key, 'B')
  assert.equal(r.agents[0].inputCost, 0.5)
  assert.equal(r.agents[1].cached, null)
  assert.equal(r.providers.find((g) => g.key === 'local')!.cached, 0)
})

test('history filters and pages results with stable ties and validates parameters', (t) => {
  const { read, add } = fixture(t)
  for (let i = 0; i < 28; i++) add(now, 'codex', 'B', '')
  add(now, 'codex', 'A', 'other')
  add(now, 'local', 'B', '', null, true)
  const q = 'model=&provider=codex&agent=B&status=ok'
  const first = read(q)
  const next = read(q + '&page=2')
  assert.equal(first.matches, 28)
  assert.equal(first.recent.length, 25)
  assert.equal(next.recent.length, 3)
  assert.equal(first.recent[0].id, 28)
  assert.equal(next.recent[0].id, 3)
  assert.equal(first.filtered.cost, 21)
  assert.equal(first.totals.requests, 30)
  assert.equal(read('status=error').matches, 1)
  assert.equal(read('provider=unknown').matches, 0)
  assert.equal(read('page=500').page, 2)
  for (const param of ['page=0', 'page=0.1', 'page=no', 'period=9d', 'status=invalid'])
    assert.throws(() => read(param))
})

test('authenticated usage endpoint reports connection tests and omits sensitive fields', async (t) => {
  const { engine } = fixture(t)
  const server = app(engine).listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const address = server.address()
    assert.ok(address && typeof address !== 'string')
    engine.port = address.port
    const url = 'http://127.0.0.1:' + address.port
    assert.equal((await fetch(url + '/api/analytics')).status, 401)
    const browser = await authenticated(url)
    assert.equal((await browser.post('/api/test', engine.getAgent('A'))).status, 200)
    const result = await browser.request('/api/analytics?period=today')
    assert.equal(result.status, 200)
    assert.equal(result.headers.get('cache-control'), 'no-store')
    const report = await result.json()
    assert.equal(report.recent[0].kind, 'test')
    assert.equal(report.totals.requests, 1)
    assert.equal(report.totals.input, 0)
    assert.doesNotMatch(JSON.stringify(report), /Reply OK|baseUrl|accessToken|apiKey|prompt/)
  } finally {
    const done = once(server, 'close')
    server.close()
    server.closeAllConnections()
    await done
  }
})
