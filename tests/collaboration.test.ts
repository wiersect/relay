import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as wait } from 'node:timers/promises'
import { Engine } from '../engine/engine.ts'
import { mockTurn } from '../providers/mock.ts'
import type { Adapter, Call, Mail, ResponseTurn, Turn } from '../engine/types.ts'
import { locales } from '../i18n/core.ts'

function project(t: TestContext, run: Adapter['run']) {
  const dir = mkdtempSync(join(tmpdir(), 'relay-team-'))
  const open = () => new Engine(dir, { mock: { run, acceptsKey: true } })
  let engine = open()
  t.after(() => {
    engine.close()
    rmSync(dir, { recursive: true, force: true })
  })
  return {
    engine,
    restart() {
      engine.close()
      engine = open()
      engine.tick()
      return engine
    },
  }
}
async function until(test: () => boolean) {
  const deadline = Date.now() + 6000
  while (!test()) {
    if (Date.now() > deadline) assert.fail('Check timed out: ' + String(test))
    await wait(5)
  }
}
async function settle(e: Engine) {
  await until(() => e.live.size === 0)
}
function file(path: string, content: string): ResponseTurn {
  return {
    calls: [
      { name: 'write_file', arguments: { path, content } },
      { name: 'finish', arguments: { summary: 'Submitted ' + path } },
    ],
  }
}
function twoWorkers(run: (turn: Turn) => Promise<ResponseTurn>): Adapter['run'] {
  return async (turn) => {
    if (turn.agent.id === 'A')
      return {
        calls: [
          {
            name: 'plan',
            arguments: {
              contract: 'GET /items returns a list',
              tasks: [
                { title: 'Client', details: 'Write ui.js', dependencies: [], owner: 'B' },
                { title: 'Review', details: 'Review UI', dependencies: [0], owner: 'C' },
              ],
            },
          },
          { name: 'reply', arguments: { text: 'Assigned' } },
        ],
      }
    if (turn.system.startsWith('Review the proposed')) return { text: 'AGREE' }
    return run(turn)
  }
}
const good = file('ui.js', 'export const path = "/items"')
const bad = file('ui.js', 'const broken = ;')
const report = file('review.md', '# Checked')
const ask: Call = { name: 'ask_help', arguments: { to: 'C', text: 'Which route?' } }

