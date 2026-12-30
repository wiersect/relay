// The browser and the server use the same limits, but only the server decides the stored MIME type.
export const maxFiles = 6
export const maxFileBytes = 8 * 1024 * 1024
export const maxTotalBytes = 12 * 1024 * 1024
export const maxVoiceSeconds = 90
export const sizeError = 'Attach up to 6 files, 8 MiB each and 12 MiB in total.'
export const invalidFile = 'Choose a valid, nonempty file.'
export type Attachment = { id: string; name: string; mime: string; size: number; shared: boolean }
export type Upload = { name: string; data: string; share?: boolean }
export type ModelMedia = Pick<Upload, 'name' | 'data'> & { mime: string }
export function nativeMedia(provider: string, mime: string) {
  if (provider === '9router') provider = 'openai'
  if (mime === 'application/pdf') return ['openai', 'responses', 'anthropic'].includes(provider)
  if (mime === 'audio/wav') return provider === 'openai' || provider === 'local'
  return (
    ['image/jpeg', 'image/png', 'image/gif', 'image/webp'].includes(mime) &&
    ['openai', 'responses', 'anthropic', 'local', 'gemini', 'openrouter', 'ollama'].includes(provider)
  )
}
