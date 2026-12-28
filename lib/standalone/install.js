import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import { constants } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { detectBrowser } from '../browser.js'
import { resolveStudioPaths } from '../paths.js'

const NAME = 'design-studio'
const SKILL = 'ui-design'
const MARKER = '.design-studio-managed.json'
const PROJECT_SKILL_HOSTS = ['codex', 'antigravity']
const HOOK_MARKER = 'design-studio-managed-feedback'
const BIN = fileURLToPath(new URL('../../bin/design-studio.js', import.meta.url))
const SOURCE = fileURLToPath(new URL('../../skills/ui-design', import.meta.url))
const execFileAsync = promisify(execFile)
const encodeJson = value => JSON.stringify(value, null, 2) + '\n'
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const empty = object => !Object.keys(object).length

function settings({ cwd = process.cwd(), env = process.env, home = env.HOME || env.USERPROFILE || os.homedir(),
  scope = 'user', dryRun = false, withHook = false, paths, deps = {} } = {}) {
  if (!['user', 'project'].includes(scope)) throw new Error('Scope must be user or project')
  const bin = path.resolve(deps.binPath ?? BIN)
  const node = path.resolve(deps.nodePath ?? process.execPath)
  const registration = { command: node, args: [bin, 'mcp'] }
  return {
    cwd, env, home, scope, dryRun, withHook, paths, deps, bin, node, registration,
    io: deps.fs ?? fs,
    exec: deps.exec ?? execFileAsync,
  }
}

async function maybe(operation) {
  try { return await operation() } catch (error) {
    if (error.code !== 'ENOENT') throw error
    return undefined
  }
}

async function readFile(io, file) {
  const stat = await maybe(() => io.lstat(file))
  if (!stat) return undefined
  if (!stat.isFile() || stat.nlink > 1) throw new Error(`Expected a regular configuration file: ${file}`)
  return { text: await io.readFile(file, 'utf8'), mode: stat.mode & 0o777 }
}

async function readJson(io, file) {
  const snapshot = await readFile(io, file)
  if (!snapshot) return { snapshot, value: {} }
  try {
    const value = JSON.parse(snapshot.text)
    if (!record(value)) throw new Error('expected a JSON object')
    return { snapshot, value }
  } catch (error) {
    throw new Error(`Cannot read ${file}: ${error.message}`, { cause: error })
  }
}

async function replaceFile(io, file, current, next) {
  if (current?.text === next) return
  const checkUnchanged = async () => {
    if ((await readFile(io, file))?.text !== current?.text) throw new Error(`Configuration changed during installation: ${file}. Retry the command.`)
  }
  if (next === undefined) {
    await checkUnchanged()
    await io.unlink(file)
    return
  }
  await io.mkdir(path.dirname(file), { recursive: true })
  const temp = path.join(path.dirname(file), `.${path.basename(file)}.${randomUUID()}.tmp`)
  try {
    await io.writeFile(temp, next, { flag: 'wx', mode: current?.mode ?? 0o600 })
    if (current) await io.chmod(temp, current.mode)
    await checkUnchanged()
    await io.rename(temp, file)
  } finally {
    await maybe(() => io.unlink(temp))
  }
}

async function listSkillFiles(io, dir) {
  const files = []
  async function walk(relative) {
    for (const entry of await io.readdir(path.join(dir, relative), { withFileTypes: true })) {
      const name = path.join(relative, entry.name)
      if (name === MARKER) continue
      if (entry.isDirectory()) {
        files.push([name.split(path.sep).join('/') + '/', null])
        await walk(name)
      } else if (entry.isFile()) {
        const file = path.join(dir, name)
        if ((await io.lstat(file)).nlink > 1) throw new Error(`Unsafe skill file: ${file}`)
        const digest = createHash('sha256').update(await io.readFile(file)).digest('hex')
        files.push([name.split(path.sep).join('/'), digest])
      } else throw new Error(`Unsupported file in skill: ${path.join(dir, name)}`)
    }
  }
  await walk('')
  return files.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
}

