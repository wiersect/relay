// Shared browser/server wire types. Keys and dashboard sessions are never public state.
export const routerDefault = 'http://127.0.0.1:20128/v1'
export type RouterProfile = {
  choice: 'ask' | 'off' | 'on'
  baseUrl: string
  hasKey: boolean
  revision: string
}
export type RouterDetection = {
  installed: boolean
  version?: string
  service: 'online' | 'offline' | 'unknown'
}
export type ModelReference = { id: string; context: number; output?: number }
export type RouterModel = {
  id: string
  owner: string
  combo: boolean
  tools?: boolean
  vision?: boolean
  reasoning?: boolean
  // Only the limits returned for this exact route belong in context/output.
  context?: number
  output?: number
  reference?: ModelReference
  possibleDefaults?: boolean
  levels?: string[]
}
export type RouterCatalog = { profile: RouterProfile; models: RouterModel[] }
