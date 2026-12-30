import assert from 'node:assert/strict'
import { once } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer, type RequestListener } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { setting, setSetting } from '../engine/database.ts'
import { commitRouterChange, routerCatalog, routerRoute } from '../engine/router-connection.ts'
import { Store } from '../engine/storage.ts'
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

test('model references distinguish a shared model from each route and the 9Router defaults', async (t) => {
  const defaults = { context_length: 200000, max_completion_tokens: 64000 }
  const data = [
    { id: 'cx/gpt-6.3-astra', context_length: 272000, max_completion_tokens: 128000 },
    { id: 'openrouter/openai/gpt-6.3-astra', context_length: 1050000, max_completion_tokens: 128000 },
    { id: 'other/gpt-6.3-astra', ...defaults },
    { id: 'cx/gpt-6-astra[1m](high)', context_length: 872000, max_completion_tokens: 128000 },
    { id: 'openrouter/anthropic/claude-opus-5.6', ...defaults },
    { id: 'anthropic/claude-sonnet-4-5', ...defaults },
    { id: 'custom/unknown', ...defaults },
    { id: 'openai/gpt-5.4-mini' },
    { id: 'gemini/gemini-2.5-pro' },
    { id: 'nvidia/nemotron-3.5-lightning-30b-a3b' },
    { id: 'nvidia/nvidia/nemotron-3.5-lightning-30b-a3b' },
    { id: 'openrouter/unrelated/gpt-6.3-astra' },
    { id: 'lab/gpt-6.3-astra-custom' },
    { id: 'lab/astra' },
    { id: 'lab/foo[1m]' },
  ]
  const requests: string[] = []
  const { url } = await listen(t, (req, res) => {
    requests.push(req.url!)
    res.end(JSON.stringify({ data }))
  })
  const rows = await fetchRouterModels(url, undefined)
  assert.deepEqual(requests, ['/v1/models'])
  assert.deepEqual(rows.map((m) => m.id), data.map((m) => m.id))
  const astra = { id: 'openai/gpt-6.3-astra', context: 1050000, output: 128000 }
  assert.equal(rows[0].context, 272000)
  assert.deepEqual(rows[0].reference, astra)
  assert.equal(rows[1].context, 1050000)
  assert.equal(rows[1].reference, undefined)
  assert.equal(rows[2].possibleDefaults, true)
  assert.equal(rows[2].context, 200000)
  assert.equal(rows[2].output, 64000)
  assert.deepEqual(rows[2].reference, astra)
  assert.equal(rows[3].context, 872000)
  assert.equal(rows[3].reference?.context, 1050000)
  assert.equal(rows[4].reference?.context, 1000000)
  assert.equal(rows[5].possibleDefaults, undefined)
  assert.equal(rows[5].reference, undefined)
  assert.equal(rows[6].possibleDefaults, true)
  assert.equal(rows[6].reference, undefined)
  assert.equal(rows[7].reference?.context, 400000)
  assert.equal(rows[8].reference?.context, 1048576)
  assert.equal(rows[8].context, undefined)
  assert.equal(rows[8].output, undefined)
  assert.equal(rows[9].reference?.id, 'nvidia/nemotron-3.5-lightning')
  assert.deepEqual(rows[9].reference, rows[10].reference)
  for (const row of rows.slice(11)) assert.equal(row.reference, undefined)
})

test('model metadata accepts explicit token counts and preserves combo minima', async (t) => {
  const key = '987654321'
  const data = [
    {
      id: 'gpt-6.3-astra',
      owned_by: 'combo',
      context_length: 200000,
      max_completion_tokens: 2048,
      capabilities: { contextWindow: 1050000, maxOutput: 128000 },
    },
    { id: 'lab/one', contextWindow: 1048576, maxOutputTokens: '128000' },
    { id: 'lab/two', context_length: 0, limit: { context: 32768, output: 4096 } },
    { id: 'lab/three', top_provider: { context_length: '12345', max_completion_tokens: 1024 } },
    { id: 'lab/four', capabilities: { context_window: '500000', max_output_tokens: 512 } },
    { id: 'lab/five', context_length: '1M', max_completion_tokens: '1e5', max_input_tokens: 120000 },
    { id: 'lab/six', context_length: 1e24, max_completion_tokens: -1, limit: { context: true, output: 2.3 } },
    { id: 'lab/seven', context_length: key, capabilities: { maxOutputTokens: key } },
  ]
  const { url } = await listen(t, (_req, res) => res.end(JSON.stringify({ data })))
  const [combo, ...rows] = await fetchRouterModels(url, key)
  assert.deepEqual(combo, { id: 'gpt-6.3-astra', owner: 'combo', combo: true, context: 200000, output: 2048 })
  assert.deepEqual(rows.map(({ context, output }) => [context, output]), [
    [1048576, 128000],
    [32768, 4096],
    [12345, 1024],
    [500000, 512],
    [undefined, undefined],
    [undefined, undefined],
    [undefined, undefined],
  ])
})

test('legacy cache gains offline model references without changing stored or enforced limits', (t) => {
  const store = new Store(directory(t), {}, ['mock'])
  try {
    const profile = { choice: 'on' as const, baseUrl: 'https://example.test/v1', revision: 'a', hasKey: false }
    const routes = [
      { id: 'cx/gpt-6.3-astra', owner: 'cx', combo: false, context: 272000 },
      { id: 'cc/claude-opus-5-6', owner: 'cc', combo: false, context: 200000, output: 8192 },
    ]
    setSetting(store.db, '9router', JSON.stringify(profile))
    setSetting(store.db, '9router.models', JSON.stringify(routes))
    const { models } = routerCatalog(store)
    assert.equal(models[0].reference?.output, 128000)
    assert.equal(models[1].reference?.output, 128000)
    assert.equal(routerRoute(store, routes[0].id)?.output, undefined)
    assert.equal(routerRoute(store, routes[1].id)?.output, 8192)
    commitRouterChange(store, { models, profile: { ...profile, revision: 'b' }, previous: 'a', refresh: true })
    assert.deepEqual(JSON.parse(setting(store.db, '9router.models')), routes)
    assert.deepEqual(routerCatalog(store).models, models)
  } finally {
    store.db.close()
  }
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
