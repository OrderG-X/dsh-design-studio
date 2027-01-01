// Issue #46: exercise Cordis events and actual API/client handlers without a running DSH.
import assert from 'node:assert/strict'
import { after, afterEach, test } from 'node:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { Readable } from 'node:stream'

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-toggle-')))
process.env.HOME = process.env.USERPROFILE = home
const { apply, createDisabledStore, studio, skillProvider, designSkill } = await import('../lib/index.js')
const row = await import('dsh-design-studio/default-on')
const skill = await import('../lib/skill.js')
const tools = await import('../lib/tool.js')
const read = file => fs.readFileSync(new URL('../' + file, import.meta.url), 'utf8')
const dir = path.join(home, '.dsh', 'cache', 'dsh-design-studio-disabled')
const marker = id => path.join(dir, createHash('sha256').update(id).digest('hex') + '.json')
const disk = id => JSON.parse(fs.readFileSync(marker(id), 'utf8'))
const warnings = []
const store = createDisabledStore(dir, e => warnings.push(e))
const implicit = { enabled: true, source: 'implicit' }
const autoOn = { enabled: true, source: 'default' }
const autoOff = { enabled: false, source: 'default' }
const manual = enabled => ({ enabled, source: 'manual' })
const blank = (id, agentPreset = 'standard') => ({ id, header: { createdAt: Date.now(), agentPreset }, seq: 0 })
const live = new Map()
const services = {
  sessions: { list: () => [...live.values()], get: id => live.get(id) },
  agents: { turnBoundaryOf: s => s.boundary ?? { lastTurn: 0, openTurnStartSeq: null } },
  agentPresets: { presetForSession: s => s.selected ?? null, defaultId: 'standard' },
}
const events = {}, routes = {}, cleanup = []
const ctx = {
  logger: { warn: msg => warnings.push(msg) },
  get: name => services[name],
  on: (event, fn) => { events[event] = fn },
  effect: fn => { const off = fn(); if (typeof off === 'function') cleanup.push(off) },
  webServer: {
    register: r => { routes[r.path.split('/').pop()] = r.handler; return () => {} },
    getOrigin: () => 'http://127.0.0.1:1',
  },
}
const create = session => {
  if (!studio.setEnabled) apply(ctx)
  live.set(session.id, session)
  assert.equal(events['session/created'](session), undefined) // synchronous, never veto creation
  return store.statusOf(session.id)
}
const select = (id, preset) => {
  const session = live.get(id)
  if (session) session.selected = preset
  events['agent-preset/selected'](id, preset)
}
const api = (name, session, fields) => new Promise(resolve => {
  const req = Readable.from(fields ? [Buffer.from(JSON.stringify({ session, ...fields }))] : [])
  Object.assign(req, { method: fields ? 'POST' : 'GET', url: '/dsh-design-studio/api/' + name + '?session=' + session,
    headers: { host: '127.0.0.1:1' }, socket: { remoteAddress: '127.0.0.1' } })
  routes[name](req, { writeHead(code) { this.code = code }, end(raw) { resolve({ code: this.code, ...JSON.parse(raw) }) } })
})
let invalidations = 0
const ac = new AbortController()
skill.apply({ inject: (_, fn) => fn({ skills: { registerProvider: factory => factory({
  signal: ac.signal, invalidate: () => { invalidations++ },
}) } }) })
const gate = []
tools.apply({ tools: { register: (_, opts) => gate.push(opts.when) } })
const mountRow = () => { let off; row.apply({ effect: fn => { off = fn() } }); return off }
afterEach(() => {
  for (const off of cleanup.splice(0).reverse()) off()
  live.clear()
})
after(() => {
  ac.abort()
  fs.rmSync(home, { recursive: true, force: true })
})

