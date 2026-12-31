/** 投递账本：一条消息只走一条通道，画布接管、重复请求、中途崩溃都不例外。 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
import { createDeliveryLedger } from '../lib/standalone/delivery-ledger.js'
import { createOutbox } from '../lib/standalone/outbox.js'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-ledger-'))
after(() => fs.rmSync(root, { recursive: true, force: true }))
const A = 'a'.repeat(43), B = 'b'.repeat(43), C = 'c'.repeat(43)
const id = 'session-1'

function fixture(name, options) {
  const dir = path.join(root, name, 'delivery-ledger')
  const ledger = createDeliveryLedger({ dir, ...options })
  const outbox = createOutbox({ dir: path.join(root, name, 'outbox') })
  const begin = (requestId, canvasHandle = A, payload = { text: '改标题 ' + requestId }) => ledger.begin({ sessionId: id, canvasHandle, requestId, payload })
  const pending = () => outbox.list(id).items
  return { dir, file: path.join(dir, id + '.json'), ledger, outbox, begin, pending }
}

test('a message is sent directly or falls back to the outbox, never both', () => {
  const { ledger, outbox, begin, pending } = fixture('single')
  assert.deepEqual(begin('r1'), { ok: true, requestId: 'r1', state: 'pending', proceed: true, deduped: false })
  assert.deepEqual(begin('r1'), { ok: true, requestId: 'r1', state: 'pending', proceed: false, deduped: true })
  assert.equal(begin('r1', A, { text: 'something else' }).reason, 'request-conflict')
  assert.equal(ledger.markSent(id, 'r1').state, 'sent')
  assert.equal(ledger.markSent(id, 'r1').deduped, true)
  assert.equal(ledger.fallbackToOutbox(id, 'r1', outbox).reason, 'already-sent')
  assert.equal(ledger.markUncertain(id, 'r1').reason, 'already-sent')
  assert.equal(pending().length, 0)

  begin('r2', A, { text: '挪一下', kind: 'mark', targetKey: 'k', attachments: [{ data: 'x' }], fixNoteIds: ['n1'], sourceRev: 3, workspaceId: 'w' })
  const moved = ledger.fallbackToOutbox(id, 'r2', outbox)
  assert.equal(moved.state, 'fallback')
  const [item] = pending()
  assert.equal(item.id, moved.outboxId)
  assert.deepEqual([item.requestId, item.text, item.kind, item.targetKey, item.attachments, item.fixNoteIds, item.sourceRev, item.workspaceId],
    ['r2', '挪一下', 'mark', 'k', [{ data: 'x' }], ['n1'], 3, 'w'])
  assert.deepEqual(ledger.fallbackToOutbox(id, 'r2', outbox), { ok: true, requestId: 'r2', state: 'fallback', deduped: true, outboxId: item.id })
  assert.equal(ledger.markSent(id, 'r2').reason, 'already-fallback')
  assert.equal(pending().length, 1)
  assert.equal(ledger.markSent(id, 'nope').reason, 'unknown-request')
  outbox.dispose()
})

test('an uncertain message waits for a decision and then stays decided', () => {
  const { ledger, outbox, begin, pending } = fixture('uncertain')
  for (const requestId of ['sent', 'again', 'drop']) {
    begin(requestId)
    assert.equal(ledger.markUncertain(id, requestId).state, 'uncertain')
  }
  assert.equal(begin('sent').proceed, false)
  const status = ledger.status(id)
  assert.equal(status.uncertain, 3)
  assert.deepEqual(status.entries.map(entry => [entry.requestId, entry.text]), [['sent', '改标题 sent'], ['again', '改标题 again'], ['drop', '改标题 drop']])
  assert.equal(ledger.markSent(id, 'sent').ok, true)
  assert.equal(ledger.fallbackToOutbox(id, 'again', outbox).ok, true)
  assert.equal(ledger.dismissUncertain(id, 'drop').state, 'dismissed')
  assert.equal(ledger.fallbackToOutbox(id, 'drop', outbox).reason, 'already-dismissed')
  begin('fresh')
  assert.equal(ledger.dismissUncertain(id, 'fresh').reason, 'already-pending')
  assert.deepEqual(pending().map(item => item.requestId), ['again'])
  const { pending: open, uncertain, sent, fallback, dismissed } = ledger.status(id)
  assert.deepEqual([open, uncertain, sent, fallback, dismissed], [1, 0, 1, 1, 1])
  outbox.dispose()
})

test('the canvas opened last takes over and the earlier one can only settle its own messages', () => {
  const { ledger, outbox, begin } = fixture('takeover')
  assert.deepEqual(ledger.claimSender(id, A), { ok: true, epoch: 1, replaced: false, uncertain: [] })
  begin('old')
  begin('late')
  assert.deepEqual(ledger.claimSender(id, B), { ok: true, epoch: 2, replaced: true, uncertain: ['old', 'late'] })
  assert.equal(ledger.isSender(id, A), false)
  assert.equal(ledger.isSender(id, B), true)
  assert.equal(begin('blocked', A).reason, 'not-sender')
  assert.equal(begin('next', B).proceed, true)
  // 旧画布那条其实送到了，晚一点报上来仍然算数
  assert.equal(ledger.markSent(id, 'old', { canvasHandle: A }).state, 'sent')
  assert.equal(ledger.fallbackToOutbox(id, 'late', outbox, { canvasHandle: C }).reason, 'not-sender')
  assert.equal(ledger.markSent(id, 'next', { canvasHandle: A }).reason, 'not-sender')
  assert.equal(ledger.fallbackToOutbox(id, 'late', outbox, { canvasHandle: B }).ok, true)
  assert.equal(ledger.claimSender(id, B).replaced, false)
  outbox.dispose()
})

test('resending an uncertain message moves its content to a new request in one step', () => {
  const { ledger, outbox, begin, file } = fixture('resend')
  const stored = () => JSON.parse(fs.readFileSync(file, 'utf8')).entries
  const payload = { kind: 'mark', text: '挪一下', attachments: [{ data: 'x', name: 'a.png' }], fixNoteIds: ['n1', 'n2'], targetKey: 'k', sourceRev: 3, workspaceId: 'w' }
  const resend = (requestId, nextRequestId, canvasHandle = A) => ledger.resend({ sessionId: id, canvasHandle, requestId, nextRequestId })
  ledger.claimSender(id, A)
  begin('r1', A, payload)
  assert.deepEqual(resend('r1', 'r2'), { ok: false, reason: 'already-pending', requestId: 'r1', state: 'pending' })
  ledger.markUncertain(id, 'r1')
  const [open] = ledger.status(id).entries
  assert.deepEqual([open.kind, open.text, open.targetKey, open.sourceRev, open.fixNoteIds, open.attachmentsCount], ['mark', '挪一下', 'k', 3, ['n1', 'n2'], 1])
  assert.deepEqual(resend('nope', 'r2'), { ok: false, reason: 'unknown-request', requestId: 'nope' })
  assert.deepEqual(resend('r1', 'r2', B), { ok: false, reason: 'not-sender', requestId: 'r1' })

  // 落盘那一下断了：旧的原样还在，新的没登记
  const { renameSync } = fs
  fs.renameSync = () => { throw Object.assign(new Error('disk'), { code: 'EIO' }) }
  try { assert.throws(() => resend('r1', 'r2'), /disk/) } finally { fs.renameSync = renameSync }
  assert.deepEqual(stored().map(entry => [entry.requestId, entry.state, entry.payload]), [['r1', 'uncertain', payload]])

  assert.deepEqual(resend('r1', 'r2'), { ok: true, requestId: 'r2', previousRequestId: 'r1', state: 'pending', proceed: true, deduped: false, payload })
  const [old, next] = stored()
  assert.deepEqual([old.state, 'payload' in old, next.requestId, next.state, next.payload, next.fingerprint === old.fingerprint, next.outboxId], ['dismissed', false, 'r2', 'pending', payload, true, null])
  // 回包丢了再来一次：还是那一条，不多放行
  const again = { ok: true, requestId: 'r2', previousRequestId: 'r1', proceed: false, deduped: true }
  assert.deepEqual(resend('r1', 'r2'), { ...again, state: 'pending', payload })
  assert.equal(stored().length, 2)
  assert.equal(resend('r1', 'r3').reason, 'already-dismissed', 'one resend per message')
  assert.equal(ledger.markSent(id, 'r2').state, 'sent')
  assert.deepEqual(resend('r1', 'r2'), { ...again, state: 'sent', payload: undefined })

  // 新号已经被别的内容占了
  begin('r4')
  ledger.markUncertain(id, 'r4')
  assert.deepEqual(resend('r4', 'r2'), { ok: false, reason: 'request-conflict', requestId: 'r2', state: 'sent' })
  assert.equal(resend('r4', 'r4').reason, 'request-conflict')
  assert.equal(stored().find(entry => entry.requestId === 'r4').state, 'uncertain')

  // 换了画布：由现在的发送方重发，照样能转进 Outbox
  ledger.claimSender(id, B)
  assert.equal(resend('r4', 'r5', A).reason, 'not-sender')
  assert.equal(resend('r4', 'r5', B).proceed, true)
  assert.equal(ledger.fallbackToOutbox(id, 'r5', outbox, { canvasHandle: B }).ok, true)
  for (const bad of ['', ' ', null, 'x'.repeat(257)]) {
    assert.throws(() => resend('r4', bad, B), /nextRequestId/)
    assert.throws(() => resend(bad, 'r6', B), /requestId/)
  }
  outbox.dispose()
})

test('whoever still watches the old request can follow a resend to its end', () => {
  const { ledger, outbox, begin, file, dir } = fixture('follow')
  const resend = (requestId, nextRequestId, canvasHandle = B) => ledger.resend({ sessionId: id, canvasHandle, requestId, nextRequestId })
  const seen = requestId => ledger.status(id).resolutions[requestId]
  begin('r1')
  begin('dropped')
  ledger.claimSender(id, B) // 两条都转成不明
  assert.deepEqual(ledger.status(id).resolutions, {}, 'nothing is settled yet')
  assert.equal(resend('r1', 'r2').proceed, true)
  ledger.dismissUncertain(id, 'dropped')
  // 换了号的和真放弃的分得清，存在盘上，重启也还在
  assert.deepEqual([seen('r1'), seen('dropped'), seen('r2')], [{ state: 'dismissed', replacedBy: 'r2' }, { state: 'dismissed' }, undefined])
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).entries.find(entry => entry.requestId === 'r1').replacedBy, 'r2')
  assert.deepEqual(createDeliveryLedger({ dir }).status(id).resolutions.r1, { state: 'dismissed', replacedBy: 'r2' })
  ledger.markUncertain(id, 'r2')
  resend('r2', 'r3')
  assert.equal(ledger.fallbackToOutbox(id, 'r3', outbox).ok, true)
  assert.deepEqual([seen('r1').replacedBy, seen('r2').replacedBy, seen('r3')], ['r2', 'r3', { state: 'fallback' }])

  // 还停在旧号上的画布 A 点「不用了」、报迟到的结果、拿旧号再来登记：都不算数，告诉它换成了哪条
  const moved = { ok: false, reason: 'already-replaced', requestId: 'r1', state: 'dismissed', replacedBy: 'r2' }
  for (const settle of ['dismissUncertain', 'markSent', 'markUncertain']) assert.deepEqual(ledger[settle](id, 'r1', { canvasHandle: A }), moved, settle)
  assert.deepEqual(ledger.fallbackToOutbox(id, 'r1', outbox), moved)
  assert.deepEqual(begin('r1'), { ok: true, requestId: 'r1', state: 'dismissed', proceed: false, deduped: true, replacedBy: 'r2' })
  assert.equal(outbox.list(id).items.length, 1)
  // 放进输入框和直接发出去在账本里分开记，别的画布不会把草稿当成已发
  assert.equal(ledger.begin({ sessionId: id, canvasHandle: B, requestId: 'r-draft', payload: { text: '草稿' } }).proceed, true)
  assert.deepEqual(ledger.markSent(id, 'r-draft', { canvasHandle: B, drafted: true }), { ok: true, requestId: 'r-draft', state: 'drafted', deduped: false })
  assert.deepEqual(seen('r-draft'), { state: 'drafted' })
  outbox.dispose()
})

test('settled messages in the status are the latest 200 by when they were settled', () => {
  let clock = 0
  const { ledger, outbox, begin } = fixture('window', { now: () => ++clock })
  const names = Array.from({ length: 205 }, (_, i) => 'm' + i)
  begin('first')
  for (const name of names) { begin(name); ledger.markSent(id, name) }
  ledger.markSent(id, 'first') // 最早登记、最后才了结
  const kept = Object.keys(ledger.status(id).resolutions)
  assert.equal(kept.length, 200)
  assert.ok(kept.includes('first') && kept.includes('m204') && !kept.includes('m5'), kept.join())
  outbox.dispose()
})

test('a resend which does not fit leaves the message as it was', () => {
  const { ledger, outbox, begin, file } = fixture('resend-full', { maxEntries: 2 })
  const resend = () => ledger.resend({ sessionId: id, canvasHandle: A, requestId: 'r1', nextRequestId: 'r3' })
  assert.equal(resend().reason, 'not-sender', 'nobody has claimed the session yet')
  begin('r1')
  begin('r2')
  ledger.markUncertain(id, 'r1')
  const before = fs.readFileSync(file, 'utf8')
  assert.deepEqual(resend(), { ok: false, reason: 'full', requestId: 'r1' })
  assert.equal(fs.readFileSync(file, 'utf8'), before)
  ledger.markSent(id, 'r2')
  assert.equal(resend().proceed, true, 'the finished entry made room')
  assert.deepEqual(ledger.status(id).entries.map(entry => [entry.requestId, entry.text]), [['r3', '改标题 r1']])
  outbox.dispose()
})

test('a fallback interrupted at any point ends up in the outbox exactly once', () => {
  const { ledger, outbox, begin, pending, file } = fixture('crash')
  const stored = requestId => JSON.parse(fs.readFileSync(file, 'utf8')).entries.find(entry => entry.requestId === requestId)
  // 入队前，意图必须已经落盘
  begin('r1')
  ledger.fallbackToOutbox(id, 'r1', { enqueue(item) {
    assert.equal(stored('r1').state, 'fallback')
    return outbox.enqueue(item)
  } })
  // 入队前后各断一次：把账本恢复成当时盘上的样子
  for (const [requestId, queued] of [['before', false], ['after', true]]) {
    begin(requestId)
    let snapshot
    ledger.fallbackToOutbox(id, requestId, { enqueue(item) {
      snapshot = fs.readFileSync(file)
      return queued ? outbox.enqueue(item) : { ok: true, item: { id: 'never stored' } }
    } })
    fs.writeFileSync(file, snapshot)
    assert.equal(ledger.status(id).entries.at(-1).state, 'fallback')
    assert.equal(ledger.markSent(id, requestId).reason, 'already-fallback')
    assert.equal(begin(requestId).proceed, false)
    assert.deepEqual(ledger.settle(id, outbox), [requestId])
    assert.deepEqual(ledger.settle(id, outbox), [])
  }
  assert.deepEqual(pending().map(item => item.requestId), ['r1', 'before', 'after'])
  assert.deepEqual(ledger.status(id).entries, [])

  // Outbox 收不下时退回原状态，不丢内容
  begin('full')
  assert.equal(ledger.fallbackToOutbox(id, 'full', { enqueue: () => ({ ok: false, reason: 'full' }) }).reason, 'outbox-full')
  assert.throws(() => ledger.fallbackToOutbox(id, 'full', { enqueue() { throw Error('disk') } }), /disk/)
  assert.equal(stored('full').state, 'pending')
  assert.equal(stored('full').payload.text, '改标题 full')
  assert.equal(ledger.fallbackToOutbox(id, 'full', outbox).ok, true)
  outbox.dispose()
})

test('state survives a restart, is private, keeps no raw handle and trims only finished entries', () => {
  const { dir, file, ledger, outbox, begin } = fixture('disk', { maxEntries: 3 })
  begin('r1')
  begin('r2')
  ledger.markSent(id, 'r1')
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(dir).mode & 0o777, 0o700)
    assert.equal(fs.statSync(file).mode & 0o777, 0o600)
  }
  const text = fs.readFileSync(file, 'utf8')
  assert.ok(!text.includes(A))
  assert.ok(!text.includes('改标题 r1'), 'finished entries drop their content')
  const reopened = createDeliveryLedger({ dir, maxEntries: 3 })
  assert.equal(reopened.isSender(id, A), true)
  assert.equal(reopened.markSent(id, 'r1').deduped, true)
  begin('r3')
  assert.equal(begin('r4').ok, true, 'the finished entry made room')
  assert.equal(begin('r5').reason, 'full')
  assert.deepEqual(ledger.status(id).entries.map(entry => entry.requestId), ['r2', 'r3', 'r4'])
  assert.deepEqual(fs.readdirSync(dir), [id + '.json'])
  assert.deepEqual(ledger.status('unused'), { pending: 0, uncertain: 0, sent: 0, drafted: 0, fallback: 0, dismissed: 0, sender: null, entries: [], resolutions: {} })
  outbox.dispose()
})

test('rejects unsafe ids and content which the outbox could not take later', () => {
  const { ledger, begin, dir } = fixture('input')
  for (const bad of ['', '../x', 'a/b', '.hidden', null, 'x'.repeat(200)]) assert.throws(() => ledger.status(bad), /Invalid sessionId/)
  for (const payload of [null, [], {}, { text: ' ' }, { text: 1 }, { text: 'x', kind: 'nope' }, { text: 'x', fixNoteIds: 'n' }, { attachments: 'a' }]) {
    assert.throws(() => begin('r', A, payload), TypeError)
  }
  assert.throws(() => begin(' '), /requestId/)
  assert.throws(() => begin('r', ''), /canvasHandle/)
  fs.writeFileSync(path.join(dir, 'broken.json'), '{"sessionId":"other","entries":[]}')
  assert.throws(() => ledger.status('broken'), /Invalid delivery ledger/)
})

test('a full ledger drops entries which still owe a reminder last', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ds-ledger-full-'))
  try {
    const ledger = createDeliveryLedger({ dir, maxEntries: 3 })
    const queue = { enqueue: ({ requestId }) => ({ ok: true, item: { id: 'o-' + requestId } }) }
    const add = (requestId, held) => {
      assert.equal(ledger.begin({ sessionId: 's', canvasHandle: 'c', requestId, payload: { text: requestId } }).ok, true)
      ledger.fallbackToOutbox('s', requestId, queue, { held })
    }
    const owed = () => ledger.unreminded('s').map(entry => entry.requestId)
    add('a', true); add('b', false); add('c', true); add('d', true)
    assert.deepEqual(owed(), ['a', 'c', 'd'])
    ledger.markReminded('s', ['c'])
    assert.deepEqual(owed(), ['a', 'd'])
    add('e', true); add('f', true)
    assert.deepEqual(owed(), ['d', 'e', 'f'], 'it never refuses a message to keep a reminder')
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})
