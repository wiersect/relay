import { useEffect, useRef, useState, type PointerEvent } from 'react'
import {
  Box,
  Braces,
  Cloud,
  Cpu,
  Flower,
  GitFork,
  HardDrive,
  Minus,
  Orbit,
  Plus,
  Scan,
  Sparkles,
  Sun,
  Terminal,
  Waves,
} from 'lucide-react'
import type { Group } from '../../engine/analytics'
import type { Agent, Board } from '../../engine/types'
import { Avatar } from '../components'
import { useI18n } from '../i18n'
import './map.css'

const glyphs = {
  mock: Box,
  deepseek: Waves,
  anthropic: Sun,
  openai: Flower,
  responses: Orbit,
  gemini: Sparkles,
  local: HardDrive,
  ollama: Cpu,
  openrouter: GitFork,
  claude: Terminal,
  codex: Braces,
}
const colors = ['#5577fc', '#9a6bed', '#12aa9b', '#e2912e', '#e06590']
type Position = { x: number; y: number }
type View = Position & { scale: number }
type Phase = 'Active' | 'Error' | 'Idle'
type Props = {
  board: Board
  providers: Group[]
  choose: (provider: string, agent?: string) => void
}

function network(board: Board, providers: Group[]) {
  // Retain the configured order through live updates, followed by historical providers.
  const links = new Map<string, Agent[]>()
  for (const agent of board.agents) {
    if (!links.has(agent.provider)) links.set(agent.provider, [])
    links.get(agent.provider)!.push(agent)
  }
  const reports = new Map(providers.map((p) => [p.key, p]))
  for (const key of Array.from(reports.keys()).sort()) {
    if (!links.has(key)) links.set(key, [])
  }
  return Array.from(links, ([key, agents]) => {
    const report = reports.get(key)
    const active = agents.some((a) => !!board.activity[a.id])
    const phase: Phase = active ? 'Active' : report?.status === 'error' ? 'Error' : 'Idle'
    return { key, agents, phase, requests: report?.requests ?? 0 }
  })
}

// An ellipse with enough room for adjacent cards, even at the poles. When a
// team grows the world expands with it. Fit and zoom share the same geometry.
function positions(n: number, w: number, h: number, cardW: number, cardH: number) {
  const offset = n % 2 ? 0 : Math.PI / n
  const points = Array.from({ length: n }, (_, i) => {
    const theta = offset + (i * Math.PI * 2) / n
    return { x: Math.sin(theta), y: -Math.cos(theta) }
  })
  const extent = (key: keyof Position) => points.reduce((max, p) => Math.max(max, Math.abs(p[key])), 0.01)
  const rx = Math.max(72, (w - cardW - 56) / 2) / extent('x')
  const ry = Math.max(60, (h - cardH - 50) / 2) / extent('y')
  for (const p of points) {
    p.x *= rx
    p.y *= ry
    if (n === 3 && p.y > 0) p.y *= 1.65
  }
  let spacing = 1
  function separate(x: number, y: number, dx: number, dy: number) {
    spacing = Math.max(spacing, 1 / Math.max(Math.abs(x) / dx, Math.abs(y) / dy))
  }
  points.forEach(({ x, y }, i) => {
    const next = points[(i + 1) % n]
    if (n > 1) separate(next.x - x, next.y - y, cardW + 12, cardH + 14)
    separate(x, y, (cardW + 142) / 2 + 18, (cardH + 62) / 2 + 16)
  })
  const fit = Math.min(
    1,
    (w - 20) / (extent('x') * 2 * spacing + cardW),
    (h - 16) / (extent('y') * 2 * spacing + cardH),
  )
  return { points: points.map((p) => ({ x: p.x * spacing, y: p.y * spacing })), fit }
}

function path({ x, y }: Position) {
  const bend = Math.abs(x) < 10 ? 13 : x * 0.59
  return 'M0 0 C' + bend + ' 0 ' + (x - bend) + ' ' + y + ' ' + x + ' ' + y
}

