import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowDown,
  ArrowRight,
  ArrowUpRight,
  CheckCheck,
  CircleHelp,
  CirclePause,
  GitBranch,
  MessagesSquare,
  Reply,
  TriangleAlert,
  Wrench,
} from 'lucide-react'
import type { Mail, Task } from '../engine/types'
import { regions } from '../i18n/core'
import type { PanelProps } from './api'
import { Avatar } from './components'
import { ReplyMarkdown } from './ReplyMarkdown'
import { useI18n } from './i18n'
import './team.css'

const kinds = {
  message: ['Team update', MessagesSquare],
  question: ['Help request', CircleHelp],
  answer: ['Advice', CheckCheck],
  handoff: ['Task handoff', GitBranch],
  unavailable: ['Help unavailable', CirclePause],
  repair: ['Repair request', Wrench],
  alert: ['Task failed', TriangleAlert],
} as const

function RepairOption({ board, actions }: PanelProps) {
  const { t } = useI18n()
  const [saving, setSaving] = useState(false)
  return (
    <div className="panel team-option">
      <span className="team-option-icon">
        <Wrench />
      </span>
      <div>
        <b id="team-repair-label">{t('Automatic repair')}</b>
        <p className="muted text-[13px] mt-1" id="team-repair-hint">
          {t(
            'After a static check fails, let the worker try one fix within the remaining task budget. A teammate can advise without editing. Extra model calls may cost money.',
          )}
        </p>
      </div>
      <button
        type="button"
        role="switch"
        className="team-toggle"
        aria-checked={!!board.autoRepair}
        aria-labelledby="team-repair-label"
        aria-describedby="team-repair-hint"
        disabled={saving}
        onClick={async () => {
          setSaving(true)
          try {
            await actions.run('collaboration', { autoRepair: !board.autoRepair })
          } finally {
            setSaving(false)
          }
        }}
      >
        <span />
      </button>
    </div>
  )
}

type Row = { index: number; mail: Mail; question?: Mail }
const pageSize = 80

function Feed({
  rows,
  tasks,
  names,
  actions,
}: Pick<PanelProps, 'actions'> & {
  rows: Row[]
  tasks: Map<string, Task>
  names: Map<string, string>
}) {
  const { t, time, locale, event } = useI18n()
  const date = useMemo(
    () => new Intl.DateTimeFormat(regions[locale], { dateStyle: 'medium' }).format,
    [locale],
  )
  const [start, setStart] = useState(() => Math.max(0, rows.length - pageSize))
  const [following, setFollowing] = useState(true)
  const distance = useRef<number | null>(null)
  const log = useRef<HTMLDivElement>(null)
  // Keep the current row in place when older history is prepended. Only
  // follow incoming updates if the reader was already near the bottom.
  useLayoutEffect(() => {
    const el = log.current
    if (!el) return
    if (distance.current !== null) {
      el.scrollTop = el.scrollHeight - distance.current
      distance.current = null
    } else if (following) el.scrollTop = el.scrollHeight
  }, [rows.length, start, locale])

  const taskLink = (id?: string) => {
    const task = id && tasks.get(id)
    return (
      task && (
        <button
          type="button"
          className="team-task"
          title={task.title}
          onClick={() => actions.details(task.id)}
        >
          {task.id} <ArrowUpRight />
        </button>
      )
    )
  }
  return (
    <div className="team-log-wrap">
      <div
        className="team-log"
        ref={log}
        role="log"
        aria-label={t('Team messages')}
        tabIndex={0}
        onScroll={(e) => {
          const el = e.currentTarget
          setFollowing(el.scrollHeight - el.clientHeight - el.scrollTop < 36)
        }}
      >
        {start > 0 && (
          <div className="text-center">
            <button
              className="btn"
              onClick={() => {
                const el = log.current!
                distance.current = el.scrollHeight - el.scrollTop
                setStart(Math.max(0, start - pageSize))
              }}
            >
              {t('Show earlier messages')}
            </button>
          </div>
        )}
        {rows.slice(start).map(({ mail, index, question }, i) => {
          const kind = mail.kind ?? 'message'
          const [label, Icon] = kinds[kind]
          const sender = names.get(mail.from) ?? mail.from
          const recipient = names.get(mail.to) ?? mail.to
          const automated = ['alert', 'repair', 'unavailable', 'handoff'].includes(kind)
          const stamp = date(mail.at)
          return (
            <article key={index} className="team-entry">
              {(!i || stamp !== date(rows[start + i - 1].mail.at)) && (
                <div className="team-day">
                  <span>{stamp}</span>
                </div>
              )}
              <div className="flex items-start gap-2 sm:gap-3">
                <Avatar id={mail.from} size={36} />
                <div className="min-w-0 flex-1">
                  <header className="team-parties">
                    <b title={sender}>{sender}</b>
                    <ArrowRight />
                    <span title={recipient}>{recipient}</span>
                    <time dateTime={new Date(mail.at).toISOString()}>{time(mail.at)}</time>
                  </header>
                  <div className="team-meta">
                    <span className={'team-kind team-kind-' + kind}>
                      <Icon />
                      {automated && 'Relay · '}
                      {t(label)}
                    </span>
                    {taskLink(mail.task)}
                    {mail.related && mail.related !== mail.task && taskLink(mail.related)}
                    {!!mail.attempt && mail.attempt > 1 && (
                      <small>{t('Attempt {number}', { number: mail.attempt })}</small>
                    )}
                  </div>
                  {question && rows[start + i - 1]?.mail !== question && (
                    <div className="team-quote">
                      <Reply />
                      <span className="line-clamp-2">{question.text}</span>
                    </div>
                  )}
                  {automated ? (
                    <p className="whitespace-pre-wrap leading-relaxed" dir="auto">
                      {event(mail.text)}
                    </p>
                  ) : (
                    <ReplyMarkdown text={mail.text} />
                  )}
                </div>
              </div>
            </article>
          )
        })}
      </div>
      {!following && (
        <button
          className="btn team-jump"
          onClick={() => {
            const el = log.current!
            el.scrollTop = el.scrollHeight
            setFollowing(true)
          }}
        >
          <ArrowDown />
          {t('Jump to latest')}
        </button>
      )}
    </div>
  )
}

