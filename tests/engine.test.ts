import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import { Engine } from '../engine/engine.ts'
import type { Adapter, ResponseTurn, Turn } from '../engine/types.ts'

const contract = 'GET /items returns a JSON array of strings'
const task = (owner: string, dependencies: number[] = []) => ({
  owner,
  title: 'Implement ' + owner,
  details: 'Write ' + owner + '.js',
  dependencies,
})
const build = (id: string, content = 'export const items = []') => ({
  calls: [
    { name: 'write_file', arguments: { path: id + '.js', content } },
    { name: 'finish', arguments: { summary: 'Implemented ' + id } },
  ],
})

function fixture(
  t: TestContext,
  work: (turn: Turn) => ResponseTurn | Promise<ResponseTurn>,
  tasks = [task('B')],
  review: Adapter['run'] = async () => ({ text: 'AGREE' }),
) {
  const dir = mkdtempSync(join(tmpdir(), 'relay-engine-'))
  const mock: Adapter = {
    async run(turn) {
      const prompt = JSON.parse(turn.prompt)
      if (turn.agent.id === 'A') {
        if (prompt.brief === 'Progress?')
          return { text: prompt.board.tasks.map((item: { status: string }) => item.status).join(', ') }
        if (prompt.planSubmitted) return { text: 'Assigned' }
        return { calls: [{ name: 'plan', arguments: { contract, tasks } }] }
      }
      if (turn.system.includes('Review the proposed')) return review(turn)
      return work(turn)
    },
  }
  let engine = new Engine(dir, { mock })
  t.after(() => {
    engine.close()
    rmSync(dir, { recursive: true, force: true })
  })
  engine.chat('Build a list')
  return {
    engine,
    restart() {
      engine.close()
      engine = new Engine(dir, { mock })
      engine.tick()
      return engine
    },
  }
}

// Wait for a state transition, not a guessed duration of a model turn.
async function until(condition: () => boolean) {
  const end = Date.now() + 5000
  while (!condition()) {
    if (Date.now() > end) assert.fail('Timed out waiting for ' + condition)
    await delay(5)
  }
}

test('all workers agree before parallel writes and chat stays responsive', async (t) => {
  const agreed: string[] = []
  const running: string[] = []
  let release!: () => void
  const hold = new Promise<void>((resolve) => {
    release = resolve
  })
  t.after(release)
  const { engine } = fixture(
    t,
    async (turn) => {
      assert.deepEqual([...agreed].sort(), ['B', 'C'])
      running.push(turn.agent.id)
      await hold
      return build(turn.agent.id)
    },
    [task('B'), task('C')],
    async (turn) => {
      assert.equal(JSON.parse(turn.prompt).contract, contract)
      if (turn.agent.id === 'C') await delay(20)
      agreed.push(turn.agent.id)
      return { text: 'AGREE' }
    },
  )
  await until(() => running.length === 2)
  const query = engine.chat('Progress?')
  await until(() => engine.board().chat.some((m) => m.replyTo === query && m.text === 'Running, Running'))
  assert.deepEqual(engine.board().files, [])
  release()
  await until(() => engine.board().tasks.every((item) => item.status === 'Done'))
  assert.deepEqual(engine.board().files, ['B.js', 'C.js'])
  assert.ok(engine.board().tasks.every((item) => item.checks.length > 0))
})

test('invalid code fails verification and blocks dependents until a successful retry', async (t) => {
  let bad = true
  const { engine } = fixture(t, (turn) => build(turn.agent.id, bad ? 'const =' : undefined), [
    task('B'),
    task('C', [0]),
  ])
  await until(
    () => engine.board().tasks[0]?.status === 'Failed' && engine.board().tasks[1]?.status === 'Blocked',
  )
  const [first, next] = engine.board().tasks
  assert.deepEqual(next.dependencies, [first.id])
  assert.match(first.error ?? '', /B\.js/)
  assert.deepEqual(engine.s.project, {})
  bad = false
  engine.control('retry', first.id)
  await until(() => engine.board().tasks[1].status === 'Done')
  assert.equal(engine.board().tasks[0].attempt, 2)
  assert.deepEqual(engine.board().files, ['B.js', 'C.js'])
})

test('over-budget turns cannot publish changes', async (t) => {
  const { engine } = fixture(t, () => ({ ...build('B'), usage: { input: 10, output: 5, cost: 3 } }))
  await until(() => engine.board().tasks[0]?.status === 'Failed')
  assert.match(engine.board().tasks[0].error ?? '', /cost|budget/i)
  assert.deepEqual(engine.board().files, [])
  assert.ok(engine.board().usage.B.cost >= 3)
})

