import { AsyncLocalStorage } from 'node:async_hooks'
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import path from 'node:path'
import { Writable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { apply, studio, previewTool, checkTool, lookTool, readDesignChangesTool } from '../index.js'
import { apply as annotations } from '../annotations-row.js'
import { apply as defaultOn } from '../default-on.js'
import { apply as offline } from '../offline.js'
import { readFixNotes } from '../fix-notes.js'
import { CANVAS_URI } from './mcp-app-resource.js'
import {
  assertWithinWorkspace, checkBridgePolicy, isAllowedTool, isUiTool, STANDALONE_CAPABILITIES as capabilities, STANDALONE_TOOLS,
} from './policy.js'

const API = '/dsh-design-studio/api/'
const TASK_IDLE_MS = 5 * 60_000
const CANVAS_IDLE_MS = 90_000 // 后台标签页的定时器最慢约一分钟一次，再久没动静就当画布已关
const MAX_CANVASES = 256
const MAX_RESPONSE = 32 * 1024 * 1024
const RESPONSE_IDLE_MS = 30_000
const toolDefs = new Map([previewTool, checkTool, lookTool, readDesignChangesTool].map(tool => [tool.name, tool]))
const string = { type: 'string' }
const integer = { type: 'integer', minimum: 0 }
const boolean = { type: 'boolean' }
const extraTools = {
  studio_context: ['查看当前画布、屏幕、项目规矩、未读手改、修复便签和反馈。', {}],
  wait_for_feedback: ['领取画布反馈。处理完成后用 ack_feedback 确认。', {
    timeoutMs: { ...integer, default: 30000 }, limit: { ...integer, default: 10 }, immediate: { ...boolean, default: false },
  }],
  ack_feedback: ['确认反馈的 ids 或 leaseId，或用 changeReceipt 确认 read_design_changes 返回的 receipt。', {
    ids: { type: 'array', items: string }, leaseId: string, changeReceipt: string, allowPending: boolean,
  }],
  begin_design_task: ['开始设计任务。请保留返回的 taskId。', { label: string, taskId: string }],
  finish_design_task: ['用 begin_design_task 返回的 taskId 结束设计任务。', { taskId: string, status: { ...string, enum: ['done', 'failed', 'aborted'], default: 'done' } }],
}

const canvasHandle = { ...string, description: '画布句柄，由画布自己填写' }
const route = { ...string, description: '画布接口名' }
// 只给支持 MCP Apps 的宿主。带 resourceUri 的工具每调一次就多开一个标签页，
// 所以只有 open_studio 挂它，preview_page 永远是纯数据工具。
const uiTools = [
  {
    name: 'open_studio', title: 'Design Studio 画布',
    description: '在右侧打开设计画布。每个对话画布没开时调一次即可，重复调用会多开标签页。打开或切换设计用 preview_page，已开的画布会自动刷新。',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    _meta: {
      ui: { resourceUri: CANVAS_URI, visibility: ['model', 'app'] },
      'openai/ui': { entrypoints: [{ type: 'thread' }, { type: 'global' }] },
    },
  },
  {
    name: 'studio_read', title: '读取画布', description: '仅供 Design Studio 画布读取状态和素材。',
    inputSchema: { type: 'object', properties: { canvasHandle, route, query: { type: 'object' }, etag: string }, required: ['route'] },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'studio_write', title: '保存画布操作', description: '仅供 Design Studio 画布保存用户的操作。',
    inputSchema: { type: 'object', properties: { canvasHandle, route, body: { type: 'object' } }, required: ['route'] },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    _meta: { ui: { visibility: ['app'] } },
  },
]

function listTools({ ui = false } = {}) {
  const tools = [...STANDALONE_TOOLS].filter(isAllowedTool).map(name => {
    const tool = toolDefs.get(name)
    if (tool) {
      const inputSchema = structuredClone(tool.parameters)
      // The standalone session already knows its current target.
      if (tool === readDesignChangesTool) delete inputSchema.required
      return { name, description: tool.description, inputSchema }
    }
    const [description, properties] = extraTools[name]
    const inputSchema = { type: 'object', properties: structuredClone(properties) }
    if (name === 'finish_design_task') inputSchema.required = ['taskId']
    // 开了原生画布就默认不等，别让模型照着默认值填回 30 秒
    if (ui && name === 'wait_for_feedback') delete inputSchema.properties.timeoutMs.default
    return { name, description, inputSchema }
  })
  return ui ? [...tools, ...structuredClone(uiTools)] : tools
}

const deny = (reason, status = 403) => Object.assign(new Error(reason), { status })
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
function resolveLocal(input, root, allowMissingLeaf = false) {
  const check = assertWithinWorkspace(input, root, { allowMissingLeaf })
  if (!check.ok) throw deny(check.reason)
  return check.resolved
}

function previewTarget(input, root) {
  if (typeof input !== 'string' && !Number.isSafeInteger(input)) throw deny('invalid-target')
  let value = String(input).trim()
  if (/^\d{2,5}$/.test(value)) value = 'http://127.0.0.1:' + value
  const dev = /^(?:http:\/\/)?(127\.0\.0\.1|localhost):(\d{2,5})(\/[^\s\\]*)?$/i.exec(value)
  if (dev && Number(dev[2]) > 0 && Number(dev[2]) <= 65535) return value
  if (/^file:\/\//i.test(value)) {
    if (decodeURIComponent(value).split(/[\\/]/).includes('..')) throw deny('outside-workspace')
    value = fileURLToPath(value)
  } else if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) throw deny('invalid-preview-origin')
  return resolveLocal(value, root)
}

