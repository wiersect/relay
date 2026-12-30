import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { unzipSync } from 'fflate'
import { Engine } from '../engine/engine.ts'
import { maxFileBytes, maxFiles, maxTotalBytes } from '../engine/media.ts'
import type { Adapter, Board, Turn } from '../engine/types.ts'
import { app } from '../server/http.ts'
import { authenticated } from './session.ts'

async function listen(server: Server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  return address.port
}

async function stop(server: Server) {
  const closed = once(server, 'close')
  server.close()
  server.closeAllConnections()
  await closed
}

async function fixture(t: TestContext, run: Adapter['run'] = async () => ({ text: 'Received' })) {
  const dir = mkdtempSync(join(tmpdir(), 'relay-attachments-'))
  async function start() {
    const adapter = { acceptsKey: true, run }
    const engine = new Engine(dir, { mock: { run }, openai: adapter, local: adapter })
    const server = app(engine)
    engine.port = await listen(server)
    engine.tick()
    return { engine, server, url: 'http://127.0.0.1:' + engine.port }
  }
  let active = await start()
  async function close() {
    await stop(active.server)
    active.engine.close()
  }
  t.after(async () => {
    await close()
    rmSync(dir, { recursive: true, force: true })
  })
  let session = await authenticated(active.url)
  return {
    restart: async () => {
      await close()
      active = await start()
      session = await authenticated(active.url, false)
    },
    get: (route: string, headers?: Record<string, string>) => session.request(route, { headers }),
    post: (route: string, data: object) => session.post(route, data),
    async events(until: (state: Board) => boolean) {
      const feed = await session.request('/api/events', { signal: AbortSignal.timeout(8000) })
      assert.match(feed.headers.get('content-type') ?? '', /text\/event-stream/)
      const reader = feed.body!.getReader(),
        decoder = new TextDecoder()
      let buffer = ''
      try {
        for (;;) {
          const { value, done } = await reader.read()
          assert.equal(done, false)
          const frames = (buffer + decoder.decode(value, { stream: true })).split('\n\n')
          buffer = frames.pop()!
          for (const frame of frames) {
            if (!frame.startsWith('data: ')) continue
            const board: Board = JSON.parse(frame.slice(6))
            if (until(board)) return board
          }
        }
      } finally {
        await reader.cancel()
      }
    },
  }
}

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
const upload = (name: string, data: string | Buffer) => ({
  name,
  data: Buffer.from(data).toString('base64'),
})
// Ten milliseconds of silence, in the exact PCM format used by the browser recorder.
function wav() {
  const bytes = Buffer.alloc(44 + 320)
  bytes.write('RIFF')
  bytes.writeUInt32LE(bytes.length - 8, 4)
  bytes.write('WAVEfmt ', 8)
  bytes.writeUInt32LE(16, 16)
  bytes.writeUInt16LE(1, 20)
  bytes.writeUInt16LE(1, 22)
  bytes.writeUInt32LE(16000, 24)
  bytes.writeUInt32LE(32000, 28)
  bytes.writeUInt16LE(2, 32)
  bytes.writeUInt16LE(16, 34)
  bytes.write('data', 36)
  bytes.writeUInt32LE(bytes.length - 44, 40)
  return bytes
}

test('attachment-only chat streams metadata, serves audio ranges and preserves uploads on restart', async (t) => {
  const relay = await fixture(t)
  const text = 'Pièce jointe uniquement · โครงการ'
  const voice = wav()
  const files = [upload('résumé.txt', text), { name: 'image.png', data: png }, upload('voice.wav', voice)]
  const accepted = await relay.post('/api/chat', { text: '', locale: 'fr', attachments: files })
  assert.equal(accepted.status, 200)
  const board = await relay.events((b) => b.chat.length === 2)
  assert.equal(board.chat[0].text, '')
  assert.equal(board.chat[0].locale, 'fr')
  const metadata = board.chat[0].attachments!
  assert.equal(metadata.length, 3)
  assert.deepEqual(
    metadata.map((m) => m.mime),
    ['application/octet-stream', 'image/png', 'audio/wav'],
  )
  assert.equal(new Set(metadata.map((m) => m.id)).size, 3)
  const raw = await (await relay.get('/api/board')).text()
  for (const snapshot of [JSON.stringify(board), raw]) {
    assert.ok(!snapshot.includes(text))
    for (const file of files) assert.ok(!snapshot.includes(file.data))
  }
  assert.deepEqual(board.files, [])
  const path = '/api/attachments/' + metadata[2].id
  const range = await relay.get(path, { range: 'bytes=8-15' })
  assert.equal(range.status, 206)
  assert.equal(range.headers.get('content-range'), 'bytes 8-15/' + voice.length)
  assert.equal(await range.text(), 'WAVEfmt ')
  assert.equal((await relay.get(path, { range: 'bytes=999-' })).status, 416)
  assert.equal((await relay.get(path, { origin: 'https://outside.invalid' })).status, 403)
  assert.equal((await relay.get('/api/attachments/missing')).status, 404)
  const download = await relay.get(path + '?download=1')
  assert.match(download.headers.get('content-disposition') ?? '', /^attachment;/)
  assert.deepEqual(Buffer.from(await download.arrayBuffer()), voice)
  await relay.restart()
  const restored: Board = await (await relay.get('/api/board')).json()
  assert.deepEqual(restored.chat, board.chat)
  for (const [i, file] of files.entries()) {
    const bytes = Buffer.from(file.data, 'base64')
    assert.equal(metadata[i].size, bytes.length)
    assert.equal(metadata[i].name, file.name)
    const response = await relay.get('/api/attachments/' + metadata[i].id)
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('content-type'), metadata[i].mime)
    assert.match(response.headers.get('content-disposition') ?? '', i === 0 ? /^attachment;/ : /^inline;/)
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff')
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes)
  }
})

