import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { Engine } from '../engine/engine.ts'
import { createTask } from '../engine/manual-task.ts'
import { job, type StoredThread } from '../engine/storage.ts'
import {
  applyDatabase,
  checkIdle,
  exportDatabase,
  readDatabase,
  summary,
  type Portable,
} from '../engine/portable.ts'
import type { Adapter } from '../engine/types.ts'

const password = 'test-only chat backup'
const mock: Adapter = {
  acceptsKey: true,
  async run(turn) {
    const { brief } = JSON.parse(turn.prompt)
    if (turn.agent.id === 'A')
      return {
        calls: [
          {
            name: 'plan',
            arguments: {
              contract: 'Serve the page',
              tasks: [{ owner: 'B', title: brief, details: 'Write index.html' }],
            },
          },
          { name: 'reply', arguments: { text: 'Assigned' } },
        ],
      }
    if (!turn.mcp.token) return { text: 'AGREE' }
    return {
      calls: [
        { name: 'write_file', arguments: { path: 'index.html', content: '<main>' + brief + '</main>' } },
        { name: 'finish', arguments: { summary: 'Page ready' } },
      ],
    }
  },
}

function workspace(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'relay-chat-transfer-'))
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

async function settle(engine: Engine) {
  const end = Date.now() + 5000
  while (engine.live.size || engine.pendingChats().length) {
    if (Date.now() > end) assert.fail('Chat did not settle')
    await delay(5)
  }
}

async function backup(t: TestContext) {
  const source = workspace(t).engine
  source.renameChat('First chat')
  source.configure({ ...source.getAgent('A'), key: 'source-test-key' })
  source.setAutoRepair(true)
  const child = source.createChat('Second chat')
  for (const engine of [source, child]) {
    const brief = engine.s.chatTitle!
    engine.chat(brief, 'en', [{ name: 'brief.txt', data: Buffer.from(brief).toString('base64') }])
    await settle(engine)
    assert.equal(engine.s.tasks[0].status, 'Done')
  }
  createTask(child, { title: 'Revised page', owner: 'B', dependencies: ['T1'] })
  await settle(child)
  assert.equal(child.s.tasks[1].status, 'Done')
  child.recover({ action: 'disable', id: 'C' })
  child.control('pause')
  const result = await exportDatabase(source, password)
  return { source, child, data: await readDatabase(result, password) }
}

test('all chat histories, scoped files, task IDs and attachments survive export, import and restart', async (t) => {
  const { source, child, data } = await backup(t)
  assert.deepEqual(summary(data), { createdAt: data.createdAt, agents: 3, tasks: 3, files: 2, messages: 6 })
  assert.ok(data.requests.some((r) => r.task === 'T2'))
  assert.ok(!JSON.stringify(data).includes('source-test-key'))
  const destination = workspace(t)
  const original = destination.engine
  original.configure({ ...original.getAgent('A'), key: 'destination-test-key' })
  const stale = original.createChat('Previous destination')
  applyDatabase(original, data)
  original.reloadAfterImport()
  assert.throws(() => original.openChat(stale.threadId))
  assert.equal(original.openChat(child.threadId).s.chatTitle, 'Second chat')
  const restored = destination.restart()
  assert.equal(restored.allChats().length, 2)
  for (const chat of [source, child]) {
    const copy = restored.openChat(chat.threadId)
    for (const field of [
      'chatTitle',
      'chat',
      'messages',
      'tasks',
      'usage',
      'project',
      'previous',
      'paused',
    ] as const)
      assert.deepEqual(copy.s[field], chat.s[field])
    const file = copy.s.chat[0].attachments![0]
    assert.equal(copy.store.fileBytes(file.id)?.toString(), chat.s.chat[0].text)
    assert.deepEqual(copy.s.jobs, {})
    assert.deepEqual(copy.s.approvals, [])
    assert.equal(copy.getAgent('C').disabled, chat.getAgent('C').disabled)
    assert.ok(!copy.s.autoRepair)
    assert.equal(copy.store.key('A'), undefined)
    assert.equal(copy.getAgent('A').hasKey, false)
    assert.equal(copy.live.size, 0)
  }
})

test('invalid chat links, duplicate IDs and nested or unsafe state fail before replacing any workspace data', async (t) => {
  const { data } = await backup(t)
  const target = workspace(t).engine
  target.createChat('Kept')
  const saved = () => target.store.db.prepare('SELECT data FROM snapshot WHERE id=1').get()
  const before = saved()
  const reject = (mutate: (copy: Portable, thread: StoredThread) => void) => {
    const copy = structuredClone(data)
    mutate(copy, copy.state.threads![0])
    assert.throws(() => applyDatabase(target, copy), /Invalid backup/)
    assert.deepEqual(saved(), before)
  }
  reject((d, t) =>
    d.state.threads!.push({ ...t, state: { ...t.state, chat: [], tasks: [], logs: [], messages: [] } }),
  )
  reject((_, t) => (t.id = '../outside'))
  reject((_, t) => (t.created = -1))
  reject((_, t) => (t.state.threads = []))
  reject((_, t) => (t.state.chatTitle = 'empty\nname'))
  reject((_, t) => (t.state.autoRepair = true))
  reject((_, t) => (t.state.agents[0].hasKey = true))
  reject((_, t) => (t.state.agents[0].model = 'unrelated'))
  reject((_, t) => t.state.limits.maxSteps++)
  reject((_, t) => (t.state.jobs.start = job()))
  reject((_, t) => (t.state.project['../outside'] = 'bad'))
  reject((d, t) => (t.state.chat[1].replyTo = d.state.chat[0].id))
  reject((d, t) => (t.state.chat[1].id = d.state.chat[1].id))
  reject((d, t) => {
    delete d.attachments[t.state.chat[0].attachments![0].id]
    t.state.chat[0].attachments = d.state.chat[0].attachments
  })
  reject((d, t) => (t.state.tasks[0].batch = d.state.chat[0].id))
  reject((d) => (d.state.tasks[0].dependencies = ['T2']))
  reject((_, t) => {
    t.state.tasks[0].dependencies = ['T2']
    t.state.tasks[1].dependencies = []
  })
})

test('workspace maintenance sees work in every chat, including paused queues', async (t) => {
  const root = workspace(t).engine
  const chat = root.createChat()
  chat.control('pause')
  chat.chat('Still pending')
  await assert.rejects(exportDatabase(root, password), /Finish or stop/)
  await settle(chat)
  assert.equal(chat.s.tasks[0].status, 'Pending')
  assert.throws(() => checkIdle(root), /Finish or stop/)
  chat.control('stop')
  assert.doesNotThrow(() => checkIdle(root))
})
