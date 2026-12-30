import { useEffect, useRef, useState, type FormEvent } from 'react'
import {
  BookOpen,
  Check,
  ChevronDown,
  CircleAlert,
  FileArchive,
  FileCode2,
  FileText,
  KeyRound,
  LoaderCircle,
  Plus,
  Plug,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Upload,
  Users,
  Wrench,
} from 'lucide-react'
import type { Library } from '../engine/extensions'
import type { Board } from '../engine/types'
import { post } from './api'
import { base64 } from './attachments'
import { Avatar, Dialog } from './components'
import { useI18n } from './i18n'
import { workspaceFetch } from './session'
import './extensions.css'

type Tab = 'skill' | 'mcp'
type Skill = Library['skills'][number]
type Server = Library['servers'][number]
type Props = {
  board: Board
  initial: Tab
  close: () => void
  insert?: (text: string) => void
}
type Save = (body: object) => Promise<void>

async function readLibrary(signal?: AbortSignal): Promise<Library> {
  const response = await workspaceFetch('/api/extensions', { signal })
  if (!response.ok) throw Error('Request failed')
  return response.json()
}

function ErrorLine({ message }: { message: string }) {
  const { t } = useI18n()
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (message) ref.current?.scrollIntoView({ block: 'nearest' })
  }, [message])
  if (!message) return null
  return (
    <div role="alert" ref={ref} className="ext-error">
      <CircleAlert />
      {t(message)}
    </div>
  )
}

function useAction() {
  const [busy, pending] = useState(false)
  const [error, fail] = useState('')
  async function run(action: () => Promise<void>) {
    if (busy) return
    pending(true)
    fail('')
    try {
      await action()
    } catch (e) {
      fail(e instanceof Error && !(e instanceof TypeError) ? e.message : 'Request failed')
    } finally {
      pending(false)
    }
  }
  return { busy, error, fail, run }
}

function SkillImport({ save, cancel }: { save: Save; cancel?: () => void }) {
  const { t } = useI18n()
  const { busy, error, fail, run } = useAction()
  const [paste, mode] = useState(false)
  const [markdown, edit] = useState('')
  const [file, select] = useState<File>()
  const [over, highlight] = useState(false)
  const picker = useRef<HTMLInputElement>(null)
  function pick(files: FileList | null) {
    highlight(false)
    if (busy || !files?.length) return
    const selected = files[0]
    select(undefined)
    if (files.length !== 1 || !selected.size || !/[.](md|zip)$/i.test(selected.name))
      return fail('Choose one Markdown file or ZIP.')
    if (selected.size > (/[.]zip$/i.test(selected.name) ? 1024 : 64) * 1024)
      return fail('The skill package is too large.')
    fail('')
    select(selected)
  }
  function submit(e: FormEvent) {
    e.preventDefault()
    void run(async () => {
      if (paste) {
        if (new TextEncoder().encode(markdown).length > 65536)
          throw Error('The skill package is too large.')
        return save({ action: 'import', markdown })
      }
      if (!file) return
      if (/[.]zip$/i.test(file.name)) return save({ action: 'import', zip: await base64(file) })
      let source: string
      try {
        source = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
      } catch {
        throw Error('Choose one Markdown file or ZIP.')
      }
      await save({ action: 'import', markdown: source })
    })
  }
  const Icon = file ? (/[.]zip$/i.test(file.name) ? FileArchive : FileText) : Upload
  return (
    <form method="post" className="ext-form" onSubmit={submit}>
      <fieldset disabled={busy}>
        <div className="ext-pair">
          <b>{t('Import skill')}</b>
          <button
            className="ext-link"
            type="button"
            onClick={() => {
              mode(!paste)
              fail('')
            }}
          >
            {paste ? <Upload /> : <FileCode2 />}
            {t(paste ? 'Choose file' : 'Paste SKILL.md')}
          </button>
        </div>
        {paste ? (
          <label className="field">
            SKILL.md
            <textarea
              name="markdown"
              value={markdown}
              onChange={(e) => edit(e.target.value)}
              rows={7}
              className="font-mono"
              spellCheck={false}
              required
              placeholder={
                '---\nname: review\ndescription: Review a change for correctness.\n---\nCheck edge cases and report missing tests.'
              }
            />
          </label>
        ) : (
          <>
            <input
              ref={picker}
              type="file"
              hidden
              accept=".md,.zip"
              onChange={(e) => {
                pick(e.currentTarget.files)
                e.currentTarget.value = ''
              }}
            />
            <button
              type="button"
              className={'ext-drop' + (over ? ' ext-over' : '')}
              onClick={() => picker.current?.click()}
              onDragOver={(e) => {
                e.preventDefault()
                highlight(true)
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) highlight(false)
              }}
              onDrop={(e) => {
                e.preventDefault()
                e.stopPropagation()
                pick(e.dataTransfer.files)
              }}
            >
              <Icon />
              <b>{file ? file.name : t('Drop SKILL.md or a ZIP here, or browse')}</b>
              <small>SKILL.md ≤ 64 KiB · ZIP ≤ 1 MiB</small>
            </button>
          </>
        )}
        <small>{t('Review imported instructions before enabling a skill.')}</small>
        <ErrorLine message={error} />
        <div className="ext-actions">
          {cancel && (
            <button className="btn" type="button" onClick={cancel}>
              {t('Cancel')}
            </button>
          )}
          <button className="btn primary" type="submit" disabled={paste ? !markdown.trim() : !file}>
            {busy ? <LoaderCircle className="animate-spin" /> : <Plus />}
            {t('Import skill')}
          </button>
        </div>
      </fieldset>
    </form>
  )
}

