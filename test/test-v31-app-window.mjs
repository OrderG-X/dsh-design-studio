/**
 * v3.1 无地址栏窗口、Codex 插件迁移与 doctor：
 *   node --test test/test-v31-app-window.mjs
 *
 * 全程用注入的假浏览器和假 Codex，不启动真浏览器，也不碰用户的配置。
 */
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import fs from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { acceptsHandoff, appWindowArgs, browserName, desktopSession, findAppBrowser, openAppWindow } from '../lib/standalone/app-window.js'
import { runCli } from '../lib/standalone/cli.js'
import { installTarget, runDoctor, uninstallTarget } from '../lib/standalone/install.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const TICKET = 'one-time-ticket-value'
const CANVAS = `http://127.0.0.1:5190/#ticket=${TICKET}&session=s1`
const CHROME = '/browsers/Google Chrome'
const posix = process.platform !== 'win32'
const missing = async file => assert.rejects(fs.lstat(file), { code: 'ENOENT' })
const writeJson = async (file, value) => {
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, JSON.stringify(value, null, 2) + '\n')
}
const json = async file => JSON.parse(await fs.readFile(file, 'utf8'))

async function tempDir(t) {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'design-studio-v31-')))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  return dir
}

async function windowHarness(t, { exit, signal = null, ...overrides } = {}) {
  const dir = await tempDir(t)
  const launches = []
  const browser = []
  const options = {
    sessionId: 's1', paths: { rootDir: dir, cacheDir: path.join(dir, 'cache') }, env: {}, platform: 'darwin', home: dir,
    findBrowser: () => CHROME, accepts: async () => true, openBrowser: async url => { browser.push(url) },
    launch(bin, args, opts) {
      const child = Object.assign(new EventEmitter(), { unref() { this.unreferenced = true } })
      launches.push({ bin, args, opts, child })
      if (bin === CHROME) setImmediate(() => exit instanceof Error ? child.emit('error', exit) : child.emit('exit', signal ? null : exit ?? 0, signal))
      return child
    },
    ...overrides,
  }
  return { dir, launches, browser, options, root: path.join(dir, 'cache', 'app-window'), open: (url = CANVAS, extra) => openAppWindow(url, { ...options, ...extra }) }
}

test('the app window has its own profile and never carries the ticket in a command line', async t => {
  const harness = await windowHarness(t)
  const opened = await harness.open()
  assert.equal(opened.mode, 'app')
  assert.equal(opened.browser, 'Google Chrome')
  assert.deepEqual(harness.browser, [])
  const [chrome, cleaner] = harness.launches
  assert.equal(harness.launches.length, 2)
  assert.equal(chrome.bin, CHROME)
  assert.equal(chrome.args[0], `--app=${pathToFileURL(opened.file).href}`)
  assert.equal(chrome.args[1], `--user-data-dir=${opened.profile}`)
  assert.ok(chrome.args.includes('--no-first-run') && chrome.args.includes('--no-default-browser-check'))
  assert.equal(chrome.opts.detached, true)
  assert.equal(chrome.child.unreferenced && cleaner.child.unreferenced, true)
  for (const { args } of harness.launches) {
    assert.doesNotMatch(args.join(' '), new RegExp(`${TICKET}|127\\.0\\.0\\.1|ticket=`))
  }
  const page = await fs.readFile(opened.file, 'utf8')
  assert.ok(page.includes(`location.replace(${JSON.stringify(CANVAS)})`))
  assert.match(page, /name="referrer" content="no-referrer"/)
  if (posix) {
    assert.equal((await fs.stat(opened.file)).mode & 0o777, 0o600)
    for (const dir of [path.dirname(opened.file), opened.profile]) assert.equal((await fs.stat(dir)).mode & 0o777, 0o700)
  }
  // The cleaner runs in its own process because the CLI exits before the page has loaded.
  assert.equal(cleaner.bin, process.execPath)
  assert.deepEqual(cleaner.args.slice(2), [opened.file, '30000'])
})

test('the cleaner deletes the handoff file', async t => {
  const harness = await windowHarness(t)
  const { file } = await harness.open()
  const { spawn } = await import('node:child_process')
  const [, { bin, args }] = harness.launches
  const child = spawn(bin, [...args.slice(0, -1), '0'], { stdio: 'ignore' })
  assert.deepEqual(await new Promise(resolve => child.once('exit', code => resolve(code))), 0)
  await missing(file)
})

test('without the cleaner process this one deletes the handoff file, and the window still counts', async t => {
  for (const failure of ['throws', 'emits']) {
    const harness = await windowHarness(t)
    const timers = []
    const { setTimeout: schedule } = globalThis
    const opened = await harness.open(CANVAS, { launch(bin, ...rest) {
      if (bin === CHROME) return harness.options.launch(bin, ...rest)
      globalThis.setTimeout = (fn, ms) => { timers.push([fn, ms]); return { unref() { timers.at(-1).push('unref') } } }
      const error = Object.assign(new Error('spawn EAGAIN'), { code: 'EAGAIN' })
      if (failure === 'throws') throw error
      const child = Object.assign(new EventEmitter(), { unref() {} })
      queueMicrotask(() => child.emit('error', error))
      return child
    } }).finally(async () => { await delay(5); globalThis.setTimeout = schedule })
    assert.equal(opened.mode, 'app', failure)
    assert.deepEqual(harness.browser, [])
    assert.deepEqual(timers.map(([, ...rest]) => rest), [[30_000, 'unref']], 'it never keeps the command running')
    await fs.access(opened.file)
    await timers[0][0]()
    await missing(opened.file)
  }
})

test('a cleaner that starts and then dies still leaves no handoff file', async t => {
  for (const [code, signal] of [[1, null], [null, 'SIGKILL'], [0, null]]) {
    const harness = await windowHarness(t)
    const timers = []
    const { setTimeout: schedule } = globalThis
    const opened = await harness.open(CANVAS, { launch(bin, ...rest) {
      const child = harness.options.launch(bin, ...rest)
      if (bin === CHROME) return child
      globalThis.setTimeout = (fn, ms) => { timers.push([fn, ms]); return { unref() { timers.at(-1).push('unref') } } }
      queueMicrotask(() => child.emit('exit', code, signal))
      return child
    } }).finally(async () => { await delay(5); globalThis.setTimeout = schedule })
    assert.equal(opened.mode, 'app')
    assert.deepEqual(timers.map(([, ...rest]) => rest), [[30_000, 'unref']], 'one timer, which never keeps the command running')
    await fs.access(opened.file)
    await timers[0][0]()
    await missing(opened.file)
    await timers[0][0]() // 清理进程其实已经删过了，再删一次没关系
  }
})

