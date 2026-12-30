import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { strToU8, zipSync } from 'fflate'

/** A project is always a flat collection of UTF-8 text. No host file is an input. */
export type Files = Record<string, string>

const reserved =
  /^(?:\.git|\.ssh|\.relay|\.npmrc|\.netrc|__proto__|prototype|constructor|(?:con|prn|aux|nul|com\d|lpt\d)(?:\..*)?)$/i

export function validateFiles(files: Files): void {
  if (
    !files ||
    typeof files !== 'object' ||
    Array.isArray(files) ||
    ![null, Object.prototype].includes(Object.getPrototypeOf(files))
  ) {
    throw new Error('Expected a map of file paths to text')
  }
  const names = Object.keys(files)
  if (names.length > 512) throw new Error('Project exceeds 512 files')
  const tree = new Map<string, string>()
  let size = 0
  for (const name of names) {
    const parts = name.split('/')
    if (
      parts.length > 32 ||
      Buffer.byteLength(name) > 240 ||
      /[\x00-\x1f\x7f\\:*?"<>|\u202a-\u202e\u2066-\u2069]/.test(name) ||
      name !== name.normalize() ||
      Buffer.from(name).toString() !== name ||
      parts.some(
        (p) =>
          !p ||
          /[. ]$/.test(p) ||
          reserved.test(p) ||
          (/^\.env(?:\.|$)/i.test(p) && !/^\.env\.example$/i.test(p)),
      )
    ) {
      throw new Error('Invalid or reserved project path')
    }
    // Reject duplicate paths even on case-insensitive hosts, and conflicts like a + a/b.
    let path = ''
    for (let i = 0; i < parts.length; i++) {
      path += '/' + parts[i]
      const key = path.toLowerCase()
      const value = path + (i < parts.length - 1 ? '/' : '')
      if (tree.has(key) && tree.get(key) !== value) throw new Error('Conflicting project paths')
      tree.set(key, value)
    }
    const data = files[name]
    if (typeof data !== 'string' || data.includes('\0') || Buffer.from(data).toString() !== data) {
      throw new Error('Project files must contain UTF-8 text')
    }
    const length = Buffer.byteLength(data)
    if (length > 512 * 1024) throw new Error('File exceeds 512 KiB')
    size += length
    if (size > 8 * 1024 * 1024) throw new Error('Project exceeds 8 MiB')
  }
}

export function zip(files: Files): Uint8Array {
  validateFiles(files)
  return zipSync(Object.fromEntries(Object.entries(files).map(([name, text]) => [name, strToU8(text)])))
}

export function writeTree(root: string, files: Files) {
  for (const [name, value] of Object.entries(files)) {
    const path = join(root, name)
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
    writeFileSync(path, value, { flag: 'wx', mode: 0o600 })
  }
}

/** Replace one engine-owned work folder. Always stage in a fresh directory to avoid old links. */
export function materialize(directory: string, files: Files): void {
  validateFiles(files)
  const target = resolve(directory)
  const parent = dirname(target)
  if (parent === target || target === process.cwd()) throw new Error('Invalid workspace directory')
  mkdirSync(parent, { recursive: true, mode: 0o700 })
  const stage = mkdtempSync(join(parent, '.relay-'))
  try {
    writeTree(stage, files)
    rmSync(target, { recursive: true, force: true })
    renameSync(stage, target)
  } finally {
    rmSync(stage, { recursive: true, force: true })
  }
}
