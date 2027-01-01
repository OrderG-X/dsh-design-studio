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
import { browserName, desktopSession, findAppBrowser } from './app-window.js'
import { removeNativeCanvases } from './native-notes.js'

const NAME = 'design-studio'
const SKILL = 'ui-design'
const MARKER = '.design-studio-managed.json'
const PROJECT_SKILL_HOSTS = ['codex', 'antigravity']
const PLUGIN_ID = `${NAME}@${NAME}`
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

class LocalChanges extends Error {}

async function listManagedFiles(io, dir, kind = 'skill') {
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
        const stat = await io.lstat(file)
        if (!stat.isFile() || stat.nlink > 1) throw new LocalChanges(`Unsafe ${kind} file: ${file}`)
        const digest = createHash('sha256').update(await io.readFile(file)).digest('hex')
        files.push([name.split(path.sep).join('/'), digest])
      } else throw new LocalChanges(`Unsupported file in ${kind}: ${path.join(dir, name)}`)
    }
  }
  await walk('')
  return files.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
}

async function verifySkill(io, dest) {
  const stat = await maybe(() => io.lstat(dest))
  if (!stat) return false
  const marker = stat.isDirectory() ? await readManagedMarker(io, dest) : {}
  if (marker.owner !== NAME || !Array.isArray(marker.files) ||
    (marker.hosts !== undefined && (!Array.isArray(marker.hosts) || !marker.hosts.length ||
      marker.hosts.some(host => !PROJECT_SKILL_HOSTS.includes(host))))) {
    throw new LocalChanges(`A custom ui-design skill already exists at ${dest}. Move it before continuing.`)
  }
  if (JSON.stringify(await listManagedFiles(io, dest)) !== JSON.stringify(marker.files)) {
    throw new LocalChanges(`The installed ui-design skill contains your changes at ${dest}. Back them up before continuing.`)
  }
  return JSON.stringify(marker)
}

