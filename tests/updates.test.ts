import assert from 'node:assert/strict'
import { once } from 'node:events'
import { test, type TestContext } from 'node:test'
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { zipSync, strToU8 } from 'fflate'
import { Engine } from '../engine/engine.ts'
import { providers } from '../providers/registry.ts'
import { authenticated, client, testPassword } from './session.ts'
import { app } from '../server/http.ts'
import { readConfig } from '../server/config.ts'
import { channel, sourceDir, sourceDigest } from '../server/updates.ts'

const version = '9.0.1',
  repository = 'local-test/relay'
const manifest = { name: 'relay-agent-studio', version }
const content = Buffer.from(
  zipSync({
    'package.json': strToU8(JSON.stringify(manifest)),
    'package-lock.json': strToU8(
      JSON.stringify({ ...manifest, lockfileVersion: 3, packages: { '': manifest } }),
    ),
    'tsconfig.json': strToU8('{}'),
    'vite.config.ts': strToU8('export default {}'),
    'server/main.ts': strToU8("export const version='9.0.1'"),
    'web/index.html': strToU8('<title>Relay</title>'),
  }),
)
async function fixture(t: TestContext, pinned: boolean) {
  const previous = process.env.RELAY_LAUNCHED
  process.env.RELAY_LAUNCHED = '1'
  const root = mkdtempSync(join(tmpdir(), 'relay-update-'))
  const config = join(root, 'relay.config.json')
  const original = JSON.stringify({
    updateRepository: pinned ? repository : '',
    custom: 'retained',
    maxCost: 1.25,
  })
  writeFileSync(config, original)
  const options = readConfig(config)
  assert.equal(options.configVersion, 1)
  const engine = new Engine(root, providers(), options, config)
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
    rmSync(root, { recursive: true, force: true })
    if (previous === undefined) delete process.env.RELAY_LAUNCHED
    else process.env.RELAY_LAUNCHED = previous
  })
  const url = 'http://127.0.0.1:' + address.port
  const local = globalThis.fetch
  const trace: string[] = []
  let digest = 'sha256:' + createHash('sha256').update(content).digest('hex')
  t.mock.method(globalThis, 'fetch', async (input: URL | string, init?: RequestInit) => {
    if (String(input).startsWith(url + '/')) return local(input, init)
    trace.push(String(input))
    if (String(input) === 'https://api.github.com/repos/' + repository + '/releases/latest') {
      return Response.json({
        draft: false,
        prerelease: false,
        tag_name: 'v' + version,
        assets: [{ name: 'relay.zip', state: 'uploaded', size: content.byteLength, digest }],
      })
    }
    if (
      String(input) ===
      'https://github.com/' + repository + '/releases/download/v' + version + '/relay.zip'
    )
      return new Response(content)
    throw Error('Unexpected host')
  })
  const user = await authenticated(url)
  return {
    root,
    original,
    config,
    trace,
    guest: client(url),
    user,
    info: async () => (await user.request('/api/maintenance')).json(),
    changeDigest() {
      digest = 'sha256:' + '0'.repeat(64)
    },
  }
}
const lookup = '/api/updates/check',
  stage = '/api/updates/stage'

test('an editable GitHub preference enables release checks without granting permission to install code', async (t) => {
  const { guest, user, info, trace } = await fixture(t, false)
  assert.equal((await guest.post(lookup, { repository })).status, 401)
  assert.equal((await guest.post(stage, { version })).status, 401)
  assert.equal((await user.post(lookup, { repository: 'http://localhost:9999' })).status, 400)
  assert.equal(trace.length, 0)
  assert.equal((await info()).repository, '')
  const response = await (await user.post(lookup, { repository })).json()
  assert.equal(response.newer, true)
  assert.equal((await info()).repository, repository)
  assert.equal((await info()).canStage, false)
  await user.post(lookup, { repository, automatic: true })
  assert.equal(trace.length, 1)
  assert.equal((await user.post(stage, { version, password: testPassword })).status, 400)
  assert.equal(trace.length, 1)
  await user.post(lookup, { repository: '' })
  assert.equal((await info()).repository, '')
})

test('only the pinned, rechecked asset can be staged and activation waits for restart', async (t) => {
  const { user, root, config, original, trace, info } = await fixture(t, true)
  assert.equal((await user.post(lookup, { repository: 'another/repo' })).status, 400)
  assert.equal((await user.post(lookup, { repository })).status, 200)
  assert.equal((await user.post(stage, { version, password: 'wrong' })).status, 401)
  assert.equal(trace.length, 1)
  assert.equal((await user.post(stage, { version, password: testPassword })).status, 200)
  assert.equal(trace.length, 3)
  assert.equal((await info()).staged, version)
  assert.equal((await info()).backups, 1)
  assert.equal(readFileSync(config, 'utf8'), original)
  const state = channel(root)
  assert.equal(state.active, undefined)
  assert.equal(state.pending?.repository, repository)
  const dir = sourceDir(root, state.pending!)
  assert.equal(sourceDigest(dir), state.pending?.tree)
  writeFileSync(join(dir, 'web/index.html'), '<p>changed</p>')
  assert.notEqual(sourceDigest(dir), state.pending?.tree)
  assert.equal((await user.post(stage, { version, password: testPassword })).status, 400)
})

test('a replaced release is rejected before downloading or changing the active workspace', async (t) => {
  const { user, root, trace, changeDigest } = await fixture(t, true)
  await user.post(lookup, { repository })
  changeDigest()
  assert.equal((await user.post(stage, { version, password: testPassword })).status, 400)
  assert.equal(trace.length, 2)
  assert.deepEqual(channel(root), {})
})
test('a newer or malformed local configuration stays unchanged', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'relay-config-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'config.json')
  for (const content of [
    '{"configVersion":99}',
    '{"agents":false}',
    '{"mcpServers":42}',
    '{"bad":"sensitive"',
  ]) {
    writeFileSync(path, content)
    assert.throws(
      () => readConfig(path),
      (e: Error) => !e.message.includes('sensitive'),
    )
    assert.equal(readFileSync(path, 'utf8'), content)
  }
})
