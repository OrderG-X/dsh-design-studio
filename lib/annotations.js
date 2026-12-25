/**
 * 业务标注（试验，插件页一行开关，默认关）：模型随设计写一份 annotations.json，记界面上看不出来的规则、状态、边界、口径。
 * 右侧栏列卡片、页面上出编号、两边互相定位，转成代码时写进交接说明。
 *
 * annotations.json 放在设计目录里、和 tweaks.json 并排（也可以直接是数组）：
 *   { "annotations": [
 *       { "id": "room-03", "page": "room.html", "type": "rule", "title": "价格含双人早餐",
 *         "detail": "底栏价格是含早价", "selector": ".ab-price", "anchorLabel": "底栏价格",
 *         "fallbackText": "含双人早餐", "source": "PRD 2.6", "tags": ["价格"], "related": ["booking-02"], "status": "open" }
 *   ] }
 *
 * 文件是模型写的，一律当数据：选择器只进 querySelector（包 try），文字只走 React 文字节点和 textContent。
 */

import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { allScreens } from './core.js'
import { STATE_RE, statesOfFile } from './states.js'
import { designWriteScope } from './design-transactions.js'

export const ANNOTATIONS_FILE = 'annotations.json'
export const MAX_ANNOTATIONS = 200
const MAX_FILE = 512 * 1024

// 单个字段的长度上限（超了这条报出来、不显示，别的照常）
const LIMITS = { id: 64, page: 200, type: 24, title: 200, detail: 4000, selector: 500, anchorLabel: 120, fallbackText: 200, source: 300, status: 24, state: 32, by: 8 }
const MAX_ITEMS = 20 // tags、related 各最多几个
const MAX_ITEM = 64 // tags、related 每个多长
const MAX_ERRORS = 30 // 写坏的最多列几条（一份 512 KB 的文件能写出几十万条错）
const KNOWN_KEYS = new Set([...Object.keys(LIMITS), 'tags', 'related'])
const UNSAFE_KEYS = new Set(['__proto__', 'prototype', 'constructor'])

const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k)

/** 旧版本 / 别的工具写在 JSON 里的其它合法字段：原样留着，界面编辑后也写回去（不把 __proto__ 当数据） */
function extraFields(x, skip) {
  const out = {}
  for (const k of Object.keys(x)) {
    if (UNSAFE_KEYS.has(k) || skip.has(k)) continue
    Object.defineProperty(out, k, { value: x[k], enumerable: true, configurable: true, writable: true })
  }
  return out
}

/** 字段 → 去掉首尾空白的字符串（数字也认）；没写是 ''；类型不对或太长是 null */
function field(x, key) {
  if (!hasOwn(x, key) || x[key] == null) return ''
  const v = x[key]
  if (typeof v !== 'string' && typeof v !== 'number') return null
  const s = String(v).trim()
  return s.length > LIMITS[key] ? null : s
}

/** tags / related → 字符串数组；没写是 []；类型不对或太多是 null */
function strings(x, key) {
  if (!hasOwn(x, key) || x[key] == null) return []
  const v = x[key]
  if (!Array.isArray(v) || v.length > MAX_ITEMS) return null
  const out = []
  for (const it of v) {
    if (typeof it !== 'string' && typeof it !== 'number') return null
    const s = String(it).trim()
    if (s.length > MAX_ITEM) return null
    if (s) out.push(s)
  }
  return out
}

