import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { button, openPanel } from './fixtures/native-canvas/panel.mjs'

/** Outside DSH the studio can do what it does inside: the library, what the user has saved, sharing. */
const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'studio-v33-')))
after(() => fs.rmSync(root, { recursive: true, force: true }))
process.env.DESIGN_STUDIO_HOME = path.join(root, 'studio')
process.env.DESIGN_STUDIO_OFFLINE = '1'
process.env.DESIGN_STUDIO_LOCK_DIR = path.join(root, 'locks')
const { startDaemon, connectDaemon } = await import('../lib/standalone/daemon.js')
const { createBrowser, findBrowser } = await import('../lib/browser.js')
const { resolveStudioPaths } = await import('../lib/paths.js')
const { panelData } = await import('../lib/standalone/panel-data.js')
const { answerKey, panelSource } = await import('../lib/standalone/panel-file.js')
const { createHub } = await import('../lib/serve.js')
const { bundle, strictMeta } = await import('../lib/bundle.js')
const { createMarketRoutes } = await import('../lib/gallery/market-routes.js')
const read = name => fs.readFileSync(new URL('../lib/' + name, import.meta.url), 'utf8')
const needsChrome = { skip: !findBrowser() && 'no Chromium browser', timeout: 90_000 }

async function project(t, name) {
  const home = path.join(root, name), dir = path.join(home, 'shop')
  fs.mkdirSync(dir, { recursive: true })
  fs.mkdirSync(path.join(home, '.cursor'))
  fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html><meta charset="utf-8"><title>茶</title><h1>茶室</h1>')
  const paths = resolveStudioPaths({ mode: 'standalone', home, rootDir: path.join(home, '.design-studio') })
  const failures = []
  const daemon = await startDaemon({ paths, idleMs: 0, log: error => failures.push(error) })
  t.after(() => daemon.close())
  const { sessionId } = daemon.sessions.open({ workspace: dir })
  const tool = (name, args = {}) => daemon.host.callTool(sessionId, name, args, { pane: true, owner: 'mcp' })
  return { home, dir, paths, tool, failures, daemon, sessionId }
}

test('AI is told about the saved guidelines, and only what is in the library opens outside the project', async t => {
  const { home, paths, tool } = await project(t, 'saved')
  assert.equal((await tool('studio_context')).structuredContent.library, undefined)
  const own = path.join(paths.systemsDir, 'bamboo')
  fs.mkdirSync(own, { recursive: true })
  fs.writeFileSync(path.join(own, 'tokens.css'), ':root{--color-bg:#fff;--color-text:#111;--color-primary:#2f6f4f}')
  fs.writeFileSync(path.join(own, 'system.json'), JSON.stringify({ name: '青竹' }))
  fs.writeFileSync(path.join(own, 'components.html'), '<!doctype html><title>青竹</title><button>下单</button>')
  const context = await tool('studio_context')
  assert.match(context.structuredContent.library, /青竹/)
  assert.ok(context.structuredContent.library.includes(own))
  assert.match(context.text, /青竹/)
  const begun = await tool('begin_design_task', { taskId: 'one' })
  assert.match(JSON.stringify(begun.structuredContent), /青竹/)

  const { structuredContent } = await tool('preview_page', { target: path.join(own, 'components.html') })
  assert.ok(structuredContent.screens.some(({ key }) => key === 'components.html'))

  const outside = path.join(home, 'private.html')
  fs.writeFileSync(outside, '<p>private</p>')
  const refused = target => assert.rejects(async () => {
    const result = await tool('preview_page', { target })
    if (result.isError) throw Error(result.text)
  }, /outside-workspace/)
  await refused(outside)
  await refused(paths.systemsDir)
  await refused(path.join(paths.systemsDir, '..', 'sessions'))
  if (process.platform !== 'win32') {
    fs.symlinkSync(outside, path.join(own, 'alias.html'))
    await refused(path.join(own, 'alias.html'))
  }
})

