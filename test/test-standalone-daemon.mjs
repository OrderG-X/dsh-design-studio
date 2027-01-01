import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { PassThrough } from 'node:stream'
import { after, test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'studio-daemon-')))
after(() => fs.rmSync(root, { recursive: true, force: true }))
process.env.DESIGN_STUDIO_HOME = path.join(root, 'studio')
process.env.DESIGN_STUDIO_OFFLINE = '1'
process.env.DESIGN_STUDIO_LOCK_DIR = path.join(root, 'locks')
const { startDaemon, ensureDaemon, connectDaemon, readRuntime } = await import('../lib/standalone/daemon.js')
const { runCli } = await import('../lib/standalone/cli.js')
const { runMcpStdio, VERSION } = await import('../lib/standalone/mcp.js')
const { createSessionRegistry } = await import('../lib/standalone/sessions.js')
const { createIpcClient, createIpcServer, ipcPathFor } = await import('../lib/standalone/ipc.js')
const { resolveStudioPaths } = await import('../lib/paths.js')
const { studio } = await import('../lib/index.js')
const { createBrowser, findBrowser } = await import('../lib/browser.js')
const { createHub } = await import('../lib/serve.js')
const { sigOf } = await import('../lib/core.js')
const { STANDALONE_TOOLS } = await import('../lib/standalone/policy.js')
const API = '/dsh-design-studio/api/'
const S = '/standalone/api/'
const mode = file => fs.statSync(file).mode & 0o777
const workspace = name => {
  const dir = path.join(root, name)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html><p>Hello</p>')
  return dir
}
const pathsFor = name => resolveStudioPaths({ mode: 'standalone', home: root, rootDir: path.join(process.env.DESIGN_STUDIO_HOME, name) })
async function until(fn, ms = 3000) {
  const deadline = Date.now() + ms
  while (!await fn()) {
    if (Date.now() > deadline) assert.fail('Condition not met within ' + ms + ' ms')
    await delay(10)
  }
}

async function request(session, route, body, headers = {}) {
  const res = await fetch(session.consoleOrigin + route, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      ...(session.token ? { Authorization: 'Bearer ' + session.token } : {}),
      'Content-Type': 'application/json', Origin: session.consoleOrigin, 'Sec-Fetch-Site': 'same-origin', ...headers,
    },
    body: JSON.stringify(body),
  })
  const data = res.headers.get('content-type')?.includes('application/json') ? await res.json() : await res.text()
  return { status: res.status, data, headers: res.headers }
}

async function open(client, dir, sessionId) {
  const opened = await client.call('session.open', { workspace: dir, sessionId })
  const url = new URL(opened.url)
  const params = new URLSearchParams(url.hash.slice(1))
  assert.equal(url.origin + url.pathname + url.search, opened.consoleOrigin + '/')
  assert.equal(params.get('session'), opened.sessionId)
  const ticket = params.get('ticket')
  const exchange = await request(opened, S + 'exchange', { ticket })
  assert.equal(exchange.status, 200)
  assert.equal(exchange.data.sessionId, opened.sessionId)
  assert.equal(exchange.data.workspaceRoot, dir)
  assert.equal(exchange.data.capabilities.pubshare, true)
  const tool = (name, args = {}, options) => client.call('tool.call', { sessionId: opened.sessionId, name, args, owner: 'test' }, options)
  return { ...opened, ticket, token: exchange.data.token, tool }
}

async function fixture(t, name, idleMs, taskIdleMs) {
  const paths = pathsFor(name)
  const daemon = await startDaemon({ paths, idleMs, taskIdleMs })
  const client = await connectDaemon({ paths, autoStart: false })
  t.after(async () => { client.close(); await daemon.close() })
  return { daemon, client, paths }
}

async function stopDaemon(paths) {
  if (!readRuntime(paths)) return
  const client = await connectDaemon({ paths, autoStart: false })
  try { assert.deepEqual(await client.call('shutdown'), { ok: true }) }
  finally { client.close() }
  await until(() => !readRuntime(paths))
}

const setCookies = res => res.headers.getSetCookie?.() ?? res.headers.get('set-cookie')?.split(/,\s*(?=__ds_)/) ?? []
const cookiesOf = res => setCookies(res).map(cookie => cookie.split(';')[0]).join('; ')

async function previewCookies(url, prior = '') {
  const res = await fetch(url, { headers: { Accept: 'text/html', Cookie: prior } })
  await res.text()
  assert.equal(res.status, 200)
  return cookiesOf(res)
}

async function loginEra(origin, cookies) {
  const res = await fetch(origin + '/__dsh_design__/picker.js', { headers: { Cookie: cookies } })
  assert.equal(res.status, 200)
  return Number(/"era":(\d+)/.exec(await res.text())[1])
}

function giveLogin(origin, cookies, era, value, extra = {}) {
  // Use raw http so a missing Sec-Fetch-Mode is not synthesized by fetch().
  const headers = {
    Origin: origin, 'Content-Type': 'application/json', Cookie: cookies,
    'Sec-Fetch-Site': 'same-origin', 'Sec-Fetch-Dest': 'empty', ...extra,
  }
  for (const name of Object.keys(headers)) if (headers[name] === undefined) delete headers[name]
  return new Promise((resolve, reject) => {
    const req = http.request(origin + '/__dsh_design__/login', { method: 'POST', headers }, res => {
      res.resume()
      resolve(res.statusCode)
    })
    req.on('error', reject)
    req.end(JSON.stringify({ era, local: [['profile', value]], session: [['tab', value]] }))
  })
}

test('registry binds real directories, keeps concurrent writes and refuses a different workspace', () => {
  const paths = pathsFor('registry')
  const dir = paths.sessionsDir
  const first = createSessionRegistry({ dir, now: () => 17 })
  const second = createSessionRegistry({ dir, now: () => 24 })
  const a = workspace('reg-a'), b = workspace('reg-b')
  const alias = path.join(root, 'alias')
  fs.symlinkSync(a, alias, 'junction')
  assert.throws(() => first.open({}))
  assert.throws(() => first.open({ workspace: path.join(a, 'index.html') }))
  const row = first.open({ workspace: alias, sessionId: 'untrusted', label: '设计稿' })
  assert.notEqual(row.sessionId, 'untrusted')
  assert.equal(row.workspaceRoot, a)
  assert.equal(row.workspaceId, createHash('sha256').update(a).digest('hex'))
  second.open({ workspace: b })
  assert.throws(() => first.open({ workspace: b, sessionId: row.sessionId }), /mismatch/)
  assert.equal(second.open({ workspace: a, sessionId: row.sessionId }).lastSeenAt, 24)
  assert.equal(first.list().length, 2)
  assert.equal(first.list({ workspace: alias }).length, 1)
  assert.equal(first.get(row.sessionId).createdAt, 17)
  if (process.platform !== 'win32') {
    assert.equal(mode(dir), 0o700)
    assert.equal(mode(path.join(dir, 'sessions.json')), 0o600)
  }
  assert.equal(second.remove(row.sessionId), true)
  assert.equal(first.get(row.sessionId), null)
  assert.equal(second.touch(row.sessionId), null)
})

test('IPC multiplexes calls and aborts on cancel, timeout and disconnect', async t => {
  const socketPath = ipcPathFor(pathsFor('ipc').runtimeDir)
  let started = 0, aborted = 0
  const server = createIpcServer({ socketPath, handlers: {
    ping: async params => params,
    wait: (_, { signal }) => new Promise(resolve => {
      started++
      signal.addEventListener('abort', () => { aborted++; resolve('aborted') }, { once: true })
    }),
  } })
  await server.listen()
  const client = createIpcClient({ socketPath })
  t.after(async () => {
    client.close()
    await server.close()
    if (process.platform !== 'win32' && !socketPath.startsWith(root)) fs.rmdirSync(path.dirname(socketPath))
  })
  await assert.rejects(createIpcServer({ socketPath, handlers: {} }).listen(), { code: 'EADDRINUSE' })
  const ctrl = new AbortController()
  const waiting = client.call('wait', {}, { timeoutMs: 0, signal: ctrl.signal })
  const data = { text: '测试分片'.repeat(40000) }
  assert.deepEqual(await client.call('ping', data), data)
  ctrl.abort()
  await assert.rejects(waiting, { name: 'AbortError' })
  await until(() => aborted === 1)
  await assert.rejects(client.call('wait', {}, { timeoutMs: 40 }), { code: 'ETIMEDOUT' })
  await until(() => aborted === 2)
  await assert.rejects(client.call('constructor'), { code: -32601 })
  const pending = client.call('wait', {}, { timeoutMs: null })
  await until(() => started === 3)
  client.close()
  await assert.rejects(pending, { code: 'ECONNRESET' })
  await until(() => aborted === 3)
})

