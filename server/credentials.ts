import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { Secret, TOTP } from 'otpauth'

export const digest = (value: string) => createHash('sha256').update(value).digest('hex')

function derive(password: string, salt: string) {
  return new Promise<Buffer>((resolve, reject) =>
    scrypt(password, salt, 32, { N: 131072, r: 8, p: 1, maxmem: 160 * 1024 * 1024 }, (error, key) =>
      error ? reject(error) : resolve(key),
    ),
  )
}

export function passwordText(raw: unknown) {
  if (typeof raw !== 'string' || raw.length > 256) return ''
  const text = raw.normalize('NFC')
  return [...text].length <= 128 ? text : ''
}

export async function passwordHash(password: string) {
  const salt = randomBytes(16).toString('hex')
  const key = await derive(password, salt)
  return 'scrypt-17-8-1:' + salt + ':' + key.toString('hex')
}

export async function matchesPassword(password: string, saved: string | null) {
  // The public bootstrap credential can only start a restricted password-change session.
  if (saved === null) return password === '123456'
  const [format, salt, hash] = saved.split(':')
  if (format !== 'scrypt-17-8-1' || !salt || !hash) return false
  return timingSafeEqual(await derive(password, salt), Buffer.from(hash, 'hex'))
}

function authenticator(secret: Secret) {
  return new TOTP({ issuer: 'Relay', label: 'Workspace', algorithm: 'SHA1', digits: 6, period: 30, secret })
}

export function enrollment() {
  const app = authenticator(new Secret({ size: 20 }))
  return { secret: app.secret.base32, uri: app.toString() }
}

export function totpStep(secret: string, code: string, last: number) {
  if (!/^\d{6}$/.test(code)) return null
  const timestamp = Date.now()
  const app = authenticator(Secret.fromBase32(secret))
  const delta = app.validate({ token: code, timestamp, window: 1 })
  if (delta === null) return null
  const step = Math.floor(timestamp / 30000) + delta
  return step > last ? step : null
}

export function recoveryHash(code: string) {
  return digest('relay-recovery:' + code.toUpperCase().replace(/[-\s]/g, ''))
}

export function newRecoveryCodes() {
  return Array.from({ length: 10 }, () =>
    randomBytes(8).toString('hex').toUpperCase().match(/.{4}/g)!.join('-'),
  )
}
