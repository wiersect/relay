import { useState } from 'react'
import { flushSync } from 'react-dom'
import {
  ArrowRight,
  ArrowRightLeft,
  CirclePause,
  CirclePlus,
  Clock3,
  Power,
  RotateCcw,
  ShieldQuestion,
  Square,
  TriangleAlert,
  X,
} from 'lucide-react'
import { post, type PanelProps } from './api'
import { Dialog } from './components'
import { useI18n } from './i18n'
import type { Agent, Board, Operation, Proposal, Task } from '../engine/types'

const labels = {
  disable: 'Disable agent',
  enable: 'Enable agent',
  restart: 'Restart agent',
  withdraw: 'Withdraw task',
  retry: 'Retry task',
  reassign: 'Reassign',
  add: 'Add follow-up',
} satisfies Record<Operation['action'], string>
const effects = {
  disable: 'Active work stops. Queued tasks wait until you enable this agent or reassign them.',
  enable: 'Queued work can run again. Failed tasks and tasks on hold still need your review.',
  restart: 'The active task starts a fresh attempt. Unpublished changes and pending approvals are discarded.',
  withdraw:
    'Put this task on hold. Unpublished changes will be discarded. You can resume or reassign it later.',
  retry: 'A new attempt starts from the latest verified files with a fresh budget.',
  reassign:
    'The new agent starts from verified files. Unpublished changes and pending approvals are discarded.',
  add: 'This task uses the same API contract and waits for {id} to pass verification.',
}
function useRequest(thread?: string) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const { event } = useI18n()
  async function run(path: string, data: unknown) {
    if (busy) return false
    setBusy(true)
    setError('')
    try {
      await post(path, data, undefined, thread)
      return true
    } catch (e) {
      setError((e as Error).message)
      return false
    } finally {
      setBusy(false)
    }
  }
  return {
    run,
    busy,
    error: error && (
      <p className="text-sm text-[var(--bad)]" role="alert">
        {event(error)}
      </p>
    ),
  }
}
function agentName(board: Board, id: string) {
  const agent = board.agents.find((a) => a.id === id)
  return agent ? agent.name + ' · ' + id : id
}
function workerAction(operation: Operation) {
  return ['disable', 'enable', 'restart'].includes(operation.action)
}

// Show the same target and consequences for owner actions and Coordinator proposals.
function Summary({ board, operation }: { board: Board; operation: Operation }) {
  const { t, event } = useI18n()
  const { action, id, owner, title, details } = operation
  const task = board.tasks.find((item) => item.id === id)
  const affected = workerAction(operation)
    ? board.tasks.filter(
        (t) =>
          t.owner === id &&
          t.status !== 'Done' &&
          t.status !== 'Failed' &&
          !t.held &&
          (action !== 'restart' || t.status === 'Running' || t.retryAt),
      )
    : []
  return (
    <div className="space-y-2">
      <p>
        <b>
          {workerAction(operation) ? agentName(board, id) : [id, task?.title].filter(Boolean).join(' · ')}
        </b>
      </p>
      {affected.map((task) => (
        <p key={task.id} className="text-sm">
          {task.id} · {task.title}
        </p>
      ))}
      {owner && (
        <p>
          {t('Assigned agent')} · <b>{agentName(board, owner)}</b>
        </p>
      )}
      {title && (
        <div className="panel p-3 space-y-1">
          <b>{title}</b>
          <p className="whitespace-pre-wrap text-sm">{details}</p>
        </div>
      )}
      <p className="text-sm muted">{t(effects[action], { id })}</p>
      {action === 'retry' && task?.error && <p className="text-sm text-[var(--bad)]">{event(task.error)}</p>}
    </div>
  )
}