test('daemon authenticates every IPC frame, filters session listings and keeps its secret private', async t => {
  const { paths, client } = await fixture(t, 'ipc-auth')
  const { ipcPath, ipcSecret } = readRuntime(paths)
  assert.match(ipcSecret, /^[0-9a-f]{64}$/)
  if (process.platform !== 'win32') assert.equal(mode(path.join(paths.runtimeDir, 'runtime.json')), 0o600)
  const pong = await client.call('ping')
  assert.equal(pong.ipcSecret, undefined)
  assert.equal(pong.version, JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url))).version)
  for (const secret of [undefined, 'wrong', '0'.repeat(64)]) {
    // A second, valid frame in the same packet must not run after rejection.
    await new Promise((resolve, reject) => {
      const socket = net.connect(ipcPath, () => {
        socket.write(JSON.stringify({ id: 1, method: 'shutdown', secret }) + '\n' +
          JSON.stringify({ id: 2, method: 'ping', secret: ipcSecret }) + '\n')
      })
      socket.setTimeout(1000, () => socket.destroy(Error('Unauthenticated socket left open')))
      socket.on('data', () => reject(Error('Daemon answered an unauthenticated socket')))
      socket.on('error', e => { if (e.code !== 'ECONNRESET') reject(e) })
      socket.once('close', resolve)
    })
  }
  const a = await open(client, workspace('ipc-a'))
  await open(client, workspace('ipc-b'))
  await assert.rejects(client.call('session.list'), /workspace is required/)
  const filtered = await client.call('session.list', { workspace: a.workspaceRoot })
  assert.deepEqual(filtered.sessions.map(row => row.sessionId), [a.sessionId])
  const untrusted = createIpcClient({ socketPath: ipcPath })
  try { await assert.rejects(untrusted.call('ping'), { ipcTransport: true }) }
  finally { untrusted.close() }
})

test('daemon renews a cold start reservation and a superseded child cannot publish or remove it', async t => {
  const paths = pathsFor('startup')
  const file = path.join(paths.runtimeDir, 'starting.json')
  fs.mkdirSync(paths.runtimeDir, { recursive: true })
  fs.writeFileSync(file, JSON.stringify({ id: 'winner', expires: Date.now() + 1 }), { mode: 0o600 })
  await assert.rejects(startDaemon({ paths }, 'superseded'), /superseded/)
  assert.equal(JSON.parse(fs.readFileSync(file)).id, 'winner')
  assert.equal(readRuntime(paths), null)
  const lost = startDaemon({ paths }, 'winner')
  const renewed = JSON.parse(fs.readFileSync(file))
  assert.ok(renewed.expires - Date.now() > 25_000)
  fs.writeFileSync(file, JSON.stringify({ id: 'successor', expires: renewed.expires }))
  await assert.rejects(lost, /superseded/)
  assert.equal(readRuntime(paths), null)
  assert.equal(JSON.parse(fs.readFileSync(file)).id, 'successor')
  const pending = startDaemon({ paths }, 'successor')
  const daemon = await pending
  t.after(() => daemon.close())
  assert.equal(daemon.runtime.instanceId, 'successor')
  assert.equal(fs.existsSync(file), false)
})

test('20 cold starts in four processes share one live daemon, recover stale runtime and clean shutdown', async t => {
  const paths = pathsFor('concurrent')
  const script = `
    import { ensureDaemon } from '../lib/standalone/daemon.js'
    const paths = JSON.parse(process.argv[1])
    const results = await Promise.all(Array.from({ length: 5 }, () => ensureDaemon({ paths })))
    console.log(JSON.stringify(results))
  `
  const stop = () => stopDaemon(paths)
  t.after(stop)
  const all = (await Promise.all(Array.from({ length: 4 }, async () => {
    const { stdout } = await promisify(execFile)(process.execPath, ['--input-type=module', '-e', script, JSON.stringify(paths)], { cwd: new URL('./', import.meta.url) })
    return JSON.parse(stdout)
  }))).flat()
  assert.equal(all.length, 20)
  assert.equal(new Set(all.map(info => info.instanceId)).size, 1)
  assert.equal(new Set(all.map(info => info.pid)).size, 1)
  const info = all[0]
  assert.notEqual(info.pid, process.pid)
  assert.deepEqual(readRuntime(paths), info)
  if (process.platform !== 'win32') {
    assert.equal(mode(path.join(paths.runtimeDir, 'runtime.json')), 0o600)
    assert.equal(mode(info.ipcPath), 0o600)
  }
  await stop()
  assert.equal(fs.existsSync(info.ipcPath), false)
  await assert.rejects(connectDaemon({ paths, autoStart: false }))
  fs.writeFileSync(path.join(paths.runtimeDir, 'runtime.json'), JSON.stringify(info))
  if (process.platform !== 'win32') {
    // Simulate a crashed listener which could not unlink its socket.
    fs.mkdirSync(path.dirname(info.ipcPath), { recursive: true, mode: 0o700 })
    const crash = "require('node:net').createServer().listen(process.argv[1], () => process.exit(0))"
    await promisify(execFile)(process.execPath, ['-e', crash, info.ipcPath])
    assert.ok(fs.lstatSync(info.ipcPath).isSocket())
  }
  const next = await ensureDaemon({ paths })
  assert.notEqual(next.instanceId, info.instanceId)
  assert.notEqual(next.ipcSecret, info.ipcSecret)
  await stop()
  assert.deepEqual(fs.readdirSync(paths.runtimeDir), [])
})

test('version upgrades wait for busy tasks and in-flight calls, then replace one idle daemon', async t => {
  const paths = pathsFor('upgrade')
  const old = await startDaemon({ paths, version: '0.0.1', idleMs: 0 })
  const client = await connectDaemon({ paths, autoStart: false })
  t.after(async () => { client.close(); await old.close(); await stopDaemon(paths) })
  const a = await open(client, workspace('upgrade-a'))
  const busy = async () => {
    const current = await ensureDaemon({ paths })
    assert.equal(current.instanceId, old.runtime.instanceId)
    assert.equal(current.version, '0.0.1')
    assert.equal(current.upgradePending, true)
  }
  const { taskId } = (await a.tool('begin_design_task')).structuredContent
  await busy()
  assert.equal((await a.tool('finish_design_task', { taskId })).isError, false)
  const wait = a.tool('wait_for_feedback', { timeoutMs: 5000 })
  await until(() => old.outbox.status(a.sessionId).waiters === 1)
  await busy()
  await request(a, S + 'outbox', { text: 'wake' })
  assert.equal((await wait).structuredContent.items[0].text, 'wake')
  const previewOrigins = old.host.previewOrigins
  let entered, resume
  const inside = new Promise(resolve => { entered = resolve })
  const paused = new Promise(resolve => { resume = resolve })
  old.host.previewOrigins = async () => { entered(); await paused; return previewOrigins() }
  const page = request(a, '/')
  try {
    await inside
    await busy()
  } finally {
    resume()
    old.host.previewOrigins = previewOrigins
    assert.equal((await page).status, 200)
  }
  assert.deepEqual(await client.call('shutdownIfIdle', { instanceId: 'wrong' }), { ok: false })
  const upgraded = await Promise.all([ensureDaemon({ paths }), ensureDaemon({ paths })])
  await old.closed
  assert.equal(upgraded[0].version, VERSION)
  assert.notEqual(upgraded[0].instanceId, old.runtime.instanceId)
  assert.deepEqual(upgraded[0], upgraded[1])
  assert.deepEqual(upgraded[0], readRuntime(paths))
  if (process.platform === 'linux') {
    assert.equal(fs.realpathSync('/proc/' + upgraded[0].pid + '/cwd'), fs.realpathSync(paths.runtimeDir))
  }
})

