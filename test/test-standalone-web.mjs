/**
 * 独立版的浏览器外壳（lib/standalone/web）和它接进 lib/client.js 的那几处：
 *   node --test test/test-standalone-web.mjs
 *
 * 本地起一个极简后台：静态文件、换票、Outbox、state 是假的，鉴权、CSP、接口放行名单用的是真的那几份模块。
 * 有 Chrome 系浏览器就真开一个无头的跑整条链；没有就跳过那几条，逻辑用例照跑。
 */
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import { after, test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { createBrowser } from '../lib/browser.js'
import { checkRoutePolicy, STANDALONE_CAPABILITIES } from '../lib/standalone/policy.js'
import { applySecurityHeaders, createConsoleAuth } from '../lib/standalone/security.js'

const read = file => fs.readFileSync(new URL('../lib/' + file, import.meta.url), 'utf8')
const API = '/dsh-design-studio/api/'
const S = '/standalone/api/'
const WEB = '/standalone/web/'
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')

// ── 不开浏览器的几条 ────────────────────────────────────────────────────────

const mod = (() => {
  const react = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
    useState: init => [typeof init === 'function' ? init() : init, () => {}],
    useRef: (value = null) => ({ current: value }),
    useCallback: fn => fn, useMemo: fn => fn(), useEffect() {}, useLayoutEffect() {},
  }
  let loaded
  globalThis.window = { __ModuleLoader__: { load: ({ factory }) => { loaded = factory(name => (name === 'react' ? react : null)) } } }
  new Function(read('client.js'))()
  return loaded
})()
const {
  ZH, STYLES, submitLocalDraft, removeLocalDraftItem, discardLocalFrozenBatch,
  createFixStatusJournal, fixStatusList, fixNoteFp, draftStorageKey, isPathWithinRoot,
  loadStandaloneDrafts, saveStandaloneDrafts, loadStandaloneFixState, saveStandaloneFixState,
  settleFixDelivery, makeDocBatch, pngToSend, useShell,
} = mod._test

function memStorage() {
  const map = new Map()
  return {
    getItem: k => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)) },
    removeItem: k => { map.delete(k) },
    dump: () => Object.fromEntries(map),
  }
}

/** 一份草稿 + 一条等着发的便签，submitDraft 按给的顺序回 */
function draftRig(replies, { targetKey = 'design-1', fixNote = { id: 'fix-1', title: '按钮太小', detail: '手机上点不准', selector: '.btn', state: '' } } = {}) {
  const fp = fixNoteFp(fixNote)
  const text = `修复便签 [${fixNote.id}]：${fixNote.title}`
  const fixMeta = { target: targetKey, ids: [fixNote.id], fps: { [fixNote.id]: fp }, text, marker: text }
  const fix = { text, label: '修复便签', icon: 'states', targetKey, sourceRev: 7, fixMeta }
  const rig = {
    draft: { text: '顺便改成绿色', items: [fix], sending: false, frozenBatch: null },
    sent: [], said: [], errors: [], flushed: 0, fixNote, fp,
  }
  rig.fixSession = {
    journal: createFixStatusJournal(),
    pending: [{ ids: [fixNote.id], fps: { [fixNote.id]: fp }, text, marker: text, target: targetKey }],
  }
  rig.marks = []
  const { put } = rig.fixSession.journal
  rig.fixSession.journal.put = (...args) => { rig.marks.push(args); return put.apply(rig.fixSession.journal, args) }
  rig.submit = extra => submitLocalDraft({
    sid: 'session-1', draft: rig.draft, busy: false, targetKey, sourceRev: 7,
    getDraft: () => rig.draft, updateDraft: patch => { rig.draft = { ...rig.draft, ...patch } },
    say: msg => rig.said.push(msg), sayErr: msg => rig.errors.push(msg), t: (key, vars) => key + (vars ? JSON.stringify(vars) : ''),
    standaloneHost: { submitDraft: async payload => { rig.sent.push(payload); const reply = replies.shift(); return typeof reply === 'function' ? reply(rig) : reply } },
    fixSession: rig.fixSession, flushFixStatuses: () => { rig.flushed++ }, ...extra,
  })
  return rig
}

test('失败冻结原批次与 requestId、不标 sent；期间新增文字进下一批缓冲，重试严格复发原批次', async () => {
  const rig = draftRig([
    { ok: false, error: '连不上后台' },
    { ok: true, deduped: true, status: {} },
    { ok: true, status: {} },
  ])
  await rig.submit()
  // 冻结后原批次进 frozenBatch，当前输入区清空给下一批用
  assert.ok(rig.draft.frozenBatch)
  assert.equal(rig.draft.frozenBatch.requestId, rig.sent[0].requestId)
  assert.equal(rig.draft.text, '')
  assert.equal(rig.draft.items.length, 0)
  assert.equal(rig.draft.sending, false)
  assert.match(rig.errors[0], /obFail.*连不上后台/)
  assert.deepEqual(rig.marks, [])
  assert.equal(rig.fixSession.pending.length, 1)

  // 失败等待重试期间用户追加了新文字：只进下一批，不混入已冻结批次
  rig.draft = { ...rig.draft, text: '又想到一句' }
  await rig.submit({ busy: true })
  assert.equal(rig.sent[1].requestId, rig.sent[0].requestId)
  assert.equal(rig.sent[1].text, rig.sent[0].text)
  assert.ok(!rig.sent[1].text.includes('又想到一句'))
  const { sessionId, targetKey, kind, text, fixNoteIds, sourceRev } = rig.sent[1]
  assert.deepEqual({ sessionId, targetKey, kind, fixNoteIds, sourceRev }, { sessionId: 'session-1', targetKey: 'design-1', kind: 'fix', fixNoteIds: ['fix-1'], sourceRev: 7 })
  assert.ok(text.includes('[fix-1]') && text.includes('顺便改成绿色'))
  assert.equal(rig.draft.frozenBatch, null)
  assert.deepEqual([rig.draft.text, rig.draft.items.length, rig.draft.sending], ['又想到一句', 0, false])
  assert.equal(rig.marks.length, 1)
  assert.deepEqual(rig.marks[0].slice(0, 3), ['design-1', ['fix-1'], 'sent'])
  assert.equal(rig.flushed, 1)
  assert.equal(rig.fixSession.pending.length, 0)

  // 再发下一批：新文字用全新的 requestId 发送
  await rig.submit()
  assert.notEqual(rig.sent[2].requestId, rig.sent[1].requestId)
  assert.equal(rig.sent[2].text, '又想到一句')
  assert.deepEqual([rig.draft.text, rig.draft.items.length], ['', 0])
})

test('显式放弃失败批次会清理 frozenBatch、pending 并把 draft 恢复为 open', async () => {
  const rig = draftRig([{ ok: false, error: 'offline' }])
  await rig.submit()
  assert.ok(rig.draft.frozenBatch)
  rig.draft = { ...rig.draft, text: '新写的话' }

  const dropped = discardLocalFrozenBatch({
    draft: rig.draft, getDraft: () => rig.draft, updateDraft: patch => { rig.draft = { ...rig.draft, ...patch } },
    targetKey: 'design-1', fixSession: rig.fixSession, flushFixStatuses: () => { rig.flushed++ },
  })
  assert.equal(dropped, true)
  assert.equal(rig.draft.frozenBatch, null)
  assert.equal(rig.draft.text, '新写的话')
  assert.equal(rig.fixSession.pending.length, 0)
  assert.equal(rig.flushed, 1)
  assert.deepEqual(rig.marks[0], ['design-1', ['fix-1'], 'open', { onlyFrom: 'draft' }])
})

test('独立模式草稿键按 sid+targetKey 隔离，且 submitLocalDraft 绝不把设计 A 的项发给设计 B', async () => {
  assert.equal(draftStorageKey('s1', 'design-A', true), 's1\0design-A')
  assert.equal(draftStorageKey('s1', 'design-B', true), 's1\0design-B')
  assert.notEqual(draftStorageKey('s1', 'design-A', true), draftStorageKey('s1', 'design-B', true))
  assert.equal(draftStorageKey('s1', 'design-A', false), 's1')

  const rig = draftRig([{ ok: true, status: {} }], { targetKey: 'design-A' })
  rig.draft.text = ''
  // 强行用 design-B 调用提交：归属 design-A 的项不得发给 B，也不得被清掉或标 sent
  await rig.submit({ targetKey: 'design-B' })
  assert.equal(rig.sent.length, 0)
  assert.equal(rig.draft.items.length, 1)
  assert.deepEqual(rig.marks, [])
})

