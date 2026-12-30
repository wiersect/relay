import { apiDefaults } from '../engine/endpoints.ts'
import { TransientError } from '../engine/transient.ts'
import { minBudget, maxBudget } from '../engine/reasoning.ts'
import type { Adapter, Agent, Call, ResponseTurn, Turn } from '../engine/types.ts'
import { maxFileBytes, nativeMedia, type ModelMedia } from '../engine/media.ts'
import { toolDefinitions } from '../protocols/mcp.ts'
import { routerRequestModel } from './router-routes.ts'
import { longRequest } from './long-request.ts'

type Kind = 'openai' | 'anthropic' | 'local' | 'responses'
type Json = Record<string, unknown>
const rejected = 'Model rejected the attachment. Try sending text only.'
const invalidReasoning = 'Reasoning settings rejected. Check the model and provider.'
const outputLimit = 'Model reached the output limit before finishing.'
const reasoningOnly = 'Model returned reasoning without a visible answer.'

function endpoint(kind: Kind, agent: Agent, key?: string, transcription = false): URL {
  if (agent.provider === '9router' && !agent.baseUrl)
    throw Error('Connect 9Router in Settings before using it.')
  let url: URL
  try {
    url = new URL(agent.baseUrl || apiDefaults[kind])
  } catch {
    throw new Error('Invalid provider URL')
  }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error('Use an HTTP(S) base URL without credentials, query parameters or fragments')
  }
  if (key && url.protocol === 'http:' && !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) {
    throw new Error('Use HTTPS for remote API keys')
  }
  if (!key && ['api.openai.com', 'api.anthropic.com'].includes(url.hostname)) {
    throw new Error('Add an API key for this provider')
  }
  if (!transcription && !agent.model.trim()) throw new Error('Choose a model before connecting')
  const suffix =
    kind === 'anthropic' ? '/messages' : kind === 'responses' ? '/responses' : '/chat/completions'
  let path = url.pathname.replace(/\/+$/, '')
  if (path.endsWith(suffix)) path = path.slice(0, -suffix.length)
  else if (!path.endsWith('/v1') && !path.endsWith('/v1beta/openai')) path += '/v1'
  url.pathname = path + (transcription ? '/audio/transcriptions' : suffix)
  return url
}

function mediaBlock(kind: Kind, { name, mime, data }: ModelMedia): Json {
  if (!nativeMedia(kind, mime)) throw new Error(rejected)
  const image = mime.startsWith('image/')
  if (kind === 'anthropic') {
    const source = { type: 'base64', media_type: mime, data }
    return image ? { type: 'image', source } : { type: 'document', title: name, source }
  }
  if (kind === 'responses') {
    const url = 'data:' + mime + ';base64,' + data
    return image
      ? { type: 'input_image', image_url: url, detail: 'auto' }
      : { type: 'input_file', filename: name, file_data: url }
  }
  if (image) return { type: 'image_url', image_url: { url: 'data:' + mime + ';base64,' + data } }
  if (mime === 'application/pdf') {
    return { type: 'file', file: { filename: name, file_data: 'data:application/pdf;base64,' + data } }
  }
  if (mime === 'audio/wav') {
    return { type: 'input_audio', input_audio: { data, format: 'wav' } }
  }
  throw new Error(rejected)
}

// Allow for model-specific image tiles, PDF pages, and 16 kHz mono PCM.
// These estimates are replaced when the provider reports actual usage.
function mediaReserve({ mime, data }: ModelMedia) {
  const bytes = Buffer.byteLength(data, 'base64')
  if (mime === 'audio/wav') return 128 * Math.ceil(bytes / 32000)
  if (mime === 'application/pdf') return 16384 + Math.ceil(bytes / 24)
  return 8192 + Math.ceil(bytes / 1024)
}