test('only the originating Coordinator turn receives shared excerpts and native media', async (t) => {
  const turns: Turn[] = []
  const relay = await fixture(t, async (turn) => {
    turns.push(turn)
    if (turn.agent.id === 'A') {
      if (JSON.parse(turn.prompt).brief === 'Status?') return { text: 'Done' }
      return {
        calls: [
          {
            name: 'plan',
            arguments: {
              contract: 'Local file with a project title',
              tasks: [{ title: 'Write title', details: 'Create title.md', owner: 'B' }],
            },
          },
          { name: 'reply', arguments: { text: 'Assigned' } },
        ],
      }
    }
    if (!turn.mcp.token) return { text: 'AGREE' }
    return {
      calls: [
        { name: 'write_file', arguments: { path: 'title.md', content: '# Project' } },
        { name: 'finish', arguments: { summary: 'Title added' } },
      ],
    }
  })
  assert.equal(
    (
      await relay.post('/api/agent', {
        id: 'A',
        name: 'Atlas',
        role: 'Coordinator',
        provider: 'openai',
        model: 'fixture',
      })
    ).status,
    200,
  )
  const visible = 'excerpt for the project owner only',
    hidden = 'private text stays in storage'
  const attachments = [
    upload('brief.md', visible),
    { ...upload('local.txt', hidden), share: false },
    { name: 'design.png', data: png },
    upload('message.wav', wav()),
  ]
  assert.equal((await relay.post('/api/chat', { text: 'Build a project', attachments })).status, 200)
  const board = await relay.events((b) => b.tasks[0]?.status === 'Done' && b.chat.length === 2)
  assert.equal(board.chat[0].attachments?.[1].shared, false)
  assert.deepEqual(turns[0].media, [
    { ...attachments[2], mime: 'image/png' },
    { ...attachments[3], mime: 'audio/wav' },
  ])
  assert.equal(JSON.parse(turns[0].prompt).attachments[0].text, visible)
  assert.ok(!turns[0].prompt.includes(hidden))
  assert.ok(turns.some((turn) => turn.agent.id === 'B'))
  assert.equal((await relay.post('/api/chat', { text: 'Status?' })).status, 200)
  await relay.events((b) => b.chat.length === 4)
  for (const turn of turns.slice(1)) {
    assert.equal(turn.media, undefined)
    assert.ok(!turn.prompt.includes(visible))
    assert.ok(!turn.prompt.includes(hidden))
    assert.ok(!turn.prompt.includes(png))
  }
  const archive = unzipSync(new Uint8Array(await (await relay.get('/api/download')).arrayBuffer()))
  assert.deepEqual(Object.keys(archive), ['title.md'])
})

test('invalid uploads, excess limits and saved credentials are rejected before a chat is committed', async (t) => {
  const relay = await fixture(t)
  const key = 'test-only-protected-value'
  const save = await relay.post('/api/agent', {
    id: 'B',
    provider: 'openai',
    name: 'Nova',
    model: 'fixture',
    role: 'Developer',
    key,
  })
  assert.equal(save.status, 200)
  async function reject(attachments: unknown) {
    const response = await relay.post('/api/chat', { text: '', attachments })
    assert.equal(response.status, 400)
    assert.ok(!(await response.text()).includes(key))
  }
  const valid = upload('valid.txt', 'first')
  await reject([])
  await reject(Array(maxFiles + 1).fill(valid))
  for (const invalid of [
    upload('../outside.txt', 'data'),
    upload('line\nbreak.txt', 'data'),
    upload('photo.png', 'not a photo'),
    upload('invalid.wav', 'invalid audio'),
    upload('missing.txt', ''),
    { name: 'bad.txt', data: '!!!!' },
    upload('exposed.txt', 'saved key: ' + key),
    upload(key + '.txt', 'file'),
  ])
    await reject([valid, invalid])
  await reject([upload('large.bin', Buffer.alloc(maxFileBytes + 1))])
  const half = upload('half.bin', Buffer.alloc(maxTotalBytes / 2 + 1))
  await reject([half, half])
  assert.deepEqual((await (await relay.get('/api/board')).json()).chat, [])
})

test('transcription requires a compatible saved agent and canonical audio, without creating a chat', async (t) => {
  let calls = 0
  const endpoint = createServer((req, res) => {
    calls++
    req.resume()
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ text: 'Create a note' }))
  })
  const port = await listen(endpoint)
  t.after(() => stop(endpoint))
  const relay = await fixture(t)
  const data = { agent: 'A', model: 'whisper-1', data: wav().toString('base64') }
  assert.equal((await relay.post('/api/transcribe', data)).status, 400)
  assert.equal(
    (
      await relay.post('/api/agent', {
        id: 'A',
        name: 'Atlas',
        role: 'Coordinator',
        model: 'fixture',
        provider: 'local',
        baseUrl: 'http://127.0.0.1:' + port,
      })
    ).status,
    200,
  )
  assert.equal((await relay.post('/api/transcribe', { ...data, data: png })).status, 400)
  assert.equal(calls, 0)
  const response = await relay.post('/api/transcribe', data)
  assert.equal(response.status, 200)
  assert.equal((await response.json()).text, 'Create a note')
  assert.equal(calls, 1)
  assert.deepEqual((await (await relay.get('/api/board')).json()).chat, [])
})
