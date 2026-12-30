import { Globe2, ChevronDown } from 'lucide-react'
import { useI18n } from './i18n'
import { languages, locales, type Locale } from '../i18n/core'
export function LanguagePicker({ full = false }: { full?: boolean }) {
  const { locale, setLocale, t } = useI18n()
  return (
    <label
      className={full ? 'language full btn' : 'language'}
      title={t('Language') + ' · ' + languages[locale]}
    >
      <Globe2 />
      <span aria-hidden>
        {full ? languages[locale] : locale === 'zh-CN' ? '简中' : locale.toUpperCase()}
      </span>
      <ChevronDown />
      <select
        aria-label={t('Language')}
        value={locale}
        onChange={(e) => setLocale(e.currentTarget.value as Locale)}
      >
        {locales.map((code) => (
          <option key={code} lang={code} value={code}>
            {languages[code]}
          </option>
        ))}
      </select>
    </label>
  )
}
