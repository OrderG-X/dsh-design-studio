/**
 * MCP Apps 协议、工作区与会话绑定、画布句柄和路由桥接。
 * 后半部分用真守护进程加内存流，按 Codex Desktop 0.180.0 实测到的报文走一遍。
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { PassThrough } from 'node:stream'
import { after, test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'studio-v31-')))
after(() => fs.rmSync(root, { recursive: true, force: true }))
process.env.DESIGN_STUDIO_HOME = path.join(root, 'studio')
process.env.DESIGN_STUDIO_OFFLINE = '1'
process.env.DESIGN_STUDIO_LOCK_DIR = path.join(root, 'locks')
const { startDaemon, connectDaemon, readRuntime } = await import('../lib/standalone/daemon.js')
const { createMcpServer } = await import('../lib/standalone/mcp-transport.js')
const { isProjectDirectory, resolveWorkspace, runMcpStdio, supportsMcpApps, threadIdOf } = await import('../lib/standalone/mcp.js')
const { APP_MIME, CANVAS_URI, isCanvasUri, readCanvasResource } = await import('../lib/standalone/mcp-app-resource.js')
const { checkBridgePolicy, isAllowedTool, STANDALONE_TOOLS, STANDALONE_UI_TOOLS } = await import('../lib/standalone/policy.js')
const { createSessionRegistry } = await import('../lib/standalone/sessions.js')
const { createBrowser, findBrowser } = await import('../lib/browser.js')
const { sigOf } = await import('../lib/core.js')
const { studio } = await import('../lib/index.js')
const { resolveStudioPaths } = await import('../lib/paths.js')

const packageRoot = fileURLToPath(new URL('../', import.meta.url))
const pathsFor = name => resolveStudioPaths({ mode: 'standalone', home: root, rootDir: path.join(process.env.DESIGN_STUDIO_HOME, name) })
const LOCAL_LINK = /https?:\/\/(?:127\.0\.0\.1|localhost)|#ticket=|__ds_preview_token/
const CODEX = { protocolVersion: '2025-06-18', capabilities: { extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: [APP_MIME] } } } }

function workspace(name, html = '<!doctype html><link rel="stylesheet" href="style.css"><p>Hello</p>') {
  const dir = path.join(root, name)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'index.html'), html)
  fs.writeFileSync(path.join(dir, 'style.css'), 'p{color:rgb(1, 2, 3)}')
  return dir
}

async function until(fn, ms = 5000) {
  const deadline = Date.now() + ms
  while (!await fn()) {
    if (Date.now() > deadline) assert.fail('Condition not met within ' + ms + ' ms')
    await delay(10)
  }
}

/** 实测的 _meta：sandboxCwd 是 file:// 地址。 */
const codexMeta = (dir, threadId = 't1') => ({
  threadId,
  'codex/sandbox-state': { sandboxCwd: pathToFileURL(dir).href },
  'x-codex-turn-metadata': { thread_id: threadId, workspaces: { [dir]: {} } },
})

function rpc(t, start) {
  const stdin = new PassThrough(), stdout = new PassThrough(), stderr = new PassThrough().resume()
  const waiting = new Map()
  const unmatched = []
  const lines = createInterface({ input: stdout })
  lines.on('line', line => {
    const message = JSON.parse(line)
    const done = waiting.get(message.id)
    if (done) { waiting.delete(message.id); done(message) } else unmatched.push(message)
  })
  const server = start({ stdin, stdout, stderr })
  let seq = 0
  const stop = () => { server.stop(); stdin.destroy(); stdout.end(); lines.close() }
  t.after(stop)
  const notify = (method, params) => stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n')
  const send = (method, params, id = ++seq) => new Promise(resolve => {
    waiting.set(id, resolve)
    stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
  })
  const call = async (name, args = {}, meta) => {
    const reply = await send('tools/call', { name, arguments: args, ...(meta && { _meta: meta }) })
    assert.ok(reply.result, JSON.stringify(reply))
    return reply.result
  }
  return { send, notify, call, stop, unmatched }
}

/** 一个对话：自己的 MCP 进程，自己的 threadId。 */
async function conversation(t, paths, { init = CODEX, dir, threadId, ...options } = {}) {
  const mcp = rpc(t, streams => runMcpStdio({ paths, workspace: process.cwd(), ...streams, ...options }))
  const { result: hello } = await mcp.send('initialize', init)
  const meta = dir && codexMeta(dir, threadId)
  const canvas = async () => {
    const { result } = await mcp.send('resources/read', { uri: CANVAS_URI })
    const boot = JSON.parse(/id="ds-boot">([^<]*)</.exec(result.contents[0].text)[1])
    const run = (name, args, more = {}) => mcp.call(name, { canvasHandle: boot.canvasHandle, ...args }, { ...meta, ...more })
    return {
      ...boot, result, run,
      read: async (route, query, extra) => (await run('studio_read', { route, query, ...extra })).structuredContent,
      write: async (route, body) => (await run('studio_write', { route, body })).structuredContent,
    }
  }
  return { ...mcp, hello, meta, canvas, tool: (name, args) => mcp.call(name, args, meta) }
}

async function fixture(t, name, options) {
  const paths = pathsFor(name)
  const daemon = await startDaemon({ paths, idleMs: 0, ...options })
  const client = await connectDaemon({ paths, autoStart: false })
  t.after(async () => { client.close(); await daemon.close() })
  return { daemon, client, paths }
}

test('transport keeps MCP Apps metadata, passes _meta through and serves resources', async t => {
  const seen = []
  const mcp = rpc(t, streams => createMcpServer({
    ...streams,
    onInitialize: params => seen.push(params.clientInfo.name),
    instructions: params => 'hello ' + params.clientInfo.name,
    extraCapabilities: { experimental: { 'codex/sandbox-state': {} }, extensions: { 'codex/sandbox-state': {} } },
    listTools: () => [{ name: 'a', title: 'A', description: 'd', icons: [{ src: 'i' }], annotations: { readOnlyHint: true }, _meta: { ui: { resourceUri: 'ui://x' } }, extra: 1 }],
    callTool: (name, args, { meta }) => name === 'content'
      ? { content: [{ type: 'text', text: 'x' }], structuredContent: { meta }, _meta: { from: 'content' } }
      : { text: 'x', structuredContent: { meta }, _meta: { from: 'text' } },
    listResources: () => [{ uri: 'ui://x', name: 'x' }],
    readResource(uri, { signal, meta }) {
      if (uri === 'ui://wait') return new Promise(resolve => signal.addEventListener('abort', () => { seen.push('aborted'); resolve({ contents: [] }) }))
      if (uri !== 'ui://x') throw Object.assign(Error('Resource not found'), { jsonRpcCode: -32002, data: { uri } })
      return { contents: [{ uri, text: meta.tag }] }
    },
  }).start())
  // Codex 先探测无状态协议，得到 -32601 才改走每个对话私有的连接
  assert.equal((await mcp.send('server/discover', {})).error.code, -32601)
  const { result } = await mcp.send('initialize', { ...CODEX, clientInfo: { name: 'codex' } })
  assert.deepEqual(seen, ['codex'])
  assert.equal(result.protocolVersion, '2025-06-18')
  assert.equal(result.instructions, 'hello codex')
  assert.deepEqual(result.capabilities, {
    tools: { listChanged: false }, resources: { listChanged: false },
    experimental: { 'codex/sandbox-state': {} }, extensions: { 'codex/sandbox-state': {} },
  })
  assert.deepEqual((await mcp.send('tools/list')).result.tools, [{
    name: 'a', title: 'A', description: 'd', icons: [{ src: 'i' }], annotations: { readOnlyHint: true },
    _meta: { ui: { resourceUri: 'ui://x' } }, inputSchema: { type: 'object', properties: {} },
  }])
  for (const name of ['content', 'text']) {
    assert.deepEqual(await mcp.call(name, {}, { threadId: 't' }), {
      content: [{ type: 'text', text: 'x' }], structuredContent: { meta: { threadId: 't' } }, _meta: { from: name },
    })
  }
  assert.deepEqual((await mcp.send('resources/list')).result, { resources: [{ uri: 'ui://x', name: 'x' }] })
  assert.deepEqual((await mcp.send('resources/templates/list')).result, { resourceTemplates: [] })
  assert.deepEqual((await mcp.send('resources/read', { uri: 'ui://x', _meta: { tag: 'T' } })).result, { contents: [{ uri: 'ui://x', text: 'T' }] })
  assert.deepEqual((await mcp.send('resources/read', { uri: 'ui://y' })).error, { code: -32002, message: 'Resource not found', data: { uri: 'ui://y' } })
  assert.equal((await mcp.send('resources/read', {})).error.code, -32602)
  mcp.send('resources/read', { uri: 'ui://wait' }, 'slow')
  mcp.notify('notifications/cancelled', { requestId: 'slow' })
  await mcp.send('ping')
  assert.equal(seen.at(-1), 'aborted')
  assert.deepEqual(mcp.unmatched, [])
})

