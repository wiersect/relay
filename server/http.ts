import { detectNineRouter } from '../providers/nine-router.ts'
import { prepareRouterChange, routerCatalog } from '../engine/router-connection.ts'
import { maintenance } from './maintenance.ts'
import { serveAttachment, transcript } from './attachments.ts'
import { maxTotalBytes } from '../engine/media.ts'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { readFileSync, existsSync, statSync } from 'node:fs'
import { resolve, extname } from 'node:path'
import { createTask } from '../engine/manual-task.ts'
import type { Engine } from '../engine/engine.ts'
import { zip } from '../engine/workspace.ts'
import { preview } from './preview.ts'
import { createPatch } from 'diff'
import { Authentication } from './auth.ts'
import { analytics } from './analytics.ts'
import { AccessError, RequestLimit } from './rate-limit.ts'

async function body(req: IncomingMessage, limit = 1100000) {
  if (!req.headers['content-type']?.startsWith('application/json')) throw Error('Expected JSON')
  let raw = ''
  for await (const chunk of req.setEncoding('utf8')) {
    raw += chunk
    if (raw.length > limit) throw Error('Request too large')
  }
  const data = JSON.parse(raw)
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw Error('Invalid request')
  return data
}
const mime: Record<string, string> = {
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.html': 'text/html',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
}
export function app(engine: Engine, root = resolve('dist'), server = createServer()) {
  const auth = new Authentication(engine.store)
  const upkeep = maintenance(engine, auth)
  let mutations = 0
  const requests = new RequestLimit(300)
  const signOuts = new RequestLimit(30)
  const routerRequests = new RequestLimit(30)
  const streams = new Map<ServerResponse, { session: string; thread: string }>()
  let timer: NodeJS.Timeout | undefined
  const closeExpired = () => {
    for (const [res, info] of streams) {
      if (!auth.valid(info.session)) {
        streams.delete(res)
        res.end()
      }
    }
  }
  const send = (res: ServerResponse) => {
    const info = streams.get(res)
    if (!info || res.writableEnded) return
    // Import can replace a conversation while the browser is subscribed.
    // Only the read stream may fall back. Writes always require an exact ID.
    const current = engine.allChats().find((c) => c.threadId === info.thread) ?? engine
    info.thread = current.threadId
    res.write('data: ' + JSON.stringify(current.board()) + '\n\n')
  }
  const broadcast = () => {
    if (timer) return
    timer = setTimeout(() => {
      timer = undefined
      closeExpired()
      for (const res of streams.keys()) if (!res.writableNeedDrain) send(res)
    }, 40)
  }
  engine.on('change', broadcast)
  server.on('request', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'; font-src 'self' data:; img-src 'self' data: blob:; media-src 'self' blob:",
    )
    const json = (data: unknown, status = 200) => {
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify(data))
    }
    let modifying = false
    try {
      const host = req.headers.host
      if (!['localhost:' + engine.port, '127.0.0.1:' + engine.port].includes(host ?? ''))
        return json({ error: 'Invalid host' }, 403)
      const url = new URL(req.url ?? '/', 'http://' + host),
        route = url.pathname
      const origin = req.headers.origin
      if (origin && origin !== 'http://' + host) return json({ error: 'Origin denied' }, 403)
      const landing = req.method === 'GET' && route === '/' && req.headers['sec-fetch-dest'] === 'document'
      if (
        !landing &&
        req.headers['sec-fetch-site'] &&
        !['same-origin', 'none'].includes(req.headers['sec-fetch-site'])
      )
        return json({ error: 'Site denied' }, 403)
      if (req.method === 'POST' && route === '/internal/tools') {
        const token = req.headers.authorization?.match(/^Bearer ([\w-]+)$/)?.[1]
        if (!token) return json({ error: 'MCP session required' }, 401)
        return json(await engine.mcp(token, await body(req)))
      }
      if (route.startsWith('/api/auth/')) {
        // Keep sign-out available even when the workspace hits a rate limit.
        if (route === '/api/auth/logout' && req.method === 'POST') signOuts.take()
        else requests.take()
        if (route === '/api/auth/status' && req.method === 'GET') return json(auth.status(req))
        if (req.method !== 'POST' || req.headers['x-relay'] !== '1')
          return json({ error: 'Invalid request' }, 403)
        try {
          const result = await auth.update(req, res, route.slice('/api/auth/'.length), await body(req, 8192))
          json(result)
          closeExpired()
        } catch (error) {
          if (error instanceof AccessError) throw error
          // Never send parser diagnostics containing credential text back to the client.
          return json({ error: 'Request failed' }, 400)
        }
        return
      }
      if (route.startsWith('/api/') || route === '/preview') {
        requests.take()
        const id = auth.authorized(req)
        if (!id) return json({ error: 'Sign in again.' }, 401)
        if (
          route === '/api/maintenance' ||
          route.startsWith('/api/database/') ||
          route.startsWith('/api/updates/')
        ) {
          await upkeep.handle(
            req,
            res,
            id,
            route,
            () => body(req, 8192),
            () => mutations > 0,
          )
          return
        }
        const ids = url.searchParams.getAll('thread')
        if (ids.length > 1) throw Error('Chat not found.')
        const thread = ids[0] ?? 'main'
        if (route === '/api/events' && req.method === 'GET') {
          res.writeHead(200, {
            'content-type': 'text/event-stream',
            connection: 'keep-alive',
            'x-accel-buffering': 'no',
          })
          streams.set(res, { session: id, thread })
          send(res)
          res.on('close', () => streams.delete(res))
          return
        }
        const chat = engine.openChat(thread)
        if (route === '/preview' && req.method === 'GET') {
          res.setHeader(
            'Content-Security-Policy',
            "sandbox allow-scripts allow-forms; default-src 'none'; frame-ancestors 'self'; script-src 'unsafe-inline' data:; style-src 'unsafe-inline' data:; img-src data: blob:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'",
          )
          res.setHeader('content-type', 'text/html; charset=utf-8')
          return res.end(preview(chat.s.project))
        }
        if (route.startsWith('/api/attachments/') && (req.method === 'GET' || req.method === 'HEAD'))
          return serveAttachment(
            chat,
            route.slice('/api/attachments/'.length),
            req,
            res,
            url.searchParams.has('download'),
          )
        if (route === '/api/download' && req.method === 'GET') {
          res.setHeader('content-type', 'application/zip')
          res.setHeader('content-disposition', 'attachment; filename=relay-project.zip')
          return res.end(zip(chat.s.project))
        }
        if (req.method === 'GET' && route === '/api/file') {
          const path = url.searchParams.get('path') ?? ''
          if (!Object.hasOwn(chat.s.project, path) && !Object.hasOwn(chat.s.previous, path))
            throw Error('File missing')
          const old = Object.hasOwn(chat.s.previous, path) ? chat.s.previous[path] : ''
          const content = Object.hasOwn(chat.s.project, path) ? chat.s.project[path] : ''
          return json({
            content,
            patch:
              createPatch(path, old, content, undefined, undefined, { context: 3, maxEditLength: 3000 }) ??
              'Diff too large',
          })
        }
        if (req.method === 'GET' && route === '/api/board') return json(chat.board())
        if (req.method === 'GET' && route === '/api/9router') return json(routerCatalog(engine.store))
        if (req.method === 'GET' && route === '/api/9router/detect') {
          routerRequests.take()
          const controller = new AbortController()
          res.once('close', () => controller.abort())
          const result = await detectNineRouter(controller.signal)
          if (!res.destroyed && auth.valid(id)) return json(result)
          return json({ error: 'Sign in again.' }, 401)
        }
        if (req.method === 'GET' && route === '/api/extensions') return json(engine.extensions.library())
        if (req.method === 'GET' && route === '/api/analytics')
          return json(analytics(engine.store.db, url.searchParams))
        if (req.method !== 'POST' || req.headers['x-relay'] !== '1')
          return json({ error: 'Invalid request' }, 403)
        if (upkeep.locked) throw new AccessError(409, 'Maintenance is already in progress.')
        modifying = true
        mutations++
        const data = await body(
          req,
          route === '/api/chat'
            ? (maxTotalBytes * 4) / 3 + 200000
            : route === '/api/chats' || route === '/api/chats/rename'
              ? 2048
              : route === '/api/extensions'
                ? 1500000
                : route === '/api/transcribe'
                  ? 4000000
                  : undefined,
        )
        if (!auth.valid(id)) return json({ error: 'Sign in again.' }, 401)
        if (chat !== engine.openChat(thread)) throw Error('Chat not found.')
        switch (route) {
          case '/api/chats': {
            const added = engine.createChat(data.title)
            return json({ id: added.threadId })
          }
          case '/api/chats/rename':
            chat.renameChat(data.title)
            break
          case '/api/tasks':
            return json({ id: createTask(chat, data).id })
          case '/api/9router': {
            routerRequests.take()
            const controller = new AbortController()
            res.once('close', () => controller.abort())
            const change = await prepareRouterChange(engine.store, data, controller.signal)
            if (engine.closed || res.destroyed) return
            if (!auth.valid(id)) return json({ error: 'Sign in again.' }, 401)
            return json(engine.updateRouter(change))
          }
          case '/api/extensions': {
            const controller = new AbortController()
            res.once('close', () => controller.abort())
            await engine.extensions.update(data, controller.signal)
            engine.save()
            break
          }
          case '/api/chat':
            chat.chat(data.text ?? '', data.locale, data.attachments)
            break
          case '/api/transcribe':
            return json(await transcript(engine, data, res))
          case '/api/collaboration':
            engine.setAutoRepair(data.autoRepair)
            break
          case '/api/recovery':
            chat.recover(data)
            break
          case '/api/proposal':
            chat.decide(data.id, data.allow)
            break
          case '/api/control':
            chat.control(data.action, data.id, data.limits, data.expectedAttempt)
            break
          case '/api/approval':
            if (typeof data.allow !== 'boolean') throw Error('Choose approve or reject')
            chat.approve(data.id, data.allow)
            break
          case '/api/reasoning':
            engine.changeReasoning(data)
            break
          case '/api/agent':
            engine.configure(data)
            break
          case '/api/remove':
            engine.remove(data.id)
            break
          case '/api/test': {
            const canceled = new AbortController()
            res.once('close', () => canceled.abort())
            await engine.probe(data, canceled.signal)
            break
          }
          default:
            return json({ error: 'Unknown API route' }, 404)
        }
        return json({ ok: true })
      }
      if (req.method !== 'GET') return json({ error: 'Method not allowed' }, 405)
      const path = route === '/' ? 'index.html' : route.slice(1)
      if (!/^[\w./-]+$/.test(path) || path.includes('..') || path.startsWith('/'))
        return json({ error: 'Invalid path' }, 404)
      const file = resolve(root, path)
      if (!existsSync(file) || !statSync(file).isFile()) return json({ error: 'Not found' }, 404)
      res.setHeader('content-type', mime[extname(file)] ?? 'application/octet-stream')
      res.end(readFileSync(file))
    } catch (e) {
      if (!res.headersSent && e instanceof AccessError) {
        if (e.wait) res.setHeader('Retry-After', e.wait)
        return json({ error: e.message }, e.status)
      }
      if (!res.headersSent)
        json(
          {
            error:
              e instanceof SyntaxError
                ? 'Invalid JSON'
                : engine.store.clean(e instanceof Error ? e.message : 'Request failed').slice(0, 500),
          },
          400,
        )
    } finally {
      if (modifying) mutations--
    }
  })
  const heartbeat = setInterval(() => {
    if (streams.size) broadcast()
  }, 20000).unref()
  server.on('close', () => {
    upkeep.close()
    clearInterval(heartbeat)
    clearTimeout(timer)
    engine.off('change', broadcast)
  })
  return server
}