test('plugin row defaults off, exports both locales and icon, mounts and unmounts live', () => {
  const pkg = JSON.parse(read('package.json'))
  assert.equal(row.name, 'dsh-design-studio-default-on')
  assert.match(read('cordis.patch.yml'), /- id: dsh-design-studio-default-on\s+name: dsh-design-studio\/default-on\s+disabled: true/)
  assert.equal(pkg.exports['./default-on'], './lib/default-on.js')
  assert.equal(pkg.exports['./default-on/icon'], './icon.svg')
  assert.equal(pkg.exports['./default-on/locale/*.json'], './locale/default-on/*.json')
  for (const [lang, title] of [['en', 'Enable Design Studio in new chats'], ['zh', '新会话默认启用设计台']]) {
    const url = import.meta.resolve('dsh-design-studio/default-on/locale/' + lang + '.json')
    const { meta } = JSON.parse(fs.readFileSync(new URL(url), 'utf8'))
    assert.equal(meta.title, title)
    assert.match(meta.description, /设计模式|Design mode/)
    assert.match(meta.description, /已有会话|Existing chats/)
  }
  assert.equal(studio.defaultOn, 0)
  const a = mountRow(), b = mountRow()
  assert.equal(studio.defaultOn, 2)
  a()
  assert.equal(studio.defaultOn, 1)
  b()
  assert.equal(studio.defaultOn, 0)
})

test('atomic marker transitions, same-value manual overrides and legacy OFF', t => {
  const before = invalidations
  const id = 'atomic'
  const rename = t.mock.method(fs, 'renameSync')
  assert.deepEqual(store.statusOf(id), implicit)
  store.stampDefault(id, true)
  store.stampDefault(id, true)
  assert.equal(rename.mock.callCount(), 1)
  assert.deepEqual(disk(id), { id, enabled: true, auto: true })
  assert.deepEqual(store.statusOf(id), autoOn)
  assert.equal(invalidations, before)
  store.stampDefault(id, false)
  assert.deepEqual(disk(id), { id, enabled: false, auto: true })
  if (process.platform !== 'win32') assert.equal(fs.statSync(marker(id)).mode & 0o777, 0o600)
  store.stampDefault(id, false)
  assert.equal(rename.mock.callCount(), 2)
  assert.equal(invalidations, before + 1)
  store.stampDefault(id, true)
  assert.deepEqual(disk(id), { id, enabled: true, auto: true })
  assert.deepEqual(store.statusOf(id), autoOn)
  assert.equal(invalidations, before + 2)
  store.setEnabled(id, true)
  store.stampDefault(id, false)
  assert.equal(rename.mock.callCount(), 4)
  assert.deepEqual(disk(id), { id, enabled: true })
  assert.equal(invalidations, before + 2)
  store.setEnabled(id, false)
  store.stampDefault(id, true)
  assert.deepEqual(disk(id), { id, enabled: false })
  assert.equal(invalidations, before + 3)
  assert.deepEqual(fs.readdirSync(dir), [path.basename(marker(id))])
  fs.writeFileSync(marker(id), JSON.stringify({ id }))
  store.stampDefault(id, true)
  assert.deepEqual(store.statusOf(id), manual(false))
  assert.deepEqual(disk(id), { id })
})

test('a plain file in place of the marker directory leaves missing markers implicit', () => {
  const blocked = path.join(home, 'blocked')
  fs.writeFileSync(blocked, 'not a directory')
  const blockedStore = createDisabledStore(blocked, assert.fail)
  assert.deepEqual(blockedStore.statusOf('missing'), implicit)
  assert.throws(() => blockedStore.setEnabled('missing', false))
  assert.deepEqual(blockedStore.statusOf('missing'), implicit)
})

test('invalid, empty or unreadable marker protects OFF and can be repaired manually', t => {
  const id = 'corrupt'
  fs.mkdirSync(dir, { recursive: true })
  for (const raw of ['', '{broken', 'null', '{"id":"different","enabled":true}']) {
    fs.writeFileSync(marker(id), raw)
    const before = warnings.length
    assert.equal(store.isEnabled(id), false)
    assert.deepEqual(store.statusOf(id), manual(false))
    store.stampDefault(id, true)
    assert.equal(fs.readFileSync(marker(id), 'utf8'), raw)
    assert.ok(warnings.length > before)
  }
  store.setEnabled(id, true)
  assert.deepEqual(store.statusOf(id), manual(true))
  const readFile = fs.readFileSync
  t.mock.method(fs, 'readFileSync', (file, ...args) => {
    if (file === marker(id)) throw Object.assign(new Error('denied'), { code: 'EACCES' })
    return readFile(file, ...args)
  })
  assert.deepEqual(store.statusOf(id), manual(false))
  assert.equal(store.isEnabled(id), false)
  assert.equal(warnings.at(-1).code, 'EACCES')
})