test('host support, thread and workspace come from the measured Codex fields', { skip: process.platform === 'win32' }, () => {
  assert.equal(supportsMcpApps(CODEX), true)
  assert.equal(supportsMcpApps({ capabilities: { extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: ['text/html; profile=mcp-app'] } } } }), true)
  for (const params of [undefined, {}, { capabilities: { extensions: { 'io.modelcontextprotocol/ui': {} } } },
    { capabilities: { extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: ['text/html'] } } } }]) assert.equal(supportsMcpApps(params), false)
  assert.equal(threadIdOf({ threadId: 'a', thread_id: 'b' }), 'a')
  assert.equal(threadIdOf({ thread_id: 'b' }), 'b')
  assert.equal(threadIdOf({ 'x-codex-turn-metadata': { thread_id: 'c' } }), 'c')
  assert.equal(threadIdOf({ 'x-codex-turn-metadata': '{"thread_id":"d"}' }), 'd')
  assert.equal(threadIdOf({ threadId: ' ', 'x-codex-turn-metadata': 'not json' }), undefined)

  const project = workspace('项目 一'), other = workspace('other'), sub = path.join(project, 'sub')
  fs.mkdirSync(sub)
  const sandbox = dir => ({ 'codex/sandbox-state': { sandboxCwd: dir } })
  const turn = (...dirs) => ({ 'x-codex-turn-metadata': { workspaces: Object.fromEntries(dirs.map(dir => [dir, {}])) } })
  const cases = [
    [{ meta: sandbox(pathToFileURL(project).href), cwd: other }, project],
    [{ meta: sandbox(project), cwd: other }, project],
    [{ meta: { 'codex/sandbox-state-meta': { sandboxCwd: pathToFileURL(project).href } }, cwd: other }, project],
    [{ meta: { ...sandbox(project), ...turn(other) } }, project],
    [{ meta: { ...sandbox('file://remote/x'), ...turn(project) } }, project],
    [{ meta: turn(path.join(root, 'gone'), project, path.join(project, 'sub', '..')), cwd: other }, project],
    [{ explicit: other, meta: turn(project, other) }, other],
    [{ meta: { ...sandbox(other), ...turn(project, other) } }, other],
    [{ meta: { ...sandbox(path.join(root, 'gone')), ...turn(project) } }, project],
    [{ meta: { 'x-codex-turn-metadata': JSON.stringify({ workspaces: { [project]: {} } }) } }, project],
    [{ explicit: sub, meta: sandbox(pathToFileURL(project).href) }, sub],
    [{ explicit: pathToFileURL(other).href, meta: turn(project) }, other],
    [{ meta: {}, cwd: project }, project],
  ]
  for (const [input, expected] of cases) assert.equal(resolveWorkspace(input), expected, JSON.stringify(input))
  assert.throws(() => resolveWorkspace({ explicit: other, meta: sandbox(project) }), /outside this conversation/)
  assert.throws(() => resolveWorkspace({ explicit: 'relative' }), /absolute path/)
  // 宿主报了好几个项目、又没说在哪个里干活：不猜第一个，也不退回启动目录
  for (const dirs of [[project, other], [other, project]]) {
    assert.throws(() => resolveWorkspace({ meta: turn(...dirs), cwd: project }), error => /cannot tell which project.*several.*workspace/.test(error.message) && dirs.every(dir => error.message.includes(dir)))
  }

  // 宿主说了没有项目（从菜单点开时报 /）：进程碰巧在哪个项目里启动不算数
  if (process.platform !== 'win32') assert.throws(() => resolveWorkspace({ meta: sandbox('file:///'), cwd: project }), /cannot tell which project/)

  const plugin = path.join(root, '.codex', 'plugins', 'cache', 'design-studio')
  fs.mkdirSync(plugin, { recursive: true })
  for (const cwd of [plugin, packageRoot, '/', root, path.join(root, 'gone')]) {
    assert.equal(isProjectDirectory(cwd, root), false, cwd)
    assert.throws(() => resolveWorkspace({ cwd, home: root }), /cannot tell which project.*workspace/)
  }
  assert.equal(isProjectDirectory(project, root), true)
})

test('sessions follow a thread within a workspace and old rows keep working', () => {
  const dir = path.join(root, 'registry')
  const a = workspace('thread-a'), b = workspace('thread-b')
  let clock = 10
  const registry = createSessionRegistry({ dir, now: () => clock++ })
  const old = registry.open({ workspace: a })
  assert.ok(!('threadId' in old), 'a session without a thread is stored as in 3.0.0')
  const first = registry.open({ workspace: a, threadId: 't1' })
  assert.notEqual(first.sessionId, old.sessionId)
  assert.equal(registry.open({ workspace: a, threadId: 't1' }).sessionId, first.sessionId)
  assert.notEqual(registry.open({ workspace: b, threadId: 't1' }).sessionId, first.sessionId)
  assert.notEqual(registry.open({ workspace: a, threadId: 't2' }).sessionId, first.sessionId)
  assert.equal(createSessionRegistry({ dir }).findByThread({ threadId: 't1', workspace: a }).sessionId, first.sessionId)
  assert.equal(registry.findByThread({ threadId: 'none', workspace: a }), null)
  assert.throws(() => registry.open({ workspace: a, sessionId: first.sessionId, threadId: 't2' }), /thread mismatch/)
  assert.throws(() => registry.open({ workspace: a, threadId: ' ' }), /Invalid threadId/)
  // 本连接先开出的无主会话，由第一个报上名来的对话认领，只能认一次
  assert.equal(registry.open({ workspace: a, threadId: 't3', adoptSessionId: old.sessionId }).sessionId, old.sessionId)
  assert.notEqual(registry.open({ workspace: a, threadId: 't4', adoptSessionId: old.sessionId }).sessionId, old.sessionId)
  assert.equal(registry.open({ workspace: a, threadId: 't1', adoptSessionId: old.sessionId }).sessionId, first.sessionId)
  const orphan = registry.open({ workspace: b })
  assert.notEqual(registry.open({ workspace: a, threadId: 't5', adoptSessionId: orphan.sessionId }).sessionId, orphan.sessionId)
})

test('the bridge admits what the console admits plus canvas actions, on the right tool only', () => {
  for (const name of STANDALONE_UI_TOOLS) assert.equal(isAllowedTool(name), false, 'the CLI cannot call ' + name)
  const allowed = (...args) => checkBridgePolicy(...args).allowed
  assert.equal(allowed('state', 'GET'), true)
  assert.equal(allowed('open', 'POST', { target: 'x' }), true)
  assert.equal(allowed('open', 'GET'), false)
  for (const route of ['toggle', 'dropreader', 'constructor', '', undefined, 'outbox', 'delivery.unknown']) {
    for (const method of ['GET', 'POST']) assert.equal(allowed(route, method), false, route)
  }
  assert.equal(allowed('works', 'POST', { op: 'reveal' }), true)
  assert.equal(allowed('works', 'POST', { op: 'empty' }), false)
  for (const route of ['delivery.begin', 'delivery.claim', 'delivery.resend', 'live.start', 'task.cancel']) {
    assert.equal(checkBridgePolicy(route, 'GET').status, 405)
    assert.equal(allowed(route, 'POST'), true)
  }
  for (const route of ['delivery.status', 'live.frame', 'capabilities']) {
    assert.equal(allowed(route, 'GET'), true)
    assert.equal(allowed(route, 'POST'), false)
  }
})

test('the canvas resource embeds a fresh handle and names the asset gateway only', () => {
  const canvasHandle = 'h'.repeat(43), assetOrigin = 'http://127.0.0.1:4321'
  const { contents: [content] } = readCanvasResource({ canvasHandle, assetOrigin })
  assert.equal(content.mimeType, 'text/html;profile=mcp-app')
  assert.deepEqual(content._meta.ui.csp, { connectDomains: [assetOrigin], resourceDomains: [assetOrigin] })
  assert.deepEqual(content._meta['openai/ui'], {
    availableDisplayModes: ['inline', 'fullscreen'], preferredDisplayMode: 'fullscreen', permissions: { loopbackNetwork: {} },
  })
  assert.ok(content.text.includes(canvasHandle))
  assert.ok(!/<script[^>]+src=/i.test(content.text) && !/<link[^>]+href=/i.test(content.text), 'a single file')
  assert.match(CANVAS_URI, /^ui:\/\/design-studio\/canvas\?v=.+/)
  assert.equal(isCanvasUri('ui://design-studio/canvas?v=older'), true)
  for (const uri of ['ui://design-studio/canvas/../x', 'ui://design-studio/canvas2', 'https://design-studio/canvas', null]) assert.equal(isCanvasUri(uri), false)
  assert.throws(() => readCanvasResource({ canvasHandle: 'short', assetOrigin }))
  assert.throws(() => readCanvasResource({ canvasHandle, assetOrigin: 'http://127.0.0.1:*' }))
})

