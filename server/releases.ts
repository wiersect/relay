import { createHash } from 'node:crypto'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { unzipSync } from 'fflate'

export type Release = {
  version: string
  url: string
  newer: boolean
  canInstall: boolean
  digest?: string
}

const invalidRepository = 'Enter a GitHub repository as owner/repo.'
const checkFailed = 'Could not check GitHub releases.'
const stageFailed = 'Could not verify or stage this release.'
const maxArchive = 32 * 1024 * 1024
const maxExpanded = 96 * 1024 * 1024
const digestPattern = /^sha256:[a-f0-9]{64}$/
const stable = /^v?((?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*))$/

export function normalizeRepository(raw: string): string {
  if (typeof raw !== 'string' || raw.length > 200) throw Error(invalidRepository)
  const repo = raw
    .trim()
    .toLowerCase()
    .replace(/^https:\/\/github\.com\//, '')
    .replace(/\/$/, '')
    .replace(/\.git$/, '')
  const [owner, name, extra] = repo.split('/')
  if (
    extra !== undefined ||
    !name ||
    owner.length > 39 ||
    !/^[a-z0-9](?:[a-z0-9]|-(?=[a-z0-9]))*$/.test(owner) ||
    !/^[a-z0-9_.-]{1,100}$/.test(name) ||
    /^\.+$|\.git$/.test(name)
  )
    throw Error(invalidRepository)
  return repo
}

function versionOf(tag: unknown) {
  const match = typeof tag === 'string' && tag.length <= 96 && stable.exec(tag)
  if (!match) throw Error(checkFailed)
  return match[1]
}

function isNewer(version: string, current: string) {
  const a = version.split('.').map(BigInt)
  const b = versionOf(current).split('.').map(BigInt)
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i]
  return false
}

