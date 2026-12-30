import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { flushSync } from 'react-dom'
import {
  Check,
  CircleAlert,
  ExternalLink,
  KeyRound,
  LoaderCircle,
  Network,
  Pencil,
  Plug,
  Plus,
  RefreshCw,
  Server,
  Terminal,
  Unplug,
} from 'lucide-react'
import {
  routerDefault,
  type RouterCatalog,
  type RouterDetection,
  type RouterProfile,
} from '../engine/nine-router'
import type { Actions, PanelProps } from './api'
import { RouterModels } from './RouterModels'
import { Avatar, Dialog } from './components'
import { useI18n } from './i18n'
import { workspaceFetch } from './session'
import './nine-router.css'

const path = '/api/9router'
const setupId = 'nine-router-setup'

// This also works from the agent editor when Settings is already mounted.
export function openNineRouter(actions: Actions) {
  flushSync(() => actions.go('Settings'))
  const section = document.getElementById('nine-router')
  section?.scrollIntoView({ block: 'start' })
  document.getElementById(setupId)?.click()
  section?.querySelector<HTMLInputElement>('input[type="url"]')?.focus({ preventScroll: true })
}

async function request<T>(url: string, data?: object, signal?: AbortSignal): Promise<T> {
  const response = await workspaceFetch(url, {
    cache: 'no-store',
    signal,
    ...(data && {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-relay': '1' },
      body: JSON.stringify(data),
    }),
  }).catch(() => {
    throw Error('Request failed')
  })
  const result = await response.json().catch(() => {
    throw Error('Request failed')
  })
  if (!response.ok) throw Error(result.error || 'Request failed')
  return result
}

// Share one passive check across page navigation. Only "Check again" rechecks
// the Relay host during this page session. The result never contains a key.
let detected: RouterDetection | undefined
function useDetection(enabled: boolean) {
  const [attempt, check] = useState(0)
  const [result, set] = useState<RouterDetection | null | undefined>(() => (enabled ? detected : undefined))
  const active = enabled || attempt > 0
  useEffect(() => {
    if (!active) return
    if (!attempt && detected) {
      set(detected)
      return
    }
    const controller = new AbortController()
    detected = undefined
    set(undefined)
    request<RouterDetection>(path + '/detect', undefined, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) {
          detected = value
          set(value)
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) set(null)
      })
    return () => controller.abort()
  }, [active, attempt])
  return {
    result: active ? result : undefined,
    check: () => check((n) => n + 1),
    checking: active && result === undefined,
  }
}

export function NineRouterOffer({ board, actions }: PanelProps) {
  const profile = board.nineRouter
  const { t } = useI18n()
  const { result } = useDetection(profile?.choice === 'ask')
  const [declining, setDeclining] = useState(false)
  if (profile?.choice !== 'ask' || !result || (!result.installed && result.service !== 'online')) return null
  async function decline() {
    setDeclining(true)
    if (!(await actions.run('9router', { action: 'disable', revision: profile?.revision })))
      setDeclining(false)
  }
  return (
    <section className="nr-offer" aria-labelledby="nr-offer-title">
      <div className="nr-offer-heading">
        <Network className="accent" />
        <div>
          <b id="nr-offer-title">
            {t(result.service === 'online' ? '9Router detected' : '9Router CLI detected')}
          </b>
          <p>{t('Use it to route model requests for selected agents?')}</p>
        </div>
      </div>
      <div className="nr-actions">
        <button type="button" className="btn" disabled={declining} onClick={decline}>
          {t('No thanks')}
        </button>
        <button
          type="button"
          className="btn primary"
          disabled={declining}
          onClick={() => openNineRouter(actions)}
        >
          {t('Set up 9Router')}
        </button>
      </div>
    </section>
  )
}

function LocalStatus({ automatic, editing }: { automatic: boolean; editing: boolean }) {
  const { t } = useI18n()
  const { result, check, checking } = useDetection(automatic || editing)
  return (
    <div className="nr-status">
      <div className="nr-readings" role="status">
        {result ? (
          <>
            <span>
              <Terminal />
              {t('Local CLI')}
              <b className={result.installed ? 'nr-ready' : ''}>
                {result.installed
                  ? result.version
                    ? 'v' + result.version
                    : t('Installed')
                  : t('Not detected')}
              </b>
            </span>
            <span>
              <Server />
              {t('Local service')}
              <b className={result.service === 'online' ? 'nr-ready' : ''}>
                {t(
                  result.service === 'online'
                    ? 'Running'
                    : result.service === 'offline'
                      ? 'Offline'
                      : 'Unknown service',
                )}
              </b>
            </span>
          </>
        ) : (
          <span>
            {t(checking ? 'Checking…' : result === null ? 'Request failed' : 'Automatic detection is off.')}
          </span>
        )}
      </div>
      <div className="nr-actions">
        {result?.service === 'online' && (
          <a
            className="nr-dashboard"
            href="http://127.0.0.1:20128/dashboard"
            rel="noopener noreferrer"
            target="_blank"
          >
            {t('Open dashboard')} <ExternalLink />
          </a>
        )}
        <button type="button" className="nr-check" disabled={checking} onClick={check}>
          <RefreshCw className={checking ? 'animate-spin' : ''} />
          {t('Check again')}
        </button>
      </div>
      {editing && result && result.service !== 'online' && (
        <p className="nr-caption w-full flex-wrap">
          {t('Start 9Router or enter a different endpoint.')}
          <a
            className="nr-dashboard"
            href="https://github.com/decolua/9router#readme"
            rel="noopener noreferrer"
            target="_blank"
          >
            {t('9Router setup guide')} <ExternalLink />
          </a>
        </p>
      )}
    </div>
  )
}

