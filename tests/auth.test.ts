import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { TOTP } from 'otpauth'
import { Engine } from '../engine/engine.ts'
import { providers } from '../providers/registry.ts'
import { app } from '../server/http.ts'
import { authenticated, client, testPassword as password } from './session.ts'

async function instance(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'relay-auth-'))
  async function start() {
    const engine = new Engine(dir, providers())
    const server = app(engine).listen(0, '127.0.0.1')
    await once(server, 'listening')
    const address = server.address()
    assert.ok(address && typeof address === 'object')
    engine.port = address.port
    return { engine, server, url: 'http://127.0.0.1:' + address.port }
  }
  let current = await start()
  const stop = async () => {
    const closed = once(current.server, 'close')
    current.server.close()
    current.server.closeAllConnections()
    await closed
    current.engine.close()
  }
  t.after(async () => {
    await stop()
    rmSync(dir, { recursive: true, force: true })
  })
  return {
    dir,
    get url() {
      return current.url
    },
    async restart() {
      await stop()
      current = await start()
    },
  }
}

type Session = ReturnType<typeof client>
const login = (relay: Session, value = password) => relay.post('/api/auth/login', { password: value })
const status = async (relay: Session) => (await relay.request('/api/auth/status')).json()
const verify = (relay: Session, code: string) => relay.post('/api/auth/verify', { code })
async function blocked(relay: Session) {
  for (const path of [
    '/api/board',
    '/api/analytics',
    '/api/extensions',
    '/api/file?path=app.mjs',
    '/api/events',
    '/api/download',
    '/api/attachments/private',
    '/preview',
  ]) {
    const response = await relay.request(path, { signal: AbortSignal.timeout(3000) })
    assert.equal(response.status, 401, path)
  }
  assert.equal((await relay.request('/api/attachments/private', { method: 'HEAD' })).status, 401)
  for (const path of ['chat', 'agent', 'test', 'control', 'approval', 'reasoning', 'transcribe', 'remove'])
    assert.equal((await relay.post('/api/' + path, {})).status, 401, path)
}

test('only a completed first password change grants access and the default stops working', async (t) => {
  const relay = await instance(t)
  const user = client(relay.url)
  assert.equal((await status(user)).stage, 'login')
  await blocked(user)
  const loginRoute = '/api/auth/login'
  const data = { password: '123456' }
  assert.equal((await user.post(loginRoute, data, 'https://other.invalid')).status, 403)
  const noHeader = await user.request(loginRoute, {
    method: 'POST',
    headers: { origin: relay.url, 'content-type': 'application/json' },
    body: JSON.stringify(data),
  })
  assert.equal(noHeader.status, 403)
  const first = await login(user, '123456')
  assert.equal((await first.json()).stage, 'password')
  const header = first.headers.get('set-cookie') ?? ''
  assert.match(header, /HttpOnly/i)
  assert.match(header, /SameSite=Strict/i)
  assert.match(first.headers.get('cache-control') ?? '', /no-store/)
  const temporary = user.cookie
  await blocked(user)
  for (const newPassword of ['123456', 'short', 'X'.repeat(129)]) {
    const rejected = await user.post('/api/auth/password', { newPassword })
    assert.equal(rejected.status, 400)
    assert.ok(!(await rejected.text()).includes(newPassword))
  }
  assert.equal((await status(user)).stage, 'password')
  const second = client(relay.url)
  assert.equal((await (await login(second, '123456')).json()).stage, 'password')
  const reset = await user.post('/api/auth/password', { newPassword: password })
  assert.equal((await reset.json()).stage, 'ready')
  assert.notEqual(user.cookie, temporary)
  assert.equal((await user.request('/api/board')).status, 200)
  assert.equal((await user.request('/api/board', { headers: { cookie: temporary } })).status, 401)
  assert.equal((await status(second)).stage, 'login')
  await relay.restart()
  const fresh = client(relay.url)
  assert.equal((await login(fresh, '123456')).status, 401)
  assert.equal((await (await login(fresh)).json()).stage, 'ready')
})

test('first setup and later password changes reject seven characters and accept eight', async (t) => {
  const relay = await instance(t)
  const user = client(relay.url)
  assert.equal((await login(user, '123456')).status, 200)
  const change = (newPassword: string, password?: string) =>
    user.post('/api/auth/password', { newPassword, password })

  const first = 'Seven+1!'
  const second = 'NewKey!8'
  for (const [current, next] of [[undefined, first], [first, second]] as const) {
    const short = await change(next.slice(0, 7), current)
    assert.equal(short.status, 400)
    assert.match((await short.json()).error, /8 to 128 characters/)
    const accepted = await change(next, current)
    assert.equal(accepted.status, 200)
    assert.equal((await accepted.json()).stage, 'ready')
  }
  assert.equal((await change(second, second)).status, 400)
  assert.equal((await login(client(relay.url), second)).status, 200)
})

