import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { atomicWrite, withFileLock } from '../design-transactions.js'
import { reachedOutbox } from './outbox.js'
import { answerKey } from './panel-file.js'
import { checkRoutePolicy } from './policy.js'

/**
 * What the user sent from the panel canvas of Grok Build. A canvas may not talk to anybody. It only keeps
 * state, which its host writes to `<name>.canvas.data.json` beside it. So the two files have one writer
 * each: the canvas file is ours and the data file is the panel's, and neither overwrites the other.
 *
 * This part loads nothing heavy, because the watcher of a conversation uses it as well.
 */
export const REQUEST_PREFIX = 'panel:'
/** First line of every canvas file of ours. A file without it belongs to somebody else. */
export const MARK = '// Written by Design Studio. It is replaced whenever the design changes.'
/** The second line. Grok Build keeps `/a/b-c` and `/a/b/c` in one directory, so the file itself has to tell them apart. */
export const ownerOf = workspaceRoot => createHash('sha256').update(workspaceRoot).digest('hex').slice(0, 12)
export const heading = owner => `${MARK}\n// Project ${owner}\n`
const MAX_DATA = 40 * 1024 * 1024
const ID = /^[A-Za-z0-9_-]{1,64}$/

const directory = paths => path.join(paths.rootDir, 'native-canvas')
const recordFile = (paths, sessionId) => path.join(directory(paths), createHash('sha256').update(sessionId).digest('hex') + '.json')
export const journalOf = (paths, sessionId) => recordFile(paths, sessionId) + '.calls'
export const dataFileOf = canvasFile => canvasFile.replace(/\.tsx$/, '.data.json')

/** Remembers which canvas file belongs to a session, for the next daemon, the watcher and the uninstaller. */
export function saveRecord(paths, record) {
  fs.mkdirSync(directory(paths), { recursive: true, mode: 0o700 })
  atomicWrite(recordFile(paths, record.sessionId), JSON.stringify(record), 0o600)
}

export const hasRecord = (paths, sessionId) => fs.existsSync(recordFile(paths, sessionId))

/** The daemon writes canvases and the uninstaller, another process, removes them. Never both at once. */
export function withCanvasLock(paths, run) {
  fs.mkdirSync(directory(paths), { recursive: true, mode: 0o700 })
  return withFileLock(path.join(directory(paths), 'files.lock'), run)
}

export function dropRecord(paths, sessionId) {
  fs.rmSync(recordFile(paths, sessionId), { force: true })
  fs.rmSync(journalOf(paths, sessionId), { force: true })
}

function readRecord(file) {
  try {
    const record = JSON.parse(fs.readFileSync(file, 'utf8'))
    return typeof record?.sessionId === 'string' && path.isAbsolute(record.file ?? '') && record.file.endsWith('.canvas.tsx') ? record : undefined
  } catch { return undefined }
}

export function listRecords(paths) {
  let names = []
  try { names = fs.readdirSync(directory(paths)) } catch { /* No canvas so far. */ }
  return names.filter(name => /^[0-9a-f]{64}\.json$/.test(name)).map(name => readRecord(path.join(directory(paths), name))).filter(Boolean)
}

function head(file) {
  let fd
  try {
    fd = fs.openSync(file, 'r')
    const buffer = Buffer.alloc(200)
    return buffer.subarray(0, fs.readSync(fd, buffer, 0, buffer.length, 0)).toString('utf8')
  } catch (error) {
    if (error.code === 'ENOENT') return undefined
    throw error
  } finally { if (fd !== undefined) fs.closeSync(fd) }
}
/** Whether this package wrote the file, and for this project if one is given. */
export const isOurs = (file, owner) => {
  try { return fs.lstatSync(file).isFile() && head(file).startsWith(owner ? heading(owner) : MARK) } catch { return false }
}

const object = value => value && typeof value === 'object' && !Array.isArray(value)
const list = value => Array.isArray(value) ? value : []
const validId = value => typeof value === 'string' && ID.test(value) && !Object.hasOwn(Object.prototype, value)
const kinds = new Set(['pick', 'mark', 'fix', 'prompt', 'new', 'edit', 'other'])
const questions = new Set(['sharecheck', 'locate', 'states', 'compcheck', 'drift', 'hidden', 'mstage', 'mlive'])
/** The same as asksOnly of web/panel-host.js: sent as POST, and changes nothing. */
const asksOnly = (route, body) => questions.has(route) || route === 'phone' && body?.keep === true || route === 'pubshare' && body?.peek === true || route === 'pack' && body?.info === true
const actions = new Set(['window.open', 'task.cancel'])
const bulk = new Set(['export', 'doc', 'ref', 'usezip', 'importhtml', 'inspire'])
const validTime = value => Number.isSafeInteger(value) && value >= 0

