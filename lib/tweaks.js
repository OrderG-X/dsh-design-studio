/**
 * 专属调节滑块：模型按这套设计挑几个最值得试的维度（留白、圆角、主色、卡片排法……），写进设计目录的 tweaks.json。
 * 右侧栏把它们列成滑块 / 取色 / 几选一，拖的时候所有屏一起变（只在页面上改 CSS 变量和 <html> 上的属性，不动文件）；
 * 定下来再写回文件：CSS 变量改样式里 :root 上的默认值（tokens.css 优先），属性写到每屏的 <html> 上，tweaks.json 的 value 跟着改。
 *
 * tweaks.json（也可以直接是数组）：
 *   { "tweaks": [
 *       { "id": "density", "label": "留白", "var": "--density", "min": 0.8, "max": 1.4, "step": 0.05, "value": 1 },
 *       { "id": "radius", "label": "圆角", "var": "--radius-md", "min": 0, "max": 28, "unit": "px", "value": 12 },
 *       { "id": "brand", "label": "主色", "var": "--color-primary", "type": "color", "value": "#c26a32" },
 *       { "id": "layout", "label": "商品排法", "attr": "data-layout", "options": [{ "label": "两列", "value": "grid" }, { "label": "大图", "value": "list" }], "value": "grid" }
 *   ] }
 *   var + min / max → 滑块；var + type: color → 取色；options（var 或 attr）→ 几选一。attr 只认 data-*。
 */

import fs from 'node:fs'
import path from 'node:path'
import { allScreens } from './core.js'
import { designText } from './design-transactions.js'
import { collect, designWriteScope } from './history.js'
import { parseColor, hexOf } from './system.js'
import { FONT_DIR, fontBlockIds, fontPrefix, firstFamily, libFontOf, libIdsNamed, stripFontBlock, syncFontBlock } from './fonts.js'

export const TWEAKS_FILE = 'tweaks.json'
export const MAX_TWEAKS = 8
const VAR_NAME = /^--[A-Za-z0-9_-]{1,60}$/
const ATTR_NAME = /^data-[a-z0-9-]{1,40}$/
const MAX_FILE = 512 * 1024

/** 小数位数（1e-7 这种写法也认） */
const decimals = (n) => {
  const s = String(n)
  const e = /e-(\d+)$/.exec(s)
  return e ? Number(e[1]) : (s.split('.')[1] || '').length
}

/** 夹进 [min, max]，再从 min 起按步长取整（和 <input type=range> 一样；最后一格不够一步就退一格） */
const quantize = (v, min, max, step) => {
  const x = Math.max(min, Math.min(max, v))
  let q = min + Math.round((x - min) / step) * step
  if (q > max + step * 1e-9) q -= step
  return Number(Math.max(min, q).toFixed(Math.min(6, Math.max(decimals(step), decimals(min)))))
}

/** 括号、方括号成对（不成对的值写进去会把后面的样式吞掉） */
const balanced = (s) => {
  const st = []
  for (const ch of s) {
    if (ch === '(') st.push(')')
    else if (ch === '[') st.push(']')
    else if ((ch === ')' || ch === ']') && st.pop() !== ch) return false
  }
  return !st.length
}

/** 滑块的数：±1000000 以内、最多 6 位小数（再细写回时也分不出来） */
const fine = (n) => Number.isFinite(n) && Math.abs(n) <= 1e6 && decimals(n) <= 6

