import { useState } from 'react'
import { BrainCircuit, Check, ChevronDown, RotateCcw, SlidersHorizontal } from 'lucide-react'
import { methodsFor, maxBudget, minBudget, type Reasoning } from '../engine/reasoning'
import type { Agent } from '../engine/types'
import { Dialog } from './components'
import { apiDefaults } from '../engine/endpoints'
import { post } from './api'
import { useI18n } from './i18n'
import type { Translate } from '../i18n/core'
import './reasoning.css'

const levels: Record<string, string> = {
  default: 'Provider default',
  none: 'Off',
  disabled: 'Off',
  enabled: 'On',
  minimal: 'Minimal',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'Extra high',
  max: 'Max',
  ultra: 'Ultra',
}

function describe(setting: Reasoning | undefined, t: Translate, number: (n: number) => string) {
  if (!setting) return t('Provider default')
  if (setting.method === 'manual') return t('{count} tokens', { count: number(setting.budget!) })
  if (setting.method === 'adaptive')
    return t('Adaptive') + (setting.value === 'default' ? '' : ' · ' + t(levels[setting.value]))
  return t(levels[setting.value])
}

export function ReasoningSummary({ agent }: { agent: Agent }) {
  const { t, number } = useI18n()
  if (agent.provider === 'mock') return null
  return (
    <small className="effort-summary">
      <BrainCircuit aria-hidden />
      {t('Reasoning')} · {describe(agent.reasoning, t, number)}
    </small>
  )
}

type Props = {
  provider: string
  value?: Reasoning
  change: (setting: Reasoning | undefined) => void
}
export function ReasoningFields({ provider, value, change }: Props) {
  const { t } = useI18n()
  const methods = methodsFor(provider)
  const [format, choose] = useState(value?.method ?? methods[0]?.id)
  const anthropic = provider === 'anthropic'
  const selected = methods.find((m) => m.id === (value?.method ?? format)) ?? methods[0]
  const choices = anthropic && !value ? [] : (selected?.values ?? [])
  const hasMethods = methods.length > 1
  const isCommand = provider !== 'mock' && !Object.hasOwn(apiDefaults, provider)
  const modeLabel = anthropic ? 'Thinking mode' : 'Reasoning method'
  function selectMethod(id: string) {
    const method = methods.find((item) => item.id === id)
    choose(id)
    if (!method || !anthropic) change(undefined)
    else if (id === 'manual') change({ method: id, value: 'enabled', budget: 4096 })
    else change({ method: id, value: id === 'claude-effort' ? 'medium' : method.values[0] })
  }
  function hint() {
    if (provider === 'mock')
      return 'This mock model has no reasoning settings. Choose another provider to adjust them.'
    if (value?.method === 'adaptive')
      return 'Adaptive thinking lets Claude decide when to reason. Effort sets how much work to do.'
    if (value?.method === 'manual')
      return 'Manual thinking is for older Claude models. Use 1,024 to 32,000 tokens.'
    if (value?.method === 'claude-effort')
      return 'Keep Claude’s default thinking mode and change only the effort.'
    if (value?.method === 'effort' && provider === 'openai' && value.value === 'max')
      return 'For models that reject Max in Chat Completions, try OpenAI Responses.'
    if (hasMethods && !anthropic && !value)
      return 'Choose the format your endpoint supports. Switching formats does not change your connection.'
    if (!value) return 'Default leaves reasoning to the provider.'
    if (isCommand) return 'The CLI must support the selected effort.'
    return 'Higher effort can use more tokens and take longer. Available levels depend on the model.'
  }
  return (
    <section className="reasoning-fields" aria-label={t('Agent reasoning')}>
      <div className="reason-title">
        <BrainCircuit className="accent" aria-hidden />
        <b>{t('Reasoning')}</b>
        {value && (
          <button
            type="button"
            className="reason-reset"
            onClick={() => {
              choose(methods[0]?.id)
              change(undefined)
            }}
          >
            <RotateCcw />
            {t('Reset to default')}
          </button>
        )}
      </div>
      {hasMethods && (
        <label className="field">
          {t(modeLabel)}
          <select
            name="reasoningMethod"
            value={anthropic ? (value?.method ?? '') : selected.id}
            onChange={(e) => selectMethod(e.target.value)}
          >
            {anthropic && <option value="">{t('Provider default')}</option>}
            {methods.map((m) => (
              <option key={m.id} value={m.id}>
                {t(m.label)}
              </option>
            ))}
          </select>
        </label>
      )}
      {value?.method === 'manual' ? (
        <label className="field">
          {t('Thinking budget (tokens)')}
          <input
            name="reasoningBudget"
            type="number"
            required
            min={minBudget}
            max={maxBudget}
            step={1}
            value={value.budget ?? ''}
            onChange={(e) =>
              change({ ...value, budget: e.target.value === '' ? undefined : e.target.valueAsNumber })
            }
          />
        </label>
      ) : (
        choices.length > 1 && (
          <fieldset className="reason-levels">
            <legend>{t(selected.id === 'qwen' ? 'Thinking mode' : 'Reasoning effort')}</legend>
            <div>
              {(anthropic ? choices : ['default', ...choices]).map((option) => {
                const active = (value?.value ?? 'default') === option
                return (
                  <button
                    type="button"
                    key={option}
                    aria-pressed={active}
                    data-level={option}
                    aria-label={t(levels[option])}
                    onClick={() =>
                      change(
                        option === 'default' && !anthropic
                          ? undefined
                          : { method: selected.id, value: option },
                      )
                    }
                  >
                    {active && <Check aria-hidden />}
                    {t(option === 'default' ? 'Default' : levels[option])}
                  </button>
                )
              })}
            </div>
          </fieldset>
        )
      )}
      <small>{t(hint())}</small>
    </section>
  )
}

