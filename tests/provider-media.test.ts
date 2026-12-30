import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer, type IncomingHttpHeaders, type ServerResponse } from 'node:http'
import { test, type TestContext } from 'node:test'
import type { Turn } from '../engine/types.ts'
import { httpAdapter, transcribe } from '../providers/http.ts'

const key = 'relay-fake-provider-key'
const answer = JSON.stringify({ choices: [{ message: { content: 'OK' } }] })
const image = { name: 'photo.png', mime: 'image/png', data: Buffer.from('photo').toString('base64') }
const document = {
  name: 'lembar.pdf',
  mime: 'application/pdf',
  data: Buffer.from('%PDF-1.4').toString('base64'),
}

function recording() {
  const wav = Buffer.alloc(32044)
  wav.write('RIFF')
  wav.writeUInt32LE(wav.length - 8, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(16000, 24)
  wav.writeUInt32LE(32000, 28)
  wav.writeUInt16LE(2, 32)
  wav.writeUInt16LE(16, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(32000, 40)
  return wav
}
const voice = { name: 'voice.wav', mime: 'audio/wav', data: recording().toString('base64') }

type Received = { path: string; headers: IncomingHttpHeaders; bytes: Buffer }
async function stub(t: TestContext, respond: (res: ServerResponse, path: string) => void) {
  const requests: Received[] = []
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk)
    requests.push({ path: req.url!, headers: req.headers, bytes: Buffer.concat(chunks) })
    respond(res, req.url!)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.close()
    server.closeAllConnections()
  })
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  const turn: Turn = {
    agent: {
      id: 'A',
      name: 'Atlas',
      role: 'Coordinator',
      provider: 'openai',
      model: 'chat',
      baseUrl: 'http://127.0.0.1:' + address.port,
      inputRate: 2,
      outputRate: 5,
      hasKey: true,
    },
    prompt: 'Read these files',
    system: 'Coordinate',
    key,
    mcp: { coordinator: true, token: 'relay-session', port: 0 },
    signal: AbortSignal.timeout(5000),
    budget: 2,
  }
  return { turn, requests }
}

test('Chat Completions sends the original prompt, tools, images, PDFs and WAV as native parts', async (t) => {
  const { turn, requests } = await stub(t, (res) => res.end(answer))
  turn.media = [image, document, voice]
  const result = await httpAdapter('openai').run(turn)
  assert.equal(result.text, 'OK')
  assert.equal(result.usage?.estimated, true)
  const body = JSON.parse(requests[0].bytes.toString())
  assert.ok(body.tools.length)
  assert.deepEqual(body.messages[1].content, [
    { type: 'text', text: turn.prompt },
    { type: 'image_url', image_url: { url: 'data:image/png;base64,' + image.data } },
    {
      type: 'file',
      file: { filename: document.name, file_data: 'data:application/pdf;base64,' + document.data },
    },
    { type: 'input_audio', input_audio: { data: voice.data, format: 'wav' } },
  ])
  assert.equal(requests[0].bytes.includes(key), false)
  assert.equal(requests[0].bytes.includes(turn.mcp.token), false)
})

test('Anthropic sends images and PDFs as typed base64 blocks and respects reported usage', async (t) => {
  const { turn, requests } = await stub(t, (res) =>
    res.end(
      JSON.stringify({
        content: [{ type: 'text', text: 'OK' }],
        usage: { input_tokens: 70, output_tokens: 4 },
      }),
    ),
  )
  turn.media = [image, document]
  const adapter = httpAdapter('anthropic')
  const result = await adapter.run(turn)
  assert.equal(result.usage?.input, 70)
  assert.equal(result.usage?.estimated, false)
  const body = JSON.parse(requests[0].bytes.toString())
  assert.deepEqual(body.messages[0].content, [
    { type: 'text', text: turn.prompt },
    { type: 'image', source: { type: 'base64', media_type: image.mime, data: image.data } },
    {
      type: 'document',
      title: document.name,
      source: { type: 'base64', media_type: document.mime, data: document.data },
    },
  ])
  await assert.rejects(adapter.run({ ...turn, media: [voice] }), /Model rejected the attachment/)
  assert.equal(requests.length, 1)
})

