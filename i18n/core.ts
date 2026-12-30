export const locales = ['en', 'id', 'th', 'zh-CN', 'fr', 'ms'] as const
export type Locale = (typeof locales)[number]
export const languages: Record<Locale, string> = {
  en: 'English',
  id: 'Bahasa Indonesia',
  th: 'ไทย',
  'zh-CN': '简体中文',
  fr: 'Français',
  ms: 'Bahasa Melayu',
}
export const regions: Record<Locale, string> = {
  en: 'en-US',
  id: 'id-ID',
  th: 'th-TH',
  'zh-CN': 'zh-CN',
  fr: 'fr-FR',
  ms: 'ms-MY',
}
export type Catalog = Record<string, readonly [id: string, th: string, zh: string, fr: string, ms: string]>
export type Parameters = Record<string, string | number>
export type Translate = (key: string, params?: Parameters) => string

export function preferredLocale(saved: string | null, preferences: readonly string[]): Locale {
  if (saved && Object.hasOwn(languages, saved)) return saved as Locale
  for (const tag of preferences) {
    const language = tag.toLowerCase().split(/[-_]/)[0]
    if (language === 'zh' || language === 'cmn') return 'zh-CN'
    if (language === 'in') return 'id'
    const supported = locales.find((s) => s === language)
    if (supported) return supported
  }
  return 'en'
}
export function translator(catalog: Catalog, locale: Locale): Translate {
  const index = locales.indexOf(locale) - 1
  const format = new Intl.NumberFormat(regions[locale])
  return (key, params = {}) => {
    const value = (index >= 0 && Object.hasOwn(catalog, key) ? catalog[key][index] : key) ?? key
    return value.replace(/\{(\w+)\}/g, (match, name: string) => {
      if (!Object.hasOwn(params, name)) return match
      const input = params[name]
      return typeof input === 'number' ? format.format(input) : input
    })
  }
}
