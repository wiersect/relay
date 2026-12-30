import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { Engine } from '../engine/engine.ts'
import type { Adapter } from '../engine/types.ts'

const write = { name: 'write_file', arguments: { path: 'label.js', content: 'export const label = "Go"' } }
const check = { name: 'run_tests', arguments: { command: 'node --check label.js' } }
const finish = { name: 'finish', arguments: { summary: 'Ready' } }

function fixture(t: TestContext, worker: Adapter['run'], maxSteps = 30) {
  const dir = mkdtempSync(join(tmpdir(), 'relay-approvals-'))
  const mock: Adapter = {
    async run(turn) {
      if (turn.agent.id === 'A')
        return {
          calls: [
            {
              name: 'plan',
              arguments: {
                contract: 'Export a static label',
                tasks: [{ owner: 'B', title: 'Label', details: 'Write the label', dependencies: [] }],
              },
            },
            { name: 'reply', arguments: { text: 'Assigned' } },
          ],
        }
      if (!turn.mcp.token) return { text: 'AGREE' }
      return worker(turn)
    },
  }
  let engine = new Engine(dir, { mock }, { maxSteps })
  t.after(() => {
    engine.close()
    rmSync(dir, { recursive: true, force: true })
  })
  engine.chat('Build')
  return {
    engine,
    restart() {
      engine.close()
      engine = new Engine(dir, { mock })
      engine.tick()
      return engine
    },
  }
}

async function until(ready: () => boolean) {
  const deadline = Date.now() + 5000
  while (!ready()) {
    if (Date.now() > deadline) assert.fail('Timed out waiting for ' + ready)
    await delay(5)
  }
}

const failSave =
  "CREATE TRIGGER deny_save BEFORE INSERT ON snapshot BEGIN SELECT RAISE(ABORT,'save failed'); END"

test('a rejection discards dependent calls, survives immediate restart and lets the worker revise', async (t) => {
  let turns = 0
  const f = fixture(t, async (turn) => {
    if (!turns++)
      return { calls: [write, check, { name: 'delete_file', arguments: { path: 'label.js' } }, finish] }
    const { history, changed } = JSON.parse(turn.prompt)
    assert.match(history.at(-1), /run_tests.*Command rejected by user.*node --check/)
    assert.deepEqual(changed, ['label.js'])
    return { calls: [finish] }
  })
  const e = f.engine
  await until(() => e.s.approvals.length === 1)
  const { id } = e.s.approvals[0]
  e.approve(id, false)
  const next = f.restart()
  assert.throws(() => next.approve(id, true))
  await until(() => !next.live.size)
  const [task] = next.s.tasks
  assert.equal(turns, 2)
  assert.equal(task.status, 'Done')
  assert.equal(task.steps, 6)
  assert.deepEqual(task.checks, ['Parsed label.js'])
  assert.equal(next.s.project['label.js'], write.arguments.content)
  assert.equal(next.s.approvals.length, 0)
})

test('a failed approval checkpoint keeps the decision available and denial cannot verify Python', async (t) => {
  let turns = 0
  const { engine: e } = fixture(t, async () => ({
    calls: turns++
      ? [finish]
      : [
          { name: 'write_file', arguments: { path: 'label.py', content: 'label = "Go"' } },
          { name: 'run_tests', arguments: { command: 'python -m py_compile label.py' } },
          finish,
        ],
  }))
  await until(() => !!e.s.approvals.length)
  const { id } = e.s.approvals[0]
  const before = structuredClone(e.s)
  e.store.db.exec(failSave)
  for (const allow of [true, false]) {
    assert.throws(() => e.approve(id, allow), /save failed/)
    assert.deepEqual(e.s, before)
  }
  e.store.db.exec('DROP TRIGGER deny_save')
  e.control('pause')
  assert.throws(() => e.approve(id, true), /Resume/)
  e.control('resume')
  e.approve(id, false)
  await until(() => !e.live.size)
  assert.equal(e.s.tasks[0].status, 'Failed')
  assert.match(e.s.tasks[0].error!, /Requires an approved build or test/)
  assert.deepEqual(e.s.project, {})
  assert.equal(e.board().tasks[0].canContinue, undefined)
  assert.throws(() => e.control('continue', 'T1', undefined, 1), /cannot continue/)
})

test('the last step can request a command but rejection never spends or grants an extra step', async (t) => {
  let turns = 0
  const f = fixture(t, async () => ({ calls: turns++ ? [finish] : [write, check, finish] }), 4)
  const e = f.engine
  await until(() => !!e.s.approvals.length)
  assert.equal(e.s.tasks[0].steps, 4)
  e.approve(e.s.approvals[0].id, false)
  await until(() => !e.live.size)
  assert.equal(turns, 1)
  assert.equal(e.s.tasks[0].steps, 4)
  assert.equal(e.s.tasks[0].error, 'Step limit reached')
  assert.equal(e.board().tasks[0].canContinue, true)
  assert.deepEqual(e.s.jobs.T1.queue, [])
  const next = f.restart()
  assert.throws(() => next.control('continue', 'T1', undefined, 1), /Step limit reached/)
  next.control('limits', undefined, { maxSteps: 6, maxCost: 2 })
  assert.equal(next.live.size, 0)
  next.control('continue', 'T1', undefined, 1)
  await until(() => !next.live.size)
  assert.equal(turns, 2)
  assert.equal(next.s.tasks[0].steps, 6)
  assert.equal(next.s.tasks[0].status, 'Done')
  assert.deepEqual(next.s.tasks[0].checks, ['Parsed label.js'])
})

