import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { preferredLocale, regions, translator, type Locale } from '../../i18n/core'
import { catalog } from './catalog'
import { localizeEvent } from './events'
import { labels } from '../api'

const storageKey = 'relay.language'
const roles = new Set(['Coordinator', 'Frontend developer', 'Backend developer', 'Integration tester'])
function i18n(locale: Locale, setLocale: (locale: Locale) => void) {
  const lang = regions[locale]
  const t = translator(catalog, locale)
  const number = new Intl.NumberFormat(lang, { maximumFractionDigits: 6 }).format
  const time = new Intl.DateTimeFormat(lang, { hour: '2-digit', minute: '2-digit' }).format
  const usd = (digits: number) =>
    new Intl.NumberFormat(lang, {
      style: 'currency',
      currency: 'USD',
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    }).format
  const regular = usd(2),
    small = usd(5)
  return {
    locale,
    setLocale,
    t,
    number,
    time,
    money: (n: number) => (n > 0 && n < 0.01 ? small : regular)(n),
    label: (provider: string) => (Object.hasOwn(labels, provider) ? t(labels[provider]) : provider),
    role: (role: string) => (roles.has(role) ? t(role) : role),
    event: (message: string) => localizeEvent(t, message),
  }
}
const Context = createContext<ReturnType<typeof i18n> | null>(null)
export function useI18n() {
  const value = useContext(Context)
  if (!value) throw Error('Missing locale provider')
  return value
}
export function LocaleProvider({ children }: { children: ReactNode }) {
  const [locale, update] = useState(() =>
    preferredLocale(localStorage.getItem(storageKey), navigator.languages),
  )
  const value = useMemo(
    () =>
      i18n(locale, (next) => {
        localStorage.setItem(storageKey, next)
        update(next)
      }),
    [locale],
  )
  useEffect(() => {
    document.documentElement.lang = locale
    document.title = 'Relay · ' + value.t('Agent workspace')
  }, [locale, value])
  return <Context.Provider value={value}>{children}</Context.Provider>
}
