import type { DatabaseSync } from 'node:sqlite'

export class AccessError extends Error {
  status: number
  wait?: number
  constructor(status: number, message: string, wait?: number) {
    super(message)
    this.status = status
    this.wait = wait
  }
}

function tooMany(ms: number): never {
  throw new AccessError(429, 'Too many attempts. Try again later.', Math.max(1, Math.ceil(ms / 1000)))
}

// Relay has one account on one loopback listener. Varying request headers, host
// aliases, session IDs or login stages cannot create new buckets.
export class RequestLimit {
  private times: number[] = []
  private limit: number
  constructor(limit: number) {
    this.limit = limit
  }
  take() {
    const now = Date.now()
    while (this.times.length && this.times[0] <= now - 60_000) this.times.shift()
    if (this.times.length >= this.limit) tooMany(this.times[0] + 60_000 - now)
    this.times.push(now)
  }
}

const windowMs = 300_000
export class Failures {
  private db: DatabaseSync
  constructor(db: DatabaseSync) {
    this.db = db
    db.exec('CREATE TABLE IF NOT EXISTS auth_failures (at INTEGER NOT NULL)')
  }
  check() {
    const now = Date.now()
    this.db.prepare('DELETE FROM auth_failures WHERE at <= ?').run(now - windowMs)
    const row = this.db.prepare('SELECT COUNT(*) AS total, MIN(at) AS first FROM auth_failures').get()!
    if (Number(row.total) >= 5) tooMany(Number(row.first) + windowMs - now)
  }
  reject(): never {
    this.db.prepare('INSERT INTO auth_failures VALUES (?)').run(Date.now())
    throw new AccessError(401, 'Invalid password or code.')
  }
  clear() {
    this.db.exec('DELETE FROM auth_failures')
  }
}