test('a detached daemon resolves a relative home before moving its working directory', async t => {
  const paths = pathsFor('relative-home')
  const relative = resolveStudioPaths({ mode: 'standalone', home: root, rootDir: path.relative(process.cwd(), paths.rootDir) })
  t.after(() => stopDaemon(paths))
  const info = await ensureDaemon({ paths: relative })
  assert.deepEqual(info, readRuntime(paths))
  if (process.platform === 'darwin' && fs.existsSync('/usr/sbin/lsof')) {
    const { stdout } = await promisify(execFile)('/usr/sbin/lsof', ['-a', '-p', String(info.pid), '-d', 'cwd', '-Fn'])
    assert.ok(stdout.split('\n').includes('n' + fs.realpathSync(paths.runtimeDir)))
  }
})

test('first MCP tool after actual idle shutdown starts a fresh daemon on the same session', { timeout: 15000 }, async t => {
  const paths = pathsFor('mcp-reconnect')
  const old = await startDaemon({ paths, idleMs: 300 })
  const stdin = new PassThrough(), stdout = new PassThrough()
  const lines = createInterface({ input: stdout })
  const replies = lines[Symbol.asyncIterator]()
  const server = runMcpStdio({ paths, workspace: workspace('mcp-reconnect-a'), stdin, stdout })
  t.after(async () => {
    server.stop()
    stdin.destroy()
    stdout.end()
    lines.close()
    await old.close()
    await stopDaemon(paths)
  })
  async function context(id) {
    stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'studio_context' } }) + '\n')
    const { result } = JSON.parse((await replies.next()).value)
    assert.ok(!result.isError, JSON.stringify(result))
    return result.structuredContent.sessionId
  }
  const sessionId = await context(1)
  assert.ok(sessionId)
  await until(() => !readRuntime(paths))
  await old.closed
  assert.equal(await context(2), sessionId)
  assert.notEqual(readRuntime(paths).instanceId, old.runtime.instanceId)
})

test('console exchange, CSP, static allowlist, session grants, workspace and route admission', async t => {
  const { client } = await fixture(t, 'security')
  const a = await open(client, workspace('api-a')), b = await open(client, workspace('api-b'))
  assert.notEqual(a.sessionId, b.sessionId)
  assert.equal((await client.call('session.list', { workspace: a.workspaceRoot })).sessions.length, 1)
  await assert.rejects(client.call('session.open', { workspace: b.workspaceRoot, sessionId: a.sessionId }))
  const fresh = await client.call('session.url', { sessionId: a.sessionId })
  assert.notEqual(fresh.url, a.url)
  assert.equal((await request(a, S + 'exchange', { ticket: a.ticket })).status, 401)
  assert.equal((await request(a, S + 'capabilities')).data.workspaceRoot, a.workspaceRoot)
  assert.equal((await request(a, S + 'capabilities?sessionId=' + b.sessionId)).status, 403)
  assert.equal((await request(a, API + 'state?session=' + b.sessionId)).status, 403)
  assert.equal((await request(a, API + 'open', { session: b.sessionId, target: 'index.html' })).status, 403)
  assert.equal((await request(a, S + 'outbox', { sessionId: b.sessionId, text: 'wrong' })).status, 403)
  assert.equal((await request(fresh, API + 'state', undefined, { 'X-Admitted': 'owner' })).status, 401)
  assert.equal((await request(a, API + 'state', undefined, { Origin: b.consoleOrigin + '.invalid' })).status, 403)
  for (const [route, params] of [['toggle', { enabled: false }], ['frames', { action: 'reveal' }], ['works', { op: 'empty' }], ['works', { op: 'relocate', id: 'x', to: b.workspaceRoot }],
    ['muse', { id: 'x', dest: b.workspaceRoot }], ['impl', { path: path.join(b.workspaceRoot, 'index.html') }]]) {
    assert.equal((await request(a, API + route, params)).status, 403, route)
  }
  // Nothing is open yet: these are on, and have nothing to work with. No file of another project is ever shown.
  for (const [route, params] of [['pubshare', { on: false }], ['reveal', { path: path.join(b.workspaceRoot, 'index.html') }], ['browser', { path: 'a' }]]) {
    const res = await request(a, API + route, params)
    assert.ok(route === 'pubshare' ? ![403, 405].includes(res.status) : [400, 404].includes(res.status), route + ' ' + res.status)
  }
  assert.equal((await request(a, API + 'frames?op=reveal')).status, 403)
  fs.symlinkSync(b.workspaceRoot, path.join(a.workspaceRoot, 'linked'), 'junction')
  for (const target of [b.workspaceRoot, '../api-b/index.html', 'linked/index.html', 'http://example.com:5173']) {
    assert.equal((await request(a, API + 'open', { target })).status, 403)
    assert.equal((await a.tool('preview_page', { target })).isError, true)
  }
  assert.equal((await request(a, API + 'project?dest=' + encodeURIComponent(b.workspaceRoot))).status, 403)
  assert.equal((await request(a, API + 'before', { project: b.workspaceRoot })).status, 403)
  assert.equal((await request(a, API + 'open', { target: '.', padding: ' '.repeat(65536) })).status, 400)
  assert.equal((await request(a, API + 'works', { op: 'hide', dir: b.workspaceRoot })).status, 403)
  const emptyPage = await request(fresh, '/')
  const framePolicy = emptyPage.headers.get('content-security-policy').match(/frame-src [^;]+/)[0]
  assert.ok(!framePolicy.includes('*'))
  const ok = await request(a, API + 'open', { target: 'index.html' })
  assert.equal(ok.status, 200)
  assert.ok(framePolicy.split(' ').includes(ok.data.origin), 'an already loaded canvas must permit the new origin')
  assert.equal(ok.data.target.file, path.join(a.workspaceRoot, 'index.html'))
  assert.equal((await request(b, API + 'state')).data.target, null)
  const aWorks = (await request(a, API + 'works')).data.works
  assert.equal(aWorks.length, 1)
  assert.equal((await request(b, API + 'works')).data.works.length, 0)
  assert.equal((await request(b, API + 'works', { op: 'hide', workId: aWorks[0].id })).status, 404)
  assert.equal((await request(b, API + 'workthumb?id=' + aWorks[0].id)).status, 404)
  assert.notEqual((await request(b, API + 'open', { workId: aWorks[0].id })).status, 200)
  const grant = (await request(a, S + 'grant', { pathname: API + 'state' })).data.grant
  assert.ok(grant)
  assert.equal((await request(fresh, API + 'state?_grant=' + grant)).data.target.file, ok.data.target.file)
  assert.equal((await request(fresh, API + 'state?_grant=' + grant + '&session=' + b.sessionId)).status, 403)
  assert.equal((await request(fresh, API + 'works?_grant=' + grant)).status, 403)
  const page = await request(fresh, '/')
  const nonce = page.data.match(/name="ds-nonce" content="([^"]+)"/)?.[1]
  assert.ok(nonce)
  assert.ok(page.headers.get('content-security-policy').includes("'nonce-" + nonce + "'"))
  assert.ok(page.headers.get('content-security-policy').includes(ok.data.origin))
  assert.equal(page.headers.get('referrer-policy'), 'no-referrer')
  assert.equal((await request(fresh, '/standalone/web/vendor/react.production.min.js')).status, 200)
  assert.equal((await request(fresh, '/standalone/web/client.js')).status, 200)
  assert.equal((await request(fresh, '/standalone/web/daemon.js')).status, 404)
  assert.equal((await request(fresh, '/standalone/web/..%2Fdaemon.js')).status, 404)
  assert.deepEqual((await client.call('tool.list')).tools.map(t => t.name).sort(), [...STANDALONE_TOOLS].sort())
  assert.equal((await a.tool('publish_design')).isError, true)
  const moved = path.join(root, 'api-moved')
  fs.renameSync(a.workspaceRoot, moved)
  fs.symlinkSync(b.workspaceRoot, a.workspaceRoot, 'junction')
  assert.equal((await fetch(ok.data.url)).status, 403)
  assert.equal((await request(a, API + 'state')).status, 403)
})

