import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { getEventListeners } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'
import { createOutbox } from '../lib/standalone/outbox.js'

const run = promisify(execFile)
const moduleUrl = new URL('../lib/standalone/outbox.js', import.meta.url).href
const aborted = { leaseId: null, items: [], timedOut: false, aborted: true }
const timedOut = { leaseId: null, items: [], timedOut: true, aborted: false }

function fixture(t, options = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-outbox-'))
  const dir = path.join(root, 'queue')
  const instances = []
  function open(overrides = {}) {
    const outbox = createOutbox({ dir, ...options, ...overrides })
    instances.push(outbox)
    return outbox
  }
  t.after(() => {
    for (const outbox of instances) outbox.dispose()
    fs.rmSync(root, { recursive: true, force: true })
  })
  return { dir, open, outbox: open() }
}

function put(outbox, text, fields = {}) {
  return outbox.enqueue({ sessionId: 'session', text, ...fields })
}

function child(dir, script, ...args) {
  return run(process.execPath, ['--input-type=module', '--eval', `
    import assert from 'node:assert/strict'
    import { getEventListeners } from 'node:events'
    import { createOutbox } from ${JSON.stringify(moduleUrl)}
    const outbox = createOutbox({ dir: process.argv[1] })
    ${script}
  `, dir, ...args])
}

test('ten submissions with a request ID preserve the first item and its payload', t => {
  const { outbox } = fixture(t, { now: () => 123 })
  const input = {
    sessionId: 'session', requestId: '__proto__', workspaceId: 'workspace', targetKey: 'index.html',
    kind: 'fix', text: ' keep my spacing ', attachments: [{ name: 'screenshot.png' }],
    fixNoteIds: ['note'], sourceRev: 42,
  }
  const first = outbox.enqueue(input)
  assert.equal(first.ok, true)
  assert.match(first.item.id, /^[0-9a-f-]{36}$/)
  assert.deepEqual(first.item, {
    ...input, id: first.item.id, seq: 1, state: 'pending', leaseId: null, leaseOwner: null,
    leasedAt: null, leaseExpiresAt: null, createdAt: 123, ackedAt: null,
  })
  for (let i = 1; i < 10; i++) {
    assert.deepEqual(outbox.enqueue({ ...input, text: `retry ${i}` }), { ...first, deduped: true })
  }
  assert.deepEqual(outbox.list('session'), {
    items: [first.item], pending: 1, leased: 0, acknowledged: 0, total: 1, lastSeq: 1,
  })
})

test('sessions and filenames are isolated and validated, including attachment-only input', t => {
  const { dir, outbox } = fixture(t)
  assert.throws(() => outbox.list(' '), /sessionId/)
  assert.throws(() => outbox.list('a'.repeat(257)), /sessionId/)
  assert.throws(() => put(outbox, ' '), /text or non-empty attachments/)
  assert.throws(() => put(outbox, 'message', { kind: 'unknown' }), /kind/)

  const a = put(outbox, 'a', { requestId: 'same' }).item
  const b = outbox.enqueue({ sessionId: '../other', requestId: 'same', attachments: ['image.png'] }).item
  assert.equal(b.kind, 'prompt')
  assert.equal(b.text, '')
  assert.equal(b.seq, 1)
  assert.notEqual(a.id, b.id)
  assert.deepEqual(outbox.list('session').items, [a])
  assert.deepEqual(outbox.list('../other').items, [b])
  const fileNames = fs.readdirSync(dir)
  assert.equal(fileNames.length, 2)
  for (const fileName of fileNames) assert.match(fileName, /^[0-9a-f]{32,64}\.json$/)
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(dir).mode & 0o777, 0o700)
    for (const fileName of fileNames) assert.equal(fs.statSync(path.join(dir, fileName)).mode & 0o777, 0o600)
  }
})

