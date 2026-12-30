// Stable wire values. Both the editor and server use this table, so a selection cannot
// inject arbitrary provider fields or pass command-line arguments through an effort setting.
export type Reasoning = { method: string; value: string; budget?: number }
export type Method = { id: string; label: string; values: readonly string[] }
export const minBudget = 1024
export const maxBudget = 32000
export const invalidReasoning = 'Invalid reasoning settings for this provider.'
export const reasoningErrors = [
  invalidReasoning,
  'Reasoning settings rejected. Check the model and provider.',
  'The thinking budget exceeds the remaining cost limit.',
  'The ACP agent did not confirm the requested reasoning effort.',
  'Unsupported CLI reasoning effort.',
]
const standard = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']
const claude = ['low', 'medium', 'high', 'xhigh', 'max']
const effort = (values: readonly string[], label = 'Reasoning effort'): Method => ({
  id: 'effort',
  label,
  values,
})
const deepseek: Method = {
  id: 'deepseek',
  label: 'DeepSeek',
  values: ['disabled', 'enabled', 'low', 'high', 'max'],
}
const gemini: Method = {
  id: 'gemini',
  label: 'Gemini',
  values: ['none', 'minimal', 'low', 'medium', 'high', 'xhigh'],
}
const ollama: Method = { id: 'ollama', label: 'Ollama', values: standard }
const openrouter: Method = { id: 'openrouter', label: 'OpenRouter', values: standard }
const qwen: Method = { id: 'qwen', label: 'Qwen / vLLM', values: ['disabled', 'enabled'] }
const chat = effort(standard, 'OpenAI compatible')
const methods: Record<string, Method[]> = {
  mock: [],
  responses: [effort(standard)],
  '9router': [chat, deepseek, gemini, openrouter, ollama, qwen],
  openai: [chat, deepseek, gemini, openrouter, ollama, qwen],
  local: [ollama, chat, qwen, deepseek, gemini, openrouter],
  deepseek: [deepseek],
  gemini: [gemini],
  openrouter: [openrouter],
  ollama: [ollama],
  anthropic: [
    { id: 'adaptive', label: 'Adaptive', values: ['default', ...claude] },
    { id: 'claude-effort', label: 'Effort only', values: claude },
    { id: 'manual', label: 'Manual budget', values: ['enabled'] },
    { id: 'disabled', label: 'Off', values: ['disabled'] },
  ],
  codex: [effort(['low', 'medium', 'high', 'xhigh', 'max', 'ultra'])],
  claude: [effort(claude)],
}
const custom = [effort([...standard, 'ultra'])]
export function methodsFor(provider: string): readonly Method[] {
  return Object.hasOwn(methods, provider) ? methods[provider] : custom
}
export function validateReasoning(provider: string, raw: unknown): Reasoning | undefined {
  if (raw === undefined || raw === null) return undefined
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw Error(invalidReasoning)
  const { method, value, budget } = raw as Reasoning
  const kind = methodsFor(provider).find((m) => m.id === method)
  if (
    !kind?.values.includes(value) ||
    Object.keys(raw).some((k) => !['method', 'value', 'budget'].includes(k))
  )
    throw Error(invalidReasoning)
  if (method === 'manual') {
    if (
      typeof budget !== 'number' ||
      !Number.isSafeInteger(budget) ||
      budget < minBudget ||
      budget > maxBudget
    )
      throw Error(invalidReasoning)
    return { method, value, budget }
  }
  if (budget !== undefined) throw Error(invalidReasoning)
  return { method, value }
}
