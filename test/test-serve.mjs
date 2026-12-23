/**
 * 预览服务器的测试（不用开 DSH）：
 *   node test/test-serve.mjs
 *
 * 本地文件：给文件、注入脚本、跳不出根目录、Host 把门、改文件推 change；
 * 开发服务器：转发、注入、Location 改写、拆掉 X-Frame-Options、WebSocket 透传、连不上时的提示页。
 */
import fs from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { EventEmitter } from 'node:events'
import { createHub, hostOk, injectPicker, resolveInRoot, webOrigins, trustedOrigins } from '../lib/serve.js'
import { findBrowser, createBrowser } from '../lib/browser.js'

let pass = 0
let fail = 0
function check(name, ok, extra = '') {
  if (ok) { pass++; console.log(`✓ ${name}`) } else { fail++; console.log(`✗ ${name} ${extra}`) }
}

function get(url, { headers = {}, method = 'GET' } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url)
    const req = http.request({ host: u.hostname, port: u.port, path: u.pathname + u.search, method, headers: { host: u.host, ...headers } }, (res) => {
      const chunks = []
      res.on('data', (c) => chunks.push(c))
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }))
    })
    req.on('error', reject)
    req.end()
  })
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ddp-serve-'))
const site = path.join(tmp, 'site')
fs.mkdirSync(path.join(site, 'css'), { recursive: true })
fs.writeFileSync(path.join(site, 'index.html'), '<!doctype html><html><head><link rel="stylesheet" href="/css/a.css"></head><body><h1>Hi</h1></body></html>')
fs.writeFileSync(path.join(site, 'css', 'a.css'), 'h1{color:red}')
fs.writeFileSync(path.join(site, 'css', 'cached.css'), 'h1{color:red}')
fs.writeFileSync(path.join(tmp, 'secret.txt'), 'nope')
fs.symlinkSync(path.join(tmp, 'secret.txt'), path.join(site, 'leak.txt'))
// 子目录里的 index.html 是指到根外的软链接（访问 /sub/ 会补上 index.html）
fs.writeFileSync(path.join(tmp, 'secret.html'), '<p>SECRET</p>')
fs.mkdirSync(path.join(site, 'sub'))
fs.symlinkSync(path.join(tmp, 'secret.html'), path.join(site, 'sub', 'index.html'))
for (const rel of ['.env', '.git/config', '.ssh/id_rsa', 'sub/.env']) {
  const file = path.join(site, rel)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, 'PRIVATE-FIXTURE')
}
fs.symlinkSync(path.join(site, '.env'), path.join(site, 'secret-alias.txt'))

// 纯函数
check('injectPicker：插在 </body> 前', injectPicker('<body>x</body>').endsWith('<script src="/__dsh_design__/picker.js"></script></body>'))
check('injectPicker：没有 body 就接在末尾', injectPicker('<p>x').endsWith('picker.js"></script>'))
check('injectPicker：报错记录放在 <head> 最前（比页面脚本早）', injectPicker('<!doctype html><html><head><script>boom()</script></head><body></body></html>').startsWith('<!doctype html><html><head><script>(()=>{if(window.__dshErrs)'))
check('injectPicker：没写 <head> 时放在 doctype 后面（不进怪异模式）', injectPicker('<!DOCTYPE html><p>x').startsWith('<!DOCTYPE html><script>(()=>{'))
check('injectPicker：<header> 不当成 <head>', injectPicker('<!doctype html><header>h</header>').startsWith('<!doctype html><script>'))
check('hostOk：本机名 + 自己端口', hostOk('127.0.0.1:5000', 5000) && hostOk('localhost:5000', 5000) && !hostOk('evil.com:5000', 5000) && !hostOk('127.0.0.1:5001', 5000))
check('resolveInRoot：../ 跳不出去（被夹回根目录里）', resolveInRoot(site, '/../secret.txt').abs === path.join(site, 'secret.txt'))
check('resolveInRoot：软链接指到外面 → 拒', resolveInRoot(site, '/leak.txt') === null)

const changes = []
let skipAnnots = false
const hub = createHub({ onChange: (key, file, files) => changes.push({ key, file, files }), skipAnnots: () => skipAnnots })

