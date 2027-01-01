/**
 * 3.3.0：用户自己从宿主菜单里点开设计台，不经过 AI。首页给什么、选完绑到哪、重启后还认不认；
 * 几个宿主各带一份不同版本时，后台听谁的。真守护进程加内存流。
 */
import assert from 'node:assert/strict'
import { once } from 'node:events'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { PassThrough } from 'node:stream'
import { after, test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'studio-v33-')))
after(() => fs.rmSync(root, { recursive: true, force: true }))
process.env.DESIGN_STUDIO_HOME = path.join(root, 'studio')
process.env.DESIGN_STUDIO_OFFLINE = '1'
process.env.DESIGN_STUDIO_LOCK_DIR = path.join(root, 'locks')
const { connectDaemon, ensureDaemon, isNewerVersion, readRuntime, startDaemon } = await import('../lib/standalone/daemon.js')
const { chooseFolder } = await import('../lib/standalone/launcher.js')
const { runMcpStdio } = await import('../lib/standalone/mcp.js')
const { APP_MIME, CANVAS_URI } = await import('../lib/standalone/mcp-app-resource.js')
const { STANDALONE_UI_TOOLS } = await import('../lib/standalone/policy.js')
const { projectSlug } = await import('../lib/standalone/native-canvas.js')
const { dataFileOf, listRecords } = await import('../lib/standalone/native-notes.js')
const { peekOutbox } = await import('../lib/standalone/outbox.js')
const { findBrowser } = await import('../lib/browser.js')
const { lstatSettled } = await import('../lib/design-transactions.js')
const { resolveStudioPaths } = await import('../lib/paths.js')

async function until(check, ms = 15_000) {
  for (const deadline = Date.now() + ms; !check();) {
    if (Date.now() > deadline) assert.fail('Not within ' + ms + ' ms: ' + check)
    await delay(25)
  }
}

async function stopDaemon(paths) {
  const client = await connectDaemon({ paths, autoStart: false }).catch(() => undefined)
  if (!client) return
  await client.call('shutdown').catch(() => {})
  client.close()
  await until(() => !readRuntime(paths))
}

const UI = { protocolVersion: '2025-06-18', capabilities: { extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: [APP_MIME] } } } }
const PLAIN = { protocolVersion: '2025-06-18', capabilities: { elicitation: {} }, clientInfo: { name: 'codex-mcp-client', version: '1' } }

function project(name, title = name) {
  const dir = path.join(root, 'work', name)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'index.html'), `<!doctype html><title>${title}</title><p>${title}</p>`)
  return dir
}

async function fixture(t, name, options) {
  const home = path.join(root, 'home-' + name)
  fs.mkdirSync(home, { recursive: true })
  const paths = resolveStudioPaths({ mode: 'standalone', home, rootDir: path.join(process.env.DESIGN_STUDIO_HOME, name) })
  const daemon = await startDaemon({ paths, idleMs: 0, ...options })
  t.after(() => daemon.close())
  return { daemon, paths, home }
}

async function host(t, paths, { init = UI, ...options } = {}) {
  const stdin = new PassThrough(), stdout = new PassThrough(), stderr = new PassThrough().resume()
  const waiting = new Map(), lines = createInterface({ input: stdout })
  lines.on('line', line => { const message = JSON.parse(line); waiting.get(message.id)?.(message); waiting.delete(message.id) })
  const server = runMcpStdio({ paths, workspace: process.cwd(), stdin, stdout, stderr, ...options })
  const stop = () => { server.stop(); stdin.destroy(); stdout.end(); lines.close() }
  t.after(stop)
  let seq = 0
  const send = (method, params) => new Promise(resolve => {
    waiting.set(++seq, resolve)
    stdin.write(JSON.stringify({ jsonrpc: '2.0', id: seq, method, params }) + '\n')
  })
  await send('initialize', init)
  const call = async (name, args = {}, _meta) => (await send('tools/call', { name, arguments: args, ...(_meta && { _meta }) })).result
  /** 菜单点开的画布：宿主什么都不说。给了 handle 就是还留在屏幕上的那个 */
  const canvas = async (handle, meta) => {
    if (!handle) {
      const { result } = await send('resources/read', { uri: CANVAS_URI })
      handle = JSON.parse(/id="ds-boot">([^<]*)</.exec(result.contents[0].text)[1]).canvasHandle
    }
    const read = async (route, query) => (await call('studio_read', { canvasHandle: handle, route, query }, meta)).structuredContent
    const write = async (route, body) => (await call('studio_write', { canvasHandle: handle, route, body }, meta)).structuredContent
    return { handle, read, write }
  }
  return { send, call, canvas, stop }
}
const named = (threadId, dir) => ({ threadId, 'codex/sandbox-state': { sandboxCwd: dir } })

