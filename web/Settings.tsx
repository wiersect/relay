import { Security } from './Auth'
import { NineRouterSettings, openNineRouter } from './NineRouter'
import { RouterModelField } from './RouterModels'
import { Extensions } from './Extensions'
import { BookOpen, Puzzle } from 'lucide-react'
import type { Session } from './session'
import { lazy, Suspense, useEffect, useRef, useState, type FormEvent } from 'react'
import { Check, CircleAlert, Gauge, KeyRound, LoaderCircle, Pencil, Plug, Plus, Trash2 } from 'lucide-react'
import type { Agent } from '../engine/types'
import { post, type PanelProps } from './api'
import { useI18n } from './i18n'
import { LanguagePicker } from './LanguagePicker'
import { Avatar, Dialog, ReloadPanel } from './components'

import { maxTimeout, minTimeout, timeoutDefaults } from '../engine/request-limits'
import { apiDefaults } from '../engine/endpoints'
import { ReasoningFields, ReasoningSummary } from './Reasoning'

const Maintenance = lazy(() =>
  import('./Maintenance')
    .then(({ Maintenance }) => ({ default: Maintenance }))
    .catch(() => ({ default: ReloadPanel })),
)

function useValidation() {
  const { t, number } = useI18n()
  return {
    onInput(e: FormEvent<HTMLFormElement>) {
      const input = e.target
      if (input instanceof HTMLInputElement || input instanceof HTMLTextAreaElement)
        input.setCustomValidity('')
    },
    onInvalid(e: FormEvent<HTMLFormElement>) {
      const input = e.target
      if (!(input instanceof HTMLInputElement || input instanceof HTMLTextAreaElement)) return
      input.setCustomValidity('')
      const validity = input.validity
      if (validity.badInput) input.setCustomValidity(t('Enter a number.'))
      else if (validity.valueMissing) input.setCustomValidity(t('Fill in this field.'))
      else if (validity.typeMismatch) input.setCustomValidity(t('Enter a valid URL.'))
      else if (validity.tooShort)
        input.setCustomValidity(t('Enter at least {min} characters.', { min: number(input.minLength) }))
      else if (validity.tooLong)
        input.setCustomValidity(t('Use at most {max} characters.', { max: number(input.maxLength) }))
      else if (input instanceof HTMLInputElement) {
        if (validity.rangeUnderflow || validity.rangeOverflow)
          input.setCustomValidity(
            t('Enter a value between {min} and {max}.', {
              min: number(Number(input.min)),
              max: number(Number(input.max)),
            }),
          )
        else if (validity.stepMismatch) input.setCustomValidity(t('Enter a whole number.'))
      }
    },
  }
}

function Feedback({ error, success }: { error?: string; success?: string }) {
  const { event } = useI18n()
  if (error)
    return (
      <div role="alert" className="flex items-start gap-2 text-sm text-red-500">
        <CircleAlert className="mt-0.5 shrink-0" />
        <span>{event(error)}</span>
      </div>
    )
  if (success)
    return (
      <div role="status" className="accent flex items-center gap-2 text-sm">
        <Check />
        {success}
      </div>
    )
  return null
}

