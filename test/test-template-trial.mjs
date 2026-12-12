import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { setImmediate } from 'node:timers/promises'
import test from 'node:test'

test('template trial and session save location through the studio routes', async t => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-template-trial-')))
  const libraryDir = path.join(home, 'library')
  t.mock.method(os, 'homedir', () => home)
  const oldLibraryDir = process.env.DSH_DESIGN_LIBRARY_DIR
  process.env.DSH_DESIGN_LIBRARY_DIR = libraryDir
  const disposers = []
  t.after(() => {
    for (const dispose of disposers.reverse()) dispose()
    if (oldLibraryDir === undefined) delete process.env.DSH_DESIGN_LIBRARY_DIR
    else process.env.DSH_DESIGN_LIBRARY_DIR = oldLibraryDir
    fs.rmSync(home, { recursive: true, force: true })
  })

  const [{ apply }, { createLibrary }, { sigOf }] = await Promise.all([
    import('../lib/index.js'), import('../lib/works.js'), import('../lib/core.js'),
  ])
  const project = path.join(home, 'project')
  const other = path.join(home, 'other')
  fs.mkdirSync(project)
  fs.mkdirSync(other)
  const fallback = path.join(home, 'DSH 设计')
  const routes = new Map()
  const events = new Map()
  let lookups = 0
  let liveSessions = []
  let release
  const sessionQuery = { listSessions: () => { lookups++; return new Promise(resolve => { release = resolve }) } }
  apply({
    logger: { warn() {} },
    effect(fn) { const dispose = fn(); if (typeof dispose === 'function') disposers.push(dispose) },
    get(key) { return key === 'sessionQuery' ? sessionQuery : key === 'sessions' ? { list: () => liveSessions } : null },
    on(name, listener) { events.set(name, listener) },
    webServer: { getOrigin: () => 'http://127.0.0.1:3080', register: route => routes.set(route.path, route.handler) },
  })

  const request = (route, { session, body } = {}, reply) => {
    const url = '/dsh-design-studio/api/' + route
    const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : [])
    req.url = url + (session ? '?session=' + encodeURIComponent(session) : '')
    req.method = body ? 'POST' : 'GET'
    req.headers = { host: '127.0.0.1:3080' }
    req.socket = { remoteAddress: '127.0.0.1' }
    routes.get(url)(req, {
      writeHead(code) { this.code = code; this.headersSent = true },
      end(data) { reply({ code: this.code, body: JSON.parse(data) }) },
    })
  }
  const post = (route, body) => new Promise(resolve => request(route, { body }, resolve))
  const state = session => {
    let result
    request('state', { session }, reply => { result = reply })
    assert.equal(result?.code, 200, 'state responds synchronously')
    return result.body
  }
  const expectLocation = (session, base, inProject) => {
    const snap = state(session)
    assert.equal(snap.saveBase, base)
    assert.equal(snap.saveInProject, inProject)
    return snap
  }
  const cwdEvent = (id, cwd) => events.get('session/event')({ id }, { type: 'tool/result', data: { meta: { cwd } } })

  await t.test('state falls back immediately, shares the query and follows observed cwd', async t => {
    let now = Date.now()
    t.mock.method(Date, 'now', () => now)
    assert.equal(expectLocation('', fallback, false).saveReady, true)
    assert.equal(expectLocation('', fallback, false).trial, false)
    assert.equal(expectLocation('query', fallback, false).saveReady, false)
    assert.equal(expectLocation('query', fallback, false).saveReady, false)
    await setImmediate()
    assert.equal(lookups, 1)
    assert.equal(expectLocation('query', fallback, false).saveReady, false)
    release([{ header: { id: 'query', cwd: project } }])
    await setImmediate()
    assert.equal(expectLocation('query', project, true).saveReady, true)
    assert.equal(lookups, 1)
    now += 10001
    expectLocation('query', project, true)
    await setImmediate()
    assert.equal(lookups, 2)
    cwdEvent('query', other)
    expectLocation('query', other, true)
    release([{ header: { id: 'query', cwd: project } }])
    await setImmediate()
    expectLocation('query', other, true)
    cwdEvent('query', home)
    expectLocation('query', fallback, false)
    cwdEvent('query', path.join(project, 'missing'))
    expectLocation('query', fallback, false)
  })

  const library = createLibrary({ dir: libraryDir })
  const trial = async session => {
    const root = path.join(project, session)
    fs.mkdirSync(root)
    const file = path.join(root, 'home.html')
    fs.writeFileSync(file, '<!doctype html><html><head><title>Trial</title><link rel="stylesheet" href="tokens.css"></head><body><p class="label">Before</p></body></html>')
    fs.writeFileSync(path.join(root, 'tokens.css'), ':root{--brand:#123456}\n.label{color:red}')
    library.put(root, { trial: true })
    liveSessions = [{ id: session, header: { cwd: project } }]
    const open = await post('open', { session, target: session })
    assert.equal(open.code, 200, JSON.stringify(open.body))
    const snap = expectLocation(session, project, true)
    assert.equal(snap.trial, true)
    return { session, root, file, targetKey: snap.targetKey, expectedRev: snap.rev, key: 'home.html', origin: snap.origin }
  }
  const promoteVia = async (route, body) => {
    const res = await post(route, body)
    assert.equal(res.code, 200)
    assert.ok(res.body.ok && res.body.change, JSON.stringify(res.body))
    assert.equal(state(body.session).trial, false)
  }

  await t.test('state reports trial until a real text write succeeds', async () => {
    const f = await trial('edit')
    const edit = { ...f, sig: sigOf(fs.readFileSync(f.file)), before: 'Before' }
    const stale = await post('edit', { ...edit, sig: '0'.repeat(16), after: 'After' })
    assert.equal(stale.body.reason, 'changed')
    const noop = await post('edit', { ...edit, after: 'Before' })
    assert.equal(noop.body.ok, true)
    assert.equal(state(f.session).trial, true)
    await promoteVia('edit', { ...edit, after: 'After' })
    assert.match(fs.readFileSync(f.file, 'utf8'), />After</)
  })

  await t.test('style, tweaks, rules and screen changes promote trials', async () => {
    const loc = { tag: 'p', n: 0, total: 1, cls: ['label'] }
    const css = { color: '#abcdef' }
    await promoteVia('style', { ...await trial('inline-style'), loc, css })
    const sheet = await trial('shared-style')
    await promoteVia('style', { ...sheet, loc, css, rule: { href: sheet.origin + '/tokens.css', sel: '.label', n: 0, cls: 'label' } })
    await promoteVia('tweak', { ...await trial('tweak'), vars: { '--brand': '#666666' } })
    await promoteVia('rules', { ...await trial('rules'), text: 'Use short labels.', fp: '' })
    const screen = await trial('screen')
    const copy = await post('screenop', { ...screen, op: 'copy', keys: [screen.key] })
    assert.equal(copy.body.ok, true)
    assert.equal(state(screen.session).trial, true)
    await promoteVia('screenop', { ...screen, op: 'paste', clipId: copy.body.clipId })
    const mockTrial = await trial('mock')
    fs.writeFileSync(path.join(mockTrial.root, 'mock.json'), '{"title":"Before"}\n')
    await promoteVia('mocksave', { ...mockTrial, data: { title: 'Live' }, fp: '' })
    const viewTrial = await trial('view-settings')
    const viewRes = await post('view', { session: viewTrial.session, targetKey: viewTrial.targetKey, settings: { page: viewTrial.key, originals: { [viewTrial.key]: { kind: 'web', size: '1280x800' } }, current: { kind: 'poster', size: '1080x1350' } } })
    assert.equal(viewRes.code, 200, JSON.stringify(viewRes.body))
    assert.ok(viewRes.body.ok && viewRes.body.change, JSON.stringify(viewRes.body))
    assert.equal(state(viewTrial.session).trial, false)
  })

  await t.test('AI tool writes inside the trial design promote it even without matching chat regex', async () => {
    const f = await trial('ai-write')
    const emit = events.get('session/event')
    const unrelated = path.join(project, 'unrelated.txt')
    emit({ id: f.session }, { type: 'turn/start', time: Date.now(), data: {} })
    emit({ id: f.session }, { type: 'tool/call', time: Date.now(), data: { callId: 'c0', name: 'write', arguments: { path: unrelated } } })
    emit({ id: f.session }, { type: 'tool/result', time: Date.now(), data: { callId: 'c0', message: { toolCallId: 'c0', isError: false } } })
    assert.equal(state(f.session).trial, true)
    emit({ id: f.session }, { type: 'tool/call', time: Date.now(), data: { callId: 'c1', name: 'edit', arguments: { path: f.file } } })
    emit({ id: f.session }, { type: 'tool/result', time: Date.now(), data: { callId: 'c1', message: { toolCallId: 'c1', isError: false } } })
    assert.equal(state(f.session).trial, false)
  })

  await t.test('only a message relevant to the current design promotes it', async () => {
    const { session } = await trial('chat')
    const preStep = events.get('agent/pre-step')
    const send = content => preStep({ agent: { session: { id: session } } }, async () => ({
      kind: 'enter', messages: [{ source: { kind: 'user' }, role: 'user', content }],
    }))
    await send('今天星期几？')
    await send('新建一套设计')
    assert.equal(state(session).trial, true)
    await send('改首页的文案')
    assert.equal(state(session).trial, false)
  })

  await t.test('works GET sync and POST cannot replace an unreadable index, even after a cache hit', async t => {
    const get = () => new Promise(resolve => request('works', {}, resolve))
    const active = await trial('works')
    const file = library.file
    const saved = path.join(home, '.dsh', 'cache', 'dsh-design-studio.json')
    const original = fs.readFileSync(file)
    const fresh = path.join(project, 'not-yet-listed')
    fs.mkdirSync(fresh)
    const addSession = () => fs.writeFileSync(saved, JSON.stringify({
      next: { source: 'user', at: Date.now(), target: { kind: 'file', root: fresh, directory: true } },
    }))
    const blocked = { code: 503, body: { error: 'worksUnavailable' } }
    const pin = () => post('works', { op: 'pin', dir: active.root })
    const { readFileSync, statSync } = fs
    for (const [method, code] of [['readFileSync', 'EACCES'], ['statSync', 'EIO'], ['readFileSync', 'ENOENT']]) {
      fs.writeFileSync(saved, '{}')
      assert.equal((await get()).code, 200) // warm, with unchanged metadata
      addSession()
      const fn = fs[method]
      t.mock.method(fs, method, (name, ...args) => {
        if (name === file) throw Object.assign(Error('private: ' + file), { code })
        return fn(name, ...args)
      })
      assert.deepEqual(await get(), blocked)
      assert.deepEqual(await pin(), blocked)
      for (const write of [() => library.put(fresh, {}), () => library.hide(active.root),
        () => library.promote(active.root), () => library.move(active.root, fresh)]) {
        assert.throws(write, { code: 'worksUnavailable' })
      }
      assert.deepEqual(readFileSync(file), original)
      t.mock.restoreAll()
    }
    for (const bad of ['{', '{"works":{}}', '{"format":2,"works":[]}',
      JSON.stringify({ works: [{ dir: active.root }, null] }),
      JSON.stringify({ works: [{ dir: active.root, trust: 'market', hashes: [] }] }),
      Buffer.concat([Buffer.from('{"works":[{"dir":"'), Buffer.from([0xff]), Buffer.from('"}]}')])]) {
      fs.writeFileSync(file, bad)
      const before = statSync(file)
      assert.deepEqual(await get(), blocked)
      assert.deepEqual(await pin(), blocked)
      assert.deepEqual(readFileSync(file), Buffer.from(bad))
      assert.equal(statSync(file).ino, before.ino)
      assert.deepEqual(state(active.session).strict, [active.origin + '/home.html'])
    }
    fs.writeFileSync(file, original)
    const rename = fs.renameSync
    t.mock.method(fs, 'renameSync', (src, dst) => {
      if (dst === file) throw Object.assign(Error('rename failed'), { code: 'EIO' })
      return rename(src, dst)
    })
    const previous = await get()
    assert.equal(previous.code, 200)
    assert.ok(previous.body.works.some(w => w.dir === active.root))
    assert.ok(!previous.body.works.some(w => w.dir === fresh))
    assert.deepEqual(readFileSync(file), original)
    t.mock.restoreAll()
    assert.ok((await get()).body.works.some(w => w.dir === fresh))
    assert.ok(library.get(fresh))
    assert.equal((await pin()).code, 200)
    assert.equal(library.get(active.root).pinned, true)
    fs.unlinkSync(file)
    assert.equal((await get()).code, 200)
    assert.deepEqual(library.list().map(w => w.dir), [fresh])
  })
})
