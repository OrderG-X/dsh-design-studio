/**
 * 接口准入：谁能调 /dsh-design-studio/api/*
 *   node test/test-admission.mjs
 *
 * 三种来源要分开对待：
 *   1. 新版 DSH（WebServer 准入，默认 auth: 'required'）—— handler 拿到已验过登录与来源的 Peer，直接放行；
 *      这条路径是「局域网 IP / 域名反代打开 DSH」能用的前提（否则右侧栏轮询全 403，用户看到「连不上预览」）。
 *   2. 老版本 DSH —— connection 服务还有 requestRejection，照旧交给它判断。
 *   3. 都没有 —— 只认本机，跨站一律拒（兜底不放松）。
 *
 * 不起 DSH：假 ctx + 直接调注册进去的 handler。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { EventEmitter } from 'node:events'
import { studio } from '../lib/tools/shared.js'

let pass = 0
let fail = 0
function check(name, ok, extra = '') {
  if (ok) { pass++; console.log(`✓ ${name}`) } else { fail++; console.log(`✗ ${name} ${extra}`) }
}

// 插件把「每个会话预览什么」写在 ~/.dsh 下（STORE_FILE 在模块加载时算），先挪开，别碰真实目录
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'dsp-admit-home-'))
process.env.HOME = home
process.env.USERPROFILE = home

const routes = new Map()
const disposers = []
/** 老版本 DSH 的 connection：设成 null 表示新版（没有 requestRejection） */
let legacy = null
const ctx = {
  logger: { warn() {} },
  effect(fn) { const d = fn(); if (typeof d === 'function') disposers.push(d); return () => {} },
  get(k) { return k === 'connection' ? legacy : null },
  on() {},
  webServer: {
    // 从局域网 IP 访问时的样子（不是 loopback）
    getOrigin: () => 'http://192.168.168.226:3080',
    register: (r) => { routes.set(r.path.replace('/dsh-design-studio/api/', ''), r.handler); return () => {} },
  },
}

const { apply } = await import('../lib/index.js')
apply(ctx)
const state = routes.get('state')
if (!state) {
  console.log('✗ 插件没起来（没有 state 路由）')
  process.exit(1)
}

/** 发一次请求；peer 有值就是新版 DSH 准入过的样子 */
function call({ remoteAddress = '192.168.168.226', host = '192.168.168.226:3080', headers = {}, peer } = {}) {
  return new Promise((resolve) => {
    const res = {
      headersSent: false,
      writeHead(code, h) { this.status = code; this.headers = h || {}; this.headersSent = true },
      setHeader() {}, getHeader() {},
      end(b) { resolve({ status: this.status, headers: this.headers, body: b ? String(b) : '', raw: b }) },
    }
    const req = { url: '/dsh-design-studio/api/state?session=t', method: 'GET', headers: { host, ...headers }, socket: { remoteAddress } }
    Promise.resolve(state(req, res, peer)).catch((e) => resolve({ status: 0, headers: {}, body: '', error: e.message }))
  })
}
const okJson = (r) => r.status === 200 && (() => { try { return typeof JSON.parse(r.body) === 'object' } catch { return false } })()

// ── 兜底：没有 Peer、也不是本机来源 → 照旧拒绝（修复不能把这条路放开）──
const lanNoPeer = await call()
check('局域网来源、没有 Peer：仍然 403（兜底不放松）', lanNoPeer.status === 403 && JSON.parse(lanNoPeer.body).error === 'forbidden', `${lanNoPeer.status} ${lanNoPeer.body}`)

const cross = await call({ headers: { 'sec-fetch-site': 'cross-site' } })
check('跨站、没有 Peer：403', cross.status === 403, String(cross.status))

const loop = await call({ remoteAddress: '127.0.0.1', host: '127.0.0.1:3080' })
check('本机来源、没有 Peer：照旧放行（老行为不变）', okJson(loop), `${loop.status} ${loop.body.slice(0, 80)}`)

// ── 新版 DSH：handler 收到准入 Peer → 放行（这一条就是局域网 / 反代能用的关键）──
const lanPeer = await call({ peer: { id: 'peer-1', principal: { kind: 'owner' } } })
check('局域网来源、有准入 Peer：放行（修复点）', okJson(lanPeer), `${lanPeer.status} ${lanPeer.body.slice(0, 80)}`)

const crossPeer = await call({ headers: { 'sec-fetch-site': 'cross-site' }, peer: { id: 'peer-1', principal: { kind: 'owner' } } })
check('有准入 Peer 时不再按本机的规矩拦（来源已由 DSH 验过）', okJson(crossPeer), `${crossPeer.status} ${crossPeer.body.slice(0, 80)}`)