test('logout terminates live updates and revokes the session on the server', async (t) => {
  const relay = await instance(t)
  const user = await authenticated(relay.url)
  const cookie = user.cookie
  const feed = await user.request('/api/events', { signal: AbortSignal.timeout(5000) })
  assert.equal(feed.status, 200)
  const reader = feed.body!.getReader()
  assert.equal((await reader.read()).done, false)
  assert.equal((await user.post('/api/auth/logout', {})).status, 200)
  while (!(await reader.read()).done) {
    // Allow an explicit sign-out event before the response ends.
  }
  assert.equal((await status(user)).stage, 'login')
  assert.equal((await user.request('/api/board', { headers: { cookie } })).status, 401)
})

test('password changes check the current password and invalidate existing sessions', async (t) => {
  const relay = await instance(t)
  const user = await authenticated(relay.url)
  const other = await authenticated(relay.url, false)
  const old = user.cookie
  const newPassword = 'Later October! New light 73'
  const change = (value: string) => user.post('/api/auth/password', { password: value, newPassword })
  assert.equal((await change('wrong')).status, 401)
  assert.equal((await change(password)).status, 200)
  assert.notEqual(user.cookie, old)
  assert.equal((await user.request('/api/board')).status, 200)
  assert.equal((await other.request('/api/board')).status, 401)
  assert.equal((await login(other)).status, 401)
  assert.equal((await (await login(other, newPassword)).json()).stage, 'ready')
})

function clock(t: TestContext) {
  let time = Date.now()
  t.mock.method(Date, 'now', () => time)
  return (milliseconds: number) => {
    time += milliseconds
  }
}

test('expired sessions lose read and write access without waiting for client logout', async (t) => {
  const advance = clock(t)
  const relay = await instance(t)
  const pending = client(relay.url)
  const challenge = await (await login(pending, '123456')).json()
  assert.equal(challenge.expiresAt - Date.now(), 5 * 60_000)
  advance(5 * 60_000)
  assert.equal((await pending.post('/api/auth/password', { newPassword: password })).status, 401)
  const user = await authenticated(relay.url)
  const { expiresAt } = await status(user)
  assert.equal(expiresAt - Date.now(), 12 * 60 * 60_000)
  advance(expiresAt - Date.now() + 1)
  assert.equal((await user.request('/api/board')).status, 401)
  assert.equal((await user.post('/api/chat', { text: 'Session expired' })).status, 401)
  assert.equal((await status(user)).stage, 'login')
})

test('authentication and API requests have separate per-minute limits', async (t) => {
  const advance = clock(t)
  const relay = await instance(t)
  const user = client(relay.url)
  for (let i = 0; i < 30; i++) assert.equal((await login(user, '123456')).status, 200)
  const limited = await login(user, '123456')
  assert.equal(limited.status, 429)
  assert.equal(limited.headers.get('retry-after'), '60')
  assert.equal((await status(user)).stage, 'password')
  advance(60_000)
  for (let i = 0; i < 300; i++) assert.equal((await status(user)).stage, 'password')
  const read = await user.request('/api/auth/status')
  assert.equal(read.status, 429)
  assert.equal(read.headers.get('retry-after'), '60')
  advance(60_000)
  assert.equal((await login(user, '123456')).status, 200)
})

test('setup expires and belongs only to the session that requested it', async (t) => {
  const advance = clock(t)
  const relay = await instance(t)
  const owner = await authenticated(relay.url)
  const other = await authenticated(relay.url, false)
  const { secret } = await (await owner.post('/api/auth/enroll', { password })).json()
  const token = new TOTP({ secret })
  const confirm = (session: Session) => session.post('/api/auth/enable', { code: token.generate() })
  assert.equal((await confirm(other)).status, 400)
  advance(301_000)
  assert.equal((await confirm(owner)).status, 400)
  assert.equal((await status(owner)).twoFactor, false)
})

test('the failed-attempt limit persists across restarts and expires after the cooldown', async (t) => {
  const advance = clock(t)
  const relay = await instance(t)
  for (let i = 0; i < 5; i++) {
    const rejected = await login(client(relay.url), 'incorrect test password')
    assert.equal(rejected.status, 401)
  }
  await relay.restart()
  const user = client(relay.url)
  const blocked = await login(user, '123456')
  assert.equal(blocked.status, 429)
  const seconds = Number(blocked.headers.get('retry-after'))
  assert.ok(seconds > 0 && seconds <= 300)
  assert.equal((await status(user)).stage, 'login')
  advance(301_000)
  assert.equal((await (await login(user, '123456')).json()).stage, 'password')
})

