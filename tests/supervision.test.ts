import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import { Engine } from '../engine/engine.ts'
import { TransientError } from '../engine/transient.ts'
import type { Adapter, ResponseTurn } from '../engine/types.ts'
import { mockTurn } from '../providers/mock.ts'
import { readDatabase, exportDatabase, applyDatabase } from '../engine/portable.ts'

async function until(fn: () => boolean) {
  const limit = Date.now() + 6500
  while (!fn()) {
    if (Date.now() > limit) assert.fail('Timed out: ' + fn)
    await delay(5)
  }
}
const success = (file = 'result.txt') => ({
  calls: [
    { name: 'write_file', arguments: { path: file, content: 'Verified build' } },
    { name: 'finish', arguments: { summary: 'Ready' } },
  ],
})
function fixture(t: TestContext, run: Adapter['run'] = async (turn) => mockTurn(turn)) {
  const root = mkdtempSync(join(tmpdir(), 'relay-supervise-'))
  const open = () => new Engine(root, { mock: { run } })
  let engine = open()
  t.after(() => {
    engine.close()
    rmSync(root, { recursive: true, force: true })
  })
  return {
    engine,
    reboot() {
      engine.close()
      engine = open()
      engine.tick()
      return engine
    },
  }
}
function one(worker: Adapter['run']): Adapter['run'] {
  return async (turn) => {
    if (turn.agent.id === 'A') {
      if (JSON.parse(turn.prompt).brief !== 'Build') return mockTurn(turn)
      return {
        calls: [
          {
            name: 'plan',
            arguments: {
              contract: 'One file',
              tasks: [{ owner: 'B', title: 'First', details: 'Text file', dependencies: [] }],
            },
          },
          { name: 'reply', arguments: { text: 'On it' } },
        ],
      }
    }
    if (!turn.mcp.token) return { text: 'AGREE' }
    return worker(turn)
  }
}
async function send(e: Engine, text: string) {
  const id = e.chat(text)
  await until(() => e.s.chat.some((m) => m.replyTo === id))
  return e.s.chat.find((m) => m.replyTo === id)!.text
}
test('Coordinator suggestions survive restart, leave chat available and require one explicit owner decision', async (t) => {
  const f = fixture(t)
  const e = f.engine
  await send(e, '/agent off B')
  assert.equal(e.getAgent('B').disabled, undefined)
  assert.equal(e.s.approvals.length, 0)
  const first = e.board().proposals![0]
  assert.deepEqual(first.operation, { action: 'disable', id: 'B' })
  assert.ok(await send(e, 'How is progress?'))
  const next = f.reboot()
  next.decide(first.id, false)
  assert.equal(next.getAgent('B').disabled, undefined)
  assert.throws(() => next.decide(first.id, true))
  await send(next, '/agent off B')
  const id = next.board().proposals![0].id
  next.decide(id, true)
  assert.throws(() => next.decide(id, true))
  assert.ok(next.getAgent('B').disabled)
  next.configure({ ...next.getAgent('B'), name: 'Web' })
  assert.ok(next.getAgent('B').disabled)
  await send(next, 'Build a notes app')
  await until(() => next.live.size === 0)
  assert.ok(next.s.tasks.length > 0 && next.s.tasks.every((t) => t.owner === 'C' && t.status === 'Done'))
  await send(next, '/agent on B')
  next.decide(next.board().proposals![0].id, true)
  assert.ok(!next.getAgent('B').disabled)
  assert.throws(() => next.recover({ action: 'disable', id: 'A' }))
})
test('handoff can recover a frozen adapter even if it ignores cancellation, old results cannot publish', async (t) => {
  let finish!: (v: ResponseTurn) => void
  let token = ''
  const { engine: e } = fixture(
    t,
    one(async (turn) => {
      if (turn.agent.id === 'C') return success()
      token = turn.mcp.token
      return new Promise((resolve) => {
        finish = resolve
      })
    }),
  )
  await send(e, 'Build')
  await until(() => !!token)
  await assert.rejects(
    e.mcp(token, { name: 'manage_agent', arguments: { id: 'C', action: 'disable' } }),
    /not available/,
  )
  await send(e, 'reassign T1 to Finn')
  const p = e.board().proposals![0]
  assert.equal(e.s.tasks[0].owner, 'B')
  e.decide(p.id, true)
  await until(() => !e.live.size)
  assert.equal(e.s.tasks[0].owner, 'C')
  assert.equal(e.s.tasks[0].attempt, 2)
  assert.equal(e.s.tasks[0].status, 'Done')
  await assert.rejects(e.mcp(token, { name: 'finish', arguments: { summary: 'late' } }), /expired/)
  finish(success('late.txt'))
  await delay(20)
  assert.deepEqual(Object.keys(e.s.project), ['result.txt'])
  assert.throws(() => e.recover({ action: 'reassign', id: 'T1', owner: 'B' }))
})
test('restart resets a stalled attempt once, invalidates stale proposals and preserves the published file', async (t) => {
  let n = 0
  const { engine: e } = fixture(
    t,
    one(async () => (++n === 1 ? new Promise(() => {}) : success())),
  )
  await send(e, 'Build')
  await until(() => n === 1)
  await send(e, 'restart Nova')
  const p = e.board().proposals![0]
  e.recover({ action: 'restart', id: 'B' })
  assert.throws(() => e.decide(p.id, true))
  await until(() => !e.live.size)
  assert.equal(e.s.tasks[0].attempt, 2)
  assert.equal(e.s.tasks[0].status, 'Done')
  assert.throws(() => e.recover({ action: 'restart', id: 'B' }))
  assert.equal(n, 2)
})
test('withdrawal and disable revoke pending shell decisions, persist through reload and never implicitly release a hold', async (t) => {
  const f = fixture(
    t,
    one(async () => ({ calls: [{ name: 'run_tests', arguments: { command: 'node --version' } }] })),
  )
  const e = f.engine
  await send(e, 'Build')
  await until(() => !!e.s.approvals.length)
  const id = e.s.approvals[0].id
  e.recover({ action: 'disable', id: 'B' })
  assert.throws(() => e.approve(id, true))
  await until(() => !e.live.size)
  assert.equal(e.s.tasks[0].status, 'Blocked')
  assert.equal(e.s.approvals.length, 0)
  const next = f.reboot()
  assert.equal(next.live.size, 0)
  assert.ok(next.getAgent('B').disabled)
  next.recover({ action: 'enable', id: 'B' })
  await until(() => !!next.s.approvals.length)
  const newId = next.s.approvals[0].id
  assert.notEqual(newId, id)
  next.recover({ action: 'withdraw', id: 'T1' })
  await until(() => !next.live.size)
  assert.throws(() => next.approve(newId, true))
  const restored = f.reboot()
  assert.ok(restored.s.tasks[0].held)
  assert.equal(restored.s.tasks[0].status, 'Blocked')
  assert.equal(restored.s.approvals.length, 0)
  restored.recover({ action: 'retry', id: 'T1' })
  await until(() => !!restored.s.approvals.length)
  assert.notEqual(restored.s.approvals[0].id, newId)
  assert.equal(restored.s.tasks[0].attempt, 3)
})
test('a failed checkpoint leaves the running worker and its pending approval untouched', async (t) => {
  const { engine: e } = fixture(
    t,
    one(async () => ({ calls: [{ name: 'shell', arguments: { command: 'node --version' } }] })),
  )
  await send(e, 'Build')
  await until(() => !!e.s.approvals.length)
  const before = structuredClone(e.s)
  const r = e.live.get('T1')
  e.store.db.exec(
    "CREATE TRIGGER fail_write BEFORE INSERT ON snapshot BEGIN SELECT RAISE(ABORT,'save failed'); END",
  )
  assert.throws(() => e.recover({ action: 'reassign', id: 'T1', owner: 'C' }), /save failed/)
  e.store.db.exec('DROP TRIGGER fail_write')
  assert.deepEqual(e.s, before)
  assert.equal(r?.abort.signal.aborted, false)
  assert.equal(e.live.get('T1'), r)
  e.approve(e.s.approvals[0].id, false)
  await until(() => !e.live.size)
})
test('bounded HTTP backoff survives restart and does not reset the attempt budget or loop on further failures', async (t) => {
  let n = 0
  const f = fixture(
    t,
    one(async () => {
      n++
      throw new TransientError('Service unavailable', 1000)
    }),
  )
  await send(f.engine, 'Build')
  await until(() => !!f.engine.s.tasks[0]?.retryAt)
  const retryAt = f.engine.s.tasks[0].retryAt!
  const e = f.reboot()
  assert.equal(e.s.tasks[0].retryAt, retryAt)
  assert.equal(n, 1)
  await until(() => e.s.tasks[0].status === 'Failed')
  assert.ok(Date.now() >= retryAt)
  assert.equal(e.s.tasks[0].attempt, 1)
  assert.equal(e.s.tasks[0].steps, 3)
  assert.equal(e.s.tasks[0].retryAt, undefined)
  assert.equal(n, 2)
})
test('paused retries wait for resume and a normal provider error requires an explicit retry', async (t) => {
  let n = 0
  const { engine: e } = fixture(
    t,
    one(async () => {
      if (++n === 1) throw new TransientError('Busy', 5000)
      if (n === 2) throw new Error('Configuration problem')
      return success()
    }),
  )
  await send(e, 'Build')
  await until(() => !!e.s.tasks[0]?.retryAt)
  e.control('pause')
  e.s.tasks[0].retryAt = Date.now() - 1
  e.tick()
  assert.equal(n, 1)
  e.control('resume')
  await until(() => e.s.tasks[0].status === 'Failed')
  assert.equal(e.s.tasks[0].retryAt, undefined)
  await send(e, '/task retry T1')
  assert.equal(n, 2)
  e.decide(e.board().proposals![0].id, true)
  await until(() => !e.live.size)
  assert.equal(n, 3)
  assert.equal(e.s.tasks[0].status, 'Done')
})
test('approval cannot be reused and an issued command is never automatically restarted', async (t) => {
  const { engine: e } = fixture(
    t,
    one(async () => ({ calls: [{ name: 'shell', arguments: { command: 'node --version' } }] })),
  )
  await send(e, 'Build')
  await until(() => !!e.s.approvals.length)
  e.approve(e.s.approvals[0].id, true)
  assert.throws(() => e.recover({ action: 'restart', id: 'B' }), /may have run/)
  assert.throws(() => e.recover({ action: 'reassign', id: 'T1', owner: 'C' }), /may have run/)
  e.recover({ action: 'disable', id: 'B' })
  e.recover({ action: 'enable', id: 'B' })
  await until(() => !e.live.size)
  assert.equal(e.s.tasks[0].status, 'Failed')
  assert.match(e.s.tasks[0].error ?? '', /may have run/)
  assert.equal(e.s.approvals.length, 0)
})
test('follow-ups depend on a verified task, inherit its contract and survive portable transfer with disabled agents', async (t) => {
  const { engine: e } = fixture(t)
  e.control('pause')
  await send(e, 'Build a habit tracker')
  await send(e, '/task add T1 C Write a review')
  assert.equal(e.s.tasks.length, 3)
  e.decide(e.board().proposals![0].id, true)
  const extra = e.s.tasks.at(-1)!
  assert.ok(extra.followUp)
  assert.equal(extra.contract, e.s.tasks[0].contract)
  assert.deepEqual(extra.dependencies, ['T1'])
  assert.equal(extra.batch, e.s.tasks[0].batch)
  e.control('resume')
  await until(() => !e.live.size)
  assert.ok(e.s.tasks.every((t) => t.status === 'Done'))
  assert.ok(extra.files.length)
  e.recover({ action: 'disable', id: 'C' })
  const pass = 'Local test passphrase'
  const data = await readDatabase(await exportDatabase(e, pass), pass)
  const dest = fixture(t).engine
  applyDatabase(dest, data)
  dest.reloadAfterImport()
  assert.ok(dest.getAgent('C').disabled)
  assert.ok(dest.s.tasks[3].followUp)
  assert.deepEqual(dest.s.project, e.s.project)
})

