import fs from 'node:fs'
import path from 'node:path'
import { resolveInRoot } from '../serve.js'
import { scopeFor, findRule, PREVIEW_TOKEN, withPreviewToken } from '../core.js'
import { adaptive, validDevices } from '../page-settings.js'
import { metaOfFile, parseMeta, sizeOf, authoredSize, KIND_SIZE, pickScreens, measureAll, shootAll, cropIssues, formatMeasure, issueSnapshot, withClick, formatShots, whereOf, MAX_SCREENS, MAX_SIZES, MAX_SHOTS, MAX_CROPS } from '../look.js'
import { lintTweaks, lintFonts } from '../tweaks.js'
import { readAnnotations, lintAnnotations, annotationFindings, annotationGaps } from '../annotations.js'
import { statesOfFile, expandStates, splitStateNames, withState } from '../states.js'
import { partDrift, formatDrift } from '../drift.js'
import { lintDesign, formatDesignLint } from '../lint-design.js'
import { compLine, compNotes } from './preview.js'
import { NOBODY, isLoginRoute, routeOf } from '../dev-login.js'
import { designFor, fitted, keepImages, specToJsonSchema, studio, toolSession, withImages } from './shared.js'

/**
 * 开发服务器的页面用的无头浏览器：带上右侧栏里的登录状态，等接口回完再量 / 截。
 * 看登录页本身时用空身份（带着登录状态去开，多半直接被送回首页）。本地文件的预览原样用
 * @returns { browser, signed }（signed：有没有带上登录状态）
 */
export function devBrowser(b, snap, id) {
  if (!b || !snap.target || snap.target.kind !== 'proxy') return { browser: b, signed: () => false }
  const sessionScope = studio.sessionScope?.(id)
  const generation = sessionScope && new URL(snap.url).searchParams.get(PREVIEW_TOKEN)
  let used = false
  return {
    signed: () => used,
    browser: {
      available: () => b.available(),
      withPage: (o, fn) => {
        // An ad-hoc route from pickScreens has no query from the canvas.
        if (generation) {
          const url = new URL(o.url)
          if (url.origin !== snap.origin) throw Error('Preview origin changed')
          if (!url.searchParams.has(PREVIEW_TOKEN)) o = { ...o, url: withPreviewToken(o.url, generation) }
        }
        let login = studio.loginFor ? studio.loginFor(o.url, sessionScope) : null
        const front = isLoginRoute(routeOf(o.url))
        if (login && !front) used = true
        if (login?.cookiePrefix) {
          const { cookiePrefix, cookies } = login
          login = { ...login, cookies: cookies.map(cookie => ({ ...cookie, name: cookiePrefix + cookie.name })) }
        }
        // 没登录过也开独立身份：上一页留下的 Cookie、存储不带到下一页，也不落盘
        return b.withPage({ ...o, dev: true, login: login && !front ? login : NOBODY }, fn)
      },
    },
  }
}

