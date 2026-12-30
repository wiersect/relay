import { reasoningErrors } from './reasoning.ts'

// Connection tests can involve unsaved keys. Only return codes or fixed
// messages owned by Relay, never arbitrary adapter output.
const known = new Set([
  ...reasoningErrors,
  'Provider refused the connection',
  'Provider connection closed unexpectedly',
  'Provider connection failed',
  'Model reached the output limit before finishing.',
  'Model returned reasoning without a visible answer.',
  'Invalid or incomplete model response',
  'Provider requested a longer wait. Retry later.',
  'Check the provider’s quota or billing before retrying.',
  'Add an API key for this provider',
  'Insufficient task budget for the next model call',
  'Choose a model before connecting',
  'Invalid provider URL',
])
export function probeFailure(error: unknown, signal: AbortSignal) {
  if (signal.aborted)
    return signal.reason?.name === 'TimeoutError'
      ? 'Connection test timed out. Try a longer timeout in Settings.'
      : 'Test canceled'
  const text = error instanceof Error ? error.message : ''
  if (known.has(text) || /^Provider returned HTTP [1-5]\d\d$/.test(text)) return text
  return 'Connection failed. Check the provider, credentials, model and endpoint.'
}