function Connect({ save, cancel }: { save: Save; cancel?: () => void }) {
  const { t } = useI18n()
  const { busy, error, run } = useAction()
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const fields = new FormData(e.currentTarget)
    const get = (name: string) => String(fields.get(name) ?? '').trim()
    const token = get('token')
    void run(() =>
      save({ action: 'connect', name: get('name'), url: get('url'), ...(token ? { token } : {}) }),
    )
  }
  return (
    <form method="post" className="ext-form" onSubmit={submit} autoComplete="off">
      <fieldset
        disabled={busy}
        onInput={(e) => {
          if (e.target instanceof HTMLInputElement) e.target.setCustomValidity('')
        }}
        onInvalid={(e) => {
          if (e.target instanceof HTMLInputElement) {
            const { validity } = e.target
            e.target.setCustomValidity(
              t(
                validity.valueMissing
                  ? 'Fill in this field.'
                  : validity.typeMismatch
                    ? 'Enter a valid URL.'
                    : 'Use lowercase letters, digits and single hyphens.',
              ),
            )
          }
        }}
      >
        <label className="field">
          {t('Server name')}
          <input
            name="name"
            required
            maxLength={64}
            autoCapitalize="none"
            spellCheck={false}
            pattern="[a-z0-9]+(-[a-z0-9]+)*"
            placeholder="docs"
          />
        </label>
        <label className="field">
          {t('Server URL')}
          <input
            name="url"
            type="url"
            autoCapitalize="none"
            spellCheck={false}
            required
            placeholder="https://example.com/mcp"
          />
        </label>
        <label className="field">
          {t('Bearer token (optional)')}
          <input name="token" type="password" autoComplete="off" autoCapitalize="none" spellCheck={false} />
        </label>
        <small>
          {t('Use a trusted HTTPS or localhost endpoint. Review the tools before enabling the server.')}
        </small>
        <ErrorLine message={error} />
        <div className="ext-actions">
          {cancel && (
            <button className="btn" type="button" onClick={cancel}>
              {t('Cancel')}
            </button>
          )}
          <button className="btn primary" type="submit">
            {busy ? <LoaderCircle className="animate-spin" /> : <Plug />}
            {t('Connect server')}
          </button>
        </div>
      </fieldset>
    </form>
  )
}

function Instructions({ skill }: { skill: Skill }) {
  const { t } = useI18n()
  return (
    <div className="ext-docs">
      <p>{skill.description}</p>
      <details>
        <summary>{t('Instructions')}</summary>
        <pre>{skill.instructions}</pre>
      </details>
      {Object.entries(skill.files).map(([path, text]) => (
        <details key={path}>
          <summary>{path}</summary>
          <pre>{text}</pre>
        </details>
      ))}
    </div>
  )
}