/** check_design 工具：在无头浏览器里按真实尺寸量每一屏（没有浏览器就让右侧栏量），问题清单和测量数字交回给模型 */
export const checkTool = {
  name: 'check_design',
  description:
    `无头浏览器按真实尺寸检测预览设计的溢出、叠字、对比度、栏位遮挡、报错与缺资源（严重问题最多附 ${MAX_CROPS} 张局部图）。须先调 preview_page。`,
  parameters: specToJsonSchema({
    screens: { type: 'array', items: { type: 'string' }, description: '指定屏名或路由（可用 ?state= 状态）；不填全量' },
    sizes: { type: 'array', items: { type: 'string' }, description: '指定尺寸如 ["375x667"]，最多 4 种；不填按页面设备' },
    dark: { type: 'boolean' },
    click: { type: 'string', description: '同 look_design' },
    images: { type: 'boolean', description: `严重问题附局部图（默认 true，最多 ${MAX_CROPS} 张）` },
  }),
  output: {
    schema: {
      type: 'object',
      additionalProperties: false,
      properties: { text: { type: 'string' }, images: { type: 'array', items: { type: 'object' } } },
      required: ['text'],
    },
    render: (_args, value) => withImages(value),
  },
  async execute(args, exec, ctx) {
    const id = toolSession(exec, '体检')
    const a = args || {}
    const design = designFor(id)
    const { snap, kind } = design
    if (!snap.url) return { text: '还没有在预览的页面：先用 preview_page 打开设计文件，再体检。' }
    const t = snap.target
    const root = t?.kind === 'file' ? t.root || path.dirname(t.file) : ''
    const scope = { root, targetKey: snap.targetKey || '', files: scopeFor(t).pages, kind, singleFile: t?.kind === 'file' && !t.directory }
    const sameDesign = () => (studio.tracker.snapshot(id).targetKey || '') === scope.targetKey
    const want = sizesFrom(a.sizes, kind)
    const { browser: b, signed } = devBrowser(studio.browser, snap, id)
    const anAt = annotationsAt(scope.root)
    let broken = false // 浏览器自己出的事（起不来、管道断了），不是页面的事
    if (b && b.available()) {
      const browser = { available: () => true, async withPage(...args) { try { return await b.withPage(...args) } catch (e) { if (isBrowserFailure(e)) broken = true; throw e } } }
      try {
        // 一页多状态（#30）：写了几个状态的屏，每个状态各量一遍；screens 里写了 order.html?state=paid 的只量那个状态
        const sn = splitStateNames(a.screens, (n) => pickScreens(snap, [n], 1).list[0])
        const pick0 = pickScreens(snap, sn.names, MAX_SCREENS)
        if (!pick0.list.length) return { text: `没找到要量的屏：${pick0.missing.join('、')}。现在有：${(snap.screens || []).map((x) => x.key).join('、') || snap.focus}` }
        const stOf = statesOfScreen(id)
        const ex = expandStates(pick0.list, stOf, { only: sn.only })
        const pick = { ...pick0, list: ex.list }
        const sizes = want.sizes.length ? want.sizes : [await fitted(b, design, sn.names)]
        const pages = snap.pageSettings || {}
        const targets = pick.list.map(sc => {
          const key = sc.base || sc.key
          const row = pages.screens?.[key]
          const root = snap.target?.kind === 'file' && (snap.target.root || path.dirname(snap.target.file))
          const declared = 'declaredViewport' in sc ? sc.declaredViewport || {} : parseMeta(root && path.basename(key) === key ? metaOfFile(path.join(root, key)) : '')
          const original = row?.followSource ? null : row?.original
          const type = row?.current?.kind || declared.kind || original?.kind || snap.kind || kind
          const authored = authoredSize(declared, type)
          const stored = sizeOf(original?.size, type)
          const fixedOriginal = stored && (!declared.kind || original.kind === 'desktop' || original.size !== KIND_SIZE[type]?.join('x'))
          const primary = sizeOf(row?.current?.size, type) || authored || (fixedOriginal && stored)
          const devices = !primary && adaptive(type) && validDevices(pages.devices) && pages.devices.length ? pages.devices : null
          const configured = primary || stored || sizeOf(snap.size, type)
          const viewports = devices ? devices.map(s => s.split('x').map(Number)) : configured ? [configured] : sizes
          const sizeSource = want.sizes.length ? '本次指定' : row?.current ? '本屏当前设置' : authored ? '本屏声明' : devices ? '目录适配设备' : stored ? '本屏原始设置' : snap.size ? '旧稿预览设置' : '设计默认'
          return { ...sc, sizeSource, checkKind: type, checkSizes: want.sizes.length ? sizes : viewports }
        })
        const aim = withClick(targets, a.click)
        const rows = await measureAll(browser, { screens: aim, sizes, kind, dark: !!a.dark, annots: annotsByPage(anAt.ann), locate: (items) => locateRules(snap, items) })
        if (rows.some((r) => !r.error || r.stray)) {
          // 同一个会话上次量的结果：这次比一比修好了几个、新出了几个
          const checkKey = JSON.stringify([id, scope.targetKey])
          const prev = lastChecks.get(checkKey) || null
          // 严重问题的局部截图（截不成就不附；附件库用不了的老版本 DSH 不截，清单照样给）
          let crops = []
          if (a.images !== false && ctx && typeof ctx.get === 'function' && ctx.get('attachments')) {
            try { crops = await cropIssues(b, rows, { screens: aim, dark: !!a.dark, kind }) } catch (e) { studio.log(e) }
          }
          const kept = crops.length ? await keepImages(ctx, id, crops) : null
          if (kept && !kept.images) crops = [] // 存进附件库失败：不提图
          let text = formatMeasure(rows, { sizes: [...new Map(targets.flatMap(sc => sc.checkSizes).map(s => [s.join('x'), s])).values()], where: whereOf(snap), missing: pick.missing, more: pick.more, dark: !!a.dark, prev, crops, existing: t?.kind === 'proxy', signed: signed() })
          const next = new Map(prev || [])
          for (const [k, v] of issueSnapshot(rows, !!a.dark)) next.set(k, v)
          lastChecks.delete(checkKey)
          lastChecks.set(checkKey, next)
          while (lastChecks.size > 20) lastChecks.delete(lastChecks.keys().next().value)
          if (want.bad.length) text += `\n认不出的尺寸（没量）：${want.bad.join('、')}，写成 375x667 或 375`
          if (want.more) text += `\n尺寸太多，只量了前 ${MAX_SIZES} 种`
          if (ex.skipped) text += `\n状态太多，有 ${ex.skipped} 个状态没量：screens 写成 order.html?state=状态名 单量那个状态`
          text += stateMisses(pick0.list, stOf, sn.only, '量的是这屏全部状态')
          text += lintNotes(scope, targets) + tweakNotes(scope.root) + fontNotes(scope.root) + annotationNotes(anAt, rows, scope.files)
          const current = studio.tracker.snapshot(id)
          if ((current.targetKey || '') === scope.targetKey) {
            text += driftNotes(id) + compNotes(id) + compLine(id)
            if (current.turns === snap.turns) text += roundNote(id, scope.targetKey, snap.turns, rows)
          }
          return kept && kept.images ? { text, images: kept.images } : { text }
        }
        // 没点成（按钮会改数据、是灰的、没找到）：照实说。右侧栏那条路点不开东西，量出来的是没点开的样子
        if (a.click && !broken) return { text: `没量成：\n${[...new Set(rows.map((r) => `- ${r.key}：${r.error}`))].join('\n')}` }
        studio.log(new Error(`check_design 无头浏览器没量成：${rows[0] && rows[0].error}`))
      } catch (e) {
        studio.log(e)
      }
    }
    if (!sameDesign()) return { text: '体检期间预览的设计已切换，这次没有完成。请对当前设计重新体检。' }
    // 没有无头浏览器（或者它没量成）：让右侧栏在显示着的页面上量
    if (!studio.check) return { text: '这台电脑上没找到能用的 Chrome / Edge，「设计工作台」也没开着，量不了（可在工作台「更多 → 无头浏览器」配置浏览器路径）。照 ui-design 技能里的「自查」清单自己过一遍。' + compNotes(id) + compLine(id) }
    const r = await studio.check(id)
    if (!sameDesign()) return { text: '体检期间预览的设计已切换，侧栏结果已作废。请对当前设计重新体检。' }
    const note = want.sizes.length || a.dark || a.click ? '（这台电脑上没找到能用的 Chrome / Edge，没法按指定尺寸 / 深色量，也没法先点开；下面是右侧栏按它现在显示的样子量的）\n' : ''
    if (!r) return { text: '右侧栏「设计工作台」现在没开着，量不了。照 ui-design 技能里的「自查」清单自己过一遍。' + compNotes(id) + compLine(id) }
    if (r.timedOut) return { text: '右侧栏「设计工作台」开着，但 30 秒内没收到量测结果（可能窗口在后台或页面仍在加载）。切回工作台后重试，或照 ui-design 技能里的「自查」清单自己过一遍。' + compNotes(id) + compLine(id) }
    if (!r.error && !r.measured) return { text: '右侧栏开着，但预览页面没回应，这次没量成（可能还在加载）。过一会儿再调一次，或照 ui-design 技能里的「自查」清单自己过一遍。' + compNotes(id) + compLine(id) }
    return { text: note + (r.error || r.text) + (r.error ? '' : lintNotes(scope)) + tweakNotes(scope.root) + fontNotes(scope.root) + annotationNotes(anAt, null, scope.files) + (r.error ? '' : driftNotes(id)) + compNotes(id) + compLine(id) }
  },
}