test('feedback wakes a blocked IPC call, remains unread until ack, and cancels without leasing', async t => {
  const { daemon, client } = await fixture(t, 'feedback')
  const a = await open(client, workspace('feedback-a')), b = await open(client, workspace('feedback-b'))
  const status = () => daemon.outbox.status(a.sessionId)
  const feedback = a.tool('wait_for_feedback', { timeoutMs: 30000 })
  await until(() => status().waiters === 1)
  const params = { text: '保存这次修改', kind: 'fix', requestId: 'one', workspaceId: b.workspaceId }
  const sent = await request(a, S + 'outbox', params)
  assert.equal(sent.data.item.workspaceId, a.workspaceId)
  assert.equal((await request(a, S + 'outbox', params)).data.deduped, true)
  const { structuredContent: batch } = await feedback
  assert.equal(batch.items[0].id, sent.data.item.id)
  assert.equal(batch.items[0].leaseOwner, 'test')
  assert.equal(batch.timedOut, false)
  assert.equal(batch.aborted, false)
  assert.equal((await a.tool('studio_context')).structuredContent.outbox.unread, 1)
  assert.equal((await b.tool('wait_for_feedback', { immediate: true })).structuredContent.items.length, 0)
  assert.equal((await b.tool('ack_feedback', { leaseId: batch.leaseId })).isError, true)
  assert.equal((await request(a, S + 'outbox/status')).data.leased, 1)
  assert.deepEqual((await a.tool('ack_feedback', { leaseId: batch.leaseId })).structuredContent.ackedIds, [sent.data.item.id])
  assert.equal((await request(a, S + 'outbox/status')).data.items.length, 0)
  const cancel = new AbortController()
  const wait = a.tool('wait_for_feedback', {}, { signal: cancel.signal })
  await until(() => status().waiters === 1)
  cancel.abort()
  await assert.rejects(wait, { name: 'AbortError' })
  await until(() => status().waiters === 0)
  await request(a, S + 'outbox', { text: '第二次' })
  assert.equal(status().pending, 1)
  assert.equal((await a.tool('wait_for_feedback', { immediate: true })).structuredContent.items[0].text, '第二次')
})

test('studio_context previews only pending feedback and IPC release returns a lease immediately', async t => {
  const { client, daemon } = await fixture(t, 'release')
  const a = await open(client, workspace('release-a'))
  const text = '反馈'.repeat(120) + 'secret-tail'
  const sent = (await request(a, S + 'outbox', { text })).data.item
  const summary = await a.tool('studio_context')
  assert.equal(summary.structuredContent.outbox.pending, 1)
  assert.match(summary.text, /反馈预览.*…/)
  assert.match(summary.text, /wait_for_feedback/)
  assert.ok(!JSON.stringify(summary).includes('secret-tail'))
  assert.ok(!JSON.stringify(summary).includes(sent.id))
  const receive = async () => (await a.tool('wait_for_feedback', { immediate: true })).structuredContent
  const batch = await receive()
  assert.equal(batch.items[0].text, text)
  assert.deepEqual((await a.tool('studio_context')).structuredContent.feedback, [])
  const release = leaseId => client.call('outbox.release', { sessionId: a.sessionId, leaseId, ids: [sent.id] })
  await assert.rejects(release(undefined), /leaseId/)
  assert.equal((await release('wrong')).ok, false)
  assert.equal(daemon.outbox.status(a.sessionId).leased, 1)
  assert.deepEqual((await release(batch.leaseId)).releasedIds, [sent.id])
  const again = await receive()
  assert.notEqual(again.leaseId, batch.leaseId)
  assert.equal(again.items[0].id, sent.id)
})

test('tool activity renews only that session’s feedback leases', async t => {
  const { client, daemon } = await fixture(t, 'renew-feedback')
  const a = await open(client, workspace('renew-a')), b = await open(client, workspace('renew-b'))
  for (const s of [a, b]) {
    await request(s, S + 'outbox', { text: 'keep working' })
    daemon.outbox.lease(s.sessionId, { leaseMs: 5000 })
  }
  const expiry = s => daemon.outbox.list(s.sessionId).items[0].leaseExpiresAt
  const before = expiry(b)
  const start = Date.now()
  assert.equal((await a.tool('studio_context')).isError, false)
  assert.ok(expiry(a) >= start + 600_000)
  assert.equal(expiry(b), before)
})

test('MCP task times out without disconnect, refreshed by tools but not console polling', async t => {
  const { client, daemon } = await fixture(t, 'mcp-task-idle', 0, 400)
  const a = await open(client, workspace('mcp-task-idle-a'))
  await a.tool('preview_page', { target: '.' })
  const { sessionId } = a
  const started = await client.call('tool.call', { sessionId, name: 'begin_design_task', owner: 'mcp' })
  assert.ok(started.structuredContent.taskId)
  assert.equal(studio.tracker.snapshot(sessionId).rootBusy, true)
  await delay(240)
  assert.equal((await a.tool('studio_context')).isError, false)
  await delay(220)
  assert.equal((await request(a, API + 'state')).data.busy, true)
  await until(async () => !(await request(a, API + 'state')).data.busy)
  const snap = studio.tracker.snapshot(sessionId)
  assert.equal(snap.end, 'aborted')
  assert.equal(snap.taskSeq, 1)
  assert.equal(snap.rootBusy, false)
  assert.equal(snap.activeTask, null)
  assert.equal(daemon.host.hasActiveTasks(), false)
  assert.ok((await client.call('ping')).ok)
})

test('console task cancel requires the matching bearer and releases busy exactly once', async t => {
  const { client, daemon } = await fixture(t, 'task-cancel')
  const a = await open(client, workspace('task-cancel-a')), b = await open(client, workspace('task-cancel-b'))
  await a.tool('preview_page', { target: '.' })
  const first = (await a.tool('begin_design_task')).structuredContent
  const other = (await b.tool('begin_design_task')).structuredContent
  const cancel = S + 'task/cancel'
  assert.equal((await request({ ...a, token: '' }, cancel, {})).status, 401)
  assert.equal((await request(b, cancel, { session: a.sessionId })).status, 403)
  assert.equal((await request(b, cancel, { sessionId: a.sessionId })).status, 403)
  assert.equal((await request(b, cancel + '?session=' + a.sessionId, {})).status, 403)
  assert.equal((await request(a, API + 'state')).data.busy, true)
  assert.deepEqual((await request(a, cancel, { session: a.sessionId })).data, { ok: true, cancelled: true, taskSeq: 1 })
  assert.deepEqual((await request(a, cancel, {})).data, { ok: true, cancelled: false, taskSeq: 1 })
  const snap = studio.tracker.snapshot(a.sessionId)
  assert.equal(snap.busy, false)
  assert.equal(snap.rootBusy, false)
  assert.equal(snap.end, 'aborted')
  assert.equal(studio.tracker.snapshot(b.sessionId).activeTask.id, other.taskId)
  const second = (await a.tool('begin_design_task')).structuredContent
  assert.equal((await a.tool('finish_design_task', { taskId: first.taskId })).isError, true)
  assert.equal(studio.tracker.snapshot(a.sessionId).activeTask.id, second.taskId)
  assert.equal((await request(a, cancel, {})).data.taskSeq, 2)
  assert.equal((await request(b, cancel, {})).data.cancelled, true)
  assert.equal(daemon.host.hasActiveTasks(), false)
})

test('task lifecycle, non-consuming reminders, native changes receipt, rules and pending fix notes', async t => {
  const { client } = await fixture(t, 'tasks')
  const a = await open(client, workspace('tasks-a')), b = await open(client, workspace('tasks-b'))
  fs.writeFileSync(path.join(a.workspaceRoot, 'rules.md'), '保持蓝色标题')
  fs.writeFileSync(path.join(a.workspaceRoot, 'fix-notes.json'), JSON.stringify([
    { id: 'open', page: 'index.html', detail: '增大标题' }, { id: 'done', page: 'index.html', detail: '已完成', status: 'resolved' },
  ]))
  assert.ok(studio.annotations > 0 && studio.defaultOn > 0 && studio.offline > 0)
  const { taskId } = (await a.tool('begin_design_task', { label: '首屏' })).structuredContent
  assert.ok(taskId)
  assert.equal((await a.tool('begin_design_task')).isError, true)
  const preview = await a.tool('preview_page', { target: '.' })
  assert.equal(preview.isError, false, preview.text)
  const { targetKey, canvasUrl } = preview.structuredContent
  assert.ok(canvasUrl.includes('/#ticket='))
  assert.equal((await request(a, API + 'state')).data.busy, true)
  assert.equal((await a.tool('finish_design_task', { taskId: 'past' })).isError, true)
  assert.equal((await a.tool('finish_design_task')).structuredContent.reason, 'moved')
  const finished = (await a.tool('finish_design_task', { taskId })).structuredContent
  assert.equal(finished.status, 'done')
  assert.equal(finished.taskSeq, 1)
  const edit = await request(a, API + 'edit', {
    targetKey, key: 'index.html', before: 'Hello', after: 'World', sig: sigOf('<!doctype html><p>Hello</p>'),
  })
  assert.equal(edit.data.ok, true, JSON.stringify(edit.data))
  const context = await a.tool('studio_context')
  assert.match(context.text, /保持蓝色标题/)
  assert.deepEqual(context.structuredContent.fixNotes.map(n => n.id), ['open'])
  assert.equal(context.structuredContent.unreadChanges, 1)
  const read = await a.tool('read_design_changes', { targetKey })
  const { receipt, entries } = read.structuredContent
  assert.ok(receipt && read.text.includes(receipt))
  assert.equal(entries.length, 1)
  assert.equal((await b.tool('ack_feedback', { changeReceipt: receipt })).isError, true)
  assert.equal((await a.tool('studio_context')).structuredContent.unreadChanges, 1)
  assert.equal((await a.tool('ack_feedback', { changeReceipt: receipt })).structuredContent.changes.ok, true)
  assert.equal((await a.tool('studio_context')).structuredContent.unreadChanges, 0)
})

