import assert from 'node:assert/strict'
import { createServer, type IncomingHttpHeaders, type ServerResponse } from 'node:http'
import { test, type TestContext } from 'node:test'
import { parseTurn } from '../engine/prompts.ts'
import type { Turn } from '../engine/types.ts'
import { httpAdapter } from '../providers/http.ts'
import { toolDefinitions } from '../protocols/mcp.ts'

type Request = {
  path: string
  headers: IncomingHttpHeaders
  body: {
    model: string
    stream?: boolean
    reasoning_effort?: string
    system?: string
    max_tokens: number
    messages: { role: string; content: string }[]
    tools?: unknown[]
  }
}

async function fake(t: TestContext, respond: (res: ServerResponse, request: Request) => void) {
  const requests: Request[] = []
  const server = createServer(async (req, res) => {
    let text = ''
    for await (const chunk of req.setEncoding('utf8')) text += chunk
    const request = { path: req.url!, headers: req.headers, body: JSON.parse(text) }
    requests.push(request)
    respond(res, request)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => {
    server.close()
    server.closeAllConnections()
  })
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  return { base: 'http://127.0.0.1:' + address.port, requests }
}

const key = 'test-key-example'
const token = 'session-never-sent-to-provider'
function turn(baseUrl: string): Turn {
  return {
    agent: {
      id: 'A',
      name: 'Agent',
      role: 'Coordinator',
      provider: 'openai',
      model: 'test-model',
      baseUrl,
      inputRate: 2,
      outputRate: 5,
      hasKey: true,
    },
    system: 'Coordinate',
    prompt: 'Hello',
    signal: AbortSignal.timeout(5000),
    key,
    budget: 2,
    mcp: { coordinator: true, token, port: 0 },
  }
}
const message = (content: string) => JSON.stringify({ choices: [{ message: { content } }] })

test('chat completions delivers coordinator schemas, normalizes tool calls and accounts for usage', async (t) => {
  const args = { text: 'Hello' }
  const { base, requests } = await fake(t, (res) =>
    res.end(
      JSON.stringify({
        choices: [
          {
            message: {
              content: null,
              tool_calls: [
                { type: 'function', function: { name: 'reply', arguments: JSON.stringify(args) } },
              ],
            },
          },
        ],
        usage: { prompt_tokens: 100, completion_tokens: 25 },
      }),
    ),
  )
  const result = await httpAdapter('openai').run(turn(base + '/proxy/v1/'))
  assert.deepEqual(result.calls, [{ name: 'reply', arguments: args }])
  assert.deepEqual(result.usage, { input: 100, output: 25, cost: 325 / 1e6, estimated: false })
  const [{ path, headers, body }] = requests
  assert.equal(path, '/proxy/v1/chat/completions')
  assert.equal(headers.authorization, 'Bearer ' + key)
  assert.equal(headers['x-api-key'], undefined)
  assert.equal(body.model, 'test-model')
  assert.deepEqual(body.messages, [
    { role: 'system', content: 'Coordinate' },
    { role: 'user', content: 'Hello' },
  ])
  assert.deepEqual(
    body.tools,
    toolDefinitions(true).map(({ name, description, inputSchema }) => ({
      type: 'function',
      function: { name, description, parameters: inputSchema },
    })),
  )
  assert.equal(JSON.stringify(body).includes(key), false)
  assert.equal(JSON.stringify(requests).includes(token), false)
})

test('requests JSON for a 9Router combo during both connection checks and tool turns', async (t) => {
  const { base, requests } = await fake(t, (res, { body, headers }) => {
    if (body.stream !== false || headers.accept !== 'application/json') {
      res.setHeader('content-type', 'text/event-stream')
      return res.end('data: [DONE]\n\n')
    }
    res.setHeader('content-type', 'application/json')
    if (!body.tools) return res.end(message('OK'))
    res.end(
      JSON.stringify({
        choices: [
          {
            message: {
              content: null,
              tool_calls: [{ type: 'function', function: { name: 'board', arguments: '{}' } }],
            },
          },
        ],
      }),
    )
  })
  const adapter = httpAdapter('openai')
  const task = turn(base + '/v1')
  task.agent.provider = '9router'
  task.agent.model = 'relay-team'
  assert.equal((await adapter.run({ ...task, probe: true })).text, 'OK')
  assert.deepEqual((await adapter.run(task)).calls, [{ name: 'board', arguments: {} }])
  assert.equal(requests.length, 2)
  for (const req of requests) {
    assert.equal(req.path, '/v1/chat/completions')
    assert.equal(req.body.model, 'relay-team')
    assert.equal(req.headers.authorization, 'Bearer ' + key)
  }
})

test('9Router probes allow for automatic reasoning within model and cost limits', async (t) => {
  const { base, requests } = await fake(t, (res) => res.end(message('Private test answer')))
  const probe = { ...turn(base), probe: true }
  probe.agent.provider = '9router'
  probe.agent.inputRate = 0
  const adapter = httpAdapter('openai')
  assert.equal((await adapter.run(probe)).text, 'OK')
  await adapter.run({ ...probe, maxOutput: 1024 })
  await adapter.run({ ...probe, budget: 100 / 1e6 })
  probe.agent.reasoning = { method: 'effort', value: 'none' }
  await adapter.run(probe)
  assert.deepEqual(
    requests.map(({ body }) => body.max_tokens),
    [2176, 1024, 20, 128],
  )
  assert.ok(requests.every(({ body }) => body.stream === false && !body.tools))
  assert.ok(!('reasoning_effort' in requests[0].body))
  assert.equal(requests[3].body.reasoning_effort, 'none')
})

test('chat text parts preserve visible answers and keep reasoning private', async (t) => {
  const content = [
    { type: 'reasoning', text: 'PRIVATE' },
    { type: 'text', text: '<think>PRI' },
    { type: 'text', text: 'VATE</think>O' },
    { type: 'text', text: 'K' },
  ]
  const { base } = await fake(t, (res) => {
    const message = { reasoning_content: 'PRIVATE', content }
    res.end(JSON.stringify({ choices: [{ message }], usage: { prompt_tokens: 20, completion_tokens: 9 } }))
  })
  const result = await httpAdapter('openai').run(turn(base))
  assert.equal(result.text, 'OK')
  assert.equal(result.usage?.output, 9)
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE/)
})

