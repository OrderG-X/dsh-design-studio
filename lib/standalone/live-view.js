/**
 * 动态预览：给每个会话开一个看不见的 Chromium，真跑开发服务器的页面，把画面一帧帧交给画布，
 * 再把画布上的鼠标、键盘、文字送回页面。画布在沙盒里嵌不了本机页面时用它。
 *
 * 和 browser.js 的 withPage 不是一回事：那边为了量和截图，关动画、拦写请求；
 * 这里是用户自己在用，动画、登录、提交、热更新全照原样，所以不共用页面那一套，只共用找浏览器和管道的解析。
 *
 * 只看本机页面：顶层页面不管怎么走到了外面（链接、302、meta 刷新、脚本、前进后退），那一刻起不投屏、
 * 不送输入，自动带回画布打开的那一页。一直被带走就停在空白页上报错。
 *
 * 日志里只写指令名和错误码。按键、文字、网址（带预览令牌）、页面报的错都不写。
 */

import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { findBrowser as systemBrowser, frameReader } from '../browser.js'

const PREFIX = 'dsh-design-live-'
const BINDING = '__dsLiveBridge'
const COMMAND = '__dsLiveCommand'
const CALL_MS = 15_000 // 一条指令最多等多久
const NAV_MS = 8_000 // 开发服务器头一次编译可能很久：等这么久就先返回，画面好了自然会来
const CLOSE_MS = 1_000 // 让浏览器自己关，最多等多久再 SIGTERM
const TERM_MS = 1_500 // SIGTERM 后最多等多久再 SIGKILL
const FRAME_GAP = 50 // 画面最快 20 帧每秒
const SETTLE_MS = 150 // 限过速、又静下来这么久：补一张定格的画面
const PAUSE_MS = 3_000 // 没人取画面多久就先停下，页面照跑
const COMMIT_MS = 1_000 // 页面换好了，等「换到哪了」的事件最多多久
const MAX_BOUNCES = 3 // 连着几次被带去站外就不再载回
const CALM_MS = 30_000 // 这么久没再被带走，就不算连着
const MAX_EVENTS = 200
const MAX_CURSORS = 64
const MAX_EVENT_CHARS = 4 * 1024 * 1024
const MAX_QUEUE_CHARS = 16 * 1024 * 1024
const MAX_TEXT = 100_000
const LOCAL = new Set(['127.0.0.1', 'localhost'])

const ALT = 1, CTRL = 2, META = 4, SHIFT = 8
const MOUSE = new Set(['mousePressed', 'mouseMoved', 'mouseReleased', 'mouseWheel'])
const BUTTONS = { none: 0, left: 1, right: 2, middle: 4, back: 8, forward: 16 }
const KEYS = new Set(['keyDown', 'keyUp', 'rawKeyDown'])
const KEY_CODES = {
  Backspace: 8, Tab: 9, Enter: 13, Shift: 16, Control: 17, Alt: 18, Pause: 19, CapsLock: 20, Escape: 27, ' ': 32,
  PageUp: 33, PageDown: 34, End: 35, Home: 36, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40,
  Insert: 45, Delete: 46, Meta: 91, ContextMenu: 93, Process: 229,
}
const PUNCTUATION = {
  Semicolon: 186, Equal: 187, Comma: 188, Minus: 189, Period: 190, Slash: 191, Backquote: 192,
  BracketLeft: 219, Backslash: 220, BracketRight: 221, Quote: 222,
  NumpadMultiply: 106, NumpadAdd: 107, NumpadSubtract: 109, NumpadDecimal: 110, NumpadDivide: 111,
}
// Mac 上这几个快捷键平时由系统菜单执行，无头浏览器没有菜单，要明说
const MAC_COMMANDS = { KeyA: 'selectAll', KeyC: 'copy', KeyX: 'cut', KeyZ: 'undo' }

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const clamp = (value, low, high) => Math.min(high, Math.max(low, value))
/** 能直接告诉画布的失败：钩子返回 { ok: false, code, message }，不往外抛 */
const failure = (code, message) => Object.assign(new Error(message), { failure: true, code })
const badEvent = () => failure('bad-event', '输入事件不合法')
const offsite = () => failure('offsite-blocked', '页面跳去了本机以外的地址，已拦下')

function localUrl(value) {
  let url
  if (typeof value === 'string') { try { url = new URL(value) } catch { /* 下面一起报 */ } }
  if (url?.protocol !== 'http:' || !LOCAL.has(url.hostname) || url.username || url.password) {
    throw failure('bad-url', '动态预览只能打开本机地址，如 http://127.0.0.1:5173/')
  }
  return url.href
}

function isLocal(value) {
  try { return !!localUrl(value) } catch { return false }
}

/** 没给的用 now 里的 */
function viewport(given, now) {
  const size = (value, fallback, low, high) => clamp(Number(value ?? fallback) || fallback, low, high)
  return {
    width: Math.round(size(given.width, now.width, 240, 2560)),
    height: Math.round(size(given.height, now.height, 240, 2000)),
    dpr: size(given.dpr, now.dpr, 1, 2),
  }
}

function finite(value, fallback) {
  const number = value ?? fallback
  if (!Number.isFinite(number)) throw badEvent()
  return number
}