async function readManagedMarker(io, dir) {
  try { return (await readJson(io, path.join(dir, MARKER))).value } catch (error) {
    if (error.code) throw error
    throw new LocalChanges(error.message, { cause: error })
  }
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
    const files = await listManagedFiles(io, stage)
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

/** Where a version manager keeps another Node, unlike a wrapper the user chose. */
const isNodePath = command => path.isAbsolute(command) && /[\\/]node(?:\.exe)?$/i.test(command)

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

const pathEnv = env => Object.entries(env).find(([key]) => key.toLowerCase() === 'path')?.[1] || ''

async function findWindowsCommand(io, command, env) {
  for (const part of pathEnv(env).split(';')) {
    const dir = part.trim().replace(/^"(.*)"$/, '$1')
    if (!path.win32.isAbsolute(dir)) continue
    for (const ext of ['.exe', '.com', '.cmd']) {
      const file = path.win32.join(dir, command + ext)
      const stat = await io.stat(file).catch(error => {
        if (!['ENOENT', 'ENOTDIR', 'EACCES'].includes(error.code)) throw error
      })
      if (stat?.isFile()) return file
    }
  }
}

async function invoke(ctx, command, args, env = ctx.env, cwd = ctx.cwd) {
  try { return await run(ctx, command, args, env, cwd) } catch (error) {
    if (command !== 'codex' || error.code !== 'ENOENT') throw error
    const mac = (ctx.deps.platform ?? process.platform) === 'darwin'
    const bundled = mac && await bundledCodex(ctx)
    if (bundled) return run(ctx, bundled, args, env, cwd)
    throw Object.assign(new Error(`Could not find the codex command. ${mac ? 'Install the Codex app, or its' : 'Install the Codex'} command line with npm install -g @openai/codex, then run this command again.`, { cause: error }), { code: 'ENOENT' })
  }
}

async function run(ctx, command, args, env, cwd) {
  const opts = { cwd, env, timeout: ctx.timeout ?? 15_000, maxBuffer: 16 * 1024 * 1024, windowsHide: true }
  if ((ctx.deps.platform ?? process.platform) === 'win32') {
    // execFile cannot launch npm's .cmd shims directly.
    const file = await findWindowsCommand(ctx.io, command, env)
    if (!file) return ctx.exec(command, args, opts)
    if (!file.endsWith('.cmd')) return ctx.exec(file, args, opts)
    const line = [file, ...args].map(value => {
      if (/["%!\0\r\n]/.test(value)) throw new Error('Cannot safely pass this path to a Windows command shim')
      return '"' + value + '"'
    }).join(' ')
    const cmd = path.win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'cmd.exe')
    return ctx.exec(cmd, ['/d', '/v:off', '/s', '/c', '"' + line + '"'], { ...opts, windowsVerbatimArguments: true })
  }
  return ctx.exec(command, args, opts)
}

/** Someone with only the Codex app has no codex on PATH. On macOS the app carries its own copy. */
async function bundledCodex(ctx) {
  for (const root of ctx.deps.appDirs ?? ['/Applications', path.join(ctx.home, 'Applications')]) {
    for (const app of ['ChatGPT.app', 'Codex.app']) {
      for (const file of [['codex-cli', 'bin', 'codex'], ['codex']]) {
        const bin = path.join(root, app, 'Contents', 'Resources', ...file)
        if ((await ctx.io.stat(bin).catch(() => undefined))?.isFile()) return bin
      }
    }
  }
}

async function codexEntry(ctx, env = ctx.env, cwd = ctx.home) {
  let entry
  try {
    const { stdout } = await invoke(ctx, 'codex', ['mcp', 'get', '--json', NAME], env, cwd)
    entry = JSON.parse(stdout).transport
    if (!entry) throw new Error('Codex returned an MCP server without a transport')
  } catch (error) {
    if (!/no mcp server named|mcp server .*not found/i.test(error.stderr ?? '')) throw error
  }
  // Codex lists servers from plugins too. Only entries in config.toml are ours to edit.
  return /[\\/]plugins[\\/]cache[\\/]/.test(entry?.cwd ?? '') ? undefined : entry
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
    const entry = await codexEntry(ctx, env, cwd)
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

/**
 * Enough of a TOML reader to move tables without breaking the file: where each table starts and ends, its
 * keys, and an error for bad syntax or a name defined twice. Values are skipped, not decoded.
 */
function readToml(text) {
  let at = text.startsWith('\uFEFF') ? 1 : 0
  const fail = reason => { throw new Error(`line ${text.slice(0, at).split('\n').length}: ${reason}`) }
  const match = pattern => {
    pattern.lastIndex = at
    const found = pattern.exec(text)?.[0]
    if (found !== undefined) at += found.length
    return found
  }
  const blank = () => match(/[ \t]*/y)
  const gap = () => match(/(?:[ \t\r\n]|#[^\n]*)*/y)
  const string = () => match(/"""(?:[^\\]|\\[^])*?""""{0,2}|'''[^]*?''''{0,2}/y) ?? match(/"(?:[^"\\\n]|\\[^\n])*"|'[^'\n]*'/y)

  function key() {
    const parts = []
    do {
      blank()
      const part = match(/[\w-]+|"(?:[^"\\\n]|\\[^\n])*"|'[^'\n]*'/y) ?? fail('expected a key')
      if (part[0] === "'") parts.push(part.slice(1, -1))
      else if (part[0] !== '"') parts.push(part)
      // TOML escapes are those of JSON plus \UXXXXXXXX.
      else {
        try { parts.push(JSON.parse(part.replace(/\\U([\da-f]{8})/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16))))) }
        catch { fail('invalid key') }
      }
      blank()
    } while (match(/\./y))
    return parts
  }
  function value() {
    if (string() !== undefined) return
    if (match(/\[/y)) return list(']', value)
    if (match(/\{/y)) return list('}', () => { key(); match(/=/y) ?? fail('expected ='); blank(); value() })
    match(/(?:true|false|[+-]?(?:inf|nan)|[+-]?\d[\w.:+-]*(?: \d\d:[\d.:+Zz-]+)?)(?=[\s,\]}#]|$)/y) ?? fail('invalid value')
  }
  function list(end, item) {
    for (gap(); text[at] !== end; gap()) {
      item()
      gap()
      if (!match(/,/y) && text[at] !== end) fail(`expected ${end}`)
    }
    at++
  }

  // Every defined name, as JSON of its path. Elements of an array of tables get their own names.
  const names = new Map()
  const child = (parent, part) => {
    const name = parent + JSON.stringify(part)
    const known = names.get(name)
    return { name, known, inside: typeof known === 'number' ? `${name}#${known}.` : `${name}.` }
  }
  function descend(parent, parts, kind, closed) {
    for (const part of parts) {
      const { name, known, inside } = child(parent, part)
      if (closed.includes(known)) fail(`${parts.join('.')} is already defined`)
      if (known === undefined) names.set(name, kind)
      parent = inside
    }
    return parent
  }

  const tables = []
  let table = { path: [], pairs: [] }
  let scope = ''
  for (gap(); at < text.length; gap()) {
    const start = at
    const bracket = match(/\[\[?/y)
    if (bracket) {
      const nameStart = at
      const path = key()
      const nameEnd = at
      match(bracket.length > 1 ? /\]\]/y : /\]/y) ?? fail('expected ]')
      const { name, known, inside } = child(descend('', path.slice(0, -1), 'parent', ['value']), path.at(-1))
      if (bracket.length > 1 ? known !== undefined && typeof known !== 'number' : known !== undefined && known !== 'parent') {
        fail(`[${path.join('.')}] is already defined`)
      }
      names.set(name, bracket.length > 1 ? (known ?? 0) + 1 : 'table')
      scope = bracket.length > 1 ? `${name}#${names.get(name)}.` : inside
      tables.push(table = { path, array: bracket.length > 1, start, nameStart, nameEnd, pairs: [] })
    } else {
      const path = key()
      match(/=/y) ?? fail('expected =')
      blank()
      const valueStart = at
      value()
      const { name, known } = child(descend(scope, path.slice(0, -1), 'dotted', ['value', 'table']), path.at(-1))
      if (known !== undefined) fail(`${path.join('.')} is already defined`)
      names.set(name, 'value')
      table.pairs.push({ path, start, valueStart, end: at, value: text.slice(valueStart, at) })
    }
    match(/[ \t]*(?:#[^\n]*)?(?:\r?\n|\r?$)/y) ?? fail('expected a new line')
    table.end = at
  }
  return tables
}

const tomlKey = path => path.map(part => /^[\w-]+$/.test(part) ? part : JSON.stringify(part)).join('.')
const samePath = (a, b) => a.length === b.length && a.every((part, i) => part === b[i])
const under = (path, parent) => path.length >= parent.length && samePath(path.slice(0, parent.length), parent)
const SERVER = ['mcp_servers', NAME]
const PLUGIN = new RegExp(`^${NAME}@[\\w.-]+$`)

/**
 * What config.toml says about Design Studio. TOML has many spellings for the same key (tables, dotted and
 * quoted keys, inline tables), so this compares whole paths and never the text.
 */
function codexConfig(text = '') {
  const tables = readToml(text)
  const items = tables.flatMap(table => [{ table, path: table.path }, ...table.pairs.map(pair => ({ table, pair, path: [...table.path, ...pair.path] }))])
  // Everything at or below the entry, plus a value above it which may hold the entry.
  const server = items.filter(({ pair, path }) => under(path, SERVER) || (pair && under(SERVER, path) && pair.value.includes(NAME)))
  const plugins = new Set()
  const off = new Set()
  for (const { pair, path: [root, id, ...rest] } of items) {
    if (root !== 'plugins' || !PLUGIN.test(id ?? '') || rest.length > 1 || (rest.length && rest[0] !== 'enabled')) continue
    plugins.add(id)
    if (pair && (rest.length ? pair.value === 'false' : /\benabled\s*=\s*false\b/.test(pair.value))) off.add(id)
  }
  return { tables, server, plugins: [...plugins].filter(id => !off.has(id)) }
}

/**
 * Move the tool approvals of the 3.0 entry to the plugin, however they are written. Where the plugin already
 * has a table for the tool, its keys win and only missing ones are added. Throws instead of returning a
 * broken file or dropping a key.
 */
function moveApprovals(text, id) {
  const from = [...SERVER, 'tools']
  const to = ['plugins', id, ...from]
  const { tables } = codexConfig(text)
  const eol = text.includes('\r\n') ? '\r\n' : '\n'
  const edits = []
  const added = new Map() // table of the plugin → { path, existing, lines }
  let moved = 0
  const add = (path, key, rest) => {
    const name = JSON.stringify(path)
    const existing = tables.find(other => samePath(other.path, path))
    if (!added.has(name)) added.set(name, { path, existing, lines: [] })
    const clash = existing?.pairs.find(other => under(other.path, key) || under(key, other.path))
    if (clash && (!samePath(clash.path, key) ||
      (clash.value.trim() !== rest.trim() && (clash.value.trim().startsWith('{') || rest.trim().startsWith('{'))))) {
      throw new Error(`${tomlKey([...path, ...key])} is already defined`)
    }
    if (!clash) added.get(name).lines.push(tomlKey(key) + ' = ' + rest + eol)
  }
  for (const table of tables) {
    if (under(table.path, from)) {
      moved++
      const path = [...to, ...table.path.slice(from.length)]
      if (!tables.some(other => samePath(other.path, path))) {
        edits.push([table.nameStart, table.nameEnd, tomlKey(path)])
        continue
      }
      edits.push([table.start, table.end, ''])
      for (const pair of table.pairs) add(path, pair.path, pair.value)
      continue
    }
    // Keys such as tools."preview_page".approval_mode in the table of the entry, or of a parent.
    for (const pair of table.pairs) {
      const path = [...table.path, ...pair.path]
      if (!under(path, from)) continue
      moved++
      const lineStart = text.lastIndexOf('\n', pair.start - 1) + 1
      const newline = text.indexOf('\n', pair.end)
      const lineEnd = newline < 0 ? text.length : newline + 1
      edits.push([lineStart, lineEnd, ''])
      const rest = path.slice(from.length)
      // A key of one tool goes to the table of that tool. An inline table is a value of its parent.
      const at = rest.length > 1 ? [...to, rest[0]] : rest.length ? to : to.slice(0, -1)
      add(at, rest.length > 1 ? rest.slice(1) : rest.length ? rest : ['tools'], text.slice(pair.valueStart, lineEnd).trimEnd())
    }
  }
  let tail = ''
  for (const { path, existing, lines } of added.values()) {
    if (!lines.length) continue
    if (existing) edits.push([existing.end, existing.end, (text[existing.end - 1] === '\n' ? '' : eol) + lines.join('')])
    else tail += `${eol}[${tomlKey(path)}]${eol}${lines.join('')}`
  }
  // First, so that keys added to the last table still land above it.
  if (tail) edits.unshift([text.length, text.length, (!text || text.endsWith('\n') ? '' : eol) + tail])
  for (const [start, end, next] of edits.sort((a, b) => b[0] - a[0] || b[1] - a[1])) text = text.slice(0, start) + next + text.slice(end)
  readToml(text)
  return { text, moved }
}

/** The entry written by 3.0 has a command and arguments only. Tool approvals can move to the plugin. Anything else is the user's. */
function untouchedCodexEntry(entry, { server }) {
  return entry.args.length === 2 && server.some(({ pair, path }) => pair && samePath(path, [...SERVER, 'command'])) &&
    server.every(({ table, pair, path }) => {
      if (table.array || !under(path, SERVER)) return false
      const [key, ...rest] = path.slice(SERVER.length)
      if (key === undefined) return !pair
      return key === 'tools' || (!!pair && !rest.length && ['command', 'args'].includes(key))
    })
}

const ownsCodexEntry = ({ type, args }) => (!type || type === 'stdio') && Array.isArray(args) &&
  /(?:^|[\\/])bin[\\/]design-studio\.js$/.test(args[0]) && path.isAbsolute(args[0]) && args[1] === 'mcp'

const pluginSource = ({ bin }) => path.dirname(path.dirname(bin))
const pluginStage = ctx => path.join((ctx.paths ?? resolveStudioPaths({ mode: 'standalone', home: ctx.home, env: ctx.env })).rootDir, 'codex-plugin')

async function shipsCodexPlugin(ctx) {
  const files = [['.codex-plugin', 'plugin.json'], ['.codex-plugin', 'mcp.json'], ['.agents', 'plugins', 'marketplace.json']]
  const stats = await Promise.all(files.map(file => ctx.io.stat(path.join(pluginSource(ctx), ...file)).catch(() => undefined)))
  return stats.every(stat => stat?.isFile())
}

/**
 * Codex copies a plugin from its marketplace folder. Keep that folder outside
 * the npm prefix (it moves with version managers) and record the Node binary:
 * an app opened from the Dock may not have the shell's PATH.
 */
async function stageCodexPlugin(ctx, stage) {
  const { io, node } = ctx
  const source = pluginSource(ctx)
  const parent = path.dirname(stage)
  await io.mkdir(parent, { recursive: true, mode: 0o700 })
  const current = await maybe(() => io.lstat(stage))
  if (current && !current.isDirectory()) throw new Error(`Expected a directory at ${stage}`)
  const temp = await io.mkdtemp(path.join(parent, '.codex-plugin-'))
  const next = path.join(temp, 'next')
  const previous = path.join(temp, 'previous')
  const clean = () => io.rm(temp, { recursive: true, force: true })
  try {
    const { files = [] } = JSON.parse(await io.readFile(path.join(source, 'package.json'), 'utf8'))
    const entries = new Set(['package.json', 'LICENSE', ...files.map(file => file.includes('*') ? path.posix.dirname(file) : file)])
    for (const entry of entries) {
      if (await maybe(() => io.stat(path.join(source, entry)))) await io.cp(path.join(source, entry), path.join(next, entry), { recursive: true })
    }
    const file = path.join(next, '.codex-plugin', 'mcp.json')
    const config = JSON.parse(await io.readFile(file, 'utf8'))
    config.mcpServers[NAME].command = node
    await io.writeFile(file, encodeJson(config))
    if (current) await io.rename(stage, previous)
    await io.rename(next, stage)
  } catch (error) {
    if (!await maybe(() => io.lstat(stage)) && await maybe(() => io.lstat(previous))) await io.rename(previous, stage)
    await clean()
    throw error
  }
  return {
    commit: clean,
    async rollback() {
      await io.rm(stage, { recursive: true, force: true })
      if (current) await io.rename(previous, stage)
      await clean()
    },
  }
}

async function codexPluginState(ctx, stage, { configText = '', only = '' } = {}) {
  // An answer without its list is not an empty list: the state is unknown then.
  // Always scope `codex plugin list` with `--marketplace`: unscoped `plugin list`
  // fetches OpenAI's remote catalog over the network and can hang or exceed 5 MB.
  const run = async (args, name) => {
    const list = JSON.parse((await codexPlugin(ctx, ...args)).stdout)?.[name]
    if (!Array.isArray(list) || !list.every(record)) throw new Error(`codex plugin ${args.join(' ')} returned no valid ${name} list`)
    return list
  }
  const real = file => ctx.io.realpath(file).catch(() => path.resolve(file))
  const marketplaces = await run(['marketplace', 'list'], 'marketplaces')
  const market = marketplaces.find(entry => entry.name === NAME)
  const source = market?.marketplaceSource
  const names = new Set(only ? [only] : [NAME])
  if (!only) {
    for (const entry of marketplaces) if (typeof entry.name === 'string' && entry.name) names.add(entry.name)
    if (configText) {
      try {
        for (const table of codexConfig(configText).tables) {
          if (table.path.length === 2 && table.path[0] === 'plugins' && table.path[1].startsWith(NAME + '@')) {
            const marketName = table.path[1].slice(NAME.length + 1)
            if (marketName) names.add(marketName)
          }
        }
      } catch { /* unreadable config is handled separately when retiring 3.0 */ }
    }
  }
  const installed = []
  const seen = new Set()
  for (const name of names) {
    for (const entry of await run(['list', '--marketplace', name], 'installed')) {
      const key = entry.pluginId ?? `${entry.name}@${entry.marketplaceName}`
      if (seen.has(key)) continue
      seen.add(key)
      installed.push(entry)
    }
  }
  const own = installed.filter(entry => entry.name === NAME && entry.installed === true)
  return {
    plugin: own.find(entry => entry.enabled === true) ?? own[0],
    managed: own.find(entry => (entry.pluginId ?? `${entry.name}@${entry.marketplaceName}`) === PLUGIN_ID),
    market: source && { ...source, managed: source.sourceType === 'local' && await real(source.source) === await real(stage) },
  }
}

const reasonOf = error => error.killed || error.code === 'ETIMEDOUT' ? 'the command timed out'
  : error.stderr?.trim().split('\n')[0] || error.message

/**
 * The state, or undefined when this Codex has no plugin commands. Versions without them take "plugin" for a
 * prompt and complain about the next argument. Any other failure leaves the state unknown, which is not "none".
 */
async function readCodexPlugins(ctx, stage, opts) {
  try { return await codexPluginState(ctx, stage, opts) } catch (error) {
    if (error.code === 'ENOENT') throw error
    if (!error.killed && /(?:unrecognized|unknown|invalid) (?:sub)?command|unexpected argument|no such (?:sub)?command/i
      .test(error.stderr || error.message)) return undefined
    throw new Error(`Could not read the Codex plugins (${reasonOf(error)}). Run this command again.`, { cause: error })
  }
}

const codexPlugin = (ctx, ...args) => invoke({ ...ctx, timeout: 60_000 }, 'codex', ['plugin', ...args, '--json'], ctx.env, ctx.home)

/** Run a check or an edit on the text of config.toml. A file which cannot be understood keeps its 3.0 entry. */
function withConfig(config, action, run) {
  try { return run() } catch (error) {
    throw new Error(`Cannot ${action} in ${config}: ${error.message}. Nothing in that file was changed. Fix it, then run this command again.`, { cause: error })
  }
}

/** config.toml with the approvals moved. */
const retireable = (text, id, config) => withConfig(config, 'move the tool approvals', () => moveApprovals(text, id))

/** Move the approvals, then let Codex remove the entry. Both or neither: Codex refuses to start with a broken file. */
async function retireCodexEntry(ctx, config, id) {
  const { io } = ctx
  const before = await readFile(io, config)
  const { text, moved } = retireable(before.text, id, config)
  await replaceFile(io, config, before, text)
  try { await invoke(ctx, 'codex', ['mcp', 'remove', NAME], ctx.env, ctx.home) } catch (error) {
    const failure = `Could not remove the 3.0 MCP entry (${reasonOf(error)})`
    try {
      const current = await readFile(io, config)
      await replaceFile(io, config, current && { ...current, mode: before.mode }, before.text)
    } catch (problem) {
      throw new Error(`${failure}, and could not restore ${config}: ${problem.message}`, { cause: error })
    }
    throw new Error(`${failure}. ${config} is back to what it was. The plugin is installed, but the 3.0 entry still takes priority. Run this command again.`, { cause: error })
  }
  return moved
}

/** Returns the lines to report, or a reason to register directly when this Codex has no usable plugin support. */
async function installCodexPlugin(ctx, { config, skill }) {
  const { io } = ctx
  const stage = pluginStage(ctx)
  const lines = []
  const legacy = await codexEntry(ctx)
  const configText = (await readFile(io, config))?.text ?? ''
  const original = legacy ? configText : undefined
  if (legacy) {
    if (!ownsCodexEntry(legacy)) checkRegistration(legacy, ctx, config)
    if (!untouchedCodexEntry(legacy, withConfig(config, 'check the 3.0 MCP entry', () => codexConfig(original)))) {
      return { lines: [`Kept your customized ${NAME} entry in ${config} and made no other changes. It takes priority over the plugin.`,
        `To switch to the native plugin, run codex mcp remove ${NAME}, then run this command again.`] }
    }
  }

  const state = await readCodexPlugins(ctx, stage, { configText })
  if (!state) return { fallback: 'This Codex version does not support plugins, so the MCP server and skill were registered directly.' }
  const { plugin, market } = state
  const id = plugin?.pluginId ?? PLUGIN_ID
  // The 3.0 entry stays while it is the only thing that works. Without one there is nothing to use, and that is no success.
  const unusable = advice => {
    if (!legacy) throw new Error(advice)
    return { unfinished: true, lines: [...lines, advice, `Kept the 3.0 MCP entry in ${config}.`] }
  }
  const turnedOff = (hint = '') => unusable(`The Codex plugin ${id} is installed but turned off. Turn it on in Codex, or set enabled = true under [plugins."${id}"] in ${config}, then run this command again. ${hint}`.trimEnd())
  const external = plugin && (plugin.marketplaceName !== NAME || market?.sourceType !== 'local')
  if (external && plugin.enabled !== true) {
    return turnedOff(`Update it with codex plugin marketplace upgrade ${plugin.marketplaceName} if it is out of date.`)
  }
  // Find out now, before the plugin is there, whether the approvals can be moved.
  if (legacy) retireable(original, id, config)
  if (external) {
    lines.push(`Codex already has the plugin ${plugin.pluginId} ${plugin.version ?? ''}`.trimEnd() + `. Update it with codex plugin marketplace upgrade ${plugin.marketplaceName}.`)
  } else {
    let added = false
    const staged = await stageCodexPlugin(ctx, stage)
    try {
      if (market && !market.managed) {
        if (market.sourceType !== 'local') throw new Error(`Codex already uses a ${NAME} marketplace from ${market.source}`)
        await codexPlugin(ctx, 'marketplace', 'remove', NAME)
      }
      await codexPlugin(ctx, 'marketplace', 'add', stage)
      added = !market?.managed
      await codexPlugin(ctx, 'add', PLUGIN_ID)
    } catch (error) {
      if (added) await codexPlugin(ctx, 'marketplace', 'remove', NAME).catch(() => {})
      if (market && !market.managed && market.sourceType === 'local') await codexPlugin(ctx, 'marketplace', 'add', market.source).catch(() => {})
      await staged.rollback()
      const reason = reasonOf(error)
      // A direct entry would hide the plugin which is already there.
      if (plugin) throw new Error(`Could not update the Codex plugin: ${reason}`, { cause: error })
      return { fallback: `Codex could not add the plugin (${reason}), so the MCP server and skill were registered directly.` }
    }
    await staged.commit()
    // Codex said yes. Ask what it really has now, before the working entry goes.
    const { managed } = await readCodexPlugins(ctx, stage, { only: NAME }) ?? {}
    if (!managed) return unusable(`Codex accepted the plugin ${PLUGIN_ID} but does not list it as installed. Check codex plugin list, then run this command again.`)
    lines.push(`Installed the Codex plugin ${PLUGIN_ID} from ${stage}`)
    if (managed.enabled !== true) return turnedOff()
  }

  // The plugin works from here on. Only now retire what 3.0 registered.
  if (legacy) {
    const moved = await retireCodexEntry(ctx, config, id)
    lines.push(`Removed the 3.0 MCP entry from ${config}${moved ? ' and moved its tool approvals to the plugin' : ''}`)
  }
  try {
    const previous = await verifySkill(io, skill)
    if (previous) {
      await removeSkill(io, skill, previous)
      lines.push(`Removed the 3.0 skill at ${skill}. The plugin includes its own.`)
    }
  } catch {
    lines.push(`Kept your own ui-design skill at ${skill}. It stays active next to the plugin's skill.`)
  }
  return { lines }
}

async function removeCodexPlugin(ctx, config) {
  const stage = pluginStage(ctx)
  const configText = config ? (await readFile(ctx.io, config))?.text ?? '' : ''
  const state = await readCodexPlugins(ctx, stage, { configText })
  if (!state) return []
  const { plugin, market } = state
  if (!market?.managed) {
    return plugin ? [`Kept the plugin ${plugin.pluginId}, which was not installed by this command. Remove it with codex plugin remove ${plugin.pluginId}.`] : []
  }
  if (plugin?.marketplaceName === NAME) await codexPlugin(ctx, 'remove', PLUGIN_ID)
  await codexPlugin(ctx, 'marketplace', 'remove', NAME)
  await ctx.io.rm(stage, { recursive: true, force: true })
  return [`Removed the Codex plugin ${PLUGIN_ID} and ${stage}`]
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
    case 'cursor': {
      const dir = path.join(project ? cwd : home, '.cursor')
      return { config: path.join(dir, 'mcp.json'), ...(!project && { plugin: path.join(dir, 'plugins', 'local', NAME) }) }
    }
    case 'opencode': {
      const dir = project ? cwd : path.join(configHome, 'opencode')
      return { config: path.join(dir, 'opencode.json'), configRoot: configHome, ...(!project && { skill: path.join(dir, 'skills', SKILL) }) }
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
      return { config: path.join(dir, 'mcp_config.json'), skill: path.join(dir, 'skills', SKILL),
        ...(!project && { plugin: path.join(dir, 'plugins', NAME) }) }
    }
    default: throw new Error(`Unsupported installation target: ${target}`)
  }
}

const NATIVE_MANIFESTS = {
  cursor: ['.cursor-plugin/plugin.json'],
  antigravity: ['plugin.json', 'mcp_config.json'],
  grok: ['plugin.json', '.grok-plugin/marketplace.json'],
}
const mcpManifests = ['plugin.json', '.cursor-plugin/plugin.json', 'mcp_config.json', '.codex-plugin/mcp.json']
const studioRoot = ctx => (ctx.paths ?? resolveStudioPaths({ mode: 'standalone', home: ctx.home, env: ctx.env })).rootDir

async function verifyPlugin(io, dest, host) {
  const stat = await maybe(() => io.lstat(dest))
  if (!stat) return false
  const marker = stat.isDirectory() ? await readManagedMarker(io, dest) : {}
  if (marker.owner !== NAME || marker.host !== host || !Array.isArray(marker.files)) {
    throw new LocalChanges(`A plugin from another installer already exists at ${dest}.`)
  }
  if (JSON.stringify(await listManagedFiles(io, dest, 'plugin')) !== JSON.stringify(marker.files)) {
    throw new LocalChanges(`The installed plugin contains your changes at ${dest}.`)
  }
  return JSON.stringify(marker)
}

async function verifyOrKeep(check, label, lines) {
  try { return await check() } catch (error) {
    if (!(error instanceof LocalChanges)) throw error
    lines.push(`Kept ${label}. ${error.message}`)
    return false
  }
}

/**
 * Antigravity loads every folder in skills/ whatever the manifest says, and shows an error in the chat for the
 * DSH skill, which has no frontmatter. Put the plugin skill there and keep the full guide next to it.
 */
async function antigravitySkill(io, dest) {
  const dir = path.join(dest, 'skills', SKILL)
  const entry = path.join(dir, 'SKILL.md')
  const plugin = (await readFile(io, path.join(dest, 'plugin-skills', SKILL, 'SKILL.md')))?.text
  if (!plugin || !await readFile(io, entry)) throw new Error(`The Design Studio package is missing its ${SKILL} skill.`)
  await io.rename(entry, path.join(dir, 'GUIDE.md'))
  await io.writeFile(entry, plugin.replaceAll(`../../skills/${SKILL}/SKILL.md`, 'GUIDE.md').replaceAll(`../../skills/${SKILL}/references/`, 'references/')
    .replaceAll(`../../skills/${SKILL}/`, ''), { flag: 'wx' })
  await io.rm(path.join(dest, 'plugin-skills'), { recursive: true })
  const manifest = path.join(dest, 'plugin.json')
  const { snapshot, value } = await readJson(io, manifest)
  value.skills = './skills/'
  await replaceFile(io, manifest, snapshot, encodeJson(value))
}

async function copyPluginFiles(ctx, host, dest) {
  const { io, node } = ctx
  const source = pluginSource(ctx)
  const { value: { files } } = await readJson(io, path.join(source, 'package.json'))
  if (!Array.isArray(files)) throw new Error('The Design Studio package is missing its files list.')
  const entries = new Set()
  async function expand(dir, relative, [segment, ...rest]) {
    if (!segment) {
      entries.add(relative)
      return
    }
    const stat = await maybe(() => io.lstat(dir))
    if (!stat) return
    if (!stat.isDirectory()) throw new Error(`Expected a real plugin source directory: ${dir}`)
    const pattern = segment.includes('*') && new RegExp('^' + segment.split('*')
      .map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*') + '$')
    const names = pattern ? (await io.readdir(dir)).filter(name => pattern.test(name)) : [segment]
    for (const name of names) await expand(path.join(dir, name), path.join(relative, name), rest)
  }
  for (const entry of ['package.json', 'LICENSE', ...files]) {
    if (typeof entry !== 'string' || entry.split('/').some(part => !part || part === '..' || part === '.' || part.includes('\\')) ||
      /^[a-z]:/i.test(entry)) throw new Error(`Unsafe entry in the Design Studio package files list: ${entry}`)
    await expand(source, '', entry.split('/'))
  }
  for (const entry of entries) {
    const file = path.join(source, entry)
    const stat = await maybe(() => io.lstat(file))
    if (!stat) continue
    if (!stat.isDirectory() && !stat.isFile()) throw new Error(`Unsupported plugin source file: ${file}`)
    await io.cp(file, path.join(dest, entry), { recursive: true })
  }
  if (host === 'antigravity') await antigravitySkill(io, dest)
  for (const manifest of NATIVE_MANIFESTS[host]) {
    if (!await readFile(io, path.join(dest, manifest))) throw new Error(`The Design Studio package is missing ${manifest}.`)
  }
  for (const manifest of mcpManifests) {
    const file = path.join(dest, manifest)
    const { snapshot, value } = await readJson(io, file)
    const registration = value.mcpServers?.[NAME]
    if (record(registration) && typeof registration.command === 'string') {
      registration.command = node
      await replaceFile(io, file, snapshot, encodeJson(value))
    }
  }
  const marker = { owner: NAME, host, files: await listManagedFiles(io, dest, 'plugin') }
  await io.writeFile(path.join(dest, MARKER), encodeJson(marker), { flag: 'wx', mode: 0o600 })
  return JSON.stringify(marker)
}

// Keep the previous directory until the registration and legacy config edits succeed.
async function swapManagedDirectory(io, dest, previous, verify, prepare) {
  const parent = path.dirname(dest)
  await io.mkdir(parent, { recursive: true, mode: 0o700 })
  const temp = await io.mkdtemp(path.join(parent, '.design-studio-'))
  const backup = path.join(temp, 'previous')
  const next = path.join(temp, 'next')
  const clean = () => io.rm(temp, { recursive: true, force: true })
  const changed = () => new Error(`Managed directory changed during installation: ${dest}`)
  let moved = false
  let installed = false
  let snapshot = false
  const rollback = async () => {
    if (installed) {
      if (await verify(io, dest) !== snapshot) throw new Error(`Managed directory changed during installation. Backup directory: ${temp}`)
      await io.rename(dest, next)
    }
    if (moved) {
      if (await maybe(() => io.lstat(dest))) throw new Error(`Managed directory changed during installation. Previous copy saved at ${backup}`)
      await io.rename(backup, dest)
    }
    await clean()
  }
  try {
    if (prepare) snapshot = await prepare(next)
    if (await verify(io, dest) !== previous) throw changed()
    if (snapshot === previous) {
      await clean()
      return
    }
    if (previous) {
      await io.rename(dest, backup)
      moved = true
      if (await verify(io, backup) !== previous) throw changed()
    }
    if (prepare) {
      if (await maybe(() => io.lstat(dest))) throw changed()
      await io.rename(next, dest)
      installed = true
    }
    return { commit: clean, rollback }
  } catch (error) {
    await rollback()
    throw error
  }
}

function stageHostPlugin(ctx, host, dest, previous, verify) {
  const relative = path.relative(pluginSource(ctx), dest)
  if (relative && !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep)) {
    throw new Error(`The plugin destination is inside the Design Studio package: ${dest}`)
  }
  return swapManagedDirectory(ctx.io, dest, previous, verify, next => copyPluginFiles(ctx, host, next))
}

async function legacyJsonEdit(ctx, host, config, lines) {
  const { io, registration } = ctx
  let snapshot, value, servers
  try {
    ({ snapshot, value } = await readJson(io, config))
    servers = configObject(value.mcpServers, 'mcpServers', config)
  } catch (error) {
    if (error.code) throw error
    lines.push(`Kept the legacy MCP configuration at ${config}. ${error.message}`)
    return
  }
  if (!Object.hasOwn(servers, NAME)) return
  const entry = servers[NAME]
  // The old format has no ownership marker. Keep any field the installer did not write. Version managers move
  // both Node and the package on an upgrade, so an older path of either is still ours.
  const untouched = record(entry) && Object.keys(entry).every(key => key === 'command' || key === 'args') &&
    typeof entry.command === 'string' && (sameRegistration(entry, registration) || ownsCodexEntry(entry)) && entry.args.length === 2 &&
    (entry.command === registration.command || isNodePath(entry.command))
  if (!untouched) {
    lines.push(`Kept the MCP entry in ${config} because it differs from the installer registration. It may duplicate the plugin.`)
    return
  }
  delete servers[NAME]
  if (host !== 'cursor' && empty(servers)) delete value.mcpServers
  const next = encodeJson(value)
  return async () => {
    await replaceFile(io, config, snapshot, next)
    return { async rollback() {
      const current = await readFile(io, config)
      if (current?.text !== next) throw new Error(`Configuration changed during installation: ${config}`)
      await replaceFile(io, config, current, snapshot.text)
    } }
  }
}

const grokRoot = ctx => ctx.env.GROK_HOME ? path.resolve(ctx.cwd, ctx.env.GROK_HOME) : path.join(ctx.home, '.grok')
const grokStage = ctx => path.resolve(ctx.cwd, studioRoot(ctx), 'grok-plugin')
const grokRegistry = ctx => path.join(grokRoot(ctx), 'installed-plugins', 'registry.json')

async function hasGrok(ctx) {
  if ((ctx.deps.platform ?? process.platform) === 'win32') return !!await findWindowsCommand(ctx.io, 'grok', ctx.env)
  if (!pathEnv(ctx.env)) return false
  for (const dir of pathEnv(ctx.env).split(':')) {
    const file = path.resolve(ctx.cwd, dir, 'grok')
    if (await ctx.io.access(file, constants.X_OK).then(() => true, () => false) &&
      (await maybe(() => ctx.io.stat(file)))?.isFile()) return true
  }
  return false
}

async function grokPlugins(ctx) {
  const file = grokRegistry(ctx)
  const { snapshot, value } = await readJson(ctx.io, file)
  if (!snapshot) return []
  if (!record(value.repos) || Object.values(value.repos).some(repo => !record(repo?.plugins))) {
    throw new Error(`Cannot read the Grok plugin registry at ${file}.`)
  }
  return Object.values(value.repos).filter(repo => Object.hasOwn(repo.plugins, NAME))
}

async function ownsGrokRegistration(ctx, plugin, dest) {
  const { io } = ctx
  const store = path.dirname(grokRegistry(ctx))
  if (plugin?.kind?.type !== 'Local' || typeof plugin.kind.source_path !== 'string' ||
    typeof plugin.path !== 'string' || !path.isAbsolute(plugin.kind.source_path) ||
    !path.isAbsolute(plugin.path) || Object.keys(plugin.plugins).length !== 1) return false
  const sameParent = async (left, right) => {
    if (path.resolve(left) === path.resolve(right)) return true
    const real = await maybe(() => io.realpath(left))
    return !!real && real === await maybe(() => io.realpath(right))
  }
  return await sameParent(path.dirname(plugin.path), store) &&
    path.basename(plugin.kind.source_path) === path.basename(dest) &&
    await sameParent(path.dirname(plugin.kind.source_path), path.dirname(dest))
}

async function desktopPluginPlan(ctx, host, remove) {
  const { io, dryRun } = ctx
  const { plugin: dest, ...legacy } = hostPaths(ctx, host)
  await checkConfigDirectories(io, ctx.home, undefined, { ...legacy, dest }, 'user')
  const lines = []
  if (dryRun) {
    lines.push(
      `${remove ? 'Remove the managed plugin from' : 'Copy the managed plugin with the absolute Node.js path to'} ${dest}`,
      `Remove the unmodified legacy MCP entry from ${legacy.config}, if present`,
    )
    if (legacy.skill) lines.push(`Remove the unchanged managed skill at ${legacy.skill}, if present`)
    return { lines }
  }
  const verify = (io, file) => verifyPlugin(io, file, host)
  const previous = remove ? await verifyOrKeep(() => verify(io, dest), `the plugin at ${dest}`, lines) : await verify(io, dest)
  const skill = legacy.skill && await verifyOrKeep(() => verifySkill(io, legacy.skill), `the legacy skill at ${legacy.skill}`, lines)
  const editMcp = await legacyJsonEdit(ctx, host, legacy.config, lines)
  return { lines, async apply(edit) {
    if (!remove) {
      const staged = await stageHostPlugin(ctx, host, dest, previous, verify)
      await edit(staged)
      lines.push(staged ? `Installed the managed plugin at ${dest}` : `The managed plugin is up to date at ${dest}`)
    } else if (previous) {
      await edit(swapManagedDirectory(io, dest, previous, verify))
      lines.push(`Removed the managed plugin at ${dest}`)
    }
    if (editMcp) {
      await edit(editMcp())
      lines.push(`Removed the unmodified legacy MCP entry from ${legacy.config}`)
    }
    if (skill) {
      await edit(swapManagedDirectory(io, legacy.skill, skill, verifySkill))
      lines.push(`Removed the unchanged managed skill at ${legacy.skill}`)
    }
  } }
}

async function grokPluginPlan(ctx, remove, cli) {
  const { io, dryRun } = ctx
  const dest = grokStage(ctx)
  const registry = grokRegistry(ctx)
  await checkConfigDirectories(io, ctx.home, grokRoot(ctx), { registry }, 'user')
  await checkConfigDirectories(io, ctx.home, studioRoot(ctx), { dest }, 'user')
  const install = ['plugin', 'install', dest, '--trust']
  const uninstall = ['plugin', 'uninstall', NAME, '--confirm']
  const command = args => ['grok', ...args].map(shellWord).join(' ')
  if (dryRun) {
    const cleanup = cli ? `If registered by this installer: ${command(uninstall)}`
      : 'If the managed terminal plugin is still registered, put grok on PATH to remove it.'
    return { lines: remove ? [`Remove the unchanged managed stage at ${dest}`, cleanup]
      : [`Prepare the Grok Build terminal plugin with the absolute Node.js path at ${dest}`,
        `If its installed copy needs replacing: ${command(uninstall)}`,
        `If absent or replaced: ${command(install)}`] }
  }

  const lines = []
  const verify = (io, file) => verifyPlugin(io, file, 'grok')
  const inspect = () => grokPlugins(ctx)
  const plugins = await inspect()
  const installed = plugins[0]?.path
  if (plugins.length && (plugins.length !== 1 || !await ownsGrokRegistration(ctx, plugins[0], dest))) {
    if (remove) return { lines: ['Kept the Grok Build terminal plugin because its registration is outside the managed stage.'] }
    throw new Error('A Grok Build terminal plugin from another installer is already registered.')
  }
  const readOwned = (file, label) => remove ? verifyOrKeep(() => verify(io, file), label, lines) : verify(io, file)
  const previous = await readOwned(dest, `the Grok Build terminal plugin at ${dest}`)
  const installedBefore = installed && await readOwned(installed, `the Grok Build terminal plugin at ${installed}`)
  if (lines.length) return { lines }
  if (installed && !installedBefore) {
    if (remove) return { lines: ['Kept the Grok Build terminal plugin because its installed copy is missing.'] }
    throw new Error('The registered Grok Build terminal plugin is missing its installed copy. Resolve it in Grok Build before reinstalling.')
  }
  if (remove && installed && !cli) return { lines: ['Kept the Grok Build terminal plugin because grok is missing from PATH.'] }
  const call = args => invoke(ctx, 'grok', args, { ...ctx.env, HOME: ctx.home, GROK_HOME: grokRoot(ctx) })
  const unchanged = async () => {
    if (JSON.stringify(await inspect()) !== JSON.stringify(plugins) ||
      (installed && await verify(io, installed) !== installedBefore)) {
      throw new Error('The Grok Build terminal plugin changed during installation. Retry the command.')
    }
  }
  async function restoreRegistration() {
    if ((await inspect()).length) return
    if (await verify(io, dest) !== installedBefore) {
      throw new Error(`Could not restore the Grok Build terminal registration from ${dest}.`)
    }
    await call(install)
  }
  return { lines, async apply(edit) {
    if (remove) {
      if (installed && previous === installedBefore) await edit({ rollback: restoreRegistration })
      if (previous) await edit(swapManagedDirectory(io, dest, previous, verify))
      await unchanged()
      if (installed) {
        await call(uninstall)
        if ((await inspect()).length) throw new Error('Grok did not remove the terminal plugin.')
        lines.push(command(uninstall))
      }
      if (previous) lines.push(`Removed the managed stage at ${dest}`)
      return
    }
    // Grok copies local plugins. Its update command does not refresh the copy.
    let replacing = false
    await edit({ async rollback() {
      if (replacing) await restoreRegistration()
    } })
    await edit(stageHostPlugin(ctx, 'grok', dest, previous, verify))
    const next = await verify(io, dest)
    await unchanged()
    if (installedBefore === next) {
      lines.push(`The Grok Build terminal plugin is up to date at ${installed}`)
      return
    }
    if (installed) {
      if (!previous || installedBefore !== previous) {
        throw new Error('The Grok Build terminal plugin and its stage differ. Uninstall the managed copy before reinstalling.')
      }
      replacing = true
      await call(uninstall)
      if ((await inspect()).length) throw new Error('Grok did not remove the previous terminal plugin.')
      lines.push(command(uninstall))
    }
    async function installedCopy() {
      const current = await inspect()
      if (!current.length) return false
      if (current.length !== 1 || !await ownsGrokRegistration(ctx, current[0], dest) ||
        await verify(io, current[0].path) !== next) {
        throw new Error('The Grok Build terminal registration changed during installation.')
      }
      return true
    }
    // Whatever Grok registered from our stage in this run goes, finished or not.
    await edit({ async rollback() {
      const current = await inspect()
      if (current.length === 1 && await ownsGrokRegistration(ctx, current[0], dest)) await call(uninstall)
    } })
    await call(install)
    if (!await installedCopy()) throw new Error('Grok did not register the terminal plugin.')
    lines.push(command(install))
  } }
}

async function manageNativeHost(ctx, target, remove) {
  const { io, scope, dryRun, home } = ctx
  const action = remove ? 'uninstall' : 'install'
  const cursor = hostPaths({ ...ctx, scope: 'user' }, 'cursor')
  const plans = []
  let places // Where Grok Build is on this computer.
  if (target === 'grok') {
    if (scope !== 'user') throw new Error('Grok Build plugins only support user scope. Use --scope user.')
    const cli = await hasGrok(ctx)
    const desktopRoot = await maybe(() => io.lstat(path.dirname(cursor.config)))
    const desktop = desktopRoot?.isDirectory()
    if (!remove && !cli && !desktop) throw new Error('Could not find Grok Build. The grok CLI is missing from PATH and the desktop configuration directory is absent.')
    places = [desktop && 'desktop', cli && 'terminal'].filter(Boolean)
    // Check both variants before writing. Do the external command after the local copy.
    if (cli || remove) plans.push(await grokPluginPlan(ctx, remove, cli))
    if (desktop) plans.push(await desktopPluginPlan(ctx, 'cursor', remove))
    else if (desktopRoot) plans.push({ lines: [`Skipped the Grok Build desktop configuration because it is not a real directory: ${path.dirname(cursor.config)}`] })
  } else {
    if (target === 'cursor' && !remove) {
      await checkConfigDirectories(io, home, undefined, { config: cursor.config }, 'user')
      if (!(await maybe(() => io.lstat(path.dirname(cursor.config))))) throw new Error('Could not find the Grok Build desktop configuration directory.')
    }
    plans.push(await desktopPluginPlan(ctx, target, remove))
  }
  const edits = []
  const edit = async pending => {
    const applied = await pending
    if (applied) edits.push(applied)
  }
  if (!dryRun) {
    try {
      for (const plan of [...plans].reverse()) await plan.apply?.(edit)
    } catch (error) {
      const failures = []
      for (const applied of edits.reverse()) {
        try { await applied.rollback() } catch (failure) { failures.push(failure.message) }
      }
      if (failures.length) throw new Error(`${error.message}\n${failures.join('\n')}`, { cause: error })
      throw error
    }
    for (const applied of edits) await applied.commit?.()
  }
  const plan = plans.flatMap(item => item.lines)
  // The canvases in the panel of the desktop app are files outside of this package.
  // They go with the desktop plugin. One which stays because the user changed it still needs them.
  if (remove && target !== 'antigravity' && ctx.paths && (dryRun || !await maybe(() => io.lstat(cursor.plugin)))) {
    for (const { file, kept } of removeNativeCanvases(ctx.paths, { dryRun })) plan.push(`Remove ${file}`, ...kept ? [`Keep ${kept}, which holds a message nobody received yet`] : [])
  }
  if (!plan.length) plan.push('No managed plugin is registered.')
  return { target, scope, dryRun, action, plan, ...(places && { places }),
    text: `${dryRun ? `Dry run for ${target} (${scope})` : `${target} ${action} complete (${scope})`}\n${plan.join('\n')}` }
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

async function manage(target, opts, remove, direct = false) {
  const ctx = settings(opts)
  const { io, dryRun, scope, withHook, registration } = ctx
  if (withHook && target !== 'claude') throw new Error('--with-hook is available for Claude only')
  if (target === 'grok' || (scope === 'user' && ['cursor', 'antigravity'].includes(target))) {
    return manageNativeHost(ctx, target, remove)
  }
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
  // Plugins are registered per user. Project scope keeps its own config.toml.
  const native = !direct && target === 'codex' && scope === 'user' && await shipsCodexPlugin(ctx)
  const command = target === 'claude' || target === 'codex' ? [target, ...commandArgs(ctx, target, remove)] : undefined
  const plan = [command ? command.map(shellWord).join(' ') : `${remove ? 'Remove' : 'Merge'} ${NAME} in ${locations.config}`]
  if (target === 'codex' && scope === 'project') plan.push(`Apply Codex's MCP edit to ${locations.config}`)
  if (locations.skill) plan.push(`${remove ? 'Remove' : 'Install'} managed skill at ${locations.skill}`)
  if (locations.hook && (remove || withHook)) plan.push(`${remove ? 'Remove' : 'Merge'} managed UserPromptSubmit hook in ${locations.hook}`)
  const result = { target, scope, dryRun, action, plan, ...(command && { command }),
    text: `${dryRun ? `Dry run for ${target} (${scope})` : `${target} ${action} complete (${scope})`}\n${plan.join('\n')}` }
  const report = (lines, outcome = 'complete') => ({ ...result, plan: lines, text: `${target} ${action} ${outcome} (${scope})\n${lines.join('\n')}` })
  if (native) {
    const steps = remove ? [['plugin', 'remove', PLUGIN_ID], ['plugin', 'marketplace', 'remove', NAME]]
      : [['plugin', 'marketplace', 'add', pluginStage(ctx)], ['plugin', 'add', PLUGIN_ID]]
    const pluginPlan = steps.map(args => ['codex', ...args].map(shellWord).join(' '))
    if (dryRun) {
      const lines = remove ? ['If the plugin was installed by this command:', ...pluginPlan, 'Then remove a direct registration, if there is one:', ...plan]
        : [`Prepare the Codex plugin in ${pluginStage(ctx)}`, ...pluginPlan,
          `Remove the unmodified 3.0 MCP entry from ${locations.config} and the managed skill at ${locations.skill}, if present`,
          'If this Codex version has no plugin support, register directly instead:', ...plan]
      return { ...result, command: ['codex', ...steps.at(-1)], plan: lines, text: `Dry run for ${target} (${scope})\n${lines.join('\n')}` }
    }
  }
  if (dryRun) return result

  // Check every owned path before touching any host configuration.
  await checkConfigDirectories(io, scope === 'project' ? ctx.cwd : ctx.home, configRoot, locations, scope)
  const notes = []
  if (native && !remove) {
    const { lines, fallback, unfinished } = await installCodexPlugin(ctx, locations)
    if (lines) return { ...report(lines, unfinished ? 'not finished' : undefined), ...(unfinished && { unfinished }) }
    notes.push(fallback)
  }
  if (native && remove) {
    const lines = await removeCodexPlugin(ctx, locations.config)
    if (lines.length) {
      // Files the user edited stay in place without undoing the plugin removal.
      // A command or a disk that failed is another matter: the entry may still be there.
      try { await manage(target, opts, true, true) } catch (error) {
        if (error.killed || error.code !== undefined || error.stderr !== undefined || error instanceof SyntaxError) {
          throw new Error(`${lines.join('\n')}\nCould not remove the direct registration (${reasonOf(error)}). Run this command again.`, { cause: error })
        }
        lines.push(error.message)
      }
      return report(lines)
    }
  }
  const verify = () => verifySkill(io, locations.skill)
  const retireOpenCodeSkill = remove && target === 'opencode' && !!locations.skill
  const previous = locations.skill && (retireOpenCodeSkill
    ? await verifyOrKeep(verify, `the skill at ${locations.skill}`, notes) : await verify())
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
    const editedOpenCode = retireOpenCodeSkill && entry !== undefined &&
      (!sameRegistration(transport, registration) || (transport.command !== ctx.node && !isNodePath(transport.command)) ||
        Object.keys(entry).some(key => key !== 'type' && key !== 'command'))
    const exists = editedOpenCode ? false : checkRegistration(transport, ctx, config)
    if (editedOpenCode) notes.push(`Kept the MCP entry in ${config} because it differs from the installer registration.`)
    else if (exists && !remove && transport.command !== ctx.node) {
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
    if (retireOpenCodeSkill && previous) skillEdit = await swapManagedDirectory(io, locations.skill, previous, verifySkill)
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
  if (remove && previous && !retireOpenCodeSkill) await removeSkill(io, locations.skill, previous, sharedHost)
  // Without the plugin only the tools are there, not the entry in the sidebar.
  return { ...notes.length ? report([...notes, ...plan]) : result, toolsOnly: true }
}

// Whoever runs the installer, often an AI on the user's behalf, has to say where the canvas is now.
const WINDOW = 'Reload the tool and start a new conversation. The canvas opens in its own window: npx -y dsh-design-studio@latest ui'
const DESKTOP = 'Grok Build desktop: open a project in the Agents Window, then open Design Studio under Canvas in the side panel. It shows the design of that project. In a new project, ask the AI once to open Design Studio. Restart Grok Build if it is not there yet.'
const NEXT = {
  codex: 'Codex app: open the Plugins page once, or restart Codex. Design Studio is then in the sidebar, under More.',
  antigravity: 'Antigravity: in the side panel of a conversation, choose + → Plugins → Design Studio. It is in the sidebar too. Restart Antigravity if it is not there yet.',
  cursor: DESKTOP,
  claude: WINDOW,
  opencode: WINDOW,
  windsurf: WINDOW,
  vscode: 'VS Code: reload the window and start a new chat. The canvas appears in the chat when AI shows a design.',
}

export async function installTarget(target, opts) {
  const { toolsOnly, places, ...result } = await manage(target, opts, false)
  const next = result.dryRun || result.unfinished ? undefined
    : places ? places.map(place => (place === 'desktop' ? DESKTOP : `Grok Build TUI: ${WINDOW}`)).join('\n')
      : toolsOnly && ['codex', 'antigravity', 'cursor'].includes(target) ? WINDOW : NEXT[target]
  return next ? { ...result, next, text: `${result.text}\n\nTell the user how to open it:\n${next}` } : result
}
export async function uninstallTarget(target, opts) {
  const { toolsOnly, places, ...result } = await manage(target, opts, true)
  return result
}

async function findOnPath(io, value, name) {
  for (const dir of String(value ?? '').split(':')) {
    if (!path.isAbsolute(dir)) continue
    const file = path.join(dir, name)
    if (await io.access(file, constants.X_OK).then(() => true, () => false)) return file
  }
}

/** Which Node a Codex app opened from the Dock will use for the plugin. */
async function checkDesktopNode(ctx, plugins) {
  const { io, node, exec, env } = ctx
  const fix = 'Run design-studio install codex to save the absolute path.'
  const cache = path.join(path.dirname(hostPaths(ctx, 'codex').config), 'plugins', 'cache')
  for (const id of plugins) {
    const dir = path.join(cache, id.slice(NAME.length + 1), NAME)
    const versions = await Promise.all((await io.readdir(dir).catch(() => [])).map(async version => {
      const file = path.join(dir, version, '.codex-plugin', 'mcp.json')
      const stat = await io.stat(file).catch(() => undefined)
      return stat && { file, time: stat.mtimeMs }
    }))
    const latest = versions.filter(Boolean).sort((a, b) => b.time - a.time)[0]
    if (!latest) continue
    const command = JSON.parse(await io.readFile(latest.file, 'utf8')).mcpServers?.[NAME]?.command
    if (!path.isAbsolute(command ?? '')) continue
    if (await io.access(command, constants.X_OK).then(() => true, () => false)) return `${command} (saved in the Codex plugin)`
    throw new Error(`The Codex plugin uses ${command}, which no longer exists. ${fix}`)
  }
  if ((ctx.deps.platform ?? process.platform) !== 'darwin') return `${node} (used by design-studio install)`
  const ask = (command, args) => exec(command, args, { env, timeout: 3000 }).then(({ stdout }) => String(stdout ?? '').trim(), () => '')
  const system = await ask('launchctl', ['getenv', 'PATH']) || '/usr/bin:/bin:/usr/sbin:/sbin'
  const direct = await findOnPath(io, system, 'node')
  if (direct) return `${direct} (visible to apps opened from the Dock)`
  const shell = (await ask(env.SHELL || '/bin/zsh', ['-lc', 'command -v node'])).split('\n').at(-1)
  if (path.isAbsolute(shell)) return `${shell} (from the login shell). Apps that skip the login shell need the absolute path. ${fix}`
  throw new Error(`Apps opened from the Dock cannot find Node.js. This command uses ${node}. ${fix}`)
}

async function checkDuplicates(ctx, tables, codexSkill) {
  const { io } = ctx
  const found = []
  const problems = []
  if (tables.plugins.length) found.push(`Codex plugin ${tables.plugins.join(', ')}`)
  if (tables.server.length) found.push('Codex MCP entry')
  if (tables.plugins.length > 1) problems.push(`Codex has ${tables.plugins.length} Design Studio plugins. Remove one with codex plugin remove <plugin>.`)
  if (tables.plugins.length && tables.server.length) problems.push('Codex has both the plugin and a direct MCP entry, and the entry hides the plugin. Run design-studio install codex.')
  else if (tables.plugins.length && codexSkill) problems.push('Codex has both the plugin and the 3.0 ui-design skill. Run design-studio install codex.')
  const claude = hostPaths(ctx, 'claude')
  const { value: claudeSettings } = await readJson(io, claude.hook)
  const claudePlugin = Object.entries(claudeSettings.enabledPlugins ?? {}).some(([id, enabled]) => id.startsWith(NAME + '@') && enabled)
  const claudeEntries = await Promise.all([claude.config, path.join(ctx.cwd, '.mcp.json')].map(async file =>
    !!(await readJson(io, file)).value.mcpServers?.[NAME]))
  if (claudePlugin) found.push('Claude Code plugin')
  if (claudeEntries.some(Boolean)) found.push('Claude Code MCP entry')
  if (claudePlugin && claudeEntries.some(Boolean)) {
    problems.push(`Claude Code has both the plugin and a direct MCP entry. Run design-studio uninstall claude${claudeEntries[0] ? '' : ' --scope project'}.`)
  }

  const user = { ...ctx, scope: 'user' }
  const project = { ...ctx, scope: 'project' }
  async function entries(target, entry) {
    return Promise.all([user, project].map(async scope => {
      const { config, configRoot } = hostPaths(scope, target)
      await checkConfigDirectories(io, scope.scope === 'project' ? ctx.cwd : ctx.home, configRoot, { config }, scope.scope)
      return entry((await readJson(io, config)).value)
    }))
  }
  const mcp = value => Object.hasOwn(value.mcpServers ?? {}, NAME)
  const cursorEntries = await entries('cursor', mcp)
  const report = (host, plugin, direct) => {
    if (plugin) found.push(`${host} plugin`)
    if (direct) found.push(`${host} MCP entry`)
    if (plugin && direct) problems.push(`${host} has both the plugin and a direct MCP entry.`)
  }
  for (const [target, label] of [['cursor', 'Grok Build desktop'], ['antigravity', 'Antigravity']]) {
    const { plugin } = hostPaths(user, target)
    const manifest = path.join(plugin, NATIVE_MANIFESTS[target][0])
    await checkConfigDirectories(io, ctx.home, undefined, { manifest }, 'user')
    report(label, (await readJson(io, manifest)).value.name === NAME,
      (target === 'cursor' ? cursorEntries : await entries(target, mcp)).some(Boolean))
  }
  const registry = grokRegistry(ctx)
  const grokUser = path.join(grokRoot(ctx), 'config.toml')
  const grokProject = path.join(ctx.cwd, '.grok', 'config.toml')
  await checkConfigDirectories(io, ctx.home, grokRoot(ctx), { registry, grokUser }, 'user')
  await checkConfigDirectories(io, ctx.cwd, undefined, { grokProject }, 'project')
  const grokEntries = await Promise.all([grokUser, grokProject].map(async file =>
    codexConfig((await readFile(io, file))?.text).server.length > 0))
  const grokPlugin = (await grokPlugins(ctx)).length > 0
  // Grok also reads the Claude and Cursor files, but skips an entry with the name of an installed plugin.
  report('Grok Build terminal', grokPlugin, grokEntries.some(Boolean))

  const opencode = await entries('opencode', value => Object.hasOwn(value.mcp?.servers ?? {}, NAME))
  if (opencode.some(Boolean)) found.push('OpenCode MCP entry')
  const { skill, configRoot } = hostPaths(user, 'opencode')
  const marker = path.join(skill, MARKER)
  await checkConfigDirectories(io, ctx.home, configRoot, { marker }, 'user')
  if ((await readJson(io, marker)).value.owner === NAME) found.push('OpenCode managed ui-design skill')

  if (problems.length) throw new Error(problems.join(' '))
  return found.length ? found.join(', ') : 'No host registrations found'
}

export async function runDoctor(opts = {}) {
  const ctx = settings(opts)
  const { io, env, home, deps } = ctx
  const paths = ctx.paths ?? resolveStudioPaths({ mode: 'standalone', home, env })
  const version = deps.nodeVersion ?? process.versions.node
  const connect = deps.connect ?? (async options => (await import('./daemon.js')).connectDaemon(options))
  const readRuntime = deps.readRuntime ?? (async value => (await import('./daemon.js')).readRuntime(value))
  const browserProbe = deps.detectBrowser ?? detectBrowser
  const codex = hostPaths(ctx, 'codex')
  const tables = async () => {
    const text = (await readFile(io, codex.config))?.text
    try { return codexConfig(text) } catch (error) { throw new Error(`Cannot read ${codex.config}: ${error.message}`, { cause: error }) }
  }
  const checks = [
    { name: 'Node.js', ok: Number(version.replace(/^v/, '').split('.')[0]) >= 18, detail: `${version} (requires Node.js 18 or later)`, required: true },
    await probe('Chromium browser', false, async () => {
      const settings = (await readJson(io, paths.settingsFile)).value
      const browser = await browserProbe({ custom: settings.browserPath, env, home, ...deps.browserOptions })
      if (!browser.bin) throw new Error('No Chromium browser detected. Install Chrome, Chromium or Edge, or set CHROME_BIN.')
      return browser.bin
    }),
    await probe('App window', false, async () => {
      const platform = deps.platform ?? process.platform
      const desktop = desktopSession({ platform, env })
      if (!desktop.available) throw new Error(`${desktop.reason === 'ssh' ? 'SSH session' : 'No desktop session'}. The canvas link is printed instead.`)
      const settings = (await readJson(io, paths.settingsFile)).value
      const bin = findAppBrowser({ custom: settings.browserPath, env, home, platform, detect: browserProbe, ...deps.browserOptions })
      if (!bin) throw new Error('The canvas will open in the default browser. Install Chrome, Edge, Chromium or Brave for a window without an address bar.')
      return `${browserName(bin)} opens the canvas without an address bar`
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
    await probe('Host registrations', false, async () => checkDuplicates(ctx, await tables(), await maybe(() => io.lstat(codex.skill)))),
    await probe('Node.js for desktop apps', false, async () => checkDesktopNode(ctx, (await tables()).plugins)),
  ]
  const ok = checks.every(check => check.ok || !check.required)
  const summary = ok ? 'Design Studio prerequisites are ready.' : 'Fix the required checks before using Design Studio.'
  return { ok, checks, text: `${checks.map(check => `${check.ok ? 'OK' : check.required ? 'FAIL' : 'INFO'} ${check.name} — ${check.detail}`).join('\n')}\n${summary}` }
}

async function probe(name, required, check) {
  try { return { name, required, ok: true, detail: await check() } }
  catch (error) { return { name, required, ok: false, detail: error.message } }
}
