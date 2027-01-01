/**
 * 动态预览：前半用假浏览器核对规矩，后半用真 Chrome、真守护进程、真 picker 走一遍登录、中文输入和路由。
 */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import { after, test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'studio-live-')))
after(() => fs.rmSync(root, { recursive: true, force: true }))
process.env.DESIGN_STUDIO_HOME = path.join(root, 'studio')
process.env.DESIGN_STUDIO_OFFLINE = '1'
process.env.DESIGN_STUDIO_LOCK_DIR = path.join(root, 'locks')
const { createLiveView } = await import('../lib/standalone/live-view.js')
const { startDaemon } = await import('../lib/standalone/daemon.js')
const { findBrowser, frameReader } = await import('../lib/browser.js')
const { resolveStudioPaths } = await import('../lib/paths.js')

const PREVIEW = 'http://127.0.0.1:5173/'
const profiles = () => fs.readdirSync(os.tmpdir()).filter(name => name.startsWith(`dsh-design-live-${process.pid}-`))
const running = pid => { try { process.kill(pid, 0); return true } catch { return false } }

async function until(fn, ms = 5000) {
  const deadline = Date.now() + ms
  for (;;) {
    const value = await fn()
    if (value) return value
    if (Date.now() > deadline) assert.fail(`Condition not met within ${ms} ms: ${fn}`)
    await delay(20)
  }
}

// ── 假浏览器 ────────────────────────────────────────────────────────────────

/**
 * 照 CDP 管道的样子回话。fail(method) 为真的那条指令，错误里原样带上参数。
 * visit(url) 说一次导航的结果：给网址是最后落在哪，给 { errorText } 是打不开，给 Promise 是还没载完。
 * 中止的（net::ERR_ABORTED）不换页面，和真 Chrome 一样；给了 at 就是页面自己又走到了那儿。
 */
function fakeBrowser(t, { stubborn = false, fail = () => false, visit = url => url, history, ...options } = {}) {
  const launched = [], logs = []
  function launch(bin, args) {
    const input = new PassThrough(), output = new PassThrough()
    const child = Object.assign(new EventEmitter(), { pid: 2 ** 30 + launched.length, stdio: [null, null, null, input, output], calls: [], signals: [], args, frames: 0 })
    let exited = false
    child.exit = () => { if (!exited) { exited = true; setImmediate(() => child.emit('exit', 0)) } }
    child.kill = signal => { child.signals.push(signal); if (!stubborn || signal === 'SIGKILL') child.exit(); return true }
    const send = message => output.write(JSON.stringify(message) + '\0')
    child.event = (method, params = {}) => send({ method, params, sessionId: 'cdp' })
    child.frame = (data = 'jpeg' + ++child.frames) => child.event('Page.screencastFrame', { data, sessionId: 1, metadata: { deviceWidth: 1280, deviceHeight: 800 } })
    child.picker = (message, context = 7, name = '__dsLiveBridge') => child.event('Runtime.bindingCalled', { name, payload: JSON.stringify(message), executionContextId: context })
    child.sent = method => child.calls.filter(call => call.method === method).map(call => call.params)
    child.goes = url => {
      child.event('Page.frameNavigated', { frame: { id: 'page', url } })
      child.event('Runtime.executionContextCreated', { context: { id: 7, origin: new URL(url).origin, auxData: { isDefault: true, frameId: 'page' } } })
      child.frame()
    }
    input.on('data', frameReader(async ({ id, method, params }) => {
      child.calls.push({ method, params })
      if (method === 'Browser.close') { if (!stubborn) child.exit(); return }
      if (fail(method)) return send({ id, error: { code: -32000, message: 'Rejected ' + JSON.stringify(params) } })
      const result = {
        'Target.createTarget': { targetId: 'page' },
        'Target.attachToTarget': { sessionId: 'cdp' },
        'Page.getNavigationHistory': history ?? { currentIndex: 1, entries: [{ id: 1, url: 'about:blank' }, { id: 2, url: PREVIEW }] },
      }[method] ?? {}
      if (method === 'Page.navigate') {
        const pending = visit(params.url)
        const landed = pending instanceof Promise ? await pending : pending
        if (landed.errorText === 'net::ERR_ABORTED') {
          if (landed.at) child.goes(landed.at)
          return send({ id, result: { errorText: landed.errorText } })
        }
        if (landed.errorText) {
          // 真 Chrome 打不开时换上自己的报错页
          child.event('Page.frameNavigated', { frame: { id: 'page', url: 'chrome-error://chromewebdata/', unreachableUrl: params.url } })
          return send({ id, result: landed })
        }
        child.goes(landed)
      }
      send({ id, result })
    }))
    launched.push(child)
    return child
  }
  const live = createLiveView({ findBrowser: () => '/fake/chrome', launch, log: e => logs.push(String(e?.stack ?? e)), ...options })
  t.after(() => live.disposeAll())
  return { live, launched, logs }
}

test('only loopback http pages open, by start or goto', async t => {
  const { live, launched } = fakeBrowser(t)
  const refused = ['https://example.com/', 'http://example.com:5173/', 'http://127.0.0.1.example.com/', 'http://localhost@example.com/', 'http://me:pw@127.0.0.1:1/',
    'https://127.0.0.1:5173/', 'http://0.0.0.0:5173/', 'http://192.168.1.2:5173/', 'file:///etc/passwd', 'javascript:alert(1)', 'data:text/html,x', 'ws://127.0.0.1:1/', '', 'x', null, undefined, {}]
  for (const url of refused) {
    const reply = await live.start({ sessionId: 's', url })
    assert.equal(reply.code, 'bad-url', String(url))
    assert.equal(reply.ok, false)
  }
  assert.equal(launched.length, 0)
  assert.equal((await live.start({ sessionId: 's', url: 'http://localhost:5173/a?b=1#c' })).ok, true)
  for (const url of refused) assert.equal((await live.input({ sessionId: 's', event: { type: 'nav', action: 'goto', url } })).code, 'bad-url', String(url))
  assert.deepEqual(launched[0].sent('Page.navigate'), [{ url: 'http://localhost:5173/a?b=1#c' }])
})

test('a missing or broken browser is a structured answer and leaves nothing behind', async t => {
  const none = createLiveView({ findBrowser: () => null })
  const reply = await none.start({ sessionId: 's', url: PREVIEW })
  assert.deepEqual([reply.ok, reply.code, typeof reply.message], [false, 'no-browser', 'string'])
  assert.equal((await none.frame({ sessionId: 's' })).code, 'no-session')
  assert.equal((await none.input({ sessionId: 's', event: { type: 'text', text: 'x' } })).code, 'no-session')
  assert.deepEqual(await none.stop({ sessionId: 's' }), { ok: true, stopped: false })

  const broken = createLiveView({ findBrowser: () => path.join(root, 'no-such-browser') })
  assert.equal((await broken.start({ sessionId: 's', url: PREVIEW })).code, 'browser-gone')
  assert.deepEqual(broken.status().sessions, [])
  assert.deepEqual(profiles(), [])

  const { live } = fakeBrowser(t, { findBrowser() { throw new Error('secret') } })
  assert.equal((await live.start({ sessionId: 's', url: PREVIEW })).code, 'internal')
})

test('hooks take the daemon shape, and params cannot name another session', async t => {
  const { live } = fakeBrowser(t)
  assert.equal((await live.start({ sessionId: 'mine', params: { sessionId: 'other', url: PREVIEW, width: '800' }, signal: undefined })).width, 800)
  assert.deepEqual(live.status().sessions.map(s => s.sessionId), ['mine'])
  const { seq } = await live.frame({ sessionId: 'mine', params: { sinceSeq: '0' } })
  assert.equal((await live.frame({ sessionId: 'mine', params: { sinceSeq: String(seq) } })).changed, false)
  assert.equal((await live.start({ params: { sessionId: 'x', url: PREVIEW } })).code, 'no-session')
})

