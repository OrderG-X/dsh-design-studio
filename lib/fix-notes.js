/**
 * 修复便签：用户贴在一屏上的「这里要改」短工单，和长期保留的页面说明分开存。
 *
 * fix-notes.json 放在设计目录里（也可以顶层直接是数组）：
 *   { "fixNotes": [
 *       { "id": "home-fix-01", "page": "home.html", "title": "按钮没对齐",
 *         "detail": "把按钮和输入框左对齐", "selector": ".go", "anchorLabel": "提交",
 *         "state": "paid", "status": "open" }
 *   ] }
 *
 * 生命周期：open（待处理）→ draft（只加入了聊天草稿，还没发送）→ sent（真正发送给 AI）→ resolved（修好后收进历史）。
 * 文件同样可能是模型写的，一律当数据。
 */

import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { STATE_RE } from './states.js'
import { normPage } from './annotations.js'
import { designWriteScope } from './design-transactions.js'

export const FIX_NOTES_FILE = 'fix-notes.json'
export const MAX_FIX_NOTES = 100
const MAX_FILE = 512 * 1024
const MAX_ERRORS = 30

const LIMITS = { id: 64, page: 200, title: 200, detail: 4000, selector: 500, anchorLabel: 120, fallbackText: 200, state: 32, status: 24, by: 8 }
const STATUSES = ['open', 'draft', 'sent', 'resolved']
const KNOWN_KEYS = new Set(Object.keys(LIMITS))
const UNSAFE_KEYS = new Set(['__proto__', 'prototype', 'constructor'])
const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k)

/** 旧数据里的其它合法字段（以及顶层多出来的键）原样留着，界面编辑后写回；不把 __proto__ 当数据。 */
function extraFields(x, skip) {
  const out = {}
  for (const k of Object.keys(x)) {
    if (UNSAFE_KEYS.has(k) || skip.has(k)) continue
    Object.defineProperty(out, k, { value: x[k], enumerable: true, configurable: true, writable: true })
  }
  return out
}

function field(x, key) {
  if (!hasOwn(x, key) || x[key] == null) return ''
  const v = x[key]
  if (typeof v !== 'string' && typeof v !== 'number') return null
  const s = String(v).trim()
  return s.length > LIMITS[key] ? null : s
}

/** fix-notes.json 的内容 → { list, errors, warnings, extra, array }；list 里每条带 n（这一屏的第几张，读时算，不存盘） */
export function parseFixNotes(text) {
  let raw
  try { raw = JSON.parse(String(text || '')) } catch (e) { return { list: [], errors: [`fix-notes.json 不是合法的 JSON：${String(e.message).slice(0, 80)}`] } }
  const arr = Array.isArray(raw) ? raw : raw && Array.isArray(raw.fixNotes) ? raw.fixNotes : null
  if (!arr) return { list: [], errors: ['fix-notes.json 里要有 "fixNotes": [ … ]'] }
  const topExtra = Array.isArray(raw) ? {} : extraFields(raw, new Set(['fixNotes']))
  const list = []
  const errors = []
  const warnings = []
  const ids = new Set()
  const perPage = new Map()
  let more = 0
  let pending = 0
  let tooManyPending = 0
  const fail = (m) => { if (errors.length < MAX_ERRORS) errors.push(m); else more++ }
  for (let i = 0; i < arr.length; i++) (() => {
    const x = arr[i]
    const at = `第 ${i + 1} 条`
    if (!x || typeof x !== 'object' || Array.isArray(x)) { fail(`${at}不是对象`); return }
    const f = {}
    for (const k of Object.keys(LIMITS)) f[k] = field(x, k)
    const name = f.id ? `${at}（${f.id}）` : at
    const bad = Object.keys(LIMITS).filter((k) => f[k] === null)
    if (bad.length) { fail(`${name}的 ${bad.join('、')} 类型不对或太长`); return }
    if (!f.id) { fail(`${at}缺 id`); return }
    if (!f.title && !f.detail) { fail(`${name}缺内容（写 detail；title 可省略）`); return }
    if (!f.page) { fail(`${name}缺 page（这一屏的文件名，如 home.html）`); return }
    if (f.state && !STATE_RE.test(f.state)) { fail(`${name}的 state 要写 dsh-states 里的标签页名（字母、数字、_ 或 -）`); return }
    if (f.by && !['ai', 'user'].includes(f.by)) { fail(`${name}的 by 只能是 ai 或 user`); return }
    const status = (f.status || 'open').toLowerCase()
    if (!STATUSES.includes(status)) { fail(`${name}的 status 只能是 ${STATUSES.join(' / ')}，现在是「${f.status.slice(0, 40)}」`); return }
    const page = normPage(f.page)
    if (!page) { fail(`${name}的 page 要写这一屏的文件名（如 home.html），现在是「${f.page.slice(0, 40)}」`); return }
    if (ids.has(f.id)) { fail(`${name}的 id 和前面重复了`); return }
    // 待处理（open / draft / sent）有 100 条上限；历史（resolved）不占这个额度，也不按条数截断（只受文件 512 KB 上限约束），
    // 否则把第 201 条标成已修好时，保存会悄悄把更早的历史截掉。
    if (status !== 'resolved') {
      if (pending >= MAX_FIX_NOTES) { tooManyPending++; return }
      pending++
    }
    ids.add(f.id)
    const n = (perPage.get(page) || 0) + 1
    perPage.set(page, n)
    list.push({ ...extraFields(x, new Set([...KNOWN_KEYS, 'n'])), ...f, page, status, n })
  })()
  if (tooManyPending) errors.push(`待处理的修复便签最多 ${MAX_FIX_NOTES} 条，后面的 ${tooManyPending} 条没显示`)
  if (more) errors.push(`还有 ${more} 处写坏了，没列出来`)
  return { list, errors, warnings, extra: topExtra, array: Array.isArray(raw) }
}