test('built-in team consults, uses advice and automatically passes verified files in every locale', async (t) => {
  for (const locale of locales) {
    const { engine: e } = project(t, async (turn) => mockTurn(turn))
    e.chat('Build a habit tracker', locale)
    await settle(e)
    assert.equal(e.s.tasks.length, 3)
    assert.ok(
      e.s.tasks.every((t) => t.status === 'Done'),
      locale,
    )
    const messages = e.board().messages
    assert.deepEqual(
      messages.map((m) => m.kind),
      ['question', 'answer', 'handoff'],
      locale,
    )
    const [question, answer, handoff] = messages
    assert.equal(question.thread, answer.thread)
    assert.equal(question.task, 'T1')
    assert.match(answer.text, /PUT\s+\/api\/items/)
    assert.ok(
      e.s.tasks[0].progress.some((n) => n.includes('PUT /api/items')),
      locale,
    )
    assert.deepEqual([handoff.from, handoff.to, handoff.task, handoff.related], ['C', 'B', 'T2', 'T3'])
    assert.ok(handoff.text.includes('app.mjs'))
    const digest = {
      en: 'What are the agents discussing?',
      id: 'Apa yang sedang dibahas tim?',
      th: 'ทีมคุยอะไรกันอยู่?',
      'zh-CN': '团队在讨论什么？',
      fr: 'De quoi discute l’équipe ?',
      ms: 'Apa yang pasukan bincangkan?',
    }
    e.chat(digest[locale], locale)
    await settle(e)
    assert.equal(e.s.tasks.length, 3)
    assert.match(e.s.chat.at(-1)!.text, /Finn → Nova/)
  }
})
test('mock backend consultation is skipped when a different provider would be charged', async (t) => {
  const { engine: e } = project(t, async (turn) => mockTurn(turn))
  let calls = 0
  e.adapters.paid = {
    async run(turn) {
      if (JSON.parse(turn.prompt).question) calls++
      return mockTurn(turn)
    },
  }
  e.configure({ ...e.getAgent('C'), provider: 'paid' })
  e.chat('Build a notes app')
  await settle(e)
  assert.equal(calls, 0)
  assert.ok(e.s.tasks.every((t) => t.status === 'Done'))
  assert.ok(e.s.messages.some((m) => m.kind === 'message' && m.to === 'C'))
})
test('one repair uses read-only peer advice and the existing private draft, with no premature publication', async (t) => {
  let seen = 0,
    reviews = 0,
    handoff = false
  const { engine: e } = project(
    t,
    twoWorkers(async (turn) => {
      const input = JSON.parse(turn.prompt)
      if (input.question) {
        reviews++
        assert.equal(turn.agent.id, 'C')
        assert.equal(turn.mcp.token, '')
        assert.equal(input.taskId, 'T1')
        assert.match(input.question, /ui\.js/)
        assert.deepEqual(e.s.project, {})
        assert.equal(input.board.recentMessages, undefined)
        return { text: 'Replace the invalid assignment.', usage: { cost: 0.15 } }
      }
      if (turn.agent.id === 'C') {
        handoff = input.inbox.some(
          (m: Mail) =>
            m.kind === 'handoff' && m.task === 'T1' && m.related === 'T2' && m.text.includes('ui.js'),
        )
        return report
      }
      if (++seen === 1) return bad
      assert.deepEqual(input.changed, ['ui.js'])
      assert.match(input.repair.error, /ui\.js/)
      assert.match(input.repair.advice, /invalid assignment/)
      assert.equal(e.s.tasks[0].attempt, 1)
      assert.deepEqual(e.s.project, {})
      return good
    }),
  )
  assert.equal(!!e.board().autoRepair, false)
  assert.throws(() => e.setAutoRepair('true'))
  e.setAutoRepair(true)
  e.chat('Build')
  await settle(e)
  assert.equal(seen, 2)
  assert.equal(reviews, 1)
  assert.equal(handoff, true)
  assert.deepEqual(
    e.s.tasks.map((t) => t.status),
    ['Done', 'Done'],
  )
  assert.equal(e.s.tasks[0].cost, 0.15)
  assert.equal(e.s.tasks[0].steps, 8)
  assert.deepEqual(
    e.s.messages.map((m) => m.kind),
    ['repair', 'answer', 'handoff'],
  )
  assert.equal(e.s.messages[0].thread, e.s.messages[1].thread)
  assert.deepEqual(e.s.project, { 'ui.js': 'export const path = "/items"', 'review.md': '# Checked' })
})
test('no repair by default, on exhausted steps, or when a build command needs approval', async (t) => {
  for (const mode of ['off', 'no steps', 'external check']) {
    let calls = 0
    const { engine: e } = project(
      t,
      twoWorkers(async () => {
        calls++
        return mode === 'external check' ? file('tool.py', 'print(1)') : bad
      }),
    )
    if (mode !== 'off') e.setAutoRepair(true)
    if (mode === 'no steps') e.control('limits', undefined, { maxSteps: 6, maxCost: 1 })
    e.chat('Build')
    await settle(e)
    assert.equal(calls, 1, mode)
    assert.deepEqual(
      e.s.tasks.map((t) => t.status),
      ['Failed', 'Blocked'],
    )
    assert.deepEqual(
      e.s.messages.map((m) => m.kind),
      ['alert'],
    )
    assert.equal(e.s.messages[0].to, 'A')
    assert.equal(e.s.messages[0].text, e.s.tasks[0].error)
    assert.deepEqual(e.s.project, {})
  }
})
test('a repeated failure stops after one repair and never hands off an invalid draft', async (t) => {
  let seen = 0
  const { engine: e } = project(
    t,
    twoWorkers(async (turn) => {
      if (JSON.parse(turn.prompt).question) throw Error('Offline')
      seen++
      return bad
    }),
  )
  e.setAutoRepair(true)
  e.chat('Build')
  await settle(e)
  assert.equal(seen, 2)
  assert.deepEqual(
    e.s.tasks.map((t) => t.status),
    ['Failed', 'Blocked'],
  )
  assert.deepEqual(
    e.s.messages.map((m) => m.kind),
    ['repair', 'unavailable', 'alert'],
  )
  assert.deepEqual(e.s.project, {})
})
test('loss of a helper does not drop the requesting task, and advice cannot execute a tool', async (t) => {
  let seen = 0
  const { engine: e } = project(
    t,
    twoWorkers(async (turn) => {
      const input = JSON.parse(turn.prompt)
      if (input.question) return { calls: [{ name: 'shell', arguments: { command: 'echo test' } }] }
      if (turn.agent.id === 'C') return report
      if (!seen++) return { calls: [ask] }
      assert.ok(input.inbox.some((m: Mail) => m.kind === 'unavailable'))
      return good
    }),
  )
  e.chat('Build')
  await settle(e)
  assert.ok(e.s.tasks.every((t) => t.status === 'Done'))
  assert.deepEqual(
    e.s.messages.map((m) => m.kind),
    ['question', 'unavailable', 'handoff'],
  )
  assert.equal(e.s.approvals.length, 0)
})
test('a restart during a review restores the draft without charging for a second consultation', async (t) => {
  let reviews = 0
  const f = project(
    t,
    twoWorkers(async (turn) => {
      const input = JSON.parse(turn.prompt)
      if (input.question) {
        reviews++
        return new Promise(() => {})
      }
      if (turn.agent.id === 'C') return report
      return input.repair ? good : bad
    }),
  )
  f.engine.setAutoRepair(true)
  f.engine.chat('Build')
  await until(() => reviews === 1)
  const e = f.restart()
  await settle(e)
  assert.equal(e.s.autoRepair, true)
  assert.equal(reviews, 1)
  assert.ok(e.s.tasks.every((t) => t.status === 'Done'))
  assert.equal(e.s.messages.filter((m) => m.kind === 'repair').length, 1)
})
test('a paused repair remains dormant and can be canceled before it incurs another request', async (t) => {
  let requests = 0
  const { engine: e } = project(
    t,
    twoWorkers(async () => {
      requests++
      return bad
    }),
  )
  e.setAutoRepair(true)
  const pause = () => {
    if (e.s.jobs.T1?.repair) {
      e.off('change', pause)
      e.control('pause')
    }
  }
  e.on('change', pause)
  e.chat('Build')
  await settle(e)
  assert.equal(e.s.paused, true)
  assert.equal(requests, 1)
  e.setAutoRepair(false)
  e.control('resume')
  await settle(e)
  assert.equal(requests, 1)
  assert.equal(e.s.tasks[0].status, 'Failed')
})
test('unrelated builds do not populate a worker inbox and messages redact known credentials', async (t) => {
  const { engine: e } = project(
    t,
    twoWorkers(async (turn) => (turn.agent.id === 'B' ? good : report)),
  )
  e.configure({ ...e.getAgent('B'), key: 'mock-secret-credential' })
  e.chat('First')
  await settle(e)
  e.deliver('C', 'B', 'A private mock-secret-credential note', 'T1')
  e.chat('Second')
  await settle(e)
  assert.ok(e.inbox('B', e.s.tasks[0]).some((m) => m.text.includes('[redacted]')))
  assert.ok(!e.inbox('B', e.s.tasks[2]).some((m) => m.task === 'T1'))
  assert.ok(!JSON.stringify(e.board()).includes('mock-secret-credential'))
  assert.equal(e.summary().recentMessages, undefined)
  assert.ok(e.summary(true).recentMessages?.length)
})

