import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import { locales, preferredLocale, translator, type Locale } from '../i18n/core.ts'
import { catalog } from '../web/i18n/catalog.ts'
import { localizeEvent } from '../web/i18n/events.ts'
import { demo } from '../providers/demo-locales.ts'
import { mockTurn } from '../providers/mock.ts'
import { Engine } from '../engine/engine.ts'
import type { Adapter } from '../engine/types.ts'

test('all translations have every locale and preserve substitution fields', () => {
  const fields = (value: string) => Array.from(value.matchAll(/\{(\w+)\}/g), (match) => match[1]).sort()
  for (const [key, values] of Object.entries({ ...catalog, ...demo })) {
    assert.equal(values.length, locales.length - 1, key)
    for (const value of values) {
      assert.ok(value.trim(), key)
      assert.deepEqual(fields(value), fields(key), key + ' → ' + value)
    }
  }
})

test('saved preference overrides regional browser language tags, with English fallback', () => {
  assert.equal(preferredLocale('ms', ['id-ID']), 'ms')
  assert.equal(preferredLocale('obsolete', ['nl', 'fr-CA']), 'fr')
  for (const [tag, expected] of Object.entries({
    'zh-Hans': 'zh-CN',
    'cmn-SG': 'zh-CN',
    'th-TH': 'th',
    'ms-MY': 'ms',
    id_ID: 'id',
    'de-DE': 'en',
  }))
    assert.equal(preferredLocale(null, [tag]), expected)
  const t = translator(catalog, 'fr')
  assert.equal(
    t('{count} tokens', { count: 5000 }),
    new Intl.NumberFormat('fr-FR').format(5000) + ' jetons',
  )
  assert.equal(localizeEvent(t, 'Wrote notes/用户.md'), t('Wrote {value}', { value: 'notes/用户.md' }))
  assert.equal(localizeEvent(t, 'Custom response 👋'), 'Custom response 👋')
  assert.equal(t('Untranslated text'), 'Untranslated text')
})

async function until(condition: () => boolean) {
  const deadline = Date.now() + 5000
  while (!condition()) {
    if (Date.now() > deadline) assert.fail('Timed out waiting for ' + condition)
    await delay(5)
  }
}

const habit = 'Build a daily habit tracker where I can add habits and check them off each day.'
const notes = 'Create a quick notes app for writing and organizing ideas.'
const expense = 'Build an expense tracker with a running total and a simple form to add expenses.'
const questions: Record<Locale, string> = {
  en: 'Progress?',
  id: 'Bagaimana progresnya?',
  th: 'ความคืบหน้าเป็นอย่างไร',
  'zh-CN': '进度如何？',
  fr: 'Où en est le projet ?',
  ms: 'Bagaimana kemajuan projek?',
}

for (const locale of locales) {
  test('mock Coordinator, verified examples and persisted conversation · ' + locale, async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'relay-locales-'))
    const adapter: Adapter = {
      async run(turn) {
        return mockTurn(turn)
      },
    }
    const tr = translator({ ...catalog, ...demo }, locale)
    let engine = new Engine(dir, { mock: adapter })
    t.after(() => {
      engine.close()
      rmSync(dir, { recursive: true, force: true })
    })
    assert.throws(() => engine.chat('invalid', 'xx' as Locale), /Unsupported chat locale/)
    assert.equal(engine.board().chat.length, 0)
    for (const [idea, title] of [
      [habit, 'Daily habits'],
      [notes, 'Quick notes'],
      [expense, 'My expenses'],
    ]) {
      const batch = engine.chat(tr(idea), locale)
      const tasks = () => engine.s.tasks.filter((t) => t.batch === batch)
      await until(() => tasks().length === 3 && tasks().every((t) => ['Done', 'Failed'].includes(t.status)))
      assert.deepEqual(
        tasks().map((t) => t.error ?? t.status),
        ['Done', 'Done', 'Done'],
      )
      assert.equal(tasks()[1].title, tr('Implement the items API'))
      assert.ok(engine.s.project['index.html'].includes('<html lang="' + locale + '">'))
      if (locale === 'th') {
        assert.match(engine.s.project['index.html'], /data:font\/woff2;base64,/)
        assert.match(engine.s.project['index.html'], /SIL OPEN FONT LICENSE/)
      }
      assert.ok(engine.s.project['index.html'].includes('<title>' + tr(title) + '</title>'))
      assert.ok(engine.s.project['README.md'].includes(tr(title)))
    }
    engine.close()
    engine = new Engine(dir, { mock: adapter })
    assert.equal(engine.board().chat[0].locale, locale)
    const id = engine.chat(questions[locale], locale)
    await until(() => engine.s.chat.some((m) => m.replyTo === id))
    assert.equal(engine.s.tasks.length, 9)
    assert.ok(
      engine.s.chat.at(-1)?.text.startsWith(tr('{done} / {total} tasks verified.', { done: 9, total: 9 })),
    )
  })
}

test('switching languages during work keeps the original locale after a restart', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'relay-switch-'))
  const seen = new Set<string>()
  const adapter: Adapter = {
    async run(turn) {
      const prompt = JSON.parse(turn.prompt)
      if (turn.agent.id !== 'A') seen.add(prompt.locale)
      return mockTurn(turn)
    },
  }
  let engine = new Engine(dir, { mock: adapter })
  t.after(() => {
    engine.close()
    rmSync(dir, { recursive: true, force: true })
  })
  engine.control('pause')
  engine.chat('Notes', 'fr')
  await until(() => engine.s.tasks.length === 3)
  const next = engine.chat(questions.th, 'th')
  await until(() => engine.s.chat.some((m) => m.replyTo === next))
  assert.match(engine.s.chat.at(-1)!.text, /ตรวจสอบแล้ว/)
  engine.close()
  engine = new Engine(dir, { mock: adapter })
  engine.control('resume')
  await until(() => engine.s.tasks.every((task) => task.status === 'Done'))
  assert.deepEqual([...seen], ['fr'])
  assert.match(engine.s.project['index.html'], /Notes rapides/)
})
