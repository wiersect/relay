import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { unzipSync } from 'fflate'
import { Engine } from '../engine/engine.ts'
import { createTask } from '../engine/manual-task.ts'
import type { Adapter, Board } from '../engine/types.ts'
import { app } from '../server/http.ts'
import { authenticated, client } from './session.ts'

const fixture = (t: TestContext, run: Adapter['run']) => {
  const dir = mkdtempSync(join(tmpdir(), 'relay-chats-'))
  const adapters = { mock: { run } }
  let e = new Engine(dir, adapters)
  t.after(() => {
    e.close()
    rmSync(dir, { recursive: true, force: true })
  })
  return {
    e,
    dir,
    restart() {
      e.close()
      e = new Engine(dir, adapters)
      e.tick()
      return e
    },
  }
}
async function until(fn: () => boolean) {
  const end = Date.now() + 5000
  while (!fn()) {
    if (Date.now() > end) assert.fail(String(fn))
    await wait(5)
  }
}
const write = (text: string) => ({
  name: 'write_file',
  arguments: { path: 'index.html', content: '<!doctype html><html><body>' + text + '</body></html>' },
})
const finish = { name: 'finish', arguments: { summary: 'Ready' } }

test('Coordinator turns run concurrently across chats and never see the other thread or its tool session', async (t) => {
  const turns = new Map<string, { token: string; text: string }>()
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const { e } = fixture(t, async (turn) => {
    const { brief } = JSON.parse(turn.prompt)
    turns.set(brief, { token: turn.mcp.token, text: turn.prompt })
    await gate
    return { text: brief + ' answer' }
  })
  const b = e.createChat('B workspace')
  e.chat('root subject')
  b.chat('second subject')
  await until(() => turns.size === 2)
  assert.doesNotMatch(turns.get('root subject')!.text, /second subject|B workspace/)
  assert.doesNotMatch(turns.get('second subject')!.text, /root subject/)
  assert.equal(e.board().threads!.filter((c) => c.running === 1).length, 2)
  b.control('pause')
  const childSession = turns.get('second subject')!.token
  const call = { name: 'board', arguments: {} }
  assert.equal(((await e.mcp(childSession, call)) as { paused: boolean }).paused, true)
  assert.equal(((await e.mcp(turns.get('root subject')!.token, call)) as { paused: boolean }).paused, false)
  await assert.rejects(e.mcp('expired', call), /expired/)
  e.control('stop')
  release()
  await until(() => !b.live.size && !e.live.size)
  assert.equal(e.s.chat.at(-1)?.text, 'Stopped by user.')
  assert.equal(b.s.chat.at(-1)?.text, 'second subject answer')
  await assert.rejects(e.mcp(childSession, call), /expired/)
})

test('same worker, task ID and filename in two chats keep separate approvals, private drafts and files after restart', async (t) => {
  const f = fixture(t, async (turn) => {
    if (!turn.mcp.token) return { text: 'AGREE' }
    const { brief, history } = JSON.parse(turn.prompt)
    if (history.length) return { calls: [finish] }
    return { calls: [write(brief), { name: 'shell', arguments: { command: 'echo reviewed' } }] }
  })
  const root = f.e,
    other = root.createChat('Other')
  root.renameChat('Main build')
  createTask(root, { title: 'root-content', owner: 'B' })
  createTask(other, { title: 'other-content', owner: 'B' })
  await until(() => root.s.approvals.length === 1 && other.s.approvals.length === 1)
  const one = root.s.approvals[0].id,
    two = other.s.approvals[0].id
  assert.equal(one === two, false)
  assert.throws(() => root.approve(two, true), /no longer valid/)
  assert.equal(root.board().threads![1].approvals, 1)
  assert.doesNotMatch(JSON.stringify(root.board()), /other-content/)
  assert.doesNotMatch(JSON.stringify(other.board()), /root-content/)
  assert.match(readFileSync(join(f.dir, 'workspaces', 'B', 'T1', 'index.html'), 'utf8'), /root-content/)
  assert.match(
    readFileSync(join(f.dir, 'workspaces', 'chats', other.threadId, 'B', 'T1', 'index.html'), 'utf8'),
    /other-content/,
  )
  other.approve(two, false)
  await until(() => other.s.tasks[0]?.status === 'Done')
  assert.equal(root.s.approvals[0].id, one)
  root.renameChat('First')
  other.renameChat('Another')
  const restored = f.restart()
  await until(() => !!restored.live.get('T1')?.wait)
  restored.approve(one, false)
  await until(() => restored.s.tasks[0]?.status === 'Done')
  const reopened = restored.openChat(other.threadId)
  assert.equal(restored.s.project['index.html'], write('root-content').arguments.content)
  assert.equal(reopened.s.project['index.html'], write('other-content').arguments.content)
  assert.deepEqual(
    reopened.board().threads!.map((c) => c.title),
    ['First', 'Another'],
  )
  assert.equal(reopened.s.approvals.length, 0)
})