const proxyPeer = await call({ remoteAddress: '172.25.0.2', host: 'chat.example.com', peer: { id: 'peer-2', principal: { kind: 'owner' } } })
check('反代来源、有准入 Peer：放行', okJson(proxyPeer), `${proxyPeer.status} ${proxyPeer.body.slice(0, 80)}`)

// ── 准入了、但不是主人（以后 DSH 的访客之类）：设计台不让进，连本机来源也一样 ──
const guest = await call({ peer: { id: 'peer-4', principal: { kind: 'guest' } } })
check('有 Peer 但不是主人：403', guest.status === 403, `${guest.status} ${guest.body.slice(0, 80)}`)
const guestLoop = await call({ remoteAddress: '127.0.0.1', host: '127.0.0.1:3080', peer: { id: 'peer-5', principal: { kind: 'guest' } } })
check('不是主人、从本机来：也 403（不退回本机兜底）', guestLoop.status === 403, `${guestLoop.status}`)
const bare = await call({ peer: { id: 'peer-6' } })
check('Peer 没写身份：403', bare.status === 403, `${bare.status}`)

// ── 老版本 DSH：connection.requestRejection 还在，照旧听它的 ──
let seen = 0
legacy = { requestRejection: () => { seen++; return 0 }, trustedHosts: [] }
const legacyAllow = await call()
check('老版本 DSH：requestRejection 放行 → 200', okJson(legacyAllow) && seen === 1, `${legacyAllow.status} seen=${seen}`)

let rejected = 0
legacy = { requestRejection: () => { rejected++; return 403 }, trustedHosts: [] }
const legacyDeny = await call()
check('老版本 DSH：requestRejection 拒绝 → 403', legacyDeny.status === 403 && rejected === 1, `${legacyDeny.status} rejected=${rejected}`)

let called = 0
legacy = { requestRejection: () => { called++; return 0 }, trustedHosts: [] }
const peerWins = await call({ peer: { id: 'peer-3', principal: { kind: 'owner' } } })
check('有准入 Peer 时不再走老 connection 那套', okJson(peerWins) && called === 0, `${peerWins.status} called=${called}`)

// ── #40 /api/browser 路由（权限、配置热生效、持久化与清空） + #41 /api/look 降级抓图回传 ──
function callRoute(name, { method = 'GET', query = '', body = null, peer = { id: 'peer-1', principal: { kind: 'owner' } } } = {}) {
  const fn = routes.get(name)
  return new Promise((resolve) => {
    const res = {
      headersSent: false,
      writeHead(code, h) { this.status = code; this.headers = h || {}; this.headersSent = true },
      setHeader() {}, getHeader() {},
      end(b) { resolve({ status: this.status, headers: this.headers, body: b ? String(b) : '', raw: b }) },
    }
    const req = new EventEmitter()
    req.url = `/dsh-design-studio/api/${name}${query}`
    req.method = method
    req.headers = { host: '127.0.0.1:3080', 'content-type': 'application/json' }
    req.socket = { remoteAddress: '127.0.0.1' }
    req.destroy = () => {}
    Promise.resolve(fn(req, res, peer)).catch((e) => resolve({ status: 0, headers: {}, body: '', error: e.message }))
    if (body !== null) {
      queueMicrotask(() => {
        req.emit('data', Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)))
        req.emit('end')
      })
    }
  })
}

legacy = null
const legacyGet = await callRoute('browser', { peer: null })
const legacyPosts = await Promise.all([{ path: '' }, { test: true }].map((body) =>
  callRoute('browser', { method: 'POST', body, peer: null })))
check('#40 仅 loopback 的老宿主可以 GET，保存和测试都拒绝', legacyGet.status === 200 && legacyPosts.every((r) => r.status === 403))
legacy = { requestRejection: () => 401, trustedHosts: [] }
check('#40 connection 拒绝的浏览器设置请求返回 401', (await callRoute('browser', { method: 'POST', body: { path: '' }, peer: null })).status === 401)
legacy = { requestRejection: () => 0, trustedHosts: [] }
check('#40 connection 准入后可以保存浏览器设置', (await callRoute('browser', { method: 'POST', body: { path: '' }, peer: null })).status === 200)
legacy = null