test('leases deliver in sequence order with one token per batch and no double claims', t => {
  const { outbox, open } = fixture(t, { now: () => 100 })
  const other = open()
  const items = ['one', 'two', 'three'].map(text => put(outbox, text).item)
  const first = outbox.lease('session', { owner: 'first', limit: 2, leaseMs: 250 })
  assert.deepEqual(first.items.map(item => item.id), items.slice(0, 2).map(item => item.id))
  for (const item of first.items) {
    assert.equal(item.leaseId, first.leaseId)
    assert.equal(item.leaseOwner, 'first')
    assert.equal(item.leasedAt, 100)
    assert.equal(item.leaseExpiresAt, 350)
  }
  const second = other.lease('session')
  assert.notEqual(first.leaseId, second.leaseId)
  assert.deepEqual(second.items.map(item => item.id), [items[2].id])
  assert.deepEqual(outbox.lease('session'), { leaseId: null, items: [] })
  const listed = outbox.list('session', { limit: 1 })
  assert.deepEqual(listed.items.map(item => item.seq), [1])
  assert.equal(listed.total, 3)
  assert.equal(listed.leased, 3)
})

test('list and status reclaim expired leases and preserve pending state to disk', t => {
  let at = 10
  const { outbox, open } = fixture(t, { now: () => at, leaseMs: 5 })
  const { id } = put(outbox, 'retry').item
  const { leaseId } = outbox.lease('session')
  at = 14
  assert.equal(outbox.status('session').leased, 1)
  at = 15
  const [pending] = outbox.list('session').items
  assert.equal(pending.state, 'pending')
  assert.equal(pending.lastLeaseId, leaseId)
  for (const key of ['leaseId', 'leaseOwner', 'leasedAt', 'leaseExpiresAt']) assert.equal(pending[key], null)
  assert.equal(open({ now: () => 10 }).list('session').items[0].state, 'pending')

  const renewed = outbox.lease('session')
  assert.equal(renewed.items[0].id, id)
  assert.notEqual(renewed.leaseId, leaseId)
  at = 20
  assert.deepEqual(outbox.status('session'), { pending: 1, leased: 0, acknowledged: 0, waiters: 0, lastSeq: 1 })
})

test('a ten-minute lease accepts a late receipt across reopen, including lease-only and repeated ack', t => {
  let at = 0
  const { outbox, open } = fixture(t, { now: () => at, maxPerSession: 2 })
  const ids = ['one', 'two'].map(text => put(outbox, text).item.id)
  const { leaseId, items } = outbox.lease('session')
  assert.equal(items[0].leaseExpiresAt, 600_000)
  at = 61_000
  assert.deepEqual(outbox.lease('session').items, [])
  at = 600_000
  assert.equal(outbox.status('session').pending, 2)
  const reopened = open()
  assert.equal(reopened.ack('session', { ids }).ok, false)
  assert.deepEqual(reopened.ack('session', { ids: [ids[0]], leaseId }).ackedIds, [ids[0]])
  assert.deepEqual(reopened.ack('session', { leaseId }), { ok: true, ackedIds: ids, rejected: [] })
  assert.equal(reopened.ack('session', { ids, leaseId }).ok, true)
  assert.equal(reopened.status('session').pending, 0)
  put(reopened, 'next')
  assert.equal(outbox.ack('session', { ids, leaseId }).ok, true, 'late receipt survives eviction')
})

test('reassignment and explicit release invalidate old receipts even after another expiry', t => {
  let at = 0
  const { outbox, open } = fixture(t, { now: () => at, leaseMs: 5 })
  const ids = [put(outbox, 'one').item.id]
  const { leaseId } = outbox.lease('session')
  at = 5
  const next = open().lease('session', { owner: 'other' })
  assert.notEqual(next.leaseId, leaseId)
  assert.deepEqual(outbox.ack('session', { ids, leaseId, allowPending: true }).rejected, ids)
  assert.equal(outbox.ack('session', { leaseId }).ok, false)
  at = 10
  assert.deepEqual(outbox.ack('session', { ids, leaseId }).rejected, ids)
  assert.equal(outbox.list('session').items[0].lastLeaseId, next.leaseId)
  const third = outbox.lease('session')
  assert.deepEqual(outbox.release('session', { leaseId: third.leaseId }).releasedIds, ids)
  for (const lease of [leaseId, next.leaseId, third.leaseId]) {
    assert.equal(outbox.ack('session', { ids, leaseId: lease }).ok, false)
  }
})