test('a session keeps its tab: same url stays put, a new url navigates, sizes are clamped', async t => {
  const { live, launched } = fakeBrowser(t)
  const starts = await Promise.all([1, 2].map(() => live.start({ sessionId: 's', url: PREVIEW, width: 9999, height: 1, dpr: 5, quality: 500 })))
  assert.deepEqual(starts.map(s => s.reused), [false, true])
  assert.deepEqual([starts[0].width, starts[0].height, starts[0].dpr, starts[0].quality], [2560, 240, 2, 95])
  const [child] = launched
  assert.ok(child.args.includes('--headless=new') && child.args.includes('--remote-debugging-pipe') && !child.args.some(arg => arg.includes('remote-debugging-port')))
  assert.equal(child.sent('Page.navigate').length, 1)
  // 用户自己走到了别处，画布重新挂载时不拽回来
  child.event('Page.navigatedWithinDocument', { frameId: 'page', url: PREVIEW + 'orders' })
  await until(() => live.status().sessions[0].url.endsWith('/orders'))
  await live.start({ sessionId: 's', url: PREVIEW })
  assert.equal(child.sent('Page.navigate').length, 1)
  assert.equal(child.sent('Emulation.setDeviceMetricsOverride').length, 1)
  await live.start({ sessionId: 's', url: PREVIEW + 'b', width: 900 })
  assert.deepEqual(child.sent('Page.navigate').at(-1), { url: PREVIEW + 'b' })
  assert.deepEqual(child.sent('Emulation.setDeviceMetricsOverride').at(-1), { width: 900, height: 240, deviceScaleFactor: 2, mobile: false })
  await live.input({ sessionId: 's', event: { type: 'resize', width: 300, height: 5000, dpr: 0.1 } })
  assert.deepEqual(child.sent('Emulation.setDeviceMetricsOverride').at(-1), { width: 300, height: 2000, deviceScaleFactor: 1, mobile: false })
  assert.equal(launched.length, 1)
  // 真浏览器里动画、写请求都照常：这两样一条都不能发
  for (const method of ['Emulation.setEmulatedMedia', 'Fetch.enable']) assert.deepEqual(child.sent(method), [])
})

test('a page that did not open is not taken for open the next time', async t => {
  let down = ''
  const { live, launched } = fakeBrowser(t, { visit: url => url === down ? { errorText: 'net::ERR_CONNECTION_REFUSED' } : url })
  const start = url => live.start({ sessionId: 's', url })
  const visits = () => launched[0].sent('Page.navigate').map(({ url }) => url)
  await start(PREVIEW)
  down = PREVIEW + 'b'
  assert.equal((await start(down)).code, 'nav-failed')
  assert.equal((await start(down)).code, 'nav-failed', 'still down')
  const failed = down
  down = ''
  const retried = await start(failed)
  assert.deepEqual([retried.ok, retried.url], [true, failed])
  assert.deepEqual(visits(), [PREVIEW, failed, failed, failed])
  await start(failed)
  assert.equal(visits().length, 4, 'now it really is open')
  // 另一页没打开，屏幕上是报错页：回到先前那页也得重新载入
  down = PREVIEW + 'c'
  assert.equal((await start(down)).code, 'nav-failed')
  assert.equal((await start(failed)).ok, true)
  assert.deepEqual(visits().slice(4), [down, failed])
  // 页面里自己点到了打不开的地方，也一样
  launched[0].event('Page.frameNavigated', { frame: { id: 'page', url: 'chrome-error://chromewebdata/', unreachableUrl: PREVIEW + 'gone' } })
  await until(() => live.status().sessions[0].url === PREVIEW + 'gone')
  await start(failed)
  assert.equal(visits().length, 7)
})

test('a command the browser refused leaves the page before it in charge', async t => {
  let failing = false
  const { live, launched } = fakeBrowser(t, { fail: method => failing && method === 'Page.navigate' })
  await live.start({ sessionId: 's', url: PREVIEW })
  failing = true
  assert.equal((await live.start({ sessionId: 's', url: PREVIEW + 'b' })).code, 'browser-error')
  failing = false
  assert.equal((await live.start({ sessionId: 's', url: PREVIEW + 'b' })).url, PREVIEW + 'b')
  assert.equal(launched[0].sent('Page.navigate').length, 3)
})

const ABORTED = { errorText: 'net::ERR_ABORTED' }

test('a navigation that was cut short is not a success, and the page before it stays as it was', async t => {
  let landed = ABORTED
  const { live, launched } = fakeBrowser(t, { visit: url => /zip|moved/.test(url) ? landed : url })
  const start = (url, sessionId = 's') => live.start({ sessionId, url })
  const visits = () => launched[0].sent('Page.navigate').length
  await start(PREVIEW)
  for (let i = 0; i < 2; i++) {
    const cut = await start(PREVIEW + 'app.zip')
    assert.deepEqual([cut.ok, cut.code, typeof cut.message], [false, 'nav-aborted', 'string'])
  }
  assert.equal((await live.frame({ sessionId: 's' })).url, PREVIEW)
  assert.equal((await live.input({ sessionId: 's', event: { type: 'nav', action: 'goto', url: PREVIEW + 'app.zip' } })).code, 'nav-aborted')
  assert.equal(visits(), 4)
  assert.equal((await start(PREVIEW)).ok, true)
  assert.equal(visits(), 4, 'still on it, so nothing is loaded again')
  // 中止了，可页面自己已经到了要去的地方：算打开了
  landed = { ...ABORTED, at: PREVIEW + 'moved' }
  assert.deepEqual((({ ok, url }) => [ok, url])(await start(PREVIEW + 'moved')), [true, PREVIEW + 'moved'])
  // 头一页就没打开：什么都不留
  landed = ABORTED
  assert.equal((await start(PREVIEW + 'app.zip', 'new')).code, 'nav-aborted')
  assert.deepEqual(live.status().sessions.map(s => s.sessionId), ['s'])
})

test('a slow page is waited for, not started over, and counts only once it is there', async t => {
  const slow = new Map()
  const { live, launched } = fakeBrowser(t, { navMs: 60, visit: url => url.endsWith('slow') ? new Promise(resolve => slow.set(url, resolve)) : url })
  const start = url => live.start({ sessionId: 's', url })
  const visits = () => launched[0].sent('Page.navigate').length
  await start(PREVIEW)
  assert.equal((await start(PREVIEW + 'slow')).ok, true, 'the first compilation may take long')
  await start(PREVIEW + 'slow')
  assert.equal(visits(), 2)
  slow.get(PREVIEW + 'slow')({ errorText: 'net::ERR_CONNECTION_RESET' })
  await until(() => live.status().sessions[0].url === PREVIEW + 'slow')
  await delay(10)
  assert.equal((await start(PREVIEW + 'slow')).ok, true)
  assert.equal(visits(), 3, 'it failed in the end, so it is loaded again')
  // 还没载完就换回原来那页：不能因为眼前还是它就不动，不然一会儿跳走
  const back = start(PREVIEW)
  await until(() => visits() === 4)
  slow.get(PREVIEW + 'slow')(ABORTED)
  assert.equal((await back).ok, true, 'being overtaken is no failure')
  await start(PREVIEW)
  assert.equal(visits(), 4)
})

