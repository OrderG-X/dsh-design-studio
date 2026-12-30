/**
 * 原生画布（对话里的 ui://）专用的打包：lib/bundle.js 的 mode: 'mcp-app'，和 bundle 接口上那几个参数。
 *   node --test test/test-v31-bundle-mcp-app.mjs
 * 纯函数加假的 DSH 路由，不开浏览器；真在沙盒里跑见 test-v31-mcp-app-ui.mjs。
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
import vm from 'node:vm'

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'studio-v31-bundle-')))
after(() => fs.rmSync(root, { recursive: true, force: true }))
process.env.HOME = process.env.USERPROFILE = path.join(root, 'home') // 插件把「预览什么」写在家目录下，别碰真的
fs.mkdirSync(process.env.HOME)
const { APP_IMG_MAX, APP_STORE_MARK, absolutize, appRuntime, bundle, isAssetBase, strictMeta } = await import('../lib/bundle.js')
const { apply, studio } = await import('../lib/index.js')
const { createDrafts } = await import('../lib/draft.js')
const { draftPart } = await import('../lib/serve.js')
const { tokenize } = await import('../lib/gallery/html.js')

const GATE = `http://127.0.0.1:5123/g/${'a'.repeat(43)}/`
const BIG = Buffer.alloc(APP_IMG_MAX + 1, 1), SMALL = Buffer.alloc(100, 1)
const pack = (html, files = {}, options = {}) => bundle(html, {
  key: 'home.html', read: rel => files[rel] == null ? null : Buffer.from(files[rel]), base: 'http://localhost:1/x/home.html', mode: 'mcp-app', assetBaseUrl: GATE, ...options,
})
const page = (head, body = '') => `<!doctype html><html><head>${head}</head><body>${body}</body></html>`
const everyScript = html => [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)].map(([, attrs, code]) => ({ attrs, code }))
const scripts = html => everyScript(html).filter(({ code }) => !code.includes(APP_STORE_MARK)) // 最前面的垫片另外测
const visible = html => html.replace(/<script>[^<]*(?:<(?!\/script>)[^<]*)*<\/script>/, '')

const site = path.join(root, 'site')
const put = (file, body) => { fs.mkdirSync(path.dirname(path.join(site, file)), { recursive: true }); fs.writeFileSync(path.join(site, file), body) }
put('home.html', page('<title>Home</title><script src="a.js"></script>', '<c-card title="拿铁"></c-card><img src="big.png">'))
put('plain.html', page('<title>Plain</title>', '<p>hi</p>'))
put('a.js', 'A = 1')
put('big.png', BIG)
put('mock.json', '{"user":"小郭"}')
put('components/card.html', '<article class="card">{{title}}</article>\n<style>.card{padding:4px}</style>\n')

const routes = new Map()
apply({
  logger: { warn() {} }, effect: fn => { const stop = fn(); if (typeof stop === 'function') after(stop); return () => {} }, get: () => null, on() {},
  webServer: { getOrigin: () => 'http://127.0.0.1:3080', register: route => { routes.set(route.path.split('/').at(-1), route.handler); return () => {} } },
})
await studio.tracker.setTarget('s', { kind: 'file', file: path.join(site, 'home.html'), root: site, directory: true }, { source: 'user', popup: false })

const ask = query => new Promise(resolve => {
  const res = { writeHead(status, headers) { Object.assign(this, { status, headers: headers || {}, headersSent: true }) }, setHeader() {}, getHeader() {}, end(body) { resolve({ status: this.status, headers: this.headers, data: body ? JSON.parse(String(body)) : null }) } }
  routes.get('bundle')({ url: `/dsh-design-studio/api/bundle?${new URLSearchParams({ session: 's', key: 'home.html', ...query })}`, method: 'GET', headers: { host: '127.0.0.1:3080', ...query.headers }, socket: { remoteAddress: '127.0.0.1' } }, res)
})
const APP = { mode: 'mcp-app', assetBaseUrl: GATE }

// ── 打包 ────────────────────────────────────────────────────────────────────

test('不传 mode：一点原生画布的东西都不带', () => {
  const files = { 'a.js': 'A = 1', 'big.png': BIG }
  const html = page('<script defer src="a.js"></script>', '<img src="big.png">')
  const plain = pack(html, files, { mode: undefined })
  assert.equal(plain, pack(html, files, { mode: undefined, assetBaseUrl: '' }))
  assert.ok(plain.includes('<base href="http://localhost:1/x/home.html">') && plain.includes('src="data:text/javascript'))
  assert.ok(!plain.includes('127.0.0.1:5123') && !plain.includes(APP_STORE_MARK))
})

test('图、字体、样式：小图放进页面，大的和字体给网关的绝对地址', () => {
  const out = pack(page('<base href="/zz/"><link rel=stylesheet href=css/app.css>', '<img src=big.png><img src="small.png" srcset="small.png 1x, big.png?v=2 2x"><img src="none.png"><img src="{{cover}}"><p style="background:url(big.png)"></p>'), {
    'css/app.css': '@import "base.css"; @font-face{src:url(../f/a.woff2)} .x{background:url(../small.png)} .y{mask:url("../i.svg#a")}',
    'css/base.css': 'b{color:red}', 'f/a.woff2': SMALL, 'small.png': SMALL, 'big.png': BIG, 'i.svg': '<svg><g id="a"/></svg>',
  })
  assert.doesNotMatch(out, /<base/)
  assert.ok(out.includes('b{color:red}') && out.includes(`url("${GATE}f/a.woff2")`) && out.includes(`url("${GATE}i.svg#a")`))
  assert.ok(out.includes(` src="${GATE}big.png"`) && out.includes(`${GATE}big.png?v=2 2x`) && out.includes(`url(${GATE}big.png)`))
  assert.match(out, /data-dsh-src="small\.png"[^>]* src="data:image\/png;base64,/)
  assert.ok(out.includes('src="{{cover}}"'), '模板占位不动')
  assert.ok(out.includes(`${GATE}none.png`), '没有的图照样给地址，体检报得出缺了哪张')
  assert.doesNotMatch(visible(out), /url\([^)]*\.\.\//)
})

test('跳出设计目录的地址不给网关', () => {
  const out = pack(page('', '<img src="../../secret.png"><script src="../../secret.js"></script>'), { 'big.png': BIG })
  assert.ok(!visible(out).includes(GATE) && visible(out).includes('src="../../secret.png"'))
})

test('脚本内联成正文：</script>、<!-- 不会提前收尾，值不变', () => {
  const source = 'globalThis.out = ["</script>", "<!--", "<script>"]'
  const [{ attrs, code }] = scripts(pack(page('<script src="a.js" id="q"></script>'), { 'a.js': source }))
  assert.match(attrs, /id="q"/)
  assert.doesNotMatch(attrs, /\ssrc=/)
  const sandbox = {}
  sandbox.globalThis = sandbox
  vm.runInNewContext(code, sandbox)
  assert.deepEqual([...sandbox.out], ['</script>', '<!--', '<script>'])
})

test('defer、async 的脚本挪到最后，按原来的先后', () => {
  const out = pack(page('<script defer src="one.js"></script><script src="now.js"></script><script async src="two.js"></script>', '<main></main>'), { 'one.js': 'ONE', 'two.js': 'TWO', 'now.js': 'NOW' })
  const at = ['NOW', '<main>', 'ONE', 'TWO', '</body>'].map(word => out.indexOf(word))
  assert.deepEqual(at, [...at].sort((a, b) => a - b))
  assert.ok(at.every(n => n >= 0))
})

test('ES 模块走网关，importmap 和行内模块里的相对地址改成绝对的', () => {
  const out = pack(page('<script type="importmap">{"imports":{"lit":"./m/lit.js","far":"https://esm.sh/x"}}</script><script type="module" src="m/main.js"></script><script type="module">import { z } from "./m/x.js"; import q from "lit"</script>'), { 'm/main.js': 'import "./x.js"', 'm/x.js': 'export const z = 1' })
  assert.match(out, new RegExp(`<script type="module" src="${GATE}m/main.js" crossorigin="anonymous"`))
  assert.ok(out.includes(`from "${GATE}m/x.js"`) && out.includes('from "lit"'))
  const maps = scripts(out).filter(({ attrs }) => /importmap/.test(attrs))
  assert.equal(maps.length, 1)
  const { lit, far } = JSON.parse(maps[0].code).imports
  assert.deepEqual([lit, far], [GATE + 'm/lit.js', 'https://esm.sh/x'])
})

test('没有网关：全部放进页面，一个本机地址都不留', () => {
  const files = { 'big.png': BIG, 'solo.js': 'document.title = "</script>"', 'm/main.js': 'import "./x.js"', 'm/x.js': 'X', 'f.woff2': SMALL, 'a.css': '@font-face{src:url(f.woff2)}' }
  const out = pack(page('<link rel="stylesheet" href="a.css"><script type="module" src="solo.js"></script><script type="module" src="m/main.js"></script>', '<img src="big.png">'), files, { assetBaseUrl: '' })
  assert.match(out, /<img [^>]*src="data:image\/png;base64,/)
  assert.match(out, /url\("data:font\/woff2;base64,/)
  // 不靠别的文件的模块直接写成行内：宿主的 CSP 一般不放行 data: 脚本
  const solo = scripts(out).find(({ attrs }) => /data-dsh-src="solo\.js"/.test(attrs))
  assert.match(solo.attrs, /type="module"/)
  assert.ok(solo.code.includes('document.title') && !/\ssrc=/.test(solo.attrs))
  assert.match(out, /<script type="module" src="data:text\/javascript/)
  assert.doesNotMatch(out, /src="http/)
})

test('写到一半的草稿也能换地址', () => {
  const out = absolutize('<link rel="stylesheet" href="css/a.css"><img src="a.png"><a href="b.html">b</a><img src="https://x.test/a.png">', { key: 'sub/home.html', assetBaseUrl: GATE })
  assert.ok(out.includes(`${GATE}sub/css/a.css`) && out.includes(`${GATE}sub/a.png`))
  assert.ok(out.includes('href="b.html"') && out.includes('https://x.test/a.png'))
})

test('边写边看：一段一段取，停在没写完的标签和第一个组件前', () => {
  const store = createDrafts(), file = path.join(site, 'draft.html')
  store.begin(file)
  store.push(file, '<!doctype html><html><head></head><body><h1>巷口</h1><img src="a')
  const map = text => absolutize(text, { key: 'draft.html', assetBaseUrl: GATE })
  const first = draftPart(store.get(file), { tag: '<!--TAG-->', map })
  assert.ok(first.text.includes('<!--TAG-->') && first.text.endsWith('巷口</h1>') && !first.done)
  store.push(file, '.png"><c-card title="x">')
  const second = draftPart(store.get(file), { from: first.next, tag: '<!--TAG-->', map })
  assert.ok(second.text.startsWith(`<img src="${GATE}a.png">`) && !second.text.includes('TAG') && !second.text.includes('<c-card'))
  assert.equal(second.done, true)
})

test('素材网关的地址只认本机的能力地址', () => {
  assert.ok(isAssetBase(GATE))
  for (const bad of ['', GATE.slice(0, -1), GATE + 'x', GATE.replace('127.0.0.1', 'localhost'), GATE.replace('http:', 'https:'), 'http://127.0.0.1:1/', `http://evil.test/g/${'a'.repeat(43)}/`, `javascript:${GATE}`, `${GATE}"><script>`]) assert.equal(isAssetBase(bad), false, bad)
})

test('别人做的设计：硬规矩里只多放行网关，不放行别的站', () => {
  const plain = strictMeta('n0'), app = strictMeta('n0', GATE)
  const origin = new URL(GATE).origin
  assert.ok(!plain.includes(origin) && app.includes(origin))
  assert.doesNotMatch(app, /unsafe-eval|\*|https?:(?!\/\/127\.0\.0\.1:5123)/)
})

// ── 最前面那段垫片 ──────────────────────────────────────────────────────────

/** 假的沙盒窗口：localStorage 用不了，父窗口收得到消息 */
function sandboxed(data) {
  const sent = [], listeners = []
  class History { pushState(state, title, url) { if (url) throw Object.assign(new Error('blocked'), { name: 'SecurityError' }); this.state = state } replaceState() {} }
  const parent = { postMessage: message => sent.push(message) }
  const window = {
    parent, History, history: new History(), URL, Map, Set, Proxy, Object, JSON, String,
    document: { baseURI: 'about:srcdoc', createElement: () => ({}), addEventListener() {} },
    StorageEvent: class { constructor(type, init) { Object.assign(this, init, { type }) } },
    events: [], dispatchEvent(event) { this.events.push(event) }, addEventListener(type, fn) { if (type === 'message') listeners.push(fn) },
  }
  window.window = window
  const [{ code }] = everyScript(appRuntime({ key: 'home.html' }))
  vm.runInNewContext(code.replace(APP_STORE_MARK, JSON.stringify(data)), window)
  return { window, sent, receive: message => { for (const fn of listeners) fn({ source: parent, data: { dsApp: 1, ...message }, stopImmediatePropagation() {} }) } }
}

