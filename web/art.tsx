import { memo, useState } from 'react'
import { Pause, Play } from 'lucide-react'
import './welcome-motion.css'
import { useI18n } from './i18n'
const shades = [
  ['#c7dfff', '#4f7eff', '#2755df', '#142968', '#ebf7ff'],
  ['#e6d6ff', '#a782ff', '#7040db', '#3d2373', '#faf4ff'],
  ['#b2f4df', '#17c69a', '#04977d', '#0a4a4b', '#edfffc'],
  ['#ffdfb4', '#ffab53', '#ec7422', '#773660', '#fff5df'],
]
export function Bot({ id = 'A', size = 36, hero = false }: { id?: string; size?: number; hero?: boolean }) {
  const [t, c, d, k, h] = shades[(id.charCodeAt(0) - 65) % 4]
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 40 40"
      className={hero ? 'welcome-bot' : undefined}
      shapeRendering="crispEdges"
      aria-hidden
    >
      {hero && <path className="bot-shadow" fill="#4771ec" opacity=".22" d="M10 38h20v1H10z" />}
      <g className={hero ? 'bot-flight' : undefined}>
        <path
          fill={k}
          d="M19 3h2v6h-2zM17 2h6v4h-6zM9 8h22v2h3v3h2v3h2v9h-4v3h-4v2H10v-2H6v-3H2v-9h2v-3h2v-3h3z"
        />
        <path fill={c} d="M18 2h4v3h-4zM9 10h22v2h2v13h-2v2H9v-2H7V12h2zM3 17h3v6H3zM34 17h3v6h-3z" />
        <path fill={t} d="M10 10h19v1H10zM9 11h2v1H9zM8 12h1v3H8zM18 2h2v1h-2z" />
        <path fill={d} d="M8 24h24v2h-2v2H10v-2H8zM31 12h2v13h-2zM34 19h2v5h-2zM4 19h2v5H4z" />
        <path fill={h} d="M11 13h18v2h2v8h-2v2H11v-2H9v-8h2z" />
        <path className={hero ? 'bot-eyes' : undefined} fill={k} d="M14 16h2v5h-2zM24 16h2v5h-2z" />
        <path fill={k} d="M18 21h4v1h-4z" />
        <path fill="#ff9c9a" d="M11 21h3v1h-3zM26 21h3v1h-3z" />
        <g className={hero ? 'bot-hand' : undefined}>
          <path fill={k} d="M25 30h5v-1h5v5h-5v-1h-5z" />
          <path fill={d} d="M26 31h4v1h-4z" />
          <path fill={c} d="M31 29h3v4h-3z" />
        </g>
        <path fill={k} d="M10 29h20v6h-3v2h-6v-3h-2v3h-6v-2h-3zM5 29h5v5H5z" />
        <path fill={c} d="M12 30h16v4h-3v1h-3v-2h-4v2h-3v-1h-3zM6 29h3v4H6z" />
        {hero && <path className="bot-signal" opacity="0" fill="#a9f4ff" d="M18 2h4v3h-4z" />}
        <path fill={t} d="M17 30h6v2h-6z" />
        {id === 'B' && <path fill={c} d="M6 5h3v2h3v2H6zM34 5h-3v2h-3v2h6z" />}
        {id === 'C' && <path fill={d} d="M5 10h4V8H7V6H5zM35 10h-4V8h2V6h2z" />}
      </g>
    </svg>
  )
}