test('only a newer version replaces a running one', () => {
  for (const [a, b, newer] of [
    ['3.2.1', '3.2.0', true], ['3.2.0', '3.2.1', false], ['3.2.1', '3.2.1', false], ['3.10.0', '3.9.9', true], ['4.0.0', '3.99.99', true],
    ['3.2.1', '3.2.1-rc.1', true], ['3.2.1-rc.1', '3.2.1', false], ['3.2.1-rc.10', '3.2.1-rc.9', true], ['3.2.1-rc.1', '3.2.1-rc', true],
    ['3.2.1+build', '3.2.1', false], [undefined, '3.2.0', false], ['nonsense', '3.2.0', false], ['3.2.0', undefined, true], [undefined, undefined, false],
  ]) assert.equal(isNewerVersion(a, b), newer, `${a} > ${b}`)
})

test('hosts with copies of different versions share the newer daemon instead of shutting each other down', async t => {
  const { daemon, paths } = await fixture(t, 'versions', { version: '99.0.0' })
  for (let i = 0; i < 3; i++) assert.equal((await ensureDaemon({ paths })).instanceId, daemon.runtime.instanceId)
  const client = await connectDaemon({ paths, autoStart: false })
  t.after(() => client.close())
  const { instanceId } = daemon.runtime
  // 3.2.0 and earlier ask without saying who they are.
  for (const version of [undefined, '3.2.0', '99.0.0', '']) assert.deepEqual(await client.call('shutdownIfIdle', { instanceId, version }), { ok: false }, String(version))
  assert.equal((await client.call('ping')).ok, true)
  assert.deepEqual(await client.call('shutdownIfIdle', { instanceId: 'another', version: '99.0.1' }), { ok: false })
  assert.deepEqual(await client.call('shutdownIfIdle', { instanceId, version: '99.0.1' }), { ok: true })
  await daemon.closed
})

test('a process left over from a removed version neither stops the daemon nor fails to start one', async t => {
  const source = fileURLToPath(new URL('..', import.meta.url)), cache = path.join(root, 'cache')
  const copy = version => {
    const dir = path.join(cache, version)
    for (const name of ['lib', 'skills', 'gallery-seed', 'assets', 'package.json']) fs.cpSync(path.join(source, name), path.join(dir, name), { recursive: true })
    const file = path.join(dir, 'package.json')
    fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), version }))
    return dir
  }
  const old = copy('99.0.0')
  const left = await import(pathToFileURL(path.join(old, 'lib/standalone/daemon.js')).href)
  fs.rmSync(old, { recursive: true })
  const { daemon, paths } = await fixture(t, 'left-over', { version: '98.0.0' })
  assert.equal((await left.ensureDaemon({ paths })).instanceId, daemon.runtime.instanceId, 'its version is higher, but its files are gone')
  await stopDaemon(paths)

  // Nothing is installed next to it: say so, and do not keep others from starting.
  await assert.rejects(left.ensureDaemon({ paths }), /Restart the app/)
  assert.equal(fs.existsSync(path.join(paths.runtimeDir, 'starting.json')), false)

  // Its files are missing for a moment while they are replaced in place. An older copy does not step in.
  copy('97.0.0')
  const waiting = left.ensureDaemon({ paths })
  await delay(500)
  copy('99.0.0')
  assert.equal((await waiting).version, '99.0.0')
  await stopDaemon(paths)
  fs.rmSync(old, { recursive: true })

  // Codex has put the new version next to it, among folders which are something else.
  copy('98.0.1')
  copy('98.0.2')
  fs.mkdirSync(path.join(cache, 'other'))
  fs.writeFileSync(path.join(cache, 'other', 'package.json'), '{"name":"other","version":"100.0.0"}')
  t.after(() => stopDaemon(paths))
  assert.equal((await left.ensureDaemon({ paths })).version, '98.0.2')
})

test('a page read over one connection opens from the menu over another one, also when the first is gone', async t => {
  const { paths } = await fixture(t, 'two-connections')
  const reader = await host(t, paths), caller = await host(t, paths)
  const menu = { threadId: 'menu', 'codex/sandbox-state': { sandboxCwd: path.parse(root).root } }
  for (const gone of [false, true]) {
    const { handle } = await reader.canvas()
    if (gone) reader.stop()
    const { read, write } = await caller.canvas(handle, menu)
    const first = await read('capabilities')
    // The second time it goes on with the design chosen before, and the list is still one click away.
    assert.deepEqual([first.status, first.data.launcher], [gone ? 200 : 409, true])
    if (gone) assert.equal((await write('launch.home', {})).ok, true)
    assert.equal((await read('launch.list')).ok, true)
    const opened = await write('launch.open', { create: true })
    assert.equal(opened.ok, true)
    const { data } = await read('capabilities')
    assert.equal(data.launcher, true)
    if (gone) continue
    // The one which read the page finds it in use, and neither starts over nor hands it to another conversation.
    assert.equal((await (await reader.canvas(handle, menu)).read('capabilities')).data.sessionId, data.sessionId)
    const late = await host(t, paths)
    assert.equal((await (await late.canvas(handle, { ...menu, threadId: 'other' })).read('capabilities')).status, 401)
  }
})