test('a slow navigation that later aborts never steals ownership from the active canvas', async t => {
  const slow = new Map()
  const { live } = fakeBrowser(t, { navMs: 40, visit: url => url.endsWith('slow-abort') ? new Promise(resolve => slow.set(url, resolve)) : url })
  assert.equal((await live.start({ sessionId: 's', canvasHandle: 'active', url: PREVIEW })).ok, true)
  // 旧画布发起慢导航超时先返回，随后该导航被中止：绝不能抢走 active 的控制权
  assert.equal((await live.start({ sessionId: 's', canvasHandle: 'old', url: PREVIEW + 'slow-abort' })).ok, true)
  slow.get(PREVIEW + 'slow-abort')(ABORTED)
  await delay(30)
  assert.deepEqual(await live.stop({ sessionId: 's', canvasHandle: 'old' }), { ok: true, ignored: true })
  assert.equal(live.status().sessions.length, 1, 'active canvas browser stays alive')

  // 旧画布慢导航超时后被当前画布的新导航顶掉（ERR_ABORTED 且 !latest()）：旧画布同样不能拿回控制权
  assert.equal((await live.start({ sessionId: 's', canvasHandle: 'old', url: PREVIEW + 'slow-abort' })).ok, true)
  const overtake = live.start({ sessionId: 's', canvasHandle: 'active', url: PREVIEW + 'next' })
  await delay(15)
  slow.get(PREVIEW + 'slow-abort')(ABORTED)
  assert.equal((await overtake).ok, true)
  await delay(30)
  assert.deepEqual(await live.stop({ sessionId: 's', canvasHandle: 'old' }), { ok: true, ignored: true })
  assert.equal((await live.frame({ sessionId: 's', canvasHandle: 'active' })).ok, true, 'active canvas stays alive after overtake')
})

const AWAY = ['https://example.com/login', 'http://192.168.1.2:5173/', 'http://10.0.0.8/', 'http://169.254.169.254/latest/meta-data/', 'http://0.0.0.0:5173/', 'http://me:pw@127.0.0.1:5173/',
  'http://127.0.0.1.example.com/', 'file:///etc/passwd', 'chrome://settings/', 'data:text/html,x', 'blob:http://127.0.0.1:5173/1', 'about:blank']
const TYPED = [{ type: 'text', text: 'hunter2' }, { type: 'key', action: 'keyDown', key: 'a', code: 'KeyA' }, { type: 'mouse', action: 'mousePressed', x: 1, y: 1 }, { type: 'mouse', action: 'mouseWheel', x: 1, y: 1 },
  { type: 'picker', cmd: { type: 'pick' } }, { type: 'nav', action: 'reload' }, { type: 'nav', action: 'back' }]
const INJECTED = /^(?:Input\.|Runtime\.evaluate|Page\.(?:reload|navigateToHistoryEntry))/

test('wherever the page goes off this computer, nothing is typed or shown there and it is brought back', async t => {
  for (const away of AWAY) {
    let back
    const { live, launched, logs } = fakeBrowser(t, { visit: url => back ? back.then(() => url) : url })
    await live.start({ sessionId: 's', url: PREVIEW })
    const [child] = launched
    const { seq } = await live.frame({ sessionId: 's' })
    let arrive
    back = new Promise(resolve => { arrive = resolve })
    child.goes(away)
    await until(() => child.sent('Page.navigate').length === 2)
    assert.deepEqual(child.sent('Page.navigate')[1], { url: PREVIEW }, away)
    const before = child.calls.length
    for (const event of TYPED) assert.equal((await live.input({ sessionId: 's', event })).code, 'offsite-blocked', away)
    child.picker({ dshDesign: 1, type: 'forged' })
    child.event('Page.navigatedWithinDocument', { frameId: 'page', url: away + '#x' })
    child.event('Page.javascriptDialogOpening', { type: 'prompt', message: 'your password?' })
    await until(() => child.sent('Page.handleJavaScriptDialog').length)
    const frame = await live.frame({ sessionId: 's', sinceSeq: seq })
    assert.deepEqual([frame.ok, frame.changed, frame.url, frame.pickerEvents], [true, false, PREVIEW, []], away)
    assert.deepEqual(frame.dialogs.map(dialog => dialog.type), ['offsite'])
    assert.ok(!child.calls.slice(before).some(call => INJECTED.test(call.method)), away)
    assert.equal((await live.input({ sessionId: 's', event: { type: 'resize', width: 500 } })).ok, true)

    arrive()
    await until(async () => (await live.input({ sessionId: 's', event: TYPED[0] })).ok)
    assert.deepEqual(child.sent('Input.insertText'), [{ text: 'hunter2' }])
    assert.equal((await live.frame({ sessionId: 's', sinceSeq: seq })).changed, true, 'and the picture is back')
    assert.doesNotMatch(JSON.stringify(logs), /example|169|passwd|hunter2/)
    await live.disposeAll()
  }
})

test('a page that keeps leaving is stopped on a blank page with an error, until it is opened again', async t => {
  let loop = true
  const { live, launched } = fakeBrowser(t, { visit: url => url })
  await live.start({ sessionId: 's', url: PREVIEW })
  const [child] = launched
  const visits = () => child.sent('Page.navigate').map(({ url }) => url)
  for (let n = 2; loop; n++) {
    assert.ok(n < 10, 'an endless loop')
    child.goes('https://example.com/')
    await until(() => visits().length === n)
    loop = visits().at(-1) !== 'about:blank'
    if (loop) await until(async () => (await live.input({ sessionId: 's', event: TYPED[0] })).ok)
  }
  assert.deepEqual(visits(), [PREVIEW, PREVIEW, PREVIEW, PREVIEW, 'about:blank'])
  await delay(20)
  const typed = child.sent('Input.insertText').length
  const [frame, input] = [await live.frame({ sessionId: 's' }), await live.input({ sessionId: 's', event: TYPED[0] })]
  assert.deepEqual([frame.ok, frame.code, input.code, child.sent('Input.insertText').length], [false, 'offsite-blocked', 'offsite-blocked', typed])
  assert.equal(visits().length, 5, 'and it stays there')
  assert.equal((await live.start({ sessionId: 's', url: PREVIEW })).ok, true)
  assert.equal((await live.frame({ sessionId: 's' })).ok, true)
  assert.equal((await live.input({ sessionId: 's', event: TYPED[0] })).ok, true)
  child.goes('https://example.com/')
  await until(() => visits().length === 7)
  assert.equal(visits().at(-1), PREVIEW, 'the count starts afresh')
})

test('an address that redirects off this computer does not count as opened', async t => {
  const { live, launched } = fakeBrowser(t, { visit: url => url.endsWith('sso') ? 'https://example.com/login' : url })
  assert.equal((await live.start({ sessionId: 's', url: PREVIEW + 'sso' })).code, 'offsite-blocked')
  assert.deepEqual(live.status().sessions, [])
  assert.equal((await live.start({ sessionId: 's', url: PREVIEW })).ok, true)
  const [, child] = launched
  assert.equal((await live.start({ sessionId: 's', url: PREVIEW + 'sso' })).code, 'offsite-blocked')
  await until(async () => (await live.input({ sessionId: 's', event: TYPED[0] })).ok)
  assert.equal((await live.frame({ sessionId: 's' })).url, PREVIEW)
  assert.equal((await live.input({ sessionId: 's', event: { type: 'nav', action: 'goto', url: PREVIEW + 'sso' } })).code, 'offsite-blocked')
  await until(async () => (await live.input({ sessionId: 's', event: TYPED[0] })).ok)
  assert.deepEqual(child.sent('Page.navigate').map(({ url }) => url), [PREVIEW, PREVIEW + 'sso', PREVIEW, PREVIEW + 'sso', PREVIEW])
})

test('back and forward never return to a page off this computer', async t => {
  for (const away of AWAY.filter(url => url !== 'about:blank')) {
    const { live, launched } = fakeBrowser(t, { history: { currentIndex: 1, entries: [{ id: 1, url: away }, { id: 2, url: PREVIEW }, { id: 3, url: away }] } })
    await live.start({ sessionId: 's', url: PREVIEW })
    for (const action of ['back', 'forward']) assert.equal((await live.input({ sessionId: 's', event: { type: 'nav', action } })).code, 'bad-url', away)
    assert.deepEqual(launched[0].sent('Page.navigateToHistoryEntry'), [])
    await live.disposeAll()
  }
  const { live, launched } = fakeBrowser(t, { history: { currentIndex: 1, entries: [{ id: 1, url: PREVIEW + 'a' }, { id: 2, url: PREVIEW }] } })
  await live.start({ sessionId: 's', url: PREVIEW })
  assert.deepEqual(await live.input({ sessionId: 's', event: { type: 'nav', action: 'back' } }), { ok: true })
  assert.deepEqual(launched[0].sent('Page.navigateToHistoryEntry'), [{ entryId: 1 }])
})

