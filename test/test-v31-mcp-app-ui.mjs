/**
 * 对话里的原生画布（MCP Apps 的 ui://）从头到尾跑一遍：
 *   node --test test/test-v31-mcp-app-ui.mjs
 *
 * 真守护进程、真 MCP 进程、真外壳、真 client.js。只有宿主是假的：一个网页按 Codex Desktop 实测到的报文收发，
 * 画布那一页带着和它一样严的 CSP（只放行素材网关）。没有 Chrome 系浏览器就跳过这几条，不开浏览器的照跑。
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
import { pathToFileURL } from 'node:url'
import vm from 'node:vm'
import zlib from 'node:zlib'

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'studio-v31-ui-')))
after(() => fs.rmSync(root, { recursive: true, force: true }))
process.env.DESIGN_STUDIO_HOME = path.join(root, 'studio')
process.env.DESIGN_STUDIO_OFFLINE = '1'
process.env.DESIGN_STUDIO_LOCK_DIR = path.join(root, 'locks')
const { startDaemon, connectDaemon } = await import('../lib/standalone/daemon.js')
const { createLiveView } = await import('../lib/standalone/live-view.js')
const { runMcpStdio } = await import('../lib/standalone/mcp.js')
const { APP_MIME, BOOT_SLOT, CANVAS_URI, buildShell, inlineScript, readCanvasResource } = await import('../lib/standalone/mcp-app-resource.js')
const { createBrowser } = await import('../lib/browser.js')
const { resolveStudioPaths } = await import('../lib/paths.js')

async function when(check, what = String(check), ms = 8000) {
  for (const deadline = Date.now() + ms; !check(); await delay(20)) if (Date.now() > deadline) assert.fail('没等到：' + what)
}
const lib = file => fs.readFileSync(new URL('../lib/' + file, import.meta.url), 'utf8')
const listen = server => new Promise((resolve, reject) => {
  server.once('error', reject)
  server.listen(0, '127.0.0.1', () => resolve(server.address().port))
})

/** 一张够大的 PNG（随机像素，压不小）：超过内联上限，得从素材网关取 */
function noisePng(size = 96) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]), out = Buffer.alloc(body.length + 8)
    out.writeUInt32BE(data.length, 0)
    body.copy(out, 4)
    out.writeUInt32BE(zlib.crc32(body), body.length + 4)
    return out
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(size, 0)
  head.writeUInt32BE(size, 4)
  head.set([8, 2, 0, 0, 0], 8)
  let x = 7
  const next = () => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return x & 255 }
  const rows = Buffer.alloc(size * (size * 3 + 1)).map((_, i) => i % (size * 3 + 1) ? next() : 0)
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(rows)), chunk('IEND', Buffer.alloc(0))])
}

/** 设计页里的探针：沙盒里的页面外面摸不到，由它自己跑一句、把结果报给宿主那页 */
const PROBE = `<script>addEventListener('message', async ({ data }) => {
  if (!data?.run) return
  try {
    const script = document.createElement('script')
    script.textContent = 'window.__run = () => (' + data.run + ')'
    document.head.append(script)
    script.remove()
    top.postMessage({ ran: data.id, value: await window.__run() }, '*')
  } catch (error) {
    top.postMessage({ ran: data.id, error: error?.stack || String(error) }, '*')
  }
})
addEventListener('load', () => top.postMessage({ loaded: [document.title, origin, document.querySelector('img.hero')?.naturalWidth || 0, document.documentElement.dataset.module || ''] }, '*'))</script>`
const HOME = `<!doctype html><html lang="zh"><head><meta charset="utf-8"><title>首页</title><link rel="stylesheet" href="css/site.css"></head>
<body><h1>咖啡馆</h1><p class="lead">现磨现做</p><button class="buy">下单</button><a class="next" href="about.html">关于我们</a>
<a class="out" href="https://example.com/menu" target="_blank">菜单</a>
<img class="hero" src="img/hero.png" alt="门店" width="96" height="96">
<script src="js/classic.js"></script><script type="module" src="js/main.js"></script>${PROBE}</body></html>`
const ABOUT = `<!doctype html><html lang="zh"><head><meta charset="utf-8"><title>关于我们</title><link rel="stylesheet" href="css/site.css"></head><body><h1>关于我们</h1><p class="seen"></p><script>document.querySelector(".seen").textContent = localStorage.getItem("visits") || "0"</script>${PROBE}</body></html>`
function workspace(name, files = {}) {
  const dir = path.join(root, name)
  const all = {
    'index.html': HOME, 'about.html': ABOUT, 'img/hero.png': noisePng(),
    'css/site.css': 'body{margin:0;font-family:sans-serif}h1{color:rgb(1, 2, 3)}.buy{padding:12px 20px}',
    'js/classic.js': 'document.documentElement.dataset.classic = "1"; localStorage.setItem("visits", String(Number(localStorage.getItem("visits") || 0) + 1))',
    'js/main.js': 'import { word } from "./word.js"; document.documentElement.dataset.module = word',
    'js/word.js': 'export const word = "ok"',
    ...files,
  }
  const pause = new Int32Array(new SharedArrayBuffer(4))
  let lastHtmlBorn = 0
  for (const [file, body] of Object.entries(all)) if (body != null) {
    const full = path.join(dir, file)
    fs.mkdirSync(path.dirname(full), { recursive: true })
    // Windows NTFS 的文件创建时间按 ~15.6ms 跳一次：连着写两页会拿到同一时刻，退回按名字排会把 about 排到 index 前面
    if (file.endsWith('.html') && lastHtmlBorn) {
      while (Date.now() <= lastHtmlBorn + 40) Atomics.wait(pause, 0, 0, 10)
    }
    fs.writeFileSync(full, body)
    if (file.endsWith('.html')) lastHtmlBorn = Math.max(Date.now(), fs.statSync(full).birthtimeMs || 0)
  }
  return dir
}

// ── 假宿主 ──────────────────────────────────────────────────────────────────

/** 在宿主那一页里跑。按 Codex Desktop 实测到的样子回话；H.message 决定这次发消息怎么了结 */
function hostScript(given) {
  const frame = document.getElementById('app')
  const post = message => frame.contentWindow.postMessage({ jsonrpc: '2.0', ...message }, '*')
  const H = window.H = {
    log: [], loaded: [], message: 'ok', held: [], opened: [], context: given.context, capabilities: given.capabilities,
    get app() { return frame.contentWindow },
    of: method => H.log.filter(item => item.method === method).map(item => item.params),
    notify: (method, params) => post({ method, params }),
    // 画布那一页的 CSP 不许 eval，和真宿主一样；内联脚本放行，就从那儿进去
    run(expression) {
      const script = H.app.document.createElement('script')
      script.textContent = 'window.__run = () => (' + expression + ')'
      H.app.document.head.append(script)
      script.remove()
      return H.app.__run()
    },
    /** 在第 i 屏的设计页里跑 */
    inFrame: (i, run) => new Promise((resolve, reject) => {
      const win = H.app.document.querySelectorAll('iframe.ddp-frame.cur')[i]?.contentWindow
      if (!win) return reject(new Error(`frame ${i} not mounted`))
      const id = 'run-' + Math.random()
      const timer = setTimeout(() => { removeEventListener('message', on); reject(new Error(`frame ${i} timeout`)) }, 3000)
      function on({ data }) {
        if (data?.ran !== id) return
        clearTimeout(timer)
        removeEventListener('message', on)
        if (data.error) reject(new Error(data.error))
        else resolve(data.value)
      }
      addEventListener('message', on)
      win.postMessage({ run, id }, '*')
    }),
    ask: (method, params) => new Promise(resolve => {
      const id = 'host-' + Math.random()
      addEventListener('message', function on({ data }) { if (data?.id === id) { removeEventListener('message', on); resolve(data) } })
      post({ id, method, params })
    }),
  }
  addEventListener('message', async event => {
    const message = event.data
    if (message?.loaded) H.loaded.push(message.loaded)
    if (event.source !== frame.contentWindow || message?.jsonrpc !== '2.0') return
    H.log.push(message)
    if (!message.method || message.id === undefined) return
    const { id, method, params } = message
    const reply = result => post({ id, result }), refuse = (code, text) => post({ id, error: { code, message: text } })
    switch (method) {
      case 'ui/initialize':
        return reply({ protocolVersion: params.protocolVersion, hostInfo: { name: 'fake', version: '1' }, hostCapabilities: H.capabilities, hostContext: H.context })
      case 'tools/call': {
        if (H.tools) return refuse(H.tools.code, H.tools.text)
        const response = await fetch('/call', { method: 'POST', body: JSON.stringify(params) })
        return response.ok ? reply(await response.json()) : refuse(-32000, 'Tool transport failed')
      }
      case 'ui/message': {
        if (H.message === 'hang') return void H.held.push((result = {}) => reply(result))
        if (H.message === 'error') return refuse(-32000, 'Conversation is unavailable')
        if (H.message === 'denied') return refuse(-32000, 'User denied the message')
        if (H.message?.result) return reply(H.message.result)
        if (H.message?.code) return refuse(H.message.code, H.message.text)
        return reply({})
      }
      case 'ui/open-link': H.opened.push(params.url); return reply({})
      case 'ui/request-display-mode': return reply({ mode: params.mode })
      case 'ui/update-model-context': case 'openai/files/open': return reply({})
      default: refuse(-32601, 'Method not found')
    }
  }, {ready: ""})
}

const CAPABILITIES = {
  message: { text: {} }, updateModelContext: { text: {}, structuredContent: {} }, openLinks: {}, serverTools: {},
  experimental: { 'openai/message': { draft: {} }, 'openai/modelContext': {}, 'openai/files': {} },
}
const CONTEXT = {
  theme: 'light', locale: 'zh-CN', displayMode: 'fullscreen', availableDisplayModes: ['inline', 'fullscreen'],
  styles: { variables: { '--color-background-primary': 'rgb(250, 250, 250)', '--color-text-primary': 'rgb(10, 10, 10)' } },
  safeAreaInsets: { top: 0, right: 0, bottom: 0, left: 0 }, toolInfo: { tool: { name: 'open_studio', inputSchema: { type: 'object' } } },
}
const WATCH = `<script>
window.__problems = []
{
  const wait = window.setTimeout, get = window.fetch.bind(window)
  window.setTimeout = (fn, ms, ...args) => wait(fn, window.__hurry?.[ms] ?? ms, ...args)
  window.fetch = (...args) => window.__cut ? Promise.reject(new TypeError('cut')) : get(...args)
  // 问凭证用的沙盒框一直没回音
  const { set, ...rest } = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'srcdoc')
  Object.defineProperty(HTMLIFrameElement.prototype, 'srcdoc', { ...rest, set(html) { const mute = window.__mute && html.includes('dsGrant'); if (mute) window.__mute++; set.call(this, mute ? '' : html) } })
  const note = (kind, text) => window.__problems.push(kind + ': ' + text)
  addEventListener('securitypolicyviolation', e => note('csp', e.violatedDirective + ' ' + e.blockedURI))
  addEventListener('error', e => note('error', e.message || e.target?.src || e.target?.href), true)
  addEventListener('unhandledrejection', e => note('rejection', e.reason?.message || e.reason))
  for (const level of ['error', 'warn']) { const old = console[level]; console[level] = (...args) => { note(level, args.join(' ')); old.apply(console, args) } }
}
</script>`

function mcpProcess(t, paths, dir, threadId, agy, menu) {
  const stdin = new PassThrough(), stdout = new PassThrough(), stderr = new PassThrough().resume()
  const waiting = new Map()
  const lines = createInterface({ input: stdout })
  lines.on('line', line => { const message = JSON.parse(line); waiting.get(message.id)?.(message); waiting.delete(message.id) })
  const server = runMcpStdio({ paths, workspace: process.cwd(), stdin, stdout, stderr })
  const stop = () => { server.stop(); stdin.destroy(); stdout.end(); lines.close() }
  t.after(stop)
  let seq = 0
  const send = (method, params) => new Promise(resolve => {
    waiting.set(++seq, resolve)
    stdin.write(JSON.stringify({ jsonrpc: '2.0', id: seq, method, params }) + '\n')
  }, {ready: ""})
  // menu：从宿主菜单里点开的，什么都不说
  const _meta = menu ? {} : agy ? { 'antigravity.google/conversation_id': threadId } : {
    threadId, 'codex/sandbox-state': { sandboxCwd: pathToFileURL(dir).href },
    'x-codex-turn-metadata': { thread_id: threadId, workspaces: { [dir]: {} } },
  }
  return { send, stop, call: async (name, args = {}) => (await send('tools/call', { name, arguments: args, _meta })).result }
}

