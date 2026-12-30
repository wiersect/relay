import { useEffect, useRef, useState, type PointerEvent } from 'react'
import {
  Flag,
  FileCode2,
  ScrollText,
  Users,
  SquareCheckBig,
  ShieldCheck,
  CircleAlert,
  Plus,
  Minus,
  Scan,
  Maximize,
  Minimize,
  ArrowRight,
} from 'lucide-react'
import type { PanelProps } from '../api'
import { useI18n } from '../i18n'
import { Dialog } from '../components'
import { buildGraph, card, colors, links, type Vertex } from './layout'
import './graph.css'

const icons = {
  Goal: Flag,
  Contract: ScrollText,
  Agent: Users,
  Task: SquareCheckBig,
  File: FileCode2,
  Check: ShieldCheck,
  Failure: CircleAlert,
}
type View = { x: number; y: number; k: number }
const clamp = (z: number) => Math.min(Math.max(0.02, z), 2.5)
function scale(v: View, k: number, x: number, y: number): View {
  const ratio = clamp(k) / v.k
  return { x: x - (x - v.x) * ratio, y: y - (y - v.y) * ratio, k: clamp(k) }
}
function Legend() {
  const { t } = useI18n()
  return (
    <div className="graph-legend">
      <div>
        {Object.keys(icons).map((k) => {
          const key = k as Vertex['kind'],
            Icon = icons[key]
          return (
            <span key={k}>
              <i style={{ background: colors[key] }}>
                <Icon />
              </i>
              {t(k)}
            </span>
          )
        })}
      </div>
      <div>
        {Object.entries(links).map(([k, c]) => (
          <span key={k}>
            <em style={{ background: c }} />
            {t(k)}
          </span>
        ))}
      </div>
    </div>
  )
}
export function Graph({ board, actions }: PanelProps) {
  const i18n = useI18n()
  const { t, number } = i18n
  const root = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ w: 1, h: 1 })
  const [custom, adjust] = useState<View>()
  const [full, expand] = useState(false)
  const [focus, setFocus] = useState('')
  const [filter, choose] = useState('')
  const batches = [...new Set(board.tasks.map((t) => t.batch))]
  const { nodes, edges, width, height } = buildGraph(board, filter, i18n)
  const index = new Map(nodes.map((n) => [n.id, n]))
  const selected = index.get(focus)
  const { w, h } = size
  const k = clamp(Math.min(1.1, (w - 54) / Math.max(1, width), (h - 200) / Math.max(1, height)))
  const v = custom ?? { x: (w - width * k) / 2, y: (h - height * k) / 2, k }
  const moving = useRef(false)
  const pointers = useRef(new Map<number, { x: number; y: number }>())
  useEffect(() => {
    const el = root.current!
    const resize = new ResizeObserver(() => {
      setSize({ w: el.clientWidth, h: el.clientHeight })
      adjust(undefined)
    })
    resize.observe(el)
    function escape(e: KeyboardEvent) {
      if (e.key === 'Escape' && !document.querySelector('dialog[open]')) expand(false)
    }
    document.addEventListener('keydown', escape)
    return () => {
      resize.disconnect()
      document.removeEventListener('keydown', escape)
    }
  }, [])
  function move(e: PointerEvent) {
    const all = pointers.current
    const prev = all.get(e.pointerId)
    if (!prev) return
    const dx = e.clientX - prev.x,
      dy = e.clientY - prev.y
    if (!moving.current && Math.hypot(dx, dy) < 3) return
    moving.current = true
    all.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (all.size === 1) adjust({ ...v, x: v.x + dx, y: v.y + dy })
    else {
      const other = [...all].find(([id]) => id !== e.pointerId)![1]
      const rect = root.current!.getBoundingClientRect()
      const old = Math.max(1, Math.hypot(other.x - prev.x, other.y - prev.y))
      const next = Math.hypot(other.x - e.clientX, other.y - e.clientY)
      adjust(scale(v, (v.k * next) / old, other.x - rect.left, other.y - rect.top))
    }
  }
  function inspect(n: Vertex) {
    if (n.kind === 'Agent' && n.owner && board.agents.some((a) => a.id === n.owner))
      actions.showAgent(n.owner)
    else if (n.kind === 'Goal' || n.kind === 'Contract' || n.kind === 'File') setFocus(n.id)
    else if (n.task) actions.details(n.task)
  }
  function recenter(e: PointerEvent<SVGSVGElement>) {
    const point = new DOMPoint(e.clientX, e.clientY).matrixTransform(
      e.currentTarget.getScreenCTM()!.inverse(),
    )
    adjust({ ...v, x: w / 2 - point.x * v.k, y: h / 2 - point.y * v.k })
  }
  function fit() {
    adjust(undefined)
  }
  const zoom = (factor: number) => adjust(scale(v, v.k * factor, w / 2, h / 2))
  return (
    <section ref={root} className={'graph ' + (full ? 'expanded' : '')} aria-label={t('Exploration graph')}>
      <div
        className="graph-world"
        style={{ backgroundPosition: v.x + 'px ' + v.y + 'px' }}
        onWheel={(e) => {
          const rect = root.current!.getBoundingClientRect()
          adjust(scale(v, v.k * Math.exp(-e.deltaY * 0.0015), e.clientX - rect.left, e.clientY - rect.top))
        }}
        onPointerDown={(e) => {
          if (e.button !== 0) return
          if (pointers.current.size === 0) moving.current = false
          const target = (e.target as HTMLElement).closest('button') ?? e.currentTarget
          target.setPointerCapture(e.pointerId)
          pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
        }}
        onPointerMove={move}
        onPointerUp={(e) => pointers.current.delete(e.pointerId)}
        onPointerCancel={(e) => pointers.current.delete(e.pointerId)}
      >
        <div
          className="graph-content"
          style={{ width, height, transform: 'translate(' + v.x + 'px,' + v.y + 'px) scale(' + v.k + ')' }}
        >
          <svg width={width} height={height} className="absolute inset-0 pointer-events-none">
            {edges.map(({ from, to, kind }, i) => {
              const a = index.get(from)!,
                b = index.get(to)!
              const start = a.x + card.w,
                end = b.x,
                mid = (start + end) / 2
              const p = a.y + card.h / 2,
                q = b.y + card.h / 2
              return (
                <g key={i} stroke={links[kind]} fill="none" strokeWidth="2">
                  <title>{t(kind)}</title>
                  <path d={`M${start} ${p} C${mid} ${p}, ${mid} ${q}, ${end - 3} ${q}`} />
                  <path d={`M${end - 10} ${q - 4}l6 4-6 4`} />
                </g>
              )
            })}
          </svg>
          {nodes.map((n) => {
            const Icon = icons[n.kind]
            return (
              <button
                key={n.id}
                className="graph-node"
                style={{ left: n.x, top: n.y, width: card.w, height: card.h }}
                title={n.title + ' · ' + n.sub}
                onClick={(e) => {
                  if (!moving.current || !e.detail) inspect(n)
                }}
                onFocus={(e) => {
                  if (e.currentTarget.matches(':focus-visible'))
                    adjust({ x: w / 2 - (n.x + card.w / 2), y: h / 2 - (n.y + card.h / 2), k: 1 })
                }}
              >
                <span style={{ color: colors[n.kind] }}>
                  <Icon />
                  {t(n.kind)}
                </span>
                <b>{n.title}</b>
                <small>{n.sub}</small>
              </button>
            )
          })}
        </div>
      </div>
      <Legend />
      <div className="graph-top">
        {batches.length > 0 && (
          <select
            aria-label={t('Build')}
            value={filter}
            onChange={(e) => {
              choose(e.target.value)
              fit()
            }}
          >
            <option value="">{t('All builds')}</option>
            {batches.map((id, i) => (
              <option key={id} value={id}>
                {t('Build {number}', { number: i + 1 })}
              </option>
            ))}
          </select>
        )}
        <button title={t(full ? 'Exit full screen' : 'Full screen')} onClick={() => expand(!full)}>
          {full ? <Minimize /> : <Maximize />}
        </button>
      </div>
      {!batches.length && (
        <button className="graph-start" onClick={() => actions.go('Chat')}>
          {t('Start a build in chat')}
          <ArrowRight />
        </button>
      )}
      <div className="graph-zoom">
        <button title={t('Zoom in')} onClick={() => zoom(1.3)}>
          <Plus />
        </button>
        <button title={t('Zoom out')} onClick={() => zoom(1 / 1.3)}>
          <Minus />
        </button>
        <button title={t('Fit graph')} onClick={fit}>
          <Scan />
        </button>
        <span>{number(Math.round(v.k * 100))}%</span>
      </div>
      <svg
        className="minimap"
        aria-label={t('Map overview')}
        viewBox={[-60, -60, width + 120, height + 120].join(' ')}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId)
          recenter(e)
        }}
        onPointerMove={(e) => {
          if (e.buttons === 1) recenter(e)
        }}
      >
        {nodes.map((n) => (
          <rect key={n.id} x={n.x} y={n.y} width={card.w} height={card.h} fill={colors[n.kind]} rx={10} />
        ))}
        <rect
          x={-v.x / v.k}
          y={-v.y / v.k}
          width={w / v.k}
          height={h / v.k}
          fill="#ffffff12"
          stroke="#ffffff97"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      {selected && (
        <Dialog title={t(selected.kind)} close={() => setFocus('')}>
          <p className="whitespace-pre-wrap">{selected.title}</p>
          <div className="flex items-center justify-between mt-5 gap-3">
            <small>{selected.sub}</small>
            <button
              className="btn"
              onClick={() => {
                setFocus('')
                if (selected.kind === 'File') actions.openFile(selected.title)
                else if (selected.kind === 'Contract' && selected.task) actions.details(selected.task)
                else actions.go('Chat')
              }}
            >
              {t(
                selected.kind === 'File'
                  ? 'Open file'
                  : selected.kind === 'Contract'
                    ? 'Open task'
                    : 'Open chat',
              )}
              <ArrowRight />
            </button>
          </div>
        </Dialog>
      )}
    </section>
  )
}
