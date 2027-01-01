import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { resolveStudioPaths } from '../paths.js'
import { installedRoot } from './installed.js'
import { APP_MIME, STABLE_CANVAS_URI, canvasResource, isCanvasUri, readCanvasResource } from './mcp-app-resource.js'
import { createMcpServer } from './mcp-transport.js'
import { createCanvasRecords } from './canvas-records.js'
import { FEEDBACK_SIGNAL } from './feedback-watch.js'
import { DAEMON_RESTARTING } from './ipc.js'
import { dataFileOf, listRecords } from './native-notes.js'
import { assertWithinWorkspace, isAllowedTool, isUiTool } from './policy.js'

const packageRoot = fileURLToPath(new URL('../../', import.meta.url))
export const VERSION = JSON.parse(fs.readFileSync(path.join(packageRoot, 'package.json'), 'utf8')).version
// Answering these twice changes nothing.
const REPEATABLE_TOOLS = new Set(['open_studio', 'studio_read', 'studio_context'])
const disconnects = new Set(['EPIPE', 'ECONNRESET', 'ENOENT', 'ECONNREFUSED'])

const UI_EXTENSION = 'io.modelcontextprotocol/ui'
const SANDBOX_STATE = 'codex/sandbox-state'
const TURN = 'x-codex-turn-metadata'
const RESOURCE_NOT_FOUND = -32002
const MAX_CANVASES = 64
// The Agents Window of Grok Build runs one server for all its conversations and never says which one calls.
// They share one session for each project, which also survives a restart of this process.
const PANE_THREAD = 'grok-build-agents'
// The canvas of somebody who opened it from the menu of the host, where there is no conversation.
const LAUNCH_THREAD = 'design-studio-launcher'
const LAUNCH_READS = new Set(['launch.list', 'launch.thumb', 'launch.picked'])
const LAUNCH_WRITES = new Set(['launch.pick', 'launch.open', 'launch.home'])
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
const paneInstructions = [
  'For a new design or a real project, start with begin_design_task.',
  'Pass workspace, the absolute path of the project of this conversation, in every call.',
  'To show the canvas, call open_studio once in each conversation and carry out the steps it returns: the canvas opens in the panel next to this conversation, and a background command wakes you when the user sends something from it. Afterwards preview_page opens or switches designs, and the open canvas refreshes by itself.',
  'Never paste localhost links into the conversation. Only pass the canvas link to the tool which opens it. Design Studio writes the canvas file itself, so never edit it.',
  ...review,
  `When the background command prints ${FEEDBACK_SIGNAL}, call wait_for_feedback, handle the items and confirm them with ack_feedback. Leave the command running. It is not finished and needs no status checks.`,
].join(' ')
const textInstructions = [
  'For a new design or a real project, start with begin_design_task and open the page with preview_page.',
  'Never paste localhost links into the conversation. To see the canvas, the user runs design-studio ui, which opens a standalone app window.',
  ...review,
  'In continuous design mode, receive selections, brush marks and notes with wait_for_feedback, and confirm them with ack_feedback.',
].join(' ')