/** 守护进程 + 一个对话 + 假宿主。open() 每次读一份新的画布资源，等于开一个新标签页 */
async function studio(t, name, { files, target = 'index.html', capabilities = CAPABILITIES, context = {}, asset = origin => origin, sandbox = '', agy = false, menu = false, ...options } = {}) {
  const dir = workspace(name, files)
  const paths = resolveStudioPaths({ mode: 'standalone', home: root, rootDir: path.join(process.env.DESIGN_STUDIO_HOME, name) })
  const daemon = await startDaemon({ paths, idleMs: 0, ...options })
  const client = await connectDaemon({ paths, autoStart: false })
  // agy：宿主只报对话，项目由模型自己写
  const start = async (menu = false) => {
    const mcp = mcpProcess(t, paths, dir, 'thread-' + name, agy, menu)
    await mcp.send('initialize', { protocolVersion: '2025-06-18', capabilities: { extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: [APP_MIME] } } } })
    return mcp
  }
  const mcp = await start()
  if (target) { const shown = await mcp.call('preview_page', { target, ...(agy && { workspace: dir }) }); assert.ok(!shown.isError, shown.content[0].text) }
  // lose：办了，回包丢了。cut：根本没送到。fake：不送，直接这样回
  const rig = { dir, daemon, client, mcp, calls: [], lose: null, cut: null, fake: null, pages: new Map(), flying: 0, most: 0, slow: 0,
    async restart() { rig.mcp.stop(); rig.mcp = await start(menu) } }
  if (menu) await rig.restart()
  const server = http.createServer(async (req, res) => {
    const { pathname, searchParams } = new URL(req.url, 'http://x')
    if (pathname === '/call') {
      let body = ''
      for await (const chunk of req) body += chunk
      const { name: tool, arguments: args } = JSON.parse(body)
      const call = { tool, ...args, bytes: Buffer.byteLength(body) }
      rig.calls.push(call)
      rig.most = Math.max(rig.most, ++rig.flying)
      res.once('close', () => { rig.flying-- })
      if (rig.slow) await delay(rig.slow)
      if (rig.cut?.(args)) return res.writeHead(502).end()
      const faked = rig.fake?.(args)
      if (faked) return res.end(JSON.stringify({ content: [], structuredContent: faked }))
      const result = await rig.mcp.call(tool, args)
      call.answer = result.structuredContent?.data
      if (rig.lose?.(args, result)) return res.writeHead(502).end() // 办了，但回包丢了
      return res.end(JSON.stringify(result))
    }
    if (pathname === '/app') {
      const page = rig.pages.get(searchParams.get('n'))
      res.setHeader('Content-Type', 'text/html; charset=utf-8')
      res.setHeader('Content-Security-Policy', `default-src 'none'; script-src 'unsafe-inline' ${page.asset}; style-src 'unsafe-inline' ${page.asset}; img-src data: ${page.asset}; font-src ${page.asset}; connect-src ${page.asset}; frame-src 'none'; base-uri 'none'`)
      return res.end(page.html.replace('<head>', '<head>' + WATCH + page.lead))
    }
    if (pathname !== '/') return res.writeHead(404).end()
    res.setHeader('Content-Type', 'text/html; charset=utf-8')
    res.end(`<!doctype html><meta charset="utf-8"><link rel="icon" href="data:,"><style>html,body{margin:0;height:100%;overflow:hidden}iframe{border:0;width:100%;height:100%}</style>
<iframe id="app" allow="loopback-network" ${sandbox && `sandbox="${sandbox}"`}></iframe><script>(${hostScript})(${JSON.stringify({ capabilities, context: { ...CONTEXT, ...context } })})
document.getElementById('app').src = '/app?n=${searchParams.get('n')}'</script>`)
  }, {ready: ""})
  const port = await listen(server)
  t.after(async () => { server.closeAllConnections(); server.close(); client.close(); await daemon.close() })
  let n = 0
  rig.open = async (lead = '') => {
    const { result } = await rig.mcp.send('resources/read', { uri: CANVAS_URI })
    const { text, _meta } = result.contents[0]
    const id = String(++n)
    rig.pages.set(id, { html: text, lead, asset: asset(_meta.ui.csp.connectDomains[0]) })
    return `http://127.0.0.1:${port}/?n=${id}`
  }
  rig.did = route => rig.calls.filter(call => call.route === route).map(call => call.body ?? call.query)
  return rig
}

const browser = createBrowser()
after(() => browser.destroy())
const live = (name, fn, timeout = 60_000) => test(name, { skip: browser.available() ? false : '没找到 Chrome 系浏览器', timeout }, fn)

/** 开一个画布。app(表达式) 在画布那一页里算，host(表达式) 在宿主那一页里算 */
async function visit(rig, fn, { url, hurry, w = 1200, h = 860, ready = `document.querySelector('.ddp-floatchat')` } = {}) {
  return browser.withPage({ url: url || await rig.open(hurry && `<script>window.__hurry = ${JSON.stringify(hurry)}</script>`), w, h }, async page => {
    const app = expression => page.eval(`H.run(${JSON.stringify(expression)})`)
    const ui = {
      ...page, host: page.eval, app,
      design: (expression, i = 0) => page.eval(`H.inFrame(${i}, ${JSON.stringify(expression)})`),
      async until(expression, what = expression, run = app, ms = 10_000) {
        for (const deadline = Date.now() + ms; ; await delay(40)) {
          const value = await run(`(() => { try { const value = ${expression}; return value?.nodeType ? true : value } catch { return null } })()`).catch(() => null)
          if (value) return value
          if (Date.now() > deadline) assert.fail(`没等到：${what}\n` + await app(`document.body.innerText.slice(0, 800) + JSON.stringify(window.__problems)`) + '\n' + JSON.stringify(rig.calls.slice(-6)).slice(0, 1200))
        }
      },
      async press(expression) { await ui.until(expression); await app(`(${expression}).click()`) },
      /** 第 i 屏的设计页里某个元素，在整个窗口里的中心点 */
      async at(selector, i = 0) {
        const [x, y, width] = await ui.design(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2, innerWidth] })()`, i)
        return app(`(() => { const r = document.querySelectorAll('iframe.ddp-frame.cur')[${i}].getBoundingClientRect(), z = r.width / ${width}; return [r.x + ${x} * z, r.y + ${y} * z] })()`)
      },
      /** 选择模式下点一个元素，直到 told() 说选上了：消息要传进沙盒才生效，机器忙时头一下可能点早了 */
      async pick(click, told) {
        await ui.press(button('选择'))
        for (let i = 0; i < 20; i++) {
          await click()
          for (let j = 0; j < 10; j++) { if (await page.eval(told)) return; await delay(50) }
        }
        assert.fail('没选上：' + told)
      },
      async send(text) { await ui.type(text); await ui.press(`document.querySelector('.ddp-floatchat .send:not(:disabled)')`) },
      type: (text, selector = '.ddp-floatchat input') => app(`(() => {
        const input = document.querySelector(${JSON.stringify(selector)})
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(text)})
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })()`),
      toast: text => ui.until(`document.querySelector('.ddp').innerText.includes(${JSON.stringify(text)})`, '消息条「' + text + '」'),
      problems: () => app('window.__problems'),
    }
    if (ready) await ui.until(ready, '画布')
    return fn(ui)
  }, {ready: ""})
}
/** DS_SHOTS=目录 时把几个关键画面存下来看 */
const shoot = async (page, name) => { if (process.env.DS_SHOTS) fs.writeFileSync(path.join(process.env.DS_SHOTS, name + '.png'), await page.shot({ format: 'png' })) }
const button = name => `[...document.querySelectorAll('button, [role=menuitem], [role=tab]')].find(e => e.checkVisibility() && (e.textContent.trim() === ${JSON.stringify(name)} || e.getAttribute('aria-label') === ${JSON.stringify(name)}))`

const TWO = `document.querySelectorAll('iframe.ddp-frame.cur').length === 2 && top.H.loaded.length >= 2`
const send = message => message._meta['openai/message'].send
const words = message => message.content[0].text

live('原生画布从头开到底：沙盒、素材、主题，一次都不碰控制台', async t => {
  const rig = await studio(t, 'opens')
  await visit(rig, async page => {
    const [init] = await page.host(`H.of('ui/initialize')`)
    assert.equal(init.protocolVersion, '2026-01-26')
    assert.equal((await page.host(`H.of('ui/notifications/initialized').length`)), 1)
    await page.until(`document.documentElement.dataset.module === 'ok' && document.querySelector('img.hero').naturalWidth === 96`, '设计页的模块和大图', page.design)

    const frames = await page.app(`[...document.querySelectorAll('iframe')].map(f => ({ sandbox: f.getAttribute('sandbox'), allow: f.getAttribute('allow'), policy: f.referrerPolicy, src: f.getAttribute('src'), inline: !!f.srcdoc }))`)
    assert.equal(frames.length, 2)
    for (const frame of frames) assert.deepEqual(frame, { sandbox: 'allow-scripts allow-forms', allow: 'loopback-network', policy: 'no-referrer', src: null, inline: true })
    assert.deepEqual(await page.design(`[origin, getComputedStyle(document.querySelector('h1')).color, document.documentElement.dataset.classic]`), ['null', 'rgb(1, 2, 3)', '1'])
    const asset = await page.design(`new URL(document.querySelector('img.hero').src).origin`)
    assert.notEqual(asset, `http://127.0.0.1:${rig.daemon.port}`)
    // 设计页里够不着画布，画布里也没有控制台的地址和令牌
    assert.equal(await page.design(`(() => { try { return String(parent.document.title) } catch (e) { return e.name } })()`), 'SecurityError')
    assert.equal(await page.app(`document.documentElement.outerHTML.includes('127.0.0.1:${rig.daemon.port}')`), false)
    // 首页一加载就写的存储，传到了后打开的那一屏
    assert.equal(await page.design(`localStorage.getItem('visits')`), '1')
    await page.until(`localStorage.getItem('visits') === '1'`, '另一屏收到存储', expression => page.design(expression, 1))

    const look = () => page.app(`[document.documentElement.dataset.dsTheme, getComputedStyle(document.documentElement).getPropertyValue('--color-background-primary'), document.documentElement.style.getPropertyValue('--ds-safe-top')]`)
    assert.deepEqual(await look(), ['light', 'rgb(250, 250, 250)', '0px'])
    await page.host(`H.notify('ui/notifications/host-context-changed', { theme: 'dark', safeAreaInsets: { top: 12 }, styles: { variables: { '--color-background-primary': 'rgb(20, 20, 20)', 'color': 'red' } } })`)
    await page.until(`document.documentElement.dataset.dsTheme === 'dark'`)
    assert.deepEqual(await look(), ['dark', 'rgb(20, 20, 20)', '12px'])
    assert.equal(await page.app(`document.documentElement.style.color + document.documentElement.style.getPropertyValue('--color-text-primary')`), '')

    // 宿主的输入条浮在底部：工具条和输入框都抬到它上面，挪走了就放回去
    const lowest = () => page.app(`Math.max(...[...document.querySelectorAll('.ddp-floatchat, .ddp-dock.dd-isl, .ddp-zoom')].map(e => e.getBoundingClientRect().bottom))`)
    const before = await lowest()
    await page.host(`H.notify('ui/notifications/host-context-changed', { 'openai/occludingRects': [{ x: 300, y: 780, width: 600, height: 60 }] })`)
    await page.until(`Math.max(...[...document.querySelectorAll('.ddp-floatchat, .ddp-dock.dd-isl, .ddp-zoom')].map(e => e.getBoundingClientRect().bottom)) <= 780`, '底下几条都让开')
    await page.host(`H.notify('ui/notifications/host-context-changed', { 'openai/occludingRects': [] })`)
    await page.until(`document.documentElement.style.getPropertyValue('--dd-clear') === '0px'`)
    assert.equal(await lowest(), before)

    assert.deepEqual((await page.host(`H.ask('ping', {})`)).result, {})
    assert.deepEqual((await page.host(`H.ask('ui/resource-teardown', {})`)).result, {})
    assert.deepEqual(await page.problems(), [])
    assert.ok(rig.calls.every(call => ['studio_read', 'studio_write'].includes(call.tool) && call.canvasHandle))
  })
})

live('选中的元素随时告诉模型；加入对话只放进输入框，发送走记账', async t => {
  const rig = await studio(t, 'talks')
  await visit(rig, async page => {
    await page.until(TWO)
    await page.pick(async () => page.click(...await page.at('.buy')), `!!H.of('ui/update-model-context').at(-1)?.content.length`)
    const { content: [item], structuredContent } = await page.host(`H.of('ui/update-model-context').at(-1)`)
    assert.match(item.text, /button\.buy「下单」/)
    assert.deepEqual(item._meta, { 'openai/title': 'button.buy', 'openai/group': { title: '设计台' } })
    assert.equal(structuredContent.designStudio.screen.key, 'index.html')

    await page.press(button('问 AI'))
    await page.toast('已放进输入框')
    const messages = () => page.host(`H.of('ui/message')`)
    const [draft] = await messages()
    assert.equal(send(draft), false)
    assert.match(words(draft), /button\.buy「下单」/)
    assert.equal(rig.did('delivery.begin').length, 0, '放进输入框的不算发送')

    await page.send('把标题改大一点')
    await page.toast('已发给 AI')
    const sent = (await messages())[1]
    assert.deepEqual([send(sent), words(sent)], [true, '把标题改大一点'])
    const [{ requestId }] = rig.did('delivery.begin')
    await page.until(`H.of('ui/update-model-context').at(-1).content.length === 0`, '发完清空选择', page.host)
    await when(() => rig.did('delivery.complete').length)
    assert.deepEqual(rig.did('delivery.complete'), [{ requestId }])
    assert.equal(await page.app(`document.querySelector('.ddp-floatchat input').value`), '')
    assert.deepEqual(await page.problems(), [])
  })
})

