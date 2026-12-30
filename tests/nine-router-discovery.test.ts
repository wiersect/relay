import assert from 'node:assert/strict'
import { once } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer, type RequestListener } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { detectNineRouter, fetchRouterModels, normalizeRouterUrl } from '../providers/nine-router.ts'

function directory(t: TestContext) {
  const cwd = mkdtempSync(join(tmpdir(), 'relay-nine-router-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  return cwd
}

async function listen(t: TestContext, serve: RequestListener) {
  const server = createServer(serve).listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.close()
    server.closeAllConnections()
  })
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  return { server, port: address.port, url: 'http://127.0.0.1:' + address.port }
}

test('local discovery identifies a running 9Router independently of a CLI installation', async (t) => {
  const requests: string[] = []
  const { port } = await listen(t, (req, res) => {
    assert.equal(req.method, 'GET')
    assert.equal(req.headers.authorization, undefined)
    assert.equal(req.headers.cookie, undefined)
    requests.push(req.url!)
    if (req.url === '/api/health') res.end('{"ok":true}')
    else res.end('{"name":"9Router - AI Infrastructure Management","short_name":"9Router"}')
  })
  const cwd = directory(t)
  const absent = await detectNineRouter(undefined, { cwd, path: '', port })
  assert.deepEqual(absent, { service: 'online', installed: false })
  assert.deepEqual(requests, ['/api/health', '/manifest.webmanifest'])
  const pkg = join(cwd, 'node_modules', '9router')
  mkdirSync(pkg, { recursive: true })
  writeFileSync(join(pkg, 'cli.js'), 'throw Error("never run this")')
  writeFileSync(join(pkg, 'package.json'), JSON.stringify({ name: '9router', version: '0.6.5' }))
  assert.deepEqual(await detectNineRouter(undefined, { cwd, path: '', port }), {
    installed: true,
    version: '0.6.5',
    service: 'online',
  })
})

test('detection recognizes an npm CLI on PATH without executing it or reading the dashboard', async (t) => {
  const cwd = directory(t)
  const path = join(cwd, 'bin')
  const pkg = join(path, 'node_modules', '9router')
  const { server, port } = await listen(t, (_req, res) => res.end('{"ok":true}'))
  server.close()
  await once(server, 'close')
  mkdirSync(pkg, { recursive: true })
  const marker = join(cwd, 'executed')
  const script = join(pkg, 'cli.js')
  writeFileSync(script, '#!/bin/sh\ntouch "' + marker + '"\n', { mode: 0o755 })
  if (process.platform === 'win32') writeFileSync(join(path, '9router.cmd'), 'echo ran > "' + marker + '"')
  else symlinkSync(script, join(path, '9router'))
  const name = join(pkg, 'package.json')
  writeFileSync(name, JSON.stringify({ name: 'unrelated', version: '1.0.0' }))
  const run = () => detectNineRouter(undefined, { cwd, path, port })
  assert.deepEqual(await run(), { service: 'offline', installed: false })
  writeFileSync(name, JSON.stringify({ name: '9router', version: 'not a version' }))
  assert.deepEqual(await run(), { service: 'offline', installed: true })
  writeFileSync(name, JSON.stringify({ name: '9router', version: '0.6.5' }))
  assert.deepEqual(await run(), { service: 'offline', installed: true, version: '0.6.5' })
  assert.equal(existsSync(marker), false)
})

test('unrelated health services and redirects are never identified as 9Router', async (t) => {
  let redirect = false
  const { port } = await listen(t, (req, res) => {
    if (req.url === '/api/health') res.end('{"ok":true}')
    else if (req.url !== '/manifest.webmanifest') assert.fail('unexpected follow-up request')
    else if (redirect) res.writeHead(302, { location: '/dashboard' }).end()
    else res.end('{"name":"Other Gateway","short_name":"Other"}')
  })
  const cwd = directory(t)
  const run = () => detectNineRouter(undefined, { cwd, path: '', port })
  assert.deepEqual(await run(), { service: 'unknown', installed: false })
  redirect = true
  assert.deepEqual(await run(), { service: 'unknown', installed: false })
})

test('discovery honors cancellation without waiting for a stalled local service', async (t) => {
  const controller = new AbortController()
  const { port } = await listen(t, () => controller.abort())
  const result = await detectNineRouter(controller.signal, { cwd: directory(t), path: '', port })
  assert.ok(controller.signal.aborted)
  assert.deepEqual(result, { installed: false, service: 'offline' })
})

