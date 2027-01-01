import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { Engine } from '../engine/engine.ts'
import { createTask } from '../engine/manual-task.ts'
import type { Adapter } from '../engine/types.ts'
import { mockTurn } from '../providers/mock.ts'
import { app } from '../server/http.ts'
import { authenticated, client } from './session.ts'

const offline: Adapter = {
  async run(turn) {
    return mockTurn(turn)
  },
}

function fixture(t: TestContext, mock = offline) {
  const dir = mkdtempSync(join(tmpdir(), 'relay-manual-'))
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
  const end = Date.now() + 5000
  while (!ready()) {
    if (Date.now() > end) assert.fail('Timed out waiting for ' + ready)
    await delay(5)
  }
}

const base = { title: 'Check the draft', owner: 'B' }

test('standalone assignments never turn the user brief into a command and preserve existing mock projects', async (t) => {
  const f = fixture(t)
  const chat = f.engine.createChat()
  chat.control('pause')
  chat.s.project = { 'index.html': '<h1>My project</h1>', 'review-T1.md': 'Existing' }
  const title = '/mcp server tool {}'
  const task = createTask(chat, { title, owner: 'C', locale: 'id' })
  assert.equal(task.id, 'T1')
  assert.equal(task.details, title)
  assert.match(task.contract, /kompatibilitas/)
  assert.equal(task.steps, 0)
  assert.equal(chat.pendingChats().length, 0)
  const [brief, reply] = chat.s.chat
  assert.equal(brief.id, task.batch)
  assert.equal(brief.text, title)
  assert.equal(reply.replyTo, brief.id)
  assert.match(reply.text, /ditugaskan kepada Finn/)
  assert.equal(f.engine.s.tasks.length, 0)
  assert.equal(f.engine.s.chat.length, 0)
  const reopened = f.restart().openChat(chat.threadId)
  assert.equal(reopened.s.paused, true)
  assert.deepEqual(reopened.s.tasks, [task])
  reopened.control('resume')
  await until(() => !reopened.live.size)
  const result = reopened.s.tasks[0]
  assert.equal(result.status, 'Done', result.error)
  assert.ok(result.checks.length)
  assert.deepEqual(result.files, ['review-T1-2.md'])
  assert.ok(reopened.s.project[result.files[0]].includes(title))
  assert.equal(reopened.s.project['index.html'], '<h1>My project</h1>')
  assert.equal(reopened.s.project['review-T1.md'], 'Existing')
  assert.deepEqual(Object.keys(reopened.s.usage), ['C'])
})

test('workers can run direct assignments in parallel and dependent work reads verified files from both', async (t) => {
  let release!: () => void
  const wait = new Promise<void>((resolve) => {
    release = resolve
  })
  const started: string[] = []
  const read: string[][] = []
  const reviewed: string[] = []
  const { engine } = fixture(t, {
    async run(turn) {
      const { taskId, localFiles, contract } = JSON.parse(turn.prompt)
      if (!turn.mcp.token) {
        reviewed.push(contract)
        return { text: 'AGREE' }
      }
      started.push(taskId)
      read.push(localFiles)
      await wait
      return {
        calls: [
          { name: 'write_file', arguments: { path: taskId + '.js', content: 'export const n = 1' } },
          { name: 'finish', arguments: { summary: 'Done' } },
        ],
      }
    },
  })
  const a = createTask(engine, { ...base, contract: 'Module A' })
  const b = createTask(engine, { ...base, owner: 'C', contract: 'Module B' })
  await until(() => started.length === 2)
  const c = createTask(engine, {
    ...base,
    title: 'Review both',
    contract: 'Modules A and B',
    dependencies: ['T2', 'T1'],
  })
  assert.equal(c.status, 'Pending')
  assert.equal(engine.live.size, 2)
  assert.notEqual(c.batch, a.batch)
  assert.notEqual(c.batch, b.batch)
  release()
  await until(() => !engine.live.size)
  assert.deepEqual(started, ['T1', 'T2', 'T3'])
  assert.deepEqual(reviewed, ['Module A', 'Module B', 'Modules A and B'])
  assert.deepEqual(read[0], [])
  assert.deepEqual(read[1], [])
  assert.deepEqual(read[2].sort(), ['T1.js', 'T2.js'])
  assert.deepEqual(
    engine.s.tasks.map((task) => task.status),
    ['Done', 'Done', 'Done'],
  )
  assert.deepEqual(c.dependencies, ['T2', 'T1'])
  const handoffs = engine.inbox(c.owner, c).filter((m) => m.kind === 'handoff')
  assert.deepEqual(handoffs.map((m) => [m.task, m.related]), [['T2', 'T3']])
  assert.match(handoffs[0].text, /T2\.js/)
})

