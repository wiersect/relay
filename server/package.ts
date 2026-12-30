// Build a distributable source archive from an allowlist. Do not walk the
// checkout root, which can contain private databases and administrator config.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { zipSync } from 'fflate'
import { createHash } from 'node:crypto'
import { appVersion } from '../engine/database.ts'
const files: Record<string, Uint8Array> = {}
const include = (name: string) => {
  files['relay/' + name] = readFileSync(name)
}
function scan(path: string) {
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    const name = path + '/' + entry.name
    if (entry.isSymbolicLink() || entry.name.startsWith('.') || entry.name === 'node_modules')
      throw Error('Unexpected entry in source directory: ' + name)
    if (entry.isDirectory()) scan(name)
    else if (entry.isFile() && /\.(ts|tsx|css|mjs|html|svg|md|png|json)$/.test(name)) include(name)
    else throw Error('Review the release file list for ' + name)
  }
}
for (const dir of [
  'engine',
  'i18n',
  'providers',
  'protocols',
  'server',
  'web',
  'tests',
  'docs',
  'examples',
  'packaging',
])
  scan(dir)
for (const path of [
  'LICENSE',
  'README.md',
  'CLI.md',
  'UPGRADING.md',
  '.gitignore',
  'package.json',
  'package-lock.json',
  'tsconfig.json',
  'vite.config.ts',
  'relay.config.example.json',
])
  include(path)
const lock = JSON.parse(readFileSync('package-lock.json', 'utf8'))
if (lock.version !== appVersion || lock.packages[''].version !== appVersion)
  throw Error('Update package.json and package-lock.json together.')
const archive = zipSync(files)
writeFileSync('relay.zip', archive, { mode: 0o600 })
console.log(
  'Built relay.zip for v' +
    appVersion +
    ' (sha256:' +
    createHash('sha256').update(archive).digest('hex') +
    ')',
)
