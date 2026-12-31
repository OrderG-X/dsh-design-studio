import { createHash, randomUUID } from 'node:crypto'
import { addAbortListener } from 'node:events'
import fs from 'node:fs'
import path from 'node:path'
import { atomicWrite, withFileLock } from '../design-transactions.js'

const KINDS = new Set(['pick', 'mark', 'fix', 'prompt', 'new', 'edit', 'other'])
const STATES = new Set(['pending', 'leased', 'acknowledged'])
const POLL_MS = 250
const WAIT_LOCK_MS = 10
const MAX_RETIRED = 1000

function trimRecord(record, limit = MAX_RETIRED) {
  const keys = Object.keys(record)
  if (keys.length <= limit) return
  for (const key of keys.slice(0, keys.length - limit)) delete record[key]
}

function integer(value, name, min = 0) {
  if (!Number.isSafeInteger(value) || value < min) {
    throw new RangeError(`${name} must be an integer greater than or equal to ${min}`)
  }
  return value
}

function makePending(item, expired = false) {
  // Only an expired lease can be acknowledged late. An explicit release
  // relinquishes the receipt as well as the work.
  if (expired) item.lastLeaseId = item.leaseId
  else {
    delete item.lastLeaseId
    item.releases = (item.releases ?? 0) + 1
  }
  item.state = 'pending'
  item.leaseId = null
  item.leaseOwner = null
  item.leasedAt = null
  item.leaseExpiresAt = null
}

function counts(items) {
  const result = { pending: 0, leased: 0, acknowledged: 0 }
  for (const item of items) result[item.state]++
  return result
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function load(file, sessionId) {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false })
  if (!stat) {
    return { sessionId, items: [], lastSeq: 0, retiredRequests: Object.create(null), retiredAcks: Object.create(null) }
  }
  if (!stat.isFile() || stat.nlink !== 1) throw new Error('Unsafe outbox state file')
  const db = JSON.parse(fs.readFileSync(file, 'utf8'))
  if (db?.sessionId !== sessionId || !Array.isArray(db.items) || !Number.isSafeInteger(db.lastSeq) || db.lastSeq < 0 ||
      db.items.some(item => item?.sessionId !== sessionId || !STATES.has(item.state)) ||
      !isRecord(db.retiredRequests) || !isRecord(db.retiredAcks)) {
    throw new Error('Invalid outbox state')
  }
  // Request IDs are arbitrary strings, including names such as __proto__.
  Object.setPrototypeOf(db.retiredRequests, null)
  Object.setPrototypeOf(db.retiredAcks, null)
  return db
}

const outboxFile = (directory, sessionId) => {
  if (typeof sessionId !== 'string' || !sessionId.trim() || sessionId.length > 256) {
    throw new TypeError('sessionId must be a non-empty string of at most 256 characters')
  }
  // Hash the UTF-16 code units so different JS strings always have distinct inputs.
  return path.join(directory, createHash('sha256').update(sessionId, 'utf16le').digest('hex') + '.json')
}

/** Which items wait to be picked up, without a lock and without writing anything. A write replaces the whole file, so a read never sees half of one. An item which was taken and came back has another name. One with a request id is called by it, as it was before it got here. */
export function peekOutbox(dir, sessionId, now = Date.now()) {
  return load(outboxFile(path.resolve(dir), sessionId), sessionId).items
    .filter(item => item.state === 'pending' || (item.state === 'leased' && item.leaseExpiresAt <= now))
    .map(item => `${item.requestId ?? item.seq} ${item.leaseId ?? item.lastLeaseId ?? (item.releases ? 'released ' + item.releases : '')}`.trim())
}

/** Whether an entry with this request id ever reached the queue. Only reads, like peekOutbox. */
export function reachedOutbox(dir, sessionId, requestIds) {
  const db = load(outboxFile(path.resolve(dir), sessionId), sessionId)
  const known = new Set(db.items.map(item => item.requestId))
  return requestIds.filter(id => known.has(id) || Object.hasOwn(db.retiredRequests ?? {}, id))
}

