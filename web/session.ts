import { useEffect, useState } from 'react'

export type Session = {
  stage: 'login' | 'password' | 'verify' | 'ready'
  firstLogin: boolean
  twoFactor: boolean
  expiresAt?: number
}
type AuthResponse = Session & { secret?: string; uri?: string; recoveryCodes?: string[] }
const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('relay.session') : undefined
let version = 0
let pending = 0
let notify: ((session: Session) => void) | undefined

// Keep the cookie out of JavaScript. Only publish session state to React. Setup
// keys and recovery codes remain inside the security dialog for this request.
function publish({ stage, firstLogin, twoFactor, expiresAt }: Session) {
  notify?.({ stage, firstLogin, twoFactor, expiresAt })
}

export async function auth(action: string, data: object = {}): Promise<AuthResponse> {
  version++
  pending++
  try {
    const response = await fetch('/api/auth/' + action, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-relay': '1' },
      body: JSON.stringify(data),
    }).catch(() => {
      throw Error('Request failed')
    })
    const result = await response.json()
    if (!response.ok) {
      if (result.error === 'Sign in again.') void refreshSession(true)
      throw Object.assign(Error(result.error ?? 'Request failed'), {
        retryAfter: Number(response.headers.get('retry-after')) || undefined,
      })
    }
    publish(result)
    if (action !== 'enroll') channel?.postMessage('refresh')
    return result
  } finally {
    pending--
  }
}

export async function refreshSession(force = false) {
  if (pending && !force) return
  const request = ++version
  try {
    const response = await fetch('/api/auth/status', { cache: 'no-store' })
    if (!response.ok) throw Error()
    const state = await response.json()
    if (version === request) publish(state)
  } catch {
    // Recheck on reconnect, tab focus or expiry.
  }
}

export async function workspaceFetch(input: string, init?: RequestInit) {
  const response = await fetch(input, init)
  if (response.status === 401) void refreshSession()
  return response
}

export function useSession() {
  const [session, setSession] = useState<Session>()
  useEffect(() => {
    notify = setSession
    const update = () => void refreshSession()
    update()
    channel?.addEventListener('message', update)
    window.addEventListener('focus', update)
    window.addEventListener('pageshow', update)
    return () => {
      notify = undefined
      channel?.removeEventListener('message', update)
      window.removeEventListener('focus', update)
      window.removeEventListener('pageshow', update)
    }
  }, [])
  useEffect(() => {
    if (!session) {
      const retry = setInterval(() => void refreshSession(), 4000)
      return () => clearInterval(retry)
    }
    if (!session.expiresAt) return
    const timeout = setTimeout(
      () => {
        setSession(undefined)
        void refreshSession()
      },
      Math.max(0, session.expiresAt - Date.now() + 100),
    )
    return () => clearTimeout(timeout)
  }, [session])
  return session
}