test('a Codex conversation opens one canvas, previews without links and saves through the bridge', async t => {
  const { paths, client, daemon } = await fixture(t, 'codex')
  const dir = workspace('codex-a'), html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8')
  const chat = await conversation(t, paths, { dir })
  assert.deepEqual(chat.hello.capabilities.experimental, { 'codex/sandbox-state': {} })
  assert.deepEqual(chat.hello.capabilities.extensions, { 'codex/sandbox-state': {} })
  assert.match(chat.hello.instructions, /open_studio once.*preview_page/)

  const { tools } = (await chat.send('tools/list')).result
  const named = Object.fromEntries(tools.map(tool => [tool.name, tool]))
  assert.deepEqual(Object.keys(named).sort(), [...STANDALONE_TOOLS, ...STANDALONE_UI_TOOLS].sort())
  assert.equal(named.open_studio._meta.ui.resourceUri, CANVAS_URI)
  assert.deepEqual(named.open_studio._meta['openai/ui'].entrypoints, [{ type: 'thread' }, { type: 'global' }])
  for (const { name, _meta } of tools) if (name !== 'open_studio') assert.equal(_meta?.ui?.resourceUri, undefined, name + ' would open another tab')
  assert.equal(named.preview_page._meta, undefined)
  assert.deepEqual([named.studio_read.annotations.readOnlyHint, named.studio_write.annotations.readOnlyHint], [true, false])
  for (const name of ['studio_read', 'studio_write']) assert.deepEqual(named[name]._meta.ui.visibility, ['app'])
  assert.ok(named.preview_page.inputSchema.properties.workspace)
  assert.equal(named.wait_for_feedback.inputSchema.properties.timeoutMs.default, undefined)
  assert.equal(daemon.sessions.list().length, 0, 'listing tools must not leave a stray session')
  assert.equal((await chat.send('resources/list')).result.resources[0].uri, CANVAS_URI)

  const before = await chat.tool('preview_page', { target: 'index.html' })
  assert.ok(!before.isError, before.content[0].text)
  assert.match(before.content[0].text, /画布还没打开，调一次 open_studio/)
  const opened = await chat.tool('open_studio')
  assert.equal(opened.structuredContent.alreadyOpen, false)
  const canvas = await chat.canvas()
  assert.match(canvas.canvasHandle, /^[A-Za-z0-9_-]{43}$/)
  assert.deepEqual(canvas.result.contents[0]._meta.ui.csp.connectDomains, [daemon.gateway.origin])
  const state = await canvas.read('state', { panel: 1 })
  assert.equal(state.ok, true)
  assert.equal(state.data.target.file, path.join(dir, 'index.html'))
  assert.equal((await chat.tool('open_studio')).structuredContent.alreadyOpen, true)

  const { sessionId, workspaceRoot } = (await chat.tool('studio_context')).structuredContent
  assert.equal(workspaceRoot, dir)
  assert.equal(sessionId, opened.structuredContent.sessionId)
  assert.deepEqual(daemon.sessions.list().map(row => [row.sessionId, row.threadId]), [[sessionId, 't1']])
  const switched = await chat.tool('preview_page', { target: '.' })
  assert.doesNotMatch(switched.content[0].text, /还没打开/)
  for (const reply of [before, opened, switched, await chat.tool('studio_context')]) assert.doesNotMatch(JSON.stringify(reply), LOCAL_LINK)
  // 命令行仍能明确要一个短票链接
  assert.match((await client.call('session.uiUrl', { sessionId })).url, /^http:\/\/127\.0\.0\.1:\d+\/#ticket=/)
  assert.match((await client.call('tool.call', { sessionId, name: 'studio_context', owner: 'cli' })).structuredContent.canvasUrl, /#ticket=/)

  const { targetKey } = (await canvas.read('state')).data
  const edit = await canvas.write('edit', { targetKey, key: 'index.html', before: 'Hello', after: 'World', sig: sigOf(html) })
  assert.equal(edit.data.ok, true, JSON.stringify(edit))
  assert.match(fs.readFileSync(path.join(dir, 'index.html'), 'utf8'), /World/)
  const art = await canvas.read('art', { f: 'brand-mark.webp' })
  assert.deepEqual([art.contentType, art.base64], ['image/webp', true])
  assert.deepEqual(Buffer.from(art.data, 'base64'), fs.readFileSync(new URL('../assets/art/brand-mark.webp', import.meta.url)))
  assert.equal((await canvas.read('art', { f: 'nope.webp' })).status, 404)
  // 刚写过 2 秒内的文件不进打包缓存，也就没有 ETag
  for (const file of ['index.html', 'style.css']) fs.utimesSync(path.join(dir, file), new Date(0), new Date(0))
  const bundle = await canvas.read('bundle', { key: 'index.html' })
  assert.ok(bundle.etag)
  const cached = await canvas.read('bundle', { key: 'index.html' }, { etag: bundle.etag })
  assert.deepEqual([cached.ok, cached.status, cached.data], [true, 304, null])

  for (const [route, body, status] of [
    ['toggle', { enabled: false }, 403], ['works', { op: 'empty' }, 403], ['impl', { path: '../other.png' }, 403], ['works', { op: 'relocate', id: 'x', to: '../other' }, 403], ['state', {}, 405], ['open', { target: '../other' }, 403],
    ['open', { target: 'index.html', session: 'someone-else' }, 403], ['delivery.begin', { requestId: 'r', payload: {} }, 400], ['live.start', {}, 409],
  ]) assert.equal((await canvas.write(route, body)).status, status, route)
  assert.equal((await canvas.write('open', { target: '.' })).ok, true)
  const { capabilities, sessionId: bound } = (await canvas.read('capabilities')).data
  assert.deepEqual([capabilities.pubshare, bound], [true, sessionId])
})

test('a canvas handle admits only its own conversation and dies with its connection', async t => {
  const { paths, client } = await fixture(t, 'handles')
  const dir = workspace('handles-a')
  const one = await conversation(t, paths, { dir, threadId: 't1' })
  const two = await conversation(t, paths, { dir, threadId: 't2' })
  const canvas = await one.canvas(), other = await two.canvas()
  assert.notEqual(canvas.canvasHandle, (await one.canvas()).canvasHandle)
  const { sessionId } = (await canvas.read('capabilities')).data
  assert.notEqual((await other.read('capabilities')).data.sessionId, sessionId, 'two conversations never share a session')
  const status = async pending => {
    const reply = await pending
    assert.equal(reply.isError, true)
    return [reply.structuredContent.status, reply.structuredContent.data.error]
  }
  // 模型看不到句柄。没带、乱带、拿别的对话的来用，都进不来
  assert.deepEqual(await status(one.tool('studio_write', { route: 'close' })), [401, 'canvas-handle-required'])
  assert.deepEqual(await status(one.tool('studio_read', { route: 'state', canvasHandle: 'x'.repeat(43) })), [401, 'canvas-expired'])
  assert.deepEqual(await status(two.tool('studio_read', { route: 'state', canvasHandle: canvas.canvasHandle })), [401, 'canvas-expired'])
  assert.deepEqual(await status(canvas.run('studio_read', { route: 'state' }, codexMeta(dir, 't2'))), [403, 'canvas-session-mismatch'])
  const viaMeta = await one.call('studio_read', { route: 'capabilities' }, { ...one.meta, canvasHandle: canvas.canvasHandle })
  assert.equal(viaMeta.structuredContent.data.sessionId, sessionId)

  // 守护进程自己也查一遍，不靠 MCP 进程自觉
  const direct = (id, more) => client.call('tool.call', { sessionId: id, name: 'studio_read', args: { route: 'state', canvasHandle: canvas.canvasHandle }, ...more })
  assert.equal((await direct(sessionId, { ui: true })).isError, false)
  assert.equal((await direct(sessionId)).structuredContent.error, 'Tool disabled in standalone mode')
  const foreign = (await other.read('capabilities')).data.sessionId
  assert.equal((await direct(foreign, { ui: true })).structuredContent.data.error, 'canvas-session-mismatch')
  await assert.rejects(client.call('canvas.register', { sessionId: foreign, canvasHandle: canvas.canvasHandle }), /canvas-session-mismatch/)
  await assert.rejects(client.call('canvas.register', { sessionId, canvasHandle: 'guess' }), /invalid-canvas-handle/)
  // 别处登记得再多，也不会踢掉还在用的画布
  await delay(5)
  for (let i = 0; i < 300; i++) {
    await client.call('canvas.register', { sessionId: foreign, canvasHandle: String(i).padStart(43, '0') })
    if (i % 100 === 0) assert.equal((await direct(sessionId, { ui: true })).isError, false)
  }
  one.stop()
  await until(async () => (await direct(sessionId, { ui: true })).structuredContent.data.error === 'canvas-expired')
})

test('each conversation opens its own window, and repeated clicks share one', async t => {
  const opened = []
  let release
  const { paths } = await fixture(t, 'windows', { openWindow: (url, id) => new Promise(resolve => { opened.push(id); release = mode => resolve({ mode, reason: 'headless' }) }) })
  const dir = workspace('windows')
  const canvasOf = async threadId => (await conversation(t, paths, { dir, threadId })).canvas()
  const a = await canvasOf('t1'), b = await canvasOf('t2')
  const click = async canvas => (await canvas.write('window.open')).data
  // 慢得超过 3 秒也一样：第二下等的是同一次，没开成就都说没开成
  const first = click(a)
  await until(() => opened.length === 1)
  const again = click(a)
  await delay(50)
  release('link')
  assert.deepEqual([await first, await again], [{ ok: false, reason: 'headless' }, { ok: false, reason: 'headless' }])
  assert.equal(opened.length, 1)
  const retry = click(a)
  await until(() => opened.length === 2)
  release('app')
  assert.deepEqual(await retry, { ok: true, mode: 'app' })
  assert.deepEqual(await click(a), { ok: true, reused: true })
  // 另一个对话马上点，开的是它自己的
  const other = click(b)
  await until(() => opened.length === 3)
  release('app')
  assert.deepEqual(await other, { ok: true, mode: 'app' })
  assert.notEqual(opened[2], opened[1])
})

test('a canvas left on screen finds its own conversation after the MCP process restarts', async t => {
  const { paths, client, daemon } = await fixture(t, 'restart')
  const dir = workspace('restart-a'), elsewhere = workspace('restart-b')
  const status = reply => [reply.structuredContent.status, reply.structuredContent.data.error]
  const records = path.join(paths.runtimeDir, 'canvases')

  // 宿主报对话编号
  const one = await conversation(t, paths, { dir, threadId: 't1' })
  const canvas = await one.canvas()
  const { sessionId } = (await canvas.read('capabilities')).data
  const unused = await one.canvas()
  const ask = (chat, handle, meta) => chat.call('studio_read', { route: 'capabilities', canvasHandle: handle }, meta)
  one.stop()
  const again = await conversation(t, paths, { dir, threadId: 't1' })
  assert.equal((await ask(again, canvas.canvasHandle, again.meta)).structuredContent.data.sessionId, sessionId)
  assert.equal((await again.tool('studio_context')).structuredContent.sessionId, sessionId, 'the model comes back to the same session')
  // 读出来还没用过的，在新进程里照常开始：Codex 会用一个进程读页面，用另一个进程发请求
  assert.equal((await ask(again, unused.canvasHandle, again.meta)).structuredContent.data.sessionId, sessionId)
  assert.equal(fs.readdirSync(path.join(paths.runtimeDir, 'issued')).length, 0, '用过就不再算没用过的')
  // 别的对话的、别的项目的，都认不回来
  for (const meta of [codexMeta(dir, 't2'), codexMeta(elsewhere, 't1')]) {
    const stranger = await conversation(t, paths)
    assert.deepEqual(status(await ask(stranger, canvas.canvasHandle, meta)), [401, 'canvas-expired'])
  }
  // 落盘的只有指纹
  const files = fs.readdirSync(records)
  assert.equal(files.length, 2)
  for (const file of files) for (const { canvasHandle } of [canvas, unused]) assert.ok(!(file + fs.readFileSync(path.join(records, file), 'utf8')).includes(canvasHandle))
  if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(records, files[0])).mode & 0o777, 0o600)

  // 会话被删了：说过期，不凭空新建一个
  daemon.sessions.remove(sessionId)
  const late = await conversation(t, paths, { dir, threadId: 't1' })
  const rows = daemon.sessions.list().length
  assert.deepEqual(status(await ask(late, canvas.canvasHandle, late.meta)), [401, 'canvas-expired'])
  assert.deepEqual(status(await ask(late, unused.canvasHandle, late.meta)), [401, 'canvas-expired'])
  assert.equal(daemon.sessions.list().length, rows)
  assert.equal(fs.readdirSync(records).length, 0)
})

