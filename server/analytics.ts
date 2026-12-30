import type { DatabaseSync } from 'node:sqlite'
import {
  periods,
  pageSize,
  type Group,
  type Totals,
  type Period,
  type Report,
  type Entry,
} from '../engine/analytics.ts'

const hour = 3_600_000
// Calendar periods use the workspace computer's time zone. Walk calendar dates,
// rather than assuming that every local day is exactly 24 hours long.
export function buckets(period: Period, now: number, earliest?: number) {
  const day = new Date(now)
  day.setHours(0, 0, 0, 0)
  let unit: Report['unit'] = 'day'
  if (period === '24h' || period === 'today') {
    unit = 'hour'
    if (period === '24h') day.setTime(now - 24 * hour + 1)
  } else if (period === 'all') {
    day.setDate(day.getDate() - 6)
    if (earliest != null && earliest < day.getTime()) {
      day.setTime(earliest)
      day.setHours(0, 0, 0, 0)
      if (now - earliest >= 90 * 24 * hour) {
        unit = 'month'
        day.setDate(1)
      }
    }
  } else {
    day.setDate(day.getDate() - Number.parseInt(period) + 1)
  }
  const starts: number[] = []
  while (day.getTime() <= now) {
    starts.push(day.getTime())
    if (unit === 'hour') day.setTime(day.getTime() + hour)
    else if (unit === 'month') day.setMonth(day.getMonth() + 1, 1)
    else day.setDate(day.getDate() + 1)
  }
  return { starts, unit }
}

const sums = `COUNT(*) AS requests, TOTAL(input) AS input, SUM(cached) AS cached, TOTAL(output) AS output,
  TOTAL(cost) AS cost, COUNT(cached) AS cacheReports,
  TOTAL(estimated) AS estimates, TOTAL(status = 'error') AS errors,
  CASE WHEN COUNT(CASE WHEN inputCost IS NULL AND cost > 0 THEN 1 END) = 0 THEN TOTAL(inputCost) END AS inputCost,
  CASE WHEN COUNT(CASE WHEN outputCost IS NULL AND cost > 0 THEN 1 END) = 0 THEN TOTAL(outputCost) END AS outputCost`

export function analytics(db: DatabaseSync, params: URLSearchParams, now = Date.now()): Report {
  const period = (params.get('period') ?? '7d') as Period
  if (!periods.includes(period)) throw Error('Invalid period')
  const index = Number(params.get('page') ?? '1')
  if (!Number.isSafeInteger(index) || index < 1) throw Error('Invalid page')
  const earliest =
    period === 'all' ? db.prepare('SELECT MIN(at) AS first FROM requests').get()?.first : null
  const { starts, unit } = buckets(period, now, typeof earliest === 'number' ? earliest : undefined)
  const start = starts[0]
  const window = ' FROM requests WHERE at >= ? AND at <= ?'
  const totals = db.prepare('SELECT ' + sums + window).get(start, now) as Totals
  // SQLite takes the other ungrouped fields from the row with the single MAX.
  // Order by timestamp first, breaking millisecond ties by the insertion ID.
  function groups(field: 'agent' | 'provider' | 'model') {
    return db
      .prepare(
        `SELECT ${field} AS key, ${field === 'agent' ? 'name' : field} AS name,
      at AS last, status, GROUP_CONCAT(DISTINCT provider) AS providers,
      ${sums}, MAX(printf('%020d%020d', at, id)) AS latest ${window} GROUP BY ${field} ORDER BY requests DESC, key`,
      )
      .all(start, now) as Group[]
  }
  const seriesQuery = db.prepare(
    'SELECT COUNT(*) AS requests, TOTAL(input) AS input, TOTAL(output) AS output, TOTAL(cost) AS cost' +
      window,
  )
  const series = starts.map((at, i) => {
    const until = starts[i + 1] === undefined ? now : starts[i + 1] - 1
    const row = seriesQuery.get(at, until) as Omit<Report['series'][number], 'at'>
    return { at, ...row }
  })

  // Keep choices from the entire period so users can switch filters, even
  // when the current combination yields no matches.
  let query = window
  const values: (string | number)[] = [start, now]
  for (const field of ['agent', 'provider', 'model', 'status']) {
    if (!params.has(field)) continue
    const value = params.get(field)!
    if (value.length > 160 || (field === 'status' && !['ok', 'error', 'canceled'].includes(value)))
      throw Error('Invalid filter')
    query += ' AND ' + field + ' = ?'
    values.push(value)
  }
  const filtered =
    query === window ? totals : (db.prepare('SELECT ' + sums + query).get(...values) as Totals)
  const matches = filtered.requests
  const page = Math.max(1, Math.min(index, Math.ceil(matches / pageSize)))
  const recent = db
    .prepare(
      `SELECT id, at, agent, name, provider, model, kind, task, status, duration,
    input, cached, output, cost, inputCost, outputCost, estimated` +
        query +
        ' ORDER BY at DESC, id DESC LIMIT ? OFFSET ?',
    )
    .all(...values, pageSize, (page - 1) * pageSize) as Entry[]
  return {
    start,
    end: now,
    period,
    unit,
    series,
    totals,
    filtered,
    providers: groups('provider'),
    models: groups('model'),
    agents: groups('agent'),
    recent,
    matches,
    page,
  }
}
