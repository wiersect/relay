import { once } from 'node:events'
import { createServer } from 'node:http'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Engine } from '../engine/engine.ts'
import { providers } from '../providers/registry.ts'
import { app } from './http.ts'
import { readConfig } from './config.ts'
import { appVersion } from '../engine/database.ts'

process.umask(0o077)
const path = resolve(process.env.RELAY_CONFIG ?? 'relay.config.json')
const config = readConfig(path)
const adapters = providers(config.commands)
const trial = process.argv.includes('--preflight')
const server = createServer()

// Reserve the actual listener before creating or migrating a live workspace.
// A second launch or a port conflict must leave the previous installation intact.
if (!trial) {
  server.listen(Number(process.env.PORT ?? 4317), '127.0.0.1')
  await once(server, 'listening')
}

let engine: Engine | undefined
try {
  const workspace = new Engine(process.env.RELAY_DATA ?? '.relay', adapters, config, path)
  engine = workspace
  app(workspace, fileURLToPath(new URL('../dist', import.meta.url)), server)
  const close = () => {
    server.close()
    server.closeAllConnections()
    workspace.close()
  }
  if (trial) {
    // Preflight opens a private copy without dispatching any pending work.
    close()
  } else {
    const address = server.address()
    if (!address || typeof address === 'string') throw Error('Missing TCP address')
    workspace.port = address.port
    workspace.tick()
    console.log('Relay ' + appVersion + ' is ready at http://127.0.0.1:' + workspace.port)
    for (const sig of ['SIGTERM', 'SIGINT']) process.once(sig, close)
  }
} catch (error) {
  server.close()
  engine?.close()
  throw error
}