async function verifySkill(io, dest) {
  const stat = await maybe(() => io.lstat(dest))
  if (!stat) return false
  const marker = stat.isDirectory() ? (await readJson(io, path.join(dest, MARKER))).value : {}
  if (marker.owner !== NAME || !Array.isArray(marker.files) ||
    (marker.hosts !== undefined && (!Array.isArray(marker.hosts) || !marker.hosts.length ||
      marker.hosts.some(host => !PROJECT_SKILL_HOSTS.includes(host))))) {
    throw new Error(`A custom ui-design skill already exists at ${dest}. Move it before continuing.`)
  }
  if (JSON.stringify(await listSkillFiles(io, dest)) !== JSON.stringify(marker.files)) {
    throw new Error(`The installed ui-design skill contains your changes at ${dest}. Back them up before continuing.`)
  }
  return JSON.stringify(marker)
}

function projectSkillHosts(manifest) {
  // Codex owned the shared project path before host tracking was introduced.
  return manifest ? JSON.parse(manifest).hosts ?? ['codex'] : []
}

async function copySkill(ctx, dest, previous, sharedHost) {
  const { io, deps } = ctx
  const dir = path.dirname(dest)
  await io.mkdir(dir, { recursive: true })
  const temp = await io.mkdtemp(path.join(dir, '.design-studio-'))
  const stage = path.join(temp, 'next')
  const backup = path.join(temp, 'previous')
  const clean = () => io.rm(temp, { recursive: true, force: true })
  let backedUp = false
  let installed
  async function rollback() {
    // Preserve concurrent edits, including a replacement by another installer.
    if (installed && await verifySkill(io, dest) === installed) await io.rename(dest, stage)
    if (backedUp) {
      if (await maybe(() => io.lstat(dest))) throw new Error(`Skill changed during installation. Previous copy saved at ${backup}`)
      await io.rename(backup, dest)
    }
    await clean()
  }
  try {
    await io.cp(deps.skillSource ?? SOURCE, stage, { recursive: true })
    const skillFile = path.join(stage, 'SKILL.md')
    const original = (await readFile(io, skillFile))?.text
    if (!original) throw new Error('The ui-design source skill is missing SKILL.md')
    const frontmatter = /^---\r?\n[\s\S]*?\r?\n---\r?\n/.exec(original)?.[0]
    const header = frontmatter ?? '---\nname: ui-design\ndescription: Design, preview and verify interfaces with Design Studio.\n---\n'
    const intro = '\nFor Design Studio standalone, read [Standalone host](references/standalone-host.md) first. Its tool availability and workflow take precedence for this host.\n\n'
    await io.writeFile(skillFile, header + intro + original.slice(frontmatter?.length ?? 0))
    const files = await listSkillFiles(io, stage)
    const marker = { owner: NAME, files }
    if (sharedHost) marker.hosts = [...new Set([...projectSkillHosts(previous), sharedHost])].sort()
    await io.writeFile(path.join(stage, MARKER), encodeJson(marker), { flag: 'wx', mode: 0o600 })
    if (await verifySkill(io, dest) !== previous) throw new Error(`Skill changed during installation: ${dest}`)
    const manifest = JSON.stringify(marker)
    if (manifest === previous) {
      await clean()
      return
    }
    if (previous) {
      await io.rename(dest, backup)
      backedUp = true
      if (await verifySkill(io, backup) !== previous) throw new Error(`Skill changed during installation: ${dest}`)
    }
    await io.rename(stage, dest)
    installed = manifest
    return { commit: clean, rollback }
  } catch (error) {
    await rollback()
    throw error
  }
}

