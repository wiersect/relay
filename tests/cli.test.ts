import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, delimiter } from 'node:path'
import { cliAdapter } from '../providers/cli.ts'
import type { Turn } from '../engine/types.ts'

const turn: Turn = {
  agent: {
    id: 'A',
    name: 'Coordinator',
    role: 'Coordinator',
    provider: 'fixture',
    model: 'small',
    baseUrl: '',
    inputRate: 1,
    outputRate: 2,
    hasKey: false,
  },
  system: 'Plan the work.',
  prompt: 'Build a clock.',
  signal: new AbortController().signal,
  mcp: { port: 1234, token: 'ephemeral-capability', coordinator: true },
  budget: 2,
  key: 'must-never-reach-cli',
}

function fixture(script: string, mode: 'acp' | 'print' = 'print') {
  return cliAdapter({ command: process.execPath, args: ['-e', script], mode })
}

function withEffort(value: string, model = 'small'): Turn {
  return {
    ...turn,
    agent: { ...turn.agent, model, reasoning: { method: 'effort', value } },
    signal: AbortSignal.timeout(10_000),
  }
}

test('print runs with fixed argv and a clean environment; prompts go over stdin', async () => {
  const app = fixture(`
    const fs = require('node:fs'), assert = require('node:assert/strict')
    assert.equal(process.argv.length,1)
    assert.equal(process.env.RELAY_MODEL,'small')
    assert.ok(!JSON.stringify(process.env).includes('must-never-reach-cli'))
    assert.ok(!process.env.OPENAI_API_KEY && !process.env.NODE_OPTIONS)
    assert.ok(!fs.existsSync('package.json'))
    const prompt=fs.readFileSync(0,'utf8')
    assert.ok(prompt.includes('Plan the work.') && prompt.includes('Build a clock.'))
    if(process.env.RELAY_MCP_TOKEN) {
      assert.equal(process.env.RELAY_COORDINATOR,'1')
      assert.equal(process.env.RELAY_PORT,'1234')
      console.log(JSON.stringify({calls:[{name:'board',arguments:{}}]}))
    } else console.log('ok')
  `)
  const result = await app.run(turn)
  assert.deepEqual(result.calls, [{ name: 'board', arguments: {} }])
  assert.equal((await app.run({ ...turn, probe: true })).text, 'ok')
})

test('custom print commands get explicit effort via environment only', async () => {
  const app = fixture(`
    require('node:assert/strict').equal(process.argv.length,1)
    require('node:fs').readFileSync(0)
    console.log(process.env.RELAY_REASONING_EFFORT ?? 'default')
  `)
  assert.equal((await app.run(turn)).text, 'default')
  assert.equal((await app.run(withEffort('minimal'))).text, 'minimal')
  assert.equal((await app.run(withEffort('none'))).text, 'none')
  await assert.rejects(app.run(withEffort('unsupported')), /Invalid reasoning/)
})

test('ACP negotiates v1, passes MCP, selects a model, rejects native calls and streams assistant text', async () => {
  const adapter = fixture(
    `
    const assert=require('node:assert/strict')
    const send=obj=>console.log(JSON.stringify({jsonrpc:'2.0',...obj}))
    let stage=0, promptId
    require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
      const {jsonrpc,method,id,params,result,error}=JSON.parse(line)
      assert.equal(jsonrpc,'2.0')
      if (stage===0) {
        assert.equal(method,'initialize')
        assert.equal(params.protocolVersion,1)
        assert.ok(!params.clientCapabilities.terminal && !params.clientCapabilities.fs?.readTextFile)
        send({id,result:{protocolVersion:1,agentCapabilities:{}}})
      } else if (stage===1) {
        assert.equal(method,'session/new')
        assert.equal(params.cwd,process.cwd())
        assert.equal(params.mcpServers.length,1)
        const server=params.mcpServers[0]
        assert.ok(server.args[0].endsWith('mcp.ts'))
        assert.equal(server.command,process.execPath)
        assert.ok(server.env.find(v=>v.name==='RELAY_MCP_TOKEN'&&v.value==='ephemeral-capability'))
        send({id,result:{sessionId:'abc',configOptions:[{id:'llm',type:'select',category:'model',
          options:[{value:'small',name:'Small'},{value:'other',name:'Other'}],currentValue:'other'}]}})
      } else if (stage===2) {
        assert.equal(method,'session/set_config_option')
        assert.deepEqual(params,{sessionId:'abc',configId:'llm',value:'small'})
        send({id,result:{configOptions:[{id:'llm',category:'model',currentValue:'small'}]}})
      } else if (stage===3) {
        assert.equal(method,'session/prompt')
        assert.equal(params.sessionId,'abc')
        assert.ok(params.prompt[0].text.includes('Build a clock.'))
        promptId=id
        send({method:'session/request_permission',id:81,params:{sessionId:'abc',options:[]}})
      } else if (stage===4) {
        assert.equal(id,81)
        assert.equal(result.outcome.outcome,'cancelled')
        send({method:'terminal/create',id:82,params:{sessionId:'abc'}})
      } else if(stage===5) {
        assert.equal(id,82)
        assert.equal(error.code,-32601)
        for(const [sessionUpdate,text] of [['agent_thought_chunk','private'],['agent_message_chunk','Cl'],['agent_message_chunk','ock ✓']])
          send({method:'session/update',params:{sessionId:'abc',update:{sessionUpdate,content:{type:'text',text}}}})
        send({id:promptId,result:{stopReason:'end_turn'}})
      }
      stage++
    })
  `,
    'acp',
  )
  assert.equal((await adapter.run(turn)).text, 'Clock ✓')
})

