import fs from 'node:fs'
import path from 'node:path'
import { isUtf8 } from 'node:buffer'
import { execFileSync } from 'node:child_process'
import { AsyncLocalStorage } from 'node:async_hooks'
import { createHash, randomUUID } from 'node:crypto'
import { PAGE_SETTINGS, pageSettingsBytes, readPageSettingsBytes } from './design-page-settings.js'

export const designWriteScope = new AsyncLocalStorage()

const RETAIN = 200
const QUARANTINE_GRACE_MS = 30 * 24 * 60 * 60 * 1000
const sleepWord = new Int32Array(new SharedArrayBuffer(4))
const MAX_FILE = 8 * 1024 * 1024
const MAX_TOTAL = 64 * 1024 * 1024
export const fingerprint = value => createHash('sha256').update(value).digest('hex')
export const studioError = (code, message) => Object.assign(new Error(message), { code })
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value)

function mergeReplay(current, from, to, key) {
  if (equal(current, from)) return to
  if (equal(from, to)) return current
  if (![current, from, to].every(value => value == null || plain(value))) throw studioError('changed', key + ' 已更新')
  const result = { ...current }
  for (const part of new Set([...Object.keys(from || {}), ...Object.keys(to || {})])) {
    const value = mergeReplay(current?.[part], from?.[part], to?.[part], key)
    if (value === undefined) delete result[part]
    else Object.defineProperty(result, part, { value, writable: true, enumerable: true, configurable: true })
  }
  return !Object.keys(result).length && to == null ? to : result
}

const asBytes = value => value == null ? null : Buffer.isBuffer(value) ? value : Buffer.from(value)

export function designText(bytes, file) {
  if (typeof bytes === 'string') return bytes
  // BOM-less UTF-16 HTML/CSS can be valid UTF-8 bytes interleaved with NULs.
  if (bytes.includes(0) || !isUtf8(bytes)) throw studioError('encoding', file + ' 不是 UTF-8 文本，请转换编码后再编辑')
  return bytes.toString('utf8')
}

// A PID can be reused after a crash. Only probe the OS for an expired lock whose PID
// still exists. An active transaction may legitimately outlast the stale interval.
function expiredOwner(owner, stat, inspectedFd) {
  if (!Number.isSafeInteger(owner?.fd) || !Number.isFinite(owner.at)) return true
  if (owner.pid === process.pid && owner.fd === inspectedFd) return true
  if (owner.pid === process.pid || process.platform === 'linux') {
    try {
      const held = owner.pid === process.pid ? fs.fstatSync(owner.fd) : fs.statSync(`/proc/${owner.pid}/fd/${owner.fd}`)
      return held.dev !== stat.dev || held.ino !== stat.ino
    } catch (e) { return ['EBADF', 'ENOENT'].includes(e.code) }
  }
  try {
    const opts = { encoding: 'utf8', timeout: 1000, stdio: ['ignore', 'pipe', 'ignore'] }
    let started
    if (process.platform === 'win32') {
      const query = `[DateTimeOffset]::new((Get-Process -Id ${owner.pid}).StartTime).ToUnixTimeMilliseconds()`
      started = Number(execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', query], { ...opts, timeout: 5000 }).trim())
    } else {
      const age = execFileSync('ps', ['-p', String(owner.pid), '-o', 'etime='], opts).trim()
      const match = /^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)$/.exec(age)
      if (!match) return false
      const seconds = (+match[1] || 0) * 86400 + (+match[2] || 0) * 3600 + +match[3] * 60 + +match[4]
      started = Date.now() - seconds * 1000
    }
    return started > owner.at + 2000
  } catch { return false } // Insufficient permission is not evidence that an owner has exited.
}

const isWinTransient = e => process.platform === 'win32' && (e?.code === 'EPERM' || e?.code === 'EACCES' || e?.code === 'EBUSY')

