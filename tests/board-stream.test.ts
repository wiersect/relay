import assert from 'node:assert/strict'
import { test } from 'node:test'
import { subscribeBoard } from '../web/board-stream.ts'

test('board stream reopens after an HTTP failure, preserves native retries and stops on logout', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const requests: Feed[] = []
  class Feed {
    static CLOSED = 2
    readyState = 0
    onerror?: () => void
    onmessage?: (event: { data: string }) => void
    constructor(url: string) {
      assert.equal(url, '/api/events')
      requests.push(this)
    }
    close() {
      this.readyState = Feed.CLOSED
    }
  }
  const original = Object.getOwnPropertyDescriptor(globalThis, 'EventSource')
  Object.defineProperty(globalThis, 'EventSource', { configurable: true, value: Feed })
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'EventSource', original)
    else Reflect.deleteProperty(globalThis, 'EventSource')
  })

  const notices: (string | number)[] = []
  const leave = subscribeBoard(
    (board) => notices.push(board.revision),
    () => notices.push('offline'),
  )
  requests[0].onerror!()
  t.mock.timers.tick(30000)
  assert.equal(requests.length, 1, 'native reconnects must not start a second stream')
  requests[0].close()
  requests[0].onerror!()
  t.mock.timers.tick(1000)
  assert.equal(requests.length, 2)
  requests[1].close()
  requests[1].onerror!()
  t.mock.timers.tick(1000)
  assert.equal(requests.length, 2, 'repeated failures should back off')
  t.mock.timers.tick(1000)
  requests[2].onmessage!({ data: '{"revision":17}' })
  assert.deepEqual(notices, ['offline', 'offline', 'offline', 17])
  requests[2].close()
  requests[2].onerror!()
  t.mock.timers.tick(1000)
  assert.equal(requests.length, 4, 'a live update resets the retry delay')
  requests[3].close()
  requests[3].onerror!()
  leave()
  t.mock.timers.tick(30000)
  assert.equal(requests.length, 4, 'logging out cancels outstanding reconnects')
})
