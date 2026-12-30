import type { Operation, Proposal, Task } from './types.ts'
import { job, type State } from './storage.ts'
import { preparePlan, string } from './planning.ts'

const unfinished = (t: Task) => t.status !== 'Done' && t.status !== 'Failed'
const running = (t: Task) => t.status === 'Running' || !!t.retryAt
function activeTask(s: State, owner: string) {
  return (
    s.tasks.find((t) => t.owner === owner && t.status === 'Running') ??
    s.tasks.find((t) => t.owner === owner && t.retryAt)
  )
}
export const interruptedCommand = 'Previous command may have run. Check the result before retrying.'

function issued(s: State, t: Task) {
  const j = s.jobs[t.id]
  return unfinished(t) && (j?.issued || j?.external?.issued)
}

// The browser and the Coordinator use the same validator. Rebuild the operation
// from its allowed fields so that the review always matches what will execute.
export function operation(s: State, data: Record<string, unknown>): Operation {
  const id = string(data.id, 64).trim()
  const { action } = data
  if (data.expectedTask !== undefined || data.expectedAttempt !== undefined) {
    const target = action === 'restart' ? activeTask(s, id) : s.tasks.find((t) => t.id === id)
    if (!target || target.id !== data.expectedTask || target.attempt !== data.expectedAttempt)
      throw Error('The assignment changed. Review the task again.')
  }
  const worker = (key: string) => {
    const a = s.agents.find((a) => a.id === key && key !== 'A')
    if (!a) throw Error('Choose a worker, not the Coordinator.')
    return a
  }
  if (action === 'enable' || action === 'disable' || action === 'restart') {
    const a = worker(id)
    if (action === 'enable' ? !a.disabled : a.disabled)
      throw Error('Worker availability has changed. Refresh and try again.')
    if (action === 'restart') {
      const t = activeTask(s, id)
      if (!t) throw Error('No active task to restart. Retry a failed task from the board.')
      if (issued(s, t)) throw Error(interruptedCommand)
    }
    return { action, id }
  }
  const t = s.tasks.find((t) => t.id === id)
  if (!t) throw Error('Unknown task')
  if (action === 'add' || action === 'reassign') {
    const owner = worker(string(data.owner, 64).trim())
    if (owner.disabled) throw Error('Enable this worker first or choose another one.')
    if (action === 'add')
      return {
        action,
        id,
        owner: owner.id,
        title: string(data.title, 200).trim(),
        details: string(data.details, 12000).trim(),
      }
    if (t.owner === owner.id) throw Error('Choose a different worker.')
    if (t.status === 'Done') throw Error('Verified tasks cannot be changed.')
    if (issued(s, t)) throw Error(interruptedCommand)
    return { action, id, owner: owner.id }
  }
  if (action === 'withdraw') {
    if (!unfinished(t) || t.held) throw Error('Only unfinished active tasks can be withdrawn.')
    return { action, id }
  }
  if (action === 'retry') {
    if (t.status !== 'Failed' && !t.held) throw Error('Choose a failed or withdrawn task.')
    if (worker(t.owner).disabled) throw Error('Enable this worker first or choose another one.')
    return { action, id }
  }
  throw Error('Unknown recovery action')
}

// Bind proposals to the attempt and worker they were made for. A deferred
// restart must never restart another assignment that happens to be running.
export function scope(s: State, op: Operation) {
  const target = s.tasks.find((t) => t.id === op.id)
  const describe = (t: Task) => [t.id, t.owner, t.attempt, t.held || false, t.status === 'Failed']
  if (target) return JSON.stringify(describe(target))
  return JSON.stringify(
    s.tasks
      .filter((t) => t.owner === op.id && unfinished(t) && (op.action !== 'restart' || running(t)))
      .map(describe),
  )
}
export function current(s: State, p: Proposal) {
  try {
    const op = operation(s, p.operation)
    return p.scope === scope(s, op)
  } catch {
    return false
  }
}

export function note(t: Task, text: string) {
  t.updated = Date.now()
  t.progress = [...t.progress.slice(-99), text.slice(0, 1500)]
}

