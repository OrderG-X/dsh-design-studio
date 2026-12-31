/**
 * 无头浏览器：check_design / look_design 在电脑上另开一个看不见的 Chrome（或 Edge、Chromium、Brave），
 * 按指定尺寸打开预览页面，量问题、截真实像素的图。和右侧栏开没开、用户在看哪一屏、画布怎么摆都无关。
 *
 * 用 --remote-debugging-pipe 和它说话（不开端口，别的程序连不进来）；临时用户目录，用完删掉；
 * 闲置一会儿自己关，插件停用时一起关。找不到浏览器 → available() 是 false，调用的地方退回右侧栏量。
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn, execFile, execFileSync } from 'node:child_process'
import { seedScript } from './dev-login.js'

const IDLE_MS = 30000 // 闲置多久关掉（#21：原来 90 秒，活动监视器里 Chrome Helper 挂太久；再开一次约 1 秒）
const CALL_MS = 30000 // 一条指令最多等多久
const CLOSE_MS = 600 // 让浏览器自己关，最多等多久再强杀
const LOAD_MS = 15000 // 页面载入最多等多久（到点照样往下走：有个图一直载不完也能量）
const MAX_PAGES = 3 // 同时开几个页面
const QUIET_GAP = 300 // 开发服务器的页面：接口、画面多久没动静算好了
const QUIET_LONG = 5000 // 一条请求挂这么久还没回：当长轮询，不等它
const QUIET_MAX = 8000 // 等接口最多等多久
const QUIET_DOM = 4000 // 数据到了以后，等画面停下来最多等多久
const QUIET_MASK = 4000 // 「加载中」的白层、转圈、骨架屏最多等多久（后台页面常在数据到了一两秒后才收）
const MASKS = '.el-loading-mask,.ant-spin-spinning,.ant-skeleton-active,.arco-spin-loading,.n-spin-body,.ivu-spin-fix,.van-loading,.el-skeleton,.v-skeleton-loader,.MuiSkeleton-root,.MuiCircularProgress-indeterminate,[aria-busy="true"]'
const MAX_PSEUDO = 1500 // 伪元素最多问几个宿主的框（多了只问靠后的：底栏一般写在最后）

const PATH_BINS = {
  darwin: ['google-chrome', 'chromium', 'chromium-browser', 'microsoft-edge', 'brave-browser', 'brave', 'vivaldi', 'chrome'],
  linux: ['google-chrome', 'google-chrome-stable', 'google-chrome-beta', 'chromium', 'chromium-browser', 'microsoft-edge', 'microsoft-edge-stable', 'brave-browser', 'brave', 'vivaldi', 'vivaldi-stable'],
  win32: ['chrome.exe', 'msedge.exe', 'chromium.exe', 'brave.exe', 'vivaldi.exe'],
}

function isAbsFor(p, platform) {
  return platform === 'win32' ? /^[A-Za-z]:[\\/]|^\\\\/.test(p) : p.startsWith('/')
}

/** 校验并规范化浏览器可执行文件路径（macOS 支持直接填 .app 包路径，支持 ~/ 开头） */
export function resolveBrowserPath(raw, { platform = process.platform, home = os.homedir(), exists, stat = fs.statSync, access = fs.accessSync, readFile = fs.readFileSync } = {}) {
  let s = String(raw || '').trim()
  if (!s || s.length > 1024 || s.includes('\0')) return null
  if (s.startsWith('~/') || (platform === 'win32' && s.startsWith('~\\'))) s = home + s.slice(1)
  const customExists = typeof exists === 'function'
  const checkFile = (p) => {
    try {
      if (customExists) return !!exists(p)
      if (!stat(p).isFile()) return false
      if (platform !== 'win32') access(p, fs.constants.X_OK)
      return true
    } catch { return false }
  }
  const clean = platform === 'win32' ? s.replace(/[\\/]+$/, '') : s.replace(/\/+$/, '')
  if (!clean) return null
  if (platform === 'win32' && /\.lnk$/i.test(clean)) return null
  if (!customExists && !isAbsFor(clean, platform)) return null
  if (platform === 'darwin' && /\.app$/i.test(clean)) {
    const candidates = []
    const plistPath = path.posix.join(clean, 'Contents', 'Info.plist')
    const executable = /<key>\s*CFBundleExecutable\s*<\/key>\s*<string>\s*([^<\r\n]+?)\s*<\/string>/i
    let m
    try {
      m = executable.exec(readFile(plistPath, 'utf8'))
      if (!m) m = executable.exec(execFileSync('plutil', ['-convert', 'xml1', '-o', '-', plistPath], { timeout: 2000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }))
    } catch { /* 读不到 Info.plist 就退回按包名猜 */ }
    if (m?.[1] && !/[\\/]/.test(m[1]) && !/^\.{1,2}$/.test(m[1])) candidates.push(path.posix.join(clean, 'Contents', 'MacOS', m[1]))
    const base = path.posix.basename(clean, path.posix.extname(clean))
    if (base) candidates.push(path.posix.join(clean, 'Contents', 'MacOS', base))
    for (const c of candidates) if (checkFile(c)) return c
    return null
  }
  return checkFile(clean) ? clean : null
}

