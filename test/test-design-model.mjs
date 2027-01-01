// Issue #68: a model of one's own for design work. Real host handlers, with the parts of DSH they talk to.
import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { Readable } from 'node:stream'

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-model-')))
process.env.HOME = process.env.USERPROFILE = home
const { apply } = await import('../lib/index.js')
const { createDesignModel } = await import('../lib/design-model.js')
const { atomicWrite, withFileLock } = await import('../lib/design-transactions.js')
after(() => fs.rmSync(home, { recursive: true, force: true }))

const FLASH = { provider: 'deepseek', model: 'flash' }, MINE = { provider: 'mine', model: 'big' }, OTHER = { provider: 'mine', model: 'small' }
const catalog = { deepseek: ['flash', 'pro'], mine: ['big', 'small'] }
const agents = new Map(), hooks = {}, routes = {}, cleanup = [], warnings = []
let broken = false
let wait = null // Holds back the list of models.
const ctx = {
  logger: { warn: (m) => warnings.push(m) },
  get: (name) => ({
    sessions: { list: () => [...agents.values()].map((a) => a.session), get: (id) => agents.get(id)?.session },
    agents: { get: (id) => agents.get(id), list: () => [...agents.values()], turnBoundaryOf: (s) => ({ lastTurn: s.turns, openTurnStartSeq: null }) },
    agentPresets: { presetForSession: (s) => s.preset, defaultId: 'standard' },
    agentDefaultModel: { currentSelection: () => ({ ...FLASH }) },
    llm: {
      listProviders: () => { if (broken) throw new Error('broken'); return Object.keys(catalog).map((id) => ({ id, name: id.toUpperCase() })) },
      async listModels(id) { await wait; if (!catalog[id]) throw new Error('no such provider'); if (catalog[id] === 'down') throw new Error('down'); return catalog[id].map((m) => ({ provider: id, id: m, name: m + '!' })) },
      resolveCallConfig: async (c) => c,
    },
  })[name],
  on: (name, fn) => { (hooks[name] ??= []).push(fn) },
  effect: (fn) => { const off = fn(); if (typeof off === 'function') cleanup.push(off) },
  webServer: { register: (r) => { routes[r.path.split('/').pop()] = r.handler; return () => {} }, getOrigin: () => 'http://127.0.0.1:1' },
}
apply(ctx)
after(() => { for (const off of cleanup.reverse()) off() })
const emit = async (name, ...args) => { for (const fn of hooks[name] ?? []) await fn(...args) }
const settle = () => new Promise((r) => setTimeout(r, 20))
const same = (a, b) => a?.provider === b.provider && a.model === b.model && a.reasoningEffort === b.reasoningEffort
/**
 * As DSH does it: the session first, then the agent. Every model choice is an event in the log, a branch copies
 * the log of its source (`from`) as it is, and nothing can be written while an event is being announced.
 * `picks` is what was chosen since the chat was opened.
 */
