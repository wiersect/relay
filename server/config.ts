import { existsSync, readFileSync } from 'node:fs'
import type { Config } from '../engine/storage.ts'
import { configVersion } from '../engine/database.ts'
import { normalizeRepository } from './releases.ts'

// Version zero was the original, unversioned JSON file. Preserve unknown fields
// for future readers and never rewrite an operator's configuration on startup.
export function readConfig(path: string): Config {
  if (!existsSync(path)) return { configVersion }
  let data: Config
  try {
    data = JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    throw Error('Cannot read the Relay configuration. Check the JSON syntax and file permissions.')
  }
  if (
    !data ||
    Array.isArray(data) ||
    typeof data !== 'object' ||
    (data.configVersion !== undefined && data.configVersion !== 0 && data.configVersion !== configVersion)
  )
    throw Error('Unsupported configuration version')
  for (const list of [data.commands, data.mcpServers]) {
    if (list !== undefined && (!list || typeof list !== 'object' || Array.isArray(list)))
      throw Error('Invalid Relay configuration')
  }
  if (data.agents !== undefined && !Array.isArray(data.agents)) throw Error('Invalid agent configuration')
  if (data.updateRepository !== undefined && data.updateRepository !== '')
    data.updateRepository = normalizeRepository(data.updateRepository)
  return { ...data, configVersion }
}
