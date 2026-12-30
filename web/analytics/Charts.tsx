import { useId, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from 'react'
import { ChartColumn, ChartNoAxesGantt, ChartSpline, ChevronLeft, ChevronRight } from 'lucide-react'
import type { Report } from '../../engine/analytics'
import { regions } from '../../i18n/core'
import { useI18n } from '../i18n'
import './charts.css'

type Metric = 'Tokens' | 'Requests' | 'Cost'
type Counts = { input: number; output: number; requests: number; cost: number }
type Row = Report['providers'][number]
const colors = ['#6068df', '#16ab96', '#e59929', '#eb6658', '#9664dd', '#359ed3', '#da65a7', '#93ac38']
function value(row: Counts, metric: Metric) {
  // Cached input is already included in the input count.
  if (metric === 'Tokens') return row.input + row.output
  return metric === 'Cost' ? row.cost : row.requests
}

function useSize() {
  const ref = useRef<HTMLDivElement>(null)
  const [width, set] = useState(0)
  useLayoutEffect(() => {
    const element = ref.current!
    const observer = new ResizeObserver(([entry]) => set(Math.floor(entry.contentRect.width)))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  return { ref, width }
}

function useMetrics(data: Counts[]) {
  const { locale, number } = useI18n()
  const [chosen, change] = useState<Metric>()
  // The offline demo has requests but consumes no tokens. An explicit choice always wins.
  const metric =
    chosen ??
    (data.some((row) => row.requests) && !data.some((row) => row.input + row.output)
      ? 'Requests'
      : 'Tokens')
  const { compact, exact } = useMemo(() => {
    const currency = { style: 'currency', currency: 'USD', currencyDisplay: 'narrowSymbol' } as const
    const format = new Intl.NumberFormat(regions[locale], {
      notation: 'compact',
      maximumSignificantDigits: 3,
      ...(metric === 'Cost' ? currency : {}),
    }).format
    if (metric !== 'Cost') return { compact: format, exact: number }
    // A test or a single turn may cost much less than one cent.
    const precise = new Intl.NumberFormat(regions[locale], {
      ...currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 8,
    }).format
    const compact = (n: number) => (n && n < 1e-6 ? '$' + n.toExponential(1) : format(n))
    const exact = (n: number) => (n && n < 1e-8 ? compact(n) : precise(n))
    return { compact, exact }
  }, [locale, metric, number])
  return { metric, change, compact, exact }
}

type Metrics = ReturnType<typeof useMetrics>
function Switch({
  title,
  metric,
  change,
  cost,
}: Pick<Metrics, 'metric' | 'change'> & { title: string; cost?: boolean }) {
  const { t } = useI18n()
  const choices: Metric[] = cost ? ['Tokens', 'Requests', 'Cost'] : ['Tokens', 'Requests']
  return (
    <div role="group" aria-label={title} className="rc-options">
      {choices.map((key) => (
        <button key={key} type="button" aria-pressed={metric === key} onClick={() => change(key)}>
          {t(key)}
        </button>
      ))}
    </div>
  )
}

// Use round boundaries and integral ticks for counts, even on a one-request chart.
function scale(peak: number, ticks: number, cost = false) {
  const raw = (peak || (cost ? 1 : ticks)) / ticks
  const base = Math.pow(10, Math.floor(Math.log10(raw)))
  const step =
    [1, 2, 2.5, 5, 10].map((n) => n * base).find((n) => n >= raw && (cost || Number.isInteger(n))) ?? 1
  const count = Math.max(1, Math.ceil(peak / step - 1e-9) || ticks)
  const max = count * step
  return { max, ticks: Array.from({ length: count + 1 }, (_, i) => i * step) }
}
type Scale = ReturnType<typeof scale>

function Grid({
  axis,
  compact,
  horizontal,
}: {
  axis: Scale
  compact: Metrics['compact']
  horizontal?: boolean
}) {
  return (
    <div className={horizontal ? 'rc-grid rc-grid-x' : 'rc-grid'} aria-hidden>
      {axis.ticks.map((n, index) => {
        const pos = (100 * index) / (axis.ticks.length - 1) + '%'
        return (
          <span key={index} style={horizontal ? { left: pos } : { bottom: pos }}>
            <span>{compact(n)}</span>
          </span>
        )
      })}
    </div>
  )
}

// Cubic Hermite interpolation with bounded slopes. A spike never overshoots its
// measured value, and runs of zero requests stay exactly on the baseline.
function linePath(values: number[]) {
  if (!values.length) return ''
  const slopes = values.map((y, i) => {
    const before = y - values[i - 1],
      after = values[i + 1] - y
    return before * after > 0 ? (2 * before * after) / (before + after) : 0
  })
  let path = 'M0 ' + values[0]
  for (let i = 1; i < values.length; i++) {
    path += `C${i - 2 / 3} ${values[i - 1] + slopes[i - 1] / 3} ${i - 1 / 3} ${values[i] - slopes[i] / 3} ${i} ${values[i]}`
  }
  return path
}

function Empty() {
  const { t } = useI18n()
  return (
    <div className="rc-empty">
      <span>{t('No requests in this period')}</span>
    </div>
  )
}

function Timeline({ report }: { report: Report }) {
  const { series, unit } = report
  const { t, locale, number } = useI18n()
  const options = useMetrics(series)
  const { metric, exact, compact } = options
  const { ref, width } = useSize()
  const id = useId()
  const [hover, set] = useState<number>()
  const last = series.length - 1
  const index = Math.min(hover ?? last, last)
  const point = series[index]
  const title = t('Usage over time')
  const active = report.totals.requests > 0
  const { axis, heights, path } = useMemo(() => {
    const peak = series.reduce((high, p) => Math.max(high, value(p, metric)), 0)
    const axis = scale(peak, 4, metric === 'Cost')
    const heights = series.map((p) => 100 - (value(p, metric) / axis.max) * 100)
    return { axis, heights, path: linePath(heights) }
  }, [metric, series])
  const date = useMemo(
    () =>
      new Intl.DateTimeFormat(
        regions[locale],
        unit === 'hour'
          ? { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }
          : unit === 'month'
            ? { month: 'short', year: '2-digit' }
            : { day: 'numeric', month: 'short' },
      ),
    [locale, unit],
  )
  const detail = useMemo(
    () =>
      new Intl.DateTimeFormat(regions[locale], {
        year: 'numeric',
        month: 'short',
        ...(unit !== 'month' && { day: 'numeric' }),
        ...(unit === 'hour' && { hour: '2-digit', minute: '2-digit' }),
      }),
    [locale, unit],
  )
  const position = (i: number) => (last > 0 ? (i / last) * 100 : 50)
  const labels = Math.min(series.length, 1 + Math.max(1, Math.floor(width / 84)))
  function select(event: PointerEvent<HTMLDivElement>) {
    const bounds = event.currentTarget.getBoundingClientRect()
    const x = Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width))
    set(Math.round(x * last))
  }
  return (
    <section className="panel rc-chart">
      <div className="rc-header">
        <h2>
          <ChartSpline />
          {title}
        </h2>
        <Switch title={title} {...options} cost />
      </div>
      <div ref={ref} className={'rc-time' + (metric === 'Cost' ? ' rc-money' : '')}>
        <Grid axis={axis} compact={compact} />
        {Array.from({ length: labels }, (_, tick) => {
          const i = labels === 1 ? 0 : Math.round((last * tick) / (labels - 1))
          return (
            <span
              className={i === last && last > 0 ? 'rc-date rc-final-date' : 'rc-date'}
              key={i}
              style={{ left: position(i) + '%' }}
              aria-hidden
            >
              <span>{date.format(series[i].at)}</span>
            </span>
          )
        })}
        {active && point ? (
          <>
            {last > 0 ? (
              <svg className="rc-trend" viewBox={`0 0 ${last} 100`} preserveAspectRatio="none" aria-hidden>
                <defs>
                  <linearGradient id={id} x2="0" y2="1">
                    <stop stopColor="currentColor" stopOpacity=".22" />
                    <stop offset="1" stopColor="currentColor" stopOpacity=".015" />
                  </linearGradient>
                </defs>
                <path d={path + ` L${last} 100 L0 100 Z`} fill={`url(#${id})`} />
                <path
                  d={path}
                  stroke="currentColor"
                  vectorEffect="non-scaling-stroke"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  fill="none"
                />
              </svg>
            ) : (
              <i className="rc-dot" style={{ left: '50%', top: heights[0] + '%' }} />
            )}
            <div
              className="rc-select"
              role="slider"
              tabIndex={0}
              aria-label={title + ' · ' + t(metric)}
              aria-valuemin={0}
              aria-valuemax={last}
              aria-valuenow={index}
              aria-valuetext={detail.format(point.at) + ' · ' + exact(value(point, metric))}
              onPointerDown={select}
              onPointerMove={select}
              onPointerLeave={(e) => {
                if (e.pointerType !== 'touch') set(undefined)
              }}
              onFocus={() => set((i) => i ?? last)}
              onBlur={() => set(undefined)}
              onKeyDown={(e) => {
                const target = new Map([
                  ['Home', 0],
                  ['End', last],
                  ['ArrowLeft', index - 1],
                  ['ArrowDown', index - 1],
                  ['ArrowRight', index + 1],
                  ['ArrowUp', index + 1],
                ])
                if (e.key === 'Escape') return set(undefined)
                const next = target.get(e.key)
                if (next === undefined) return
                e.preventDefault()
                set(Math.max(0, Math.min(last, next)))
              }}
            />
            {hover !== undefined && (
              <>
                <span className="rc-guide" style={{ left: position(index) + '%' }} />
                <i className="rc-dot" style={{ left: position(index) + '%', top: heights[index] + '%' }} />
                <div
                  className={'rc-tip rc-time-tip' + (heights[index] < 50 ? ' rc-below' : '')}
                  role="tooltip"
                  style={{ left: `clamp(0px, calc(${position(index)}% - 90px), max(0px, 100% - 180px))` }}
                >
                  <b>{detail.format(point.at)}</b>
                  <span>
                    {t(metric)} <strong>{exact(value(point, metric))}</strong>
                  </span>
                  {metric === 'Tokens' && (
                    <>
                      <span>
                        {t('Input')} <strong>{number(point.input)}</strong>
                      </span>
                      <span>
                        {t('Output')} <strong>{number(point.output)}</strong>
                      </span>
                    </>
                  )}
                </div>
              </>
            )}
          </>
        ) : (
          <Empty />
        )}
      </div>
    </section>
  )
}

function Ranking({ data, models = false }: { data: Row[]; models?: boolean }) {
  const { t, label, number } = useI18n()
  const options = useMetrics(data)
  const { metric, compact, exact } = options
  const title = t(models ? 'Top models' : 'By provider')
  const Icon = models ? ChartNoAxesGantt : ChartColumn
  const { ref, width } = useSize()
  const [offset, setOffset] = useState(0)
  const limit = models ? 5 : Math.min(8, Math.max(3, Math.floor(width / 76)))
  const sorted = useMemo(
    () =>
      data
        .filter((row) => row.requests)
        .sort((a, b) => value(b, metric) - value(a, metric) || b.requests - a.requests),
    [data, metric],
  )
  const start = offset < sorted.length ? Math.floor(offset / limit) * limit : 0
  const rows = sorted.slice(start, start + limit)
  const axis = scale(sorted.length ? value(sorted[0], metric) : 0, models && width < 340 ? 2 : 4)
  return (
    <section className="panel rc-chart">
      <div className="rc-header">
        <h2>
          <Icon />
          {title}
        </h2>
        <Switch
          title={title}
          metric={metric}
          change={(next) => {
            setOffset(0)
            options.change(next)
          }}
        />
      </div>
      <div ref={ref} className={'rc-bars ' + (models ? 'rc-models' : 'rc-providers')}>
        {!rows.length ? (
          <Empty />
        ) : (
          <>
            <Grid axis={axis} compact={compact} horizontal={models} />
            {rows.map((row, i) => {
              const name = models ? row.key || t('CLI default') : label(row.key)
              const amount = value(row, metric)
              const extent = (amount / axis.max) * 100 + '%'
              const pin = rows.length === 1 ? '50%' : (i / (rows.length - 1)) * 100 + '%'
              return (
                <div
                  key={row.key}
                  className="rc-entry"
                  tabIndex={0}
                  role="img"
                  aria-label={name + ' · ' + t(metric) + ' ' + exact(amount)}
                >
                  <span className="rc-name">{name}</span>
                  <span
                    className="rc-fill"
                    style={{
                      backgroundColor: colors[(start + i) % colors.length],
                      [models ? 'width' : 'height']: extent,
                    }}
                  >
                    <span>{compact(amount)}</span>
                  </span>
                  <div
                    className="rc-tip rc-bar-tip"
                    role="tooltip"
                    style={
                      models
                        ? i > 1
                          ? { bottom: '100%' }
                          : { top: '100%' }
                        : { left: pin, transform: 'translateX(-' + pin + ')' }
                    }
                  >
                    <b>{name}</b>
                    <span>
                      {t('Tokens')} <strong>{number(row.input + row.output)}</strong>
                    </span>
                    <span>
                      {t('Requests')} <strong>{number(row.requests)}</strong>
                    </span>
                  </div>
                </div>
              )
            })}
          </>
        )}
      </div>
      {!models && sorted.length > limit && (
        <div className="rc-pages">
          <button
            type="button"
            onClick={() => setOffset(start - limit)}
            disabled={!start}
            aria-label={t('Previous providers')}
          >
            <ChevronLeft />
          </button>
          {number(start + 1)}–{number(start + rows.length)} / {number(sorted.length)}
          <button
            type="button"
            onClick={() => setOffset(start + limit)}
            disabled={start + limit >= sorted.length}
            aria-label={t('Next providers')}
          >
            <ChevronRight />
          </button>
        </div>
      )}
    </section>
  )
}

export function Charts({ report }: { report: Report }) {
  return (
    <div className="rc-charts">
      <Timeline report={report} />
      <Ranking data={report.providers} />
      <Ranking data={report.models} models />
    </div>
  )
}