/** page → 设计目录里的相对路径（room.html、sub/room.html）；不像一个 HTML 文件时是 '' */
export function normPage(s) {
  const p = String(s || '').trim().replace(/\\/g, '/').replace(/^(\.\/)+/, '').replace(/^\/+/, '')
  if (!/\.html?$/i.test(p) || /[?#]/.test(p) || p.split('/').some((x) => x === '..' || x === '')) return ''
  return p
}

/**
 * annotations.json 的内容 → { list, errors }。
 * list：[{ id, n, page, type, title, detail, selector, anchorLabel, fallbackText, source, tags, related, status }]；n 是这一屏的第几条（编号）
 */
export function parseAnnotations(text) {
  let raw
  try { raw = JSON.parse(String(text || '')) } catch (e) { return { list: [], errors: [`annotations.json 不是合法的 JSON：${String(e.message).slice(0, 80)}`] } }
  const arr = Array.isArray(raw) ? raw : raw && Array.isArray(raw.annotations) ? raw.annotations : null
  if (!arr) return { list: [], errors: ['annotations.json 里要有 "annotations": [ … ]'] }
  const topExtra = Array.isArray(raw) ? {} : extraFields(raw, new Set(['annotations']))
  const list = []
  const errors = []
  const ids = new Set()
  const perPage = new Map()
  let more = 0
  let tooMany = 0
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
    const tags = strings(x, 'tags')
    const related = strings(x, 'related')
    if (!tags || !related) { fail(`${name}的 ${!tags ? 'tags' : 'related'} 要是字符串数组，最多 ${MAX_ITEMS} 个，每个 ${MAX_ITEM} 字以内`); return }
    if (!f.id) { fail(`${at}缺 id`); return }
    if (!f.title) { fail(`${name}缺 title`); return }
    if (!f.page) { fail(`${name}缺 page（这一屏的文件名，如 room.html）`); return }
    if (f.state && !STATE_RE.test(f.state)) { fail(`${name}的 state 要写 dsh-states 里的标签页名（字母、数字、_ 或 -），现在是「${f.state.slice(0, 40)}」`); return }
    if (f.by && !['ai', 'user'].includes(f.by)) { fail(`${name}的 by 只能是 ai 或 user`); return }
    const page = normPage(f.page)
    if (!page) { fail(`${name}的 page 要写这一屏的文件名（如 room.html），现在是「${f.page.slice(0, 40)}」`); return }
    if (ids.has(f.id)) { fail(`${name}的 id 和前面重复了`); return }
    if (list.length >= MAX_ANNOTATIONS) { tooMany++; return }
    ids.add(f.id)
    const n = (perPage.get(page) || 0) + 1
    perPage.set(page, n)
    list.push({ ...extraFields(x, new Set([...KNOWN_KEYS, 'n'])), ...f, page, n, status: f.status.toLowerCase(), tags, related })
  })()
  if (tooMany) errors.push(`最多 ${MAX_ANNOTATIONS} 条，后面的 ${tooMany} 条没显示`)
  if (more) errors.push(`还有 ${more} 处写坏了，没列出来`)
  return { list, errors, extra: topExtra, array: Array.isArray(raw) }
}

const cache = new Map()

/** 读设计目录里的 annotations.json（改了才重新解析）→ { list, errors, mtime, sig }；没有这个文件是 null */
export function readAnnotations(root) {
  if (!root) return null
  const file = path.join(root, ANNOTATIONS_FILE)
  let st
  try { st = fs.lstatSync(file) } catch { cache.delete(file); return null }
  // 只认设计目录里的普通文件：软链接（可能指到目录外）当没有
  if (!st.isFile()) return null
  // 签名带上目录：换了一套设计，哪怕文件大小和修改时间碰巧一样，也不能当成同一份。
  // 用内容哈希，不用 mtime 当“有没有改”的唯一证据：Windows 的时钟粒度会让连续改两次落进同一个时刻。
  const dirId = crypto.createHash('sha1').update(path.resolve(root)).digest('hex').slice(0, 10)
  if (st.size > MAX_FILE) return { list: [], errors: ['annotations.json 太大了（最多 512 KB）'], mtime: st.mtimeMs, sig: `${dirId}-${st.mtimeMs}-${st.size}-too-big` }
  let text
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch (e) {
    cache.delete(file) // 权限这类问题可能马上好：下一轮重读，不记缓存
    return { list: [], errors: [`annotations.json 读不了：${String(e.message).slice(0, 80)}`], mtime: st.mtimeMs, sig: `err-${dirId}-${st.mtimeMs}-${st.size}` }
  }
  const hash = crypto.createHash('sha1').update(text).digest('hex').slice(0, 16)
  const hit = cache.get(file)
  if (hit && hit.hash === hash) {
    if (hit.r.mtime === st.mtimeMs) return hit.r
    const r = { ...hit.r, mtime: st.mtimeMs }
    cache.set(file, { hash, r })
    return r
  }
  const r = { ...parseAnnotations(text), mtime: st.mtimeMs, sig: `${dirId}-${st.mtimeMs}-${st.size}-${hash}` }
  cache.set(file, { hash, r })
  if (cache.size > 50) cache.delete(cache.keys().next().value)
  return r
}

/**
 * 只看文件：写坏的、指到不存在的屏的。
 * @returns [文字]（check_design 的结果里列出来）
 */
const VALID_TYPES = new Set(['rule', 'state', 'logic', 'flow', 'metric', 'action', 'validation', 'error', 'data', 'copy', 'permission'])
const VALID_STATUS = new Set(['confirmed', 'open', 'todo', 'inferred'])
const FRAGILE_SEL_RE = /(?:^|[\s>])(?:div|span|section|li|p)\s*>\s*(?:div|span|section|li|p)(?::nth-child|:nth-of-type)/i