async function chat(id, preset = 'standard', { turns = 0, parentSession, origin, model = FLASH, from, log = [], failing = 0 } = {}) {
  const events = from ? [...from.session.log, { type: 'session/end-seed', seq: from.session.seq, time: Date.now() }] : log
  const session = { id, preset, turns, log: events, get seq() { return events.length }, inheritedEventCount: from ? from.session.seq : 0, readEvents: async (at = 0) => { if (failing-- > 0) throw new Error('not now'); return events.slice(at) },
    header: { createdAt: Date.now(), agentPreset: preset, parentSession, origin, isSeeded: !!from } }
  const picks = []
  let announcing = false
  session.append = (type, data) => {
    if (announcing) throw new Error('append reentered')
    const event = { type, data, seq: events.length, time: Date.now() }
    events.push(event)
    announcing = true
    try { for (const fn of hooks['session/event'] ?? []) fn(session, event) } finally { announcing = false }
  }
  const current = () => events.findLast((e) => e.type === 'model/selection')?.data ?? model
  const agent = { id, session, picks, model: { current: () => ({ ...current() }), select: (m) => { if (!same(current(), m)) { picks.push({ ...m }); session.append('model/selection', { ...m }) } } } }
  agents.set(id, agent)
  await emit('session/created', session)
  await emit('agent/created', { agent })
  return agent
}
const api = (name, session, body, kind = 'owner') => new Promise((resolve) => {
  const req = Readable.from(body ? [Buffer.from(JSON.stringify({ session, ...body }))] : [])
  Object.assign(req, { method: body ? 'POST' : 'GET', url: '/dsh-design-studio/api/' + name + '?session=' + session, headers: { host: '127.0.0.1:1' }, socket: { remoteAddress: '127.0.0.1' } })
  routes[name](req, { writeHead(code) { this.code = code }, end(raw) { resolve({ code: this.code, ...JSON.parse(raw) }) } }, { id: 'p', principal: { kind } })
})
const on = (pick = MINE, session = '') => api('model', session, { on: true, ...pick })
const off = (session = '') => api('model', session, { on: false })
const now = (agent) => agent.model.current()
const file = path.join(home, '.dsh', 'cache', 'dsh-design-studio-model.json'), records = file.slice(0, -5)
/** What another DSH on this computer writes. */
const elsewhere = (next) => { const was = JSON.parse(fs.readFileSync(file, 'utf8')); fs.writeFileSync(file, JSON.stringify({ ...was, ...next, rev: was.rev + 1 })) }
/** A turn starts: DSH announces it, then reads the model at once. */
const turn = (agent) => { for (const fn of hooks['agent/status']) void fn({ agent, status: 'running' }); return now(agent) }
/** Holds back the list of models while `during` runs. */
async function slowly(start, during) {
  let go
  wait = new Promise((r) => { go = r })
  const job = start()
  await settle()
  const other = during() // Saves at once; only its answer waits for the list as well.
  await settle()
  go(); wait = null
  await other
  return job
}

test('as long as it is off nothing is touched, and nothing is written', async () => {
  const a = await chat('off-design', 'design'), b = await chat('off-standard')
  await api('toggle', 'off-standard', { enabled: true })
  assert.deepEqual([a.picks, b.picks], [[], []])
  assert.deepEqual([fs.existsSync(file), fs.existsSync(records)], [false, false])
  const info = await api('model', 'off-design')
  assert.deepEqual([info.code, info.supported, info.on, info.pick, info.using], [200, true, false, null, FLASH])
  assert.deepEqual(info.groups, [{ id: 'deepseek', name: 'DEEPSEEK', models: [{ id: 'flash', name: 'flash!' }, { id: 'pro', name: 'pro!' }] }, { id: 'mine', name: 'MINE', models: [{ id: 'big', name: 'big!' }, { id: 'small', name: 'small!' }] }])
})

test('new design chats get the model, others, helpers and earlier ones do not', async () => {
  const earlier = await chat('earlier', 'design', { turns: 3 })
  assert.equal((await on()).on, true)
  const design = await chat('design', 'design'), plain = await chat('plain')
  const helper = await chat('helper', 'design', { parentSession: 'design' }), reopened = await chat('reopened', 'design', { turns: 5 })
  assert.deepEqual(design.picks, [MINE])
  assert.deepEqual([plain.picks, helper.picks, earlier.picks, reopened.picks], [[], [], [], []])
  await off()
  assert.deepEqual(now(design), FLASH)
})

test('the chat one is in changes at once, also when it has a history, and goes back', async () => {
  const a = await chat('here', 'design', { turns: 2, model: { ...FLASH, reasoningEffort: 'high' } })
  const r = await on(MINE, 'here')
  assert.deepEqual([r.using, r.pick.name, r.pick.providerName], [MINE, 'big!', 'MINE'])
  assert.deepEqual(now(a), MINE)
  await on(OTHER, 'here')
  assert.deepEqual(now(a), OTHER)
  await off('here')
  assert.deepEqual(now(a), { ...FLASH, reasoningEffort: 'high' })
  assert.deepEqual((await api('model', 'here')).pick.model, 'small') // Kept for the next time.
})