const cache = new Map()

/** 读设计目录里的 fix-notes.json → { list, errors, mtime, sig }；没有这个文件是 null */
export function readFixNotes(root) {
  if (!root) return null
  const file = path.join(root, FIX_NOTES_FILE)
  let st
  try { st = fs.lstatSync(file) } catch { cache.delete(file); return null }
  if (!st.isFile()) return null
  const dirId = crypto.createHash('sha1').update(path.resolve(root)).digest('hex').slice(0, 10)
  if (st.size > MAX_FILE) return { list: [], errors: ['fix-notes.json 太大了（最多 512 KB）'], mtime: st.mtimeMs, sig: `${dirId}-${st.mtimeMs}-${st.size}-too-big` }
  let text
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch (e) {
    cache.delete(file)
    return { list: [], errors: [`fix-notes.json 读不了：${String(e.message).slice(0, 80)}`], mtime: st.mtimeMs, sig: `err-${dirId}-${st.mtimeMs}-${st.size}` }
  }
  const hash = crypto.createHash('sha1').update(text).digest('hex').slice(0, 16)
  const hit = cache.get(file)
  if (hit && hit.hash === hash) {
    if (hit.r.mtime === st.mtimeMs) return hit.r
    const r = { ...hit.r, mtime: st.mtimeMs }
    cache.set(file, { hash, r })
    return r
  }
  const r = { ...parseFixNotes(text), mtime: st.mtimeMs, sig: `${dirId}-${st.mtimeMs}-${st.size}-${hash}` }
  cache.set(file, { hash, r })
  if (cache.size > 50) cache.delete(cache.keys().next().value)
  return r
}

/** 待处理侧栏 / 连接线 / 页面编号只看还没修好的（resolved 留在历史记录里可查，不进待处理） */
export function activeFixNotes(file, page = '', state = '') {
  return ((file && file.list) || []).filter((a) => a.status !== 'resolved' && (!page || a.page === page) && (!a.state || a.state === state))
}

/**
 * 手改 / 发送 / 收尾后写回 fix-notes.json。
 * sig 是面板手上的 readFixNotes().sig；文件又变了返回 changed，不盖掉模型或另一窗口的新内容。
 */