test('renew extends only live leases in one session, never shortens or resurrects them', t => {
  let at = 0
  const { outbox, open } = fixture(t, { now: () => at, leaseMs: 10 })
  const ids = ['expired', 'live', 'long', 'pending'].map(text => put(outbox, text).item.id)
  put(outbox, 'other', { sessionId: 'other' })
  outbox.lease('other')
  outbox.lease('session', { limit: 1, leaseMs: 5 })
  const live = outbox.lease('session', { limit: 1 })
  outbox.lease('session', { limit: 1, leaseMs: 100 })
  at = 5
  assert.throws(() => outbox.renew('session', { leaseMs: 0 }), /leaseMs/)
  assert.deepEqual(outbox.renew('session').renewedIds, [ids[1]])
  assert.deepEqual(open().list('session').items.map(i => i.leaseExpiresAt), [null, 15, 100, null])
  at = 11
  assert.equal(outbox.status('other').pending, 1)
  assert.deepEqual(outbox.renew('session', { leaseMs: 30 }).renewedIds, [ids[1]])
  const item = open().list('session').items[1]
  assert.equal(item.leaseId, live.leaseId)
  assert.equal(item.leasedAt, 0)
  assert.equal(item.leaseExpiresAt, 41)
  at = 41
  assert.equal(outbox.status('session').pending, 3)
})

test('wait leases an item when its prior lease expires without further input', async t => {
  const { outbox } = fixture(t)
  const { item } = put(outbox, 'retry')
  const oldLease = outbox.lease('session', { leaseMs: 50 })
  const waiting = outbox.wait('session', { owner: 'next', timeoutMs: 2_000, leaseMs: 2_000 })
  const newLease = await waiting
  assert.notEqual(newLease.leaseId, oldLease.leaseId)
  assert.equal(newLease.items[0].id, item.id)
  assert.equal(newLease.items[0].leaseOwner, 'next')
  assert.equal(newLease.items[0].leasedAt >= oldLease.items[0].leaseExpiresAt, true)
  assert.equal(outbox.status('session').waiters, 0)
})

test('reopening restores pending, leased and acknowledged state and the sequence', t => {
  const { outbox, open } = fixture(t)
  const acked = put(outbox, 'done', { requestId: 'done' }).item
  const leased = put(outbox, 'held').item
  const pending = put(outbox, 'available').item
  const first = outbox.lease('session', { limit: 1 })
  assert.equal(outbox.ack('session', { ids: [acked.id], leaseId: first.leaseId }).ok, true)
  const otherLease = outbox.lease('session', { limit: 1 })
  outbox.dispose()

  const reopened = open()
  const listed = reopened.list('session', { includeAcked: true })
  assert.deepEqual(listed.items.map(({ id, state }) => [id, state]), [
    [acked.id, 'acknowledged'], [leased.id, 'leased'], [pending.id, 'pending'],
  ])
  assert.equal(listed.items[1].leaseId, otherLease.leaseId)
  assert.equal(listed.lastSeq, 3)
  assert.deepEqual(put(reopened, 'changed', { requestId: 'done' }), { ok: true, item: listed.items[0], deduped: true })
  assert.deepEqual(reopened.list('session').items.map(item => item.id), [leased.id, pending.id])
  assert.equal(put(reopened, 'next').item.seq, 4)
})

test('ack accepts matching leases and idempotent retries and rejects stale or foreign leases', t => {
  let at = 100
  const { outbox } = fixture(t, { now: () => at })
  const a = put(outbox, 'a').item
  const b = put(outbox, 'b').item
  const c = put(outbox, 'c', { sessionId: 'other' }).item
  const first = outbox.lease('session', { limit: 1, leaseMs: 5 })
  const second = outbox.lease('session', { leaseMs: 100 })
  outbox.lease('other')

  assert.deepEqual(outbox.ack('session', { ids: [a.id, b.id, c.id], leaseId: second.leaseId }), {
    ok: false, ackedIds: [b.id], rejected: [a.id, c.id],
  })
  at = 105
  assert.deepEqual(outbox.ack('session', { ids: [a.id] }), { ok: false, ackedIds: [], rejected: [a.id] })
  const renewed = outbox.lease('session')
  assert.deepEqual(outbox.ack('session', { ids: [a.id, b.id], leaseId: first.leaseId }), {
    ok: false, ackedIds: [], rejected: [a.id, b.id],
  })
  assert.deepEqual(outbox.ack('session', { ids: [b.id], leaseId: second.leaseId }), {
    ok: true, ackedIds: [b.id], rejected: [],
  })
  assert.equal(outbox.list('session', { includeAcked: true }).items[1].ackedAt, 100)
  assert.deepEqual(outbox.ack('session', { ids: [a.id], leaseId: first.leaseId }).rejected, [a.id])
  assert.equal(outbox.ack('session', { ids: [a.id], leaseId: renewed.leaseId }).ok, true)

  const d = put(outbox, 'd').item
  const e = put(outbox, 'e').item
  const batch = outbox.lease('session')
  assert.deepEqual(outbox.release('session', { leaseId: batch.leaseId }), { ok: true, releasedIds: [d.id, e.id] })
  const batch2 = outbox.lease('session')
  assert.deepEqual(outbox.ack('session', { leaseId: batch2.leaseId }), { ok: true, ackedIds: [d.id, e.id], rejected: [] })
  const f = put(outbox, 'f').item
  assert.deepEqual(outbox.ack('session', { ids: [f.id], allowPending: true }), { ok: true, ackedIds: [f.id], rejected: [] })
})