/** look_design 工具：在无头浏览器里按真实尺寸打开每一屏截图，图直接回给模型看 */
export const lookTool = {
  name: 'look_design',
  description:
    `无头浏览器真实渲染截图用于视觉验收（默认截当前聚焦屏，一次最多 ${MAX_SHOTS} 张）。须先调 preview_page。`,
  parameters: specToJsonSchema({
    screens: { type: 'array', items: { type: 'string' }, description: `屏名或路由（支持 ?state=），最多 ${MAX_SHOTS} 屏；不填默认聚焦屏` },
    size: { type: 'string', description: '尺寸如 375x667 或宽度 375；不填按设计尺寸' },
    at: { type: 'string', enum: ['top', 'bottom', 'full'], description: '默认 top 顶屏，full 整页' },
    selector: { type: 'string', description: '仅截指定 CSS 选择器元素' },
    dark: { type: 'boolean' },
    click: { type: 'string', description: '先点开再截（弹窗、下拉、标签页）：按钮文字或选择器' },
  }),
  output: {
    schema: {
      type: 'object',
      additionalProperties: false,
      properties: { text: { type: 'string' }, images: { type: 'array', items: { type: 'object' } } },
      required: ['text'],
    },
    render: (_args, value) => withImages(value),
  },
  async execute(args, exec, ctx) {
    const id = toolSession(exec, '截图')
    const a = args || {}
    if (!studio.tracker.snapshot(id).url) return { text: '还没有在预览的页面：先用 preview_page 打开设计文件，再看。' }
    const design = designFor(id)
    const { snap, kind } = design
    const { browser: b, signed } = devBrowser(studio.browser, snap, id)
    const explicitScreens = Array.isArray(a.screens) && a.screens.length > 0
    const sn = splitStateNames(explicitScreens ? a.screens : undefined, (n) => pickScreens(snap, [n], 1).list[0])
    // 默认只看当前聚焦屏，避免把整套设计的截图永久塞入对话上下文。
    let defaultScreen = !explicitScreens && (snap.screens || []).length > 1
      ? [snap.screens.find((screen) => screen.key === snap.focus || screen.label === snap.focus)?.key || snap.focus].filter(Boolean)
      : sn.names
    // 开发服务器：用户在右侧栏里点到了别的路由，没点名就看他眼前这页
    const live = !explicitScreens && studio.liveRoute ? studio.liveRoute(id, snap) : ''
    if (live && !isLoginRoute(routeOf(live))) defaultScreen = [live]
    const at = ['top', 'bottom', 'full'].includes(a.at) ? a.at : 'top'
    let miss = ''
    const pick = pickScreens(snap, defaultScreen, MAX_SHOTS)
    if (sn.only) { // 看某个状态：那一屏换成带 ?state= 的地址（文件里没写这个状态的照原样截）
      const stOf = statesOfScreen(id)
      miss = stateMisses(pick.list, stOf, sn.only, '截的是默认状态')
      pick.list = pick.list.flatMap((sc) => {
        const want = sn.only(sc)
        const has = want ? stOf(sc).filter((x) => want.has(x.name)) : []
        return has.length ? has.map((x) => ({ ...sc, key: `${sc.key}?state=${x.name}`, url: withState(sc.url, x.name), label: `${sc.label || sc.key}（${x.label}）` })) : [sc]
      }).slice(0, MAX_SHOTS)
    }
    if (!pick.list.length) return { text: `没找到要截的屏：${pick.missing.join('、')}。现在有：${(snap.screens || []).map((x) => x.key).join('、') || snap.focus}` }
    const omitted = !explicitScreens ? (snap.screens || []).filter((screen) => !pick.list.some((chosen) => chosen.key === screen.key)).map((screen) => screen.key) : []

    const aim = withClick(pick.list, a.click)
    let headlessFailed = false
    if (b && b.available()) {
      // shootAll 把单页异常转成文字，先在 withPage 边界记下浏览器错误码。
      const browser = {
        available: () => true,
        async withPage(...args) {
          try { return await b.withPage(...args) } catch (e) {
            if (isBrowserFailure(e)) headlessFailed = true
            throw e
          }
        },
      }
      try {
        const want = a.size ? sizeOf(a.size, kind) : await fitted(browser, design, defaultScreen)
        if (!want) return { text: `认不出尺寸「${String(a.size).slice(0, 20)}」：写成 375x667，或只写宽度 375。` }
        const shots = await shootAll(browser, { screens: aim, size: want, at, selector: a.selector, dark: !!a.dark, kind, max: MAX_SHOTS })
        const good = shots.filter((s) => s.jpg).slice(0, MAX_SHOTS)
        const text = formatShots(shots, { where: whereOf(snap), missing: pick.missing, more: pick.more, kind, signed: signed() }) + (omitted.length ? `\n未截屏：${omitted.join('、')}（需要时用 screens 指定）` : '') + miss
        if (good.length) {
          const kept = await keepImages(ctx, id, good, true)
          if (kept.images) return { text, images: kept.images }
          return { text: `${text}\n（这个 DSH 版本没法把图直接给你，存成了文件：\n${kept.files.join('\n')}）` }
        }
        // 页面自身原因（如选择器找不到、单页超时）直接返回；只有浏览器启动/管道中断才走右侧栏兜底
        if (!headlessFailed) return { text }
        studio.log(new Error(`look_design 无头浏览器未截成，尝试右侧栏兜底：${shots[0] && shots[0].error}`))
      } catch (e) {
        studio.log(e)
        if (!isBrowserFailure(e)) return { text: `截图失败：${String(e?.message || e).slice(0, 160)}` }
        headlessFailed = true
      }
    }

    // 无头浏览器不可用（或启动失败）时降级：复用右侧栏已渲染预览抓图（#41）
    const noBrowserReason = headlessFailed ? '无头浏览器启动或通信失败' : '未找到可用的无头浏览器'
    if (studio.look) {
      const fb = await studio.look(id, { screens: pick.list.map((sc) => sc.key), full: at === 'full', dark: !!a.dark, targetKey: snap.targetKey || '' })
      const shots = Array.isArray(fb?.shots) ? fb.shots : []
      const good = shots.filter((s) => s.jpg).slice(0, MAX_SHOTS)
      if (good.length) {
        const ignored = [a.size ? `size=${a.size}` : '', a.selector ? `selector` : '', a.click ? 'click' : '', a.dark ? 'dark' : '', at === 'bottom' ? 'at=bottom' : ''].filter(Boolean)
        const head = [
          `（${noBrowserReason}，已降级复用右侧栏已渲染预览抓图；保真度可能略低于无头浏览器，可在工作台「更多 → 无头浏览器」配置浏览器路径）`,
          ...(ignored.length ? [`（降级抓图按右侧栏当前视口与浅深色截取，已忽略参数：${ignored.join('、')}）`] : []),
          ...(whereOf(snap) ? [`当前位置：${whereOf(snap)}`] : []),
        ]
        good.forEach((s, i) => {
          const nm = s.label && s.label !== s.key ? `${s.key}「${s.label}」` : s.key
          const dim = s.w && s.h ? ` ${s.w}×${s.h}` : ''
          const area = at !== 'full' ? ' 右侧栏预览' : s.truncated ? ` 整页截图已截断（${s.capturedH} / ${s.actualH} px）` : ' 整页'
          head.push(`图 ${i + 1}：${nm}${dim}${area}`)
        })
        const failed = shots.filter((s) => !s.jpg && s.error).map((s) => `${s.key}（${s.error}）`)
        const reported = new Set(shots.map((s) => s.key))
        for (const { key } of pick.list) {
          if (!reported.has(key) && !reported.has(key.slice(0, 200))) failed.push(`${key}（右侧栏未回传截图）`)
        }
        if (failed.length) head.push(`未截成：${failed.join('、')}`)
        if (pick.missing.length) head.push(`没找到的屏：${pick.missing.join('、')}`)
        if (omitted.length) head.push(`未截屏：${omitted.join('、')}（需要时用 screens 指定）`)
        const text = head.join('\n') + miss
        const kept = await keepImages(ctx, id, good, true)
        if (kept.images) return { text, images: kept.images }
        return { text: `${text}\n（这个 DSH 版本没法把图直接给你，存成了文件：\n${kept.files.join('\n')}）` }
      }
      const perShotErrs = shots.filter((s) => s.error).map((s) => `${s.key}（${s.error}）`)
      if (fb && (fb.error || perShotErrs.length)) {
        const why = fb.error || perShotErrs.join('、')
        return { text: `${headlessFailed ? '无头浏览器启动失败' : '这台电脑上没找到 Chrome / Edge（无头浏览器截图要用）'}，右侧栏降级抓图也未完成（${why}）。可用 check_design 拿测量数字，或在工作台「更多 → 无头浏览器」配置浏览器路径。` }
      }
    }
    return { text: `${headlessFailed ? '无头浏览器启动或通信失败' : '这台电脑上没找到 Chrome / Edge（无头浏览器截图要用）'}，右侧栏预览也未就绪，看不了。可打开右侧栏「设计工作台」启用预览降级抓图、在「更多 → 无头浏览器」配置浏览器路径，或先用 check_design 拿测量数字。` }
  },
}

