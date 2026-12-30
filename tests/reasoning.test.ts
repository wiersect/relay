import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Engine } from '../engine/engine.ts'
import { providers } from '../providers/registry.ts'
import { methodsFor, validateReasoning, type Reasoning } from '../engine/reasoning.ts'
import type { Agent, Turn } from '../engine/types.ts'
import { app } from '../server/http.ts'
import { authenticated } from './session.ts'
import { catalog } from '../web/i18n/catalog.ts'

function localEngine(t: TestContext) {
  const path = mkdtempSync(join(tmpdir(), 'relay-effort-'))
  let engine = new Engine(path, providers())
  t.after(() => {
    engine.close()
    rmSync(path, { recursive: true, force: true })
  })
  return {
    engine,
    restart() {
      engine.close()
      engine = new Engine(path, providers())
      return engine
    },
  }
}

test('reasoning methods accept only compatible values and integer manual budgets', () => {
  for (const provider of [...Object.keys(providers()), 'printAgent']) {
    assert.equal(validateReasoning(provider, undefined), undefined)
    for (const method of methodsFor(provider))
      for (const value of method.values) {
        const input = { method: method.id, value, ...(method.id === 'manual' ? { budget: 1024 } : {}) }
        assert.deepEqual(validateReasoning(provider, input), input)
      }
  }
  for (const raw of [
    false,
    0,
    [],
    {},
    'max',
    { method: 'effort', value: 'ultra' },
    { method: 'effort', value: 'high', budget: 2 },
    { method: 'effort', value: 'low', extra: 'secret' },
    { method: 'effort', value: ['low'] },
    { method: 'adaptive', value: 'high' },
  ]) {
    assert.throws(() => validateReasoning('openai', raw), /Invalid reasoning/)
  }
  for (const budget of [undefined, 0, 1023, 1024.1, 32001, NaN, '2000']) {
    assert.throws(
      () => validateReasoning('anthropic', { method: 'manual', value: 'enabled', budget }),
      /Invalid reasoning/,
    )
  }
  for (const provider of ['mock', 'deepseek', 'anthropic', 'claude', 'codex']) {
    assert.throws(
      () => validateReasoning(provider, { method: 'effort', value: 'none' }),
      /Invalid reasoning/,
    )
  }
  assert.ok(Object.hasOwn(catalog, 'Reasoning for {name}'))
})

test('saved reasoning is independent per agent and persists across restart with credentials intact', async (t) => {
  const { engine, restart } = localEngine(t)
  const a = engine.configure({
    ...engine.getAgent('A'),
    provider: 'openai',
    model: 'demo-1',
    key: 'private-fixture-value',
  }).a
  const b = engine.configure({
    ...engine.getAgent('B'),
    provider: 'anthropic',
    model: 'demo-2',
    reasoning: { method: 'adaptive', value: 'max' },
  }).a
  engine.changeReasoning({ ...a, reasoning: { method: 'effort', value: 'high' } })
  const restored = restart()
  assert.deepEqual(restored.getAgent('A').reasoning, { method: 'effort', value: 'high' })
  assert.deepEqual(restored.getAgent('B').reasoning, b.reasoning)
  assert.equal(restored.getAgent('C').reasoning, undefined)
  assert.equal(restored.store.key('A'), 'private-fixture-value')
  assert.doesNotMatch(JSON.stringify(restored.board()), /private-fixture-value/)
  assert.throws(() => restored.changeReasoning({ ...a, model: 'stale', reasoning: null }), /changed/)
  assert.throws(
    () =>
      restored.changeReasoning({ ...a, reasoning: { method: 'manual', value: 'enabled', budget: 1200 } }),
    /Invalid reasoning/,
  )
  restored.changeReasoning({ ...a, reasoning: null })
  assert.equal(restored.getAgent('A').reasoning, undefined)
  assert.equal(restored.store.key('A'), 'private-fixture-value')
  assert.equal(restored.getAgent('B').reasoning?.value, 'max')
})

