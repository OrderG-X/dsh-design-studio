import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import test from 'node:test'
import { setImmediate, setTimeout } from 'node:timers/promises'

test('unavailable works index preserves a cold session and lets the next poll restore it', async t => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'studio-cold-')))
  const root = path.join(home, 'project')
  const file = path.join(root, 'home.html')
  const sessions = path.join(home, '.dsh', 'cache', 'dsh-design-studio.json')
  const dir = path.join(home, 'library')
  const previous = process.env.DSH_DESIGN_LIBRARY_DIR
  const dispose = []
  t.after(() => {
    for (const fn of dispose.reverse()) fn()
    if (previous === undefined) delete process.env.DSH_DESIGN_LIBRARY_DIR
    else process.env.DSH_DESIGN_LIBRARY_DIR = previous
    fs.rmSync(home, { recursive: true, force: true })
  })
  t.mock.method(os, 'homedir', () => home)
  process.env.DSH_DESIGN_LIBRARY_DIR = dir
  const { apply } = await import('../lib/index.js')
  const { createLibrary, sha256 } = await import('../lib/works.js')
  const lib = createLibrary({ dir })
  fs.mkdirSync(root)
  fs.writeFileSync(file, '<h1>Cold session</h1>')
  const work = lib.put(root, { trust: 'zip', hashes: { 'home.html': sha256(fs.readFileSync(file)) } })
  const healthy = fs.readFileSync(lib.file)
  const target = { kind: 'file', directory: true, scope: 'directory', root, file, designId: work.designId }
  const saved = JSON.stringify({ saved: { source: 'user', target, at: Date.now() } })
  fs.mkdirSync(path.dirname(sessions), { recursive: true })
  fs.writeFileSync(sessions, saved)
  fs.writeFileSync(lib.file, '{')
  const routes = new Map()
  apply({
    logger: { warn() {} },
    effect(fn) { const stop = fn(); if (typeof stop === 'function') dispose.push(stop) },
    webServer: { getOrigin: () => 'http://127.0.0.1:3080', register: r => routes.set(r.path, r.handler) },
  })
  const call = (route, body) => new Promise(resolve => {
    const url = '/dsh-design-studio/api/' + route
    const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : [])
    req.url = url + '?session=saved'
    req.method = body ? 'POST' : 'GET'
    req.headers = { host: '127.0.0.1:3080' }
    req.socket = { remoteAddress: '127.0.0.1' }
    routes.get(url)(req, {
      writeHead(code) { this.code = code; this.headersSent = true },
      end(data) { resolve({ code: this.code, body: JSON.parse(data) }) },
    })
  })
  const unavailable = { code: 503, body: { error: 'worksUnavailable' } }
  assert.deepEqual(await call('state'), unavailable)
  assert.deepEqual(await call('open', { session: 'saved', workId: work.workId }), unavailable)
  assert.deepEqual(await call('state'), unavailable)
  assert.equal(fs.readFileSync(sessions, 'utf8'), saved)
  assert.equal(fs.readFileSync(lib.file, 'utf8'), '{')
  fs.writeFileSync(lib.file, healthy)
  let snap
  for (let i = 0; i < 100 && !snap?.origin; i++) {
    const r = await call('state')
    assert.equal(r.code, 200)
    snap = r.body
    if (!snap.origin) await setTimeout(20)
  }
  assert.equal(snap.target?.designId, work.designId)
  assert.deepEqual(snap.strict, [snap.origin + '/home.html'])
  fs.writeFileSync(lib.file, '{')
  assert.deepEqual(await call('bundle'), unavailable)
  assert.deepEqual((await call('state')).body.strict, snap.strict)
})

test('only a 503 worksUnavailable triggers the index notice; polling recovers', async t => {
  let client
  const react = { createElement: () => null }
  const old = globalThis.window
  t.after(() => { if (old === undefined) delete globalThis.window; else globalThis.window = old })
  globalThis.window = { __ModuleLoader__: { load: ({ factory }) => { client = factory(name => name === 'react' ? react : null) } } }
  new Function(fs.readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8'))()
  const { poller, makeT, EN } = client._test
  const zh = makeT({}), en = makeT({ locale: { bind: () => key => EN[key] } })
  assert.match(zh('worksUnavailable'), /作品索引/)
  assert.match(en('worksUnavailable'), /design index/)
  const p = poller('cold')
  let response
  t.mock.method(globalThis, 'fetch', async () => response)
  const poll = async (status, data) => {
    response = new Response(JSON.stringify(data), { status })
    p.kick()
    await setImmediate()
  }
  await poll(503, { error: 'other' })
  assert.equal(p.down, false)
  await poll(500, { error: 'worksUnavailable' })
  assert.equal(p.down, false)
  await poll(503, { error: 'worksUnavailable' })
  assert.equal(p.down, 'worksUnavailable')
  assert.equal(p.state, null)
  await poll(200, { url: 'http://localhost/home.html' })
  assert.equal(p.down, false)
  assert.equal(p.state.url, 'http://localhost/home.html')
})