/** The answers behind the panel, with a daemon which counts what it is asked. */
function answers() {
  const dir = path.join(root, 'answers')
  fs.mkdirSync(dir, { recursive: true })
  const paths = resolveStudioPaths({ mode: 'standalone', home: dir, rootDir: path.join(dir, '.design-studio') })
  const asked = []
  const replies = {
    market: { designs: [{ id: 'a', rev: '1', thumb: true }, { id: 'b', rev: '2', thumb: true }, { id: 'c', rev: '3' }] },
    motion: params => params.f ? { html: '<p>' + params.f } : { list: [{ id: 'fade', rev: '1' }, { id: 'pop', rev: '2' }] },
    mstage: { id: 'a', rev: '1', shots: ['1.webp', '2.webp'] },
    mlive: params => ({ id: 'a', rev: '1', screens: ['home.html', 'menu.html'], screen: params.screen || 'home.html', html: '<p>' }),
    pubshare: { on: false, dl: { done: false, got: 1 } },
  }
  const call = async (route, params) => {
    asked.push(route + ' ' + (params.f || params.id || '') + (params.screen ? '/' + params.screen : ''))
    const reply = replies[route]
    return { status: 200, data: typeof reply === 'function' ? reply(params) : reply ?? {} }
  }
  const data = panelData({ paths, call })
  const state = { rev: 1, screens: [] }
  let at = Date.now()
  return {
    asked, replies, data, state,
    ask(route, params, post) { return data.ask({ key: answerKey(route, params, post), route, [post ? 'body' : 'query']: params, at: ++at }) },
    async compose() {
      asked.length = 0
      return (await data.compose(data.start({ boot: { sessionId: 's', workspaceRoot: dir, capabilities: {} }, outbox: {}, state }, {}, []))).answers
    },
  }
}
const count = (asked, start) => asked.filter(name => name.startsWith(start)).length

test('a design which is one file brings the pictures its script names as well', async () => {
  const dir = path.join(root, 'single')
  fs.mkdirSync(path.join(dir, 'assets'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'assets/logo.png'), 'logo')
  const paths = resolveStudioPaths({ mode: 'standalone', home: dir, rootDir: path.join(dir, '.design-studio') })
  const html = '<img><script>document.images[0].src = "assets/logo.png"</script>'
  const pictures = async (target, more) => {
    const data = panelData({ paths, call: async route => ({ status: 200, data: route === 'bundle' ? { html, ...more } : {} }) })
    const state = { rev: 1, screens: [{ key: 'menu.html' }], focus: 'menu.html', target }
    return (await data.compose(data.start({ boot: { sessionId: 's', workspaceRoot: dir, capabilities: {} }, outbox: {}, state }, {}, []))).pictures
  }
  const single = { kind: 'file', root: dir, file: path.join(dir, 'menu.html'), designId: 'menu', scope: 'file' }
  const logo = { 'assets/logo.png': 'data:image/png;base64,' + Buffer.from('logo').toString('base64') }
  assert.deepEqual(await pictures(single), logo)
  assert.deepEqual(await pictures({ ...single, scope: 'directory', directory: true }), logo)
  assert.deepEqual(await pictures(single, { foreign: true }), {})
  assert.deepEqual(await pictures({ kind: 'proxy' }), {})
})

