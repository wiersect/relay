// Scan opening tags and their attribute values, preserving byte-for-byte source
// outside targeted attributes. Raw-text contents are never scanned as markup.
type Attribute = { name: string; value: string; start: number; end: number }
type Tag = { name: string; attributes: Attribute[]; content?: string; closed: boolean }

export function* htmlTags(source: string): Generator<Tag> {
  const token = /<!--|<([a-z][^\s/>]*)/gi
  const attr = /([^\s"'<>/=]+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s"'<>]+))?/y
  for (let head; (head = token.exec(source));) {
    if (!head[1]) {
      const end = source.indexOf('-->', token.lastIndex)
      if (end === -1) return
      token.lastIndex = end + 3
      continue
    }
    const name = head[1].toLowerCase()
    const attributes: Attribute[] = []
    let i = token.lastIndex
    while (i < source.length && source[i] !== '>') {
      if (/\s|\//.test(source[i])) {
        i++
        continue
      }
      attr.lastIndex = i
      const match = attr.exec(source)
      if (!match) {
        i++
        continue
      }
      const raw = match[2] ?? ''
      const quoted = raw.startsWith('"') || raw.startsWith("'")
      i = attr.lastIndex
      attributes.push({
        name: match[1].toLowerCase(),
        value: quoted ? raw.slice(1, -1) : raw,
        start: i - raw.length,
        end: i,
      })
    }
    if (i >= source.length) return
    token.lastIndex = i + 1
    if (['script', 'style', 'textarea', 'title', 'iframe', 'xmp'].includes(name)) {
      const closing = new RegExp('</' + name + '\\s*>', 'ig')
      closing.lastIndex = token.lastIndex
      const end = closing.exec(source)
      const content = source.slice(token.lastIndex, end?.index)
      yield { name, attributes, content, closed: !!end }
      if (!end) return
      token.lastIndex = closing.lastIndex
    } else yield { name, attributes, closed: true }
  }
}
