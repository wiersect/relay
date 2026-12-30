#!/usr/bin/env node
import { parseArgs } from 'node:util'
import { appVersion } from './engine/version.js'

const help = `Relay ${appVersion} · local multi-agent workspace

Usage
  relay [start] [--port <number>] [--data <directory>] [--config <file>]
  relay recover <snapshot directory> <new directory>
  relay --help | --version

Relay listens on 127.0.0.1 and uses port 4317 by default.
Use a trusted working directory. Relay stores data in .relay/ and reads
relay.config.json from that directory. PORT, RELAY_DATA and RELAY_CONFIG
can override these defaults.`

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' },
      port: { type: 'string', short: 'p' },
      data: { type: 'string' },
      config: { type: 'string' },
    },
  })
  if (values.help) return console.log(help)
  if (values.version) return console.log(appVersion)
  if (positionals[0] === 'recover') {
    if (positionals.length !== 3 || Object.keys(values).length)
      throw Error('Usage: relay recover <snapshot directory> <new directory>')
    process.argv = [...process.argv.slice(0, 2), ...positionals.slice(1)]
    await import('./server/recover.js')
    return
  }
  if (positionals.length > 1 || (positionals.length && positionals[0] !== 'start'))
    throw Error('Unknown command. Run relay --help for usage.')
  if (values.port !== undefined) {
    if (!/^\d{1,5}$/.test(values.port) || Number(values.port) > 65535)
      throw Error('Choose a port between 0 and 65535.')
    process.env.PORT = values.port
  }
  if (values.data !== undefined) process.env.RELAY_DATA = values.data
  if (values.config !== undefined) process.env.RELAY_CONFIG = values.config
  // npm owns this installation. Never stage source updates inside node_modules.
  delete process.env.RELAY_LAUNCHED
  await import('./server/main.js')
}

main().catch((error) => {
  console.error(error.code === 'EADDRINUSE'
    ? 'This port is in use. Choose another port with relay --port 4318.'
    : error.message)
  process.exitCode = 1
})