function ConnectionForm({
  profile,
  busy,
  assigned,
  save,
  cancel,
}: {
  profile: RouterProfile
  busy: boolean
  assigned: boolean
  save: (data: object) => void
  cancel: () => void
}) {
  const { t } = useI18n()
  const [url, setUrl] = useState(profile.baseUrl || routerDefault)
  const [remove, setRemove] = useState(false)
  const field = useRef<HTMLInputElement>(null)
  const same = url.trim().replace(/\/+$/, '') === profile.baseUrl
  const saved = same && profile.hasKey
  useLayoutEffect(() => {
    field.current?.focus({ preventScroll: true })
    field.current?.closest('section')?.scrollIntoView({ block: 'nearest' })
  }, [])
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy) return
    const key = String(new FormData(e.currentTarget).get('key') || '').trim()
    save({ baseUrl: url.trim(), key, removeKey: !key && remove })
  }
  return (
    <form autoComplete="off" onSubmit={submit}>
      <fieldset disabled={busy} className="nr-form">
        <div className="nr-fields">
          <label className="field">
            {t('Base URL')}
            <input
              ref={field}
              type="url"
              required
              maxLength={1024}
              value={url}
              placeholder={routerDefault}
              autoCapitalize="none"
              spellCheck={false}
              onChange={(e) => {
                setUrl(e.target.value)
                setRemove(false)
              }}
            />
          </label>
          <label className="field">
            {t('API key')}
            <input
              key={url}
              type="password"
              name="key"
              autoComplete="new-password"
              maxLength={4096}
              disabled={remove}
              placeholder={t(saved ? 'Leave blank to keep saved key' : 'Enter key if required')}
            />
          </label>
        </div>
        {saved ? (
          <label className="nr-caption">
            <input type="checkbox" checked={remove} onChange={(e) => setRemove(e.target.checked)} />
            {t('Remove saved key')}
          </label>
        ) : (
          <p className="nr-caption">
            {t(
              profile.hasKey
                ? 'Enter a new key if needed. Saved keys never move to another endpoint.'
                : 'Use a key from the 9Router dashboard if required.',
            )}
          </p>
        )}
        {assigned && (
          <label className="nr-caution">
            <input type="checkbox" required />
            {t('This change affects every agent using 9Router.')}
          </label>
        )}
        <div className="nr-actions">
          <button type="button" className="btn" onClick={cancel}>
            {t('Cancel')}
          </button>
          <button className="btn primary" type="submit">
            {busy ? <LoaderCircle className="animate-spin" /> : <Plug />}
            {t(profile.choice === 'on' ? 'Save changes' : 'Connect 9Router')}
          </button>
        </div>
      </fieldset>
    </form>
  )
}

type Saved = RouterCatalog & { previous: string; refreshed: boolean }

export function NineRouterSettings(props: PanelProps) {
  const profile = props.board.nineRouter
  const [saved, setSaved] = useState<Saved>()
  if (!profile) return null
  // The POST and board update can arrive in either order. Only use the local
  // result for that transition. A new revision also clears any unsaved key.
  const current =
    saved && (profile.revision === saved.previous || profile.revision === saved.profile.revision)
      ? saved
      : undefined
  const active = current?.profile ?? profile
  return <Panel key={active.revision} {...props} profile={active} saved={current} onSaved={setSaved} />
}

