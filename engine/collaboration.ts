import { translator, type Catalog } from '../i18n/core.ts'
import type { Job, State } from './storage.ts'
import type { Task } from './types.ts'

const notices = {
  'Verified {id}. Files for {next} · {files}': [
    '{id} terverifikasi. Berkas untuk {next} · {files}',
    'ตรวจสอบ {id} แล้ว ไฟล์สำหรับ {next} · {files}',
    '{id} 已通过验证。供 {next} 使用的文件 · {files}',
    '{id} validée. Fichiers pour {next} · {files}',
    '{id} disahkan. Fail untuk {next} · {files}',
  ],
  'Verification failed for {id}. What should I change?': [
    'Verifikasi {id} gagal. Apa yang perlu saya ubah?',
    'ตรวจสอบ {id} ไม่ผ่าน ฉันควรแก้อะไรบ้าง',
    '{id} 验证失败。应该怎么修改？',
    'La vérification de {id} a échoué. Que dois-je modifier ?',
    'Pengesahan {id} gagal. Apa yang perlu saya ubah?',
  ],
  'One repair scheduled within the remaining budget.': [
    'Satu perbaikan dijadwalkan sesuai sisa anggaran.',
    'กำหนดให้แก้ไขหนึ่งครั้งภายในงบประมาณที่เหลือ',
    '已安排在剩余预算内修复一次。',
    'Une correction est prévue dans la limite du budget restant.',
    'Satu pembaikan dijadualkan mengikut baki bajet.',
  ],
  'No answer available. Continue independently or ask another worker.': [
    'Jawaban tidak tersedia. Lanjutkan sendiri atau tanyakan ke agen lain.',
    'ไม่มีคำตอบ ให้ดำเนินการต่อเองหรือสอบถามเอเจนต์อื่น',
    '未收到答复。请独立继续或咨询其他智能体。',
    'Pas de réponse. Continuez seul ou consultez un autre agent.',
    'Tiada jawapan. Teruskan sendiri atau tanya ejen lain.',
  ],
} satisfies Catalog

export function teamText(s: State, batch: string) {
  return translator(notices, s.chat.find((m) => m.id === batch)?.locale ?? 'en')
}

// Route only verified dependencies. Build the handoff at pickup so it also
// reaches a newly assigned owner and late follow-ups, without polling a model.
export function handoffs(s: State, task: Task) {
  const tr = teamText(s, task.batch)
  const deps = new Set(task.dependencies)
  return s.tasks
    .filter(
      (t) => deps.has(t.id) && t.batch === task.batch && t.status === 'Done' && t.owner !== task.owner,
    )
    .map((t) => {
      const files = t.files.slice(0, 12).join(', ') + (t.files.length > 12 ? ' …' : '')
      const title = tr('Verified {id}. Files for {next} · {files}', { id: t.id, next: task.id, files })
      return {
        from: t.owner,
        id: t.id,
        text: [title, t.progress.at(-1)].filter(Boolean).join('\n').slice(0, 4000),
      }
    })
}

// Reserve at least one model turn, a write and a submission. Help is optional
// and uses an additional step from the same attempt.
export function mayRepair(s: State, job: Job, error: string) {
  return (
    !!s.autoRepair &&
    !job.repair &&
    !job.commandRan &&
    !job.issued &&
    !job.external &&
    !job.shell &&
    !job.tested &&
    !job.queue.some((c) => c.name === 'shell' || c.name === 'run_tests' || c.name === 'mcp_call') &&
    job.steps + 3 <= s.limits.maxSteps &&
    job.cost < s.limits.maxCost &&
    !/approved build or test|no project changes|no built-in check/i.test(error)
  )
}

export function reviewer(s: State, task: Task, j: Job) {
  if (j.steps + 4 > s.limits.maxSteps || j.cost >= s.limits.maxCost) return
  const peers = new Set(
    s.tasks
      .filter(
        (t) =>
          t.batch === task.batch &&
          t.owner !== task.owner &&
          !t.held &&
          t.status !== 'Failed' &&
          (t.status === 'Done' || s.jobs[t.id]?.agreed),
      )
      .map((t) => t.owner),
  )
  const canHelp = s.agents.filter((a) => a.id !== 'A' && !a.disabled && peers.has(a.id))
  return canHelp.find((a) => /review|test|quality|\bqa\b/i.test(a.role)) ?? canHelp[0]
}
