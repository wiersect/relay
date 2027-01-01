import { useRef, useState, type FormEvent } from 'react'
import { LoaderCircle, Plus } from 'lucide-react'
import type { PanelProps } from './api'
import { Dialog } from './components'
import { useI18n } from './i18n'

export function NewTask({ board, actions, close }: PanelProps & { close: () => void }) {
  const { t, role, locale } = useI18n()
  const workers = board.agents.filter((agent) => agent.id !== 'A' && !agent.disabled)
  const [owner, select] = useState(workers.length === 1 ? workers[0].id : '')
  const worker = workers.find((agent) => agent.id === owner)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const inFlight = useRef(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!worker || inFlight.current) return
    const form = new FormData(event.currentTarget)
    inFlight.current = true
    setBusy(true)
    setFailed(false)
    try {
      const ok = await actions.run('tasks', {
        title: form.get('title'),
        details: form.get('details'),
        owner: worker.id,
        contract: form.get('contract'),
        dependencies: form.getAll('dependencies'),
        locale,
      })
      if (ok) close()
      else setFailed(true)
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }

  return (
    <Dialog
      title={t('New task')}
      close={() => {
        if (!inFlight.current) close()
      }}
    >
      {!workers.length ? (
        <div className="space-y-4">
          <p>{t('Add or enable a worker to assign this task.')}</p>
          <div className="flex flex-wrap justify-end gap-2">
            <button className="btn" onClick={() => actions.go('Agents')}>
              {t('Agents')}
            </button>
            <button className="btn primary" onClick={() => actions.edit()}>
              <Plus />
              {t('Add agent')}
            </button>
          </div>
        </div>
      ) : (
        <form onSubmit={submit} onChange={() => setFailed(false)} className="space-y-5">
          <fieldset disabled={busy} className="min-w-0 space-y-4">
            <label className="field">
              {t('Task title')}
              <input name="title" required maxLength={200} pattern=".*\S.*" autoFocus />
            </label>
            <label className="field">
              {t('Assigned agent')}
              <select
                name="owner"
                required
                value={worker?.id ?? ''}
                onChange={(event) => select(event.target.value)}
              >
                <option value="" disabled>
                  {t('Choose an agent')}
                </option>
                {workers.map((agent) => (
                  <option key={agent.id} value={agent.id}>
                    {agent.name} · {role(agent.role)} · {agent.id}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              {t('Task details')} <small>({t('optional')})</small>
              <textarea name="details" rows={3} maxLength={12000} />
            </label>
            <label className="field">
              {t('API contract')} <small>({t('optional')})</small>
              <textarea
                name="contract"
                rows={2}
                maxLength={32000}
                placeholder={t('Leave blank to preserve existing interfaces.')}
              />
            </label>
            {board.tasks.length > 0 && (
              <fieldset className="min-w-0">
                <legend className="field">
                  {t('Depends on')} <small>({t('optional')})</small>
                </legend>
                <small className="block mt-1 mb-2">
                  {t('Work starts after the selected tasks pass verification.')}
                </small>
                <div className="max-h-36 overflow-auto rounded-lg border border-[var(--line)] divide-y divide-[var(--line)]">
                  {[...board.tasks].reverse().map((task) => (
                    <label
                      key={task.id}
                      className="flex items-center cursor-pointer gap-2 px-3 py-2 text-sm hover:bg-[var(--hover)]"
                    >
                      <input
                        type="checkbox"
                        className="shrink-0 accent-[var(--blue)] size-4"
                        name="dependencies"
                        value={task.id}
                      />
                      <small className="font-mono">{task.id}</small>
                      <span className="min-w-0 flex-1">{task.title}</span>
                      <span className={'status ' + task.status}>
                        {t(task.held ? 'On hold' : task.status)}
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>
            )}
          </fieldset>
          {worker?.provider === 'mock' && (
            <p className="muted text-sm">{t('The mock worker will write a sample report for this task.')}</p>
          )}
          {failed && (
            <p className="text-sm text-[var(--bad)]" role="alert">
              {t('Could not create the task. Review the assignment and try again.')}
            </p>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            <button className="btn" type="button" disabled={busy} onClick={close}>
              {t('Cancel')}
            </button>
            <button className="btn primary" type="submit" disabled={busy || !worker}>
              {busy ? <LoaderCircle className="animate-spin" /> : <Plus />}
              {t(busy ? 'Saving…' : 'Create task')}
            </button>
          </div>
        </form>
      )}
    </Dialog>
  )
}
