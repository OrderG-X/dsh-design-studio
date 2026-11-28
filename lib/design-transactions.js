import fs from 'node:fs'
import path from 'node:path'
import { AsyncLocalStorage } from 'node:async_hooks'
import { createHash, randomUUID } from 'node:crypto'
import { PAGE_SETTINGS, pageSettingsBytes, readPageSettingsBytes } from './design-page-settings.js'

export const designWriteScope = new AsyncLocalStorage()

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

export function atomicWrite(file, data, mode = 0o600) {
  const tmp = path.join(path.dirname(file), '.' + path.basename(file) + '.' + randomUUID() + '.tmp')
  try {
    fs.writeFileSync(tmp, data, { flag: 'wx', mode })
    fs.renameSync(tmp, file)
  } finally {
    fs.rmSync(tmp, { force: true })
  }
}

export function readItem(root, key) {
  const parts = key.split('/')
  if (parts.some(p => !p || p === '.' || p === '..' || /[\\:\0]/.test(p))) throw studioError('scope', key)
  let file = root
  for (const [index, part] of parts.entries()) {
    file = path.join(file, part)
    const stat = fs.lstatSync(file, { throwIfNoEntry: false })
    if (!stat) return { data: null, mode: 0, hash: null }
    if (index < parts.length - 1 && stat.isDirectory()) continue
    if (index < parts.length - 1 || !stat.isFile() || stat.nlink !== 1) throw studioError('changed', key + ' 无法安全写入')
    if (stat.size > MAX_FILE) throw studioError('backup', key + ' 超过备份大小')
    const data = fs.readFileSync(file)
    return { data, mode: stat.mode & 0o777, hash: fingerprint(data) }
  }
}

export function createTransactions({ base, log = () => {}, now = Date.now, write = atomicWrite }) {
  const memory = new Map()
  const folder = id => path.join(base, id)
  const dbFile = id => path.join(folder(id), 'state.json')
  const journal = id => path.join(folder(id), 'pending.json')
  const objFile = (id, hash) => path.join(folder(id), 'objects', hash)
  const blank = () => ({ records: {}, requests: {}, positions: {}, layoutRev: 0, edits: [], seen: {}, nextSeq: 1 })
  const save = (id, value) => {
    if (!base) { memory.set(id, structuredClone(value)); return }
    fs.mkdirSync(folder(id), { recursive: true })
    atomicWrite(dbFile(id), JSON.stringify(value))
  }
  function load(id) {
    if (!base) return structuredClone(memory.get(id) || blank())
    try { return JSON.parse(fs.readFileSync(dbFile(id), 'utf8')) }
    catch (e) { if (e.code === 'ENOENT') return blank(); throw e }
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
    const db = load(id)
    if (db.lastCommit !== pending.id) {
      if (!target.root || fs.realpathSync(target.root) !== pending.root) throw studioError('moved', '待恢复事务的目录已变更')
      rollback(id, target.root, pending.items)
    }
    fs.rmSync(journal(id), { force: true })
  }
  const requestKey = (op, token) => typeof token === 'string' && token.length > 0 && token.length <= 160 ? fingerprint(op + '\0' + token) : ''
  const cached = (target, op, token) => {
    recover(target)
    return load(target.designId).requests[requestKey(op, token)]
  }
  function update(target, { kind, label, pages = [], rev, writes = new Map(), expected = new Map(), settingsFiles = [], metadata = {}, detail = {}, focus, beforeOrder, requestId, operation = kind, response = {}, replayOf = '', direction = '', beforeWrite }) {
    recover(target)
    const id = target.designId
    const db = load(id)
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
    let rollbackEffect
    try {
      for (const item of items) if (readItem(target.root, item.key).hash !== item.before.hash) throw studioError('changed', item.key + ' 已更新')
      rollbackEffect = beforeWrite?.()
      for (const item of items) {
        if (readItem(target.root, item.key).hash !== item.before.hash) throw studioError('changed', item.key + ' 已更新')
        replace(id, target.root, item.key, item.after, write)
        applied.push(item)
      }
      save(id, db)
    } catch (e) {
      rollback(id, target.root, applied)
      rollbackEffect?.()
      if (base) fs.rmSync(journal(id), { force: true })
      throw e
    }
    if (base) try { fs.rmSync(journal(id), { force: true }) } catch (e) { log(e) }
    return result
  }
  function replay(target, { changeId, direction, requestId, rev, beforeWrite }) {
    const old = cached(target, 'replay', requestId)
    if (old) return old
    const id = target.designId
    const db = load(id)
    const record = Object.hasOwn(db.records, changeId) && db.records[changeId]
    if (!record) throw studioError('gone', '改动记录已不可用')
    if (record.next !== direction) throw studioError('changed', '改动已重放')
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
    return update(target, { ...record.change, writes, expected, settingsFiles, metadata, focus: record.focus ? { before: record.focus[from], after: record.focus[to] } : undefined, replayOf: changeId, direction, operation: 'replay', requestId, rev, beforeWrite: beforeWrite && (() => beforeWrite(writes)) })
  }
  function relocateFile(id, previous, next) {
    if (!previous || !next || previous === next) return
    const db = load(id)
    if (db.fileEntry === next) return
    const remap = key => key === previous ? next : key
    const mapKeys = value => value && Object.fromEntries(Object.entries(value).map(([key, item]) => [remap(key), item]))
    const settings = value => value?.screens ? { ...value, screens: mapKeys(value.screens) } : value
    db.settings = settings(db.settings)
    db.positions = mapKeys(db.positions)
    for (const e of db.edits) {
      e.files = e.files.map(remap)
      e.pageKeys = e.pageKeys.map(remap)
      e.expectedHashes = mapKeys(e.expectedHashes)
    }
    for (const record of Object.values(db.records)) {
      record.change.pages = record.change.pages.map(remap)
      for (const item of record.items) item.key = remap(item.key)
      for (const attr of record.attributes) {
        const mapper = attr.key === 'positions' ? mapKeys : attr.key === 'settings' ? settings : value => value
        attr.before = mapper(attr.before)
        attr.after = mapper(attr.after)
      }
    }
    db.requests = {}
    db.fileEntry = next
    save(id, db)
  }

  return { load, save, recover, update, replay, cached, relocateFile }
}