async function removeSkill(io, dest, previous, sharedHost) {
  if (await verifySkill(io, dest) !== previous) return
  if (sharedHost) {
    const hosts = projectSkillHosts(previous)
    const remaining = hosts.filter(host => host !== sharedHost)
    if (remaining.length) {
      if (remaining.length === hosts.length) return
      const file = path.join(dest, MARKER)
      const { snapshot, value } = await readJson(io, file)
      if (JSON.stringify(value) !== previous) throw new Error(`Skill changed during uninstallation: ${dest}`)
      await replaceFile(io, file, snapshot, encodeJson({ ...value, hosts: remaining }))
      return
    }
  }
  await io.rm(dest, { recursive: true })
}

function sameRegistration(entry, expected) {
  // The managed script and its exact arguments identify this installation.
  // Version managers can move the Node executable on every upgrade.
  return typeof entry?.command === 'string' && !!entry.command.trim() && (!entry.type || entry.type === 'stdio') &&
    Array.isArray(entry.args) && entry.args.length === expected.args.length &&
    entry.args.every((arg, i) => arg === expected.args[i])
}

function checkRegistration(entry, ctx, file) {
  if (entry !== undefined && !sameRegistration(entry, ctx.registration)) {
    throw new Error(`A different design-studio MCP registration already exists in ${file}. Resolve the conflict before continuing.`)
  }
  return entry !== undefined
}

function openCodeRegistration({ command, args }) {
  return { type: 'local', command: [command, ...args] }
}

function openCodeTransport(entry) {
  if (entry === undefined) return undefined
  if (entry?.type !== 'local' || !Array.isArray(entry.command)) return null
  const [command, ...args] = entry.command
  return { command, args }
}

function configObject(value, key, file) {
  if (value === undefined) return {}
  if (!record(value)) throw new Error(`Expected an object at ${key} in ${file}`)
  return value
}

function commandArgs(ctx, target, remove) {
  const { node, bin, scope } = ctx
  const scoped = target === 'claude' ? ['--scope', scope] : []
  if (remove) return ['mcp', 'remove', ...scoped, NAME]
  const transport = target === 'claude' ? ['--transport', 'stdio'] : []
  return ['mcp', 'add', ...transport, ...scoped, NAME, '--', node, bin, 'mcp']
}