export function saveFixNotes(root, doc, sig = '') {
  if (!root) return { ok: false, reason: 'scope' }
  const file = path.join(root, FIX_NOTES_FILE)
  let st = null
  try { st = fs.lstatSync(file) } catch (e) { if (e.code !== 'ENOENT') return { ok: false, reason: 'read' } }
  if (st && !st.isFile()) return { ok: false, reason: 'link' }
  const before = readFixNotes(root)
  if (before ? (!sig || before.sig !== sig) : !!sig) return { ok: false, reason: 'changed' }
  if (before && before.errors && before.errors.length) return { ok: false, reason: 'invalid', msg: 'fix-notes.json 有写坏的内容，先修文件：' + before.errors.slice(0, 2).join('；') }
  const arr = Array.isArray(doc) ? doc : doc && typeof doc === 'object' && Array.isArray(doc.fixNotes) ? doc.fixNotes : null
  if (!arr) return { ok: false, reason: 'invalid', msg: 'fixNotes 要是数组' }
  const items = arr.map((a) => {
    if (!a || typeof a !== 'object' || Array.isArray(a)) return a
    const { n, ...rest } = a
    return rest
  })
  const checked = parseFixNotes(JSON.stringify({ fixNotes: items }))
  if (checked.errors.length) return { ok: false, reason: 'invalid', msg: checked.errors.slice(0, 8).join('；') }
  const clean = checked.list.map(({ n, ...a }) => Object.fromEntries(Object.entries(a).filter(([k, v]) =>
    UNSAFE_KEYS.has(k) ? false : KNOWN_KEYS.has(k) ? v !== '' : true)))
  const docObj = !Array.isArray(doc) && doc && typeof doc === 'object' ? doc : null
  const topExtra = before ? (before.extra || {}) : docObj ? extraFields(docObj, new Set(['fixNotes'])) : {}
  const text = JSON.stringify(before && before.array ? clean : { ...topExtra, fixNotes: clean }, null, 2) + '\n'
  if (Buffer.byteLength(text) > MAX_FILE) return { ok: false, reason: 'big' }
  if (st) {
    try { if (fs.readFileSync(file, 'utf8') === text) return { ok: true, files: [] } } catch { /* 重写一遍 */ }
  }
  const scope = designWriteScope.getStore()
  if (scope?.put && scope.root === root) {
    scope.put(FIX_NOTES_FILE, text)
    cache.delete(file)
    return { ok: true, files: [FIX_NOTES_FILE] }
  }
  const tmp = path.join(root, `.${FIX_NOTES_FILE}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`)
  try {
    fs.writeFileSync(tmp, text)
    fs.renameSync(tmp, file)
  } catch (e) {
    try { fs.rmSync(tmp, { force: true }) } catch { /* 没留下 */ }
    throw e
  }
  cache.delete(file)
  return { ok: true, files: [FIX_NOTES_FILE] }
}

/** 给模型的修复提示：直接把一条修好，验证后改 status；不替用户删别的条目 */
export function fixNotePrompt(a) {
  const spot = [a.selector && `selector: ${a.selector}`, a.anchorLabel && `元素: ${a.anchorLabel}`, a.fallbackText && `元素文字: ${a.fallbackText}`, a.state && `state: ${a.state}`].filter(Boolean).join('；')
  const heading = String(a.title || '').trim() || String(a.detail || '').split('\n').map((x) => x.trim()).find(Boolean)?.slice(0, 80) || a.id
  return [
    `〔修复便签 ${a.id}〕请按这条修复便签改设计，不要改别的便签。`,
    `- 屏：${a.page}`,
    spot ? `- 位置：${spot}` : '',
    `- 要改的：${heading}`,
    a.detail ? `- 说明：${String(a.detail).replace(/\n+/g, ' ')}` : '',
    '',
    `先在 fix-notes.json 里确认这条 id；改完 HTML 后用 preview_page 看这屏并验证问题确实消失。修好后把 fix-notes.json 里这一条的 status 改为 "resolved"（其他字段不动）；实在修不了就把 status 保持为 "open"，在 detail 里写清原因。不要删除这条记录。`,
  ].filter((x) => x != null).join('\n')
}
