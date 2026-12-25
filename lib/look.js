/**
 * check_design / look_design 在无头浏览器里干的活（浏览器见 browser.js）：
 * 量哪几屏、按哪几种尺寸，每屏开一个那么大的页面量问题 / 截图，最后拼成给模型的一段字。
 *
 * 量的是什么都写清楚（哪屏、多宽多高、页面多高、固定栏离内容多远），不只回一句「没问题」：
 * 模型拿到的是测量结果，不用再自己搭检查页、开浏览器截图去核实。
 */

import fs from 'node:fs'
import path from 'node:path'
import { KIND_SIZE, KINDS as KIND_LIST, META_ALIAS, PAPER, minSide, sizeFits } from './kinds.js'
import { stateName } from './states.js'
import { strayOf } from './dev-login.js'
export { KIND_SIZE }

// 体检一次最多几个页面任务一起跑（#21：12 屏 × 4 尺寸一下全铺开会挤满事件循环；浏览器那边本来也只开 3 个页面）
const LOOK_PAR = 4
/** 最多 n 个一起跑，结果按原来的顺序 */
async function mapLimit(list, n, fn) {
  const out = new Array(list.length)
  let next = 0
  const run = async () => { while (next < list.length) { const i = next++; out[i] = await fn(list[i], i) } }
  await Promise.all(Array.from({ length: Math.min(n, list.length) }, run))
  return out
}

// 只给宽度时的高：常见真机的屏幕高；别的宽度按这一类默认的宽高比
const PHONE_H = { 320: 568, 360: 780, 375: 667, 390: 844, 393: 852, 402: 874, 412: 915, 414: 896, 428: 926, 430: 932, 440: 956 }
const TABLET_H = { 744: 1133, 768: 1024, 810: 1080, 820: 1180, 834: 1194, 1024: 1366, 1032: 1376 }

export const MAX_SCREENS = 12 // check_design 一次最多量几屏
export const MAX_SIZES = 4 // 最多几种尺寸
export const MAX_SHOTS = 4 // look_design 一次最多几张图
export const MAX_CROPS = 2 // check_design 一次最多附几张问题的局部截图

/** 页面里 <meta name="dsh-design" content="app"> / "poster 1080x1920" → { kind, size }（和右侧栏 client.js 的 parseMeta 一样） */
export function parseMeta(content) {
  const out = { kind: '', size: '' }
  for (const w of String(content || '').toLowerCase().split(/[\s,;]+/)) {
    if (!out.kind && (KIND_LIST.includes(w) || META_ALIAS[w])) out.kind = KIND_LIST.includes(w) ? w : META_ALIAS[w]
    const m = /^(\d{2,5})[x×*](\d{2,5})$/.exec(w)
    if (!out.size && m) out.size = `${m[1]}x${m[2]}`
  }
  return out
}

/** 'WxH' / 宽度数字 → [w, h]；不认识的给 null。每边最小按类型（kinds.js minSide：嵌入式 64，别的 100，和右侧栏一样） */
export function sizeOf(v, kind) {
  const s = String(v == null ? '' : v).trim().toLowerCase()
  const min = minSide(kind)
  let m = /^(\d{2,5})\s*[x×*]\s*(\d{2,5})$/.exec(s)
  if (m) {
    const w = +m[1], h = +m[2]
    return sizeFits(`${w}x${h}`, kind) ? [w, h] : null
  }
  m = /^(\d{2,5})(px)?$/.exec(s)
  if (!m) return null
  const w = +m[1]
  if (w < min || w > 8000) return null
  const [dw, dh] = KIND_SIZE[kind] || KIND_SIZE.web
  if ((kind === 'app' || kind === 'miniprogram') && PHONE_H[w]) return [w, PHONE_H[w]]
  if (kind === 'tablet' && TABLET_H[w]) return [w, TABLET_H[w]]
  if (kind === 'app' || kind === 'miniprogram' || kind === 'tablet' || kind === 'poster' || kind === 'slides' || kind === 'bigscreen' || PAPER[kind]) return sizeOf(`${w}x${Math.round((w * dh) / dw)}`, kind)
  return [w, dh]
}

// 定死画面的类型：页面比默认画幅大（写死了 1440×810 又没写进 meta）就按页面实际大小。比例不像一页的（几页竖着堆的）不算。图表：图多大画幅多大。
// 纸张（简历、单据证书）：竖版一律 A4（内容撑长了也不跟，不然导出的 PDF 不是 A4）；单据证书只认出横版证书，画幅就是横过来的 A4
const AUTO_RATIO = { slides: [1.2, 2.4], poster: [0.45, 2.5], diagram: [0.3, 4], bigscreen: [1.3, 4], document: [1.3, 1.6] }

/** 各屏量到的实际大小 → 'WxH'（都没比默认大：''）。和右侧栏 client.js 的 autoSize 一样 */
export function autoSize(list, kind) {
  const range = AUTO_RATIO[kind]
  if (!range) return ''
  const [dw, dh] = KIND_SIZE[kind]
  let W = 0, H = 0
  for (const n of list) {
    if (!Array.isArray(n)) continue
    const w = Math.ceil(+n[0]), h = Math.ceil(+n[1])
    if (!(w >= 200 && h >= 200 && w <= 4000 && h <= 6000)) continue
    if ((w <= dw && h <= dh) || w / h < range[0] || w / h > range[1]) continue
    W = Math.max(W, w)
    H = Math.max(H, h)
  }
  if (!W) return ''
  if (PAPER[kind]) return `${dh}x${dw}` // 横版证书：正好横过来的 A4，量到多大都不跟
  // 一组屏共用一个画幅：别的屏量不出比默认大（正好默认大小的也报不出来），画幅不能比默认小，不然它们被裁
  return list.length > 1 ? `${Math.max(W, dw)}x${Math.max(H, dh)}` : `${W}x${H}`
}

/** 设计稿是哪类、多大：preview_page 给的 → 页面里的 <meta name="dsh-design"> → 默认网页 */
// A numeric declaration or a desktop-window preset owns its viewport. A sibling's
// preview_page size is a legacy fallback, never the originating size of this page.
export function authoredSize(meta, kind) {
  return sizeOf(meta?.size, kind) || (meta?.kind === 'desktop' ? KIND_SIZE.desktop : null)
}

export function originalOf(snap, content) {
  const meta = parseMeta(content)
  const kind = meta.kind || (KIND_LIST.includes(snap.kind) ? snap.kind : 'web')
  const size = authoredSize(meta, kind) || sizeOf(snap.size, kind)
  return { kind, size: size || KIND_SIZE[kind], auto: !size && !!AUTO_RATIO[kind] }
}

export function designOf(snap, readHead) {
  let meta = { kind: '', size: '' }
  // 记着的画幅这个类型收不下（网页模板清单写了 160x80）：当没写，照样去读页面写的
  if (!snap.kind || !snap.size || !sizeOf(snap.size, snap.kind)) {
    try { meta = parseMeta(readHead() || '') } catch { /* 读不到就按默认 */ }
  }
  const kind = KIND_LIST.includes(snap.kind) ? snap.kind : meta.kind || 'web'
  const named = sizeOf(snap.size, kind) || sizeOf(meta.size, kind)
  const size = named || KIND_SIZE[kind]
  return !named && AUTO_RATIO[kind] ? { kind, size, auto: true } : { kind, size }
}