function Tools({ server, use }: { server: Server; use?: Props['insert'] }) {
  const { t, number } = useI18n()
  return (
    <div className="ext-docs">
      <div className="ext-pair">
        <small>{server.local ? 'relay.config.json' : 'Streamable HTTP'}</small>
        {server.hasToken && (
          <small className="ext-secret">
            <KeyRound />
            {t('Token saved')}
          </small>
        )}
      </div>
      <p>{server.url}</p>
      <b>
        {t('Tools')} · {number(server.tools.length)}
      </b>
      {server.tools.length === 0 && <small>{t('Refresh to discover tools.')}</small>}
      {server.tools.map((tool) => (
        <details key={tool.name}>
          <summary>{tool.name}</summary>
          {tool.description && <p>{tool.description}</p>}
          <pre>{JSON.stringify(tool.inputSchema, null, 2)}</pre>
          {use && server.enabled && (!server.agents.length || server.agents.includes('A')) && (
            <button
              type="button"
              className="btn"
              onClick={() => use('/mcp ' + server.name + ' ' + tool.name + ' {}')}
            >
              <Wrench />
              {t('Use tool')}
            </button>
          )}
        </details>
      ))}
    </div>
  )
}

function Entry({
  item,
  board,
  save,
  use,
  expanded,
  toggle,
}: {
  item: Skill | Server
  board: Board
  save: Save
  use?: Props['insert']
  expanded: boolean
  toggle: () => void
}) {
  const { t } = useI18n()
  const { busy, error, run, fail } = useAction()
  const [removing, remove] = useState(false)
  const isServer = 'tools' in item
  const Icon = isServer ? Plug : BookOpen
  const { name, enabled, agents } = item
  const row = useRef<HTMLElement>(null)
  useEffect(() => {
    if (expanded) row.current?.scrollIntoView({ block: 'nearest' })
  }, [expanded])
  const update = (on: boolean, ids: string[]) =>
    void run(() => save({ action: isServer ? 'server' : 'skill', name, enabled: on, agents: ids }))
  function choose(id: string) {
    if (!id) return update(enabled, [])
    const ids = agents.includes(id) ? agents.filter((a) => a !== id) : [...agents, id]
    // Returning to unrestricted scope should always take an explicit click on All agents.
    if (ids.length) update(enabled, ids)
  }
  return (
    <section className="ext-item" ref={row}>
      <div className="ext-row">
        <button
          type="button"
          className="ext-name"
          aria-expanded={expanded}
          onClick={() => {
            remove(false)
            fail('')
            toggle()
          }}
        >
          <span className="ext-symbol">
            <Icon />
          </span>
          <span className="min-w-0">
            <b>{name}</b>
            {!expanded && <small>{isServer ? item.url : item.description}</small>}
          </span>
          <ChevronDown className="muted" />
        </button>
        <button
          type="button"
          className="ext-switch"
          role="switch"
          aria-checked={enabled}
          aria-label={name}
          disabled={busy || (!enabled && isServer && !item.tools.length)}
          onClick={() => update(!enabled, agents)}
        >
          <i />
          {t(enabled ? 'On' : 'Off')}
        </button>
      </div>
      {expanded && (
        <fieldset disabled={busy} className="ext-content">
          {isServer ? <Tools server={item} use={use} /> : <Instructions skill={item} />}
          <div className="ext-access">
            <b>
              <Users />
              {t('Agent access')}
            </b>
            <div>
              <button type="button" aria-pressed={!agents.length} onClick={() => choose('')}>
                {!agents.length && <Check />}
                {t('All agents')}
              </button>
              {board.agents.map((agent) => (
                <button
                  type="button"
                  key={agent.id}
                  aria-pressed={agents.includes(agent.id)}
                  onClick={() => choose(agent.id)}
                  disabled={agents.length === 1 && agents[0] === agent.id}
                >
                  <Avatar id={agent.id} size={21} />
                  {agent.name}
                </button>
              ))}
            </div>
          </div>
          {isServer && enabled && !removing && (
            <small>{t('Refreshing tools turns off this server until you enable it again.')}</small>
          )}
          {removing ? (
            <div className="ext-confirm">
              <b>{t('Remove {name}?', { name })}</b>
              <div className="ext-actions">
                <button type="button" className="btn" onClick={() => remove(false)}>
                  {t('Cancel')}
                </button>
                <button
                  type="button"
                  className="btn danger"
                  onClick={() =>
                    void run(() => save({ action: isServer ? 'delete-server' : 'delete-skill', name }))
                  }
                >
                  <Trash2 />
                  {t('Remove')}
                </button>
              </div>
            </div>
          ) : (
            <div className="ext-actions">
              {(!isServer || !item.local) && (
                <button
                  type="button"
                  className="icon mr-auto"
                  aria-label={t('Remove {name}', { name })}
                  title={t('Remove {name}', { name })}
                  onClick={() => remove(true)}
                >
                  <Trash2 />
                </button>
              )}
              {isServer ? (
                <button
                  type="button"
                  className="btn"
                  onClick={() => void run(() => save({ action: 'refresh', name }))}
                >
                  <RefreshCw className={busy ? 'animate-spin' : ''} />
                  {t('Refresh tools')}
                </button>
              ) : (
                use &&
                enabled && (
                  <button type="button" className="btn primary" onClick={() => use('/skill ' + name + ' ')}>
                    <BookOpen />
                    {t('Use skill')}
                  </button>
                )
              )}
            </div>
          )}
        </fieldset>
      )}
      <ErrorLine message={error} />
    </section>
  )
}

