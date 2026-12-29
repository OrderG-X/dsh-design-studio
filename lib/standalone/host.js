import { AsyncLocalStorage } from 'node:async_hooks'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { apply, studio, previewTool, checkTool, lookTool, readDesignChangesTool } from '../index.js'
import { apply as annotations } from '../annotations-row.js'
import { apply as defaultOn } from '../default-on.js'
import { apply as offline } from '../offline.js'
import { readFixNotes } from '../fix-notes.js'
import { assertWithinWorkspace, isAllowedTool, STANDALONE_TOOLS } from './policy.js'

const API = '/dsh-design-studio/api/'
const TASK_IDLE_MS = 5 * 60_000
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

function listTools() {
  return [...STANDALONE_TOOLS].filter(isAllowedTool).map(name => {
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
    return { name, description, inputSchema }
  })
}

const deny = reason => Object.assign(new Error(reason), { status: 403 })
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

export function createStandaloneHost({ paths, consoleOrigin, sessions, outbox, log = () => {}, idleMs, taskIdleMs = TASK_IDLE_MS,
  canvasUrl = id => consoleOrigin + '/#session=' + encodeURIComponent(id) }) {
  if (paths.mode !== 'standalone') throw new Error('Standalone studio paths required')
  if (studio.tracker) throw new Error('This process already hosts a Design Studio instance')
  const routes = new Map()
  const cleanups = []
  const activeTasks = new Map()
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

  async function dispatch(row, name, args, { signal, owner = 'agent', connectionId, onDisconnect }) {
    const { sessionId: id, workspaceRoot } = row
    if (name === 'wait_for_feedback') {
      const { timeoutMs = 30_000, limit = 10, immediate = false } = args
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
      data.canvasUrl = canvasUrl(id)
      lines.push('画布 ' + data.canvasUrl)
    }
    const reminder = reminders(id, tracker.snapshot(id))
    lines.push(reminder.text)
    return result(lines.join('\n'), { ...data, ...reminder.data }, images)
  }

  async function callTool(sessionId, name, args = {}, opts = {}) {
    try {
      if (!isAllowedTool(name)) throw deny('Tool disabled in standalone mode')
      if (!args || typeof args !== 'object' || Array.isArray(args)) throw new TypeError('Invalid tool arguments')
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
  return { callTool, listTools, invokeRoute, prepareSession, dispose, detachTask, cancelTask, previewOrigins: scope.previewOrigins, hasActiveTasks: () => activeTasks.size > 0 }
}