test('two sessions previewing one dev port keep cookies, storage and screenshots separate', async t => {
  const { client } = await fixture(t, 'dev')
  const dev = http.createServer((req, res) => {
    if (req.url === '/who') return res.end(req.headers.cookie || '')
    res.writeHead(200, { 'Content-Type': 'text/html', 'Set-Cookie': 'sid=' + req.url.slice(1) + '; Path=/; HttpOnly' })
    res.end('<!doctype html><p>Dev</p>')
  })
  await new Promise(resolve => dev.listen(0, '127.0.0.1', resolve))
  t.after(() => { dev.closeAllConnections(); dev.close() })
  const port = dev.address().port
  const a = await open(client, workspace('dev-a')), b = await open(client, workspace('dev-b'))
  const [ta, tb] = await Promise.all([
    a.tool('preview_page', { target: 'http://127.0.0.1:' + port + '/a' }),
    request(b, API + 'open', { target: 'localhost:' + port + '/b' }),
  ])
  assert.ok(!ta.isError, ta.text)
  assert.equal(tb.status, 200)
  const left = new URL(ta.structuredContent.url).origin, right = tb.data.origin
  assert.notEqual(left, right)
  const sa = a.workspaceId + ':' + a.sessionId, sb = b.workspaceId + ':' + b.sessionId
  const [leftCookies, rightCookies] = await Promise.all([previewCookies(ta.structuredContent.url), previewCookies(tb.data.url)])
  const cookies = leftCookies + '; ' + rightCookies + '; unrelated=ignored'
  const who = async origin => (await fetch(origin + '/who', { headers: { Cookie: cookies } })).text()
  assert.equal(await who(left), 'sid=a')
  assert.equal(await who(right), 'sid=b')
  const eraA = await loginEra(left, cookies), eraB = await loginEra(right, cookies)
  const loginA = () => giveLogin(left, cookies, eraA, 'alice')
  const loginB = () => giveLogin(right, cookies, eraB, 'bob')
  for (const [cookie, extra] of [
    ['sid=forged', { 'Sec-Fetch-Dest': undefined }], ['sid=forged', {}], [rightCookies, {}],
    [leftCookies, { 'Sec-Fetch-Dest': undefined }], [leftCookies, { 'Sec-Fetch-Site': undefined }],
    [leftCookies, { 'Sec-Fetch-Site': 'cross-site' }], [leftCookies, { 'Sec-Fetch-Dest': 'document' }],
    [leftCookies, { Origin: right }],
  ]) {
    assert.equal(await giveLogin(left, cookie, eraA, 'forged', extra), 403)
    assert.equal(studio.loginFor(port, sa), null)
  }
  assert.equal(await loginA(), 204)
  assert.equal(studio.loginFor(port, sb), null)
  assert.equal(await loginB(), 204)
  assert.deepEqual(studio.loginFor(left, sa).cookies.map(c => c.name), ['sid'])
  assert.equal(studio.loginFor(left, sa).cookies[0].value, 'a')
  assert.equal(studio.loginFor(right, sb).cookies[0].value, 'b')
  assert.equal(studio.loginFor(port, sa).local[0][1], 'alice')
  assert.equal(studio.loginFor(port, sb).session[0][1], 'bob')
  assert.equal(studio.loginFor(port), null)
  const another = await open(client, a.workspaceRoot)
  const third = await another.tool('preview_page', { target: port })
  assert.notEqual(new URL(third.structuredContent.url).origin, left)
  assert.equal(studio.loginFor(port, another.workspaceId + ':' + another.sessionId), null)
  assert.equal(studio.loginFor(right, sa), null)
  assert.equal(studio.loginFor(left, sb), null)
  assert.equal((await b.tool('preview_page', { target: left })).isError, true)
  assert.equal((await b.tool('preview_page', { target: a.consoleOrigin })).isError, true)

  const browser = studio.browser
  const seen = []
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xdb, 0xff, 0xd9])
  studio.browser = {
    available: () => true,
    async withPage({ url, login }, fn) {
      seen.push([new URL(url).origin, login.cookies[0].value, login.local[0][1], login.session[0][1]])
      return fn({
        async eval(expr) {
          if (expr.includes('.check(')) return { issues: [{ type: 'overflow', sel: 'p', sev: 2, px: 85 }] }
          if (expr.includes('.crop(')) return { x: 5, y: 10, w: 40, h: 50 }
          if (expr.includes('.info()')) return { title: 'dev', page: 1 }
          if (expr.includes('.links()')) return []
          return true
        },
        shot: async () => jpeg,
      })
    },
  }
  try {
    const [look, check] = await Promise.all([a.tool('look_design', { size: '320x640' }), b.tool('check_design', { sizes: ['320x640'] })])
    for (const output of [look, check]) {
      assert.equal(output.isError, false, output.text)
      assert.deepEqual(output.images, [{ data: jpeg.toString('base64'), mimeType: 'image/jpeg' }], output.text)
      assert.equal(output.structuredContent.outbox.unread, 0)
    }
    assert.ok(seen.length >= 3)
    for (const row of seen) assert.deepEqual(row, row[0] === left ? [left, 'a', 'alice', 'alice'] : [right, 'b', 'bob', 'bob'])
  } finally { studio.browser = browser }
  assert.equal((await request(a, API + 'close', {})).status, 200)
  assert.equal(studio.loginFor(port, sa), null)
  assert.equal(await loginA(), 409)
  assert.equal(studio.loginFor(port, sb).cookies[0].value, 'b')
  assert.equal(await loginB(), 204)
})

test('pooled headless captures only bind bare thumbnail URLs for the owning session', async t => {
  const hub = createHub({ fixedPool: true })
  t.after(() => hub.closeAll())
  const dir = workspace('capture')
  const target = { kind: 'file', root: dir, file: path.join(dir, 'index.html') }
  const [one, two] = await Promise.all(['one', 'two'].map(sessionScope => hub.open(target, { sessionScope })))
  assert.notEqual(one.origin, two.origin)
  const bare = one.origin + '/index.html'
  const url = hub.browserUrl(bare, () => 'one')
  assert.equal((await fetch(bare)).status, 403)
  assert.match(await (await fetch(url)).text(), /<p>Hello<\/p>/)
  assert.throws(() => hub.browserUrl(bare, () => 'two'), /session changed/)
  hub.close(one.key)
  const reopened = await hub.open(target, { sessionScope: 'one' })
  assert.equal(reopened.origin, one.origin)
  assert.notEqual(reopened.generation, one.generation)
  assert.throws(() => hub.browserUrl(url, () => 'one'), /target changed/)
  assert.equal(hub.alive(one.origin, one.generation), false)
  assert.equal(hub.alive(two.origin, two.generation), true)
  const version = one.origin + '/__dsh_design__/v/1/index.html'
  assert.equal(new URL(hub.browserUrl(version, () => 'one')).search, new URL(hub.browserUrl(bare, () => 'one')).search)
})

