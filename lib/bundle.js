/**
 * 远程看（手机走外网、别的电脑打开 DSH 网页）：预览服务器只听电脑本机，那边连不上。
 *
 * 这时把一屏打成一整份 HTML：本地的样式表、脚本内联成 <style> / <script>，图片、字体换成 data: 地址，
 * picker 也内联进去。右侧栏把它放进沙盒 iframe 的 srcdoc 里显示——页面是个不透明的源，
 * 碰不到 DSH 的 Cookie 和接口（和本机预览时「不同源」是一个意思）。
 *
 * 只内联设计目录里的文件（resolve 管越界）；外网地址、data:、找不到的原样留着。总大小有上限，超了的也原样留着。
 */

import path from 'node:path'
import { MIME, headInsert, insertFirst } from './serve.js'
import { cssTokens } from './gallery/css.js'

export const MAX_TOTAL = 12 * 1024 * 1024 // 内联进去的总量：每内联一次都算（同一张图引用 24 次算 24 次）
const MAX_READ = 2 * MAX_TOTAL // 读文件的总量
const MAX_DEPTH = 4 // 样式表 @import 最多套几层
const MAX_MODULES = 60 // ES 模块最多带几个

/** 能内联的本地地址：相对路径或以 / 开头的路径（不是 http:、//、data:、#…） */
function localRef(url) {
  const u = String(url || '').trim()
  if (!u || /^(#|[a-z][\w+.-]*:|\/\/)/i.test(u)) return ''
  return u.split(/[?#]/)[0]
}

/** 相对 base（文件在设计目录里的相对路径）解析出另一个文件的相对路径；以 / 开头的从设计目录根算 */
function join(base, ref) {
  let r = ref
  try { r = decodeURIComponent(ref) } catch { /* 原样 */ }
  const p = r.startsWith('/') ? r.slice(1) : path.posix.join(path.posix.dirname(base), r)
  return path.posix.normalize(p)
}

const escAttr = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;')

const DATA_IMG = /\.(png|jpe?g|gif|webp|avif|bmp|ico|svg)$/i
/**
 * 模拟数据（#30）里写的本地图片（「avatar": "img/me.png"，页面用 data-mock-attr 绑到 src）：打成单个文件时要换成 data: 地址，
 * 不然演示里是坏图。数据本身不改（同一个字段拿来显示文件名还是文件名）：回 { f: 真实路径 → data: 地址, r: 数据里写的那串 → 真实路径 }，
 * 运行时设 src / href 这类地址时查表。地址从设计目录根算；读不到的不进表（预览里本来也是坏的）。
 * 同一张图（img/a.jpg、./img/a.jpg 写法不同也算）只放一份、只算一次大小。
 * over：有这个文件、但太大换不下的放进这里（调用方据此报错，不能悄悄留个坏图）；
 * isBig(rel)：read 给了 null 是因为文件太大（不是没有）——这种也算换不下；
 * gone：数据里写了这张图、设计目录里却没有的放进这里：{ rel, paths: 写在数据的哪些路径上（下标记成 [*]） }
 */
export function dataAssets(data, read, max = 8 * 1024 * 1024, over = null, isBig = null, gone = null) {
  let left = max
  let nodes = 0
  const done = new Map() // 相对路径 → data: 地址（换不下 / 没有：''）
  const goneAt = new Map() // 没有的图 → 写在数据的哪些路径上（acts[1].cover 这种，记真下标；调用方据此判断是不是绑到了 src：绑的是列表别名 / 变量下标就对所有下标，写死 [0] 就只对 [0]）
  const f = {}
  const r = {}
  const one = (s, at) => {
    if (Object.prototype.hasOwnProperty.call(r, s)) return
    const ref = localRef(s)
    if (!ref || !DATA_IMG.test(ref)) return
    const rel = join('_', ref)
    if (rel.startsWith('..')) return
    if (!done.has(rel)) {
      let buf = null
      try { buf = read(rel) } catch { buf = null }
      let d = ''
      if (buf && buf.length * 1.4 < left) {
        const ext = path.posix.extname(rel).toLowerCase()
        const t = (MIME[ext] || (ext === '.bmp' ? 'image/bmp' : 'application/octet-stream')).replace(/;.*/, '')
        d = `data:${t};base64,${buf.toString('base64')}`
        left -= d.length
      } else if (over && (buf || (isBig && isBig(rel)))) over.push(rel)
      else if (gone && !buf && !(isBig && isBig(rel))) goneAt.set(rel, new Set()) // 数据里写了、文件却没有（#30 组件 :cover 这类动态图）：调用方报出来
      done.set(rel, d)
    }
    if (at && goneAt.has(rel)) goneAt.get(rel).add(at) // 全记（walk 总共最多 2 万个节点）：只截报错里展示的条数
    const d = done.get(rel)
    if (d) { f[rel] = d; r[s] = rel }
  }
  const walk = (v, depth, at) => {
    if (++nodes > 20000 || depth > 40) return
    if (typeof v === 'string') { if (v.length < 600) one(v, at); return }
    if (Array.isArray(v)) { v.forEach((x, i) => walk(x, depth + 1, `${at}[${i}]`)); return }
    if (v && typeof v === 'object') for (const k of Object.keys(v)) walk(v[k], depth + 1, at ? at + '.' + k : k)
  }
  walk(data, 0, '')
  if (gone) for (const [rel, paths] of goneAt) gone.push({ rel, paths: [...paths] })
  return { f, r }
}
const escScript = (s) => String(s).replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '<\\!--')
/** 属性值里的实体解回来（只管引号和 &，style 里用得到的就这些） */
const unAttr = (s) => String(s).replace(/&(quot|#0*34|#x0*22);/gi, '"').replace(/&(apos|#0*39|#x0*27);/gi, "'").replace(/&amp;/gi, '&')

/**
 * srcset 拆成 [地址, 描述] 一项一项（照 HTML 的规矩：地址到空白为止，所以 data: 里的逗号不拆）
 */
export function srcsetParts(v) {
  const out = []
  const s = String(v)
  let i = 0
  while (i < s.length) {
    while (i < s.length && /[\s,]/.test(s[i])) i++
    if (i >= s.length) break
    let j = i
    while (j < s.length && !/\s/.test(s[j])) j++
    let url = s.slice(i, j)
    let desc = ''
    if (url.endsWith(',')) url = url.replace(/,+$/, '')
    else {
      let k = j
      while (k < s.length && s[k] !== ',') k++
      desc = s.slice(j, k).trim()
      j = k
    }
    out.push([url, desc])
    i = j
  }
  return out
}

/** 模块里的 import … from '…' / import '…' / export … from '…' / import('…') */
const IMPORT_RE = /(\bimport\s*(?:[\w$*{}\s,]+?\s*from\s*)?|\bexport\s*(?:\*(?:\s*as\s+[\w$]+)?|\{[^}]*\})\s*from\s*|\bimport\s*\(\s*)(["'])([^"'\n]+)\2/g
const relSpec = (spec) => (/^\.{0,2}\//.test(spec) ? localRef(spec) : '')

function combineLayer(outer, inner) {
  if (outer === null) return inner
  if (inner === null) return outer
  return outer && inner ? `${outer}.${inner}` : outer || inner
}
function combineSupports(outer, inner) {
  if (!outer) return inner
  if (!inner) return outer
  const wrap = s => /^\([\s\S]*\)$/.test(s.trim()) ? s.trim() : `(${s.trim()})`
  return `(${wrap(outer)} and ${wrap(inner)})`
}
function combineMedia(outer, inner) {
  if (!outer) return inner
  if (!inner) return outer
  const splitTop = s => {
    const res = []; let d = 0, p = 0
    for (const t of cssTokens(s)) {
      if (t.t === '(' || t.t === 'func') d++
      else if (t.t === ')') d = Math.max(0, d - 1)
      else if (!d && t.t === ',') { res.push(s.slice(p, t.s).trim()); p = t.e }
    }
    res.push(s.slice(p).trim())
    return res.filter(Boolean)
  }
  const pairs = []
  for (const a of splitTop(outer)) for (const b of splitTop(inner)) {
    pairs.push(a.startsWith('(') && !b.startsWith('(') ? `${b} and ${a}` : `${a} and ${b}`)
  }
  return pairs.join(', ')
}
function formatImport({ rawUrl, layer, supports, media }) {
  let stmt = `@import ${rawUrl}`
  if (layer !== null) stmt += layer ? ` layer(${layer})` : ' layer'
  if (supports) stmt += ` supports(${supports})`
  if (media) stmt += ` ${media}`
  return stmt + ';'
}

// @import 只能出现在样式规则之前。字符串、注释和 url 内的括号与分号不参与配对。
// 展开本地 @import 时，未内联的外网 @import 会提到外层规则和 @layer/@supports/@media 之前并合并外层条件，避免被浏览器丢弃。
function expandImports(src, load, assets, hoistOut = null) {
  if (!/@import/i.test(src)) return assets(src)
  const tokens = cssTokens(src, { stop: i => src[i] === '{' }).filter(t => t.t !== 'ws' && t.t !== 'comment')
  const hoisted = hoistOut || []
  let preambleEnd = 0
  // 记录开头合法的 @charset 与顶层 @layer 声明语句，提升的外网 @import 放在它们之后、样式规则之前。
  for (let p = 0; p < tokens.length; p++) {
    const tk = tokens[p]
    if (tk.t !== 'at') break
    const name = tk.v.toLowerCase()
    if (name !== 'charset' && name !== 'layer') break
    while (p < tokens.length && tokens[p].t !== ';') p++
    if (!tokens[p]) break
    preambleEnd = tokens[p].e
  }
  const ops = []
  let inlined = 0
  for (let i = 0; i < tokens.length; i++) {
    const at = tokens[i]
    if (at.t !== 'at' || at.v.toLowerCase() !== 'import') continue
    // 顶层函数作为一个参数，保留内部原文（嵌套 selector()、媒体条件、转义等）。
    const parts = []
    let depth = 0
    for (i++; i < tokens.length; i++) {
      const t = tokens[i]
      if (!depth && t.t === ';') break
      if (!depth) parts.push(t)
      if (t.t === 'func' || t.t === '(') depth++
      if (t.t === ')' && --depth === 0) {
        const open = parts.at(-1)
        open.body = src.slice(open.e, t.s).trim()
      }
    }
    const endTok = tokens[i]
    if (!parts.length || depth) continue
    if (!endTok && src.slice(parts.at(-1).e).includes('{')) continue
    const stmtEnd = endTok ? endTok.e : src.length
    const mediaEnd = endTok ? endTok.s : src.length
    let k = 0
    const is = (type, name) => parts[k]?.t === type && parts[k].v.toLowerCase() === name
    const urlPart = parts[k]
    let url
    if (is('func', 'url')) {
      const args = cssTokens(parts[k++].body).filter(t => t.t !== 'ws' && t.t !== 'comment')
      if (args.length !== 1 || args[0].t !== 'str') continue
      url = args[0].v
    } else if (parts[k].t === 'str' || parts[k].t === 'url') url = parts[k++].v
    else continue
    const rawUrl = src.slice(urlPart.s, parts[k] ? parts[k].s : mediaEnd).trim()

    let layer = null, supports = ''
    if (is('ident', 'layer')) { layer = ''; k++ }
    else if (is('func', 'layer')) {
      layer = parts[k++].body
      // 兼容把层名写成字符串的文件，输出仍用 CSS 的标识符。
      if (/^["']/.test(layer)) {
        const name = cssTokens(layer)
        if (name.length !== 1 || name[0].t !== 'str' || !/^[-\w]+(?:\.[-\w]+)*$/.test(name[0].v)) continue
        layer = name[0].v
      }
    }
    if (is('func', 'supports')) {
      supports = parts[k++].body
      // supports(display: grid) 是单条声明，@supports 后需要补括号。完整的条件直接沿用。
      const cond = cssTokens(supports).filter(t => t.t !== 'ws' && t.t !== 'comment')
      if (cond[0]?.t === 'ident' && cond[1]?.t === ':') supports = '(' + supports + ')'
    }
    const media = parts[k] ? src.slice(parts[k].s, mediaEnd).trim() : ''
    const childHoist = []
    let inner = load(url, childHoist)
    if (inner === null) {
      ops.push({ kind: 'keep', s: at.s, e: stmtEnd, item: { rawUrl, layer, supports, media } })
      continue
    }
    // 没放进来、但换了绝对地址的（只有画布模式会给，见 bundle 的 mode）：语句留着，只换地址
    if (typeof inner === 'object') {
      inlined++
      ops.push({ kind: 'keep', s: at.s, e: stmtEnd, item: { rawUrl: `url("${inner.url}")`, layer, supports, media } })
      continue
    }
    inlined++
    const children = childHoist.map(h => ({
      rawUrl: h.rawUrl,
      layer: combineLayer(layer, h.layer),
      supports: combineSupports(supports, h.supports),
      media: combineMedia(media, h.media),
    }))
    // 去掉被内联子表开头的 @charset，防止进 @layer/@media 块后破坏语法
    inner = inner.replace(/^\s*@charset\s+(?:"[^"]*"|'[^']*')\s*;\s*/i, '')
    if (media) inner = `@media ${media}{${inner}}`
    if (supports) inner = `@supports ${supports}{${inner}}`
    if (layer !== null) inner = `@layer${layer ? ' ' + layer : ''}{${inner}}`
    ops.push({ kind: 'inline', s: at.s, e: stmtEnd, text: inner, children })
  }
  if (!inlined && hoistOut === null) return assets(src)
  let pre = '', body = '', start = 0
  const emit = (from, to) => {
    if (to <= from) return
    if (to <= preambleEnd) pre += assets(src.slice(from, to))
    else if (from >= preambleEnd) body += assets(src.slice(from, to))
    else {
      pre += assets(src.slice(from, preambleEnd))
      body += assets(src.slice(preambleEnd, to))
    }
  }
  for (const op of ops) {
    emit(start, op.s)
    if (op.kind === 'inline') {
      hoisted.push(...op.children)
      body += op.text
    } else {
      hoisted.push(op.item)
    }
    start = op.e
  }
  emit(start, src.length)
  if (hoistOut !== null || !hoisted.length) return pre + body
  return pre + (pre && !pre.endsWith('\n') ? '\n' : '') + hoisted.map(formatImport).join('\n') + '\n' + body
}

/**
 * 放进页面的 SVG 雪碧图：去掉脚本、事件属性和 <style>（放进页面会管到整页），
 * id 都加上这份文件的前缀（两份文件都有 #check 时不串图），文件里对它们的引用跟着改
 */
function spriteOf(text, pre) {
  return text
    .replace(/<script\b[\s\S]*?<\/script\s*>/gi, '')
    .replace(/<style\b[\s\S]*?<\/style\s*>/gi, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(\sid\s*=\s*)(["'])([^"']+)\2/gi, (m, a, q, id) => `${a}${q}${pre}${id}${q}`)
    .replace(/(\s(?:href|xlink:href)\s*=\s*)(["'])#([^"']+)\2/gi, (m, a, q, id) => `${a}${q}#${pre}${id}${q}`)
    .replace(/url\(\s*(["']?)#([^"')]+)\1\s*\)/gi, (m, q, id) => `url(${q}#${pre}${id}${q})`)
}

export const APP_IMG_MAX = 16 * 1024 // 画布模式：比这小的图直接放进页面，大的走素材网关
const MAX_APP = 8 * 1024 * 1024 // 画布模式：一屏放进页面的总量。整份要走一次工具通道，不能像远程看那样给到 12 MB
const JS_TYPE = /^(?:|(?:text|application)\/(?:x-)?(?:java|ecma)script(?:;.*)?|text\/(?:javascript1\.\d|jscript|livescript))$/i
/** 素材网关的地址要写进页面，只认本机带能力码的那一种写法 */
const ASSET_BASE = /^http:\/\/127\.0\.0\.1:\d{1,5}\/g\/[A-Za-z0-9_-]{43}\/$/
export const isAssetBase = (url) => ASSET_BASE.test(String(url || ''))
/** 画布挂上 iframe 之前，把这个记号换成各屏共用的存储（见 client.js） */
export const APP_STORE_MARK = '/*ds-app-store*/{}'

/** 内联脚本的正文：只断开会提前结束 <script> 的写法。\x3C 在字符串、模板和带 u 的正则里都合法 */
const inlineJs = (s) => {
  const t = String(s).replace(/^\ufeff/, '').replace(/<\/(script)/gi, '<\\/$1')
  return /<script/i.test(t) ? t.replace(/<!--/g, '\\x3C!--') : t
}

/**
 * 画布模式每屏最前面的垫片（字符串化后放进页面，只能用自己的参数）。
 * 沙盒里的 srcdoc 没有自己的地址，也没有存储：相对地址一律指到素材网关；localStorage、sessionStorage、cookie 换成内存里的一份，
 * 改了告诉画布，画布再转给别的屏。C：{ gate, key }；D：各屏共用的初始内容 { l, s, m }
 */
function appShim(C, D) {
  const W = window
  if (W.__dsApp) return
  Object.defineProperty(W, '__dsApp', { value: 1 })
  const send = (m) => { try { W.parent.postMessage({ dsApp: 1, ...m }, '*') } catch { /* 没有外层 */ } }

  // —— 存储 ——
  const areas = {}
  // 外层还没回话之前页面自己动过的：外层那份是动之前的，回来时这些以页面为准。{ l: Set(键), … }，清空过记成 true
  let early = {}
  const touch = (area, k) => { if (early && early[area] !== true) early[area] = k === undefined ? true : (early[area] || new Set()).add(k) }
  const make = (area) => {
    const m = areas[area] = new Map(Object.entries((D && D[area]) || {}).map(([k, v]) => [k, String(v)]))
    const api = {
      getItem: (k) => (m.has(String(k)) ? m.get(String(k)) : null),
      setItem: (k, v) => { k = String(k); v = String(v); if (m.get(k) === v) return; m.set(k, v); touch(area, k); send({ type: 'store', area, op: 'set', k, v }) },
      removeItem: (k) => { k = String(k); touch(area, k); if (m.delete(k) || early) send({ type: 'store', area, op: 'del', k }) },
      clear: () => { m.clear(); touch(area); send({ type: 'store', area, op: 'clear' }) },
      key: (i) => [...m.keys()][i] ?? null,
    }
    return new Proxy(api, {
      get: (o, p) => (p === 'length' ? m.size : typeof p === 'symbol' || Object.hasOwn(o, p) ? o[p] : m.has(p) ? m.get(p) : undefined),
      set: (o, p, v) => { if (typeof p === 'string') api.setItem(p, v); return true },
      deleteProperty: (o, p) => { if (typeof p === 'string') api.removeItem(p); return true },
      has: (o, p) => Object.hasOwn(o, p) || m.has(p),
      ownKeys: () => [...m.keys()],
      getOwnPropertyDescriptor: (o, p) => (m.has(p) ? { value: m.get(p), enumerable: true, configurable: true, writable: true } : undefined),
    })
  }
  const own = (o, name, d) => { try { Object.defineProperty(o, name, { configurable: true, ...d }) } catch { /* 改不了就算了 */ } }
  own(W, 'localStorage', { value: make('l') })
  own(W, 'sessionStorage', { value: make('s') })
  own(W, '__ddpMockStore', { value: make('m') }) // 模拟数据（#30）存这里，见 mock.js
  const jar = new Map()
  own(document, 'cookie', {
    get: () => [...jar].map(([k, v]) => k + '=' + v).join('; '),
    set: (c) => {
      const [pair, ...rest] = String(c).split(';')
      const i = pair.indexOf('=')
      const k = pair.slice(0, i < 0 ? 0 : i).trim()
      if (!k) return
      const age = /(?:^|;)\s*max-age\s*=\s*(-?\d+)/i.exec(rest.join(';'))
      const till = /(?:^|;)\s*expires\s*=\s*([^;]+)/i.exec(rest.join(';'))
      if (age ? Number(age[1]) <= 0 : till && Date.parse(till[1]) < Date.now()) jar.delete(k)
      else jar.set(k, pair.slice(i + 1).trim())
    },
  })
  const tell = (key, oldValue, newValue) => { try { W.dispatchEvent(new StorageEvent('storage', { key, oldValue, newValue, url: 'about:srcdoc' })) } catch { /* 页面自己的监听报错不管 */ } }
  const put = (area, k, v) => {
    const m = areas[area]
    const was = m.has(k) ? m.get(k) : null
    if (was === v) return
    if (v === null) m.delete(k)
    else m.set(k, v)
    tell(k, was, v)
  }
  W.addEventListener('message', (e) => {
    const d = e.data
    if (e.source !== W.parent || !d || d.dsApp !== 1) return
    e.stopImmediatePropagation()
    if (d.type === 'store-all') {
      const kept = early || {}
      early = null
      for (const area of Object.keys(areas)) {
        if (kept[area] === true) continue
        const next = (d.data && d.data[area]) || {}
        const theirs = (k) => !(kept[area] && kept[area].has(k))
        for (const k of [...areas[area].keys()]) if (theirs(k) && !Object.hasOwn(next, k)) put(area, k, null)
        for (const k of Object.keys(next)) if (theirs(k)) put(area, k, String(next[k]))
      }
    } else if (d.type === 'store' && areas[d.area]) {
      if (d.op === 'set') put(d.area, String(d.k), String(d.v))
      else if (d.op === 'del') put(d.area, String(d.k), null)
      else if (d.op === 'clear' && areas[d.area].size) { areas[d.area].clear(); tell(null, null, null) }
    }
  })
  send({ type: 'store-hello' }) // 从打包到装好这段时间里别的屏可能改过

  // srcdoc 里换地址栏会报错，单页应用在这一步就停了：记下状态、不换地址
  for (const name of ['pushState', 'replaceState']) {
    const was = History.prototype[name]
    History.prototype[name] = function (state, title, url) {
      try { return was.call(this, state, title, url) } catch (e) { if (e && e.name === 'SecurityError') return was.call(this, state, title); throw e }
    }
  }

  // —— 地址 ——
  const gate = C.gate
  if (!gate) return
  const dir = new URL('.', new URL(C.key.split('/').map(encodeURIComponent).join('/'), gate)).href
  let home = ''
  let site = ''
  try { const u = new URL(document.baseURI); if (/^https?:$/.test(u.protocol)) { home = new URL('.', u).href; site = u.origin + '/' } } catch { /* 没有外层地址 */ }
  const abs = (url) => {
    const u = String(url).trim()
    if (!u || u[0] === '#' || /[{}<>|^`]/.test(u) || /^[\\/]{2}/.test(u) || u.startsWith(gate)) return url
    try {
      if (/^[a-z][\w+.-]*:/i.test(u)) {
        // 页面拿 document.baseURI 拼出来的地址会落在宿主的域名上，也算设计目录里的
        if (home && u.startsWith(home)) return new URL(u.slice(home.length) || '.', dir).href
        if (site && u.startsWith(site)) return new URL(u.slice(site.length) || '.', gate).href
        return url
      }
      return u[0] === '/' ? new URL('.' + u, gate).href : new URL(u, dir).href
    } catch { return url }
  }
  const mine = (u) => String(u).startsWith(gate)

  const fetch0 = W.fetch
  if (fetch0) {
    W.fetch = function fetch(input, init) {
      const req = typeof Request === 'function' && input instanceof Request ? input : null
      const url = abs(req ? req.url : input)
      if (!mine(url)) return fetch0.call(W, input, init)
      // 网关只认不带自定义头的简单请求
      const method = String((init && init.method) || (req && req.method) || 'GET').toUpperCase()
      return fetch0.call(W, url, { method, signal: (init && init.signal) || (req && req.signal) || undefined, credentials: 'omit' })
    }
  }
  if (W.XMLHttpRequest) {
    const X = W.XMLHttpRequest.prototype
    const { open, setRequestHeader, send: send0 } = X
    const local = new WeakSet()
    X.open = function (method, url, ...rest) {
      const u = abs(url)
      if (mine(u)) local.add(this)
      else local.delete(this)
      return open.call(this, method, u, ...(rest.length ? rest : [true]))
    }
    X.setRequestHeader = function (k, v) { if (!local.has(this)) return setRequestHeader.call(this, k, v) }
    X.send = function (body) {
      if (local.has(this)) { try { this.withCredentials = false } catch { /* 已经发出 */ } }
      return send0.call(this, body)
    }
  }

  // 脚本后来设的地址：设之前就换好，免得先错一次、触发页面的 onerror
  const attr0 = Element.prototype.setAttribute
  const NAMES = { IMG: 'src srcset', SOURCE: 'src srcset', VIDEO: 'src poster', AUDIO: 'src', INPUT: 'src', EMBED: 'src', TRACK: 'src', SCRIPT: 'src', IFRAME: 'src', LINK: 'href', IMAGE: 'href xlink:href' }
  const takes = (el, name) => (' ' + (NAMES[String(el.tagName).toUpperCase()] || '') + ' ').includes(' ' + name + ' ')
  const set = (v) => String(v).replace(/([^\s,][^\s]*)((?:\s+[\d.]+[wxh])*\s*(?:,|$))/g, (m, u, d) => { const c = u.endsWith(',') ? ',' : ''; const x = c ? u.slice(0, -1) : u; return abs(x) + c + d })
  const conv = (name, v) => (name === 'srcset' ? set(v) : abs(v))
  const keep = (el, name, was, now) => {
    if (was === now || !/^(IMG|SOURCE|VIDEO|AUDIO|IMAGE)$/i.test(el.tagName)) return
    if (name === 'srcset') attr0.call(el, 'data-dsh-srcset', was)
    else if (name !== 'poster') attr0.call(el, 'data-dsh-src', was)
  }
  Element.prototype.setAttribute = function (name, v) {
    const n = String(name).toLowerCase()
    if (!takes(this, n)) return attr0.call(this, name, v)
    const next = conv(n, v)
    keep(this, n, String(v), next)
    return attr0.call(this, name, next)
  }
  for (const [T, names] of [['HTMLImageElement', 'src srcset'], ['HTMLSourceElement', 'src srcset'], ['HTMLMediaElement', 'src'], ['HTMLVideoElement', 'poster'],
    ['HTMLInputElement', 'src'], ['HTMLEmbedElement', 'src'], ['HTMLTrackElement', 'src'], ['HTMLScriptElement', 'src'], ['HTMLIFrameElement', 'src'], ['HTMLLinkElement', 'href']]) {
    const P = W[T] && W[T].prototype
    for (const name of P ? names.split(' ') : []) {
      const d = Object.getOwnPropertyDescriptor(P, name)
      if (!d || !d.set || !d.configurable) continue
      Object.defineProperty(P, name, { ...d, set(v) { const next = conv(name, v); keep(this, name, String(v), next); d.set.call(this, next) } })
    }
  }
  const cssUrls = (t) => String(t).replace(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^"')\s]+))\s*\)/gi, (m, a, b, c) => { const u = a ?? b ?? c; const n = abs(u); return n === u ? m : 'url("' + n + '")' })
  for (const [P, name] of [[W.CSSStyleSheet, 'insertRule'], [W.CSSStyleSheet, 'replaceSync'], [W.CSSStyleSheet, 'replace']]) {
    const was = P && P.prototype[name]
    if (was) P.prototype[name] = function (text, ...rest) { return was.call(this, /url\(/i.test(text) ? cssUrls(text) : text, ...rest) }
  }
  // innerHTML、模板克隆、模拟数据铺列表加进来的
  const fix = (el) => {
    const names = NAMES[String(el.tagName).toUpperCase()]
    for (const name of names ? names.split(' ') : []) {
      const v = el.getAttribute(name)
      if (v === null) continue
      const next = conv(name, v)
      if (next !== v) { keep(el, name, v, next); attr0.call(el, name, next) }
    }
    const css = el.getAttribute('style')
    if (css && /url\(/i.test(css)) { const next = cssUrls(css); if (next !== css) attr0.call(el, 'style', next) }
    if (el.tagName === 'STYLE' && el.firstChild && /url\(/i.test(el.textContent)) { const next = cssUrls(el.textContent); if (next !== el.textContent) el.textContent = next }
  }
  const SEL = Object.keys(NAMES).join(',').toLowerCase() + ',style,[style]'
  new MutationObserver((list) => {
    for (const x of list) {
      if (x.type === 'attributes') { fix(x.target); continue }
      for (const n of x.addedNodes) if (n.nodeType === 1) { fix(n); if (n.firstElementChild) n.querySelectorAll(SEL).forEach(fix) }
    }
  }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['src', 'srcset', 'poster', 'href', 'xlink:href', 'style'] })
}

/** 垫片连同配置打成一个 <script>。assetBaseUrl 为空：素材网关用不了，只换存储 */
export function appRuntime({ assetBaseUrl = '', key = '' } = {}) {
  const cfg = JSON.stringify({ gate: isAssetBase(assetBaseUrl) ? assetBaseUrl : '', key }).replace(/</g, '\\u003c')
  return `<script>(${inlineJs(appShim)})(${cfg},${APP_STORE_MARK})</script>`
}

/**
 * @param html     这一屏的 HTML
 * @param opts.key 这一屏在设计目录里的相对路径（home.html）
 * @param opts.read (rel) → Buffer | null：读设计目录里的文件（越界、不存在、太大返回 null）
 * @param opts.tail 插在 </body> 前的东西（picker 和它的配置）
 * @param opts.lead 插在 <head> 最前面（<base> 后面）的东西：报错记录
 * @param opts.onSkip (rel) → 有这个文件、但太大 / 超了上限没内联上（整套演示据此提醒缺了哪些）
 * @param opts.max  这一屏内联的总量上限（默认 MAX_TOTAL：远程看一屏一屏传；整套演示几屏共用一份，给得多些）
 * @param opts.base 这一屏原来的地址，用来解析模块地址和生成 <base>
 * @param opts.injectBase 为 false 时不生成 <base>，行内模块的相对导入直接改成 importmap 里的地址
 * @param opts.mode 'mcp-app'：给对话里的原生画布用。脚本内联成正文，字体、大图、ES 模块改成素材网关的绝对地址，
 *                  不生成 <base>（宿主的 CSP 可能不认），最前面放运行时垫片。不传就是远程看那一种，输出一个字节都不变
 * @param opts.assetBaseUrl 'mcp-app' 用：素材网关的地址（http://127.0.0.1:端口/g/能力码/）。没有就全部换成 data:
 * @returns string
 */
export function bundle(html, { key, read, tail = '', base = '', injectBase = true, lead = '', max, onSkip = null, mode = '', assetBaseUrl = '' }) {
  const app = mode === 'mcp-app'
  const gate = app && isAssetBase(assetBaseUrl) ? assetBaseUrl : ''
  if (app) injectBase = false
  max ??= app ? MAX_APP : MAX_TOTAL
  let budget = max
  let readLeft = max === MAX_TOTAL ? MAX_READ : 2 * max
  const cache = new Map()
  const get = (rel) => {
    if (cache.has(rel)) return cache.get(rel)
    let buf = null
    if (readLeft > 0) { try { buf = read(rel) } catch { buf = null } } else if (onSkip) onSkip(rel)
    if (buf && buf.length > Math.min(max, readLeft)) { buf = null; if (onSkip) onSkip(rel) }
    if (buf) readLeft -= buf.length
    cache.set(rel, buf)
    return buf
  }
  /** 花预算：够就扣掉；不够的告诉调用方（rel：哪个文件没放进去） */
  const spend = (n, rel) => { if (n > budget) { if (onSkip && rel) onSkip(rel); return false } budget -= n; return true }
  const typeOf = (rel) => {
    const t = (MIME[path.posix.extname(rel).toLowerCase()] || 'application/octet-stream').replace(/;.*/, '')
    return /^text\//.test(t) ? `${t};charset=utf-8` : t
  }
  const encoded = new Map()
  /** 文件 → data: 地址（每用一次扣一次预算）；读不到、超了返回 '' */
  const dataOf = (rel) => {
    const buf = get(rel)
    if (!buf) return ''
    let d = encoded.get(rel)
    if (!d) { d = `data:${typeOf(rel)};base64,${buf.toString('base64')}`; encoded.set(rel, d) }
    return spend(d.length, rel) ? d : ''
  }
  /** 设计目录里的文件 → 素材网关的绝对地址（tail：原来地址里的 ?…#…） */
  const gateUrl = (rel, tail = '') => (gate && rel && !rel.startsWith('..') ? gate + rel.split('/').map(encodeURIComponent).join('/') + tail : '')
  const refTail = (url) => /[?#].*$/s.exec(String(url).trim())?.[0].replace(/[\s"'()<>\\]/g, encodeURIComponent) || ''
  const dataUrl = (from, url, sure = false) => {
    const ref = localRef(url)
    if (!ref) return url
    const rel = join(from, ref)
    if (!gate) return dataOf(rel) || url
    // 走网关的也读一遍：调用方按读过的文件认「这一屏用到了谁」，改了才知道要刷新（音视频太大，不读）
    const buf = sure || !/\.(?:mp4|webm|mov|m4v|mp3|wav|ogg|m4a)$/i.test(rel) ? get(rel) : null
    // 小图放进页面，省一次请求；带 #片段 的（SVG 精灵图）要靠地址取其中一块
    if (buf && DATA_IMG.test(rel) && buf.length < APP_IMG_MAX && !String(url).includes('#')) return dataOf(rel) || gateUrl(rel, refTail(url))
    // 写着模板占位（{{cover}}、${src}）又没有这个文件的，不是真地址
    if (!buf && (sure || /[{}$<>|\\^`"'+\s]/.test(ref))) return url
    return gateUrl(rel, refTail(url)) || url
  }
  // 样式表里的 url(…) 和 @import（bare：url() 不加引号，行内 style 用——base64 里没有引号、括号、空白）
  let imported = 0 // 展开过几个 @import：展开后的 <style> 里分不清哪条声明原来在哪个文件
  const css = (text, from, depth = 0, bare = false, hoistOut = null) => expandImports(String(text),
    (url, childHoist) => {
      const ref = localRef(url)
      if (!ref) return null
      if (depth >= MAX_DEPTH) return gateUrl(join(from, ref)) ? { url: gateUrl(join(from, ref), refTail(url)) } : null
      const rel = join(from, ref)
      const buf = get(rel)
      if (!buf || !spend(buf.length, rel)) return gateUrl(rel) ? { url: gateUrl(rel, refTail(url)) } : null
      imported++
      return css(buf.toString('utf8').replace(/^\ufeff/, ''), rel, depth + 1, false, childHoist)
    },
    part => part.replace(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^"')\s]+))\s*\)/gi, (m, u1, u2, u3) => {
      const url = u1 ?? u2 ?? u3
      const d = dataUrl(from, url)
      return d === url ? m : bare ? `url(${d})` : `url("${d}")`
    }),
    hoistOut)

  // ES 模块：入口和依赖都换成 data:，模块里相对的 import 改写成原预览地址的绝对 URL，再用 importmap 把这些地址映射到 data:
  // data: 模块不能解析相对路径；有 <base> 时行内模块靠它算出 importmap 里的地址。页面自己有 importmap 就不动模块。
  const root = base ? new URL('../'.repeat(String(key).split('/').length - 1) || './', base) : null
  const modules = !gate && !!root && !/<script\b[^>]*\btype\s*=\s*["']?importmap/i.test(html)
  const absOf = (rel) => new URL(rel.split('/').map(encodeURIComponent).join('/'), root).href
  const mods = new Map() // 绝对地址 → data:（'' = 正在处理 / 没打成）
  const moduleImports = (text, from, rewrite) => text.replace(IMPORT_RE, (m, pre, q, spec) => {
    const ref = relSpec(spec)
    if (!ref) return m
    const dep = join(from, ref)
    mod(dep)
    return rewrite ? `${pre}${q}${absOf(dep)}${q}` : m
  })
  const mod = (rel) => {
    const abs = absOf(rel)
    if (mods.has(abs)) return mods.get(abs)
    if (mods.size >= MAX_MODULES) return ''
    const buf = get(rel)
    if (!buf) return ''
    mods.set(abs, '')
    const text = moduleImports(buf.toString('utf8'), rel, true) + `\n//# sourceURL=${abs}\n` // 每个文件一个 data:（内容一样的两个文件也是两个模块），报错时也看得出是哪个文件
    const d = `data:text/javascript;charset=utf-8;base64,${Buffer.from(text).toString('base64')}`
    if (!spend(d.length, rel)) { mods.delete(abs); return '' }
    mods.set(abs, d)
    return d
  }

  const sprites = new Map() // <use href="icons.svg#x"> 用到的 SVG 文件 → { pre: id 前缀, text }

  // —— 画布模式的脚本 ——
  // 正文先收起来、最后放回：后面找图片标签的正则不能碰内联进来的脚本
  const codes = []
  const late = [] // defer / async 的：挪到 </body> 前按原来的顺序放
  let sawModule = false
  const mark = `ds-code-${Math.random().toString(36).slice(2)}-`
  const stash = (text) => `<!--${mark}${codes.push(text) - 1}-->`
  const unstash = (text) => { for (let i = 0; i < 2; i++) text = text.replace(new RegExp(`<!--${mark}(\\d+)-->`, 'g'), (m, n) => codes[n]); return text }
  /** 经典脚本里的 import('./x.js')：内联后没有自己的地址，改成绝对的 */
  const lazyImports = (text, from) => (gate ? text.replace(/(\bimport\s*\(\s*)(["'])(\.{0,2}\/[^"'\n]+)\2/g, (m, a, q, spec) => `${a}${q}${gateUrl(join(from, localRef(spec)), refTail(spec)) || spec}${q}`) : text)
  /** 脚本字符串里写死的 <img src="a.png">：真有这个文件才换 */
  const imgText = (text) => text.replace(/(<(?:img|source|video|audio)\b[^<>]*?\s(?:src|poster)\s*=\s*)(\\?["'])([^"'\\<>{}$+\s]+)\2/gi, (m, a, q, u) => `${a}${q}${dataUrl(key, u, true)}${q}`)
  const attrOf = (attrs, name) => { const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>"']+))`, 'i').exec(attrs); return m ? unAttr(m[1] ?? m[2] ?? m[3]) : null }
  const dropAttr = (attrs, ...names) => names.reduce((s, name) => s.replace(new RegExp(`(^|\\s)${name}(?:\\s*=\\s*(?:"[^"]*"|'[^']*'|[^\\s>"']+))?(?=\\s|/|$)`, 'gi'), '$1'), attrs).replace(/\s+$/, '').replace(/\s{2,}/g, ' ')
  /** 网关上的模块自己会去取依赖，这里只顺着读一遍，让调用方知道用到了哪些文件 */
  const traced = new Set()
  const trace = (rel) => {
    if (traced.has(rel) || traced.size >= MAX_MODULES) return
    traced.add(rel)
    const buf = get(rel)
    if (buf) for (const m of buf.toString('utf8').matchAll(IMPORT_RE)) { const ref = relSpec(m[3]); if (ref) trace(join(rel, ref)) }
  }
  const appScript = (attrs, body) => {
    const type = (attrOf(attrs, 'type') ?? '').trim()
    const isModule = /^module$/i.test(type)
    const src = attrOf(attrs, 'src')
    const ref = localRef(src)
    if (isModule) sawModule = true
    if (src === null) {
      if (isModule) return stash(`<script${attrs}>${inlineJs(gate ? body.replace(IMPORT_RE, (m, a, q, spec) => { const ref = relSpec(spec); if (!ref) return m; trace(join(key, ref)); return `${a}${q}${gateUrl(join(key, ref), refTail(spec)) || spec}${q}` }) : modules ? moduleImports(body, key, true) : body)}</script>`)
      return stash(JS_TYPE.test(type) ? `<script${attrs}>${inlineJs(imgText(lazyImports(body, key)))}</script>` : `<script${attrs}>${body}</script>`)
    }
    if (!ref) return stash(`<script${attrs}>${body}</script>`) // 外网的原样留着
    const rel = join(key, ref)
    const url = gateUrl(rel, refTail(src))
    const linked = (href, more = '') => stash(`<script${dropAttr(attrs, 'src', 'crossorigin')} src="${escAttr(href)}"${more}>${body}</script>`)
    if (isModule) {
      if (url) trace(rel)
      // 没有网关时：宿主的 CSP 多半不放行 data: 脚本，行内的放行。不靠别的文件的（打包好的多是这样）直接写进页面
      const buf = url ? null : get(rel)
      const text = buf ? buf.toString('utf8') : ''
      if (buf && ![...text.matchAll(IMPORT_RE)].some((m) => relSpec(m[3])) && spend(buf.length, rel)) {
        return stash(`<script${dropAttr(attrs, 'src', 'integrity', 'crossorigin')} data-dsh-src="${escAttr(src)}">${inlineJs(text).replace(/^\s*\/\/[#@] sourceMappingURL=.*$/gm, '')}\n//# sourceURL=${encodeURI(rel)}\n</script>`)
      }
      return linked(url || (modules && mod(rel)) || src, ' crossorigin="anonymous"')
    }
    if (!JS_TYPE.test(type) || /(?:^|\s)nomodule(?=[\s=/]|$)/i.test(attrs)) return linked(url || dataOf(rel) || src)
    const wait = /(?:^|\s)(?:defer|async)(?=[\s=/]|$)/i.test(attrs)
    const buf = get(rel)
    // 排在模块后面的 defer 要等模块跑完，内联了就抢到前面去了；靠 document.currentScript.src 找资源的经典包走网关保留 src
    const rawJs = buf ? buf.toString('utf8') : ''
    if (!buf || (wait && sawModule) || (url && /\bcurrentScript\b/.test(rawJs)) || !spend(buf.length, rel)) return linked(url || dataOf(rel) || src)
    const text = inlineJs(imgText(lazyImports(rawJs, rel))).replace(/^\s*\/\/[#@] sourceMappingURL=.*$/gm, '')
    const code = stash(`<script${dropAttr(attrs, 'src', 'defer', 'async', 'integrity', 'crossorigin')} data-dsh-src="${escAttr(src)}">${text}\n//# sourceURL=${encodeURI(rel)}\n</script>`)
    if (!wait) return code
    late.push(code)
    return ''
  }
  const src0 = !app ? String(html) : String(html)
    .replace(/<!--[\s\S]*?-->|<base\b(?:[^>"']|"[^"]*"|'[^']*')*>|<script\b((?:[^>"']|"[^"]*"|'[^']*')*)>([\s\S]*?)<\/script\s*>/gi,
      (m, attrs, body) => (attrs === undefined ? (/^<base/i.test(m) ? '' : m) : appScript(attrs, body)))
    // 没加引号的地址：后面那几步只认带引号的
    .replace(/<!--[\s\S]*?-->|<(?:img|source|video|audio|input|image|embed|track|link|iframe|use)\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi,
      (m) => (m.startsWith('<!--') ? m : m.replace(/(\s(?:src|poster|href|xlink:href)\s*=\s*)([^\s"'>]+)/gi, (x, a, u) => `${a}"${u}"`)))
    .replace(/(<iframe\b(?:[^>"']|"[^"]*"|'[^']*')*?\ssrc\s*=\s*)(["'])([^"']*)\2/gi, (m, a, q, u) => `${a}${q}${escAttr(dataUrl(key, unAttr(u)))}${q}`)

  let out = src0
    // 样式表：<link rel="stylesheet" href="x.css"> → <style>
    .replace(/<link\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi, (tag) => {
      if (!/\brel\s*=\s*["']?[^"'>]*stylesheet/i.test(tag)) {
        // 图标之类的 <link href> 换成 data:
        // 画布里 canonical、alternate 这类不是素材的不动
        if (gate && !/\brel\s*=\s*["']?[^"'>]*(?:icon|preload|prefetch|manifest)/i.test(tag)) return tag
        return tag.replace(/(\bhref\s*=\s*)(["'])([^"']*)\2/i, (m, a, q, u) => `${a}${q}${escAttr(dataUrl(key, u))}${q}`)
      }
      const m = /\bhref\s*=\s*(["'])([^"']*)\1/i.exec(tag) || /\bhref\s*=\s*([^\s>]+)/i.exec(tag)
      const href = m ? m[2] ?? m[1] : ''
      const ref = localRef(href)
      if (!ref) return tag
      const rel = join(key, ref)
      const buf = get(rel)
      // 备用样式表默认不生效，内联成 <style> 就生效了；放不下的也走网关
      if (gate && (/\brel\s*=\s*["']?[^"'>]*alternate/i.test(tag) || /\sdisabled(?=[\s=/>])/i.test(tag) || !buf || !spend(buf.length, rel))) {
        return tag.replace(m[0], () => `href="${escAttr(gateUrl(rel, refTail(href)) || href)}"`)
      }
      if (!gate && (!buf || !spend(buf.length, rel))) return tag
      const media = /\bmedia\s*=\s*(["'])([^"']*)\1/i.exec(tag)
      const n0 = imported
      const body = css(buf.toString('utf8').replace(/^\ufeff/, ''), rel).replace(/<\/style/gi, '<\\/style')
      // data-imports：里面展开了 @import（试穿认不出变量原来写在哪个文件，不写回）
      return `<style data-href="${escAttr(href)}"${imported > n0 ? ' data-imports' : ''}${media ? ` media="${escAttr(media[2])}"` : ''}>${body}</style>`
    })
    // 页面里的 <style>：url() 相对这一屏
    .replace(/(<style\b(?:[^>"']|"[^"]*"|'[^']*')*>)([\s\S]*?)(<\/style\s*>)/gi, (m, a, body, b) => (/\bdata-href=/.test(a) ? m : a + css(body, key) + b))
    // 脚本：本地的经典脚本换成 src="data:…"（defer、async、执行顺序都和原来一样）；模块见上
    .replace(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi, (m, attrs, body) => {
      const s = /\bsrc\s*=\s*(["'])([^"']*)\1/i.exec(attrs) || /\bsrc\s*=\s*([^\s>"']+)/i.exec(attrs)
      const isModule = /\btype\s*=\s*["']?module\b/i.test(attrs)
      if (isModule && !modules) return m
      if (!s) {
        if (!isModule) return m
        const imports = moduleImports(body, key, injectBase === false)
        return injectBase === false ? `<script${attrs}>${imports}</script>` : m
      }
      const ref = localRef(s[2] ?? s[1])
      if (!ref) return m
      const rel = join(key, ref)
      const d = isModule ? mod(rel) : dataOf(rel)
      return d ? `<script${attrs.replace(s[0], `src="${d}"`)}>${body}</script>` : m
    })
    // 图片、视频、音频、SVG 里的 image
    // 原来的 src 留在 data-dsh-src（体检比外框指纹时按它：换了张图也认得出）
    // 属性值里的 > 不算标签结束（<source media="(width >= 900px)" srcset=…>）；跳过 HTML 注释，避免注释掉的旧图吃掉预算
    .replace(/<!--[\s\S]*?-->|(<(?:img|source|video|audio|input|image|embed|track)\b(?:[^>"']|"[^"]*"|'[^']*')*>)/gi, (all, tag0) => {
      if (!tag0) return all
      let orig = null
      let origSet = null
      const tag = tag0
        // 属性值先解实体（a.png?x=1&amp;y=2）再找文件；没换成 data: 的原样不动（不二次转义）
        .replace(/(\s(?:src|poster|href|xlink:href)\s*=\s*)(["'])([^"']*)\2/gi, (m, a, q, u) => {
          const raw = unAttr(u)
          const d = dataUrl(key, raw)
          if (d === raw) return m
          if (orig === null && !/poster/i.test(a)) orig = [q, u]
          return `${a}${q}${escAttr(d)}${q}`
        })
        .replace(/(\ssrcset\s*=\s*)(["'])([^"']*)\2/gi, (m, a, q, u) => {
          const raw = unAttr(u)
          // 每张只换一次（dataUrl 每调一次都扣总量）
          const conv = srcsetParts(raw).map(([x, dsc]) => [dataUrl(key, x), x, dsc])
          if (conv.every(([dd, x]) => dd === x)) return m
          const d = conv.map(([dd, , dsc]) => [dd, dsc].filter(Boolean).join(' ')).join(', ')
          if (origSet === null) origSet = [q, u]
          return `${a}${q}${escAttr(d)}${q}`
        })
      const extra = (orig ? ` data-dsh-src=${orig[0]}${orig[1]}${orig[0]}` : '') + (origSet ? ` data-dsh-srcset=${origSet[0]}${origSet[1]}${origSet[0]}` : '')
      return extra ? tag.replace(/^<[a-z]+\b/i, (t) => `${t}${extra}`) : tag
    })
    // <use href="icons.svg#x">：浏览器不认 data: 的 <use>，把那个 SVG 文件放进页面，href 改成 #x
    .replace(/<use\b[^>]*>/gi, (tag0) => { let hit = false; const tag = tag0.replace(/(\s(?:href|xlink:href)\s*=\s*)(["'])([^"']*)\2/gi, (m, a, q, u) => {
      const i = u.indexOf('#')
      const ref = localRef(u)
      if (!ref || i < 0) return m
      const rel = join(key, ref)
      if (!sprites.has(rel)) {
        const buf = get(rel)
        const pre = `dsh${sprites.size + 1}-`
        const text = buf ? spriteOf(buf.toString('utf8').replace(/^\ufeff/, '').replace(/<\?xml[\s\S]*?\?>|<!DOCTYPE[^>]*>/gi, '').trim(), pre) : ''
        if (!/^<svg\b/i.test(text) || !spend(text.length, rel)) return m
        sprites.set(rel, { pre, text })
      }
      let id = u.slice(i + 1)
      try { id = decodeURIComponent(id) } catch { /* 原样 */ }
      hit = true
      return `${a}${q}#${escAttr(sprites.get(rel).pre + id)}${q}`
    })
      if (!hit) return tag
      // 原来的写法留在 data-dsh-href（href 优先，和浏览器一样）：体检比外框指纹时按它，换了别的文件里的同名图标也认得出
      const o = /\shref\s*=\s*(["'])([^"']*)\1/i.exec(tag0) || /\sxlink:href\s*=\s*(["'])([^"']*)\1/i.exec(tag0)
      return o ? tag.replace(/^<use\b/i, (t) => `${t} data-dsh-href=${o[1]}${o[2]}${o[1]}`) : tag
    })
    // 行内样式里的 url()：解开实体再处理，按原来的引号转义回去
    .replace(/(\sstyle\s*=\s*)(?:"([^"]*)"|'([^']*)')/gi, (m, a, dq, sq) => {
      const raw = dq ?? sq
      if (!/url\(/i.test(raw)) return m
      const v = css(unAttr(raw), key, 0, true).replace(/&/g, '&amp;')
      // 原来的写法留在 data-dsh-style（体检比外框指纹时按它）
      return dq != null ? `${a}"${v.replace(/"/g, '&quot;')}" data-dsh-style="${dq}"` : `${a}'${v.replace(/'/g, '&#39;')}' data-dsh-style='${sq}'`
    })
  if (app && late.length) {
    const i = out.toLowerCase().lastIndexOf('</body>')
    out = i >= 0 ? out.slice(0, i) + late.join('') + out.slice(i) : out + late.join('')
  }
  const head = []
  if (app && !lead.includes(APP_STORE_MARK)) head.push(appRuntime({ assetBaseUrl: gate, key })) // 要排在 CSP 后面、带 nonce 的由调用方放进 lead
  if (base && injectBase !== false) head.push(`<base href="${escAttr(base)}">`)
  if (lead) head.push(lead)
  const map = [...mods].filter(([, d]) => d)
  // 网关上的模块写 import '/js/x.js' 会丢掉能力码那一段：用 importmap 接回来（能力码下面的地址按更长的前缀留在原位）
  if (gate && sawModule) {
    const origin = new URL('/', gate).href
    const add = { [origin]: gate, [gate]: gate }
    const own = codes.findIndex((x) => /^<script\b[^>]*\btype\s*=\s*["']?importmap/i.test(x))
    if (own < 0) map.push(...Object.entries(add))
    else {
      try {
        const [, open, text] = /^(<script\b(?:[^>"']|"[^"]*"|'[^']*')*>)([\s\S]*)<\/script>$/i.exec(codes[own])
        const data = JSON.parse(text)
        const mapUrl = (spec) => {
          const r = localRef(spec)
          if (!r) return spec
          const u = gateUrl(join(key, r), refTail(spec))
          return u ? (spec.endsWith('/') && !u.endsWith('/') ? u + '/' : u) : spec
        }
        const fixed = (o) => Object.fromEntries(Object.entries(o || {}).map(([k, v]) => [
          /^(?:\.{1,2}\/|\/)/.test(k) ? mapUrl(k) : k,
          typeof v === 'string' && localRef(v) ? mapUrl(v) : v,
        ]))
        const scopes = Object.fromEntries(Object.entries(data.scopes || {}).map(([k, v]) => [localRef(k) ? mapUrl(k) : k, fixed(v)]))
        codes[own] = `${open}${JSON.stringify({ ...data, imports: { ...add, ...fixed(data.imports) }, ...(data.scopes ? { scopes } : {}) }).replace(/</g, '\\u003c')}</script>`
      } catch { /* 写坏的 importmap 浏览器也不认 */ }
    }
  }
  if (map.length) head.push(`<script type="importmap">${escScript(JSON.stringify({ imports: Object.fromEntries(map) }))}</script>`)
  if (head.length) out = (lead.includes('http-equiv="Content-Security-Policy"') ? insertFirst : headInsert)(out, head.join(''))
  const sprite = sprites.size ? `<div aria-hidden="true" style="position:absolute;width:0;height:0;overflow:hidden">${[...sprites.values()].map((x) => x.text).join('')}</div>` : ''
  // picker 和本机预览一样放在 </body> 前（没有就放最后）
  if (sprite || tail) {
    const i = out.toLowerCase().lastIndexOf('</body>')
    out = i >= 0 ? out.slice(0, i) + sprite + tail + out.slice(i) : out + sprite + tail
  }
  return app ? unstash(out) : out
}

/**
 * 边写边看的一截页面：里面设计目录的地址换成素材网关的。只看标签和 url()，不读文件、不挪脚本——
 * 页面还没写完，下一截接在后面，位置不能动
 */
export function absolutize(text, { key, assetBaseUrl }) {
  if (!isAssetBase(assetBaseUrl)) return text
  const to = (url) => {
    const ref = localRef(unAttr(url))
    const rel = ref && !/[{}$<>|\\^`]/.test(ref) ? join(key, ref) : ''
    return rel && !rel.startsWith('..') ? assetBaseUrl + rel.split('/').map(encodeURIComponent).join('/') : url
  }
  return String(text)
    .replace(/<(img|source|video|audio|input|image|embed|track|link|script)\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi, (tag, name) => (
      /^link$/i.test(name) && !/\brel\s*=\s*["']?[^"'>]*(?:stylesheet|icon|preload)/i.test(tag) ? tag
        : tag.replace(/(\s(?:src|poster|href|xlink:href)\s*=\s*)(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi, (m, a, x, y, z) => `${a}"${escAttr(to(x ?? y ?? z))}"`)
          .replace(/(\ssrcset\s*=\s*)(["'])([^"']*)\2/gi, (m, a, q, u) => `${a}${q}${srcsetParts(u).map(([x, d]) => [to(x), d].filter(Boolean).join(' ')).join(', ')}${q}`)))
    .replace(/url\((["']?)([^"')\s]+\.(?:png|jpe?g|gif|webp|avif|svg|woff2?|ttf|otf)(?:[?#][^"')\s]*)?)\1\)/gi, (m, q, u) => `url(${q}${to(u)}${q})`)
}

/** picker 和它的配置，内联成一个 <script>（parents：右侧栏所在的那个源；href：这一屏原来的地址） */
export function inlinePicker(src, parent, href = '', nonce = '', sig = '', { app = false } = {}) {
  // app：对话里的原生画布。外层也是不透明的源，没有可比的 origin，picker 只按来源窗口认
  const cfg = JSON.stringify({ live: false, remote: true, href, sig, parents: parent ? [parent] : [], strict: !!nonce, ...(app ? { app: true } : {}) })
  return `<script${nonce ? ` nonce="${nonce}"` : ''}>window.__DSH_DESIGN__=${escScript(cfg)};\n${escScript(src)}</script>`
}

/**
 * 别人做的设计打包远程看：页面最前面放一条 CSP（只有带 nonce 的我们的脚本能跑，什么都不联网，表单交不出去）。
 * 打包后样式、图片都已经是 data: / 内联的，所以只放行 data: 和 blob:
 */
export function strictMeta(nonce, assetBaseUrl = '') {
  const gate = isAssetBase(assetBaseUrl) ? ' ' + assetBaseUrl : '' // 原生画布：图片、字体、样式走本机的只读网关
  const csp = `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'${gate}; img-src data: blob:${gate}; font-src data:${gate}; media-src data: blob:${gate}; connect-src 'none'; frame-src 'none'; child-src 'none'; worker-src 'none'; object-src 'none'; form-action 'none'; base-uri 'none'`
  return `<meta http-equiv="Content-Security-Policy" content="${csp}">`
}
