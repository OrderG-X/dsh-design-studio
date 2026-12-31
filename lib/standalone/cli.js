import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { resolveStudioPaths } from '../paths.js'
import { localCanvasUrl, openAppWindow } from './app-window.js'
import { watchFeedback } from './feedback-watch.js'
import { installTarget, runDoctor, uninstallTarget } from './install.js'
import { runMcpStdio, VERSION } from './mcp.js'
import { isAllowedTool, STANDALONE_TOOLS } from './policy.js'

const FEEDBACK_TIMEOUT = 30_000
const exec = promisify(execFile)
const globalOptions = { workspace: 'value', session: 'value', json: 'flag', 'no-open': 'flag', help: 'flag', version: 'flag' }
const commandOptions = {
  ui: { browser: 'flag', url: 'flag' }, open: { browser: 'flag', url: 'flag' }, check: { screens: 'list', dark: 'flag', sizes: 'list' },
  look: { screens: 'list', full: 'flag', dark: 'flag', 'output-dir': 'value' },
  context: {}, changes: { from: 'value', limit: 'value', 'target-key': 'value' },
  feedback: { wait: 'flag', watch: 'flag', timeout: 'value', limit: 'value' },
  ack: { lease: 'value', receipt: 'value', pending: 'flag' },
  begin: { label: 'value' }, finish: { task: 'value', status: 'value' },
  call: {}, sessions: {}, mcp: { host: 'value' }, stop: {}, doctor: {},
  'feedback-reminder': { 'design-studio-managed-feedback': 'value' },
  install: { 'dry-run': 'flag', scope: 'value', 'with-hook': 'flag' },
  uninstall: { 'dry-run': 'flag', scope: 'value' },
}

const HELP = `Design Studio ${VERSION}
Usage: design-studio [--workspace <dir>] [--session <id>] [--json] [--no-open] <command>

  ui [--browser] [--url]                  Open the session canvas in its own window
  open <target> [--browser] [--url]       Preview a local HTML file, directory or dev server
                                          --browser uses your default browser
                                          --url prints the link and opens nothing, like --no-open
  check [--screens a,b] [--dark] [--sizes 390x844,1280x800]
  look [--screens a,b] [--full] [--dark] [--output-dir <dir>]
  context                                 Show the current design context
  changes [--from <seq>] [--limit <n>] [--target-key <key>]
  feedback [--wait] [--timeout <ms>] [--limit <n>]
  feedback --watch --session <id>         Print a line when new canvas feedback waits. For agents
  ack [<id>...] [--lease <leaseId>] [--receipt <changeReceipt>] [--pending]
  begin [--label <text>]                  Print the taskId for finish
  finish --task <id> [--status done|failed|aborted]
  call <tool> [--json '<object>']           Pass JSON arguments and print a JSON result
  sessions                                List active sessions in this workspace
  mcp [--host <name>]                     Serve MCP over stdio for the named host
  install <claude|codex|grok|cursor|opencode|vscode|windsurf|antigravity|generic> [--dry-run] [--scope user|project] [--with-hook]
  uninstall <claude|codex|grok|cursor|opencode|vscode|windsurf|antigravity> [--dry-run] [--scope user|project]
  doctor                                  Diagnose this installation
  stop                                    Shut down the daemon gracefully
  --help                                  Show this guide
  --version                               Show the standalone version`

