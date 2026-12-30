import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import {
  ArrowRight,
  Check,
  CircleAlert,
  Copy,
  Download,
  Eye,
  EyeOff,
  KeyRound,
  LoaderCircle,
  LockKeyhole,
  LogOut,
  Moon,
  ShieldCheck,
  Smartphone,
  Sun,
} from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import { useI18n } from './i18n'
import { LanguagePicker } from './LanguagePicker'
import { Hero, Landscape } from './art'
import { Dialog } from './components'
import { auth, type Session } from './session'
import './auth.css'

function Password({ name, label }: { name: string; label: string }) {
  const { t } = useI18n()
  const [visible, show] = useState(false)
  return (
    <div className="field auth-password">
      <label htmlFor={'auth-' + name}>{t(label)}</label>
      <div className="relative">
        <LockKeyhole aria-hidden />
        <input
          id={'auth-' + name}
          name={name}
          type={visible ? 'text' : 'password'}
          autoComplete={name === 'password' ? 'current-password' : 'new-password'}
          spellCheck={false}
          autoCapitalize="none"
          required
        />
        <button
          className="icon"
          type="button"
          aria-label={t(visible ? 'Hide password' : 'Show password')}
          aria-controls={'auth-' + name}
          onClick={() => show(!visible)}
        >
          {visible ? <EyeOff /> : <Eye />}
        </button>
      </div>
    </div>
  )
}

function Code({ allowRecovery = true }: { allowRecovery?: boolean }) {
  const { t } = useI18n()
  const [recovery, change] = useState(false)
  return (
    <div>
      <label className="field">
        {t(recovery ? 'Recovery code' : 'Authenticator code')}
        <input
          className={recovery ? 'auth-recovery' : 'auth-digits'}
          key={String(recovery)}
          name="code"
          autoComplete="one-time-code"
          spellCheck={false}
          autoCapitalize="none"
          inputMode={recovery ? 'text' : 'numeric'}
          placeholder={recovery ? 'XXXX-XXXX-XXXX-XXXX' : '000000'}
          required
          pattern={recovery ? undefined : ' *([0-9] *){6}'}
        />
      </label>
      {allowRecovery && (
        <button className="auth-link" type="button" onClick={() => change(!recovery)}>
          {t(recovery ? 'Use an authenticator code' : 'Use a recovery code')}
        </button>
      )}
    </div>
  )
}

type Action = 'login' | 'password' | 'verify' | 'enroll' | 'enable' | 'disable'
type AuthResult = Awaited<ReturnType<typeof auth>>

