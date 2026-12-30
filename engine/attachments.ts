import { randomUUID } from 'node:crypto'
import { documentText } from './documents.ts'
import {
  maxFiles,
  maxFileBytes,
  maxTotalBytes,
  maxVoiceSeconds,
  invalidFile,
  sizeError,
  nativeMedia,
  type Attachment,
  type ModelMedia,
} from './media.ts'
import type { Store } from './storage.ts'
import type { Agent } from './types.ts'

export type SavedFile = { meta: Attachment; bytes: Buffer }
const bad = () => new Error(invalidFile)
export function decodeFile(value: unknown, limit = maxFileBytes): Buffer {
  if (
    typeof value !== 'string' ||
    !value.length ||
    value.length % 4 ||
    value.length > 4 * Math.ceil(limit / 3)
  )
    throw bad()
  const bytes = Buffer.from(value, 'base64')
  if (!bytes.length || bytes.length > limit || bytes.toString('base64') !== value) throw bad()
  return bytes
}

// Voice notes from the composer have a single 16 kHz mono PCM stream.
export function isVoice(data: Buffer) {
  return (
    data.length > 44 &&
    data.length <= 44 + 32000 * maxVoiceSeconds &&
    data.length % 2 === 0 &&
    data.toString('latin1', 0, 4) === 'RIFF' &&
    data.readUInt32LE(4) === data.length - 8 &&
    data.toString('latin1', 8, 16) === 'WAVEfmt ' &&
    data.readUInt32LE(16) === 16 &&
    data.readUInt16LE(20) === 1 &&
    data.readUInt16LE(22) === 1 &&
    data.readUInt32LE(24) === 16000 &&
    data.readUInt32LE(28) === 32000 &&
    data.readUInt16LE(32) === 2 &&
    data.readUInt16LE(34) === 16 &&
    data.toString('latin1', 36, 40) === 'data' &&
    data.readUInt32LE(40) === data.length - 44
  )
}

function mimeType(bytes: Buffer) {
  const sig = bytes.toString('latin1', 0, 16)
  if (bytes.length > 24 && sig.startsWith('\x89PNG\r\n\x1a\n') && sig.endsWith('IHDR')) return 'image/png'
  if (bytes.length > 4 && sig.startsWith('\xff\xd8\xff')) return 'image/jpeg'
  if (/^(GIF87a|GIF89a)/.test(sig)) return 'image/gif'
  if (sig.startsWith('RIFF') && sig.slice(8, 12) === 'WEBP') return 'image/webp'
  if (sig.startsWith('%PDF-')) return 'application/pdf'
  if (sig.startsWith('PK\x03\x04')) return 'application/zip'
  if (isVoice(bytes)) return 'audio/wav'
  return 'application/octet-stream'
}

export function uploads(input: unknown, store: Pick<Store, 'clean' | 'containsKey'>): SavedFile[] {
  if (input === undefined) return []
  if (!Array.isArray(input) || input.length > maxFiles) throw Error(sizeError)
  let total = 0
  return input.map((file) => {
    if (
      !file ||
      typeof file !== 'object' ||
      typeof file.name !== 'string' ||
      !file.name.trim() ||
      file.name.length > 240 ||
      /[\u0000-\u001f\u007f\\/\u202a-\u202e\u2066-\u2069]/u.test(file.name) ||
      /[\ud800-\udfff]/u.test(file.name) ||
      /^\.{1,2}$/.test(file.name.trim()) ||
      (file.share !== undefined && typeof file.share !== 'boolean')
    )
      throw bad()
    const name: string = file.name.trim()
    const bytes = decodeFile(file.data)
    total += bytes.length
    if (total > maxTotalBytes) throw Error(sizeError)
    if (store.clean(name) !== name || store.containsKey(bytes))
      throw Error('Remove credentials from the attachment.')
    const mime = mimeType(bytes)
    if (/\.(?:png|jpe?g|webp|gif)$/i.test(name) && !mime.startsWith('image/')) throw bad()
    if (/\.wav$/i.test(name) && mime !== 'audio/wav') throw bad()
    if (/\.pdf$/i.test(name) && mime !== 'application/pdf') throw bad()
    return {
      meta: { id: randomUUID(), name, size: bytes.length, mime, shared: file.share !== false },
      bytes,
    }
  })
}

// Files never enter a worker's working directory. Only the Coordinator handling this message gets
// excerpts and supported native media. Later chat turns get names and sizes, never the bytes.
export function modelFiles(store: Store, files: Attachment[], agent: Agent) {
  const media: ModelMedia[] = []
  const references = files.map(({ id, name, mime, size, shared }) => {
    const ref = { name, mime, size }
    if (!shared) return { ...ref, access: 'metadata only' }
    const bytes = store.fileBytes(id)
    if (!bytes || store.containsKey(bytes)) throw Error('Attachment unavailable.')
    if (nativeMedia(agent.provider, mime)) {
      media.push({ name, mime, data: bytes.toString('base64') })
      return { ...ref, access: 'attached', part: media.length }
    }
    if (mime === 'application/octet-stream' || mime === 'application/zip') {
      const text = documentText(name, bytes, Math.floor(48000 / files.length))
      if (text) return { ...ref, access: 'excerpt', text: store.clean(text) }
    }
    return { ...ref, access: 'metadata only' }
  })
  return { media, references }
}
