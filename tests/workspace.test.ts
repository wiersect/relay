import { verify } from '../engine/verification.ts'
import { runSandbox } from '../engine/sandbox.ts'
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { strFromU8, unzipSync } from 'fflate'
import { materialize, validateFiles, zip } from '../engine/workspace.ts'

test('workspace accepts relative UTF-8 paths and rejects ambiguous or oversized snapshots', () => {
  validateFiles({ 'assets/日本語.txt': 'Hello', 'docs/index.html': '<p>Hi</p>', '.env.example': 'DEMO=1' })
  for (const path of [
    '',
    '.',
    '..',
    'nested/../escape',
    '/outside',
    'from//to',
    'C:/windows',
    'bad\\name',
    'trailing.',
    'NUL.md',
    '.git/config',
    '.env.local',
    'x/__proto__',
    'constructor',
    'a\0b',
    'a\nb',
    'hidden\u202efile',
    'x'.repeat(241),
  ])
    assert.throws(() => validateFiles({ [path]: 'hello' }), /path/i)
  assert.throws(() => validateFiles({ app: 'file', 'app/index.js': 'file' }), /conflict/i)
  assert.throws(() => validateFiles({ 'a.md': 'one', 'A.md': 'two' }), /conflict/i)
  assert.throws(() => validateFiles({ 'broken.js': '\ud800' }), /UTF-8/)
  assert.throws(() => validateFiles({ 'test.txt': '🔥'.repeat(131073) }), /512 KiB/)
  assert.throws(
    () => validateFiles(Object.fromEntries(Array.from({ length: 513 }, (_, i) => [i, 'x']))),
    /512 files/,
  )
})

test('ZIP round trip and replacement do not retain stale files or follow old symlinks', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'relay-test-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const work = join(root, 'agent')
  const outside = join(root, 'outside')
  mkdirSync(outside)
  writeFileSync(join(outside, 'index.js'), 'untouched')
  materialize(work, { 'old.txt': 'stale' })
  symlinkSync(outside, join(work, 'app'), 'junction')
  const files = { 'app/index.js': 'export const ok = true', 'docs/guide.md': 'مرحبا' }
  materialize(work, files)
  assert.equal(readFileSync(join(outside, 'index.js'), 'utf8'), 'untouched')
  assert.equal(readFileSync(join(work, 'app/index.js'), 'utf8'), files['app/index.js'])
  assert.equal(existsSync(join(work, 'old.txt')), false)
  assert.throws(() => materialize(work, { '../outside/index.js': 'bad' }))
  assert.throws(() => zip({ '../index.js': 'bad' }))
  const unzipped = unzipSync(zip(files))
  assert.deepEqual(
    Object.fromEntries(Object.entries(unzipped).map(([name, data]) => [name, strFromU8(data)])),
    files,
  )
})

test('verification transpiles web modules without executing code and checks text assets', () => {
  const files = {
    'index.html':
      '<main>Hello</main><style>h1 { color: red }</style><script>throw Error("never run")</script>',
    'app.tsx': 'export const Hello = (props: { title: string }) => <h1>{props.title}</h1>',
    'server.mjs': 'export const status = "ok";',
    'state.json': '{"count":1}',
    'app.css': '/* { */ p::before { content: "}"; color: rgb(2, 3, 4) }',
    'report.md': '# Tests\n\n```js\nfoo()\n```',
    'notes.txt': 'Passed',
    'icon.svg': '<svg width="10" height="10"/>',
  }
  assert.equal(verify(files, Object.keys(files)).length, Object.keys(files).length)
  for (const [name, text] of Object.entries({
    'app.ts': 'const x = ;',
    'bad.js': 'let x: string;',
    'component.jsx': 'const App = () => <p>',
    'error.htm': '<script>if (</script>',
    'unterminated.html': '<script>foo()',
    'bad.css': '.x {',
    'bad.json': '{',
    'notes.md': '```js\nhello',
    'empty.txt': '   ',
    'bad.svg': '<svg>',
    'file.md': '<<<<<<< HEAD\nText',
    'lib.py': 'print(1)',
  }))
    assert.throws(() => verify({ [name]: text }, [name]), { message: new RegExp(name) })
  assert.throws(() => verify({}, []), /changes/)
  assert.throws(() => verify({}, ['missing']), /Missing/)
  assert.throws(() => verify({ 'config.ini': 'setting=1' }, ['config.ini']), /approved/)
  assert.deepEqual(verify({ 'lib.py': 'print(1)' }, ['lib.py'], true), ['Approved command passed'])
  assert.throws(() => verify({ 'bad.json': '{' }, ['bad.json'], true), /bad.json/)
})

test('sandbox rejects invalid and canceled commands before spawn', async () => {
  const controller = new AbortController()
  assert.equal((await runSandbox({}, '', controller.signal)).ok, false)
  controller.abort()
  assert.match((await runSandbox({}, 'echo should-never-run', controller.signal)).output, /canceled/)
})

test('sandbox isolates environment, filesystem, network, outputs and cancellation', async (t) => {
  const signal = new AbortController().signal
  const probe = await runSandbox({}, 'echo ready', signal)
  if (!probe.ok) {
    assert.match(probe.output, /Sandbox unavailable/)
    t.skip('Bubblewrap or unprivileged user namespaces are unavailable')
    return
  }
  process.env.RELAY_TEST_SENTINEL = 'private-value'
  t.after(() => {
    delete process.env.RELAY_TEST_SENTINEL
  })
  const files = { 'nested/test.js': 'console.log("isolated")', marker: 'initial' }
  const result = await runSandbox(
    files,
    [
      'set -e',
      'test -z "$RELAY_TEST_SENTINEL"',
      'test ! -e /etc/passwd',
      'test ! -e /root',
      'test "$(wc -l < /proc/net/route)" -le 1',
      'echo changed > marker',
      'node nested/test.js',
    ].join('\n'),
    signal,
  )
  assert.deepEqual(result, { ok: true, output: 'isolated' })
  assert.equal((await runSandbox(files, 'cat marker', signal)).output, 'initial')
  assert.equal((await runSandbox({}, 'exit 1', signal)).ok, false)
  assert.match((await runSandbox({}, 'yes', signal)).output, /exceeded/)
  assert.match((await runSandbox({}, 'sleep 30 & wait', AbortSignal.timeout(100))).output, /canceled/)
})
