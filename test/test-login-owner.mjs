/**
 * 登录状态跟着项目走（lib/index.js 的 claimLogin）：同一个端口上换了项目、换了会话，谁的登录归谁。
 * 跑法：node test/test-login-owner.mjs
 */
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { EventEmitter } from 'node:events'

let pass = 0, fail = 0
const check = (name, ok, extra = '') => { ok ? pass++ : fail++; console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : ' ' + extra}`) }

const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-owner-')))
const [home, A, B] = ['home', 'a', 'b'].map((x) => { const d = path.join(base, x); fs.mkdirSync(d); fs.writeFileSync(path.join(d, 'package.json'), '{}'); return d })
process.env.HOME = process.env.USERPROFILE = home
const routes = new Map(), offs = []
const ctx = {
  logger: { warn() {} }, on() {}, get: () => null,
  effect(fn) { const d = fn(); if (typeof d === 'function') offs.push(d); return () => {} },
  webServer: { getOrigin: () => 'http://127.0.0.1:3080', register: (r) => { routes.set(r.path.replace('/dsh-design-studio/api/', ''), r.handler); return () => {} } },
}
const devs = []
const server = async () => { const s = http.createServer((q, r) => { r.setHeader('Content-Type', 'text/html'); r.end('<!doctype html><title>x</title>') }); await new Promise((r) => s.listen(0, '127.0.0.1', r)); devs.push(s); return s.address().port }
const { apply, studio } = await import('../lib/index.js')
apply(ctx)
const pick = (session, project) => new Promise((resolve) => {
  const req = Object.assign(new EventEmitter(), { url: '/dsh-design-studio/api/before', method: 'POST', headers: { host: '127.0.0.1:3080', 'content-type': 'application/json' }, socket: { remoteAddress: '127.0.0.1' } })
  const res = { writeHead(c) { this.status = c; this.headersSent = true }, setHeader() {}, getHeader() {}, end(b) { resolve(JSON.parse(String(b))) } }
  routes.get('before')(req, res, { id: 'p', principal: { kind: 'owner' } })
  req.emit('data', Buffer.from(JSON.stringify({ session, project }))); req.emit('end')
})
const cwd = (id, dir) => studio.tracker.observe(id, { type: 'tool/result', data: { meta: { cwd: dir } } })
const open = async (id, port, at = '/') => { await studio.tracker.setTarget(id, { kind: 'proxy', port, path: at }); return studio.tracker.snapshot(id).origin }
/** 右侧栏载了一页：记下它是哪一期的，之后拿它交登录 */
const load = async (origin) => { const era = Number(/"era":(\d+)/.exec(await (await fetch(origin + '/__dsh_design__/picker.js')).text())[1]); return (tok) => fetch(origin + '/__dsh_design__/login', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', Cookie: 'tok=' + tok }, body: JSON.stringify({ names: [], local: [], session: [], era }) }).then((r) => r.status) }
const now = (origin) => studio.loginFor(origin)?.cookies[0]?.value || ''
try {
  {
    const port = await server()
    cwd('s1', A)
    const o = await open('s1', port), oldPage = await load(o)
    await oldPage('A')
    const first = now(o), sw = await pick('s1', B), cleared = now(o), late = await oldPage('A')
    check('挑了别的项目：登录清掉，旧页面再交来的不收', first === 'A' && sw.switched === true && cleared === '' && late === 409 && now(o) === '', JSON.stringify([first, sw, cleared, late]))
    const page = await load(o)
    await page('B')
    await open('s1', port, '/orders')
    const same = now(o)
    check('挑完项目登录了，模型再换几屏看：登录还在', same === 'B' && await page('B') === 204, same)
    cwd('s2', A)
    await open('s2', port)
    check('另一个会话开在原来的项目里、看同一个端口：拿不到这份登录', now(o) === '', now(o))
    const p2 = await load(o); await p2('A2')
    check('它重新载过以后，登录照常收', now(o) === 'A2')
    await pick('s1', B)
    check('原来那个会话再挑一次同一个项目：不会反过来拿到别人的', now(o) === '', now(o))
  }
  {
    const port = await server()
    const o = await open('s7', port), page = await load(o)
    await page('S7')
    cwd('s7', A)
    await open('s7', port, '/orders')
    check('先开了端口、后来才知道会话开在哪：不当成换了项目', now(o) === 'S7' && await page('S7') === 204, now(o))
    cwd('s8', path.join(A, '.'))
    await open('s8', port)
    check('同一个项目的另一个会话：接着用', now(o) === 'S7', now(o))
  }
  {
    const port = await server()
    cwd('s5', A)
    const o = await open('s5', port), page = await load(o)
    await page('A')
    studio.tracker.clear('s5')
    const gone = now(o)
    cwd('s6', B)
    const o2 = await open('s6', port)
    const late = await page('A').catch(() => 0)
    check('没有会话再看这个端口：登录清掉；别的项目再开同一个端口，还开着的旧页面交不进来', gone === '' && late !== 204 && now(o2) === '', JSON.stringify([gone, late, now(o2)]))
  }
} finally {
  for (const d of offs) try { d() } catch { /* 停用 */ }
  for (const s of devs) { s.closeAllConnections?.(); s.close() }
  fs.rmSync(base, { recursive: true, force: true })
}
console.log(`\n${pass} 通过，${fail} 失败`)
process.exit(fail ? 1 : 0)
