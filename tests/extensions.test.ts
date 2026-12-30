import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import { Engine } from '../engine/engine.ts'
import type { Adapter } from '../engine/types.ts'
import { mockTurn } from '../providers/mock.ts'

const sample = readFileSync('examples/review/SKILL.md', 'utf8')
const tools = {
  words: { command: process.execPath, args: [resolve('examples/text-server.mjs'), '--stdio'] },
}
const call = {
  name: 'mcp_call',
  arguments: { server: 'words', tool: 'word_count', input: '{"text":"hello relay"}' },
}
const direct = '/mcp words word_count ' + call.arguments.input

function fixture(t: TestContext, run: Adapter['run'] = async () => ({ text: 'ok' })) {
  const dir = mkdtempSync(join(tmpdir(), 'relay-extensions-'))
  const create = () => new Engine(dir, { mock: { run } }, { mcpServers: tools })
  let engine = create()
  t.after(() => {
    engine.close()
    rmSync(dir, { recursive: true, force: true })
  })
  return {
    engine,
    restart() {
      engine.close()
      engine = create()
      engine.tick()
      return engine
    },
  }
}

async function until(test: () => boolean) {
  for (let i = 0; i < 500; i++) {
    if (test()) return
    await delay(10)
  }
  assert.fail('Timed out waiting for the engine')
}

async function enable(engine: Engine, agents: string[] = []) {
  const ext = engine.extensions
  await ext.update({ action: 'refresh', name: 'words' })
  await ext.update({ action: 'server', name: 'words', enabled: true, agents })
}

test('skill scope survives restart and selected instructions reach only the permitted worker after agreement', async (t) => {
  const turns: { id: string; brief: string; selected?: string; review: boolean }[] = []
  const f = fixture(t, async (turn) => {
    const { extensions, brief, planSubmitted } = JSON.parse(turn.prompt)
    const review = !turn.mcp.token
    turns.push({ id: turn.agent.id, brief, selected: extensions?.selected?.instructions, review })
    if (turn.agent.id === 'A') {
      if (planSubmitted) return { text: 'Assigned' }
      return {
        calls: [
          {
            name: 'plan',
            arguments: {
              contract: 'Use local storage only for todos.',
              tasks: [
                { owner: 'B', title: 'Implement controls', details: 'Write controls.js', dependencies: [] },
              ],
            },
          },
        ],
      }
    }
    if (review) return { text: 'AGREE' }
    return {
      calls: [
        { name: 'write_file', arguments: { path: 'controls.js', content: 'export const label = "Save"' } },
        { name: 'finish', arguments: { summary: 'Controls implemented' } },
      ],
    }
  })
  const ext = f.engine.extensions
  await ext.update({ action: 'import', markdown: sample })
  assert.throws(() => f.engine.chat('/skill review build controls'), /unavailable/)
  await assert.rejects(ext.update({ action: 'import', markdown: sample }), /already/)
  await ext.update({ action: 'skill', name: 'review', enabled: true, agents: ['B'] })
  const e = f.restart()
  assert.throws(() => e.extensions.read('A', 'review'), /unavailable/)
  assert.deepEqual(e.extensions.list('C').skills, [])
  e.chat('/skill review build controls')
  await until(() => !e.live.size && !e.pendingChats().length)
  assert.equal(e.s.tasks[0].status, 'Done', e.s.tasks[0].error)
  assert.ok(turns.every((x) => x.brief === 'build controls'))
  assert.equal(turns.filter((x) => x.selected).length, 1)
  const selected = turns.find((x) => x.selected)!
  assert.equal(selected.id, 'B')
  assert.equal(selected.review, false)
  assert.match(selected.selected!, /keyboard focus/)
  await e.extensions.update({ action: 'delete-skill', name: 'review' })
  assert.deepEqual(f.restart().extensions.library().skills, [])
})

test('mock can preview a selected skill without starting a build', async (t) => {
  const { engine: e } = fixture(t, async (turn) => mockTurn(turn))
  await e.extensions.update({ action: 'import', markdown: sample })
  await e.extensions.update({ action: 'skill', name: 'review', enabled: true, agents: [] })
  e.chat('/skill review')
  await until(() => !e.live.size)
  assert.equal(e.s.tasks.length, 0)
  assert.match(e.s.chat.at(-1)!.text, /keyboard focus/)
})

test('configured stdio servers start disabled, validate calls and restore pending approval across restarts', async (t) => {
  const f = fixture(t)
  const ext = f.engine.extensions
  await assert.rejects(
    ext.update({ action: 'server', name: 'words', enabled: true, agents: [] }),
    /Refresh/,
  )
  await enable(f.engine, ['A'])
  assert.throws(() => ext.tools('B', 'words', 'word_count'), /unavailable/)
  assert.throws(() => f.engine.chat('/mcp words missing {}'), /listed/)
  assert.throws(() => f.engine.chat('/mcp words word_count []'), /JSON/)
  assert.equal(f.engine.s.chat.length, 0)
  f.engine.chat(direct)
  const pending = f.engine.s.approvals[0]
  assert.equal(pending.mcp, 'words.word_count')
  assert.match(pending.command, /stdio[\s\S]+hello relay/)
  const e = f.restart()
  assert.deepEqual(e.s.approvals, [pending])
  e.approve(pending.id, true)
  assert.throws(() => e.approve(pending.id, true))
  await until(() => !e.live.size)
  assert.deepEqual(JSON.parse(e.s.chat.at(-1)!.text), { words: 2, characters: 11 })
  assert.ok(e.s.chat.every((m) => m.direct))
  assert.equal(e.s.usage.A?.input ?? 0, 0)
  assert.equal(f.restart().s.approvals.length, 0)
})

