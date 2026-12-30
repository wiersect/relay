import { unzipSync } from 'fflate'
import { decodeFile } from './attachments.ts'
import { validateFiles } from './workspace.ts'

export type SkillFile = {
  name: string
  description: string
  instructions: string
  files: Record<string, string>
}

const invalid = 'Use a SKILL.md file with a name, description and instructions.'
const badName = 'Use a lowercase skill name with up to 64 letters, digits or single hyphens.'
const badDescription = 'Use a skill description of up to 1,024 characters.'
const badZip = 'Choose a safe ZIP with one SKILL.md file.'
const tooLarge = 'The skill package is too large.'
const maxDocument = 64 * 1024
const maxZip = 1024 * 1024
const maxExpanded = 256 * 1024
const controls = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\ud800-\udfff]/u

// Read just the two scalar fields we need. Optional metadata, tags, aliases
// and allowed-tools can never grant capabilities or be evaluated as code.
function scalar(first: string, continuation: string[]) {
  if (/^[>|][+-]?(?:\s+#.*)?$/.test(first)) {
    const lines = continuation.map((line) => line.trim())
    if (first[0] === '|') return lines.join('\n').trim()
    return lines
      .join('\n')
      .replace(/([^\n])\n(?=[^\n])/g, '$1 ')
      .trim()
  }
  const text = [first, ...continuation.map((line) => line.trim())].filter(Boolean).join(' ')
  if (text.startsWith('"')) {
    const quoted = text.match(/^"(?:[^"\\]|\\.)*"/)?.[0]
    if (!quoted || !/^(?:\s+#.*)?$/.test(text.slice(quoted.length))) throw Error(invalid)
    try {
      return String(JSON.parse(quoted)).trim()
    } catch {
      throw Error(invalid)
    }
  }
  if (text.startsWith("'")) {
    const quoted = text.match(/^'((?:[^']|'')*)'(?:\s+#.*)?$/)
    if (!quoted) throw Error(invalid)
    return quoted[1].replaceAll("''", "'").trim()
  }
  if (/^[#&*!\[{>|]/.test(text)) throw Error(invalid)
  const comment = text.search(/\s#/)
  return (comment === -1 ? text : text.slice(0, comment)).trim()
}

function document(markdown: string, files: Record<string, string>): SkillFile {
  if (Buffer.byteLength(markdown) > maxDocument) throw Error(tooLarge)
  if (controls.test(markdown)) throw Error(invalid)
  const lines = markdown
    .replace(/^\ufeff/, '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
  const end = lines.findIndex((line, i) => i > 0 && line.trimEnd() === '---')
  if (lines[0].trimEnd() !== '---' || end < 1) throw Error(invalid)
  const fields = new Map<string, string>()
  for (let i = 1; i < end;) {
    const line = lines[i++]
    if (!line.trim() || line.trimStart().startsWith('#')) continue
    const key = line.match(/^([a-zA-Z_][\w.-]*):(?:\s+(.*))?$/)
    if (!key) throw Error(invalid)
    const children = []
    while (i < end && (!lines[i].trim() || /^\s/.test(lines[i]))) children.push(lines[i++])
    if (key[1] !== 'name' && key[1] !== 'description') continue
    if (fields.has(key[1])) throw Error(invalid)
    fields.set(key[1], scalar((key[2] ?? '').trim(), children))
  }
  const name = fields.get('name')
  const description = fields.get('description')
  const instructions = lines
    .slice(end + 1)
    .join('\n')
    .trim()
  if (!name || !description || !instructions) throw Error(invalid)
  if (name.length > 64 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) throw Error(badName)
  if ([...description].length > 1024 || controls.test(description)) throw Error(badDescription)
  return { name, description, instructions, files }
}

const privateName =
  /(?:^|[-_. ])(?:credentials?|secrets?|passwords?|(?:access[-_]?)?tokens?|api[-_]?keys?|private[-_]?keys?|id_(?:rsa|dsa|ecdsa|ed25519)|service[-_]?account)(?:$|[-_. ])|\.(?:pem|key|p12|pfx|kdbx|jks)$/i
const readable = /\.(?:md|mdx|markdown|txt|rst|csv|json|ya?ml|toml)$/i

function archive(encoded: string) {
  if (encoded.length > 4 * Math.ceil(maxZip / 3)) throw Error(tooLarge)
  const bytes = decodeFile(encoded, maxZip)
  const seen = new Set<string>()
  const sizes = new Map<string, number>()
  const paths: string[] = []
  let packed = 0,
    expanded = 0
  // Check entry metadata before allowing fflate to allocate an output buffer.
  // Only the selected text members are inflated, all in memory.
  const content = unzipSync(bytes, {
    filter({ name, size, originalSize, compression, attrs }) {
      packed += size
      expanded += originalSize
      if (seen.size >= 128 || packed > maxZip || expanded > maxExpanded) throw Error(tooLarge)
      const dir = name.endsWith('/')
      const path = dir ? name.slice(0, -1) : name
      const type = attrs >>> 28
      if (seen.has(path.toLowerCase()) || (type && type !== (dir ? 4 : 8))) throw Error(badZip)
      seen.add(path.toLowerCase())
      if (dir && originalSize) throw Error(badZip)
      if (![0, 8].includes(compression) || (!compression && originalSize !== size)) throw Error(badZip)
      if (originalSize > 120 * size) throw Error(tooLarge)
      validateFiles({ [path]: '' })
      const parts = path.split('/')
      if (parts.some((part) => part !== part.trim() || privateName.test(part))) throw Error(badZip)
      if (dir || attrs & 2 || parts.some((part) => part.startsWith('.') || part === '__MACOSX'))
        return false
      paths.push(path)
      if (!readable.test(path) || parts.some((part) => /^(scripts|node_modules|vendor)$/i.test(part)))
        return false
      sizes.set(path, originalSize)
      return true
    },
  })
  validateFiles(Object.fromEntries(paths.map((path) => [path, ''])))
  const entries = paths.filter((path) => /(?:^|\/)SKILL\.md$/i.test(path))
  if (entries.length !== 1 || entries[0].split('/').length > 2) throw Error(badZip)
  const main = entries[0]
  const prefix = main.slice(0, -'SKILL.md'.length)
  if (!Object.hasOwn(content, main) || paths.some((path) => !path.startsWith(prefix))) throw Error(badZip)
  const files: Record<string, string> = {}
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let markdown = ''
  for (const [path, raw] of Object.entries(content)) {
    if (raw.length !== sizes.get(path)) throw Error(badZip)
    const value = decoder.decode(raw)
    if (controls.test(value)) throw Error(badZip)
    if (path === main) markdown = value
    else files[path.slice(prefix.length)] = value
  }
  return { markdown, files }
}

export function parseSkill(input: { markdown?: string; zip?: string }): SkillFile {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw Error(invalid)
  if (typeof input.markdown === 'string' && input.zip === undefined) return document(input.markdown, {})
  if (typeof input.zip !== 'string' || input.markdown !== undefined) throw Error(invalid)
  let data
  try {
    data = archive(input.zip)
  } catch (error) {
    if (error instanceof Error && error.message === tooLarge) throw error
    throw Error(badZip)
  }
  return document(data.markdown, data.files)
}