test('9Router rejects incomplete, private and error replies without replaying probes', async (t) => {
  const invalid = 'Invalid or incomplete model response'
  const limit = 'Model reached the output limit before finishing.'
  const reasoning = 'Model returned reasoning without a visible answer.'
  const choice = (content: unknown, finish_reason = 'stop') => ({ message: { content }, finish_reason })
  const reflected = [key.slice(0, 3), key.slice(3)].map((text) => ({ type: 'text', text }))
  const cases: [object, string][] = [
    [{ choices: [choice('partial', 'length')] }, limit],
    [{ choices: [{ message: { content: null, reasoning_content: key } }] }, reasoning],
    [{ choices: [choice('<think>' + key)] }, reasoning],
    [{ choices: [choice('')] }, invalid],
    [{ choices: [choice('partial', 'error')] }, invalid],
    [{ choices: [choice('OK')], error: { message: key } }, invalid],
    [{ choices: [choice(reflected)] }, invalid],
  ]
  let body: object
  const { base, requests } = await fake(t, (res) => res.end(JSON.stringify(body)))
  const probe = { ...turn(base), probe: true }
  probe.agent.provider = '9router'
  for (const [reply, message] of cases) {
    body = reply
    await assert.rejects(httpAdapter('openai').run(probe), { message })
  }
  assert.equal(requests.length, cases.length)
})

test('fetch and body socket failures return fixed diagnostics without retries', async (t) => {
  let code = ''
  const fetch = t.mock.method(globalThis, 'fetch', async () => {
    if (code === 'EPIPE') throw Object.assign(new Error(key), { code })
    const failure = new TypeError(key, { cause: { code, message: key } })
    if (code !== 'UND_ERR_SOCKET') throw failure
    return new Response(new ReadableStream({ start: (controller) => controller.error(failure) }))
  })
  const probe = { ...turn('http://127.0.0.1:1'), probe: true }
  probe.agent.provider = '9router'
  const cases = {
    ECONNREFUSED: 'Provider refused the connection',
    ECONNRESET: 'Provider connection closed unexpectedly',
    EPIPE: 'Provider connection closed unexpectedly',
    UND_ERR_SOCKET: 'Provider connection closed unexpectedly',
    UNKNOWN: 'Provider connection failed',
  }
  for (const [value, message] of Object.entries(cases)) {
    code = value
    await assert.rejects(httpAdapter('openai').run(probe), { message })
  }
  assert.equal(fetch.mock.callCount(), Object.keys(cases).length)
})

