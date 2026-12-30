import { randomUUID } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Engine } from '../engine/engine.ts'
import {
  appVersion,
  configVersion,
  version,
  setting,
  setSetting,
  backupCount,
  snapshotError,
} from '../engine/database.ts'
import {
  applyDatabase,
  checkIdle,
  exportDatabase,
  maxBackupBytes,
  readDatabase,
  summary,
  type Portable,
} from '../engine/portable.ts'
import { AccessError, RequestLimit } from './rate-limit.ts'
import type { Authentication } from './auth.ts'
import { checkRelease, normalizeRepository, type Release } from './releases.ts'
import { channel, stage, stageError } from './updates.ts'

type Pending = {
  token: string
  session: string
  revision: number
  requestRevision: number
  expires: number
  data: Portable
}
type Check = { repository: string; release: Release; at: number }
const busy = 'Maintenance is already in progress.'
const stale = 'Preview this backup again.'
const messages = new Set([
  busy,
  stale,
  snapshotError,
  stageError,
  'Enter a GitHub repository as owner/repo.',
  'Could not check GitHub releases.',
  'Use a backup password with 8 to 128 characters.',
  'Invalid backup, incompatible version or incorrect backup password.',
  'This backup requires unavailable providers or conflicts with local servers.',
  'Finish or stop all work before managing backups.',
  'The backup exceeds 128 MiB.',
])

async function upload(req: IncomingMessage) {
  if (req.headers['content-type'] !== 'application/octet-stream') throw Error()
  if (Number(req.headers['content-length']) > maxBackupBytes) throw Error('The backup exceeds 128 MiB.')
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > maxBackupBytes) throw Error('The backup exceeds 128 MiB.')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks, size)
}
export function maintenance(engine: Engine, auth: Authentication) {
  const store = engine.store
  const pinned = engine.config.updateRepository ? normalizeRepository(engine.config.updateRepository) : ''
  const saved = () => pinned || setting(store.db, 'repository')
  const canStage = !!(pinned && store.configPath && process.env.RELAY_LAUNCHED === '1')
  const limit = new RequestLimit(20)
  let pending: Pending | undefined
  let expiry: NodeJS.Timeout | undefined
  let latest: Check | undefined
  let exclusive = false
  let checking = false
  const clear = () => {
    clearTimeout(expiry)
    pending = undefined
  }
  return {
    close: clear,
    get locked() {
      return exclusive
    },
    async handle(
      req: IncomingMessage,
      res: ServerResponse,
      session: string,
      route: string,
      readJson: () => Promise<Record<string, unknown>>,
      mutating: () => boolean,
    ) {
      const json = (value: unknown) => {
        res.setHeader('content-type', 'application/json; charset=utf-8')
        res.end(JSON.stringify(value))
      }
      const valid = () => {
        if (res.destroyed || engine.closed || !auth.valid(session))
          throw new AccessError(401, 'Sign in again.')
      }
      if (route === '/api/maintenance' && req.method === 'GET') {
        let working = false
        try {
          checkIdle(engine)
        } catch {
          working = true
        }
        return json({
          version: appVersion,
          schema: version(store.db),
          configVersion,
          repository: saved(),
          pinned: !!pinned,
          canStage,
          staged: channel(store.dir).pending?.version,
          backups: backupCount(store.dir),
          busy: working || exclusive,
        })
      }
      if (req.method !== 'POST' || req.headers['x-relay'] !== '1')
        throw new AccessError(403, 'Invalid request')
      const lookup = route === '/api/updates/check'
      if (exclusive || (lookup ? checking : mutating())) throw new AccessError(409, busy)
      if (lookup) checking = true
      else exclusive = true
      try {
        limit.take()
        if (route === '/api/database/inspect') {
          clear()
          checkIdle(engine)
          const buffer = await upload(req)
          valid()
          const data = await readDatabase(
            buffer,
            decodeURIComponent(String(req.headers['x-relay-passphrase'] ?? '')),
          )
          valid()
          pending = {
            token: randomUUID(),
            session,
            revision: engine.s.revision,
            requestRevision: engine.board().requestRevision ?? 0,
            data,
            expires: Date.now() + 300000,
          }
          expiry = setTimeout(clear, 300000).unref()
          return json({ ...summary(data), token: pending.token })
        }
        const input = await readJson()
        valid()
        if (lookup) {
          if (!pinned && input.repository === '') {
            setSetting(store.db, 'repository', '')
            latest = undefined
            return json({ repository: '' })
          }
          const repository = normalizeRepository(input.repository as string)
          if ((pinned && repository !== pinned) || store.clean(repository) !== repository)
            throw Error('Enter a GitHub repository as owner/repo.')
          if (
            input.automatic === true &&
            latest?.repository === repository &&
            Date.now() - latest.at < 3600000
          )
            return json({ repository, ...latest.release })
          const release = await checkRelease(repository, appVersion)
          valid()
          if (!pinned) setSetting(store.db, 'repository', repository)
          latest = { repository, release, at: Date.now() }
          return json({ repository, ...release })
        }
        if (route === '/api/database/snapshot') {
          store.backup('manual')
          return json({ backups: backupCount(store.dir) })
        }
        checkIdle(engine)
        if (route === '/api/database/export') {
          const buffer = await exportDatabase(engine, input.passphrase as string)
          valid()
          res.setHeader('content-type', 'application/octet-stream')
          res.setHeader(
            'content-disposition',
            'attachment; filename="relay-' + new Date().toISOString().slice(0, 10) + '.relay"',
          )
          res.end(buffer)
          return
        }
        if (route === '/api/database/import') {
          const preview = pending
          if (!preview) throw Error(stale)
          const sameWorkspace = () => {
            if (
              preview !== pending ||
              preview.session !== session ||
              preview.token !== input.token ||
              Date.now() >= preview.expires ||
              preview.revision !== engine.s.revision ||
              preview.requestRevision !== (engine.board().requestRevision ?? 0)
            )
              throw Error(stale)
          }
          sameWorkspace()
          await auth.update(req, res, 'confirm', input)
          valid()
          sameWorkspace()
          checkIdle(engine)
          clear()
          store.backup('import')
          applyDatabase(engine, preview.data)
          engine.reloadAfterImport()
          return json({ ok: true })
        }
        if (route === '/api/updates/stage') {
          const selected = latest
          if (
            !canStage ||
            !store.configPath ||
            !selected?.release.canInstall ||
            selected.repository !== pinned ||
            selected.release.version !== input.version ||
            channel(store.dir).pending
          )
            throw Error(stageError)
          await auth.update(req, res, 'confirm', input)
          valid()
          const release = await checkRelease(pinned, appVersion)
          valid()
          if (release.digest !== selected.release.digest || release.version !== selected.release.version)
            throw Error(stageError)
          await stage(store.dir, store.configPath, pinned, release, () => {
            valid()
            checkIdle(engine)
            store.backup('update')
          })
          return json({ staged: release.version })
        }
        throw new AccessError(404, 'Unknown API route')
      } catch (e) {
        if (e instanceof AccessError) throw e
        const msg = e instanceof Error ? e.message : ''
        throw new AccessError(400, messages.has(msg) ? msg : 'Request failed')
      } finally {
        if (lookup) checking = false
        else exclusive = false
      }
    },
  }
}