test('two canvases on one session each get every message, and only the later one can close the browser', async t => {
  const { live, launched } = fakeBrowser(t)
  const [A, B, C] = ['a', 'b', 'c'].map(name => name.repeat(43))
  const as = canvasHandle => ({
    start: () => live.start({ sessionId: 's', canvasHandle, params: { url: PREVIEW } }),
    frame: params => live.frame({ sessionId: 's', canvasHandle, params }),
    stop: params => live.stop({ sessionId: 's', canvasHandle, params }),
  })
  const [a, b, c] = [A, B, C].map(as)
  const types = reply => reply.pickerEvents.map(event => event.type)
  await a.start()
  const [child] = launched
  /** 发出去的都进了队列才往下走 */
  const push = async (...names) => {
    for (const type of names) child.picker({ dshDesign: 1, type })
    child.frame()
    const { frames } = child
    await until(async () => (await live.frame({ sessionId: 's' })).data === 'jpeg' + frames)
  }
  await push('hello', 'captured')
  assert.deepEqual(types(await a.frame()), ['hello', 'captured'])
  await push('checked')
  await b.start()
  await push('picked')
  child.event('Page.javascriptDialogOpening', { type: 'confirm', message: '要删除吗' })
  await push()
  // 谁先取都不影响另一块。b 接着 a 取到的地方来，a 早就处理完的不再给它
  const [fromB, fromA] = [await b.frame(), await a.frame()]
  assert.deepEqual([types(fromA), types(fromB)], [['checked', 'picked'], ['checked', 'picked']])
  assert.deepEqual([fromA.dialogs, fromB.dialogs], Array(2).fill([{ type: 'confirm', message: '要删除吗' }]))
  for (const canvas of [a, b]) assert.deepEqual([types(await canvas.frame()), (await canvas.frame()).dialogs], [[], undefined])

  // 自己记着取到哪：回包丢了，同一批能再要一次
  await push('one', 'two')
  const { cursor } = await a.frame({ cursor: '0' })
  assert.ok(Number.isSafeInteger(cursor))
  await push('three')
  for (let i = 0; i < 2; i++) assert.deepEqual(types(await a.frame({ cursor: String(cursor) })), ['three'])
  assert.deepEqual(types(await b.frame()), ['one', 'two', 'three'])
  assert.equal((await b.frame()).cursor, undefined)
  assert.equal((await a.frame({ cursor: String(1e12) })).pickerEvents.length > 0, true, 'a number from before a restart')

  // 旧画布收摊，新画布照用。参数里冒充不了别人
  assert.deepEqual(await a.stop(), { ok: true, ignored: true })
  assert.deepEqual(await a.stop({ canvasHandle: B }), { ok: true, ignored: true })
  assert.equal((await b.frame()).ok, true)
  await a.start()
  assert.deepEqual(await b.stop(), { ok: true, ignored: true }, 'whoever starts last is in charge')
  assert.deepEqual(await c.stop(), { ok: true, ignored: true })
  assert.deepEqual(await a.stop(), { ok: true, stopped: true })
  assert.deepEqual(live.status().sessions, [])
  await b.start()
  assert.deepEqual(await live.stop({ sessionId: 's' }), { ok: true, stopped: true }, 'the daemon itself may always close it')
  await b.start()
  assert.equal(JSON.stringify(live.status()).includes(B), false)
  await live.disposeAll()
  assert.deepEqual(live.status().sessions, [])
})

test('a start that fails takes nothing away from the canvas in charge', async t => {
  let slow
  const { live, launched } = fakeBrowser(t, { navMs: 2000, visit: url => url.endsWith('zip') ? ABORTED : url.endsWith('down') ? { errorText: 'net::ERR_CONNECTION_REFUSED' }
    : url.endsWith('slow') ? new Promise(resolve => { slow = resolve }) : url })
  const as = name => ({
    start: (url = PREVIEW) => live.start({ sessionId: 's', canvasHandle: name.repeat(43), params: { url } }),
    frame: () => live.frame({ sessionId: 's', canvasHandle: name.repeat(43) }),
    stop: () => live.stop({ sessionId: 's', canvasHandle: name.repeat(43) }),
  })
  const [older, newer, third] = ['a', 'b', 'c'].map(as)
  const open = () => live.status().sessions.length
  await older.start()
  await newer.start()
  for (const [url, code] of [['https://example.com/', 'bad-url'], [PREVIEW + 'zip', 'nav-aborted'], [PREVIEW + 'down', 'nav-failed']]) {
    for (const canvas of [older, third]) {
      assert.equal((await canvas.start(url)).code, code)
      assert.deepEqual(await canvas.stop(), { ok: true, ignored: true }, code)
      assert.equal(open(), 1)
    }
  }
  assert.deepEqual([launched.length, launched[0].signals, (await newer.frame()).ok], [1, [], true])
  // 它自己打不开的，还是它做主
  assert.equal((await newer.start(PREVIEW + 'down')).code, 'nav-failed')
  assert.deepEqual(await older.stop(), { ok: true, ignored: true })

  // 新画布正在接手、页面还没载完：旧画布这时收摊，不能把浏览器一起带走
  await newer.start()
  const taking = third.start(PREVIEW + 'slow')
  await until(() => slow)
  assert.deepEqual(await newer.stop(), { ok: true, ignored: true })
  slow(PREVIEW + 'slow')
  assert.equal((await taking).ok, true)
  assert.deepEqual(await newer.stop(), { ok: true, ignored: true })
  assert.deepEqual(await third.stop(), { ok: true, stopped: true })
  assert.equal(open(), 0)
})

test('a daemon clears what killed ones left behind when it starts', async t => {
  const child = spawn(process.execPath, ['-e', ''])
  await new Promise(resolve => child.once('exit', resolve))
  const [dead, alive] = [child.pid, process.ppid].map(pid => fs.mkdtempSync(path.join(os.tmpdir(), `dsh-design-live-${pid}-`)))
  t.after(() => { for (const dir of [dead, alive]) fs.rmSync(dir, { recursive: true, force: true }) })
  fs.writeFileSync(path.join(dead, 'Cookies'), 'x')
  const daemon = await startDaemon({ paths: resolveStudioPaths({ mode: 'standalone', home: root, rootDir: path.join(process.env.DESIGN_STUDIO_HOME, 'sweep') }), idleMs: 0 })
  t.after(() => daemon.close())
  await until(() => !fs.existsSync(dead))
  assert.ok(fs.existsSync(alive), 'its owner still runs')
})

test('a full house evicts the session polled least recently, never one in use', async t => {
  const { live } = fakeBrowser(t, { maxSessions: 2, staleMs: 150 })
  const ids = () => live.status().sessions.map(s => s.sessionId).sort()
  await live.start({ sessionId: 'a', url: PREVIEW })
  await delay(5)
  await live.start({ sessionId: 'b', url: PREVIEW })
  assert.equal((await live.start({ sessionId: 'c', url: PREVIEW })).code, 'busy')
  assert.deepEqual(ids(), ['a', 'b'])
  await delay(200)
  await live.frame({ sessionId: 'a' })
  assert.equal((await live.start({ sessionId: 'c', url: PREVIEW })).ok, true)
  assert.deepEqual(ids(), ['a', 'c'])
  assert.equal((await live.frame({ sessionId: 'b' })).code, 'no-session')
})

test('idle sessions close, polled ones stay, and a browser that ignores SIGTERM is killed', async t => {
  const { live, launched } = fakeBrowser(t, { idleMs: 200, stubborn: true })
  await live.start({ sessionId: 's', url: PREVIEW })
  for (let i = 0; i < 8; i++) { await delay(50); assert.equal((await live.frame({ sessionId: 's' })).ok, true) }
  assert.equal(profiles().length, 1)
  await until(() => live.status().sessions.length === 0)
  await until(() => profiles().length === 0)
  assert.deepEqual(launched[0].signals, ['SIGTERM', 'SIGKILL'])
  await live.disposeAll()
  assert.equal((await live.start({ sessionId: 's', url: PREVIEW })).code, 'stopped')
})

