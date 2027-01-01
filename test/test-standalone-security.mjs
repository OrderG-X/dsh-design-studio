import assert from 'node:assert/strict'
import { once } from 'node:events'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { applySecurityHeaders, createConsoleAuth } from '../lib/standalone/security.js'
import {
  ALLOWED_ROUTES, STANDALONE_CAPABILITIES, STANDALONE_TOOLS,
  assertWithinWorkspace, checkRoutePolicy, isAllowedTool,
} from '../lib/standalone/policy.js'

const port = 32451
const host = '127.0.0.1:' + port
const origin = 'http://' + host
const sameOrigin = { origin, 'sec-fetch-mode': 'cors', 'sec-fetch-site': 'same-origin' }
const secretPattern = /^[A-Za-z0-9_-]{43}$/
const login = (auth, id = 'a') => auth.exchangeTicket(auth.issueTicket(id)).token
const request = ({ url = '/api/state', method = 'GET', remoteAddress = '127.0.0.1', token, headers, body } = {}) => ({
  socket: { remoteAddress }, url, method, body,
  headers: { host, ...(token ? { authorization: 'Bearer ' + token } : {}), ...headers },
})

test('loopback socket, exact Host and same-origin fence apply to all request kinds', () => {
  const auth = createConsoleAuth({ port })
  const token = login(auth)
  for (const kind of ['page', 'static', 'exchange', 'api']) {
    const check = (headers, remoteAddress) => auth.verifyRequest(request({
      method: kind === 'exchange' ? 'POST' : 'GET', token, remoteAddress,
      headers: { ...sameOrigin, ...headers },
    }), { kind })
    for (const addr of ['127.0.0.1', '::1', '::ffff:127.0.0.1']) assert.equal(check({}, addr).ok, true)
    for (const addr of ['192.0.2.1', '::ffff:192.0.2.1', '127.0.0.2']) {
      assert.equal(check({ 'x-forwarded-for': '127.0.0.1' }, addr).status, 403)
    }
    for (const bad of ['rebind.example:32451', 'localhost:32452', '127.0.0.1', '127.1:32451', host + '.', [host], '']) {
      assert.equal(check({ host: bad, origin: 'http://' + bad }).status, 403)
    }
    assert.equal(check({ host: 'LOCALHOST:32451', origin: 'http://localhost:32451' }).ok, true)
    for (const site of ['same-site', 'cross-site', 'unknown', 'same-origin, same-site']) {
      assert.equal(check({ 'sec-fetch-site': site }).status, 403)
    }
    assert.equal(check({ 'sec-fetch-site': 'none' }).ok, kind === 'page' || kind === 'static')
    for (const bad of ['null', '', 'https://' + host, 'http://localhost:32451', 'http://127.0.0.1:32452',
      'http://user@' + host, origin + '/path', origin + ' ' + origin]) {
      assert.equal(check({ origin: bad }).status, 403)
    }
  }
  const restricted = createConsoleAuth({ port, hosts: ['localhost'] })
  assert.equal(restricted.verifyRequest(request(), { kind: 'page' }).status, 403)
  assert.equal(auth.verifyRequest(request(), { kind: 'typo' }).status, 403)
})

test('page/static cannot write, exchange is POST only and browser writes require Origin', () => {
  const auth = createConsoleAuth({ port })
  const token = login(auth)
  for (const kind of ['page', 'static']) {
    assert.equal(auth.verifyRequest(request(), { kind }).ok, true)
    assert.equal(auth.verifyRequest(request({ method: 'POST', headers: sameOrigin }), { kind }).status, 403)
  }
  const exchange = (headers, method = 'POST') => auth.verifyRequest(request({ headers, method }), { kind: 'exchange' })
  assert.equal(exchange(sameOrigin).ok, true)
  assert.equal(exchange(sameOrigin, 'GET').status, 403)
  assert.equal(exchange({ 'sec-fetch-site': 'same-origin' }).status, 403)
  assert.equal(exchange({ origin, 'sec-fetch-mode': 'cors' }).status, 403)
  for (const method of ['POST', 'PUT', 'DELETE', 'PATCH']) {
    assert.equal(auth.verifyRequest(request({ method, token, headers: { 'sec-fetch-mode': 'cors' } })).status, 403)
    assert.equal(auth.verifyRequest(request({ method, token, headers: sameOrigin })).ok, true)
    assert.equal(auth.verifyRequest(request({ method, token })).ok, true)
  }
})

