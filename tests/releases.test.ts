import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { strToU8, zipSync, type Zippable } from 'fflate'
import { checkRelease, normalizeRepository, stageRelease, type Release } from '../server/releases.ts'

const repository = 'relay-tools/studio'
const version = '1.10.0'
const tag = 'v' + version
const url = 'https://github.com/' + repository + '/releases/tag/' + tag
const assetUrl = 'https://github.com/' + repository + '/releases/download/' + tag + '/relay.zip'
const manifest = { name: 'relay-agent-studio', version }
const files: Zippable = {
  'package.json': strToU8(JSON.stringify(manifest)),
  'package-lock.json': strToU8(
    JSON.stringify({ ...manifest, lockfileVersion: 3, packages: { '': manifest } }),
  ),
  'server/main.ts': strToU8('export const port = 4317'),
  'web/index.html': strToU8('<title>Relay</title>'),
  'tsconfig.json': strToU8('{}'),
  'vite.config.ts': strToU8('export default {}'),
  '.gitignore': strToU8('.relay/'),
}

const digest = (zip: Uint8Array) => 'sha256:' + createHash('sha256').update(zip).digest('hex')
const release = (zip: Uint8Array): Release => ({
  version,
  url,
  newer: true,
  canInstall: true,
  digest: digest(zip),
})
const failure = { message: 'Could not verify or stage this release.' }

function staging(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'relay-release-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  return join(root, 'next')
}

function requests(t: TestContext, respond: (url: string) => Response) {
  const trace: { url: string; options: RequestInit }[] = []
  t.mock.method(globalThis, 'fetch', async (url: unknown, options: RequestInit) => {
    trace.push({ url: String(url), options })
    return respond(String(url))
  })
  return trace
}

test('GitHub repository names are normalized without accepting other hosts, paths or credentials', () => {
  for (const value of [repository, 'Relay-Tools/STUDIO.git', ' https://github.com/Relay-Tools/Studio/ ']) {
    assert.equal(normalizeRepository(value), repository)
  }
  for (const value of [
    'a',
    '',
    'user/..',
    'user/repo.git.git',
    '@user/repo',
    'a--b/project',
    'a/b/c',
    'https://github.com.evil.invalid/a/b',
    'https://secret@github.com/a/b',
    'http://github.com/a/b',
    'https://github.com/a/b?key=x',
    'user/a%2Fb',
    'user/project#readme',
    'C:\\file\\path',
  ]) {
    assert.throws(() => normalizeRepository(value), /owner\/repo/)
  }
})

test('GitHub check uses the fixed API, compares numeric versions and ignores metadata links', async (t) => {
  const zip = zipSync(files)
  const uploaded = {
    name: 'relay.zip',
    state: 'uploaded',
    size: zip.length,
    digest: digest(zip),
    browser_download_url: 'https://example.invalid/zip',
  }
  const latest = {
    draft: false,
    prerelease: false,
    tag_name: tag,
    html_url: 'https://example.invalid',
    assets: [uploaded],
  }
  let response: unknown = latest
  const trace = requests(t, () => Response.json(response))
  assert.deepEqual(await checkRelease(repository, '1.9.8'), release(zip))
  assert.equal(trace[0].url, 'https://api.github.com/repos/' + repository + '/releases/latest')
  assert.equal(trace[0].options.redirect, 'error')
  assert.equal(trace[0].options.credentials, 'omit')
  assert.ok(trace[0].options.signal)
  assert.equal(new Headers(trace[0].options.headers).has('authorization'), false)
  for (const current of ['1.10.0', 'v1.10.1', '2.0.0']) {
    assert.deepEqual(await checkRelease(repository, current), {
      version,
      url,
      newer: false,
      canInstall: false,
    })
  }
  for (const assets of [
    [],
    [uploaded, uploaded],
    [{ ...uploaded, digest: null }],
    [{ ...uploaded, size: 1e9 }],
    [{ ...uploaded, state: 'new' }],
  ]) {
    response = { ...latest, assets, tag_name: version }
    assert.deepEqual(await checkRelease(repository, '1.0.0'), {
      version,
      url: url.replace(tag, version),
      newer: true,
      canInstall: false,
    })
  }
})