async function invoke(ctx, command, args, env = ctx.env, cwd = ctx.cwd) {
  const opts = { cwd, env, timeout: 15_000, windowsHide: true }
  if ((ctx.deps.platform ?? process.platform) === 'win32') {
    // execFile cannot launch npm's .cmd shims directly. Resolve an absolute
    // name from PATH, keeping native binaries out of the command interpreter.
    const search = Object.entries(env).find(([key]) => key.toLowerCase() === 'path')?.[1] || ''
    for (const part of search.split(';')) {
      const dir = part.trim().replace(/^"(.*)"$/, '$1')
      if (!path.win32.isAbsolute(dir)) continue
      for (const ext of ['.exe', '.com', '.cmd']) {
        const file = path.win32.join(dir, command + ext)
        const stat = await ctx.io.stat(file).catch(error => {
          if (!['ENOENT', 'ENOTDIR', 'EACCES'].includes(error.code)) throw error
        })
        if (!stat?.isFile()) continue
        if (ext !== '.cmd') return ctx.exec(file, args, opts)
        const line = [file, ...args].map(value => {
          if (/["%!\0\r\n]/.test(value)) throw new Error('Cannot safely pass this path to a Windows command shim')
          return '"' + value + '"'
        }).join(' ')
        const cmd = path.win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'cmd.exe')
        return ctx.exec(cmd, ['/d', '/v:off', '/s', '/c', '"' + line + '"'], { ...opts, windowsVerbatimArguments: true })
      }
    }
  }
  return ctx.exec(command, args, opts)
}

async function invokeCodex(ctx, file, remove) {
  const { io } = ctx
  const project = ctx.scope === 'project'
  const config = project ? await readFile(io, file) : undefined
  if (project && remove && !config) return
  // Use Codex's TOML writer in an isolated home when modifying a project config.
  const stage = project ? await io.mkdtemp(path.join(ctx.deps.tmpDir ?? os.tmpdir(), 'design-studio-codex-')) : undefined
  try {
    const env = stage ? { ...ctx.env, CODEX_HOME: stage } : ctx.env
    const cwd = stage ?? ctx.home
    if (stage && config) await io.writeFile(path.join(stage, 'config.toml'), config.text, { mode: 0o600 })
    let entry
    try {
      const { stdout } = await invoke(ctx, 'codex', ['mcp', 'get', '--json', NAME], env, cwd)
      entry = JSON.parse(stdout).transport
      if (!entry) throw new Error('Codex returned an MCP server without a transport')
    } catch (error) {
      if (!/no mcp server named|mcp server .*not found/i.test(error.stderr ?? '')) throw error
    }
    const exists = checkRegistration(entry, ctx, file)
    // Codex's add command replaces an existing registration in one write.
    if (remove ? !exists : exists && entry.command === ctx.node) return
    await invoke(ctx, 'codex', commandArgs(ctx, 'codex', remove), env, cwd)
    if (stage) {
      const updated = await readFile(io, path.join(stage, 'config.toml'))
      if (!updated) throw new Error('Codex did not write the project MCP configuration')
      await replaceFile(io, file, config, updated.text)
    }
  } finally {
    if (stage) await io.rm(stage, { recursive: true, force: true })
  }
}

function hookChange(settings, ctx, remove) {
  const oldHooks = settings.hooks
  if (oldHooks !== undefined && !record(oldHooks)) throw new Error('Expected an object at hooks in Claude settings')
  const groups = oldHooks?.UserPromptSubmit
  if (groups !== undefined && !Array.isArray(groups)) throw new Error('Expected an array at hooks.UserPromptSubmit in Claude settings')
  let owned
  const retained = (groups ?? []).flatMap(group => {
    if (!Array.isArray(group?.hooks)) return [group]
    const others = group.hooks.filter(hook => {
      const marker = hook?.type === 'command' && hook.args?.[2] === `--${HOOK_MARKER}`
      if (marker) owned = hook.args[3] ?? ''
      return !marker
    })
    return others.length || others.length === group.hooks.length ? [{ ...group, hooks: others }] : []
  })
  if (owned === undefined && (remove || !ctx.withHook)) return false
  const hooks = { ...oldHooks }
  if (remove) {
    if (retained.length || owned.includes('submit')) hooks.UserPromptSubmit = retained
    else delete hooks.UserPromptSubmit
  } else {
    const saved = owned ?? [ctx.settingsExisted && 'file', oldHooks !== undefined && 'hooks', groups !== undefined && 'submit'].filter(Boolean).join(' ')
    hooks.UserPromptSubmit = [...retained, { hooks: [{ type: 'command', command: ctx.node,
      args: [ctx.bin, 'feedback-reminder', `--${HOOK_MARKER}`, saved || 'none'], timeout: 2 }] }]
  }
  if (!empty(hooks) || owned?.includes('hooks')) settings.hooks = hooks
  else delete settings.hooks
  return remove && !owned.includes('file') && empty(settings) ? 'delete' : true
}

function hostPaths(ctx, target) {
  const { scope, cwd, home, env, deps } = ctx
  const project = scope === 'project'
  const claudeDir = env.CLAUDE_CONFIG_DIR ? path.resolve(cwd, env.CLAUDE_CONFIG_DIR) : path.join(home, '.claude')
  const codexDir = env.CODEX_HOME ? path.resolve(cwd, env.CODEX_HOME) : path.join(home, '.codex')
  const configHome = env.XDG_CONFIG_HOME || path.join(home, '.config')
  switch (target) {
    case 'claude': {
      const dir = project ? path.join(cwd, '.claude') : claudeDir
      const config = project ? path.join(cwd, '.mcp.json') : env.CLAUDE_CONFIG_DIR ? path.join(claudeDir, '.claude.json') : path.join(home, '.claude.json')
      return { config, skill: path.join(dir, 'skills', SKILL), hook: path.join(dir, 'settings.json'), configRoot: dir }
    }
    case 'codex': {
      const dir = project ? path.join(cwd, '.codex') : codexDir
      const skillDir = project ? path.join(cwd, '.agents') : codexDir
      return { config: path.join(dir, 'config.toml'), skill: path.join(skillDir, 'skills', SKILL), configRoot: dir }
    }
    case 'cursor': return { config: path.join(project ? cwd : home, '.cursor', 'mcp.json') }
    case 'opencode': {
      const dir = project ? cwd : path.join(configHome, 'opencode')
      return { config: path.join(dir, 'opencode.json'), configRoot: configHome }
    }
    case 'vscode': {
      if (project) return { config: path.join(cwd, '.vscode', 'mcp.json') }
      const platform = deps.platform ?? process.platform
      let dir = configHome
      if (platform === 'darwin') dir = path.join(home, 'Library', 'Application Support')
      if (platform === 'win32') dir = env.APPDATA || path.join(home, 'AppData', 'Roaming')
      return { config: path.join(dir, 'Code', 'User', 'mcp.json'), configRoot: dir }
    }
    case 'windsurf': {
      if (project) throw new Error('Windsurf MCP only supports user configuration. Use --scope user.')
      const dir = path.join(home, '.codeium', 'windsurf')
      return { config: path.join(dir, 'mcp_config.json'), skill: path.join(dir, 'skills', SKILL) }
    }
    case 'antigravity': {
      const dir = project ? path.join(cwd, '.agents') : path.join(home, '.gemini', 'config')
      return { config: path.join(dir, 'mcp_config.json'), skill: path.join(dir, 'skills', SKILL) }
    }
    default: throw new Error(`Unsupported installation target: ${target}`)
  }
}

async function checkConfigDirectories(io, base, configRoot, locations, scope) {
  const boundary = path.resolve(base)
  const checked = new Set()
  for (const location of Object.values(locations)) {
    const parent = path.resolve(path.dirname(location))
    let dir = boundary
    let relative = path.relative(dir, parent)
    // Check an external config root and the directories beneath it.
    if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
      dir = configRoot ? path.dirname(path.resolve(configRoot)) : path.parse(parent).root
      relative = path.relative(dir, parent)
    }
    for (const segment of relative.split(path.sep).filter(Boolean)) {
      dir = path.join(dir, segment)
      if (checked.has(dir)) continue
      const stat = await maybe(() => io.lstat(dir))
      if (stat && !stat.isDirectory()) throw new Error(`Expected a real ${scope} configuration directory: ${dir}`)
      checked.add(dir)
    }
  }
}