test('long 9Router probes keep the same request and never replay a dropped connection', async (t) => {
  const { base, requests } = await fake(t, (res, request) => {
    if (request.body.model === 'dropped') return res.destroy()
    res.end(message('Ready'))
  })
  const fetch = t.mock.method(globalThis, 'fetch')
  const probe = { ...turn(base), probe: true, longRequest: true }
  probe.agent.provider = '9router'
  const adapter = httpAdapter('openai')
  assert.equal((await adapter.run(probe)).text, 'OK')
  probe.agent.model = 'dropped'
  await assert.rejects(adapter.run(probe), { message: 'Provider connection closed unexpectedly' })
  assert.equal(requests.length, 2)
  assert.equal(fetch.mock.callCount(), 0)
  for (const { headers, body, path } of requests) {
    assert.equal(headers.accept, 'application/json')
    assert.equal(headers.authorization, 'Bearer ' + key)
    assert.equal(path, '/v1/chat/completions')
    assert.equal(body.stream, false)
    assert.equal(body.tools, undefined)
  }
})

test('Anthropic messages accepts text and tool_use, skips thinking and sends worker schemas', async (t) => {
  const { base, requests } = await fake(t, (res) =>
    res.end(
      JSON.stringify({
        content: [
          { type: 'thinking', thinking: 'internal' },
          { type: 'text', text: 'Working' },
          { type: 'tool_use', name: 'write_file', input: { path: 'a.txt', content: 'OK' } },
        ],
        usage: {
          input_tokens: 100,
          cache_read_input_tokens: 40,
          cache_creation_input_tokens: 10,
          output_tokens: 20,
        },
      }),
    ),
  )
  const request = turn(base)
  request.mcp.coordinator = false
  const result = await httpAdapter('anthropic').run(request)
  assert.equal(result.text, 'Working')
  assert.deepEqual(result.calls, [{ name: 'write_file', arguments: { path: 'a.txt', content: 'OK' } }])
  assert.deepEqual(result.usage, { input: 150, cached: 40, output: 20, cost: 400 / 1e6, estimated: false })
  const [{ path, headers, body }] = requests
  assert.equal(path, '/v1/messages')
  assert.equal(headers['x-api-key'], key)
  assert.equal(headers.authorization, undefined)
  assert.equal(headers['anthropic-version'], '2023-06-01')
  assert.equal(body.system, 'Coordinate')
  assert.deepEqual(body.messages, [{ role: 'user', content: 'Hello' }])
  assert.deepEqual(
    body.tools,
    toolDefinitions(false).map(({ name, description, inputSchema }) => ({
      name,
      description,
      input_schema: inputSchema,
    })),
  )
  assert.equal(JSON.stringify(requests).includes(token), false)
})

test('local models which reject native tools get one text-mode retry using identical schemas', async (t) => {
  const calls = [{ name: 'reply', arguments: { text: 'Hello!' } }]
  const { base, requests } = await fake(t, (res, request) => {
    if (request.body.tools) res.writeHead(400).end('Tools unsupported')
    else res.end(message(JSON.stringify({ calls })))
  })
  const request = turn(base + '/v1/chat/completions')
  request.key = undefined
  const result = parseTurn(await httpAdapter('local').run(request))
  assert.deepEqual(result.calls, calls)
  assert.equal(result.usage?.estimated, true)
  assert.ok(result.usage?.cost)
  assert.equal(requests.length, 2)
  assert.ok(requests[0].body.tools)
  assert.equal(requests[1].body.tools, undefined)
  assert.ok(requests[1].body.messages[0].content.includes(JSON.stringify(toolDefinitions(true))))
  for (const req of requests) {
    assert.equal(req.path, '/v1/chat/completions')
    assert.equal(req.headers.authorization, undefined)
  }
})

test('budget caps completion tokens, blocks unaffordable calls and omits tools for probes and agreement', async (t) => {
  const { base, requests } = await fake(t, (res) => res.end(message('AGREE')))
  const adapter = httpAdapter('openai')
  const request = turn(base)
  request.agent.inputRate = 0
  request.budget = 100 / 1e6
  request.mcp.token = ''
  await adapter.run(request)
  await adapter.run({ ...turn(base), probe: true })
  assert.equal(requests[0].body.max_tokens, 20)
  assert.equal(requests[0].body.tools, undefined)
  assert.equal(requests[1].body.tools, undefined)
  request.agent.inputRate = 10
  await assert.rejects(adapter.run(request), /budget/)
  assert.equal(requests.length, 2)
})

