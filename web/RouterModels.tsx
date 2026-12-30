import { useEffect, useState } from 'react'
import { BrainCircuit, ChevronLeft, ChevronRight, Eye, Network, Wrench } from 'lucide-react'
import type { RouterCatalog, RouterModel, RouterProfile } from '../engine/nine-router'
import { workspaceFetch } from './session'
import { useI18n } from './i18n'

function TokenLimits({ model }: { model: RouterModel }) {
  const { t, number } = useI18n()
  const { reference } = model
  const format = (value?: number) => (value === undefined ? t('Unknown') : number(value))
  if (!reference && !model.context && !model.output) return <p>{t('Token limits unknown')}</p>
  return (
    <>
      <table className="w-full max-w-sm text-right tabular-nums">
        <thead>
          <tr>
            <th scope="col" className="text-left">
              {t('Token limits')}
            </th>
            <th scope="col" className="pl-2">
              {t('Context')}
            </th>
            <th scope="col" className="pl-2">
              {t('Max output')}
            </th>
          </tr>
        </thead>
        <tbody>
          {reference && (
            <tr>
              <th scope="row" className="text-left font-normal" title={reference.id}>
                {t('Model')} · models.dev
              </th>
              <td className="pl-2">{format(reference.context)}</td>
              <td className="pl-2">{format(reference.output)}</td>
            </tr>
          )}
          <tr>
            <th scope="row" className="text-left font-normal">
              {t('9Router route')}
            </th>
            <td className="pl-2">{format(model.context)}</td>
            <td className="pl-2">{format(model.output)}</td>
          </tr>
        </tbody>
      </table>
      {model.possibleDefaults && <p>{t('9Router may be reporting default limits.')}</p>}
    </>
  )
}

function Capabilities({ model }: { model: RouterModel }) {
  const { t } = useI18n()
  return (
    <div className="muted space-y-1 text-xs [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <b>{model.combo ? t('Combos') : model.owner}</b>
        {model.tools && (
          <span className="flex items-center gap-1">
            <Wrench />
            {t('Tools')}
          </span>
        )}
        {model.vision && (
          <span className="flex items-center gap-1">
            <Eye />
            {t('Vision')}
          </span>
        )}
        {model.reasoning && (
          <span className="flex items-center gap-1">
            <BrainCircuit />
            {t('Reasoning')}
          </span>
        )}
      </div>
      <TokenLimits model={model} />
      {!!model.levels?.length && (
        <p>
          {t('Thinking levels')} · {model.levels.join(', ')}
        </p>
      )}
      {model.tools === false && <p className="font-medium">{t('This route may not support tool calls.')}</p>}
    </div>
  )
}

function matches(model: RouterModel, query: string) {
  return (model.owner + ' ' + model.id).toLowerCase().includes(query)
}

export function RouterModels({ models }: { models: RouterModel[] }) {
  const { t, number } = useI18n()
  const [open, expand] = useState(false)
  const [search, filter] = useState('')
  const [owner, select] = useState('')
  const [page, go] = useState(0)
  const size = 8
  const query = search.trim().toLowerCase()
  const found = open ? models.filter((m) => (!owner || owner === m.owner) && matches(m, query)) : []
  const pages = Math.ceil(found.length / size)
  return (
    <details onToggle={(e) => expand(e.currentTarget.open)} className="min-w-0">
      <summary className="accent cursor-pointer font-medium">{t('Search models and combos')}</summary>
      {open && (
        <div className="mt-3 space-y-2 rounded-lg bg-[var(--soft)] p-3">
          <div className="grid min-w-0 gap-2 sm:grid-cols-2">
            <label className="field min-w-0">
              {t('Provider')}
              <select
                value={owner}
                onChange={(e) => {
                  select(e.target.value)
                  go(0)
                }}
              >
                <option value="">{t('All providers')}</option>
                {[...new Set(models.map((m) => m.owner))].sort().map((name) => (
                  <option key={name} value={name}>
                    {name === 'combo' ? t('Combos') : name}
                  </option>
                ))}
              </select>
            </label>
            <label className="field min-w-0">
              {t('Model')} · {number(found.length)}
              <input
                type="search"
                value={search}
                placeholder={t('Search models and combos')}
                onChange={(e) => {
                  filter(e.target.value)
                  go(0)
                }}
              />
            </label>
          </div>
          <ul className="max-h-72 overflow-auto" key={owner + ':' + search + ':' + page}>
            {found.slice(page * size, (page + 1) * size).map((m) => (
              <li className="space-y-1 border-b border-[var(--line)] py-2 last:border-0" key={m.id}>
                <b>{m.id}</b>
                <Capabilities model={m} />
              </li>
            ))}
          </ul>
          {pages > 1 && (
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                className="icon"
                disabled={!page}
                aria-label={t('Previous page')}
                onClick={() => go(page - 1)}
              >
                <ChevronLeft />
              </button>
              {number(page + 1)} / {number(pages)}
              <button
                type="button"
                className="icon"
                disabled={page + 1 >= pages}
                aria-label={t('Next page')}
                onClick={() => go(page + 1)}
              >
                <ChevronRight />
              </button>
            </div>
          )}
        </div>
      )}
    </details>
  )
}