test('Antigravity names its conversation: canvas and model meet again after a restart, new conversations stay apart', async t => {
  const { paths, daemon } = await fixture(t, 'agy')
  const dir = workspace('agy-a')
  const agy = (id, root = id) => ({ 'antigravity.google/conversation_id': id, 'antigravity.google/root_conversation_id': root })
  const canvasMeta = id => ({ 'antigravity.google/conversation_id': id }) // the canvas names no root
  const ask = (chat, handle, meta) => chat.call('studio_read', { route: 'capabilities', canvasHandle: handle }, meta)
  const sessionOf = async pending => (await pending).structuredContent.data.sessionId
  const open = async (chat, meta) => (await chat.call('open_studio', { workspace: dir }, meta)).structuredContent.sessionId
  // One process serves every conversation of the app
  const first = await conversation(t, paths)
  const inA = await open(first, agy('a')), inB = await open(first, agy('b'))
  assert.notEqual(inA, inB)
  assert.equal(await open(first, agy('sub', 'a')), inA, 'a subagent works for its conversation')
  const canvasA = await first.canvas(), canvasB = await first.canvas()
  assert.equal(await sessionOf(ask(first, canvasA.canvasHandle, canvasMeta('a'))), inA)
  assert.equal(await sessionOf(ask(first, canvasB.canvasHandle, canvasMeta('b'))), inB)
  first.stop()
  // The model of A comes first, the canvas of B comes first
  const second = await conversation(t, paths)
  assert.equal(await open(second, agy('a')), inA)
  assert.equal(await sessionOf(ask(second, canvasA.canvasHandle, canvasMeta('a'))), inA)
  assert.equal(await sessionOf(ask(second, canvasB.canvasHandle, canvasMeta('b'))), inB)
  assert.equal(await open(second, agy('b')), inB)
  assert.ok(![inA, inB].includes(await open(second, agy('c'))))
  assert.equal((await ask(second, canvasA.canvasHandle, canvasMeta('c'))).structuredContent.status, 403)
  assert.equal(daemon.sessions.list().length, 3)
})

test('a host which names no conversation: a restart expires its canvases, and no model inherits a session', async t => {
  const { paths, daemon } = await fixture(t, 'quiet')
  const dir = workspace('quiet-a')
  const ask = (chat, handle) => chat.call('studio_read', { route: 'capabilities', canvasHandle: handle })
  const expired = async pending => { const { status, data } = (await pending).structuredContent; assert.deepEqual([status, data.error], [401, 'canvas-expired']) }
  const open = async chat => (await chat.call('open_studio', { workspace: dir })).structuredContent.sessionId
  const old = await conversation(t, paths)
  const before = await open(old)
  const canvases = [await old.canvas(), await old.canvas()]
  for (const { canvasHandle } of canvases) assert.equal((await ask(old, canvasHandle)).structuredContent.data.sessionId, before)
  old.stop()
  // Two new processes, each reached first by a canvas of the old conversation, then by its own model
  const next = [await conversation(t, paths), await conversation(t, paths)]
  await Promise.all(next.map((chat, i) => expired(ask(chat, canvases[i].canvasHandle))))
  const fresh = await Promise.all(next.map(open))
  assert.equal(new Set([before, ...fresh]).size, 3)
  await expired(ask(next[0], canvases[0].canvasHandle))
  assert.equal(await open(next[0]), fresh[0], 'a refused canvas costs the model nothing')
  assert.equal(daemon.sessions.list().length, 3)
  assert.equal(fs.existsSync(path.join(paths.runtimeDir, 'canvases')), false, 'nothing is kept which nobody could claim')
})

test('Antigravity keeps one canvas address across versions, every other host gets a new one', async t => {
  const { paths } = await fixture(t, 'address')
  const seen = async (init, host) => {
    const chat = await conversation(t, paths, { init, host })
    const { result: { tools } } = await chat.send('tools/list')
    const { result: { resources } } = await chat.send('resources/list')
    const uris = new Set([...tools.map(tool => tool._meta?.ui?.resourceUri).filter(Boolean), ...resources.map(item => item.uri)])
    assert.equal(uris.size, 1)
    const [uri] = uris
    assert.equal((await chat.send('resources/read', { uri })).result.contents[0].uri, uri)
    return uri
  }
  assert.equal(await seen(CODEX, 'antigravity'), 'ui://design-studio/canvas')
  assert.equal(await seen({ ...CODEX, clientInfo: { name: 'Antigravity', version: '2' } }), 'ui://design-studio/canvas')
  assert.equal(await seen(CODEX, 'codex'), CANVAS_URI)
})

test('the directory the model chose outlives the MCP process, for that conversation only', async t => {
  const { paths } = await fixture(t, 'choice')
  const a = workspace('choice-a'), b = workspace('choice-b'), sub = workspace('choice-a/sub')
  const agy = id => ({ 'antigravity.google/conversation_id': id })
  const context = async (chat, meta, args = {}) => (await chat.call('studio_context', args, meta)).structuredContent
  const one = await conversation(t, paths, { workspace: b })
  const { sessionId } = await context(one, agy('c1'), { workspace: a })
  one.stop()
  // The canvas or the model comes back first: both land in the chosen project, not in the directory of the process
  const two = await conversation(t, paths, { workspace: b })
  assert.deepEqual([(await context(two, agy('c1'))).sessionId, (await context(two, agy('c1'))).workspaceRoot], [sessionId, a])
  assert.equal((await context(two, agy('c2'))).workspaceRoot, b)
  // Codex: a directory inside the project stays chosen, but never leaks into another project
  const inSub = (await context(two, codexMeta(a, 'x1'), { workspace: sub })).sessionId
  two.stop()
  const three = await conversation(t, paths)
  assert.equal((await context(three, codexMeta(a, 'x1'))).sessionId, inSub)
  assert.equal((await context(three, codexMeta(b, 'x1'))).workspaceRoot, b)
  // The host moved to another project: the old choice is gone for good, however it names the new one
  assert.equal((await context(three, { threadId: 'x1', 'x-codex-turn-metadata': { workspaces: { [b]: {} } } })).workspaceRoot, b)
  for (const first of [codexMeta(b, 'x2'), undefined]) {
    await context(await conversation(t, paths), codexMeta(a, 'x2'), { workspace: a })
    const moved = await conversation(t, paths)
    if (first) await context(moved, first)
    assert.equal((await context(moved, { threadId: 'x2', 'x-codex-turn-metadata': { workspaces: { [b]: {} } } })).workspaceRoot, b)
  }
  // Two processes of one conversation: the latest choice counts in both
  const p = await conversation(t, paths), q = await conversation(t, paths)
  await context(p, agy('c4'), { workspace: a })
  await context(q, agy('c4'), { workspace: b })
  assert.equal((await context(p, agy('c4'))).workspaceRoot, b)
  // A pinned session neither reads nor writes choices, and its canvas works from any conversation
  const pinned = await conversation(t, paths, { workspace: b, sessionId: (await context(q, agy('c4'))).sessionId })
  await context(q, agy('c5'), { workspace: a })
  assert.equal((await context(pinned, agy('c5'))).workspaceRoot, b)
  const { canvasHandle } = await pinned.canvas()
  assert.equal((await pinned.call('studio_read', { route: 'capabilities', canvasHandle }, agy('c5'))).structuredContent.data.workspaceRoot, b)
  await pinned.call('studio_context', { workspace: b }, agy('c5'))
  assert.equal((await context(q, agy('c5'))).workspaceRoot, a)
  // Started with another --workspace: that is the newer word, unless the choice lies inside it
  const parent = codexMeta(root, 'x3')
  const begin = (dir, meta, args) => conversation(t, paths, { workspace: dir }).then(chat => context(chat, meta, args))
  for (const meta of [parent, agy('c6')]) {
    await begin(a, meta, { workspace: a })
    assert.equal((await begin(a, meta)).workspaceRoot, a)
    assert.equal((await begin(b, meta)).workspaceRoot, b)
    await begin(b, meta, { workspace: sub })
    assert.equal((await begin(a, meta)).workspaceRoot, sub)
  }
  // The same when the new directory happens to be the cwd. Merely starting there says nothing
  const here = process.cwd()
  t.after(() => process.chdir(here))
  process.chdir(b)
  const cwd = process.cwd()
  for (const meta of [codexMeta(root, 'x6'), agy('c7')]) {
    await begin(a, meta, { workspace: a })
    assert.equal((await begin(cwd, meta)).workspaceRoot, a)
    const chat = await conversation(t, paths, { workspace: cwd, workspaceGiven: true })
    assert.notEqual((await context(chat, meta)).workspaceRoot, a)
  }
  process.chdir(here)
  // A project of its own inside another one: the canvas of the outer project does not join it
  const outer = await conversation(t, paths)
  const own = await context(outer, codexMeta(sub, 'x7'))
  const { data } = (await outer.call('studio_read', { route: 'capabilities', canvasHandle: (await outer.canvas()).canvasHandle },
    { 'codex/sandbox-state': { sandboxCwd: pathToFileURL(a).href } })).structuredContent
  assert.deepEqual([data.workspaceRoot, data.sessionId === own.sessionId], [a, false])
  // A canvas which names only the project joins the one conversation working inside it
  const r = await conversation(t, paths)
  await context(r, codexMeta(a, 'x4'), { workspace: sub })
  r.stop()
  const s = await conversation(t, paths)
  const inside = await context(s, codexMeta(a, 'x4'))
  assert.equal(inside.workspaceRoot, sub)
  const only = { 'codex/sandbox-state': { sandboxCwd: pathToFileURL(a).href } }
  const ask = async () => (await s.call('studio_read', { route: 'capabilities', canvasHandle: (await s.canvas()).canvasHandle }, only)).structuredContent
  assert.equal((await ask()).data.sessionId, inside.sessionId)
  await context(s, codexMeta(a, 'x5'), { workspace: sub })
  assert.equal((await ask()).status, 409, 'two of them: no guess')
  // A directory which is gone is forgotten
  await context(three, agy('c3'), { workspace: workspace('choice-gone') })
  three.stop()
  fs.rmSync(path.join(root, 'choice-gone'), { recursive: true })
  assert.equal((await context(await conversation(t, paths, { workspace: b }), agy('c3'))).workspaceRoot, b)
})

