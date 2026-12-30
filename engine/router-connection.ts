import { randomUUID } from 'node:crypto'
import { setting, setSetting } from './database.ts'
import { routerDefault, type RouterCatalog, type RouterModel, type RouterProfile } from './nine-router.ts'
import type { Agent } from './types.ts'
import type { Store } from './storage.ts'
import { fetchRouterModels, normalizeRouterUrl } from '../providers/nine-router.ts'

const profileId = '9router'
const modelsId = '9router.models'
const secretId = '9router:key'
const required = 'Connect 9Router in Settings before using it.'
const stale = '9Router settings changed. Reopen settings and try again.'
const secretError = 'Only enter a key in the API key field'

// Only this small public projection travels with board events. The catalog
// stays in workspace settings and is never copied into prompts or transfers.
export function routerProfile(store: Store): RouterProfile {
  const raw = setting(store.db, profileId)
  if (!raw) return { choice: 'ask', revision: 'initial', baseUrl: routerDefault, hasKey: false }
  const { choice, revision, baseUrl } = JSON.parse(raw)
  return { choice, revision, baseUrl, hasKey: choice === 'on' && !!store.key(secretId) }
}

export function routerCatalog(store: Store): RouterCatalog {
  const profile = routerProfile(store)
  const raw = profile.choice === 'on' && setting(store.db, modelsId)
  return { profile, models: raw ? JSON.parse(store.clean(raw)) : [] }
}

// A catalog can contain thousands of models. Index it once per successful
// connection or refresh, keeping the cache local to the workspace.
const limits = new WeakMap<Store, { revision: string; byModel: Map<string, number> }>()
export function routerOutputLimit(store: Store, model: string) {
  const { revision } = routerProfile(store)
  let index = limits.get(store)
  if (index?.revision !== revision) {
    const byModel = new Map<string, number>()
    for (const m of routerCatalog(store).models) if (m.output) byModel.set(m.id, m.output)
    index = { revision, byModel }
    limits.set(store, index)
  }
  return index.byModel.get(model)
}

export function routerCredential(store: Store, a: Agent) {
  const profile = routerProfile(store)
  if (profile.choice !== 'on') throw Error(required)
  if (a.baseUrl !== profile.baseUrl) throw Error(stale)
  if (!a.model) throw Error('Choose a model or combo')
  return store.key(secretId)
}

export type RouterChange = {
  profile: RouterProfile
  models: RouterModel[]
  key?: string
  previous: string
  refresh: boolean
}

// Do all I/O before the short SQLite transaction. An overlapping disconnect,
// change of endpoint or session expiry must invalidate this operation.
export async function prepareRouterChange(
  store: Store,
  data: Record<string, unknown>,
  signal: AbortSignal,
): Promise<RouterChange> {
  const current = routerProfile(store)
  const { action, revision } = data
  if (revision !== current.revision) throw Error(stale)
  if (action === 'disable') {
    return {
      profile: { choice: 'off', revision: randomUUID(), baseUrl: routerDefault, hasKey: false },
      key: undefined,
      models: [],
      previous: current.revision,
      refresh: false,
    }
  }
  const refresh = action === 'refresh'
  if (!refresh && action !== 'connect') throw Error('Invalid request')
  if (refresh && current.choice !== 'on') throw Error(required)
  if (!refresh && typeof data.baseUrl !== 'string') throw Error('Use a local HTTP or HTTPS 9Router URL.')
  const baseUrl = refresh ? current.baseUrl : normalizeRouterUrl(data.baseUrl as string)
  const supplied = refresh ? undefined : data.key
  if (supplied !== undefined && (typeof supplied !== 'string' || supplied.length > 4096))
    throw Error('9Router requires a valid API key.')
  const entered = typeof supplied === 'string' ? supplied.trim() : ''
  if (entered && !/^[\x21-\x7e]{6,4096}$/.test(entered)) throw Error('9Router requires a valid API key.')
  const same = current.choice === 'on' && current.baseUrl === baseUrl
  const key = entered || (same && (refresh || data.removeKey !== true) ? store.key(secretId) : undefined)
  if (store.clean(baseUrl) !== baseUrl || (key && baseUrl.includes(key))) throw Error(secretError)
  const models = await fetchRouterModels(baseUrl, key, signal)
  signal.throwIfAborted()
  if (!models.length) throw Error('9Router returned no chat models.')
  const ids = JSON.stringify(models)
  if (store.clean(ids) !== ids || (key && ids.includes(JSON.stringify(key).slice(1, -1))))
    throw Error('9Router returned an invalid model list.')
  const profile: RouterProfile = { choice: 'on', baseUrl, revision: randomUUID(), hasKey: !!key }
  return { key, profile, models, previous: current.revision, refresh }
}

// Called inside the same transaction as the linked agents' settings.
export function commitRouterChange(store: Store, change: RouterChange) {
  const { previous, profile, models, key } = change
  if (routerProfile(store).revision !== previous) throw Error(stale)
  setSetting(store.db, profileId, JSON.stringify(profile))
  setSetting(store.db, modelsId, JSON.stringify(models))
  if (!change.refresh) store.setKey(secretId, key ?? '')
}

export function clearRouterOnImport(store: Store) {
  // A portable transfer must never inherit the destination's gateway.
  const prior = routerProfile(store)
  setSetting(
    store.db,
    profileId,
    JSON.stringify({
      choice: prior.choice === 'ask' ? 'ask' : 'off',
      baseUrl: routerDefault,
      revision: randomUUID(),
    }),
  )
  setSetting(store.db, modelsId, '[]')
}