const brGuest = await callRoute('browser', { peer: { id: 'g', principal: { kind: 'guest' } } })
check('#40 /api/browser 拒绝非主人访客（403）', brGuest.status === 403, String(brGuest.status))
const brGet = await callRoute('browser', { method: 'GET' })
check('#40 /api/browser GET 返回探测结构', brGet.status === 200 && typeof JSON.parse(brGet.body).available === 'boolean', brGet.body)
const brBad = await callRoute('browser', { method: 'POST', body: { path: '/definitely/not/a/real/chrome' } })
check('#40 /api/browser POST 无效路径拒存（400）', brBad.status === 400 && /路径不存在/.test(brBad.body), `${brBad.status} ${brBad.body}`)

const fakeBin = path.join(home, 'fake-chromium')
fs.writeFileSync(fakeBin, '#!/bin/sh\nexit 0\n', { mode: 0o755 })
const brSave = await callRoute('browser', { method: 'POST', body: { path: fakeBin } })
const brSavedData = JSON.parse(brSave.body)
const savedSettings = JSON.parse(fs.readFileSync(path.join(home, '.dsh', 'cache', 'dsh-design-studio-settings.json'), 'utf8'))
check('#40 /api/browser POST 合法路径立即热生效并持久化（免重启）',
  brSave.status === 200 && brSavedData.ok === true && brSavedData.bin === fakeBin && brSavedData.source === 'custom' &&
  studio.browser.bin() === fakeBin && savedSettings.browserPath === fakeBin,
  `${brSave.status} ${brSave.body}`)

const malformed = await Promise.all([{}, { path: 1 }, { path: '', test: 'yes' }, { path: null, test: true }, { test: false }, 'null'].map((body) =>
  callRoute('browser', { method: 'POST', body })))
check('#40 无效请求返回 400，保留已保存路径', malformed.every((x) => x.status === 400) && studio.browser.bin() === fakeBin &&
  JSON.parse(fs.readFileSync(path.join(home, '.dsh', 'cache', 'dsh-design-studio-settings.json'), 'utf8')).browserPath === fakeBin)
const realTestBin = studio.browser.testBin
studio.browser.testBin = async (candidate) => ({ ok: true, candidate })
try {
  const autoTest = await callRoute('browser', { method: 'POST', body: { test: true } })
  check('#40 省略路径可测试自动探测，当前路径不会被清空', autoTest.status === 200 && JSON.parse(autoTest.body).candidate === '' && studio.browser.bin() === fakeBin)
} finally { studio.browser.testBin = realTestBin }

const brReset = await callRoute('browser', { method: 'POST', body: { path: '' } })
const brResetData = JSON.parse(brReset.body)
check('#40 /api/browser POST 空路径恢复自动探测并清空设置',
  brReset.status === 200 && brResetData.ok === true && brResetData.custom === '' && studio.browser.info().custom === '',
  brReset.body)

// 动效资产随插件安装，第二次请求走同一份清单和主题 Buffer。
{
  const read = fs.readFileSync
  let reads = 0
  fs.readFileSync = (file, ...args) => {
    if (String(file).includes(path.join('assets', 'motion') + path.sep)) reads++
    return read(file, ...args)
  }
  try {
    const list = await callRoute('motion')
    const first = JSON.parse(list.body).list[0]
    const query = '?f=' + first.id + '.html'
    const light = await callRoute('motion', { query })
    const dark = await callRoute('motion', { query: query + '&theme=dark' })
    const warmReads = reads
    const again = await callRoute('motion')
    const lightAgain = await callRoute('motion', { query })
    const darkAgain = await callRoute('motion', { query: query + '&theme=dark' })
    check('动效清单与两种主题预热后零读盘，复用原来的 Buffer', warmReads > 0 && reads === warmReads &&
      first.rev.length === 10 && list.body === again.body && light.raw === lightAgain.raw && dark.raw === darkAgain.raw &&
      /<html data-theme="dark"/.test(dark.body) && !/<html data-theme="dark"/.test(light.body))
    const strictMotionCsp = (resp) => {
      const csp = String(resp.headers?.['Content-Security-Policy'] || resp.headers?.['content-security-policy'] || '')
      const sb = csp.split(';').map((s) => s.trim()).find((s) => /^sandbox(?:\s|$)/i.test(s)) || ''
      const tokens = sb.split(/\s+/).slice(1)
      return tokens.length === 1 && tokens[0] === 'allow-scripts' && /default-src 'none'/.test(csp) && /frame-ancestors 'self'/.test(csp)
    }
    const clientSrc = fs.readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8')
    const motionStage = clientSrc.slice(clientSrc.indexOf('function MotionStage('), clientSrc.indexOf('function usePlayIO('))
    check('#48 动效路由明暗响应头 CSP sandbox 必须精确只有 allow-scripts（禁 allow-same-origin），与客户端 iframe 双端契约一致',
      strictMotionCsp(light) && strictMotionCsp(dark) && motionStage.includes("sandbox: 'allow-scripts allow-same-origin'"),
      JSON.stringify({ light: light.headers?.['Content-Security-Policy'], dark: dark.headers?.['Content-Security-Policy'] }))
  } finally { fs.readFileSync = read }
}

