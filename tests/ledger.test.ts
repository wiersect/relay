import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import type { Adapter } from '../engine/types.ts'
import { Engine } from '../engine/engine.ts'

function fixture(t: TestContext, run: Adapter['run']) {
  const dir = mkdtempSync(join(tmpdir(), 'relay-ledger-'))
  const engine = new Engine(dir, { mock: { run, acceptsKey: true } })
  t.after(() => {
    engine.close()
    rmSync(dir, { recursive: true, force: true })
  })
  return engine
}
function entries(engine: Engine) {
  return engine.store.db.prepare('SELECT * FROM requests ORDER BY id').all()
}
async function idle(engine: Engine) {
  const deadline = Date.now() + 5000
  while (engine.live.size) {
    if (Date.now() > deadline) assert.fail('Timed out waiting for agent')
    await delay(5)
  }
}

test('request history persists usage at invocation time, including contract reviews and help', async (t) => {
  let implementation = 0
  const engine = fixture(t, async (turn) => {
    if (turn.agent.id === 'A')
      return {
        calls: [
          {
            name: 'plan',
            arguments: {
              contract: 'GET /items returns a list.',
              tasks: [{ owner: 'B', title: 'Client', details: 'Build an API client', dependencies: [] }],
            },
          },
          { name: 'reply', arguments: { text: 'Assigned' } },
        ],
        usage: { input: 88, cached: 55, output: 12 },
      }
    if (turn.agent.id === 'C') return { text: 'Use /items', usage: { input: 14, output: 6, cost: 0.35 } }
    if (turn.system.includes('Review the proposed')) return { text: 'AGREE' }
    if (++implementation === 1)
      return {
        calls: [{ name: 'ask_help', arguments: { to: 'C', text: 'How do I list items?' } }],
        usage: { input: 99, cached: 0, output: 10 },
      }
    return {
      calls: [
        { name: 'write_file', arguments: { path: 'client.js', content: 'export const path = "/items"' } },
        { name: 'finish', arguments: { summary: 'Done' } },
      ],
    }
  })
  engine.configure({ ...engine.getAgent('A'), model: 'original', inputRate: 2, outputRate: 4 })
  assert.equal(engine.board().requestRevision, 0)
  engine.chat('User brief stays private')
  await idle(engine)
  const task = engine.s.tasks[0]
  assert.equal(task.status, 'Done', task.error)
  const rows = entries(engine)
  assert.deepEqual(
    rows.map((r) => r.kind),
    ['chat', 'contract', 'task', 'help', 'task'],
  )
  assert.deepEqual(
    rows.map((r) => r.cached),
    [55, null, 0, null, null],
  )
  assert.deepEqual(
    rows.map((r) => r.estimated),
    [0, 1, 0, 0, 1],
  )
  assert.deepEqual(
    rows.map((r) => r.agent),
    ['A', 'B', 'B', 'C', 'B'],
  )
  assert.ok(rows.every((r) => r.status === 'ok' && Number(r.duration) >= 0 && Number(r.at) > 0))
  assert.equal(rows[0].task, null)
  assert.ok(rows.slice(1).every((r) => r.task === task.id))
  assert.equal(rows[0].inputCost, 176 / 1e6)
  assert.equal(rows[0].outputCost, 48 / 1e6)
  assert.equal(rows[0].cost, 224 / 1e6)
  assert.equal(rows[3].inputCost, null)
  assert.equal(rows[3].outputCost, null)
  assert.equal(rows[3].cost, task.cost)
  assert.equal(engine.board().usage.A.cached, 55)
  assert.equal(engine.board().usage.A.input, 88)
  assert.doesNotMatch(JSON.stringify(rows), /User brief|How do I list|client\.js|Use \/items/)
  engine.configure({ ...engine.getAgent('A'), model: 'edited', inputRate: 123 })
  engine.remove('C')
  engine.close()
  const restored = new Engine(engine.store.dir, engine.adapters)
  try {
    assert.deepEqual(entries(restored), rows)
    assert.equal(rows[0].model, 'original')
    assert.equal(restored.board().requestRevision, 5)
  } finally {
    restored.close()
  }
})

test('unsaved probes publish only safe metadata and never alter agent or task budgets', async (t) => {
  const secret = 'key-for-test-only'
  const engine = fixture(t, async (turn) => {
    if (turn.agent.model === 'reject') throw Error('Private diagnostic: ' + secret)
    return { text: 'Probe text', usage: { input: 3, output: 2, cached: 5 } }
  })
  const draft = {
    name: secret,
    model: secret,
    key: secret,
    role: 'Private role',
    provider: 'mock',
    baseUrl: 'https://private.example/v1',
    inputRate: 2,
    outputRate: 4,
  }
  const changes: number[] = []
  engine.on('change', () => changes.push(engine.board().requestRevision!))
  await engine.probe(draft)
  await assert.rejects(engine.probe({ ...draft, id: 'B', model: 'reject' }), /Connection failed/)
  const rows = entries(engine)
  assert.deepEqual(changes, [1, 2])
  assert.deepEqual(
    rows.map((r) => [r.agent, r.kind, r.status]),
    [
      ['test', 'test', 'ok'],
      ['B', 'test', 'error'],
    ],
  )
  assert.equal(rows[0].cached, null)
  assert.equal(rows[0].cost, 14 / 1e6)
  assert.equal(rows[1].cost, 0)
  assert.equal(rows[1].inputCost, null)
  assert.doesNotMatch(JSON.stringify(rows), /key-for-test|private|Probe text/i)
  assert.deepEqual(engine.board().usage, {})
})

test('a user stop or shutdown records one cancellation even if an adapter finishes late', async (t) => {
  const engine = fixture(t, async (turn) => {
    await new Promise<void>((resolve) =>
      turn.signal.addEventListener('abort', () => resolve(), { once: true }),
    )
    return { text: 'aborted', usage: { input: 20, output: 4 } }
  })
  engine.chat('Never finish this')
  engine.control('stop')
  await idle(engine)
  assert.deepEqual(
    entries(engine).map((r) => r.status),
    ['canceled'],
  )
  engine.chat('Shutdown')
  engine.close()
  await delay(10)
  const restored = new Engine(engine.store.dir, engine.adapters)
  try {
    assert.deepEqual(
      entries(restored).map((r) => r.status),
      ['canceled', 'canceled'],
    )
    assert.deepEqual(restored.board().usage, {})
  } finally {
    restored.close()
  }
})