// Emit only the dialect selected by the agent. A missing choice means the
// provider decides, including on connection tests and contract reviews.
function reasoningOptions(kind: Kind, config: Agent['reasoning']): Json {
  if (!config) return {}
  const { method, value, budget } = config
  if (kind === 'anthropic') {
    switch (method) {
      case 'adaptive':
        return {
          thinking: { type: 'adaptive' },
          ...(value !== 'default' && { output_config: { effort: value } }),
        }
      case 'manual':
        if (
          typeof budget !== 'number' ||
          !Number.isInteger(budget) ||
          budget < minBudget ||
          budget > maxBudget
        )
          throw new Error(invalidReasoning)
        return { thinking: { type: 'enabled', budget_tokens: budget } }
      case 'disabled':
        return { thinking: { type: 'disabled' } }
      case 'claude-effort':
        return { output_config: { effort: value } }
    }
  } else if (kind === 'responses') {
    if (method === 'effort') return { reasoning: { effort: value } }
  } else {
    switch (method) {
      case 'effort':
      case 'gemini':
      case 'ollama':
        return { reasoning_effort: value }
      case 'openrouter':
        return { reasoning: { effort: value } }
      case 'deepseek':
        return {
          thinking: { type: value === 'disabled' ? 'disabled' : 'enabled' },
          ...(value !== 'enabled' && value !== 'disabled' && { reasoning_effort: value }),
        }
      case 'qwen':
        return { chat_template_kwargs: { enable_thinking: value === 'enabled' } }
    }
  }
  throw new Error(invalidReasoning)
}

function outputCap(kind: Kind, turn: Turn, hasTools: boolean, remaining: number) {
  const { reasoning, outputRate } = turn.agent
  const regular = turn.probe ? 128 : hasTools ? 8192 : 512
  // Thinking tokens consume the same output allowance as the visible reply.
  // 9Router may select a thinking model even for a combo with no effort
  // override. Leave room for an answer without changing provider settings.
  const enabled = reasoning
    ? !['none', 'disabled'].includes(reasoning.value)
    : kind === 'responses' || (turn.probe && turn.agent.provider === '9router')
  const manual = reasoning?.method === 'manual' ? reasoning.budget! : 0
  const extra = manual || (enabled ? (turn.probe ? 2048 : hasTools ? 16384 : 4096) : 0)
  const limit = Math.min(regular + extra, turn.maxOutput ?? Infinity)
  const cap = outputRate ? Math.min(limit, Math.floor(remaining / outputRate)) : limit
  if (manual && (remaining <= 0 || cap <= manual))
    throw new Error('The thinking budget exceeds the remaining cost limit.')
  if (remaining <= 0 || cap < (kind === 'responses' ? 16 : 1))
    throw new Error('Insufficient task budget for the next model call')
  return cap
}

function requestBody(kind: Kind, url: URL, turn: Turn, prompted: boolean) {
  const anthropic = kind === 'anthropic'
  const responses = kind === 'responses'
  const { agent, prompt, mcp, media = [] } = turn
  const tools =
    mcp.token && !turn.probe
      ? toolDefinitions(mcp.coordinator).filter(({ name }) => !turn.suppliedTools?.includes(name))
      : []
  let system = turn.system
  if (prompted) {
    system +=
      '\nReturn only JSON {"calls":[{"name":"tool","arguments":{}}]} following these tool schemas:\n' +
      JSON.stringify(tools)
  }
  const content = media.length
    ? [{ type: responses ? 'input_text' : 'text', text: prompt }, ...media.map((m) => mediaBlock(kind, m))]
    : prompt
  const user = { role: 'user', content }
  // The turn decoder expects one JSON response. Gateways such as 9Router can
  // stream by default when the caller leaves the format unspecified.
  const model = agent.provider === '9router' ? routerRequestModel(agent.model, turn.routerOwner) : agent.model
  const body: Json = { model, stream: false, ...reasoningOptions(kind, agent.reasoning) }
  if (responses) {
    // Every turn is self-contained. Don't persist remote conversation state
    // or replay private reasoning items between tool invocations.
    body.store = false
    body.instructions = system
    body.input = media.length ? [user] : prompt
  } else if (anthropic) {
    body.system = system
    body.messages = [user]
  } else {
    body.messages = [{ role: 'system', content: system }, user]
  }
  if (tools.length && !prompted) {
    body.tools = tools.map(({ name, description, inputSchema }) => {
      if (anthropic) return { name, description, input_schema: inputSchema }
      const fn = { name, description, parameters: inputSchema }
      return responses ? { type: 'function', ...fn, strict: false } : { type: 'function', function: fn }
    })
  }

  // Reserve one token per UTF-8 byte of text plus framing. Media is billed
  // separately from its base64 transport encoding.
  const serialized = JSON.stringify(body)
  const key = turn.key
  if (
    key &&
    (serialized.includes(JSON.stringify(key).slice(1, -1)) ||
      media.some(({ data }) => Buffer.from(data, 'base64').includes(key)))
  ) {
    throw new Error('Remove credentials from the model input')
  }
  const bytes = Buffer.byteLength(serialized) - media.reduce((n, m) => n + m.data.length, 0)
  const reserve = media.reduce((n, m) => n + mediaReserve(m), 0)
  const remaining = turn.budget * 1_000_000 - (bytes + reserve + 128) * agent.inputRate
  const modern = kind === 'openai' && url.hostname === 'api.openai.com'
  const field = responses ? 'max_output_tokens' : modern ? 'max_completion_tokens' : 'max_tokens'
  body[field] = outputCap(kind, turn, tools.length > 0, remaining)
  return { body: JSON.stringify(body), estimatedInput: Math.ceil(bytes / 3) + reserve }
}