test('tickets are independent 32-byte secrets, single-use and expire at the deadline', () => {
  let time = 0
  const auth = createConsoleAuth({ port, now: () => time })
  const ticket = auth.issueTicket('a')
  assert.match(ticket, secretPattern)
  const result = auth.exchangeTicket(ticket)
  assert.equal(result.ok, true)
  assert.equal(result.sessionId, 'a')
  assert.match(result.token, secretPattern)
  assert.notEqual(result.token, ticket)
  assert.equal(auth.exchangeTicket(ticket).ok, false)
  assert.equal(auth.exchangeTicket(result.token).ok, false)
  const later = auth.issueTicket('b')
  time = 60_000
  assert.equal(auth.exchangeTicket(later).ok, false)
  assert.equal(auth.verifyRequest(request({ token: result.token })).ok, true)
  assert.throws(() => auth.issueTicket(''))
})

test('API accepts only a bearer credential and checks all session fields independently', () => {
  const auth = createConsoleAuth({ port })
  const token = login(auth)
  const fake = (token[0] === 'A' ? 'B' : 'A') + token.slice(1)
  for (const authorization of ['', 'Basic ' + token, 'Bearer short', 'Bearer ' + fake, 'Bearer ' + token + ',extra']) {
    assert.equal(auth.verifyRequest(request({ headers: { authorization } })).status, 401)
  }
  assert.equal(auth.verifyRequest(request({ url: '/?token=' + token, headers: { cookie: 'token=' + token } })).status, 401)
  assert.equal(auth.verifyRequest(request({ token: auth.issueTicket('a') })).status, 401)
  const verify = (url, body, sessionId) => auth.verifyRequest(request({ method: 'POST', token, url, body }), { sessionId })
  assert.deepEqual(verify('/?session=a&sessionId=a', { session: 'a' }, 'a'), { ok: true, sessionId: 'a', token })
  assert.equal(verify('/', Buffer.from('{"session":"a"}')).ok, true)
  for (const query of [{ session: 'b' }, new URLSearchParams('session=a&sessionId=b')]) {
    assert.equal(auth.verifyRequest({ ...request({ token }), query }).reason, 'session-mismatch')
  }
  for (const args of [
    ['/?session=a&session=b'], ['/?sessionId=a&session=b'], ['/?%73essionId=b'], ['/?session='],
    ['/', '{"session":"b"}'], ['/', Buffer.from('{"sessionId":"b"}')],
    ['/', { sessionId: 'b' }], ['/', { session: 'b' }, 'a'], ['/', { sessionId: ['a'] }],
    ['/?session=a', { sessionId: 'a', session: null }], ['/', {}, 'b'],
  ]) {
    assert.deepEqual(verify(...args), { ok: false, status: 403, reason: 'session-mismatch' })
  }
})

test('resource grants need a valid bearer and authorize only the original GET path and session', () => {
  let time = 10
  const auth = createConsoleAuth({ port, now: () => time })
  const token = login(auth)
  const pathname = '/api/scrthumb'
  const scope = { sessionId: 'a', pathname }
  assert.equal(auth.issueResourceGrant('invalid', scope), null)
  assert.equal(auth.issueResourceGrant(token, { ...scope, sessionId: 'b' }), null)
  for (const bad of ['', '//example.org', '/a/../b', '/%2e%2e/b', '/a%2Fb', '/a?x', '/a#x', '/a\\b']) {
    assert.equal(auth.issueResourceGrant(token, { ...scope, pathname: bad }), null)
  }
  const grant = auth.issueResourceGrant(token, { ...scope, ttlMs: 120_000 })
  assert.match(grant, secretPattern)
  const url = pathname + '?session=a&_grant=' + grant
  const check = (changes, options) => auth.verifyRequest(request({ url, ...changes }), { allowResourceGrant: true, ...options })
  assert.deepEqual(check({}, scope), { ok: true, sessionId: 'a', token: '' })
  assert.equal(auth.verifyRequest(request({ url })).status, 401)
  assert.equal(auth.verifyRequest(request({ token: grant })).status, 401)
  assert.equal(check({ url: '/api/state?_grant=' + grant }).ok, false)
  assert.equal(check({ url: '/api/state?_grant=' + grant }, scope).ok, false)
  assert.equal(check({}, { pathname: '/api/other' }).ok, false)
  assert.equal(check({ url: '/x/..' + url }).ok, false)
  assert.equal(check({ url: url + '&_grant=' + grant }).ok, false)
  assert.equal(check({ url: url + '&sessionId=b' }).reason, 'session-mismatch')
  assert.equal(check({}, { sessionId: 'b' }).reason, 'session-mismatch')
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'HEAD']) assert.equal(check({ method }).ok, false)
  assert.equal(check({ headers: { 'sec-fetch-site': 'same-site' } }).status, 403)
  const short = auth.issueResourceGrant(token, { ...scope, ttlMs: 5 })
  time += 5
  assert.equal(check({ url: pathname + '?_grant=' + short }).status, 401)
  assert.equal(check().ok, true)
  time = 30_010
  assert.equal(check().status, 401)
})

