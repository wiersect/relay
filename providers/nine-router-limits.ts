import type { ModelReference, RouterModel } from '../engine/nine-router.ts'
import { modelLimits } from './model-limits.generated.ts'

// 9Router v0.6.5, open-sse/providers/capabilities.js, DEFAULT_CAPABILITIES.
// Real routes can have these limits too. Never replace them with a model spec.
const defaultContext = 200000
const defaultOutput = 64000

const byId = new Map<string, ModelReference>()
const byName = new Map<string, ModelReference | undefined>()
const labs = new Set<string>()
for (const [id, context, output] of modelLimits) {
  const key = id.toLowerCase()
  const [lab, name] = key.split('/')
  const reference = { id, context, ...(output && { output }) }
  labs.add(lab)
  byId.set(key, reference)
  // A future catalog may have the same model ID under multiple labs.
  byName.set(name, byName.has(name) ? undefined : reference)
}

const labAliases = new Map([
  ['meta-llama', 'meta'],
  ['qwen', 'alibaba'],
  ['x-ai', 'xai'],
  ['z-ai', 'zhipuai'],
])

function referenceFor(id: string) {
  // Strip only route decorations defined by 9Router, for display lookup only.
  const parts = id
    .toLowerCase()
    .replace(/\((none|minimal|low|medium|high|xhigh|max|ultra|thinking|persistent)\)$/, '')
    .replace(/\[1m\]$/, '')
    .split('/')
  if (parts.length > 3 || parts.some((p) => !p)) return
  let name = parts.pop()!
  if (parts[0] === 'openrouter') name = name.replace(/:free$/, '')
  name = name.replace(/^(claude-[a-z]+-\d+)\.(\d+)(?=-|$)/, '$1-$2')
  if (name === 'nemotron-3.5-lightning-30b-a3b') name = 'nemotron-3.5-lightning'

  // Accept lab/model and gateway/lab/model. A gateway with bare IDs can
  // use an unambiguous model name, never another route's advertised limits.
  const prefix = parts.at(-1) ?? ''
  const lab = labAliases.get(prefix) ?? prefix
  if (parts.length === 2 || labs.has(lab)) return byId.get(lab + '/' + name)
  return byName.get(name)
}

export function withModelReference(route: RouterModel): RouterModel {
  if (route.combo) return route
  const reference = referenceFor(route.id)
  const differs =
    reference &&
    (route.context !== reference.context ||
      (reference.output !== undefined && route.output !== reference.output))
  const possibleDefaults =
    (route.context === defaultContext && reference?.context !== defaultContext) ||
    (route.output === defaultOutput && reference?.output !== defaultOutput)
  if (!differs && !possibleDefaults) return route
  return {
    ...route,
    ...(differs && { reference }),
    ...(possibleDefaults && { possibleDefaults }),
  }
}