test('the Studio switch and the mode decide, on by default for every new chat does not', async () => {
  await on()
  const a = await chat('switch', 'standard', { turns: 1 })
  await api('toggle', 'switch', { enabled: true })
  assert.deepEqual(now(a), MINE)
  await api('toggle', 'switch', { enabled: false })
  assert.deepEqual(now(a), FLASH)

  const b = await chat('mode')
  for (const [preset, model] of [['design', MINE], ['standard', FLASH]]) {
    b.session.preset = preset
    await emit('agent-preset/selected', 'mode', preset)
    await settle()
    assert.deepEqual(now(b), model, preset)
  }

  const row = await import('dsh-design-studio/default-on')
  let unmount
  row.apply({ effect: (fn) => { unmount = fn() } })
  const c = await chat('every-new-chat')
  assert.equal((await api('model', 'every-new-chat')).on, true)
  const old = await chat('every-old-chat', 'standard', { turns: 2 })
  old.session.header.createdAt = Date.now() - 60_000
  for (const a of [c, old]) a.session.append('tool/call', { name: 'write', arguments: '{}', callId: '1' })
  await settle()
  assert.deepEqual([c.picks, old.picks], [[], []])
  // Until the AI starts on a design in it. Not in a chat from before the feature was turned on.
  for (const a of [c, old]) a.session.append('tool/call', { name: 'preview_page', arguments: '{}', callId: '2' })
  await settle()
  unmount()
  assert.deepEqual([c.picks, old.picks], [[MINE], []])
  // In Design mode it was switched at the start. What was chosen since then stays.
  const d = await chat('design-by-default', 'design')
  d.model.select(OTHER)
  d.session.append('tool/call', { name: 'preview_page', arguments: '{}', callId: '1' })
  await settle()
  assert.deepEqual(now(d), OTHER)
  await off()
})

test('what the user picks by hand stays', async () => {
  await on()
  const a = await chat('by-hand', 'design')
  a.model.select({ provider: 'deepseek', model: 'pro' })
  await emit('agent/created', { agent: a })
  turn(a)
  await on(OTHER)
  await off()
  assert.deepEqual(now(a), { provider: 'deepseek', model: 'pro' })
})

test('a branch keeps what it came with, and only what we changed goes back', async () => {
  const pro = { provider: 'deepseek', model: 'pro' }
  await on()
  const source = await chat('source', 'design'), switched = await chat('source-switch', 'standard', { turns: 1 }), byHand = await chat('source-hand', 'design', { turns: 1 })
  await api('toggle', 'source-switch', { enabled: true })
  await settle() // Nobody picks in the very millisecond in which another chat is switched.
  byHand.model.select(MINE)
  const design = await chat('branch', 'design', { from: source }), plain = await chat('branch-switch', 'standard', { from: switched })
  const side = await chat('branch-side', 'design', { from: source, parentSession: 'source', origin: 'side' }), rewind = await chat('branch-rewind', 'design', { from: source, parentSession: 'source', origin: 'rewind' })
  const hand = await chat('branch-hand', 'design', { from: byHand }), old = await chat('branch-pro', 'design', { from: await chat('old-design', 'design', { turns: 4, model: pro }), model: pro })
  for (const id of ['branch', 'branch-switch', 'branch-hand', 'branch-pro']) await emit('agent-preset/selected', id, agents.get(id).preset)
  await settle()
  const all = [design, plain, side, rewind, hand, old]
  assert.deepEqual(all.map(turn), [MINE, MINE, MINE, MINE, MINE, pro])
  assert.ok(all.every((a) => !a.picks.length))
  await off()
  assert.deepEqual(all.map(now), [FLASH, FLASH, FLASH, FLASH, MINE, pro])
})

test('whoever spoke last is heard: picked by hand, then Studio is turned on again', async () => {
  await on()
  const a = await chat('last-word', 'standard', { turns: 1 })
  a.model.select({ provider: 'deepseek', model: 'pro' })
  await api('toggle', 'last-word', { enabled: true })
  assert.deepEqual(now(a), MINE)
  await off()
  assert.deepEqual(now(a), { provider: 'deepseek', model: 'pro' })
})