function Panel({
  board,
  actions,
  profile,
  saved,
  onSaved,
}: PanelProps & { profile: RouterProfile; saved?: Saved; onSaved: (result: Saved) => void }) {
  const { t, number } = useI18n()
  const [editing, setEditing] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [loaded, setLoaded] = useState<RouterCatalog['models']>()
  const models = saved?.models ?? loaded
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [dismissed, dismiss] = useState(false)
  const on = profile.choice === 'on'
  const assigned = board.agents.filter((a) => a.provider === '9router')
  const combos = models?.filter((m) => m.combo).length || 0
  const local = !on || [routerDefault, 'http://localhost:20128/v1'].includes(profile.baseUrl)
  useEffect(() => {
    if (!on || saved) return
    const controller = new AbortController()
    request<RouterCatalog>(path, undefined, controller.signal)
      .then((catalog) => {
        if (!controller.signal.aborted && catalog.profile.revision === profile.revision)
          setLoaded(catalog.models)
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message)
      })
    return () => controller.abort()
  }, [profile.revision, on, saved])

  function edit(open: boolean) {
    setEditing(open)
    setError('')
    dismiss(true)
  }
  async function change(action: 'connect' | 'disable' | 'refresh', data = {}) {
    if (busy) return
    setBusy(action)
    setError('')
    dismiss(true)
    try {
      const result = await request<RouterCatalog>(path, { action, revision: profile.revision, ...data })
      onSaved({ ...result, previous: profile.revision, refreshed: action === 'refresh' })
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy('')
      setConfirm(false)
    }
  }
  return (
    <section id="nine-router" aria-labelledby="nr-title" className="panel nr-panel p-4 sm:p-6">
      <div className="nr-header">
        <div className="min-w-0">
          <h2 id="nr-title">
            <Network className="accent" /> 9Router
            {on && <span className="nr-on">{t('On')}</span>}
          </h2>
          {on ? (
            <p className="nr-caption">
              {profile.hasKey && <KeyRound aria-label={t('API key saved')} />}
              <span className="truncate" title={profile.baseUrl}>
                {profile.baseUrl}
              </span>
            </p>
          ) : (
            <p className="muted mt-1 text-sm">{t('Share one connection across selected agents.')}</p>
          )}
        </div>
        {!editing && (
          <div className="nr-actions">
            {on ? (
              <button type="button" className="btn" disabled={!!busy} onClick={() => change('refresh')}>
                <RefreshCw className={busy === 'refresh' ? 'animate-spin' : ''} />
                {t('Refresh models')}
              </button>
            ) : (
              profile.choice === 'ask' && (
                <button type="button" className="btn" disabled={!!busy} onClick={() => change('disable')}>
                  {t('Turn off detection')}
                </button>
              )
            )}
            <button
              type="button"
              id={setupId}
              className={'btn' + (on ? '' : ' primary')}
              disabled={!!busy}
              onClick={() => edit(true)}
            >
              {on ? <Pencil /> : <Plug />}
              {t(on ? 'Edit connection' : 'Set up 9Router')}
            </button>
          </div>
        )}
      </div>
      {local && <LocalStatus automatic={profile.choice !== 'off'} editing={editing} />}
      {editing && (
        <ConnectionForm
          profile={profile}
          assigned={!!assigned.length}
          busy={!!busy}
          save={(data) => change('connect', data)}
          cancel={() => edit(false)}
        />
      )}
      {error && (
        <p className="nr-caution" role="alert">
          <CircleAlert /> {t(error)}
        </p>
      )}
      {saved?.refreshed && !dismissed && (
        <p role="status" className="nr-caption accent">
          <Check /> {t('Models refreshed')}
        </p>
      )}
      {!editing && (on || assigned.length > 0) && (
        <div className="nr-summary">
          {on ? (
            <>
              {models && (
                <div className="nr-stats">
                  <span>
                    {t('Models')}
                    <b>{number(models.length - combos)}</b>
                  </span>
                  <span>
                    {t('Combos')}
                    <b>{number(combos)}</b>
                  </span>
                  <span>
                    {t('Agents')}
                    <b>{number(assigned.length)}</b>
                  </span>
                </div>
              )}
              {!!models?.length && <RouterModels models={models} />}
              <p className="nr-caption">
                {t(
                  models?.length === 0
                    ? 'No models found. Check your 9Router providers, then refresh.'
                    : 'Select an agent to choose a model or combo. Use Test connection to verify access.',
                )}
              </p>
            </>
          ) : (
            <p className="nr-caution">
              {t('9Router is off. Choose another provider for these agents or reconnect.')}
            </p>
          )}
          <div className="nr-agents">
            {(on ? board.agents : assigned).map((a) => {
              const used = a.provider === '9router'
              return (
                <button
                  type="button"
                  className={'btn nr-agent' + (used && on ? ' nr-selected' : '')}
                  key={a.id}
                  disabled={!!busy}
                  onClick={() => actions.edit(a, on ? '9router' : undefined)}
                  title={t('Edit {name}', { name: a.name })}
                >
                  <Avatar id={a.id} size={24} />
                  <span className="truncate" title={used ? a.model : a.name}>
                    {a.name}
                    {used && a.model && ' · ' + a.model}
                  </span>
                  {used ? <Pencil /> : <Plus />}
                </button>
              )
            })}
          </div>
          {on && (
            <button
              className="nr-disconnect"
              type="button"
              disabled={!!busy}
              onClick={() => setConfirm(true)}
            >
              <Unplug />
              {t('Disconnect')}
            </button>
          )}
        </div>
      )}
      {confirm && (
        <Dialog
          title={t('Disconnect 9Router?')}
          close={() => {
            if (!busy) setConfirm(false)
          }}
        >
          <p>
            {t(
              'Relay will forget the shared key. Agents using 9Router need another provider until you reconnect.',
            )}
          </p>
          <div className="nr-actions mt-5 justify-end">
            <button type="button" className="btn" disabled={!!busy} onClick={() => setConfirm(false)}>
              {t('Cancel')}
            </button>
            <button type="button" className="btn danger" disabled={!!busy} onClick={() => change('disable')}>
              <Unplug />
              {t('Disconnect')}
            </button>
          </div>
        </Dialog>
      )}
    </section>
  )
}