function zoom(view: View, next: number, anchor: Position = { x: 0, y: 0 }) {
  const scale = Math.min(3, Math.max(0.025, next))
  const ratio = scale / view.scale
  return {
    scale,
    x: anchor.x + (view.x - anchor.x) * ratio,
    y: anchor.y + (view.y - anchor.y) * ratio,
  }
}

export function ProviderMap({ board, providers, choose }: Props) {
  const { t, label, number } = useI18n()
  const host = useRef<HTMLDivElement>(null)
  const [size, resize] = useState({ w: 560, h: 290 })
  const [custom, setView] = useState<View>()
  const [hover, highlight] = useState(-1)
  const pointers = useRef(new Map<number, Position>())
  const moved = useRef(false)
  const groups = network(board, providers)
  // On a single-provider workspace, make the provider the hub so all three
  // default agents and their individual activity remain visible.
  const single = groups.length === 1
  const nodes = single
    ? groups[0].agents.map((agent) => ({
        ...groups[0],
        agent,
        phase: (board.activity[agent.id] ? 'Active' : 'Idle') as Phase,
      }))
    : groups.map((group) => ({ ...group, agent: undefined }))
  const compact = size.w < 440
  const leaves = !single && groups.length <= 6
  const cardW = single ? (compact ? 120 : 148) : compact ? 136 : 162
  const { points, fit } = positions(nodes.length, size.w, size.h, cardW, leaves ? 78 : 52)
  const view = custom ?? { x: 0, y: 0, scale: fit }
  const total = providers.reduce((sum, p) => sum + p.requests, 0)
  const phase = groups.some((g) => g.phase === 'Active')
    ? 'Active'
    : groups.some((g) => g.phase === 'Error')
      ? 'Error'
      : 'Idle'
  const requests = (count: number) => t('Requests · {count}', { count })
  const inspect = (provider: string) => t('View requests for {provider}', { provider: label(provider) })
  useEffect(() => {
    const el = host.current!
    const observer = new ResizeObserver(() => {
      if (!el.clientWidth || !el.clientHeight) return
      resize({ w: el.clientWidth, h: el.clientHeight })
      setView(undefined)
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  function drag(e: PointerEvent<HTMLDivElement>) {
    const touches = pointers.current
    const prev = touches.get(e.pointerId)
    if (!prev) return
    const dx = e.clientX - prev.x,
      dy = e.clientY - prev.y
    if (!moved.current && Math.hypot(dx, dy) < 4) return
    e.currentTarget.setPointerCapture(e.pointerId)
    moved.current = true
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (touches.size === 1) setView({ ...view, x: view.x + dx, y: view.y + dy })
    else {
      const other = [...touches].find(([id]) => id !== e.pointerId)![1]
      const before = Math.max(1, Math.hypot(other.x - prev.x, other.y - prev.y))
      const after = Math.hypot(other.x - e.clientX, other.y - e.clientY)
      const box = e.currentTarget.getBoundingClientRect()
      setView(
        zoom(view, (view.scale * after) / before, {
          x: other.x - box.left - box.width / 2,
          y: other.y - box.top - box.height / 2,
        }),
      )
    }
  }
  const controls = [
    [Plus, 'Zoom in', () => setView(zoom(view, view.scale * 1.35))],
    [Minus, 'Zoom out', () => setView(zoom(view, view.scale / 1.35))],
    [Scan, 'Fit graph', () => setView(undefined)],
  ] as const
  return (
    <div className="provider-map">
      <div
        className="pm-canvas"
        ref={host}
        onPointerDown={(e) => {
          if (e.button !== 0) return
          if (!pointers.current.size) moved.current = false
          pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
          ;(e.target as Element).setPointerCapture(e.pointerId)
        }}
        onPointerMove={drag}
        onPointerUp={(e) => pointers.current.delete(e.pointerId)}
        onPointerCancel={(e) => pointers.current.delete(e.pointerId)}
        onClickCapture={(e) => {
          if (e.detail > 0 && moved.current) e.stopPropagation()
        }}
      >
        <div
          className="pm-world"
          style={{ transform: 'translate(' + view.x + 'px,' + view.y + 'px) scale(' + view.scale + ')' }}
        >
          <svg aria-hidden="true" width="1" height="1" className="pm-links">
            {nodes.map((node, i) => (
              <g key={node.agent?.id ?? node.key} data-phase={node.phase} data-lit={i === hover}>
                <path d={path(points[i])} />
                {node.phase === 'Active' && (
                  <path className="pm-flow" d={path(points[i])} pathLength="100" />
                )}
              </g>
            ))}
          </svg>
          {nodes.map(({ key, agents, phase: status, agent, requests: count }, i) => {
            const Glyph = Object.hasOwn(glyphs, key) ? glyphs[key as keyof typeof glyphs] : Cloud
            const caption = agent?.name ?? label(key)
            const hint = [
              inspect(key),
              agent ? agent.name + ' · ' + agent.model : agents.map((a) => a.name).join(', '),
              agent ? '' : requests(count),
              t(status),
            ]
              .filter(Boolean)
              .join('\n')
            return (
              <button
                key={agent?.id ?? key}
                className="pm-point"
                type="button"
                data-phase={status}
                aria-label={hint}
                title={hint}
                style={{ top: points[i].y, left: points[i].x, width: cardW }}
                onMouseEnter={() => highlight(i)}
                onMouseLeave={() => highlight(-1)}
                onFocus={(e) => {
                  highlight(i)
                  if (custom && e.currentTarget.matches(':focus-visible')) {
                    setView({ ...view, x: -points[i].x * view.scale, y: -points[i].y * view.scale })
                  }
                }}
                onBlur={() => highlight(-1)}
                onClick={() => choose(key, agent?.id)}
              >
                <span className="pm-row">
                  {agent ? (
                    <Avatar id={agent.id} size={26} />
                  ) : (
                    <span className="pm-glyph" style={{ color: colors[i % colors.length] }}>
                      <Glyph />
                    </span>
                  )}
                  <span className="pm-name">
                    <b>{caption}</b>
                    <small>{agent ? agent.model || t('CLI default') : requests(count)}</small>
                  </span>
                  <i className="pm-dot" />
                </span>
                {leaves && agents.length > 0 && (
                  <span className="pm-leaves">
                    {agents.slice(0, 4).map((a) => (
                      <Avatar key={a.id} id={a.id} online={!!board.activity[a.id]} size={19} />
                    ))}
                    {agents.length > 4
                      ? '+' + number(agents.length - 4)
                      : agents.length === 1 && <span>{agents[0].name}</span>}
                  </span>
                )}
              </button>
            )
          })}
          <button
            className="pm-center"
            type="button"
            data-phase={phase}
            title={single ? inspect(groups[0].key) : t('Fit graph')}
            aria-label={single ? inspect(groups[0].key) : t('Fit graph')}
            onClick={() => (single ? choose(groups[0].key) : setView(undefined))}
          >
            <span>
              <img src="/relay.svg" alt="" />
              Relay
              <i className="pm-dot" />
            </span>
            <small>{single ? label(groups[0].key) : requests(total)}</small>
          </button>
        </div>
      </div>
      <div className="pm-bottom">
        <div className="pm-controls">
          {controls.map(([Icon, text, act]) => (
            <button key={text} type="button" onClick={act} aria-label={t(text)} title={t(text)}>
              <Icon />
            </button>
          ))}
        </div>
        <div className="pm-legend">
          {['Active', 'Error', 'Idle'].map((key) => (
            <span data-phase={key} key={key}>
              <i className="pm-dot" />
              {t(key)}
            </span>
          ))}
        </div>
      </div>
    </div>
  )
}
