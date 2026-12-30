import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { Engine } from '../engine/engine.ts'
import type { Adapter } from '../engine/types.ts'

const plan = {
  name: 'plan',
  arguments: {
    contract: 'Export a static string',
    tasks: [{ owner: 'B', title: 'Write a module', details: 'Write label.js', dependencies: [] }],
  },
}
const reply = { name: 'reply', arguments: { text: 'Assigned' } }
const write = { name: 'write_file', arguments: { path: 'label.js', content: 'export const label="Save"' } }
const finish = { name: 'finish', arguments: { summary: 'Ready' } }

function fixture(t: TestContext, run: Adapter['run']) {
  const dir = mkdtempSync(join(tmpdir(), 'relay-engine-regression-'))
  const mock = { run, acceptsKey: true }
  let engine = new Engine(dir, { mock })
  t.after(() => {
    engine.close()
    rmSync(dir, { recursive: true, force: true })
  })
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
    if (Date.now() > deadline) assert.fail('The engine did not settle')
    await delay(5)
  }
}

test('a failed agent save rolls back queued task changes, the agent list and the credential cache', async (t) => {
  const { engine } = fixture(t, async () => ({ calls: [plan, reply] }))
  engine.configure({ ...engine.getAgent('B'), key: 'old-test-credential' })
  engine.control('pause')
  engine.chat('Build')
  await until(() => !engine.live.size)
  engine.s.jobs.T1.agreed = true
  engine.save()
  const original = structuredClone(engine.s)
  engine.store.db.exec(
    `CREATE TRIGGER unavailable BEFORE INSERT ON snapshot BEGIN SELECT RAISE(ABORT, 'save failed'); END`,
  )
  const edit = { ...engine.getAgent('B'), model: 'new-model', key: 'new-test-credential' }
  assert.throws(() => engine.configure(edit), /save failed/)
  assert.deepEqual(engine.s, original)
  assert.equal(engine.store.key('B'), 'old-test-credential')
  assert.throws(() => engine.configure({ ...edit, id: undefined }), /save failed/)
  assert.deepEqual(engine.s, original)
  assert.equal(engine.store.key('D'), undefined)
  engine.store.db.exec('DROP TRIGGER unavailable')
  engine.configure(edit)
  assert.equal(engine.s.jobs.T1.agreed, false)
  assert.equal(engine.store.key('B'), 'new-test-credential')
})

test('an over-budget CLI submission stays failed across restart at the billing checkpoint', async (t) => {
  const f = fixture(t, async (turn) => {
    if (turn.agent.id === 'A') return { calls: [plan, reply] }
    if (!turn.mcp.token) return { text: 'AGREE' }
    await f.engine.mcp(turn.mcp.token, write)
    await f.engine.mcp(turn.mcp.token, finish)
    return { usage: { cost: 3 } }
  })
  const e = f.engine
  e.on('change', () => {
    if (e.s.tasks[0]?.cost === 3) e.close()
  })
  e.chat('Build')
  await until(() => e.closed)
  const next = f.restart()
  await until(() => !next.live.size)
  assert.equal(next.s.tasks[0].status, 'Failed')
  assert.match(next.s.tasks[0].error ?? '', /cost/i)
  assert.equal(next.s.tasks[0].cost, 3)
  assert.deepEqual(next.s.project, {})
})

test('when a CLI turn exits during an unanswered tool request the worker fails cleanly', async (t) => {
  let tool: Promise<unknown> | undefined
  const f = fixture(t, async (turn) => {
    if (turn.agent.id === 'A') return { calls: [plan, reply] }
    if (!turn.mcp.token) return { text: 'AGREE' }
    tool = f.engine
      .mcp(turn.mcp.token, { name: 'shell', arguments: { command: 'node --version' } })
      .catch((e) => e.message)
    return { text: 'I have exited' }
  })
  const e = f.engine
  e.chat('Build')
  await until(() => !!tool)
  // A new turn may not recreate or replace the outstanding approval handler.
  assert.equal(e.s.tasks[0].status, 'Failed')
  assert.match(e.s.tasks[0].error ?? '', /unfinished tool/)
  assert.equal(e.s.approvals.length, 0)
  assert.equal(await tool, 'Stopped')
})

test('agent removal is all-or-nothing across agent settings, saved key and extension access', async (t) => {
  const f = fixture(t, async () => ({ text: 'OK' }))
  const { engine } = f
  engine.configure({ ...engine.getAgent('B'), key: 'worker-test-key' })
  await engine.extensions.update({
    action: 'import',
    markdown: '---\nname: report\ndescription: Draft reports\n---\nWrite a report.',
  })
  await engine.extensions.update({ action: 'skill', name: 'report', enabled: true, agents: ['B'] })
  const original = structuredClone(engine.s)
  const access = structuredClone(engine.extensions.library())
  engine.store.db.exec(
    `CREATE TRIGGER unavailable BEFORE INSERT ON snapshot BEGIN SELECT RAISE(ABORT,'save failed'); END`,
  )
  assert.throws(() => engine.remove('B'), /save failed/)
  assert.deepEqual(engine.s, original)
  assert.deepEqual(engine.extensions.library(), access)
  assert.equal(engine.store.key('B'), 'worker-test-key')
  engine.store.db.exec('DROP TRIGGER unavailable')
  const next = f.restart()
  assert.deepEqual(next.extensions.library(), access)
  assert.equal(next.store.key('B'), 'worker-test-key')
  next.remove('B')
  assert.equal(next.store.key('B'), undefined)
  assert.equal(next.extensions.library().skills[0].enabled, false)
})

test('a stopped CLI task cannot reuse an approval or publish results from the previous attempt', async (t) => {
  const turns: string[] = []
  const f = fixture(t, async (turn) => {
    if (turn.agent.id === 'A') return { calls: [plan, reply] }
    if (!turn.mcp.token) return { text: 'AGREE' }
    turns.push(turn.mcp.token)
    await f.engine.mcp(turn.mcp.token, write)
    await f.engine.mcp(turn.mcp.token, { name: 'shell', arguments: { command: 'node --version' } })
    await f.engine.mcp(turn.mcp.token, finish)
    return {}
  })
  const { engine } = f
  engine.chat('Build')
  await until(() => engine.s.approvals.length === 1)
  const old = engine.s.approvals[0]
  engine.control('stop', old.task)
  await until(() => !engine.live.size)
  assert.equal(engine.s.tasks[0].status, 'Failed')
  assert.equal(engine.s.approvals.length, 0)
  assert.deepEqual(engine.s.project, {})
  engine.control('retry', old.task)
  await until(() => engine.s.approvals.length === 1)
  const fresh = engine.s.approvals[0]
  assert.notEqual(fresh.id, old.id)
  assert.throws(() => engine.approve(old.id, true))
  assert.notEqual(turns[0], turns[1])
  engine.approve(fresh.id, false)
  await until(() => !engine.live.size)
  assert.equal(engine.s.tasks[0].attempt, 2)
  assert.equal(engine.s.tasks[0].status, 'Failed')
  assert.match(engine.s.tasks[0].error ?? '', /reject/i)
  assert.deepEqual(engine.s.project, {})
})
