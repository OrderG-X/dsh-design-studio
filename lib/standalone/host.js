import { AsyncLocalStorage } from 'node:async_hooks'
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import path from 'node:path'
import { Writable } from 'node:stream'
import { fileURLToPath, pathToFileURL } from 'node:url'
import {
  apply, studio, previewTool, checkTool, lookTool, readDesignChangesTool,
  photoTool, findIconsTool, useIconsTool, findComponentsTool, fontTool, styleTool, systemTool, frameTool, handoffTool, compareTool,
} from '../index.js'
import { apply as annotations } from '../annotations-row.js'
import { apply as defaultOn } from '../default-on.js'
import { frameSection, listFrames } from '../frames.js'
import { apply as offline } from '../offline.js'
import { readFixNotes } from '../fix-notes.js'
import { listSystems, skillSection } from '../system.js'
import { isWatched } from './feedback-watch.js'
import { createNativeCanvases } from './native-canvas.js'
import { snapshotBundle } from './panel-snapshot.js'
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
const REMIND_AFTER_MS = 15_000 // 给 AI 留出自己来取、把话说完的时间
const REMIND_AGAIN_MS = 90_000 // 画布说没提成，或者没下文了，隔这么久再给
const toolDefs = new Map([
  previewTool, checkTool, lookTool, readDesignChangesTool,
  photoTool, findIconsTool, useIconsTool, findComponentsTool, fontTool, styleTool, systemTool, frameTool, handoffTool, compareTool,
].map(tool => [tool.name, tool]))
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
// 宿主菜单里的图标：20×20 线条，跟着菜单的字色走
const MENU_ICON = { mimeType: 'image/svg+xml', sizes: ['20x20'], src: 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.33" stroke-linecap="round" stroke-linejoin="round"><path d="M17 9V6a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h4M3 7.5h14M11 10.5l6 2.2-2.6 1.1-1.2 2.7z"/></svg>').toString('base64') }
const uiTools = [
  {
    name: 'open_studio', title: 'Design Studio', icons: [MENU_ICON],
    description: '在右侧打开设计画布。每个对话画布没开时调一次即可，重复调用会多开标签页。打开或切换设计用 preview_page，已开的画布会自动刷新。',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    _meta: {
      ui: { resourceUri: CANVAS_URI, visibility: ['model', 'app'] },
      'openai/ui': { entrypoints: [{ type: 'thread' }, { type: 'global' }] },
      // tabKey：再调一次回到同一个标签页
      'com.google.antigravity/ui': { entrypoints: [
        { type: 'aux_pane', title: 'Design Studio', tabKey: 'resourceUri' }, { type: 'global', title: 'Design Studio' },
      ] },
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

// 有内置浏览器、但不会嵌画布的宿主（Grok Build 桌面版的 Agent 窗口）：画布开在它的浏览器面板里
const paneTool = {
  name: 'open_studio', title: 'Design Studio',
  description: '在右侧面板打开设计画布，并让画布上发来的消息能叫醒这个对话。每个对话开始设计时调一次，照返回的步骤做完才算打开。打开或切换设计用 preview_page，已开的画布会自动刷新。',
  inputSchema: { type: 'object', properties: {} },
  annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
}

function listTools({ ui = false, pane = false } = {}) {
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
    if ((ui || pane) && name === 'wait_for_feedback') delete inputSchema.properties.timeoutMs.default
    return { name, description, inputSchema }
  })
  if (ui) return [...tools, ...structuredClone(uiTools)]
  return pane ? [...tools, structuredClone(paneTool)] : tools
}

const deny = (reason, status = 403) => Object.assign(new Error(reason), { status })
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
let libraries = [] // The user's design guidelines and shells, which are previewed and edited like a design of the project.
function resolveLocal(input, root, allowMissingLeaf = false) {
  let check = assertWithinWorkspace(input, root, { allowMissingLeaf })
  if (check.reason === 'outside-workspace' && path.isAbsolute(input)) for (const dir of libraries) {
    const own = assertWithinWorkspace(input, dir, { allowMissingLeaf })
    if (own.ok && path.dirname(own.resolved) !== own.resolved && own.resolved !== fs.realpathSync.native(dir)) check = own
  }
  if (!check.ok) throw deny(check.reason)
  return check.resolved
}

/**
 * The files and folders the model names in a tool call have to lie in the project, like the target of
 * preview_page: what the tool reads there comes back as text or as a picture. Web addresses pass.
 */
function checkToolPaths(name, args, root, home) {
  const web = value => /^\d{2,5}$/.test(value) || /^https?:\/\//i.test(value) || /^(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test(value)
  // What a page address may carry behind the file: index.html#/login
  const local = value => {
    let file = value.trim()
    if (!file || web(file)) return value
    let tail = ''
    if (/^file:\/\//i.test(file)) {
      const url = new URL(file)
      tail = url.search + url.hash
      file = fileURLToPath(url)
    } else {
      file = resolve(file)
      const split = !fs.existsSync(file) && /^([^?#]+)([?#].*)$/.exec(file)
      if (split) [, file, tail] = split
    }
    inProject(file, value)
    return tail ? pathToFileURL(file).href + tail : file
  }
  const resolve = value => path.resolve(root, value.replace(/^~(?=$|[\\/])/, home))
  const inProject = (file, value) => {
    // Of a folder which is still to be made, the part which exists decides.
    let there = file
    while (!fs.existsSync(there) && path.dirname(there) !== there) there = path.dirname(there)
    try { resolveLocal(there, root) } catch (error) {
      if (error.message !== 'outside-workspace') throw error
      throw Object.assign(deny(error.message), { message: `${value} 不在这个项目里，设计台不读项目外的文件。要用它，先复制到项目里（${root}）` })
    }
    return file
  }
  const onDisk = value => inProject(/^file:\/\//i.test(value) ? fileURLToPath(value) : resolve(value), value)
  const checked = { ...args }
  // The tools turn what they are given into text, so a list with one path in it is that path. Check the same text.
  for (const field of ['dir', 'dest']) { // Always folders on the disk, whatever they look like.
    const value = args[field] == null ? '' : String(args[field]).trim()
    if (args[field] != null) checked[field] = value && onDisk(value)
  }
  if (name === 'compare_design' && args.url != null) checked.url = local(String(args.url))
  // What the tool itself takes for a web address (resolveSource): it reads everything else from the disk.
  if (name === 'extract_design_system') checked.sources = [args.sources].flat(Infinity).map(source => String(source ?? '').trim()).filter(Boolean).map(source =>
    /^https?:\/\//i.test(source) || /^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(source) && !fs.existsSync(path.resolve(root, source)) ? source : onDisk(source))
  return checked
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

// `path` is no project file here: a file the route itself wrote before, the browser to use, the address of a screen.
const OTHER_PATHS = new Set(['reveal', 'submit', 'browser', 'phone'])
function checkRoutePaths(key, params, root) {
  if (key === 'open' && (!params.workId || params.target)) params.target = previewTarget(params.target, root)
  if (key === 'works' && params.op === 'relocate') params.to = resolveLocal(params.to, root)
  for (const field of ['root', 'dir', 'file', 'path', 'dest', 'project', 'workspace', 'workspaceRoot']) {
    if (field === 'path' && OTHER_PATHS.has(key)) continue
    if (params[field] != null && params[field] !== '') {
      const allowMissing = ((key === 'project' || key === 'muse') && field === 'dest') || (key === 'works' && field === 'dir' && (params.op === 'hide' || params.op === 'restore'))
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
  canvasUrl = id => consoleOrigin + '/#session=' + encodeURIComponent(id), paneUrl = canvasUrl, openWindow, remindAfterMs = REMIND_AFTER_MS, remindAgainMs = REMIND_AGAIN_MS }) {
  if (paths.mode !== 'standalone') throw new Error('Standalone studio paths required')
  if (studio.tracker) throw new Error('This process already hosts a Design Studio instance')
  libraries = [paths.systemsDir, paths.framesDir]
  const routes = new Map()
  const cleanups = []
  const activeTasks = new Map()
  const taskEnded = new Map() // 会话 → 上一个任务什么时候收的尾
  const canvases = new Map() // 画布句柄 → { sessionId, seenAt }
  const granted = new Map() // 会话 → 素材凭证签给了哪个目标
  const nativeSessions = new Set() // 调过 open_studio 的会话
  const panes = new Map() // 会话 → 宿主浏览器面板里开着几个画布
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
    // The materials come from the npm mirrors, like inside DSH. Whoever wants no network sets this.
    if (/^(?:1|true|yes|on)$/i.test(process.env.DESIGN_STUDIO_OFFLINE || '')) offline(ctx)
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
    if (canvas.panel) return
    const { sessionId } = canvas
    Promise.resolve().then(() => live?.stop?.({ sessionId, canvasHandle: handle, params: {} })).catch(log)
    if (!canvasesOf(sessionId).length) revokeAssets(sessionId)
  }

  function revokeAssets(sessionId) {
    granted.delete(sessionId)
    gateway?.revokeSession(sessionId)
  }

  /** 句柄由 MCP 进程签发，随它的连接失效。登记后只认这一个会话。 */
  function registerCanvas(sessionId, handle, { onDisconnect, panel = false } = {}) {
    if (typeof handle !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(handle)) throw deny('invalid-canvas-handle')
    if (!sessions.get(sessionId)) throw deny('unknown-session')
    if (canvases.has(handle) && canvases.get(handle).sessionId !== sessionId) throw deny('canvas-session-mismatch')
    // 宿主重启 MCP 进程时，新旧两个会同时连着一小会儿。最后一个走了才算画布没了
    const canvas = canvases.get(handle) ?? { sessionId, holders: 0, panel }
    canvas.holders++
    canvas.seenAt = Date.now()
    canvases.set(handle, canvas)
    if (canvases.size > MAX_CANVASES) {
      dropCanvas([...canvases].reduce((oldest, entry) => entry[1].seenAt < oldest[1].seenAt ? entry : oldest)[0])
    }
    onDisconnect?.(() => { if (--canvas.holders <= 0 && canvases.get(handle) === canvas) dropCanvas(handle) })
    return { ok: true, assetOrigin: gateway?.origin ?? '' }
  }

  /** 从侧栏点开的画布换一个设计看：先从原来的会话上摘下来，才能登记到另一个 */
  function releaseCanvas(handle) {
    dropCanvas(handle)
    return { ok: true }
  }

  /** 还没进任何项目时，首页上那张卡片的图。只借作品自己的目录当边界，不留会话 */
  async function thumbnail({ id, dir }) {
    const row = { sessionId: 'launcher', workspaceId: 'launcher', workspaceRoot: fs.realpathSync.native(dir) }
    const res = await context.run(row, () => callRoute((req, out) => routes.get('workthumb')(req, out, { principal: { kind: 'owner' } }), 'workthumb', 'GET', { id }))
    return res.status === 200 && res.base64 ? { contentType: res.contentType, data: res.data } : { data: '' }
  }

  /** 浏览器面板里的画布一直连着一条线。线断了就是关了，切到别的标签页不算 */
  function openPane(sessionId) {
    panes.set(sessionId, (panes.get(sessionId) ?? 0) + 1)
    let open = true
    return () => {
      if (!open) return
      open = false
      const left = panes.get(sessionId) - 1
      if (left > 0) panes.set(sessionId, left)
      else panes.delete(sessionId)
    }
  }

  const canvasesOf = id => [...canvases.values()].filter(canvas => !canvas.panel && canvas.sessionId === id)
  const canvasOpen = id => canvasesOf(id).some(canvas => Date.now() - canvas.seenAt < CANVAS_IDLE_MS)
  const isNative = id => nativeSessions.has(id) || canvasesOf(id).length > 0

  function outboxStatus(id) {
    const items = outbox.list(id, { limit: 200 }).items.slice(-50)
    const status = outbox.status(id)
    if (isWatched(paths.runtimeDir, id)) status.waiters++ // 有对话挂着监听，一发就叫醒它
    return { ok: true, ...status, items, latestItem: items.at(-1) || null }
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

  const working = id => !!tracker.stateOf(id).activeTask

  // ── 怕打断才排队的反馈 ──
  // 收尾时 finish_design_task 会让 AI 来取。它没取（任务被停掉、宿主断过），就请画布在对话里提一句。
  // 哪几条还没提过记在账本里：换画布、后台重启、取走了没确认又退回来，都还接得上
  const startedAt = Date.now()
  const offers = new Map() // 会话 → { token, at, times }，最近一次交给画布去提的
  /** 现在该提的那次。画布没说提成，过一阵再给，一共三回 */
  function reminderFor(id) {
    const waiting = working(id) ? [] : ledger.unreminded(id)
    if (!waiting.length) return undefined
    const { items, pending } = outbox.list(id, { limit: 200 })
    const states = new Map(items.map(item => [item.id, item.state]))
    const handled = waiting.filter(entry => !states.has(entry.outboxId))
    if (handled.length) ledger.markReminded(id, handled.map(entry => entry.requestId))
    const due = waiting.filter(entry => states.get(entry.outboxId) === 'pending')
    if (!due.length) return undefined
    const requestIds = due.map(entry => entry.requestId), token = requestIds.join('\n')
    const now = Date.now(), before = offers.get(id)
    const times = before?.token === token ? before.times : 0
    if (now - Math.max(startedAt, taskEnded.get(id) || 0, ...due.map(entry => entry.updatedAt)) < remindAfterMs) return undefined
    if (times >= 3 || (before && now - before.at < remindAgainMs)) return undefined
    offers.set(id, { token, at: now, times: times + 1 })
    return { requestIds, pending }
  }

  function deliver(row, action, handle, params) {
    const { sessionId: id } = row
    const by = { canvasHandle: handle }
    switch (action) {
      case 'status': return { ok: true, ...ledger.status(id), isSender: ledger.isSender(id, handle), outbox: outbox.status(id),
        ...(params.reminders && ledger.isSender(id, handle) && { reminder: reminderFor(id) }) }
      case 'claim': return ledger.claimSender(id, handle)
      // busy：AI 手上有没有活，以登记这一刻为准，画布上次问到的可能过时了
      case 'begin': return { ...ledger.begin({
        sessionId: id, canvasHandle: handle, requestId: params.requestId,
        payload: isObject(params.payload) ? { ...params.payload, workspaceId: row.workspaceId } : params.payload,
      }), busy: working(id) }
      case 'complete': return ledger.markSent(id, params.requestId, { ...by, drafted: params.drafted === true })
      case 'uncertain': return ledger.markUncertain(id, params.requestId, by)
      case 'reminded': return ledger.markReminded(id, params.requestIds)
      case 'dismiss': return ledger.dismissUncertain(id, params.requestId, by)
      case 'resend': return { ...ledger.resend({
        sessionId: id, canvasHandle: handle, requestId: params.requestId, nextRequestId: params.nextRequestId,
      }), busy: working(id) }
      case 'fail': {
        const moved = ledger.fallbackToOutbox(id, params.requestId, outbox, { ...by, held: params.held === true })
        return { ...moved, outbox: outbox.status(id) }
      }
    }
  }

  // 连点只开一个：正在开的等同一个结果，开好 3 秒内不再开。各个会话分开算
  const windows = new Map() // 会话 → 正在开、刚开好的那一次
  async function showWindow(id) {
    if (!openWindow) throw deny('window-unavailable', 501)
    const last = windows.get(id)
    if (last) return last.then(done => done.ok ? { ok: true, reused: true } : done)
    const opening = (async () => {
      try {
        const { mode, reason } = await openWindow(canvasUrl(id), id)
        return mode === 'app' ? { ok: true, mode } : { ok: false, reason }
      } catch (error) {
        log(error)
        return { ok: false, reason: 'launch-failed' }
      }
    })()
    windows.set(id, opening)
    const done = await opening
    if (done.ok) setTimeout(() => windows.delete(id), 3000).unref()
    else windows.delete(id)
    return done
  }

  // 宿主自己的面板里那块画布（Grok Build 桌面版）
  const native = createNativeCanvases({ paths, bound, sessions, outbox, registerCanvas, callCanvas, log })
  cleanups.push(() => native.dispose())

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
      case 'window.open': return showWindow(id)
      case 'asset.grant':
        if (!gateway) throw deny('asset-unavailable', 501)
        return grantAssets(id, handle, params)
    }
  }

  const runCanvasRoute = (id, key, method, params, opts) => callRoute((req, res) => invokeRoute(key, req, res), key, method, params, { ...opts, id })

  async function callRoute(handle, key, method, params, { id, etag, signal } = {}) {
    const req = Object.assign(new EventEmitter(), {
      url: API + key + '?' + new URLSearchParams(method === 'GET' ? params : {}),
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
      await handle(req, res)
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
  async function callCanvas(id, name, args, { signal, threadId }) {
    const { canvasHandle: handle, route: key } = args
    const reply = ({ status = 200, contentType = 'application/json', data, base64 = false, etag }, isError = false) =>
      result(`${key} ${status}`, { ok: status < 400, status, contentType, data, base64, ...(etag && { etag }) }, [], isError)
    const canvas = typeof handle === 'string' ? canvases.get(handle) : undefined
    if (!canvas) return reply({ status: 401, data: { error: handle === undefined ? 'canvas-handle-required' : 'canvas-expired' } }, true)
    // 会话可能是后来才归了某个对话，别的 MCP 进程还不知道
    const owner = sessions.get(id)?.threadId
    if (canvas.sessionId !== id || (threadId && owner && threadId !== owner)) return reply({ status: 403, data: { error: 'canvas-session-mismatch' } }, true)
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
      if (canvas.panel && key === 'bundle' && tracker.stateOf(id).target?.kind === 'proxy') {
        return reply(await bound(id, () => snapshotBundle(id, params)))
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

  /** Inside DSH the skill ends with this. A skill file cannot know what the user has saved, so the tools say it. */
  function libraryNote() {
    try {
      return [listSystems(paths.systemsDir).length && skillSection(paths.systemsDir), listFrames(paths.framesDir).length && frameSection(paths.framesDir)]
        .filter(Boolean).join('').trim()
    } catch (e) { log(e); return '' }
  }

  function forgetTask(id, task) {
    if (activeTasks.get(id) !== task) return
    activeTasks.delete(id)
    taskEnded.set(id, Date.now())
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

  async function dispatch(row, name, args, { signal, owner = 'agent', ui = false, pane = false, connectionId, onDisconnect }) {
    const { sessionId: id, workspaceRoot } = row
    if (name === 'wait_for_feedback') {
      // 原生画布的反馈直接进对话，这里只剩没送出去、降级进来的，没有就不必等。
      const embedded = pane || isNative(id)
      native.collect(id)
      if (embedded) ledger?.settle(id, outbox)
      const { timeoutMs = embedded ? 0 : 30_000, limit = 10, immediate = embedded && args.timeoutMs === undefined } = args
      const data = immediate && !signal?.aborted
        ? { ...outbox.lease(id, { owner, limit }), timedOut: false, aborted: false }
        : await outbox.wait(id, { timeoutMs, limit, owner, signal })
      // Whatever wakes the conversation speaks once per item, not again for those which did not fit into this batch.
      const left = data.items.length && pane ? outbox.status(id).pending : 0
      const head = data.aborted ? '等待已取消。' : data.timedOut ? '等待超时。'
        : data.items.length ? `收到 ${data.items.length} 条画布反馈，处理完请用 ack_feedback 确认。${left ? `还有 ${left} 条没领，确认后再调一次 wait_for_feedback。` : ''}` : '暂无待领取反馈。'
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
        const library = data.ok && libraryNote()
        return jsonResult(library ? { ...data, library } : data)
      }
      const task = activeTasks.get(id)
      try {
        const data = tracker.finishTask(id, args)
        let pending = 0
        try { ({ pending } = outbox.status(id)) } catch (e) { log(e) } // 任务已经收尾了，队列读不出来不算它失败
        // 干活时发来、怕打断才排队的，收尾时交代一声，不然没人再来取
        return !data.ok || !pending ? jsonResult(data)
          : result(`${JSON.stringify(data)}\n画布里还有 ${pending} 条用户发来的反馈没领取。先用 wait_for_feedback 领取并处理，再用 ack_feedback 确认。`, { ...data, pendingFeedback: pending })
      }
      finally {
        if (task && tracker.stateOf(id).activeTask?.id !== task.taskId) forgetTask(id, task)
      }
    }
    const exec = { agent: { session: asSession(row) }, signal }
    const snap = await tracker.readySnapshot(id)
    if (name === 'open_studio' && pane) {
      const canvasFile = await native.open(row)
      const already = panes.has(id)
      const reminder = reminders(id, snap)
      return result([
        snap.target ? `当前设计 ${snap.label}，切换设计用 preview_page。` : '还没有打开设计，用 preview_page 打开。', reminder.text,
      ].join('\n'), { sessionId: id, workspaceRoot, target: snap.target, targetKey: snap.targetKey, alreadyOpen: already,
        listening: isWatched(paths.runtimeDir, id), ...(canvasFile ? { canvasFile } : { canvasUrl: paneUrl(id) }), ...reminder.data })
    }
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
      const library = !snap.target && libraryNote()
      if (library) lines.push(data.library = library)
    } else {
      args = name === 'preview_page' ? { ...args, target: previewTarget(args.target, workspaceRoot) } : checkToolPaths(name, args, workspaceRoot, paths.home)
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
        if (pane) { if (!panes.has(id) && !native.has(id)) lines.push('画布还没打开，调一次 open_studio，照它返回的步骤做。') }
        else if (!ui) lines.push(`要看画布，请用户在终端运行 design-studio ui --workspace "${workspaceRoot}" --session ${id}`)
        else if (!canvasOpen(id)) lines.push('这个对话的画布还没打开，调一次 open_studio。')
      }
    }
    const reminder = reminders(id, tracker.snapshot(id))
    lines.push(reminder.text)
    return result(lines.join('\n'), { ...data, ...reminder.data }, images)
  }

  async function callTool(sessionId, name, args = {}, opts = {}) {
    try {
      if (!isAllowedTool(name) && !(opts.ui && isUiTool(name)) && !(opts.pane && name === 'open_studio')) throw deny('Tool disabled in standalone mode')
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

  /** Grok Build 一打开项目，菜单里就有画布，不用等 AI 来开 */
  const offerCanvas = id => bound(id, async row => {
    await tracker.readySnapshot(id)
    return { canvasFile: await native.offer(row) }
  })

  const prepareSession = id => bound(id, () => tracker.readySnapshot(id))
  return { callTool, listTools, openPane, releaseCanvas, offerCanvas, thumbnail, hasPanes: () => panes.size > 0 || native.active(), nativeSettled: native.settled, invokeRoute, prepareSession, dispose, detachTask, cancelTask, registerCanvas, outboxStatus, previewOrigins: scope.previewOrigins, hasActiveTasks: () => activeTasks.size > 0 || native.busy() }
}
