import { appVersion } from '../engine/version.ts'
import { toolDefinitions } from '../protocols/mcp.ts'
import { validateReasoning } from '../engine/reasoning.ts'
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Adapter, Call, ResponseTurn, Turn, Usage } from '../engine/types.ts'

export type CliConfig = { command: string; args: string[]; mode: 'acp' | 'print' }
type Kind = 'codex' | 'claude' | CliConfig
type Json = Record<string, unknown>
type Send = (packet: Json) => void
type McpServer = { name: string; command: string; args: string[]; env: { name: string; value: string }[] }
const bridge = fileURLToPath(new URL('../protocols/mcp' + extname(import.meta.filename), import.meta.url))
const maxBytes = 4 * 1024 * 1024

function record(value: unknown): value is Json {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function amount(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined
}

// Only parse the engine envelope. In particular, model text cannot override billing.
function decode(raw: string, usage: Partial<Usage> = {}): ResponseTurn {
  const text = raw.trim()
  try {
    const result: unknown = JSON.parse(text)
    if (record(result) && (Array.isArray(result.calls) || typeof result.text === 'string')) {
      const calls: Call[] = []
      if (Array.isArray(result.calls))
        for (const call of result.calls) {
          if (!record(call) || typeof call.name !== 'string' || !record(call.arguments))
            return { text, usage }
          calls.push({ name: call.name, arguments: call.arguments })
        }
      return { text: typeof result.text === 'string' ? result.text : undefined, calls, usage }
    }
  } catch {
    /* Free-form assistant messages are valid responses. */
  }
  return { text, usage }
}

function vendorOutput(output: string, kind: 'codex' | 'claude'): ResponseTurn {
  const usage: Partial<Usage> = {}
  let text = '',
    completed = false
  const records = kind === 'claude' ? [output] : output.trim().split('\n')
  for (const line of records) {
    const event = JSON.parse(line)
    if (event.is_error || event.type === 'turn.failed') throw Error()
    if (event.type === 'item.completed' && event.item?.type === 'agent_message') text = event.item.text
    if (event.type === 'result' && kind === 'claude') {
      text = event.result
      usage.cost = amount(event.total_cost_usd)
      completed = true
    }
    if (event.type === 'turn.completed' && kind === 'codex') completed = true
    if (event.usage) {
      const counts = event.usage
      const input = amount(counts.input_tokens)
      const cached = amount(kind === 'codex' ? counts.cached_input_tokens : counts.cache_read_input_tokens)
      if (input !== undefined) {
        // Codex already includes cached reads in its input total. Claude separates them.
        usage.input =
          kind === 'codex'
            ? input
            : input + (amount(counts.cache_creation_input_tokens) ?? 0) + (cached ?? 0)
        if (cached !== undefined && cached <= usage.input) usage.cached = cached
      }
      usage.output = amount(counts.output_tokens)
    }
  }
  if (!completed) throw Error()
  return decode(text ?? '', usage)
}

function configure(
  kind: Kind,
  model: string,
  budget: number,
  enabled: boolean,
  effort?: string,
): CliConfig {
  if (typeof kind === 'object') return kind
  const choice = model ? ['--model', model] : []
  if (kind === 'codex') {
    const settings = [
      'approval_policy="never"',
      ...(effort ? ['model_reasoning_effort=' + JSON.stringify(effort)] : []),
      ...[
        'shell_tool',
        'shell_snapshot',
        'view_image',
        'apps',
        'hooks',
        'mcp_connection_sharing',
        'plugins',
        'computer_use',
        'browser_use',
        'image_generation',
        'goals',
        'memories',
      ].map((key) => 'features.' + key + '=false'),
    ]
    if (enabled)
      settings.push(
        'mcp_servers.relay.command=' + JSON.stringify(process.execPath),
        'mcp_servers.relay.args=' + JSON.stringify([bridge]),
        'mcp_servers.relay.env_vars=["RELAY_MCP_TOKEN","RELAY_PORT","RELAY_COORDINATOR"]',
        'mcp_servers.relay.required=true',
        'mcp_servers.relay.default_tools_approval_mode="approve"',
        'mcp_servers.relay.tool_timeout_sec=900',
      )
    return {
      command: 'codex',
      mode: 'print',
      args: [
        'exec',
        '--ignore-user-config',
        '--ignore-rules',
        '--no-subagents',
        '--sandbox',
        'read-only',
        '--skip-git-repo-check',
        '--ephemeral',
        '--json',
        '--web-search',
        'disabled',
        ...settings.flatMap((setting) => ['-c', setting]),
        ...choice,
        '-',
      ],
    }
  }

  // Claude Code inherits the bridge variables. Never interpolate a capability into argv.
  const mcpServers = enabled ? { relay: { command: process.execPath, args: [bridge] } } : {}
  return {
    command: 'claude',
    mode: 'print',
    args: [
      '-p',
      '--restricted',
      '--no-session-persistence',
      '--disable-slash-commands',
      '--tools',
      '',
      '--permission-mode',
      'dontAsk',
      '--strict-mcp-config',
      '--mcp-config',
      JSON.stringify({ mcpServers }),
      ...(enabled ? ['--allowedTools', 'mcp__relay'] : []),
      ...(budget > 0 && Number.isFinite(budget) ? ['--max-budget-usd', String(budget)] : []),
      '--output-format',
      'json',
      ...(effort ? ['--effort', effort] : []),
      ...choice,
    ],
  }
}

const effortError = Error('The ACP agent did not confirm the requested reasoning effort.')

function options(value: unknown): Json[] {
  return Array.isArray(value) ? value.filter(record) : []
}

// ACP select options may be flat or grouped. Never send free-form config values to an agent.
function offers(option: Json, value: string) {
  return options(option.options).some(
    (entry) => entry.value === value || options(entry.options).some((item) => item.value === value),
  )
}

function effortOption(list: Json[]) {
  const choices = list.filter((option) => !option.type || option.type === 'select')
  return (
    choices.find((option) => option.category === 'thought_level') ??
    choices.find(
      (option) =>
        typeof option.id === 'string' &&
        /^(?:thoughtLevel|thinkingLevel|reasoning|reasoningLevel|(?:model)?reasoningEffort|effort)$/i.test(
          option.id.replace(/[-_]/g, ''),
        ),
    )
  )
}

// One ACP v1 session per turn. There is at most one outstanding outbound request.
// Never implement terminal or filesystem methods on behalf of an external agent.
function acpSession(
  send: Send,
  cwd: string,
  prompt: string,
  model: string,
  mcpServers: McpServer[],
  effort?: string,
) {
  let id = 0,
    method = '',
    sessionId = '',
    text = ''
  let modelId: string | undefined, effortId: string | undefined
  let legacyOptions: Json[] = []
  const usage: Partial<Usage> = {}
  function request(name: string, params: Json): undefined {
    method = name
    send({ id: ++id, method, params })
  }
  function startPrompt() {
    request('session/prompt', { sessionId, prompt: [{ type: 'text', text: prompt }] })
  }
  // Changing models can replace both the available reasoning levels and the config option ID.
  function selectEffort(list: Json[]) {
    if (!effort) return startPrompt()
    const option = effortOption(list)
    if (!option || typeof option.id !== 'string' || !option.id) throw effortError
    if (option.currentValue === effort) return startPrompt()
    if (!offers(option, effort)) throw effortError
    effortId = option.id
    request('session/set_config_option', { sessionId, configId: effortId, value: effort })
  }
  request('initialize', {
    protocolVersion: 1,
    clientCapabilities: {},
    clientInfo: { name: 'relay', version: appVersion },
  })

  return function receive(message: Json): ResponseTurn | undefined {
    if (message.jsonrpc !== '2.0') throw Error()
    if (typeof message.method === 'string') {
      if (message.id !== undefined) {
        if (message.method === 'session/request_permission') {
          send({ id: message.id, result: { outcome: { outcome: 'cancelled' } } })
        } else {
          send({ id: message.id, error: { code: -32601, message: 'Client method disabled' } })
        }
      } else if (
        message.method === 'session/update' &&
        record(message.params) &&
        message.params.sessionId === sessionId
      ) {
        const update = message.params.update
        if (!record(update)) return
        if (method === 'session/set_model' && update.sessionUpdate === 'config_option_update')
          legacyOptions = options(update.configOptions)
        if (method !== 'session/prompt') return
        if (
          update.sessionUpdate === 'agent_message_chunk' &&
          record(update.content) &&
          update.content.type === 'text' &&
          typeof update.content.text === 'string'
        )
          text += update.content.text
        if (
          update.sessionUpdate === 'usage_update' &&
          record(update.cost) &&
          update.cost.currency === 'USD'
        )
          usage.cost = amount(update.cost.amount)
      }
      return
    }
    const result = message.result
    if (message.id !== id) throw Error()
    if (message.error || !record(result)) {
      if (method === 'session/set_config_option' && effortId) throw effortError
      throw Error()
    }
    if (method === 'initialize') {
      if (result.protocolVersion !== 1) throw Error()
      request('session/new', { cwd, mcpServers })
    } else if (method === 'session/new') {
      if (typeof result.sessionId !== 'string' || !result.sessionId) throw Error()
      sessionId = result.sessionId
      const list = options(result.configOptions)
      if (model) {
        const option = list.find((o) => o.category === 'model' || o.id === 'model')
        if (option) {
          if (typeof option.id !== 'string' || !option.id) throw Error()
          modelId = option.id
          if (option.currentValue !== model) {
            if (!offers(option, model)) throw Error()
            return request('session/set_config_option', { sessionId, configId: modelId, value: model })
          }
        } else {
          // Compatibility with ACP clients that predate session config options.
          const models = result.models
          if (!record(models)) throw Error()
          if (models.currentModelId !== model) {
            if (
              !Array.isArray(models.availableModels) ||
              !models.availableModels.some((m) => m.modelId === model)
            )
              throw Error()
            return request('session/set_model', { sessionId, modelId: model })
          }
        }
      }
      selectEffort(list)
    } else if (method === 'session/set_model') {
      selectEffort(result.configOptions === undefined ? legacyOptions : options(result.configOptions))
    } else if (method === 'session/set_config_option') {
      const list = options(result.configOptions)
      if (effortId && !list.some((o) => o.id === effortId && o.currentValue === effort)) throw effortError
      if (modelId && !list.some((o) => o.id === modelId && o.currentValue === model)) throw Error()
      if (effortId) startPrompt()
      else selectEffort(list)
    } else if (method === 'session/prompt') {
      if (result.stopReason !== 'end_turn') throw Error()
      if (record(result.usage)) {
        const counts = result.usage
        usage.input = amount(counts.inputTokens)
        usage.output = amount(counts.outputTokens)
        if (usage.input !== undefined) {
          const cached = amount(counts.cachedReadTokens)
          const extra = (cached ?? 0) + (amount(counts.cachedWriteTokens) ?? 0)
          // Some ACP bridges separate cache traffic. Only add it when the
          // reported total explicitly accounts for those additional tokens.
          if (usage.output !== undefined && counts.totalTokens === usage.input + usage.output + extra)
            usage.input += extra
          if (cached !== undefined && cached <= usage.input) usage.cached = cached
        }
      }
      return decode(text, usage)
    } else throw Error()
  }
}

function runProcess(kind: Kind, turn: Turn, cwd: string): Promise<ResponseTurn> {
  const enabled = !!turn.mcp.token && !turn.probe
  const model = turn.agent.model === 'default' ? '' : turn.agent.model
  if (model.startsWith('-') || /[\0\r\n]/.test(model)) throw Error('Invalid CLI model')
  const effort = validateReasoning(typeof kind === 'string' ? kind : 'custom', turn.agent.reasoning)?.value
  const config = configure(kind, model, turn.budget, enabled, effort)
  const env: NodeJS.ProcessEnv = { RELAY_MODEL: model }
  if (effort && typeof kind === 'object' && config.mode === 'print') env.RELAY_REASONING_EFFORT = effort
  for (const key of [
    'HOME',
    'PATH',
    'LANG',
    'USERPROFILE',
    'SystemRoot',
    'LOCALAPPDATA',
    'APPDATA',
    'CODEX_HOME',
    'CLAUDE_CONFIG_DIR',
  ]) {
    if (process.env[key]) env[key] = process.env[key]
  }
  const access = {
    RELAY_MCP_TOKEN: turn.mcp.token,
    RELAY_PORT: String(turn.mcp.port),
    RELAY_COORDINATOR: turn.mcp.coordinator ? '1' : '0',
  }
  const servers: McpServer[] = []
  if (enabled) {
    if (config.mode === 'print') Object.assign(env, access, { RELAY_MCP_PATH: bridge })
    else
      servers.push({
        name: 'relay',
        command: process.execPath,
        args: [bridge],
        env: Object.entries(access).map(([name, value]) => ({ name, value })),
      })
  }
  const prompt = [
    turn.system,
    enabled ? 'Use the relay MCP tools when available. Do not repeat actions already taken via MCP.' : '',
    enabled && typeof kind === 'object' && config.mode === 'print'
      ? 'Available functions: ' + JSON.stringify(toolDefinitions(turn.mcp.coordinator))
      : '',
    turn.prompt,
  ]
    .filter(Boolean)
    .join('\n\n')
  return new Promise((resolve, reject) => {
    const child = spawn(config.command, config.args, {
      cwd,
      env,
      shell: false,
      detached: process.platform !== 'win32',
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'ignore'],
    })
    let settled = false,
      buffer = '',
      bytes = 0
    const timer = setTimeout(() => finish('CLI timed out'), turn.probe ? 45_000 : 15 * 60_000)
    const cancel = () => finish('CLI cancelled')
    const failed = () => finish('CLI failed. Check installation, sign-in, model and tool configuration.')
    function finish(result: ResponseTurn | string) {
      if (settled) return
      settled = true
      clearTimeout(timer)
      turn.signal.removeEventListener('abort', cancel)
      if (child.pid) {
        try {
          if (process.platform === 'win32') child.kill('SIGKILL')
          else process.kill(-child.pid, 'SIGKILL')
        } catch {
          /* Process group already exited. */
        }
      }
      child.stdin.destroy()
      child.stdout.destroy()
      if (typeof result === 'string') reject(Error(result))
      else if (turn.probe && !result.text?.trim()) reject(Error('No response to CLI connection test'))
      else resolve(result)
    }
    const send: Send = (packet) => {
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...packet }) + '\n')
    }
    let receive: ReturnType<typeof acpSession> | undefined
    child.once('error', failed)
    child.stdin.on('error', failed)
    child.stdout.on('error', failed)
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      if (settled) return
      bytes += Buffer.byteLength(chunk)
      if (bytes > maxBytes) return finish('CLI exceeded its output limit')
      buffer += chunk
      if (!receive) return
      const packets = buffer.split('\n')
      buffer = packets.pop()!
      try {
        for (const packet of packets) {
          if (!packet.trim()) continue
          const result = receive(JSON.parse(packet))
          if (result) return finish(result)
        }
      } catch (error) {
        if (error === effortError) finish(effortError.message)
        else failed()
      }
    })
    child.once('close', (code) => {
      if (settled) return
      if (code !== 0 || receive) return failed()
      try {
        finish(typeof kind === 'string' ? vendorOutput(buffer, kind) : decode(buffer))
      } catch {
        failed()
      }
    })
    turn.signal.addEventListener('abort', cancel, { once: true })
    if (turn.signal.aborted) return cancel()
    if (config.mode === 'acp') receive = acpSession(send, cwd, prompt, model, servers, effort)
    else child.stdin.end(prompt + '\n')
  })
}

export function cliAdapter(kind: Kind): Adapter {
  if (
    typeof kind !== 'string' &&
    (!kind ||
      !kind.command ||
      typeof kind.command !== 'string' ||
      !Array.isArray(kind.args) ||
      !kind.args.every((item) => typeof item === 'string') ||
      !['acp', 'print'].includes(kind.mode))
  )
    throw Error('Invalid CLI configuration')
  return {
    async run(turn) {
      turn.signal.throwIfAborted()
      const directory = mkdtempSync(join(tmpdir(), 'relay-turn-'))
      try {
        const result = await runProcess(kind, turn, directory)
        if (turn.mcp.token && JSON.stringify(result).includes(turn.mcp.token)) {
          throw Error('CLI returned a private session capability')
        }
        return result
      } finally {
        rmSync(directory, { recursive: true, force: true, maxRetries: 2 })
      }
    },
  }
}
