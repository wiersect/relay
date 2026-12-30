import assert from 'node:assert/strict'
import test from 'node:test'
import { strToU8, zipSync } from 'fflate'
import { documentText } from '../engine/documents.ts'

test('UTF-8 file context preserves multilingual code and data, truncates without splitting text', () => {
  for (const name of ['README.md', 'data.csv', 'notes.json', 'foo.ts', 'Dockerfile', 'Résumé']) {
    const content = 'print("你好 สวัสดี 👋")'
    assert.equal(documentText(name, Buffer.from(content), 80), content)
  }
  assert.equal(documentText('go.txt', Buffer.from('\ufeffabc👋xyz'), 5), 'abc…')
  assert.equal(documentText('go.txt', Buffer.from('abc'), 0), undefined)
  assert.equal(documentText('go.txt', Buffer.from('  '), 100), undefined)
  assert.equal(documentText('go.txt', Buffer.from([0xff, 0xff]), 100), undefined)
  assert.equal(documentText('go.txt', Buffer.from('ok\0no'), 100), undefined)
})

test('ZIP previews are bounded, exclude private paths and do not recurse', () => {
  const hidden = strToU8('hidden')
  const privateFiles = [
    '.env',
    'src/.env.local',
    'backup/credentials.json',
    'id_rsa',
    'keys/client.pem',
    '../bare',
    'root\\sneaky',
    '/absolute',
  ]
  for (const name of privateFiles) assert.equal(documentText(name, Buffer.from(hidden), 80), undefined)
  const zip = Buffer.from(
    zipSync({
      ...Object.fromEntries(privateFiles.map((path) => [path, hidden])),
      inside: zipSync({ 'data.md': hidden }),
      'node_modules/lib.js': hidden,
      hook: [hidden, { attrs: 0o120777 << 16 }],
      'src/main.ts': strToU8('const foo = 1'),
      'guide.md': strToU8('Read this.'),
    }),
  )
  const value = documentText('example.zip', zip, 500)
  assert.ok(value)
  assert.match(value, /src\/main\.ts[^]*const foo = 1/)
  assert.match(value, /guide\.md[^]*Read this\./)
  assert.doesNotMatch(value, /hidden|inside|credentials/)
  assert.ok(documentText('example.zip', zip, 28)!.length <= 28)
})

test('archive preview handles malformed input, stored entries and expansion limits', () => {
  assert.equal(documentText('broken.zip', Buffer.from('junk'), 300), undefined)
  const zip = Buffer.from(
    zipSync({
      'oversized.txt': strToU8('x'.repeat(350000)),
      'kept.csv': [strToU8('a,b,c'), { level: 0 }],
    }),
  )
  const value = documentText('sample.zip', zip, 80)
  assert.ok(value)
  assert.match(value, /a,b,c/)
  assert.doesNotMatch(value, /oversized/)
  const many = zipSync(
    Object.fromEntries(Array.from({ length: 513 }, (_, i) => [i + '.txt', strToU8('x')])),
  )
  assert.equal(documentText('many.zip', Buffer.from(many), 100), undefined)
})

test('DOCX previews contain only the main document text', () => {
  const doc = Buffer.from(
    zipSync({
      'word/document.xml': strToU8(
        '<w:document><w:p><w:t>Plans &amp; </w:t><w:t xml:space="preserve">goals</w:t></w:p><w:p><w:t>Budget</w:t></w:p></w:document>',
      ),
      'word/comments.xml': strToU8('<w:t>internal</w:t>'),
    }),
  )
  assert.equal(documentText('brief.docx', doc, 500), 'Plans & goals\nBudget')
  assert.equal(documentText('brief.docx', doc, 6), 'Plans…')
})
