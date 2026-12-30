/** A provider explicitly reported a temporary failure. Only the scheduler may retry it. */
export class TransientError extends Error {
  readonly retryAfterMs?: number

  constructor(message: string, retryAfterMs?: number) {
    super(message)
    this.name = 'TransientError'
    this.retryAfterMs = retryAfterMs
  }
}