const shellWord = text => `'${text.replaceAll("'", "'\\''")}'`

async function manage(target, opts, remove) {
  const ctx = settings(opts)
  const { io, dryRun, scope, withHook, registration } = ctx
  if (withHook && target !== 'claude') throw new Error('--with-hook is available for Claude only')
  if (target === 'generic' && !remove) {
    const config = { mcpServers: { [NAME]: registration } }
    const openCodeConfig = { mcp: { servers: { [NAME]: openCodeRegistration(registration) } } }
    const entry = [ctx.node, ctx.bin].map(shellWord).join(' ')
    const commands = [`${entry} doctor`, `${entry} ui --no-open`, `${entry} open ./design/index.html`]
    return { target, dryRun, config, openCodeConfig, commands,
      text: `Standard stdio MCP (including Antigravity and T3 Code)\n${encodeJson(config)}\nOpenCode v2\n${encodeJson(openCodeConfig)}\nCLI quick start\n${commands.join('\n')}` }
  }
  const { configRoot, ...locations } = hostPaths(ctx, target)
  const action = remove ? 'uninstall' : 'install'
  const command = target === 'claude' || target === 'codex' ? [target, ...commandArgs(ctx, target, remove)] : undefined
  const plan = [command ? command.map(shellWord).join(' ') : `${remove ? 'Remove' : 'Merge'} ${NAME} in ${locations.config}`]
  if (target === 'codex' && scope === 'project') plan.push(`Apply Codex's MCP edit to ${locations.config}`)
  if (locations.skill) plan.push(`${remove ? 'Remove' : 'Install'} managed skill at ${locations.skill}`)
  if (locations.hook && (remove || withHook)) plan.push(`${remove ? 'Remove' : 'Merge'} managed UserPromptSubmit hook in ${locations.hook}`)
  const result = { target, scope, dryRun, action, plan, ...(command && { command }),
    text: `${dryRun ? `Dry run for ${target} (${scope})` : `${target} ${action} complete (${scope})`}\n${plan.join('\n')}` }
  if (dryRun) return result

  // Check every owned path before touching any host configuration.
  await checkConfigDirectories(io, scope === 'project' ? ctx.cwd : ctx.home, configRoot, locations, scope)
  const previous = locations.skill ? await verifySkill(io, locations.skill) : false
  const sharedHost = scope === 'project' && PROJECT_SKILL_HOSTS.includes(target) ? target : undefined
  let hostEdit, hookEdit, nodeMoved = false
  if (target !== 'codex') {
    const { config } = locations
    const { snapshot, value } = await readJson(io, config)
    const openCode = target === 'opencode'
    const container = openCode ? configObject(value.mcp, 'mcp', config) : value
    const key = openCode || target === 'vscode' ? 'servers' : 'mcpServers'
    const servers = configObject(container[key], openCode ? 'mcp.servers' : key, config)
    const entry = servers[NAME]
    const transport = openCode ? openCodeTransport(entry) : entry
    const exists = checkRegistration(transport, ctx, config)
    if (exists && !remove && transport.command !== ctx.node) {
      // Preserve transport options and avoid a remove/add gap for Claude.
      nodeMoved = true
      entry.command = openCode ? openCodeRegistration(registration).command : ctx.node
      hostEdit = () => replaceFile(io, config, snapshot, encodeJson(value))
    } else if (exists === remove) {
      if (target === 'claude') hostEdit = () => invoke(ctx, target, command.slice(1))
      else {
        if (remove) {
          delete servers[NAME]
          if (target !== 'cursor' && empty(servers)) delete container[key]
        } else {
          servers[NAME] = openCode ? openCodeRegistration(registration)
            : target === 'vscode' ? { type: 'stdio', ...registration } : registration
          container[key] = servers
        }
        if (openCode) {
          if (empty(container)) delete value.mcp
          else value.mcp = container
        }
        hostEdit = () => replaceFile(io, config, snapshot, encodeJson(value))
      }
    }
  } else hostEdit = () => invokeCodex(ctx, locations.config, remove)

  // An already installed reminder uses the same Node binary as the MCP
  // server. Refresh it on upgrades without opting anyone into a new hook.
  if (locations.hook && (remove || withHook || nodeMoved)) {
    const { snapshot, value } = await readJson(io, locations.hook)
    const edit = hookChange(value, { ...ctx, settingsExisted: !!snapshot }, remove)
    if (edit) hookEdit = { snapshot, text: edit === 'delete' ? undefined : encodeJson(value) }
  }

  let skillEdit
  let wroteHook = false
  try {
    if (locations.skill && !remove) skillEdit = await copySkill(ctx, locations.skill, previous, sharedHost)
    if (hookEdit) {
      await replaceFile(io, locations.hook, hookEdit.snapshot, hookEdit.text)
      wroteHook = hookEdit.snapshot?.text !== hookEdit.text
    }
    await hostEdit?.()
  } catch (error) {
    if (wroteHook) {
      try {
        const current = await readFile(io, locations.hook)
        if (current?.text === hookEdit.text) await replaceFile(io, locations.hook, current, hookEdit.snapshot?.text)
      } catch { /* Preserve the original failure. */ }
    }
    await skillEdit?.rollback()
    throw error
  }
  await skillEdit?.commit()
  if (remove && previous) await removeSkill(io, locations.skill, previous, sharedHost)
  return result
}