// ── 本地文件 ──
const a = await hub.open({ kind: 'file', root: site })
let r = await get(a.origin + '/index.html')
check('文件：HTML 能拿到', r.status === 200 && r.body.includes('<h1>Hi</h1>'))
check('文件：注入了选取脚本', r.body.includes('/__dsh_design__/picker.js'))
r = await get(a.origin + '/')
check('文件：目录给 index.html', r.status === 200 && r.body.includes('<h1>Hi</h1>'))
fs.writeFileSync(path.join(site, 'shot.bmp'), 'BM')
r = await get(a.origin + '/shot.bmp')
check('LVGL 截图以浏览器能显示的 image/bmp 返回', r.status === 200 && r.headers['content-type'] === 'image/bmp' && r.body === 'BM')
r = await get(a.origin + '/css/a.css')
check('文件：根路径资源能拿到、类型对', r.status === 200 && r.body === 'h1{color:red}' && /text\/css/.test(r.headers['content-type']))
check('文件：别的源拿不走子资源', r.headers['cross-origin-resource-policy'] === 'same-origin')
for (const url of ['/.env', '/.git/config', '/.ssh/id_rsa', '/sub/.env', '/%2egit%2Fconfig', '/sub%2F%2eenv', '/secret-alias.txt']) {
  const hidden = await get(a.origin + url)
  check(`文件：拒绝隐藏文件 ${url}`, [403, 404].includes(hidden.status) && !hidden.body.includes('PRIVATE-FIXTURE'))
}
check('文件：正常相对路径仍可访问', (await get(a.origin + '/css/./a.css')).body === 'h1{color:red}')
r = await get(a.origin + '/%2e%2e/secret.txt')
check('文件：编码过的 ../ 也跳不出去', r.status !== 200 || !r.body.includes('nope'), r.status)
r = await get(a.origin + '/leak.txt')
check('文件：软链接到根外 → 403', r.status === 403)
r = await get(a.origin + '/sub/')
check('文件：目录补的 index.html 是指到根外的软链接 → 403', r.status === 403 && !r.body.includes('SECRET'), r.status)
r = await get(a.origin + '/sub')
check('文件：不带斜杠的目录也一样 → 403', r.status === 403 && !r.body.includes('SECRET'), r.status)
r = await get(a.origin + '/index.html', { headers: { host: 'evil.example:' + new URL(a.origin).port } })
check('文件：Host 不对 → 403（防 DNS 重绑定）', r.status === 403)
r = await get(a.origin + '/nope.html')
check('文件：找不到 → 404 提示页', r.status === 404 && r.body.includes('找不到'))
r = await get(a.origin + '/__dsh_design__/picker.js')
check('文件：选取脚本带上配置（live）', r.status === 200 && r.body.startsWith('window.__DSH_DESIGN__={"live":true,'))
check('文件：选取脚本只认 DSH 的源（桌面版 dsh-app://app）', r.body.includes('"parents":["dsh-app://app"]'), r.body.slice(0, 120))
{
  const pickerUrl = a.origin + '/__dsh_design__/picker.js'
  const assetUrl = a.origin + '/css/cached.css'
  const read = fs.readFileSync
  const readAsync = fs.readFile
  const pickerPath = path.join('lib', 'picker.js')
  let pickerReads = 0
  fs.readFileSync = (file, ...args) => {
    if (String(file).endsWith(pickerPath)) pickerReads++
    return read(file, ...args)
  }
  fs.readFile = (file, ...args) => {
    if (String(file).endsWith(pickerPath)) pickerReads++
    return readAsync(file, ...args)
  }
  try {
    const repeated = await Promise.all(Array.from({ length: 12 }, () => get(pickerUrl)))
    const conditional = await get(pickerUrl, { headers: { 'If-None-Match': `"other", W/${r.headers.etag}` } })
    check('文件：12 个 iframe 复用 picker，条件请求返回 304', pickerReads === 0 &&
      repeated.every((x) => x.headers.etag === r.headers.etag && x.body === r.body) &&
      conditional.status === 304 && !conditional.body && /private/.test(conditional.headers['cache-control']))
  } finally {
    fs.readFileSync = read
    fs.readFile = readAsync
  }
  const css = await get(assetUrl)
  const tag = css.headers.etag || '"missing"'
  const same = await get(assetUrl, { method: 'HEAD', headers: { 'If-None-Match': tag.replace(/^W\//, '') } })
  fs.writeFileSync(path.join(site, 'css', 'cached.css'), 'h1{color:tan}')
  const changed = await get(assetUrl, { headers: { 'If-None-Match': tag } })
  check('文件：CSS 未变时 304，等长修改后返回新内容', same.status === 304 && !same.body &&
    changed.status === 200 && changed.headers.etag !== css.headers.etag && changed.body === 'h1{color:tan}')
  const html = await get(a.origin + '/index.html', { headers: { 'If-None-Match': '*' } })
  check('文件：HTML 始终重新渲染，保留 no-store', html.status === 200 && html.headers['cache-control'] === 'no-store' && html.body.includes('picker.js'))
}
const again = await hub.open({ kind: 'file', root: site })
check('同一个目录复用同一个服务器', again.origin === a.origin && hub.size() === 1)

{
  const large = path.join(site, 'download.bin')
  fs.writeFileSync(large, '')
  fs.truncateSync(large, 64 * 1024 * 1024)
  const createReadStream = fs.createReadStream
  let stream
  let fileClosed
  fs.createReadStream = (file, ...args) => {
    const opened = createReadStream(file, ...args)
    if (file === fs.realpathSync(large)) {
      stream = opened
      fileClosed = new Promise((resolve) => stream.once('close', () => resolve(true)))
    }
    return opened
  }
  try {
    await new Promise((resolve, reject) => {
      const req = http.get(a.origin + '/download.bin', (res) => {
        res.on('error', () => {})
        res.once('data', () => { req.destroy(); resolve() })
      })
      req.on('error', reject)
      req.setTimeout(2000, () => req.destroy(new Error('missing download data')))
    })
    let timer
    const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve(false), 1000) })
    const closed = await Promise.race([fileClosed, timeout])
    clearTimeout(timer)
    check('文件：中止下载后立即关闭文件描述符', closed && stream?.destroyed && stream.fd === null && stream.bytesRead < 64 * 1024 * 1024)
  } finally {
    fs.createReadStream = createReadStream
    stream?.destroy()
    fs.rmSync(large)
  }
}

{
  const createWatcher = fs.watch
  let watcher
  let change
  let watchesClosed = 0
  let delivered = 0
  const watchHub = createHub({ onChange: () => delivered++ })
  fs.watch = (_root, _opts, callback) => {
    change = callback
    watcher = new EventEmitter()
    watcher.close = () => { watchesClosed++ }
    return watcher
  }
  try {
    const first = await watchHub.open({ kind: 'file', root: site })
    change('change', 'before-error.css')
    watcher.emit('error', new Error('watch failed'))
    await watchHub.open({ kind: 'file', root: site })
    change('change', 'before-close.css')
    watchHub.close(first.key)
    await new Promise((resolve) => setTimeout(resolve, 400))
    check('监听失败或关闭后，丢弃尚未发送的文件变更批次', delivered === 0 && watchesClosed === 2, `${delivered} changes, ${watchesClosed} closes`)
  } finally {
    fs.watch = createWatcher
    watchHub.closeAll()
  }
}

{
  const createServer = http.createServer
  const setIntervalReal = globalThis.setInterval
  let server
  let heartbeat
  let response
  const eventsHub = createHub()
  http.createServer = (...args) => (server = createServer(...args))
  globalThis.setInterval = (callback, delay, ...args) => {
    if (delay === 20000) heartbeat = callback
    return setIntervalReal(callback, delay, ...args)
  }
  try {
    const preview = await eventsHub.open({ kind: 'file', root: site })
    server.prependListener('request', (_req, res) => { response = res })
    const connect = () => new Promise((resolve, reject) => {
      const req = http.get(preview.origin + '/__dsh_design__/events', (res) => {
        res.on('error', () => {})
        res.once('data', () => resolve(req))
      })
      req.on('error', reject)
    })
    const req = await connect()
    response.write = () => { throw new Error('broken pipe') }
    let survived = true
    try { heartbeat() } catch { survived = false }
    check('文件：SSE 心跳写入失败时立即移除连接', survived && response.destroyed && eventsHub.listeners() === 0)
    req.destroy()
    const connected = await connect()
    const disconnected = new Promise((resolve) => response.once('close', resolve))
    connected.destroy()
    await disconnected
    check('文件：SSE 客户端关闭后移除连接', eventsHub.listeners() === 0)
    const stopping = await connect()
    const stopped = new Promise((resolve) => response.once('close', resolve))
    eventsHub.close(preview.key)
    await stopped
    check('文件：关闭预览时断开 SSE 连接', response.destroyed)
    stopping.destroy()
  } finally {
    eventsHub.closeAll()
    http.createServer = createServer
    globalThis.setInterval = setIntervalReal
  }
}

// SSE：改文件推 change
const sse = await new Promise((resolve) => {
  const u = new URL(a.origin + '/__dsh_design__/events')
  const req = http.get({ host: u.hostname, port: u.port, path: u.pathname, headers: { host: u.host } }, (res) => {
    let buf = ''
    res.on('data', (c) => {
      buf += c
      if (buf.includes('event: change') && buf.includes('a.css')) { resolve(buf); req.destroy() } // 建测试目录时的改动可能晚到一步，等 a.css 那条
    })
    setTimeout(() => fs.writeFileSync(path.join(site, 'css', 'a.css'), 'h1{color:blue}'), 150)
    setTimeout(() => { resolve(buf); req.destroy() }, 3000)
  })
})
check('文件：改了 CSS → SSE 推 change', sse.includes('event: change') && sse.includes('a.css'), JSON.stringify(sse))
// 开关关着：annotations.json 只是个普通文件，改了照旧刷新（和以前一样）
const offSse = await new Promise((resolve) => {
  const u = new URL(a.origin + '/__dsh_design__/events')
  const req = http.get({ host: u.hostname, port: u.port, path: u.pathname, headers: { host: u.host } }, (res) => {
    let buf = ''
    res.on('data', (c) => { buf += c; if (buf.includes('annotations.json')) { resolve(buf); req.destroy() } })
    setTimeout(() => fs.writeFileSync(path.join(site, 'annotations.json'), '[]'), 150)
    setTimeout(() => { resolve(buf); req.destroy() }, 3000)
  })
})
check('开关关着：annotations.json 改了照常推 change', offSse.includes('annotations.json'), JSON.stringify(offSse))
fs.rmSync(path.join(site, 'annotations.json'), { force: true })
await new Promise((r) => setTimeout(r, 400))
skipAnnots = true
// 业务标注开着：这个文件（和 DSH 写文件时的 .tmp）不算设计改了：页面别跟着刷新；别的文件照常推
const anSse = await new Promise((resolve) => {
  const u = new URL(a.origin + '/__dsh_design__/events')
  const req = http.get({ host: u.hostname, port: u.port, path: u.pathname, headers: { host: u.host } }, (res) => {
    let buf = ''
    res.on('data', (c) => { buf += c; if (buf.includes('a2.css')) { resolve(buf); req.destroy() } })
    setTimeout(() => fs.writeFileSync(path.join(site, 'annotations.json.1a2b3c.tmp'), '[]'), 150)
    setTimeout(() => fs.renameSync(path.join(site, 'annotations.json.1a2b3c.tmp'), path.join(site, 'annotations.json')), 300)
    setTimeout(() => fs.writeFileSync(path.join(site, 'annotations.json'), '[{}]'), 500)
    setTimeout(() => fs.writeFileSync(path.join(site, 'css', 'a2.css'), 'h1{color:red}'), 1200)
    setTimeout(() => { resolve(buf); req.destroy() }, 4000)
  })
})
check('业务标注的文件改了不推 change，别的文件照常', anSse.includes('a2.css') && !anSse.includes('annotations.json'), JSON.stringify(anSse))
fs.rmSync(path.join(site, 'annotations.json'), { force: true })
fs.rmSync(path.join(site, 'css', 'a2.css'), { force: true })
// 一批里改了几个文件时 file 只是最后一个，a.css 在 files 里也算（建测试目录的改动可能和它并成一批）
const hubGot = () => changes.some((c) => c.key === 'file:' + site && (c.file.endsWith('a.css') || (c.files || []).some((x) => x.endsWith('a.css'))))
for (let i = 0; i < 40 && !hubGot(); i++) await new Promise((r) => setTimeout(r, 50)) // hub 的通知可能比 SSE 晚到一点（CI 机器上见过）
check('文件：改动也通知到 hub（让右侧栏知道）', hubGot(), JSON.stringify(changes))

// ── 开发服务器 ──
const devSse = { open: 0, closed: 0 }
const devWs = { open: 0, closed: 0 }
const BIG = '<html><body>' + 'x'.repeat(9 * 1024 * 1024) + '<p>THE-END</p></body></html>' // 超过 8MB 的 HTML
const upstreamSeen = []
let interruptedCss
const dev = http.createServer((req, res) => {
  upstreamSeen.push({ url: req.url, host: req.headers.host, origin: req.headers.origin, ae: req.headers['accept-encoding'] })
  if (req.url === '/go') { res.writeHead(302, { Location: `http://localhost:${dev.address().port}/there` }); return res.end() }
  if (req.url === '/api') { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end('{"ok":1}') }
  if (req.url === '/restart.css') {
    interruptedCss = res
    res.writeHead(200, { 'Content-Type': 'text/css', 'Content-Length': 1024 })
    res.write('h1{color:')
    return
  }
  if (req.url === '/sse') { // 开发服务器的 SSE 热更新：下游断了要跟着断
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    res.write(': hi\n\n')
    devSse.open++
    req.on('close', () => devSse.closed++)
    return
  }
  if (req.url === '/big') { res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end(BIG) }
  // Vite 预构建的依赖、浏览器 / 框架的 .well-known、node_modules/.bin：开发服务器自己的虚拟地址（带点开头的目录）
  if (req.url.startsWith('/node_modules/.vite/deps/react.js')) { res.writeHead(200, { 'Content-Type': 'text/javascript' }); return res.end('export default "VITE-DEP"') }
  if (req.url.startsWith('/.well-known/')) { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end('{"well":"known"}') }
  if (req.url.startsWith('/node_modules/.bin/')) { res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end('BIN') }
  res.writeHead(200, { 'Content-Type': 'text/html', 'X-Frame-Options': 'DENY', 'Content-Security-Policy': "frame-ancestors 'none'" })
  res.end(`<html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="script-src 'none'"><meta name="keep" content="1"></head><body><div id="app">dev</div></body></html>`)
})
dev.on('upgrade', (req, socket) => {
  const key = req.headers['sec-websocket-key']
  const accept = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\nX-Seen-Host: ${req.headers.host}\r\nX-Seen-Origin: ${req.headers.origin}\r\n\r\n`)
  socket.on('data', (d) => socket.write(d)) // 回声
  devWs.open++
  socket.on('end', () => devWs.closed++) // 代理那头关了（收到 FIN）；http 的升级连接是半开的，不会自己 close
  socket.on('error', () => {})
})
await new Promise((res) => dev.listen(0, '127.0.0.1', res))
const devPort = dev.address().port
const b = await hub.open({ kind: 'proxy', port: devPort })
r = await get(b.origin + '/', { headers: { accept: 'text/html', origin: b.origin, 'accept-encoding': 'gzip' } })
check('代理：HTML 转发过来并注入脚本', r.status === 200 && r.body.includes('dev') && r.body.includes('picker.js'))
check('代理：拆掉 X-Frame-Options 和 CSP（能嵌进右侧栏）', !r.headers['x-frame-options'] && !r.headers['content-security-policy'])
const seen = upstreamSeen[upstreamSeen.length - 1]
check('代理：写在 <meta> 里的 CSP 也去掉（会挡住注入的脚本），别的 meta 不动', !/script-src/.test(r.body) && r.body.includes('<meta name="keep" content="1">') && r.body.includes('charset="utf-8"'))
check('代理：Host / Origin 换成开发服务器自己的', seen.host === `localhost:${devPort}` && seen.origin === `http://localhost:${devPort}`, JSON.stringify(seen))
check('代理：要 HTML 时让上游别压缩', seen.ae === 'identity')
r = await get(b.origin + '/api')
check('代理：非 HTML 原样转发、不注入', r.body === '{"ok":1}')
const beforeHidden = upstreamSeen.length
check('代理：隐藏路径不会转发给开发服务器', (await get(b.origin + '/%2egit/config')).status === 403 && upstreamSeen.length === beforeHidden)
// P1 回归：代理不能按本地文件的规矩一刀切拦隐藏目录——/node_modules/.vite/deps/react.js 一 403，所有 Vite React / Vue 项目都打不开
{
  const viteDep = await get(b.origin + '/node_modules/.vite/deps/react.js?v=1a2b3c')
  const wellKnown = await get(b.origin + '/.well-known/appspecific/com.chrome.devtools.json')
  const bin = await get(b.origin + '/node_modules/.bin/vite')
  check('代理：Vite 的 /node_modules/.vite/deps/react.js 照常转发 → 200',
    viteDep.status === 200 && viteDep.body === 'export default "VITE-DEP"' && upstreamSeen.some((x) => x.url === '/node_modules/.vite/deps/react.js?v=1a2b3c'), `${viteDep.status} ${viteDep.body.slice(0, 60)}`)
  check('代理：/.well-known/… 和 /node_modules/.bin/… 也照常转发 → 200', wellKnown.status === 200 && wellKnown.body === '{"well":"known"}' && bin.status === 200 && bin.body === 'BIN', `${wellKnown.status} ${bin.status}`)
  // 同一个 hub 里的本地文件预览：隐藏文件照样 403，不跟着放开
  const envStatic = await get(a.origin + '/.env')
  const gitStatic = await get(a.origin + '/%2egit/config')
  check('文件：代理放开带点目录后，本地文件预览的 /.env、/%2egit/config 照样 403', envStatic.status === 403 && gitStatic.status === 403 &&
    !envStatic.body.includes('PRIVATE-FIXTURE') && !gitStatic.body.includes('PRIVATE-FIXTURE'), `${envStatic.status} ${gitStatic.status}`)
  // 代理照样拦：原样的 ..（转发的是原始地址，new URL 吃不掉）、编码过的 ..、密钥目录（.env* / .ssh）
  const raw = (p) => new Promise((resolve, reject) => {
    const u = new URL(b.origin)
    const req = http.request({ host: u.hostname, port: u.port, path: p, headers: { host: u.host } }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)) })
    req.on('error', reject)
    req.end()
  })
  const before = upstreamSeen.length
  const denied = []
  for (const p of ['/a/../.env', '/node_modules/%2e%2e/%2e%2e/etc/passwd', '/.env', '/.env.local', '/sub/.ssh/id_rsa', '/.git/HEAD']) denied.push(await raw(p))
  check('代理：原样 / 编码过的 ..、.env*、.ssh、.git → 403，不转给开发服务器', denied.every((st) => st === 403) && upstreamSeen.length === before, JSON.stringify(denied))
}
{
  const aborted = await new Promise((resolve) => {
    const req = http.get(b.origin + '/restart.css', (res) => {
      res.on('error', () => {})
      res.once('data', () => interruptedCss.destroy())
      res.once('close', () => { clearTimeout(timeout); resolve(!res.complete && res.statusCode === 200) })
    })
    const timeout = setTimeout(() => { req.destroy(); interruptedCss?.destroy(); resolve(false) }, 1500)
    req.on('error', () => { clearTimeout(timeout); resolve(false) })
  })
  check('代理：开发服务器中途断开 CSS，浏览器连接随即关闭', aborted)
}
r = await get(b.origin + '/go')
check('代理：跳转地址改回预览服务器', r.status === 302 && r.headers.location === `${b.origin}/there`, r.headers.location)
r = await get(b.origin + '/__dsh_design__/picker.js')
check('代理：选取脚本 live=false（交给热更新）', r.body.startsWith('window.__DSH_DESIGN__={"live":false,'))
r = await get(b.origin + '/big', { headers: { accept: 'text/html' } })
check('代理：超过 8MB 的 HTML 原样整份给出（不截断、不注入）', r.status === 200 && r.body === BIG, `${r.body.length} vs ${BIG.length}`)