export function RouterModelField({ profile, initial = '' }: { profile: RouterProfile; initial?: string }) {
  const { t } = useI18n()
  const [models, setModels] = useState<RouterModel[]>()
  const [value, choose] = useState(initial)
  const [manual, typeId] = useState(false)
  const [search, filter] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    // Read the workspace cache. Only Connect and Refresh in Settings query the gateway.
    void workspaceFetch('/api/9router', { signal: controller.signal, cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok) throw Error()
        const data: RouterCatalog = await response.json()
        if (controller.signal.aborted || data.profile.revision !== profile.revision) return
        setModels(data.models)
        if (initial && !data.models.some((m) => m.id === initial)) typeId(true)
      })
      .catch(() => {
        if (!controller.signal.aborted) setModels([])
      })
    return () => controller.abort()
  }, [profile.revision, initial])
  const selected = models?.find((m) => m.id === value.trim())
  const query = search.trim().toLowerCase()
  const results = models?.filter((m) => m === selected || matches(m, query))
  const direct = manual || models?.length === 0
  return (
    <div className="min-w-0 space-y-3">
      <div className="muted rounded-lg bg-[var(--soft)] px-3 py-2 text-xs">
        <div className="flex items-center gap-2">
          <Network className="accent shrink-0" />
          <b className="shrink-0">{t('Shared connection')}</b>
          <span title={profile.baseUrl} className="truncate">
            {profile.baseUrl}
          </span>
        </div>
        <p className="mt-1">{t('This agent will use the shared 9Router connection.')}</p>
      </div>
      {models?.length === 0 && (
        <p role="status" className="muted text-sm">
          {t('Model list unavailable. Enter an ID or refresh in Settings.')}
        </p>
      )}
      {!direct && models && models.length > 10 && (
        <label className="field">
          {t('Search models and combos')}
          <input
            type="search"
            value={search}
            autoComplete="off"
            onChange={(e) => filter(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.preventDefault()
            }}
          />
        </label>
      )}
      <label className="field min-w-0">
        {t('Model')}
        {direct ? (
          <input
            name="model"
            required
            maxLength={150}
            spellCheck={false}
            autoComplete="off"
            placeholder={t('Enter a model ID')}
            value={value}
            onChange={(e) => choose(e.target.value)}
          />
        ) : (
          <select
            name="model"
            required
            className="w-full min-w-0"
            value={value}
            onChange={(e) => choose(e.target.value)}
          >
            <option value="">{t('Choose a model or combo')}</option>
            {[true, false].map((combo) => {
              const group = results?.filter((m) => m.combo === combo)
              return group?.length ? (
                <optgroup key={String(combo)} label={t(combo ? 'Combos' : 'Models')}>
                  {group.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.id}
                    </option>
                  ))}
                </optgroup>
              ) : null
            })}
          </select>
        )}
      </label>
      {!!models?.length && (
        <button
          type="button"
          className="accent text-xs font-medium hover:underline"
          onClick={() => {
            if (manual && !selected) choose('')
            typeId(!manual)
            filter('')
          }}
        >
          {t(direct ? 'Choose a model or combo' : 'Enter a model ID')}
        </button>
      )}
      {selected && <Capabilities model={selected} />}
    </div>
  )
}
