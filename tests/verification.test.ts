import { test } from 'node:test'
import assert from 'node:assert/strict'
import { verify } from '../engine/verification.ts'
import { preview } from '../server/preview.ts'

test('verification covers every changed file in mixed submissions', () => {
  const files = { 'features.zig': 'not a Zig program', 'README.md': '# Project' }
  assert.throws(() => verify(files, Object.keys(files)), /features.zig: Requires an approved build or test/)
  assert.ok(verify(files, Object.keys(files), true).includes('Approved command passed'))
})

test('JavaScript grammar checks reject duplicate declarations and invalid classic scripts without executing them', () => {
  for (const [path, source] of Object.entries({
    'classic.html': '<script>export const name = "app";</script>',
    'inline.html': '<script>const id = 1; const id = 2;</script>',
    'return.htm': '<script>return 42;</script>',
    'main.mjs': 'export const count = 2; export const count = 3;',
    'legacy.cjs': 'export const moduleName = "bad";',
    'main.js': 'const handler = 1; const handler = 2;',
    'main.ts': 'const n: number = 1; const n: number = 2;',
    'widget.tsx': 'const Widget=()=> <p/>; const Widget=()=> <h1/>;',
  }))
    assert.throws(() => verify({ [path]: source }, [path]), { message: new RegExp(path) })
  const files = {
    'module.html': '<script type=module>export const n = await Promise.resolve(1)</script>',
    'index.js': 'export const name = "valid"; throw Error("never execute at verification")',
    'script.js': 'var arguments = 2;',
    'legacy.cjs': 'module.exports = 1;',
    'App.tsx': 'export const App = () => <div />',
  }
  assert.equal(verify(files, Object.keys(files)).length, Object.keys(files).length)
})

test('HTML verification ignores commented tags, quoted delimiters and raw text examples', () => {
  const page =
    '<!-- demo <script> --> <main title="x > y">Hello</main><textarea><script>let broken = </textarea><script data-label="x > y">const ok = 1;</script>'
  assert.equal(verify({ 'index.html': page }, ['index.html']).length, 1)
  assert.throws(
    () => verify({ 'bad.html': '<script data-type="text/example">const x = ;</script>' }, ['bad.html']),
    /bad.html/,
  )
})

test('preview handles normal asset URLs without editing comments, script text, or unrelated attributes', () => {
  const script = 'const sample = \'src="app.js"\';'
  const page =
    '<!-- src="app.js" --><link href = "base%20style.css?v=3" rel="stylesheet"><img data-src="app.js" src=icon.svg#star><script>' +
    script +
    '</script><script src="./app.js?v=77"></script>'
  const out = preview({
    'public/index.HTM': page,
    'public/base style.css': 'body{color:blue}',
    'public/app.js': 'alert("preview")',
    'public/icon.svg': '<svg/>',
  })
  assert.ok(out.includes(script))
  assert.ok(out.includes('<!-- src="app.js" -->'))
  assert.ok(out.includes('data-src="app.js"'))
  assert.ok(out.includes('data:text/css;base64,'))
  assert.ok(out.includes('data:image/svg+xml;base64,'))
  assert.ok(out.includes('#star'))
  assert.equal(out.match(/data:text\/javascript;base64,/g)?.length, 1)
})