test('存储：几屏共用一份，写一下告诉外面，别的屏写的收得到', () => {
  const { window, sent, receive } = sandboxed({ l: { user: '小郭' }, s: {}, m: {} })
  assert.equal(window.localStorage.getItem('user'), '小郭')
  assert.equal(window.localStorage.user, '小郭')
  assert.deepEqual(sent.map(message => message.type), ['store-hello'])
  receive({ type: 'store-all', data: { l: { user: '小郭' } } })
  window.localStorage.setItem('n', 1)
  assert.deepEqual({ ...sent.at(-1) }, { dsApp: 1, type: 'store', area: 'l', op: 'set', k: 'n', v: '1' })
  receive({ type: 'store', area: 'l', op: 'set', k: 'n', v: '2' })
  assert.equal(window.localStorage.getItem('n'), '2')
  assert.equal(window.events.at(-1).newValue, '2')
  window.localStorage.clear()
  assert.equal(window.localStorage.length, 0)
})

test('存储：一加载就写的，不会被随后到的那份旧数据冲掉', () => {
  const { window, receive } = sandboxed({ l: { seen: '0', gone: '1' }, s: {}, m: {} })
  window.localStorage.setItem('seen', '1')
  window.localStorage.removeItem('gone')
  window.sessionStorage.clear()
  receive({ type: 'store-all', data: { l: { seen: '0', gone: '1', other: 'x' }, s: { stale: '1' } } })
  assert.deepEqual([window.localStorage.getItem('seen'), window.localStorage.getItem('gone'), window.localStorage.getItem('other'), window.sessionStorage.length], ['1', null, 'x', 0])
})