function checkRoutePaths(key, params, root) {
  if (key === 'open' && (!params.workId || params.target)) params.target = previewTarget(params.target, root)
  for (const field of ['root', 'dir', 'file', 'path', 'dest', 'project', 'workspace', 'workspaceRoot']) {
    if (params[field] != null && params[field] !== '') {
      const allowMissing = (key === 'project' && field === 'dest') || (key === 'works' && field === 'dir' && (params.op === 'hide' || params.op === 'restore'))
      params[field] = resolveLocal(params[field], root, allowMissing)
    }
  }
  if (key === 'works' && params.op && !params.workId && !params.id && !params.dir) throw deny('missing-work')
}

const asSession = row => row && ({ id: row.sessionId, header: { cwd: row.workspaceRoot, createdAt: row.createdAt } })
const result = (text, structuredContent, images = [], isError = false) => ({ text, images, isError, structuredContent })
const jsonResult = data => result(JSON.stringify(data), data, [], data.ok === false)

/** 画布经 MCP 调路由时的响应对象：路由照常写头、写正文或 pipe，这里收进内存。 */
class RouteResponse extends Writable {
  statusCode = 200
  headersSent = false
  #headers = new Map()
  #chunks = []
  #size = 0
  setHeader(name, value) { this.#headers.set(name.toLowerCase(), String(value)); return this }
  getHeader(name) { return this.#headers.get(name.toLowerCase()) }
  removeHeader(name) { this.#headers.delete(name.toLowerCase()) }
  getHeaderNames() { return [...this.#headers.keys()] }
  writeHead(status, ...rest) {
    this.statusCode = status
    for (const [name, value] of Object.entries(rest.findLast(isObject) ?? {})) this.setHeader(name, value)
    this.headersSent = true
    return this
  }
  _write(chunk, _encoding, done) {
    this.headersSent = true
    this.#size += chunk.length
    if (this.#size > MAX_RESPONSE) return done(deny('response-too-large', 413))
    this.#chunks.push(chunk)
    done()
  }
  /** JSON 解析成对象，文字给字符串，其余给 base64 字符串并标 base64: true。 */
  read() {
    const contentType = this.getHeader('content-type') ?? ''
    const bytes = Buffer.concat(this.#chunks)
    const etag = this.getHeader('etag')
    const head = { status: this.statusCode, contentType, ...(etag && { etag }) }
    if (!bytes.length) return { ...head, data: null, base64: false }
    if (/^application\/json\b/i.test(contentType)) return { ...head, data: JSON.parse(bytes.toString('utf8')), base64: false }
    if (/^(?:text\/|image\/svg\+xml\b)/i.test(contentType)) return { ...head, data: bytes.toString('utf8'), base64: false }
    return { ...head, data: bytes.toString('base64'), base64: true }
  }
}

/**
 * live 是动态预览的钩子：{ start, stop, input, frame }，各收 ({ sessionId, canvasHandle, params, signal })。
 * canvasHandle 用来分清是哪块画布：后开的接管浏览器，各取各的消息，先开的收摊时关不掉后开的。
 */
export function createStandaloneHost({ paths, consoleOrigin, sessions, outbox, gateway, ledger, live, log = () => {}, idleMs, taskIdleMs = TASK_IDLE_MS,
  canvasUrl = id => consoleOrigin + '/#session=' + encodeURIComponent(id) }) {
  if (paths.mode !== 'standalone') throw new Error('Standalone studio paths required')
  if (studio.tracker) throw new Error('This process already hosts a Design Studio instance')
  const routes = new Map()
  const cleanups = []
  const activeTasks = new Map()
  const canvases = new Map() // 画布句柄 → { sessionId, seenAt }
  const granted = new Map() // 会话 → 素材凭证签给了哪个目标
  const nativeSessions = new Set() // 调过 open_studio 的会话
  const taskTimeout = taskIdleMs > 0 && Number.isFinite(taskIdleMs) ? taskIdleMs : TASK_IDLE_MS
  const context = new AsyncLocalStorage()
  let disposed = false

  // The existing tracker calls open(target) both initially and during async
  // restore/revive. Keep the session with the call chain, never a global "last id".
  const scope = {
    scopeFor(id) {
      const active = context.getStore()
      const row = id && id !== active?.sessionId ? sessions.get(id) : active
      if (!row) throw deny('missing-session')
      return row.workspaceId + ':' + row.sessionId
    },
    resolve: (file, missing) => resolveLocal(file, context.getStore()?.workspaceRoot, missing),
    includesWork(work) {
      const root = context.getStore()?.workspaceRoot
      return !!root && assertWithinWorkspace(work.dir, root, { allowMissingLeaf: true }).ok &&
        (!work.file || assertWithinWorkspace(work.file, root, { allowMissingLeaf: true }).ok)
    },
    checkTarget(target) {
      if (target?.kind !== 'file') return
      scope.resolve(target.root, true)
      if (target.file) scope.resolve(target.file, true)
    },
    /** 换了目标、关了预览：旧目标的素材凭证当场作废，换回来也不会复活。还是同一个目标（换一屏、重新打开）就留着 */
    onTarget(id, target) {
      if (granted.has(id) && granted.get(id) !== target?.targetKey) revokeAssets(id)
    },
  }
  const services = {
    studioPaths: paths,
    standaloneScope: scope,
    sessions: { list: () => sessions.list().map(asSession), get: id => asSession(sessions.get(id)) },
    attachments: {
      saveImages: list => list.map(({ data, mediaType, name }) => ({
        __standaloneImage: true, data: data.toString('base64'), mediaType, name,
      })),
    },
  }
  const ctx = {
    get: key => Object.hasOwn(services, key) ? services[key] : undefined,
    logger: { warn: log },
    effect(fn) {
      const stop = fn()
      if (typeof stop === 'function') cleanups.push(stop)
    },
    webServer: {
      getOrigin: () => consoleOrigin,
      register({ path: route, handler }) {
        if (!route.startsWith(API)) throw Error('Unexpected studio route')
        const key = route.slice(API.length)
        routes.set(key, handler)
        return () => routes.delete(key)
      },
    },
  }
  function dispose() {
    if (disposed) return
    disposed = true
    for (const task of activeTasks.values()) task.abort()
    canvases.clear()
    while (cleanups.length) {
      try { cleanups.pop()() } catch (e) { log(e) }
    }
    context.disable()
  }
  try {
    offline(ctx)
    annotations(ctx)
    defaultOn(ctx)
    apply(ctx)
  } catch (e) {
    dispose()
    throw e
  }
  const tracker = studio.tracker

  function bound(id, run) {
    if (disposed) throw Error('Studio host closed')
    const row = sessions.get(id)
    if (!row) throw deny('unknown-session')
    if (fs.realpathSync.native(row.workspaceRoot) !== row.workspaceRoot) throw deny('workspace-moved')
    return context.run(row, () => {
      tracker.setCwd(id, row.workspaceRoot)
      scope.checkTarget(tracker.stateOf(id).target)
      return run(row)
    })
  }

  async function invokeRoute(key, req, res) {
    const handler = routes.get(key)
    if (!handler) throw Object.assign(Error('Unknown studio route'), { status: 404 })
    const params = req.method === 'GET' ? req.query : req.body
    return bound(params.session, async row => {
      checkRoutePaths(key, params, row.workspaceRoot)
      if (key === 'state' || key === 'scrthumb' || key === 'verthumb') {
        const { target, origin, generation } = tracker.stateOf(row.sessionId)
        if (target && generation && !scope.previewAlive(origin, generation)) await tracker.readySnapshot(row.sessionId)
      }
      // Only pass the exact parameters admitted by the console. The Peer is
      // an in-process handler argument, never copied from a request field.
      req.url = API + key + '?' + new URLSearchParams(req.query)
      const peer = { principal: { kind: 'owner' } }
      if (req.method === 'POST') peer.standaloneBody = {
        value: params, bytes: req.bodyBytes ?? Buffer.byteLength(JSON.stringify(params)),
      }
      return handler(req, res, peer)
    })
  }

  // ── 原生画布 ──────────────────────────────────────────────────────────────

  /**
   * 画布没了：它占着的后台浏览器马上关，会话里一块画布都不剩时素材凭证也作废。
   * 浏览器已经归别的画布时，stop 自己会不理。
   */
  function dropCanvas(handle) {
    const canvas = canvases.get(handle)
    if (!canvas) return
    canvases.delete(handle)
    const { sessionId } = canvas
    Promise.resolve().then(() => live?.stop?.({ sessionId, canvasHandle: handle, params: {} })).catch(log)
    if (!canvasesOf(sessionId).length) revokeAssets(sessionId)
  }

  function revokeAssets(sessionId) {
    granted.delete(sessionId)
    gateway?.revokeSession(sessionId)
  }

  /** 句柄由 MCP 进程签发，随它的连接失效。登记后只认这一个会话。 */
  function registerCanvas(sessionId, handle, { onDisconnect } = {}) {
    if (typeof handle !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(handle)) throw deny('invalid-canvas-handle')
    if (!sessions.get(sessionId)) throw deny('unknown-session')
    if (canvases.has(handle) && canvases.get(handle).sessionId !== sessionId) throw deny('canvas-session-mismatch')
    const canvas = { sessionId, seenAt: Date.now() }
    canvases.set(handle, canvas)
    if (canvases.size > MAX_CANVASES) {
      dropCanvas([...canvases].reduce((oldest, entry) => entry[1].seenAt < oldest[1].seenAt ? entry : oldest)[0])
    }
    onDisconnect?.(() => { if (canvases.get(handle) === canvas) dropCanvas(handle) })
    return { ok: true, assetOrigin: gateway?.origin ?? '' }
  }

  const canvasesOf = id => [...canvases.values()].filter(canvas => canvas.sessionId === id)
  const canvasOpen = id => canvasesOf(id).some(canvas => Date.now() - canvas.seenAt < CANVAS_IDLE_MS)
  const isNative = id => nativeSessions.has(id) || canvasesOf(id).length > 0

  function outboxStatus(id) {
    const items = outbox.list(id, { limit: 200 }).items.slice(-50)
    return { ok: true, ...outbox.status(id), items, latestItem: items.at(-1) || null }
  }

  async function grantAssets(id, handle, { ttlMs }) {
    const { target, targetKey, vrev } = await tracker.readySnapshot(id)
    // 等的这会儿画布可能已经断开、凭证都收走了：别再签出没人管的一张
    if (canvases.get(handle)?.sessionId !== id) throw deny('canvas-expired', 401)
    if (target?.kind !== 'file') throw deny('no-file-target', 409)
    const generation = tracker.stateOf(id).generation || ''
    // 单文件设计和预览服务器一样，不给同目录的其他网页
    const only = target.scope === 'file' ? path.basename(target.file) : ''
    granted.set(id, targetKey)
    return { ok: true, targetKey, generation, version: vrev, ...gateway.issueGrant({
      sessionId: id, targetKey, root: target.root, generation, version: String(vrev), ...(ttlMs !== undefined && { ttlMs: Number(ttlMs) }), // 经 studio_read 来的都是字符串
      isCurrent() {
        const now = tracker.stateOf(id)
        return now.target?.targetKey === targetKey && (now.generation || '') === generation
      },
      ...(only && { allow: rel => !/\.html?$/i.test(rel) || rel === only || rel.startsWith('components/') }),
    }) }
  }

  function deliver(row, action, handle, params) {
    const { sessionId: id } = row
    const by = { canvasHandle: handle }
    switch (action) {
      case 'status': return { ok: true, ...ledger.status(id), isSender: ledger.isSender(id, handle), outbox: outbox.status(id) }
      case 'claim': return ledger.claimSender(id, handle)
      case 'begin': return ledger.begin({
        sessionId: id, canvasHandle: handle, requestId: params.requestId,
        payload: isObject(params.payload) ? { ...params.payload, workspaceId: row.workspaceId } : params.payload,
      })
      case 'complete': return ledger.markSent(id, params.requestId, { ...by, drafted: params.drafted === true })
      case 'uncertain': return ledger.markUncertain(id, params.requestId, by)
      case 'dismiss': return ledger.dismissUncertain(id, params.requestId, by)
      case 'resend': return ledger.resend({
        sessionId: id, canvasHandle: handle, requestId: params.requestId, nextRequestId: params.nextRequestId,
      })
      case 'fail': return { ...ledger.fallbackToOutbox(id, params.requestId, outbox, by), outbox: outbox.status(id) }
    }
  }

  async function runCanvasAction(row, name, handle, params, signal) {
    const { sessionId: id, workspaceRoot } = row
    const [group, action] = name.split('.')
    if (group === 'delivery') {
      if (!ledger) throw deny('delivery-unavailable', 501)
      // 上次降级到一半就断了的，先补完
      if (action === 'status' || action === 'claim') ledger.settle(id, outbox)
      return deliver(row, action, handle, params)
    }
    if (group === 'live') {
      if (typeof live?.[action] !== 'function') throw deny('live-unavailable', 501)
      return live[action]({ sessionId: id, canvasHandle: handle, params, signal })
    }
    switch (name) {
      case 'capabilities':
        return { ok: true, capabilities, sessionId: id, workspaceRoot, outbox: outbox.status(id), assetOrigin: gateway?.origin ?? '' }
      case 'outbox.status': return outboxStatus(id)
      case 'task.cancel': return cancelTask(id)
      case 'asset.grant':
        if (!gateway) throw deny('asset-unavailable', 501)
        return grantAssets(id, handle, params)
    }
  }

  async function runCanvasRoute(id, key, method, params, { etag, signal }) {
    const req = Object.assign(new EventEmitter(), {
      method, query: method === 'GET' ? params : { session: id }, body: method === 'POST' ? params : undefined,
      headers: { ...(typeof etag === 'string' && etag && { 'if-none-match': etag }) },
      socket: { remoteAddress: '127.0.0.1' }, resume() {},
    })
    const res = new RouteResponse()
    const finished = new Promise((resolve, reject) => {
      res.once('finish', resolve).once('error', reject).once('close', () => reject(deny('route-aborted', 499)))
    })
    finished.catch(() => {}) // 路由自己先抛错时，不留未处理的拒绝
    const abort = () => res.destroy()
    signal?.addEventListener('abort', abort, { once: true })
    if (signal?.aborted) abort()
    let timer
    try {
      await invokeRoute(key, req, res)
      // 路由返回后只剩文件流没写完
      timer = setTimeout(abort, RESPONSE_IDLE_MS)
      await finished
      return res.read()
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
      res.destroy()
    }
  }

  /** studio_read / studio_write：句柄有效才放行，之后和控制台走同一套路由准入。 */
  async function callCanvas(id, name, args, { signal }) {
    const { canvasHandle: handle, route: key } = args
    const reply = ({ status = 200, contentType = 'application/json', data, base64 = false, etag }, isError = false) =>
      result(`${key} ${status}`, { ok: status < 400, status, contentType, data, base64, ...(etag && { etag }) }, [], isError)
    const canvas = typeof handle === 'string' ? canvases.get(handle) : undefined
    if (!canvas) return reply({ status: 401, data: { error: handle === undefined ? 'canvas-handle-required' : 'canvas-expired' } }, true)
    if (canvas.sessionId !== id) return reply({ status: 403, data: { error: 'canvas-session-mismatch' } }, true)
    canvas.seenAt = Date.now()
    try {
      const method = name === 'studio_read' ? 'GET' : 'POST'
      const given = (method === 'GET' ? args.query : args.body) ?? {}
      if (!isObject(given)) throw deny('invalid-parameters', 400)
      for (const field of ['session', 'sessionId']) if (Object.hasOwn(given, field) && given[field] !== id) throw deny('session-mismatch')
      const params = method === 'POST' ? { ...given }
        : Object.fromEntries(Object.entries(given).filter(([, value]) => value != null).map(([field, value]) => [field, String(value)]))
      const policy = checkBridgePolicy(key, method, params)
      if (!policy.allowed) throw deny(policy.reason, policy.status)
      if (policy.action) {
        const data = await bound(id, row => runCanvasAction(row, key, handle, params, signal))
        return reply({ status: data?.ok === false ? 409 : 200, data })
      }
      params.session = id
      return reply(await runCanvasRoute(id, key, method, params, { etag: args.etag, signal }))
    } catch (e) {
      const status = e.status || (e instanceof TypeError || e instanceof RangeError ? 400 : 500)
      if (status === 500) log(e)
      return reply({ status, data: { error: status === 500 ? 'internal' : e.message } })
    }
  }

  function reminders(id, snap) {
    const status = outbox.status(id)
    const unread = status.pending + status.leased
    const edits = tracker.unreadEdits(id)
    const summary = edits.slice(0, 10).map(({ seq, label, kind, files }) => ({ seq, label, kind, files }))
    const text = [
      `未确认反馈 ${unread} 条（待领取 ${status.pending}，已领取 ${status.leased}）。未读手改 ${edits.length} 条。`,
      unread && '仅处理用 wait_for_feedback 领取的反馈，处理后用 ack_feedback 确认，避免重复处理。',
      edits.length && `先调 read_design_changes，targetKey 为 ${snap.targetKey}。\n` + summary.map(e => `#${e.seq} ${e.label || e.kind} ${e.files.join('、')}`).join('\n'),
    ].filter(Boolean).join('\n')
    return { text, data: { outbox: { ...status, unread }, unreadChanges: edits.length, changes: summary } }
  }

  function forgetTask(id, task) {
    if (activeTasks.get(id) !== task) return
    activeTasks.delete(id)
    task.unsubscribe?.()
    clearTimeout(task.timer)
  }

  function trackTask(row, taskId, connectionId, onDisconnect) {
    const id = row.sessionId
    // A retried begin with the same id must not transfer ownership.
    if (activeTasks.has(id)) return
    const task = { taskId, connectionId, abort() {
      if (activeTasks.get(id) !== task) return
      try {
        context.run(row, () => tracker.finishTask(id, { taskId, status: 'aborted' }))
      } catch (e) { log(e) }
      finally { forgetTask(id, task) }
    } }
    activeTasks.set(id, task)
    task.timer = setTimeout(task.abort, taskTimeout).unref()
    task.unsubscribe = onDisconnect?.(task.abort)
  }

  function cancelTask(id) {
    return bound(id, () => {
      const task = activeTasks.get(id)
      task?.abort()
      return { ok: true, cancelled: !!task, taskSeq: tracker.stateOf(id).taskSeq || 0 }
    })
  }

  // CLI begin and finish run in separate processes. Only the creator may
  // explicitly leave a task for a later command, with a bounded lifetime.
  function detachTask(id, taskId, connectionId) {
    const task = activeTasks.get(id)
    if (!task || task.taskId !== taskId || task.connectionId !== connectionId) throw Error('Task moved')
    task.unsubscribe?.()
    task.unsubscribe = null
    task.connectionId = null
    // Preserve a shorter, explicitly configured CLI lifetime.
    if (idleMs > 0 && idleMs < taskTimeout) {
      clearTimeout(task.timer)
      task.timer = setTimeout(task.abort, idleMs).unref()
    }
    return { ok: true, taskId }
  }

  async function dispatch(row, name, args, { signal, owner = 'agent', ui = false, connectionId, onDisconnect }) {
    const { sessionId: id, workspaceRoot } = row
    if (name === 'wait_for_feedback') {
      // 原生画布的反馈直接进对话，这里只剩没送出去、降级进来的，没有就不必等。
      const native = isNative(id)
      if (native) ledger?.settle(id, outbox)
      const { timeoutMs = native ? 0 : 30_000, limit = 10, immediate = native && args.timeoutMs === undefined } = args
      const data = immediate && !signal?.aborted
        ? { ...outbox.lease(id, { owner, limit }), timedOut: false, aborted: false }
        : await outbox.wait(id, { timeoutMs, limit, owner, signal })
      const head = data.aborted ? '等待已取消。' : data.timedOut ? '等待超时。'
        : data.items.length ? `收到 ${data.items.length} 条画布反馈，处理完请用 ack_feedback 确认。` : '暂无待领取反馈。'
      return result(head + '\n' + JSON.stringify(data), data)
    }
    signal?.throwIfAborted()
    if (name === 'ack_feedback') {
      const { ids, leaseId, allowPending, changeReceipt } = args
      if (!ids?.length && !leaseId && !changeReceipt) throw new Error('请提供 ids、leaseId 或 changeReceipt')
      const data = outbox.ack(id, { ids, leaseId, allowPending: allowPending === true })
      if (changeReceipt !== undefined) {
        data.changes = tracker.ackChanges(id, changeReceipt)
        data.ok &&= data.changes.ok
      }
      return jsonResult(data)
    }
    if (name === 'begin_design_task' || name === 'finish_design_task') {
      const start = name === 'begin_design_task'
      if (args.taskId !== undefined && (typeof args.taskId !== 'string' || !args.taskId.trim())) throw Error('Invalid taskId')
      if (start) {
        const data = tracker.beginTask(id, args)
        if (data.ok) trackTask(row, data.taskId, connectionId, onDisconnect)
        return jsonResult(data)
      }
      const task = activeTasks.get(id)
      try { return jsonResult(tracker.finishTask(id, args)) }
      finally {
        if (task && tracker.stateOf(id).activeTask?.id !== task.taskId) forgetTask(id, task)
      }
    }
    const exec = { agent: { session: asSession(row) }, signal }
    const snap = await tracker.readySnapshot(id)
    if (name === 'open_studio') {
      const already = canvasOpen(id)
      nativeSessions.add(id)
      onDisconnect?.(() => nativeSessions.delete(id))
      const reminder = reminders(id, snap)
      return result([
        already ? '这个对话的画布本来就开着，之后不用再调 open_studio。' : '已在右侧打开设计画布。',
        snap.target ? `当前设计 ${snap.label}，切换设计用 preview_page。` : '还没有打开设计，用 preview_page 打开。',
        reminder.text,
      ].join('\n'), { sessionId: id, workspaceRoot, target: snap.target, targetKey: snap.targetKey, alreadyOpen: already, ...reminder.data })
    }
    if (name === 'read_design_changes') {
      const data = await readDesignChangesTool.execute({ ...args, targetKey: args.targetKey ?? snap.targetKey }, exec)
      return result([JSON.stringify(data), data.receipt && `处理完请调用 ack_feedback，changeReceipt 为 ${data.receipt}。`].filter(Boolean).join('\n'), data)
    }

    const lines = []
    let images = []
    let data = {}
    if (name === 'studio_context') {
      const notices = await studio.collectNotices(id)
      const fixNotes = snap.target?.kind === 'file'
        ? (readFixNotes(snap.target.root)?.list || []).filter(note => note.status !== 'resolved' &&
          (snap.target.directory || note.page === snap.focus)) : []
      const feedback = outbox.list(id, { limit: Number.MAX_SAFE_INTEGER }).items.filter(item => item.state === 'pending').slice(0, 3)
        .map(({ kind, text }) => ({ kind, preview: text.length > 60 ? text.slice(0, 60) + '…' : text }))
      data = { sessionId: id, workspaceRoot, target: snap.target, targetKey: snap.targetKey, screens: snap.screens || [],
        focus: snap.focus, url: snap.url, activeTask: snap.activeTask, taskSeq: snap.taskSeq, notices, fixNotes, feedback }
      lines.push(`工作区 ${workspaceRoot}`, ...notices.map(n => n.text),
        snap.target ? '屏幕清单 ' + data.screens.map(s => s.key).join('、') : '尚未打开预览，请调用 preview_page。',
        `待处理修复便签 ${fixNotes.length} 条。`, ...fixNotes.map(n => `- ${n.page} [${n.id}] ${n.title} ${n.detail}`),
        ...feedback.map(item => `反馈预览 [${item.kind}] ${item.preview}`))
    } else {
      if (name === 'preview_page') args = { ...args, target: previewTarget(args.target, workspaceRoot) }
      const output = await toolDefs.get(name).execute(args, exec, ctx)
      lines.push(output.text)
      images = (output.images || []).map(ref => ({ data: ref.data, mimeType: ref.mediaType }))
      if (name === 'preview_page') {
        const current = tracker.snapshot(id)
        data = { url: output.url, target: current.target, targetKey: current.targetKey, screens: current.screens || [] }
      }
    }
    if (name === 'studio_context' || name === 'preview_page') {
      if (owner !== 'mcp') {
        data.canvasUrl = canvasUrl(id)
        lines.push('画布 ' + data.canvasUrl)
      } else {
        // 对话里不出现本机链接：画布由宿主自己打开，或由用户在终端打开
        delete data.url
        data.screens = data.screens.map(({ url, ...screen }) => screen)
        if (!ui) lines.push(`要看画布，请用户在终端运行 design-studio ui --workspace "${workspaceRoot}" --session ${id}`)
        else if (!canvasOpen(id)) lines.push('这个对话的画布还没打开，调一次 open_studio。')
      }
    }
    const reminder = reminders(id, tracker.snapshot(id))
    lines.push(reminder.text)
    return result(lines.join('\n'), { ...data, ...reminder.data }, images)
  }

  async function callTool(sessionId, name, args = {}, opts = {}) {
    try {
      if (!isAllowedTool(name) && !(opts.ui && isUiTool(name))) throw deny('Tool disabled in standalone mode')
      if (!isObject(args)) throw new TypeError('Invalid tool arguments')
      // 画布的轮询不算智能体在干活：不给任务续时，也不给反馈续租
      if (name === 'studio_read' || name === 'studio_write') return await callCanvas(sessionId, name, args, opts)
      return await bound(sessionId, row => {
        activeTasks.get(sessionId)?.timer.refresh()
        // A transient outbox error must not prevent finish_design_task.
        // wait_for_feedback must not renew an orphaned lease if the agent lost context.
        if (name !== 'wait_for_feedback') {
          try { outbox.renew(sessionId) } catch (e) { log(e) }
        }
        return dispatch(row, name, args, opts)
      })
    } catch (e) {
      return result(e.message, { error: e.message }, [], true)
    }
  }

  const prepareSession = id => bound(id, () => tracker.readySnapshot(id))
  return { callTool, listTools, invokeRoute, prepareSession, dispose, detachTask, cancelTask, registerCanvas, outboxStatus, previewOrigins: scope.previewOrigins, hasActiveTasks: () => activeTasks.size > 0 }
}