function ReasoningDialog({
  agent,
  active,
  edit,
  close,
}: {
  agent: Agent
  active: boolean
  edit: () => void
  close: () => void
}) {
  const { t, event, label } = useI18n()
  const [original] = useState(agent)
  const [setting, change] = useState(agent.reasoning)
  const [pending, busy] = useState(false)
  const [error, fail] = useState('')
  const isMock = original.provider === 'mock'
  async function save() {
    if (active || pending) return
    busy(true)
    try {
      const { id, provider, model, baseUrl } = original
      await post('reasoning', { id, provider, model, baseUrl, reasoning: setting ?? null })
      close()
    } catch (e) {
      fail((e as Error).message)
    } finally {
      busy(false)
    }
  }
  return (
    <Dialog title={t('Reasoning for {name}', { name: original.name })} close={close}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
          <b>{label(original.provider)}</b>
          <span className="muted">{original.model || t('CLI default')}</span>
        </div>
        <fieldset disabled={pending} className="min-w-0">
          <ReasoningFields
            provider={original.provider}
            value={setting}
            change={(value) => {
              change(value)
              fail('')
            }}
          />
        </fieldset>
        {active && !isMock && (
          <small className="block">
            {t('Wait for this agent to finish or stop its task before saving changes.')}
          </small>
        )}
        {error && (
          <div className="text-sm text-red-500" role="alert">
            {event(error)}
          </div>
        )}
        <div className="reason-actions flex flex-wrap gap-2 justify-end">
          <button
            type="button"
            className={'btn mr-auto ' + (isMock ? 'primary' : '')}
            disabled={pending}
            onClick={() => {
              close()
              edit()
            }}
          >
            <SlidersHorizontal />
            {t(isMock ? 'Configure provider' : 'Configure model')}
          </button>
          <button type="button" className="btn" onClick={close}>
            {t('Cancel')}
          </button>
          {!isMock && (
            <button type="submit" className="btn primary" disabled={pending || active}>
              {t(pending ? 'Saving…' : 'Save changes')}
            </button>
          )}
        </div>
      </form>
    </Dialog>
  )
}

export function ReasoningButton({
  agent,
  active,
  edit,
}: {
  agent: Agent
  active: boolean
  edit: () => void
}) {
  const { t, number } = useI18n()
  const [open, toggle] = useState(false)
  const name = agent.reasoning ? describe(agent.reasoning, t, number) : t('Reasoning')
  return (
    <>
      <button
        className={'reasoning-button' + (agent.reasoning ? ' configured' : '')}
        type="button"
        title={t('Reasoning') + ' · ' + describe(agent.reasoning, t, number)}
        aria-label={t('Reasoning')}
        aria-haspopup="dialog"
        onClick={() => toggle(true)}
      >
        <BrainCircuit aria-hidden />
        <span>{name}</span>
        <ChevronDown aria-hidden />
      </button>
      {open && <ReasoningDialog agent={agent} active={active} edit={edit} close={() => toggle(false)} />}
    </>
  )
}
