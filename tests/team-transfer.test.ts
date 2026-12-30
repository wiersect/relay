import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Engine } from '../engine/engine.ts'
import { preparePlan } from '../engine/planning.ts'
import { applyDatabase, exportDatabase, readDatabase } from '../engine/portable.ts'
import type { Mail } from '../engine/types.ts'

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'relay-team-transfer-'))
  const engine = new Engine(root, {
    mock: { run: async () => assert.fail('No model calls during transfer') },
  })
  t.after(() => {
    engine.close()
    rmSync(root, { recursive: true, force: true })
  })
  return engine
}

async function backup(t: TestContext) {
  const source = fixture(t)
  const batch = randomUUID()
  const at = Date.now()
  source.s.chat = [
    { id: batch, at, from: 'user', text: 'Build a calendar' },
    { id: randomUUID(), at, from: 'A', text: 'Assigned', replyTo: batch },
  ]
  source.s.tasks = preparePlan(
    {
      contract: 'GET /events',
      tasks: [
        { owner: 'C', title: 'Events', details: 'Serve calendar entries' },
        { owner: 'C', title: 'View', details: 'Render the events', dependencies: [0] },
      ],
    },
    batch,
    0,
    source.s.agents,
  ).tasks
  for (const task of source.s.tasks) task.status = 'Done'
  source.s.tasks[0].attempt = 2
  const attempt = { task: 'T1', attempt: 1 }
  const question: Mail = {
    ...attempt,
    from: 'B',
    to: 'C',
    at,
    text: 'Which route?',
    kind: 'question',
    thread: randomUUID(),
  }
  const repair: Mail = {
    ...attempt,
    from: 'B',
    to: 'C',
    at,
    text: 'Any advice?',
    kind: 'repair',
    thread: randomUUID(),
  }
  source.s.messages = [
    { from: 'B', to: 'C', at, text: 'Legacy message' },
    question,
    { ...question, from: 'C', to: 'B', kind: 'answer', text: 'GET /events' },
    repair,
    { ...repair, from: 'C', to: 'B', kind: 'unavailable', text: 'Unavailable' },
    { ...attempt, from: 'B', to: 'A', at, kind: 'alert', text: 'Check failed' },
    { ...attempt, from: 'B', to: 'C', at, kind: 'handoff', related: 'T2', text: 'API ready' },
    { from: 'A', to: 'C', at, kind: 'message', text: 'Please review' },
    { from: 'A', to: 'C', at, kind: 'question', thread: randomUUID(), text: 'Ready?' },
  ]
  source.remove('B')
  source.s.autoRepair = true
  const password = 'Transfer test only'
  const data = await readDatabase(await exportDatabase(source, password), password)
  return { data, source }
}

test('portable transfers preserve team threads, earlier attempts and former agents without opting into repair', async (t) => {
  const { data, source } = await backup(t)
  assert.ok(!Object.hasOwn(data.state, 'autoRepair'))
  const target = fixture(t)
  applyDatabase(target, data)
  target.reloadAfterImport()
  assert.deepEqual(target.s.messages, source.s.messages)
  assert.ok(!target.board().autoRepair)
  assert.ok(!target.s.agents.some((a) => a.id === 'B'))
})

test('invalid team links and repair preferences are rejected before replacing destination data', async (t) => {
  const { data } = await backup(t)
  const target = fixture(t)
  const snapshot = () => target.store.db.prepare('SELECT data FROM snapshot').get()
  const before = snapshot()
  const changes: [number, Record<string, unknown>][] = [
    [1, { thread: 'invalid' }],
    [1, { task: 'T12' }],
    [1, { kind: 'invalid' }],
    [1, { attempt: 0 }],
    [1, { attempt: 1.5 }],
    [1, { attempt: 3 }],
    [2, { thread: randomUUID() }],
    [2, { from: 'A' }],
    [2, { attempt: 2 }],
    [3, { thread: data.state.messages[1].thread }],
    [4, { thread: data.state.messages[1].thread }],
    [6, { related: 'T1' }],
    [6, { related: 'T5' }],
    [6, { task: 'T2', related: 'T1' }],
    [7, { text: 'x'.repeat(8001) }],
    [7, { attempt: 1 }],
  ]
  for (const [index, mutation] of changes) {
    const copy = structuredClone(data)
    Object.assign(copy.state.messages[index], mutation)
    assert.throws(() => applyDatabase(target, copy), /Invalid backup/)
  }
  data.state.autoRepair = true
  assert.throws(() => applyDatabase(target, data), /Invalid backup/)
  assert.deepEqual(snapshot(), before)
})