test('sessions.resume opens exactly the session asked for, or none', async t => {
  const { client } = await fixture(t, 'resume')
  const dir = workspace('resume-a'), elsewhere = workspace('resume-b')
  const { sessionId } = await client.call('session.open', { workspace: dir, threadId: 't1' })
  const resume = async params => (await client.call('session.resume', { sessionId, workspace: dir, threadId: 't1', ...params })).session?.sessionId
  assert.equal(await resume({}), sessionId)
  for (const wrong of [{ threadId: 't2' }, { threadId: undefined }, { workspace: elsewhere }, { sessionId: 'gone' }, { sessionId: '__proto__' }]) assert.equal(await resume(wrong), undefined, JSON.stringify(wrong))
  assert.equal((await client.call('session.list', { workspace: dir })).sessions.length, 1)
})

test('a canvas opened before the host named the conversation belongs to it after a restart', async t => {
  const { paths } = await fixture(t, 'adopted')
  const dir = workspace('adopted-a')
  const ask = (chat, handle, meta) => chat.call('studio_read', { route: 'capabilities', canvasHandle: handle }, meta)
  const one = await conversation(t, paths)
  const { sessionId } = (await one.call('open_studio', { workspace: dir })).structuredContent
  const canvas = await one.canvas()
  assert.equal((await canvas.read('capabilities')).data.sessionId, sessionId)
  assert.equal((await one.call('studio_context', {}, codexMeta(dir, 't1'))).structuredContent.sessionId, sessionId)
  one.stop()
  const again = await conversation(t, paths)
  assert.equal((await ask(again, canvas.canvasHandle, codexMeta(dir, 't2'))).structuredContent.status, 401)
  assert.equal((await ask(again, canvas.canvasHandle, codexMeta(dir, 't1'))).structuredContent.data.sessionId, sessionId)
  assert.equal((await ask(again, canvas.canvasHandle, codexMeta(dir, 't2'))).structuredContent.status, 403)

  // 没归属过对话的，换个进程就认不回来
  const x = await conversation(t, paths), y = await conversation(t, paths)
  await x.call('open_studio', { workspace: dir })
  const loose = await x.canvas()
  assert.equal((await loose.read('capabilities')).ok, true)
  for (const meta of [undefined, codexMeta(dir, 't3')]) assert.equal((await ask(y, loose.canvasHandle, meta)).structuredContent.status, 401)
})

test('a queued message still gets its reminder after a daemon restart, and when AI took it but never confirmed', async t => {
  const paths = pathsFor('remind')
  const dir = workspace('remind-a')
  const start = async () => {
    const daemon = await startDaemon({ paths, idleMs: 0, remindAfterMs: 100, remindAgainMs: 300 })
    const chat = await conversation(t, paths, { dir, threadId: 't1' })
    const canvas = await chat.canvas()
    await canvas.write('delivery.claim')
    return { daemon, chat, canvas, reminder: async () => (await canvas.read('delivery.status', { reminders: 1 })).data.reminder }
  }
  const queue = async ({ canvas }, requestId, held) => {
    await canvas.write('delivery.begin', { requestId, payload: { text: requestId } })
    assert.equal((await canvas.write('delivery.fail', { requestId, ...(held && { held }) })).data.ok, true)
  }
  let now = await start()
  t.after(() => now.daemon.close())
  await queue(now, 'plain')
  await delay(150)
  assert.equal(await now.reminder(), undefined, 'only messages held back to spare the running task')
  await queue(now, 'r1', true)
  assert.equal(await now.reminder(), undefined, 'AI gets time to fetch it')
  now.chat.stop()
  await now.daemon.close()
  now = await start()
  await delay(150)
  assert.deepEqual(await now.reminder(), { requestIds: ['r1'], pending: 2 })
  assert.equal(await now.reminder(), undefined, 'one canvas at a time')
  // Taken but not confirmed: silent while AI has it, due again once it is back in the queue
  const { leaseId } = now.daemon.outbox.lease((await now.canvas.read('capabilities')).data.sessionId)
  await delay(350)
  assert.equal(await now.reminder(), undefined)
  now.daemon.outbox.release((await now.canvas.read('capabilities')).data.sessionId, { leaseId })
  assert.deepEqual((await now.reminder()).requestIds, ['r1'])
  // A message queued after the reminder went out is not covered by it
  await queue(now, 'r2', true)
  assert.equal((await now.canvas.write('delivery.reminded', { requestId: 'x', requestIds: ['r1'] })).data.ok, true)
  await delay(350)
  for (let i = 0; i < 3; i++) { assert.deepEqual((await now.reminder()).requestIds, ['r2']); await delay(350) }
  assert.equal(await now.reminder(), undefined, 'three times, then it stops')
  // The first is with AI while the second is announced. Back in the queue, the first is still owed
  const id = (await now.canvas.read('capabilities')).data.sessionId
  now.daemon.outbox.ack(id, { ids: now.daemon.outbox.list(id).items.map(item => item.id), allowPending: true })
  await queue(now, 'r3', true)
  const taken = now.daemon.outbox.lease(id)
  await queue(now, 'r4', true)
  await delay(150)
  assert.deepEqual((await now.reminder()).requestIds, ['r4'])
  await now.canvas.write('delivery.reminded', { requestId: 'x', requestIds: ['r4'] })
  now.daemon.outbox.release(id, { leaseId: taken.leaseId })
  await delay(350)
  assert.deepEqual((await now.reminder()).requestIds, ['r3'])
})

test('two processes holding one canvas for a moment: the canvas stays until the last one leaves', async t => {
  const { paths } = await fixture(t, 'overlap')
  const dir = workspace('overlap-a')
  const old = await conversation(t, paths, { dir, threadId: 't1' })
  const canvas = await old.canvas()
  const { sessionId } = (await canvas.read('capabilities')).data
  const next = await conversation(t, paths, { dir, threadId: 't1' })
  const viaNext = () => next.call('studio_read', { route: 'capabilities', canvasHandle: canvas.canvasHandle }, next.meta)
  assert.equal((await viaNext()).structuredContent.data.sessionId, sessionId)
  next.stop()
  await delay(100)
  assert.equal((await canvas.read('capabilities')).data?.sessionId, sessionId)
})

test('a canvas binds to the project its host names, never to the one used last', async t => {
  const { paths, daemon } = await fixture(t, 'bind')
  const a = workspace('bind-a'), b = workspace('bind-b'), c = workspace('bind-c')
  const only = (dir, more) => ({ 'codex/sandbox-state': { sandboxCwd: pathToFileURL(dir).href }, ...more })
  const connection = async (...metas) => {
    const chat = await conversation(t, paths)
    const sessions = []
    for (const meta of metas) sessions.push((await chat.call('preview_page', { target: 'index.html' }, meta)).structuredContent && (await chat.call('studio_context', {}, meta)).structuredContent.sessionId)
    const first = async meta => {
      const canvas = await chat.canvas()
      const ask = async extra => (await canvas.run('studio_read', { route: 'capabilities' }, extra)).structuredContent
      return { ask, reply: await ask(meta) }
    }
    return { chat, sessions, first }
  }
  // 一条连接先开了 A，再去 B 干活
  const { sessions: [inA, inB], first } = await connection(codexMeta(a, 't1'), codexMeta(b, 't2'))
  const link = path.join(root, 'bind-link')
  fs.symlinkSync(a, link, 'junction')
  for (const meta of [
    only(a), { 'codex/sandbox-state': { sandboxCwd: a } }, { 'codex/sandbox-state-meta': { sandboxCwd: a } },
    { 'x-codex-turn-metadata': { workspaces: { [a]: {} } } }, { 'x-codex-turn-metadata': JSON.stringify({ workspaces: [a] }) }, only(link), { threadId: 't1' }, codexMeta(a, 't1'),
  ]) {
    const { reply: { data } } = await first(meta)
    assert.deepEqual([data.workspaceRoot, data.sessionId], [a, inA], JSON.stringify(meta))
  }
  assert.equal((await first(only(b))).reply.data.sessionId, inB)
  assert.equal((await first({ threadId: 't2' })).reply.data.sessionId, inB)
  // 哪个项目都没说：两个里挑哪个都可能错。先不绑，等说清楚了照样能用
  const vague = await first({})
  assert.deepEqual([vague.reply.ok, vague.reply.status, vague.reply.data.error], [false, 409, 'canvas-workspace-ambiguous'])
  assert.match(vague.reply.data.message, /Open the canvas again/)
  assert.equal((await vague.ask(only(a))).data.sessionId, inA)
  assert.equal((await vague.ask({})).data.sessionId, inA, 'bound for good')
  // 没人开过的项目：给它自己的会话，不借别人的
  const fresh = (await first(only(c))).reply.data
  assert.equal(fresh.workspaceRoot, c)
  assert.ok(![inA, inB].includes(fresh.sessionId))
  assert.equal(daemon.sessions.get(fresh.sessionId).threadId, undefined)

  // 同一个项目里两个对话：也不猜
  const twins = await connection(codexMeta(a, 't3'), codexMeta(a, 't4'))
  assert.equal((await twins.first(only(a))).reply.data.error, 'canvas-workspace-ambiguous')
  assert.equal((await twins.first(codexMeta(a, 't3'))).reply.data.sessionId, twins.sessions[0])
  // 从头到尾只有一个项目时，什么都不说也认得出来
  const single = await connection(codexMeta(b, 't5'))
  assert.equal((await single.first({})).reply.data.sessionId, single.sessions[0])
  // 模型指明了项目里的子目录：画布跟过去
  const sub = workspace('bind-a/sub')
  const named = await conversation(t, paths)
  const { sessionId } = (await named.call('studio_context', { workspace: sub }, only(a))).structuredContent
  const canvas = await named.canvas()
  assert.equal((await canvas.run('studio_read', { route: 'capabilities' }, only(a))).structuredContent.data.sessionId, sessionId)
})