export function TeamMessages({ board, actions, initial }: PanelProps & { initial: string }) {
  const { t, number } = useI18n()
  const [batch, setBatch] = useState(initial)
  const [agent, setAgent] = useState('')
  const batches = [...new Set(board.tasks.map((s) => s.batch))]
  const tasks = new Map(board.tasks.map((task) => [task.id, task]))
  const names = new Map(board.agents.map((a) => [a.id, a.name]))
  const threads = new Map<string, Mail>()
  const rows: Row[] = []
  // Legacy entries lack a task ID. Keep them visible in All builds.
  board.messages.forEach((mail, index) => {
    const { from, to, task, related, kind, thread } = mail
    for (const id of [from, to]) if (!names.has(id)) names.set(id, t('Former agent') + ' · ' + id)
    if (thread && (kind === 'question' || kind === 'repair')) threads.set(thread, mail)
    if (agent && from !== agent && to !== agent) return
    if (batch && tasks.get(task ?? '')?.batch !== batch && tasks.get(related ?? '')?.batch !== batch) return
    const question =
      thread && (kind === 'answer' || kind === 'unavailable') ? threads.get(thread) : undefined
    rows.push({ index, mail, question })
  })
  const filters = !!(batch || agent)
  return (
    <section className="team-page">
      <RepairOption board={board} actions={actions} />
      <div className="team-filters">
        <h2>
          {t('Messages')} <span className="muted font-normal">({number(rows.length)})</span>
        </h2>
        <label className="field">
          <select
            value={batch}
            aria-label={t('Filter by build')}
            onChange={(e) => setBatch(e.target.value)}
          >
            <option value="">{t('All builds')}</option>
            {batches.map((id, i) => (
              <option key={id} value={id}>
                {t('Build {number}', { number: i + 1 })}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <select
            value={agent}
            aria-label={t('Filter by agent')}
            onChange={(e) => setAgent(e.target.value)}
          >
            <option value="">{t('All agents')}</option>
            {[...names].map(([id, name]) => (
              <option key={id} value={id}>
                {name} · {id}
              </option>
            ))}
          </select>
        </label>
      </div>
      {rows.length ? (
        <Feed key={batch + '/' + agent} rows={rows} tasks={tasks} names={names} actions={actions} />
      ) : (
        <div className="empty">
          <MessagesSquare />
          <h2>{t(filters ? 'No matching messages' : 'No team messages yet')}</h2>
          {!filters && (
            <p className="max-w-sm">
              {t(
                'Start a build in chat. Questions, replies and handoffs will appear here as your agents work together.',
              )}
            </p>
          )}
          <button
            className="btn"
            onClick={() => {
              if (filters) {
                setAgent('')
                setBatch('')
              } else actions.go('Chat')
            }}
          >
            {t(filters ? 'Clear filters' : 'Open chat')} <ArrowRight />
          </button>
        </div>
      )}
    </section>
  )
}