test('revocation and session limit remove all related credentials, preserving other sessions', () => {
  const auth = createConsoleAuth({ port, maxSessions: 2 })
  const one = login(auth)
  const two = login(auth)
  const ticket = auth.issueTicket('a')
  const grant = auth.issueResourceGrant(two, { sessionId: 'a', pathname: '/image' })
  const other = login(auth, 'b')
  auth.revokeSession('a')
  assert.equal(auth.exchangeTicket(ticket).ok, false)
  for (const token of [one, two]) assert.equal(auth.verifyRequest(request({ token })).status, 401)
  assert.equal(auth.verifyRequest(request({ url: '/image?_grant=' + grant }), { allowResourceGrant: true }).status, 401)
  assert.equal(auth.verifyRequest(request({ token: other })).ok, true)
  login(auth, 'c')
  login(auth, 'd')
  assert.equal(auth.verifyRequest(request({ token: other })).status, 401)
})

test('page CSP restricts frame sources, rejects directive injection, and all responses omit CORS', () => {
  for (const kind of ['page', 'api', 'exchange', 'static']) {
    const res = new http.ServerResponse({ method: 'GET' })
    res.setHeader('Access-Control-Allow-Origin', '*')
    res.setHeader('Access-Control-Allow-Credentials', 'true')
    applySecurityHeaders(res, { kind, nonce: 'nonce_A-1', previewOrigins: [
      'http://127.0.0.1:4000', 'http://localhost:4001', 'http://[::1]:4002',
      'https://example.org', 'http://localhost.example.org', 'http://localhost:65536',
      'http://user@localhost:4010', 'http://localhost:4020/path', 'http://localhost:*', 'file:///tmp',
      "http://localhost:4030; script-src *",
    ] })
    assert.equal(res.getHeaderNames().some(key => key.startsWith('access-control-allow-')), false)
    assert.equal(res.getHeader('X-Content-Type-Options'), 'nosniff')
    assert.equal(res.getHeader('Referrer-Policy'), 'no-referrer')
    assert.equal(res.getHeader('Cache-Control'), kind === 'static' ? 'private, max-age=300' : 'no-store')
    // 页面自成一组窗口：跨站打开它的页面拿不到句柄。接口和静态文件用不着
    assert.equal(res.getHeader('Cross-Origin-Opener-Policy'), kind === 'page' ? 'same-origin' : undefined)
    if (kind !== 'page') continue
    const directives = res.getHeader('Content-Security-Policy').split('; ')
    for (const directive of [
      "default-src 'self'", "script-src 'self' 'nonce-nonce_A-1'", "style-src 'self' 'nonce-nonce_A-1'", "connect-src 'self' blob:",
      "img-src 'self' data: blob:", "base-uri 'self'", "form-action 'self'", "object-src 'none'",
      "frame-ancestors 'none'", "frame-src 'self' blob: http://127.0.0.1:4000 http://localhost:4001 http://[::1]:4002",
    ]) assert.ok(directives.includes(directive), directive)
  }
  const res = new http.ServerResponse({ method: 'GET' })
  applySecurityHeaders(res, { kind: 'page', nonce: "bad'; script-src *" })
  assert.doesNotMatch(res.getHeader('Content-Security-Policy'), /nonce-|\*/)
})

