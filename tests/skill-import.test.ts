import assert from 'node:assert/strict'
import test from 'node:test'
import { strToU8, zipSync, type Zippable } from 'fflate'
import { parseSkill } from '../engine/skill-import.ts'

const markdown = [
  '---',
  'name: review-ui',
  'description: Review interface details.',
  '---',
  'Check focus order.',
].join('\n')
const main = strToU8(markdown)
const pack = (members: Zippable) => ({ zip: Buffer.from(zipSync(members)).toString('base64') })

test('skill metadata, multilingual instructions and optional fields stay separate', () => {
  const sample = [
    '\ufeff---',
    '# The skill name',
    'name: "review-ui"  # stable ID',
    'license: MIT',
    'metadata:',
    '  name: not-the-skill',
    '  author: Sample',
    'description: >-',
    '  Review the interface.',
    '  Check contrast and keyboard support.',
    'allowed-tools: shell run_tests',
    '---',
    'Check focus order. 👋',
    '---',
    'ทดสอบการแสดงผล',
    '',
  ].join('\r\n')
  assert.deepEqual(parseSkill({ markdown: sample }), {
    name: 'review-ui',
    description: 'Review the interface. Check contrast and keyboard support.',
    instructions: 'Check focus order. 👋\n---\nทดสอบการแสดงผล',
    files: {},
  })
  for (const [field, expected] of [
    ['|-\n  Guide #1\n  A: B', 'Guide #1\nA: B'],
    ["'L''outil de test' #comment", "L'outil de test"],
    ['"Use #1: copy" #comment', 'Use #1: copy'],
    ['Use this\n  for a11y tests.', 'Use this for a11y tests.'],
    ['测试多语言', '测试多语言'],
  ]) {
    const parsed = parseSkill({ markdown: markdown.replace('Review interface details.', field) })
    assert.equal(parsed.description, expected)
  }
})

test('malformed and unbounded skill instructions are rejected without echoing source', () => {
  for (const value of [
    'No metadata.',
    markdown.replace('name:', 'missing:'),
    markdown.replace('---\nCheck', 'Check'),
    markdown.replace('review-ui', 'review-ui\nname: second'),
    markdown.replace('Check focus order.', ''),
    markdown.replace('Review interface details.', '"unterminated'),
    markdown + '\0',
    markdown + '\ud800',
    markdown.replace('Review interface details.', '*alias'),
    markdown.replace('Review interface details.', '!tag example'),
  ])
    assert.throws(() => parseSkill({ markdown: value }), /SKILL\.md/)
  for (const name of ['NOT-LOWER', 'no spaces', '-lead', 'end-', 'a--b', 'a/b', 'a'.repeat(65)]) {
    assert.throws(() => parseSkill({ markdown: markdown.replace('review-ui', name) }), /lowercase/)
  }
  assert.throws(
    () => parseSkill({ markdown: markdown.replace('Review interface details.', 'x'.repeat(1025)) }),
    /1,024/,
  )
  assert.throws(() => parseSkill({ markdown: markdown + '🔥'.repeat(16384) }), /too large/)
  assert.throws(() => parseSkill({ markdown, zip: 'abc' }))
  assert.throws(() => parseSkill({}))
})

test('root and single-folder ZIP skills import text references, excluding scripts and binaries', () => {
  assert.deepEqual(parseSkill(pack({ 'SKILL.md': main })), parseSkill({ markdown }))
  const other = strToU8('unrelated')
  const skill = parseSkill(
    pack({
      'review-ui/': new Uint8Array(),
      'review-ui/SKILL.md': main,
      'review-ui/references/guide.md': [strToU8('Details 👋'), { level: 0 }],
      'review-ui/assets/table.csv': strToU8('x,y'),
      'review-ui/scripts/check.sh': other,
      'review-ui/scripts/test.txt': other,
      'review-ui/.draft.txt': other,
      'review-ui/assets/icon.png': new Uint8Array([0, 1, 255]),
      'review-ui/demo.zip': zipSync({ 'ignored.md': other }),
      '__MACOSX/._demo': other,
    }),
  )
  assert.deepEqual(skill.files, { 'references/guide.md': 'Details 👋', 'assets/table.csv': 'x,y' })
  assert.equal(skill.instructions, 'Check focus order.')
})

test('ZIP parsing rejects unsafe paths, ambiguous roots, links, malformed binary text and credentials', () => {
  for (const path of [
    '/tmp/a',
    'a/../b',
    'a//b.md',
    'C:/secret',
    'a\\b.md',
    'tools/constructor/info.md',
    '\u202e.txt',
    'kit/SKILL.md',
    'skill.MD',
    'references/credentials.json',
    '.env.local',
    'data/tokens.txt',
    'backup/id_ed25519',
    'keys/server.pem',
    'refs/service_account.json',
  ])
    assert.throws(
      () => parseSkill(pack({ 'SKILL.md': main, [path]: strToU8('private') })),
      /safe ZIP/,
      path,
    )
  for (const members of [
    { 'root/demo/SKILL.md': main },
    { 'demo/SKILL.md': main, 'outside.txt': main },
    { 'SKILL.md': main, 'note.txt': [main, { attrs: 0o120777 << 16 }] },
    { 'SKILL.md': main, 'guide.md': new Uint8Array([0xff]) },
    { 'SKILL.md': main, 'data.txt': strToU8('embedded\0byte') },
    { 'SKILL.md': main, 'data.txt': main, 'data.txt/a.txt': main },
    { 'SKILL.md': main, 'a.txt': main, 'A.TXT': main },
    { 'nothing.txt': main },
  ] as Zippable[])
    assert.throws(() => parseSkill(pack(members)), /safe ZIP/)
  for (const zip of ['%%%', 'AAAA', '']) assert.throws(() => parseSkill({ zip }), /safe ZIP/)
})

test('ZIP count, byte and expansion limits apply before importing members', () => {
  const examples = [
    pack({ 'SKILL.md': main, 'run.txt': strToU8('a'.repeat(100000)) }),
    pack({ 'SKILL.md': main, 'note.txt': [new Uint8Array(256 * 1024), { level: 0 }] }),
    pack({
      'SKILL.md': main,
      ...Object.fromEntries(Array.from({ length: 128 }, (_, i) => [i + '.txt', main])),
    }),
    { zip: 'A'.repeat(1410000) },
  ]
  for (const val of examples) assert.throws(() => parseSkill(val), /too large/)
})