function modifiersOf(event) {
  const modifiers = event.modifiers ?? 0
  if (!Number.isInteger(modifiers) || modifiers < 0 || modifiers > 15) throw badEvent()
  return modifiers
}

function keyCodeOf(key, code) {
  if (Object.hasOwn(KEY_CODES, key)) return KEY_CODES[key]
  if (Object.hasOwn(PUNCTUATION, code)) return PUNCTUATION[code]
  const [, letter, digit, pad, fn] = /^(?:Key([A-Z])|Digit(\d)|Numpad(\d)|F(\d\d?))$/.exec(code) ?? []
  if (letter) return letter.charCodeAt(0)
  if (digit) return 48 + Number(digit)
  if (pad) return 96 + Number(pad)
  if (fn) return 111 + Number(fn)
  return /^[a-z0-9]$/i.test(key) ? key.toUpperCase().charCodeAt(0) : 0
}

/**
 * 在页面里跑，页面自己的脚本之前。picker.js 只跟外层窗口说话，这里页面就是顶层，没有外层：
 * 单单在 picker.js 开头读 window.parent 时给它一个假的，页面自己的代码看到的仍是没被嵌。
 */
function bridge(binding, command) {
  if (window.top !== window || !/^(?:127\.0\.0\.1|localhost)$/.test(location.hostname)) return
  const native = window[binding]
  const send = message => {
    if (message?.dshDesign !== 1) return
    try { native(JSON.stringify(message)) } catch { /* 传不了的不传 */ }
  }
  // picker 给每个信任的源各发一遍，只收其中一份
  const origin = () => window.__DSH_DESIGN__?.parents?.find(o => typeof o === 'string' && o && !o.endsWith(':*')) || location.origin
  const parent = { postMessage(message, target) { if (target === '*' || target === origin()) send(message) } }
  Object.defineProperty(window, 'parent', {
    configurable: true, enumerable: true,
    get: () => document.currentScript?.src?.includes('/__dsh_design__/picker.js') ? parent : window,
    set(value) { Object.defineProperty(window, 'parent', { configurable: true, enumerable: true, writable: true, value }) },
  })
  // 别的脚本照 window.parent.postMessage 发的，会落到自己头上
  addEventListener('message', e => { if (e.source === window) send(e.data) })
  Object.defineProperty(window, command, { value(json) {
    const event = new MessageEvent('message', { data: JSON.parse(json), origin: origin() })
    Object.defineProperty(event, 'source', { value: parent })
    dispatchEvent(event)
  } })
}

/**
 * 在每个框架里跑。原生下拉框展开的那层是系统画的，投屏里没有，Mac 上连键盘都选不动：
 * 展开那一会儿换成 Chrome 画在页面里的那种，收起就还原，平时的样子不动。
 */
function openSelects() {
  if (!CSS.supports('appearance', 'base-select')) return
  const OPEN = 'data-ds-live-open'
  let sheet
  const onOpen = e => {
    const select = e.isTrusted && !e.defaultPrevented && e.composedPath()[0]?.closest?.('select:enabled')
    if (!select || select.multiple || select.size > 1 || select.hasAttribute(OPEN)) return
    if (e.type === 'keydown' && ![' ', 'ArrowDown', 'ArrowUp'].includes(e.key)) return
    if (!sheet) {
      sheet = new CSSStyleSheet()
      sheet.replaceSync(`select[${OPEN}], select[${OPEN}]::picker(select) { appearance: base-select !important }`)
    }
    const root = select.getRootNode()
    if (!root.adoptedStyleSheets.includes(sheet)) root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet]
    select.setAttribute(OPEN, '')
    const done = () => {
      select.removeAttribute(OPEN)
      select.removeEventListener('change', check)
      select.removeEventListener('blur', check)
    }
    const check = () => {
      if (!select.matches(':open')) return done()
      setTimeout(() => { if (!select.matches(':open')) done() }, 0)
    }
    const watch = () => select.matches(':open') ? requestAnimationFrame(watch) : done()
    select.addEventListener('change', check)
    select.addEventListener('blur', check)
    requestAnimationFrame(watch)
  }
  for (const type of ['mousedown', 'keydown']) addEventListener(type, onOpen)
}
const PAGE_SCRIPT = `(${openSelects})();(${bridge})(${JSON.stringify(BINDING)}, ${JSON.stringify(COMMAND)})`

/** Chrome 另在系统临时目录放一个套接字目录，正常退出才自己删。只删里面这两样，目录空了才删 */
function removeSocketDir(dir) {
  try {
    const socket = fs.readlinkSync(path.join(dir, 'SingletonSocket'))
    if (!path.isAbsolute(socket)) return
    for (const name of ['SingletonSocket', 'SingletonCookie']) fs.rmSync(path.join(path.dirname(socket), name), { force: true })
    fs.rmdirSync(path.dirname(socket))
  } catch { /* 没有，或者已经删了 */ }
}

function isRunning(pid) {
  try { process.kill(pid, 0); return true } catch (e) { return e.code !== 'ESRCH' }
}

/** 守护进程被强杀时来不及删的临时目录：名字里带着它的进程号，那个进程没了才删 */
function sweep() {
  for (const name of fs.readdirSync(os.tmpdir())) {
    const owner = name.startsWith(PREFIX) && Number(/^(\d+)-/.exec(name.slice(PREFIX.length))?.[1])
    if (!owner || isRunning(owner)) continue
    const dir = path.join(os.tmpdir(), name)
    removeSocketDir(dir)
    fs.rm(dir, { recursive: true, force: true, maxRetries: 15, retryDelay: 100 }, () => {}) // 删不掉下次再说
  }
}

