import { randomBytes } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Store } from '../engine/storage.ts'
import { AccessError, Failures, RequestLimit } from './rate-limit.ts'
import {
  digest,
  enrollment,
  matchesPassword,
  newRecoveryCodes,
  passwordHash,
  passwordText,
  recoveryHash,
  totpStep,
} from './credentials.ts'

type Stage = 'password' | 'verify' | 'ready'
type Ticket = { id: string; stage: Stage; expires: number }
type Account = { password: string | null; factor: string | null; last: number; recovery: string[] }
type Input = Record<string, unknown>
type Result = { ticket?: Ticket; token?: string; extra?: Record<string, unknown> }
const challengeMs = 5 * 60_000
const sessionMs = 12 * 60 * 60_000
const invalidSession = () => new AccessError(401, 'Sign in again.')
const invalidRequest = () => new AccessError(400, 'Request failed')
const invalidSetup = () => new AccessError(400, 'Start two-factor setup again.')
const newPasswordError = 'Use a different password with 8 to 128 characters.'

// Sessions and factors never enter the board snapshot, prompts or application events.
export class Authentication {
  private store: Store
  private failures: Failures
  private attempts = new RequestLimit(30)
  private queue = Promise.resolve()
  constructor(store: Store) {
    this.store = store
    this.failures = new Failures(store.db)
    store.db.exec(`
      CREATE TABLE IF NOT EXISTS auth_account (id INTEGER PRIMARY KEY CHECK(id = 1), data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS auth_sessions (
        id TEXT PRIMARY KEY, stage TEXT NOT NULL, expires INTEGER NOT NULL,
        pending BLOB, deadline INTEGER
      );
      INSERT OR IGNORE INTO auth_account VALUES(1, '{"password":null,"factor":null,"last":-1,"recovery":[]}');
    `)
    this.cleanup()
  }

  private cleanup() {
    this.store.db.prepare('DELETE FROM auth_sessions WHERE expires <= ?').run(Date.now())
    this.store.db
      .prepare('UPDATE auth_sessions SET pending=NULL,deadline=NULL WHERE deadline <= ?')
      .run(Date.now())
  }
  private account(): Account {
    const row = this.store.db.prepare('SELECT data FROM auth_account WHERE id=1').get()!
    return JSON.parse(String(row.data))
  }
  private find(id: string): Ticket | undefined {
    return this.store.db
      .prepare('SELECT id, stage, expires FROM auth_sessions WHERE id=? AND expires>?')
      .get(id, Date.now()) as Ticket | undefined
  }
  private name(req: IncomingMessage) {
    return 'relay_session_' + req.socket.localPort
  }
  private current(req: IncomingMessage) {
    const prefix = this.name(req) + '='
    const cookie = req.headers.cookie
      ?.split(';')
      .map((c) => c.trim())
      .find((c) => c.startsWith(prefix))
    if (!cookie) return
    const token = cookie.slice(prefix.length)
    if (/^[a-zA-Z0-9_-]{43}$/.test(token)) return this.find(digest(token))
  }
  authorized(req: IncomingMessage) {
    const ticket = this.current(req)
    if (ticket?.stage === 'ready') return ticket.id
  }
  valid(id: string) {
    return this.find(id)?.stage === 'ready'
  }

  private describe(ticket?: Ticket) {
    const account = this.account()
    return {
      stage: ticket?.stage ?? 'login',
      firstLogin: account.password === null,
      twoFactor: ticket?.stage === 'ready' || ticket?.stage === 'verify' ? !!account.factor : false,
      expiresAt: ticket?.expires,
    }
  }
  status(req: IncomingMessage) {
    return this.describe(this.current(req))
  }

  // Roll credential changes, spent recovery codes and session revocations into
  // one synchronous transaction, only after all async password work is done.
  private commit(
    previous: Ticket | undefined,
    stage: Stage | undefined,
    account?: Account,
    revokeAll = false,
    extra?: Result['extra'],
  ): Result {
    const { db } = this.store
    const token = randomBytes(32).toString('base64url')
    const id = digest(token)
    const expires = Date.now() + (stage === 'ready' ? sessionMs : challengeMs)
    db.exec('BEGIN IMMEDIATE')
    try {
      if (previous && !this.find(previous.id)) throw invalidSession()
      if (revokeAll) db.exec('DELETE FROM auth_sessions')
      else if (previous) db.prepare('DELETE FROM auth_sessions WHERE id=?').run(previous.id)
      if (account) db.prepare('UPDATE auth_account SET data=? WHERE id=1').run(JSON.stringify(account))
      if (stage)
        db.prepare('INSERT INTO auth_sessions(id, stage, expires) VALUES(?,?,?)').run(id, stage, expires)
      if (stage === 'ready') this.failures.clear()
      db.exec('COMMIT')
    } catch (e) {
      db.exec('ROLLBACK')
      throw e
    }
    return stage ? { ticket: { id, stage, expires }, token, extra } : { token: '' }
  }

