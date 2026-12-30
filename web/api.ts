import { workspaceFetch } from './session'
import type { Agent, Board } from '../engine/types.ts'
export async function post(path: string, data: unknown, signal?: AbortSignal) {
  const res = await workspaceFetch('/api/' + path, {
    method: 'POST',
    signal,
    headers: { 'content-type': 'application/json', 'x-relay': '1' },
    body: JSON.stringify(data),
  })
  if (!res.ok) throw Error((await res.json()).error ?? 'Request failed')
}
export const labels: Record<string, string> = {
  mock: 'Mock provider',
  '9router': '9Router',
  openai: 'OpenAI compatible',
  responses: 'OpenAI Responses',
  anthropic: 'Anthropic',
  deepseek: 'DeepSeek',
  gemini: 'Gemini',
  openrouter: 'OpenRouter',
  ollama: 'Ollama',
  local: 'Local model',
  codex: 'Codex CLI',
  claude: 'Claude Code',
}
export type Page =
  | 'Chat'
  | 'Team messages'
  | 'Task board'
  | 'Project'
  | 'Exploration graph'
  | 'Agents'
  | 'Settings'
  | 'Usage & Analytics'
export type Actions = {
  go: (page: Page) => void
  openFile: (path: string) => void
  run: (path: string, data: unknown) => Promise<boolean>
  edit: (agent?: Agent, provider?: '9router') => void
  details: (id: string) => void
  showAgent: (id: string) => void
  showTeam: (batch: string) => void
}
export type PanelProps = { board: Board; actions: Actions }
