import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Engine } from '../engine/engine.ts'
import { decodeFile, isVoice } from '../engine/attachments.ts'
import { maxVoiceSeconds } from '../engine/media.ts'
import { routerCredential } from '../engine/router-connection.ts'
import { transcribe } from '../providers/http.ts'

// Never serve arbitrary user files as same-origin HTML. Only a small set of byte-checked formats
// are rendered inline. Mobile audio players also need single-range requests to seek.
export function serveAttachment(
  engine: Engine,
  id: string,
  req: IncomingMessage,
  res: ServerResponse,
  download: boolean,
) {
  const file = engine.s.chat.flatMap((m) => m.attachments ?? []).find((f) => f.id === id)
  const bytes = file && engine.store.fileBytes(file.id)
  if (!file || !bytes || engine.store.containsKey(bytes)) {
    res.writeHead(404)
    return res.end()
  }
  const inline = !download && (file.mime.startsWith('image/') || file.mime === 'audio/wav')
  const name = encodeURIComponent(file.name).replace(/['()*]/g, (c) => '%' + c.charCodeAt(0).toString(16))
  res.setHeader('Content-Disposition', (inline ? 'inline' : 'attachment') + "; filename*=UTF-8''" + name)
  res.setHeader('Content-Type', inline ? file.mime : 'application/octet-stream')
  res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'; frame-ancestors 'none'")
  res.setHeader('Accept-Ranges', 'bytes')
  let body = bytes
  const range = req.headers.range
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range)
    const start = match?.[1] ? Number(match[1]) : Math.max(0, bytes.length - Number(match?.[2]))
    const end = match?.[1] && match[2] ? Math.min(Number(match[2]), bytes.length - 1) : bytes.length - 1
    if (!match || !Number.isSafeInteger(start) || start > end) {
      res.writeHead(416, { 'Content-Range': 'bytes */' + bytes.length })
      return res.end()
    }
    body = bytes.subarray(start, end + 1)
    res.statusCode = 206
    res.setHeader('Content-Range', `bytes ${start}-${end}/${bytes.length}`)
  }
  res.setHeader('Content-Length', body.length)
  res.end(req.method === 'HEAD' ? undefined : body)
}

export async function transcript(engine: Engine, body: Record<string, unknown>, res: ServerResponse) {
  if (
    typeof body.agent !== 'string' ||
    typeof body.model !== 'string' ||
    engine.store.clean(body.model) !== body.model
  )
    throw Error('Transcription failed. Check the model and endpoint.')
  const agent = engine.getAgent(body.agent)
  if (body.baseUrl !== undefined && (body.baseUrl !== agent.baseUrl || body.provider !== agent.provider))
    throw Error('Transcription failed. Check the model and endpoint.')
  const wav = decodeFile(body.data, 44 + maxVoiceSeconds * 32000)
  if (!isVoice(wav)) throw Error('Use audio up to 90 seconds long.')
  if (engine.store.containsKey(wav)) throw Error('Remove credentials from the attachment.')
  const controller = new AbortController()
  res.once('close', () => controller.abort())
  const text = await transcribe(
    agent,
    agent.provider === '9router' ? routerCredential(engine.store, agent) : engine.store.key(agent.id),
    body.model,
    wav,
    AbortSignal.any([controller.signal, AbortSignal.timeout(120000)]),
  )
  return { text: engine.store.clean(text) }
}
