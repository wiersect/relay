import type { Entry, Outcome } from './analytics.ts'
import type { Store } from './storage.ts'
import type { ResponseTurn, Turn, Usage } from './types.ts'

export type RequestKind = Entry['kind']
type RecordStart = Pick<Entry, 'agent' | 'name' | 'provider' | 'model' | 'kind' | 'task'> & {
  start: number
}

function tokens(value: number | undefined): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

// Normalize once, using rates from this turn. An external CLI may report only
// a total charge, in which case we must not invent a per-direction split.
export function measure(turn: Turn, response: ResponseTurn) {
  const { agent } = turn
  const used = response.usage ?? {}
  const input = tokens(used.input) ? used.input : Math.ceil((turn.system.length + turn.prompt.length) / 3)
  const output = tokens(used.output) ? used.output : Math.ceil(JSON.stringify(response).length / 3)
  const estimated = !!used.estimated || !tokens(used.input) || !tokens(used.output)
  const cached = tokens(used.cached) && used.cached <= input ? used.cached : null
  const inputPrice = input * agent.inputRate
  const outputPrice = output * agent.outputRate
  const calculated = (inputPrice + outputPrice) / 1e6
  const cost =
    typeof used.cost === 'number' && Number.isFinite(used.cost) && used.cost >= 0 ? used.cost : calculated
  return {
    input,
    output,
    cached,
    cost,
    estimated,
    inputCost: cost === calculated ? inputPrice / 1e6 : null,
    outputCost: cost === calculated ? outputPrice / 1e6 : null,
  }
}

type Measurement = ReturnType<typeof measure>

export function addUsage(total: Usage, current: Measurement) {
  total.input += current.input
  total.output += current.output
  total.cost += current.cost
  if (current.cached !== null) total.cached = (total.cached ?? 0) + current.cached
  if (current.estimated) total.estimated = true
}

// Only fixed metadata crosses this boundary. Neither an adapter's raw result
// nor a full agent, prompt, provider exception or endpoint belongs in history.
export class RequestLedger {
  private store: Store
  private pending = new Set<RecordStart>()
  revision: number

  constructor(store: Store) {
    this.store = store
    this.revision = Number(store.db.prepare('SELECT COALESCE(MAX(id),0) AS id FROM requests').get()!.id)
  }

  start(turn: Turn, kind: RequestKind, task?: string, probe?: { id?: string; key?: string }) {
    const { agent, key } = turn
    const supplied = typeof probe?.key === 'string' ? probe.key.trim() : undefined
    // Connection tests may use a key that is not in the vault yet.
    const clean = (value: string) =>
      (supplied && value.includes(supplied)) ||
      (key && value.includes(key)) ||
      this.store.clean(value) !== value ||
      /https?:\/\//i.test(value)
        ? '[redacted]'
        : value
    const request = {
      agent: probe && !probe.id ? 'test' : agent.id,
      name: clean(agent.name),
      provider: clean(agent.provider),
      model: clean(agent.model),
      kind,
      task: task ?? null,
      start: performance.now(),
    }
    this.pending.add(request)
    return request
  }

  finish(request: RecordStart, status: Outcome, usage?: Measurement, checkpoint = false) {
    // A late adapter completion after graceful shutdown is already accounted for.
    if (!this.pending.delete(request)) return
    const { db } = this.store
    const { agent, name, provider, model, kind, task, start } = request
    const duration = Math.max(0, Math.round(performance.now() - start))
    db.exec('BEGIN IMMEDIATE')
    try {
      const { lastInsertRowid } = db
        .prepare(
          `
        INSERT INTO requests (at, agent, name, provider, model, kind, task, status, duration,
          input, cached, output, cost, inputCost, outputCost, estimated)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
        )
        .run(
          Date.now(),
          agent,
          name,
          provider,
          model,
          kind,
          task,
          status,
          duration,
          usage?.input ?? 0,
          usage?.cached ?? null,
          usage?.output ?? 0,
          usage?.cost ?? 0,
          usage?.inputCost ?? null,
          usage?.outputCost ?? null,
          usage?.estimated ? 1 : 0,
        )
      // Agent and task counters must commit together with their request.
      if (checkpoint) this.store.save()
      db.exec('COMMIT')
      this.revision = Number(lastInsertRowid)
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }

  close() {
    for (const request of this.pending) this.finish(request, 'canceled')
  }
}