function isBrowserFailure(e) {
  return e?.code === 'browser-launch' || e?.code === 'browser-transport' || e?.message === 'no-browser'
}

/** 共用部件各屏写得不一样（#30 第 1 步）：这套设计（本地文件）所有屏比一遍；没有就是 null */
const driftSeen = new Map() // 目录 → { stamp, r }：各屏没改过就不再读一遍
export function driftOf(id) {
  const t = studio.tracker.snapshot(id).target
  if (!t || t.kind !== 'file') return null
  const root = t.root || path.dirname(t.file)
  const keys = scopeFor(t).pages
  if (keys.length < 2) return null
  const stamp = keys.slice(0, 600).map((k) => { try { const s = fs.statSync(path.join(root, k)); return `${k}:${s.mtimeMs}:${s.size}` } catch { return '' } }).join('|')
  const hit = driftSeen.get(root)
  if (hit && hit.stamp === stamp) return hit.r
  let r = null
  try { r = { ...partDrift(root, keys), total: keys.length } } catch (e) { studio.log(e); return null }
  driftSeen.delete(root)
  driftSeen.set(root, { stamp, r })
  if (driftSeen.size > 8) driftSeen.delete(driftSeen.keys().next().value)
  return r
}
const driftNotes = (id) => { const r = driftOf(id); return r ? formatDrift(r, r.total) : '' }