function AuthForm({
  session,
  action,
  submit,
  close,
  success,
  children,
}: {
  session: Session
  action: Action
  submit: string
  close?: () => void
  success?: (result: AuthResult) => void
  children?: ReactNode
}) {
  const { t } = useI18n()
  const [error, fail] = useState('')
  const [pending, busy] = useState(false)
  const [until, lock] = useState(0)
  const [seconds, countdown] = useState(0)
  const blocked = pending || seconds > 0
  useEffect(() => {
    if (!until) return
    const update = () => {
      const remaining = Math.max(0, Math.ceil((until - Date.now()) / 1000))
      countdown(remaining)
      if (!remaining) lock(0)
    }
    update()
    const timer = setInterval(update, 1000)
    return () => clearInterval(timer)
  }, [until])
  async function request(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (blocked) return
    const fields = new FormData(e.currentTarget)
    const data: Record<string, string> = {}
    for (const name of ['password', 'newPassword', 'code']) {
      if (fields.has(name)) data[name] = String(fields.get(name))
    }
    if (action === 'password') {
      const next = data.newPassword.normalize('NFC')
      if (
        [...next.trim()].length < 8 ||
        [...next].length > 128 ||
        next === data.password?.normalize('NFC')
      )
        return fail('Use a different password with 8 to 128 characters.')
      if (data.newPassword !== fields.get('confirmPassword')) return fail('Passwords do not match.')
    }
    if (data.code) data.code = data.code.replace(/\s/g, '')
    await send(action, data)
  }
  async function send(path: Action | 'logout', data?: object) {
    busy(true)
    fail('')
    try {
      const response = await auth(path, data)
      if (path !== 'logout') success?.(response)
    } catch (e) {
      const reason = e as Error & { retryAfter?: number }
      if (reason.retryAfter) lock(Date.now() + reason.retryAfter * 1000)
      else fail(reason.message)
    } finally {
      busy(false)
    }
  }
  return (
    <form
      className="auth-form"
      method="post"
      onSubmit={request}
      onInput={(e) => {
        if (e.target instanceof HTMLInputElement) e.target.setCustomValidity('')
        fail('')
      }}
      onInvalid={(e) => {
        if (e.target instanceof HTMLInputElement)
          e.target.setCustomValidity(
            t(
              e.target.validity.valueMissing
                ? 'Fill in this field.'
                : 'Enter the six-digit code from your authenticator app.',
            ),
          )
      }}
    >
      {children}
      <fieldset disabled={pending}>
        {action === 'login' ? (
          <Password name="password" label="Password" />
        ) : action === 'verify' ? (
          <Code />
        ) : action === 'enable' ? (
          <Code allowRecovery={false} />
        ) : (
          <>
            {session.stage === 'ready' && <Password name="password" label="Current password" />}
            {action === 'password' && (
              <>
                <div>
                  <Password name="newPassword" label="New password" />
                  <small className="block mt-1">{t('Use 8 to 128 characters.')}</small>
                </div>
                <Password name="confirmPassword" label="Confirm new password" />
              </>
            )}
            {session.twoFactor && session.stage === 'ready' && <Code />}
          </>
        )}
      </fieldset>
      {(error || seconds > 0) && (
        <p role={seconds ? 'timer' : 'alert'} className="auth-error">
          <CircleAlert />
          {seconds ? t('Too many attempts. Try again in {seconds} s.', { seconds }) : t(error)}
        </p>
      )}
      <div className="auth-actions">
        {close && (
          <button type="button" onClick={close} disabled={pending} className="btn">
            {t('Cancel')}
          </button>
        )}
        <button
          className={action === 'disable' ? 'btn danger' : 'btn primary'}
          type="submit"
          disabled={blocked}
        >
          {pending && <LoaderCircle className="animate-spin" />}
          {t(submit)}
          {!close && !pending && <ArrowRight />}
        </button>
      </div>
      {!close && action !== 'login' && (
        <button type="button" className="auth-link" disabled={pending} onClick={() => void send('logout')}>
          {t('Back to sign in')}
        </button>
      )}
    </form>
  )
}

export function Login({ session, dark, toggle }: { session: Session; dark: boolean; toggle: () => void }) {
  const { t } = useI18n()
  const stage = session.stage
  if (stage === 'ready') return null
  const [heading, hint, submit] = {
    login: [
      'Sign in to Relay',
      session.firstLogin
        ? 'First time? Use the temporary password in the README.'
        : 'Enter your workspace password.',
      'Sign in',
    ],
    password: [
      'Create your password',
      'Replace the temporary password to open your workspace.',
      'Save and continue',
    ],
    verify: ['Two-factor authentication', 'Use your authenticator app or a saved recovery code.', 'Verify'],
  }[stage]
  return (
    <div className="auth-screen">
      <header>
        <div className="brand">
          <img src="/relay.svg" alt="" />
          Relay
        </div>
        <div className="flex items-center gap-3">
          <LanguagePicker />
          <span className="divider" />
          <button
            type="button"
            className="icon"
            aria-label={t(dark ? 'Light mode' : 'Dark mode')}
            onClick={toggle}
          >
            {dark ? <Sun /> : <Moon />}
          </button>
        </div>
      </header>
      <main className="welcome auth-welcome">
        <div className="auth-content">
          <Landscape />
          <Hero />
          <h1>{t(heading)}</h1>
          <p className="muted">{t(hint)}</p>
          <AuthForm key={stage} action={stage} session={session} submit={submit} />
        </div>
      </main>
    </div>
  )
}

