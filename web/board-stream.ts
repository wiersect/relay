import { chatUrl } from './chat-url.ts'
import type { Board } from '../engine/types.ts'

// EventSource reconnects after a dropped connection. A non-200 HTTP response
// instead ends the stream, so create a fresh one after a bounded delay.
export function subscribeBoard(receive: (board: Board) => void, disconnected: () => void, thread?: string) {
  let feed: EventSource
  let retry: ReturnType<typeof setTimeout> | undefined
  let delay = 1000
  function connect() {
    feed = new EventSource(chatUrl('/api/events', thread))
    feed.onmessage = (e) => {
      delay = 1000
      receive(JSON.parse(e.data))
    }
    feed.onerror = () => {
      disconnected()
      if (feed.readyState !== EventSource.CLOSED) return
      retry = setTimeout(connect, delay)
      delay = Math.min(delay * 2, 30000)
    }
  }
  connect()
  return () => {
    clearTimeout(retry)
    feed.onmessage = feed.onerror = null
    feed.close()
  }
}