export function WorkerControls({
  board,
  actions,
  agent,
  active,
}: { agent: Agent; active?: Task } & PanelProps) {
  const { t } = useI18n()
  const [action, setAction] = useState<'disable' | 'enable' | 'restart'>()
  const assigned = board.tasks.filter((item) => item.owner === agent.id && item.status !== 'Done')
  const { run, busy, error } = useRequest(board.threadId)
  const next = agent.disabled ? 'enable' : 'disable'
  const operation = action && { action, id: agent.id }
  return (
    <div className="px-5 pb-4 space-y-2">
      <div className="flex flex-wrap gap-2">
        <button className={'btn ' + (agent.disabled ? 'primary' : '')} onClick={() => setAction(next)}>
          <Power />
          {t(labels[next])}
        </button>
        {!agent.disabled && active && (
          <button className="btn" onClick={() => setAction('restart')}>
            <RotateCcw />
            {t('Restart agent')}
          </button>
        )}
      </div>
      {agent.disabled && <p className="text-sm muted">{t('Waiting for the worker to be enabled')}</p>}
      {!!assigned.length && (
        <div className="flex flex-wrap gap-2 text-sm">
          {assigned.map((task) => (
            <button
              className={'status ' + task.status}
              key={task.id}
              onClick={() => actions.details(task.id)}
              title={task.title}
            >
              {task.id} · {t(task.held ? 'On hold' : task.status)}
            </button>
          ))}
        </div>
      )}
      {operation && (
        <Dialog close={() => setAction(undefined)} title={t(labels[operation.action])}>
          <Summary board={board} operation={operation} />

          {error}
          <div className="flex gap-2 justify-end mt-5">
            <button className="btn" onClick={() => setAction(undefined)}>
              {t('Cancel')}
            </button>
            <button
              className="btn primary"
              disabled={busy}
              onClick={async () => {
                const expected =
                  operation.action === 'restart' && active
                    ? { expectedAttempt: active.attempt, expectedTask: active.id }
                    : {}
                if (await run('recovery', { ...operation, ...expected })) setAction(undefined)
              }}
            >
              {t('Confirm')}
            </button>
          </div>
        </Dialog>
      )}
    </div>
  )
}

export function reviewLimits(actions: PanelProps['actions']) {
  flushSync(() => actions.go('Settings'))
  const section = document.getElementById('task-limits')
  section?.scrollIntoView({ block: 'start' })
  section?.querySelector<HTMLInputElement>('input[name=maxSteps]')?.focus({ preventScroll: true })
}

function guidance(error: string) {
  if (error.includes('Provider timed out.'))
    return 'Check the provider before retrying. A timed-out request can still finish upstream.'
  if (/cost limit|step limit|budget/i.test(error)) return 'Check the task limits in Settings before retrying.'
  if (/MCP|previous command|interrupted during/i.test(error))
    return 'Check whether the action already ran before starting another attempt.'
  if (/quota|billing|longer wait/i.test(error)) return effects.retry
  if (/provider|HTTP|connection|credential|key|model|CLI|timeout/i.test(error))
    return 'Test the agent’s connection in Settings or choose another agent.'
  if (/contract disagreement/i.test(error))
    return 'A retry keeps this contract. Ask the Coordinator for a new plan if it needs to change.'
  return effects.retry
}