live('宿主把画布也关进不透明的沙盒：照样能开，设计照样出得来', async t => {
  const rig = await studio(t, 'opaque', { sandbox: 'allow-scripts allow-forms' })
  await visit(rig, async page => {
    await page.until(`H.loaded.length >= 2`, '两屏设计', page.host)
    assert.deepEqual((await page.host(`H.loaded`)).sort(), [['关于我们', 'null', 0, ''], ['首页', 'null', 96, 'ok']])
    assert.equal(await page.host(`(() => { try { return String(H.app.document) } catch (e) { return e.name } })()`), 'SecurityError')
  }, { ready: '' })
})

live('全局入口打开的没有所属对话：发送也只放进输入框', async t => {
  const rig = await studio(t, 'global', { context: { toolInfo: undefined } })
  await visit(rig, async page => {
    await page.send('做个登录页')
    await page.toast('已放进输入框')
    assert.deepEqual(await page.host(`H.of('ui/message').map(m => m._meta['openai/message'].send)`), [false])
    // 宿主随后送来了工具结果：是对话里打开的，直接发
    await page.host(`H.notify('ui/notifications/tool-result', { content: [] })`)
    await page.send('再来一版')
    await page.toast('已发给 AI')
    assert.deepEqual(await page.host(`H.of('ui/message').map(m => m._meta['openai/message'].send)`), [false, true])
  })
})

const TOP = `document.querySelector('.ds-notice')?.innerText`
const stillHere = `document.querySelector('.ddp').innerText + [...document.querySelectorAll('.ddp-floatchat input')].map(e => e.value)`

live('全局入口没能放进输入框：内容留在画布里，哪种原因都不进队列、不问要不要重发', async t => {
  const rig = await studio(t, 'undrafted', { context: { toolInfo: undefined } })
  await visit(rig, async page => {
    // 说好了支持草稿、真要放的时候又说没有这个方法。最后一种是一直不回话
    const said = [{ code: -32601, text: 'Method not found' }, { code: -32000, text: 'ui/message is not supported by this host' }, { code: -32603, text: 'Internal error' }, 'hang']
    for (const [i, message] of said.entries()) {
      await page.host(`H.message = ${JSON.stringify(message)}`)
      if (i) await page.press(button('重试'))
      else await page.send('做个登录页')
      await when(() => rig.did('delivery.dismiss').length === i + 1, '第 ' + i + ' 种')
      await page.until(`!!${button('重试')}`, '还在画布里')
      await page.toast('没能放进输入框')
      assert.match(await page.app(stillHere), /做个登录页/)
    }
    // 超时以后才说放好了：那条已经作废，不会又变成发过了
    await page.host(`H.held.shift()()`)
    await when(() => rig.did('delivery.complete').length === 1)
    await delay(200)
    assert.equal(rig.did('delivery.fail').length, 0)
    assert.equal(await page.app(`document.querySelectorAll('.ds-notice, .ds-outbox .st').length`), 0)
    assert.doesNotMatch(JSON.stringify(await rig.mcp.call('wait_for_feedback', { timeoutMs: 300 })), /做个登录页/)
    await page.host(`H.message = 'ok'`)
    await page.press(button('重试'))
    await page.toast('已放进输入框')
    assert.deepEqual([...new Set(await page.host(`H.of('ui/message').map(m => m._meta['openai/message'].send)`))], [false])
  }, { hurry: { 60000: 300, 4000: 150 } })
})

live('不知道是哪个对话、又放不进输入框：不发、不记账，说清楚，内容还在；对话来了就能发', async t => {
  const rig = await studio(t, 'orphan', { context: { toolInfo: undefined }, capabilities: { ...CAPABILITIES, experimental: {} } })
  await visit(rig, async page => {
    await page.send('做个登录页')
    await page.toast('还不知道该发到哪个对话')
    assert.equal(await page.host(`H.of('ui/message').length`), 0)
    assert.deepEqual([rig.did('delivery.begin').length, rig.did('delivery.fail').length], [0, 0])
    assert.match(await page.app(stillHere), /做个登录页/)
    // 点下去以后工具通知才到：等得到，照常直接发
    await page.app(`(() => { ${button('重试')}.click(); setTimeout(() => top.H.notify('ui/notifications/tool-result', { content: [] }), 70) })()`)
    await page.toast('已发给 AI')
    assert.deepEqual(await page.host(`H.of('ui/message').map(m => m.content[0].text)`), ['做个登录页'])
    assert.equal(rig.did('delivery.begin').length, 1)
  })
})

live('没发成：宿主没有发消息的通道才转进队列；说不清的错误只问用户，绝不自己进队列', async t => {
  const rig = await studio(t, 'refused')
  await visit(rig, async page => {
    const mode = value => page.host(`H.message = ${JSON.stringify(value)}`)
    await mode({ code: -32601, text: 'Method not found' })
    await page.send('换成绿色')
    await page.until(`document.querySelector('.ds-outbox .st')`, '排队状态')
    await mode({ code: -32000, text: 'ui/message is not supported by this host' })
    await page.send('换成蓝色')
    await when(() => rig.did('delivery.fail').length === 2)
    assert.deepEqual(rig.did('delivery.fail').map(body => body.requestId), rig.did('delivery.begin').map(body => body.requestId))
    const waited = JSON.stringify(await rig.mcp.call('wait_for_feedback', { timeoutMs: 1000 }))
    assert.match(waited, /换成绿色/)
    assert.match(waited, /换成蓝色/)

    // 结果不明：可能已经送到了，转进队列就会到两份。一时不行、连接断了，也不是没有通道、不是用户拒绝
    const unclear = [
      [-32000, 'Conversation is unavailable'], [-32603, 'Internal error'], [-32000, 'ui/message temporarily not available'], [-32000, 'ui/message is temporarily not supported, try again later'],
      [-32000, 'connection aborted'], [-32000, 'network aborted'], [-32000, 'Connection refused'], [-32000, 'socket closed, request cancelled'], [-32000, 'Request aborted'],
      [-32000, 'Failed to deliver user message: aborted'], [-32000, 'ui/message rate limit reached'], [-32000, '连接被拒绝'], [-32000, '请求超时，已取消'], [-32000, '接続が拒否されました'],
    ]
    for (const [i, [code, text]] of unclear.entries()) {
      await mode({ code, text })
      await page.send('结果不明' + i)
      await page.until(`${TOP}?.includes('结果不明${i}')`, '问要不要重发')
      await page.press(button('不用了'))
      await page.until(`!${TOP}`)
    }
    assert.equal(rig.did('delivery.fail').length, 2, '说不清的错误不进队列')
    assert.equal(rig.did('delivery.uncertain').length, unclear.length)
    assert.equal(rig.did('delivery.dismiss').length, unclear.length, '都是用户点了「不用了」才作废的')
    assert.doesNotMatch(JSON.stringify(await rig.mcp.call('wait_for_feedback', { timeoutMs: 300 })), /结果不明/)
  }, { hurry: { 4000: 150 } })
})

live('用户点了不发：哪种说法都留在画布里，不进队列，也不问要不要重发', async t => {
  const rig = await studio(t, 'denied')
  await visit(rig, async page => {
    const said = [
      'denied', { code: -32000, text: '用户取消发送' }, { code: -32000, text: '用户拒绝了这条消息' }, { code: -32000, text: 'ユーザーが送信を拒絶しました' },
      { code: -32000, text: 'Request aborted by user' }, { code: -32000, text: 'User rejected ui/message' }, { code: -32000, text: '已取消' }, { code: -32000, text: 'キャンセルされました' },
      { result: { isError: true } }, { result: { isError: true, content: [{ type: 'text', text: 'nope' }] } },
    ]
    await page.host(`H.message = ${JSON.stringify(said[0])}`)
    await page.send('换成红色')
    for (const [i, message] of said.entries()) {
      if (i) {
        await page.host(`H.message = ${JSON.stringify(message)}`)
        await page.press(button('重试'))
      }
      await when(() => rig.did('delivery.dismiss').length === i + 1, '第 ' + i + ' 种说法')
      await page.until(`!!${button('重试')}`, '还在画布里')
      await page.toast('你没有同意发送')
      assert.match(await page.app(stillHere), /换成红色/)
    }
    assert.equal(rig.did('delivery.fail').length, 0, '不同意发的不进队列')
    assert.equal(await page.app(`document.querySelectorAll('.ds-notice').length`), 0)
    assert.equal(await page.host(`H.of('ui/message').length`), said.length)
    // 改了主意：换新的请求号发出去
    await page.host(`H.message = 'ok'`)
    await page.press(button('重试'))
    await page.toast('已发给 AI')
    assert.equal(new Set(rig.did('delivery.begin').map(body => body.requestId)).size, said.length + 1)
  })
})

live('等不到回执：不自己重发，问用户；迟到的回执会自己收掉', async t => {
  const rig = await studio(t, 'unsure')
  await visit(rig, async page => {
    const count = () => page.host(`H.of('ui/message').length`)
    await page.host(`H.message = 'hang'`)
    await page.send('第一条')
    await page.until(`document.querySelector('.ds-notice')?.innerText.includes('第一条')`, '问要不要重发')
    await delay(600)
    assert.equal(await count(), 1, '没有自己再发一遍')
    await page.host(`H.held.shift()()`)
    await page.until(`!document.querySelector('.ds-notice')`, '迟到的回执收掉提示')

    await page.send('第二条')
    await page.until(`document.querySelector('.ds-notice')?.innerText.includes('第二条')`)
    await page.host(`H.message = 'ok'`)
    await page.press(button('重发'))
    await page.until(`!document.querySelector('.ds-notice')`)
    assert.deepEqual(await page.host(`H.of('ui/message').map(m => m.content[0].text)`), ['第一条', '第二条', '第二条'])
    const ids = rig.did('delivery.begin').map(body => body.requestId)
    const [again] = rig.did('delivery.resend')
    assert.deepEqual([ids.length, again.requestId], [2, ids[1]])
    assert.equal(new Set([...ids, again.nextRequestId]).size, 3, '重发换了新的请求号')
    assert.equal(rig.did('delivery.dismiss').length, 0, '重发不先作废旧的')

    await page.host(`H.message = 'hang'`)
    await page.send('第三条')
    await page.until(`document.querySelector('.ds-notice')?.innerText.includes('第三条')`)
    await page.press(button('不用了'))
    await page.until(`!document.querySelector('.ds-notice')`)
    assert.equal(await count(), 4)
  }, { hurry: { 60000: 700, 4000: 150 } })
})

live('迟到的回执说没收：不算发过，那条还留着，可以再发', async t => {
  const rig = await studio(t, 'late-refusal')
  await visit(rig, async page => {
    await page.host(`H.message = 'hang'`)
    await page.send('迟到的拒绝')
    await page.until(`${TOP}?.includes('迟到的拒绝')`)
    await page.host(`H.held.shift()({ isError: true, content: [{ type: 'text', text: 'declined' }] })`)
    await page.until(`document.body.innerText.includes('你没有同意发送，这条还留着')`, '说清楚没发成')
    await delay(400)
    assert.equal(rig.did('delivery.complete').length, 0, '绝不记成送到了')
    assert.equal(rig.did('delivery.fail').length, 0)
    assert.match(await page.app(TOP), /迟到的拒绝/)
    const { requestId } = rig.did('delivery.begin')[0]
    assert.equal(rig.calls.filter(call => call.route === 'delivery.status' && call.answer).at(-1).answer.entries.find(entry => entry.requestId === requestId).state, 'uncertain')
    await page.press(button('知道了'))
    await page.host(`H.message = 'ok'`)
    await page.press(button('重发'))
    await page.until(`!${TOP}`)
    assert.deepEqual(await page.host(`H.of('ui/message').map(m => m.content[0].text)`), ['迟到的拒绝', '迟到的拒绝'])
  }, { hurry: { 60000: 300, 4000: 150 } })
})

live('回执晚过了头就不再认：那条一直留着问用户', async t => {
  const rig = await studio(t, 'stale')
  await visit(rig, async page => {
    await page.host(`H.message = 'hang'`)
    await page.send('太晚了')
    await page.until(`${TOP}?.includes('太晚了')`)
    await delay(900)
    await page.host(`H.held.shift()()`)
    await delay(500)
    assert.equal(rig.did('delivery.complete').length, 0)
    assert.match(await page.app(TOP), /太晚了/)
  }, { hurry: { 60000: 200, 660000: 700, 4000: 150 } })
})