/** 开一个浏览器进程，用管道说话。退出后（不管怎么退的）临时目录都会删掉 */
function launchBrowser({ bin, dpr, launch, log, onEvent, onExit }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `${PREFIX}${process.pid}-`))
  let child
  try {
    child = launch(bin, [
      '--headless=new', '--remote-debugging-pipe', `--user-data-dir=${dir}`, '--no-first-run', '--no-default-browser-check',
      '--disable-extensions', '--disable-component-extensions-with-background-pages', '--disable-background-networking',
      '--disable-sync', '--disable-default-apps', '--disable-component-update',
      '--mute-audio', '--hide-scrollbars', '--force-color-profile=srgb',
      // 投屏按窗口的倍数出图，光在页面里模拟 2 倍屏，画面还是 1 倍的
      `--force-device-scale-factor=${dpr}`,
      ...(process.platform === 'darwin' ? ['--use-mock-keychain'] : []),
      ...(process.platform === 'win32' ? ['--disable-features=msWindowTabManagerPublic'] : []),
      ...(process.platform === 'linux' && process.getuid?.() === 0 ? ['--no-sandbox'] : []),
      'about:blank',
    ], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'], windowsHide: true })
  } catch (e) {
    fs.rmSync(dir, { recursive: true, force: true })
    throw e
  }
  const [, , , input, output] = child.stdio
  const pending = new Map()
  let seq = 0, closing

  const exited = new Promise(resolve => {
    child.once('exit', resolve)
    child.on('error', () => { if (child.pid === undefined) resolve() }) // 根本没起来，不会有 exit
  })
  // 守护进程直接退出时等不了事件，当场收。浏览器的子进程还会写最后几笔，删到不再冒出来为止，最多一秒
  const onHostExit = () => {
    child.kill('SIGKILL')
    removeSocketDir(dir)
    const pause = new Int32Array(new SharedArrayBuffer(4))
    for (let i = 0; i < 20 && fs.existsSync(dir); i++) {
      try { fs.rmSync(dir, { recursive: true, force: true }) } catch { /* 再来一遍，还不行就留给 sweep */ }
      Atomics.wait(pause, 0, 0, 50)
    }
  }
  process.once('exit', onHostExit)
  const gone = exited.then(async () => {
    process.off('exit', onHostExit)
    for (const { reject, timer } of pending.values()) {
      clearTimeout(timer)
      reject(failure('browser-gone', '动态预览的浏览器退出了'))
    }
    pending.clear()
    onExit()
    removeSocketDir(dir)
    // 主进程退了，子进程可能还在写最后几笔
    await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
      .catch(e => log(new Error(`Live view could not remove its profile (${e.code})`)))
  })

  output.on('data', frameReader(message => {
    if (!message.id) return onEvent(message)
    const waiting = pending.get(message.id)
    if (!waiting) return
    pending.delete(message.id)
    clearTimeout(waiting.timer)
    if (!message.error) return waiting.resolve(message.result ?? {})
    log(new Error(`Live view ${waiting.method} failed (${message.error.code})`))
    waiting.reject(failure('browser-error', '浏览器没能完成这一步'))
  }))
  // 管道断了就没法指挥它了：关掉，下次 start 再开
  for (const pipe of [input, output]) pipe.on('error', () => close())
  output.once('close', () => close())

  function call(method, params = {}, sessionId, ms = CALL_MS) {
    if (closing) return Promise.reject(failure('browser-gone', '动态预览的浏览器退出了'))
    return new Promise((resolve, reject) => {
      const id = ++seq
      const timer = setTimeout(() => {
        pending.delete(id)
        log(new Error(`Live view ${method} timed out`))
        reject(failure('timeout', '页面没有响应'))
      }, ms).unref()
      pending.set(id, { method, resolve, reject, timer })
      input.write(JSON.stringify({ id, method, params, ...(sessionId && { sessionId }) }) + '\0')
    })
  }

  function close() {
    return closing ??= (async () => {
      const within = ms => Promise.race([exited.then(() => true), delay(ms, false, { ref: false })])
      if (!input.destroyed) input.write(JSON.stringify({ id: ++seq, method: 'Browser.close' }) + '\0')
      if (!await within(CLOSE_MS)) child.kill('SIGTERM')
      if (!await within(TERM_MS)) child.kill('SIGKILL')
      if (!await Promise.race([gone.then(() => true), delay(5_000, false, { ref: false })])) {
        log(new Error('Live view browser did not exit'))
      }
    })()
  }
  return { pid: child.pid, dir, call, close }
}