test('thumbnail capture without a design id reuses only a compatible open canvas', async t => {
  const hub = createHub({ fixedPool: true })
  t.after(() => hub.closeAll())
  const root = workspace('thumb-reuse')
  const one = { kind: 'file', root, file: path.join(root, 'index.html') }
  const opts = { sessionScope: 'w:a', boundRoot: root }
  const canvas = await hub.open({ ...one, designId: 'one', scope: 'file' }, opts)
  assert.deepEqual(await hub.open(one, opts), canvas)
  assert.equal(hub.size(), 1)
  const other = await hub.open({ ...one, file: path.join(root, 'other.html') }, opts)
  assert.notEqual(other.origin, canvas.origin)
  assert.notEqual((await hub.open(one, { ...opts, sessionScope: 'w:b' })).origin, canvas.origin)
  assert.equal(hub.size(), 3)
})

test('a full pool of SSE viewers rejects a ninth session instead of thrashing live canvases', async t => {
  const hub = createHub({ fixedPool: true })
  t.after(() => hub.closeAll())
  const target = { kind: 'file', root: workspace('all-sse') }
  const entries = []
  const streams = []
  for (let i = 0; i < 8; i++) {
    const sessionScope = 's' + i
    const entry = await hub.open(target, { sessionScope })
    entries.push(entry)
    const stream = await fetch(hub.browserUrl(entry.origin + '/__dsh_design__/events', () => sessionScope))
    assert.equal(stream.status, 200)
    streams.push(stream)
    t.after(() => stream.body.cancel().catch(() => {}))
  }
  assert.equal(hub.listeners(), 8)
  await hub.open(target, { sessionScope: 's0' })
  await assert.rejects(() => hub.open(target, { sessionScope: 's8' }), { code: 'preview-full', status: 429 })
  assert.equal(hub.listeners(), 8)
  await streams[1].body.cancel()
  await until(() => hub.listeners() === 7)
  const next = await hub.open(target, { sessionScope: 's8' })
  assert.equal(next.origin, entries[1].origin)
  assert.equal(hub.alive(entries[0].origin, entries[0].generation), true)
})

test('proxy cookies survive reopening and a fresh hub, isolated by workspace and preview generation', async t => {
  const dev = http.createServer((req, res) => {
    res.setHeader('Set-Cookie', 'sid=logged-in; Path=/; HttpOnly')
    res.end(req.headers.cookie || 'anonymous')
  })
  await new Promise(resolve => dev.listen(0, '127.0.0.1', resolve))
  t.after(() => { dev.closeAllConnections(); dev.close() })
  const target = { kind: 'proxy', port: dev.address().port }
  const expected = '__ds_' + createHash('sha256').update('project:' + target.port).digest('hex').slice(0, 12) + '_sid'
  let hub = createHub({ fixedPool: true })
  t.after(() => hub.closeAll())
  const show = async (sessionScope, cookies = '') => {
    const entry = await hub.open(target, { sessionScope })
    const url = hub.browserUrl(entry.origin + '/', () => sessionScope)
    const res = await fetch(url, { headers: { Cookie: cookies } })
    assert.equal(res.status, 200)
    return { ...entry, cookies: cookiesOf(res), who: await res.text() }
  }
  const first = await show('project:one')
  assert.ok(first.cookies.includes(expected + '=logged-in'))
  hub.close(first.key)
  const reopened = await show('project:one', first.cookies)
  assert.notEqual(reopened.generation, first.generation)
  assert.equal(reopened.who, 'sid=logged-in')
  assert.equal((await fetch(reopened.origin, { headers: { Cookie: first.cookies } })).status, 403)
  const same = await show('project:two', reopened.cookies)
  assert.equal(same.who, 'sid=logged-in')
  assert.ok(same.cookies.includes(expected + '=logged-in'))
  const other = await show('other:three', reopened.cookies)
  assert.equal(other.who, 'anonymous')
  assert.ok(!other.cookies.includes(expected))
  hub.closeAll()
  hub = createHub({ fixedPool: true })
  const restored = await show('project:one', first.cookies)
  assert.equal(restored.who, 'sid=logged-in')
  assert.ok(restored.cookies.includes(expected + '=logged-in'))
  hub.forgetLogin(target.port, true, 'project:one')
  const switched = await show('project:one', restored.cookies)
  assert.equal(switched.who, 'anonymous')
  assert.ok(switched.cookies.includes(expected + '=;') || switched.cookies.endsWith(expected + '='))
})

test('preview responses trim stale cookies in batches without losing live slots, app cookies or new bindings', async t => {
  const { client } = await fixture(t, 'cookie-cleanup')
  let started
  const delayed = new Promise(resolve => { started = resolve })
  const dev = http.createServer((req, res) => {
    res.setHeader('Set-Cookie', ['sid=valid; Path=/; HttpOnly', 'pref=blue; Path=/'])
    if (req.url === '/slow') return started(res)
    res.end(req.headers.cookie || 'anonymous')
  })
  await new Promise(resolve => dev.listen(0, '127.0.0.1', resolve))
  t.after(() => { dev.closeAllConnections(); dev.close() })
  const a = await open(client, workspace('cookie-a')), b = await open(client, workspace('cookie-b'))
  const c = await open(client, workspace('cookie-c'))
  const show = async (s, target) => (await request(s, API + 'open', { target })).data.url
  const left = await show(a, dev.address().port), right = await show(b, dev.address().port)
  const file = await show(c, '.')
  const cookiesA = await previewCookies(left), cookiesB = await previewCookies(right)
  const stale = ['__ds_slot_99999', '__ds_slot_99998', '__ds_deadbeef1234_sid', '__ds_abcdef1234567890abcdef12_old']
  const cookie = [cookiesA, cookiesB, 'unrelated=keep', ...stale.map(name => name + '=old'), stale[0] + '=duplicate'].join('; ')
  const deletions = res => setCookies(res).filter(s => s.includes('Max-Age=0')).sort()
  for (const url of [left, right, file]) {
    const res = await fetch(url, { headers: { Cookie: cookie } })
    assert.equal(res.status, 200)
    assert.deepEqual(deletions(res), stale.map(name => name + '=; Path=/; Max-Age=0').sort())
    if (url === file) {
      assert.ok(cookiesOf(res).includes('__ds_slot_' + new URL(file).port + '='))
      await res.text()
    } else {
      assert.equal(await res.text(), 'sid=valid; pref=blue')
      assert.equal(setCookies(res).filter(s => !s.includes('Max-Age=0')).length, 2)
    }
  }
  const oversized = Array.from({ length: 24 }, (_, i) => '__ds_deadbeef1234_' + i + '=' + 'x'.repeat(800)).join('; ')
  assert.equal((await request(a, S + 'capabilities', undefined, { Cookie: oversized })).status, 200)
  const res = await fetch(left, { headers: { Cookie: oversized + '; ' + cookiesB } })
  assert.equal(res.status, 200)
  assert.equal(await res.text(), 'anonymous')
  assert.equal(deletions(res).length, 16)
  assert.ok(deletions(res).every(s => s.startsWith('__ds_deadbeef1234_')))
  assert.ok(setCookies(res).some(s => s.startsWith('__ds_slot_' + new URL(left).port + '=') && s.includes('HttpOnly')))
  assert.equal(setCookies(res).length, 19)

  const d = await open(client, workspace('cookie-revived'))
  const prefix = createHash('sha256').update(d.workspaceId + ':' + dev.address().port).digest('hex').slice(0, 12)
  const pending = fetch(new URL('/slow', left), { headers: { Cookie: cookie + '; __ds_' + prefix + '_sid=keep' } })
  const slow = await Promise.race([delayed, pending.then(() => assert.fail('response arrived before upstream'))])
  try {
    const revived = await show(d, dev.address().port)
    assert.ok((await previewCookies(revived)).includes('__ds_' + prefix + '_sid=valid'))
  } finally { slow.end('done') }
  const completed = await pending
  assert.equal(await completed.text(), 'done')
  assert.deepEqual(deletions(completed), stale.map(name => name + '=; Path=/; Max-Age=0').sort())
})