function ridge(values: number[], phase: number) {
  const gap = 600 / (values.length - 1)
  let path = 'M0 265'
  for (let x = 0; x < 600; x += 5) {
    const a = Math.floor(x / gap)
    const y =
      values[a] +
      (values[a + 1] - values[a]) * (x / gap - a) +
      Math.sin(x * 0.061 + phase) * 5 +
      Math.sin(x * 0.16 + phase) * 2
    path += 'V' + 5 * Math.round(y / 5) + 'h5'
  }
  return path + 'V265Z'
}
function Hills({ side = 0 }: { side?: number }) {
  return (
    <>
      <path
        d={ridge(
          [
            104,
            136,
            92 + side * 38,
            138 - side * 50,
            183 - side * 35,
            132 + side * 37,
            164,
            200,
            175,
            211,
            234,
            247,
            263,
          ],
          2 + side,
        )}
        fill="var(--far)"
      />
      <path
        d={ridge([135, 158, 172, 140, 182, 197, 158, 188, 225, 205, 225, 248, 265], 10)}
        fill="var(--mid)"
      />
      <path
        d={ridge([166, 179, 190, 208, 186, 208, 225, 219, 236, 249, 251, 260, 265], 5)}
        fill="var(--near)"
      />
      {Array.from({ length: 42 }, (_, i) => {
        const x = i * 10,
          y = 192 + x * 0.17 + Math.sin(i * 0.16) * 8
        const height = 0.38 + Math.pow(Math.cos((i + side) * 12.384), 6) * 0.77
        return (
          <path
            key={i}
            fill="var(--pine)"
            transform={`translate(${x} ${Math.round(y)}) scale(${height})`}
            d="M0 0h-20v-33h8v-5h4v-4h4v-4h-4v-4h4v-5h3v-8h4v8h3v5h4v4H6v4h4v4h4v5h8V0Z"
            opacity={1}
          />
        )
      })}
      <path
        d={ridge([161, 184, 189, 207, 210, 221, 220, 246, 237, 249, 259, 260, 265], 6)}
        fill="var(--pine)"
      />
      {[
        [5, 42, 1],
        [158, 65, 0.68],
        [315, 25, 0.52],
      ].map(([x, y, s], i) => (
        <g key={x} transform={`translate(${x} ${y}) scale(${s})`}>
          <g
            className="cloud-drift"
            style={{
              animationDelay: '-' + (2.2 + i * 3.4 + side * 4.6) + 's',
              animationDuration: 12 + i * 3 + 's',
            }}
          >
            <path fill="var(--mid)" d="M0 30h16v-7h11V10h10V4h26v8h11v11h14v7h18v6H0z" />
            <path fill="var(--far)" d="M6 30h10v-9h11V9h10V3h25v8h10v10h16v9z" />
          </g>
        </g>
      ))}
    </>
  )
}
export const Landscape = memo(function Landscape() {
  return (
    <div className="scene" aria-hidden>
      <svg viewBox="0 0 1200 265" preserveAspectRatio="none" shapeRendering="crispEdges">
        <defs>
          <linearGradient id="haze" x1="0" x2="0" y1="0" y2="1">
            <stop stopColor="white" offset=".47" />
            <stop stopColor="white" stopOpacity="0" offset="1" />
          </linearGradient>
          <mask id="fade">
            <rect width="1200" height="265" fill="url(#haze)" />
          </mask>
        </defs>
        <g mask="url(#fade)">
          <Hills />
          <g transform="translate(1200 -4) scale(-1 1)">
            <Hills side={1} />
          </g>
        </g>
      </svg>
    </div>
  )
})
export function Hero() {
  const [paused, setPaused] = useState(() => localStorage.getItem('relay.pauseWelcome') === 'yes')
  const { t } = useI18n()
  const label = t(paused ? 'Resume welcome animation' : 'Pause welcome animation')
  return (
    <div className="relative flex justify-center items-center h-[108px] mb-4">
      <div className="relative">
        <Bot size={100} hero />
        <button
          type="button"
          className="motion-toggle"
          title={label}
          aria-label={label}
          data-paused={paused}
          onClick={() => {
            localStorage.setItem('relay.pauseWelcome', paused ? 'no' : 'yes')
            setPaused(!paused)
          }}
        >
          {paused ? <Play /> : <Pause />}
        </button>
        <svg
          className="absolute -left-12 top-0 pointer-events-none"
          aria-hidden
          width="196"
          height="100"
          viewBox="0 0 196 100"
          shapeRendering="crispEdges"
        >
          <path className="spark" fill="#f5b535" d="M24 24h4v7h6v4h-6v7h-4v-7h-6v-4h6z" />
          <path className="spark" fill="#f5b535" d="M158 60h3v5h5v3h-5v5h-3v-5h-5v-3h5z" />
          <path className="spark" fill="#7197ff" d="M153 8h4v6h7v4h-7v7h-4v-7h-6v-4h6z" />
          <path className="spark" fill="#7197ff" d="M34 67h4v4h-4z" />
          <path className="spark" fill="#7197ff" d="M179 48h4v4h-4z" />
        </svg>
      </div>
    </div>
  )
}