async function enable(owner: Session) {
  assert.equal((await status(owner)).twoFactor, false)
  const enroll = (value: string) => owner.post('/api/auth/enroll', { password: value })
  assert.equal((await enroll('incorrect')).status, 401)
  const { secret, uri } = await (await enroll(password)).json()
  assert.match(secret, /^[A-Z2-7]+$/)
  assert.match(uri, /^otpauth:\/\/totp\//)
  assert.equal(new URL(uri).searchParams.get('secret'), secret)
  assert.equal((await status(owner)).twoFactor, false)
  const authenticator = new TOTP({ secret, digits: 6, algorithm: 'SHA1', period: 30 })
  const initial = authenticator.generate()
  const activation = await owner.post('/api/auth/enable', { code: initial })
  assert.equal(activation.status, 200)
  const { twoFactor, recoveryCodes } = await activation.json()
  assert.equal(twoFactor, true)
  assert.equal(recoveryCodes.length, 10)
  assert.equal(new Set(recoveryCodes).size, 10)
  return { authenticator, initial, secret, recoveryCodes }
}

test('a new login challenge does not reset the failed second-factor counter', async (t) => {
  clock(t)
  const relay = await instance(t)
  const owner = await authenticated(relay.url)
  const { initial } = await enable(owner)
  const first = client(relay.url)
  assert.equal((await (await login(first)).json()).stage, 'verify')
  for (let i = 0; i < 3; i++) assert.equal((await verify(first, initial)).status, 401)
  const second = client(relay.url)
  assert.equal((await (await login(second)).json()).stage, 'verify')
  for (let i = 0; i < 2; i++) assert.equal((await verify(second, initial)).status, 401)
  const rejected = await verify(second, initial)
  assert.equal(rejected.status, 429)
  assert.ok(Number(rejected.headers.get('retry-after')) > 0)
  assert.equal((await second.request('/api/board')).status, 401)
})

test('2FA persists, requires proof, rejects reuse and grants one-time recovery', async (t) => {
  const advance = clock(t)
  const relay = await instance(t)
  const owner = await authenticated(relay.url)
  const { authenticator, initial, secret, recoveryCodes } = await enable(owner)
  const secrets = [password, secret, ...recoveryCodes, owner.cookie.split('=')[1]]
  for (const data of [await status(owner), await (await owner.request('/api/board')).json()]) {
    for (const value of secrets) assert.ok(!JSON.stringify(data).includes(value))
  }
  for (const file of readdirSync(relay.dir, { withFileTypes: true })) {
    if (!file.isFile()) continue
    const bytes = readFileSync(join(relay.dir, file.name))
    for (const value of secrets)
      assert.ok(!bytes.includes(value), 'No cleartext credential in ' + file.name)
  }
  await relay.restart()
  const user = client(relay.url)
  assert.equal((await (await login(user)).json()).stage, 'verify')
  const pending = user.cookie
  await blocked(user)
  assert.equal((await verify(user, initial)).status, 401)
  advance(30_000)
  const code = authenticator.generate()
  assert.equal((await (await verify(user, code)).json()).stage, 'ready')
  assert.notEqual(user.cookie, pending)
  assert.equal((await user.request('/api/board')).status, 200)
  const recovery = client(relay.url)
  assert.equal((await (await login(recovery)).json()).stage, 'verify')
  assert.equal((await verify(recovery, code)).status, 401)
  assert.equal((await (await verify(recovery, recoveryCodes[0])).json()).stage, 'ready')
  await relay.restart()
  const restored = client(relay.url)
  assert.equal((await (await login(restored)).json()).stage, 'verify')
  assert.equal((await verify(restored, recoveryCodes[0])).status, 401)
  assert.equal((await verify(restored, recoveryCodes[1])).status, 200)
  const change = await restored.post('/api/auth/password', {
    password,
    newPassword: 'Unverified password 43!',
  })
  assert.equal(change.status, 401)
  assert.equal((await restored.post('/api/auth/disable', { password })).status, 401)
  advance(30_000)
  const disable = await restored.post('/api/auth/disable', { password, code: authenticator.generate() })
  assert.equal(disable.status, 200)
  assert.equal((await status(restored)).twoFactor, false)
  assert.equal((await (await login(client(relay.url))).json()).stage, 'ready')
})

test('only one concurrent setup can claim the workspace', async (t) => {
  const relay = await instance(t)
  const users = [client(relay.url), client(relay.url)]
  await Promise.all(users.map((user) => login(user, '123456')))
  const responses = await Promise.all(
    users.map((user, index) => user.post('/api/auth/password', { newPassword: password + String(index) })),
  )
  assert.deepEqual(responses.map((r) => r.status).sort(), [200, 401])
  for (const [i, user] of users.entries()) {
    const won = responses[i].status === 200
    assert.equal((await user.request('/api/board')).status, won ? 200 : 401)
    assert.equal((await login(client(relay.url), password + String(i))).status, won ? 200 : 401)
  }
})

test('two challenges cannot spend the same recovery code concurrently', async (t) => {
  const relay = await instance(t)
  const owner = await authenticated(relay.url)
  const { recoveryCodes } = await enable(owner)
  const users = [client(relay.url), client(relay.url)]
  await Promise.all(users.map((user) => login(user)))
  const responses = await Promise.all(users.map((user) => verify(user, recoveryCodes[0])))
  assert.deepEqual(responses.map((r) => r.status).sort(), [200, 401])
  const boards = await Promise.all(users.map((u) => u.request('/api/board')))
  assert.deepEqual(boards.map((r) => r.status).sort(), [200, 401])
})