test('one cover brings all covers, a template brings its pictures and screens, one demo brings all', async () => {
  const panel = answers()
  await panel.compose()
  assert.equal(count(panel.asked, 'mthumb'), 0) // Nobody is in the library.

  panel.ask('mthumb', { id: 'a', r: '1' })
  let known = await panel.compose()
  assert.ok(known[answerKey('mthumb', { id: 'b', r: '2' })])
  assert.equal(known[answerKey('mthumb', { id: 'c', r: '3' })], undefined)

  panel.ask('mstage', { id: 'a', rev: '1' }, true)
  panel.ask('mlive', { id: 'a', rev: '1', mode: 'mcp-app' }, true)
  known = await panel.compose()
  assert.ok(known[answerKey('mshot', { id: 'a', f: '2.webp', r: '1' })])
  assert.ok(known[answerKey('mlive', { id: 'a', rev: '1', mode: 'mcp-app', screen: 'menu.html' }, true)])

  // The screens of the template before make room.
  panel.ask('mlive', { id: 'b', rev: '2', mode: 'mcp-app' }, true)
  known = await panel.compose()
  assert.ok(known[answerKey('mlive', { id: 'b', rev: '2', mode: 'mcp-app' }, true)])
  assert.equal(known[answerKey('mlive', { id: 'a', rev: '1', mode: 'mcp-app' }, true)], undefined)

  panel.ask('motion', { f: 'fade.html', theme: 'dark', r: '1' })
  known = await panel.compose()
  assert.ok(known[answerKey('motion', { f: 'pop.html', theme: 'dark', r: '2' })])
})

test('material stays when the design changes or something is written, everything else is asked again', async () => {
  const panel = answers()
  panel.ask('mthumb', { id: 'a', r: '1' })
  await panel.compose()
  panel.state.rev++
  await panel.compose()
  assert.equal(count(panel.asked, 'mthumb'), 0)
  assert.equal(count(panel.asked, 'systems'), 1)
  await panel.compose()
  assert.equal(count(panel.asked, 'systems'), 0)
  panel.data.invalidate()
  await panel.compose()
  assert.equal(count(panel.asked, 'systems'), 1)
  assert.equal(count(panel.asked, 'mthumb'), 0)
})

test('a tool which is being fetched is news only while it moves', async () => {
  const panel = answers()
  panel.ask('pubshare', { peek: true }, true)
  await panel.compose()
  assert.equal(await panel.data.poll(), false)
  panel.replies.pubshare = { on: false, dl: { done: false, got: 2 } }
  assert.equal(await panel.data.poll(), false) // Not more often than every second and a half.
  await delay(1600)
  assert.equal(await panel.data.poll(), true)
})

test('a template tells its screens apart, and gives none which it does not list', async () => {
  const packed = []
  const files = [{ path: 'home.html' }, { path: 'menu.html' }, { path: 'secret.html' }]
  const entry = { type: 'template', id: 'a', rev: '1', screens: [{ file: 'home.html' }, { file: 'menu.html' }] }
  const routes = createMarketRoutes({
    admit: () => true, readBody: async req => req.body, json: (res, code, body) => Object.assign(res, { code, body }), log() {},
    market: { stage: async () => ({ dir: '/staged', entry, files }) }, open: () => assert.fail('no server for a packed page'),
    packPage: (dir, screen) => { packed.push(dir + '/' + screen); return '<p>' + screen },
  })
  const live = async body => { const res = {}; await routes.mlive({ method: 'POST', body: { id: 'a', mode: 'mcp-app', ...body } }, res); return res }
  const first = await live({})
  assert.deepEqual([first.code, first.body.screen, first.body.html, first.body.screens], [200, 'home.html', '<p>home.html', ['home.html', 'menu.html']])
  assert.equal((await live({ screen: 'menu.html' })).body.html, '<p>menu.html')
  assert.equal(first.body.strict, true) // Tells the panel, which has no sandbox, to leave its scripts out.
  for (const screen of ['secret.html', '../home.html', '']) assert.equal((await live({ screen })).code, 404)
  assert.deepEqual(packed, ['/staged/home.html', '/staged/menu.html'])
})