test('draft, prerelease, malformed and oversized GitHub responses fail without exposing upstream content', async (t) => {
  let response: Response
  requests(t, () => response)
  const latest = { draft: false, prerelease: false, tag_name: tag }
  for (response of [
    Response.json({ ...latest, draft: true }),
    Response.json({ ...latest, prerelease: true }),
    Response.json({ ...latest, tag_name: 'v1.2.3-pre' }),
    Response.json({ ...latest, tag_name: 'v1.2.3/../other' }),
    Response.json({ ...latest, tag_name: '1.02.3' }),
    new Response('sensitive error detail', { status: 403 }),
    new Response('not JSON'),
    new Response(' '.repeat(2 * 1024 * 1024) + JSON.stringify(latest)),
  ])
    await assert.rejects(checkRelease(repository, '1.0.0'), { message: 'Could not check GitHub releases.' })
})

test('staging follows signed GitHub asset redirects, verifies SHA-256 and unpacks wrapped and flat layouts', async (t) => {
  let zip = zipSync({ relay: files })
  const cdn =
    'https://release-assets.githubusercontent.com/github-production-release-asset/asset?sig=private'
  const trace = requests(t, (address) =>
    address === assetUrl ? Response.redirect(cdn) : new Response(Buffer.from(zip)),
  )
  for (const layout of ['wrapped', 'flat']) {
    const target = staging(t)
    if (layout === 'flat') zip = zipSync(files)
    await stageRelease(repository, release(zip), target)
    assert.deepEqual(JSON.parse(readFileSync(join(target, 'package.json'), 'utf8')), manifest)
    assert.equal(readFileSync(join(target, 'server', 'main.ts'), 'utf8'), 'export const port = 4317')
  }
  assert.deepEqual(
    trace.map((r) => r.url),
    [assetUrl, cdn, assetUrl, cdn],
  )
  assert.ok(trace.every((r) => r.options.redirect === 'manual' && r.options.credentials === 'omit'))
})

test('a changed repository, unsafe redirect, oversized asset or wrong digest leaves no staged release', async (t) => {
  const target = staging(t)
  const zip = zipSync(files)
  let response: Response
  const trace = requests(t, () => response)
  await assert.rejects(stageRelease('other/project', release(zip), target), failure)
  await assert.rejects(stageRelease(repository, { ...release(zip), newer: false }, target), failure)
  assert.equal(trace.length, 0)
  for (response of [
    Response.redirect('https://example.invalid/download?sig=private'),
    Response.redirect('https://github.com/a/different/repo'),
    Response.redirect('https://github.com@release-assets.githubusercontent.com/download?sig=private'),
    Response.redirect('http://release-assets.githubusercontent.com/download'),
    new Response('tampered asset'),
    new Response(Buffer.from(zip), { headers: { 'content-length': '50000000' } }),
  ])
    await assert.rejects(stageRelease(repository, release(zip), target), failure)
  assert.ok(trace.every((r) => r.url === assetUrl))
  assert.equal(existsSync(target), false)
})

test('invalid or unsafe source archives are rejected before writing and existing installations are preserved', async (t) => {
  const target = staging(t)
  let zip: Uint8Array
  requests(t, () => new Response(Buffer.from(zip)))
  const text = strToU8('content')
  const unsafe: Zippable[] = [
    ...[
      '../other',
      '/server/path',
      'a\\file',
      'node_modules/fake',
      'dist/chunk',
      'key',
      'relay.config.json',
      '.relay/relay.sqlite',
      '.git/config',
      '.env.local',
      '.npmrc',
      'sub/secret.sqlite-wal',
      'web/Index.html',
      'server/main.ts/nested',
    ].map((path) => ({ [path]: text })),
    { symlink: [text, { os: 3, attrs: 0xa1ff0000 }] },
    { large: new Uint8Array(500000) },
    { 'package.json': strToU8(JSON.stringify({ ...manifest, version: '2.0.0' })) },
    { 'package-lock.json': text },
    { 'web/index.html': new Uint8Array() },
  ]
  for (const extra of unsafe) {
    zip = zipSync({ ...files, ...extra })
    await assert.rejects(stageRelease(repository, release(zip), target), failure)
    assert.equal(existsSync(target), false)
  }
  mkdirSync(target)
  writeFileSync(join(target, 'package.json'), 'original')
  zip = zipSync(files)
  await assert.rejects(stageRelease(repository, release(zip), target), failure)
  assert.equal(readFileSync(join(target, 'package.json'), 'utf8'), 'original')
})
