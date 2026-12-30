import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import {
  Archive,
  ArrowUpCircle,
  Check,
  CircleAlert,
  Database,
  Download,
  ExternalLink,
  FileLock2,
  HardDrive,
  LoaderCircle,
  RefreshCw,
  ShieldCheck,
  Upload,
} from 'lucide-react'
import type { Board } from '../engine/types'
import { Dialog } from './components'
import { useI18n } from './i18n'
import { workspaceFetch, type Session } from './session'
import './maintenance.css'

type Status = {
  version: string
  repository: string
  pinned: boolean
  staged?: string
  canStage: boolean
  backups: number
  schema: number
  configVersion: number
  busy: boolean
}
type Release = { repository: string; version: string; url: string; newer: boolean; canInstall: boolean }
type Preview = {
  token: string
  createdAt: number
  agents: number
  tasks: number
  files: number
  messages: number
}
type Operation = 'export' | 'inspect' | 'import' | 'stage'
const titles = {
  export: 'Export database',
  inspect: 'Import database',
  import: 'Replace workspace',
  stage: 'Install on restart',
}

async function request(path: string, data?: object, file?: File, signal?: AbortSignal) {
  const init: RequestInit = { signal }
  if (data) {
    init.method = 'POST'
    init.headers = {
      'x-relay': '1',
      ...(file
        ? {
            'x-relay-passphrase': encodeURIComponent((data as { passphrase: string }).passphrase),
            'content-type': 'application/octet-stream',
          }
        : { 'content-type': 'application/json' }),
    }
    init.body = file || JSON.stringify(data)
  }
  const response = await workspaceFetch('/api/' + path, init).catch(() => {
    throw Error('Request failed')
  })
  if (!response.ok) {
    const result = await response.json().catch(() => ({}))
    throw Error(result.error || 'Request failed')
  }
  return response
}
async function json<T>(path: string, data?: object, signal?: AbortSignal): Promise<T> {
  return (await request(path, data, undefined, signal)).json()
}
function Notice({ error, children }: { error?: string; children?: ReactNode }) {
  const { t } = useI18n()
  if (!error && !children) return null
  return (
    <div role={error ? 'alert' : 'status'} className={'maint-notice ' + (error ? 'maint-error' : 'accent')}>
      {error ? <CircleAlert /> : <Check />}
      <span>{error ? t(error) : children}</span>
    </div>
  )
}

function BackupFile() {
  const { t } = useI18n()
  const [name, select] = useState('')
  return (
    <label className="field">
      {t('Backup file')}
      <span className="maint-picker">
        <input
          type="file"
          name="file"
          aria-label={t('Backup file')}
          required
          accept=".relay"
          onChange={(e) => select(e.currentTarget.files?.[0]?.name ?? '')}
        />
        <Upload className="accent" />
        <span className="accent">{t('Choose file')}</span>
        <small className="min-w-0 truncate" title={name}>
          {name || '.relay · ≤ 128 MiB'}
        </small>
      </span>
    </label>
  )
}