test('ACP chooses the model before negotiating and confirming the resulting thought level', async () => {
  const app = fixture(
    `
    const assert=require('node:assert/strict')
    assert.equal(process.env.RELAY_REASONING_EFFORT,undefined)
    const model={id:'llm',category:'model',type:'select',currentValue:'small',options:[{value:'small'}]}
    const effort={id:'depth',category:'thought_level',type:'select',currentValue:'low',
      options:[{group:'levels',options:[{value:'low'},{value:'high'}]}]}
    let stage=0
    require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
      const {method,params,id}=JSON.parse(line)
      const reply=result=>console.log(JSON.stringify({jsonrpc:'2.0',id,result}))
      if (stage===0) reply({protocolVersion:1})
      else if(stage===1) {
        assert.equal(method,'session/new')
        reply({sessionId:'s',configOptions:[{...model,currentValue:'other'},{...effort,id:'old-depth',currentValue:'high'}]})
      } else if(stage===2) {
        assert.equal(method,'session/set_config_option')
        assert.deepEqual(params,{sessionId:'s',configId:'llm',value:'small'})
        reply({configOptions:[model,effort]})
      } else if(stage===3) {
        assert.equal(method,'session/set_config_option')
        assert.deepEqual(params,{sessionId:'s',configId:'depth',value:'high'})
        reply({configOptions:[model,{...effort,currentValue:'high'}]})
      } else {
        assert.equal(method,'session/prompt')
        reply({stopReason:'end_turn',usage:{inputTokens:12,outputTokens:5,cachedReadTokens:15,cachedWriteTokens:6,totalTokens:38}})
      }
      stage++
    })
  `,
    'acp',
  )
  const counted = (await app.run(withEffort('high'))).usage
  assert.equal(counted?.output, 5)
  assert.equal(counted?.input, 33)
  assert.equal(counted?.cached, 15)
})

test('ACP honors active reasoning IDs and refuses unavailable or unconfirmed values', async () => {
  const request = withEffort('high', 'default')
  const option = {
    id: 'reasoning_effort',
    type: 'select',
    currentValue: 'low',
    options: [{ value: 'low' }, { value: 'high' }],
  }
  function agent(configOptions: object[]) {
    return fixture(
      `
      const configOptions=${JSON.stringify(configOptions)}
      require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
        const {method,id}=JSON.parse(line)
        const reply=result=>console.log(JSON.stringify({jsonrpc:'2.0',id,result}))
        if(method==='initialize')reply({protocolVersion:1})
        else if(method==='session/new')reply({sessionId:'s',configOptions})
        else if(method==='session/set_config_option')reply({configOptions})
        else if(method==='session/prompt')reply({stopReason:'end_turn',usage:{inputTokens:8}})
        else process.exit(1)
      })
    `,
      'acp',
    )
  }
  assert.equal((await agent([{ ...option, currentValue: 'high' }]).run(request)).usage?.input, 8)
  for (const config of [[], [{ ...option, options: [{ value: 'low' }] }], [option]])
    await assert.rejects(agent(config).run(request), /did not confirm the requested reasoning effort/)
})

test('CLI errors omit stderr, reject invalid output and observe cancellation', async () => {
  await assert.rejects(
    fixture("console.error('secret');process.exit(2)").run(turn),
    (e) => !String(e).includes('secret'),
  )
  await assert.rejects(fixture('console.log("not-json")', 'acp').run(turn))
  await assert.rejects(fixture('').run({ ...turn, probe: true }))
  await assert.rejects(
    fixture('setInterval(()=>{},1000)').run({ ...turn, signal: AbortSignal.timeout(75) }),
  )
  await assert.rejects(fixture('console.log("x".repeat(8*1024*1024))').run(turn))
})