test('the scripts of a template do not get into the panel, its links still work', () => {
  const page = '<!doctype html><head><meta charset="utf-8"></head><body onload="evilLoad()"><a href="menu.html" onclick="evilClick()">menu</a><script>evilScript()</script><script>window.__DSH_DESIGN__={"live":false,"remote":true,"app":true,"href":"https://template.invalid/home.html","sig":"","parents":[]};\n</script></body>'
  const source = strict => panelSource({ boot: {}, state: {}, done: {}, received: [], outbox: {}, dirs: {}, answers: { [answerKey('mlive', { id: 'a' }, true)]: { status: 200, data: { html: page, strict } } } })
  const evil = /const PAGES = \{[^]*?evil(?:Load|Click|Script)[^]*?\n\};/
  assert.match(source(false), evil) // This is what it would be without the mark.
  assert.doesNotMatch(source(true), evil)
  assert.match(source(true), /template\.invalid/)
})

test('the rules of a page by others come first, whatever the page says', () => {
  const rules = strictMeta('n')
  for (const [page, start] of [
    ['<!-- <head> --><script>evil()</script><html><head><title>t</title></head></html>', ''],
    ['<!-- a --><!doctype html><!-- <head> --><script>evil()</script><html><head></head></html>', '<!-- a --><!doctype html>'],
    ['<!doctype html><html lang="zh"><head><title>t</title></head></html>', '<!doctype html>'],
  ]) {
    const packed = bundle(page, { key: 'a.html', read: () => null, lead: rules + '<script nonce="n">1</script>', mode: 'mcp-app' })
    assert.ok(packed.startsWith(start), page)
    const at = packed.indexOf(rules)
    assert.ok(at >= 0 && !packed.slice(start.length, at).includes('evil') && !packed.slice(0, at).endsWith('<head>'), page)
    assert.ok(at < packed.indexOf('<head>', start.length) || !packed.includes('evil'), page)
  }
})

test('the live address of a template says which preview it belongs to, where previews are told apart', async () => {
  const entry = { type: 'template', id: 'a', rev: '1', screens: [{ file: 'home.html' }] }
  const live = async opened => {
    const res = {}
    await createMarketRoutes({
      admit: () => true, readBody: async req => req.body, json: (res, code, body) => Object.assign(res, { code, body }), log() {},
      market: { stage: async () => ({ dir: '/staged', entry, files: [{ path: 'home.html' }] }) }, open: async () => opened,
    }).mlive({ method: 'POST', body: { id: 'a' } }, res)
    return res.body
  }
  assert.equal((await live({ origin: 'http://127.0.0.1:9', generation: 'g' })).generation, 'g')
  assert.ok(!('generation' in await live({ origin: 'http://127.0.0.1:9' }))) // As in DSH.
})

test('comparing with a page made from the design shows that page', async t => {
  const at = await project(t, 'compare')
  fs.mkdirSync(path.join(at.dir, 'app'))
  fs.writeFileSync(path.join(at.dir, 'app', 'built.html'), '<!doctype html><title>built</title><h1>做出来的</h1>')
  await at.tool('preview_page', { target: 'index.html' })
  // In the window, where it is looked at in a frame.
  const client = await connectDaemon({ paths: at.paths, autoStart: false })
  t.after(() => client.close())
  const { url, consoleOrigin, sessionId } = await client.call('session.open', { workspace: at.dir, sessionId: at.sessionId })
  const send = async (route, body, token) => (await fetch(consoleOrigin + route, {
    method: 'POST', body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', Origin: consoleOrigin, 'Sec-Fetch-Site': 'same-origin', ...(token && { Authorization: 'Bearer ' + token }) },
  })).json()
  const { token } = await send('/standalone/api/exchange', { ticket: new URLSearchParams(new URL(url).hash.slice(1)).get('ticket') })
  const { live, error } = await send('/dsh-design-studio/api/impl', { session: sessionId, screen: 'index.html', url: path.join(at.dir, 'app', 'built.html') }, token)
  assert.equal(error, undefined)
  const page = await fetch(live)
  assert.equal(page.status, 200)
  assert.match(await page.text(), /做出来的/)
})