test('release wakes a waiting consumer and a fresh enqueue wakes another', async t => {
  const { outbox } = fixture(t)
  const { item } = put(outbox, 'held')
  const oldLease = outbox.lease('session')
  const waiting = outbox.wait('session', { timeoutMs: 1_000, owner: 'replacement', limit: 1 })
  assert.equal(outbox.status('session').waiters, 1)
  assert.deepEqual(outbox.release('session', { ids: [item.id], leaseId: 'wrong' }), { ok: false, releasedIds: [] })
  assert.deepEqual(outbox.release('session', { ids: [item.id], leaseId: oldLease.leaseId }), {
    ok: true, releasedIds: [item.id],
  })
  assert.equal(outbox.status('session').waiters, 0)
  const taken = await waiting
  assert.notEqual(taken.leaseId, oldLease.leaseId)
  assert.equal(taken.items[0].leaseOwner, 'replacement')
  assert.equal(taken.items[0].id, item.id)

  const nextWait = outbox.wait('session', { timeoutMs: 1_000, limit: 1 })
  const fresh = put(outbox, 'fresh').item
  assert.equal(outbox.status('session').waiters, 0)
  assert.equal((await nextWait).items[0].id, fresh.id)
})

test('aborted, timed-out, disposed and successful waits clear timers and listeners', async t => {
  const { dir, outbox } = fixture(t)
  const preAborted = new AbortController()
  preAborted.abort()
  const { item } = put(outbox, 'available')
  assert.deepEqual(await outbox.wait('session', { signal: preAborted.signal }), aborted)
  assert.equal(outbox.status('session').pending, 1)
  assert.equal((await outbox.wait('session', { timeoutMs: 0 })).items[0].id, item.id)
  assert.deepEqual(getEventListeners(preAborted.signal, 'abort'), [])

  await child(dir, `
    import fs from 'node:fs'
    import path from 'node:path'
    const initialTimers = process.getActiveResourcesInfo().filter(type => type === 'Timeout').length
    const cases = ['abort', 'timeout', 'success', 'read error', 'dispose']
    for (const name of cases) {
      const controller = new AbortController()
      const timeoutMs = name === 'timeout' ? 200 : 5_000
      let brokenFile
      if (name === 'read error') {
        const dir = process.argv[1]
        const existing = new Set(fs.readdirSync(dir))
        outbox.enqueue({ sessionId: name, text: 'held' })
        outbox.lease(name)
        brokenFile = path.join(dir, fs.readdirSync(dir).find(file => !existing.has(file)))
      }
      const waiting = outbox.wait(name, { signal: controller.signal, timeoutMs })
      assert.equal(getEventListeners(controller.signal, 'abort').length, 1)
      if (name === 'abort') controller.abort()
      if (name === 'success') outbox.enqueue({ sessionId: name, text: 'wake' })
      if (name === 'dispose') outbox.dispose()
      if (brokenFile) {
        fs.writeFileSync(brokenFile, '{')
        await assert.rejects(waiting, SyntaxError)
        assert.throws(() => outbox.enqueue({ sessionId: name, text: 'new' }), SyntaxError)
        assert.equal(fs.readFileSync(brokenFile, 'utf8'), '{')
        fs.unlinkSync(brokenFile)
      } else {
        const result = await waiting
        if (name === 'success') assert.equal(result.items.length, 1)
        else if (name === 'timeout') assert.deepEqual(result, ${JSON.stringify(timedOut)})
        else assert.deepEqual(result, ${JSON.stringify(aborted)})
      }
      assert.equal(outbox.status(name).waiters, 0)
      assert.equal(getEventListeners(controller.signal, 'abort').length, 0)
      assert.equal(process.getActiveResourcesInfo().filter(type => type === 'Timeout').length, initialTimers)
    }
    assert.deepEqual(await outbox.wait('later'), ${JSON.stringify(aborted)})
  `)
})