test('startup sweep honors the projected preset and a default-on row mounted after the main plugin', () => {
  store.setEnabled('startup-manual', false)
  for (const s of [blank('startup'), { ...blank('projected'), selected: 'design' }, blank('startup-manual'),
    { ...blank('started'), boundary: { lastTurn: 1, openTurnStartSeq: null } }]) live.set(s.id, s)
  apply(ctx)
  assert.deepEqual(store.statusOf('startup'), autoOff)
  assert.deepEqual(store.statusOf('projected'), autoOn)
  assert.deepEqual(store.statusOf('started'), implicit)
  assert.deepEqual(store.statusOf('startup-manual'), manual(false))
  const off = mountRow()
  try {
    assert.deepEqual(store.statusOf('startup'), autoOn)
    assert.deepEqual(store.statusOf('startup-manual'), manual(false))
    assert.deepEqual(store.statusOf('started'), implicit)
  } finally { off() }
  assert.deepEqual(store.statusOf('startup'), autoOff)
  assert.deepEqual(store.statusOf('projected'), autoOn)
})

test('default-on follows a five-minute-old live blank chat without another creation or preset event', async () => {
  const s = blank('reuse-live')
  assert.deepEqual(create(s), autoOff)
  s.header.createdAt -= 300_000
  s.seq = 1 // a lifecycle event is not a turn
  const off = mountRow()
  try {
    assert.deepEqual(store.statusOf(s.id), autoOn)
    const state = await api('state', s.id)
    assert.equal(state.enabled, true)
    assert.equal(state.enabledBy, 'default')
  } finally { off() }
  assert.deepEqual(store.statusOf(s.id), autoOff)
})

test('default-on mounted before main plugin and unloaded blank chats resumed after restart both follow current default', () => {
  const preMount = blank('pre-mount-blank')
  const preMountOld = { ...blank('pre-mount-started'), boundary: { lastTurn: 1, openTurnStartSeq: null } }
  const preMountManual = blank('pre-mount-manual')
  const preMountSub = { id: 'pre-mount-sub', header: { parentSession: 'pre-mount-blank', agentPreset: 'standard' }, boundary: { lastTurn: 0, openTurnStartSeq: null } }
  const resumedBlank = { ...blank('resumed-blank'), firstLifecycleSeq: 1, seq: 1 }
  resumedBlank.header.createdAt -= 300_000
  const resumedStarted = { ...blank('resumed-started'), firstLifecycleSeq: 3, seq: 3, boundary: { lastTurn: 1, openTurnStartSeq: null } }
  for (const s of [preMount, preMountOld, preMountSub, resumedBlank, resumedStarted]) store.stampDefault(s.id, false)
  store.setEnabled(preMountManual.id, false)
  for (const s of [preMount, preMountOld, preMountManual, preMountSub]) live.set(s.id, s)
  // Simulate main plugin unloaded when default-on mounts (studio.restampBlank is null)
  const savedRestamp = studio.restampBlank
  studio.restampBlank = null
  const off = mountRow()
  try {
    assert.deepEqual(store.statusOf(preMount.id), autoOff) // default-on ran while main was unloaded
    apply(ctx) // main plugin mounts afterward
    assert.deepEqual(store.statusOf(preMount.id), autoOn)
    assert.deepEqual(store.statusOf(preMountOld.id), autoOff)
    assert.deepEqual(store.statusOf(preMountManual.id), manual(false))
    assert.deepEqual(store.statusOf(preMountSub.id), autoOff)
    // Unloaded blank chat resumed from disk via session/created (DSH reuseSetup)
    assert.deepEqual(create(resumedBlank), autoOn)
    assert.deepEqual(create(resumedStarted), autoOff)
  } finally {
    off()
    if (!studio.restampBlank) studio.restampBlank = savedRestamp
  }
  assert.deepEqual(store.statusOf(preMount.id), autoOff)
  assert.deepEqual(store.statusOf(resumedBlank.id), autoOff)
})