test('a request which comes after everything has closed opens no listeners again', async () => {
  const hub = createHub({ fixedPool: true, log() {} })
  assert.ok((await hub.previewOrigins()).length)
  hub.closeAll()
  assert.deepEqual(await hub.previewOrigins(), [])
  await assert.rejects(hub.open({ kind: 'file', root }, { sessionScope: 's' }), /pool closed/)
})

test('what is kept in two places is the same in both', () => {
  const cut = (source, start, end) => { const at = source.indexOf(start); assert.ok(at >= 0, start); return source.slice(at, source.indexOf(end, at)) }
  const plain = text => text.split('\n').map(line => line.trim()).filter(Boolean).join('\n')
  const folder = 'async function readDropFolder('
  assert.equal(plain(cut(read('standalone/web/host.js'), folder, 'async function cancelTask(')), plain(read('drop-folder.js').slice(read('drop-folder.js').indexOf(folder))))

  const body = source => cut(source, 'const asksOnly = ', '\n').replaceAll('?.', '.').replace(/QUESTIONS|questions/, 'Q').trim()
  const notes = read('standalone/native-notes.js'), host = read('standalone/web/panel-host.js')
  assert.equal(body(notes), body(host))
  const names = (source, name) => /\[([^\]]+)\]/.exec(cut(source, `const ${name} = new Set(`, ')'))[1].match(/\w+/g).sort()
  assert.deepEqual(names(notes, 'questions'), names(host, 'QUESTIONS'))
})

test('the library stays where one was when the panel starts again', needsChrome, async t => {
  const at = await project(t, 'browsing')
  await at.tool('preview_page', { target: 'index.html' })
  const { canvasFile } = (await at.tool('open_studio')).structuredContent
  const browser = createBrowser()
  t.after(() => browser.destroy())
  await openPanel(browser, canvasFile, async ui => {
    const tab = name => `[...document.querySelectorAll('.ddp [role=tab]')].find(e => e.textContent.startsWith(${JSON.stringify(name)}))`
    await ui.press(button('素材库'))
    await ui.press(tab('风格'))
    await ui.until(`${tab('风格')}.getAttribute('aria-selected') === 'true' && document.querySelectorAll('.ddp-lib .ddp-assetcard, .ddp-lib [data-style]').length`, 'the styles')
    await delay(400)
    const before = ui.starts
    fs.writeFileSync(path.join(at.dir, 'index.html'), '<!doctype html><meta charset="utf-8"><title>茶</title><h1>新茶室</h1>')
    await ui.again(before)
    await ui.until(`${tab('风格')}?.getAttribute('aria-selected') === 'true'`, 'the styles again')
    assert.deepEqual(await ui.problems(), [])
  })
  assert.deepEqual(at.failures.map(error => error.stack || error), [])
})

test('the tab of the library leads back to the list from a template which is open', needsChrome, async t => {
  const at = await project(t, 'peeking')
  await at.tool('preview_page', { target: 'index.html' })
  const { canvasFile } = (await at.tool('open_studio')).structuredContent
  const browser = createBrowser()
  t.after(() => browser.destroy())
  await openPanel(browser, canvasFile, async ui => {
    await ui.press(button('素材库'))
    await ui.press(`document.querySelector('.ddp-lib .ddp-mkc button, .ddp-lib .ddp-assetcard button')`)
    await ui.until(`document.querySelector('.ddp-qview')`, 'the template')
    await ui.press(button('素材库'))
    await ui.until(`!document.querySelector('.ddp-qview') && document.querySelector('.ddp-assetseg')`, 'the list')
    assert.deepEqual(await ui.problems(), [])
  })
  assert.deepEqual(at.failures.map(error => error.stack || error), [])
})