/** 单看首页，带一张等着修的便签 */
const FIX = { id: 'home-fix-01', page: 'index.html', title: '按钮太小', detail: '手机上点不准', selector: '.buy', anchorLabel: '下单', status: 'open' }
async function noted(t, name) {
  const rig = await studio(t, name, { files: { 'fix-notes.json': JSON.stringify([FIX]) } })
  rig.note = () => { const doc = JSON.parse(fs.readFileSync(path.join(rig.dir, 'fix-notes.json'), 'utf8')); return (doc.fixNotes || doc)[0] }
  // 便签栏只在单看一屏时有
  rig.single = page => page.app(`(async () => {
    const ask = (route, init) => fetch('dsh-design-studio/api/' + route, init).then(r => r.json())
    const { targetKey } = await ask('state?panel=1')
    await ask('view', { method: 'POST', body: JSON.stringify({ targetKey, view: 'single', focus: 'index.html' }) })
  })()`)
  rig.sendNote = page => page.press(`document.querySelector('.ddp-fix-send:not(:disabled)')`)
  return rig
}
const QUICK = { 60000: 300, 4000: 150, 400: 20, 800: 20, 1200: 60 }

live('重发一条便签：账本一次换号，内容一样不少；连不上时旧的留着，丢了回包也不会发两份', async t => {
  const rig = await noted(t, 'resend')
  await visit(rig, async page => {
    await rig.single(page)
    const count = () => page.host(`H.of('ui/message').length`)
    await page.host(`H.message = 'hang'`)
    await rig.sendNote(page)
    await page.until(`${TOP}?.includes('不确定')`, '问要不要重发')
    const [first] = rig.did('delivery.begin')
    assert.deepEqual([first.payload.kind, first.payload.fixNoteIds], ['fix', [FIX.id]])
    assert.ok(first.payload.targetKey && first.payload.sourceRev != null && first.payload.attachments.length)

    // 根本没送到：旧的那条原样留着，还能再点
    rig.cut = ({ route }) => route === 'delivery.resend'
    await page.host(`H.message = 'ok'`)
    await page.press(button('重发'))
    await page.until(`document.body.innerText.includes('没能重发，这条还留着')`, '说没成')
    rig.cut = null
    await page.press(button('知道了'))
    assert.match(await page.app(TOP), /不确定/)
    assert.equal(await count(), 1)
    assert.equal(rig.did('delivery.dismiss').length, 0)

    // 办了、回包一直丢：新的那条接着问，不自己发
    rig.lose = ({ route }) => route === 'delivery.resend'
    await page.press(button('重发'))
    await page.until(`document.body.innerText.includes('没能重发，这条还留着')`)
    const lostNextId = rig.did('delivery.resend').at(-1).nextRequestId
    rig.lose = null
    await page.press(button('知道了'))
    await when(() => rig.did('delivery.uncertain').some(body => body.requestId === lostNextId), '补写新号为不确定')
    await page.until(`${TOP}?.includes('不确定')`, '新的那条也问')
    assert.equal(await count(), 1)
    assert.equal(rig.note().status, 'draft')

    await page.press(button('重发'))
    await page.until(`!${TOP}`, '发出去就收掉')
    assert.equal(await count(), 2, '一共只多发了一次')
    const last = rig.calls.filter(call => call.route === 'delivery.resend').at(-1)
    const { workspaceId, ...kept } = last.answer.payload
    assert.deepEqual(kept, first.payload, '种类、正文、附件、便签号、设计、版本都还在')
    assert.equal(rig.did('delivery.begin').length, 1)
    await when(() => rig.did('delivery.complete').some(body => body.requestId === last.body.nextRequestId))
    await when(() => rig.note().status === 'sent', '确认送到了，便签才算发过')
  }, { hurry: QUICK })
})

live('重发时用户又不同意：那条留在顶上，不丢也不进队列', async t => {
  const rig = await studio(t, 'reagain')
  await visit(rig, async page => {
    await page.host(`H.message = 'hang'`)
    await page.send('还想要它')
    await page.until(`${TOP}?.includes('还想要它')`)
    await page.host(`H.message = { result: { isError: true } }`)
    await page.press(button('重发'))
    await page.until(`document.body.innerText.includes('你没有同意发送，这条还留着')`)
    await page.press(button('知道了'))
    await page.until(`${TOP}?.includes('还想要它')`)
    assert.deepEqual([rig.did('delivery.fail').length, rig.did('delivery.dismiss').length], [0, 0])
    // 这回宿主说没有这条通道：转进队列
    await page.host(`H.message = { code: -32601, text: 'Method not found' }`)
    await page.press(button('重发'))
    await page.until(`${TOP}?.includes('已排队')`)
    assert.match(JSON.stringify(await rig.mcp.call('wait_for_feedback', { timeoutMs: 1000 })), /还想要它/)
  }, { hurry: QUICK })
})

live('便签没等到回执：先不算发过；迟到的回执到了才算，放弃了就退回待修', async t => {
  const rig = await noted(t, 'notes')
  await visit(rig, async page => {
    await rig.single(page)
    await page.host(`H.message = 'hang'`)
    await rig.sendNote(page)
    await page.until(`${TOP}?.includes('不确定')`)
    await when(() => rig.note().status === 'draft', '停在草稿')
    await delay(500)
    assert.equal(rig.note().status, 'draft')
    await page.press(button('不用了'))
    await when(() => rig.note().status === 'open', '放弃了就退回待修')

    await rig.sendNote(page)
    await page.until(`${TOP}?.includes('不确定')`)
    await when(() => rig.note().status === 'draft')
    await page.host(`H.held.at(-1)()`)
    await when(() => rig.note().status === 'sent', '迟到的回执')
    await page.until(`!${TOP}`)
  }, { hurry: QUICK })
})

live('便签没等到回执，画布刷新了、由别的画布处理：便签照样跟着变', async t => {
  const rig = await noted(t, 'reopen')
  const url = await rig.open(`<script>window.__hurry = ${JSON.stringify(QUICK)}</script>`)
  await visit(rig, async page => {
    await rig.single(page)
    await page.host(`H.message = 'hang'`)
    await rig.sendNote(page)
    await page.until(`${TOP}?.includes('不确定')`)
    await when(() => rig.note().status === 'draft')
    await page.app(`(() => { top.location.reload() })()`).catch(() => {})
    await delay(300)
    await page.until(`document.querySelector('.ddp-floatchat')`, '刷新后的画布')
    await page.until(`${TOP}?.includes('不确定')`, '还记得那条')
    assert.equal(rig.note().status, 'draft')
    // 别的画布里点了「不用了」
    const [{ requestId }] = rig.did('delivery.begin')
    const { result } = await rig.mcp.send('resources/read', { uri: CANVAS_URI })
    const { canvasHandle } = bootOf(result.contents[0].text)
    const act = async (route, body = {}) => (await rig.mcp.call('studio_write', { canvasHandle, route, body })).structuredContent.data
    assert.equal((await act('delivery.claim')).ok, true)
    assert.equal((await act('delivery.dismiss', { requestId })).ok, true)
    await when(() => rig.note().status === 'open', '查到已经放弃了')
  }, { url })
})

for (const [action, status, extra, name] of [
  ['complete', 'sent', {}, 'complete'],
  ['complete', 'draft', { drafted: true }, 'drafted'],
  ['fail', 'sent', {}, 'fail'],
  ['dismiss', 'open', {}, 'dismiss'],
]) {
  live(`便签没等到回执，别的画布接手重发：跟着新的那条走，${name} 了才变成 ${status}，之前绝不退回待修`, async t => {
    const rig = await noted(t, 'handed-' + name)
    await visit(rig, async page => {
      await rig.single(page)
      await page.host(`H.message = 'hang'`)
      await rig.sendNote(page)
      await page.until(`${TOP}?.includes('不确定')`)
      await when(() => rig.note().status === 'draft')
      const [{ requestId }] = rig.did('delivery.begin')
      const { result } = await rig.mcp.send('resources/read', { uri: CANVAS_URI })
      const { canvasHandle } = bootOf(result.contents[0].text)
      const act = async (route, body = {}) => { const { data } = (await rig.mcp.call('studio_write', { canvasHandle, route, body })).structuredContent; assert.equal(data.ok, true, route); return data }
      const polled = async () => { const n = rig.did('delivery.status').length; await when(() => rig.did('delivery.status').length > n + 2, '又问了几次状态') }
      const seen = new Set()
      const watch = setInterval(() => { try { seen.add(rig.note().status) } catch { /* 正在写 */ } }, 5)
      try {
        // 画布 B：接管、重发、又没等到、再重发一次。这一路上便签都还没有结果
        await act('delivery.claim')
        await act('delivery.resend', { requestId, nextRequestId: 'b-1' })
        await polled()
        await act('delivery.uncertain', { requestId: 'b-1' })
        await act('delivery.resend', { requestId: 'b-1', nextRequestId: 'b-2' })
        await polled()
        assert.deepEqual([...seen], ['draft'], '旧号作废不等于放弃')
        if (action === 'dismiss') await act('delivery.uncertain', { requestId: 'b-2' })
        await act('delivery.' + action, { requestId: 'b-2', ...extra })
        await when(() => rig.note().status === status, name + ' → ' + status)
        await polled()
        assert.equal(rig.note().status, status)
        assert.deepEqual([...seen], status === 'draft' ? ['draft'] : ['draft', status])
      } finally { clearInterval(watch) }
      assert.equal(await page.host(`H.of('ui/message').length`), 1, '这块画布没有自己再发')
    }, { hurry: QUICK })
  })
}

live('登记完没收到回包：再点发送不会真的再交一次，转成问用户', async t => {
  const rig = await studio(t, 'lost')
  await visit(rig, async page => {
    let lost = 0
    rig.lose = ({ route }) => route === 'delivery.begin' && !lost++
    await page.send('只要一份')
    await page.press(button('重试'))
    await page.until(`document.querySelector('.ds-notice')?.innerText.includes('只要一份')`, '问要不要重发')
    const ids = rig.did('delivery.begin').map(body => body.requestId)
    assert.equal(ids[0], ids[1])
    assert.equal(await page.host(`H.of('ui/message').length`), 0)
    await page.press(button('重发'))
    await page.until(`!document.querySelector('.ds-notice')`)
    assert.deepEqual(await page.host(`H.of('ui/message').map(m => m.content[0].text)`), ['只要一份'])
  }, { hurry: { 4000: 150 } })
})

live('后开的画布接管发送，先开的变只读，还能要回来', async t => {
  const rig = await studio(t, 'pair')
  const hurry = { 4000: 150 }
  await visit(rig, async first => {
    await visit(rig, async second => {
      await first.shot() // 切到前台：藏着的画布不轮询
      await first.until(`document.querySelector('.ds-notice')?.innerText.includes('另一个画布正在负责发送')`, '先开的变只读')
      assert.equal(await second.app(`document.querySelectorAll('.ds-notice').length`), 0)
      await first.type('这里发不出去')
      assert.equal(await first.app(`document.querySelector('.ddp-floatchat .send').disabled`), true)
      await second.send('从新的发')
      await second.toast('已发给 AI')
      await first.press(button('改回这里发送'))
      await first.until(`!document.querySelector('.ds-notice')`)
      await second.shot()
      await second.until(`document.querySelector('.ds-notice')?.innerText.includes('另一个画布正在负责发送')`, '后开的变只读')
      await first.press(`document.querySelector('.ddp-floatchat .send:not(:disabled)')`)
      await first.toast('已发给 AI')
      assert.equal(await first.host(`H.of('ui/message').length`), 1)
    }, { hurry })
  }, { hurry })
})

live('素材网关不通：全部改走消息，照样看得到，顶上说一句', async t => {
  const rig = await studio(t, 'blocked', { asset: () => 'http://127.0.0.1:9', files: { 'js/main.js': 'document.documentElement.dataset.module = "ok"' } })
  await visit(rig, async page => {
    await page.until(TWO)
    await page.until(`document.documentElement.dataset.module === 'ok' && document.querySelector('img.hero').naturalWidth === 96`, '走消息的图和模块', page.design)
    assert.match(await page.design(`document.querySelector('img.hero').src.slice(0, 22)`), /^data:image\/png;base64/)
    assert.match(await page.app(`document.querySelector('.ds-notice').innerText`), /慢一点的通道/)
    assert.ok(rig.did('bundle').every(query => !query.assetBaseUrl))
  })
})