test('Node HTTP requests with duplicated security-sensitive headers fail closed', async t => {
  const server = http.createServer((req, res) => {
    const result = auth.verifyRequest(req)
    res.writeHead(result.ok ? 200 : result.status).end()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise(resolve => server.close(resolve)))
  const port = server.address().port
  const auth = createConsoleAuth({ port })
  const token = login(auth)
  const send = async (...extra) => {
    const headers = ['Host', '127.0.0.1:' + port, 'Authorization', 'Bearer ' + token, ...extra]
    const client = http.get({ host: '127.0.0.1', port, headers, agent: false })
    const [response] = await once(client, 'response')
    response.resume()
    return response.statusCode
  }
  assert.equal(await send(), 200)
  assert.equal(await send('Host', 'example.org'), 403)
  assert.equal(await send('Authorization', 'Bearer ' + token), 403)
})

test('top-level cross-site document navigation is allowed only for console page handoff', () => {
  const auth = createConsoleAuth({ port })
  const token = login(auth)
  const nav = { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' }
  assert.equal(auth.verifyRequest(request({ headers: nav }), { kind: 'page' }).ok, true)
  assert.equal(auth.verifyRequest(request({ headers: { ...nav, 'sec-fetch-dest': 'iframe' } }), { kind: 'page' }).ok, false)
  assert.equal(auth.verifyRequest(request({ headers: { ...nav, 'sec-fetch-mode': 'cors' } }), { kind: 'page' }).ok, false)
  assert.equal(auth.verifyRequest(request({ headers: nav }), { kind: 'static' }).ok, false)
  assert.equal(auth.verifyRequest(request({ headers: { ...nav, authorization: 'Bearer ' + token } }), { kind: 'api' }).ok, false)
  assert.equal(auth.verifyRequest(request({ method: 'POST', headers: { ...nav, origin } }), { kind: 'exchange' }).ok, false)
})

test('exact route and method lists deny unknown routes and the three which belong to DSH', () => {
  for (const key of ['dropreader', 'toggle', 'model', 'unregistered', 'toString', '__proto__', 'state/../reveal', 'STATE']) {
    assert.equal(ALLOWED_ROUTES.has(key), false, key)
    for (const method of ['GET', 'POST']) assert.equal(checkRoutePolicy(key, method).allowed, false, key)
  }
  for (const key of ['market', 'project', 'state', 'workthumb', 'mshot', 'implshot', 'motion']) {
    assert.equal(checkRoutePolicy(key, 'GET').allowed, true, key)
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) assert.equal(checkRoutePolicy(key, method).allowed, false, key)
  }
  for (const key of ['fixsave', 'annsave', 'open', 'view', 'check', 'look', 'phone', 'pubshare', 'pack', 'usezip', 'importhtml',
    'mstage', 'mlive', 'muse', 'msystem', 'impl', 'implcmp', 'reveal', 'renderreply']) {
    assert.equal(checkRoutePolicy(key, 'POST').allowed, true, key)
    assert.equal(checkRoutePolicy(key, 'GET').allowed, false, key)
  }
  for (const key of ['browser', 'fonts', 'systems', 'inspire']) for (const method of ['GET', 'POST']) {
    assert.equal(checkRoutePolicy(key, method, method === 'POST' && key === 'inspire' ? { op: 'remove' } : {}).allowed, true, key)
  }
  // The canvas hides what is false, so a feature which works must not be false here. The model is up to the app around it.
  assert.deepEqual(Object.entries(STANDALONE_CAPABILITIES).filter(([, on]) => !on), [['designModel', false]])
})

test('a route takes the operations it lists and nothing else', () => {
  const post = (key, body) => checkRoutePolicy(key, 'POST', body).allowed
  for (const [key, field, names] of [
    ['works', 'op', ['pin', 'unpin', 'keep', 'restore', 'hide', 'reveal', 'relocate']], ['screenop', 'op', ['copy', 'paste', 'remove']],
    ['frames', 'op', ['rename', 'delete', 'reveal']], ['ghauth', 'op', ['start', 'cancel', 'logout']],
    ['submit', 'op', ['', 'submit', 'verify', 'status', 'withdraw']], ['systems', 'action', ['', 'default', 'create', 'save', 'duplicate', 'delete', 'reveal']],
    ['inspire', 'op', ['addImage', 'addUrl', 'addStyle', 'addMarket', 'addComponent', 'trashImage', 'restoreImage', 'remove']],
  ]) {
    for (const name of names) assert.equal(post(key, { [field]: name }), true, key + ' ' + name)
    const other = field === 'op' ? 'action' : 'op'
    for (const body of [{ [field]: 'unknown' }, { [field]: ['reveal'] }, { [field]: names.at(-1), [other]: names.at(-1) }, { [other]: names.at(-1) }]) {
      assert.equal(post(key, body), false, key + ' ' + JSON.stringify(body))
    }
    assert.equal(post(key, {}), names[0] === '', key + ' with no operation')
    assert.equal(checkRoutePolicy(key, 'GET', { [field]: names.at(-1) }).allowed, false, key + ' never acts on a GET')
  }
  for (const key of ['reveal', 'phone', 'pubshare', 'muse', 'fixsave']) for (const field of ['op', 'action']) assert.equal(post(key, { [field]: 'x' }), false, key)
  assert.equal(post('restore', { op: 'plan' }), true)
  assert.equal(post('restore', { planId: 'p' }), true)
  assert.equal(post('restore', {}), false)
  assert.equal(checkRoutePolicy('market', 'GET', { refresh: 1 }).allowed, true)
  assert.equal(checkRoutePolicy('mthumb', 'GET', new URLSearchParams('id=t&i=0')).allowed, true)
})

test('workspace containment handles missing leaves, sibling prefixes and real symlinks', t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-policy-'))
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }))
  const root = path.join(tmp, 'app')
  const sibling = path.join(tmp, 'app2')
  fs.mkdirSync(root)
  fs.mkdirSync(sibling)
  fs.mkdirSync(path.join(root, 'sub'))
  fs.writeFileSync(path.join(root, 'sub', 'ok'), '')
  fs.writeFileSync(path.join(sibling, 'other'), '')
  const link = (target, name) => fs.symlinkSync(target, path.join(root, name), process.platform === 'win32' ? 'junction' : 'dir')
  link(sibling, 'out')
  link(path.join(root, 'sub'), 'in')
  link(path.join(sibling, 'absent'), 'dangling')
  const real = fs.realpathSync.native(root)
  const check = (file, allowMissingLeaf = false) => assertWithinWorkspace(file, root, { allowMissingLeaf })
  assert.deepEqual(check(root), { ok: true, resolved: real })
  assert.deepEqual(check('in/ok'), { ok: true, resolved: path.join(real, 'sub', 'ok') })
  assert.equal(check('new').ok, false)
  assert.deepEqual(check('in/subdir/new', true), { ok: true, resolved: path.join(real, 'sub', 'subdir', 'new') })
  for (const file of [
    '', 'a\0b', '../app2/other', 'out/../sub/ok', path.join(sibling, 'other'), 'out/other',
    'out/missing/new', 'dangling', 'dangling/new', 'sub/ok/child',
  ]) {
    assert.equal(check(file).ok, false, file)
    assert.equal(check(file, true).ok, false, file)
  }
})

