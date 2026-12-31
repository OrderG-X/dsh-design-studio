/**
 * 单通道投递账本：原生画布发给对话的每条消息，只能走「直接发给宿主」或「转进 Outbox」其中一条。
 *
 *   pending ──▶ sent                宿主确认收到
 *      │  ├───▶ fallback            宿主明确没收，转进 Outbox（沿用同一个 requestId）
 *      ▼  │
 *   uncertain ─▶ sent / fallback / dismissed   结果不明，由用户决定
 *
 * 用户要重发时走 resend：旧的那条作废和新的那条登记是同一次落盘，断在哪都不会丢内容。
 * 旧的那条记着 replacedBy（换成了哪条）：别的画布还盯着旧号时，分得清是用户放弃了，还是在别处重发了。
 * sent、fallback、dismissed 不再变化，所以同一条不会两边都到。
 * 存在单独的 delivery-ledger/<sessionId>.json，不改 Outbox 的文件，退回 3.0.0 仍能读它的 Outbox。
 */

import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { atomicWrite, withFileLock } from '../design-transactions.js'

const SESSION = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/
const STATES = new Set(['pending', 'uncertain', 'sent', 'drafted', 'fallback', 'dismissed'])
// 和 Outbox 的种类一致。begin 时就拦下不合格的内容，免得降级那一刻才发现转不进去。
const KINDS = new Set(['pick', 'mark', 'fix', 'prompt', 'new', 'edit', 'other'])
const MAX_ENTRIES = 500
const MAX_RESOLUTIONS = 200 // 状态里带最近多少条已经了结的
const digest = value => createHash('sha256').update(value).digest('hex')
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)

/** 还需要有人处理的：在途、不明，以及意图已落盘但还没确认进 Outbox 的降级。 */
const isOpen = entry => entry.state === 'pending' || entry.state === 'uncertain' || (entry.state === 'fallback' && !entry.outboxId)

const replacement = entry => entry.replacedBy ? { replacedBy: entry.replacedBy } : {}

function text(value, name) {
  if (typeof value !== 'string' || !value.trim() || value.length > 256) throw new TypeError(`${name} must be a non-empty string`)
  return value
}

function checkPayload(payload) {
  if (!isObject(payload)) throw new TypeError('payload must be an object')
  const { kind = 'prompt', text: body = '', attachments = [], fixNoteIds = [], targetKey = null, sourceRev = null, workspaceId = null } = payload
  if (!KINDS.has(kind)) throw new TypeError('Invalid payload kind')
  if (typeof body !== 'string' || !Array.isArray(attachments) || (!body.trim() && !attachments.length)) {
    throw new TypeError('payload needs text or attachments')
  }
  if (!Array.isArray(fixNoteIds)) throw new TypeError('fixNoteIds must be an array')
  return JSON.parse(JSON.stringify({ kind, text: body, attachments, fixNoteIds, targetKey, sourceRev, workspaceId }))
}