function safeStat(file) {
  try { return fs.statSync(file, { throwIfNoEntry: false }) }
  catch (e) { if (isWinTransient(e)) return null; throw e }
}

function staleLock(file) {
  let fd
  try {
    fd = fs.openSync(file, 'r')
    const stat = fs.fstatSync(fd)
    let owner
    try { owner = JSON.parse(fs.readFileSync(fd, 'utf8')) } catch (e) { if (!(e instanceof SyntaxError)) throw e }
    if (Number.isSafeInteger(owner?.pid) && owner.pid > 0) {
      try { process.kill(owner.pid, 0) } catch (e) { if (e.code === 'ESRCH') return true }
      return Date.now() - stat.mtimeMs > 30_000 && expiredOwner(owner, stat, fd)
    }
    return Date.now() - stat.mtimeMs > 30_000
  } catch (e) { if (e.code === 'ENOENT' || isWinTransient(e)) return false; throw e }
  finally { if (fd !== undefined) fs.closeSync(fd) }
}

// Synchronous by design: callers finish recovery and the atomic rename before returning.
export function withFileLock(file, fn, deadline = Date.now() + 5000) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  let fd
  let transientSince = 0
  while (fd === undefined) {
    try { fd = fs.openSync(file, 'wx', 0o600) }
    catch (e) {
      if (isWinTransient(e)) {
        if (!transientSince) transientSince = Date.now()
        // On Windows NTFS, unlinkSync before closeSync puts the lock file briefly in delete-pending state,
        // causing concurrent openSync('wx') to fail with EPERM/EACCES/EBUSY. Retry briefly; still surface real ACL errors.
        if (Date.now() >= Math.min(deadline, transientSince + 1500)) throw e
        Atomics.wait(sleepWord, 0, 0, 10)
        continue
      }
      if (e.code !== 'EEXIST') throw e
      transientSince = 0
      if (Date.now() >= deadline) throw studioError('busy', '其他进程正在保存，请稍后重试')
      if (staleLock(file)) {
        // Only one reaper may unlink. Recheck after taking its lock in case a new owner won.
        withFileLock(file + '.reap', () => {
          if (staleLock(file)) {
            try { fs.unlinkSync(file) } catch (err) { if (err.code !== 'ENOENT' && !isWinTransient(err)) throw err }
          }
        }, deadline)
      } else Atomics.wait(sleepWord, 0, 0, 10)
    }
  }
  const owner = fs.fstatSync(fd)
  const ownsPath = () => {
    const current = safeStat(file)
    return current && current.dev === owner.dev && current.ino === owner.ino
  }
  try {
    fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, at: Date.now(), fd }))
    if (!ownsPath()) throw studioError('busy', '保存锁已更换，请重试')
    return fn()
  } finally {
    try {
      if (ownsPath()) {
        try { fs.unlinkSync(file) } catch (e) { if (e.code !== 'ENOENT' && !isWinTransient(e)) throw e }
      }
    } finally { fs.closeSync(fd) }
  }
}

