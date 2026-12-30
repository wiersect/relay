import { test } from 'node:test'
import assert from 'node:assert/strict'
import { agent } from '../engine/storage.ts'
import { verify } from '../engine/verification.ts'
import { locales, type Locale } from '../i18n/core.ts'
import { mockTurn } from '../providers/mock.ts'

const team = [
  { id: 'A', name: 'Atlas', role: 'Coordinator' },
  { id: 'B', name: 'Nova', role: 'Frontend' },
  { id: 'C', name: 'Finn', role: 'Backend' },
  { id: 'D', name: 'Sage', role: 'Tester', disabled: true },
]
const tasks = [
  { id: 'T1', owner: 'B', status: 'Running', title: 'Interface', batch: 'a' },
  { id: 'T2', owner: 'C', status: 'Failed', title: 'API', batch: 'a' },
  { id: 'T3', owner: 'B', status: 'Blocked', held: true, title: 'Integration', batch: 'a' },
  { id: 'T4', owner: 'D', status: 'Done', title: 'Review', batch: 'b' },
]
function run(brief: string, overrides: Record<string, unknown> = {}, locale: Locale = 'en') {
  const coordinator = !overrides.taskId
  const worker = team[coordinator ? 0 : 1]
  return mockTurn({
    agent: agent(worker.id, { ...worker, provider: 'mock' }, ['mock']),
    prompt: JSON.stringify({
      board: { team, tasks },
      brief,
      locale,
      history: [],
      localFiles: [],
      ...overrides,
    }),
    mcp: { token: 'fixture', coordinator, port: 0 },
    signal: new AbortController().signal,
    system: '',
    budget: 1,
  })
}

test('offline chat proposes worker changes, task handoffs and additional assignments for approval', () => {
  for (const [brief, name, args] of [
    ['/agent off B', 'manage_agent', { action: 'disable', id: 'B' }],
    ['/agent on D', 'manage_agent', { action: 'enable', id: 'D' }],
    ['/agent restart B', 'manage_agent', { action: 'restart', id: 'B' }],
    ['Please restart Nova.', 'manage_agent', { action: 'restart', id: 'B' }],
    ['turn Finn off', 'manage_agent', { action: 'disable', id: 'C' }],
    ['/task withdraw T1', 'manage_task', { action: 'withdraw', id: 'T1', owner: '' }],
    ['/task retry T2', 'manage_task', { action: 'retry', id: 'T2', owner: '' }],
    ['Retry T3', 'manage_task', { action: 'retry', id: 'T3', owner: '' }],
    ['/task reassign T1 C', 'manage_task', { action: 'reassign', id: 'T1', owner: 'C' }],
    ['reassign T1 to Finn', 'manage_task', { action: 'reassign', id: 'T1', owner: 'C' }],
    [
      '/task add T1 C Write a review',
      'add_task',
      { id: 'T1', owner: 'C', title: 'Write a review', details: 'Write a review' },
    ],
  ] as const) {
    const { calls } = run(brief)
    assert.deepEqual(calls?.[0], { name, arguments: args }, brief)
    assert.equal(calls?.[1].name, 'reply')
    assert.match(String(calls?.[1].arguments.text), /approve/)
    assert.equal(calls?.length, 2)
  }
})

test('invalid commands, ambiguous names and failure questions never start a mock build', () => {
  for (const brief of [
    '/agent off A',
    '/agent off D',
    '/agent on B',
    '/task',
    '/task retry T99',
    '/task retry T1',
    '/task add T1 D Review',
    '/task add T1',
    '/task reassign T1 D',
    '/task reassign T1 B',
    'withdraw T4',
    'restart someone',
    'restart Finn',
    'Why did the build fail?',
  ]) {
    const turn = run(brief)
    assert.ok(turn.text, brief)
    assert.equal(turn.calls, undefined, brief)
  }
  const ambiguous = [...team, { id: 'E', name: 'Nova', role: 'Reviewer' }]
  assert.equal(run('restart Nova', { board: { team: ambiguous, tasks } }).calls, undefined)
})

test('status explains recovery in all locales and planning skips disabled workers', () => {
  const plan = run('Build a notes app').calls?.[0]
  const workers = plan?.arguments.tasks as { owner: string }[]
  assert.deepEqual(
    workers.map((t) => t.owner),
    ['B', 'C', 'B'],
  )
  const offline = team.map((a) => ({ ...a, disabled: a.id !== 'A' }))
  const board = {
    team: offline,
    tasks: [...tasks, { id: 'T5', owner: 'C', status: 'Pending', retryAt: 123, title: 'Review' }],
  }
  const responses = new Set()
  for (const locale of locales) {
    const { text } = run('Progress?', { board }, locale)
    assert.ok(text && text.includes('/agent on B'))
    assert.ok(text.includes('T2') && text.includes('T5'))
    responses.add(text)
    assert.equal(run('Build a notes app', { board }, locale).calls, undefined)
    assert.equal(run('/agent on B', { board }, locale).calls?.[0].name, 'manage_agent')
  }
  assert.equal(responses.size, locales.length)
})

test('a mock follow-up preserves its prerequisite and writes a separate verifiable report after reassignment', () => {
  const board = {
    team,
    tasks: [
      ...tasks.slice(0, 3),
      { id: 'T5', owner: 'C', batch: 'a', title: 'Write a report', followUp: true },
    ],
  }
  const followUp = run('Build a habit tracker', {
    board,
    taskId: 'T5',
    contract: 'GET /api/items',
    localFiles: ['index.html', 'review-T5.md'],
  })
  const file = followUp.calls?.[0]
  assert.equal(file?.name, 'write_file')
  assert.equal(file?.arguments.path, 'review-T5-2.md')
  const content = String(file?.arguments.content)
  assert.match(content, /GET \/api\/items/)
  assert.match(content, /index.html/)
  assert.ok(verify({ 'review-T5-2.md': content }, ['review-T5-2.md']).length)
  assert.equal(followUp.calls?.[1].name, 'finish')
  const integration = run('Build a habit tracker', {
    board,
    taskId: 'T3',
    history: [
      'notes → prepared',
      'read_file app.mjs → PUT /api/items',
      'read_file index.html → PUT /api/items',
    ],
  })
  assert.equal(integration.calls?.[0].arguments.path, 'README.md')
  const transferred = run('Build a habit tracker', {
    board: { team, tasks: board.tasks.map((t) => ({ ...t, owner: 'C' })) },
    taskId: 'T1',
    history: ['notes → prepared'],
  })
  assert.equal(transferred.calls?.[0].arguments.path, 'index.html')
})