test('Continue preserves a saved draft, unstarted queue, cost and attempt after a step limit', async (t) => {
  let turns = 0
  const f = fixture(t, async () => {
    turns++
    return {
      calls: [write, { name: 'read_file', arguments: { path: 'label.js' } }, finish],
      usage: { cost: 0.25 },
    }
  }, 3)
  await until(() => !f.engine.live.size)
  const e = f.restart()
  assert.equal(e.board().tasks[0].canContinue, true)
  assert.equal(e.s.tasks[0].canContinue, undefined)
  assert.deepEqual(e.s.project, {})
  assert.deepEqual(e.s.jobs.T1.queue.map((c) => c.name), ['read_file', 'finish'])
  e.control('limits', undefined, { maxSteps: 5, maxCost: 0.25 })
  assert.throws(() => e.control('continue', 'T1', undefined, 1), /Cost limit/)
  e.control('limits', undefined, { maxSteps: 5, maxCost: 1 })
  assert.throws(() => e.control('continue', 'T1', undefined, 2), /assignment changed/)
  e.recover({ action: 'disable', id: 'B' })
  assert.throws(() => e.control('continue', 'T1', undefined, 1), /Enable this worker/)
  e.recover({ action: 'enable', id: 'B' })
  const before = structuredClone(e.s)
  e.store.db.exec(failSave)
  assert.throws(() => e.control('continue', 'T1', undefined, 1), /save failed/)
  assert.deepEqual(e.s, before)
  e.store.db.exec('DROP TRIGGER deny_save')
  e.control('pause')
  e.control('continue', 'T1', undefined, 1)
  assert.equal(e.s.tasks[0].status, 'Pending')
  assert.equal(e.live.size, 0)
  assert.throws(() => e.control('continue', 'T1', undefined, 1), /cannot continue/)
  e.control('resume')
  await until(() => !e.live.size)
  assert.equal(turns, 1)
  const [task] = e.board().tasks
  assert.equal(task.status, 'Done')
  assert.equal(task.cost, 0.25)
  assert.equal(task.attempt, 1)
  assert.equal(task.steps, 5)
  assert.equal(task.canContinue, undefined)
  assert.equal(e.s.project['label.js'], write.arguments.content)
})

test('a restored approval cannot authorize a different command', async (t) => {
  const f = fixture(t, async () => ({ calls: [write, check, finish] }))
  await until(() => !!f.engine.s.approvals.length)
  const { id } = f.engine.s.approvals[0]
  f.engine.s.jobs.T1.shell = 'node --version'
  f.engine.save()
  const next = f.restart()
  assert.throws(() => next.approve(id, true))
  await until(() => !next.live.size)
  assert.equal(next.s.tasks[0].status, 'Failed')
  assert.match(next.s.tasks[0].error!, /approval is no longer valid/)
  assert.equal(next.s.approvals.length, 0)
  assert.deepEqual(next.s.project, {})
})

test('a CLI can handle rejection and finish, but cannot resubmit the same denied command', async (t) => {
  const { engine: e } = fixture(t, async (turn) => {
    const send = (call: typeof write | typeof check | typeof finish) => e.mcp(turn.mcp.token, call)
    await send(write)
    await assert.rejects(send(check), /Command rejected by user/)
    await assert.rejects(send({ ...check, name: 'shell' }), /Command rejected by user/)
    await send(finish)
    return {}
  })
  await until(() => !!e.s.approvals.length)
  e.approve(e.s.approvals[0].id, false)
  await until(() => !e.live.size)
  assert.equal(e.s.tasks[0].status, 'Done')
  assert.deepEqual(e.s.tasks[0].checks, ['Parsed label.js'])
  assert.equal(e.s.approvals.length, 0)
})

test('a queued command after Continue needs approval and an interrupted decision cannot resume', async (t) => {
  const f = fixture(t, async () => ({ calls: [write, check, finish] }), 3)
  const e = f.engine
  await until(() => !e.live.size)
  assert.equal(e.s.approvals.length, 0)
  e.control('limits', undefined, { maxSteps: 5, maxCost: 2 })
  e.control('continue', 'T1', undefined, 1)
  await until(() => !!e.s.approvals.length)
  const [pending] = e.s.approvals
  assert.equal(pending.command, check.arguments.command)
  assert.equal(pending.verification, true)
  assert.deepEqual(e.s.project, {})
  e.approve(pending.id, true)
  const next = f.restart() // Stop before the approved command starts.
  assert.throws(() => next.approve(pending.id, true))
  assert.equal(next.board().tasks[0].canContinue, undefined)
  assert.throws(() => next.control('continue', 'T1', undefined, 1), /cannot continue/)
  assert.match(next.s.tasks[0].error!, /Interrupted during a shell command/)
  assert.equal(next.s.approvals.length, 0)
  assert.deepEqual(next.s.project, {})
})