test('errors, credentials, reflected keys and redirects cannot be propagated to the board', async (t) => {
  const { base, requests } = await fake(t, (res, req) => {
    if (req.path.startsWith('/redirect')) res.writeHead(307, { location: '/leak' }).end()
    else if (req.path.startsWith('/error')) res.writeHead(403, key).end(key)
    else if (req.path.startsWith('/plain')) res.end(message(key))
    else if (req.path.startsWith('/nested'))
      res.end(
        message(
          JSON.stringify({ calls: [{ name: 'reply', arguments: { text: key } }] }).replace(
            key,
            key.slice(0, 3) + '\\u0074' + key.slice(4),
          ),
        ),
      )
    else if (req.path.startsWith('/huge')) res.end(message('x'.repeat(4 * 1024 * 1024)))
    else res.end('Bad JSON ' + key)
  })
  const adapter = httpAdapter('openai')
  for (const path of ['/redirect', '/error', '/plain', '/nested', '/huge', '/bad']) {
    await assert.rejects(
      adapter.run(turn(base + path)),
      (error) => error instanceof Error && !error.message.includes(key) && /HTTP|Invalid/.test(error.message),
    )
  }
  await assert.rejects(adapter.run({ ...turn(base), prompt: 'private ' + key }), /Remove credentials/)
  assert.equal(requests.length, 6)
  await assert.rejects(adapter.run(turn('HTTP://example.org/v1')), /HTTPS/)
  await assert.rejects(adapter.run(turn('https://example.org/v1?token=' + key)), /without credentials/)
  await assert.rejects(adapter.run(turn('http://user:password@127.0.0.1')), /without credentials/)
})

test('request cancellation interrupts a partially streamed response and hides the abort reason', async (t) => {
  const controller = new AbortController()
  const { base } = await fake(t, (res) => {
    res.write('{"choices":')
    setTimeout(() => controller.abort(new Error(key)), 30)
  })
  await assert.rejects(httpAdapter('openai').run({ ...turn(base), signal: controller.signal }), {
    message: 'Provider request canceled',
  })
})

test('cache reads are included once and cache writes are not reported as hits', async (t) => {
  const { base } = await fake(t, (res, req) => {
    const shared = { prompt_tokens: 100, completion_tokens: 2 }
    const cases: Record<string, object> = {
      openai: { ...shared, prompt_tokens_details: { cached_tokens: 55 } },
      deepseek: { ...shared, prompt_cache_hit_tokens: 55 },
      malformed: { ...shared, prompt_tokens_details: { cached_tokens: 120 } },
    }
    if (req.path.endsWith('/responses')) {
      res.end(
        JSON.stringify({
          output_text: 'ok',
          usage: {
            input_tokens: 100,
            output_tokens: 2,
            input_tokens_details: { cached_tokens: 55, cache_write_tokens: 15 },
          },
        }),
      )
      return
    }
    res.end(JSON.stringify({ choices: [{ message: { content: 'ok' } }], usage: cases[req.body.model] }))
  })
  for (const model of ['openai', 'responses', 'deepseek', 'malformed']) {
    const request = turn(base)
    request.agent.model = model
    const { usage } = await httpAdapter(model === 'responses' ? 'responses' : 'openai').run(request)
    assert.equal(usage?.input, 100)
    assert.equal(usage?.cached, model === 'malformed' ? undefined : 55)
    assert.equal(usage?.cost, 210 / 1e6)
  }
})

test('HTTP tool menus stop suggesting polls after a read, retaining file reads and submission', async (t) => {
  const { base, requests } = await fake(t, (res) => res.end(message('OK')))
  const input = turn(base)
  input.mcp.coordinator = false
  input.suppliedTools = ['board', 'list_files', 'inbox']
  await httpAdapter('openai').run(input)
  const tools = requests[0].body.tools as { function: { name: string } }[]
  const names = tools.map((t) => t.function.name)
  for (const name of input.suppliedTools) assert.ok(!names.includes(name))
  for (const name of ['read_file', 'write_file', 'finish', 'ask_help']) assert.ok(names.includes(name))
})