test('a parent alias resolves inside a canonical workspace without admitting symlink escapes', t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-alias-'))
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }))
  const parent = path.join(tmp, 'private', 'var')
  const alias = path.join(tmp, 'var')
  const ws = path.join(parent, 'ws'), sibling = path.join(parent, 'ws2')
  fs.mkdirSync(ws, { recursive: true })
  fs.mkdirSync(sibling)
  fs.symlinkSync(parent, alias, 'junction')
  fs.symlinkSync(sibling, path.join(ws, 'escape'), 'junction')
  for (const dir of [ws, sibling]) fs.writeFileSync(path.join(dir, 'index.html'), '')
  const root = fs.realpathSync.native(ws)
  const check = (file, allowMissingLeaf = false) =>
    assertWithinWorkspace(path.join(alias, file), root, { allowMissingLeaf })
  assert.deepEqual(check('ws/index.html'), { ok: true, resolved: path.join(root, 'index.html') })
  assert.deepEqual(check('ws/new/page.html', true), { ok: true, resolved: path.join(root, 'new', 'page.html') })
  for (const dir of ['ws2', 'ws/escape']) {
    assert.equal(check(dir + '/index.html').reason, 'outside-workspace')
    assert.equal(check(dir + '/new/page.html', true).reason, 'outside-workspace')
  }
  assert.equal(assertWithinWorkspace(alias + '/ws/escape/../index.html', root).reason, 'outside-workspace')
})

test('the tools are those of DSH plus the feedback ones, and exported sets cannot change admission', () => {
  const tools = [
    'preview_page', 'check_design', 'look_design', 'read_design_changes', 'studio_context',
    'find_photos', 'find_icons', 'use_icons', 'find_components', 'use_fonts', 'pick_style',
    'extract_design_system', 'save_frame', 'handoff_design', 'compare_design',
    'wait_for_feedback', 'ack_feedback', 'begin_design_task', 'finish_design_task',
  ]
  assert.deepEqual(STANDALONE_TOOLS, new Set(tools))
  for (const name of tools) assert.equal(isAllowedTool(name), true)
  for (const name of ['open_studio', 'studio_write', 'PREVIEW_PAGE', 'toString', null]) {
    assert.equal(isAllowedTool(name), false)
  }
  try {
    STANDALONE_TOOLS.add('unknown')
    ALLOWED_ROUTES.add('unknown')
    assert.equal(isAllowedTool('unknown'), false)
    assert.equal(checkRoutePolicy('unknown', 'GET').allowed, false)
  } finally {
    STANDALONE_TOOLS.delete('unknown')
    ALLOWED_ROUTES.delete('unknown')
  }
})
