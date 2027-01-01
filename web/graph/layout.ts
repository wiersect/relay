import { translator, type Translate } from '../../i18n/core.ts'
import type { Board, Task } from '../../engine/types.ts'
export const card = { w: 206, h: 90 }
export const colors = {
  Goal: '#23ba9e',
  Contract: '#9575f6',
  Agent: '#518eff',
  Task: '#e69829',
  File: '#2ab6d0',
  Check: '#43bc78',
  Failure: '#ef5b74',
}
export const links = {
  plans: '#25bc9b',
  assigns: '#6087fa',
  'depends on': '#ac86fb',
  produces: '#e8a241',
  verifies: '#43bc78',
}
export type Vertex = {
  id: string
  kind: keyof typeof colors
  title: string
  sub: string
  x: number
  y: number
  task?: string
  owner?: string
}
export type Edge = { from: string; to: string; kind: keyof typeof links }
type Input = Pick<Board, 'tasks' | 'agents' | 'chat'>

type Text = { t: Translate; role: (value: string) => string; event: (value: string) => string }
const english: Text = { t: translator({}, 'en'), role: (value) => value, event: (value) => value }
export function buildGraph(board: Input, filter = '', { t: tr, role, event }: Text = english) {
  const nodes: Vertex[] = [],
    edges: Edge[] = []
  let offset = 0
  function put(
    id: string,
    kind: Vertex['kind'],
    col: number,
    row: number,
    title: string,
    sub: string,
    task?: string,
    owner?: string,
  ) {
    nodes.push({ id, kind, x: col * 285, y: offset + row * 124, title, sub, task, owner })
  }
  function edge(from: string, to: string, kind: Edge['kind']) {
    edges.push({ from, to, kind })
  }
  const agent = (id: string) => board.agents.find((a) => a.id === id)
  const groups = new Map<string, Task[]>()
  for (const task of board.tasks) {
    if (filter && task.batch !== filter) continue
    if (!groups.has(task.batch)) groups.set(task.batch, [])
    groups.get(task.batch)!.push(task)
  }
  if (!groups.size) {
    const [a, ...team] = board.agents
    if (a) put('A', 'Agent', 0, Math.max(0, (team.length - 1) / 2), a.name, role(a.role), undefined, a.id)
    team.forEach((m, i) => {
      put(m.id, 'Agent', 1, i, m.name, role(m.role), undefined, m.id)
      edge('A', m.id, 'assigns')
    })
  }
  const verifiedColumns = new Map<string, number>()
  for (const [batch, tasks] of groups) {
    // A manually assigned task can reference earlier plans in this chat.
    // Keep each plan in its own band. Only draw links to visible checks.
    const message = board.chat.find((c) => c.id === batch)
    let shift = 0
    for (const task of tasks)
      for (const id of task.dependencies) {
        const parent = verifiedColumns.get(id)
        if (parent !== undefined) shift = Math.max(shift, parent - 2)
      }
    // In a dependency DAG, each layer is one step beyond its deepest parent.
    const lookup = new Map(tasks.map((t) => [t.id, t]))
    const ranks = new Map<string, number>()
    const rank = (t: Task): number => {
      if (!ranks.has(t.id)) {
        ranks.set(
          t.id,
          t.dependencies.reduce((v, d) => {
            const parent = lookup.get(d)
            return parent ? Math.max(v, 1 + rank(parent)) : v
          }, 0),
        )
      }
      return ranks.get(t.id)!
    }
    const stages: Task[][] = []
    for (const task of tasks) (stages[rank(task)] ??= []).push(task)
    const span = (t: Task) => Math.max(1, t.files.length + 1)
    const heights = stages.map((group) => group.reduce((s, t) => s + span(t) + 0.35, 0) - 0.35)
    const rows = Math.max(...heights)
    const center = (rows - 1) / 2
    const contract = 'contract:' + batch
    put(
      batch,
      'Goal',
      0,
      center,
      message?.text || tr('Build request'),
      tr(tasks.length === 1 ? '{count} task' : '{count} tasks', { count: tasks.length }),
      tasks[0].id,
    )
    put(
      contract,
      'Contract',
      1,
      center,
      tasks[0].contract,
      message?.direct
        ? tr('Assigned agent') + ' · ' + (agent(tasks[0].owner)?.name ?? tasks[0].owner)
        : tr('Proposed by {name}', { name: agent('A')?.name ?? 'A' }),
      tasks[0].id,
    )
    edge(batch, contract, 'plans')
    for (const [i, group] of stages.entries()) {
      let y = (rows - heights[i]) / 2
      const col = 3 + shift + i * 2
      for (const t of group) {
        const row = y + (span(t) - 1) / 2
        const who = agent(t.owner)
        if (!i) {
          const id = 'owner:' + t.id
          put(
            id,
            'Agent',
            2,
            row,
            who?.name ?? t.owner,
            who ? role(who.role) : tr('Former agent'),
            undefined,
            t.owner,
          )
          edge(contract, id, 'assigns')
          edge(id, t.id, 'assigns')
        }
        put(
          t.id,
          'Task',
          col,
          row,
          t.title,
          t.id + ' · ' + (who?.name ?? t.owner) + ' · ' + tr(t.status),
          t.id,
        )
        for (const dep of t.dependencies)
          if (lookup.has(dep) || verifiedColumns.has(dep)) edge('verify:' + dep, t.id, 'depends on')
        verifiedColumns.set(t.id, col + 1)
        const checked = 'verify:' + t.id
        put(
          checked,
          t.status === 'Failed' ? 'Failure' : 'Check',
          col + 1,
          y,
          t.error
            ? event(t.error)
            : t.checks.length
              ? t.checks.map(event).join(' · ')
              : tr('Awaiting verification'),
          t.status === 'Done' ? tr('{count} passed', { count: t.checks.length }) : tr(t.status),
          t.id,
        )
        edge(t.id, checked, 'verifies')
        for (const [n, path] of t.files.entries()) {
          const file = t.id + '/file/' + path
          put(file, 'File', col + 1, y + 1 + n, path, t.id + ' · ' + tr('Project file'), t.id)
          edge(t.id, file, 'produces')
        }
        y += span(t) + 0.35
      }
    }
    offset += (rows + 1) * 124
  }
  const width = nodes.reduce((n, item) => Math.max(n, item.x + card.w), 0)
  const height = nodes.reduce((n, item) => Math.max(n, item.y + card.h), 0)
  return { nodes, edges, width, height }
}