const handlers = {
  async mouse(s, event) {
    const { action } = event
    if (!MOUSE.has(action)) throw badEvent()
    const x = clamp(finite(event.x), 0, s.view.width - 1)
    const y = clamp(finite(event.y), 0, s.view.height - 1)
    const modifiers = modifiersOf(event)
    if (action === 'mouseWheel') {
      const [deltaX, deltaY] = [event.deltaX, event.deltaY].map(value => clamp(finite(value, 0), -10_000, 10_000))
      return s.page('Input.dispatchMouseEvent', { type: action, x, y, modifiers, deltaX, deltaY })
    }
    const moving = action === 'mouseMoved'
    // 指针移出画布再松手，松手那一下收不到：移动时带了 buttons（同 DOM 的）就以它为准
    if (moving && Number.isInteger(event.buttons)) s.buttons = event.buttons & 31
    const held = Object.keys(BUTTONS).find(name => s.buttons & BUTTONS[name]) ?? 'none'
    const button = event.button ?? (moving ? held : 'left')
    if (!Object.hasOwn(BUTTONS, button) || (!moving && button === 'none')) throw badEvent()
    if (action === 'mousePressed') s.buttons |= BUTTONS[button]
    if (action === 'mouseReleased') s.buttons &= ~BUTTONS[button]
    const clickCount = moving ? 0 : clamp(Math.trunc(finite(event.clickCount, 1)), 0, 3)
    await s.page('Input.dispatchMouseEvent', { type: action, x, y, modifiers, button, buttons: s.buttons, clickCount })
  },

  async key(s, event) {
    const { action, key, code = '' } = event
    if (!KEYS.has(action) || typeof key !== 'string' || !key || key.length > 32 ||
        typeof code !== 'string' || !/^\w{0,32}$/.test(code)) throw badEvent()
    const modifiers = modifiersOf(event)
    const mac = process.platform === 'darwin'
    // 粘贴由画布把内容当文字送来，这里再按一遍会贴两次
    if (modifiers & (mac ? META : CTRL) && !(modifiers & ALT) && (code === 'KeyV' || key.toLowerCase() === 'v')) return
    // Mac 的 Option、Windows 的 AltGr（Ctrl+Alt）也打得出字；别的组合键是快捷键，不出字
    const types = mac ? !(modifiers & (META | CTRL)) : !(modifiers & META) && !(modifiers & CTRL) === !(modifiers & ALT)
    const text = action === 'keyDown' && types ? key === 'Enter' ? '\r' : [...key].length === 1 ? key : '' : ''
    const down = action !== 'keyUp'
    const command = down && mac && (modifiers & ~SHIFT) === META && MAC_COMMANDS[code]
    await s.page('Input.dispatchKeyEvent', {
      type: !down ? 'keyUp' : text ? 'keyDown' : 'rawKeyDown',
      key, code, modifiers, windowsVirtualKeyCode: keyCodeOf(key, code),
      location: code.startsWith('Numpad') ? 3 : /^(?:Shift|Control|Alt|Meta)Left$/.test(code) ? 1 : /^(?:Shift|Control|Alt|Meta)Right$/.test(code) ? 2 : 0,
      ...(text && { text, unmodifiedText: text }),
      ...(down && event.repeat === true && { autoRepeat: true }),
      ...(command && { commands: [code === 'KeyZ' && modifiers & SHIFT ? 'redo' : command] }),
    })
  },

  async text(s, { text }) {
    if (typeof text !== 'string' || !text || text.length > MAX_TEXT) throw badEvent()
    await s.page('Input.insertText', { text })
  },

  resize: (s, event) => s.resize(event),

  async nav(s, { action, url }) {
    if (action === 'goto') return void await s.navigate(localUrl(url))
    if (action === 'reload') return s.page('Page.reload')
    if (action !== 'back' && action !== 'forward') throw badEvent()
    const { currentIndex, entries } = await s.page('Page.getNavigationHistory')
    const entry = entries[currentIndex + (action === 'back' ? -1 : 1)]
    // 第一条是开页面时的空白页，不往那儿退
    if (!entry || entry.url.startsWith('about:')) return
    localUrl(entry.url) // 去过站外的那条留在历史里，不能再退回去
    await s.page('Page.navigateToHistoryEntry', { entryId: entry.id })
  },

  async picker(s, { cmd }) {
    if (!isObject(cmd)) throw badEvent()
    const json = JSON.stringify({ ...cmd, dshDesign: 1 })
    if (json.length > MAX_EVENT_CHARS) throw badEvent()
    await s.page('Runtime.evaluate', { expression: `window.${COMMAND}?.(${JSON.stringify(json)})` })
  },
}

/**
 * 返回守护进程的 live 钩子。每个钩子收 { sessionId, canvasHandle, params }，直接调用时参数也可以平铺。
 * 失败都是 { ok: false, code, message }，不抛。
 *
 * 一个会话只有一个浏览器，几块画布可以一起看：谁最后 start 成功谁做主，别的画布 stop 关不掉它；
 * 页面发来的消息每块画布各取各的。不给 canvasHandle 的算同一块，stop 一律关。
 *
 *   start({ url, width, height, dpr, quality })  打开；已经开着就照新参数调整，url 没变不重新载入。
 *     也收 origin，但用不上：页面里的 picker 信任谁由预览服务器说了算，桥接脚本直接用那个
 *   frame({ sinceSeq, cursor })  比 sinceSeq 新的画面，和这块画布还没取过的 picker 消息、对话框。
 *     给了 cursor 就取它之后的，回包里带新的 cursor。dialogs 里 type 是 offsite 的，是拦下了一次站外跳转
 *   input({ event })     event.type 是
 *     mouse   { action: mousePressed | mouseMoved | mouseReleased | mouseWheel, x, y, button, buttons, clickCount, deltaX, deltaY, modifiers }
 *     key     { action: keyDown | keyUp | rawKeyDown, key, code, modifiers, repeat }
 *     text    { text }    输入法上屏的字、粘贴的内容
 *     resize  { width, height, dpr }    画面的清晰度按打开时的 dpr，之后改 dpr 只影响页面
 *     nav     { action: back | forward | reload | goto, url }
 *     picker  { cmd }     画布发给 picker.js 的那种消息
 *     坐标是页面的 CSS 像素，modifiers 是 Alt 1、Ctrl 2、Meta 4、Shift 8 相加
 *   stop()               关掉，等进程退出、临时目录删掉才返回。已经归别的画布时不理，回 ignored
 *
 * 失败的 code 里，offsite-blocked 是页面到了站外：input 是正在带回来，frame 是带不回来、已经停了，再 start 一次可以重来。
 */