test('after a crash the session is gone, and the next start carries on with newer frames', async t => {
  const { live, launched } = fakeBrowser(t)
  await live.start({ sessionId: 's', url: PREVIEW })
  const { seq } = await live.frame({ sessionId: 's' })
  launched[0].exit()
  await until(() => live.status().sessions.length === 0)
  await until(() => profiles().length === 0)
  assert.equal((await live.frame({ sessionId: 's' })).code, 'no-session')
  assert.equal((await live.start({ sessionId: 's', url: PREVIEW })).ok, true)
  assert.equal((await live.frame({ sessionId: 's', sinceSeq: seq })).changed, true)
  // 页面自己崩了，进程还在，也一样
  launched[1].event('Inspector.targetCrashed')
  await until(() => live.status().sessions.length === 0)
  // 守护进程重启过，画布手里的号比这边发过的都大
  await live.start({ sessionId: 's', url: PREVIEW })
  assert.equal((await live.frame({ sessionId: 's', sinceSeq: 1e9 })).changed, true)
})

test('stop during startup ends that start', async t => {
  const { live } = fakeBrowser(t)
  const starting = live.start({ sessionId: 's', url: PREVIEW })
  assert.deepEqual(await live.stop({ sessionId: 's' }), { ok: true, stopped: true })
  assert.equal((await starting).code, 'browser-gone')
  assert.deepEqual([live.status().sessions, profiles()], [[], []])
})

test('mouse, key, text and history events reach the page as given, within bounds', async t => {
  const { live, launched } = fakeBrowser(t)
  await live.start({ sessionId: 's', url: PREVIEW })
  const [child] = launched
  const input = event => live.input({ sessionId: 's', event })
  const mouse = async event => { assert.deepEqual(await input({ type: 'mouse', ...event }), { ok: true }); return child.sent('Input.dispatchMouseEvent').at(-1) }
  assert.deepEqual(await mouse({ action: 'mousePressed', x: -5, y: 9999, clickCount: 2, modifiers: 8 }), { type: 'mousePressed', x: 0, y: 799, modifiers: 8, button: 'left', buttons: 1, clickCount: 2 })
  assert.deepEqual(await mouse({ action: 'mouseMoved', x: 10.5, y: 20 }), { type: 'mouseMoved', x: 10.5, y: 20, modifiers: 0, button: 'left', buttons: 1, clickCount: 0 })
  assert.deepEqual(await mouse({ action: 'mouseReleased', x: 1, y: 1 }), { type: 'mouseReleased', x: 1, y: 1, modifiers: 0, button: 'left', buttons: 0, clickCount: 1 })
  assert.deepEqual(await mouse({ action: 'mouseMoved', x: 1, y: 1, buttons: 2 }), { type: 'mouseMoved', x: 1, y: 1, modifiers: 0, button: 'right', buttons: 2, clickCount: 0 })
  assert.deepEqual(await mouse({ action: 'mouseWheel', x: 1, y: 1, deltaY: 1e9 }), { type: 'mouseWheel', x: 1, y: 1, modifiers: 0, deltaX: 0, deltaY: 10_000 })

  const key = async event => { assert.deepEqual(await input({ type: 'key', ...event }), { ok: true }); return child.sent('Input.dispatchKeyEvent').at(-1) }
  const a = await key({ action: 'keyDown', key: 'a', code: 'KeyA' })
  assert.deepEqual([a.type, a.text, a.windowsVirtualKeyCode, a.key, a.code], ['keyDown', 'a', 65, 'a', 'KeyA'])
  assert.deepEqual([(await key({ action: 'keyDown', key: 'Enter', code: 'Enter' })).text, (await key({ action: 'keyUp', key: 'a', code: 'KeyA' })).type], ['\r', 'keyUp'])
  const arrow = await key({ action: 'keyDown', key: 'ArrowLeft', code: 'ArrowLeft', repeat: true })
  assert.deepEqual([arrow.type, arrow.text, arrow.windowsVirtualKeyCode, arrow.autoRepeat], ['rawKeyDown', undefined, 37, true])
  const all = await key({ action: 'keyDown', key: 'a', code: 'KeyA', modifiers: process.platform === 'darwin' ? 4 : 2 })
  assert.deepEqual([all.type, all.text, all.commands], ['rawKeyDown', undefined, process.platform === 'darwin' ? ['selectAll'] : undefined])
  const codes = [['?', 'Slash', 191], ['1', 'Numpad1', 97], ['F5', 'F5', 116], ['Shift', 'ShiftRight', 16], ['é', '', 0]]
  for (const [name, code, expected] of codes) assert.equal((await key({ action: 'rawKeyDown', key: name, code })).windowsVirtualKeyCode, expected, name)
  const before = child.sent('Input.dispatchKeyEvent').length
  await key({ action: 'keyDown', key: 'v', code: 'KeyV', modifiers: process.platform === 'darwin' ? 4 : 2 })
  assert.equal(child.sent('Input.dispatchKeyEvent').length, before, 'pasted content arrives as text')

  assert.deepEqual(await input({ type: 'text', text: '你好，世界 👋' }), { ok: true })
  assert.deepEqual(child.sent('Input.insertText'), [{ text: '你好，世界 👋' }])
  assert.deepEqual(await input({ type: 'nav', action: 'back' }), { ok: true })
  assert.deepEqual(child.sent('Page.navigateToHistoryEntry'), [], 'the blank first entry is not a page')

  const sent = child.calls.length
  const bad = [null, 'x', {}, { type: 'constructor' }, { type: 'mouse' }, { type: 'mouse', action: 'click', x: 1, y: 1 }, { type: 'mouse', action: 'mouseMoved', x: '1', y: 1 },
    { type: 'mouse', action: 'mouseMoved', x: NaN, y: 1 }, { type: 'mouse', action: 'mousePressed', x: 1, y: 1, button: 'none' }, { type: 'mouse', action: 'mousePressed', x: 1, y: 1, button: 'toString' },
    { type: 'mouse', action: 'mouseMoved', x: 1, y: 1, modifiers: 99 }, { type: 'key', action: 'char', key: 'a' }, { type: 'key', action: 'keyDown' }, { type: 'key', action: 'keyDown', key: 'a', code: 'Key A' },
    { type: 'text' }, { type: 'text', text: 1 }, { type: 'text', text: 'x'.repeat(100_001) }, { type: 'nav', action: 'home' }, { type: 'picker' }, { type: 'picker', cmd: 'pick' }]
  for (const event of bad) assert.equal((await input(event)).code, 'bad-event', JSON.stringify(event)?.slice(0, 80))
  assert.equal(child.calls.length, sent)
})

test('typed text, keys and addresses never reach the log or an error', async t => {
  let failing = false
  const { live, logs } = fakeBrowser(t, { fail: method => failing && /^(?:Input|Runtime|Page)\./.test(method) })
  await live.start({ sessionId: 's', url: PREVIEW + '?__ds_preview_token=hunter2' })
  failing = true
  const replies = []
  for (const event of [
    { type: 'text', text: 'hunter2' }, { type: 'key', action: 'keyDown', key: 'hunter2', code: 'KeyH' },
    { type: 'picker', cmd: { type: 'edit', value: 'hunter2' } }, { type: 'nav', action: 'goto', url: PREVIEW + 'hunter2' },
    { type: 'mouse', action: 'mouseMoved', x: 1, y: 1, button: 'hunter2' }, { type: 'text', text: ['hunter2'] },
  ]) replies.push(await live.input({ sessionId: 's', event }))
  assert.deepEqual(replies.map(reply => reply.code), ['browser-error', 'browser-error', 'browser-error', 'browser-error', 'bad-event', 'bad-event'])
  assert.ok(logs.length >= 4, 'the failures themselves are logged')
  assert.doesNotMatch(JSON.stringify([logs, replies]), /hunter2/)
})