function parseArguments(argv) {
  const options = Object.create(null)
  const positionals = []
  const localOptions = []
  let operandsOnly = false
  let command
  let toolJson
  for (let index = 0; index < argv.length; index++) {
    const token = argv[index]
    if (!operandsOnly && token === '--') {
      operandsOnly = true
      continue
    }
    if (operandsOnly || !token.startsWith('--')) {
      if (!command) command = token
      else positionals.push(token)
      continue
    }
    const equals = token.indexOf('=')
    const name = token.slice(2, equals < 0 ? undefined : equals)
    const attached = equals < 0 ? undefined : token.slice(equals + 1)
    if (name === 'json') {
      options.json = true
      if (attached !== undefined || (command === 'call' && positionals.length && argv[index + 1] && !argv[index + 1].startsWith('--'))) {
        if (toolJson !== undefined) throw new Error('Supply tool arguments only once')
        toolJson = attached ?? argv[++index]
      }
      continue
    }
    const global = Object.hasOwn(globalOptions, name)
    const kind = global ? globalOptions[name] : Object.values(commandOptions).find(group => Object.hasOwn(group, name))?.[name]
    if (!kind) throw new Error(`Unknown option --${name}`)
    if (!global) localOptions.push(name)
    if (kind === 'flag') {
      if (attached !== undefined) throw new Error(`--${name} does not take a value`)
      options[name] = true
      continue
    }
    const value = attached ?? argv[++index]
    if (!value || (attached === undefined && value.startsWith('--'))) throw new Error(`--${name} needs a value`)
    if (kind === 'list') {
      const values = value.split(',').map(item => item.trim()).filter(Boolean)
      if (!values.length) throw new Error(`--${name} needs at least one item`)
      options[name] = [...(options[name] ?? []), ...values]
      if (name === 'sizes') {
        while (/^\d+[xX]\d+$/.test(argv[index + 1] ?? '')) options[name].push(argv[++index])
      }
    } else options[name] = value
  }
  if (toolJson !== undefined && command !== 'call') throw new Error('JSON arguments are only supported by call')
  if (command && !Object.hasOwn(commandOptions, command)) throw new Error(`Unknown command: ${command}`)
  for (const name of localOptions) {
    if (!command || !Object.hasOwn(commandOptions[command], name)) throw new Error(`--${name} is not supported by ${command ?? 'the CLI'}`)
  }
  if (!options.help) {
    if (['open', 'call', 'install', 'uninstall'].includes(command) && positionals.length !== 1) {
      throw new Error(`${command} expects exactly one ${command === 'open' ? 'preview target' : 'name'}`)
    }
    if (!['open', 'call', 'install', 'uninstall', 'ack'].includes(command) && positionals.length) {
      throw new Error(`${command} does not take positional arguments`)
    }
  }
  return { command, options, positionals, toolJson }
}

function integer(options, name, min, max = Number.MAX_SAFE_INTEGER) {
  const value = options[name]
  if (value === undefined) return undefined
  const number = Number(value)
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(number) || number < min || number > max) {
    throw new Error(`--${name} must be an integer between ${min} and ${max}`)
  }
  return number
}

function toolRequest(command, options, operands, toolJson) {
  const { screens, dark, sizes, full, label, lease, receipt, pending } = options
  const limit = () => integer(options, 'limit', 1)
  const request = (name, args = {}, ipc) => ({ name, args, ipc })
  switch (command) {
    case 'open': return request('preview_page', { target: operands[0] })
    case 'check': return request('check_design', { screens, sizes, dark })
    case 'look': return request('look_design', { screens, at: full ? 'full' : undefined, dark })
    case 'context': return request('studio_context')
    case 'changes': return request('read_design_changes', { from: integer(options, 'from', 1), limit: limit(), targetKey: options['target-key'] })
    case 'feedback': {
      const timeoutMs = integer(options, 'timeout', 0, 2_147_478_647)
      return request('wait_for_feedback', { immediate: options.wait ? undefined : true, timeoutMs, limit: limit() },
        options.wait ? { timeoutMs: (timeoutMs ?? FEEDBACK_TIMEOUT) + 5_000 } : undefined)
    }
    case 'ack': return request('ack_feedback', { ids: operands.length ? operands : undefined, leaseId: lease, changeReceipt: receipt, allowPending: pending })
    case 'begin': return request('begin_design_task', { label })
    case 'finish': {
      const status = options.status ?? 'done'
      if (!['done', 'failed', 'aborted'].includes(status)) throw new Error('--status must be done, failed or aborted')
      if (!options.task?.trim()) throw new Error('finish requires --task <id> from begin')
      return request('finish_design_task', { taskId: options.task, status })
    }
    case 'call': {
      if (!isAllowedTool(operands[0])) throw new Error(`Tool is unavailable in standalone mode: ${operands[0]}. Available tools: ${[...STANDALONE_TOOLS].join(', ')}`)
      const args = toolJson === undefined ? {} : JSON.parse(toolJson)
      if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Error('Tool arguments must be a JSON object')
      return request(operands[0], args)
    }
    default: return undefined
  }
}