test('a repair consultation cannot spend past the task limit or reveal unverified files to a dependent', async (t) => {
  let ownerCalls = 0
  const { engine: e } = project(
    t,
    twoWorkers(async (turn) => {
      if (JSON.parse(turn.prompt).question) {
        assert.equal(turn.budget, 0.5)
        return { text: 'Try another declaration.', usage: { cost: 0.7 } }
      }
      ownerCalls++
      return { ...bad, usage: { cost: 1.5 } }
    }),
  )
  e.setAutoRepair(true)
  e.chat('Build')
  await settle(e)
  assert.equal(ownerCalls, 1)
  assert.equal(e.s.tasks[0].status, 'Failed')
  assert.match(e.s.tasks[0].error ?? '', /cost limit/i)
  assert.equal(e.s.tasks[1].status, 'Blocked')
  assert.deepEqual(e.s.project, {})
  assert.deepEqual(
    e.s.messages.map((m) => m.kind),
    ['repair', 'unavailable', 'alert'],
  )
})
test('a failed help request is visible after restart without a second model invocation', async (t) => {
  let n = 0
  const f = project(
    t,
    twoWorkers(async (turn) => {
      const input = JSON.parse(turn.prompt)
      if (input.question) {
        n++
        throw Error('unreachable')
      }
      if (turn.agent.id === 'C') return report
      if (!input.history.length) return { calls: [ask] }
      return good
    }),
  )
  f.engine.chat('Build')
  await settle(f.engine)
  assert.equal(n, 1)
  const e = f.restart()
  assert.equal(e.s.messages[0].thread, e.s.messages[1].thread)
  assert.deepEqual(
    e.s.messages.map((m) => m.kind),
    ['question', 'unavailable', 'handoff'],
  )
  assert.deepEqual(
    e.s.tasks.map((t) => t.status),
    ['Done', 'Done'],
  )
  assert.equal(n, 1)
})