test('a canvas never guesses between conversations or projects', async t => {
  const { paths } = await fixture(t, 'guess')
  const a = workspace('guess-a'), b = workspace('guess-b')
  const only = dir => ({ 'codex/sandbox-state': { sandboxCwd: pathToFileURL(dir).href } })
  const several = (...dirs) => ({ 'x-codex-turn-metadata': { workspaces: Object.fromEntries(dirs.map(dir => [dir, {}])) } })
  const connect = async options => {
    const chat = await conversation(t, paths, options)
    const work = async (meta, args = {}) => (await chat.call('studio_context', args, meta)).structuredContent
    const canvas = async () => {
      const { run } = await chat.canvas()
      return async meta => { const { structuredContent: { status, data } } = await run('studio_read', { route: 'capabilities' }, meta); return status === 200 ? data.sessionId : [status, data.error] }
    }
    return { chat, work, canvas, first: async meta => (await canvas())(meta) }
  }
  const unsure = [409, 'canvas-workspace-ambiguous']

  // 同一个项目两个对话，画布什么都没说：最后用过的是哪个都不算数
  const twins = await connect()
  const { sessionId: one } = await twins.work(codexMeta(a, 'g1')), { sessionId: two } = await twins.work(codexMeta(a, 'g2'))
  assert.notEqual(one, two)
  for (const last of ['g1', 'g2']) {
    await twins.work(codexMeta(a, last))
    for (const meta of [undefined, {}, only(a), several(a), { threadId: 'g9' }]) assert.deepEqual(await twins.first(meta), unsure, JSON.stringify([last, meta]))
  }
  assert.deepEqual([await twins.first({ threadId: 'g1' }), await twins.first(codexMeta(a, 'g2'))], [one, two])
  // 没认下来的画布，说清楚了照样能用，之后不再变
  const late = await twins.canvas()
  assert.deepEqual([await late({}), await late({ threadId: 'g2' }), await late({})], [unsure, two, two])
  // 其中一个对话没报名字：也不能因此就算在它头上
  const { sessionId: unnamed } = await twins.work(only(a))
  assert.ok(![one, two].includes(unnamed))
  for (const meta of [{}, only(a)]) assert.deepEqual(await twins.first(meta), unsure)

  // 一个对话都没有：没有可认的。有了唯一一个才认
  const empty = await connect()
  const waiting = await empty.canvas()
  assert.deepEqual([await waiting({}), await waiting({ threadId: 'g3' })], [unsure, unsure])
  const { sessionId: single } = await empty.work(codexMeta(b, 'g3'))
  assert.equal(await waiting({}), single)

  // 同一个对话先后指定了两个项目：画布只带对话号、没说项目，也绝不猜后用的那个
  const switched = await connect()
  const { sessionId: inFirst } = await switched.work({ threadId: 'same-t' }, { workspace: a })
  const { sessionId: inSecond } = await switched.work({ threadId: 'same-t' }, { workspace: b })
  assert.notEqual(inFirst, inSecond)
  assert.deepEqual(await switched.first({ threadId: 'same-t' }), unsure)
  assert.equal(await switched.first(codexMeta(a, 'same-t')), inFirst)
  assert.equal(await switched.first(codexMeta(b, 'same-t')), inSecond)

  // 宿主报了两个项目：工具要求说清楚，画布不挑第一个
  const wide = await connect()
  const both = { threadId: 'g4', ...several(a, b) }
  const refused = await wide.chat.call('studio_context', {}, both)
  assert.equal(refused.isError, true)
  assert.match(refused.content[0].text, /names several.*guess-a.*guess-b.*workspace/)
  for (const meta of [several(a, b), several(b, a), both]) assert.deepEqual(await wide.first(meta), unsure)
  const { sessionId: named, workspaceRoot } = await wide.work(both, { workspace: b })
  assert.equal(workspaceRoot, b)
  assert.equal(await wide.first(both), named)
  // 启动时就指明了目录的，不用再问
  const pinned = await connect({ workspace: b })
  const { sessionId: launch } = await pinned.work(both)
  assert.deepEqual([await pinned.first(several(a, b)), await pinned.first({})], [launch, launch])
  const { run } = await (await conversation(t, paths, { workspace: b })).canvas()
  assert.equal((await run('studio_read', { route: 'capabilities' }, {})).structuredContent.data.workspaceRoot, b)
})

test('a conversation keeps its session and canvas when the daemon restarts, and across MCP processes', async t => {
  const paths = pathsFor('restart')
  let daemon = await startDaemon({ paths, idleMs: 0 })
  t.after(() => daemon.close())
  const dir = workspace('restart-a')
  const chat = await conversation(t, paths, { dir })
  await chat.tool('preview_page', { target: 'index.html' })
  const canvas = await chat.canvas()
  const { sessionId } = (await canvas.read('capabilities')).data
  assert.equal((await canvas.write('delivery.claim')).data.epoch, 1)
  await daemon.close()
  daemon = await startDaemon({ paths, idleMs: 0 })
  const after = await canvas.read('state')
  assert.equal(after.data.target?.file, path.join(dir, 'index.html'), JSON.stringify(after))
  assert.equal((await canvas.read('delivery.status')).data.isSender, true)
  assert.equal((await canvas.read('capabilities')).data.sessionId, sessionId)
  const again = await conversation(t, paths, { dir })
  assert.equal((await again.tool('studio_context')).structuredContent.sessionId, sessionId)
  // 指明子目录后，这个对话接下来的调用都跟着它
  const sub = workspace('restart-a/sub')
  const { sessionId: subSession } = (await again.tool('studio_context', { workspace: sub })).structuredContent
  assert.notEqual(subSession, sessionId)
  assert.equal((await again.tool('begin_design_task')).isError, undefined)
  assert.equal(daemon.sessions.get(subSession).workspaceRoot, sub)
  assert.equal(studio.tracker.snapshot(subSession).activeTask !== null, true)
  assert.match((await again.tool('studio_context', { workspace: root })).content[0].text, /outside this conversation/)
})

test('assets come from the gateway and stop the moment the target changes', async t => {
  const { paths } = await fixture(t, 'assets')
  const dir = workspace('assets-a')
  fs.writeFileSync(path.join(dir, 'second.html'), '<p>two</p>')
  const chat = await conversation(t, paths, { dir })
  const canvas = await chat.canvas()
  assert.deepEqual([(await canvas.read('asset.grant')).status], [409], 'nothing is open yet')
  await chat.tool('preview_page', { target: '.' })
  const grant = (await canvas.read('asset.grant', { ttlMs: 60_000 })).data
  assert.ok(grant.expiresAt <= Date.now() + 60_000)
  assert.equal(grant.origin, canvas.assetOrigin)
  const { targetKey } = (await canvas.read('state')).data
  assert.deepEqual([grant.targetKey, grant.generation], [targetKey, studio.tracker.stateOf((await canvas.read('capabilities')).data.sessionId).generation || ''])
  const probe = base => fetch(base, { method: 'HEAD', cache: 'no-store' }).then(res => res.status)
  assert.equal(await probe(grant.baseUrl), 204)
  const get = (base, rel) => fetch(base + rel).then(res => res.status)
  assert.equal(await (await fetch(grant.baseUrl + 'style.css')).text(), 'p{color:rgb(1, 2, 3)}')
  assert.equal(await get(grant.baseUrl, 'second.html'), 200)
  // 同一套设计再打开一次不算换：页面正用着的地址不能断
  await chat.tool('preview_page', { target: '.' })
  assert.equal(await probe(grant.baseUrl), 204)
  const sub = workspace('assets-a/sub')
  await chat.tool('preview_page', { target: sub })
  assert.equal(await probe(grant.baseUrl), 404)
  assert.equal(await get(grant.baseUrl, 'style.css'), 404, 'without waiting for the canvas to ask again')
  const next = (await canvas.write('asset.grant', { ttlMs: 60_000 })).data
  assert.equal(await get(next.baseUrl, 'style.css'), 200)
  await canvas.write('close')
  assert.equal(await get(next.baseUrl, 'style.css'), 404)
})

