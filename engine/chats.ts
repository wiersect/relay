import { randomUUID } from 'node:crypto'
import type { State, StoredThread } from './storage.ts'
import type { ThreadSummary } from './types.ts'

export function chatTitle(title: unknown) {
  if (typeof title !== 'string' || !title.trim() || title.trim().length > 100 || /[\p{Cc}]/u.test(title))
    throw Error('Enter a chat name with 1 to 100 characters.')
  return title.trim()
}

// A team shares its configuration and vault. Disabling a worker in one chat
// must not cancel or disable the same worker in a different chat.
export function shareTeam(root: State, state: State) {
  const disabled = new Set(state.agents.filter((a) => a.disabled).map((a) => a.id))
  state.agents = root.agents.map(({ disabled: _, ...a }) =>
    disabled.has(a.id) ? { ...a, disabled: true } : a,
  )
  state.limits = root.limits
  state.serial = root.serial
  if (root.autoRepair === undefined) delete state.autoRepair
  else state.autoRepair = root.autoRepair
}

export function blankChat(root: State, title?: string): StoredThread {
  const state: State = {
    agents: root.agents,
    limits: root.limits,
    serial: root.serial,
    ...(title && { chatTitle: title }),
    project: {},
    previous: {},
    jobs: {},
    tasks: [],
    approvals: [],
    proposals: [],
    usage: {},
    messages: [],
    logs: [],
    chat: [],
    revision: 0,
    paused: false,
  }
  shareTeam(root, state)
  return { id: randomUUID(), created: Date.now(), state }
}

// The sidebar only needs navigation metadata. Never include private drafts,
// file contents or any other chat's model history in the public board.
export function threadSummary(
  s: State,
  id: string,
  created: number,
  running: number,
  approvals: number,
): ThreadSummary {
  const first = s.chat.find((m) => m.from === 'user')
  const title =
    s.chatTitle ??
    (first?.direct && /^\/mcp(?:\s|$)/.test(first.text)
      ? '/mcp'
      : first?.text.replace(/\s+/g, ' ').trim().slice(0, 80))
  const updated = s.tasks.reduce(
    (at, t) => Math.max(at, t.updated),
    Math.max(created, s.chat.at(-1)?.at ?? 0, s.logs.at(-1)?.at ?? 0),
  )
  return {
    id,
    title: title || first?.attachments?.[0]?.name || '',
    created,
    updated,
    running,
    approvals,
    tasks: s.tasks.length,
    paused: s.paused,
    failed: s.tasks.filter((t) => t.status === 'Failed').length,
  }
}
