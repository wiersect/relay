import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { Engine } from '../engine/engine.ts'
import { probeFailure } from '../engine/probe-errors.ts'
import { instructions } from '../engine/prompts.ts'
import { deadline } from '../engine/request-limits.ts'
import { job, limits } from '../engine/storage.ts'
import { longRequest } from '../providers/long-request.ts'
import { providers } from '../providers/registry.ts'

const legacy = { maxCost: 2, maxSteps: 30 }
test('HTTP deadlines apply to older checkpoints and round-trip without changing CLI deadlines or budgets', () => {
  assert.equal(deadline(legacy, true), 600000)
  assert.equal(deadline(legacy, true, true), 120000)
  const custom = { ...legacy, modelTimeout: 1800, testTimeout: 5 }
  assert.equal(deadline(custom, false), 300000)
  assert.equal(deadline(custom, false, true), 30000)
  for (const value of [4, 1801, -1, 12.1, NaN, Infinity, '500', null])
    for (const key of ['testTimeout', 'modelTimeout'])
      assert.throws(() => limits({ ...legacy, [key]: value }), /timeout/)
  const dir = mkdtempSync(join(tmpdir(), 'relay-deadlines-'))
  let engine = new Engine(dir, providers())
  try {
    assert.deepEqual(engine.s.limits, legacy)
    engine.control('limits', undefined, custom)
    engine.close()
    engine = new Engine(dir, providers())
    assert.deepEqual(engine.s.limits, custom)
    assert.equal(deadline(engine.s.limits, true), 1800000)
    assert.equal(deadline(engine.s.limits, true, true), 5000)
    const history = [
      'board → []',
      'message → "ok"',
      'read_file x → "before"',
      'write_file x → "ok"',
      'board → []',
      'read_file x → "after"',
      'message → "ok"',
      'read_file x → "before"',
    ]
    const j = { ...job(), steps: 29, history: [...history] }
    const turn = instructions(
      { id: 'chat', owner: 'A', job: j },
      engine.getAgent('A'),
      [],
      {},
      [],
      [],
      undefined,
      30,
    )
    const prompt = JSON.parse(turn.prompt)
    assert.equal(prompt.stepsRemaining, 1)
    assert.equal(prompt.repeatedReads, 2)
    assert.deepEqual(
      prompt.history,
      history.filter((_, i) => i !== 0 && i !== 2),
    )
    assert.deepEqual(j.history, history)
  } finally {
    engine.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('connection errors distinguish timeout, cancel, safe status codes and private provider details', () => {
  const normal = new AbortController().signal
  const timeout = AbortSignal.abort(new DOMException('private detail', 'TimeoutError'))
  assert.match(probeFailure(Error('private'), timeout), /timed out/)
  assert.equal(probeFailure(Error('private'), AbortSignal.abort()), 'Test canceled')
  assert.equal(probeFailure(Error('Provider returned HTTP 401'), normal), 'Provider returned HTTP 401')
  for (const detail of [
    'Provider returned HTTP 429 private',
    'private',
    'Provider returned HTTP 404\nprivate',
  ])
    assert.doesNotMatch(probeFailure(Error(detail), normal), /private|HTTP/)
})

test(
  'long requests honor cancellation before connect, before headers and during a response, and never follow redirects',
  { timeout: 5000 },
  async (t) => {
    const paths: string[] = []
    const server = createServer((req, res) => {
      paths.push(req.url!)
      req.resume()
      if (req.url === '/redirect') res.writeHead(307, { location: '/secret' }).end()
      if (req.url === '/partial') res.write('{"choices":[')
      if (req.url === '/retry') res.writeHead(429, { 'retry-after': '30' }).end('quota')
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    t.after(() => {
      server.close()
      server.closeAllConnections()
    })
    const addr = server.address()
    assert.ok(addr && typeof addr === 'object')
    const send = (path: string, signal = AbortSignal.timeout(3000)) =>
      longRequest(new URL('http://127.0.0.1:' + addr.port + '/' + path), {}, '{}', signal)
    await assert.rejects(send('early', AbortSignal.abort()), { name: 'AbortError' })
    const first = new AbortController()
    const received = once(server, 'request')
    const pending = send('slow', first.signal)
    await received
    first.abort()
    await assert.rejects(pending, { name: 'AbortError' })
    const second = new AbortController()
    const response = await send('partial', second.signal)
    const text = response.text()
    second.abort()
    await assert.rejects(text)
    assert.equal((await send('redirect')).status, 307)
    const retry = await send('retry')
    assert.equal(retry.headers.get('retry-after'), '30')
    assert.equal(await retry.text(), 'quota')
    assert.deepEqual(paths, ['/slow', '/partial', '/redirect', '/retry'])
  },
)

test('only native NVIDIA routes regain vendor prefixes, leaving combos and third-party IDs intact', async () => {
  const { routerRequestModel } = await import('../providers/router-routes.ts')
  for (const model of [
    'nemotron-3.5-lightning-30b-a3b',
    'nemotron-3-nano-omni-30b-a3b-reasoning',
    'riva-translate-4b-instruct-v2',
  ]) {
    const id = 'nvidia/' + model
    assert.equal(routerRequestModel(id, 'nvidia'), 'nvidia/' + id)
    assert.equal(routerRequestModel(id, 'combo'), id)
    assert.equal(routerRequestModel(id, 'custom'), id)
    assert.equal(routerRequestModel('nvidia/' + id, 'nvidia'), 'nvidia/' + id)
  }
  assert.equal(routerRequestModel('nvidia/custom'), 'nvidia/custom')
  assert.equal(routerRequestModel('nvidia/qwen/qwen4-35b-a3b', 'nvidia'), 'nvidia/qwen/qwen4-35b-a3b')
})