function object(value: unknown): Json {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error()
  return value as Json
}

function call(name: unknown, args: unknown): Call {
  if (typeof name !== 'string' || !name) throw new Error()
  return { name, arguments: object(typeof args === 'string' ? JSON.parse(args) : args) }
}

function count(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined
}

// Some local Chat servers inline a leading thought block instead of using
// a separate reasoning field. Ignore incomplete blocks as well.
function visibleChatText(value: string) {
  let text = value
  for (;;) {
    const match = text.match(/^\s*<(think|thinking|analysis|reasoning)>/i)
    if (!match) return text
    const close = '</' + match[1] + '>'
    const end = text.indexOf(close, match[0].length)
    if (end < 0) return ''
    text = text.slice(end + close.length).trimStart()
  }
}

function chatContent(message: Json) {
  const { content } = message
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  // Join visible text parts before filtering inline thought tags or checking
  // for reflected keys. Either may span adjacent parts.
  return content
    .map((item) => {
      const part = object(item)
      return part.type === 'text' && typeof part.text === 'string' ? part.text : ''
    })
    .join('')
}

function cachedTokens(details: unknown) {
  if (!details || typeof details !== 'object') return
  return count((details as Json).cached_tokens)
}

function decode(kind: Kind, data: unknown, turn: Turn, estimatedInput: number): ResponseTurn {
  const root = object(data)
  const usage = object(root.usage ?? {})
  let input: number | undefined, output: number | undefined, cached: number | undefined
  const calls: Call[] = []
  const texts: string[] = []
  if (kind === 'responses') {
    if (root.error || (root.status !== undefined && root.status !== 'completed')) throw new Error()
    if (Array.isArray(root.output)) {
      for (const item of root.output) {
        const block = object(item)
        if (block.type === 'function_call') {
          if (block.status !== undefined && block.status !== 'completed') throw new Error()
          calls.push(call(block.name, block.arguments))
        } else if (block.type === 'message') {
          if (!Array.isArray(block.content) || (block.status !== undefined && block.status !== 'completed'))
            throw new Error()
          for (const part of block.content) {
            const chunk = object(part)
            if (chunk.type === 'output_text' && typeof chunk.text === 'string') texts.push(chunk.text)
            if (chunk.type === 'refusal' && typeof chunk.refusal === 'string') texts.push(chunk.refusal)
          }
        }
      }
    }
    if (!texts.length && typeof root.output_text === 'string') texts.push(root.output_text)
    input = count(usage.input_tokens)
    cached = cachedTokens(usage.input_tokens_details)
    output = count(usage.output_tokens)
  } else if (kind === 'anthropic') {
    if (!Array.isArray(root.content)) throw new Error()
    if (root.stop_reason === 'max_tokens') throw new Error(outputLimit)
    for (const item of root.content) {
      const block = object(item)
      if (block.type === 'text' && typeof block.text === 'string') texts.push(block.text)
      if (block.type === 'tool_use') calls.push(call(block.name, block.input))
    }
    // Anthropic reports the uncached, cache-read, and cache-write portions separately.
    input = count(usage.input_tokens)
    cached = count(usage.cache_read_input_tokens)
    if (input !== undefined) input += (cached ?? 0) + (count(usage.cache_creation_input_tokens) ?? 0)
    output = count(usage.output_tokens)
  } else {
    if (root.error || !Array.isArray(root.choices)) throw new Error()
    const choice = object(root.choices[0])
    if (choice.error || choice.finish_reason === 'error' || choice.finish_reason === 'content_filter')
      throw new Error()
    if (choice.finish_reason === 'length') throw new Error(outputLimit)
    const message = object(choice.message)
    const content = chatContent(message)
    const text = visibleChatText(content)
    if (text) texts.push(text)
    if (Array.isArray(message.tool_calls)) {
      for (const item of message.tool_calls) {
        const fn = object(object(item).function)
        calls.push(call(fn.name, fn.arguments))
      }
    }
    if (
      !text.trim() &&
      !calls.length &&
      [content, message.reasoning_content, message.reasoning].some(
        (part) => typeof part === 'string' && part.trim(),
      )
    )
      throw new Error(reasoningOnly)
    input = count(usage.prompt_tokens)
    cached = cachedTokens(usage.prompt_tokens_details) ?? count(usage.prompt_cache_hit_tokens)
    output = count(usage.completion_tokens)
  }

  const text = texts.join('\n')
  if (!text.trim() && !calls.length) throw new Error()
  if (calls.length && (!turn.mcp.token || turn.probe)) throw new Error()
  const result: ResponseTurn = {}
  if (text) result.text = text
  if (calls.length) result.calls = calls
  const visible = JSON.stringify(result)
  // Guard against a proxy reflecting credentials in a reply or nested JSON tool arguments.
  if (turn.key) {
    const secret = JSON.stringify(turn.key).slice(1, -1)
    if (visible.includes(secret)) throw new Error()
    if (!calls.length && text.includes('\\')) {
      let envelope: unknown
      try {
        envelope = JSON.parse(text.trim().replace(/^```(?:json)?\s*|\s*```$/g, ''))
      } catch {
        /* Plain text does not have a second layer of JSON encoding. */
      }
      if (envelope && JSON.stringify(envelope).includes(secret)) throw new Error()
    }
  }
  const estimated = input === undefined || output === undefined
  input ??= estimatedInput
  output ??= Math.ceil(Buffer.byteLength(visible) / 3)
  const cost = (input * turn.agent.inputRate + output * turn.agent.outputRate) / 1_000_000
  result.usage = { input, output, cost, estimated }
  if (cached !== undefined && cached <= input) result.usage.cached = cached
  // A connection check only needs confirmation and usage, never the provider's text.
  if (turn.probe) result.text = 'OK'
  return result
}