test('normal and custom presets start OFF, design ON, and all new chats have explicit defaults', () => {
  for (const preset of ['standard', 'creative', 'custom']) assert.deepEqual(create(blank(preset, preset)), autoOff)
  const before = invalidations
  assert.deepEqual(create(blank('design', 'design')), autoOn)
  assert.deepEqual(disk('design'), { id: 'design', enabled: true, auto: true })
  services.agentPresets.defaultId = 'design'
  try { assert.deepEqual(create({ id: 'fallback', header: {} }), autoOn) }
  finally { services.agentPresets.defaultId = 'standard' }
  assert.equal(invalidations, before)
  select('design', 'standard')
  assert.deepEqual(store.statusOf('design'), autoOff)
  const off = mountRow()
  try {
    const count = invalidations
    assert.deepEqual(create(blank('opted')), autoOn)
    select('opted', 'creative')
    assert.deepEqual(store.statusOf('opted'), autoOn)
    assert.equal(invalidations, count)
  } finally { off() }
  assert.deepEqual(store.statusOf('opted'), autoOff)
  assert.deepEqual(create(blank('after-opt-out')), autoOff)
})

test('changes to defaults and presets leave started turns and manual choices alone in both directions', () => {
  const started = blank('auto-started'), open = blank('auto-open')
  create(started)
  started.boundary = { lastTurn: 1, openTurnStartSeq: null }
  create(open)
  open.boundary = { lastTurn: 0, openTurnStartSeq: 0 }
  for (const enabled of [true, false]) {
    const id = 'manual-' + enabled
    create(blank(id))
    studio.setEnabled(id, enabled)
  }
  const opted = blank('opted-started')
  const off = mountRow()
  try {
    for (const { id } of [started, open]) {
      assert.deepEqual(store.statusOf(id), autoOff)
      select(id, 'design')
      assert.deepEqual(store.statusOf(id), autoOff)
    }
    assert.deepEqual(store.statusOf('manual-false'), manual(false))
    assert.deepEqual(create(opted), autoOn)
    opted.boundary = { lastTurn: 1, openTurnStartSeq: null }
  } finally { off() }
  assert.deepEqual(store.statusOf('manual-true'), manual(true))
  assert.deepEqual(store.statusOf(opted.id), autoOn)
  select(opted.id, 'creative')
  assert.deepEqual(store.statusOf(opted.id), autoOn)
})

test('selecting a preset never claims an untouched restored chat or an unknown session', () => {
  const id = 'restore-empty'
  apply(ctx)
  const off = mountRow()
  try { assert.deepEqual(create({ ...blank(id), firstLifecycleSeq: 0, seq: 1 }), implicit) }
  finally { off() }
  for (const sid of [id, 'unknown']) {
    assert.deepEqual(store.statusOf(sid), implicit)
    select(sid, 'creative')
    assert.deepEqual(store.statusOf(sid), implicit)
    assert.equal(fs.existsSync(marker(sid)), false)
  }
})

test('seeded and inherited forks stay exempt even when they have an automatic marker', () => {
  const forks = [{ ...blank('seeded'), header: { isSeeded: true } }, { ...blank('inherited'), inheritedEventCount: 1 }]
  for (const s of forks) {
    store.stampDefault(s.id, false)
    assert.deepEqual(create(s), autoOff)
    select(s.id, 'design')
    assert.deepEqual(store.statusOf(s.id), autoOff)
  }
  const off = mountRow()
  try { for (const s of forks) assert.deepEqual(store.statusOf(s.id), autoOff) }
  finally { off() }
})

