import { posix } from 'node:path'
import { htmlTags } from '../engine/html.ts'
import type { Files } from '../engine/workspace.ts'

const assetTypes: Record<string, string> = {
  js: 'text/javascript',
  mjs: 'text/javascript',
  css: 'text/css',
  svg: 'image/svg+xml',
}

// Substitute direct project links without exposing a route for unrestricted generated files.
export function preview(files: Files) {
  const pages = Object.keys(files).filter((name) => /\.html?$/i.test(name) && files[name])
  const entry =
    ['index.html', 'index.htm', 'public/index.html', 'public/index.htm']
      .map((path) => pages.find((name) => name.toLowerCase() === path))
      .find(Boolean) ?? pages[0]
  if (!entry)
    return '<p style="font:16px system-ui;padding:24px">Build an HTML entry point to start a preview.</p>'
  const html = files[entry]
  let result = '',
    cursor = 0
  for (const tag of htmlTags(html)) {
    for (const { name, value, start, end } of tag.attributes) {
      if (!['src', 'href'].includes(name) || !value || /^(?:[a-z]+:|\/\/|#)/i.test(value)) continue
      const path = value.split(/[?#]/, 1)[0]
      if (!path) continue
      let file: string
      try {
        file = posix.resolve('/', posix.dirname(entry), decodeURIComponent(path)).slice(1)
      } catch {
        continue
      }
      if (!Object.hasOwn(files, file)) continue
      const type = assetTypes[posix.extname(file).slice(1).toLowerCase()]
      if (!type) continue
      const fragment = value.indexOf('#')
      const suffix = fragment < 0 ? '' : value.slice(fragment).replaceAll('"', '%22')
      result +=
        html.slice(cursor, start) +
        '"data:' +
        type +
        ';base64,' +
        Buffer.from(files[file]).toString('base64') +
        suffix +
        '"'
      cursor = end
    }
  }
  return result + html.slice(cursor)
}