test('a canvas URL cannot break out of the handoff script', async t => {
  const harness = await windowHarness(t)
  const { file } = await harness.open('http://127.0.0.1:5190/#session=</script><script>alert(1)</script>"')
  const page = await fs.readFile(file, 'utf8')
  assert.equal(page.match(/<\/script>/g).length, 1)
  await assert.rejects(harness.open('https://example.test/#ticket=x'), /local canvas URL/)
  await assert.rejects(harness.open('file:///etc/passwd'), /local canvas URL/)
})

test('each session keeps its own profile, and old leftovers are removed unless a browser still uses them', async t => {
  const harness = await windowHarness(t)
  const first = await harness.open()
  assert.equal((await harness.open()).profile, first.profile)
  const second = await harness.open(CANVAS, { sessionId: 's2' })
  assert.notEqual(second.profile, first.profile)
  const profiles = path.dirname(first.profile)
  await fs.writeFile(path.join(first.profile, 'lockfile'), '')
  await fs.mkdir(path.join(profiles, 'not-ours'))
  const later = Date.now() + 40 * 24 * 60 * 60_000
  const third = await harness.open(CANVAS, { sessionId: 's3', now: () => later })
  assert.deepEqual((await fs.readdir(profiles)).sort(), [path.basename(first.profile), path.basename(third.profile), 'not-ours'].sort())
  assert.deepEqual(await fs.readdir(path.join(harness.root, 'handoff')), [path.basename(third.file)])
})

test('without a usable Chromium window the default browser opens and the reason is reported', async t => {
  for (const [overrides, reason, detail = ''] of [
    [{ findBrowser: () => null }, 'no-chromium'],
    [{ accepts: async () => false }, 'handoff-refused'],
    [{ exit: 3 }, 'launch-failed', 'Google Chrome: exited with code 3'],
    [{ exit: new Error('spawn EACCES') }, 'launch-failed', 'Google Chrome: spawn EACCES'],
    [{ signal: 'SIGSEGV' }, 'launch-failed', 'Google Chrome: stopped by SIGSEGV'],
    [{ signal: 'SIGABRT' }, 'launch-failed', 'Google Chrome: stopped by SIGABRT'],
    [{ signal: 'SIGKILL' }, 'launch-failed', 'Google Chrome: stopped by SIGKILL'],
    [{ preferBrowser: true }, 'requested'],
  ]) {
    const harness = await windowHarness(t, overrides)
    assert.deepEqual(await harness.open(), { mode: 'browser', reason, detail })
    assert.deepEqual(harness.browser, [CANVAS])
    assert.deepEqual(await fs.readdir(path.join(harness.root, 'handoff')).catch(() => []), [])
  }
})

test('SSH and Linux without a display get a link instead of a window', async t => {
  const cases = [
    ['darwin', { SSH_CONNECTION: '10.0.0.2 1 10.0.0.1 22' }, 'ssh'], ['win32', { SSH_CLIENT: '10.0.0.2 1 22' }, 'ssh'],
    ['linux', { SSH_TTY: '/dev/pts/0', DISPLAY: 'localhost:10.0' }, 'ssh'], ['linux', {}, 'headless'], ['freebsd', {}, 'headless'],
    ['linux', { DISPLAY: ':0' }, ''], ['linux', { WAYLAND_DISPLAY: 'wayland-0' }, ''], ['darwin', {}, ''], ['win32', {}, ''],
  ]
  for (const [platform, env, reason] of cases) {
    assert.deepEqual(desktopSession({ platform, env }), { available: !reason, reason })
    if (!reason) continue
    const harness = await windowHarness(t, { platform, env })
    assert.deepEqual(await harness.open(), { mode: 'link', reason })
    assert.deepEqual([harness.launches, harness.browser], [[], []])
  }
  const forced = await windowHarness(t, { env: { SSH_TTY: '/dev/ttys1' }, preferBrowser: true })
  assert.equal((await forced.open()).mode, 'browser')
  const headless = await windowHarness(t, { platform: 'linux', env: {}, preferBrowser: true })
  assert.equal((await headless.open()).mode, 'link')
})