export const installTarget = (target, opts) => manage(target, opts, false)
export const uninstallTarget = (target, opts) => manage(target, opts, true)

export async function runDoctor(opts = {}) {
  const ctx = settings(opts)
  const { io, env, home, deps } = ctx
  const paths = ctx.paths ?? resolveStudioPaths({ mode: 'standalone', home, env })
  const version = deps.nodeVersion ?? process.versions.node
  const connect = deps.connect ?? (async options => (await import('./daemon.js')).connectDaemon(options))
  const readRuntime = deps.readRuntime ?? (async value => (await import('./daemon.js')).readRuntime(value))
  const browserProbe = deps.detectBrowser ?? detectBrowser
  const checks = [
    { name: 'Node.js', ok: Number(version.replace(/^v/, '').split('.')[0]) >= 18, detail: `${version} (requires Node.js 18 or later)`, required: true },
    await probe('Chromium browser', false, async () => {
      const settings = (await readJson(io, paths.settingsFile)).value
      const browser = await browserProbe({ custom: settings.browserPath, env, home, ...deps.browserOptions })
      if (!browser.bin) throw new Error('No Chromium browser detected. Install Chrome, Chromium or Edge, or set CHROME_BIN.')
      return browser.bin
    }),
    await probe('Data directory', true, async () => {
      let dir = path.resolve(paths.rootDir)
      let stat = await maybe(() => io.stat(dir))
      while (!stat && dir !== path.dirname(dir)) {
        dir = path.dirname(dir)
        stat = await maybe(() => io.stat(dir))
      }
      if (!stat?.isDirectory()) throw new Error(`Expected a directory at ${dir}`)
      await io.access(dir, constants.R_OK | constants.W_OK | (process.platform === 'win32' ? 0 : constants.X_OK))
      return dir === path.resolve(paths.rootDir) ? paths.rootDir : `${paths.rootDir} can be created under ${dir}`
    }),
    await probe('Daemon', false, async () => {
      const runtime = await readRuntime(paths)
      if (!runtime) throw new Error('Offline. Run design-studio ui to start it.')
      const client = await connect({ paths, autoStart: false })
      try {
        const ping = await client.call('ping', {}, { timeoutMs: 2_000 })
        if (!ping.ok) throw new Error('Daemon did not return a successful ping')
        return `Online (PID ${ping.pid}, ${ping.version}) at ${ping.consoleOrigin}`
      } finally { await client.close() }
    }),
    ...await Promise.all(['claude', 'codex'].map(command => probe(`${command} CLI`, false, async () => {
      try {
        const result = await invoke(ctx, command, ['--version'])
        return result.stdout?.trim() || 'Installed'
      } catch (error) {
        if (error.code === 'ENOENT') throw new Error(`${command} is not installed or is missing from PATH`)
        throw error
      }
    }))),
  ]
  const ok = checks.every(check => check.ok || !check.required)
  const summary = ok ? 'Design Studio prerequisites are ready.' : 'Fix the required checks before using Design Studio.'
  return { ok, checks, text: `${checks.map(check => `${check.ok ? 'OK' : check.required ? 'FAIL' : 'INFO'} ${check.name} — ${check.detail}`).join('\n')}\n${summary}` }
}

async function probe(name, required, check) {
  try { return { name, required, ok: true, detail: await check() } }
  catch (error) { return { name, required, ok: false, detail: error.message } }
}