test('back to the same model with another effort: the branch taken before goes back as well', async () => {
  const high = { ...MINE, reasoningEffort: 'high' }
  await on(OTHER)
  const a = await chat('same-model', 'design', { model: high })
  await on(MINE, 'same-model')
  assert.deepEqual(now(a), MINE)
  const branch = await chat('same-model-branch', 'design', { from: a })
  await off()
  assert.deepEqual([now(a), now(branch)], [high, high])
  a.model.select({ ...MINE, reasoningEffort: 'low' }) // Theirs from now on, also after the chat was opened again.
  await emit('session/disposed', a.session)
  await on(OTHER)
  await off()
  await emit('agent/created', { agent: a })
  assert.deepEqual(turn(a), { ...MINE, reasoningEffort: 'low' })
})

test('a command at the start of a message begins the design work, whatever mark follows it', async () => {
  await on()
  for (const [i, text] of ['/ui-design 做个网页', '/ui-design，做个网页', '/ui-design.', '<skill_content name="ui-design">\n…'].entries()) {
    const a = await chat('command-' + i)
    await api('toggle', 'command-' + i, { enabled: false })
    await api('toggle', 'command-' + i, { enabled: true, draft: true })
    a.session.append('user/message', { source: { kind: 'user' }, content: [{ type: 'text', text }] })
    await settle()
    assert.deepEqual(now(a), MINE, text)
  }
  await off()
})

test('a draft is no reason to replace what was picked by hand', async () => {
  await on()
  const a = await chat('draft-over-hand')
  await api('toggle', 'draft-over-hand', { enabled: true })
  a.model.select(OTHER)
  await api('toggle', 'draft-over-hand', { enabled: true, draft: true })
  assert.deepEqual(now(a), OTHER)
  await off()
})

test('turned off and on with another model while a chat was closed: it does not go on with the first one', async () => {
  await on()
  const a = await chat('missed-it', 'design')
  agents.delete('missed-it')
  await emit('session/disposed', a.session)
  await off()
  await on(OTHER)
  assert.deepEqual(now(await chat('missed-it', 'design', { turns: 2, log: a.session.log })), FLASH)
  await off()
})

test('around to the model it began with: a branch and the chat itself keep the effort chosen there', async () => {
  await on(OTHER)
  const a = await chat('circle', 'design', { model: MINE })
  await on(MINE, 'circle')
  const branch = await chat('circle-branch', 'design', { from: a }), high = { ...MINE, reasoningEffort: 'high' }
  for (const chat of [a, branch]) chat.model.select(high)
  await off()
  assert.deepEqual([turn(a), turn(branch)], [high, high])
})

test('many chats switched in one go each find their own way back', async () => {
  await off()
  const models = [FLASH, { provider: 'deepseek', model: 'pro' }, { ...FLASH, reasoningEffort: 'max' }]
  const all = []
  for (let i = 0; i < 30; i++) all.push(await chat('crowd-' + i, 'design', { model: models[i % 3] }))
  await on()
  assert.ok(all.every((a) => same(now(a), MINE)))
  assert.equal(new Set(all.map((a) => a.session.log.at(-1).time)).size, 30)
  await off()
  assert.deepEqual(all.map(now), all.map((_, i) => models[i % 3]))
})

test('two DSH on this computer switch at the same moment: each chat finds its own way back', async () => {
  const base = path.join(home, 'two'), file = path.join(base, 'model.json')
  const set = (on) => atomicWrite(file, JSON.stringify({ on, pick: MINE, since: 1, rev: 1 }))
  fs.mkdirSync(base)
  set(true)
  const open = () => {
    const chats = new Map()
    const services = { agents: { get: (id) => chats.get(id) }, llm: { listModels: async () => [{ id: MINE.model }] } }
    const models = createDesignModel({ file, dir: path.join(base, 'records'), write: atomicWrite, lock: withFileLock, service: (name) => services[name], counts: () => 'yes', fresh: () => true, log: (e) => assert.fail(e) })
    const add = (id, model) => {
      const events = []
      const session = { id, header: {}, get seq() { return events.length }, readEvents: async (at) => events.slice(at) }
      const select = (data) => { const event = { type: 'model/selection', data, seq: events.length, time: Date.now() }; events.push(event); models.note(id, event) }
      chats.set(id, { id, session, model: { current: () => events.at(-1)?.data ?? model, select } })
      return chats.get(id)
    }
    return { models, add }
  }
  const one = open(), two = open(), chats = []
  for (let i = 0; i < 40; i++) {
    const a = one.add('a' + i, FLASH), b = two.add('b' + i, OTHER)
    await Promise.all([one.models.sync('a' + i), two.models.sync('b' + i)])
    assert.deepEqual([now(a), now(b)], [MINE, MINE])
    chats.push([a, one, FLASH], [b, two, OTHER])
  }
  set(false)
  for (const [chat, { models }, model] of chats) { models.align(chat.id); assert.deepEqual(now(chat), model, chat.id) }
})