test('grants of the design before are gone for good, even when nobody asked about the one in between', async t => {
  const { paths, daemon } = await fixture(t, 'revive')
  const dir = workspace('revive-a'), other = workspace('revive-a/other')
  const chat = await conversation(t, paths, { dir })
  const canvas = await chat.canvas()
  const probe = base => fetch(base, { method: 'HEAD' }).then(res => res.status)
  const ask = async () => (await canvas.read('asset.grant')).data
  await chat.tool('preview_page', { target: 'index.html' })
  const first = await ask()
  assert.equal(await probe(first.baseUrl), 204)
  for (const leave of [() => chat.tool('preview_page', { target: other }), () => canvas.write('close')]) {
    const old = await ask()
    // 中间这段一次都不碰旧地址、也不给另一套要凭证：没有别的机会顺手清掉它
    await leave()
    await chat.tool('preview_page', { target: 'index.html' })
    assert.equal(await probe(old.baseUrl), 404, 'coming back does not bring it to life')
    const fresh = await ask()
    assert.equal(fresh.targetKey, first.targetKey)
    assert.notEqual(fresh.baseUrl, old.baseUrl)
    assert.equal(await probe(fresh.baseUrl), 204)
  }
  // 还没开过画布凭证的会话、别的会话，都不受影响
  const { baseUrl } = await ask()
  const { sessionId } = daemon.sessions.open({ workspace: other })
  await daemon.host.callTool(sessionId, 'preview_page', { target: 'index.html' })
  assert.equal(await probe(baseUrl), 204)
})

test('a canvas which disconnects while its grant is being prepared leaves none behind', async t => {
  const { paths, daemon } = await fixture(t, 'orphan')
  const chat = await conversation(t, paths, { dir: workspace('orphan-a') })
  await chat.tool('preview_page', { target: 'index.html' })
  const { sessionId } = (await chat.tool('studio_context')).structuredContent
  const { tracker } = studio, { readySnapshot } = tracker, { issueGrant } = daemon.gateway
  t.after(() => { tracker.readySnapshot = readySnapshot; daemon.gateway.issueGrant = issueGrant })
  const issued = []
  daemon.gateway.issueGrant = given => { const grant = issueGrant(given); issued.push(grant); return grant }
  const open = name => {
    const handle = name.repeat(43)
    let leave
    daemon.host.registerCanvas(sessionId, handle, { onDisconnect: fn => { leave = fn } })
    return { leave, grant: async () => (await daemon.host.callTool(sessionId, 'studio_read', { route: 'asset.grant', canvasHandle: handle }, { ui: true })).structuredContent }
  }
  const held = async run => {
    let go
    const gate = new Promise(resolve => { go = resolve })
    tracker.readySnapshot = async id => { await gate; return readySnapshot(id) }
    const pending = run()
    await delay(5)
    tracker.readySnapshot = readySnapshot
    return { pending, go }
  }
  const alone = open('a')
  const { pending, go } = await held(alone.grant)
  alone.leave()
  go()
  const { status, data } = await pending
  assert.deepEqual([status, data.error, issued.length], [401, 'canvas-expired', 0])
  // 没断开的照常。断开的那块也不会借着还在的那块领到
  const [stays, leaves] = [open('b'), open('c')]
  const again = await held(() => Promise.all([stays.grant(), leaves.grant()]))
  leaves.leave()
  again.go()
  assert.deepEqual((await again.pending).map(reply => reply.status), [200, 401])
  assert.equal(issued.length, 1)
  const alive = () => fetch(issued[0].baseUrl, { method: 'HEAD' }).then(res => res.status)
  assert.equal(await alive(), 204)
  stays.leave()
  assert.equal(await alive(), 404)
})

test('canvas messages use one channel, and a native session never blocks on feedback', async t => {
  const { paths, daemon } = await fixture(t, 'delivery')
  const chat = await conversation(t, paths, { dir: workspace('delivery-a') })
  const canvas = await chat.canvas()
  const { sessionId } = (await canvas.read('capabilities')).data
  assert.equal((await canvas.write('delivery.claim')).data.ok, true)
  const send = (requestId, by = canvas) => by.write('delivery.begin', { requestId, payload: { text: '改 ' + requestId, kind: 'pick' } })
  assert.equal((await send('direct')).data.proceed, true)
  assert.equal((await canvas.write('delivery.complete', { requestId: 'direct' })).data.state, 'sent')
  assert.equal((await send('direct')).data.proceed, false)
  await send('refused')
  const failed = (await canvas.write('delivery.fail', { requestId: 'refused' })).data
  assert.deepEqual([failed.state, failed.outbox.pending], ['fallback', 1])
  const late = await canvas.write('delivery.complete', { requestId: 'refused' })
  assert.deepEqual([late.ok, late.status, late.data.reason], [false, 409, 'already-fallback'])
  await send('unknown')
  assert.equal((await canvas.write('delivery.uncertain', { requestId: 'unknown' })).data.state, 'uncertain')
  assert.equal((await canvas.write('delivery.dismiss', { requestId: 'unknown' })).data.state, 'dismissed')

  // 用户点了重发：内容全都跟着走，回包丢了再点一次也只放行一次
  const payload = { text: '改便签', kind: 'fix', fixNoteIds: ['n1'], targetKey: 'k', sourceRev: 4, attachments: [{ data: 'x' }] }
  await canvas.write('delivery.begin', { requestId: 'lost', payload })
  await canvas.write('delivery.uncertain', { requestId: 'lost' })
  const [open] = (await canvas.read('delivery.status')).data.entries
  assert.deepEqual([open.requestId, open.targetKey, open.sourceRev, open.fixNoteIds, open.attachmentsCount], ['lost', 'k', 4, ['n1'], 1])
  const resend = () => canvas.write('delivery.resend', { requestId: 'lost', nextRequestId: 'retry' })
  const { data: retried } = await resend()
  assert.deepEqual([retried.requestId, retried.previousRequestId, retried.state, retried.proceed], ['retry', 'lost', 'pending', true])
  assert.deepEqual(retried.payload, { ...payload, workspaceId: daemon.sessions.get(sessionId).workspaceId })
  assert.deepEqual([(await resend()).data.proceed, (await canvas.write('delivery.complete', { requestId: 'retry' })).data.state], [false, 'sent'])
  const unknown = await canvas.write('delivery.resend', { requestId: 'nope', nextRequestId: 'x' })
  assert.deepEqual([unknown.status, unknown.data.reason], [409, 'unknown-request'])
  assert.equal((await canvas.write('delivery.resend', { requestId: 'lost' })).status, 400)
  const { resolutions } = (await canvas.read('delivery.status')).data
  assert.deepEqual([resolutions.lost, resolutions.retry, resolutions.unknown], [{ state: 'dismissed', replacedBy: 'retry' }, { state: 'sent' }, { state: 'dismissed' }])

  const newer = await chat.canvas()
  assert.equal((await newer.write('delivery.claim')).data.replaced, true)
  const blocked = await send('blocked')
  assert.deepEqual([blocked.status, blocked.data.reason], [409, 'not-sender'])
  assert.deepEqual([(await canvas.read('delivery.status')).data.isSender, (await newer.read('delivery.status')).data.isSender], [false, true])

  const start = performance.now()
  const batch = (await chat.tool('wait_for_feedback')).structuredContent
  assert.deepEqual(batch.items.map(item => [item.requestId, item.text, item.workspaceId]), [['refused', '改 refused', daemon.sessions.get(sessionId).workspaceId]])
  assert.equal((await chat.tool('ack_feedback', { leaseId: batch.leaseId })).structuredContent.ok, true)
  assert.deepEqual((await chat.tool('wait_for_feedback')).structuredContent.items, [])
  assert.ok(performance.now() - start < 5000)
  const waited = await chat.tool('wait_for_feedback', { timeoutMs: 150 })
  assert.equal(waited.structuredContent.timedOut, true, 'an explicit timeout still waits')
})

test('canvas polling renews neither an agent task nor its feedback leases', async t => {
  const { paths, daemon } = await fixture(t, 'poll', { taskIdleMs: 500 })
  const chat = await conversation(t, paths, { dir: workspace('poll-a') })
  const canvas = await chat.canvas()
  const { sessionId } = (await canvas.read('capabilities')).data
  daemon.outbox.enqueue({ sessionId, text: 'x' })
  await chat.tool('begin_design_task')
  daemon.outbox.lease(sessionId, { leaseMs: 60_000 })
  const { leaseExpiresAt } = daemon.outbox.list(sessionId).items[0]
  await until(async () => { await canvas.read('state'); return !daemon.host.hasActiveTasks() })
  assert.equal(daemon.outbox.list(sessionId).items[0].leaseExpiresAt, leaseExpiresAt)
})

test('live preview hooks receive the bound session', async t => {
  const calls = []
  const { paths } = await fixture(t, 'live', { live: {
    start: async ({ sessionId, canvasHandle, params }) => { calls.push([sessionId, canvasHandle, params]); return { ok: true, id: 'l1' } },
    frame: async () => ({ ok: true, seq: 1 }),
  } })
  const canvas = await (await conversation(t, paths, { dir: workspace('live-a') })).canvas()
  const { sessionId } = (await canvas.read('capabilities')).data
  assert.deepEqual((await canvas.write('live.start', { url: 'x' })).data, { ok: true, id: 'l1' })
  assert.deepEqual(calls, [[sessionId, canvas.canvasHandle, { url: 'x' }]])
  assert.equal((await canvas.read('live.frame')).data.seq, 1)
  assert.equal((await canvas.write('live.stop')).status, 501)
})

