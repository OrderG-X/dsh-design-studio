/**
 * Grok Build 桌面版的 Agent 窗口：它声明支持 MCP Apps，却不画。画布改开在它的浏览器面板里，
 * 画布发来的消息靠一条后台命令叫醒对话。所有对话共用一个 MCP 进程，也不说是哪个对话在调。
 */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { PassThrough } from 'node:stream'
import { after, test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'studio v32 $agents-')))
after(() => fs.rmSync(root, { recursive: true, force: true }))
process.env.DESIGN_STUDIO_HOME = path.join(root, 'studio')
process.env.DESIGN_STUDIO_OFFLINE = '1'
process.env.DESIGN_STUDIO_LOCK_DIR = path.join(root, 'locks')
const { startDaemon } = await import('../lib/standalone/daemon.js')
const { runMcpStdio, quote } = await import('../lib/standalone/mcp.js')
const { APP_MIME } = await import('../lib/standalone/mcp-app-resource.js')
const { FEEDBACK_SIGNAL, isWatched, watchFeedback } = await import('../lib/standalone/feedback-watch.js')
const { createOutbox, peekOutbox } = await import('../lib/standalone/outbox.js')
const { runCli } = await import('../lib/standalone/cli.js')
const { createBrowser, findBrowser } = await import('../lib/browser.js')
const { resolveStudioPaths } = await import('../lib/paths.js')

const HELLO = { protocolVersion: '2025-06-18', clientInfo: { name: 'Cursor', version: '1.0.0' },
  capabilities: { extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: [APP_MIME] } } } }
const LINK = /http:\/\/127\.0\.0\.1:\d+\/#\S+/

function project(name) {
  const dir = path.join(root, name)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'index.html'), `<!doctype html><title>${name}</title><p>${name}</p>`)
  return dir
}

async function until(fn, ms = 8000) {
  for (const deadline = Date.now() + ms; ;) {
    const value = await fn()
    if (value) return value
    if (Date.now() > deadline) assert.fail('Condition not met within ' + ms + ' ms')
    await delay(20)
  }
}

/** The host starts the server in /, as the Agents Window does. */
async function agents(t, paths, { host = 'cursor', hello = HELLO, cwd = '/' } = {}) {
  const stdin = new PassThrough(), stdout = new PassThrough(), stderr = new PassThrough().resume()
  const waiting = new Map()
  const lines = createInterface({ input: stdout })
  lines.on('line', line => { const message = JSON.parse(line); waiting.get(message.id)?.(message) })
  const at = process.cwd
  process.cwd = () => cwd
  t.after(() => { process.cwd = at })
  const server = runMcpStdio({ paths, workspace: cwd, host, stdin, stdout, stderr })
  const stop = () => { server.stop(); lines.close() }
  t.after(stop)
  let seq = 0
  const send = (method, params) => new Promise(resolve => {
    waiting.set(++seq, resolve)
    stdin.write(JSON.stringify({ jsonrpc: '2.0', id: seq, method, params }) + '\n')
  })
  const { result } = await send('initialize', hello)
  const tool = async (name, args = {}) => {
    const { result: reply } = await send('tools/call', { name, arguments: args })
    return { ...reply, text: reply.content.map(part => part.text).join('\n'), data: reply.structuredContent }
  }
  return { hello: result, send, tool, stop }
}

async function fixture(t, name, idleMs = 0) {
  const paths = resolveStudioPaths({ mode: 'standalone', home: root, rootDir: path.join(process.env.DESIGN_STUDIO_HOME, name) })
  const daemon = await startDaemon({ paths, idleMs })
  t.after(() => daemon.close())
  return { paths, daemon }
}