live('用着用着网关没了：几屏自己换成走消息的，不留断图', async t => {
  const rig = await studio(t, 'dropped')
  await visit(rig, async page => {
    await page.until(`document.querySelector('img.hero').src.startsWith('http:')`, '先走网关', page.design)
    await page.app(`window.__cut = true`)
    await page.until(`document.querySelector('img.hero').src.startsWith('data:') && document.querySelector('img.hero').naturalWidth === 96`, '换成走消息', page.design)
    assert.match(await page.app(`document.querySelector('.ds-notice').innerText`), /慢一点的通道/)
  }, { hurry: { 4000: 60 } })
})

/** 从沙盒里问一张凭证还有没有用 */
const alive = base => fetch(base, { method: 'HEAD', headers: { Origin: 'null' } }).then(res => res.status)
/** 后台打开另一套设计、再换回来。hold 时画布不知道这期间换过，也没有谁给那套设计要过凭证 */
async function swap(rig, other, hold) {
  if (hold) rig.cut = ({ route }) => route === 'state'
  assert.ok(!(await rig.mcp.call('preview_page', { target: other })).isError)
  return async () => {
    assert.ok(!(await rig.mcp.call('preview_page', { target: 'index.html' })).isError)
    rig.cut = null
  }
}
const OTHER = { 'other/index.html': HOME.replace('首页', '另一套'), 'other/css/site.css': 'body{margin:0}', 'other/img/hero.png': noisePng(), 'other/js/classic.js': '', 'other/js/main.js': 'document.documentElement.dataset.module = "ok"' }

for (const [name, sandbox] of [['画布有自己的源', ''], ['画布在不透明的沙盒里', 'allow-scripts allow-forms']]) {
  live(`别的画布把设计换走又换回来（${name}）：作废的素材地址不再用，图还在`, async t => {
    const rig = await studio(t, sandbox ? 'swapped-opaque' : 'swapped', { files: OTHER, sandbox })
    await visit(rig, async page => {
      await page.until(`H.loaded.length >= 2`, '两屏设计', page.host)
      const bases = () => [...new Set(rig.did('bundle').map(query => query.assetBaseUrl))]
      const [old] = bases()
      assert.equal(bases().length, 1)
      assert.equal(await alive(old), 204)
      const back = await swap(rig, 'other/index.html', true)
      await back()
      assert.equal(await alive(old), 404, '换回来也不会复活')
      const seen = await page.host(`H.loaded.length`)
      await when(() => bases().length === 2, '换成新的地址')
      assert.equal(await alive(bases()[1]), 204)
      await page.until(`H.loaded.slice(${seen}).some(([title, , width, module]) => title === '首页' && width === 96 && module === 'ok')`, '按新地址重新载，图和模块都在', page.host)
    }, { ready: '' })
  })
}

live('凭证问不出还有没有效：旧地址不再用，改走消息', async t => {
  const rig = await studio(t, 'mute')
  await visit(rig, async page => {
    await page.until(`document.querySelector('img.hero').src.startsWith('http:')`, '先走网关', page.design)
    const asked = rig.did('bundle').length
    await page.app(`window.__mute = 1`)
    await page.until(`document.querySelector('img.hero').src.startsWith('data:') && document.querySelector('img.hero').naturalWidth === 96`, '换成走消息', page.design)
    assert.ok(await page.app(`window.__mute > 1`), '真的问过')
    assert.match(await page.app(TOP), /慢一点的通道/)
    assert.ok(rig.did('bundle').slice(asked).every(query => !query.assetBaseUrl), '没有再按旧地址打包')
  }, { hurry: { 4000: 60, 2500: 250 } })
})

live('凭证问回来 503 异常：不再复用异常网关地址，切走消息通道', async t => {
  const rig = await studio(t, 'odd', { sandbox: 'allow-scripts allow-forms' })
  const lead = `<script>window.__hurry = { 4000: 60 }; { const get = window.fetch; window.fetch = (url, init) => init?.method === 'HEAD' ? Promise.resolve(new Response(null, { status: 503 })) : get(url, init) }</script>`
  await visit(rig, async page => {
    await page.until(`H.loaded.length >= 2`, '两屏设计', page.host)
    await delay(200)
    assert.deepEqual((await page.host(`H.loaded`)).find(([title]) => title === '首页'), ['首页', 'null', 96, ''])
    assert.ok(rig.did('bundle').length >= 2 && rig.did('bundle').every(query => !query.assetBaseUrl), '没有继续拿 503 网关地址打包')
  }, { ready: '', url: await rig.open(lead) })
})

live('这块画布自己看着设计换走又换回来：留着的旧打包也不用作废的地址', async t => {
  const rig = await studio(t, 'watched', { files: OTHER })
  await visit(rig, async page => {
    const hero = `document.querySelector('img.hero')`
    await page.until(`${hero}.src.startsWith('http:') && ${hero}.naturalWidth === 96`, '先走网关', page.design)
    const back = await swap(rig, 'other/index.html')
    await page.until(`document.title === '另一套' && ${hero}.naturalWidth === 96`, '换到另一套', page.design)
    await back()
    await page.until(`document.title === '首页'`, '换回来', page.design)
    for (const end = Date.now() + 8000; ;) {
      const [base, width] = await page.design(`[${hero}.src.replace('img/hero.png', ''), ${hero}.naturalWidth]`).catch(() => ['', 0])
      if (width === 96 && base && await alive(base) === 204) break
      assert.ok(Date.now() < end, '还在用作废的地址')
      await delay(60)
    }
  })
})

live('从宿主菜单点开：先看到自己的设计，点一下进去，退回来再换一个，全程不用 AI', async t => {
  let folder = ''
  const rig = await studio(t, 'menu', { menu: true, chooseFolder: async () => folder })
  const card = name => `[...document.querySelectorAll('.ds-launch li button')].find(e => e.innerText.includes(${JSON.stringify(name)}))`
  await visit(rig, async page => {
    await page.until(card('menu'), '作品卡片')
    assert.doesNotMatch(await page.app(`document.body.innerText`), /让 AI|连不上|失效|分不清/)
    await page.until(`document.querySelector('.ds-cover img')?.naturalWidth > 0`, '封面', page.app, 20_000)
    await shoot(page, 'launch')
    // 首页上报来的输入条位置，进了画布还算数。宿主只握手一次
    await page.host(`H.notify('ui/notifications/host-context-changed', { 'openai/occludingRects': [{ x: 300, y: 780, width: 600, height: 60 }] })`)
    await page.until(`document.documentElement.style.getPropertyValue('--dd-clear') === '80px'`)
    await page.press(card('menu'))
    await page.until(`document.querySelector('.ddp-floatchat')`, '画布')
    assert.equal(await page.app(`document.documentElement.style.getPropertyValue('--dd-clear')`), '80px')
    assert.equal(await page.host(`H.of('ui/initialize').length`), 1)
    await page.until(`document.querySelectorAll('iframe.ddp-frame.cur').length > 0`, '设计页')
    await shoot(page, 'launch-canvas')
    // 设计规范写了一半就点「所有设计」：先问，点了「放弃改动」才走
    await page.press(button('我的'))
    await page.press(`[...document.querySelectorAll('[role=tab]')].find(e => e.checkVisibility() && e.textContent.trim().startsWith('设计规范'))`)
    await page.press(button('新建规范'))
    const name = `document.querySelector('.ddp input[placeholder="比如：官网 2026"]')`
    await page.until(name, '规范表单')
    await page.app(`(el => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, '写了一半'); el.dispatchEvent(new InputEvent('input', { bubbles: true })) })(${name})`)
    await page.press(button('所有设计'))
    await page.until(`document.body.innerText.includes('改动还没保存，放弃吗？')`, '先问一声')
    assert.equal(await page.app(`${name}.value`), '写了一半')
    await page.press(button('放弃改动'))
    await page.until(card('menu'), '回到首页')
    await page.press(card('menu'))
    await page.until(`document.querySelector('.ddp-floatchat')`, '画布')
    // 退回来，新建一个空的
    await page.press(button('所有设计'))
    await page.press(button('新建设计'))
    await page.until(`document.querySelector('.ds-crumb')?.innerText.includes('新设计')`, '新建的设计')
    await page.until(`!!document.querySelector('.ddp')`)
    await shoot(page, 'launch-new')
    // 选文件夹：取消了就留在首页，不报错
    await page.press(button('所有设计'))
    await page.press(button('打开文件夹'))
    await page.until(`(${button('打开文件夹')})?.getAttribute('aria-disabled') === 'false'`, '取消以后还能点')
    assert.equal(await page.app(`!!document.querySelector('.ds-launch-error')`), false)
    folder = path.join(rig.dir, 'img')
    await page.press(button('打开文件夹'))
    await page.until(`document.querySelector('.ds-crumb')?.innerText.includes(${JSON.stringify('img')})`, '选中的文件夹')
    // 停在首页时宿主重启：不变成失效
    await page.press(button('所有设计'))
    await page.until(card('menu'))
    await rig.restart()
    await page.press(card('menu'))
    await page.until(`document.querySelector('.ddp-floatchat')`, '重启后照样能打开')
    assert.deepEqual((await page.problems()).filter(text => !/^(?:warn|error): \[design-studio\]/.test(text)), [])
  }, { ready: '' })
})

live('首页：列表没取到就说连不上，给重试，不说成还没有设计', async t => {
  const rig = await studio(t, 'menu-lost', { menu: true })
  rig.cut = args => args.route === 'launch.list'
  await visit(rig, async page => {
    await page.until(`document.querySelector('.ds-launch-empty h2')?.innerText === '连不上 Design Studio'`)
    assert.doesNotMatch(await page.app(`document.body.innerText`), /还没有设计|offline/)
    rig.cut = null
    await page.press(button('重试'))
    await page.until(`document.querySelectorAll('.ds-launch li').length === 1 && !document.body.innerText.includes('连不上')`)
    // 开着的时候别处新做了一个：不用切走再回来，自己就出来
    const other = path.join(rig.dir, '..', 'later')
    fs.mkdirSync(other)
    fs.writeFileSync(path.join(other, 'index.html'), '<!doctype html><title>later</title>')
    assert.ok(!(await rig.mcp.call('preview_page', { target: other, workspace: other })).isError)
    await page.until(`document.querySelectorAll('.ds-launch li').length === 2`, '新设计')
    // 列表已经在了，自动刷新失败：留着让人接着点，不整块换成「连不上」
    let missed = 0
    rig.cut = args => args.route === 'launch.list' && ++missed > 0
    await when(() => missed > 0, '自动刷新失败一次')
    await delay(300)
    assert.equal(await page.app(`document.querySelectorAll('.ds-launch li').length`), 2)
    assert.doesNotMatch(await page.app(`document.body.innerText`), /连不上/)
  }, { ready: '' })
})

live('整页没有对话、宿主不给发消息：把要求和设计在哪一起复制好，不排队干等', async t => {
  const { message, updateModelContext, experimental, ...rest } = CAPABILITIES
  const rig = await studio(t, 'menu-copy', { menu: true, capabilities: rest })
  await visit(rig, async page => {
    await page.press(`document.querySelector('.ds-launch li button')`)
    await page.until(`document.querySelector('.ddp-floatchat')`)
    await page.app(`(() => { window.copied = ''; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async text => { window.copied = text } } }) })()`)
    await page.send('标题改大一点')
    await page.until(`document.body.innerText.includes('在新对话里粘贴发送')`)
    const text = await page.app(`window.copied`)
    assert.ok(text.startsWith('标题改大一点\n\n设计在 ' + rig.dir), text)
    assert.equal(rig.did('delivery.begin').length, 0)
    assert.equal(await page.host(`H.of('ui/message').length`), 0)
  }, { ready: '' })
})

for (const w of [620, 820, 980]) live(`单看一屏、右边开着便签列（宽 ${w}）：底栏几块互不相压，便签标题不折行`, async t => {
  const rig = await studio(t, 'rail-' + w, { files: { 'about.html': null, 'index.html': '<!doctype html><title>首页</title><h1>首页</h1>' } })
  await visit(rig, async page => {
    await page.until(`document.querySelector('.ddp-stage.dd-rs .ddp-stickies')`, '便签列')
    const apart = `(() => {
      const row = [...document.querySelectorAll('.ddp-stage .dd-mini, .ddp-stage .ddp-dock.dd-isl, .ddp-stage .ddp-zoom')].map(e => e.getBoundingClientRect()).filter(r => r.width).sort((a, b) => a.left - b.left)
      const rail = document.querySelector('.ddp-stickies').getBoundingClientRect()
      return row.length > 0 && row.every((r, i) => r.right <= (row[i + 1] || rail).left + .5)
    })()`
    await page.until(apart, '底栏几块排得开')
    assert.ok(await page.app(`Math.max(...[...document.querySelectorAll('.ddp-stickies-hd > *')].map(e => e.getBoundingClientRect().height)) <= 28`), '标题一行')
    await shoot(page, 'rail-' + w)
  }, { w })
})