/** 探测 Chromium 系浏览器及来源：自定义配置 > 环境变量 > 固定安装目录 > PATH */
export function detectBrowser({ custom = '', env = process.env, platform = process.platform, exists, home = os.homedir(), stat, access, readFile } = {}) {
  const opts = { platform, home, exists, ...(stat ? { stat } : {}), ...(access ? { access } : {}), ...(readFile ? { readFile } : {}) }
  let invalidCustom = false
  const customStr = String(custom || '').trim()
  if (customStr) {
    const hit = resolveBrowserPath(customStr, opts)
    if (hit) return { bin: hit, source: 'custom', invalidCustom: false }
    invalidCustom = true
  }
  for (const p of [env.DSH_DESIGN_BROWSER, env.CHROME_BIN]) {
    if (!p) continue
    const hit = resolveBrowserPath(p, opts)
    if (hit) return { bin: hit, source: 'env', invalidCustom }
  }
  const roots = [env.PROGRAMFILES, env['PROGRAMFILES(X86)'], env.LOCALAPPDATA].filter(Boolean)
  const mac = (app, bin) => [`/Applications/${app}.app/Contents/MacOS/${bin}`, `${home}/Applications/${app}.app/Contents/MacOS/${bin}`]
  const list = {
    darwin: [
      ...mac('Google Chrome', 'Google Chrome'),
      ...mac('Microsoft Edge', 'Microsoft Edge'),
      ...mac('Chromium', 'Chromium'),
      ...mac('Brave Browser', 'Brave Browser'),
      ...mac('Vivaldi', 'Vivaldi'),
      ...mac('Arc', 'Arc'),
      ...mac('Google Chrome Canary', 'Google Chrome Canary'),
    ],
    win32: roots.flatMap((d) => [
      `${d}\\Google\\Chrome\\Application\\chrome.exe`,
      `${d}\\Microsoft\\Edge\\Application\\msedge.exe`,
      `${d}\\Chromium\\Application\\chrome.exe`,
      `${d}\\BraveSoftware\\Brave-Browser\\Application\\brave.exe`,
      `${d}\\Vivaldi\\Application\\vivaldi.exe`,
    ]),
    linux: [
      '/usr/bin/google-chrome',
      '/usr/bin/google-chrome-stable',
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser',
      '/snap/bin/chromium',
      '/usr/bin/microsoft-edge',
      '/usr/bin/brave-browser',
      '/usr/bin/vivaldi',
    ],
  }
  for (const p of list[platform] || []) {
    const hit = resolveBrowserPath(p, opts)
    if (hit) return { bin: hit, source: 'known', invalidCustom }
  }
  const pathEnv = String(env.PATH || env.Path || '')
  if (pathEnv) {
    const sep = platform === 'win32' ? ';' : ':'
    const join = platform === 'win32' ? path.win32.join : path.posix.join
    const bins = PATH_BINS[platform] || []
    const seen = new Set()
    for (const rawDir of pathEnv.split(sep)) {
      const dir = rawDir.trim().replace(/^"(.*)"$/, '$1')
      if (!dir || seen.has(dir)) continue
      seen.add(dir)
      for (const name of bins) {
        const hit = resolveBrowserPath(join(dir, name), opts)
        if (hit) return { bin: hit, source: 'path', invalidCustom }
      }
    }
  }
  return { bin: null, source: 'none', invalidCustom }
}

/** 这台电脑上的 Chromium 系浏览器；自定义配置 / DSH_DESIGN_BROWSER / CHROME_BIN / 系统路径 / PATH */
export function findBrowser(opts = {}) {
  return detectBrowser(opts).bin
}

/** CDP 管道上的消息：JSON 后面跟一个 \0。一块数据里可能有半条、也可能有好几条 */
export function frameReader(onMsg) {
  let buf = Buffer.alloc(0)
  return (chunk) => {
    buf = buf.length ? Buffer.concat([buf, chunk]) : chunk
    let i
    while ((i = buf.indexOf(0)) >= 0) {
      const text = buf.subarray(0, i).toString('utf8')
      buf = buf.subarray(i + 1)
      let msg
      try { msg = JSON.parse(text) } catch { continue }
      onMsg(msg)
    }
  }
}

const PREFIX = 'dsh-design-browser-'
const STALE_MS = 3600 * 1000 // 一小时没动过的临时用户目录：上回没删掉的（DSH 被强退、插件进程直接退出）
let swept = false

function browserError(code, cause) {
  return Object.assign(new Error(cause instanceof Error ? cause.message : cause, { cause }), { code })
}

/** 清掉以前留下的临时用户目录（每个进程只扫一次；正在用的浏览器闲置 30 秒就关，不会一小时不动） */
function sweep(dir = os.tmpdir(), now = Date.now()) {
  if (swept) return
  swept = true
  let names = []
  try { names = fs.readdirSync(dir) } catch { return }
  for (const n of names) {
    if (!n.startsWith(PREFIX)) continue
    const p = path.join(dir, n)
    try { if (now - fs.statSync(p).mtimeMs > STALE_MS) fs.rmSync(p, { recursive: true, force: true }) } catch { /* 下次再说 */ }
  }
}