/** 几选一的选项：[{ label, value }] / ["a", "b"] / { "两列": "grid" } → [{ label, value }] */
function optionsOf(o) {
  const list = Array.isArray(o) ? o.map((x) => (x && typeof x === 'object' ? { label: x.label, value: x.value } : { label: x, value: x }))
    : o && typeof o === 'object' ? Object.entries(o).map(([label, value]) => ({ label, value })) : []
  return list
    // 值会原样写进 CSS / HTML：引号、分号、花括号、注释、反斜杠、!、$ 都不收，圆括号方括号要成对
    .filter((x) => x.value != null && String(x.value).length <= 60 && /^[^<>"'`;{}\\*!$&]*$/.test(String(x.value)) && balanced(String(x.value)) && String(x.value).trim() !== '')
    .map((x) => ({ label: String(x.label == null ? x.value : x.label).slice(0, 12), value: String(x.value) }))
    .slice(0, 6)
}

/**
 * tweaks.json 的内容 → { list, errors }。
 * list：[{ id, i, label, note, kind: 'range' | 'color' | 'choice', var?, attr?, min, max, step, unit, options, value }]（i 是在原数组里第几个，写回时用）
 */
export function parseTweaks(text) {
  return parseTweakDocument(text).result
}

function parseTweakDocument(text) {
  let raw
  try { raw = JSON.parse(String(text || '')) } catch (e) { return { result: { list: [], errors: [`tweaks.json 不是合法的 JSON：${String(e.message).slice(0, 80)}`] } } }
  const arr = Array.isArray(raw) ? raw : raw && Array.isArray(raw.tweaks) ? raw.tweaks : null
  if (!arr) return { result: { list: [], errors: ['tweaks.json 里要有 "tweaks": [ … ]'] } }
  const list = []
  const errors = []
  const ids = new Set()
  let over = false
  arr.forEach((x, i) => {
    if (list.length >= MAX_TWEAKS) { if (!over) errors.push(`最多 ${MAX_TWEAKS} 个滑块，后面的没显示`); over = true; return }
    if (!x || typeof x !== 'object') { errors.push(`第 ${i + 1} 个不是对象`); return }
    const v = typeof x.var === 'string' && VAR_NAME.test(x.var) ? x.var : ''
    const a = typeof x.attr === 'string' && ATTR_NAME.test(x.attr.toLowerCase()) ? x.attr.toLowerCase() : ''
    const label = String(x.label || x.name || x.id || v || a || '').slice(0, 16)
    if (!v && !a) { errors.push(`「${label || i + 1}」要写 var（CSS 变量，如 --density）或 attr（data- 开头的属性，如 data-layout）`); return }
    let id = typeof x.id === 'string' && /^[\w-]{1,32}$/.test(x.id) ? x.id : (v || a).replace(/^--|^data-/, '')
    while (ids.has(id)) id += '-2'
    ids.add(id)
    const k = { id, i, label, note: typeof x.note === 'string' ? x.note.slice(0, 40) : '' }
    if (v) k.var = v
    else k.attr = a
    const opts = optionsOf(x.options)
    if (opts.length >= 2) {
      k.kind = 'choice'
      k.options = opts
      const cur = x.value == null ? opts[0].value : String(x.value)
      k.value = opts.some((o) => o.value === cur) ? cur : opts[0].value
    } else if (a) {
      errors.push(`「${label}」用 attr 时要给 options（至少两个选项）`)
      return
    } else if (x.type === 'color') {
      const c = parseColor(x.value)
      k.kind = 'color'
      k.value = c ? hexOf(c) : '#000000'
    } else {
      const min = Number(x.min), max = Number(x.max)
      if (!Number.isFinite(min) || !Number.isFinite(max) || min >= max) { errors.push(`「${label}」是滑块，要给 min、max（min 比 max 小）`); return }
      if (!fine(min) || !fine(max)) { errors.push(`「${label}」的 min、max 要在 ±1000000 以内，最多 6 位小数`); return }
      // 没写步长：范围大（像素、度数）一格 1，小的（倍数）分 100 格
      // 步长：要是有限的正数，而且一共不超过 1000 格（太细的按 100 格算）
      const given = Number(x.step)
      const step = fine(given) && given > 0 && (max - min) / given <= 1000 ? given
        : max - min >= 20 ? 1 : Number(((max - min) / 100).toPrecision(1))
      if (!(step > 0) || !fine(step)) { errors.push(`「${label}」的范围太小，分不出格`); return }
      k.kind = 'range'
      k.min = min
      k.max = max
      k.step = step
      k.unit = typeof x.unit === 'string' && /^[a-z%]{0,4}$/i.test(x.unit) ? x.unit : ''
      const val = Number.isFinite(Number(x.value)) ? Number(x.value) : min
      k.value = quantize(val, min, max, step)
    }
    list.push(k)
  })
  return { raw, result: { list, errors } }
}

/** 一个滑块的值规整一下（越界、不在选项里的给 null） */
export function normValue(k, v) {
  if (k.kind === 'range') {
    const n = Number(v)
    return Number.isFinite(n) ? quantize(n, k.min, k.max, k.step) : null
  }
  if (k.kind === 'color') { const c = parseColor(v); return c ? hexOf(c) : null }
  return k.options.some((o) => o.value === String(v)) ? String(v) : null
}

/** 写进 CSS 的值：滑块带单位 */
export const cssValue = (k, v) => (k.kind === 'range' ? `${v}${k.unit}` : String(v))

/** 给人看的值：滑块带单位，几选一写选项名 */
export const shownValue = (k, v) => (k.kind === 'choice' ? (k.options.find((o) => o.value === String(v)) || { label: v }).label : cssValue(k, v))

const cache = new Map() // 文件 → { sig, r }

/** 设计目录里的 tweaks.json → { list, errors }；没有这个文件给 null（按修改时间缓存） */
export function readTweaks(root) {
  return loadTweakDocument(root, false)?.result || null
}

function loadTweakDocument(root, editing) {
  if (!root) return null
  const file = path.join(root, TWEAKS_FILE)
  let st
  try { st = fs.lstatSync(file) } catch { cache.delete(file); return null }
  // 只认设计目录里的普通文件：软链接（可能指到目录外）当没有
  if (!st.isFile()) { cache.delete(file); return null }
  const hit = cache.get(file)
  const sig = `${st.mtimeMs}:${st.size}:${st.ctimeMs}:${st.ino}`
  if (!editing && hit?.sig === sig) return { result: hit.r }
  let doc
  try {
    // The transaction's read captures the hash of the same bytes that supply both
    // the editable JSON and the normalized slider values. Never plan from the cache.
    doc = st.size > MAX_FILE ? { result: { list: [], errors: ['tweaks.json 太大了'] } } : parseTweakDocument(editableText(root, TWEAKS_FILE))
  } catch (e) {
    if (editing || e.code !== 'encoding') throw e
    doc = { result: { list: [], errors: [e.message] } }
  }
  if (editing) return doc
  cache.delete(file)
  cache.set(file, { sig, r: doc.result })
  if (cache.size > 200) cache.delete(cache.keys().next().value)
  return doc
}

// ── 写回 ──────────────────────────────────────────────────────────────────

const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const blank = (m) => m.replace(/[^\n]/g, ' ')
/**
 * 注释换成等长的空格、字符串和 url(…) 换成等长的 _（下标不变，换行留着）：找声明时不会找到这些里面去，
 * 里面的分号、括号也不会把声明切断
 */
const fill = (m) => m.replace(/[^\n]/g, '_')
// 一遍从左往右认：先碰到哪个算哪个（字符串里的 /* 不是注释，注释里的引号也不是字符串）；
// 字符串、url(…) 换成非空白：它们是值的一部分，不能被当成空白吃掉
const mask = (css) => css.replace(/\/\*[\s\S]*?\*\/|"(?:[^"\\\n]|\\[\s\S])*"|'(?:[^'\\\n]|\\[\s\S])*'|\burl\(\s*[^)'"\s][^)]*\)/gi, (m) => (m.startsWith('/*') ? blank(m) : fill(m)))
/** HTML 里的注释、<script> / <noscript> / <style> 的内容换成等长空格：找 <html> 或生效样式时不会找到这些里面去 */
const maskHtml = (html, keepStyle = false) => html.replace(/<!--[\s\S]*?-->/g, blank)
  .replace(keepStyle ? /<(script|noscript)\b[^>]*>[\s\S]*?<\/\1\s*>/gi : /<(script|style|noscript)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, blank)