test('picker events queue up to 200, are handed out once, and only from the page itself', async t => {
  const { live, launched } = fakeBrowser(t)
  await live.start({ sessionId: 's', url: PREVIEW })
  const [child] = launched
  for (let i = 0; i < 250; i++) child.picker({ dshDesign: 1, type: 'scrolled', i })
  child.picker({ dshDesign: 1, type: 'forged' }, 8)
  child.picker({ dshDesign: 1, type: 'forged' }, 7, 'other')
  child.picker({ type: 'forged' })
  child.picker(null)
  child.picker({ dshDesign: 1, type: 'huge', data: 'x'.repeat(5 * 1024 * 1024) })
  child.frame('last')
  let reply
  await until(async () => (reply = await live.frame({ sessionId: 's' })).data === 'last' || assert.equal(reply.pickerEvents.length, 0))
  assert.equal(reply.pickerEvents.length, 200)
  assert.deepEqual([reply.pickerEvents[0], reply.pickerEvents.at(-1)], [{ dshDesign: 1, type: 'scrolled', i: 50 }, { dshDesign: 1, type: 'scrolled', i: 249 }])
  assert.deepEqual((await live.frame({ sessionId: 's' })).pickerEvents, [])
  // 大消息按总量封顶，不会 200 条都是几兆的
  for (let i = 0; i < 6; i++) child.picker({ dshDesign: 1, type: 'captured', i, data: 'x'.repeat(4 * 1024 * 1024 - 100) })
  child.frame('after')
  await until(async () => (reply = await live.frame({ sessionId: 's' })).data === 'after' || assert.equal(reply.pickerEvents.length, 0))
  assert.deepEqual(reply.pickerEvents.map(e => e.i), [2, 3, 4, 5])

  const tricky = '");alert(1);//</script>\u2028'
  assert.deepEqual(await live.input({ sessionId: 's', event: { type: 'picker', cmd: { type: 'pick', hint: tricky } } }), { ok: true })
  let received
  new Function('window', child.sent('Runtime.evaluate').at(-1).expression)({ __dsLiveCommand: json => { received = JSON.parse(json) } })
  assert.deepEqual(received, { type: 'pick', hint: tricky, dshDesign: 1 })
})

test('frames report changes once; bursts are paced and end on a fresh one; nobody watching stops them', async t => {
  const { live, launched } = fakeBrowser(t)
  await live.start({ sessionId: 's', url: PREVIEW })
  const [child] = launched
  const casts = () => child.sent('Page.startScreencast').length
  const first = await live.frame({ sessionId: 's' })
  assert.deepEqual(first, { ok: true, changed: true, seq: first.seq, mimeType: 'image/jpeg', data: 'jpeg1', width: 1280, height: 800, url: PREVIEW, pickerEvents: [] })
  assert.deepEqual(await live.frame({ sessionId: 's', sinceSeq: first.seq }), { ok: true, changed: false, seq: first.seq, width: 1280, height: 800, url: PREVIEW, pickerEvents: [] })
  child.frame('jpeg1')
  await delay(20)
  assert.equal((await live.frame({ sessionId: 's', sinceSeq: first.seq })).changed, false, 'an identical picture is not a change')
  await delay(100)
  const [started, acked] = [casts(), child.sent('Page.screencastFrameAck').length]
  for (let i = 0; i < 10; i++) child.frame()
  await delay(110)
  assert.ok(child.sent('Page.screencastFrameAck').length - acked <= 4, 'acks are paced')
  await until(() => casts() === started + 1, 2000)
  child.frame()
  await delay(250)
  assert.equal(casts(), started + 1, 'one refresh, not a loop')
  // 三秒没人取：停掉画面，页面还在；有人来取就接着
  await until(() => child.sent('Page.stopScreencast').length > casts(), 4000)
  assert.equal(live.status().sessions[0].casting, false)
  await live.frame({ sessionId: 's' })
  await until(() => casts() === started + 2)
})

// ── 真 Chrome ───────────────────────────────────────────────────────────────

const real = (name, fn) => test(name, { skip: findBrowser() ? false : '没找到 Chrome 系浏览器', timeout: 60_000 }, fn)

/** 一个要登录的单页应用：Cookie 登录、相对接口、WebSocket、CSS 动画、pushState 路由。页面把看到的回报到 seen */
async function devServer(t) {
  const seen = []
  const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>后台</title><style>
    body{margin:0;font:16px sans-serif;background:#fff} body>*{position:absolute;margin:0;width:160px;height:40px}
    #spin{left:600px;top:20px;width:40px;height:40px;background:#09f;animation:a 1s linear 1} @keyframes a{to{transform:rotate(360deg)}}</style></head><body>
    <button id="login" style="left:20px;top:20px">登录</button><input id="name" style="left:20px;top:100px"><a id="orders" href="/orders" style="left:20px;top:180px">订单</a>
    <button id="ask" style="left:20px;top:260px">删除</button><a target="_blank" href="/popup" style="left:20px;top:340px">新窗口</a><button id="burst" style="left:20px;top:420px">跳动</button>
    <select id="fruit" style="left:20px;top:500px;appearance:none;color:red"><option>苹果<option>香蕉<option>橘子</select>
    <p id="n" style="left:300px;top:420px;font-size:32px">0</p><div id="spin"></div><script>
    const $ = id => document.getElementById(id)
    const report = data => fetch('api/seen', { method: 'POST', body: JSON.stringify(data) })
    report({ at: 'load', path: location.pathname, cookie: document.cookie, top: window.parent === window, still: matchMedia('(prefers-reduced-motion: reduce)').matches, dpr: devicePixelRatio, focus: document.hasFocus() })
    $('spin').onanimationend = () => report({ at: 'animated' })
    new WebSocket('ws://' + location.host + '/hmr').onmessage = e => report({ at: 'hmr', data: e.data })
    $('login').onclick = async e => { await fetch('/api/login', { method: 'POST' }); report({ at: 'login', trusted: e.isTrusted, me: await (await fetch('/api/me')).text() }) }
    $('name').oninput = e => report({ at: 'input', value: e.target.value })
    $('fruit').onchange = e => setTimeout(() => report({ at: 'fruit', value: e.target.value, html: e.target.cloneNode().outerHTML }), 100)
    $('orders').onclick = e => { e.preventDefault(); history.pushState({}, '', '/orders'); document.title = '订单' }
    $('ask').onclick = () => report({ at: 'ask', yes: confirm('要删除吗') })
    $('burst').onclick = () => { let i = 0; (function f() { $('n').textContent = ++i; document.body.style.background = 'hsl(' + i * 9 + ' 80% 80%)'; if (i < 40) requestAnimationFrame(f); else report({ at: 'still' }) })() }
    addEventListener('message', e => { if (e.data?.type === 'ping') window.parent.postMessage({ dshDesign: 1, type: 'pong', n: e.data.n }, '*') })
    </script></body></html>`
  const server = http.createServer(async (req, res) => {
    const loggedIn = /\bsid=ok\b/.test(req.headers.cookie ?? '')
    let body = ''
    for await (const chunk of req) body += chunk
    if (req.url === '/api/seen') { seen.push({ ...JSON.parse(body), loggedIn }); return res.end() }
    if (req.url === '/api/login') { res.setHeader('Set-Cookie', 'sid=ok; Path=/; HttpOnly'); return res.end() }
    if (req.url === '/api/me') return res.end(loggedIn ? '小郭' : '没登录')
    res.setHeader('Content-Type', 'text/html; charset=utf-8')
    res.end(PAGE)
  })
  server.on('upgrade', (req, socket) => {
    const accept = createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')
    socket.on('error', () => {}).resume()
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`)
    socket.write(Buffer.from([0x81, 3, ...Buffer.from('hot')]))
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => { server.closeAllConnections(); server.close() })
  const find = async (at, more = () => true) => until(() => seen.find(e => e.at === at && more(e)), 10_000)
  return { url: `http://127.0.0.1:${server.address().port}/`, seen, find }
}