test('a call which meets a restarting daemon goes to the next one', async t => {
  const { paths } = await fixture(t, 'restart')
  const dir = project('restart')
  let refusals = 2
  const seen = []
  const mcp = await host(t, paths, { connect: async options => {
    const connection = await connectDaemon(options)
    return { ...connection, call(method, params, more) {
      if (method === 'tool.call') {
        seen.push(params.name)
        if (refusals-- > 0) return Promise.reject(Object.assign(Error('Design Studio daemon is restarting'), refusals ? { code: 'DAEMON_RESTARTING' } : {}))
      }
      return connection.call(method, params, more)
    } }
  } })
  const failed = await mcp.call('studio_context', {}, named('a', dir))
  assert.equal(failed.isError, true, 'twice in a row is reported')
  assert.match(failed.content[0].text, /restarting/)
  refusals = 1
  const shown = await mcp.call('preview_page', { target: 'index.html' }, named('a', dir))
  assert.ok(!shown.isError, shown.content[0].text)
  assert.deepEqual(seen, ['studio_context', 'studio_context', 'preview_page', 'preview_page'])
})

test('Codex finds the entry for its menu, and a terminal does not hand it to the model', async t => {
  const { paths } = await fixture(t, 'menu')
  const tools = async options => (await (await host(t, paths, options)).send('tools/list', {})).result.tools
  const listed = await tools({ init: PLAIN, host: 'codex' })
  const entry = listed.find(tool => tool.name === 'open_studio')
  assert.deepEqual(entry._meta.ui.visibility, ['app'])
  assert.ok(entry._meta.ui.resourceUri.startsWith('ui://'))
  assert.ok(entry._meta['openai/ui'].entrypoints.some(({ type }) => type === 'global'))
  for (const name of STANDALONE_UI_TOOLS) assert.deepEqual(listed.find(tool => tool.name === name)?._meta.ui.visibility, ['app'], name)
  // The model of a host which draws canvases may open one.
  const drawn = (await tools({ init: UI, host: 'codex' })).find(tool => tool.name === 'open_studio')
  assert.ok(!drawn._meta.ui.visibility || drawn._meta.ui.visibility.includes('model'))
  // Any other text host sees none of it.
  assert.ok(!(await tools({ init: PLAIN })).some(tool => STANDALONE_UI_TOOLS.has?.(tool.name) || tool.name === 'open_studio'))
})

test('a canvas opened from the menu starts at the list, opens a design, goes back and opens another', async t => {
  const { paths } = await fixture(t, 'home')
  const one = project('tea', 'Tea house'), two = project('coffee', 'Coffee bar')
  const agent = await host(t, paths)
  for (const [id, dir] of [['a', one], ['b', two]]) {
    const shown = await agent.call('preview_page', { target: 'index.html' }, named(id, dir))
    assert.ok(!shown.isError, shown.content[0].text)
  }
  agent.stop()

  const mcp = await host(t, paths)
  const opened = await mcp.call('open_studio')
  assert.equal(opened.isError ?? false, false)
  assert.deepEqual(opened.structuredContent, { ok: true, launcher: true })
  const canvas = await mcp.canvas()
  assert.equal((await canvas.read('capabilities')).status, 409)
  const { designs } = (await canvas.read('launch.list')).data
  assert.deepEqual(designs.map(design => design.project).sort(), ['coffee', 'tea'])
  assert.ok(!JSON.stringify(designs).includes(root), 'no path leaves the daemon')

  const show = async name => {
    const { id } = designs.find(design => design.project === name)
    const answer = await canvas.write('launch.open', { id })
    assert.equal(answer.ok, true, JSON.stringify(answer))
    const { data } = await canvas.read('capabilities')
    assert.equal(data.launcher, true)
    assert.equal(data.workspaceRoot, path.join(root, 'work', name))
    return data.sessionId
  }
  const first = await show('tea')
  assert.equal((await canvas.write('launch.home')).ok, true)
  assert.equal((await canvas.read('capabilities')).status, 409, 'stays at the list, although one project is known by now')
  assert.notEqual(await show('coffee'), first)
  assert.equal(await show('tea'), first, 'a design keeps its session')

  // 宿主重启了 MCP 进程，屏幕上还是那个画布
  mcp.stop()
  const next = await host(t, paths)
  const same = await next.canvas(canvas.handle)
  const { data } = await same.read('capabilities')
  assert.equal(data.sessionId, first)
  assert.equal(data.launcher, true)
  // 停在首页时重启也一样：回到首页，不变成失效
  await same.write('launch.home')
  next.stop()
  const third = await host(t, paths)
  const home = await third.canvas(canvas.handle)
  assert.equal((await home.read('capabilities')).status, 409)
  assert.equal((await home.read('launch.list')).data.designs.length, 2)
  assert.equal((await home.write('launch.open', { id: designs.find(design => design.project === 'tea').id })).ok, true)
  assert.equal((await home.read('capabilities')).data.sessionId, first)
  // 别的对话拿不走
  const other = await host(t, paths)
  assert.equal((await (await other.canvas(canvas.handle, named('z', one))).read('capabilities')).status, 401)
})