function PreviewDetails({ preview }: { preview: Preview }) {
  const { t, number, locale } = useI18n()
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(
    preview.createdAt,
  )
  return (
    <div className="maint-preview">
      <b className="flex items-center gap-2">
        <FileLock2 className="accent" />
        {date}
      </b>
      <dl className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        {(
          [
            ['agents', 'Agents'],
            ['tasks', 'Tasks'],
            ['files', 'Files'],
            ['messages', 'Messages'],
          ] as const
        ).map(([key, label]) => (
          <div key={key}>
            <dt className="muted text-xs">{t(label)}</dt>
            <dd>{number(preview[key])}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

function MaintenanceDialog({
  initial,
  session,
  release,
  close,
  complete,
}: {
  initial: Exclude<Operation, 'import'>
  session: Session
  release?: Release
  close: () => void
  complete: (version?: string) => void
}) {
  const { t } = useI18n()
  const [preview, show] = useState<Preview>()
  const [error, fail] = useState('')
  const [pending, wait] = useState(false)
  const [recovery, recover] = useState(false)
  const mode: Operation = preview ? 'import' : initial
  const title = t(titles[mode])
  const back = () => {
    fail('')
    recover(false)
    show(undefined)
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (pending) return
    const fields = new FormData(e.currentTarget)
    const field = (key: string) => String(fields.get(key) ?? '')
    fail('')
    wait(true)
    try {
      if (mode === 'export' || mode === 'inspect') {
        const passphrase = field('passphrase')
        if ([...passphrase.trim()].length < 8 || [...passphrase].length > 128)
          throw Error('Use a backup password with 8 to 128 characters.')
        if (mode === 'export') {
          if (passphrase !== field('confirm')) throw Error('Passwords do not match.')
          const result = await request('database/export', { passphrase })
          const link = document.createElement('a')
          link.href = URL.createObjectURL(await result.blob())
          link.download = 'relay-' + new Date().toISOString().slice(0, 10) + '.relay'
          link.click()
          setTimeout(() => URL.revokeObjectURL(link.href), 60000)
          complete()
          return
        }
        const file = fields.get('file')
        if (!(file instanceof File) || !file.size) throw Error('Choose a .relay backup file.')
        if (file.size > 128 * 1024 * 1024) throw Error('The backup exceeds 128 MiB.')
        const result = await request('database/inspect', { passphrase }, file)
        show(await result.json())
        return
      }
      const credentials = { password: field('password'), code: field('code').replace(/\s/g, '') }
      if (session.twoFactor && !recovery && !/^\d{6}$/.test(credentials.code))
        throw Error('Enter the six-digit code from your authenticator app.')
      if (preview) {
        await request('database/import', { ...credentials, token: preview.token })
        window.location.reload()
      } else if (release) {
        const result = await json<{ staged: string }>('updates/stage', {
          ...credentials,
          version: release.version,
        })
        complete(result.staged)
      }
    } catch (e) {
      fail((e as Error).message)
    } finally {
      wait(false)
    }
  }
  return (
    <Dialog title={title} close={close}>
      <form
        key={mode}
        method="post"
        className="maint-form"
        onSubmit={submit}
        autoComplete="off"
        onInput={(e) => {
          if (e.target instanceof HTMLInputElement) e.target.setCustomValidity('')
          fail('')
        }}
        onInvalid={(e) => {
          if (e.target instanceof HTMLInputElement)
            e.target.setCustomValidity(
              t(e.target.type === 'file' ? 'Choose a .relay backup file.' : 'Fill in this field.'),
            )
        }}
      >
        <fieldset className="space-y-4 min-w-0" disabled={pending}>
          {mode === 'export' || mode === 'inspect' ? (
            <>
              {mode === 'inspect' ? (
                <BackupFile />
              ) : (
                <p className="muted">
                  {t('Keep this password safe. You need it to open the encrypted backup.')}
                </p>
              )}
              <label className="field">
                {t('Backup password')}
                <input
                  name="passphrase"
                  type="password"
                  autoComplete={mode === 'export' ? 'new-password' : 'off'}
                  required
                />
                <small className="block mt-1">{t('Use 8 to 128 characters.')}</small>
              </label>
              {mode === 'export' && (
                <label className="field">
                  {t('Confirm backup password')}
                  <input name="confirm" type="password" autoComplete="new-password" required />
                </label>
              )}
              <div className="maint-caption">
                <ShieldCheck />
                {t('Backups for transfer exclude login details, API keys and local configuration.')}
              </div>
            </>
          ) : (
            <>
              {preview ? (
                <>
                  <PreviewDetails preview={preview} />
                  <p className="maint-caution">
                    {t(
                      'Relay will save a local snapshot, then replace this workspace and clear provider and MCP keys. Your login and 2FA stay the same.',
                    )}
                  </p>
                  <small className="block">
                    {t('The preview expires in 5 minutes or if the workspace changes.')}
                  </small>
                </>
              ) : (
                release && (
                  <>
                    <p>
                      <strong>
                        {release.repository} · v{release.version}
                      </strong>
                    </p>
                    <p className="muted">
                      {t(
                        'Only install releases from a repository you trust. The new version will run when you restart Relay with npm start.',
                      )}
                    </p>
                  </>
                )
              )}
              <label className="field">
                {t('Current password')}
                <input name="password" type="password" autoComplete="current-password" required />
              </label>
              {session.twoFactor && (
                <div>
                  <label className="field">
                    {t(recovery ? 'Recovery code' : 'Authenticator code')}
                    <input
                      key={String(recovery)}
                      name="code"
                      inputMode={recovery ? 'text' : 'numeric'}
                      autoComplete="one-time-code"
                      spellCheck={false}
                      autoCapitalize="none"
                      required
                    />
                  </label>
                  <button
                    type="button"
                    className="auth-link"
                    onClick={() => {
                      recover(!recovery)
                      fail('')
                    }}
                  >
                    {t(recovery ? 'Use an authenticator code' : 'Use a recovery code')}
                  </button>
                </div>
              )}
            </>
          )}
          <Notice error={error} />
          <div className="maint-actions justify-end">
            <button type="button" className="btn" onClick={preview ? back : close}>
              {t(preview ? 'Back' : 'Cancel')}
            </button>
            <button type="submit" className={'btn ' + (preview ? 'danger' : 'primary')}>
              {pending ? <LoaderCircle className="animate-spin" /> : preview ? <Upload /> : null}
              {mode === 'inspect' ? t('Preview backup') : title}
            </button>
          </div>
        </fieldset>
      </form>
    </Dialog>
  )
}

function Updates({ info, stage }: { info: Status; stage: (release: Release) => void }) {
  const { t } = useI18n()
  const [repository, input] = useState(info.repository || 'wiersect/relay')
  const [saved, remember] = useState(info.repository)
  const [release, show] = useState<Release>()
  const [error, fail] = useState('')
  const [checking, wait] = useState(false)
  async function check(repository: string, signal?: AbortSignal) {
    wait(true)
    fail('')
    show(undefined)
    try {
      const result = await json<Release>('updates/check', { repository, automatic: !!signal }, signal)
      if (signal?.aborted) return
      input(result.repository)
      remember(result.repository)
      if (result.repository) show(result)
    } catch (e) {
      if (!signal?.aborted) fail((e as Error).message)
    } finally {
      if (!signal?.aborted) wait(false)
    }
  }
  useEffect(() => {
    if (!info.repository) return
    const controller = new AbortController()
    void check(info.repository, controller.signal)
    return () => controller.abort()
  }, [info.repository])
  const install = info.pinned && info.canStage && release?.newer && release.canInstall && !info.staged
  return (
    <section className="panel p-4 sm:p-6 space-y-4 maint-section">
      <div className="maint-head">
        <h2>
          <ArrowUpCircle className="accent" />
          {t('Software updates')}
        </h2>
        <span className="maint-version">Relay v{info.version}</span>
      </div>
      <form
        className="maint-repo"
        onSubmit={(e) => {
          e.preventDefault()
          if (!checking && repository.trim()) void check(repository.trim())
        }}
      >
        <label className="field min-w-0 flex-1">
          {t('GitHub repository')}
          <input
            name="repository"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            placeholder="wiersect/relay"
            value={repository}
            readOnly={info.pinned}
            disabled={checking}
            onChange={(e) => {
              input(e.target.value)
              show(undefined)
              fail('')
            }}
          />
        </label>
        <div className="maint-actions">
          {!!saved && !info.pinned && (
            <button type="button" className="btn" disabled={checking} onClick={() => check('')}>
              {t('Clear')}
            </button>
          )}
          <button className="btn" type="submit" disabled={checking || !repository.trim()}>
            <RefreshCw className={checking ? 'animate-spin' : ''} />
            {t('Check for updates')}
          </button>
        </div>
      </form>
      {info.staged && (
        <Notice>
          {t('Version {version} is ready. Restart Relay with npm start.', { version: info.staged })}
        </Notice>
      )}
      <Notice error={error} />
      {release && (
        <div className="maint-release">
          <b role="status" className="accent">
            {release.newer
              ? t('Version {version} is available.', { version: release.version })
              : t('Relay is up to date.')}
          </b>
          <div className="maint-actions">
            <a target="_blank" rel="noopener noreferrer" href={release.url} className="btn">
              <ExternalLink />
              {t('View release')}
            </a>
            {install && (
              <button className="btn primary" disabled={info.busy} onClick={() => stage(release)}>
                {t('Install on restart')}
              </button>
            )}
          </div>
        </div>
      )}
      {!info.staged && !install && (
        <small className="block">
          {t(
            info.pinned && !info.canStage
              ? 'Launch Relay with npm start to install updates here.'
              : 'Relay checks the saved repository when you open Settings. To install here, set updateRepository in relay.config.json and publish a verified relay.zip.',
          )}
        </small>
      )}
    </section>
  )
}

export function Maintenance({ board, session }: { board: Board; session: Session }) {
  const { t } = useI18n()
  const [info, set] = useState<Status>()
  const [load, reload] = useState(0)
  const [error, fail] = useState('')
  const [notice, tell] = useState('')
  const [waiting, wait] = useState(false)
  const [operation, open] = useState<Exclude<Operation, 'import'>>()
  const [release, select] = useState<Release>()
  const working = !!(
    board.replying ||
    board.approvals.length ||
    Object.keys(board.activity).length ||
    board.tasks.some(
      (task) => task.status === 'Running' || task.status === 'Pending' || task.status === 'Blocked',
    )
  )
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    fail('')
    json<Status>('maintenance', undefined, signal)
      .then((status) => {
        if (!signal.aborted) set(status)
      })
      .catch(() => {
        if (!signal.aborted) fail('Request failed')
      })
    return () => controller.abort()
  }, [load, working])
  const busy = working || info?.busy
  async function snapshot() {
    wait(true)
    fail('')
    tell('')
    try {
      const result = await json<{ backups: number }>('database/snapshot', {})
      set((old) => old && { ...old, backups: result.backups })
      tell('Local snapshot saved.')
    } catch (e) {
      fail((e as Error).message)
    } finally {
      wait(false)
    }
  }
  function start(mode: Exclude<Operation, 'import'>, release?: Release) {
    tell('')
    fail('')
    select(release)
    open(mode)
  }
  return (
    <>
      {info && <Updates info={info} stage={(release) => start('stage', release)} />}
      <section className="panel p-4 sm:p-6 space-y-4 maint-section">
        <div className="maint-head">
          <h2>
            <Database className="accent" />
            {t('Database & backups')}
          </h2>
          <button
            type="button"
            className="icon"
            aria-label={t('Refresh status')}
            onClick={() => reload((n) => n + 1)}
          >
            <RefreshCw />
          </button>
        </div>
        {info ? (
          <>
            <div className="maint-db">
              <div>
                <b className="flex items-center gap-2">
                  <HardDrive />
                  {t('Local snapshots')} · {info.backups}
                </b>
                <small className="block mt-1">
                  {t('Database schema {schema} · Config version {config}', {
                    schema: info.schema,
                    config: info.configVersion,
                  })}
                </small>
              </div>
              <button className="btn" disabled={waiting} onClick={snapshot}>
                {waiting ? <LoaderCircle className="animate-spin" /> : <Archive />}
                {t('Create snapshot')}
              </button>
            </div>
            <div className="maint-actions">
              <button className="btn" disabled={waiting || busy} onClick={() => start('export')}>
                <Download />
                {t('Export database')}
              </button>
              <button className="btn" disabled={waiting || busy} onClick={() => start('inspect')}>
                <Upload />
                {t('Import database')}
              </button>
            </div>
            <small className="block">
              {t('Backups for transfer exclude login details, API keys and local configuration.')}
            </small>
            {busy && <p className="muted">{t('Finish or stop all work before managing backups.')}</p>}
          </>
        ) : (
          !error && <LoaderCircle className="animate-spin" />
        )}
        <Notice error={error}>{notice ? t(notice) : null}</Notice>
      </section>
      {operation && (
        <MaintenanceDialog
          initial={operation}
          session={session}
          release={release}
          close={() => open(undefined)}
          complete={(version) => {
            open(undefined)
            if (version) set((old) => old && { ...old, staged: version })
            else tell('Backup downloaded.')
          }}
        />
      )}
    </>
  )
}