test('DSH gives the log new numbers when it is updated: still known', async () => {
  await on()
  const a = await chat('renumbered', 'design')
  agents.delete('renumbered')
  await emit('session/disposed', a.session)
  await off()
  const log = [{ type: 'turn/end', time: 1, data: {} }, ...a.session.log].map((event, seq) => ({ ...event, seq }))
  assert.deepEqual(now(await chat('renumbered', 'design', { turns: 2, log })), FLASH)
})

test('a branch which was closed while the feature was turned off goes back when it is opened', async () => {
  await on()
  const source = await chat('asleep', 'design')
  agents.delete('asleep')
  await emit('session/disposed', source.session)
  await off()
  const again = await chat('asleep', 'design', { turns: 2, log: source.session.log }), branch = await chat('asleep-branch', 'design', { from: source })
  assert.deepEqual([now(again), now(branch)], [FLASH, FLASH])
})

test('a draft which was added to an ordinary chat changes nothing until the design work starts', async () => {
  await on()
  const a = await chat('draft', 'standard', { turns: 3 }), b = await chat('draft-new'), c = await chat('draft-manual')
  for (const id of ['draft', 'draft-new']) assert.equal((await api('toggle', id, { enabled: false })).code, 200)
  await api('toggle', 'draft-manual', { enabled: true })
  for (const id of ['draft', 'draft-new', 'draft-manual']) assert.deepEqual(await api('toggle', id, { enabled: true, draft: true }), { code: 200, ok: true, enabled: true, enabledBy: 'manual' })
  a.session.append('tool/call', { name: 'write', arguments: '{}', callId: '1' })
  a.session.append('tool/call', { name: 'skill', arguments: '{"name":"something-else"}', callId: '2' })
  // A path which merely begins like the command of the skill.
  for (const text of ['看看这个接口\n/ui-design/api/list', '/ui-design-helper 是什么', '帮我修复 404\n/ui-design.css?v=12', '/ui-design.css 没加载', '/ui-design?lang=zh 返回 404', '/ui-design/api 报错', '/ui-design:8080 打不开', '<skill_content name="other">\n/ui-design/api/list\n/ui-design 也提到了\n</skill_content>', '```\n/ui-design\n```\n这是什么命令']) a.session.append('user/message', { source: { kind: 'user' }, content: text })
  await settle()
  assert.deepEqual([turn(a), turn(b), turn(c)], [FLASH, FLASH, MINE])
  a.session.append('tool/call', { name: 'skill', arguments: '{"name":"ui-design"}', callId: '3' })
  b.session.append('tool/call', { name: 'preview_page', arguments: '{}', callId: '1' })
  await settle()
  assert.deepEqual([now(a), now(b)], [MINE, MINE])
  a.model.select(OTHER) // Once: what the user picks afterwards stays.
  a.session.append('tool/call', { name: 'preview_page', arguments: '{}', callId: '4' })
  await settle()
  assert.deepEqual(now(a), OTHER)
  await off()
  assert.deepEqual([now(a), now(b), now(c)], [OTHER, FLASH, FLASH])
})

test('turned off in one window while another is still turning it on: off it stays', async () => {
  await off()
  const a = await chat('race', 'design')
  const late = await slowly(() => on(MINE, 'race'), () => off())
  assert.deepEqual(a.picks, [])
  assert.deepEqual([late.code, late.error, (await api('model', 'race')).on], [409, 'model changed elsewhere', false])
  // The list of models is slow too: the answer tells what holds when it is there.
  await on()
  const info = await slowly(() => api('model', 'race'), () => off())
  assert.equal(info.on, false)
})

