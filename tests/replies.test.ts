import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ReplyMarkdown } from '../web/ReplyMarkdown.ts'

const reply = (text: string) => renderToStaticMarkup(createElement(ReplyMarkdown, { text }))
const progress = [
  'Sejauh ini baru kerangka UI yang selesai.',
  '',
  '**Sudah selesai (terverifikasi):**',
  '- **T1 — `index.html` + `styles.css` (B/Astra 6.3):** ID `#cart-count` terpasang.',
  '',
  '**Sedang berjalan:**',
  '- **T2 — `app.js` (C/Qwen4):** status *Running*.',
  '',
  '**Masih tertunda:**',
  '- **T3 — QA + `README.md`:** *Blocked*, menunggu T2 selesai.',
].join('\n')

test('Coordinator progress renders section labels, tasks, filenames and statuses', () => {
  const html = reply(progress)
  assert.equal(html.match(/<p class="reply-label"><strong>/g)?.length, 3)
  assert.equal(html.match(/<ul><li>/g)?.length, 3)
  assert.ok(
    html.includes('<strong>T1 — <code>index.html</code> + <code>styles.css</code> (B/Astra 6.3):</strong>'),
  )
  assert.ok(html.includes('<code>#cart-count</code>'))
  assert.ok(html.includes('<em>Running</em>'))
  assert.ok(html.includes('<em>Blocked</em>'))
  assert.doesNotMatch(html, /[*`]/)
})

test('transport-escaped progress looks the same and intentional escapes stay literal', () => {
  const escaped = progress.replace(/([*`])/g, '\\$1').replace(/^- /gm, '\\- ')
  assert.equal(reply(escaped), reply(progress))
  assert.equal(reply(escaped.replaceAll('\n', '\\\r\n')), reply(progress))
  assert.ok(reply('C:\\Projects\\relay \\*literal\\*').includes('C:\\Projects\\relay *literal*'))
  assert.ok(
    reply('```md\n' + escaped + '\n```').includes('<pre dir="ltr"><code>' + escaped + '</code></pre>'),
  )
})

test('headings, nested lists, tables and hard line breaks keep their structure', () => {
  const html = reply(
    [
      '## Catatan',
      'Satu',
      'Dua',
      '',
      '3. QA',
      '   - [x] Done',
      '',
      '| File | Status |',
      '| --- | --- |',
      '| `app.js` | **Ready** |',
      '',
      '> Cek lagi',
    ].join('\n'),
  )
  assert.ok(html.includes('<h3>Catatan</h3>'))
  assert.ok(html.includes('Satu<br/>Dua'))
  assert.ok(html.includes('<ol start="3"><li>QA<ul><li>☑ Done</li></ul></li></ol>'))
  assert.ok(html.includes('<table><thead>'))
  assert.ok(html.includes('<code>app.js</code>'))
  assert.ok(html.includes('<strong>Ready</strong>'))
  assert.ok(html.includes('<blockquote><p>Cek lagi</p></blockquote>'))
})

test('model HTML stays inert and only absolute web links create anchors', () => {
  const html = reply(
    [
      '<script>alert(1)</script>',
      '',
      'Teks <img src="https://example.org/tracker">.',
      '![pixel](https://example.org/pixel)',
      '[run](javascript:alert(1)) [data](data:text/html,test)',
      '[file](file:///etc/hosts) [other](//example.org) [bad](https://user:password@example.org/)',
      '[docs](https://example.org/reference)',
      '',
      '```html',
      '<i>**code**</i>',
      '```',
    ].join('\n'),
  )
  assert.doesNotMatch(html, /<(?:script|img|i|strong)\b|javascript:|data:text|file:\/\/|password/)
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/)
  assert.ok(html.includes('&lt;i&gt;**code**&lt;/i&gt;'))
  assert.equal(html.match(/<a /g)?.length, 1)
  assert.match(
    html,
    /href="https:\/\/example.org\/reference" target="_blank" rel="noopener noreferrer nofollow">docs/,
  )
})