/** 下标 i 在哪个规则块里：{ selector, depth }（depth 1 = 顶层规则，@media 里面的是 2） */
function blockAt(css, i) {
  const stack = []
  let start = 0
  for (let j = 0; j < i; j++) {
    const ch = css[j]
    if (ch === '{') { stack.push(css.slice(start, j).trim()); start = j + 1 } else if (ch === '}') { stack.pop(); start = j + 1 } else if (ch === ';') start = j + 1
  }
  return stack.length ? { selector: stack[stack.length - 1], depth: stack.length } : null
}

const ROOTISH = /(^|,)\s*(:root|html)\s*(,|$)/i

/**
 * 样式文本里 :root / html 上的 name 声明换成 value（只换值，!important、注释、别的声明都不动）。没找到给 null
 * nested 为假：顶层的全改（同一个变量写了几遍时生效的是最后一处，只改第一处等于没改）；
 * nested 为真：只改 @media 等里面的第一处（整个设计目录都没有顶层声明时才用）
 */
export function setVarDecl(css, name, value, nested = false, keepAlias = false) {
  const m0 = mask(css)
  // 只认一条声明的开头（前面是 { ; } 加空白）：--other--r、别的变量值里的「--r:」都不算；值到 ; } ! 为止
  const re = new RegExp(`(?<=[{};]\\s*)(${escRe(name)}\\s*:\\s*)([^;{}!]*?)(\\s*(?:;|}|!))`, 'g')
  const hits = []
  for (const m of m0.matchAll(re)) {
    const b = blockAt(m0, m.index)
    if (!b || !ROOTISH.test(b.selector) || (b.depth === 1) === nested) continue
    if (keepAlias && /var\(/i.test(m[2])) continue // 试穿：引用了别的变量的（var(--brand)、0 2px 8px var(--c)）是有意的关系，不改成定值
    if (keepAlias && !b.selector.split(',').every((x) => /^\s*(:root|html)\s*$/i.test(x))) continue // 试穿：和别的选择器写在一起的（html, .checkout）是那块区域单独的配色，不动
    hits.push(m)
    if (nested) break
  }
  if (!hits.length) return null
  let out = css
  for (const m of hits.reverse()) {
    const at = m.index + m[1].length
    out = out.slice(0, at) + value + out.slice(at + m[2].length)
  }
  return out
}

/** HTML 里 <style> 块中的 :root 声明（规则同 setVarDecl；注释、脚本里的不算） */
export function setVarInHtml(html, name, value, nested = false) {
  const re = /(<style\b(?:[^>"']|"[^"]*"|'[^']*')*>)([\s\S]*?)(<\/style\s*>)/gi // 属性值里的 > 不算结束（media=\"(width >= 900px)\"）
  const m0 = maskHtml(html, true)
  let out = html
  let hit = false
  for (const m of [...m0.matchAll(re)].reverse()) {
    const at = m.index + m[1].length
    const r = setVarDecl(html.slice(at, at + m[2].length), name, value, nested)
    if (r === null) continue
    out = out.slice(0, at) + r + out.slice(at + m[2].length)
    hit = true
    if (nested) break
  }
  return hit ? out : null
}

/** <html> 开头标签上设属性（有就改，没有就加；注释、脚本里的 <html> 不算） */
export function setHtmlAttr(html, attr, value) {
  const m = /<html\b(?:"[^"]*"|'[^']*'|[^'">])*>/i.exec(maskHtml(html))
  if (!m) return null
  const tag = html.slice(m.index, m.index + m[0].length)
  const val = String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')
  const put = ` ${attr}="${val}"`
  // 一个个属性往后读（引号里的不算），找到同名的就换掉它那一段；没有就加在最后
  const ATTR = /\s*([^\s"'>/=]+)(\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?/y
  for (let i = 5; i < tag.length;) {
    ATTR.lastIndex = i
    const a = ATTR.exec(tag)
    if (!a) { i++; continue }
    if (a[1].toLowerCase() === attr.toLowerCase()) {
      const next = tag.slice(0, a.index) + put + tag.slice(a.index + a[0].length)
      return html.slice(0, m.index) + next + html.slice(m.index + tag.length)
    }
    i = a.index + a[0].length
  }
  const end = /\s*\/?>$/.exec(tag)
  const next = tag.slice(0, end.index) + put + tag.slice(end.index).trimStart()
  return html.slice(0, m.index) + next + html.slice(m.index + tag.length)
}

/** 设计目录第一层的这个文件是不是自己的：普通文件、不是软链接、真实位置在目录里 */
function ownFile(root, realRoot, rel) {
  const p = path.join(root, rel)
  try {
    if (!fs.lstatSync(p).isFile()) return false
    return path.dirname(fs.realpathSync(p)) === realRoot
  } catch { return false }
}

/** 设计目录里能放 CSS 变量默认值的文件：tokens.css 在前，再是别的 .css，最后是每屏 HTML 里的 <style>（软链接、指到外面的不算） */
function cssFiles(root, realRoot = '') {
  if (!realRoot) { try { realRoot = fs.realpathSync(root) } catch { return [] } }
  let names = []
  try { names = fs.readdirSync(root) } catch { return [] }
  const css = names.filter((n) => /\.css$/i.test(n) && !n.startsWith('.')).sort((a, b) => (a === 'tokens.css' ? -1 : b === 'tokens.css' ? 1 : a.localeCompare(b)))
  return [...css, ...allScreens(root)].filter((rel) => ownFile(root, realRoot, rel))
}

/**
 * 试穿风格（2.0）只写进页面真正用的那几份公共样式表：相对路径（可以在子目录里），.css、设计目录里自己的普通文件（不跟软链接）。
 * 别的屏自己 <style> 里的同名变量、别的样式表都不动。不合格的丢掉
 */
export function onlyCss(root, realRoot, list, max = 8) {
  if (!Array.isArray(list)) return null
  const out = []
  for (const x of list.slice(0, max)) {
    const rel = String(x || '').replace(/\\/g, '/').replace(/^\/+/, '')
    if (!rel || !/\.css$/i.test(rel) || rel.split('/').some((p) => !p || p === '.' || p === '..' || p.startsWith('.'))) continue
    const abs = path.join(root, rel)
    try {
      if (!fs.lstatSync(abs).isFile()) continue
      const real = fs.realpathSync(abs)
      if (!real.startsWith(realRoot + path.sep)) continue
      // 路上的每一层也不能是软链接（realpath 已经在里面，再看一眼文件自己不是链接就够了）
    } catch { continue }
    if (!out.includes(rel)) out.push(rel)
  }
  return out
}

/** 外观面板里直接改的设计变量：{ '--名字': 值 } → [[名字, 值]]（名字、值都要老实：值里不能有 ; { } < 换行） */
export function cleanVars(vars) {
  if (!vars || typeof vars !== 'object' || Array.isArray(vars)) return []
  const out = []
  for (const [name, v] of Object.entries(vars)) {
    const value = String(v == null ? '' : v).trim()
    if (!/^--[A-Za-z0-9_-]{1,60}$/.test(name) || !value || value.length > 200 || /[;{}<>\n\r\\]/.test(value)) continue
    out.push([name, value])
    if (out.length >= 60) break
  }
  return out
}

// Read the staged bytes when a directory edit combines token and font changes.
function editableText(root, rel, findVariable = '') {
  const scope = designWriteScope.getStore()
  const bytes = scope?.read && scope.root === root ? scope.read(rel) : fs.readFileSync(path.join(root, rel))
  try { return designText(bytes ?? Buffer.alloc(0), rel) }
  catch (e) {
    if (e.code !== 'encoding' || !findVariable) throw e
    // A global token search also visits unrelated pages. Inspect only; legacy bytes
    // never become a write source. CSS variable names use ASCII in all supported inputs.
    const wide = Buffer.from(findVariable, 'utf16le')
    if (!bytes.includes(findVariable) && !bytes.includes(wide) && !bytes.includes(wide.swap16())) return ''
    throw e
  }
}

/**
 * 写回：values = { id: 值 }（调节滑块），vars = { '--名字': 值 }（外观面板里直接改的设计变量）。
 * CSS 变量改样式里的默认值，属性写到每屏的 <html> 上，tweaks.json 的 value 跟着改。
 * @returns { ok, changed: [{ id, label, from, to }], files: [相对路径], missed: [{ id, label }] }（missed：样式里找不到这个变量的默认值）
 */
export function applyTweaks(root, values, vars, opts = {}) {
  try { return writeTweaks(root, values, vars, opts) }
  catch (e) {
    if (e.code === 'encoding') return { ok: false, reason: e.code, error: e.message }
    throw e
  }
}

function writeTweaks(root, values, vars, opts) {
  const document = loadTweakDocument(root, true)
  const r0 = document?.result
  const hasTw = !!(r0 && r0.list.length && values && Object.keys(values).length)
  const varList = cleanVars(vars)
  if (!hasTw && !varList.length) return { ok: false, reason: 'no-tweaks' }
  let realRoot
  try { realRoot = fs.realpathSync(root) } catch { return { ok: false, reason: 'no-tweaks' } }
  // tweaks.json 是软链接（指到别处）就不写：写回只改设计目录自己的文件
  const twOwn = !!(r0 && r0.list.length) && ownFile(root, realRoot, TWEAKS_FILE)
  if (hasTw && !twOwn) return { ok: false, reason: 'no-tweaks' }
  const raw = twOwn ? document.raw : null
  const arr = raw ? (Array.isArray(raw) ? raw : raw.tweaks) : []
  const texts = new Map()
  const read = (rel, findVariable) => (texts.has(rel) ? texts.get(rel) : editableText(root, rel, findVariable))
  // opts.where：试穿风格 { 变量: 页面上它生效的那条声明所在的公共样式表 }——每个变量只写自己那份，
  // 别的样式表里的同名声明（别的屏用的）、引用别的变量的声明都不动；没给就照旧全找
  let where = null
  if (opts.where && typeof opts.where === 'object' && !Array.isArray(opts.where)) {
    // 只写进得了版本记录的（和存版本用同一份清单：层数、跳过的目录、软链接目录、文件太多都一样算）：写了就得撤得回
    const kept = collect(root) || {}
    const ok = new Set((onlyCss(root, realRoot, [...new Set(Object.values(opts.where).map(String))]) || []).filter((r) => Object.hasOwn(kept, r)))
    where = new Map()
    for (const [name, rel] of Object.entries(opts.where)) {
      const r = String(rel || '').replace(/\\/g, '/').replace(/^\/+/, '')
      if (ok.has(r)) where.set(name, r)
    }
  }
  const files = (name) => (where ? (where.has(name) ? [where.get(name)] : []) : cssFiles(root, realRoot))
  const changed = []
  const missed = []
  // 先把所有文件里顶层的声明都改掉（哪份样式后加载就是哪份生效，全改才稳）；一处都没有再退到 @media 里的第一处
  const writeVar = (name, value) => {
    for (const nested of where ? [false] : [false, true]) {
      let done = false
      for (const rel of files(name)) {
        let t
        try { t = read(rel, where ? '' : name) } catch (e) { if (e.code === 'encoding') throw e; continue }
        const next = /\.html?$/i.test(rel) ? setVarInHtml(t, name, value, nested) : setVarDecl(t, name, value, nested, !!where)
        if (next === null) continue
        texts.set(rel, next)
        done = true
        if (nested) break
      }
      if (done) return true
    }
    return false
  }
  for (const k of hasTw ? r0.list : []) {
    if (!Object.hasOwn(values, k.id)) continue
    const v = normValue(k, values[k.id])
    if (v == null || v === k.value) continue
    if (k.var) {
      if (!writeVar(k.var, cssValue(k, v))) { missed.push({ id: k.id, label: k.label }); continue }
    } else {
      for (const rel of allScreens(root)) {
        if (!ownFile(root, realRoot, rel)) continue
        const next = setHtmlAttr(read(rel), k.attr, v)
        if (next !== null) texts.set(rel, next)
      }
    }
    if (arr[k.i] && typeof arr[k.i] === 'object') arr[k.i].value = k.kind === 'range' ? v : String(v)
    changed.push({ id: k.id, label: k.label, from: shownValue(k, k.value), to: shownValue(k, v) })
  }
  let twChanged = changed.length
  for (const [name, value] of varList) {
    if (!writeVar(name, value)) { missed.push({ id: name, label: name }); continue }
    changed.push({ id: name, label: name, from: '', to: value })
    // 有颜色滑块管着这个变量：tweaks.json 里它的值跟着改，滑块和文件对得上（不然滑块还显示旧颜色）
    if (raw) for (const k of r0.list) {
      if (k.var !== name || k.kind !== 'color' || !arr[k.i] || typeof arr[k.i] !== 'object') continue
      const v = normValue(k, value)
      if (v == null || v === normValue(k, arr[k.i].value)) continue // 和这次已经改过的比（同一次保存里滑块也动了这个变量）
      arr[k.i].value = v
      twChanged++
    }
  }
  if (!changed.length) return { ok: true, changed, files: [], missed }
  if (twChanged) texts.set(TWEAKS_FILE, JSON.stringify(raw, null, 2) + '\n')
  const scope = designWriteScope.getStore()
  if (scope && (scope.root !== root || !scope.verify([...texts.keys()]))) return { ok: false, reason: 'backup' }
  if (texts.size) opts.beforeWrite?.()
  for (const [rel, t] of texts) {
    if (scope?.put) scope.put(rel, t)
    else fs.writeFileSync(path.join(root, rel), t)
  }
  return { ok: true, changed, files: [...texts.keys()], missed }
}

// ── 字体库：@font-face 那段 ─────────────────────────────────────────────────

/**
 * 设计里的样式和页面（.css、.html，往下最多 6 层；软链接、点开头的、node_modules 不看）：看字体名写在哪用
 * @returns [[相对路径, 文字]]，没看全（文件太大只看了开头、超过 300 个、读不了）时带 partial: true
 */
export function designTexts(root) {
  const out = []
  const scope = designWriteScope.getStore()
  let n = 0
  const walk = (dir, rel, depth) => {
    let list
    try { list = fs.readdirSync(dir, { withFileTypes: true }) } catch { out.partial = true; return }
    for (const d of list) {
      if (d.name.startsWith('.') || d.name === 'node_modules') continue
      const r = rel ? `${rel}/${d.name}` : d.name
      if (d.isDirectory()) { if (d.name === FONT_DIR) continue; if (depth < 6) walk(path.join(dir, d.name), r, depth + 1); else out.partial = true; continue }
      if (!d.isFile() || !/\.(css|html?)$/i.test(d.name)) continue
      if (n >= 300) { out.partial = true; continue }
      n++
      try {
        const t = (scope?.read && scope.root === root ? scope.read(r)?.toString('utf8') || '' : fs.readFileSync(path.join(dir, d.name), 'utf8'))
        if (t.length > MAX_FILE) out.partial = true
        out.push([r, t.slice(0, MAX_FILE)])
      } catch { out.partial = true }
    }
  }
  walk(root, '', 0)
  return out
}

/**
 * 整套设计里（那段以外）写着名字的字体库 id；over：{ 相对路径: 还没写进去的新文字 }。
 * 没看全（designTexts 的 partial）时结果带 partial: true——调用方这时一款都不去掉（宁可多留一条用不上的 @font-face）
 */
export function libFontsUsed(root, index, over = null) {
  const out = new Set()
  if (!index) return out
  const seen = new Set()
  const texts = designTexts(root)
  if (texts.partial) out.partial = true
  for (const [rel, t] of texts) {
    seen.add(rel)
    for (const id of libIdsNamed(over && Object.hasOwn(over, rel) ? over[rel] : t, index)) out.add(id)
  }
  for (const [rel, t] of Object.entries(over || {})) if (!seen.has(rel)) for (const id of libIdsNamed(t, index)) out.add(id)
  return out
}

/**
 * 改过的样式文件里，设计台管的 @font-face 那段跟着变（add：这次选的字体库 id；drop：这次换走了、整套设计都不再写名字的）。
 * rels 只认设计目录自己的 .css / .html（软链接、指到外面的不动）。
 * @returns 改了的文件（相对路径）
 */
export function syncFonts(root, rels, add, index, { drop = [] } = {}) {
  if (!index) return []
  let realRoot
  try { realRoot = fs.realpathSync(root) } catch { return [] }
  const scope = designWriteScope.getStore()
  const writes = new Map()
  for (const rel of new Set(rels)) {
    if (!/\.(css|html?)$/i.test(rel) || !ownFile(root, realRoot, rel)) continue
    let t
    try { t = editableText(root, rel) } catch (e) { if (e.code === 'encoding') throw e; continue }
    const next = syncFontBlock(t, add, index, { prefix: fontPrefix(rel), isHtml: /\.html?$/i.test(rel), drop })
    if (next !== null) writes.set(rel, next)
  }
  for (const [rel, next] of writes) {
    if (scope?.put) scope.put(rel, next)
    else fs.writeFileSync(path.join(root, rel), next)
  }
  return [...writes.keys()]
}

// 外链的样式表 / 字体：<link href="https://…">（样式表、预连接、字体）、@import 外链、@font-face 的 src 外链
const EXTERNAL_FONT_RE = /<link\b(?=[^>]*\b(?:stylesheet|preconnect|preload|font))[^>]*\bhref\s*=\s*["']?(?:https?:)?\/\/|@import\s+(?:url\(\s*)?["']?(?:https?:)?\/\/|\burl\(\s*["']?(?:https?:)?\/\/[^)]*\.(?:woff2?|ttf|otf)\b/i

// 这几款常被写在系统字体栈里当后备（没装就跳过），名字出现不等于想用字体库
const COMMON_FONTS = new Set(['noto-sans-sc', 'noto-serif-sc', 'inter', 'jetbrains-mono'])

/**
 * 字体库的字体有没有真放进来（check_design 末尾附上）：
 * - 那段写了某款、dsh-fonts/ 里却没有那个文件（复制设计时漏了）
 * - 样式里打头写着字体库的字体，却没有那段：tokens.css 被整个重写时那段会丢；别人电脑上多半没装这款
 *   （思源黑体、Inter 这几款常被当系统后备写在最前面，只有 dsh-fonts/ 里放着它们的文件时才算想用字体库；
 *   设计自己写了这个名字的 @font-face——自带的字体文件——也不报；设计从外面加载样式 / 字体（Google Fonts 之类）、
 *   dsh-fonts/ 里又没有这款的文件时也不报：多半是从那来的）
 */
export function lintFonts(root, index) {
  if (!index) return []
  const out = []
  const inBlock = new Set()
  const own = new Set() // 设计自己 @font-face 声明过的名字（小写）
  const first = new Map() // id → 在哪个文件打头用了
  let external = false // 设计自己从外面加载样式 / 字体（Google Fonts 之类）：说不准那款是不是从那来的
  const texts = designTexts(root)
  for (const [rel, t] of texts) {
    for (const id of fontBlockIds(t)) inBlock.add(id)
    const stripped = stripFontBlock(t)
    const isHtml = /\.html?$/i.test(rel)
    let body
    if (isHtml) {
      const clean = maskHtml(stripped, true)
      if (!external && EXTERNAL_FONT_RE.test(clean)) external = true
      const parts = []
      for (const m of clean.matchAll(/<style\b(?:[^>"']|"[^"]*"|'[^']*')*>([\s\S]*?)<\/style\s*>/gi)) parts.push(m[1])
      const noStyle = clean.replace(/<style\b(?:[^>"']|"[^"]*"|'[^']*')*>[\s\S]*?<\/style\s*>/gi, blank)
      for (const m of noStyle.matchAll(/\bstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) parts.push(m[1] ?? m[2] ?? '')
      body = parts.join('\n;\n').replace(/\/\*[\s\S]*?\*\//g, blank)
    } else {
      body = stripped.replace(/\/\*[\s\S]*?\*\//g, blank)
      if (!external && EXTERNAL_FONT_RE.test(body)) external = true
    }
    for (const m of body.matchAll(/@font-face\s*\{[^}]*?font-family\s*:\s*(?:"([^"]+)"|'([^']+)'|([^;}]+))/gi)) own.add(String(m[1] ?? m[2] ?? m[3]).trim().toLowerCase())
    for (const m of body.matchAll(/(?:^|[{;\s"'])(?:font-family|--[\w-]+)\s*:\s*([^;{}<]+)/g)) {
      const f = libFontOf(index, m[1])
      if (f && firstFamily(m[1]) && !first.has(f.id)) first.set(f.id, rel)
    }
  }
  const has = (id) => { try { return fs.statSync(path.join(root, FONT_DIR, `${id}.woff2`)).isFile() } catch { return false } }
  for (const id of inBlock) {
    const f = index.fonts.find((x) => x.id === id)
    if (f && !has(id)) out.push(`${FONT_DIR}/${id}.woff2 不在了（${f.zh}）：调 use_fonts 再放一次`)
  }
  for (const [id, rel] of first) {
    if (inBlock.has(id)) continue
    const f = index.fonts.find((x) => x.id === id)
    if (own.has(f.family.toLowerCase())) continue
    if ((COMMON_FONTS.has(id) || external) && !has(id)) continue
    out.push(`${rel} 里打头用了字体库的「${f.zh}」（${f.family}），但没有它的 @font-face（tokens.css 整个重写时那段会丢）：调 use_fonts 放进来，之后改 tokens.css 用局部修改`)
  }
  return out
}

// ── 体检：滑块有没有真接上 ───────────────────────────────────────────────────

/**
 * 只看源码：变量有没有样式在用、有没有默认值；属性有没有样式按它区分。
 * @returns [文字]（check_design 的结果里列出来）
 */
export function lintTweaks(root) {
  const r = readTweaks(root)
  if (!r) return []
  const out = [...r.errors]
  if (!r.list.length) return out
  let all = ''
  for (const rel of cssFiles(root)) {
    // 只去掉注释：属性选择器里的引号（[data-layout="list"]）要留着
    try { all += '\n' + fs.readFileSync(path.join(root, rel), 'utf8').slice(0, MAX_FILE).replace(/\/\*[\s\S]*?\*\//g, blank) } catch { /* 读不了 */ }
  }
  for (const k of r.list) {
    if (k.var) {
      if (!new RegExp(`var\\(\\s*${escRe(k.var)}\\b`).test(all)) out.push(`「${k.label}」拖了不会有变化：没有样式用到 var(${k.var})`)
      else {
        const decl = new RegExp(`${escRe(k.var)}\\s*:\\s*([^;{}]+)`).exec(all)
        if (!decl) out.push(`「${k.label}」的 ${k.var} 在样式里没有默认值（写在 tokens.css 的 :root 里，写回文件时才找得到地方写）`)
        else {
          const raw = decl[1].trim().replace(/\s*!important\s*$/i, '').toLowerCase()
          const color = k.kind === 'color' ? parseColor(raw) : null
          const got = color?.[3] === 1 ? hexOf(color) : raw
          const want = cssValue(k, k.value).trim().toLowerCase()
          if (got && !/var\(/i.test(got) && got !== want && !(k.kind === 'range' && parseFloat(got) === Number(k.value))) {
            out.push(`「${k.label}」的 ${k.var} 默认值不一致：样式写着 ${decl[1].trim()}，tweaks.json 写着 ${cssValue(k, k.value)}`)
          }
        }
      }
      if (k.kind === 'choice') {
        const miss = k.options.filter((o) => !all.includes(o.value))
        if (miss.length === k.options.length) out.push(`「${k.label}」的选项值在样式里一个都没出现，${k.var} 换成这些值多半不起作用`)
      }
    } else {
      if (!new RegExp(`\\[\\s*${escRe(k.attr)}\\b`, 'i').test(all)) { out.push(`「${k.label}」拖了不会有变化：没有样式按 ${k.attr} 区分（写成 [${k.attr}="${k.options[1].value}"] .xxx { … }）`); continue }
      const used = k.options.filter((o) => new RegExp(`\\[\\s*${escRe(k.attr)}\\s*[~|^$*]?=\\s*["']?${escRe(o.value)}["'\\]\\s]`, 'i').test(all))
      const others = k.options.filter((o) => o.value !== k.value)
      if (!others.some((o) => used.includes(o))) out.push(`「${k.label}」除了现在这个，别的选项（${others.map((o) => o.label).join('、')}）在样式里都没有对应的 [${k.attr}="…"] 规则`)
      // 若页面 <html> 上写了该属性，值必须在 options 合法列表内
      const allowed = new Set(k.options.map((o) => o.value))
      for (const rel of cssFiles(root)) {
        if (!/\.html?$/i.test(rel)) continue
        let head = ''
        try { head = fs.readFileSync(path.join(root, rel), 'utf8').slice(0, 4096) } catch { continue }
        const hm = /<html\b([^>]*)>/i.exec(head)
        const am = hm && new RegExp(`\\b${escRe(k.attr)}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(hm[1])
        const v = am ? (am[1] ?? am[2] ?? am[3] ?? '') : ''
        if (v && !allowed.has(v)) { out.push(`${rel} 的 <html> 上 ${k.attr}="${v}" 不在 tweaks.json 的 options 里`); break }
      }
    }
  }
  return out
}

// ── 换风格之后：页面里还写死了多少颜色（2.0 试穿风格） ──────────────────────────────

// 只数管颜色的属性（阴影、滤镜里的半透明黑不算：换风格不指望它们跟着变）
const COLOR_PROP = /^(color|background|background-color|border|border-(top|right|bottom|left|block|inline)(-(start|end))?(-color)?|border-color|outline|outline-color|fill|stroke|text-decoration|text-decoration-color|caret-color|accent-color|column-rule|column-rule-color)$/i
// 写死的颜色：#hex、rgb()/hsl() 这些函数、CSS 颜色名（tomato、navy …；transparent、currentColor 不算）
const NAMED = 'lightgoldenrodyellow|mediumspringgreen|mediumaquamarine|mediumslateblue|mediumturquoise|mediumvioletred|blanchedalmond|cornflowerblue|darkolivegreen|lightslategray|lightslategrey|lightsteelblue|mediumseagreen|darkgoldenrod|darkslateblue|darkslategray|darkslategrey|darkturquoise|lavenderblush|lightseagreen|palegoldenrod|paleturquoise|palevioletred|rebeccapurple|antiquewhite|darkseagreen|lemonchiffon|lightskyblue|mediumorchid|mediumpurple|midnightblue|darkmagenta|deepskyblue|floralwhite|forestgreen|greenyellow|lightsalmon|lightyellow|navajowhite|saddlebrown|springgreen|yellowgreen|aquamarine|blueviolet|chartreuse|darkorange|darkorchid|darksalmon|darkviolet|dodgerblue|ghostwhite|lightcoral|lightgreen|mediumblue|papayawhip|powderblue|sandybrown|whitesmoke|aliceblue|burlywood|cadetblue|chocolate|darkgreen|darkkhaki|firebrick|gainsboro|goldenrod|indianred|lawngreen|lightblue|lightcyan|lightgray|lightgrey|lightpink|limegreen|mintcream|mistyrose|olivedrab|orangered|palegreen|peachpuff|rosybrown|royalblue|slateblue|slategray|slategrey|steelblue|turquoise|cornsilk|darkblue|darkcyan|darkgray|darkgrey|deeppink|honeydew|lavender|moccasin|seagreen|seashell|crimson|darkred|dimgray|dimgrey|fuchsia|hotpink|magenta|oldlace|skyblue|thistle|bisque|indigo|maroon|orange|orchid|purple|salmon|sienna|silver|tomato|violet|yellow|azure|beige|black|brown|coral|green|ivory|khaki|linen|olive|wheat|white|aqua|blue|cyan|gold|gray|grey|lime|navy|peru|pink|plum|snow|teal|red|tan'
const LITERAL = new RegExp(`#[0-9a-f]{3,8}\\b|\\b(?:rgba?|hsla?|hwb|oklch|oklab|lab|lch)\\([^()]*\\)|(?<![\\w-])(?:${NAMED})(?![\\w-])`, 'gi')
// 半透明的纯黑、纯白（遮罩、压暗）不算
const OVERLAY = /^(?:rgba?|hsla?)\(\s*(?:0\s*,\s*0\s*,\s*0|255\s*,\s*255\s*,\s*255|0\s+0\s+0|255\s+255\s+255|0\s*,\s*0%\s*,\s*0%|0\s*,\s*0%\s*,\s*100%)\s*[,/]\s*(?:0?\.\d+|\d{1,2}%)\s*\)$/i
const MAX_SCAN = 2 * 1024 * 1024

/** 一段声明里写死的颜色数：var(…)（含后备值）、url(…) 里的不算 */
function literalsIn(decls) {
  let n = 0
  for (const m of String(decls).matchAll(/(?:^|[;{\s])([a-z-]+)\s*:\s*([^;{}]+)/gi)) {
    if (!COLOR_PROP.test(m[1])) continue
    let v = m[2]
    for (let i = 0; i < 4 && /var\(|url\(/i.test(v); i++) v = v.replace(/(?:var|url)\([^()]*(?:\([^()]*\)[^()]*)*\)/gi, ' ')
    for (const x of v.matchAll(LITERAL)) if (!OVERLAY.test(x[0])) n++
  }
  return n
}

/** CSS 文本（注释去掉）里写死的颜色数：自定义变量的声明（--x: #fff）本身就是变量，不算 */
function literalsInCss(css) {
  return literalsIn(String(css).replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/--[\w-]+\s*:[^;{}]*/g, ' '))
}

/**
 * 设计目录里写死的颜色：.css 文件、每屏 <style> 和 style="" 里管颜色的属性（SVG 图标、脚本里的不算）。
 * 返回 { n, files: [{ file, n }]（多的在前，最多 8 个）, dark: 有没有深色版的变量（试穿只换浅色那套） }
 */
export function hardColors(root, checkedFiles = null) {
  let realRoot
  try { realRoot = fs.realpathSync(root) } catch { return { n: 0, files: [], dark: false } }
  let comps = []
  if (!checkedFiles) try {
    const cdir = path.join(root, 'components')
    if (fs.lstatSync(cdir).isDirectory() && path.dirname(fs.realpathSync(cdir)) === realRoot) {
      comps = fs.readdirSync(cdir).filter((n) => /\.html?$/i.test(n) && fs.lstatSync(path.join(cdir, n)).isFile()).map((n) => 'components/' + n)
    }
  } catch { comps = [] }
  // 每屏 <link> 进来的子目录样式表（styles/tokens.css 这种）也数：和保存试穿认的是同一个边界（目录里、不是软链接、不是点开头的）
  const base = checkedFiles
    ? checkedFiles.filter((rel) => {
      try {
        const file = path.resolve(root, rel)
        return fs.lstatSync(file).isFile() && fs.realpathSync(file).startsWith(realRoot + path.sep)
      } catch { return false }
    })
    : cssFiles(root, realRoot)
  const linked = new Set()
  for (const rel of checkedFiles ? [] : base) {
    if (!/\.html?$/i.test(rel)) continue
    let text = ''
    try { if (fs.statSync(path.join(root, rel)).size <= MAX_SCAN) text = fs.readFileSync(path.join(root, rel), 'utf8') } catch { continue }
    for (const m of text.replace(/<!--[\s\S]*?-->/g, ' ').matchAll(/<link\b[^>]*>/gi)) {
      if (!/\brel\s*=\s*["']?[^"'>]*\bstylesheet\b/i.test(m[0])) continue
      const h = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(m[0])
      const href = h ? (h[1] ?? h[2] ?? h[3] ?? '').trim().split(/[?#]/)[0] : ''
      if (!href || /^[a-z][a-z0-9+.-]*:|^\/\//i.test(href)) continue
      let r = ''
      try { r = decodeURIComponent(href) } catch { continue }
      r = href.startsWith('/') ? r.replace(/^\/+/, '') : path.posix.join(path.posix.dirname(rel), r)
      if (!r.startsWith('../')) linked.add(path.posix.normalize(r))
    }
    if (linked.size >= 100) break
  }
  const subCss = (onlyCss(root, realRoot, [...linked], 100) || []).filter((r) => !base.includes(r))
  const files = []
  let n = 0
  let dark = false
  for (const rel of [...new Set([...base, ...subCss, ...comps])].slice(0, 200)) {
    let text
    try {
      if (fs.statSync(path.join(root, rel)).size > MAX_SCAN) continue
      text = fs.readFileSync(path.join(root, rel), 'utf8')
    } catch { continue }
    let k = 0
    if (/\.css$/i.test(rel)) {
      k = literalsInCss(text)
      if (/\[data-theme\s*=\s*["']?dark|prefers-color-scheme\s*:\s*dark/i.test(text)) dark = true
    } else {
      const html = text.replace(/<!--[\s\S]*?-->/g, ' ').replace(/<script\b[\s\S]*?<\/script\s*>/gi, ' ').replace(/<svg\b[\s\S]*?<\/svg\s*>/gi, ' ')
      for (const m of html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi)) {
        k += literalsInCss(m[1])
        if (/\[data-theme\s*=\s*["']?dark|prefers-color-scheme\s*:\s*dark/i.test(m[1])) dark = true
      }
      for (const m of html.matchAll(/\sstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) k += literalsIn(';' + (m[1] ?? m[2] ?? '').replace(/&quot;/g, '"'))
    }
    if (k) { files.push({ file: rel, n: k }); n += k }
  }
  files.sort((a, b) => b.n - a.n)
  return { n, files: files.slice(0, 8), dark }
}
