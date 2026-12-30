import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import type { Turn } from '../engine/types.ts'
import { TransientError } from '../engine/transient.ts'
import { httpAdapter } from '../providers/http.ts'

const privateText = 'fixture-provider-secret'
function fixture(t: TestContext) {
  const turn: Turn = {
    agent: {
      id: 'B',
      name: 'Nova',
      role: 'Frontend',
      provider: 'openai',
      model: 'model',
      baseUrl: 'http://127.0.0.1:1',
      inputRate: 0,
      outputRate: 0,
      hasKey: true,
    },
    key: privateText,
    budget: 2,
    prompt: 'Build',
    system: 'Write code',
    mcp: { token: '', port: 0, coordinator: false },
    signal: AbortSignal.timeout(5000),
  }
  let reply: Response
  const fetch = t.mock.method(globalThis, 'fetch', async () => reply)
  return async (
    status: number,
    body: string,
    retryAfter?: string,
    kind: Parameters<typeof httpAdapter>[0] = 'openai',
  ) => {
    reply = new Response(body, {
      status,
      statusText: privateText,
      headers: retryAfter ? { 'retry-after': retryAfter } : {},
    })
    const before = fetch.mock.callCount()
    const error: unknown = await httpAdapter(kind)
      .run(turn)
      .catch((e) => e)
    assert.equal(fetch.mock.callCount(), before + 1, 'retry decisions belong to the engine')
    assert.ok(error instanceof Error)
    assert.ok(!error.message.includes(privateText))
    return error
  }
}

test('provider adapters classify explicit temporary responses without replaying the request', async (t) => {
  const call = fixture(t)
  for (const status of [408, 429, 502, 503, 504]) {
    const failure = await call(status, privateText)
    assert.ok(failure instanceof TransientError)
    assert.equal(failure.retryAfterMs, undefined)
    assert.equal(failure.message, 'Provider returned HTTP ' + status)
  }
  for (const kind of ['openai', 'responses', 'anthropic', 'local'] as const) {
    const failure = await call(429, '{"error":{"type":"rate_limit_error"}}', '12', kind)
    assert.ok(failure instanceof TransientError)
    assert.equal(failure.retryAfterMs, 12_000)
  }
})

test('retry timing accepts HTTP dates and never shortens an excessive cooldown', async (t) => {
  const call = fixture(t)
  const now = Date.UTC(2026, 0, 2)
  t.mock.method(Date, 'now', () => now)
  const error = await call(503, '', new Date(now + 50_000).toUTCString())
  assert.ok(error instanceof TransientError)
  assert.equal(error.retryAfterMs, 50_000)
  const malformed = await call(429, '', privateText)
  assert.ok(malformed instanceof TransientError)
  assert.equal(malformed.retryAfterMs, undefined)
  for (const header of ['301', '9'.repeat(500), new Date(now + 600_000).toUTCString()]) {
    const failure = await call(429, '', header)
    assert.ok(!(failure instanceof TransientError))
    assert.match(failure.message, /longer wait/)
  }
})

test('billing, credential, malformed and incomplete errors require manual intervention', async (t) => {
  const call = fixture(t)
  for (const status of [400, 401, 402, 403, 404, 422, 500, 501]) {
    assert.ok(!((await call(status, privateText, '1')) instanceof TransientError))
  }
  for (const reason of ['insufficient_quota', 'low credit balance', 'billing_hard_limit_reached']) {
    const failure = await call(429, JSON.stringify({ error: { code: reason, message: privateText } }), '1')
    assert.ok(!(failure instanceof TransientError))
    assert.match(failure.message, /billing/)
  }
  assert.ok(!((await call(503, 'invalid_api_key')) instanceof TransientError))
  assert.ok(!((await call(429, 'x'.repeat(16385))) instanceof TransientError))
  assert.ok(!((await call(200, 'incomplete JSON')) instanceof TransientError))
})