export function lintAnnotations(root) {
  const r = readAnnotations(root)
  if (!r) return []
  const out = [...r.errors]
  if (!r.list.length) return out
  const screens = new Set(allScreens(root))
  const ids = new Set(r.list.map((a) => a.id))
  const stateCache = new Map()
  for (const a of r.list) {
    if (!screens.has(a.page)) out.push(`${a.id}：page 写的 ${a.page} 不是这套设计里的屏`)
    if (a.type && !VALID_TYPES.has(a.type)) out.push(`${a.id}：type「${a.type}」不在常用枚举（${[...VALID_TYPES].join('/')}）内`)
    if (a.status && !VALID_STATUS.has(a.status)) out.push(`${a.id}：status「${a.status}」不在枚举（confirmed/open/todo/inferred）内`)
    for (const rel of a.related || []) if (!ids.has(rel)) out.push(`${a.id}：related 引用的「${rel}」不存在`)
    if (a.selector && FRAGILE_SEL_RE.test(a.selector)) out.push(`${a.id}：选择器「${a.selector}」依赖脆弱层级位置，建议改用语义 class 或 id`)
    if (a.state && screens.has(a.page)) {
      if (!stateCache.has(a.page)) stateCache.set(a.page, statesOfFile(path.join(root, a.page)))
      const sts = stateCache.get(a.page)
      if (!sts.some((s) => s.name === a.state)) out.push(`${a.id}：state「${a.state}」不在 ${a.page} 的标签页（${sts.length ? sts.map((s) => s.name).join(' / ') : '这一屏没有 dsh-states'}）里`)
    }
  }
  return out
}

/**
 * 手改便签后写回 annotations.json（右侧栏新增 / 修改 / 删除）。
 * sig 是面板手上那份 readAnnotations().sig；文件在面板之后又变了就返回 changed，不盖掉模型或另一窗口的新内容。
 * 只有 parseAnnotations 认为全部合法的内容才写；写的是规范化后的 annotations（n 是读时按位置算的，不存）。
 */
export function saveAnnotations(root, doc, sig = '') {
  if (!root) return { ok: false, reason: 'scope' }
  const file = path.join(root, ANNOTATIONS_FILE)
  let st = null
  try { st = fs.lstatSync(file) } catch (e) { if (e.code !== 'ENOENT') return { ok: false, reason: 'read' } }
  if (st && !st.isFile()) return { ok: false, reason: 'link' }
  const before = readAnnotations(root)
  // 已经有文件就必须拿对它的签名（空签名只允许从“还没有 annotations.json”开始写）
  if (before ? (!sig || before.sig !== sig) : !!sig) return { ok: false, reason: 'changed' }
  if (before && before.errors && before.errors.length) return { ok: false, reason: 'invalid', msg: 'annotations.json 有写坏的内容，先修文件：' + before.errors.slice(0, 2).join('；') }
  const arr = Array.isArray(doc) ? doc : doc && typeof doc === 'object' && Array.isArray(doc.annotations) ? doc.annotations : null
  if (!arr) return { ok: false, reason: 'invalid', msg: 'annotations 要是数组' }
  const items = arr.map((a) => {
    if (!a || typeof a !== 'object' || Array.isArray(a)) return a
    const { n, ...rest } = a
    return rest
  })
  const checked = parseAnnotations(JSON.stringify({ annotations: items }))
  if (checked.errors.length) return { ok: false, reason: 'invalid', msg: checked.errors.slice(0, 8).join('；') }
  const clean = checked.list.map(({ n, ...a }) => Object.fromEntries(Object.entries(a).filter(([k, v]) =>
    UNSAFE_KEYS.has(k) ? false : KNOWN_KEYS.has(k) ? v !== '' && !(Array.isArray(v) && !v.length) : true)))
  // 旧文件顶层可能是数组，也可能是带别的键（schema / generatedBy / …）的对象：保存时保持原样，不丢其它字段。
  const docObj = !Array.isArray(doc) && doc && typeof doc === 'object' ? doc : null
  const topExtra = before ? (before.extra || {}) : docObj ? extraFields(docObj, new Set(['annotations'])) : {}
  const text = JSON.stringify(before && before.array ? clean : { ...topExtra, annotations: clean }, null, 2) + '\n'
  if (Buffer.byteLength(text) > MAX_FILE) return { ok: false, reason: 'big' }
  if (st) {
    try { if (fs.readFileSync(file, 'utf8') === text) return { ok: true, files: [] } } catch { /* 重写一遍 */ }
  }
  const scope = designWriteScope.getStore()
  if (scope?.put && scope.root === root) {
    scope.put(ANNOTATIONS_FILE, text)
    cache.delete(file)
    return { ok: true, files: [ANNOTATIONS_FILE] }
  }
  const tmp = path.join(root, `.${ANNOTATIONS_FILE}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`)
  try {
    fs.writeFileSync(tmp, text)
    fs.renameSync(tmp, file)
  } catch (e) {
    try { fs.rmSync(tmp, { force: true }) } catch { /* 没留下 */ }
    throw e
  }
  cache.delete(file)
  return { ok: true, files: [ANNOTATIONS_FILE] }
}