test('capacity evicts only the earliest acknowledged item and retains retry receipts', t => {
  const { outbox, open } = fixture(t, { maxPerSession: 3 })
  const oldest = put(outbox, 'first').item
  const second = put(outbox, 'second', { requestId: '__proto__' }).item
  const third = put(outbox, 'third').item
  const firstLease = outbox.lease('session', { limit: 1 })
  assert.deepEqual(put(outbox, 'overflow'), { ok: false, reason: 'full' })
  assert.deepEqual(put(outbox, 'retry while full', { requestId: '__proto__' }), { ok: true, item: second, deduped: true })
  const laterLease = outbox.lease('session')
  outbox.ack('session', { ids: [third.id], leaseId: laterLease.leaseId })
  outbox.ack('session', { ids: [second.id], leaseId: laterLease.leaseId })
  const done = outbox.list('session', { includeAcked: true }).items[1]

  const fourth = put(outbox, 'fourth').item
  assert.equal(fourth.seq, 4)
  assert.deepEqual(outbox.list('session', { includeAcked: true }).items.map(item => item.id), [oldest.id, third.id, fourth.id])
  const reopened = open()
  assert.deepEqual(put(reopened, 'retry after eviction', { requestId: '__proto__' }), { ok: true, item: done, deduped: true })
  assert.equal(reopened.ack('session', { ids: [second.id], leaseId: laterLease.leaseId }).ok, true)
  assert.equal(reopened.ack('session', { ids: [second.id], leaseId: firstLease.leaseId }).ok, false)
  assert.equal(put(reopened, 'fifth').item.seq, 5)
  assert.deepEqual(put(reopened, 'overflow again'), { ok: false, reason: 'full' })
  assert.equal(reopened.status('session').lastSeq, 5)

  const zeroCapacity = open({ maxPerSession: 0 })
  assert.deepEqual(put(zeroCapacity, 'disabled', { sessionId: 'empty' }), { ok: false, reason: 'full' })
  assert.equal(zeroCapacity.status('empty').lastSeq, 0)
})

test('separate processes serialize enqueues, deduplication and leases on the same session', async t => {
  const { dir, outbox } = fixture(t)
  const writers = ['first', 'second', 'third'].map(name => child(dir, `
    const name = process.argv[2]
    for (let i = 0; i < 20; i++) {
      outbox.enqueue({ sessionId: 'session', requestId: 'shared', text: name })
      outbox.enqueue({ sessionId: 'session', requestId: name + i, text: name + i })
    }
  `, name))
  const writes = await Promise.allSettled(writers)
  for (const write of writes) if (write.status === 'rejected') throw write.reason

  const { items } = outbox.list('session', { limit: 100 })
  assert.deepEqual(items.map(item => item.seq), Array.from({ length: 61 }, (_, i) => i + 1))
  assert.equal(items.filter(item => item.requestId === 'shared').length, 1)
  const claimers = Array.from({ length: 3 }, () => child(dir, `
    const { items } = outbox.lease('session', { limit: 25 })
    console.log(JSON.stringify(items.map(item => item.id)))
  `))
  const claims = await Promise.allSettled(claimers)
  const ids = claims.flatMap(claim => {
    if (claim.status === 'rejected') throw claim.reason
    return JSON.parse(claim.value.stdout)
  })
  assert.equal(ids.length, 61)
  assert.deepEqual(new Set(ids), new Set(items.map(item => item.id)))
  assert.equal(outbox.status('session').leased, 61)
})

test('a wait sees an enqueue committed by a separate process', async t => {
  const { dir, outbox } = fixture(t)
  const waiting = outbox.wait('session', { timeoutMs: 2_000 })
  await child(dir, `outbox.enqueue({ sessionId: 'session', text: 'from another process' })`)
  const { items } = await waiting
  assert.equal(items[0].text, 'from another process')
})
