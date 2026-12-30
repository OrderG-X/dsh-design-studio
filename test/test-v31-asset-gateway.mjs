/** 只读素材网关：方法、Host、Origin、能力码、路径边界、响应头和日志脱敏。 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
import { createAssetGateway, redactGrant } from '../lib/standalone/asset-gateway.js'

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'studio-gateway-')))
after(() => fs.rmSync(root, { recursive: true, force: true }))

function site(name) {
  const dir = path.join(root, name)
  fs.mkdirSync(path.join(dir, 'fonts'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html><p>' + name + '</p>')
  fs.writeFileSync(path.join(dir, 'style.css'), 'body{color:red}')
  fs.writeFileSync(path.join(dir, 'fonts', '正文 1.woff2'), Buffer.from([1, 2, 3, 0, 255]))
  return dir
}

async function fixture(t, options) {
  const logs = []
  const gateway = createAssetGateway({ log: message => logs.push(String(message)), ...options })
  await gateway.listen()
  t.after(() => gateway.close())
  const { port } = new URL(gateway.origin)
  // 用原始 http：fetch 不让改 Host、Origin，也会先把 .. 吃掉
  const send = (url, { method = 'GET', headers = {}, ...more } = {}) => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: url, method, headers, agent: false, ...more }, res => {
      const chunks = []
      res.on('data', chunk => chunks.push(chunk))
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }))
    })
    req.on('error', reject)
    req.end()
  })
  return { gateway, logs, port, send, grant: more => gateway.issueGrant({ sessionId: 's1', targetKey: 'k1', generation: 'g1', version: '1', ...more }) }
}

const fixedHeaders = res => {
  assert.equal(res.headers['cross-origin-resource-policy'], 'cross-origin')
  assert.equal(res.headers['x-content-type-options'], 'nosniff')
  assert.equal(res.headers['referrer-policy'], 'no-referrer')
  assert.equal(res.headers['set-cookie'], undefined)
}

test('serves files with the right type and answers CORS only for Origin: null with a valid token', async t => {
  const dir = site('types')
  const { gateway, grant, send } = await fixture(t)
  const { origin, token, baseUrl } = grant({ root: dir })
  assert.equal(origin, gateway.origin)
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/)
  assert.match(token, /^[A-Za-z0-9_-]{43}$/)
  assert.equal(baseUrl, `${origin}/g/${token}/`)
  const types = {
    css: 'text/css', js: 'text/javascript', mjs: 'text/javascript', woff2: 'font/woff2', woff: 'font/woff', ttf: 'font/ttf', otf: 'font/otf',
    svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif',
    json: 'application/json', html: 'text/html', unknown: 'application/octet-stream',
  }
  for (const [ext, type] of Object.entries(types)) {
    fs.writeFileSync(path.join(dir, 'file.' + ext), ext)
    const res = await send(`/g/${token}/file.${ext}?v=2`)
    assert.equal(res.status, 200, ext)
    assert.equal(res.headers['content-type'].split(';')[0], type)
    assert.equal(res.body.toString(), ext)
    assert.equal(res.headers['access-control-allow-origin'], undefined)
    fixedHeaders(res)
  }
  const font = `/g/${token}/fonts/${encodeURIComponent('正文 1.woff2')}`
  const res = await send(font, { headers: { Origin: 'null' } })
  assert.deepEqual([...res.body], [1, 2, 3, 0, 255])
  assert.equal(res.headers['access-control-allow-origin'], 'null')
  assert.equal(res.headers['access-control-allow-credentials'], undefined)
  const head = await send(font, { method: 'HEAD', headers: { Origin: 'null' } })
  assert.equal(head.status, 200)
  assert.equal(head.headers['content-length'], '5')
  assert.equal(head.body.length, 0)
  fs.writeFileSync(path.join(dir, 'empty.css'), '')
  assert.equal((await send(`/g/${token}/empty.css`)).status, 200)
  // 直接打开的网页也关在不透明来源里
  assert.equal((await send(`/g/${token}/index.html`)).headers['content-security-policy'], 'sandbox allow-scripts')

  const preflight = await send(font, { method: 'OPTIONS', headers: { Origin: 'null', 'Access-Control-Request-Private-Network': 'true' } })
  assert.equal(preflight.status, 204)
  assert.equal(preflight.headers['access-control-allow-origin'], 'null')
  assert.equal(preflight.headers['access-control-allow-methods'], 'GET, HEAD')
  assert.equal(preflight.headers['access-control-allow-private-network'], 'true')
  const wrong = `/g/${'A'.repeat(43)}/style.css`
  for (const method of ['GET', 'OPTIONS']) {
    const refused = await send(wrong, { method, headers: { Origin: 'null' } })
    assert.equal(refused.status, 404)
    assert.equal(refused.headers['access-control-allow-origin'], undefined)
    fixedHeaders(refused)
  }
})

test('refuses writes, other hosts and every named origin', async t => {
  const { grant, send, port } = await fixture(t)
  const { token } = grant({ root: site('fence') })
  const url = `/g/${token}/style.css`
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    const res = await send(url, { method })
    assert.equal(res.status, 405, method)
    assert.equal(res.headers.allow, 'GET, HEAD, OPTIONS')
    fixedHeaders(res)
  }
  for (const Host of ['localhost:' + port, '127.0.0.1', 'example.com:' + port, '127.0.0.1:1', '[::1]:' + port]) {
    assert.equal((await send(url, { headers: { Host } })).status, 403, Host)
  }
  for (const Origin of ['http://127.0.0.1:' + port, 'http://localhost', 'https://example.com', '', 'NULL']) {
    const res = await send(url, { headers: { Origin } })
    assert.equal(res.status, 403, Origin)
    assert.equal(res.headers['access-control-allow-origin'], undefined)
  }
  // 两个 Host 头不能靠其中一个混过去
  const raw = await new Promise(resolve => {
    const socket = net.connect(port, '127.0.0.1', () => socket.write(
      `GET ${url} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nHost: example.com\r\nConnection: close\r\n\r\n`))
    let data = ''
    socket.on('data', chunk => { data += chunk })
    socket.on('close', () => resolve(data))
  })
  assert.match(raw, /^HTTP\/1\.1 40[03] /)
  for (const other of ['/', '/g/', `/g/${token}`, `/g/${token.slice(1)}/style.css`, `//g/${token}/style.css`, `http://127.0.0.1:${port}${url}`]) {
    assert.equal((await send(other)).status, 404, other)
  }
})

test('paths cannot leave the root, reach hidden files or follow links outside', { skip: process.platform === 'win32' }, async t => {
  const dir = site('paths'), outside = site('outside')
  fs.writeFileSync(path.join(outside, 'secret.txt'), 'secret')
  fs.writeFileSync(path.join(dir, '.env'), 'secret')
  fs.mkdirSync(path.join(dir, '.git'))
  fs.writeFileSync(path.join(dir, '.git', 'config'), 'secret')
  fs.symlinkSync(path.join(outside, 'secret.txt'), path.join(dir, 'leak.txt'))
  fs.symlinkSync(outside, path.join(dir, 'leakdir'))
  fs.symlinkSync(path.join(dir, '.env'), path.join(dir, 'env.txt'))
  fs.symlinkSync(path.join(dir, 'style.css'), path.join(dir, 'alias.css'))
  execFileSync('mkfifo', [path.join(dir, 'pipe.css')])
  const { grant, send } = await fixture(t)
  const { token } = grant({ root: dir })
  for (const rel of [
    '../outside/secret.txt', '%2e%2e/outside/secret.txt', 'fonts/../../outside/secret.txt', '..%2foutside%2fsecret.txt', '..%5coutside%5csecret.txt',
    'fonts/../style.css', './style.css', '.env', '%2eenv', '.git/config', 'leak.txt', 'leakdir/secret.txt', 'env.txt', 'style.css%00.png',
  ]) {
    const res = await send(`/g/${token}/${rel}`)
    assert.equal(res.status, 403, rel)
    assert.ok(!res.body.includes('secret'), rel)
  }
  for (const rel of ['', 'missing.css', 'fonts', 'fonts/', 'pipe.css', '%252e%252e/outside/secret.txt']) {
    assert.ok([403, 404].includes((await send(`/g/${token}/${rel}`)).status), rel)
  }
  assert.equal((await send(`/g/${token}/%zz`)).status, 400)
  assert.equal((await send(`/g/${token}/alias.css`)).status, 200)
  // 目录被挪走、原处换成链接后，旧能力码读不到新位置
  fs.renameSync(dir, dir + '-moved')
  fs.symlinkSync(outside, dir)
  assert.equal((await send(`/g/${token}/style.css`)).status, 403)
})

test('a grant is bound to one session and target, and dies with it', async t => {
  let clock = 1000
  const { gateway, grant, send } = await fixture(t, { now: () => clock })
  const a = site('bind-a'), b = site('bind-b')
  const status = async ({ token }) => (await send(`/g/${token}/style.css`)).status
  const first = grant({ root: a })
  assert.equal(grant({ root: a }).token, first.token, 'renewing keeps loaded URLs working')
  const nextVersion = grant({ root: a, version: '2' })
  assert.notEqual(nextVersion.token, first.token)
  const other = grant({ root: b, sessionId: 's2' })
  assert.deepEqual(await Promise.all([first, nextVersion, other].map(status)), [200, 200, 200])
  const moved = grant({ root: b, targetKey: 'k2' })
  assert.deepEqual(await Promise.all([first, nextVersion, moved, other].map(status)), [404, 404, 200, 200])
  const reopened = grant({ root: b, targetKey: 'k2', generation: 'g2' })
  assert.deepEqual(await Promise.all([moved, reopened].map(status)), [404, 200])
  assert.equal(gateway.revokeTarget('s1', 'elsewhere'), 0)
  assert.equal(gateway.revokeTarget('s1', 'k2'), 1)
  assert.equal(await status(reopened), 404)
  assert.equal(gateway.revokeSession('s2'), 1)
  assert.equal(await status(other), 404)

  let open = true
  const live = grant({ root: a, isCurrent: () => open, ttlMs: 50, allow: rel => rel !== 'index.html' })
  assert.equal(await status(live), 200)
  assert.equal((await send(`/g/${live.token}/index.html`)).status, 404)
  open = false
  assert.equal(await status(live), 404)
  open = true
  assert.equal(await status(live), 404, 'a target which was closed once needs a new grant')
  const short = grant({ root: a, ttlMs: 50 })
  assert.equal(short.expiresAt, 1050)
  clock = 1050
  assert.equal(await status(short), 404)
  assert.ok(grant({ root: a, ttlMs: Number.MAX_SAFE_INTEGER }).expiresAt <= clock + 12 * 3600_000)
  for (const bad of [{ root: path.join(a, 'style.css') }, { root: '' }, { root: a, sessionId: '' }, { root: a, ttlMs: 0 }]) {
    assert.throws(() => grant(bad))
  }
  const versions = Array.from({ length: 20 }, (_, i) => grant({ root: a, version: 'v' + i }))
  assert.equal(await status(versions[0]), 404)
  assert.equal(await status(versions[19]), 200)
  await gateway.close()
  assert.throws(() => grant({ root: a }), /not running/)
})

test('a HEAD of the grant itself tells a live token from a revoked one', async t => {
  let clock = 1000, open = true
  const { gateway, grant, send } = await fixture(t, { now: () => clock })
  const probe = async ({ token }, method = 'HEAD', headers = { Origin: 'null' }) => {
    const res = await send(`/g/${token}/`, { method, headers })
    fixedHeaders(res)
    if (method === 'HEAD') assert.equal(res.body.length, 0)
    return [res.status, res.headers['access-control-allow-origin']]
  }
  const dir = site('probe')
  const live = grant({ root: dir, isCurrent: () => open, ttlMs: 50 })
  assert.deepEqual(await probe(live), [204, 'null'])
  assert.deepEqual(await probe(live, 'HEAD', {}), [204, undefined])
  assert.deepEqual(await probe(live, 'GET'), [404, 'null'], 'no directory listing')
  assert.equal((await send(`/g/${live.token}/`, { method: 'HEAD', headers: { Origin: 'https://example.com' } })).status, 403)
  // 作废的也要让沙盒里的 fetch 读得到 404，不然和网关不通分不开
  const revoked = [grant({ root: dir, sessionId: 's2' }), { token: 'A'.repeat(43) }]
  gateway.revokeSession('s2')
  for (const dead of revoked) {
    assert.deepEqual(await probe(dead), [404, 'null'])
    assert.deepEqual(await probe(dead, 'HEAD', {}), [404, undefined])
    assert.deepEqual(await probe(dead, 'GET'), [404, undefined])
    assert.deepEqual(await probe(dead, 'OPTIONS'), [404, undefined])
    assert.deepEqual(await probe(dead, 'OPTIONS', { Origin: 'null', 'Access-Control-Request-Method': 'HEAD' }), [204, 'null'])
  }
  clock = 1050
  assert.deepEqual(await probe(live), [404, 'null'], 'expired')
  const next = grant({ root: dir, isCurrent: () => open })
  open = false
  assert.deepEqual(await probe(next), [404, 'null'], 'the target was closed')
})

test('logs never contain a complete token', async t => {
  const dir = site('logs')
  const { grant, send, logs } = await fixture(t)
  const { token } = grant({ root: dir, allow() { throw new Error(`bad /g/${token}/style.css`) } })
  assert.equal((await send(`/g/${token}/style.css`)).status, 500)
  assert.equal(logs.length, 1)
  assert.ok(logs[0].includes('/g/' + token.slice(0, 6) + '…/style.css'))
  assert.ok(!logs[0].includes(token.slice(0, 7)))
  assert.equal(redactGrant(`GET /g/${token}/a /g/${token}/b`), `GET /g/${token.slice(0, 6)}…/a /g/${token.slice(0, 6)}…/b`)
})