test('便利贴指纹防误标 sent，删草稿附件清理 pending 并把 draft 恢复 open', async () => {
  const noteV1 = { id: 'fix-1', page: 'index.html', title: '按钮太小', detail: '手机上点不准', selector: '.btn', state: '', status: 'draft' }
  const fp1 = fixNoteFp(noteV1)
  // 1) 编辑后的新版：内容指纹变了，不能被旧草稿的 sent 回执误标 sent
  const editedOpen = { list: [{ ...noteV1, detail: '改成 44px 高并加大圆角', status: 'open' }] }
  assert.equal(fixStatusList(editedOpen, [{ id: 'fix-1', status: 'sent', fp: fp1 }]), null)
  const editedStillDraft = { list: [{ ...noteV1, detail: '改成 44px 高并加大圆角', status: 'draft' }] }
  const demoted = fixStatusList(editedStillDraft, [{ id: 'fix-1', status: 'sent', fp: fp1 }])
  assert.equal(demoted[0].status, 'open')
  // 2) 未修改的原版：指纹一致，正常标 sent
  const unchanged = { list: [noteV1] }
  const sent = fixStatusList(unchanged, [{ id: 'fix-1', status: 'sent', fp: fp1 }])
  assert.equal(sent[0].status, 'sent')

  // 3) 删草稿附件：清理 pending 并仅把 draft 恢复为 open（不回退 sent/resolved）
  const rig = draftRig([])
  const ok = removeLocalDraftItem({
    index: 0, draft: rig.draft, getDraft: () => rig.draft,
    updateDraft: patch => { rig.draft = { ...rig.draft, ...patch } },
    targetKey: 'design-1', fixSession: rig.fixSession, flushFixStatuses: () => { rig.flushed++ },
  })
  assert.equal(ok, true)
  assert.equal(rig.draft.items.length, 0)
  assert.equal(rig.fixSession.pending.length, 0)
  assert.equal(rig.flushed, 1)
  const batch = rig.fixSession.journal.snapshot()['design-1']
  assert.deepEqual(batch, [{ id: 'fix-1', status: 'open', onlyFrom: 'draft' }])
  assert.equal(fixStatusList({ list: [noteV1] }, batch)[0].status, 'open')
  assert.equal(fixStatusList({ list: [{ ...noteV1, status: 'sent' }] }, batch), null)
  assert.equal(fixStatusList({ list: [{ ...noteV1, status: 'resolved' }] }, batch), null)
})

/** 原生画布发一条便签、没等到回执。之后外壳报什么用 rig.hear 送 */
async function unsureRig(options) {
  const rig = draftRig([{ ok: true, how: 'unsure', requestId: 'ledger-1' }], options)
  rig.traced = []
  rig.persisted = 0
  rig.fixSession.persist = () => { rig.persisted++ }
  await rig.submit({ standaloneHost: { submitDraft: async payload => { rig.sent.push(payload); return { ok: true, how: 'unsure', requestId: 'ledger-1' } }, traceDelivery: id => rig.traced.push(id) } })
  rig.hear = event => settleFixDelivery(event, {
    fixSession: rig.fixSession, draftOf: key => (key === 'design-1' ? rig.draft : undefined), flushFixStatuses: () => { rig.flushed++ },
  })
  rig.status = () => rig.fixSession.journal.snapshot()['design-1']?.[0]
  return rig
}

test('没等到回执的便签不算发过：待确认留着、按请求号等下文，确认送到或进了队列才标 sent', async () => {
  for (const type of ['sent', 'fallback']) {
    const rig = await unsureRig()
    assert.ok(rig.marks.every(([, , status]) => status !== 'sent'))
    assert.equal(rig.status().status, 'draft')
    assert.equal(rig.fixSession.pending.length, 1, '待确认的不清')
    assert.equal(rig.draft.frozenBatch, null)
    assert.deepEqual(rig.traced, ['ledger-1'], '认外壳实际用的请求号')
    assert.ok(rig.persisted > 0)

    assert.equal(rig.hear({ type: 'sent', requestId: 'someone-else' }), false)
    assert.equal(rig.status().status, 'draft')
    // 用户重发：换了号接着等，旧号来的回话不算
    assert.equal(rig.hear({ type: 'resent', previousRequestId: 'ledger-1', nextRequestId: 'ledger-2' }), true)
    assert.equal(rig.hear({ type: 'sent', requestId: 'ledger-1' }), false)
    assert.equal(rig.fixSession.pending.length, 1)

    const before = rig.flushed
    assert.equal(rig.hear({ type, requestId: 'ledger-2' }), true)
    assert.deepEqual(rig.status(), { id: 'fix-1', status: 'sent', fp: rig.fp })
    assert.equal(rig.fixSession.pending.length, 0)
    assert.deepEqual(rig.fixSession.unsure, [])
    assert.ok(rig.flushed > before)
    assert.equal(rig.hear({ type, requestId: 'ledger-2' }), false, '同一件事只办一次')
  }
})

test('没等到回执时便签被改过：迟到的回执不会把新内容标成发过', async () => {
  const rig = await unsureRig()
  rig.hear({ type: 'sent', requestId: 'ledger-1' })
  const batch = [rig.status()]
  const [same] = fixStatusList({ list: [{ ...rig.fixNote, status: 'draft' }] }, batch)
  const [edited] = fixStatusList({ list: [{ ...rig.fixNote, title: '按钮再大一点', status: 'draft' }] }, batch)
  assert.deepEqual([same.status, edited.status], ['sent', 'open'])
})

test('放弃没等到回执的便签：退回待修；草稿里、别的批次里还占着的不动', async () => {
  const alone = await unsureRig()
  alone.hear({ type: 'dismissed', requestId: 'ledger-1' })
  assert.deepEqual(alone.status(), { id: 'fix-1', status: 'open', onlyFrom: 'draft' })
  assert.deepEqual([alone.fixSession.pending.length, alone.fixSession.unsure.length], [0, 0])

  const drafted = await unsureRig()
  drafted.draft = { ...drafted.draft, items: drafted.sent[0].items }
  drafted.hear({ type: 'dismissed', requestId: 'ledger-1' })
  assert.equal(drafted.status().status, 'draft', '草稿里还有一份')

  const twice = await unsureRig()
  twice.fixSession.unsure.push({ ...twice.fixSession.unsure[0], requestId: 'ledger-9' })
  twice.hear({ type: 'dismissed', requestId: 'ledger-1' })
  assert.equal(twice.status().status, 'draft', '另一批还没下文')
  // 反过来：从草稿里拿掉，也不能把还在路上的退回去
  twice.draft = { ...twice.draft, items: twice.sent[0].items }
  removeLocalDraftItem({
    index: 0, draft: twice.draft, getDraft: () => twice.draft, updateDraft: patch => { twice.draft = { ...twice.draft, ...patch } },
    targetKey: 'design-1', fixSession: twice.fixSession, flushFixStatuses() {},
  })
  assert.equal(twice.status().status, 'draft')
})

test('没等到回执的便签刷新后还记得，坏掉的记录跳过', async () => {
  const rig = await unsureRig()
  const at = { storage: memStorage(), origin: 'http://127.0.0.1:9001' }
  saveStandaloneFixState('sid-1', rig.fixSession, at)
  const saved = loadStandaloneFixState('sid-1', at)
  const session = { journal: createFixStatusJournal(), pending: saved.pending, unsure: saved.unsure }
  session.journal.load(saved.journal)
  assert.equal(settleFixDelivery({ type: 'sent', requestId: 'ledger-1' }, { fixSession: session }), true)
  assert.deepEqual(session.journal.snapshot(), { 'design-1': [{ id: 'fix-1', status: 'sent', fp: rig.fp }] })
  assert.deepEqual([session.pending, session.unsure], [[], []])
  const [key] = Object.keys(at.storage.dump())
  at.storage.setItem(key, JSON.stringify({ journal: {}, pending: [], unsure: [null, { requestId: 1 }, { requestId: 'a', fixEntries: [{}] }] }))
  assert.deepEqual(loadStandaloneFixState('sid-1', at).unsure, [])
  // 老版本存的没有这一栏
  at.storage.setItem(key, JSON.stringify({ journal: {}, pending: [] }))
  assert.deepEqual(loadStandaloneFixState('sid-1', at).unsure, [])
})