// Prepare copies first. A failed SQLite checkpoint must leave the live worker,
// the old assignment and any approval intact.
export function applyRecovery(s: State, op: Operation) {
  const { action, id } = op
  const changed = new Set<string>()
  const jobs = { ...s.jobs }
  let tasks = [...s.tasks]
  let agents = s.agents
  const events: { agent: string; text: string; task?: string }[] = []
  function update(t: Task, text: string) {
    note(t, text)
    changed.add(t.id)
    events.push({ agent: t.owner, text, task: t.id })
    return t
  }
  function reset(previous: Task, text: string, owner = previous.owner) {
    const t = {
      ...previous,
      owner,
      status: 'Pending' as const,
      attempt: previous.attempt + 1,
      steps: 0,
      cost: 0,
      checks: [],
      files: [],
    }
    delete t.held
    delete t.error
    delete t.retryAt
    const j = job()
    j.history = [
      'Previous attempt: ' +
        previous.progress.slice(-3).join('\n') +
        '\nStart from verified project files. Check the contract again. Prior drafts and approvals are discarded.',
    ]
    jobs[t.id] = j
    return update(t, text)
  }
  function interrupt(t: Task) {
    const copy = { ...t, status: 'Failed' as const, error: interruptedCommand }
    delete copy.held
    delete copy.retryAt
    jobs[t.id] = job()
    return update(copy, interruptedCommand)
  }
  if (action === 'enable' || action === 'disable' || action === 'restart') {
    const disable = action === 'disable'
    const text = disable ? 'Worker disabled' : action === 'enable' ? 'Worker enabled' : 'Worker restarted'
    events.push({ agent: id, text })
    agents = agents.map((a) => {
      if (a.id !== id) return a
      const copy = { ...a }
      if (disable) copy.disabled = true
      else delete copy.disabled
      return copy
    })
    const active = activeTask(s, id)
    tasks = tasks.map((t) => {
      if (t.owner !== id || !unfinished(t) || t.held) return t
      if (action === 'restart') return t === active ? reset(t, text) : t
      if (!disable) {
        jobs[t.id] = { ...jobs[t.id], agreed: false }
        return update({ ...t, status: 'Pending' }, text)
      }
      const j = jobs[t.id]
      if (issued(s, t) || j?.commandRan) return interrupt(t)
      const copy = running(t) || j?.initialized || j?.shell || j?.external ? reset(t, text) : { ...t }
      // Keep an existing contract vote while the worker is unavailable.
      // Enabling an interrupted assignment will collect a fresh vote.
      if (j?.agreed && copy.attempt !== t.attempt) jobs[t.id].agreed = true
      return update({ ...copy, status: 'Blocked' }, 'Waiting for the worker to be enabled')
    })
  } else {
    const idx = tasks.findIndex((t) => t.id === id)
    const t = tasks[idx]
    if (action === 'add') {
      const {
        tasks: [extra],
      } = preparePlan(
        {
          contract: t.contract,
          tasks: [{ title: op.title, details: op.details, owner: op.owner, dependencies: [] }],
        },
        t.batch,
        tasks.length,
        agents,
      )
      extra.dependencies = [id]
      extra.followUp = true
      jobs[extra.id] = job()
      tasks.push(update(extra, 'Awaiting API contract agreement'))
    } else if (action === 'withdraw') {
      if (issued(s, t)) tasks[idx] = interrupt(t)
      else {
        const held = { ...t, status: 'Blocked' as const, held: true }
        delete held.retryAt
        jobs[t.id] = { ...job(), agreed: !!jobs[t.id]?.agreed }
        tasks[idx] = update(held, 'Task withdrawn')
      }
    } else if (action === 'reassign') {
      events.push({ agent: t.owner, text: 'Task reassigned', task: t.id })
      tasks[idx] = reset(t, 'Task reassigned', op.owner)
    } else tasks[idx] = reset(t, t.held ? 'Task resumed' : 'Retry scheduled')
  }
  s.tasks = tasks
  s.agents = agents
  s.jobs = jobs
  s.approvals = s.approvals.filter((a) => !changed.has(a.task))
  return { changed, events }
}
