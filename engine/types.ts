import type { Reasoning } from './reasoning.ts'
import type { Attachment, ModelMedia } from './media.ts'
import type { Locale } from '../i18n/core.ts'
export type Agent = {
  disabled?: boolean
  id: string
  name: string
  role: string
  provider: string
  model: string
  reasoning?: Reasoning
  baseUrl: string
  inputRate: number
  outputRate: number
  hasKey: boolean
}
export type Status = 'Pending' | 'Running' | 'Done' | 'Failed' | 'Blocked'
export type Usage = { input: number; cached?: number; output: number; cost: number; estimated?: boolean }
export type Task = {
  /** Derived for the board only. Portable exports do not contain private jobs. */
  canContinue?: boolean
  held?: boolean
  followUp?: boolean
  retryAt?: number
  id: string
  title: string
  details: string
  owner: string
  dependencies: string[]
  status: Status
  progress: string[]
  contract: string
  batch: string
  steps: number
  cost: number
  attempt: number
  error?: string
  checks: string[]
  files: string[]
  created: number
  updated: number
}
export type Chat = {
  skill?: string
  direct?: boolean
  id: string
  from: 'user' | 'A'
  text: string
  at: number
  replyTo?: string
  locale?: Locale
  attachments?: Attachment[]
}
export type EventLog = { at: number; agent: string; text: string; task?: string }
export type Mail = {
  at: number
  from: string
  to: string
  text: string
  task?: string
  attempt?: number
  related?: string
  thread?: string
  kind?: 'message' | 'question' | 'answer' | 'handoff' | 'unavailable' | 'repair' | 'alert'
}
export type Approval = {
  mcp?: string
  id: string
  task: string
  agent: string
  command: string
  at: number
  verification: boolean
}
export type Operation = {
  action: 'enable' | 'disable' | 'restart' | 'withdraw' | 'retry' | 'reassign' | 'add'
  id: string
  owner?: string
  title?: string
  details?: string
}
export type Proposal = {
  scope?: string
  id: string
  operation: Operation
  at: number
}
export type ThreadSummary = {
  id: string
  title: string
  created: number
  updated: number
  running: number
  approvals: number
  tasks: number
  paused: boolean
  failed: number
}
export type Board = {
  threadId?: string
  threads?: ThreadSummary[]
  nineRouter?: import('./nine-router.ts').RouterProfile
  autoRepair?: boolean
  proposals?: Proposal[]
  agents: Agent[]
  tasks: Task[]
  usage: Record<string, Usage>
  logs: EventLog[]
  messages: Mail[]
  chat: Chat[]
  approvals: Approval[]
  paused: boolean
  limits: { maxSteps: number; maxCost: number; modelTimeout?: number; testTimeout?: number }
  activity: Record<string, string>
  files: string[]
  providers: string[]
  apiProviders: string[]
  replying: number
  revision: number
  requestRevision?: number
}
export type Call = { name: string; arguments: Record<string, unknown> }
export type ResponseTurn = { text?: string; calls?: Call[]; usage?: Partial<Usage> }
export type MCPAccess = { port: number; token: string; coordinator: boolean }
export type Turn = {
  agent: Agent
  system: string
  prompt: string
  media?: ModelMedia[]
  signal: AbortSignal
  mcp: MCPAccess
  key?: string
  probe?: boolean
  maxOutput?: number
  longRequest?: boolean
  routerOwner?: string
  suppliedTools?: string[]
  budget: number
}
export interface Adapter {
  acceptsKey?: boolean
  run(turn: Turn): Promise<ResponseTurn>
}