async function readText(response: Response, maxBytes: number) {
  const reader = response.body?.getReader()
  if (!reader) return ''
  const chunks: Uint8Array[] = []
  let length = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    length += value.length
    if (length > maxBytes) {
      await reader.cancel()
      throw new Error()
    }
    chunks.push(value)
  }
  return Buffer.concat(chunks).toString('utf8')
}

async function readJson(response: Response, maxBytes = 4 * 1024 * 1024): Promise<unknown> {
  return JSON.parse(await readText(response, maxBytes))
}

// The long request transport throws socket errors directly. Node fetch wraps
// them in a TypeError, including when a socket closes after headers arrive.
function requestFailure(error: unknown, signal: AbortSignal, fallback: string) {
  if (signal.aborted) return new Error('Provider request canceled')
  if (error instanceof Error && error.message === outputLimit) return new Error(outputLimit)
  if (error instanceof Error && error.message === reasoningOnly) return new Error(reasoningOnly)
  const cause = error instanceof Error ? (error.cause ?? error) : error
  const code = cause && typeof cause === 'object' && 'code' in cause ? cause.code : undefined
  if (code === 'ECONNREFUSED') return new Error('Provider refused the connection')
  if (code === 'ECONNRESET' || code === 'EPIPE' || code === 'UND_ERR_SOCKET')
    return new Error('Provider connection closed unexpectedly')
  return new Error(fallback)
}

function retryDelay(header: string | null) {
  if (!header) return
  if (/^\d+$/.test(header)) return Number(header) * 1000
  // Date.parse also accepts numbers and partial dates. Only accept HTTP dates.
  if (!/^[a-z]{3}, \d{2} [a-z]{3} \d{4} \d{2}:\d{2}:\d{2} GMT$/i.test(header)) return
  const date = Date.parse(header)
  if (Number.isFinite(date)) return Math.max(0, date - Date.now())
}