/** 一页多状态（#30）：屏 → 它的文件里写了哪几个状态（不是本地文件的设计当没写） */
export function statesOfScreen(id) {
  const t = studio.tracker.snapshot(id).target
  if (!t || t.kind !== 'file') return () => []
  const root = t.root || path.dirname(t.file)
  return (sc) => {
    const hit = sc && typeof sc.key === 'string' ? resolveInRoot(root, sc.key) : null
    return hit && hit.real ? statesOfFile(hit.real) : []
  }
}

/** screens 里点名的状态这屏没写：说出来（这屏有哪几个），别当量过 / 截过了。all：那屏一个都没对上时怎么办的 */
function stateMisses(list, stOf, only, all) {
  if (!only) return ''
  const out = []
  for (const sc of list) {
    const want = only(sc)
    if (!want) continue
    const st = stOf(sc)
    const bad = [...want].filter((n) => !st.some((x) => x.name === n))
    if (!bad.length) continue
    const none = bad.length === want.size
    out.push(`${sc.key} 没有状态 ${bad.join('、')}（${st.length ? `这屏有：${st.map((x) => x.name).join('、')}` : '这屏没写状态'}）${none ? `，${all}` : ''}`)
  }
  return out.length ? `\n点名的状态没找到：${out.join('；')}` : ''
}