export function createOutbox({ dir, leaseMs = 600_000, maxPerSession = 200, log = () => {}, now = () => Date.now() }) {
  if (typeof dir !== 'string' || !dir.trim()) throw new TypeError('dir is required')
  integer(leaseMs, 'leaseMs', 1)
  integer(maxPerSession, 'maxPerSession')
  const directory = path.resolve(dir)
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 })
  const stat = fs.lstatSync(directory)
  if (!stat.isDirectory()) throw new Error('Unsafe outbox directory')
  if ((stat.mode & 0o777) !== 0o700) fs.chmodSync(directory, 0o700)

  const waiters = new Map()
  let watcher
  let disposed = false

  const sessionFile = sessionId => outboxFile(directory, sessionId)

  function transaction(file, sessionId, change, deadline) {
    return withFileLock(`${file}.lock`, () => {
      const db = load(file, sessionId)
      const at = now()
      let dirty = false
      for (const item of db.items) {
        if (item.state === 'leased' && item.leaseExpiresAt <= at) {
          makePending(item, true)
          dirty = true
        }
      }
      const result = change(db, at, () => { dirty = true })
      if (dirty) {
        atomicWrite(file, JSON.stringify(db), 0o600)
        if (process.umask() & 0o600) fs.chmodSync(file, 0o600)
      }
      return result
    }, deadline)
  }

  function wake(file) {
    for (const waiter of waiters.get(file) ?? []) waiter.check()
  }

  function closeWatcher() {
    watcher?.close()
    watcher = undefined
  }

  function reportWatchError(error) {
    // A filesystem watcher is optional because each waiter also polls the queue.
    try { log(error) } catch { /* Logging must not interrupt a waiter. */ }
  }

  function watchDirectory() {
    if (watcher) return
    try {
      const current = fs.watch(directory, { persistent: false }, (_event, fileName) => {
        if (fileName) wake(path.join(directory, fileName))
        else for (const file of waiters.keys()) wake(file)
      })
      watcher = current
      current.on('error', error => {
        if (watcher === current) closeWatcher()
        reportWatchError(error)
      })
    } catch (error) {
      reportWatchError(error)
    }
  }

  function enqueue({ sessionId, workspaceId = null, targetKey = null, kind = 'prompt', text = '',
    attachments = [], fixNoteIds = [], sourceRev = null, requestId = null } = {}) {
    const file = sessionFile(sessionId)
    if (typeof text !== 'string' || !Array.isArray(attachments) || (!text.trim() && !attachments.length)) {
      throw new TypeError('text or non-empty attachments is required')
    }
    if (!KINDS.has(kind)) throw new TypeError('Invalid outbox kind')
    if (!Array.isArray(fixNoteIds)) throw new TypeError('fixNoteIds must be an array')
    if (requestId !== null && (typeof requestId !== 'string' || !requestId.trim())) {
      throw new TypeError('requestId must be a non-empty string')
    }

    const result = transaction(file, sessionId, (db, at, markDirty) => {
      if (requestId !== null) {
        const existing = db.retiredRequests[requestId] ?? db.items.find(item => item.requestId === requestId)
        if (existing) return { ok: true, item: existing, deduped: true }
      }

      const excess = db.items.length + 1 - maxPerSession
      if (excess > 0) {
        const evicted = db.items.filter(item => item.state === 'acknowledged').slice(0, excess)
        if (evicted.length < excess) return { ok: false, reason: 'full' }
        const evictedIds = new Set()
        // Retain receipts for idempotent retries after an entry leaves the queue.
        for (const item of evicted) {
          evictedIds.add(item.id)
          db.retiredAcks[item.id] = item.leaseId
          if (item.requestId !== null) db.retiredRequests[item.requestId] = item
        }
        trimRecord(db.retiredAcks)
        trimRecord(db.retiredRequests)
        db.items = db.items.filter(item => !evictedIds.has(item.id))
      }

      // Return the same JSON representation that a retry or reopened queue will read.
      const item = JSON.parse(JSON.stringify({
        id: randomUUID(), seq: integer(db.lastSeq + 1, 'seq', 1), sessionId, workspaceId, targetKey, kind, text,
        attachments, fixNoteIds, sourceRev, requestId, state: 'pending', leaseId: null,
        leaseOwner: null, leasedAt: null, leaseExpiresAt: null, createdAt: at, ackedAt: null,
      }))
      db.lastSeq = item.seq
      db.items.push(item)
      markDirty()
      return { ok: true, item }
    })
    if (result.ok && !result.deduped) wake(file)
    return result
  }

  function list(sessionId, { includeAcked = false, limit = 50 } = {}) {
    integer(limit, 'limit')
    return transaction(sessionFile(sessionId), sessionId, db => {
      const items = includeAcked ? db.items : db.items.filter(item => item.state !== 'acknowledged')
      return { items: items.slice(0, limit), ...counts(db.items), total: db.items.length, lastSeq: db.lastSeq }
    })
  }

  function take(file, sessionId, owner, limit, duration, deadline) {
    return transaction(file, sessionId, (db, at, markDirty) => {
      const items = db.items.filter(item => item.state === 'pending').slice(0, limit)
      const leaseId = items.length ? randomUUID() : null
      for (const item of items) {
        item.state = 'leased'
        item.leaseId = leaseId
        delete item.lastLeaseId
        item.leaseOwner = owner
        item.leasedAt = at
        item.leaseExpiresAt = at + duration
      }
      if (items.length) markDirty()
      let untilExpiry = Infinity
      if (!items.length && limit > 0) {
        for (const item of db.items) {
          if (item.state === 'leased') untilExpiry = Math.min(untilExpiry, item.leaseExpiresAt - at)
        }
      }
      return { result: { leaseId, items }, untilExpiry }
    }, deadline)
  }

  function lease(sessionId, { owner = 'agent', limit = 10, leaseMs: duration = leaseMs } = {}) {
    integer(limit, 'limit')
    integer(duration, 'leaseMs', 1)
    return take(sessionFile(sessionId), sessionId, owner, limit, duration).result
  }

  function renew(sessionId, { leaseMs: duration = leaseMs } = {}) {
    integer(duration, 'leaseMs', 1)
    return transaction(sessionFile(sessionId), sessionId, (db, at, markDirty) => {
      const renewedIds = []
      for (const item of db.items) {
        if (item.state !== 'leased' || item.leaseExpiresAt >= at + duration) continue
        item.leaseExpiresAt = at + duration
        renewedIds.push(item.id)
      }
      if (renewedIds.length) markDirty()
      return { ok: true, renewedIds }
    })
  }

  async function wait(sessionId, { owner = 'agent', timeoutMs = 30_000, limit = 10,
    leaseMs: duration = leaseMs, signal } = {}) {
    const file = sessionFile(sessionId)
    integer(limit, 'limit')
    integer(duration, 'leaseMs', 1)
    integer(timeoutMs, 'timeoutMs')
    const aborted = { leaseId: null, items: [], timedOut: false, aborted: true }
    if (disposed || signal?.aborted) return aborted
    const deadline = performance.now() + timeoutMs

    return new Promise((resolve, reject) => {
      const sessionWaiters = waiters.get(file) ?? new Set()
      const waiter = { check, abort: () => finish(aborted) }
      let abortListener
      let timer
      let done = false

      function cleanUp() {
        done = true
        clearTimeout(timer)
        abortListener?.[Symbol.dispose]()
        sessionWaiters.delete(waiter)
        if (!sessionWaiters.size) waiters.delete(file)
        if (!waiters.size) closeWatcher()
      }

      function finish(result) {
        cleanUp()
        resolve(result)
      }

      function check(first = false) {
        if (done) return
        if (signal?.aborted) return waiter.abort()
        clearTimeout(timer)

        let nextCheck = POLL_MS
        if (first || performance.now() < deadline) {
          try {
            const { result, untilExpiry } = take(file, sessionId, owner, limit, duration, Date.now() + WAIT_LOCK_MS)
            if (result.items.length) return finish({ ...result, timedOut: false, aborted: false })
            nextCheck = Math.min(nextCheck, untilExpiry)
          } catch (error) {
            if (error.code !== 'busy') {
              cleanUp()
              reject(error)
              return
            }
            nextCheck = 2 * WAIT_LOCK_MS
          }
        }

        const remaining = deadline - performance.now()
        if (remaining <= 0) return finish({ leaseId: null, items: [], timedOut: true, aborted: false })
        // Poll as a fallback for missed filesystem events and changes to the injected clock.
        timer = setTimeout(check, Math.max(1, Math.ceil(Math.min(nextCheck, remaining))))
      }

      if (signal) abortListener = addAbortListener(signal, waiter.abort)
      sessionWaiters.add(waiter)
      waiters.set(file, sessionWaiters)
      check(true)
      if (!done) watchDirectory()
    })
  }

  function ack(sessionId, { ids, leaseId, allowPending = false } = {}) {
    if (ids !== undefined && !Array.isArray(ids)) throw new TypeError('ids must be an array')
    if (leaseId !== undefined && (typeof leaseId !== 'string' || !leaseId)) throw new TypeError('leaseId must be a non-empty string')
    return transaction(sessionFile(sessionId), sessionId, (db, at, markDirty) => {
      const byId = new Map(db.items.map(item => [item.id, item]))
      const matches = item => (item.state === 'pending' ? item.lastLeaseId : item.leaseId) === leaseId
      const targetIds = ids !== undefined
        ? [...new Set(ids)]
        : leaseId !== undefined
          ? db.items.filter(matches).map(item => item.id)
          : []
      const ackedIds = []
      const rejected = []
      for (const id of targetIds) {
        const item = byId.get(id)
        const retired = typeof id === 'string' ? db.retiredAcks[id] : undefined
        if (retired !== undefined && (leaseId === undefined || retired === leaseId)) {
          ackedIds.push(id)
        } else if (!item || (leaseId !== undefined ? !matches(item) : item.state === 'pending' && !allowPending)) {
          rejected.push(id)
        } else {
          if (item.state !== 'acknowledged') {
            if (leaseId !== undefined) item.leaseId = leaseId
            delete item.lastLeaseId
            item.state = 'acknowledged'
            item.ackedAt = at
            markDirty()
          }
          ackedIds.push(id)
        }
      }
      if (ids === undefined && leaseId !== undefined) {
        for (const [id, retiredLease] of Object.entries(db.retiredAcks)) {
          if (retiredLease === leaseId) ackedIds.push(id)
        }
        if (!ackedIds.length) rejected.push(leaseId)
      }
      return { ok: rejected.length === 0, ackedIds, rejected }
    })
  }

  function release(sessionId, { ids, leaseId } = {}) {
    if (ids !== undefined && !Array.isArray(ids)) throw new TypeError('ids must be an array')
    const file = sessionFile(sessionId)
    const result = transaction(file, sessionId, (db, _at, markDirty) => {
      const byId = new Map(db.items.map(item => [item.id, item]))
      const requested = ids !== undefined
        ? new Set(ids)
        : new Set(leaseId !== undefined ? db.items.filter(item => item.state === 'leased' && item.leaseId === leaseId).map(item => item.id) : [])
      const releasedIds = []
      for (const id of requested) {
        const item = byId.get(id)
        if (item?.state === 'leased' && (leaseId === undefined || item.leaseId === leaseId)) {
          makePending(item)
          releasedIds.push(id)
          markDirty()
        }
      }
      return { ok: releasedIds.length === requested.size, releasedIds }
    })
    if (result.releasedIds.length) wake(file)
    return result
  }

  function status(sessionId) {
    const file = sessionFile(sessionId)
    return transaction(file, sessionId, db => ({
      ...counts(db.items), waiters: waiters.get(file)?.size ?? 0, lastSeq: db.lastSeq,
    }))
  }

  function dispose() {
    disposed = true
    for (const sessionWaiters of waiters.values()) {
      for (const waiter of sessionWaiters) waiter.abort()
    }
  }

  return { enqueue, list, lease, renew, wait, ack, release, status, dispose }
}