/** A double-quoted word for the shell of the host. PowerShell also ends a string at a typographic quote. */
export const quote = (value, platform = process.platform) => platform === 'win32'
  ? `"${String(value).replace(/["\u201c\u201d\u201e$`]/g, '`$&')}"` : `"${String(value).replace(/["$`\\]/g, '\\$&')}"`

/** The command which wakes the conversation, for the shell tool of the host. */
function watchCommand(sessionId, workspace, env = process.env) {
  const words = [process.execPath, path.join(installedRoot(), 'bin', 'design-studio.js'), 'feedback', '--watch', '--session', sessionId, '--workspace', workspace]
  const command = words.map(word => /^[\w-]+$/.test(word) ? word : quote(word)).join(' ')
  const home = env.DESIGN_STUDIO_HOME && quote(path.resolve(env.DESIGN_STUDIO_HOME))
  if (process.platform === 'win32') return `${home ? `$env:DESIGN_STUDIO_HOME=${home}; ` : ''}& ${command}`
  return `${home ? `DESIGN_STUDIO_HOME=${home} ` : ''}${command}`
}

/**
 * What is left for the model to do: only it can open a panel and use the shell of the host.
 * Every conversation shares this process and none of them is named. A canvas or a watcher may belong to
 * another one, so both steps are always listed and only the model knows whether it did them already.
 * A second watcher does no harm: the latest speaks and the others stay silent.
 */
function paneSteps(result) {
  if (result.isError || !result.structuredContent) return result
  const { canvasFile, canvasUrl, listening, alreadyOpen, ...data } = result.structuredContent
  const { workspaceRoot, sessionId } = data
  const terminal = `请用户在终端运行 design-studio ui --workspace ${quote(workspaceRoot)} --session ${sessionId}`
  // The panel draws a canvas file without an address bar. When that file cannot be written,
  // the page itself opens in the browser panel.
  const show = canvasFile ? [
    `1. 用 cursor-app-control 的 open_resource 打开画布，uri 填 ${pathToFileURL(canvasFile).href} 。它会直接在右侧亮出来，之后设计一改就自己刷新。文件由设计台自己写，不要读也不要改。`,
    `没有这个工具时，在回复里放上这个链接请用户点开：[Design Studio](${canvasFile})`,
  ] : [
    `1. 用浏览器工具 browser_tabs 打开画布，action 填 new，position 填 active（用户要看画布，要直接亮出来），url 填 ${canvasUrl} 。链接只能用一次，5 分钟内有效，不要写进回复。`,
    // The browser tool can be turned off in the settings. What is left opens pages in the background only,
    // and the button the conversation then shows starts annotating, which swallows every click on the canvas.
    `没有 browser_tabs 时，改用 cursor-app-control 的 open_resource，uri 填同一个链接。它只在后台打开，所以要告诉用户两件事：点右侧顶上的「${path.basename(workspaceRoot)} | Design Studio」标签就能看到画布，不要点「打开浏览器」按钮，那会进入批注模式。在 Grok Build 的「设置 → 智能体」里打开「浏览器」后，画布以后会自动亮出来。`,
    `两个工具都没有时，${terminal}`,
  ]
  const text = [
    '画布准备好了，还要做 2 步。' + (alreadyOpen || listening
      ? '只有你自己在这个对话里做过的那一步才能跳过。别的对话开的画布在这里看不到，别的对话的监听也叫不醒这个对话，不用去查终端记录。' : ''),
    ...show,
    `2. 用终端工具在后台运行下面的命令，block_until_ms 填 0，notify_on_output 的 pattern 填 ^${FEEDBACK_SIGNAL}，reason 填 canvas feedback。它会一直运行，用户在画布上发消息时叫醒你，不用查看它的进度。\n${watchCommand(sessionId, workspaceRoot)}`,
    result.text,
  ].join('\n')
  return { ...result, text, structuredContent: data }
}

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
  // Antigravity names the conversation of a subagent and the one it works for. The canvas belongs to the latter.
  const id = [meta?.threadId, meta?.thread_id, turnOf(meta).thread_id,
    meta?.['antigravity.google/root_conversation_id'], meta?.['antigravity.google/conversation_id']].find(value => typeof value === 'string' && value.trim())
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

// Codex says / for a canvas opened from its menu. That is no project, it means there is none.
const isRoot = dir => real(dir) === path.parse(real(dir)).root

const fromMenu = meta => !!sandboxOf(meta) && isRoot(sandboxOf(meta))

/** The projects the host names for this conversation. The sandbox is the one it works in. Without it there may be several, in no order that means anything. */
function metaWorkspaces(meta) {
  const names = dir => dir && isDirectory(dir) && !isRoot(dir)
  const sandbox = sandboxOf(meta)
  if (names(sandbox)) return [sandbox]
  const { workspaces } = turnOf(meta)
  const dirs = (Array.isArray(workspaces) ? workspaces : Object.keys(workspaces ?? {})).map(localPath).filter(names)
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
  // Where this process happens to run says nothing once the host has said that there is no project.
  if (!(sandbox && isRoot(sandbox)) && isProjectDirectory(cwd, home)) return cwd
  throw new Error('Design Studio cannot tell which project this conversation works on. Call the tool again with workspace set to the absolute path of the project directory, or open the project folder in the host first.')
}

/**
 * @param workspaceGiven Whether the user asked for `workspace`, also when it is the cwd.
 * @param host Name of the program which started this process (`mcp --host codex`), from the plugin
 *   manifests. Only the canvas address of Antigravity depends on it. What a host can do comes from its
 *   initialize params.
 */
export function runMcpStdio({
  workspace, workspaceGiven = false, sessionId = '', label = '', host = '',
  paths = resolveStudioPaths({ mode: 'standalone' }),
  connect = async options => (await import('./daemon.js')).connectDaemon(options),
  stdin = process.stdin, stdout = process.stdout, stderr = process.stderr, env = process.env, canvasPollMs = 1000,
} = {}) {
  // The CLI always passes a directory. Only one which differs from the cwd was asked for.
  const launchWorkspace = workspace !== undefined && path.resolve(workspace) !== process.cwd() ? path.resolve(workspace) : undefined
  // What the user said at launch, to tell whether it changed since a choice or a canvas was recorded.
  const givenWorkspace = workspaceGiven && workspace !== undefined ? path.resolve(workspace) : launchWorkspace
  let link
  let client
  let closed = false
  let ui = false
  // Codex lists the entries of its menu over a connection which does not say that it draws canvases. Terminals
  // say the same, so there the entry is for the menu only and hidden from the model.
  const menuOnly = () => host === 'codex' && !ui
  const embeds = () => ui || menuOnly()
  let pane = false // shows the canvas in a panel of its own instead of an embedded one
  let canvasTimer
  let canvasUri // undefined: the address of this version
  const scopes = new Map() // workspace and thread → { workspace, threadId, sessionId }
  const chosen = new Map() // thread → directory the model named, for its later calls
  const canvases = new Map() // canvas handle → { scope }, least recently used first
  let recordStore
  const records = () => recordStore ??= createCanvasRecords(paths.runtimeDir)
  // Only a named conversation can prove later that a canvas is its own.
  const remember = (canvasHandle, scope) => { if (scope.threadId) records().save(canvasHandle, scope, canvases.get(canvasHandle)) }
  // --session already says where every call goes, so nothing about directories is kept for it.
  const keepsChoice = threadId => !!threadId && !sessionId
  /**
   * The directory the model named for this conversation, here or in another process, before or after a
   * restart. One from elsewhere may be out of date: it counts only inside a project the host names now,
   * and not once the user starts the server with another --workspace.
   */
  function choiceOf(threadId, meta) {
    const own = chosen.get(threadId)
    const saved = keepsChoice(threadId) ? records().choiceOf(threadId) : undefined
    if (!saved || saved.workspace === own) return own
    const dir = saved.workspace, dirs = metaWorkspaces(meta)
    const within = root => assertWithinWorkspace(dir, root).ok
    if (isDirectory(dir) && (!dirs.length || dirs.some(within)) &&
      (givenWorkspace === undefined || saved.launch === givenWorkspace || within(givenWorkspace))) return dir
    records().forgetChoice(threadId)
    return own
  }

  // Hosts spell the same directory differently (/var and /private/var on macOS).
  const keyOf = (dir, threadId) => JSON.stringify([real(dir), threadId ?? null])
  const scopesIn = dir => [...scopes.values()].filter(scope => real(scope.workspace) === real(dir))

  function scopeFor(explicit, meta) {
    const threadId = threadIdOf(meta)
    let dir
    const choice = explicit === undefined ? choiceOf(threadId, meta) : undefined
    if (choice !== undefined) {
      try { dir = resolveWorkspace({ explicit: choice, meta }) }
      catch { // The conversation moved to another directory.
        chosen.delete(threadId)
        if (keepsChoice(threadId)) records().forgetChoice(threadId)
      }
    }
    dir ??= resolveWorkspace({ explicit: explicit ?? launchWorkspace, meta })
    if (explicit !== undefined) {
      // Never remember a mistyped path: every later call would fail on it.
      if (!isDirectory(dir)) throw new Error(`workspace ${dir} is not a directory`)
      chosen.set(threadId, dir)
      if (keepsChoice(threadId)) records().choose(threadId, dir, givenWorkspace)
    }
    const scope = scopeAt(dir, threadId)
    const projects = metaWorkspaces(meta)
    if (projects.length) scope.projects = projects.map(real)
    return scope
  }

  function scopeAt(dir, threadId) {
    // --session pins one session for every conversation on this connection.
    const thread = sessionId ? undefined : threadId ?? (pane ? PANE_THREAD : undefined)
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
    if (threadId && (certain || (choiceOf(threadId, meta) !== undefined && forThread.length <= 1))) return scopeFor(undefined, meta)
    if (certain) {
      const dir = resolveWorkspace({ explicit: launchWorkspace, meta })
      // Without a thread the project decides. One conversation in it is certain. Two are not, even when
      // the host never named one of them.
      const here = scopesIn(dir)
      if (here.length) return here.length === 1 ? here[0] : undefined
      // The model may have named a directory inside the project.
      const named = localPath(chosen.get(undefined))
      if (!named) {
        // Or a conversation of this very project, which this canvas does not name, works in one. A project
        // of its own which merely lies inside does not count.
        const inside = [...scopes.values()].filter(scope => scope.projects?.includes(real(dir)) && assertWithinWorkspace(scope.workspace, dir).ok)
        if (inside.length) return inside.length === 1 ? inside[0] : undefined
      }
      const at = named && assertWithinWorkspace(named, dir).ok ? named : dir
      return scopesIn(at).length > 1 ? undefined : scopeAt(at)
    }
    const candidates = [...scopes.values()].filter(scope => (!threadId || scope.threadId === threadId) &&
      (!dirs.length || dirs.some(dir => assertWithinWorkspace(scope.workspace, dir).ok)))
    if (candidates.length) return candidates.length === 1 ? candidates[0] : undefined
    // Nothing to go by, unless the user pinned a directory or a session for the whole connection.
    return !dirs.length && (launchWorkspace !== undefined || sessionId) ? scopeFor(undefined, meta) : undefined
  }

  /**
   * Grok Build lists the canvases of a project in a menu. Ours is there as soon as the project is open, so
   * nobody has to ask the model for it. A canvas can only write a file, and the daemon leaves when it has
   * nothing to do: this process stays as long as the project is open and wakes it when that file changes.
   */
  async function offerCanvas(folder) {
    const session = await request('session.open', { workspace: folder, threadId: PANE_THREAD, ...(label && { label }) })
    const { canvasFile } = await offer(session.sessionId)
    if (canvasFile && !closed) watchCanvases(() => [{ file: canvasFile }])
  }

  /** An earlier daemon which is at work does not know this. It is replaced as soon as it is done, so wait for that. */
  async function offer(id) {
    for (;;) {
      try { return await request('canvas.offer', { sessionId: id }) } catch (error) {
        if (!error.outdated || closed) throw error
        await new Promise(resolve => { setTimeout(resolve, canvasPollMs * 5).unref() })
        if (closed) throw error
      }
    }
  }

  /** Wakes the daemon when a canvas writes something. The canvas itself cannot. */
  function watchCanvases(list) {
    const written = file => { try { return fs.statSync(dataFileOf(file)).mtimeMs } catch { return 0 } }
    const seen = new Map(), offered = new Set()
    let canvases = [], asking = false, turn = 0
    const look = () => {
      if (asking) return
      if (turn++ % 10 === 0) canvases = list()
      for (const { file, sessionId } of canvases) {
        const at = written(file)
        if (!seen.has(file)) seen.set(file, at)
        if (at === seen.get(file)) continue
        asking = true
        request('ping').then(async () => {
          // It may come from an earlier version, which nobody has replaced so far.
          if (sessionId && !offered.has(sessionId)) await offer(sessionId)
          offered.add(sessionId)
          seen.set(file, at)
        }).catch(() => {}).finally(() => { asking = false })
        return
      }
    }
    look()
    canvasTimer = setInterval(look, canvasPollMs)
    canvasTimer.unref()
  }

  function closeClient() {
    const current = client
    client = undefined
    if (!current) return
    Promise.resolve().then(() => current.close()).catch(error => {
      stderr.write(`[design-studio] Could not close daemon connection: ${error.message}\n`)
    })
  }

  /**
   * An earlier daemon which was at work stays until it is done. Connecting once more replaces it if it is idle
   * by now. The connection in use stays as it is: what it has begun would be cancelled if it were closed.
   */
  async function replaceDaemon(current) {
    const probe = await connect({ paths, autoStart: true }).catch(() => undefined)
    try { await probe?.close() } catch { /* It was only there to ask. */ }
    if (current.connection.isCurrent?.() !== false) return false
    if (client === current.connection) {
      closeClient()
      link = undefined
    }
    return true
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
    if (unnamed?.sessionId === session.sessionId) {
      scopes.delete(keyOf(scope.workspace))
      // The canvases of that session belong to this conversation from here on, after a restart as well.
      for (const [handle, canvas] of canvases) {
        if (canvas.scope !== unnamed) continue
        canvas.scope = scope
        canvas.free = false
        remember(handle, scope)
      }
    }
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
      // The conversation may have been named while the daemon answered.
      const owner = canvases.get(canvasHandle)?.scope
      if (owner?.sessionId === id) remember(canvasHandle, owner)
    }
    return id
  }

  async function request(method, params, { signal, scope, canvasHandle, threadId } = {}) {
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
          ? connection.call(method, { sessionId: id, ...params, owner: 'mcp', ...((ui || isUiTool(params.name)) && !pane && { ui: true }), ...(pane && { pane }), ...(canvasHandle && threadId && { threadId }) }, { signal })
          : connection.call(method, params))
      } catch (error) {
        if (error == null) throw error
        const transport = error.ipcTransport === true
        // Daemons up to 3.2.0 give no code for it.
        const restarting = !transport && (error.code === DAEMON_RESTARTING || /daemon is restarting$/.test(error.message))
        const bound = current && client === current.connection
        if (bound && (transport || restarting)) {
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
        const repeatable = method !== 'tool.call' || REPEATABLE_TOOLS.has(params.name)
        const outdated = !transport && error.code === -32601
        if (!attempt && !closed && !signal?.aborted && outdated && (!bound || await replaceDaemon(current))) continue
        if (!attempt && !closed && !signal?.aborted && (restarting || (transport && disconnects.has(error.code) &&
            ((ready && repeatable) || (error.sent !== true && unsent))))) continue
        if (error.code === -32601) {
          throw Object.assign(new Error('The running Design Studio daemon is older than this version. Run design-studio stop, then try again.', { cause: error }), { outdated: true })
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

  /**
   * A host restarts this process when the plugin is updated or it wakes up, and may keep the canvas on screen
   * (Antigravity reuses the tab and never reads the resource again). The canvas still has its handle, so it
   * goes back to the very session it was bound to, or stays expired. It never moves to another one.
   * Without the name of the conversation nobody can tell whose canvas it is, so it has to be opened again.
   */
  async function recall(canvasHandle, meta) {
    const saved = records().find(canvasHandle)
    // Read by a process which is gone, and never used: it starts here as if this one had read it.
    if (!saved && records().isIssued(canvasHandle)) {
      const canvas = canvases.get(canvasHandle) ?? { scope: undefined, issued: true }
      canvases.set(canvasHandle, canvas)
      return canvas
    }
    if (saved?.home && !sessionId && launchWorkspace === undefined) {
      const canvas = canvases.get(canvasHandle) ?? { scope: undefined, free: true, home: true, project: saved.project }
      canvases.set(canvasHandle, canvas)
      return canvas
    }
    const named = threadIdOf(meta)
    if (!saved || saved.home || sessionId || !(named ? named === saved.threadId : saved.threadId.startsWith(LAUNCH_THREAD)) || !isDirectory(saved.workspace)) return undefined
    const dirs = metaWorkspaces(meta)
    if (givenWorkspace !== undefined && !assertWithinWorkspace(saved.workspace, givenWorkspace).ok) return undefined
    // Not one which the user opened themselves: the folder may be anywhere.
    if (!saved.free && dirs.length && !dirs.some(dir => assertWithinWorkspace(saved.workspace, dir).ok)) return undefined
    const key = keyOf(saved.workspace, saved.threadId)
    const busy = scopes.get(key)
    await (await link)?.sessions.get(busy)?.catch(() => {})
    if (scopes.get(key)?.sessionId && scopes.get(key).sessionId !== saved.sessionId) return undefined
    // Never creates one: the session may have been deleted, or claimed by a conversation since.
    const { free = false, project, ...known } = saved
    const { session } = await request('session.resume', known)
    if (!session) {
      records().forget(canvasHandle)
      return undefined
    }
    const scope = scopes.get(key) ?? { ...known }
    scope.sessionId ||= saved.sessionId
    if (scope.sessionId !== saved.sessionId) return undefined
    scopes.set(key, scope)
    // It is open already. Opening it again by id could create another one if it is deleted right now.
    const { sessions } = await link
    if (!sessions.has(scope)) sessions.set(scope, Promise.resolve(saved.sessionId))
    // Two calls of one canvas may arrive together.
    const canvas = canvases.get(canvasHandle) ?? { scope, free, project }
    if (!canvas.scope) Object.assign(canvas, { scope, free, project, home: false })
    canvases.set(canvasHandle, canvas)
    if (canvases.size > MAX_CANVASES) canvases.delete(canvases.keys().next().value)
    return canvas
  }

  async function callCanvas(name, args, { signal, meta }) {
    const canvasHandle = args.canvasHandle ?? meta?.canvasHandle ?? meta?.['design-studio/canvasHandle']
    // One which belongs to nothing here may have been used over another connection meanwhile.
    const known = canvases.get(canvasHandle)
    const taken = !known?.scope && !!records().find(canvasHandle)
    const canvas = known?.scope ? known : await recall(canvasHandle, meta).catch(() => undefined) ?? (taken ? undefined : known)
    const reject = (status, error, message, more) => ({
      text: `${name} ${error}${message ? '. ' + message : ''}`, isError: true,
      structuredContent: { ok: false, status, contentType: 'application/json', data: { error, ...(message && { message }), ...more }, base64: false },
    })
    // Only a canvas read on this connection has a handle. The model never gets one.
    if (!canvas) return reject(401, canvasHandle === undefined ? 'canvas-handle-required' : 'canvas-expired')
    const threadId = threadIdOf(meta)
    if (canvas.scope?.threadId && !canvas.free && threadId && canvas.scope.threadId !== threadId) return reject(403, 'canvas-session-mismatch')
    // The host reads the resource without saying for which conversation. The first
    // call from the canvas does, and binds the handle for good. Only one the user opened
    // from the menu, where nothing says what it belongs to, may move on to another design.
    const unused = !canvas.scope && !canvas.home
    if (unused) {
      const scope = scopeForCanvas(meta), dirs = metaWorkspaces(meta)
      const free = !sessionId && launchWorkspace === undefined && (!scope || (!dirs.length && (!threadId || fromMenu(meta))))
      // Another process may have been first. Then it is bound there, and this one must not bind it again later.
      if ((scope || free) && canvas.issued) {
        if (!records().use(canvasHandle)) {
          canvases.delete(canvasHandle)
          return reject(401, 'canvas-expired')
        }
        canvas.issued = false
      }
      Object.assign(canvas, { scope, free })
      if (free && !scope) {
        // The host named the project, or several, and only the conversation is open. The list keeps to those.
        if (dirs.length) canvas.project = dirs
        records().saveHome(canvasHandle, canvas.project)
      }
    }
    const { route } = args
    if (LAUNCH_READS.has(route) || LAUNCH_WRITES.has(route)) {
      if (LAUNCH_READS.has(route) !== (name === 'studio_read')) return reject(405, 'method-disabled')
      return callLauncher(route, (name === 'studio_read' ? args.query : args.body) ?? {}, { canvas, canvasHandle, threadId, reject, signal })
    }
    if (!canvas.scope) {
      return reject(409, 'canvas-workspace-ambiguous', 'The host did not say which project and conversation this canvas belongs to, and there is not exactly one it could be. Open the canvas again from its conversation.', { launcher: !!canvas.free })
    }
    canvases.delete(canvasHandle)
    canvases.set(canvasHandle, canvas)
    const result = await request('tool.call', { name, args: { ...args, canvasHandle } }, {
      signal, scope: canvas.scope, canvasHandle, ...(!sessionId && !canvas.free && { threadId }), // A pinned session may be another conversation's.
    })
    if (route === 'capabilities' && canvas.free && result.structuredContent?.data?.ok) result.structuredContent.data.launcher = true
    return result
  }

  /** The start page of a canvas opened from the menu of the host: the user says there what it belongs to. */
  async function callLauncher(route, params, { canvas, canvasHandle, threadId, reject, signal }) {
    const answer = (data, status = 200) => ({ text: `${route} ${status}`, isError: false,
      structuredContent: { ok: status < 400, status, contentType: 'application/json', data, base64: false } })
    // A canvas which knows its conversation stays there.
    if (!canvas.free) return reject(403, 'launcher-disabled')
    const release = async () => {
      if (!canvas.scope) return
      records().forget(canvasHandle)
      canvas.scope = undefined
      const current = await link
      if (current?.canvases.delete(canvasHandle)) await request('canvas.release', { canvasHandle })
    }
    const goHome = async () => {
      canvas.home = true
      await release()
      records().saveHome(canvasHandle, canvas.project)
    }
    try {
      if (route === 'launch.home') {
        await goHome()
        return answer({ ok: true })
      }
      const data = await request(route, { ...params, within: canvas.project, canvas: canvasHandle }, { signal })
      if (route !== 'launch.open') return answer(data)
      await release()
      // Without a conversation each design has a session of its own: two windows may show two of one project.
      const scope = scopeAt(data.workspace, threadId ?? [LAUNCH_THREAD, data.workId].filter(Boolean).join(':'))
      canvas.scope = scope
      canvas.home = false
      // A message from the canvas goes to that conversation. Its model works on the design the user chose.
      if (threadId) {
        chosen.set(threadId, data.workspace)
        records().choose(threadId, data.workspace, givenWorkspace)
      }
      if (data.target) {
        const opened = await request('tool.call', { name: 'studio_write', args: { canvasHandle, route: 'open', body: data.workId ? { workId: data.workId } : { target: data.target } } }, { signal, scope, canvasHandle })
        if (!opened.structuredContent?.ok) {
          await goHome()
          return opened
        }
      }
      return answer({ ok: true })
    } catch (error) {
      if (route === 'launch.open') await goHome().catch(() => {})
      return reject(Number.isInteger(error.status) ? error.status : 409, error.outdated ? 'daemon-outdated' : error.message)
    }
  }

  const offers = name => isAllowedTool(name) || (embeds() && isUiTool(name)) || (pane && name === 'open_studio')
  // The editor window starts the server in the project, and the user may name one.

  return createMcpServer({
    version: VERSION, stdin, stdout, stderr,
    onInitialize(clientParams) {
      // Grok Build desktop declares MCP Apps, but only its editor window draws them. The Agents Window
      // drops the canvas without a word. Its browser panel works, so the canvas goes there.
      pane = host === 'cursor' || /^cursor\b/i.test(clientParams?.clientInfo?.name ?? '')
      ui = !pane && supportsMcpApps(clientParams)
      const folder = localPath(env.WORKSPACE_FOLDER_PATHS)
      if (pane && !sessionId && folder && isProjectDirectory(folder, paths.home)) {
        offerCanvas(folder).catch(error => stderr.write(`[design-studio] Could not offer a canvas: ${error.message}\n`))
      } else if (pane && !sessionId) {
        // The Agents Window does not say which project is open. The ones with a canvas are known.
        watchCanvases(() => listRecords(paths))
      }
      if (host === 'antigravity' || /antigravity/i.test(clientParams?.clientInfo?.name ?? '')) canvasUri = STABLE_CANVAS_URI
    },
    instructions: () => ui ? uiInstructions : pane ? paneInstructions : textInstructions,
    extraCapabilities: () => ({
      ...(!embeds() && { resources: undefined }),
      experimental: { [SANDBOX_STATE]: {} },
      extensions: { [SANDBOX_STATE]: {} },
    }),
    async listTools() {
      let scope
      // Text hosts name no conversation. Opening their session now lets
      // design-studio ui attach to it before the first tool call.
      if (!ui && !pane) {
        try { scope = scopeFor() } catch { /* The tools can be listed without a project. */ }
      }
      const { tools } = await request('tool.list', ui ? { ui } : pane ? { pane } : {}, { scope })
      if (menuOnly()) {
        const all = await request('tool.list', { ui: true })
        tools.push(...all.tools.filter(tool => isUiTool(tool.name)).map(tool => ({ ...tool, _meta: { ...tool._meta, ui: { ...tool._meta?.ui, visibility: ['app'] } } })))
      }
      const askWorkspace = ui || !scope
      const everywhere = pane && !sessionId
      return tools.filter(tool => offers(tool.name)).map(tool => {
        if (canvasUri && tool._meta?.ui?.resourceUri) tool = { ...tool, _meta: { ...tool._meta, ui: { ...tool._meta.ui, resourceUri: canvasUri } } }
        const { inputSchema } = tool
        if (everywhere) {
          return { ...tool, inputSchema: { ...inputSchema, required: [...inputSchema?.required ?? [], 'workspace'], properties: { ...inputSchema?.properties, workspace: {
            type: 'string', description: '当前对话的项目目录的绝对路径。每次都要填，否则分不清是哪个项目。',
          } } } }
        }
        if (!askWorkspace || !ENTRY_TOOLS.has(tool.name)) return tool
        return { ...tool, inputSchema: { ...inputSchema, properties: { ...inputSchema?.properties, workspace: {
          type: 'string', description: '项目目录的绝对路径。默认用当前对话的工作区，只在提示找不到项目时填写。',
        } } } }
      })
    },
    async callTool(name, args, context) {
      if (!offers(name)) throw new Error(`Tool is unavailable in standalone mode: ${name}`)
      if (name === 'studio_read' || name === 'studio_write') return callCanvas(name, args, context)
      const { workspace: explicit, ...rest } = args
      // Another conversation may have named its project last. Never guess that this one means the same,
      // not even when the process was started inside a project.
      if (pane && !explicit && !sessionId && !threadIdOf(context.meta)) {
        throw new Error('Call the tool again with workspace set to the absolute path of the project this conversation works on.')
      }
      let scope
      try { scope = scopeFor(explicit || undefined, context.meta) } catch (error) {
        // Opened from the menu of the host. The canvas asks the user itself.
        if (name !== 'open_studio' || explicit || !embeds()) throw error
        return { text: '画布已打开，用户会在里面自己选设计。如果是你在对话里打开的，带上 workspace（项目目录的绝对路径）再调一次。', structuredContent: { ok: true, launcher: true } }
      }
      const result = await request('tool.call', { name, args: rest }, { signal: context.signal, scope })
      return pane && name === 'open_studio' ? paneSteps(result) : result
    },
    listResources: () => embeds() ? [canvasResource(canvasUri)] : [],
    async readResource(uri) {
      if (!embeds() || !isCanvasUri(uri)) throw Object.assign(new Error('Resource not found'), { jsonRpcCode: RESOURCE_NOT_FOUND, data: { uri } })
      const { assetOrigin } = await request('canvas.info', {})
      const canvasHandle = randomBytes(32).toString('base64url')
      canvases.set(canvasHandle, { scope: undefined, issued: records().issue(canvasHandle) })
      if (canvases.size > MAX_CANVASES) canvases.delete(canvases.keys().next().value)
      return readCanvasResource({ uri, canvasHandle, assetOrigin })
    },
    onClose() {
      closed = true
      clearInterval(canvasTimer)
      closeClient()
    },
  }).start()
}