const wordsOf = (x) => x.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z]+/).filter(Boolean)
const READ_VERB = /^(?:count|fetch|find|get|query|search)$/ // 打头就算查数据：getApproveList、queryOrderPage
const LIST_VERB = /^(?:list|load|page|select)$/
const READ_WORD = /^(?:all|autocomplete|count|detail|details|exists|export|filter|history|info|list|logs?|options|page|paging|query|records?|search|select|stat|statistics|stats|suggest|summary|table|tree|treeselect|validate)$/
const GONE = /\b(?:del|delete|remove|destroy|log ?out|log ?off|sign ?out)\b/
const STRONG = /^(?:clear|del|delete|destroy|drop|insert|modify|purge|remove|save|submit|truncate|update|upsert)$/ // 出现就算，不管后面跟的是不是 list
const FORM_VERB = /^(?:add|change|create|edit|new)$/ // GET 多半是取那张表单（若依的弹窗是 GET /user/add，Django 的是 /user/1/change/）
const ASIDE = /^(?:_.*|t|v|ts|time|timestamp|rnd|random|nocache|dialog|popup|modal|layer|iframe|type|mode|from|tab|lang|.*id)$/i // 取表单时常带的：哪一条、防缓存、怎么显示。不算在存的字段
const ACT = /^(?:activate|agree|apply|approve|archive|assign|ban|bind|cancel|change|charge|clean|clone|close|complete|confirm|copy|deactivate|deliver|deploy|disable|dispatch|empty|enable|exec|execute|finish|freeze|grant|import|invite|kick|lock|mark|merge|move|pass|pause|pay|publish|push|put|reboot|recall|receive|recharge|recover|refund|refuse|register|reject|rename|reopen|resend|reset|restart|restore|resume|revoke|run|send|set|settle|ship|start|stop|switch|sync|toggle|transfer|trigger|unarchive|unban|unbind|unfreeze|unlock|unpublish|upload|withdraw|write)$/
const TAIL = /^(?:count|detail|details|history|list|logs?|page|paging|query|records?|search|stat|statistics|stats|tree)$/ // 动作后面跟着这些：看的是记录（refundList、sendLogs）
const ACTS = ['action', 'act', 'do', 'op', 'cmd', 'method', '_method', 'm', 'a', 'r', 's', 'route']
/**
 * 替模型点开弹窗时用：这个请求会不会改用户的数据。
 * POST：看得出是查数据的才放（后台查列表也常用 POST），拿不准的算会改。
 * GET：照规矩只取数据，网址上写着动作的才算（老后台的删除、发货常是一个链接）；整页跳走的不归这儿管，见 page.guard
 */
