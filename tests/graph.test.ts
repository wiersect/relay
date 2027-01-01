import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Agent, Chat, Task } from '../engine/types.ts'
import { buildGraph } from '../web/graph/layout.ts'

const agents: Agent[] = ['Atlas', 'Nova', 'Finn'].map((name, i) => ({
  name,
  id: 'ABC'[i],
  role: ['Coordinator', 'Frontend', 'Backend'][i],
  provider: 'mock',
  model: 'demo',
  baseUrl: '',
  hasKey: false,
  inputRate: 0,
  outputRate: 0,
}))
const chat: Chat[] = [
  { id: 'first', text: 'Build a gallery', from: 'user', at: 1 },
  { id: 'second', text: 'Add captions', from: 'user', at: 2 },
]
function task(id: string, title: string, owner: string, batch: string, dependencies: string[] = []): Task {
  return {
    id,
    title,
    owner,
    batch,
    dependencies,
    details: title,
    contract: 'GET /photos',
    status: 'Done',
    progress: [],
    steps: 3,
    cost: 0,
    attempt: 1,
    checks: ['Transpiled'],
    files: [id + '.js', id + '.md'],
    created: 1,
    updated: 2,
  }
}
const tasks = [
  task('T1', 'Gallery UI', 'B', 'first'),
  task('T2', 'Photo API', 'C', 'first'),
  task('T3', 'Integrate photos', 'B', 'first', ['T1', 'T2']),
  task('T4', 'Caption editor', 'B', 'second'),
]

function checkLayout(graph: ReturnType<typeof buildGraph>) {
  const { nodes, edges, width, height } = graph
  assert.ok(Number.isFinite(width) && Number.isFinite(height))
  const ids = new Set(nodes.map((node) => node.id))
  assert.equal(ids.size, nodes.length, 'Node IDs must be unique')
  for (const [i, a] of nodes.entries()) {
    assert.ok(
      a.x >= 0 && a.x + 206 <= width && a.y >= 0 && a.y + 90 <= height,
      a.id + ' falls outside the canvas',
    )
    for (const b of nodes.slice(i + 1)) {
      assert.ok(Math.abs(a.x - b.x) >= 206 || Math.abs(a.y - b.y) >= 90, a.id + ' overlaps ' + b.id)
    }
  }
  for (const edge of edges) {
    assert.ok(ids.has(edge.from) && ids.has(edge.to), 'Dangling edge ' + edge.from + ' → ' + edge.to)
  }
}

test('the team remains visible before the first goal', () => {
  const graph = buildGraph({ agents, tasks: [], chat: [] })
  checkLayout(graph)
  for (const agent of agents)
    assert.ok(
      graph.nodes.some((n) => n.title.includes(agent.name)),
      agent.name,
    )
  assert.equal(graph.nodes.filter((n) => n.kind === 'Task').length, 0)
})

test('the combined graph connects both verified prerequisites to their dependent task', () => {
  const graph = buildGraph({ agents, tasks, chat })
  checkLayout(graph)
  for (const agent of agents) {
    assert.ok(
      graph.nodes.some((n) => n.title.includes(agent.name) || n.sub.includes(agent.name)),
      agent.name,
    )
  }
  for (const item of tasks) {
    const node = graph.nodes.find((n) => n.kind === 'Task' && n.id === item.id)
    assert.ok(node?.title.includes(item.title), item.title)
    const outputs = graph.edges.filter((e) => e.kind === 'produces' && e.from === item.id)
    assert.deepEqual(
      outputs.map((e) => graph.nodes.find((n) => n.id === e.to)?.title).sort(),
      [...item.files].sort(),
    )
  }
  const links = graph.edges
    .filter((e) => e.kind === 'depends on')
    .map((e) => [e.from, e.to])
    .sort()
  assert.deepEqual(links, [
    ['verify:T1', 'T3'],
    ['verify:T2', 'T3'],
  ])
})

test('filtering by batch keeps only the chosen goal’s tasks and verification nodes', () => {
  for (const { id } of chat) {
    const graph = buildGraph({ agents, tasks, chat }, id)
    checkLayout(graph)
    const selected = tasks.filter((t) => t.batch === id).map((t) => t.id)
    assert.deepEqual(
      graph.nodes.filter((n) => n.kind === 'Goal').map((n) => n.id),
      [id],
    )
    assert.deepEqual(
      graph.nodes
        .filter((n) => n.kind === 'Task')
        .map((n) => n.id)
        .sort(),
      selected,
    )
    for (const item of tasks) {
      assert.equal(
        graph.nodes.some((n) => n.id === 'verify:' + item.id),
        item.batch === id,
      )
    }
  }
})

test('manual assignments can depend on another plan without breaking the filtered graph', () => {
  const linked = tasks.map((row) => (row.id === 'T4' ? { ...row, dependencies: ['T1', 'T3'] } : row))
  const board = { agents, chat, tasks: linked }
  const graph = buildGraph(board)
  checkLayout(graph)
  const node = graph.nodes.find((n) => n.id === 'T4')!
  for (const id of ['T1', 'T3']) {
    const check = graph.nodes.find((n) => n.id === 'verify:' + id)!
    assert.ok(check.x < node.x)
    assert.ok(graph.edges.some((e) => e.kind === 'depends on' && e.from === check.id && e.to === node.id))
  }
  const filtered = buildGraph(board, 'second')
  checkLayout(filtered)
  assert.deepEqual(
    filtered.nodes.filter((n) => n.kind === 'Task').map((n) => n.id),
    ['T4'],
  )
})
