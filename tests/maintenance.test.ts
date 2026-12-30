import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Engine } from '../engine/engine.ts'
import { appVersion, configVersion, schemaVersion } from '../engine/database.ts'
import { providers } from '../providers/registry.ts'
import { app } from '../server/http.ts'
import { authenticated, client, testPassword } from './session.ts'

const passphrase = 'portable café % 0123'
const routes = ['export', 'inspect', 'import', 'snapshot'].map((name) => '/api/database/' + name)
type User = ReturnType<typeof client>

async function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'relay-maintenance-'))
  const engine = new Engine(dir, providers())
  const server = app(engine).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  engine.port = address.port
  t.after(async () => {
    const closed = once(server, 'close')
    server.close()
    server.closeAllConnections()
    await closed
    engine.close()
    rmSync(dir, { recursive: true, force: true })
  })
  return { engine, dir, url: 'http://127.0.0.1:' + address.port }
}
const info = async (user: User) => (await user.request('/api/maintenance')).json()
const inspect = (user: User, backup: ArrayBuffer, password = passphrase) =>
  user.request('/api/database/inspect', {
    method: 'POST',
    body: backup,
    headers: {
      'x-relay': '1',
      'content-type': 'application/octet-stream',
      'x-relay-passphrase': encodeURIComponent(password),
    },
  })
const restore = (user: User, token: string, password = testPassword) =>
  user.post('/api/database/import', { token, password })

test('maintenance needs a ready session and protects database actions from cross-site requests', async (t) => {
  const { url } = await fixture(t)
  const guest = client(url)
  for (const stage of ['guest', 'password']) {
    if (stage === 'password') await guest.post('/api/auth/login', { password: '123456' })
    assert.equal((await guest.request('/api/maintenance')).status, 401)
    for (const route of routes) assert.equal((await guest.post(route, {})).status, 401, route)
  }
  const user = await authenticated(url)
  for (const route of routes) {
    assert.equal((await user.request(route, { method: 'POST' })).status, 403, route)
    assert.equal((await user.post(route, {}, 'https://other.invalid')).status, 403, route)
  }
  const state = await info(user)
  assert.equal(state.schema, schemaVersion)
  assert.equal(state.version, appVersion)
  assert.equal(state.configVersion, configVersion)
  assert.equal(state.backups, 0)
  assert.equal(state.busy, false)
  const snapshot = await user.post('/api/database/snapshot', {})
  assert.equal(snapshot.status, 200)
  assert.deepEqual(await snapshot.json(), { backups: 1 })
  assert.equal((await info(user)).backups, 1)
})