test('a pending command survives restart and rejection prevents publishing', async (t) => {
  const { engine, restart } = fixture(t, () => ({
    calls: [{ name: 'shell', arguments: { command: 'node --version' } }, ...build('B').calls],
  }))
  await until(() => engine.board().approvals.length === 1)
  const [approval] = engine.board().approvals
  const restored = restart()
  await until(() => restored.board().tasks[0]?.status === 'Running')
  assert.deepEqual(restored.board().approvals, [approval])
  restored.approve(approval.id, false)
  await until(() => restored.board().tasks[0]?.status === 'Failed')
  assert.match(restored.board().tasks[0].error ?? '', /reject|denied/i)
  assert.equal(restored.board().approvals.length, 0)
  assert.deepEqual(restored.board().files, [])
  assert.equal(restored.board().chat[0].text, 'Build a list')
})

test('one rejected contract prevents implementation across the batch', async (t) => {
  let calls = 0
  const { engine } = fixture(
    t,
    () => {
      calls++
      return build('B')
    },
    [task('B'), task('C')],
    async (turn) => ({ text: turn.agent.id === 'C' ? 'DISAGREE: use /tasks' : 'AGREE' }),
  )
  await until(
    () => engine.board().tasks[1]?.status === 'Failed' && engine.board().tasks[0]?.status === 'Blocked',
  )
  assert.match(engine.board().tasks[1].error ?? '', /DISAGREE/)
  assert.equal(calls, 0)
})

test('the step limit terminates workers that never submit', async (t) => {
  const { engine } = fixture(t, () => ({ text: 'Working' }))
  engine.control('limits', undefined, { maxSteps: 5, maxCost: 2 })
  await until(() => engine.board().tasks[0]?.status === 'Failed')
  assert.match(engine.board().tasks[0].error ?? '', /step limit/i)
  assert.equal(engine.board().tasks[0].steps, 5)
})

test('parallel writers cannot overwrite each other and retry starts on the merged tree', async (t) => {
  let count = 0
  const { engine } = fixture(t, () => build('shared', 'export const revision = ' + ++count), [
    task('B'),
    task('C'),
  ])
  await until(() => engine.live.size === 0)
  const failed = engine.s.tasks.find((t) => t.status === 'Failed')
  assert.ok(failed)
  assert.match(failed.error ?? '', /Concurrent changes/)
  assert.equal(engine.s.project['shared.js'], 'export const revision = 1')
  engine.control('retry', failed.id)
  await until(() => engine.live.size === 0)
  assert.ok(engine.s.tasks.every((t) => t.status === 'Done'))
  assert.equal(engine.s.previous['shared.js'], 'export const revision = 1')
  assert.equal(engine.s.project['shared.js'], 'export const revision = 3')
})

test('paused queues persist and the Coordinator can answer before workers resume', async (t) => {
  let count = 0
  const { engine, restart } = fixture(t, () => {
    count++
    return build('B')
  })
  engine.control('pause')
  await until(() => engine.s.chat.length === 2)
  const next = restart()
  assert.equal(next.s.paused, true)
  next.chat('Progress?')
  await until(() => next.s.chat.length === 4)
  assert.equal(next.s.chat.at(-1)?.text, 'Pending')
  assert.equal(count, 0)
  next.control('resume')
  await until(() => next.s.tasks[0].status === 'Done')
  assert.equal(count, 1)
})

test('stop cancels an active model turn and does not publish late results', async (t) => {
  let entered = false,
    canceled = false
  const { engine } = fixture(t, async (turn) => {
    entered = true
    await new Promise<void>((resolve) =>
      turn.signal.addEventListener('abort', () => {
        canceled = true
        resolve()
      }),
    )
    return build('B')
  })
  await until(() => entered)
  engine.control('stop')
  await until(() => engine.live.size === 0)
  assert.equal(canceled, true)
  assert.equal(engine.s.tasks[0].status, 'Failed')
  assert.deepEqual(engine.s.project, {})
})

test('a plan containing a dependency cycle inserts no tasks', async (t) => {
  const { engine } = fixture(t, () => build('B'), [task('B', [1]), task('C', [0])])
  await until(() => engine.live.size === 0)
  assert.deepEqual(engine.s.tasks, [])
  assert.match(engine.s.chat.at(-1)?.text ?? '', /Circular/)
})

test('agent IDs extend past Z and an edited key survives restart without entering the public state', async (t) => {
  const { engine, restart } = fixture(t, () => build('B'))
  await until(() => engine.live.size === 0)
  const agent = { name: 'Team member', role: 'Reviewer', provider: 'mock', model: 'demo' }
  for (let i = 0; i < 25; i++) engine.configure(agent)
  assert.equal(engine.s.agents.at(-1)?.id, 'AB')
  engine.remove('AA')
  engine.adapters.mock.acceptsKey = true
  engine.configure({ ...agent, id: 'AB', key: 'example-test-key' })
  const restored = restart()
  assert.equal(restored.store.key('AB'), 'example-test-key')
  assert.ok(restored.getAgent('AB').hasKey)
  assert.equal(JSON.stringify(restored.board()).includes('example-test-key'), false)
  restored.remove('AB')
  assert.equal(restored.store.key('AB'), undefined)
})