function Limits({ board, actions }: PanelProps) {
  const { t } = useI18n()
  const validation = useValidation()
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    const limits = {
      maxSteps: Number(form.get('maxSteps')),
      maxCost: Number(form.get('maxCost')),
      modelTimeout: Number(form.get('modelTimeout')),
      testTimeout: Number(form.get('testTimeout')),
    }
    setSaving(true)
    try {
      setSaved(await actions.run('control', { action: 'limits', limits }))
    } finally {
      setSaving(false)
    }
  }
  return (
    <section id="task-limits" className="panel scroll-mt-4 space-y-4 p-4 sm:p-6">
      <div>
        <h2 className="flex items-center gap-2">
          <Gauge className="accent" />
          {t('Task limits')}
        </h2>
        <p className="muted mt-1 text-sm">
          {t(
            'Each model request and tool call counts as a step. Limits apply to each task attempt and Coordinator reply.',
          )}
        </p>
      </div>
      <form {...validation} onSubmit={save} onChange={() => setSaved(false)} className="space-y-4">
        <div className="grid grid-cols-2 gap-3 sm:gap-5" key={JSON.stringify(board.limits)}>
          <label className="field min-w-0">
            {t('Max steps')}
            <input
              name="maxSteps"
              type="number"
              min="2"
              max="1000"
              step="1"
              inputMode="numeric"
              defaultValue={board.limits.maxSteps}
              required
            />
          </label>
          <label className="field min-w-0">
            {t('Max cost (USD)')}
            <input
              name="maxCost"
              type="number"
              min="0.000001"
              max="10000"
              step="any"
              inputMode="decimal"
              defaultValue={board.limits.maxCost}
              required
            />
          </label>
          {(['modelTimeout', 'testTimeout'] as const).map((key) => (
            <label className="field min-w-0" key={key}>
              {t(key === 'modelTimeout' ? 'Model timeout (seconds)' : 'Test timeout (seconds)')}
              <input
                type="number"
                name={key}
                inputMode="numeric"
                min={minTimeout}
                max={maxTimeout}
                required
                step="1"
                defaultValue={board.limits[key] ?? timeoutDefaults[key]}
              />
            </label>
          ))}
        </div>
        <small className="block">
          {t('Applies to each HTTP model request. Changing these limits does not restart active requests.')}
        </small>
        <div className="flex items-center justify-end gap-3">
          {saved && <Feedback success={t('Limits saved')} />}
          <button className="btn" disabled={saving}>
            {saving ? t('Saving…') : t('Save limits')}
          </button>
        </div>
      </form>
    </section>
  )
}