test(
  'vendor command restrictions and usage normalization',
  { skip: process.platform === 'win32' },
  async () => {
    const directory = mkdtempSync(join(tmpdir(), 'relay-cli-test-'))
    const path = process.env.PATH
    try {
      process.env.PATH = directory + delimiter + path
      for (const command of ['codex', 'claude'] as const) {
        writeFileSync(
          join(directory, command),
          `#!${process.execPath}
        const assert=require('node:assert/strict')
        const args=process.argv.slice(2), value=flag=>args[args.indexOf(flag)+1]
        assert.ok(!JSON.stringify(args).includes('ephemeral-capability'))
        assert.ok(!JSON.stringify(args).includes('Build a clock.'))
        assert.equal(value('--model'),'small')
        assert.equal(process.env.RELAY_REASONING_EFFORT,undefined)
        if ('${command}'==='codex') {
          assert.ok(args.includes('exec') && args.includes('--ignore-user-config') && args.includes('--json'))
          assert.ok(args.includes('features.shell_tool=false') || args.includes('shell_tool'))
          assert.equal(value('--sandbox'),'read-only')
          assert.ok(args.some(arg=>arg.includes('mcp_servers.relay')))
          const flag=args.find(arg=>arg.startsWith('model_reasoning_effort='))
          if (flag) {
            assert.equal(args[args.indexOf(flag)-1],'-c')
            assert.equal(flag,'model_reasoning_effort="ultra"')
          }
          console.log(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:flag?'ultra':'yes'}}))
          console.log(JSON.stringify({type:'turn.completed',usage:{input_tokens:11,cached_input_tokens:4,output_tokens:5}}))
        } else {
          assert.ok(args.includes('--restricted') && args.includes('--strict-mcp-config') && args.includes('-p'))
          assert.equal(value('--tools'),'')
          assert.equal(Number(value('--max-budget-usd')),2)
          assert.ok(JSON.parse(value('--mcp-config')).mcpServers.relay)
          const result=args.includes('--effort') ? value('--effort') : 'yes'
          console.log(JSON.stringify({type:'result',result,usage:{input_tokens:6,cache_read_input_tokens:4,cache_creation_input_tokens:1,output_tokens:5},total_cost_usd:0.025}))
        }
      `,
          { mode: 0o700 },
        )
        const response = await cliAdapter(command).run(turn)
        assert.equal(response.text, 'yes')
        assert.equal(response.usage?.input, 11)
        assert.equal(response.usage?.cached, 4)
        assert.equal(response.usage?.output, 5)
        if (command === 'claude') assert.equal(response.usage?.cost, 0.025)
        const effort = command === 'codex' ? 'ultra' : 'max'
        assert.equal((await cliAdapter(command).run(withEffort(effort))).text, effort)
        await assert.rejects(cliAdapter(command).run(withEffort('none')), /Invalid reasoning/)
      }
    } finally {
      process.env.PATH = path
      rmSync(directory, { recursive: true, force: true })
    }
  },
)

test('contract handshake omits board capability and commands cannot echo capabilities back', async () => {
  const app = fixture("console.log(process.env.RELAY_MCP_TOKEN ?? 'AGREE')")
  const handshake = { ...turn, mcp: { ...turn.mcp, token: '' } }
  assert.equal((await app.run(handshake)).text, 'AGREE')
  await assert.rejects(app.run(turn), /private session/)
})

test('a print agent can use the real MCP bridge as Coordinator', async () => {
  const { createServer } = await import('node:http')
  const server = createServer(async (req, res) => {
    let body = ''
    for await (const data of req) body += data
    if (
      req.url !== '/internal/tools' ||
      req.headers.authorization !== 'Bearer ' + turn.mcp.token ||
      JSON.parse(body).name !== 'board'
    ) {
      res.writeHead(400).end('{}')
      return
    }
    res.end(JSON.stringify({ tasks: [{ id: 'T1' }] }))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  try {
    const address = server.address()
    assert.ok(address && typeof address === 'object')
    const app = fixture(`
      const {spawn}=require('node:child_process')
      const proc=spawn(process.execPath,[process.env.RELAY_MCP_PATH])
      const send=(method,id,params)=>proc.stdin.write(JSON.stringify({jsonrpc:'2.0',id,method,params})+'\\n')
      require('node:readline').createInterface({input:proc.stdout}).on('line',line=>{
        const {id,result}=JSON.parse(line)
        if(id===1) {
          send('notifications/initialized',undefined,{})
          send('tools/list',2,{})
        } else if(id===2) {
          require('node:assert').ok(result.tools.find(t=>t.name==='plan'))
          send('tools/call',3,{name:'board',arguments:{}})
        } else if(id===3) {
          console.log(JSON.parse(result.content[0].text).tasks[0].id)
          proc.stdin.end()
        }
      })
      send('initialize',1,{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'fixture',version:'1.0'}})
    `)
    const response = await app.run({
      ...turn,
      mcp: { ...turn.mcp, port: address.port },
      signal: AbortSignal.timeout(10000),
    })
    assert.equal(response.text, 'T1')
  } finally {
    server.close()
  }
})
