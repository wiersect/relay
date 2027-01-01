import { media } from '../i18n/media.ts'
import { readFileSync } from 'node:fs'
import { translator, type Locale, type Translate } from '../i18n/core.ts'
import { common } from '../i18n/common.ts'
import { demo } from './demo-locales.ts'
import { setTimeout as delay } from 'node:timers/promises'
import type { Adapter, Call, Mail, ResponseTurn, Task, Turn } from '../engine/types.ts'

const messages = { ...common, ...demo, ...media }
const saveQuestion = 'Should I send just the changed item or the whole list when saving?'
const saveAdvice = 'Read with GET /api/items. Send the whole list as a JSON array with PUT /api/items.'
let thaiCss: string | undefined

// Embed the Thai subset with its license so the offline example needs no network or system fonts.
function thaiStyle() {
  if (thaiCss) return thaiCss
  const base = import.meta.resolve('@fontsource-variable/noto-sans-thai')
  const license = readFileSync(new URL('LICENSE', base), 'utf8')
  const font = readFileSync(new URL('files/noto-sans-thai-thai-wght-normal.woff2', base)).toString('base64')
  thaiCss = `<style>
/* ${license} */
@font-face{font-family:NotoThai;src:url(data:font/woff2;base64,${font}) format("woff2");font-weight:100 900}
body{font-family:NotoThai,system-ui,sans-serif}small{letter-spacing:normal}
</style>`
  return thaiCss
}