export function writes({ url, method = 'GET', postData = '', headers = {} }, type = '') {
  const how = String(method).toUpperCase()
  if (how === 'OPTIONS' || how === 'HEAD') return false
  let u
  try { u = new URL(url) } catch { return how !== 'GET' }
  if (!/^https?:$/.test(u.protocol)) return false
  const segs = u.pathname.split('/').map(wordsOf).filter((x) => x.length).reverse() // 编号那一段不算
  const last = segs[0] || [], prev = segs[1] || []
  const asks = READ_VERB.test(last[0] || '') && !last.includes('and')
  const does = (x) => x.length > 0 && !READ_VERB.test(x[0]) && (GONE.test(x.join(' ')) || STRONG.test(x[0]) || (ACT.test(x[0]) && !(x.length === 1 && FORM_VERB.test(x[0])) && !(x.length > 1 && TAIL.test(x.at(-1)))))
  const named = (q) => ACTS.flatMap((k) => q.getAll(k)).map((v) => wordsOf(v.split('/').filter((x) => /[a-z]/i.test(x)).at(-1) || '')) // index.php?r=order/ship
  if (how === 'GET') {
    if (/\.(?:m?[jt]sx?|css|s[ac]ss|less|vue|svelte|map|png|jpe?g|gif|svg|webp|avif|ico|woff2?|ttf)$/i.test(u.pathname)) return false // 开发服务器的源码、素材
    if (named(u.searchParams).some(does)) return true
    if (asks) return false
    if (does(last) || GONE.test(prev.join(' '))) return true
    return FORM_VERB.test(last[0] || '') && [...u.searchParams.keys()].filter((k) => !ASIDE.test(k)).length > 1 // 带着好几个字段：是在存，不是取表单
  }
  if (how !== 'POST' || Object.keys(headers).some((k) => /method-override/i.test(k))) return true
  if (/graphql|\bgql\b/i.test(u.pathname)) {
    let text = ''
    try { const j = JSON.parse(postData || ''); text = (Array.isArray(j) ? j : [j]).map((x) => String((x && x.query) || '')).join('\n') } catch { /* 认不出：当会改 */ }
    return !text || /\bmutation\b/.test(text)
  }
  let form = []
  try { if (!/^\s*[{[]/.test(postData)) form = named(new URLSearchParams(postData)) } catch { /* 不是表单 */ }
  if ([...named(u.searchParams), ...form].some((x) => does(x) || FORM_VERB.test(x[0] || ''))) return true
  if (type === 'Document') return ![last, prev].some((x) => x.some((w) => /^(?:search|query|filter)$/.test(w))) // 整页提交的表单：只放搜索
  if (asks) return false
  if ([...last, ...prev].some((x) => STRONG.test(x)) || does(last)) return true
  return !(LIST_VERB.test(last[0] || '') || READ_WORD.test(last.at(-1) || '') || /^(?:search|query|filter|list)$/.test(prev.join(' ')))
}

export function createBrowser(opts = {}) {
  const { log = () => {}, idleMs = IDLE_MS, launch = spawn, platform = process.platform, env = process.env, exists, home = os.homedir() } = opts
  const fixedBin = Object.prototype.hasOwnProperty.call(opts, 'bin')
  let curCustom = String(opts.custom || '').trim()
  const probe = (c = curCustom) => detectBrowser({ custom: c, env, platform, exists, home })
  const init = fixedBin ? { bin: opts.bin || null, source: opts.bin ? 'custom' : 'none', invalidCustom: false } : probe(curCustom)
  let bin = init.bin
  let source = init.source
  let invalidCustom = init.invalidCustom
  let proc = null
  let version = ''
  let starting = null
  let closing = null // 正在等浏览器自己退出
  let dir = ''
  let seq = 0
  let open = 0
  let pageBin = null // 当前一批页面预留的可执行文件
  let idle = null
  let dead = false // destroy() 之后：不再开浏览器，排队的、新来的都直接失败
  let pipeError = null
  const pending = new Map() // 指令 id → { resolve, reject, timer }
  const waiters = new Set() // 等事件的：{ method, sessionId, done, fail? }
  const sessions = new Map() // 页面会话，在处理 attach 回包时登记，避免漏掉紧接着的断开事件
  const queue = [] // 等空位开页面的
  // 几个页面同时截图偶尔会截花（整张变成一小块重复铺满）：截图一个一个来，截前先把那页切到前台（后台标签页可能还没出新画面）
  let shooting = Promise.resolve()

  const fail = (err, sid) => {
    for (const [id, p] of pending) if (!sid || p.sessionId === sid) {
      pending.delete(id)
      clearTimeout(p.timer)
      p.reject(err)
    }
    for (const w of waiters) if (!sid || w.sessionId === sid) {
      waiters.delete(w)
      w.fail?.(err)
    }
    for (const [id, session] of sessions) if (!sid || id === sid) {
      sessions.delete(id)
      session.error = err
      session.reject?.(err)
    }
  }

  const onMsg = (msg) => {
    if (msg.id) {
      const p = pending.get(msg.id)
      if (!p) return
      pending.delete(msg.id)
      clearTimeout(p.timer)
      if (msg.error) p.reject(new Error(msg.error.message || 'cdp error'))
      else {
        if (p.session && msg.result?.sessionId) sessions.set(msg.result.sessionId, p.session)
        p.resolve(msg.result || {})
      }
      return
    }
    if (msg.method === 'Target.detachedFromTarget' && msg.params && msg.params.sessionId) {
      fail(browserError('browser-transport', 'target detached'), msg.params.sessionId)
    }
    for (const w of [...waiters]) if (w.method === msg.method && (!w.sessionId || w.sessionId === msg.sessionId)) w.done(msg.params || {})
  }

  function call(method, params = {}, sessionId, timeoutMs = CALL_MS, session) {
    if (!proc || pipeError) return Promise.reject(pipeError || browserError('browser-transport', 'browser not running'))
    return new Promise((resolve, reject) => {
      const id = ++seq
      const timer = setTimeout(() => { if (pending.delete(id)) reject(new Error(`${method} timeout`)) }, timeoutMs)
      pending.set(id, { resolve, reject, timer, sessionId, session })
      const writeFailed = (e) => {
        if (!e || !pending.delete(id)) return
        clearTimeout(timer)
        reject(browserError('browser-transport', e))
      }
      try { proc.stdio[3].write(`${JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })}\0`, writeFailed) } catch (e) { writeFailed(e) }
    })
  }

  /** 等一个事件（到点就当等到了，返回 null） */
  function once(method, sessionId, ms) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => w.done(null), ms)
      const w = {
        method, sessionId,
        done: v => { clearTimeout(timer); waiters.delete(w); resolve(v) },
        fail: err => { clearTimeout(timer); reject(err) },
      }
      waiters.add(w)
    })
  }

  /** 一直听某个事件（不像 once 只等一次）；返回取消的函数 */
  function listen(method, sessionId, fn) {
    const w = { method, sessionId, done: (v) => { if (v) fn(v) } }
    waiters.add(w)
    return () => waiters.delete(w)
  }

  // 宿主进程退出时浏览器来不及报「退出了」：那时同步删掉临时目录
  let onHostExit = null
  function cleanup(err = browserError('browser-transport', 'browser exited')) {
    if (onHostExit) { process.removeListener('exit', onHostExit); onHostExit = null }
    proc = null
    pipeError = null
    version = ''
    fail(err)
    const d = dir
    dir = ''
    // 自己建的临时用户目录：浏览器退了马上删（Windows 上进程刚退时文件可能还占着，隔一会儿再试，最多三次；
    // 还删不掉的，下次开浏览器时按时间清掉）
    if (d) {
      let tries = 0
      const rm = () => {
        try { fs.rmSync(d, { recursive: true, force: true }) } catch (e) {
          if (++tries < 4) setTimeout(rm, 2000).unref?.()
          else log(new Error(`临时目录删不掉，留在 ${d}：${e && e.message}`))
        }
      }
      rm()
    }
  }

  async function start() {
    if (closing) await closing // 上一个还在关：等它退了再开，别往快关掉的浏览器发命令
    if (dead) throw browserError('browser-transport', 'browser closed')
    if (starting) return starting
    if (proc) return
    if (!pageBin) throw browserError('browser-launch', 'no-browser')
    sweep()
    starting = (async () => {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), PREFIX))
      const d = dir
      onHostExit = () => { try { fs.rmSync(d, { recursive: true, force: true }) } catch { /* 下次开浏览器时按时间清 */ } }
      process.once('exit', onHostExit)
      const args = ['--headless=new', '--remote-debugging-pipe', `--user-data-dir=${dir}`, '--no-first-run', '--no-default-browser-check',
        '--disable-extensions', '--disable-background-networking', '--disable-sync', '--disable-default-apps', '--disable-component-update',
        '--mute-audio', '--hide-scrollbars', '--force-color-profile=srgb',
        ...(platform === 'darwin' ? ['--use-mock-keychain'] : []),
        // Edge 会把网页登记进 Windows 的 Alt+Tab，无头时就多出点不开的卡片（#35）
        ...(platform === 'win32' ? ['--disable-features=msWindowTabManagerPublic'] : []),
        ...(platform === 'linux' && process.getuid && process.getuid() === 0 ? ['--no-sandbox'] : []),
        'about:blank']
      const p = launch(pageBin, args, { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'], windowsHide: true })
      proc = p
      p.on('exit', () => { if (proc === p) cleanup() })
      p.on('error', (e) => { log(e); if (proc === p) cleanup(browserError('browser-transport', e)) })
      const pipeFailed = (e) => {
        if (proc !== p || closing) return
        pipeError = browserError('browser-transport', e)
        fail(pipeError)
        stop()
      }
      p.stdio[4].on('data', frameReader((msg) => { if (proc === p) onMsg(msg) }))
      p.stdio[4].on('error', pipeFailed)
      const pipeClosed = () => pipeFailed(new Error('browser pipe closed'))
      p.stdio[4].on('end', pipeClosed)
      p.stdio[4].on('close', pipeClosed)
      p.stdio[3].on('error', pipeFailed)
      const ver = await call('Browser.getVersion')
      version = String((ver && (ver.product || ver.userAgent)) || '')
    })()
    starting = starting.catch((e) => {
      if (proc) stop()
      else cleanup()
      throw browserError('browser-launch', e)
    }).finally(() => { starting = null })
    return starting
  }

  function stop() {
    clearTimeout(idle)
    const p = proc
    if (!p || closing) return
    // 等它真退出：这段时间来的新任务不能接着用这条快断的管道
    let done
    closing = new Promise((r) => { done = r })
    const kill = setTimeout(() => { try { p.kill('SIGKILL') } catch { /* 已经退了 */ } }, platform === 'win32' ? CLOSE_MS * 5 : CLOSE_MS)
    // Windows 上到点还没自己退：连子进程一起杀（p.kill 在 Windows 上只杀得到主进程）
    const tree = platform === 'win32' ? setTimeout(() => {
      execFile('taskkill', ['/pid', String(p.pid), '/T', '/F'], (err) => {
        if (!err) return
        log(err)
        try { p.kill() } catch { /* 已经退了 */ }
      })
    }, CLOSE_MS * 3) : null
    const closed = () => {
      p.removeListener('exit', closed)
      p.removeListener('close', closed)
      clearTimeout(kill)
      clearTimeout(tree)
      closing = null
      done()
    }
    p.once('exit', closed)
    p.once('close', closed)
    // 先让它自己关（各系统一样）：它自己退才清得干净临时目录；系统临时目录里的 com.google.Chrome.XXXXXX 更是只有它自己删得掉。等一会儿还没退再杀
    try { p.stdio[3].write(`${JSON.stringify({ id: ++seq, method: 'Browser.close' })}\0`); p.stdio[3].end() } catch { /* 已经断了 */ }
  }

  /** 插件停用：关掉浏览器，排队等页面的都失败，之后再也不开 */
  function destroy() {
    dead = true
    for (const next of queue.splice(0)) next()
    stop()
  }

  const touch = (ms = idleMs) => {
    clearTimeout(idle)
    if (!open && proc && !closing && !dead) idle = setTimeout(() => { if (!open) stop() }, ms)
  }

  /**
   * 开发服务器的页面先出骨架、数据后到：盯着接口请求，都回来了、画面也不再变了才算好。
   * 长轮询、热更新的长连接不等：一条请求挂了 QUIET_LONG 还没回就不管它；总共最多等 QUIET_MAX
   */
  async function watchQuiet(c, sessionId) {
    const live = new Map() // requestId → 开始时间
    let last = Date.now()
    let stopped = false
    const end = (q) => { if (live.delete(q.requestId)) last = Date.now() }
    const offs = [
      listen('Network.requestWillBeSent', sessionId, (q) => {
        if (/^(EventSource|WebSocket|Ping|Media|Image|Font)$/.test(String(q.type))) return // 图片、字体有 settle 等
        live.set(q.requestId, Date.now())
        last = Date.now()
      }),
      listen('Network.loadingFinished', sessionId, end),
      listen('Network.loadingFailed', sessionId, end),
    ]
    await c('Network.enable', {}).catch(() => {})
    return {
      stop: () => { stopped = true; for (const off of offs) off() },
      wait: async (page) => {
        const until = Date.now() + QUIET_MAX
        while (!stopped && Date.now() < until) {
          const now = Date.now()
          for (const [id, at] of live) if (now - at > QUIET_LONG) live.delete(id)
          if (!live.size && now - last >= QUIET_GAP) break
          await new Promise((r) => setTimeout(r, 50))
        }
        if (stopped) return
        // 数据到了还要画一下（数字滚动、列表渐显）：DOM 停了再往下走
        await page.eval(`new Promise((r)=>{let t;const done=()=>{o.disconnect();clearTimeout(end);r(1)};const o=new MutationObserver(()=>{clearTimeout(t);t=setTimeout(done,${QUIET_GAP})});const end=setTimeout(done,${QUIET_DOM});o.observe(document,{subtree:true,childList:true,characterData:true});t=setTimeout(done,${QUIET_GAP})})`).catch(() => {})
        // 还蒙着「加载中」：等它收掉再拍，不然字都是灰的，量出来全是对比度不够
        await page.eval(`new Promise((r)=>{const end=Date.now()+${QUIET_MASK};(function w(){const on=[...document.querySelectorAll(${JSON.stringify(MASKS)})].some((e)=>{const b=e.getBoundingClientRect();return b.width>0&&b.height>0&&(typeof e.checkVisibility!=='function'||e.checkVisibility({opacityProperty:true,visibilityProperty:true}))});if(!on||Date.now()>end)r(on);else setTimeout(w,100)})()})`).catch(() => {})
      },
    }
  }

  /**
   * 开一个 w×h 的页面载入 url，fn(page) 里量 / 截图，完了关掉。
   *   page.eval(表达式)：在页面里算（Promise 会等），返回 JSON 值
   *   page.pseudo()：把伪元素的真实框挂到宿主元素上，体检时用（页面里量不到伪元素）
   *   page.shot({ clip, format })：截视口；clip（{ x, y, width, height }，CSS 像素，按整页坐标 = 视口位置 + 滚动距离）只截那一块 → JPEG Buffer（format: 'png' 无损）
   *   allow(网址)：给了就只让它说行的页面载入（主页面、iframe，连跳转、脚本改地址都算），别的拦下，记在 page.blocked
   *   login：开发服务器页面的登录状态（dev-login.js）：开一个独立的身份放进去，用完就扔，不和别的页面串
   *   dev：开发服务器的页面，数据是接口取回来的 —— 给 page.quiet()，等接口回完、画面不再变了再量 / 截
   *   page.guard()（dev 才有）：从这会儿起，页面发的会改数据的请求都拦下，记在 page.held（「POST /api/…」）；
   *     要整页跳去别的地址的不跟，记在 page.away；也不许下载
   *   page.asked：页面弹过的系统提示框（alert / confirm）问的话
   *   offline：断网渲染（设计库的检查）：所有请求（样式、图片、字体、接口 …）只放行和页面同源的，别的一律拦下，记在 page.blocked
   */
  async function withPage({ url, w, h, scale = 1, dark = false, allow = null, offline = false, linger = idleMs, store = false, login = null, dev = false }, fn) {
    while (!dead && (open >= MAX_PAGES || (open > 0 && pageBin !== bin))) await new Promise((r) => queue.push(r))
    if (dead) throw browserError('browser-transport', 'browser closed')
    if (!open) pageBin = bin
    open++
    if (open < MAX_PAGES) queue.shift()?.()
    clearTimeout(idle)
    let targetId = ''
    let contextId = ''
    let pageProc
    let sessionId
    const session = {}
    let unlisten = null
    let unquiet = null
    const blocked = [], held = [], asked = [], away = []
    let guarded = '' // 开始拦了：这会儿页面的地址
    let unask = null
    try {
      await start()
      pageProc = proc
      if (login) ({ browserContextId: contextId } = await call('Target.createBrowserContext', { disposeOnDetach: true }))
      ;({ targetId } = await call('Target.createTarget', { url: 'about:blank', ...(contextId ? { browserContextId: contextId } : {}) }))
      ;({ sessionId } = await call('Target.attachToTarget', { targetId, flatten: true }, undefined, CALL_MS, session))
      const c = (m, p, ms) => {
        if (session.error) return Promise.reject(session.error)
        return proc === pageProc ? call(m, p, sessionId, ms) : Promise.reject(browserError('browser-transport', 'browser exited'))
      }
      if (allow || offline || dev) {
        let home = ''
        try { home = new URL(url).origin } catch { home = '' }
        // 每个页面请求（包括 302 之后的每一跳）先停下来问一遍，不行就当被拦了；断网渲染时每个子资源也问
        unlisten = listen('Fetch.requestPaused', sessionId, (q) => {
          let ok = false
          const isDoc = q.resourceType === 'Document'
          if (guarded) {
            const at = (() => { try { return new URL(q.request.url) } catch { return null } })()
            // 整页要跳到别的地址（链接、脚本改地址）：不跟过去，只记下来——老后台的「发货」「通过」常就是一个链接，光看网址认不全。
            // 还是这一页（换个参数的标签页）、服务器自己转的，照常
            const leaves = isDoc && q.frameId === targetId && q.request.method === 'GET' && !q.redirectedRequestId && at && at.origin + at.pathname !== guarded
            const bad = writes(q.request, q.resourceType)
            if (leaves || bad) {
              const list = bad ? held : away
              const what = !bad ? at.pathname + at.search : `${q.request.method} ${at ? at.pathname : ''}`
              if (q.resourceType !== 'Ping' && list.length < 5 && !list.includes(what.slice(0, 80))) list.push(what.slice(0, 80))
              // Aborted：整页跳转被拦时留在原来的页面上，不换成浏览器的错误页
              c('Fetch.failRequest', { requestId: q.requestId, errorReason: 'Aborted' }).catch(() => {})
              return
            }
          }
          try {
            const same = (() => { try { return new URL(q.request.url).origin === home } catch { return false } })()
            ok = (!offline || same) && (!isDoc || !allow || !!allow(q.request.url))
          } catch { ok = false }
          if (!ok && blocked.length < 50) blocked.push(q.request.url)
          c(ok ? 'Fetch.continueRequest' : 'Fetch.failRequest', ok ? { requestId: q.requestId } : { requestId: q.requestId, errorReason: 'BlockedByClient' }).catch(() => {})
        })
        if (allow || offline) await c('Fetch.enable', { patterns: offline ? [{ urlPattern: '*', requestStage: 'Request' }] : [{ urlPattern: '*', resourceType: 'Document', requestStage: 'Request' }] })
      }
      // 系统的提示框、确认框（alert / confirm）会把整页卡住：提示的关掉，要确认的一律不确认，记下问的是什么
      unask = listen('Page.javascriptDialogOpening', sessionId, (q) => {
        if (q.type !== 'beforeunload' && asked.length < 3) asked.push({ text: String(q.message || '').replace(/\s+/g, ' ').trim().slice(0, 60), sure: q.type !== 'alert' })
        c('Page.handleJavaScriptDialog', { accept: q.type === 'alert' || q.type === 'beforeunload' }).catch(() => {})
      })
      await c('Page.enable')
      // 告诉页面这是无头浏览器在量 / 截图（设计台的模拟数据只放内存、不存：同一个浏览器里开的几屏互不串，量的都是初始数据）。
      // store：要像真人那样存（测整套演示跨屏保留时）
      if (!store) await c('Page.addScriptToEvaluateOnNewDocument', { source: 'window.__dshHeadless=1' }).catch(() => {})
      if (login) {
        const home = new URL(url).origin
        // 一条一条放：有一条写得不合规矩，别的照样放得进去
        await Promise.all(login.cookies.map((k) => c('Network.setCookie', { url: home + '/', name: k.name, value: k.value, httpOnly: k.httpOnly, ...(/^__(Host|Secure)-/.test(k.name) ? { secure: true } : null) }).catch(() => {})))
        if (login.local.length || login.session.length) await c('Page.addScriptToEvaluateOnNewDocument', { source: seedScript(home, login) })
      }
      const quiet = dev ? await watchQuiet(c, sessionId) : null
      unquiet = quiet && quiet.stop
      // 和右侧栏里一样按桌面方式排版（mobile: false）：页面宽就是 w，不看 <meta viewport>
      await c('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: scale, mobile: false })
      await c('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }, { name: 'prefers-reduced-motion', value: 'reduce' }] })
      // 先订阅再导航，同时接住两边的失败（断开时可能两边都被拒绝）。
      if (session.error) throw session.error
      await Promise.all([
        once('Page.loadEventFired', sessionId, LOAD_MS),
        c('Page.navigate', { url }).then(nav => {
          if (nav.errorText) throw new Error(blocked.length ? `不是允许的地址，没打开：${blocked[0].slice(0, 120)}` : nav.errorText)
        }),
      ])
      if (session.error) throw session.error
      const page = {
        // 换深浅色媒体（prefers-color-scheme），不重开页面：存外框时浅色、深色都在真的媒体环境下量
        media: (dk) => c('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dk ? 'dark' : 'light' }, { name: 'prefers-reduced-motion', value: 'reduce' }] }),
        // 换画幅，不重开页面
        resize: (nw, nh) => c('Emulation.setDeviceMetricsOverride', { width: nw, height: nh, deviceScaleFactor: scale, mobile: false }),
        click: async (x, y) => {
          await c('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
          for (const type of ['mousePressed', 'mouseReleased']) await c('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 })
        },
        // 真的按一下回车（浏览器自己决定要不要提交表单，脚本造的按键不会）
        enter: async () => {
          for (const type of ['keyDown', 'keyUp']) await c('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, ...(type === 'keyDown' ? { text: '\r' } : {}) })
        },
        mouse: (x, y) => c('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }), // 把鼠标挪到页面上某处（测「鼠标停在外框上」用）
        // 截图底色透明（true）/ 恢复默认（false）：单独截某个元素、要带透明度时用
        background: (clear) => c('Emulation.setDefaultBackgroundColorOverride', clear ? { color: { r: 0, g: 0, b: 0, a: 0 } } : {}),
        // 在页面里最后一个子 iframe 里跑一段（沙盒、不透明源的也行：开一个隔离环境，DOM 是同一份）。测 HTML 演示包用
        frameEval: async (expression, opts = {}) => {
          const ms = opts && opts.timeoutMs > 0 ? opts.timeoutMs : CALL_MS
          const { frameTree } = await c('Page.getFrameTree', {}, ms)
          const kids = frameTree.childFrames || []
          const evalOpts = { expression, awaitPromise: true, returnByValue: true, ...(opts && opts.userGesture ? { userGesture: true } : null) }
          let r
          if (kids.length) {
            const { executionContextId } = await c('Page.createIsolatedWorld', { frameId: kids[kids.length - 1].frame.id, worldName: 'ddp-test' }, ms)
            r = await c('Runtime.evaluate', { ...evalOpts, contextId: executionContextId }, ms)
          } else {
            // 沙盒 iframe 在单独的进程里（站点隔离）：是另一个目标，连上去跑
            const { targetInfos } = await call('Target.getTargets', {}, undefined, ms)
            const fr = targetInfos.filter((x) => x.type === 'iframe')
            if (!fr.length) throw new Error('no child frame')
            const { sessionId: fs2 } = await call('Target.attachToTarget', { targetId: fr[fr.length - 1].targetId, flatten: true }, undefined, ms)
            try { r = await call('Runtime.evaluate', evalOpts, fs2, ms) } finally { call('Target.detachFromTarget', { sessionId: fs2 }).catch(() => {}) }
          }
          if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text || 'eval failed')
          return r.result ? r.result.value : undefined
        },
        eval: async (expression) => {
          const r = await c('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
          if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text || 'eval failed')
          return r.result ? r.result.value : undefined
        },
        shot: ({ clip, quality = 82, format = 'jpeg' } = {}) => {
          const job = shooting.then(async () => {
            await c('Page.bringToFront').catch(() => {})
            const r = await c('Page.captureScreenshot', { format, ...(format === 'jpeg' ? { quality } : {}), ...(clip ? { clip: { scale: 1, ...clip }, captureBeyondViewport: true } : {}) })
            return Buffer.from(r.data, 'base64')
          })
          shooting = job.catch(() => {})
          return job
        },
        // 伪元素（::before / ::after）的真实框：页面里的脚本量不到，问浏览器要，挂到宿主元素上（__dshPseudo），
        // 连同当时的滚动位置（__dshPseudoAt）；体检在同一滚动位置时直接用，不再按样式推。返回挂了几个宿主
        pseudo: async () => {
          const { root } = await c('DOM.getDocument', { depth: -1 })
          const hosts = []
          const walk = (n) => {
            const ps = (n.pseudoElements || []).filter((p) => p.pseudoType === 'before' || p.pseudoType === 'after')
            if (ps.length) hosts.push({ id: n.nodeId, ps })
            for (const k of n.children || []) walk(k)
          }
          walk(root)
          const at = await page.eval('scrollX + "," + scrollY')
          const tagged = await Promise.all(hosts.slice(-MAX_PSEUDO).map(async (h) => {
            const boxes = {}
            for (const p of h.ps) {
              try {
                const q = (await c('DOM.getBoxModel', { nodeId: p.nodeId })).model.border
                const xs = [q[0], q[2], q[4], q[6]], ys = [q[1], q[3], q[5], q[7]]
                boxes['::' + p.pseudoType] = { l: Math.min(...xs), t: Math.min(...ys), r: Math.max(...xs), b: Math.max(...ys) }
              } catch { /* 没有框（没排出来） */ }
            }
            try {
              const { object } = await c('DOM.resolveNode', { nodeId: h.id })
              await c('Runtime.callFunctionOn', { objectId: object.objectId, functionDeclaration: 'function (b) { this.__dshPseudo = b }', arguments: [{ value: { ...boxes, at } }] })
              c('Runtime.releaseObject', { objectId: object.objectId }).catch(() => {})
              return 1
            } catch { return 0 }
          }))
          // __dshPseudoAll：全问到了，没挂框的宿主就是伪元素没排出来；没问全时没挂的按样式推
          await page.eval(`window.__dshPseudoAt = ${JSON.stringify(at)}; window.__dshPseudoAll = ${hosts.length <= MAX_PSEUDO}`)
          return tagged.reduce((m, x) => m + x, 0)
        },
        blocked,
        held,
        asked,
        away,
        // 点了以后还是开出来的新窗口（页面里没拦住的）：关掉，回它们的地址
        strays: async () => {
          const { targetInfos } = await call('Target.getTargets')
          const list = targetInfos.filter((x) => x.type === 'page' && x.openerId === targetId)
          await Promise.all(list.map((x) => call('Target.closeTarget', { targetId: x.targetId }).catch(() => {})))
          return list.map((x) => x.url)
        },
        ...(dev ? { guard: async () => {
          guarded = await page.eval('location.origin + location.pathname')
          await call('Browser.setDownloadBehavior', { behavior: 'deny', ...(contextId ? { browserContextId: contextId } : {}) }).catch(() => {})
          await c('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] })
        } } : null),
        // 等接口回完（只给开发服务器的页面）
        ...(quiet ? { quiet: () => quiet.wait(page) } : null),
      }
      // 回调已经在等待别的异步工作时，断开也要立刻放出页面名额。
      return await new Promise((resolve, reject) => {
        session.reject = reject
        Promise.resolve(fn(page)).then(resolve, reject)
      })
    } finally {
      if (unlisten) unlisten()
      unask?.()
      unquiet?.()
      if (sessionId && sessions.get(sessionId) === session) {
        session.reject = null
        fail(browserError('browser-transport', 'target closed'), sessionId)
      }
      if (targetId && proc && proc === pageProc) call('Target.closeTarget', { targetId }).catch(() => {})
      if (contextId && proc && proc === pageProc) call('Target.disposeBrowserContext', { browserContextId: contextId }).catch(() => {})
      open--
      if (!open && pageBin !== bin) stop()
      if (!open || pageBin === bin) queue.shift()?.()
      touch(Math.min(linger, idleMs)) // 后台活（画布缩略图）可以要求早点关
    }
  }

  const info = () => ({
    custom: curCustom,
    bin,
    source,
    available: !!bin,
    invalidCustom,
    version: open && pageBin !== bin ? '' : version,
    envBin: String(env.DSH_DESIGN_BROWSER || env.CHROME_BIN || ''),
  })

  function configure(next) {
    const changed = next.bin !== bin
    bin = next.bin
    source = next.source
    invalidCustom = next.invalidCustom
    if (changed && !open) {
      version = ''
      stop()
    }
    if (changed && open && pageBin === bin && open < MAX_PAGES) queue.shift()?.()
    return info()
  }

  /** 切换自定义浏览器路径：已有页面用完后再关旧进程 */
  function setBin(nextCustom = '') {
    curCustom = String(nextCustom || '').trim()
    return configure(probe())
  }

  /** 重新探测可用浏览器（装完浏览器或修改环境后可直接生效） */
  function refresh() {
    if (fixedBin) return info()
    return configure(probe())
  }

  /** 验证给定路径（或当前自动探测到的路径）能否正常拉起无头 CDP 会话 */
  async function testBin(candidate = '') {
    const raw = String(candidate || '').trim()
    const target = raw
      ? resolveBrowserPath(raw, { platform, exists })
      : (fixedBin ? bin : probe('').bin)
    if (!target) {
      return { ok: false, bin: null, error: raw ? '路径不存在或不可执行（macOS 可直接填 .app 路径）' : '未探测到可用浏览器' }
    }
    const tester = createBrowser({ bin: target, idleMs: 500, launch, platform })
    let timer
    try {
      const ver = await Promise.race([
        tester.withPage({ url: 'about:blank', w: 320, h: 240 }, async () => tester.info().version || 'Chromium'),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(browserError('browser-launch', '连接浏览器超时（8s）')), 8000)
          timer.unref?.()
        }),
      ])
      return { ok: true, bin: target, version: String(ver || 'Chromium') }
    } catch (e) {
      return { ok: false, bin: target, error: String((e && e.message) || e) }
    } finally {
      clearTimeout(timer)
      tester.destroy()
    }
  }

  return {
    available: () => !!bin,
    bin: () => bin,
    info,
    setBin,
    refresh,
    testBin,
    withPage,
    stop,
    destroy,
    running: () => !!proc,
  }
}
