import { useState, useEffect, useRef, lazy, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import {
  MessageSquare,
  MessagesSquare,
  Workflow,
  Columns3,
  FolderClosed,
  Settings as Cog,
  Moon,
  Sun,
  PanelLeft,
  Plus,
  Pause,
  Play,
  Square,
  Terminal,
  Plug,
  Menu,
  X,
  LoaderCircle,
  ChevronRight,
  Users,
  LogOut,
  ChartNoAxesColumn,
} from 'lucide-react'
import type { Agent, Board } from '../engine/types'
import { LanguagePicker } from './LanguagePicker'
import { Login } from './Auth'
import { auth, useSession, refreshSession, type Session } from './session'
import { LocaleProvider, useI18n } from './i18n'
import '@fontsource-variable/noto-sans-thai/index.css'
import { post, type Page, type Actions, type PanelProps } from './api'
import { subscribeBoard } from './board-stream'
import { Dialog, AgentLine, ReloadPanel } from './components'
import { RecoveryNotice, ProposalNotice, reviewLimits } from './Recovery'
import { NineRouterOffer } from './NineRouter'
import { Chats, NewChat } from './Chats'
import { NewTask } from './NewTask'
import { Chat } from './Chat'
import { Agents, TaskBoard, TaskDetail } from './Board'
import { Settings, AgentEditor } from './Settings'
import { Project } from './Project'
import { Graph } from './graph/Graph'
import '@fontsource-variable/inter/index.css'
import '@fontsource-variable/manrope/index.css'
import './style.css'
import './replies.css'

const Analytics = lazy(() =>
  import('./analytics/Analytics')
    .then(({ Analytics }) => ({ default: Analytics }))
    .catch(() => ({ default: ReloadPanel })),
)
const TeamMessages = lazy(() =>
  import('./TeamMessages')
    .then(({ TeamMessages }) => ({ default: TeamMessages }))
    .catch(() => ({ default: ReloadPanel })),
)
const nav = [
  ['Chat', MessageSquare],
  ['Task board', Columns3],
  ['Exploration graph', Workflow],
  ['Project', FolderClosed],
  ['Agents', Users],
  ['Team messages', MessagesSquare],
] as const
function App() {
  const { t } = useI18n()
  const session = useSession()
  const [dark, theme] = useState(() => localStorage.theme === 'dark')
  const toggle = () => theme(!dark)
  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark)
    localStorage.theme = dark ? 'dark' : 'light'
  }, [dark])
  if (!session)
    return (
      <div className="empty min-h-dvh">
        <LoaderCircle className="animate-spin" />
        {t('Connecting to Relay…')}
      </div>
    )
  const props = { session, dark, toggle }
  return session.stage === 'ready' ? <Workspace {...props} /> : <Login {...props} />
}
function ApprovalNotice({
  board,
  actions,
  approval: a,
}: PanelProps & { approval: Board['approvals'][number] }) {
  const { t, number, money } = useI18n()
  const [busy, setBusy] = useState(false)
  const task = board.tasks.find((task) => task.id === a.task)
  const decide = async (allow: boolean) => {
    if (busy || board.paused) return
    setBusy(true)
    if (!(await actions.run('approval', { id: a.id, allow }))) setBusy(false)
  }
  return (
    <div className="approval">
      {a.mcp ? <Plug /> : <Terminal />}
      <div className="flex-1 min-w-0">
        <b>
          {a.mcp
            ? t('Agent {agent} requests MCP tool {tool}', { agent: a.agent, tool: a.mcp })
            : t(
                a.verification
                  ? 'Agent {agent} · {task} requests a verification command'
                  : 'Agent {agent} · {task} requests a sandbox command',
                { agent: a.agent, task: a.task },
              )}
        </b>
        <pre>{a.command}</pre>
        {task && (
          <small>
            {t('Attempt {attempt} · {steps} / {limit} steps · {cost} of {budget}', {
              attempt: number(task.attempt),
              steps: number(task.steps),
              limit: number(board.limits.maxSteps),
              cost: money(task.cost),
              budget: money(board.limits.maxCost),
            })}
          </small>
        )}
        {task && task.steps >= board.limits.maxSteps && (
          <p role="status">
            <button className="accent underline text-left" onClick={() => reviewLimits(actions)}>
              {t('No steps left after this request. Raise the limit in Settings to keep working.')}
            </button>
          </p>
        )}
      </div>
      <button disabled={board.paused || busy} className="btn" onClick={() => decide(false)}>
        {t('Reject')}
      </button>
      <button disabled={board.paused || busy} className="btn primary" onClick={() => decide(true)}>
        {t('Approve')}
      </button>
    </div>
  )
}
function currentThread() {
  return new URL(location.href).searchParams.get('chat') || 'main'
}
function chatLink(id: string, replace = false) {
  const url = new URL(location.href)
  if (id === 'main') url.searchParams.delete('chat')
  else url.searchParams.set('chat', id)
  if (replace) history.replaceState(null, '', url)
  else history.pushState(null, '', url)
}

