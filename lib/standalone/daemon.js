import { spawn } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { findBrowser } from '../browser.js'
import { atomicWrite, lstatSettled, withFileLock } from '../design-transactions.js'
import { resolveStudioPaths } from '../paths.js'
import { STANDALONE_MAX_HEADER_SIZE } from '../serve.js'
import { openAppWindow } from './app-window.js'
import { createAssetGateway } from './asset-gateway.js'
import { createDeliveryLedger } from './delivery-ledger.js'
import { createStandaloneHost } from './host.js'
import { daemonFile, intact, isNewerVersion, packageFile, version } from './installed.js'
import { createIpcClient, createIpcServer, DAEMON_RESTARTING, ipcPathFor } from './ipc.js'
import { createLauncher } from './launcher.js'
import { createLiveView } from './live-view.js'
import { createOutbox } from './outbox.js'
import { checkRoutePolicy, isUiTool, STANDALONE_CAPABILITIES as capabilities } from './policy.js'
import { applySecurityHeaders, createConsoleAuth } from './security.js'
import { createSessionRegistry } from './sessions.js'

export { isNewerVersion }
const defaults = () => resolveStudioPaths({ mode: 'standalone' })
const API = '/dsh-design-studio/api/'
const WEB = '/standalone/web/'
const files = new Set(['host.js', 'host.css', 'vendor/react.production.min.js', 'vendor/react-dom.production.min.js', 'client.js'])
const runtimeFile = paths => path.join(paths.runtimeDir, 'runtime.json')
const reservationFile = paths => path.join(paths.runtimeDir, 'starting.json')
const START_TTL = 30_000
const PANE_TICKET_MS = 5 * 60_000
const PANE_BEAT_MS = 20_000
const PANE = '/standalone/api/pane'
const locked = (paths, fn) => withFileLock(path.join(paths.runtimeDir, 'start.lock'), fn)
const fail = (status, message) => Object.assign(new Error(message), { status })