/** 本地 HTML 文件里 dsh-design 那个 meta 的内容（只读开头一段） */
export function designMeta(head) {
  const tag = /<meta\b[^>]*\bname\s*=\s*["']?dsh-design["']?[^>]*>/i.exec(head)
  const c = tag && /\bcontent\s*=\s*(["'])([^"']*)\1/i.exec(tag[0])
  return c ? c[2] : ''
}

export function metaOfFile(file) {
  let fd
  try {
    fd = fs.openSync(file, 'r')
    const buf = Buffer.alloc(16384)
    const n = fs.readSync(fd, buf, 0, buf.length, 0)
    const head = buf.subarray(0, n).toString('utf8')
    return designMeta(head)
  } catch {
    return ''
  } finally {
    if (fd != null) try { fs.closeSync(fd) } catch { /* 关过了 */ }
  }
}

/** 开发服务器上没摆出来的路由也能直接看（/table、/#/table）：现成项目几十个页面，不用为看一眼就摆到画布上 */
function routeScreen(snap, name) {
  if (!snap.target || snap.target.kind !== 'proxy' || !/^\/(?!\/)[^\s\\]{0,2000}$/.test(name)) return null
  try {
    const home = new URL(snap.url).origin
    const url = new URL(name, home)
    return url.origin === home && !url.pathname.startsWith('/__dsh_design__') ? { key: name, url: url.href, label: name } : null
  } catch { return null }
}

/** 先点开什么再看：屏名里带上，和没点开的分得清（复查时也各比各的） */
export function withClick(list, click) {
  const want = String(click || '').replace(/\s+/g, ' ').trim().slice(0, 80)
  const at = `（点开「${want}」）`
  return want ? list.map((sc) => ({ ...sc, ...(sc.state ? { base: (sc.base || sc.key) + at } : null), key: sc.key + at, label: '', click: want })) : list
}

/** 要量 / 截的几屏：names（文件名、路由、去掉 .html 的名字都认）挑出来，不给就全部；单页预览就是那一页 */
export function pickScreens(snap, names, max) {
  const all = snap.screens && snap.screens.length ? snap.screens : [{ key: snap.focus || '', url: snap.url, label: snap.label || '' }]
  if (!Array.isArray(names) || !names.length) return { list: all.slice(0, max), missing: [], more: Math.max(0, all.length - max) }
  const norm = (x) => String(x || '').trim().replace(/^\.?\//, '').replace(/\.html?$/i, '').toLowerCase()
  const list = []
  const missing = []
  for (const n of names.slice(0, 40)) {
    const raw = String(n || '').trim().replace(/^\.?\//, '')
    const hit = all.find((s) => s.key === raw || s.key === String(n || '').trim()) || all.find((s) => norm(s.key) === norm(n) || norm(s.label) === norm(n)) || routeScreen(snap, String(n || '').trim())
    if (!hit) missing.push(String(n).slice(0, 60))
    else if (!list.some((x) => x.key === hit.key)) list.push(hit)
  }
  return { list: list.slice(0, max), missing, more: Math.max(0, list.length - max) }
}

/** 截图的缩放：长边放大到 1024 像素左右，最多 2 倍（兼顾清晰度与上下文 token 成本） */
export const scaleFor = (w, h) => Math.max(1, Math.min(2, Math.round((1024 / Math.max(w, h)) * 100) / 100))

const READY = 'new Promise((r) => { const t = Date.now(); (function w() { if (window.__dshDesign || Date.now() - t > 4000) r(!!window.__dshDesign); else setTimeout(w, 50) })() })'

/**
 * 点开弹窗、下拉、标签页再看。真项目（page.quiet：连着开发服务器）里会改数据的按钮不替模型点；
 * 字上看不出来的（图标、「归档」…），点了以后要改数据的请求也拦下（page.guard）
 */
async function pressOn(page, want) {
  if (page.guard) await page.guard()
  const at = await page.eval(`window.__dshDesign.press(${JSON.stringify(want)}, ${!!page.quiet})`)
  if (at.risky) throw new Error(`「${at.risky}」看着会改数据，没点。要看它弹出来的样子，请用户在右侧栏里点`)
  if (at.off) throw new Error(`「${at.off}」是灰的，点不了`)
  if (at.miss) throw new Error(`没找到能点的「${want}」${at.miss.length ? `，页面上能点的有：${at.miss.join('、')}` : ''}`)
  if (!at.done) await page.click(at.x, at.y)
  await new Promise((r) => setTimeout(r, 80))
  const opened = await page.eval('window.__dshDesign.opened()').catch(() => [])
  if (page.quiet) await page.quiet()
  if (!(await page.eval(READY))) throw new Error(`点了「${want}」以后换成了别的页面，那一页截不了`)
  await page.eval('window.__dshDesign.still()')
  if (page.strays) for (const x of await page.strays().catch(() => [])) opened.push(x)
  return opened.slice(0, 3)
}

/** 开好一屏：等 picker 装上、字体图片载完；要深色就切过去；click：先点开什么（按钮上的字 / 选择器） */
export async function prepare(page, dark, click = '') {
  if (!(await page.eval(READY))) throw new Error('页面没装上设计台脚本（不是 HTML，或者载入出错）')
  if (page.quiet) {
    // 开发服务器的页面：数据回来了再量。等的时候页面自己跳走了（没登录 → 登录页），新的那页重新等脚本装好
    await page.quiet()
    if (!(await page.eval(READY))) throw new Error('页面没装上设计台脚本（不是 HTML，或者载入出错）')
    await page.eval('window.__dshDesign.settle()').catch(async () => { await page.eval(READY); await page.eval('window.__dshDesign.settle()') })
  } else await page.eval('window.__dshDesign.settle()')
  let darkOk = true
  if (dark) darkOk = await page.eval('window.__dshDesign.dark(true)')
  let info = await page.eval('window.__dshDesign.info()')
  let after = ''
  if (click && !(page.quiet && info.gate)) { // 停在登录页：先说登录的事
    const was = (page.asked || []).length
    const opened = await pressOn(page, click)
    after = afterText({ held: page.held || [], asked: (page.asked || []).slice(was), opened, away: page.away || [] })
    if (dark) await page.eval('window.__dshDesign.dark(true)')
    info = await page.eval('window.__dshDesign.info()')
  }
  return { info, darkOk, after }
}

/** 点开以后出了什么岔子：拦下的请求、系统提示框、想开的新窗口 */
function afterText({ held, asked, opened, away }) {
  return [
    held.length ? `点了以后页面要发 ${held.join('、')}，像是会改数据，拦下了（页面上要是报错或者没数据，就是因为这个）` : '',
    asked.length ? `弹了系统提示框${asked.map((x) => `「${x.text}」${x.sure ? '（没替用户点确定）' : ''}`).join('、')}` : '',
    opened.length ? `它要开新窗口 ${opened.join('、')}，没跟过去（是个页面、想看的话在 screens 里写这个路由）` : '',
    away.length ? `它要跳到 ${away.join('、')}，没跟过去（是个页面、想看的话在 screens 里写这个路由）` : '',
  ].filter(Boolean).map((x) => '；' + x).join('')
}

/** 没写尺寸的幻灯片 / 海报：开页面量一下，比默认画幅大就按页面实际大小（和右侧栏的画幅一样）。量不到就还是默认 */
export async function fitSize(browser, screens, kind, size) {
  const [w, h] = size
  const seen = await mapLimit(screens, LOOK_PAR, (sc) => browser.withPage({ url: sc.url, w, h }, async (page) => (await prepare(page, false)).info.natural).catch(() => null))
  return sizeOf(autoSize(seen, kind), kind) || size
}

/**
 * 量：每屏 × 每种尺寸开一个页面跑体检。
 * @returns [{ key, label, w, h, issues, metrics, error }]
 */
// 这几类问题由元素自己的哪项样式决定：量完顺手问一下是哪条规则，再找回文件和行号（模型不用再 grep）
const RULE_PROP = { contrast: 'color', tiny: 'font-size' }
const MAX_RULES = 12

/** 这一行（一屏或一屏的一个 state）该核对哪几条页面便签：state 专属的只在对应行，没绑 state 的每行都核对 */
export function annotsForScreen(annots, sc) {
  if (!annots) return null
  let list = annots.get(sc.key)
  if (!Array.isArray(list) && sc.base) list = annots.get(sc.base)
  if (!Array.isArray(list)) return null
  return sc.state ? list.filter((a) => !a.state || a.state === sc.state) : list
}

export async function measureAll(browser, { screens, sizes, kind, dark, fetcher = globalThis.fetch, locate = null, annots = null }) {
  const jobs = []
  for (const sc of screens) for (const [w, h] of sc.checkSizes || sizes) jobs.push({ sc, w, h })
  const gone = new Map() // 地址 → Promise<是不是 404>（几屏、几种尺寸指着同一页只问一次）
  const isGone = (url) => {
    if (!gone.has(url)) {
      gone.set(url, (async () => {
        try {
          const r = await fetcher(url, { signal: AbortSignal.timeout(5000) })
          try { await r.body?.cancel() } catch { /* 不要内容 */ }
          return r.status === 404
        } catch { return false }
      })())
    }
    return gone.get(url)
  }
  const rows = await mapLimit(jobs, LOOK_PAR, async ({ sc, w, h }, i) => {
    const row = { key: sc.key, label: sc.label || sc.key, w, h, ...(sc.sizeSource && { sizeSource: sc.sizeSource }), issues: [], metrics: null, error: '', ...(sc.state ? { base: sc.base || sc.key, state: sc.state, stateLabel: sc.stateLabel || '' } : null) }
    try {
      await browser.withPage({ url: sc.url, w, h, dark }, async (page) => {
        const { info, darkOk, after } = await prepare(page, dark, sc.click)
        if (after) row.after = after
        if (info && info.title) row.title = String(info.title).slice(0, 40)
        // 开发服务器的页面自己跳走了：停在登录页的这一屏不量（量出来的是登录页的问题）
        if (page.quiet) row.stray = strayOf(sc.url, info)
        if (row.stray && row.stray.login && row.stray.moved) { row.error = `没登录，停在了 ${row.stray.at}`; return }
        if (dark && !darkOk) row.noDark = true
        if (page.pseudo) await page.pseudo().catch(() => 0) // 伪元素的真实框（量不到就按样式推）
        const r = await page.eval(`window.__dshDesign.check(${JSON.stringify(sc.checkKind || kind)})`)
        row.issues = Array.isArray(r && r.issues) ? r.issues : []
        row.metrics = (r && r.metrics) || null
        if (locate) {
          // 对比度、字号问元素自己；叠字问找到的原因（哪个元素的 margin / position）
          const ask = (it) => (it.cause && it.cause.sel && it.cause.prop ? [it.cause.sel, it.cause.prop] : RULE_PROP[it.type] && it.sel ? [it.sel, RULE_PROP[it.type]] : null)
          for (const it of row.issues.filter(ask).slice(0, MAX_RULES)) {
            const [sel, prop] = ask(it)
            const rule = await page.eval(`window.__dshDesign.ruleOf ? window.__dshDesign.ruleOf(${JSON.stringify(sel)}, ${JSON.stringify(prop)}) : null`).catch(() => null)
            if (rule && rule.inline) it.rule = { prop, inline: true }
            else if (rule && rule.sel) it.rule = { prop, sel: rule.sel, href: rule.href, n: rule.n, ...(rule.maybe ? { maybe: true } : {}) }
          }
        }
        // 跳转：每屏只在第一种尺寸上收一次（几种尺寸下链接一样）
        // 业务标注定位得到吗：也只在第一种尺寸上核对（annots：屏的文件名 → 这一屏的标注；关着是 null）
        const anList = i % sizes.length === 0 ? annotsForScreen(annots, sc) : null
        if (anList) row.annots = await page.eval(`window.__dshDesign.annots ? window.__dshDesign.annots(${JSON.stringify(anList)}) : null`).catch(() => null)
        // 开发服务器的不查：「发货」「通过」常就是一个链接，去打开它等于替用户点了；多数后台没登录也只会转去登录页，查不出什么
        if (i % sizes.length === 0 && fetcher && !page.quiet) row.links = await page.eval('window.__dshDesign.links ? window.__dshDesign.links() : []').catch(() => [])
      })
    } catch (e) {
      row.error = String((e && e.message) || e).slice(0, 160)
    }
    return row
  })
  // 规则 → 文件和行号（一次问完）
  if (locate) {
    const withRule = rows.flatMap((r) => r.issues.filter((it) => it.rule && it.rule.sel))
    if (withRule.length) {
      let found = []
      try { found = await locate(withRule.map((it) => it.rule)) } catch { found = [] }
      withRule.forEach((it, i) => { if (found[i] && found[i].file) Object.assign(it.rule, { file: found[i].file, line: found[i].line || 0 }) })
    }
  }
  // 跳到不存在的页面（404）：算在这一屏每种尺寸上（不是某个尺寸才有的问题）。
  // 一页多状态（#30）：同一屏的几个状态里同一个坏链接只报在头一个报出它的状态上
  const deadOf = new Map() // 屏 → 报过的坏链接
  for (const sc of screens) {
    const first = rows.find((r) => r.key === sc.key && Array.isArray(r.links))
    if (!first) continue
    const dead = []
    const seen = new Set()
    const base = sc.base || sc.key
    if (!deadOf.has(base)) deadOf.set(base, new Set())
    const told = deadOf.get(base)
    let again = 0
    for (const l of first.links.slice(0, 40)) {
      if (!l || typeof l.path !== 'string' || seen.has(l.path)) continue
      seen.add(l.path)
      if (told.has(l.path)) { again++; continue }
      let url
      try { url = new URL(l.path.split('/').map(encodeURIComponent).join('/'), sc.url).href } catch { continue }
      if (await isGone(url)) { told.add(l.path); dead.push({ type: 'deadlink', sel: '', text: String(l.text || '').slice(0, 24), src: l.path.replace(/^\//, '') }) }
    }
    for (const r of rows) if (r.key === sc.key && !r.error) r.issues.push(...dead)
    first.linkCount = seen.size // 查了几个跳转（没问题也让模型知道查过）
    if (again) first.deadAgain = again // 前面那个状态已经报过的坏链接（这里不再列，但别说「都能打开」）
  }
  for (const r of rows) delete r.links
  return rows
}

/**
 * 截图：每屏一张（at = top 顶上一屏 / bottom 滚到底 / full 从上到下几屏），selector 只截那个元素。
 * @returns [{ key, label, w, h, at, part, of, jpg, note }]
 */
export async function shootAll(browser, { screens, size, at, selector, dark, kind = '', max = MAX_SHOTS }) {
  const [w, h] = size
  const scale = scaleFor(w, h)
  const out = []
  const perScreen = at === 'full' ? Math.max(1, Math.floor(max / Math.max(1, screens.length))) : 1
  await mapLimit(screens, LOOK_PAR, async (sc, si) => {
    const shots = []
    const base = { key: sc.key, label: sc.label || sc.key, w, h }
    try {
      await browser.withPage({ url: sc.url, w, h, scale, dark }, async (page) => {
        const { info, darkOk, after } = await prepare(page, dark, sc.click)
        // 小程序：每次截图前重画胶囊（滚动后顶栏可能变了色，胶囊黑白跟着重量）
        const shoot = async (opts) => {
          if (kind === 'miniprogram') await page.eval("window.__dshDesign.capsule('solid')").catch(() => null)
          if (kind === 'desktop') await page.eval("window.__dshDesign.winctl('solid')").catch(() => null)
          return page.shot(opts)
        }
        const title = info && info.title ? String(info.title).slice(0, 40) : ''
        const stray = page.quiet ? strayOf(sc.url, info) : null
        const note = { page: info ? info.page : 0, title, noDark: dark && !darkOk, ...(stray ? { stray } : null), ...(after ? { after } : null) }
        if (selector) {
          const r = await page.eval(`window.__dshDesign.rect(${JSON.stringify(String(selector).slice(0, 200))})`)
          if (!r || r.w < 1 || r.h < 1) { shots.push({ ...base, ...note, at: 'selector', error: `没找到「${selector}」或它没有大小` }); return }
          // 四周留 8px，但不伸出视口（元素比视口大就只截视口里那块）
          const pad = 8
          const vx = r.vx || 0, vy = r.vy || 0, vw = r.vw || w, vh = r.vh || h
          const x0 = Math.max(vx, r.x - pad), y0 = Math.max(vy, r.y - pad)
          const x1 = Math.min(vx + vw, r.x + r.w + pad), y1 = Math.min(vy + vh, r.y + r.h + pad)
          if (x1 - x0 < 1 || y1 - y0 < 1) { shots.push({ ...base, ...note, at: 'selector', error: `「${selector}」不在屏幕里` }); return }
          const clip = { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }
          shots.push({ ...base, ...note, at: 'selector', jpg: await shoot({ clip }) })
          return
        }
        if (at === 'bottom') {
          await page.eval("window.__dshDesign.scroll('end')")
          shots.push({ ...base, ...note, at, jpg: await shoot() })
          return
        }
        if (at === 'full') {
          // 段数超过能截的张数：截前面几段 + 最后一段（底栏压没压住内容在最后一段看），说明里写明跳过了哪些
          const cap = Math.min(perScreen, 4)
          const s0 = await page.eval('window.__dshDesign.scroll(0)')
          const of = (s0 && s0.of) || 1
          const parts = of <= cap ? [...Array(of).keys()] : [...[...Array(cap - 1).keys()], of - 1]
          for (const i of parts) {
            if (i) await page.eval(`window.__dshDesign.scroll(${i})`)
            shots.push({ ...base, ...note, at, part: i + 1, of, jpg: await shoot() })
          }
          return
        }
        shots.push({ ...base, ...note, at: 'top', jpg: await shoot() })
      })
    } catch (e) {
      shots.push({ ...base, at, error: String((e && e.message) || e).slice(0, 160) })
    }
    out[si] = shots
  })
  // 几屏都被挡在同一个登录页：留一张图就够了，别的只说一声
  const gates = new Set()
  return out.flat().filter(Boolean).map((s) => {
    if (!s.jpg || !s.stray || !s.stray.login || !s.stray.moved) return s
    if (!gates.has(s.stray.at)) { gates.add(s.stray.at); return s }
    const { jpg, ...rest } = s
    return { ...rest, error: `没登录，停在了 ${s.stray.at}，和上面那张一样` }
  })
}

/**
 * 被登录挡住的几屏：说清楚怎么办。登录状态只能由用户在右侧栏里给，模型别自己想办法绕
 * （实测过：不说清楚，模型会往人家项目里塞一个写死 Cookie 的临时页）
 */
export function loginNote(items) {
  const hit = items.filter((x) => x.stray && x.stray.login)
  if (!hit.length) return ''
  const uniq = (list) => [...new Set(list)]
  const away = hit.filter((x) => x.stray.moved), here = hit.filter((x) => !x.stray.moved)
  const said = [
    away.length ? `${uniq(away.map((x) => x.key)).join('、')} 停在了登录页（${uniq(away.map((x) => x.stray.at)).join('、')}），不是要看的页面` : '',
    here.length ? `${uniq(here.map((x) => x.key)).join('、')} 现在显示的是登录框（本来就是在改登录页的话不用管）` : '',
  ].filter(Boolean).join('；')
  return `⚠ 要登录才看得到：${said}。请用户在右侧「设计工作台」里把这个项目登录一次；登录后截图和检查会自动带上登录状态（只留在本机内存里）。等的时候读代码、定好怎么改，先别动源码（动了，登录后的页面就留不下「改前」的样子）。别往项目里加临时登录页、写死账号或改登录逻辑来绕过去。`
}

// 值得附图的问题（严重的、看图比看数字明白），越靠前越先截
const CROP_ORDER = ['covered', 'capsule', 'island', 'winctl', 'homebar', 'overlap', 'clipped', 'overflow', 'hscroll', 'img', 'contrast']

/** 两条问题挨得近（同一屏同一尺寸，元素上下差不到 48px、左右差不到 160px）：截一张图就都看得到 */
function nearby(a, b) {
  if (a.row !== b.row) return false
  const p = a.it.rect, q = b.it.rect
  if (!p || !q) return a.it.sel === b.it.sel
  const gy = Math.max(p.y, q.y) - Math.min(p.y + p.h, q.y + q.h)
  const gx = Math.max(p.x, q.x) - Math.min(p.x + p.w, q.x + q.w)
  return gy < 48 && gx < 160
}

/**
 * 挑要附图的问题：严重的、有元素的。同一个问题几种尺寸都有只截第一种；
 * 和已经挑了的挨得近的不另截，记在那张图上一起圈（一行字被底栏压住常常报好几条）；
 * 先每屏每类各挑一条，再按顺序补满
 */
export function pickCrops(rows, max = MAX_CROPS) {
  const cands = []
  const seen = new Set()
  const likes = likesIn(rows)
  rows.forEach((r, ri) => {
    if (r.error) return
    for (const it of r.issues) {
      const p = CROP_ORDER.indexOf(it.type)
      if (p < 0 || !(it.sev >= 2) || !it.sel) continue
      const k = `${r.key}|${issueKey(it, likes)}`
      if (seen.has(k)) continue
      seen.add(k)
      cands.push({ row: r, it, k, p, ri })
    }
  })
  // 同一类里先截最重的（压住 / 切掉得多的、对比度差得多的）
  const worse = (it) => (it.type === 'contrast' ? (it.need || 0) - (it.ratio || 0) : it.px || 0)
  cands.sort((a, b) => a.p - b.p || worse(b.it) - worse(a.it) || a.ri - b.ri)
  const out = []
  const used = new Set()
  const kinds = new Set()
  for (const first of [true, false]) {
    for (const c of cands) {
      if (used.has(c)) continue
      // 同一个元素别的尺寸上的另一个问题：不另截（那张图上看不到这个尺寸的样子）
      if (out.some((p) => p.row !== c.row && p.row.key === c.row.key && p.it.sel === c.it.sel)) { used.add(c); continue }
      const host = out.find((p) => nearby(p, c))
      if (host) { host.also.push(c); used.add(c); continue }
      if (out.length >= max || (first && kinds.has(`${c.row.key}|${c.it.type}`))) continue
      out.push({ ...c, also: [] })
      used.add(c)
      kinds.add(`${c.row.key}|${c.it.type}`)
    }
  }
  return out
}

/** 标在红框上的数字（图上就看得出差多少） */
function labelOf(it) {
  switch (it.type) {
    case 'covered': return `压住 ${it.px}px`
    case 'capsule': return `挡住 ${it.px}px`
    case 'island': return `挡住 ${it.px}px`
    case 'winctl': return `挡住 ${it.px}px`
    case 'homebar': return `伸进 ${it.px}px`
    case 'overlap': return it.px ? `叠了 ${it.px}px` : ''
    case 'clipped': return `切掉 ${it.px}px`
    case 'overflow': return `伸出 ${it.px}px`
    case 'hscroll': return `伸出屏幕 ${it.px}px`
    case 'contrast': return `${it.ratio}:1`
    default: return ''
  }
}

/**
 * 严重问题的局部截图：按发现时的尺寸重开那一屏，把元素摆回出问题的样子，红框圈出来截那一块。
 * 截不成的（元素没了、页面变了）就不附。
 * @returns [{ n, k, ks, key, w, h, type, jpg }]（n 从 1 起，按挑的顺序；ks 是图里看得到的几条问题）
 */
export async function cropIssues(browser, rows, { screens, dark, kind = '', max = MAX_CROPS }) {
  const picks = pickCrops(rows, max)
  const urlOf = new Map(screens.map((s) => [s.key, s.url])), clickOf = new Map(screens.map((s) => [s.key, s.click]))
  const groups = new Map()
  for (const c of picks) {
    const g = `${c.row.key}|${c.row.w}x${c.row.h}`
    if (!groups.has(g)) groups.set(g, [])
    groups.get(g).push(c)
  }
  await Promise.all([...groups.values()].map(async (list) => {
    const { row } = list[0]
    if (!urlOf.has(row.key)) return
    try {
      await browser.withPage({ url: urlOf.get(row.key), w: row.w, h: row.h, scale: scaleFor(row.w, row.h), dark }, async (page) => {
        await prepare(page, dark, clickOf.get(row.key))
        for (const c of list) {
          const it = c.it
          const how = { sel: it.sel, other: it.type === 'overlap' ? it.otherSel || '' : '', edge: it.type === 'covered' ? it.edge || '' : '', hscroll: it.type === 'hscroll', also: c.also.map((x) => x.it.sel), label: labelOf(it) }
          const at = await page.eval(`window.__dshDesign.crop ? window.__dshDesign.crop(${JSON.stringify(how)}) : null`).catch(() => null)
          if (!at || !(at.w >= 1 && at.h >= 1)) continue
          // 小程序：滚到问题那儿以后再画胶囊（半透明，透出被挡住的东西；黑白按这时的顶栏）
          if (kind === 'miniprogram') await page.eval("window.__dshDesign.capsule('ghost')").catch(() => null)
          if (kind === 'desktop') await page.eval("window.__dshDesign.winctl('ghost')").catch(() => null)
          c.jpg = await page.shot({ clip: { x: at.x, y: at.y, width: at.w, height: at.h } })
          // 挨着的那几条：真在图里才算「看图几」
          c.ks = [c.k, ...c.also.filter((_, i) => at.inside && at.inside[i]).map((x) => x.k)]
          c.upper = at.upper || ''
        }
      })
    } catch { /* 截不成就不附，清单照样给 */ }
  }))
  return picks.filter((c) => c.jpg).map((c, i) => ({ n: i + 1, k: c.k, ks: c.ks || [c.k], key: c.row.key, w: c.row.w, h: c.row.h, type: c.it.type, upper: c.upper || '', jpg: c.jpg }))
}

// ── 给模型的字 ────────────────────────────────────────────────────────────

const TYPE = {
  hscroll: '超出屏幕', clipped: '文字被截断', overflow: '文字超出框', overlap: '文字叠在一起', contrast: '对比度不够', tap: '点击区太小',
  tiny: '字太小', img: '图片没加载出来', imgalt: '图片缺 alt 说明', fonts: '字号太杂', distort: '图片被拉变形', long: '一行太长', wrap: '文字被挤断行',
  covered: '被固定栏压住', tight: '离固定栏太近', jserr: '页面脚本报错', missing: '文件没载出来', deadlink: '跳到的页面不存在', mockmiss: '模拟数据里没有这个字段',
  capsule: '被小程序胶囊挡住', island: '被灵动岛挡住', homebar: '伸进底部横条区', tabbar: '标签栏项太多', navbar: '没有导航栏', viewport: '缺少 viewport 标签', fakeshell: '页面自画了系统外壳',
  winctl: '被窗口按钮挡住', dgsize: '图比画幅大', dgli: '导图节点写法不对', dgmany: '一层放太多', dgdepth: '导图层级太深', dgpos: '图表节点用了绝对定位', dgbar: '横条超出时间轴', dgtext: '节点字太多', dgsmall: '字偏小', dglink: '箭头没对着模块', frame: '外壳被改动',
  emfit: '整屏放不下', emfx: '板子上画不出来', emfont: '字体太多', emweight: '字重太多',
  pagefit: '固定画幅整页放不下', margin: '页边距太窄', emlayout: '邮件用了 flex/grid', emtable: '邮件未用表格布局',
}
const EDGE = { top: '顶栏', bottom: '底栏' }
const EMFX = { backdrop: '毛玻璃（backdrop-filter）', filter: '滤镜（filter）', blend: '混合模式（mix-blend-mode）', tshadow: '文字阴影（text-shadow）', shadow: '多层、内阴影或大模糊阴影（box-shadow）', grad: '复杂渐变（径向、锥形、斜向或三种以上颜色）', '3d': '3D 变换', clip: '裁切形状（clip-path）', mask: '遮罩（mask）', textclip: '渐变裁切字（background-clip: text）', tstroke: '文字描边（text-stroke）', video: '视频背景（<video>）', layout: 'float / 多栏 / 竖排布局' }
const WHAT = { css: '样式表', script: '脚本', font: '字体', link: '文件', video: '视频', audio: '音频', source: '媒体', iframe: '内嵌页' }

const PROP = { color: '文字颜色', 'font-size': '字号', position: '定位' }
/** 问题由哪条样式规则决定、在哪个文件第几行（找得到才写） */
function whereRule(r) {
  if (!r) return ''
  const name = PROP[r.prop] || `${r.prop} `
  if (r.inline) return `；${name}写在元素的行内 style 上`
  if (!r.sel) return ''
  const at = r.file ? `，${r.file}${r.line ? ` 第 ${r.line} 行` : ''}` : ''
  return `；${name}${r.maybe ? '大概' : ''}由 ${r.sel} 决定${at}`
}

/** 叠字可能的原因：{ sel, prop, value } → 「（可能是 X 的 margin-top: -26px）」 */
function causeText(c) {
  if (!c || !c.sel) return ''
  if (c.prop === 'position') return `（可能是 ${c.sel} 用了绝对定位 position: ${c.value}）`
  if (c.prop === 'transform') return `（可能是 ${c.sel} 用 transform 挪了位置）`
  return `（可能是 ${c.sel} 的 ${c.prop}: ${c.value}）`
}

/** 一条问题的具体数字 */
export function detailOf(it, existing = false) {
  switch (it.type) {
    case 'hscroll': return `伸出屏幕 ${it.px}px（把固定宽改为 max-width: 100% / 100%，长数字或网址加 overflow-wrap: anywhere）`
    case 'clipped': return `被切掉 ${it.px}px（放宽容器、去掉写死的 height/overflow: hidden 或改用 flex-wrap，别靠缩小字号硬塞）`
    case 'overflow': return `伸出框 ${it.px}px（放宽容器、允许折行或改短文案，别靠缩小字号硬塞）`
    case 'overlap': return `和 ${it.other}${it.otherText ? `「${String(it.otherText).slice(0, 20)}」` : ' '}叠在一起，改用正常流/gap 排布${causeText(it.cause)}`
    case 'deadlink': return `指向 ${it.src}，这个文件不存在（404）：补上这一屏，或改成已有的屏`
    case 'contrast': return `${it.fg} 配 ${it.bg}，${it.ratio}:1（要 ≥ ${it.need}:1；${existing ? '优先改项目里定义这个颜色的变量' : '优先调整 tokens.css 里的文字/辅助灰变量'}，大图上加半透明压暗层）`
    case 'tap': return it.flat ? `${it.w}×${it.h}，按钮被压扁了，边框贴着字：多半是盖样式时把上下内边距清成了 0，补回来（至少 ${it.min} 高）` : `${it.w}×${it.h}（至少 ${it.min}×${it.min}；加 padding 或 min-height 扩充点击区，不必放大图标）`
    case 'tiny': return `${it.size}px（至少 ${it.min}px）`
    case 'img': return String(it.src || '')
    case 'imgalt': return `${it.src || '图片'} 缺少 alt 属性（内容图写简短描述，纯装饰图加 alt="" aria-hidden="true"）`
    case 'fonts': return `一屏用了 ${(it.sizes || []).length} 种字号：${(it.sizes || []).join(' / ')}${it.max === 4 ? '（嵌入式屏幕最多 4 种：每个字号要单独转一份字库，占 Flash；相近的并成一档）' : ''}`
    case 'distort': return `原图 ${it.nw}×${it.nh}，显示成 ${it.w}×${it.h}（用 object-fit: cover 或改尺寸）`
    case 'long': return `一行约 ${it.chars} 字（最好 ≤ ${it.max}；正文容器加 max-width: 36em 或 65ch）`
    case 'wrap': return `折成了 ${it.lines} 行（给它更多宽度、white-space: nowrap 或缩短文字）`
    case 'covered': return `${it.edge === 'top' ? '没滚时' : '滚到底还'}被${EDGE[it.edge] || ''} ${it.bar} 压住 ${it.px}px（给内容留出栏的高度：${it.edge === 'top' ? '顶上' : '底部'}至少再留 ${it.px + 16}px，用 ${it.edge === 'top' ? 'padding-top' : 'padding-bottom'}，栏是 fixed 时也可以用 scroll-padding）`
    case 'tight': return `离${EDGE[it.edge] || ''} ${it.bar} 只有 ${it.px}px（留 16px 以上）`
    case 'capsule': return `伸进右上角胶囊 ${it.px}px（胶囊是微信画的、页面盖不住，在 y 48–80、x ${it.x} 以右：顶栏右边空出这块，标题居中或靠左）`
    case 'island': return `被灵动岛挡住 ${it.px}px（灵动岛在屏幕顶上正中、y 11–45：状态栏中间空着，标题、按钮放到状态栏下面）`
    case 'homebar': return `底栏 ${it.bar} 里的字或图标伸进底部横条区 ${it.px}px（屏幕最下面 34px 留给横条：栏的底色铺下去，内容抬到它上面，设计稿里栏写 padding-bottom: 34px——预览里 env(safe-area-inset-bottom) 是 0，靠它让不出来，做成真代码时再换成 env()）`
    case 'tabbar': return `标签栏有 ${it.n} 项（最多 5 项；小程序 tabBar 超过 5 项微信直接报错）：留最常用的几项，其余放进「我的」或首页入口`
    case 'navbar': return `顶上 y ${it.t}–${it.b}（导航栏那条）是空的：小程序每屏都有导航栏——一级页放标题或品牌 / 搜索（让开右上角胶囊），二级页标题居中、左边加返回；启动页、全屏大图可以不管`
    case 'winctl': return it.os === 'win'
      ? `伸进右上角的最小化 / 最大化 / 关闭按钮 ${it.px}px（外壳画的、盖在页面上面，在最右边 138px、y 0–32：标题栏右边空出这块）`
      : `伸进左上角红绿灯 ${it.px}px（外壳画的、盖在页面上面，在 x 20–72、y 20–32：工具栏 / 侧栏顶上左边空出 80px，标题、按钮从 x 80 以后放）`
    case 'jserr': return `${it.msg}${it.src ? `（${it.src}${it.line ? `:${it.line}` : ''}）` : ''}`
    case 'missing': return `${WHAT[it.what] || '文件'} ${it.src} 载不出来（路径写错了，或者文件不在）`
    case 'mockmiss': return `用到了 ${it.paths}，mock.json 里没有（显示出来是空的）：拼错了就改对，漏写了就补进 mock.json`
    case 'frame': {
      const dsh = /^dsh\//.test(String(it.frame || ''))
      const from = dsh ? '技能目录 frames/dsh/' : '外壳库（~/.dsh/design-frames/）'
      if (it.what === 'asset') return `外壳的文件 ${it.got} 被改了（和外壳库里的不一样）：外壳的样式文件、assets/ 都只能原样复制（${from}）。重新复制一份盖回去，插件自己的样式、图放别的文件`
      if (it.what === 'nosig') return `外壳（${it.frame}）没登记，查不了有没有被改：先调 save_frame 把外壳存进外壳库，再从库里用复制命令原样复制进设计目录`
      return it.what === 'style'
        ? `外壳的样式被改了：${it.sel} 的 ${it.prop} 应该是 ${it.want}，现在是 ${it.got}。多半是插件样式写了 body / * / button 这种不带前缀的选择器，或者改了${dsh ? ' dsh-shell.css' : '外壳的样式文件'}：插件样式都从 [data-slot="main"] 开头，${dsh ? 'dsh-shell.css' : '外壳的样式文件'}从${from}重新原样复制`
        : `外壳（${it.frame}）的结构或文字被改了：外壳只能原样复制（${from}），插件只写 data-slot 里面。重新复制外壳，再把槽位里的内容放回去`
    }
    case 'emfit': return `页面有 ${it.h}px 高，屏幕只有 ${it.vh}px：板子上整屏不滚动，放不下的会被切掉。删减内容、改小间距，或拆到下一屏 / 标签页里；真要滚的列表放进固定高度、overflow: auto 的容器`
    case 'emfx': return `用了 ${(it.fx || []).map((c) => EMFX[c] || c).join('、')}：LVGL（单片机）画不出来或很慢，转代码时还原不了。换成纯色、上下 / 左右两色渐变、一层外阴影；要光感就用浅色块代替`
    case 'emfont': return `这屏用了 ${it.n} 种字体（${it.names}）：板子上每种字体、每个字号都要单独转字库，占 Flash。整套只用一种字体（数字可以多一种等宽数字字体）`
    case 'emweight': return `这屏用了 ${it.n} 种字重（${it.weights}）：嵌入式字库每多一种字重都翻倍占 Flash，收口到 2–3 档并避免 <b> 叠粗`
    case 'pagefit': return `页面有 ${it.h}px 高，固定画幅只有 ${it.vh}px：${it.kind} 应一页放得下、不滚动。精简内容、收紧间距，或拆到下一屏`
    case 'margin': return `内容离纸边只有 ${it.px}px（建议 ≥ ${it.min}px）：打印时贴边文字会被裁切，加大页边距`
    case 'emlayout': return `用了 display: ${it.display}：主流邮件客户端不兼容 flex/grid，请改用 <table> 布局`
    case 'emtable': return '未检测到 <table> 结构：邮件正文应放在 600px 居中表格内，兼容 Outlook / Apple Mail'
    case 'viewport': return '缺少 <meta name="viewport" content="width=device-width, initial-scale=1">：手机/多设备视口适配需要它'
    case 'fakeshell': return '页面顶部自画了假灵动岛：系统外壳由设计工作台自动绘制，请删除页面内自画外壳元素'
    case 'dgsize': return `图有 ${it.w}×${it.h}，画幅只有 ${it.vw}×${it.vh}：把 meta 改成 diagram ${it.w}x${it.h}（preview_page 的 size 也改），或者删减节点、改小间距`
    case 'dgli': return '字直接写在 li 里，或者 li 的第一个孩子不是 <span class="mm-node">：连线会对不上，改成 <li><span class="mm-node">…</span><ul>…</ul></li>'
    case 'dgmany': return it.what === 'box' ? `一行 ${it.n} 个框（最多 ${it.max} 个）：拆成两行，或者合并几个` : it.what === 'mod' ? `这一层 ${it.n} 个模块（最多 ${it.max} 个）：合并或拆两层` : it.what === 'side' ? `侧栏有 ${it.n} 栏（最多 ${it.max} 栏）：合并精简` : `这一层 ${it.n} 个分支（最多 ${it.max} 个）：合并几个、往下多分一层，或者拆成两张图`
    case 'dgdepth': return '思维导图超过 4 层：层级太深会挤爆画幅，请合并分支或拆成两张图'
    case 'dgpos': return '图表节点用了 position: absolute：位置和连线由 diagram.css 自动排布，请去掉绝对定位'
    case 'dgbar': return `从第 ${it.from} 段起占 ${it.span} 段，可时间轴只有 ${it.cols} 段（--cols）：改小 --span / --from，或者加大 --cols 并补上表头`
    case 'dgtext': return `${it.chars} 个字（最好 ≤ ${it.max}）：节点写关键词，补充放 <small>，或者拆成下一级`
    case 'dglink': return '这排箭头和上下两层的模块对不上：箭头个数和模块个数一样（空栏放 <i></i>）；层里的递进别插 dg-link，改成 <div class="ar-mods seq">（箭头画在空隙里）；挨着箭头的层别用 ar-group'
    case 'dgsmall': return `正文约 ${it.px}px，画幅 ${it.vw} 宽：贴进 Word（16 厘米宽）只有约 ${it.pt} 磅，看不清。正文放大到 ${it.need}px 左右（diagram.css 的字整体放大：.dg-page { --dg-scale: … }），或者把画幅改窄；放不下就删减、拆成两张图——加大画幅字一样小`
    default: return ''
  }
}

const sizeText = (w, h) => `${w}×${h}`
const nameOf = (r) => `${r.state ? stateName(r.base || r.key, r.state, r.stateLabel) : r.key}${r.title && r.title !== r.key ? `「${r.title}」` : ''}`

/** 一种尺寸下这一屏量出来的样子：页面多高、固定栏多高、离内容多远 */
function metricsLine(m, noScroll = false) {
  if (!m) return ''
  // 嵌入式屏幕整屏不滚动（体检报了「整屏放不下」）：别再说「要滚动，正常」
  const parts = [m.page > m.h + 1 ? `页面高 ${m.page}（比屏幕高，${noScroll ? '整屏放不下' : '要滚动，正常'}）` : `页面高 ${m.page}（一屏放得下）`]
  if (m.areas) parts.push(`里面有 ${m.areas} 块能单独滚的区域`)
  for (const b of m.bars || []) {
    const gap = b.gap == null ? '' : b.gap < 0 ? `，压住内容 ${-b.gap}px` : `，${b.edge === 'bottom' ? '滚到底时' : ''}离内容 ${b.gap}px`
    parts.push(`${EDGE[b.edge] || '栏'} ${b.name} 高 ${b.h}${gap}`)
  }
  return parts.join('；')
}

/**
 * 体检结果 → 给模型的字。同一屏几种尺寸都有的问题只列一次，只在部分尺寸出现的标上尺寸
 * @param rows measureAll 的结果
 */
// 一排元素同一个毛病，picker 只报头一个（like：同样的还有几处）：认的时候不分是第几行，换一个打头的还是同一条。
// 分组的办法和 picker 的 mergeAlike 一样：第几个、类名里的编号不算不同，表格的第几列算
const ALIKE = { contrast: (x) => `${x.fg}|${x.bg}|${x.need}`, tap: (x) => Math.min(x.w, x.h), tiny: (x) => x.size }
const plainSel = (s) => String(s || '').split(' > ').map((x) => (/^td\b/.test(x) ? x : x.replace(/:nth-of-type\(\d+\)/g, '')).replace(/\.[\w-]+/g, (m) => m.replace(/\d+/g, '#'))).join(' > ')
const likeLine = (it) => (it.like > 0 ? `；同样的还有 ${it.like} 处${it.likeText && it.likeText.length ? `（${it.likeText.map((x) => `「${x}」`).join('')}${it.like > it.likeText.length ? '…' : ''}）` : ''}，多半改同一条样式就都好了` : '')
const alikeKey = (it) => `${it.type}|${plainSel(it.sel)}|${ALIKE[it.type](it)}`
/** 这次合成过一条的那些：别的尺寸上没凑够三处、单独报的，也归到它头上 */
const likesIn = (rows) => new Set(rows.flatMap((r) => (r.issues || []).filter((it) => it.like > 0 && ALIKE[it.type]).map(alikeKey)))
/** 一条问题认得出是同一个（同一屏几种尺寸都有的只列一次） */
const issueKey = (it, likes) => (ALIKE[it.type] && likes.has(alikeKey(it)) ? alikeKey(it) : `${it.type}|${it.sel}|${it.text || ''}|${it.msg || ''}|${it.src || ''}`)
/**
 * 复查时比较用：同一个原因的叠字，叠在哪儿都算同一个；对比度、点击区、小字按「同一类元素里的第几个」认——
 * 颜色换了还不够的不算新出，修好一种、剩下一种的算修好一个。
 */
function compareKeys(issues) {
  const seen = new Map()
  return new Map(issues.map((it) => {
    if (it.type === 'overlap' && it.cause && it.cause.sel) return [it, `overlap|cause|${it.cause.sel}|${it.cause.prop}`]
    if (!ALIKE[it.type]) return [it, issueKey(it)]
    const g = `${it.type}|${plainSel(it.sel)}`, n = seen.get(g) || 0
    seen.set(g, n + 1)
    return [it, `${g}#${n}`]
  }))
}
const rowKey = (r, dark) => `${r.key}|${r.w}x${r.h}${dark ? '|dark' : ''}`

/** 这次量出来的（每屏每种尺寸一组问题），下次复查拿来比 */
export function issueSnapshot(rows, dark = false) {
  const out = new Map()
  // 合成一条的多记一个 #*：上次一排都有、这次只剩两处（单独报了），不算新出
  for (const r of rows) if (!r.error) out.set(rowKey(r, dark), new Set([...compareKeys(r.issues).values(), ...r.issues.filter((it) => it.like > 0).map((it) => `${it.type}|${plainSel(it.sel)}#*`)]))
  return out
}

export function formatMeasure(rows, { sizes, where, missing = [], more = 0, dark = false, prev = null, crops = [], existing = false, signed = false }) {
  const pics = new Map(crops.flatMap((c) => (c.ks || [c.k]).map((k) => [k, c])))
  const keys = [...new Set(rows.map((r) => r.key))]
  const likes = likesIn(rows)
  const cmp = new Map(rows.flatMap((r) => [...compareKeys(r.issues || [])]))
  // 同一屏里几处叠字是同一个原因（同一个元素的同一项样式）：并成一条（改一处就都好了）
  const sameCause = new Map() // 屏|问题 → 并到的那条
  for (const key of keys) {
    const first = new Map()
    for (const r of rows.filter((x) => x.key === key)) {
      for (const it of r.issues) {
        if (it.type !== 'overlap' || !it.cause || !it.cause.sel) continue
        const ck = `${it.cause.sel}|${it.cause.prop}`
        const k = `${key}|${issueKey(it, likes)}`
        if (!first.has(ck)) first.set(ck, k)
        else if (first.get(ck) !== k) sameCause.set(k, first.get(ck))
      }
    }
  }
  const n = new Set(rows.flatMap((r) => r.issues.map((it) => `${r.key}|${issueKey(it, likes)}`)).filter((k) => !sameCause.has(k))).size
  const failed = rows.filter((r) => r.error).length
  // 和上次同样的屏、同样的尺寸比：修好了几个、新出了几个（新的在清单里标出来）
  const fresh = new Set()
  const gone = new Set()
  const wasThere = new Set()
  const unsure = new Set() // 上次有、这次这个尺寸没量成：不知道还在不在
  const nowThere = new Set(rows.flatMap((r) => r.issues.map((it) => `${r.key}|${cmp.get(it)}`)))
  let compared = 0
  // 一页多状态（#30）：同一屏的坏链接只报在头一个状态上；这次和上次量的状态不一样时它会换个状态报，不算修好 / 新出
  const baseOf = (r) => r.base || r.key
  const deadMoved = (r, k, wasBefore) => {
    if (!k.startsWith('deadlink|') || !r.state) return false
    if (wasBefore) return rows.some((x) => !x.error && baseOf(x) === baseOf(r) && x.issues.some((it) => cmp.get(it) === k))
    const size = rowKey(r, dark).slice(r.key.length)
    return [...prev].some(([pk, set]) => pk.endsWith(size) && pk.slice(0, -size.length).replace(/\?state=[A-Za-z0-9_-]+$/, '') === baseOf(r) && set.has(k))
  }
  if (prev) {
    for (const r of rows) {
      const before = prev.get(rowKey(r, dark))
      if (!before) continue
      for (const k of before) if (!k.endsWith('#*')) (r.error ? unsure : wasThere).add(`${r.key}|${k}`)
      if (r.error) continue
      compared++
      const now = new Set(r.issues.map((it) => cmp.get(it)))
      for (const k of before) if (!k.endsWith('#*') && !now.has(k) && !deadMoved(r, k, true)) gone.add(`${r.key}|${k}`)
      for (const k of now) if (!before.has(k) && !before.has(k.replace(/#\d+$/, '#*')) && !deadMoved(r, k, false)) fresh.add(`${r.key}|${k}`)
    }
  }
  // 和「发现 N 个」同一个单位：一个问题在几种尺寸上都出现算一个。这屏别的尺寸上还在的不算修好，换了个尺寸出现的也不算新出
  const fixed = [...gone].filter((k) => !nowThere.has(k) && !unsure.has(k)).length
  for (const k of fresh) if (wasThere.has(k) || unsure.has(k)) fresh.delete(k)
  const sz = sizes.map(([w, h]) => sizeText(w, h)).join('、')
  const status = failed === rows.length
    ? '一次都没量成，这次检查没完成（原因见下）。'
    : n
      ? existing
        ? `发现 ${n} 个问题。这是现成的项目：这次改出来的、正在改的那几处要修；原来就有、和这次要求无关的别顺手改，收尾时列给用户${failed ? `（另有 ${failed} 次没量成，见下，检查不完整）` : ''}：`
        : `发现 ${n} 个问题，逐个改源文件，只动有问题的地方；颜色、字号能改设计变量就改设计变量${failed ? `（另有 ${failed} 次没量成，见下，检查不完整）` : ''}：`
      : failed
        ? `量成的都没问题，但有 ${failed} 次没量成（见下），这次检查不完整。`
        : '没发现问题：下面每屏每种尺寸都量过、都通过了（要滚动的屏看「滚到底时离内容」，是正数就没被压住）。'
  const coverage = rows.length === keys.length * sizes.length ? `${keys.length} 屏 × ${sizes.length} 种尺寸` : `${keys.length} 屏，共 ${rows.length} 个页面视口`
  const lines = [`用无头浏览器按真实尺寸量了 ${coverage}（${sz}${dark ? '，深色' : ''}）${where ? `，设计目录 ${where}` : ''}${signed ? '，带着右侧栏里的登录状态' : ''}。${status}`]
  const gated = loginNote(rows)
  if (gated) lines.unshift(gated)
  if (compared) lines.push(`比上次（同样的屏和尺寸）：修好 ${fixed} 个，新出 ${fresh.size} 个${fresh.size ? '（清单里标了「新」）' : ''}。`)
  if (crops.length) lines.push(`严重的问题附了 ${crops.length} 张局部截图（图 1${crops.length > 1 ? `–${crops.length}` : ''}，真实渲染，按发现时的尺寸和滚动位置截的；红框是出问题的元素，框上标了差多少；叠在一起的另一个是橙色虚线框${crops.some((c) => c.type === 'covered') ? '；被栏压住的那几张把栏调成了半透明，透出下面被压住的字' : ''}${crops.some((c) => c.type === 'capsule') ? '；小程序右上角的胶囊画成了半透明，透出下面被挡住的东西' : ''}；要看整屏用 look_design）。`)
  if (missing.length) lines.push(`没找到这几屏：${missing.join('、')}`)
  if (more) lines.push(`还有 ${more} 屏这次没量（一次最多 ${MAX_SCREENS} 屏，用 screens 挑着量）`)
  for (const key of keys) {
    const mine = rows.filter((r) => r.key === key)
    lines.push('', nameOf(mine.find((r) => r.title) || mine[0]) + (mine[0]?.sizeSource ? '（'+mine[0].sizeSource+'）' : ''))
    for (const r of mine) {
      if (r.error) lines.push(`  ${sizeText(r.w, r.h)}：没量成（${r.error}）`)
      else lines.push(`  ${sizeText(r.w, r.h)}：${metricsLine(r.metrics, (r.issues || []).some((it) => it.type === 'emfit' || it.type === 'pagefit'))}${r.noDark ? '；这一屏没有深色样式，量的是浅色' : ''}${r.stray ? (r.stray.moved ? `；页面自己跳到了 ${r.stray.at}` : '；量的是登录框') : ''}${r.after || ''}`)
    }
    const seen = new Map()
    for (const r of mine) {
      for (const it of r.issues) {
        const k = issueKey(it, likes), size = sizeText(r.w, r.h)
        if (!seen.has(k)) seen.set(k, { it, at: [] })
        else if ((it.like || 0) > (seen.get(k).it.like || 0)) seen.get(k).it = it // 哪个尺寸上合得最全就照哪个说
        if (!seen.get(k).at.includes(size)) seen.get(k).at.push(size)
      }
    }
    const ok = mine.filter((r) => !r.error).length
    const merged = new Map() // 并进来的叠字：并到的那条 → [问题]
    for (const [k, { it }] of seen) {
      const to = sameCause.get(`${key}|${k}`)
      if (to) merged.set(to, [...(merged.get(to) || []), it])
    }
    let i = 0
    for (const [k, { it, at }] of seen) {
      if (sameCause.has(`${key}|${k}`)) continue
      const tag = (fresh.has(`${key}|${cmp.get(it)}`) ? '[新] ' : '') + (at.length < ok && mine.length > 1 ? `[${at.join('、')}] ` : '')
      const what = [it.sel, it.text ? `「${it.text}」` : ''].filter(Boolean).join('')
      const pic = pics.get(`${key}|${k}`)
      const upper = pic && pic.k === `${key}|${k}` && pic.upper ? `；${pic.upper === 'self' ? `「${String(it.text || '').slice(0, 12)}」` : `「${String(it.otherText || '').slice(0, 12)}」`}画在上面` : ''
      const see = pic ? `（看图 ${pic.n}${at.length > 1 ? `，${sizeText(pic.w, pic.h)}` : ''}${upper}）` : ''
      const more = merged.get(`${key}|${k}`) || []
      const detail = more.length
        ? `和 ${it.other}「${String(it.otherText || '').slice(0, 20)}」叠在一起；${more.map((x) => `${x.sel}「${String(x.text || '').slice(0, 20)}」和 ${x.other}「${String(x.otherText || '').slice(0, 20)}」`).join('；')}也叠着，同一个原因${causeText(it.cause)}`
        : detailOf(it, existing)
      lines.push(`  ${++i}. ${tag}${TYPE[it.type] || it.type}${what ? `：${what}` : ''} — ${detail}${whereRule(it.rule)}${likeLine(it)}${see}`)
    }
    const lc = mine.find((r) => typeof r.linkCount === 'number')
    if (lc && lc.linkCount) {
      const dead = [...seen.values()].filter(({ it }) => it.type === 'deadlink').length
      const again = lc.deadAgain || 0
      const why = [dead ? '见上' : '', again ? `${again} 个前面的状态里报过了` : ''].filter(Boolean).join('；')
      lines.push(`  跳转：查了 ${lc.linkCount} 个，${dead + again ? `${dead + again} 个打不开（${why}）` : '都能打开'}`)
    }
  }
  return lines.join('\n') + '\n'
}

/** 截图的说明：第几张是哪屏、什么尺寸、哪一段 */
export function formatShots(shots, { where, missing = [], more = 0, kind = '', signed = false }) {
  const AT = { top: '顶上一屏', bottom: '滚到底', selector: '元素' }
  const lines = [`无头浏览器按真实尺寸截的图（真实渲染的像素）${where ? `，设计目录 ${where}` : ''}${signed ? '，带着右侧栏里的登录状态' : ''}：`]
  const gated = loginNote(shots)
  if (gated) lines.unshift(gated)
  let n = 0
  for (const s of shots) {
    const what = s.at === 'full' ? `第 ${s.part}/${s.of} 屏` : AT[s.at] || ''
    if (s.error) { lines.push(`- ${nameOf(s)} ${sizeText(s.w, s.h)} ${what}：没截成（${s.error}）`); continue }
    lines.push(`- 图 ${++n}：${nameOf(s)} ${sizeText(s.w, s.h)} ${what}${s.page ? `，页面高 ${s.page}` : ''}${s.noDark ? '，没有深色样式（截的是浅色）' : ''}${s.stray ? (s.stray.moved ? `，页面自己跳到了 ${s.stray.at}` : '，显示的是登录框') : ''}${s.after || ''}`)
  }
  for (const key of new Set(shots.filter((s) => s.at === 'full' && s.of > 1 && !s.error).map((s) => s.key))) {
    const mine = shots.filter((s) => s.key === key && s.at === 'full' && !s.error)
    const skipped = mine[0].of - mine.length
    if (skipped > 0) lines.push(`${key} 一共 ${mine[0].of} 段，中间 ${skipped} 段没截（要看就单截这一屏，或用 selector 截那一块）`)
  }
  if (kind === 'miniprogram' && n) lines.push('右上角画上了微信的胶囊（真机上它盖在页面上面，页面里别再画）。')
  if (kind === 'desktop' && n) lines.push('画上了窗口按钮（Mac 左上角红绿灯 / Windows 右上角三个按钮，真窗口里系统画的，页面里别再画）。')
  if (missing.length) lines.push(`没找到这几屏：${missing.join('、')}`)
  if (more) lines.push(`还有 ${more} 屏没截（一次最多 ${MAX_SHOTS} 张，用 screens 挑着截）`)
  return lines.join('\n')
}

/** 设计目录（给模型看文件在哪）：本地文件预览是那个目录，开发服务器是地址 */
export function whereOf(snap) {
  if (snap.target && snap.target.kind === 'file') return path.dirname(snap.target.file)
  return ''
}