export function Settings({ board, actions, session }: PanelProps & { session: Session }) {
  const { t, role, label } = useI18n()
  const [library, manage] = useState<'skill' | 'mcp'>()
  const [removing, setRemoving] = useState<Agent>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const close = () => {
    setRemoving(undefined)
    setError('')
  }
  async function remove() {
    if (!removing || busy) return
    setBusy(true)
    try {
      await post('remove', { id: removing.id })
      close()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-4xl space-y-5 p-4 sm:p-7 lg:py-9">
        <section className="panel">
          <div className="flex flex-wrap items-center justify-between gap-3 p-4 sm:p-6">
            <div>
              <h2>{t('Team settings')}</h2>
              <p className="muted mt-1 text-sm">{t('Manage roles, models and connections.')}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <LanguagePicker full />
              <button className="btn primary" onClick={() => actions.edit()}>
                <Plus />
                {t('Add agent')}
              </button>
            </div>
          </div>
          {board.agents.map((a) => (
            <div
              key={a.id}
              className="flex items-center gap-2 border-t border-[var(--line)] px-4 py-4 sm:gap-4 sm:px-6"
            >
              <Avatar id={a.id} size={42} online={!a.disabled && !!board.activity[a.id]} />
              <div className="grid min-w-0 flex-1 gap-0.5 sm:grid-cols-2 sm:gap-5">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <b className="truncate">{a.name}</b>
                    <small className="shrink-0 rounded-md bg-[var(--soft)] px-1.5 py-0.5">{a.id}</small>
                  </div>
                  <small className="block truncate" title={role(a.role)}>
                    {a.disabled && t('Offline') + ' · '}
                    {role(a.role)}
                  </small>
                </div>
                <div className="min-w-0 max-sm:flex max-sm:items-center max-sm:gap-1.5 max-sm:text-xs">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span className="truncate">{label(a.provider)}</span>
                    {a.hasKey && (
                      <span
                        title={t('API key saved')}
                        aria-label={t('API key saved')}
                        className="accent shrink-0"
                      >
                        <KeyRound />
                      </span>
                    )}
                  </div>
                  <small className="block truncate max-sm:hidden">{a.model || t('CLI default')}</small>
                  {a.reasoning && (
                    <div className="max-sm:hidden">
                      <ReasoningSummary agent={a} />
                    </div>
                  )}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button
                  className="icon"
                  title={t('Edit agent')}
                  aria-label={t('Edit {name}', { name: a.name })}
                  onClick={() => actions.edit(a)}
                >
                  <Pencil />
                </button>
                {a.id !== 'A' && (
                  <button
                    className="icon hover:text-red-500"
                    title={t('Remove agent')}
                    aria-label={t('Remove {name}', { name: a.name })}
                    onClick={() => setRemoving(a)}
                  >
                    <Trash2 />
                  </button>
                )}
              </div>
            </div>
          ))}
        </section>
        <Limits board={board} actions={actions} />
        <NineRouterSettings board={board} actions={actions} />
        <section className="panel flex items-center justify-between flex-wrap gap-3 p-4 sm:p-6">
          <h2 className="flex items-center gap-2">
            <Puzzle className="accent" />
            {t('Skills & MCP')}
          </h2>
          <div className="flex flex-wrap gap-2">
            <button className="btn" onClick={() => manage('skill')}>
              <BookOpen />
              {t('Skills')}
            </button>
            <button className="btn" onClick={() => manage('mcp')}>
              <Plug />
              {t('MCP servers')}
            </button>
          </div>
        </section>
        {library && <Extensions board={board} initial={library} close={() => manage(undefined)} />}
        <Security session={session} />
        <Suspense
          fallback={
            <div className="panel p-6">
              <LoaderCircle className="animate-spin" aria-label={t('Connecting to Relay…')} />
            </div>
          }
        >
          <Maintenance board={board} session={session} />
        </Suspense>
      </div>
      {removing && (
        <Dialog title={t('Remove agent?')} close={close}>
          <div className="space-y-5">
            <p className="break-words">
              {t('Remove {name} and its saved connection? Completed tasks will stay on the board.', {
                name: removing.name,
              })}
            </p>
            <Feedback error={error} />
            <div className="flex justify-end gap-2">
              <button className="btn" onClick={close} disabled={busy}>
                {t('Cancel')}
              </button>
              <button className="btn danger" onClick={remove} disabled={busy}>
                <Trash2 />
                {t('Remove agent')}
              </button>
            </div>
          </div>
        </Dialog>
      )}
    </div>
  )
}

export function AgentEditor({
  board,
  actions,
  agent,
  preferredProvider,
  close,
}: PanelProps & { agent?: Agent; preferredProvider?: '9router'; close: () => void }) {
  const { t, role, label } = useI18n()
  const validation = useValidation()
  const builtInRole = agent ? role(agent.role) : ''
  const [editedRole, setEditedRole] = useState<string>()
  const [provider, setProvider] = useState(preferredProvider ?? agent?.provider ?? 'mock')
  const [reasoning, setReasoning] = useState(provider === agent?.provider ? agent.reasoning : undefined)
  const [baseUrl, setBaseUrl] = useState(agent?.baseUrl ?? '')
  const [removeKey, setRemoveKey] = useState(false)
  const [pending, setPending] = useState<'test' | 'agent'>()
  const [error, setError] = useState('')
  const [tested, setTested] = useState(false)
  const probe = useRef<AbortController | null>(null)
  useEffect(() => () => probe.current?.abort(), [])
  const mock = provider === 'mock'
  const api = board.apiProviders.includes(provider)
  const initial = agent?.provider === provider
  const shared = provider === '9router'
  const [routerRevision, setRouterRevision] = useState(board.nineRouter?.revision)
  const stale = shared && board.nineRouter?.choice === 'on' && routerRevision !== board.nineRouter.revision
  const blocked = shared && (stale || board.nineRouter?.choice !== 'on')
  const sameKey = !shared && agent?.hasKey && initial && baseUrl.trim().replace(/\/+$/, '') === agent.baseUrl
  const active = agent && !!board.activity[agent.id]
  function changeProvider(value: string) {
    setProvider(value)
    setRouterRevision(board.nineRouter?.revision)
    setReasoning(value === agent?.provider ? agent.reasoning : undefined)
    setBaseUrl(value === agent?.provider ? agent.baseUrl : '')
    setRemoveKey(false)
  }
  async function submit(form: HTMLFormElement, route: 'test' | 'agent') {
    if (pending || blocked || !form.reportValidity()) return
    const data = new FormData(form)
    const payload = {
      id: agent?.id,
      name: data.get('name'),
      role: agent && data.get('role') === builtInRole ? agent.role : data.get('role'),
      provider,
      model: data.get('model'),
      reasoning,
      baseUrl: shared ? board.nineRouter?.baseUrl : api ? baseUrl : '',
      routerRevision: shared ? routerRevision : undefined,
      inputRate: Number(data.get('inputRate')),
      outputRate: Number(data.get('outputRate')),
      key: api && !shared ? String(data.get('key') ?? '').trim() : '',
      removeKey: !!sameKey && removeKey,
    }
    setPending(route)
    setError('')
    setTested(false)
    const request = route === 'test' ? new AbortController() : null
    probe.current = request
    try {
      await post(route, payload, request?.signal)
      if (route === 'agent') close()
      else if (!request?.signal.aborted) setTested(true)
    } catch (e) {
      setError(request?.signal.aborted ? 'Test canceled' : (e as Error).message)
    } finally {
      probe.current = null
      setPending(undefined)
    }
  }
  return (
    <Dialog title={agent ? t('Edit agent') : t('Add agent')} close={close}>
      <form
        {...validation}
        className="space-y-4"
        autoComplete="off"
        onChange={() => {
          setError('')
          setTested(false)
        }}
        onSubmit={(e) => {
          e.preventDefault()
          if (!active) void submit(e.currentTarget, 'agent')
        }}
      >
        <fieldset disabled={!!pending} className="min-w-0 space-y-4">
          <div className="flex items-end gap-3">
            {agent && (
              <div className="mb-0.5">
                <Avatar id={agent.id} size={40} />
              </div>
            )}
            <label className="field min-w-0 flex-1">
              {t('Name')}
              <input
                name="name"
                required
                maxLength={42}
                defaultValue={agent?.name}
                placeholder={t('Agent name')}
              />
            </label>
          </div>
          <label className="field">
            {t('Role')}
            <textarea
              name="role"
              rows={agent?.id === 'A' ? 1 : 2}
              maxLength={600}
              required
              readOnly={agent?.id === 'A'}
              value={editedRole ?? builtInRole}
              onChange={(e) => setEditedRole(e.target.value === builtInRole ? undefined : e.target.value)}
              placeholder={t('Describe this agent’s responsibilities')}
            />
          </label>
          <div className={shared ? 'space-y-3' : 'grid gap-3 sm:grid-cols-2'}>
            <label className="field min-w-0">
              {t('Provider')}
              <select value={provider} onChange={(e) => changeProvider(e.target.value)}>
                {board.providers.map((id) => (
                  <option key={id} value={id}>
                    {label(id)}
                  </option>
                ))}
              </select>
            </label>
            {shared ? (
              stale ? (
                <Feedback error="9Router settings changed. Reopen settings and try again." />
              ) : blocked || !board.nineRouter ? (
                <div className="space-y-2 rounded-lg bg-[var(--soft)] p-3 text-sm">
                  <p>{t('Connect 9Router in Settings before using it.')}</p>
                  <button type="button" className="btn" onClick={() => openNineRouter(actions)}>
                    <Plug />
                    {t('Set up 9Router')}
                  </button>
                </div>
              ) : (
                <RouterModelField
                  key={board.nineRouter.revision}
                  profile={board.nineRouter}
                  initial={initial ? agent?.model : undefined}
                />
              )
            ) : (
              <label className="field min-w-0">
                {t('Model')}
                <input
                  key={provider}
                  name="model"
                  maxLength={150}
                  required={api}
                  readOnly={mock}
                  defaultValue={mock ? 'relay-demo' : initial ? agent?.model : ''}
                  placeholder={api ? t('Model ID') : t('CLI default')}
                />
              </label>
            )}
          </div>
          <ReasoningFields
            key={'effort:' + provider}
            provider={provider}
            value={reasoning}
            change={(value) => {
              setReasoning(value)
              setError('')
              setTested(false)
            }}
          />
          {shared ? null : api ? (
            <div className="space-y-3">
              <label className="field">
                {t('Base URL')}
                <input
                  type="url"
                  maxLength={1024}
                  spellCheck={false}
                  value={baseUrl}
                  placeholder={apiDefaults[provider as keyof typeof apiDefaults]}
                  onChange={(e) => {
                    setBaseUrl(e.target.value)
                    setRemoveKey(false)
                  }}
                />
              </label>
              <label className="field">
                {t('API key')}
                <input
                  key={provider + ':' + baseUrl}
                  type="password"
                  name="key"
                  autoComplete="new-password"
                  maxLength={4096}
                  minLength={6}
                  disabled={!!sameKey && removeKey}
                  placeholder={sameKey ? t('Leave blank to keep saved key') : t('Enter key if required')}
                />
              </label>
              {sameKey && (
                <label className="muted flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={removeKey}
                    onChange={(e) => setRemoveKey(e.target.checked)}
                  />
                  {t('Remove saved key')}
                </label>
              )}
            </div>
          ) : (
            <p className="muted rounded-lg bg-[var(--soft)] p-3 text-sm">
              {mock
                ? t('The mock provider runs locally with sample responses. No API key needed.')
                : t('Sign in through the installed CLI. Leave the model blank to use its default.')}
            </p>
          )}
          {agent?.hasKey && agent.provider !== '9router' && !sameKey && (
            <p className="muted text-sm">
              {t('Saving this new connection will delete the previous API key.')}
            </p>
          )}
          {!mock && (
            <div key={provider} className="space-y-2">
              <div className="grid grid-cols-2 gap-3">
                {(['inputRate', 'outputRate'] as const).map((rate) => (
                  <label key={rate} className="field min-w-0">
                    {rate === 'inputRate' ? t('Input price') : t('Output price')}
                    <input
                      name={rate}
                      type="number"
                      inputMode="decimal"
                      min="0"
                      max="1000000"
                      step="any"
                      defaultValue={initial ? agent?.[rate] : 0}
                      required
                    />
                  </label>
                ))}
              </div>
              <small className="block">
                {t(
                  'USD per million tokens. Set prices to track costs. At zero, unreported charges won’t count toward the limit.',
                )}
              </small>
            </div>
          )}
        </fieldset>
        {pending === 'test' && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            {api && (
              <span className="muted" role="status">
                {t('Testing for up to {seconds} seconds…', {
                  seconds: board.limits.testTimeout ?? timeoutDefaults.testTimeout,
                })}
              </span>
            )}
            <button type="button" className="btn" onClick={() => probe.current?.abort()}>
              {t('Cancel test')}
            </button>
          </div>
        )}
        <Feedback error={error} success={tested && !blocked ? t('Connection successful') : ''} />
        {active && (
          <p className="muted text-sm">
            {t('Wait for this agent to finish or stop its task before saving changes.')}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-2 border-t border-[var(--line)] pt-4">
          <button
            type="button"
            className="btn mr-auto max-sm:w-full max-sm:justify-center"
            disabled={!!pending || blocked}
            onClick={(e) => void submit(e.currentTarget.form!, 'test')}
          >
            {pending === 'test' ? <LoaderCircle className="animate-spin" /> : <Plug />}
            {pending === 'test' ? t('Testing…') : t('Test connection')}
          </button>
          <button className="btn" type="button" onClick={close}>
            {t('Cancel')}
          </button>
          <button className="btn primary" disabled={!!pending || !!active || blocked} type="submit">
            {pending === 'agent' ? t('Saving…') : agent ? t('Save changes') : t('Add agent')}
          </button>
        </div>
      </form>
    </Dialog>
  )
}