const MB = 1024 * 1024
/** 攒一份文档，记下每次传出去多大。页是 { jpg, title, key } */
async function batches(app, pages, { shrunk = 0 } = {}) {
  const calls = []
  let shrinks = 0
  const batch = makeDocBatch({ app, send: async (list, at, last) => {
    calls.push({ keys: list.map(page => page.key), at, last, bytes: Buffer.byteLength(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'studio_write', arguments: { route: 'doc', body: { pages: list, at, ...last } } } })) })
    return { ok: true, n: at + list.length }
  } })
  for (const page of pages) await batch.add(page, { shrink: async () => { shrinks++; return 'x'.repeat(shrunk) }, tooBig: () => new Error('页太大 ' + page.key) })
  await batch.flush({ done: true })
  return { calls, shrinks }
}
const sheets = (n, bytes) => Array.from({ length: n }, (_, i) => ({ jpg: 'x'.repeat(bytes), title: '第一屏标题', key: 'p' + i }))

test('原生画布导出按字节分批：每次都离 16 MiB 远远的，顺序和页数对得上', async () => {
  // Astra 报的那个：20 页、每页 640 KiB 的图（base64 以后更大），一次就超过 16 MiB
  const { calls } = await batches(true, sheets(45, Math.ceil(640 * 1024 * 4 / 3)))
  assert.deepEqual(calls.flatMap(call => call.keys), Array.from({ length: 45 }, (_, i) => 'p' + i))
  let sent = 0
  for (const call of calls) { assert.equal(call.at, sent); sent += call.keys.length; assert.ok(call.bytes < 7 * MB, `${call.bytes}`) }
  assert.deepEqual(calls.at(-1).last, { done: true })
  assert.ok(calls.slice(0, -1).every(call => !call.last.done))
  // 小页还是二十页一批
  assert.deepEqual((await batches(true, sheets(45, 1000))).calls.map(call => call.keys.length), [20, 20, 5])
  // 中文按三个字节算，不按字数
  const wide = Array.from({ length: 4 }, (_, i) => ({ jpg: '', title: '宽'.repeat(1.5 * MB), key: 'w' + i }))
  assert.ok((await batches(true, wide)).calls.every(call => call.bytes < 7 * MB))
})

test('单独一页就太大：先压一次，压不下来就报错，绝不发出去', async () => {
  const pages = [...sheets(2, 1 * MB), { jpg: 'x'.repeat(12 * MB), title: '长页', key: 'long' }]
  const { calls, shrinks } = await batches(true, pages, { shrunk: 8 * MB })
  assert.equal(shrinks, 1)
  assert.deepEqual(calls.map(call => call.keys), [['p0', 'p1'], ['long'], []])
  assert.ok(calls.every(call => call.bytes < 11 * MB))
  await assert.rejects(batches(true, pages, { shrunk: 11 * MB }), /页太大 long/)
})

test('DSH 里照旧二十页一批，不压图；只在快到后台上限时提前传', async () => {
  const { calls, shrinks } = await batches(false, [...sheets(20, 1 * MB), { jpg: 'x'.repeat(12 * MB), title: '长页', key: 'long' }])
  assert.deepEqual([calls.map(call => call.keys.length), shrinks], [[20, 1], 0])
  assert.ok((await batches(false, sheets(20, 9 * MB))).calls.every(call => call.bytes < 160 * MB))
})

test('整张 PNG：DSH 里、不大的时候原样传；原生画布里太大才缩，缩不下来就报错', async t => {
  const saved = Object.fromEntries(['FileReader', 'document', 'Image', 'URL'].map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]))
  t.after(() => { useShell(null); for (const [name, old] of Object.entries(saved)) old ? Object.defineProperty(globalThis, name, old) : delete globalThis[name] })
  const set = (name, value) => Object.defineProperty(globalThis, name, { configurable: true, writable: true, value })
  let stuck = 0 // 怎么缩都这么大
  const pictures = []
  set('FileReader', class { readAsDataURL(blob) { this.result = 'data:image/png;base64,' + 'x'.repeat(blob.size); setTimeout(() => this.onload()) } })
  set('Image', class { width = 4000; height = 5000; set src(_) { setTimeout(() => this.onload()) } })
  set('URL', Object.assign(class extends saved.URL.value {}, { createObjectURL: () => 'blob:x', revokeObjectURL() {} }))
  set('document', { createElement: () => ({ getContext: () => ({ drawImage() {} }), toBlob(done) { pictures.push([this.width, this.height]); done({ size: stuck || Math.round(this.width * this.height) }) } }) })
  const say = (key, vars) => key + (vars ? JSON.stringify(vars) : '')
  assert.equal((await pngToSend({ size: 30 * MB }, say, 'a')).data.length, 30 * MB)
  useShell({ frameMode: 'srcdoc' })
  assert.deepEqual([(await pngToSend({ size: 9 * MB }, say, 'a')).note, pictures.length], ['', 0])
  const { data, note } = await pngToSend({ size: 4000 * 5000 }, say, 'a')
  assert.ok(data.length <= 10 * MB && data.length > 6 * MB, `${data.length}`)
  assert.match(note, new RegExp(`xoShrunk\\{"w":${pictures.at(-1)[0]},"h":${pictures.at(-1)[1]}\\}`))
  stuck = 30 * MB
  await assert.rejects(pngToSend({ size: 30 * MB }, say, 'long'), /xoPageBig.*long/)
})

test('sessionStorage 刷新持久化按 origin+sid 隔离，恢复草稿、frozenBatch 和未落盘回执，且路径校验阻断工作区外样张', () => {
  const store = memStorage()
  const drafts = new Map()
  drafts.set(draftStorageKey('sid-1', 'design-A', true), {
    items: [{ text: '批注 A', label: '批注 A', icon: 'states', targetKey: 'design-A' }],
    text: '待发新字',
    sending: true, // 刷新前正在发送中
    frozenBatch: { requestId: 'req-keep-1', targetKey: 'design-A', kind: 'fix', text: '冻结消息', rawText: '冻结消息', items: [], fixNoteIds: ['fix-1'], fixEntries: [], sourceRev: 3, error: 'offline' },
  })
  saveStandaloneDrafts('sid-1', drafts, { storage: store, origin: 'http://127.0.0.1:9001' })
  // 不同 origin / sid 互相不可见
  assert.equal(loadStandaloneDrafts('sid-1', { storage: store, origin: 'http://127.0.0.1:9002' }).size, 0)
  assert.equal(loadStandaloneDrafts('sid-2', { storage: store, origin: 'http://127.0.0.1:9001' }).size, 0)
  const restored = loadStandaloneDrafts('sid-1', { storage: store, origin: 'http://127.0.0.1:9001' })
  const dA = restored.get(draftStorageKey('sid-1', 'design-A', true))
  assert.equal(dA.sending, false)
  assert.equal(dA.text, '待发新字')
  assert.equal(dA.frozenBatch.requestId, 'req-keep-1')

  const j1 = createFixStatusJournal()
  j1.put('design-A', ['fix-1'], 'sent', { fps: { 'fix-1': 'fp-1' } })
  // 尚未落盘的 sent 回执绝不被后来的 draft / open 覆盖降级
  j1.put('design-A', ['fix-1'], 'draft')
  j1.put('design-A', ['fix-1'], 'open', { onlyFrom: 'draft' })
  assert.deepEqual(j1.snapshot(), { 'design-A': [{ id: 'fix-1', status: 'sent', fp: 'fp-1' }] })
  // 锚点字段变化（anchorLabel / fallbackText / page）必须引起指纹变化
  const baseNote = { id: 'fix-1', page: 'index.html', title: 't', detail: 'd', selector: '.a', anchorLabel: '提交', fallbackText: 'Submit', state: '' }
  assert.notEqual(fixNoteFp(baseNote), fixNoteFp({ ...baseNote, anchorLabel: '取消' }))
  assert.notEqual(fixNoteFp(baseNote), fixNoteFp({ ...baseNote, fallbackText: 'Cancel' }))
  assert.notEqual(fixNoteFp(baseNote), fixNoteFp({ ...baseNote, page: 'other.html' }))
  saveStandaloneFixState('sid-1', { journal: j1, pending: [] }, { storage: store, origin: 'http://127.0.0.1:9001' })
  const savedFix = loadStandaloneFixState('sid-1', { storage: store, origin: 'http://127.0.0.1:9001' })
  const j2 = createFixStatusJournal()
  j2.load(savedFix.journal)
  assert.deepEqual(j2.snapshot(), { 'design-A': [{ id: 'fix-1', status: 'sent', fp: 'fp-1' }] })

  // 路径边界检查
  assert.equal(isPathWithinRoot('/work/coffee-site/systems/a/components.html', '/work/coffee-site'), true)
  assert.equal(isPathWithinRoot('/work/coffee-site-2/systems/a/components.html', '/work/coffee-site'), false)
  assert.equal(isPathWithinRoot('/work/coffee-site/../other/components.html', '/work/coffee-site'), false)
  assert.equal(isPathWithinRoot('/Users/guo/.design-studio/systems/global/components.html', '/work/coffee-site'), false)
  assert.equal(isPathWithinRoot('C:\\work\\site\\a\\components.html', 'C:\\work\\site'), true)
  assert.equal(isPathWithinRoot('C:\\work\\site2\\a\\components.html', 'C:\\work\\site'), false)
})