export function atomicWrite(file, data, mode = 0o600) {
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.${randomUUID()}.tmp`)
  try {
    fs.writeFileSync(tmp, data, { flag: 'wx', mode })
    for (let tries = 0; ; tries++) {
      try { fs.renameSync(tmp, file); break }
      catch (e) {
        if (!isWinTransient(e) || tries >= 25) throw e
        Atomics.wait(sleepWord, 0, 0, 10)
      }
    }
  } finally {
    try { fs.rmSync(tmp, { force: true }) } catch (e) { if (!isWinTransient(e)) throw e }
  }
}

/** lstat for files that others replace by renaming. On macOS the old file can still answer for the path for an
 *  instant, with no links left; asked again, the path gives the new file. */
export function lstatSettled(file) {
  for (let tries = 0; ; tries++) {
    const stat = fs.lstatSync(file, { throwIfNoEntry: false })
    if (stat?.nlink !== 0 || tries >= 25) return stat
    if (tries > 5) Atomics.wait(sleepWord, 0, 0, 2)
  }
}

export function readItem(root, key) {
  const parts = key.split('/')
  if (parts.some(p => !p || p === '.' || p === '..' || /[\\:\0]/.test(p))) throw studioError('scope', key)
  let file = root
  for (const [index, part] of parts.entries()) {
    file = path.join(file, part)
    const stat = lstatSettled(file)
    if (!stat) return { data: null, mode: 0, hash: null }
    if (index < parts.length - 1 && stat.isDirectory()) continue
    if (index < parts.length - 1 || !stat.isFile() || stat.nlink !== 1) throw studioError('changed', key + ' 无法安全写入')
    if (stat.size > MAX_FILE) throw studioError('backup', key + ' 超过备份大小')
    const data = fs.readFileSync(file)
    return { data, mode: stat.mode & 0o777, hash: fingerprint(data) }
  }
}

export function createTransactions({ base, lockBase = base && path.join(base, '.root-locks'), log = () => {}, now = Date.now, write = atomicWrite }) {
  const memory = new Map()
  const folder = id => path.join(base, id)
  const dbFile = id => path.join(folder(id), 'state.json')
  const journal = id => path.join(folder(id), 'pending.json')
  const objFile = (id, hash) => path.join(folder(id), 'objects', hash)
  const blank = () => ({ records: {}, requests: {}, positions: {}, layoutRev: 0, edits: [], seen: {}, nextSeq: 1 })
  const locked = new Set()
  const designLock = id => path.join(folder(id), 'write.lock')
  function underLock(file, fn) {
    if (locked.has(file)) return fn()
    return withFileLock(file, () => {
      locked.add(file)
      try { return fn() } finally { locked.delete(file) }
    })
  }
  function withDesignLock(id, fn) {
    return base ? underLock(designLock(id), fn) : fn()
  }
  function withTargetLock(target, fn) {
    const byDesign = () => withDesignLock(target.designId, fn)
    if (!lockBase || !target.root) return byDesign()
    // Root first, design ID second, for direct-file and directory handles alike.
    let root
    try { root = fs.realpathSync.native(target.root) }
    catch (e) { if (e.code !== 'ENOENT') throw e; root = path.resolve(target.root) }
    const rootLock = path.join(lockBase, fingerprint(root) + '.lock')
    return underLock(rootLock, byDesign)
  }

  const cache = new Map()
  function save(id, value) {
    if (!base) { memory.set(id, structuredClone(value)); return }
    atomicWrite(dbFile(id), JSON.stringify(value))
    cache.delete(id)
  }

  function state(id) {
    if (!base) return memory.get(id) || blank()
    const file = dbFile(id)
    const stat = fs.statSync(file, { throwIfNoEntry: false })
    if (!stat) { cache.delete(id); return blank() }
    const hit = cache.get(id)
    if (hit && stat.mtimeMs === hit.mtimeMs && stat.size === hit.size && stat.ino === hit.ino && stat.ctimeMs === hit.ctimeMs) return hit.value
    let value
    try {
      value = JSON.parse(fs.readFileSync(file, 'utf8'))
      if (!plain(value) || !plain(value.records) || !plain(value.requests) || !Array.isArray(value.edits) || !plain(value.seen) || !plain(value.positions) ||
          !Number.isSafeInteger(value.nextSeq) || !Number.isSafeInteger(value.layoutRev)) {
        throw new SyntaxError('事务记录格式错误')
      }
    } catch (e) {
      if (e.code === 'ENOENT') return blank()
      if (!(e instanceof SyntaxError)) throw e
      if (!locked.has(designLock(id))) return withDesignLock(id, () => state(id))
      let stamp = Date.now()
      while (fs.existsSync(file + '.corrupt.' + stamp)) stamp++
      fs.renameSync(file, file + '.corrupt.' + stamp)
      log(e)
      cache.delete(id)
      return blank()
    }
    if (cache.size >= 64) cache.delete(cache.keys().next().value)
    cache.set(id, { value, mtimeMs: stat.mtimeMs, size: stat.size, ino: stat.ino, ctimeMs: stat.ctimeMs })
    return value
  }
  function load(id, ...keys) {
    const db = state(id)
    return structuredClone(keys.length ? Object.fromEntries(keys.map(key => [key, db[key]])) : db)
  }

  function run(target, fn) {
    return withTargetLock(target, () => { recover(target); return fn() })
  }

  function modify(target, fn) {
    const id = target.designId
    return run(target, () => {
      const db = load(id)
      if (fn(db) !== false) save(id, db)
    })
  }
  const blobs = new Map()
  function put(id, item) {
    if (item.hash === null) return { hash: null, mode: 0 }
    if (!base) blobs.set(item.hash, item.data)
    else {
      const file = objFile(id, item.hash)
      fs.mkdirSync(path.dirname(file), { recursive: true })
      if (!fs.existsSync(file)) atomicWrite(file, item.data)
    }
    get(id, item.hash)
    return { hash: item.hash, mode: item.mode }
  }
  function get(id, hash) {
    if (hash === null) return null
    try {
      if (!/^[0-9a-f]{64}$/.test(hash)) throw Error()
      const data = base ? fs.readFileSync(objFile(id, hash)) : blobs.get(hash)
      if (!data || fingerprint(data) !== hash) throw Error()
      return data
    } catch { throw studioError('backup', '事务备份无法读取或校验失败') }
  }
  // The client holds its undo/redo stacks and can submit any previously issued change ID.
  // Spill older records before publishing the smaller state; replay promotes them atomically.
  const coldMemory = new Map()
  const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
  function archiveDir(id, db) {
    if (!uuid.test(db.archive)) throw studioError('backup', '事务归档无效')
    return path.join(folder(id), db.archive)
  }
  function oldRecord(id, db, key) {
    if (!db.archive || !uuid.test(key)) return null
    let row
    if (!base) row = structuredClone(coldMemory.get(db.archive + key))
    else {
      try { row = JSON.parse(fs.readFileSync(path.join(archiveDir(id, db), key), 'utf8')) }
      catch (e) { if (e.code === 'ENOENT') return null; throw e }
    }
    // The old archive format only saved the last destination. A reused source
    // name (even with matching bytes) cannot establish where that edit went.
    if (row?.entry && db.fileEntry && row.entry !== db.fileEntry && row.record.items.some(item => item.key === row.entry)) {
      throw studioError('changed', row.entry + ' 的旧归档缺少改名记录，无法确认撤销目标')
    }
    if (row && db.archiveRenames) {
      for (const [from, to] of db.archiveRenames.slice(row.renameCount || 0)) remapRecord(row.record, from, to)
    }
    return row?.record
  }
  function prune(target, db) {
    const excess = Object.keys(db.records).slice(0, -RETAIN)
    for (const key of excess) {
      db.archive ||= randomUUID()
      const row = { renameCount: db.archiveRenames?.length || 0, record: db.records[key] }
      if (!base) coldMemory.set(db.archive + key, structuredClone(row))
      else {
        if (!uuid.test(key)) throw studioError('backup', '事务编号无效')
        const dir = archiveDir(target.designId, db)
        fs.mkdirSync(dir, { recursive: true })
        atomicWrite(path.join(dir, key), JSON.stringify(row))
      }
      delete db.records[key]
    }
    for (const key of Object.keys(db.requests).slice(0, -RETAIN)) delete db.requests[key]
    if (db.edits.length > RETAIN) {
      const removed = db.edits.splice(0, db.edits.length - RETAIN)
      db.managed = [...new Set([...(db.managed || []), ...removed.flatMap(e => e.files)])]
    }
    if (!excess.length) return false
    db.spilled = (db.spilled || 0) + excess.length
    return db.spilled === excess.length || Math.floor(db.spilled / RETAIN) !== Math.floor((db.spilled - excess.length) / RETAIN)
  }
  function collectObjects(id, db) {
    if (!base) return
    // Keep blobs available for recovery of recent quarantines. An old backup does
    // not pin unrelated objects after a new valid state has been committed.
    const cutoff = Date.now() - QUARANTINE_GRACE_MS
    if (fs.readdirSync(folder(id)).some(file => Number(/^state\.json\.corrupt\.(\d+)$/.exec(file)?.[1]) >= cutoff)) return
    const live = new Set()
    const mark = record => {
      for (const item of record.items) { live.add(item.before.hash); live.add(item.after.hash) }
    }
    for (const record of Object.values(db.records)) mark(record)
    const archive = archiveDir(id, db)
    for (const key of fs.readdirSync(archive)) {
      if (uuid.test(key)) mark(JSON.parse(fs.readFileSync(path.join(archive, key), 'utf8')).record)
    }
    const dir = path.join(folder(id), 'objects')
    if (!fs.existsSync(dir)) return
    for (const hash of fs.readdirSync(dir)) {
      if (/^[0-9a-f]{64}$/.test(hash) && !live.has(hash)) fs.unlinkSync(path.join(dir, hash))
    }
  }

  function replace(id, root, key, state, writer) {
    const data = get(id, state.hash)
    const file = path.join(root, key)
    if (data === null) fs.rmSync(file, { force: true })
    else {
      fs.mkdirSync(path.dirname(file), { recursive: true })
      writer(file, data, state.mode || 0o644)
    }
  }
  function rollback(id, root, items) {
    for (const item of [...items].reverse()) {
      const current = readItem(root, item.key)
      if (current.hash === item.before.hash) continue
      if (current.hash !== item.after.hash) throw studioError('changed', item.key + ' 有外部改动，无法恢复未完成的事务')
      replace(id, root, item.key, item.before, atomicWrite)
    }
  }
  function recover(target) {
    if (!base) return
    const id = target.designId
    let pending
    try { pending = JSON.parse(fs.readFileSync(journal(id), 'utf8')) }
    catch (e) { if (e.code === 'ENOENT') return; throw e }
    const db = state(id)
    if (db.lastCommit !== pending.id) {
      if (!target.root || fs.realpathSync(target.root) !== pending.root) throw studioError('moved', '待恢复事务的目录已变更')
      rollback(id, target.root, pending.items)
    }
    fs.rmSync(journal(id), { force: true })
  }
  const requestKey = (op, token) => typeof token === 'string' && token.length > 0 && token.length <= 160 ? fingerprint(op + '\0' + token) : ''
  const cached = (target, op, token) => {
    recover(target)
    return structuredClone(state(target.designId).requests[requestKey(op, token)])
  }
  function update(target, { kind, label, pages = [], rev, writes = new Map(), expected = new Map(), settingsFiles = [], metadata = {}, detail = {}, focus, beforeOrder, requestId, operation = kind, response = {}, replayOf = '', direction = '', beforeWrite }, db = load(target.designId)) {
    const id = target.designId
    const request = requestKey(operation, requestId)
    if (request && db.requests[request]) return db.requests[request]
    const items = []
    let total = 0
    for (const [key, value] of writes) {
      const before = readItem(target.root, key)
      if (expected.has(key) && expected.get(key) !== before.hash) throw studioError('changed', key + ' 已更新')
      const wrapped = value && typeof value === 'object' && !Buffer.isBuffer(value)
      const data = asBytes(wrapped ? value.data : value)
      const hash = data === null ? null : fingerprint(data)
      if (hash === before.hash) continue
      if ((data?.length || 0) > MAX_FILE || (total += (data?.length || 0) + (before.data?.length || 0)) > MAX_TOTAL) throw studioError('backup', '事务超过备份大小')
      items.push({ key, settings: settingsFiles.includes(key), before: put(id, before), after: put(id, { data, hash, mode: (wrapped ? value.mode : 0) || before.mode || 0o644 }) })
    }
    const attributes = Object.entries(metadata).map(([key, after]) => {
      const before = key === 'screenOrder' && beforeOrder && !db.screenOrder?.length ? beforeOrder : db[key]
      return { key, before: before ?? null, after: after ?? null }
    }).filter(({ before, after }) => JSON.stringify(before) !== JSON.stringify(after))
    if (!items.length && !attributes.length) return { ok: true, ...response }
    const commitId = randomUUID()
    const change = { id: replayOf || commitId, designId: id, kind, label, pages, beforeRev: rev, afterRev: rev + 1 }
    if (kind === 'text' && detail.after) change.text = detail.after
    if ((kind === 'style' || kind === 'rule') && detail.css) change.css = detail.css
    const record = { change, items, attributes, focus, next: 'undo' }
    if (replayOf) db.records[replayOf].next = direction === 'undo' ? 'redo' : 'undo'
    else db.records[commitId] = record
    for (const { key, after } of attributes) db[key] = after
    if (attributes.some(a => a.key === 'positions')) db.layoutRev++
    if (items.length || attributes.some(a => a.key === 'settings' || a.key === 'display')) {
      db.edits.push({
        ...detail, seq: db.nextSeq++, kind: replayOf ? 'replay' : (detail.kind || kind), label, pageKeys: pages,
        files: items.map(i => i.key), expectedHashes: Object.fromEntries(items.map(i => [i.key, i.after.hash])),
        settings: kind === 'settings' || attributes.some(a => a.key === 'settings' || a.key === 'display') || items.some(i => i.settings),
        settingsFiles: items.filter(i => i.settings).map(i => i.key),
        scope: target.scope, root: target.root, at: now(), ...(direction ? { direction } : {}),
      })
    }
    const result = { ok: true, ...response, change, layoutRev: db.layoutRev, ...(focus ? { focus: { from: focus.before, to: focus.after } } : {}) }
    if (request) db.requests[request] = result
    db.lastCommit = commitId
    if (base && items.length) atomicWrite(journal(id), JSON.stringify({ id: commitId, root: fs.realpathSync(target.root), items }))
    const applied = []
    let sweep = false
    let rollbackEffect
    try {
      for (const item of items) if (readItem(target.root, item.key).hash !== item.before.hash) throw studioError('changed', item.key + ' 已更新')
      rollbackEffect = beforeWrite?.()
      for (const item of items) {
        if (readItem(target.root, item.key).hash !== item.before.hash) throw studioError('changed', item.key + ' 已更新')
        applied.push(item)
        replace(id, target.root, item.key, item.after, write)
      }
      sweep = prune(target, db)
      save(id, db)
    } catch (e) {
      rollback(id, target.root, applied)
      rollbackEffect?.()
      if (base) fs.rmSync(journal(id), { force: true })
      throw e
    }
    if (base) try {
      fs.rmSync(journal(id), { force: true })
      if (sweep) collectObjects(id, db)
    } catch (e) { log(e) }
    return result
  }
  function replay(target, { changeId, direction, requestId, rev, beforeWrite }) {
    const old = cached(target, 'replay', requestId)
    if (old) return old
    const id = target.designId
    const db = load(id)
    const record = Object.hasOwn(db.records, changeId) ? db.records[changeId] : oldRecord(id, db, changeId)
    if (!record) throw studioError('gone', '改动记录已不可用')
    if (record.next !== direction) throw studioError('changed', '改动已重放')
    db.records[changeId] = record
    const from = direction === 'undo' ? 'after' : 'before'
    const to = direction === 'undo' ? 'before' : 'after'
    const writes = new Map()
    const expected = new Map()
    const settingsFiles = []
    for (const item of record.items) {
      const current = readItem(target.root, item.key)
      const next = get(id, item[to].hash)
      const isSettings = item.settings ?? item.key === PAGE_SETTINGS
      if (isSettings) settingsFiles.push(item.key)
      expected.set(item.key, current.hash)
      if (current.hash === item[from].hash) writes.set(item.key, next === null ? null : { data: next, mode: item[to].mode })
      else if (isSettings) {
        const parse = data => {
          if (!data) return undefined
          const doc = readPageSettingsBytes(data)
          if (!doc) throw studioError('changed', item.key + ' 已更新')
          return doc
        }
        const merged = mergeReplay(parse(current.data), parse(get(id, item[from].hash)), parse(next), item.key)
        writes.set(item.key, merged === undefined ? null : pageSettingsBytes(merged))
      } else throw studioError('changed', item.key + ' 已更新')
    }
    const metadata = {}
    for (const attr of record.attributes) metadata[attr.key] = mergeReplay(db[attr.key] ?? null, attr[from], attr[to], attr.key)
    return update(target, { ...record.change, writes, expected, settingsFiles, metadata, focus: record.focus ? { before: record.focus[from], after: record.focus[to] } : undefined, replayOf: changeId, direction, operation: 'replay', requestId, rev, beforeWrite: beforeWrite && (() => beforeWrite(writes)) }, db)
  }
  function relocateFile(id, previous, next) {
    if (!previous || !next || previous === next) return
    const db = load(id)
    const remap = key => key === previous ? next : key
    const mapKeys = value => value && Object.fromEntries(Object.entries(value).map(([key, item]) => [remap(key), item]))
    const settings = value => value?.screens ? { ...value, screens: mapKeys(value.screens) } : value
    db.settings = settings(db.settings)
    db.positions = mapKeys(db.positions)
    for (const key of ['initialOwned', 'owned', 'screenOrder', 'managed']) {
      if (db[key]) db[key] = db[key].map(remap)
    }
    for (const e of db.edits) {
      e.files = e.files.map(remap)
      e.pageKeys = e.pageKeys.map(remap)
      if (e.file) e.file = remap(e.file)
      if (e.settingsFiles) e.settingsFiles = e.settingsFiles.map(remap)
      e.expectedHashes = mapKeys(e.expectedHashes)
    }
    for (const record of Object.values(db.records)) remapRecord(record, previous, next)
    // Publish the hot records and the matching archive move together in state.json.
    // Rows spilled later already contain all moves through their renameCount.
    if (db.archive) (db.archiveRenames ||= []).push([previous, next])
    db.requests = {}
    save(id, db)
  }

  return {
    load, modify, run,
    recover: target => withTargetLock(target, () => recover(target)),
    cached: (target, op, token) => withTargetLock(target, () => cached(target, op, token)),
    update: (target, change) => run(target, () => update(target, change)),
    replay: (target, change) => withTargetLock(target, () => replay(target, change)),
    relocateFile: (id, previous, next) => withDesignLock(id, () => relocateFile(id, previous, next)),
  }
}

function remapRecord(record, previous, next) {
  const remap = key => key === previous ? next : key
  const mapKeys = value => value && Object.fromEntries(Object.entries(value).map(([key, item]) => [remap(key), item]))
  record.change.pages = record.change.pages.map(remap)
  for (const item of record.items) item.key = remap(item.key)
  if (record.focus) {
    record.focus.before = remap(record.focus.before)
    record.focus.after = remap(record.focus.after)
  }
  for (const attr of record.attributes) {
    for (const side of ['before', 'after']) {
      const value = attr[side]
      if (attr.key === 'positions') attr[side] = mapKeys(value)
      if (attr.key === 'settings' && value?.screens) attr[side] = { ...value, screens: mapKeys(value.screens) }
      if (['owned', 'screenOrder'].includes(attr.key) && Array.isArray(value)) attr[side] = value.map(remap)
    }
  }
}
