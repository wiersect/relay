import { useEffect, useRef, useState } from 'react'
import {
  Activity,
  ArrowDownLeft,
  ArrowUpRight,
  CircleDollarSign,
  Database,
  LoaderCircle,
  Network,
} from 'lucide-react'
import type { Board } from '../../engine/types'
import { periods, type Period, type Report } from '../../engine/analytics'
import { useI18n } from '../i18n'
import { workspaceFetch } from '../session'
import { Charts } from './Charts'
import { ProviderMap } from './ProviderMap'
import { Breakdown, History, Recent, type Filters } from './Requests'
import './usage.css'

const names: Record<Period, string> = {
  today: 'Today',
  '24h': '24h',
  '7d': '7D',
  '30d': '30D',
  '60d': '60D',
  all: 'All',
}

function useReport(query: string, revision = 0) {
  const [data, set] = useState<{ query: string; report: Report }>()
  const [failed, fail] = useState(false)
  const [retry, refresh] = useState(0)
  const last = useRef(0)
  const previous = useRef('')
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    async function load() {
      last.current = Date.now()
      previous.current = query
      try {
        const response = await workspaceFetch('/api/analytics?' + query, { signal })
        if (!response.ok) throw Error()
        const report: Report = await response.json()
        if (!signal.aborted) {
          fail(false)
          set({ query, report })
        }
      } catch {
        if (!signal.aborted) fail(true)
      }
    }
    // Coalesce bursts of worker events. Refresh quiet workspaces as time windows slide.
    const wait = query === previous.current ? Math.max(0, last.current + 1000 - Date.now()) : 0
    const timer = window.setTimeout(load, wait)
    const tick = window.setInterval(load, 30000)
    return () => {
      clearTimeout(timer)
      clearInterval(tick)
      controller.abort()
    }
  }, [query, revision, retry])
  return {
    report: data?.query === query ? data.report : undefined,
    failed,
    retry: () => refresh((n) => n + 1),
  }
}

function Metrics({ report }: { report: Report }) {
  const { t, money, number } = useI18n()
  const { requests, input, cached, output, cost, cacheReports, estimates } = report.filtered
  const cards = [
    ['Total requests', number(requests), Activity, 'blue', ''],
    ['Total input tokens', number(input), ArrowDownLeft, 'orange', estimates ? t('Estimated usage') : ''],
    [
      'Cached tokens',
      cached == null ? '—' : number(cached),
      Database,
      'sky',
      cacheReports
        ? cacheReports < requests
          ? t('Reported for {count} of {total}', { count: cacheReports, total: requests })
          : t('Included in input')
        : t('Not reported'),
    ],
    ['Output tokens', number(output), ArrowUpRight, 'green', ''],
    [
      'Est. cost',
      cost > 0 && cost < 0.00001 ? '<' + money(0.00001) : money(cost),
      CircleDollarSign,
      'gold',
      t('Estimated in USD'),
    ],
  ] as const
  return (
    <div className="ua-stats">
      {cards.map(([title, value, Icon, tone, hint]) => (
        <div key={title} className={'panel ua-stat ua-' + tone}>
          <div>
            <Icon aria-hidden />
            {t(title)}
          </div>
          <b title={value}>{value}</b>
          {hint && <small>{hint}</small>}
        </div>
      ))}
    </div>
  )
}

export function Analytics({ board }: { board: Board }) {
  const { t } = useI18n()
  const [period, range] = useState<Period>('7d')
  const [details, tab] = useState(false)
  const [filters, filter] = useState<Filters>({})
  const [page, go] = useState(1)
  const viewport = useRef<HTMLDivElement>(null)
  const params = new URLSearchParams({ period })
  if (details) {
    for (const [field, value] of Object.entries(filters)) if (value !== undefined) params.set(field, value)
    params.set('page', String(page))
  }
  const { report, failed, retry } = useReport(params.toString(), board.requestRevision)
  function open(next: Filters) {
    filter(next)
    go(1)
    tab(true)
    viewport.current?.scrollTo({ top: 0 })
  }
  return (
    <div className="ua-viewport" ref={viewport}>
      <div className="ua-dashboard">
        <div className="ua-toolbar">
          <div className="ua-pills ua-views" role="group" aria-label={t('Usage & Analytics')}>
            <button aria-pressed={!details} onClick={() => tab(false)}>
              {t('Overview')}
            </button>
            <button aria-pressed={details} onClick={() => open({})}>
              {t('Details')}
            </button>
          </div>
          <div className="ua-pills ua-period" role="group" aria-label={t('Time range')}>
            {periods.map((p) => (
              <button
                key={p}
                aria-pressed={period === p}
                onClick={() => {
                  range(p)
                  go(1)
                }}
              >
                {t(names[p])}
              </button>
            ))}
          </div>
        </div>
        {failed && (
          <div className="panel ua-failed" role="alert">
            {t('Couldn’t load usage.')}{' '}
            <button className="btn" onClick={retry}>
              {t('Try again')}
            </button>
          </div>
        )}
        {!report ? (
          !failed && (
            <div className="empty">
              <LoaderCircle className="animate-spin" aria-label={t('Usage & Analytics')} />
            </div>
          )
        ) : (
          <>
            <Metrics report={report} />
            {details ? (
              <History report={report} filters={filters} open={open} go={go} board={board} />
            ) : (
              <>
                <div className="ua-overview">
                  <section className="panel ua-network">
                    <div className="ua-heading">
                      <h2>
                        <Network className="accent" />
                        {t('Provider network')}
                      </h2>
                    </div>
                    <ProviderMap
                      board={board}
                      providers={report.providers}
                      choose={(provider, agent) => open({ provider, agent })}
                    />
                  </section>
                  <Recent report={report} open={open} />
                </div>
                <Charts report={report} />
                <Breakdown report={report} open={open} />
              </>
            )}
            <p className="ua-foot">
              {t(
                'Each request is one model or CLI call, including connection tests. Cached tokens are part of input. Costs use reported totals or configured prices.',
              )}
            </p>
          </>
        )}
      </div>
    </div>
  )
}
