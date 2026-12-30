import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { resolveStudioPaths } from '../paths.js'
import { APP_MIME, canvasResource, isCanvasUri, readCanvasResource } from './mcp-app-resource.js'
import { createMcpServer } from './mcp-transport.js'
import { assertWithinWorkspace, isAllowedTool, isUiTool } from './policy.js'

const packageRoot = fileURLToPath(new URL('../../', import.meta.url))
export const VERSION = JSON.parse(fs.readFileSync(path.join(packageRoot, 'package.json'), 'utf8')).version
const disconnects = new Set(['EPIPE', 'ECONNRESET', 'ENOENT', 'ECONNREFUSED'])

const UI_EXTENSION = 'io.modelcontextprotocol/ui'
const SANDBOX_STATE = 'codex/sandbox-state'
const TURN = 'x-codex-turn-metadata'
const RESOURCE_NOT_FOUND = -32002
const MAX_CANVASES = 64
// Tools which can start work in a project, so they may say which one.
const ENTRY_TOOLS = new Set(['open_studio', 'preview_page', 'begin_design_task', 'studio_context'])

const review = [
  'Use studio_context to orient yourself and read_design_changes to review manual canvas edits before touching the files.',
  'Verify the result with check_design and look_design, then call finish_design_task with the taskId returned by begin_design_task.',
]
const uiInstructions = [
  'For a new design or a real project, start with begin_design_task.',
  'This host shows the canvas natively. If the canvas is not open in this conversation yet, call open_studio once. Each further open_studio call opens another tab, so use preview_page to open or switch designs: the open canvas refreshes by itself.',
  'Never paste localhost links into the conversation.',
  ...review,
  'Canvas feedback normally arrives as a message. wait_for_feedback returns at once with any items that could not be sent that way. Confirm them with ack_feedback.',
].join(' ')
const textInstructions = [
  'For a new design or a real project, start with begin_design_task and open the page with preview_page.',
  'Never paste localhost links into the conversation. To see the canvas, the user runs design-studio ui, which opens a standalone app window.',
  ...review,
  'In continuous design mode, receive selections, brush marks and notes with wait_for_feedback, and confirm them with ack_feedback.',
].join(' ')

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)

/** Whether this client renders MCP Apps, from its initialize params. */
export function supportsMcpApps(clientParams) {
  const types = clientParams?.capabilities?.extensions?.[UI_EXTENSION]?.mimeTypes
  return Array.isArray(types) && types.some(type => typeof type === 'string' && type.replace(/\s+/g, '').toLowerCase() === APP_MIME)
}

/** Codex reports sandboxCwd as a file:// URI, other sources use plain absolute paths. Anything else is ''. */
function localPath(value) {
  if (typeof value !== 'string') return ''
  try {
    const file = /^file:/i.test(value) ? fileURLToPath(value) : value
    return path.isAbsolute(file) && !file.includes('\0') ? path.normalize(file) : ''
  } catch { return '' }
}

function turnOf(meta) {
  const turn = meta?.[TURN]
  if (typeof turn !== 'string') return isObject(turn) ? turn : {}
  try {
    const parsed = JSON.parse(turn)
    return isObject(parsed) ? parsed : {}
  } catch { return {} }
}

export function threadIdOf(meta) {
  const id = [meta?.threadId, meta?.thread_id, turnOf(meta).thread_id].find(value => typeof value === 'string' && value.trim())
  return id && id.length <= 256 ? id : undefined
}

const isDirectory = dir => {
  try { return fs.statSync(dir).isDirectory() } catch { return false }
}
const real = dir => {
  try { return fs.realpathSync.native(dir) } catch { return path.resolve(dir) }
}

/** A plugin host may start us in its plugin cache, the package itself, / or the home directory. None is a project. */
export function isProjectDirectory(dir, home = os.homedir()) {
  const at = real(dir)
  return isDirectory(at) && at !== path.parse(at).root && at !== real(home) && at !== real(packageRoot) &&
    !/\/\.codex\/plugins(?:\/|$)/.test(at.split(path.sep).join('/'))
}

/** The projects the host names for this conversation. The sandbox is the one it works in. Without it there may be several, in no order that means anything. */
function metaWorkspaces(meta) {
  const sandbox = sandboxOf(meta)
  if (sandbox && isDirectory(sandbox)) return [sandbox]
  const { workspaces } = turnOf(meta)
  const dirs = (Array.isArray(workspaces) ? workspaces : Object.keys(workspaces ?? {})).map(localPath).filter(dir => dir && isDirectory(dir))
  return dirs.filter((dir, i) => dirs.findIndex(other => real(other) === real(dir)) === i)
}