/** What the page does with the link: trade the ticket for a token, then hold the line. */
async function openCanvas(link) {
  const { origin, hash } = new URL(link)
  const params = new URLSearchParams(hash.slice(1))
  let headers = { Origin: origin, 'Content-Type': 'application/json' }
  const request = (route, body) => new Promise((resolve, reject) => {
    const req = http.request(origin + route, { method: body ? 'POST' : 'GET', headers }, resolve).on('error', reject)
    req.end(body && JSON.stringify(body))
  })
  const json = async (route, body) => {
    const response = await request(route, body)
    let text = ''
    for await (const chunk of response) text += chunk
    assert.equal(response.statusCode, 200, text)
    return JSON.parse(text)
  }
  const { token, sessionId } = await json('/standalone/api/exchange', { ticket: params.get('ticket') })
  headers = { ...headers, Authorization: 'Bearer ' + token }
  const hold = async (query = '') => {
    const line = await request('/standalone/api/pane' + query)
    assert.equal(line.statusCode, 200)
    return line.on('error', () => {}).resume()
  }
  let line = await hold()
  return {
    params, sessionId, close: () => line.destroy(), reopen: async query => { line = await hold(query) },
    status: () => json('/standalone/api/outbox/status?session=' + sessionId),
    say: text => json('/standalone/api/outbox', { sessionId, text }),
  }
}

const windows = process.platform === 'win32'

test('the Agents Window gets a panel canvas instead of an embedded one it would never draw', async t => {
  const { paths } = await fixture(t, 'list')
  const mcp = await agents(t, paths)
  assert.equal(mcp.hello.capabilities.resources, undefined)
  assert.match(mcp.hello.instructions, /the canvas opens in the panel next to this conversation/)
  const { result: { tools } } = await mcp.send('tools/list')
  const open = tools.find(tool => tool.name === 'open_studio')
  assert.equal(open._meta, undefined)
  assert.equal(tools.some(tool => tool.name.startsWith('studio_read') || tool.name.startsWith('studio_write')), false)
  // Every conversation goes through this one process, so every call names its project.
  for (const { name, inputSchema } of tools) assert.ok(inputSchema.required.includes('workspace') && inputSchema.properties.workspace, name)
  assert.ok(tools.find(tool => tool.name === 'finish_design_task').inputSchema.required.includes('taskId'))

  // A server registered by hand has no --host. The name of the client tells.
  const byHand = await agents(t, paths, { host: '', hello: { ...HELLO, clientInfo: { name: 'cursor-vscode', version: '1.0.0' } } })
  assert.match(byHand.hello.instructions, /the canvas opens in the panel next to this conversation/)
  // Others who declare MCP Apps keep the embedded canvas.
  const codex = await agents(t, paths, { host: 'codex', hello: { ...HELLO, clientInfo: { name: 'codex', version: '1' } } })
  assert.ok((await codex.send('tools/list')).result.tools.find(tool => tool.name === 'open_studio')._meta.ui.resourceUri)
  assert.equal((await codex.send('tools/list')).result.tools.some(tool => tool.inputSchema.required?.includes('workspace')), false)
})

test('two projects in one process never mix, and a project keeps its canvas when the process restarts', async t => {
  const { paths } = await fixture(t, 'projects')
  const one = project('one'), two = project('two')
  const mcp = await agents(t, paths)
  const first = await mcp.tool('preview_page', { target: path.join(one, 'index.html'), workspace: one })
  assert.ok(!first.isError, first.text)
  await mcp.tool('preview_page', { target: path.join(two, 'index.html'), workspace: two })
  // The other conversation was the last to name a project. This one forgot to.
  const lost = await mcp.tool('studio_context')
  assert.equal(lost.isError, true)
  assert.match(lost.text, /workspace/)
  const context = await mcp.tool('studio_context', { workspace: one })
  assert.equal(context.data.workspaceRoot, one)
  assert.match(JSON.stringify(context.data.target), /one/)
  assert.match(context.text, /open_studio/)
  assert.doesNotMatch(context.text, LINK)

  const { sessionId } = (await mcp.tool('open_studio', { workspace: one })).data
  mcp.stop()
  const next = await agents(t, paths)
  assert.equal((await next.tool('open_studio', { workspace: one })).data.sessionId, sessionId)
  assert.notEqual((await next.tool('open_studio', { workspace: two })).data.sessionId, sessionId)
})

