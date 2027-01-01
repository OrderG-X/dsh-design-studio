/**
 * 手机上看：在局域网开一个入口，手机扫二维码就能打开正在设计的页面（手机和电脑连同一个 Wi-Fi）。
 *
 *   - 默认不开；右侧栏点了才开，30 分钟没人看自动关，也能随时关
 *   - 只监听本机在局域网里的那个地址（不是 0.0.0.0），Host 也得是它
 *   - 链接带口令 ?k=<随机 128 位>：手机第一次打开时换成 Cookie（只在这个端口用），之后的图片、样式靠 Cookie；
 *     口令不对、没有 Cookie 的一律 403。关掉再开换新口令，旧链接作废
 *   - 转发到开链接时那份设计的预览服务器（127.0.0.1）；这个会话换了设计就撤销链接。路径和 WebSocket 照常转发
 *   - HTML 里补上 viewport（没写的话手机会按电脑宽度缩小显示），再插一段小脚本：电脑上换了一屏，手机跟着跳
 */

import crypto from 'node:crypto'
import http from 'node:http'
import net from 'node:net'
import os from 'node:os'

export const PHONE = '/__dsh_phone__/'
const IDLE_MS = 30 * 60 * 1000
const MAX_HTML = 8 * 1024 * 1024

/** 本机在局域网里的 IPv4：优先私有网段（192.168 / 10 / 172.16–31），Wi-Fi / 有线网卡在前；没有给 '' */
export function lanAddress(ifaces = os.networkInterfaces()) {
  const cands = []
  for (const [name, list] of Object.entries(ifaces || {})) {
    for (const a of list || []) {
      const v4 = a.family === 'IPv4' || a.family === 4
      if (!v4 || a.internal || /^169\.254\./.test(a.address)) continue
      const priv = /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address)
      const virtual = /^(utun|bridge|vmnet|vbox|docker|veth|tailscale|zt|llw|awdl|anpi|ap\d)/i.test(name)
      cands.push({ ip: a.address, score: (priv ? 0 : 10) + (virtual ? 5 : 0) + (/^(en|eth|wlan|wl|Wi-?Fi|以太网)/i.test(name) ? 0 : 1) })
    }
  }
  cands.sort((a, b) => a.score - b.score)
  return cands.length ? cands[0].ip : ''
}

