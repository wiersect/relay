import { useEffect, useRef, type ReactNode } from 'react'
import { RefreshCw, X } from 'lucide-react'
import { useI18n } from './i18n'
import { Bot } from './art'
import type { Agent } from '../engine/types'
export function Dialog({
  title,
  children,
  close,
}: {
  title: string
  children: ReactNode
  close: () => void
}) {
  const { t } = useI18n()
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    ref.current?.showModal()
    return () => ref.current?.close()
  }, [])
  return (
    <dialog
      ref={ref}
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <div>
        <div className="bar sticky top-0 z-10">
          <h2>{title}</h2>
          <button className="icon" onClick={close} aria-label={t('Close')}>
            <X />
          </button>
        </div>
        <div className="p-5 sm:p-6">{children}</div>
      </div>
    </dialog>
  )
}
export function Avatar({ id, size = 38, online = false }: { id: string; size?: number; online?: boolean }) {
  return (
    <span className={'avatar avatar' + ((id.charCodeAt(0) - 65) % 4)} style={{ width: size, height: size }}>
      <Bot id={id} size={Math.round(size * 0.74)} />
      {online && <i />}
    </span>
  )
}
export function AgentLine({ agent, activity }: { agent: Agent; activity?: string }) {
  const { event, role, t } = useI18n()
  if (agent.disabled) activity = undefined
  const text = agent.disabled
    ? t('Offline') + ' · ' + role(agent.role)
    : activity
      ? event(activity)
      : role(agent.role)
  return (
    <>
      <Avatar id={agent.id} online={!!activity} />
      <span className="min-w-0 flex-1 text-left">
        <b className="block truncate">{agent.name}</b>
        <small title={text} className={'block truncate ' + (activity ? 'accent' : '')}>
          {text}
        </small>
      </span>
    </>
  )
}

// Old tabs can request a bundle removed during an upgrade. Leave the rest of
// the workspace usable and let the owner decide when to discard drafts.
export function ReloadPanel() {
  const { t } = useI18n()
  return (
    <div className="panel m-4 p-5 space-y-3 self-start" role="alert">
      <p>{t('This section could not load. Save any drafts before reloading Relay.')}</p>
      <button className="btn" type="button" onClick={() => window.location.reload()}>
        <RefreshCw />
        {t('Reload Relay')}
      </button>
    </div>
  )
}