/** 工具参数里的尺寸：'375x667' / 375 / ['375', '430x932'] → [[w, h]]，认不出的记下来 */
function sizesFrom(v, kind) {
  const list = Array.isArray(v) ? v : v == null || v === '' ? [] : [v]
  const out = []
  const bad = []
  for (const x of list.slice(0, 12)) {
    const s = sizeOf(x, kind)
    if (!s) bad.push(String(x).slice(0, 20))
    else if (!out.some(([w, h]) => w === s[0] && h === s[1])) out.push(s)
  }
  return { sizes: out.slice(0, MAX_SIZES), bad, more: Math.max(0, out.length - MAX_SIZES) }
}

function annotationsAt(root) {
  if (!(studio.annotations > 0) || !root) return { root: '', ann: null }
  try {
    return { root, ann: readAnnotations(root) }
  } catch (e) { studio.log(e) }
  return { root: '', ann: null }
}

/** 按屏分好的业务标注：无头浏览器量的时候顺手核对定位 */
function annotsByPage(r) {
  if (!r || !r.list.length) return null
  const m = new Map()
  for (const a of r.list) { if (!m.has(a.page)) m.set(a.page, []); m.get(a.page).push({ id: a.id, selector: a.selector, fallbackText: a.fallbackText, state: a.state || '' }) }
  return m
}