test('shared settings honor all live calls, per-chat controls, rollback, and valid names', async (t) => {
  const { e } = fixture(t, async () => new Promise(() => {}))
  const other = e.createChat()
  other.control('limits', undefined, { maxSteps: 52, maxCost: 5 })
  other.setAutoRepair(true)
  assert.equal(e.s.limits.maxSteps, 52)
  assert.equal(e.s.autoRepair, true)
  const a = e.getAgent('B')
  other.configure({ ...a, name: 'Second name' })
  assert.equal(e.getAgent('B').name, 'Second name')
  other.recover({ action: 'disable', id: 'C' })
  e.configure({ ...a, name: 'Third name' })
  assert.equal(other.getAgent('B').name, 'Third name')
  assert.equal(other.getAgent('C').disabled, true)
  assert.ok(!e.getAgent('C').disabled)
  assert.throws(() => e.openChat('unknown'), /not found/)
  for (const value of ['', '  ', 'hello\nthere', 'a'.repeat(101)])
    assert.throws(() => e.createChat(value), /chat name/)
  e.store.db.exec("CREATE TRIGGER no_save BEFORE INSERT ON snapshot BEGIN SELECT RAISE(ABORT,'fail'); END")
  assert.throws(() => e.createChat(), /fail/)
  assert.throws(() => other.renameChat('dropped'), /fail/)
  assert.throws(() => other.configure({ ...a, name: 'failed' }), /fail/)
  assert.equal(e.allChats().length, 2)
  assert.equal(other.s.chatTitle, undefined)
  assert.equal(other.getAgent('B').name, 'Third name')
  e.store.db.exec('DROP TRIGGER no_save')
  createTask(other, { owner: 'B', title: 'work' })
  await until(() => other.using('B'))
  assert.throws(() => e.configure(a), /finish/)
  assert.throws(() => e.remove('B'), /owns/)
  e.control('stop')
  assert.equal(other.s.tasks[0].status, 'Running')
  other.control('stop')
  await until(() => !other.live.size)
})

test('authenticated chat selection scopes streaming, file viewer, preview, ZIP, media and mutations', async (t) => {
  const { e } = fixture(t, async () => ({ text: 'received' }))
  const server = app(e).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  e.port = address.port
  t.after(() => {
    server.close()
    server.closeAllConnections()
  })
  const url = 'http://127.0.0.1:' + e.port
  const user = await authenticated(url)
  assert.equal((await client(url).post('/api/chats', {})).status, 401)
  const { id } = await (await user.post('/api/chats', { title: 'Beta' })).json()
  const suffix = '?thread=' + id
  const beta = e.openChat(id)
  assert.equal((await user.post('/api/chat?thread=bad', { text: 'oops' })).status, 400)
  assert.equal((await user.post('/api/control' + suffix + '&thread=main', { action: 'stop' })).status, 400)
  assert.equal((await user.post('/api/chats/rename' + suffix, { title: 'Beta 2' })).status, 200)
  assert.equal(
    (
      await user.post('/api/chat' + suffix, {
        text: 'hello',
        attachments: [{ name: 'doc.txt', data: Buffer.from('scoped').toString('base64'), share: false }],
      })
    ).status,
    200,
  )
  await until(() => !beta.live.size)
  const media = '/api/attachments/' + beta.s.chat[0].attachments![0].id
  assert.equal((await user.request(media)).status, 404)
  assert.equal(await (await user.request(media + suffix)).text(), 'scoped')
  assert.equal(e.s.chat.length, 0)
  e.s.project['index.html'] = write('alpha').arguments.content
  beta.s.project['index.html'] = write('beta').arguments.content
  beta.s.previous['index.html'] = 'old beta'
  beta.save()
  const doc = await (await user.request('/api/file' + suffix + '&path=index.html')).json()
  assert.match(doc.content, /beta/)
  assert.match(doc.patch, /old beta/)
  assert.match(await (await user.request('/preview' + suffix)).text(), /beta/)
  assert.match(await (await user.request('/preview')).text(), /alpha/)
  const zip = unzipSync(new Uint8Array(await (await user.request('/api/download' + suffix)).arrayBuffer()))
  assert.equal(Buffer.from(zip['index.html']).toString(), doc.content)
  const stream = await user.request('/api/events' + suffix, { signal: AbortSignal.timeout(5000) })
  const reader = stream.body!.getReader()
  const next = async () =>
    JSON.parse(
      new TextDecoder()
        .decode((await reader.read()).value)
        .trim()
        .slice(6),
    ) as Board
  try {
    const board = await next()
    assert.equal(board.threadId, id)
    assert.equal(board.threads![1].title, 'Beta 2')
    assert.equal(board.chat[0].text, 'hello')
    assert.equal(board.paused, false)
    await user.post('/api/control' + suffix, { action: 'pause' })
    while (!(await next()).paused) {
      /* drain pre-mutation events */
    }
    assert.equal(e.s.paused, false)
  } finally {
    await reader.cancel()
  }
})
