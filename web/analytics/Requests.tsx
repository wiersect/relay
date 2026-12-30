import { useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Clock3,
  ListFilter,
  ReceiptText,
  X,
} from 'lucide-react'
import { pageSize, type Entry, type Group, type Outcome, type Report } from '../../engine/analytics'
import type { Board } from '../../engine/types'
import { regions } from '../../i18n/core'
import { useI18n } from '../i18n'
import { Dialog } from '../components'

type Dimension = 'provider' | 'model' | 'agent'
export type Filters = Partial<Record<Dimension | 'status', string>>
type Props = { report: Report; open: (filters: Filters) => void }
const states: Record<Outcome, string> = { ok: 'Successful', error: 'Failed', canceled: 'Canceled' }
const kinds: Record<Entry['kind'], string> = {
  chat: 'Coordinator chat',
  contract: 'API contract',
  task: 'Task',
  help: 'Agent help',
  test: 'Connection test',
}
function useFormats() {
  const lang = useI18n()
  const { label, t, locale, money } = lang
  const region = regions[locale]
  const stamp = new Intl.DateTimeFormat(region, { dateStyle: 'medium', timeStyle: 'medium' }).format
  const short = new Intl.DateTimeFormat(region, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format
  const relative = new Intl.RelativeTimeFormat(region, { style: 'narrow' })
  const price = new Intl.NumberFormat(region, {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 8,
  }).format
  function when(at: number) {
    const mins = Math.floor((Date.now() - at) / 60000)
    if (mins < 1) return lang.t('Just now')
    if (mins < 60) return relative.format(-mins, 'minute')
    if (mins < 1440) return relative.format(-Math.floor(mins / 60), 'hour')
    return relative.format(-Math.floor(mins / 1440), 'day')
  }
  function display(field: Dimension, key: string, name: string) {
    if (field === 'provider') return label(key)
    if (field === 'model') return key || t('CLI default')
    return key === 'test' ? t('Connection test') : name + ' · ' + key
  }
  return {
    ...lang,
    stamp,
    short,
    when,
    display,
    price: (n: number) => (n > 0 && n < 0.01 ? price(n) : money(n)),
  }
}

function Dot({ status }: { status: Outcome }) {
  const { t } = useI18n()
  return (
    <span
      className={'ua-dot ua-' + status}
      aria-label={t(states[status])}
      title={t(states[status])}
      role="img"
    />
  )
}

function Inspector({ item, close }: { item: Entry; close: () => void }) {
  const { t, number, stamp, price, display, label } = useFormats()
  const fields = [
    ['Status', t(states[item.status])],
    ['When', stamp(item.at)],
    ['Agent', display('agent', item.agent, item.name)],
    ['Provider', label(item.provider)],
    ['Model', item.model || t('CLI default')],
    ['Request type', t(kinds[item.kind])],
    ...(item.task ? [['Task', item.task]] : []),
    ['Duration', number(item.duration) + ' ms'],
    ['Input', number(item.input)],
    ['Cached', item.cached == null ? '—' : number(item.cached)],
    ['Output', number(item.output)],
    ['Total', number(item.input + item.output)],
    ['Est. cost', price(item.cost)],
  ]
  return (
    <Dialog title={t('Request details') + ' #' + item.id} close={close}>
      <dl className="ua-inspector">
        {fields.map(([key, value]) => (
          <div key={key}>
            <dt>{t(key)}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {!!item.estimated && <small className="mt-3 block">{t('Estimated usage')}</small>}
    </Dialog>
  )
}

export function Recent({ report, open }: Props) {
  const { t, number, stamp, when } = useFormats()
  const [item, view] = useState<Entry>()
  return (
    <section className="panel ua-recent">
      <div className="ua-heading">
        <h2>
          <Clock3 className="accent" />
          {t('Recent requests')}
        </h2>
        <button className="ua-more" onClick={() => open({})}>
          {t('View all')}
          <ArrowUpRight />
        </button>
      </div>
      {report.recent.length ? (
        <div className="ua-scroll">
          <div className="ua-rgrid ua-columns">
            <span>{t('Model')}</span>
            <span>{t('In / Out')}</span>
            <span>{t('When')}</span>
          </div>
          {report.recent.map((r) => (
            <button className="ua-rgrid ua-request" key={r.id} onClick={() => view(r)} title={stamp(r.at)}>
              <span>
                <Dot status={r.status} />
                <b className="truncate" title={r.model}>
                  {r.model || t('CLI default')}
                </b>
              </span>
              <span className="ua-counts">
                <span>{number(r.input)}</span> / <span>{number(r.output)}</span>
              </span>
              <span className="muted">{when(r.at)}</span>
            </button>
          ))}
        </div>
      ) : (
        <div className="ua-blank">
          <ReceiptText />
          {t('No requests in this period')}
          <small>{t('Send a message or test a connection to see activity here.')}</small>
        </div>
      )}
      {item && <Inspector item={item} close={() => view(undefined)} />}
    </section>
  )
}

type SortKey = 'key' | 'providers' | 'requests' | 'last' | 'input' | 'cached' | 'output' | 'total'
const dimensions = { model: 'Usage by model', provider: 'Usage by provider', agent: 'Usage by agent' }
const headers = { model: 'Model', provider: 'Provider', agent: 'Agent' }

export function Breakdown({ report, open }: Props) {
  const { t, price, display, number, short, stamp, label } = useFormats()
  const [field, group] = useState<Dimension>('model')
  const [costs, mode] = useState(false)
  const [sort, order] = useState<{ key: SortKey; desc: boolean }>({ key: 'requests', desc: true })
  const names: Record<SortKey, string> = {
    key: headers[field],
    providers: 'Provider',
    requests: 'Requests',
    last: 'Last request',
    input: 'Input',
    cached: 'Cached',
    output: 'Output',
    total: 'Total',
  }
  const list = field === 'model' ? report.models : field === 'agent' ? report.agents : report.providers
  const show = (g: Group) => display(field, g.key, g.name)
  const amount = (g: Group, key: SortKey) => {
    if (key === 'total') return costs ? g.cost : g.input + g.output
    if (key === 'key') return show(g)
    if (key === 'providers') return g.providers.split(',').map(label).sort().join(', ')
    if (costs && key === 'input') return g.inputCost
    if (costs && key === 'output') return g.outputCost
    return g[key]
  }
  const sorted = [...list].sort((a, b) => {
    const x = amount(a, sort.key),
      y = amount(b, sort.key)
    if (x == null || y == null) return Number(x == null) - Number(y == null)
    return (sort.desc ? -1 : 1) * (typeof x === 'string' ? x.localeCompare(String(y)) : x - Number(y))
  })
  const columns = (Object.keys(names) as SortKey[]).filter(
    (k) => (k !== 'cached' || !costs) && (k !== 'providers' || field !== 'provider'),
  )
  function format(g: Group, key: SortKey) {
    const n = amount(g, key)
    if (n == null) return '—'
    if (typeof n === 'string') return n
    if (key === 'last') return short(n)
    return costs && key !== 'requests' ? price(n) : number(n)
  }
  return (
    <section className="panel ua-summary">
      <div className="ua-heading">
        <select
          aria-label={t('Group by')}
          value={field}
          onChange={(e) => {
            group(e.target.value as Dimension)
            if (sort.key === 'providers') order({ key: 'requests', desc: true })
          }}
        >
          {Object.entries(dimensions).map(([key, name]) => (
            <option value={key} key={key}>
              {t(name)}
            </option>
          ))}
        </select>
        <div className="ua-pills">
          <button aria-pressed={!costs} onClick={() => mode(false)}>
            {t('Tokens')}
          </button>
          <button
            aria-pressed={costs}
            onClick={() => {
              mode(true)
              if (sort.key === 'cached') order({ key: 'total', desc: true })
            }}
          >
            {t('Costs')}
          </button>
        </div>
      </div>
      {!sorted.length ? (
        <div className="ua-blank">{t('No requests in this period')}</div>
      ) : (
        <div className="ua-scroll">
          <table>
            <thead>
              <tr>
                {columns.map((key) => (
                  <th
                    key={key}
                    aria-sort={sort.key === key ? (sort.desc ? 'descending' : 'ascending') : 'none'}
                  >
                    <button
                      onClick={() => order({ key, desc: sort.key === key ? !sort.desc : key !== 'key' })}
                    >
                      {t(names[key])}
                      {sort.key === key && (sort.desc ? <ArrowDown /> : <ArrowUp />)}
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {sorted.map((g) => (
                <tr key={g.key}>
                  {columns.map((key) => (
                    <td key={key} title={key === 'last' ? stamp(g.last) : undefined}>
                      {key === 'key' ? (
                        <button className="ua-open" onClick={() => open({ [field]: g.key })}>
                          <ChevronRight />
                          <b className="truncate" title={show(g)}>
                            {show(g)}
                          </b>
                        </button>
                      ) : key === 'providers' ? (
                        <span className="block truncate max-w-44" title={format(g, key)}>
                          {format(g, key)}
                        </span>
                      ) : (
                        format(g, key)
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

export function History({
  report,
  filters,
  open,
  go,
  board,
}: Props & { filters: Filters; go: (p: number) => void; board: Board }) {
  const { t, number, price, short, stamp, display, label } = useFormats()
  const [item, view] = useState<Entry>()
  const pages = Math.max(1, Math.ceil(report.matches / pageSize))
  const choices = (field: Dimension, groups: Group[]) =>
    groups.map((g) => [g.key, display(field, g.key, g.name)])
  const providers = choices('provider', report.providers)
  const agents = choices('agent', report.agents)
  for (const { id, name } of board.agents)
    if (!agents.some(([v]) => v === id)) agents.push([id, display('agent', id, name)])
  for (const { provider } of board.agents)
    if (!providers.some(([v]) => v === provider)) providers.push([provider, label(provider)])
  function select(field: keyof Filters, any: string, options: string[][]) {
    const value = filters[field]
    if (value !== undefined && !options.some(([v]) => v === value))
      options.push([value, value || t('CLI default')])
    return (
      <select
        aria-label={t(any)}
        value={value === undefined ? '' : '=' + value}
        onChange={(e) =>
          open({ ...filters, [field]: e.target.value ? e.target.value.slice(1) : undefined })
        }
      >
        <option value="">{t(any)}</option>
        {options.map(([key, text]) => (
          <option value={'=' + key} key={key}>
            {text}
          </option>
        ))}
      </select>
    )
  }
  return (
    <section className="panel ua-history">
      <div className="ua-heading">
        <h2>
          <ListFilter className="accent" />
          {t('Request history')} <small>({number(report.matches)})</small>
        </h2>
        {Object.values(filters).some((x) => x !== undefined) && (
          <button className="ua-more" onClick={() => open({})}>
            <X />
            {t('Clear filters')}
          </button>
        )}
      </div>
      <div className="ua-filters">
        {select('provider', 'All providers', providers)}
        {select('model', 'All models', choices('model', report.models))}
        {select('agent', 'All agents', agents)}
        {select(
          'status',
          'All statuses',
          Object.entries(states).map(([key, title]) => [key, t(title)]),
        )}
      </div>
      {!report.matches ? (
        <div className="ua-blank">{t('No matching requests')}</div>
      ) : (
        <div className="ua-scroll">
          <table>
            <thead>
              <tr>
                {['Model', 'Agent', 'Provider', 'Input', 'Cached', 'Output', 'Est. cost', 'When'].map(
                  (k) => (
                    <th key={k}>{t(k)}</th>
                  ),
                )}
              </tr>
            </thead>
            <tbody>
              {report.recent.map((r) => (
                <tr key={r.id}>
                  <td>
                    <button className="ua-open" onClick={() => view(r)}>
                      <Dot status={r.status} />
                      <b className="truncate" title={r.model}>
                        {r.model || t('CLI default')}
                      </b>
                      <ChevronRight />
                    </button>
                  </td>
                  <td>{r.name}</td>
                  <td>{label(r.provider)}</td>
                  <td>{number(r.input)}</td>
                  <td>{r.cached == null ? '—' : number(r.cached)}</td>
                  <td>{number(r.output)}</td>
                  <td>{price(r.cost)}</td>
                  <td title={stamp(r.at)}>{short(r.at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {pages > 1 && (
        <div className="ua-pages">
          <button
            className="icon"
            aria-label={t('Previous page')}
            disabled={report.page === 1}
            onClick={() => go(report.page - 1)}
          >
            <ChevronLeft />
          </button>
          <span>
            {number(report.page)} / {number(pages)}
          </span>
          <button
            className="icon"
            aria-label={t('Next page')}
            disabled={report.page >= pages}
            onClick={() => go(report.page + 1)}
          >
            <ChevronRight />
          </button>
        </div>
      )}
      {item && <Inspector item={item} close={() => view(undefined)} />}
    </section>
  )
}
