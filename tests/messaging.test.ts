import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { Engine } from '../engine/engine.ts'
import type { ResponseTurn, Turn } from '../engine/types.ts'

const plan = {
  name: 'plan',
  arguments: {
    contract: 'GET /items returns a list',
    tasks: [{ owner: 'B', title: 'Client', details: 'Export the endpoint', dependencies: [] }],
  },
}
const reply = { name: 'reply', arguments: { text: 'Assigned the client to B.' } }
const write = {
  name: 'write_file',
  arguments: { path: 'client.js', content: 'export const url = "/items"' },
}
const finish = { name: 'finish', arguments: { summary: 'Exported the endpoint' } }

async function runBuild(t: TestContext, run: (turn: Turn, engine: Engine) => Promise<ResponseTurn>) {
  const dir = mkdtempSync(join(tmpdir(), 'relay-messaging-'))
  const engine: Engine = new Engine(dir, { mock: { run: (turn) => run(turn, engine) } })
  t.after(() => {
    engine.close()
    rmSync(dir, { recursive: true, force: true })
  })
  engine.chat('Build a client')
  const deadline = Date.now() + 5000
  while (engine.live.size) {
    if (Date.now() > deadline) assert.fail('Agents did not finish')
    await delay(5)
  }
  const state = engine.board()
  assert.deepEqual(
    state.chat.filter((m) => m.from === 'A').map((m) => m.text),
    [reply.arguments.text],
  )
  assert.equal(state.tasks.length, 1)
  return engine
}

test('ask_help gets one read-only reply, records both messages and charges the requesting task', async (t) => {
  const question = 'Which endpoint should the client use?'
  const answer = 'Use GET /items.'
  let consultations = 0
  let implementations = 0
  const engine = await runBuild(t, async (turn) => {
    if (turn.agent.id === 'A') return { calls: [plan, reply] }
    if (turn.agent.id === 'C') {
      consultations++
      assert.match(turn.system, /advice/i)
      assert.ok(turn.prompt.includes(question))
      assert.equal(turn.mcp.token, '')
      return { text: answer, usage: { input: 31, output: 7, cost: 0.25 } }
    }
    if (turn.system.includes('Review the proposed')) return { text: 'AGREE' }
    if (++implementations === 1)
      return { calls: [{ name: 'ask_help', arguments: { to: 'C', text: question } }] }
    const prompt = JSON.parse(turn.prompt)
    assert.ok(prompt.history.some((s: string) => s.includes(answer)))
    assert.ok(prompt.inbox.some((m: { text: string }) => m.text.includes(answer)))
    return { calls: [write, finish] }
  })
  const {
    tasks: [task],
    messages,
    usage,
  } = engine.board()
  assert.equal(task.status, 'Done', task.error)
  assert.equal(consultations, 1)
  assert.equal(implementations, 2)
  assert.deepEqual(
    messages.map((m) => [m.from, m.to]),
    [
      ['B', 'C'],
      ['C', 'B'],
    ],
  )
  assert.ok(messages[0].text.includes(question))
  assert.ok(messages[1].text.includes(answer))
  assert.equal(task.steps, 7) // contract, two worker turns, help tool, advice turn, write, finish
  assert.equal(task.cost, 0.25)
  assert.equal(usage.B.cost, 0)
  assert.deepEqual(usage.C, { input: 31, output: 7, cost: 0.25 })

  engine.close()
  const restored = new Engine(engine.store.dir, engine.adapters)
  try {
    assert.deepEqual(restored.inbox('B'), [messages[1]])
    assert.deepEqual(restored.inbox('C'), [messages[0]])
  } finally {
    restored.close()
  }
})

test('the requesting task fails if advice exceeds its remaining budget', async (t) => {
  const engine = await runBuild(t, async (turn) => {
    if (turn.agent.id === 'A') return { calls: [plan, reply] }
    if (turn.agent.id === 'C') {
      assert.equal(turn.budget, 0.5)
      return { text: 'Use /items.', usage: { cost: 0.75 } }
    }
    if (turn.system.includes('Review the proposed')) return { text: 'AGREE' }
    return {
      usage: { cost: 1.5 },
      calls: [{ name: 'ask_help', arguments: { to: 'C', text: 'Which path?' } }, write, finish],
    }
  })
  const {
    tasks: [task],
    usage,
    files,
  } = engine.board()
  assert.equal(task.status, 'Failed')
  assert.match(task.error ?? '', /cost|budget/i)
  assert.equal(task.cost, 2.25)
  assert.equal(usage.C.cost, 0.75)
  assert.deepEqual(files, [])
})

test('CLI sessions enforce roles and prevent duplicate plans, replies, submissions and reuse', async (t) => {
  const tokens: string[] = []
  const turns: string[] = []
  const engine = await runBuild(t, async (turn, active) => {
    const { coordinator, token } = turn.mcp
    turns.push(turn.agent.id)
    if (turn.system.includes('Review the proposed')) {
      assert.equal(token, '')
      return { text: 'AGREE' }
    }
    assert.ok(token)
    tokens.push(token)
    if (coordinator) {
      await assert.rejects(active.mcp(token, write), /role/)
      await active.mcp(token, plan)
      await assert.rejects(active.mcp(token, plan), /already planned/i)
      await active.mcp(token, reply)
      await assert.rejects(active.mcp(token, reply), /finished/)
    } else {
      await assert.rejects(active.mcp(token, reply), /role/)
      await assert.rejects(active.mcp(token, plan), /role/)
      await active.mcp(token, write)
      await active.mcp(token, finish)
      await assert.rejects(active.mcp(token, finish), /finished/)
    }
    return {} // The CLI already replied or submitted through MCP.
  })
  const [task] = engine.board().tasks
  assert.equal(task.status, 'Done', task.error)
  assert.deepEqual(engine.s.project, { 'client.js': write.arguments.content })
  assert.deepEqual(turns, ['A', 'B', 'B'])
  assert.equal(new Set(tokens).size, 2)
  for (const token of tokens) {
    await assert.rejects(engine.mcp(token, { name: 'board', arguments: {} }), /expired/)
  }
})