test('database transfer validates preview, binds it to the session and revision, and keeps destination sign-in', async (t) => {
  const source = await fixture(t),
    target = await fixture(t)
  const owner = client(source.url)
  await owner.post('/api/auth/login', { password: '123456' })
  const sourcePassword = 'source password only'
  assert.equal((await owner.post('/api/auth/password', { newPassword: sourcePassword })).status, 200)
  const user = await authenticated(target.url)
  const other = await authenticated(target.url, false)
  const setup = async (user: User, name: string, key: string) => {
    const result = await user.post('/api/agent', {
      id: 'B',
      name,
      role: 'Designer',
      provider: 'openai',
      model: 'fixture',
      key,
    })
    assert.equal(result.status, 200)
  }
  await setup(owner, 'Source', 'source-api-key')
  await setup(user, 'Target', 'target-api-key')
  source.engine.s.project = { 'index.html': '<main>Imported project</main>' }
  source.engine.save()
  const exported = await owner.post('/api/database/export', { passphrase })
  assert.equal(exported.status, 200)
  assert.match(exported.headers.get('content-type') ?? '', /application\/octet-stream/)
  assert.match(exported.headers.get('content-disposition') ?? '', /attachment;.*\.relay/)
  assert.equal(exported.headers.get('cache-control'), 'no-store')
  const backup = await exported.arrayBuffer()
  for (const secret of ['source-api-key', sourcePassword, 'Imported project', passphrase])
    assert.equal(Buffer.from(backup).includes(secret), false)

  for (const failed of [
    await inspect(user, backup, 'wrong passphrase'),
    await inspect(user, new ArrayBuffer(8)),
  ]) {
    assert.equal(failed.status, 400)
    assert.match((await failed.json()).error, /Invalid backup/)
  }
  const preview = async () => {
    const response = await inspect(user, backup)
    assert.equal(response.status, 200)
    const { token, createdAt, ...summary } = await response.json()
    assert.ok(token && createdAt)
    assert.deepEqual(summary, { files: 1, agents: 3, tasks: 0, messages: 0 })
    return token as string
  }
  const stale = await preview()
  assert.equal((await restore(other, stale)).status, 400)
  assert.equal((await user.post('/api/control', { action: 'pause' })).status, 200)
  const changed = await restore(user, stale)
  assert.equal(changed.status, 400)
  assert.match((await changed.json()).error, /Preview this backup again/)
  const token = await preview()
  assert.equal((await restore(user, token, 'wrong account password')).status, 401)
  assert.equal((await info(user)).backups, 0)
  assert.equal(target.engine.store.key('B'), 'target-api-key')
  assert.equal(target.engine.getAgent('B').name, 'Target')

  const reply = await restore(user, token)
  assert.equal(reply.status, 200)
  assert.deepEqual(await reply.json(), { ok: true })
  assert.equal((await restore(user, token)).status, 400)
  assert.equal((await info(user)).backups, 1)
  const board = await (await user.request('/api/board')).json()
  assert.equal(board.agents[1].name, 'Source')
  assert.equal(board.agents[1].hasKey, false)
  assert.equal(target.engine.store.key('B'), undefined)
  assert.deepEqual(board.files, ['index.html'])
  assert.equal(
    (await (await user.request('/api/file?path=index.html')).json()).content,
    '<main>Imported project</main>',
  )
  assert.equal((await (await user.request('/api/auth/status')).json()).stage, 'ready')
  assert.equal((await client(target.url).post('/api/auth/login', { password: sourcePassword })).status, 401)
  await authenticated(target.url, false)

  // The local recovery copy contains the pre-import target, including its own vault.
  const root = join(target.dir, 'backups')
  const previous = join(root, readdirSync(root)[0])
  assert.equal(JSON.parse(readFileSync(join(previous, 'manifest.json'), 'utf8')).reason, 'import')
  const saved = new DatabaseSync(join(previous, 'relay.sqlite'), { readOnly: true })
  try {
    const snapshot = saved.prepare('SELECT data FROM snapshot WHERE id=1').get()!
    assert.equal(JSON.parse(String(snapshot.data)).agents[1].name, 'Target')
    assert.ok(saved.prepare("SELECT id FROM vault WHERE id='B'").get())
  } finally {
    saved.close()
  }
})

test('offline recovery creates an independent copy and cannot replace an existing directory', async (t) => {
  const { execFileSync } = await import('node:child_process')
  const { dir, engine, url } = await fixture(t)
  await authenticated(url)
  engine.s.project = { 'restore.md': 'local recovery fixture' }
  engine.save()
  const saved = engine.store.backup('manual')
  const target = join(dir, 'recovered')
  const recover = () =>
    execFileSync(process.execPath, ['server/recover.ts', saved, target], { stdio: 'pipe' })
  recover()
  const copy = new DatabaseSync(join(target, 'relay.sqlite'), { readOnly: true })
  try {
    assert.equal(copy.prepare('SELECT COUNT(*) AS n FROM auth_sessions').get()!.n, 0)
    assert.equal(
      JSON.parse(String(copy.prepare('SELECT data FROM snapshot').get()!.data)).project['restore.md'],
      'local recovery fixture',
    )
    assert.ok(copy.prepare('SELECT data FROM auth_account').get())
    assert.deepEqual(readFileSync(join(target, 'key')), readFileSync(join(dir, 'key')))
    assert.throws(recover)
  } finally {
    copy.close()
  }
})
