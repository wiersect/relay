import { ReasoningButton } from './Reasoning'
import { Extensions } from './Extensions'
import './commands.css'
import { useAttachments } from './attachments'
import { Microphone, Pickers, Staging, SentFiles, Transcription } from './Media'
import { useState, useRef, useEffect } from 'react'
import {
  ArrowUp,
  ArrowUpRight,
  ChevronDown,
  CheckCheck,
  ListChecks,
  MessagesSquare,
  NotebookPen,
  Wallet,
  Box,
  SquareKanban,
  LoaderCircle,
  Logs,
  SlidersHorizontal,
  SquareSlash,
  BookOpen,
  Plug,
} from 'lucide-react'
import { Hero, Landscape } from './art'
import { Avatar } from './components'
import { ReplyMarkdown } from './ReplyMarkdown'
import { useI18n } from './i18n'
import { type PanelProps } from './api'

const ideas = [
  {
    label: 'Habit tracker',
    icon: ListChecks,
    brief: 'Build a daily habit tracker where I can add habits and check them off each day.',
  },
  {
    label: 'Notes app',
    icon: NotebookPen,
    brief: 'Create a quick notes app for writing and organizing ideas.',
  },
  {
    label: 'Expense tracker',
    icon: Wallet,
    brief: 'Build an expense tracker with a running total and a simple form to add expenses.',
  },
]
// Keep unsent work in this signed-in tab when the owner checks a different page.
// Hidden chat renders no DOM, and signing out unmounts it with the workspace.
export function Chat({ board, actions, visible }: PanelProps & { visible: boolean }) {
  const { t, time, locale, label, event, number } = useI18n()
  const [draft, set] = useState('')
  const media = useAttachments()
  const [drag, dragging] = useState(false)
  const [sending, busy] = useState(false)
  const [menu, toggle] = useState(false)
  const [library, manage] = useState<'skill' | 'mcp'>()
  const [hidden, hide] = useState(false)
  const suggestions =
    !hidden && /^\/[a-z]*$/.test(draft)
      ? (['skill', 'mcp', 'agent', 'task'] as const).filter((s) => ('/' + s).startsWith(draft))
      : []
  const box = useRef<HTMLTextAreaElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const fresh = !board.chat.length
  const a = board.agents[0]
  const modelName = a.provider === 'mock' ? t('Mock model') : a.model || label(a.provider)
  const disabled = sending || media.busy || media.recording !== undefined
  const canSend = !disabled && !!(draft.trim() || media.items.length)
  function openLibrary(section: 'skill' | 'mcp') {
    toggle(false)
    if (['/skill', '/mcp'].some((command) => command.startsWith(draft.trim()))) set('')
    manage(section)
  }
  function shortcut(section: 'skill' | 'mcp' | 'agent' | 'task') {
    if (section === 'skill' || section === 'mcp') return openLibrary(section)
    set('/' + section + ' ')
    box.current?.focus()
  }
  function insert(command: string) {
    const direct = command.startsWith('/mcp ')
    const before = draft.replace(/^\/skill\s+\S+\s*/, '')
    if (direct && !draft.startsWith('/mcp ')) previous.current = draft
    const value = direct ? command : command + (before.startsWith('/mcp ') ? previous.current : before)
    set(value)
    requestAnimationFrame(() => {
      box.current?.focus()
      box.current?.setSelectionRange(
        direct ? value.length - 1 : value.length,
        direct ? value.length - 1 : value.length,
      )
    })
  }
  const previous = useRef('')
  useEffect(() => {
    if (!drag) return
    const clear = () => dragging(false)
    window.addEventListener('dragend', clear)
    window.addEventListener('drop', clear)
    return () => {
      window.removeEventListener('dragend', clear)
      window.removeEventListener('drop', clear)
    }
  }, [drag])
  useEffect(() => {
    if (box.current) {
      box.current.style.height = 'auto'
      box.current.style.height = box.current.scrollHeight + 'px'
    }
  }, [draft, locale, visible])
  useEffect(() => {
    if (list.current) list.current.scrollTop = list.current.scrollHeight
  }, [board.chat.length, board.replying, visible])
  useEffect(() => {
    if (visible) return
    toggle(false)
    dragging(false)
    if (media.recording !== undefined) media.cancel()
  }, [visible, media.recording])
  if (!visible) return null
  async function send(text: string) {
    if (!canSend) return
    if (text.trim() === '/skill' || text.trim() === '/mcp' || text.trim() === '/') {
      openLibrary(text.trim() === '/mcp' ? 'mcp' : 'skill')
      return
    }
    if (text.length > 24000) {
      media.fail('Use at most {max} characters.')
      return
    }
    busy(true)
    try {
      const attachments = await media.encode()
      if (await actions.run('chat', { text, locale, attachments })) {
        set(text.startsWith('/mcp ') ? previous.current : '')
        previous.current = ''
        media.clear()
        toggle(false)
      }
    } catch {
      media.fail('Choose a valid, nonempty file.')
    } finally {
      busy(false)
    }
    box.current?.focus()
  }
  const composer = (
    <div
      className={'composer ' + (fresh ? '' : 'compact') + (drag ? ' dropping' : '')}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault()
          if (!disabled) dragging(true)
        }
      }}
      onDragLeave={(e) => {
        if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget))
          dragging(false)
      }}
      onDrop={(e) => {
        e.preventDefault()
        dragging(false)
        if (!disabled) void media.add(Array.from(e.dataTransfer.files))
      }}
      onPaste={(e) => {
        if (e.clipboardData.files.length) {
          e.preventDefault()
          if (!disabled) void media.add(Array.from(e.clipboardData.files))
        }
      }}
    >
      {drag && <div className="drop-hint">{t('Drop files here')}</div>}
      {library && (
        <Extensions board={board} initial={library} close={() => manage(undefined)} insert={insert} />
      )}
      {suggestions.length > 0 && (
        <div className="slash-commands panel">
          {suggestions.map((section) => (
            <button type="button" key={section} onClick={() => shortcut(section)}>
              {section === 'skill' ? (
                <BookOpen />
              ) : section === 'mcp' ? (
                <Plug />
              ) : section === 'agent' ? (
                <SlidersHorizontal />
              ) : (
                <SquareKanban />
              )}
              <b>/{section}</b>
              <span>
                {t({ skill: 'Skills', mcp: 'MCP servers', agent: 'Agents', task: 'Tasks' }[section])}
              </span>
            </button>
          ))}
        </div>
      )}
      {/^\/(?:agent|task)\s+$/.test(draft) && (
        <div className="text-xs muted text-left mb-2">
          {draft.startsWith('/agent') ? 'on · off · restart' : 'withdraw · retry · reassign · add'}
          <code className="block accent">
            {draft.startsWith('/agent') ? '/agent off B' : '/task reassign T1 C'}
          </code>
        </div>
      )}
      <Staging state={media} agent={a} disabled={disabled} />
      {media.transcribing && (
        <Transcription
          agents={board.agents}
          item={media.transcribing}
          close={() => media.transcribe(undefined)}
          onText={(text) => {
            set((value) => (value ? value + '\n' + text : text))
            media.markTranscribed(media.transcribing!.id)
            box.current?.focus()
          }}
        />
      )}
      <textarea
        readOnly={sending}
        ref={box}
        placeholder={t(
          fresh ? 'Describe what you want to build…' : 'Ask about progress or give the team a new task…',
        )}
        value={draft}
        onChange={(e) => {
          set(e.target.value)
          hide(false)
        }}
        aria-label={t('Message the Coordinator')}
        maxLength={24000}
        rows={1}
        onKeyDown={(e) => {
          if (e.key === 'Escape') hide(true)
          if (e.key === 'Tab' && suggestions.length === 1) {
            e.preventDefault()
            shortcut(suggestions[0])
            return
          }
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault()
            void send(draft)
          }
        }}
      />
      <div className="composer-tools">
        {media.recording === undefined && (
          <>
            <Pickers state={media} disabled={disabled} />
            <div className="model-choice">
              <button
                className="model"
                aria-label={modelName}
                onClick={() => toggle(!menu)}
                aria-expanded={menu}
              >
                <Box />
                <span className="truncate">{modelName}</span>
                <ChevronDown />
              </button>
              {menu && (
                <>
                  <div className="fixed inset-0 z-20" onClick={() => toggle(false)} />
                  <div className="model-pop panel">
                    <div className="flex gap-3 items-center">
                      <Avatar id="A" />
                      <div>
                        <b>{a.name}</b>
                        <small className="block">{label(a.provider)}</small>
                      </div>
                    </div>
                    <p>
                      {a.provider === 'mock'
                        ? t('Offline demo with built-in app templates. Connect a model for custom builds.')
                        : a.model || t('Using the CLI default')}
                    </p>
                    <button
                      className="btn w-full"
                      onClick={() => {
                        toggle(false)
                        actions.edit(a)
                      }}
                    >
                      <SlidersHorizontal />
                      {t('Configure model')}
                    </button>
                  </div>
                </>
              )}
            </div>
            <ReasoningButton agent={a} active={!!board.activity[a.id]} edit={() => actions.edit(a)} />
            <button
              className="icon slash-trigger"
              title={t('Skills & MCP') + ' · /skill · /mcp'}
              aria-label={t('Skills & MCP')}
              aria-haspopup="dialog"
              disabled={disabled}
              onClick={() => openLibrary('skill')}
            >
              <SquareSlash />
            </button>
          </>
        )}
        <Microphone state={media} disabled={disabled} />
        {media.recording === undefined && (
          <button
            aria-label={t(sending ? 'Sending…' : 'Send message')}
            className="send"
            disabled={!canSend}
            onClick={() => send(draft)}
          >
            {sending ? <LoaderCircle className="animate-spin" /> : <ArrowUp />}
          </button>
        )}
      </div>
    </div>
  )
  if (fresh)
    return (
      <section className="welcome">
        <div className="intro">
          <Landscape />
          <div className="relative">
            <Hero />
            <h1>{t('What should we build?')}</h1>
            <p>{t('Describe your idea and I’ll coordinate the team.')}</p>
          </div>
          {composer}
          <div className="ideas">
            {ideas.map(({ label, icon: Icon, brief }) => (
              <button
                key={label}
                onClick={() => {
                  set(t(brief))
                  box.current?.focus()
                }}
              >
                <Icon />
                {t(label)}
              </button>
            ))}
          </div>
        </div>
      </section>
    )
  const builds = new Map(board.tasks.map((task) => [task.id, task.batch]))
  const counts = new Map<string, number>()
  for (const mail of board.messages) {
    const batch = builds.get(mail.task ?? '') ?? builds.get(mail.related ?? '')
    if (batch) counts.set(batch, (counts.get(batch) ?? 0) + 1)
  }
  return (
    <div className="flex-1 flex flex-col min-h-0">
      <div className="overflow-y-auto flex-1 min-h-0 p-5" ref={list}>
        <div className="max-w-[760px] mx-auto space-y-7 py-4" aria-live="polite">
          {board.chat.map((m) => {
            const tasks = board.tasks.filter((t) => t.batch === m.replyTo)
            const done = tasks.filter((t) => t.status === 'Done').length
            return m.from === 'user' ? (
              <div key={m.id} className="flex justify-end">
                <div className="user-msg">
                  {m.attachments?.length ? <SentFiles thread={board.threadId} files={m.attachments} /> : null}
                  {m.text && <span>{m.text}</span>}
                </div>
              </div>
            ) : (
              <article key={m.id} className="flex items-start gap-3">
                <Avatar id="A" />
                <div className="flex-1 min-w-0">
                  <div className="flex gap-2 items-center mb-1">
                    <b>{a.name}</b>
                    <small>{time(m.at)}</small>
                  </div>
                  {m.text.startsWith('Coordinator error · ') || m.text === 'Stopped by user.' || m.direct ? (
                    <p className="whitespace-pre-wrap break-words leading-6">{event(m.text)}</p>
                  ) : (
                    <ReplyMarkdown text={m.text} />
                  )}
                  {m.text.startsWith('Coordinator error · ') && (
                    <button className="btn mt-3" onClick={() => actions.edit(a)}>
                      <SlidersHorizontal /> {t('Agent settings')}
                    </button>
                  )}
                  {tasks.length > 0 && (
                    <div className="panel mt-4 overflow-hidden">
                      <button className="task-line" onClick={() => actions.go('Task board')}>
                        <SquareKanban />
                        <b className="flex-1 text-left">{t('Task board')}</b>
                        <small>{t('{done} of {total} verified', { done, total: tasks.length })}</small>
                        <ArrowUpRight />
                      </button>
                      {tasks.map((task) => (
                        <button
                          className="task-line"
                          key={task.id}
                          onClick={() => actions.details(task.id)}
                        >
                          <Avatar id={task.owner} size={27} />
                          <span className="flex-1 text-left">{task.title}</span>
                          <span className={'status ' + task.status}>
                            {t(task.held ? 'On hold' : task.status)}
                          </span>
                        </button>
                      ))}
                      {counts.has(tasks[0].batch) && (
                        <button className="task-line" onClick={() => actions.showTeam(tasks[0].batch)}>
                          <MessagesSquare />
                          <span className="flex-1 text-left">{t('Team messages')}</span>
                          <small>{number(counts.get(tasks[0].batch)!)}</small>
                          <ArrowUpRight />
                        </button>
                      )}
                      {done === tasks.length && (
                        <button className="task-line accent" onClick={() => actions.go('Project')}>
                          <CheckCheck />
                          {t('View project')}
                          <ArrowUpRight />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </article>
            )
          })}
          {!!board.replying && (
            <div className="flex gap-2 items-center muted">
              <LoaderCircle className="animate-spin" />
              {t('{name} is thinking…', { name: a.name })}
            </div>
          )}
        </div>
      </div>
      <div className="chat-bottom w-full max-w-[800px] mx-auto p-4 sm:p-5">
        {composer}
        <button
          className="flex items-center gap-2 mx-auto mt-3 text-xs muted hover:underline"
          onClick={() => actions.go('Agents')}
        >
          <Logs />
          {board.paused
            ? t('Work paused')
            : t('{count} active', { count: Object.keys(board.activity).length })}{' '}
          · {t('View agent logs')}
        </button>
      </div>
    </div>
  )
}