  private checkFactor(account: Account, code: string) {
    if (!account.factor) throw invalidSession()
    const hash = recoveryHash(code)
    const index = account.recovery.indexOf(hash)
    if (index !== -1) {
      account.recovery.splice(index, 1)
      return
    }
    const secret = this.store.unseal('auth:totp', Buffer.from(account.factor, 'base64'))
    const step = totpStep(secret, code, account.last)
    if (step === null) return this.failures.reject()
    account.last = step
  }

  private async change(req: IncomingMessage, action: string, input: Input): Promise<Result> {
    this.cleanup()
    const ticket = this.current(req)
    if (action === 'logout') return this.commit(ticket, undefined)
    this.failures.check()
    const account = this.account()
    const password = passwordText(input.password)
    const code = typeof input.code === 'string' ? input.code.trim() : ''
    const checkPassword = async () => {
      if (!password || !(await matchesPassword(password, account.password))) this.failures.reject()
    }

    if (action === 'login') {
      await checkPassword()
      const stage = account.password === null ? 'password' : account.factor ? 'verify' : 'ready'
      return this.commit(ticket, stage)
    }
    if (!ticket) throw invalidSession()
    if (action === 'verify' && ticket.stage === 'verify') {
      this.checkFactor(account, code)
      return this.commit(ticket, 'ready', account)
    }
    if (action === 'password' && (ticket.stage === 'password' || ticket.stage === 'ready')) {
      const first = ticket.stage === 'password'
      if (first !== (account.password === null)) throw invalidSession()
      const next = passwordText(input.newPassword)
      if ([...next.trim()].length < 8 || (!first && password === next))
        throw new AccessError(400, newPasswordError)
      if (!first) {
        await checkPassword()
        if (account.factor) this.checkFactor(account, code)
      }
      account.password = await passwordHash(next)
      return this.commit(ticket, 'ready', account, true)
    }
    if (ticket.stage !== 'ready') throw invalidSession()
    if (action === 'confirm') {
      await checkPassword()
      if (!this.valid(ticket.id)) throw invalidSession()
      if (account.factor) {
        this.checkFactor(account, code)
        this.store.db.prepare('UPDATE auth_account SET data=? WHERE id=1').run(JSON.stringify(account))
      }
      this.failures.clear()
      return { ticket }
    }
    if (action === 'enroll' && !account.factor) {
      await checkPassword()
      if (!this.valid(ticket.id)) throw invalidSession()
      const setup = enrollment()
      const pending = this.store.seal('auth:pending:' + ticket.id, setup.secret)
      this.store.db
        .prepare('UPDATE auth_sessions SET pending=?,deadline=? WHERE id=?')
        .run(pending, Date.now() + challengeMs, ticket.id)
      return { ticket, extra: setup }
    }
    if (action === 'enable' && !account.factor) {
      const row = this.store.db
        .prepare('SELECT pending FROM auth_sessions WHERE id=? AND deadline>?')
        .get(ticket.id, Date.now())
      if (!row?.pending) throw invalidSetup()
      const secret = this.store.unseal('auth:pending:' + ticket.id, row.pending as Uint8Array)
      const step = totpStep(secret, code, -1)
      if (step === null) return this.failures.reject()
      const recoveryCodes = newRecoveryCodes()
      account.factor = this.store.seal('auth:totp', secret).toString('base64')
      account.last = step
      account.recovery = recoveryCodes.map(recoveryHash)
      return this.commit(ticket, 'ready', account, true, { recoveryCodes })
    }
    if (action === 'disable' && account.factor) {
      await checkPassword()
      this.checkFactor(account, code)
      account.factor = null
      account.last = -1
      account.recovery = []
      return this.commit(ticket, 'ready', account, true)
    }
    throw invalidRequest()
  }

  async update(req: IncomingMessage, res: ServerResponse, action: string, input: Input) {
    if (action !== 'logout') this.attempts.take()
    // Bound concurrent KDF memory and serialize first setup, OTP use and failure checks.
    const result = this.queue.then(() => this.change(req, action, input))
    this.queue = result.then(
      () => {},
      () => {},
    )
    const { ticket, token, extra } = await result
    if (token !== undefined) {
      const lifetime = ticket ? Math.ceil((ticket.expires - Date.now()) / 1000) : 0
      const cookie =
        this.name(req) + '=' + token + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' + lifetime
      res.setHeader('Set-Cookie', cookie)
    }
    return { ...this.describe(ticket), ...extra }
  }
}
