import { compatibleUrls } from '../engine/endpoints.ts'
import type { Adapter } from '../engine/types.ts'
import { mock } from './mock.ts'
import { httpAdapter } from './http.ts'
import { cliAdapter, type CliConfig } from './cli.ts'

function compatible(id: keyof typeof compatibleUrls): Adapter {
  const adapter = httpAdapter(id === 'ollama' ? 'local' : 'openai')
  return {
    acceptsKey: true,
    async run(turn) {
      const baseUrl = turn.agent.baseUrl || compatibleUrls[id]
      if (
        !turn.key &&
        id !== 'ollama' &&
        new URL(baseUrl).hostname === new URL(compatibleUrls[id]).hostname
      )
        throw Error('Add an API key for this provider')
      return adapter.run({ ...turn, agent: { ...turn.agent, baseUrl } })
    },
  }
}
export function providers(commands: Record<string, CliConfig> = {}) {
  const all: Record<string, Adapter> = {
    mock,
    openai: httpAdapter('openai'),
    '9router': httpAdapter('openai'),
    responses: httpAdapter('responses'),
    anthropic: httpAdapter('anthropic'),
    deepseek: compatible('deepseek'),
    gemini: compatible('gemini'),
    openrouter: compatible('openrouter'),
    ollama: compatible('ollama'),
    local: httpAdapter('local'),
    codex: cliAdapter('codex'),
    claude: cliAdapter('claude'),
  }
  for (const [id, cli] of Object.entries(commands)) {
    if (
      !/^[a-zA-Z][\w-]{0,60}$/.test(id) ||
      id in all ||
      !['print', 'acp'].includes(cli.mode) ||
      !cli.command ||
      !Array.isArray(cli.args) ||
      cli.args.some((v) => typeof v !== 'string')
    )
      throw Error('Invalid CLI configuration')
    all[id] = cliAdapter(cli)
  }
  return all
}
