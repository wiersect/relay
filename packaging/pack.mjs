// Emit the runtime into an empty directory. Keep the source checkout private
// on npm and never copy the workspace, development settings or dependencies.
import { copyFileSync, cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const read = (path) => readFileSync(join(root, path), 'utf8')
const source = JSON.parse(read('package.json'))
const lock = JSON.parse(read('package-lock.json'))
if (source.version !== lock.version || source.version !== lock.packages[''].version)
  throw Error('Expected matching application versions in both manifests.')
const runtime = ['@fontsource-variable/noto-sans-thai', 'acorn', 'diff', 'fflate', 'otpauth', 'typescript']
const bundled = [
  '@fontsource-variable/inter', '@fontsource-variable/manrope', '@fontsource-variable/noto-sans-thai',
  'lucide-react', 'marked', 'react', 'react-dom', 'scheduler', 'qrcode.react', 'tailwindcss',
]
const url = 'https://github.com/wiersect/relay'
const manifest = {
  name: '@wiersect/relay',
  version: source.version,
  description: 'Build apps locally with a team of AI agents, your own models and a live web dashboard.',
  license: source.license,
  author: 'wiersect',
  homepage: url + '#readme',
  repository: { type: 'git', url: 'git+' + url + '.git' },
  bugs: { url: url + '/issues' },
  keywords: ['multi-agent', 'ai', 'mcp', 'developer-tools', 'local-first'],
  type: 'module',
  engines: source.engines,
  bin: { relay: 'relay.mjs' },
  dependencies: Object.fromEntries(runtime.map((name) => [name, lock.packages['node_modules/' + name].version])),
  publishConfig: { access: 'public' },
}
const out = mkdtempSync(join(tmpdir(), 'relay-npm-'))
try {
  execFileSync(process.execPath, [
    join(root, 'node_modules/typescript/bin/tsc'), '-p', 'packaging/tsconfig.json', '--outDir', out,
  ], { cwd: root, stdio: 'inherit' })
  cpSync(join(root, 'dist'), join(out, 'dist'), { recursive: true })
  for (const path of ['LICENSE', 'relay.config.example.json', 'packaging/README.md', 'packaging/relay.mjs'])
    copyFileSync(join(root, path), join(out, path.split('/').at(-1)))
  writeFileSync(join(out, 'package.json'), JSON.stringify(manifest, null, 2) + '\n')
  const notices = bundled.map((name) => name + '\n\n' + read('node_modules/' + name + '/LICENSE'))
  notices.push('QR Code generator library (TypeScript)\nCopyright (c) Project Nayuki.\nSPDX-License-Identifier: MIT')
  writeFileSync(join(out, 'THIRD_PARTY_NOTICES.txt'), notices.join('\n\n'))
  execFileSync(process.execPath, [
    process.env.npm_execpath, 'pack', '--ignore-scripts', '--pack-destination', root,
  ], { cwd: out, stdio: 'inherit' })
} finally {
  rmSync(out, { recursive: true, force: true })
}