test('a guideline half filled in is still there when the panel starts again, and closes once it is saved', needsChrome, async t => {
  const at = await project(t, 'editing')
  const own = path.join(at.paths.systemsDir, 'bamboo')
  fs.mkdirSync(own, { recursive: true })
  fs.writeFileSync(path.join(own, 'tokens.css'), ':root{--color-bg:#fff;--color-text:#111;--color-primary:#2f6f4f}')
  fs.writeFileSync(path.join(own, 'system.json'), JSON.stringify({ name: '青竹' }))
  await at.tool('preview_page', { target: 'index.html' })
  const { canvasFile } = (await at.tool('open_studio')).structuredContent
  const browser = createBrowser()
  t.after(() => browser.destroy())
  await openPanel(browser, canvasFile, async ui => {
    await ui.press(button('我的'))
    await ui.press(`[...document.querySelectorAll('.ddp [role=tab]')].find(e => e.textContent.startsWith('设计规范'))`)
    const before = ui.starts
    await ui.press(`document.querySelector('.dd-sysc .ed')`)
    await ui.again(before) // Its details had to be asked for.
    await ui.until(`document.querySelector('.dd-sysed .nmf input')?.value === '青竹'`, 'the form')
    await ui.type('翠竹', '.dd-sysed .nmf input')
    const typed = ui.starts
    await ui.press(`document.querySelector('.dd-sysed .ft .pri:not(:disabled)')`)
    await ui.again(typed)
    await ui.toast('翠竹')
    await ui.until(`!document.querySelector('.dd-sysed') && !!document.querySelector('.dd-sysc')`, 'the list')
    assert.equal(JSON.parse(fs.readFileSync(path.join(own, 'system.json'), 'utf8')).name, '翠竹')
    assert.deepEqual(await ui.problems(), [])
  })
})

/** The panel asks nothing of the daemon by itself while the design is shared. */
test('a shared design does not start the panel again, a question to the daemon does', needsChrome, async t => {
  const browser = createBrowser()
  const server = http.createServer((req, res) => { res.setHeader('Content-Type', 'text/html'); res.end('<!doctype html><title>panel</title>') })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(async () => { await browser.destroy(); server.closeAllConnections(); server.close() })
  const seen = await browser.withPage({ url: `http://127.0.0.1:${server.address().port}/`, w: 600, h: 400 }, page => page.eval(`(async () => {
    ${answerKey}
    ${read('standalone/web/panel-host.js')}
    const state = {}, none = () => {}, wait = ms => new Promise(resolve => setTimeout(resolve, ms))
    let net
    startPanel({
      box: document.body, dark: true, pages: {}, scope: ['window'], answerKey, saved: {}, save: (name, value) => { state[name] = structuredClone(value) },
      data: { boot: { capabilities: {} }, state: { targetKey: 'T', designId: 'D', rev: 1, target: { kind: 'file', root: '/p' }, screens: [{ key: 'a.html' }], annotations: { list: [] } }, answers: {}, done: {}, received: [], outbox: {}, dirs: { sep: '/', exports: '/p/exports', refs: '/p/refs', newRefs: '/r', taken: [] } },
      installPageFrames: () => ({ shield: none }),
      code: { css: '', react: none, reactDom: none, client: none, host(view) {
        net = view.__DS_PANEL__.connect({ store: value => value, look: { set: none }, applyLook: none, api: url => new URL(url, 'http://studio'), toResponse: answer => answer, nativeFetch: none, say: key => key })
      } },
    })
    const post = (route, body) => net.fetch('/dsh-design-studio/api/' + route, { method: 'POST', body: JSON.stringify(body) })
    const quiet = [await post('pubshare', { update: true }), await post('phone', { follow: 'a.html' })].map(answer => answer.data.ok)
    await wait(400)
    const before = [(state.asks || []).length, (state.calls || []).length]
    post('pubshare', { peek: true })
    await wait(400)
    return { quiet, before, asks: state.asks.map(ask => ask.route), calls: (state.calls || []).length }
  })()`))
  assert.deepEqual(seen.quiet, [true, true])
  assert.equal(seen.before[0], 0)
  assert.deepEqual([seen.asks, seen.calls - seen.before[1]], [['pubshare'], 0])
})
