import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { Engine } from '../engine/engine.ts'
import { exportDatabase, readDatabase, applyDatabase, summary } from '../engine/portable.ts'
import type { Config } from '../engine/storage.ts'
import { mockTurn } from '../providers/mock.ts'
import { Authentication } from '../server/auth.ts'

const passphrase = 'test-only portable credentials'
const account = (password: string) => JSON.stringify({ password, factor: null, last: -1, recovery: [] })
const local = { command: process.execPath, args: [resolve('examples/text-server.mjs'), '--stdio'] }

function fixture(t: TestContext, config: Config = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'relay-portable-'))
  const open = () =>
    new Engine(dir, { mock: { acceptsKey: true, run: async (turn) => mockTurn(turn) } }, config)
  let engine = open()
  t.after(() => {
    engine.close()
    rmSync(dir, { recursive: true, force: true })
  })
  return {
    engine,
    restart() {
      engine.close()
      engine = open()
      engine.tick()
      return engine
    },
  }
}

test('encrypted export restores completed tasks, attachments, analytics and disabled extensions without transferring credentials', async (t) => {
  const { engine: source } = fixture(t, { mcpServers: { sourceonly: local } })
  source.configure({ ...source.getAgent('A'), key: 'source-vault-secret' })
  new Authentication(source.store)
  source.store.db.prepare('UPDATE auth_account SET data=?').run(account('source-private-account'))
  source.store.db
    .prepare('INSERT INTO auth_sessions(id,stage,expires) VALUES(?,?,?)')
    .run('private-session', 'ready', Date.now() + 10000)
  await source.extensions.update({
    action: 'import',
    markdown: readFileSync('examples/review/SKILL.md', 'utf8'),
  })
  await source.extensions.update({ action: 'skill', name: 'review', enabled: true, agents: ['A'] })
  source.deliver('B', 'C', 'Hello from a teammate')
  const attachment = Buffer.from('exported attachment')
  source.chat('/skill review Build a notes app', 'en', [
    { name: 'notes.txt', data: attachment.toString('base64') },
  ])
  await assert.rejects(exportDatabase(source, passphrase), /Finish or stop/)
  const end = Date.now() + 5000
  while (source.live.size) {
    if (Date.now() > end) assert.fail('build timed out')
    await delay(5)
  }
  assert.ok(source.s.tasks.length > 0 && source.s.tasks.every((t) => t.status === 'Done'))
  const file = await exportDatabase(source, passphrase)
  assert.equal(file.includes('Build a notes app'), false)
  const data = await readDatabase(file, passphrase)
  assert.deepEqual(summary(data), {
    createdAt: data.createdAt,
    agents: 3,
    tasks: source.s.tasks.length,
    files: Object.keys(source.s.project).length,
    messages: 2,
  })
  assert.doesNotMatch(
    JSON.stringify(data),
    /source-vault-secret|source-private-account|private-session|sourceonly|text-server.mjs/,
  )
  for (const mutation of [{ id: '../../work' }, { owner: '../outside' }, { dependencies: ['T1'] }]) {
    const broken = structuredClone(data)
    Object.assign(broken.state.tasks[0], { status: 'Failed' }, mutation)
    assert.throws(() => applyDatabase(source, broken), /Invalid backup/)
  }
  const destination = fixture(t, { mcpServers: { target: local } })
  const target = destination.engine
  new Authentication(target.store)
  target.store.db.prepare('UPDATE auth_account SET data=?').run(account('target-private-account'))
  target.configure({ ...target.getAgent('A'), key: 'target-vault-secret' })
  await target.extensions.update({ action: 'refresh', name: 'target' })
  await target.extensions.update({ action: 'server', name: 'target', enabled: true, agents: ['A'] })
  data.servers.push({ name: 'docs', agents: ['A'], url: 'https://example.com/mcp' })
  applyDatabase(target, data)
  target.reloadAfterImport()
  assert.equal(target.store.key('A'), undefined)
  assert.deepEqual(target.board().chat, source.board().chat)
  const restored = destination.restart()
  assert.deepEqual(restored.s.chat, source.s.chat)
  assert.deepEqual(restored.s.project, source.s.project)
  assert.deepEqual(restored.s.tasks, source.s.tasks)
  assert.deepEqual(restored.s.messages, source.s.messages)
  assert.deepEqual(restored.s.usage, source.s.usage)
  assert.equal(restored.store.key('A'), undefined)
  assert.equal(restored.getAgent('A').hasKey, false)
  assert.equal(
    restored.store.db.prepare('SELECT data FROM auth_account').get()!.data,
    account('target-private-account'),
  )
  assert.equal(restored.board().requestRevision, source.board().requestRevision)
  assert.deepEqual(restored.store.fileBytes(source.s.chat[0].attachments![0].id), attachment)
  const library = restored.extensions.library()
  assert.deepEqual(
    library.servers.map((s) => s.name),
    ['docs', 'target'],
  )
  assert.ok(library.servers.every((s) => !s.enabled))
  assert.equal(library.skills[0].enabled, false)
  assert.equal(library.skills[0].name, 'review')
  assert.equal(restored.live.size, 0)
})