/** 页面便签写坏的、定位不到的、还没写的：check_design 末尾附上（at：开始量时的目录和标注；rows：量的结果，没量成是 null；pages：当前设计的屏，单文件只有那一屏） */
export function annotationNotes(at, rows, pages = null) {
  if (!at.root) return ''
  let list = []
  try {
    list = lintAnnotations(at.root)
    const gaps = annotationGaps(at.root, Array.isArray(pages) ? pages : null)
    if (gaps.length) list.push(`这些屏还没有页面便签（写完或改完那一屏的同一轮，把 3–8 条说明写进 annotations.json）：${gaps.slice(0, 12).join('、')}${gaps.length > 12 ? ` 等 ${gaps.length} 屏` : ''}`)
    const r = at.ann
    if (r && rows) list.push(...annotationFindings(r.list, rows.filter((x) => Array.isArray(x.annots)).map((x) => ({ page: x.key, list: x.annots }))))
    else if (r && r.list.length) list.push('这次没有无头浏览器，选择器定位不到的情况没核对；右侧栏「需求说明」面板里能看到')
  } catch (e) { studio.log(e) }
  return list.length ? `\n\n业务标注（annotations.json）：\n${list.map((x) => `- ${x}`).join('\n')}` : ''
}

/** 字体库的字体有没有真放进来：check_design 末尾附上 */
function fontNotes(root) {
  let list = []
  try {
    if (root && studio.fonts) list = lintFonts(root, studio.fonts.index)
  } catch (e) { studio.log(e) }
  return list.length ? `\n\n字体库：\n${list.map((x) => `- ${x}`).join('\n')}` : ''
}

/** 调节滑块（tweaks.json）有没有真接上：check_design 末尾附上 */
function tweakNotes(root) {
  let list = []
  try {
    if (root) list = lintTweaks(root)
  } catch (e) { studio.log(e) }
  return list.length ? `\n\n调节滑块（tweaks.json）：\n${list.map((x) => `- ${x}`).join('\n')}` : ''
}

/**
 * 浏览器给的规则（样式表地址 + 选择器 + 同一文件里第几条）→ 设计目录里的文件和行号。
 * 只认这个会话正在预览的本地目录里的文件（≤ 2MB）；别的地址、插件自己的、跑出目录的给 null
 */
export function locateRules(st, items) {
  const t = st && st.target
  if (!t || t.kind !== 'file' || !st.origin) return items.map(() => null)
  const texts = new Map()
  return items.map((it) => {
    try {
      const u = new URL(String((it && it.href) || ''))
      if (u.origin !== st.origin || u.pathname.startsWith('/__dsh_design__/')) return null
      const hit = resolveInRoot(t.root, u.pathname)
      if (!hit || !hit.real) return null
      if (!texts.has(hit.real)) {
        const stat = fs.statSync(hit.real)
        texts.set(hit.real, stat.isFile() && stat.size <= 2 * 1024 * 1024 ? fs.readFileSync(hit.real, 'utf8') : '')
      }
      const rel = path.relative(t.root, hit.abs).split(path.sep).join('/')
      return { file: rel, line: findRule(texts.get(hit.real), String(it.sel || ''), Math.max(0, Math.floor(Number(it.n) || 0))) }
    } catch {
      return null
    }
  })
}

/** 静态规范与质量检查（外链、占位词、AI 口号、Emoji 图标、tokens 漏引、PII 等）：check_design 末尾附上 */
function lintNotes(scope, targets) {
  try {
    if (!scope.root || !scope.files.length) return ''
    const wanted = targets && new Set(targets.map((sc) => sc.base || sc.key))
    const files = Array.isArray(targets) && targets.length
      ? scope.files.filter((file) => wanted.has(file))
      : scope.files
    return formatDesignLint(lintDesign(scope.root, { kind: scope.kind, files, singleFile: scope.singleFile }))
  } catch (e) {
    studio.log(e)
    return ''
  }
}

/** 同一设计连续检查超过 3 轮时提醒先收尾交付，避免无休止微调 */
const checkRounds = new Map()
function roundNote(id, targetKey, turns = 0, rows) {
  const k = `${id}|${targetKey}`
  const prev = checkRounds.get(k)
  const n = (prev?.turns === turns ? prev.n : 0) + 1
  checkRounds.delete(k)
  checkRounds.set(k, { turns, n })
  while (checkRounds.size > 40) checkRounds.delete(checkRounds.keys().next().value)
  const hasIssues = Array.isArray(rows) && rows.some((r) => !r.error && (r.issues || []).length > 0)
  return n >= 4 && hasIssues
    ? `\n\n提示：本设计已连续检查 ${n} 轮，建议收尾先交用户确认，把尚未解决的少数问题如实列出即可。`
    : ''
}

/** check_design 上次量出来的问题（复查时比修好了几个、新出了几个）；只记最近 20 套会话里的设计 */
const lastChecks = new Map()
