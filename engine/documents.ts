import { isUtf8 } from 'node:buffer'
import { unzipSync } from 'fflate'

// Conservative exclusions for filenames and archive paths. These are not a content scanner.
const privateName =
  /(?:^|[-_.])(?:credentials?|secrets?|passwords?|(?:access[-_]?)?tokens?|api[-_]?keys?|private[-_]?keys?|id_(?:rsa|dsa|ecdsa|ed25519)|service[-_]?account)(?:$|[-_.])|\.(?:pem|key|p12|pfx|jks|kdbx)$/i
const skipMember =
  /(?:^|\/)(?:node_modules|__MACOSX|vendor|dist|build)(?:\/|$)|\.(?:zip|docx|xlsx|pptx|tar|gz|7z|rar|pdf|png|jpe?g|gif|webp|mp[34]|wav|woff2?)$/i

function allowed(name: string) {
  if (name.length > 256 || /[\x00-\x1f\x7f\\:\u202a-\u202e\u2066-\u2069]/.test(name)) return false
  return name
    .split('/')
    .every((part) => part && part === part.trim() && !part.startsWith('.') && !privateName.test(part))
}

function clip(value: string, limit: number) {
  if (value.length <= limit) return value
  // Leave room for a truncation marker and never split a surrogate pair.
  const end = limit - 1
  return value.slice(0, end > 0 && /[\uD800-\uDBFF]/.test(value[end - 1]) ? end - 1 : end) + '…'
}

function text(bytes: Uint8Array, limit: number) {
  if (!bytes.length || bytes.includes(0) || !isUtf8(bytes)) return
  const prefix = bytes.subarray(0, limit * 4 + 4)
  const input = new TextDecoder().decode(prefix, { stream: prefix.length < bytes.length })
  if (/[\x00-\x08\x0b\x0e-\x1f\x7f]/.test(input) || !input.trim()) return
  return clip(input, limit)
}

// Read only visible text runs in the main Word document. Never resolve references or external entities.
function wordText(xml: string, limit: number) {
  const entities: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }
  let value = ''
  for (const match of xml.matchAll(/<w:t(?:\s[^<>]*)?>([^<]*)<\/w:t>|<w:tab\s*\/>|<w:br\s*\/>|<\/w:p>/g)) {
    value +=
      match[1] === undefined
        ? match[0].startsWith('<w:tab')
          ? '\t'
          : '\n'
        : match[1].replace(/&(lt|gt|amp|quot|apos);/g, (_, entity: string) => entities[entity])
    if (value.length > limit) break
  }
  return clip(value.trim(), limit) || undefined
}

function archive(bytes: Buffer, limit: number, word: boolean) {
  const document = 'word/document.xml'
  const selected = new Set<string>()
  let entries = 0
  let compressed = 0
  let expanded = 0
  const files = unzipSync(bytes, {
    filter({ name, size, originalSize, attrs, compression }) {
      // Filter before allocating any output, including the stored (uncompressed) ZIP method.
      if (++entries > 512) throw Error('Archive preview entry limit')
      const type = attrs >>> 28
      if (selected.size >= 32 || selected.has(name) || attrs & 2 || (type && type !== 8)) return false
      if (!allowed(name) || (word ? name !== document : skipMember.test(name))) return false
      if (![0, 8].includes(compression) || (!compression && size !== originalSize)) return false
      if (
        size <= 0 ||
        originalSize <= 0 ||
        originalSize > size * 120 ||
        originalSize > (word ? 1024 : 256) * 1024 ||
        compressed + size > 512 * 1024 ||
        expanded + originalSize > 1024 * 1024
      )
        return false
      selected.add(name)
      compressed += size
      expanded += originalSize
      return true
    },
  })
  if (word) {
    const xml = files[document] && text(files[document], 1024 * 1024)
    return xml ? wordText(xml, limit) : undefined
  }
  let result = ''
  for (const [path, raw] of Object.entries(files)) {
    const value = text(raw, Math.min(limit, 4000))
    if (!value) continue
    result += (result ? '\n\n' : '') + '--- ' + path + ' ---\n' + value
    if (result.length >= limit) break
  }
  return clip(result, limit) || undefined
}

/** Bounded, in-memory context only. The original upload never becomes a project file. */
export function documentText(name: string, bytes: Buffer, limit: number): string | undefined {
  if (!allowed(name) || !Number.isSafeInteger(limit) || limit < 1) return
  if (/\.(?:zip|docx)$/i.test(name) || (bytes.length >= 4 && bytes.readUInt32LE(0) === 0x04034b50)) {
    try {
      return archive(bytes, limit, /\.docx$/i.test(name))
    } catch {
      // A malformed or oversized archive can still be kept as a download.
      return
    }
  }
  return text(bytes, limit)
}
