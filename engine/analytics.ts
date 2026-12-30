// The web client imports this contract without importing any database code.
export const periods = ['today', '24h', '7d', '30d', '60d', 'all'] as const
export type Period = (typeof periods)[number]
export type Outcome = 'ok' | 'error' | 'canceled'
export type Amounts = {
  input: number
  cached: number | null
  output: number
  cost: number
  inputCost: number | null
  outputCost: number | null
}
export type Entry = Amounts & {
  id: number
  at: number
  agent: string
  name: string
  provider: string
  model: string
  kind: 'chat' | 'contract' | 'task' | 'help' | 'test'
  task: string | null
  status: Outcome
  duration: number
  estimated: number
}
export type Totals = Amounts & {
  requests: number
  estimates: number
  errors: number
  cacheReports: number
}
export type Group = Totals & {
  key: string
  name: string
  providers: string
  last: number
  status: Outcome
}
export type Point = {
  at: number
  input: number
  output: number
  requests: number
  cost: number
}
export type Report = {
  period: Period
  start: number
  end: number
  unit: 'hour' | 'day' | 'month'
  series: Point[]
  totals: Totals
  filtered: Totals
  providers: Group[]
  models: Group[]
  agents: Group[]
  recent: Entry[]
  matches: number
  page: number
}
export const pageSize = 25