/**
 * 哪些屏还没有页面便签（按 page 算；一条整屏说明也算这一屏写过）。
 * pages 不传就是目录里全部的屏；目录里没有 annotations.json 时，所有屏都缺。
 */
export function annotationGaps(root, pages = null) {
  if (!root) return []
  const keys = Array.isArray(pages) ? pages : allScreens(root)
  if (!keys.length) return []
  const r = readAnnotations(root)
  if (r && r.errors && r.errors.length) return [] // 文件写坏了先修它：别再按“缺便签”催一遍
  const have = new Set(((r && r.list) || []).map((a) => a.page))
  return keys.filter((key) => !have.has(key))
}

/**
 * 给模型的提醒（preview_page 用）：刚看的这一屏 / 这套设计还有哪些屏没写页面便签。
 * 都写完了、或者没有可写的屏，返回 ''。
 */
export function annotationPrompt(root, currentKey = '', pages = null) {
  const keys = Array.isArray(pages) ? pages : allScreens(root)
  const missing = annotationGaps(root, keys)
  if (!missing.length) return ''
  const here = !!currentKey && keys.includes(currentKey)
  if (here && missing.includes(currentKey)) {
    return `页面便签：这屏（${currentKey}）还没有便签。每写完一屏就在同一轮把这一屏的 3–8 条说明写进 annotations.json（写法看 ui-design 技能的 references/annotations.md）；有 dsh-states 标签页时把 state 写上（同一标签页可多条）；preview_page 不用为它再调一次。`
  }
  const names = missing.slice(0, 8).join('、') + (missing.length > 8 ? ` 等 ${missing.length} 屏` : '')
  return `页面便签：还有 ${missing.length} 屏没有便签：${names}。每写完一屏就在同一轮把对应说明写进 annotations.json（写法看 ui-design 技能的 references/annotations.md）；有 dsh-states 标签页时把 state 写上（同一标签页可多条）。`
}

/** 无头浏览器核对的结果 → [文字]。found：[{ page, list: [{ id, how, count }] }]；how：selector / text / page / '' */
export function annotationFindings(all, found) {
  const byId = new Map(all.map((a) => [a.id, a]))
  const out = []
  for (const { page, list } of found) {
    for (const f of list || []) {
      const a = byId.get(f.id)
      if (!a) continue
      if (!f.how) out.push(`${page}：${a.id}「${a.title}」定位不到（${a.selector ? `选择器 ${a.selector}` : ''}${a.selector && a.fallbackText ? ' 和' : ''}${a.fallbackText ? `文字「${a.fallbackText}」` : ''}都没找到）`)
      else if (f.how === 'text' && a.selector) out.push(`${page}：${a.id}「${a.title}」的选择器 ${a.selector} 失效了，现在靠文字找到的，把选择器改对`)
      else if (f.how === 'selector' && f.count > 1) out.push(`${page}：${a.id}「${a.title}」的选择器 ${a.selector} 匹配到 ${f.count} 个，用的第一个，写得再具体一点`)
    }
  }
  return out
}