test('restores, open turns, independent forks and legacy hosts protect earlier chats', () => {
  assert.deepEqual(create({ ...blank('busy'), boundary: { lastTurn: 0, openTurnStartSeq: 0 } }), implicit)
  assert.deepEqual(create({ ...blank('resume'), firstLifecycleSeq: 5 }), implicit)
  assert.deepEqual(create({ ...blank('fork'), header: { isSeeded: true }, inheritedEventCount: 3 }), implicit)
  const { agents, agentPresets } = services
  services.agents = services.agentPresets = undefined
  try {
    assert.deepEqual(create({ ...blank('old'), events: [{}] }), implicit)
    assert.deepEqual(create({ ...blank('old-seq'), seq: 1 }), implicit)
    assert.deepEqual(create({ id: 'old-time', header: { createdAt: Date.now() - 86400000 } }), implicit)
    assert.deepEqual(create({ id: 'old-seed', header: { isSeeded: true } }), implicit)
    assert.deepEqual(create(blank('legacy-design', 'design')), autoOn)
    assert.deepEqual(create(blank('legacy-fresh')), autoOff)
    live.get('legacy-fresh').seq = 1
    select('legacy-fresh', 'design')
    assert.deepEqual(store.statusOf('legacy-fresh'), autoOff)
  } finally { Object.assign(services, { agents, agentPresets }) }
})

test('subagents inherit either parent state even with a seed and a later preset event', () => {
  create(blank('parent-on', 'design'))
  create(blank('parent-off'))
  for (const [parentSession, preset, expected] of [['parent-on', 'creative', implicit], ['parent-off', 'design', autoOff]]) {
    for (const isSeeded of [false, true]) {
      const id = 'sub-' + parentSession + (isSeeded ? '-seeded' : '')
      const inheritedEventCount = isSeeded ? 4 : 0
      const child = { id, header: { origin: 'subagent', parentSession, isSeeded, delegationDepth: 1, agentPreset: preset },
        firstLifecycleSeq: inheritedEventCount, inheritedEventCount, boundary: { lastTurn: isSeeded ? 2 : 0, openTurnStartSeq: null } }
      assert.deepEqual(create(child), expected)
      select(id, preset)
      assert.deepEqual(store.statusOf(id), expected)
    }
  }
  assert.deepEqual(create({ id: 'restored-child', header: { parentSession: 'parent-off' }, firstLifecycleSeq: 7, inheritedEventCount: 4 }), implicit)
  assert.deepEqual(create({ id: 'started-child', header: { parentSession: 'parent-off' }, boundary: { lastTurn: 1, openTurnStartSeq: null } }), implicit)
  const off = mountRow()
  try { assert.deepEqual(store.statusOf('sub-parent-off'), autoOff) }
  finally { off() }
  assert.deepEqual(store.statusOf('sub-parent-on'), implicit)
})

test('switching presets changes defaults exactly once, never overrides a manual choice', () => {
  const id = 'switch'
  create(blank(id))
  const before = invalidations
  select(id, 'design')
  assert.deepEqual(store.statusOf(id), autoOn)
  select(id, 'standard')
  select(id, 'custom')
  assert.deepEqual(store.statusOf(id), autoOff)
  assert.equal(invalidations, before + 2)
  studio.setEnabled(id, false)
  select(id, 'design')
  assert.deepEqual(store.statusOf(id), manual(false))
  assert.equal(invalidations, before + 2)
  studio.setEnabled(id, true)
  select(id, 'creative')
  assert.deepEqual(store.statusOf(id), manual(true))
  assert.equal(invalidations, before + 3)
})