test('an old confirmation cannot restart the next assignment or withdraw a newer attempt', async (t) => {
  let n = 0
  const { engine: e } = fixture(
    t,
    one(async () => {
      n++
      return new Promise(() => {})
    }),
  )
  await send(e, 'Build')
  await until(() => n === 1)
  const confirm = { id: 'B', action: 'restart', expectedTask: 'T1', expectedAttempt: 1 }
  e.recover(confirm)
  await until(() => n === 2)
  assert.throws(() => e.recover(confirm), /assignment changed/)
  assert.throws(() => e.recover({ ...confirm, id: 'T1', action: 'withdraw' }), /assignment changed/)
  assert.equal(e.s.tasks[0].attempt, 2)
  assert.equal(e.s.tasks[0].status, 'Running')
  e.control('stop')
  await until(() => !e.live.size)
})

test('a disabled or unavailable helper cannot stall another worker', async (t) => {
  let consultations = 0
  const { engine: e } = fixture(t, async (turn) => {
    if (turn.agent.id === 'C') {
      consultations++
      throw Error('Offline')
    }
    return one(async (turn) => {
      const input = JSON.parse(turn.prompt)
      if (input.history.some((line: string) => line.includes('Worker disabled'))) return success()
      return { calls: [{ name: 'ask_help', arguments: { to: 'C', text: 'Review?' } }] }
    })(turn)
  })
  e.recover({ action: 'disable', id: 'C' })
  await send(e, 'Build')
  await until(() => !e.live.size)
  assert.equal(consultations, 0)
  assert.equal(e.s.tasks[0].status, 'Done')
})
