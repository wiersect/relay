import { chatUrl } from './api'
import { workspaceFetch } from './session'
import { apiDefaults } from '../engine/endpoints'
import { useEffect, useRef, useState } from 'react'
import {
  Check,
  Download,
  FileText,
  ImagePlus,
  LoaderCircle,
  Mic,
  Paperclip,
  Square,
  Trash2,
  AudioLines,
  X,
  FileArchive,
} from 'lucide-react'
import { Dialog } from './components'
import { useI18n } from './i18n'
import type { Agent } from '../engine/types'
import { nativeMedia, maxVoiceSeconds, type Attachment } from '../engine/media'
import { base64, type Attachments, type DraftFile } from './attachments'
import './media.css'

function FileCard({
  name,
  mime,
  size,
  src,
  remove,
  transcribe,
  transcribed,
}: {
  name: string
  mime: string
  size: number
  src: string
  remove?: () => void
  transcribe?: () => void
  transcribed?: boolean
}) {
  const { t, number } = useI18n()
  const [open, expand] = useState(false)
  const image = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(mime)
  const audio = mime === 'audio/wav'
  const Icon = /\.(zip|tar|gz)$/i.test(name) ? FileArchive : FileText
  const label = t('Download {name}', { name })
  const download = (
    <a
      className="icon"
      href={src + (src.includes('?') ? '&' : '?') + 'download=1'}
      download={name}
      title={label}
      aria-label={label}
    >
      <Download />
    </a>
  )
  const preview = t('Preview {name}', { name })
  const close = t('Remove {name}', { name })
  const format =
    size >= 1048576
      ? number(Math.round((size / 1048576) * 10) / 10) + ' MiB'
      : number(Math.ceil(size / 1024)) + ' KiB'
  return (
    <div className={'media-card ' + (audio ? 'sound-card' : '')}>
      {image ? (
        <button
          type="button"
          title={preview}
          aria-label={preview}
          className="media-thumb"
          onClick={() => expand(true)}
        >
          <img src={src} alt={name} loading="lazy" />
        </button>
      ) : (
        <span className="media-file">{audio ? <AudioLines /> : <Icon />}</span>
      )}
      <div className="min-w-0 flex-1">
        <b title={name}>{audio && name.startsWith('voice-') ? t('Voice note') : name}</b>
        <small>{format}</small>
      </div>
      {transcribe && (
        <button className="transcribe-action" onClick={transcribe} disabled={transcribed}>
          {transcribed ? <Check /> : <AudioLines />}
          {transcribed ? t('Transcript added to your draft.') : t('Transcribe')}
        </button>
      )}
      {remove ? (
        <button title={close} aria-label={close} className="icon" onClick={remove}>
          <X />
        </button>
      ) : (
        download
      )}
      {audio && <audio src={src} controls preload="metadata" aria-label={t('Voice note')} />}
      {open && (
        <Dialog title={name} close={() => expand(false)}>
          <img className="photo-detail" alt={name} src={src} />
        </Dialog>
      )}
    </div>
  )
}
function Staged({ item, state }: { item: DraftFile; state: Attachments }) {
  const [url, set] = useState('')
  useEffect(() => {
    const path = URL.createObjectURL(item.file)
    set(path)
    return () => URL.revokeObjectURL(path)
  }, [item.file])
  const file = item.file
  return url ? (
    <FileCard
      name={file.name}
      size={file.size}
      mime={file.type}
      src={url}
      remove={() => state.remove(item.id)}
      transcribed={item.transcribed}
      transcribe={file.type === 'audio/wav' ? () => state.transcribe(item) : undefined}
    />
  ) : null
}

export function SentFiles({ files, thread }: { thread?: string; files: Attachment[] }) {
  const { t } = useI18n()
  return (
    <div className="sent-media" aria-label={t('Attachments')}>
      {files.map((file) => (
        <FileCard key={file.id} {...file} src={chatUrl('/api/attachments/' + file.id, thread)} />
      ))}
    </div>
  )
}

export function Staging({ state, agent, disabled }: { state: Attachments; agent: Agent; disabled: boolean }) {
  const { t } = useI18n()
  const { items, share } = state
  const audio = items.some((i) => i.file.type === 'audio/wav' && !i.transcribed)
  const grid = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = grid.current
    if (!el) return
    const frame = requestAnimationFrame(() => {
      el.scrollTop = el.scrollHeight
    })
    return () => cancelAnimationFrame(frame)
  }, [items.length])
  const isApi = Object.hasOwn(apiDefaults, agent.provider)
  return (
    <>
      {items.length > 0 && (
        <fieldset disabled={disabled} className="staging">
          <div ref={grid} className="file-grid">
            {items.map((item) => (
              <Staged key={item.id} item={item} state={state} />
            ))}
          </div>
          <div className="file-options">
            {agent.provider === 'mock' ? (
              <span>{t('The mock model can receive files but cannot analyze media.')}</span>
            ) : items.every((i) => i.transcribed) ? (
              <span>
                {t(
                  'Keep a local copy of the audio in chat. Only the transcript will be shared with the model.',
                )}
              </span>
            ) : (
              <>
                <label>
                  <input type="checkbox" checked={share} onChange={(e) => state.setShare(e.target.checked)} />
                  {t('Share contents with the Coordinator')}
                </label>
                <span>
                  {t(
                    !share
                      ? 'Only names and sizes will be sent to the model.'
                      : !isApi
                        ? 'This provider only receives text excerpts and file details.'
                        : audio
                          ? nativeMedia(agent.provider, 'audio/wav')
                            ? 'Send audio to the model only if it supports voice input.'
                            : 'This provider cannot listen to voice notes. Transcribe the audio first.'
                          : 'Some formats may be unavailable to this model.',
                  )}
                </span>
              </>
            )}
          </div>
        </fieldset>
      )}
      {state.busy && (
        <div role="status" className="media-message">
          <LoaderCircle className="animate-spin" />
          {t('Preparing files…')}
        </div>
      )}
      {state.error && (
        <div role="alert" className="media-message error">
          {t(state.error, { max: 24000 })}
          <button className="icon ml-auto" aria-label={t('Close')} onClick={() => state.fail('')}>
            <X />
          </button>
        </div>
      )}
    </>
  )
}