test('turned off in another DSH: the next turn already runs on the usual model', async () => {
  await on()
  const a = await chat('two-apps', 'design'), b = await chat('two-apps-long', 'design')
  assert.deepEqual([turn(a), turn(b)], [MINE, MINE])
  elsewhere({ on: false })
  assert.deepEqual(turn(a), FLASH)
  await emit('agent/pre-step', { agent: b, messages: [] }, async () => ({ kind: 'enter', messages: [] })) // In the middle of a long turn.
  assert.deepEqual(now(b), FLASH)
})

test('picked by hand while we were still asking: that counts, and it is not ours to take back', async () => {
  await on()
  const pro = { provider: 'deepseek', model: 'pro' }
  const a = await chat('hand-race')
  const first = await slowly(() => api('toggle', 'hand-race', { enabled: true }), () => a.model.select(pro))
  assert.deepEqual([first.code, now(a)], [200, pro])
  const b = await chat('hand-effort')
  await slowly(() => api('toggle', 'hand-effort', { enabled: true }), () => b.model.select({ ...FLASH, reasoningEffort: 'max' }))
  assert.deepEqual(now(b), { ...FLASH, reasoningEffort: 'max' })
  await off()
  assert.deepEqual([now(a), now(b)], [pro, { ...FLASH, reasoningEffort: 'max' }])
  // The same while the choice of the dialog is checked, and while the history is read.
  await on()
  const e = await chat('hand-dialog', 'design', { turns: 2 }), f = await chat('hand-history', 'design', { turns: 2 })
  await slowly(() => on(MINE, 'hand-dialog'), () => e.model.select(pro))
  f.model.select({ ...FLASH, reasoningEffort: 'low' })
  const read = f.session.readEvents
  let go
  f.session.readEvents = async (at) => { await new Promise((r) => { go = r }); return read(at) }
  await emit('session/disposed', f.session) // Opened again: its history has not been read.
  const late = on(MINE, 'hand-history')
  await settle()
  f.model.select(pro)
  go()
  await settle()
  go()
  await late
  f.session.readEvents = read
  assert.deepEqual([now(e), now(f)], [pro, pro])
  await off()
  // Away and back to the same model by hand: a choice of their own. Only the effort changed: still ours.
  await on()
  const c = await chat('hand-back', 'design'), d = await chat('only-effort', 'design')
  await settle()
  for (const m of [pro, MINE]) c.model.select(m)
  d.model.select({ ...MINE, reasoningEffort: 'high' })
  await off()
  assert.deepEqual([now(c), now(d)], [MINE, FLASH])
})

test('no way back, no switch: when it cannot be written down the chat stays on its model', async () => {
  await on()
  fs.rmSync(records, { recursive: true, force: true })
  fs.writeFileSync(records, 'in the way')
  const a = await chat('no-record', 'design')
  const r = await on(MINE, 'no-record')
  assert.deepEqual([now(a), r.using], [FLASH, FLASH])
  fs.rmSync(records)
  await on(MINE, 'no-record')
  assert.deepEqual(now(a), MINE)
  await off()
  assert.deepEqual(now(a), FLASH)
})

test('a switch which cannot be written down leaves the chat on the model before, which still goes back', async () => {
  await on()
  const a = await chat('second-fails', 'design')
  const before = fs.readdirSync(records)
  fs.chmodSync(records, 0o500)
  const r = await on(OTHER, 'second-fails')
  fs.chmodSync(records, 0o700)
  if (process.platform !== 'win32' && process.getuid() !== 0) assert.deepEqual([r.using, fs.readdirSync(records)], [MINE, before])
  await off()
  assert.deepEqual(now(a), FLASH)
})