const sandboxOf = meta => localPath(meta?.[SANDBOX_STATE]?.sandboxCwd) || localPath(meta?.[SANDBOX_STATE + '-meta']?.sandboxCwd)

/** An explicit directory wins, but cannot leave the conversation's sandbox. Then Codex metadata, then a real project cwd. */
export function resolveWorkspace({ explicit, meta, cwd = process.cwd(), home } = {}) {
  const sandbox = sandboxOf(meta)
  if (explicit !== undefined) {
    const dir = localPath(explicit)
    if (!dir) throw new Error('workspace must be an absolute path to the project directory')
    if (sandbox && !assertWithinWorkspace(dir, sandbox).ok) {
      throw new Error(`workspace ${dir} is outside this conversation's directory ${sandbox}. Use a directory inside it, or open the project in its own conversation.`)
    }
    return dir
  }
  const found = metaWorkspaces(meta)
  if (found.length === 1) return found[0]
  if (found.length) {
    throw new Error(`Design Studio cannot tell which project this conversation works on, because the host names several: ${found.join(', ')}. Call the tool again with workspace set to the absolute path of the one you mean.`)
  }
  if (isProjectDirectory(cwd, home)) return cwd
  throw new Error('Design Studio cannot tell which project this conversation works on. Call the tool again with workspace set to the absolute path of the project directory, or open the project folder in the host first.')
}

/**
 * @param host Name of the program which started this process (`mcp --host codex`). Reserved: the
 *   plugin manifests pass it and the CLI validates it, but nothing depends on it yet. What a host can
 *   do comes from its initialize params.
 */