test('a server started inside a project still asks which project a call is about', async t => {
  const { paths } = await fixture(t, 'inside')
  const one = project('inside one'), two = project('inside two')
  fs.writeFileSync(path.join(one, 'package.json'), '{}')
  const mcp = await agents(t, paths, { cwd: one })
  for (const { name, inputSchema } of (await mcp.send('tools/list')).result.tools) assert.ok(inputSchema.required.includes('workspace'), name)
  await mcp.tool('studio_context', { workspace: two })
  const lost = await mcp.tool('wait_for_feedback')
  assert.equal(lost.isError, true)
  assert.match(lost.text, /workspace/)
})

test('feedback beyond one batch is mentioned, because it does not wake again', async t => {
  const { paths } = await fixture(t, 'batch')
  const dir = project('batch')
  const mcp = await agents(t, paths)
  const canvas = await openCanvas(LINK.exec((await mcp.tool('open_studio', { workspace: dir })).text)[0])
  t.after(canvas.close)
  for (let i = 0; i < 11; i++) await canvas.say('改动 ' + i)
  const first = await mcp.tool('wait_for_feedback', { workspace: dir })
  assert.equal(first.data.items.length, 10)
  assert.match(first.text, /还有 1 条没领/)
  const rest = await mcp.tool('wait_for_feedback', { workspace: dir })
  assert.equal(rest.data.items.length, 1)
  assert.doesNotMatch(rest.text, /没领/)
})

test('open_studio lists what is left to do, and knows when the canvas is open or closed', async t => {
  const { paths } = await fixture(t, 'steps')
  const dir = project('steps')
  const mcp = await agents(t, paths)
  const opened = await mcp.tool('open_studio', { workspace: dir })
  assert.match(opened.text, /还要做 2 步/)
  assert.match(opened.text, /browser_tabs.*position 填 active/)
  assert.doesNotMatch(opened.text, /跳过/)
  assert.match(opened.text, /open_resource.*「steps \| Design Studio」/, 'the browser tool can be turned off')
  assert.match(opened.text, new RegExp(`notify_on_output.*\\^${FEEDBACK_SIGNAL}`))
  assert.doesNotMatch(JSON.stringify(opened.data), /ticket/)
  const canvas = await openCanvas(LINK.exec(opened.text)[0])
  t.after(canvas.close)
  assert.equal(canvas.params.get('pane'), '1')
  assert.equal(canvas.sessionId, opened.data.sessionId)

  const again = await mcp.tool('open_studio', { workspace: dir })
  // It may be open next to another conversation, and this one cannot be told apart. So the link is always there.
  assert.match(again.text, /还要做 2 步。只有你自己在这个对话里做过的那一步才能跳过/)
  // Nothing in the data hints at what others did: a model took their watcher for its own.
  assert.equal('alreadyOpen' in again.data || 'listening' in again.data, false)
  const elsewhere = await openCanvas(LINK.exec(again.text)[0])
  t.after(elsewhere.close)
  assert.equal(elsewhere.sessionId, opened.data.sessionId)
  assert.doesNotMatch((await mcp.tool('studio_context', { workspace: dir })).text, /画布还没打开/)

  canvas.close()
  elsewhere.close()
  await until(async () => !/跳过/.test((await mcp.tool('open_studio', { workspace: dir })).text))
})

test('the daemon stays while a canvas is open, and long enough for one to come back', async t => {
  const idleMs = 400
  const { paths, daemon } = await fixture(t, 'idle', idleMs)
  const mcp = await agents(t, paths)
  const canvas = await openCanvas(LINK.exec((await mcp.tool('open_studio', { workspace: project('idle') })).text)[0])
  t.after(canvas.close)
  mcp.stop()
  let gone = false
  daemon.closed.then(() => { gone = true })
  // Past the grace period of 15 seconds which polling gets, without waiting for it.
  const real = Date.now
  let ahead = 60_000
  Date.now = () => real() + ahead
  t.after(() => { Date.now = real })
  await delay(300)
  assert.equal(gone, false)
  canvas.close()
  await delay(300)
  assert.equal(gone, false, 'the canvas had no chance to connect again')
  await canvas.reopen()
  ahead += 60_000
  await delay(300)
  assert.equal(gone, false)
  canvas.close()
  await until(() => daemon.host.hasPanes() === false)
  await delay(50)
  ahead += 60_000
  await until(() => gone)
})