type Request = { path: string; body: Record<string, any> }
async function endpoint(t: TestContext) {
  const requests: Request[] = []
  const server = createServer(async (req, res) => {
    let raw = ''
    for await (const chunk of req) raw += chunk
    const body = JSON.parse(raw)
    const path = req.url!
    requests.push({ path, body })
    if (body.model === 'reject' || (body.model === 'no-tools' && body.tools)) {
      res.writeHead(400)
      res.end('Never show this error detail')
      return
    }
    const usage = { input_tokens: 7, output_tokens: 11 }
    const response = path.endsWith('/responses')
      ? {
          status: 'completed',
          output: [
            { type: 'reasoning', summary: 'PRIVATE' },
            { type: 'message', content: [{ type: 'output_text', text: 'OK' }] },
            ...(body.tools
              ? [
                  {
                    type: 'function_call',
                    name: 'reply',
                    arguments: '{"text":"Confirmed"}',
                    status: 'completed',
                  },
                ]
              : []),
          ],
          usage,
        }
      : path.endsWith('/messages')
        ? {
            content: [
              { type: 'thinking', thinking: 'PRIVATE' },
              { type: 'text', text: 'OK' },
            ],
            usage,
          }
        : { choices: [{ message: { reasoning_content: 'PRIVATE', content: '<think>PRIVATE</think>OK' } }] }
    res.end(JSON.stringify(response))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  const addr = server.address()
  assert.ok(addr && typeof addr !== 'string')
  const baseUrl = 'http://127.0.0.1:' + addr.port
  const adapters = providers()
  function turn(provider: string, reasoning?: Reasoning): Turn {
    const agent: Agent = {
      id: 'A',
      name: 'Coordinator',
      role: 'Coordinator',
      provider,
      model: 'fixture',
      baseUrl,
      reasoning,
      inputRate: 1,
      outputRate: 2,
      hasKey: false,
    }
    return {
      agent,
      system: 'You coordinate',
      prompt: 'Hello',
      signal: AbortSignal.timeout(6000),
      budget: 3,
      mcp: { coordinator: true, token: 'enabled', port: 0 },
    }
  }
  return { adapters, turn, requests, baseUrl }
}

test('each HTTP dialect sends its native effort parameters and omits them on default', async (t) => {
  const { turn, adapters, requests } = await endpoint(t)
  const cases: [string, string, string, Record<string, unknown>][] = [
    ['openai', 'effort', 'none', { reasoning_effort: 'none' }],
    ['openai', 'effort', 'max', { reasoning_effort: 'max' }],
    ['openai', 'deepseek', 'enabled', { thinking: { type: 'enabled' } }],
    ['deepseek', 'deepseek', 'disabled', { thinking: { type: 'disabled' } }],
    ['deepseek', 'deepseek', 'max', { thinking: { type: 'enabled' }, reasoning_effort: 'max' }],
    ['local', 'qwen', 'enabled', { chat_template_kwargs: { enable_thinking: true } }],
    ['local', 'qwen', 'disabled', { chat_template_kwargs: { enable_thinking: false } }],
    ['gemini', 'gemini', 'medium', { reasoning_effort: 'medium' }],
    ['ollama', 'ollama', 'high', { reasoning_effort: 'high' }],
    ['openrouter', 'openrouter', 'xhigh', { reasoning: { effort: 'xhigh' } }],
    ['anthropic', 'adaptive', 'max', { thinking: { type: 'adaptive' }, output_config: { effort: 'max' } }],
    ['anthropic', 'adaptive', 'default', { thinking: { type: 'adaptive' } }],
    ['anthropic', 'disabled', 'disabled', { thinking: { type: 'disabled' } }],
    ['anthropic', 'claude-effort', 'low', { output_config: { effort: 'low' } }],
    ['responses', 'effort', 'max', { reasoning: { effort: 'max' } }],
  ]
  const fields = ['reasoning', 'reasoning_effort', 'thinking', 'output_config', 'chat_template_kwargs']
  for (const [provider, method, value, expected] of cases) {
    for (const reasoning of [undefined, { method, value }]) {
      const result = await adapters[provider].run(turn(provider, reasoning))
      assert.equal(result.text, 'OK')
      assert.doesNotMatch(JSON.stringify(result), /PRIVATE/)
      const { body } = requests.at(-1)!
      const params = Object.fromEntries(Object.entries(body).filter(([k]) => fields.includes(k)))
      assert.deepEqual(params, reasoning ? expected : {}, provider + ' ' + value)
    }
  }
})

test('Responses supports chat tools, images and PDFs with stateless inputs and normalized usage', async (t) => {
  const { turn, adapters, requests } = await endpoint(t)
  const request = turn('responses', { method: 'effort', value: 'max' })
  request.media = [
    { name: 'image.png', mime: 'image/png', data: 'YWJj' },
    { name: 'manual.pdf', mime: 'application/pdf', data: 'ZGVm' },
  ]
  const result = await adapters.responses.run(request)
  const { body, path } = requests[0]
  assert.equal(path, '/v1/responses')
  assert.equal(body.store, false)
  assert.equal(body.instructions, request.system)
  assert.equal(body.input[0].content[0].type, 'input_text')
  assert.equal(body.input[0].content[1].type, 'input_image')
  assert.equal(body.input[0].content[2].type, 'input_file')
  assert.equal(body.tools[0].type, 'function')
  assert.equal(body.tools[0].strict, false)
  assert.ok(body.max_output_tokens > 8192)
  assert.deepEqual(result.calls, [{ name: 'reply', arguments: { text: 'Confirmed' } }])
  assert.equal(result.usage?.output, 11)
  assert.equal(result.usage?.cost, 0.000029)
})

test('manual Claude budget works on a tool-free turn and is checked before sending', async (t) => {
  const { turn, adapters, requests } = await endpoint(t)
  const request = turn('anthropic', { method: 'manual', value: 'enabled', budget: 8192 })
  request.mcp.token = ''
  await adapters.anthropic.run(request)
  assert.deepEqual(requests[0].body.thinking, { type: 'enabled', budget_tokens: 8192 })
  assert.ok(requests[0].body.max_tokens > 8192)
  request.budget = 0.002
  await assert.rejects(adapters.anthropic.run(request), /thinking budget exceeds/)
  assert.equal(requests.length, 1)
})

test('connection tests honor unsaved settings, reject unsupported levels and keep the same effort on local fallback', async (t) => {
  const { engine } = localEngine(t)
  const { turn, adapters, requests, baseUrl } = await endpoint(t)
  const a = {
    ...engine.getAgent('A'),
    model: 'fixture',
    provider: 'gemini',
    reasoning: { method: 'gemini', value: 'high' },
    baseUrl: baseUrl + '/v1beta/openai',
  }
  await engine.probe(a)
  assert.equal(requests[0].path, '/v1beta/openai/chat/completions')
  assert.equal(requests[0].body.reasoning_effort, 'high')
  assert.equal(engine.getAgent('A').provider, 'mock')
  await assert.rejects(engine.probe({ ...a, model: 'reject' }), /Reasoning settings rejected/)
  const request = turn('local', { method: 'qwen', value: 'enabled' })
  request.agent.model = 'no-tools'
  await adapters.local.run(request)
  for (const { body } of requests.slice(-2))
    assert.deepEqual(body.chat_template_kwargs, { enable_thinking: true })
  assert.equal(requests.at(-1)!.body.tools, undefined)
})

test('reasoning-only API checks the active connection and does not allow other settings to change', async (t) => {
  const { engine } = localEngine(t)
  const server = app(engine).listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.close()
    server.closeAllConnections()
  })
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  engine.port = address.port
  const url = 'http://127.0.0.1:' + engine.port
  const { post } = await authenticated(url)
  const save = (data: object) => post('/api/reasoning', data)
  const agent = engine.configure({ ...engine.getAgent('A'), provider: 'anthropic', model: 'claude-demo' }).a
  assert.equal((await save({ ...agent, model: 'previous', reasoning: null })).status, 400)
  assert.equal(
    (
      await save({
        ...agent,
        key: 'unwanted',
        name: 'Edited',
        reasoning: { method: 'manual', value: 'enabled', budget: 4096 },
      })
    ).status,
    200,
  )
  assert.equal(engine.getAgent('A').reasoning?.budget, 4096)
  assert.equal(engine.getAgent('A').name, 'Atlas')
  assert.equal(engine.store.key('A'), undefined)
})