// 浏览器 / 手机入口断了：往开发服务器的那条连接也断（不然 SSE 长连接越积越多）
await new Promise((resolve) => {
  const u = new URL(b.origin + '/sse')
  const req = http.get({ host: u.hostname, port: u.port, path: u.pathname, headers: { host: u.host } }, (res) => {
    res.once('data', () => { req.destroy(); resolve() })
  })
  req.on('error', () => {})
  setTimeout(resolve, 2000)
})
await new Promise((r) => setTimeout(r, 200))
check('代理：下游断了，上游的 SSE 连接也断', devSse.open === 1 && devSse.closed === 1, JSON.stringify(devSse))

// WebSocket 透传
const ws = await new Promise((resolve) => {
  const s = net.connect(Number(new URL(b.origin).port), '127.0.0.1', () => {
    s.write(`GET /hmr HTTP/1.1\r\nHost: ${new URL(b.origin).host}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nOrigin: ${b.origin}\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n`)
  })
  let buf = ''
  s.on('data', (d) => {
    buf += d
    if (buf.includes('\r\n\r\n') && !buf.includes('PING')) s.write('PING')
    if (buf.includes('PING')) { resolve(buf); s.destroy() }
  })
  setTimeout(() => { resolve(buf); s.destroy() }, 2000)
})
check('代理：WebSocket 升级成功（热更新能用）', ws.startsWith('HTTP/1.1 101'), JSON.stringify(ws.slice(0, 60)))
check('代理：WebSocket 的 Host / Origin 也换了', ws.includes(`X-Seen-Host: localhost:${devPort}`) && ws.includes(`X-Seen-Origin: http://localhost:${devPort}`))
check('代理：WebSocket 数据双向通', ws.includes('PING'))

// 预览服务器被关（淘汰 / 关预览）：往开发服务器的 WebSocket 也关掉，不留挂着的连接
{
  const hw = createHub()
  const w = await hw.open({ kind: 'proxy', port: devPort })
  const before = { ...devWs }
  const cli = await new Promise((resolve) => {
    const s = net.connect(Number(new URL(w.origin).port), '127.0.0.1', () => {
      s.write(`GET /hmr HTTP/1.1\r\nHost: ${new URL(w.origin).host}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n`)
    })
    s.on('error', () => {})
    s.once('data', () => resolve(s))
    setTimeout(() => resolve(s), 2000)
  })
  check('WebSocket 接通', devWs.open === before.open + 1)
  hw.close(w.key)
  await new Promise((r) => setTimeout(r, 200))
  check('预览服务器关了：开发服务器那头的 WebSocket 也关了（一条不剩）', devWs.closed === devWs.open, JSON.stringify({ before, devWs }))
  cli.destroy()
}

// 连不上
const deadPort = await new Promise((res) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)) }) })
const c = await hub.open({ kind: 'proxy', port: deadPort })
r = await get(c.origin + '/', { headers: { accept: 'text/html' } })
check('代理：开发服务器没起来 → 提示页 + 自动重试', r.status === 502 && r.body.includes('连不上') && r.body.includes('http-equiv="refresh"'))