function readJson(file) {
  try {
    const stat = lstatSettled(file)
    if (!stat) return null
    if (!stat.isFile() || stat.nlink !== 1) throw Error('Unsafe studio runtime file')
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (e) {
    if (e.code === 'ENOENT' || e instanceof SyntaxError) return null
    throw e
  }
}

/** The browser chosen in settings, as check_design and look_design use it. */
function configuredBrowser(paths) {
  try { return JSON.parse(fs.readFileSync(paths.settingsFile, 'utf8')).browserPath } catch { return '' }
}

export function readRuntime(paths = defaults()) {
  const info = readJson(runtimeFile(paths))
  if (!info || !Number.isSafeInteger(info.pid) || info.pid < 1 || !info.instanceId ||
      typeof info.ipcSecret !== 'string' || !/^[a-f0-9]{64}$/.test(info.ipcSecret) ||
      info.ipcPath !== ipcPathFor(paths.runtimeDir) || !Number.isInteger(info.consolePort) ||
      info.consoleOrigin !== 'http://127.0.0.1:' + info.consolePort) return null
  return info
}

async function live(info, timeoutMs = 1000, upgrade = false) {
  if (!info) return null
  const client = createIpcClient({ socketPath: info.ipcPath, secret: info.ipcSecret, timeoutMs })
  try {
    const pong = await client.call('ping').catch(() => null)
    if (!pong?.ok || pong.instanceId !== info.instanceId || pong.pid !== info.pid || pong.consoleOrigin !== info.consoleOrigin) return null
    if (pong.restarting) return { restarting: true }
    const running = { ...info, version: pong.version }
    // Several hosts may each carry a copy of their own. Only a newer one replaces the daemon, or two of
    // them would shut each other down with every call.
    // A copy whose files are gone could not start its own daemon afterwards.
    if (!upgrade || !isNewerVersion(version, pong.version) || !intact()) return running
    // Never send an unconditional shutdown to a legacy daemon. The old
    // process must check idleness itself, atomically with stopping admission.
    try {
      const result = await client.call('shutdownIfIdle', { instanceId: info.instanceId, version })
      if (result.ok) return { restarting: true }
    } catch (error) {
      if (error.ipcTransport) return { restarting: true }
      if (error.code !== -32601) throw error
      // Older releases cannot prove there is no in-flight work. They can
      // still drain via their own idle timer or an explicit CLI stop.
      process.emitWarning(`Design Studio ${pong.version} cannot check for idle upgrades. Run design-studio stop when idle to use ${version}.`)
    }
    return { ...running, upgradePending: true }
  } finally { client.close() }
}

function runtimeDirectory(paths) {
  if (paths.mode !== 'standalone') throw Error('Standalone studio paths required')
  fs.mkdirSync(paths.runtimeDir, { recursive: true, mode: 0o700 })
  const stat = fs.lstatSync(paths.runtimeDir)
  if (!stat.isDirectory() || (process.getuid && stat.uid !== process.getuid())) throw Error('Unsafe runtime directory')
  if ((stat.mode & 0o777) !== 0o700) fs.chmodSync(paths.runtimeDir, 0o700)
}

// withFileLock protects short synchronous state transitions only. Publish a
// reservation before the async listen/child startup, then recheck its identity
// when publishing runtime.json. No synchronous lock ever waits for a ping.
function reserve(paths, previous) {
  return locked(paths, () => {
    if (readRuntime(paths)?.instanceId !== previous?.instanceId) return null
    const starting = readJson(reservationFile(paths))
    if (starting?.expires > Date.now()) return null
    const id = randomUUID()
    atomicWrite(reservationFile(paths), JSON.stringify({ id, expires: Date.now() + START_TTL }), 0o600)
    return id
  })
}

function renew(paths, id) {
  locked(paths, () => {
    if (readJson(reservationFile(paths))?.id !== id) throw Error('Daemon startup superseded')
    atomicWrite(reservationFile(paths), JSON.stringify({ id, expires: Date.now() + START_TTL }), 0o600)
  })
}

function release(paths, id, info) {
  locked(paths, () => {
    if (readJson(reservationFile(paths))?.id !== id) {
      if (info) throw Error('Daemon startup superseded')
      return
    }
    if (info) atomicWrite(runtimeFile(paths), JSON.stringify(info), 0o600)
    fs.unlinkSync(reservationFile(paths))
  })
}

function json(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(data))
}

async function readBody(req, limit) {
  const chunks = []
  let length = 0
  if (Number(req.headers['content-length']) > limit) throw fail(413, 'body-too-large')
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    length += chunk.length
    if (length > limit) throw fail(413, 'body-too-large')
    chunks.push(chunk)
  }
  let body
  try { body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') }
  catch { throw fail(400, 'invalid-json') }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw fail(400, 'invalid-parameters')
  req.bodyBytes = length
  return body
}

