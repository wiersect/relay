import { constants } from 'node:fs'
import { access, open, realpath, stat } from 'node:fs/promises'
import { get as httpGet, type IncomingMessage } from 'node:http'
import { get as httpsGet } from 'node:https'
import { basename, delimiter, dirname, isAbsolute, join } from 'node:path'
import { routerDefault, type RouterDetection, type RouterModel } from '../engine/nine-router.ts'
import { withModelReference } from './nine-router-limits.ts'

const invalidUrl = 'Use a local HTTP or HTTPS 9Router URL.'
const invalidKey = '9Router requires a valid API key.'
const unreachable = '9Router is unreachable. Check the URL and try again.'
const invalidCatalog = '9Router returned an invalid model list.'
const rateLimit = '9Router request limit reached. Try again later.'

export function normalizeRouterUrl(value: string): string {
  if (typeof value !== 'string') throw Error(invalidUrl)
  const raw = value.trim() || routerDefault
  // Check the literal authority before URL parsing canonicalizes shorthand
  // IPv4 or consumes delimiters, user information and control characters.
  if (
    raw.length > 1024 ||
    /[\s\p{Cc}\p{Cf}\\?#]/u.test(raw) ||
    !/^https?:\/\/[^/]+/i.test(raw) ||
    raw.split('/')[2].includes('@') ||
    (/^http:/i.test(raw) && !/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i.test(raw))
  )
    throw Error(invalidUrl)
  const url = URL.parse(raw)
  if (!url || url.username || url.password || url.port === '0') throw Error(invalidUrl)
  const path = url.pathname
    .replace(/\/+$/, '')
    .replace(/\/v1\/(models|chat\/completions|messages|responses)$/, '/v1')
  url.pathname = path.endsWith('/v1') ? path : path + '/v1'
  if (url.href.length > 1024) throw Error(invalidUrl)
  return url.href
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

// A direct, single GET. Neither redirects nor ambient cookies, proxy settings
// or compressed responses should be involved in local service discovery.
async function getJson(url: string, signal: AbortSignal, limit: number, key?: string) {
  const get = url.startsWith('https:') ? httpsGet : httpGet
  const response = await new Promise<IncomingMessage>((resolve, reject) => {
    const request = get(
      url,
      {
        agent: false,
        signal,
        headers: { accept: 'application/json', ...(key && { authorization: 'Bearer ' + key }) },
      },
      resolve,
    )
    request.on('error', reject)
  })
  try {
    if (response.statusCode === 401 || response.statusCode === 403) throw Error(invalidKey)
    if (response.statusCode === 429) throw Error(rateLimit)
    if (response.statusCode && response.statusCode >= 500) throw Error(unreachable)
    if (response.statusCode !== 200 || Number(response.headers['content-length']) > limit)
      throw Error(invalidCatalog)
    const parts: Buffer[] = []
    let size = 0
    for await (const chunk of response) {
      size += chunk.length
      if (size > limit) throw Error(invalidCatalog)
      parts.push(chunk)
    }
    const data: unknown = JSON.parse(Buffer.concat(parts, size).toString())
    if (!record(data)) throw Error(invalidCatalog)
    return data
  } finally {
    response.destroy()
  }
}

// A healthy HTTP service alone does not identify the application. The public
// web manifest is static in 9Router and avoids triggering model or npm lookups.
async function service(port: number, signal: AbortSignal): Promise<RouterDetection['service']> {
  if (!Number.isInteger(port) || port < 1 || port > 65535) return 'unknown'
  const origin = 'http://127.0.0.1:' + port
  try {
    const health = await getJson(origin + '/api/health', signal, 4096)
    if (health.ok !== true) return 'unknown'
    const manifest = await getJson(origin + '/manifest.webmanifest', signal, 16384)
    return manifest.short_name === '9Router' &&
      typeof manifest.name === 'string' &&
      /^9Router\b/.test(manifest.name)
      ? 'online'
      : 'unknown'
  } catch (error) {
    if (signal.aborted || (error as NodeJS.ErrnoException).code === 'ECONNREFUSED') return 'offline'
    return 'unknown'
  }
}

type Installation = Pick<RouterDetection, 'installed' | 'version'>

async function npmPackage(directory: string): Promise<Installation | undefined> {
  try {
    if (!(await stat(join(directory, 'cli.js'))).isFile()) return
    const file = await open(
      join(directory, 'package.json'),
      constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW,
    )
    try {
      const info = await file.stat()
      if (!info.isFile() || info.size > 64 * 1024) return
      const { buffer, bytesRead } = await file.read(Buffer.alloc(info.size))
      const meta: unknown = JSON.parse(buffer.toString('utf8', 0, bytesRead))
      if (!record(meta) || meta.name !== '9router') return
      const version = meta.version
      return typeof version === 'string' &&
        /^\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/.test(version) &&
        version.length <= 64
        ? { installed: true, version }
        : { installed: true }
    } finally {
      await file.close()
    }
  } catch {
    // Missing, unreadable or unrelated packages are not evidence of a CLI.
  }
}

async function installation(cwd: string, path: string, signal: AbortSignal): Promise<Installation> {
  const local = await npmPackage(join(cwd, 'node_modules', '9router'))
  if (local) return local
  // Resolve npm links and the package beside an npm shim. Never execute
  // 9router (including --version) or open its data directory or account files.
  const dirs = new Set([join(cwd, 'node_modules', '.bin'), ...path.split(delimiter, 64)])
  for (const bin of dirs) {
    if (signal.aborted) break
    if (!isAbsolute(bin) || /^[\\/]{2}/.test(bin)) continue
    try {
      const cli = join(bin, process.platform === 'win32' ? '9router.cmd' : '9router')
      await access(cli, constants.X_OK)
      if (!(await stat(cli)).isFile()) continue
      const target = await realpath(cli)
      const directory =
        basename(target) === 'cli.js'
          ? dirname(target)
          : basename(bin) === '.bin'
            ? join(bin, '..', '9router')
            : process.platform === 'win32'
              ? join(bin, 'node_modules', '9router')
              : join(bin, '..', 'lib', 'node_modules', '9router')
      const result = await npmPackage(directory)
      if (result) return result
    } catch {
      // The CLI is optional. Ignore unavailable PATH directories.
    }
  }
  return { installed: false }
}

export async function detectNineRouter(
  signal?: AbortSignal,
  { cwd = process.cwd(), path = process.env.PATH ?? '', port = 20128 } = {},
): Promise<RouterDetection> {
  const timeout = AbortSignal.timeout(2500)
  const deadline = signal ? AbortSignal.any([signal, timeout]) : timeout
  if (deadline.aborted) return { installed: false, service: 'offline' }
  const expired = new Promise<Installation>((resolve) =>
    deadline.addEventListener('abort', () => resolve({ installed: false }), { once: true }),
  )
  const [cli, status] = await Promise.all([
    Promise.race([installation(cwd, path, deadline), expired]),
    service(port, deadline),
  ])
  return { ...cli, service: status }
}

const levels = new Set([
  'none',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
  'ultra',
  'thinking',
  'persistent',
])

function tokens(key: string | undefined, ...candidates: unknown[]) {
  for (const value of candidates) {
    const n = typeof value === 'string' && /^[1-9]\d{0,15}$/.test(value) ? Number(value) : value
    if (typeof n === 'number' && Number.isSafeInteger(n) && n > 0 && !(key && String(n).includes(key)))
      return n
  }
}

function routeLimits(row: Record<string, unknown>, caps: Record<string, unknown>, key?: string) {
  // 9Router's top-level combo limits are the minima across seats. The
  // nested capabilities can instead describe the largest available output.
  const limit = record(row.limit) ? row.limit : {}
  const provider = record(row.top_provider) ? row.top_provider : {}
  const context = tokens(
    key,
    row.context_length,
    row.context_window,
    row.contextLength,
    row.contextWindow,
    caps.contextWindow,
    caps.contextLength,
    caps.context_length,
    caps.context_window,
    limit.context,
    provider.context_length,
  )
  const output = tokens(
    key,
    row.max_completion_tokens,
    row.max_output_tokens,
    row.maxOutputTokens,
    row.maxOutput,
    caps.maxOutput,
    caps.maxOutputTokens,
    caps.max_completion_tokens,
    caps.max_output_tokens,
    limit.output,
    provider.max_completion_tokens,
  )
  return { ...(context && { context }), ...(output && { output }) }
}

// Treat the gateway as untrusted. Only forward model metadata that the
// selector uses, never upstream diagnostics, arbitrary fields or echoed keys.
function models(data: unknown, key?: string): RouterModel[] {
  if (!Array.isArray(data) || data.length > 10000) throw Error(invalidCatalog)
  const found = new Map<string, RouterModel>()
  const label = (value: unknown) =>
    typeof value === 'string' &&
    value.length <= 150 &&
    !/[\p{Cc}\p{Cf}]/u.test(value) &&
    !(key && value.includes(key))
      ? value.trim()
      : ''
  for (const row of data) {
    if (!record(row) || (row.kind && row.kind !== 'llm' && row.kind !== 'imageToText')) continue
    const id = label(row.id)
    if (!id || found.has(id)) continue
    const owner = label(row.owned_by) || (id.includes('/') ? id.split('/')[0] : '9Router')
    const caps = record(row.capabilities) ? row.capabilities : {}
    const model: RouterModel = { id, owner, combo: owner === 'combo', ...routeLimits(row, caps, key) }
    for (const field of ['tools', 'vision', 'reasoning'] as const) {
      if (typeof caps[field] === 'boolean') model[field] = caps[field]
    }
    if (Array.isArray(row.thinking_levels)) {
      const allowed = row.thinking_levels.filter(
        (l): l is string => typeof l === 'string' && levels.has(l) && !(key && l.includes(key)),
      )
      if (allowed.length) model.levels = [...new Set(allowed)]
    }
    found.set(id, withModelReference(model))
  }
  return [...found.values()]
}

export async function fetchRouterModels(
  baseUrl: string,
  key: string | undefined,
  signal?: AbortSignal,
): Promise<RouterModel[]> {
  const url = normalizeRouterUrl(baseUrl) + '/models'
  if (key && (!/^[!-~]+$/.test(key) || key.length > 4096 || url.includes(key))) throw Error(invalidKey)
  const timeout = AbortSignal.timeout(15000)
  try {
    const result = await getJson(
      url,
      signal ? AbortSignal.any([signal, timeout]) : timeout,
      4 * 1024 * 1024,
      key,
    )
    return models(result.data, key)
  } catch (error) {
    if (error instanceof SyntaxError) throw Error(invalidCatalog)
    if (error instanceof Error && [invalidKey, rateLimit, invalidCatalog].includes(error.message)) throw error
    throw Error(unreachable)
  }
}