export function runMcpStdio({
  workspace, sessionId = '', label = '', host = '',
  paths = resolveStudioPaths({ mode: 'standalone' }),
  connect = async options => (await import('./daemon.js')).connectDaemon(options),
  stdin = process.stdin, stdout = process.stdout, stderr = process.stderr,
} = {}) {
  // The CLI always passes a directory. Only one which differs from the cwd was asked for.
  const launchWorkspace = workspace !== undefined && path.resolve(workspace) !== process.cwd() ? path.resolve(workspace) : undefined
  let link
  let client
  let closed = false
  let ui = false
  const scopes = new Map() // workspace and thread → { workspace, threadId, sessionId }
  const chosen = new Map() // thread → directory the model named, for its later calls
  const canvases = new Map() // canvas handle → { scope }, least recently used first

  // Hosts spell the same directory differently (/var and /private/var on macOS).
  const keyOf = (dir, threadId) => JSON.stringify([real(dir), threadId ?? null])
  const scopesIn = dir => [...scopes.values()].filter(scope => real(scope.workspace) === real(dir))

  function scopeFor(explicit, meta) {
    const threadId = threadIdOf(meta)
    let dir
    if (explicit === undefined && chosen.has(threadId)) {
      try { dir = resolveWorkspace({ explicit: chosen.get(threadId), meta }) }
      catch { chosen.delete(threadId) } // The conversation moved to another directory.
    }
    dir ??= resolveWorkspace({ explicit: explicit ?? launchWorkspace, meta })
    if (explicit !== undefined) {
      // Never remember a mistyped path: every later call would fail on it.
      if (!isDirectory(dir)) throw new Error(`workspace ${dir} is not a directory`)
      chosen.set(threadId, explicit)
    }
    return scopeAt(dir, threadId)
  }

  function scopeAt(dir, threadId) {
    // --session pins one session for every conversation on this connection.
    const thread = sessionId ? undefined : threadId
    let scope = scopes.get(keyOf(dir, thread))
    if (!scope && !thread && !sessionId) {
      const named = scopesIn(dir)
      if (named.length === 1) scope = named[0]
    }
    if (!scope) scopes.set(keyOf(dir, thread), scope = { workspace: dir, threadId: thread, sessionId })
    return scope
  }

  /**
   * The scope a canvas belongs to, from the metadata of its first call. The canvas keeps it for good, so
   * it binds only when there is a single answer. Undefined when it could be several, or nothing is known.
   */
  function scopeForCanvas(meta) {
    const threadId = sessionId ? undefined : threadIdOf(meta)
    const dirs = metaWorkspaces(meta)
    // A directory given at launch settles which of several it is.
    const certain = dirs.length === 1 || (dirs.length > 1 && launchWorkspace !== undefined)
    const forThread = threadId ? [...scopes.values()].filter(scope => scope.threadId === threadId) : []
    if (threadId && (certain || (chosen.has(threadId) && forThread.length <= 1))) return scopeFor(undefined, meta)
    if (certain) {
      const dir = resolveWorkspace({ explicit: launchWorkspace, meta })
      // Without a thread the project decides. One conversation in it is certain. Two are not, even when
      // the host never named one of them.
      const here = scopesIn(dir)
      if (here.length) return here.length === 1 ? here[0] : undefined
      // The model may have named a directory inside the project.
      const named = localPath(chosen.get(undefined))
      const at = named && assertWithinWorkspace(named, dir).ok ? named : dir
      return scopesIn(at).length > 1 ? undefined : scopeAt(at)
    }
    const candidates = [...scopes.values()].filter(scope => (!threadId || scope.threadId === threadId) &&
      (!dirs.length || dirs.some(dir => assertWithinWorkspace(scope.workspace, dir).ok)))
    if (candidates.length) return candidates.length === 1 ? candidates[0] : undefined
    // Nothing to go by, unless the user pinned a directory or a session for the whole connection.
    return !dirs.length && (launchWorkspace !== undefined || sessionId) ? scopeFor(undefined, meta) : undefined
  }

  function closeClient() {
    const current = client
    client = undefined
    if (!current) return
    Promise.resolve().then(() => current.close()).catch(error => {
      stderr.write(`[design-studio] Could not close daemon connection: ${error.message}\n`)
    })
  }

  async function openLink() {
    try {
      const connection = await connect({ paths, autoStart: true })
      client = connection
      if (closed) throw new Error('MCP stdio closed')
      return { connection, pending: 0, sessions: new Map(), canvases: new Set() }
    } catch (error) {
      closeClient()
      link = undefined
      throw error
    }
  }

  async function openSession(current, scope) {
    // A session opened before the host named the conversation belongs to the first one that turns up.
    const unnamed = scope.threadId && !scope.sessionId ? scopes.get(keyOf(scope.workspace)) : undefined
    await current.sessions.get(unnamed)?.catch(() => {})
    const session = await current.connection.call('session.open', {
      workspace: scope.workspace, ...(scope.sessionId && { sessionId: scope.sessionId }), ...(label && { label }),
      ...(scope.threadId && { threadId: scope.threadId }),
      ...(unnamed?.sessionId && { adoptSessionId: unnamed.sessionId }),
    })
    if (closed) throw new Error('MCP stdio closed')
    if (scope.sessionId && !scope.threadId && session.sessionId !== scope.sessionId) throw new Error(`Unknown session ${scope.sessionId}`)
    scope.sessionId = session.sessionId
    if (unnamed?.sessionId === session.sessionId) scopes.delete(keyOf(scope.workspace))
    return session.sessionId
  }

  // Sessions and canvas handles are announced once per connection, so a restarted
  // daemon learns them again before the first call which needs them.
  async function prepare(current, scope, canvasHandle) {
    let opening = current.sessions.get(scope)
    if (!opening) {
      opening = openSession(current, scope)
      current.sessions.set(scope, opening)
      opening.catch(() => current.sessions.delete(scope))
    }
    const id = await opening
    if (canvases.has(canvasHandle) && !current.canvases.has(canvasHandle)) {
      await current.connection.call('canvas.register', { sessionId: id, canvasHandle })
      current.canvases.add(canvasHandle)
    }
    return id
  }

  async function request(method, params, { signal, scope, canvasHandle } = {}) {
    for (let attempt = 0; ; attempt++) {
      signal?.throwIfAborted()
      let current
      let ready = false
      try {
        current = await (link ??= Promise.resolve().then(openLink))
        current.pending++
        const { connection } = current
        const id = scope && await prepare(current, scope, canvasHandle)
        ready = true
        signal?.throwIfAborted()
        // A replacement daemon can already own the same socket path. Check
        // the instance before sending a tool call with the old credentials.
        if (connection.isCurrent?.() === false) {
          throw Object.assign(Error('Daemon instance changed'), { ipcTransport: true, code: 'ECONNRESET', sent: false })
        }
        return await (method === 'tool.call'
          ? connection.call(method, { sessionId: id, ...params, owner: 'mcp', ...(ui && { ui }) }, { signal })
          : connection.call(method, params))
      } catch (error) {
        if (error == null) throw error
        const transport = error.ipcTransport === true
        const bound = current && client === current.connection
        if (bound && transport) {
          closeClient()
          link = undefined
        }
        // A socket failure rejects every pending RPC. A failed write is
        // attributable to this call only if it was the sole request. Never
        // replay a mutation after a read failure or an ambiguous close.
        const write = error.syscall === 'write' || (!error.syscall && error.code === 'EPIPE')
        const unsent = error.sent === false || error.syscall === 'connect' ||
          (!error.syscall && ['ENOENT', 'ECONNREFUSED'].includes(error.code)) ||
          (write && (!ready || (bound && current.pending === 1)))
        if (!attempt && !closed && !signal?.aborted && transport && disconnects.has(error.code) &&
            ((ready && method !== 'tool.call') || (error.sent !== true && unsent))) continue
        if (error.code === -32601) {
          throw new Error('The running Design Studio daemon is older than this version. Run design-studio stop, then try again.', { cause: error })
        }
        if (!ready) {
          throw new Error(`Design Studio daemon unavailable${scope ? ' for ' + scope.workspace : ''}: ${error.message}. Run design-studio doctor.`, { cause: error })
        }
        if (method === 'tool.list') {
          throw new Error(`Could not list Design Studio tools: ${error.message}. Run design-studio doctor.`, { cause: error })
        }
        throw error
      } finally {
        if (current) current.pending--
      }
    }
  }

  function callCanvas(name, args, { signal, meta }) {
    const canvasHandle = args.canvasHandle ?? meta?.canvasHandle ?? meta?.['design-studio/canvasHandle']
    const canvas = canvases.get(canvasHandle)
    const reject = (status, error, message) => ({
      text: `${name} ${error}${message ? '. ' + message : ''}`, isError: true,
      structuredContent: { ok: false, status, contentType: 'application/json', data: { error, ...(message && { message }) }, base64: false },
    })
    // Only a canvas read on this connection has a handle. The model never gets one.
    if (!canvas) return reject(401, canvasHandle === undefined ? 'canvas-handle-required' : 'canvas-expired')
    const threadId = threadIdOf(meta)
    if (canvas.scope?.threadId && threadId && canvas.scope.threadId !== threadId) return reject(403, 'canvas-session-mismatch')
    // The host reads the resource without saying for which conversation. The first
    // call from the canvas does, and binds the handle for good.
    canvas.scope ??= scopeForCanvas(meta)
    if (!canvas.scope) {
      return reject(409, 'canvas-workspace-ambiguous', 'The host did not say which project and conversation this canvas belongs to, and there is not exactly one it could be. Open the canvas again from its conversation.')
    }
    canvases.delete(canvasHandle)
    canvases.set(canvasHandle, canvas)
    return request('tool.call', { name, args: { ...args, canvasHandle } }, { signal, scope: canvas.scope, canvasHandle })
  }

  return createMcpServer({
    version: VERSION, stdin, stdout, stderr,
    onInitialize(clientParams) { ui = supportsMcpApps(clientParams) },
    instructions: () => ui ? uiInstructions : textInstructions,
    extraCapabilities: () => ({
      ...(!ui && { resources: undefined }),
      experimental: { [SANDBOX_STATE]: {} },
      extensions: { [SANDBOX_STATE]: {} },
    }),
    async listTools() {
      let scope
      // Text hosts name no conversation. Opening their session now lets
      // design-studio ui attach to it before the first tool call.
      if (!ui) {
        try { scope = scopeFor() } catch { /* The tools can be listed without a project. */ }
      }
      const { tools } = await request('tool.list', ui ? { ui } : {}, { scope })
      const askWorkspace = ui || !scope
      return tools.filter(tool => isAllowedTool(tool.name) || (ui && isUiTool(tool.name))).map(tool => {
        if (!askWorkspace || !ENTRY_TOOLS.has(tool.name)) return tool
        const { inputSchema } = tool
        return { ...tool, inputSchema: { ...inputSchema, properties: { ...inputSchema?.properties, workspace: {
          type: 'string', description: '项目目录的绝对路径。默认用当前对话的工作区，只在提示找不到项目时填写。',
        } } } }
      })
    },
    async callTool(name, args, context) {
      if (!isAllowedTool(name) && !(ui && isUiTool(name))) throw new Error(`Tool is unavailable in standalone mode: ${name}`)
      if (name === 'studio_read' || name === 'studio_write') return callCanvas(name, args, context)
      const { workspace: explicit, ...rest } = args
      return request('tool.call', { name, args: rest }, { signal: context.signal, scope: scopeFor(explicit || undefined, context.meta) })
    },
    listResources: () => ui ? [canvasResource()] : [],
    async readResource(uri) {
      if (!ui || !isCanvasUri(uri)) throw Object.assign(new Error('Resource not found'), { jsonRpcCode: RESOURCE_NOT_FOUND, data: { uri } })
      const { assetOrigin } = await request('canvas.info', {})
      const canvasHandle = randomBytes(32).toString('base64url')
      canvases.set(canvasHandle, { scope: undefined })
      if (canvases.size > MAX_CANVASES) canvases.delete(canvases.keys().next().value)
      return readCanvasResource({ uri, canvasHandle, assetOrigin })
    },
    onClose() {
      closed = true
      closeClient()
    },
  }).start()
}
