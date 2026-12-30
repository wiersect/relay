import type { Board } from './types.ts'

// Seconds in the UI and database. Older checkpoints lack both properties.
export const timeoutDefaults = { modelTimeout: 600, testTimeout: 120 }
export const minTimeout = 5
export const maxTimeout = 1800

export function requestLimits(value: Board['limits']) {
  const timeouts: Partial<typeof timeoutDefaults> = {}
  for (const key of ['modelTimeout', 'testTimeout'] as const) {
    const n = value[key]
    if (n === undefined) continue
    if (!Number.isInteger(n) || n < minTimeout || n > maxTimeout)
      throw Error('Use a timeout between 5 and 1800 seconds.')
    timeouts[key] = n
  }
  return timeouts
}

export function deadline(limits: Board['limits'], http: boolean, probe = false) {
  if (!http) return probe ? 30_000 : 300_000
  const key = probe ? 'testTimeout' : 'modelTimeout'
  const seconds = limits[key]
  return (
    1000 *
    (seconds && Number.isInteger(seconds) && seconds >= minTimeout && seconds <= maxTimeout
      ? seconds
      : timeoutDefaults[key])
  )
}
