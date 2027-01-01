import { workspaceFetch } from './session'
import { memo, useEffect, useState } from 'react'
import {
  Braces,
  Check,
  ChevronRight,
  Code2,
  Copy,
  Download,
  FileCode2,
  FileText,
  Folder,
  GitCompareArrows,
  LoaderCircle,
  Monitor,
  PanelLeft,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  WrapText,
  X,
} from 'lucide-react'
import { chatUrl, type PanelProps } from './api'
import { Bot } from './art'
import { useI18n } from './i18n'

const modes = { Code: Code2, Diff: GitCompareArrows, Preview: Monitor }
type Mode = keyof typeof modes
type Document = { content: string; patch: string }
const divider = 'border-[var(--line)]'
const selected = 'bg-[var(--soft)] text-[var(--blue)]'
const toolbar = 'flex h-12 shrink-0 items-center gap-2 border-b px-3 ' + divider

function FileIcon({ path }: { path: string }) {
  if (/\.json$/i.test(path)) return <Braces className="shrink-0 text-amber-600" />
  if (/\.(?:md|txt)$/i.test(path)) return <FileText className="shrink-0 muted" />
  return <FileCode2 className={'shrink-0 ' + (/\.html?$/i.test(path) ? 'text-orange-500' : 'accent')} />
}

type TreeProps = { paths: string[]; path: string; removed: Set<string>; choose: (path: string) => void }

function FileTree({ paths, path, removed, choose, prefix = '' }: TreeProps & { prefix?: string }) {
  const { t } = useI18n()
  const folders = new Map<string, string[]>()
  const files: string[] = []
  for (const item of paths) {
    const slash = item.indexOf('/', prefix.length)
    if (slash < 0) files.push(item)
    else {
      const dir = item.slice(0, slash + 1)
      if (!folders.has(dir)) folders.set(dir, [])
      folders.get(dir)!.push(item)
    }
  }
  return (
    <>
      {[...folders].map(([dir, children]) => (
        <details open key={dir} className="[&[open]>summary>svg:first-child]:rotate-90">
          <summary className="flex cursor-pointer list-none items-center gap-1.5 rounded-lg px-1 py-2 hover:bg-[var(--bg)] [&::-webkit-details-marker]:hidden">
            <ChevronRight className="muted shrink-0" />
            <Folder className="accent shrink-0" />
            <span className="truncate" title={dir}>
              {dir.slice(prefix.length, -1)}
            </span>
          </summary>
          <div className={'ml-3 border-l pl-1 ' + divider}>
            <FileTree {...{ paths: children, path, removed, choose, prefix: dir }} />
          </div>
        </details>
      ))}
      {files.map((file) => (
        <button
          key={file}
          onClick={() => choose(file)}
          className={
            'flex w-full min-w-32 items-center gap-2 rounded-lg px-3 py-2.5 text-left ' +
            (path === file ? selected + ' font-medium' : 'hover:bg-[var(--bg)]')
          }
          aria-current={path === file ? 'true' : undefined}
          title={file}
        >
          <FileIcon path={file} />
          <span className={'truncate ' + (removed.has(file) ? 'line-through' : '')}>
            {file.slice(prefix.length)}
          </span>
          {removed.has(file) && (
            <span aria-label={t('Deleted')} title={t('Deleted')} className="ml-auto text-xs text-rose-500">
              −
            </span>
          )}
        </button>
      ))}
    </>
  )
}

function lines(text: string) {
  return text.replace(/\n$/, '').split('\n')
}

const Source = memo(function Source({ text, wrap }: { text: string; wrap: boolean }) {
  // One text node per column keeps large files responsive and makes copying code predictable.
  const numbers = wrap
    ? ''
    : lines(text)
        .map((_, i) => i + 1)
        .join('\n')
  return (
    <div className="flex min-w-full py-4">
      {!wrap && (
        <pre aria-hidden className="muted shrink-0 select-none pl-4 text-right opacity-75">
          {numbers}
        </pre>
      )}
      <pre
        className={
          'flex-1 px-4 ' + (wrap ? 'min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]' : 'whitespace-pre')
        }
      >
        {text}
      </pre>
    </div>
  )
})