test('Codex names a conversation and / for a canvas from its menu: the model there works on what the user chose', { skip: process.platform === 'win32' }, async t => {
  const { paths } = await fixture(t, 'codex-menu')
  const one = project('codex-one'), two = project('codex-two')
  const agent = await host(t, paths)
  for (const [id, dir] of [['a', one], ['b', two]]) await agent.call('preview_page', { target: 'index.html' }, named(id, dir))
  const meta = { ...named('menu-1', 'file:///'), 'x-codex-turn-metadata': { thread_id: 'menu-1', workspaces: { '/': {} } } }
  const mcp = await host(t, paths, { host: 'codex' })
  assert.deepEqual((await mcp.call('open_studio', {}, meta)).structuredContent, { ok: true, launcher: true })
  const canvas = await mcp.canvas(undefined, meta)
  assert.equal((await canvas.read('capabilities')).status, 409)
  const { designs } = (await canvas.read('launch.list')).data
  const session = async () => (await mcp.call('studio_context', {}, meta)).structuredContent
  for (const [name, dir] of [['codex-one', one], ['codex-two', two]]) {
    await canvas.write('launch.home')
    assert.equal((await canvas.write('launch.open', { id: designs.find(design => design.project === name).id })).ok, true)
    const { data } = await canvas.read('capabilities')
    assert.deepEqual([data.workspaceRoot, data.launcher], [dir, true])
    const seen = await session()
    assert.deepEqual([seen.workspaceRoot, seen.sessionId], [dir, data.sessionId])
  }
  // 重启以后画布和 AI 还在同一处
  mcp.stop()
  const next = await host(t, paths, { host: 'codex' })
  const { data } = await (await next.canvas(canvas.handle, meta)).read('capabilities')
  assert.deepEqual([data.workspaceRoot, data.launcher], [two, true])
  assert.equal((await next.call('studio_context', {}, meta)).structuredContent.sessionId, data.sessionId)
})

test('new design and open folder need nothing but clicks', async t => {
  let folder = ''
  const asked = []
  const { paths, home } = await fixture(t, 'fresh', { chooseFolder: async prompt => { asked.push(prompt); if (folder instanceof Error) throw folder; return folder } })
  const mcp = await host(t, paths)
  const canvas = await mcp.canvas()
  assert.deepEqual((await canvas.read('launch.list')).data.designs, [])

  const rootOf = async () => (await canvas.read('capabilities')).data.workspaceRoot
  assert.equal((await canvas.write('launch.open', { create: true, lang: 'zh' })).ok, true)
  const made = await rootOf()
  assert.equal(path.dirname(made), path.join(home, 'Design Studio'))
  assert.match(path.basename(made), /^新设计 \d{4}-\d\d-\d\d$/)
  await canvas.write('launch.home')
  await canvas.write('launch.open', { create: true, lang: 'zh' })
  assert.equal(await rootOf(), made, 'an empty one is used again')
  fs.writeFileSync(path.join(made, 'index.html'), '<p>1</p>')
  await canvas.write('launch.home')
  await canvas.write('launch.open', { create: true, lang: 'zh' })
  assert.equal(await rootOf(), made + ' 2', 'one with work in it is not')

  await canvas.write('launch.home')
  const pick = async () => {
    const { token } = (await canvas.write('launch.pick', { lang: 'zh' })).data
    return { token, ...(await canvas.read('launch.picked', { token })).data }
  }
  assert.equal((await pick()).state, 'cancelled')
  folder = home
  assert.deepEqual([(await pick()).state, (await pick()).error], ['failed', 'not-a-project'], 'the home directory is no project')
  folder = new Error('folder-dialog-unavailable')
  assert.equal((await pick()).error, 'folder-dialog-unavailable')
  folder = project('picked')
  const { token, state, name } = await pick()
  assert.deepEqual([state, name], ['chosen', 'picked'])
  assert.equal((await canvas.write('launch.open', { token })).ok, true)
  assert.equal(await rootOf(), folder)
  assert.ok(asked.every(prompt => prompt === '选择要打开的文件夹'))

  await canvas.write('launch.home')
  for (const body of [{}, { token: 'made-up' }, { id: 'made-up' }, { workspace: root }]) {
    assert.equal((await canvas.write('launch.open', body)).ok, false, JSON.stringify(body))
  }
})