export function TaskRecovery({
  board,
  task,
  actions,
  close,
}: PanelProps & { task: Task; close: () => void }) {
  const { t, event, locale } = useI18n()
  const { run, busy, error } = useRequest(board.threadId)
  const [mode, setMode] = useState<'reassign' | 'add' | 'withdraw' | 'stop'>()
  const owner = board.agents.find((a) => a.id === task.owner)
  const eligible = board.agents.filter((a) => a.id !== 'A' && !a.disabled)
  const choices = eligible.filter((a) => mode === 'add' || a.id !== task.owner)
  const failed = task.status === 'Failed',
    done = task.status === 'Done'
  const retry = failed || task.held
  const draft = failed && task.canContinue
  const raiseLimit = task.steps >= board.limits.maxSteps || task.cost >= board.limits.maxCost
  const disabled = !done && owner?.disabled
  const waiting = task.status === 'Blocked' && !task.held && !disabled
  const pending = waiting
    ? board.tasks.filter((t) => task.dependencies.includes(t.id) && t.status !== 'Done')
    : []
  const blockers =
    waiting && !pending.length
      ? board.tasks.filter(
          (t) =>
            t.batch === task.batch &&
            (t.status === 'Failed' ||
              t.held ||
              board.agents.some((a) => a.id === t.owner && a.disabled && t.status !== 'Done')),
        )
      : pending
  const execute = async (operation: Operation) => {
    if (await run('recovery', { ...operation, expectedTask: task.id, expectedAttempt: task.attempt })) close()
  }
  const id = task.id
  const form = mode === 'reassign' || mode === 'add'
  return (
    <div className="space-y-3">
      {failed && (
        <div role="status" className="rounded-xl p-3 space-y-2 bg-[var(--bg)]">
          <b className="text-[var(--bad)] text-sm block whitespace-pre-wrap">
            {event(task.error || 'Failed')}
          </b>
          <p className="text-sm">
            {t(
              draft
                ? raiseLimit
                  ? 'Increase the step limit in Settings to continue this draft without losing edits.'
                  : 'Continue keeps the draft, steps and cost. Retry starts a new attempt.'
                : guidance(task.error || ''),
            )}
          </p>
          {((draft && raiseLimit) || /timed out|cost limit|step limit/i.test(task.error ?? '')) && (
            <button className="accent text-sm underline" onClick={() => reviewLimits(actions)}>
              {t('Review task limits')}
            </button>
          )}
        </div>
      )}
      {disabled && (
        <p className="text-sm">
          {t('Enable this agent or reassign the task.')}{' '}
          <button className="accent underline" onClick={() => actions.showAgent(task.owner)}>
            {owner?.name} · {t('Offline')}
          </button>
        </p>
      )}
      {task.held && (
        <p className="text-sm muted">
          {t('On hold')} · {t(effects.retry)}
        </p>
      )}
      {task.retryAt && (
        <p role="status" className="flex gap-2 items-center text-sm accent">
          <Clock3 />
          {t('Automatic retry at {time}', { time: new Date(task.retryAt).toLocaleTimeString(locale) })}
        </p>
      )}
      {waiting && (
        <p className="text-sm">
          {t(pending.length ? 'Waiting for verification' : 'Waiting for API agreement')}{' '}
          {blockers.map((t) => (
            <button
              className="accent underline mr-2"
              key={t.id}
              title={t.title}
              onClick={() => actions.details(t.id)}
            >
              {t.id}
            </button>
          ))}
        </p>
      )}
      {error}
      {!mode || (mode !== 'add' && done) || ((mode === 'withdraw' || mode === 'stop') && failed) ? (
        <div className="flex flex-wrap gap-2">
          {done && (
            <button className="btn primary" onClick={() => actions.go('Project')}>
              {t('View files')}
              <ArrowRight />
            </button>
          )}
          {draft && !raiseLimit && !disabled && (
            <button
              className="btn primary"
              disabled={busy}
              onClick={async () => {
                if (await run('control', { action: 'continue', id, expectedAttempt: task.attempt })) close()
              }}
            >
              <ArrowRight />
              {t('Continue draft')}
            </button>
          )}
          {!done && retry && !disabled && (
            <button
              className={draft ? 'btn' : 'btn primary'}
              disabled={busy}
              onClick={() => execute({ action: 'retry', id })}
            >
              <RotateCcw />
              {t(task.held ? 'Resume task' : 'Retry task')}
            </button>
          )}
          {!done && eligible.some((a) => a.id !== task.owner) && (
            <button className="btn" type="button" onClick={() => setMode('reassign')}>
              <ArrowRightLeft />
              {t('Reassign')}
            </button>
          )}
          {!done && !retry && (
            <button className="btn" type="button" onClick={() => setMode('withdraw')}>
              <CirclePause />
              {t('Withdraw task')}
            </button>
          )}
          {!!eligible.length && (
            <button className="btn" type="button" onClick={() => setMode('add')}>
              <CirclePlus />
              {t('Add follow-up')}
            </button>
          )}
          {!done && !failed && (
            <button className="btn danger" onClick={() => setMode('stop')}>
              <Square />
              {t('Stop task')}
            </button>
          )}
        </div>
      ) : (
        <form
          className="rounded-xl bg-[var(--bg)] p-3 space-y-3"
          onSubmit={async (e) => {
            e.preventDefault()
            if (mode === 'stop') {
              if (await run('control', { action: 'stop', id })) close()
              return
            }
            const data = new FormData(e.currentTarget)
            const operation: Operation = { action: mode, id }
            if (form) operation.owner = String(data.get('owner'))
            if (mode === 'add') {
              operation.title = String(data.get('title')).trim()
              operation.details = String(data.get('details')).trim()
            }
            await execute(operation)
          }}
        >
          <b>{t(mode === 'stop' ? 'Stop task' : labels[mode])}</b>
          <p className="text-sm muted">
            {t(mode === 'stop' ? 'This task will fail. You can retry it later.' : effects[mode], { id })}
          </p>
          {form && (
            <label className="field">
              {t('Assigned agent')}
              <select name="owner" defaultValue="" required>
                <option value="" disabled>
                  {t('Choose an agent')}
                </option>
                {choices.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} · {a.id}
                  </option>
                ))}
              </select>
            </label>
          )}
          {mode === 'add' && (
            <>
              <label className="field">
                {t('Task title')}
                <input name="title" required maxLength={200} pattern=".*\S.*" />
              </label>
              <label className="field">
                {t('Task details')}
                <textarea name="details" rows={3} required maxLength={12000} />
              </label>
            </>
          )}
          <div className="flex gap-2 flex-wrap justify-end">
            <button type="button" className="btn" onClick={() => setMode(undefined)}>
              {t('Cancel')}
            </button>
            <button type="submit" className="btn primary" disabled={busy || (form && !choices.length)}>
              {t(mode === 'add' ? 'Add task' : 'Confirm')}
            </button>
          </div>
        </form>
      )}
    </div>
  )
}