const Diff = memo(function Diff({ patch, wrap }: { patch: string; wrap: boolean }) {
  const { t } = useI18n()
  const entries = lines(patch)
  const first = entries.findIndex((line) => line.startsWith('@@ '))
  if (first < 0)
    return (
      <p className="muted p-5 font-sans">
        {patch.startsWith('Index:')
          ? t('No changes in this file.')
          : patch === 'Diff too large'
            ? t('Diff too large')
            : patch}
      </p>
    )
  let old = 0,
    current = 0
  return (
    <div className={wrap ? 'w-full' : 'w-max min-w-full'}>
      {entries.slice(first).map((line, i) => {
        const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(line)
        if (hunk) {
          old = Number(hunk[1])
          current = Number(hunk[2])
          return (
            <div key={i} className={'px-4 py-1 ' + selected}>
              {line}
            </div>
          )
        }
        const add = line.startsWith('+'),
          del = line.startsWith('-')
        const info = line.startsWith('\\')
        const style = add ? 'bg-emerald-500/12' : del ? 'bg-rose-500/12' : ''
        return (
          <div key={i} className={'flex ' + style}>
            <span aria-hidden className="muted w-11 shrink-0 select-none text-right opacity-75">
              {!add && !info && old++}
            </span>
            <span aria-hidden className="muted w-11 shrink-0 select-none text-right opacity-75">
              {!del && !info && current++}
            </span>
            <span className={'mx-3 w-2 shrink-0 select-none ' + (add ? 'text-emerald-600' : 'text-rose-500')}>
              {(add || del) && line[0]}
            </span>
            <code
              className={
                'pr-4 ' + (wrap ? 'min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]' : 'whitespace-pre')
              }
            >
              {line === '\\ No newline at end of file'
                ? '\\ ' + t('No newline at end of file')
                : info
                  ? line
                  : line.slice(1)}
            </code>
          </div>
        )
      })}
    </div>
  )
})

const Statistics = memo(function Statistics({ file, diff }: { file: Document; diff: boolean }) {
  const { t, number } = useI18n()
  const count = lines(file.content).length
  const bytes = new Blob([file.content]).size
  const changes = diff && file.patch.startsWith('Index:') ? lines(file.patch).slice(4) : null
  return (
    <div
      className={
        'muted flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-t px-4 py-2 text-xs ' + divider
      }
    >
      {diff ? (
        <>
          <span>{t('Last verified change')}</span>
          {changes && (
            <>
              <span className="ml-auto text-emerald-600">
                +{number(changes.filter((line) => line.startsWith('+')).length)}
              </span>
              <span className="text-rose-500">
                −{number(changes.filter((line) => line.startsWith('-')).length)}
              </span>
            </>
          )}
        </>
      ) : (
        <>
          <span>
            {count === 1
              ? t('{count} line', { count: number(count) })
              : t('{count} lines', { count: number(count) })}
          </span>
          <span>
            {bytes === 1
              ? t('{count} byte', { count: number(bytes) })
              : t('{count} bytes', { count: number(bytes) })}
          </span>
          <span className="ml-auto">UTF-8</span>
        </>
      )}
    </div>
  )
})