export function createLiveView({
  findBrowser = systemBrowser, maxSessions = 4, idleMs = 5 * 60_000, log = () => {}, staleMs = 15_000, navMs = NAV_MS, launch = spawn,
} = {}) {
  const sessions = new Map()
  const closing = new Set()
  let seq = 0, eventSeq = 0 // 所有会话共用：同一会话重开后也不会比画布手里的小
  let disposed = false, swept = false

  function release(s) {
    if (sessions.get(s.id) === s) sessions.delete(s.id)
    for (const timer of [s.idle, s.pause, s.settle]) clearTimeout(timer)
    s.cast = null
    const done = s.browser.close().finally(() => closing.delete(done))
    closing.add(done)
    return done
  }

  function find(id) {
    const s = sessions.get(id)
    if (!s) throw failure('no-session', '动态预览没开着')
    return s
  }

  /** 有人在用：重新计时，停了的画面接着来 */
  function touch(s) {
    s.polledAt = Date.now()
    s.idle.refresh()
    s.pause.refresh()
    if (s.ready && !s.cast) cast(s).catch(() => {})
  }

  function makeRoom() {
    while (sessions.size >= maxSessions) {
      const oldest = [...sessions.values()].reduce((a, b) => b.polledAt < a.polledAt ? b : a)
      if (Date.now() - oldest.polledAt < staleMs) throw failure('busy', `最多同时开 ${maxSessions} 个动态预览，先关掉一个`)
      release(oldest)
    }
  }

  /** 重开投屏会马上给一张当前画面。上一次停好了才能再开，所以一个接一个来，被后来的顶掉的就不开了 */
  function cast(s) {
    const { width, height, dpr } = s.view
    const run = s.cast = { ackAt: 0, unacked: 0, dropped: false }
    clearTimeout(s.settle)
    const job = s.casting.then(async () => {
      if (s.cast !== run) return
      await s.page('Page.stopScreencast')
      await s.page('Page.startScreencast', { format: 'jpeg', quality: s.quality, maxWidth: Math.round(width * dpr), maxHeight: Math.round(height * dpr) })
    })
    s.casting = job.catch(() => { if (s.cast === run) s.cast = null })
    return job
  }

  function onFrame(s, { data, metadata, sessionId }) {
    const run = s.cast
    if (s.url && !s.offsite && data !== s.frame?.data) {
      s.frame = {
        seq: ++seq, data, mimeType: 'image/jpeg', ts: Date.now(),
        width: Math.round(metadata.deviceWidth) || s.view.width, height: Math.round(metadata.deviceHeight) || s.view.height,
      }
    }
    if (!run) return
    const now = Date.now()
    const wait = Math.max(0, run.ackAt + FRAME_GAP - now)
    run.ackAt = now + wait
    // 攒着三张没确认，Chrome 就开始丢帧，最后那张也可能丢：等静下来补一张，不然画面停在半路上
    if (++run.unacked > 2) run.dropped = true
    const ack = () => {
      if (s.cast !== run) return
      run.unacked--
      s.page('Page.screencastFrameAck', { sessionId }).catch(() => {})
    }
    if (wait) setTimeout(ack, wait).unref()
    else ack()
    clearTimeout(s.settle)
    if (run.dropped) s.settle = setTimeout(() => cast(s).catch(() => {}), wait + SETTLE_MS).unref()
  }

  /** 攒着等画布来取。取过的也先留着：另一块画布可能还没取 */
  function enqueue(s, event, size) {
    s.events.push({ seq: ++eventSeq, size, ...event })
    s.eventChars += size
    while (s.events.length > MAX_EVENTS || s.eventChars > MAX_QUEUE_CHARS) s.eventChars -= s.events.shift().size
  }

  /** 做主的那块画布没取的最多攒五条，免得一直弹框的页面把别的消息挤掉 */
  function addDialog(s, dialog) {
    const read = s.cursors.get(s.owner) ?? 0
    if (s.events.filter(event => event.dialog && event.seq > read).length < 5) enqueue(s, { dialog }, dialog.message.length)
  }

  function onPicker(s, payload) {
    if (typeof payload !== 'string' || payload.length > MAX_EVENT_CHARS) return
    let message
    try { message = JSON.parse(payload) } catch { return }
    if (message?.dshDesign !== 1) return
    enqueue(s, { message }, payload.length)
  }

  /** 顶层换了页面。打不开时 Chrome 换上自己的报错页，真正要去的地址在 unreachableUrl */
  function onArrive(s, { url, urlFragment = '', unreachableUrl }) {
    const address = (unreachableUrl || url) + urlFragment
    if (isLocal(address)) return void Object.assign(s, { url: address, showing: !unreachableUrl, offsite: false, stuck: false })
    // 空白页：刚开的时候，或者带不回来停在那儿的时候
    if (address === 'about:blank' && (s.offsite || !s.url)) return
    Object.assign(s, { offsite: true, showing: false, buttons: 0 })
    s.strays++
    const now = Date.now()
    s.bounces = now - s.strayedAt < CALM_MS ? s.bounces + 1 : 1
    s.strayedAt = now
    log(new Error('Live view page left this computer'))
    if (s.bounces > MAX_BOUNCES * 2) return void release(s) // 连空白页都停不住
    if (!s.startUrl || s.bounces > MAX_BOUNCES) return halt(s)
    addDialog(s, { type: 'offsite', message: '页面要去本机以外的地址，已拦下' })
    const check = () => { if (s.offsite && !s.going && !s.stuck) halt(s) } // 载完了、中止了，还在站外
    s.navigate(s.startUrl).then(check, e => {
      if (e.code === 'nav-aborted') check()
      else if (e.code !== 'nav-failed' && e.code !== 'offsite-blocked') halt(s) // 打不开也算离开站外了
    })
  }

  /** 不再载回，也不留在站外页上 */
  function halt(s) {
    s.stuck = true
    s.page('Page.navigate', { url: 'about:blank' }).catch(() => release(s))
  }

  function onEvent(s, { method, params, sessionId }) {
    // 页面开的新窗口没人看得见：关掉，本机地址在原处打开
    if (method === 'Target.targetCreated' && s.targetId && params.targetInfo.openerId === s.targetId && params.targetInfo.type === 'page') {
      s.browser.call('Target.closeTarget', { targetId: params.targetInfo.targetId }).catch(() => {})
      return
    }
    if (method === 'Target.targetDestroyed' && params.targetId === s.targetId) return void release(s)
    if (!s.cdpSession || sessionId !== s.cdpSession) return
    switch (method) {
      case 'Page.screencastFrame': return onFrame(s, params)
      case 'Page.frameNavigated':
        if (!params.frame.parentId) onArrive(s, params.frame)
        return
      case 'Page.navigatedWithinDocument':
        if (params.frameId === s.targetId && !s.offsite && isLocal(params.url)) s.url = params.url
        return
      // 页面刚好也是一片白，Chrome 觉得没变化就不给画面：要一张
      case 'Page.loadEventFired':
        if (!s.frame) cast(s).catch(() => {})
        return
      case 'Page.windowOpen':
        if (params.userGesture && !s.offsite && isLocal(params.url)) s.navigate(params.url).catch(() => {})
        return
      // 系统对话框会卡住整页，画布上又看不见：提示的关掉，要确认的一律不确认，告诉画布问的是什么
      case 'Page.javascriptDialogOpening':
        if (params.type !== 'beforeunload' && !s.offsite) addDialog(s, { type: params.type, message: String(params.message).slice(0, 200) })
        s.page('Page.handleJavaScriptDialog', { accept: params.type === 'alert' || params.type === 'beforeunload' }).catch(() => {})
        return
      // 桥接的入口每个框架都看得见，只认本机主页面的
      case 'Runtime.executionContextCreated': {
        const { id, origin, auxData } = params.context
        if (auxData?.isDefault && auxData.frameId === s.targetId) s.contextId = isLocal(origin) ? id : 0
        return
      }
      case 'Runtime.bindingCalled':
        if (params.name === BINDING && params.executionContextId === s.contextId && !s.offsite) onPicker(s, params.payload)
        return
      case 'Inspector.targetCrashed':
        log(new Error('Live view page crashed'))
        release(s)
    }
  }

  function sweepOnce() {
    if (swept) return
    swept = true
    try { sweep() } catch (e) { log(new Error(`Live view sweep failed (${e.code})`)) }
  }

  function open(id, bin, view, quality) {
    sweepOnce()
    const s = {
      id, view, quality, polledAt: Date.now(), ready: false, queue: Promise.resolve(),
      targetId: '', cdpSession: '', contextId: 0,
      url: '', // 顶层现在的本机地址，站外的从不写进来
      startUrl: '', // 画布要的那一页，确认打开了才记
      showing: false, // 现在这页是好好打开的本机页面
      going: null, // 还没有结果的导航，后来的顶掉先来的
      offsite: false, stuck: false, strays: 0, bounces: 0, strayedAt: 0,
      frame: null, cast: null, casting: Promise.resolve(), settle: undefined, buttons: 0,
      events: [], eventChars: 0, cursors: new Map(),
      owner: '', // 做主的画布，start 成功了才换人
      starting: new Set(), // 还没有结果的 start，一次一个 { canvas }
      pending: new Set(), // 超过 navMs 先返回、正等导航落地的接管请求
    }
    s.page = (method, params, ms) => s.browser.call(method, params, s.cdpSession, ms)
    s.resize = async given => {
      const next = viewport(given, s.view)
      if (Object.keys(next).every(key => next[key] === s.view[key]) && s.cast) return
      s.view = next
      await s.page('Emulation.setDeviceMetricsOverride', { width: next.width, height: next.height, deviceScaleFactor: next.dpr, mobile: false })
      await cast(s)
    }
    /** 超过 navMs 先返回，结果出来再记账。home：打开了就记成画布要的那一页 */
    s.navigate = (url, { home = false } = {}) => {
      const run = s.going = { url, home, landed: false, done: load() }
      run.done.catch(() => {}) // 超过 navMs 才失败的，没人等了
      return s.arrival(run)

      async function load() {
        const { strays } = s
        const latest = () => s.going === run
        try {
          const { errorText } = await s.page('Page.navigate', { url }, 120_000)
          // 导航的回执和「换到哪了」的事件不走一条路，可能先到。再问页面一句，它答了事件就都到了
          await Promise.race([s.page('Page.getFrameTree').catch(() => {}), delay(COMMIT_MS, undefined, { ref: false })])
          if (s.strays !== strays) throw offsite()
          const aborted = errorText === 'net::ERR_ABORTED'
          if (errorText && !aborted) throw failure('nav-failed', `页面打不开（${errorText}）`)
          // 被后来的导航顶掉是正常的。别的中止（下载、没有内容、又跳去了别处）都没到要去的那页，画面还是原来的
          if (aborted && latest() && !(s.showing && s.url === url)) throw failure('nav-aborted', '页面没有打开，导航中途停了')
          if (!latest()) return // 被后续导航取代，不算成功落地
          if (home) s.startUrl = url
          run.landed = true
        } catch (e) {
          // 说不准现在是哪一页，下次 start 一定重新载入。中止的还停在原来那页，好好的
          if (latest() && e.code !== 'nav-aborted') s.showing = false
          throw e
        } finally {
          if (latest()) s.going = null
        }
      }
    }
    s.arrival = run => Promise.race([run.done, delay(navMs, undefined, { ref: false })])
    s.browser = launchBrowser({
      bin, dpr: view.dpr, launch, log,
      onEvent: message => onEvent(s, message),
      onExit() {
        if (sessions.get(id) !== s) return
        log(new Error('Live view browser exited'))
        release(s)
      },
    })
    s.idle = setTimeout(() => release(s), idleMs).unref()
    s.pause = setTimeout(() => {
      if (!s.ready || !s.cast) return
      s.cast = null
      clearTimeout(s.settle)
      s.page('Page.stopScreencast').catch(() => {})
    }, PAUSE_MS).unref()
    sessions.set(id, s)
    return s
  }

  async function boot(s, url) {
    const { call } = s.browser
    await call('Target.setDiscoverTargets', { discover: true })
    const { targetId } = await call('Target.createTarget', { url: 'about:blank' })
    s.targetId = targetId
    s.cdpSession = (await call('Target.attachToTarget', { targetId, flatten: true })).sessionId
    await Promise.all([
      s.page('Page.enable'),
      s.page('Runtime.enable'),
      s.page('Runtime.addBinding', { name: BINDING }),
      s.page('Page.addScriptToEvaluateOnNewDocument', { source: PAGE_SCRIPT }),
      s.page('Emulation.setFocusEmulationEnabled', { enabled: true }),
      // 看不见的浏览器不往用户的下载目录存东西，也不弹系统的选文件窗口
      call('Browser.setDownloadBehavior', { behavior: 'deny' }),
      s.page('Page.setInterceptFileChooserDialog', { enabled: true }),
      s.resize({}),
    ])
    s.ready = true
    await s.navigate(url, { home: true })
    touch(s)
  }

  async function adjust(s, given, url) {
    if (!s.ready) throw failure('no-session', '动态预览没开着')
    await s.resize(given)
    const { going } = s
    if (going?.home && going.url === url) return s.arrival(going) // 还在载，接着等，别从头再来
    // 用户在页面里走到了别处，画布重新挂载时不拽回来
    if (!going?.home && s.showing && (url === s.startUrl || url === s.url)) return
    s.bounces = 0
    await s.navigate(url, { home: true })
  }

  async function start({ sessionId, canvas, url: address, quality, ...given }) {
    const url = localUrl(address)
    if (disposed) throw failure('stopped', '动态预览已停止')
    let s = sessions.get(sessionId)
    const fresh = !s
    const view = viewport(given, s?.view ?? { width: 1280, height: 800, dpr: 1 })
    const jpeg = clamp(Math.round(Number(quality)) || (s?.quality ?? 78), 30, 95)
    if (fresh) {
      const bin = findBrowser()
      if (!bin) throw failure('no-browser', '没找到 Chrome、Edge 或 Chromium，装一个就能用动态预览')
      makeRoom()
      s = open(sessionId, bin, view, jpeg)
    } else {
      if (jpeg !== s.quality) {
        s.quality = jpeg
        s.cast = null // touch 会照新画质重开
      }
      touch(s)
    }
    const claim = { canvas }
    const prevOwner = s.owner
    if (canvas) {
      inherit(s, canvas)
      s.starting.add(claim)
    }
    const job = s.queue.then(() => fresh ? boot(s, url) : adjust(s, view, url))
    s.queue = job.catch(() => {})
    try {
      await job
      if (s.starting.has(claim)) {
        const pending = s.going
        if (!pending || !prevOwner || prevOwner === canvas) {
          s.owner = canvas // 没成的不算接管：别让一块打不开的旧画布夺走正用着的
        } else {
          // 超过 navMs 先返回时，导航尚未最终成功：只有该次导航真落地且未被后续导航取代、旧画布也没退出，才换主人
          s.pending.add(claim)
          pending.done.then(() => {
            if (pending.landed && !claim.dropped && s.owner === prevOwner && !s.starting.size) s.owner = canvas
          }, () => {}).finally(() => s.pending.delete(claim))
        }
      }
    } catch (e) {
      if (fresh) await release(s)
      throw e
    } finally {
      s.starting.delete(claim)
    }
    return { ok: true, sessionId, url: s.url || url, ...s.view, quality: s.quality, reused: !fresh }
  }

  /** 新来的画布从做主的那位取到的地方接着取：没人取过的它都有，别人早就处理完的不再来一遍 */
  function inherit(s, canvas) {
    if (!s.cursors.has(canvas) && s.cursors.has(s.owner)) s.cursors.set(canvas, s.cursors.get(s.owner))
  }

  /** 这块画布还没取过的消息 */
  function take(s, canvas, asked) {
    const given = asked === undefined ? s.cursors.get(canvas) ?? 0 : Number(asked) || 0
    const from = given > eventSeq ? 0 : given // 守护进程重启前的号
    const fresh = s.events.filter(event => event.seq > from)
    const cursor = fresh.at(-1)?.seq ?? from
    s.cursors.delete(canvas) // 排到最后：挤掉的总是最久没来的
    s.cursors.set(canvas, cursor)
    if (s.cursors.size > MAX_CURSORS) s.cursors.delete(s.cursors.keys().next().value)
    return { fresh, cursor }
  }

  async function frame({ sessionId, canvas, sinceSeq = 0, cursor: asked }) {
    const s = find(sessionId)
    touch(s)
    if (s.stuck) throw offsite()
    const since = Number(sinceSeq) || 0
    const latest = s.frame
    // 比发过的都大：守护进程重启前的号，当没看过
    const changed = !!latest && latest.seq > (since > seq ? 0 : since)
    const { width, height } = changed ? latest : s.view
    const { fresh, cursor } = take(s, canvas, asked)
    const pickerEvents = fresh.filter(event => event.message).map(event => event.message)
    const dialogs = fresh.filter(event => event.dialog).map(event => event.dialog)
    return {
      ok: true, changed, seq: latest?.seq ?? 0, ...(changed && { mimeType: latest.mimeType, data: latest.data }),
      width, height, url: s.url, pickerEvents, ...(dialogs.length && { dialogs }), ...(asked !== undefined && { cursor }),
    }
  }

  async function input({ sessionId, event }) {
    const s = find(sessionId)
    if (!isObject(event) || !Object.hasOwn(handlers, event.type)) throw badEvent()
    touch(s)
    if (!s.ready) await s.queue
    // 站外的页面一个键都不给。改大小不碰页面，去本机地址是离开那儿
    if (s.offsite && event.type !== 'resize' && !(event.type === 'nav' && event.action === 'goto')) throw offsite()
    await handlers[event.type](s, event)
    return { ok: true }
  }

  async function stop({ sessionId, canvas }) {
    const s = sessions.get(sessionId)
    // 归别人做主，或者别人正在接手（页面还没载完）：只退出自己这一份
    const claims = [...s?.starting ?? []]
    if (s && canvas && ((s.owner && s.owner !== canvas) || claims.some(claim => claim.canvas !== canvas))) {
      s.cursors.delete(canvas)
      if (s.owner === canvas) s.owner = ''
      for (const claim of claims) if (claim.canvas === canvas) { claim.dropped = true; s.starting.delete(claim) }
      for (const claim of [...s.pending]) if (claim.canvas === canvas) { claim.dropped = true; s.pending.delete(claim) }
      return { ok: true, ignored: true }
    }
    if (s) await release(s)
    return { ok: true, stopped: !!s }
  }

  // 画布是谁只认外层给的，params 里写的不算。只留哈希，句柄本身不存
  const hook = run => async ({ sessionId, canvasHandle, params, ...flat } = {}) => {
    try {
      if (typeof sessionId !== 'string' || !sessionId) throw failure('no-session', '缺少会话')
      const canvas = canvasHandle ? createHash('sha256').update(String(canvasHandle)).digest('hex') : ''
      return await run({ ...flat, ...(isObject(params) && params), sessionId, canvas })
    } catch (e) {
      if (e?.failure) return { ok: false, code: e.code, message: e.message }
      log(new Error(`Live view failed (${e?.code ?? e?.name})`))
      return { ok: false, code: 'internal', message: '动态预览出错了' }
    }
  }

  return {
    start: hook(start), frame: hook(frame), input: hook(input), stop: hook(stop),
    status: () => ({
      ok: true, maxSessions,
      sessions: [...sessions.values()].map(s => ({
        sessionId: s.id, pid: s.browser.pid, profileDir: s.browser.dir, url: s.url, ...s.view,
        seq: s.frame?.seq ?? 0, frameAt: s.frame?.ts ?? 0, polledAt: s.polledAt, casting: !!s.cast,
      })),
    }),
    /** 收掉以前的守护进程被强杀时留下的临时目录，只做一次 */
    sweep: sweepOnce,
    /** 全部关掉，之后不再开 */
    async disposeAll() {
      disposed = true
      for (const s of [...sessions.values()]) release(s)
      await Promise.all(closing)
    },
  }
}