// Count bytes as received, including after HTTP decompression. Never send a
// GitHub response body, exception or signed redirect URL back to the browser.
async function bytes(response: Response, limit: number): Promise<Buffer> {
  if (response.status !== 200 || !response.body || Number(response.headers.get('content-length')) > limit) {
    await response.body?.cancel()
    throw Error()
  }
  const reader = response.body.getReader()
  let total = 0
  const chunks: Uint8Array[] = []
  try {
    for (;;) {
      const item = await reader.read()
      if (item.done) return Buffer.concat(chunks, total)
      total += item.value.length
      if (total > limit) throw Error()
      chunks.push(item.value)
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
}

export async function checkRelease(repository: string, currentVersion: string): Promise<Release> {
  const repo = normalizeRepository(repository)
  try {
    const response = await fetch('https://api.github.com/repos/' + repo + '/releases/latest', {
      redirect: 'error',
      credentials: 'omit',
      signal: AbortSignal.timeout(10000),
      headers: {
        'user-agent': 'Relay-Update-Checker',
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2026-03-10',
      },
    })
    const data = JSON.parse((await bytes(response, 2 * 1024 * 1024)).toString('utf8'))
    if (data.draft !== false || data.prerelease !== false) throw Error()
    const version = versionOf(data.tag_name)
    const newer = isNewer(version, currentVersion)
    const url = 'https://github.com/' + repo + '/releases/tag/' + data.tag_name
    const assets = Array.isArray(data.assets)
      ? data.assets.filter(
          (item: unknown) =>
            typeof item === 'object' && item && 'name' in item && item.name === 'relay.zip',
        )
      : []
    const asset = assets[0]
    if (
      newer &&
      assets.length === 1 &&
      asset.state === 'uploaded' &&
      Number.isSafeInteger(asset.size) &&
      asset.size > 0 &&
      asset.size <= maxArchive &&
      typeof asset.digest === 'string' &&
      digestPattern.test(asset.digest)
    )
      return { version, url, newer, canInstall: true, digest: asset.digest }
    return { version, url, newer, canInstall: false }
  } catch {
    throw Error(checkFailed)
  }
}

async function download(repo: string, release: Release) {
  // Build the URL from the pinned repository and exact tag. Never follow
  // browser_download_url from metadata or a URL supplied by the caller.
  const tag = release.url.split('/').at(-1)!
  if (
    !release.newer ||
    !release.canInstall ||
    !release.digest ||
    !digestPattern.test(release.digest) ||
    versionOf(tag) !== release.version ||
    release.url !== 'https://github.com/' + repo + '/releases/tag/' + tag
  )
    throw Error()
  const path = '/' + repo + '/releases/download/' + tag + '/relay.zip'
  let url = new URL('https://github.com' + path)
  const signal = AbortSignal.timeout(60000)
  for (let attempt = 0; attempt < 4; attempt++) {
    const response = await fetch(url, {
      credentials: 'omit',
      redirect: 'manual',
      headers: { 'user-agent': 'Relay-Update-Checker', accept: 'application/octet-stream' },
      signal,
    })
    if (![301, 302, 303, 307, 308].includes(response.status)) {
      const content = await bytes(response, maxArchive)
      if ('sha256:' + createHash('sha256').update(content).digest('hex') !== release.digest) throw Error()
      return content
    }
    await response.body?.cancel()
    const location = response.headers.get('location')
    if (!location) throw Error()
    url = new URL(location, url)
    // GitHub can canonicalize owner casing and then redirect to a signed CDN URL.
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.port ||
      url.hash ||
      (url.hostname === 'github.com'
        ? url.pathname.toLowerCase() !== path.toLowerCase() || url.search
        : ![
            'release-assets.githubusercontent.com',
            'objects.githubusercontent.com',
            'github-releases.githubusercontent.com',
          ].includes(url.hostname))
    )
      throw Error()
  }
  throw Error()
}

const denied =
  /^(?:node_modules|dist|key|relay\.config\.json|npm-shrinkwrap\.json|(?:con|prn|aux|nul|com\d|lpt\d)(?:\..*)?|.*\.(?:sqlite3?|db)(?:-.*)?|.*\.(?:key|pem|log))$/i

function unpack(content: Buffer, version: string) {
  const seen = new Set<string>()
  const tree = new Map<string, string>()
  const sizes = new Map<string, number>()
  let expanded = 0,
    compressed = 0
  // The filter runs before fflate allocates each member. Reject aliases on
  // case-insensitive filesystems and collisions between files and directories.
  const entries = unzipSync(content, {
    filter({ name, size, originalSize, compression, attrs }) {
      const directory = name.endsWith('/')
      const path = directory ? name.slice(0, -1) : name
      const mode = attrs >>> 28
      expanded += originalSize
      compressed += size
      if (
        seen.size >= 2048 ||
        seen.has(path) ||
        path.length > 240 ||
        expanded > maxExpanded ||
        compressed > content.length ||
        originalSize > size * 200 ||
        ![0, 8].includes(compression) ||
        (!compression && originalSize !== size) ||
        (mode && mode !== (directory ? 4 : 8)) ||
        (directory && originalSize)
      )
        throw Error()
      seen.add(path)
      const parts = path.split('/')
      if (parts.length > 32) throw Error()
      let prefix = ''
      for (const [index, part] of parts.entries()) {
        if (
          !/^[a-zA-Z0-9_@.+-]+$/.test(part) ||
          part.endsWith('.') ||
          denied.test(part) ||
          (part.startsWith('.') && part !== '.gitignore' && part !== '.github')
        )
          throw Error()
        prefix += '/' + part
        const key = prefix.toLowerCase()
        const kind = prefix + (directory || index < parts.length - 1 ? '/' : '')
        if (tree.has(key) && tree.get(key) !== kind) throw Error()
        tree.set(key, kind)
      }
      if (!directory) sizes.set(name, originalSize)
      return !directory
    },
  })
  const wrapper = Object.hasOwn(entries, 'package.json') ? '' : 'relay/'
  const files = new Map<string, Uint8Array>()
  for (const [path, data] of Object.entries(entries)) {
    if (!path.startsWith(wrapper) || data.length !== sizes.get(path)) throw Error()
    files.set(path.slice(wrapper.length), data)
  }
  for (const path of ['server/main.ts', 'web/index.html', 'tsconfig.json', 'vite.config.ts']) {
    if (!files.get(path)?.length) throw Error()
  }
  const decoder = new TextDecoder('utf-8', { fatal: true })
  const manifest = JSON.parse(decoder.decode(files.get('package.json')))
  const lock = JSON.parse(decoder.decode(files.get('package-lock.json')))
  if (
    manifest.name !== 'relay-agent-studio' ||
    manifest.version !== version ||
    lock.name !== manifest.name ||
    lock.version !== version ||
    lock.packages?.['']?.name !== manifest.name ||
    lock.packages[''].version !== version
  )
    throw Error()
  return files
}

// The caller supplies an administrator-pinned repository, freshly checked
// metadata and an unused path in a private directory. This only stages source.
export async function stageRelease(repository: string, release: Release, directory: string): Promise<void> {
  const repo = normalizeRepository(repository)
  let created = false
  try {
    const files = unpack(await download(repo, release), release.version)
    mkdirSync(directory, { mode: 0o700 })
    created = true
    for (const [name, data] of files) {
      const path = join(directory, name)
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
      writeFileSync(path, data, { flag: 'wx', mode: 0o600 })
    }
  } catch {
    if (created) {
      try {
        rmSync(directory, { recursive: true, force: true })
      } catch {
        /* The directory is never activated. */
      }
    }
    throw Error(stageFailed)
  }
}