function Viewer({
  path,
  diff,
  browse,
  thread,
}: {
  thread?: string
  path: string
  diff: boolean
  browse: () => void
}) {
  const { t } = useI18n()
  const [file, setFile] = useState<Document>()
  const [error, setError] = useState(false)
  const [retry, setRetry] = useState(0)
  const [wrap, setWrap] = useState(false)
  const [copied, setCopied] = useState<'' | 'Copied' | 'Copy failed'>('')
  useEffect(() => {
    const controller = new AbortController()
    workspaceFetch(chatUrl('/api/file?' + new URLSearchParams({ path }), thread), {
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res.ok) throw Error()
        const data = await res.json()
        if (!controller.signal.aborted) setFile(data)
      })
      .catch(() => {
        if (!controller.signal.aborted) setError(true)
      })
    return () => controller.abort()
  }, [path, retry, thread])
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(''), 1800)
    return () => clearTimeout(timer)
  }, [copied])
  const copyLabel = diff ? t('Copy diff') : t('Copy file')
  async function copy() {
    if (!file) return
    try {
      await navigator.clipboard.writeText(diff ? file.patch : file.content)
      setCopied('Copied')
    } catch {
      setCopied('Copy failed')
    }
  }
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className={toolbar}>
        <button
          className="icon lg:hidden!"
          aria-label={t('Browse files')}
          title={t('Browse files')}
          onClick={browse}
        >
          <PanelLeft />
        </button>
        <FileIcon path={path} />
        <span className="min-w-0 flex-1 truncate font-medium" title={path}>
          {path}
        </span>
        <span role="status" className="muted text-xs">
          {copied && t(copied)}
        </span>
        <button
          className={'icon ' + (wrap ? selected : '')}
          title={t('Wrap lines')}
          aria-label={t('Wrap lines')}
          aria-pressed={wrap}
          onClick={() => setWrap(!wrap)}
        >
          <WrapText />
        </button>
        <button className="icon" onClick={copy} title={copyLabel} aria-label={copyLabel} disabled={!file}>
          {copied === 'Copied' ? <Check className="text-emerald-600" /> : <Copy />}
        </button>
      </div>
      {!file ? (
        <div className="empty min-h-0 flex-1 gap-3">
          {error ? (
            <>
              <p>{t('Couldn’t load this file.')}</p>
              <button
                className="btn"
                onClick={() => {
                  setError(false)
                  setRetry(retry + 1)
                }}
              >
                {t('Try again')}
              </button>
            </>
          ) : (
            <LoaderCircle className="animate-spin muted" aria-label={t('Loading file')} />
          )}
        </div>
      ) : (
        <>
          <div
            key={diff ? 'diff' : 'code'}
            className="min-h-0 flex-1 overflow-auto font-mono text-[13px] leading-[1.65] [tab-size:2]"
            role="region"
            aria-label={diff ? t('File changes') : t('File contents')}
            tabIndex={0}
          >
            {diff ? <Diff patch={file.patch} wrap={wrap} /> : <Source text={file.content} wrap={wrap} />}
          </div>
          <Statistics file={file} diff={diff} />
        </>
      )}
    </div>
  )
}

function Preview({ version, html, thread }: { thread?: string; version: string; html: boolean }) {
  const { t } = useI18n()
  const [phone, setPhone] = useState(false)
  const [reload, setReload] = useState(0)
  if (!html)
    return (
      <div className="empty min-h-0 flex-1 gap-2 p-5 text-center">
        <Monitor className="accent" />
        <h2>{t('No HTML page yet')}</h2>
        <p className="muted">{t('Ask the Coordinator to add an index.html file to enable the preview.')}</p>
      </div>
    )
  return (
    <>
      <div className={toolbar}>
        <ShieldCheck className="text-emerald-600" />
        <span className="muted min-w-0 flex-1 truncate text-xs" title={t('Network access is disabled')}>
          {t('Sandboxed preview')}
        </span>
        <button
          className={'icon ' + (!phone ? selected : '')}
          aria-pressed={!phone}
          onClick={() => setPhone(false)}
          title={t('Full width')}
          aria-label={t('Full width')}
        >
          <Monitor />
        </button>
        <button
          className={'icon ' + (phone ? selected : '')}
          aria-pressed={phone}
          onClick={() => setPhone(true)}
          title={t('Mobile width')}
          aria-label={t('Mobile width')}
        >
          <Smartphone />
        </button>
        <button
          className="icon"
          title={t('Reload preview')}
          aria-label={t('Reload preview')}
          onClick={() => setReload(reload + 1)}
        >
          <RefreshCw />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-hidden bg-[var(--bg)]">
        <iframe
          key={version + '/' + reload}
          title={t('Generated app preview')}
          sandbox="allow-scripts allow-forms"
          referrerPolicy="no-referrer"
          className={
            'mx-auto block h-full w-full border-0 bg-white ' + (phone ? 'max-w-[390px] shadow-sm' : '')
          }
          src={chatUrl('/preview', thread)}
        />
      </div>
    </>
  )
}