// Bound structure before recursively sorting (answerKey), cloning or serializing untrusted input.
function fits(value, limit) {
  let left = limit
  function check(part, depth) {
    if (depth > 32 || --left < 0) return false
    if (typeof part === 'string') return (left -= part.length) >= 0
    if (!part || typeof part !== 'object') return true
    for (const key in part) {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype' || (left -= key.length) < 0 || !check(part[key], depth + 1)) return false
    }
    return true
  }
  return check(value, 0)
}

function message(note) {
  if (!validId(note?.id) || !fits(note, 256 * 1024)) return false
  const { kind = 'prompt', text, targetKey, attachments = [], sourceRev, fixNoteIds = [] } = note
  return kinds.has(kind) && typeof text === 'string' && Array.isArray(attachments) && (text.trim() || attachments.length) &&
    (targetKey == null || typeof targetKey === 'string' && targetKey.length <= 4096) &&
    (sourceRev == null || validTime(sourceRev)) &&
    Array.isArray(fixNoteIds) && fixNoteIds.length <= 512 && fixNoteIds.every(id => typeof id === 'string' && id.length <= 256) &&
    attachments.length <= 512 && attachments.every(object)
}

function question(item) {
  if (!object(item) || !validTime(item.at) || typeof item.key !== 'string' || item.key.length > 65536 || !fits(item, 140_000)) return false
  const { route, query, body } = item
  const post = body !== undefined
  if (post ? query !== undefined || !asksOnly(route, body) : !object(query) || route === 'state') return false
  if (!post && Object.values(query).some(value => !['string', 'number', 'boolean'].includes(typeof value))) return false
  const params = post ? body : query
  return checkRoutePolicy(route, post ? 'POST' : 'GET', params).allowed && item.key === answerKey(route, params, post)
}

/**
 * The scripts of a design share the page with the panel, so they could write such a call too. What starts a
 * program, opens this computer to others or acts for the user on GitHub is left to the separate window, where
 * they cannot reach it. Stopping and saying no are fine from here.
 */
function windowOnly(route, body) {
  switch (route) {
    case 'impl': case 'implcmp': case 'ghauth': case 'browser': return true
    case 'renderreply': return body.run !== false
    case 'submit': return body.op !== 'status'
    case 'phone': return body.on !== false && typeof body.follow !== 'string'
    case 'pubshare': return body.on !== false && body.cancel !== true && !(body.update === true && body.download !== true)
    default: return false
  }
}

function operation(call) {
  if (!validId(call?.id) || !validTime(call.at) || !object(call.body) || typeof call.route !== 'string' ||
      call.quiet !== undefined && typeof call.quiet !== 'boolean') return false
  const { route, body } = call
  if (asksOnly(route, body) || windowOnly(route, body) || ['before', 'check', 'look'].includes(route)) return false
  return (actions.has(route) || checkRoutePolicy(route, 'POST', body).allowed) &&
    fits(body, bulk.has(route) ? MAX_DATA : 2 * 1024 * 1024)
}

function drafts(keep) {
  if ([keep?.heldText, keep?.unsaved].some(kept => kept != null && (!Array.isArray(kept) || kept.length))) return true // Could not be written, and the user has not decided yet.
  const { f, base, hexes } = object(keep?.sysForm) ? keep.sysForm : {} // Design guidelines being written or changed.
  if (f && JSON.stringify(f) !== JSON.stringify(base)) return true
  if (object(hexes) && Object.values(hexes).some(Boolean)) return true // A color which is not complete yet.
  if (object(keep?.newDraft) && keep.newDraft.base?.url) return true // The address a new design is to start from.
  if (keep?.drafts != null && !object(keep.drafts)) return true
  for (const [name, draft] of Object.entries(keep?.drafts ?? {})) {
    if (!draft || name.endsWith('|look-revision')) continue
    if (typeof draft !== 'object') return true
    if (name.includes('|style|') && (!draft.live || object(draft.live) && !Object.keys(draft.live).length)) continue
    if (Array.isArray(draft.list) && draft.list.every(row => Array.isArray(row) && !row.length)) continue
    if (Object.keys(draft).length) return true
  }
  for (const storage of [keep?.sessionStorage, keep?.localStorage]) {
    if (storage == null) continue
    if (!object(storage)) return true
    for (const [key, value] of Object.entries(storage)) {
      if (!key.startsWith('ds-standalone-drafts:')) continue
      try {
        const entries = typeof value === 'string' && JSON.parse(value)
        if (!object(entries) || Object.values(entries).some(entry => entry?.text || entry?.items?.length || entry?.frozenBatch)) return true
      } catch { return true }
    }
  }
  return false
}