live('首页：一个设计都没有时说得明白，窄栏和深色也不破', async t => {
  const rig = await studio(t, 'menu-empty', { menu: true, target: '', files: {}, context: { theme: 'dark', styles: {} } })
  await visit(rig, async page => {
    await page.until(`document.querySelector('.ds-launch-empty h2')?.innerText === '还没有设计'`)
    assert.equal(await page.app(`document.documentElement.scrollWidth <= innerWidth`), true)
    await shoot(page, 'launch-empty')
  }, { ready: '', w: 360, h: 720 })
})

live('一次传不过去的东西当场说太大：不送出去，不干等', async t => {
  const rig = await studio(t, 'heavy')
  await visit(rig, async page => {
    const [status, error] = await page.app(`fetch('dsh-design-studio/api/ref', { method: 'POST', body: JSON.stringify({ session: 'x', data: 'x'.repeat(16 * 1024 * 1024) }) }).then(async r => [r.status, (await r.json()).error])`)
    assert.equal(status, 413)
    assert.match(error, /内容太大/)
    assert.equal(rig.did('ref').length, 0)
  })
})

live('导出 PDF：按大小分批传，哪一批都离 16 MiB 远远的，页数一页不少', async t => {
  // 每屏一张压不动的大图：一页的 JPEG 就有两三兆
  const shot = noisePng(760)
  const sheet = i => `<!doctype html><html lang="zh"><head><meta charset="utf-8"><title>第${i}页</title></head><body style="margin:0"><img src="img/noise.png" width="760" height="760" style="image-rendering:pixelated">${PROBE}</body></html>`
  const names = ['index', 'b', 'c', 'd']
  const rig = await studio(t, 'pages', { files: { 'img/noise.png': shot, 'about.html': sheet(0), ...Object.fromEntries(names.map((name, i) => [name + '.html', sheet(i + 1)])) } })
  await visit(rig, async page => {
    await page.until(`document.querySelectorAll('iframe.ddp-frame.cur').length === 5`, '五屏')
    await page.press(button('导出'))
    await page.press(button('PDF'))
    await page.press(button('导出 PDF'))
    await when(() => rig.did('doc').some(body => body.done), '最后一批', 40_000)
    const calls = rig.calls.filter(call => call.route === 'doc')
    assert.equal(calls.reduce((n, call) => n + call.body.pages.length, 0), 5)
    const total = calls.reduce((n, call) => n + call.bytes, 0)
    assert.ok(total > 7 * 1024 * 1024, `图不够大，测不出分批：${total}`)
    for (const call of calls) assert.ok(call.bytes < 11 * 1024 * 1024, `一批 ${call.bytes} 字节`)
    assert.ok(calls.filter(call => call.body.pages.length).length > 1, '分了批')
    let sent = 0
    for (const { body } of calls) { assert.equal(body.at, sent); sent += body.pages.length }
    await when(() => calls.at(-1).answer?.path)
    assert.equal(fs.readFileSync(calls.at(-1).answer.path).subarray(0, 5).toString(), '%PDF-')
  }, { w: 1300 })
}, 90_000)

live('设计里的链接：站内的在画布里跳，外面的交给宿主开', async t => {
  const rig = await studio(t, 'links')
  await visit(rig, async page => {
    await page.press(`[...document.querySelectorAll('.ddp-lab')].find(e => e.innerText.includes('首页'))`)
    await page.design(`document.querySelector('.out').click()`)
    await page.until(`H.opened.length`, '外链', page.host)
    assert.deepEqual(await page.host(`H.opened`), ['https://example.com/menu'])
    await page.design(`document.querySelector('.next').click()`)
    await page.until(`document.title === '关于我们' && document.querySelector('.seen').textContent === '1'`, '跳到「关于我们」，存储还在', page.design)
    assert.deepEqual(await page.problems(), [])
  })
})

/** 一个会登录、会打字、会路由的开发服务器页面 */
async function devServer(t) {
  const server = http.createServer((req, res) => {
    const { pathname } = new URL(req.url, 'http://x')
    res.setHeader('Content-Type', 'text/html; charset=utf-8')
    res.end(`<!doctype html><html lang="zh"><head><meta charset="utf-8"><title>${pathname}</title><link rel="icon" href="data:,"><style>body{margin:0;font:20px sans-serif;height:3000px}input,button{font:inherit;display:block;margin:20px;width:300px;height:60px}</style></head>
<body><h1>工作台</h1><input class="name" placeholder="名字"><button class="go">进入</button><output></output>
<script>
document.querySelector('.go').onclick = () => { fetch('/log?' + encodeURIComponent(document.querySelector('.name').value)); document.querySelector('output').textContent = '你好，' + document.querySelector('.name').value }
</script></body></html>`)
    if (pathname === '/log') said.push(decodeURIComponent(req.url.split('?')[1]))
  })
  const said = []
  const port = await listen(server)
  t.after(() => { server.closeAllConnections(); server.close() })
  return { url: `http://127.0.0.1:${port}/`, said }
}

live('开发服务器：画面是后台浏览器的，点、打字、点选都送得过去', async t => {
  const dev = await devServer(t)
  const rig = await studio(t, 'mirror', { target: dev.url })
  await visit(rig, async page => {
    await page.until(`document.querySelector('.ddp-mirror.cur canvas')?.width > 300`, '第一张画面')
    const box = JSON.parse(await page.app(`JSON.stringify(document.querySelector('.ddp-mirror').getBoundingClientRect())`))
    const tap = (x, y) => page.click(box.x + x, box.y + y)
    await tap(600, 400) // 单看时先点一下才进到页面里，和网页版一样
    await page.until(`!${button('交互')}`)
    await tap(170, 140) // 输入框
    // 中文输入法：组字时的按键不送，定下来的字送一次
    await page.app(`(() => {
      const keys = document.querySelector('.ddp-mirror textarea.keys')
      keys.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', code: 'KeyN', isComposing: true, bubbles: true }))
      keys.dispatchEvent(new CompositionEvent('compositionend', { data: '小郭', bubbles: true }))
      for (const type of ['keydown', 'keyup']) keys.dispatchEvent(new KeyboardEvent(type, { key: '7', code: 'Digit7', bubbles: true, cancelable: true }))
    })()`)
    await tap(170, 226) // 进入
    for (const end = Date.now() + 5000; !dev.said.length && Date.now() < end;) await delay(30)
    assert.deepEqual(dev.said, ['小郭7'])

    await page.pick(() => tap(60, 55), `!!H.of('ui/update-model-context').at(-1)?.content[0]?.text.includes('工作台')`)
    await page.press(button('选择'))
    await page.app(`document.querySelector('.ddp-mirror').dispatchEvent(new WheelEvent('wheel', { deltaY: 400, clientX: 300, clientY: 400, bubbles: true, cancelable: true }))`)
    const inputs = () => rig.did('live.input').map(body => body.event)
    await when(() => inputs().some(event => event.action === 'mouseWheel'))
    assert.equal(inputs().find(event => event.action === 'mouseWheel').deltaY, 400)
    assert.deepEqual(inputs().filter(event => event.type === 'text' || event.type === 'key').map(event => event.text || event.action + event.key), ['小郭', 'keyDown7', 'keyUp7'])
    assert.deepEqual(await page.problems(), [])
  })
})

live('开发服务器：电脑上没有能用的浏览器，说清楚要装什么，画布照常', async t => {
  const dev = await devServer(t)
  const rig = await studio(t, 'bare', { target: dev.url, live: createLiveView({ findBrowser: () => null }) })
  await visit(rig, async page => {
    await page.until(`document.querySelector('.ddp-mirror [role=alert]')?.innerText.includes('Chrome')`, '说明')
    const before = rig.did('live.start').length
    await page.click(...await page.app(`(() => { const r = document.querySelector('.ddp-mirror [role=alert] button').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2] })()`))
    await when(() => rig.did('live.start').length > before)
    await page.send('先做别的')
    await page.toast('已发给 AI')
    assert.deepEqual(await page.problems(), [])
  })
})

live('开发服务器：页面要去外部网站，拦下时说一声；带不回来就停下，点重试再开', async t => {
  const dev = await devServer(t)
  let mode = 'dialog', starts = 0
  const hooks = {
    start: async () => { starts++; return { ok: true, url: dev.url, width: 800, height: 600, dpr: 1, reused: false } },
    frame: async () => mode === 'stuck' ? { ok: false, code: 'offsite-blocked', message: '页面跳去了本机以外的地址，已拦下' }
      : { ok: true, changed: false, seq: 0, width: 800, height: 600, url: dev.url, pickerEvents: [], ...(mode === 'dialog' && { dialogs: [{ type: 'offsite', message: '后台的原话' }] }) },
    input: async () => ({ ok: true }), stop: async () => ({ ok: true }), status: () => ({}), dispose: async () => {}, close: async () => {}, evict: async () => {},
  }
  const rig = await studio(t, 'offsite', { target: dev.url, live: hooks })
  await visit(rig, async page => {
    await page.until(`document.querySelector('.ddp-mirror .says')?.innerText === '页面要去外部网站，已拦下'`)
    mode = 'stuck'
    await page.until(`document.querySelector('.ddp-mirror [role=alert]')?.innerText.includes('页面跳去了外部网站，已拦下')`)
    mode = 'ok'
    const before = starts
    await page.app(`document.querySelector('.ddp-mirror [role=alert] button').click()`)
    await when(() => starts > before)
    await page.until(`!document.querySelector('.ddp-mirror [role=alert]')`)
  })
})

live('改前：开发服务器的截图存在后台，换画布也还在', async t => {
  const dev = await devServer(t)
  const rig = await studio(t, 'before', { target: dev.url })
  await visit(rig, async page => {
    await page.until(`document.querySelector('.ddp-mirror.cur canvas')?.width > 300`, '第一张画面')
    const saved = () => rig.did('before').map(body => body.snapshot).find(shot => shot?.op === 'put')
    await when(saved, '存了一张')
    assert.match(saved().key, /\|\/$/, '键里只有路由，没有预览令牌')
    await page.press(button('改前'))
    await page.until(`[...document.images].some(img => img.src.startsWith('data:image/') && img.naturalWidth >= 1200)`, '改前那张')
    assert.deepEqual(await page.problems(), [])
  })
  // 换一块画布：浏览器里什么都没留，截图照样在
  await visit(rig, async page => {
    await page.press(button('改前'))
    await page.until(`[...document.images].some(img => img.src.startsWith('data:image/') && img.naturalWidth >= 1200)`, '上一块画布存的改前')
  })
})

const CART = `<!doctype html><html lang="zh"><head><meta charset="utf-8"><title>购物车</title></head>
<body><c-card title="拿铁"><a href="about.html">查看</a></c-card><p class="who" data-mock-text="user.name"></p><button class="rename" data-mock-set="user.name = '小王'">换人</button>${PROBE}</body></html>`

live('数据面板、组件卡：从消息里取，改了数据几屏一起变', async t => {
  const rig = await studio(t, 'pieces', { files: {
    'index.html': CART, 'mock.json': '{"user":{"name":"小郭"}}',
    'components/card.html': '<article class="card"><h3>{{title}}</h3><slot></slot></article>\n<style>.card{padding:4px;color:rgb(9, 8, 7)}</style>\n',
  } })
  await visit(rig, async page => {
    await page.until(TWO)
    assert.equal(await page.design(`document.querySelector('.who').textContent`), '小郭')
    await page.press(button('数据'))
    const field = `[...document.querySelectorAll('.ddp input')].find(e => e.value === '小郭' || e.value === '小王' || e.value === '小李')`
    await page.until(`${field}.value === '小郭'`, '面板里的数据')
    await page.design(`document.querySelector('.rename').click()`)
    await page.until(`${field}.value === '小王'`, '页面里点了，面板跟着变')
    await page.app(`(() => {
      const input = ${field}
      input.focus()
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '小李')
      input.dispatchEvent(new Event('input', { bubbles: true }))
      input.blur()
    })()`)
    await page.until(`document.querySelector('.who').textContent === '小李'`, '面板里改了，页面跟着变', page.design)
    assert.deepEqual(await page.app(`[...document.querySelectorAll('.dd-mkbr')].map(f => [f.getAttribute('sandbox'), f.getAttribute('src')])`), [['allow-scripts', null]])

    await page.press(button('整套主题'))
    await page.press(button('规矩与组件'))
    await page.until(`document.querySelector('.dd-cpc iframe')?.srcdoc.includes('拿铁')`, '组件卡')
    assert.deepEqual(await page.app(`(f => [f.getAttribute('sandbox'), f.getAttribute('src')])(document.querySelector('.dd-cpc iframe'))`), ['', null])
    assert.deepEqual(await page.problems(), [])
  })
})