test('9Router URL canonicalization allows loopback HTTP and custom HTTPS paths only', () => {
  assert.equal(normalizeRouterUrl(''), 'http://127.0.0.1:20128/v1')
  assert.equal(normalizeRouterUrl(' http://localhost:20128/v1/ '), 'http://localhost:20128/v1')
  assert.equal(normalizeRouterUrl('http://[::1]:3000'), 'http://[::1]:3000/v1')
  assert.equal(normalizeRouterUrl('https://EXT.test/route/v1/chat/completions'), 'https://ext.test/route/v1')
  assert.equal(normalizeRouterUrl('https://ext.test/route/v1/models'), 'https://ext.test/route/v1')
  for (const url of [
    'http://not-local.test',
    'http://localhost.test',
    'http://127.1:20128',
    'http://127.0.0.1@ext.test',
    'http://[::2]',
    'https://username:secret@ext.test',
    'http://localhost:0',
    'https://ext.test/?key=example',
    'https://ext.test/#token',
    'file:///v1',
    'http:///127.0.0.1',
    'https://ext.test\\path',
    'https://ext.test/\0',
  ])
    assert.throws(() => normalizeRouterUrl(url), { message: 'Use a local HTTP or HTTPS 9Router URL.' })
})

test('explicit model discovery keeps chat models, combos and safe capabilities, never credentials', async (t) => {
  const key = 'sample-gateway-secret'
  const requests: (string | undefined)[] = []
  const { url } = await listen(t, (req, res) => {
    assert.equal(req.url, '/gateway/v1/models')
    requests.push(req.headers.authorization)
    res.end(
      JSON.stringify({
        object: 'list',
        data: [
          { id: 'my-stack', owned_by: 'combo', context_length: 8192, max_completion_tokens: 512 },
          {
            id: 'lab/chat',
            owned_by: 'lab',
            capabilities: {
              vision: false,
              reasoning: true,
              tools: true,
              additional: key,
              contextWindow: 128000,
              maxOutput: 4096,
            },
            thinking_levels: ['low', 'medium', 'low', 'high', key],
            notes: key,
          },
          { id: 'lab/chat', owned_by: 'duplicates' },
          { id: 'ignored', kind: 'webSearch' },
          { id: 'other/vision', kind: 'imageToText', capabilities: { tools: 'false', contextWindow: -2 } },
          { id: 'invalid\nname' },
          null,
          { id: '' },
          { id: 'x'.repeat(151) },
          ...(req.headers.authorization ? [{ id: key }] : []),
        ],
      }),
    )
  })
  assert.deepEqual(await fetchRouterModels(url + '/gateway', key), [
    { id: 'my-stack', owner: 'combo', combo: true, context: 8192, output: 512 },
    {
      id: 'lab/chat',
      owner: 'lab',
      combo: false,
      tools: true,
      vision: false,
      reasoning: true,
      context: 128000,
      output: 4096,
      levels: ['low', 'medium', 'high'],
    },
    { id: 'other/vision', owner: 'other', combo: false },
  ])
  await fetchRouterModels(url + '/gateway/v1', undefined)
  assert.deepEqual(requests, ['Bearer ' + key, undefined])
})

test('model discovery rejects redirects, invalid data and excessive responses without echoing errors', async (t) => {
  const secret = 'sample-gateway-secret'
  const invalid = '9Router returned an invalid model list.'
  const { url } = await listen(t, (req, res) => {
    switch (req.url?.split('/')[1]) {
      case 'denied':
        return res.writeHead(401).end(secret)
      case 'limited':
        return res.writeHead(429).end(secret)
      case 'unavailable':
        return res.writeHead(503).end(secret)
      case 'redirect':
        return res.writeHead(307, { location: '/unintended' }).end()
      case 'broken':
        return res.end('{"data":' + secret)
      case 'header':
        return res.writeHead(200, { 'content-length': 5000000 }).end()
      case 'chunks':
        res.write('{"data":[],"text":"')
        return res.end('x'.repeat(4 * 1024 * 1024) + '"}')
      case 'empty':
        return res.end('{"data":[]}')
      case 'wrong':
        return res.end('{"data":"unavailable"}')
      case 'hang':
        return res.write('{"data":')
      default:
        assert.fail('unexpected request')
    }
  })
  const run = (route: string, signal?: AbortSignal) => fetchRouterModels(url + '/' + route, secret, signal)
  assert.deepEqual(await run('empty'), [])
  await assert.rejects(run('denied'), { message: '9Router requires a valid API key.' })
  await assert.rejects(run('limited'), { message: '9Router request limit reached. Try again later.' })
  for (const route of ['redirect', 'broken', 'wrong', 'header', 'chunks'])
    await assert.rejects(run(route), { message: invalid })
  for (const route of ['unavailable', 'hang'])
    await assert.rejects(run(route, AbortSignal.timeout(50)), {
      message: '9Router is unreachable. Check the URL and try again.',
    })
})