test('two windows from the menu show two designs of one project', async t => {
  const { paths } = await fixture(t, 'two-of-one')
  const shop = path.join(root, 'work', 'two-of-one')
  for (const name of ['tea', 'coffee']) project('two-of-one/' + name)
  const agent = await host(t, paths)
  for (const name of ['tea', 'coffee']) await agent.call('preview_page', { target: name + '/index.html' }, named(name, shop))
  const canvases = [await (await host(t, paths)).canvas(), await (await host(t, paths)).canvas()]
  const { designs } = (await canvases[0].read('launch.list')).data
  for (const [i, name] of ['tea', 'coffee'].entries()) assert.equal((await canvases[i].write('launch.open', { id: designs.find(design => design.title === name).id })).ok, true)
  const shown = await Promise.all(canvases.map(async canvas => path.basename((await canvas.read('state')).data.target.root)))
  assert.deepEqual(shown, ['tea', 'coffee'])
  const again = await (await host(t, paths)).canvas(canvases[0].handle)
  assert.equal(path.basename((await again.read('state')).data.target.root), 'tea', 'after a restart as well')
})

test('several projects named by the host: the list keeps to them, and a new design is made in the first', async t => {
  const { paths } = await fixture(t, 'several')
  const dirs = ['several-a', 'several-b', 'several-c'].map(name => project(name)), agent = await host(t, paths)
  for (const dir of dirs) await agent.call('preview_page', { target: 'index.html' }, named(path.basename(dir), dir))
  await agent.call('studio_context', {}, named('all-of-it', path.dirname(dirs[0]))) // Once somebody worked in the directory above.
  const meta = { 'x-codex-turn-metadata': { workspaces: Object.fromEntries(dirs.slice(0, 2).map(dir => [dir, {}])) } }
  const canvas = await (await host(t, paths)).canvas(undefined, meta)
  assert.deepEqual((await canvas.read('launch.list')).data.designs.map(design => design.project).sort(), ['several-a', 'several-b'])
  const [{ id, project: first }] = (await canvas.read('launch.list')).data.designs
  assert.equal((await canvas.write('launch.open', { id })).ok, true)
  assert.equal(path.basename((await canvas.read('capabilities')).data.workspaceRoot), first)
  await canvas.write('launch.home')
  assert.equal((await canvas.write('launch.open', { create: true, lang: 'en' })).ok, true)
  const { workspaceRoot } = (await canvas.read('capabilities')).data
  assert.equal(path.dirname(workspaceRoot), dirs[0])
  const again = await (await host(t, paths)).canvas(canvas.handle, meta)
  assert.equal((await again.read('capabilities')).data.workspaceRoot, workspaceRoot)
  if (process.platform !== 'win32') { // An empty folder of that name, but elsewhere.
    fs.mkdirSync(path.join(root, 'outside'))
    fs.symlinkSync(path.join(root, 'outside'), workspaceRoot + ' 2')
    const other = await (await host(t, paths)).canvas(undefined, meta)
    assert.equal((await other.write('launch.open', { create: true, lang: 'en' })).ok, true)
    assert.equal((await other.read('capabilities')).data.workspaceRoot, workspaceRoot + ' 3')
  }
  await again.write('launch.home')
  assert.ok((await again.read('launch.list')).data.designs.every(design => design.project !== 'several-c'))
})

test('two windows which start a new design at the same time get one each', async t => {
  const { paths, daemon } = await fixture(t, 'two-new')
  const start = async canvas => {
    assert.equal((await canvas.write('launch.open', { create: true, lang: 'en' })).ok, true)
    return (await canvas.read('capabilities')).data.workspaceRoot
  }
  const first = await (await host(t, paths)).canvas(), second = await (await host(t, paths)).canvas()
  const dirs = [await start(first), await start(second)]
  assert.equal(dirs[1], dirs[0] + ' 2')
  await daemon.close()
  const again = await startDaemon({ paths, idleMs: 0 })
  t.after(() => again.close())
  assert.equal(await start(await (await host(t, paths)).canvas()), dirs[0] + ' 3', 'after a restart of the daemon as well')
  fs.mkdirSync(dirs[0] + ' 4')
  assert.equal(await start(await (await host(t, paths)).canvas()), dirs[0] + ' 4', 'nobody has that one')
})

test('an earlier daemon at work has no start page; the new one takes over as soon as it is done', async t => {
  const home = path.join(root, 'home-outdated')
  fs.mkdirSync(home, { recursive: true })
  const paths = resolveStudioPaths({ mode: 'standalone', home, rootDir: path.join(process.env.DESIGN_STUDIO_HOME, 'outdated') })
  let old = true
  // What an earlier daemon says to everything it does not know.
  const connect = async options => {
    const real = await connectDaemon(options)
    const mine = { outdated: old }
    return { ...real, isCurrent: () => mine.outdated === old && real.isCurrent(), call: (method, ...rest) => mine.outdated && method.startsWith('launch.')
      ? Promise.reject(Object.assign(new Error('Method not found'), { code: -32601 })) : real.call(method, ...rest) }
  }
  const daemon = await startDaemon({ paths, idleMs: 0 })
  t.after(() => daemon.close())
  const mcp = await host(t, paths, { connect }), canvas = await mcp.canvas(), meta = named('at-work', project('at-work'))
  const { taskId } = (await mcp.call('begin_design_task', {}, meta)).structuredContent
  const busy = await canvas.read('launch.list')
  assert.deepEqual([busy.ok, busy.data.error], [false, 'daemon-outdated'])
  assert.notEqual((await mcp.call('finish_design_task', { taskId, status: 'done' }, meta)).isError, true, 'what it is doing goes on')
  old = false
  assert.deepEqual((await canvas.read('launch.list')).data.designs, [])
})