export function Pickers({ state, disabled }: { state: Attachments; disabled: boolean }) {
  const { t } = useI18n()
  const files = useRef<HTMLInputElement>(null),
    photos = useRef<HTMLInputElement>(null)
  const select = (e: React.ChangeEvent<HTMLInputElement>) => {
    void state.add(Array.from(e.target.files ?? []))
    e.target.value = ''
  }
  return (
    <div className="pickers">
      <input hidden multiple type="file" ref={files} onChange={select} />
      <input hidden multiple type="file" ref={photos} accept="image/*" onChange={select} />
      <button
        className="icon"
        title={t('Attach files')}
        aria-label={t('Attach files')}
        disabled={state.full || disabled}
        onClick={() => files.current?.click()}
      >
        <Paperclip />
      </button>
      <button
        className="icon"
        title={t('Add photos')}
        aria-label={t('Add photos')}
        disabled={state.full || disabled}
        onClick={() => photos.current?.click()}
      >
        <ImagePlus />
      </button>
    </div>
  )
}

export function Microphone({ state, disabled }: { state: Attachments; disabled: boolean }) {
  const { t } = useI18n()
  if (state.recording === undefined)
    return (
      <button
        className="icon mic-button"
        aria-label={t('Record voice note')}
        title={t('Record voice note')}
        disabled={disabled || state.full}
        onClick={state.record}
      >
        <Mic />
      </button>
    )
  const time = Math.min(maxVoiceSeconds, state.seconds)
  return (
    <div className="record-controls">
      <button
        className="icon"
        onClick={state.cancel}
        title={t('Cancel recording')}
        aria-label={t('Cancel recording')}
      >
        <Trash2 />
      </button>
      <span className="record-state" role="status">
        <i />
        {state.recording ? t('Recording…') : t('Starting microphone…')}
      </span>
      <span className="record-clock" title={t('Voice notes are limited to 90 seconds.')}>
        {Math.floor(time / 60)}:{String(time % 60).padStart(2, '0')}
      </span>
      <button
        className="record-stop"
        title={t('Stop recording')}
        aria-label={t('Stop recording')}
        disabled={!state.recording}
        onClick={state.stop}
      >
        <Square fill="currentColor" />
      </button>
    </div>
  )
}

export function Transcription({
  agents,
  item,
  onText,
  close,
}: {
  agents: Agent[]
  item: DraftFile
  onText: (text: string) => void
  close: () => void
}) {
  const { t, event } = useI18n()
  const available = agents.filter(
    (a) => ['openai', 'responses', 'local'].includes(a.provider) || (a.provider === '9router' && !!a.baseUrl),
  )
  const [id, choose] = useState(available[0]?.id)
  const [model, setModel] = useState('whisper-1')
  const [error, fail] = useState('')
  const [busy, working] = useState(false)
  const abort = useRef<AbortController | null>(null)
  useEffect(() => () => abort.current?.abort(), [])
  const agent = available.find((a) => a.id === id)
  async function submit() {
    if (!agent || busy) return
    working(true)
    fail('')
    const controller = new AbortController()
    abort.current = controller
    try {
      const res = await workspaceFetch('/api/transcribe', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-relay': '1' },
        body: JSON.stringify({
          agent: id,
          model: model.trim(),
          baseUrl: agent.baseUrl,
          provider: agent.provider,
          data: await base64(item.file),
        }),
        signal: controller.signal,
      })
      const result = await res.json()
      if (!res.ok) throw Error(result.error)
      if (!controller.signal.aborted) {
        onText(result.text)
        close()
      }
    } catch (e) {
      if (!controller.signal.aborted) fail((e as Error).message)
    } finally {
      working(false)
    }
  }
  return (
    <Dialog title={t('Transcribe voice note')} close={close}>
      {available.length ? (
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
        >
          <label className="field">
            {t('Agent')}
            <select value={id} disabled={busy} onChange={(e) => choose(e.target.value)}>
              {available.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            {t('Transcription model')}
            <input
              value={model}
              onChange={(e) => setModel(e.target.value)}
              disabled={busy}
              required
              maxLength={150}
            />
          </label>
          {agent && (
            <div className="muted text-sm break-words">
              {t('This sends the audio to {endpoint}. The provider may charge separately.', {
                endpoint: agent.baseUrl || apiDefaults[agent.provider as keyof typeof apiDefaults],
              })}
            </div>
          )}
          {error && (
            <div className="media-message error" role="alert">
              {event(error)}
            </div>
          )}
          <div className="flex justify-end gap-2">
            <button type="button" className="btn" onClick={close}>
              {t('Cancel')}
            </button>
            <button className="btn primary" disabled={busy || !agent || !model.trim()}>
              {t(busy ? 'Transcribing…' : 'Transcribe')}
            </button>
          </div>
        </form>
      ) : (
        <div className="space-y-4">
          <div>{t('Use an OpenAI-compatible or local agent to transcribe voice notes.')}</div>
          <button className="btn" onClick={close}>
            {t('Close')}
          </button>
        </div>
      )}
    </Dialog>
  )
}
