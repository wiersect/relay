import { workspaceFetch } from './session'
import type { Agent, Board } from '../engine/types.ts'
import { chatUrl } from './chat-url.ts'
export { chatUrl }
export async function post(path: string, data: unknown, signal?: AbortSignal, thread?: string) {
  const res = await workspaceFetch(chatUrl('/api/' + path, thread), {
    method: 'POST',
    signal,
    headers: { 'content-type': 'application/json', 'x-relay': '1' },
    body: JSON.stringify(data),
  })
  if (!res.ok) throw Error((await res.json()).error ?? 'Request failed')
  return res.json() as Promise<{ id?: string }>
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
  newChat(): Promise<void>
  switchChat(id: string): void
  renameChat(title: string, id: string): Promise<boolean>
  newTask(): void
  go: (page: Page) => void
  openFile: (path: string) => void
  run: (path: string, data: unknown) => Promise<boolean>
  edit: (agent?: Agent, provider?: '9router') => void
  details: (id: string) => void
  showAgent: (id: string) => void
  showTeam: (batch: string) => void
}
export type PanelProps = { board: Board; actions: Actions }