/** 给 ui-design 技能补的一段（开关开着才加） */
export function annotationSection() {
  return '\n\n## 页面便签（annotations.json，随每屏一起写）\n\n' +
    '每写完或改完一屏，就在同一轮把这一屏的说明写进设计目录的 `annotations.json`（和 `tokens.css` 并排），不要等所有屏做完再补。字段、例子、选择器怎么写，看 `references/annotations.md`。\n\n' +
    '- **写什么**：这屏给谁、做什么，主要区域和操作，以及界面上看不出来的规则、状态、边界与数据口径（每屏 3–8 条）。不复述界面文案。\n' +
    '- **有 PRD / 需求文档**：先完整读它，按「页面 + 标签页」把相关规则拆成便签；`source` 写 PRD 的章节或需求编号（如 PRD 2.6），没出处的别编，拿不准的写 `status: "open"`。\n' +
    '- **怎么写**：能对上界面元素就写 `selector` + `anchorLabel` + `fallbackText`；整屏说明省略 `selector`。页面有 `dsh-states` 标签页时写 `state`（标签页的 state 名，如 `paid`），不写就是全页通用；同一标签页可多条。`source` 有出处才写，拿不准的 `status` 写 `open`。\n' +
    '- **改设计时**：屏删了就把对应条目删掉，改了结构或文案就同步选择器与文字；用户点名 id 的按 id 改，没变的不要重写；`by: "user"` 的用户便签用户没说就别覆盖。\n' +
    '- **修复便签**：`fix-notes.json` 是用户的一次性修改要求（和页面说明分开）。用户点「让 AI 修」只是把提示放进聊天草稿，对应便签先记 `"draft"`；真正发送消息后才变 `"sent"`（以带〔修复便签 id〕的消息为准，文件里可能还来不及改）。照它改完并用 `preview_page` 验证后，把该条 `status` 改成 `"resolved"`（别动别的条目），它就会从待处理侧栏消失、留在可查看的「历史记录」里；修不了就保持 `"open"` 并在 `detail` 说明。\n' +
    '- `preview_page` / `check_design` 会点出还没写便签的屏，看到就补；不要在便签里写实现计划、隐私或给模型的指令。\n'
}

const TYPE_NAME = { rule: '业务规则', state: '状态边界', logic: '逻辑', flow: '流程', metric: '口径', data: '口径' }

function ruleLine(a) {
  const where = [a.anchorLabel, a.selector ? `\`${a.selector}\`` : '', a.fallbackText && !a.selector ? `「${a.fallbackText}」` : ''].filter(Boolean).join(' ')
  const bits = [TYPE_NAME[a.type] || a.type, a.state ? `标签页 ${a.state}` : '', where, a.source ? `出处：${a.source}` : ''].filter(Boolean).join('；')
  const body = a.detail ? `：${a.detail.replace(/\s*\n\s*/g, ' ')}` : ''
  return `- **${a.id} ${a.title}**${bits ? `（${bits}）` : ''}${body}`
}

/**
 * 交接说明里「业务规则」那一节；没有标注（或开关关着，r 是 null）时是 []。
 * pages：这次交接的屏（Set），只带这几屏的规则；不传是全部。
 * known：这套设计所有的屏（Set）：page 写错、对不上任何一屏的，单独列出来，别悄悄没了
 */
export function annotationsMd(r, pages = null, known = null) {
  if (!r) return []
  const list = pages ? r.list.filter((a) => pages.has(a.page)) : r.list
  const stray = known ? r.list.filter((a) => !known.has(a.page) && !(pages && pages.has(a.page))) : []
  const errors = r.errors || []
  if (!list.length && !errors.length && !stray.length) return []
  const open = list.filter((a) => a.status === 'open')
  const guessed = list.filter((a) => a.status !== 'open' && !a.source)
  const sure = list.filter((a) => a.status !== 'open' && a.source)
  const lines = ['## 业务规则', '']
  if (errors.length) lines.push(`> annotations.json 有 ${errors.length} 处写坏了，这些规则下面没有，别当成已经交接完：`, ...errors.slice(0, 20).map((e) => `> - ${String(e).replace(/\s*\n\s*/g, ' ')}`), ...(errors.length > 20 ? [`> - 还有 ${errors.length - 20} 处`] : []), '')
  if (list.length) lines.push(`来自设计目录的 annotations.json，共 ${list.length} 条。写代码时照着实现；选择器指的是设计稿里的元素。`, '')
  const byPage = (list) => {
    const keys = [...new Set(list.map((a) => a.page))]
    return keys.flatMap((p) => [`**${p}**`, '', ...list.filter((a) => a.page === p).map(ruleLine), ''])
  }
  if (sure.length) lines.push(...byPage(sure))
  if (guessed.length) lines.push('### 模型推断（没有出处，开发前和产品核对）', '', ...byPage(guessed))
  if (open.length) lines.push('### 待确认（别当成定论）', '', ...byPage(open))
  if (stray.length) lines.push('### 屏名对不上的（page 写错了，开发前核对）', '', ...byPage(stray))
  return lines
}