export function ProposalNotice({ board, proposal }: { board: Board; proposal: Proposal }) {
  const { t } = useI18n()
  const { run, busy, error } = useRequest(board.threadId)
  const [open, setOpen] = useState(false)
  const { operation } = proposal
  const target = workerAction(operation) ? agentName(board, operation.id) : operation.id
  return (
    <>
      <div className="approval">
        <ShieldQuestion className="accent" />
        <div className="flex-1 min-w-0 [overflow-wrap:anywhere]">
          <b>{t('Coordinator request')}</b>
          <p>
            {t(labels[operation.action])} · {target}
          </p>
        </div>
        <button className="btn" onClick={() => setOpen(true)}>
          {t('Review request')}
        </button>
      </div>
      {open && (
        <Dialog close={() => setOpen(false)} title={t('Coordinator request')}>
          <div className="space-y-3">
            <h2>{t(labels[operation.action])}</h2>
            <Summary board={board} operation={operation} />
            {error}
            <div className="flex flex-wrap gap-2 justify-end">
              <button
                className="btn"
                disabled={busy}
                onClick={() => run('proposal', { id: proposal.id, allow: false })}
              >
                {t('Reject')}
              </button>
              <button
                className="btn primary"
                disabled={busy}
                onClick={() => run('proposal', { id: proposal.id, allow: true })}
              >
                {t('Approve')}
              </button>
            </div>
          </div>
        </Dialog>
      )}
    </>
  )
}

export function RecoveryNotice({ board, actions }: PanelProps) {
  const { t } = useI18n()
  const [dismissed, dismiss] = useState('')
  const disabled = new Set(board.agents.filter((a) => a.disabled).map((a) => a.id))
  const items = board.tasks.filter(
    (item) => item.status === 'Failed' || item.held || (item.status !== 'Done' && disabled.has(item.owner)),
  )
  if (!items.length) return null
  const key = items.map((t) => t.id + '-' + t.attempt + '-' + t.status).join('.')
  if (key === dismissed) return null
  return (
    <div className="approval" role="status">
      <TriangleAlert className="text-[var(--bad)]" />
      <div className="flex-1 min-w-0 flex flex-wrap gap-2 items-center">
        <b>{t('Needs attention')}</b>
        {items.map((task) => (
          <button key={task.id} title={task.title} className="btn" onClick={() => actions.details(task.id)}>
            {task.id} · {t(task.held ? 'On hold' : task.status === 'Failed' ? 'Failed' : 'Offline')}{' '}
            <ArrowRight />
          </button>
        ))}
      </div>
      <button className="icon" aria-label={t('Close')} onClick={() => dismiss(key)}>
        <X />
      </button>
    </div>
  )
}