export function createDeliveryLedger({ dir, now = () => Date.now(), maxEntries = MAX_ENTRIES }) {
  if (typeof dir !== 'string' || !dir.trim()) throw new TypeError('dir is required')
  const directory = path.resolve(dir)
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 })
  const stat = fs.lstatSync(directory)
  if (!stat.isDirectory()) throw new Error('Unsafe delivery ledger directory')
  if ((stat.mode & 0o777) !== 0o700) fs.chmodSync(directory, 0o700)

  function load(file, sessionId) {
    const entry = fs.lstatSync(file, { throwIfNoEntry: false })
    if (!entry) return { version: 1, sessionId, sender: null, entries: [] }
    if (!entry.isFile() || entry.nlink !== 1) throw new Error('Unsafe delivery ledger file')
    const db = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (db?.sessionId !== sessionId || !Array.isArray(db.entries) || (db.sender !== null && !isObject(db.sender)) ||
        db.entries.some(item => typeof item?.requestId !== 'string' || !STATES.has(item.state))) {
      throw new Error('Invalid delivery ledger')
    }
    return db
  }

  /** 腾一个位置：满了就丢一条已经了结的，还没提醒过的留到最后。全都没了结时给 false。 */
  function makeRoom(db) {
    if (db.entries.length < maxEntries) return true
    let done = db.entries.findIndex(entry => !isOpen(entry) && !entry.remind)
    if (done < 0) done = db.entries.findIndex(entry => !isOpen(entry))
    if (done >= 0) db.entries.splice(done, 1)
    return done >= 0
  }

  /** 锁顺序固定为先账本、后 Outbox。Outbox 从不反过来拿账本的锁。 */
  function transaction(sessionId, change) {
    if (typeof sessionId !== 'string' || !SESSION.test(sessionId)) throw new TypeError('Invalid sessionId')
    const file = path.join(directory, sessionId + '.json')
    return withFileLock(file + '.lock', () => {
      const db = load(file, sessionId)
      return change(db, () => {
        atomicWrite(file, JSON.stringify(db), 0o600)
        if (process.umask() & 0o600) fs.chmodSync(file, 0o600)
      }, now())
    })
  }

  function takeOver(db, canvas, at) {
    db.sender = { canvas, claimedAt: at, epoch: (db.sender?.epoch ?? 0) + 1 }
  }

  /** 后开的画布接管发送权，旧画布变只读。旧画布没发完的转为不明：它稍后若确认送达，仍会改成 sent。 */
  function claimSender(sessionId, canvasHandle) {
    const canvas = digest(text(canvasHandle, 'canvasHandle'))
    return transaction(sessionId, (db, save, at) => {
      const replaced = !!db.sender && db.sender.canvas !== canvas
      takeOver(db, canvas, at)
      const uncertain = db.entries.filter(entry => entry.state === 'pending')
      for (const entry of uncertain) Object.assign(entry, { state: 'uncertain', updatedAt: at })
      save()
      return { ok: true, epoch: db.sender.epoch, replaced, uncertain: uncertain.map(entry => entry.requestId) }
    })
  }

  function isSender(sessionId, canvasHandle) {
    const canvas = digest(text(canvasHandle, 'canvasHandle'))
    return transaction(sessionId, db => db.sender?.canvas === canvas)
  }

  /**
   * 发送前登记。只有 proceed 为 true 时才可以真的发给宿主。
   * 重复的 requestId 返回已有状态，不会再放行一次。
   */
  function begin({ sessionId, canvasHandle, requestId, payload } = {}) {
    const canvas = digest(text(canvasHandle, 'canvasHandle'))
    text(requestId, 'requestId')
    const body = checkPayload(payload)
    const fingerprint = digest(JSON.stringify(body))
    return transaction(sessionId, (db, save, at) => {
      const existing = db.entries.find(entry => entry.requestId === requestId)
      if (existing) {
        if (existing.fingerprint !== fingerprint) return { ok: false, reason: 'request-conflict', requestId, state: existing.state }
        return { ok: true, requestId, state: existing.state, proceed: false, deduped: true, ...replacement(existing) }
      }
      if (db.sender && db.sender.canvas !== canvas) return { ok: false, reason: 'not-sender', requestId }
      if (!makeRoom(db)) return { ok: false, reason: 'full', requestId }
      if (!db.sender) takeOver(db, canvas, at)
      db.entries.push({ requestId, canvas, fingerprint, state: 'pending', createdAt: at, updatedAt: at, outboxId: null, payload: body })
      save()
      return { ok: true, requestId, state: 'pending', proceed: true, deduped: false }
    })
  }

  /**
   * 找到一条可以处理的记录再改。给了 canvasHandle 时，只有登记它的画布或当前发送方可以处理。
   * @param from 允许从哪些状态过来
   */
  function resolve(sessionId, requestId, to, from, { canvasHandle } = {}, apply) {
    text(requestId, 'requestId')
    const canvas = canvasHandle === undefined ? null : digest(text(canvasHandle, 'canvasHandle'))
    return transaction(sessionId, (db, save, at) => {
      const entry = db.entries.find(item => item.requestId === requestId)
      if (!entry) return { ok: false, reason: 'unknown-request', requestId }
      if (canvas && canvas !== entry.canvas && canvas !== db.sender?.canvas) return { ok: false, reason: 'not-sender', requestId }
      // 已经换成新的那条了：后面的事都归新的，对着旧号说「放弃」也不算数
      if (entry.replacedBy) return { ok: false, reason: 'already-replaced', requestId, state: entry.state, ...replacement(entry) }
      if (entry.state === to && !(to === 'fallback' && !entry.outboxId)) {
        return { ok: true, requestId, state: to, deduped: true, ...(entry.outboxId && { outboxId: entry.outboxId }) }
      }
      if (entry.state !== to && !from.includes(entry.state)) {
        return { ok: false, reason: 'already-' + entry.state, requestId, state: entry.state }
      }
      if (apply) return apply(entry, save, at)
      Object.assign(entry, { state: to, updatedAt: at })
      if (!isOpen(entry)) delete entry.payload
      save()
      return { ok: true, requestId, state: to, deduped: false }
    })
  }

  const markSent = (sessionId, requestId, opts) => resolve(sessionId, requestId, opts?.drafted ? 'drafted' : 'sent', ['pending', 'uncertain'], opts)
  const markUncertain = (sessionId, requestId, opts) => resolve(sessionId, requestId, 'uncertain', ['pending'], opts)
  const dismissUncertain = (sessionId, requestId, opts) => resolve(sessionId, requestId, 'dismissed', ['uncertain'], opts)

  /**
   * 重发一条结果不明的：内容原样搬到新的 requestId，旧的作废，同一次落盘。
   * 只有 proceed 为 true 时才可以真的发。回包丢了再来一次，拿到的是已经登记的那条，不会多放行一次。
   */
  function resend({ sessionId, canvasHandle, requestId, nextRequestId } = {}) {
    const canvas = digest(text(canvasHandle, 'canvasHandle'))
    text(requestId, 'requestId')
    text(nextRequestId, 'nextRequestId')
    return transaction(sessionId, (db, save, at) => {
      if (db.sender?.canvas !== canvas) return { ok: false, reason: 'not-sender', requestId }
      const entry = db.entries.find(item => item.requestId === requestId)
      const existing = db.entries.find(item => item.requestId === nextRequestId)
      if (existing && (existing === entry || (entry && existing.fingerprint !== entry.fingerprint))) {
        return { ok: false, reason: 'request-conflict', requestId: nextRequestId, state: existing.state }
      }
      if (!entry) return { ok: false, reason: 'unknown-request', requestId }
      if (existing) {
        return {
          ok: true, requestId: nextRequestId, previousRequestId: requestId, state: existing.state,
          proceed: false, deduped: true, payload: existing.payload,
        }
      }
      if (entry.state !== 'uncertain' || !entry.payload) return { ok: false, reason: 'already-' + entry.state, requestId, state: entry.state }
      // 先腾位置再动旧的：放不下时旧的那条原样留着
      if (!makeRoom(db)) return { ok: false, reason: 'full', requestId }
      const payload = structuredClone(entry.payload)
      Object.assign(entry, { state: 'dismissed', replacedBy: nextRequestId, updatedAt: at })
      delete entry.payload
      db.entries.push({
        requestId: nextRequestId, canvas, fingerprint: entry.fingerprint, state: 'pending',
        createdAt: at, updatedAt: at, outboxId: null, payload,
      })
      save()
      return { ok: true, requestId: nextRequestId, previousRequestId: requestId, state: 'pending', proceed: true, deduped: false, payload }
    })
  }

  /**
   * 转进 Outbox。先把意图落盘，再入队，最后记下入队编号：中途崩溃时这条停在 fallback、
   * 没有 outboxId，既不会再被当成已直接送达，settle 重试时又会被 Outbox 按 requestId 去重。
   */
  function fallbackToOutbox(sessionId, requestId, outbox, { held = false, ...opts } = {}) {
    return resolve(sessionId, requestId, 'fallback', ['pending', 'uncertain'], opts, (entry, save, at) => {
      const previous = entry.state
      const revert = () => {
        if (previous === 'fallback') return
        entry.state = previous
        delete entry.remind
        save()
      }
      Object.assign(entry, { state: 'fallback', updatedAt: at, ...(held && { remind: true }) })
      save()
      let queued
      try { queued = outbox.enqueue({ ...entry.payload, sessionId, requestId }) }
      catch (e) { revert(); throw e }
      if (!queued.ok) {
        revert()
        return { ok: false, reason: 'outbox-' + queued.reason, requestId, state: entry.state }
      }
      entry.outboxId = queued.item.id
      delete entry.payload
      save()
      return { ok: true, requestId, state: 'fallback', deduped: false, outboxId: entry.outboxId }
    })
  }

  /** 怕打断 AI 才排队、还没在对话里提过的，按先后排。它们可能已经被取走了，得拿 outboxId 去队列里核对。 */
  function unreminded(sessionId) {
    return transaction(sessionId, db => db.entries.filter(entry => entry.remind && entry.outboxId)
      .map(({ requestId, outboxId, updatedAt }) => ({ requestId, outboxId, updatedAt })))
  }

  /** 这几条不用再提了：刚提过，或者早就处理完了。没点到名的不动：提的时候它可能正被取走，之后又退回来。 */
  function markReminded(sessionId, requestIds) {
    if (!Array.isArray(requestIds)) throw new TypeError('requestIds must be an array')
    const ids = new Set(requestIds)
    return transaction(sessionId, (db, save) => {
      const done = db.entries.filter(entry => entry.remind && ids.has(entry.requestId))
      for (const entry of done) delete entry.remind
      if (done.length) save()
      return { ok: true }
    })
  }

  /** 补完上次没走完的降级。 */
  function settle(sessionId, outbox) {
    const ids = transaction(sessionId, db => db.entries.filter(entry => entry.state === 'fallback' && !entry.outboxId).map(entry => entry.requestId))
    return ids.filter(id => fallbackToOutbox(sessionId, id, outbox).ok)
  }

  /** entries 是还没了结的。resolutions 是最近了结的：{ 请求号: { state, replacedBy? } }，给还盯着旧号的画布查下文。 */
  function status(sessionId) {
    return transaction(sessionId, db => {
      const counts = Object.fromEntries([...STATES].map(state => [state, 0]))
      for (const entry of db.entries) counts[entry.state]++
      const done = db.entries.filter(entry => !isOpen(entry)).sort((a, b) => a.updatedAt - b.updatedAt).slice(-MAX_RESOLUTIONS)
      return {
        ...counts,
        resolutions: Object.fromEntries(done.map(entry => [entry.requestId, { state: entry.state, ...replacement(entry) }])),
        sender: db.sender && { epoch: db.sender.epoch, claimedAt: db.sender.claimedAt },
        entries: db.entries.filter(isOpen).map(({ requestId, state, createdAt, updatedAt, payload }) =>
          ({
            requestId, state, createdAt, updatedAt, kind: payload?.kind, text: payload?.text,
            targetKey: payload?.targetKey ?? null, sourceRev: payload?.sourceRev ?? null,
            fixNoteIds: payload?.fixNoteIds ?? [], attachmentsCount: payload?.attachments?.length ?? 0,
          })),
      }
    })
  }

  return { claimSender, isSender, begin, markSent, fallbackToOutbox, markUncertain, dismissUncertain, resend, settle, unreminded, markReminded, status }
}
