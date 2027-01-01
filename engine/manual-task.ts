import { randomUUID } from 'node:crypto'
import { locales, translator, type Catalog, type Locale } from '../i18n/core.ts'
import type { Engine } from './engine.ts'
import { preparePlan, string } from './planning.ts'
import { note } from './recovery.ts'
import { job } from './storage.ts'

const defaultContract = 'Keep existing interfaces compatible. Deliver a verifiable change for this task.'
const assigned = 'Assigned {id} to {name}. You can track it on the task board.'
const notices = {
  [assigned]: [
    '{id} ditugaskan kepada {name}. Pantau perkembangannya di papan tugas.',
    'มอบหมาย {id} ให้ {name} แล้ว ติดตามได้ที่กระดานงาน',
    '已将 {id} 分配给 {name}。你可以在任务看板上跟踪进度。',
    'La tâche {id} a été attribuée à {name}. Suivez sa progression sur le tableau des tâches.',
    '{id} diberikan kepada {name}. Ikuti perkembangannya di papan tugas.',
  ],
  [defaultContract]: [
    'Jaga kompatibilitas antarmuka yang ada. Buat perubahan yang dapat diverifikasi untuk tugas ini.',
    'รักษาความเข้ากันได้ของอินเทอร์เฟซเดิม และส่งการเปลี่ยนแปลงที่ตรวจสอบได้สำหรับงานนี้',
    '保持现有接口的兼容性。为此任务提交可验证的更改。',
    'Préservez la compatibilité des interfaces existantes. Livrez une modification vérifiable pour cette tâche.',
    'Kekalkan keserasian antara muka sedia ada. Hasilkan perubahan yang boleh disahkan untuk tugas ini.',
  ],
} satisfies Catalog

// A direct assignment has its own contract review and budget. Keep the source
// brief and acknowledgment together so a restart cannot dispatch it to Atlas.
export function createTask(engine: Engine, data: Record<string, unknown>) {
  if (engine.closed) throw Error('Engine closed')
  const s = engine.s
  const locale = (data.locale === undefined ? 'en' : data.locale) as Locale
  if (!locales.includes(locale)) throw Error('Unsupported chat locale')
  const t = translator(notices, locale)
  const field = (value: unknown, max: number, optional = false) => {
    if (value === undefined && optional) return ''
    const text = string(value, max, optional).trim()
    if (engine.store.clean(text) !== text) throw Error('Only enter a key in the API key field')
    return text
  }
  const title = field(data.title, 200)
  const details = field(data.details, 12000, true)
  const contract = field(data.contract, 32000, true) || t(defaultContract)
  const dependencies = data.dependencies === undefined ? [] : data.dependencies
  const existing = new Set(s.tasks.map((task) => task.id))
  if (
    !Array.isArray(dependencies) ||
    dependencies.length > existing.size ||
    dependencies.some((id) => !existing.has(id)) ||
    new Set(dependencies).size !== dependencies.length
  )
    throw Error('Choose distinct tasks from this board as dependencies.')

  const batch = randomUUID()
  const {
    tasks: [task],
  } = preparePlan(
    { contract, tasks: [{ title, details: details || title, owner: data.owner }] },
    batch,
    s.tasks.length,
    s.agents,
  )
  // Only earlier tasks are accepted. No edge to the new task can exist yet.
  task.dependencies = [...dependencies]
  note(task, 'Awaiting API contract agreement')
  const text = engine.store.clean(t(assigned, { id: task.id, name: engine.getAgent(task.owner).name }))
  const before = { tasks: s.tasks, jobs: s.jobs, chat: s.chat, logs: s.logs }
  const revision = engine.store.state.revision
  try {
    s.tasks = [...s.tasks, task]
    s.jobs = { ...s.jobs, [task.id]: job() }
    s.chat = [
      ...s.chat,
      { id: batch, from: 'user', locale, direct: true, at: task.created, text: title },
      { id: randomUUID(), from: 'A', replyTo: batch, direct: true, at: task.created, text },
    ]
    engine.log('A', text, task.id)
    engine.store.save()
  } catch (error) {
    engine.store.state.revision = revision
    Object.assign(s, before)
    throw error
  }
  engine.emit('change')
  engine.tick()
  return task
}
