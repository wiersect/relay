import { useEffect, useRef, useState, type FormEvent } from 'react'
import {
  Check,
  ChevronDown,
  ChevronUp,
  CircleAlert,
  CirclePause,
  ListPlus,
  LoaderCircle,
  MessageSquare,
  Pencil,
  Search,
  ShieldQuestion,
  SquarePen,
  X,
} from 'lucide-react'
import type { ThreadSummary } from '../engine/types'
import type { Actions, PanelProps } from './api'
import { useI18n } from './i18n'
import './chats.css'

export function NewChat({ actions }: PanelProps) {
  const { t } = useI18n()
  const [creating, setCreating] = useState(false)
  async function create() {
    if (creating) return
    setCreating(true)
    try {
      await actions.newChat()
    } finally {
      setCreating(false)
    }
  }
  return (
    <div className="chat-actions">
      <button className="btn primary" disabled={creating} onClick={create}>
        {creating ? <LoaderCircle className="motion-safe:animate-spin" /> : <SquarePen />}
        {t('New chat')}
      </button>
      <button className="btn" disabled={creating} onClick={actions.newTask}>
        <ListPlus />
        {t('New task')}
      </button>
    </div>
  )
}

function Rename({
  thread,
  name,
  actions,
  close,
}: {
  thread: ThreadSummary
  name: string
  actions: Actions
  close: () => void
}) {
  const { t } = useI18n()
  const [title, setTitle] = useState(thread.title.slice(0, 100))
  const [saving, setSaving] = useState(false)
  async function save(e: FormEvent) {
    e.preventDefault()
    if (saving || !title.trim()) return
    setSaving(true)
    try {
      if (await actions.renameChat(title.trim(), thread.id)) close()
    } finally {
      setSaving(false)
    }
  }
  return (
    <form className="chat-rename" onSubmit={save}>
      <input
        aria-label={t('Chat title')}
        value={title}
        placeholder={name}
        maxLength={100}
        required
        readOnly={saving}
        autoFocus
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Escape' || e.nativeEvent.isComposing) return
          e.stopPropagation()
          if (!saving) close()
        }}
      />
      <button
        type="submit"
        className="icon"
        disabled={saving || !title.trim()}
        aria-label={t('Save changes')}
      >
        <Check />
      </button>
      <button type="button" className="icon" disabled={saving} aria-label={t('Cancel')} onClick={close}>
        <X />
      </button>
    </form>
  )
}

function activity({ approvals, paused, running, failed }: ThreadSummary) {
  if (approvals) return { Icon: ShieldQuestion, label: 'Awaiting approval', count: approvals, tone: 'review' }
  if (paused) return { Icon: CirclePause, label: 'Paused', count: 0, tone: 'paused' }
  if (running) return { Icon: LoaderCircle, label: 'Running', count: running, tone: 'running' }
  if (failed) return { Icon: CircleAlert, label: 'Failed', count: failed, tone: 'failed' }
  return { Icon: MessageSquare, label: '', count: 0, tone: '' }
}

const compactCount = 4

export function Chats({ board, actions }: PanelProps) {
  const { t, number, locale } = useI18n()
  const [expanded, expand] = useState(false)
  const [query, search] = useState('')
  const [editing, edit] = useState('')
  const history = useRef<HTMLElement>(null)
  const searchField = useRef<HTMLInputElement>(null)
  const selected = board.threadId ?? 'main'
  useEffect(() => {
    expand(false)
    search('')
    edit('')
  }, [selected])

  function choose(id: string) {
    // The selected chat moves to the top. Reset the old scroll position
    // before the mobile drawer closes and loses its layout.
    history.current?.parentElement?.scrollTo({ top: 0 })
    actions.switchChat(id)
  }

  const threads = board.threads
  if (!threads?.length) return null
  const longList = threads.length > compactCount
  const filter = query.trim().toLocaleLowerCase(locale)
  // Keep the current chat and chats awaiting a decision within reach.
  const priority = (item: ThreadSummary) => (item.id === selected ? 2 : item.approvals ? 1 : 0)
  const items = threads
    .map((thread, i) => ({ thread, name: thread.title || t('Chat {number}', { number: i + 1 }) }))
    .filter(
      ({ name, thread }) =>
        !filter || thread.id === editing || name.toLocaleLowerCase(locale).includes(filter),
    )
    .sort(
      ({ thread: a }, { thread: b }) =>
        priority(b) - priority(a) || b.updated - a.updated || b.created - a.created,
    )
  const searchLabel = t(expanded ? 'Close search' : 'Search chats')
  const closeList = () => {
    expand(false)
    search('')
    edit('')
  }
  return (
    <section ref={history} className="chat-history" aria-label={t('Chats')}>
      <div className="team-title">
        <span>
          {t('Chats')} · {number(threads.length)}
        </span>
        {longList && (
          <button
            className="icon"
            title={searchLabel}
            aria-label={searchLabel}
            aria-expanded={expanded}
            onClick={() => {
              if (expanded) closeList()
              else {
                expand(true)
                requestAnimationFrame(() => searchField.current?.focus())
              }
            }}
          >
            {expanded ? <ChevronUp /> : <Search />}
          </button>
        )}
      </div>
      {expanded && (
        <input
          ref={searchField}
          type="search"
          className="chat-search"
          aria-label={t('Search chats')}
          placeholder={t('Search chats')}
          value={query}
          onChange={(e) => search(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Escape' || e.nativeEvent.isComposing) return
            e.stopPropagation()
            closeList()
          }}
        />
      )}
      {!items.length && <p className="muted text-sm px-3">{t('No matching chats')}</p>}
      {items.slice(0, expanded ? undefined : compactCount).map(({ thread, name }) => {
        const { id } = thread
        if (editing === id)
          return <Rename key={id} thread={thread} name={name} actions={actions} close={() => edit('')} />
        const { Icon, label, count, tone } = activity(thread)
        const rename = t('Rename chat {name}', { name })
        const detail = label && t(label) + (count > 1 ? ' · ' + number(count) : '')
        return (
          <div key={id} className={'chat-row' + (id === selected ? ' selected' : '')}>
            <button
              className="chat-switch"
              title={name + '\n' + t('Tasks') + ' · ' + number(thread.tasks)}
              aria-current={id === selected ? 'true' : undefined}
              onClick={() => choose(id)}
            >
              <Icon className={tone === 'running' ? 'running motion-safe:animate-spin' : tone} />
              <span className="min-w-0">
                <bdi className="block truncate">{name}</bdi>
                {detail && <small className={'block ' + tone}>{detail}</small>}
              </span>
            </button>
            <button className="icon" onClick={() => edit(id)} title={rename} aria-label={rename}>
              <Pencil />
            </button>
          </div>
        )
      })}
      {longList && (
        <button
          className="chat-more"
          aria-expanded={expanded}
          onClick={() => (expanded ? closeList() : expand(true))}
        >
          {expanded ? <ChevronUp /> : <ChevronDown />}
          {t(expanded ? 'Show fewer chats' : 'Show all chats')}
        </button>
      )}
    </section>
  )
}