async function openLocalBrowser(value) {
  const url = localCanvasUrl(value)
  if (process.platform === 'win32') {
    if (/["%!\r\n]/.test(url.href)) throw new Error('The canvas URL cannot be safely passed to the Windows launcher')
    await exec('cmd.exe', ['/d', '/v:off', '/s', '/c', `"start "" "${url.href}""`], { windowsVerbatimArguments: true, windowsHide: true })
  } else await exec(process.platform === 'darwin' ? 'open' : 'xdg-open', [url.href])
}

const OPENED = {
  app: 'Canvas opened in its own window.',
  requested: 'Canvas opened in your default browser.',
  'no-chromium': 'Canvas opened in your default browser. Install Chrome, Edge, Chromium or Brave to get a window without an address bar.',
  'handoff-refused': 'Canvas opened in your default browser. The running Design Studio service does not support app windows. Run design-studio stop, then try again.',
  'launch-failed': 'Canvas opened in your default browser because the app window could not start.',
  ssh: 'This is an SSH session, so no window was opened. Forward the port to open this link on your computer:',
  headless: 'No desktop session was found, so no window was opened. Canvas link:',
}

/**
 * The link holds a one-time ticket. Print it only when nothing has used it:
 * the caller asked for it, there is no desktop, or opening it failed.
 */
async function presentCanvas(url, open) {
  if (!open) return { showUrl: true }
  try {
    const opened = await open(url)
    if (!opened) return { showUrl: true }
    const { mode, reason, detail } = opened
    return { mode, showUrl: mode === 'link', notice: [OPENED[mode] ?? OPENED[reason], detail].filter(Boolean).join(' ') }
  } catch (error) {
    return { showUrl: true, notice: `Could not open the canvas: ${error.message}. Canvas link:` }
  }
}

async function browserSetting(file) {
  try { return JSON.parse(await fs.readFile(file, 'utf8')).browserPath ?? '' } catch { return '' }
}

async function saveImages(images, outputDir) {
  if (!images?.length) return []
  const dir = outputDir ?? await fs.mkdtemp(path.join(os.tmpdir(), 'design-studio-look-'))
  if (outputDir) await fs.mkdir(dir, { recursive: true })
  const files = []
  let number = 0
  for (const { data, mimeType } of images) {
    const extension = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'image/avif': 'avif' }[mimeType] ?? 'bin'
    const bytes = Buffer.from(data.replace(/^data:[^,]*;base64,/i, ''), 'base64')
    // Exclusive creation also protects against a second CLI writing here.
    for (;;) {
      const file = path.join(dir, `shot-${++number}.${extension}`)
      try {
        await fs.writeFile(file, bytes, { flag: 'wx', mode: 0o600 })
        files.push({ path: file, mimeType, bytes: bytes.length })
        break
      } catch (error) {
        if (error.code !== 'EEXIST') throw error
      }
    }
  }
  return files
}

const idOf = entry => entry.sessionId ?? entry.id

async function remindFeedback({ connect, paths, workspace, stdout, feedbackStatus }) {
  let client
  try {
    client = await connect({ paths, autoStart: false })
    const { sessions } = await client.call('session.list', { workspace }, { timeoutMs: 800 })
    if (!sessions.length) return
    const counts = await feedbackStatus(paths, sessions.map(idOf))
    if (counts.some(count => count.pending > 0)) {
      stdout.write('Design Studio has unread canvas feedback. Use wait_for_feedback to receive it. Select the matching session if multiple canvases are open.\n')
    }
  } catch {
    // A reminder must never interrupt a prompt if the local daemon is offline.
  } finally {
    try { await client?.close() } catch { /* Best effort in a prompt hook. */ }
  }
}

async function readFeedbackStatus(paths, ids) {
  const { createOutbox } = await import('./outbox.js')
  const outbox = createOutbox({ dir: paths.outboxDir })
  try { return ids.map(id => outbox.status(id)) } finally { outbox.dispose() }
}

export async function runCli(argv, deps = {}) {
  const {
    cwd = process.cwd(), env = process.env, stdout = process.stdout, stderr = process.stderr, stdin = process.stdin,
    connect = async options => (await import('./daemon.js')).connectDaemon(options),
    openBrowser = openLocalBrowser, openWindow = deps.openBrowser ? undefined : openAppWindow,
    installDeps = {}, feedbackStatus = readFeedbackStatus,
  } = deps
  let client
  try {
    const { command, options, positionals, toolJson } = parseArguments(argv)
    const write = (payload, text) => stdout.write(`${options.json ? JSON.stringify(payload) : text}\n`)
    if (options.version) {
      write({ version: VERSION }, VERSION)
      return 0
    }
    if (options.help || !command) {
      write({ help: HELP }, HELP)
      return 0
    }
    const home = env.HOME || env.USERPROFILE || os.homedir()
    const workspace = path.resolve(cwd, options.workspace ?? '.')
    const rootDir = env.DESIGN_STUDIO_HOME ? path.resolve(cwd, env.DESIGN_STUDIO_HOME) : undefined
    const paths = deps.paths ?? resolveStudioPaths({ mode: 'standalone', home, env, rootDir })
    if (command === 'mcp') {
      const { host } = options
      if (host !== undefined && !/^[a-z0-9][a-z0-9-]{0,31}$/.test(host)) throw new Error('--host must be a short lowercase name such as codex or claude')
      runMcpStdio({ workspace, workspaceGiven: options.workspace !== undefined, sessionId: options.session, paths, connect, stdin, stdout, stderr, host })
      return 0
    }
    const setup = { cwd: workspace, home, env, paths, deps: { connect, ...installDeps } }
    if (command === 'install' || command === 'uninstall') {
      const manage = command === 'install' ? installTarget : uninstallTarget
      const result = await manage(positionals[0], { ...setup, dryRun: options['dry-run'], scope: options.scope, withHook: options['with-hook'] })
      write(result, result.text)
      return 0
    }
    if (command === 'doctor') {
      const result = await runDoctor(setup)
      write(result, result.text)
      return result.ok ? 0 : 1
    }
    if (command === 'feedback-reminder') {
      await remindFeedback({ connect, paths, workspace, stdout, feedbackStatus })
      return 0
    }
    if (command === 'feedback' && options.watch) {
      if (!options.session) throw new Error('feedback --watch needs --session <id>. Run design-studio sessions.')
      await watchFeedback({ paths, sessionId: options.session, workspace, stdout })
      return 0
    }
    const request = toolRequest(command, options, positionals, toolJson)
    client = await connect({ paths, autoStart: command !== 'stop' && command !== 'sessions' })
    if (command === 'stop') {
      const result = await client.call('shutdown', {})
      write(result, 'Design Studio daemon stopped.')
      return result.ok ? 0 : 1
    }
    const { sessions } = await client.call('session.list', { workspace })
    const available = options.session ? sessions.filter(entry => idOf(entry) === options.session) : sessions
    if (options.session && !available.length) throw new Error(`No session with id ${options.session} in ${workspace}. Run design-studio sessions.`)
    const ambiguous = available.length > 1
    if (command === 'sessions' || ambiguous) {
      const hint = ambiguous ? 'Multiple sessions in this workspace. Use --session <id> to choose one.' : ''
      write({ sessions: available, ...(hint && { hint }) }, [
        ...available.map(entry => [idOf(entry), entry.label, entry.url].filter(Boolean).join('\t')),
        hint || (available.length ? '' : 'No active sessions in this workspace.'),
      ].filter(Boolean).join('\n'))
      return ambiguous ? 1 : 0
    }
    const sessionId = available[0] && idOf(available[0])
    const session = await client.call('session.open', { workspace, ...(sessionId && { sessionId }),
      ...(!sessionId && command === 'begin' && options.label && { label: options.label }) })
    const open = options['no-open'] || options.url ? undefined : async url => openWindow
      ? openWindow(url, { sessionId: session.sessionId, paths, env, home, openBrowser,
        preferBrowser: options.browser, custom: await browserSetting(paths.settingsFile) })
      : openBrowser(url)
    if (command === 'ui') {
      const { mode, notice, showUrl } = await presentCanvas(session.url, open)
      write({ ...session, ...(mode && { opened: mode }), ...(notice && { notice }) }, [notice, showUrl && session.url].filter(Boolean).join('\n'))
      return 0
    }
    const { name, args, ipc } = request
    const forwardedArgs = Object.fromEntries(Object.entries(args).filter(([, value]) => value !== undefined))
    const result = await client.call('tool.call', { sessionId: session.sessionId, name, args: forwardedArgs, owner: 'cli' }, ipc)
    const taskId = name === 'begin_design_task' && !result.isError && result.structuredContent?.taskId
    if (taskId) await client.call('task.detach', { sessionId: session.sessionId, taskId })
    const { images, ...summary } = result
    const outputDir = options['output-dir'] ? path.resolve(cwd, options['output-dir']) : undefined
    const files = await saveImages(images, outputDir)
    const url = command === 'open' ? result.structuredContent?.canvasUrl ?? session.url : undefined
    const { mode, notice, showUrl } = url && !result.isError ? await presentCanvas(url, open) : { showUrl: true }
    // The preview text carries the same link. Once a window has used the ticket it no longer works.
    const text = url && !showUrl ? result.text?.split('\n').filter(line => !line.includes(url)).join('\n') : result.text
    write({ ...summary, ...(taskId && { taskId }), ...(files.length && { images: files }), ...(url && { url }), ...(mode && { opened: mode }), ...(notice && { notice }) },
      [command === 'begin' && taskId ? taskId : text, ...files.map(file => file.path), notice,
        url && showUrl && !text?.includes(url) ? url : undefined].filter(Boolean).join('\n'))
    return result.isError ? 1 : 0
  } catch (error) {
    stderr.write(`design-studio: ${error.message}\n`)
    return 1
  } finally {
    try { await client?.close() } catch (error) { stderr.write(`design-studio: Could not close daemon connection: ${error.message}\n`) }
  }
}