/** 给 HTML 补 viewport、插跟随脚本 */
export function phoneHtml(html, csp = '') {
  let out = html
  if (!/<meta[^>]+name=["']?viewport/i.test(out)) {
    const meta = '<meta name="viewport" content="width=device-width, initial-scale=1">'
    const i = out.search(/<head[^>]*>/i)
    out = i >= 0 ? out.replace(/<head[^>]*>/i, (m) => m + meta) : meta + out
  }
  const directives = String(csp).split(';').map((part) => part.trim().split(/\s+/))
  const sources = ['script-src-elem', 'script-src', 'default-src']
    .map((name) => directives.find(([directive]) => directive.toLowerCase() === name)).find(Boolean) || []
  const nonce = sources.map((source) => /^'nonce-([\w+/-]+=*)'$/i.exec(source)).find(Boolean)?.[1]
  const tag = `<script${nonce ? ` nonce="${nonce}"` : ''} src="${PHONE}follow.js"></script>`
  const j = out.toLowerCase().lastIndexOf('</body>')
  return j >= 0 ? out.slice(0, j) + tag + out.slice(j) : out + tag
}

// 手机页面里的小脚本：电脑上换了一屏就跳过去（同一个入口下的路径）
const FOLLOW_JS = `(() => {
  if (!window.EventSource) return
  const es = new EventSource('${PHONE}events')
  es.addEventListener('goto', (e) => {
    try {
      const p = JSON.parse(e.data).path
      if (typeof p === 'string' && p.startsWith('/') && !p.startsWith('//') && p !== location.pathname + location.search) location.replace(p)
    } catch {}
  })
})()`

const DENIED = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>链接失效了</title>
<style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;font:16px/1.6 -apple-system,system-ui,sans-serif;color:#555;background:#f5f5f7;text-align:center;padding:24px;box-sizing:border-box}b{display:block;color:#111;font-size:18px;margin-bottom:6px}</style>
</head><body><div><b>链接失效了</b>回到电脑上，在「设计工作台」里点手机按钮，重新扫一次二维码。</div></body></html>`

function same(a, b) {
  const x = Buffer.from(String(a || ''))
  const y = Buffer.from(String(b || ''))
  return x.length === y.length && crypto.timingSafeEqual(x, y)
}

function cookieOf(header, name) {
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=')
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim()
  }
  return ''
}

/**
 * @param opts.upstream (session) → 这个会话现在的预览地址（http://127.0.0.1:端口），没有给 ''
 * @param opts.pass     (session) → 预览服务器自己要的 Cookie（独立版每份预览有各自的口令），不要就给 ''。只加在转发里，不给手机
 * @param opts.targetKey (session) → 当前设计的精确身份，没有给 ''
 * @param opts.address  () → 局域网地址（测试可换）
 * @param opts.idleMs   多久没人看自动关
 */
export function createPhone({ upstream, pass = () => '', targetKey, address = () => lanAddress(), log = () => {}, now = Date.now, idleMs = IDLE_MS } = {}) {
  const shares = new Map() // session → share

  function isCurrent(s) {
    return shares.get(s.session) === s && targetKey(s.session) === s.targetKey
  }

  function revokeMoved() {
    for (const s of shares.values()) if (!isCurrent(s)) stop(s.session)
  }

  /** 手机打开的链接：指到电脑上现在这一屏（换了屏就跟着换，二维码按它重新画） */
  function linkOf(s) {
    return `http://${s.ip}:${s.port}${encodePath(s.path)}${s.path.includes('?') ? '&' : '?'}k=${s.token}`
  }

  /** 给右侧栏的状态 */
  function status(session) {
    const s = shares.get(session)
    if (!s) return { on: false }
    if (!isCurrent(s)) { stop(session); return { on: false } }
    if (!s.port) return { on: false }
    s.url = linkOf(s)
    return { on: true, url: s.url, ip: s.ip, port: s.port, seen: s.seen, lastSeen: s.lastSeen }
  }

  /**
   * 打开（已经开着就沿用）。path 是手机先打开哪一页（如 /login.html）。
   * @returns status；没有局域网地址时 { on: false, error: 'no-lan' }
   */
  async function start(session, path = '/') {
    const key = targetKey(session)
    let have = shares.get(session)
    if (have && have.targetKey !== key) { stop(session); have = null }
    if (!key) return { on: false, error: 'no-design' }
    if (have) {
      if (path && path !== have.path) {
        have.path = path
        have.missed = !have.followers.size
      }
      return await have.ready || (isCurrent(have) ? status(session) : { on: false })
    }
    const ip = address()
    if (!ip) return { on: false, error: 'no-lan' }
    const s = {
      session,
      targetKey: key,
      ip,
      token: crypto.randomBytes(16).toString('base64url'),
      path: path || '/',
      port: 0,
      url: '',
      seen: 0,
      lastSeen: 0,
      started: now(),
      followers: new Map(),
      sockets: new Set(),
    }
    s.cookie = 'ddp_phone'
    // 出了意外也不让异常冒出去（DSH 遇到没接住的异常会整个退出）
    const server = http.createServer((req, res) => {
      try { handle(s, req, res) } catch (e) {
        log(e)
        try { if (!res.headersSent) deny(res, 500); else res.destroy() } catch { /* 连接已经没了 */ }
      }
    })
    server.on('upgrade', (req, socket, head) => {
      try { upgrade(s, req, socket, head) } catch (e) { log(e); socket.destroy() }
    })
    server.on('connection', (c) => { s.sockets.add(c); c.on('close', () => s.sockets.delete(c)) })
    server.on('clientError', (_e, c) => c.destroy())
    s.server = server
    shares.set(session, s)
    s.ready = new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, ip, () => {
        server.on('error', log)
        server.off('error', reject)
        resolve()
      })
    }).then(() => {
      if (!isCurrent(s)) {
        if (shares.get(session) === s) stop(session)
        else if (server.listening) server.close()
        return
      }
      s.port = server.address().port
      s.cookie = `ddp_phone_${s.port}` // Cookie 不分端口：带上端口免得几个会话互相顶掉
      s.timer = setInterval(() => {
        if (s.followers.size) s.lastSeen = now() // 手机页面开着（连着跟随通道）就算有人在看
        else if (now() - Math.max(s.started, s.lastSeen) > idleMs) stop(session)
      }, Math.min(60000, idleMs))
      s.timer.unref?.()
    }, (e) => {
      if (shares.get(session) === s) shares.delete(session)
      log(e)
      return { on: false, error: 'listen', message: e.message }
    })
    return await s.ready || (isCurrent(s) ? status(session) : { on: false })
  }

  function stop(session, replySocket) {
    const s = shares.get(session)
    if (!s) return
    shares.delete(session)
    clearInterval(s.timer)
    for (const cleanup of s.followers.values()) cleanup()
    for (const c of s.sockets) if (c !== replySocket) c.destroy()
    if (s.server.listening) s.server.close()
  }

  function stopAll() {
    for (const k of [...shares.keys()]) stop(k)
  }

  /** 电脑上换了一屏：开着的手机跟着跳 */
  function follow(session, path) {
    const s = shares.get(session)
    if (!s || typeof path !== 'string' || !path.startsWith('/') || path.startsWith('//')) return false
    if (!isCurrent(s)) { stop(session); return false }
    s.path = path
    const event = gotoEvent(s.path)
    for (const f of s.followers.keys()) writeEvent(s, f, event)
    s.missed = !s.followers.size // 手机这会儿没连着（还没扫、锁屏、正在换页）：等它连上再补发
    return true
  }

  function gotoEvent(path) {
    return `event: goto\ndata: ${JSON.stringify({ path: encodePath(path) })}\n\n`
  }

  function writeEvent(s, res, event) {
    if (!(res.writableEnded || res.destroyed)) {
      try { res.write(event); return true } catch { res.destroy() }
    }
    s.followers.get(res)?.()
    return false
  }

  // ── 入口 ──────────────────────────────────────────────────────────────────

  function authed(s, req) {
    return same(cookieOf(req.headers.cookie, s.cookie), s.token)
  }

  function handle(s, req, res) {
    if (String(req.headers.host || '').toLowerCase() !== `${s.ip}:${s.port}`) return deny(res)
    if (!isCurrent(s)) {
      res.setHeader('Connection', 'close')
      if (shares.get(s.session) === s) stop(s.session, res.socket)
      return deny(res)
    }
    let url
    try { url = new URL(req.url, 'http://x') } catch { return deny(res) }
    const k = url.searchParams.get('k')
    if (k !== null) {
      if (!same(k, s.token)) return deny(res)
      // 口令换成 Cookie，再跳到不带口令的地址（口令不留在手机的地址栏和历史里）
      url.searchParams.delete('k')
      res.writeHead(302, {
        'Set-Cookie': `${s.cookie}=${s.token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=86400`,
        Location: url.pathname.replace(/^\/+/, '/') + url.search,
        'Cache-Control': 'no-store',
      })
      return res.end()
    }
    if (!authed(s, req)) return deny(res)
    s.lastSeen = now()
    if (url.pathname === PHONE + 'follow.js') {
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' })
      return res.end(FOLLOW_JS)
    }
    if (url.pathname === PHONE + 'events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' })
      const beat = setInterval(() => writeEvent(s, res, ': ping\n\n'), 20000)
      const cleanup = () => { clearInterval(beat); s.followers.delete(res) }
      s.followers.set(res, cleanup)
      res.once('close', cleanup)
      res.on('error', () => { cleanup(); res.destroy() })
      if (!writeEvent(s, res, ': hi\n\n')) return
      // 没连着的时候电脑上换过屏：连上先补发一次现在这一屏（只补错过的，免得手机上自己点链接换页又被拉回去）
      if (s.missed) {
        s.missed = !writeEvent(s, res, gotoEvent(s.path))
      }
      return
    }
    if (url.pathname.startsWith('/__dsh_design__/login')) return deny(res) // 登录状态只收电脑上右侧栏里的（dev-login.js）
    const up = upstreamOf(s)
    if (!up) return deny(res, 503)
    if (/text\/html/.test(String(req.headers.accept || '')) && req.method === 'GET') s.seen++
    proxy(s, up, req, res)
  }

  function deny(res, code = 403) {
    res.writeHead(code, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
    res.end(DENIED)
  }

  function upstreamOf(s) {
    if (!isCurrent(s)) return null
    const origin = String(upstream(s.session) || '')
    const m = /^http:\/\/127\.0\.0\.1:(\d+)$/.exec(origin)
    return m ? { origin, port: Number(m[1]), pass: pass(s.session) } : null
  }

  /** 发往预览服务器的头：Host / Origin / Referer 换成它自己的，口令 Cookie 不往下传 */
  function headersFor(s, up, headers) {
    const out = { ...headers, host: `127.0.0.1:${up.port}` }
    const mine = `http://${s.ip}:${s.port}`
    if (out.origin === mine) out.origin = up.origin
    if (typeof out.referer === 'string' && out.referer.startsWith(mine)) out.referer = up.origin + out.referer.slice(mine.length)
    if (out.cookie) {
      const rest = String(out.cookie).split(';').filter((p) => p.split('=')[0].trim() !== s.cookie).join(';').trim()
      if (rest) out.cookie = rest
      else delete out.cookie
    }
    if (up.pass) out.cookie = out.cookie ? out.cookie + '; ' + up.pass : up.pass
    return out
  }

  function proxy(s, up, req, res) {
    const headers = headersFor(s, up, req.headers)
    const wantsHtml = /text\/html/.test(String(req.headers.accept || ''))
    if (wantsHtml) headers['accept-encoding'] = 'identity'
    let gone = false
    const r = http.request({ host: '127.0.0.1', port: up.port, method: req.method, path: req.url, headers }, (upRes) => {
      const abort = () => res.destroy()
      upRes.on('error', abort)
      upRes.on('aborted', abort)
      const h = { ...upRes.headers }
      if (typeof h.location === 'string' && h.location.startsWith(up.origin)) h.location = h.location.slice(up.origin.length) || '/'
      const isHtml = /text\/html/i.test(String(h['content-type'] || '')) && !h['content-encoding']
      if (!isHtml || req.method === 'HEAD') {
        res.writeHead(upRes.statusCode || 502, h)
        upRes.pipe(res)
        return
      }
      const chunks = []
      let size = 0
      const onData = (c) => {
        size += c.length
        chunks.push(c)
        if (size <= MAX_HTML) return
        // 太大的 HTML：不改了，攒下的连同后面的原样流下去（不截断）
        upRes.off('data', onData)
        upRes.off('end', onEnd)
        res.writeHead(upRes.statusCode || 200, h)
        for (const x of chunks) res.write(x)
        upRes.pipe(res)
      }
      const onEnd = () => {
        if (res.headersSent || res.destroyed) return
        delete h['content-length']
        delete h['transfer-encoding']
        res.writeHead(upRes.statusCode || 200, h)
        res.end(phoneHtml(Buffer.concat(chunks).toString('utf8'), h['content-security-policy']))
      }
      upRes.on('data', onData)
      upRes.on('end', onEnd)
    })
    // 手机断了（关页面、锁屏、换页）：往预览服务器的那条也断，不然 SSE 长连接和它的心跳一直挂着
    res.on('close', () => {
      if (res.writableFinished) return
      gone = true
      r.destroy()
    })
    r.on('error', () => {
      if (gone) return
      if (res.headersSent) res.destroy(); else deny(res, 502)
    })
    req.pipe(r)
  }

  function upgrade(s, req, socket, head) {
    if (!isCurrent(s)) {
      if (shares.get(s.session) === s) stop(s.session)
      return socket.destroy()
    }
    const up = upstreamOf(s)
    if (String(req.headers.host || '').toLowerCase() !== `${s.ip}:${s.port}` || !authed(s, req) || !up) return socket.destroy()
    s.lastSeen = now()
    const conn = net.connect(up.port, '127.0.0.1', () => {
      let raw = `${req.method} ${req.url} HTTP/${req.httpVersion}\r\n`
      for (const [k, v] of Object.entries(headersFor(s, up, req.headers))) for (const one of Array.isArray(v) ? v : [v]) raw += `${k}: ${one}\r\n`
      conn.write(raw + '\r\n')
      if (head && head.length) conn.write(head)
      conn.pipe(socket)
      socket.pipe(conn)
    })
    // 一头断了（含手机入口停掉、预览服务器被关）另一头也关，不留挂着的连接
    const done = () => { conn.destroy(); socket.destroy() }
    conn.on('error', done)
    socket.on('error', done)
    conn.on('close', done)
    socket.on('close', done)
  }

  return { start, stop, stopAll, status, follow, revokeMoved }
}

/**
 * 路径里的中文、空格、& # ? + 这些编码一下（已经编码过的不重复编码）：路径逐段先解开再编码；
 * ? 后面的查询串原样留着，只把空格、中文这类不能直接出现在地址里的字编码
 */
export function encodePath(p) {
  const s = String(p)
  const q = s.indexOf('?')
  const pathname = q >= 0 ? s.slice(0, q) : s
  const search = q >= 0 ? s.slice(q) : ''
  const path = pathname.split('/').map((seg) => {
    let raw = seg
    try { raw = decodeURIComponent(seg) } catch { /* 不是合法的编码：当原文 */ }
    try { return encodeURIComponent(raw) } catch { return encodeURIComponent(seg.replace(/[\uD800-\uDFFF]/g, '')) }
  }).join('/')
  let tail = search
  try { tail = search.replace(/[^\x21-\x7e]+/g, (m) => encodeURIComponent(m)) } catch { tail = '' }
  return path + tail
}
