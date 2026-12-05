import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { scopeFor } from '../core.js'
import { fitSize, sizeOf, pickScreens } from '../look.js'
import { readAnnotations } from '../annotations.js'
import { FRAMEWORKS, detectProject, projectFor, defaultFramework, HANDOFF_BATCH_SIZE, handoffScreens, findHandoffScreen, handoffBatch, buildHandoff, compareScreens, implUrl, implServe, IMAGE_FILE, IMAGE_MAX, defaultDest, within } from '../handoff.js'
import { statesOfFile, withState, STATE_RE } from '../states.js'
import { createRenderConsent } from '../embedded-trust.js'
import { renderEmbedded, SHOT_DIR, CONFIRM_RENDER } from '../embedded-shot.js'
import { REFS_DIR, designFor, fitted, keepImages, resolvePath, specToJsonSchema, studio, toolSession, withImages } from './shared.js'

/** handoff_design 工具：把设计整理成交接包（说明 + 每屏截图），照它做成真项目的代码 */
export const handoffTool = {
  name: 'handoff_design',
  description:
    '将预览设计整理为交接包（生成 handoff/HANDOFF.md 与各屏截图），用于转成 React/Vue/小程序/LVGL/QML 等真实项目代码。须先调 preview_page。',
  parameters: specToJsonSchema({
    framework: { type: 'string', enum: ['same', ...Object.keys(FRAMEWORKS)], description: '目标框架（same 沿用现有工程），不填自动推断' },
    dest: { type: 'string', description: '目标项目目录，不填自动选用现有工程或新建目录' },
    batch: { type: 'integer', minimum: 1, description: `截图批次（每批最多 ${HANDOFF_BATCH_SIZE} 屏），默认 1` },
    screens: { type: 'array', items: { type: 'string' }, description: `指定本批截屏名，最多 ${HANDOFF_BATCH_SIZE} 屏` },
  }),
  output: {
    schema: {
      type: 'object',
      additionalProperties: false,
      properties: { text: { type: 'string' } },
      required: ['text'],
    },
    render: (_args, value) => [{ type: 'text', text: value.text }],
  },
  async execute(args, exec) {
    const id = toolSession(exec, '转成代码')
    const a = args || {}
    const snap = studio.tracker.snapshot(id)
    if (!snap.url) return { text: '还没有在预览的设计：先用 preview_page 打开设计文件。' }
    const t = studio.tracker.stateOf(id).target
    if (!t || t.kind !== 'file') return { text: '现在预览的是开发服务器上的页面，它已经是代码了：直接在那个项目里改；要比对设计稿就先用 preview_page 打开设计的 HTML 文件。' }
    const design = designFor(id)
    const { kind } = design
    const catalog = handoffScreens(t.root, snap.origin, scopeFor(t).pages)
    const pick = handoffBatch(catalog, { batch: a.batch, names: a.screens })
    if (pick.error) return { text: pick.error }
    if (!pick.list.length) return { text: `没找到要转的屏${pick.missing.length ? '：' + pick.missing.join('、') : ''}。目录里有 ${catalog.length} 屏，可用 batch=1 查看交接清单。` }
    const cwd = studio.tracker.cwdOf(id)
    // 先定下最终放哪（没给就和右侧栏建议的一样），再按真实路径查是不是在设计目录里
    const dest = typeof a.dest === 'string' && a.dest.trim() ? resolvePath(a.dest, cwd) : defaultDest(t.root, cwd, detectProject(cwd))
    if (within(dest, t.root)) return { text: `代码别放进设计目录（${t.root}）里：设计稿留着做对比。换一个目录。` }
    const project = projectFor(dest)
    const framework = typeof a.framework === 'string' && (a.framework === 'same' || FRAMEWORKS[a.framework]) ? a.framework : defaultFramework(project, kind)
    if (kind === 'embedded' && !(framework === 'lvgl' || framework === 'qml' || (framework === 'same' && (project.framework === 'lvgl' || project.framework === 'qml')))) return { text: `这套是嵌入式屏幕的设计，只能转成 LVGL（单片机）或 QML（嵌入式 Linux）：framework 选 lvgl 或 qml${framework === 'same' && project.framework ? `（${dest} 是 ${project.label || project.framework} 项目，跟它一样不行）` : ''}。` }
    if (framework === 'same' && !project.framework) return { text: `${dest} 里没有认得出的项目（package.json 里没有 React / Vue / Next / uni-app …，也不是 HBuilderX、微信原生小程序、Flutter、LVGL 或 Qt Quick 的工程）：framework 选 react、vue、next、html、uniapp、weapp、flutter、lvgl 或 qml。` }
    let r
    try {
      const b = studio.browser
      const samples = a.screens?.length ? pick.list : pick.list.slice(0, 6)
      const size = design.auto && b?.available() ? await fitSize(b, samples, kind, design.size) : design.size
      r = await buildHandoff(b, { pageSettings: snap.pageSettings, root: t.root, output: t.scope === 'file' ? path.join(REFS_DIR, '..', 'handoff', t.designId) : undefined, catalog, selection: pick, kind, size, framework, dest, project, system: t.directory ? systemOfDir(t.root) : '', annotations: studio.annotations > 0 ? readAnnotations(t.root) : null, tuned: studio.tracker.versions(id) })
    } catch (e) {
      return { text: `没写成交接包：${String((e && e.message) || e).slice(0, 200)}` }
    }
    studio.tracker.markHandoff(id, t.root) // 右侧栏的步骤条：交接包写好了，模型在照着做
    // 原生小程序跑不了网页版：比不了，照 HANDOFF.md 请用户在微信开发者工具里看
    const target = framework === 'same' ? project.framework : framework
    const verify = target === 'weapp' ? '每屏做完请用户在微信开发者工具里看'
      : target === 'flutter' ? '每屏做完用 flutter run -d web-server --no-web-resources-cdn 跑本机地址配 compare_design 比，或传模拟器截图给 compare_design'
      : target === 'lvgl' || target === 'qml' ? `每屏做完 compare_design 的 url 填工程目录 ${dest}（插件自己编、出图；先照 HANDOFF.md 写好${target === 'lvgl' ? ' ui/tools/ui_dev.c 里的 ui_dev_show' : ' Main.qml 里的 devShow'}）`
      : '每屏做完用 compare_design 比'
    const batch = pick.batch ? `第 ${pick.batch} 批` : '本次指定'
    const lines = [
      `${batch} ${r.rows.length} 屏（${r.rows.map((row) => row.key).join('、')}），新增或更新 ${r.shots} 张截图。`,
      `交接说明：${r.file}`,
      `截图目录：${path.join(r.dir, 'shots')}`,
    ]
    if (pick.missing.length) lines.push(`没找到指定的屏：${pick.missing.join('、')}。`)
    for (const row of r.rows) if (row.error) lines.push(`没截成 ${row.key}：${row.error}`)
    if (r.pending.length) {
      // 这一批一张都没截成（没有能用的浏览器、屏一直截不了）：别让模型反复调同一批空跑
      const stuck = r.rows.length > 0 && r.rows.every((row) => row.error)
      const rest = r.pending.filter((n) => n !== (pick.batch || 0))
      if (stuck) lines.push('这一批一张截图也没截成（多半是这台电脑没有能用的 Chrome / Edge）：先照 HANDOFF.md 写代码，截图以后再补，不用反复调。')
      else if (rest.length) {
        const next = rest.find((n) => n > (pick.batch || 0)) ?? rest[0]
        lines.push(`第 ${rest.join('、')} 批还有待截或待重截的屏，调 handoff_design batch=${next} 继续。`)
      }
    }
    lines.push(`读 HANDOFF.md，${verify}。`)
    return { text: lines.join('\n') }
  },
}