const session = 's-look'
const poll = async (sid = session) => JSON.parse((await callRoute('state', { query: '?session=' + sid })).body)
const postLook = (lk, extra) => callRoute('look', { method: 'POST', body: { session, id: lk.id, targetKey: lk.targetKey, ...extra } })
const openedDir = fs.mkdtempSync(path.join(home, 'look-design-'))
fs.writeFileSync(path.join(openedDir, 'home.html'), '<h1>首页</h1>')
const opened = await callRoute('open', { method: 'POST', body: { session, target: openedDir } })
check('#41 预览打开成功并取得 targetKey', opened.status === 200 && !!JSON.parse(opened.body).targetKey, opened.body)

// 滑块仍按文件元数据复用缓存；便签必须核对内容（Windows 同一时间戳内可能改写等长文本）。
// 已知签名的标注只回 same，内容变化后必须读到新的签名和数据。
{
  const tweakFile = path.join(openedDir, 'tweaks.json')
  const annotationsFile = path.join(openedDir, 'annotations.json')
  fs.writeFileSync(tweakFile, '[]')
  const initialNotes = JSON.stringify([{ id: 'n1', page: 'home.html', title: 'A' }])
  fs.writeFileSync(annotationsFile, initialNotes)
  studio.annotations++
  const read = fs.readFileSync
  let tweakReads = 0, annotationReads = 0
  fs.readFileSync = (file, ...args) => {
    if (file === tweakFile) tweakReads++
    if (file === annotationsFile) annotationReads++
    return read(file, ...args)
  }
  try {
    const sid = 'state-cache'
    await callRoute('open', { method: 'POST', body: { session: sid, target: openedDir } })
    fs.utimesSync(annotationsFile, 1700000000, 1700000000)
    const first = await poll(sid)
    const afterFirst = { tweaks: tweakReads, notes: annotationReads }
    const repeated = JSON.parse((await callRoute('state', { query: `?session=${sid}&an=${first.annotations.sig}` })).body)
    check('轮询缓存：滑块不重读，便签核对一次内容，已知签名只回 same',
      tweakReads === afterFirst.tweaks && afterFirst.tweaks === 1 && annotationReads === afterFirst.notes + 1 &&
      repeated.annotations.same && repeated.tweaks?.list.length === 0, JSON.stringify({ afterFirst, tweakReads, annotationReads }))
    const original = fs.statSync(annotationsFile)
    fs.writeFileSync(annotationsFile, initialNotes.replace('"A"', '"B"'))
    fs.utimesSync(annotationsFile, original.atime, original.mtime)
    const changed = await poll(sid)
    check('便签等长改写并恢复原修改时间时仍读到 B 和新内容签名',
      fs.statSync(annotationsFile).size === original.size && fs.statSync(annotationsFile).mtimeMs === original.mtimeMs && changed.annotations.sig !== first.annotations.sig &&
      changed.annotations.list[0]?.title === 'B')
    const beforeBroken = { tweaks: tweakReads, notes: annotationReads }
    fs.writeFileSync(tweakFile, '{broken')
    fs.writeFileSync(annotationsFile, '{broken')
    const edited = await poll(sid)
    check('改写损坏 JSON 后读到新签名和错误，未使用旧解析结果',
      tweakReads === beforeBroken.tweaks + 1 && annotationReads === beforeBroken.notes + 1 &&
      edited.tweaks.errors.length === 1 && edited.annotations.sig !== changed.annotations.sig && edited.annotations.errors.length === 1,
      JSON.stringify({ beforeBroken, tweakReads, annotationReads }))
  } finally {
    fs.readFileSync = read
    studio.annotations--
  }
}

const realNow = Date.now
const requestLook = studio.look
const unpolled = await Promise.race([requestLook(session, {}, 1000), new Promise((resolve) => setTimeout(() => resolve('waiting'), 50))])
check('#41 侧栏从未轮询时立即结束抓图降级', unpolled === null)
const snap = await poll()
try {
  const now = realNow()
  Date.now = () => now + 5100
  check('#41 侧栏轮询超过 5 秒时立即结束抓图降级', await requestLook(session, {}, 50) === null)
} finally { Date.now = realNow }