live('数据面板关了再撤销：几屏共用的那份数据真的改回去', async t => {
  const rig = await studio(t, 'undo-data', { files: { 'index.html': CART, 'mock.json': '{"user":{"name":"小郭"}}' } })
  await visit(rig, async page => {
    await page.until(TWO)
    const who = (name, what) => page.until(`document.querySelector('.who').textContent === '${name}'`, what, page.design)
    await page.design(`document.querySelector('.rename').click()`)
    await who('小王', '页面里换了人')
    await page.press(button('数据'))
    await page.press(`document.querySelector('.ddp-data .dd-mkr.changed .dd-restore-one')`)
    await who('小郭', '在面板里恢复')
    await page.press(`document.querySelector('.ddp-data .dd-x')`)
    await page.until(`!document.querySelector('.ddp-data')`, '面板关掉')
    await page.press(button('撤销'))
    await who('小王', '面板关着也撤得回来')
    // 新挂上的一屏读到的也是改回去的这份：写进了共用存储，不只是临时那个框里
    await page.press(button('数据'))
    await page.until(`[...document.querySelectorAll('.ddp-data input')].some(e => e.value === '小王')`, '重新打开面板')
    assert.deepEqual(await page.problems(), [])
  })
})

live('每个面板都打得开：没有报错，没有失败的调用', async t => {
  const rig = await studio(t, 'tour')
  const failed = []
  rig.lose = (args, result) => { const answer = result.structuredContent; if (result.isError || !answer?.ok) failed.push([args.route, answer ?? result.content]); return false }
  await visit(rig, async page => {
    await page.until(TWO)
    for (const [label, seen] of [['检查', '没发现问题'], ['版本', '还没有版本'], ['导出', '导出 PDF'], ['转成代码', '用什么做'], ['标注', '直接在页面上画'], ['演示', '演示中'], ['首页', '最近设计'], ['素材库', '拾光书店'], ['我的', '设计规范']]) {
      await page.press(button(label))
      await page.until(`document.querySelector('.ddp').innerText.includes('${seen}')`, label)
      await page.app(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
      await delay(250) // 收起的动画
    }
    assert.deepEqual(await page.problems(), [])
    assert.deepEqual(failed, [])
  })
})

// ── 外壳本身，不用浏览器 ────────────────────────────────────────────────────

const HANDLE = 'handle-'.padEnd(43, 'x')
const read = (given = {}) => readCanvasResource({ uri: CANVAS_URI, canvasHandle: HANDLE, assetOrigin: 'http://127.0.0.1:4321', ...given })
const bootOf = html => JSON.parse(/<script type="application\/json" id="ds-boot">([^<]*)<\/script>/.exec(html)[1])

test('外壳是一个自带全部脚本的页面，地址跟着内容变', () => {
  const { contents: [{ text: html }] } = read()
  const version = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version
  assert.match(CANVAS_URI, new RegExp(`^ui://design-studio/canvas\\?v=${version.replaceAll('.', '\\.')}-[0-9a-f]{8}$`))
  assert.ok(html.includes('id="ds-root"') && !html.includes(BOOT_SLOT))
  const plain = buildShell({ react: 'a', reactDom: 'b', css: 'p{}</style>', host: 'c', client: 'd' })
  assert.equal(plain.split(BOOT_SLOT).length, 2)
  assert.equal(plain.split('</style>').length, 2, '样式也提前收不了尾')
  assert.throws(() => read({ canvasHandle: 'short' }), /handle/)
  assert.throws(() => read({ assetOrigin: 'http://example.com' }), /origin/)
  assert.doesNotMatch(html, /<(?:script|link|img)\b[^>]*\s(?:src|href)=["']?(?:https?:|\/)/i, '不引用别处的文件')
  const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)].filter(([, attrs]) => !/json/.test(attrs))
  assert.ok(scripts.length >= 4)
  for (const [, , code] of scripts) new vm.Script(code) // 转义过的正文还是能跑的脚本
})

test('</script>、<!-- 进不了内联脚本，正文的意思不变', () => {
  const source = 'globalThis.out = ["</script>", "</SCRIPT x>", "<!--", "<script>", /<\\/script>/.source, `</script>`, "a<b"]'
  const safe = inlineScript(source)
  assert.doesNotMatch(safe, /<\/script|<!--|<script/i)
  const run = code => { const sandbox = {}; vm.runInNewContext(code, sandbox); return JSON.stringify(sandbox.out ?? sandbox.globalThis?.out) }
  assert.equal(run(safe), run(source))
})

test('启动数据只有该有的几样，放不进标签里', () => {
  const { contents: [resource] } = read({ sessionId: 's-1', workspaceRoot: '/tmp/</script><script>alert(1)//', capabilities: { pack: false } })
  assert.equal(resource.uri, CANVAS_URI)
  assert.equal(resource.mimeType, APP_MIME)
  assert.ok(!resource.text.includes(BOOT_SLOT))
  assert.ok(!resource.text.includes('<script>alert(1)'))
  const boot = bootOf(resource.text)
  assert.deepEqual(
    { ...boot, version: undefined },
    { canvasHandle: HANDLE, sessionId: 's-1', assetOrigin: 'http://127.0.0.1:4321', workspaceRoot: '/tmp/</script><script>alert(1)//', capabilities: { pack: false }, mode: 'mcp-app', version: undefined },
  )
  assert.deepEqual(resource._meta.ui.csp.connectDomains, ['http://127.0.0.1:4321'])
  assert.deepEqual(resource._meta.ui.csp.resourceDomains, ['http://127.0.0.1:4321'])
})

function clientInternals() {
  let mod
  const hooks = { createElement: (type, props, ...children) => ({ type, props: props || {}, children }), useState: value => [value, () => {}], useEffect() {}, useLayoutEffect() {}, useRef: current => ({ current }), useCallback: fn => fn, useMemo: fn => fn() }
  const old = globalThis.window
  globalThis.window = { __ModuleLoader__: { load: ({ factory }) => { mod = factory(name => name === 'react' ? hooks : null) } }, listeners: [], addEventListener(type, fn) { this.listeners.push(fn) }, removeEventListener() {} }
  new Function(lib('client.js'))()
  return { inner: mod._test, window: globalThis.window, restore: () => { globalThis.window = old } }
}

test('「改前」的图存在后台：只认自己会话的键、真的图片，按前缀清', async t => {
  const rig = await studio(t, 'shots')
  const { result } = await rig.mcp.send('resources/read', { uri: CANVAS_URI })
  const { canvasHandle } = bootOf(result.contents[0].text)
  const bridge = async (name, args) => (await rig.mcp.call(name, { canvasHandle, ...args })).structuredContent
  const session = (await bridge('studio_read', { route: 'capabilities', query: {} })).data.sessionId
  const shots = async snapshot => (await bridge('studio_write', { route: 'before', body: { session, snapshot } })).data
  const key = `${session}|proxy-1|0|/login`, data = noisePng(8).toString('base64')
  assert.deepEqual(await shots({ op: 'get', key }), { ok: true, shot: null })
  assert.deepEqual(await shots({ op: 'first', prefix: `${session}|proxy-1|` }), { ok: true, at: 0 })
  const at = Date.now() - 1000
  assert.deepEqual(await shots({ op: 'put', key, at, w: 8, h: 8, gate: true, mime: 'image/png', data }), { ok: true })
  assert.deepEqual(await shots({ op: 'get', key }), { ok: true, shot: { key, at, w: 8, h: 8, gate: true, mime: 'image/png', data } })
  assert.deepEqual(await shots({ op: 'first', prefix: `${session}|proxy-1|` }), { ok: true, at })
  for (const [shot, reason] of [
    [{ op: 'get', key: 'other|proxy-1|0|/' }, 'bad-key'], [{ op: 'drop', prefix: '' }, 'bad-key'],
    [{ op: 'put', key, w: 8, h: 8, mime: 'image/png', data: Buffer.from('<svg onload=1>').toString('base64') }, 'bad-image'],
    [{ op: 'put', key, w: 8, h: 8, mime: 'image/svg+xml', data }, 'bad-image'], [{ op: 'put', key, w: 0, h: 8, mime: 'image/png', data }, 'bad-size'],
    [{ op: 'list', prefix: session + '|' }, 'bad-op'],
  ]) assert.deepEqual(await shots(shot), { ok: false, reason })
  assert.deepEqual(await shots({ op: 'drop', prefix: `${session}|proxy-1|` }), { ok: true, dropped: 1 })
  assert.deepEqual(await shots({ op: 'get', key }), { ok: true, shot: null })
})

test('frameMode 不给就是 DSH 原来那样；srcdoc 才走打包', t => {
  const { inner, restore } = clientInternals()
  t.after(restore)
  assert.deepEqual([inner.frameModeOf(), inner.inApp()], ['', false])
  inner.useShell({ frameMode: 'native' })
  assert.equal(inner.inApp(), false)
  inner.useShell({ frameMode: 'srcdoc' })
  assert.deepEqual([inner.frameModeOf(), inner.inApp()], ['srcdoc', true])
  for (const strict of [true, false]) assert.doesNotMatch(inner.appFrame('<p>', strict).sandbox, /same-origin|popups|top-navigation|modals|downloads/)
})

test('送操作给后台浏览器：一次一条，攒着的移动和滚动并成一条', async t => {
  const { inner, restore } = clientInternals()
  t.after(restore)
  const sent = []
  let free
  const input = inner.makeMirrorInput(event => { sent.push(event); return new Promise(resolve => { free = resolve }) })
  const mouse = (action, more) => ({ type: 'mouse', action, buttons: 0, modifiers: 0, x: 0, y: 0, ...more })
  for (const x of [1, 2, 3]) input.push(mouse('mouseMoved', { x }))
  for (const deltaY of [10, 20]) input.push(mouse('mouseWheel', { deltaX: 0, deltaY }))
  input.push({ type: 'text', text: '好' })
  assert.equal(sent.length, 1, '前一条没回就不送下一条')
  for (let i = 0; i < 3; i++) { free(); await delay(0) }
  assert.deepEqual(sent.map(event => event.x || event.deltaY || event.text), [1, 3, 30, '好'])
})

test('给模型的选择：没选没标就是空；便签、选中的都是完整一份', t => {
  const { inner, restore } = clientInternals()
  t.after(restore)
  const at = { t: inner.makeT(inner.ZH || {}) || (key => key), st: { label: '咖啡馆', rev: 3, target: { kind: 'file', root: '/w' } }, targetKey: 'k', screen: { key: 'index.html', url: 'http://127.0.0.1:1/index.html' }, name: '首页' }
  assert.equal(inner.canvasContext(at), null)
  const notes = Array.from({ length: 50 }, (_, i) => ({ id: 'n' + i, title: '第' + i, page: 'index.html' }))
  const context = inner.canvasContext({ ...at, notes, noteAt: 'n1' })
  assert.match(context.text, /便签 50 条/)
  assert.match(context.text, /（选中）\[n1\] 第1/)
  assert.equal(context.data.notes.length, 40)
  assert.ok(inner.canvasContext({ ...at, picks: ['x'.repeat(90_000)] }).text.length <= 24_000)
})

test('client.js 里没有给设计页放宽沙盒的地方', () => {
  const source = lib('client.js')
  const frame = /const appFrame = \(doc, strict\) => \(\{(.*)\}\)/.exec(source)[1]
  assert.match(frame, /sandbox: strict \? 'allow-scripts' : 'allow-scripts allow-forms'/)
  assert.match(frame, /allow: 'loopback-network'/)
  assert.doesNotMatch(frame, /allow-same-origin/)
  assert.doesNotMatch(lib('standalone/web/host.js'), /allow-same-origin/)
})

// ── 各家宿主的脾气（读过实现才写的，宿主改了这里先红）──

/** Grok Build 桌面版 3.36：只能嵌在对话里，收 ui/message 却不声明 */
const GROK = { capabilities: { openLinks: {}, serverTools: { listChanged: false } },
  context: { userAgent: 'cursor', displayMode: 'inline', availableDisplayModes: ['inline'], containerDimensions: { maxHeight: 800 }, styles: undefined } }

live('Grok Build 桌面版：没声明也直接发进对话，选中的内容不塞进输入框', async t => {
  const rig = await studio(t, 'grok-send', GROK)
  await visit(rig, async page => {
    await page.send('标题再大一点')
    await page.until(`H.of('ui/message').length === 1`, '发进对话', page.host)
    assert.match(await page.host(`H.of('ui/message')[0].content[0].text`), /标题再大一点/)
    assert.equal(rig.did('delivery.fail').length, 0)
    assert.equal(await page.host(`H.of('ui/update-model-context').length`), 0)
  })
})

live('Grok Build 桌面版：AI 正在干活时排队，不打断它；干完又能直接发', async t => {
  const rig = await studio(t, 'grok-busy', { ...GROK, remindAfterMs: 300 })
  const { taskId } = (await rig.mcp.call('begin_design_task', { label: '改首页' })).structuredContent
  await visit(rig, async page => {
    await page.send('忙的时候发一条')
    await when(() => rig.calls.some(call => call.route === 'delivery.fail' && call.answer))
    assert.equal(await page.host(`H.of('ui/message').length`), 0)
    const got = await rig.mcp.call('wait_for_feedback', { timeoutMs: 0 })
    assert.match(got.content[0].text, /忙的时候发一条/)
    await rig.mcp.call('ack_feedback', { ids: got.structuredContent.items.map(item => item.id) })
    assert.equal((await rig.mcp.call('finish_design_task', { taskId })).structuredContent.pendingFeedback, undefined)
    await page.send('闲下来再发一条')
    await page.until(`H.of('ui/message').length === 1`, '直接发', page.host)
    // 排队的那条已经被取走了，不再提醒
    await delay(900)
    assert.equal(await page.host(`H.of('ui/message').length`), 1)
  }, { hurry: { 4000: 60 } })
})

live('Grok Build 桌面版：排队的那条，收尾时告诉 AI；它没来取就在对话里提一句，只提一次', async t => {
  const rig = await studio(t, 'grok-left', { ...GROK, remindAfterMs: 1200 })
  const begin = async () => (await rig.mcp.call('begin_design_task', { label: '改首页' })).structuredContent.taskId
  const sent = page => page.host(`H.of('ui/message').length`)
  const taskId = await begin()
  await visit(rig, async page => {
    await page.send('别忘了我这条')
    await when(() => rig.calls.some(call => call.route === 'delivery.fail' && call.answer))
    const done = await rig.mcp.call('finish_design_task', { taskId })
    assert.equal(done.structuredContent.pendingFeedback, 1)
    assert.match(done.content[0].text, /还有 1 条.*wait_for_feedback/)
    await delay(500)
    assert.equal(await sent(page), 0, '先给 AI 时间自己来取')
    // 又开始干活：不打断，收尾后重新等满
    const next = await begin()
    await delay(1300)
    assert.equal(await sent(page), 0)
    await rig.mcp.call('finish_design_task', { taskId: next })
    await delay(500)
    assert.equal(await sent(page), 0)
    // 到点时正好断线，连上了还记得
    rig.cut = () => true
    await delay(1200)
    assert.equal(await sent(page), 0)
    rig.cut = null
    await page.until(`H.of('ui/message').length === 1`, '提醒', page.host)
    const text = await page.host(`H.of('ui/message')[0].content[0].text`)
    assert.match(text, /1 条排队的反馈.*wait_for_feedback/)
    assert.doesNotMatch(text, /别忘了/, '原文只从队列里走一份')
    await delay(1500)
    assert.equal(await sent(page), 1)
  }, { hurry: { 4000: 60 } })
})

live('Grok Build 桌面版：画布还不知道 AI 开工了，发出去的也不会打断它；换了画布接着提醒', async t => {
  const rig = await studio(t, 'grok-stale', { ...GROK, remindAfterMs: 1500 })
  await visit(rig, async page => {
    rig.fake = args => args.route === 'state' && { ok: true, status: 304, contentType: 'application/json', data: null, base64: false }
    const { taskId } = (await rig.mcp.call('begin_design_task', { label: '改首页' })).structuredContent
    // 登记在前、收尾在后，转进队列又在收尾之后：这一条也不能漏
    rig.slow = 200
    await page.send('刚开工就发')
    await when(() => rig.did('delivery.fail').length)
    assert.equal((await rig.mcp.call('finish_design_task', { taskId })).structuredContent.pendingFeedback, undefined)
    await when(() => rig.calls.some(call => call.route === 'delivery.fail' && call.answer))
    rig.slow = 0
    rig.fake = null
    assert.equal(await page.host(`H.of('ui/message').length`), 0)
  }, { hurry: { 4000: 60 } })
  // 原来那块画布关了，新开的一块接过发送
  await visit(rig, async page => {
    await page.until(`H.of('ui/message').length === 1`, '新画布提醒', page.host)
    assert.match(await page.host(`H.of('ui/message')[0].content[0].text`), /1 条排队的反馈/)
  }, { hurry: { 4000: 60 } })
})

live('Grok Build 桌面版：提醒要宿主收下才算，没收下过一阵再提；换画布不重复，不肯收就告诉用户', async t => {
  const rig = await studio(t, 'grok-retry', { ...GROK, remindAfterMs: 100, remindAgainMs: 700 })
  const sent = page => page.host(`H.of('ui/message').length`)
  const queue = async (page, text) => {
    const { taskId } = (await rig.mcp.call('begin_design_task', { label: '改首页' })).structuredContent
    const seen = rig.did('delivery.fail').length
    await page.send(text)
    await when(() => rig.did('delivery.fail').length > seen && rig.calls.findLast(call => call.route === 'delivery.fail').answer)
    return () => rig.mcp.call('finish_design_task', { taskId })
  }
  const told = () => rig.did('delivery.reminded').length
  await visit(rig, async page => {
    const finish = await queue(page, '第一条')
    await page.host(`void (H.message = { code: -32000, text: 'Temporarily unavailable, try again' })`)
    await finish()
    await page.until(`H.of('ui/message').length === 1`, '第一回', page.host)
    assert.equal(told(), 0, '没收下不算提过')
    // 第二回一直没回音：不催，也不算提过；晚到的回执照样认
    await page.host(`void (H.message = 'hang')`)
    await page.until(`H.of('ui/message').length === 2`, '第二回', page.host)
    await delay(1000)
    assert.deepEqual([await sent(page), told()], [2, 0])
    await page.host(`void (H.message = 'ok'), H.held.shift()()`)
    await when(() => rig.calls.some(call => call.route === 'delivery.reminded' && call.answer?.ok))
  }, { hurry: { 4000: 60 } })
  await visit(rig, async page => {
    await delay(1000)
    assert.equal(await sent(page), 0, '换了画布也不再提')
    // 取走了又退回来，之前提过，也不再提。新来的一条照提；宿主明说不收，就告诉用户，不再缠着
    const { structuredContent: { items } } = await rig.mcp.call('wait_for_feedback', { timeoutMs: 0 })
    await rig.mcp.call('ack_feedback', { ids: items.map(item => item.id) })
    const finish = await queue(page, '第二条')
    await page.host(`void (H.message = { result: { isError: true } })`)
    await finish()
    await page.until(`document.body.innerText.includes('没能在对话里提醒 AI')`)
    await delay(1000)
    assert.equal(await sent(page), 1)
  }, { hurry: { 4000: 60 } })
})

live('后台没说 AI 忙不忙（升级时还没换掉的旧后台）：会打断的宿主先排队', async t => {
  const rig = await studio(t, 'grok-old-daemon', GROK)
  await visit(rig, async page => {
    rig.fake = args => args.route === 'delivery.begin' && { ok: true, status: 200, contentType: 'application/json', base64: false, data: { ok: true, requestId: args.body.requestId, state: 'pending', proceed: true, deduped: false } }
    await page.send('旧后台')
    await when(() => rig.did('delivery.fail').length)
    assert.equal(await page.host(`H.of('ui/message').length`), 0)
    rig.fake = null
  })
})

live('插件升级后，宿主不再认旧画布：直说要重新打开，不摆没用的「重新连」', async t => {
  const rig = await studio(t, 'agy-stale', { capabilities: { message: {}, serverTools: {} } })
  await visit(rig, async page => {
    await page.until(`!!document.querySelector('.ddp')`)
    await page.host(`void (H.tools = { code: 7, text: '[permission_denied] permission_denied: mcp server "design-studio" has no enabled MCP App with resource "ui://design-studio/canvas?v=3.2.0-0"' })`)
    await page.until(`document.querySelector('.ds-expired')?.innerText.includes('再点一次 Design Studio')`)
    await page.until(`!!document.querySelector('.dd-down')`, '画布自己的卡片', page.app, 20_000)
    assert.equal(await page.app(`getComputedStyle(document.querySelector('.dd-down')).display`), 'none')
    // 宿主又认了就收掉
    await page.host(`void (H.tools = null)`)
    await page.until(`!document.querySelector('.ds-expired')`)
  })
})

live('只能嵌在对话里的宿主：给一个独立窗口，连点只开一个，开不了会说', async t => {
  const opened = []
  let mode = 'app'
  const rig = await studio(t, 'grok-window', { ...GROK, openWindow: async (url, id) => { opened.push([url, id]); return { mode, reason: 'headless' } } })
  await visit(rig, async page => {
    assert.equal(await page.app(`!!${button('全屏打开')}`), false)
    await page.press(button('独立窗口打开'))
    await page.until(`document.body.innerText.includes('已在独立窗口打开')`)
    await page.press(button('独立窗口打开'))
    await delay(300)
    assert.equal(opened.length, 1)
    assert.match(opened[0][0], /^http:\/\/127\.0\.0\.1:\d+\/#ticket=.+&session=/)
    await delay(3000)
    mode = 'link'
    await page.press(button('独立窗口打开'))
    await page.until(`document.body.innerText.includes('没能打开独立窗口')`)
  })
})

live('能全屏的宿主不出现独立窗口按钮', async t => {
  const rig = await studio(t, 'no-window')
  await visit(rig, async page => { assert.equal(await page.app(`!!${button('独立窗口打开')}`), false) })
})

live('Antigravity：同时最多四个请求，排队的一个不丢', async t => {
  const rig = await studio(t, 'agy', { files: { 'index.html': '<!doctype html><title>a</title><h1>a</h1>', 'b.html': '<!doctype html><title>b</title><h1>b</h1>', 'c.html': '<!doctype html><title>c</title><h1>c</h1>' },
    capabilities: { message: {}, serverTools: {} }, context: { 'com.google.antigravity/resources': { write: true } } })
  rig.slow = 120
  await visit(rig, async page => {
    await page.app(`Promise.all(Array.from({ length: 12 }, () => fetch('/dsh-design-studio/api/state?session=x').then(r => r.status, () => 0))).then(all => { window.__all = all })`)
    assert.equal((await page.app('window.__all')).length, 12)
    assert.ok(rig.most > 1 && rig.most <= 4, `同时 ${rig.most} 个`)
    rig.slow = 0
    await page.send('发一条')
    await page.until(`H.of('ui/message').length === 1`, '发进对话', page.host)
  })
})

live('插件重启后标签页还在：谁先回来都是原来的会话，没发出去的草稿也在', async t => {
  const rig = await studio(t, 'agy-restart', { agy: true, files: { 'index.html': '<!doctype html><title>旧设计</title><h1>旧</h1>', 'new/index.html': '<!doctype html><title>新设计</title><h1>新</h1>' },
    capabilities: { message: {}, serverTools: {} } })
  const shown = text => `document.querySelector('.ddp').innerText.includes(${JSON.stringify(text)})`
  const expired = `document.querySelector('.ds-expired')`
  await visit(rig, async page => {
    await page.until(shown('旧设计'))
    await page.type('还没发的草稿')
    // 模型还没动，画布先问
    await rig.restart()
    const seen = rig.calls.length
    await when(() => rig.calls.slice(seen).some(call => call.route === 'state' && call.answer?.target), '没接回来')
    await delay(300)
    assert.equal(await page.app(`!!${expired}`), false)
    // 模型抢在前面
    rig.cut = () => true
    await rig.restart()
    assert.ok(!(await rig.mcp.call('open_studio', { workspace: rig.dir })).isError)
    const from = rig.calls.length
    rig.cut = null
    await when(() => rig.calls.slice(from).some(call => call.route === 'state' && call.answer?.target), '没接回来')
    await page.until(`!${expired}`)
    assert.equal(await page.app(`document.querySelector('.ddp-floatchat input').value`), '还没发的草稿')
    // 模型打开另一套设计，画布跟着换：两边还是同一个会话
    assert.ok(!(await rig.mcp.call('preview_page', { target: path.join(rig.dir, 'new'), workspace: rig.dir })).isError)
    await page.until(shown('新设计'), '看到新设计', page.app, 20_000)
    await page.send('接着改')
    await page.until(`H.of('ui/message').length === 1`, '发进对话', page.host)
  })
})

live('Antigravity：画布取消了的请求，宿主没办完就还占着名额', async t => {
  const rig = await studio(t, 'agy-cancel', { capabilities: { message: {}, serverTools: {} }, context: { 'com.google.antigravity/resources': { write: true } } })
  await visit(rig, async page => {
    await delay(300)
    rig.slow = 700
    rig.most = rig.flying
    const done = await page.app(`(async () => {
      const stop = new AbortController(), url = '/dsh-design-studio/api/state?cid=t'
      const first = Array.from({ length: 4 }, () => fetch(url, { signal: stop.signal }).then(() => 'ok', e => e.name))
      await new Promise(r => setTimeout(r, 150))
      stop.abort()
      const next = Array.from({ length: 4 }, () => fetch(url).then(() => 'ok', e => e.name))
      return Promise.all([...first, ...next])
    })()`)
    assert.ok(done.slice(0, 4).includes('AbortError'), JSON.stringify(done))
    assert.deepEqual(done.slice(4), ['ok', 'ok', 'ok', 'ok'])
    assert.ok(rig.most <= 4, `同时 ${rig.most} 个`)
  })
})
