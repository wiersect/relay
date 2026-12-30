import type { State } from './storage.ts'
import type { Task } from './types.ts'

// Additional work inherits an existing contract. Its review should never hold
// up the original tasks it depends on.
const group = (t: Task) => (t.followUp ? t.id : t.batch)

export function schedule(s: State, live: { id: string; owner: string }[], now = Date.now()) {
  const running = new Set(live.map((r) => r.id))
  const busy = new Set(live.map((r) => r.owner))
  const disabled = new Set(s.agents.filter((a) => a.disabled).map((a) => a.id))
  const ready: Task[] = []
  const pending = new Set<string>(),
    rejected = new Set<string>(),
    done = new Set<string>()
  for (const task of s.tasks) {
    if (task.status === 'Done') done.add(task.id)
    else if (!s.jobs[task.id]?.agreed) {
      pending.add(group(task))
      if (task.status === 'Failed' || task.held || disabled.has(task.owner)) rejected.add(group(task))
    }
  }
  let changed = false
  let next = Infinity
  // Respect the cooldown for this worker's entire queue, including contract
  // reviews, while other workers and the Coordinator remain available.
  for (const t of s.tasks) {
    if (t.retryAt && t.retryAt > now) {
      next = Math.min(next, t.retryAt)
      busy.add(t.owner)
    }
  }
  for (const t of s.tasks) {
    if (!['Pending', 'Blocked'].includes(t.status) || running.has(t.id)) continue
    const agreed = s.jobs[t.id].agreed
    const blocked =
      t.held ||
      disabled.has(t.owner) ||
      rejected.has(group(t)) ||
      (agreed && t.dependencies.some((id) => !done.has(id)))
    const status = blocked ? 'Blocked' : 'Pending'
    if (t.status !== status) {
      t.status = status
      changed = true
    }
    if (blocked || (agreed && pending.has(group(t))) || busy.has(t.owner)) continue
    busy.add(t.owner)
    ready.push(t)
  }
  return { ready, changed, next }
}