const call = (name: string, args: Record<string, unknown>): Call => ({ name, arguments: args })
const write = (path: string, content: string) => call('write_file', { path, content })
const escape = (v: string) => v.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
// Offline fixture. Generated pages also work without a server in the opaque-origin preview.
function site(brief: string, version: string, locale: Locale, tr: Translate) {
  const expense =
    /budget|expense|spend|finance|pengeluaran|perbelanjaan|รายจ่าย|记账|支出|dépense|gastos/i.test(brief)
  const notes = !expense && /note|journal|catatan|nota|จดบันทึก|便签|笔记/i.test(brief)
  const habit = /habit|kebiasaan|tabiat|นิสัย|习惯|hábito/i.test(brief)
  const title = tr(expense ? 'My expenses' : notes ? 'Quick notes' : habit ? 'Daily habits' : 'My tasks')
  const label = tr(expense ? 'Expense' : notes ? 'Note' : habit ? 'Habit' : 'Task')
  const color = /purple|violet/i.test(brief) ? '#7445dd' : /blue/i.test(brief) ? '#3455dc' : '#057764'
  const html = `<!doctype html>
<html lang="${locale}">
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>
*{box-sizing:border-box}body{background:#f3f5f8;color:#162139;margin:0;font:16px/1.5 system-ui}
main{max-width:620px;margin:7vh auto;padding:24px}h1{letter-spacing:normal;font-size:36px;margin:6px 0}
small{color:${color};font-weight:bold;letter-spacing:2px}p{color:#63758b}
form{flex-wrap:wrap}form,li{display:flex;align-items:center;gap:10px}li{background:white;padding:15px;border-radius:12px;margin-bottom:9px}
span{flex:1;overflow-wrap:anywhere}ul{padding:0}input,button{font:inherit;padding:11px;border-radius:9px;border:1px solid #d7dde4}
input{min-width:95px;flex:1}input[type=number]{max-width:100px}input[type=checkbox]{flex:none;min-width:0;accent-color:${color}}
:checked+span{text-decoration:line-through;color:#8090a0}button{background:${color};color:white;cursor:pointer;border:none}
li button{background:none;color:#667;text-transform:uppercase;font-size:12px}
</style>
<main><small>${tr('PERSONAL')} / ${version}</small><h1>${title}</h1><p id="total"></p>
<form><input required name="item" aria-label="${label}" placeholder="${label}…">
${expense ? `<input type="number" step=".01" min="0" name="price" aria-label="${tr('Price')}" placeholder="$" required>` : ''}
<button>${tr('Add')}</button></form><ul></ul></main>
<script>
const form=document.querySelector('form'), list=document.querySelector('ul')
const price=new Intl.NumberFormat(document.documentElement.lang,{style:'currency',currency:'USD'})
let items=[]
const online=/^https?:$/.test(location.protocol)&&window.origin!=='null'
async function sync(){
  if(online)await fetch('/api/items',{method:'PUT',body:JSON.stringify(items)})
}
function render(){
  list.replaceChildren()
  document.querySelector('#total').textContent=${JSON.stringify(tr(expense ? 'Total' : notes ? 'Saved' : 'Completed'))}+' · '+(${expense ? 'price.format(items.reduce((n,i)=>n+Number(i.price),0))' : notes ? 'items.length' : "items.filter(i=>i.done).length+' / '+items.length"})
  items.forEach((item,n)=>{
    const row=document.createElement('li'),text=document.createElement('span'),remove=document.createElement('button')
    text.textContent=item.item+(item.price?' · '+price.format(Number(item.price)):'')
    remove.textContent=${JSON.stringify(tr('Remove'))}
    remove.onclick=()=>{items.splice(n,1);render();sync()}
    ${
      !notes && !expense
        ? `const check=document.createElement('input')
    check.type='checkbox';check.checked=item.done;check.setAttribute('aria-label',${JSON.stringify(tr('Complete'))}+' '+item.item)
    check.onchange=()=>{item.done=check.checked;render();sync()};row.append(check)`
        : ''
    }
    row.append(text,remove);list.append(row)
  })
}
form.onsubmit=e=>{e.preventDefault();items.push({...Object.fromEntries(new FormData(form)),done:false});form.reset();render();sync()}
render()
if(online)fetch('/api/items').then(r=>r.json()).then(data=>{items=data;render()}).catch(()=>{})
</script>
${locale === 'th' ? thaiStyle() : ''}
</html>`
  const server = `// Run with node app.mjs · ${version}
import {createServer} from 'node:http'
import {readFileSync} from 'node:fs'
let items=[]
const page=readFileSync(new URL('index.html',import.meta.url))
createServer(async(req,res)=>{
  if(req.url==='/'&&req.method==='GET'){
    res.setHeader('Content-Type','text/html; charset=utf-8')
    return res.end(page)
  }
  if(req.url!=='/api/items'||!['GET','PUT'].includes(req.method)){res.writeHead(404);return res.end()}
  if(req.method==='PUT'){
    try{
      let text=''
      for await(const chunk of req.setEncoding('utf8')){
        text+=chunk
        if(text.length>100000)throw Error()
      }
      const data=JSON.parse(text)
      if(!Array.isArray(data)||!data.every(i=>typeof i?.item==='string'))throw Error()
      items=data
    }catch{res.writeHead(400);return res.end()}
  }
  res.setHeader('Content-Type','application/json')
  res.end(JSON.stringify(items))
}).listen(4040,'127.0.0.1',()=>console.log('http://127.0.0.1:4040'))
`
  return { html, server, title }
}
// Preserve language detection for clients which omit the preference and for English UI users.
function language(brief: string, selected?: Locale): Locale {
  if (selected && selected !== 'en') return selected
  if (/[\u4e00-\u9fff]/.test(brief)) return 'zh-CN'
  if (/[\u0e00-\u0e7f]/.test(brief)) return 'th'
  if (
    /\b(bonjour|salut|crée\w*|créer|dépenses|avancement|progrès|suivi|comment|où en|construis|fais-moi|les agents|pour enregistrer|l[’']équipe)\b/i.test(
      brief,
    )
  )
    return 'fr'
  if (
    /\b(bina\w*|kemajuan|penjejak|perbelanjaan|tabiat|sila|tolong bina|ejen|pasukan|semasa menyimpan)\b/i.test(
      brief,
    )
  )
    return 'ms'
  if (
    /\b(buat\w*|apa|bagaimana|aplikasi|tolong|hai|halo|saya|progres|kebiasaan|pengeluaran|selamat|agen|pesan tim)\b/i.test(
      brief,
    )
  )
    return 'id'
  return 'en'
}

type MockWorker = { id: string; role: string; name: string; disabled?: boolean; mock?: boolean }
type MockBoard = { tasks: Task[]; team: MockWorker[]; recentMessages?: Mail[] }

function discussingTeam(brief: string) {
  // Keep requests to build messaging apps separate from questions about the team.
  if (
    /^(?:please\s+)?(?:build|create|make|develop|buat|bina|crée|construis|สร้าง|创建|做一个|开发)/i.test(
      brief,
    )
  )
    return false
  const team = /\b(?:agents?|team|teammates?|tim|agen|ejen|pasukan)\b|équipe|เอเจนต์|ทีม|智能体|团队|代理/i
  const discussion =
    /discuss|talk|messag|convers|interact|communicat|chat|saying|help each other|pesan|bicara|diskusi|bahas|komunikasi|interaksi|percakapan|mesej|bincang|berbual|berhubung|คุย|ข้อความ|สื่อสาร|สนทนา|讨论|消息|对话|交流|沟通|互动|discut|échang|communiqu|dialogu|se disent|parlent|interagir/i
  return team.test(brief) && discussion.test(brief)
}

function teamDigest(board: MockBoard, tr: Translate) {
  const recent = board.recentMessages?.slice(-6)
  if (!recent?.length)
    return tr(
      'Agents can send updates and ask each other for advice. Start a demo build to see their first exchange.',
    )
  const name = (id: string) => board.team.find((agent) => agent.id === id)?.name ?? id
  const lines = recent.map((m) => {
    const sender = m.kind === 'unavailable' ? 'Relay' : name(m.from)
    const summary = m.text.replace(/\s+/g, ' ').trim()
    const text = summary.length > 240 ? summary.slice(0, 239) + '…' : summary
    return (m.task ? m.task + ' · ' : '') + sender + ' → ' + name(m.to) + ' · ' + text
  })
  return [tr('Recent team messages'), ...lines].join('\n')
}

function worker(team: MockWorker[], reference: string) {
  const label = reference.trim().toLowerCase()
  const idMatch = team.find((a) => a.id.toLowerCase() === label)
  const names = team.filter((a) => a.name?.toLowerCase() === label)
  const match = idMatch ?? (names.length === 1 ? names[0] : undefined)
  return match?.id !== 'A' ? match : undefined
}

// A malformed control must never fall through to the mock's default build.
function controlRequest(brief: string, board: MockBoard, tr: Translate): ResponseTurn | undefined {
  const command = brief
    .trim()
    .replace(/^please\s+/i, '')
    .replace(/[.!]$/, '')
  const invalid = () => ({
    text: tr('Check the worker ID and task status on the board. Try {agent} or {task}.', {
      agent: '/agent restart B',
      task: '/task reassign T1 C',
    }),
  })
  const propose = (request: Call): ResponseTurn => ({
    calls: [
      request,
      call('reply', { text: tr('Review the proposed change. It only takes effect if you approve it.') }),
    ],
  })
  const agent =
    /^(?:\/agent\s+)?(enable|disable|restart|on|off|turn on|turn off)\s+(?:agent\s+)?(.+)$/i.exec(command)
  const toggle = /^turn\s+(?:agent\s+)?(.+?)\s+(on|off)$/i.exec(command)
  if (agent || toggle) {
    const target = worker(board.team, agent?.[2] ?? toggle![1])
    const verb = (agent?.[1] ?? toggle![2]).toLowerCase()
    const action = verb.endsWith('on') ? 'enable' : verb.endsWith('off') ? 'disable' : verb
    if (!target || !!target.disabled !== (action === 'enable')) return invalid()
    if (
      action === 'restart' &&
      !board.tasks.some((t) => t.owner === target.id && (t.status === 'Running' || t.retryAt))
    ) {
      return {
        text: tr('There is no active task to restart for {id}. Retry failed work from the task board.', {
          id: target.id,
        }),
      }
    }
    return propose(call('manage_agent', { action, id: target.id }))
  }
  const task = /^(?:\/task\s+)?(withdraw|retry|reassign)\s+(?:task\s+)?(T\d+)(?:\s+(?:to\s+)?(.+))?$/i.exec(
    command,
  )
  if (task) {
    const action = task[1].toLowerCase()
    const id = task[2].toUpperCase()
    const entry = board.tasks.find((t) => t.id === id)
    if (!entry || entry.status === 'Done') return invalid()
    if (action === 'reassign') {
      const next = worker(board.team, task[3] ?? '')
      if (!next || next.disabled || next.id === entry.owner) return invalid()
      return propose(call('manage_task', { action, id, owner: next.id }))
    }
    if (task[3] || (action === 'retry') !== (entry.status === 'Failed' || !!entry.held)) return invalid()
    if (action === 'retry' && board.team.some((a) => a.id === entry.owner && a.disabled)) return invalid()
    return propose(call('manage_task', { action, id, owner: '' }))
  }
  const add = /^\/task\s+add\s+(T\d+)\s+(\S+)\s+([\s\S]+)$/i.exec(command)
  if (add) {
    const id = add[1].toUpperCase()
    const target = worker(board.team, add[2])
    const details = add[3].trim()
    if (!target || target.disabled || !board.tasks.some((t) => t.id === id) || details.length > 12000)
      return invalid()
    const title = details.split('\n')[0].trim().slice(0, 200)
    return propose(call('add_task', { id, owner: target.id, title, details }))
  }
  if (/^(?:\/|(?:withdraw|retry|reassign|restart|disable|enable|turn on|turn off)\b)/i.test(command))
    return invalid()
}

function guidance(board: MockBoard, tr: Translate) {
  const disabled = board.team.find(
    (a) => a.disabled && board.tasks.some((t) => t.owner === a.id && t.status !== 'Done'),
  )
  const failed = board.tasks.find((t) => t.status === 'Failed' || t.held)
  const retrying = board.tasks.find((t) => t.retryAt)
  const hints = []
  if (disabled)
    hints.push(
      tr('{id} is off. Use {command} or reassign its tasks.', {
        id: disabled.id,
        command: '/agent on ' + disabled.id,
      }),
    )
  if (failed) {
    hints.push(
      tr('Open {id} on the task board. Check for external changes before retrying or reassigning.', {
        id: failed.id,
      }),
    )
  }
  if (retrying) hints.push(tr('An automatic retry is scheduled for {id}.', { id: retrying.id }))
  return hints.length ? '\n' + hints.join('\n') : ''
}

function reportPath(files: string[], task: Task) {
  const used = new Set(files)
  const base = 'review-' + task.id
  let path = base + '.md'
  for (let suffix = 2; used.has(path); suffix++) path = base + '-' + suffix + '.md'
  return path
}

export function mockTurn(turn: Turn): ResponseTurn {
  const input = JSON.parse(turn.prompt)
  const brief = String(input.brief ?? input.question ?? '')
  const locale = language(brief, input.locale)
  const spanish = locale === 'en' && /\b(hola|crea(?:r|me)?|aplicaci[oó]n|c[oó]mo|estado)\b/i.test(brief)
  const tr = translator(messages, locale)
  if (
    input.question === tr(saveQuestion) &&
    input.contract?.includes('GET /api/items') &&
    input.contract.includes('PUT /api/items')
  )
    return { text: tr(saveAdvice) }
  if (input.question)
    return {
      text: tr('Check that both sides use the agreed JSON list format.') + ' ' + (input.contract ?? ''),
    }
  if (!turn.mcp.token) return { text: 'AGREE' }
  const s = input.board as MockBoard
  const t = s.tasks.find((o) => o.id === input.taskId)
  if (!t && !brief.trim() && !input.attachments?.length) {
    // The offline model can show imported instructions without inventing a build.
    const instructions = input.extensions?.selected?.instructions
    return {
      text:
        instructions?.slice(0, 24000) ||
        tr('I can build a task list, habit tracker, notes app or expense tracker in mock mode.'),
    }
  }
  if (!t) {
    const operation = controlRequest(brief, s, tr)
    if (operation) return operation
    if (discussingTeam(brief)) return { text: teamDigest(s, tr) }
  }
  const workers = s.team.filter((a) => a.id !== 'A' && !a.disabled)
  const build = site(brief, t?.id ?? 'demo', locale, tr)
  if (!t) {
    const done = s.tasks.filter((t) => t.status === 'Done').length
    const greeting =
      /^(hi|hello|hey|halo|hola|hai|你好|您好|สวัสดี(?:ครับ|ค่ะ)?|bonjour|salut|selamat (?:pagi|siang|petang|malam))[!！. ]*$/i
    const question =
      /[?？]|^(how|why|what|can you tell|status|progress|update|apa|bagaimana|progres|kemajuan|estado|进度|目前|现在|请问|项目进展|ความคืบหน้า|ตอนนี้|งานถึงไหน|où en|avancement|progrès|comment|quel)/i
    const request = /build|make|develop|create|buat|bina|crea|创建|做一个|开发|สร้าง|crée|construis/i
    if (
      input.attachments?.length &&
      !request.test(brief) &&
      !/^(status|progress|update|progres|kemajuan|进度|ความคืบหน้า|avancement)/i.test(brief)
    )
      return {
        text: tr(
          'I received your attachments. Describe what you want to build, or connect a compatible model to analyze them.',
        ),
      }
    if (
      greeting.test(brief) ||
      (question.test(brief) && !request.test(brief)) ||
      /^(?:why|what happened|what went wrong|status|progress|how is|how are)\b/i.test(brief)
    ) {
      const status = spanish
        ? done + ' / ' + s.tasks.length + ' tareas verificadas.'
        : tr('{done} / {total} tasks verified.', { done, total: s.tasks.length })
      const intro = spanish
        ? 'En modo de prueba puedo crear una lista de tareas, de hábitos, de notas o de gastos.'
        : tr('I can build a task list, habit tracker, notes app or expense tracker in mock mode.')
      return {
        text:
          status +
          ' ' +
          (s.tasks.length
            ? s.tasks
                .slice(-5)
                .map((task) => task.id + ' · ' + task.title + ' · ' + tr(task.status))
                .join('\n')
            : intro) +
          guidance(s, tr),
      }
    }
    if (!workers.length) {
      const off = s.team.find((a) => a.disabled)
      return {
        text: off
          ? tr('{id} is off. Use {command} or reassign its tasks.', {
              id: off.id,
              command: '/agent on ' + off.id,
            })
          : tr('Add a worker in Settings to start.'),
      }
    }
    const tasks = [
      {
        owner: workers[0].id,
        title: tr('Build the {name} interface', {
          name: locale === 'en' ? build.title.toLowerCase() : build.title,
        }),
        details: tr('Create a responsive index.html with an interactive list and an offline preview.'),
        dependencies: [],
      },
      {
        owner: (workers[1] ?? workers[0]).id,
        title: tr('Implement the items API'),
        details: tr('Create the Node.js service in app.mjs with GET and PUT endpoints.'),
        dependencies: [],
      },
      ...workers.slice(2).map((a) => ({
        owner: a.id,
        title: tr('Review by {role}', {
          role: a.role === 'Integration tester' ? tr(a.role) : a.role.slice(0, 100),
        }),
        details: tr('Check the integration against the API contract. Write a review report.'),
        dependencies: [0, 1],
      })),
      {
        owner: workers[0].id,
        title: tr('Check integration and write run guide'),
        details: tr('Confirm the client and server use matching routes and create README.md.'),
        dependencies: [0, 1],
      },
    ]
    const text = spanish
      ? 'He dividido el proyecto de prueba en ' +
        tasks.length +
        ' tareas. El equipo acordará la API antes de crear la interfaz y el servicio.'
      : tr(
          'I’ve split the mock build into {count} tasks. The team will agree on the API first, then build the interface and service. You can follow each task on the board.',
          { count: tasks.length },
        )
    return {
      calls: [
        call('plan', {
          contract: tr(
            'GET /api/items returns {schema}. PUT /api/items replaces the list with a JSON array of this shape and returns the updated list. Errors return HTTP 400.',
            { schema: '[{item: string, done: boolean, price?: string}]' },
          ),
          tasks,
        }),
        call('reply', { text }),
      ],
    }
  }
  const history: string[] = input.history
  const batch = s.tasks.filter((o) => o.batch === t.batch && !o.followUp)
  // A standalone assignment has no scripted app plan. Give it a distinct
  // report so a new task can never overwrite a previous demo's index.html.
  if (t.followUp || batch.length === 1) {
    const label = tr(t.followUp ? 'Follow-up report' : 'Task')
    const path = reportPath(input.localFiles, t)
    const report = [
      '# ' + label + ' · ' + t.id,
      escape(
        !t.followUp && input.details && input.details !== t.title
          ? t.title + '\n' + input.details
          : (input.details ?? t.title),
      )
        .split('\n')
        .map((line: string) => '    ' + line)
        .join('\n'),
      tr('Mock mode records the request and its context. Use a connected model for custom implementation.'),
      tr('API contract') + '\n\n' + escape(input.contract),
      tr('Project files') + '\n\n' + input.localFiles.map((file: string) => '- ' + escape(file)).join('\n'),
    ].join('\n\n')
    return {
      calls: [write(path, report + '\n'), call('finish', { summary: label + ' · ' + path })],
    }
  }
  const index = batch.indexOf(t)
  if (!history.some((p) => p.startsWith('notes →'))) {
    const calls = [call('notes', { text: tr('Preparing {title}', { title: t.title }) })]
    const peer = s.team.find((agent) => agent.id === batch[1 - index]?.owner)
    if (peer && peer.id !== t.owner && !peer.disabled) {
      // A scripted demo must never open a paid consultation on another adapter.
      if (index === 0 && peer.mock) calls.push(call('ask_help', { to: peer.id, text: tr(saveQuestion) }))
      else if (!peer.mock)
        calls.push(
          call('message', {
            to: peer.id,
            text: tr(
              index
                ? 'GET and PUT /api/items will return the current item list.'
                : 'I’ll use the agreed item list shape in the client.',
            ),
          }),
        )
    }
    if (index >= 2) calls.push(...['app.mjs', 'index.html'].map((path) => call('read_file', { path })))
    return { calls }
  }
  const calls: Call[] = []
  if (index === 0) {
    // Use only the current attempt's answer. A handoff from another build
    // cannot override the contract or contribute executable code.
    if (history.includes('ask_help → ' + JSON.stringify(tr(saveAdvice)))) {
      if (!build.html.includes("fetch('/api/items',{method:'PUT',body:JSON.stringify(items)})"))
        throw Error('Routes do not match')
      calls.push(
        call('notes', {
          text: tr(
            'Checked the client against the API reply. It saves the whole list with PUT /api/items.',
          ),
        }),
      )
    }
    calls.push(write('index.html', build.html))
  } else if (index === 1) calls.push(write('app.mjs', build.server))
  else {
    const ok = ['app.mjs', 'index.html'].every((p) =>
      history.some(
        (line) =>
          line.startsWith('read_file ' + p + ' →') && line.includes('/api/items') && line.includes('PUT'),
      ),
    )
    if (!ok) throw Error('Routes do not match')
    if (index === batch.length - 1) {
      calls.push(
        write(
          'README.md',
          '# ' +
            build.title +
            '\n\n' +
            tr(
              'Run {cmd} and visit {url}. Data lives in memory until the server stops. The offline preview uses its own temporary list.',
              { cmd: '`node app.mjs`', url: 'http://127.0.0.1:4040' },
            ) +
            '\n\n' +
            t.id +
            ' · ' +
            escape(brief) +
            '\n',
        ),
      )
      if (
        /shell|command|run tests|approval|jalankan (?:tes|ujian)|รันการทดสอบ|运行测试|lance les tests|exécute les tests/i.test(
          brief,
        )
      )
        calls.push(call('run_tests', { command: 'node --check app.mjs' }))
    } else
      calls.push(
        write(
          reportPath(input.localFiles, t),
          '# ' +
            tr('Integration review') +
            ' ' +
            t.id +
            '\n\n' +
            tr('Client and server both reference /api/items and PUT.') +
            '\n',
        ),
      )
  }
  calls.push(call('finish', { summary: tr('Completed') + ' · ' + t.title }))
  return { calls }
}
export const mock: Adapter = {
  async run(turn) {
    await delay(turn.probe ? 80 : turn.mcp.coordinator ? 350 : turn.mcp.token ? 1100 : 600, undefined, {
      signal: turn.signal,
    })
    return { ...(turn.probe ? { text: 'OK' } : mockTurn(turn)), usage: { input: 0, output: 0, cost: 0 } }
  },
}