const validJpg = fs.readFileSync(new URL('../assets/hero-sm.jpg', import.meta.url))
const goodShot = { key: 'home.html', label: '首页', w: 390, h: 3200, actualH: 4860, capturedH: 3200, truncated: true, data: validJpg.toString('base64') }

const lookPending = requestLook(session, { screens: ['home.html'], full: true }, 5000)
const { lookReq } = await poll()
check('#41 GET /api/state 暴露挂起的 lookReq', !!(lookReq?.id && lookReq.screens[0] === 'home.html' && lookReq.full && lookReq.targetKey === snap.targetKey))
const held = await postLook(lookReq, { error: 'history preview is unavailable' })
const stale = await postLook(lookReq, { targetKey: 'stale-history', shots: [goodShot] })
const good = await postLook(lookReq, { shots: [goodShot] })
const result = (await lookPending)?.shots?.[0]
check('#41 历史窗口报错或目标过时后，当前预览仍可交回 JPEG 和截断尺寸', JSON.parse(held.body).held &&
  JSON.parse(stale.body).reason === 'moved' && JSON.parse(good.body).ok && result?.jpg.equals(validJpg) &&
  result.actualH === 4860 && result.capturedH === 3200 && result.truncated)

const invalidPending = requestLook(session, {}, 5000)
const invalidReq = (await poll()).lookReq
const invalid = await postLook(invalidReq, { shots: [
  { ...goodShot, data: validJpg.subarray(0, -2).toString('base64') },
  { ...goodShot, data: '!' + goodShot.data.slice(1) },
] })
check('#41 无 EOI 或非法 base64 立即返回错误', JSON.parse(invalid.body).reason === 'invalid-images' && /JPEG/.test((await invalidPending)?.error))

{
  const pending = requestLook(session, {}, 5000)
  const req = (await poll()).lookReq
  const bytes = Buffer.alloc(6 * 1024 * 1024)
  validJpg.copy(bytes, 0, 0, 2)
  // Fill the size gap with well-formed JPEG application segments.
  const padding = bytes.length - validJpg.length
  const segments = Math.ceil(padding / 65536)
  let at = 2
  for (let i = 0; i < segments; i++) {
    const len = Math.ceil((padding + 2 - at) / (segments - i))
    bytes.writeUInt16BE(0xffef, at)
    bytes.writeUInt16BE(len - 2, at + 2)
    at += len
  }
  validJpg.copy(bytes, at, 2)
  const data = bytes.toString('base64')
  const sent = await postLook(req, { shots: Array.from({ length: 4 }, (_, i) => ({ key: 'page-' + i, data })) })
  check('#41 四张达到单图上限的 JPEG 可装进同一次请求', JSON.parse(sent.body).ok && (await pending)?.shots.length === 4)
}

const errPending = requestLook(session, {}, 5000)
const errReq = (await poll()).lookReq
const errAt = performance.now()
const err = await postLook(errReq, { shots: [{ key: 'home.html', error: 'capture failed' }] })
const errResolved = await errPending
check('#41 单屏抓图失败只等待短暂的窗口竞争期', JSON.parse(err.body).held &&
  errResolved?.shots[0].error === 'capture failed' && performance.now() - errAt < 3500)

const slow = requestLook(session, { screens: ['home.html'] }, 400)
const queued = requestLook(session, { screens: ['home.html'], dark: true }, 40)
const slowReq = (await poll()).lookReq
const timedOut = await queued
check('#41 深浅色请求分别排队，从入队起计时', !slowReq.dark && timedOut === null && (await poll()).lookReq?.id === slowReq.id)
const stillQueued = requestLook(session, { screens: ['home.html'], dark: true }, 5000)
await callRoute('close', { method: 'POST', body: { session } })
check('#41 关闭预览取消当前和排队的请求', await slow === null && await stillQueued === null && !(await poll()).lookReq)

await callRoute('open', { method: 'POST', body: { session, target: openedDir } })
await poll()
const moved = requestLook(session, {}, 5000)
const movedReq = (await poll()).lookReq
studio.tracker.clear(session)
const movedPost = await postLook(movedReq, { shots: [goodShot] })
check('#41 即使当前 targetKey 为空，也作废旧图', JSON.parse(movedPost.body).reason === 'moved' && /切换/.test((await moved)?.error))

await poll()
const disposing = requestLook(session, {}, 5000)
const afterDispose = requestLook(session, { dark: true }, 5000)
for (const d of disposers) { try { d() } catch { /* 收尾 */ } }
check('#41 卸载取消挂起图，旧引用不会再创建请求', await disposing === null && await afterDispose === null && await requestLook(session) === null)
fs.rmSync(home, { recursive: true, force: true })

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