test('a canvas that goes away gives up its browser, and the last one takes the asset grants with it', async t => {
  const stops = []
  const { paths, daemon } = await fixture(t, 'gone', { live: { stop: async ({ sessionId, canvasHandle }) => { stops.push([sessionId, canvasHandle]); return { ok: true } } } })
  const dir = workspace('gone-a')
  // 同一个对话，两个 MCP 进程各开了一块画布
  const one = await conversation(t, paths, { dir }), two = await conversation(t, paths, { dir })
  await one.tool('preview_page', { target: 'index.html' })
  const [first, second] = [await one.canvas(), await two.canvas()]
  const { sessionId } = (await first.read('capabilities')).data
  assert.equal((await second.read('capabilities')).data.sessionId, sessionId)
  const { baseUrl } = (await first.read('asset.grant')).data
  const alive = () => fetch(baseUrl + 'style.css').then(res => res.status)
  one.stop()
  await until(() => stops.length === 1)
  assert.deepEqual(stops[0], [sessionId, first.canvasHandle])
  assert.equal(await alive(), 200, 'the other canvas still needs them')
  two.stop()
  await until(() => stops.length === 2)
  assert.deepEqual(stops[1], [sessionId, second.canvasHandle])
  await until(async () => await alive() === 404)
  // 登记太多被挤掉的也算走了
  for (let i = 0; i < 257; i++) daemon.host.registerCanvas(sessionId, String(i).padStart(43, '0'))
  await until(() => stops.length === 3)
  assert.equal(stops[2][1], '0'.padStart(43, '0'))
})

test('a text host sees every tool but the canvas ones, no resources and no local links', async t => {
  const { paths, daemon } = await fixture(t, 'text')
  const dir = workspace('text-a')
  const chat = await conversation(t, paths, { init: { protocolVersion: '2025-11-25', capabilities: {} }, workspace: dir })
  assert.equal(chat.hello.capabilities.resources, undefined)
  assert.doesNotMatch(chat.hello.instructions, /open_studio/)
  const { tools } = (await chat.send('tools/list')).result
  assert.deepEqual(tools.map(tool => tool.name), [...STANDALONE_TOOLS])
  assert.ok(tools.every(tool => !tool._meta && !tool.inputSchema.properties.workspace))
  assert.equal(daemon.sessions.list().length, 1, 'design-studio ui can attach before the first call')
  assert.deepEqual((await chat.send('resources/list')).result.resources, [])
  assert.equal((await chat.send('resources/read', { uri: CANVAS_URI })).error.code, -32002)
  for (const name of STANDALONE_UI_TOOLS) assert.equal((await chat.call(name)).isError, true, name)
  const preview = await chat.call('preview_page', { target: 'index.html' })
  assert.doesNotMatch(JSON.stringify(preview), LOCAL_LINK)
  assert.match(preview.content[0].text, /design-studio ui --workspace/)
  // Codex 终端版没有画布，但也带 threadId：认领先前开出的会话，不另开一个
  await chat.call('studio_context', {}, { threadId: 't9' })
  assert.deepEqual(daemon.sessions.list().map(row => row.threadId), ['t9'])
  const started = performance.now()
  assert.equal((await chat.call('wait_for_feedback', { timeoutMs: 100 })).structuredContent.timedOut, true)
  assert.ok(performance.now() - started >= 90)
})

test('without a project the tools still list and each call explains what to pass', async t => {
  const { paths, daemon } = await fixture(t, 'nowhere')
  const cwd = process.cwd()
  process.chdir(packageRoot)
  t.after(() => process.chdir(cwd))
  const chat = await conversation(t, paths, { init: { capabilities: {} } })
  const { tools } = (await chat.send('tools/list')).result
  assert.equal(tools.length, STANDALONE_TOOLS.size)
  assert.ok(tools.find(tool => tool.name === 'preview_page').inputSchema.properties.workspace)
  const lost = await chat.call('studio_context')
  assert.equal(lost.isError, true)
  assert.match(lost.content[0].text, /workspace set to the absolute path/)
  assert.equal(daemon.sessions.list().length, 0)
  assert.match((await chat.call('studio_context', { workspace: path.join(root, 'typo') })).content[0].text, /not a directory/)
  assert.match((await chat.call('studio_context')).content[0].text, /workspace set to the absolute path/, 'a typo is not remembered')
  const dir = workspace('nowhere-a')
  assert.equal((await chat.call('studio_context', { workspace: dir })).structuredContent.workspaceRoot, dir)
  assert.equal((await chat.call('studio_context')).structuredContent.workspaceRoot, dir)
})

test('the daemon leaves once its package is uninstalled, but not during an upgrade or a task', async t => {
  const installFile = path.join(root, 'package.json')
  fs.writeFileSync(installFile, '{}')
  const { paths, daemon, client } = await fixture(t, 'uninstall', { installFile, uninstallGraceMs: 200 })
  const dir = workspace('uninstall-a')
  const { sessionId } = await client.call('session.open', { workspace: dir })
  fs.rmSync(installFile)
  await delay(80)
  fs.writeFileSync(installFile, '{}')
  await delay(300)
  assert.ok(readRuntime(paths), 'an upgrade replaces the file within the grace period')
  const { taskId } = (await client.call('tool.call', { sessionId, name: 'begin_design_task' })).structuredContent
  fs.rmSync(installFile)
  await delay(400)
  assert.ok(readRuntime(paths), 'work in progress is not cut off')
  await client.call('tool.call', { sessionId, name: 'finish_design_task', args: { taskId } })
  await daemon.closed
  assert.equal(readRuntime(paths), null)
  assert.deepEqual(fs.readdirSync(paths.runtimeDir), [])
})

test('the shell works in a real sandboxed frame, which reaches the gateway but not the console', { skip: !findBrowser() }, async t => {
  const { paths, daemon } = await fixture(t, 'browser')
  const dir = workspace('browser-a')
  const chat = await conversation(t, paths, { dir })
  await chat.tool('preview_page', { target: 'index.html' })
  const canvas = await chat.canvas()
  // 扮演宿主：把沙箱里的 postMessage 转给 MCP，和 Codex 一样附上对话信息
  const host = http.createServer(async (req, res) => {
    if (req.method !== 'POST') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8')
      return res.end(`<!doctype html><iframe id="app" sandbox="allow-scripts"></iframe><script>
        const app = document.getElementById('app')
        addEventListener('message', async e => {
          if (e.source !== app.contentWindow) return
          if (e.data.report) { window.report = e.data.report; return }
          if (e.data.id === undefined) return
          const reply = result => app.contentWindow.postMessage({ jsonrpc: '2.0', id: e.data.id, result }, '*')
          if (e.data.method === 'ui/initialize') return reply({ protocolVersion: '2026-01-26' })
          reply(await (await fetch('/', { method: 'POST', body: JSON.stringify(e.data.params) })).json())
        })
      </script>`)
    }
    let body = ''
    for await (const chunk of req) body += chunk
    const { name, arguments: args } = JSON.parse(body)
    res.end(JSON.stringify(await chat.call(name, args, chat.meta)))
  })
  await new Promise(resolve => host.listen(0, '127.0.0.1', resolve))
  t.after(() => { host.closeAllConnections(); host.close() })
  const probe = `<script>(async () => {
    const report = { origin }
    const waitBridge = async () => {
      const deadline = Date.now() + 8000
      while (Date.now() < deadline) {
        if (document.querySelector('#ds-root') && document.querySelector('#ds-root').childElementCount > 0) break
        await new Promise(ok => setTimeout(ok, 30))
      }
    }
    try {
      await waitBridge()
      report.mounted = document.querySelector('#ds-root')?.childElementCount > 0
      const boot = JSON.parse(document.getElementById('ds-boot')?.textContent || '{}')
      report.hasHandle = typeof boot.canvasHandle === 'string' && boot.canvasHandle.length === 43
      let id = 90000
      const rpc = (method, params) => new Promise((ok, no) => {
        const cur = ++id
        const onMsg = e => {
          if (!e.data || e.data.id !== cur) return
          removeEventListener('message', onMsg)
          e.data.error ? no(new Error(e.data.error.message)) : ok(e.data.result)
        }
        addEventListener('message', onMsg)
        parent.postMessage({ jsonrpc: '2.0', id: cur, method, params }, '*')
      })
      const grantRes = await rpc('tools/call', { name: 'studio_read', arguments: { canvasHandle: boot.canvasHandle, route: 'asset.grant', query: {} } })
      const grant = grantRes.structuredContent.data
      report.css = await (await fetch(grant.baseUrl + 'style.css')).text()
      // 前端就是这么分「还有效、作废了、网关不通」的
      const alive = base => fetch(base, { method: 'HEAD', mode: 'cors', credentials: 'omit', cache: 'no-store' }).then(res => res.status, () => 'unreachable')
      report.probes = [await alive(grant.baseUrl), await alive(grant.baseUrl.replace(/[^/]+\\/$/, 'A'.repeat(43) + '/')), await alive('http://127.0.0.1:1/')]
      const claimRes = await rpc('tools/call', { name: 'studio_write', arguments: { canvasHandle: boot.canvasHandle, route: 'delivery.claim', body: {} } })
      report.wrote = claimRes.structuredContent.data.ok
      report.console = await fetch(${JSON.stringify(daemon.runtime.consoleOrigin + '/')}).then(() => 'reached', () => 'blocked')
    } catch (error) { report.error = String(error) }
    parent.postMessage({ report }, '*')
  })()</script>`
  const shell = canvas.result.contents[0].text.replace('</body>', () => probe + '</body>')
  const browser = createBrowser()
  t.after(() => browser.destroy())
  await browser.withPage({ url: `http://127.0.0.1:${host.address().port}/`, w: 600, h: 400 }, async page => {
    await page.eval(`document.getElementById('app').srcdoc = ${JSON.stringify(shell)}; true`)
    let report
    await until(async () => (report = await page.eval('window.report || null')), 10_000)
    assert.deepEqual(report, {
      origin: 'null', mounted: true, hasHandle: true, css: 'p{color:rgb(1, 2, 3)}', probes: [204, 404, 'unreachable'], wrote: true, console: 'blocked',
    })
  })
})
