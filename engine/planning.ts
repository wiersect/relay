import type { Agent, Task } from './types.ts'
export function string(v: unknown, max = 8000, empty = false) {
  if (typeof v !== 'string' || (!empty && !v.trim()) || v.length > max)
    throw Error('Invalid text or length')
  return v
}

// Validate the whole graph before inserting even the first task.
export function preparePlan(args: Record<string, unknown>, batch: string, total: number, agents: Agent[]) {
  const contract = string(args.contract, 32000).trim()
  if (!Array.isArray(args.tasks) || !args.tasks.length) throw Error('A plan needs tasks')

  const defs = args.tasks
  const ids = defs.map((_, i) => 'T' + (total + 1 + i))
  const tasks: Task[] = defs.map((d, i) => {
    if (!d || typeof d !== 'object') throw Error('Invalid task')
    const owner = agents.find((a) => a.id === d.owner)?.id
    if (!owner) throw Error('Unknown agent')
    if (agents.find((a) => a.id === owner)?.disabled) throw Error('Worker disabled')
    if (owner === 'A') throw Error('Assign work to a worker')
    const deps = d.dependencies ?? []
    if (!Array.isArray(deps) || deps.some((x) => !Number.isInteger(x) || !ids[x]))
      throw Error('Invalid dependency index')
    return {
      id: ids[i],
      batch,
      title: string(d.title, 200),
      details: string(d.details, 12000),
      owner,
      contract,
      dependencies: deps.map((n) => ids[n]),
      status: 'Pending',
      steps: 0,
      cost: 0,
      attempt: 1,
      progress: [],
      created: Date.now(),
      updated: Date.now(),
      checks: [],
      files: [],
    }
  })
  const visited = new Set<string>(),
    active = new Set<string>()
  function visit(t: Task) {
    if (active.has(t.id)) throw Error('Circular task dependencies')
    if (visited.has(t.id)) return
    active.add(t.id)
    for (const d of t.dependencies) visit(tasks[ids.indexOf(d)])
    active.delete(t.id)
    visited.add(t.id)
  }
  tasks.forEach(visit)
  return { tasks, ids }
}