test('two windows choose their own folder, and one dialog is open at a time', async t => {
  const dialogs = []
  const { paths } = await fixture(t, 'two-dialogs', { chooseFolder: () => new Promise(resolve => dialogs.push(resolve)) })
  const first = await (await host(t, paths)).canvas(), second = await (await host(t, paths)).canvas()
  const one = await first.write('launch.pick', {})
  const busy = await second.write('launch.pick', {})
  assert.deepEqual([busy.status, busy.data.error, dialogs.length], [409, 'folder-dialog-open', 1])
  dialogs[0](project('dialog-one'))
  assert.equal((await first.read('launch.picked', { token: one.data.token })).data.name, 'dialog-one')
  const two = await second.write('launch.pick', {})
  assert.notEqual(two.data.token, one.data.token)
  dialogs[1](project('dialog-two'))
  assert.equal((await second.read('launch.picked', { token: two.data.token })).data.name, 'dialog-two')
  for (const [canvas, token, name] of [[first, one.data.token, 'dialog-one'], [second, two.data.token, 'dialog-two']]) {
    assert.equal((await canvas.write('launch.open', { token })).ok, true)
    assert.equal(path.basename((await canvas.read('capabilities')).data.workspaceRoot), name)
  }
})

test('with the project known and only the conversation open, the list keeps to that project', async t => {
  const { paths } = await fixture(t, 'within')
  const mine = project('within-mine'), other = project('within-other')
  const agent = await host(t, paths)
  for (const [id, dir] of [['a', mine], ['b', mine], ['c', other]]) await agent.call('preview_page', { target: 'index.html' }, named(id, dir))
  const all = (await (await (await host(t, paths)).canvas()).read('launch.list')).data.designs
  assert.equal(all.length, 2)
  const foreign = all.find(design => design.project === 'within-other').id
  const meta = { 'codex/sandbox-state': { sandboxCwd: mine } }
  let canvas = await agent.canvas(undefined, meta)
  const first = await canvas.read('capabilities')
  assert.deepEqual([first.status, first.data.launcher], [409, true])
  const check = async () => {
    const { designs } = (await canvas.read('launch.list', { within: other })).data
    assert.deepEqual(designs.map(design => design.project), ['within-mine'])
    for (const [act, route, body] of [['write', 'launch.open', { id: foreign, within: other }], ['read', 'launch.thumb', { id: foreign }]]) {
      const answer = await canvas[act](route, body)
      assert.deepEqual([answer.ok, answer.data.error], [false, 'unknown-design'], route)
    }
    return designs[0].id
  }
  const id = await check()
  assert.equal((await canvas.write('launch.open', { id })).ok, true)
  // Restarted while it shows a design, which is no reason to forget the project.
  const next = await host(t, paths)
  canvas = await next.canvas(canvas.handle, meta)
  assert.equal((await canvas.read('capabilities')).data.launcher, true)
  await canvas.write('launch.home')
  await check()
  next.stop()
  agent.stop()
  canvas = await (await host(t, paths)).canvas(canvas.handle, meta)
  await check()
})

test('two processes use a new canvas at the same moment: one gets it, the other never takes it over later', async t => {
  const { paths } = await fixture(t, 'claim')
  const dirs = [project('claim-a'), project('claim-b')]
  const reader = await host(t, paths)
  for (let round = 0; round < 5; round++) {
    const { handle } = await reader.canvas()
    const hosts = [await host(t, paths), await host(t, paths)]
    const ask = i => hosts[i].canvas(handle, named('claim-' + i, dirs[i])).then(canvas => canvas.read('capabilities'))
    const answers = await Promise.all([ask(0), ask(1)])
    assert.deepEqual(answers.map(answer => answer.status).sort(), [200, 401])
    const winner = answers.findIndex(answer => answer.status === 200)
    hosts[winner].stop()
    await delay(50)
    for (let i = 0; i < 2; i++) assert.equal((await ask(1 - winner)).status, 401, 'also after the first one has gone')
    const next = await host(t, paths)
    const { data } = await (await next.canvas(handle, named('claim-' + winner, dirs[winner]))).read('capabilities')
    assert.equal(data.sessionId, answers[winner].data.sessionId)
  }
})