export function Extensions({ board, initial, close, insert }: Props) {
  const { t, number } = useI18n()
  const [tab, selectTab] = useState<Tab>(initial)
  const [library, update] = useState<Library>()
  const [error, fail] = useState('')
  const [retry, reload] = useState(0)
  const [adding, add] = useState(false)
  const [selected, expand] = useState('')
  const [saving, busy] = useState(false)
  const skills = tab === 'skill'
  const list = skills ? library?.skills : library?.servers
  useEffect(() => {
    const controller = new AbortController()
    readLibrary(controller.signal)
      .then(update)
      .catch(() => {
        if (!controller.signal.aborted) fail('Request failed')
      })
    return () => controller.abort()
  }, [retry])
  async function save(payload: object) {
    busy(true)
    try {
      await post('extensions', payload)
      const next = await readLibrary()
      const rows = skills ? next.skills : next.servers
      const fresh = rows.find((row) => !list?.some((old) => old.name === row.name))
      if (fresh) expand(fresh.name)
      else if (!rows.some((row) => row.name === selected)) expand('')
      update(next)
      add(false)
    } finally {
      busy(false)
    }
  }
  const use = insert
    ? (text: string) => {
        insert(text)
        close()
      }
    : undefined
  const cancel = list?.length ? () => add(false) : undefined
  return (
    <Dialog title={t('Skills & MCP')} close={close}>
      <div
        className="ext-root"
        onPaste={(e) => e.stopPropagation()}
        onDrop={(e) => {
          e.preventDefault()
          e.stopPropagation()
        }}
        onDragOver={(e) => {
          e.preventDefault()
          e.stopPropagation()
        }}
      >
        <div className="ext-tabs">
          {(['skill', 'mcp'] as const).map((id) => (
            <button
              type="button"
              key={id}
              aria-label={t(id === 'skill' ? 'Skills' : 'MCP servers')}
              aria-pressed={tab === id}
              disabled={saving}
              onClick={() => {
                if (tab !== id) {
                  selectTab(id)
                  add(false)
                  expand('')
                }
              }}
            >
              {id === 'skill' ? <BookOpen /> : <Plug />}
              {t(id === 'skill' ? 'Skills' : 'MCP servers')}
              {library && <span>{number((id === 'skill' ? library.skills : library.servers).length)}</span>}
            </button>
          ))}
        </div>
        {error ? (
          <div className="ext-pair">
            <ErrorLine message={error} />
            <button
              className="btn"
              type="button"
              onClick={() => {
                fail('')
                reload(retry + 1)
              }}
            >
              {t('Try again')}
            </button>
          </div>
        ) : !list ? (
          <div className="empty">
            <LoaderCircle className="animate-spin" aria-label={t('Connecting to Relay…')} />
          </div>
        ) : (
          <>
            <p className="ext-notice">
              {skills ? <BookOpen /> : <ShieldCheck />}
              {t(
                skills
                  ? 'Skills give selected agents reusable instructions.'
                  : 'Every MCP tool call needs your approval.',
              )}
            </p>
            {adding || !list.length ? (
              skills ? (
                <SkillImport save={save} cancel={cancel} />
              ) : (
                <Connect save={save} cancel={cancel} />
              )
            ) : (
              <>
                <button
                  type="button"
                  className="btn primary w-full"
                  disabled={saving}
                  onClick={() => {
                    add(true)
                    expand('')
                  }}
                >
                  <Plus />
                  {t(skills ? 'Import skill' : 'Connect server')}
                </button>
                <fieldset disabled={saving} className="ext-list">
                  {list.map((item) => (
                    <Entry
                      key={tab + item.name}
                      item={item}
                      board={board}
                      save={save}
                      use={use}
                      expanded={selected === item.name}
                      toggle={() => expand(selected === item.name ? '' : item.name)}
                    />
                  ))}
                </fieldset>
              </>
            )}
          </>
        )}
      </div>
    </Dialog>
  )
}