test('portable files reject unsupported formats, wrong passwords and modified ciphertext', async (t) => {
  const { engine } = fixture(t)
  await assert.rejects(exportDatabase(engine, '1234567'), /8 to 128/)
  const file = await exportDatabase(engine, passphrase)
  await assert.rejects(readDatabase(Buffer.from('SQLite format 3'), passphrase), /Invalid backup/)
  const unknown = Buffer.from(file)
  unknown[7] = 99
  await assert.rejects(readDatabase(unknown, passphrase), /Invalid backup/)
  await assert.rejects(readDatabase(file, 'wrong password'), /Invalid backup/)
  file[file.length - 1] ^= 1
  await assert.rejects(readDatabase(file, passphrase), /Invalid backup/)
})

test('invalid imports and failed transactions leave the original database intact', async (t) => {
  const { engine } = fixture(t, { mcpServers: { local } })
  engine.configure({ ...engine.getAgent('B'), key: 'existing-private-key' })
  const data = await readDatabase(await exportDatabase(engine, passphrase), passphrase)
  const db = engine.store.db
  const original = db.prepare('SELECT * FROM snapshot').get()
  for (const state of [
    { jobs: { startup: {} } },
    { vault: { A: 'imported-private-key' } },
    { settings: { commands: {} } },
    { agents: [{ ...data.state.agents[0], key: 'imported-private-key' }] },
    { agents: [{ ...data.state.agents[0], settings: { key: 'imported-private-key' } }] },
    { agents: [{ ...data.state.agents[0], hasKey: true }] },
    { approvals: [{}] },
    { project: { '../x': 'bad' } },
    { agents: [{ ...data.state.agents[0], id: '../test' }] },
    { chat: [{ from: 'user' }] },
  ]) {
    assert.throws(
      () => applyDatabase(engine, { ...data, state: { ...data.state, ...state } } as typeof data),
      /Invalid backup/,
    )
  }
  assert.throws(
    () =>
      applyDatabase(engine, {
        ...data,
        servers: [{ name: 'local', url: 'https://example.com/', agents: [] }],
      }),
    /conflicts/,
  )
  const unavailable = structuredClone(data)
  unavailable.state.agents[0].provider = 'unknown-provider'
  assert.throws(() => applyDatabase(engine, unavailable), /unavailable providers/)
  db.exec("CREATE TRIGGER deny BEFORE INSERT ON snapshot BEGIN SELECT RAISE(ABORT,'failure'); END")
  assert.throws(() => applyDatabase(engine, data), /Invalid backup/)
  assert.equal(db.prepare('SELECT count(*) AS n FROM vault').get()!.n, 1)
  assert.deepEqual(db.prepare('SELECT * FROM snapshot').get(), original)
})

test('failed assignments are retryable without resuming old job state', async (t) => {
  const source = fixture(t).engine
  source.adapters.mock.run = async (turn) => {
    if (turn.agent.id === 'A') {
      return {
        calls: [
          {
            name: 'plan',
            arguments: {
              contract: 'Render local data',
              tasks: [{ owner: 'B', title: 'Page', details: 'Write index.html', dependencies: [] }],
            },
          },
          { name: 'reply', arguments: { text: 'Assigned' } },
        ],
      }
    }
    if (!turn.mcp.token) return { text: 'AGREE' }
    return { calls: [{ name: 'shell', arguments: { command: 'echo private_command' } }] }
  }
  source.chat('Build a single page')
  const wait = async (ready: () => boolean) => {
    const end = Date.now() + 5000
    while (!ready()) {
      if (Date.now() > end) assert.fail('engine did not settle')
      await delay(5)
    }
  }
  await wait(() => source.s.approvals.length > 0)
  source.control('stop')
  await wait(() => !source.live.size)
  assert.equal(source.s.tasks[0].status, 'Failed')
  assert.ok(source.s.jobs.T1)
  const data = await readDatabase(await exportDatabase(source, passphrase), passphrase)
  const target = fixture(t)
  applyDatabase(target.engine, data)
  const imported = target.restart()
  assert.deepEqual(imported.s.jobs, {})
  assert.deepEqual(imported.s.approvals, [])
  assert.equal(imported.live.size, 0)
  imported.adapters.mock.run = async (turn) =>
    turn.mcp.token
      ? {
          calls: [
            { name: 'write_file', arguments: { path: 'index.html', content: '<main>Fresh</main>' } },
            { name: 'finish', arguments: { summary: 'Page ready' } },
          ],
        }
      : { text: 'AGREE' }
  imported.control('retry', 'T1')
  await wait(() => !imported.live.size)
  assert.equal(imported.s.tasks[0].status, 'Done')
  assert.equal(imported.s.project['index.html'], '<main>Fresh</main>')
})