test('an open canvas does not hold up an upgrade', async t => {
  const { paths, daemon } = await fixture(t, 'busy')
  const mcp = await agents(t, paths)
  const canvas = await openCanvas(LINK.exec((await mcp.tool('open_studio', { workspace: project('busy') })).text)[0])
  t.after(canvas.close)
  canvas.close()
  await canvas.reopen('?v=1')
  await mcp.tool('studio_context', { workspace: project('busy') })
  const { connectDaemon } = await import('../lib/standalone/daemon.js')
  const client = await connectDaemon({ paths, autoStart: false })
  t.after(() => client.close())
  assert.deepEqual(await client.call('shutdownIfIdle', { instanceId: daemon.runtime.instanceId, version: '999.0.0' }), { ok: true })
  await daemon.closed
})

test('a message from the canvas wakes the conversation through the command open_studio gave', { skip: windows }, async t => {
  const { paths } = await fixture(t, 'wake')
  const dir = project('wake "it" $HOME `x`')
  const env = process.env.DESIGN_STUDIO_HOME
  process.env.DESIGN_STUDIO_HOME = paths.rootDir
  t.after(() => { process.env.DESIGN_STUDIO_HOME = env })
  const mcp = await agents(t, paths)
  const { text, data } = await mcp.tool('open_studio', { workspace: dir })
  const canvas = await openCanvas(LINK.exec(text)[0])
  t.after(canvas.close)
  assert.equal((await canvas.status()).waiters, 0)

  // Exactly the line a model would paste into its shell. Its home is not in the environment there.
  const command = text.split('\n').find(line => line.includes('--watch'))
  const { DESIGN_STUDIO_HOME, ...clean } = process.env
  const shell = spawn('/bin/sh', ['-c', 'exec ' + command.replace(/^(DESIGN_STUDIO_HOME="[^"]*") /, 'env $1 ')], { env: clean, stdio: ['ignore', 'pipe', 'inherit'] })
  t.after(() => shell.kill())
  let out = ''
  shell.stdout.on('data', chunk => { out += chunk })
  const signals = () => out.split('\n').filter(line => line.startsWith(FEEDBACK_SIGNAL))
  await until(() => isWatched(paths.runtimeDir, data.sessionId))
  assert.ok((await canvas.status()).waiters > 0, 'the canvas shows that somebody listens')
  assert.match((await mcp.tool('open_studio', { workspace: dir })).text, /监听也叫不醒这个对话[^]*--watch/)
  assert.equal(signals().length, 0)

  await canvas.say('把标题改大一点')
  await until(() => signals().length === 1)
  assert.doesNotMatch(out, /标题/, 'canvas text never goes through the terminal')
  const got = await mcp.tool('wait_for_feedback', { workspace: dir })
  assert.equal(got.data.items[0].text, '把标题改大一点')
  await mcp.tool('ack_feedback', { workspace: dir, leaseId: got.data.leaseId })
  assert.equal((await canvas.status()).pending, 0)
  // Nothing is left, and that must come back at once instead of blocking the conversation.
  const started = Date.now()
  assert.equal((await mcp.tool('wait_for_feedback', { workspace: dir })).data.items.length, 0)
  assert.ok(Date.now() - started < 3000)

  await canvas.say('再换个颜色')
  await until(() => signals().length === 2)
})

test('the watcher reads only, one of several speaks, and it ends when its host is gone or nothing happens', async () => {
  const paths = { rootDir: path.join(root, 'watch'), runtimeDir: path.join(root, 'watch', 'runtime'), outboxDir: path.join(root, 'watch', 'outbox') }
  const run = options => {
    const lines = []
    const stop = new AbortController()
    const done = watchFeedback({ paths, sessionId: 's', workspace: '/w', pollMs: 5, signal: stop.signal, stdout: { write: text => lines.push(text) }, ...options })
    return { signals: () => lines.filter(line => line.startsWith(FEEDBACK_SIGNAL)), lines, done, stop: () => stop.abort() }
  }
  const early = run()
  await delay(30)
  assert.equal(fs.existsSync(paths.outboxDir), false, 'no queue yet, and the watcher does not make one')
  const outbox = createOutbox({ dir: paths.outboxDir })
  outbox.enqueue({ sessionId: 's', text: 'a' })
  outbox.enqueue({ sessionId: 's', text: 'b' })
  await until(() => early.signals().length)
  await delay(50)
  assert.ok(early.signals().length <= 2, 'each new item is announced at most once')
  const said = early.signals().length

  // Another conversation opens the canvas. The feedback goes there from now on.
  let clock = Date.now()
  const late = run({ now: () => clock })
  await until(() => late.signals().length)
  await until(() => { clock += 5000; return true })
  assert.deepEqual(peekOutbox(paths.outboxDir, 's'), ['1', '2'])
  early.stop()
  assert.equal(await early.done, 'aborted')
  assert.equal(early.signals().length, said)
  assert.equal(isWatched(paths.runtimeDir, 's'), true, 'an earlier watcher does not take the heartbeat of the later one along')

  clock += 13 * 3600_000
  assert.equal(await late.done, 'idle')
  assert.equal(isWatched(paths.runtimeDir, 's'), false)

  let parent = 7
  const orphan = run({ parentPid: 7, currentParent: () => parent })
  parent = 1
  assert.equal(await orphan.done, 'orphaned')

  // A sandboxed command may read the queue but not write the heartbeat.
  const locked = path.join(root, 'locked')
  fs.writeFileSync(locked, '')
  const boxed = run({ paths: { ...paths, runtimeDir: locked } })
  await until(() => boxed.signals().length)
  boxed.stop()
  outbox.dispose()
})

test('an earlier watcher falls silent as soon as a later one runs', async () => {
  const paths = { rootDir: path.join(root, 'silent'), runtimeDir: path.join(root, 'silent', 'runtime'), outboxDir: path.join(root, 'silent', 'outbox') }
  const outbox = createOutbox({ dir: paths.outboxDir })
  let clock = 0
  const heard = { early: 0, late: 0 }
  const stop = new AbortController()
  const run = (name, now) => watchFeedback({ paths, sessionId: 's', workspace: '/w', pollMs: 5, signal: stop.signal, now,
    stdout: { write: text => { if (text.startsWith(FEEDBACK_SIGNAL)) heard[name]++ } } })
  const early = run('early', () => clock)
  const late = run('late', () => 0)
  // No time passes, so the early one would not look at the heartbeat by itself.
  outbox.enqueue({ sessionId: 's', text: 'a' })
  await until(() => heard.late === 1)
  await delay(50)
  assert.equal(heard.early, 0)
  stop.abort()
  await Promise.all([early, late])
  outbox.dispose()
})

test('feedback which comes back wakes again, also when the watcher it was meant for is gone', async () => {
  const paths = { rootDir: path.join(root, 'again'), runtimeDir: path.join(root, 'again', 'runtime'), outboxDir: path.join(root, 'again', 'outbox') }
  const outbox = createOutbox({ dir: paths.outboxDir })
  const run = () => {
    const stop = new AbortController()
    const watcher = { heard: 0, stop: () => stop.abort() }
    watcher.done = watchFeedback({ paths, sessionId: 's', workspace: '/w', pollMs: 5, signal: stop.signal,
      stdout: { write: text => { if (text.startsWith(FEEDBACK_SIGNAL)) watcher.heard++ } } })
    return watcher
  }
  const early = run()
  outbox.enqueue({ sessionId: 's', text: 'a' })
  await until(() => early.heard === 1)
  outbox.lease('s', { leaseMs: 100 }) // taken, never confirmed
  await until(() => early.heard === 2)

  const late = run()
  await until(() => late.heard === 1)
  outbox.enqueue({ sessionId: 's', text: 'b' })
  await until(() => late.heard === 2)
  assert.equal(early.heard, 2)
  late.stop()
  await late.done
  // Its conversation was closed before it could handle b.
  await until(() => early.heard === 3)
  early.stop()
  await early.done
  outbox.dispose()
})

test('a watcher which cannot read the queue does not claim to listen, and still ends', async () => {
  const paths = { runtimeDir: path.join(root, 'broken', 'runtime'), outboxDir: path.join(root, 'broken', 'outbox') }
  const outbox = createOutbox({ dir: paths.outboxDir })
  outbox.enqueue({ sessionId: 's', text: 'a' })
  const file = path.join(paths.outboxDir, fs.readdirSync(paths.outboxDir).find(name => name.endsWith('.json')))
  fs.writeFileSync(file, '{')
  let clock = Date.now()
  const done = watchFeedback({ paths, sessionId: 's', workspace: '/w', pollMs: 5, now: () => clock, stdout: { write() {} } })
  clock += 6000
  await delay(50)
  assert.equal(isWatched(paths.runtimeDir, 's'), false)
  clock += 13 * 3600_000
  assert.equal(await done, 'idle')
  outbox.dispose()
})

test('after the computer slept, feedback still wakes the conversation it belongs to', async () => {
  const paths = { runtimeDir: path.join(root, 'slept', 'runtime'), outboxDir: path.join(root, 'slept', 'outbox') }
  const outbox = createOutbox({ dir: paths.outboxDir })
  const heard = { early: 0, late: 0 }
  const stop = new AbortController()
  const run = (name, pollMs) => watchFeedback({ paths, sessionId: 's', workspace: '/w', pollMs, signal: stop.signal,
    stdout: { write: text => { if (text.startsWith(FEEDBACK_SIGNAL)) heard[name]++ } } })
  const early = run('early', 5)
  const late = run('late', 150) // the last to wake up
  outbox.enqueue({ sessionId: 's', text: 'a' })
  await until(() => heard.late === 1)
  // Taken, and given back before the watcher looked again.
  outbox.lease('s', { leaseMs: 1 })
  await until(() => heard.late === 2)

  const dir = path.join(paths.runtimeDir, 'watchers')
  const old = new Date(Date.now() - 60_000)
  fs.utimesSync(path.join(dir, fs.readdirSync(dir)[0]), old, old)
  outbox.enqueue({ sessionId: 's', text: 'b' })
  await until(() => heard.late === 3)
  assert.equal(heard.early, 0)
  stop.abort()
  await Promise.all([early, late])
  outbox.dispose()
})

test('paths are safe in both shells', () => {
  assert.equal(quote('a "b" $c `d` \\e', 'darwin'), '"a \\"b\\" \\$c \\`d\\` \\\\e"')
  assert.equal(quote('C:\\a \u201cb\u201d $c `d`', 'win32'), '"C:\\a `\u201cb`\u201d `$c ``d``"')
})

test('feedback --watch needs a session and never starts the daemon', async () => {
  const stderr = new PassThrough()
  const code = await runCli(['feedback', '--watch'], { cwd: root, stdout: new PassThrough(), stderr, connect: () => assert.fail('connected') })
  assert.equal(code, 1)
  assert.match(String(stderr.read()), /--session/)
})

test('in the panel the page has no bar of its own and stays connected', { skip: !findBrowser(), timeout: 60_000 }, async t => {
  const { paths } = await fixture(t, 'page')
  const dir = project('page')
  const mcp = await agents(t, paths)
  await mcp.tool('preview_page', { target: path.join(dir, 'index.html'), workspace: dir })
  const { text } = await mcp.tool('open_studio', { workspace: dir })
  const browser = createBrowser({ log() {} })
  t.after(() => browser.stop())
  await browser.withPage({ url: LINK.exec(text)[0], w: 500, h: 800 }, async page => {
    await until(() => page.eval(`!!document.querySelector('.ds-canvas iframe')`), 20_000)
    assert.equal(await page.eval(`document.querySelector('.ds-bar') === null`), true)
    assert.equal(await page.eval('location.hash'), '')
    assert.match((await mcp.tool('open_studio', { workspace: dir })).text, /跳过/)
  })
  await until(async () => !/跳过/.test((await mcp.tool('open_studio', { workspace: dir })).text))
})