test('failed verification or a held prerequisite keeps a direct assignment blocked', async (t) => {
  const { engine } = fixture(t, {
    async run(turn) {
      if (!turn.mcp.token) return { text: 'AGREE' }
      return {
        calls: [
          { name: 'write_file', arguments: { path: 'invalid.json', content: 'invalid' } },
          { name: 'finish', arguments: { summary: 'OK' } },
        ],
      }
    },
  })
  engine.control('pause')
  createTask(engine, base)
  engine.recover({ id: 'T1', action: 'withdraw' })
  createTask(engine, { ...base, owner: 'C', dependencies: ['T1'] })
  engine.control('resume')
  await until(() => !engine.live.size)
  assert.equal(engine.s.tasks[0].held, true)
  assert.equal(engine.s.tasks[1].status, 'Blocked')
  engine.recover({ id: 'T1', action: 'retry' })
  await until(() => !engine.live.size)
  assert.deepEqual(
    engine.s.tasks.map((task) => task.status),
    ['Failed', 'Blocked'],
  )
  assert.deepEqual(engine.s.project, {})
  assert.equal(engine.s.jobs.T2.initialized, undefined)
})

test('invalid assignments and failed checkpoints leave no changes, jobs or dispatches', (t) => {
  const { engine } = fixture(t)
  engine.control('pause')
  engine.store.setKey('C', 'private-test-only')
  createTask(engine, base)
  createTask(engine, base)
  engine.recover({ id: 'C', action: 'disable' })
  const before = structuredClone(engine.s)
  for (const overrides of [
    { title: ' ' },
    { title: 'x'.repeat(201) },
    { title: null },
    { owner: 'A' },
    { owner: 'C' },
    { owner: 'Z' },
    { locale: 'invalid' },
    { contract: 4 },
    { contract: 'x'.repeat(32001) },
    { details: 'x'.repeat(12001) },
    { details: 'private-test-only' },
    { dependencies: ['T3'] },
    { dependencies: [1] },
    { dependencies: ['T1', 'T1'] },
    { dependencies: 'T1' },
    { dependencies: null },
  ])
    assert.throws(() => createTask(engine, { ...base, ...overrides }))
  assert.deepEqual(engine.s, before)
  const chat = engine.createChat()
  const checkpoint = structuredClone(engine.s)
  engine.store.db.exec(
    "CREATE TRIGGER reject BEFORE INSERT ON snapshot BEGIN SELECT RAISE(ABORT,'no save'); END",
  )
  for (const target of [engine, chat]) {
    assert.throws(() => createTask(target, base), /no save/)
    assert.equal(target.live.size, 0)
    assert.deepEqual(engine.s, checkpoint)
  }
})

test('POST tasks requires authentication and only uses dependency IDs from the chosen chat', async (t) => {
  const { engine } = fixture(t)
  const server = app(engine).listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.close()
    server.closeAllConnections()
  })
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  engine.port = address.port
  const url = 'http://127.0.0.1:' + engine.port
  assert.equal((await client(url).post('/api/tasks', base)).status, 401)
  const user = await authenticated(url)
  const other = engine.createChat()
  engine.control('pause')
  other.control('pause')
  const endpoint = '/api/tasks?thread=' + other.threadId
  assert.equal((await user.post('/api/tasks', base)).status, 200)
  assert.equal((await user.post(endpoint, { ...base, dependencies: ['T1'] })).status, 400)
  const response = await user.post(endpoint, { title: 'Second workspace', owner: 'B' })
  assert.deepEqual(await response.json(), { id: 'T1' })
  assert.equal((await user.post(endpoint, { ...base, dependencies: ['T1'] })).status, 200)
  assert.equal(engine.s.tasks.length, 1)
  assert.equal(other.s.tasks[0].title, 'Second workspace')
  assert.deepEqual(other.s.tasks[1].dependencies, ['T1'])
})