test('ports stay in the first frame-src through 20 targets and stale URLs, SSE and login are retired', async t => {
  const { client } = await fixture(t, 'pool')
  const dev = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html', 'Set-Cookie': 'sid=' + req.url.slice(1) + '; Path=/; HttpOnly' })
    res.end('<p>' + (req.headers.cookie || 'anonymous') + '</p>')
  })
  const wsSeen = []
  dev.on('upgrade', (req, socket) => {
    wsSeen.push(req.url)
    socket.end('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n')
  })
  await new Promise(resolve => dev.listen(0, '127.0.0.1', resolve))
  t.after(() => { dev.closeAllConnections(); dev.close() })
  const port = dev.address().port
  const a = await open(client, workspace('pool-a')), b = await open(client, workspace('pool-b'))
  const c = await open(client, workspace('pool-c'))
  const frameOrigins = async () => {
    const csp = (await request(a, '/')).headers.get('content-security-policy')
    return csp.match(/frame-src [^;]+/)[0].split(' ').filter(x => x.startsWith('http:'))
  }
  const origins = await frameOrigins()
  assert.equal(new Set(origins).size, 8)
  const opened = []
  async function show(session, target) {
    const result = await request(session, API + 'open', { target })
    assert.equal(result.status, 200, JSON.stringify(result.data))
    const { origin, url } = result.data
    assert.ok(origins.includes(origin), 'target ' + (opened.length + 1) + ' outside original frame-src')
    assert.equal(new URL(url).origin, origin)
    opened.push(origin)
    return result.data
  }
  const folder = i => {
    const dir = path.join(b.workspaceRoot, 'target-' + i)
    fs.mkdirSync(dir)
    fs.writeFileSync(path.join(dir, 'index.html'), '<p>Project ' + i + '</p>')
    return dir
  }
  const first = await show(a, 'localhost:' + port + '/first')
  const oldCookies = await previewCookies(first.url)
  const era = await loginEra(first.origin, oldCookies)
  assert.equal(await giveLogin(first.origin, oldCookies, era, 'old session'), 204)
  const oldScope = a.workspaceId + ':' + a.sessionId, nextScope = b.workspaceId + ':' + b.sessionId
  assert.equal(studio.loginFor(port, oldScope).cookies[0].value, 'first')
  const second = await show(c, '.')
  const fileCookies = await previewCookies(second.url)
  const stream = await fetch(second.origin + '/__dsh_design__/events', { headers: { Cookie: fileCookies } })
  assert.equal(stream.status, 200)
  const reader = stream.body.getReader()
  assert.equal((await reader.read()).done, false)
  let closed = false
  reader.read().then(chunk => { closed = chunk.done }, () => { closed = true })
  for (let i = 3; i <= 8; i++) await show(b, folder(i))
  assert.equal(new Set(opened).size, 8)
  const ninth = await show(b, 'localhost:' + port + '/ninth')
  assert.equal(ninth.origin, first.origin)
  assert.equal(studio.loginFor(port, oldScope), null)
  assert.equal(studio.loginFor(port, nextScope), null)
  assert.equal((await fetch(first.url)).status, 403)
  assert.equal((await fetch(ninth.origin + '/ninth', { headers: { Cookie: oldCookies } })).status, 403)
  const fresh = await fetch(ninth.url, { headers: { Cookie: oldCookies } })
  assert.equal(fresh.status, 200)
  assert.equal(fresh.headers.get('clear-site-data'), '"storage"')
  assert.match(await fresh.text(), /<p>anonymous<\/p>/)
  const newCookies = cookiesOf(fresh)
  assert.equal((await fetch(first.url, { headers: { Cookie: newCookies } })).status, 403)
  // 端口复用后，旧页面即使带着新 Cookie + 旧 token（或无 token）发 WebSocket 握手也必须被拒；仅当前槽位新 token 放行且不泄露给上游
  const wsProbe = (origin, reqPath, cookie) => new Promise(resolve => {
    const u = new URL(origin)
    const s = net.connect(Number(u.port), u.hostname, () => {
      s.write(`GET ${reqPath} HTTP/1.1\r\nHost: ${u.host}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\nCookie: ${cookie}\r\n\r\n`)
    })
    let data = ''
    s.on('data', chunk => { data += chunk.toString('latin1') })
    s.on('close', () => resolve(data))
    s.on('error', () => resolve(data))
  })
  const oldTok = new URL(first.url).searchParams.get('__ds_preview_token')
  const newTok = new URL(ninth.url).searchParams.get('__ds_preview_token')
  assert.equal(await wsProbe(ninth.origin, '/hmr', newCookies), '')
  assert.equal(await wsProbe(ninth.origin, '/hmr?__ds_preview_token=' + oldTok, newCookies), '')
  const wsOk = await wsProbe(ninth.origin, '/hmr?foo=1&__ds_preview_token=' + newTok, newCookies)
  assert.match(wsOk, /^HTTP\/1\.1 101 /)
  assert.deepEqual(wsSeen, ['/hmr?foo=1'])
  const nextEra = await loginEra(ninth.origin, newCookies)
  assert.notEqual(nextEra, era)
  assert.equal(await giveLogin(ninth.origin, oldCookies, nextEra, 'stale'), 403)
  assert.equal(await giveLogin(ninth.origin, newCookies, era, 'stale'), 409)
  assert.equal(await giveLogin(ninth.origin, newCookies, nextEra, 'new session'), 204)
  assert.equal(studio.loginFor(port, nextScope).cookies[0].value, 'ninth')
  assert.equal(studio.loginFor(first.url, nextScope), null)
  const tenth = await show(b, folder(10))
  assert.equal(tenth.origin, opened[2], 'evict the oldest idle slot, not the older SSE viewer')
  assert.equal(closed, false)
  assert.equal((await request(c, API + 'state?panel=0')).data.url, second.url)
  await reader.cancel()
  await until(() => closed)
  let recycled
  for (let i = 11; i <= 20; i++) {
    const target = await show(b, folder(i))
    if (target.origin === second.origin) recycled = target
    const res = await fetch(target.screens[0].url)
    assert.equal(res.status, 200)
    assert.ok((await res.text()).includes('<p>Project ' + i + '</p>'))
  }
  assert.ok(recycled, 'the former SSE viewer can be recycled after disconnect')
  assert.equal((await fetch(second.url, { headers: { Cookie: fileCookies } })).status, 403)
  const newFileCookies = await previewCookies(recycled.url, fileCookies)
  assert.equal((await fetch(second.origin + '/__dsh_design__/events', {
    headers: { Cookie: newFileCookies, Referer: second.url },
  })).status, 403)
  assert.deepEqual(await frameOrigins(), origins)
  const revived = (await request(c, API + 'state?panel=0')).data
  assert.ok(origins.includes(revived.origin))
  assert.notEqual(revived.url, second.url)
  assert.match(await (await fetch(revived.url)).text(), /<p>Hello<\/p>/)
})

test('Chromium can log in from a real console iframe before and after slot reuse', { skip: !findBrowser() }, async t => {
  const { client } = await fixture(t, 'pool-browser')
  const a = await open(client, workspace('pool-browser-a')), b = await open(client, workspace('pool-browser-b'))
  const dev = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html' })
    res.end(`<!doctype html><html><head><script>
      if (location.pathname === '/first') {
        document.cookie = 'sid=first; Path=/'
        localStorage.setItem('profile', 'alice')
        sessionStorage.setItem('tab', 'one')
      } else {
        localStorage.setItem('profile', localStorage.getItem('profile') || 'fresh')
        sessionStorage.setItem('tab', sessionStorage.getItem('tab') || 'fresh')
      }
    </script></head><body><p>Preview</p></body></html>`)
  })
  await new Promise(resolve => dev.listen(0, '127.0.0.1', resolve))
  t.after(() => { dev.closeAllConnections(); dev.close() })
  const port = dev.address().port
  const preview = async (session, route) => {
    const result = await session.tool('preview_page', { target: 'localhost:' + port + route })
    assert.equal(result.isError, false, result.text)
    return result.structuredContent.url
  }
  const first = await preview(a, '/first')
  const browser = createBrowser({ launch(...args) {
    const child = spawn(...args)
    t.diagnostic('Test browser PID ' + child.pid)
    return child
  } })
  t.after(() => browser.destroy())
  await browser.withPage({ url: a.consoleOrigin + '/', w: 900, h: 640, store: true }, async page => {
    const embed = url => page.eval(`new Promise(resolve => {
      const frame = document.getElementById('test-preview') || document.createElement('iframe')
      frame.id = 'test-preview'
      frame.onload = () => {
        frame.contentWindow.postMessage({ dshDesign: 1, type: 'init' }, ${JSON.stringify(new URL(url).origin)})
        resolve(true)
      }
      frame.src = ${JSON.stringify(url)}
      if (!frame.isConnected) document.body.appendChild(frame)
    })`)
    const login = session => studio.loginFor(port, session.workspaceId + ':' + session.sessionId)
    await embed(first)
    await until(() => login(a)?.cookies.length, 5000)
    assert.deepEqual(login(a).cookies, [{ name: 'sid', value: 'first', httpOnly: false }])
    assert.deepEqual(login(a).local, [['profile', 'alice']])
    assert.deepEqual(login(a).session, [['tab', 'one']])
    for (let i = 0; i < 7; i++) {
      const target = path.join(b.workspaceRoot, 'project-' + i)
      fs.mkdirSync(target)
      fs.writeFileSync(path.join(target, 'index.html'), '<p>OK</p>')
      assert.equal((await request(b, API + 'open', { target })).status, 200)
    }
    const next = await preview(b, '/second')
    assert.equal(new URL(first).origin, new URL(next).origin)
    assert.equal(login(a), null)
    await embed(next)
    await until(() => login(b)?.local.length, 5000)
    assert.deepEqual(login(b).cookies, [])
    assert.deepEqual(login(b).local, [['profile', 'fresh']])
    assert.deepEqual(login(b).session, [['tab', 'fresh']])
    // The real cookie jar has now processed the replacement's cleanup
    // headers. Revisiting the displaced workspace should still be signed in.
    const back = await preview(a, '/back')
    assert.notEqual(back, first)
    await embed(back)
    await until(() => login(a)?.cookies.length, 5000)
    assert.deepEqual(login(a).cookies, [{ name: 'sid', value: 'first', httpOnly: false }])
    assert.deepEqual(login(b).cookies, [])
    fs.writeFileSync(path.join(a.workspaceRoot, 'index.html'),
      '<!doctype html><body><script>document.body.dataset.cookies = document.cookie || "empty"</script></body>')
    const file = await request(a, API + 'open', { target: 'index.html' })
    assert.equal(file.status, 200)
    await embed(file.data.url)
    assert.equal(await page.frameEval('document.body.dataset.cookies'), 'empty')
  })
})