test('单页应用换地址：沙盒不让换，记下状态不报错', () => {
  const { window } = sandboxed({ l: {}, s: {}, m: {} })
  window.history.pushState({ step: 2 }, '', '/step-2')
  assert.equal(window.history.state.step, 2)
})

// ── bundle 接口 ─────────────────────────────────────────────────────────────

test('接口：mode=mcp-app 给带垫片和 picker 的一份，网关地址写得不对就拒绝', async () => {
  const { status, data } = await ask(APP)
  assert.equal(status, 200)
  assert.ok(data.html.includes(APP_STORE_MARK) && data.html.includes(`${GATE}big.png`) && data.html.includes('拿铁'))
  assert.ok(!tokenize(data.html).some(({ type, tag }) => type === 'tag' && tag.name === 'base'))
  assert.ok(data.html.indexOf(APP_STORE_MARK) < data.html.indexOf('A = 1'), '垫片在设计的脚本前面')
  assert.ok(data.html.trimEnd().endsWith('</body></html>'))
  for (const bad of ['http://evil.test/g/x/', GATE + '../', 'x']) assert.deepEqual((await ask({ ...APP, assetBaseUrl: bad })).data, { error: 'bad assetBaseUrl' })
})

test('接口：不带 mode 的那份不受影响，两种不会串缓存', async () => {
  const before = (await ask({ parent: 'http://dsh.test' })).data.html
  await ask(APP)
  const after = (await ask({ parent: 'http://dsh.test' })).data.html
  assert.equal(after, before)
  assert.ok(!before.includes(APP_STORE_MARK) && !before.includes(GATE))
  const bare = (await ask({ mode: 'mcp-app' })).data.html
  assert.ok(bare.includes(APP_STORE_MARK) && !bare.includes(GATE))
})