// 只听 IPv6 的开发服务器（新版 Vite 在 Mac 上的默认样子）
const dev6 = http.createServer((req, res) => { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<html><body>v6</body></html>') })
dev6.on('upgrade', (req, socket) => { socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n'); socket.on('data', (d) => socket.write(d)) })
const v6ok = await new Promise((res) => { dev6.once('error', () => res(false)); dev6.listen(0, '::1', () => res(true)) })
if (v6ok) {
  const d6 = await hub.open({ kind: 'proxy', port: dev6.address().port })
  r = await get(d6.origin + '/', { headers: { accept: 'text/html' } })
  check('代理：开发服务器只听 ::1 也连得上', r.status === 200 && r.body.includes('v6') && r.body.includes('picker.js'), r.status + ' ' + r.body.slice(0, 80))
  const ws6 = await new Promise((resolve) => {
    const s = net.connect(Number(new URL(d6.origin).port), '127.0.0.1', () => {
      s.write(`GET /hmr HTTP/1.1\r\nHost: ${new URL(d6.origin).host}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n`)
    })
    let buf = ''
    s.on('data', (d) => { buf += d; if (buf.includes('\r\n\r\n') && !buf.includes('PING')) s.write('PING'); if (buf.includes('PING')) { resolve(buf); s.destroy() } })
    setTimeout(() => { resolve(buf); s.destroy() }, 2000)
  })
  check('代理：只听 ::1 时 WebSocket 也通', ws6.startsWith('HTTP/1.1 101') && ws6.includes('PING'), JSON.stringify(ws6.slice(0, 40)))
  dev6.close()
} else console.log('（这台机器没有 IPv6 回环，跳过 ::1 测试）')

hub.closeAll()
dev.close()
check('closeAll 之后全关了', hub.size() === 0)

// ── 只和 DSH 说话：picker 的配置里带上 DSH 的源 ──
check('webOrigins：本机地址的几种写法都认', JSON.stringify(webOrigins('http://127.0.0.1:5000')) === JSON.stringify(['http://127.0.0.1:5000', 'http://localhost:5000', 'http://[::1]:5000']))
check('trustedOrigins：DSH 声明的 host:port → http / https 两种', JSON.stringify(trustedOrigins(['dsh.example.com:8443'])) === JSON.stringify(['http://dsh.example.com:8443', 'https://dsh.example.com:8443']))
check('trustedOrigins：没写端口 → 默认端口 + 任意端口', JSON.stringify(trustedOrigins(['dsh.example.com'])) === JSON.stringify(['http://dsh.example.com', 'http://dsh.example.com:*', 'https://dsh.example.com', 'https://dsh.example.com:*']))
check('trustedOrigins：乱的、不是数组的不认', trustedOrigins(['a/b', 'x y', '', 3]).length === 0 && trustedOrigins(undefined).length === 0)
check('webOrigins：别的地址只认它自己、乱的不认',JSON.stringify(webOrigins('https://dsh.example.com/x')) === JSON.stringify(['https://dsh.example.com']) && webOrigins('').length === 0 && webOrigins('dsh-app://app').length === 0)
{
  let parents = ['http://127.0.0.1:9999']
  const hp = createHub({ parents: () => parents })
  const p = await hp.open({ kind: 'file', root: site })
  const js = await get(p.origin + '/__dsh_design__/picker.js')
  check('选取脚本：DSH 网页端的源也带上', js.body.startsWith('window.__DSH_DESIGN__={"live":true,"parents":["dsh-app://app","http://127.0.0.1:9999"]}'), js.body.slice(0, 120))
  parents = []
  const updated = await get(p.origin + '/__dsh_design__/picker.js', { headers: { 'If-None-Match': js.headers.etag || '"missing"' } })
  check('选取脚本：父源配置更新后返回新脚本和 ETag', updated.status === 200 && updated.headers.etag !== js.headers.etag && !updated.body.includes('127.0.0.1:9999'))
  hp.closeAll()
}

// ── 出了意外：回 500，异常不往外冒 ──
{
  const hx = createHub({ history: { fileOf: () => { throw new Error('boom') } }, log: () => {} })
  const x = await hx.open({ kind: 'file', root: site })
  const bad = await get(x.origin + '/__dsh_design__/v/1/index.html')
  const ok = await get(x.origin + '/index.html')
  check('处理请求时抛错 → 500，服务器照常', bad.status === 500 && ok.status === 200, `${bad.status} ${ok.status}`)
  hx.closeAll()
}

// ── 开满 8 个：先关没有页面连着的；关掉的 alive() 报 false ──
{
  const he = createHub()
  const dirs = []
  for (let i = 0; i < 9; i++) {
    const d = path.join(tmp, 'e' + i)
    fs.mkdirSync(d)
    fs.writeFileSync(path.join(d, 'index.html'), `<p>${i}</p>`)
    dirs.push(d)
  }
  const first = await he.open({ kind: 'file', root: dirs[0] })
  // 第一个有页面连着（SSE），然后再开 7 个 → 第一个是最久没用的，但连着
  const sseReq = await new Promise((resolve) => {
    const u = new URL(first.origin + '/__dsh_design__/events')
    const req = http.get({ host: u.hostname, port: u.port, path: u.pathname, headers: { host: u.host } }, (res) => res.once('data', () => resolve(req)))
    req.on('error', () => {})
  })
  const opened = [first]
  for (let i = 1; i < 8; i++) { await new Promise((r) => setTimeout(r, 3)); opened.push(await he.open({ kind: 'file', root: dirs[i] })) }
  check('开满 8 个', he.size() === 8)
  await he.open({ kind: 'file', root: dirs[8] })
  check('再开一个：关掉的是没人连着的里面最久没用的，连着的留下', he.size() === 8 && he.alive(first.origin) && !he.alive(opened[1].origin), `${he.alive(first.origin)} ${he.alive(opened[1].origin)}`)
  sseReq.destroy()
  // 被关掉的重开：先试原来的端口，地址不变（右侧栏不用当成换了页面）
  const back = await he.open({ kind: 'file', root: dirs[1] }, { port: Number(new URL(opened[1].origin).port) })
  check('重开时用回原来的端口', back.origin === opened[1].origin, `${back.origin} vs ${opened[1].origin}`)
  const busyPort = Number(new URL(first.origin).port) // 还在用的端口：要不到就换一个，不报错
  he.close(back.key)
  fs.mkdirSync(path.join(tmp, 'e9'))
  const other = await he.open({ kind: 'file', root: path.join(tmp, 'e9') }, { port: busyPort }).catch((e) => ({ error: e.message }))
  check('原来的端口被占了：换一个照常开', other.origin && other.origin !== first.origin, JSON.stringify(other))
  he.closeAll()
  check('关了以后 alive() 都是 false', opened.every((o) => !he.alive(o.origin)))
}
// ── 真浏览器：在右侧栏里改动由右侧栏转告，页面自己不开 SSE（画布上 6 屏就会占满 6 条连接） ──
const bin = findBrowser()
if (!bin) console.log('（没找到 Chrome / Edge，跳过真浏览器那几条）')
else {
  fs.mkdirSync(path.join(tmp, 'relay'))
  fs.writeFileSync(path.join(tmp, 'relay', 'index.html'), '<!doctype html><title>r</title><h1>r</h1>')
  // 导出用：图标在外部的 icons.svg 里（<use href="icons.svg#sq">）
  fs.writeFileSync(path.join(tmp, 'relay', 'icons.svg'), '<svg xmlns="http://www.w3.org/2000/svg"><symbol id="sq" viewBox="0 0 10 10"><rect width="10" height="10" fill="#ff0000"/></symbol></svg>')
  // 连线用：被固定底栏盖住的按钮不报，底栏里的照报
  fs.writeFileSync(path.join(tmp, 'relay', 'bar.html'), '<!doctype html><style>body{margin:0;height:600px}a{display:block}.bar{position:fixed;left:0;right:0;bottom:0;height:50px;background:#fff}</style>'
    + '<a href="b.html" style="height:40px">top</a><a href="c.html" style="position:absolute;top:160px;left:0;width:200px;height:30px">under</a><div class="bar"><a href="d.html" style="height:50px">tab</a></div>')
  // 宽度 0、样式实线的边（Tailwind 的 *{border:0 solid}、图表连线）：导出时不能按默认 3px 画出来
  // 会继承的属性写回默认值（粗体里的 <small> 写 400）：导出时不能跟着父元素变粗。上下两行字一样，量墨色多少
  fs.writeFileSync(path.join(tmp, 'relay', 'weight.html'), '<!doctype html><style>body{margin:0;background:#fff;font:40px/60px sans-serif;color:#000}div{height:60px}b{font-weight:800}b span{font-weight:400}</style><div><b><span>一二三四五六七</span></b></div><div><span>一二三四五六七</span></div>')
  // 一个 <symbol> 用 currentColor，被两个不同颜色的 <use> 复用：导出时各是各的颜色（Astra 第 2 轮）
  fs.writeFileSync(path.join(tmp, 'relay', 'cc.html'), '<!doctype html><style>body{margin:0;background:#fff}svg{display:block;float:left}</style><svg width="0" height="0" fill="none" style="position:absolute"><symbol id="d" viewBox="0 0 10 10"><rect width="10" height="10" fill="currentColor"/></symbol></svg><svg width="40" height="40" style="color:#00aa00"><use href="#d"/></svg><svg width="40" height="40" style="color:#aa00aa"><use href="#d"/></svg>')
  // 普通 SVG：父层 32px 粗体红填充蓝描边，子元素用 CSS 改回黑色无描边、16px 常规 → 导出也得是这样（Sol / Astra 第 3 轮）
  fs.writeFileSync(path.join(tmp, 'relay', 'svgreset.html'), '<!doctype html><style>body{margin:0;background:#fff}svg{display:block;font:700 32px sans-serif;fill:#f00;stroke:#00f;stroke-width:6px}.k{fill:#000;stroke:none}.t{font-size:16px;font-weight:400;fill:#000;stroke:none}</style><svg width="300" height="100"><g class="k"><rect x="4" y="4" width="40" height="40"/></g><text class="t" x="60" y="80">一二三</text></svg>')
  // <use> 直接引用不在 defs 里的普通 <g>、<rect>（Sol 第 4 轮）：一样各是各的颜色
  fs.writeFileSync(path.join(tmp, 'relay', 'cc2.html'), '<!doctype html><style>body{margin:0;background:#fff}svg{display:block;float:left}</style><svg width="0" height="0" fill="none" style="position:absolute"><g id="g"><rect width="40" height="40" fill="currentColor"/></g><rect id="r" width="40" height="40" fill="currentColor"/></svg>'
    + ['#00aa00', '#aa00aa'].map((c) => `<svg width="40" height="40" style="color:${c}"><use href="#g"/></svg>`).join('') + ['#00aa00', '#aa00aa'].map((c) => `<svg width="40" height="40" style="color:${c}"><use href="#r"/></svg>`).join(''))
  // 被 <use> 复用的 SVG 里写相对字号（Sol 第 9 轮）：<g font-size="50%"> 在各处 <use> 按那里的字号算，导出不能写死成定义处算出来的值。
  // 定义处 32px → 16px，<use> 处 64px → 32px：量 <use> 那份字的宽度。复用图形里用 CSS 改回默认值的，和 0.19.1 一样不管（见 picker.js walk）
  fs.writeFileSync(path.join(tmp, 'relay', 'ccreset.html'), '<!doctype html><style>body{margin:0;background:#fff}svg{display:block}</style>'
    + '<svg width="300" height="100" font-size="32"><defs><g id="kg" font-size="50%"><text x="10" y="70">一二三四</text></g></defs></svg><svg width="300" height="100" font-size="64"><use href="#kg"/></svg>')
  // 复用的图形里 currentColor 和写死的黑色混用（Astra / Sol 第 6 轮）：底色跟着各处 <use> 的颜色，中间的黑点照样黑。
  // symbol 和被直接引用的普通 <g> 各一个（复用图形里用 CSS 写死成默认黑色的，和 0.19.1 一样不管，见 picker.js styleText）
  fs.writeFileSync(path.join(tmp, 'relay', 'ccmix.html'), '<!doctype html><style>body{margin:0;background:#fff}svg{display:block;float:left}</style><svg width="0" height="0" fill="none" style="position:absolute">'
    + '<symbol id="m" viewBox="0 0 40 40"><rect width="40" height="40" fill="currentColor"/><rect x="15" y="15" width="10" height="10" fill="#000"/></symbol>'
    + '<g id="n"><rect width="40" height="40" fill="currentColor"/><rect x="15" y="15" width="10" height="10" fill="#000"/></g></svg>'
    + [['m', '#00aa00'], ['m', '#aa00aa'], ['n', '#00aa00'], ['n', '#aa00aa']].map(([id, c]) => `<svg width="40" height="40" style="color:${c}"><use href="#${id}"/></svg>`).join(''))
  // 导出时被 <use> 引用的图形正在变色（Sol 第 7 轮）：导出不能把过渡打断、跳到终点。页面自己数 transitioncancel，问到了报给外层
  fs.writeFileSync(path.join(tmp, 'relay', 'ccanim.html'), '<!doctype html><style>body{margin:0;background:#fff}svg{display:block;float:left}.t{fill:#f00;transition:fill 4000ms linear}.t.go{fill:#00f}</style>'
    + '<svg width="40" height="40"><g id="tg"><rect class="t" width="40" height="40"/></g></svg><svg width="40" height="40"><use href="#tg"/></svg>'
    + '<script>let n = 0; addEventListener("transitioncancel", () => n++, true); addEventListener("message", (e) => { const d = e.data || {}; const t = document.querySelector(".t"); if (d.go) t.classList.add("go"); if (d.ask) parent.postMessage({ dshDesign: 1, type: "anim:" + n + ":" + getComputedStyle(t).fill }, "*") })</script>')
  fs.writeFileSync(path.join(tmp, 'relay', 'zero.html'), '<!doctype html><style>*,::before,::after{border:0 solid #f00}body{margin:0;background:#fff}.a{position:relative;width:200px;height:100px}.a::after{content:"";position:absolute;left:100px;top:0;width:60px;height:60px;border-bottom-width:4px}</style><div class="a"></div>')
  fs.writeFileSync(path.join(tmp, 'relay', 'icon.html'), '<!doctype html><style>body{margin:0;background:#fff}</style><svg width="40" height="40"><use href="icons.svg#sq"/></svg>')
  let preview = ''
  // 假的 DSH：嵌预览，收到 hello 回 init（relay=1 是新版右侧栏；relay=0 是老版，不说 relay）
  const outer = http.createServer((req, res) => {
    const relay = req.url.includes('relay=1')
    res.writeHead(200, { 'content-type': 'text/html' })
    const src = preview + (new URL(req.url, 'http://x').searchParams.get('page') || 'index.html')
    res.end(`<!doctype html><iframe id="f" src="${src}" width="300" height="200"></iframe><script>
      window.got = []
      addEventListener('message', (e) => {
        const d = e.data || {}
        if (d.dshDesign !== 1) return
        window.got.push(d.type)
        if (d.type === 'hello') e.source.postMessage({ dshDesign: 1, type: 'init', relay: ${relay} }, '*')
        if (d.type === 'ready') e.source.postMessage({ dshDesign: 1, type: 'reveal' }, '*')
        if (d.type === 'captured') window.cap = d
        if (d.links) window.links = d.links.map((l) => l.path)
      })
      window.capture = () => document.getElementById('f').contentWindow.postMessage({ dshDesign: 1, type: 'capture', id: 1, scale: 1 }, '*')
      window.files = () => document.getElementById('f').contentWindow.postMessage({ dshDesign: 1, type: 'files', file: '', files: [] }, '*')
    </script>`)
  })
  await new Promise((r) => outer.listen(0, '127.0.0.1', r))
  const outerOrigin = `http://127.0.0.1:${outer.address().port}`
  const hr = createHub({ parents: () => [outerOrigin] })
  const er = await hr.open({ kind: 'file', root: path.join(tmp, 'relay') })
  preview = er.origin + '/'
  const b = createBrowser({ bin })
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  try {
    const on = await b.withPage({ url: outerOrigin + '/?relay=1', w: 600, h: 400 }, async (page) => {
      await wait(3800)
      const n = hr.listeners()
      await page.eval('window.files()')
      await wait(400)
      return { n, got: await page.eval('window.got') }
    })
    check('右侧栏转告：页面没开改动通知（过了 3 秒也没开）', on.n === 0, JSON.stringify(on))
    check('右侧栏转告：转来的改动页面照常回 changed', on.got.includes('hello') && on.got.includes('changed'), JSON.stringify(on.got))
    const old = await b.withPage({ url: outerOrigin + '/?relay=0', w: 600, h: 400 }, async () => { await wait(3800); return hr.listeners() })
    check('老版右侧栏（不说 relay）：3 秒后页面自己开改动通知', old === 1, String(old))
    const lk = await b.withPage({ url: outerOrigin + '/?relay=1&page=bar.html', w: 600, h: 400 }, async (page) => {
      for (let i = 0; i < 40 && !(await page.eval('!!window.links')); i++) await wait(150)
      await wait(300)
      return page.eval('window.links')
    })
    check('连线：被固定底栏盖住的按钮不报（看不见），底栏里的照报', JSON.stringify(lk) === '["/b.html","/d.html"]', JSON.stringify(lk))
    const px = await b.withPage({ url: outerOrigin + '/?relay=1&page=icon.html', w: 600, h: 400 }, async (page) => {
      await wait(1200)
      await page.eval('window.capture()')
      for (let i = 0; i < 40 && !(await page.eval('!!window.cap')); i++) await wait(150)
      return page.eval(`(async () => {
        const c = window.cap
        if (!c || !c.png) return { error: c && c.error }
        const im = await createImageBitmap(c.png)
        const cv = document.createElement('canvas')
        cv.width = im.width; cv.height = im.height
        const g = cv.getContext('2d')
        g.drawImage(im, 0, 0)
        return { px: [...g.getImageData(20, 20, 1, 1).data].slice(0, 3) }
      })()`)
    })
    check('导出：外部 icons.svg 里的图标画进图里', px.px && px.px[0] > 200 && px.px[1] < 60 && px.px[2] < 60, JSON.stringify(px))
    const zb = await b.withPage({ url: outerOrigin + '/?relay=1&page=zero.html', w: 600, h: 400 }, async (page) => {
      await wait(1200)
      await page.eval('window.cap = null; window.capture()')
      for (let i = 0; i < 40 && !(await page.eval('!!window.cap')); i++) await wait(150)
      return page.eval(`(async () => {
        const c = window.cap
        if (!c || !c.png) return { error: c && c.error }
        const im = await createImageBitmap(c.png)
        const cv = document.createElement('canvas')
        cv.width = im.width; cv.height = im.height
        const g = cv.getContext('2d')
        g.drawImage(im, 0, 0)
        const at = (x, y) => [...g.getImageData(x, y, 1, 1).data].slice(0, 3)
        return { edge: at(1, 50), top: at(130, 1), side: at(101, 30), bottom: at(130, 62) }
      })()`)
    })
    const red = (p) => p && p[0] > 200 && p[1] < 60 && p[2] < 60
    const sr = await b.withPage({ url: outerOrigin + '/?relay=1&page=svgreset.html', w: 600, h: 400 }, async (page) => {
      await wait(1200)
      await page.eval('window.cap = null; window.capture()')
      for (let i = 0; i < 40 && !(await page.eval('!!window.cap')); i++) await wait(150)
      return page.eval(`(async () => {
        const c = window.cap
        if (!c || !c.png) return { error: c && c.error }
        const im = await createImageBitmap(c.png)
        const cv = document.createElement('canvas')
        cv.width = im.width; cv.height = im.height
        const g = cv.getContext('2d')
        g.drawImage(im, 0, 0)
        const at = (x, y) => [...g.getImageData(x, y, 1, 1).data].slice(0, 3)
        const dark = (x, y, w, h) => { const d = g.getImageData(x, y, w, h).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] < 128 && d[i + 2] < 128) n++; return n }
        return { rect: at(24, 24), edge: at(3, 24), text: dark(58, 60, 54, 24), past: dark(118, 40, 120, 50) }
      })()`)
    })
    check('导出：普通 SVG 里用 CSS 改回默认的填充、描边、字号、字重照样生效', sr.rect && sr.rect.every((v) => v < 60) && sr.edge && sr.edge.every((v) => v > 200) && sr.text > 20 && sr.past === 0, JSON.stringify(sr))
    const cr = await b.withPage({ url: outerOrigin + '/?relay=1&page=ccreset.html', w: 600, h: 400 }, async (page) => {
      await wait(1200)
      await page.eval('window.cap = null; window.capture()')
      for (let i = 0; i < 40 && !(await page.eval('!!window.cap')); i++) await wait(150)
      return page.eval(`(async () => {
        const c = window.cap
        if (!c || !c.png) return { error: c && c.error }
        const im = await createImageBitmap(c.png)
        const cv = document.createElement('canvas')
        cv.width = im.width; cv.height = im.height
        const g = cv.getContext('2d')
        g.drawImage(im, 0, 0)
        const at = (x, y) => [...g.getImageData(x, y, 1, 1).data].slice(0, 3)
        const dark = (x, y, w, h) => { const d = g.getImageData(x, y, w, h).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] < 128 && d[i + 2] < 128) n++; return n }
        return { text: dark(10, 140, 100, 40), past: dark(110, 140, 120, 40) }
      })()`)
    })
    check('导出：被 <use> 复用的 SVG 里的相对字号按 <use> 处算（定义处 16px、<use> 处 32px）', cr.text > 20 && cr.past > 20, JSON.stringify(cr))
    const mix = await b.withPage({ url: outerOrigin + '/?relay=1&page=ccmix.html', w: 600, h: 400 }, async (page) => {
      await wait(1200)
      await page.eval('window.cap = null; window.capture()')
      for (let i = 0; i < 40 && !(await page.eval('!!window.cap')); i++) await wait(150)
      return page.eval(`(async () => {
        const c = window.cap
        if (!c || !c.png) return { error: c && c.error }
        const im = await createImageBitmap(c.png)
        const cv = document.createElement('canvas')
        cv.width = im.width; cv.height = im.height
        const g = cv.getContext('2d')
        g.drawImage(im, 0, 0)
        const at = (x, y) => [...g.getImageData(x, y, 1, 1).data].slice(0, 3)
        return [20, 60, 100, 140].map((x) => ({ base: at(x, 5), dot: at(x, 20), sheets: document.adoptedStyleSheets.length }))
      })()`)
    })
    const anim = await b.withPage({ url: outerOrigin + '/?relay=1&page=ccanim.html', w: 600, h: 400 }, async (page) => {
      await wait(1200)
      await page.eval(`document.getElementById('f').contentWindow.postMessage({ go: 1 }, '*')`)
      await wait(400)
      await page.eval('window.cap = null; window.capture()')
      for (let i = 0; i < 40 && !(await page.eval('!!window.cap')); i++) await wait(150)
      await page.eval(`document.getElementById('f').contentWindow.postMessage({ ask: 1 }, '*')`)
      await wait(300)
      return page.eval(`({ ok: !!(window.cap && window.cap.png), said: window.got.filter((t) => t.startsWith('anim:')) })`)
    })
    const cc = await b.withPage({ url: outerOrigin + '/?relay=1&page=cc.html', w: 600, h: 400 }, async (page) => {
      await wait(1200)
      await page.eval('window.cap = null; window.capture()')
      for (let i = 0; i < 40 && !(await page.eval('!!window.cap')); i++) await wait(150)
      return page.eval(`(async () => {
        const c = window.cap
        if (!c || !c.png) return { error: c && c.error }
        const im = await createImageBitmap(c.png)
        const cv = document.createElement('canvas')
        cv.width = im.width; cv.height = im.height
        const g = cv.getContext('2d')
        g.drawImage(im, 0, 0)
        const at = (x, y) => [...g.getImageData(x, y, 1, 1).data].slice(0, 3)
        return { a: at(20, 20), b: at(60, 20) }
      })()`)
    })
    const cc2 = await b.withPage({ url: outerOrigin + '/?relay=1&page=cc2.html', w: 600, h: 400 }, async (page) => {
      await wait(1200)
      await page.eval('window.cap = null; window.capture()')
      for (let i = 0; i < 40 && !(await page.eval('!!window.cap')); i++) await wait(150)
      return page.eval(`(async () => {
        const c = window.cap
        if (!c || !c.png) return { error: c && c.error }
        const im = await createImageBitmap(c.png)
        const cv = document.createElement('canvas')
        cv.width = im.width; cv.height = im.height
        const g = cv.getContext('2d')
        g.drawImage(im, 0, 0)
        return [20, 60, 100, 140].map((x) => [...g.getImageData(x, 20, 1, 1).data].slice(0, 3))
      })()`)
    })
    const green = (p) => p && p[1] > 140 && p[0] < 60
    const purple = (p) => p && p[0] > 140 && p[2] > 140 && p[1] < 60
    check('导出：复用的图形里 currentColor 和写死的黑色混用 → 底色各是各的、黑点照样黑', Array.isArray(mix) && green(mix[0].base) && purple(mix[1].base) && green(mix[2].base) && purple(mix[3].base) && mix.every((m) => m.dot.every((v) => v < 40) && m.sheets === 0), JSON.stringify(mix))
    check('导出：被 <use> 引用的图形正在变色时导出，过渡不被打断、不跳到终点', anim.ok && anim.said.length === 1 && anim.said[0].startsWith('anim:0:') && anim.said[0] !== 'anim:0:rgb(0, 0, 255)', JSON.stringify(anim))
    check('导出：<use> 直接引用普通 <g>、<rect>（currentColor），两处不同颜色 → 各是各的颜色', Array.isArray(cc2) && green(cc2[0]) && purple(cc2[1]) && green(cc2[2]) && purple(cc2[3]), JSON.stringify(cc2))
    check('导出：一个 symbol 用 currentColor、两处 use 不同颜色 → 各是各的颜色', cc.a && cc.a[1] > 140 && cc.a[0] < 60 && cc.b && cc.b[0] > 140 && cc.b[2] > 140 && cc.b[1] < 60, JSON.stringify(cc))
    const ink = await b.withPage({ url: outerOrigin + '/?relay=1&page=weight.html', w: 600, h: 400 }, async (page) => {
      await wait(1200)
      await page.eval('window.cap = null; window.capture()')
      for (let i = 0; i < 40 && !(await page.eval('!!window.cap')); i++) await wait(150)
      return page.eval(`(async () => {
        const c = window.cap
        if (!c || !c.png) return { error: c && c.error }
        const im = await createImageBitmap(c.png)
        const cv = document.createElement('canvas')
        cv.width = im.width; cv.height = im.height
        const g = cv.getContext('2d')
        g.drawImage(im, 0, 0)
        const dark = (y) => { const d = g.getImageData(0, y, 300, 60).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] < 128) n++; return n }
        return { bold: dark(0), plain: dark(60) }
      })()`)
    })
    check('导出：粗体里写回正常字重的字不跟着变粗', ink.plain > 0 && Math.abs(ink.bold - ink.plain) / ink.plain < 0.08, JSON.stringify(ink))
    check('导出：border:0 solid 的边不画出来（元素和伪元素），只画写了宽度的那条', zb.edge && !red(zb.edge) && !red(zb.top) && !red(zb.side) && red(zb.bottom), JSON.stringify(zb))
  } finally {
    b.stop()
    hr.closeAll()
    outer.close()
  }
}

fs.rmSync(tmp, { recursive: true, force: true })
// ── 边写边看：草稿一边写一边吐 ──
{
  const { createDrafts, createJsonStringDecoder } = await import('../lib/draft.js')
  const { draftInjector } = await import('../lib/serve.js')
  const dec = createJsonStringDecoder()
  const got = ['<p>你好\\', 'n', '世界 \\u4e', '2d \\"q\\"', ' \\ud83d', '\\ude00', '!"}', 'more'].map((x) => dec.push(x))
  check('JSON 字符串流式还原：转义被切在两块中间、\\u 被切开、表情两半分开来都对，收尾引号后不再吐', got.join('') === '<p>你好\n世界 中 "q" 😀!' && dec.done && got[4] === ' ' && got[7] === '', JSON.stringify(got))
  const TAG = '<script src="/__dsh_design__/draft.js"></script>'
  const a = draftInjector(TAG)
  const a1 = [a.push('  <!do'), a.push('ctype html><p>'), a.push('x')]
  check('草稿脚本插在 doctype 后面（doctype 被切成两块也认）', a1[0] === '' && a1[1] === '  <!doctype html>' + TAG + '<p>' && a1[2] === 'x' && a.flush() === '', JSON.stringify(a1))
  const b = draftInjector(TAG)
  check('没写 doctype → 插在最前面', b.push('<p>hi') === TAG + '<p>hi')
  const c = draftInjector(TAG)
  check('一直只有空白就写完了 → 收尾时补上', c.push('\n') === '' && c.flush() === TAG + '\n')
  const cm = draftInjector(TAG)
  const cm1 = [cm.push('<!-- a > b '), cm.push('-->\n<!DOC'), cm.push('TYPE html><p>')]
  check('开头先有注释（注释里还有 >、被切开）→ 跳过注释，照样插在 doctype 后面', cm1[0] === '' && cm1[1] === '' && cm1[2] === '<!-- a > b -->\n<!DOCTYPE html>' + TAG + '<p>', JSON.stringify(cm1))
  const lg = draftInjector(TAG)
  const longCm = '<!--' + 'a'.repeat(4100)
  const lg1 = [lg.push(longCm), lg.push('-'), lg.push('->\n<!doctype html><p>'), lg.push('x')]
  const lgAll = lg1.join('') + lg.flush()
  check('开头一段超长注释（超过攒的上限）→ 注释先吐出去，脚本照样插在 doctype 后面', lg1[0].length > 4000 && lgAll === longCm + '-->\n<!doctype html>' + TAG + '<p>x', JSON.stringify(lg1.map((x) => x.length)))
  const lu = draftInjector(TAG)
  const luAll = lu.push('<!--' + 'b'.repeat(5000)) + lu.flush()
  check('超长注释写到最后都没收尾 → 收尾时补上 -->，脚本放在后面（照样会跑）', luAll === '<!--' + 'b'.repeat(5000) + '-->' + TAG)
  const l2 = draftInjector(TAG)
  const l2All = l2.push('<!--' + 'c'.repeat(5000)) + l2.push('-->\n<!-- second') + l2.flush()
  check('超长注释收了尾、又开了一段没收尾就写完了 → 补的 --> 收的是第二段，脚本在注释外面', l2All === '<!--' + 'c'.repeat(5000) + '-->\n<!-- second-->' + TAG, l2All.slice(-80))
  const cn = draftInjector(TAG)
  check('注释后面没有 doctype → 插在注释后面', cn.push('<!-- x --><html>') === '<!-- x -->' + TAG + '<html>')

  const drafts = createDrafts()
  const hd = createHub({ drafts })
  const dsite = path.join(tmp, 'dsite')
  fs.mkdirSync(dsite, { recursive: true })
  fs.writeFileSync(path.join(dsite, 'tokens.css'), ':root{--brand:#c2410c}')
  const { origin: dor } = await hd.open({ kind: 'file', root: dsite })
  const abs = path.join(dsite, '新 页.html')
  drafts.begin(abs)
  drafts.push(abs, '<!doctype html><html><head><link rel="stylesheet" href="tokens.css">')
  const chunks = []
  const t0 = Date.now()
  const streamed = new Promise((resolve, reject) => {
    const u = new URL(`${dor}/${encodeURIComponent('新 页.html')}?__ddp_draft=1`)
    const req = http.request({ host: u.hostname, port: u.port, path: u.pathname + u.search, headers: { host: u.host } }, (res) => {
      res.setEncoding('utf8')
      res.on('data', (d) => chunks.push({ at: Date.now() - t0, d }))
      res.on('end', () => resolve(res))
    })
    req.on('error', reject)
    req.end()
  })
  await new Promise((r) => setTimeout(r, 150))
  drafts.push(abs, '</head><body><h1>巷口')
  await new Promise((r) => setTimeout(r, 150))
  drafts.push(abs, '面馆</h1>')
  drafts.end(abs)
  const res = await streamed
  const body = chunks.map((x) => x.d).join('')
  check('草稿地址：先吐已经写到的（插上草稿脚本），之后来一截吐一截，写完收尾', res.statusCode === 200 && /text\/html/.test(res.headers['content-type']) && body === '<!doctype html>' + TAG + '<html><head><link rel="stylesheet" href="tokens.css"></head><body><h1>巷口面馆</h1>', JSON.stringify(body))
  check('草稿地址：真的是边写边到（第一块在写完之前就到了）', chunks.length >= 2 && chunks[0].at < 120, JSON.stringify(chunks.map((x) => x.at)))
  check('草稿地址：不缓存', /no-store/.test(res.headers['cache-control'] || ''))
  const done2 = await get(`${dor}/${encodeURIComponent('新 页.html')}?__ddp_draft=1`)
  check('草稿写完了再来拿 → 一次给全', done2.status === 200 && done2.body.endsWith('<h1>巷口面馆</h1>'))
  check('没在写的文件 → 404', (await get(`${dor}/nope.html?__ddp_draft=1`)).status === 404)
  check('草稿地址跳不出根目录', [403, 404].includes((await get(`${dor}/..%2F..%2Fsecret.html?__ddp_draft=1`)).status))
  fs.writeFileSync(path.join(dsite, 'done.html'), '<!doctype html><p>真文件</p>')
  const real = await get(`${dor}/done.html?__ddp_draft=9`)
  check('草稿已经收走了（写完了）→ 给真文件', real.status === 200 && real.body.includes('真文件') && real.body.includes('picker.js'), real.body.slice(0, 80))
  const js = await get(`${dor}/__dsh_design__/draft.js`)
  check('草稿脚本：JS 类型、里面是跟着往下滚和三只鼠标', js.status === 200 && /javascript/.test(js.headers['content-type']) && js.body.includes('__ddpDraft') && js.body.includes('dshDraft'))
  check('草稿页里还能拿到同目录的样式（相对地址照常走）', (await get(`${dor}/tokens.css`)).body.includes('--brand'))
  // 正文先到的草稿挂在设计文件夹里一个临时名字上（文件不存在）：照样给
  const prov = path.join(dsite, '__ddp_draft_1__.html')
  drafts.begin(prov)
  drafts.push(prov, '<!doctype html><p>正文先到')
  drafts.end(prov)
  const pv = await get(`${dor}/__ddp_draft_1__.html?__ddp_draft=2`)
  check('临时名字上的草稿 → 照样给（插上草稿脚本）', pv.status === 200 && pv.body.includes('正文先到') && pv.body.includes('draft.js'), pv.body.slice(0, 80))
  // 整页一下子到：一截截放出来（几秒放完），<head> 里的样式一口气给
  const lump = path.join(dsite, 'lump.html')
  const head = '<!doctype html><html><head><style>' + 'b{color:red}'.repeat(400) + '</style></head><body>'
  const bodyText = '<p>一段字</p>'.repeat(600)
  const lumpId = drafts.begin(lump)
  drafts.push(lump, head + bodyText + '</body></html>')
  drafts.end(lump)
  const lc = []
  const lt0 = Date.now()
  await new Promise((resolve, reject) => {
    const u = new URL(`${dor}/lump.html?__ddp_draft=${lumpId}`)
    http.request({ host: u.hostname, port: u.port, path: u.pathname + u.search, headers: { host: u.host } }, (res) => {
      res.setEncoding('utf8')
      res.on('data', (d) => lc.push({ at: Date.now() - lt0, d }))
      res.on('end', resolve)
    }).on('error', reject).end()
  })
  const lbody = lc.map((x) => x.d).join('')
  const span = lc[lc.length - 1].at - lc[0].at
  check('整页一下子到 → 一截截放（好几截、拉开一两秒以上），拼起来一字不差', lc.length >= 10 && span >= 1500 && span < 9000 && lbody === head.replace('<!doctype html>', '<!doctype html>' + TAG) + bodyText + '</body></html>', JSON.stringify({ n: lc.length, span }))
  check('整页一下子到 → <head> 里的样式和 <body> 开头头一截就全给了（看不见的不用等）', lc[0].d.includes('<body>') && lc[0].d.length < head.length + TAG.length + 400, String(lc[0].d.length))
  // 没写 <head> / <body> 的整页（合法 HTML）→ 也一截截放，不闪现
  const bare = path.join(dsite, 'bare.html')
  const bareId = drafts.begin(bare)
  const bareText = '<!doctype html><meta charset="utf-8"><main>' + '无头'.repeat(1500) + '</main>'
  drafts.push(bare, bareText)
  drafts.end(bare)
  drafts.get(bare).lump = true
  const bc = []
  const bt0 = Date.now()
  await new Promise((resolve, reject) => {
    const u = new URL(`${dor}/bare.html?__ddp_draft=${bareId}`)
    http.request({ host: u.hostname, port: u.port, path: u.pathname + u.search, headers: { host: u.host } }, (res) => {
      res.setEncoding('utf8')
      res.on('data', (d) => bc.push({ at: Date.now() - bt0, d }))
      res.on('end', resolve)
    }).on('error', reject).end()
  })
  check('没写 <body> 的整页一下子到 → 照样一截截放，拼起来一字不差', bc.length >= 10 && bc[bc.length - 1].at - bc[0].at >= 1500 && bc.map((x) => x.d).join('') === bareText.replace('<!doctype html>', '<!doctype html>' + TAG), JSON.stringify({ n: bc.length }))
  // 开着看的时候整页才一块到、紧跟着写完 → 慢放；流到一半来了一大块（还没写完）→ 照样马上给
  const live2 = path.join(dsite, 'live2.html')
  const live2Id = drafts.begin(live2)
  drafts.push(live2, '<!doctype html><html><head></head><body>')
  const lc2 = []
  let l2End = 0
  const l2done = new Promise((resolve, reject) => {
    const u = new URL(`${dor}/live2.html?__ddp_draft=${live2Id}`)
    http.request({ host: u.hostname, port: u.port, path: u.pathname + u.search, headers: { host: u.host } }, (res) => {
      res.setEncoding('utf8')
      res.on('data', (d) => lc2.push({ at: Date.now(), d }))
      res.on('end', () => { l2End = Date.now(); resolve() })
    }).on('error', reject).end()
  })
  await new Promise((r) => setTimeout(r, 80))
  const bigMid = '<p>中途一大块</p>'.repeat(200)
  const tMid = Date.now()
  drafts.push(live2, bigMid)
  await new Promise((r) => setTimeout(r, 120))
  const gotMid = lc2.filter((x) => x.at >= tMid).map((x) => x.d).join('')
  check('流到一半来了一大块（还没写完）→ 马上整块给，不慢放', gotMid.includes(bigMid), String(gotMid.length))
  const tail = '<p>最后整段</p>'.repeat(400)
  const tLump = Date.now()
  drafts.push(live2, tail)
  drafts.end(live2)
  await l2done
  check('开着看时最后一大块到了紧跟着就写完（整页憋到最后给）→ 慢放（拉开一两秒）', l2End - tLump >= 1500 && lc2.map((x) => x.d).join('').endsWith(tail), String(l2End - tLump))
  // 一点点流得很快（每 20ms 来 300 字 ≈ 每秒 1.5 万字）：来多少吐多少，写完时不落在后头
  const fast = path.join(dsite, 'fast.html')
  const fastId = drafts.begin(fast)
  drafts.push(fast, '<!doctype html><html><head></head><body>' + '<p>早就写好的</p>'.repeat(300))
  const fc = []
  const ft0 = Date.now()
  let fEnd = 0
  const fdone = new Promise((resolve, reject) => {
    const u = new URL(`${dor}/fast.html?__ddp_draft=${fastId}`)
    http.request({ host: u.hostname, port: u.port, path: u.pathname + u.search, headers: { host: u.host } }, (res) => {
      res.setEncoding('utf8')
      res.on('data', (d) => fc.push(d))
      res.on('end', () => { fEnd = Date.now(); resolve() })
    }).on('error', reject).end()
  })
  await new Promise((r) => setTimeout(r, 60))
  for (let i = 0; i < 40; i++) {
    drafts.push(fast, `<p>${String(i).padStart(2, '0')}${'字'.repeat(290)}</p>`)
    await new Promise((r) => setTimeout(r, 20))
  }
  const fPushed = Date.now()
  drafts.end(fast)
  await fdone
  check('右侧栏中途才来看（前面已经写了一大段、还在写）→ 写到的一口气先给，不慢放', fc.slice(0, 2).join('').includes('<p>早就写好的</p>'.repeat(300)), JSON.stringify(fc.slice(0, 3).map((x) => x.length)))
  check('一点点流得很快 → 不排队、写完马上收尾（不落后）', fEnd - fPushed < 200 && fc.join('').includes('39' + '字'.repeat(290)), JSON.stringify({ lag: fEnd - fPushed, took: fEnd - ft0 }))
  // 一路流着写完的（拉开一两秒）→ 不算整段到的；右侧栏换了个框事后再看（第一屏落地时等待卡片换成单屏）→ 一口气给，不再放一遍
  check('整段一下子到的草稿记着 lump', drafts.get(lump).lump === true)
  const slow = path.join(dsite, 'slow.html')
  const slowId = drafts.begin(slow)
  drafts.push(slow, '<!doctype html><html><head></head><body>')
  for (let i = 0; i < 18; i++) {
    drafts.push(slow, `<p>${'慢'.repeat(200)}</p>`)
    await new Promise((r) => setTimeout(r, 100))
  }
  drafts.end(slow)
  check('一路流着写完的草稿不算 lump', drafts.get(slow).lump === false)
  const sc = []
  const st0 = Date.now()
  let sEnd = 0
  await new Promise((resolve, reject) => {
    const u = new URL(`${dor}/slow.html?__ddp_draft=${slowId}`)
    http.request({ host: u.hostname, port: u.port, path: u.pathname + u.search, headers: { host: u.host } }, (res) => {
      res.setEncoding('utf8')
      res.on('data', (d) => sc.push(d))
      res.on('end', () => { sEnd = Date.now(); resolve() })
    }).on('error', reject).end()
  })
  check('一路流着写完的、事后再来看 → 一口气给完，不慢放', sEnd - st0 < 300 && sc.join('').split('慢'.repeat(200)).length === 19, JSON.stringify({ took: sEnd - st0, n: sc.length }))
  // 地址里的编号对不上（同一个文件又开始重写了，旧框子还拿着旧编号）→ 不给新的那份草稿
  const again = path.join(dsite, 'again.html')
  const ag1 = drafts.begin(again)
  drafts.push(again, '<!doctype html><p>第一份</p>')
  const ag2 = drafts.begin(again)
  drafts.push(again, '<!doctype html><p>第二份</p>')
  const oldFrame = await get(`${dor}/again.html?__ddp_draft=${ag1}`)
  check('编号对不上的旧草稿地址 → 不给正在写的新一份（文件还没落地 → 404）', oldFrame.status === 404 && !oldFrame.body.includes('第二份'), String(oldFrame.status))
  drafts.end(again)
  check('编号对得上 → 给', (await get(`${dor}/again.html?__ddp_draft=${ag2}`)).body.includes('第二份'))
  // 文件还不存在时也不许出根目录（Windows 下 ..\ 也算）
  const nf = resolveInRoot(dsite, '/../outside/new.html')
  check('还没落地的文件：../ 也被夹回根目录里', !!nf && nf.real === null && nf.abs === path.join(dsite, 'outside', 'new.html'), JSON.stringify(nf))
  if (path.sep === '\\') {
    const w = resolveInRoot(dsite, '/..\\..\\other\\x.html')
    check('Windows：..\\ 绕不出根目录（被夹回根目录里）', !!w && w.abs === path.join(dsite, 'other', 'x.html'), JSON.stringify(w))
  }
  hd.closeAll()
}

// 边写边看的第一屏：目录还没建就先开了预览服务器 → 目录建好、再 open 一次时补上监听，之后改文件照样通知
{
  const seen = []
  const hw = createHub({ onChange: (key, file) => seen.push(file) })
  const later = path.join(tmp, 'later-dir')
  await hw.open({ kind: 'file', root: later })
  fs.mkdirSync(later, { recursive: true })
  fs.writeFileSync(path.join(later, 'index.html'), '<p>1</p>')
  await hw.open({ kind: 'file', root: later })
  await new Promise((r) => setTimeout(r, 100))
  fs.writeFileSync(path.join(later, 'index.html'), '<p>2</p>')
  await new Promise((r) => setTimeout(r, 600))
  check('目录后建的：再 open 时补上监听，改文件有通知', seen.some((f) => f.endsWith('index.html')), JSON.stringify(seen))
  hw.closeAll()
}

// Wave 2B：单文件设计 A.html 在同一目录改名成 B.html、在作品库里重新定位（designId 不变）→ 复用的预览服务器马上认 B.html
{
  const { createLibrary } = await import('../lib/works.js')
  const { identifyTarget } = await import('../lib/design-scope.js')
  const folder = fs.realpathSync(fs.mkdtempSync(path.join(tmp, 'rename-')))
  const a = path.join(folder, 'A.html')
  const b = path.join(folder, 'B.html')
  fs.writeFileSync(a, '<!doctype html><p>单文件设计</p>')
  const library = createLibrary({ dir: path.join(tmp, 'rename-lib') })
  library.sync({ s: { target: { kind: 'file', root: folder, file: a, scope: 'file', designId: 'file-rename' }, source: 'user', at: Date.now() } })
  const hr = createHub()
  try {
    const first = identifyTarget(library.resolveTarget({ kind: 'file', root: folder, file: a }), { known: 'file-rename' })
    const p1 = await hr.open(first)
    const before = await get(`${p1.origin}/A.html`)
    fs.renameSync(a, b)
    const moved = library.move(a, b)
    const second = identifyTarget(library.resolveTarget({ kind: 'file', root: folder, file: b }), { known: moved.designId })
    const p2 = await hr.open(second)
    const after = await get(`${p2.origin}/B.html`)
    const old = await get(`${p2.origin}/A.html`)
    check('单文件改名 + 重新定位：designId 不变、同一个预览服务器复用', moved.designId === 'file-rename' && second.designId === first.designId && p2.key === p1.key && p2.origin === p1.origin && hr.size() === 1, JSON.stringify({ moved, p1, p2 }))
    check('单文件改名 + 重新定位：新名字 B.html 马上 200（不再 404 not in design）', before.status === 200 && after.status === 200 && after.body.includes('单文件设计'), `${before.status} ${after.status} ${after.body.slice(0, 80)}`)
    check('单文件改名 + 重新定位：旧名字 A.html 不再算这份设计里的', old.status === 404, String(old.status))
  } finally { hr.closeAll() }
}

// Wave 2B：同一目录的几份设计各开一个服务器（key 不同、watchKey 相同）→ 关掉一个不报「不再监听」，最后一个关了才报，报的是目录 key
{
  const watched = []
  const unwatched = []
  const hm = createHub({ onWatch: (k) => watched.push(k), onUnwatch: (k) => unwatched.push(k) })
  const folder = fs.realpathSync(fs.mkdtempSync(path.join(tmp, 'shared-')))
  fs.writeFileSync(path.join(folder, 'one.html'), '<p>1</p>')
  fs.writeFileSync(path.join(folder, 'two.html'), '<p>2</p>')
  try {
    const one = await hm.open({ kind: 'file', root: folder, file: path.join(folder, 'one.html'), scope: 'file', designId: 'file-one' })
    const two = await hm.open({ kind: 'file', root: folder, file: path.join(folder, 'two.html'), scope: 'file', designId: 'file-two' })
    const dirKey = `file:${folder}`
    check('同目录两份设计：两个服务器、都按目录 key 报开始监听', one.key !== two.key && watched.length === 2 && watched.every((k) => k === dirKey), JSON.stringify(watched))
    hm.close(one.key)
    check('同目录两份设计：关掉一个，另一个还在听 → 不报不再监听', unwatched.length === 0, JSON.stringify(unwatched))
    hm.close(two.key)
    check('同目录两份设计：最后一个关了 → 按目录 key（不是带 |designId 的）报一次不再监听', unwatched.length === 1 && unwatched[0] === dirKey, JSON.stringify(unwatched))
  } finally { hm.closeAll() }
}

// HTML 净化缓存：重复请求复用已净化结果（免重复读盘），但每次响应仍发全新 nonce；改动文件立刻失效
{
  const folder = fs.realpathSync(fs.mkdtempSync(path.join(tmp, 'htmlcache-')))
  const page = path.join(folder, 'card.html')
  fs.writeFileSync(page, '<!doctype html><html><head><meta http-equiv="refresh" content="0;url=https://evil.test"></head><body><h1>卡面</h1></body></html>')
  const hc = createHub({ strict: { html: () => true, root: () => true } })
  try {
    const s = await hc.open({ kind: 'file', root: folder })
    const r1 = await get(s.origin + '/card.html')
    const n1 = /nonce-([A-Za-z0-9+/=]+)/.exec(r1.headers['content-security-policy'] || '')?.[1]
    const origRead = fs.readFile
    let reads = 0
    fs.readFile = (p, ...args) => {
      if (String(p) === page) reads++
      return origRead(p, ...args)
    }
    let r2
    try { r2 = await get(s.origin + '/card.html') } finally { fs.readFile = origRead }
    const n2 = /nonce-([A-Za-z0-9+/=]+)/.exec(r2.headers['content-security-policy'] || '')?.[1]
    fs.writeFileSync(page, '<!doctype html><html><body><h1>改后卡面</h1></body></html>')
    const r3 = await get(s.origin + '/card.html')
    check('HTML 净化缓存：二次请求免读盘且仍换新 nonce，改文件后立刻读新内容',
      reads === 0 && !!n1 && !!n2 && n1 !== n2 && r2.headers['cache-control'] === 'no-store' && r2.body.includes('data-dsh-off-http-equiv=') && r3.body.includes('改后卡面'),
      JSON.stringify({ reads, n1, n2, r3Has: r3.body.includes('改后卡面') }))
  } finally { hc.closeAll() }
}

console.log(`\n${pass} 通过，${fail} 失败`)
process.exit(fail ? 1 : 0)
