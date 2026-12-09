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
      end(b) { resolve({ status: this.status, headers: this.headers, body: b ? String(b) : '' }) },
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
      end(b) { resolve({ status: this.status, headers: this.headers, body: b ? String(b) : '' }) },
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

const brReset = await callRoute('browser', { method: 'POST', body: { path: '' } })
const brResetData = JSON.parse(brReset.body)
check('#40 /api/browser POST 空路径恢复自动探测并清空设置',
  brReset.status === 200 && brResetData.ok === true && brResetData.custom === '' && studio.browser.info().custom === '',
  brReset.body)

// #41 /api/look：挂起 studio.look → GET /api/state 带 lookReq → POST /api/look 拒非法字节、收合法 JPEG 并唤醒
const lookPending = studio.look('s-look', { screens: ['home.html'], full: true }, 5000)
const stWithLook = await callRoute('state', { method: 'GET', query: '?session=s-look' })
const lookReq = JSON.parse(stWithLook.body).lookReq
check('#41 GET /api/state 暴露挂起的 lookReq', !!(lookReq && lookReq.id && lookReq.screens[0] === 'home.html' && lookReq.full === true), stWithLook.body)

const badImgRes = await callRoute('look', { method: 'POST', body: { session: 's-look', id: lookReq.id, shots: [{ key: 'home.html', w: 390, h: 844, data: Buffer.from('not-jpeg').toString('base64') }] } })
check('#41 POST /api/look 过滤非 JPEG 字节并继续等待有效结果（held: true）', badImgRes.status === 200 && JSON.parse(badImgRes.body).held === true, badImgRes.body)

const validJpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0xff, 0xd9])
const goodImgRes = await callRoute('look', { method: 'POST', body: { session: 's-look', id: lookReq.id, shots: [{ key: 'home.html', label: '首页', w: 390, h: 844, data: validJpg.toString('base64') }] } })
const resolvedLook = await lookPending
check('#41 POST /api/look 回传合法 JPEG 唤醒 studio.look',
  goodImgRes.status === 200 && JSON.parse(goodImgRes.body).ok === true &&
  resolvedLook && resolvedLook.shots.length === 1 && Buffer.isBuffer(resolvedLook.shots[0].jpg) && resolvedLook.shots[0].jpg.equals(validJpg),
  JSON.stringify({ good: goodImgRes.body, resolved: resolvedLook }))

// 审查回归：单屏报错立刻唤醒不挂死 + targetKey 不一致拒绝防串图
const errPending = studio.look('s-look-err', { screens: ['home.html'], targetKey: 'dir-A' }, 5000)
const errReq = JSON.parse((await callRoute('state', { method: 'GET', query: '?session=s-look-err' })).body).lookReq
const errPost = await callRoute('look', { method: 'POST', body: { session: 's-look-err', id: errReq.id, targetKey: 'dir-A', shots: [{ key: 'home.html', error: 'capture failed' }] } })
const errResolved = await errPending
check('#41 审查回归：单屏抓图报错立刻唤醒不挂起', errPost.status === 200 && JSON.parse(errPost.body).ok === true && errResolved?.shots?.[0]?.error === 'capture failed', JSON.stringify({ errPost: errPost.body, errResolved }))

const movePending = studio.look('s-look-mv', { screens: ['home.html'], targetKey: 'dir-A' }, 5000)
const moveReq = JSON.parse((await callRoute('state', { method: 'GET', query: '?session=s-look-mv' })).body).lookReq
const movePost = await callRoute('look', { method: 'POST', body: { session: 's-look-mv', id: moveReq.id, targetKey: 'dir-B', shots: [{ key: 'home.html', data: validJpg.toString('base64') }] } })
const moveResolved = await movePending
check('#41 审查回归：targetKey 不匹配拒绝并作废，不把别的项目当这次截图',
  movePost.status === 200 && JSON.parse(movePost.body).reason === 'moved' && moveResolved?.shots?.length === 0 && /切换/.test(moveResolved?.error || ''),
  JSON.stringify({ movePost: movePost.body, moveResolved }))

for (const d of disposers) { try { d() } catch { /* 收尾 */ } }
fs.rmSync(home, { recursive: true, force: true })

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