test('an interrupted issued MCP request is never silently replayed', async (t) => {
  const f = fixture(t)
  await enable(f.engine)
  f.engine.chat(direct)
  f.engine.approve(f.engine.s.approvals[0].id, true)
  const e = f.restart()
  assert.equal(e.s.approvals.length, 0)
  assert.deepEqual(e.pendingChats(), [])
  assert.match(e.s.chat.at(-1)!.text, /Interrupted during an MCP call/)
  assert.equal(e.live.size, 0)
})

test('a changed server invalidates earlier approvals and refresh requires opt-in again', async (t) => {
  const { engine: e } = fixture(t)
  await enable(e)
  e.chat(direct)
  await e.extensions.update({ action: 'refresh', name: 'words' })
  assert.deepEqual(e.extensions.list('A').servers, [])
  await e.extensions.update({ action: 'server', name: 'words', enabled: true, agents: [] })
  e.approve(e.s.approvals[0].id, true)
  await until(() => !e.live.size)
  assert.match(e.s.chat.at(-1)!.text, /unavailable/)
  assert.equal(e.s.approvals.length, 0)
})

test('model tool calls require approval, report rejection, and keep direct chat results out of later turns', async (t) => {
  const { engine: e } = fixture(t, async (turn) => {
    const { history, recentChat } = JSON.parse(turn.prompt)
    if (recentChat.length !== 1) return { text: 'Unexpected direct content' }
    if (history.length) return { text: history.join(' ') }
    return { calls: [call] }
  })
  await enable(e)
  e.chat(direct)
  e.approve(e.s.approvals[0].id, true)
  await until(() => !e.live.size)
  e.chat('Use my external tool')
  await until(() => !!e.s.approvals.length)
  e.approve(e.s.approvals[0].id, false)
  await until(() => !e.live.size)
  assert.match(e.s.chat.at(-1)!.text, /MCP call rejected/)
  assert.doesNotMatch(e.s.chat.at(-1)!.text, /characters/)
})

test('a CLI turn may discover extensions, read a skill and request a tool through the same approval gate', async (t) => {
  let token = ''
  const f = fixture(t, async (turn) => {
    token = turn.mcp.token
    const list = await f.engine.mcp(token, { name: 'list_extensions', arguments: {} })
    const instructions = await f.engine.mcp(token, {
      name: 'read_skill',
      arguments: { name: 'review', path: 'SKILL.md' },
    })
    const schema = await f.engine.mcp(token, {
      name: 'mcp_tools',
      arguments: { server: 'words', tool: 'word_count' },
    })
    const value = await f.engine.mcp(token, call)
    return { text: JSON.stringify({ list, instructions, schema, value }) }
  })
  const e = f.engine
  await enable(e)
  await e.extensions.update({ action: 'import', markdown: sample })
  await e.extensions.update({ action: 'skill', name: 'review', enabled: true, agents: ['A'] })
  e.chat('Count the words.')
  await until(() => !!e.s.approvals.length)
  e.approve(e.s.approvals[0].id, true)
  await until(() => !e.live.size)
  const { list, instructions, schema, value } = JSON.parse(e.s.chat.at(-1)!.text)
  assert.equal(list.skills[0].name, 'review')
  assert.deepEqual(list.servers, [{ name: 'words', tools: ['word_count'] }])
  assert.match(instructions.instructions, /keyboard focus/)
  assert.deepEqual(schema.inputSchema.required, ['text'])
  assert.equal(JSON.parse(value).words, 2)
  await assert.rejects(e.mcp(token, call), /expired/)
})

test('rejecting just before shutdown cannot accidentally send a direct call to a model', async (t) => {
  const f = fixture(t)
  await enable(f.engine)
  f.engine.chat(direct)
  f.engine.approve(f.engine.s.approvals[0].id, false)
  const e = f.restart()
  await until(() => !e.live.size)
  assert.equal(e.s.chat.at(-1)!.text, 'MCP call rejected.')
  assert.equal(e.s.usage.A?.input ?? 0, 0)
  assert.equal(e.s.approvals.length, 0)
})

test('removing a worker never widens its grants and imported files cannot embed saved credentials', async (t) => {
  const { engine: e } = fixture(t)
  const key = 'private-"credential"-for-test'
  e.store.setKey('A', key)
  await assert.rejects(e.extensions.update({ action: 'import', markdown: sample + key }), /credentials/)
  await enable(e, ['B', 'C'])
  await e.extensions.update({ action: 'import', markdown: sample })
  await e.extensions.update({ action: 'skill', name: 'review', enabled: true, agents: ['C'] })
  e.remove('C')
  assert.equal(e.extensions.library().skills[0].enabled, false)
  assert.deepEqual(e.extensions.library().servers[0].agents, ['B'])
  assert.deepEqual(e.extensions.list('A'), { skills: [], servers: [] })
})
