import { request as http } from 'node:http'
import { request as https } from 'node:https'
import { Readable } from 'node:stream'

// Buffered gateway responses can take longer than fetch's independent
// response-header deadline. Use the engine's cancellable deadline throughout,
// with one direct request, no redirects/replays and no pooled stale sockets.
export function longRequest(
  url: URL,
  headers: Record<string, string>,
  body: string,
  signal: AbortSignal,
): Promise<Response> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted()
    const send = url.protocol === 'https:' ? https : http
    const req = send(
      url,
      {
        method: 'POST',
        headers: { ...headers, 'content-length': Buffer.byteLength(body), 'accept-encoding': 'identity' },
        agent: false,
        signal,
      },
      (res) => {
        const status = res.statusCode ?? 0
        // Only successful JSON and error classifications need a body. Close all
        // other sockets immediately, including redirects and bodyless responses.
        const read =
          (status >= 200 && status < 300 && status !== 204 && status !== 205) ||
          [408, 429, 502, 503, 504].includes(status)
        try {
          if (!read) res.destroy()
          const retry = res.headers['retry-after']
          resolve(
            new Response(read ? (Readable.toWeb(res) as ReadableStream<Uint8Array>) : null, {
              status,
              headers: retry ? { 'retry-after': retry } : {},
            }),
          )
        } catch (error) {
          res.destroy()
          reject(error)
        }
      },
    )
    req.on('error', reject)
    req.end(body)
  })
}