function page(res, origins) {
  let html
  try { html = fs.readFileSync(new URL('./web/index.html', import.meta.url), 'utf8') }
  catch (e) {
    if (e.code !== 'ENOENT') throw e
    html = '<!doctype html><html><head><meta charset="utf-8"><title>Design Studio</title></head><body>Design Studio 正在加载…</body></html>'
  }
  const nonce = randomBytes(24).toString('base64')
  const meta = '<meta name="ds-nonce" content="' + nonce + '">'
  const existing = /<meta\b[^>]*\bname=["']ds-nonce["'][^>]*>/i
  if (existing.test(html)) html = html.replace(existing, meta)
  else html = html.replace(/<head\b[^>]*>/i, tag => tag + meta)
  applySecurityHeaders(res, { kind: 'page', nonce, previewOrigins: origins })
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
  res.end(html)
}

function serveStatic(res, file) {
  if (!files.has(file)) throw fail(404, 'not-found')
  const url = new URL(file === 'client.js' ? '../client.js' : './web/' + file, import.meta.url)
  let bytes
  try { bytes = fs.readFileSync(url) } catch (e) {
    if (e.code === 'ENOENT') throw fail(404, 'not-found')
    throw e
  }
  applySecurityHeaders(res, { kind: 'static' })
  res.writeHead(200, { 'Content-Type': file.endsWith('.css') ? 'text/css; charset=utf-8' : 'text/javascript; charset=utf-8' })
  res.end(bytes)
}

function createConsole({ auth, sessions, host, outbox, activity }) {
  function verify(req, opts) {
    const verified = auth.verifyRequest(req, opts)
    if (!verified.ok) throw fail(verified.status || 403, verified.reason)
    return verified
  }
  function sessionFor(id) {
    const row = sessions.get(id)
    if (!row) throw fail(403, 'unknown-session')
    return row
  }
  return async (req, res) => {
    const { method, url } = req
    if (!url.startsWith('/') || url.startsWith('//') || /[\\#\x00-\x1f]/.test(url)) throw fail(400, 'invalid-url')
    const { pathname, searchParams } = new URL(url, 'http://localhost')
    if (pathname !== url.split('?', 1)[0]) throw fail(400, 'invalid-path')
    if (method === 'GET' && pathname === '/') {
      verify(req, { kind: 'page' })
      return page(res, await host.previewOrigins())
    }
    if (method === 'GET' && pathname.startsWith(WEB)) {
      verify(req, { kind: 'static' })
      return serveStatic(res, pathname.slice(WEB.length))
    }
    const studioRoute = pathname.startsWith(API)
    if (!studioRoute && !pathname.startsWith('/standalone/api/')) throw fail(404, 'not-found')
    if (method !== 'POST' && method !== 'GET') throw fail(405, 'method-disabled')
    const exchange = pathname === '/standalone/api/exchange'
    const opts = { kind: exchange ? 'exchange' : 'api', allowResourceGrant: studioRoute && method === 'GET', pathname }
    req.query = Object.fromEntries(searchParams)
    if (method === 'POST') {
      // Reject unauthenticated uploads before buffering. Verify the same body
      // again below so neither a query nor JSON can override the bound session.
      verify(req, opts)
      const maxMB = exchange ? 1 : pathname === API + 'doc' ? 160 : studioRoute ? 48 : 16
      req.body = await readBody(req, maxMB * 1024 * 1024)
    }
    const verified = verify(req, opts)
    if (exchange) {
      const ticket = auth.exchangeTicket(req.body.ticket)
      if (!ticket.ok) throw fail(401, ticket.reason)
      const { sessionId, workspaceRoot } = sessionFor(ticket.sessionId)
      activity()
      return json(res, 200, { ok: true, token: ticket.token, sessionId, workspaceRoot, capabilities })
    }
    const { sessionId, workspaceRoot, workspaceId } = sessionFor(verified.sessionId)
    const params = method === 'GET' ? req.query : req.body
    if (studioRoute) {
      const key = pathname.slice(API.length)
      const policy = checkRoutePolicy(key, method, params)
      if (!policy.allowed) throw fail(policy.status, policy.reason)
      req.query.session = sessionId
      delete req.query._grant
      params.session = sessionId
      activity(key === 'state' && req.query.panel !== '0')
      return host.invokeRoute(key, req, res)
    }
    activity()
    switch (method + ' ' + pathname) {
      case 'GET /standalone/api/capabilities':
        return json(res, 200, { ok: true, capabilities, sessionId, workspaceRoot, outbox: outbox.status(sessionId) })
      case 'POST /standalone/api/task/cancel':
        return json(res, 200, host.cancelTask(sessionId))
      case 'POST /standalone/api/grant': {
        const target = params.pathname ?? params.path
        if (typeof target !== 'string' || !target.startsWith(API) || !checkRoutePolicy(target.slice(API.length), 'GET').allowed) {
          throw fail(403, 'invalid-resource')
        }
        const grant = auth.issueResourceGrant(verified.token, { sessionId, pathname: target, ttlMs: params.ttlMs })
        if (!grant) throw fail(400, 'invalid-grant')
        return json(res, 200, { ok: true, grant })
      }
      case 'POST /standalone/api/outbox': {
        const queued = outbox.enqueue({ ...params, sessionId, workspaceId })
        if (!queued.ok) throw fail(409, queued.reason)
        return json(res, 200, { ok: true, item: queued.item, deduped: !!queued.deduped, status: outbox.status(sessionId) })
      }
      case 'GET /standalone/api/outbox/status': {
        return json(res, 200, host.outboxStatus(sessionId))
      }
      // Stays open as long as the canvas does, so that nobody has to guess whether it is still there.
      case 'GET ' + PANE: {
        const closed = host.openPane(sessionId)
        const beat = setInterval(() => res.write('\n'), PANE_BEAT_MS)
        res.once('close', () => {
          clearInterval(beat)
          closed()
          activity(true) // It may be back in a moment, for example when the computer wakes up. Idling starts now.
        })
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' })
        return res.write('\n')
      }
      default: throw fail(404, 'not-found')
    }
  }
}

/**
 * installFile is the package.json this process was started from. Once it has been
 * missing for uninstallGraceMs the package is gone, not just being upgraded, and
 * the daemon exits as soon as nobody is working, without waiting for idleMs.
 */
export async function startDaemon({
  paths = defaults(), idleMs = 15 * 60_000, taskIdleMs, log = () => {}, version: runningVersion = version,
  installFile = packageFile, uninstallGraceMs = 10_000, remindAfterMs, remindAgainMs,
  chooseFolder,
  live: liveView = createLiveView({ log, findBrowser: () => findBrowser({ custom: configuredBrowser(paths) }) }),
  // A canvas asks for this window from inside a host. Never fall back to a browser tab there.
  openWindow = (url, sessionId) => openAppWindow(url, {
    sessionId, paths, custom: configuredBrowser(paths), openBrowser: async () => { throw Error('No app window available') },
  }),
} = {}, reservation) {
  runtimeDirectory(paths)
  if (!reservation) {
    const old = readRuntime(paths)
    if (await live(old) || !(reservation = reserve(paths, old))) throw Error('Design Studio daemon already running or starting')
  }
  const instanceId = reservation
  const ipcPath = ipcPathFor(paths.runtimeDir)
  const ipcSecret = randomBytes(32).toString('hex')
  let host, outbox, gateway, ipc, dispatch, timer, installTimer, stopping, runtime
  let lastActivity = Date.now(), lastPoll = 0, lastCommand = lastActivity, activeCalls = 0, activeRequests = 0, restarting = false
  const busy = () => activeCalls > 0 || activeRequests > 0 || host.hasActiveTasks()
  const activity = poll => {
    lastActivity = Date.now()
    if (poll) lastPoll = lastActivity
    else lastCommand = lastActivity
  }
  const server = http.createServer({ maxHeaderSize: STANDALONE_MAX_HEADER_SIZE }, async (req, res) => {
    applySecurityHeaders(res)
    try {
      if (!dispatch || stopping || restarting) throw fail(503, 'unavailable')
      // The line of an open canvas is not somebody at work. It must not hold up an upgrade.
      if (req.url.split('?')[0] !== PANE) {
        activeRequests++
        res.once('close', () => { activeRequests-- })
      }
      await dispatch(req, res)
    } catch (e) {
      req.resume()
      if (res.headersSent) return res.destroy()
      const status = e.status || (e instanceof TypeError || e instanceof RangeError ? 400 : 500)
      if (status === 500) log(e)
      json(res, status, { ok: false, error: status === 500 ? 'internal' : e.message })
    }
  })
  let resolveClosed
  const closed = new Promise(resolve => { resolveClosed = resolve })
  function close() {
    return stopping ??= (async () => {
      clearInterval(timer)
      clearInterval(installTimer)
      outbox?.dispose()
      const httpDone = new Promise(resolve => server.close(resolve))
      server.closeAllConnections()
      await ipc?.close()
      await gateway?.close()
      await liveView?.disposeAll?.()
      await httpDone
      host?.dispose()
      locked(paths, () => {
        if (readRuntime(paths)?.instanceId === instanceId) fs.unlinkSync(runtimeFile(paths))
        if (readJson(reservationFile(paths))?.id === instanceId) fs.unlinkSync(reservationFile(paths))
        if (process.platform !== 'win32' && path.dirname(ipcPath) !== fs.realpathSync.native(paths.runtimeDir)) {
          try { fs.rmdirSync(path.dirname(ipcPath)) } catch (e) { if (!['ENOENT', 'ENOTEMPTY'].includes(e.code)) log(e) }
        }
      })
      resolveClosed()
    })()
  }

  // A child may spend most of its first lease loading modules on a slow disk.
  // Check ownership before binding either listener and again at publication.
  renew(paths, instanceId)
  const renewing = setInterval(() => {
    try { renew(paths, instanceId) } catch (e) { log(e) }
  }, START_TTL / 3)
  try {
    const sessions = createSessionRegistry({ dir: paths.sessionsDir, log })
    outbox = createOutbox({ dir: paths.outboxDir, log })
    const ledger = createDeliveryLedger({ dir: path.join(paths.rootDir, 'delivery-ledger') })
    gateway = createAssetGateway({ log })
    const portFile = path.join(paths.rootDir, 'asset-port.json')
    let usual
    try { usual = JSON.parse(fs.readFileSync(portFile, 'utf8')).port } catch { /* The first start. */ }
    await gateway.listen(usual)
    const port = Number(new URL(gateway.origin).port)
    if (port !== usual) try { atomicWrite(portFile, JSON.stringify({ port })) } catch (e) { log(e) }
    await new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', () => { server.off('error', reject); server.on('error', log); resolve() })
    })
    const consolePort = server.address().port
    const consoleOrigin = 'http://127.0.0.1:' + consolePort
    runtime = { pid: process.pid, instanceId, version: runningVersion, consolePort, consoleOrigin, ipcPath, ipcSecret, startedAt: Date.now() }
    const auth = createConsoleAuth({ port: consolePort })
    const canvasUrl = id => consoleOrigin + '/#ticket=' + auth.issueTicket(id) + '&session=' + encodeURIComponent(id)
    // The agent opens this one with a tool of its host, which may ask the user first.
    const paneUrl = id => consoleOrigin + '/#ticket=' + auth.issueTicket(id, PANE_TICKET_MS) + '&session=' + encodeURIComponent(id) + '&pane=1'
    host = createStandaloneHost({ paths, consoleOrigin, sessions, outbox, log, canvasUrl, paneUrl, idleMs, taskIdleMs, gateway, ledger, live: liveView, openWindow, remindAfterMs, remindAgainMs })
    const launcher = createLauncher({ paths, sessions, log, thumbnail: host.thumbnail, ...(chooseFolder && { choose: chooseFolder }) })
    dispatch = createConsole({ auth, sessions, host, outbox, activity })
    const describe = async row => {
      if (!row) throw Error('Unknown session')
      activity()
      await host.prepareSession(row.sessionId)
      return { ...row, consoleOrigin, url: canvasUrl(row.sessionId) }
    }
    const handlers = {
      ping: () => ({ ok: !stopping, pid: process.pid, instanceId, version: runningVersion, consoleOrigin, restarting }),
      'session.open': params => describe(sessions.open(params)),
      // For a canvas which is still on screen after its MCP process restarted. Opens exactly that session or none.
      'session.resume': async params => {
        const row = sessions.resume(params)
        return { session: row && await describe(row) }
      },
      'session.list': ({ workspace }) => {
        if (workspace === undefined) throw new TypeError('workspace is required')
        return { sessions: sessions.list({ workspace }) }
      },
      'session.url': ({ sessionId }) => describe(sessions.touch(sessionId)),
      // The explicit way to get a browser link. Tool results carry none for MCP hosts.
      'session.uiUrl': ({ sessionId }) => describe(sessions.touch(sessionId)),
      'tool.list': ({ ui, pane }) => ({ tools: host.listTools({ ui: ui === true, pane: pane === true }) }),
      'canvas.info': () => ({ assetOrigin: gateway.origin }),
      'canvas.register': ({ sessionId, canvasHandle }, connection) => host.registerCanvas(sessionId, canvasHandle, connection),
      'canvas.release': ({ canvasHandle }) => host.releaseCanvas(canvasHandle),
      'canvas.offer': ({ sessionId }) => {
        if (!sessions.get(sessionId)) throw Error('Unknown session')
        return host.offerCanvas(sessionId)
      },
      'launch.list': params => launcher.list(params),
      'launch.thumb': params => launcher.thumb(params),
      'launch.pick': params => launcher.pick(params),
      'launch.picked': params => launcher.picked(params),
      'launch.open': params => { activity(); return launcher.open(params) },
      'outbox.release': ({ sessionId, leaseId, ids }) => {
        if (!sessions.get(sessionId)) throw Error('Unknown session')
        if (typeof leaseId !== 'string' || !leaseId) throw new TypeError('leaseId is required')
        activity()
        return outbox.release(sessionId, { leaseId, ids })
      },
      'task.detach': ({ sessionId, taskId }, { connectionId }) => host.detachTask(sessionId, taskId, connectionId),
      'tool.call': ({ sessionId, name, args, owner, ui, pane, threadId }, connection) =>
        host.callTool(sessionId, name, args, { ...connection, owner, ui: ui === true, pane: pane === true, threadId }),
      // Releases up to 3.2.0 ask this of any other version and do not say which one they are. They go on with this daemon.
      shutdownIfIdle: ({ instanceId: expected, version: asking }) => {
        if (expected !== instanceId || !isNewerVersion(asking, runningVersion) || busy()) return { ok: false }
        restarting = true
        return handlers.shutdown()
      },
      shutdown: () => {
        // Let the response reach the caller before draining its connection.
        setImmediate(() => close().catch(log))
        return { ok: true }
      },
    }
    for (const name of Object.keys(handlers)) {
      if (['ping', 'shutdown', 'shutdownIfIdle'].includes(name)) continue
      const run = handlers[name]
      handlers[name] = async (...args) => {
        if (restarting || stopping) throw Object.assign(Error('Design Studio daemon is restarting'), { code: DAEMON_RESTARTING })
        activeCalls++
        try { return await run(...args) }
        finally {
          activeCalls--
          // An open canvas polls all the time. Like the console, it keeps the
          // daemon up but is not somebody at work.
          if (name === 'tool.call') activity(isUiTool(args[0].name) && args[0].name !== 'open_studio')
        }
      }
    }
    renew(paths, instanceId)
    ipc = createIpcServer({ socketPath: ipcPath, handlers, secret: ipcSecret, log })
    await ipc.listen()
    release(paths, instanceId, runtime)
    liveView?.sweep?.()
    activity()
    if (idleMs > 0 && Number.isFinite(idleMs)) {
      timer = setInterval(() => {
        // A canvas in the browser pane of a host cannot reach a new daemon, so keep this one.
        if (busy() || host.hasPanes()) return
        if (Date.now() - Math.max(lastActivity, lastPoll + 15_000) >= idleMs) close().catch(log)
      }, Math.min(1000, Math.max(10, idleMs / 4)))
      timer.unref()
    }
    let missingSince = 0
    installTimer = setInterval(() => {
      if (fs.existsSync(installFile)) { missingSince = 0; return }
      missingSince ||= Date.now()
      if (!busy() && Date.now() - Math.max(missingSince, lastCommand) >= uninstallGraceMs) close().catch(log)
    }, Math.min(5000, Math.max(10, uninstallGraceMs / 4)))
    installTimer.unref()
    return { runtime, close, stop: close, closed, host, sessions, outbox, ledger, gateway }
  } catch (e) {
    await close()
    throw e
  } finally {
    clearInterval(renewing)
  }
}

export async function ensureDaemon({ paths = defaults(), timeoutMs = START_TTL + 5_000 } = {}) {
  runtimeDirectory(paths)
  const deadline = Date.now() + timeoutMs
  const gone = Date.now() + 3000
  let reservation, startupError
  while (Date.now() < deadline) {
    const info = readRuntime(paths)
    const running = await live(info, Math.max(1, Math.min(1000, deadline - Date.now())), true)
    if (running?.restarting) { await delay(40); continue }
    if (running) return running
    if (startupError) {
      release(paths, reservation)
      throw startupError
    }
    const file = reservation ? undefined : daemonFile(Date.now() >= gone)
    // The files are missing for a moment while a host replaces them in place.
    if (!reservation && !file) {
      if (Date.now() >= gone) throw Error('This version of Design Studio was replaced or removed. Restart the app to use the installed one')
      await delay(100)
      continue
    }
    if (!reservation && (reservation = reserve(paths, info))) {
      try {
        // Relative overrides belong to the caller, not the child's new cwd.
        const childPaths = { ...paths }
        for (const key of Object.keys(childPaths)) {
          if ((key === 'home' || /(?:Dir|File)$/.test(key)) && childPaths[key]) childPaths[key] = path.resolve(childPaths[key])
        }
        const child = spawn(process.execPath, [file, '--daemon', reservation, JSON.stringify(childPaths)], {
          cwd: childPaths.runtimeDir, detached: true, windowsHide: true, stdio: 'ignore',
          env: { ...process.env, DESIGN_STUDIO_MODE: 'standalone', DESIGN_STUDIO_HOME: childPaths.rootDir },
        })
        child.once('error', e => { startupError = e })
        child.once('exit', code => {
          if (code !== 0) startupError = Error('Design Studio daemon failed to start')
        })
        child.unref()
      } catch (e) { release(paths, reservation); throw e }
    }
    await delay(40)
  }
  throw Error('Timed out starting Design Studio daemon')
}

// They wait for somebody, take screenshots, download or compile.
const SLOW_TOOLS = new Set([
  'wait_for_feedback', 'check_design', 'look_design', 'studio_read', 'studio_write', 'find_photos', 'use_icons', 'use_fonts',
  'extract_design_system', 'save_frame', 'handoff_design', 'compare_design',
])

export async function connectDaemon({ paths = defaults(), autoStart = true } = {}) {
  const info = autoStart ? await ensureDaemon({ paths }) : readRuntime(paths)
  if (!info || (!autoStart && !await live(info))) throw Error('Design Studio daemon is not running')
  const client = createIpcClient({ socketPath: info.ipcPath, secret: info.ipcSecret })
  return {
    isCurrent: () => readRuntime(paths)?.instanceId === info.instanceId,
    call(method, params, options = {}) {
      // MCP cancellation travels on the same connection. A screenshot or a
      // feedback wait may legitimately take longer than the default RPC timeout.
      const longRunning = method === 'tool.call' && SLOW_TOOLS.has(params?.name)
      // It waits for the first picture.
      const opening = method === 'launch.thumb' || (method === 'tool.call' && params?.name === 'open_studio')
      return client.call(method, params, longRunning ? { timeoutMs: 0, ...options } : opening ? { timeoutMs: 30_000, ...options } : options)
    },
    close: client.close,
  }
}

if (process.argv[2] === '--daemon' && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // Whoever starts this may still run an earlier version, whose files were replaced meanwhile. It names fewer paths.
  const given = JSON.parse(process.argv[4])
  const paths = { ...resolveStudioPaths({ mode: 'standalone', home: given.home, rootDir: given.rootDir }), ...given }
  const daemon = await startDaemon({ paths }, process.argv[3])
  const stop = () => daemon.close().catch(() => { process.exitCode = 1 })
  process.once('SIGTERM', stop)
  process.once('SIGINT', stop)
}