function RecoveryCodes({ codes, done }: { codes: string[]; done: () => void }) {
  const { t } = useI18n()
  const [copyStatus, status] = useState('')
  const dialog = useRef<HTMLDialogElement>(null)
  const text = codes.join('\n')
  useEffect(() => {
    const element = dialog.current!
    element.showModal()
    return () => element.close()
  }, [])
  async function copy() {
    try {
      await navigator.clipboard.writeText(text)
      status('Copied')
    } catch {
      status('Copy failed')
    }
  }
  function download() {
    const link = document.createElement('a')
    const url = URL.createObjectURL(new Blob([text + '\n'], { type: 'text/plain' }))
    link.href = url
    link.download = 'relay-recovery-codes.txt'
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 15000)
  }
  return (
    <dialog
      className="auth-backup"
      ref={dialog}
      aria-labelledby="recovery-title"
      onCancel={(e) => e.preventDefault()}
    >
      <h2 id="recovery-title">{t('Save your recovery codes')}</h2>
      <p className="muted">
        {t('2FA is on. Keep these codes somewhere safe. Each works once and you won’t see them again.')}
      </p>
      <div className="auth-codes">
        {codes.map((code) => (
          <code key={code}>{code}</code>
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        <button className="btn" onClick={copy}>
          {copyStatus === 'Copied' ? <Check /> : <Copy />}
          {t(copyStatus || 'Copy codes')}
        </button>
        <button className="btn" onClick={download}>
          <Download />
          {t('Download codes')}
        </button>
      </div>
      <button type="button" className="btn primary w-full" onClick={done}>
        {t('I’ve saved my codes')}
      </button>
    </dialog>
  )
}

export function Security({ session }: { session: Session }) {
  const { t } = useI18n()
  const [mode, open] = useState<'password' | 'enroll' | 'enable' | 'disable'>()
  const [setup, enroll] = useState<{ secret: string; uri: string }>()
  const [codes, save] = useState<string[]>()
  const [saved, notice] = useState('')
  const [error, fail] = useState('')
  const enabled = session.twoFactor
  function close() {
    open(undefined)
    enroll(undefined)
  }
  function success({ uri, secret, recoveryCodes }: AuthResult) {
    if (uri && secret) {
      enroll({ uri, secret })
      open('enable')
      return
    }
    if (recoveryCodes) save(recoveryCodes)
    if (mode === 'password') notice('Password changed.')
    close()
  }
  const heading =
    mode === 'password' ? 'Change password' : mode === 'disable' ? 'Disable 2FA' : 'Set up 2FA'
  return (
    <section className="panel auth-security">
      <div>
        <h2>
          <ShieldCheck className="accent" />
          {t('Security')}
        </h2>
        <button
          className="btn"
          onClick={async () => {
            try {
              await auth('logout')
            } catch (e) {
              fail((e as Error).message)
            }
          }}
        >
          <LogOut /> {t('Sign out')}
        </button>
        {error && (
          <span role="alert" className="auth-error">
            {t(error)}
          </span>
        )}
      </div>
      <div>
        <div>
          <b>
            <KeyRound />
            {t('Password')}
          </b>
          {saved && (
            <small role="status" className="accent">
              {t(saved)}
            </small>
          )}
        </div>
        <button
          className="btn"
          onClick={() => {
            notice('')
            open('password')
          }}
        >
          {t('Change password')}
        </button>
      </div>
      <div>
        <div>
          <b>
            <Smartphone />
            {t('Two-factor authentication')}
          </b>
          <small>
            {t(enabled ? 'On' : 'Off')} · {t('Authenticator app')}
          </small>
        </div>
        <button className="btn" onClick={() => open(enabled ? 'disable' : 'enroll')}>
          {t(enabled ? 'Disable 2FA' : 'Set up 2FA')}
        </button>
      </div>
      {mode && (
        <Dialog title={t(heading)} close={close}>
          <AuthForm
            key={mode}
            action={mode}
            session={session}
            submit={mode === 'enroll' ? 'Continue' : mode === 'enable' ? 'Enable 2FA' : heading}
            close={close}
            success={success}
          >
            {mode === 'enroll' && (
              <p className="muted">{t('Confirm your password to connect an authenticator app.')}</p>
            )}
            {mode === 'disable' && (
              <p className="muted">{t('Turning off 2FA also invalidates your recovery codes.')}</p>
            )}
            {mode === 'enable' && setup && (
              <div className="auth-setup">
                <p>{t('Scan this QR code or enter the setup key in your authenticator app.')}</p>
                <QRCodeSVG value={setup.uri} size={180} marginSize={4} title={t('Authenticator setup')} />
                <code>{setup.secret}</code>
              </div>
            )}
          </AuthForm>
        </Dialog>
      )}
      {codes && <RecoveryCodes codes={codes} done={() => save(undefined)} />}
    </section>
  )
}