export function Project({ board, actions, initial }: PanelProps & { initial?: string }) {
  const { t, number } = useI18n()
  const [mode, setMode] = useState<Mode>(initial && !board.files.includes(initial) ? 'Diff' : 'Code')
  const [chosen, setChosen] = useState(initial ?? '')
  const [browse, setBrowse] = useState(false)
  const files = board.files
  const verified = board.tasks.filter((t) => t.status === 'Done')
  const waiting = board.tasks.some((t) => t.status === 'Running' || t.status === 'Pending')
  // Removed files have a previous revision even though they are absent from the ZIP.
  const removed = new Set(verified.flatMap((t) => t.files).filter((file) => !files.includes(file)))
  const paths = mode === 'Diff' ? [...files, ...removed].sort() : files
  const path = paths.includes(chosen) ? chosen : paths.includes('index.html') ? 'index.html' : paths[0]
  const version = verified.map((t) => t.id + '-' + t.updated).join(',')
  const revision = verified
    .filter((t) => t.files.includes(path))
    .map((t) => t.updated)
    .join(',')
  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col gap-4 p-4 sm:gap-6 sm:p-6 lg:p-8">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3">
        <h2>{t('Project files')}</h2>
        {!!files.length && (
          <a
            href={chatUrl('/api/download', board.threadId)}
            download="relay-project.zip"
            className="btn primary"
          >
            <Download />
            {t('Download ZIP')}
          </a>
        )}
      </div>
      <div className="panel flex min-h-0 flex-1 flex-col overflow-hidden">
        {!files.length && !removed.size ? (
          <div className="empty min-h-0 flex-1 gap-3 overflow-auto p-6 text-center">
            <div className="relative mb-1" aria-hidden>
              <Bot size={78} id="B" />
              <span className="absolute -right-2 bottom-1 rounded-lg border-2 border-[var(--surface)] bg-[var(--soft)] p-1.5 accent">
                <Folder />
              </span>
            </div>
            <h2>{waiting ? t('Your team is building') : t('No project files yet')}</h2>
            <p className="muted max-w-xs">
              {waiting
                ? t('Files appear here as each task passes verification.')
                : t('Describe what you want to build in chat. Your team’s verified files will appear here.')}
            </p>
            <button className="btn primary mt-2" onClick={() => actions.go(waiting ? 'Task board' : 'Chat')}>
              {waiting ? t('View tasks') : t('Open chat')}
              <ChevronRight />
            </button>
          </div>
        ) : (
          <>
            <div
              className={
                'flex shrink-0 flex-wrap items-center gap-1 border-b p-2 sm:gap-2 sm:px-3 ' + divider
              }
            >
              {(Object.keys(modes) as Mode[]).map((name) => {
                const Icon = modes[name]
                return (
                  <button
                    key={name}
                    aria-pressed={mode === name}
                    className={
                      'flex items-center gap-1.5 rounded-lg px-2 py-2 text-[13px] font-medium sm:px-3 sm:text-sm ' +
                      (mode === name ? selected : 'muted hover:bg-[var(--bg)]')
                    }
                    onClick={() => {
                      setMode(name)
                      setBrowse(false)
                    }}
                  >
                    <Icon />
                    {t(name)}
                  </button>
                )
              })}
            </div>
            {mode === 'Preview' ? (
              <Preview
                thread={board.threadId}
                version={version}
                html={files.some((path) => /\.html?$/i.test(path))}
              />
            ) : (
              <div className="flex min-h-0 flex-1 text-sm">
                <div
                  role="navigation"
                  aria-label={t('Project file tree')}
                  className={
                    'min-h-0 w-full flex-col lg:flex lg:w-52 lg:border-r xl:w-60 ' +
                    divider +
                    (browse ? ' flex' : ' hidden')
                  }
                >
                  <div className={toolbar}>
                    <span className="font-medium">{t('Files')}</span>
                    <small>{number(paths.length)}</small>
                    <button
                      className="icon ml-auto lg:hidden!"
                      aria-label={t('Close files')}
                      onClick={() => setBrowse(false)}
                    >
                      <X />
                    </button>
                  </div>
                  <div className="min-h-0 flex-1 overflow-auto p-2">
                    <FileTree
                      {...{ paths, path, removed }}
                      choose={(file) => {
                        setChosen(file)
                        setBrowse(false)
                      }}
                    />
                  </div>
                </div>
                <div className={'min-h-0 min-w-0 flex-1 lg:flex ' + (browse ? 'hidden' : 'flex')}>
                  {path && (
                    <Viewer
                      thread={board.threadId}
                      key={path + '|' + revision}
                      path={path}
                      diff={mode === 'Diff'}
                      browse={() => setBrowse(true)}
                    />
                  )}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </section>
  )
}