test('the history cannot be read at first: the chat goes back as soon as it can be', async () => {
  await on()
  const a = await chat('unreadable', 'design')
  agents.delete('unreadable')
  await emit('session/disposed', a.session)
  await off()
  const again = await chat('unreadable', 'design', { turns: 2, log: a.session.log, failing: 1 })
  assert.deepEqual(now(again), FLASH, 'failed once')
  await on()
  const b = await chat('unreadable-long', 'design')
  agents.delete('unreadable-long')
  await emit('session/disposed', b.session)
  await off()
  const late = await chat('unreadable-long', 'design', { turns: 2, log: b.session.log, failing: 4 })
  assert.deepEqual(now(late), MINE)
  turn(late)
  await new Promise((r) => setTimeout(r, 120))
  assert.deepEqual(now(late), FLASH)
})

test('nobody has read the history yet when a turn starts: it goes back before the model is read', async () => {
  await on()
  const a = await chat('no-time', 'design')
  await emit('session/disposed', a.session) // As when the plugin has just been loaded.
  a.session.snapshotEvents = () => a.session.log
  elsewhere({ on: false })
  assert.deepEqual(turn(a), FLASH)
})

test('Studio turned off elsewhere the moment the design work starts: off it stays', async () => {
  await on()
  const a = await chat('draft-race')
  await api('toggle', 'draft-race', { enabled: false })
  await api('toggle', 'draft-race', { enabled: true, draft: true })
  const marker = path.join(home, '.dsh', 'cache', 'dsh-design-studio-disabled', createHash('sha256').update('draft-race').digest('hex') + '.json')
  // The other window writes between the first look and the lock.
  const open = fs.openSync
  fs.openSync = (file, ...rest) => { if (file === marker + '.lock') { fs.openSync = open; fs.writeFileSync(marker, JSON.stringify({ id: 'draft-race', enabled: false })) } return open(file, ...rest) }
  a.session.append('tool/call', { name: 'preview_page', arguments: '{}', callId: '1' })
  assert.equal(fs.openSync, open)
  await settle()
  assert.deepEqual([now(a), JSON.parse(fs.readFileSync(marker, 'utf8')).enabled], [FLASH, false])
})

test('the record cannot be given its name, as when DSH quits right then: it still goes back, also after a restart', async () => {
  await on()
  const a = await chat('no-rename', 'design')
  const rename = fs.renameSync
  fs.renameSync = (from, to) => {
    if (path.dirname(to) === records && !path.basename(from).startsWith('.')) throw Object.assign(new Error('in use'), { code: 'EIO' })
    return rename(from, to)
  }
  const r = await on(OTHER, 'no-rename')
  assert.deepEqual(r.using, OTHER)
  await on(MINE, 'no-rename')
  fs.renameSync = rename
  agents.delete('no-rename')
  await emit('session/disposed', a.session)
  await off()
  const again = await chat('no-rename', 'design', { turns: 2, log: a.session.log })
  assert.deepEqual(now(again), FLASH)
  assert.ok(fs.readdirSync(records).every((name) => name.endsWith('.json') && !name.startsWith('.')))
})

test('a new design chat which went back switches again, also when another DSH turns it on', async () => {
  await on()
  const a = await chat('again', 'design')
  await off()
  assert.deepEqual(now(a), FLASH)
  const { createDesignModel } = await import('../lib/design-model.js')
  const other = createDesignModel({ file, dir: records, write: fs.writeFileSync, lock: (_, fn) => fn(), service: ctx.get, counts: () => 'yes', fresh: () => true })
  const live = (session, event) => other.note(session.id, event)
  hooks['session/event'].push(live)
  await other.save({ on: true, ...MINE }, '')
  hooks['session/event'].splice(hooks['session/event'].indexOf(live), 1)
  assert.deepEqual(now(a), MINE)
  await off()
})

test('turned off elsewhere while a tool runs: the very next request is on the usual model', async () => {
  await on()
  const a = await chat('long-tool', 'design')
  assert.deepEqual(turn(a), MINE)
  elsewhere({ on: false })
  a.session.append('tool/result', { callId: '1' })
  await null // DSH goes on once the result is written, and reads the model first.
  assert.deepEqual(now(a), FLASH)
})

test('a dialog which still shows it as on does not turn it on again', async () => {
  await on()
  const { rev } = await api('model', '')
  await off()
  const r = await api('model', '', { on: true, ...OTHER, rev })
  assert.deepEqual([r.code, r.error, (await api('model', '')).on], [409, 'model changed elsewhere', false])
  const fresh = await api('model', '')
  assert.equal((await api('model', '', { on: true, ...OTHER, rev: fresh.rev })).code, 200)
  await off()
})