function jpegSize(base64) {
  const bytes = Buffer.from(base64, 'base64')
  assert.equal(bytes.readUInt16BE(0), 0xffd8, 'a JPEG')
  for (let i = 2; ; i += 2 + bytes.readUInt16BE(i + 2)) {
    if (bytes[i + 1] >= 0xc0 && bytes[i + 1] <= 0xc3) return [bytes.readUInt16BE(i + 7), bytes.readUInt16BE(i + 5)]
  }
}

real('through the daemon and its preview proxy: frames, login, Chinese input, routes, real picker, then nothing left', async t => {
  const dev = await devServer(t)
  const paths = resolveStudioPaths({ mode: 'standalone', home: root, rootDir: path.join(process.env.DESIGN_STUDIO_HOME, 'e2e') })
  const workspace = path.join(root, 'app')
  fs.mkdirSync(workspace)
  const daemon = await startDaemon({ paths, idleMs: 0 })
  t.after(() => daemon.close())
  const { sessionId } = daemon.sessions.open({ workspace })
  const { structuredContent: { url } } = await daemon.host.callTool(sessionId, 'preview_page', { target: dev.url })
  assert.notEqual(new URL(url).port, new URL(dev.url).port, 'the preview proxy, not the dev server')

  const canvasHandle = 'a'.repeat(43)
  daemon.host.registerCanvas(sessionId, canvasHandle)
  const bridge = async (tool, args) => (await daemon.host.callTool(sessionId, tool, { canvasHandle, ...args }, { ui: true })).structuredContent
  const write = async (route, body) => { const reply = await bridge('studio_write', { route, body }); assert.equal(reply.status, 200, JSON.stringify(reply)); return reply.data }
  const input = event => write('live.input', { event })
  const click = async (x, y) => { for (const action of ['mouseMoved', 'mousePressed', 'mouseReleased']) await input({ type: 'mouse', action, x, y }) }
  const events = []
  let seq = 0, latest
  const poll = async () => {
    const { data } = await bridge('studio_read', { route: 'live.frame', query: { sinceSeq: seq } })
    events.push(...data.pickerEvents)
    if (data.changed) latest = data
    seq = data.seq
    return data
  }
  const picked = type => until(async () => { await poll(); return events.find(e => e.type === type) }, 10_000)

  const started = await write('live.start', { url, origin: daemon.runtime.consoleOrigin, width: 1000, height: 700 })
  assert.deepEqual([started.width, started.height, started.reused], [1000, 700, false])
  // 起步那一下，窗口还没撑到位的画面偶尔会先来一张，紧跟着就是对的
  await until(async () => { await poll(); return latest && jpegSize(latest.data).join() === '1000,700' })
  assert.equal(latest.mimeType, 'image/jpeg')
  const [profile] = profiles()
  assert.ok(profile)
  // Windows Chrome 用 lockfile，没有 POSIX SingletonLock 软链接
  const pid = process.platform === 'win32' ? 0 : Number(fs.readlinkSync(path.join(os.tmpdir(), profile, 'SingletonLock')).split('-').at(-1))
  if (pid) assert.ok(running(pid))

  const load = await dev.find('load')
  // macOS 无头 CI 虚拟机可能自带系统级「减弱动态效果」，这里核对普通顶层页属性；不强制 setEmulatedMedia 已由单测锁死
  assert.deepEqual([load.top, load.focus, load.loggedIn], [true, true, false], 'the app sees an ordinary top level page')
  assert.equal((await dev.find('hmr')).data, 'hot')
  await dev.find('animated')

  await click(100, 40)
  const login = await dev.find('login')
  assert.deepEqual([login.me, login.trusted, login.loggedIn], ['小郭', true, true])
  await click(100, 120)
  await input({ type: 'text', text: '你好，设计台' })
  assert.equal((await dev.find('input')).value, '你好，设计台')
  await input({ type: 'key', action: 'keyDown', key: '!', code: 'Digit1', modifiers: 8 })
  await dev.find('input', e => e.value === '你好，设计台!')
  await input({ type: 'key', action: 'keyDown', key: 'Backspace', code: 'Backspace' })
  await dev.find('input', e => e.value === '你好，设计台' && dev.seen.indexOf(e) > dev.seen.findIndex(x => x.value?.endsWith('!')))
  const select = process.platform === 'darwin' ? 4 : 2
  await input({ type: 'key', action: 'keyDown', key: 'a', code: 'KeyA', modifiers: select })
  await input({ type: 'text', text: '新的' })
  await dev.find('input', e => e.value === '新的')

  // 原生下拉框：展开的那层得在画面里，鼠标、键盘都选得了，选完页面上不留痕迹
  await poll()
  const shut = latest.data
  await click(100, 520)
  await until(async () => (await poll()).changed && latest.data !== shut)
  await input({ type: 'key', action: 'keyDown', key: 'ArrowDown', code: 'ArrowDown' })
  await input({ type: 'key', action: 'keyDown', key: 'Enter', code: 'Enter' })
  const fruit = await dev.find('fruit')
  assert.deepEqual([fruit.value, /ds-live/.test(fruit.html)], ['香蕉', false])

  await click(100, 200)
  await until(async () => new URL((await poll()).url).pathname === '/orders')
  await input({ type: 'nav', action: 'back' })
  await until(async () => new URL((await poll()).url).pathname === '/')
  await input({ type: 'nav', action: 'reload' })
  assert.equal((await dev.find('load', e => e !== load)).loggedIn, true, 'the login survives a reload')

  // 真的 picker.js：收得到画布的指令，选中的东西也回得来
  await picked('hello')
  events.length = 0
  await input({ type: 'picker', cmd: { type: 'pick' } })
  await click(100, 40)
  const { payload } = await picked('picked')
  assert.match(JSON.stringify(payload), /登录/)
  assert.equal(events.filter(e => e.type === 'picked').length, 1, 'once, not once per trusted origin')
  assert.equal(dev.seen.filter(e => e.at === 'login').length, 1, 'picking does not press the button')

  assert.equal((await write('live.start', { url })).reused, true)
  assert.deepEqual(await write('live.stop', {}), { ok: true, stopped: true })
  if (pid) assert.equal(running(pid), false)
  assert.deepEqual(profiles(), [])

  // 守护进程停下时，还开着的也一起收
  await write('live.start', { url })
  assert.equal(profiles().length, 1)
  await daemon.close()
  assert.deepEqual(profiles(), [])
})