test('failed atomic rename cannot veto creation, change a previous choice or leave temp files', async t => {
  const id = 'failed'
  create(blank('standard'))
  create(blank('healthy'))
  const before = invalidations, logged = warnings.length
  const rename = fs.renameSync
  t.mock.method(fs, 'renameSync', (from, to) => {
    if (to === marker(id) || to === marker('standard')) throw new Error('disk full')
    return rename(from, to)
  })
  assert.deepEqual(create(blank(id)), implicit)
  assert.doesNotThrow(() => select(id, 'standard'))
  assert.deepEqual(store.statusOf(id), implicit)
  assert.doesNotThrow(() => select('standard', 'design'))
  assert.throws(() => store.setEnabled('standard', true), /disk full/)
  const res = await api('toggle', 'standard', { enabled: true })
  assert.equal(res.code, 500)
  assert.deepEqual(store.statusOf('standard'), autoOff)
  assert.equal(invalidations, before)
  assert.ok(warnings.length >= logged + 3)
  const off = mountRow()
  try {
    assert.deepEqual(store.statusOf('standard'), autoOff)
    assert.deepEqual(store.statusOf('healthy'), autoOn)
  } finally { off() }
  assert.ok(fs.readdirSync(dir).every(f => f.endsWith('.json')))
})

test('read-only sidebar operations keep default OFF and archiving preserves both kinds of OFF', async () => {
  const id = 'sidebar'
  create(blank(id))
  const file = path.join(home, 'test.html')
  fs.writeFileSync(file, '<title>Example</title>')
  for (const [route, fields] of [['state'], ['open', { target: file }], ['view', { view: 'single' }], ['close', {}]]) {
    const res = await api(route, id, fields)
    assert.equal(res.code, 200, route)
    assert.equal(res.enabled, false)
    assert.equal(res.enabledBy, 'default')
  }
  events['workspace/session-archived']({ sessionId: id })
  assert.deepEqual(store.statusOf(id), autoOff)
  const res = await api('toggle', id, { enabled: false })
  assert.equal(res.enabledBy, 'manual')
  events['workspace/session-archived']({ sessionId: id })
  assert.deepEqual(create(blank(id, 'design')), manual(false))
})

test('external changes invalidate before the skill middleware runs, once per effective change', async () => {
  const id = 'external', session = blank(id)
  create(session)
  const scope = { session }
  const before = invalidations
  assert.deepEqual(await skillProvider.list({ scope }), [])
  assert.equal(await skillProvider.get(designSkill, { scope }), undefined)
  assert.equal(gate.length, 14)
  assert.ok(gate.every(when => !when({ agent: scope })))
  for (const cold of [{}, { session: {} }, { session: { id: '' } }]) {
    assert.deepEqual(await skillProvider.list({ scope: cold }), [designSkill])
  }
  const step = async count => {
    const decision = { kind: 'enter', messages: [] }
    const result = await events['agent/pre-step']({ agent: scope }, async () => {
      assert.equal(invalidations, before + count)
      return decision
    })
    assert.equal(result, decision)
    assert.equal(invalidations, before + count)
  }
  fs.writeFileSync(marker(id), JSON.stringify({ id, enabled: true }))
  await step(1)
  assert.deepEqual(await skillProvider.list({ scope }), [designSkill])
  assert.ok(gate.every(when => when({ agent: scope })))
  fs.unlinkSync(marker(id)) // manual ON -> implicit ON
  await step(1)
  fs.writeFileSync(marker(id), JSON.stringify({ id }))
  await step(2)
  await step(2)
  assert.deepEqual(await skillProvider.list({ scope }), [])
  events['session/disposed'](session)
})

test('DSH 0.3 registry resolves the active agent scope dynamically', async () => {
  const ordinary = blank('registry-normal')
  const design = blank('registry-design', 'design')
  create(ordinary)
  create(design)
  let registry
  tools.apply({ tools: {
    include: value => { registry = value },
    register: () => { assert.fail('must not use the legacy register contract') },
  } })
  const agent = { session: ordinary }, other = { session: design }
  assert.equal(registry.getAll().length, 14)
  assert.equal(registry.getAll(other).length, 14)
  assert.deepEqual(registry.getAll(agent), [])
  assert.equal(registry.get('preview_page', agent), undefined)
  await api('toggle', ordinary.id, { enabled: true })
  assert.equal(registry.getAll(agent).length, 14)
  const preview = registry.get('preview_page', agent)
  assert.equal(preview?.name, 'preview_page')
  await api('toggle', ordinary.id, { enabled: false })
  assert.deepEqual(registry.getAll(agent), [])
  assert.equal(registry.getAll(other).length, 14)
  await assert.rejects(async () => preview.execute({}, { agent }), /会话已关闭/)
})

