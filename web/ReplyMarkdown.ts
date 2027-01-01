import { createElement as h, Fragment, memo, type ReactNode } from 'react'
import { marked, type MarkedToken, type Token, type Tokens } from 'marked'

// Some clients escape a whole formatted reply for transport. Only undo that
// pattern, leaving isolated literal escapes, paths and code samples alone.
function markdownSource(text: string) {
  if (!/^ {0,3}\\\*\\\*.+\\\*\\\*\\?\r?$/m.test(text) || !/^ {0,3}\\- /m.test(text)) return text
  if (/^[ \t]*(?:```|~~~)/m.test(text)) return text
  return text
    .replace(/\\\r?\n/g, '\n')
    .replace(/^( {0,3})\\- /gm, '$1- ')
    .replace(/\\([*`])/g, '$1')
}

function webLink(value: string) {
  if (!/^https?:\/\//i.test(value) || /[\s\\]/.test(value)) return
  try {
    const url = new URL(value)
    if (!url.username && !url.password) return url.href
  } catch {
    // Keep the readable label even for incomplete links.
  }
}

// Use only the lexer. Untrusted HTML stays text and images never trigger requests.
function render(tokens: Token[], depth = 0): ReactNode {
  if (depth > 32) return tokens.map((t) => t.raw).join('')
  const children = (nested: Token[]) => render(nested, depth + 1)
  return tokens.map((token, key) => {
    const t = token as MarkedToken
    switch (t.type) {
      case 'space':
      case 'def':
        return null
      case 'text':
        return t.tokens ? h(Fragment, { key }, children(t.tokens)) : t.text
      case 'escape':
      case 'image':
        return t.text
      case 'br':
      case 'hr':
        return h(t.type, { key })
      case 'heading':
        return h('h' + Math.min(6, t.depth + 1), { key }, children(t.tokens))
      case 'paragraph': {
        const label = t.tokens.length === 1 && t.tokens[0].type === 'strong'
        return h('p', { key, className: label ? 'reply-label' : undefined }, children(t.tokens))
      }
      case 'strong':
      case 'em':
      case 'del':
      case 'blockquote':
        return h(t.type, { key }, children(t.tokens))
      case 'codespan':
        return h('code', { key }, t.text)
      case 'code':
        return h('pre', { key, dir: 'ltr' }, h('code', null, t.text))
      case 'list':
        return t.ordered
          ? h('ol', { key, start: Number(t.start) }, children(t.items))
          : h('ul', { key }, children(t.items))
      case 'list_item':
        return h('li', { key }, children(t.tokens))
      case 'checkbox':
        return t.checked ? '☑ ' : '☐ '
      case 'link': {
        const href = webLink(t.href)
        return href
          ? h('a', { key, href, target: '_blank', rel: 'noopener noreferrer nofollow' }, children(t.tokens))
          : h(Fragment, { key }, children(t.tokens))
      }
      case 'table': {
        const row = (cells: Tokens.TableCell[], index: number) =>
          h(
            'tr',
            { key: index },
            cells.map((cell, i) =>
              h(
                cell.header ? 'th' : 'td',
                { key: i, style: { textAlign: cell.align ?? 'start' } },
                children(cell.tokens),
              ),
            ),
          )
        return h(
          'div',
          { key, className: 'reply-table' },
          h('table', null, h('thead', null, row(t.header, 0)), h('tbody', null, t.rows.map(row))),
        )
      }
      default:
        return t.raw
    }
  })
}

export const ReplyMarkdown = memo(function ReplyMarkdown({ text }: { text: string }) {
  try {
    const tokens = marked.lexer(markdownSource(text), { gfm: true, breaks: true })
    return h('div', { className: 'reply-markdown', dir: 'auto' }, render(tokens))
  } catch {
    return h('p', { className: 'whitespace-pre-wrap break-words leading-6', dir: 'auto' }, text)
  }
})