test('local tool fallback preserves media and a rejected format produces a safe actionable error', async (t) => {
  const { turn, requests } = await stub(t, (res) => res.writeHead(422).end(key))
  turn.media = [voice, image]
  await assert.rejects(httpAdapter('local').run(turn), {
    message: 'Model rejected the attachment. Try sending text only.',
  })
  assert.equal(requests.length, 2)
  const [native, prompted] = requests.map((r) => JSON.parse(r.bytes.toString()))
  assert.ok(native.tools)
  assert.equal(prompted.tools, undefined)
  assert.deepEqual(native.messages[1], prompted.messages[1])
  assert.equal(prompted.messages[1].content.length, 3)
})

test('media reservation blocks over-budget calls, excludes base64 framing and rejects attached credentials', async (t) => {
  const { turn, requests } = await stub(t, (res) => res.end(answer))
  turn.media = [{ ...image, data: Buffer.alloc(200000).toString('base64') }]
  turn.budget = 0.001
  turn.mcp.token = ''
  const adapter = httpAdapter('openai')
  await assert.rejects(adapter.run(turn), /budget/)
  turn.budget = 0.1
  const result = await adapter.run(turn)
  assert.ok(result.usage?.input && result.usage.input < 20000)
  turn.media = [{ ...document, data: Buffer.from('%PDF-1.4 ' + key).toString('base64') }]
  await assert.rejects(adapter.run(turn), /Remove credentials/)
  assert.equal(requests.length, 1)
})

test('transcription sends a multipart voice file only to the configured API and returns text', async (t) => {
  const { turn, requests } = await stub(t, (res) => res.end(JSON.stringify({ text: '  สวัสดี  ' })))
  const wav = recording()
  const { agent, signal } = turn
  const text = await transcribe(
    { ...agent, baseUrl: agent.baseUrl + '/proxy/v1/chat/completions/' },
    key,
    'speech-model',
    wav,
    signal,
  )
  assert.equal(text, 'สวัสดี')
  const [req] = requests
  assert.equal(req.path, '/proxy/v1/audio/transcriptions')
  assert.equal(req.headers.authorization, 'Bearer ' + key)
  const data = await new Response(new Uint8Array(req.bytes), {
    headers: { 'Content-Type': req.headers['content-type']! },
  }).formData()
  assert.equal(data.get('model'), 'speech-model')
  const file = data.get('file')
  assert.ok(file instanceof File)
  assert.equal(file.type, 'audio/wav')
  assert.deepEqual(Buffer.from(await file.arrayBuffer()), wav)
  assert.equal(req.bytes.includes(key), false)
  await transcribe({ ...agent, provider: 'local' }, undefined, 'small', wav, signal)
  assert.equal(requests[1].path, '/v1/audio/transcriptions')
  assert.equal(requests[1].headers.authorization, undefined)
})

test('transcription rejects unsupported providers, redirects, oversized replies and reflected credentials', async (t) => {
  const { turn, requests } = await stub(t, (res, path) => {
    if (path.startsWith('/redirect')) res.writeHead(307, { location: '/other' }).end()
    else if (path.startsWith('/large')) res.end(JSON.stringify({ text: 'a'.repeat(300000) }))
    else if (path.startsWith('/error')) res.writeHead(400).end(key)
    else res.end(JSON.stringify({ text: 'You said ' + key }))
  })
  const { agent, signal } = turn
  const wav = recording()
  const failure = { message: 'Transcription failed. Check the model and endpoint.' }
  for (const suffix of ['/redirect', '/large', '/error', '/echo']) {
    await assert.rejects(
      transcribe({ ...agent, baseUrl: agent.baseUrl + suffix }, key, 'speech', wav, signal),
      failure,
    )
  }
  await assert.rejects(transcribe({ ...agent, provider: 'anthropic' }, key, 'speech', wav, signal), failure)
  await assert.rejects(transcribe(agent, key, 'speech', wav, AbortSignal.abort(key)), {
    message: 'Provider request canceled',
  })
  assert.equal(requests.length, 4)
})