test('接口：组件卡只有样子，没有脚本要跑的数据；没有这个组件给 404', async () => {
  const { status, data } = await ask({ ...APP, comp: 'card' })
  assert.equal(status, 200)
  assert.ok(data.html.includes('拿铁') && data.html.includes('.card{padding:4px}'))
  for (const comp of ['none', '../home', 'Card', '']) assert.equal((await ask({ ...APP, comp })).status, 404, comp)
})

test('接口：数据面板的小页带着这套数据；没有数据的设计给 404', async () => {
  const { status, data } = await ask({ mode: 'mcp-app', mock: '1' })
  assert.equal(status, 200)
  assert.ok(data.html.includes('小郭') && data.html.includes('ddpMock') && data.html.includes(APP_STORE_MARK))
  fs.renameSync(path.join(site, 'mock.json'), path.join(site, 'mock.off'))
  try { assert.equal((await ask({ mode: 'mcp-app', mock: '1' })).status, 404) } finally { fs.renameSync(path.join(site, 'mock.off'), path.join(site, 'mock.json')) }
})

test('经典脚本靠 document.currentScript.src 寻址时经网关保留 src；importmap 相对键与值同步映射到网关', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ds-bundle-edge-'))
  try {
    fs.writeFileSync(path.join(dir, 'classic.js'), 'window.BASE = new URL("./chunk.js", document.currentScript.src).href')
    fs.writeFileSync(path.join(dir, 'replacement.js'), 'export const v = 42')
    const html = `<!doctype html><html><head>
      <script type="importmap">{"imports":{"bare":"./replacement.js","./dep.js":"./replacement.js","./sub/":"./real/"},"scopes":{"./sub/":{"./x.js":"./replacement.js"}}}</script>
    </head><body>
      <script src="./classic.js"></script>
      <script type="module">import { v } from './dep.js'; window.V = v</script>
    </body></html>`
    fs.writeFileSync(path.join(dir, 'index.html'), html)
    const out = bundle(html, { root: dir, key: 'index.html', mode: 'mcp-app', assetBaseUrl: GATE })
    assert.ok(out.includes(`src="${GATE}classic.js"`), 'classic script using currentScript keeps gateway src')
    const im = /<script type="importmap">([\s\S]*?)<\/script>/i.exec(out)
    assert.ok(im)
    const parsed = JSON.parse(im[1])
    assert.equal(parsed.imports.bare, `${GATE}replacement.js`)
    assert.equal(parsed.imports[`${GATE}dep.js`], `${GATE}replacement.js`)
    assert.equal(parsed.imports[`${GATE}sub/`], `${GATE}real/`)
    assert.equal(parsed.scopes[`${GATE}sub/`][`${GATE}x.js`], `${GATE}replacement.js`)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