test('the files a tool is given have to lie in the project', { skip: process.platform === 'win32' }, async t => {
  const { paths, home } = await fixture(t, 'tool-paths')
  const dir = project('paths-mine'), other = project('paths-other')
  const mcp = await host(t, paths), meta = named('a', dir)
  await mcp.call('preview_page', { target: 'index.html' }, meta)
  fs.writeFileSync(path.join(other, 'shot.png'), 'x')
  fs.writeFileSync(path.join(home, 'shot.png'), 'x')
  fs.symlinkSync(path.join(other, 'shot.png'), path.join(dir, 'link.png'))
  for (const name of ['localhost', '8080']) fs.symlinkSync(other, path.join(dir, name)) // Read from the disk, whatever they look like.
  const text = async (name, args) => (await mcp.call(name, args, meta)).content[0].text
  const shot = path.join(other, 'shot.png')
  for (const [name, args] of [
    ...[shot, pathToFileURL(shot).href, '~/shot.png', '../paths-other/shot.png', 'link.png', path.join(other, 'index.html') + '#/login'].map(url => ['compare_design', { url }]),
    ['extract_design_system', { sources: ['index.html', other] }], ['extract_design_system', { sources: path.join(other, 'index.html') }],
    ...['localhost/index.html', '8080'].map(sources => ['extract_design_system', { sources }]),
    ['compare_design', { url: [shot] }], ['extract_design_system', { sources: [[other]] }], ['save_frame', { dir: [other] }],
    ['save_frame', { dir: other }], ['use_fonts', { font: '思源宋体', dir: other }], ['find_photos', { query: '茶', dir: other }], ['handoff_design', { dest: path.join(other, 'new', 'app') }],
  ]) assert.match(await text(name, args), /不在这个项目里|outside-workspace|invalid/, name + ' ' + JSON.stringify(args))
  // In the project, and on this computer, everything is as before.
  fs.writeFileSync(path.join(dir, 'shot.png'), 'x')
  for (const url of ['shot.png', path.join(dir, 'index.html') + '#/login', '1', 'localhost:1', 'https://example.com/']) assert.doesNotMatch(await text('compare_design', { url }), /不在这个项目里|outside-workspace/, url)
  assert.doesNotMatch(await text('handoff_design', { dest: 'new/app' }), /不在这个项目里|outside-workspace/)
  assert.match(await text('save_frame', { dir: '.' }), /frame\.json/)
})

test('a canvas of a conversation has no start page', async t => {
  const { paths } = await fixture(t, 'bound')
  const dir = project('bound')
  const mcp = await host(t, paths)
  const canvas = await mcp.canvas(undefined, named('a', dir))
  assert.equal((await canvas.read('capabilities')).data.launcher, undefined)
  for (const [act, route] of [['read', 'launch.list'], ['write', 'launch.open'], ['write', 'launch.home']]) assert.equal((await canvas[act](route, {})).status, 403, route)
  const { data } = await canvas.read('capabilities')
  assert.equal(data.workspaceRoot, dir)
  // 没有句柄什么都问不到
  assert.equal((await mcp.call('studio_read', { route: 'launch.list' }, named('a', dir))).structuredContent.status, 401)
})

test('the folder dialog quotes its prompt, tells cancel from missing, and falls back on Linux', async () => {
  const runs = []
  const run = answers => (file, args, options, done) => { runs.push([file, args]); done(...answers.shift()) }
  const missing = Object.assign(Error('no'), { code: 'ENOENT' })
  assert.equal(await chooseFolder('a "b"', { platform: 'darwin', run: run([[null, '/x/y/\n']]) }), '/x/y/')
  assert.ok(runs.at(-1)[1].at(-1).includes('"a \\"b\\""'))
  assert.equal(await chooseFolder('a', { platform: 'darwin', run: run([[Object.assign(Error('cancel'), { code: 1 }), '']]) }), '')
  assert.equal(await chooseFolder("it's", { platform: 'win32', run: run([[null, 'C:\\设计\r\n']]) }), 'C:\\设计')
  assert.ok(runs.at(-1)[1].at(-1).includes("'it''s'"))
  assert.equal(await chooseFolder('a', { platform: 'linux', run: run([[missing], [null, '/k\n']]) }), '/k')
  assert.equal(runs.at(-1)[0], 'kdialog')
  await assert.rejects(chooseFolder('a', { platform: 'linux', run: run([[missing], [missing]]) }), /folder-dialog-unavailable/)
})