// Both the daemon and the feedback watcher poll. Avoid parsing a multi-megabyte export every tick.
const cache = new Map()
export function readPanel(canvasFile) {
  const file = dataFileOf(canvasFile)
  try {
    const stat = fs.lstatSync(file)
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > MAX_DATA) return undefined
    const stamp = [stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join('/')
    const cached = cache.get(file)
    if (cached?.stamp === stamp) return cached.panel
    let data
    const text = fs.readFileSync(file, 'utf8')
    try { data = JSON.parse(text) } catch { /* Incomplete until the next write. */ }
    const panel = object(data) ? decode(data, stat, stamp) : undefined
    cache.delete(file)
    cache.set(file, { stamp, panel, size: stat.size })
    let bytes = 0, count = 0
    for (const [name, item] of [...cache].reverse()) {
      bytes += item.size
      if (++count > 32 || bytes > MAX_DATA) cache.delete(name)
    }
    return panel
  } catch { cache.delete(file); return undefined }
}

function decode(data, stat, stamp) {
  const sent = list(data.sent).slice(0, 50).filter(message)
  const calls = list(data.calls).slice(0, 256).filter(operation)
  const asks = list(data.asks).slice(0, 128).filter(question)
  const told = list(data.keep?.told).slice(-200).filter(validId)
  const time = value => validTime(value) ? Math.min(value, Date.now()) : 0
  const touch = { at: time(data.touch?.at), typing: time(data.touch?.typing), hold: data.touch?.hold === true }
  const draft = !!data.draft?.text || drafts(data.keep) || sent.length !== list(data.sent).length
  return { stamp, changedAt: stat.mtimeMs, sent, calls, asks, told, touch, draft, size: stat.size }
}

/** Messages which no daemon has picked up for a while. The next wait_for_feedback starts one and brings them in. */
export function strandedNotes(paths, sessionId, { afterMs = 5000, now = Date.now() } = {}) {
  const record = readRecord(recordFile(paths, sessionId))
  const panel = record && isOurs(record.file, record.owner) && readPanel(record.file)
  // Counted from when it was sent. The file also changes with every word the user goes on writing.
  const taken = new Set(record?.received)
  const ids = (panel?.sent ?? []).filter(note => !taken.has(note.id) && now >= Math.min(Number.isFinite(note.at) ? note.at : 0, Math.floor(panel.changedAt)) + afterMs).map(note => REQUEST_PREFIX + note.id)
  if (!ids.length) return []
  const reached = new Set(reachedOutbox(paths.outboxDir, sessionId, ids))
  return ids.filter(id => !reached.has(id))
}

/** Whether the panel holds words of the user which nobody else has. */
export function holdsWords(paths, { sessionId, file }) {
  if (!fs.lstatSync(dataFileOf(file), { throwIfNoEntry: false })) return false
  const panel = readPanel(file)
  try {
    if (!panel || panel.draft) return true
    const record = readRecord(recordFile(paths, sessionId))
    const pending = panel.sent.filter(note => !record?.received?.includes(note.id)).map(note => REQUEST_PREFIX + note.id)
    if (pending.length && reachedOutbox(paths.outboxDir, sessionId, pending).length !== pending.length) return true
    if (panel.calls.length) {
      const { done = {}, seen = [] } = JSON.parse(fs.readFileSync(journalOf(paths, sessionId), 'utf8'))
      return panel.calls.some(({ id }) => !seen.includes(id) || done[id]?.answer?.status >= 400 || done[id]?.answer?.data?.ok === false)
    }
    return false
  } catch { return true }
}

/** The canvas files this package wrote, and their removal. `kept` is what the user wrote and nobody received. Its record stays too, so a later install finds it. */
export function removeNativeCanvases(paths, { dryRun = false } = {}) {
  if (!listRecords(paths).length) return []
  return dryRun ? remove(paths, true) : withCanvasLock(paths, () => remove(paths, false))
}
function remove(paths, dryRun) {
  const found = []
  for (const record of listRecords(paths)) {
    const { sessionId, file } = record
    const kept = holdsWords(paths, record) ? dataFileOf(file) : ''
    if (isOurs(file, record.owner)) {
      found.push({ file, kept })
      if (!dryRun) {
        fs.rmSync(file, { force: true })
        if (!kept) fs.rmSync(dataFileOf(file), { force: true })
      }
    }
    if (!dryRun && !kept) dropRecord(paths, sessionId)
  }
  return found
}