test('losing the owning connection aborts its task, clears busy and permits idle shutdown', async t => {
  const { daemon, client, paths } = await fixture(t, 'disconnect', 250)
  const a = await open(client, workspace('disconnect-a'))
  await a.tool('preview_page', { target: '.' })
  const task = (await a.tool('begin_design_task')).structuredContent
  assert.equal(studio.tracker.snapshot(a.sessionId).busy, true)
  assert.equal(daemon.host.hasActiveTasks(), true)
  const other = await connectDaemon({ paths, autoStart: false })
  const retried = await other.call('tool.call', { sessionId: a.sessionId, name: 'begin_design_task', args: { taskId: task.taskId } })
  assert.ok(retried.structuredContent.ok)
  other.close()
  await delay(25)
  assert.equal(daemon.host.hasActiveTasks(), true)
  client.close()
  await until(() => !daemon.host.hasActiveTasks())
  const snap = studio.tracker.snapshot(a.sessionId)
  assert.equal(snap.end, 'aborted')
  assert.equal(snap.activeTask, null)
  assert.equal(snap.busy, false)
  assert.equal(snap.rootBusy, false)
  assert.equal(snap.taskSeq, 1)
  await until(() => !readRuntime(paths))
  await daemon.closed
})

test('a late disconnect or finish cannot close the next task, and CLI tasks survive between commands', async t => {
  const { daemon, paths, client } = await fixture(t, 'cli-tasks', 500)
  const cwd = workspace('cli-tasks-a')
  const a = await open(client, cwd)
  const first = (await a.tool('begin_design_task')).structuredContent
  const cli = async args => {
    let output = ''
    const stream = { write(s) { output += s } }
    const code = await runCli(args, { paths, cwd, stdout: stream, stderr: stream })
    return { code, text: output.trim() }
  }
  assert.equal((await cli(['finish', '--task', first.taskId])).code, 0)
  const second = await cli(['begin'])
  assert.equal(second.code, 0)
  client.close()
  assert.equal((await cli(['finish'])).code, 1)
  assert.equal((await cli(['finish', '--task', first.taskId])).code, 1)
  assert.equal(studio.tracker.snapshot(a.sessionId).activeTask.id, second.text)
  assert.equal((await cli(['finish', '--task', second.text])).code, 0)
  assert.equal(daemon.host.hasActiveTasks(), false)
  const third = JSON.parse((await cli(['begin', '--json'])).text)
  assert.equal(third.taskId, third.structuredContent.taskId)
  await until(() => !daemon.host.hasActiveTasks())
})

test('idle cleanup waits for active tasks and blocking feedback, then removes runtime and socket', async t => {
  const { daemon, paths, client } = await fixture(t, 'idle', 150)
  const a = await open(client, workspace('idle-a'))
  const task = (await a.tool('begin_design_task')).structuredContent
  await delay(220)
  assert.ok((await client.call('ping')).ok)
  await a.tool('finish_design_task', { taskId: task.taskId })
  const wait = await a.tool('wait_for_feedback', { timeoutMs: 250 })
  assert.equal(wait.structuredContent.timedOut, true)
  assert.ok(readRuntime(paths))
  await until(() => !readRuntime(paths))
  await daemon.closed
  assert.equal(fs.existsSync(daemon.runtime.ipcPath), false)
  assert.deepEqual(fs.readdirSync(paths.runtimeDir), [])
})

test('shutdown closes all previews, pending waits and effects, then reopens saved sessions', async t => {
  const { daemon, paths, client } = await fixture(t, 'restore')
  const a = await open(client, workspace('restore-a'))
  const target = (await a.tool('preview_page', { target: 'index.html' })).structuredContent
  const pending = a.tool('wait_for_feedback', { timeoutMs: 30000 }).catch(e => e)
  await until(() => daemon.outbox.status(a.sessionId).waiters === 1)
  assert.deepEqual(await client.call('shutdown'), { ok: true })
  await daemon.closed
  await pending
  assert.equal(studio.tracker, null)
  assert.equal(studio.offline + studio.defaultOn + studio.annotations, 0)
  assert.equal(readRuntime(paths), null)
  await assert.rejects(fetch(target.url))
  const next = await startDaemon({ paths })
  const other = await connectDaemon({ paths })
  try {
    const resumed = await open(other, a.workspaceRoot, a.sessionId)
    assert.equal(resumed.sessionId, a.sessionId)
    assert.equal((await resumed.tool('studio_context')).structuredContent.targetKey, target.targetKey)
    assert.equal((await request({ ...resumed, token: a.token }, API + 'state')).status, 401)
  } finally { other.close(); await next.close() }
})

test('panel=1 state polls protect live canvases without SSE, reject a 9th viewer, and allow same-session switch', async t => {
  const { client } = await fixture(t, 'live-panel')
  const sessions = []
  const urls = []
  for (let i = 0; i < 8; i++) {
    const s = await open(client, workspace('panel-' + i))
    const r = await request(s, API + 'open', { target: '.' })
    assert.equal(r.status, 200, JSON.stringify(r.data))
    // 真实画布靠 panel=1 轮询保活，不开 SSE
    const st = await request(s, API + 'state?panel=1')
    assert.equal(st.status, 200)
    assert.equal(st.data.url, r.data.url)
    sessions.push(s)
    urls.push(r.data.url)
  }
  const ninth = await open(client, workspace('panel-8'))
  const blocked = await request(ninth, API + 'open', { target: '.' })
  assert.notEqual(blocked.status, 200)
  assert.match(JSON.stringify(blocked.data), /预览已满/)
  // 8 个正在看的画布一个都没被踢
  for (let i = 0; i < 8; i++) {
    const res = await fetch(urls[i])
    assert.equal(res.status, 200, 'active canvas #' + i + ' must stay alive')
  }
  // 同一会话自己换新目标可以复用自己的槽位
  const sub = path.join(sessions[0].workspaceRoot, 'sub')
  fs.mkdirSync(sub)
  fs.writeFileSync(path.join(sub, 'index.html'), '<p>Sub</p>')
  const switched = await request(sessions[0], API + 'open', { target: sub })
  assert.equal(switched.status, 200, JSON.stringify(switched.data))
  assert.match(await (await fetch(switched.data.url)).text(), /<p>Sub<\/p>/)
  // 关掉其中一个会话后，第 9 个可以正常打开
  assert.equal((await request(sessions[1], API + 'close', {})).status, 200)
  const allowed = await request(ninth, API + 'open', { target: '.' })
  assert.equal(allowed.status, 200, JSON.stringify(allowed.data))
})