function Workspace({ session, dark, toggle }: { session: Session; dark: boolean; toggle: () => void }) {
  const { t, money, event, number } = useI18n()
  const [board, set] = useState<Board>()
  const [thread, selectThread] = useState(currentThread)
  // Only keep composers that have been visited in this signed-in tab.
  // Their draft text and attachments stay in memory and are cleared on logout.
  const [visited, remember] = useState<string[]>([])
  const switching = useRef(0)
  const [connected, online] = useState(false)
  const [page, setPage] = useState<Page>('Chat')
  const [fold, collapse] = useState(false)
  const [open, expose] = useState(false)
  const [selected, select] = useState('A')
  const [teamBuild, setTeamBuild] = useState('')
  const [file, loadFile] = useState<string>()
  const [modal, show] = useState<
    | { type: 'agent'; agent?: Agent; provider?: '9router' }
    | { type: 'stop' }
    | { type: 'newTask' }
    | { type: 'task'; id: string }
  >()
  const [error, alert] = useState('')
  const close = () => show(undefined)
  useEffect(() => {
    let subscribed = true
    const stop = subscribeBoard(
      (next) => {
        if (!subscribed) return
        const id = next.threadId ?? 'main'
        if (id !== thread) {
          // A restored backup may no longer contain the linked chat.
          chatLink(id, true)
          selectThread(id)
          go('Chat')
        }
        remember((previous) => {
          const existing = new Set(next.threads?.map((row) => row.id) ?? [id])
          if (previous.includes(id) && previous.every((t) => existing.has(t))) return previous
          return [...previous.filter((t) => t !== id && existing.has(t)), id]
        })
        set(next)
        online(true)
      },
      () => {
        online(false)
        void refreshSession()
      },
      thread,
    )
    return () => {
      subscribed = false
      stop()
    }
  }, [session.expiresAt, thread])
  useEffect(() => {
    const back = () => switchTo(currentThread(), false)
    window.addEventListener('popstate', back)
    return () => window.removeEventListener('popstate', back)
  }, [])
  useEffect(() => {
    const hide = (e: KeyboardEvent) => {
      if (e.key === 'Escape') expose(false)
    }
    window.addEventListener('keydown', hide)
    return () => window.removeEventListener('keydown', hide)
  }, [])
  useEffect(() => {
    if (error) {
      const id = setTimeout(() => alert(''), 6500)
      return () => clearTimeout(id)
    }
  }, [error])
  const go = (page: Page) => {
    loadFile(undefined)
    setTeamBuild('')
    setPage(page)
    close()
    expose(false)
  }
  function switchTo(id: string, push = true) {
    switching.current++
    if (push && id !== currentThread()) chatLink(id)
    selectThread(id)
    alert('')
    go('Chat')
  }
  const actions: Actions = {
    go,
    switchChat: (id) => switchTo(id),
    newChat: async () => {
      const request = ++switching.current
      try {
        const result = await post('chats', {})
        if (result.id && switching.current === request) switchTo(result.id)
      } catch (error) {
        alert((error as Error).message)
      }
    },
    newTask: () => {
      if (!board || (board.threadId ?? 'main') !== thread) return
      expose(false)
      show({ type: 'newTask' })
    },
    renameChat: async (title, id) => {
      try {
        await post('chats/rename', { title }, undefined, id)
        return true
      } catch (error) {
        alert((error as Error).message)
        return false
      }
    },
    openFile: (path) => {
      go('Project')
      loadFile(path)
    },
    edit: (agent, provider) => {
      expose(false)
      show({ type: 'agent', agent, provider })
    },
    details: (id) => show({ type: 'task', id }),
    showTeam: (batch) => {
      go('Team messages')
      setTeamBuild(batch)
    },
    showAgent: (id) => {
      select(id)
      go('Agents')
    },
    run: async (path, data) => {
      try {
        await post(path, data, undefined, board?.threadId)
        return true
      } catch (e) {
        alert((e as Error).message)
        return false
      }
    },
  }
  if (!board)
    return (
      <div className="empty min-h-dvh">
        <LoaderCircle className="animate-spin" />
        {t('Connecting to Relay…')}
      </div>
    )
  const threadId = board.threadId ?? 'main'
  const current = board.threads?.find((c) => c.id === threadId)
  const changing = threadId !== thread
  const scopeName = page === 'Usage & Analytics' || page === 'Settings' ? t('All chats') : current?.title
  const active = board.tasks.filter((t) => !['Done', 'Failed'].includes(t.status)).length
  const usage = Object.values(board.usage)
  const cost = usage.reduce((n, m) => n + m.cost, 0)
  const tokenCount = usage.reduce((n, m) => n + m.input + m.output, 0)
  const selectedTask = modal?.type === 'task' && board.tasks.find((t) => t.id === modal.id)
  const props = { board, actions }
  const control = (action: string) => actions.run('control', { action })
  return (
    <div className="shell">
      {open && <button className="shade" aria-label={t('Close menu')} onClick={() => expose(false)} />}
      <aside className={(open ? 'open ' : '') + (fold ? 'fold' : '')}>
        <div className="brand">
          <img src="/relay.svg" alt="" />
          Relay
          <button
            aria-label={t('Close navigation')}
            className="icon mobile ml-auto"
            onClick={() => expose(false)}
          >
            <X />
          </button>
        </div>
        <div className="flex-1 overflow-auto px-4">
          <NewChat {...props} />
          <nav>
            {nav.map(([title, Icon]) => (
              <button
                key={title}
                className={'nav ' + (page === title ? 'active' : '')}
                onClick={() => go(title)}
              >
                <Icon />
                {t(title)}
                {title === 'Task board' && active > 0 && <span className="count">{number(active)}</span>}
              </button>
            ))}
          </nav>
          <Chats {...props} />
          <div className="team-title">
            {t('Your team')}
            <button
              title={t('Add agent')}
              aria-label={t('Add agent')}
              className="icon"
              onClick={() => actions.edit()}
            >
              <Plus />
            </button>
          </div>
          {board.agents.map((a) => (
            <button
              key={a.id}
              className={'agent ' + (page === 'Agents' && selected === a.id ? 'active' : '')}
              onClick={() => actions.showAgent(a.id)}
            >
              <AgentLine agent={a} activity={board.activity[a.id]} />
              <ChevronRight className="chev" />
            </button>
          ))}
        </div>
        <div className="px-4 pb-4">
          <button
            className={'usage ' + (page === 'Usage & Analytics' ? 'chosen' : '')}
            aria-label={t('Usage & Analytics')}
            aria-current={page === 'Usage & Analytics' ? 'page' : undefined}
            onClick={() => go('Usage & Analytics')}
          >
            <span className="flex gap-2 items-center">
              <ChartNoAxesColumn />
              {t('Usage & Analytics')}
              <ChevronRight className="ml-auto" />
            </span>
            <span className="flex items-center justify-between mt-2 w-full">
              <small>{t('{count} tokens', { count: tokenCount })}</small>
              <b>{money(cost)}</b>
            </span>
          </button>
          <div className="flex items-center gap-2">
            <button className={'nav ' + (page === 'Settings' ? 'active' : '')} onClick={() => go('Settings')}>
              <Cog />
              {t('Settings')}
            </button>
            <button
              className="icon shrink-0"
              title={t('Sign out of Relay')}
              aria-label={t('Sign out of Relay')}
              onClick={() => void auth('logout').catch((e) => alert(e.message))}
            >
              <LogOut />
            </button>
          </div>
        </div>
      </aside>
      <main aria-busy={changing}>
        {changing && (
          <div className="empty flex-1">
            <LoaderCircle className="animate-spin" />
            {t('Connecting to Relay…')}
          </div>
        )}
        <div className={changing ? 'hidden' : 'contents'} inert={changing} key={threadId}>
          <header className="bar mainbar">
            <div className="flex gap-3 items-center min-w-0">
              <button
                className="icon desktop"
                onClick={() => collapse(!fold)}
                aria-label={t('Toggle sidebar')}
              >
                <PanelLeft />
              </button>
              <button className="icon mobile" onClick={() => expose(true)} aria-label={t('Open navigation')}>
                <Menu />
              </button>
              <span className="divider desktop" />
              <b className="truncate" title={scopeName}>
                {page === 'Chat' ? current?.title || t('Coordinator chat') : t(page)}
                {page !== 'Chat' && scopeName && (
                  <span className="muted font-normal max-sm:hidden"> · {scopeName}</span>
                )}
              </b>
            </div>
            <div className="flex gap-2 sm:gap-3 items-center">
              {(active > 0 || board.paused || board.replying > 0) && (
                <>
                  <button
                    className="btn control"
                    title={t(board.paused ? 'Resume' : 'Pause')}
                    onClick={() => control(board.paused ? 'resume' : 'pause')}
                  >
                    {board.paused ? <Play /> : <Pause />}
                    <span>{t(board.paused ? 'Resume' : 'Pause')}</span>
                  </button>
                  <button
                    className="btn control danger"
                    title={t('Stop')}
                    onClick={() => show({ type: 'stop' })}
                  >
                    <Square />
                    <span>{t('Stop')}</span>
                  </button>
                </>
              )}
              <span className={'connection ' + (connected ? '' : 'lost')}>
                <i />
                {t(connected ? 'Connected' : 'Reconnecting')}
              </span>
              <span className="divider" />
              <LanguagePicker />
              <button className="icon" onClick={toggle} aria-label={t(dark ? 'Light mode' : 'Dark mode')}>
                {dark ? <Sun /> : <Moon />}
              </button>
            </div>
          </header>
          {board.paused && (
            <p className="approval">
              {t('Work paused. Running model calls can finish. Chat stays available.')}
            </p>
          )}
          <div className="max-h-[35vh] overflow-auto">
            {board.approvals.map((a) => (
              <ApprovalNotice key={a.id} {...props} approval={a} />
            ))}
            {board.proposals?.map((proposal) => (
              <ProposalNotice key={proposal.id} board={board} proposal={proposal} />
            ))}
            {page === 'Chat' && board.nineRouter?.choice === 'ask' && <NineRouterOffer {...props} />}
            {page === 'Chat' && <RecoveryNotice {...props} />}
          </div>
        </div>
        {visited.map((id) => (
          <Chat key={id} {...props} visible={!changing && id === threadId && page === 'Chat'} />
        ))}
        {changing || page === 'Chat' ? null : page === 'Task board' ? (
          <TaskBoard {...props} />
        ) : page === 'Agents' ? (
          <Agents {...props} selected={selected} />
        ) : page === 'Usage & Analytics' || page === 'Team messages' ? (
          <Suspense
            fallback={
              <div className="empty">
                <LoaderCircle className="animate-spin" />
              </div>
            }
          >
            {page === 'Team messages' ? (
              <TeamMessages {...props} key={teamBuild} initial={teamBuild} />
            ) : (
              <Analytics board={board} />
            )}
          </Suspense>
        ) : page === 'Settings' ? (
          <Settings {...props} session={session} />
        ) : page === 'Exploration graph' ? (
          <Graph {...props} />
        ) : (
          <Project {...props} initial={file} />
        )}
      </main>
      {modal?.type === 'newTask' && <NewTask {...props} close={close} />}
      {modal?.type === 'agent' && (
        <AgentEditor {...props} agent={modal.agent} preferredProvider={modal.provider} close={close} />
      )}
      {selectedTask && <TaskDetail key={selectedTask.id} {...props} task={selectedTask} close={close} />}
      {modal?.type === 'stop' && (
        <Dialog title={t('Stop work in this chat?')} close={close}>
          {current?.title && <b className="block break-words mb-2">{current.title}</b>}
          <p>{t('All unfinished tasks will be marked as failed. You can retry them individually.')}</p>
          <div className="flex justify-end gap-2 mt-6">
            <button className="btn" onClick={close}>
              {t('Cancel')}
            </button>
            <button
              className="btn danger"
              onClick={() => {
                control('stop')
                close()
              }}
            >
              {t('Stop this chat only')}
            </button>
          </div>
        </Dialog>
      )}
      {error && (
        <button className="toast" onClick={() => alert('')}>
          {event(error)}
          <X />
        </button>
      )}
    </div>
  )
}
createRoot(document.getElementById('root')!).render(
  <LocaleProvider>
    <App />
  </LocaleProvider>,
)