real('without the picker: simulated messages, sharp frames, dialogs, popups, the last frame of a burst, and a killed browser', async t => {
  const dev = await devServer(t)
  const logs = []
  const live = createLiveView({ log: e => logs.push(e.message) })
  t.after(() => live.disposeAll())
  const input = async event => assert.deepEqual(await live.input({ sessionId: 's', event }), { ok: true })
  const click = async (x, y) => { for (const action of ['mousePressed', 'mouseReleased']) await input({ type: 'mouse', action, x, y }) }
  const frame = sinceSeq => live.frame({ sessionId: 's', sinceSeq })
  assert.equal((await live.start({ sessionId: 's', url: dev.url, width: 800, height: 600, dpr: 2 })).ok, true)
  const { width, height } = await until(async () => { const f = await frame(); return f.data && jpegSize(f.data).join() === '1600,1200' && f })
  assert.deepEqual([width, height], [800, 600])
  assert.equal((await dev.find('load')).dpr, 2)
  await dev.find('animated')

  const ping = async n => {
    await input({ type: 'picker', cmd: { type: 'ping', n } })
    assert.deepEqual((await until(async () => { const f = await frame(); return f.pickerEvents.length && f })).pickerEvents, [{ dshDesign: 1, type: 'pong', n }])
  }
  await ping('"\u2028')

  await click(100, 280)
  assert.equal((await dev.find('ask')).yes, false)
  assert.deepEqual((await frame()).dialogs, [{ type: 'confirm', message: '要删除吗' }])

  // 一阵连续的画面过后，停在最后那一张上
  const beforeBurst = (await frame()).seq
  await click(100, 440)
  await dev.find('still')
  let last
  await until(async () => {
    const a = await frame()
    if (!a.data || a.seq <= beforeBurst) return false
    await delay(600)
    const b = await frame()
    if (b.seq === a.seq) { last = b; return true }
  }, 8000)
  await input({ type: 'resize', width: 800, height: 601 })
  await input({ type: 'resize', width: 800, height: 600 })
  await until(async () => (await frame(last.seq)).height === 600, 5000)
  await until(async () => (await frame()).data === last.data, 3000)

  await click(100, 360)
  await until(async () => (await frame()).url === dev.url + 'popup')
  await dev.find('load', e => e.path === '/popup')
  await ping(2)
  await input({ type: 'nav', action: 'back' })
  await until(async () => (await frame()).url === dev.url)
  await delay(300)
  await ping(3)
  const settled = (await frame()).seq
  await input({ type: 'mouse', action: 'mouseMoved', x: 5, y: 5 })
  await click(100, 440)
  await until(async () => (await frame(settled)).changed, 5000)

  const [{ pid, profileDir }] = live.status().sessions
  process.kill(pid, 'SIGKILL')
  await until(() => live.status().sessions.length === 0)
  await until(() => !fs.existsSync(profileDir))
  assert.deepEqual(logs, ['Live view browser exited'])
  assert.equal((await live.start({ sessionId: 's', url: dev.url })).ok, true)
  const down = await live.start({ sessionId: 'down', url: 'http://127.0.0.1:1/' })
  assert.equal(down.code, 'nav-failed')
  assert.deepEqual(live.status().sessions.map(s => s.sessionId), ['s'])
  const again = live.status().sessions[0]
  await live.disposeAll()
  assert.deepEqual([running(again.pid), profiles()], [false, []])
})

real('a real page cannot take the user off this computer: link, redirect, refresh, script, history and a loop', async t => {
  // foo.localhost 在 Chrome 里就是本机，不用联网也有一个「站外」
  const heard = []
  let trips = 0 // 整页去了站外几次，嵌着的不算
  const offsite = http.createServer((req, res) => {
    if (req.url.startsWith('/key')) { heard.push(req.url); return res.end() }
    if (req.url === '/') trips++
    res.setHeader('Content-Type', 'text/html')
    res.end(`<body style="background:#f00"><input autofocus><script>for (const type of ['keydown', 'input', 'mousedown']) addEventListener(type, e => fetch('/key?' + type), true); fetch('/key?load')</script>`)
  })
  let scripted = false
  const site = http.createServer((req, res) => {
    const away = `http://foo.localhost:${offsite.address().port}/`
    if (req.url === '/302') return res.writeHead(302, { Location: away }).end()
    res.setHeader('Content-Type', 'text/html')
    let extra = ''
    if (req.url === '/refresh') extra = `<meta http-equiv="refresh" content="0;url=${away}">`
    else if (req.url === '/loop') extra = `<script>setTimeout(() => location.href = '${away}', 100)</script>`
    else if (req.url === '/script' && !scripted) {
      scripted = true
      extra = `<script>addEventListener('click', () => location.replace('${away}'), { once: true })</script>`
    }
    res.end(`<title>${req.url}</title>${extra}<body style="margin:0"><a href="${away}" style="position:absolute;width:200px;height:50px">out</a><a href="/302" style="position:absolute;top:60px;width:200px;height:50px">sso</a><input style="position:absolute;top:120px">
      <iframe src="${away}frame" style="position:absolute;top:200px"></iframe>`)
  })
  for (const server of [offsite, site]) await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => { for (const server of [offsite, site]) { server.closeAllConnections(); server.close() } })
  const home = `http://127.0.0.1:${site.address().port}/`
  const live = createLiveView()
  t.after(() => live.disposeAll())
  const input = event => live.input({ sessionId: 's', event })
  const start = url => live.start({ sessionId: 's', url, width: 600, height: 400 })
  const loads = () => heard.filter(url => url === '/key?load').length
  const urls = new Set(), dialogs = []
  const back = async (n, address = home) => {
    await until(async () => {
      // 一路上都在打字：一个键也不能落到外面
      await input({ type: 'text', text: 'hunter2' })
      const frame = await live.frame({ sessionId: 's' })
      urls.add(frame.url)
      dialogs.push(...frame.dialogs ?? [])
      return dialogs.length === n && frame.url === address && (await input({ type: 'mouse', action: 'mouseMoved', x: 5, y: 5 })).ok
    }, 10_000)
  }
  assert.equal((await start(home)).ok, true)
  await until(() => loads() === 1) // 页面里嵌着的外站照样能用，拦的只是整页跳走
  for (const [n, y] of [[1, 25], [2, 85]]) {
    for (const action of ['mousePressed', 'mouseReleased']) await input({ type: 'mouse', action, x: 50, y })
    await back(n)
  }
  // 站外那条还没载完就被带回来的话，Chrome 会把它从历史里换掉，剩几条说不准（一定不去的那条另有假浏览器的测试）：
  // 这里只管一直往回退，要么被拒，要么还在本机，一次都没再出去
  const visits = trips
  for (let step = 0; step < 4; step++) {
    const { code } = await input({ type: 'nav', action: 'back' })
    assert.ok(code === undefined || code === 'bad-url', code)
    await delay(100)
    await back(2)
  }
  assert.equal(trips, visits)
  assert.equal((await start(home + '302')).code, 'offsite-blocked')
  await live.stop({ sessionId: 's' })
  assert.equal((await start(home + '302')).code, 'offsite-blocked')
  assert.deepEqual(live.status().sessions, [])

  assert.equal((await start(home + 'script')).ok, true)
  dialogs.length = 0
  for (const action of ['mousePressed', 'mouseReleased']) await input({ type: 'mouse', action, x: 250, y: 25 })
  await back(1, home + 'script')
  await live.stop({ sessionId: 's' })
  for (const loop of ['loop', 'refresh']) {
    const opened = await start(home + loop)
    if (opened.ok) {
      const code = async () => { await input({ type: 'text', text: 'hunter2' }); return (await live.frame({ sessionId: 's' })).code }
      await until(async () => await code() === 'offsite-blocked', 15_000)
      assert.equal((await input({ type: 'text', text: 'x' })).code, 'offsite-blocked')
    } else assert.equal(opened.code, 'offsite-blocked')
    await live.stop({ sessionId: 's' })
  }
  assert.ok([...urls].every(url => url.startsWith(home)), JSON.stringify([...urls]))
  assert.deepEqual(heard.filter(url => url !== '/key?load'), [], 'nothing was typed or clicked off this computer')
})

real('a host process that exits or is killed takes its browser with it', async t => {
  const dev = await devServer(t)
  const script = `const { createLiveView } = await import(${JSON.stringify(new URL('../lib/standalone/live-view.js', import.meta.url).href)})
    const live = createLiveView()
    await live.start({ sessionId: 's', url: ${JSON.stringify(dev.url)} })
    process.stdin.once('data', () => process.exit(0))
    console.log(JSON.stringify(live.status().sessions[0]))`
  async function host(end) {
    const child = spawn(process.execPath, ['--input-type=module', '-e', script], { stdio: ['pipe', 'pipe', 'inherit'] })
    t.after(() => child.kill('SIGKILL'))
    const session = JSON.parse(String((await new Promise(resolve => child.stdout.once('data', resolve)))))
    const exited = new Promise(resolve => child.once('exit', resolve))
    end(child)
    await exited
    await until(() => !running(session.pid), 10_000)
    return session.profileDir
  }
  const [exited, killed] = await Promise.all([host(child => child.stdin.write('x')), host(child => child.kill('SIGKILL'))])
  await until(() => !fs.existsSync(exited))
  // 被强杀的来不及删，下一个开动态预览的顺手收掉
  const live = createLiveView()
  t.after(() => live.disposeAll())
  await live.start({ sessionId: 's', url: dev.url })
  await until(() => !fs.existsSync(killed), 10_000)
})