test('browser lookup covers the supported apps and skips headless shells', () => {
  const lookup = (platform, installed, extra = {}) => findAppBrowser({ platform, home: '/home/me', env: { LOCALAPPDATA: 'C:\\Local', ...extra }, exists: file => installed.includes(file) })
  for (const [platform, file, name] of [
    ['darwin', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', 'Google Chrome'],
    ['darwin', '/home/me/Applications/Chromium.app/Contents/MacOS/Chromium', 'Chromium'],
    ['darwin', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', 'Microsoft Edge'],
    ['darwin', '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser', 'Brave'],
    ['darwin', '/Applications/Arc.app/Contents/MacOS/Arc', 'Arc'],
    ['win32', 'C:\\Local\\Microsoft\\Edge\\Application\\msedge.exe', 'Microsoft Edge'],
    ['linux', '/usr/bin/chromium', 'Chromium'],
  ]) {
    assert.equal(lookup(platform, [file]), file)
    assert.equal(browserName(file), name)
  }
  const shell = '/opt/chrome-headless-shell'
  assert.equal(lookup('linux', [shell], { CHROME_BIN: shell }), null)
  assert.equal(lookup('linux', [shell, '/usr/bin/google-chrome'], { CHROME_BIN: shell }), '/usr/bin/google-chrome')
  assert.equal(lookup('linux', []), null)
  assert.ok(appWindowArgs({ file: '/a b/x.html', profile: '/p', platform: 'linux' }).includes('--app=file:///a%20b/x.html') || !posix)
})

test('Chromium from Snap keeps its files where the sandbox can read them', async t => {
  const harness = await windowHarness(t, { platform: 'linux', env: { DISPLAY: ':0' }, findBrowser: () => '/snap/bin/chromium' })
  const opened = await harness.open(CANVAS, { launch: (...args) => {
    const child = harness.options.launch(...args)
    setImmediate(() => child.emit('exit', 0))
    return child
  } })
  assert.equal(opened.mode, 'app')
  assert.ok(opened.file.startsWith(path.join(harness.dir, 'snap', 'chromium', 'common', 'design-studio')))
})

test('the handoff probe asks as a cross-site page and never sends the ticket', async t => {
  const requests = []
  let status = 200
  const server = http.createServer((req, res) => { requests.push(req); res.writeHead(status); res.end('page') })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const url = `http://127.0.0.1:${server.address().port}/#ticket=${TICKET}`
  assert.equal(await acceptsHandoff(url), true)
  status = 403
  assert.equal(await acceptsHandoff(url), false)
  assert.equal(requests[0].headers['sec-fetch-site'], 'cross-site')
  assert.equal(requests[0].headers['sec-fetch-mode'], 'navigate')
  assert.ok(requests.every(req => req.url === '/' && !JSON.stringify(req.rawHeaders).includes(TICKET)))
  await new Promise(resolve => server.close(resolve))
  assert.equal(await acceptsHandoff(url), false)
})

function cliHarness(injected = {}) {
  const out = []
  const err = []
  const opened = []
  const deps = {
    cwd: '/project', env: { HOME: '/private/cli-home' }, paths: { rootDir: '/private/studio-test', settingsFile: '/private/studio-test/settings.json' },
    stdout: { write: text => out.push(String(text)) }, stderr: { write: text => err.push(String(text)) },
    async openWindow(url, options) { opened.push([url, options]); return { mode: 'app', browser: 'Google Chrome' } },
    connect: async () => ({
      async call(method, params) {
        if (method === 'session.list') return { sessions: [{ sessionId: 's1' }] }
        if (method === 'session.open') return { sessionId: 's1', url: CANVAS }
        return { text: `Preview ready\n画布 ${CANVAS}`, structuredContent: { canvasUrl: CANVAS, name: params.name } }
      },
      close() {},
    }),
    ...injected,
  }
  return { run: argv => runCli(argv, deps), opened, get out() { return out.join('') }, get err() { return err.join('') } }
}

test('ui and open use the app window and keep the used link out of the output', async () => {
  for (const argv of [['ui'], ['open', './index.html']]) {
    const cli = cliHarness()
    assert.equal(await cli.run(argv), 0, cli.err)
    assert.equal(cli.opened.length, 1)
    assert.equal(cli.opened[0][0], CANVAS)
    assert.equal(cli.opened[0][1].sessionId, 's1')
    assert.ok(!cli.opened[0][1].preferBrowser)
    assert.match(cli.out, /Canvas opened in its own window\./)
    assert.doesNotMatch(cli.out, /127\.0\.0\.1|ticket=/)
  }
  const forced = cliHarness()
  assert.equal(await forced.run(['ui', '--browser']), 0)
  assert.equal(forced.opened[0][1].preferBrowser, true)
  const structured = cliHarness()
  assert.equal(await structured.run(['ui', '--json']), 0)
  assert.equal(JSON.parse(structured.out).opened, 'app')
})

test('the link is printed for --url, --no-open, remote sessions and failures', async () => {
  for (const argv of [['ui', '--url'], ['ui', '--no-open'], ['open', 'x.html', '--url']]) {
    const cli = cliHarness()
    assert.equal(await cli.run(argv), 0, cli.err)
    assert.deepEqual(cli.opened, [])
    assert.equal(cli.out.split(CANVAS).length, 2)
  }
  for (const [openWindow, notice] of [
    [async () => ({ mode: 'link', reason: 'ssh' }), /SSH session.*Forward the port/],
    [async () => ({ mode: 'link', reason: 'headless' }), /No desktop session/],
    [async () => { throw new Error('xdg-open failed') }, /Could not open the canvas: xdg-open failed/],
  ]) {
    const cli = cliHarness({ openWindow })
    assert.equal(await cli.run(['ui']), 0)
    assert.match(cli.out, notice)
    assert.ok(cli.out.includes(CANVAS))
  }
  const fallback = cliHarness({ openWindow: async () => ({ mode: 'browser', reason: 'no-chromium', detail: '' }) })
  assert.equal(await fallback.run(['ui']), 0)
  assert.match(fallback.out, /default browser\. Install Chrome, Edge, Chromium or Brave/)
  assert.ok(!fallback.out.includes(CANVAS))
})

test('mcp accepts a host name and rejects malformed ones', async () => {
  for (const host of ['codex', 'claude', 'my-host']) {
    const stdin = new PassThrough()
    const cli = cliHarness({ stdin })
    assert.equal(await cli.run(['mcp', '--host', host]), 0, cli.err)
    stdin.end()
  }
  for (const argv of [['mcp', '--host', 'Bad Host'], ['mcp', '--host'], ['ui', '--host', 'codex']]) {
    const cli = cliHarness()
    assert.equal(await cli.run(argv), 1)
    assert.match(cli.err, /--host/)
  }
})

/** A stand-in for the Codex 0.180 CLI. It edits config.toml the way the real one does. */
async function codexHarness(t, { plugins = true, failAdd = false, intercept = () => {} } = {}) {
  const dir = await tempDir(t)
  const home = path.join(dir, 'home')
  const codexHome = path.join(home, '.codex')
  const config = path.join(codexHome, 'config.toml')
  const skill = path.join(codexHome, 'skills', 'ui-design')
  const pkg = path.join(dir, 'pkg')
  await fs.mkdir(codexHome, { recursive: true })
  for (const file of ['.agents', '.codex-plugin', 'plugin-skills', 'bin', 'icon.svg', 'package.json']) {
    await fs.cp(path.join(ROOT, file), path.join(pkg, file), { recursive: true })
  }
  const source = path.join(dir, 'skill-source')
  await fs.mkdir(source)
  await fs.writeFile(path.join(source, 'SKILL.md'), '# Skill\n')
  const node = path.join(dir, 'node')
  await fs.writeFile(node, '#!/bin/sh\n', { mode: 0o755 })
  const bin = path.join(pkg, 'bin', 'design-studio.js')
  const calls = []
  const state = { market: undefined, plugin: undefined }
  const text = async () => fs.readFile(config, 'utf8').catch(() => '')
  const fail = stderr => Object.assign(new Error('codex failed'), { stderr })
  async function exec(command, args) {
    calls.push([command, ...args].join(' '))
    if (command !== 'codex') throw Object.assign(new Error('missing'), { code: 'ENOENT' })
    const line = args.join(' ')
    const forced = await intercept(line, { config, text })
    if (forced) return forced
    if (line === '--version') return { stdout: 'codex-cli 0.180.0' }
    if (line === 'mcp get --json design-studio') {
      const entry = /\[mcp_servers\.design-studio\]\ncommand = (.*)\nargs = (.*)\n/.exec(await text())
      if (entry) return { stdout: JSON.stringify({ transport: { type: 'stdio', command: JSON.parse(entry[1]), args: JSON.parse(entry[2]), cwd: null } }) }
      if (state.plugin) return { stdout: JSON.stringify({ transport: { type: 'stdio', command: 'node', args: ['./bin/design-studio.js'], cwd: path.join(codexHome, 'plugins', 'cache', 'x') } }) }
      throw fail("Error: No MCP server named 'design-studio' found.")
    }
    if (args[0] === 'mcp' && args[1] === 'add') {
      const [entryNode, ...rest] = args.slice(args.indexOf('--') + 1)
      await fs.appendFile(config, `[mcp_servers.design-studio]\ncommand = ${JSON.stringify(entryNode)}\nargs = ${JSON.stringify(rest)}\n`)
      return { stdout: '' }
    }
    if (line === 'mcp remove design-studio') {
      await fs.writeFile(config, (await text()).replace(/^\[mcp_servers\.design-studio(?:\.[^\]]+)?\]\n(?:[^[\n].*\n)*/gm, ''))
      return { stdout: '' }
    }
    if (!plugins) throw fail("error: unrecognized subcommand 'plugin'")
    if (args[0] === 'plugin' && args[1] === 'list' && args[2] === '--marketplace' && args[4] === '--json') {
      const m = args[3]
      const list = state.plugin && (state.plugin.marketplaceName ?? 'design-studio') === m ? [state.plugin] : []
      return { stdout: JSON.stringify({ installed: list, available: [] }) }
    }
    if (line === 'plugin marketplace list --json') {
      const marketplaces = []
      if (state.market) marketplaces.push({ name: 'design-studio', root: state.market.source, marketplaceSource: state.market })
      if (state.plugin?.marketplaceName && !marketplaces.some(m => m.name === state.plugin.marketplaceName)) {
        marketplaces.push({ name: state.plugin.marketplaceName, root: '/mock/' + state.plugin.marketplaceName })
      }
      return { stdout: JSON.stringify({ marketplaces }) }
    }
    if (line.startsWith('plugin marketplace add ')) {
      if (state.market && state.market.source !== args[3]) throw fail("Error: marketplace 'design-studio' is already added from a different source")
      state.market = { sourceType: 'local', source: args[3] }
      return { stdout: '{}' }
    }
    if (line === 'plugin marketplace remove design-studio --json') { state.market = undefined; return { stdout: '{}' } }
    if (line === 'plugin add design-studio@design-studio --json') {
      if (failAdd) throw fail('Error: plugin cache is not writable\nmore detail')
      const { version } = await json(path.join(state.market.source, '.codex-plugin', 'plugin.json'))
      state.plugin = { pluginId: 'design-studio@design-studio', name: 'design-studio', marketplaceName: 'design-studio', version, installed: true, enabled: true }
      await fs.cp(state.market.source, path.join(codexHome, 'plugins', 'cache', 'design-studio', 'design-studio', version), { recursive: true })
      if (!(await text()).includes('[plugins."design-studio@design-studio"]')) await fs.appendFile(config, '\n[plugins."design-studio@design-studio"]\nenabled = true\n')
      return { stdout: '{}' }
    }
    if (line === 'plugin remove design-studio@design-studio --json') {
      state.plugin = undefined
      await fs.writeFile(config, (await text()).replace(/^\n?\[plugins\."design-studio@design-studio"\]\nenabled = true\n/m, ''))
      return { stdout: '{}' }
    }
    throw new Error(`Unexpected codex call: ${line}`)
  }
  const paths = { rootDir: path.join(home, '.design-studio'), settingsFile: path.join(home, '.design-studio', 'settings.json'), runtimeDir: dir }
  const options = { cwd: dir, home, paths, env: { HOME: home, CODEX_HOME: codexHome }, deps: { exec, binPath: bin, nodePath: node, skillSource: source } }
  // What 3.0 left behind: a direct entry and a managed skill, written by the same code path without plugin files.
  const bare = path.join(dir, 'bare', 'bin', 'design-studio.js')
  const legacy = async () => {
    await installTarget('codex', { ...options, deps: { ...options.deps, binPath: bare } })
    await fs.writeFile(config, (await text()).replaceAll(JSON.stringify(bare), JSON.stringify(bin)))
    calls.length = 0
  }
  return { dir, home, config, skill, node, bin, calls, state, options, legacy, text, stage: path.join(paths.rootDir, 'codex-plugin') }
}

test('installing for Codex registers the plugin with an absolute Node path and is repeatable', async t => {
  const codex = await codexHarness(t)
  await fs.writeFile(codex.config, '[mcp_servers.other]\ncommand = "tool"\n')
  for (let index = 0; index < 2; index++) {
    const result = await installTarget('codex', codex.options)
    assert.match(result.text, /Installed the Codex plugin design-studio@design-studio[\s\S]*Tell the user how to open it:\nCodex app: .*sidebar, under More/)
  }
  const { mcpServers } = await json(path.join(codex.stage, '.codex-plugin', 'mcp.json'))
  assert.equal(mcpServers['design-studio'].command, codex.node)
  assert.deepEqual(mcpServers['design-studio'].args, ['./bin/design-studio.js', 'mcp', '--host', 'codex'])
  assert.equal((await json(path.join(codex.options.deps.binPath, '..', '..', '.codex-plugin', 'mcp.json'))).mcpServers['design-studio'].command, 'node')
  assert.match(await codex.text(), /mcp_servers\.other/)
  assert.doesNotMatch(await codex.text(), /mcp_servers\.design-studio/)
  await missing(codex.skill)
  assert.deepEqual(await fs.readdir(path.dirname(codex.stage)), ['codex-plugin'])
})

test('someone with only the Codex app installs with the command line inside the app', async t => {
  const codex = await codexHarness(t)
  const { exec } = codex.options.deps
  const appDirs = [path.join(codex.dir, 'none'), path.join(codex.dir, 'Applications')]
  const bundled = path.join(appDirs[1], 'ChatGPT.app', 'Contents', 'Resources', 'codex-cli', 'bin', 'codex')
  const missingCommand = () => Object.assign(new Error('spawn codex ENOENT'), { code: 'ENOENT' })
  const deps = { ...codex.options.deps, appDirs, platform: 'darwin', exec: async (command, args, opts) => {
    if (command !== bundled) throw missingCommand()
    return exec('codex', args, opts)
  } }
  await assert.rejects(installTarget('codex', { ...codex.options, deps }), /Could not find the codex command\. Install the Codex app/)
  await fs.mkdir(path.dirname(bundled), { recursive: true })
  await fs.writeFile(bundled, '')
  // Elsewhere the app keeps no such copy.
  await assert.rejects(installTarget('codex', { ...codex.options, deps: { ...deps, platform: 'linux' } }), /Install the Codex command line/)
  assert.match((await installTarget('codex', { ...codex.options, deps })).text, /Installed the Codex plugin[\s\S]*Tell the user how to open it/)
  assert.equal(codex.state.plugin.enabled, true)
})

test('an install which only adds the tools does not promise an entry in the sidebar', async t => {
  const codex = await codexHarness(t, { plugins: false })
  const { text } = await installTarget('codex', codex.options)
  assert.match(text, /does not support plugins[\s\S]*opens in its own window/)
  assert.doesNotMatch(text, /sidebar/)
  assert.doesNotMatch((await installTarget('codex', { ...codex.options, dryRun: true })).text, /Tell the user/)
})

test('upgrading from 3.0 leaves one registration and keeps tool approvals', async t => {
  const codex = await codexHarness(t)
  await codex.legacy()
  await fs.appendFile(codex.config, '[mcp_servers.design-studio.tools.preview_page]\napproval_mode = "approve"\n\n[mcp_servers.other]\ncommand = "tool"\n')
  await fs.access(path.join(codex.skill, 'SKILL.md'))
  const { text } = await installTarget('codex', codex.options)
  assert.match(text, /Removed the 3\.0 MCP entry.*moved its tool approvals[\s\S]*Removed the 3\.0 skill/)
  const config = await codex.text()
  assert.doesNotMatch(config, /^\[mcp_servers\.design-studio/m)
  assert.match(config, /^\[plugins\."design-studio@design-studio"\.mcp_servers\.design-studio\.tools\.preview_page\]\napproval_mode = "approve"$/m)
  assert.match(config, /^\[mcp_servers\.other\]\ncommand = "tool"$/m)
  await missing(codex.skill)
  // The old registration goes only after the plugin is in place.
  assert.ok(codex.calls.findIndex(call => call.startsWith('codex plugin add')) < codex.calls.indexOf('codex mcp remove design-studio'))
})

const approval = (tool, body, prefix = 'mcp_servers') => `[${prefix}.design-studio.tools.${tool}]\n${body}\n`
const PLUGIN_TABLE = 'plugins."design-studio@design-studio".mcp_servers'

test('approvals which the plugin already has are merged, never defined twice', async t => {
  const codex = await codexHarness(t)
  await codex.legacy()
  await fs.appendFile(codex.config, [
    approval('preview_page', 'approval_mode = "approve"\nnote = """\n[not.a.table]\n"""'),
    approval('check_design', 'approval_mode = "approve"'),
    approval('look_design', 'approval_mode = "approve"'),
    `# mine\n[ plugins . 'design-studio@design-studio' . mcp_servers . "design-studio" . tools . preview_page ] # kept\napproval_mode = "prompt"\n`,
    approval('check_design', 'approval_mode = "approve"', PLUGIN_TABLE),
    '[mcp_servers.other]\ncommand = "tool"\nargs = [\n  "a", # one\n  "[b]",\n]\n',
  ].join('\n'))
  const { text } = await installTarget('codex', codex.options)
  assert.match(text, /moved its tool approvals/)
  const config = await codex.text()
  const headers = config.split('\n').filter(line => /^\[/.test(line) && line !== '[not.a.table]').map(line => line.replace(/\s*#.*/, '').replace(/[\s"']/g, ''))
  assert.equal(new Set(headers).size, headers.length, config)
  assert.equal(headers.filter(header => header.includes('.tools.')).length, 3, config)
  assert.doesNotMatch(config, /^\[mcp_servers\.design-studio/m)
  // The plugin's own answer stays, and what only the old entry had is added.
  assert.match(config, /# mine\n\[ plugins .* \] # kept\napproval_mode = "prompt"\nnote = """\n\[not\.a\.table\]\n"""\n/)
  assert.match(config, /^\[plugins\."design-studio@design-studio"\.mcp_servers\.design-studio\.tools\.look_design\]\napproval_mode = "approve"$/m)
  assert.match(config, /^\[mcp_servers\.other\]\ncommand = "tool"\nargs = \[\n {2}"a", # one\n {2}"\[b\]",\n\]$/m)
})

test('approvals move however they are written', async t => {
  const approved = tool => approval(tool, 'approval_mode = "never"', PLUGIN_TABLE)
  for (const [written, expected] of [
    ['tools."preview_page".approval_mode = "never"\n', [approved('preview_page')]],
    ["'tools' . preview_page . approval_mode = \"never\" # mine\ntools.preview_page.note = 1\ntools.\"check_design\".approval_mode = \"never\"\n",
      [`[${PLUGIN_TABLE}.design-studio.tools.preview_page]\napproval_mode = "never" # mine\nnote = 1\n`, approved('check_design')]],
    ['tools.preview_page = { approval_mode = "never" }\n', [`[${PLUGIN_TABLE}.design-studio.tools]\npreview_page = { approval_mode = "never" }\n`]],
    ['tools = { preview_page = { approval_mode = "never" } }', [`[${PLUGIN_TABLE}.design-studio]\ntools = { preview_page = { approval_mode = "never" } }\n`]],
    ['[mcp_servers.design-studio.tools]\n"preview_page".approval_mode = "never"\n', [`[${PLUGIN_TABLE}.design-studio.tools]\n"preview_page".approval_mode = "never"\n`]],
    ['[mcp_servers."design-studio".tools."preview_page"]\napproval_mode = "never"\n', [approved('preview_page')]],
    // The plugin has its own answer for one tool already, in the last table of the file and without a final newline.
    [`tools.preview_page.approval_mode = "never"\ntools.preview_page.extra = 1\ntools.look_design.approval_mode = "never"\n${approval('preview_page', 'approval_mode = "prompt"', PLUGIN_TABLE).trimEnd()}`,
      [`${approval('preview_page', 'approval_mode = "prompt"', PLUGIN_TABLE)}extra = 1\n`, approved('look_design')]],
  ]) {
    const codex = await codexHarness(t)
    // Codex writes the table of a new plugin at the end. Here it is there already.
    codex.state.market = { sourceType: 'git', source: 'https://github.com/OrderG-X/dsh-design-studio.git' }
    await codex.legacy()
    codex.state.plugin = { pluginId: 'design-studio@design-studio', name: 'design-studio', marketplaceName: 'design-studio', version: '3.1.0', installed: true, enabled: true }
    await fs.appendFile(codex.config, written)
    const { text } = await installTarget('codex', codex.options)
    assert.match(text, /Removed the 3\.0 MCP entry.*moved its tool approvals/, written)
    const config = await codex.text()
    for (const part of expected) assert.ok(config.includes(part), `${written}\n→\n${config}`)
    assert.doesNotMatch(config, /^\[mcp_servers/m)
    assert.equal(config.match(/"never"/g)?.length ?? 0, (written.match(/"never"/g).length) - (written.includes('"prompt"') ? 1 : 0), config)
  }

  // One spelling here and another there cannot be merged. Nothing is dropped, and the 3.0 entry stays.
  for (const [written, plugin] of [
    ['tools."preview_page".approval_mode = "never"\n', `[${PLUGIN_TABLE}.design-studio.tools]\npreview_page = { note = 1 }\n`],
    ['tools.preview_page.rule.mode = "never"\n', approval('preview_page', 'rule = { other = 1 }', PLUGIN_TABLE)],
    ['tools = { preview_page = { approval_mode = "never" } }\n', approval('check_design', 'approval_mode = "prompt"', PLUGIN_TABLE)],
  ]) {
    const codex = await codexHarness(t)
    await codex.legacy()
    await fs.appendFile(codex.config, written + plugin)
    const before = await codex.text()
    await assert.rejects(installTarget('codex', codex.options), /Cannot move the tool approvals.*already defined/)
    assert.equal(await codex.text(), before)
    assert.equal(codex.state.plugin, undefined)
  }
})

test('approvals keep their line endings, and a config that cannot take them stops the migration untouched', async t => {
  const windows = await codexHarness(t)
  await windows.legacy()
  windows.state.market = { sourceType: 'git', source: 'https://github.com/OrderG-X/dsh-design-studio.git' }
  windows.state.plugin = { pluginId: 'design-studio@design-studio', name: 'design-studio', marketplaceName: 'design-studio', version: '3.1.0', installed: true, enabled: true }
  const crlf = (approval('preview_page', 'approval_mode = "approve"\nextra = 1') + approval('preview_page', 'approval_mode = "prompt"', PLUGIN_TABLE)).replaceAll('\n', '\r\n')
  await fs.appendFile(windows.config, crlf)
  await installTarget('codex', windows.options)
  assert.ok((await windows.text()).includes(approval('preview_page', 'approval_mode = "prompt"\nextra = 1', PLUGIN_TABLE).replaceAll('\n', '\r\n')), await windows.text())

  for (const [clash, reason] of [
    // Written as one value, so a table of the same name would break the file.
    [`[${PLUGIN_TABLE}.design-studio.tools]\npreview_page = { approval_mode = "prompt" }\n`, /preview_page is|already defined/],
    [`[${PLUGIN_TABLE}.design-studio]\ntools.preview_page.approval_mode = "prompt"\n`, /already defined/],
    ['[other]\nkey = \n', /invalid value/],
    ['[other]\nkey = 1\n[other]\n', /already defined/],
  ]) {
    const codex = await codexHarness(t)
    await codex.legacy()
    await fs.appendFile(codex.config, approval('preview_page', 'approval_mode = "approve"') + clash)
    const before = await codex.text()
    await assert.rejects(installTarget('codex', codex.options), error => reason.test(error.message) && error.message.includes(codex.config))
    assert.equal(await codex.text(), before)
    assert.equal(codex.state.plugin, undefined, 'found out before the plugin was added')
    await fs.access(path.join(codex.skill, 'SKILL.md'))
  }
  // Conflicting inline `tools = { ... }` on the same key path must reject instead of dropping approvals.
  {
    const codex = await codexHarness(t)
    await codex.legacy()
    await fs.appendFile(codex.config,
      'tools = { check_design = { approval_mode = "never" } }\n' +
      `[${PLUGIN_TABLE}.design-studio]\ntools = { preview_page = { approval_mode = "prompt" } }\n`)
    const before = await codex.text()
    await assert.rejects(installTarget('codex', codex.options), /already defined/)
    assert.equal(await codex.text(), before)
  }
})

test('a failed or interrupted removal of the 3.0 entry restores config.toml', async t => {
  const timeout = Object.assign(new Error('Command failed: codex mcp remove'), { killed: true, signal: 'SIGTERM', code: null, stderr: '' })
  const broken = Object.assign(new Error('codex failed'), { stderr: 'Error: failed to load bootstrap configuration\nduplicate key' })
  for (const [error, writes, reason] of [[broken, false, /failed to load bootstrap/], [timeout, true, /timed out/]]) {
    let fail = true
    const codex = await codexHarness(t, { async intercept(line, { config, text }) {
      if (!fail || line !== 'mcp remove design-studio') return
      assert.match(await text(), /tools\.preview_page/)
      if (writes) await fs.writeFile(config, '[half')
      throw error
    } })
    await codex.legacy()
    codex.state.market = { sourceType: 'git', source: 'https://github.com/OrderG-X/dsh-design-studio.git' }
    codex.state.plugin = { pluginId: 'design-studio@design-studio', name: 'design-studio', marketplaceName: 'design-studio', version: '3.1.0', installed: true, enabled: true }
    await fs.appendFile(codex.config, approval('preview_page', 'approval_mode = "approve"'))
    await fs.chmod(codex.config, 0o640)
    const before = await codex.text()
    await assert.rejects(installTarget('codex', codex.options), error => reason.test(error.message) && /is back to what it was/.test(error.message))
    assert.equal(await codex.text(), before)
    if (posix) assert.equal((await fs.stat(codex.config)).mode & 0o777, 0o640)
    await fs.access(path.join(codex.skill, 'SKILL.md'))
    fail = false
    assert.match((await installTarget('codex', codex.options)).text, /Removed the 3\.0 MCP entry/, 'running it again finishes the job')
    assert.doesNotMatch(await codex.text(), /^\[mcp_servers\.design-studio/m)
  }
})

test('a customized 3.0 entry stops the migration before anything changes', async t => {
  for (const edit of [
    text => text + 'startup_timeout_sec = 30\n', text => text + '[mcp_servers.design-studio.env]\nCUSTOM = "yes"\n',
    text => text.replace('"mcp"]', '"mcp","--session","mine"]'),
    text => text + '"startup_timeout_sec" = 30\ntools."preview_page".approval_mode = "never"\n',
    text => text + 'env . "CUSTOM" = "yes"\n', text => text + 'tools.preview_page.approval_mode = "never"\nenabled_tools = ["preview_page"]\n',
    text => text + '[["mcp_servers".design-studio.tools.preview_page]]\napproval_mode = "never"\n',
  ]) {
    const codex = await codexHarness(t)
    await codex.legacy()
    const config = edit(await codex.text())
    await fs.writeFile(codex.config, config)
    const { text } = await installTarget('codex', codex.options)
    assert.match(text, /Kept your customized design-studio entry[\s\S]*codex mcp remove design-studio/)
    assert.equal(await codex.text(), config)
    assert.equal(codex.state.plugin, undefined)
    await fs.access(path.join(codex.skill, 'SKILL.md'))
    await missing(codex.stage)
  }
  const foreign = await codexHarness(t)
  await fs.writeFile(foreign.config, '[mcp_servers.design-studio]\ncommand = "tool"\nargs = ["serve"]\n')
  await assert.rejects(installTarget('codex', foreign.options), /different design-studio/)
  assert.equal(foreign.state.plugin, undefined)
})

test('an edited 3.0 skill survives migration and plugin removal', async t => {
  const codex = await codexHarness(t)
  await codex.legacy()
  const file = path.join(codex.skill, 'SKILL.md')
  await fs.appendFile(file, '\nMy notes\n')
  assert.match((await installTarget('codex', codex.options)).text, /Kept your own ui-design skill/)
  assert.match(await fs.readFile(file, 'utf8'), /My notes/)
  assert.ok(codex.state.plugin)
  assert.match((await uninstallTarget('codex', codex.options)).text, /Removed the Codex plugin[\s\S]*contains your changes/)
  assert.deepEqual([codex.state.plugin, codex.state.market], [undefined, undefined])
  assert.match(await fs.readFile(file, 'utf8'), /My notes/)
  await missing(codex.stage)
})

test('Codex without plugins, or with a failing plugin install, falls back to the direct registration', async t => {
  for (const [setup, reason] of [[{ plugins: false }, /does not support plugins/], [{ failAdd: true }, /could not add the plugin \(Error: plugin cache is not writable\)/]]) {
    const codex = await codexHarness(t, setup)
    const { text } = await installTarget('codex', codex.options)
    assert.match(text, reason)
    assert.match(await codex.text(), /^\[mcp_servers\.design-studio\]$/m)
    await fs.access(path.join(codex.skill, 'SKILL.md'))
    assert.deepEqual([codex.state.plugin, codex.state.market], [undefined, undefined])
    await missing(codex.stage)
    await uninstallTarget('codex', codex.options)
    assert.doesNotMatch(await codex.text(), /design-studio/)
    await missing(codex.skill)
  }
})

test('a plugin installed from Git is left alone while the 3.0 leftovers are cleaned up', async t => {
  const codex = await codexHarness(t)
  await codex.legacy()
  codex.state.market = { sourceType: 'git', source: 'https://github.com/OrderG-X/dsh-design-studio.git' }
  codex.state.plugin = { pluginId: 'design-studio@design-studio', name: 'design-studio', marketplaceName: 'design-studio', version: '3.1.0', installed: true, enabled: true }
  const { text } = await installTarget('codex', codex.options)
  assert.match(text, /already has the plugin[\s\S]*Removed the 3\.0 MCP entry/)
  assert.equal(codex.state.market.sourceType, 'git')
  assert.ok(!codex.calls.some(call => /plugin (?:add|marketplace add|marketplace remove)/.test(call)))
  assert.match((await uninstallTarget('codex', codex.options)).text, /Kept the plugin/)
  assert.ok(codex.state.plugin)
})

test('a plugin which is turned off never costs the user the working 3.0 entry', async t => {
  const plugin = { pluginId: 'design-studio@team', name: 'design-studio', marketplaceName: 'team', version: '3.0.9', installed: true, enabled: false }
  const codex = await codexHarness(t)
  await codex.legacy()
  codex.state.plugin = plugin
  const before = await codex.text()
  const { text } = await installTarget('codex', codex.options)
  assert.match(text, /^codex install not finished[\s\S]*design-studio@team is installed but turned off[\s\S]*enabled = true[\s\S]*upgrade team[\s\S]*Kept the 3\.0 MCP entry/)
  assert.equal(await codex.text(), before)
  assert.ok(!codex.calls.some(call => /mcp remove|plugin (?:add|remove|marketplace (?:add|remove))/.test(call)), codex.calls.join('\n'))
  await fs.access(path.join(codex.skill, 'SKILL.md'))
  codex.state.plugin = { ...plugin, enabled: true }
  assert.match((await installTarget('codex', codex.options)).text, /install complete[\s\S]*Removed the 3\.0 MCP entry/)

  // Nothing registered and a plugin that is off: there is nothing to use, so this is no success.
  const bare = await codexHarness(t)
  bare.state.plugin = plugin
  await assert.rejects(installTarget('codex', bare.options), /turned off/)
  // Our own plugin is turned on again by adding it.
  const own = await codexHarness(t)
  await installTarget('codex', own.options)
  own.state.plugin.enabled = false
  assert.match((await installTarget('codex', own.options)).text, /Installed the Codex plugin/)
  assert.equal(own.state.plugin.enabled, true)
})

test('the 3.0 entry goes only once Codex lists the new plugin as installed and turned on', async t => {
  for (const [listed, reason] of [
    [() => [], /does not list it as installed/],
    [plugin => [{ ...plugin, installed: false }], /does not list it as installed/],
    [plugin => [{ ...plugin, installed: undefined }], /does not list it as installed/],
    [plugin => [{ ...plugin, pluginId: 'design-studio@team', marketplaceName: 'team' }], /does not list it as installed/],
    [plugin => [{ ...plugin, enabled: false }], /installed but turned off/],
    [plugin => [{ ...plugin, enabled: undefined }], /installed but turned off/],
    [() => undefined, /Could not read the Codex plugins/],
  ]) {
    let broken = true
    const setup = { intercept(line) {
      const { state } = codex
      if (broken && state.plugin && line === 'plugin list --marketplace design-studio --json') return { stdout: JSON.stringify({ installed: listed(state.plugin) }) }
    } }
    let codex = await codexHarness(t, setup)
    await codex.legacy()
    await fs.appendFile(codex.config, 'tools."preview_page".approval_mode = "never"\n')
    const before = await codex.text()
    const { text } = await installTarget('codex', codex.options).catch(error => ({ text: error.message }))
    assert.match(text, reason)
    assert.doesNotMatch(text, /install complete|Removed the 3\.0/)
    assert.ok(codex.calls.some(call => call.startsWith('codex plugin add')), 'the plugin was added before')
    assert.ok(!codex.calls.includes('codex mcp remove design-studio'))
    assert.ok((await codex.text()).startsWith(before), 'the working entry and its approvals stay')
    await fs.access(path.join(codex.skill, 'SKILL.md'))
    // 修好了再跑一次就走完
    broken = false
    assert.match((await installTarget('codex', codex.options)).text, /install complete[\s\S]*Removed the 3\.0 MCP entry.*moved its tool approvals/)
    assert.match(await codex.text(), /approval_mode = "never"/)

    broken = true
    codex = await codexHarness(t, setup)
    await assert.rejects(installTarget('codex', codex.options), reason, 'without a 3.0 entry there is nothing to use')
  }
})

test('only a missing plugin command counts as no plugin support', async t => {
  const timeout = () => { throw Object.assign(new Error('Command failed: codex plugin list --marketplace design-studio --json'), { killed: true, signal: 'SIGTERM', code: null, stderr: '' }) }
  const failures = [
    [timeout, /timed out/],
    [() => { throw Object.assign(new Error('spawn codex ETIMEDOUT'), { code: 'ETIMEDOUT' }) }, /timed out/],
    [() => ({ stdout: 'Updating…\n{"installed": [' }), /Could not read the Codex plugins/],
    // An answer without its list says nothing about what is installed.
    ...['{}', 'null', '[]', '{"installed":null,"marketplaces":{}}', '{"installed":[null],"marketplaces":["design-studio"]}']
      .map(stdout => [() => ({ stdout }), /Could not read the Codex plugins \(codex plugin (?:marketplace )?list(?: --marketplace \S+)? returned no valid (?:installed|marketplaces) list\)/]),
    [() => { throw Object.assign(new Error('codex failed'), { code: 1, stderr: 'Error: failed to load bootstrap configuration' }) }, /failed to load bootstrap/],
  ]
  for (const [fail, reason] of failures) {
    for (const query of ['plugin list --marketplace design-studio --json', 'plugin marketplace list --json']) {
      let failing = false
      const codex = await codexHarness(t, { intercept: line => failing && line === query ? fail() : undefined })
      await installTarget('codex', codex.options)
      failing = true
      const before = await codex.text()
      await assert.rejects(uninstallTarget('codex', codex.options), reason)
      await assert.rejects(installTarget('codex', codex.options), reason)
      assert.equal(await codex.text(), before)
      assert.ok(codex.state.plugin && codex.state.market)
      await fs.access(codex.stage)
    }
  }
  // What versions without plugins really say.
  for (const stderr of ["error: unrecognized subcommand 'plugin'", "error: unexpected argument 'list' found\n\nUsage: codex [OPTIONS] [PROMPT]", 'unknown command "plugin"']) {
    const old = await codexHarness(t, { intercept: line => { if (line.startsWith('plugin')) throw Object.assign(new Error('codex failed'), { code: 2, stderr }) } })
    assert.match((await installTarget('codex', old.options)).text, /does not support plugins/)
    assert.match((await uninstallTarget('codex', old.options)).text, /uninstall complete/)
    assert.doesNotMatch(await old.text(), /design-studio/)
  }
})

test('uninstall does not report success while the direct entry could not be removed', async t => {
  let failing = false
  const codex = await codexHarness(t, { intercept(line) {
    if (failing && line.startsWith('mcp get')) throw Object.assign(new Error('Command failed'), { killed: true, signal: 'SIGTERM', code: null, stderr: '' })
  } })
  await installTarget('codex', codex.options)
  failing = true
  await assert.rejects(uninstallTarget('codex', codex.options), /Removed the Codex plugin[\s\S]*Could not remove the direct registration \(the command timed out\)/)
})

test('Codex dry runs describe the plugin steps without running anything', async t => {
  const codex = await codexHarness(t)
  await codex.legacy()
  const before = await codex.text()
  assert.match((await installTarget('codex', { ...codex.options, dryRun: true })).text, /Dry run[\s\S]*'plugin' 'marketplace' 'add'[\s\S]*Remove the unmodified 3\.0 MCP entry/)
  assert.match((await uninstallTarget('codex', { ...codex.options, dryRun: true })).text, /Dry run[\s\S]*'plugin' 'remove'/)
  assert.deepEqual(codex.calls, [])
  assert.equal(await codex.text(), before)
  await missing(codex.stage)
  // Project scope has no plugins, so it still writes the project's config.toml.
  assert.doesNotMatch((await installTarget('codex', { ...codex.options, scope: 'project', dryRun: true })).text, /plugin' 'add/)
})

async function doctorHarness(t, { which = '', launchPath = '', ...deps } = {}) {
  const codex = await codexHarness(t)
  const { exec } = codex.options.deps
  const options = { ...codex.options, deps: { ...codex.options.deps, platform: 'darwin', detectBrowser: () => ({ bin: CHROME }), readRuntime: async () => null, ...deps,
    async exec(command, args, opts) {
      if (command === 'launchctl') return { stdout: (typeof launchPath === 'function' ? launchPath(codex.dir) : launchPath) + '\n' }
      if (args[0] === '-lc') { if (which) return { stdout: `welcome\n${which}\n` }; throw new Error('not found') }
      return exec(command, args, opts)
    } } }
  const check = async (name, extra) => (await runDoctor({ ...options, ...extra })).checks.find(entry => entry.name === name)
  return { ...codex, options, check }
}

test('doctor reports duplicate registrations for Codex and Claude Code', async t => {
  const doctor = await doctorHarness(t)
  const name = 'Host registrations'
  assert.deepEqual(await doctor.check(name), { name, required: false, ok: true, detail: 'No host registrations found' })
  await installTarget('codex', doctor.options)
  assert.match((await doctor.check(name)).detail, /^Codex plugin design-studio@design-studio$/)
  await fs.appendFile(doctor.config, '[mcp_servers."design-studio"]\ncommand = "node"\n')
  const codex = await doctor.check(name)
  assert.equal(codex.ok, false)
  assert.match(codex.detail, /both the plugin and a direct MCP entry.*install codex/)
  await fs.writeFile(doctor.config, '[plugins."design-studio@design-studio"]\nenabled = false\n[mcp_servers.design-studio]\ncommand = "node"\n')
  assert.equal((await doctor.check(name)).ok, true)
  await fs.writeFile(doctor.config, '')
  await writeJson(path.join(doctor.home, '.claude', 'settings.json'), { enabledPlugins: { 'design-studio@design-studio': true } })
  assert.equal((await doctor.check(name)).ok, true)
  await writeJson(path.join(doctor.home, '.claude.json'), { mcpServers: { 'design-studio': { command: 'node' } } })
  assert.match((await doctor.check(name)).detail, /Claude Code has both.*uninstall claude\.$/)
})

test('doctor checks whether a Codex app opened from the Dock can find Node', { skip: !posix }, async t => {
  const name = 'Node.js for desktop apps'
  const none = await (await doctorHarness(t)).check(name)
  // /usr/bin/node exists on some machines, and then Dock apps really can see it.
  assert.ok(none.ok ? /visible to apps/.test(none.detail) : /cannot find Node\.js[\s\S]*install codex/.test(none.detail), none.detail)
  const seen = await doctorHarness(t, { launchPath: dir => `/nowhere:${dir}` })
  assert.match((await seen.check(name)).detail, /visible to apps opened from the Dock/)
  const shell = await doctorHarness(t, { which: '/Users/me/.nvm/versions/node/v24/bin/node', launchPath: '/nowhere' })
  const login = await shell.check(name)
  assert.equal(login.ok, true)
  assert.match(login.detail, /^\/Users\/me\/\.nvm.*login shell.*install codex/)
  await installTarget('codex', shell.options)
  assert.match((await shell.check(name)).detail, /saved in the Codex plugin/)
  await fs.unlink(shell.node)
  const moved = await shell.check(name)
  assert.equal(moved.ok, false)
  assert.match(moved.detail, /no longer exists.*install codex/)
})

test('doctor reports whether the canvas can open without an address bar', async t => {
  const name = 'App window'
  const doctor = await doctorHarness(t)
  assert.deepEqual(await doctor.check(name), { name, required: false, ok: true, detail: 'Google Chrome opens the canvas without an address bar' })
  const ssh = await doctor.check(name, { env: { ...doctor.options.env, SSH_CONNECTION: 'x' } })
  assert.equal(ssh.ok, false)
  assert.match(ssh.detail, /SSH session\. The canvas link is printed/)
  const bare = await (await doctorHarness(t, { detectBrowser: () => ({ bin: null }) })).check(name)
  assert.match(bare.detail, /default browser\. Install Chrome/)
})