test('composer-only polling, preset and plugin refresh, manual versus default OFF, rollback and ensureStudioEnabled', async t => {
  let client
  const remote = {}, doc = { visibilityState: 'visible' }
  const react = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useState: init => [typeof init === 'function' ? init() : init, () => {}],
    useEffect: () => {},
  }
  const win = { __ModuleLoader__: { load: ({ factory }) => { client = factory(() => react) } } }
  new Function('window', 'document', read('lib/client.js'))(win, doc)
  client.apply({
    effect() {},
    inject: ([name], fn) => {
      if (name === 'remote') fn({ remote: { $on: (event, f) => { remote[event] = f } } })
    },
  })
  const T = client._test, sid = 'composer', g = T.toggleStore(sid), p = T.poller(sid)
  const button = (lang = 'ZH') => T.ComposerToggle({ sid, t: key => T[lang][key] }).props
  const calls = []
  let source = 'default', defaultEnabled = false, fail = false
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (url.endsWith('/toggle')) {
      const body = JSON.parse(init.body)
      calls.push(body)
      return Response.json(fail ? { error: 'persist failed' } : { enabled: body.enabled, enabledBy: 'manual' }, { status: fail ? 500 : 200 })
    }
    return Response.json({ enabled: source === 'implicit' || (source === 'default' && defaultEnabled), enabledBy: source, screens: [] })
  })
  const tick = () => new Promise(resolve => setImmediate(resolve))
  assert.equal(button().disabled, true)
  p.refs++
  try {
    p.start()
    await tick()
    assert.equal(T.pollGap(p), 5000)
    assert.equal(button()['aria-pressed'], false)
    assert.equal(button().title, '设计台已关闭（新会话默认关，点此开启；可在插件页修改默认）')
    assert.match(button('EN').title, /or change the default in Plugins/)
    p.kick()
    await tick()
    assert.equal(g.snap().enabledBy, 'default') // byte-identical response
    const inactive = T.poller('inactive')
    defaultEnabled = true
    remote['plugin-manager/changed']({ reason: 'enable' })
    await tick()
    assert.equal(button()['aria-pressed'], true)
    assert.equal(g.enabledBy, 'default')
    assert.equal(inactive.req, 0)
    doc.visibilityState = 'hidden'
    defaultEnabled = false
    const req = p.req
    remote['plugin-manager/changed']({ reason: 'disable' })
    assert.equal(p.req, req)
    p.heavy++
    remote['plugin-manager/changed']({ reason: 'disable' })
    await tick()
    assert.equal(button()['aria-pressed'], false)
    p.heavy--
    doc.visibilityState = 'visible'
    const updates = []
    g.subs.add(st => updates.push(st.enabledBy))
    for (source of ['manual', 'implicit', 'default']) {
      remote['agent-preset/selected'](sid)
      await tick()
      assert.equal(button().title, T.ZH[source === 'manual' ? 'composerToggleOffTip' :
        source === 'implicit' ? 'composerToggleOnTip' : 'composerToggleDefaultOffTip'])
    }
    assert.deepEqual(updates, ['manual', 'implicit', 'default'])
    assert.equal(calls.length, 0)
    fail = true
    await assert.rejects(T.ensureStudioEnabled(sid), /persist failed/)
    assert.equal(g.enabledBy, 'default')
    assert.equal(g.enabled, false)
    fail = false
    button().onClick()
    await g.drain
    assert.equal(g.enabledBy, 'manual')
    assert.equal(button()['aria-pressed'], true)
    assert.equal(await T.ensureStudioEnabled(sid), true)
    assert.equal(calls.length, 2)
    await g.set(false)
    assert.equal(button().title, T.ZH.composerToggleOffTip)
    await T.ensureStudioEnabled(sid)
    assert.deepEqual(calls.at(-1), { session: sid, enabled: true, draft: true })
    assert.equal(g.enabledBy, 'manual')
    assert.equal(g.enabled, true)
  } finally { p.refs--; p.stop() }
})