test('外壳文件守住严格 CSP 和令牌的规矩', () => {
  const html = read('standalone/web/index.html')
  const host = read('standalone/web/host.js')
  assert.doesNotMatch(html, /\son\w+\s*=|\sstyle\s*=|<style|javascript:/i)
  for (const [, attrs, body] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) {
    assert.match(attrs, /\ssrc="\/standalone\/web\//)
    assert.equal(body, '')
  }
  assert.doesNotMatch(host, /document\.cookie|_test\b|\beval\(|new Function|innerHTML/)
  assert.doesNotMatch(html + read('standalone/web/host.css'), /https?:\/\//)
})

// ── 假后台 ──────────────────────────────────────────────────────────────────

const listen = server => new Promise((resolve, reject) => {
  server.once('error', reject)
  server.listen(0, '127.0.0.1', () => resolve(server.address().port))
})

async function mockStudio(t, { capabilities = STANDALONE_CAPABILITIES, designs = null, market = null, showcase = null, systems = null, initialOutbox = [] } = {}) {
  const sessionId = 'session-' + randomBytes(4).toString('hex')
  const root = '/work/coffee-site'
  const defaultTargetKey = 'directory-0123456789abcdef'
  const designMap = new Map()
  const seedDesigns = designs || [{
    targetKey: defaultTargetKey,
    workId: 'work-1',
    name: 'coffee-site',
    dir: root,
    fixNotes: [{ id: 'fix-1', page: 'index.html', title: '按钮太小', detail: '手机上点不准', status: 'open', n: 1 }],
  }]
  for (const d of seedDesigns) {
    designMap.set(d.targetKey, {
      ...d,
      fixNotes: { list: d.fixNotes.map(n => ({ ...n })), sig: 'sig-1', errors: [] },
      statuses: [],
    })
  }

  const studio = {
    sessionId,
    root,
    targetKey: seedDesigns[0].targetKey,
    designs: designMap,
    tokens: [],
    requests: [],
    refused: [],
    preview: [],
    outbox: [], // 每次收到的 POST /outbox 原始请求
    storedOutbox: initialOutbox.map((item, idx) => ({ id: 'seed-' + (idx + 1), seq: idx + 1, state: 'pending', ...item })),
    byRequestId: new Map(),
    failOutbox: 0, // 失败且未入队
    dropResponseOutbox: 0, // 服务端实际已入队但回包 500
    failFixSave: 0, // fixsave 返回 busy 模拟未落盘
    statusPolls: 0,
    counts: { pending: initialOutbox.length, leased: 0, acknowledged: 0, waiters: 0, lastSeq: initialOutbox.length },
    get current() { return designMap.get(studio.targetKey) },
    get fixNotes() { return studio.current.fixNotes },
    set fixNotes(v) { studio.current.fixNotes = v },
    get statuses() { return studio.current.statuses },
  }

  // 设计预览在另一个端口：令牌一个字都不能到这边来
  const preview = http.createServer((req, res) => {
    studio.preview.push({ url: req.url, headers: req.headers })
    res.setHeader('Content-Type', 'text/html; charset=utf-8')
    res.end('<!doctype html><meta charset="utf-8"><title>Coffee</title><h1>Good coffee</h1><button>Menu</button>')
  })
  const previewOrigin = 'http://127.0.0.1:' + await listen(preview)

  let auth
  const state = () => {
    const cur = studio.current
    return {
      enabled: true, enabledBy: 'implicit', busy: false, turn: false, turns: 0, rev: 1, openRev: 1, vrev: 0, layoutRev: 0, taskSeq: 0,
      target: { kind: 'file', file: cur.dir + '/index.html', root: cur.dir, designId: cur.targetKey, targetKey: cur.targetKey, scope: 'directory', directory: true },
      targetKey: cur.targetKey, designId: cur.targetKey, scope: 'directory', assetRoot: cur.dir, saveBase: cur.dir, saveReady: true, saveInProject: true,
      url: previewOrigin + '/index.html?d=' + encodeURIComponent(cur.targetKey), origin: previewOrigin, label: 'index.html', source: 'tool', entry: 'index.html', focus: 'index.html',
      pages: ['index.html'], writableKeys: ['index.html'], screens: [{ key: 'index.html', url: previewOrigin + '/index.html?d=' + encodeURIComponent(cur.targetKey), label: 'index', declaredViewport: null }],
      pageSettings: {}, positions: {}, display: {}, changes: [], changedFiles: [], strict: [], impl: {}, hidden: 0, maxScreens: 60,
      phone: { on: false, seen: 0 }, pub: { on: false }, browser: { available: true, source: 'known' }, annotations: null, fixNotes: cur.fixNotes,
    }
  }
  const works = () => ({
    works: [...designMap.values()].map(d => ({
      id: d.workId, workId: d.workId, designId: d.targetKey, scope: 'directory', target: d.dir, dir: d.dir, file: '', name: d.name, title: d.name,
      pinned: false, trial: false, trust: '', from: null, added: 1, updated: 1, exists: true, share: null, publication: null, kind: 'web', screens: 1, first: 'index.html', thumb: 'thumb-1',
    })),
    removed: [],
  })
  const routes = {
    state,
    works,
    open: body => {
      const hit = [...designMap.values()].find(d => d.workId === body.workId || d.dir === body.target || d.targetKey === body.target)
      if (hit) studio.targetKey = hit.targetKey
      return state()
    },
    fixsave: body => {
      if (studio.failFixSave > 0) {
        studio.failFixSave--
        return { ok: false, reason: 'busy' }
      }
      const cur = designMap.get(body.targetKey) || studio.current
      cur.fixNotes = { list: body.fixNotes, sig: 'sig-' + (cur.statuses.length + 2), errors: [] }
      if (body.fixNotes[0]) cur.statuses.push(body.fixNotes[0].status)
      return { ok: true, fixNotes: cur.fixNotes }
    },
    showcase: () => showcase || { list: [] },
    market: () => market || { designs: [], systems: [], styles: [], keys: false },
    systems: () => systems || { dir: '/Users/someone/.design-studio/systems', systems: [] },
  }

  async function handle(req, res) {
    const { pathname, searchParams } = new URL(req.url, 'http://localhost')
    const json = (status, data) => {
      if (status >= 400) studio.refused.push(status + ' ' + req.method + ' ' + pathname + (searchParams.toString() ? '?' + searchParams.toString() : ''))
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify(data))
    }
    studio.requests.push({ method: req.method, url: req.url, headers: req.headers })
    if (pathname === '/probe.js') return res.setHeader('Content-Type', 'text/javascript').end(PROBE)
    if (pathname === '/') {
      const nonce = randomBytes(24).toString('base64')
      applySecurityHeaders(res, { kind: 'page', nonce, previewOrigins: [previewOrigin] })
      res.setHeader('Content-Type', 'text/html; charset=utf-8')
      // 探针也是同源外部脚本，排在外壳前面：从第一行脚本起就盯着
      return res.end(read('standalone/web/index.html').replace(/<meta name="ds-nonce"[^>]*>/, `<meta name="ds-nonce" content="${nonce}"><script src="/probe.js"></script>`))
    }
    if (pathname.startsWith(WEB)) {
      const file = pathname.slice(WEB.length)
      assert.ok(['host.js', 'host.css', 'client.js', 'vendor/react.production.min.js', 'vendor/react-dom.production.min.js'].includes(file), file)
      applySecurityHeaders(res, { kind: 'static' })
      res.setHeader('Content-Type', (file.endsWith('.css') ? 'text/css' : 'text/javascript') + '; charset=utf-8')
      return res.end(read(file === 'client.js' ? file : 'standalone/web/' + file))
    }
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const body = req.method === 'POST' ? JSON.parse(Buffer.concat(chunks).toString() || '{}') : {}
    const exchange = pathname === S + 'exchange'
    const verified = auth.verifyRequest(req, { kind: exchange ? 'exchange' : 'api', allowResourceGrant: pathname.startsWith(API), pathname })
    if (!verified.ok) return json(verified.status, { ok: false, error: verified.reason })
    if (exchange) {
      const { ok, token, reason } = auth.exchangeTicket(body.ticket)
      if (!ok) return json(401, { ok: false, error: reason })
      studio.tokens.push(token)
      return json(200, { ok: true, token, sessionId, workspaceRoot: root, capabilities })
    }
    if (pathname === S + 'capabilities') return json(200, { ok: true, capabilities, sessionId, workspaceRoot: root })
    if (pathname === S + 'grant') return json(200, { ok: true, grant: auth.issueResourceGrant(verified.token, { sessionId, pathname: body.pathname }) })
    if (pathname === S + 'outbox/status') {
      studio.statusPolls++
      // 模拟真实 outbox.list({ limit: 50 }) 分页：最多只返回前 50 条
      return json(200, { ok: true, ...studio.counts, items: studio.storedOutbox.slice(0, 50) })
    }
    if (pathname === S + 'outbox') {
      studio.outbox.push(body)
      if (studio.failOutbox > 0) { studio.failOutbox--; return json(500, { ok: false, error: 'internal' }) }
      let item = body.requestId ? studio.byRequestId.get(body.requestId) : null
      let deduped = !!item
      if (!item) {
        const seq = studio.counts.lastSeq + 1
        item = { id: 'item-' + seq, seq, state: 'pending', ...body }
        studio.storedOutbox.push(item)
        if (body.requestId) studio.byRequestId.set(body.requestId, item)
        studio.counts = { ...studio.counts, pending: studio.counts.pending + 1, lastSeq: seq }
      }
      if (studio.dropResponseOutbox > 0) {
        studio.dropResponseOutbox--
        return json(500, { ok: false, error: 'dropped-after-enqueue' })
      }
      return json(200, { ok: true, item, deduped, status: studio.counts })
    }
    const key = pathname.slice(API.length)
    const policy = checkRoutePolicy(key, req.method, req.method === 'GET' ? Object.fromEntries(searchParams) : body)
    if (!policy.allowed) return json(policy.status, { ok: false, error: policy.reason })
    if (/thumb$/.test(key) || (key === 'showcase' && searchParams.has('f'))) return res.setHeader('Content-Type', 'image/png').end(PNG)
    if (key === 'state' && studio.stateGate) { studio.stateRequested = true; await studio.stateGate }
    json(200, routes[key]?.(body) || { ok: true })
  }
  const server = http.createServer((req, res) => handle(req, res).catch(error => { studio.refused.push(String(error)); res.destroy() }))
  const port = await listen(server)
  auth = createConsoleAuth({ port })
  studio.origin = 'http://127.0.0.1:' + port
  studio.link = () => studio.origin + '/#ticket=' + auth.issueTicket(sessionId) + '&session=' + sessionId
  studio.revoke = () => auth.revokeSession(sessionId)
  t.after(() => { for (const s of [server, preview]) { s.closeAllConnections(); s.close() } })
  return studio
}

const PROBE = `
  try { if (!localStorage.getItem('ds-standalone-lang')) localStorage.setItem('ds-standalone-lang', 'zh') } catch {}
  window.__problems = []
  const note = (kind, text) => window.__problems.push(kind + ': ' + text)
  addEventListener('securitypolicyviolation', e => note('csp', e.violatedDirective + ' ' + e.blockedURI + ' ' + e.sample))
  addEventListener('error', e => note('error', e.message || e.target?.src || e.target?.href), true)
  addEventListener('unhandledrejection', e => note('rejection', e.reason?.message || e.reason))
  for (const level of ['error', 'warn']) { const old = console[level]; console[level] = (...args) => { note(level, args.join(' ')); old.apply(console, args) } }
`

// ── 真浏览器 ────────────────────────────────────────────────────────────────

const browser = createBrowser()
after(() => browser.destroy())
const live = (name, fn) => test(name, { skip: browser.available() ? false : '没找到 Chrome 系浏览器', timeout: 60_000 }, fn)

/** 打开页面并等画布出来；page 上多几个好用的 */
const visit = (studio, options, fn) => browser.withPage({ url: options.url || studio.link(), w: options.w || 1100, h: options.h || 820, dark: options.dark }, async page => {
  const ui = {
    ...page,
    async until(expression, what = expression) {
      for (const deadline = Date.now() + 6000; ; await delay(40)) {
        if (await page.eval(`!!(${expression})`).catch(() => false)) return
        if (Date.now() > deadline) assert.fail('没等到：' + what + '\n' + await page.eval(`document.body.innerText.slice(0, 600) + JSON.stringify(window.__problems)`))
      }
    },
    async press(expression) {
      await ui.until(expression)
      await page.eval(`(${expression}).click()`)
    },
    type: (text, selector = '.ddp-floatchat input') => page.eval(`(() => {
      const input = document.querySelector(${JSON.stringify(selector)})
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(text)})
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })()`),
    /** 现在看得见的按钮、菜单项、页签的名字 */
    labels: () => page.eval(`[...document.querySelectorAll('button, [role=menuitem], [role=tab], [role=option]')].filter(e => e.checkVisibility()).map(e => [e.textContent, e.title, e.getAttribute('aria-label'), e.dataset.tip].join(' ')).join('\\n')`),
    async clean() { assert.deepEqual(await page.eval('window.__problems'), []) },
  }
  if (options.canvas !== false) await ui.until(`document.querySelector('.ddp-floatchat') && document.querySelector('.ddp iframe')`, '画布')
  return fn(ui)
})
const button = name => `[...document.querySelectorAll('.ddp button, .ddp [role=tab], .ddp [role=menuitem]')].find(e => e.checkVisibility() && e.textContent.trim() === ${JSON.stringify(name)})`

/** 令牌只能出现在发给自己后台的 Authorization 里 */
function assertNoLeak(studio) {
  assert.ok(studio.tokens.length)
  for (const { url, headers } of studio.requests) {
    assert.equal(headers.cookie, undefined)
    const { authorization = '', ...rest } = headers
    for (const token of studio.tokens) assert.ok(!(url + JSON.stringify(rest)).includes(token), url)
    if (!url.startsWith(API) && !url.startsWith(S)) assert.equal(authorization, '', url)
  }
  assert.ok(studio.preview.length)
  for (const { url, headers } of studio.preview) {
    assert.equal(headers.authorization, undefined)
    for (const token of studio.tokens) assert.ok(!(url + JSON.stringify(headers)).includes(token))
  }
}

live('票据换令牌、清掉地址栏、严格 CSP 下零报错，刷新后续活', async t => {
  const studio = await mockStudio(t)
  await visit(studio, {}, async page => {
    assert.equal(await page.eval('location.href'), studio.origin + '/')
    const saved = await page.eval(`JSON.parse(sessionStorage.getItem(${JSON.stringify(studio.origin + ':' + studio.sessionId)}))`)
    assert.deepEqual(saved, { token: studio.tokens[0], sessionId: studio.sessionId, workspaceRoot: '/work/coffee-site' })
    // 样式真生效了（CSP 拦掉的话是一片没样式的字），页面没有撑出滚动条
    assert.equal(await page.eval(`getComputedStyle(document.querySelector('.ddp-floatchat')).position`), 'absolute')
    assert.ok(await page.eval(`document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight`))
    // 令牌不挂在页面能摸到的地方，也不拿去给别的源
    assert.equal(await page.eval(`Object.values(window).some(v => typeof v === 'string' && v.includes(${JSON.stringify(studio.tokens[0])}))`), false)
    // 自带短票的地址不再加令牌（两样一起给，后台会拒）
    assert.equal(await page.eval(`(async () => {
      const pathname = ${JSON.stringify(API + 'workthumb')}
      const { grant } = await (await fetch(${JSON.stringify(S + 'grant')}, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pathname }) })).json()
      return (await fetch(pathname + '?id=work-1&_grant=' + grant)).status
    })()`), 200)
    await page.clean()

    await page.eval(`window.__old = true; location.reload()`)
    await page.until(`!window.__old && document.querySelector('.ddp-floatchat') && document.querySelector('.ddp iframe')`, '刷新后的画布')
    await page.clean()
  })
  assert.equal(studio.tokens.length, 1, '刷新不该再换一次票')
  assert.ok(studio.requests.some(({ url }) => url === S + 'capabilities'))
  assert.deepEqual(studio.refused, [])
  assertNoLeak(studio)
})

live('1. 切换设计 A→B 草稿按 targetKey 隔离不串目标，切回 A 草稿仍在', async t => {
  const studio = await mockStudio(t, {
    designs: [
      { targetKey: 'dir-A', workId: 'work-a', name: 'Design A', dir: '/work/coffee-site/design-a', fixNotes: [{ id: 'fix-a', page: 'index.html', title: 'A的按钮', detail: 'A待修', status: 'open', n: 1 }] },
      { targetKey: 'dir-B', workId: 'work-b', name: 'Design B', dir: '/work/coffee-site/design-b', fixNotes: [{ id: 'fix-b', page: 'index.html', title: 'B的标题', detail: 'B待修', status: 'open', n: 1 }] },
    ],
  })
  await visit(studio, {}, async page => {
    // 在设计 A 加入便利贴并输入补充文字
    await page.press(`document.querySelector('.ddp-fix-send')`)
    await page.until(`document.querySelectorAll('.ddp-floatchat .attachment').length === 1`, 'A 便签进草稿')
    await page.type('仅发给设计A')

    // 切到设计 B（通过「我的」点开 Design B）
    await page.press(button(ZH.libMine))
    await page.press(`document.querySelector('.ddp-work button.th[aria-label="Design B"]')`)
    await page.until(`document.querySelector('.ddp iframe')?.src?.includes('dir-B')`, '切到设计 B')
    // 设计 B 草稿必须为空，不能带入 A 的附件和文字
    assert.equal(await page.eval(`document.querySelectorAll('.ddp-floatchat .attachment').length`), 0)
    assert.equal(await page.eval(`document.querySelector('.ddp-floatchat input').value`), '')

    // 在设计 B 发送自己的消息
    await page.type('只给B的消息')
    await page.press(`document.querySelector('.ddp-floatchat .send:not(:disabled)')`)
    await page.until(`document.querySelector('.ddp-floatchat input').value === ''`, 'B 发送完成')
    assert.equal(studio.outbox.length, 1)
    assert.equal(studio.outbox[0].targetKey, 'dir-B')
    assert.equal(studio.outbox[0].text, '只给B的消息')
    assert.deepEqual(studio.outbox[0].fixNoteIds, [])
    // A 的便签绝没被误标 sent
    assert.ok(!studio.designs.get('dir-A').statuses.includes('sent'))

    // 切回设计 A：原草稿和附件完整保留
    await page.press(button(ZH.libMine))
    await page.press(`document.querySelector('.ddp-work button.th[aria-label="Design A"]')`)
    await page.until(`document.querySelector('.ddp iframe')?.src?.includes('dir-A')`, '切回设计 A')
    assert.equal(await page.eval(`document.querySelectorAll('.ddp-floatchat .attachment').length`), 1)
    assert.equal(await page.eval(`document.querySelector('.ddp-floatchat input').value`), '仅发给设计A')
    await page.clean()
  })
  assert.deepEqual(studio.refused, [])
  assertNoLeak(studio)
})

live('2. 服务端已入队但回包 500 + 期间追加新文字：重试复发原冻结批次与同一 requestId（服务端只多 1 条），成功后新文字留待下一批', async t => {
  const studio = await mockStudio(t)
  studio.dropResponseOutbox = 1
  await visit(studio, {}, async page => {
    await page.press(`document.querySelector('.ddp-fix-send')`)
    await page.until(`document.querySelector('.ddp-floatchat .attachment')`, '便签进草稿')
    await page.type('顺便改成绿色')
    await page.press(`document.querySelector('.ddp-floatchat .send:not(:disabled)')`)
    await page.until(`document.querySelector('.ddp-floatchat .ds-frozen')`, '冻结失败批次条')
    assert.equal(studio.storedOutbox.length, 1, '服务端其实已入队')
    // 失败时便签不能标 sent
    await delay(1400)
    assert.ok(!studio.statuses.includes('sent'), studio.statuses.join())

    // 期间追加新文字进下一批缓冲
    await page.type('下一批的新文字')
    assert.equal(await page.eval(`document.querySelector('.ddp-floatchat input').value`), '下一批的新文字')

    // 点击重试：严格复发原冻结批次与同一个 requestId
    await page.press(`document.querySelector('.ddp-floatchat .ds-frozen .retry')`)
    await page.until(`!document.querySelector('.ddp-floatchat .ds-frozen')`, '冻结批次确认并清除')
    await page.until(`document.querySelector('.ds-outbox')?.dataset.state === 'wait'`, '等待接收状态')
    for (const deadline = Date.now() + 5000; !studio.statuses.includes('sent') && Date.now() < deadline;) await delay(40)

    // 服务端按 requestId 幂等，队列中仍只有 1 条，且新文字保留在输入框等待下一批
    assert.equal(studio.outbox.length, 2)
    assert.deepEqual(studio.outbox[1], studio.outbox[0])
    assert.equal(studio.storedOutbox.length, 1)
    assert.equal(await page.eval(`document.querySelector('.ddp-floatchat input').value`), '下一批的新文字')

    // 投递后 Agent 领走，状态切到 work
    studio.counts = { ...studio.counts, pending: 0, leased: 1 }
    await page.until(`document.querySelector('.ds-outbox')?.dataset.state === 'work'`, 'Agent 处理中')

    // 再发下一批的新文字：换新的 requestId，服务端多出第 2 条
    await page.press(`document.querySelector('.ddp-floatchat .send:not(:disabled)')`)
    await page.until(`document.querySelector('.ddp-floatchat input').value === ''`, '下一批清空')
    assert.equal(studio.outbox.length, 3)
    assert.notEqual(studio.outbox[2].requestId, studio.outbox[1].requestId)
    assert.equal(studio.outbox[2].text, '下一批的新文字')
    assert.equal(studio.storedOutbox.length, 2)
    assert.deepEqual((await page.eval('window.__problems')).filter(text => !/500|failed to load/i.test(text)), [])
  })
  assert.deepEqual(studio.statuses, ['draft', 'sent'])
  assert.deepEqual(studio.refused, ['500 POST ' + S + 'outbox'])
  assertNoLeak(studio)
})

live('3. 删草稿附件把 draft 恢复 open；便利贴入草稿后修改内容再发旧草稿不误标 sent', async t => {
  const studio = await mockStudio(t)
  await visit(studio, {}, async page => {
    // 3a) 加入草稿后点击浮窗附件 × 删除：状态从 draft 恢复为 open
    await page.press(`document.querySelector('.ddp-fix-send')`)
    await page.until(`document.querySelector('.ddp-floatchat .attachment')`, '便签进草稿')
    for (const deadline = Date.now() + 5000; studio.fixNotes.list[0].status !== 'draft' && Date.now() < deadline;) await delay(40)
    assert.equal(studio.fixNotes.list[0].status, 'draft')

    await page.press(`document.querySelector('.ddp-floatchat .attachment')`)
    await page.until(`!document.querySelector('.ddp-floatchat .attachment')`, '附件已删')
    for (const deadline = Date.now() + 5000; studio.fixNotes.list[0].status !== 'open' && Date.now() < deadline;) await delay(40)
    assert.equal(studio.fixNotes.list[0].status, 'open')

    // 3b) 重新加入草稿，然后在侧栏修改这条便利贴的内容，再点发送旧草稿：新版不能被误标 sent
    await page.press(`document.querySelector('.ddp-fix-send')`)
    await page.until(`document.querySelector('.ddp-floatchat .attachment')`, '再次进草稿')
    for (const deadline = Date.now() + 5000; studio.fixNotes.list[0].status !== 'draft' && Date.now() < deadline;) await delay(40)

    await page.press(`[...document.querySelectorAll('.ddp-fixnote .ddp-sticky-op')].find(e => e.textContent.trim() === ${JSON.stringify(ZH.anEdit)})`)
    await page.until(`document.querySelector('.ddp-fix-edit [contenteditable]')`, '打开便签编辑框')
    await page.eval(`(() => {
      const ed = document.querySelector('.ddp-fix-edit [contenteditable]')
      ed.textContent = '新版内容：加大圆角和字号'
      ed.dispatchEvent(new Event('input', { bubbles: true }))
    })()`)
    await page.press(`document.querySelector('.ddp-fix-edit button[type="submit"]')`)
    for (const deadline = Date.now() + 5000; studio.fixNotes.list[0].detail !== '新版内容：加大圆角和字号' && Date.now() < deadline;) await delay(40)
    assert.equal(studio.fixNotes.list[0].status, 'open')

    // 发送旧草稿
    await page.press(`document.querySelector('.ddp-floatchat .send:not(:disabled)')`)
    await page.until(`!document.querySelector('.ddp-floatchat .attachment')`, '旧草稿已发出')
    await delay(1500) // 等一轮状态补写定时器
    assert.equal(studio.fixNotes.list[0].status, 'open', '修改后的新版绝不能被误标 sent')
    await page.clean()
  })
  assert.deepEqual(studio.refused, [])
  assertNoLeak(studio)
})

live('独立版首份状态未确认前不开放错误 targetKey 的草稿输入', async t => {
  const studio = await mockStudio(t)
  let release
  studio.stateGate = new Promise(resolve => { release = resolve })
  t.after(() => release())
  await visit(studio, { canvas: false }, async page => {
    try {
      for (const deadline = Date.now() + 6000; !studio.stateRequested && Date.now() < deadline;) await delay(20)
      assert.equal(studio.stateRequested, true)
      await page.until("document.querySelector('.ddp')", '等待后端状态时画布外壳已挂载')
      // 轮询在途时仍可能加载较慢，不能显示会把草稿写到临时空 targetKey 的输入框。
      assert.equal(await page.eval("!!document.querySelector('.ddp-floatchat input')"), false)
    } finally { release() }
    await page.until("document.querySelector('.ddp-floatchat input') && document.querySelector('.ddp iframe')", '确认目标后的画布输入框')
    await page.type('只属于当前设计的草稿')
    await page.until(`Object.keys(sessionStorage).filter(k=>k.startsWith('ds-standalone-drafts:')).some(k=>JSON.parse(sessionStorage.getItem(k))[${JSON.stringify(studio.targetKey)}]?.text==='只属于当前设计的草稿')`, '草稿写入正确目标')
    await page.eval(`location.href = ${JSON.stringify(studio.origin + '/#ticket=bad-ticket-999&session=session-other')}`)
    await page.until("document.querySelector('.ds-notice') && !location.hash", '无效票据提示')
    assert.equal(await page.eval("document.querySelector('.ddp-floatchat input').value"), '只属于当前设计的草稿')
    assert.equal(await page.eval("Object.keys(sessionStorage).filter(k=>k.startsWith('ds-standalone-drafts:')).some(k=>Object.hasOwn(JSON.parse(sessionStorage.getItem(k)),''))"), false, '不能产生临时空键草稿')
    assert.equal(studio.outbox.length, 0)
  })
  assertNoLeak(studio)
})

live('4. 刷新恢复草稿、frozenBatch requestId 与未落盘 sent 回执（只补写不重发）；无效新票据切换不刷丢当前页', async t => {
  const studio = await mockStudio(t, {
    designs: [{
      targetKey: 'dir-persist', workId: 'work-p', name: 'persist-site', dir: '/work/coffee-site',
      fixNotes: [
        { id: 'fix-1', page: 'index.html', title: '按钮太小', detail: '第一条', status: 'open', n: 1 },
        { id: 'fix-2', page: 'index.html', title: '间距太窄', detail: '第二条', status: 'open', n: 2 },
      ],
    }],
  })
  studio.failOutbox = 1
  await visit(studio, {}, async page => {
    // 4a) 首次发送失败冻结批次 + 输入下一批草稿 → 刷新页面后两者及原 requestId 完整恢复
    await page.press(`document.querySelector('[data-fix-id="fix-1"] .ddp-fix-send')`)
    await page.until(`document.querySelector('.ddp-floatchat .attachment')`, 'fix-1 进草稿')
    await page.type('失败前的话')
    await page.press(`document.querySelector('.ddp-floatchat .send:not(:disabled)')`)
    await page.until(`document.querySelector('.ddp-floatchat .ds-frozen')`, '冻结失败条')
    const firstReqId = studio.outbox[0].requestId
    await page.type('刷新后也在的新字')

    await page.eval(`window.__beforeReload = true; location.reload()`)
    await page.until(`!window.__beforeReload && document.querySelector('.ddp-floatchat .ds-frozen')`, '刷新恢复冻结条')
    assert.equal(await page.eval(`document.querySelector('.ddp-floatchat input').value`), '刷新后也在的新字')

    // 重试恢复的冻结批次：仍用刷新前的同一 requestId
    await page.press(`document.querySelector('.ddp-floatchat .ds-frozen .retry')`)
    await page.until(`!document.querySelector('.ddp-floatchat .ds-frozen')`, '重试成功')
    assert.equal(studio.outbox[1].requestId, firstReqId)
    for (const deadline = Date.now() + 5000; studio.fixNotes.list.find(x => x.id === 'fix-1').status !== 'sent' && Date.now() < deadline;) await delay(40)

    // 4b) outbox 确认成功但 fixsave 一直 busy 未落盘 → 刷新后自动补写 sent，且绝不重发 outbox
    await page.type('') // 清空输入
    await page.press(`document.querySelector('[data-fix-id="fix-2"] .ddp-fix-send')`)
    await page.until(`document.querySelector('.ddp-floatchat .attachment')`, 'fix-2 进草稿')
    for (const deadline = Date.now() + 5000; studio.fixNotes.list.find(x => x.id === 'fix-2').status !== 'draft' && Date.now() < deadline;) await delay(40)

    studio.failFixSave = 20 // 故意阻塞 fixsave 落盘
    await page.press(`document.querySelector('.ddp-floatchat .send:not(:disabled)')`)
    await page.until(`!document.querySelector('.ddp-floatchat .attachment')`, 'fix-2 发送确认')
    const outboxCountBeforeReload = studio.outbox.length
    assert.equal(studio.fixNotes.list.find(x => x.id === 'fix-2').status, 'draft', '刷新前尚未落盘 sent')

    studio.failFixSave = 0
    await page.eval(`window.__beforeReload2 = true; location.reload()`)
    await page.until(`!window.__beforeReload2 && document.querySelector('.ddp-floatchat')`, '二次刷新完成')
    for (const deadline = Date.now() + 5000; studio.fixNotes.list.find(x => x.id === 'fix-2').status !== 'sent' && Date.now() < deadline;) await delay(40)
    assert.equal(studio.fixNotes.list.find(x => x.id === 'fix-2').status, 'sent')
    assert.equal(studio.outbox.length, outboxCountBeforeReload, '刷新只补写状态，绝不重发 outbox 消息')

    // 4c) 切换到无效新票据链接：保留当前画布与草稿、不整页刷新、弹出明确提示
    await page.type('珍贵未发草稿')
    await page.eval(`window.__stayAlive = true; location.href = ${JSON.stringify(studio.origin + '/#ticket=bad-ticket-999&session=session-other')}`)
    await page.until(`document.querySelector('.ds-notice') && !location.hash`, '无效新链接提示条')
    assert.equal(await page.eval(`window.__stayAlive`), true, '不能触发整页重载')
    assert.equal(await page.eval(`document.querySelector('.ddp-floatchat input').value`), '珍贵未发草稿')
    assert.equal(await page.eval(`sessionStorage.getItem('ds-standalone-session')`), studio.sessionId)
    assert.deepEqual((await page.eval('window.__problems')).filter(text => !/500|401|failed to load/i.test(text)), [])
  })
  assertNoLeak(studio)
})

live('5. 独立模式风格详情不发 mthumb?i=、工作区外规范样张不出 403 预览按钮、提取规范不硬写 extract_design_system', async t => {
  const styleId = STYLES[0].id
  const studio = await mockStudio(t, {
    showcase: {
      list: [{
        id: styleId, vibe: 'min',
        samples: [{ kind: 'web', title: { zh: '样板一', en: 'Sample 1' }, biz: { zh: '咖啡', en: 'Coffee' }, total: 2, shots: ['s1.png'], screens: [{ zh: '首页', en: 'Home' }], tpl: 'tpl-1' }],
      }],
    },
    market: {
      keys: true,
      designs: [{
        id: 'tpl-1', type: 'template', rev: 'r1', style: styleId, kind: 'web', thumb: true,
        title: { zh: '关联市场模板', en: 'Related Template' },
        screens: ['index.html', 'about.html', 'menu.html'],
      }],
      systems: [],
      styles: [],
    },
    systems: {
      dir: '/Users/someone/.design-studio/systems',
      systems: [
        {
          id: 'sys-outside', name: '全局规范', dir: '/Users/someone/.design-studio/systems/global',
          hasSpecimen: true, specimen: '/Users/someone/.design-studio/systems/global/components.html',
          colors: { bg: '#ffffff', surface: '#f5f5f5', primary: '#2563eb', accent: '#f59e0b', text: '#111111' },
        },
        {
          id: 'sys-inside', name: '项目内规范', dir: '/work/coffee-site/systems/local',
          hasSpecimen: true, specimen: '/work/coffee-site/systems/local/components.html',
          colors: { bg: '#faf9f6', surface: '#ffffff', primary: '#16a34a', accent: '#0ea5e9', text: '#141413' },
        },
      ],
    },
  })
  await visit(studio, {}, async page => {
    // 进入素材库（自动落到风格页），打开风格详情
    await page.press(button(ZH.libAssets))
    await page.until(`document.querySelector('.ddp-stylelib .ddp-assetcard')`, '风格列表')
    // 离线只读模式不出刷新目录按钮（避免 market?refresh=1 吃 403）
    assert.equal(await page.eval(`!!document.querySelector('.asset-refresh')`), false)
    await page.press(`document.querySelector('.ddp-stylelib .ddp-assetcard .asset-open')`)
    await page.until(`document.querySelector('.ddp-swd')`, '风格详情')
    // 绝不渲染关联市场模板区，也不发任何 mthumb?i= 请求
    assert.equal(await page.eval(`!!document.querySelector('.ddp-swd .ddp-related')`), false)
    assert.equal(studio.requests.some(({ url }) => /mthumb\?.*&i=/.test(url)), false)

    // 进入「我的 › 设计规范」
    await page.press(button(ZH.libMine))
    await page.press(button(ZH.lookBrand))
    await page.until(`document.querySelector('.dd-sysc[data-id="sys-outside"]') && document.querySelector('.dd-sysc[data-id="sys-inside"]')`, '规范卡片')

    // 工作区外的规范不出「预览样张」（其 ⋯ 菜单因无可用项也一并隐藏）
    assert.equal(await page.eval(`!!document.querySelector('.dd-sysc[data-id="sys-outside"] .dd-sysm')`), false)
    // 工作区内的规范保留「预览样张」
    await page.press(`document.querySelector('.dd-sysc[data-id="sys-inside"] .dd-sysm > button')`)
    await page.until(`[...document.querySelectorAll('.ddp [role=menuitem]')].some(e => e.checkVisibility() && e.textContent.includes(${JSON.stringify(ZH.sysSpecimen)}))`, '工作区内样张按钮')

    // 提取设计规范生成的提示不硬写 extract_design_system
    await page.type('https://example.com', '.dd-sysf input')
    await page.press(`document.querySelector('.dd-sysf button[type="submit"]:not(:disabled)')`)
    await page.until(`document.querySelector('.ddp-floatchat .attachment')`, '提取规范进草稿')
    await page.press(`document.querySelector('.ddp-floatchat .send:not(:disabled)')`)
    await page.until(`!document.querySelector('.ddp-floatchat .attachment')`, '提取规范已发送')
    assert.equal(studio.outbox.length, 1)
    assert.ok(!studio.outbox[0].text.includes('extract_design_system'), studio.outbox[0].text)
    assert.ok(studio.outbox[0].text.includes('https://example.com'))
    await page.clean()
  })
  assert.deepEqual(studio.refused, [])
  assertNoLeak(studio)
})

live('6. 超过 50 条队列时最近复制内容按 seq 保留第 51 条，不被第 50 条分页轮询覆盖', async t => {
  const initialOutbox = Array.from({ length: 50 }, (_, i) => ({ text: `旧反馈-${i + 1}`, kind: 'prompt' }))
  const studio = await mockStudio(t, { initialOutbox })
  await visit(studio, {}, async page => {
    await page.type('刚发送的第51条最新反馈')
    await page.press(`document.querySelector('.ddp-floatchat .send:not(:disabled)')`)
    await page.until(`document.querySelector('.ddp-floatchat input').value === ''`, '第 51 条发送完毕')
    for (const deadline = Date.now() + 5000; studio.storedOutbox.length < 51 && Date.now() < deadline;) await delay(25)
    assert.equal(studio.storedOutbox.length, 51)

    // 等至少 2 轮 status 分页轮询（每轮服务端只返回前 50 条 seq 1..50）
    const pollsBefore = studio.statusPolls
    for (const deadline = Date.now() + 6000; studio.statusPolls < pollsBefore + 2 && Date.now() < deadline;) await delay(80)
    assert.ok(studio.statusPolls >= pollsBefore + 2)

    // 拦截剪贴板并点「复制内容」：必须复制到第 51 条，而不是第 50 条
    await page.eval(`(() => {
      window.__copied = ''
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async text => { window.__copied = text } } })
    })()`)
    await page.press(`document.querySelector('.ds-outbox .cp')`)
    await page.until(`window.__copied !== ''`, '已复制到剪贴板')
    assert.equal(await page.eval('window.__copied'), '刚发送的第51条最新反馈')
    await page.clean()
  })
  assert.deepEqual(studio.refused, [])
  assertNoLeak(studio)
})

/** 把能藏着这几个入口的地方都翻一遍：画布工具栏、命令面板、「我的」里作品的更多菜单 */
async function entrances(page) {
  const seen = [await page.labels()]
  await page.eval(`(() => { const mac = /Mac|iPhone|iPad/.test(navigator.platform); dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyK', key: 'k', shiftKey: true, metaKey: mac, ctrlKey: !mac, bubbles: true })) })()`)
  await page.until(`document.querySelector('.ddp .dd-pal input')`, '命令面板')
  seen.push(await page.eval('document.body.innerText'))
  await page.eval(`dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true })); document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }))`)
  await page.press(button(ZH.libMine))
  await page.until(`[...document.querySelectorAll('.ddp img')].some(img => img.src.startsWith('blob:') && img.naturalWidth > 0)`, '私有缩略图')
  await page.press(`[...document.querySelectorAll('.ddp button[aria-haspopup=menu]')].findLast(e => e.checkVisibility() && (e.ariaLabel || e.dataset.tip) === ${JSON.stringify(ZH.wkMore)})`)
  await delay(150)
  seen.push(await page.labels())
  return seen.join('\n')
}
const forbidden = ['shareT', 'phoneShort', 'pubShort', 'wkShare', 'wkReveal'].map(key => ZH[key])

live('没有的能力不留按钮；放开能力时同一条路找得到它们', async t => {
  const [off, on] = await Promise.all([STANDALONE_CAPABILITIES, Object.fromEntries(Object.keys(STANDALONE_CAPABILITIES).map(key => [key, true]))].map(async capabilities => {
    const studio = await mockStudio(t, { capabilities })
    const text = await visit(studio, {}, entrances)
    return { studio, text }
  }))
  for (const name of forbidden) {
    assert.ok(on.text.includes(name), '对照组里该有：' + name)
    assert.ok(!off.text.includes(name), '不该露出来：' + name)
  }
  assert.deepEqual(off.studio.refused, [])
  // 缩略图是带令牌取成 Blob 的，地址里没有令牌
  assert.ok(off.studio.requests.some(({ url, headers }) => url.startsWith(API + 'workthumb') && headers.authorization))
  assertNoLeak(off.studio)
})

live('令牌失效：留着画布和草稿，同一页打开新链接就地续上；没有票据时说清怎么办', async t => {
  const studio = await mockStudio(t)
  await visit(studio, { w: 420, dark: true }, async page => {
    assert.ok(await page.eval(`document.body.hasAttribute('data-ds-dark-theme') && document.documentElement.scrollWidth <= innerWidth`))
    await page.type('还没发的话')
    studio.revoke()
    await page.until(`document.querySelector('.ds-expired')`, '过期横条')
    assert.equal(await page.eval(`document.querySelector('.ddp-floatchat input').value`), '还没发的话')
    await page.eval(`window.__same = true; location.href = ${JSON.stringify(studio.link())}`)
    await page.until(`!document.querySelector('.ds-expired') && !location.hash`, '续上')
    assert.equal(await page.eval(`window.__same && document.querySelector('.ddp-floatchat input').value`), '还没发的话')
  })
  assert.equal(studio.tokens.length, 2)
  await visit(studio, { url: studio.origin + '/#session=' + studio.sessionId, canvas: false }, async page => {
    await page.until(`document.querySelector('.ds-gate')?.innerText.includes('design-studio ui')`, '失效说明')
    assert.equal(await page.eval('location.hash'), '')
    await page.clean()
  })
})