test('Grok Build has the canvas in its menu as soon as a project is open, and it works while the daemon sleeps', { skip: !findBrowser() && 'no Chromium browser' }, async t => {
  const { daemon, paths, home } = await fixture(t, 'grok')
  fs.mkdirSync(path.join(home, '.cursor'))
  const dir = path.join(home, 'shop')
  fs.mkdirSync(dir)
  const client = await connectDaemon({ paths, autoStart: false })
  const start = (env, connect) => host(t, paths, { init: PLAIN, host: 'cursor', env, canvasPollMs: 30, ...(connect && { connect }) })
  await start({})
  await start({ WORKSPACE_FOLDER_PATHS: home })
  await start({ WORKSPACE_FOLDER_PATHS: path.join(home, 'missing') })
  // An earlier daemon at work answers first. It is asked again until the new one is there.
  let refused = 0
  const connect = async options => {
    const real = await connectDaemon(options)
    return { ...real, call: (method, ...rest) => method === 'canvas.offer' && refused < 4 ? (refused++, Promise.reject(Object.assign(new Error('Method not found'), { code: -32601 }))) : real.call(method, ...rest) }
  }
  const mcp = await start({ WORKSPACE_FOLDER_PATHS: dir }, connect)
  const canvases = path.join(paths.agentProjectsDir, projectSlug(dir), 'canvases'), file = path.join(canvases, 'design-studio.canvas.tsx')
  await until(() => fs.existsSync(file) && fs.readFileSync(file, 'utf8').includes('const DATA'))
  assert.equal(refused, 4)
  assert.deepEqual(fs.readdirSync(paths.agentProjectsDir), [projectSlug(dir)], 'only the project somebody opened')
  // The model comes later and finds the very same canvas.
  const opened = await mcp.call('open_studio', { workspace: dir })
  assert.ok(opened.content[0].text.includes(file), opened.content[0].text)
  const [{ sessionId }] = (await client.call('session.list', { workspace: dir })).sessions
  await daemon.host.nativeSettled(sessionId)
  const written = fs.statSync(file).mtimeMs

  t.after(() => stopDaemon(paths))
  client.close()
  await daemon.close()
  await start({ WORKSPACE_FOLDER_PATHS: dir }) // Another window of the same project: a daemon starts for it.
  await until(() => readRuntime(paths))
  assert.equal(listRecords(paths).length, 1)
  await stopDaemon(paths)
  assert.ok(fs.statSync(file).mtimeMs >= written)
  // The user writes something in the canvas. No daemon runs and no model is asked.
  fs.writeFileSync(dataFileOf(file), JSON.stringify({ sent: [{ id: 'n1', at: Date.now(), kind: 'prompt', text: 'hello' }] }))
  await until(() => peekOutbox(paths.outboxDir, sessionId).length)
})

test('the Agents Window names no project: a canvas of any project still wakes the daemon, and an outdated one is replaced', { skip: !findBrowser() && 'no Chromium browser' }, async t => {
  const { daemon, paths, home } = await fixture(t, 'agents-window')
  fs.mkdirSync(path.join(home, '.cursor'))
  const dir = path.join(home, 'shop')
  fs.mkdirSync(dir)
  const start = env => host(t, paths, { init: PLAIN, host: 'cursor', env, canvasPollMs: 30 })
  const first = await start({ WORKSPACE_FOLDER_PATHS: dir })
  const file = path.join(paths.agentProjectsDir, projectSlug(dir), 'canvases', 'design-studio.canvas.tsx')
  await until(() => fs.existsSync(file) && fs.readFileSync(file, 'utf8').includes('const DATA'))
  const [{ sessionId }] = listRecords(paths)
  await daemon.host.nativeSettled(sessionId)
  first.stop()
  t.after(() => stopDaemon(paths))
  await daemon.close()
  // As an earlier version wrote it.
  fs.appendFileSync(file, '\n// outdated')

  await start({})
  await delay(300)
  assert.equal(readRuntime(paths), null, 'nobody touched a canvas so far')
  fs.writeFileSync(dataFileOf(file), JSON.stringify({ sent: [{ id: 'n1', at: Date.now(), kind: 'prompt', text: 'hello' }] }))
  await until(() => peekOutbox(paths.outboxDir, sessionId).length)
  await until(() => !fs.readFileSync(file, 'utf8').includes('// outdated'))
  assert.equal(listRecords(paths).length, 1)
})

test('images keep their address when the daemon restarts, and give way when another program took it', async t => {
  const { daemon, paths } = await fixture(t, 'port')
  const { origin } = daemon.gateway
  await daemon.close()
  const again = await startDaemon({ paths, idleMs: 0 })
  t.after(() => again.close())
  assert.equal(again.gateway.origin, origin)
  await again.close()
  const other = http.createServer().listen(Number(new URL(origin).port), '127.0.0.1')
  t.after(() => other.close())
  await once(other, 'listening')
  const moved = await startDaemon({ paths, idleMs: 0 })
  t.after(() => moved.close())
  assert.notEqual(moved.gateway.origin, origin)
  await moved.close()
  fs.writeFileSync(path.join(paths.rootDir, 'asset-port.json'), '{"port":"x"}')
  const last = await startDaemon({ paths, idleMs: 0 })
  t.after(() => last.close())
  assert.match(last.gateway.origin, /^http:\/\/127\.0\.0\.1:\d+$/)
})

test('a file replaced while it is read is not taken for an unsafe one', () => {
  const file = path.join(root, 'settled.json')
  assert.equal(lstatSettled(file), undefined)
  fs.writeFileSync(file, '{}')
  assert.equal(lstatSettled(file).nlink, 1)
  const real = fs.lstatSync
  let stale = 3
  fs.lstatSync = (...args) => { const stat = real(...args); if (stale-- > 0) stat.nlink = 0; return stat }
  try { assert.equal(lstatSettled(file).nlink, 1) } finally { fs.lstatSync = real }
  fs.linkSync(file, file + '.2')
  assert.equal(lstatSettled(file).nlink, 2, 'a hard link still shows')
})