/** 设计目录里的 tokens.css 是不是从库里哪套设计系统复制来的（文件头写着「设计系统「名字」」） */
function systemOfDir(root) {
  try {
    const head = fs.readFileSync(path.join(root, 'tokens.css'), 'utf8').slice(0, 400)
    const m = /设计系统「([^」]{1,40})」/.exec(head)
    return m ? m[1] : ''
  } catch {
    return ''
  }
}

/** compare_design 工具：设计稿的一屏和做出来的页面按同样尺寸截图，逐像素比 */
export const compareTool = {
  name: 'compare_design',
  description:
    '逐像素比对实现页与设计稿，返回拼图、差异占比与元素清单（目标 <3%）。支持本机 URL、HTML、LVGL/QML 工程目录或截图文件。',
  parameters: specToJsonSchema({
    url: { type: 'string', required: true, description: '本机 URL/端口、HTML、LVGL/QML 目录或截图文件' },
    screen: { type: 'string', description: '对比屏名，默认当前屏' },
    state: { type: 'string', description: '对比指定状态，默认默认状态' },
    size: { type: 'string', description: '尺寸如 375x667，默认设计尺寸' },
    at: { type: 'string', enum: ['top', 'bottom'], description: 'top 顶屏（默认）或 bottom 底部' },
    dark: { type: 'boolean', description: '对比深色模式' },
    whole: { type: 'boolean', description: '套外壳时填 true 对比整屏，默认只比 main 槽位' },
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
    const id = toolSession(exec, '比对')
    const a = args || {}
    const out = await runCompare(id, a, { exec, approval: ctx?.get?.('approval') })
    if (!out.r) return { text: out.text }
    keepImpl(id, out, 'model', !!a.size)
    if (!out.r.jpg) return { text: out.r.text } // 没截图就停下了（套了外框但槽位露不出来）
    const kept = await keepImages(ctx, id, [{ key: `compare-${out.sc.key}`, jpg: out.r.jpg }], true)
    if (kept.images) return { text: out.r.text, images: kept.images }
    return { text: `${out.r.text}\n（这个 DSH 版本没法把图直接给你，存成了文件：${kept.files.join('、')}）` }
  },
}

/** 填的本地文件就是设计稿自己的某一屏（设计目录里登记的那几个文件）：不算做出来的 */
export const isDesignFile = (at, u, catalog) => {
  if (u.protocol !== 'file:' || !at.snap.target || at.snap.target.kind !== 'file') return false
  try {
    const target = at.snap.target
    const rel = path.relative(path.resolve(target.root || at.root), fileURLToPath(u)).split(path.sep).join('/')
    return catalog ? catalog.some((sc) => sc.key === rel) : scopeFor(target).pages.includes(rel)
  } catch { return false }
}

/** 设计记在哪个名下：本地设计按目录，开发服务器的按端口 */
export const implRoot = (snap) => (snap && snap.target ? (snap.target.kind === 'file' ? (snap.target.scope === 'file' ? snap.target.designId : snap.target.root) : `proxy:${snap.target.port}`) : '')

const renderConsent = createRenderConsent()

/**
 * 比一屏（compare_design 和右侧栏「和做出来的比」里的「重新比」共用）
 * a: { url, screen, size, at, dark, whole }
 * 返回 { text } 表示没比成，{ r, sc, impl, want, opts, root } 表示比完了（r.jpg 为空 = 套了外框但槽位露不出来，r.text 说了怎么办；
 *          root：开始比时在看的设计，比的时候换了设计也记回这一份）
 */
export async function runCompare(id, a, access = {}) {
  const initialDesign = designFor(id)
  const snap = initialDesign.snap
  const root = implRoot(snap)
  if (!snap.url) return { text: '还没有在预览的设计稿：先用 preview_page 打开设计文件，再比。' }
  const b = studio.browser
  if (!b || !b.available()) return { text: '这台电脑上没找到 Chrome / Edge（比对要用无头浏览器截图），比不了。' }
  const catalog = snap.target?.kind === 'file' ? handoffScreens(snap.target.root, snap.origin, scopeFor(snap.target).pages) : null
  // 指定了哪屏就只认那屏，找不到就说（别悄悄拿第一屏比，结果对不上号）；没指定才用正在看的 / 第一屏
  const asked = typeof a.screen === 'string' && a.screen.trim()
  const sc = catalog
    ? findHandoffScreen(catalog, asked || snap.focus) || (!asked && catalog[0])
    : pickScreens(snap, [asked || snap.focus], 1).list[0] || (!asked && pickScreens(snap, null, 1).list[0])
  if (!sc) {
    const all = catalog || snap.screens || []
    return { text: `没找到设计稿的这一屏：${asked || '（没有屏）'}。共 ${all.length} 屏：${all.slice(0, HANDOFF_BATCH_SIZE).map((x) => x.key).join('、')}${all.length > HANDOFF_BATCH_SIZE ? ' 等，可用 handoff_design 查看完整清单' : ''}。` }
  }
  const design = sc.key && sc.key !== snap.focus ? designFor(id, sc.key) : initialDesign
  const { kind } = design
  const want = a.size ? sizeOf(Array.isArray(a.size) ? a.size.join('x') : a.size, kind) : !catalog
    ? await fitted(b, design, asked ? [a.screen] : null)
    : design.auto ? await fitSize(b, asked ? [sc] : catalog.slice(0, 6), kind, design.size) : design.size
  if (!want) return { text: `认不出尺寸「${String(a.size).slice(0, 20)}」：写成 375x667，或只写宽度 375。` }
  // 相对路径、本地 HTML 的预览根：先问 DSH 会话目录（和右侧栏填地址一样），问不到才用记着的
  let cwd = ''
  try { cwd = studio.sessionCwd ? await studio.sessionCwd(id) : '' } catch { cwd = '' }
  if (!cwd) cwd = studio.tracker.cwdOf(id)
  let impl
  try { impl = implUrl(a.url, cwd, kind) } catch (e) { return { text: e.message } }
  if ((snap.origin && impl.startsWith(snap.origin + '/')) || isDesignFile({ snap, root }, new URL(impl), catalog)) return { text: '这个地址是设计稿自己（设计工作台的预览或设计目录里的文件），给做出来的那个项目的地址。' }
  // 状态：设计稿那屏切过去；嵌入式工程出图时也传过去
  const st = typeof a.state === 'string' ? a.state.trim() : ''
  if (st) {
    if (!STATE_RE.test(st)) return { text: `状态名「${st.slice(0, 40)}」不对：只认英文、数字、- _（照设计里 <meta name="dsh-states"> 写的）。` }
    const states = snap.target?.kind === 'file' ? statesOfFile(path.join(root, sc.key)).map((x) => x.name) : null
    if (states && !states.includes(st)) return { text: states.length ? `${sc.key} 没有「${st}」这个状态，写了的是：${states.join('、')}。` : `${sc.key} 没写状态（<meta name="dsh-states">），不用填 state。` }
  }
  const opts = { at: a.at === 'bottom' ? 'bottom' : 'top', dark: !!a.dark, whole: a.whole === true, state: st }
  // LVGL / QML 工程目录：在电脑上编一遍出图（图放系统临时目录，不往工程里写），再拿图比
  let rendered = null
  const implDir = /^file:/i.test(impl) ? fileURLToPath(new URL(impl)) : ''
  if (implDir && fs.statSync(implDir, { throwIfNoEntry: false })?.isDirectory()) {
    const name = sc.key.replace(/\.html?$/i, '')
    // 每次出图用自己的文件名：中文屏名、「home」的 alarm 状态和「home-alarm」屏都不会撞名，同时比也不会互相覆盖
    const shotDir = path.join(SHOT_DIR, crypto.createHash('sha1').update(implDir).digest('hex').slice(0, 12))
    const prefix = (name.replace(/[^\w.-]+/g, '_').slice(0, 40) || 'screen') + '-' + crypto.createHash('sha1').update(sc.key + '\0' + st).digest('hex').slice(0, 8) + '-'
    const out = path.join(shotDir, prefix + Date.now().toString(36) + crypto.randomBytes(3).toString('hex'))
    const workspace = await studio.workspaceOf?.(id) || access.exec?.agent?.session?.header?.cwd
    rendered = await oneAtATime(implDir, () => renderEmbedded({ dir: implDir, w: want[0], h: want[1], screen: name, state: st, out }, {
      workspace, authorize: async (project, commands) => {
        const scope = [id, root, sc.key]
        const consent = renderConsent(project, scope, access.panel ? access.ticket : undefined)
        if (consent.allowed) return consent
        const prompt = { dir: project.dir, commands, ticket: consent.ticket }
        if (access.panel) return { prompt }
        if (access.approval?.request && access.exec?.agent) {
          const { agent, callId, signal } = access.exec
          const reason = [`在本机编译或运行工程：${project.dir}`, ...commands].join('\n')
          const outcome = await access.approval.request({ agent, callId, signal, toolName: 'compare_design', reason })
          if (outcome === 'allowed-once' && !signal?.aborted) return { allowed: true }
          if (outcome !== 'unavailable' || signal?.aborted) return { allowed: false }
        }
        // Older hosts and sessions without an answerer surface the same decision in the panel.
        studio.queueRender?.(id, root, { url: impl, screen: sc.key, size: want, ...opts }, prompt)
        return { allowed: false }
      },
    }))
    if (rendered.error) return { text: rendered.error === CONFIRM_RENDER ? CONFIRM_RENDER : `在电脑上出图没成功：\n${rendered.error}`, prompt: rendered.prompt }
    pruneShots(shotDir, prefix, rendered.file)
  }
  // 截图文件（板子、模拟器、Qt 窗口截的）或刚出的图：直接拿图比
  let implImage = null
  if (rendered) {
    try { implImage = fs.readFileSync(rendered.file) } catch (e) { return { text: `出的图读不出来：${String((e && e.message) || e).slice(0, 120)}` } }
  }
  if (/^file:/i.test(impl) && IMAGE_FILE.test(new URL(impl).pathname)) {
    const file = fileURLToPath(new URL(impl))
    try {
      if (fs.statSync(file).size > IMAGE_MAX) return { text: `截图 ${path.basename(file)} 太大（超过 40 MB）：存成 PNG、按屏幕原尺寸截。` }
      implImage = fs.readFileSync(file)
    } catch (e) { return { text: `截图读不出来：${String((e && e.message) || e).slice(0, 120)}` } }
  }
  let r
  try {
    // 本地 HTML 经预览服务器（http）打开再截：直接开 file:// 时 Vite 这类打包出来的模块脚本、/assets 这种根路径都载不出来（和右侧栏里看到的一样）
    let shotUrl = impl
    if (/^file:/i.test(impl) && studio.openPreview && !implImage) {
      const u = new URL(impl)
      const s = implServe(fileURLToPath(u), cwd)
      const p = await studio.openPreview({ kind: 'file', root: s.root })
      shotUrl = `${p.origin}${s.rel}${u.search}${u.hash}`
    }
    const design = st ? { ...sc, url: withState(sc.url, st) } : sc
    r = await compareScreens(b, { design, impl: shotUrl, shown: rendered ? rendered.file : implImage ? fileURLToPath(new URL(impl)) : impl, size: want, ...opts, implImage })
  } catch (e) {
    return { text: `没比成：${String((e && e.message) || e).slice(0, 200)}（做出来的页面打得开吗？开发服务器起来了吗？）` }
  }
  if (rendered && r) {
    r.text = `在电脑上编好出了图（${(rendered.ms / 1000).toFixed(1)} 秒${rendered.built ? '，第一次要先编 LVGL 库，之后快' : ''}）：${rendered.file}\n` +
      (rendered.warnings ? `QML 加载时的提示：\n${rendered.warnings}\n` : '') + r.text
  }
  return { r, sc, impl, want, opts, root, rendered }
}

/** 面板要看工程目录出的图、但图已被清掉时重比一次：照上次比的设置补（尺寸、深浅色、整页、对齐、状态都沿用；谁比的也不改） */
export function implRefill(rec, url, key, state = '') {
  const same = !!rec && rec.url === url
  const size = same && Array.isArray(rec.size) ? rec.size : '' // 直接传数组：128×128 这类小屏不走文字尺寸的下限
  return {
    args: { url, screen: key, size, at: same ? rec.at : undefined, dark: same ? rec.dark : undefined, whole: same ? rec.whole : undefined, state },
    by: same && rec.by === 'model' ? 'model' : 'user',
    sizeGiven: !!size,
  }
}

/** 出图目录收拾：同一屏同一状态 10 分钟前的旧图、任何 14 天前的图删掉（面板记的图没了会重新出） */
function pruneShots(dir, prefix, keep) {
  let names = []
  try { names = fs.readdirSync(dir) } catch { return }
  const now = Date.now()
  for (const n of names) {
    const f = path.join(dir, n)
    if (f === keep) continue
    try {
      const age = now - fs.statSync(f).mtimeMs
      if (age > 14 * 86400000 || n.startsWith(prefix) && age > 600000) fs.rmSync(f, { force: true })
    } catch {}
  }
}

/** 同一个工程同时只编一次（模型和右侧栏「重新比」撞上时排队，免得两边同时写一个出图程序） */
const busyDirs = new Map()

function oneAtATime(key, fn) {
  const prev = busyDirs.get(key) || Promise.resolve()
  const next = prev.catch(() => {}).then(fn)
  busyDirs.set(key, next)
  next.finally(() => { if (busyDirs.get(key) === next) busyDirs.delete(key) }).catch(() => {})
  return next
}

/** 比完记一笔（右侧栏「和做出来的比」显示分数、标红框）；by：model 模型比的 / user 右侧栏点的 */
export function keepImpl(id, out, by, sizeGiven) {
  const store = studio.impl
  const root = out.root
  if (!store || !root || !out.sc) return null
  const { r } = out
  // 这次没比成分数（套了外框、槽位露不出来）：地址没变就不动原来的记录（旧分数别标成这次比的）
  if (typeof r.pct !== 'number') {
    const cur = store.get(root, out.sc.key)
    if (cur && cur.url === out.impl) return cur
    return store.set(root, out.sc.key, { url: out.impl, ...out.opts, by })
  }
  const rec = store.set(root, out.sc.key, {
    url: out.impl, ...out.opts, by, size: sizeGiven ? out.want : undefined, img: out.rendered ? out.rendered.file : '',
    ...(typeof r.pct === 'number' ? { pct: r.pct, boxes: r.boxes, cmp: r.cmp, slot: r.slot } : {}),
  })
  if (r.jpg) store.shot(root, out.sc.key, r.jpg)
  return rec
}