test('closed and opened again while its history is read: the slow answer does not count', async () => {
  await on()
  const a = await chat('reopened-fast', 'design')
  a.session.turns = 2
  await emit('session/disposed', a.session)
  const read = a.session.readEvents, early = await read()
  let go
  a.session.readEvents = () => new Promise((r) => { go = () => r(early) })
  const slow = emit('agent/created', { agent: a })
  await settle()
  await emit('session/disposed', a.session)
  a.session.readEvents = read
  const again = emit('agent/created', { agent: a })
  a.model.select(OTHER)
  await settle()
  go()
  await Promise.all([slow, again])
  await off()
  assert.deepEqual(now(a), OTHER)
})

test('turning it off in an old window keeps the model which was chosen in another one', async () => {
  await on()
  await on(OTHER)
  await api('model', '', { on: false, ...MINE })
  assert.equal((await api('model', '')).pick.model, 'small')
})

test('another model: this chat and new ones, not the other chats with a history', async () => {
  await on()
  const here = await chat('change-here', 'design'), other = await chat('change-other', 'design'), blank = await chat('change-blank', 'design')
  here.session.turns = other.session.turns = 2
  await on(OTHER, 'change-here')
  assert.deepEqual([now(here), turn(other), now(blank)], [OTHER, MINE, OTHER])
  await off()
  assert.deepEqual([now(here), now(other), now(blank)], [FLASH, FLASH, FLASH])
})

test('what was saved is reported as saved, also when the list of models fails right after', async () => {
  broken = true
  const r = await on()
  broken = false
  assert.deepEqual([r.code, r.on, r.groups, r.missing], [200, true, [], false])
  await off()
})

test('another DSH holds the turn to switch and does not let go: the chat still goes back at once', async () => {
  await on()
  const agent = await chat('held', 'design')
  elsewhere({ on: false })
  fs.writeFileSync(file + '.turn', JSON.stringify({ pid: process.pid, at: Date.now() }))
  try { assert.deepEqual(turn(agent), FLASH) } finally { fs.rmSync(file + '.turn', { force: true }) }
  await settle()
  assert.match(warnings.pop() ?? '', /./)
})

test('a model which is gone is not used, and the chat starts all the same', async () => {
  await on()
  const mine = catalog.mine
  for (const state of [undefined, 'down', ['small']]) {
    if (state) catalog.mine = state; else delete catalog.mine
    const a = await chat('gone-' + state, 'design')
    assert.deepEqual(a.picks, [])
    assert.equal((await on()).code, 409)
  }
  const info = await api('model', '')
  assert.deepEqual([info.on, info.missing, info.pick.name], [true, true, 'big'])
  catalog.mine = mine
  assert.equal((await api('model', '')).missing, false)
  await off()
})

test('switched twice in a row, the last one counts', async () => {
  await on()
  const a = await chat('twice')
  let go
  wait = new Promise((r) => { go = r })
  const both = [api('toggle', 'twice', { enabled: true }), api('toggle', 'twice', { enabled: false })]
  await settle()
  go(); wait = null
  await Promise.all(both)
  assert.deepEqual(now(a), FLASH)
  await off()
})

test('bad requests change nothing, and a DSH which is too old says so', async () => {
  const before = fs.readFileSync(file, 'utf8')
  for (const body of [{}, { on: 'yes' }, { on: true, ...MINE, rev: 'x' }, { on: true, provider: 1, model: 'x' }, { on: true, provider: 'x'.repeat(301), model: 'x' }]) assert.equal((await api('model', '', body)).code, 400)
  assert.equal((await api('model', '', { on: true })).code, 409)
  for (const body of [undefined, { on: false }]) assert.equal((await api('model', '', body, 'guest')).code, 403)
  assert.equal(fs.readFileSync(file, 'utf8'), before)
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600)
  for (const agent of agents.values()) delete agent.model.select
  assert.equal((await api('model', '')).supported, false)
  await chat('old').then((a) => { delete a.model })
})
