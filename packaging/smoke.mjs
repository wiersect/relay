// Install in an isolated consumer directory so missing runtime dependencies
// cannot accidentally resolve from the checkout's node_modules.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, existsSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { appVersion } from '../engine/version.ts'
import { authenticated } from '../tests/session.ts'

const directory = mkdtempSync(join(tmpdir(), 'relay-install-'))
const env = { ...process.env }
for (const key of Object.keys(env)) if (key.startsWith('RELAY_')) delete env[key]
const options = { cwd: directory, env, encoding: 'utf8', timeout: 90000 }
const archive = resolve('wiersect-relay-' + appVersion + '.tgz')
try {
  writeFileSync(join(directory, 'package.json'), '{"private":true}')
  execFileSync(process.execPath, [
    process.env.npm_execpath, 'install', '--ignore-scripts', '--no-audit', '--no-fund', archive,
  ], options)
  const root = join(directory, 'node_modules/@wiersect/relay')
  const cli = join(root, 'relay.mjs')
  assert.equal(execFileSync(process.execPath, [cli, '--version'], options).trim(), appVersion)
  assert.equal(existsSync(join(directory, '.relay')), false)
  const result = execFileSync(process.execPath, [join(root, 'protocols/mcp.js')], {
    ...options,
    input: '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}\n',
  })
  assert.equal(JSON.parse(result).result.serverInfo.version, appVersion)
  const proc = spawn(process.execPath, [cli, '--port', '0'], {
    cwd: directory, env, stdio: ['ignore', 'pipe', 'inherit'],
  })
  const closed = once(proc, 'close')
  try {
    const [line] = await once(proc.stdout, 'data', { signal: AbortSignal.timeout(15000) })
    const url = String(line).match(/http:\/\/127\.0\.0\.1:\d+/)?.[0]
    assert.ok(url)
    const page = await (await fetch(url)).text()
    assert.match(page, /<title>Relay/)
    const assets = [...page.matchAll(/(?:href|src)="(\/[^"]+)"/g)]
    assert.ok(assets.length >= 3)
    for (const [, asset] of assets) assert.equal((await fetch(url + asset)).status, 200)
    const relay = await authenticated(url)
    assert.equal((await relay.post('/api/chat', { text: 'Build a habit tracker' })).status, 200)
    const until = Date.now() + 30000
    let board
    do {
      await delay(250)
      board = await (await relay.request('/api/board')).json()
      if (board.tasks.length && board.tasks.every((task) => task.status === 'Done')) break
    } while (Date.now() < until)
    assert.deepEqual(board.tasks.map((task) => task.status), ['Done', 'Done', 'Done'])
    assert.ok(board.files.includes('index.html'))
    assert.ok(existsSync(join(directory, '.relay/relay.sqlite')))
    assert.ok(!existsSync(join(root, '.relay')))
    console.log('Verified installed CLI, MCP, web assets, sign-in and mock build on Node ' + process.version)
  } finally {
    proc.kill('SIGTERM')
    await closed
  }
} finally {
  rmSync(directory, { recursive: true, force: true })
}