// A 429 can also mean there are no credits left. Inspect only a small body
// locally, never returning provider text, headers or parse errors to the caller.
async function temporaryFailure(response: Response, signal: AbortSignal): Promise<Error> {
  const message = 'Provider returned HTTP ' + response.status
  let description: string
  try {
    description = (await readText(response, 16 * 1024)).toLowerCase().replace(/[_-]+/g, ' ')
  } catch {
    return new Error(signal.aborted ? 'Provider request canceled' : message)
  }
  if (signal.aborted) return new Error('Provider request canceled')
  if (/quota|billing|payment|credit|balance|funds|spending limit|budget exceeded/.test(description))
    return new Error('Check the provider’s quota or billing before retrying.')
  if (
    /unauth|authentication|permission denied|invalid (?:api )?(?:key|token)|forbidden|account (?:disabled|suspended)|invalid request|model not found/.test(
      description,
    )
  )
    return new Error('Connection failed. Check the provider, credentials, model and endpoint.')
  const delay = retryDelay(response.headers.get('retry-after'))
  // Never shorten a long server-directed cooldown to fit an automatic retry.
  if (delay !== undefined && delay > 300_000)
    return new Error('Provider requested a longer wait. Retry later.')
  return new TransientError(message, delay)
}

// Recording is local. Only an explicit transcription request sends audio here.
export async function transcribe(
  agent: Agent,
  key: string | undefined,
  model: string,
  wav: Buffer,
  signal: AbortSignal,
): Promise<string> {
  const failure = 'Transcription failed. Check the model and endpoint.'
  const kind = agent.provider === '9router' ? 'openai' : agent.provider
  if (kind !== 'openai' && kind !== 'responses' && kind !== 'local') throw new Error(failure)
  const url = endpoint(kind, agent, key, true)
  if (typeof model !== 'string' || !model.trim() || model.length > 150 || /[\r\n\0]/.test(model))
    throw new Error(failure)
  if (key && (model.includes(key) || wav.includes(key)))
    throw new Error('Remove credentials from the model input')
  if (
    wav.length <= 44 ||
    wav.length > maxFileBytes ||
    wav.toString('latin1', 0, 4) !== 'RIFF' ||
    wav.toString('latin1', 8, 12) !== 'WAVE'
  )
    throw new Error(failure)
  const form = new FormData()
  form.set('model', model.trim())
  form.set('file', new Blob([new Uint8Array(wav)], { type: 'audio/wav' }), 'voice.wav')
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: key ? { authorization: 'Bearer ' + key } : {},
      body: form,
      signal,
      redirect: 'manual',
      credentials: 'omit',
    })
    if (!response.ok) {
      await response.body?.cancel()
      throw new Error()
    }
    const { text } = object(await readJson(response, 256 * 1024))
    if (typeof text !== 'string' || !text.trim() || text.length > 24000 || (key && text.includes(key)))
      throw new Error()
    return text.trim()
  } catch {
    throw new Error(signal.aborted ? 'Provider request canceled' : failure)
  }
}

export function httpAdapter(kind: Kind): Adapter {
  return {
    acceptsKey: true,
    async run(turn) {
      const url = endpoint(kind, turn.agent, turn.key)
      const headers: Record<string, string> = {
        'content-type': 'application/json',
        accept: 'application/json',
      }
      if (kind === 'anthropic') headers['anthropic-version'] = '2023-06-01'
      if (turn.key) {
        if (kind === 'anthropic') headers['x-api-key'] = turn.key
        else headers.authorization = 'Bearer ' + turn.key
      }
      let prompted = false
      for (;;) {
        const request = requestBody(kind, url, turn, prompted)
        let response: Response
        try {
          response = turn.longRequest
            ? await longRequest(url, headers, request.body, turn.signal)
            : await fetch(url, {
                method: 'POST',
                headers,
                body: request.body,
                signal: turn.signal,
                redirect: 'manual',
                credentials: 'omit',
              })
        } catch (error) {
          throw requestFailure(error, turn.signal, 'Provider connection failed')
        }
        if (!response.ok) {
          if ([408, 429, 502, 503, 504].includes(response.status))
            throw await temporaryFailure(response, turn.signal)
          await response.body?.cancel().catch(() => {})
          if (
            kind === 'local' &&
            !prompted &&
            turn.mcp.token &&
            !turn.probe &&
            [400, 422, 501].includes(response.status)
          ) {
            prompted = true
            continue
          }
          // Never include provider-supplied text, headers, URLs or exceptions in logs.
          if (turn.media?.length && [400, 415, 422].includes(response.status)) throw new Error(rejected)
          if (turn.agent.reasoning && [400, 422].includes(response.status)) throw new Error(invalidReasoning)
          throw new Error('Provider returned HTTP ' + response.status)
        }
        try {
          return decode(kind, await readJson(response), turn, request.estimatedInput)
        } catch (error) {
          throw requestFailure(error, turn.signal, 'Invalid or incomplete model response')
        }
      }
    },
  }
}
