import { TaskRecovery, WorkerControls } from './Recovery'
import { ReasoningSummary } from './Reasoning'
import { useState } from 'react'
import {
  SquareKanban,
  ArrowRight,
  Clock3,
  GitBranch,
  ShieldCheck,
  Activity,
  Settings2,
  Terminal,
  Plus,
} from 'lucide-react'
import { Avatar, AgentLine, Dialog } from './components'
import type { PanelProps } from './api'
import { useI18n } from './i18n'
import type { Status, Task } from '../engine/types'
const statuses: Status[] = ['Pending', 'Running', 'Done', 'Failed', 'Blocked']
export function TaskBoard({ board, actions }: PanelProps) {
  const { t, number, time, event } = useI18n()
  const [filter, choose] = useState('')
  const create = (
    <button className="btn primary" onClick={actions.newTask}>
      <Plus />
      {t('New task')}
    </button>
  )
  const tasks = board.tasks.filter((task) => !filter || task.owner === filter)
  if (!board.tasks.length)
    return (
      <div className="empty">
        <SquareKanban />
        <h2>{t('No tasks yet')}</h2>
        <p>{t('Assign a task directly or ask the Coordinator to plan a project.')}</p>
        <div className="flex flex-wrap justify-center gap-2">
          {create}
          <button className="btn" onClick={() => actions.go('Chat')}>
            {t('Open chat')}
            <ArrowRight />
          </button>
        </div>
      </div>
    )
  return (
    <section className="overflow-auto flex-1 p-4 sm:p-6 lg:p-8">
      <header className="flex flex-wrap justify-between items-center gap-3 mb-6">
        <h2>
          {t('Tasks')} <span className="muted font-normal">({number(tasks.length)})</span>
        </h2>
        <label className="field order-last w-full sm:order-none sm:w-auto sm:max-w-xs sm:ml-auto">
          <select value={filter} onChange={(e) => choose(e.target.value)} aria-label={t('Filter by agent')}>
            <option value="">{t('All agents')}</option>
            {board.agents.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </label>
        {create}
      </header>
      <div className="lanes">
        {statuses.map((status) => {
          const lane = tasks.filter((task) => task.status === status).reverse()
          return (
            <div key={status} className="lane">
              <div className="flex items-center justify-between mb-4 px-1">
                <span className={'status ' + status}>{t(status)}</span>
                <small>{number(lane.length)}</small>
              </div>
              {lane.map((task) => (
                <button className="panel task-card" onClick={() => actions.details(task.id)} key={task.id}>
                  <div className="flex items-center justify-between">
                    <small className="font-mono">{task.id}</small>
                    <Avatar id={task.owner} size={28} />
                  </div>
                  <b>{task.title}</b>
                  <small className="line-clamp-3">
                    {task.held
                      ? t('On hold')
                      : task.retryAt
                        ? t('Automatic retry at {time}', { time: time(task.retryAt) })
                        : task.error || task.progress.length
                          ? event(task.error || task.progress.at(-1)!)
                          : task.details}
                  </small>
                  <span className="flex gap-2 items-center text-xs muted">
                    <Clock3 />
                    {time(task.updated)}
                    {task.dependencies.length > 0 && (
                      <>
                        <GitBranch />
                        {number(task.dependencies.length)}
                      </>
                    )}
                  </span>
                </button>
              ))}
              {!lane.length && <div className="text-center muted text-xs py-5">{t('No tasks')}</div>}
            </div>
          )
        })}
      </div>
    </section>
  )
}
export function TaskDetail({
  board,
  actions,
  task,
  close,
}: PanelProps & { task: Task; close: () => void }) {
  const { t, number, money, event } = useI18n()
  const owner = board.agents.find((a) => a.id === task.owner)
  return (
    <Dialog title={t('Task') + ' ' + task.id} close={close}>
      <div className="space-y-4">
        <div className="flex items-center gap-3">
          <Avatar id={task.owner} />
          <b className="flex-1">{owner?.name ?? task.owner}</b>
          <span className={'status ' + task.status}>{t(task.held ? 'On hold' : task.status)}</span>
        </div>
        <h2>{task.title}</h2>
        <p>{task.details}</p>
        <small>
          {t('Attempt {attempt} · {steps} / {limit} steps · {cost} of {budget}', {
            attempt: number(task.attempt),
            steps: number(task.steps),
            limit: number(board.limits.maxSteps),
            cost: money(task.cost),
            budget: money(board.limits.maxCost),
          })}
        </small>
        {task.dependencies.length > 0 && (
          <p>
            {t('Depends on')}{' '}
            {task.dependencies.map((id) => (
              <button className="accent underline mr-2" key={id} onClick={() => actions.details(id)}>
                {id}
              </button>
            ))}
          </p>
        )}
        <TaskRecovery
          key={[task.id, task.owner, task.attempt].join('-')}
          board={board}
          task={task}
          actions={actions}
          close={close}
        />
        <details className="panel p-4">
          <summary className="cursor-pointer font-semibold">{t('API contract')}</summary>
          <p className="mt-2 whitespace-pre-wrap">{task.contract}</p>
        </details>
        <div className="space-y-2">
          <b>{t('Progress')}</b>
          {task.progress.map((p, i) => (
            <p className="text-sm muted" key={i}>
              {event(p)}
            </p>
          ))}
        </div>
        {task.checks.map((v, i) => (
          <p className="flex gap-2 items-center" key={i}>
            <ShieldCheck className="text-emerald-500" />
            {event(v)}
          </p>
        ))}
      </div>
    </Dialog>
  )
}
export function Agents({ board, actions, selected }: PanelProps & { selected: string }) {
  const { t, number, money, label, time, event } = useI18n()
  const a = board.agents.find((a) => a.id === selected) ?? board.agents[0]
  const u = board.usage[a.id]
  const activeTask =
    board.tasks.find((t) => t.owner === a.id && t.status === 'Running') ??
    board.tasks.find((t) => t.owner === a.id && !!t.retryAt)
  return (
    <section className="overflow-auto p-4 sm:p-6 lg:p-8 flex-1">
      <div className="flex items-center justify-between gap-2 mb-6">
        <h2>{t('Team activity')}</h2>
        <button className="btn" onClick={() => actions.edit()}>
          <Plus />
          {t('Add agent')}
        </button>
      </div>
      <div className="grid gap-3 grid-cols-[repeat(auto-fill,minmax(min(100%,244px),1fr))] mb-6">
        {board.agents.map((m) => (
          <button
            key={m.id}
            onClick={() => actions.showAgent(m.id)}
            className={'panel p-4 hover:shadow-sm ' + (a.id === m.id ? 'chosen' : '')}
          >
            <div className="flex items-center gap-3">
              <AgentLine agent={m} activity={board.activity[m.id]} />
              {!m.disabled && (
                <span className="muted text-xs">{t(board.activity[m.id] ? 'Busy' : 'Idle')}</span>
              )}
            </div>
            <div className="flex justify-between gap-1 mt-4">
              <small>
                {t('{count} tokens', {
                  count: number((board.usage[m.id]?.input ?? 0) + (board.usage[m.id]?.output ?? 0)),
                })}
              </small>
              <small>{money(board.usage[m.id]?.cost ?? 0)}</small>
            </div>
          </button>
        ))}
      </div>
      <div className="panel overflow-hidden">
        <div className="bar">
          <div className="flex gap-2 items-center min-w-0">
            <Activity />
            <b className="truncate">
              {a.name} · {t('Agent')} {a.id}
            </b>
          </div>
          <button className="btn" onClick={() => actions.edit(a)}>
            <Settings2 />
            {t('Edit')}
          </button>
        </div>
        <div className="flex flex-wrap gap-3 justify-between px-5 py-4">
          <div>
            <b>{label(a.provider)}</b>
            <small className="block">{a.model || t('Default')}</small>
            <ReasoningSummary agent={a} />
          </div>
          <div>
            <b>{t(u?.estimated ? 'Estimated usage' : 'Usage')}</b>
            <small className="block">
              {t('{input} in · {output} out', {
                input: number(u?.input ?? 0),
                output: number(u?.output ?? 0),
              })}{' '}
              · {money(u?.cost ?? 0)}
            </small>
          </div>
        </div>
        {a.id !== 'A' && (
          <WorkerControls
            key={[a.id, a.disabled, activeTask?.id, activeTask?.attempt].join('-')}
            board={board}
            actions={actions}
            agent={a}
            active={activeTask}
          />
        )}
        <div className="log">
          <div className="flex gap-2 items-center mb-3">
            <Terminal /> {t('Live logs')}
          </div>
          {!board.logs.some((l) => l.agent === a.id) && <p>{t('Waiting for activity…')}</p>}
          {board.logs
            .filter((l) => l.agent === a.id)
            .reverse()
            .map((l, i) => (
              <div className="flex gap-3 py-1.5" key={i}>
                <span className="shrink-0 text-slate-400">{time(l.at)}</span>
                <p className="whitespace-pre-wrap">
                  {l.task && (
                    <button
                      onClick={() => actions.details(l.task!)}
                      className="text-sky-300 hover:underline mr-2"
                    >
                      {l.task}
                    </button>
                  )}
                  {event(l.text)}
                </p>
              </div>
            ))}
        </div>
      </div>
    </section>
  )
}
