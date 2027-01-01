/**
 * 客户端冒烟测试（不用开 DSH）：
 *   node test/test-client.mjs
 *
 * 用假的 __ModuleLoader__ / react / ctx 把 lib/client.js 跑一遍：标签页类型、标签页内容、标题栏按钮都注册上；
 * 自动弹出只在这个会话正显示时生效；选中内容整理成的文字格式对。
 */
import fs from 'node:fs'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { createBrowser } from '../lib/browser.js'
import { versionAction } from '../lib/edits.js'
import { readDropFolder } from '../lib/drop-folder.js'
import { STYLE_PROPS as STYLE_PROPS_CORE } from '../lib/core.js'

const src = fs.readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8').replaceAll('\r\n', '\n') // Windows checks the source out with CRLF

let keptRefs = null // 要跨两次渲染记住 useRef 的测试：置成 [] 再按顺序取
let keptAt = 0
let hookRun = null // 要真记状态的测试（live() 渲染时才开着）：{ states, at }；找元素时展开子组件不算
let fxRun = null // 要真跑 effect 的测试（liveFx() 渲染时才开着）：{ deps, at, queue }；依赖没变的不再跑
const react = {
  createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
  useState: (init) => {
    if (!hookRun) return [typeof init === 'function' ? init() : init, () => {}]
    const box = hookRun, i = box.at++
    if (!(i in box.states)) box.states[i] = typeof init === 'function' ? init() : init
    return [box.states[i], (v) => { box.states[i] = typeof v === 'function' ? v(box.states[i]) : v }]
  },
  useEffect: (fn, deps) => {
    if (!fxRun) return
    const box = fxRun, i = box.at++
    const old = box.deps[i]
    if (old && deps && old.length === deps.length && deps.every((d, j) => Object.is(d, old[j]))) return
    box.deps[i] = deps || null
    box.queue.push(fn)
  },
  useRef: (v = null) => {
    if (!keptRefs) return { current: v }
    if (keptAt >= keptRefs.length) keptRefs.push({ current: v })
    return keptRefs[keptAt++]
  },
  useCallback: (fn) => fn,
  useMemo: (fn) => fn(),
  useLayoutEffect: () => {},
}
let mod
globalThis.window = { __ModuleLoader__: { load: ({ factory }) => { mod = factory((name) => (name === 'react' ? react : null)) } } }
new Function(src)()

let pass = 0
let fail = 0
function check(name, ok, extra = '') {
  if (ok) { pass++; console.log(`✓ ${name}`) } else { fail++; console.log(`✗ ${name} ${extra}`) }
}


{
  const pages = [{ key:'phone.html' }, { key:'desktop.html' }]
  const savedSizes = { 'phone.html':[390,844], 'desktop.html':[1280,800] }
  let mounted
  const stamp = { current:1 }
  const exporter = mod._test.makeExporter({
    shown:pages, canvas:false, focus:pages[0].key, kind:'app', size:savedSizes['phone.html'],
    t:k=>k, say:()=>{}, ik:sc=>sc.key, apis:{current:new Map()}, designSeq:stamp,
    designNow:{current:'design'}, ghostApis:{current:new Map()}, ghostBatch:{current:0}, ghostQueue:{current:Promise.resolve()},
    setBackFrames: frames => { if (frames) { mounted=frames; stamp.current++ } },
  })
  await exporter.exportShots('pptx',null,{keys:pages.map(sc=>sc.key)})
  check('整套文档导出为后台桌面屏使用自己的画幅',mounted?.list.length===2 && mounted.perPage===true)
}
{
  const key = 'old-session|directory-0123456789abcdef', old = 'old-session|file|/design'
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const values = new Map([['ddp-fit-for',JSON.stringify({[old]:'1200x800'})]])
  Object.defineProperty(globalThis, 'localStorage', { configurable:true, value:{ getItem:k=>values.get(k),setItem:(k,v)=>values.set(k,v) } })
  try {
    check('旧会话的独立画幅偏好跟随已确认的设计身份',mod._test.fitForOf(key,old)==='1200x800')
  } finally {
    if (original) Object.defineProperty(globalThis, 'localStorage', original)
    else delete globalThis.localStorage
  }
}

{
  const { replayLabel, replayTitle, deviceCount, makeT, EN } = mod._test
  const en = makeT({locale:{bind:()=>key=>EN[key]}}), zh = makeT({})
  const style = { kind:'style', label:'调样式「a.go」' }, edit = { kind:'text', label:'改字「Coffee menu」' }
  check('R4 中英文历史按事务类型命名',replayLabel?.(en,false,{kind:'settings',label:'页面设置'})==='Undo Page Setup' &&
    replayLabel?.(zh,true,{kind:'screen-remove',label:'移除屏幕'})==='重做移除屏幕')
  check('R5 长文字只在悬停显示，旧样式记录的选择器转为角色',replayLabel?.(zh,true,edit)==='重做改字' &&
    replayTitle?.(en,true,edit)?.includes('Coffee menu') && replayTitle?.(en,false,style)?.toLowerCase().includes('link') &&
    !replayTitle?.(zh,false,style)?.includes('a.go'))
  check('中英文文案和独立计数', [0, 1, 2].map(n => en('edN', { n })).join(',') === '0 edits,1 edit,2 edits' &&
    en('checkSum', { n: 1, s: 2 }) === '1 problem in 2 screens' && en('checkSum', { n: 2, s: 1 }) === '2 problems in 1 screen' &&
    en('checkSumOk', { s: 1 }) === '1 screen looks good' && en('checkSumOk', { s: 2 }) === 'All 2 screens look good' &&
    en('xoPages', { n: 1 }) === '1 page' && en('xoSlides', { n: 2 }) === '2 slides' && en('chipCheck', { n: 1 }) === 'Check: 1 problem' && en('xoOver', { n:1 }).startsWith('1 page is') &&
    !Object.values(EN).some(text => /\(s\)/.test(text)) && zh('chipLook', {name:'青瓷'}) === '风格：青瓷')
  check('旧版设计摘要里的连接符在显示时更新', mod._test.versionCaption(zh, { by:'ai', label:'「购买」 · 改成绿色' }).includes('「购买」，改成绿色') &&
    mod._test.versionCaption(en, { by:'ai', label:'Buy · Change the color' }).includes('Buy, Change the color') &&
    mod._test.versionCaption(zh, { by:'ai', label:'路线图·导图 · 重新排版' }).includes('路线图与导图，重新排版') &&
    mod._test.versionCaption(zh, { by:'ai', label:'「米·兰」 · 改名' }).includes('「米·兰」，改名'))
  check('R8 英文设备数 0、1、2 和中文设备数',deviceCount && [0,1,2].map(n=>deviceCount(en,n)).join()==='0 devices,1 device,2 devices' && deviceCount(zh,1)==='1 台设备')
}

{
  const { makeT, EN, postDesign, replayTitle } = mod._test
  const en = makeT({locale:{bind:()=>key=>EN[key]}}), zh = makeT({})
  const original = globalThis.fetch
  try {
    for (const route of ['view','screenop','layout','restore','replay']) {
      const failures = []
      const reasons = { busy:'designBusy', changed:({layout:'layoutChanged',restore:'restoreChanged',replay:'replayChanged'})[route] || 'screenChanged',
        moved:'designMoved', gone:({replay:'changeGone',restore:'versionGone',screenop:'clipGone'})[route] || 'screenGone',
        scope:'changeScope', backup:'changeBackup', unexpected:'changeFailed' }
      for (const [reason,key] of Object.entries(reasons)) {
        for (const status of [200,400]) {
          globalThis.fetch = async () => new Response(JSON.stringify({ok:false,reason,error:'服务端原文',msg:'内部详情'}),{status})
          const message = async t => {
            try { await postDesign(t,route,route==='screenop' ? {op:'paste'} : {}); return '' }
            catch(e) { return e.message }
          }
          if (await message(zh)!==zh(key) || await message(en)!==en(key) || !/[一-龥]/.test(zh(key)) || /[一-龥]/.test(en(key))) {
            failures.push(reason+'/'+status)
          }
        }
      }
      check('S4/S5 '+route+' 在两种响应状态下翻译六种原因与未知错误',!failures.length,failures.join(', '))
    }
  } finally { globalThis.fetch = original }
  const tweak = {kind:'dir', label:'调节：Radius 12px、Gap 8px'}
  check('S8 多项微调在历史悬停按界面语言分隔',replayTitle(en,false,tweak).includes('Radius 12px, Gap 8px') && replayTitle(zh,false,tweak).includes('Radius 12px、Gap 8px'))
}

const missingIcons = [...new Set([...src.matchAll(/\bI\.(\w+)/g)].map(match => match[1]))].filter(key => typeof mod._test.KIND_ICON[key] !== 'function')
check('工具栏、菜单和素材库只使用已注册的图标', !missingIcons.length, missingIcons.join(', '))

// ── 样式表结构：花括号配对、普通规则里不再套规则（漏一个 } 后面几百条样式全被吞掉，界面整个走样） ──
{
  const css = mod._test.STYLE
  const bad = []
  const stack = []
  let pre = ''
  let line = 1
  for (let i = 0; i < css.length; i++) {
    const c = css[i]
    if (c === '\n') line++
    if (c === '/' && css[i + 1] === '*') { const j = css.indexOf('*/', i + 2); if (j < 0) { bad.push(`第 ${line} 行注释没关`); break } line += (css.slice(i, j).match(/\n/g) || []).length; i = j + 1; continue }
    if (c === '"' || c === "'") { const j = css.indexOf(c, i + 1); pre += css.slice(i, j + 1); i = j; continue }
    if (c === '{') {
      const p = pre.trim()
      const top = stack[stack.length - 1]
      if (top && !top.at) bad.push(`样式第 ${line} 行「${p.slice(-50)}」套在「${top.p.slice(0, 40)}」里（前面漏了 }？）`)
      stack.push({ at: p.startsWith('@') && !/^@(font-face|page)\b/.test(p), p })
      pre = ''
    } else if (c === '}') {
      if (!stack.length) bad.push(`样式第 ${line} 行多了一个 }`)
      stack.pop()
      pre = ''
    } else if (c === ';') pre = ''
    else pre += c
  }
  if (stack.length) bad.push(`样式结尾还有 ${stack.length} 个 { 没关`)
  check('样式表花括号配对、规则里没有误套规则', !bad.length, bad.slice(0, 5).join(' / '))
}

check('inject 写的是客户端短服务名', JSON.stringify(mod.inject) === JSON.stringify(['slots', 'locale', 'sidebarRight', 'sidebarRightTabs']))

// ── 注册 ──
const tabs = []
const slots = []
const opened = []
let onScreen = 'sA'
const ctx = {
  effect: (fn) => fn(),
  locale: { register: () => {}, t: () => '' },
  sidebarRightTabs: { register: (o) => { tabs.push(o); return () => {} } },
  sidebarRight: { mounted: { getSnapshot: () => onScreen }, openTab: (kind) => opened.push(kind) },
  slots: {
    inject: (name, fn) => fn(),
    register: (opts, comp) => { slots.push({ opts, comp }); return () => {} },
  },
  // DSH 0.2.1 起的服务：点选标签用（来源、会话、消息里的规则）
  inject: (deps, fn) => fn({ ...svc, effect: (f) => f() }),
}
const sources = []
const cmds = []
const rules = []
const bails = []
const svc = {
  inputTriggers: { registerSource: (src) => { sources.push(src); return () => {} } },
  sessions: { binding: (sid) => (sid === 'sA' ? { ctx: { bail: (self, name, req) => { bails.push({ name, req }); return true } } } : undefined) },
  uiConversation: { userText: { register: (r) => { rules.push(r); return () => {} } } },
  commandUi: { register: (c) => { cmds.push(c); return () => {} } },
}
mod.apply(ctx)

check('注册了一种右侧栏标签页', tabs.length === 1 && tabs[0].kind === 'design-studio' && tabs[0].keepMounted === true)
check('「+」菜单里有入口', Array.isArray(tabs[0].guide) && tabs[0].guide.length === 1 && typeof tabs[0].guide[0].icon === 'function')
const names = slots.map((s) => s.opts.name)
check('标签页内容 + 标题栏按钮两个槽', names.includes('sidebar.right.pane.tab') && names.includes('conversation.session.header.utilities'), names.join(','))
const body = slots.find((s) => s.opts.name === 'sidebar.right.pane.tab')
check('标签页内容按 key 对上标签页 id', body.opts.key === tabs[0].id)
const head = slots.find((s) => s.opts.name === 'conversation.session.header.utilities')
check('标题栏按钮有 id 和顺序', head.opts.id === 'dsh-design-studio' && typeof head.opts.order === 'number')

const { open } = head.opts.inject('sA')
open('sB')
check('别的会话开了新页面 → 不弹（不抢当前会话的右侧栏）', opened.length === 0)
open('sA')
check('当前会话开了新页面 → 弹出预览', opened.length === 1 && opened[0] === 'design-studio')
open('sB', true)
check('点按钮 → 总是打开', opened.length === 2)

// ── 空状态 ──
function text(el) {
  if (el == null || el === false) return ''
  if (typeof el === 'string' || typeof el === 'number') return String(el)
  if (Array.isArray(el)) return el.map(text).join('')
  if (typeof el.type === 'function') return text(el.type(el.props))
  return text(el.props && el.props.children) + (el.children || []).map(text).join('')
}
const loading = text(body.comp({ ...body.opts.inject('sEmpty') }))
check('还没拿到状态（DSH 刚启动）：先空着，不闪空状态', !loading.includes('打开 HTML'), loading)
mod._test.poller('sEmpty').state = { url: '' }
const emptyView = body.comp({ ...body.opts.inject('sEmpty') })
const emptyText = text(emptyView)
check('首页加载作品期间保留键盘可达的新建卡', !!findEl(emptyView, el => el.type === 'button' && el.props?.className === 'ddp-newcard new-design' && el.props['aria-haspopup'] === 'dialog') && !['打开 HTML', '最近设计', '精选'].some(label => emptyText.includes(label)) && !findEl(emptyView, el => el.type === 'textarea'), emptyText)
// 「＋ → 打开 HTML…」那块小面板：网页版只能输路径 / 端口，桌面版多一个「浏览…」
const { OpenHtmlPanel } = mod._test
const webTree = OpenHtmlPanel({ t: mod._test.makeT('zh'), sid: 's', browse: null, onClose: () => {} })
const webPanel = text(webTree)
check('打开 HTML 面板：网页版（没有桌面版的桥）不显示「浏览…」，占位给出文件路径和端口', !webPanel.includes('浏览…') && /html.*5173/.test(findEl(webTree, el => el.type === 'input')?.props.placeholder) && !findEl(webTree, el => el.type === 'p'), webPanel)
globalThis.__DSH_HOST_PATHS__ = { pathFor: (f) => '/Users/me/site/' + f.name }
const deskPanel = OpenHtmlPanel({ t: mod._test.makeT('zh'), sid: 's', browse: () => {}, onClose: () => {} })
const deskText = text(deskPanel)
check('打开 HTML 面板：桌面版有「浏览…」，保留路径输入框和选文件按钮', deskText.includes('浏览…') && !!findEl(deskPanel, el => el.type === 'input' && /html.*5173/.test(el.props.placeholder)) && !findEl(deskPanel, el => el.type === 'p'), deskText)
// 按钮本身：找树里 className 是 ddp-browse 的按钮（不光看字）
function findEl(el, ok) {
  if (el == null || el === false || typeof el !== 'object') return null
  if (Array.isArray(el)) { for (const x of el) { const r = findEl(x, ok); if (r) return r } return null }
  if (typeof el.type === 'function') return findEl(el.type(el.props), ok)
  if (ok(el)) return el
  return findEl(el.props && el.props.children, ok) || findEl(el.children || [], ok)
}
const isBrowse = (el) => el.type === 'button' && el.props && el.props.className === 'ddp-browse'
const deskBtn = findEl(deskPanel, isBrowse)
check('打开 HTML 面板：桌面版真有「浏览…」按钮、点得动', !!deskBtn && typeof deskBtn.props.onClick === 'function' && deskBtn.props.type === 'button')
// 排在哪：顶条（开始 / 市场 / 我的作品 / 灵感）→ 问话 → 大输入框 → 接着做 → 模板 → 收起的「打开 HTML」（地址框在里面）
const homeView = body.comp({ ...body.opts.inject('sEmpty') })
// 方案 A：一条常驻顶栏（.dd-top），首页没有自己的页签条
const bar = findEl(homeView, (el) => el.type === 'header' && /\bdd-top\b/.test(el.props?.className || ''))
const barTabs = []
findEl(bar, (el) => { if (el.type === 'button' && el.props && el.props.role === 'tab') barTabs.push(el); return false })
check('首页：顶上四个页签「首页 / 画布 / 素材库 / 我的」，首页选中；没开设计时「画布」占位但变淡点不动', barTabs.length === 4 && barTabs[0].props['aria-selected'] === true && barTabs.map(text).join(',') === '首页,画布,素材库,我的' &&
  barTabs[1].props['aria-disabled'] === true && barTabs[1].props['aria-selected'] === false && barTabs[1].props.tabIndex === -1, barTabs.map(text).join(','))
const startBox = findEl(homeView, (el) => el.props && el.props.className === 'ddp-start')
const kids = startBox ? [].concat(startBox.children || startBox.props.children || []).flat() : []
const at = (cls) => kids.findIndex((k) => k && typeof k === 'object' && ((k.props && k.props.className === cls) || (typeof k.type === 'function' && k.type.name === cls)))
check('首页只挂最近设计区（保持干净不和素材库重复），顶栏有新建菜单按钮', at('HomeWorks') >= 0 && ['ddp-newentry', 'HomeFeatured'].every(k => at(k) < 0) && !!findEl(bar, el => el.type === 'button' && el.props?.['aria-haspopup'] === 'menu'))
{
  const page = findEl(homeView, el => Array.isArray(el.children) && el.children.some(c => c?.props?.className === 'ddp-homebd'))
  const kids = page ? page.children.flat() : []
  check('首页滚动区后面紧跟回到顶部按钮', kids.length === 2 && kids[0].props.className === 'ddp-homebd' && kids[1].type === mod._test.ToTop)
}
const { checkStyle } = await import('../lib/gallery/policy.js')
const invalidFavorites = mod._test.STYLES.flatMap((x) => checkStyle(mod._test.savableStyle(x)).filter((p) => p.code !== 'contrast').map((p) => x.id + '/' + p.x))
check('20 套自带风格都符合收藏文件格式', mod._test.STYLES.length === 20 && !invalidFavorites.length, invalidFavorites.join(', '))
const warmFavorite = mod._test.myStyleOf({ id: 'favorite', mid: 'orderg-x__warm', name: '温暖手作', style: mod._test.savableStyle(mod._test.STYLES.find((x) => x.id === 'warm')) })
check('从收藏使用内置风格保留同一个风格 ID、字体和材质', warmFavorite.mine === 'favorite' && warmFavorite.id === 'warm' && warmFavorite.head === mod._test.STYLES.find((x) => x.id === 'warm').head)
const mirrored = { id: 'orderg-x__warm', style: { c: {} } }
const extra = { ...mirrored, id: 'community__warm' }
check('社区风格只去掉自带同源副本，保留其他作者和新风格', mod._test.communityStyles({ styles: [mirrored, extra, { ...extra, id: 'orderg-x__new' }, { id: 'empty' }] }).map((e) => e.id).join(',') === 'community__warm,orderg-x__new')
check('新建入口的样板确认使用本地动词，和加入对话区分', mod._test.ZH.styleUse === '选用' && mod._test.EN.styleUse === 'Use style')
check('社区风格按自身气质或已知标签归类，其余进入社区', [
  { style: { vibe: 'biz' } }, { tags: ['gallery', 'Eastern'] }, { tags: ['商业', 'min'] }, { tags: ['article'] }, {}
].map(mod._test.communityVibe).join(',') === 'biz,east,biz,community,community')
{
  const designs = ['web', 'slides', 'miniprogram'].map((kind) => ({ kind, title: { zh: '作品', en: 'Design' } }))
  const groups = (q) => mod._test.assetRows(mod._test.makeT({}), 'templates', { designs }, [], [], [], q).map((r) => r.group).join(',')
  const t = mod._test.makeT({})
  check('模板、风格和组件的列表加载时不渲染全零筛选栏', ['templates', 'styles', 'components'].every(tab => {
    const view = mod._test.LibraryView({ t, tab })
    const toolbar = findEl(view, el => el.props?.className === 'ddp-mkbar')
    const browser = findEl(view, el => el.props?.className === 'ddp-assetbrowser')
    const filters = el => el.type === mod._test.AssetIndex || el.props?.className === 'asset-index'
    return toolbar && !findEl(toolbar, filters) && !browser.children.flat().some(el => el && filters(el))
  }))
  check('样板尚未加载时，模板仍按载体归类，搜索支持类型 ID、中英文类型名',
    groups('') === 'web,slides,miniprogram' && groups('网页') === 'web' && groups('幻灯片') === 'slides' &&
    groups('Mini program') === 'miniprogram' && groups('miniprogram') === 'miniprogram')
}
{
  let opened = ''
  const mine = mod._test.LibraryView({ t: mod._test.makeT({}), tab: 'works', setTab: (k) => { opened = k } })
  const tabs = findEl(mine, (el) => el.props?.className?.includes('ddp-mineseg'))
  const buttons = tabs?.children.flat() || []
  buttons.find((button) => text(button) === '设计规范')?.props.onClick()
  check('作品加载时也能从我的进入设计规范，收藏和外壳入口同时可见', opened === 'brand' && buttons.map(text).join(',') === '设计,收藏,设计规范' && !!findEl(mine, el => el.props?.className?.includes('dd-mine-more')))
  const mineEn = mod._test.LibraryView({ t: mod._test.makeT({ locale: { bind: () => (key) => mod._test.EN[key] } }), tab: 'works', setTab: () => {} })
  check('英文我的页签：Designs / Favorites / Guidelines', (findEl(mineEn, (el) => el.props?.className?.includes('ddp-mineseg'))?.children.flat() || []).map(text).join(',') === 'Designs,Favorites,Guidelines')
}
// 回到顶部、点当前页签回顶、二级栏吸顶
{
  const { homeTabAct, scrollToTop, ToTop, TOP_AT, LibraryView, makeT, EN, STYLE } = mod._test
  check('一级页签：别的页签切过去，当前页签在素材详情里回列表，已在列表、首页或设计规范页回顶',
    homeTabAct('', '', '') === 'top' && homeTabAct('templates', 'assets', '') === 'top' && homeTabAct('styles', 'assets', 'warm') === 'list' &&
    homeTabAct('works', 'mine', '') === 'top' && homeTabAct('brand', 'mine', 'sys') === 'top' && homeTabAct('templates', 'mine', '') === 'go' &&
    homeTabAct('', 'assets', '') === 'go' && homeTabAct('works', '', '') === 'go')
  const fakeBody = (key, scrollTop = 480) => ({ scrollTop, dataset: key ? { scrollKey: key } : {}, events: [], dispatchEvent(e) { this.events.push(e.type) }, scrollTo(o) { this.to = o } })
  const navOf = () => ({ tab: 'templates', assets: 'templates', mine: 'works', focus: {}, filters: {}, scroll: {}, stack: [], visited: new Set(), assetIndicator: {}, mineIndicator: {}, workCounts: [null, null], wkSub: 'designs' })
  {
    const scroll = { k: 480, home: 900 }, a = fakeBody('k', 480), b = fakeBody('', 0)
    scrollToTop(a, scroll)
    globalThis.matchMedia = () => ({ matches: true })
    try { scrollToTop(b, scroll) } finally { delete globalThis.matchMedia }
    scrollToTop(null, scroll)
    check('回到顶部先叫停恢复滚动、记下的位置清零、标记正在回顶；已在顶部不标、减少动效时直接到顶',
      a.events.join() === 'ddp-top' && a.to?.top === 0 && a.to.behavior === 'smooth' && scroll.k === 0 && a.dataset.goingTop === '1' &&
      b.to?.behavior === 'auto' && scroll.home === 0 && !b.dataset.goingTop)
  }
  {
    const t = makeT({}), nav = navOf(), tabs = []
    nav.scroll.list = 700
    const view = LibraryView({ t, tab: 'templates', nav, setTab: k => tabs.push(k) })
    const browser = findEl(view, el => el.props?.className === 'ddp-assetbrowser')
    const bd = fakeBody('list')
    browser.props.ref.current = { closest: sel => sel === '.ddp-lib>.bd' ? bd : null }
    const buttons = findEl(browser, el => el.props?.className?.includes?.('ddp-assetseg')).children.flat()
    buttons.find(el => el.props['aria-selected']).props.onClick()
    const stayed = !tabs.length && bd.to?.top === 0 && nav.scroll.list === 0
    buttons.find(el => !el.props['aria-selected']).props.onClick()
    check('素材库二级页签：点当前那个回到顶部不切页，点别的照旧切', stayed && tabs.join() === 'styles', JSON.stringify({ tabs, to: bd.to }))
    const kids = view.children.flat()
    check('素材库、详情页的滚动区后面紧跟回到顶部按钮', kids.length === 2 && kids[0].props.className === 'bd' && kids[1].type === ToTop)
  }
  {
    const t = makeT({}), nav = navOf(), tabs = []
    const view = LibraryView({ t, tab: 'works', nav, setTab: k => tabs.push(k) })
    const bd = fakeBody('mine')
    findEl(view, el => el.props?.className === 'bd').props.ref.current = bd
    const buttons = findEl(view, el => el.props?.className?.includes?.('ddp-mineseg')).children.flat()
    buttons.find(el => text(el) === '设计').props.onClick()
    const stayed = !tabs.length && bd.to?.top === 0
    buttons.find(el => text(el) === '收藏').props.onClick()
    check('我的二级页签：点当前那个回到顶部，点别的照旧切', stayed && tabs.join() === 'inspire', JSON.stringify({ tabs, to: bd.to }))
  }
  {
    mod._test.marketStore.v = { designs: ['web', 'slides'].map((kind, i) => ({ id: 'd' + i, kind, title: { zh: '作品', en: 'Design' } })), systems: [], styles: [] }
    try {
      const view = LibraryView({ t: makeT({}), tab: 'templates', nav: navOf() })
      const kids = findEl(view, el => el.props?.className === 'ddp-assetbrowser').children.flat().filter(Boolean)
      const at = kids.findIndex(el => el.props?.className === 'ddp-mkbar')
      check('宽栏的第二行文字索引在吸顶栏外面，紧跟在它下面一起滚', at >= 0 && kids[at + 1]?.type === mod._test.AssetIndex &&
        !kids[at].children.flat().some(el => el?.type === mod._test.AssetIndex))
    } finally { mod._test.marketStore.v = null }
  }
  {
    const zh = ToTop({ t: makeT({}), scroll: {} }), en = ToTop({ t: makeT({ locale: { bind: () => key => EN[key] } }), scroll: {} })
    check('回到顶部按钮：中英文无障碍名和提示，纯图标', zh.type === 'button' && zh.props.type === 'button' && zh.props.className === 'ddp-totop' &&
      zh.props['aria-label'] === '回到顶部' && zh.props['data-tip'] === '回到顶部' && en.props['aria-label'] === 'Back to top' && !text(zh))
  }
  {
    const effects = [], saved = react.useLayoutEffect
    react.useLayoutEffect = fn => effects.push(fn)
    const scroll = { k: 0 }
    let btn
    try { btn = ToTop({ t: makeT({}), scroll, scrollKey: 'k1' }) } finally { react.useLayoutEffect = saved }
    const shown = new Set(), attrs = new Set(), on = {}, order = [], elCss = {}
    const tab = { focus: o => order.push(['focus', o]), getClientRects: () => [{}] }
    const el = { scrollTop: 0, offsetWidth: 400, clientWidth: 388, clientHeight: 500, dataset: { scrollKey: 'k' },
      style: { setProperty: (k, v) => { elCss[k] = v } },
      toggleAttribute: (k, v) => { if (v) attrs.add(k); else attrs.delete(k) },
      addEventListener: (k, f) => { on[k] = f }, removeEventListener: (k) => { delete on[k] },
      dispatchEvent: e => on[e.type]?.(e), scrollTo(o) { this.to = o; order.push(['scroll', o]) }, querySelectorAll: () => [{ getClientRects: () => [] }, tab], closest: () => null }
    const fake = { previousElementSibling: el, style: { setProperty: (k, v) => { fake[k] = v } }, classList: { toggle: (k, v) => { if (v) shown.add(k); else shown.delete(k) } }, contains: () => true }
    btn.props.ref.current = fake
    const saveDoc = globalThis.document
    globalThis.document = { activeElement: fake }
    const cleanup = effects[0]()
    const at = (y) => { el.scrollTop = y; on.scroll(); return shown.has('on') }
    try {
      // 已在顶部派发 ddp-top 不应进入 1.5s 隐藏期
      el.dispatchEvent(new Event('ddp-top'))
      const atTopNoLock = at(TOP_AT + 100) && !el.dataset.goingTop
      const hidden = !at(TOP_AT - 20) && attrs.has('data-scrolled')
      const far = at(TOP_AT + 300) && fake['--sb'] === '12px' && elCss['--bd-h'] === '500px'
      btn.props.onClick()
      // 先移交焦点再开始滚动；动画途中仍保持 goingTop 且按钮不闪出；点二级栏切页的 pointerdown 不提前清掉 goingTop；用户滚轮立刻打断并清掉 goingTop
      const focusFirst = order[0]?.[0] === 'focus' && order[0]?.[1]?.preventScroll === true && order[1]?.[0] === 'scroll'
      const going = !shown.has('on') && el.to?.top === 0 && el.dataset.goingTop === '1' && !at(600)
      on.pointerdown({ type: 'pointerdown', target: { closest: sel => sel === '.ddp-mkbar' ? {} : null } })
      const barPressKeepsGoing = el.dataset.goingTop === '1' && !shown.has('on')
      on.wheel({ type: 'wheel', target: { closest: () => null } })
      const wheelInterrupt = !el.dataset.goingTop && shown.has('on')
      // 再次点击并到达顶部：清掉 goingTop 与 data-scrolled
      btn.props.onClick()
      const top = !at(0) && !attrs.has('data-scrolled') && !el.dataset.goingTop
      // 回顶动画途中切二级页签（scrollKey 变化）：立即清除隐藏期并按新页位置同步
      at(900); btn.props.onClick(); el.scrollTop = 700; effects[1]()
      const tabSwitchSync = !el.dataset.goingTop && shown.has('on')
      check('回到顶部：先交焦点再回顶、顶部不误锁、点二级栏不提前清标记、滚轮打断即显、切页立刻同步',
        atTopNoLock && hidden && far && focusFirst && going && barPressKeepsGoing && wheelInterrupt && top && tabSwitchSync,
        JSON.stringify({ atTopNoLock, hidden, far, focusFirst, going, barPressKeepsGoing, wheelInterrupt, top, tabSwitchSync, order }))
    } finally {
      cleanup()
      globalThis.document = saveDoc
    }
    check('回到顶部：卸载时摘掉滚动监听并清掉进行中标记', !on.scroll && !on['ddp-top'] && !on.wheel && !el.dataset.goingTop)
  }
  {
    // 回顶途中 onScroll 不把正在滚的半路 scrollTop 写回 nav.scroll
    const nav = navOf(), view = LibraryView({ t: makeT({}), tab: 'templates', nav })
    const bdEl = findEl(view, el => el.props?.className === 'bd')
    const scrollKey = bdEl.props['data-scroll-key']
    nav.scroll[scrollKey] = 0
    bdEl.props.onScroll({ currentTarget: { scrollTop: 760, dataset: { goingTop: '1' }, closest: () => null } })
    const keptZero = nav.scroll[scrollKey] === 0
    bdEl.props.onScroll({ currentTarget: { scrollTop: 760, dataset: {}, closest: () => null } })
    check('回顶动画途中的滚动事件不把半路位置覆盖回缓存', keptZero && nav.scroll[scrollKey] === 760)
  }
  {
    // 模板、风格、设计系统统一在右上角选项菜单提供刷新，列表顶部不再多出重复的 .asset-refresh 按钮
    mod._test.marketStore.v = { keys: true, off: false, designs: [], systems: [], styles: [] }
    try {
      const checkTab = (tab) => {
        const view = LibraryView({ t: makeT({}), tab, nav: navOf() })
        const browser = findEl(view, el => el.props?.className === 'ddp-assetbrowser')
        const bar = browser.children.flat().find(el => el?.props?.className?.includes?.('ddp-mkbar'))
        const opts = bar?.children?.flat?.().find(el => typeof el?.type === 'function' && el.type.name === 'AssetOptions')
        const pt = browser.children.flat().find(el => typeof el?.type === 'function' && el.type.name === 'PageTransition')
        const kids = [pt?.props?.content?.children].flat(Infinity).filter(Boolean)
        const stray = kids.some(el => el?.props?.className?.includes?.('asset-refresh'))
        return { hasCatalog: !!opts?.props?.catalog, stray }
      }
      const tpl = checkTab('templates'), sty = checkTab('styles'), sys = checkTab('systems'), cmp = checkTab('components')
      check('模板、风格、设计系统统一在选项菜单里刷新，列表上方无重复刷新按钮；本地组件不带市场刷新',
        tpl.hasCatalog && !tpl.stray && sty.hasCatalog && !sty.stray && sys.hasCatalog && !sys.stray && !cmp.hasCatalog && !cmp.stray,
        JSON.stringify({ tpl, sty, sys, cmp }))
    } finally { mod._test.marketStore.v = null }
  }
  {
    // 首次市场请求失败（d=null, err 非空）时，风格页右上仍有独立刷新圆钮可重试（排序按钮只管排序）；没有目录（本地组件）时不出刷新钮
    mod._test.marketStore.v = null
    const view = LibraryView({ t: makeT({}), tab: 'styles', nav: navOf() })
    const browser = findEl(view, el => el.props?.className === 'ddp-assetbrowser')
    const bar = browser.children.flat().find(el => el?.props?.className?.includes?.('ddp-mkbar'))
    const opts = bar?.children?.flat?.().find(el => typeof el?.type === 'function' && el.type.name === 'AssetOptions')
    const withErr = opts.type({ ...opts.props, catalog: { d: null, err: 'network', busy: false, load: () => {} } })
    const noCat = opts.type({ ...opts.props, catalog: null })
    const errTip = withErr.children[0]?.props?.['data-tip'] || ''
    const plainTip = noCat.children[0]?.props?.['data-tip'] || ''
    const rfOf = (tree) => tree.children.flat().find((el) => /\basset-refresh\b/.test(el?.props?.className || ''))
    const rf = rfOf(withErr)
    check('首次市场请求失败时，风格页右上仍有独立刷新圆钮可重试；排序圆钮提示「排序：默认」；没有目录时不出刷新钮', errTip === '排序：默认' && plainTip === '排序：默认' &&
      !!rf && rf.props['data-tip'] === '刷新目录' && !rfOf(noCat), JSON.stringify({ errTip, plainTip, rf: rf?.props?.['data-tip'] }))
  }
  check('二级栏吸顶停在原位，是顶栏往下延伸的一截实色窗框（从滚动区上沿铺到页签条底边、一直不透明、点不穿），左右用阴影铺满不撑出横向溢出；纸的上沿一道铺满的发丝线；筛选菜单受滚动区高度约束可滚；回到顶部藏起时不可聚焦',
    /\.ddp-lib>\.bd>:is\(\.ddp-assetbrowser,\.ddp-mine-content\)>\.ddp-mkbar\{position:sticky;top:0;z-index:3;box-sizing:border-box;min-height:40px;margin:0 0 16px\}/.test(STYLE) &&
    /\.ddp-lib>\.bd>:is\(\.ddp-assetbrowser,\.ddp-mine-content\)>\.ddp-mkbar::after\{[^}]*inset:calc\(-1px - var\(--bd-pt,0px\)\) 0 0;pointer-events:auto;\s*background:var\(--dd-chrome\);box-shadow:0 0 0 100vmax var\(--dd-chrome\);clip-path:inset\(0 -100vmax\)/.test(STYLE) &&
    /\.ddp-lib>\.bd>:is\(\.ddp-assetbrowser,\.ddp-mine-content\)>\.ddp-mkbar::before\{[^}]*bottom:0;height:1px;[^}]*background:var\(--dd-line\);box-shadow:0 0 0 100vmax var\(--dd-line\);clip-path:inset\(0 -100vmax\)/.test(STYLE) &&
    !/\.ddp-mkbar::after\{[^}]*(opacity:0|backdrop-filter|-8px)/.test(STYLE) && !/\.ddp-lib>\.bd\[data-scrolled\][^{]*\.ddp-mkbar::after/.test(STYLE) &&
    /\.ddp-mkbar \.asset-options \.ddp-menu\{[^}]*max-height:[^}]*--bd-h[^}]*overflow-y:auto[^}]*overscroll-behavior:contain/.test(STYLE) &&
    /\.ddp-totop\{[^}]*visibility:hidden[^}]*transition:[^}]*var\(--dd-d2\)/.test(STYLE) && /\.ddp-totop\.on\{[^}]*visibility:visible/.test(STYLE) &&
    !/asset-index\{[^}]*sticky/.test(STYLE))
}
// 新建入口把配置合成一个 DSH 标签。
function findComp(el, name) {
  if (el == null || el === false || typeof el !== 'object') return null
  if (Array.isArray(el)) { for (const x of el) { const r = findComp(x, name); if (r) return r } return null }
  if (typeof el.type === 'function') return el.type.name === name ? el : findComp(el.type(el.props), name)
  return findComp(el.props && el.props.children, name) || findComp(el.children || [], name)
}
// 假的 DSH 输入框：空的（一个空段落）
const emptyEd = { querySelector: () => null, children: [{ textContent: '' }] }
globalThis.document = { querySelectorAll: () => [emptyEd] }
const sent = []
const iaNew = { captureInsertion: () => ({ start: 0, end: 0 }), insertText: (x) => { sent.push(x); return true }, submit: () => sent.push('<submit>') }
mod._test.toggleStore('sEmpty').sync(true)
const barFor = (ia, t = body.opts.inject('sEmpty').t) => findComp(body.comp({ sid: 'sEmpty', t, inputActions: ia }), 'NewDesignDialog')
const newBar = barFor(iaNew)
const formProps = { ...newBar.props, open: true }
const form = newBar.type(formProps)
const openedForm = form.children[0]
const initial = openedForm.type(openedForm.props)
{
  const T = mod._test
  const findAll = (el, ok, out = []) => { findEl(el, (x) => { if (ok(x)) out.push(x); return false }); return out }
  const types = [], secs = []
  findEl(initial, el => { if (el.props?.className === 'np-kd') types.push(el.props['data-kind']); if (el.props?.className === 'np-sec' || el.props?.className === 'np-sec np-base') secs.push(text(findEl(el, x => x.type === 'h3'))); return false })
  const more = findEl(initial, el => el.props?.className === 'np-kd more')
  const foot = findEl(initial, el => el.props?.className === 'np-ft')
  const secSubs = findAll(initial, el => el.props?.className === 'np-sh').map(el => findAll(el, x => x.type === 'span').length)
  check('新建：铺满侧栏的一张纸页（顶栏「← 新建设计」，四段 类型 / 外观 / 参考 / 尺寸与位置，段标题下没有解释小字，底栏摘要 + 取消 + 加入对话），没有输入框和「更多选项」',
    initial.props.className === 'ddp-newsheet ddp-newpaper' && initial.props.role === 'dialog' && initial.props['aria-modal'] === true &&
    text(findEl(initial, el => el.props?.className === 'np-hd')) === '新建设计' && secs.join() === '类型,外观,参考,尺寸与位置' && secSubs.join() === '0,0,0,0' &&
    !['做什么', '长什么样', '视觉基底', '参考素材', '规格与位置', '决定配色与字体', '不抢上面的配色'].some(w => text(initial).includes(w)) &&
    T.EN.newSecKind === 'Type' && T.EN.newSecLook === 'Appearance' && T.EN.newSecRefs === 'References' && T.EN.newSecSpec === 'Size and location' &&
    !['newSecLookD', 'newSecRefsD', 'newChange', 'newEdit', 'newBaseTitle', 'newBaseIntro'].some(k => k in T.ZH || k in T.EN) &&
    !findEl(initial, el => el.type === 'textarea') && !findEl(initial, el => /\bnew-more\b/.test(el.props?.className || '')) && !('newMore' in T.ZH) && !('newMoreHint' in T.EN) &&
    text(findEl(foot, el => el.props?.className === 'sum')).startsWith('网页，1280×800') && findAll(foot, el => el.type === 'button').map(text).join() === '取消,加入对话' &&
    !findEl(foot, el => el.type === 'button' && el.props.disabled), secs.join())
  check('类型：常用 6 种 +「更多 9」一行 7 格；另外 9 种按 屏幕 / 文档 / 演示 / 插件与外壳 分组，组名列 78px + 右侧严格 3 列（≤460px 2 列），15 种一个不少',
    types.join() === 'web,app,miniprogram,embedded,slides,poster' && T.NEW_KINDS.join() === types.join() && text(more).startsWith('更多 9') && more.props['aria-expanded'] === false &&
    T.NEW_GROUPS.map(([k]) => T.ZH[k]).join() === '屏幕,文档,演示,插件与外壳' && [...types, ...T.NEW_GROUPS.flatMap(([, ks]) => ks)].sort().join() === [...T.ASK_KINDS].sort().join() &&
    /\.ddp \.ddp-newpaper \.np-kinds\{display:grid;grid-template-columns:repeat\(7,minmax\(0,1fr\)\)/.test(T.STYLE) && /\.ddp \.ddp-newpaper \.np-mk \.row>em\{[^}]*width:78px/.test(T.STYLE) &&
    /\.ddp \.ddp-newpaper \.np-mk \.row>div\{[^}]*grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/.test(T.STYLE) &&
    /@container \(max-width:460px\)\{\.ddp \.ddp-newpaper \.np-mk \.row>div\{grid-template-columns:repeat\(2,minmax\(0,1fr\)\)\}\}/.test(T.STYLE))
  check('纸页样式：50px 窗框顶栏、纸色正文、底栏吸底；不再有整页推进的二级页（.np-pg.sub / .main.away / 来源大卡片都清掉）；四个小弹层同一套外壳，「风格」是 .np-sheet.lg（500×480）；rgba(0,0,0,.45) 蒙层；旧弹窗表单样式清掉了（跑命令那张小单子还在）',
    /\.ddp \.ddp-newpaper\{position:absolute;inset:0;z-index:20;[^}]*background:var\(--dd-paper\)/.test(T.STYLE) && /\.ddp \.ddp-newpaper \.np-hd\{flex:none;height:50px;[^}]*background:var\(--dd-chrome\)/.test(T.STYLE) &&
    /\.ddp \.ddp-newpaper \.np-ft\{height:60px;[^}]*background:var\(--dd-chrome\)/.test(T.STYLE) && /\.ddp \.ddp-newpaper \.np-bd\{flex:1 1 auto;min-height:0;overflow:auto/.test(T.STYLE) &&
    /\.ddp \.ddp-newpaper \.np-pg\{position:absolute;inset:0;display:flex;flex-direction:column;background:var\(--dd-paper\)\}/.test(T.STYLE) &&
    !/np-pg\.sub|np-pg\.main\.away|\.np-srcs?\b|\.np-intro\b|\.np-box\b/.test(T.STYLE) && !/np-pg sub|np-srcs|np-intro|np-box|setPage|goBase|basePg/.test(src) &&
    /\.ddp \.ddp-newpaper \.np-sheet\{position:relative;width:min\(452px,100%\)/.test(T.STYLE) && /\.ddp \.ddp-newpaper \.np-sheet\.lg\{width:min\(500px,100%\);height:min\(480px,100%\)\}/.test(T.STYLE) &&
    /\.ddp \.ddp-newpaper \.np-scrim\{[^}]*background:rgba\(0,0,0,\.45\)/.test(T.STYLE) && !/\.(new-kinds|new-chip|new-sizes|new-tpl|new-sizeline|new-more|new-reference|device-toggle)(?![\w-])/.test(T.STYLE) &&
    /\.ddp \.ddp-newveil>\.ddp-run-sheet\{/.test(T.STYLE) && /\.ddp \.ddp-run-sheet \.new-body\{/.test(T.STYLE))
  const chg = findAll(initial, el => el.props?.className === 'chg')
  const rows = ['np-brow', 'np-srow'].map(c => findEl(initial, el => el.props?.className === c))
  check('「风格」「尺寸与位置」两行右端只有一个 14px 的 ›（--dd-t3，悬停 / 聚焦亮到 --dd-t2），没有「换」「改」字',
    chg.length === 2 && chg.every(el => el.props['aria-hidden'] === true && text(el) === '' && el.children.length === 1) && rows.every(r => !!r && r.children.at(-1)?.props?.className === 'chg' && !/[换改]$|Change$|Edit$/.test(text(r))) &&
    /\.ddp \.ddp-newpaper \.chg\{[^}]*color:var\(--dd-t3\)/.test(T.STYLE) && /\.ddp \.ddp-newpaper \.chg svg\{width:14px;height:14px\}/.test(T.STYLE) &&
    /\.ddp \.ddp-newpaper :is\(\.np-brow,\.np-srow\):is\(:hover,:focus-visible\) \.chg\{color:var\(--dd-t2\)\}/.test(T.STYLE), chg.map(text).join('|'))
  check('「风格」弹层页签：下划线式 .np-mtabs / .np-mtab，选中只有一道 2px 下划线，没有蓝点',
    /\.ddp \.ddp-newpaper \.np-mtabs\{[^}]*height:38px;[^}]*border-bottom:1px solid var\(--dd-line\)/.test(T.STYLE) &&
    /\.ddp \.ddp-newpaper \.np-mtab::after\{[^}]*height:2px;[^}]*transform:scaleX\(0\)/.test(T.STYLE) && /\.ddp \.ddp-newpaper \.np-mtab\[aria-selected=true\]::after\{transform:none\}/.test(T.STYLE) &&
    !/\.np-mtab[^{]*(?:>i|::before|\.on)[^{]*\{/.test(T.STYLE) && !/\.np-src>i\.on/.test(T.STYLE))
}
const plusGroups = findComp(bar, 'HomeMore').props.groups
const plusNames = plusGroups.flatMap(([, items]) => items.map(x => x[1]))
check('首页顶栏「＋」去掉重复的新建，分「打开」「其他」两组', plusGroups.map(([name, items]) => name + '：' + items.map(x => x[1]).join(' / ')).join(' ｜ ') ===
  '打开：打开 HTML… / 打开设计文件夹 / 打开现有项目 / 导入设计包（zip） ｜ 其他：参考图… / 设计规范… / 设计专用模型 / 无头浏览器 / 怎么用' && !plusNames.includes('新建设计'), plusNames.join(' '))
// 新建设计纸页：类型 / 风格 / 参考 / 尺寸与位置；视觉基底只选一种，参考另加；四个小弹层同一套外壳，Esc 一层层退
{
  const liveOf = (Comp, props) => {
    const box = { states: [], at: 0 }, refs = []
    return (patch) => {
      const prev = [keptRefs, keptAt]
      box.at = 0; hookRun = box; keptRefs = refs; keptAt = 0
      try { return Comp(patch ? { ...props, ...patch } : props) } finally { hookRun = null; [keptRefs, keptAt] = prev }
    }
  }
  const NewDesignForm = openedForm.type
  const T = mod._test, tz = formProps.t
  const cls = (el, c) => typeof el?.props?.className === 'string' && el.props.className.split(' ').includes(c)
  const findAll = (el, ok, out = []) => { findEl(el, (x) => { if (ok(x)) out.push(x); return false }); return out }
  // 类型：「更多 9」展开成分组网格；DSH 插件 / 套外框 / 申报书那种图没有「风格」
  {
    const render = liveOf(NewDesignForm, { ...openedForm.props, draft: { current: { kind: 'web' } } })
    let ui = render()
    findEl(ui, el => cls(el, 'np-kd') && cls(el, 'more')).props.onClick()
    ui = render()
    const fold = findEl(ui, el => cls(el, 'np-fold'))
    const rows = findAll(fold, el => el.props?.className === 'row')
    check('「更多 9」展开：屏幕 3 / 文档 3 / 演示 1 / 插件与外壳 2，组名在左、类型在右，按钮变「收起」',
      cls(fold, 'open') && fold.props.inert === undefined && rows.map(r => text(findEl(r, x => x.type === 'em')) + findAll(r, x => cls(x, 'np-kc')).length).join() === '屏幕3,文档3,演示1,插件与外壳2' &&
      text(findEl(ui, el => cls(el, 'np-kd') && cls(el, 'more'))).startsWith('收起'), rows.map(text).join('|'))
    const autoSum = text(findEl(ui, el => cls(el, 'np-ft'))).includes('外观自动')
    findEl(fold, el => el.props?.['data-kind'] === 'dshplugin').props.onClick()
    ui = render()
    const noLook = autoSum && !findEl(ui, el => cls(el, 'np-base')) && !text(findEl(ui, el => cls(el, 'np-ft'))).includes('外观自动')
    findEl(ui, el => cls(el, 'np-kc') && el.props['data-kind'] === 'diagram').props.onClick()
    ui = render()
    const dgChips = findAll(ui, el => cls(el, 'np-chip'))
    const lookDiagram = !!findEl(ui, el => cls(el, 'np-base'))
    dgChips.find(c => text(c) === tz(T.DG_SUBS.find(x => x.id === 'proposal').k)).props.onClick()
    ui = render()
    check('DSH 插件、套外框、申报书技术路线图没有「外观」（别的图种、其他类型都有，底栏摘要写「外观自动」）；路线图下面出图种小标签',
      noLook && lookDiagram && dgChips.length === T.DG_SUBS.length && !findEl(ui, el => cls(el, 'np-base')) &&
      T.newLookOff('framed') && T.newLookOff('dshplugin') && T.newLookOff('diagram', 'proposal') && !T.newLookOff('diagram', 'arch') && !T.newLookOff('web'))
  }
  // 参考：整块虚线就是拖放区（进出计数 + 0.9 秒保险），三颗加入按钮 + 提示；拖进来亮「松手加入参考」，满 6 项亮警告色
  {
    let refs = []
    const setRefs = (v) => { refs = typeof v === 'function' ? v(refs) : v }
    const img = (name, type = 'image/png') => ({ name, type, size: 10 })
    const dz = liveOf(NewDesignForm, { ...openedForm.props, draft: { current: { kind: 'web' } }, setRefs })
    const ev = (files = []) => ({ dataTransfer: { types: ['Files'], files, items: [], dropEffect: '' }, preventDefault() { this.pd = true }, stopPropagation() { this.sp = true } })
    let v = dz({ refs })
    const drop0 = findEl(v, el => cls(el, 'np-drop'))
    const enter = ev()
    drop0.props.onDragEnter(enter)
    v = dz({ refs })
    const lit = cls(findEl(v, el => cls(el, 'np-drop')), 'over') && text(findEl(v, el => cls(el, 'np-dover'))) === '松手加入参考'
    findEl(v, el => cls(el, 'np-drop')).props.onDragLeave(ev())
    v = dz({ refs })
    const off = !cls(findEl(v, el => cls(el, 'np-drop')), 'over')
    const dropped = ev([img('a.png'), img('notes.txt', 'text/plain'), img('b.jpg', 'image/jpeg')])
    findEl(v, el => cls(el, 'np-drop')).props.onDrop(dropped)
    v = dz({ refs })
    const thumbs = findAll(v, el => cls(el, 'np-rf'))
    const sheetDrop = ev([img('c.png')])
    v.props.onDrop(sheetDrop)
    const paste = { clipboardData: { files: [img('shot.png')] }, target: { closest: () => null }, preventDefault() { this.pd = true }, stopPropagation() { this.sp = true } }
    v.props.onPaste(paste)
    v = dz({ refs })
    const acts = findAll(findEl(v, el => cls(el, 'np-dact')), el => el.type === 'button').map(text)
    check('参考拖放：拖进来整块亮「松手加入参考」、离开熄灭；松手只收图片（文本文件不收）；纸页别处不收也不交给整个设计台；⌘V 粘贴截图直接加入；按钮「+ 图片 / + 收藏 / + 模板」',
      enter.pd && enter.sp && lit && off && dropped.pd && dropped.sp && thumbs.length === 2 && sheetDrop.pd && sheetDrop.sp && paste.pd &&
      refs.map(f => f.name).join() === 'a.png,b.jpg,shot.png' && text(findEl(v, el => cls(el, 'np-count'))) === '3/6' &&
      acts.join() === '图片,收藏,模板' && text(findEl(v, el => cls(el, 'np-dhint'))) === `拖入图片或 ${T.MOD}V 粘贴` &&
      text(findEl(v, el => cls(el, 'np-sh') && text(el).startsWith('参考'))) === '参考' && findEl(v, el => cls(el, 'np-drop')).props['aria-label'] === `参考（拖入图片或 ${T.MOD}V 粘贴）` &&
      T.EN.newAddLocal === 'Image' && T.EN.newAddFav === 'Saved' && T.EN.newAddTpl === 'Template' && T.EN.newDropHint === 'Drop images or paste with {k}' && T.EN.newDropOn === 'Drop to add reference', refs.map(f => f.name).join())
    findAll(v, el => cls(el, 'np-rf'))[0].children.flat().find(x => x && cls(x, 'x')).props.onClick()
    refs = [...refs, img('d.png'), img('e.png'), img('f.png'), img('g.png')]
    v = dz({ refs })
    findEl(v, el => cls(el, 'np-drop')).props.onDragEnter(ev())
    v = dz({ refs })
    const fullDrop = ev([img('h.png')])
    findEl(v, el => cls(el, 'np-drop')).props.onDrop(fullDrop)
    v = dz({ refs })
    check('参考最多 6 项：× 移除一张；满了拖放区亮警告「已满 6 项」，再拖进来不收并提示，「+ 图片」变灰',
      refs.length === 6 && !refs.some(f => f.name === 'a.png') && !refs.some(f => f.name === 'h.png') && text(findEl(v, el => cls(el, 'np-alert'))) === '已满 6 项' &&
      text(findEl(v, el => cls(el, 'np-dover'))) === '已满 6 项' && T.EN.newDropFull === 'Max {n} items' &&
      findEl(v, el => cls(el, 'np-ac') && text(el) === '图片').props.disabled === true && /\.np-drop\.over\.full \.np-dover\{border-color:var\(--dd-warn\)/.test(T.STYLE))
  }
  {
    // 「存到」一行：默认写明存哪（当前项目 / DSH 设计），悬停看完整路径；「更改」展开输入框，改过才高亮、带「恢复默认」
    const T = mod._test, tz = T.makeT('zh'), picked = []
    const where = { base: '/Users/me/site', inProject: true }
    const sw = liveOf(T.SaveWhere, { t: tz, where, value: '', onChange: v => picked.push(v) })
    let v = sw()
    const tx = findEl(v, el => el.props?.className === 'dd-swtx')
    findEl(v, el => el.props?.className === 'lk dd-swchange').props.onClick()
    const opened = sw()
    const custom = sw({ value: '/Work/Brand' })
    findEl(custom, el => el.props?.className === 'lk dd-swreset').props.onClick()
    const en = liveOf(T.SaveWhere, { t: T.makeT({ locale: { bind: () => (key) => T.EN[key] } }), where: { base: '/Users/me/DSH 设计', inProject: false }, value: '', onChange: () => {} })()
    check('「存到」一行：当前项目 / 默认 / 自定义三种写法，悬停完整路径，更改展开输入、恢复默认清空',
      text(tx) === '存到：当前项目（site）' && tx.props.title === '/Users/me/site' && !findEl(v, el => el.type === 'input') &&
      !!findEl(opened, el => el.type === 'input' && el.props['aria-label'] === '存放位置' && el.props.placeholder === '/Users/me/site') &&
      custom.props.className.includes(' on') && text(findEl(custom, el => el.props?.className === 'dd-swtx')) === '存到：Brand' && findEl(custom, el => el.props?.className === 'dd-swtx').props.title === '/Work/Brand' &&
      picked.length === 1 && picked[0] === '' && text(en).startsWith('Save to: default (DSH 设计)'), text(tx) + ' | ' + text(en))
  }
  // 风格：6 种来源只选一种；加入对话时先把模板下载好、参考图存好，再拼成〔新设计〕里唯一一行「视觉基底」（发给模型的协议不变）
  {
    const prevSys = T.sysCache.v, prevFetch = globalThis.fetch
    const def = { id: 'brand', name: 'Brand', dir: '/S/brand', default: true, colors: { primary: '#123456', accent: '#abcdef', bg: '#ffffff', text: '#111111' } }
    const alt = { id: 'alt', name: 'Alt', dir: '/S/alt', colors: {} }
    const staged = []
    const tpl = (id, kind = 'web') => ({ id, rev: '1', type: 'template', kind, title: { zh: '模板' + id, en: 'Tpl ' + id }, screens: ['a.html'] })
    const style = T.STYLES.find(x => x.id === 'warm')
    const shot = { name: 'shot.png', type: 'image/png', size: 10 }
    const saveRef = async (f) => ({ path: '/refs/' + f.name, w: 30, h: 40, palette: { colors: [], light: true } })
    // 跑一次「加入对话」：真的走 addNewDesign 插进输入框，回头看插了什么
    const run = async (current, extra = {}, draft = { current }) => {
      sent.length = 0
      const got = [], cleared = []
      const f = liveOf(NewDesignForm, { ...openedForm.props, draft, refs: [], setRefs: (v) => cleared.push(v), saveRef, onClose: () => cleared.push('close'), onAdd: (o) => { got.push(o); return newBar.props.onAdd(o) }, ...extra })
      const v = f()
      v.props.ref.current = { isConnected: true }
      await findEl(v, el => cls(el, 'start')).props.onClick()
      const brow = findEl(v, el => cls(el, 'np-brow'))
      return { v, after: f(), got: got[0], msg: sent[0] || '', card: text(brow), small: text(findEl(brow, el => el.type === 'small')), sum: text(findEl(v, el => cls(el, 'sum'))), cleared }
    }
    const oneChip = (msg, t = tz) => !!T.chipOf(msg, t) && T.chipRanges(msg + '\n\n补充说明').length === 1 && T.chipRanges(msg + '\n\n补充说明')[0].end === msg.length
    const toggles = []
    globalThis.fetch = async (u, o) => {
      const b = JSON.parse(o.body)
      if (u.endsWith('/toggle')) {
        toggles.push(b)
        return Response.json({ enabled: b.enabled, enabledBy: 'manual' })
      }
      staged.push(b.id)
      return b.id === 'bad' ? new Response(JSON.stringify({ error: '下载失败' }), { status: 500 }) : new Response(JSON.stringify({ id: b.id, rev: '1', shots: [], dir: '/stage/' + b.id }))
    }
    try {
      T.sysCache.v = { dir: '/S', systems: [def, alt] }
      const toggle = T.toggleStore('sEmpty')
      toggle.sync(false, 'default')
      open('sEmpty', true)
      cmds.find(c => c.name === 'design-library').ui.run({ sessionId: 'sEmpty' })
      const cancel = liveOf(NewDesignForm, { ...openedForm.props, draft: { current: {} } })()
      findEl(findEl(cancel, el => cls(el, 'np-ft')), el => cls(el, 'ghost')).props.onClick()
      check('普通新会话：打开侧栏、浏览设计库、进入新建设计再取消，保持默认关闭', !toggles.length && !toggle.enabled && toggle.enabledBy === 'default')
      const d = await run({ kind: 'web' }, { refs: [shot] })
      check('普通新会话：点「加入对话」开启一次，插入设计标签，留给用户发送',
        toggles.length === 1 && toggles[0].session === 'sEmpty' && toggles[0].enabled === true &&
        toggle.enabled && toggle.enabledBy === 'manual' && sent.length === 1 && oneChip(sent[0]))
      check('有默认设计规范：风格自动选上它（卡片两行「设计规范 / Brand」+ 小标签「默认」）；加入对话写成「设计规范」那一行，参考图只学版式',
        d.card === '设计规范Brand默认' && d.small === '设计规范' && d.got.base.mode === 'system' && d.got.base.dir === '/S/brand' && d.got.noDefault === false &&
        d.msg.split('\n')[0] === '〔新设计〕网页，1280×800，设计规范「Brand」' && d.msg.includes(tz('newSysLine', { name: 'Brand', dir: '/S/brand' })) &&
        d.msg.includes(tz('refAskNewLay')) && !d.msg.includes(tz('refAskNew')) && d.msg.includes('/refs/shot.png') && oneChip(d.msg) && d.cleared.some(x => Array.isArray(x) && !x.length), d.msg)
      const a = await run({ kind: 'web', base: { mode: 'auto' } })
      check('装了默认规范却选「自动」：卡片只一行「自动」（没有小字分类），底栏写「外观自动」；对话里照旧明说这次不用默认规范（下次照旧）',
        a.card === '自动' && a.small === '' && a.sum.includes('外观自动') && a.got.base === null && a.got.noDefault === true && a.msg.split('\n')[0] === '〔新设计〕网页，1280×800，让 AI 挑' &&
        a.msg.includes(tz('newNoDefSys')) && oneChip(a.msg), a.msg)
      const s = await run({ kind: 'app', base: { mode: 'system', sys: alt } })
      const tp = await run({ kind: 'web', base: { mode: 'template', tpl: tpl('t1'), tplMode: 'edit' }, tplRefs: [tpl('t2', 'app')] })
      const lay = await run({ kind: 'web', base: { mode: 'template', tpl: tpl('t3'), tplMode: 'layout' } })
      const lock = await run({ kind: 'web', base: { mode: 'template', tpl: tpl('t4', 'app'), tplMode: 'edit' } })
      const st = await run({ kind: 'web', base: { mode: 'style', sty: style } })
      const pj = await run({ kind: 'web', base: { mode: 'project', dir: '/code/site', name: 'site' } })
      const wk = await run({ kind: 'web', base: { mode: 'work', dir: '/D/old\nshop', name: 'Old\r\nShop' } })
      const ur = await run({ kind: 'web', base: { mode: 'url', url: 'https://stripe.com/pricing' } })
      check('卡片两行（小字分类 + 名字）：设计规范 / 模板 / 风格 / 项目与设计（当前项目和已有设计都算）/ 网址',
        [[s, '设计规范', 'Alt'], [tp, '模板', '模板t1'], [st, '风格', style.zh], [pj, '项目与设计', 'site'], [wk, '项目与设计', 'Old\r\nShop'], [ur, '网址', 'stripe.com/pricing']].every(([x, a, b]) => x.small === a && x.card.startsWith(a + b)) &&
        lay.sum.includes('模板t3（仅参考版式）') && text(findEl(lock.v, el => cls(el, 'np-bft') && !!findEl(el, x => x.type === 'button' && x.props['aria-label'] === '移除模板'))).endsWith('仅App可基于模板修改'),
        [s, tp, st, pj, wk, ur].map(x => x.card).join(' | '))
      check('6 种视觉基底各写一行：设计规范 / 基于模板（在这套上改、仅参考版式、换了类型锁成参考）/ 风格卡 / 参照项目 / 沿用设计 / 照网址；名字里的换行压成空格',
        s.msg.includes(tz('newSysLine', { name: 'Alt', dir: '/S/alt' })) && s.msg.startsWith('〔新设计〕App，') &&
        tp.msg.includes(tz('newTplBaseEdit', { name: '模板t1', dir: '/stage/t1' })) && tp.msg.split('\n')[0].endsWith('模板「模板t1」') && tp.msg.includes(tz('newRefTpl', { name: '模板t2', dir: '/stage/t2' })) &&
        lay.msg.includes(tz('newTplBaseRef', { name: '模板t3', dir: '/stage/t3' })) && lock.msg.includes(tz('newTplBaseRef', { name: '模板t4', dir: '/stage/t4' })) &&
        st.got.style === style && st.msg.includes(style.c.primary) && st.msg.split('\n')[0].endsWith(style.zh) && !st.msg.includes('视觉基底：') &&
        pj.msg.includes(tz('newLikeProj', { dir: '/code/site' })) && pj.msg.split('\n')[0].endsWith('参照当前项目') &&
        wk.msg.includes(tz('newLikeWork', { name: 'Old Shop', dir: '/D/old shop' })) && !/Old\r?\nShop|old\nshop/.test(wk.msg) &&
        ur.msg.includes(tz('newLikeUrl', { url: 'https://stripe.com/pricing' })) && ur.msg.split('\n')[0].endsWith('照「stripe.com」') &&
        [s, tp, lay, lock, st, pj, wk, ur].every(x => oneChip(x.msg) && x.msg.split('\n').filter(l => l.startsWith('视觉基底：')).length <= 1), [s, tp, lay, lock, st, pj, wk, ur].map(x => x.msg.split('\n').slice(-1)[0]).join(' | '))
      check('模板先下载到本地（基底和参考模板都下）：加入对话前按 id 要 mstage，拿目录写进对话',
        ['t1', 't2', 't3', 't4'].every(id => staged.includes(id)) && tp.got.base.dir === '/stage/t1' && tp.got.tplRefs[0].dir === '/stage/t2' && tp.cleared.includes('close'))
      const keep = { current: { kind: 'web', base: { mode: 'template', tpl: tpl('t5'), tplMode: 'edit' } } }
      staged.length = 0
      await run(keep.current, {}, keep)
      await run(keep.current, {}, keep)
      const once = staged.join()
      const bad = await run({ kind: 'web', base: { mode: 'template', tpl: tpl('bad'), tplMode: 'edit' }, tplRefs: [tpl('t2')] }, { refs: [shot] })
      check('同一套模板（id@rev）下载过就记着不再下；下载失败：红字提示、不插对话、参考和选择都留着',
        once === 't5' && !bad.got && bad.msg === '' && !bad.cleared.length && text(findEl(bad.after, el => cls(el, 'np-alert'))).includes('下载失败') &&
        !findEl(bad.after, el => cls(el, 'start')).props.disabled, once)
      T.sysCache.v = { dir: '/S', systems: [] }
      const none = await run({ kind: 'web' }, { refs: [shot] })
      check('没有默认规范、也没挑：卡片只一行「自动」，对话里没有视觉基底行，参考图照它的风格来', none.card === '自动' && none.small === '' && none.got.base === null &&
        none.got.noDefault === false && !none.msg.includes('视觉基底：') && none.msg.includes(tz('refAskNew')) && oneChip(none.msg), none.msg)
      const failed = await run({ kind: 'web' }, { refs: [shot], onAdd: async () => false })
      check('插不进对话框：红字提示，参考不清空、新建不关', !failed.cleared.length && text(findEl(failed.after, el => cls(el, 'np-alert'))) === tz('newInsertFail'))
    } finally {
      T.sysCache.v = prevSys
      globalThis.fetch = prevFetch
      sent.length = 0
    }
  }
  // 〔新设计〕标签的解析：英文、旧版消息（没有视觉基底行、参考图是旧的「照这张图的风格」）都还认成一整个标签
  {
    const te = T.makeT({ locale: { bind: () => key => T.EN[key] } })
    const ref = (t, layout) => T.formatRef(t, { path: '/r/a.png', w: 30, h: 40, palette: { colors: [], light: true }, kind: 'web', hasDesign: false, layout }).trim()
    const msgOf = (t, lines) => [t('newDesignHead', { choices: [t('kindWeb'), '1280×800', 'X'].join(t('csep')) }), t('askKindLine', { k: t('kindWeb') }), t('newDesignSize', { size: '1280×800' }), ...lines].join('\n')
    const ok = (t, lines) => { const m = msgOf(t, lines); const r = T.chipRanges(m + '\n\n' + 'tail'); return !!T.chipOf(m, t) && r.length === 1 && r[0].end === m.length }
    const bases = (t) => [t('newSysLine', { name: 'A', dir: '/a' }), t('newTplBaseEdit', { name: 'A', dir: '/a' }), t('newTplBaseRef', { name: 'A', dir: '/a' }), t('newLikeWork', { name: 'A', dir: '/a' }),
      t('newLikeProj', { dir: '/a' }), t('newLikeUrl', { url: 'https://a.com' }), t('newNoDefSys')]
    check('解析：每种视觉基底行 + 参考模板 + 只学版式的参考图，中英文都认成一个〔新设计〕标签',
      [tz, te].every(t => bases(t).every(b => ok(t, [t('newDevices', { devices: '390x844, 820x1180' }), t('newInFolder', { dir: '/x' }), b, t('newRefTpl', { name: 'B', dir: '/b' }), t('newRefTpl', { name: 'C', dir: '/c' }), ref(t, true), ref(t, false)]))))
    check('解析：旧版〔新设计〕（风格卡 + 照参考图风格，没有视觉基底行）照样认', [tz, te].every(t => ok(t, [T.formatStyle(t, T.STYLES[0], false, true), ref(t, false)]) && ok(t, [ref(t, false), ref(t, false)]) && ok(t, [])))
    check('解析：视觉基底只认一行（写两行不算同一个标签）', [tz, te].every(t => { const m = msgOf(t, [t('newNoDefSys'), t('newNoDefSys')]); return T.chipRanges(m)[0]?.end !== m.length }))
  }
  // 四个小弹层（外观 / 尺寸与位置 / 收藏 / 模板）同一套居中外壳；里面改的是草稿，「确定」才写回纸页，取消 / × / 蒙层 / Esc 丢掉草稿；
  // Esc：小弹层 → 关掉新建，一层一层退，焦点还给点开它的按钮
  {
    const prevLE = react.useLayoutEffect, W = globalThis.window, prevW = { add: W.addEventListener, rm: W.removeEventListener, iw: W.innerWidth, ih: W.innerHeight }, prevSys = T.sysCache.v
    const prevInsp = T.inspireStore.items, prevFetch = globalThis.fetch
    const keys = [], closed = [], focused = [], tabFocus = []
    react.useLayoutEffect = (fn) => { try { fn() } catch { /* 假 DOM：挂上键盘监听就够 */ } }
    Object.assign(W, { addEventListener: (type, fn) => { if (type === 'keydown') keys.push(fn) }, removeEventListener: () => {}, innerWidth: 1200, innerHeight: 800 })
    T.marketStore.v = { keys: true, designs: [{ id: 'w1', rev: '1', type: 'template', kind: 'web', title: { zh: '模板w1', en: 'w1' }, screens: ['a.html'] }, { id: 'a1', rev: '1', type: 'template', kind: 'app', title: { zh: '模板a1', en: 'a1' }, screens: ['a.html'] }], systems: [], styles: [] }
    T.sysCache.v = { dir: '/S', systems: [{ id: 'brand', name: 'Brand', dir: '/S/brand', default: true, colors: { primary: '#123456', accent: '#abcdef', bg: '#ffffff', text: '#111111' } }] }
    try {
      const pane = { isConnected: true, closest: () => null, getBoundingClientRect: () => ({ width: 580, height: 700, left: 0, top: 0, right: 580, bottom: 700 }) }
      const sheet = { isConnected: true, closest: (q) => (q === '.ddp' ? pane : null), contains: () => true, focus: () => {}, querySelector: () => null }
      const draft = { current: { kind: 'web' } }
      const f = liveOf(NewDesignForm, { ...openedForm.props, draft, ownsKey: () => true, onClose: (v) => closed.push(String(v)), where: { base: '/code/site', inProject: true }, current: { dir: '/D/cur', name: 'Cur' } })
      let v = f()
      v.props.ref.current = sheet
      v = f()
      const esc = () => { const e = { key: 'Escape', target: { closest: () => null }, preventDefault() {}, stopImmediatePropagation() {} }; keys.at(-1)(e) }
      const tick = () => new Promise(r => setTimeout(r, 0))
      const later = () => new Promise(r => setTimeout(r, 260)) // 以前点一下就选定的项 200ms 后自己收起：现在等过了也不收
      const btnEl = (name) => ({ isConnected: true, focus: () => focused.push(name) })
      const raw = (el, ok) => { // 不展开子组件，直接在树里找（StyleCards、SizeRow、SaveWhere 本身）
        if (el == null || typeof el !== 'object') return null
        if (Array.isArray(el)) { for (const x of el) { const r = raw(x, ok); if (r) return r } return null }
        return ok(el) ? el : raw(el.props && el.props.children, ok) || raw(el.children || [], ok)
      }
      const mdlOf = (v) => findEl(v, el => cls(el, 'np-mdl'))
      const sheetOf = (v) => findEl(v, el => cls(el, 'np-sheet'))
      const isOpen = (v) => cls(mdlOf(v), 'on') && !mdlOf(v).props.hidden && !!sheetOf(v)
      const tabsOf = (v) => findAll(v, el => el.props?.role === 'tab')
      const selTab = (v) => tabsOf(v).find(el => el.props['aria-selected'] === true)?.props['data-tab']
      const tabTo = (k) => { findEl(v, el => el.props?.role === 'tab' && el.props['data-tab'] === k).props.onClick(); v = f() }
      const arrow = (key) => { const e = { key, preventDefault() { this.pd = true } }; findEl(v, el => el.props?.role === 'tablist').props.onKeyDown(e); v = f(); return e }
      const openBase = () => { findEl(v, el => cls(el, 'np-brow')).props.onClick({ currentTarget: btnEl('card') }); v = f() }
      const openSpec = () => { findEl(v, el => cls(el, 'np-srow')).props.onClick({ currentTarget: btnEl('spec') }); v = f() }
      const openTpl = () => { findEl(v, el => cls(el, 'np-ac') && text(el) === '模板').props.onClick({ currentTarget: btnEl('tpl') }); v = f() }
      const card = () => text(findEl(v, el => cls(el, 'np-brow')))
      const mfText = () => text(findEl(sheetOf(v), el => cls(el, 'np-mf')))
      const mBtn = (name) => findAll(sheetOf(v), el => el.type === 'button' && text(el) === name).at(-1)
      const ok = async () => { mBtn('确定').props.onClick(); await tick(); v = f() }
      const cancel = async () => { mBtn('取消').props.onClick(); await tick(); v = f() }
      const xOut = async () => { findEl(sheetOf(v), el => cls(el, 'np-x')).props.onClick(); await tick(); v = f() }
      const scrim = async () => { findEl(v, el => cls(el, 'np-scrim')).props.onPointerDown(); await tick(); v = f() }
      const escOut = async () => { esc(); await tick(); v = f() }
      const swapOf = () => { const el = findEl(sheetOf(v), x => cls(x, 'np-swap')); return el && el.props.role === 'status' ? text(el) : null }
      const rowsOf = () => findAll(sheetOf(v), el => cls(el, 'np-ri'))
      const main = () => JSON.stringify(draft.current)
      // ── 尺寸与位置 ──
      openSpec()
      const box = sheetOf(v)
      const specOk = isOpen(v) && box.props.className === 'np-sheet sm' && box.props.role === 'dialog' && box.props['aria-modal'] === true && box.props['aria-labelledby'] === 'np-mdl-t' &&
        text(findEl(box, el => el.props?.id === 'np-mdl-t')) === '尺寸与位置' && findAll(box, el => el.type === 'h4').map(text).join() === '尺寸,位置' &&
        findAll(box, el => cls(el, 'np-zc')).length >= 2 && !!findEl(box, el => cls(el, 'np-tgl')) &&
        !!findEl(box, el => el.props?.className?.startsWith?.('dd-savewhere')) && findEl(v, el => cls(el, 'main')).props.inert === true &&
        findAll(findEl(box, el => cls(el, 'np-mf')), el => el.type === 'button').map(el => text(el) + ':' + el.props.className).join() === '取消:dd-bt ghost,确定:dd-bt pri' && !mBtn('完成')
      findEl(box, el => cls(el, 'np-zc') && text(el).startsWith('自定义')).props.onClick()
      v = f()
      const custom = !!findEl(v, el => el.props?.className?.startsWith?.('ddp-szrow'))
      await escOut()
      const specClosed = !cls(mdlOf(v), 'on') && mdlOf(v).props.hidden === true && focused.join() === 'spec' && !closed.length
      // 草稿：挑别的预设、开多设备、改存放位置都只动弹层；取消 / 蒙层 / Esc 丢掉，纸页一点不变
      const main0 = main(), row0 = text(findEl(v, el => cls(el, 'np-srow')))
      const altZc = () => findAll(sheetOf(v), el => cls(el, 'np-zc')).find(el => el.props['aria-pressed'] === false && !text(el).startsWith('自定义'))
      const discards = []
      for (const out of [cancel, scrim, escOut, xOut]) {
        openSpec()
        altZc().props.onClick(); v = f()
        findEl(sheetOf(v), el => cls(el, 'np-tgl')).props.onClick(); v = f()
        raw(sheetOf(v), el => el.type === T.SaveWhere).props.onChange('/Work/Tmp'); v = f()
        const edited = isOpen(v) && !!findEl(sheetOf(v), el => cls(el, 'device-grid')) && mfText().includes('Tmp') && main() === main0
        await out()
        discards.push(edited && !isOpen(v) && main() === main0 && text(findEl(v, el => cls(el, 'np-srow'))) === row0 && focused.at(-1) === 'spec')
      }
      // 确定：预设写回纸页；自定义尺寸正填着（没填好「确定」是灰的），填好了确定就用它；多设备、存放位置一起写回
      openSpec()
      const altWh = text(findEl(altZc(), el => el.type === 'small')).replace('×', 'x')
      altZc().props.onClick(); v = f()
      await ok()
      const presetOk = !isOpen(v) && draft.current.customSize === altWh && text(findEl(v, el => cls(el, 'np-srow'))).startsWith(altWh.replace('x', '×')) && focused.at(-1) === 'spec'
      openSpec()
      findEl(sheetOf(v), el => cls(el, 'np-zc') && text(el).startsWith('自定义')).props.onClick()
      v = f()
      const okOff = mBtn('确定').props.disabled === true // 刚点开自定义、还没拿到合法的宽高
      const sr = raw(sheetOf(v), el => el.type?.name === 'SizeRow')
      sr.props.onSize('1000x700'); sr.props.done(); v = f()
      const sized = isOpen(v) && text(findEl(sheetOf(v), el => cls(el, 'np-zc') && text(el).startsWith('自定义'))).endsWith('1000×700') && mfText().startsWith('1000×700') && draft.current.customSize === altWh
      findEl(sheetOf(v), el => cls(el, 'np-zc') && text(el).startsWith('自定义')).props.onClick()
      v = f()
      raw(sheetOf(v), el => el.type?.name === 'SizeRow').props.onDraft('1100x700'); v = f()
      const typing = mBtn('确定').props.disabled === undefined && mfText().startsWith('1100×700')
      await ok()
      const customOk = okOff && sized && typing && !isOpen(v) && draft.current.customSize === '1100x700' && focused.at(-1) === 'spec'
      openSpec()
      findEl(sheetOf(v), el => cls(el, 'np-tgl')).props.onClick(); v = f()
      raw(sheetOf(v), el => el.type === T.SaveWhere).props.onChange('/Work/Brand'); v = f()
      await ok()
      const devOk = Array.isArray(draft.current.devicePick) && draft.current.devicePick.join() === '1100x700' && draft.current.folder === '/Work/Brand'
      openSpec()
      findEl(sheetOf(v), el => cls(el, 'np-tgl')).props.onClick(); v = f()
      await ok()
      const devOff = draft.current.devicePick === null && draft.current.folder === '/Work/Brand' && draft.current.customSize === '1100x700'
      check('「尺寸与位置」小弹层：尺寸预设 + 自定义 + 多设备 + 位置，打开时纸页 inert；底栏「取消」「确定」（没有「完成」）；Esc 收起、焦点回到那一行',
        specOk && custom && specClosed, focused.join())
      check('「尺寸与位置」改的是草稿：挑预设、开多设备、改位置后按 取消 / 蒙层 / Esc / × 都丢掉，纸页的尺寸、设备、位置一点不变，焦点回到那一行', discards.length === 4 && discards.every(Boolean), discards.join())
      check('「尺寸与位置」确定才写回：预设、自定义尺寸（没填好时「确定」变灰；正填着就确定也用它）、多设备、存放位置', presetOk && customOk && devOk && devOff,
        JSON.stringify({ presetOk, okOff, sized, typing, customOk, devOk, devOff, d: draft.current }))
      // ── 外观：同一套外壳（.np-sheet.lg），顶上 6 个下划线页签，没有整页推进的二级页、没有说明段落 ──
      box.props.ref.current = { querySelector: (q) => ({ isConnected: true, focus: () => tabFocus.push(q) }) }
      openBase()
      await tick()
      const bs = sheetOf(v), tabs = tabsOf(v)
      const baseOk = isOpen(v) && bs.props.className === 'np-sheet lg' && bs.props.role === 'dialog' && bs.props['aria-modal'] === true && bs.props['aria-labelledby'] === 'np-mdl-t' &&
        text(findEl(bs, el => el.props?.id === 'np-mdl-t')) === '外观' && !findEl(bs, el => el.type === 'p' && !cls(el, 'np-empty') && !cls(el, 'np-note')) &&
        findEl(v, el => cls(el, 'main')).props.inert === true && !findEl(v, el => cls(el, 'np-pg') && (cls(el, 'sub') || cls(el, 'away'))) &&
        findEl(bs, el => el.props?.role === 'tablist').props.className === 'np-mtabs' &&
        tabs.map(text).join() === '自动,设计规范,模板,风格,项目与设计,网址' && tabs.map(el => el.props['data-tab']).join() === 'auto,system,template,style,project,url' &&
        tabs.every(el => el.props.className === 'np-mtab' && el.children.length === 1 && typeof el.children[0] === 'string') &&
        selTab(v) === 'system' && tabs.filter(el => el.props.tabIndex === 0).map(el => el.props['data-tab']).join() === 'system' &&
        findEl(bs, el => el.props?.role === 'tabpanel').props['aria-labelledby'] === 'np-tab-system' &&
        findAll(bs, el => cls(el, 'np-ri')).map(text).join() === 'Brand' + T.sysMeta(tz, T.sysCache.v.systems[0]).join(tz('csep')) + '默认' &&
        text(findEl(bs, el => cls(el, 'np-mf'))) === '设计规范：Brand取消确定' && swapOf() === '' && tabFocus.at(-1) === '[role=tab][aria-selected=true], [aria-pressed=true]:not(:disabled)'
      const right = arrow('ArrowRight')
      const afterRight = selTab(v)
      arrow('ArrowLeft'); arrow('ArrowLeft'); arrow('ArrowLeft')
      await tick()
      const keyOk = right.pd && afterRight === 'template' && selTab(v) === 'url' && tabFocus.at(-1) === '[role=tab][data-tab="url"]' &&
        findEl(v, el => el.type === 'input' && el.props['aria-label'] === '网址').props.placeholder === 'https://' && text(findEl(v, el => el.type === 'form')) === '使用'
      await escOut()
      const escOk = !isOpen(v) && focused.at(-1) === 'card' && !closed.length && card() === '设计规范Brand默认'
      check('「外观」点开是居中的页内弹层（和尺寸与位置、收藏、模板同一套外壳，.np-sheet.lg）：标题「外观」+ ×，没有说明段落；6 个下划线页签 自动 / 设计规范 / 模板 / 风格 / 项目与设计 / 网址，没有蓝点；纸页 inert；焦点给选中的页签；底栏「取消」「确定」',
        baseOk, tabs.map(text).join() + ' | ' + text(findEl(bs, el => cls(el, 'np-mf'))) + ' | ' + tabFocus.join(' ; '))
      check('「外观」页签左右键在能点的页签之间转圈（到头接回来），只有选中的页签进 Tab 顺序；Esc 收起、焦点回到「外观」那一行', keyOk && escOk, selTab(v) + ' ' + focused.join())
      check('页签改名「项目与设计」：中文「项目与设计」、英文「Project & designs」', T.ZH.newSrcProj === '项目与设计' && T.EN.newSrcProj === 'Project & designs' && !('newDone' in T.ZH) && !('newDone' in T.EN) &&
        T.ZH.newOk === '确定' && T.EN.newOk === 'OK' && T.ZH.newSwap === '外观为单选，已取消「{prev}」' && T.EN.newSwap === 'Single choice: replaced "{prev}"')
      // 模板：点一套只进草稿、弹层不收（等过 260ms 也不收）；顶上切「基于模板修改 / 仅参考版式」；「确定」才成了基底
      openBase()
      tabTo('template')
      const tplHead = text(findEl(sheetOf(v), el => cls(el, 'np-dh')))
      findEl(v, el => cls(el, 'np-tc') && text(el) === '模板w1').props.onClick()
      v = f()
      await later()
      v = f()
      const seg = () => findAll(findEl(sheetOf(v), el => cls(el, 'np-seg')), el => el.type === 'button')
      const tplKept = isOpen(v) && selTab(v) === 'template' && tplHead === '网页模板' && draft.current.base === null && card() === '设计规范Brand默认' &&
        seg().map(text).join() === '基于模板修改,仅参考版式' && seg()[0].props['aria-pressed'] === true && swapOf() === '外观为单选，已取消「Brand」'
      seg()[1].props.onClick()
      v = f()
      const laid = isOpen(v) && draft.current.base === null && mfText() === '模板：模板w1取消确定' && seg()[1].props['aria-pressed'] === true
      await ok()
      const brow = findEl(v, el => cls(el, 'np-brow'))
      const bft = findEl(v, el => cls(el, 'np-bft'))
      const tplDone = !isOpen(v) && focused.at(-1) === 'card' && draft.current.base?.tpl?.id === 'w1' && draft.current.base.tplMode === 'layout' && text(findEl(brow, el => el.type === 'small')) === '模板' && text(brow).startsWith('模板模板w1') &&
        text(findEl(v, el => cls(el, 'sum'))).includes('模板w1（仅参考版式）') && findAll(bft, el => el.type === 'button').map(el => text(el) || el.props['aria-label']).join() === '基于模板修改,仅参考版式,移除模板'
      findEl(bft, el => el.props?.['aria-label'] === '移除模板').props.onClick()
      v = f()
      const cleared = draft.current.base === null && card() === '设计规范Brand默认' && !findEl(v, el => cls(el, 'np-bft'))
      check('「模板」页签：点一套只进草稿、弹层不收（等 260ms 也不收），提示「外观为单选，已取消「Brand」」，可在顶上切「基于模板修改 / 仅参考版式」，点「确定」才成了基底、收起、焦点回来；纸页上的模板卡片带同一个切换和「移除模板」',
        tplKept && laid && tplDone && cleared, JSON.stringify({ tplKept, laid, tplDone, cleared, tplHead, card: text(brow), swap: swapOf() }))
      // 自动：一行「自动」，有默认规范时提示「跳过默认规范」；点了不收、提示换掉了 Brand；取消就当没点过
      openBase()
      tabTo('auto')
      const autoNote = text(findEl(sheetOf(v), el => cls(el, 'np-note')))
      rowsOf()[0].props.onClick()
      v = f()
      await later()
      v = f()
      const autoOpen = isOpen(v) && draft.current.base === null && rowsOf()[0].props['aria-pressed'] === true && mfText() === '自动取消确定' && swapOf() === '外观为单选，已取消「Brand」'
      await cancel()
      const autoCancel = !isOpen(v) && draft.current.base === null && card() === '设计规范Brand默认' && focused.at(-1) === 'card'
      openBase()
      const noStaleSwap = selTab(v) === 'system' && swapOf() === ''
      tabTo('auto')
      rowsOf()[0].props.onClick()
      v = f()
      await ok()
      const autoOk = !isOpen(v) && draft.current.base?.mode === 'auto' && card() === '自动' && !findEl(findEl(v, el => cls(el, 'np-brow')), el => el.type === 'small') && focused.at(-1) === 'card'
      check('「自动」页签：一行「自动」（提示跳过默认规范）；点了不自己收起、底栏写「自动」并提示已取消「Brand」；「取消」就当没点过（提示也跟着清掉），「确定」才换成自动',
        autoNote === '跳过默认规范「Brand」' && autoOpen && autoCancel && noStaleSwap && autoOk, JSON.stringify({ autoNote, autoOpen, autoCancel, noStaleSwap, autoOk }))
      // 自动 → 设计规范：提示已取消「自动」；Esc、× 都丢掉草稿
      const swapBack = []
      for (const out of [escOut, xOut, scrim]) {
        openBase()
        const from = selTab(v)
        tabTo('system')
        rowsOf()[0].props.onClick()
        v = f()
        swapBack.push(from === 'auto' && swapOf() === '外观为单选，已取消「自动」' && rowsOf()[0].props['aria-pressed'] === true && draft.current.base?.mode === 'auto')
        await out()
        swapBack.push(!isOpen(v) && draft.current.base?.mode === 'auto' && card() === '自动' && focused.at(-1) === 'card')
      }
      check('从「自动」换到别的页签里的一项：提示「外观为单选，已取消「自动」」；Esc / × / 蒙层 丢掉草稿，纸页还是自动', swapBack.every(Boolean), swapBack.join())
      // 风格：真的风格卡（StyleCards），「用这个风格」交回来只进草稿；同一类里换一张不说「已取消」；确定才选定，再打开时选中那张标上
      openBase()
      tabTo('style')
      raw(v, el => typeof el.type === 'function' && el.type.name === 'StyleCards').props.onPick(T.STYLES[1])
      v = f()
      const styFirst = isOpen(v) && swapOf() === '外观为单选，已取消「自动」' && raw(v, el => typeof el.type === 'function' && el.type.name === 'StyleCards').props.cur === T.STYLES[1].id
      raw(v, el => typeof el.type === 'function' && el.type.name === 'StyleCards').props.onPick(T.STYLES[2])
      v = f()
      const sameSrc = swapOf() === '' && mfText() === '风格：' + T.STYLES[2].zh + '取消确定'
      await later()
      v = f()
      const styOpen = isOpen(v) && draft.current.base?.mode === 'auto'
      await ok()
      const styOk = !isOpen(v) && card() === '风格' + T.STYLES[2].zh && draft.current.base?.sty?.id === T.STYLES[2].id
      openBase()
      const sc = raw(v, el => typeof el.type === 'function' && el.type.name === 'StyleCards')
      const styCur = selTab(v) === 'style' && sc.props.cur === T.STYLES[2].id && findAll(sc, el => cls(el, 'ddp-sc') && el.props['aria-pressed'] === true).length === 1
      await escOut()
      check('「风格」页签：用风格卡挑，只进草稿、等 260ms 也不收；换来源提示已取消「自动」，同一类里再换一张不误报；确定才选定，再打开时选中那张标上',
        styFirst && sameSrc && styOpen && styOk && styCur, JSON.stringify({ styFirst, sameSrc, styOpen, styOk, styCur, swap: swapOf() }))
      // 项目与设计：当前项目 + 最近设计（正在看的那个排第一）；当前项目 ↔ 已有设计同属一类，不提示
      openBase()
      tabTo('project')
      const projHeads = findAll(sheetOf(v), el => el.type === 'h4').map(text).join()
      rowsOf()[0].props.onClick()
      v = f()
      const projSwap = swapOf() === `外观为单选，已取消「${T.STYLES[2].zh}」` && draft.current.base?.mode === 'style'
      await ok()
      const projOk = !isOpen(v) && draft.current.base?.mode === 'project' && draft.current.base.dir === '/code/site' && card() === '项目与设计site'
      openBase()
      const curRow = rowsOf()[1]
      const workTab = selTab(v) === 'project' && text(curRow) === 'Cur/D/cur正在看'
      curRow.props.onClick()
      v = f()
      const workSame = swapOf() === '' && draft.current.base?.mode === 'project'
      await ok()
      const workOk = workTab && workSame && !isOpen(v) && draft.current.base?.mode === 'work' && draft.current.base.dir === '/D/cur' && card() === '项目与设计Cur'
      check('「项目与设计」页签：当前项目 + 最近设计；换来源提示已取消上一个风格，当前项目 ↔ 已有设计同属一类不提示；确定才选定',
        projHeads === '当前项目,最近设计' && projSwap && projOk && workOk, JSON.stringify({ projHeads, projSwap, projOk, workOk }))
      // 网址：填了点「取消」丢掉；回车 / 「使用」只进草稿不收；「确定」才选定；填好不点「使用」直接确定也照它；蒙层丢掉
      const urlIn = () => findEl(v, el => el.type === 'input' && el.props['aria-label'] === '网址')
      openBase()
      tabTo('url')
      urlIn().props.onChange({ target: { value: 'stripe.com/pricing' } })
      v = f()
      await cancel()
      const urlCancel = !isOpen(v) && draft.current.base?.mode === 'work' && card() === '项目与设计Cur'
      openBase()
      tabTo('url')
      const urlEmpty = urlIn().props.value === ''
      urlIn().props.onChange({ target: { value: 'stripe.com/pricing' } })
      v = f()
      findEl(v, el => el.type === 'form').props.onSubmit({ preventDefault() {} })
      v = f()
      await later()
      v = f()
      const urlOpen = isOpen(v) && draft.current.base?.mode === 'work' && mfText() === '网址：stripe.com/pricing取消确定' && swapOf() === '外观为单选，已取消「Cur」' &&
        findEl(sheetOf(v), el => cls(el, 'np-url')) && urlIn().props.value === 'https://stripe.com/pricing'
      await ok()
      const urlOk = !isOpen(v) && draft.current.base?.mode === 'url' && draft.current.base.url === 'https://stripe.com/pricing' && card() === '网址stripe.com/pricing' && focused.at(-1) === 'card'
      openBase()
      const urlKept = selTab(v) === 'url' && urlIn().props.value === 'https://stripe.com/pricing'
      urlIn().props.onChange({ target: { value: 'linear.app' } })
      v = f()
      const typedOnly = draft.current.base.url === 'https://stripe.com/pricing' && mfText() === '网址：stripe.com/pricing取消确定'
      await ok()
      const typedOk = !isOpen(v) && draft.current.base?.mode === 'url' && draft.current.base.url === 'https://linear.app' && card() === '网址linear.app'
      openBase()
      urlIn().props.onChange({ target: { value: 'figma.com' } })
      v = f()
      await scrim()
      const typedGone = draft.current.base.url === 'https://linear.app' && card() === '网址linear.app'
      check('「网址」页签：填了点「取消」丢掉；回车 / 「使用」只进草稿、等 260ms 也不收；确定才选定；填好网址不点「使用」直接「确定」也照它，点蒙层丢掉',
        urlCancel && urlEmpty && urlOpen && urlOk && urlKept && typedOnly && typedOk && typedGone, JSON.stringify({ urlCancel, urlEmpty, urlOpen, urlOk, urlKept, typedOnly, typedOk, typedGone }))
      // 挑别的类型的模板：草稿里先按它的类型算（「基于模板修改」能选），取消不换类型；确定才换类型、尺寸跟模板
      findEl(v, el => cls(el, 'np-kd') && el.props['data-kind'] === 'miniprogram').props.onClick()
      v = f()
      const kindSwap = []
      for (const out of [cancel, ok]) {
        openBase()
        tabTo('template')
        findEl(sheetOf(v), el => cls(el, 'np-tc') && text(el) === '模板a1').props.onClick()
        v = f()
        kindSwap.push(isOpen(v) && seg()[0].props.disabled === undefined && seg()[0].props['aria-pressed'] === true && !findEl(sheetOf(v), el => el.type === 'small' && cls(el, 'warn')) &&
          draft.current.kind === 'miniprogram' && draft.current.base?.mode === 'url' && swapOf() === '外观为单选，已取消「linear.app」')
        await out()
      }
      const kindOk = draft.current.kind === 'app' && draft.current.base?.mode === 'template' && draft.current.base.tpl.id === 'a1' && draft.current.base.tplMode === 'edit' &&
        draft.current.devicePick === null && draft.current.customSize === '' && findEl(v, el => cls(el, 'np-kd') && el.props['data-kind'] === 'app').props['aria-pressed'] === true &&
        !findEl(findEl(v, el => cls(el, 'np-bft')), el => cls(el, 'warn'))
      check('「外观」里挑了别的类型的模板：草稿里「基于模板修改」照样能选，取消不换类型、基底照旧；确定才换类型（App），尺寸跟模板、多设备清掉',
        kindSwap.length === 2 && kindSwap.every(Boolean) && kindOk, JSON.stringify({ kindSwap, kindOk, d: draft.current }))
      // 嵌入式不支持风格卡：「风格」页签变灰（悬停说明），左右键跳过它
      findEl(v, el => cls(el, 'np-kd') && el.props['data-kind'] === 'embedded').props.onClick()
      v = f()
      openBase()
      const sTab = tabsOf(v).find(el => el.props['data-tab'] === 'style')
      tabTo('template')
      arrow('ArrowRight')
      check('嵌入式：「风格」页签不能点（悬停写「嵌入式不支持风格」），左右键跳过它',
        sTab.props.disabled === true && sTab.props.title === tz('newStyOffD', { kind: tz(T.KIND_KEY.embedded) }) && selTab(v) === 'project', sTab.props.title + ' ' + selTab(v))
      await escOut()
      // ── 模板（参考）：勾选只进草稿；蒙层 / Esc / × / 取消 都丢掉；确定才成参考缩略图 ──
      openTpl()
      const tplMh = findEl(sheetOf(v), el => cls(el, 'np-mh'))
      const pksOf = () => findAll(v, el => cls(el, 'np-pk'))
      pksOf()[1].props.onClick()
      v = f()
      const tplRef = text(findEl(tplMh, el => el.props?.id === 'np-mdl-t')) === '模板' && !findEl(tplMh, el => el.type === 'small') &&
        pksOf()[1].props['aria-pressed'] === true && mfText().startsWith('已选 1') && mfText().includes('1/6') && draft.current.tplRefs.length === 0
      const tplDrop = []
      for (const out of [scrim, escOut, xOut, cancel]) {
        if (!isOpen(v)) { openTpl(); pksOf()[1].props.onClick(); v = f() }
        await out()
        tplDrop.push(!isOpen(v) && draft.current.tplRefs.length === 0 && !findAll(v, el => cls(el, 'np-rf') && cls(el, 'tpl')).length && focused.at(-1) === 'tpl')
      }
      openTpl()
      const tplFresh = pksOf().every(el => el.props['aria-pressed'] === false)
      pksOf()[1].props.onClick()
      v = f()
      await ok()
      const refThumb = draft.current.tplRefs.map(e => e.id).join() === 'a1' && findAll(v, el => cls(el, 'np-rf') && cls(el, 'tpl')).length === 1 && text(findEl(v, el => cls(el, 'np-count'))) === '1/6' && focused.at(-1) === 'tpl'
      check('「模板」小弹层：标题就是「模板」（没有小字说明），多选打勾、计数按草稿算；蒙层 / Esc / × / 取消 都丢掉勾选，确定才作为参考缩略图出现、焦点回到按钮',
        tplRef && tplDrop.length === 4 && tplDrop.every(Boolean) && tplFresh && refThumb, JSON.stringify({ tplRef, tplDrop, tplFresh, refThumb }))
      // ── 收藏（没有收藏图片）：空着也是同一套底栏，Esc 收起 ──
      findEl(v, el => cls(el, 'np-ac') && text(el) === '收藏').props.onClick({ currentTarget: btnEl('fav') })
      v = f()
      const favEmpty = text(findEl(v, el => el.props?.id === 'np-mdl-t')) === '收藏' && text(sheetOf(v)).includes('暂无收藏图片') && sheetOf(v).props.className === 'np-sheet' && mfText().endsWith('取消确定')
      await escOut()
      const dirty = findEl(findEl(v, el => cls(el, 'np-hd')), el => cls(el, 'np-lk'))
      esc()
      check('「收藏」小弹层没有图：写「暂无收藏图片」，底栏照样「取消」「确定」，Esc 收起；改过东西顶栏出「重置」；主页再按 Esc 关掉新建',
        favEmpty && text(dirty) === '重置' && closed.join() === 'undefined' && focused.at(-1) === 'fav')
      dirty.props.onClick()
      v = f()
      check('重置：类型、视觉基底、参考模板都回默认，「重置」消失', draft.current.kind === 'web' && draft.current.base === null && !draft.current.tplRefs.length && !findEl(findEl(v, el => cls(el, 'np-hd')), el => cls(el, 'np-lk')))
      // ── 收藏（有图）：勾选只记进草稿，取消 / 蒙层 / Esc 一张图也不取；确定才取新勾的、去掉取消勾的，已经取好的不重取 ──
      const fetched = []
      globalThis.fetch = async (u) => { fetched.push(String(u).split('id=')[1]); return new Response(new Blob(['x'], { type: 'image/png' })) }
      T.inspireStore.items = [{ id: 'i1', type: 'image', name: 'a.png' }, { id: 'i2', type: 'image', name: 'b.png' }, { id: 'i3', type: 'image', name: 'c.png' }, { id: 'u1', type: 'url', url: 'https://x.com' }]
      let refs = []
      const setRefs = (x) => { refs = typeof x === 'function' ? x(refs) : x }
      const gDraft = { current: { kind: 'web' } }
      const g = liveOf(NewDesignForm, { ...openedForm.props, draft: gDraft, setRefs, ownsKey: () => true, onClose: () => {} })
      v = g({ refs })
      v.props.ref.current = sheet
      const gr = () => { v = g({ refs }) }
      gr()
      const openFav = () => { findEl(v, el => cls(el, 'np-ac') && text(el) === '收藏').props.onClick({ currentTarget: btnEl('fav') }); gr() }
      const favPk = (i) => findAll(sheetOf(v), el => cls(el, 'np-pk'))[i]
      const tap = (i) => { favPk(i).props.onClick(); gr() }
      const done = async (btn) => { mBtn(btn).props.onClick(); await new Promise(r => setTimeout(r, 20)); gr() }
      const away = async (how) => { how === 'scrim' ? findEl(v, el => cls(el, 'np-scrim')).props.onPointerDown() : esc(); await new Promise(r => setTimeout(r, 20)); gr() }
      const names = () => refs.map(x => x.name).join()
      openFav()
      tap(0); tap(1)
      const favDraft = isOpen(v) && favPk(0).props['aria-pressed'] === true && favPk(1).props['aria-pressed'] === true && mfText().startsWith('已选 2') && mfText().includes('2/6') && !refs.length && !fetched.length
      await done('取消')
      const favCancel = !isOpen(v) && !refs.length && !fetched.length && focused.at(-1) === 'fav'
      openFav()
      const fresh = [0, 1, 2].every(i => favPk(i).props['aria-pressed'] === false)
      mBtn('全选').props.onClick(); gr()
      const allOn = [0, 1, 2].every(i => favPk(i).props['aria-pressed'] === true) && !!mBtn('全部取消') && !fetched.length
      mBtn('全部取消').props.onClick(); gr()
      tap(0); tap(2)
      await done('确定')
      const favOk = !isOpen(v) && names() === 'a.png,c.png' && fetched.join() === 'i1,i3' && focused.at(-1) === 'fav'
      const cFile = refs[1]
      openFav()
      const favInit = favPk(0).props['aria-pressed'] === true && favPk(1).props['aria-pressed'] === false && favPk(2).props['aria-pressed'] === true
      tap(0); tap(1)
      await away('scrim')
      const favScrim = names() === 'a.png,c.png' && fetched.length === 2
      openFav()
      tap(0); tap(1)
      await away('esc')
      const favEsc = !isOpen(v) && names() === 'a.png,c.png' && fetched.length === 2
      openFav()
      tap(0); tap(1)
      await done('确定')
      const favSwap = names() === 'c.png,b.png' && refs[0] === cFile && fetched.join() === 'i1,i3,i2'
      // 剩几格：本地图 + 参考模板 + 草稿里勾着的收藏
      refs = [...refs, { name: 'l1.png', type: 'image/png', size: 1 }, { name: 'l2.png', type: 'image/png', size: 1 }, { name: 'l3.png', type: 'image/png', size: 1 }]
      gr()
      openFav()
      const five = mfText().includes('5/6') && favPk(0).props.disabled === undefined && !findEl(sheetOf(v), el => cls(el, 'np-note'))
      tap(0)
      const sixFull = mfText().includes('6/6') && text(findEl(sheetOf(v), el => cls(el, 'np-note'))) === '已满 6 项' && mBtn('全部取消') && refs.length === 5
      await done('取消')
      check('「收藏」小弹层：勾选只记进草稿（取消 / 蒙层 / Esc 一张图也不取、纸页参考不变）；全选 / 全部取消也只改草稿；确定才取新勾的、去掉取消勾的，已取好的图不重取；剩几格按本地图 + 模板 + 草稿算',
        favDraft && favCancel && fresh && allOn && favOk && favInit && favScrim && favEsc && favSwap && five && sixFull && refs.length === 5,
        JSON.stringify({ favDraft, favCancel, fresh, allOn, favOk, favInit, favScrim, favEsc, favSwap, five, sixFull, names: names(), fetched }))
      const local = Array.from({ length: 5 }, (_, i) => new File(['x'], 'local' + i + '.png', { type: 'image/png' }))
      const pasted = new File(['x'], 'pasted.png', { type: 'image/png' })
      const paste = (...files) => {
        v.props.onPaste({ clipboardData: { files }, target: {}, preventDefault() {}, stopPropagation() {} })
        gr()
      }
      const original = [...local, cFile]
      refs = original
      gr(); openFav(); tap(2); paste(pasted)
      const staged = refs === original && mfText().includes('6/6') && favPk(2).props.disabled && findEl(sheetOf(v), el => cls(el, 'np-rf'))?.props.title === pasted.name
      await away('esc')
      check('5 张本地图和 1 张收藏图已满，取消勾选后粘贴只进弹窗，Esc 后原 6 张原样保留',
        staged && !isOpen(v) && refs === original && refs.length === 6 && refs[5] === cFile && !refs.includes(pasted))
      openFav(); tap(2)
      const drop = { dataTransfer: { types: ['Files'], items: [], files: [pasted] }, preventDefault() { this.pd = true }, stopPropagation() { this.sp = true } }
      sheetOf(v).props.onDrop(drop); gr()
      const draftDrop = drop.pd && drop.sp && refs === original && mfText().includes('6/6')
      await done('取消')
      check('收藏弹窗拖入的图也只进草稿，取消后不改变已确认的图片', draftDrop && refs === original && !isOpen(v))
      openFav(); tap(2); paste(pasted)
      paste(local[0])
      await done('确定')
      check('确定后只替换取消勾选的收藏图，再粘贴也不超过 6 项', !isOpen(v) && refs.length === 6 &&
        local.every((file, i) => refs[i] === file) && refs[5] === pasted && fetched.length === 3)
      // 打开时有两格，提交前外层多收到一张图。即使直接触发确定，也不能部分提交草稿。
      refs = [...local.slice(0, 4), cFile]
      gr(); openFav(); tap(2); paste(pasted, local[0])
      refs = original
      gr()
      const blocked = mBtn('确定').props.disabled === true
      await done('确定')
      check('提交前重新核对上限，超额时禁止确定且不撤销外层收藏', blocked && isOpen(v) && refs === original && refs.length === 6 && fetched.length === 3)
      await away('esc')
      refs = [...local]
      gr()
      findEl(v, el => cls(el, 'np-ac') && text(el) === '模板').props.onClick({ currentTarget: btnEl('tpl') })
      gr(); paste(pasted)
      const tplStaged = refs.length === 5 && mfText().includes('6/6')
      await away('esc')
      check('模板弹窗复用粘贴逻辑，Esc 同样丢弃草稿图片', tplStaged && refs.length === 5 && !refs.includes(pasted))
      check('「外观」单选提示：弹窗正中央悬浮高对比胶囊 Toast（弹出 → 停留 → 淡出消失，不撑开布局不挡点击），role=status；全仓分段条 .np-seg / .dd-seg 用等宽 inline-grid 防长短词歪斜裁字（.dd-tabs 保留 flex）',
        /\.ddp \.ddp-newpaper \.np-swap\{position:absolute;inset:0;[^}]*display:grid;place-items:center;[^}]*pointer-events:none\}/.test(T.STYLE) &&
        /\.ddp \.ddp-newpaper \.np-swap>p\{[^}]*border-radius:999px;background:color-mix\(in srgb,var\(--dd-t1\) 94%,transparent\);color:var\(--dd-on-au\);[^}]*white-space:nowrap;[^}]*animation:np-swap /.test(T.STYLE) &&
        /\.ddp \.ddp-newpaper \.np-swap>p>span\{min-width:0;overflow:hidden;text-overflow:ellipsis\}/.test(T.STYLE) && /@keyframes np-swap\{0%\{opacity:0;[^}]*\}10%,84%\{opacity:1;transform:none\}100%\{opacity:0;/.test(T.STYLE) &&
        /\.ddp \.dd-seg\{position:relative;display:inline-grid;grid-auto-flow:column;grid-auto-columns:1fr;/.test(T.STYLE) &&
        /\.ddp \.dd-seg\.dd-tabs\{display:flex\}/.test(T.STYLE) &&
        /\.ddp \.ddp-newpaper \.np-seg\{position:relative;flex:none;display:inline-grid;grid-auto-flow:column;grid-auto-columns:1fr;/.test(T.STYLE) &&
        !/closeSoon|pickT\b|newDone/.test(src))
    } finally {
      react.useLayoutEffect = prevLE
      Object.assign(W, { addEventListener: prevW.add, removeEventListener: prevW.rm, innerWidth: prevW.iw, innerHeight: prevW.ih })
      T.marketStore.v = null
      T.sysCache.v = prevSys
      T.inspireStore.items = prevInsp
      globalThis.fetch = prevFetch
    }
  }
  // ── v2.8.0 前端 QA 回归：收藏取图和「加入对话」抢跑、弹层开着时规范刷新、「自动」+ 参考图、自动风格卡不和参考图打架 ──
  {
    const prevLE = react.useLayoutEffect, W = globalThis.window, prevW = { add: W.addEventListener, rm: W.removeEventListener, iw: W.innerWidth, ih: W.innerHeight }
    const prevSys = T.sysCache.v, prevInsp = T.inspireStore.items, prevFetch = globalThis.fetch, prevMk = T.marketStore.v, prevHw = T.hwStore.list
    const subs0 = [T.hwStore.subs, T.marketStore.subs, T.inspireStore.subs].map(s => new Set(s))
    const keys = []
    react.useLayoutEffect = (fn) => { try { fn() } catch { /* 假 DOM：挂上键盘监听就够 */ } }
    Object.assign(W, { addEventListener: (type, fn) => { if (type === 'keydown') keys.push(fn) }, removeEventListener: () => {}, innerWidth: 1200, innerHeight: 800 })
    const tick = () => new Promise(r => setTimeout(r, 0))
    const settle = async () => { for (let i = 0; i < 6; i++) await tick() }
    const esc = () => keys.at(-1)({ key: 'Escape', target: { closest: () => null }, preventDefault() {}, stopImmediatePropagation() {} })
    const pane = { isConnected: true, closest: () => null, getBoundingClientRect: () => ({ width: 580, height: 700, left: 0, top: 0, right: 580, bottom: 700 }) }
    const sheet = { isConnected: true, closest: (q) => (q === '.ddp' ? pane : null), contains: () => true, focus: () => {}, querySelector: () => null }
    const btnEl = { isConnected: true, focus: () => {} }
    const sheetOf = (v) => findEl(v, el => cls(el, 'np-sheet'))
    const mBtn = (v, name) => findAll(sheetOf(v), el => el.type === 'button' && text(el) === name).at(-1)
    const mf = (v) => text(findEl(sheetOf(v), el => cls(el, 'np-mf')))
    const def = { id: 'brand', name: 'Brand', dir: '/S/brand', default: true, colors: {} }
    const alt = { id: 'alt', name: 'Alt', dir: '/S/alt', colors: {} }
    // 取收藏图的请求挂着，测试里手动放行：gates.get(id)(状态码)
    const gates = new Map()
    let fetched = []
    const favFetch = (u) => {
      const id = decodeURIComponent(String(u).split('id=')[1] || '')
      fetched.push(id)
      return new Promise((res) => gates.set(id, (status = 200) => res(status === 200 ? new Response(new Blob(['x'], { type: 'image/png' })) : new Response('no', { status }))))
    }
    // 一张新建纸页：refs 真的跟着 setRefs 走，onAdd 默认记下来返回 true（real：走真的 addNewDesign）
    const mkForm = (cur = { kind: 'web' }, opts = {}) => {
      const st = { refs: opts.refs || [], got: [], saved: [], closed: [], draft: opts.draft || { current: cur } }
      const setRefs = (x) => { st.refs = typeof x === 'function' ? x(st.refs) : x }
      const saveRef = async (f) => { st.saved.push(f.name); return { path: '/refs/' + f.name, w: 30, h: 40, palette: { colors: [], light: true } } }
      const onAdd = async (o) => { st.got.push(o); return opts.real ? newBar.props.onAdd(o) : true }
      const f = liveOf(NewDesignForm, { ...openedForm.props, draft: st.draft, setRefs, saveRef, ownsKey: () => true, onClose: (x) => st.closed.push(String(x)), onAdd, where: { base: '/code/site', inProject: true } })
      st.render = () => (st.v = f({ refs: st.refs }))
      st.render(); st.v.props.ref.current = sheet; st.render()
      st.open = (label) => { findEl(st.v, el => cls(el, 'np-ac') && text(el) === label).props.onClick({ currentTarget: btnEl }); st.render() }
      st.openBase = () => { findEl(st.v, el => cls(el, 'np-brow')).props.onClick({ currentTarget: btnEl }); st.render() }
      st.tap = (i) => { findAll(sheetOf(st.v), el => cls(el, 'np-pk'))[i].props.onClick(); st.render() }
      st.ok = () => { mBtn(st.v, '确定').props.onClick(); st.render() }
      st.start = () => findEl(st.v, el => cls(el, 'start')).props.onClick()
      return st
    }
    try {
      T.sysCache.v = { dir: '/S', systems: [] }
      T.inspireStore.items = [{ id: 'i1', type: 'image', name: 'a.png' }, { id: 'i2', type: 'image', name: 'b.png' }]
      globalThis.fetch = favFetch
      // 1) 收藏里勾一张点「确定」，图还没取回来就点「加入对话」：先等图回来，参考里带上它；参考清空
      const a = mkForm()
      a.open('收藏'); a.tap(0); a.ok()
      const job = a.start()
      await settle()
      const waited = !a.got.length && fetched.join() === 'i1' && !a.refs.length
      gates.get('i1')()
      await job
      const raceOk = waited && a.got.length === 1 && a.got[0].references.length === 1 && a.got[0].references[0].includes('/refs/a.png') && a.saved.join() === 'a.png' &&
        a.closed.join() === 'false' && Array.isArray(a.refs) && !a.refs.length
      // 2) 取图途中关了新建（Esc）：回来的图不再塞进草稿的参考
      fetched = []
      const b = mkForm()
      b.open('收藏'); b.tap(0); b.ok()
      esc()
      gates.get('i1')(); await settle()
      const closeOk = b.closed.join() === 'undefined' && !b.refs.length && fetched.join() === 'i1'
      // 3) 取图途中又打开「收藏」：正在取的那张照样勾着；取消勾、确定 → 取回来也不放，也不重取
      fetched = []
      const c = mkForm()
      c.open('收藏'); c.tap(0); c.ok()
      c.open('收藏')
      const pendingShown = findAll(sheetOf(c.v), el => cls(el, 'np-pk'))[0].props['aria-pressed'] === true && mf(c.v).startsWith('已选 1')
      c.tap(0); c.ok()
      gates.get('i1')(); await settle()
      const uncheckOk = pendingShown && !c.refs.length && fetched.join() === 'i1'
      // 4) 取图途中点「重置」：回来的图不放
      const d = mkForm()
      findEl(d.v, el => cls(el, 'np-kd') && el.props['data-kind'] === 'app').props.onClick(); d.render()
      d.open('收藏'); d.tap(1); d.ok()
      findEl(findEl(d.v, el => cls(el, 'np-hd')), el => cls(el, 'np-lk')).props.onClick(); d.render()
      gates.get('i2')(); await settle()
      const resetOk = !d.refs.length && d.draft.current.kind === 'web'
      // 5) 「加入对话」等的那张没取到：不插对话、不关，红字说哪张没取到（不是光秃秃的 HTTP 500），按钮还能点
      const e = mkForm()
      e.open('收藏'); e.tap(0); e.ok()
      const ejob = e.start()
      await settle()
      gates.get('i1')(500)
      await ejob; e.render()
      const failOk = !e.got.length && !e.closed.length && text(findEl(e.v, el => cls(el, 'np-alert'))) === '收藏的图「a.png」没取到：HTTP 500' &&
        !findEl(e.v, el => cls(el, 'start')).props.disabled && T.EN.newFavFail === 'Could not load saved image "{name}": {msg}'
      // 6) 取图途中加了参考模板占满 6 格：回来的图按最新的模板数算，放不下就不放
      T.marketStore.v = { designs: [{ id: 'w1', rev: '1', type: 'template', kind: 'web', title: { zh: '模板w1', en: 'w1' }, screens: ['a.html'] }], systems: [], styles: [], revoked: [] }
      const g = mkForm({ kind: 'web' }, { refs: ['l1', 'l2', 'l3', 'l4', 'l5'].map(n => new File(['x'], n + '.png', { type: 'image/png' })) })
      g.open('收藏'); g.tap(0); g.ok()
      g.open('模板'); g.tap(0); g.ok()
      gates.get('i1')(); await settle(); g.render()
      const capOk = g.refs.length === 5 && !g.refs.some(f => f.name === 'a.png') && g.draft.current.tplRefs.length === 1
      check('收藏取图：点「确定」马上「加入对话」先等图回来再拼（不漏图）；取图途中关掉新建 / 取消勾 / 重置，回来的图都不进参考；没取到就停下报哪张；回来时按最新的模板数封顶 6 项',
        raceOk && closeOk && uncheckOk && resetOk && failOk && capOk, JSON.stringify({ waited, raceOk, closeOk, uncheckOk, pendingShown, resetOk, failOk, capOk, alert: text(findEl(e.v, el => cls(el, 'np-alert'))), refs: g.refs.map(f => f.name) }))

      // 7) 新建弹窗的模板门面：tier / 精选先置顶，同档再按上架时间；archive 沉底
      const wt = (id, x = {}) => ({ id, rev: '1', type: 'template', kind: 'web', title: { zh: id, en: id }, screens: ['a.html'], ...x })
      T.marketStore.v = { designs: [wt('w-plain', { added: '2026-12-01' }), wt('w-arch', { tier: 'archive', added: '2026-12-31' }), wt('w-s', { tier: 'S', added: '2026-01-01' }), wt('w-a', { tier: 'A', added: '2026-12-02' }), wt('w-curated', { featured: true, added: '2026-03-01' })], systems: [], styles: [], revoked: [] }
      const orderForm = mkForm({ kind: 'web' })
      orderForm.open('模板')
      const tplOrder = findAll(sheetOf(orderForm.v), el => cls(el, 'np-pk')).map((el) => el.props.key).join()
      check('新建弹窗模板排序：精选和 S / A 先置顶，普通居中，archive 沉底', tplOrder === 'w-curated,w-s,w-a,w-plain,w-arch', tplOrder)

      // 8) 「外观」弹层开着时设计规范列表刷新：草稿里挑的那个改了名 / 目录就跟上，被删了回到默认；「确定」不会写回过期的目录
      const altOld = { ...alt, name: 'Alt old', dir: '/S/alt-old' }
      T.sysCache.v = { dir: '/S', systems: [def, alt] }
      const s1 = mkForm({ kind: 'web', base: { mode: 'system', sys: altOld } })
      s1.openBase(); s1.ok()
      const s2 = mkForm({ kind: 'web', base: { mode: 'system', sys: { id: 'gone', name: 'Gone', dir: '/S/gone' } } })
      s2.openBase(); s2.ok()
      const commitOk = s1.draft.current.base?.sys?.dir === '/S/alt' && s1.draft.current.base.sys.name === 'Alt' && s2.draft.current.base === null &&
        T.sysFresh({ mode: 'system', sys: alt }, [def, alt]).sys === alt && T.sysFresh({ mode: 'url', url: 'x' }, []).mode === 'url' && T.sysFresh({ mode: 'system', sys: alt }, null).sys === alt
      // 真跑 effect：弹层开着时 /systems 才回来（改名 / 删除），草稿跟着变
      const liveFxOf = (Comp, props) => {
        const box = { states: [], at: 0 }, refs = [], fx = { deps: [], at: 0, queue: [] }
        return () => {
          const prev = [keptRefs, keptAt]
          box.at = 0; hookRun = box; keptRefs = refs; keptAt = 0; fx.at = 0; fxRun = fx
          let out
          try { out = Comp(props) } finally { hookRun = null; fxRun = null; [keptRefs, keptAt] = prev }
          for (const fn of fx.queue.splice(0)) fn()
          return out
        }
      }
      let sysGate = null
      T.hwStore.list = []
      globalThis.fetch = (u) => String(u).includes('systems') ? new Promise(r => { sysGate = (list) => r(new Response(JSON.stringify({ dir: '/S', systems: list }))) }) : Promise.resolve(new Response('{}'))
      const fxRun1 = async (list) => {
        T.sysCache.v = { dir: '/S', systems: [def, alt] }
        const dr = { current: { kind: 'web', base: { mode: 'system', sys: alt } } }
        const fr = liveFxOf(NewDesignForm, { ...openedForm.props, draft: dr, refs: [], setRefs: () => {}, ownsKey: () => true, onClose: () => {} })
        let v = fr(); v.props.ref.current = sheet; v = fr()
        findEl(v, el => cls(el, 'np-brow')).props.onClick({ currentTarget: btnEl }); v = fr()
        const before = mf(v)
        sysGate(list); await settle()
        v = fr(); v = fr()
        const mid = mf(v)
        mBtn(v, '确定').props.onClick(); v = fr()
        return { before, mid, base: dr.current.base }
      }
      const ren = await fxRun1([def, { ...alt, name: 'Alt 2', dir: '/S/alt2' }])
      const del = await fxRun1([def])
      const liveOk = ren.before === '设计规范：Alt取消确定' && ren.mid === '设计规范：Alt 2取消确定' && ren.base?.sys?.dir === '/S/alt2' &&
        del.before === '设计规范：Alt取消确定' && del.mid === '设计规范：Brand取消确定' && del.base === null
      check('「外观」弹层开着时规范刷新：草稿里挑的规范改了名 / 目录就跟上、被删了回到默认；「确定」时再对一遍最新列表，不写回过期 / 已删的目录',
        commitOk && liveOk, JSON.stringify({ commitOk, ren, del, s1: s1.draft.current.base }))

      // 9) 装了默认规范却选「自动」+ 参考图：消息里没有视觉基底，参考图照它的风格来（不是「只学版式」）
      globalThis.fetch = favFetch
      T.sysCache.v = { dir: '/S', systems: [def] }
      sent.length = 0
      const shot = new File(['x'], 'shot.png', { type: 'image/png' })
      const au = mkForm({ kind: 'web', base: { mode: 'auto' } }, { refs: [shot], real: true })
      await au.start()
      const autoMsg = sent[0] || ''
      sent.length = 0
      const ds = mkForm({ kind: 'web' }, { refs: [shot], real: true })
      await ds.start()
      const defMsg = sent[0] || ''
      sent.length = 0
      check('选「自动」（装着默认规范，noDefault）+ 参考图：参考图照它的风格来，不再说「照上面的视觉基底、只学版式」；跟默认规范时照旧只学版式',
        au.got[0]?.noDefault === true && autoMsg.includes(tz('newNoDefSys')) && autoMsg.includes(tz('refAskNew')) && !autoMsg.includes(tz('refAskNewLay')) &&
        defMsg.includes(tz('refAskNewLay')) && !defMsg.includes(tz('refAskNew')) && /const baseOn = !lookOff && eff\.mode !== 'auto'/.test(src), autoMsg + ' ||| ' + defMsg)

      // 10) 视觉基底留在「自动」：不再偷偷按题材塞旧风格卡；只有用户显式选了风格卡才写入
      const brief = '做一个城市民宿预订 App：首页推荐、房源详情、下单确认，三屏'
      const fresh = T.STYLES.find(x => x.id === 'fresh')
      emptyEd.children[0].textContent = brief
      sent.length = 0
      await newBar.props.onAdd({ kind: 'app', size: [390, 844], references: [] })
      const autoPlain = sent[0] || ''
      sent.length = 0
      await newBar.props.onAdd({ kind: 'app', size: [390, 844], references: [T.formatRef(tz, { path: '/r/a.png', w: 30, h: 40, palette: { colors: [], light: true }, kind: 'app', hasDesign: false, layout: false }).trim()] })
      const autoRef = sent[0] || ''
      sent.length = 0
      await newBar.props.onAdd({ kind: 'app', size: [390, 844], references: [], style: fresh })
      const picked = sent[0] || ''
      emptyEd.children[0].textContent = ''
      sent.length = 0
      check('新建设计：自动模式不擅自塞旧风格卡；显式选风格卡仍照常注入',
        autoPlain.split('\n')[0].endsWith(tz('newAuto')) && !autoPlain.includes(fresh.c.primary) &&
        autoRef.split('\n')[0].endsWith(tz('newAuto')) && !autoRef.includes(fresh.c.primary) && autoRef.includes(tz('refAskNew')) &&
        picked.split('\n')[0].endsWith(fresh.zh) && picked.includes(fresh.c.primary),
        autoPlain.split('\n')[0] + ' | ' + picked.split('\n')[0])

      // 11) 模板下载记录：还在架上的照旧不重下；下架了 / 目录里没有它了就丢掉记录重新要（服务端说了算）；目录还没读到不算
      const stagedIds = []
      globalThis.fetch = async (u, o) => { const bd = JSON.parse(o.body); stagedIds.push(bd.id); return new Response(JSON.stringify({ id: bd.id, rev: '1', shots: [], dir: '/stage/' + bd.id + '-' + stagedIds.length })) }
      const tplT = (id) => ({ id, rev: '1', type: 'template', kind: 'web', title: { zh: '模板' + id, en: id }, screens: ['a.html'] })
      const kd = { current: { kind: 'web', base: { mode: 'template', tpl: tplT('k1'), tplMode: 'edit' } } }
      const stageRun = async () => { const x = mkForm(kd.current, { draft: kd }); await x.start(); return x.got[0]?.base?.dir }
      T.marketStore.v = { designs: [tplT('k1'), tplT('k2')], revoked: [] }
      const d1 = await stageRun(), d2 = await stageRun()
      T.marketStore.v = { designs: [tplT('k1'), tplT('k2')], revoked: [{ id: 'k1' }] }
      const d3 = await stageRun()
      T.marketStore.v = { designs: [tplT('k2')], revoked: [] }
      const d4 = await stageRun()
      T.marketStore.v = null
      const d5 = await stageRun()
      check('模板下载记录：还在架上的（id@rev）不重下；下架了、或者目录读到了却没有它，丢掉记录重新要 mstage；目录还没读到照旧用记着的',
        stagedIds.join() === 'k1,k1,k1' && d1 === '/stage/k1-1' && d2 === d1 && d3 === '/stage/k1-2' && d4 === '/stage/k1-3' && d5 === d4 &&
        T.tplGone({ designs: [tplT('k2')], revoked: [] }, tplT('k1')) && !T.tplGone({ designs: [], revoked: [] }, tplT('k1')) && !T.tplGone(null, tplT('k1')) &&
        T.tplGone({ designs: [tplT('k1')], revoked: [{ id: 'k1', rev: '1' }] }, tplT('k1')) && !T.tplGone({ designs: [tplT('k1')], revoked: [{ id: 'k1', rev: '0' }] }, tplT('k1')),
        JSON.stringify({ stagedIds, d1, d2, d3, d4, d5 }))
    } finally {
      react.useLayoutEffect = prevLE
      Object.assign(W, { addEventListener: prevW.add, removeEventListener: prevW.rm, innerWidth: prevW.iw, innerHeight: prevW.ih })
      T.sysCache.v = prevSys; T.inspireStore.items = prevInsp; globalThis.fetch = prevFetch; T.marketStore.v = prevMk; T.hwStore.list = prevHw
      ;[T.hwStore.subs, T.marketStore.subs, T.inspireStore.subs].forEach((s, i) => { for (const f of [...s]) if (!subs0[i].has(f)) s.delete(f) })
      emptyEd.children[0].textContent = ''
      sent.length = 0
    }
  }
  // 统一入口：详情 / 快速预览「用这个开始」、规范「用它新建」、外壳「用这个」都先打开新建页并按预设填好（模板 = 视觉基底，类型和尺寸跟模板，改过的位置带进来）
  {
    const at = src.indexOf('const openNewWith = ')
    const fn = src.slice(at, src.indexOf('const [locating, setLocating]', at))
    check('统一入口 openNewWith / useTplNew：合进草稿、换类型清掉图种和多设备、清掉半截自定义尺寸再打开；模板带视觉基底 + 类型 + 尺寸 + 存放位置',
      at > 0 && fn.includes("homeDraft.current = { ...cur, ...(kind !== cur.kind ? { dg: undefined, devicePick: undefined } : null), ...(lookGone ? { frame: null, customSize: '' } : null), ...preset, kind }") && fn.includes('homeDraft.sizeInput = null') && fn.includes('openNew(e)') &&
      fn.includes("base: { mode: 'template', tpl: e, tplMode: 'edit' }, ...(dest ? { folder: dest } : null)") && fn.includes("wh !== KIND_SIZE[e.kind].join('x') ? wh : ''") &&
      src.includes('onUseTpl: useTplNew,') && src.includes("onUseFrame: (f) => openNewWith({ kind: 'framed', customSize: '', frame: f }),") &&
      src.includes("onNew: (x) => openNewWith({ base: { mode: 'system', sys: x } }),") && !/\buseMarket\b|post\('muse'/.test(src) &&
      src.includes("current: fileTarget && st.target.directory ? { dir: st.target.root, name: projName() } : null,") && src.includes("onLib: (k) => { closeNew(false); toLib(k) },"))
    // 真跑一遍 openNewWith：规范「用它新建」带了视觉基底没说类型，草稿停在没有「外观」的类型（DSH 插件 / 套外框 / 申报书图）就回到网页
    const body = fn.slice(0, fn.indexOf('const useTplNew'))
    const run = (cur, preset) => {
      const homeDraft = { current: cur, sizeInput: 'x' }
      let opened = 0
      new Function('homeDraft', 'KIND_KEY', 'newLookOff', 'openNew', body + '\nreturn openNewWith')(homeDraft, T.KIND_KEY, T.newLookOff, () => { opened++ })(preset)
      return { ...homeDraft.current, opened, sizeInput: homeDraft.sizeInput }
    }
    const sys = { mode: 'system', sys: { id: 'brand', name: 'Brand', dir: '/S/brand' } }
    const plug = run({ kind: 'dshplugin', customSize: '1200x800' }, { base: sys })
    const framed = run({ kind: 'framed', frame: { id: 'f1', name: 'F', size: [800, 600] }, customSize: '800x600' }, { base: sys })
    const prop = run({ kind: 'diagram', dg: 'proposal' }, { base: sys })
    const arch = run({ kind: 'diagram', dg: 'arch' }, { base: sys })
    const app = run({ kind: 'app', customSize: '400x900' }, { base: sys })
    const shell = run({ kind: 'dshplugin' }, { kind: 'framed', customSize: '', frame: { id: 'f2' } })
    check('openNewWith：规范「用它新建」时草稿停在 DSH 插件 / 套外框 / 申报书技术路线图（没有「外观」）→ 回到网页、清掉图种 / 外框 / 尺寸，挑的规范看得见；有外观的类型（App、架构图）原样；外壳「用这个」照旧去套外框',
      plug.kind === 'web' && plug.base === sys && plug.customSize === '' && plug.opened === 1 && plug.sizeInput === null &&
      framed.kind === 'web' && framed.frame === null && framed.customSize === '' && prop.kind === 'web' && prop.dg === undefined &&
      arch.kind === 'diagram' && arch.dg === 'arch' && arch.base === sys && app.kind === 'app' && app.customSize === '400x900' &&
      shell.kind === 'framed' && shell.frame.id === 'f2', JSON.stringify({ plug, framed, prop, arch, app, shell }))
  }
  // ＋菜单：分组、组名、只第一项自动聚焦，方向键照旧
  hookRun = { states: [true], at: 0 } // 菜单开着（HomeMore 第一个 useState）
  let menuUi
  try { menuUi = mod._test.HomeMore({ t: mod._test.makeT({}), groups: plusGroups }) } finally { hookRun = null }
  // Presence 的孩子在 children 里（假 createElement 不放进 props）：不展开组件，直接在树里找
  const rawFind = (el, ok) => {
    if (el == null || typeof el !== 'object') return null
    if (Array.isArray(el)) { for (const x of el) { const r = rawFind(x, ok); if (r) return r } return null }
    if (ok(el)) return el
    return rawFind(el.props?.children, ok) || rawFind(el.children || [], ok)
  }
  const menu = rawFind(menuUi, el => el.props?.role === 'menu')
  const grps = [], items = []
  findEl(menu, el => { if (el.props?.role === 'group') grps.push(el); if (el.props?.role === 'menuitem') items.push(el); return false })
  check('＋菜单打开：两组带组名和分隔、↑↓ 键照旧、只第一项自动聚焦', grps.map(g => g.props['aria-label']).join() === '打开,其他' &&
    grps.every(g => findEl(g, el => el.props?.className === 'mgh')) && typeof menu.props.onKeyDown === 'function' && items.length === 9 &&
    items.filter(x => x.props.autoFocus).length === 1 && items[0].props.autoFocus && text(items[0]) === '打开 HTML…' && /\.home-menu \.mgrp\+\.mgrp\{[^}]*border-top/.test(mod._test.STYLE))
}
for (const lang of ['zh', 'en']) {
  const t = mod._test.makeT(lang === 'zh' ? {} : { locale: { bind: () => key => mod._test.EN[key] } })
  const style = mod._test.STYLES.find(x => x.id === 'warm')
  const references = ['a.png', 'b.png'].map(path => mod._test.formatRef(t, { path, w: 30, h: 40, palette: { colors: [], light: true }, kind: 'framed', hasDesign: false }).trim())
  barFor(iaNew, t).props.onAdd({ references, kind: 'framed', size: [460, 640], style, frame: { id: 'demo-popup', name: 'Demo' } })
  const contents = sent.at(-1).trim()
  const chip = mod._test.chipOf(contents, t)
  const ranges = mod._test.chipRanges(contents + '\n\n补充说明')
  check('新设计整段识别为一个标签，保留尺寸、外壳和完整风格，用户补充在标签外（' + lang + '）',
    t('lang') === lang && chip?.label.includes('460×640') && references.every(ref => contents.includes(ref)) && contents.includes('demo-popup') && contents.includes(style.c.primary) && ranges.length === 1 && ranges[0].end === contents.length, contents)
}
await new Promise(r => setTimeout(r, 150))
check('首页加入两次只插入两段，无自动发送', sent.length === 2 && !sent.includes('<submit>'), JSON.stringify(sent))
sent.length = 0
newBar.props.onAdd({ kind: 'web', size: [1280,800], devices: ['390x844','820x1180'], folder: '/Designs/Brand' })
const deviceChip = mod._test.chipOf(sent[0], formProps.t)
check('新设计标签显示设备数量，卡片和正文包含全部尺寸及存放目录', deviceChip?.label.includes('2 台设备') && JSON.stringify(deviceChip.items()).includes('390×844, 820×1180') && sent[0].includes('/Designs/Brand'))
sent.length = 0
newBar.props.onAdd({ kind: 'diagram', size: [1600, 1000], dg: 'proposal' })
check('路线图包含所选图种', sent[0].includes('类型：路线图与导图，技术路线图（申报书）') && !sent[0].includes('〔风格〕'), sent[0])
sent.length = 0
barFor({ insertText: iaNew.insertText }).props.onAdd({ kind: 'web', size: [1280, 800], dg: 'arch' })
check('旧版 DSH 插入完整文字，其他类型忽略上次选的图种', sent.length === 1 && sent[0].includes('类型：网页') && !sent[0].includes('架构图'), sent[0])
{
  let copied = ''
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'navigator', { value: { clipboard: { writeText: async text => { copied = text } } }, configurable: true })
  try {
    barFor(null).props.onAdd({ kind: 'poster', size: [1080, 1350] })
    check('没有 DSH 输入接口时，复制完整新设计配置', copied.includes('〔新设计〕') && copied.includes('类型：海报') && copied.includes('1080×1350'), copied)
  } finally {
    if (previous) Object.defineProperty(globalThis, 'navigator', previous)
    else delete globalThis.navigator
  }
}
delete globalThis.document
delete globalThis.__DSH_HOST_PATHS__
check('打开 HTML 面板：网页版树里没有「浏览…」按钮', !findEl(OpenHtmlPanel({ t: mod._test.makeT('zh'), sid: 's', browse: null, onClose: () => {} }), isBrowse))

// ── 选中内容 → 文字 ──
const { formatPick, whereOf } = mod._test
const fileSt = { target: { kind: 'file', file: '/Users/me/我的 站/index.html', root: '/Users/me/我的 站' } }
const proxySt = { target: { kind: 'proxy', port: 5173, path: '/' } }

check('whereOf：本地文件给磁盘路径', whereOf('http://127.0.0.1:9/index.html', fileSt) === '文件：/Users/me/我的 站/index.html')
check('whereOf：子页面按目录拼（中文编码解开）', whereOf('http://127.0.0.1:9/%E5%85%B3%E4%BA%8E.html', fileSt) === '文件：/Users/me/我的 站/关于.html')
const winSt = { target: { kind: 'file', file: 'C:\\Users\\me\\我的 站\\index.html', root: 'C:\\Users\\me\\我的 站' } }
check('whereOf：Windows 路径用反斜杠拼', whereOf('http://127.0.0.1:9/%E5%85%B3%E4%BA%8E.html', winSt) === '文件：C:\\Users\\me\\我的 站\\关于.html'
  && whereOf('http://127.0.0.1:9/sub/a.html', winSt) === '文件：C:\\Users\\me\\我的 站\\sub\\a.html' && whereOf('http://127.0.0.1:9/', winSt) === '文件：C:\\Users\\me\\我的 站\\index.html', whereOf('http://127.0.0.1:9/sub/a.html', winSt))
check('whereOf：开发服务器给 localhost 地址', whereOf('http://127.0.0.1:9/about?x=1', proxySt) === '页面：http://localhost:5173/about?x=1')
check('whereOf：hash 路由留着 #/…，普通锚点不带', whereOf('http://127.0.0.1:9/#/example/list?page=2', proxySt) === '页面：http://localhost:5173/#/example/list?page=2' && whereOf('http://127.0.0.1:9/about#top', proxySt) === '页面：http://localhost:5173/about')

const el = {
  kind: 'element',
  name: 'a.btn-order',
  selector: 'section.hero > div.actions > a.btn-order',
  text: '立即点单 →',
  html: '<a class="btn-order" href="#menu">立即点单 →</a>',
  rect: { x: 48, y: 537, w: 165, h: 56 },
  styles: { display: 'flex', color: 'rgb(255, 255, 255)', 'background-image': 'linear-gradient(red, blue)', 'font-size': '17px', 'font-weight': '700', padding: '16px 36px', 'border-radius': '999px', gap: '10px' },
  source: null,
  href: 'http://127.0.0.1:9/index.html',
}
let out = formatPick(el, fileSt)
const lines = out.trim().split('\n')
check('元素：第一行是标记 + 名字 + 文字', lines[0] === '〔选中元素〕a.btn-order「立即点单 →」', lines[0])
check('元素：带文件、位置、HTML', lines[1].startsWith('文件：') && lines[2] === '位置：section.hero > div.actions > a.btn-order' && lines[3].startsWith('HTML：<a'))
const styleLine = lines.find((l) => l.startsWith('元素样式：'))
check('元素：样式带尺寸、最多 6 项、按常用顺序', styleLine.startsWith('元素样式：165×56，color:') && styleLine.split('，').length === 7 && !styleLine.includes('gap'), styleLine)
check('元素：没有组件信息就不写那行', !out.includes('组件：'))

out = formatPick({ ...el, text: '一'.repeat(40), source: { component: 'OrderButton', file: 'src/Hero.tsx:42', framework: 'React' } }, proxySt)
check('元素：长文字截到 24 个字', out.split('\n')[0].includes('「' + '一'.repeat(24) + '…」'))
check('元素：有组件就带上组件和源码位置', out.includes('组件：OrderButton（src/Hero.tsx:42），React'))
check('元素：开发服务器写页面地址', out.includes('页面：http://localhost:5173/index.html'))

out = formatPick({
  kind: 'region',
  rect: { x: 0, y: 600, w: 1024, h: 420 },
  href: 'http://127.0.0.1:9/index.html',
  elements: [
    { selector: 'section.cards > div.card:nth-of-type(1)', text: '手冲单品' },
    { selector: 'section.cards > div.card:nth-of-type(2)', text: '', source: { component: 'Card', file: 'src/Card.vue' } },
  ],
}, fileSt)
check('区域：标记 + 位置大小', out.startsWith('〔选中区域〕页面上 (0, 600) 起 1024×420 的一块\n文件：'))
check('区域：列出包含的元素', out.includes('包含：\n- section.cards > div.card:nth-of-type(1)「手冲单品」\n- section.cards > div.card:nth-of-type(2)　[Card src/Card.vue]'), out)
check('结尾留一个换行（光标落在下一行，接着打字）', out.endsWith('\n') && !out.endsWith('\n\n'))

// ── 类型、画布排版 ──
const { parseMeta, sizeOf, layoutGrid, fitCam, nearestLive, LIVE_MAX } = mod._test
{
  // 屏多的时候只挂离镜头近的（#12）
  const ids = Array.from({ length: 30 }, (_, i) => `s${i}`)
  const pos = ids.map((_, i) => ({ x: i * 100, y: 0 }))
  const near = nearestLive(ids, pos, 50, 50, 25, 25, '', 24)
  check('画布：只挂最近的 24 屏', near.size === 24 && near.has('s0') && near.has('s23') && !near.has('s24') && LIVE_MAX === 24)
  const withSel = nearestLive(ids, pos, 50, 50, 25, 25, 's29', 24)
  const sticky = nearestLive(ids, pos, 50, 50, 125, 25, '', 24, near)
  check('画布：镜头挪一点，挂着的不换', [...near].every((id) => sticky.has(id)))
  check('画布：选中的那屏再远也挂着', withSel.size === 24 && withSel.has('s29') && !withSel.has('s23'))
}
{
  const { precheckOf: pc, fitCanvas: fc, layoutOk: lo, fitHOk: fo } = mod._test
  const M = (o) => ({ w: 1280, h: 720, pageW: 1280, pageH: 720, natural: null, dead: 0, ...o })
  const j = (x) => JSON.stringify(x)
  check('预检：刚好装下什么都不报', j(pc([M()], 'slides', 0)) === j({ over: 0, long: 0, moved: 0, dead: 0, fail: 0, ai: 0, who: { over: [], long: [], moved: [] } }))
  check('预检：量不到的屏单独算，不当通过', j(pc([{ failed: true }, M()], 'slides', 0)) === j({ over: 0, long: 0, moved: 0, dead: 0, fail: 1, ai: 0, who: { over: [], long: [], moved: [] } }))
  check('预检：幻灯片比画幅高算「会被裁」，整页取景就不算', pc([M({ pageH: 1500 })], 'slides', 0).over === 1 && pc([M({ pageH: 1500 })], 'slides', Infinity).over === 0)
  check('预检：比画幅宽，整页取景也会被裁', pc([M({ pageW: 1600 })], 'web', Infinity).over === 1)
  check('预检：网页长页算「长页」，整页取景不算，指定高度按高度算', pc([M({ pageH: 1500 })], 'web', 0).long === 1 && pc([M({ pageH: 1500 })], 'web', Infinity).long === 0 && pc([M({ pageH: 1500 })], 'web', 1600).long === 0 && pc([M({ pageH: 1500 })], 'web', 1000).long === 1)
  check('预检：差两像素以内不报；死链接累加', j(pc([M({ pageH: 722, pageW: 1282, dead: [1, 2] }), M({ dead: [3, 4, 5] })], 'web', 0)) === j({ over: 0, long: 0, moved: 0, dead: 5, fail: 0, ai: 0, who: { over: [], long: [], moved: [] } }))
  check('预检：长页滚过了，照实说不在页顶，不说只截首屏；整页取景不算', ((r) => r.moved === 1 && r.long === 0)(pc([M({ pageH: 1500, sy: 300 })], 'web', 0)) && pc([M({ pageH: 1500, sy: 1 })], 'web', 0).long === 1 && pc([M({ pageH: 1500, sy: 300 })], 'web', Infinity).moved === 0)
  check('预检：AI 示意图按文件名去重计数，不算问题', pc([M({ aiPhotos: ['ai-photo-a.jpg', 'ai-photo-b.jpg'] }), M({ aiPhotos: ['ai-photo-a.jpg'] })], 'web', 0).ai === 2 && pc([M({ aiPhotos: ['ai-photo-a.jpg'] })], 'web', 0).over === 0)
  check('预检：记下是第几个页面被裁（面板里写出屏名）', j(pc([M(), M({ pageH: 1500 }), { failed: true }, M({ pageW: 1600 }), M({ pageH: 1500, sy: 300 })], 'web', 0).who) === j({ over: [3], long: [1], moved: [4] }))
  check('预检：导出范围外的死链接不报', pc([M({ pageH: 3000, dead: [100, 800] })], 'web', 0).dead === 1 && pc([M({ pageH: 3000, dead: [100, 800] })], 'web', Infinity).dead === 2 && pc([M({ pageH: 3000, dead: [100, 800] })], 'web', 500).dead === 1 && pc([M({ pageH: 3000, sy: 700, dead: [100, 800] })], 'web', 0).dead === 1)
  check('按内容改画幅：幻灯片按量到的版面', fc([M({ natural: [1500, 800] }), M({ natural: [1440, 900] })], 'slides', [1280, 720]) === '1500x900')
  check('按内容改画幅：竖着堆的不改高；没有要改的不给按钮', fc([M({ natural: 0, pageH: 1440 })], 'slides', [1280, 720]) === '' && fc([M()], 'slides', [1280, 720]) === '')
  check('按内容改画幅：网页只加宽；超过上限不给', fc([M({ pageW: 1600, pageH: 3000 })], 'web', [1280, 720]) === '1600x720' && fc([M({ pageW: 9000 })], 'web', [1280, 720]) === '')
  check('导出选项：自定义版面、指定高度的校验', lo('1920x1080') && lo('1920×1080') && !lo('19x10') && !lo('abc') && !lo('9000x900') && fo('1200') && !fo('100') && !fo('x') && !fo('40000'))
}
check('画幅探测：和 look.js 一样的规则', mod._test.autoSize([[1440, 810], null], 'slides') === '1440x810' && mod._test.autoSize([[1280, 720]], 'slides') === '' && mod._test.autoSize([[1440, 2430]], 'slides') === '' && mod._test.autoSize([[1440, 810]], 'web') === '' && mod._test.autoSize([null, [1440, 650]], 'slides') === '1440x720' && mod._test.autoSize([[1440, 650]], 'slides') === '1440x650')
check('首页风格面板不被下面的「接着做」盖住（入场动画留下的 transform 让每块自成一层）', src.includes('.ddp-home .ddp-start>.ddp-askwrap{position:relative;z-index:5}'))
check('页面 meta：类型 + 尺寸', JSON.stringify(parseMeta('poster 1080x1920')) === JSON.stringify({ kind: 'poster', size: '1080x1920', os: '' }))
check('页面 meta：别名、乱写', parseMeta('mobile').kind === 'app' && parseMeta('hello').kind === '' && parseMeta('').size === '')
check('嵌入式小屏：画幅每边 64 起，别的类型太小还是退回默认', sizeOf('160x80', 'embedded').join('x') === '160x80' && sizeOf('160x80', 'web').join('x') === '1280x800' && sizeOf('60x60', 'embedded').join('x') === '800x480')
const { sizeOf: toolSize, designOf } = await import('../lib/look.js')
{
  const sizes = mod._test.pageSizes('embedded', [480,272])
  check('480×272 页面仅把自己的尺寸标为默认，点选它会清除自定义', sizes.grid.filter(([w,h]) => sizes.isDefault(w,h)).length === 1 && sizes.pick(480,272) === '' && sizes.pick(800,480) === '800x480')
  const odd = mod._test.pageSizes('embedded', [410,288])
  check('页面默认尺寸在预设外时仍可点回', odd.grid.some(([w,h]) => w === 410 && h === 288) && odd.pick(410,288) === '')
}
check('画布、交接、比对接受相同的嵌入式尺寸', ['64x64','480x272','4096x2160','8000x8000'].every(s =>
  [sizeOf(s,'embedded'),designOf({kind:'embedded'},() => s).size,toolSize(s,'embedded')].every(v => v.join('x') === s)) && !toolSize('8001x100','embedded') && sizeOf('8001x100','embedded').join('x') === '800x480')
check('尺寸：没给就按类型默认', sizeOf('', 'app').join('x') === '390x844' && sizeOf('1080x1920', 'poster').join('x') === '1080x1920' && sizeOf('9x9', 'web').join('x') === '1280x800')
let L = layoutGrid(4, 412, 866, 880, 570)
check('四屏手机在宽舞台上排成一行', L.cols === 4 && L.rows === 1, JSON.stringify({ cols: L.cols, z: L.z }))
L = layoutGrid(4, 1280, 834, 450, 570)
check('四屏网页在窄舞台上排成两行两列', L.cols === 2 && L.rows === 2, JSON.stringify({ cols: L.cols, z: L.z }))
const rowGap = (L.pos[2].y - 834) * L.z
check('两行之间留够标题的位置（不压到上一行）', rowGap >= 34, String(rowGap))
{
  const a = layoutGrid(6, 390, 844, 575, 740)
  const b = layoutGrid(6, 390, 844, 800, 740)
  const c = layoutGrid(6, 390, 844, 1100, 740)
  check('六屏手机：右侧栏拉宽，一行多排（3 → 4 → 6），屏不变小', a.cols === 3 && b.cols === 4 && c.cols === 6 && b.z >= a.z - 1e-9 && c.z >= b.z - 1e-9, [a, b, c].map((x) => `${x.cols}@${x.z.toFixed(3)}`).join(' '))
  check('多排时不让最后一行只剩一屏（四屏是 2+2，不是 3+1）', layoutGrid(4, 390, 844, 650, 740).cols === 2 && layoutGrid(5, 390, 844, 900, 740).cols === 3)
}
const cam = fitCam(L, 450, 570)
check('摆好后整块在舞台里', cam.x >= 0 && cam.y >= 0 && cam.x + L.bw * cam.z <= 450 + 0.5 && cam.y + L.bh * cam.z <= 570 + 0.5, JSON.stringify(cam))

// ── 拖侧栏分隔条：预览跟着缩放（舞台监听跟着真节点、平移不永久关跟随、小画幅能放大过 100%）──
{
  const { autoMax, frameZoom, sizeRef, Canvas } = mod._test
  const inStage = (L, c, sw, sh) => c.x >= -0.5 && c.y >= -0.5 && c.x + L.bw * c.z <= sw + 0.5 && c.y + L.bh * c.z <= sh + 0.5
  // Bug 3：放大上限按画幅分档
  check('放大上限：电脑 / 网页 / 平板 100%，手机、小程序、邮件 135%，嵌入式小屏 180%',
    autoMax(1440, 900) === 1 && autoMax(1280, 834) === 1 && autoMax(848, 1180) === 1 && autoMax(412, 866) === 1.35 && autoMax(397, 812) === 1.35 &&
    autoMax(640, 960) === 1.35 && autoMax(504, 296) === 1.8 && autoMax(344, 264) === 1.8 && autoMax(824, 504) === 1)
  check('放大上限：超过 4 屏照旧 100%（不让整片画布按大倍率画吃显存，issue #18）', autoMax(412, 866, 4) === 1.35 && autoMax(412, 866, 5) === 1 && autoMax(504, 296, 6) === 1)
  {
    // 嵌入式 480×272（带外框 504×296）一屏、两屏在宽侧栏里：能放大过 100%，但不超过 180%、不出舞台
    const one = layoutGrid(1, 504, 296, 1100, 800), c1 = fitCam(one, 1100, 800)
    const two = layoutGrid(2, 504, 296, 1000, 900), c2 = fitCam(two, 1000, 900)
    check('画布：嵌入式小屏屏少时放大过 100%，最多 180%，整块还在舞台里', one.cap === 1.8 && c1.z > 1 && c1.z <= 1.8 + 1e-9 && inStage(one, c1, 1100, 800) && c2.z > 1 && inStage(two, c2, 1000, 900), JSON.stringify({ c1, c2 }))
    const huge = layoutGrid(1, 504, 296, 4000, 3000)
    check('画布：舞台再大，嵌入式小屏也封顶 180%', Math.abs(fitCam(huge, 4000, 3000).z - 1.8) < 1e-9)
    const phone = layoutGrid(1, 412, 866, 1400, 1400), cp = fitCam(phone, 1400, 1400)
    check('画布：一屏手机在又宽又高的舞台里到 135%，不超', Math.abs(cp.z - 1.35) < 1e-9 && inStage(phone, cp, 1400, 1400), JSON.stringify(cp))
    const web = layoutGrid(1, 1280, 834, 4000, 3000)
    check('画布：网页、电脑大画幅照旧封顶 100%（不发虚）', fitCam(web, 4000, 3000).z === 1 && web.cap === 1)
    const many = layoutGrid(6, 412, 866, 6000, 3000)
    check('画布：六屏手机照旧封顶 100%', many.cap === 1 && fitCam(many, 6000, 3000).z === 1)
    // 右边开着面板：只用左边看得见的那块，放大了也不压到面板底下
    const cIn = fitCam(one, 1100 - 340, 800)
    check('画布：右边开着面板时放大的那块缩进左边，不被挡', inStage(one, cIn, 760, 800) && cIn.z < c1.z + 1e-9)
    // 标题、间距按放大后的倍率留：两行之间仍留够标题（屏幕像素 ≥ 34）
    const tall = layoutGrid(2, 504, 296, 700, 1400), ct = fitCam(tall, 700, 1400)
    check('画布：放大过 100% 时两行之间照样留够标题的地方', tall.rows === 2 && (tall.pos[1].y - 296) * ct.z >= 34 - 1e-6, JSON.stringify({ z: ct.z, y: tall.pos[1].y }))
    const multi = mod._test.layoutRow([[397, 689], [412, 866], [452, 954]], 2400, 1400)
    check('多尺寸并排：三台手机能到 135%，网页 + 电脑那组照旧 100%', multi.cap === 1.35 && mod._test.layoutRow([[412, 866], [848, 1208], [1440, 934]], 4000, 2000).cap === 1)
  }
  {
    // 单屏（framedZoom）：不到 100% 时和原来的公式一模一样；放大时 ‹ › 按钮还摆得下
    const old = (sw, sh, dw, dh) => Math.max(0.05, Math.min(1, (sw - 32) / dw, (sh - 16) / dh))
    const same = [[600, 700, 412, 866], [380, 900, 412, 866], [1000, 600, 1280, 834], [300, 200, 504, 296], [0, 0, 412, 866], [1200, 1100, 1440, 934]]
    check('单屏：地方不够时缩放和原来一样（零回归）', same.every(([a, b, c, d]) => frameZoom(a, b, c, d) === old(a, b, c, d)), same.map(([a, b, c, d]) => frameZoom(a, b, c, d) + '/' + old(a, b, c, d)).join(' '))
    const zE = frameZoom(900, 800, 504, 296)
    check('单屏：嵌入式 480×272 在宽侧栏里放大过 100%，两边各留出 ‹ › 的 60', zE > 1 && zE <= 1.8 && 504 * zE + 120 <= 900 + 1e-6, String(zE))
    check('单屏：嵌入式封顶 180%，手机封顶 135%，网页 / 电脑封顶 100%', frameZoom(3000, 3000, 504, 296) === 1.8 && frameZoom(3000, 3000, 412, 866) === 1.35 && frameZoom(5000, 5000, 1440, 934) === 1)
    const zP = frameZoom(1600, 1400, 412, 866)
    check('单屏：手机高度先到顶就按高度来，不压住上下栏', zP > 1 && 866 * zP <= 1400 - 16 + 1e-6, String(zP))
    check('单屏：放不下 ‹ › 时宁可停在 100%，不往小缩', frameZoom(620, 900, 504, 296) === 1)
  }
  {
    // Bug 1：舞台换了节点（加载骨架 / 空目录 / 生成中 → 正常预览）也跟着换监听，量的是现在挂着的那个
    const RO = globalThis.ResizeObserver
    const ros = []
    globalThis.ResizeObserver = class { constructor(cb) { this.cb = cb; this.els = []; this.off = false; ros.push(this) } observe(el) { this.els.push(el) } disconnect() { this.off = true } }
    try {
      const ref = { current: null }
      let box = { w: 0, h: 0 }, sets = 0
      const cb = sizeRef(ref, (f) => { sets++; box = typeof f === 'function' ? f(box) : f })
      const a = { clientWidth: 400, clientHeight: 700 }, b = { clientWidth: 520, clientHeight: 700 }
      cb(a)
      check('舞台监听：挂上就量一次、开始监听，ref 指向它', ref.current === a && box.w === 400 && ros.length === 1 && ros[0].els[0] === a)
      cb(a)
      check('舞台监听：同一个节点再挂不重复监听', ros.length === 1 && !ros[0].off)
      cb(null); cb(b)
      check('舞台监听：换了节点 → 旧的断开、新的马上量并监听', ros[0].off && ros.length === 2 && ros[1].els[0] === b && ref.current === b && box.w === 520)
      b.clientWidth = 880
      ros[1].cb()
      check('舞台监听：拖宽侧栏，新节点报上来的大小进 box', box.w === 880 && box.h === 700)
      const before = box, n = sets
      ros[1].cb()
      check('舞台监听：大小没变不换 box（不多渲染一次）', box === before && sets === n + 1)
      cb(null)
      check('舞台监听：卸掉就断开，ref 清空', ros[1].off && ref.current === null)
    } finally {
      if (RO === undefined) delete globalThis.ResizeObserver
      else globalThis.ResizeObserver = RO
    }
    check('舞台的几个分支都挂同一个回调 ref，不再按 url 有没有重挂监听',
      !/ref:\s*stageRef\b/.test(src) && (src.match(/ref:\s*stageCb\b/g) || []).length === 4 && /const \[stageCb\] = useState\(\(\) => sizeRef\(stageRef, setBox\)\)/.test(src) && !/\}, \[!!url\]\)/.test(src))
  }
  {
    // Bug 2：画布只是平移过，拖宽度照样跟着适合画布；自己改过倍率才不跟，菜单里看得出、点「适合画布」恢复
    const saved = { RO: globalThis.ResizeObserver, gcs: globalThis.getComputedStyle, st: globalThis.setTimeout, ct: globalThis.clearTimeout, wa: window.addEventListener, wr: window.removeEventListener }
    const ros = [], timers = []
    globalThis.ResizeObserver = class { constructor(cb) { this.cb = cb; ros.push(this) } observe() {} disconnect() {} }
    globalThis.getComputedStyle = () => ({ backgroundSize: 'auto', backgroundPosition: '0 0', transform: 'none' })
    window.addEventListener = () => {}
    window.removeEventListener = () => {}
    try {
      const box = { states: [], at: 0 }, refs = [], fx = { deps: [], at: 0, queue: [] }
      let wheel = null
      const stage = { clientWidth: 1000, clientHeight: 900, addEventListener: (k, fn) => { if (k === 'wheel') wheel = fn }, removeEventListener: () => {}, getBoundingClientRect: () => ({ left: 0, top: 0 }), querySelector: () => ({}), closest: () => null }
      const world = { style: {}, children: [] }
      const props = { t: mod._test.makeT('zh'), screens: [{ key: 'a.html', url: 'http://x/a.html' }, { key: 'b.html', url: 'http://x/b.html' }], kind: 'embedded', size: [480, 272], render: () => null, labelOf: (x) => x.key, sel: '' }
      const draw = () => {
        const prev = [keptRefs, keptAt]
        box.at = 0; hookRun = box; keptRefs = refs; keptAt = 0; fx.at = 0; fxRun = fx
        let out
        try { out = Canvas(props) } finally { hookRun = null; fxRun = null; [keptRefs, keptAt] = prev }
        out.props.ref.current = stage
        const w = findEl(out, (el) => typeof el.props?.className === 'string' && el.props.className.startsWith('ddp-world'))
        if (w) w.props.ref.current = world
        for (const fn of fx.queue.splice(0)) fn()
        return out
      }
      const camOf = (out) => {
        const w = findEl(out, (el) => typeof el.props?.className === 'string' && el.props.className.startsWith('ddp-world'))
        const m = w && /translate\(([-\d.e]+)px, ([-\d.e]+)px\) scale\(([-\d.e]+)\)/.exec(w.props.style.transform)
        return m ? { x: +m[1], y: +m[2], z: +m[3] } : null
      }
      const menuOf = (out) => { let dm = null; const walk = (el) => { if (!el || typeof el !== 'object') return; if (Array.isArray(el)) return el.forEach(walk); if (typeof el.type === 'function' && el.type.name === 'DropMenu') { dm = el; return } walk(el.props?.children); walk(el.children) }; walk(out); return dm }
      const fitRow = (out) => menuOf(out).props.items.find((x) => Array.isArray(x) && x[2] === '适合画布')
      // 拖宽度：ResizeObserver 报上来，过 160 毫秒松手定下
      const resize = (w) => {
        stage.clientWidth = w
        globalThis.setTimeout = (fn) => { timers.push(fn); return timers.length }
        globalThis.clearTimeout = () => {}
        try { for (const ro of ros) ro.cb() } finally { globalThis.setTimeout = saved.st; globalThis.clearTimeout = saved.ct }
        draw()
        const done = timers.splice(0)
        globalThis.setTimeout = (fn) => { timers.push(fn); return timers.length }
        try { done.at(-1)?.() } finally { globalThis.setTimeout = saved.st }
        timers.length = 0
        return draw()
      }
      const fitFor = (w) => { const g = layoutGrid(2, 504, 296, w, 900); return fitCam(g, w, 900) }
      draw(); draw(); let out = draw()
      const c0 = camOf(out)
      check('画布跟随：一开始适合画布（嵌入式两屏能放大过 100%），菜单里「适合画布」亮着、写着跟随宽度',
        !!c0 && Math.abs(c0.z - fitFor(1000).z) < 1e-9 && c0.z > 1 && fitRow(out)[3] === true && fitRow(out)[6] === '跟随宽度', JSON.stringify(c0))
      wheel({ preventDefault() {}, deltaX: 40, deltaY: 25, ctrlKey: false, metaKey: false })
      out = draw()
      const c1 = camOf(out)
      check('画布跟随：滚轮平移只挪镜头，倍率不变、跟随宽度还开着', Math.abs(c1.x - (c0.x - 40)) < 1e-9 && c1.z === c0.z && fitRow(out)[3] === true)
      out = resize(1300)
      const c2 = camOf(out), f2 = fitFor(1300)
      check('画布跟随：平移过再拖宽侧栏 → 回到跟着新宽度适合画布（不再永久锁死）', !!c2 && Math.abs(c2.z - f2.z) < 1e-9 && Math.abs(c2.x - f2.x) < 1e-9 && c2.z >= c0.z - 1e-9, JSON.stringify({ c2, f2 }))
      // 自己改倍率（⌘ 滚轮 / 捏合）：拖宽度不再跟着缩放，菜单里「适合画布」不亮、写着快捷键
      wheel({ preventDefault() {}, deltaX: 0, deltaY: -20, deltaMode: 0, ctrlKey: true, metaKey: false, clientX: 300, clientY: 300 })
      out = draw()
      const zMine = camOf(out).z
      check('画布跟随：⌘ 滚轮改了倍率 → 跟随关掉，菜单里看得出来、给出 ⌘1', zMine > c2.z && fitRow(out)[3] === false && /1$/.test(fitRow(out)[6]))
      out = resize(1500)
      check('画布跟随：自己定过倍率，拖宽侧栏倍率不变', Math.abs(camOf(out).z - zMine) < 1e-9)
      // 菜单「适合画布」一键恢复：回到跟随，再拖宽度又跟着走
      fitRow(out)[5]()
      out = draw()
      const f3 = fitFor(1500)
      check('画布跟随：点「适合画布」恢复，菜单重新亮着', Math.abs(camOf(out).z - f3.z) < 1e-9 && fitRow(out)[3] === true && fitRow(out)[6] === '跟随宽度')
      out = resize(1100)
      check('画布跟随：恢复后拖窄侧栏，跟着缩回去', Math.abs(camOf(out).z - fitFor(1100).z) < 1e-9 && Math.abs(camOf(out).x - fitFor(1100).x) < 1e-9)
    } finally {
      if (saved.RO === undefined) delete globalThis.ResizeObserver
      else globalThis.ResizeObserver = saved.RO
      if (saved.gcs === undefined) delete globalThis.getComputedStyle
      else globalThis.getComputedStyle = saved.gcs
      globalThis.setTimeout = saved.st; globalThis.clearTimeout = saved.ct
      if (saved.wa === undefined) delete window.addEventListener; else window.addEventListener = saved.wa
      if (saved.wr === undefined) delete window.removeEventListener; else window.removeEventListener = saved.wr
    }
    // 只有改倍率的地方关跟随：平移（滚轮、拖、空格拖）、体检里点一条定位都不关
    check('画布跟随：只有 zoomAt（捏合、⌘ 滚轮、放大缩小、实际大小）才关跟随', (src.match(/zoomed\.current = true/g) || []).length === 1 &&
      /const z = clampZ\(c\.z \* factor\)\r?\n\s*auto\.current = false\r?\n\s*zoomed\.current = true/.test(src) && /if \(type === 'pan'\) \{ auto\.current = false; liveTo\(/.test(src))
    check('画布跟随：中英文「跟随宽度」都有', mod._test.ZH.zoomAuto === '跟随宽度' && mod._test.EN.zoomAuto === 'Follows width')
  }
}

// ── 设计变量 ──
const { tokenKind, formatToken } = mod._test
const kindOf = (name, value) => tokenKind({ name, value })
check('变量分组：颜色', kindOf('--primary', 'oklch(0.62 0.17 45)') === 'color' && kindOf('--bg', '#fff') === 'color' && kindOf('--line', 'rgb(0 0 0 / .1)') === 'color')
check('变量分组：字体', kindOf('--font-sans', '"PingFang SC", system-ui') === 'font' && kindOf('--font-weight', '600') !== 'font')
check('变量分组：字号 vs 间距', kindOf('--text-lg', '20px') === 'size' && kindOf('--space-4', '16px') === 'space' && kindOf('--gap', '1rem') === 'space')
check('变量分组：圆角、阴影、其他', kindOf('--radius-md', '12px') === 'radius' && kindOf('--shadow-1', '0 1px 2px rgba(0,0,0,.1)') === 'shadow' && kindOf('--ease', 'cubic-bezier(.2,.8,.2,1)') === 'other')
out = formatToken({ name: '--primary', value: '#c2410c', href: 'http://127.0.0.1:9/tokens.css' }, fileSt)
check('点变量 → 输入框文字带名字、值、文件', out === '〔设计变量〕--primary: #c2410c（文件：/Users/me/我的 站/tokens.css）\n', out)
out = formatToken({ name: '--shadow', value: '0 1px 2px #0001,\n    0 4px 8px #0002', href: 'http://127.0.0.1:9/tokens.css' }, fileSt)
check('点变量：分几行写的值合成一行', out === '〔设计变量〕--shadow: 0 1px 2px #0001, 0 4px 8px #0002（文件：/Users/me/我的 站/tokens.css）\n', out)

{
  // 面板审计修复（12-10）：变量分组按整段认、人话名字、撞名区分、系统字体名
  const T = mod._test, tz = T.makeT('zh'), te = T.makeT({ locale: { bind: () => (key) => T.EN[key] } })
  const L = (name, value, t = tz) => T.tokenLabel(t, { name, value })
  check('变量分组：background / foreground 不算圆角（shadcn 的 --*-foreground 是颜色）',
    ['--background', '--foreground', '--primary-foreground', '--color-background', '--card-foreground'].every((n) => kindOf(n, 'oklch(0.98 0 0)') === 'color') &&
    kindOf('--background', '#fff') === 'color' && kindOf('--rounded-lg', '12px') === 'radius' && kindOf('--card-corner', '8px') === 'radius' && kindOf('--radii-sm', '4px') === 'radius')
  check('变量分组：--r-2 / --r-md 简写（值是长度）算圆角；--letter-spacing、--leading、--lh-body 不算间距',
    kindOf('--r-2', '8px') === 'radius' && kindOf('--r-md', '0.5rem') === 'radius' && kindOf('--r', '#f00') === 'color' &&
    kindOf('--letter-spacing', '0.02em') === 'other' && kindOf('--tracking-tight', '-0.01em') === 'other' && kindOf('--lh-body', '1.6') === 'other' && kindOf('--line-height-body', '24px') === 'other' &&
    kindOf('--font-rounded', '"SF Pro Rounded", sans-serif') === 'font')
  check('变量名字：X 上的字先认（--color-primary-ink / --primary-foreground / --on-primary → 主色上的字，--accent-ink → 强调色上的字）',
    ['--color-primary-ink', '--primary-foreground', '--on-primary', '--text-on-primary', '--brand-ink'].every((n) => L(n, '#fff') === '主色上的字') &&
    L('--accent-ink', '#fff') === '强调色上的字' && L('--accent-foreground', '#fff') === '强调色上的字' && L('--on-accent', '#fff') === '强调色上的字' &&
    L('--destructive-foreground', '#fff') === '警示色上的字' && L('--accent-ink', '#fff', te) === 'Text on accent' && L('--primary-foreground', '#fff', te) === 'Text on primary',
    ['--color-primary-ink', '--accent-ink', '--destructive-foreground'].map((n) => L(n, '#fff')).join())
  check('变量名字：--text-secondary / --text-tertiary / --text-muted / --muted-foreground → 次要字；--text-primary、--card-foreground → 正文字',
    ['--text-secondary', '--text-tertiary', '--text-muted', '--muted-foreground', '--color-text-secondary', '--fg-subtle'].every((n) => L(n, '#666') === '次要字') &&
    L('--text-primary', '#111') === '正文字' && L('--card-foreground', '#111') === '正文字' && L('--on-surface', '#111') === '正文字',
    ['--text-secondary', '--text-primary', '--card-foreground'].map((n) => L(n, '#666')).join())
  check('变量名字：带 bg 的是底色（--bg-subtle → 背景（浅），--success-bg → 成功色（浅），不是次要字 / 背景（success））',
    L('--bg-subtle', '#f5f5f5') === '背景（浅）' && L('--success-bg', '#e6f6ee') === '成功色（浅）' && L('--background', '#fff') === '背景',
    [L('--bg-subtle', '#f5f5f5'), L('--success-bg', '#e6f6ee')].join())
  check('变量名字：常见英文词换中文（灰阶 / 焦点环 / 遮罩 / 图表 / 行高 / 字重 / 字距 / 中文字体），英文界面照常',
    L('--gray-100', '#f4f4f5') === '灰阶 100' && L('--ring', 'oklch(0.7 0 0)') === '焦点环' && L('--focus-ring', '#39f') === '焦点环' && L('--overlay', 'rgba(0,0,0,.5)') === '遮罩' &&
    L('--chart-1', '#f60') === '图表 1' && L('--lh-body', '1.6') === '行高（正文）' && L('--fw-bold', '700') === '字重（粗）' && L('--letter-spacing', '0.02em') === '字距' &&
    L('--font-cn', '"PingFang SC", sans-serif') === '中文字体' && L('--font', 'system-ui, sans-serif') === '字体' && L('--r-2', '8px') === '圆角 2' &&
    L('--gray-100', '#f4f4f5', te) === 'gray 100' && L('--lh-body', '1.6', te) === 'Line height (body)',
    ['--gray-100', '--lh-body', '--fw-bold', '--letter-spacing', '--font-cn', '--r-2'].map((n) => L(n, n === '--r-2' ? '8px' : n === '--font-cn' ? 'x, sans-serif' : '1')).join('|'))
  const names = T.tokenLabels(tz, [{ name: '--text', value: '#111' }, { name: '--color-text', value: '#222' }, { name: '--surface', value: '#fff' }, { name: '--paper', value: '#fafafa' }])
  check('撞名：去掉前缀还一样（--text / --color-text）就带整个名字，别的照旧带尾巴',
    names.get('--text') === '正文字（text）' && names.get('--color-text') === '正文字（color-text）' && names.get('--surface') === '卡片底（surface）' && names.get('--paper') === '卡片底（paper）',
    JSON.stringify([...names]))
  check('字体名：系统通用名说人话（-apple-system → 系统无衬线、ui-monospace → 系统等宽、serif → 系统衬线），电脑自带认得出的照旧（Georgia）',
    T.fontShort(tz, '-apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif') === '系统无衬线' && T.fontShort(tz, 'system-ui, sans-serif') === '系统无衬线' &&
    T.fontShort(tz, 'ui-monospace, SFMono-Regular, Menlo, monospace') === '系统等宽' && T.fontShort(tz, 'ui-serif, serif') === '系统衬线' &&
    T.fontShort(te, '-apple-system, sans-serif') === 'System Sans' && T.fontShort(tz, 'Georgia, "Songti SC", serif') === 'Georgia' && T.fontShort(tz, '"Inter", sans-serif') === 'Inter')
  check('外观面板：diagram.css 里转手的变量（alias）不列出来，取色、换算还用整套',
    /const shown = tokens\.filter\(\(tok\) => !\(tok\.alias && \/\(\^\|\\\/\)diagram\\\.css/.test(src) && src.includes('const names = tokenLabels(t, shown)') && src.includes("if (!shown.length) {") &&
    src.includes('colorHex(v, tokens)'))
  check('外观面板：空着（没变量 / 没滑块）不出那排灰掉的底栏按钮', src.includes("h(I.chat), t('tokensAsk')))), n ? foot : null)") && src.includes("t(errs.length ? 'twFix' : 'twMake')))), n ? foot : null)"))
  // 标注面板：「加入对话」排进头一行（不再浮在「待确认」上），没事可做时不出空底栏
  const an = (list, extra = {}) => T.AnnotPanel({ t: tz, head: null, file: { list, errors: [] }, screens: ['a.html'], labelOfKey: (k) => k, states: {}, sel: '', onFocus() {}, onSend() {}, onMake() {}, onFix() {}, onClose() {}, ...extra })
  const a1 = { id: 'an-1', n: 1, page: 'a.html', title: '按钮文案', status: 'open', selector: '.x', tags: [], related: [] }
  const ok = an([a1])
  const hd = findEl(ok, (el) => el.type === 'div' && el.props.className === 'hd')
  const kids = (hd.children || []).filter(Boolean)
  check('标注卡：「加入对话」在头一行最后（排在「待确认」后面，不压着它）', kids.at(-1).type === 'button' && kids.at(-1).props.className === 'send' && kids.at(-2).props.className === 'tag' &&
    !/\.ddp-ancard \.send\{position:absolute/.test(src) && /\.ddp-ancard \.send\{flex:none;[^}]*max-width:0/.test(src))
  check('标注面板：都对得上时不出空底栏；有对不上的才出（带「交给模型修」）', !findEl(ok, (el) => el.type === 'footer') &&
    !!findEl(an([{ ...a1, page: 'gone.html' }]), (el) => el.type === 'footer') && !!findEl(an([]), (el) => el.type === 'footer'))
  check('编号圆点不用非法的 font 简写（inherit 不能写在 font 里）', !/font:700 10\.5px\/18px inherit/.test(src))
  // 别的面板
  const gd = T.GuidePanel({ t: tz, onClose() {}, onTry() {}, onReplay() {}, onReset() {}, commands: [], unavailable: () => false })
  const gb = (gd.props.footer.children || []).flat().filter(Boolean)
  check('使用指南：右下角是「关闭」不是「取消」', text(gb.at(-1)) === '关闭')
  check('调样式面板：底栏顺序 还原全部 ｜ 说明 ｜ 取消、让模型改、保存；空着时提示不挤在网格第一列',
    /restoreAll\(t, n, \(\) => \{ borderAuto\.by = \{\}; onReset\(null, null, n\) \}\),\r?\n\s*h\('span', \{ className: 'note'[^\n]*\r?\n\s*h\('button', \{ className: 'dd-bt ghost', onClick: onClose \}, t\('mkCancel'\)\),/.test(src) &&
    src.includes("if (!sty) return box(h('div', { className: 'bd dd-stemp' }, emptyBox('empty-tokens', t('styleNone'), t('styleOne')))"))
  check('数据面板：删掉一项后找上一层用真的 \\u0001 拼路径；有列表时每行都留出「删掉」那一格',
    !src.includes(".join('\\\\u0001')") && src.includes("keys.slice(0, -1).join('\\u0001')") && /\.dd-mk\.arr>\.dd-mkr:not\(\.more,\.add\):not\(:has\(>\.del\)\)::after\{content:"";flex:0 0 24px\}/.test(src))
  check('CSS：外观 / 调样式里没改过的行不留空还原格；规矩输入框不横向溢出；阴影小样跟深浅色；字体名不被挤成一个字',
    src.includes('.ddp :is(.dd-look,.dd-stp) .dd-restore-slot:empty{display:none}') && /\.dd-rulesf textarea\{box-sizing:border-box;width:100%/.test(src) &&
    !/\.dd-tkr>\.shb\{[^}]*#ececef/.test(src) && /\.dd-tkr>\.shb>\.sh\{[^}]*background:var\(--dd-s1\)/.test(src) && /\.dd-tkr\.fnt>\.dd-setting-value\{[^}]*max-width:55%/.test(src))
  check('CSS：≤600 第三列按 nth-of-type 数、换行隔开；底部留够渐隐那 14px；版本卡一样高；跳过保存的提示有样式；窄栏底栏 480 就换行',
    src.includes('.ddp .dd-cols>.dd-col:nth-of-type(3){grid-column:1/-1}') && !src.includes('.dd-col:nth-child(3){grid-column:1/-1}') &&
    /\.ddp \.dd-cols\{flex:1;[^}]*padding:14px 16px 20px/.test(src) && /\.ddp \.dd-grps\{[^}]*padding:2px 10px 20px/.test(src) &&
    /\.bd\.dd-vrow\{display:flex;align-items:stretch/.test(src) && /\.dd-in>\*>\.fine\.warn\{[^}]*background:var\(--dd-warn-bg\)/.test(src) &&
    /@container \(max-width:480px\)\{\r?\n\s*\.ddp \.dd-sheet \.dd-sf:is\(:has\(>\.dd-steps\),:has\(>\.dd-bt~\.dd-bt~\.dd-bt\)\),\.ddp \.dd-stp>footer/.test(src))
}

// ── 导出、版本 ──
const { splitTitles, pickColors, hhmm } = mod._test
let sp = splitTitles(['登录 · 八克咖啡', '首页 · 八克咖啡', '商品详情 · 八克咖啡'])
check('合成大图：几屏标题的共同品牌拿出来当大标题', sp.brand === '八克咖啡' && sp.labels.join(',') === '登录,首页,商品详情', JSON.stringify(sp))
sp = splitTitles(['八克 | 登录', '八克 | 首页'])
check('合成大图：品牌在前面也认', sp.brand === '八克' && sp.labels.join(',') === '登录,首页')
sp = splitTitles(['登录', '首页'])
check('合成大图：没有共同部分 → 原样', sp.brand === '' && sp.labels.join(',') === '登录,首页')
{
  // 1.0.2 转成代码的步骤条：拿不准就第 1 步（和 1.0.1 一样）
  const { hoStepOf } = mod._test
  const im = { 'a.html': { pct: 3.2, when: 200 }, 'gone.html': { pct: 1, when: 300 } }
  const S = (ho, x = {}) => hoStepOf({ st: { ho, ...x }, root: '/d', impl: im, keys: ['a.html', 'b.html'], busy: !!x.turn })
  check('步骤条：交接包写好、那轮在跑 → 模型在做；在问用户问题 → 第 1 步', S({ root: '/d', at: 100, end: null }, { turn: true }) === 1 && S({ root: '/d', at: 100, end: null }, { turn: true, asking: true }) === 0 && S({ root: '/d', at: 100, end: null }) === 0)
  check('步骤条：交接那轮做完、有交接以后的比对 → 逐屏比；比对比交接早 / 只剩删掉的屏 → 第 1 步', S({ root: '/d', at: 100, end: 'completed' }) === 2 && S({ root: '/d', at: 250, end: 'completed' }) === 0 && hoStepOf({ st: { ho: { root: '/d', at: 100, end: 'completed' } }, root: '/d', impl: { 'gone.html': { pct: 1, when: 300 } }, keys: ['a.html'] }) === 0)
  check('步骤条：被停 / 出错 / 老版 DSH 没说怎么结束的（done）、没交接过（DSH 重启过）、换了设计目录 → 第 1 步', S({ root: '/d', at: 100, end: 'aborted' }) === 0 && S({ root: '/d', at: 100, end: 'done' }) === 0 && S({ root: '/d', at: 100, end: 'error' }) === 0 && S(null) === 0 && S({ root: '/other', at: 100, end: 'completed' }) === 0 && hoStepOf({ st: null }) === 0)
}
const pc = pickColors([
  { name: '--color-primary-ink', value: '#fff' },
  { name: '--color-primary', value: '#1f4d3a' },
  { name: '--color-text', value: '#222' },
  { name: '--color-bg', value: '#f7f2ea' },
  { name: '--space-4', value: '16px' },
])
check('合成大图：从设计变量取背景和主色（不拿 primary-ink 这类）', pc.bg === '#f7f2ea' && pc.accent === '#1f4d3a', JSON.stringify(pc))
check('合成大图：没有变量 → 空（用默认）', pickColors([]).bg === '' && pickColors(null).accent === '')
const today = new Date()
today.setHours(9, 5, 0, 0)
check('版本时间：今天只写时分', hhmm(today.getTime()) === '09:05')
check('版本时间：以前的带月日', /^\d+\/\d+ \d\d:\d\d$/.test(hhmm(Date.now() - 3 * 86400000)))

// ── 原型：跳转连线 ──
const { keyOfPath, flowsOf, flowLines, flowMarks } = mod._test
check('跳转路径 → 屏：本地文件', keyOfPath('/detail.html', true) === 'detail.html' && keyOfPath('/', true) === 'index.html' && keyOfPath('/shop/', true) === 'shop/index.html')
check('跳转路径 → 屏：旧版本的前缀去掉', keyOfPath('/__dsh_design__/v/3/login.html', true) === 'login.html')
check('跳转路径 → 屏：开发服务器是路由', keyOfPath('/cart', false) === '/cart')
const scr = [{ key: 'home.html' }, { key: 'detail.html' }, { key: 'cart.html' }]
const lk = {
  'home.html': [{ path: '/detail.html', x: 20, y: 300, w: 160, h: 200 }, { path: '/detail.html', x: 200, y: 300, w: 160, h: 200 }, { path: '/nope.html', x: 0, y: 0, w: 10, h: 10 }, { path: '/home.html', x: 0, y: 0, w: 9, h: 9 }],
  'detail.html': [{ path: '/home.html', x: 10, y: 50, w: 40, h: 40 }, { path: '/cart.html', x: 200, y: 780, w: 170, h: 48 }],
}
const fl = flowsOf(scr, (sc) => lk[sc.key], true)
check('连线：同一对只留一条（按钮都记着）、跳到不存在的屏 / 自己的不画', fl.length === 3 && fl.map((x) => x.from + '>' + x.to).join(',') === 'home.html>detail.html,detail.html>home.html,detail.html>cart.html' && fl[0].hots.length === 2, JSON.stringify(fl))
const pos = [{ x: 0, y: 0 }, { x: 600, y: 0 }, { x: 1200, y: 0 }]
const K3 = scr.map((x) => x.key)
const ln = flowLines(fl, K3, pos, 'app', [390, 844])
const fwd = ln.find((x) => x.from === 'home.html')
check('连线：挨着的一条直线，从离得近的那个按钮右边出发、落到目标屏左边', fwd.pts.length === 2 && fwd.sx === 11 + 360 && fwd.ex === 600 && fwd.ux === 1 && fwd.sy === 11 + 400 && fwd.ey === fwd.sy && fwd.hot.x === 11 + 200 && !/Q/.test(fwd.d), JSON.stringify(fwd))
const bk = ln.find((x) => x.to === 'home.html')
check('连线：往回的落到目标屏右边、箭头朝左', bk.ex === 412 && bk.ux === -1, JSON.stringify(bk))
const low = flowLines([{ from: 'home.html', to: 'detail.html', hots: [{ x: 0, y: 5000, w: 10, h: 10 }] }], ['home.html', 'detail.html'], pos, 'app', [390, 844])[0]
check('连线：按钮在屏幕外面（往下滚才看得到）→ 从屏幕底边出发、画虚线', low.off && !low.hot && low.sy === 11 + 844, JSON.stringify(low))
check('连线：位置缺了的屏不画', flowLines(fl, K3, [pos[0]], 'app', [390, 844]).length === 0)

// 拐点连成的线有没有穿过别的屏（含标题那一条）；出发那屏和目标屏不算
const sample = (pts) => pts.slice(1).flatMap((p, i) => Array.from({ length: 20 }, (_, k) => [pts[i][0] + (p[0] - pts[i][0]) * (k + 1) / 20, pts[i][1] + (p[1] - pts[i][1]) * (k + 1) / 20]))
const through = (pts, ps, skip, lift = 34) => ps.some((p, i) => !skip.includes(i) && sample(pts).some(([x, y]) => x > p.x && x < p.x + 412 && y > p.y - lift && y < p.y + 866))
const hv = (pts) => pts.slice(1).every((p, i) => Math.abs(p[0] - pts[i][0]) < 0.01 || Math.abs(p[1] - pts[i][1]) < 0.01)
const far = flowLines([{ from: 'cart.html', to: 'home.html', x: 10, y: 50, w: 40, h: 40 }, { from: 'home.html', to: 'cart.html', x: 300, y: 300, w: 60, h: 40 }], K3, pos, 'app', [390, 844], { lift: 34 })
check('连线：隔着一屏的走缝、横平竖直带圆角，不穿过中间那屏', far.length === 2 && far.every((x) => hv(x.pts) && !through(x.pts, pos, [0, 2]) && /Q/.test(x.d)), far.map((x) => JSON.stringify(x.pts)).join(' | '))
const g3 = [0, 1, 2, 3, 4, 5].map((i) => ({ x: (i % 3) * 520, y: Math.floor(i / 3) * 1000 }))
const k6 = ['a', 'b', 'c', 'd', 'e', 'f']
const skip6 = (x) => k6.map((k, i) => (k === x.from || k === x.to ? i : -1)).filter((i) => i >= 0)
const dn = [['b', 'c'], ['a', 'c'], ['c', 'b'], ['d', 'a'], ['f', 'a'], ['a', 'f'], ['e', 'b'], ['c', 'a'], ['c', 'd'], ['a', 'e']]
  .flatMap(([from, to], i) => flowLines([{ from, to, x: 10 + (i % 3) * 120, y: 200 + i * 50, w: 40, h: 40 }], k6, g3, 'app', [390, 844], { lift: 34, z: 0.4 }))
check('连线：换排 / 上下同一列 / 隔屏的都不穿过别的屏', dn.length === 10 && dn.every((x) => hv(x.pts) && !through(x.pts, g3, skip6(x))), dn.filter((x) => through(x.pts, g3, skip6(x))).map((x) => x.from + '>' + x.to + JSON.stringify(x.pts)).join(' | '))

// 选中一屏、它通往好几屏：各走各的道（不叠在一起）、互不交叉
const segsOf = (pts) => pts.slice(1).map((p, i) => [pts[i], p])
const crossN = (A, B) => {
  let n = 0
  for (const [a, b] of segsOf(A)) for (const [c, d] of segsOf(B)) {
    const av = Math.abs(a[0] - b[0]) < 0.01
    if (av === (Math.abs(c[0] - d[0]) < 0.01)) continue
    const [v0, v1, h0, h1] = av ? [a, b, c, d] : [c, d, a, b]
    if (h0[1] > Math.min(v0[1], v1[1]) + 0.01 && h0[1] < Math.max(v0[1], v1[1]) - 0.01 && v0[0] > Math.min(h0[0], h1[0]) + 0.01 && v0[0] < Math.max(h0[0], h1[0]) - 0.01) n++
  }
  return n
}
const lapN = (A, B) => {
  let n = 0
  for (const [a, b] of segsOf(A)) for (const [c, d] of segsOf(B)) {
    const v = Math.abs(a[0] - b[0]) < 0.01
    if (v !== (Math.abs(c[0] - d[0]) < 0.01)) continue
    const j = v ? 1 : 0
    if (Math.abs(a[1 - j] - c[1 - j]) > 0.01) continue
    n += Math.max(0, Math.min(Math.max(a[j], b[j]), Math.max(c[j], d[j])) - Math.max(Math.min(a[j], b[j]), Math.min(c[j], d[j])))
  }
  return n
}
const many = flowLines(['a', 'b', 'd', 'e', 'f'].map((to, i) => ({ from: 'c', to, x: 20, y: 120 + i * 110, w: 350, h: 60 })), k6, g3, 'app', [390, 844], { lift: 34, z: 0.35 })
let tangle = 0
for (let i = 0; i < many.length; i++) for (let j = i + 1; j < many.length; j++) tangle += crossN(many[i].pts, many[j].pts) + (lapN(many[i].pts, many[j].pts) > 1 ? 1 : 0)
const mix = flowLines([{ from: 'c', to: 'a', hots: [{ x: 284, y: 312, w: 47, h: 40 }] }, { from: 'c', to: 'b', hots: [{ x: 266, y: 70, w: 48, h: 40 }] }, { from: 'c', to: 'e', hots: [{ x: 21, y: 278, w: 53, h: 40 }] }], k6, g3, 'app', [390, 844], { lift: 34, z: 0.35 })
let mixN = 0
for (let i = 0; i < mix.length; i++) for (let j = i + 1; j < mix.length; j++) mixN += crossN(mix[i].pts, mix[j].pts)
check('连线：同走一道缝的几条排好里外，不交叉', mix.length === 3 && mixN === 0, mix.map((x) => x.to + JSON.stringify(x.pts)).join(' | '))
check('连线：一屏通往五屏，各走各的道、互不交叉、不穿过别的屏', many.length === 5 && tangle === 0 && many.every((x) => !through(x.pts, g3, skip6(x))), many.map((x) => x.to + JSON.stringify(x.pts)).join(' | '))

// 底栏 / 返回：好几屏同一个位置都跳同一屏 → 只描框不画线
const nav = (k) => [{ path: '/a.html', x: 10, y: 790, w: 74, h: 45 }, { path: '/c.html', x: 84, y: 790, w: 74, h: 45 }, { path: '/d.html', x: 158, y: 790, w: 74, h: 45 }, ...(k === 'a.html' ? [{ path: '/b.html', x: 120, y: 700, w: 150, h: 60 }] : [])]
const sc4 = ['a.html', 'b.html', 'c.html', 'd.html'].map((key) => ({ key }))
const nf = flowsOf(sc4, (sc) => nav(sc.key), true)
const fa = nf.filter((x) => x.from === 'a.html')
check('连线：每屏同一处都有的（底栏）认成导航', fa.find((x) => x.to === 'c.html').hots[0].nav === true && fa.find((x) => x.to === 'b.html').hots[0].nav === false && nf.filter((x) => x.from === 'b.html' && x.to === 'a.html')[0].hots[0].nav, JSON.stringify(nf))
const p4 = [0, 1, 2, 3].map((i) => ({ x: Math.floor(i / 2) * 520, y: (i % 2) * 1000 }))
const nl = flowLines(fa, sc4.map((x) => x.key), p4, 'app', [390, 844], { lift: 34, z: 0.4 })
const drawn = nl.filter((x) => !x.nav)
check('连线：导航只描框、真跳转才画线', nl.some((x) => x.nav && x.to === 'c.html' && x.hot && !x.d) && drawn.length === 1 && drawn[0].to === 'b.html', JSON.stringify(nl.map((x) => [x.to, !!x.nav])))
const navR = nl.filter((x) => x.nav).map((x) => x.hot)
const inS = drawn[0].pts.slice(0, 2)
check('连线：从按钮出来那一小段不压到底栏', !navR.some((r) => Math.min(inS[0][0], inS[1][0]) < r.x + r.w && Math.max(inS[0][0], inS[1][0]) > r.x && Math.min(inS[0][1], inS[1][1]) < r.y + r.h && Math.max(inS[0][1], inS[1][1]) > r.y), JSON.stringify(drawn[0].pts))
check('连线：导航按钮滚出去看不见 → 什么都不画', flowLines(nf.filter((x) => x.from === 'b.html'), sc4.map((x) => x.key), p4, 'app', [390, 300], { lift: 34 }).length === 0)

// 画出来：粗细跟着缩放走（屏幕上看着一样粗）
const mk = flowMarks(drawn.concat(nl.filter((x) => x.nav)), 0.5)
const tags = mk.map(([t, a]) => t + '.' + a.className)
check('连线：画出按钮框、衬底、线、箭头、起点圆点；导航是虚线框', ['rect.hot', 'path.halo', 'path.ln', 'path.hd', 'circle.dot', 'rect.hot nav'].every((t) => tags.includes(t)) && mk.find(([t]) => t === 'path')[1].strokeWidth === 11 && mk.find(([, a]) => a.className === 'ln')[1].strokeWidth === 3.5 && mk.find(([, a]) => a.className === 'hot nav')[1].strokeDasharray, tags.join(','))
check('连线：看不见的按钮那条是虚线', flowMarks([low], 1).find(([, a]) => a.className === 'ln off')[1].strokeDasharray)

// ── 多尺寸并排 ──
check('小程序：meta 认 miniprogram / 小程序，默认 375×812；外框是手机 + 胶囊，矮屏没灵动岛但胶囊还在', mod._test.parseMeta('miniprogram').kind === 'miniprogram' && mod._test.parseMeta('小程序').kind === 'miniprogram' && mod._test.sizeOf('', 'miniprogram').join('x') === '375x812' && mod._test.frameOf('miniprogram', 375, 812).island > 0 && mod._test.frameOf('miniprogram', 375, 812).capsule && mod._test.frameOf('miniprogram', 375, 667).island === 0 && mod._test.frameOf('miniprogram', 375, 667).capsule)
check('桌面软件：meta 认 desktop / 桌面软件 / windows，windows 记成 win、默认 Mac；1280×800，外框是带窗口按钮的窗口', mod._test.parseMeta('desktop').kind === 'desktop' && mod._test.parseMeta('desktop').os === '' && mod._test.parseMeta('desktop windows 1440x900').os === 'win' && mod._test.parseMeta('desktop windows 1440x900').size === '1440x900' && mod._test.parseMeta('windows').kind === 'desktop' && mod._test.parseMeta('桌面软件').kind === 'desktop' && mod._test.parseMeta('app').os === '' && mod._test.sizeOf('', 'desktop').join('x') === '1280x800' && mod._test.frameOf('desktop', 1280, 800).win && !mod._test.frameOf('desktop', 1280, 800).island && mod._test.frameOf('desktop', 1280, 800).pad === 0)
check('图表：meta 认 diagram / 思维导图 / mindmap，默认 1600×1000；外框是卡片；没写画幅、图比默认大就跟图走', mod._test.parseMeta('diagram 1400x1800').kind === 'diagram' && mod._test.parseMeta('diagram 1400x1800').size === '1400x1800' && mod._test.parseMeta('思维导图').kind === 'diagram' && mod._test.parseMeta('mindmap').kind === 'diagram' && mod._test.sizeOf('', 'diagram').join('x') === '1600x1000' && mod._test.frameOf('diagram', 1600, 1000).pad === 0 && !mod._test.frameOf('diagram', 1600, 1000).top && !mod._test.frameOf('diagram', 1600, 1000).win)
check('外框：标准手机有灵动岛，SE 那种矮屏没有', mod._test.frameOf('app', 393, 852).island > 0 && mod._test.frameOf('app', 375, 667).island === 0 && mod._test.frameOf('tablet', 744, 1133).pad === 14)
const { layoutRow } = mod._test
const row = layoutRow([[390, 844], [848, 1208], [1440, 934]], 700, 600)
check('多尺寸：一行排开、顶端对齐、互不重叠', row.pos.length === 3 && row.pos.every((p) => p.y === 0) && row.pos[1].x > 390 && row.pos[2].x > row.pos[1].x + 848, JSON.stringify(row.pos))
check('多尺寸：整块宽 = 最右一块的右边、高 = 最高的一块', row.bw === row.pos[2].x + 1440 && row.bh === 1208)
check('多尺寸：缩放放得进舞台', row.z > 0 && row.bw * row.z <= 700 && row.bh * row.z <= 600)

// ── 参考图取色 ──
const { paletteOf, formatRef } = mod._test
const px = (list) => {
  const out = []
  for (const [hex, n] of list) {
    const v = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
    for (let i = 0; i < n; i++) out.push(v[0], v[1], v[2], 255)
  }
  return new Uint8ClampedArray(out)
}
let pal = paletteOf(px([['#F4EDE4', 700], ['#F1E9DF', 60], ['#2B1D16', 160], ['#C9B8A6', 70], ['#E8572A', 10]]))
check('取色：占比最大的是底色，相近的并在一起', /^#F[34]E[89A-D]E[34]$/.test(pal.colors[0].hex) && Math.abs(pal.colors[0].share - 0.76) < 0.03 && pal.colors.length === 4, JSON.stringify(pal))
check('取色：少见但鲜艳的点缀色补上', pal.colors.some((c) => c.accent && c.hex === '#E8572A'), JSON.stringify(pal))
check('取色：整体偏浅', pal.light === true)
check('取色：深色图', paletteOf(px([['#101014', 900], ['#F5F5F5', 100]])).light === false)
check('取色：透明的不算、空图不炸', paletteOf(new Uint8ClampedArray([255, 0, 0, 0])).colors.length === 0)
const tz = (k, v = {}) => ({ refText: '〔参考图〕{path}（{w}×{h}，{tone}）\n主要颜色：{colors}\n{ask}\n', refLight: '整体偏浅', refDark: '整体偏深', refAccent: '（点缀）', refJoin: '、', refAsk: '改现在的', refAskNew: '新做', refAskDg: '照着画', refAskDgRe: '照着重画' }[k] || k).replace(/\{(\w+)\}/g, (_, x) => v[x])
const txt = formatRef(tz, { path: '/d/refs/a.png', w: 1280, h: 800, palette: { light: true, colors: [{ hex: '#F4EDE4', share: 0.7 }, { hex: '#E8572A', share: 0.004, accent: true }] }, hasDesign: true })
check('参考图文字：路径、尺寸、颜色、怎么用', txt === '〔参考图〕/d/refs/a.png（1280×800，整体偏浅）\n主要颜色：#F4EDE4 70%、#E8572A 1%（点缀）\n改现在的\n', JSON.stringify(txt))
{
  const p0 = { path: '/d/refs/a.png', w: 1279, h: 1554, palette: { light: true, colors: [] } }
  const ask = (o) => formatRef(tz, { ...p0, ...o }).split('\n')[2]
  check('参考图文字：图表照版式和画法画（新做 / 重画），别的类型照旧只照风格', ask({ kind: 'diagram', hasDesign: false }) === '照着画' && ask({ kind: 'diagram', hasDesign: true }) === '照着重画' && ask({ kind: 'web', hasDesign: true }) === '改现在的' && ask({ hasDesign: false }) === '新做', JSON.stringify([ask({ kind: 'diagram', hasDesign: false }), ask({ kind: 'diagram', hasDesign: true })]))
}

// ── check_design：体检结果交回给模型的那段字 ──
const { formatCheckTool } = mod._test
const tk = (k, v = {}) => ({ ckToolHead: '量了 {s} 屏，发现 {n} 个问题：', ckToolOk: '量了 {s} 屏（{labels}），没发现问题。', ckToolErr: '{label}：没量成（{msg}）', ckScreen: '{label}（{where}）', ckItem: '{i}. {type}：{where}{text} — {detail}', ckQuote: '「{text}」', ck_tap: '点击区太小', cd_tap: '{w}×{h}' }[k] ?? k).replace(/\{(\w+)\}/g, (_, x) => v[x] ?? '')
const ckSt = { target: { kind: 'file', file: '/d/home.html', root: '/d' } }
const ok = formatCheckTool(tk, [{ label: 'home', url: 'http://127.0.0.1:9/home.html', issues: [] }, { label: 'menu', url: 'http://127.0.0.1:9/menu.html', issues: [] }], ckSt)
check('check_design：没问题就一句话，带量了哪几屏', ok === '量了 2 屏（home / menu），没发现问题。', ok)
const bad = formatCheckTool(tk, [
  { label: 'home', url: 'http://127.0.0.1:9/home.html', issues: [{ type: 'tap', sel: 'button.go', text: '搜', w: 26, h: 26 }] },
  { label: 'cart', url: 'http://127.0.0.1:9/cart.html', issues: [], error: '页面没加载出来' },
], ckSt)
check('check_design：有问题按屏列出文件、选择器、数字', bad.startsWith('量了 2 屏，发现 1 个问题：') && bad.includes('home（文件：/d/home.html）') && bad.includes('1. 点击区太小：button.go「搜」 — 26×26'), bad)
check('check_design：没量成的屏也说一声', bad.includes('cart：没量成（页面没加载出来）'), bad)

// ── 同一屏的几个版本：画布上「就要这个」 ──
const { takesOf } = mod._test
const dirs = ['home-a.html', 'home-b.html', 'home-c.html', 'menu.html']
check('三个方向：选 B，其他两个是同组', JSON.stringify(takesOf(dirs, 'home-b.html')) === JSON.stringify({ stem: 'home', letter: 'b', others: ['home-a.html', 'home-c.html'] }), JSON.stringify(takesOf(dirs, 'home-b.html')))
check('不是版本的屏没有这个按钮', takesOf(dirs, 'menu.html') === null && takesOf(['menu-a.html', 'home.html'], 'menu-a.html') === null)
const takes = ['login.html', 'login-b.html', 'login-c.html']
check('「再出两版」：选新版，原版也挪走', JSON.stringify(takesOf(takes, 'login-c.html').others) === JSON.stringify(['login.html', 'login-b.html']) && takesOf(takes, 'login-c.html').stem === 'login')
check('「再出两版」：留原版', takesOf(takes, 'login.html').letter === '' && takesOf(takes, 'login.html').others.length === 2)
check('开发服务器的路由不算', takesOf(['/a', '/a-b'], '/a-b') === null)

// ── 调样式：面板上的数、交给模型的那段字 ──
const { pxOf, styleChanges, formatStyleAsk } = mod._test
const toks = [{ name: '--r-md', value: '12px' }, { name: '--fs-lg', value: '1.25rem' }]
check('调样式：px / rem / 设计变量都换成像素', pxOf('17px') === 17 && pxOf('var(--fs-lg)', toks) === 20 && pxOf(' var( --r-md ) ', toks) === 12 && pxOf('auto') === null && pxOf('var(--nope)', toks) === null)
const ts = (k, v = {}) => ({ styleArrow: '{prop} {from} → {to}', styleFont: '字号', stylePadY: '上下内边距', styleRadius: '圆角', styleJoin: '；',
  styleAskText: '〔调样式〕{name}（{sel}）：{list}。改进样式表。\n{where}\n' }[k] ?? k).replace(/\{(\w+)\}/g, (_, x) => v[x] ?? '')
const sty = { name: 'button.go', selector: 'main > button.go', url: 'http://127.0.0.1:9/home.html', base: { 'font-size': '15px', 'padding-top': '10px', 'padding-bottom': '10px', 'border-radius': '8px' },
  live: { 'font-size': '17px', 'padding-top': '14px', 'padding-bottom': '14px', 'border-radius': 'var(--r-md)' } }
check('调样式：改了的几项，上下内边距只说一次', JSON.stringify(styleChanges(ts, sty)) === JSON.stringify(['字号 15px → 17px', '上下内边距 10px → 14px', '圆角 8px → var(--r-md)']), JSON.stringify(styleChanges(ts, sty)))
const tsBg = (k, v) => ts(k === 'styleBg' ? '背景' : k === 'styleClear' ? '透明' : k, v)
check('调样式：没设背景（透明）说透明，不说成 #000000', JSON.stringify(styleChanges(tsBg, { base: { background: 'rgba(0, 0, 0, 0)' }, live: { background: 'var(--brand)' } })) === JSON.stringify(['背景 透明 → var(--brand)']),
  JSON.stringify(styleChanges(tsBg, { base: { background: 'rgba(0, 0, 0, 0)' }, live: { background: 'var(--brand)' } })))
{
  const { pageOf } = mod._test
  const sc = { key: 'a.html', url: 'http://127.0.0.1:9/a.html' }
  check('调样式 / 改字：预览里跳到 b.html 再改 → 写 b.html（不写原来那屏）', JSON.stringify(pageOf(sc, 'http://127.0.0.1:9/b.html#top')) === JSON.stringify({ key: 'b.html', url: 'http://127.0.0.1:9/b.html' }))
  check('调样式 / 改字：别的源、旧版本、不是 .html、没带地址 → 还是这一屏', ['http://evil.test/b.html', 'http://127.0.0.1:9/__dsh_design__/v/3/b.html', 'http://127.0.0.1:9/data.json', undefined].every((h) => pageOf(sc, h).key === 'a.html'))
  check('调样式 / 改字：中文文件名解码', pageOf(sc, 'http://127.0.0.1:9/%E8%AF%A6%E6%83%85.html').key === '详情.html')
}
const ask = formatStyleAsk(ts, sty, { target: { kind: 'file', file: '/d/home.html', root: '/d' } })
check('调样式：交给模型的字带元素、选择器、改动和文件', ask.startsWith('〔调样式〕button.go（main > button.go）：字号 15px → 17px；上下内边距 10px → 14px；圆角 8px → var(--r-md)。') && ask.includes('/d/home.html'), ask)
{
  const own = { sep:'、', ruleFrom: '- {props}：现在由 {sel} 决定（{at}）', ruleInline: '- {props}：现在写在元素的行内 style 上{over}', ruleOver: '，盖过了 {sel}（{at}）', ruleAt: '{file} 第 {line} 行',
    styleAskText: '〔调样式〕{name}（{sel}）：{list}。{rules}改进样式表。\n{where}\n' }
  const tr = (k, v = {}) => (k in own ? own[k].replace(/\{(\w+)\}/g, (_, x) => v[x] ?? '') : ts(k, v))
  const H = 'http://127.0.0.1:9/'
  const withRules = { ...sty, rules: {
    'font-size': { sel: '.btn', href: H + 'app.css', n: 0 }, 'padding-top': { sel: '.btn', href: H + 'app.css', n: 0 }, 'padding-bottom': { sel: '.btn', href: H + 'app.css', n: 0 },
    'border-radius': { inline: true, sel: 'main .go', href: H + 'home.html', n: 1 }, color: { sel: '.x', href: H + 'x.css', n: 0 },
  } }
  const located = new Map([[`${H}app.css|.btn|0`, { file: 'css/app.css', line: 42 }], [`${H}home.html|main .go|1`, null]])
  const a2 = formatStyleAsk(tr, withRules, { target: { kind: 'file', file: '/d/home.html', root: '/d' } }, located)
  check('调样式：同一条规则决定的几项合成一行，带文件和行号', a2.includes('\n- 字号、上下内边距：现在由 .btn 决定（css/app.css 第 42 行）'), a2)
  check('调样式：行内 style 盖过规则的说清楚；没找到行号只写文件名', a2.includes('- 圆角：现在写在元素的行内 style 上，盖过了 main .go（home.html）'), a2)
  check('调样式：没改的项（颜色）不列', !a2.includes('.x'), a2)
  check('调样式：没有规则信息时和以前一样', formatStyleAsk(tr, sty, {}).includes('var(--r-md)。改进样式表'), formatStyleAsk(tr, sty, {}))
}

// ── 导出全部屏（#29）：照服务端给的那份，挂着的屏用右侧栏自己的 ──
{
  const { everyOf } = mod._test
  const shown = [{ key: 'c.html', id: 'live-c' }, { key: 'old.html', id: 'live-old' }]
  const list = [{ key: 'a.html' }, { key: 'c.html' }, { key: 'new.html' }]
  const e = everyOf(shown, list)
  check('导出全部屏：照服务端的顺序；挂着的用右侧栏的、刚加的用服务端的、服务端没有的（删了）不要', e.map((x) => x.key).join() === 'a.html,c.html,new.html' && e[1].id === 'live-c', JSON.stringify(e))
  check('导出全部屏：服务端说没收起来的 → 就是显示的这些', everyOf(shown, []) === shown)
}

// ── 各屏一起改默认勾不勾（#28）：页面上同一种 + 服务端核对过各屏才勾 ──
{
  const { shareOn } = mod._test
  const rule = { sel: '.pill', href: 'http://127.0.0.1:1/app.css', n: 0, cls: 'pill', uni: true, sig: 'A|pill' }
  const sty = (extra) => ({ live: { background: '#fff' }, rules: { background: rule }, ...extra })
  check('各屏一起改：还没核对完 → 不勾', shareOn(sty({ shareSeen: {} })) === false && shareOn(sty({})) === false)
  check('各屏一起改：核对过各屏都同一种 → 勾；有不一样的 → 不勾', shareOn(sty({ shareSeen: { pill: true } })) === true && shareOn(sty({ shareSeen: { pill: false } })) === false)
  check('各屏一起改：页面上就不是同一种 → 不勾；用户自己点过的照用户的', shareOn({ ...sty({ shareSeen: { pill: true } }), rules: { background: { ...rule, uni: false } } }) === false && shareOn(sty({ shared: true })) === true && shareOn(sty({ shared: false, shareSeen: { pill: true } })) === false)
}

// ── 风格卡：配色都过对比度，交给模型的字带全套 ──
const { STYLES, formatStyle, accentUse } = mod._test
{
  const clientSrc = fs.readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8')
  const server = await import('../lib/styles.js')
  check('风格卡：服务端（pick_style）那份和右侧栏一字不差', JSON.stringify(server.STYLES) === JSON.stringify(STYLES))
  check('自动风格：服务端的题材规则和右侧栏一样', server.AUTO_STYLE.every(([k, re]) => clientSrc.includes(`['${k}', /${re.source}/`)) && [server.SAID_STYLE, server.NOT_STYLE_FENG, server.PROPOSAL, server.DIAGRAM_WORD].every((re) => clientSrc.includes(re.source)))
  check('自动风格：嵌入式屏幕换掉画不出来的卡，服务端和右侧栏一样', clientSrc.includes(`const EMBED_SWAP = { ${Object.entries(server.EMBED_SWAP).map(([k, v]) => `${k}: '${v}'`).join(', ')} }`)
    && server.autoStyle('智能家居中控屏：空调、灯光、窗帘', 'embedded') === null && server.autoStyle('智能家居中控屏：空调、灯光、窗帘', 'tablet').id === 'glass'
    && server.pickStyles('音乐播放器面板', 'embedded', 3).every((x) => !server.EMBED_SWAP[x.id]), clientSrc.match(/const EMBED_SWAP = .*/)?.[0])
  check('嵌入式 HMI 风格：服务端（pick_style）那份和右侧栏一字不差，题材规则也一样', JSON.stringify(server.EMBEDDED_STYLES) === JSON.stringify(mod._test.EMBEDDED_STYLES)
    && server.EMBED_TOPIC.every(([k, re]) => clientSrc.includes(`['${k}', /${re.source}/${re.flags}]`)) && server.EMBED_TOPIC.length === mod._test.EMBED_TOPIC.length
    && ['智能家居中控屏：空调、灯光、窗帘', '病房监护仪 心电 血氧', '咖啡机触控屏', '万用表 160x80', 'PLC 产线看板', ''].every((s) => server.embedStyles(s).map((x) => x.id).join() === mod._test.embedStyles(s).map((x) => x.id).join()))
  check('嵌入式 HMI 风格：不进 20 张（风格墙、全部风格、市场词表照旧），id 带 hmi- 前缀不和 20 张撞', server.STYLES.length === 20 && server.EMBEDDED_STYLES.length === 5 && server.EMBEDDED_STYLES.every((x) => /^hmi-[a-z]+$/.test(x.id) && !server.STYLES.some((s) => s.id === x.id)))
  check('自动风格：服务端的兜底和右侧栏一样', clientSrc.includes(`const AUTO_SPREAD = ${JSON.stringify(server.AUTO_SPREAD).replace(/"/g, "'").replace(/,/g, ', ')}`) && Object.entries(server.AUTO_BY_KIND).every(([k, v]) => new RegExp(`const AUTO_BY_KIND = \\{[^}]*\\b${k}: '${v}'`).test(clientSrc)))
  check('风格墙：嵌入式样张按真实画幅放进横屏框', clientSrc.includes("bigscreen: 's', embedded: 's'") && clientSrc.includes("case 'slides': case 'bigscreen': case 'embedded'") && clientSrc.includes('aspect-ratio:var(--ar,16/9)'))
}
{
  const { autoStyle, makeT, ZH } = mod._test
  const id = (text, kind) => (autoStyle(text, kind) || { id: null }).id
  check('自动风格：按题材挑卡', id('做一个城市民宿预订 App：首页推荐、房源详情、下单确认，三屏', 'app') === 'fresh' && id('奶茶店点单小程序：菜单、购物车、取餐码', 'miniprogram') === 'playful' && id('A landing page for an AI meeting-notes SaaS called Murmur', 'web') === 'tech' && id('A habit tracker app for runners: today, weekly stats, profile', 'app') === 'sport' && id('社区咖啡馆小程序', 'miniprogram') === 'retro',
    [id('做一个城市民宿预订 App', 'app'), id('奶茶店点单小程序', 'miniprogram'), id('SaaS', 'web'), id('runners', 'app'), id('社区咖啡馆小程序', 'miniprogram')].join())
  check('自动风格：瑜伽不配荧光绿，弦乐音乐节不配赛博，否定荧光后不再出运动 / 赛博', id('瑜伽老师预约课表小程序', 'miniprogram') === 'fresh' && id('安静的弦乐四重奏音乐节官网', 'web') === 'editorial' && !['sport', 'cyber'].includes(id('做个跑步应用，不要荧光色', 'app')) && !['sport', 'cyber'].includes(id('A running app, no neon colors', 'app')))
  check('自动风格：标点与空白归一化后兜底稳定，名片夹加句号不跳风格', id('做一款名片夹', 'app') === id('做一款名片夹。', 'app') && id('做一款名片夹', 'app') === id(' 做一款 名片夹 ！', 'app') && id('做一款名片夹', 'app') !== 'glass')
  check('自动风格：用户说了风格就不挑', id('周末城市音乐节海报，霓虹夜色风', 'poster') === null && id('健身 App，配色用蓝白', 'app') === null && id('跑步 App，赛博朋克', 'app') === null && id('A fitness app in a dark luxury style', 'app') === null)
  check('自动风格：像申报书那种图（图表或没选类型）首页不附卡，别的类型照挑', id('帮我画课题申报书的技术路线图，课题是《三环联动社区阅读推广模式研究》', 'diagram') === null && id('帮我画课题申报书的技术路线图，课题是《三环联动社区阅读推广模式研究》', '') === null && id('结题报告里的研究框架图', undefined) === null && id('A research proposal framework diagram', 'diagram') === null && id('做一张零基础学 Python 的思维导图', 'diagram') === 'tech' && id('社区读书会的海报', 'poster') === 'editorial' && id('课题申报管理系统后台', 'web') === 'tech' && id('课题组周会幻灯片', 'slides') !== null && id('课题组招新海报', 'poster') !== null,
    [id('帮我画课题申报书的技术路线图，课题是《三环联动社区阅读推广模式研究》', 'diagram'), id('帮我画课题申报书的技术路线图，课题是《三环联动社区阅读推广模式研究》', ''), id('结题报告里的研究框架图', undefined), id('A research proposal framework diagram', 'diagram'), id('做一张零基础学 Python 的思维导图', 'diagram'), id('社区读书会的海报', 'poster'), id('课题申报管理系统后台', 'web'), id('课题组周会幻灯片', 'slides'), id('课题组招新海报', 'poster')].join())
  check('自动风格：「风景」「通风」不算说了风格', id('风景摄影分享 App', 'app') !== null && id('新风系统控制面板', 'desktop') !== null)
  check('自动风格：审查 A 的误判都改了', id('A Black Friday sale landing page', 'web') === 'sale' && id('智能家居面板：支持照明、通风、安防', 'app') !== null && id('健身 App，风格你定', 'app') === null && id('跑步 App，用北欧风：首页、训练、我的', 'app') === null && id('北欧风的界面，做个记账 App', 'app') === null && id('I run a coffee shop', 'web') === 'retro' && id('waterpark tickets', 'web') !== 'tech' && id('A fitness app, any style', 'app') === null,
    [id('A Black Friday sale landing page', 'web'), id('智能家居面板：支持照明、通风、安防', 'app'), id('健身 App，风格你定', 'app'), id('跑步 App，用北欧风：首页、训练、我的', 'app'), id('北欧风的界面，做个记账 App', 'app'), id('I run a coffee shop', 'web'), id('waterpark tickets', 'web'), id('A fitness app, any style', 'app')].join())
  check('自动风格：审查 B 的误判都改了', id('健身 App，配色定为蓝白', 'app') === null && id('跑步 App，清新风：首页、训练、我的', 'app') === null && id('A theme park booking app', 'app') !== null && id('A color picker app', 'app') !== null && id('金融风控管理系统', 'web') === 'tech' && id('健身 App，风格：你定', 'app') === null && id('I run a coffee shop, watch our intro video', 'web') === 'retro' && id('新风系统控制面板', 'desktop') !== null,
    [id('健身 App，配色定为蓝白', 'app'), id('跑步 App，清新风：首页、训练、我的', 'app'), id('A theme park booking app', 'app'), id('A color picker app', 'app'), id('金融风控管理系统', 'web'), id('健身 App，风格：你定', 'app'), id('I run a coffee shop, watch our intro video', 'web')].join())
  { const t0 = Date.now(); autoStyle('健身 App，风格' + ' '.repeat(5000) + 'x', 'app'); autoStyle('配色' + '：'.repeat(3000) + ' '.repeat(3000), 'app'); autoStyle('风格' + ' '.repeat(40000) + 'x', 'app'); check('自动风格：长空白不卡（< 50ms）', Date.now() - t0 < 50, Date.now() - t0) }
  {
    const { recStyles } = mod._test
    const ids = (text, kind) => recStyles(text, kind).map((x) => x.id)
    const food = ids('巷口面馆 点单 购物车 订单', 'app')
    const run = ids('跑步打卡 今日 训练 我的', 'app')
    const none = ids('', 'slides')
    check('外观换风格的推荐：五张不重样；吃的先给暖调、复古，跑步先给运动，没认出按类型再按常用补满',
      [food, run, none].every((x) => x.length === 5 && new Set(x).size === 5) && food[0] === 'warm' && food.includes('retro') && run[0] === 'sport' && none[0] === 'swiss',
      [food, run, none].map((x) => x.join(' ')).join(' | '))
    const noNeon = ids('不要霓虹的跑步 App', 'app')
    check('外观换风格的推荐：尊重否定词（不要霓虹的跑步设计不再推荐 sport / cyber）',
      noNeon.length === 5 && !noNeon.includes('sport') && !noNeon.includes('cyber'), noNeon.join(' '))
    const emb = ids('病房监护仪 实时监护 报警限值', 'embedded')
    const embNone = ids('', 'embedded')
    check('外观换风格的推荐：嵌入式屏幕给五张 HMI 风格（对上题材的在前），不推白底网页卡',
      [emb, embNone].every((x) => x.length === 5 && new Set(x).size === 5 && x.every((id) => id.startsWith('hmi-'))) && emb[0] === 'hmi-medical' && embNone[0] === 'hmi-industrial',
      [emb, embNone].map((x) => x.join(' ')).join(' | '))
  }
  check('自动风格：兜底不给米色系的卡', ['做一张招聘海报|poster', '帮我做个记账 App|app', '做个工具网站|web', '会员月报邮件|email'].every((x) => { const [a, k] = x.split('|'); return !['warm', 'cream', 'japandi', 'ink', 'retro'].includes(id(a, k)) }))
  check('自动风格：嵌入式屏幕首页不附卡（显示「自动」，交给 pick_style 出 HMI 风格），不再塞白底 tech 网页卡', ['智能家居中控屏：空调、灯光、窗帘', '数控机床主轴监控', '病房监护仪', '一个设备的触控屏', 'A coffee machine touch panel'].every((s) => id(s, 'embedded') === null) && id('数控机床主轴监控', 'desktop') !== null)
  check('自动风格：没认出题材按类型给，App 不给米色系', id('一份 5 页的季度业务复盘幻灯片', 'slides') === 'swiss' && !['warm', 'cream', 'japandi', 'ink'].includes(id('帮我做个记账 App', 'app')) && id('', 'app') === null)
  const tz = makeT({ locale: { t: (k) => k } })
  const msg = formatStyle((k, v) => { let x = ZH[k] || k; for (const [a, b] of Object.entries(v || {})) x = x.split(`{${a}}`).join(b); return x }, STYLES.find((x) => x.id === 'sport'), false, true)
  check('自动风格：交给模型的字说明是自动挑的、可被用户的话覆盖', /〔风格〕运动能量/.test(msg) && /自动挑的/.test(msg) && /以那个为准/.test(msg), msg.slice(0, 200))
  void tz
}
const lum = (hex) => { const v = hex.slice(1).match(/../g).map((x) => parseInt(x, 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2] }
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05) }
const lowC = STYLES.flatMap((x) => [['text', x.c.text, x.c.bg], ['muted', x.c.muted, x.c.bg], ['muted', x.c.muted, x.c.surface], ['on', x.c.on, x.c.primary], ['link', x.c.link, x.c.bg], ['link', x.c.link, x.c.surface]]
  .filter(([, a, b]) => ratio(a, b) < 4.5).map(([k, a, b]) => `${x.id}.${k} ${ratio(a, b).toFixed(2)}`))
check('风格卡：二十种、不重名，正文 / 次要文字 / 主色按钮上的字 / 链接色都 ≥ 4.5:1', STYLES.length === 20 && new Set(STYLES.map((x) => x.id)).size === 20 && !lowC.length, lowC.join(', '))
// 点缀色怎么用由对比度定：说能写大字的 ≥ 3:1；只做色块的，色块上的正文色 ≥ 4.5:1
const accBad = STYLES.flatMap((x) => {
  const u = accentUse(x.c)
  if (u === 'accBig') return Math.min(ratio(x.c.accent, x.c.bg), ratio(x.c.accent, x.c.surface)) >= 3 ? [] : [`${x.id} 大字`]
  if (u === 'accBlock') return ratio(x.c.text, x.c.accent) >= 4.5 ? [] : [`${x.id} 色块上的字`]
  return u === 'accShape' ? [] : [`${x.id} ${u}`]
})
const uses = Object.fromEntries(['guochao', 'cute', 'retro', 'sale', 'fresh', 'soft', 'dark'].map((id) => [id, accentUse(STYLES.find((x) => x.id === id).c)]))
check('风格卡：点缀色按对比度说用法——国潮、可爱、复古、促销、清新只做色块，柔和立体只做图形，深色能写大字', !accBad.length && JSON.stringify(uses) === JSON.stringify({ guochao: 'accBlock', cute: 'accBlock', retro: 'accBlock', sale: 'accBlock', fresh: 'accBlock', soft: 'accShape', dark: 'accBig' }), accBad.join(', ') + ' ' + JSON.stringify(uses))
const tz3 = (k, v = {}) => ({ lang: 'zh', styleText: '{colors}', styleColors: '点缀 {accent}（{accUse}）', accBig: '图形、大字', accBlock: '只做色块；色块上的字用 {text}', accShape: '只做图形' }[k] ?? '').replace(/\{(\w+)\}/g, (_, x) => v[x] ?? '')
check('风格卡：交给模型的字里，可爱的点缀色写明只做色块、上面的字用正文色', formatStyle(tz3, STYLES.find((x) => x.id === 'cute'), false) === '点缀 #FFC93C（只做色块；色块上的字用 #3A2540）' && formatStyle(tz3, STYLES.find((x) => x.id === 'dark'), false).endsWith('（图形、大字）'), formatStyle(tz3, STYLES.find((x) => x.id === 'cute'), false))
const tz2 = (k, v = {}) => ({ lang: 'zh', styleText: '〔风格〕{name}——{desc}\n配色：{colors}\n字体：{fonts}\n形状：{shape}\n要点：{notes}\n{ask}', styleColors: '底色 {bg}，主色 {primary}{bgImage}', styleBgImage: '；叠 {v}',
  styleFonts: '标题 {head}；正文 {body}', styleShape: '圆角 {r}px；阴影 {s}', styleStart: '照这个风格来做：', styleRestyle: '把现在的设计换成这个风格。\n' }[k] ?? k).replace(/\{(\w+)\}/g, (_, x) => v[x] ?? '')
const warm = formatStyle(tz2, STYLES.find((x) => x.id === 'warm'), false)
check('风格卡：开局的字带名字、配色、字体、圆角、要点，最后让模型照着做', warm.startsWith('〔风格〕温暖手作——纸感底色') && warm.includes('底色 #F6EFE6，主色 #A9542A') && warm.includes('Songti SC') && warm.includes('圆角 16px') && warm.endsWith('照这个风格来做：'), warm)
check('风格卡：换风格的字 + 玻璃的底色光斑', formatStyle(tz2, STYLES.find((x) => x.id === 'glass'), true).includes('；叠 radial-gradient') && formatStyle(tz2, STYLES[0], true).endsWith('把现在的设计换成这个风格。\n'))
// 样板上的小标签照点缀色的用法上色：能写字就写点缀色，色块就配正文色，只做图形的换主色
const { styleLook } = mod._test
const chipBad = STYLES.flatMap((x) => {
  const k = styleLook(x).chip
  const fg = k.color
  const bg = k.background || x.c.surface
  // 描边的小标签写在卡片上（杂志风格的卡片是透明的，写在底色上），两种都量
  const r = k.background ? ratio(fg, bg) : Math.min(ratio(fg, x.c.surface), ratio(fg, x.c.bg))
  return r >= 4.5 ? [] : [`${x.id} ${r.toFixed(2)}`]
})
check('风格卡样板：小标签是小字，都 ≥ 4.5:1', !chipBad.length, chipBad.join(', '))
check('风格卡样板：招牌细节——粗野主义 3px 黑框、运动标题斜体、没写的用风格自己的阴影', styleLook(STYLES.find((x) => x.id === 'brutal')).card.border === '3px solid #000000' && styleLook(STYLES.find((x) => x.id === 'sport')).head.fontStyle === 'italic' && styleLook(STYLES.find((x) => x.id === 'warm')).card.boxShadow === STYLES.find((x) => x.id === 'warm').shadow)

// ── 插进输入框：前后怎么接，光标落在哪 ──
const { padInsert } = mod._test
const pk = '〔选中元素〕h1\n样式：…\n'
const pi = (...a) => JSON.stringify(padInsert(...a))
check('插入：空输入框，点选的字末尾留空行、光标退回空行上', pi(pk, '', '', 0, true) === JSON.stringify({ text: pk + '\n', back: 1 }), pi(pk, '', '', 0, true))
check('插入：前面有字不在行首 → 先换行', padInsert(pk, '这里改一下', '', 5, true).text === '\n' + pk + '\n')
check('插入：上一次插的停在空行上 → 不再换行、也不再多留空行', pi(pk, 'a\n', '\n', 2, true) === JSON.stringify({ text: pk, back: 0 }), pi(pk, 'a\n', '\n', 2, true))
check('插入：读不到输入框 → 照旧先换行', padInsert(pk, null, null, 3, true).text === '\n' + pk + '\n')
check('插入：「照这个风格来做：」不加空行，光标跟在后面', pi('照这个风格来做：', '', '', 0, true) === JSON.stringify({ text: '照这个风格来做：', back: 0 }))
check('插入：直接发的字不加空行', pi('〔选定方向〕…\n', '', '', 0, false) === JSON.stringify({ text: '〔选定方向〕…\n', back: 0 }))

// ── 点选标签（DSH 0.2.1 起：输入框里一个短标签，悬停看详情，发出去是整段） ──
const { pickInfo, pickLabel, pickRule } = mod._test
const src0 = sources[0]
check('标签：每种图标注册一个 @ 的来源，不出候选、不占菜单标题', sources.length === 14 && src0.name === 'dsh-design-studio' && sources.every((x) => x.name.startsWith('dsh-design-studio') && x.trigger === '@' && x.showGroupTitle === false) && new Set(sources.map((x) => x.name)).size === 14 && (await src0.candidates()).length === 0, sources.map((x) => x.name).join(','))
{
  // 标签用了没登记的图标，DSH 会把整条消息拦下（「打开现有项目」从 2.5.0 起一直发不出去）：按源码里实际用到的逐个核对，不写死个数
  const used = new Set([...src.matchAll(/\{ i: '([a-z-]+)'/g)].map((m) => m[1]))
  const have = new Set(sources.map((x) => x.name === 'dsh-design-studio' ? 'pick' : x.name.replace(/^dsh-design-studio-/, '')))
  check('标签：用到的每种图标都登记过来源，消息发得出去', used.size > 10 && [...used].every((i) => have.has(i)), [...used].filter((i) => !have.has(i)).join(' '))
}
check('点选标签：复制出来、发给模型都是整段，前后空一行', src0.codec.clipboardText('〔选中元素〕a') === '\n\n〔选中元素〕a\n\n' && (await src0.codec.serialize('〔选中元素〕a')) === '\n\n〔选中元素〕a\n\n')
check('点选标签：消息里的规则和标签都注册了', rules.length === 1 && rules[0].id === 'ddp-pick' && slots.some((s) => s.opts.name === 'conversation.user.text.node' && s.opts.key === 'ddp-pick'))
const PK = formatPick(el, fileSt).trim()
const inf = pickInfo(PK)
check('点选标签：读出元素名、字、大小、文件', inf.kind === 'el' && inf.name === el.name && inf.text && pickLabel(inf, (k) => k) === 'chipOne' && /^\d+×\d+$/.test(inf.size) && inf.file === 'index.html', JSON.stringify(inf))
const AREA = '〔选中区域〕页面上 (0, 0) 起 300×200 的一块\n文件：/a/b.html\n包含：\n- a.go「去点单」\n- h1'
const ai = pickInfo(AREA)
check('点选标签：区域写几个元素', ai.kind === 'area' && ai.n === 2 && ai.size === '300×200' && pickLabel(ai, (k, v) => k + (v ? v.n : '')) === 'pickElems2', JSON.stringify(ai))
const MSG = '改成绿色\n\n' + PK + '\n\n再大一点'
const nodes = []
for (let at = 0, n; (n = pickRule.match(MSG, at)); at = n.end) nodes.push(n)
const pkN = nodes.find((n) => n.id === 'ddp-pick')
check('点选标签：发出去的消息里整块认成一个标签，前后空行显示成空格', nodes.length === 3 && pkN && MSG.slice(pkN.start, pkN.end) === PK && nodes[0].data.display === ' ' && nodes[2].data.display === ' ' && nodes[0].end === pkN.start && nodes[2].start === pkN.end, JSON.stringify(nodes.map((n) => [n.id, n.start, n.end])))
check('点选标签：用户自己打的字不认', !pickRule.match('〔选中元素〕是什么意思？\n- 请解释格式', 0) && !pickRule.match('〔选中元素〕是什么意思？', 0) && !pickRule.match('〔选中元素〕是什么意思？\n位置：在工具栏里\n- 请解释格式', 0) && !pickRule.match('〔选中区域〕是啥\n文件：a.html', 0) && !pickRule.match('〔选中元素〕请解释这个格式\n位置：顶上\nHTML：一段代码\n样式：随便\n- 列表', 0) && !pickRule.match('随便说说', 0))
check('点选标签：页面地址带 ?参数 也读出文件名', pickInfo('〔选中元素〕a\n页面：http://localhost:3000/index.html?theme=dark#top\n位置：a').file === 'index.html')
const pill = slots.find((s) => s.opts.name === 'conversation.user.text.node').comp({ node: { data: { text: PK } } })
check('点选标签：消息里显示成标签（固定写「1 个元素」）', pill.props.className === 'ddp-pickpill' && /^(1 个元素|1 element)$/.test(text(pill)) && pill.props['data-i'] === 'pick', text(pill))

// ── 别的整段（标注、调样式、风格、体检…）也做成标签：中英文模板都认，消息里整段收成一个标签 ──
const { chipOf, makeT, ZH: LZ, EN: LE, RU: LR, formatCheck, formatTweaks, formatTpl, formatPrep } = mod._test
{
  // 设计类型：右侧栏那份和服务端（lib/kinds.js）一样，每个类型在各张表里都有（加类型漏一处直接红）
  const T = mod._test
  const kinds = await import('../lib/kinds.js')
  check('设计类型：右侧栏和服务端的类型、画幅、别名一样', JSON.stringify(T.KIND_LIST) === JSON.stringify(kinds.KINDS) && JSON.stringify(T.KIND_SIZE) === JSON.stringify(kinds.KIND_SIZE) && JSON.stringify(T.META_ALIAS) === JSON.stringify(kinds.META_ALIAS))
  // 改过名的命令：旧叫法在命令面板里照样搜得到（别名挂在现在的键上，键得都在）
  const oldMiss = Object.keys(T.KW_OLD).filter((k) => !(k in T.ZH) || !(k in T.EN))
  const oldHas = (w) => Object.values(T.KW_OLD).some((v) => v.split(' ').includes(w))
  check('命令面板：旧叫法（体检 / 外观 / 画笔 / 试用 / Play / 改字 / 调样式）还搜得到', !oldMiss.length && ['体检', '外观', '画笔', '试用', 'Play', '改字', '调样式', '公网链接', '和做出来的比'].every(oldHas), oldMiss.join())
  // 申报书、研究框架图按图种 id 跳过风格卡，不看翻译后的字（中英文界面一样）
  check('首页：哪种图跳过风格卡按 id 认（申报书、研究框架图）', T.DG_SUBS.filter((x) => x.prop).map((x) => x.id).join() === 'proposal,framework')
  const lack = T.KIND_LIST.flatMap((k) => [['KIND_KEY', T.KIND_KEY], ['FRAME', T.FRAME], ['SHOW_COLS', T.SHOW_COLS], ['图标', T.KIND_ICON]].filter(([, m]) => !m[k]).map(([n]) => `${n} 缺 ${k}`))
  if (T.ASK_KINDS.slice().sort().join() !== T.KIND_LIST.slice().sort().join()) lack.push('ASK_KINDS 和 KIND_LIST 不一样')
  for (const k of Object.keys(T.FIXED)) if (!T.KIND_LIST.includes(k)) lack.push('FIXED 里有不认识的 ' + k)
  const LZk = makeT({})
  for (const k of T.KIND_LIST) if (LZk(T.KIND_KEY[k]) === T.KIND_KEY[k]) lack.push('没有文案 ' + T.KIND_KEY[k])
  check('设计类型：每张表都有每个类型', !lack.length, lack.join('\n'))
  // 简历、单据证书、数据大屏（2.2）：新建时常用的 6 种不变，三个新类型排在邮件后面；画幅都是定的
  check('新类型：常用 6 种不变，新的排在邮件后面', T.ASK_KINDS.slice(0, 6).join() === 'app,miniprogram,web,poster,slides,diagram' && T.ASK_KINDS.slice(-4).join() === 'email,resume,document,bigscreen')
  check('新类型：默认画幅（A4 794×1123、1920×1080）、都没有「整页」', T.KIND_SIZE.resume.join('x') === '794x1123' && T.KIND_SIZE.document.join('x') === '794x1123' && T.KIND_SIZE.bigscreen.join('x') === '1920x1080' && ['resume', 'document', 'bigscreen'].every((k) => T.FIXED[k]) && T.PAPER.resume && T.PAPER.document && !T.PAPER.bigscreen)
  check('新类型：别名（简历 / 发票 / 证书 / 驾驶舱…）', ['cv', '简历', '履历'].every((x) => T.parseMeta(x).kind === 'resume') && ['invoice', 'receipt', 'quote', 'certificate', '发票', '收据', '报价单', '证书', '奖状', '合同', '名片', '单据'].every((x) => T.parseMeta(x).kind === 'document') && ['dataviz', '大屏', '数据大屏', '可视化大屏', '驾驶舱'].every((x) => T.parseMeta(x).kind === 'bigscreen') && T.parseMeta('证书 1123x794').size === '1123x794')
  check('新类型：画幅预设（单据有横版证书，大屏有 2K / 4K）', T.KIND_PRESETS.document.some(([w, h]) => w === 1123 && h === 794) && T.KIND_PRESETS.bigscreen.some(([w, h]) => w === 3840 && h === 2160) && T.pageSizes('document').grid.some(([w, h]) => w === 1123 && h === 794) && T.pageSizes('document').pick(794, 1123) === '' && T.pageSizes('bigscreen').pick(2560, 1440) === '2560x1440')
  check('画幅探测：横版证书（单屏、多屏）、大屏比默认大的都认，简历长成长页不算', T.autoSize([[1123, 794]], 'document') === '1123x794' && T.autoSize([null, [1123, 794], [1123, 794]], 'document') === '1123x794' && T.autoSize([[794, 1123]], 'resume') === '' && T.autoSize([[900, 1273]], 'resume') === '' && T.autoSize([[794, 1300]], 'document') === '' && T.autoSize([[1200, 850]], 'document') === '1123x794' && T.autoSize([[794, 3000]], 'resume') === '' && T.autoSize([[2560, 1440]], 'bigscreen') === '2560x1440' && T.autoSize([[1920, 3000]], 'bigscreen') === '')
  // 导出 PDF：只有网页、邮件按整页长图；简历、单据证书一屏一页（服务端按 A4 纸，见 test-doc）
  const longs = src.match(/const long = [^\n]*/g) || []
  check('导出 PDF：简历、单据证书不走长页', longs.length >= 2 && longs.every((x) => x.includes("(kind === 'web' || kind === 'email')") && !/resume|document|PAPER/.test(x)), longs.join('\n'))
  // 开源改写的模板（MIT 这类）：许可表和 policy.js 一样；「MIT（改写自 …）」
  const policy = await import('../lib/gallery/policy.js')
  const tz = makeT({})
  check('开源许可：右侧栏和 policy.js 一样', JSON.stringify(T.DERIVED_LIC) === JSON.stringify(policy.DERIVED_LICENSES))
  check('许可显示：网址去掉 https://、市场编号只留名字、太长截断、没出处只写许可', T.licFrom(tz, 'MIT', 'https://github.com/example/ui-kit') === 'MIT（改写自 github.com/example/ui-kit）' && T.licFrom(tz, 'ISC', 'ann__cafe@abc1234') === 'ISC（改写自 ann__cafe）' && T.licFrom(tz, 'MIT', 'https://x.example/' + 'a'.repeat(80)).endsWith('…）') && T.licFrom(tz, 'MIT', '') === 'MIT' && T.licFrom(tz, 'MIT', null) === 'MIT')
  const tplMit = formatTpl(tz, { title: { zh: '咖啡' }, dir: '/w/咖啡', screens: ['home.html'], license: 'MIT', derivedFrom: 'https://github.com/example/ui-kit' })
  check('〔模板〕标签：开源许可照原样写、提醒留着 ATTRIBUTION.md，不写成 CC0', tplMit.includes('MIT（改写自 github.com/example/ui-kit）') && tplMit.includes('ATTRIBUTION.md') && !tplMit.includes('CC0') && !/undefined|null/.test(tplMit), tplMit)
}
{
  const { pollGap, webFitOf } = mod._test
  check('问后台状态的间隔：在跑 0.7 秒、有设计或开着面板 1.5 秒、只挂着按钮 5 秒', pollGap({ state: { turn: 1 } }) === 700 && pollGap({ heavy: 1, state: {} }) === 1500 && pollGap({ state: { target: 'x' } }) === 1500 && pollGap({ state: { screens: [1] } }) === 1500 && pollGap({ state: { screens: [] } }) === 5000 && pollGap({}) === 5000)
  check('网页按画幅显示：切过听用户的，没切过看写没写画幅，别的类型不管', webFitOf('web', '', true) && !webFitOf('web', '', false) && webFitOf('web', 'fit', false) && !webFitOf('web', 'fill', true) && !webFitOf('app', 'fit', true))
}
{
  // 演示跳屏（makeDemoNav）：前进压栈、点回上一屏算返回、返回 / 从头来、页面自己改地址只改记下的那屏
  let d = { stack: [{ key: 'a.html', state: '' }], layers: [{ id: 1, key: 'a.html', state: '', dir: 0, shown: true }] }
  const seq = { current: 1 }
  const nav = mod._test.makeDemoNav({ setDemo: (f) => { d = typeof f === 'function' ? f(d) : f }, demoSeq: seq, fileTarget: true })
  const path = () => d.stack.map((x) => x.key + (x.state ? '?' + x.state : '')).join()
  nav.demoTo('b.html')
  const fwd = path() === 'a.html,b.html' && d.layers.length === 2 && d.layers[1].dir === 1 && d.layers[1].id === 2
  nav.demoShown(2)
  nav.demoTo('c.html'); nav.demoTo('b.html')
  const back = path() === 'a.html,b.html' && d.layers[1].dir === -1
  nav.demoBack()
  const back2 = path() === 'a.html' && d.layers[1].key === 'a.html'
  nav.demoTo('b.html'); nav.demoTo('c.html'); nav.demoRestart()
  const restart = path() === 'a.html' && d.layers[1].dir === -1
  const top = d.layers[d.layers.length - 1].id
  nav.demoHref(top, 'http://127.0.0.1:1/x.html')
  const href = d.stack[d.stack.length - 1].key === 'x.html' && d.layers[d.layers.length - 1].key === 'x.html'
  check('演示跳屏：前进、点回上一屏算返回、返回、从头来、页面自己跳了只改记下的那屏', fwd && back && back2 && restart && href, JSON.stringify(d))
  // 一页多状态（#30）：同一屏换个状态也算往前走一步；回到上一步那个状态算返回；data-back 按走过的路退，没得退才去写的地方
  d = { stack: [{ key: 'o.html', state: '' }], layers: [{ id: 50, key: 'o.html', state: '', dir: 0, shown: true }] }
  nav.demoGo('/o.html', 'paid')
  const stFwd = path() === 'o.html,o.html?paid' && d.layers[1].state === 'paid' && d.layers[1].dir === 1
  nav.demoGo('/o.html', '')
  const stBack = path() === 'o.html' && d.layers[1].dir === -1
  nav.demoGo('/o.html', 'paid'); nav.demoGo('/list.html', '')
  nav.demoGo('/home.html', '', true)
  const bk = path() === 'o.html,o.html?paid' && d.layers[1].key === 'o.html' && d.layers[1].state === 'paid' && d.layers[1].dir === -1
  d = { stack: [{ key: 'o.html', state: '' }], layers: [{ id: 60, key: 'o.html', state: '', dir: 0, shown: true }] }
  nav.demoGo('/home.html', '', true)
  const bkNone = path() === 'o.html,home.html'
  nav.demoGo('', '', true); nav.demoGo('', '', true)
  const bkEmpty = path() === 'o.html'
  nav.demoHref(d.layers[d.layers.length - 1].id, 'http://127.0.0.1:1/o.html?state=empty', 'default, empty')
  const hrefSt = d.stack[0].state === 'empty' && d.layers[d.layers.length - 1].state === 'empty'
  check('演示跳屏（#30）：换状态算一步、退回原状态算返回、data-back 按走过的路退 / 没得退去 href / 什么都没写不动、页面自己换状态记下', stFwd && stBack && bk && bkNone && bkEmpty && hrefSt, JSON.stringify({ stFwd, stBack, bk, bkNone, bkEmpty, hrefSt, d }))
  // 老页面自己拿 ?state= 当参数（没写 dsh-states）：页面自己跳了不记状态（不然地址一变又重载、别的参数丢了）；写了的默认状态记成默认
  d = { stack: [{ key: 'list.html', state: '' }], layers: [{ id: 70, key: 'list.html', state: '', dir: 0, shown: true }] }
  const was = d
  nav.demoHref(70, 'http://127.0.0.1:1/list.html?state=CA&page=2', '')
  const oldSame = d === was
  d = { stack: [{ key: 'o.html', state: 'paid' }], layers: [{ id: 71, key: 'o.html', state: 'paid', dir: 0, shown: true }] }
  nav.demoHref(71, 'http://127.0.0.1:1/o.html?state=default', 'default, paid')
  const defRec = d.stack[0].state === '' && d.layers[0].state === ''
  const was2 = d
  nav.demoHref(71, 'http://127.0.0.1:1/o.html?state=default', 'default, paid')
  const defSame = d === was2
  check('演示跳屏（#30）：老页面的 ?state= 不记、写了的默认状态记成默认', oldSame && defRec && defSame, JSON.stringify({ oldSame, defRec, defSame, d }))
  // 状态跟着模拟数据走的页（页面报的状态那段前面有「#mock」）：点名第一个状态要记下（不带 = 数据里那个，不一样）
  d = { stack: [{ key: 'o.html', state: '' }], layers: [{ id: 73, key: 'o.html', state: '', dir: 0, shown: true }] }
  nav.demoHref(73, 'http://127.0.0.1:1/o.html?state=default', '#mock\ndefault, paid')
  const folRec = d.stack[0].state === 'default' && d.layers[0].state === 'default'
  check('演示跳屏（#30）：状态跟着数据走的页，点名第一个状态记下来（不当成没写）', folRec, JSON.stringify(d))
  // 跨页链接带的 ?state= 那页没写（老设计）：页面报的还是这层载的地址 → 不改、不再载一遍
  d = { stack: [{ key: 'home.html', state: '' }, { key: 'result.html', state: 'success' }], layers: [{ id: 72, key: 'result.html', state: 'success', dir: 1, shown: true }] }
  const was3 = d
  nav.demoHref(72, 'http://127.0.0.1:1/result.html?state=success', '')
  const crossSame0 = d === was3
  nav.demoHref(72, 'http://127.0.0.1:1/result.html?state=fail', '')
  const crossSame = crossSame0 && d === was3
  // 链接带锚点：放在这一层的地址上，不算进走过的路
  d = { stack: [{ key: 'home.html', state: '' }], layers: [{ id: 73, key: 'home.html', state: '', dir: 0, shown: true }] }
  nav.demoGo('/o.html', 'paid', false, '#receipt')
  const hashLay = d.layers[1].hash === '#receipt' && d.stack[1].hash === undefined && path() === 'home.html,o.html?paid'
  nav.demoGo('/x.html', '', false, 'javascript:1')
  const hashBad = !d.layers[1].hash
  check('演示跳屏（#30）：跨页带的没写的状态不再载一遍；锚点只放在这一层地址上', crossSame && hashLay && hashBad, JSON.stringify({ crossSame, hashLay, hashBad, d }))
  // 回默认状态写 order.html 和 ?state=default 是一回事：都算退回上一步，返回的路一样
  const navD = mod._test.makeDemoNav({ setDemo: (f) => { d = typeof f === 'function' ? f(d) : f }, demoSeq: seq, fileTarget: true, defOf: (k) => (k === 'o.html' ? 'default' : '') })
  const trip = (back) => {
    d = { stack: [{ key: 'home.html', state: '' }, { key: 'o.html', state: '' }], layers: [{ id: 80, key: 'o.html', state: '', dir: 0, shown: true }] }
    navD.demoGo('/o.html', 'paid')
    navD.demoGo('/o.html', back)
    const a = path()
    navD.demoGo('', '', true)
    return a + ' | ' + path()
  }
  d = { stack: [{ key: 'o.html', state: '' }, { key: 'o.html', state: 'paid' }], layers: [{ id: 81, key: 'o.html', state: 'paid', dir: 1, shown: true }] }
  navD.demoGo('/o.html', 'default', false, '#receipt')
  const popHash = d.stack.length === 1 && d.layers[1].hash === '#receipt' && d.layers[1].dir === -1
  check('演示跳屏（#30）：点回上一步的链接带锚点（?state=default#receipt）→ 退回去也滚到锚点', popHash, JSON.stringify(d))
  const t1 = trip('')
  const t2 = trip('default')
  check('演示跳屏（#30）：order.html 和 ?state=default 回默认，返回的路一样', t1 === t2 && t1 === 'home.html,o.html | home.html', JSON.stringify({ t1, t2 }))
  // 单看换状态（#30）：顶栏记着的就是要的（去了别的页又回来，页面显示的不是顶栏那个）→ 重新载这屏；不然交给顶栏换。锚点 3 秒内带上一次
  {
    const plan = mod._test.stateGoPlan
    const hn = mod._test.withHashNext
    const O = 'http://127.0.0.1:5/o.html'
    const okPlan = plan(O + '?state=paid', { state: 'paid' }) === 'reload' && plan(O, { state: 'default', def: true }) === 'reload' &&
      plan(O + '?state=paid', { state: 'default', def: true }) === 'pick' && plan(O, { state: 'paid' }) === 'pick' && plan(O + '?state=paid', { state: 'empty' }) === 'pick'
    const okHash = hn(O + '?state=paid', { hash: '#receipt', at: 1000 }, 2000) === O + '?state=paid#receipt' && hn(O + '#a', { hash: '#b', at: 0 }, 10) === O + '#b' &&
      hn(O, { hash: '#x', at: 0 }, 5000) === O && hn(O, null, 0) === O
    check('单看换状态（#30）：顶栏就是要的那个 → 重载这屏；锚点带上一次、过时不带', okPlan && okHash, JSON.stringify({ okPlan, okHash }))
  }
  // 状态写法：名字只认英文数字，能带中文名，重复的、超过 8 个的不要，不到两个当没写
  const ps = mod._test.parseStates
  const a1 = ps('default:有数据, empty：空列表；paid=已付款,bad name,empty:又一个')
  check('状态写法（#30）：默认在前、中文名、全角标点、重复和不认的名字跳过', JSON.stringify(a1) === JSON.stringify([{ name: 'default', label: '有数据' }, { name: 'empty', label: '空列表' }, { name: 'paid', label: '已付款' }]), JSON.stringify(a1))
  check('状态写法（#30）：只有一个当没写；最多 8 个', ps('only').length === 0 && ps('a,b,c,d,e,f,g,h,i,j').length === 8 && ps('').length === 0)
  const ws = mod._test.withState
  check('状态写法（#30）：地址换状态 / 回默认', ws('http://127.0.0.1:5/o.html', 'paid') === 'http://127.0.0.1:5/o.html?state=paid' && ws('http://127.0.0.1:5/o.html?state=paid', '') === 'http://127.0.0.1:5/o.html' && ws('http://127.0.0.1:5/o.html', 'x y') === 'http://127.0.0.1:5/o.html')
  // 浏览器里那份和服务端 states.js 一模一样
  const sv = await import('../lib/states.js')
  const cases = ['default:有数据, empty：空列表；paid=已付款', 'a', 'x,y,z', ' a : 甲 , b ', 'a,b,c,d,e,f,g,h,i,j', 'a:' + '长'.repeat(40) + ',b']
  check('状态写法（#30）：client.js 和 states.js 解析得一样', cases.every((c) => JSON.stringify(ps(c)) === JSON.stringify(sv.parseStates(c))))
  // 导出「每个状态各出一张」：标题里屏名后面带状态，产品名还在原处；写了状态的屏展开成每个状态一行，旧版本不展开
  const stt = mod._test.stateTitle
  check('导出（#30）：状态标题插在屏名后面（· ｜ — 分隔的产品名不动），英文状态名用半角括号', stt('订单 · 梅林练', '已付款') === '订单（已付款） · 梅林练' && stt('Order | Gym', 'Paid') === 'Order (Paid) | Gym' && stt('订单', '空') === '订单（空）' && stt('A - B', 'x') === 'A (x) - B', JSON.stringify([stt('订单 · 梅林练', '已付款'), stt('Order | Gym', 'Paid'), stt('A - B', 'x')]))
  const bys = mod._test.byStates
  const sf = (k) => (k === 'o.html' ? ps('default:待付款,paid:已付款') : [])
  const ex = bys([{ key: 'h.html', url: 'http://127.0.0.1:5/h.html' }, { key: 'o.html', url: 'http://127.0.0.1:5/o.html' }, { key: 'o.html', url: 'http://127.0.0.1:5/v/2/o.html', v: 2 }], sf)
  check('导出（#30）：写了状态的屏每个状态一行（默认那行地址也写明状态，key 不变），没写的、旧版本照原样', ex.length === 4 && ex[1].xs === 'default' && ex[1].xsFirst && ex[1].url === 'http://127.0.0.1:5/o.html?state=default' && ex[1].key === 'o.html' && ex[2].xs === 'paid' && ex[2].url === 'http://127.0.0.1:5/o.html?state=paid' && !ex[0].xs && !ex[3].xs, JSON.stringify(ex))
}
const tZ = makeT({})
const tE = makeT({ locale: { bind: () => (k) => LE[k] } })
const tR = makeT({ locale: { bind: () => (k) => LR[k] } })
check('翻译：填进去的内容里有「{notes}」也原样保留', tZ('mkAsk', { path: '/d/project-{notes}/refs/m.png', where: 'home', notes: '' }).startsWith('〔标注〕/d/project-{notes}/refs/m.png\n这是'))
check('中文 / 英文翻译都拿得到', tZ('chipMark') === '标注图' && tE('chipMark') === 'Annotation' && LZ.chipOne === '1 个元素')
{
  // 两套文案一个不少，占位符也对得上（漏一边或写错 {名字} 时界面上会露出键名 / 花括号）
  const holes = (v) => {
    const names = new Set()
    for (const m of String(v).matchAll(/\{(\w+)(?:\|[^{}]*\|[^{}]*)?\}/g)) names.add(m[1])
    return [...names].sort().join(',')
  }
  const zk = Object.keys(LZ).filter((k) => typeof LZ[k] === 'string')
  const ek = Object.keys(LE).filter((k) => typeof LE[k] === 'string')
  const rk = Object.keys(LR).filter((k) => typeof LR[k] === 'string')
  const miss = [
    ...zk.filter((k) => !(k in LE)).map((k) => 'EN 缺 ' + k),
    ...ek.filter((k) => !(k in LZ)).map((k) => 'ZH 缺 ' + k),
    ...ek.filter((k) => !(k in LR)).map((k) => 'RU 缺 ' + k),
    ...rk.filter((k) => !(k in LE)).map((k) => 'EN 缺 RU ' + k),
  ]
  const diff = new Set(['vMore']) // 故意不同：中文「等 {n} 个」、英文「and {rest} more」，调用时两个都给
  const bad = zk.filter((k) => k in LE && !diff.has(k) && holes(LZ[k]) !== holes(LE[k])).map((k) => `${k}: ${holes(LZ[k])} ≠ ${holes(LE[k])}`)
  const badRu = rk.filter((k) => k in LE && !diff.has(k) && holes(LR[k]) !== holes(LE[k])).map((k) => `RU ${k}: ${holes(LR[k])} ≠ ${holes(LE[k])}`)
  check('中文 / 英文 / 俄文文案：键一个不少、占位符一致', !miss.length && !bad.length && !badRu.length, [...miss, ...bad, ...badRu].slice(0, 10).join('\n'))
}
{
  // 每条文案都有人用（删功能时顺手删文案，别攒一堆没人用的）；拼出来的键按前缀放过
  const libSrc = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? libSrc(new URL(f.name + '/', d)) : /\.m?js$/.test(f.name) ? [fs.readFileSync(new URL(f.name, d), 'utf8')] : []))
  const lf = src.replace(/\r\n/g, '\n') // Windows 拉下来是 CRLF
  const zs = lf.indexOf('const ZH = {'), es = lf.indexOf('const EN = {'), ee = lf.indexOf('\n    }\n', es)
  const rs = lf.indexOf('const RU = {'), re = lf.indexOf('\n    }\n', rs)
  const rest = [lf.slice(0, zs), lf.slice(ee, rs), lf.slice(re), ...libSrc(new URL('../lib/', import.meta.url)).filter((x) => x !== src)].join('\n')
  const DYN = /^(ck|cd|ckOs|ckZone|ckEdge|ckWhen|ckWhat|ckFx|mkHow|anT|el|tkn|mkErr|zipWhy|pkNote|shGhErr|shSubErr)_|^styleW\d+$/
  const unused = Object.keys(LZ).filter((k) => typeof LZ[k] === 'string' && !DYN.test(k) && !new RegExp(`\\b${k}\\b`).test(rest))
  check('文案：每个键都有人用', !unused.length, unused.join(' '))
  // 同一套文案里一个键写了两次：后面那条悄悄盖掉前面的（#30 的「并排看全部状态」被风格卡的「全部」盖过）
  const dup = [[zs, es], [es, ee], [rs, re]].flatMap(([a, b]) => {
    const seen = new Set()
    return [...lf.slice(a, b).matchAll(/^ {6}([A-Za-z0-9_]+):/gm)].map((m) => m[1]).filter((k) => (seen.has(k) ? true : (seen.add(k), false)))
  })
  check('文案：同一套里没有重复的键', !dup.length, dup.join(' '))
}
const W = '文件：/d/home.html'
check('微调选项被模型移除后，仍可把草稿值加入对话', formatTweaks(tZ, [], { oldGap: 24 }).includes('oldGap → 24'))
const issue = { type: 'contrast', sel: 'p.tip', text: '小字', fg: '#cccccc', bg: '#ffffff', ratio: 1.6, size: 12 }
for (const [tt, lang] of [[tZ, '中文'], [tE, '英文'], [tR, 'Русский']]) {
  const cases = [
    ['mark', 'chipMark', tt('mkAsk', { path: '/d/refs/markup-home.png', where: 'home · menu', notes: tt('mkNotes', { notes: '「这里改大」' }) })],
    ['mark', 'chipMark', tt('mkAsk', { path: '/d/refs/markup-home.png', where: 'home', notes: '' })],
    ['text', 'chipText', tt('textAsk', { before: '去点单', after: '马上点（快）', where: W })],
    ['style', 'chipStyle', formatStyleAsk(tt, sty, { target: { kind: 'file', file: '/d/home.html', root: '/d' } })],
    ['layers', 'chipVariant', tt('variantText', { name: '首页', b: 'home', where: W })],
    ['layers', 'chipDir', tt('pickText', { name: '首页 B', where: W, others: 'home.html、home-c.html', base: 'home' })],
    ['layers', 'chipDir', tt('pickKeep', { name: '首页', where: W, others: 'home-b.html' })],
    ['check', 'chipCheck', formatCheck(tt, [{ label: '首页', url: 'http://127.0.0.1:9/home.html', issues: [issue, { ...issue, sel: 'h1' }] }, { label: '菜单', url: 'http://127.0.0.1:9/menu.html', issues: [issue] }], fileSt)],
    ['code', 'chipCode', tt('hoText', { fw: 'React + Vite', dest: '/d/app', scope: tt('lang') === 'zh' ? '全部屏' : tt('lang') === 'ru' ? 'Все экраны' : 'All screens', key: 'react', only: '', check: tt('hoCheck') })],
    ['code', 'chipCode', tt('hoText', { fw: tt('hoFlutter'), dest: '/d/fl', scope: tt('lang') === 'zh' ? '全部屏' : tt('lang') === 'ru' ? 'Все экраны' : 'All screens', key: 'flutter', only: '', check: tt('hoCheckFlutter') })],
    ['folder', 'chipEditProj', tt('projEditText', { dir: '/d/my-react-app', fw: 'React + Vite' })],
    ['folder', 'chipEditProj', tt('projWeappText', { dir: '/d/my-weapp', fw: tt('hoWeapp') })],
    ['folder', 'chipEditProj', tt('projEmbedText', { dir: '/d/my-lvgl', fw: tt('hoLvgl') })],
    ['folder', 'chipEditProj', tt('projFlutterText', { dir: '/d/my-flutter', fw: tt('hoFlutter') })],
    ['folder', 'chipEditProj', tt('projNativeText', { dir: '/d/my-rn', fw: 'React Native' })],
    ['folder', 'chipEditProj', tt('projServerText', { dir: '/d/my-spring', fw: 'Spring Boot + Thymeleaf' })],
    ['image', 'chipRef', formatRef(tt, { path: '/d/refs/a.png', w: 1280, h: 800, palette: { light: true, colors: [{ hex: '#F4EDE4', share: 0.7 }, { hex: '#E8572A', share: 0.004, accent: true }] }, hasDesign: true })],
    ['image', 'chipRef', formatRef(tt, { path: '/d/refs/a.png', w: 1280, h: 800, palette: { light: false, colors: [] }, hasDesign: false })],
    ['image', 'chipRef', formatRef(tt, { path: '/d/refs/a.png', w: 1279, h: 1554, palette: { light: true, colors: [{ hex: '#7C5CC4', share: 0.3 }] }, hasDesign: false, kind: 'diagram' })],
    ['image', 'chipRef', formatRef(tt, { path: '/d/refs/a.png', w: 1279, h: 1554, palette: { light: true, colors: [] }, hasDesign: true, kind: 'diagram' })],
    ['style', 'chipTweak', formatTweaks(tt, [{ id: 'gap', label: '留白', value: 16, var: '--gap', unit: 'px', type: 'range', min: 0, max: 40 }], { gap: 24 })],
    ['style', 'chipTwMake', tt('twMakeText') + '\n'],
    ['style', 'chipTwFix', tt('twFixText', { errs: 'gap 没有 var；radius 超出范围' }) + '\n'],
    ['look', 'chipSysEx', tt('sysExtractText', { src: 'https://example.com' }) + '\n'],
    ['look', 'chipSysNew', tt('sysNewText', { name: 'Acme', dir: '/Users/me/品牌 (2026)/acme' }) + '\n'],
    ['look', 'chipSysAp', tt('sysApplyText', { name: 'Acme', dir: '/Users/me/.dsh/design-systems/acme' }) + '\n'],
    ['look', 'chipLook', formatStyle(tt, STYLES.find((x) => x.id === 'warm'), false)],
    ['look', 'chipLook', formatStyle(tt, STYLES.find((x) => x.id === 'glass'), true)],
    ['look', 'chipLook', formatStyle(tt, STYLES.find((x) => x.id === 'warm'), false, true)],
    // 改名前（「品牌设计系统」）自动挑风格卡的旧消息：照样认成风格标签
    ['look', 'chipLook', formatStyle(tt, STYLES.find((x) => x.id === 'warm'), false, true).replace(tt('styleAuto'), tt('styleAutoOld'))],
    ['look', '--brand', formatToken({ name: '--brand', value: '#c2410c', href: 'http://127.0.0.1:9/tokens.css' }, fileSt)],
    ['look', 'chipTokens', tt('tokensAskText') + '\n'],
    ['look', 'chipTryFix', tt('tryFixText', { name: '温暖手作', n: 12, files: 'home.html（8）、app.css（4）', dark: tt('tryFixDark') }) + '\n'],
    ['look', 'chipTryFix', tt('tryFixText', { name: 'Warm craft', n: 3, files: 'home.html (3)', dark: '' }) + '\n'],
    ['layers', 'chipComp', tt('compUseText', { name: 'activity-card', usage: mod._test.compUsage({ name: 'activity-card', params: [{ name: 'title', def: '周末 "徒步"' }, { name: 'tag', def: null }], slot: true }) }) + '\n'],
    ['layers', 'chipComp', tt('compUseText', { name: 'tab-bar', usage: '<c-tab-bar />' }) + '\n'],
    ['layers', 'chipCompMake', tt('compMakeText') + '\n'],
    ['template', 'chipTpl', formatTpl(tt, { title: { zh: '温暖手作', en: 'Warm craft' }, dir: '/Users/me/项目 (新)/warm', screens: ['home.html', 'menu.html', 'cart.html'], license: 'CC0-1.0' })],
    ['share', 'chipPrep', formatPrep(tt, [{ msg: '「home.html」第 3 行有脚本' }, { msg: '「home.html」第 9 行连了外网\n（fonts.googleapis.com）' }, { code: 'phone' }])],
  ]
  const bad = []
  for (const [i, key, raw] of cases) {
    const body = raw.trim()
    const c = chipOf(body, tt)
    const want = key.startsWith('--') ? key : tt(key, { n: 3, name: tt('lang') === 'zh' ? '温暖手作' : 'Warm craft' })
    if (!c || c.i !== i || (key !== 'chipLook' && c.label !== want) || !c.items().filter(Boolean).length) { bad.push(`${key}: ${c ? c.i + ' ' + c.label : '认不出'}`); continue }
    // 消息里：前后是用户的话（中间空一行），标签正好是这一整段
    const msg = '先说一句\n\n' + body + '\n\n再补一句'
    const ns = []
    for (let at = 0, n; (n = pickRule.match(msg, at)); at = n.end) ns.push(n)
    const chip = ns.find((n) => n.id === 'ddp-pick')
    if (ns.length !== 3 || !chip || msg.slice(chip.start, chip.end) !== body) bad.push(`${key}: 消息里 ${JSON.stringify(ns.map((n) => [n.id, msg.slice(n.start, n.end).slice(0, 20)]))}`)
    // 旧版插成字、用户的话紧跟着（下一行 / 同一行）：没有空行分开就不认，照原样显示，用户的话不会被藏进标签
    for (const tail of ['\n改大一点', '改大一点', '\n- 不要改导航栏', '只改 home.html', '，按钮改成「立即购买」', '（不要改导航栏）', '\n文件：/d/menu.html']) {
      const r = mod._test.chipRanges(body + tail)
      if (r.length) bad.push(`${key}: 旧格式 ${JSON.stringify(tail)} ${JSON.stringify(r)}`)
      if (chipOf(body + tail, tt)) bad.push(`${key}: 后面多了字也认`)
    }
  }
  check(`标签（${lang}）：标注、改字、调样式、再出两版、选定方向、体检、转成代码、参考图、滑块、设计系统、风格、设计变量都认成标签，消息里整段收起`, !bad.length, bad.join(' | '))
}
// 组件库「放进对话」：纯 CSS / 要脚本（多一句）、Windows 路径，都认成一个「动效」标签，前后用户的话不被吞
for (const tt of [tZ, tE, tR]) {
  const bad = []
  for (const c of [
    { id: 'like-jelly', zh: '果冻点赞', en: 'Jelly Like', cat: 'button', desc: '按下压扁，松手弹回，爱心炸开一圈', needs: 'css', prompt: '一颗 56px 的心形按钮：按下 scale(.86)，松手用弹簧曲线回到 1。', file: '/Users/me/.dsh/plugins/node_modules/@orderg-x/dsh-design-studio/assets/motion/like-jelly.html' },
    { id: 'dock-magnify', zh: '放大坞', en: 'Magnify Dock', cat: 'nav', desc: '鼠标划过，图标按距离放大\n（弹簧）', needs: 'js', prompt: '一排 40px 图标，\n鼠标距离 140px 内按余弦放大到 1.6 倍。', file: 'C:\\Users\\me\\AppData\\dsh\\assets\\motion\\dock-magnify.html' },
  ]) {
    const body = mod._test.motionText(tt, c).trim()
    const ch = chipOf(body, tt)
    if (!ch || ch.i !== 'motion' || !ch.label.includes(tt('lang') === 'zh' ? c.zh : c.en)) { bad.push(`${c.id}: ${ch ? ch.i + ' ' + ch.label : '认不出'}`); continue }
    if (c.needs === 'js' ? !body.includes(tt('mtJs').trim()) : body.includes(tt('mtJs').trim())) bad.push(`${c.id}: 脚本那句不对`)
    if (body.split('\n').length !== (c.needs === 'js' ? 5 : 4)) bad.push(`${c.id}: 换行没收成一行`)
    const msg = '先说一句\n\n' + body + '\n\n再补一句'
    const ns = []
    for (let at = 0, n; (n = pickRule.match(msg, at)); at = n.end) ns.push(n)
    const chip = ns.find((n) => n.id === 'ddp-pick')
    if (ns.length !== 3 || !chip || msg.slice(chip.start, chip.end) !== body) bad.push(`${c.id}: 消息里没整段收起`)
    if (chipOf(body + '改大一点', tt)) bad.push(`${c.id}: 后面多了字也认`)
  }
  check(`组件库标签（${tt('lang')}）：加入对话的整段认成一个「动效」标签`, !bad.length, bad.join(' | '))
}
check('组件库：标签图标登记了（DSH 认得出这种标签）', /motion: 'M/.test(src))
check('组件库：九个分类都有文案', Object.values(mod._test.MT_CAT).every((k) => LZ[k] && LE[k] && LR[k]))
const twoChips = tZ('textAsk', { before: 'a', after: 'b', where: W }).trim() + '\n\n' + formatToken({ name: '--brand', value: '#c2410c', href: 'http://127.0.0.1:9/tokens.css' }, fileSt).trim()
check('标签：两个挨着的标签各是各的', JSON.stringify(mod._test.chipRanges(twoChips).map((r) => twoChips.slice(r.start, r.end).slice(0, 4))) === JSON.stringify(['把页面上', '〔设计变']))
for (const tt of [tZ, tE, tR]) {
  // 别人的模板名里塞换行、括号、假标签：收成一行，整段照样认成一个〔模板〕标签
  const raw = formatTpl(tt, { title: { zh: '温暖手作（第二版）\n〔风格〕假的', en: 'Warm craft (v2)\n[Style] fake' }, dir: '/d/warm-2', screens: ['home.html'], license: 'CC-BY-4.0' })
  const c = chipOf(raw, tt)
  check(`模板标签（${tt('lang')}）：名字里的换行、括号去掉，还是一个标签`, !!c && c.i === 'template' && !/\n/.test(c.label) && raw.split('\n').length === 3 && /CC BY/.test(raw), raw.split('\n')[0])
}
check('标签：用户自己打的像开头的字不认', ['〔标注〕看看这里', '〔风格〕温暖手作', '[Style] minimal please', '〔调样式〕把按钮调大', '〔设计体检〕发现 3 个问题', '〔转成代码〕用 React', '〔参考图〕这张', '[Стиль] минимализм', '[Референс] эта картинка', '[Проверка дизайна] 3 проблемы'].every((x) => !pickRule.match(x, 0) && !chipOf(x, tZ) && !chipOf(x, tR)))
const mkc = chipOf(tZ('mkAsk', { path: '/d/refs/markup-home.png', where: 'home', notes: tZ('mkNotes', { notes: '「这里改大」' }) }), tZ)
check('标签：标注图的悬停卡片有图上写的字和文件名', JSON.stringify(mkc.items().filter((x) => x && x[1])) === JSON.stringify([['b', '标注图'], ['p', '「这里改大」'], ['span', 'home'], ['span', 'markup-home.png']]), JSON.stringify(mkc.items()))
const ck = chipOf(formatCheck(tZ, [{ label: '首页', url: 'http://127.0.0.1:9/home.html', issues: [issue, issue, issue, issue, issue] }], fileSt), tZ)
check('标签：体检写几个问题，悬停列前 4 个', ck.label === '检查：5 个问题' && ck.items().filter((x) => x && x[0] === 'span').length === 5, JSON.stringify(ck.items()))
// 0.9.0 及以前插成字发出去的（没有固定收尾）：历史消息照原样显示，不收成标签
const oldMsgs = [
  '把页面上的「a」改成「b」（只改这一处文字，别的不动）。\n文件：/d/home.html只改 home.html',
  '〔调样式〕.btn（button.btn）：字号 14px → 16px。把这些写进它的样式规则（能用设计变量就用设计变量），别写成行内 style。\n文件：/d/home.html',
  '〔标注〕/d/refs/m.png\n这是我在设计上画了标注的截图（home）。先用 read_image 看这张图，按图上的圈、箭头和文字改对应的地方；没标的地方别动。\n图上写的字：「这里」，按钮改成「立即购买」',
  '〔调节〕我在右侧调节滑块里调成了下面这样，照这个改设计（改样式源文件，tweaks.json 里对应的 value 也改成新值）：\n- 留白：16px → 24px（--gap）（不要改导航栏）',
  '〔设计体检〕发现 1 个问题，请逐个修好：改源文件，只动有问题的地方；颜色、字号能改设计变量就改设计变量。\n\n首页（文件：/d/home.html）\n1. 对比度：p.tip「小字」 — 1.6:1只改首页',
  '〔设计变量〕--brand: #c2410c\n文件：/d/tokens.css',
]
check('标签：旧版插成字的历史消息照原样显示', oldMsgs.every((x) => !mod._test.chipRanges(x).length && !chipOf(x, tZ)), JSON.stringify(oldMsgs.map((x) => mod._test.chipRanges(x).length)))
// 刻意造的超长一行：不卡，也不认
for (const [name, txt] of [['调样式', '[Style] ' + 'x (y): z. '.repeat(30000) + 'end'], ['改字', '把页面上的「' + '」改成「x'.repeat(30000) + '」'], ['体检', tZ('checkAsk', { n: 1 }) + '\n\n' + '首页（文件：/d/a.html）'.repeat(20000)]]) {
  const t1 = Date.now()
  const r = mod._test.chipRanges(txt + '\n')
  check(`标签：超长一行（${name}，${Math.round(txt.length / 1000)}KB）不卡`, Date.now() - t1 < 300 && !r.length, `${Date.now() - t1}ms`)
}
const pillMk = slots.find((s) => s.opts.name === 'conversation.user.text.node').comp({ node: { data: { text: tZ('textAsk', { before: 'a', after: 'b', where: W }).trim() } } })
check('标签：消息里的标签带种类（换图标）', pillMk.props['data-i'] === 'text' && text(pillMk) === '文字修改', JSON.stringify(pillMk.props))

const st2 = { target: { kind: 'file', file: '/d/home.html', root: '/d' } }
const sa1 = formatStyleAsk(tZ, sty, st2).trim()
const two = sa1 + '\n\n 中间补一句\n\n' + sa1
const tw = []
for (let at = 0, n; (n = pickRule.match(two, at)); at = n.end) tw.push(n)
check('标签：两个调样式标签中间夹着用户的话，各是各的，中间的话显示出来', tw.filter((n) => n.id === 'ddp-pick').length === 2 && tw.some((n) => n.id !== 'ddp-pick' && /中间补一句/.test(two.slice(n.start, n.end)) || two.slice(tw[1].end, tw[2] ? tw[2].start : two.length).includes('中间补一句')), JSON.stringify(tw.map((n) => [n.id, two.slice(n.start, n.end).slice(0, 12)])))
const ho = chipOf(tZ('hoText', { fw: 'React', dest: '/project/app', scope: '只做首页', key: 'react', only: '，screens: ["home.html"]' }), tZ)
check('标签：只转一屏时，悬停卡片的目录对', ho && JSON.stringify(ho.items()[2]) === JSON.stringify(['span', '/project/app']), JSON.stringify(ho && ho.items()))
// 转成代码的收尾一句按目标换（原生小程序比不了）；0.10.0 发出去的旧整段也还认成标签
const hoWx = chipOf(tZ('hoText', { fw: '微信原生小程序', dest: '/p/wx', scope: '全部 3 屏', key: 'weapp', only: '', check: tZ('hoCheckWx') }), tZ)
const hoAny = chipOf(tZ('hoText', { fw: '微信原生小程序', dest: '/p/other', scope: '全部 3 屏', key: 'same', only: '', check: tZ('hoCheckAny') }), tZ)
check('标签：手改了目录（没认过是不是原生小程序）→ 收尾一句照 HANDOFF.md 验收，也认成标签', !!hoAny && /HANDOFF\.md/.test(tZ('hoCheckAny')) && /微信开发者工具/.test(tZ('hoCheckAny')) && /HANDOFF\.md/.test(tE('hoCheckAny')), JSON.stringify(hoAny && hoAny.items()))
const hoOld = chipOf('〔转成代码〕把右侧的设计做成真项目的代码。\n- 用：React + Vite\n- 放在：/p/app\n- 范围：全部 3 屏\n先调 handoff_design（framework: react，dest: /p/app）拿交接说明，照 HANDOFF.md 一屏一屏做；每屏做完把开发服务器跑起来，用 compare_design 和设计稿比，差异降到 3% 以下再做下一屏。设计目录里的文件别改。', tZ)
check('标签：转成代码原生小程序版（不让比对）和旧版整段都认成标签', !!hoWx && !!hoOld && JSON.stringify(hoWx.items()[1]) === JSON.stringify(['code', '微信原生小程序']) && JSON.stringify(hoOld.items()[2]) === JSON.stringify(['span', '/p/app']) && /微信开发者工具/.test(tZ('hoCheckWx')) && !/compare_design/.test(tZ('hoCheckWx')), JSON.stringify([hoWx && hoWx.items(), hoOld && hoOld.items()]))
// 1.5.0 发出去的「准备分享」中文末句是「体检一遍」，老对话里的也认成标签（2.0 发版审查 Sol/Astra）
for (const n of [1, 2, 3]) {
  const list = Array.from({ length: n }, (_, i) => `- 问题 ${i + 1}：文字溢出`).join('\n')
  const old = `〔准备分享〕打包前查出 ${n} 个问题，照着改（改完我再打包）：\n${list}\n只改这些地方，别动别的设计；改完调 check_design 体检一遍。`
  const c = chipOf(old, tZ)
  check(`标签：1.5.0 的「准备分享」（${n} 个问题）还认成标签`, !!c, JSON.stringify(c && c.items()))
}
const prepEn = chipOf(tE('prepText', { n: 1, list: '- one problem' }), tE)
check('标签：英文「准备分享」1 个问题（单数写法）也认成标签', !!prepEn, tE('prepText', { n: 1, list: '- one problem' }))
const longHo = tZ('hoText', { fw: 'React', dest: '/a', scope: 'x', key: 'react', only: '' }).replace('/a）', 'x'.repeat(100000) + '）').replace('设计目录里的文件别改。', '')
const t0 = Date.now()
mod._test.chipRanges(longHo)
check('标签：残缺的长整段识别不卡（< 300ms）', Date.now() - t0 < 300, `${Date.now() - t0}ms`)
// 橡皮：手绘的圈抖出去的地方也擦得到
const { markHit, markPath } = mod._test
let miss = 0
let total = 0
for (let sd = 1; sd <= 20; sd++) {
  const ov = { t: 'oval', a: [100, 100], b: [500, 400], w: 3, c: '#e5484d', sd: sd * 104729 }
  for (const [a, b] of markPath(ov).filter((_, i) => i % 7 === 0)) { total++; if (!markHit(ov, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, 4)) miss++ }
}
check('画笔标注：橡皮按手绘的线判断，圈上哪儿都擦得到', total > 100 && miss === 0, `${miss}/${total}`)
// 橡皮：离手绘线远的地方（哪怕在标准椭圆上）不算擦到，旁边的圈不会被误删
const segD = (x, y, a, b) => { const dx = b[0] - a[0]; const dy = b[1] - a[1]; const l = dx * dx + dy * dy; const k = l ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / l)) : 0; return Math.hypot(x - a[0] - k * dx, y - a[1] - k * dy) }
let farN = 0
let wrong = 0
for (let sd = 1; sd <= 20; sd++) {
  for (const t of ['oval', 'rect', 'arrow']) {
    const sh = { t, a: [100, 100], b: [700, 550], w: 3, c: '#e5484d', sd: sd * 7919 }
    const segs = markPath(sh)
    for (let i = 0; i < 200; i++) {
      const g = (i / 200) * Math.PI * 2
      const x = t === 'arrow' ? 100 + 600 * (i / 200) + 12 * Math.cos(g * 9) : 400 + 300 * Math.cos(g) + 10 * Math.cos(g * 7)
      const y = t === 'arrow' ? 100 + 450 * (i / 200) + 12 * Math.sin(g * 9) : 325 + 225 * Math.sin(g) + 10 * Math.sin(g * 5)
      const d = Math.min(...segs.map(([a, b]) => segD(x, y, a, b)))
      if (d > 6 + 1.5 + 0.5) { farN++; if (markHit(sh, x, y, 6)) wrong++ }
    }
  }
}
check('画笔标注：橡皮不会擦掉离笔画有段距离的圈/框/箭头', farN > 100 && wrong === 0, `${wrong}/${farN}`)

// ── 拖进来的东西：HTML / 文件夹 → 打开，图片 → 参考图，别的 → 说清楚 ──
{
  const { dragKind, droppedOf } = mod._test
  const it = (type, name, dir = false) => ({ kind: 'file', type, getAsFile: () => ({ name, type }), webkitGetAsEntry: () => ({ isDirectory: dir }) })
  check('拖着时：网页版拖 HTML → page（读取内容）', dragKind({ items: [it('text/html', 'a.html')] }) === 'page')
  globalThis.__DSH_HOST_PATHS__ = { pathFor: () => '' }
  check('拖着时：桌面版拖 HTML → page；没类型的（文件夹）→ maybe；图片 → image；别的 → other',
    dragKind({ items: [it('text/html', 'a.html')] }) === 'page' && dragKind({ items: [it('', 'site', true)] }) === 'maybe'
    && dragKind({ items: [it('image/png', 'a.png')] }) === 'image' && dragKind({ items: [it('text/plain', 'a.txt')] }) === 'other'
    && dragKind({ items: [{ kind: 'string', type: 'text/plain' }] }) === 'image')
  // 从网页上拖下来的图：网址 + <img> 那段 HTML + 一项没类型的文件 → 图，不当文件夹
  const webImg = [{ kind: 'string', type: 'text/uri-list' }, { kind: 'string', type: 'text/html' }, it('', '')]
  check('拖着时：从网页拖一张图 → image（不是「打开这个页面」）；Finder 拖文件夹照旧 maybe', dragKind({ items: webImg }) === 'image' && dragKind({ items: [it('', 'site', true)] }) === 'maybe')
  delete globalThis.__DSH_HOST_PATHS__
  const directory = (name, batches) => ({ name, isDirectory: true, createReader: () => {
    let at = 0
    return { readEntries: done => done(batches[at++] || []) }
  } })
  const file = name => ({ name, file: done => done({ name, size: 12 }) })
  const files = await readDropFolder(directory('design', [[file('index.html'), directory('.git', [[file('config')]])],
    [directory('images', [[file('my logo.svg')]])]]))
  check('拖入文件夹读完多批次，保留嵌套资源路径', files.map(f => f.path).join('|') === 'index.html|images/my logo.svg')
  const d1 = droppedOf({ items: [it('image/png', 'ref.png'), it('', 'site', true)] })
  const d2 = droppedOf({ items: [it('', 'page.HTM')] })
  const d3 = droppedOf({ items: [it('text/plain', 'a.txt')] })
  const mixed = droppedOf({ items: [it('', 'work', true), it('text/html', 'view.html'), it('application/zip', 'project.zip'), it('image/png', 'photo.png'), it('text/plain', 'notes.txt')] })
  check('混合拖放列出所有设计、保留参考图，并列出不支持的文件', mixed.designs.map(d => d.page.name).join() === 'work,view.html,project.zip' && mixed.images[0]?.name === 'photo.png' && mixed.skipped.includes('notes.txt'))
  const d4 = droppedOf({ files: [{ name: 'b.html', type: 'text/html' }] })
  check('松手：文件夹优先打开、图片另记；.HTM 大写也认；别的文件什么都不开；没有 items 用 files',
    d1.page && d1.page.name === 'site' && d1.dir && d1.image && d1.image.name === 'ref.png'
    && d2.page && d2.page.name === 'page.HTM' && !d3.page && !d3.image && d3.any && d4.page && d4.page.name === 'b.html', JSON.stringify([d1, d2, d3, d4]))
}

// ── 设计库 ──
{
  const cmd = cmds.find((c) => c.name === 'design-library')
  const before = opened.length
  if (cmd) cmd.ui.run({ sessionId: 'sZ' })
  check('「+」菜单（斜杠命令）里有「设计库」，点了把设计台标签打开', !!cmd && cmd.available() === true && cmd.ui.kind === 'action' && typeof cmd.label === 'function' && opened.length === before + 1, JSON.stringify(cmds.map((c) => c.name)))
  const { styleFromTokens, myStyleOf, isZipFile, droppedOf, dragKind, formatStyle } = mod._test
  const tk = (name, value) => ({ name, value })
  const st = styleFromTokens([tk('--bg', '#FFF8F0'), tk('--surface', '#fff'), tk('--text', '#2b2118'), tk('--text-muted', '#8a7a6a'), tk('--primary', 'var(--brand)'), tk('--brand', '#c2410c'),
    tk('--line', '#eadfd3'), tk('--font-head', '"Noto Serif SC", Georgia, serif'), tk('--radius-md', '0.75rem'), tk('--shadow-card', '0 4px 14px rgba(0,0,0,.08)'), tk('--head-weight', '600')], '从「晨光咖啡」存下的')
  check('存成我的风格：变量名认出底色 / 文字 / 主色（var 顺着解开）、衬线标题、圆角按 rem 换算',
    !!st && st.c.bg === '#fff8f0' && st.c.text === '#2b2118' && st.c.primary === '#c2410c' && st.c.surface === '#ffffff' && st.c.muted === '#8a7a6a' && st.c.on === '#ffffff'
    && st.head === 'SERIF' && st.radius === 12 && st.w === 600 && st.shadow === '0 4px 14px rgba(0,0,0,.08)' && st.dzh === '从「晨光咖啡」存下的', JSON.stringify(st))
  check('存成我的风格：没有底色 / 文字 / 主色变量就存不了', styleFromTokens([tk('--gap', '16px'), tk('--brand', '#c2410c')]) === null)
  const my = myStyleOf({ id: 'a1', name: '晨光咖啡', style: st })
  check('我的风格 → 和内置风格卡一样的样子，能拼成〔风格〕标签', my.id === 'my-a1' && my.zh === '晨光咖啡' && /Serif|serif/.test(my.head) && !!chipOf(formatStyle(tZ, my, false), tZ))
  const z = (name, type) => ({ name, type })
  check('设计包：.zip 认（类型空的、application/zip、x-zip-compressed 都行），.zipx / 图片不认',
    isZipFile(z('晨光.zip', '')) && isZipFile(z('a.ZIP', 'application/zip')) && isZipFile(z('a.zip', 'application/x-zip-compressed')) && !isZipFile(z('a.zipx', '')) && !isZipFile(z('a.png', 'image/png')))
  const it2 = (type, name) => ({ kind: 'file', type, getAsFile: () => ({ name, type }), webkitGetAsEntry: () => ({ isDirectory: false }) })
  const dz = droppedOf({ items: [it2('image/png', 'a.png'), it2('application/zip', 'pack.zip'), it2('text/html', 'b.html')] })
  check('松手：同时拖了 zip、页面和图片，zip 单独记下（先用它开始）', dz.zip && dz.zip.name === 'pack.zip' && dz.page && dz.page.name === 'b.html' && dz.image && dz.image.name === 'a.png')
  check('拖着时：zip → zip', dragKind({ items: [{ kind: 'file', type: 'application/zip' }] }) === 'zip')
}

// ── 生成中：状态胶囊（在做什么 + 计时 + 停下）、鼠标框版面的占位 ──
{
  const P = mod._test.poller('sBusy')
  const view = (x) => { P.state = x; return body.comp({ ...body.opts.inject('sBusy') }) }
  const barOf = (x) => findComp(view(x), 'StatusCap')
  const b1 = barOf({ url: '', turn: true, turnFor: 72000, tool: '' })
  check('生成中：状态胶囊说「在想」，计时按服务端说的这一轮开始了多久', !!b1 && b1.props.phase.text === '在想…' && text(b1).includes('1:12'), b1 && text(b1))
  const say = (x) => { const b = barOf({ url: '', turn: true, turnFor: 1000, ...x }); return b ? b.props.phase : null }
  check('生成中：按调的工具说人话（体检 / 跑命令 / 看文件 / 认不出的）', say({ tool: 'check_design' }).text === '正在检查' && say({ tool: 'bash' }).text === '正在跑命令'
    && say({ tool: 'read_file' }).text === '正在看文件' && say({ tool: 'mystery_tool' }).text === '模型正在工作', JSON.stringify([say({ tool: 'check_design' }), say({ tool: 'bash' }), say({ tool: 'read_file' }), say({ tool: 'mystery_tool' })]))
  check('生成中：第一屏还没出来时写文件 = 正在做第 1 屏', say({ tool: 'write' }).text === '正在做第 1 屏')
  const w1 = say({ tool: 'write', writing: 'menu.html', lines: 120 })
  const w2 = say({ tool: 'write', writing: 'tokens.css', lines: 4 })
  check('生成中：流里认出了文件 → 说做第几屏、带文件名和写了几行（不到 10 行不说行数）', w1.text === '正在做第 1 屏' && w1.sub === 'menu.html，已写 120 行' && w2.text === '正在写 tokens.css' && !w2.sub, JSON.stringify([w1, w2]))
  const ask = say({ asking: true, tool: 'ask_user_question' })
  check('生成中：在等用户回答就直说（不闪光、没有进度线）', ask.asking === true && ask.text === '模型在等你回答（在对话里）' && !text(findComp(view({ url: '', turn: true, asking: true }), 'StatusCap')).includes('undefined'))
  const v = view({ url: '', turn: true, kind: 'app', tool: '' })
  const stage = findEl(v, (el) => el.props && typeof el.props.className === 'string' && el.props.className.startsWith('ddp-stage'))
  check('生成中：状态条占了顶上，舞台带 bz（提示、消息往下让）', !!stage && stage.props.className === 'ddp-stage bz', stage && stage.props.className)
  const gd = findComp(v, 'GhostDraw')
  const gdEl = gd && gd.type(gd.props)
  const boxes = []
  findEl(gdEl, (el) => { if (el.type === 'i' && el.props && el.props.className === 'b') boxes.push(el); return false })
  check('生成中：第一屏出来前的占位按类型画（手机 7 块），三只鼠标带名字', !!gd && gd.props.kind === 'app' && boxes.length === 7 && text(gdEl).includes('排版') && text(gdEl).includes('配色') && text(gdEl).includes('文案'), gd && JSON.stringify({ kind: gd.props.kind, n: boxes.length }))
  check('生成中：不再有底部的「模型正在工作」小条', !findEl(v, (el) => el.props && typeof el.props.className === 'string' && el.props.className.startsWith('ddp-chip')))
  // 边写边看：服务端有了正在写的那页的草稿 → 占位上面盖一层真页面（第一屏：按设备大小缩进等待卡片）
  const DU = 'http://127.0.0.1:5/menu.html?__ddp_draft=1'
  const vd = view({ url: '', turn: true, kind: 'app', tool: 'write', writing: 'menu.html', lines: 40, draft: { key: 'menu.html', url: DU } })
  const fd = findComp(vd, 'FitDraft')
  check('边写边看：第一屏在写 → 等待卡片里放正在写的真页面（底下还垫着占位）', !!fd && fd.props.url === DU && fd.props.kind === 'app' && !!findComp(vd, 'GhostDraw'), fd && JSON.stringify(fd.props))
  check('边写边看：没有草稿 → 只有占位', !findComp(view({ url: '', turn: true, kind: 'app', tool: 'read_file' }), 'FitDraft'))
  check('边写边看：不在生成了（草稿是上一轮的）→ 不放', !findComp(view({ url: '', turn: false, kind: 'app', draft: { key: 'menu.html', url: DU } }), 'FitDraft'))
  check('占位拿到鼠标该不该动的拍子（pulse）', typeof findComp(vd, 'GhostDraw').props.pulse === 'number')
  const media = globalThis.matchMedia
  try {
    globalThis.matchMedia = q => ({ matches: q === '(prefers-reduced-motion: reduce)' })
    const still = view({ url: '', turn: true, kind: 'app', draft: { key: 'menu.html', url: DU } })
    const image = findEl(still, el => el.type === 'img' && el.props.src?.endsWith('wait-creating.webp'))
    check('减弱动效：静态插画替代等待光标，真实草稿仍覆盖在上层', !!image && !findComp(still, 'GhostDraw') && findComp(still, 'FitDraft')?.props.url === DU)
  } finally {
    if (media === undefined) delete globalThis.matchMedia
    else globalThis.matchMedia = media
  }
  // 整页一下子到（模型服务把参数憋到最后）：真文件马上落地，草稿先放完再换——画布上真的那块先不摆，草稿在占位那格里放
  const O = 'http://127.0.0.1:5'
  const cv = (x) => findComp(view({ url: O + '/home.html', turn: true, kind: 'app', view: 'canvas', target: { kind: 'file', root: '/d', file: '/d/home.html' }, origin: O,
    screens: [{ key: 'home.html', url: O + '/home.html' }, { key: 'menu.html', url: O + '/menu.html' }], ...x }), 'Canvas')
  const c1 = cv({ draft: { key: 'menu.html', url: DU, live: true, lump: true } })
  check('整页一下子到：草稿刚写完（live）、真文件已落地 → 画布上先不摆真的那块，草稿在占位格里放，放完要报回来', !!c1 && c1.props.ghost === true && c1.props.draft === DU && c1.props.screens.map((x) => x.key).join() === 'home.html' && typeof c1.props.onDraftEnd === 'function', c1 && JSON.stringify({ g: c1.props.ghost, d: c1.props.draft, s: c1.props.screens.map((x) => x.key) }))
  const c2 = cv({ draft: { key: 'menu.html', url: DU, live: false } })
  check('右侧栏中途才打开（草稿早写完了，不 live）→ 不补放，直接摆真文件', !!c2 && !c2.props.draft && c2.props.screens.map((x) => x.key).join() === 'home.html,menu.html', c2 && JSON.stringify({ d: c2.props.draft, s: c2.props.screens.map((x) => x.key) }))
  const c3 = cv({ draft: { key: 'cart.html', url: O + '/cart.html?__ddp_draft=2', live: true } })
  const c4 = cv({ draft: { key: 'menu.html', url: O + '/menu.html?__ddp_draft=3', live: true, lump: false } })
  check('一路流着写的（不是整段到的）：落地就摆真文件，不再放一遍草稿', !!c4 && !c4.props.draft && c4.props.screens.map((x) => x.key).join() === 'home.html,menu.html', c4 && JSON.stringify({ d: c4.props.draft, s: c4.props.screens.map((x) => x.key) }))
  // 第一屏整页一下子到：真文件落地了、右侧栏还没量到它的类型 → 单屏放草稿时按草稿开头写的类型套外框（小程序不铺成网页）
  const sv = view({ url: O + '/menu.html', turn: false, view: 'single', target: { kind: 'file', root: '/d', file: '/d/menu.html' }, origin: O, focus: 'menu.html',
    screens: [{ key: 'menu.html', url: O + '/menu.html' }], draft: { key: 'menu.html', url: DU, live: true, lump: true, meta: 'miniprogram' } })
  // 外框（Device）的孩子在 children 里：不展开组件，直接在树上找
  const raw = (el, ok) => {
    if (el == null || typeof el !== 'object') return null
    if (Array.isArray(el)) { for (const x of el) { const r = raw(x, ok); if (r) return r } return null }
    if (ok(el)) return el
    return raw(el.props && el.props.children, ok) || raw(el.children || [], ok)
  }
  const sdv = raw(sv, (el) => typeof el.type === 'function' && el.type.name === 'Device' && el.props.key === 'draft')
  const sdf = sdv && raw(sdv.children, (el) => typeof el.type === 'function' && el.type.name === 'DraftFrame')
  check('第一屏整段到、这轮已说完：单屏先放草稿，外框按草稿写的小程序（不铺满）', !!sdv && sdv.props.kind === 'miniprogram' && sdv.props.fill === false && !!sdf && sdf.props.url === DU, sdv && JSON.stringify({ kind: sdv.props.kind, fill: sdv.props.fill }))
  // #13：生成中自己双击已做好的那屏，要看到这屏，不是生成动画；没自己点的单屏照旧看着写
  const draftDev = (el) => typeof el.type === 'function' && el.type.name === 'Device' && el.props.key === 'draft'
  const genBase = { turn: true, kind: 'app', target: { kind: 'file', root: '/d', file: '/d/home.html' }, origin: O,
    screens: [{ key: 'home.html', url: O + '/home.html' }, { key: 'menu.html', url: O + '/menu.html' }], draft: { key: 'cart.html', url: O + '/cart.html?__ddp_draft=7', live: true } }
  const single = { ...genBase, url: O + '/menu.html', view: 'single', focus: 'menu.html' }
  check('#13 没自己点开：单屏照旧看着模型写', !!raw(view(single), draftDev))
  keptRefs = []; keptAt = 0
  findComp(view({ ...genBase, url: O + '/home.html', view: 'canvas', focus: 'home.html' }), 'Canvas').props.onOpen('menu.html')
  keptAt = 0
  check('#13 生成中双击已做好的那屏：看这屏，不盖生成动画', !raw(view(single), draftDev))
  keptAt = 0
  check('#13 点开后模型换写下一屏：还停在这屏', !raw(view({ ...single, draft: { key: 'pay.html', url: O + '/pay.html?__ddp_draft=8', live: true } }), draftDev))
  keptRefs = []; keptAt = 0
  const watching = view(single)
  check('#13 单屏正看着写', !!raw(watching, draftDev))
  findComp(watching, 'SwitchMenu').props.onPick('home.html')
  keptAt = 0
  check('#13 单屏看着写时从菜单换页：回包前 focus 还是旧的，也不再盖生成动画', !raw(view(single), draftDev))
  keptRefs = null
  check('边写边看照旧：在写的那屏还没落地 → 两块真的都在，草稿在占位格里', !!c3 && c3.props.draft === O + '/cart.html?__ddp_draft=2' && c3.props.screens.length === 2)
  const { pulseStep } = mod._test
  const pr = { key: '', lines: 0, n: 0 }
  const seq = [[true, 'read', 0], [true, 'read', 0], [true, 'write', 3], [true, 'write', 10], [true, 'write', 30], [true, 'write', 0], [false, '', 0], [true, 'think', 0]].map(([b, k, l]) => pulseStep(pr, b, k, l))
  check('占位的鼠标只在模型真有动静时动：同一件事不动，换了事 / 又写了 15 行才动一下，停了就不动', JSON.stringify(seq) === '[1,1,2,2,3,3,3,4]', JSON.stringify(seq))
}


// ── 和做出来的比（#25）：真页面摆在哪、红框标不标 ──
{
  const { implLayout: L, implAwayUrl: A } = mod._test
  check('和做出来的比：真页面跳到别的页 → 「比这一页」换回本机地址；本地 HTML 预览根提过几层也对得上',
    A({ url: 'http://localhost:5173/a?x=1', live: 'http://127.0.0.1:9/a' }, '/b#c') === 'http://localhost:5173/b#c' &&
    A({ url: 'file:///p/site/a.html', live: 'http://127.0.0.1:9/a.html' }, '/b.html') === 'file:///p/site/b.html' &&
    A({ url: 'file:///p/site/pages/login.html#/x', live: 'http://127.0.0.1:9/pages/login.html' }, '/css/other.html') === 'file:///p/site/css/other.html' &&
    A({ url: 'file:///p/site/a.html', live: '' }, '/sub/b.html') === 'file:///p/site/sub/b.html')
  const slot = { vx: 224, vy: 60, w: 552, h: 516, fw: 800, fh: 600 }
  const rec = { boxes: [{ x: 1, y: 2, w: 3, h: 4 }], cmp: [552, 516], slot: true, at: 'top' }
  const a = L(slot, rec, [800, 600], false, true)
  check('和做出来的比：套了外框 → 真页面盖在槽位那块，比的是槽位就标红框', a.framed && !a.hidden && a.rect.left === 224 && a.rect.top === 60 && a.rect.width === 552 && a.rect.height === 516 && a.boxOk, JSON.stringify(a))
  const w = L(slot, { ...rec, whole: true }, [800, 600], false, true)
  check('和做出来的比：整屏比（whole）→ 铺满，槽位的红框不标', !w.framed && w.rect.left === 0 && w.rect.right === 0 && !w.boxOk, JSON.stringify(w))
  const hd = L({ hidden: true, fw: 1280, fh: 800 }, rec, [375, 667], false, true)
  check('和做出来的比：槽位露不出来 → 不放真页面、不标', hd.hidden && !hd.framed && !hd.boxOk)
  const plain = L(null, { boxes: rec.boxes, cmp: [390, 844], slot: false, at: 'top' }, [390, 844], false, true)
  check('和做出来的比：没套外框 → 铺满；同样画幅比的标红框', !plain.framed && plain.rect.bottom === 0 && plain.boxOk)
  check('和做出来的比：画幅变了 / 比的是滚到底 / 网页铺满 / 关了红框 → 不标',
    !L(null, { ...rec, cmp: [390, 844], slot: false }, [375, 667], false, true).boxOk &&
    !L(null, { ...rec, cmp: [390, 844], slot: false, at: 'bottom' }, [390, 844], false, true).boxOk &&
    !L(null, { ...rec, cmp: [390, 844], slot: false }, [390, 844], true, true).boxOk &&
    !L(slot, rec, [800, 600], false, false).boxOk &&
    !L(null, rec, [552, 516], false, true).boxOk) // 记的是槽位比的，现在没套外框：对不上
  check('和做出来的比：浅色比的、现在看深色 → 不标；深色比的看深色 → 标',
    !L(slot, rec, [800, 600], false, true, true).boxOk && L(slot, { ...rec, dark: true }, [800, 600], false, true, true).boxOk)
}

// ── 试穿风格（2.0）：风格卡 → 这套设计自己的变量 ──
{
  const { tryOnVars, STYLES } = mod._test
  const warm = STYLES.find((x) => x.id === 'warm')
  const css = 'http://127.0.0.1:9/tokens.css'
  const page = 'http://127.0.0.1:9/home.html'
  const tk = (name, value, href = css, extra = {}) => ({ name, value, href, ...extra })
  // 模型起的名字五花八门：--bg / --surface-2 / --primary-press / --on / --r-md / --shadow，认得出就换
  const a = tryOnVars([tk('--bg', '#F3F7F2'), tk('--surface', '#FFFFFF'), tk('--surface-2', '#EDF4EB'), tk('--text', '#1F2A22'), tk('--muted', '#56665A'), tk('--line', '#DCE6DA'),
    tk('--primary', '#2F7D4F'), tk('--primary-press', '#276B43'), tk('--primary-soft', '#DCEEDF'), tk('--on', '#FFFFFF'), tk('--accent', '#C9962A'), tk('--danger', '#C0392B'), tk('--leaf', '#6FAE7E'),
    tk('--font', '"PingFang SC", sans-serif'), tk('--font-head', '"PingFang SC", sans-serif'), tk('--r-sm', '10px'), tk('--r-md', '14px'), tk('--r-full', '999px'), tk('--shadow', '0 6px 18px rgba(0,0,0,.1)'), tk('--shadow-sm', '0 1px 3px rgba(0,0,0,.08)')], warm)
  check('试穿：底色、卡片、文字、线、主色和它的深浅、点缀色都换成卡上的', a.vars['--bg'] === warm.c.bg && a.vars['--surface'] === warm.c.surface && a.vars['--text'] === warm.c.text && a.vars['--muted'] === warm.c.muted && a.vars['--line'] === warm.c.line && a.vars['--primary'] === warm.c.primary && a.vars['--accent'] === warm.c.accent && /^#[0-9a-f]{6}$/i.test(a.vars['--primary-press']) && /^#[0-9a-f]{6}$/i.test(a.vars['--primary-soft']) && /^#[0-9a-f]{6}$/i.test(a.vars['--surface-2']), JSON.stringify(a.vars))
  check('试穿：状态色、插画色、正文字体、全圆不动；主文字色上的白字一样就不算改', !('--danger' in a.vars) && !('--leaf' in a.vars) && !('--font' in a.vars) && !('--r-full' in a.vars) && !('--on' in a.vars) && a.roles.includes('on'), JSON.stringify(Object.keys(a.vars)))
  check('试穿：标题字体换成卡上的，圆角按中号等比例换（卡 16 → 中号 16、小号 11），主阴影换、小阴影留着', a.vars['--font-head'] === warm.head && a.vars['--r-md'] === '16px' && a.vars['--r-sm'] === '11px' && a.vars['--shadow'] === warm.shadow && !('--shadow-sm' in a.vars), JSON.stringify(a.vars))
  // 只认公共样式表里的：var() 引用的跟着被引用的走；页面自己 <style> 里的（三个方向各写各的）不认
  const b = tryOnVars([tk('--brand', '#c2410c'), tk('--primary', '#c2410c', css, { alias: true }), tk('--bg', '#fff', page), tk('--text', '#222', page)], warm)
  check('试穿：var() 引用的不动、页面自己 <style> 里的不认', b.vars['--brand'] === warm.c.primary && !('--primary' in b.vars) && !('--bg' in b.vars) && b.shared === 1, JSON.stringify(b))
  const c = tryOnVars([tk('--bg', '#fff', page)], warm)
  check('试穿：没有公共样式表 → 一个都不认（界面上只能让 AI 换）', c.shared === 0 && c.n === 0)
  const d = tryOnVars([tk('--color-bg', '#fff'), tk('--color-olive', '#556b2f'), tk('--radius', '0px'), tk('--shadow-md', '0 1px 2px #000')], STYLES.find((x) => x.id === 'editorial'))
  check('试穿：主色变量名太特别认不出 → roles 里没有 primary（界面说主色不会变）；卡上没阴影就全去掉；设计没圆角时直接用卡上的', !d.roles.includes('primary') && d.vars['--shadow-md'] === 'none' && d.vars['--radius'] === '2px' && !('--color-olive' in d.vars), JSON.stringify(d))
}

{
  const { selectedPages, directionalPage, positionedGrid, recordChange, undoHistory, replayChange, screenClip, designIdentity, designTarget } = mod._test
  const t = mod._test.makeT({})
  check('选屏 Shift 取消主选时回到最近成员', selectedPages(selectedPages(['a'],'b',true),'b',true).join()==='a' && selectedPages(['a'],'',false).length===0)
  const cells = [{key:'a',x:0,y:0,w:60,h:80},{key:'b',x:120,y:0,w:80,h:40},{key:'c',x:120,y:40,w:80,h:40}]
  check('方向键按混合画幅中心距离和稳定页序换屏', directionalPage(cells,'a','ArrowRight')==='b' && directionalPage(cells,'a','ArrowLeft')==='a')
  const grid = positionedGrid({pos:[{x:0,y:0},{x:120,y:0}]}, cells.slice(0,2), [[60,80],[80,40]], {a:{x:120,y:-30}})
  check('手工位置与新屏布局不重叠，负坐标参与适配', grid.y===-30 && grid.pos[1].x>=180 && grid.bw>=140)
  const a=undoHistory('test-design-a'), b=undoHistory('test-design-b'), applied=[]
  for (const id of ['text','ink','layout','layout']) recordChange({id, designId:'test-design-a',label:id})
  check('写回回执按设计隔离，同一事务只记录一次',a.undo.length===3 && !b.undo.length)
  try { await replayChange(a,false,()=>{ throw Error('changed') }) } catch {}
  check('外部冲突保留撤销栈顶，释放写入锁',a.undo.at(-1).id==='layout' && !a.writing && !a.redo.length)
  await replayChange(a,false,it=>applied.push(it.id))
  await replayChange(a,false,it=>applied.push(it.id))
  await replayChange(a,true,it=>applied.push(it.id))
  recordChange({id:'settings',designId:'test-design-a'})
  check('跨工具的操作按完成顺序撤销重做，新操作清重做',applied.join()==='layout,ink,ink' && a.undo.at(-1).id==='settings' && !a.redo.length)
  const bound = undoHistory('bound-actions')
  for (const id of ['remove','move']) recordChange({id, designId:'bound-actions'})
  let calls = 0
  await replayChange(bound,false,()=>calls++,'remove')
  check('U3 过期按钮不能重放另一条记录',calls===0 && bound.undo.at(-1)?.id==='move' && !bound.redo.length)
  const { restoreResult, versionCaption, restoreName } = mod._test
  check('G3 单文件还原标题使用实际文件名',restoreName?.({scope:'file',target:{file:'/design/a.html',root:'/design'}})==='a.html')
  check('G4 仅设置、单复数和缺失旧资源分别提示',restoreResult?.(tE,7,{restored:0})==='Restored to version 7' &&
    restoreResult(tE,7,{restored:1,skipped:['b'],missing:['m']})==='Restored to version 7 (1 file), 1 other file unchanged, 1 archived asset missing' &&
    restoreResult(tE,7,{restored:2,skipped:['a','b'],missing:['m','n']})==='Restored to version 7 (2 files), 2 other files unchanged, 2 archived assets missing')
  const stored = label => ({by:'me', label, ...versionAction({by:'me',label})})
  check('G5 旧版本记录按界面语言显示重放和操作名称',versionCaption?.(tE,stored('撤销：移除屏幕'))==='Undo Remove Screens' &&
    versionCaption(tE,stored('重做：回到第 7 版'))==='Redo Return to Version 7' &&
    versionCaption(tZ,stored('撤销：页面设置'))==='撤销页面设置')
  const tweaks = stored('重做：调节：Radius 12px、Gap 8px')
  check('S8 版本列表里的旧微调记录按界面语言分隔',versionCaption(tE,tweaks)==='Redo Adjust: Radius 12px, Gap 8px' &&
    versionCaption(tZ,tweaks)==='重做调节：Radius 12px、Gap 8px')
  const delayed = undoHistory('out-of-order')
  for (const rev of [2,1]) recordChange({id:String(rev),designId:'out-of-order',afterRev:rev})
  check('迟到的旧回执不会越过新事务',delayed.undo.map(x=>x.id).join()==='1,2')
  await replayChange(delayed,false,()=>recordChange({id:'3',designId:'out-of-order',afterRev:3}))
  check('撤销期间新写入使被分叉的重做失效',!delayed.redo.length && delayed.undo.at(-1).id==='3')
  check('剪贴板使用本次实际数据，普通文本不触发屏粘贴',screenClip('','normal')==='' && screenClip('','dsh-studio-screens:v1:abc')==='abc' && screenClip('{"version":1,"clipId":"real"}','dsh-studio-screens:v1:stale')==='real')
  check('稳定设计身份优先于会话，同目录单文件分别绑定',designIdentity({designId:'stable'})==='stable' && designTarget({targetKey:'opaque'})==='opaque' && designIdentity({target:{kind:'file',root:'/d',file:'/d/a.html'}})!==designIdentity({target:{kind:'file',root:'/d',file:'/d/b.html'}}))
  check('品牌、设备入口名字各自说明结果',new Set(['sysApply','brandExtract','adaptSelected'].map(t)).size===3 && !['sysApply','brandExtract','adaptSelected'].some(k=>t(k)==='加入对话'))
  check('结果提示精简，保留打包现用按钮名称',t('newPutDone')==='已加入对话' && t('fullFav').includes('300') && t('shSubErr_notShared').includes(t('shGo')) && t('attachedRefs',{names:'ref.png'}).includes('作为参考图'))
  {
    const en = mod._test.makeT({ locale: { bind: () => key => mod._test.EN[key] } })
    check('英文单复数补齐六处词典',
      en('hoAll', { n: 1 }) === '1 screen' && en('hoAll', { n: 3 }) === 'All 3 screens' &&
      en('xoAll', { n: 1 }) === '1 screen' && en('xoAll', { n: 4 }) === 'All 4 screens' &&
      en('implBoxN', { n: 1 }) === '1 diff box' && en('implBoxN', { n: 2 }) === '2 diff boxes' &&
      en('dfMore', { n: 1 }) === '1 more part like this' && en('dfMore', { n: 3 }) === '3 more parts like this' &&
      en('xoCut', { n: 1 }).includes('the last 1 was left out') && en('xoCut', { n: 2 }).includes('the last 2 were left out') &&
      en('styleSavedOthers', { sel: '.btn', file: 'a.css', n: 1 }).includes('On 1 other screen ') &&
      en('styleSavedOthers', { sel: '.btn', file: 'a.css', n: 2 }).includes('On 2 other screens '))
  }
}

{
  const store = new Map([['ddp-mk-coach','1']])
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const dispatch = window.dispatchEvent
  try {
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
      getItem: key => store.get(key), setItem: (key,value) => store.set(key,value), removeItem: key => store.delete(key),
    } })
    window.dispatchEvent = () => {}
    const { readOnboard, updateOnboard } = mod._test
    const first = readOnboard()
    check('旧画笔记录只迁移标注，首页和其他工具保留首次引导', first.version === 1 && !first.welcome && first.tools.mark && !first.tools.pick &&
      !store.has('ddp-mk-coach') && JSON.parse(store.get('ddp-onboard-v1')).tools.mark)
    updateOnboard(s => ({ ...s, welcome: true }))
    check('损坏的存储值不打断工作台', (store.set('ddp-onboard-v1', '{'), readOnboard().tools.mark))
    store.set('ddp-onboard-v1', JSON.stringify({version:1,welcome:true,tools:{mark:true}}))
    globalThis.localStorage.setItem = () => { throw Error('quota') }
    updateOnboard(s => ({ ...s, tools: { ...s.tools, pick:true } }))
    check('存储被拒时本次会话仍能关闭工具提示', readOnboard().tools.pick && readOnboard().welcome)
  } finally {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous)
    else delete globalThis.localStorage
    window.dispatchEvent = dispatch
  }
}

// 设计规范（2.3）：「品牌 / 设计系统」统一叫设计规范；列表卡片、⋯ 菜单、新建 / 编辑表单、只发改了的字段
{
  const T = mod._test
  const t = T.makeT({})
  const tE = T.makeT({ locale: { bind: () => (key) => T.EN[key] } })
  const Z = T.ZH, E = T.EN
  const findAll = (el, ok, out = []) => { findEl(el, (x) => { if (ok(x)) out.push(x); return false }); return out }
  check('改名：品牌、设计系统都叫设计规范，规范与组件改叫规矩与组件（中英文）',
    [Z.lookBrand, Z.systems, Z.mkTypeSys, Z.chipSysEx, Z.chipSysNew, Z.chipSysAp, Z.askBrand].join() === '设计规范,设计规范,设计规范,提取设计规范,用设计规范新建,套用设计规范,设计规范…' &&
    Z.lookRules === '规矩与组件' && Z.mkInstall === '装进我的规范' && Z.sysApply === '应用这套规范' && Z.mkInstalled.includes('我的设计规范') &&
    E.lookBrand === 'Guidelines' && E.mkTypeSys === 'Design guidelines' && E.mkInstall === 'Add to my guidelines' && E.lookRules === 'Rules & components' && E.sysApply === 'Apply guidelines')
  check('设计规范和规矩与组件不撞名，状态里看技能也不叫设计规范', Z.lookBrand !== Z.lookRules && E.lookBrand !== E.lookRules && !Z.stSkill.includes('设计规范'))
  const PROTO = new Set(['sysExtractText', 'sysNewText', 'sysApplyText', 'styleAutoOld']) // 发给模型的协议文字：旧聊天记录、技能都认，原样留着
  const left = Object.keys(Z).filter((k) => typeof Z[k] === 'string' && !PROTO.has(k) && /设计系统/.test(Z[k]))
  const leftEn = Object.keys(E).filter((k) => typeof E[k] === 'string' && !PROTO.has(k) && /design system|brand system/i.test(E[k]))
  check('界面文案里不再出现「设计系统」（协议文字除外）', !left.length && !leftEn.length, [...left, ...leftEn].join(' '))
  check('协议前缀保持不变：〔提取设计系统〕〔用设计系统新建〕〔套用设计系统〕', Z.sysExtractText.startsWith('〔提取设计系统〕') && Z.sysNewText.startsWith('〔用设计系统新建〕') && Z.sysApplyText.startsWith('〔套用设计系统〕') &&
    E.sysExtractText.startsWith('[Design system]') && E.sysNewText.startsWith('[New design system project]') && E.sysApplyText.startsWith('[Design system]'))
  // 小工具
  check('设计规范：十六进制补全、主按钮字色、圆角档位', T.sysHex('#ABC') === '#aabbcc' && T.sysHex('abc123') === '#abc123' && T.sysHex('#12') === '' && T.sysHex('red') === '' &&
    T.sysInk('#ffffff') === '#111111' && T.sysInk('#2563eb') === '#ffffff' && T.sysInk('#c6ff3d') === '#111111' &&
    T.SYS_RADII.every(([k, , v]) => T.sysRadiusKey({ ...v }) === k) && T.sysRadiusKey({ sm: 7, md: 10, lg: 14, xl: 20, pill: false }) === '' &&
    T.SYS_ROLES.map(([k]) => k).join() === 'bg,surface,text,muted,primary,accent,line' && T.SYS_RADII.map(([k]) => k).join() === 'sharp,subtle,normal,soft,pill')
  const detail = { id: 'acme', name: 'Acme 官网', colors: { bg: '#f6efe6', surface: '#fffaf3', text: '#2b1d14', muted: '#8a7360', primary: '#6b3e26', accent: '#d9822b', line: '#e6d6c3' }, fonts: { display: '', sans: '"PingFang SC", "Microsoft YaHei", system-ui, sans-serif' }, radius: { sm: 7, md: 10, lg: 14, xl: 20, pill: false }, notes: '# Acme\n' }
  const base = T.sysFormOf(detail)
  check('编辑：没改什么就什么都不发；只发改了的字段，自定义圆角没点别的档不动', JSON.stringify(T.sysPayload(base, base)) === '{}' && base.radius === '' &&
    JSON.stringify(T.sysPayload({ ...base, name: ' Acme 2 ', colors: { ...base.colors, primary: '#e11d48' }, radius: 'pill' }, base)) === JSON.stringify({ name: 'Acme 2', colors: { primary: '#e11d48' }, radius: 'pill' }) &&
    JSON.stringify(T.sysPayload({ ...base, display: '"Songti SC", "SimSun", serif', notes: '' }, base)) === JSON.stringify({ fonts: { display: '"Songti SC", "SimSun", serif' }, notes: '' }))
  const blank = T.sysFormOf(null)
  const created = T.sysPayload({ ...blank, name: '  新规范 ' }, null)
  check('新建：名字去掉首尾空格，7 个颜色、字体、圆角（默认常规）、说明全发', created.name === '新规范' && Object.keys(created.colors).length === 7 && created.radius === 'normal' && created.fonts.display === '' && !!created.fonts.sans && created.notes === '')
  // 实时样张：颜色、圆角、字体都来自表单
  const pv = T.SysPreview({ t, f: { ...base, radius: 'pill', r: T.SYS_RADII[4][2], display: '"Songti SC", serif' } })
  check('实时样张：主色、胶囊按钮、标题字体跟着表单', pv.props.style['--p'] === '#6b3e26' && pv.props.style['--rb'] === '999px' && pv.props.style['--fd'] === '"Songti SC", serif' && pv.props.style['--pi'] === '#ffffff' &&
    ['标题样式 Aa', '主按钮', '次按钮', '输入框', '标签'].every((s) => text(pv).includes(s)))
  // 列表：卡片、按钮、⋯ 菜单（预览样张只在有样张时出现，删除是危险项）
  const sys = (id, extra = {}) => ({ id, name: id === 'acme' ? 'Acme 官网' : '小巷面馆', dir: '/s/' + id, specimen: '/s/' + id + '/components.html', hasSpecimen: true, sources: [], custom: true, colors: detail.colors, font: '"PingFang SC", "Microsoft YaHei", system-ui, sans-serif', radius: '12px', default: false, ...extra })
  const prevCache = T.sysCache.v
  T.sysCache.v = { dir: '/s', systems: [sys('acme', { default: true }), sys('noodle', { hasSpecimen: false, specimen: '' })] }
  const got = []
  const props = { t, rev: 0, selected: 'noodle', hasDesign: true, onSay: (m) => got.push('say:' + m), onExtract: () => {}, onApply: (x) => got.push('apply:' + x.id), onOpenSpecimen: (x) => got.push('spec:' + x.specimen) }
  const panel = T.SystemsPanel(props)
  const cards = findAll(panel, (el) => typeof el.props?.className === 'string' && el.props.className.split(' ')[0] === 'dd-sysc')
  const btns = (el) => findAll(el, (x) => x.type === 'button').map(text)
  check('设计规范列表：选中的排最前，卡片有名字、默认标、颜色数 / 字体 / 圆角', cards.map((c) => c.props['data-id']).join() === 'noodle,acme' && text(cards[1]).includes('默认') &&
    ['7 个颜色', '苹方', '圆角 12px'].every((s) => text(cards[0]).includes(s)) && !text(cards[0]).includes('·'))
  check('设计规范卡片：编辑、设为默认 / 不再默认、应用这套规范', btns(cards[0]).filter(Boolean).join() === '编辑,设为默认,应用这套规范' && btns(cards[1]).filter(Boolean).join() === '编辑,不再默认,应用这套规范')
  const raw = (el, ok) => { // 不展开组件：找 DropMenu 这类元素本身
    if (el == null || el === false || typeof el !== 'object') return null
    if (Array.isArray(el)) { for (const x of el) { const r = raw(x, ok); if (r) return r } return null }
    if (ok(el)) return el
    return raw(el.props && el.props.children, ok) || raw(el.children || [], ok)
  }
  const menuOf = (c) => raw(c, (x) => x.type && x.type.name === 'DropMenu')?.props.items.filter(Boolean)
  const m0 = menuOf(cards[0]), m1 = menuOf(cards[1])
  check('⋯ 菜单：预览样张（有样张才有）、复制一份、在文件夹里显示、删除（危险项）', m1.filter((x) => typeof x !== 'string').map((x) => x[2]).join() === '预览样张,复制一份,在文件夹里显示,删除' &&
    m0.filter((x) => typeof x !== 'string').map((x) => x[2]).join() === '复制一份,在文件夹里显示,删除' && m1.at(-1)[0] === 'danger')
  m1[0][5]()
  findAll(cards[1], (x) => x.type === 'button' && text(x) === '应用这套规范')[0].props.onClick()
  check('预览样张直接打开 components.html；应用这套规范交给宿主加入对话', got.join() === 'spec:/s/acme/components.html,apply:acme', got.join())
  check('删除不用浏览器自带的确认框', !/\bconfirm\s*\(/.test(String(T.SystemsPanel)) && !/\bconfirm\s*\(/.test(String(T.SystemEditor)))
  check('没打开设计时不显示应用按钮', !text(T.SystemsPanel({ ...props, hasDesign: false })).includes('应用这套规范'))
  {
    const made = []
    const withNew = findAll(T.SystemsPanel({ ...props, onNew: (x) => made.push(x.id) }), (el) => typeof el.props?.className === 'string' && el.props.className.split(' ')[0] === 'dd-sysc')
    const bare = findAll(T.SystemsPanel({ ...props, hasDesign: false, onNew: () => {} }), (el) => typeof el.props?.className === 'string' && el.props.className.split(' ')[0] === 'dd-sysc')
    findAll(withNew[0], (x) => x.type === 'button' && text(x) === '用它新建')[0].props.onClick()
    const goBtn = findAll(bare[1], (x) => x.type === 'button' && text(x) === '用它新建')[0]
    check('设计规范卡片「用它新建」：打开新建页、视觉基底预选这套；开着设计时是次按钮（主按钮仍是应用），没开设计时它就是主按钮',
      btns(withNew[0]).filter(Boolean).join() === '编辑,设为默认,用它新建,应用这套规范' && made.join() === 'noodle' && goBtn.props.className === 'dd-bt go pri' &&
      findAll(withNew[0], (x) => x.type === 'button' && text(x) === '用它新建')[0].props.className === 'dd-bt ghost' && T.EN.newWithSys === 'New design')
  }
  const panelEn = T.SystemsPanel({ ...props, t: tE })
  check('英文：New guidelines、Edit、Apply guidelines', ['New guidelines', 'Edit', 'Apply guidelines', '7 colors', '12px corners'].every((s) => text(panelEn).includes(s)), text(panelEn).slice(0, 300))
  T.sysCache.v = { dir: '/s', systems: [] }
  const empty = T.SystemsPanel(props)
  const emp = findEl(empty, (el) => el.props?.className === 'dd-emp')
  check('空态：还没有设计规范，新建规范（主按钮）+ 从网站提取，提取地址框一直在', text(emp).includes('还没有设计规范') && btns(emp).join() === '新建规范,从网站提取' &&
    !!findEl(emp, (x) => x.type === 'button' && x.props.className.includes('pri') && text(x) === '新建规范') && !!findEl(empty, (x) => x.type === 'form' && x.props.className === 'dd-sysf'))
  T.sysCache.v = prevCache
  // 编辑页：返回 + 标题、实时样张、名称、7 个颜色、标题 / 正文字体、圆角 5 档、规范说明、取消 + 保存
  T.sysCache.detail.set('acme', detail)
  const ed = T.SystemEditor({ t, id: 'acme', onDone: () => {}, onCancel: () => {} })
  const inputs = findAll(ed, (x) => x.type === 'input')
  const radios = findAll(ed, (x) => x.props?.role === 'radio')
  const save = findAll(ed, (x) => x.type === 'button' && text(x) === '保存规范')[0]
  check('编辑页：标题、名称、7 个颜色（色块 + 十六进制）、两个字体下拉、5 档圆角（自定义 10px 不强改）、说明',
    text(ed).includes('编辑设计规范') && inputs.find((x) => x.props.maxLength === 40)?.props.value === 'Acme 官网' &&
    inputs.filter((x) => x.props.type === 'color').length === 7 && inputs.filter((x) => x.props.className === 'hx').map((x) => x.props.value).join() === Object.values(detail.colors).join() &&
    findAll(ed, (x) => x.type === 'select').length === 2 && radios.map(text).join() === '直角,微圆,常规,柔和,胶囊' && !radios.some((x) => x.props['aria-checked']) && text(ed).includes('现在是 10px') &&
    findAll(ed, (x) => x.type === 'textarea')[0]?.props.value === '# Acme\n' && text(ed).includes('DESIGN.md') && !!findEl(ed, (x) => x.props?.className === 'dd-syspv'))
  check('编辑页：没改动时保存按钮不可点，也没有「设为默认」勾选', !!save && save.props.disabled === true && !findAll(ed, (x) => x.props?.type === 'checkbox').length)
  const nw = T.SystemEditor({ t, id: '', onDone: () => {}, onCancel: () => {} })
  const selects = findAll(nw, (x) => x.type === 'select')
  check('新建页：标题、默认常规圆角、标题字体同正文、可勾设为默认，名字为空不能保存',
    text(nw).includes('新建设计规范') && findAll(nw, (x) => x.props?.role === 'radio' && x.props['aria-checked']).map(text).join() === '常规' &&
    selects[0].props.value === '' && text(selects[0]).includes('同正文字体') && !!findAll(nw, (x) => x.props?.type === 'checkbox').length &&
    findAll(nw, (x) => x.type === 'button' && text(x) === '保存规范')[0].props.disabled === true)
  T.sysCache.detail.delete('acme')

  // 审查补测：圆角四档精确匹配、市场规范不给胶囊、手输色值、非法草稿拦保存、保存中不能返回
  check('圆角：中号对上但小号 / 大号 / 特大号 / 胶囊有一个不一样，都算自定义', T.sysRadiusKey({ sm: 4, md: 12, lg: 16, xl: 24, pill: false }) === '' &&
    T.sysRadiusKey({ sm: 8, md: 12, lg: 20, xl: 24, pill: false }) === '' && T.sysRadiusKey({ sm: 8, md: 12, lg: 16, xl: 30, pill: false }) === '' &&
    T.sysRadiusKey({ sm: 8, md: 12, lg: 16, xl: 24, pill: true }) === '' && T.sysRadiusKey({ sm: 10, md: 16, lg: 22, xl: 28 }) === '' &&
    T.sysRadiusKey({ sm: 8, md: 12, lg: 16, xl: 24, pill: false }) === 'normal' && T.sysRadiusKey({ sm: '8', md: '12', lg: '16', xl: '24' }) === 'normal' && T.sysRadiusKey(null) === 'normal')
  // 真记状态地渲染：每次调 render() 按上次的状态重新画一遍
  const live = (Comp, props) => {
    const box = { states: [], at: 0 }, refs = []
    return () => {
      const prev = [keptRefs, keptAt]
      box.at = 0; hookRun = box; keptRefs = refs; keptAt = 0
      try { return Comp(props) } finally { hookRun = null; [keptRefs, keptAt] = prev }
    }
  }
  const mkt = { ...detail, id: 'mk', market: { id: 'acme-mk', rev: 3 }, radius: { sm: 8, md: 12, lg: 16, xl: 24, pill: false } }
  T.sysCache.detail.set('mk', mkt)
  const mkForm = T.sysFormOf(mkt)
  const mkEd = T.SystemEditor({ t, id: 'mk', onDone: () => {}, onCancel: () => {} })
  check('市场装来的规范：表单记着 market，圆角只给 4 档（没有胶囊），本地的照旧 5 档', mkForm.market === true && T.sysFormOf(detail).market === false && mkForm.radius === 'normal' &&
    findAll(mkEd, (x) => x.props?.role === 'radio').map(text).join() === '直角,微圆,常规,柔和' &&
    findAll(T.SystemEditor({ t, id: '', onDone: () => {}, onCancel: () => {} }), (x) => x.props?.role === 'radio').length === 5)
  T.sysCache.detail.delete('mk')
  T.sysCache.detail.set('acme', detail)
  let cancels = 0
  const render = live(T.SystemEditor, { t, id: 'acme', onDone: () => {}, onCancel: () => { cancels++ } })
  const hexOf = (el, i) => findAll(el, (x) => x.type === 'input' && x.props.className === 'hx')[i]
  const pvOf = (el) => findEl(el, (x) => x.props?.className === 'dd-syspv')
  const saveOf = (el) => findAll(el, (x) => x.type === 'button' && text(x) === '保存规范')[0]
  let ui = render()
  hexOf(ui, 4).props.onChange({ target: { value: '#e11' } })
  ui = render()
  const mid = { input: hexOf(ui, 4).props.value, pv: pvOf(ui).props.style['--p'] }
  hexOf(ui, 4).props.onChange({ target: { value: '#e11d48' } })
  ui = render()
  const full = { pv: pvOf(ui).props.style['--p'] }
  hexOf(ui, 4).props.onBlur()
  ui = render()
  check('手输主色：打到 #e11 不提前改成 #ee1111，打满 6 位马上换色', mid.input === '#e11' && mid.pv === '#6b3e26' && full.pv === '#e11d48' && hexOf(ui, 4).props.value === '#e11d48', JSON.stringify({ mid, full }))
  hexOf(ui, 5).props.onChange({ target: { value: '#0f0' } })
  ui = render()
  const before = pvOf(ui).props.style['--a']
  hexOf(ui, 5).props.onBlur()
  ui = render()
  check('3 位简写失焦才展开成 6 位写进去', before === '#d9822b' && pvOf(ui).props.style['--a'] === '#00ff00' && hexOf(ui, 5).props.value === '#00ff00', before)
  hexOf(ui, 6).props.onChange({ target: { value: '#abc' } })
  ui = render()
  hexOf(ui, 6).props.onKeyDown({ key: 'Enter', keyCode: 13, nativeEvent: {}, preventDefault: () => {} })
  ui = render()
  check('3 位简写按回车也展开', hexOf(ui, 6).props.value === '#aabbcc' && pvOf(ui).props.style['--l'] === '#aabbcc')
  const okBefore = saveOf(ui).props.disabled
  hexOf(ui, 1).props.onChange({ target: { value: '#ff' } })
  ui = render()
  const badNow = saveOf(ui).props.disabled
  hexOf(ui, 1).props.onBlur()
  ui = render()
  const badAfterBlur = { dis: saveOf(ui).props.disabled, v: hexOf(ui, 1).props.value, inv: hexOf(ui, 1).props['aria-invalid'] }
  const nameIn = findAll(ui, (x) => x.type === 'input' && x.props.maxLength === 40)[0]
  check('有没输完的非法色值：保存按钮不可点，失焦后还标红拦着，名字框不跟着标红', okBefore === false && badNow === true && badAfterBlur.dis === true && badAfterBlur.v === '#ff' && badAfterBlur.inv === true && !nameIn.props['aria-invalid'], JSON.stringify({ okBefore, badNow, badAfterBlur }))
  hexOf(ui, 1).props.onChange({ target: { value: '' } })
  ui = render()
  hexOf(ui, 1).props.onBlur()
  ui = render()
  check('色值清空后失焦：回到原来的色，保存又能点', hexOf(ui, 1).props.value === detail.colors.surface && saveOf(ui).props.disabled === false)
  // 保存中：返回 / 取消按钮不可点，真点了也不走
  const realFetch = globalThis.fetch
  globalThis.fetch = () => new Promise(() => {}) // 一直不回：停在保存中
  try {
    saveOf(ui).props.onClick()
    ui = render()
    const backBtn = findAll(ui, (x) => x.type === 'button' && text(x) === '返回')[0]
    const cancelBtn = findAll(ui, (x) => x.type === 'button' && text(x) === '取消')[0]
    backBtn.props.onClick()
    cancelBtn.props.onClick()
    ui = render()
    check('保存中：返回、取消按钮不可点，点了也不回列表、不弹放弃确认', backBtn.props.disabled === true && cancelBtn.props.disabled === true && saveOf(ui).props.disabled === true && cancels === 0 && !findEl(ui, (x) => x.props?.className === 'sure'))
  } finally {
    globalThis.fetch = realFetch
  }
  // 没在保存：有改动点返回先问，点「离开」才回去
  const render2 = live(T.SystemEditor, { t, id: 'acme', onDone: () => {}, onCancel: () => { cancels++ } })
  ui = render2()
  findAll(ui, (x) => x.type === 'input' && x.props.maxLength === 40)[0].props.onChange({ target: { value: 'Acme 新名' } })
  ui = render2()
  findAll(ui, (x) => x.type === 'button' && text(x) === '返回')[0].props.onClick()
  ui = render2()
  const bar = findEl(ui, (x) => x.props?.className === 'sure')
  const asked2 = !!bar && cancels === 0
  findAll(bar, (x) => x.type === 'button' && text(x) === '放弃改动')[0]?.props.onClick()
  check('有改动点返回：先出放弃确认，点了离开才回列表', asked2 && cancels === 1, JSON.stringify({ asked2, cancels, bar: text(bar) }))
  T.sysCache.detail.delete('acme')

  // ── 终审补测：缓存刷新按字段合并、保存中锁表单 + 拦离开、字体库字体真加载进样张、两个入口的离开都走 guardBrandLeave ──
  const tick = () => new Promise((r) => setTimeout(r, 0))
  // 真跑 effect 的渲染：每次 render() 按上次的状态重画，再把依赖变了的 effect 跑一遍
  const liveFx = (Comp, props) => {
    const box = { states: [], at: 0 }, refs = [], fx = { deps: [], at: 0, queue: [] }
    return () => {
      const prev = [keptRefs, keptAt]
      box.at = 0; hookRun = box; keptRefs = refs; keptAt = 0; fx.at = 0; fxRun = fx
      let out
      try { out = Comp(props) } finally { hookRun = null; fxRun = null; [keptRefs, keptAt] = prev }
      for (const fn of fx.queue.splice(0)) fn()
      return out
    }
  }
  // 假的 document：head 里放 <style>，fonts.load 记下要载哪个
  const mkDoc = (load = () => Promise.resolve([{ status: 'loaded' }])) => {
    const head = {
      children: [],
      appendChild(el) { el.parentNode = head; head.children.push(el); return el },
      removeChild(el) { head.children = head.children.filter((x) => x !== el); el.parentNode = null; return el },
      querySelectorAll(sel) { return sel === 'style[data-dsh-sys-font]' ? head.children.filter((x) => x.getAttribute('data-dsh-sys-font') != null) : [] },
    }
    const doc = {
      head, loads: [],
      createElement: (tag) => ({ tag, attrs: {}, textContent: '', parentNode: null, setAttribute(k, v) { this.attrs[k] = String(v) }, getAttribute(k) { return k in this.attrs ? this.attrs[k] : null } }),
      fonts: { load(spec) { doc.loads.push(spec); return load(spec) } },
    }
    return doc
  }
  const nameOf = (el) => findAll(el, (x) => x.type === 'input' && x.props.maxLength === 40)[0]

  // 1) 缓存先摆、详情后到：另一个窗口改了颜色 / 说明，这里只改了名字
  {
    const prev = T.sysFormOf(detail)
    const other = { ...detail, colors: { ...detail.colors, primary: '#0e7490', line: '#cccccc' }, notes: '# 另一个窗口改的\n' }
    const next = T.sysFormOf(other)
    const m = T.sysMergeForm({ ...prev, name: 'Acme 新名' }, prev, next)
    check('缓存刷新：只改了名字 → 留另一窗口的新颜色、新说明 + 你的新名字，差量只有 name',
      m.name === 'Acme 新名' && m.colors.primary === '#0e7490' && m.colors.line === '#cccccc' && m.notes === '# 另一个窗口改的\n' &&
      JSON.stringify(T.sysPayload(m, next)) === JSON.stringify({ name: 'Acme 新名' }), JSON.stringify(T.sysPayload(m, next)))
    const mine = T.sysMergeForm({ ...prev, colors: { ...prev.colors, accent: '#ff0000' }, radius: 'pill', r: T.SYS_RADII[4][2] }, prev, next)
    const same = T.sysMergeForm(prev, prev, next)
    check('缓存刷新：你改过的颜色、圆角留你的，没动的换成最新的；什么都没动就整份是最新的；没有缓存直接用最新的',
      mine.colors.accent === '#ff0000' && mine.colors.primary === '#0e7490' && mine.radius === 'pill' &&
      JSON.stringify(T.sysPayload(mine, next)) === JSON.stringify({ colors: { accent: '#ff0000' }, radius: 'pill' }) &&
      JSON.stringify(T.sysPayload(same, next)) === '{}' && T.sysMergeForm(null, null, next) === next && T.sysMergeForm(m, null, next) === next)
    const hx0 = { primary: '#6B3E26', line: '#e6', accent: '#00f' }
    const hx = T.sysSyncHexes(hx0, prev, next)
    check('缓存刷新：服务端改了的颜色，框里还留着的旧值草稿丢掉；没输完的、服务端没改的留着；都不用动就原样',
      hx.primary === undefined && hx.line === '#e6' && hx.accent === '#00f' && T.sysSyncHexes({ accent: '#00f' }, prev, next) !== hx0 && T.sysSyncHexes(hx0, prev, prev) === hx0)
  }

  // 2) 字体库字体在设计台页面里注册 @font-face：去重、单 / 多字重、载不上拿掉下次再试
  {
    T.SYS_FACES.clear()
    const doc = mkDoc()
    const one = { id: 'zcool-kuaile', family: 'ZCOOL KuaiLe', weights: [400] }
    const vf = { id: 'noto-serif-sc', family: 'Noto Serif SC', weights: [200, 900] }
    const p1 = T.sysLoadFont(one, doc), p2 = T.sysLoadFont(one, doc)
    const css1 = doc.head.children[0]?.textContent || ''
    const ok1 = await p1
    check('字体库字体：同一个 id 只放一段 <style data-dsh-sys-font>、只载一次，地址走 /api/fonts?id=',
      p1 === p2 && doc.head.children.length === 1 && doc.head.children[0].getAttribute('data-dsh-sys-font') === 'zcool-kuaile' && ok1 === true &&
      css1.includes('font-family: "ZCOOL KuaiLe"') && css1.includes('src: url("/dsh-design-studio/api/fonts?id=zcool-kuaile") format("woff2")') && css1.includes('font-display: swap') &&
      doc.loads.length === 1 && doc.loads[0] === '400 1em "ZCOOL KuaiLe"', css1)
    check('字体库字体：字重和 lib/fonts.js 一样——单字重写 100 900（不让浏览器描粗），可变字体写自己的范围',
      css1.includes('font-weight: 100 900') && T.sysFaceCss(vf).includes('font-weight: 200 900') && T.sysFaceCss({ id: 'x', family: 'X' }).includes('font-weight: 100 900'))
    const doc2 = mkDoc(() => Promise.resolve([]))
    const another = mkDoc()
    another.head.appendChild(Object.assign(another.createElement('style'), { attrs: { 'data-dsh-sys-font': 'noto-serif-sc' } }))
    const got2 = await T.sysLoadFont(vf, doc2)
    const gone = doc2.head.children.length === 0 && !T.SYS_FACES.has('noto-serif-sc')
    const doc3 = mkDoc(() => Promise.reject(new Error('NetworkError')))
    const got3 = await T.sysLoadFont({ ...vf, id: 'lxgw-wenkai', family: 'LXGW WenKai' }, doc3)
    const got4 = await T.sysLoadFont(vf, another)
    check('字体库字体：没载上（还没下 / 离线）不报错、把那段拿掉、下次能重试；页面里已有同 id 那段不再放第二段；没有 document 直接算没载上',
      got2 === false && gone && got3 === false && doc3.head.children.length === 0 && got4 === true && another.head.children.length === 1 && (await T.sysLoadFont(one, null)) === false && (await T.sysLoadFont({ id: 'q', family: 'Q' }, null)) === false)
    T.SYS_FACES.clear()
  }

  // 3) 真跑 effect：缓存先摆 → 改名字 → 详情回来（另一窗口改了主色、说明）→ 合并；选字体库的字体 → 样张注册真字体
  {
    const realFetch = globalThis.fetch, realAdd = window.addEventListener, realRemove = window.removeEventListener
    const hadDoc = 'document' in globalThis, realDoc = globalThis.document
    const LIBF = { id: 'zcool-qingke', family: 'ZCOOL QingKe HuangYou', weights: [400], stack: '"ZCOOL QingKe HuangYou", "PingFang SC", sans-serif', zh: '站酷庆科黄油体', en: 'ZCOOL QingKe', lang: 'zh', size: 1000 }
    const other = { ...detail, colors: { ...detail.colors, primary: '#0e7490' }, notes: '# 另一个窗口改的\n' }
    const doc = mkDoc()
    let releaseDetail = null, saves = 0
    const reply = (data) => Promise.resolve({ ok: true, json: async () => data })
    window.addEventListener = () => {}; window.removeEventListener = () => {}
    globalThis.document = doc
    globalThis.fetch = (url, opt) => {
      if (/\/api\/fonts$/.test(url)) return reply({ fonts: [LIBF], ready: true })
      if (/systems\?id=acme$/.test(url)) return releaseDetail ? new Promise(() => {}) : new Promise((r) => { releaseDetail = () => r({ ok: true, json: async () => ({ system: other }) }) })
      if (/\/api\/systems$/.test(url) && opt && opt.method === 'POST') { saves++; return new Promise(() => {}) } // 一直不回：停在保存中
      return new Promise(() => {})
    }
    T.SYS_FACES.clear()
    try {
      T.sysCache.detail.set('acme', detail)
      const guard = new Set()
      let cancels3 = 0
      const r3 = liveFx(T.SystemEditor, { t, id: 'acme', guard, onDone: () => {}, onCancel: () => { cancels3++ } })
      let u = r3()
      nameOf(u).props.onChange({ target: { value: 'Acme 新名' } })
      u = r3()
      releaseDetail()
      await tick(); await tick()
      u = r3()
      const hx = findAll(u, (x) => x.type === 'input' && x.props.className === 'hx').map((x) => x.props.value)
      check('缓存刷新（真跑 effect）：缓存先摆、改了名字，详情回来后名字留你的、主色和说明换成另一窗口的，还标着未保存',
        nameOf(u).props.value === 'Acme 新名' && hx[4] === '#0e7490' && findAll(u, (x) => x.type === 'textarea')[0].props.value === '# 另一个窗口改的\n' &&
        pvOf(u).props.style['--p'] === '#0e7490' && !!findEl(u, (x) => x.props?.className === 'dirty'), JSON.stringify({ name: nameOf(u).props.value, hx }))
      // 选字体库的字体：样张用它的字体栈，设计台页面里注册它的 @font-face、载好了重画
      const sel = findAll(u, (x) => x.type === 'select')[0]
      sel.props.onChange({ target: { value: LIBF.stack } })
      u = r3()
      await tick(); await tick()
      u = r3()
      const face = doc.head.children.find((x) => x.getAttribute('data-dsh-sys-font') === 'zcool-qingke')
      check('实时样张：选了字体库的标题字体（字体库已下好）→ 样张用它，设计台页面注册 @font-face 并真去载',
        pvOf(u).props.style['--fd'] === LIBF.stack && !!face && face.textContent.includes('fonts?id=zcool-qingke') && doc.loads.includes('400 1em "ZCOOL QingKe HuangYou"') &&
        doc.head.children.length === 1 && findAll(u, (x) => x.type === 'select')[0].props.style.fontFamily === LIBF.stack)
      u = r3()
      check('实时样张：再画几遍也不重复注册、不重复载', doc.head.children.length === 1 && doc.loads.length === 1)
      // 保存中：整张表单锁着，再输的字不算；外面要离开（关面板 / 切页签 / 开别的面板）一律先不走、也不弹放弃确认
      const fakeEl = { isConnected: true, closest: (s) => (s === '.dd-sheet' ? fakeEl : null), querySelector: () => null }
      u.props.ref.current = fakeEl
      saveOf(u).props.onClick()
      u = r3()
      const ctrls = findAll(u, (x) => (x.type === 'input' || x.type === 'select' || x.type === 'textarea' || x.props?.role === 'radio'))
      const locked = ctrls.length >= 7 * 2 + 2 + 1 + 5 + 1 && ctrls.every((x) => x.props.disabled === true)
      nameOf(u).props.onChange({ target: { value: '保存中又输的字' } })
      findAll(u, (x) => x.type === 'textarea')[0].props.onChange({ target: { value: 'x' } })
      u = r3()
      let gone = 0
      const leftLook = T.sysLeave(guard, () => { gone++ }, '.dd-sheet')
      const leftAny = T.sysLeave(guard, () => { gone++ })
      u = r3()
      check('保存中：名字 / 颜色 / 字体 / 圆角 / 说明全锁着，再输的不算；关面板、切页签、开别的面板一律先不走，也不弹放弃确认',
        saves === 1 && locked && nameOf(u).props.value === 'Acme 新名' && findAll(u, (x) => x.type === 'textarea')[0].props.value === '# 另一个窗口改的\n' &&
        leftLook === false && leftAny === false && gone === 0 && !findEl(u, (x) => x.props?.className === 'sure') && cancels3 === 0 && guard.size === 1,
        JSON.stringify({ saves, locked, n: ctrls.length, gone, leftLook }))
      const leftLib = T.sysLeave(guard, () => { gone++ }, '.ddp-library-page')
      check('不在这块里的编辑页不拦：主题面板里的编辑页不管「我的」那边换页签', leftLib === true && gone === 1)
    } finally {
      globalThis.fetch = realFetch
      window.addEventListener = realAdd; window.removeEventListener = realRemove
      if (hadDoc) globalThis.document = realDoc; else delete globalThis.document
      T.sysCache.detail.delete('acme')
      T.SYS_FACES.clear()
    }
  }

  // 4) 有改动时外面要离开：拉出「放弃改动？」；继续编辑不走；放弃改动才走（go 里又调到别的要问的入口不再问第二遍）
  {
    const realFetch = globalThis.fetch, realAdd = window.addEventListener, realRemove = window.removeEventListener
    window.addEventListener = () => {}; window.removeEventListener = () => {}
    globalThis.fetch = () => new Promise(() => {})
    try {
      T.sysCache.detail.set('acme', detail)
      const guard = new Set()
      const r4 = liveFx(T.SystemEditor, { t, id: 'acme', guard, onDone: () => {}, onCancel: () => {} })
      let u = r4()
      const fakeEl = { isConnected: true, closest: (s) => (s === '.ddp-library-page' ? fakeEl : null), querySelector: () => null }
      u.props.ref.current = fakeEl
      const clean = T.sysLeave(guard, () => {}, '.ddp-library-page')
      nameOf(u).props.onChange({ target: { value: 'Acme 改' } })
      u = r4()
      const trail = []
      const held = T.sysLeave(guard, () => { trail.push('tab'); T.sysLeave(guard, () => trail.push('inner'), '.ddp-library-page') }, '.ddp-library-page')
      u = r4()
      const bar1 = findEl(u, (x) => x.props?.className === 'sure')
      findAll(bar1, (x) => x.type === 'button' && text(x) === '继续编辑')[0]?.props.onClick()
      u = r4()
      const stayed = !findEl(u, (x) => x.props?.className === 'sure') && trail.length === 0
      T.sysLeave(guard, () => { trail.push('tab'); T.sysLeave(guard, () => trail.push('inner'), '.ddp-library-page') }, '.ddp-library-page')
      u = r4()
      const bar2 = findEl(u, (x) => x.props?.className === 'sure')
      findAll(bar2, (x) => x.type === 'button' && text(x) === '放弃改动')[0]?.props.onClick()
      u = r4()
      const again = T.sysLeave(guard, () => trail.push('later'), '.ddp-library-page')
      u = r4()
      check('「我的 › 设计规范」有改动时切页签：先问；继续编辑不走；放弃改动才走，走的那一下里再调到要问的入口不问第二遍；之后再离开照样问',
        clean === true && held === false && !!bar1 && stayed && trail.join() === 'tab,inner' && again === false && !!findEl(u, (x) => x.props?.className === 'sure'), JSON.stringify({ clean, held, trail, again }))
      fakeEl.isConnected = false
      check('编辑页已经不在页面上（卸掉了）：不拦', T.sysLeave(guard, () => trail.push('gone'), '.ddp-library-page') === true && trail.at(-1) === 'gone')
    } finally {
      globalThis.fetch = realFetch
      window.addEventListener = realAdd; window.removeEventListener = realRemove
      T.sysCache.detail.delete('acme')
    }
  }
  check('拦不拦：不在这块里 / 正在放弃改动往外走 → 放行；正在保存 → 先不走；有改动 → 问',
    T.sysHoldOf(null, '', { dirty: true }) === 'pass' && T.sysHoldOf({ isConnected: false }, '', { dirty: true }) === 'pass' &&
    T.sysHoldOf({ isConnected: true, closest: () => null }, '.dd-sheet', { dirty: true }) === 'pass' &&
    T.sysHoldOf({ isConnected: true, closest: () => ({}) }, '.dd-sheet', { dirty: true, leaving: true }) === 'pass' &&
    T.sysHoldOf({ isConnected: true, closest: () => ({}) }, '.dd-sheet', { busy: true }) === 'block' &&
    T.sysHoldOf({ isConnected: true, closest: () => ({}) }, '', { dirty: true }) === 'ask' && T.sysHoldOf({ isConnected: true, closest: () => ({}) }, '', {}) === 'pass')

  // 5) 两个入口凡是会把编辑页卸掉的动作都先过 guardBrandLeave
  {
    const wired = {
      // 主题 › 设计规范：开别的面板、关面板、切页签
      toggleHist: /const toggleHist = lookLeave\(/, togglePhone: /const togglePhone = lookLeave\(/, togglePub: /const togglePub = lookLeave\(/,
      toggleStyle: /const toggleStyle = lookLeave\(/, toggleMark: /const toggleMark = lookLeave\(/, toggleAn: /const toggleAn = lookLeave\(/,
      openPane: /const openPane = lookLeave\(/, shareTo: /const shareTo = lookLeave\(/, startDemo: /const startDemo = lookLeave\(/, fixTryLeft: /const fixTryLeft = lookLeave\(/,
      runCheck: /const runCheck = lookLeave\(runCheckNow\)/, closeSheet: /const closeSheet = \(\) => guardBrandLeave\(closeSheetNow, '\.dd-sheet'\)/,
      closeLook: /const closeLook = \(\) => guardBrandLeave\(/, lookTab: /tab: lookTab, onTab: \(k\) => \(k === lookTab \? setLookTab\(k\) : guardBrandLeave\(\(\) => setLookTab\(k\), '\.dd-sheet'\)\)/,
      openLook: /const openLook = \(tab\) => \(tab && tab !== 'brand' \? guardBrandLeave\(/,
      // 我的 › 设计规范：换页签、回首页、回到当前设计、关设计库
      toLib: /function toLib\(k, id\) \{\s*if \(k !== 'brand'\) return libLeave\(/, homeOpen: /const homeOpen = \(\) => libLeave\(/,
      goCanvas: /const goCanvas = \(focus = true\) => libLeave\(/, homeClose: /const homeClose = goCanvas\b/, homeAway: /const homeAway = \(\) => \{ if \(overlayOpen\) goCanvas\(false\) \}/, closeHomePages: /function closeHomePages\(\) \{ goCanvas\(\) \}/,
      libClose: /onClose: \(\) => \{ if \(url\) goCanvas\(\) \}/,
      homeTab: /else libLeave\(\(\) => \{ setLib\(''\); setLibFocus\(''\) \}\)/, guide: /guardBrandLeave\(\(\) => guideTryNow\(id\)\)/,
    }
    const miss = Object.entries(wired).filter(([, re]) => !re.test(src)).map(([k]) => k)
    check('两个入口的离开都走 guardBrandLeave：主题面板开别的面板 / 关面板 / 切页签，我的换页签 / 回首页 / 回到当前设计', !miss.length && !/\bsysHold\b/.test(src) &&
      /const lookLeave = \(fn\) => \(\.\.\.a\) => guardBrandLeave\(\(\) => fn\(\.\.\.a\), '\.dd-sheet'\)/.test(src) && /const libLeave = \(go\) => guardBrandLeave\(go, '\.ddp-library-page'\)/.test(src), miss.join())
    // 「我的」页签按钮只经宿主的 setTab（toLib）走：宿主拦下时这里什么都不换
    const guard = new Set([(go, scope) => scope === '.ddp-library-page'])
    const opened = []
    const view = T.LibraryView({ t, tab: 'brand', brandPanel: null, setTab: (k) => T.sysLeave(guard, () => opened.push(k), '.ddp-library-page') })
    const segBtns = findEl(view, (el) => el.props?.className?.includes('ddp-mineseg'))?.children.flat() || []
    segBtns.find((b) => text(b) === '收藏')?.props.onClick()
    segBtns.find((b) => text(b) === '设计')?.props.onClick()
    guard.clear()
    segBtns.find((b) => text(b) === '收藏')?.props.onClick()
    check('「我的」切页签：编辑页拦着时不换，放行了才换', opened.join() === 'inspire', opened.join())
  }
}

// ── 第 1 波 A：找模板 3 秒直达（筛选条常驻、两级筛选菜单、智能搜索、按最新排、快速预览） ──
{
  const T = mod._test
  const t = T.makeT({}), tE = T.makeT({ locale: { bind: () => (key) => T.EN[key] } })
  const navOf = () => ({ tab: 'templates', assets: 'templates', mine: 'works', focus: {}, filters: {}, scroll: {}, stack: [], visited: new Set(), assetIndicator: {}, mineIndicator: {}, workCounts: [null, null], wkSub: 'designs' })
  const metadata = {
    categories: [{ id: 'food', zh: '餐饮', en: 'Food & drink' }, { id: 'retail', zh: '零售电商', en: 'Retail & shop' }, { id: 'saas', zh: '工具软件', en: 'SaaS & tools' },
      { id: 'business', zh: '企业官网', en: 'Business' }, { id: 'home', zh: '家居生活', en: 'Home & living' }, { id: 'pets', zh: '宠物', en: 'Pets' }],
    tags: [{ id: 'dashboard', zh: '仪表盘', en: 'Dashboard' }, { id: 'landing', zh: '落地页', en: 'Landing' }],
  }
  const D = (id, x) => ({ id, type: 'template', rev: 'r' + id, kind: 'web', license: 'CC0-1.0', screens: [{ file: 'a.html', title: { zh: '首页', en: 'Home' } }], ...x })
  const designs = [
    D('cafe', { title: { zh: '晨光咖啡', en: 'Morning Cafe' }, kind: 'miniprogram', categories: ['food'], style: 'warm', featured: true, added: '2026-11-01', updated: '2026-11-02',
      screens: [{ title: { zh: '点单', en: 'Order' } }, { title: { zh: '会员', en: 'Member' } }, { title: { zh: '我的', en: 'Me' } }], palette: { bg: '#FFF8F0', text: '#2b1d14', primary: '#c2410c', accent: 'url(x)' } }),
    D('books', { title: { zh: '拾光书店', en: 'Time Books' }, description: { zh: '书店官网，带咖啡角', en: 'Bookshop site with a coffee corner' }, categories: ['retail'], style: 'editorial', license: 'CC-BY-4.0', added: '2026-11-20', updated: '2026-11-21' }),
    D('admin', { title: { zh: '云管家', en: 'Cloud Butler' }, kind: 'desktop', categories: ['saas'], tags: ['dashboard'], style: 'tech', dark: true, featured: true, added: '2026-10-01', updated: '2026-12-01' }),
    D('pitch', { title: { zh: '新品发布', en: 'Launch' }, kind: 'slides', categories: ['business'], style: 'swiss', added: '2026-09-01', updated: '2026-09-02' }),
    D('ha', { title: { zh: '86 盒中控', en: 'Wall panel' }, kind: 'embedded', categories: ['home'], description: { zh: 'Home Assistant 面板', en: 'Home Assistant panel' }, style: 'tech', dark: true, added: '2026-08-01', updated: '2026-08-02' }),
    D('happy', { title: { zh: '欢乐时光', en: 'Happy hour' }, description: { zh: 'happy hour 活动', en: 'happy hour event' }, categories: ['pets'], style: 'cute', added: '2026-07-01', updated: '2026-07-02' }),
  ]
  const catalog = { designs, systems: [], styles: [], metadata, keys: true, off: false }
  const rows = (q) => T.assetRows(t, 'templates', catalog, [], [], [], q)
  const ids = (q) => rows(q).map((r) => r.item.id).sort().join(',')
  const score = (q, id) => (rows(q).find((r) => r.item.id === id) || {}).score || 0

  // 智能搜索：加权打分 + 同义词 + 屏名 + 中文连写切词
  check('搜索打分：标题 5 > 行业 / 风格 / 类型 3 > 屏名 / 标签 2 > 说明 / 作者 1', score('晨光', 'cafe') === 5 && score('温暖手作', 'cafe') === 3 &&
    score('点单', 'cafe') === 2 && score('咖啡角', 'books') === 1 && score('咖啡', 'cafe') === 5 && score('咖啡', 'books') === 1,
    JSON.stringify(['晨光', '温暖手作', '点单', '咖啡角', '咖啡'].map((q) => rows(q).map((r) => r.item.id + ':' + r.score))))
  check('同义词：餐厅 / 外卖 → 餐饮，商城 → 零售电商，后台 / 看板 → 工具软件和桌面，PPT / 路演 → 幻灯片，智能家居 / HA → 家居与嵌入式',
    ids('餐厅') === 'cafe' && ids('外卖') === 'cafe' && ids('商城') === 'books' && ids('后台') === 'admin' && ids('看板') === 'admin' &&
    ids('PPT') === 'pitch' && ids('路演') === 'pitch' && ids('智能家居') === 'ha' && ids('ha') === 'ha', JSON.stringify(['餐厅', '商城', '后台', 'PPT', '智能家居', 'ha'].map(ids)))
  check('搜「深色」找到深色模板；中文连写「餐饮小程序」按词切开、两个都得中', ids('深色') === 'admin,ha' && ids('餐饮小程序') === 'cafe' && ids('餐饮 网页') === '' && ids('咖啡店') === 'cafe' && ids('咖啡馆') === 'books,cafe' && score('咖啡馆', 'cafe') > score('咖啡馆', 'books'),
    JSON.stringify([ids('深色'), ids('餐饮小程序'), ids('餐饮 网页'), ids('咖啡店')]))
  check('英文按词头匹配：app 不误中 happy，cafe app 命中小程序咖啡店以外的不算', !ids('app').split(',').includes('happy') && ids('happy') === 'happy' && ids('dash') === 'admin', ids('app'))
  check('没有搜索词时每行都在、分数为 0、原顺序不变', rows('').map((r) => r.item.id).join() === designs.map((e) => e.id).join() && rows('').every((r) => r.score === 0))
  {
    const motion = [{ id: 'm1', zh: '光晕按钮', en: 'Glow', cat: 'button', desc: '', prompt: '按住时边缘一圈流光', source: { name: 'Magic UI', repo: 'magicuidesign/magicui' } },
      { id: 'm2', zh: '步骤条', en: 'Steps', cat: 'nav', desc: '', prompt_en: 'segmented progress', source: { name: 'TDesign', repo: 'Tencent/tdesign' } },
      { id: 'm3', zh: '流星雨', en: 'Meteors', cat: 'bg', desc: '', prompt: '斜向流星划过夜空', source: { name: 'Magic UI Meteors', author: 'Julien Thibeaut', url: 'https://github.com/shadcn-ui/ui/blob/main/a.tsx' } }]
    const cr = (q) => T.assetRows(t, 'components', null, [], [], motion, q).map((r) => r.item.id).join()
    check('组件搜索覆盖配方和来源：搜 Magic UI / TDesign / 流光 / tencent / url / author / 背景分类都能命中', cr('Magic UI') === 'm1,m3' && cr('tdesign') === 'm2' && cr('流光') === 'm1' && cr('tencent') === 'm2' && cr('segmented') === 'm2' && cr('shadcn') === 'm3' && cr('julien') === 'm3' && cr('背景') === 'm3' && T.MT_CAT.bg === 'mtCatBg')
  }
  check('文案：主按钮「用这个开始 / Use this」、次按钮「当参考 / Reference」、搜索框带例子、排序没有「最近更新」',
    T.ZH.copyTpl === '用这个开始' && T.EN.copyTpl === 'Use this' && T.ZH.refTpl === '当参考' && T.EN.refTpl === 'Reference' &&
    T.ZH.tplSearchHint.startsWith('试试：') && T.EN.tplSearchHint.startsWith('Try:') && !('mkSortUpdated' in T.ZH) && !('mkSortUpdated' in T.EN) &&
    T.ZH.mkSortRelevance === '最相关' && !('tplFound' in T.ZH) && !('tplFound' in T.EN))

  // 渲染素材库：拿到 AssetBrowser 里的各块
  // box：给 hooks 的状态盒（hookRun），能预置状态、能看 setter 写了什么
  const view = (nav, box, cat = catalog, tab = 'templates') => {
    T.marketStore.v = cat
    if (box) { box.at = 0; hookRun = box }
    try {
      const lib = T.LibraryView({ t, tab, nav, setTab: () => {} })
      const browser = findEl(lib, (el) => el.props?.className === 'ddp-assetbrowser')
      const kids = browser.children.flat().filter(Boolean)
      const bar = kids.find((el) => el.props?.className?.startsWith?.('ddp-mkbar'))
      const opts = bar.children.flat().find((el) => typeof el?.type === 'function' && el.type.name === 'AssetOptions')
      const index = kids.find((el) => el.type === T.AssetIndex) || null
      const pt = kids.find((el) => typeof el?.type === 'function' && el.type.name === 'PageTransition')
      const market = tab === 'templates' || tab === 'systems' ? findComp(pt.props.content, 'MarketTab') : null
      const input = findEl(bar, (el) => el.type === 'input')
      return { browser, kids, bar, opts, index, pt, market, input, peek: kids.find((el) => el.type === T.QuickPeek) }
    } finally { hookRun = null; T.marketStore.v = null }
  }
  // 不展开子组件地找（假 React 的 children 不在 props 里，展开会丢）
  const findRaw = (el, ok) => {
    if (!el || typeof el !== 'object') return null
    if (Array.isArray(el)) { for (const x of el) { const r = findRaw(x, ok); if (r) return r } return null }
    if (ok(el)) return el
    return findRaw(el.props?.children, ok) || findRaw(el.children || [], ok)
  }
  const allRaw = (el, ok, out = []) => {
    if (!el || typeof el !== 'object') return out
    if (Array.isArray(el)) { el.forEach((x) => allRaw(x, ok, out)); return out }
    if (ok(el)) out.push(el)
    allRaw(el.props?.children, ok, out); allRaw(el.children || [], ok, out)
    return out
  }
  // 第二行文字索引：展开 AssetIndex 一层（IdxPop 不展开：触发按钮看 props.trigger，弹层里的项用 props.render 现画）
  const idx = (v) => {
    const tree = v.index.type(v.index.props)
    const [left, right] = tree.children.flat()
    const lk = left.children.flat().filter(Boolean), rk = right ? right.children.flat().filter(Boolean) : []
    const pop = (k) => rk.find((el) => el.type === T.IdxPop && el.props.cls === k) || null
    return { tree, left, right, rk, tabs: lk.filter((el) => el.type === 'button'), more: lk.find((el) => el.type === T.IdxPop) || null,
      tone: rk.find((el) => el.props?.className === 'idx-tone') || null, cat: pop('cat'), style: pop('style'), reset: rk.find((el) => el.props?.className === 'idx-reset') || null }
  }
  const itemsOf = (p, close = () => {}) => p.props.render(close)
  const trig = (p) => text(p.props.trigger.kids)
  const dk = (b) => b.props['data-k']
  // 打开右上角排序菜单（AssetOptions 的状态：开着、没点刷新）
  const sortMenu = (v, patch = {}) => {
    const box = { states: [true, false], at: 0 }
    let tree
    hookRun = box
    try { tree = v.opts.type({ ...v.opts.props, ...patch }) } finally { hookRun = null }
    const pres = tree.children.flat().find((el) => el && typeof el.type === 'function')
    const menu = pres.children[0]
    const rf = tree.children.flat().find((el) => /\basset-refresh\b/.test(el?.props?.className || '')) || null
    return { box, tree, btn: tree.children[0], menu, rf, kids: menu.children.flat().filter(Boolean) }
  }
  const sortsOf = (m) => m.kids.filter((el) => el.type === 'button' && el.props['aria-pressed'] !== undefined)
  const footOf = (m) => m.kids.find((el) => el.props?.className === 'ft')
  const navWith = (x) => { const n = navOf(); n.filters.templates = { q: '', sort: 'new', filter: '', cats: [], style: '', dark: '', ...x }; return n }
  {
    // 窄栏宽栏一样：吸顶栏只有页签 + 搜索 + 排序；第二行纯文字索引紧跟在吸顶栏下面（不吸顶、不进菜单）
    // 所有初值 false 的状态都当成 true：窄栏 compact
    const narrow = view(navOf(), { states: new Proxy([], { set: (a, k, v) => { a[k] = v === false ? true : v; return true } }) })
    const at = narrow.kids.indexOf(narrow.bar)
    check('窄栏也常驻文字索引：紧跟吸顶栏，不进排序菜单；排序按钮只管排序和刷新', narrow.bar.props.className.includes('compact') && narrow.kids[at + 1] === narrow.index &&
      !findRaw(narrow.bar, (el) => el.type === T.AssetIndex) && ['facets', 'compact', 'badge', 'changed', 'chips'].every((k) => !(k in narrow.opts.props)))
    const wide = view(navOf())
    check('宽栏同样：吸顶栏下面一条文字索引；旧的胶囊墙、已选条件芯片、两级筛选菜单都没了', !wide.bar.props.className.includes('compact') && wide.kids[wide.kids.indexOf(wide.bar) + 1] === wide.index &&
      !findRaw([wide.kids, wide.index.type(wide.index.props)], (el) => /ddp-swf|asset-inline-filters|asset-active|asset-facets|asset-chip/.test(el.props?.className || '')))
    check('模板搜索框占位带例子，读屏名称仍是「搜索模板」', wide.input.props.placeholder === T.ZH.tplSearchHint && wide.input.props['aria-label'] === '搜索模板')
    const x = idx(wide)
    const web = x.tabs.find((b) => dk(b) === 'web')
    check('索引左边：一组纯文字页签「全部 + 目录里有的类型」（按整个目录的套数排、同数按词表顺序；读屏名「类型」），只有选中的那个后面跟数量；不按类着色',
      x.tree.props.role === 'group' && x.tree.props['aria-label'] === '筛选' && x.left.props['aria-label'] === '类型' &&
      x.tabs.map(dk).join() === ',web,miniprogram,slides,desktop,embedded' && !x.more &&
      text(x.tabs[0]) === '全部6' && x.tabs[0].props.className === 'idx-tab on' && x.tabs[0].props['aria-pressed'] === true &&
      x.tabs.slice(1).every((b) => b.props.className === 'idx-tab' && b.props['aria-pressed'] === false && text(b) === t(T.KIND_KEY[dk(b)])) &&
      web.props['aria-label'] === '网页（2）' && x.tabs.every((b) => !b.props.style && b.props.type === 'button'), x.tabs.map((b) => dk(b) + ':' + text(b)).join())
    check('索引右边：只有「行业 ▾」+「风格 ▾」（☀ / ☾ 深浅开关删了，不再被当成设计台的主题开关），没有重复的「全部」，没条件时没有「重置」',
      x.rk.map((el) => el.props.className || el.props.cls).join() === 'cat,style' && !x.tone && !x.reset && trig(x.cat) === '行业' && trig(x.style) === '风格' &&
      !text(x.right).includes('全部'))
    const nav = navOf()
    idx(view(nav)).tabs.find((b) => dk(b) === 'web').props.onClick()
    const y = idx(view(nav))
    const on = y.tabs.find((b) => dk(b) === 'web')
    on.props.onClick()
    check('点一个类型：它加粗带数量，「全部」不再带数；再点当前那个不变；有条件了右边出「重置」', nav.filters.templates.filter === 'web' &&
      on.props.className === 'idx-tab on' && text(on) === '网页2' && text(y.tabs[0]) === '全部' && y.tabs[0].props['aria-pressed'] === false && !!y.reset && text(y.reset) === '重置')
  }
  {
    // 默认 580 侧栏：搜索收成 🔍，顶栏一行「页签 …… 🔍 ☰ ↻」；点 🔍 原位展开浮层（盖住第一行，页签和三颗圆钮 inert），Esc / × 收起并清空，失焦没词收回，有词一直开着
    const narrowBox = () => ({ states: new Proxy([], { set: (a, k, v) => { a[k] = v === false ? true : v; return true } }), at: 0 })
    const box = narrowBox(), nav = navOf()
    let v = view(nav, box)
    const kidsOf = (bar) => bar.children.flat().filter(Boolean)
    const qbtnOf = (bar) => kidsOf(bar).find((el) => el.type === 'button' && /\basset-qbtn\b/.test(el.props.className || '')) || null
    const labelOf = (bar) => kidsOf(bar).find((el) => el.type === 'label')
    let k = kidsOf(v.bar), qb = qbtnOf(v.bar), lb = labelOf(v.bar)
    check('窄栏（compact）：顶栏仍是一行，顺序「页签 / 搜索浮层 / 🔍 / 排序刷新」；🔍 是 34px 圆钮，提示「搜索模板」+ 快捷键 /，读屏名「搜索模板」',
      v.bar.props.className === 'ddp-mkbar compact' && k.length === 4 && k[1] === lb && k[2] === qb && k[3] === v.opts &&
      qb.props.className === 'ddp-btn dd-bt ghost asset-qbtn' && qb.props['data-tip'] === '搜索模板' && qb.props['data-tip-k'] === '/' && qb.props['aria-keyshortcuts'] === '/' &&
      qb.props['aria-label'] === '搜索模板' && qb.children[0].type === T.KIND_ICON.search, v.bar.props.className)
    const lk = lb.children.flat().filter(Boolean)
    const x = lk.find((el) => el.type === 'button'), kbd = lk.find((el) => el.type === 'kbd')
    check('浮层里：放大镜 + 输入框 + Esc 键帽（读屏不念）+ ×（读屏名「收起搜索」）；Esc 拦在浮层上（输入框和 × 上按都只收搜索）；宽栏行内搜索没有这些', !!x && x.props.className === 'mkq-x' && x.props['aria-label'] === '收起搜索' &&
      !!kbd && text(kbd) === 'Esc' && kbd.props['aria-hidden'] === true && lk[1] === v.input && typeof lb.props.onKeyDown === 'function' &&
      (() => { const w = view(navOf()); const wk = labelOf(w.bar).children.flat().filter(Boolean); return !qbtnOf(w.bar) && wk.length === 2 && !labelOf(w.bar).props.onKeyDown && !labelOf(w.bar).props.onBlur })())
    qb.props.onClick()
    v = view(nav, box)
    k = kidsOf(v.bar)
    check('点 🔍：同一行原位展开（.searching，不多出一行）；开着时页签、🔍、排序刷新都 inert（直接写 DOM，React 18 也生效）', v.bar.props.className === 'ddp-mkbar compact searching' && k.length === 4 &&
      src.includes("if (bar) for (const el of bar.children) if (!el.classList.contains('mkq')) el.inert = qOpen") && src.includes('}, [qOpen, compact, tab])'), v.bar.props.className)
    let stopped = 0, prevented = 0
    const esc = { key: 'Escape', defaultPrevented: false, nativeEvent: {}, preventDefault() { prevented++ }, stopPropagation() { stopped++ } }
    v.input.props.onChange({ target: { value: '咖啡' } })
    v = view(nav, box)
    const xq = labelOf(v.bar).children.flat().filter(Boolean).find((el) => el.type === 'button')
    labelOf(v.bar).props.onBlur({ currentTarget: { contains: () => false }, relatedTarget: null })
    v = view(nav, box)
    const keep = v.bar.props.className.includes('searching') && nav.filters.templates.q === '咖啡' && xq.props['aria-label'] === '清空并收起搜索'
    labelOf(v.bar).props.onKeyDown(esc)
    v = view(nav, box)
    check('有搜索词时失焦也一直开着（× 读「清空并收起搜索」）；输入框里按 Esc：拦住不冒泡（不关整页）、清空搜索词、收起回 🔍', keep && stopped === 1 && prevented === 1 && nav.filters.templates.q === '' &&
      v.bar.props.className === 'ddp-mkbar compact', JSON.stringify({ keep, stopped, q: nav.filters.templates.q }))
    qbtnOf(v.bar).props.onClick()
    v = view(nav, box)
    const opened = v.bar.props.className.includes('searching')
    labelOf(v.bar).props.onBlur({ currentTarget: { contains: () => false }, relatedTarget: null })
    v = view(nav, box)
    const blurred = v.bar.props.className === 'ddp-mkbar compact'
    qbtnOf(v.bar).props.onClick()
    v = view(nav, box)
    labelOf(v.bar).props.onBlur({ currentTarget: { contains: () => true }, relatedTarget: {} })
    v = view(nav, box)
    const inside = v.bar.props.className.includes('searching')
    v.input.props.onChange({ target: { value: '书' } })
    v = view(nav, box)
    labelOf(v.bar).children.flat().filter(Boolean).find((el) => el.type === 'button').props.onClick()
    v = view(nav, box)
    check('没词时失焦收回 🔍；焦点挪到浮层里的 × 不算失焦；点 × 清空并收起', opened && blurred && inside && nav.filters.templates.q === '' && v.bar.props.className === 'ddp-mkbar compact',
      JSON.stringify({ opened, blurred, inside, q: nav.filters.templates.q }))
    let downPrevented = 0
    labelOf(v.bar).props.onMouseDown({ target: { tagName: 'BUTTON' }, preventDefault() { downPrevented++ } })
    labelOf(v.bar).props.onMouseDown({ target: { tagName: 'INPUT' }, preventDefault() { downPrevented++ } })
    labelOf(v.bar).props.onFocus()
    v = view(nav, box)
    const focusOpens = v.bar.props.className.includes('searching')
    v = view(nav, box, catalog, 'styles')
    check('浮层里按住图标 / 空白 / × 不先失焦（输入框本身照常）；焦点进来记成展开；没搜索词时换页签浮层干净收起', downPrevented === 1 && focusOpens && v.bar.props.className === 'ddp-mkbar compact' &&
      qbtnOf(v.bar).props['data-tip'] === '搜索风格', JSON.stringify({ downPrevented, focusOpens, cls: v.bar.props.className }))
    v = view(navWith({ q: '咖啡' }), narrowBox())
    check('窄栏带着搜索词进来（比如从别的页签带过来）：浮层直接开着，搜索词一直看得见', v.bar.props.className === 'ddp-mkbar compact searching' && v.input.props.value === '咖啡')
    const ab = src.slice(src.indexOf('function AssetBrowser'), src.indexOf('function libraryNavigation'))
    check('按 / 打开搜索：焦点在素材库里（或刚点过素材库、焦点落在 body），不在输入框 / 可编辑区，没开详情、菜单、对话框；宽栏直接聚焦行内搜索框',
      ab.includes("if (e.key !== '/' || e.defaultPrevented || e.isComposing || e.keyCode === 229 || e.metaKey || e.ctrlKey || e.altKey || e.repeat) return") &&
      ab.includes("ae.closest('input,textarea,select,iframe,[contenteditable]:not([contenteditable=false])')") && ab.includes(".querySelector('.ddp-qview,dialog[open],[aria-modal=true],.dd-sheet:not([inert] *),.ddp-menu:not(.dd-pres.out *),.dd-pal,.ddp-newsheet')") &&
      ab.includes("document.addEventListener('pointerdown', down, true)") && ab.includes("if (!compact || qOpen) { input?.focus({ preventScroll: true }); return }") &&
      ab.includes("barEl('.asset-qbtn')?.focus({ preventScroll: true })") && ab.includes("barEl('.mkq input')?.focus({ preventScroll: true })"))
    check('收紧 / 换行跟着量的结果走：.tight 去掉页签图标，.tighter 再收没选中的数字，.wrap 🔍 ☰ ↻ 一起挪到上一行靠右、文件夹页签独占贴着纸的最下一行、浮层只盖上面那行',
      ab.includes("(compact && tight ? ' tight' : '') + (compact && tight > 1 ? ' tighter' : '') + (compact && tight > 2 ? ' wrap' : '')") &&
      ab.includes("const lvl = next ? assetBarTight({ w, segW, tightW, tighterW, optsW, gap, was: tightWas.current }) : 0") && ab.includes("cl.remove('tight', 'tighter')") &&
      /\.ddp \.ddp-assetbrowser>\.ddp-mkbar\.tight>\.ddp-assetseg\.ddp-assetseg>button svg\{display:none\}/.test(T.STYLE) &&
      /\.ddp \.ddp-assetbrowser>\.ddp-mkbar\.tighter>\.ddp-assetseg\.ddp-assetseg>button:not\(\.on\) small\{display:none\}/.test(T.STYLE) &&
      /\.ddp \.ddp-assetbrowser>\.ddp-mkbar\.wrap\{display:grid;grid-template-columns:minmax\(0,1fr\) auto auto;gap:8px 6px\}/.test(T.STYLE) &&
      /\.wrap>\.ddp-assetseg\{grid-column:1\/-1;grid-row:2;/.test(T.STYLE) && /\.wrap>\.asset-qbtn\{grid-column:2;grid-row:1\}/.test(T.STYLE) && /\.wrap>\.asset-options\{grid-column:3;grid-row:1\}/.test(T.STYLE) &&
      /\.ddp \.ddp-assetbrowser>\.ddp-mkbar\.wrap>\.mkq\{top:0;bottom:auto;height:32px\}/.test(T.STYLE))
    check('浮层样式：原位盖住整行（上下各让出一点、和页签字中线对齐）、从右往左 scaleX 展开（220ms cubic-bezier(.22,1,.36,1)）、收起时 visibility 延后（Tab 进不去）；开着时底下淡出；三颗 30px 纯图标钮一个样（不装底、悬停才铺浅底）；排序换了默认带 5px 强调色小点；减少动效不缩放',
      /\.ddp \.ddp-assetbrowser>\.ddp-mkbar\.compact>\.mkq\{position:absolute;inset:6px 0 2px;[^}]*background:var\(--dd-paper\);[^}]*transform:scaleX\(\.92\);transform-origin:right center;[^}]*transform \.22s cubic-bezier\(\.22,1,\.36,1\)[^}]*visibility 0s linear \.22s\}/.test(T.STYLE) &&
      /\.compact\.searching>\.mkq\{opacity:1;visibility:visible;pointer-events:auto;transform:none;transition-delay:0s\}/.test(T.STYLE) &&
      /\.compact\.searching>:not\(\.mkq\)\{opacity:0;pointer-events:none;/.test(T.STYLE) && /\.ddp \.ddp-assetbrowser>\.ddp-mkbar\.compact>\.asset-options\{flex:none;margin-left:0\}/.test(T.STYLE) &&
      /\.ddp-btn:is\(\.asset-qbtn,\.asset-sortbtn,\.asset-refresh\)\{position:relative;flex:none;justify-content:center;width:30px;height:30px;padding:0;gap:0;border-radius:8px;background:transparent;box-shadow:none;color:var\(--dd-chrome-fg\);/.test(T.STYLE) &&
      /\.ddp \.ddp-mkbar \.asset-options\{display:flex;align-items:center;gap:2px\}/.test(T.STYLE) && /\.ddp \.ddp-assetbrowser>\.ddp-mkbar>:is\(\.asset-qbtn,\.asset-options\)\{align-self:end;margin-bottom:2px\}/.test(T.STYLE) &&
      /\.asset-sortbtn\.dot::after\{[^}]*width:5px;height:5px;border-radius:50%;background:var\(--dd-acc\)\}/.test(T.STYLE) &&
      /@media \(prefers-reduced-motion:reduce\)\{\.ddp \.ddp-assetbrowser>\.ddp-mkbar\.compact>\.mkq,[^}]*\{transform:none\}\}/.test(T.STYLE) &&
      /\.ddp-lib>\.bd:has\(>\.ddp-assetbrowser>\.ddp-mkbar\.wrap\)\{scroll-padding-top:96px\}/.test(T.STYLE) && !/ddp-mkbar\.compact\)\{scroll-padding-top/.test(T.STYLE) &&
      T.ZH.qClose === '收起搜索' && T.EN.qClose === 'Close search' && T.ZH.qClear === '清空并收起搜索' && T.EN.qClear === 'Clear and close search')
  }
  {
    // 无搜索无条件：没有精选区，网格直接接在文字索引下面，按最新排（精品模板先浮到最前）；排序只剩「最新」一种
    const v = view(navOf())
    check('无搜索无筛选：精品模板（新目录 featured ≤ 15 套）浮到最前，其余按上架时间新的在前，排序只有「最新」', v.market.props.list.map((e) => e.id).join() === 'cafe,admin,books,pitch,ha,happy' &&
      !('featured' in v.market.props) && !v.market.props.found && v.opts.props.sorts.map(([k]) => k).join() === 'new' && v.opts.props.sort === 'new',
      JSON.stringify({ list: v.market.props.list.map((e) => e.id), sorts: v.opts.props.sorts }))
    const tree = v.market.type(v.market.props)
    const secs = allRaw(tree, (el) => el.type === 'section')
    const grids = allRaw(tree, (el) => typeof el.props?.className === 'string' && el.props.className.startsWith('ddp-assetgrid'))
    check('去掉「精选推荐」横滑区和「全部模板 共 N 套」标题：只有一个网格', secs.length === 0 && grids.length === 1 && grids[0].props.className === 'ddp-assetgrid' &&
      !text(tree).includes('精选') && !text(tree).includes('全部模板'), text(tree).slice(0, 40))
    const cards = allRaw(tree, (el) => el.type?.name === 'AssetCard')
    const cafe = cards.find((c) => c.props.id === 'cafe'), books = cards.find((c) => c.props.id === 'books')
    check('模板卡第二行是一句「行业 类型」，卡上不写屏数；要署名的在第一行右边挂「署」（读屏念全称，没有系统 title）', cafe.props.meta === '餐饮 小程序' && !('count' in cafe.props) && !cafe.props.tag &&
      books.props.meta === '零售电商 网页' && !('count' in books.props) && books.props.tag?.length === 1 && books.props.tag[0].type === 'abbr' && text(books.props.tag[0]) === '署' &&
      books.props.tag[0].props['aria-label'] === '可商用，要署名' && !('title' in books.props.tag[0].props) && !/[0-9] 屏|[0-9] 页/.test(text(cafe.type(cafe.props))), `${cafe.props.meta} / ${books.props.meta}`)
    check('精品卡标题旁一枚金色「精品」小方标，普通卡没有；封面里不压任何角标（没有 asset-mark / 配色点 / 旧精选角标）', cafe.props.mark?.props.className === 'tpl-cur' && text(cafe.props.mark) === '精品' && !books.props.mark &&
      cards.filter((c) => c.props.mark).map((c) => c.props.id).join() === 'cafe,admin' && cards.every((c) => !c.props.extra && !(c.props.tag || []).some((el) => el.props?.className === 'tpl-live')) &&
      !/asset-mark|asset-dots|asset-pick/.test(src) && !('hidePick' in cafe.props))
    check('画廊卡：列表里统一中性灰展台（不按模板颜色染、不传 tint），不渲染多余首字头像', cafe.props.gallery === true && !('tint' in cafe.props) &&
      books.props.gallery === true && !('tint' in books.props) && !('mono' in cafe.props) && cafe.type(cafe.props).props.className === 'ddp-assetcard gallery' && !cafe.type(cafe.props).props.style, JSON.stringify([cafe.props.gallery, cafe.props.tint]))
    const sTree = view(navWith({ q: '咖啡' })).market
    const sCards = allRaw(sTree.type(sTree.props), (el) => el.type?.name === 'AssetCard')
    check('搜索结果里的精选卡同样没有「精选」角标', sCards.length === 2 && sCards.every((c) => !findRaw(c.props.extra, (el) => el.props?.className === 'asset-pick')))
    check('模板卡片不再直接渲染「用这个开始」按钮（点卡片先预览再开始）', !findEl(cafe, (el) => el.type === 'button' && el.props.className === 'put'))
    check('精选相关文案和排序名都删干净了', ['tplPickBadge', 'tplFeatured', 'tplAll', 'tplTotal', 'mkSortFeatured'].every((k) => !(k in T.ZH) && !(k in T.EN)) &&
      T.ZH.mkSortDefault === '默认' && T.EN.mkSortDefault === 'Default' && !/featured/i.test(src.slice(src.indexOf('function marketCard'), src.indexOf('function libraryNavigation'))))
    const m = sortMenu(v)
    const ft = footOf(m)
    check('排序按钮：34px 纯图标圆钮（只有排序图标，不写排序名、没有 ▾，不叫「筛选」「目录」），悬停提示和读屏名都是「排序：最新」；默认排序没有小点；菜单只列「最新」，底行一句目录时间、不再藏刷新',
      m.btn.children.flat().length === 1 && m.btn.children[0].type === T.KIND_ICON.sortBy && text(m.btn) === '' && m.btn.props['aria-label'] === '排序：最新' && m.btn.props['data-tip'] === '排序：最新' &&
      m.btn.props.className === 'ddp-btn dd-bt ghost asset-sortbtn sel' && v.opts.props.def === 'new' && m.btn.props['aria-haspopup'] === 'dialog' &&
      !/筛选|目录/.test(text(m.btn)) && m.menu.props.className === 'ddp-menu asset-sortmenu' && m.menu.props['aria-label'] === '排序' && sortsOf(m).map(text).join() === '最新' && sortsOf(m)[0].props['aria-pressed'] === true &&
      !ft && !m.kids.some((el) => el?.type === 'button' && !sortsOf(m).includes(el)) && !('mkSortRefresh' in T.ZH) && !('mkSortRefresh' in T.EN), text(m.btn))
    const mAt = sortMenu(v, { catalog: { d: { keys: true, at: Date.now() - 3 * 60000, designs: [], systems: [] }, busy: false, load: () => {} } })
    check('排序菜单底行：只有一句安静的目录更新时间（role=status），没有按钮', /^目录更新于 3 分钟/.test(text(footOf(mAt))) && footOf(mAt).children.flat().every((el) => el.type === 'span' && el.props.role === 'status'), text(footOf(mAt)))
    // 右上独立刷新圆钮：紧挨排序按钮、只有图标 ↻；悬停提示「刷新目录」；点了 catalog.load(true)，刷新中转圈、aria-busy，再点不重发
    const loads = []
    const rfIdle = sortMenu(v, { catalog: { d: { keys: true, at: Date.now() - 3 * 60000, designs: [], systems: [] }, busy: false, load: (x) => loads.push(x) } }).rf
    const rfBusy = sortMenu(v, { catalog: { d: { keys: true, designs: [], systems: [] }, busy: true, load: (x) => loads.push(x) } }).rf
    rfIdle.props.onClick(); rfBusy.props.onClick()
    check('右上独立刷新圆钮（不藏在排序菜单里）：只有 ↻ 图标，提示「刷新目录」+ 目录更新时间；点了刷新；刷新中转圈、aria-busy、再点不重发',
      !!rfIdle && rfIdle.type === 'button' && rfIdle.props.className === 'ddp-btn dd-bt ghost asset-refresh' && rfIdle.children.flat().length === 1 && rfIdle.children[0].type === T.KIND_ICON.refresh &&
      rfIdle.props['data-tip'] === '刷新目录' && /^目录更新于 3 分钟/.test(rfIdle.props['data-tip-d'] || '') && rfIdle.props['aria-disabled'] === false &&
      rfBusy.props.className === 'ddp-btn dd-bt ghost asset-refresh busy' && rfBusy.props['aria-busy'] === true && rfBusy.props['aria-disabled'] === true && rfBusy.props['data-tip'] === '正在更新…' &&
      loads.join() === 'true' && T.ZH.mkRefreshCat === '刷新目录' && T.EN.mkRefreshCat === 'Refresh catalog',
      JSON.stringify({ idle: rfIdle?.props, loads }))
  }
  {
    // 有搜索词：默认最相关、显示「找到 N 套」；手动改过排序就按手动的，清空搜索后下次再搜还是最相关
    const nav = navWith({ q: '咖啡' })
    let v = view(nav)
    check('有搜索词：多出「最相关」并默认选它，按相关度排，不再多占一行「找到 N 套模板」', v.opts.props.sorts.map(([k]) => k).join() === 'relevance,new' && v.opts.props.sort === 'relevance' &&
      v.market.props.list.map((e) => e.id).join() === 'cafe,books' && !v.market.props.found)
    const m = sortMenu(v)
    check('有搜索词时排序菜单「最相关 / 最新」，圆钮提示和读屏名「排序：最相关」（默认，没有小点）', text(m.btn) === '' && m.btn.props['aria-label'] === '排序：最相关' && m.btn.props['data-tip'] === '排序：最相关' &&
      v.opts.props.def === 'relevance' && !/\bdot\b/.test(m.btn.props.className) &&
      sortsOf(m).map(text).join() === '最相关,最新' && sortsOf(m)[0].props['aria-pressed'] === true, sortsOf(m).map(text).join())
    sortsOf(m)[1].props.onClick()
    check('排序菜单点一项：换排序并收起', nav.filters.templates.sort === 'new' && nav.filters.templates.sorted === true && m.box.states[0] === false)
    v = view(nav)
    const manual = v.opts.props.sort === 'new' && v.market.props.list.map((e) => e.id).join() === 'cafe,books'
    v.input.props.onChange({ target: { value: '' } })
    v = view(nav)
    const cleared = v.opts.props.sort === 'new' && !v.opts.props.sorts.some(([k]) => k === 'relevance')
    v.input.props.onChange({ target: { value: '书' } })
    v = view(nav)
    check('搜索时手动改了排序就照手动的；清空搜索不留「最相关」，下次再搜又默认最相关', manual && cleared && v.opts.props.sort === 'relevance', JSON.stringify({ manual, cleared, sort: v.opts.props.sort }))
    nav.filters.templates = { q: '', sort: 'updated', filter: '' } // 旧版留下的「最近更新」、没有新字段
    v = view(nav)
    check('旧导航状态（sort=updated、没有 cats 等字段）回落到最新，不报错', v.opts.props.sort === 'new' && !!v.index && !idx(v).reset && !!v.market)
    nav.filters.templates = { q: '', sort: 'featured', filter: '' } // 旧版留下的「推荐」
    v = view(nav)
    check('旧导航状态 sort=featured 也回落到最新', v.opts.props.sort === 'new' && v.opts.props.sorts.some(([k]) => k === v.opts.props.sort))
    const rs = [{ item: { id: 'a', added: '2026-01-01' }, score: 2 }, { item: { id: 'b', added: '2026-02-01' }, score: 2 }, { item: { id: 'c', updated: '2026-03-01' }, score: 1 }]
    check('排序函数：最新按上架时间（没写退回更新时间）；最相关同分按时间新的在前', [...rs].sort(T.marketSort('new')).map((r) => r.item.id).join() === 'c,b,a' &&
      [...rs].sort(T.marketSort('relevance')).map((r) => r.item.id).join() === 'b,a,c' && [...rs].sort(T.marketSort('featured')).map((r) => r.item.id).join() === 'c,b,a')
  }
  {
    // 四个页签右上都是同一个排序按钮：风格 / 组件「默认 / 名称」，模板 / 设计规范「最新」（搜了加「最相关」）；各页签默认排序不同，切页签不落空
    const nav = navOf()
    let v = view(nav, null, catalog, 'styles')
    check('风格页签排序「默认 / 名称」，默认选「默认」，导航状态记 default', v.opts.props.sorts.map(([k]) => k).join() === 'default,name' && v.opts.props.sort === 'default' &&
      nav.filters.styles.sort === 'default' && v.opts.props.sorts[0][1] === 'mkSortDefault' && v.opts.props.sorts[1][1] === 'sortName')
    nav.filters.styles.sort = 'featured' // 旧版留下的
    v = view(nav, null, catalog, 'styles')
    check('风格页签旧状态 sort=featured 回落到「默认」', v.opts.props.sort === 'default')
    const comp = view(navOf(), null, catalog, 'components')
    const cm = sortMenu(comp, { local: T.makeT({})('mtBuiltin', { n: 12 }) })
    check('组件页签也有排序按钮（不再藏起来）：「默认 / 名称」，圆钮提示「排序：默认」；底行只写「本地内置 12 个组件」；本地内置没有刷新圆钮',
      comp.opts.props.sorts.map(([k]) => k).join() === 'default,name' && comp.opts.props.sort === 'default' && comp.opts.props.catalog === null &&
      text(cm.btn) === '' && sortsOf(cm).map(text).join() === '默认,名称' && text(footOf(cm)) === '本地内置 12 个组件' &&
      !cm.rf && cm.btn.props['data-tip'] === '排序：默认', text(footOf(cm)))
    const byName = sortMenu(comp, { sort: 'name' })
    check('换成非默认排序（组件按名称）：圆钮带 .dot 小点，提示和读屏名跟着变成「排序：名称」；默认那项不带点',
      comp.opts.props.def === 'default' && byName.btn.props.className === 'ddp-btn dd-bt ghost asset-sortbtn dot sel' && byName.btn.props['aria-label'] === '排序：名称' &&
      byName.btn.props['data-tip'] === '排序：名称' && !/\bdot\b/.test(cm.btn.props.className), byName.btn.props.className)
    check('组件页签底行文案接本地组件数；英文单复数', src.includes("local: tab === 'components' && motion.list ? t('mtBuiltin', { n: motion.list.length }) : ''") &&
      tE('mtBuiltin', { n: 1 }) === '1 built-in component' && tE('mtBuiltin', { n: 3 }) === '3 built-in components')
    const sys = view(navOf(), null, catalog, 'systems')
    const sm = sortMenu(sys)
    check('设计规范没搜索：排序只有「最新」，圆钮读「排序：最新」（不再读「目录」），右边有独立刷新圆钮', sys.opts.props.sorts.map(([k]) => k).join() === 'new' && sys.opts.props.sort === 'new' &&
      text(sm.btn) === '' && sm.btn.props['aria-label'] === '排序：最新' && !sm.btn.props['aria-label'].includes('目录') && sortsOf(sm).map(text).join() === '最新' && !!sm.rf && sm.rf.props['data-tip'] === '刷新目录', sm.btn.props['aria-label'])
    check('各页签默认排序：风格 / 组件 default，模板 / 设计规范 new', T.defaultSort('styles') === 'default' && T.defaultSort('components') === 'default' && T.defaultSort('templates') === 'new' && T.defaultSort('systems') === 'new')
    check('名称排序：风格按风格名、组件按组件名（中英文按当前语言）', /if \(sort === 'name' && \(tab === 'styles' \|\| tab === 'components'\)\) \{/.test(src) &&
      src.includes("const nm = (r) => String((tab === 'styles' ? r.style : r.item)[lang === 'zh' ? 'zh' : 'en'] || '')"))
    // 搜不到：底下「到别的页签搜」把搜索词带过去，各自用自己的默认排序
    const miss = navWith({ q: 'zzz不存在' })
    v = view(miss)
    const next = findRaw(v.pt.props.content, (el) => el.props?.className === 'dd-chips asset-next')
    const go = (label) => next.children.flat().filter(Boolean).flat().find((b) => b.type === 'button' && text(b).includes(label)).props.onClick()
    go('风格'); go('设计规范')
    check('搜不到时带词去风格 / 设计规范：风格排序 default、设计规范 new，都在各自的排序项里', miss.filters.styles.sort === 'default' && miss.filters.styles.q === 'zzz不存在' && miss.filters.systems.sort === 'new' &&
      view(miss, null, catalog, 'styles').opts.props.sort === 'default' && view(miss, null, catalog, 'systems').opts.props.sorts.some(([k]) => k === miss.filters.systems.sort), JSON.stringify(miss.filters))
  }
  {
    // 四个页签第二行同一个样子：模板按类型、风格按气质（深浅看底色亮度）、组件按分类、设计规范按第一个行业（新）
    const sysCat = { ...catalog, systems: [
      { id: 's1', type: 'system', title: { zh: '甲', en: 'A' }, categories: ['saas', 'food'], added: '2026-01-01' },
      { id: 's2', type: 'system', title: { zh: '乙', en: 'B' }, categories: ['saas'], added: '2026-02-01' },
      { id: 's3', type: 'system', title: { zh: '丙', en: 'C' }, categories: ['food'], added: '2026-03-01' },
      { id: 's4', type: 'system', title: { zh: '丁', en: 'D' }, categories: ['retail'], added: '2026-04-01' },
      { id: 's5', type: 'system', title: { zh: '戊', en: 'E' }, added: '2026-05-01' }] }
    const nav = navOf()
    let v = view(nav, null, sysCat, 'systems')
    let x = idx(v)
    check('设计规范的索引按第一个行业分：多的在前、同数按词表顺序；读屏名「行业」；右边没有深浅 / 行业 / 风格', x.left.props['aria-label'] === '行业' &&
      x.tabs.map((b) => dk(b) + ':' + (b.props['aria-label'] || '')).join() === ':全部（5）,saas:工具软件（2）,food:餐饮（1）,retail:零售电商（1）' && !x.right,
      x.tabs.map((b) => dk(b) + ':' + b.props['aria-label']).join())
    x.tabs.find((b) => dk(b) === 'saas').props.onClick()
    v = view(nav, null, sysCat, 'systems')
    x = idx(v)
    check('设计规范选一个行业：只剩这个行业打头的，右边只有「重置」', v.market.props.list.map((e) => e.id).join() === 's2,s1' && x.rk.length === 1 && !!x.reset && !x.tone)
    nav.filters.systems.filter = 'gone'
    x = idx(view(nav, null, sysCat, 'systems'))
    check('设计规范：选着的行业已不在目录里也留在行里（数量 0，可点「全部」回去）', x.tabs.map(dk).join() === ',saas,food,retail,gone' && text(x.tabs[4]) === 'gone0')
    check('☀ / ☾ 深浅开关整个删掉（容易被当成设计台的主题开关）：没有 tone 状态、styleDark、idx-tone 样式和 fTone 文案', !('styleDark' in T) &&
      !/idx-tone|toneTab|toneCtl|darkOf|styleDark/.test(src) && !('fTone' in T.ZH) && !('fTone' in T.EN) && !/tone/.test(T.AssetIndex.toString()))
    check('风格的维度叫「气质」、组件叫「分类」', T.ZH.fMood === '气质' && T.ZH.fCat === '分类' && T.EN.fMood === 'Mood' && T.EN.fCat === 'Category')
  }
  {
    // 叠加筛选：类型 + 行业多选 + 风格；0 个的页签灰掉（正选着的不灰）；「重置」一次清空
    const nav = navWith({ cats: ['saas', 'home'] })
    const v = view(nav)
    const x = idx(v)
    const tab = (k) => x.tabs.find((b) => dk(b) === k)
    check('叠加条件后命中 0 的类型页签灰掉（顺序不跟着条件变），「全部」和有命中的不灰', x.tabs.map(dk).join() === ',web,miniprogram,slides,desktop,embedded' && tab('desktop').props.disabled === false && tab('embedded').props.disabled === false &&
      tab('web').props.disabled === true && tab('').props.disabled === false && text(tab('')) === '全部2')
    check('条件生效时筛选命中 2 套（命中数在页签旁已显示，不再重复一行）', v.market.props.list.map((e) => e.id).sort().join() === 'admin,ha' && !v.market.props.found)
    check('右边没有深浅开关，只有行业 / 风格 / 重置', !x.tone && x.rk.map((el) => el.props.className || el.props.cls).join() === 'cat,style,idx-reset')
    check('「行业 ▾」选了两个：写「工具软件 +1」并加重，读屏名「行业：已选 2 项」', trig(x.cat) === '工具软件 +1' && x.cat.props.trigger.cls === 'idx-trig active' &&
      x.cat.props.trigger.attrs['aria-label'] === '行业：已选 2 项' && x.cat.props.trigger.attrs['data-facet'] === 'industry', trig(x.cat))
    itemsOf(x.cat).find((b) => dk(b) === 'saas').props.onClick()
    check('行业弹层里点掉一个：只去掉它', nav.filters.templates.cats.join() === 'home')
    nav.filters.templates.filter = 'embedded'; nav.filters.templates.style = 'tech'
    const r = idx(view(nav)).reset
    r.props.onClick({ currentTarget: { closest: () => null } })
    check('「重置」：类型、行业、风格全清，搜索词不动', r.type === 'button' && nav.filters.templates.cats.length === 0 && !nav.filters.templates.style &&
      !nav.filters.templates.filter && nav.filters.templates.q === '' && !idx(view(nav)).reset)
    const legacy = view(navWith({ dark: 'dark' }))
    check('旧导航状态里留着深浅（dark: dark）：不再起作用，照样列全部、不出「重置」', legacy.market.props.list.length === designs.length && !idx(legacy).reset && !legacy.market.props.found)
  }
  {
    // 右边细分：行业多选勾选列表（停在弹层里方便多选）、风格三色条单选（选完收起）；数量都是叠上其他条件后的命中数
    // 多加几套让各行业 / 风格数量拉开：家居 3、宠物 3，其余 1；可爱 4、科技 2，其余 1
    const more = [
      D('bistro', { title: { zh: '猫咖', en: 'Cat cafe' }, categories: ['pets'], style: 'cute', added: '2026-06-01' }),
      D('kennel', { title: { zh: '宠物寄养', en: 'Kennel' }, kind: 'app', categories: ['pets', 'home'], style: 'cute', added: '2026-05-01' }),
      D('lamp', { title: { zh: '灯光', en: 'Lights' }, categories: ['home'], style: 'cute', dark: true, added: '2026-04-01' }),
    ]
    const cat2 = { ...catalog, designs: [...designs, ...more] }
    const at = (nav) => idx(view(nav, null, cat2))
    let x = at(navWith({}))
    const names = (p) => itemsOf(p).map((b) => dk(b) + ':' + text(findRaw(b, (el) => el.type === 'em')))
    check('行业弹层：两列勾选列表按数量降序、同数保原顺序；每行勾选框 + 名字 + 右对齐数量', names(x.cat).join() === 'home:3,pets:3,food:1,retail:1,saas:1,business:1' &&
      x.cat.props.menuCls === 'checks' && x.cat.props.label === '行业' &&
      itemsOf(x.cat).every((b) => b.type === 'button' && findRaw(b, (el) => el.props?.className === 'ck') && b.props['aria-pressed'] === false), names(x.cat).join())
    const nav = navWith({ style: 'tech' })
    x = at(nav)
    check('叠上风格：0 套的行业直接隐藏', names(x.cat).join() === 'saas:1,home:1', names(x.cat).join())
    let closed = 0
    itemsOf(x.cat, () => closed++)[1].props.onClick()
    check('点一行即时勾选，弹层不收（方便多选）', nav.filters.templates.cats.join() === 'home' && closed === 0)
    nav.filters.templates.cats = ['home', 'food']
    x = at(nav)
    check('已选中但 0 套的行业保留在末尾（方便取消），勾选态打勾', names(x.cat).join() === 'saas:1,home:1,food:0' &&
      itemsOf(x.cat).filter((b) => b.props['aria-pressed']).map(dk).join() === 'home,food' &&
      itemsOf(x.cat).filter((b) => b.props['aria-pressed']).every((b) => findRaw(b, (el) => el.type === T.KIND_ICON.check)), names(x.cat).join())
    nav.filters.templates.cats = ['retail']
    x = at(nav)
    check('「行业 ▾」单选写行业名', trig(x.cat) === '零售电商' && x.cat.props.trigger.attrs['aria-label'] === '行业：零售电商')
    // 风格：三色条，降序，0 套隐藏，单选并收起
    nav.filters.templates = { q: '', sort: 'new', filter: '', cats: [], style: '' }
    x = at(nav)
    const ids = (p) => itemsOf(p).map((b) => dk(b) + ':' + text(findRaw(b, (el) => el.type === 'em')))
    const warm = T.STYLES.find((s) => s.id === 'warm')
    const strip = (b) => findRaw(b, (el) => el.props?.className === 'sw3').children.flat().map((i) => i.props.style.background)
    check('风格弹层：按数量降序（同数保自带风格顺序）', ids(x.style).join() === 'cute:4,tech:2,warm:1,editorial:1,swiss:1' && x.style.props.menuCls === 'swatches', ids(x.style).join())
    check('每一项：bg / primary / accent 三色条 + 名称 + 数量', itemsOf(x.style).every((b) => strip(b).length === 3 && strip(b).every((c) => /^#[0-9a-f]{6}$/.test(c))) &&
      strip(itemsOf(x.style).find((b) => dk(b) === 'warm')).join() === [warm.c.bg, warm.c.primary, warm.c.accent].map((c) => c.toLowerCase()).join())
    nav.filters.templates.cats = ['saas']
    x = at(nav)
    check('叠上行业：0 套的风格直接隐藏', ids(x.style).join() === 'tech:1', ids(x.style).join())
    closed = 0
    itemsOf(x.style, () => closed++)[0].props.onClick()
    check('点一个风格：选中并收起弹层', nav.filters.templates.style === 'tech' && closed === 1)
    x = at(nav)
    const sw = findRaw(x.style.props.trigger.kids, (el) => el.props?.className === 'sw')
    check('「风格 ▾」选了：8px 小色块 + 风格名并加重', trig(x.style) === '专业科技' && x.style.props.trigger.attrs['aria-label'] === '风格：专业科技' &&
      x.style.props.trigger.cls === 'idx-trig active' && /^#[0-9a-f]{6}$/i.test(sw?.props.style.background || ''))
    const sel = itemsOf(x.style).find((b) => b.props['aria-pressed'])
    check('风格弹层：已选的打亮', dk(sel) === 'tech' && sel.props.className === 'sel')
    sel.props.onClick()
    check('再点已选风格就取消', nav.filters.templates.style === '')
    nav.filters.templates = { q: '', sort: 'new', filter: 'desktop', cats: ['food'], style: '' }
    x = at(nav)
    check('叠上其他条件后风格一个不剩：「风格 ▾」整个不出现（不留一个点不动的入口）', !x.style && !!x.cat && !!x.reset)
  }
  {
    // 弹层本身（更多 / 行业 / 风格共用 IdxPop）：触发按钮 aria-haspopup=dialog + aria-expanded；开着是 role=dialog 的菜单、方向键可走；选完收起
    const ce = react.createElement
    const box = { states: [true], at: 0 }
    const props = { cls: 'cat', label: '行业', menuCls: 'checks', trigger: { cls: 'idx-trig', attrs: { 'data-facet': 'industry' }, kids: ['行业'] },
      render: (close) => [ce('button', { key: 'a', type: 'button', onClick: close }, 'A')] }
    let tree
    hookRun = box
    try { tree = T.IdxPop(props) } finally { hookRun = null }
    const btn = tree.children[0]
    const menu = tree.children.flat().find((el) => el && typeof el.type === 'function').children[0]
    check('弹层：触发按钮带 aria-haspopup=dialog / aria-expanded，开着时加 open；菜单 role=dialog、带读屏名、方向键走 menuKeys', tree.props.className === 'idx-pop cat' &&
      btn.props['aria-haspopup'] === 'dialog' && btn.props['aria-expanded'] === true && btn.props.className === 'idx-trig open' && btn.props['data-facet'] === 'industry' &&
      menu.props.role === 'dialog' && menu.props['aria-label'] === '行业' && menu.props.className === 'ddp-menu idx-menu checks' && typeof menu.props.onKeyDown === 'function')
    menu.children.flat()[0].props.onClick()
    check('弹层里的 close()：收起', box.states[0] === false)
    btn.props.onClick()
    const shut = { states: [false], at: 0 }
    let closedTree
    hookRun = shut
    try { closedTree = T.IdxPop(props) } finally { hookRun = null }
    closedTree.children[0].props.onClick()
    check('点触发按钮：开着就关、关着就开；关着时不渲染菜单', box.states[0] === false && shut.states[0] === true && closedTree.children[0].props['aria-expanded'] === false &&
      closedTree.children[0].props.className === 'idx-trig' && !closedTree.children.flat().find((el) => el && typeof el.type === 'function').props.on)
    // 主维度超过 6 个：只露前 4 个，其余收进「更多 N ▾」（两列、右对齐数量）；从更多里选中的那个露在行里
    const g = [['a', 'A', 5], ['b', 'B', 4], ['c', 'C', 3], ['d', 'D', 2], ['e', 'E', 1], ['f', 'F', 1], ['h', 'H', 0]]
    const picked = []
    const render = (value) => {
      const tr = T.AssetIndex({ t, dim: '类型', groups: g, value, total: 16, onPick: (k) => picked.push(k), tone: null, facets: null, onReset: null })
      const lk = tr.children.flat()[0].children.flat().filter(Boolean)
      return { tr, tabs: lk.filter((el) => el.type === 'button'), more: lk.find((el) => el.type === T.IdxPop) }
    }
    let r = render('')
    let closed = 0
    const items = r.more.props.render(() => closed++)
    check('超过 6 个：前 4 个 + 「更多 3 ▾」，读屏名「更多（还有 3 项）」；没有右边细分时第二块不渲染', T.IDX_TOP === 4 && T.IDX_ALL === 6 &&
      r.tabs.map(dk).join() === ',a,b,c,d' && r.more.props.trigger.cls === 'idx-more' && text(r.more.props.trigger.kids) === '更多3' &&
      r.more.props.trigger.attrs['aria-label'] === '更多（还有 3 项）' && r.more.props.menuCls === 'cols' && r.tr.children.flat()[1] === null)
    check('「更多」弹层：两列、名字 + 右边数量，0 个的灰掉', items.map((b) => dk(b) + ':' + text(b.children[0]) + ':' + text(b.children[1])).join() === 'e:E:1,f:F:1,h:H:0' &&
      items.map((b) => b.props.disabled).join() === 'false,false,true')
    items[1].props.onClick()
    check('从「更多」里点一个：选它并收起', picked.join() === 'f' && closed === 1)
    r = render('f')
    check('选中的那个露在行里（加粗带数），「更多」加 has 标记', r.tabs.map(dk).join() === ',a,b,c,d,f' && r.tabs[5].props.className === 'idx-tab on' && text(r.tabs[5]) === 'F1' &&
      r.more.props.trigger.cls === 'idx-more has')
    check('不超过 6 个就全露、没有「更多」', !T.AssetIndex({ t, dim: '类型', groups: g.slice(0, 6), value: '', total: 16, onPick: () => {} }).children.flat()[0].children.flat().some((el) => el && el.type === T.IdxPop))
    {
      // 永远一行：按真实宽度量能露几个页签（460 / 580 / 720 / 960 栏宽），选中页签、出「重置」不改变露几个；从「更多」里选中的挤出一个
      const W = { allW: 56, widths: [44, 40, 54, 44, 40, 52, 48], moreW: 50, gap: 18 }
      const R = { rightW: 170, gap: 16, rightGap: 10, resetW: 36 }
      const fitAt = (barW, x = {}) => T.indexFitCount({ ...W, avail: T.indexAvail({ barW, ...R, ...x }), ...x })
      const counts = [460, 580, 720, 960].map((w) => fitAt(w))
      const rowW = (k) => W.allW + W.widths.slice(0, k).reduce((a, b) => a + b + W.gap, 0) + (k < W.widths.length ? W.gap + W.moreW : 0)
      check('索引一行：460 露 1 个、580 露 3 个、720 露 5 个、960 全露（没有「更多」）；露出来的连「更多」都放得下', counts.join() === '1,3,5,7' &&
        [460, 580, 720, 960].every((w, k) => rowW(counts[k]) <= T.indexAvail({ barW: w, ...R })), counts.join())
      check('索引一行：「重置」和命中数先留位置；点了页签、出了「重置」（右边块变宽）露几个不变', T.RESET_RESERVE === 44 && T.BADGE_RESERVE === 26 &&
        [460, 580, 720, 960].every((w) => T.indexAvail({ barW: w, ...R }) === T.indexAvail({ barW: w, ...R, rightW: R.rightW + R.rightGap + R.resetW, hasReset: true })) &&
        T.indexAvail({ barW: 600, gap: 16, resetW: 36 }) === T.indexAvail({ barW: 600, gap: 16, rightW: 36, resetW: 36, hasReset: true }) &&
        T.indexAvail({ barW: 600, gap: 16 }) === 600 - 44 - 16 - 26)
      const pickedFar = T.indexFitCount({ ...W, avail: T.indexAvail({ barW: 720, ...R }), picked: 6 })
      check('索引一行：从「更多」里选中第 7 个，它露在行里、再挤一个进「更多」（720 栏宽 5 → 4）', pickedFar === 4 && T.indexFitCount({ ...W, avail: T.indexAvail({ barW: 720, ...R }), picked: 2 }) === 5, String(pickedFar))
      check('索引一行：变宽要多出 8px 才多露一个（不在临界点来回跳）；量不到（宽 0）照全露交给兜底', T.IDX_HYST === 8 &&
        T.indexFitCount({ ...W, avail: rowW(5) + 3, was: 4 }) === 4 && T.indexFitCount({ ...W, avail: rowW(5) + 8, was: 4 }) === 5 && T.indexFitCount({ ...W, avail: rowW(5) + 3 }) === 5 &&
        T.indexFitCount({ ...W, avail: 0 }) === 7 && T.indexFitCount({ ...W, avail: 10 }) === 0)
      check('索引一行：样式 nowrap、ruler 藏起来、窄栏细分触发器限宽', /\.ddp \.asset-index>\.idx-measure\{[^}]*height:0;overflow:hidden;visibility:hidden/.test(T.STYLE) &&
        /@container \(max-width:520px\)\{[^\n]*\.ddp \.asset-index \.idx-trig\{max-width:112px\}/.test(T.STYLE))
      const ruler = T.AssetIndex({ t, dim: '类型', groups: g, value: '', total: 16, onPick: () => {}, onReset: null }).children.flat()[2]
      const findAll = (el, ok, out = []) => { findEl(el, (x) => { if (ok(x)) out.push(x); return false }); return out }
      check('索引一行：读屏不念的量尺里有全部页签（含「全部」）、「更多」和「重置」', ruler?.props.className === 'idx-measure' && ruler.props['aria-hidden'] === true &&
        findAll(ruler, (el) => /idx-tab/.test(el.props?.className || '')).length === g.length + 1 && !!findAll(ruler, (el) => el.props?.className === 'idx-more').length &&
        !!findAll(ruler, (el) => el.props?.className === 'idx-reset').length)
    }
    check('旧的两级筛选菜单代码删干净：没有 TplFacets / 子页返回 / Esc 回根页', !('TplFacets' in T) && !/data-esc-back|asset-fback|asset-fhead|function TplFacets|function AssetFilterChips/.test(src))
  }
  {
    // 选项菜单：首次市场请求失败时风格页仍能重试刷新；三色调色板只认合法色值
    check('风格信息带三色调色板（只认合法色值）', JSON.stringify(T.tplStyleInfo(t, catalog, 'warm').c) === JSON.stringify({ bg: '#f6efe6', primary: '#a9542a', accent: '#5e7a4a' }) &&
      JSON.stringify(T.tplStyleInfo(t, { styles: [{ id: 'c1', title: { zh: '社区', en: 'Comm' }, style: { c: { bg: 'url(x)', primary: '#123', accent: 'red' } } }] }, 'c1').c) === JSON.stringify({ bg: '', primary: '#112233', accent: '' }))
  }
  {
    // 顶栏一行还是两行：按真实宽度算（页签自然宽 + 选项按钮 + 间距 + 搜索框 180px），16px 迟滞；量不到布局时按兜底阈值
    const C = T.assetBarCompact
    const zh = { segW: 364, optsW: 72, gap: 8, lang: 'zh' } // 中文四个页签（带图标和数字）+ 排序按钮
    check('侧边栏 560 / 600px（栏宽减去两边 16px）中文搜索框收成 🔍（顶栏仍一行），保证展开后的搜索够宽', C({ ...zh, w: 560 - 32 }) && C({ ...zh, w: 600 - 32 }) && C({ ...zh, w: 531 - 32 }))
    check('大屏单行：放得下时一行，且搜索框至少 180px', !C({ ...zh, w: 1000 }) && !C({ ...zh, w: 632 }) &&
      [632, 700, 800, 1200].every((w) => C({ ...zh, w }) || w - zh.segW - zh.optsW - 2 * zh.gap >= 180) && [...Array(900).keys()].map((i) => i + 300).every((w) => C({ ...zh, w }) || w - zh.segW - zh.optsW - 2 * zh.gap >= 180))
    check('16px 迟滞：进两行看 w < need，退回一行要 w ≥ need + 16', C({ ...zh, w: 631 }) && !C({ ...zh, w: 632 }) && C({ ...zh, w: 640, was: true }) && C({ ...zh, w: 647, was: true }) && !C({ ...zh, w: 648, was: true }))
    check('排序按钮还没挂上（量到 0）：只算页签 + 搜索框', !C({ segW: 364, optsW: 0, gap: 8, lang: 'zh', w: 552 }) && C({ segW: 364, optsW: 0, gap: 8, lang: 'zh', w: 551 }))
    check('量不到布局（单测 segW=0）按兜底阈值：中文 680、英文 780', C({ w: 600, lang: 'zh' }) && !C({ w: 680, lang: 'zh' }) && C({ w: 700, lang: 'en' }) && !C({ w: 780, lang: 'en' }) && C({ w: 690, lang: 'zh', was: true }))
    check('排序改成 30px 纯图标钮后（☰ ↻ 共 62px）：默认 580 侧栏（栏宽 548）搜索收成 🔍，860 宽栏（栏宽约 812）搜索框留在第一行', C({ ...zh, optsW: 62, w: 548 }) && !C({ ...zh, optsW: 62, w: 812 }) && !C({ ...zh, optsW: 62, w: 622 }) && C({ ...zh, optsW: 62, w: 621 }))
    const TT = T.assetBarTight, one = { segW: 360, tightW: 290, tighterW: 220, optsW: 62, gap: 8 } // 🔍 ☰ ↻ 三颗 + 间距 = 8 + 30 + 2 + 62 = 102
    check('收成 🔍 后第一行：页签 + 🔍 ☰ ↻ 排得下就原样（0）；去掉页签图标才排得下（1）；再收没选中的数字才排得下（2）；还不够右边三颗换行（3）',
      TT({ ...one, w: 548 }) === 0 && TT({ ...one, w: 462 }) === 0 && TT({ ...one, w: 461 }) === 1 && TT({ ...one, w: 392 }) === 1 && TT({ ...one, w: 391 }) === 2 &&
      TT({ ...one, w: 322 }) === 2 && TT({ ...one, w: 321 }) === 3)
    check('收紧 / 换行也有 16px 迟滞：退回上一级要多空出 16px；量不到布局（segW=0）交给 CSS 兜底；没量到 tighterW 时按上一级；没有排序刷新时只算 🔍',
      TT({ ...one, w: 477, was: 1 }) === 1 && TT({ ...one, w: 478, was: 1 }) === 0 && TT({ ...one, w: 407, was: 2 }) === 2 && TT({ ...one, w: 408, was: 2 }) === 1 &&
      TT({ ...one, w: 337, was: 3 }) === 3 && TT({ ...one, w: 338, was: 3 }) === 2 && TT({ ...one, w: 600, was: 3 }) === 0 &&
      TT({ w: 300, lang: 'zh' }) === 0 && TT({ segW: 360, tightW: 290, optsW: 62, gap: 8, w: 391 }) === 3 && TT({ segW: 360, tightW: 290, optsW: 0, gap: 8, w: 398 }) === 0 && TT({ segW: 360, tightW: 290, optsW: 0, gap: 8, w: 397 }) === 1)
    const ab = src.slice(src.indexOf('function AssetBrowser'), src.indexOf('function libraryNavigation'))
    check('顶栏测量：不再写死 530 / 680，量页签每个按钮 + 排序按钮，MutationObserver + syncOpts 兜底按钮延迟挂载，排序项数变了重量、切页重置迟滞',
      !/clientWidth <= \(lang === 'en' \? 680 : 530\)/.test(src) && ab.includes('[...seg.children]') && ab.includes("querySelector(':scope > .asset-options')") &&
      ab.includes('MutationObserver') && ab.includes('syncOpts()') && ab.includes("}, [lang, cur, tab, counts.join(','), sorts.length])") && ab.includes('prevTab.current !== tab'))
    check('四个页签吸顶栏都挂同一个排序按钮（按页签换 key 重挂）；第二行索引不进吸顶栏', ab.includes('h(AssetOptions, { key: tab, t, sorts, sort, def: autoSort, setSort, catalog: hasMarket ? catalog : null,') &&
      ab.includes('!cur && index,') && !/hasOpts|activeRow|asset-inline-filters/.test(ab))
    check('无选项按钮时（兜底）非 compact 顶栏切两列网格，不多扣第二个间距',
      /\.ddp-assetbrowser>\.ddp-mkbar:not\(\.compact\):not\(:has\(>\.asset-options\)\)\{grid-template-columns:minmax\(0,max-content\) minmax\(0,1fr\)\}/.test(T.STYLE))
    let movedTo = ''
    const zx = idx(view(navWith({ q: '不存在的词', cats: ['food'] })))
    const foodBtn = itemsOf(zx.cat).find((b) => dk(b) === 'food')
    foodBtn.props.onClick({ currentTarget: { nextElementSibling: null, previousElementSibling: { focus: () => { movedTo = 'prev' } } } })
    check('行业弹层取消 0 套已选项（节点会消失）：先挪焦点到相邻项，不掉到 body', movedTo === 'prev')
    // 多屏/单屏作品封面裂图兜底：市场模板回退现成封面 mthumb，再挂则显示类型插画、背面隐藏破图图标
    const wt = T.WorkThumbs({ w: { id: '7c2f7a05225c7418', exists: true, thumb: 'abc', updated: 1, screens: 2, kind: 'web', trust: 'market', from: { id: 'orderg-x__ha', rev: 'r1' } } })
    check('多屏市场作品传 mthumb 兜底给 PaperStack', wt.type === T.PaperStack && wt.props.fallback === '/dsh-design-studio/api/mthumb?id=orderg-x__ha&r=r1')
    const psHooks = { states: [true, false], at: 0 }
    let ps
    hookRun = psHooks
    try { ps = T.PaperStack({ kind: 'web', srcs: ['/a.jpg', '/b.jpg'], fallback: '/fb.webp' }) } finally { hookRun = null }
    const [frontImg, backImg] = ps.children.flat().map((el) => el.children[0])
    const fakeFront = { _src: '/a.jpg', getAttribute: () => fakeFront._src, set src(v) { this._src = v }, style: {} }
    frontImg.props.onError({ currentTarget: fakeFront })
    check('PaperStack 第一张裂图时先切到 fallback 封面', fakeFront._src === '/fb.webp' && psHooks.states[1] === false)
    frontImg.props.onError({ currentTarget: fakeFront })
    check('PaperStack 连 fallback 也裂时切成类型插画，绝不露破图', psHooks.states[1] === true)
    let psDead
    hookRun = { states: [true, true], at: 0 }
    try { psDead = T.PaperStack({ kind: 'web', srcs: ['/a.jpg', '/b.jpg'], fallback: '/fb.webp' }) } finally { hookRun = null }
    check('PaperStack frontDead 后第一张渲染 dd-art 插画', psDead.children[0].children[0].props.className.includes('dd-art'))
    const fakeBack = { style: {} }
    backImg.props.onError({ currentTarget: fakeBack })
    check('PaperStack 背面叠卡裂图时隐藏破图图标', fakeBack.style.visibility === 'hidden')
  }
  {
    // 快速预览：点卡片封面开浮层（不换路由），上一套 / 下一套、第几套，键盘
    const nav = navOf()
    const v = view(nav)
    const hooks = { states: [] }
    const v2 = view(nav, hooks)
    const tree2 = v2.market.type(v2.market.props)
    const cafeCard = findComp(tree2, 'AssetCard') && (() => { let c = null; const walk = (el) => { if (!el || typeof el !== 'object' || c) return; if (Array.isArray(el)) return el.forEach(walk); if (el.type?.name === 'AssetCard' && el.props.id === 'cafe') c = el; walk(el.props?.children); (el.children || []).forEach(walk) }; walk(tree2); return c })()
    const marker = { tag: 'card' }
    cafeCard.props.onOpen({ currentTarget: marker })
    const peekSet = hooks.states.find((x) => x && typeof x === 'object' && x.tab === 'templates' && 'from' in x)
    check('点模板卡片：开快速预览（记下从哪张卡开的），不改详情路由', peekSet && peekSet.tab === 'templates' && peekSet.id === 'cafe' && peekSet.from === 'cafe' && peekSet.el === marker && !nav.focus.templates && !v.peek)
    const list = designs.slice(0, 3)
    const calls = []
    const qp = T.QuickPeek({ t, list, id: 'books', onGo: (id) => calls.push('go:' + id), onClose: () => calls.push('close'), onUseTpl: (e) => calls.push('use:' + e.id), onPutMarket: () => {}, onSay: () => {} })
    const box = qp.children[0]
    const detail = box.children[0]
    const navBtns = (n) => { const out = []; findEl(n, (el) => { if (el.type === 'button') out.push(el); return false }); return out }
    const byCls = (n, c) => navBtns(n).find((b) => String(b.props.className || '').split(' ').includes(c))
    const fav0 = { saved: null, add: {}, onSay: () => {} }
    const render = (props) => T.MarketDetail({ ...props, favorite: fav0 })
    check('浮层：整块铺满的对话框，里面直接是 MarketDetail（第 2 / 3 套、能上下翻；不按 id 重挂，换套原地平滑切）', box.props.role === 'dialog' && box.props['aria-modal'] === true && box.children.length === 1 &&
      detail.type === T.MarketDetail && detail.props.key == null && detail.props.e.id === 'books' && !!detail.props.peek && detail.props.seq.at === 1 && detail.props.seq.n === 3 && typeof detail.props.seq.go === 'function')
    {
      // 只有一条吸顶头：左「← 返回」（Esc，关浮层），右上一套 / 下一套在展台条上；不再有第二条导航和 ×
      const closes = []
      const qpC = T.QuickPeek({ t, list, id: 'books', onGo: (id) => closes.push('go:' + id), onClose: () => closes.push('close'), onUseTpl: () => {}, onPutMarket: () => {}, onSay: () => {} })
      const tree = render(qpC.children[0].children[0].props)
      const heads = []; findEl(tree, (el) => { if (el.type === 'header') heads.push(el); return false })
      const back = byCls(tree, 'qback'), prev = byCls(tree, 'dr-prev'), next = byCls(tree, 'dr-next')
      back.props.onClick(); prev.props.onClick(); next.props.onClick()
      check('快速预览：一条吸顶头 .dr-hd，[<] 返回只有图标（悬停提示 / 读屏名「返回」+ 快捷键说明）、带 Esc 调 onClose；展台条上一套 / 下一套念第几套、调 onGo', heads.length === 1 && heads[0].props.className === 'dr-hd' &&
        text(back) === '' && back.props['data-tip'] === '返回' && back.props['aria-label'] === '返回 — ' + t('peekKeys') && back.props['aria-keyshortcuts'] === 'Escape' && !byCls(tree, 'qx') && !byCls(tree, 'qprev') &&
        !prev.props.disabled && !next.props.disabled && /第 2 \/ 3 套/.test(prev.props['aria-label'] || prev.props['data-tip'] || '') && prev.props['aria-keyshortcuts'] === 'ArrowUp' && next.props['aria-keyshortcuts'] === 'ArrowDown' &&
        closes.join() === 'close,go:cafe,go:admin', closes.join() + ' ' + JSON.stringify(prev.props))
      const S2 = T.STYLE
      check('快速预览样式：铺满面板（不再是居中小框）、头吸顶 + 毛玻璃、详情自己滚', /\.ddp \.ddp-qview\{position:absolute;inset:0;[^}]*overflow:hidden/.test(S2) &&
        /\.ddp \.dr-hd\{position:sticky;top:0;z-index:6;[^}]*backdrop-filter:blur\(16px\)/.test(S2) && /\.ddp \.ddp-qbox>\.ddp-mkd\{[^}]*overflow:auto/.test(S2) &&
        /\.ddp \.dr-hd \.dd-bt\.qback\{[^}]*box-shadow:inset 0 0 0 1px var\(--dd-line2\)/.test(S2) && !/qnav/.test(S2))
      // 相关模板点进来不在当前列表里：从整份目录里找，照样打开（不渲染空白）；这时不显示上一套 / 下一套
      const far = { ...designs[0], id: 'far-away' }
      const qpFar = T.QuickPeek({ t, list, id: 'far-away', allDesigns: [...designs, far], onGo: () => {}, onClose: () => {}, onUseTpl: () => {}, onPutMarket: () => {}, onSay: () => {} })
      const dFar = qpFar && qpFar.children[0].children[0]
      const tFar = dFar && render(dFar.props)
      check('相关模板不在当前列表里：从整份目录找到照样打开，不给上一套 / 下一套', !!dFar && dFar.props.e === far && dFar.props.seq === null && !byCls(tFar, 'dr-prev') && !byCls(tFar, 'dr-next'))
    }
    const ev = (key, target = { closest: () => null }, extra = {}) => ({ key, target, ...extra, defaultPrevented: false, preventDefault() { this.dp = true; this.defaultPrevented = true }, stopPropagation() { this.sp = true } })
    detail.props.peek.current = { n: 3, step: (d) => calls.push('step:' + d), use: () => calls.push('use') }
    const keys = ['j', 'k', 'ArrowDown', 'ArrowUp', 'ArrowRight', 'ArrowLeft', 'Enter'].map((k) => { const e = ev(k); box.props.onKeyDown(e); return e })
    check('键盘：j / ↓ 下一套，k / ↑ 上一套，← → 换屏，Enter 用这个开始，都拦下默认行为', calls.join() === 'go:admin,go:cafe,go:admin,go:cafe,step:1,step:-1,use' && keys.every((e) => e.dp && e.sp), calls.join())
    calls.length = 0
    box.props.onKeyDown(ev('Enter', { closest: (sel) => sel.includes('button') ? {} : null }))
    box.props.onKeyDown(ev('ArrowDown', { closest: (sel) => sel.includes('input') ? {} : null }))
    box.props.onKeyDown(ev('j', { closest: () => null }, { metaKey: true }))
    check('焦点在按钮上的 Enter 交给按钮、输入框里的方向键不抢、带修饰键的不管', calls.length === 0, calls.join())
    const esc = ev('Escape')
    box.props.onKeyDown(esc)
    check('Esc 关浮层并拦下（不让素材库自己的 Esc 把整页关掉）', calls.join() === 'close' && esc.dp && esc.sp)
    calls.length = 0
    await detail.props.onUseTpl(list[1])
    check('浮层里点「用这个开始」：成功后再收起浮层', calls.join() === 'use:books,close', calls.join())
    const failCalls = []
    const qpFail = T.QuickPeek({ t, list, id: 'books', onGo: () => {}, onClose: () => failCalls.push('close'), onUseTpl: async () => { failCalls.push('use'); return false }, onPutMarket: () => {}, onSay: () => {} })
    await qpFail.children[0].children[0].props.onUseTpl(list[1], '/bad')
    check('浮层里点「用这个开始」失败（如路径非法）：留在浮层里不关', failCalls.join() === 'use', failCalls.join())
    const firstNav = render(T.QuickPeek({ t, list, id: 'cafe', onGo: () => {}, onClose: () => {} }).children[0].children[0].props)
    check('第一套：上一套灰掉，下一套能点（返回一直能点）', byCls(firstNav, 'dr-prev').props.disabled === true && byCls(firstNav, 'dr-next').props.disabled === false &&
      !byCls(firstNav, 'qback').props.disabled)
    check('不在列表里的那套：不渲染浮层', T.QuickPeek({ t, list, id: 'gone', onGo: () => {}, onClose: () => {} }) === null)
  }
  {
    // MarketDetail 在快速预览里：把屏数 / 换屏 / 用这个开始报给浮层；卸掉后的旧详情晚回来的「实时预览」不再动状态
    const peek = { current: null }
    const used = []
    const e = designs[0]
    T.MarketDetail({ t, e, favorite: { saved: null, add: {}, onSay: () => {} }, onBack: () => {}, onUseTpl: (x) => used.push(x.id), onPutMarket: () => {}, onSay: () => {}, peek })
    peek.current.use()
    check('详情把共几屏和「用这个开始」报给浮层', peek.current.n === 0 && typeof peek.current.step === 'function' && used.join() === 'cafe')
    // 真跑 effect（含清理）：开实时预览 → 卸掉 → 回包到了也不 setLive / 不提示
    const box = { states: [], at: 0 }, fx = { deps: [], at: 0, queue: [] }, refs = [], cleanups = []
    const realFetch = globalThis.fetch
    let reply
    globalThis.fetch = (url) => String(url).endsWith('mlive') ? new Promise((ok) => { reply = ok }) : Promise.resolve({ ok: true, json: async () => (String(url).includes('mstage') ? { shots: ['a.jpg'] } : { items: [] }) })
    const said = []
    const prev = [keptRefs, keptAt]
    let tree
    try {
      hookRun = box; fxRun = fx; keptRefs = refs; keptAt = 0
      try { tree = T.MarketDetail({ t, e: { ...e, kind: 'web' }, favorite: { saved: null, add: {}, onSay: () => {} }, onBack: () => {}, onUseTpl: () => {}, onPutMarket: () => {}, onSay: (m) => said.push(m), peek: { current: null } }) }
      finally { hookRun = null; fxRun = null; [keptRefs, keptAt] = prev }
      // 网页模板能实时跑：打开详情（跑 effect）就自动开实时预览，不用点按钮
      for (const fn of fx.queue.splice(0)) { const c = fn(); if (typeof c === 'function') cleanups.push(c) }
      const toggle = findRaw(tree, (el) => el.type === 'button' && !!el.props['data-k'] && el.props['aria-pressed'] === true && (el.children || []).includes(t('mkLiveView')))
      check('能实时跑的模板：打开就要实时页（展台切换「实时交互」按下），自动发出 mlive', !!toggle && !!reply)
      await new Promise((r) => setTimeout(r, 0))
      cleanups.forEach((c) => c()) // 换下一套：旧详情卸掉
      const snap = JSON.stringify(box.states)
      reply({ ok: true, json: async () => ({ origin: 'http://127.0.0.1:9', screens: ['a.html'], id: e.id, rev: 'other' }) })
      await new Promise((r) => setTimeout(r, 0)); await new Promise((r) => setTimeout(r, 0))
      check('快速预览连翻：卸掉的旧详情的实时预览回包晚到，不改状态、不弹提示', !!reply && JSON.stringify(box.states) === snap && !said.length, JSON.stringify({ said }))
    } finally { globalThis.fetch = realFetch }
  }
  {
    const { STYLE } = T
    check('素材网格自适应列数（最小 210px，窄栏落两列），快速预览盖在素材库这一页上', /\.ddp \.ddp-assetgrid\{display:grid;grid-template-columns:repeat\(auto-fill,minmax\(min\(210px,100%\),1fr\)\)/.test(STYLE) &&
      /@container \(max-width:520px\)\{\s*\.ddp \.ddp-assetgrid\{grid-template-columns:repeat\(auto-fill,minmax\(min\(150px,100%\),1fr\)\)\}/.test(STYLE) &&
      /\.ddp \.ddp-qview\{position:absolute;inset:0;z-index:8;[^}]*overflow:hidden/.test(STYLE))
    check('第二行文字索引样式：底下一道 1px 细线、永远一行不折（nowrap、底对齐，量尺藏起来）；页签 13px、选中加粗 + 1.5px 下划线、数量等宽小字；不吸顶',
      /\.ddp \.asset-index\{position:relative;z-index:2;display:flex;flex-wrap:nowrap;align-items:flex-end;[^}]*border-bottom:1px solid var\(--dd-line\)\}/.test(STYLE) &&
      /\.ddp \.asset-index \.idx-l\{position:relative;display:flex;flex:0 1 auto;flex-wrap:nowrap;/.test(STYLE) && /\.ddp \.asset-index>\.idx-measure\{position:absolute;[^}]*visibility:hidden;pointer-events:none/.test(STYLE) && !/asset-index[^{}]*\{[^}]*wrap-reverse/.test(STYLE) &&
      /\.ddp \.asset-index \.idx-l\.ink \.idx-tab\.on::after\{opacity:0\}/.test(STYLE) && /\.ddp \.asset-index \.idx-ink\{position:absolute;left:0;bottom:-1px;height:1\.5px;width:var\(--iw,0px\);[^}]*transform:translateX\(var\(--ix,0px\)\)/.test(STYLE) &&
      /\.ddp \.asset-index :is\(\.idx-tab,\.idx-more\)\{[^}]*font-size:13px;/.test(STYLE) && /\.ddp \.asset-index \.idx-tab\.on\{color:var\(--dd-t1\);font-weight:600;/.test(STYLE) &&
      /\.ddp \.asset-index \.idx-tab\.on::after\{[^}]*bottom:-1px;height:1\.5px;/.test(STYLE) && /\.ddp \.asset-index \.idx-tab \.cnt\{font:450 11px\/1 ui-monospace/.test(STYLE) &&
      /\.ddp \.asset-index \.idx-trig\.active\{color:var\(--dd-t1\);font-weight:580\}/.test(STYLE) && /\.ddp \.asset-index \.idx-trig>i\.sw\{flex:none;width:8px;height:8px;/.test(STYLE) &&
      /\.ddp \.asset-index \.idx-reset\{[^}]*text-decoration:underline;/.test(STYLE) && !/asset-index\{[^}]*sticky/.test(STYLE))
    check('索引弹层样式：更多两列、右对齐数量；行业勾选框；风格三色条；有键盘焦点；窄栏收紧间距',
      /\.ddp \.asset-index \.idx-menu\.cols\{display:grid;grid-template-columns:repeat\(2,minmax\(124px,1fr\)\)/.test(STYLE) &&
      /\.ddp \.asset-index \.idx-menu>button>em\{[^}]*margin-left:auto;/.test(STYLE) && /\.ddp \.asset-index \.idx-menu\.checks>button>i\.ck\{[^}]*width:14px;height:14px;/.test(STYLE) && /\.ddp \.asset-index \.idx-menu\.swatches \.sw3\{[^}]*width:18px;height:8px;/.test(STYLE) &&
      /:is\(\.idx-tab,\.idx-more,\.idx-trig,\.idx-reset\):focus-visible\{outline:2px solid var\(--dd-acc\)/.test(STYLE) && !/idx-tone/.test(STYLE) &&
      /@container \(max-width:520px\)\{\.ddp \.asset-index \.idx-l\{column-gap:14px\}/.test(STYLE))
    check('旧筛选样式删干净：没有胶囊墙 / 已选芯片 / 两级菜单 / 配色点', !/ddp-swf1|ddp-swf2|asset-inline-filters|asset-active|asset-facets|asset-flist|asset-fcards|asset-fhead|asset-fnone|asset-dots|asset-options \.ddp-menu\.changing/.test(STYLE))
    check('精选相关样式删干净：没有精选区 / 横滑行 / 卡片和新建小卡的精选角标，也没有旧的行业风格胶囊墙', !/\.asset-sec|asset-row|\.asset-pick|\.new-tpl \.pv>\.pick|\.fchips/.test(STYLE))
    check('顶栏不再排两行：旧的「搜索框占满第 2 行」规则删干净；「我的」搜索框至少 180px 不被挤扁（素材库顶栏的新规则都限定在 .ddp-assetbrowser>.ddp-mkbar 下，不碰「我的」）',
      !/\.ddp-mkbar\.compact \.mkq:last-child|\.ddp-mkbar\.compact \.ddp-assetseg\{grid-column|\.ddp-mkbar\.compact\{grid-template-columns/.test(STYLE) &&
      /\.ddp \.ddp-mine-content>\.ddp-mkbar \.mkq\{min-width:180px\}/.test(STYLE) &&
      !/(^|[},\n])\.ddp \.ddp-mkbar(\.compact|\.tight|\.wrap|\.searching)/.test(STYLE) && !/\.ddp-mine-content[^{]*\.(asset-qbtn|mkq-x|tight|searching)/.test(STYLE))
  }
}

// ── 选择工具：底栏 3 个点元素按钮合成 1 个「选择」，点中元素旁浮出「改字 ｜ 样式 ｜ 问 AI」 ──
{
  const T = mod._test, t = T.makeT({}), en = T.makeT({ locale: { bind: () => key => T.EN[key] } })
  const stage = { left: 0, top: 0, width: 800, height: 600 }
  const frame = { left: 100, top: 40, width: 390, height: 844 }
  const at = (box, o = {}) => T.selBarAt({ stage: o.stage || stage, frame: o.frame || frame, box, vp: { w: 390, h: 844 }, w: 240, h: 40, bottom: o.bottom || 0 })
  const above = at({ left: 20, top: 200, width: 100, height: 40 })
  const below = at({ left: 300, top: 0, width: 80, height: 30 })
  const inside = at({ left: 0, top: -10, width: 390, height: 900 }, { bottom: 60 })
  const zoom = T.selBarAt({ stage, frame: { left: 100, top: 40, width: 195, height: 422 }, box: { left: 20, top: 200, width: 100, height: 40 }, vp: { w: 390, h: 844 }, w: 240, h: 40 })
  const narrow = at({ left: 20, top: 200, width: 100, height: 40 }, { stage: { left: 0, top: 0, width: 330, height: 600 }, bottom: 60 })
  const gone = at({ left: 20, top: -300, width: 100, height: 40 })
  check('操作条放元素上方（让开「已选」小标签），上方放不下放下方，再不行贴元素里侧；左右夹在设计台里', above.side === 'above' && above.y === 168 && above.x === 50 &&
    below.side === 'below' && below.y === 102 && below.x === 320 && inside.side === 'inside' && inside.y === 48, JSON.stringify({ above, below, inside }))
  check('画布缩放时按 iframe 实际大小换算元素位置；窄栏贴工具条上方居中；元素滚出这一屏就藏起来', zoom.side === 'above' && zoom.x === 15 && zoom.y === 68 &&
    narrow.side === 'safe' && narrow.x === 45 && narrow.y === 492 && gone.hidden === true && above.hidden === false, JSON.stringify({ zoom, narrow }))
  check('页面报上来的元素框只认有限数、宽高不为负', !!T.boxOf({ left: 1, top: 2, width: 3, height: 4 }) && T.boxOf({ left: 1, top: NaN, width: 3, height: 4 }) === null && T.boxOf({ left: 1, top: 2, width: -1, height: 4 }) === null && T.boxOf(null) === null)
  const acts = []
  const sel = { id: 1, ik: 'a.html', box: { left: 0, top: 0, width: 10, height: 10 }, at: { current: null }, vp: { w: 390, h: 844 }, frame: null, text: true, name: 'button' }
  const bar = (o = {}) => T.SelBar({ t, sel: { ...sel, ...o.sel }, stage: { current: null }, dock: { current: null }, busy: !!o.busy, free: o.free !== false, styleOk: o.styleOk !== false, onAct: a => acts.push(a) })
  const btns = (ui) => { const out = []; findEl(ui, el => { if (el.type === 'button') out.push(el); return false }); return out }
  const ui = bar(), [bText, bStyle, bAsk] = btns(ui)
  check('操作条三个键：改字、样式（标 0 扣费、说明不用 AI）、问 AI（AI 图标、说明用 AI 额度）', btns(ui).map(text).join('|') === '改字|样式|问 AI' && text(ui).includes('0 扣费') &&
    bText.props['data-tip-d'].includes('0 扣费') && bStyle.props['data-tip-d'].includes('0 扣费') && bAsk.props['data-tip-d'].includes('AI 额度') && bAsk.props.className.includes('ai') &&
    ui.props.role === 'toolbar' && ui.props['aria-label'].includes('button'))
  bText.props.onClick(); bStyle.props.onClick(); bAsk.props.onClick()
  check('点改字 / 样式 / 问 AI 各发一次动作（改字、样式一步直达，不用再点元素）', acts.join() === 'text,style,ask')
  const noText = btns(bar({ sel: { text: false } }))[0], busyText = btns(bar({ busy: true }))[0], offStyle = btns(bar({ styleOk: false }))[1]
  check('元素里没字、AI 正在干活时改字灰掉并说原因；不能调样式时样式灰掉', noText.props.disabled && noText.props['data-tip-d'] === '这个元素里没有能直接改的字' &&
    busyText.props.disabled && busyText.props['data-tip-d'].includes('AI 正在改') && offStyle.props.disabled && !btns(ui)[0].props.disabled)
  const remote = bar({ free: false })
  check('不是本地文件（开发服务器）：不标 0 扣费，说明改好交给 AI 写回', !text(remote).includes('0 扣费') && btns(remote)[0].props['data-tip-d'].includes('交给 AI'))
  const esc = []
  T.SelBar({ t, sel, stage: { current: null }, dock: { current: null }, busy: false, free: true, styleOk: true, onAct: a => esc.push(a) }).props.onKeyDown({ key: 'Escape', keyCode: 27, preventDefault: () => {}, stopPropagation: () => {} })
  check('焦点在操作条上按 Esc：直接退出选择模式（不需连按两次，防误停对话 #45）', esc.join() === 'exit')
  const eb = T.SelBar({ t: en, sel, stage: { current: null }, dock: { current: null }, busy: false, free: true, styleOk: true, onAct: () => {} })
  check('英文：Edit text、Style、Ask AI、Free', btns(eb).map(text).join('|') === 'Edit text|Style|Ask AI' && text(eb).includes('Free'))
  // 源码层：底栏只剩一个「选择」，命令面板和快捷键照旧；pick 消息带 select；调样式开关先于选取开关发
  const lf = src.replace(/\r\n/g, '\n')
  const dock = lf.slice(lf.indexOf("tool('pick', picking || textEdit || styleEdit"), lf.indexOf("tool('dm', !!demo"))
  check('底栏：一个「选择」顶原来编辑元素、文字、元素样式三格，开着改字 / 样式时也亮着', dock.includes("toggleSelect, I.pick, t('pick')") && !dock.includes('toggleText') && !dock.includes('toggleStyle') &&
    (dock.match(/\btool\(/g) || []).length === 2 && /const nTools = mockOn \? 6 : 5/.test(lf))
  check('命令面板里的选择、改字（T）、样式仍在', /add\('pick', I\.pick, t\('pick'\), togglePick/.test(lf) && /add\('text', I\.text, t\('textShort'\), toggleText, \{ key: 'T'/.test(lf) && /add\('style', I\.sliders, t\('styleShort'\), toggleStyle/.test(lf))
  check('点选消息带 select，页面报的选中框和收起都只在选择开着时收', /const pickMsg = \(\) => \(\{ type: 'pick',[^\n]*select: true \}\)/.test(lf) &&
    /case 'selBox':\n\s*if \(isCur && p\.picking && p\.onSelBox\)/.test(lf) && /case 'selNone':\n\s*if \(isCur && p\.picking && d\.context === p\.pickContext/.test(lf))
  const iStyle = lf.indexOf("if (props.styleEdit) styleTo(cur, props); else postTo(cur, { type: 'styleMode', on: false })"), iPick = lf.indexOf("postTo(cur, props.picking ? pickMsg() : { type: 'cancel' })"), iAct = lf.indexOf("postTo(cur, { type: 'selAct', act: props.selAct.act })"), iEdit = lf.indexOf("if (cur) postTo(cur, { type: 'edit', on: !!props.textEdit, hint: false, lang: props.lang })")
  check('发给页面的顺序：先调样式开关、再选取开关、再改字开关、最后操作条动作', iStyle > 0 && iStyle < iPick && iPick < iEdit && iEdit < iAct)
  const iReady = lf.indexOf("case 'ready': {"), iReadySel = lf.indexOf('if (id >= curRef.current && p.onSelNone) p.onSelNone()')
  check('点中以后那页改过：同一帧重载或新帧顶上（ready）立即收起操作条；问 AI 前核对页面签名，过期的不带进对话（#34）',
    iReady > 0 && iReadySel > iReady && iReadySel < lf.indexOf("case 'picked'") &&
    lf.includes("if (fr && !fr.isConnected) onAct('gone')") && lf.includes("if (act === 'gone') return closeSelBar(false)") &&
    lf.includes("if (pickStale(b.payload)) { setSelBar(null); sendSelAct('clear', b); return sayErr(t('stalePick')) }") &&
    /const pickStale = \(payload\) => \{[\s\S]{0,200}return now === '' \|\| !!\(sig && now && sig !== now\)/.test(lf) &&
    lf.includes('onSelNone: (fr) => { const b = selBarR.current; if (b && b.ik === ik(sc) && (!fr || b.frame === fr)) setSelBar(null) }'))
  // 页面里（picker.js）：老协议原样，select 模式和 selAct 是加的
  const pk = fs.readFileSync(new URL('../lib/picker.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
  check('picker：pick 带 select 进选择模式，selAct 改字直接对选住的字开改、样式直接选中它，老的 pick / cancel / edit / styleMode 不变',
    pk.includes("if (d.type === 'pick') start(d.hint !== false,d.context,d.select === true)") && pk.includes("else if (d.type === 'selAct') selAct(String(d.act || ''))") &&
    pk.includes("else if (d.type === 'cancel') { if (!styleOn) stop(true) }") && pk.includes("else if (d.type === 'edit') setTextEdit(!!d.on, d.hint !== false)") && pk.includes("else if (d.type === 'styleMode') setStyleMode(!!d.on)") &&
    /if \(act === 'text'\) \{\n\s*if \(!textEdit\) setTextEdit\(true, false\)[\s\S]{0,200}beginEdit\(n\)/.test(pk) && /\} else if \(act === 'style'\) \{\n\s*if \(!styleOn\) setStyleMode\(true\)\n\s*pickStyleEl\(el\)/.test(pk) &&
    /if \(e\.key === 'Escape' && picking && !e\.isComposing && e\.keyCode !== 229\) \{\n\s*e\.preventDefault\(\)[\s\S]{0,120}stop\(true\)/.test(pk) &&
    pk.includes('down = null\n    dragging = false') &&
    /post\(\{ type: 'picked', context:pickContext, \.\.\.\(sel \? \{ sel \} : \{\}\)/.test(pk))
  check('#45 选择元素交互优化：提示胶囊带可点「退出」按钮（带 title、宽度不受 560px 写死截断）、Esc 捕获阶段礼让菜单/弹窗/输入框一次即退并防 450ms 连按穿透误停对话',
    t('exitMode') === '退出' && en('exitMode') === 'Exit' && !t('pickOne').includes('Esc 退出') &&
    lf.includes("const escBlocked = (e) => overlayUp() || !escHere(e) ||") &&
    lf.includes("[role=menu]:not([inert] *), dialog[open]") &&
    lf.includes("window.addEventListener('keydown', onKey, true)") && lf.includes('escGuard.current = Date.now() + 450') &&
    lf.includes("className: 'ddp-hint dd-msg dd-tip2 dd-edbar mode'") && lf.includes("t('exitMode')") &&
    /\.ddp \.dd-edbar\.mode\{max-width:min\(var\(--bar-w\),calc\(100% - 24px\)\)\}/.test(T.STYLE))
  check('#44 checkReq 回传被正式接收（!r.held）才标已做（收起再展开含在途重展及 held 自动重测）& 切设计守卫 & POST 重试 & 按窗口 cid 上报 panelOpen（paneSeen）；新建重置中断在途下载 & sysFresh 比对配色',
    lf.includes("if (r && r.ok !== false && !r.held) { running = false; doneReq.current = reqId; return }") &&
    lf.includes("if (running) { reopenQueued = true; return }") &&
    lf.includes("const alive = () => !dead && doneReq.current !== reqId && (!tk0 || designTarget(stRef.current) === tk0) && stRef.current?.checkReq === reqId") &&
    lf.includes("if (attempt < 3 && alive())") &&
    lf.includes("document.addEventListener('transitionend', onReopen, true)") &&
    lf.includes("&panel=${panelOpen(p) ? '1' : '0'}&cid=${CLIENT_ID}") &&
    lf.includes("poll.panes.add(seen)") &&
    lf.includes("if (p.refs > 0 && (!pageHidden() || panelOpen(p))) p.timer = setTimeout(tick, pageHidden() ? 5000 : pollGap(p))") &&
    /const reset = \(\) => \{\n\s*cancelSeq\.current\+\+\n\s*setSaving\(false\)/.test(lf) &&
    lf.includes('JSON.stringify(x.colors || null) !== JSON.stringify(b.sys.colors || null)'))
  check('复审补齐：组件屏不标 0 扣费、fill 视口与 DOM 变动跟随、首页浮层翻卡滚回视口',
    pk.includes('comp: usesComps()') && pk.includes('new ResizeObserver(onSelMove)') && pk.includes('new MutationObserver(') && pk.includes("post({ type: 'selBox', box, vp })") &&
    lf.includes('free: fileTarget && !selBar.comp'))
  check('选择工具的提示和新手引导讲清三个动作', t('pickOne').includes('改字、样式或问 AI') && t('coachPick').includes('改字、样式或问 AI') && /\.ddp \.dd-selbar\{position:absolute;[^}]*backdrop-filter/.test(T.STYLE) && /\.ddp \.dd-selbar \.fee\{[^}]*var\(--dd-ok-bg\)/.test(T.STYLE))
}

// ── 调样式第 2 波：五组可折叠、按元素智能展开、全展记忆、描边联动、本页 <style> 同类 N 处 ──
{
  const T = mod._test
  const tZ = T.makeT('zh')
  const base = { 'font-size': '16px', 'font-weight': '400', color: 'rgb(17, 24, 39)', background: 'rgba(0, 0, 0, 0)', 'border-radius': '0px',
    'padding-top': '8px', 'padding-right': '12px', 'padding-bottom': '8px', 'padding-left': '12px', gap: 'normal', 'line-height': '24px', 'letter-spacing': 'normal',
    'text-align': 'start', opacity: '1', 'margin-top': '0px', 'margin-right': '0px', 'margin-bottom': '0px', 'margin-left': '0px', 'border-width': '0px',
    'border-style': 'none', 'border-color': 'rgb(17, 24, 39)', 'box-shadow': 'none', 'flex-direction': 'row', 'justify-content': 'normal', 'align-items': 'normal', width: 'auto', height: 'auto' }
  const mk = (extra = {}) => ({ key: 'home.html', selector: 'main > .x', name: 'div.x', text: '', loc: { tag: 'div' }, base, live: {}, vars: {}, rules: {}, layout: '', isMedia: false, hasText: false, tag: 'div', box: { width: 320, height: 48 }, ...extra })
  const panel = (sty, extra = {}) => T.StylePanel({ t: tZ, head: null, onClose() {}, sty, tokens: [], write: { ok: true, tip: '' }, onSet() {}, onReset() {}, onAsk() {}, onSave() {}, ...extra })
  const groupsOf = (tree) => { const out = []; findEl(tree, (el) => { if (el.type === 'section' && /\bdd-grp\b/.test(el.props.className || '')) out.push(el); return false }); return out }
  const openOf = (tree) => groupsOf(tree).filter((g) => / on\b/.test(g.props.className)).map((g) => g.props['data-g'])
  check('五组：文字 / 颜色 / 间距 / 边框与阴影 / 布局与尺寸，各有标题栏（按钮 + 展开状态）',
    JSON.stringify(T.STYLE_GROUPS.map((g) => tZ(g[1]))) === JSON.stringify(['文字', '颜色', '间距', '边框与阴影', '布局与尺寸']) &&
    groupsOf(panel(mk({ hasText: true, tag: 'p' }))).every((g) => { const b = findEl(g, (el) => el.type === 'button' && el.props.className === 'dd-gh'); return b && typeof b.props['aria-expanded'] === 'boolean' }) && groupsOf(panel(mk())).length === 5)
  check('智能展开：带字的 p → 文字 + 颜色', JSON.stringify(openOf(panel(mk({ hasText: true, tag: 'p', text: '你好' })))) === JSON.stringify(['text', 'color']), JSON.stringify(openOf(panel(mk({ hasText: true, tag: 'p' })))))
  check('智能展开：flex 容器 → 间距 + 布局与尺寸；普通块容器 → 间距 + 边框与阴影', JSON.stringify(openOf(panel(mk({ layout: 'flex' })))) === JSON.stringify(['space', 'layout']) && JSON.stringify(openOf(panel(mk()))) === JSON.stringify(['space', 'border']))
  check('智能展开：图片 / SVG / 视频 → 边框与阴影 + 颜色', ['img', 'svg', 'video'].every((tag) => JSON.stringify(openOf(panel(mk({ tag, isMedia: tag === 'img' })))) === JSON.stringify(['color', 'border'])) && T.styleKindOf(mk({ tag: 'svg' })) === 'media')
  check('智能展开：改过的组也展开，组标题旁亮小圆点', (() => {
    const tree = panel(mk({ hasText: true, tag: 'p', live: { 'margin-top': '12px' } }))
    const sp = groupsOf(tree).find((g) => g.props['data-g'] === 'space')
    return openOf(tree).includes('space') && !!findEl(sp, (el) => el.type === 'i' && el.props.className === 'dd-gdot') && !findEl(groupsOf(tree)[0], (el) => el.type === 'i' && el.props.className === 'dd-gdot')
  })())
  {
    const tree = panel(mk({ hasText: true, tag: 'p' }))
    const all = findEl(tree, (el) => el.type === 'button' && /\bdd-stall\b/.test(el.props.className || ''))
    check('全部展开：顶栏右侧有「全部展开」按钮（没按下）', !!all && all.props['aria-pressed'] === false && text(all).includes('全部展开'))
    all.props.onClick()
    const after = panel(mk({ layout: 'flex' }))
    const btn = findEl(after, (el) => el.type === 'button' && /\bdd-stall\b/.test(el.props.className || ''))
    check('全部展开：点了以后换选下一个元素也保持 5 组全展，按钮变「精简」', openOf(after).length === 5 && btn.props['aria-pressed'] === true && text(btn).includes('精简'), JSON.stringify(openOf(after)))
    btn.props.onClick()
    check('精简：再点回到按元素类型展开', JSON.stringify(openOf(panel(mk({ layout: 'flex' })))) === JSON.stringify(['space', 'layout']))
  }
  {
    // 全展开着，看每组里都有什么
    T.StylePanel // 保持引用
    const tree0 = panel(mk({ hasText: true, tag: 'p' }))
    findEl(tree0, (el) => el.type === 'button' && /\bdd-stall\b/.test(el.props.className || '')).props.onClick()
    const sets = []
    const tree = panel(mk({ layout: 'flex', tokens: [] }), { onSet: (p) => sets.push(p) })
    const words = text(tree)
    check('文字组：字号、字重、行高、字间距、对齐（左 / 中 / 右 / 两端）', ['字号', '字重', '行高', '字间距', '对齐', '两端'].every((w) => words.includes(w)), words.slice(0, 200))
    check('颜色组：文字、背景、不透明度（显示百分比）', ['不透明度', '100%'].every((w) => words.includes(w)))
    check('间距组：内边距、外边距（上下 / 左右 + 四边切换），flex 容器才有子元素间距', ['内边距', '外边距', '上下', '左右', '四边', '子元素间距'].every((w) => words.includes(w)) && !text(panel(mk())).includes('子元素间距'))
    check('边框与阴影组：圆角、描边粗细 / 样式 / 颜色、阴影四档', ['圆角', '描边粗细', '描边样式', '实线', '虚线', '描边颜色', '阴影', '小', '中', '大'].every((w) => words.includes(w)))
    check('布局与尺寸组：flex 容器有排列方向、主轴 / 交叉轴对齐（图标按钮带名字）；宽高有自动 / 填满 / 像素', ['排列方向', '横排', '竖排', '主轴对齐', '交叉轴对齐', '宽', '高', '自动', '填满', '像素'].every((w) => words.includes(w)) &&
      !!findEl(tree, (el) => el.type === 'button' && el.props['aria-label'] === '两端分布' && el.children.some((c) => c && c.type === 'svg')) && !text(panel(mk())).includes('排列方向'))
    const lh = findEl(tree, (el) => el.type === 'input' && el.props['aria-label'] === '行高')
    lh.props.onChange({ target: { value: '1.5' } })
    const ls = findEl(tree, (el) => el.type === 'input' && el.props['aria-label'] === '字间距')
    ls.props.onChange({ target: { value: '-0.5' } })
    const op = findEl(tree, (el) => el.type === 'input' && el.props['aria-label'] === '不透明度')
    op.props.onChange({ target: { value: '85' } })
    check('行高滑杆 1.0–2.4 步长 0.05（24px / 16px 显示 1.5），字间距 -2 到 8 步长 0.5，不透明度写 0–1', lh.props.min === 1 && lh.props.max === 2.4 && lh.props.step === 0.05 && lh.props.value === 1.5 && ls.props.min === -2 && ls.props.max === 8 && ls.props.step === 0.5 &&
      JSON.stringify(sets.slice(0, 3)) === JSON.stringify([{ 'line-height': '1.5' }, { 'letter-spacing': '-0.5px' }, { opacity: '0.85' }]), JSON.stringify(sets))
    const fill = findEl(tree, (el) => el.type === 'button' && el.props.role === 'radio' && text(el) === '填满')
    fill.props.onClick()
    const between = findEl(tree, (el) => el.type === 'button' && el.props['aria-label'] === '两端分布')
    between.props.onClick()
    check('宽高「填满」写 100%，主轴「两端分布」写 space-between', JSON.stringify(sets.slice(3)) === JSON.stringify([{ width: '100%' }, { 'justify-content': 'space-between' }]), JSON.stringify(sets.slice(3)))
    findEl(tree, (el) => el.type === 'button' && /\bdd-stall\b/.test(el.props.className || '')).props.onClick()
  }
  {
    // 新版 Chrome 有时把 flex-start / flex-end 报成 flow-start / flow-end：主轴、交叉轴照样选中对应那一档，不显示原始值
    const flow = panel(mk({ layout: 'flex', base: { ...base, 'justify-content': 'flow-start', 'align-items': 'flow-end' } }))
    const on = (group, label) => { const g = findEl(flow, (el) => el.type === 'div' && el.props.role === 'radiogroup' && el.props['aria-label'] === group); const b = g && findEl(g, (el) => el.type === 'button' && el.props['aria-label'] === label); return !!b && b.props['aria-checked'] === true }
    check('主轴 flow-start 认成「靠前」、交叉轴 flow-end 认成「靠后」，不显示 flow-*', on('主轴对齐', '靠前') && on('交叉轴对齐', '靠后') && !text(flow).includes('flow-'))
    const pk = fs.readFileSync(new URL('../lib/picker.js', import.meta.url), 'utf8')
    check('picker：报给面板的 justify-content / align-items 把 flow-* 统一成 flex-*', /for \(const k of \['justify-content', 'align-items'\]\) css\[k\] = String\(css\[k\] \|\| ''\)\.replace\(\/\\bflow-\(start\|end\)\\b\/g, 'flex-\$1'\)/.test(pk))
  }
  {
    // 四边：原本不等就分开显示四条，带提示；相等就是上下 / 左右两条
    T.StylePanel
    const even = panel(mk({ layout: 'flex' }))
    const pad = findEl(even, (el) => el.props && el.props.className === 'dd-bx' && el.props.key === 'padding')
    check('内边距：四边相等时默认「上下 / 左右」两条，「四边」按钮没按下', !!pad && text(pad).includes('上下') && !text(pad).includes('原本不等') && findEl(pad, (el) => el.type === 'button' && /dd-four/.test(el.props.className || '')).props['aria-pressed'] === false)
    const odd = panel(mk({ layout: 'flex', base: { ...base, 'padding-top': '4px' } }))
    const pad2 = findEl(odd, (el) => el.props && el.props.className === 'dd-bx' && el.props.key === 'padding')
    check('内边距：四边原本不等 → 自动四边态（上 / 右 / 下 / 左四条），带提示', text(pad2).includes('四边原本不等') && ['上内边距', '右内边距'].every((w) => findEl(pad2, (el) => el.type === 'input' && el.props['aria-label'] === '内边距 ' + w.slice(0, 1))) && findEl(pad2, (el) => el.type === 'button' && /dd-four/.test(el.props.className || '')).props['aria-pressed'] === true)
    check('改动说明：成对的两边只改了一边就按边说（上外边距），两边一样才合成一条', JSON.stringify(T.styleChanges(tZ, { base, live: { 'margin-top': '12px' } })) === JSON.stringify(['上外边距 0px → 12px']) &&
      JSON.stringify(T.styleChanges(tZ, { base, live: { 'margin-left': '8px', 'margin-right': '8px' } })) === JSON.stringify(['左右外边距 0px → 8px']) && T.styleChanges(tZ, { base, live: { opacity: '0.5' } })[0] === '不透明度 100% → 50%')
  }
  {
    // 描边：从 0 拖大、现在是 none → 一起设成实线 + 看得见的颜色
    const s0 = mk()
    check('描边联动：粗细从 0 调大、样式是 none → 自动 solid + 字色 35% 的线', JSON.stringify(T.borderPatch(s0, 'border-width', '2px', [])) === JSON.stringify({ 'border-width': '2px', 'border-style': 'solid', 'border-color': 'rgba(17, 24, 39, 0.35)' }))
    check('描边联动：有 --border 这类颜色变量就用变量', T.borderPatch(s0, 'border-width', '1px', [{ name: '--color-border', value: '#e5e7eb' }])['border-color'] === 'var(--color-border)')
    check('描边联动：已经有线（solid）只改粗细；用户挑过颜色不覆盖；调回 0 不动样式', JSON.stringify(T.borderPatch(mk({ base: { ...base, 'border-style': 'solid', 'border-width': '1px' } }), 'border-width', '3px', [])) === JSON.stringify({ 'border-width': '3px' }) &&
      !('border-color' in T.borderPatch(mk({ live: { 'border-color': '#f00' } }), 'border-width', '2px', [])) && JSON.stringify(T.borderPatch(s0, 'border-width', '0px', [])) === JSON.stringify({ 'border-width': '0px' }))
    check('描边联动：选了虚线而粗细是 0 → 粗细给 1px；挑描边颜色而没有线 → 1px 实线', T.borderPatch(s0, 'border-style', 'dashed', [])['border-width'] === '1px' && JSON.stringify(T.borderPatch(s0, 'border-color', '#ff0000', [])) === JSON.stringify({ 'border-color': '#ff0000', 'border-style': 'solid', 'border-width': '1px' }))
    const sets = []
    const tree = panel(mk(), { onSet: (p) => sets.push(p) })
    findEl(tree, (el) => el.type === 'input' && el.props['aria-label'] === '描边粗细').props.onChange({ target: { value: '2' } })
    check('描边联动：面板上拖描边粗细滑杆就走联动（一拖就看得见边框）', sets.length === 1 && sets[0]['border-style'] === 'solid' && sets[0]['border-width'] === '2px', JSON.stringify(sets))
    check('阴影四档：优先用设计变量 --shadow-sm / -md / -lg，没有用柔和的默认阴影（过得了写回校验）', JSON.stringify(T.shadowSteps([{ name: '--shadow-sm', value: '0 1px 2px #0001' }, { name: '--shadow-lg', value: '0 8px 24px #0002' }])) === JSON.stringify(['none', 'var(--shadow-sm)', T.shadowSteps([])[2], 'var(--shadow-lg)']) &&
      T.shadowSteps([]).slice(1).every((v) => /^[\w\s#%.,()+-]{1,160}$/.test(v)))
  }
  {
    // 本页 <style> 同类 N 处：picker 标 page，服务端确认源码里有这条才给开关；数量写明，不说成各屏一起变
    const H = 'http://127.0.0.1:9/home.html'
    const rule = { sel: '.card', href: H, n: 0, cls: 'card', cnt: 3, uni: true, sig: 'DIV|card', page: true }
    const s = (extra = {}) => mk({ live: { 'padding-top': '20px' }, rules: { 'padding-top': rule }, pageOk: { [`${H}|.card|0`]: true }, ...extra })
    check('本页同类：确认过、同类 3 处 → 写进这条规则，默认一起改', T.shareRule(s()) === rule && T.shareOn(s()) === true && T.shareSel(s()) === '.card')
    check('本页同类：服务端还没确认 / 源码里没有这条（脚本塞的 <style>）→ 不给', T.shareRule(s({ pageOk: {} })) === null && T.shareRule(s({ pageOk: { [`${H}|.card|0`]: false } })) === null)
    check('本页同类：全页只有这一个（cnt ≤ 1）→ 不突出同类一起改，只改这一个', T.shareRule(s({ rules: { 'padding-top': { ...rule, cnt: 1 } } })) === null && T.shareSel(s({ rules: { 'padding-top': { ...rule, cnt: 1 } } })) === '')
    check('本页同类：页面上命中的不全是同一种 → 不默认勾；用户点过的照用户的', T.shareOn(s({ rules: { 'padding-top': { ...rule, uni: false } } })) === false && T.shareOn(s({ shared: false })) === false && T.shareSel(s({ shared: false })) === '')
    const seg = T.styleSeg(tZ, s(), true, () => {})
    check('本页同类开关：「仅改这个 / 本页同类 3 处」，提示说只改这一屏', text(seg) === '仅改这个本页同类 3 处' && findEl(seg, (el) => el.type === 'button' && /只改这一屏/.test(el.props['data-tip-d'] || '')), text(seg))
    const css = { sel: '.pill', href: 'http://127.0.0.1:9/app.css', n: 0, cls: 'pill', cnt: 4, uni: true, sig: 'A|pill' }
    const segCss = T.styleSeg(tZ, mk({ live: { color: '#fff' }, rules: { color: css }, shareSeen: { pill: true } }), true, () => {})
    check('共用 .css 开关：「仅改这个 / 各屏同类（本屏 4 处）」', text(segCss) === '仅改这个各屏同类（本屏 4 处）', text(segCss))
    check('本页同类：规则和 .css 混着（两条规则管）→ 不给', T.shareRule(s({ live: { 'padding-top': '20px', color: '#fff' }, rules: { 'padding-top': rule, color: css } })) === null)
    const foot = text(panel(s()))
    check('本页同类：底栏说写进本页 <style> 的哪条规则', foot.includes('写进本页 <style> 的 .card'), foot.slice(-80))
  }
  {
    // 预览：同类一起改时把选择器带给页面（同类别的元素一起跟着变）；picker 收到 share 就套到同类上
    const lf = src.replace(/\r\n/g, '\n')
    const pk = fs.readFileSync(new URL('../lib/picker.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
    check('同类预览：右侧栏把 styleShare 发给页面，页面套到同类元素上、换元素 / 退出时还原', lf.includes("postTo(cur, { type: 'style', css: props.styleCss || {}, share: props.styleShare || '' })") && (lf.match(/styleShare: sty && sty\.key === \(sc\.baseKey \|\| sc\.key\)/g) || []).length === 2 &&
      pk.includes("styleApply(d.css, typeof d.share === 'string' ? d.share : '')") && /function styleSelect\(el\) \{\n\s*if \(el === styleEl\) return\n\s*shareRevert\(\)/.test(pk))
    check('picker：样式项和 core 的 STYLE_PROPS 一字不差', (() => { const m = /const STYLE_KEYS = (\[[\s\S]*?\])\n/.exec(pk); return m && JSON.stringify(eval(m[1])) === JSON.stringify(STYLE_PROPS_CORE) })())
    check('picker：本页 <style> 的规则标 page，插件自己塞的 <style>（深色预览抄的那份）不当本页规则', pk.includes("const pg = b && b.page && !b.maybe ? { page: true } : {}") && pk.includes("if (ownSheet(own)) { scan(rules, href, new Map(), true, true, false); continue }") && pk.includes("own.id === '__dsh_design_dark__'"))
  }
  {
    // 第 2 波复审修复：描边单行还原连带撤回自动项、非生效 <style> 照常计数、负外边距、0px 宽高、reverse 排列方向
    const resets = []
    const s0 = mk({ key: 'r1.html', selector: '.box' })
    const t0 = panel(s0, { onSet: () => {} })
    findEl(t0, (el) => el.type === 'input' && el.props['aria-label'] === '描边粗细').props.onChange({ target: { value: '2' } })
    const s1 = mk({ key: 'r1.html', selector: '.box', live: { 'border-width': '2px', 'border-style': 'solid', 'border-color': 'rgba(17, 24, 39, 0.35)' } })
    const t1 = panel(s1, { onReset: (ps) => resets.push(ps) })
    const bwRow = findEl(t1, (el) => el.props && el.props.className === 'dd-f' && findEl(el, (c) => c.type === 'input' && c.props['aria-label'] === '描边粗细'))
    findEl(bwRow, (el) => el.type === 'button' && el.props.className === 'dd-restore-one').props.onClick({ currentTarget: { closest: () => null } })
    check('描边单行还原：自动带上的实线和颜色一并撤回，不留孤立线', JSON.stringify(resets[0]) === JSON.stringify(['border-width', 'border-style', 'border-color']), JSON.stringify(resets[0]))
    // 若用户自己改过描边颜色，再还原粗细时保留用户选的颜色
    const resets2 = []
    const s2 = mk({ key: 'r2.html', selector: '.box' })
    const t2a = panel(s2, { onSet: () => {} })
    findEl(t2a, (el) => el.type === 'input' && el.props['aria-label'] === '描边粗细').props.onChange({ target: { value: '2' } })
    const s2b = mk({ key: 'r2.html', selector: '.box', live: { 'border-width': '2px', 'border-style': 'solid', 'border-color': 'rgba(17, 24, 39, 0.35)' } })
    const t2b = panel(s2b, { onSet: () => {} })
    findEl(t2b, (el) => el.type === 'input' && el.props.type === 'color' && el.props['aria-label'] === '描边颜色').props.onChange({ target: { value: '#ff0000' } })
    const s2c = mk({ key: 'r2.html', selector: '.box', live: { 'border-width': '2px', 'border-style': 'solid', 'border-color': '#ff0000' } })
    const t2c = panel(s2c, { onReset: (ps) => resets2.push(ps) })
    const bwRow2 = findEl(t2c, (el) => el.props && el.props.className === 'dd-f' && findEl(el, (c) => c.type === 'input' && c.props['aria-label'] === '描边粗细'))
    findEl(bwRow2, (el) => el.type === 'button' && el.props.className === 'dd-restore-one').props.onClick({ currentTarget: { closest: () => null } })
    check('描边单行还原：用户亲自挑过的颜色拆出来保留，只撤粗细和自动实线', JSON.stringify(resets2[0]) === JSON.stringify(['border-width', 'border-style']), JSON.stringify(resets2[0]))

    const neg = panel(mk({ layout: 'flex', base: { ...base, 'margin-top': '-12px', 'margin-bottom': '-12px' } }))
    const marY = findEl(neg, (el) => el.type === 'input' && el.props['aria-label'] === '外边距 上下')
    const padY = findEl(neg, (el) => el.type === 'input' && el.props['aria-label'] === '内边距 上下')
    check('外边距支持负值（min <= -32、原负值不夹回 0）；内边距仍从 0 起', marY.props.min <= -32 && marY.props.value === -12 && padY.props.min === 0, JSON.stringify({ mar: marY.props, pad: padY.props }))

    const zero = panel(mk({ layout: 'flex', base: { ...base, width: '0px', height: '0px', 'flex-direction': 'row-reverse' }, box: { width: 320, height: 48 } }))
    const wNum = findEl(zero, (el) => el.type === 'input' && el.props['aria-label'] === '宽 像素')
    const hNum = findEl(zero, (el) => el.type === 'input' && el.props['aria-label'] === '高 像素')
    const dirG = findEl(zero, (el) => el.type === 'div' && el.props.role === 'radiogroup' && el.props['aria-label'] === '排列方向')
    check('宽高 0px 保留 0 不回退成测量尺寸；row-reverse 不误高亮横排', wNum.props.value === 0 && hNum.props.value === 0 && /\bnone\b/.test(dirG.props.className) && !findEl(dirG, (el) => el.type === 'button' && el.props['aria-checked'] === true), JSON.stringify({ w: wNum.props.value, h: hNum.props.value, dir: dirG.props.className }))

    const pk = fs.readFileSync(new URL('../lib/picker.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
    check('picker：非生效或禁用的本页 <style>（如 media="print"）照常计数，和服务端 ruleAt 第几条对齐', pk.includes('if (!active) {\n        if (!external && !ownSheet(own)) {\n          if (!countsOf.has(href)) countsOf.set(href, new Map())\n          scan(rules, href, countsOf.get(href), false, false, true)\n        }\n        continue\n      }'))
  }
}

// ── 方案 A：一条常驻顶栏、平级路由、模板三步开始与试用、存放位置明示 ──
{
  const T = mod._test, S = T.STYLE, t = T.makeT(T.ZH)
  // 顶栏：没开项目时就是 [✦] [首页][素材库][我的] … [＋]，和开了项目同一条、同一个高度（52）贴顶
  const home = body.comp({ ...body.opts.inject('sEmpty') })
  const top = findEl(home, (el) => el.type === 'header' && /\bdd-top\b/.test(el.props?.className || ''))
  const raw = [top?.children].flat(Infinity).filter(k => k && typeof k === 'object')
  const tabs = []
  findEl(top, (el) => { if (el.props?.role === 'tab') tabs.push(el); return false })
  check('顶栏：没开项目也是同一条（不再带冗余 Logo，四个一级页签居中 + 右侧＋），实底、贴顶 52 高、不再有首页自己的页签条和 ×',
    !!top && top.props.className.includes(' solid') && !top.props.className.includes('has-proj') && !raw.some(k => k.props?.className?.includes('dd-logo')) &&
    raw.some(k => k.props?.className?.includes('dd-sp-l')) && raw.some(k => k.type === T.NavTabs) && raw.some(k => k.props?.className?.includes('dd-sp-r')) &&
    raw.some(k => k.type === T.HomeMore) && tabs.map(text).join() === '首页,画布,素材库,我的' && tabs[0].props['aria-selected'] === true &&
    tabs.every(b => b.props['aria-label'] || b.props.title || text(b)) &&
    /\.ddp \.ddp-top\.dd-bar\{left:0;right:0;top:0;z-index:12;height:52px/.test(S) && !/ddp-homebar|ddp-homeback|\.ddp-home\.over/.test(S + src))
  check('顶栏：画布上毛玻璃、浏览页实底；≤480 先只留字，再挤才只剩图标（带悬停提示），量不了时 ≤359 才一律只剩图标；不再按「开没开项目 / 在不在画布」分档',
    /\.ddp \.dd-top\.glass\{[^}]*backdrop-filter:var\(--dd-blur\)/.test(S) && /\.ddp \.dd-top\.solid\{background:var\(--dd-chrome\)/.test(S) &&
    /@container \(max-width:480px\)\{\.ddp \.dd-top \.dd-navt svg\{display:none\}\.ddp \.dd-top \.dd-navt\{padding:0 11px\}\}/.test(S) &&
    /@container \(max-width:359px\)\{\.ddp \.dd-top \.dd-navt \.lb\{display:none\}/.test(S) && !/@container \(max-width:399px\)\{\.ddp \.dd-top/.test(S) &&
    !/\.dd-top[^{}]*(has-proj|data-route)/.test(S) &&
    /tipA\(t\(key\)\)/.test(src.slice(src.indexOf('function NavTabs'), src.indexOf('function NavTabs') + 2600)) && src.slice(src.indexOf('function NavTabs'), src.indexOf('function NavTabs') + 2600).includes("'data-tab': k || 'home', ...tip,"))
  check('平级路由 canvas / home / library / mine：去掉首页浮层、冻结画布、直达素材库、回原页的几套状态',
    src.includes("const route = !homeVisible ? 'canvas' : !lib ? 'home' : isAssetTab(lib) ? 'library' : 'mine'") &&
    !/\b(directLibrary|homeReturn|homeAt|setHomeAt)\b/.test(src) && /\.ddp\.browsing>\.ddp-stage\{visibility:hidden\}/.test(S) &&
    /\.ddp-page\.enter,\.ddp-subpage\.enter\{animation:dd-page-in var\(--dd-d4\)/.test(S))
  check('Esc：先关弹层 / 菜单 / 快速预览 / 详情，浏览页顶层开着项目才回画布',
    /if \(libFocusNow\.current \|\| rootRef\.current\.querySelector\('\[aria-expanded="true"\], \.ddp-qview, \.ddp-newsheet, dialog\[open\], \.dd-pal, \.dd-tour'\)\) return\s*e\.preventDefault\(\)\s*goCanvas\(\)/.test(src))
  check('项目名 ▾：只在画布浮岛上、点它总是开项目菜单（回画布交给顶栏的「画布」页签，没有 away / 回到画布那套）；试用的带「试用」标和一键保留',
    /h\('button', \{ className: 'dd-pj' \+ \(open \? ' sel' : ''\), \.\.\.tipA\(name, t\(trial \? 'trialTip' : 'dProjMenu'\)\), 'aria-haspopup': 'menu', 'aria-expanded': !!open, onClick: start \}/.test(src) &&
    src.includes('const start = () => setOpen(!open)') && !/\baway\b[^\n]*onBack|onBack: \(\) => goCanvas\(\)|\.dd-ptab\.(away|on)\b/.test(src) && src.includes("op: 'keep', dir: where") &&
    T.ZH.trialKeep === '保留' && T.EN.trialKeep === 'Keep' && !('projBack' in T.ZH) && !('projBack' in T.EN) && T.ZH.noDesignYet === '还没有打开的设计' && T.EN.noDesignYet === 'No design open yet')
  // 模板：卡片不再直接「用这个开始」，只在快速预览 / 详情里开始；带上改过的存放位置；试过的不进最近
  const tplCardEl = T.AssetCard({ t, id: 'a', name: 'A', type: 'template', meta: '小程序，餐饮，3 屏', onOpen: () => {}, favorite: {}, onAction: undefined })
  const sysCardEl = T.AssetCard({ t, id: 'b', name: 'B', type: 'system', onOpen: () => {}, favorite: {}, onAction: () => {} })
  const tplMeta = findEl(tplCardEl, (el) => el.props?.className === 'dd-meta')
  const tplChips = tplMeta ? tplMeta.children.flat().filter(Boolean).map(text) : []
  check('模板卡片去掉直接开始（不渲染 .put 按钮，避免点了报错；收藏、授权标还在），副行是一行不装框的灰字（只靠间距分开），设计规范卡片的加入对话不变',
    !findEl(tplCardEl, (el) => el.type === 'button' && el.props?.className === 'put') && !!findEl(sysCardEl, (el) => el.type === 'button' && el.props?.className === 'put') &&
    tplChips.join('|') === '小程序|餐饮|3 屏' && src.includes("return h(AssetCard, { key: e.id, t, id: e.id, type: e.type, name, meta, preview, favorite, onOpen, onAction: () => onPutMarket(e) })") &&
    src.includes("credit ? h('abbr', { key: 'lic', className: 'lic', 'aria-label': t('mkUseBY') }, t('mkCredit')) : null") && !/className: 'asset-dots'/.test(src))
  check('详情 / 快速预览里「用这个开始」按模板隔离存放位置；改过才带进新建页（不再直接复制落盘，统一在新建页「加入对话」时才下载）',
    src.includes("const [localDest, setLocalDest] = useState(was?.localDest || '')") && !src.includes('const [saveDest, setSaveDest]') &&
    src.includes('h(SaveWhere, { t, where, value: destValue, onChange: setDestValue, onSay })') && src.includes('isTpl && where ? h(\'div\', { className: \'dr-where\' }') &&
    src.includes("...(dest ? { folder: dest } : null)") && !/\buseMarket\b|post\('muse'/.test(src) && !('saveBadDest' in T.ZH) && !('saveBadDest' in T.EN) && !('tplTrying' in T.ZH))
  // SaveWhere：默认目录未就绪时显示确认中（并快轮询 250ms）；展开后按 Esc 收起并把焦点交回「更改」按钮
  const runHooks = (fn, states = [], refs = []) => {
    const prev = [hookRun, keptRefs, keptAt]
    const box = { states, at: 0 }
    hookRun = box; keptRefs = refs; keptAt = 0
    try { return { out: fn(), states: box.states, refs } } finally { [hookRun, keptRefs, keptAt] = prev }
  }
  const swPending = runHooks(() => T.SaveWhere({ t, where: { base: '', inProject: false, ready: false }, value: '', onChange: () => {} })).out
  const swCustom = runHooks(() => T.SaveWhere({ t, where: { base: '', inProject: false, ready: false }, value: '/tmp/a', onChange: () => {} })).out
  check('存放位置：会话目录未就绪时显示「正在确认默认位置…」，轮询提速到 250ms；有自定义目录时不受阻塞',
    text(swPending).includes(T.ZH.saveChecking) && T.pollGap({ state: { saveReady: false }, heavy: 0 }) === 250 && text(swCustom).includes('a'))
  let swFocused = false
  const swRun = runHooks(() => T.SaveWhere({ t, where: { base: '/tmp/p', inProject: true, ready: true }, value: '', onChange: () => {} }),
    [true], [{ current: null }, { current: { focus: () => { swFocused = true } } }])
  const swEsc = { key: 'Escape', preventDefault() { this.dp = true }, stopPropagation() { this.sp = true } }
  swRun.out.props.onKeyDown(swEsc)
  check('存放位置：展开后按 Esc 收起输入框并把焦点还给「更改」按钮', swEsc.dp && swEsc.sp && swRun.states[0] === false && swFocused)
  // hwStore.bump：通知所有已挂载的列表订阅者刷新
  let bumped = 0
  const bumpFn = () => { bumped++ }
  T.hwStore.list = [{ id: 'x' }]
  T.hwStore.subs.add(bumpFn)
  T.hwStore.bump()
  T.hwStore.subs.delete(bumpFn)
  check('点通知条「保留」后 hwStore.bump 清缓存并通知已挂载的首页 / 我的列表刷新', T.hwStore.list === null && bumped === 1)
  check('首页最近设计不放试过没保留的模板；我的 › 设计里正式的在上，「试过的模板」单独一段不带多余说明，整卡收进方框',
    src.includes('.filter((w) => w.exists && w.trial !== true)') && src.includes('const formal = shown.filter((w) => !w.trial), tried = shown.filter((w) => w.trial)') &&
    src.includes("const keep = () => op(w, 'keep')") && T.ZH.triedTpls === '试过的模板' && T.EN.triedTpls === 'Tried templates' &&
    !('triedTip' in T.ZH) && !('triedTip' in T.EN) && !('newTplHint' in T.ZH) && !('newTplHint' in T.EN) &&
    /\.ddp \.ddp-library-page \.ddp-work\{border-radius:var\(--dd-r3\);background:var\(--dd-s1\);box-shadow:var\(--dd-ring\),var\(--dd-sh1\)\}/.test(S))
  // 输入框左侧设计台开关（issue #37）：真实驱动未就绪态、切视图携带旧 enabled、串行相反请求、分栏等待确认、浮动草稿部分清空与纯文字不强开
  const enT = T.makeT({ locale: { bind: () => (k) => T.EN[k] } })
  const sidInit = 'sTogInit_' + Date.now()
  const togWait = runHooks(() => T.ComposerToggle({ sid: sidInit, t })).out
  const origFetch = globalThis.fetch
  const sentBodies = []
  let nextToggleReply = null
  globalThis.fetch = async (url, init) => {
    const body = init?.body ? JSON.parse(init.body) : null
    if (String(url).endsWith('/toggle')) {
      sentBodies.push(body)
      if (typeof nextToggleReply === 'function') return await nextToggleReply(body)
      return { ok: true, status: 200, json: async () => ({ ok: true, enabled: body.enabled }) }
    }
    return { ok: true, status: 200, json: async () => ({ enabled: false }) }
  }
  try {
    // 1. 首次未读完前禁用且中性灰点（不闪绿点、不报 aria-pressed=true），点击不发请求
    togWait.props.onClick()
    check('输入框开关：首次状态未回来前按钮禁用且中性灰点（不闪绿点），点击不发请求',
      togWait.props.disabled === true && togWait.props.className === 'ddp-ctog pending' &&
      togWait.props['aria-pressed'] === undefined && sentBodies.length === 0)
    // 2. 开启 → 关闭成功（poll.state 仍留旧 enabled: true）→ 切视图拷贝旧快照 + 迟到 /view 带旧 enabled: true → 开关仍关闭 → 再点发出 enabled: true
    const sidView = 'sTogView_' + Date.now()
    const pView = T.poller(sidView)
    T.toggleStore(sidView).sync(true)
    pView.apply({ enabled: true, view: 'canvas', screens: [{ key: 'a.html' }], focus: 'a.html' })
    await T.toggleStore(sidView).set(false)
    pView.set({ ...pView.state, view: 'single' }) // 局部视图更新拷贝了旧 poll.state.enabled === true
    pView.set({ enabled: true, view: 'single', screens: [{ key: 'a.html' }, { key: 'b.html' }], focus: 'b.html' }) // 迟到的旧 /view 回包
    const togOffAfterView = runHooks(() => T.ComposerToggle({ sid: sidView, t })).out
    togOffAfterView.props.onClick()
    await new Promise(r => setTimeout(r, 15))
    const gView = T.toggleStore(sidView)
    check('输入框开关：关闭后切视图（携带旧 enabled: true）和迟到 /view 回包均不覆盖开关，再点真实发出 enabled: true',
      togOffAfterView.props.className === 'ddp-ctog off' && togOffAfterView.props['aria-pressed'] === false &&
      togOffAfterView.props.disabled === false && sentBodies.at(-1)?.session === sidView && sentBodies.at(-1)?.enabled === true &&
      gView.enabled === true && gView.pending === null && gView.lastConfirmedBy === 'manual')
    const sidSource = 'sTogSource_' + Date.now()
    const gSource = T.toggleStore(sidSource)
    nextToggleReply = async () => Response.json({ enabled: false, enabledBy: 'default' })
    await gSource.set(false)
    const confirmedSource = gSource.snap().enabledBy
    nextToggleReply = async () => Response.json({ error: 'persist failed' }, { status: 500 })
    const failed = await gSource.set(true).then(() => false, () => true)
    const rolledBack = runHooks(() => T.ComposerToggle({ sid: sidSource, t: enT })).out
    check('输入框开关：按服务端确认的来源显示，下一次失败后仍恢复默认关闭提示',
      failed && confirmedSource === 'default' && gSource.lastConfirmedBy === 'default' &&
      !gSource.enabled && gSource.enabledBy === 'default' && rolledBack.props.title.includes('or change the default in Plugins'))
    // 3. 串行相反请求 + 分栏插入等待确认：关闭 POST 在途时点「加入对话」，绝不并发第二条，先等 false 完成再发 true，确认后才插入宿主输入框
    const sidSer = 'sTogSer_' + Date.now()
    T.toggleStore(sidSer).sync(true)
    const queueRes = []
    const beforeSer = sentBodies.length
    nextToggleReply = () => new Promise((resolve) => { queueRes.push(resolve) })
    const pOff = T.toggleStore(sidSer).set(false)
    const inserted = []
    const errs = []
    T.insertDesignPrompt({
      sid: sidSer, text: '〔选定方向〕改首页', done: 'insertedSend', copy: false,
      hiddenComposer: false, hasInput: true,
      insertInComposer: (txt) => { inserted.push(txt); return true },
      copyDraft: async () => true, say: () => {}, sayErr: (m, act) => errs.push({ m, act }), again: (fn) => ({ run: fn }), t,
    })
    await new Promise(r => setTimeout(r, 10))
    const duringOff = { sent: sentBodies.length - beforeSer, firstVal: sentBodies[beforeSer]?.enabled, insertedCount: inserted.length }
    queueRes.shift()({ ok: true, status: 200, json: async () => ({ ok: true, enabled: false }) })
    await new Promise(r => setTimeout(r, 10))
    const duringOn = { sent: sentBodies.length - beforeSer, secondVal: sentBodies[beforeSer + 1]?.enabled, insertedCount: inserted.length }
    queueRes.shift()({ ok: true, status: 200, json: async () => ({ ok: true, enabled: true }) })
    await pOff
    await new Promise(r => setTimeout(r, 15))
    const enabledAfter3a = T.toggleStore(sidSer).enabled
    // 3b. 分栏恢复失败时绝不插入宿主输入框，给出带重试动作的报错，开关回滚为 false
    nextToggleReply = null
    await T.toggleStore(sidSer).set(false)
    nextToggleReply = async () => ({ ok: false, status: 500, json: async () => ({ ok: false, error: 'persist failed' }) })
    T.insertDesignPrompt({
      sid: sidSer, text: '〔新设计〕失败不入框', done: 'insertedSend', copy: false,
      hiddenComposer: false, hasInput: true,
      insertInComposer: (txt) => { inserted.push(txt); return true },
      copyDraft: async () => true, say: () => {}, sayErr: (m, act) => errs.push({ m, act }), again: (fn) => ({ run: fn }), t,
    })
    await new Promise(r => setTimeout(r, 15))
    check('分栏插入与串行队列：关闭在途时点加入对话不并发 POST，严格先 false 后 true，确认后才插进输入框；恢复失败不入框、回滚关闭且带重试报错',
      duringOff.sent === 1 && duringOff.firstVal === false && duringOff.insertedCount === 0 &&
      duringOn.sent === 2 && duringOn.secondVal === true && duringOn.insertedCount === 0 &&
      inserted.length === 1 && inserted[0] === '〔选定方向〕改首页' && enabledAfter3a === true &&
      T.toggleStore(sidSer).enabled === false && errs.length === 1 && errs[0].m === T.ZH.composerToggleFailed && typeof errs[0].act?.run === 'function',
      JSON.stringify({ duringOff, duringOn, inserted, errs: errs.length, enabledAfter3a, endVal: T.toggleStore(sidSer).enabled }))
    // 4. 浮动输入框：发送第一项等待开关确认期间加入第二项 → 只移除第一项、保留第二项；纯文字发送不打开开关
    const sidFloat = 'sTogFloat_' + Date.now()
    T.toggleStore(sidFloat).sync(false)
    let releaseFloat
    const beforeFloat = sentBodies.length
    nextToggleReply = () => new Promise((resolve) => { releaseFloat = resolve })
    const item1 = { text: '〔改字〕第一项', label: '第一项', icon: 'pick' }
    const item2 = { text: '〔改字〕第二项', label: '第二项', icon: 'pick' }
    let draft = { items: [item1], text: '附言', sending: false }
    const updateDraft = (patch) => { draft = { ...draft, ...patch } }
    const floatSubmitted = []
    const sendPromise = T.submitLocalDraft({
      sid: sidFloat, draft, busy: false, getDraft: () => draft, updateDraft,
      ia: { insertText: () => true, submit: async () => { floatSubmitted.push('submitted'); return true } },
      insertInComposer: (msg) => { floatSubmitted.push(msg); return true },
      copyDraft: async () => true, say: () => {}, sayErr: () => {}, t,
    })
    await new Promise(r => setTimeout(r, 10))
    const waitingBeforeAck = floatSubmitted.length === 0 && sentBodies.length === beforeFloat + 1
    // 等待开关确认期间用户又加入了第二项
    updateDraft({ items: [...draft.items, item2] })
    releaseFloat({ ok: true, status: 200, json: async () => ({ ok: true, enabled: true }) })
    await sendPromise
    // 4b. 纯文字发送尊重关闭态，不发 toggle 请求
    nextToggleReply = null
    await T.toggleStore(sidFloat).set(false)
    const beforePlain = sentBodies.length
    let plainDraft = { items: [], text: '直接改项目代码', sending: false }
    const plainSub = []
    await T.submitLocalDraft({
      sid: sidFloat, draft: plainDraft, busy: false, getDraft: () => plainDraft,
      updateDraft: (patch) => { plainDraft = { ...plainDraft, ...patch } },
      ia: { insertText: () => true, submit: async () => { plainSub.push('ok'); return true } },
      insertInComposer: (msg) => { plainSub.push(msg); return true },
      copyDraft: async () => true, say: () => {}, sayErr: () => {}, t,
    })
    const sidEn = 'sTogEn_' + Date.now()
    T.toggleStore(sidEn).sync(true)
    const togEn = runHooks(() => T.ComposerToggle({ sid: sidEn, t: enT })).out
    check('浮动输入框：带设计标签等到确认再提交且保留等待期间新加的第二项；纯文字发送不打开开关；英文文案与槽位完整',
      waitingBeforeAck && floatSubmitted.length === 2 && floatSubmitted[0].includes('第一项') && !floatSubmitted[0].includes('第二项') &&
      draft.items.length === 1 && draft.items[0] === item2 && draft.text === '' &&
      sentBodies.length === beforePlain && T.toggleStore(sidFloat).enabled === false && plainSub.length === 2 &&
      src.includes("ctx.slots.inject('conversation.input.left'") && src.includes("id: 'dsh-design-studio-toggle'") &&
      text(togEn) === 'Studio' && togEn.props.title === T.EN.composerToggleOnTip &&
      T.ZH.composerToggleFailed && T.EN.composerToggleFailed && S.includes('.ddp-ctog.on .dot{background:#22c55e;opacity:1}'),
      JSON.stringify({ waitingBeforeAck, floatSubmitted, remItems: draft.items.length, plainSent: sentBodies.length - beforePlain }))
    // 5. 未就绪（!ready 且无轮询在途）也必须先等 /toggle 确认；HTTP 200 {} 缺布尔 enabled 视作失败；等待期间切会话不丢选区（onDone 不提前清）、切全屏改入浮动草稿
    const sidUnready = 'sTogUnready_' + Date.now()
    let releaseBad
    const beforeUnready = sentBodies.length
    nextToggleReply = () => new Promise((resolve) => { releaseBad = resolve })
    const unreadyIns = []
    let unreadyDone = 0, unreadyFail = 0
    const retSync = T.insertDesignPrompt({
      sid: sidUnready, text: '〔选定方向〕未就绪', done: 'insertedSend', copy: false,
      hiddenComposer: false, hasInput: true,
      insertInComposer: (txt) => { unreadyIns.push(txt); return true },
      copyDraft: async () => true, say: () => {}, sayErr: () => {}, t,
      onDone: () => { unreadyDone++ }, onFail: () => { unreadyFail++ },
    })
    await new Promise(r => setTimeout(r, 10))
    const waitedWhenUnready = retSync === false && unreadyIns.length === 0 && unreadyDone === 0 && sentBodies.length === beforeUnready + 1
    // HTTP 200 但回包 {} 缺少布尔 enabled → 视作失败，不入框、不清选区、回滚未就绪
    releaseBad({ ok: true, status: 200, json: async () => ({}) })
    await new Promise(r => setTimeout(r, 15))
    const rejectedEmpty200 = unreadyIns.length === 0 && unreadyDone === 0 && unreadyFail === 1 && T.toggleStore(sidUnready).ready === false
    // 等待开启期间切会话：isCurrent 变 false → 绝不入框、绝不触发 onDone（选区不丢）
    const sidSwitch = 'sTogSwitch_' + Date.now()
    T.toggleStore(sidSwitch).sync(false)
    let releaseSwitch, stillCurrent = true, switchDone = 0, switchFail = 0
    const switchIns = []
    nextToggleReply = () => new Promise((resolve) => { releaseSwitch = resolve })
    const swRet = T.insertDesignPrompt({
      sid: sidSwitch, text: '〔元素〕选区', done: 'insertedSend', copy: false,
      hiddenComposer: false, hasInput: true,
      insertInComposer: (txt) => { switchIns.push(txt); return true },
      copyDraft: async () => true, say: () => {}, sayErr: () => {}, t,
      isCurrent: () => stillCurrent,
      onDone: () => { switchDone++ }, onFail: () => { switchFail++ },
    })
    stillCurrent = false // 回包前切换会话
    releaseSwitch({ ok: true, status: 200, json: async () => ({ ok: true, enabled: true }) })
    await new Promise(r => setTimeout(r, 15))
    // 等待开启期间从分栏切全屏：getHiddenComposer 变 true → 改入浮动草稿而不写入隐藏的宿主框
    const sidLayout = 'sTogLayout_' + Date.now()
    T.toggleStore(sidLayout).sync(false)
    let releaseLayout, isHidden = false, layoutDone = 0
    const layoutHost = [], layoutQueued = []
    nextToggleReply = () => new Promise((resolve) => { releaseLayout = resolve })
    T.insertDesignPrompt({
      sid: sidLayout, text: '〔改字〕布局切换', done: 'insertedSend', copy: false,
      hiddenComposer: false, getHiddenComposer: () => isHidden, hasInput: true,
      queueDraft: (item) => layoutQueued.push(item),
      insertInComposer: (txt) => { layoutHost.push(txt); return true },
      copyDraft: async () => true, say: () => {}, sayErr: () => {}, t,
      onDone: () => { layoutDone++ },
    })
    isHidden = true // 回包前切到全屏
    releaseLayout({ ok: true, status: 200, json: async () => ({ ok: true, enabled: true }) })
    await new Promise(r => setTimeout(r, 15))
    check('未就绪与切换边界：!ready 必等确认、200 {} 缺布尔判失败、等待时切会话保留选区不入框、切全屏改入浮动草稿',
      waitedWhenUnready && rejectedEmpty200 &&
      swRet === false && switchIns.length === 0 && switchDone === 0 && switchFail === 1 &&
      layoutHost.length === 0 && layoutQueued.length === 1 && layoutDone === 1,
      JSON.stringify({ waitedWhenUnready, rejectedEmpty200, swRet, switchIns, switchDone, switchFail, layoutHost, layoutQueued: layoutQueued.length, layoutDone }))
    // 6. 标注 makeMarkup 传 sidRef 不报 ReferenceError；isComposerHidden 实时认 fullscreen DOM；失败重试后 onDone 清掉待发区条目
    const sidMk = 'sTogMk_' + Date.now()
    T.toggleStore(sidMk).sync(false)
    nextToggleReply = null
    const mkSidRef = { current: sidMk }
    const mkIns = []
    let mkClosed = false, mkErr = ''
    const { sendMark } = T.makeMarkup({
      sid: sidMk, sidRef: mkSidRef, st: { label: '首页', target: null }, stRef: { current: { url: 'http://127.0.0.1:1/a.html', target: null } },
      url: 'http://127.0.0.1:1/a.html', shown: [], ik: x => x.key, apis: { current: new Map() },
      stageRef: { current: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 300 }) } },
      markRun: { current: 1 }, markBusy: false, setMarkBusy: () => {}, setMark: (v) => { if (v === false) mkClosed = true },
      curScreen: null, insert: (txt) => { mkIns.push(txt); return true },
      say: (m, _a, err) => { if (err) mkErr = m }, t,
    })
    const fsPane = { closest: (sel) => sel === '[data-sidebar-right-panel="fullscreen"]' ? {} : null }
    const normPane = { closest: () => null }
    // 模拟手改文字首次失败进入待发区 → 点错误条重试成功后 onDone 清空待发区
    const sidRetry = 'sTogRetry_' + Date.now()
    T.toggleStore(sidRetry).sync(false)
    let heldList = [], retryAct = null, retryInserted = 0
    let heldEntry = null
    const holdFn = () => { if (!heldEntry) { heldEntry = { message: '改字' }; heldList.push(heldEntry) } }
    const dropFn = () => { if (heldEntry) { const x = heldEntry; heldEntry = null; heldList = heldList.filter(i => i !== x) } }
    nextToggleReply = async () => ({ ok: false, status: 500, json: async () => ({ ok: false, error: 'persist failed' }) })
    T.insertDesignPrompt({
      sid: sidRetry, text: '〔改字〕', done: 'insertedSend', copy: false,
      hiddenComposer: false, hasInput: true,
      insertInComposer: () => { retryInserted++; return true },
      copyDraft: async () => true, say: () => {}, sayErr: (_m, a) => { retryAct = a }, again: (fn) => ({ run: fn }), t,
      onDone: dropFn, onFail: holdFn,
    })
    await new Promise(r => setTimeout(r, 15))
    const heldAfterFail = heldList.length === 1 && retryInserted === 0 && typeof retryAct?.run === 'function'
    nextToggleReply = null
    retryAct.run()
    await new Promise(r => setTimeout(r, 15))
    const clearedAfterRetry = heldList.length === 0 && retryInserted === 1
    check('标注工厂、实时全屏检测与失败重试：makeMarkup 接收 sidRef、isComposerHidden 实时识别全屏、重试成功后清掉待发区',
      typeof sendMark === 'function' && !mkErr && !mkClosed &&
      T.isComposerHidden(fsPane, sidMk) === true && T.isComposerHidden(normPane, sidMk) === true &&
      heldAfterFail && clearedAfterRetry &&
      src.includes('makeMarkup({ sid, sidRef,') && src.includes('if (b.asking) return') && src.includes('added = await onAdd('),
      JSON.stringify({ mkErr, heldAfterFail, clearedAfterRetry, heldLen: heldList.length, retryInserted }))
  } finally {
    globalThis.fetch = origFetch
  }
}

// ── 旗舰升级：去 AI 味外壳、模板预览返回 / 全屏、真机舞台、演示屏内转场、iPhone 16 / 17 画幅 ──
{
  const T = mod._test, t = T.makeT({}), S = T.STYLE
  const pick = (sel) => { const i = S.indexOf(sel); return i < 0 ? '' : S.slice(i, S.indexOf('}', i) + 1) }
  const kids = (el) => { const out = []; const walk = (x) => { if (!x || typeof x !== 'object') return; if (Array.isArray(x)) return x.forEach(walk); out.push(x); walk(x.props?.children); (x.children || []).forEach(walk) }; walk(el); return out }
  // 1. 去 AI 味：外壳不再有蓝紫硬编码渐变、霓虹外发光、四色彩虹分段、四角星
  check('去 AI 味：外壳样式里没有蓝紫硬编码渐变和紫色光晕', !/#2f5fe8|#7c3aed|#4f46e5|#a21caf|#0f766e|#c2410c/i.test(S) && !/linear-gradient\(135deg,#2f5fe8/.test(S))
  check('去 AI 味：主按钮、对比拖柄不再发青色霓虹光，顶栏彻底移除多余 Logo 占位', !/0 0 26px color-mix\(in srgb,var\(--dd-c2\)/.test(S) && !/0 0 24px color-mix\(in srgb,var\(--dd-c2\)/.test(S) &&
    !/0 6px 22px color-mix\(in srgb,var\(--dd-c2\)/.test(S) && !/ddp-knob[^{]*\{[^}]*var\(--dd-c2\)/.test(S) && !/ddp-knob::before\{[^}]*linear-gradient/.test(S) &&
    /\.ddp :is\(\.dd-bar,\.dd-cvbar\) \.ddp-btn\.pri\{[^}]*box-shadow:var\(--dd-sh1\)/.test(S) && !/\.dd-logo/.test(S))
  check('去 AI 味：通用主按钮、拖动条圆头和按住光圈、底栏工具高亮都不再带青色外发光', /\.ddp \.dd-bt\.pri\{[^}]*box-shadow:var\(--dd-sh1\)\}/.test(S) &&
    !/box-shadow:[^;}]*color-mix\(in srgb,var\(--dd-c[12]\) \d+%,transparent\)/.test(S) && !/dd-slw>i\{[^}]*var\(--dd-c2\)/.test(S))
  check('去 AI 味：滑块进度、进度条、首页标题强调都是纯色，不再渐变裁切字', !/linear-gradient\(90deg,var\(--dd-c1\),var\(--dd-c2\)\)/.test(S) && /\.ddp \.dd-prog>i\{[^}]*background:var\(--dd-t1\)/.test(S) &&
    /\.ddp \.ddp-hero h1 em\{font-style:normal;color:var\(--dd-t1\)/.test(S) && !/ddp-hero h1 em\{[^}]*background-clip:text/.test(S))
  // 窗框与纸页：顶栏 + 二级页签条是更深一层的窗框，内容是一整张纸；一级选中是窗框上浮起的小纸片，二级选中是连着纸的文件夹页签，三级印在纸上
  const tok = (k, dark) => { const m = (dark ? /body\[data-ds-dark-theme\] \.ddp\{[^}]*\}/ : /\n\.ddp\{\s*--dd-bg:[^}]*\}/).exec(S); const v = m && new RegExp('--' + k + ':([^;}]+)').exec(m[0]); return v ? v[1].trim() : '' }
  const lum = (hex) => { const h = hex.length === 4 ? hex.slice(1).replace(/./g, '$&$&') : hex.slice(1); const n = parseInt(h, 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255].reduce((a, c) => a + c, 0) / 3 }
  const [chL, paL, s2L, chD, paD, s2D] = [tok('dd-chrome'), tok('dd-paper'), tok('dd-s2'), tok('dd-chrome', true), tok('dd-paper', true), tok('dd-s2', true)]
  check('窗框与纸页色值：浅色窗框比纸深、纸比中性灰卡台亮；深色窗框比纸深、纸比卡台深，两档都拉开至少 8 个色阶（卡台在纸上看得清）',
    [chL, paL, chD, paD].every((x) => /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(x)) && s2L === '#f2f1ec' && s2D === '#202024' &&
    lum(paL) - lum(chL) >= 16 && lum(paL) - lum(s2L) >= 8 && lum(paD) - lum(chD) >= 8 && lum(s2D) - lum(paD) >= 8 &&
    !!tok('dd-lift') && !!tok('dd-lift', true) && !!tok('dd-chrome-fg') && !!tok('dd-chrome-fg', true) && !!tok('dd-tabhi') && !!tok('dd-tabhi', true),
    JSON.stringify({ chL, paL, chD, paD }))
  check('窗框与纸页：浏览页铺纸（页面底色跟着换成纸色），实底顶栏是窗框色 + 底下纸的上沿细线；有二级页签条时细线挪到页签条底下，快速预览 / 风格详情盖住页签条时细线回到顶栏',
    /\.ddp \.ddp-home\{--dd-bg:var\(--dd-paper\);--dsw-alias-bg-base:var\(--dd-paper\)\}/.test(S) &&
    /\.ddp \.dd-top\.solid\{background:var\(--dd-chrome\);box-shadow:inset 0 -1px 0 var\(--dd-line\)\}/.test(S) &&
    S.includes('.ddp:has(.ddp-page.current .ddp-lib>.bd>:is(.ddp-assetbrowser,.ddp-mine-content)>.ddp-mkbar) .dd-top.solid{box-shadow:none}') &&
    S.includes('.ddp:has(.ddp-page.current .ddp-assetbrowser>.ddp-qview,.ddp-page.current .ddp-mine-content>.ddp-subpages>.current>.ddp-swd) .dd-top.solid{box-shadow:inset 0 -1px 0 var(--dd-line)}'))
  check('顶栏一级页签：拆掉外圈胶囊轨道，四格直接落在窗框上；选中是 8px 圆角的浮起小纸片（纸色 + --dd-lift 高光 / 发丝描边，深浅同一套变量），没选中是窗框灰字、悬停亮一点，选中字用正文色',
    /\.ddp \.dd-nav\{position:relative;display:flex;flex:none;gap:2px;padding:2px;border-radius:10px;background:transparent;box-shadow:none\}/.test(S) &&
    /\.ddp \.dd-nav::before\{[^}]*border-radius:8px;background:var\(--dd-paper\);box-shadow:var\(--dd-lift\);/.test(S) &&
    /\.ddp \.dd-nav:not\(\.on\) \.dd-navt\.on\{background:var\(--dd-paper\);box-shadow:var\(--dd-lift\)\}/.test(S) &&
    /\.ddp \.dd-nav \.dd-navt\{[^}]*border-radius:8px;background:transparent;color:var\(--dd-chrome-fg\);/.test(S) && /\.ddp \.dd-nav \.dd-navt:hover\{color:var\(--dd-t2\)\}/.test(S) &&
    !/body\[data-ds-dark-theme\] \.ddp \.dd-nav/.test(S) && !/\.ddp \.dd-nav\{[^}]*var\(--dd-f2\)/.test(S) &&
    /\.ddp \.dd-nav \.dd-navt\.on\{color:var\(--dd-t1\)/.test(S) && /\.ddp \.dd-nav \.dd-navt\.on:focus-visible\{outline-color:var\(--dd-t1\)\}/.test(S) && !/\.dd-navt\.on\{color:#fff/.test(S) &&
    !/\.dd-navdot/.test(S))
  const FT = '.ddp .ddp-mkbar .dd-seg.mktabs:is(.ddp-assetseg,.ddp-mineseg)'
  check('二级页签 = 文件夹页签（素材库、我的一个样）：拆掉分段轨道和滑块；选中那张纸色、上两角 10px 圆、发丝线描左上右、底边裁平不画线（盖住纸上沿、和纸连成一片），两边 10px 反向圆角；没选中是窗框灰字 + 安静的等宽小数字（不再是白底数字砖）',
    pick(FT + '{').includes('background:transparent;box-shadow:none;overflow:visible') && pick(FT + '{').includes('align-self:end') && pick(FT + '::before{') === FT + '::before{display:none}' &&
    pick(FT + '>button{').includes('height:34px;border-radius:10px 10px 0 0;background:transparent;color:var(--dd-chrome-fg)') && pick(FT + '>button{').includes('overflow:visible') &&
    pick(FT + '>button.on{') === FT + '>button.on{z-index:1;background:var(--dd-paper);color:var(--dd-t1);font-weight:650;box-shadow:var(--dd-tabhi),0 0 0 1px var(--dd-line);clip-path:inset(-2px -12px 0 -12px)}' &&
    S.includes(FT + '>button.on::before,' + FT + '>button.on::after{content:\'\';position:absolute;bottom:0;width:10px;height:10px;pointer-events:none}') &&
    S.includes(FT + '>button.on::before{left:-10px;background:radial-gradient(circle at 0 0,transparent 8.5px,var(--dd-line) 9px,var(--dd-line) 10px,var(--dd-paper) 10.5px)}') &&
    S.includes(FT + '>button.on::after{right:-10px;background:radial-gradient(circle at 100% 0,transparent 8.5px,var(--dd-line) 9px,var(--dd-line) 10px,var(--dd-paper) 10.5px)}') &&
    pick(FT + '>button small{').includes('background:none;color:var(--dd-chrome-fg);font:450 11px/1 ui-monospace') && pick(FT + '>button small{').includes('opacity:1}') && !/\.ddp-(?:asset|mine)seg[^{}]*small\{[^}]*opacity:\./.test(S) && !/\.ddp-assetseg>button\.on small\{background:var\(--dd-t1\)/.test(S) &&
    !/\.ddp-assetseg\.ddp-assetseg::before\{background/.test(S) && !/\.ddp-assetseg\.ddp-assetseg\{background:var\(--dd-f2\)/.test(S) && !/--seg-c|--tab-c/.test(S + src) &&
    Object.values(T.ASSET_LOOK).every((x) => x.length === 1 && !/^#/.test(x[0])) && T.ASSET_LOOK.components[0] !== 'sparkle' && T.ASSET_LOOK.components[0] === 'states')
  {
    const mark = T.BrandMark()
    const parts = kids(mark)
    check('顶栏去重：删掉顶栏最左多余 Logo 按钮和旧 dHome 文案，BrandMark 保留单色精工 SVG', mark.type === 'svg' && mark.props.className === 'dd-mark' &&
      parts.some((x) => x.type === 'rect' && x.props.className === 'bd') && parts.some((x) => x.type === 'path' && x.props.className === 'in') && !src.includes("art('brand-mark'") &&
      !/className: 'dd-logo'/.test(src) && !('dHome' in T.ZH) && !('dHome' in T.EN))
  }
  // 2. 全页详情吸顶头 + 实体返回胶囊；试用态顶栏常驻「返回原设计」「保留」
  {
    const backs = []
    const head = T.AssetHeader({ t, name: 'A', onBack: () => backs.push(1), favorite: {} })
    const back = head.children.flat().find((x) => x && x.type === 'button')
    back.props.onClick()
    check('全页详情头：「← 返回」是带边框的实体胶囊（34 高），头部吸顶毛玻璃 + 底线', backs.length === 1 && back.props.className.includes('asset-back') && !back.props.className.includes('ghost') &&
      /\.ddp \.ddp-assethead:not\(\.inpeek\)\{position:sticky;top:0;z-index:5;[^}]*backdrop-filter:var\(--dd-blur\);box-shadow:inset 0 -1px 0 var\(--dd-line\)\}/.test(S) &&
      /\.ddp \.ddp-assethead \.dd-bt\.asset-back\{flex:none;height:34px;padding:0 12px 0 9px;gap:5px;border-radius:10px;background:var\(--dd-s1\);box-shadow:inset 0 0 0 1px var\(--dd-line2\),var\(--dd-sh1\);color:var\(--dd-t1\)/.test(S) &&
      /\.ddp \.ddp-assethead \.dd-bt\.asset-back:hover\{background:var\(--dd-f2\)\}/.test(S))
    const acts = []
    const bar = T.TrialBar({ t, onKeep: () => acts.push('keep') })
    const btns = bar.children.flat().filter(Boolean)
    btns.forEach((b) => b.props.onClick())
    check('试用态顶栏：只常驻「保留」（带说明）；「返回原设计」随模板直接落盘那条路一起去掉了', acts.join() === 'keep' && btns.length === 1 && text(btns[0]).includes('保留') &&
      btns[0].props['data-tip'] && btns[0].props['aria-label'] && btns[0].props.className.includes('dd-trkeep') && !('prevDesign' in T.ZH) && !('trialBackTip' in T.EN))
    check('试用态接线：只在画布左浮岛、st.trial 时挂在项目名右边（顶栏里没有）；不再记「试用前的原设计」',
      !src.includes('trialPrev') && src.includes("!addr && st?.trial ? h(TrialBar, { key: 'trial', t, onKeep: () => keepTrial() }) : null") &&
      src.indexOf("h(TrialBar, { key: 'trial'") > src.indexOf("key: 'proj', t, history") &&
      src.indexOf("h(TrialBar, { key: 'trial'") > src.indexOf("const cvBar = () => {") && src.indexOf("h(TrialBar, { key: 'trial'") < src.indexOf("h('div', { key: 'r', className: 'dd-cvbar-r' }") &&
      !/\.dd-trback/.test(S) && !/\.dd-(top|bar)[^{}]*\.dd-trialbar/.test(S) &&
      /\.ddp \.dd-cvbar \.dd-trialbar \.dd-trkeep\{[^}]*color:color-mix\(in srgb,var\(--dd-ok\) 70%,#000\)/.test(S) &&
      T.ZH.trialKeepTip && T.EN.trialKeepTip)
  }
  // 3. 真机舞台：按模板真实画幅缩放、App 套 iPhone 外框（灵动岛 + Home 条），不裁不滚
  {
    check('模板画幅：先认 size（393x852 / 1440×900），没写或写坏按类型默认', JSON.stringify(T.tplSize({ kind: 'app', size: '393x852' })) === '[393,852]' &&
      JSON.stringify(T.tplSize({ kind: 'desktop', size: '1440×900' })) === '[1440,900]' && JSON.stringify(T.tplSize({ kind: 'app' })) === '[390,844]' &&
      JSON.stringify(T.tplSize({ kind: 'miniprogram', size: 'huge' })) === '[375,812]' && JSON.stringify(T.tplSize({ kind: 'nope' })) === '[1280,800]' && JSON.stringify(T.tplSize({ kind: 'web', size: '20x20' })) === '[1280,800]')
    const phone = T.deviceBox('app', [393, 852]), desk = T.deviceBox('desktop', [1280, 800])
    const sPhone = T.fitScale([1000, 600], phone), sDesk = T.fitScale([1000, 600], desk)
    check('舞台缩放：整台设备（含外框）长宽都装进去、不放大；全屏可放大到上限；量不到按 1', phone.join() === '415,874' && Math.abs(sPhone - 600 / 874) < 1e-9 && phone[1] * sPhone <= 600 && phone[0] * sPhone <= 1000 &&
      Math.abs(sDesk - 600 / 800) < 1e-9 && desk[0] * sDesk <= 1000 && T.fitScale([4000, 4000], phone) === 1 && T.fitScale([4000, 4000], phone, 2) === 2 && T.fitScale(null, phone) === 1)
    const layer = { type: 'div', props: { key: 's:a.jpg', className: 'ddp-stscr cur' }, children: [] }
    const st = T.FitStage({ t, kind: 'app', size: [393, 852], label: 'Now', full: false, onFull: () => {}, layers: [null, layer] })
    const dev = kids(st).find((x) => x.type === T.Device)
    const devTree = T.Device({ ...dev.props, children: dev.children })
    const vp = devTree.children.find((x) => x?.props?.className === 'ddp-vp')
    const isl = devTree.children.find((x) => x?.props?.className === 'ddp-island'), ind = devTree.children.find((x) => x?.props?.className === 'ddp-homeind')
    const full = kids(st).find((x) => x.type === 'button' && /stfull/.test(x.props.className || ''))
    check('App 模板舞台：真实 393×852 套 iPhone 外框（灵动岛 + 底部 Home 条），屏幕层在设备视口里，右上角有「全屏看」', st.props.className.includes('stage fit k-app') &&
      dev.props.kind === 'app' && dev.props.w === 393 && dev.props.h === 852 && vp.props.style.width === 393 && vp.props.style.height === 852 && [vp.children].flat(3).includes(layer) &&
      isl.props.style.display === 'block' && ind.props.style.display === 'block' && ind.props.style.bottom === 19 && full.props['aria-expanded'] === false && full.props['aria-label'] === '全屏看')
    const se = T.Device({ kind: 'app', w: 375, h: 667 })
    check('SE 矮屏：外框照旧，灵动岛和 Home 条都不画', se.children.find((x) => x?.props?.className === 'ddp-island').props.style.display === 'none' && se.children.find((x) => x?.props?.className === 'ddp-homeind').props.style.display === 'none')
    const fullOn = T.FitStage({ t, kind: 'desktop', size: [1440, 900], label: '', full: true, onFull: () => {}, layers: [layer] })
    check('全屏看：铺满面板（fixed），按钮变「退出全屏」带 Esc；顶栏与回顶部按钮让开，侧栏拖宽用 ResizeObserver 同步重定位', fullOn.props.className.includes(' full') && kids(fullOn).find((x) => x.type === 'button').props['aria-label'] === '退出全屏' &&
      /\.ddp \.ddp-mkd \.stage\.fit\.fit\.full\{position:fixed;inset:0;z-index:60/.test(S) && /\.ddp:has\(\.ddp-mkd \.stage\.fit\.full\) :is\(\.ddp-top,\.ddp-floatchat,\.dr-hd,\.dr-bar,\.ddp-totop\)\{visibility:hidden\}/.test(S) &&
      /new ResizeObserver\(place\)/.test(T.FitStage.toString()) &&
      /if \(isEsc\(ev\)\) \{ ev\.preventDefault\(\); ev\.stopPropagation\(\); setFull\(false\) \}/.test(src))
    { const src = T.FitStage.toString()
      check('快速预览舞台按浮层可见区收高、让开底下对话条与切屏条，不重复减 scrollTop；全屏时不插手', /closest\('\.ddp-qbox>\.ddp-mkd'\)/.test(src) && /\.ddp-floatchat/.test(src) && /!full && el/.test(src) &&
        !/bottom - r\.top - sc\.scrollTop/.test(src) && /bottom - r\.top/.test(src) && /if \(fc\) ro\.observe\(fc\)/.test(src) &&
        /Math\.max\(300, want\)/.test(src) && /new ResizeObserver\(fit\)/.test(src) && /el\.style\.height = '' *\}/.test(src)) }
    check('舞台样式：不写死 390 宽 / 50vh 高、不出滚动条（overflow:hidden），设备居中按 scale 缩、不被详情列挤矮（flex:none）；Home 条 134×5 圆角、点不到', /\.ddp \.ddp-mkd \.stage\.fit\.fit\{position:relative;display:block;flex:none;height:clamp\(340px,60vh,720px\);[^}]*overflow:hidden/.test(S) &&
      /\.ddp \.ddp-qbox \.ddp-mkd \.stage\.fit\.fit\{height:clamp\(320px,62vh,680px\)/.test(S) && /\.ddp-homeind\{position:absolute;left:50%;width:134px;height:5px;margin-left:-67px;border-radius:999px;[^}]*pointer-events:none\}/.test(S) &&
      /\.ddp \.ddp-mkd \.stage\.fit\.fit \.ddp-stscr>iframe\.live\{display:block;width:100%;height:100%/.test(S) && /\.ddp-island::after\{/.test(S))
    const e = { id: 'x', type: 'template', kind: 'app', size: '393x852', screens: [{ title: 'a' }, { title: 'b' }] }
    const md = T.MarketDetail({ t, e, favorite: { saved: null, add: {}, onSay: () => {} }, onBack: () => {}, onUseTpl: () => {}, onPutMarket: () => {}, onSay: () => {} })
    check('详情还没拿到截图：不硬画空手机，先显示准备中', !kids(md).some((x) => x.type === T.FitStage) && text(md).includes(t('mkStaging')))
    {
      // 目录带了封面图（thumb）：截图清单还没来也先用 mthumb 垫一台（不露「正在准备预览…」），胶片带按屏数占位（空格子，读屏 / Tab 跳过）
      const eT = { ...e, id: 'x-thumb', thumb: 'x-thumb.webp', screens: [{ title: 'a' }, { title: 'b' }, { title: 'c' }] }
      const mdT = T.MarketDetail({ t, e: eT, favorite: { saved: null, add: {}, onSay: () => {} }, onBack: () => {}, onUseTpl: () => {}, onPutMarket: () => {}, onSay: () => {} })
      const fsT = kids(mdT).find((x) => x.type === T.FitStage)
      const phImg = fsT && kids(fsT).find((x) => x.type === 'img')
      const sk = kids(mdT).find((x) => /\bdr-strip\b/.test(x.props?.className || '') && /\bskel\b/.test(x.props.className))
      check('有封面图的模板：截图没到先拿 mthumb 垫在 FitStage 里，不出「正在准备预览…」；胶片带 3 格空占位、点不到', !!fsT && !text(mdT).includes(t('mkStaging')) &&
        !!phImg && /mthumb\?/.test(phImg.props.src) && fsT.props.hasDots === true && !!sk && sk.props['aria-hidden'] === true &&
        kids(sk).filter((x) => /dr-thumb/.test(x.props?.className || '')).every((b) => b.props.tabIndex === -1) && kids(sk).filter((x) => /dr-thumb/.test(x.props?.className || '')).length === 3,
        JSON.stringify({ fs: !!fsT, img: phImg && phImg.props.src, sk: sk && sk.props }))
    }
    const ph = T.SingleThumb({ kind: 'app', src: '/a.webp' }), web = T.SingleThumb({ kind: 'web', src: '/a.webp' })
    const stack = T.PaperStack({ kind: 'miniprogram', srcs: ['/a.jpg', '/b.jpg'] })
    check('模板卡封面：App / 小程序套手机细框 + 迷你灵动岛（单屏带 container-type:size，裂图回退不留黑框），网页不套', ph.props.className === 'ddp-singlethumb phone' && ph.children[0].props.className === 'ddp-phthumb' && web.props.className === 'ddp-singlethumb' &&
      stack.props.className === 'ddp-paperstack phone' && /\.ddp \.ddp-paperstack\.phone>\.front::after,\.ddp \.ddp-phthumb::after\{/.test(S) &&
      /\.ddp \.ddp-singlethumb\.phone\{[^}]*container-type:size/.test(S) && /\.ddp \.ddp-paperstack\.phone img:not\(\.dd-art\)\{/.test(S) &&
      /PHONE_KIND\[kind\] && !frontDead \? ' phone' : ''/.test(T.PaperStack.toString()))
    check('交叉审查 P0 回归：素材库选中分段焦点圈不用白框、全屏焦点陷阱跳过 hidden 元素并拦截后台上下键、详情按 key 独立记 loaded',
      !/\.ddp-assetseg>button\.on:focus-visible\{outline-color:#fff\}/.test(S) &&
      /\.ddp-assetseg>button\.on:focus-visible\{outline-color:var\(--dd-t1\)\}/.test(S) &&
      /getComputedStyle\(x\)\.visibility !== 'hidden'/.test(T.QuickPeek.toString()) &&
      /if \(fullStage\) return/.test(T.QuickPeek.toString()) &&
      /const markLoaded = \(key\) => setLoaded/.test(T.MarketDetail.toString()) &&
      /const done = isCur \? \(\) => markLoaded\(key\) : undefined/.test(T.MarketDetail.toString()))
  }
  // 4. 演示：静止外壳 + 屏内转场；底栏 / 页签切换走溶入
  {
    let d = { stack: [{ key: 'a.html', state: '' }], layers: [{ id: 1, key: 'a.html', state: '', dir: 0, shown: true }] }
    const seq = { current: 1 }
    const nav = T.makeDemoNav({ setDemo: (f) => { d = typeof f === 'function' ? f(d) : f }, demoSeq: seq, fileTarget: true })
    nav.demoGo('/b.html', '', false, '', true)
    const tab1 = d.layers[1].tr === 'tab' && d.layers[1].dir === 1 && d.stack.map((x) => x.key).join() === 'a.html,b.html'
    nav.demoShown(2)
    nav.demoGo('/c.html', '', false, '')
    const push = !d.layers[d.layers.length - 1].tr && d.layers[d.layers.length - 1].dir === 1
    nav.demoGo('', '', true, '', true)
    const pop = !d.layers[d.layers.length - 1].tr && d.layers[d.layers.length - 1].dir === -1
    nav.demoGo('/b.html', '', false, '', true)
    const same = d.layers[d.layers.length - 1].key === 'b.html'
    check('makeDemoNav：第 5 个参数 tab 记 tr:"tab"（底栏切页签），不给就是普通推屏，返回不算页签', tab1 && push && pop && same, JSON.stringify(d))
    const top = { id: 2, dir: 1, shown: false }, under = { id: 1, dir: 0, shown: true }
    const cls = (l, tp) => T.demoLayerClass(l, tp)
    check('演示层样式：顶层没载好 wait、底层等顶层载好才 out；前进 f、返回 b（含曾返回的底层再前进仍按新方向 f）、页签 t，第一屏直接显示',
      cls(top, top) === 'lay top wait f' && cls(under, top) === 'lay under f' && cls(under, { ...top, shown: true }) === 'lay under out f' &&
      cls({ id: 1, dir: -1, shown: true }, { id: 2, dir: 1, shown: false }) === 'lay under f' &&
      cls({ id: 1, dir: -1, shown: true }, { id: 2, dir: 1, shown: true }) === 'lay under out f' &&
      cls({ id: 3, dir: -1, shown: false }, { id: 3, dir: -1, shown: false }) === 'lay top wait b' && cls(under, { id: 3, dir: -1, shown: true }) === 'lay under out b' &&
      cls({ id: 4, dir: 1, tr: 'tab', shown: false }, { id: 4, dir: 1, tr: 'tab', shown: false }) === 'lay top wait t' && cls({ id: 1, dir: 0, shown: true }, { id: 1, dir: 0, shown: true }) === 'lay top f')
    const demoMatch = /      if \(demo\) \{\r?\n        const aside = rightOn/.exec(src)
    const demoAt = demoMatch ? demoMatch.index : -1
    const demoSrc = demoAt >= 0 ? src.slice(demoAt, src.indexOf('      } else if (inStAll) {', demoAt)) : ''
    check('演示：只渲染一台静止的设备外壳，各层屏放进它的视口（.ddp-demo-stage），不再每层各包一台设备', (demoSrc.match(/h\(Device,/g) || []).length === 1 &&
      demoSrc.indexOf("h('div', { className: 'ddp-demo-stage ' + motion }, ...layers)") > demoSrc.indexOf('h(Device, {') && T.DEMO_IOS.app && T.DEMO_IOS.miniprogram && T.DEMO_IOS.tablet && !T.DEMO_IOS.web && !T.DEMO_IOS.desktop)
    check('演示过场：iOS 推屏 380ms (.32,.72,0,1)、旧屏左移 28% 压暗 .18、返回旧屏在上层滑走、页签溶入 .986→1，减少动态效果淡出底层不遮挡',
      /\.ddp-demo-stage\.ios \.lay\{transition:transform 380ms cubic-bezier\(\.32,\.72,0,1\)/.test(S) && /\.ddp-demo-stage\.ios \.lay\.top\.f\.wait\{transform:translate3d\(100%,0,0\)\}/.test(S) &&
      /\.ddp-demo-stage\.ios \.lay\.under\.f\.out\{transform:translate3d\(-28%,0,0\)\}/.test(S) && /\.ddp-demo-stage\.ios \.lay\.under\.f\.out::after\{opacity:\.18\}/.test(S) &&
      /\.ddp-demo-stage\.ios \.lay\.under\.b\{z-index:3;box-shadow:-14px 0 36px rgba\(0,0,0,\.22\)\}/.test(S) && /\.ddp-demo-stage\.ios \.lay\.under\.b\.out\{transform:translate3d\(100%,0,0\)\}/.test(S) &&
      /\.ddp-demo-stage \.lay\.top\.t\.wait\{opacity:0;transform:scale\(\.986\)\}/.test(S) &&
      /@media \(prefers-reduced-motion:reduce\)\{\s*\.ddp \.ddp-demo-stage \.lay\{transform:none!important[\s\S]*?\.ddp \.ddp-demo-stage \.lay\.top\.wait,\.ddp \.ddp-demo-stage \.lay\.under\.out\{opacity:0\}/.test(S) &&
      !/\.ddp-demo \.lay\.wait\.f\{transform:translateX\(var\(--dd-x3\)\)\}/.test(S))
    check('演示手机类：画布演示层把 demoTouch（DEMO_IOS：app / miniprogram / tablet）交给 Screen，网页 / 桌面不给；Screen 换帧、载好、开关时 demo 消息都带 touch',
      demoSrc.includes('demoTouch: !!DEMO_IOS[kind]') && demoSrc.indexOf('demoTouch: !!DEMO_IOS[kind]') > demoSrc.indexOf('demo: isTop,') &&
      (src.match(/if \(p\.demo\) postTo\(id, \{ type: 'demo', on: true, touch: !!p\.demoTouch \}\)/g) || []).length === 2 &&
      src.includes("useEffect(() => { if (cur) postTo(cur, { type: 'demo', on: !!props.demo, touch: !!props.demoTouch }) }, [!!props.demo, !!props.demoTouch])") &&
      !/type: 'demo', on: (true|!!props\.demo) \}/.test(src) &&
      ['app', 'miniprogram', 'tablet'].every((k) => !!T.DEMO_IOS[k]) && ['web', 'desktop', 'poster', 'slides'].every((k) => !T.DEMO_IOS[k]))
    check('Screen 把页面报的 tab 透传给 onNav（第 5 个参数），拉取失败也触发 onShown 防演示冻死', src.includes("d.hash : '', d.tab === true)") && src.includes('if (!curRef.current) { setFailed(true); if (P.current.onShown) P.current.onShown() }'))
    const pk = fs.readFileSync(new URL('../lib/picker.js', import.meta.url), 'utf8')
    check('picker：仅显式底栏 / 页签或底部 2–6 项导航条才带 tab:true（不误伤顶部导航与页脚）；试用时挂 data-dsh-demo，按压用独立 scale .968',
      pk.includes(`const DEMO_TAB_SEL = '[role="tablist"], [role="tab"], .tabbar, .tab-bar, .tabs, .dock, .bottom-bar, .bottom-nav, .tab-nav, .pill-bar'`) &&
      pk.includes('function isDemoTab(el)') && pk.includes('const tab = !l.back && isDemoTab(el)') && pk.includes('...(tab ? { tab: true } : null)') &&
      pk.includes("else if (d.type === 'demo') setDemoMode(!!d.on, !!d.touch)") && pk.includes("root.setAttribute('data-dsh-demo', '1')") && pk.includes("root.removeAttribute('data-dsh-demo')") &&
      pk.includes("':where(:active){scale:.968;opacity:.86}'") && pk.includes('@media (prefers-reduced-motion:reduce){') && !/:active\{[^}]*transform:/.test(pk.slice(pk.indexOf('const DEMO_TOUCH'), pk.indexOf('let demoStyle'))))
  }
  // 5. iPhone 16 / 17 画幅预设（默认 App 画幅不变）
  {
    const app = T.KIND_PRESETS.app || []
    const has = (list, w, ht) => list.some((x) => x[0] === w && x[1] === ht)
    const dev = T.deviceOptions('app').map(([, , wh]) => wh.join('x'))
    check('iPhone 预设：App 画幅菜单有 iPhone 16 / 16 Pro / 16 Pro Max / 14 / SE，多设备里也能一键选；默认仍 390×844', JSON.stringify(T.KIND_SIZE.app) === '[390,844]' &&
      has(app, 393, 852) && has(app, 402, 874) && has(app, 440, 956) && has(app, 390, 844) && has(app, 375, 667) && ['393x852', '402x874', '440x956'].every((x) => dev.includes(x)) &&
      ['393x852', '402x874', '440x956'].every((x) => T.pageSizes('app').grid.some(([w, ht]) => w + 'x' + ht === x)) && T.pageSizes('app').pick(390, 844) === '' && T.pageSizes('app').pick(402, 874) === '402x874')
    check('iPhone 预设名中英成对', ['szIp16', 'szIp16Pro', 'szIp16Max', 'szIp14', 'szIpSe'].every((k) => T.ZH[k] && T.EN[k]) && T.ZH.szIp16Pro === 'iPhone 16 Pro / 17' && T.EN.szIp16Max === 'iPhone 16 Pro Max' &&
      app.every((x) => typeof x[2] === 'string' && T.ZH[x[2]]))
  }
}

// ── v2.8.0：画布手势按帧写画面、顶栏量着收页签、素材库默认实时预览、体检文案补全、浏览器面板、look 降级抓图、轮询快路 ──
{
  const T = mod._test, S = T.STYLE
  const find = (el, ok) => {
    if (el == null || el === false || typeof el !== 'object') return null
    if (Array.isArray(el)) { for (const x of el) { const r = find(x, ok); if (r) return r } return null }
    if (ok(el)) return el
    return find(el.props?.children, ok) || find(el.children || [], ok)
  }
  // 1. 画布：滚轮 / 捏合 / 拖着平移时每帧只写画面，不过 React；停了（滚轮 120ms 后、松手）才提交；键盘监听只挂一次
  {
    const { Canvas, layoutGrid: lg, fitCam: fc } = T
    const saved = { RO: globalThis.ResizeObserver, gcs: globalThis.getComputedStyle, st: globalThis.setTimeout, ct: globalThis.clearTimeout, raf: globalThis.requestAnimationFrame, caf: globalThis.cancelAnimationFrame, wa: window.addEventListener, wr: window.removeEventListener }
    const timers = [], rafs = [], winAdds = []
    const win = new Map()
    globalThis.ResizeObserver = class { constructor(cb) { this.cb = cb } observe() {} disconnect() {} }
    globalThis.getComputedStyle = () => ({ backgroundSize: 'auto', backgroundPosition: '0 0', transform: 'none' })
    globalThis.requestAnimationFrame = (fn) => { rafs.push(fn); return rafs.length }
    globalThis.cancelAnimationFrame = () => {}
    window.addEventListener = (k, fn) => { winAdds.push(k); win.set(k, fn) }
    window.removeEventListener = (k) => { win.delete(k) }
    try {
      const box = { states: [], at: 0 }, refs = [], fx = { deps: [], at: 0, queue: [] }
      let wheel = null
      const zoomLab = { textContent: '' }
      const stage = { clientWidth: 1000, clientHeight: 900, addEventListener: (k, fn) => { if (k === 'wheel') wheel = fn }, removeEventListener: () => {}, getBoundingClientRect: () => ({ left: 0, top: 0 }),
        querySelector: (q) => (q.includes('.ddp-zoom') ? zoomLab : {}), closest: () => null, focus: () => {} }
      const classes = new Set()
      const world = { style: {}, children: [], classList: { remove: (c) => classes.delete(c), add: (c) => classes.add(c) } }
      const dots = { style: {} }
      const props = { t: T.makeT('zh'), screens: [{ key: 'a.html', url: 'http://x/a.html' }, { key: 'b.html', url: 'http://x/b.html' }], kind: 'embedded', size: [480, 272], render: () => null, labelOf: (x) => x.key, sel: '' }
      const draw = () => {
        const prev = [keptRefs, keptAt]
        box.at = 0; hookRun = box; keptRefs = refs; keptAt = 0; fx.at = 0; fxRun = fx
        let out
        try { out = Canvas(props) } finally { hookRun = null; fxRun = null; [keptRefs, keptAt] = prev }
        out.props.ref.current = stage
        const w = find(out, (el) => typeof el.props?.className === 'string' && el.props.className.startsWith('ddp-world'))
        if (w) w.props.ref.current = world
        const g = find(out, (el) => el.props?.className === 'dd-grid-dots')
        if (g && g.props.ref) g.props.ref.current = dots
        for (const fn of fx.queue.splice(0)) fn()
        return out
      }
      const camOf = (out) => {
        const w = find(out, (el) => typeof el.props?.className === 'string' && el.props.className.startsWith('ddp-world'))
        const m = w && /translate\(([-\d.e]+)px, ([-\d.e]+)px\) scale\(([-\d.e]+)\)/.exec(w.props.style.transform)
        return m ? { x: +m[1], y: +m[2], z: +m[3] } : null
      }
      const shown = () => { const m = /translate\(([-\d.e]+)px, ([-\d.e]+)px\) scale\(([-\d.e]+)\)/.exec(world.style.transform || ''); return m ? { x: +m[1], y: +m[2], z: +m[3] } : null }
      const frame = () => { for (const fn of rafs.splice(0)) fn() }
      globalThis.setTimeout = (fn, ms) => { timers.push({ fn, ms }); return timers.length }
      globalThis.clearTimeout = (id) => { if (timers[id - 1]) timers[id - 1].fn = null }
      const flush = (ms) => { for (const x of timers.splice(0)) if (x.fn && (ms === undefined || x.ms === ms)) x.fn() }
      draw(); draw(); let out = draw()
      const c0 = camOf(out)
      const fit = fc(lg(2, 504, 296, 1000, 900), 1000, 900)
      check('画布手势：开局照旧适合画布', !!c0 && Math.abs(c0.z - fit.z) < 1e-9)
      const keydowns = winAdds.filter((k) => k === 'keydown').length
      draw(); draw(); out = draw()
      check('画布键盘：keydown / keyup / blur 只挂一次（以前每次重画都摘了重挂）', keydowns === 1 && winAdds.filter((k) => k === 'keydown').length === 1 && winAdds.filter((k) => k === 'blur').length === 1, JSON.stringify(winAdds))
      // 滚轮平移：两下只写画面（合成一帧），React 的镜头没动；120ms 后才提交
      classes.add('anim')
      wheel({ preventDefault() {}, deltaX: 30, deltaY: 10, ctrlKey: false, metaKey: false })
      wheel({ preventDefault() {}, deltaX: 10, deltaY: 0, ctrlKey: false, metaKey: false })
      check('画布手势：一帧里的几下滚轮只排一次绘制', rafs.length === 1)
      frame()
      out = draw()
      const live = shown()
      check('画布手势：滚轮平移每帧直接写画面（世界、点阵），React 的镜头先不动', Math.abs(live.x - (c0.x - 40)) < 1e-9 && Math.abs(live.y - (c0.y - 10)) < 1e-9 && camOf(out).x === c0.x &&
        dots.style.backgroundPosition === `${c0.x - 40}px ${c0.y - 10}px` && !classes.has('anim'), JSON.stringify({ live, c0, react: camOf(out) }))
      flush(120)
      out = draw()
      check('画布手势：滚轮停下 120ms 后提交给 React，和画面一致', Math.abs(camOf(out).x - (c0.x - 40)) < 1e-9 && Math.abs(camOf(out).y - (c0.y - 10)) < 1e-9)
      // ⌘ 滚轮 / 捏合：倍率、屏名、读数跟着每帧改，停下才提交
      const c1 = camOf(out)
      wheel({ preventDefault() {}, deltaX: 0, deltaY: -20, deltaMode: 0, ctrlKey: true, metaKey: false, clientX: 300, clientY: 300 })
      frame()
      out = draw()
      const z1 = shown().z
      check('画布手势：捏合每帧改倍率和读数，React 的倍率先不动', z1 > c1.z && camOf(out).z === c1.z && zoomLab.textContent === Math.round(z1 * 100) + '%', JSON.stringify({ z1, c1, lab: zoomLab.textContent }))
      flush(120)
      out = draw()
      check('画布手势：捏合停下后提交，倍率对上', Math.abs(camOf(out).z - z1) < 1e-12)
      // 拖着平移：每帧写画面，松手提交
      const c2 = camOf(out)
      out.props.onPointerDown({ button: 0, target: { closest: () => null }, preventDefault() {}, pointerId: 7, clientX: 100, clientY: 100, shiftKey: false, nativeEvent: {} })
      win.get('pointermove')({ pointerId: 7, clientX: 160, clientY: 125 })
      frame()
      out = draw()
      check('画布手势：拖着平移每帧写画面，松手前 React 不动', Math.abs(shown().x - (c2.x + 60)) < 1e-9 && camOf(out).x === c2.x)
      win.get('pointerup')({ pointerId: 7, clientX: 160, clientY: 125 })
      out = draw()
      check('画布手势：松手提交平移', Math.abs(camOf(out).x - (c2.x + 60)) < 1e-9 && Math.abs(camOf(out).y - (c2.y + 25)) < 1e-9)
      check('画布手势：源码里滚轮、捏合走 liveTo（按帧），按钮 / 适合画布 / 定位先 stopLive 再马上提交',
        /zoomAt\(Math\.exp\([^\n]*, false, true\)/.test(src) && /liveTo\(\{ \.\.\.c, x: c\.x - e\.deltaX, y: c\.y - e\.deltaY \}, WHEEL_SETTLE\)/.test(src) &&
        /if \(live\) return liveTo\(next, WHEEL_SETTLE\)\s*stopLive\(\)\s*setAnim\(!!smooth\)/.test(src) && /zoomed\.current = false\s*stopLive\(\)\s*setAnim\(true\)/.test(src) &&
        /if \(type === 'pan' && moved\) commitLive\(\)/.test(src) && /\}, \[\]\)\s*useEffect\(\(\) => \(\) => \{ stopLive\(\); gesture\.current\?\.\(\) \}, \[\]\)/.test(src))
    } finally {
      if (saved.RO === undefined) delete globalThis.ResizeObserver; else globalThis.ResizeObserver = saved.RO
      if (saved.gcs === undefined) delete globalThis.getComputedStyle; else globalThis.getComputedStyle = saved.gcs
      if (saved.raf === undefined) delete globalThis.requestAnimationFrame; else globalThis.requestAnimationFrame = saved.raf
      if (saved.caf === undefined) delete globalThis.cancelAnimationFrame; else globalThis.cancelAnimationFrame = saved.caf
      globalThis.setTimeout = saved.st; globalThis.clearTimeout = saved.ct
      if (saved.wa === undefined) delete window.addEventListener; else window.addEventListener = saved.wa
      if (saved.wr === undefined) delete window.removeEventListener; else window.removeEventListener = saved.wr
    }
  }
  // 2. 素材卡片：封面不挂 content-visibility:auto（避免 Blink 首次悬停重合成闪一下），高度由 aspect-ratio 定
  check('素材卡片：封面不挂 content-visibility（防首次悬停闪动），高度由 aspect-ratio 定',
    !/\.cover[^{]*\{[^}]*content-visibility/.test(S) && !/:is\(\.ddp-assetcard,\.ddp-recentcard\)\{[^}]*content-visibility/.test(S) && /\.ddp :is\(\.ddp-assetcard,\.ddp-recentcard\)>\.cover\{[^}]*aspect-ratio:1\.44;overflow:hidden/.test(S))
  // 3. 顶栏：一级页签量着收（迟滞不抖），兜底 CSS 只在画布页 819 以下收
  {
    const c = T.topNavCompact
    check('顶栏页签：字全展开后还有空就带字，没空才收；收起后要多空出 16px 才展开（不抖）；量不到保持原样',
      c({ free: 0 }) === true && c({ free: 0.5 }) === true && c({ free: 3 }) === false && c({ free: 10, was: true }) === true && c({ free: T.NAV_HYST, was: true }) === false &&
      c({ free: NaN, was: true }) === true && c({ free: NaN }) === false && T.NAV_HYST === 16)
    check('顶栏页签：nav-compact 收字留图标（压得住 ≤480 只留字那条），≤359 照旧 30 宽；量着时（nav-auto）不再按宽度一刀切，也不再按画布页单独兜底',
      /\.ddp \.dd-top\.nav-compact \.dd-navt \.lb\{display:none\}\.ddp \.dd-top\.nav-compact \.dd-navt svg\{display:block\}\.ddp \.dd-top\.nav-compact \.dd-navt\{width:32px;padding:0\}/.test(S) &&
      S.indexOf('.ddp .dd-top.nav-compact .dd-navt .lb{display:none}') > S.indexOf('@container (max-width:480px){.ddp .dd-top .dd-navt svg{display:none}') &&
      /@container \(max-width:359px\)\{[^\n]*\.ddp \.dd-top \.dd-navt,\.ddp \.dd-top\.nav-compact \.dd-navt\{width:30px;padding:0\}\}/.test(S) &&
      !/@container \(max-width:819px\)\{\.ddp \.dd-top/.test(S))
    check('顶栏页签：临时展开量左右双弹簧剩的空并判断是否绝对居中（量完当场换回类），栏、各块大小和子元素增减都重量，类名接到 header 上',
      src.includes("if (hadC) cl.remove('nav-compact')") && src.includes("if (hadCen) cl.remove('nav-center')") && src.includes("if (!hadA) cl.add('nav-auto')") &&
      src.includes("bar.querySelector(':scope > .dd-sp-l')") && src.includes("bar.querySelector(':scope > .dd-sp-r')") &&
      src.includes('for (const el of bar.children) ro.observe(el)') && src.includes("mo.observe(bar, { childList: true })") &&
      src.includes("(navFit.auto ? ' nav-auto' : '') + (navFit.compact ? ' nav-compact' : '') + (navFit.center ? ' nav-center' : '')") && src.includes("ref: setTopEl,") &&
      /\.ddp \.dd-top\.nav-center>\.dd-nav\{position:absolute;left:50%;top:50%;transform:translate\(-50%,-50%\);z-index:1\}/.test(S))
    const tc = T.topNavCenter
    check('顶栏页签居中：首页开着项目时左右宽裕走绝对居中，画布右侧操作多撞车时退回双弹簧居中，临界点带迟滞不抖',
      tc({ barW: 600, navW: 226, leftEdge: 117, rightEdge: 556 }) === true &&
      tc({ barW: 420, navW: 226, leftEdge: 12, rightEdge: 376 }) === true &&
      tc({ barW: 720, navW: 226, leftEdge: 117, rightEdge: 408 }) === false &&
      tc({ barW: 960, navW: 226, leftEdge: 117, rightEdge: 648 }) === true &&
      tc({ barW: 600, navW: 226, leftEdge: 177, rightEdge: 556, was: false }) === false &&
      tc({ barW: 600, navW: 226, leftEdge: 177, rightEdge: 556, was: true }) === true)
    // 开着项目、人在首页：顶栏不带 nav-compact，已删除 Logo，三个一级页签夹在左右双弹簧中间
    const home = body.comp({ ...body.opts.inject('sEmpty') })
    const top = findEl(home, (el) => el.type === 'header' && /\bdd-top\b/.test(el.props?.className || ''))
    const kidsTop = top.children.flat(Infinity).filter((k) => k && typeof k === 'object')
    check('顶栏：已删除 Logo，一级页签夹在 dd-sp-l 与 dd-sp-r 中间，首页不带 nav-compact',
      !kidsTop.some((k) => /\bdd-logo\b/.test(k.props?.className || '')) &&
      kidsTop.findIndex((k) => k.type === T.NavTabs) > kidsTop.findIndex((k) => /\bdd-sp-l\b/.test(k.props?.className || '')) &&
      kidsTop.findIndex((k) => k.type === T.NavTabs) < kidsTop.findIndex((k) => /\bdd-sp-r\b/.test(k.props?.className || '')) &&
      !/\bnav-compact\b/.test(top.props.className) && top.props['data-route'] === 'home')
  }
  // 4. 体检：picker 报的每一种问题都有中英文的名字（ck_）和具体说明（cd_），占位符和 picker 给的字段对得上
  {
    const pk = fs.readFileSync(new URL('../lib/picker.js', import.meta.url), 'utf8')
    const types = [...new Set([...pk.matchAll(/(?<![.\w])add\('([a-z]+)',/g)].map((m) => m[1]))]
    const lack = types.flatMap((ty) => ['ck_', 'cd_'].flatMap((pre) => [['ZH', T.ZH], ['EN', T.EN]].filter(([, L]) => typeof L[pre + ty] !== 'string' || !L[pre + ty]).map(([n]) => `${n} 缺 ${pre}${ty}`)))
    check('体检文案：picker 报的每种问题（含 pagefit / margin / emlayout / emtable / viewport / fakeshell / emweight / dgdepth / dgpos / imgalt）中英文都有 ck_ 和 cd_',
      types.length >= 40 && ['pagefit', 'margin', 'emlayout', 'emtable', 'viewport', 'fakeshell', 'emweight', 'dgdepth', 'dgpos', 'imgalt'].every((x) => types.includes(x)) && !lack.length, lack.join(', '))
    const tz = T.makeT(T.ZH)
    const det = T.formatCheck(tz, [{ label: '首页', url: 'http://127.0.0.1:5/a.html', issues: [
      { type: 'pagefit', h: 1400, vh: 1080, kind: 'slides' }, { type: 'emweight', n: 5, weights: '300 / 400 / 500 / 600 / 700' }, { type: 'imgalt', src: 'hero.png' }, { type: 'margin', px: 12, min: 48 }, { type: 'emlayout', display: 'flex' },
    ] }], { target: { kind: 'file', file: '/d/a.html', root: '/d' } })
    check('体检文案：新补的几种拼出来是人话，不露键名和花括号', det.includes('一页放不下') && det.includes('1400px') && det.includes('300 / 400') && det.includes('hero.png') && det.includes('48px') && det.includes('display: flex') && !/\{\w+\}|cd_|ck_/.test(det), det)
  }
  // 5. 素材库实时预览：页面里点链接推进、data-back 按走过的路退、页签原地换；沙盒只放我们带 nonce 的 picker
  {
    const f = ['home.html', 'detail.html', 'cart.html']
    const nv = T.liveNavTo
    const push = nv(f, { path: '/detail.html' }, 0, [])
    const pop = nv(f, { path: '', back: true }, 1, [0])
    const popHref = nv(f, { path: '/home.html', back: true }, 2, [])
    const tab = nv(f, { path: '/cart.html', tab: true }, 0, [0])
    check('实时预览跳屏：链接 → 推进（记路），data-back → 按走过的路退，没路可退去它写的那屏，底栏页签 → 原地换不记路',
      push && push.k === 1 && push.how === 'push' && push.hist.join() === '0' && pop && pop.k === 0 && pop.how === 'pop' && pop.hist.length === 0 &&
      popHref && popHref.k === 0 && popHref.how === 'pop' && tab && tab.k === 2 && tab.how === 'tab' && tab.hist.length === 0, JSON.stringify({ push, pop, popHref, tab }))
    check('实时预览跳屏：清单外的页、同一屏、没路可退也没写去哪的返回：不动', nv(f, { path: '/nope.html' }, 0, []) === null && nv(f, { path: '/home.html' }, 0, []) === null && nv(f, { back: true }, 1, []) === null &&
      nv(['子 页.html'], { path: '/%E5%AD%90%20%E9%A1%B5.html' }, 1, [])?.k === 0)
    const md = T.MarketDetail.toString()
    check('实时预览：iframe 只给 allow-scripts allow-same-origin（模板脚本被 CSP 拦、只有带 nonce 的 picker 跑），载好发 demo 开试用模式，只认正在看那一帧的 nav',
      md.includes('showLive ? liveFrame({ live: showLive,') && !/sandbox: 'allow-same-origin'/.test(md) && !md.includes("h('iframe'") &&
      /const liveFrame = [^\n]*live\.page\n[^\n]*PackedFrame[^\n]*\n[^\n]*h\('iframe', [^\n]*sandbox: 'allow-scripts allow-same-origin', referrerPolicy: 'no-referrer' \}\)/.test(src) &&
      md.includes("type: 'demo', on: true") && md.includes('key !== curKey') && src.includes('ev.source !== f.contentWindow') && src.includes('ev.origin !== live.origin') &&
      T.ZH.mkLiveTip.includes('脚本一律拦下') && T.EN.mkLiveTip.includes('scripts are blocked'))
    check('实时预览过场：手机类照 iOS 推进 / 返回 / 页签溶入，旧屏等新屏载好（go）才动，减少动效时全关',
      /\.ddp-stscr\.cur\.ready\.push\{animation:dd-stpush-in 380ms/.test(S) && /\.ddp-stscr\.old\.pop\{z-index:3/.test(S) && /\.ddp-stscr\.old\.pop\.go\{animation:dd-stpop-out/.test(S) &&
      /@keyframes dd-stpush-out\{to\{transform:translate3d\(-28%,0,0\)/.test(S) && /\.ddp \*,\.ddp \*::before,\.ddp \*::after\{animation:none!important/.test(S))
  }
  // 6. 浏览器设置面板：输入法回车不提交、忙时只读不丢焦点、存好后只在面板里说一次、按钮变「关闭」
  {
    const sent = []
    const realFetch = globalThis.fetch
    globalThis.fetch = async (url, opt) => { sent.push({ url: String(url), body: opt && opt.body ? JSON.parse(opt.body) : null }); return { ok: true, status: 200, json: async () => ({ ok: true, custom: '/opt/chrome', bin: '/opt/chrome', available: true, source: 'custom' }) } }
    const bx = { states: [], at: 0 }
    const render = () => { bx.at = 0; hookRun = bx; try { return T.BrowserPanel ? T.BrowserPanel({ t: T.makeT(T.ZH), onClose: () => {} }) : null } finally { hookRun = null } }
    try {
      const all = (el, ok, out = []) => { if (el == null || el === false || typeof el !== 'object') return out; if (Array.isArray(el)) { el.forEach((x) => all(x, ok, out)); return out } if (ok(el)) out.push(el); all(el.props?.children, ok, out); (el.children || []).forEach((x) => all(x, ok, out)); return out }
      let tree = render()
      const input = () => all(tree, (el) => el.type === 'input')[0]
      const foot = () => all(tree.props?.footer, (el) => el.type === 'button')
      const inp = input()
      inp.props.onChange({ target: { value: '/opt/chrome' } })
      tree = render()
      input().props.onKeyDown({ key: 'Enter', keyCode: 229, nativeEvent: { isComposing: true } })
      await new Promise((r) => setTimeout(r, 0))
      const imeSent = sent.length
      input().props.onKeyDown({ key: 'Enter', keyCode: 13, nativeEvent: { isComposing: false } })
      await new Promise((r) => setTimeout(r, 0)); await new Promise((r) => setTimeout(r, 0))
      tree = render()
      check('浏览器面板：输入法选字的回车不提交，真回车才保存', imeSent === 0 && sent.length === 1 && sent[0].body.path === '/opt/chrome', JSON.stringify(sent))
      check('浏览器面板：忙时只读不禁用（焦点不丢），带 aria-busy', inp.props.readOnly === false && inp.props.disabled === undefined && 'aria-busy' in inp.props)
      check('浏览器面板：主按钮「保存」在最右，「取消 / 关闭」挨着它（推到右边），当前路径用「：」', text(foot().at(-1)) === T.ZH.browserSave && /\bpri\b/.test(foot().at(-1).props.className) && /\bend\b/.test(foot().at(-2).props.className) &&
        all(tree, (el) => el.props?.className === 'br-path').map(text).join() === '当前路径：/opt/chrome', JSON.stringify([foot().map((b) => [text(b), b.props.className]), all(tree, (el) => el.props?.className === 'br-path').map(text), T.ZH.browserSave]))
      check('浏览器面板：存好后只在面板里说一次（不再另弹提示），「取消」变「关闭」', text(foot().at(-2)) === '关闭' && !/onSaved: \(\) => say\(t\('browserSaved'\)\)/.test(src) &&
        all(tree, (el) => el.props?.className === 'br-msg ok').length === 1)
      input().props.onChange({ target: { value: '/opt/other' } })
      tree = render()
      check('浏览器面板：存完又改了路径：按钮回到「取消」', text(foot().at(-2)) === '取消')
    } finally { globalThis.fetch = realFetch }
  }
  // 7. look_design 降级抓图：真开始抓才记做过、先认整串 key、默认状态另挂、整页图宽高分开封顶并报截断、网页单看按画幅重挂、回传失败要报
  {
    const lk = src.slice(src.indexOf("const doneLookReq = useRef('')"), src.indexOf('const checkOff = !url'))
    check('look 降级：1.2 秒里被取消的请求不算做过（真开始抓才记），换会话时直接回报',
      lk.includes('let started = false') && lk.indexOf('doneLookReq.current = lkReqId') > lk.indexOf('started = true') && !/doneLookReq\.current = lkReqId\s*const req = lkReq/.test(lk) &&
      lk.includes('if (started) return') && lk.includes("error: '预览的会话已切换'"))
    check('look 降级：先认整串 key（路由本身带 ?state= 的也认），要默认状态而画布选着别的状态就按默认另挂',
      lk.includes('const exact = pool.find((sc) => sc.key === rk)') && lk.includes("const qi = exact ? -1 : rk.indexOf('?state=')") &&
      lk.includes('if (found.state && !found.v)') && lk.includes("url: withState(found.url, def), state: '', xs: def, ghost: true"))
    check('look 降级：整页图宽 ≤ 1440、高 ≤ 3200 分开封顶（390×3200 不再缩成 195 宽），截到顶时量整页高、报 actualH / capturedH / truncated',
      /const LOOK_MAX_W = 1440, LOOK_MAX_H = 3200/.test(src) && lk.includes('Math.min(1, LOOK_MAX_W / Math.max(1, img.width), LOOK_MAX_H / Math.max(1, img.height))') &&
      lk.includes('scrollH: actualH, actualH, capturedH, truncated: actualH > capturedH') && lk.includes('await api.measure()'))
    check('look 降级：网页单看（右侧栏按栏宽排版）一律在背后按画幅重挂再截；回传失败记日志并补一条短报错',
      lk.includes("const narrowWeb = a.kind === 'web' && !a.canvas") && lk.includes('narrowWeb || !!sc.xs || !!sc.ghost') && lk.includes("console.warn('[dsh-design-studio] look_design 抓图回传失败'") &&
      !/post\('look'[^\n]*\.catch\(\(\) => \{\}\)/.test(lk) && src.includes('withFrames, kind, canvas: canvas && !implSc, statesFor: statesForX }'))
  }
  // 8. 轮询快路：回包原文和上一份一样就不解析、不比对；局部改过状态后不走快路
  {
    const P = T.poller('sRawFast_' + Date.now())
    const realFetch = globalThis.fetch
    let raw = JSON.stringify({ url: 'http://x/a.html', view: 'canvas', n: 1 })
    let calls = 0
    globalThis.fetch = async () => { calls++; return { ok: true, status: 200, text: async () => raw } }
    const realParse = JSON.parse
    let parses = 0
    try {
      const tick = async () => { P.start(); for (let k = 0; k < 6; k++) await new Promise((r) => setImmediate(r)) }
      const got = []
      P.subs.add((x) => got.push(x))
      await tick()
      check('轮询：第一份照常解析、应用，记下原文', calls === 1 && P.state && P.state.n === 1 && P.raw === raw && got.length === 1)
      JSON.parse = (...a) => { parses++; return realParse(...a) }
      await tick()
      check('轮询快路：原文一字不差 → 不解析、不通知', calls === 2 && parses === 0 && got.length === 1)
      JSON.parse = realParse
      P.set({ ...P.state, n: 99 })
      check('轮询：局部改了状态 → 原文作废', P.raw === null && P.state.n === 99)
      await tick()
      check('轮询：局部改过后同一份原文照常解析，状态回到服务端那份', calls === 3 && P.state.n === 1 && P.raw === raw)
    } finally { JSON.parse = realParse; globalThis.fetch = realFetch }
  }
}

// ── 顶栏四格常驻「首页 ｜ 画布 ｜ 素材库 ｜ 我的」+ 画布浮岛（.dd-cvbar）：切页时顶栏一点不动，项目 / 换屏 / 分享 / 导出 / 转成代码只在画布浮岛上 ──
{
  const T = mod._test, S = T.STYLE, t = T.makeT(T.ZH)
  const cls = (el) => String(el?.props?.className || '').split(/\s+/)
  const topOf = (v) => findEl(v, (el) => el.type === 'header' && cls(el).includes('dd-top'))
  const cvOf = (v) => findEl(v, (el) => el.type === 'div' && cls(el).includes('dd-cvbar'))
  const tabsOf = (el) => { const out = []; findEl(el, (x) => { if (x.props?.role === 'tab') out.push(x); return false }); return out }
  const kidsOf = (el) => [el?.children].flat(Infinity).filter((k) => k && typeof k === 'object')
  const keysOf = (top) => kidsOf(top).map((k) => k.props.key).join()
  // 顶栏里不该有的：项目名 ▾、换屏器、试用条、分享 / 导出 / ⋯、转成代码、地址框
  const bare = (top) => !!top && !findComp(top, 'PageMenu') && !findComp(top, 'SwitchMenu') && !findComp(top, 'TrialBar') && !findComp(top, 'DropMenu') && !findComp(top, 'AddressForm') &&
    !findEl(top, (el) => ['dd-code', 'dd-pj', 'dd-where', 'secondary', 'ddp-stt', 'dd-trialbar'].some((c) => cls(el).includes(c)))
  // 真记状态地渲染整个设计台：点页签后按新状态再画一遍
  const liveStudio = (sid) => {
    const box = { states: [], at: 0 }, refs = []
    return () => {
      const prev = [keptRefs, keptAt]
      box.at = 0; hookRun = box; keptRefs = refs; keptAt = 0
      try { return body.comp({ ...body.opts.inject(sid) }) } finally { hookRun = null; [keptRefs, keptAt] = prev }
    }
  }
  const O = 'http://127.0.0.1:7'
  T.poller('sNav4').state = { url: O + '/home.html', turn: false, kind: 'app', view: 'canvas', label: 'Coffee', origin: O,
    target: { kind: 'file', root: '/d/Coffee', file: '/d/Coffee', directory: true },
    screens: [{ key: 'home.html', url: O + '/home.html' }, { key: 'menu.html', url: O + '/menu.html' }] }
  const render = liveStudio('sNav4')
  // 1. 画布上：顶栏四格、「画布」选中、没有小点；浮岛在舞台里，左边项目名 ▾，右边换屏器、分享、导出、转成代码
  let v = render()
  let top = topOf(v), tabs = tabsOf(top), cv = cvOf(v)
  const canvasKeys = keysOf(top)
  const stage = findEl(v, (el) => el.type === 'div' && cls(el).includes('ddp-stage'))
  const L = cv && kidsOf(cv).find((k) => cls(k).includes('dd-cvbar-l')), R = cv && kidsOf(cv).find((k) => cls(k).includes('dd-cvbar-r'))
  const pm = L && findComp(L, 'PageMenu'), sw = R && findComp(R, 'SwitchMenu')
  const rBtns = R ? kidsOf(R).filter((k) => k.type === 'button') : []
  check('顶栏：四格顺序「首页,画布,素材库,我的」，左边一格和「＋」一样宽的空位 + 双弹簧（正中），右边只有「＋」；画布上「画布」选中、没有小点',
    tabs.map(text).join() === '首页,画布,素材库,我的' && canvasKeys === 'bal,sp-l,nav,sp-r,more,tip' && top.props['data-route'] === 'canvas' && cls(top).includes('glass') &&
    tabs[1].props['aria-selected'] === true && tabs[1].props.tabIndex === 0 && !tabs[1].props['aria-disabled'] && !cls(tabs[1]).includes('live') && !findEl(tabs[1], (el) => cls(el).includes('dd-navdot')) &&
    tabs.filter((b) => b.props['aria-selected']).length === 1 && tabs.map((b) => b.props['data-tab']).join() === 'home,canvas,assets,mine', canvasKeys)
  check('顶栏：画布上也一个项目 / 换屏 / 分享 / 导出 / 转成代码都没有（全在画布浮岛上）', bare(top))
  check('画布浮岛：开着设计、在画布上才有，挂在舞台里（不在顶栏里）；左浮岛「▣ 项目名 ▾」，右浮岛换屏器 + 分享 + 导出 + 转成代码',
    !!cv && kidsOf(stage).includes(cv) && !findEl(top, (el) => cls(el).includes('dd-cvbar')) && cv.props.role === 'group' && !!pm && !!sw &&
    !findComp(R, 'PageMenu') && !findComp(L, 'SwitchMenu') && rBtns.some((b) => cls(b).includes('dd-code') && cls(b).includes('pri')) &&
    rBtns.filter((b) => cls(b).includes('secondary')).map(text).join() === '分享,导出' && typeof pm.props.name === 'string' && pm.props.name.length > 0 &&
    !('away' in pm.props) && !('onBack' in pm.props) && sw.props.canvas === true)
  check('画布浮岛：画布排版从顶栏 + 浮岛下面开始（top = 52 + 8 + 40），屏和屏名不钻到浮岛底下', findComp(v, 'Canvas')?.props.top === 100)
  // 2. 已经在画布总览上再点「画布」：原地不动
  tabs[1].props.onClick()
  v = render(); top = topOf(v)
  check('「画布」：已经在画布总览上再点，原地不动（浮岛还在、还是选中）', top.props['data-route'] === 'canvas' && !!cvOf(v) && tabsOf(top)[1].props['aria-selected'] === true)
  // 3. 去首页 / 素材库 / 我的：浮岛收起，顶栏一模一样（同样几块、同样顺序），「画布」带小点、悬停是项目名
  const seen = []
  for (const [i, route] of [[0, 'home'], [2, 'library'], [3, 'mine']]) {
    tabsOf(topOf(render()))[i].props.onClick()
    v = render(); top = topOf(v); tabs = tabsOf(top)
    const c = tabs[1]
    seen.push({ route: top.props['data-route'], keys: keysOf(top), cv: !!cvOf(v), bare: bare(top), sel: tabs.findIndex((b) => b.props['aria-selected']),
      dot: !!findEl(c, (el) => cls(el).includes('dd-navdot')), tip: c.props['data-tip-d'], dis: !!c.props['aria-disabled'], solid: cls(top).includes('solid') })
  }
  check('切到首页 / 素材库 / 我的：画布浮岛收起，顶栏同样几块同样顺序（不挪、不变形），当前页签选中',
    seen.map((x) => x.route).join() === 'home,library,mine' && seen.every((x) => x.keys === canvasKeys && !x.cv && x.bare && x.solid) && seen.map((x) => x.sel).join() === '0,2,3', JSON.stringify(seen))
  check('开着设计、人在别的页：「画布」正常亮度点得动、不挂小蓝点，悬停说明是开着的项目名', seen.every((x) => !x.dot && !x.dis && x.tip === pm.props.name), JSON.stringify(seen))
  // 4. 从「我的」点「画布」平切回画布：浮岛回来
  tabsOf(topOf(render()))[1].props.onClick()
  v = render(); top = topOf(v)
  check('从别的页点「画布」：平切回画布，浮岛回来、没有多余小点', top.props['data-route'] === 'canvas' && !!cvOf(v) && tabsOf(top)[1].props['aria-selected'] === true && !findEl(tabsOf(top)[1], (el) => cls(el).includes('dd-navdot')))
  // 4b. 项目菜单里点「打开 HTML…」：左浮岛整座换成地址框，右浮岛先收起；顶栏照旧四格 +「＋」
  findComp(cvOf(render()), 'PageMenu').props.onOpenHtml()
  v = render(); cv = cvOf(v)
  check('「打开 HTML…」：地址框开在画布左浮岛里（整座换掉项目名），右浮岛先收起；顶栏不变',
    !!cv && cls(cv).includes('addr') && !!findComp(cv, 'AddressForm') && !findComp(cv, 'PageMenu') && !kidsOf(cv).some((k) => cls(k).includes('dd-cvbar-r')) &&
    bare(topOf(v)) && keysOf(topOf(v)) === canvasKeys)
  // 5. 没开设计：「画布」照样占位、变淡、点不动，悬停说「还没有打开的设计」；没有浮岛
  T.poller('sNav0').state = { url: '' }
  const home0 = body.comp({ ...body.opts.inject('sNav0') })
  const top0 = topOf(home0), tabs0 = tabsOf(top0), c0 = tabs0[1]
  const hits = []
  const nt = T.NavTabs({ t, tab: '', on: true, onTab: (k) => hits.push(k), canvas: { on: false, has: false } })
  const ntTabs = tabsOf(nt)
  ntTabs.forEach((b) => b.props.onClick())
  check('没开设计：「画布」照样占位（四格宽度不变），变淡点不动，悬停说「还没有打开的设计」，没有小点；也没有画布浮岛',
    keysOf(top0) === canvasKeys && tabs0.length === 4 && c0.props['aria-disabled'] === true && cls(c0).includes('off') && c0.props['data-tip-d'] === '还没有打开的设计' && c0.props.tabIndex === -1 &&
    !findEl(c0, (el) => cls(el).includes('dd-navdot')) && !cvOf(home0) && bare(top0) && hits.join() === ',assets,mine' &&
    T.makeT({ locale: { bind: () => (k) => T.EN[k] } })('noDesignYet') === 'No design open yet')
  // 6. 方向键在能点的几格之间走，跳过变淡的「画布」
  const doc = globalThis.document
  let focused = null
  const fake = ntTabs.map((b) => ({ dis: b.props['aria-disabled'], getAttribute: (k) => (k === 'aria-disabled' && b.props['aria-disabled'] ? 'true' : null), focus() { focused = this } }))
  const press = (key, from) => { globalThis.document = { ...doc, activeElement: from }; focused = null; nt.props.onKeyDown({ key, currentTarget: { querySelectorAll: () => fake }, preventDefault() {} }); return fake.indexOf(focused) }
  const keys = [press('ArrowRight', fake[0]), press('ArrowLeft', fake[2]), press('End', fake[0]), press('Home', fake[3]), press('ArrowRight', fake[3])]
  const all = T.NavTabs({ t, tab: '', on: false, onTab: () => {}, canvas: { on: true, has: true, name: 'Coffee' } })
  const fakeAll = tabsOf(all).map(() => ({ getAttribute: () => null, focus() { focused = this } }))
  globalThis.document = { ...doc, activeElement: fakeAll[0] }; focused = null
  all.props.onKeyDown({ key: 'ArrowRight', currentTarget: { querySelectorAll: () => fakeAll }, preventDefault() {} })
  const allNext = fakeAll.indexOf(focused)
  globalThis.document = doc
  check('方向键：左右 / Home / End 只在能点的几格之间走，跳过变淡的「画布」（首页 → 素材库，素材库 ← 首页，到头绕回）；开着设计时「画布」照常走到',
    keys.join() === '2,0,3,0,0' && allNext === 1, keys.join() + ' / ' + allNext)
  // 7. 样式：浮岛整条不接鼠标、两座毛玻璃浮岛（和底栏一个质感，12 圆角），右边开着面板时右浮岛让开；顶栏只剩页签和「＋」的规则
  check('画布浮岛样式：顶栏下 8px、整条 pointer-events:none（空处照样拖画布），自己是查询容器；浮岛 40 高、12 圆角，玻璃底在 ::before（--dd-glass / --dd-blur / --dd-ring / --dd-sh2），菜单不被磨砂父层吃掉',
    /\.ddp \.dd-cvbar\{position:absolute;left:10px;right:10px;top:60px;z-index:10;[^}]*pointer-events:none;container:cvbar\/inline-size;/.test(S) &&
    /\.ddp :is\(\.dd-cvbar-l,\.dd-cvbar-r\)\{position:relative;isolation:isolate;[^}]*height:40px;box-sizing:border-box;padding:4px;border-radius:12px;pointer-events:auto/.test(S) &&
    /\.ddp :is\(\.dd-cvbar-l,\.dd-cvbar-r\)::before\{[^}]*background:var\(--dd-glass\);-webkit-backdrop-filter:var\(--dd-blur\);backdrop-filter:var\(--dd-blur\);box-shadow:var\(--dd-ring\),var\(--dd-sh2\)/.test(S) &&
    !/\.dd-cvbar-[lr]\{[^}]*backdrop-filter/.test(S) && /\.ddp \.dd-cvbar\.dim\{opacity:\.45\}/.test(S))
  check('画布浮岛避让：右边开着面板（宽过 1000）右浮岛让到面板左边，面板上沿和浮岛对齐；单看 / 演示 / 对比的版面从浮岛下面开始；窄了按浮岛自己的宽收（分享导出只留图标、转成代码只留图标）',
    /\.ddp \.ddp-stage\.dd-rs>\.dd-cvbar\{right:340px\}/.test(S) && /\.ddp \.dd-sheet\{left:auto;right:10px;top:60px;/.test(S) && /\.ddp-body\.pad\{top:100px;/.test(S) &&
    /@container \(max-width:720px\)\{\s*\.ddp \.dd-cvbar-r>\.ddp-btn\.secondary \.lb\{display:none\}/.test(S) && /@container \(max-width:419px\)\{\s*\.ddp \.dd-cvbar \.dd-code \.lb\{display:none\}/.test(S) &&
    src.includes('const hudW = box.w - (sheet && box.w > 1000 ? CV_SIDE : 0)') && src.includes('const compactBar = hudW > 0 && hudW < 640') &&
    src.includes('const ah = Math.max(0, box.h - CV_R - botR - viewportBottom)') && src.includes('box.h - CV_R - botROf(box.w)') && !/top: TOP_R\b/.test(src))
  check('画布浮岛菜单：右浮岛的（换屏、⋯）贴浮岛右边往左展开，左浮岛的项目菜单左对齐，都不超出浮岛这一条；按钮、状态 ▾、试用条在浮岛里照样是顶栏那套样子',
    /\.ddp \.dd-cvbar-r :is\(\.ddp-kind,\.dd-where\)\{position:static\}/.test(S) && /\.ddp \.dd-cvbar-r \.ddp-menu\{left:auto;right:0;top:calc\(100% \+ 6px\)/.test(S) &&
    /\.ddp \.dd-cvbar \.ddp-menu\{max-width:calc\(100cqw - 8px\);box-sizing:border-box\}/.test(S) && /\.ddp :is\(\.dd-bar,\.dd-cvbar\) \.ddp-btn\{height:32px/.test(S) &&
    /\.ddp \.dd-cvbar-r>\.ddp-stt\{height:32px/.test(S) && /\.ddp \.dd-cvbar \.dd-trialbar \.ddp-btn\{height:30px/.test(S) &&
    !/\.dd-bar>\.ddp-stt|\.dd-bar :is\(\.dd-proj|\.dd-top[^{}]*\.dd-(code|ptab|proj|where)/.test(S))
  check('顶栏样式：左边空位和「＋」一样宽（双弹簧正好居中），「画布」无设计时变淡、不再挂小蓝点，也不再有幽灵缩略图', /\.ddp \.dd-top>\.dd-top-bal\{width:32px;height:32px;pointer-events:none\}/.test(S) &&
    /\.ddp \.dd-nav \.dd-navt\.off,\.ddp \.dd-nav \.dd-navt\.off:hover\{color:var\(--dd-t3\);opacity:\.5;cursor:default\}/.test(S) &&
    !/\.dd-navdot/.test(S) && !/ddp-opening-thumb/.test(S))
  check('接线：「画布」页签从别的页 goCanvas、在单看 / 并排 / 演示里回总览；回画布时焦点交给「画布」页签；离开画布就收起浮岛菜单和地址框；浮岛只在 route === canvas 且开着设计时画',
    /if \(k === 'canvas'\) \{\s*if \(!url\) return\s*if \(homeVisible\) goCanvas\(\)\s*else if \(!onCanvas\) toCanvas\(\)/.test(src) && src.includes("tabFocus.current = '.dd-nav [data-tab=canvas]'") &&
    src.includes("if (route !== 'canvas' || !url) return null") && /if \(route === 'canvas'\) return\s*setPgMenu\(false\); setScrMenu\(false\); setActionsOpen\(false\)\s*if \(!editing\) return/.test(src))
}

// ── 素材库模板卡：编辑式元信息（不装胶囊）、精品 / 动态判定（兼容旧缓存目录）、动态多屏卡悬停并排成竖直的几台实时屏 ──
{
  const T = mod._test, S = T.STYLE, t = T.makeT(T.ZH), tE = T.makeT({ locale: { bind: () => (key) => T.EN[key] } })
  const kidsOf = (el) => [el?.props?.children, el?.children].flat(Infinity).filter((x) => x && typeof x === 'object')
  const rawFind = (el, ok) => {
    if (!el || typeof el !== 'object') return null
    if (Array.isArray(el)) { for (const x of el) { const r = rawFind(x, ok); if (r) return r } return null }
    if (ok(el)) return el
    return rawFind(el.props?.children, ok) || rawFind(el.children || [], ok)
  }
  const MOCHI = 'orderg-x__mochi-lingo'
  const D = (id, x = {}) => ({ id, type: 'template', rev: 'r1', kind: 'app', size: '390x844', title: { zh: id, en: id }, screens: [1, 2, 3, 4].map((n) => ({ file: `s${n}.html`, title: { zh: '屏' + n, en: 'S' + n } })), ...x })
  // 1. 精品 / 动态：新目录（featured ≤ 15、有 motion）照字段；旧缓存目录（49 套 featured、没有 motion）只认绒语集
  const fresh = [D(MOCHI, { featured: true, motion: true }), D('orderg-x__a', { motion: true }), D('orderg-x__b'), D('orderg-x__c', { featured: true })]
  const legacy = [D(MOCHI, { featured: true }), ...Array.from({ length: 48 }, (_, i) => D('orderg-x__old' + i, { featured: true })), D('orderg-x__plain')]
  check('精品判定：新目录 featured ≤ 15 套就照字段（绒语集、c 是，a、b 不是）', T.isCuratedTpl(fresh[0], fresh) && !T.isCuratedTpl(fresh[1], fresh) && !T.isCuratedTpl(fresh[2], fresh) && T.isCuratedTpl(fresh[3], fresh) &&
    T.isCuratedTpl(D('x', { featured: true }), Array.from({ length: 15 }, (_, i) => D('f' + i, { featured: true }))))
  check('精品判定：旧缓存目录 49 套都 featured（>15）时只认绒语集，其余 48 套和没 featured 的都不算；空目录 / 没给目录照字段',
    legacy.length === 50 && T.isCuratedTpl(legacy[0], legacy) && legacy.slice(1).every((e) => !T.isCuratedTpl(e, legacy)) &&
    T.isCuratedTpl(D('y', { featured: true }), []) && T.isCuratedTpl(D('y', { featured: true })) && !T.isCuratedTpl(null, fresh) &&
    !T.isCuratedTpl(D('z', { featured: true }), Array.from({ length: 16 }, (_, i) => D('f' + i, { featured: true }))))
  check('动态判定：有 motion 字段的目录照字段（a 是、b 不是）；一套 motion 都没有的旧目录只认绒语集',
    T.isMotionTpl(fresh[0], fresh) && T.isMotionTpl(fresh[1], fresh) && !T.isMotionTpl(fresh[2], fresh) && !T.isMotionTpl(fresh[3], fresh) &&
    T.isMotionTpl(legacy[0], legacy) && legacy.slice(1).every((e) => !T.isMotionTpl(e, legacy)) &&
    !T.isMotionTpl(D(MOCHI), [D('m', { motion: true })]) && T.isMotionTpl(D('q', { motion: true }), legacy) && !T.isMotionTpl(undefined, legacy))
  check('精品判定：目录带 tier 时直接照 tier（S 才算精选），不再走 featured / 15 套悬崖',
    T.isCuratedTpl(D('tier-s', { tier: 'S' }), legacy) && !T.isCuratedTpl(D('tier-a', { tier: 'A', featured: true }), fresh) &&
    !T.isCuratedTpl(D('tier-b', { tier: 'B', featured: true }), fresh) && !T.isCuratedTpl(D('tier-arch', { tier: 'archive', featured: true }), fresh))
  // 2. 默认「最新」：精品浮到最前（旧目录也只浮绒语集）；tier 目录按 S/A/普通或 B/archive 分档，同档按时间；最相关照旧按分
  const row = (e, score = 0) => ({ item: e, score })
  const L = [D('orderg-x__old1', { featured: true, added: '2026-12-01' }), D(MOCHI, { featured: true, added: '2026-06-01' }), D('orderg-x__old2', { featured: true, added: '2026-11-01' })]
  const legacyList = [...L, ...Array.from({ length: 20 }, (_, i) => D('pad' + i, { featured: true, added: '2025-01-01' }))]
  const freshList = [D(MOCHI, { featured: true, motion: true, added: '2026-06-01' }), D('n1', { added: '2026-12-01' }), D('n2', { added: '2026-11-01' })]
  const tiered = [
    D('s-old', { tier: 'S', added: '2026-01-01' }), D('a-new', { tier: 'A', added: '2026-12-01' }), D('b-new', { tier: 'B', added: '2026-11-01' }),
    D('plain-new', { added: '2026-10-01' }), D('arch-new', { tier: 'archive', added: '2026-12-31' }), D('s-new', { tier: 'S', added: '2026-02-01' }),
  ]
  const tierOrder = 's-new,s-old,a-new,b-new,plain-new,arch-new'
  check('默认最新：精品模板（绒语集）领头，其余按上架时间；旧缓存目录也只把绒语集提前；最相关仍按分数',
    legacyList.slice(0, 3).map((e) => row(e)).sort(T.marketSort('new', legacyList)).map((r) => r.item.id).join() === `${MOCHI},orderg-x__old1,orderg-x__old2` &&
    freshList.map((e) => row(e)).sort(T.marketSort('new', freshList)).map((r) => r.item.id).join() === `${MOCHI},n1,n2` &&
    [row(freshList[0], 1), row(freshList[1], 3)].sort(T.marketSort('relevance', freshList)).map((r) => r.item.id).join() === `n1,${MOCHI}` &&
    [row({ id: 's', type: 'system', featured: true, added: '2020-01-01' }), row({ id: 's2', type: 'system', added: '2026-01-01' })].sort(T.marketSort('new', [])).map((r) => r.item.id).join() === 's2,s')
  check('门面 tier 排序：S 在前、A 其次、普通和 B 居中、archive 沉底；同档按上架 / 更新时间，新建弹窗和市场共用',
    tiered.slice().sort((a, b) => T.tplFrontRank(a, b, tiered)).map((e) => e.id).join() === tierOrder &&
    tiered.map((e) => row(e)).sort(T.marketSort('new', tiered)).map((r) => r.item.id).join() === tierOrder &&
    src.includes('const allTpls = tplsOf(designList).sort((a, b) => tplFrontRank(a, b, designList))') &&
    src.includes('const rank = (a, b) => tplFrontRank(a, b, all)'))
  // 3. 卡片元信息：一行不装框的灰字，不加中点、不挂动态小点，只靠间距和字重分层；卡上没有系统 title 悬停框
  const meta = (el) => rawFind(el, (x) => x.props?.className === 'dd-meta')
  const plain = T.AssetCard({ t, id: 'b', name: 'B', type: 'system', meta: '教育学习，4 屏，可商用', onOpen: () => {}, favorite: {} })
  const m = meta(plain), items = kidsOf(m)
  const titled = (el) => rawFind(el, (x) => x.props && 'title' in x.props)
  check('经典卡副行：平铺的 span（无 className、不装框），没有中点也没有「● 动态」；整张卡没有 title 属性（读屏名照旧）',
    m && m.type === 'span' && items.map(text).join('|') === '教育学习|4 屏|可商用' && items.every((x) => x.type === 'span' && !x.props.className) &&
    !rawFind(plain, (x) => x.props?.className === 'live') && !titled(plain) && rawFind(plain, (x) => x.props?.className === 'asset-open').props['aria-label'] === 'B' &&
    !('live' in T.AssetCard({ t, id: 'x', name: 'X', type: 'template', meta: 'App', onOpen: () => {}, favorite: {} }).props) &&
    !/className: 'dd-mchips?'|'dd-mchips'|dd-mchip' \}/.test(src) && !/\.ddp \.dd-mchips\{/.test(S))
  const sysEl = T.AssetCard({ t, id: 's', name: 'S', type: 'system', meta: 'a', onOpen: () => {}, favorite: { saved: null, add: {}, onSay: () => {} }, onAction: () => {} })
  const favEl = rawFind(sysEl, (x) => x.type?.name === 'FavoriteButton'), actEl = rawFind(sysEl, (x) => x.type?.name === 'AssetAction')
  const favOut = favEl.type(favEl.props), favOn = favEl.type({ ...favEl.props, saved: { id: 'i1' } })
  const actOut = actEl.type(actEl.props), actTip = actEl.type({ ...actEl.props, tip: '放进对话框', keys: 'Enter' })
  check('收藏 / 加入对话按钮不用系统 title：收藏走自家悬停提示（data-tip）+ 读屏名，加入对话有可见字、带说明时同样走自家提示',
    !('title' in favOut.props) && favOut.props['data-tip'] === '收藏' && favOut.props['aria-label'] === '收藏' && favOut.props['aria-pressed'] === false &&
    favOn.props['data-tip'] === '已收藏' && favOn.props['aria-pressed'] === true && favOn.props.className === 'fav on' &&
    !('title' in actOut.props) && text(actOut) === '加入对话' && !('title' in actTip.props) && actTip.props['data-tip'] === '加入对话' && actTip.props['data-tip-d'] === '放进对话框' && actTip.props['aria-keyshortcuts'] === 'Enter')
  {
    const domTitle = /h\('(?:b|span|div|button|em|i|article|a)', \{[^}]*\btitle:/
    const cut = (a, b) => src.slice(src.indexOf(a), src.indexOf(b, src.indexOf(a)))
    const parts = { card: cut('function AssetCard(', 'function styleFavorite('), market: cut('function marketCard(', 'function MarketTab('), recent: cut('function HomeWorks(', 'function HomeSectionHead('),
      works: cut('function WorksTab(', 'const formal = shown.filter'), frames: cut("className: 'ddp-work ddp-frm'", 'frames.length ? h(Empty'), fav: cut('function FavoriteButton(', 'function AssetHeader(') }
    const bad = Object.entries(parts).filter(([, x]) => !x || domTitle.test(x)).map(([k]) => k)
    check('素材卡、模板卡、首页最近、我的设计 / 外框卡、收藏和操作按钮里都没有系统 title 悬停框（缩略图按钮改用读屏名，置顶图标 role=img）', !bad.length &&
      parts.works.includes("h('button', { type: 'button', className: 'th', 'aria-label': w.title,") && parts.works.includes("h('span', { className: 'pin', role: 'img', 'aria-label': t('wkPin') }"), bad.join())
  }
  check('英文卡片：动态叫 Live，精品叫 Curated', T.EN.tplLive === 'Live' && T.EN.tplCurated === 'Curated' && T.ZH.tplLive === '动态' && T.ZH.tplCurated === '精品')
  check('副行样式：12px --dd-t3 灰字、一行省略，没有底色 / 圆角 / 描边；不再用 ::before 画中点、没有动态小点；第一项稍深；署名小标也不装框',
    /\.ddp \.dd-meta\{display:block;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var\(--dd-t3\);font-size:12px;/.test(S) &&
    !/\.ddp \.dd-meta\{[^}]*(background|border|box-shadow|padding)/.test(S) && !/content:"·"/.test(S) && !/\.dd-meta>\.live/.test(S) &&
    /\.ddp \.dd-meta>\*\+\*\{margin-left:\.85em\}/.test(S) && /\.ddp \.dd-meta>:first-child\{color:var\(--dd-t2\)\}/.test(S) &&
    /\.ddp \.dd-meta>abbr\.lic\{[^}]*text-decoration:none/.test(S) && !/abbr\.lic\{[^}]*(box-shadow|background|border-radius)/.test(S) &&
    /\.ddp \.ddp-recentcard>\.foot>\.dd-meta\{flex-basis:100%/.test(S) && /\.ddp \.ddp-library-page \.ddp-work \.mt\.dd-meta\{font-size:12px;white-space:nowrap\}/.test(S))
  // 4. marketCard：只有精品又动态的多屏旗舰（绒语集）悬停并排成实时屏；别的多屏（含只动态不精品的）照旧扇形纸堆
  const cat = { designs: legacy, metadata: { categories: [{ id: 'edu', zh: '教育学习', en: 'Education' }] } }
  const mochi = { ...legacy[0], categories: ['edu'], palette: { bg: '#FFF7EE', text: '#2A2420', primary: '#E07A5F' } }
  const mc = T.marketCard({ t, d: { ...cat, designs: [mochi, ...legacy.slice(1)] }, mine: [], e: mochi, onOpen: () => {}, onPutMarket: () => {}, onSay: () => {} })
  const old = T.marketCard({ t, d: cat, mine: [], e: legacy[3], onOpen: () => {}, onPutMarket: () => {}, onSay: () => {} })
  const tagOf = (c, cls) => [].concat(c.props.tag || []).find((x) => x && x.props?.className === cls)
  const isCur = (c) => c.props.mark?.props.className === 'tpl-cur'
  const play = tagOf(mc, 'tpl-live') && kidsOf(tagOf(mc, 'tpl-live'))[0]
  check('绒语集卡（Way 4）：名字旁金色「精品」小方标；右边「▶ 动态」（14px 实心圆里的三角，读屏不念）；封面不压任何字、没有配色点；副行「教育学习 App」，不写屏数；多屏封面走 LiveSplitPreview（只取前 3 屏）',
    isCur(mc) && text(mc.props.mark) === '精品' && text(tagOf(mc, 'tpl-live')) === '动态' && play?.type === 'i' && play.props['aria-hidden'] === true && kidsOf(play)[0]?.props.viewBox === '0 0 10 10' &&
    !mc.props.extra && mc.props.meta === '教育学习 App' && !('count' in mc.props) && !/屏/.test(text(mc)) &&
    mc.props.preview.type === T.LiveSplitPreview && mc.props.preview.props.srcs.length === 3 && mc.props.preview.props.e === mochi, JSON.stringify([mc.props.meta, mc.props.count]))
  check('绒语集卡：走画廊展陈、展台统一中性灰（不按主色染），不带首字头像', mc.props.gallery === true && !('tint' in mc.props) && !('mono' in mc.props))
  check('旧缓存目录里别的精选模板：没有精品字、没有动态标，封面照旧是扇形纸堆（悬停不请求实时页）',
    !old.props.extra && !isCur(old) && !tagOf(old, 'tpl-live') && old.props.preview.type === T.PaperStack && !/mlive/.test(T.PaperStack.toString()))
  const fd = { designs: fresh, metadata: cat.metadata }
  const onlyMotion = T.marketCard({ t, d: fd, mine: [], e: fresh[1], onOpen: () => {}, onPutMarket: () => {}, onSay: () => {} })
  const onlyCur = T.marketCard({ t, d: fd, mine: [], e: fresh[3], onOpen: () => {}, onPutMarket: () => {}, onSay: () => {} })
  const both = T.marketCard({ t, d: fd, mine: [], e: fresh[0], onOpen: () => {}, onPutMarket: () => {}, onSay: () => {} })
  check('悬停并排实时屏只给「精品且动态且多屏」：只动态的挂「▶ 动态」但还是纸堆，只精品的挂「精品」也是纸堆',
    onlyMotion.props.preview.type === T.PaperStack && !!tagOf(onlyMotion, 'tpl-live') && !isCur(onlyMotion) &&
    onlyCur.props.preview.type === T.PaperStack && isCur(onlyCur) && !tagOf(onlyCur, 'tpl-live') &&
    both.props.preview.type === T.LiveSplitPreview && isCur(both) && !!tagOf(both, 'tpl-live'))
  const single = T.marketCard({ t, d: fd, mine: [], e: { ...fresh[0], screens: [{ file: 'a.html' }] }, onOpen: () => {}, onPutMarket: () => {}, onSay: () => {} })
  check('精品又动态但只有 1 屏：单张封面（悬停只轻轻上浮）', single.props.preview.type === T.SingleThumb)
  const sys = T.marketCard({ t, d: { ...cat, systems: [] }, mine: [], e: { id: 'sys1', type: 'system', title: { zh: '规范', en: 'Sys' }, categories: ['edu'], license: 'CC-BY-4.0', author: { login: 'someone', name: 'Someone' }, palette: { bg: '#fff', primary: '#123456' } }, onOpen: () => {}, onPutMarket: () => {}, onSay: () => {} })
  check('设计规范卡仍是经典卡：副行「行业，许可，@作者」（渲染时拆成平铺 span，不加中点），能加入对话，不走画廊', sys.props.meta === '教育学习，可商用，要署名，@Someone' && !sys.props.gallery && typeof sys.props.onAction === 'function',
    sys.props.meta)
  check('样式：「精品」4px 圆角金色小方标（浅色 #8f5e00 / #fff0c7，深色 #f5c86b / 金色 16%）10.5px/700；「▶ 动态」14px 实心反色圆 + 11px/620 高对比字、无描边；封面里不再有 asset-mark / 配色点',
    /\.ddp \.tpl-cur\{[^}]*border-radius:4px;background:#fff0c7;color:#8f5e00;font-size:10\.5px;font-weight:700;/.test(S) &&
    /body\[data-ds-dark-theme\] \.ddp \.tpl-cur\{background:rgba\(245,200,107,\.16\);color:#f5c86b\}/.test(S) &&
    /\.ddp \.tpl-live\{[^}]*color:var\(--dd-t1\);font-size:11px;font-weight:620;/.test(S) && !/\.tpl-live\{[^}]*(border|box-shadow)/.test(S) &&
    /\.ddp \.tpl-live>i\{[^}]*width:14px;height:14px;border-radius:50%;background:var\(--dd-t1\);color:var\(--dd-bg\)\}/.test(S) &&
    !/asset-mark/.test(S) && !/asset-dots/.test(S))
  check('画廊卡样式：14px 圆角统一中性灰展台（--dd-s2，不染色）、去掉首字头像、名字 14.5px/650、右边标签不折行、短句 12px；单屏悬停上浮',
    /\.ddp \.ddp-assetcard\.gallery>\.cover\{border-radius:14px;background:var\(--dd-s2\)\}/.test(S) && !/assetcard\.gallery\.tinted/.test(S) &&
    !/\.ddp \.ddp-assetcard\.gallery \.mono\{/.test(S) && /\.ddp \.ddp-assetcard\.gallery \.title-g>b\{[^}]*font-size:14\.5px;font-weight:650;/.test(S) &&
    /\.ddp \.ddp-assetcard\.gallery \.row-r\{flex:none;[^}]*white-space:nowrap\}/.test(S) && !/assetcard\.gallery \.count/.test(S) &&
    /\.ddp \.ddp-assetcard\.gallery \.phrase\{[^}]*font-size:12px;/.test(S) &&
    /\.ddp \.ddp-assetcard\.gallery:is\(:hover,:has\(:focus-visible\)\) \.ddp-singlethumb\{translate:0 calc\(-2 \* var\(--dd-lift-hover\)\)\}/.test(S))
  check('防重动效：画廊卡和带纸堆展开的卡悬停不再整卡上抬，无边框画廊卡悬停也不再冒外框阴影',
    /\.ddp :is\(\.ddp-page,\.ddp-lib,\.dd-stg,\.ddp-start,\.ddp-swcomm\) :is\([^)]*\.ddp-assetcard:not\(\.gallery\)[^)]*\):not\(:has\(\.ddp-paperstack\)\):hover\{transform:translateY/.test(S) &&
    /\.ddp :is\(\.ddp-recentcard,\.ddp-assetcard:not\(\.gallery\),[^)]*\):hover::after\{opacity:1/.test(S) &&
    /\.ddp \[data-paper-card\]:has\(\.ddp-paperstack\):is\(:hover,:focus-within\),\.ddp \.ddp-assetcard\.gallery:is\(:hover,:focus-within\)\{transform:none\}/.test(S))
  // 画廊卡渲染：中性展台、第一行「名字 + 精品｜动态 署」、第二行一句话（无首字头像、无屏数）
  const lic = { type: 'abbr', props: { key: 'lic', className: 'lic', 'aria-label': t('mkUseBY') }, children: [t('mkCredit')] }
  const gal = T.AssetCard({ t, id: 'g', name: '绒语集', type: 'template', meta: '教育学习 App', mark: { type: 'span', props: { className: 'tpl-cur' }, children: ['精品'] }, tag: [lic], gallery: true, onOpen: () => {}, favorite: {} })
  const galTag = T.AssetCard({ t, id: 'g2', name: 'G', type: 'template', meta: 'App', tag: null, gallery: true, onOpen: () => {}, favorite: {} })
  const gRow = rawFind(gal, (x) => x.props?.className === 'row')
  check('画廊卡：article.gallery 不带 style；第一行左「名字 + 精品」右「署」；第二行「教育学习 App」；无首字头像、没 title',
    gal.props.className === 'ddp-assetcard gallery' && !gal.props.style && !!rawFind(gal, (x) => x.props?.className === 'cover') &&
    !rawFind(gal, (x) => x.props?.className === 'mono') && text(rawFind(gRow, (x) => x.props?.className === 'title-g')) === '绒语集精品' &&
    text(rawFind(gRow, (x) => x.props?.className === 'row-r')) === t('mkCredit') && !rawFind(gal, (x) => x.props?.className === 'count') &&
    text(rawFind(gal, (x) => x.props?.className === 'phrase')) === '教育学习 App' && !titled(gal) && rawFind(gal, (x) => x.props?.className === 'asset-open').props['aria-label'] === t('previewAsset', { name: '绒语集' }))
  {
    const r2 = rawFind(gal, (x) => x.props?.className === 'row2')
    const top = [gal.children].flat(3).filter(Boolean)
    check('画廊卡收藏星挪到第二行最右（不再压在封面上）：.row2 里「短句 + 星」，article 直接子级没有星；样式 flex 两端对齐、星 24px 透明底',
      !!r2 && r2.children.length === 2 && r2.children[0].props.className === 'phrase' && r2.children[1].type?.name === 'FavoriteButton' &&
      !top.some((x) => x.type?.name === 'FavoriteButton') && !rawFind(rawFind(gal, (x) => x.props?.className === 'cover'), (x) => x.type?.name === 'FavoriteButton') &&
      /\.ddp \.ddp-assetcard\.gallery \.row2\{display:flex;align-items:center;justify-content:space-between;/.test(S) &&
      /\.ddp \.ddp-assetcard\.gallery \.row2>\.fav\{position:relative;[^}]*width:24px;height:24px;[^}]*background:transparent;/.test(S) &&
      !/\.ddp \.ddp-assetcard\.gallery>\.fav/.test(S))
  }
  check('没标签的画廊卡：第一行只有名字，不留空的右栏', galTag.props.className === 'ddp-assetcard gallery' && !galTag.props.style &&
    !rawFind(galTag, (x) => x.props?.className === 'row-r') && text(rawFind(galTag, (x) => x.props?.className === 'title-g')) === 'G')
  {
    // Dribbble 式详情：吸顶头、按主色淡染的展台、「实时交互｜全部 N 屏」、真截图胶片带、故事板、配色板点了复制、规格表、同类型推荐
    const m2 = { ...fresh[0], categories: ['edu'], palette: { bg: '#FFF7EE', text: '#2A2420', primary: '#E07A5F', accent: '#e07a5f' }, description: { zh: '一套软糯的背单词 App', en: 'A soft vocab app' },
      check: { severe: 0, warn: 0 }, license: 'CC-BY-4.0' }
    const all = [m2, fresh[1], fresh[2], fresh[3], D('orderg-x__w', { kind: 'web', categories: ['edu'] })]
    const catalog = { designs: all, metadata: cat.metadata }
    const said = [], went = []
    const hb = { states: [], at: 0 }, refs = []
    const run = (e = m2, extra = {}) => {
      const prevK = [keptRefs, keptAt]
      hb.at = 0; hookRun = hb; keptRefs = refs; keptAt = 0
      try { return T.MarketDetail({ t, e, favorite: { saved: null, add: {}, onSay: () => {} }, onBack: () => {}, onUseTpl: () => {}, onPutMarket: () => {}, onSay: (m) => said.push(m),
        allDesigns: all, catalog, mine: [], onGo: (id) => went.push(id), seq: { at: 0, n: 2, go: () => {} }, ...extra }) } finally { hookRun = null; [keptRefs, keptAt] = prevK }
    }
    run()
    hb.states[0] = ['01.jpg', '02.jpg', '03.jpg', '04.jpg'] // 截图到了
    let tree = run()
    const cls = (c) => (x) => String(x.props?.className || '').split(' ').includes(c)
    const allOf = (n, ok) => { const out = []; const walk = (el) => { if (!el || typeof el !== 'object') return; if (Array.isArray(el)) return el.forEach(walk); if (ok(el)) out.push(el); walk(el.props?.children); (el.children || []).forEach(walk) }; walk(n); return out }
    const stage = rawFind(tree, cls('dr-stage'))
    const segBtns = allOf(rawFind(tree, cls('dr-seg')), (x) => x.type === 'button')
    check('详情展台：按主色在 oklab 里淡染（--tint = stageTint），一个吸顶头；左上「▶ 实时交互｜全部 4 屏」，按下的是单屏',
      stage.props.className === 'dr-stage tinted' && stage.props.style['--tint'] === T.stageTint(m2) && stage.props['data-view'] === 'single' &&
      allOf(tree, (x) => x.type === 'header').length === 1 && rawFind(tree, cls('dr-hd')) &&
      segBtns.map(text).join('|') === '实时交互|全部 4 屏' && segBtns[0].props['aria-pressed'] === true && segBtns[1].props['aria-pressed'] === false &&
      segBtns[0].children[0]?.type === 'svg', segBtns.map(text).join('|'))
    {
      const ht = rawFind(tree, cls('dr-ht'))
      check('详情头只有一行：.dr-ht 里就一个 h2（名字 + 精品），原来那行「教育学习 App」小字挪进规格表「类别」；样式单行居中、不再有 .sub',
        !!ht && [ht.children].flat(3).filter(Boolean).length === 1 && ht.children.flat(3).filter(Boolean)[0].type === 'h2' && !rawFind(ht, cls('sub')) &&
        /\.ddp \.dr-ht\{display:flex;align-items:center;min-width:0;min-height:32px\}/.test(S) && !/\.dr-ht>\.sub/.test(S))
      // 方案 B：头永远一行（不折行、52px），名字放不下就省略；返回、收藏都是 32×32 只有图标的方块，右边两颗字按钮照旧
      const hd = rawFind(tree, cls('dr-hd')), hl = rawFind(hd, cls('dr-hl')), hr = rawFind(hd, cls('dr-hr'))
      const back = rawFind(hl, cls('qback')), h2 = rawFind(ht, (x) => x.type === 'h2')
      const favEl = rawFind(hr, (x) => x.type?.name === 'FavoriteButton'), favBtn = favEl.type(favEl.props), favOn = favEl.type({ ...favEl.props, saved: { id: 'i1' } })
      const kids = (x) => [x.props?.children, x.children].flat(Infinity).filter((k) => k != null && k !== false && k !== '')
      check('方案 B 结构：[<] 只有一个返回图标（没有字，读屏名 / 悬停提示「返回」、Esc）；[☆] 只有星（没有字、不再传 label），收藏了 aria-pressed + on；名字 h2 不带行内字号',
        kids(back).length === 1 && kids(back)[0].type !== 'span' && text(back) === '' && back.props['data-tip'] === '返回' && back.props['aria-label'] === '返回' && back.props['aria-keyshortcuts'] === 'Escape' &&
        !('label' in favEl.props) && kids(favBtn).length === 1 && text(favBtn) === '' && favBtn.props.className === 'fav' && favBtn.props['aria-label'] === '收藏' && favBtn.props['aria-pressed'] === false &&
        favOn.props.className === 'fav on' && favOn.props['aria-pressed'] === true && favOn.props['aria-label'] === '已收藏' &&
        !h2.props.style && h2.children[0].type === 'b' && text(h2.children[0]) === m2.title.zh &&
        allOf(hr, (x) => x.type?.name === 'AssetAction').length === 2, JSON.stringify(kids(back).map((k) => k.type)))
      // 唯一的例外：≤560px 且名字连 90px 都留不住（设计规范多一颗按钮）时，按钮才挪到第二行
      const wrapNarrow = '@container (max-width:560px){.ddp .dr-hd{flex-wrap:wrap;row-gap:0}.ddp .dr-hl{flex:1 1 132px;min-width:132px;min-height:52px}.ddp .dr-hr{flex:0 1 auto;flex-wrap:wrap;justify-content:flex-end;max-width:100%;padding-block:6px}}'
      check('方案 B 样式：.dr-hd 不折行（只有 ≤560px 放不下名字时例外）、最少 52px、上下不留内边距；.dr-hl 占满剩下的（flex:1 1 0）能缩；名字 15px / 1.2 一行省略；返回、收藏 32×32 方块；不再有把右边整排挤到第二行的 flex-basis:100%',
        /\.ddp \.dr-hd\{position:sticky;[^}]*flex-wrap:nowrap;gap:12px;min-height:52px;padding:0 18px;/.test(S) && S.includes(wrapNarrow) && !/\.ddp \.dr-hd\{[^}]*flex-wrap:wrap/.test(S.replace(wrapNarrow, '')) &&
        /\.ddp \.dr-hl\{display:flex;align-items:center;gap:12px;flex:1 1 0;min-width:0\}/.test(S) &&
        /\.ddp \.ddp-mkd\.dr \.dr-ht>h2\{[^}]*font-size:15px;line-height:1\.2;/.test(S) && /\.ddp \.dr-ht>h2>b\{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;/.test(S) &&
        /\.ddp \.dr-hd \.dd-bt\.qback\{flex:none;width:32px;height:32px;padding:0;/.test(S) &&
        /\.ddp \.dr-hr>\.fav\{[^}]*flex:none;width:32px;height:32px;padding:0;/.test(S) && /\.ddp \.dr-hr>\.fav\.on svg\{color:var\(--dd-warn\);fill:currentColor\}/.test(S) &&
        /\.ddp \.dr-hd :is\(\.qback,\.dd-bt,\.fav\):focus-visible\{outline:2px solid/.test(S) &&
        !/\.dr-hr\{flex-basis:100%/.test(S) && !/\.dr-hr>\.fav>span/.test(S) && !/\.dr-hr>\.dd-bt\.pri\{flex:1 1 auto\}/.test(S) &&
        /@container \(max-width:470px\)\{\.ddp \.dr-hd\{padding:0 14px;gap:10px\}\.ddp \.dr-hl\{gap:10px\}/.test(S) &&
        /@container \(max-width:440px\)\{\.ddp \.dr-hr>\.dd-bt\{padding:0 10px\}\.ddp \.dr-hr>\.dd-bt>svg\{display:none\}\}/.test(S))
    }
    const thumbs = allOf(rawFind(tree, cls('dr-strip')), cls('dr-thumb'))
    check('单屏底下一条真截图胶片带（手机画幅）：4 张 mshot 缩略图、名字是屏名、当前这张 aria-current',
      rawFind(tree, cls('dr-strip')).props.className === 'dr-strip phone' && thumbs.length === 4 && thumbs[0].props['aria-current'] === 'true' && !thumbs[1].props['aria-current'] &&
      thumbs.every((b, k) => /mshot\?/.test(rawFind(b, (x) => x.type === 'img').props.src) && rawFind(b, (x) => x.type === 'img').props.src.includes('0' + (k + 1) + '.jpg') && b.props['aria-label'] === '屏' + (k + 1)) &&
      !rawFind(tree, cls('dr-grid')))
    segBtns[1].props.onClick()
    tree = run()
    const tiles = allOf(rawFind(tree, cls('dr-grid')), cls('dr-tile'))
    check('点「全部 4 屏」：平铺成故事板（01 屏1…），胶片带和全屏按钮收起，切换条跟着换', rawFind(tree, cls('dr-stage')).props['data-view'] === 'grid' && tiles.length === 4 &&
      text(rawFind(tiles[0], (x) => x.type === 'span')) === '01 屏1' && tiles[2].props['aria-label'] === t('mkOpenScreen', { name: '屏3' }) &&
      !rawFind(tree, cls('dr-strip')) && !rawFind(tree, cls('dr-full')) && allOf(rawFind(tree, cls('dr-seg')), (x) => x.type === 'button')[1].props['aria-pressed'] === true)
    tiles[2].props.onClick()
    tree = run()
    check('故事板里点第 3 屏：回单屏，正看第 3 屏', rawFind(tree, cls('dr-stage')).props['data-view'] === 'single' &&
      allOf(rawFind(tree, cls('dr-strip')), cls('dr-thumb'))[2].props['aria-current'] === 'true')
    const flow = allOf(rawFind(tree, cls('dr-flow')), (x) => x.type === 'button')
    check('两栏左边：设计说明 + 可点的「包含页面」（01 屏1…，当前这屏 aria-current）', text(rawFind(tree, cls('dr-desc'))) === '一套软糯的背单词 App' && flow.length === 4 &&
      text(flow[0]) === '01屏1' && flow[2].props['aria-current'] === 'true')
    const sw = allOf(rawFind(tree, cls('dr-sw')), (x) => x.type === 'button')
    await sw[2].props.onClick()
    check('主配色板：底 / 字 / 主色（重复的去掉），按钮念「复制 #E07A5F」，点了复制并提示', sw.length === 3 && sw.map(text).join() === '#FFF7EE,#2A2420,#E07A5F' &&
      sw[2].props['aria-label'] === t('mkCopyHex', { hex: '#E07A5F' }) && said.length === 1 && said[0].includes('#E07A5F'), said.join())
    const specs = allOf(rawFind(tree, cls('dr-specs')), (x) => x.type === 'div' && x.props['data-k'])
    const specTxt = specs.map((d) => text(rawFind(d, (x) => x.type === 'dt')) + '=' + text(rawFind(rawFind(d, (x) => x.type === 'dd'), (x) => x.type === 'span')))
    check('规格表：类别（原来头里那行小字挪进来）、设计画幅 390 × 844（等宽）、风格气质（没风格写浅色 / 深色）、交互动效、开源许可（带说明）、安全体检；存到哪在下面', specTxt.join('|') ===
      ['类别=教育学习 App', '设计画幅=390 × 844', '风格气质=' + t('fToneLight'), '交互动效=' + t('mkFxMotion'), '开源许可=' + t('mkLicShortBY'), '安全体检=' + t('mkCheckOk')].join('|') &&
      specs[0].props['data-k'] === 'cat' && rawFind(specs[1], (x) => x.type === 'dd').props.className === 'mono' && !!rawFind(specs[4], (x) => x.type === T.Help || x.type?.name === 'Help'), specTxt.join('|'))
    const more = rawFind(tree, cls('dr-more'))
    const rel = allOf(rawFind(more, cls('dr-relgrid')), (x) => x.type === T.AssetCard)
    rel[0].props.onOpen()
    check('最底下「更多 App 模板」：同类型 3 套、精品先，中性灰画廊卡（不染色），点了直接打开那套', text(rawFind(more, (x) => x.type === 'h3')) === '更多 App 模板' &&
      rel.length === 3 && rel[0].props.id === fresh[3].id && rel.every((c) => c.props.gallery && !('tint' in c.props)) && went.join() === fresh[3].id, went.join())
    check('relatedTpls：同类型不够拿同行业补，补了就不是「更多同类型」；不含自己', (() => {
      const r1 = T.relatedTpls(m2, all), r2 = T.relatedTpls(m2, all, 4), r3 = T.relatedTpls(all[4], all)
      return r1.same && r1.items.length === 3 && !r1.items.includes(m2) && !r2.same && r2.items[3] === all[4] && !r3.same && r3.items.map((x) => x.id).join() === MOCHI
    })())
    check('swatchesOf：只认合法颜色、去重、最多 5 个；detailSpecs 没体检数据写「没体检」、有提醒写几处', T.swatchesOf({ palette: { bg: '#fff', text: 'url(x)', primary: '#123456', accent: '#123456' } }).join() === '#ffffff,#123456' &&
      T.swatchesOf({ palette: { bg: '#111111', surface: '#222222', text: '#333333', ink: '#444444', primary: '#555555', accent: '#666666' } }).length === 5 && T.swatchesOf(null).length === 0 &&
      T.detailSpecs(t, { ...m2, check: null }, all, catalog).find((x) => x.k === 'safe').value === t('mkCheckOff') &&
      T.detailSpecs(t, { ...m2, check: { severe: 1, warn: 2 } }, all, catalog).find((x) => x.k === 'safe').value === t('mkCheckN', { n: 3 }) &&
      T.tplPhrase(t, m2, cat.metadata) === '教育学习 App' && T.tplPhrase(t, { kind: 'web' }, null) === t('kindWeb'))
    // 别的切换形态：固定画幅多屏「单屏预览｜全部 N 屏」；能实时跑的单屏「▶ 实时交互｜截图」；固定画幅单屏没有切换
    const segOf = (e) => { hb.states = []; const tr = run(e); return allOf(rawFind(tr, cls('dr-seg')), (x) => x.type === 'button').map(text).join('|') }
    const poster = { ...D('p', { kind: 'poster', size: '1080x1350' }) }
    check('切换条：固定画幅多屏「单屏预览｜全部 4 张」，能实时跑的单屏「实时交互｜截图」，固定画幅单屏不出切换',
      /^单屏预览\|全部 4/.test(segOf(poster)) && segOf(D('one', { kind: 'web', screens: [{ file: 'a.html' }] })) === '实时交互|截图' &&
      segOf({ ...poster, screens: [{ file: 'a.html' }] }) === '', segOf(poster))
    check('上一套 / 下一套：第一套时上一套灰掉；只有一套（或不在列表里）不出', (() => {
      hb.states = []; const a = run(m2), b = run(m2, { seq: { at: 0, n: 1, go: () => {} } }), c = run(m2, { seq: null })
      return rawFind(a, cls('dr-prev')).props.disabled === true && rawFind(a, cls('dr-next')).props.disabled === false && !rawFind(b, cls('dr-prev')) && !rawFind(c, cls('dr-next'))
    })())
    check('详情样式：展台淡染（浅 16%、深 22%）、头吸顶、两栏 ≤600 叠起、推荐 ≤520 横滑；规格表细线格子',
      /\.ddp \.dr-stage\.tinted\{background:color-mix\(in oklab,var\(--tint\) 16%,var\(--dd-s2\)\)\}/.test(S) &&
      /body\[data-ds-dark-theme\] \.ddp \.dr-stage\.tinted\{background:color-mix\(in oklab,var\(--tint\) 22%,var\(--dd-s2\)\)\}/.test(S) &&
      /@container \(max-width:600px\)\{\.ddp \.dr-body\{grid-template-columns:minmax\(0,1fr\)/.test(S) && /@container \(max-width:520px\)\{[^\n]*\.dr-relgrid\{/.test(S) && /\.ddp \.dr-specs\{display:grid;[^}]*gap:1px/.test(S))
  }
  check('stageTint：取主色 → 点缀色 → 底色，明度夹在 0.42～0.62、饱和度 ≤ 0.78；近白底色出来是带一丝暖的中性色；没颜色给空', (() => {
    const lum = (hx) => { const n = parseInt(hx.slice(1), 16), c = [n >> 16, (n >> 8) & 255, n & 255].map((v) => v / 255); return (Math.max(...c) + Math.min(...c)) / 2 }
    const a = T.stageTint({ palette: { primary: '#000080' } }), b = T.stageTint({ palette: { accent: '#ffe4e1' } }), c = T.stageTint({ palette: { bg: '#f8f4f3' } })
    return [a, b, c].every((x) => /^#[0-9a-f]{6}$/.test(x) && lum(x) >= 0.41 && lum(x) <= 0.63) && T.stageTint({ palette: { primary: 'url(x)' } }) === '' && T.stageTint({}) === '' && T.stageTint(null) === '' &&
      T.stageTint({ palette: { primary: '#123456', bg: '#ffffff' } }) === T.stageTint({ palette: { primary: '#123456' } })
  })())
  check('templatePreview：live 但只有 1 屏仍是单张；不 live 的多屏还是 PaperStack', T.templatePreview(D('one', { screens: [{ file: 'a.html' }] }), true).type === T.SingleThumb &&
    T.templatePreview(D('many'), false).type === T.PaperStack && T.templatePreview(D('many')).type === T.PaperStack && T.templatePreview(D('many'), true).type === T.LiveSplitPreview)
  // 5. 并排几何：三台竖直、互不遮挡、左右 ≥ 4.5cqw、上下各 ≥ 10cqh；同一套比例，卡宽 150～440 都一样不裁（收藏星在第二行，封面上不用再让）
  const fits = (g, n = 3) => {
    const ws = g.s * g.w, hs = (ws * 1.44) / g.ratio // cqw → cqh：素材库封面 1.44
    const half = ((n - 1) / 2) * (ws + g.gap) + ws / 2
    return 50 - half >= 4.5 - 1e-6 && 50 + half <= 95.5 + 1e-6 && 50 + g.dy - hs / 2 >= 10 - 1e-6 && 50 + g.dy + hs / 2 <= 90 + 1e-6 && g.s <= 1
  }
  const app = T.splitGeom(390 / 844, 1.44, true)
  const ext = (g) => { const ws = g.s * g.w; return [50 - 1.5 * ws - g.gap, 50 + 1.5 * ws + g.gap].map((x) => +x.toFixed(2)) }
  check('并排几何（390×844 手机、封面 1.44）：静止一台 25.67cqw，展开不缩（s = 1）、缝 3.5cqw、不下移（dy = 0），三台占 8～92cqw，上下正好 10～90cqh',
    Math.abs(app.w - 25.667) < 0.01 && app.s === 1 && app.gap === 3.5 && app.dy === 0 && fits(app) && ext(app).join() === '7.99,92.01', JSON.stringify({ ...app, ext: ext(app) }))
  // 按真实卡宽量：封面高 = 宽 / 1.44；封面上不压东西（clear = 0），每个卡宽都一样：s = 1、dy = 0，上下各 10%、左右 ≥ 4.5%，三台互不重叠
  const widths = [150, 220, 260, 300, 360, 440].map((cw) => {
    const ch = cw / 1.44, g = T.splitGeom(390 / 844, 1.44, true, ch), ws = g.s * g.w, hs = (ws * 1.44) / g.ratio
    const px = (v, base) => +((v * base) / 100).toFixed(1)
    return { cw, s: g.s, ws: px(ws, cw), left: px(50 - 1.5 * ws - g.gap, cw), right: px(50 + 1.5 * ws + g.gap, cw), top: px(50 + g.dy - hs / 2, ch), bottom: px(50 + g.dy + hs / 2, ch), ch, gap: px(g.gap, cw) }
  })
  check('卡宽 150～440px 都不裁：每个卡宽都 s = 1、dy = 0（中间那台原地不缩不沉），上下各 10%、左右 ≥ 4.5%、缝 3.5%',
    widths.every((x) => x.s === 1 && Math.abs(x.top - 0.1 * x.ch) <= 0.11 && Math.abs(x.bottom - 0.9 * x.ch) <= 0.11 && x.left >= 0.045 * x.cw - 0.1 && x.right <= 0.955 * x.cw + 0.1 && x.gap > 0) &&
    [150, 220, 300, 440].every((cw) => T.splitGeom(390 / 844, 1.44, true, cw / 1.44).dy === 0), JSON.stringify(widths))
  check('别的画幅 / 封面比例也不裁：小程序 375×812、平板、网页 1.6、窄封面 1.6 / 宽封面 2.15、两屏',
    [[375 / 812, 1.44, true], [820 / 1180, 1.44, false], [1.6, 1.44, false], [390 / 844, 1.6, true], [390 / 844, 2.15, true], [390 / 844, 1.2, true]].every(([r, a, ph]) => {
      const g = T.splitGeom(r, a, ph), ws = g.s * g.w, hs = (ws * a) / r
      return 50 - 1.5 * ws - g.gap >= 4.5 - 1e-6 && 50 + g.dy + hs / 2 <= 90 + 1e-6 && 50 + g.dy - hs / 2 >= 10 - 1e-6 && g.s <= 1
    }) && fits(app, 2))
  // 6. PaperStack 并排模式：按屏序从左到右（--side -1 / 0 / 1）、依次 0 / 35 / 70ms；CSS 竖直不扇形
  const ps = T.PaperStack({ kind: 'app', srcs: ['/a', '/b', '/c'], split: { ...app, on: true }, layer: (i) => (i === 1 ? { type: 'span', props: { className: 'lv' }, children: [] } : null) })
  const slots = kidsOf(ps)
  check('并排模式的纸堆：类名 motion on、三台 front / next / last，--side = -1 / 0 / 1、--i = 0 / 1 / 2，几何变量写在根上，实时层挂在对应那台里',
    ps.props.className === 'ddp-paperstack phone motion on' && slots.map((x) => x.props.className).join() === 'front,next,last' &&
    slots.map((x) => x.props.style['--side']).join() === '-1,0,1' && slots.map((x) => x.props.style['--i']).join() === '0,1,2' &&
    ps.props.style['--s'] === 1 && ps.props.style['--gap'] === '3.5cqw' && ps.props.style['--dy'] === '0cqh' && Math.abs(ps.props.style['--ratio'] - 390 / 844) < 1e-9 &&
    kidsOf(slots[1]).some((x) => x.props?.className === 'lv') && !kidsOf(slots[0]).some((x) => x.props?.className === 'lv'))
  const two = T.PaperStack({ kind: 'app', srcs: ['/a', '/b'], split: { ...app, on: false } })
  check('两屏的动态卡：两台以中线对称（--side -0.5 / 0.5），收着时没有 on', two.props.className === 'ddp-paperstack phone motion' && kidsOf(two).map((x) => x.props.style['--side']).join() === '-0.5,0.5')
  check('并排 CSS：静止时第 2、3 屏缩 0.96 藏在正后方（不转、不露边）；悬停 / 键盘聚焦 / 离开宽限的 .on 立刻平移成竖直并排（rotate(0deg)），阻尼曲线 + 0/20/40ms 错开且仅展开时挂 will-change；三台都有手机框和灵动岛',
    /\.ddp \.ddp-paperstack\.motion>:not\(\.front\)\{opacity:0;transform:scale\(\.96\)\}/.test(S) &&
    /\.ddp \.ddp-paperstack\.motion>i\{transform-origin:50% 50%;[^}]*transition:transform var\(--dd-d4\) cubic-bezier\(\.22,1,\.36,1\),opacity var\(--dd-d2\) cubic-bezier\(\.22,1,\.36,1\)\}/.test(S) &&
    /\.ddp \[data-paper-card\]:is\(:hover,:focus-visible,:has\(:focus-visible\)\) \.ddp-paperstack\.motion>i,\.ddp \.ddp-paperstack\.motion\.on>i\{will-change:transform,opacity;opacity:1;transform:translate\(calc\(var\(--side\) \* \(var\(--s\) \* 100% \+ var\(--gap\)\)\),var\(--dy\)\) rotate\(0deg\) scale\(var\(--s\)\);transition-delay:calc\(var\(--i\) \* 20ms\)\}/.test(S) &&
    !/\.motion[^{}]*\{[^}]*rotate\(calc/.test(S) && /\.ddp \.ddp-paperstack\.phone\.motion>i::after,\.ddp \.ddp-paperstack\.phone>\.front::after/.test(S) &&
    /\.ddp \.ddp-paperstack \.lv>iframe\{[^}]*left:var\(--x,0px\);top:0;[^}]*transform-origin:0 0;transform:scale\(var\(--k,0\)\);opacity:0;[^}]*pointer-events:none\}/.test(S) && /\.ddp \.ddp-paperstack \.lv>iframe\.ready\{opacity:1\}/.test(S) &&
    /\.ddp \.ddp-paperstack \.lv\{[^}]*pointer-events:none\}/.test(S) && /\.ddp \.ddp-assetcard \.cover\{pointer-events:none\}/.test(S))
  // 7. LiveSplitPreview 和详情共用实时页握手。只合并在途请求，再次悬停重新取地址。
  const saved = { st: globalThis.setTimeout, ct: globalThis.clearTimeout, fetch: globalThis.fetch, RO: globalThis.ResizeObserver, mm: globalThis.matchMedia }
  const oldLocation = globalThis.location, oldAdd = window.addEventListener, oldRemove = window.removeEventListener
  const listeners = new Set()
  const origin = 'http://127.0.0.1:61001'
  const attach = (node) => {
    const messages = []
    const frame = { contentWindow: { postMessage: (d, to) => messages.push({ ...d, to }) } }
    node.props.ref?.(frame)
    const send = (type, extra = {}, from = origin, source = frame.contentWindow) => {
      for (const fn of listeners) fn({ origin: from, source, data: { dshDesign: 1, type, ...extra } })
    }
    return { messages, send, frame }
  }
  const realTimeout = saved.st
  const tick = () => new Promise((r) => realTimeout(r, 0))
  const timers = new Map()
  let tid = 0
  const fire = (ms) => { for (const [id, x] of [...timers]) if (x.ms === ms) { timers.delete(id); x.fn() } }
  const calls = []
  try {
    globalThis.setTimeout = (fn, ms) => { timers.set(++tid, { fn, ms }); return tid }
    globalThis.clearTimeout = (id) => { timers.delete(id) }
    globalThis.ResizeObserver = class { constructor(cb) { this.cb = cb } observe() {} disconnect() {} }
    window.addEventListener = (type, fn) => { if (type === 'message') listeners.add(fn) }
    window.removeEventListener = (type, fn) => { if (type === 'message') listeners.delete(fn) }
    globalThis.location = new URL('http://localhost:8000')
    let port = 61001
    globalThis.fetch = async (url, opt) => {
      const b = JSON.parse(opt.body)
      calls.push(url.replace(/^.*\/api\//, '') + ':' + b.id + '@' + b.rev)
      return { ok: true, status: 200, json: async () => url.endsWith('mstage') ? { shots: ['1.jpg', '2.jpg', '3.jpg', '4.jpg'] }
        : { origin: 'http://127.0.0.1:' + port, screens: ['s1.html', 's2.html', 's3.html', 's4.html'], id: b.id, rev: b.rev } }
    }
    const mount = (e) => {
      const listeners = {}, lvs = [0, 1, 2].map(() => ({ clientWidth: 97.5, style: { props: {}, setProperty(k, v) { this.props[k] = v } } }))
      const card = { addEventListener: (k, fn) => { listeners[k] = fn }, removeEventListener: (k, fn) => { if (listeners[k] === fn) delete listeners[k] }, contains: () => false }
      const root = { clientWidth: 300, clientHeight: 300 / 1.44, closest: (sel) => (sel === '[data-paper-card]' ? card : null), querySelectorAll: (sel) => (sel === '.lv' ? lvs : []) }
      const box = { states: [], at: 0 }, refs = [{ current: root }], fx = { deps: [], at: 0, queue: [] }, ups = []
      const render = () => {
        const prev = [keptRefs, keptAt]
        box.at = 0; hookRun = box; keptRefs = refs; keptAt = 0; fx.at = 0; fxRun = fx
        let out
        try { out = T.LiveSplitPreview({ e, srcs: ['/t0', '/t1', '/t2'], cover: '/t' }) } finally { hookRun = null; fxRun = null; [keptRefs, keptAt] = prev }
        for (const fn of fx.queue.splice(0)) { const up = fn(); if (typeof up === 'function') ups.push(up) } // 卸载时一起清
        return out
      }
      const unmount = () => { for (const up of ups.splice(0)) up() }
      return { render, unmount, listeners, lvs }
    }
    const e = D(MOCHI, { rev: 'r7', featured: true, motion: true })
    const c = mount(e)
    let out = c.render()
    const unmeasured = out.props.split.s === 1 && out.props.split.dy === 0 // 第一次画还没量到封面：按 1.44 兜底
    out = c.render() // 量到 300×208 之后重画
    const g300 = T.splitGeom(390 / 844, 1.44, true, 300 / 1.44)
    check('挂上：并排几何按量到的封面（300×208，比例 1.44）算：s = 1、dy = 0；三类监听（指针进出 + 键盘焦点）都接上，还没请求', unmeasured && out.type === T.PaperStack && out.props.split.s === g300.s && g300.s === 1 && g300.dy === 0 && out.props.split.dy === g300.dy && out.props.split.on === false && out.props.layer === null &&
      ['pointerenter', 'pointerleave', 'focusin', 'focusout'].every((k) => typeof c.listeners[k] === 'function') && calls.length === 0 && out.props.rootRef.current.clientWidth === 300)
    const INTENT = T.CARD_LIVE_INTENT, GRACE = T.CARD_LIVE_GRACE, PAINT = T.CARD_LIVE_PAINT
    c.listeners.pointerenter()
    out = c.render()
    const intentQueued = [...timers.values()].some((x) => x.ms === INTENT)
    c.listeners.pointerleave()
    fire(GRACE)
    out = c.render()
    await tick()
    check('悬停一进来立刻展开（.on），意图期内划走：不发 mlive，宽限后收拢', intentQueued && calls.length === 0 && out.props.split.on === false && out.props.layer === null && ![...timers.values()].some((x) => x.ms === INTENT))
    c.listeners.pointerenter()
    fire(INTENT)
    await tick(); await tick()
    out = c.render()
    const lay = [0, 1, 2].map((i) => out.props.layer && out.props.layer(i))
    const fr = lay.map((x) => x && kidsOf(x)[0])
    check('停够意图期：发一次 mlive（带 id、rev），三台各挂一个实时 iframe（按屏序 s1/s2/s3），沙箱 allow-scripts allow-same-origin、不带 referrer、不进 Tab、读屏跳过，按设备原尺寸 390×844 排',
      calls.join() === `mlive:${MOCHI}@r7` && out.props.split.on === true && fr.every(Boolean) && fr.map((f) => f.props.src).join() === 'http://127.0.0.1:61001/s1.html,http://127.0.0.1:61001/s2.html,http://127.0.0.1:61001/s3.html' &&
      fr.every((f) => f.type === 'iframe' && f.props.sandbox === 'allow-scripts allow-same-origin' && f.props.referrerPolicy === 'no-referrer' && f.props.tabIndex === -1 && f.props['aria-hidden'] === true &&
        f.props.style.width === '390px' && f.props.style.height === '844px' && f.props.className === '') && lay.every((x) => x.props.className === 'lv'), JSON.stringify(calls))
    check('实时页按屏宽缩：--k = 屏内宽 / 设备宽（97.5 / 390 = 0.25）', c.lvs.every((x) => x.style.props['--k'] === '0.25'))
    const cardFrame = attach(fr[1])
    cardFrame.send('hello')
    fr[1].props.onLoad?.({ currentTarget: cardFrame.frame })
    cardFrame.send('ready', { err: 'missing' })
    cardFrame.send('ready', {}, 'http://localhost:9999')
    cardFrame.send('ready', {}, origin, {})
    check('卡片只认自己那一帧的握手（带 lite:true 跳过全量巡检），浏览器 load、出错页和别处的 ready 都不撤截图',
      cardFrame.messages[0]?.type === 'init' && cardFrame.messages[0]?.lite === true && cardFrame.messages[0]?.to === origin && kidsOf(c.render().props.layer(1))[0].props.className === '')
    cardFrame.send('ready')
    out = c.render()
    const fr2 = [0, 1, 2].map((i) => kidsOf(out.props.layer(i))[0])
    check('哪台载好哪台才淡入（.ready），截图一直垫在底下', fr2.map((f) => f.props.className).join() === ',ready,')
    c.listeners.pointerleave()
    out = c.render()
    const stillUp = out.props.split.on === true && !!out.props.layer
    fire(GRACE)
    out = c.render()
    check('离开：宽限内还展开着（不闪），之后收拢并卸掉 iframe', stillUp && out.props.split.on === false && out.props.layer === null)
    // 连续看满另外八套，模拟服务池已回收第一套的端口
    for (let i = 1; i <= 8; i++) {
      const other = mount(D('other-' + i))
      other.render(); other.listeners.pointerenter(); fire(INTENT); await tick(); other.render(); other.unmount()
    }
    port = 61099
    c.listeners.pointerenter()
    fire(INTENT)
    await tick(); await tick()
    out = c.render()
    check('连续悬停 9 套后再看第一套，重新请求并挂到新端口', calls.length === 10 && calls[0] === calls.at(-1) && kidsOf(out.props.layer(0))[0].props.src === 'http://127.0.0.1:61099/s1.html')
    port = 61001
    c.listeners.focusout({ relatedTarget: null })
    fire(GRACE)
    out = c.render()
    check('键盘焦点离开整张卡也收拢、卸掉', out.props.split.on === false && out.props.layer === null)
    c.listeners.pointerenter()
    c.unmount()
    check('卸载：监听全摘掉、计时器清空（不留请求和 iframe）', Object.keys(c.listeners).length === 0 && timers.size === 0)
    // 防首次悬停闪屏：动态纸堆底图立刻预解码，握手后等双帧 rAF + PAINT 再淡入，提前离开会清掉
    {
      const savedRaf = globalThis.requestAnimationFrame, savedCaf = globalThis.cancelAnimationFrame
      const rafs = new Map(); let rid = 0
      globalThis.requestAnimationFrame = (fn) => { const id = ++rid; rafs.set(id, fn); return id }
      globalThis.cancelAnimationFrame = (id) => rafs.delete(id)
      const stepRaf = () => { const list = [...rafs.entries()]; rafs.clear(); for (const [, fn] of list) fn() }
      try {
        const psMotion = T.PaperStack({ kind: 'app', srcs: ['/a', '/b', '/c'], cover: '/a', split: { ratio: 390 / 844, s: 1, gap: 3.5, dy: 0, on: false } })
        const psPlain = T.PaperStack({ kind: 'app', srcs: ['/a', '/b', '/c'], cover: '/cov' })
        const psPlainSeenHooks = { states: [true, false], at: 0 }
        let psPlainSeen
        hookRun = psPlainSeenHooks
        try { psPlainSeen = T.PaperStack({ kind: 'app', srcs: ['/a', '/b', '/c'], cover: '/cov' }) } finally { hookRun = null }
        const mImgs = kidsOf(psMotion).map((x) => kidsOf(x)[0]).filter((x) => x && x.type === 'img')
        const pImg0 = kidsOf(kidsOf(psPlain)[0])[0]
        const pSeen0 = kidsOf(kidsOf(psPlainSeen)[0])[0]
        const pSeen1 = kidsOf(kidsOf(psPlainSeen)[1])[0]
        check('动态卡底图取消懒加载（eager + sync），普通多屏卡首屏悬停前后死守 cover 不卸载重挂，背面载好柔淡入（bk）',
          mImgs.length === 3 && mImgs.every((im) => im.props.loading === 'eager' && im.props.decoding === 'sync') &&
          pImg0.props.loading === 'lazy' && pImg0.props.decoding === 'async' &&
          pImg0.props.src === '/cov' && pSeen0.props.src === '/cov' && pSeen0.props.key === '/cov' &&
          pSeen1.props.src === '/b' && pSeen1.props.className === 'bk' && typeof pSeen1.props.onLoad === 'function')
        const w = mount(D('orderg-x__cold', { rev: 'r9', motion: true }))
        w.render()
        w.listeners.pointerenter()
        fire(INTENT)
        await tick(); await tick()
        let wo = w.render()
        // border-box 内框（76×169 比 390:844 瘦）：实时层按 cover（max(w/dw, h/dh)）缩放并水平居中，和截图对齐无重影
        const inner = { clientWidth: 76, clientHeight: 169, style: { props: {}, setProperty(k, v) { this.props[k] = v } } }
        wo.props.layer(0).props.ref(inner)
        const expK = 169 / 844, expX = (76 - 390 * expK) / 2
        check('实时层按 cover + 水平居中缩放（对齐截图，消除 border-box 4.5px 错位重影）',
          Math.abs(Number(inner.style.props['--k']) - expK) < 1e-9 && Math.abs(parseFloat(inner.style.props['--x']) - expX) < 1e-9,
          JSON.stringify(inner.style.props))
        const wf = kidsOf(wo.props.layer(0))[0]
        attach(wf).send('ready')
        wo = w.render()
        const early = kidsOf(wo.props.layer(0))[0].props.className === ''
        stepRaf(); stepRaf()
        const queuedPaint = [...timers.values()].some((x) => x.ms === PAINT)
        fire(PAINT)
        wo = w.render()
        const painted = kidsOf(wo.props.layer(0))[0].props.className === 'ready'
        w.listeners.pointerleave(); fire(GRACE); w.render()
        w.listeners.pointerenter(); fire(INTENT); await tick(); await tick(); wo = w.render()
        attach(kidsOf(wo.props.layer(0))[0]).send('ready')
        stepRaf(); stepRaf()
        w.listeners.pointerleave(); fire(GRACE); w.render()
        const cleaned = rafs.size === 0 && timers.size === 0
        w.unmount()
        check('实时页 ready 后等双帧 rAF + PAINT 再淡入，提前离开清干净', early && queuedPaint && painted && cleaned)
      } finally {
        if (savedRaf === undefined) delete globalThis.requestAnimationFrame; else globalThis.requestAnimationFrame = savedRaf
        if (savedCaf === undefined) delete globalThis.cancelAnimationFrame; else globalThis.cancelAnimationFrame = savedCaf
      }
    }
    // 减少动态：照样并排静态截图，但不挂实时页、不请求
    const callsBeforeReduced = calls.length
    globalThis.matchMedia = (q) => ({ matches: q === '(prefers-reduced-motion: reduce)' })
    const r = mount(D('orderg-x__calm', { rev: 'r1', motion: true }))
    r.render()
    r.listeners.pointerenter()
    fire(INTENT)
    await tick()
    out = r.render()
    check('减少动态：悬停照样展开成并排静态屏，但不发 mlive、不挂 iframe', out.props.split.on === true && out.props.layer === null && calls.length === callsBeforeReduced && timers.size === 0)
    r.unmount()
    delete globalThis.matchMedia
    const before = calls.length
    const pending = T.cardLive(e)
    const duplicate = T.cardLive({ ...e })
    const first = await pending
    port = 61002
    const current = await T.cardLive(e)
    check('同版本同时悬停合并为一个请求，完成后再请求得到最新地址', pending === duplicate && calls.length === before + 2 && first.origin === origin && current.origin === 'http://127.0.0.1:61002')
    port = 61001
    globalThis.location = new URL('https://studio.example')
    const remoteCallsBefore = calls.length
    const remoteLive = await T.cardLive(e)
    const far = mount(e)
    far.render(); far.listeners.pointerenter(); fire(INTENT); await tick()
    const remoteCard = far.render()
    check('远程悬停本机模板只展开截图，不发 mlive 也不挂 127.0.0.1 的 iframe', remoteLive === null && calls.length === remoteCallsBefore && remoteCard.props.split.on && !remoteCard.props.layer && remoteCard.props.srcs.length === 3)
    far.unmount()
    const detail = (id) => {
      const box = { states: [], at: 0 }, refs = [], fx = { deps: [], queue: [] }, cleanups = []
      const props = { t, e: D(id), favorite: {}, onSay: () => {}, peek: { current: null } }
      const render = () => {
        const prev = [keptRefs, keptAt]
        box.at = 0; hookRun = box; keptRefs = refs; keptAt = 0; fx.at = 0; fxRun = fx
        let tree
        try { tree = T.MarketDetail(props) } finally { hookRun = null; fxRun = null; [keptRefs, keptAt] = prev }
        for (const fn of fx.queue.splice(0)) { const up = fn(); if (typeof up === 'function') cleanups.push(up) }
        const stage = rawFind(tree, (x) => x.type === T.FitStage)
        const cur = rawFind(stage, (x) => x.props?.className?.startsWith('ddp-stscr cur'))
        return { tree, shot: rawFind(stage, (x) => x.type === 'img' && x.props.src.includes('mshot?')),
          frame: rawFind(cur, (x) => x.type === 'iframe'), ready: cur?.props.className.includes('ready') }
      }
      return { render, unmount: () => cleanups.forEach((fn) => fn()) }
    }
    const remote = detail('remote-detail')
    remote.render(); await tick()
    let stage = remote.render()
    stage.shot?.props.onLoad?.({ currentTarget: { getAttribute: () => stage.shot.props.src, naturalWidth: 390, naturalHeight: 844 } })
    fire(1600); remote.render(); fire(420)
    stage = remote.render()
    check('远程详情经过 1.6 秒仍显示已加载的高清截图，不挂本机实时页，切屏入口标明单屏预览',
      stage.ready && stage.shot?.props.src.includes('1.jpg') && !rawFind(stage.tree, (x) => x.type === 'iframe') &&
      text(rawFind(stage.tree, (x) => x.props?.['data-k'] === 'single')) === t('mkOneView'))
    remote.unmount()
    globalThis.location = new URL('http://localhost:8000')
    const local = detail('local-detail')
    local.render(); await tick()
    stage = local.render()
    const one = attach(stage.frame)
    one.send('hello')
    stage.frame.props.onLoad?.({ currentTarget: one.frame })
    one.send('ready', { err: 'down' })
    one.send('ready', {}, 'https://other.example')
    one.send('ready', {}, origin, {})
    fire(1600); local.render(); fire(420)
    stage = local.render()
    check('本机详情的 iframe 未就绪时不盲切，错误页、不同源或其他帧的消息都不能撤掉截图',
      one.messages[0]?.type === 'init' && !stage.ready && stage.shot?.props.src.includes('1.jpg') && stage.frame?.props.title === 's1.html')
    one.send('ready')
    local.render(); fire(420); stage = local.render()
    check('本机详情收到正确的 ready 才显示实时页、开启交互并撤掉截图',
      stage.ready && !stage.shot && one.messages.at(-1)?.type === 'demo' && one.messages.at(-1).touch === true)
    one.send('nav', { path: '/s2.html' })
    stage = local.render()
    const two = attach(stage.frame)
    one.send('nav', { path: '/s3.html' })
    fire(1600); stage = local.render()
    check('旧帧不能跳页，目标屏握手超时仍有对应截图', stage.frame?.props.title === 's2.html' && !stage.ready && stage.shot?.props.src.includes('2.jpg'))
    two.send('ready'); local.render(); fire(420)
    stage = local.render()
    stage.frame.props.ref(null)
    rawFind(stage.tree, (x) => x.props?.['data-k'] === 'grid').props.onClick()
    stage = local.render()
    rawFind(stage.tree, (x) => x.props?.['data-k'] === 'single').props.onClick()
    stage = local.render()
    check('切到全部屏再回来，同名 iframe 必须重新握手', !stage.ready && stage.shot?.props.src.includes('2.jpg'))
    local.unmount()
    check('详情和卡片卸载后释放所有实时页监听', listeners.size === 0)
    const fetchLive = globalThis.fetch
    globalThis.fetch = async (url, opt) => ({ ok: true, status: 200, json: async () => ({ origin: 'http://x', screens: ['a.html'], id: JSON.parse(opt.body).id, rev: 'newer' }) })
    let stale = ''
    await T.cardLive({ id: 'st', rev: 'old' }).catch((er) => { stale = er.message })
    await tick()
    globalThis.fetch = fetchLive
    globalThis.location = new URL('http://localhost:8000')
    check('回包版本不符时拒绝，下一次能重新请求', stale === 'stale' && (await T.cardLive({ id: 'st', rev: 'old' })).origin === origin)
  } finally {
    globalThis.setTimeout = saved.st; globalThis.clearTimeout = saved.ct; globalThis.fetch = saved.fetch
    if (saved.RO === undefined) delete globalThis.ResizeObserver; else globalThis.ResizeObserver = saved.RO
    if (saved.mm === undefined) delete globalThis.matchMedia; else globalThis.matchMedia = saved.mm
    if (oldLocation === undefined) delete globalThis.location; else globalThis.location = oldLocation
    window.addEventListener = oldAdd; window.removeEventListener = oldRemove
  }
}

// ── #42 高刷屏（300Hz）60fps 限帧、空闲降频、后台暂停与卸载停转 ──
{
  const T = mod._test
  const saved = {
    raf: globalThis.requestAnimationFrame,
    caf: globalThis.cancelAnimationFrame,
    st: globalThis.setTimeout,
    ct: globalThis.clearTimeout,
    le: react.useLayoutEffect,
    doc: globalThis.document,
    winAdd: window.addEventListener,
    winRm: window.removeEventListener,
  }
  let rafId = 0, tmId = 0, hidden = false
  const rafs = new Map(), tms = new Map(), docLs = new Map(), winLs = new Map()
  let cleanup = null
  try {
    globalThis.document = {
      get hidden() { return hidden },
      addEventListener: (k, fn) => { docLs.set(k, fn) },
      removeEventListener: (k) => { docLs.delete(k) },
    }
    globalThis.requestAnimationFrame = (fn) => { const id = ++rafId; rafs.set(id, fn); return id }
    globalThis.cancelAnimationFrame = (id) => { rafs.delete(id) }
    globalThis.setTimeout = (fn, ms) => { const id = ++tmId; tms.set(id, { fn, ms }); return id }
    globalThis.clearTimeout = (id) => { tms.delete(id) }
    window.addEventListener = (k, fn) => { winLs.set(k, fn) }
    window.removeEventListener = (k) => { winLs.delete(k) }
    react.useLayoutEffect = (fn) => { cleanup = fn() }

    let reads = 0, curX = 100
    const acts = []
    const el = { style: {}, dataset: {}, offsetWidth: 240, offsetHeight: 40 }
    const stageEl = {
      getBoundingClientRect: () => ({ left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600 }),
      addEventListener: () => {},
      removeEventListener: () => {},
    }
    const frameEl = {
      isConnected: true,
      getBoundingClientRect: () => { reads++; return { left: curX, top: 40, right: curX + 390, bottom: 884, width: 390, height: 844 } },
    }
    const sel = { frame: frameEl, name: 'btn', text: 'OK', box: { left: 10, top: 10, width: 80, height: 32 }, at: { current: { left: 10, top: 10, width: 80, height: 32 } }, vp: { current: { w: 390, h: 844 } } }
    const refs = [{ current: el }]
    const prev = [keptRefs, keptAt]
    keptRefs = refs; keptAt = 0
    try {
      T.SelBar({ t: T.makeT(T.ZH), sel, stage: { current: stageEl }, dock: { current: null }, busy: false, free: true, styleOk: true, onAct: (a) => acts.push(a) })
    } finally { [keptRefs, keptAt] = prev }

    // 模拟 300Hz 连续拖拽 100ms（每帧 3.33ms，共 30 次 vsync）：应限制在 ≤ 60fps（≤ 8 次布局读取）
    const readsAfterMount = reads
    let t = performance.now() + 20
    for (let i = 0; i < 30; i++) {
      t += 1000 / 300
      curX += 1
      for (const [id, fn] of [...rafs]) { rafs.delete(id); fn(t) }
    }
    const readsAt300Hz = reads - readsAfterMount
    // 拖动停下先落定尾帧，再静止超过 360ms 后应自动退出 rAF 循环，改由 120ms 空闲定时器兜底
    t += 20
    for (const [id, fn] of [...rafs]) { rafs.delete(id); fn(t) }
    t += 400
    for (const [id, fn] of [...rafs]) { rafs.delete(id); fn(t) }
    const idleBackedOff = rafs.size === 0 && [...tms.values()].some((x) => x.ms === 120)
    // 页签隐藏时彻底暂停（0 rAF、0 定时器）；切回可见时自动唤醒
    hidden = true
    docLs.get('visibilitychange')?.()
    const pausedHidden = rafs.size === 0 && tms.size === 0
    hidden = false
    docLs.get('visibilitychange')?.()
    const wokeVisible = rafs.size === 1
    // 目标 iframe 断开连接后立即通知 gone 且停止排帧
    frameEl.isConnected = false
    t += 30
    for (const [id, fn] of [...rafs]) { rafs.delete(id); fn(t) }
    const stoppedOnGone = acts.includes('gone') && rafs.size === 0 && tms.size === 0
    cleanup?.()

    const draftSrc = fs.readFileSync(new URL('../lib/draft-page.js', import.meta.url), 'utf8')
    const pickerSrc = fs.readFileSync(new URL('../lib/picker.js', import.meta.url), 'utf8')
    const draftOk = draftSrc.includes('const FRAME_MS = 15') && draftSrc.includes('!document.hidden && ts - last >= FRAME_MS') &&
      draftSrc.includes('() => el.isConnected') && draftSrc.includes("addEventListener('pagehide'") && !draftSrc.includes('requestAnimationFrame(tryType)')
    const pickerOk = pickerSrc.includes('function frameCap(fn)') && pickerSrc.includes('const FRAME_MS = 15') &&
      pickerSrc.includes('emitSelBox.cancel()') && pickerSrc.includes('flushSlot.cancel()') && pickerSrc.includes("document.addEventListener('visibilitychange'")
    const clientOk = src.includes('const paintLiveFrame = (ts) =>') && src.includes('const paintFrame = (ts) =>') && src.includes('document.addEventListener(\'visibilitychange\', onVis)')

    check('#42 高刷屏限帧：SelBar 300Hz 连续拖动 100ms 限在 ≤ 60fps（实测 ' + readsAt300Hz + ' 次），静止自动降频，后台暂停，断帧即停；draft-page / picker / client 同步 60fps 节流与清理',
      readsAt300Hz >= 4 && readsAt300Hz <= 8 && idleBackedOff && pausedHidden && wokeVisible && stoppedOnGone && draftOk && pickerOk && clientOk,
      JSON.stringify({ readsAt300Hz, idleBackedOff, pausedHidden, wokeVisible, stoppedOnGone, draftOk, pickerOk, clientOk }))
  } finally {
    if (saved.raf === undefined) delete globalThis.requestAnimationFrame; else globalThis.requestAnimationFrame = saved.raf
    if (saved.caf === undefined) delete globalThis.cancelAnimationFrame; else globalThis.cancelAnimationFrame = saved.caf
    globalThis.setTimeout = saved.st; globalThis.clearTimeout = saved.ct
    react.useLayoutEffect = saved.le
    window.addEventListener = saved.winAdd; window.removeEventListener = saved.winRm
    if (saved.doc === undefined) delete globalThis.document; else globalThis.document = saved.doc
  }
}

// ── v2.8.0 前端 QA 回归：分段条盒模型 / 面板头分段、变量名字、调样式色块、平台快捷键、SelBar 随页面滚动唤醒、look 降级中途交图 ──
{
  const T = mod._test, S = T.STYLE, tz = T.makeT('zh'), te = T.makeT({ locale: { bind: () => (key) => T.EN[key] } })
  check('分段条：.dd-seg 一律 border-box（width:100% 的不再多出 4px 撑破列）；导出面板「拼版」那条也铺满整列',
    /\.ddp \.dd-seg\{position:relative;display:inline-grid;grid-auto-flow:column;grid-auto-columns:1fr;box-sizing:border-box;padding:2px;/.test(S) &&
    S.includes('.ddp .ddp-xo .dd-col>.dd-seg{width:100%;margin-bottom:16px}') &&
    ['.ddp .dd-demo .dd-col>.dd-seg,.ddp .dd-shm.solo>.dd-seg{width:100%', '.ddp .dd-shf .dd-f .dd-seg{width:100%}', '.ddp .ddp-lktw .dd-seg{width:100%}'].every((x) => S.includes(x)))
  // 头里的分段：等宽两格（::before 的宽按 --n 等分，选中底才对得齐）；≤1000 时头不折行、分段跟着收窄，副标题留 40px；宽过 1000 照旧挪到头下面一整行
  const hseg = T.styleSeg(tz, { key: 'a.html', selector: '.x', name: 'div.x', base: { 'padding-top': '0px' }, live: { 'padding-top': '20px' }, rules: { 'padding-top': { sel: '.x', href: 'http://127.0.0.1:9/app.css', n: 0, cls: 'x', cnt: 4, uni: true, sig: 'A|x' } }, shareSeen: { x: true } }, true, () => {})
  check('面板头「仅改这个 / 同类一起改」：两格等宽（选中底对齐），≤1000 时头不折行、分段收窄字省略、副标题至少留 40px、× 一直在头一行；宽过 1000 照旧挪到头下面一整行（Chrome 实测 460 / 580 都是单行）',
    hseg?.props.className === 'dd-seg dd-hseg' && hseg.props.style['--n'] === 2 &&
    S.includes('.ddp .dd-sh>.dd-hseg{flex:0 1 auto;min-width:0;grid-auto-columns:minmax(0,1fr)}') &&
    S.includes('@container (max-width:1000px){.ddp .dd-sh:has(>.dd-hseg){flex-wrap:nowrap}.ddp .dd-sh:has(>.dd-hseg)>.sub{min-width:40px}.ddp .dd-sh>.dd-hseg>button{padding:0 6px}}') &&
    /\.ddp \.dd-seg::before\{[^}]*width:calc\(\(100% - 4px\) \/ var\(--n,4\)\)/.test(S) && /\.ddp \.dd-seg>button\{[^}]*overflow:hidden;text-overflow:ellipsis\}/.test(S) &&
    /@container \(min-width:1001px\)\{[\s\S]*?\.ddp \.dd-sh>\.dd-tabs,\.ddp \.dd-sh>\.dd-hseg\{order:9;flex:1 1 100%/.test(S), JSON.stringify(hseg?.props))
  const L = (name, t = tz) => T.tokenLabel(t, { name, value: '#e5e7eb' })
  check('变量名字：--color-line-subtle / --border-subtle / --border-muted / --divider-faint 是浅一点的分隔线，不再当成「次要字（line）」；--subtle、--muted、--text-subtle 照旧是次要字',
    ['--color-line-subtle', '--border-subtle', '--border-muted', '--divider-faint', '--line-dim'].every((n) => L(n) === '分隔线（浅）') && L('--color-line-subtle', te) === 'Divider (light)' &&
    L('--color-border') === '分隔线' && ['--subtle', '--muted', '--text-subtle', '--fg-subtle'].every((n) => L(n) === '次要字') && L('--bg-subtle') === '背景（浅）',
    ['--color-line-subtle', '--border-muted', '--subtle'].map((n) => L(n)).join())
  {
    // 调样式的颜色一行：diagram.css 里转手的变量（alias）不出色块（和外观面板一样），自己的变量照常
    const base = { 'font-size': '16px', 'font-weight': '400', color: 'rgb(17, 24, 39)', background: 'rgba(0, 0, 0, 0)', 'border-radius': '0px',
      'padding-top': '8px', 'padding-right': '12px', 'padding-bottom': '8px', 'padding-left': '12px', gap: 'normal', 'line-height': '24px', 'letter-spacing': 'normal',
      'text-align': 'start', opacity: '1', 'margin-top': '0px', 'margin-right': '0px', 'margin-bottom': '0px', 'margin-left': '0px', 'border-width': '0px',
      'border-style': 'none', 'border-color': 'rgb(17, 24, 39)', 'box-shadow': 'none', 'flex-direction': 'row', 'justify-content': 'normal', 'align-items': 'normal', width: 'auto', height: 'auto' }
    const sty = { key: 'home.html', selector: 'p.x', name: 'p.x', text: '你好', loc: { tag: 'p' }, base, live: {}, vars: {}, rules: {}, layout: '', isMedia: false, hasText: true, tag: 'p', box: { width: 320, height: 48 } }
    // picker 报上来的 alias 变量 value 是算好的值（--dg-ink: var(--color-text) → #222222），alias 标着它是转手的
    const tokens = [{ name: '--dg-ink', value: '#222222', href: 'http://127.0.0.1:9/diagram.css?v=2', alias: true }, { name: '--brand', value: '#c2410c', href: 'http://127.0.0.1:9/tokens.css' },
      { name: '--color-text', value: '#222222', href: 'http://127.0.0.1:9/tokens.css' }, { name: '--fx-accent', value: '#ff0066', href: 'http://127.0.0.1:9/assets/diagram.css', alias: true }]
    const tree = T.StylePanel({ t: tz, head: null, onClose() {}, sty, tokens, write: { ok: true, tip: '' }, onSet() {}, onReset() {}, onAsk() {}, onSave() {} })
    const sw = []
    findEl(tree, (el) => { if (el.type === 'button' && /\bdd-swc\b/.test(el.props?.className || '')) sw.push(el.props['aria-label']); return false })
    check('调样式：diagram.css 里转手的变量（--dg-ink、--fx-accent）不出色块 / 档位，自己的变量照常列', sw.length >= 2 && sw.some((x) => /主色|brand/.test(x)) && sw.some((x) => x === '正文字') && !sw.some((x) => /dg|ink|fx|accent|强调/i.test(x)) &&
      /const shown = \(tokens \|\| \[\]\)\.filter\(\(tok\) => !\(tok\.alias && \/\(\^\|\\\/\)diagram\\\.css/.test(src) && /const names = tokenLabels\(t, shown\)\r?\n      const nice/.test(src), sw.join())
  }
  {
    // ⌘V 只在苹果上：换成 Linux 重新载一遍，快捷键前缀变 Ctrl+；拖放区提示按平台拼
    const navDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
    const W = globalThis.window, prevLoader = W.__ModuleLoader__
    let mod2 = null
    try {
      Object.defineProperty(globalThis, 'navigator', { value: { platform: 'Linux x86_64', userAgent: 'Mozilla/5.0 (X11; Linux x86_64)' }, configurable: true, writable: true })
      W.__ModuleLoader__ = { load: ({ factory }) => { mod2 = factory((name) => (name === 'react' ? react : null)) } }
      new Function(src)()
    } finally {
      W.__ModuleLoader__ = prevLoader
      if (navDesc) Object.defineProperty(globalThis, 'navigator', navDesc); else delete globalThis.navigator
    }
    check('拖入图片提示按平台写快捷键：苹果 ⌘V，Windows / Linux Ctrl+V（不再写死 ⌘V）', mod2?._test.MOD === 'Ctrl+' && (T.MOD === '⌘' || T.MOD === 'Ctrl+') &&
      (src.match(/t\('newDropHint', \{ k: MOD \+ 'V' \}\)/g) || []).length === 2 && !src.includes("k: '⌘V'") && tz('newDropHint', { k: mod2._test.MOD + 'V' }) === '拖入图片或 Ctrl+V 粘贴')
  }
}
// SelBar：页面里滚动（selBox 报新位置）直接叫醒操作条，不等 120ms 轻轮询；卸掉时把 wake 收回
{
  const T = mod._test
  const saved = { raf: globalThis.requestAnimationFrame, caf: globalThis.cancelAnimationFrame, st: globalThis.setTimeout, ct: globalThis.clearTimeout, le: react.useLayoutEffect, doc: globalThis.document, winAdd: window.addEventListener, winRm: window.removeEventListener }
  let rafId = 0, tmId = 0, cleanup = null, reads = 0
  const rafs = new Map(), tms = new Map()
  try {
    globalThis.document = { hidden: false, addEventListener() {}, removeEventListener() {} }
    globalThis.requestAnimationFrame = (fn) => { const id = ++rafId; rafs.set(id, fn); return id }
    globalThis.cancelAnimationFrame = (id) => { rafs.delete(id) }
    globalThis.setTimeout = (fn, ms) => { const id = ++tmId; tms.set(id, { fn, ms }); return id }
    globalThis.clearTimeout = (id) => { tms.delete(id) }
    window.addEventListener = () => {}; window.removeEventListener = () => {}
    react.useLayoutEffect = (fn) => { cleanup = fn() }
    const el = { style: {}, dataset: {}, offsetWidth: 240, offsetHeight: 40 }
    const stageEl = { getBoundingClientRect: () => ({ left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600 }), addEventListener() {}, removeEventListener() {} }
    const frameEl = { isConnected: true, getBoundingClientRect: () => { reads++; return { left: 100, top: 40, right: 490, bottom: 884, width: 390, height: 844 } } }
    const sel = { frame: frameEl, name: 'btn', text: 'OK', box: { left: 10, top: 100, width: 80, height: 32 }, at: { current: { left: 10, top: 100, width: 80, height: 32 } }, vp: { current: { w: 390, h: 844 } } }
    const prev = [keptRefs, keptAt]
    keptRefs = [{ current: el }]; keptAt = 0
    try { T.SelBar({ t: T.makeT(T.ZH), sel, stage: { current: stageEl }, dock: { current: null }, busy: false, free: true, styleOk: true, onAct() {} }) } finally { [keptRefs, keptAt] = prev }
    const exposed = typeof sel.wake === 'function'
    // 静止下来：rAF 停了，只剩 120ms 的轻轮询
    let t = performance.now() + 1000
    for (let i = 0; i < 3; i++) { t += 400; for (const [id, fn] of [...rafs]) { rafs.delete(id); fn(t) } }
    const idle = rafs.size === 0 && [...tms.values()].some((x) => x.ms === 120)
    const y0 = el.style.top
    // 页面里滚了：selBox 报上来新位置（onSelBox 改 at 再 wake）→ 120ms 定时器撤掉、下一帧就量、操作条跟上
    sel.at.current = { left: 10, top: 300, width: 80, height: 32 }
    const r0 = reads
    sel.wake?.()
    const woke = rafs.size === 1 && ![...tms.values()].some((x) => x.ms === 120)
    t += 16; for (const [id, fn] of [...rafs]) { rafs.delete(id); fn(t) }
    const moved = reads === r0 + 1 && el.style.top !== y0
    cleanup?.()
    const lf = src.replace(/\r\n/g, '\n')
    check('SelBar：页面里滚动（selBox）直接叫醒操作条——撤掉 120ms 轻轮询、下一帧就跟上新位置；卸掉时 wake 收回；画布和状态两处 onSelBox 都叫醒',
      exposed && idle && woke && moved && sel.wake === null && (lf.match(/x\.at\.current = b; if \(vp\) x\.vp\.current = vp; x\.wake\?\.\(\)/g) || []).length === 2 &&
      lf.includes('sel.wake = wake') && lf.includes('if (sel.wake === wake) sel.wake = null'), JSON.stringify({ exposed, idle, woke, moved, y0, y1: el.style.top, wake: typeof sel.wake }))
  } finally {
    globalThis.requestAnimationFrame = saved.raf; globalThis.cancelAnimationFrame = saved.caf; globalThis.setTimeout = saved.st; globalThis.clearTimeout = saved.ct
    react.useLayoutEffect = saved.le; window.addEventListener = saved.winAdd; window.removeEventListener = saved.winRm
    if (saved.doc === undefined) delete globalThis.document; else globalThis.document = saved.doc
  }
}
// look_design 降级：要好几屏时每抓完一屏先交一份中途结果（partial），右侧栏没挂着的屏也占一格报出来
{
  const T = mod._test
  const plan = [{ key: 'a.html', label: 'A' }, { key: 'b.html', label: 'B' }, { key: 'gone.html', label: 'gone.html', missing: true }, { key: 'c.html', label: 'C' }]
  const shotA = { key: 'a.html', label: 'A', w: 10, h: 10, data: 'AAAA' }, shotB = { key: 'b.html', label: 'B', error: 'boom' }, shotC = { key: 'c.html', label: 'C', w: 10, h: 10, data: 'CCCC' }
  const got = []
  const b = T.lookBatch(plan, async (shots) => { got.push(shots) })
  b.done('a.html', shotA); await b.idle()
  b.done('b.html', shotB); await b.idle()
  b.done('c.html', shotC); await b.idle()
  b.close()
  const fin = b.final()
  const errs = (list) => list.map((x) => x.data ? 'ok' : x.error).join('|')
  // 同一拍里抓完两屏只交一份（发的时候才拼最新的）；关了之后排着的不再发；alive 不成立不发；只要一屏（另一屏没挂着）不交中途结果
  const co = [], late = [], dead = [], one = []
  const b4 = T.lookBatch(plan, async (s) => { co.push(s) }); b4.done('a.html', shotA); b4.done('b.html', shotB); await b4.idle()
  const b2 = T.lookBatch(plan, async (s) => { late.push(s) }); b2.done('a.html', shotA); b2.close(); await b2.idle()
  const b3 = T.lookBatch(plan, async (s) => { dead.push(s) }, () => false); b3.done('a.html', shotA); await b3.idle()
  const b1 = T.lookBatch([{ key: 'a.html', label: 'A' }, { key: 'x.html', label: 'x.html', missing: true }], async (s) => { one.push(s) }); b1.done('a.html', shotA); await b1.idle()
  // 中途那份没送到（抛错）也不影响后面
  const flaky = []
  const b5 = T.lookBatch(plan, async (s) => { flaky.push(s); if (flaky.length === 1) throw new Error('net') }); b5.done('a.html', shotA); await b5.idle(); b5.done('b.html', shotB); await b5.idle()
  check('look 降级 lookBatch：要 ≥2 屏时每抓完一屏交一份中途结果（没轮到的记「截图超时，未在时限内完成」，没挂着的记「当前未在右侧栏加载」，按要的顺序），全抓完不再交；最后那份照实',
    got.length === 2 && errs(got[0]) === 'ok|截图超时，未在时限内完成|当前未在右侧栏加载|截图超时，未在时限内完成' && got[0].map((x) => x.key).join() === 'a.html,b.html,gone.html,c.html' &&
    errs(got[1]) === 'ok|boom|当前未在右侧栏加载|截图超时，未在时限内完成' && errs(fin) === 'ok|boom|当前未在右侧栏加载|ok' && fin[2].label === 'gone.html' &&
    co.length === 1 && errs(co[0]) === 'ok|boom|当前未在右侧栏加载|截图超时，未在时限内完成' && !late.length && !dead.length && !one.length && flaky.length === 2 &&
    errs(T.lookBatch(plan, async () => {}).final()) === 'capture failed|capture failed|当前未在右侧栏加载|capture failed',
    JSON.stringify({ got: got.map(errs), fin: errs(fin), co: co.map(errs), late: late.length, dead: dead.length, one: one.length, flaky: flaky.length }))
  const lk = src.slice(src.indexOf("const doneLookReq = useRef('')"), src.indexOf('const checkOff = !url'))
  check('look 降级接上 lookBatch：没挂着的屏记进 plan（不再悄悄 continue 掉），每屏抓完 done() 一下、中途那份带 partial: true 发，收尾 close() 后发完整的；中途那份没送到不补报错（免得服务端提前收工）',
    lk.includes("if (!found) { plan.push({ key: rk, label: rk, missing: true }); continue }") && !lk.includes('if (!found) continue') &&
    lk.includes('batch = lookBatch(plan, (shots) => sendLook({ session: sid0, id: req.id, targetKey: tk0, partial: true, shots })') &&
    lk.includes('const shotDone = (sc, shot) => batch.done(sc.key, shot)') && (lk.match(/shotDone\(sc, await captureOne\(sc(, map)?\)\)/g) || []).length === 2 &&
    lk.indexOf('batch.close()') < lk.indexOf('shots: batch.final() })') && lk.includes('if (!body.shots || body.partial) return') && lk.includes('batch?.close()'))
}

// ── Wave 1B：状态轮询卡住会超时掐掉、「重新连」掐掉卡住的那一问马上重问；对比框里 _top / _parent 链接跳不出去；关掉的会话不把沙盒名单留给别的会话 ──
{
  const T = mod._test
  const flush = async () => { for (let k = 0; k < 8; k++) await new Promise((r) => setImmediate(r)) }
  const saved = { fetch: globalThis.fetch, st: globalThis.setTimeout, ct: globalThis.clearTimeout }
  const tms = new Map()
  let tmSeq = 0
  const reqs = []
  let honor = true // 假 fetch 认不认 signal（老测试里的假 fetch 都不认）
  globalThis.setTimeout = (fn, ms) => { const id = ++tmSeq; tms.set(id, { fn, ms }); return id }
  globalThis.clearTimeout = (id) => { tms.delete(id) }
  globalThis.fetch = (url, opts) => new Promise((resolve, reject) => {
    const r = { url, opts, resolve, reject }
    reqs.push(r)
    if (honor && opts?.signal) opts.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })))
  })
  const fire = (ms) => { for (const [id, x] of [...tms]) if (x.ms === ms) { tms.delete(id); x.fn() } }
  const msOf = () => [...tms.values()].map((x) => x.ms).sort((a, b) => a - b).join()
  const okRes = (s) => { const raw = JSON.stringify(s); return { ok: true, status: 200, text: async () => raw } }
  try {
    const P = T.poller('sHang_' + Date.now())
    P.refs = 1 // 当作有人在看
    P.start()
    await flush()
    const r0 = reqs[0]
    const armed = reqs.length === 1 && P.inflight === true && !!P.ac && r0.opts?.signal === P.ac?.signal && msOf() === '12000'
    fire(12000) // 请求一直挂着：12 秒到了
    await flush()
    const timedOut = r0.opts?.signal?.aborted && P.inflight === false && P.ac === null && P.fails === 1 && msOf() === '5000'
    check('轮询：请求挂着不回 → 12 秒掐掉、算一次没问到、放开 inflight、照常排下一轮', armed && timedOut, JSON.stringify({ armed, timedOut, fails: P.fails, ms: msOf() }))

    fire(5000) // 下一轮又挂住
    await flush()
    const r1 = reqs[1]
    const hung = reqs.length === 2 && P.inflight === true
    P.kick() // 「重新连」
    await flush()
    const r2 = reqs[2]
    check('「重新连」：卡着的那一问当场掐掉，马上重问；被掐的那一问不算连不上、不另排一轮',
      hung && r1?.opts?.signal?.aborted && reqs.length === 3 && P.inflight === true && P.ac && r2?.opts?.signal === P.ac?.signal && !r2.opts.signal.aborted && P.fails === 1 && msOf() === '12000',
      JSON.stringify({ hung, n: reqs.length, fails: P.fails, ms: msOf() }))
    r2?.resolve(okRes({ url: 'http://x/a.html', n: 2 }))
    await flush()
    check('「重新连」：新的那一问回来照常用上、连不上的计数清零', P.state?.n === 2 && P.inflight === false && P.ac === null && P.fails === 0 && msOf() === '5000', JSON.stringify({ s: P.state, fails: P.fails, ms: msOf() }))

    honor = false // 假 fetch 不认 signal：被换下的那一问晚到了
    fire(5000)
    await flush()
    const r3 = reqs[3]
    P.kick()
    await flush()
    const r4 = reqs[4]
    r3?.resolve(okRes({ url: 'http://x/a.html', n: 3 }))
    await flush()
    const lateIgnored = P.state?.n === 2 && P.inflight === true && P.ac && r4?.opts?.signal === P.ac?.signal && msOf() === '12000'
    r4?.resolve(okRes({ url: 'http://x/a.html', n: 4 }))
    await flush()
    check('「重新连」：被换下的旧回包晚到也不认（不改状态、不动新那一问的 inflight / ac、不多排一轮）',
      lateIgnored && P.state?.n === 4 && P.inflight === false && P.ac === null && msOf() === '5000', JSON.stringify({ lateIgnored, s: P.state, ms: msOf() }))

    honor = true
    fire(5000)
    await flush()
    const r5 = reqs[5]
    P.refs = 0
    P.stop() // 会话关了
    await flush()
    check('会话关了：在途的那一问掐掉、不再排下一轮', !!r5?.opts?.signal?.aborted && P.inflight === false && P.ac === null && msOf() === '' && P.fails === 0, JSON.stringify({ ms: msOf(), fails: P.fails }))
  } finally {
    globalThis.fetch = saved.fetch; globalThis.setTimeout = saved.st; globalThis.clearTimeout = saved.ct
  }

  // 头先到（200）、身子一直不来：12 秒掐掉也算一次没问到；连着 4 次报「连不上」（头到了不能就把计数清零），身子整份到了才清零
  {
    const saved2 = { fetch: globalThis.fetch, st: globalThis.setTimeout, ct: globalThis.clearTimeout }
    const tm2 = new Map()
    let seq2 = 0
    globalThis.setTimeout = (fn, ms) => { const id = ++seq2; tm2.set(id, { fn, ms }); return id }
    globalThis.clearTimeout = (id) => { tm2.delete(id) }
    const fire2 = (ms) => { for (const [id, x] of [...tm2]) if (x.ms === ms) { tm2.delete(id); x.fn() } }
    let stall = true, heads = 0
    globalThis.fetch = (_u, opts) => {
      heads++
      return Promise.resolve({ ok: true, status: 200, text: () => stall
        ? new Promise((_r, reject) => opts?.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))))
        : Promise.resolve(JSON.stringify({ url: 'http://x/a.html', n: 7 })) })
    }
    try {
      const P = T.poller('sStall_' + Date.now())
      const downs = []
      P.downSubs.add((d) => downs.push(d))
      P.refs = 1
      P.start()
      await flush()
      const fails = []
      for (let k = 0; k < 4; k++) {
        fire2(12000) // 头到了、身子卡着：12 秒掐掉
        await flush()
        fails.push(P.fails)
        if (k < 3) { fire2(5000); await flush() }
      }
      check('轮询：头先到、身子卡到超时 → 每次都算没问到（不被头清零），连着 4 次报「连不上」',
        heads === 4 && fails.join() === '1,2,3,4' && P.down === true && downs.join() === 'true', JSON.stringify({ heads, fails, down: P.down, downs }))
      stall = false
      fire2(5000)
      await flush()
      check('轮询：身子整份到了才清零，「连不上」自己消失', P.fails === 0 && P.down === false && P.state?.n === 7 && downs.join() === 'true,false',
        JSON.stringify({ fails: P.fails, down: P.down, s: P.state, downs }))
      P.refs = 0
      P.stop()
    } finally {
      globalThis.fetch = saved2.fetch; globalThis.setTimeout = saved2.st; globalThis.clearTimeout = saved2.ct
    }
  }

  // 关掉的会话不把沙盒名单留给别的会话（同一个地址在另一个会话里没被标成别人做的）
  {
    const url = 'http://127.0.0.1:9/home.html'
    const sa = 'sStrictA_' + Date.now(), sb = 'sStrictB_' + Date.now()
    const states = { [sa]: { url, strict: [url] }, [sb]: { url, strict: [] } }
    const realFetch = globalThis.fetch
    globalThis.fetch = async (u) => okRes(states[decodeURIComponent(/session=([^&]+)/.exec(u)[1])])
    const mount = (sid) => {
      const box = { states: [], at: 0 }, fx = { deps: [], at: 0, queue: [] }
      hookRun = box; fxRun = fx
      try { T.usePreview(sid, true) } finally { hookRun = null; fxRun = null }
      const cleanups = fx.queue.map((fn) => fn()).filter((f) => typeof f === 'function')
      return () => cleanups.forEach((f) => f())
    }
    try {
      const offA = mount(sa)
      await flush()
      const aOn = T.isStrict(url + '?x=1')
      offA()
      const aOff = !T.isStrict(url)
      const offB = mount(sb)
      await flush()
      const bClean = !T.isStrict(url)
      check('沙盒名单：会话 A 开着时它的地址按别人做的；A 关了、B 打开同一个地址 → 不再被沙盒住', aOn && aOff && bClean, JSON.stringify({ aOn, aOff, bClean }))
      const offA2 = mount(sa)
      const back = T.isStrict(url) // 不等回包：按记着的状态马上补上
      await flush()
      const still = T.isStrict(url) // 回包原文没变（不走 apply）也还在
      offA2()
      states[sa] = { url, strict: [url], n: 2 }
      T.poller(sa).kick() // 关了以后的回包（「重新连」/ 迟到）
      await flush()
      const lateClean = !T.isStrict(url)
      offB()
      check('沙盒名单：A 重新打开立刻补上（不等回包）；关了以后迟到的回包不把名单写回去', back && still && lateClean, JSON.stringify({ back, still, lateClean }))
    } finally { globalThis.fetch = realFetch }
  }

  // 对比框（sync）里的链接：_top / _parent 不能把外面整个 DSH 窗口跳走
  {
    const pk = fs.readFileSync(new URL('../lib/picker.js', import.meta.url), 'utf8')
    const at = pk.indexOf('function onSyncGesture(e) {')
    let end = -1
    for (let i = pk.indexOf('{', at), d = 0; i < pk.length; i++) {
      if (pk[i] === '{') d++
      else if (pk[i] === '}' && --d === 0) { end = i + 1; break }
    }
    const fnSrc = pk.slice(at, end)
    const O = 'http://127.0.0.1:5'
    const run = ({ attrs, base = null, sync = {}, baseURI, page = '/home.html' }) => {
      const posts = [], assigned = []
      const loc = { href: O + page, origin: O, assign: (u) => assigned.push(u) }
      const doc = { baseURI, querySelector: (sel) => (sel === 'base[target]' && base ? { getAttribute: (k) => (k === 'target' ? base : null) } : null) }
      const a = { getAttribute: (k) => (k in attrs ? attrs[k] : null), hasAttribute: (k) => k in attrs }
      const ev = { type: 'click', target: { closest: () => a }, prevented: false, stopped: false, preventDefault() { this.prevented = true }, stopImmediatePropagation() { this.stopped = true } }
      const onSyncGesture = new Function('sync', 'post', 'location', 'document', 'performance', 'sessionStorage', 'NAV_KEY', fnSrc + '\nreturn onSyncGesture')(
        sync, (m) => posts.push(m), loc, doc, { now: () => 1 }, { setItem() {} }, 'k')
      onSyncGesture(ev)
      return { prevented: ev.prevented, stopped: ev.stopped, blocked: posts.filter((m) => m.type === 'blocked').map((m) => m.href).join(), assigned: assigned.join() }
    }
    const extTop = run({ attrs: { href: 'https://evil.example/x', target: '_top' } })
    const extParent = run({ attrs: { href: 'https://evil.example/y', target: '_PARENT' } })
    const blank = run({ attrs: { href: 'about:blank', target: '_top' } })
    check('对比框：target=_top / _PARENT 的站外链接、about:blank → 拦下报一声，DSH 窗口不跳',
      extTop.prevented && extTop.stopped && extTop.blocked === 'https://evil.example/x' && !extTop.assigned &&
      extParent.prevented && extParent.blocked === 'https://evil.example/y' && blank.prevented && blank.blocked === 'about:blank',
      JSON.stringify({ extTop, extParent, blank }))
    const inTop = run({ attrs: { href: '/menu.html', target: '_top' } })
    const inParent = run({ attrs: { href: 'menu.html?x=1', target: '_parent' } })
    const baseTop = run({ attrs: { href: '/menu.html' }, base: '_top' })
    const baseExt = run({ attrs: { href: 'https://evil.example/z' }, base: '_TOP' })
    check('对比框：target=_top / _parent（含 <base target="_top">）的站内链接 → 留在框里跳，不报拦下',
      inTop.prevented && inTop.assigned === O + '/menu.html' && !inTop.blocked && inParent.prevented && inParent.assigned === O + '/menu.html?x=1' &&
      baseTop.prevented && baseTop.assigned === O + '/menu.html' && baseExt.prevented && baseExt.blocked === 'https://evil.example/z' && !baseExt.assigned,
      JSON.stringify({ inTop, inParent, baseTop, baseExt }))
    const js = run({ attrs: { href: 'javascript:void(0)', target: '_top' } })
    const blankTg = run({ attrs: { href: 'https://evil.example/', target: '_blank' } })
    const self = run({ attrs: { href: 'https://evil.example/', target: '_self' } })
    const plainIn = run({ attrs: { href: '/menu.html' } })
    const explicitSelf = run({ attrs: { href: '/menu.html', target: '' }, base: '_top' })
    const off = run({ attrs: { href: 'https://evil.example/', target: '_top' }, sync: null })
    check('对比框：其余照旧（javascript: 不拦、_blank 不管、_self 站外照拦、站内普通链接不动、写了空 target 不按 base 算、没开同步不管）',
      !js.prevented && !blankTg.prevented && self.prevented && self.blocked === 'https://evil.example/' && !plainIn.prevented && !explicitSelf.prevented && !off.prevented,
      JSON.stringify({ js, blankTg, self, plainIn, explicitSelf, off }))
    // 页面写了 <base href="/shop/">：/index.html 里的相对链接按 document.baseURI 算（/shop/checkout.html），不是按页面地址（/checkout.html）
    const baseParent = run({ attrs: { href: 'checkout.html', target: '_parent' }, page: '/index.html', baseURI: O + '/shop/' })
    const baseTopQ = run({ attrs: { href: '../menu.html?x=1' }, base: '_top', page: '/index.html', baseURI: O + '/shop/deep/' })
    const baseOff = run({ attrs: { href: 'x.html' }, page: '/index.html', baseURI: 'https://cdn.example/assets/' })
    check('对比框：相对链接按 <base href>（document.baseURI）算：_parent → /shop/checkout.html、<base target=_top> → /shop/menu.html；base 指到站外的普通链接照拦',
      baseParent.prevented && baseParent.assigned === O + '/shop/checkout.html' && !baseParent.blocked &&
      baseTopQ.prevented && baseTopQ.assigned === O + '/shop/menu.html?x=1' && !baseTopQ.blocked &&
      baseOff.prevented && baseOff.stopped && baseOff.blocked === 'https://cdn.example/assets/x.html' && !baseOff.assigned,
      JSON.stringify({ baseParent, baseTopQ, baseOff }))
  }
}

// ── issue #43：手机（iOS WebContent ~1.5GB）上画布不被系统杀掉：省显存的样式、骨架用完卸掉、手机判断、默认单看、远程「在浏览器打开」、画布挂几屏 ──
{
  const T = mod._test
  const css = T.STYLE
  const ruleOf = (re) => (css.match(re) || [''])[0]
  // 1. 骨架：显示出来后不再扫光，淡出完就卸掉
  check('#43 骨架：淡出时停掉扫光', css.includes('.ddp-skel.gone b::after{animation:none}'))
  // 2. 格子光晕：没选中的格子没有糊的 ::after；选中那格用径向渐变，不用 filter:blur
  const selGlow = ruleOf(/\.ddp \.ddp-cell\.sel::after,[^{]*\{[^}]*\}/)
  check('#43 格子光晕：没选中的格子不再挂糊的 ::after、选中的用径向渐变不糊',
    !/\.ddp \.ddp-cell::after\{/.test(css) && !css.includes('blur(calc(34px') && /radial-gradient\(closest-side/.test(selGlow) && !/filter:\s*blur/.test(selGlow) && /ddp-single>\.ddp-fit\.au:not\(\.fill\)::after/.test(selGlow), selGlow.slice(0, 200))
  check('#43 生成中那团光：模糊半径封顶 48px（缩小画布时不再糊出几千 px 的层）', /\.ddp \.dd-glow\{[^}]*filter:blur\(min\(calc\(40px \/ var\(--z, 1\)\), 48px\)\)/.test(css))
  // 4. 新手引导：暗幕铺在 tour-dim 上，高亮框不用 9999px 的阴影
  const ring = ruleOf(/\.dd-tour \.tour-ring\{[^}]*\}/), corners = ruleOf(/\.dd-tour \.tour-ring::before\{[^}]*\}/) // 补角不能画在带圆角的框自己身上：会被圆角裁掉
  check('#43 新手引导：暗幕由 tour-dim 铺、高亮框只留 2px 描边（不再有 9999px 阴影），圆角外的四角照样压暗',
    /\.dd-tour \.tour-dim\{[^}]*background:var\(--dd-scrim-color\)[^}]*clip-path/.test(css) && ring && !ring.includes('9999px') && ring.includes('box-shadow:0 0 0 2px var(--dd-acc)') && !ring.includes('radial-gradient') && (corners.match(/radial-gradient\(circle at/g) || []).length === 4 && !corners.includes('border-radius'), ring.slice(0, 300) + corners.slice(0, 200))
  // 5. 触屏：浮层不用毛玻璃、骨架和格子不动、生成光不糊；电脑上的毛玻璃一点没动
  const COARSE = '@media (pointer:coarse) and (hover:none) and (max-width:1023px){'
  const at = css.indexOf(COARSE)
  check('#43 触屏省显存的样式和 isMobileTouch 同一个判断：手指 + 不能悬停 + 窗口 ≤1023（Windows 触屏笔记本、横着的平板不算）；只有这一处 pointer:coarse',
    at > 0 && (css.match(/@media \(pointer:coarse\)/g) || []).length === 1 &&
    src.includes("window.matchMedia('(pointer: coarse) and (hover: none)').matches && window.innerWidth <= 1023"))
  const coarse = at < 0 ? '' : css.slice(at, css.indexOf('\n}', at) + 2)
  check('#43 触屏：浮岛 / 菜单 / 提示不用毛玻璃、底换成几乎不透明的实色',
    /\.ddp\{--dd-blur:none;--dd-glass:rgba\(255,255,255,\.97\)\}/.test(coarse) && /body\[data-ds-dark-theme\] \.ddp\{--dd-glass:rgba\(28,28,31,\.97\)\}/.test(coarse) &&
    /\.dd-top\.glass,\.ddp-isl,\.ddp-zoom[^{]*\{-webkit-backdrop-filter:none;backdrop-filter:none\}/.test(coarse), coarse.slice(0, 300))
  check('#43 触屏：骨架不扫光、格子不做进场动画、生成光换成不糊的渐变',
    /\.ddp \.ddp-skel b::after[^{]*\{animation:none\}/.test(coarse) && /\.ddp \.ddp-cell,\.ddp \.ddp-cell\.dd-returned\{animation:none\}/.test(coarse) &&
    /\.ddp \.dd-glow\{filter:none;background:radial-gradient/.test(coarse) && /\.ddp \.dd-glow>b\{display:none\}/.test(coarse))
  check('#43 电脑上的毛玻璃照旧（--dd-blur 还是 blur(22px)，菜单、提示还用它）',
    css.includes('--dd-glass:rgba(255,255,255,.86);--dd-blur:blur(22px) saturate(1.4)') && /\.ddp \.ddp-menu\{[^}]*backdrop-filter:var\(--dd-blur\)/.test(css) && /\.ddp \.ddp-tipbox\{[^}]*backdrop-filter:var\(--dd-blur\)/.test(css) && css.indexOf('--dd-blur:none') > at)

  // 1. 骨架组件：一开始就有内容不挂；有了内容先淡出（带 gone），淡出完卸掉；又没内容了再挂回来
  {
    const box = { states: [], at: 0 }, refs = [], fx = { deps: [], at: 0, queue: [] }
    const draw = (props) => {
      const prev = [keptRefs, keptAt]
      box.at = 0; hookRun = box; keptRefs = refs; keptAt = 0; fx.at = 0; fxRun = fx
      let out
      try { out = T.Skeleton(props) } finally { hookRun = null; fxRun = null; [keptRefs, keptAt] = prev }
      for (const fn of fx.queue.splice(0)) fn()
      return out
    }
    const fresh = (() => { const b = { states: [], at: 0 }; hookRun = b; try { return T.Skeleton({ gone: true }) } finally { hookRun = null } })()
    const s0 = draw({ gone: false })
    const s1 = draw({ gone: true })
    const s1b = draw({ gone: true })
    await new Promise((r) => setTimeout(r, 380))
    const s2 = draw({ gone: true })
    const s3 = draw({ gone: false })
    const s4 = draw({ gone: false })
    check('#43 骨架：一挂上就有内容不渲染；有了内容先淡出、淡出完卸掉；又没内容了重新挂回来',
      fresh === null && s0?.props.className === 'ddp-skel' && s1?.props.className === 'ddp-skel gone' && s1b?.props.className === 'ddp-skel gone' && s2 === null &&
      s3?.props.className === 'ddp-skel' && s4?.props.className === 'ddp-skel',
      JSON.stringify([fresh, s0?.props.className, s1?.props.className, s2, s3?.props.className]))
  }

  // Part 2：手机判断（手指 + 窄窗口）、画布同时挂几屏
  {
    const had = Object.getOwnPropertyDescriptor(globalThis, 'location')
    // matchMedia 按查询里的每一条算：pointer（coarse / fine）、hover（none / hover）都要对上才 matches
    const env = (coarse, w, loc, hover = !coarse) => {
      if (coarse === null) delete window.matchMedia
      else if (coarse === 'throw') window.matchMedia = () => { throw new Error('x') }
      else window.matchMedia = (q) => ({ matches: [...q.matchAll(/\((pointer|hover):\s*(\w+)\)/g)].every(([, f, v]) => (f === 'pointer' ? v === (coarse ? 'coarse' : 'fine') : v === (hover ? 'hover' : 'none'))) })
      window.innerWidth = w
      if (loc) Object.defineProperty(globalThis, 'location', { configurable: true, writable: true, value: new URL(loc) })
      else delete globalThis.location
    }
    try {
      env(true, 402); const phone = T.isMobileTouch()
      env(true, 820); const padPortrait = T.isMobileTouch()
      env(true, 1180); const padLand = T.isMobileTouch()
      env(false, 400); const narrowDesk = T.isMobileTouch()
      env(null, 402); const noMM = T.isMobileTouch()
      env('throw', 402); const thrown = T.isMobileTouch()
      env(true, 900, undefined, true); const touchLaptop = T.isMobileTouch() // Windows 触屏笔记本缩窄了：手指能点，但能悬停
      check('#43 isMobileTouch：手指 + 不能悬停 + 窗口 ≤1023 才算（手机、竖着的平板）；电脑窄窗口、横着的 iPad、能悬停的触屏笔记本、没 matchMedia、出错都不算',
        phone === true && padPortrait === true && padLand === false && narrowDesk === false && noMM === false && thrown === false && touchLaptop === false,
        JSON.stringify({ phone, padPortrait, padLand, narrowDesk, noMM, thrown, touchLaptop }))
      env(false, 1280, 'http://127.0.0.1:52680'); const deskLocal = T.liveMaxOf()
      env(false, 1280); const deskNoLoc = T.liveMaxOf()
      env(false, 1280, 'https://dsh.example'); const deskAway = T.liveMaxOf()
      env(true, 402, 'https://dsh.example'); const phoneAway = T.liveMaxOf()
      env(true, 402, 'http://localhost:52680'); const phoneLocal = T.liveMaxOf()
      check('#43 画布同时挂几屏：手机 2（WebKit 每多一个 ~90MB）、别的设备打开 8、电脑本机照旧 24',
        T.MOBILE_LIVE_MAX === 2 && T.REMOTE_LIVE_MAX === 8 && T.LIVE_MAX === 24 && deskLocal === 24 && deskNoLoc === 24 && deskAway === 8 && phoneAway === 2 && phoneLocal === 2,
        JSON.stringify({ deskLocal, deskNoLoc, deskAway, phoneAway, phoneLocal }))

      // 远程「在浏览器打开」：预览地址是电脑的 127.0.0.1，手机上打不开 → 打包接口的独立页面（raw=1，不带 parent）
      const remote = { sid: 'sess-1', root: '/design/A' }
      env(false, 1280, 'http://127.0.0.1:52680')
      const atHome = T.remoteOpenUrl('http://127.0.0.1:41001/pages/a.html', remote)
      env(true, 402, 'https://dsh.example')
      const page = T.remoteOpenUrl('http://127.0.0.1:41001/pages/a%20b.html?state=open', remote)
      const old = T.remoteOpenUrl('http://127.0.0.1:41001/__dsh_design__/v/3/index.html', remote)
      const dir = T.remoteOpenUrl('http://localhost:41001/', remote)
      const q = new URL(page, 'https://dsh.example')
      const qo = new URL(old, 'https://dsh.example')
      const qd = new URL(dir, 'https://dsh.example')
      check('#43 远程「在浏览器打开」：电脑本机原样；别的设备打开换成 /bundle?raw=1（不带 parent），哪屏、哪个状态、哪一版都带上',
        atHome === 'http://127.0.0.1:41001/pages/a.html' &&
        q.pathname === '/dsh-design-studio/api/bundle' && q.searchParams.get('session') === 'sess-1' && q.searchParams.get('key') === 'pages/a b.html' && q.searchParams.get('raw') === '1' &&
        q.searchParams.get('state') === 'open' && !q.searchParams.has('parent') && !q.searchParams.has('fresh') &&
        qo.searchParams.get('v') === '3' && qo.searchParams.get('key') === 'index.html' && qo.searchParams.get('raw') === '1' && qd.searchParams.get('key') === 'index.html',
        JSON.stringify({ atHome, page, old, dir }))
      check('#43 远程「在浏览器打开」：开发服务器的预览（没 remote）、没会话给空（按钮藏起来，不给打不开的 127.0.0.1）；不是电脑本机的地址原样；没地址给空',
        T.remoteOpenUrl('http://127.0.0.1:41001/a.html', null) === '' && T.remoteOpenUrl('http://127.0.0.1:41001/a.html', { sid: '' }) === '' &&
        T.remoteOpenUrl('https://cdn.example/a.html', remote) === 'https://cdn.example/a.html' && T.remoteOpenUrl('', remote) === '' && T.remoteOpenUrl('', null) === '')
      // 带上哪套设计（targetKey）；旧版本再带上那一版的 at（当前版不带）
      const tk = 'file|/design/A'
      const cur = new URL(T.remoteOpenUrl('http://127.0.0.1:41001/pages/a.html?state=paid', remote, { targetKey: tk, at: 1700 }), 'https://dsh.example')
      const past = new URL(T.remoteOpenUrl('http://127.0.0.1:41001/__dsh_design__/v/3/pages%2Fa.html', remote, { targetKey: tk, at: 1700 }), 'https://dsh.example')
      const pastNoAt = new URL(T.remoteOpenUrl('http://127.0.0.1:41001/__dsh_design__/v/3/index.html', remote, { targetKey: tk }), 'https://dsh.example')
      check('#43 远程「在浏览器打开」：带 targetKey；看旧版本带那一版的 v 和 at，当前版不带 at；状态照带',
        cur.searchParams.get('targetKey') === tk && !cur.searchParams.has('at') && cur.searchParams.get('state') === 'paid' && cur.searchParams.get('key') === 'pages/a.html' &&
        past.searchParams.get('targetKey') === tk && past.searchParams.get('v') === '3' && past.searchParams.get('at') === '1700' && past.searchParams.get('key') === 'pages/a.html' && !past.searchParams.has('parent') &&
        !pastNoAt.searchParams.has('at') && pastNoAt.searchParams.get('v') === '3',
        JSON.stringify({ cur: cur.search, past: past.search, pastNoAt: pastNoAt.search }))
      env(false, 1280, 'http://127.0.0.1:52680')
      check('#43 电脑本机「在浏览器打开」：正在看的那屏原样（状态、旧版本路径都在），开发服务器的也原样',
        T.remoteOpenUrl('http://127.0.0.1:41001/b.html?state=paid', remote, { targetKey: tk }) === 'http://127.0.0.1:41001/b.html?state=paid' &&
        T.remoteOpenUrl('http://127.0.0.1:41001/__dsh_design__/v/2/b.html', null, { targetKey: tk, at: 9 }) === 'http://127.0.0.1:41001/__dsh_design__/v/2/b.html')
    } finally {
      delete window.matchMedia; delete window.innerWidth
      if (had) Object.defineProperty(globalThis, 'location', had)
      else delete globalThis.location
    }
  }

  // 手机默认单看：只在这边显示，不回写服务端；用户自己点了「画布」才去画布
  check('#43 手机默认单看：画布（电脑存的 / 默认）→ 单看；点过画布、看版本选了画布、不是手机、本来就单看都照旧',
    T.mobileSingleView('canvas', true, undefined, false) === 'single' && T.mobileSingleView('canvas', true, undefined, true) === 'canvas' &&
    T.mobileSingleView('canvas', true, 'canvas', false) === 'canvas' && T.mobileSingleView('canvas', false, undefined, false) === 'canvas' &&
    T.mobileSingleView('single', true, undefined, false) === 'single' && T.mobileSingleView('single', false, 'single', true) === 'single')
  check('#43 手机默认单看：右侧栏按 mobileSingleView 算 view、不 change / postDesign 回写；点「画布」记下这个设计',
    src.includes('const view = mobileSingleView(wantView, mobileTouch, ver?.browseView, mobileCanvasFor === draftSite)') &&
    !/mobile(?:Touch|CanvasFor|SingleView)[^\n]*(?:change\(\{|postDesign\()/.test(src.replace(/const toCanvas = [^\n]*/, '')) &&
    /const toCanvas = \(\) => \{[^\n]*setMobileCanvasFor\(draftSite\)[^\n]*change\(\{ view: 'canvas' \}\)/.test(src))
  check('#43 手机：单看 ↔ 画布不做放大缩小的过渡（两边都挂着 iframe）', /!reduced\(\) && !isMobileTouch\(\)/.test(src))
  {
    // openUrl 在算出正在看的那屏（shown / curScreen）之后才算，按那屏的地址（带状态、旧版本路径），带 targetKey 和旧版本的 at
    const def = src.indexOf("const openUrl = url ? remoteOpenUrl(activeHref, remote, { targetKey, at: ver?.at }) : ''")
    check('#43 「在浏览器里打开」：按正在看的那屏（画布选中的、单看的、试用翻到的、旧版本那一版）算，带 targetKey / at；不再按 st.url',
      def > 0 && !src.includes('remoteOpenUrl(url, remote)') && src.indexOf('const curScreen = demo ?') < def && src.indexOf('const shown = ver') < def &&
      src.includes('const activeKey = canvas ? sel || focus : focus') && src.includes('const activeSc = demo ? curScreen : shown.find((x) => x.key === activeKey) || shown[0]') &&
      src.includes('const activeHref = frameOpenHref(activeSc?.url || (ver && focus ? vbase + encodeURIComponent(focus) : url), frameHref, singleId)') &&
      src.indexOf('const singleId = ') > 0 && src.indexOf('const singleId = ') < def)
    check('#43 「在浏览器里打开」：给空时右上菜单不出、手机按钮不出、命令面板变灰（点了也不开）',
      /ext && h\('a', \{ key: 'ext', role: 'menuitem', href: ext/.test(src) && src.includes("{ if (!openUrl) return; const a = document.createElement('a'); a.href = openUrl") && src.includes("{ off: !openUrl, kw: kwOf('external') }"))
  }
  check('#43 远程「在浏览器打开」：右上菜单、命令面板都用 remoteOpenUrl；手机上画布工具条多一个一点就开的按钮',
    src.includes('ext: openUrl,') && src.includes('a.href = openUrl') &&
    /mobileTouch && openUrl && !editing \? h\('a', \{ key: 'ext', className: 'ddp-btn dd-ext', href: openUrl, target: '_blank', rel: 'noopener noreferrer'/.test(src) &&
    /\.ddp a\.ddp-btn\.dd-ext\{text-decoration:none/.test(css))
  check('#43 「全部状态」「多尺寸」两块画布也按 liveCap 挂、挂不下的放占位（sleep）',
    /sel: '',\r?\n\s*labelOf: \(sc\) => sc\.label,\r?\n\s*sleep: restScreen\(\(\) => \(\{ kind, size \}\), \(\) => labelOf\(base\)\),[^\r\n]*\r?\n\s*liveMax: liveCap,/.test(src) &&
    /key: 'multi',[\s\S]{0,800}sleep: restScreen\(\(sc\) => sc, \(sc\) => labelOf\(sc\)\),[^\r\n]*\r?\n\s*liveMax: liveCap,/.test(src))
  check('#43 背后挂的那层按开始时记下的批大小切（转 iPad 途中不漏屏）',
    src.includes('(backFrames.at || 0) + (backFrames.batchSize || liveCap)') && src.includes('setBackFrames({ list, size, at, batchSize, dark, perPage,') && src.includes('(i < at || i >= at + batchSize)'))
  check('#43 画布 / 预检 / 导出都按 liveMaxOf 的数挂（不再写死 LIVE_MAX）；远程取包时正在看 / 选中的那屏先取',
    (src.match(/liveMax: liveCap/g) || []).length >= 5 && src.includes('const liveCap = props.liveMax || LIVE_MAX') && (src.match(/const liveCap = x\.liveMax \|\| LIVE_MAX/g) || []).length === 2 &&
    src.includes('const liveCap = liveMaxOf()') && src.includes('front: !canvas || sc.key === sel'))

  // makeExporter：屏数超过 liveMax 就在背后分批挂（不拿画布上的）；默认 24 屏内直接用画布上挂着的。
  // 一批几屏开始时定下来记在 backFrames.batchSize 上（转 iPad 途中不变）；手机上一批只挂 1 屏（前台画布还挂着）
  {
    const pages = ['a', 'b', 'c', 'd', 'e'].map((key) => ({ key }))
    const mk = (liveMax) => {
      const backs = []
      const apis = new Map(pages.map((p) => [p.key, { from: 'canvas', key: p.key }]))
      const ghost = new Map(pages.map((p) => [p.key, { from: 'ghost', key: p.key }]))
      const ex = T.makeExporter({
        shown: pages, canvas: true, focus: 'a', kind: 'app', size: [390, 844], t: (k) => k, say: () => {}, ik: (sc) => sc.key, apis: { current: apis },
        designSeq: { current: 1 }, designNow: { current: 'd' }, ghostApis: { current: ghost }, ghostBatch: { current: 0 }, ghostQueue: { current: Promise.resolve() },
        setBackFrames: (f) => { backs.push(typeof f === 'function' ? f(backs.filter((b) => b && typeof b === 'object').at(-1)) : f) }, liveMax,
      })
      return { ex, backs, ghost }
    }
    const phone = (on) => {
      if (on) { window.matchMedia = (q) => ({ matches: /pointer:\s*coarse/.test(q) }); window.innerWidth = 402 } else { delete window.matchMedia; delete window.innerWidth }
    }
    const ats = (backs) => backs.filter(Boolean).map((b) => b.at)
    try {
      const d = mk(undefined)
      const dr = await d.ex.withFrames((m) => pages.map((p) => m.get(p.key).from))
      const m4 = mk(4)
      m4.ghost.clear()
      const mr = await m4.ex.withFrames((m) => { for (const p of pages) m4.ghost.set(p.key, { from: 'ghost' }); return pages.map((p) => m.get(p.key).from) })
      const first = m4.backs[0]
      check('#43 导出 / 预检：默认 5 屏都在画布上直接用；远程（liveMax 4）5 屏 > 4 改在背后挂、按 4 屏一批挪、用完撤',
        dr.every((x) => x === 'canvas') && !d.backs.length &&
        mr.every((x) => x === 'ghost') && first?.list?.length === 5 && first.at === 0 && first.batchSize === 4 && JSON.stringify(ats(m4.backs)) === '[0,4]' && m4.backs.at(-1) === null,
        JSON.stringify({ dr, mr, backs: m4.backs.map((b) => b && { n: b.list?.length, at: b.at, bs: b.batchSize }) }))

      // 途中转了 iPad（竖 → 横 / 手机判断变了）：批大小还是开始时那个数，不会按新数挪批、漏掉 5–8 屏
      const pages8 = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map((key) => ({ key }))
      const rot = (() => {
        const backs = []
        const ghost = new Map(pages8.map((p) => [p.key, { from: 'ghost' }]))
        const ex = T.makeExporter({
          shown: pages8, canvas: true, focus: 'a', kind: 'app', size: [390, 844], t: (k) => k, say: () => {}, ik: (sc) => sc.key, apis: { current: new Map() },
          designSeq: { current: 1 }, designNow: { current: 'd' }, ghostApis: { current: ghost }, ghostBatch: { current: 0 }, ghostQueue: { current: Promise.resolve() },
          setBackFrames: (f) => { backs.push(typeof f === 'function' ? f(backs.filter((b) => b && typeof b === 'object').at(-1)) : f) }, liveMax: 4,
        })
        return { ex, backs }
      })()
      await rot.ex.withFrames((m) => pages8.map((p, i) => { if (i === 2) phone(true); return m.get(p.key) }))
      phone(false)
      check('#43 导出途中转了 iPad：批大小按开始时记下的（4），挪批只在 0、4，背后那层按 batchSize 切不漏屏',
        rot.backs[0]?.batchSize === 4 && JSON.stringify(ats(rot.backs)) === '[0,4]' && rot.backs.filter(Boolean).every((b) => b.batchSize === 4),
        JSON.stringify(rot.backs.map((b) => b && { at: b.at, bs: b.batchSize })))

      // 手机：前台画布还挂着 2 屏，背后一批只挂 1 屏（总帧数不翻倍）
      phone(true)
      const mp = mk(2)
      const pr = await mp.ex.withFrames((m) => { for (const p of pages) mp.ghost.set(p.key, { from: 'ghost' }); return pages.map((p) => m.get(p.key).from) })
      phone(false)
      check('#43 手机导出：背后一批只挂 1 屏，一屏一屏挪，用完撤',
        pr.every((x) => x === 'ghost') && mp.backs[0]?.batchSize === 1 && JSON.stringify(ats(mp.backs)) === '[0,1,2,3,4]' && mp.backs.at(-1) === null,
        JSON.stringify(mp.backs.map((b) => b && { at: b.at, bs: b.batchSize })))
    } finally {
      phone(false)
    }
  }
}

// ── 交叉审查（Astra signoff-43 P2 ×3）：单看框里跳页后「在浏览器里打开」跟着走；手机「查全部」不抢背后那一个位置；多尺寸睡着的尺寸也导得出、量得到 ──
{
  const T = mod._test
  const phone = (on) => {
    if (on) { window.matchMedia = (q) => ({ matches: /pointer:\s*coarse/.test(q) }); window.innerWidth = 402 } else { delete window.matchMedia; delete window.innerWidth }
  }
  // 假的背后那层（和 ghostLayer 一样）：只挂 setBackFrames 记下的这一批（at .. at + batchSize），挪批就撤掉别的；
  // 新挂上的过一会儿才就绪（真的 iframe 要载），撤掉再挂回来的是新的一帧，又得从头等
  const READY_MS = 12
  const mkEnv = ({ liveMax, live = [] }) => {
    const apis = new Map(), ghost = new Map(), mounts = [], backs = [], calls = []
    let cur = null
    const mkApi = (key, from, born = Date.now()) => {
      const api = {
        from, key,
        ready: () => Date.now() - born >= READY_MS,
        // 帧没就绪、或者已经被撤掉（换批）：页面不会回话，和真的一样报错
        gone: () => !api.ready() || (from === 'ghost' && ghost.get(key) !== api),
        measure: async () => { if (api.gone()) throw new Error('not loaded'); calls.push('measure:' + key + ':' + from); return { w: 390, h: 844, pageW: 390, pageH: 844, key } },
        check: async () => { if (api.gone()) throw new Error('not loaded'); calls.push('check:' + key + ':' + from); return { issues: [] } },
        capture: async () => { if (api.gone()) throw new Error('not loaded'); calls.push('capture:' + key + ':' + from); return { png: null, w: 1, h: 1, links: [] } },
      }
      return api
    }
    for (const sc of live) apis.set(sc.key, mkApi(sc.key, 'live', 0))
    const setBackFrames = (f) => {
      cur = typeof f === 'function' ? f(cur) : f
      backs.push(cur && { at: cur.at, batchSize: cur.batchSize, perPage: cur.perPage, n: cur.list.length })
      if (!cur) { ghost.clear(); return }
      const want = cur.list.slice(cur.at || 0, (cur.at || 0) + (cur.batchSize || liveMax))
      const keep = new Set(want.map((sc) => sc.key))
      for (const k of [...ghost.keys()]) if (!keep.has(k)) ghost.delete(k)
      for (const sc of want) if (!ghost.has(sc.key)) { ghost.set(sc.key, mkApi(sc.key, 'ghost')); mounts.push({ key: sc.key, size: sc.size || null }) }
    }
    // 和 PreviewTab 的 apiOf 一样：挂着的等它就绪，背后现挂的多等一会儿
    const apiOf = async (sc, map = apis) => {
      const tries = map === apis ? 10 : 30
      let api = map.get(sc.key)
      for (let i = 0; i < tries && !(api && api.ready()); i++) { await new Promise((r) => setTimeout(r, 4)); api = map.get(sc.key) }
      if (!api) throw new Error('not loaded')
      return api
    }
    const ctx = {
      t: (k) => k, say: () => {}, ik: (sc) => sc.key, apis: { current: apis }, designSeq: { current: 1 }, designNow: { current: 'd' },
      ghostApis: { current: ghost }, ghostBatch: { current: 0 }, ghostQueue: { current: Promise.resolve() }, setBackFrames, liveMax, apiOf,
      kind: 'app', size: [390, 844], dark: false, meta: {}, tokens: [],
    }
    return { apis, ghost, mounts, backs, calls, apiOf, ctx }
  }
  const quiet = async (fn) => { const w = console.warn, logs = []; console.warn = (...a) => logs.push(a.map((x) => String((x && x.message) || x)).join(' ')); try { return { r: await fn(), logs } } finally { console.warn = w } }

  // 1. 单看时框里 A → B（带状态）：「在浏览器里打开」开 B；换屏、换设计、回画布都回到正在看的那屏
  {
    const had = Object.getOwnPropertyDescriptor(globalThis, 'location')
    try {
      Object.defineProperty(globalThis, 'location', { configurable: true, writable: true, value: new URL('https://dsh.example') })
      const remote = { sid: 'sess-1', root: '/design/A' }, tk = 'file|/design/A'
      const A = 'http://127.0.0.1:41001/a.html', B = 'http://127.0.0.1:41001/b.html?state=paid#receipt'
      const idA = JSON.stringify(['file:d1', tk, '', 'a.html', A]), idC = JSON.stringify(['file:d1', tk, '', 'c.html', 'http://127.0.0.1:41001/c.html'])
      const idOther = JSON.stringify(['file:d2', 'file|/design/B', '', 'a.html', A])
      const tracked = { id: idA, href: B }
      const openUrl = (href, tr, id) => new URL(T.remoteOpenUrl(T.frameOpenHref(href, tr, id), remote, { targetKey: tk }), 'https://dsh.example')
      const open = (href, tr, id) => openUrl(href, tr, id).searchParams
      const navUrl = openUrl(A, tracked, idA)
      const nav = navUrl.searchParams
      const swapped = open('http://127.0.0.1:41001/c.html', tracked, idC)
      const design = open(A, tracked, idOther)
      const grid = open(A, tracked, '')
      check('signoff-43 #1 单看时框里 A → B（带状态和锚点）：「在浏览器里打开」开 B、状态和 #receipt；换屏、换设计、不是单看（画布）都回到正在看的那屏',
        nav.get('key') === 'b.html' && nav.get('state') === 'paid' && nav.get('targetKey') === tk && navUrl.hash === '#receipt' &&
        swapped.get('key') === 'c.html' && !swapped.has('state') && design.get('key') === 'a.html' && grid.get('key') === 'a.html' &&
        T.frameOpenHref(A, null, idA) === A && T.frameOpenHref(A, { id: idA, href: '' }, idA) === A,
        JSON.stringify({ nav: navUrl.href, swapped: String(swapped), design: String(design), grid: String(grid) }))
    } finally {
      if (had) Object.defineProperty(globalThis, 'location', had)
      else delete globalThis.location
    }
    check('signoff-43 #1 接线：单看那屏把 singleId 交给 Screen（onActiveHref 只在单看那屏上），换屏 / 换设计 / 回画布清掉；PageMenu、手机按钮、命令面板都用同一个 openUrl',
      src.includes("const singleOne = demo || canvas || inSide || (ver && cmp) || implSc ? null : singleOf()") &&
      src.includes("const singleId = singleOne ? JSON.stringify([site, targetKey, ver ? `${ver.n}:${ver.at || ''}` : '', singleOne.key, singleOne.url]) : ''") &&
      src.includes('useEffect(() => { setFrameHref(null) }, [singleId])') &&
      src.includes('const one = singleOne || singleOf()') && src.includes('renderScreen(one, z, fill, flipR.current.dir, singleId)') &&
      /onActiveHref: track \? \(href\) => \{\s*setFrameHref\(\(o\) => \(o && o\.id === track && o\.href === href \? o : \{ id: track, href \}\)\)/.test(src) &&
      (src.match(/renderScreen\(sc, z, false\)/g) || []).length === 2 &&
      src.indexOf('const openUrl = url ? remoteOpenUrl(activeHref, remote') < src.indexOf("ext: openUrl,") && src.includes('a.href = openUrl'))
  }

  // 2. 手机「查全部」：背后一批只挂 1 屏，2 屏不能同时量（会抢同一个位置，两屏轮流被撤）
  {
    const pages = ['a.html', 'b.html'].map((key) => ({ key, url: 'http://127.0.0.1:41001/' + key, label: key }))
    const runAll = async (liveMax) => {
      const e = mkEnv({ liveMax })
      const ex = T.makeExporter({ ...e.ctx, shown: pages, every: pages, canvas: false, focus: 'a.html', sel: '' })
      const cks = []
      const ck = T.makeCheck({ sid: '', fileTarget: false, kind: 'app', kindOf: () => 'app', url: pages[0].url, st: { label: 'A' }, stRef: { current: {} }, canvas: false, shown: pages, focus: 'a.html',
        ik: (sc) => sc.key, labelOf: (sc) => sc.label, apis: e.ctx.apis, apiOf: e.apiOf, ck: null, setCk: (v) => cks.push(v), ckGen: { current: 0 }, ckOpen: { current: false },
        setCkCount: () => {}, setReveal: () => {}, setSel: () => {}, onOpen: () => {}, insert: () => {}, say: () => {}, t: (k) => k,
        withFrames: ex.withFrames, load: async () => pages, count: pages.length, liveMax })
      const out = await ck.runCheck(true)
      return { e, out, final: cks.at(-1) }
    }
    phone(true)
    let mob
    try { mob = await runAll(T.MOBILE_LIVE_MAX) } finally { phone(false) }
    check('signoff-43 #2 手机「查全部」2 屏：背后一批 1 屏、一屏一屏量，2 屏都量到（0 失败）',
      mob.final?.coverage?.ok === 2 && mob.final.coverage.fail === 0 && mob.out.every((r) => !r.error) &&
      mob.e.backs[0]?.batchSize === 1 && JSON.stringify(mob.e.mounts.map((m) => m.key)) === '["a.html","b.html"]' && mob.e.backs.at(-1) === null,
      JSON.stringify({ cov: mob.final?.coverage, out: mob.out.map((r) => r.error || 'ok'), mounts: mob.e.mounts.map((m) => m.key), backs: mob.e.backs }))
    // 电脑上照旧一批几屏一起量（批大小 2：两屏一起挂、一起量）
    const desk = await runAll(2)
    check('signoff-43 #2 电脑「查全部」：一批几屏照旧一起挂、一起量，都量到',
      desk.final?.coverage?.ok === 2 && desk.final.coverage.fail === 0 && desk.e.backs[0]?.batchSize === 2 && desk.e.mounts.length === 2,
      JSON.stringify({ cov: desk.final?.coverage, backs: desk.e.backs }))
    // withFrames 把一批几屏交给回调：背后挂是那一批的数，都挂着（直接用画布上的）是 liveMax
    const e2 = mkEnv({ liveMax: 2 })
    phone(true)
    let backBatch, liveBatch
    try {
      const ex = T.makeExporter({ ...e2.ctx, shown: pages, every: pages, canvas: false, focus: 'a.html', sel: '' })
      backBatch = await ex.withFrames((map, batch) => [batch, map.batchSize], pages, pages, true)
      const e3 = mkEnv({ liveMax: 2, live: pages })
      liveBatch = await T.makeExporter({ ...e3.ctx, shown: pages, every: pages, canvas: true, focus: 'a.html', sel: '' }).withFrames((map, batch) => batch)
    } finally { phone(false) }
    check('signoff-43 #2 withFrames 把一批几屏交给回调（手机背后 1、都挂着时 liveMax）；查全部按它切，所有调用方都不多于这一批',
      JSON.stringify(backBatch) === '[1,1]' && liveBatch === 2 &&
      src.includes('const step = Math.max(1, Math.min(liveCap, Number(batch) || liveCap))') && src.includes('out.push(...await measure(pages.slice(at, at + step), true, map))') &&
      src.includes('try { return await fn({ get, batchSize }, batchSize) } finally { setBackFrames(null) }'),
      JSON.stringify({ backBatch, liveBatch }))
  }

  // 3. 手机多尺寸 3 个尺寸（前台只挂 2 个，第 3 个睡着）：导出、预检都在背后按它自己的尺寸挂上，3 个都量到、截到，没有 not loaded
  {
    const base = { key: 'a.html', url: 'http://127.0.0.1:41001/a.html', label: 'A' }
    const devs = [[390, 844, 'app'], [820, 1180, 'tablet'], [1440, 900, 'web']].map(([w, h, kind]) => {
      const id = w + 'x' + h, key = 'a.html@' + id
      return { ...base, key, baseKey: 'a.html', id: key, device: id, kind, size: [w, h], label: kind + ' ' + w }
    })
    const mk = () => {
      const e = mkEnv({ liveMax: T.MOBILE_LIVE_MAX, live: devs.slice(0, T.MOBILE_LIVE_MAX) })
      const main = T.makeExporter({ ...e.ctx, shown: [base], every: [base], canvas: true, focus: 'a.html', sel: 'a.html' })
      const live = (sc) => e.apis.has(sc.key)
      // 和 PreviewTab 的 deviceExporter 一样：每个尺寸一个导出器，有外面那次背后挂的 map 就从它取
      const devEx = (sc, frames) => T.makeExporter({ ...e.ctx, collectResult: true, kind: sc.kind, size: sc.size, canvas: true, focus: base.key, sel: base.key, frames,
        shown: [{ ...base, device: sc.device }], every: [{ ...base, device: sc.device }], loadHidden: null, ik: () => sc.key, apiOf: (_page, map) => e.apiOf(sc, map || frames || undefined), suffix: '-' + sc.device })
      return { e, main, live, devEx }
    }
    phone(true)
    let pre, exp, old
    try {
      const a = mk()
      pre = await quiet(() => T.viaDevices(devs, a.live, a.main.withFrames, (map) => T.measureDevices(devs, (sc) => a.e.apiOf(sc, map || undefined), null)))
      pre.e = a.e
      const b = mk()
      exp = await quiet(() => T.viaDevices(devs, b.live, b.main.withFrames, async (frames) => {
        const out = []
        for (const sc of devs) out.push(await b.devEx(sc, frames).exportShots('pdf', base.key, { fit: '', scope: 'all', pick: [], keys: null, states: false }))
        return out
      }))
      exp.e = b.e
      // 修之前：直接问睡着的那个尺寸要接口
      const c = mk()
      old = await quiet(() => T.measureDevices(devs, (sc) => c.e.apiOf(sc), null))
    } finally { phone(false) }
    const sleeper = devs[2]
    check('signoff-43 #3 手机多尺寸预检：第 3 个尺寸睡着也在背后按它的尺寸挂上量到（3/3，没有 not loaded）；挂着的 2 个照用前台的',
      pre.r.length === 3 && pre.r.every((m) => !m.failed) && !pre.logs.some((l) => /not loaded/.test(l)) &&
      JSON.stringify(pre.e.mounts) === JSON.stringify([{ key: sleeper.key, size: sleeper.size }]) && pre.e.backs[0]?.batchSize === 1 && pre.e.backs[0]?.perPage === true && pre.e.backs.at(-1) === null &&
      JSON.stringify(pre.e.calls) === JSON.stringify(['measure:a.html@390x844:live', 'measure:a.html@820x1180:live', 'measure:a.html@1440x900:ghost']),
      JSON.stringify({ r: pre.r, logs: pre.logs, mounts: pre.e.mounts, calls: pre.e.calls }))
    check('signoff-43 #3 手机多尺寸导出：3 个尺寸都截到（睡着的在背后挂，导出器里不再另排一次背后挂、不死锁），没有 not loaded',
      exp.r.length === 3 && JSON.stringify(exp.e.calls) === JSON.stringify(['capture:a.html@390x844:live', 'capture:a.html@820x1180:live', 'capture:a.html@1440x900:ghost']) &&
      !exp.logs.some((l) => /not loaded/.test(l)) && exp.e.backs.filter(Boolean).every((b) => b.n === 1 && b.batchSize === 1) && exp.e.backs.at(-1) === null,
      JSON.stringify({ calls: exp.e.calls, logs: exp.logs, backs: exp.e.backs }))
    check('signoff-43 #3 修之前的走法（直接问睡着的尺寸）确实 not loaded：测试能抓到这个回归',
      old.r.filter((m) => m.failed).length === 1 && old.logs.some((l) => /not loaded/.test(l)))
    // 都挂着：不在背后挂，map 给 null（用前台的）
    let allLive = null
    const e4 = mkEnv({ liveMax: 24, live: devs })
    await T.viaDevices(devs, (sc) => e4.apis.has(sc.key), T.makeExporter({ ...e4.ctx, shown: [base], every: [base], canvas: true, focus: 'a.html', sel: 'a.html' }).withFrames, (map) => { allLive = map; return null })
    check('signoff-43 #3 多尺寸都挂着（电脑上）：照旧直接用前台的，不在背后另挂',
      allLive === null && e4.backs.length === 0 && e4.mounts.length === 0)
    check('signoff-43 #3 接线：deviceExporter 带上外面那次的 map；导出（PDF/PPT 和图片）、导出面板预检都走 deviceFrames；背后那层按尺寸自己的 size 挂',
      src.includes('function deviceExporter(sc, collectResult = false, frames = null)') && src.includes("apiOf: (_page, map) => apiOf(sc, map || frames || undefined), suffix: '-' + sc.device") &&
      src.includes('const deviceFrames = (fn) => viaDevices(operationScreens, (sc) => apis.current.has(ik(sc)), withFrames, fn)') &&
      src.includes('await deviceFrames(async (frames) => { for (const sc of operationScreens) if ((await run(sc, frames))?.path) ok++ })') &&
      src.includes('await deviceExporter(sc, false, frames).exportShots(mode, curScreen.key,') &&
      src.includes('if (inMulti) return deviceFrames((map) => measureDevices(operationScreens, (sc) => apiOf(sc, map || undefined), tok))') &&
      !src.includes('Promise.all(operationScreens.map(async sc => (await apiOf(sc)).measure()))') &&
      src.includes('const [width, height] = sc.device && Array.isArray(sc.size) ? sc.size : backFrames.perPage ?') &&
      src.includes('if (x.frames) return fn(x.frames, 1)'))
  }
  // ── issue #50：第三方宿主（如 DS Bot）CSP frame-src 拦住本机 127.0.0.1 预览帧 → 秒级识别 +「在浏览器里打开」兜底 ──
  {
    const target = 'http://127.0.0.1:57406/index.html?v=1'
    check('#50 safeExternalHref：只放行 http/https，拒 javascript:/data:/blob:/非法地址',
      T.safeExternalHref(target) === target &&
      T.safeExternalHref('https://example.com/a') === 'https://example.com/a' &&
      T.safeExternalHref('javascript:alert(1)') === '' &&
      T.safeExternalHref('data:text/html,hi') === '' &&
      T.safeExternalHref('blob:http://127.0.0.1:57406/x') === '' &&
      T.safeExternalHref('') === '' &&
      T.safeExternalHref(null) === '')
    check('#50 cspFrameBlocked：命中 Chromium 截断的纯 origin 和完整 URL，仅认 frame-src / child-src',
      T.cspFrameBlocked({ effectiveDirective: 'frame-src', blockedURI: 'http://127.0.0.1:57406', disposition: 'enforce' }, target) === true &&
      T.cspFrameBlocked({ effectiveDirective: 'frame-src', blockedURI: 'http://127.0.0.1:57406/other.html', disposition: 'enforce' }, target) === true &&
      T.cspFrameBlocked({ violatedDirective: 'child-src \'self\'', blockedURI: 'http://127.0.0.1:57406', disposition: 'enforce' }, target) === true)
    check('#50 cspFrameBlocked：忽略 report-only、default-src 与非 frame 指令、不同端口/源与非 http(s) URI',
      T.cspFrameBlocked({ effectiveDirective: 'frame-src', blockedURI: 'http://127.0.0.1:57406', disposition: 'report' }, target) === false &&
      T.cspFrameBlocked({ effectiveDirective: 'default-src', blockedURI: 'http://127.0.0.1:57406', disposition: 'enforce' }, target) === false &&
      T.cspFrameBlocked({ effectiveDirective: 'img-src', blockedURI: 'http://127.0.0.1:57406', disposition: 'enforce' }, target) === false &&
      T.cspFrameBlocked({ effectiveDirective: 'script-src', blockedURI: 'http://127.0.0.1:57406', disposition: 'enforce' }, target) === false &&
      T.cspFrameBlocked({ effectiveDirective: 'frame-src', blockedURI: 'http://127.0.0.1:57407', disposition: 'enforce' }, target) === false &&
      T.cspFrameBlocked({ effectiveDirective: 'frame-src', blockedURI: 'https://evil.example', disposition: 'enforce' }, target) === false &&
      T.cspFrameBlocked({ effectiveDirective: 'frame-src', blockedURI: 'inline', disposition: 'enforce' }, target) === false &&
      T.cspFrameBlocked({ effectiveDirective: 'frame-src', blockedURI: 'http://127.0.0.1:57406', disposition: 'enforce' }, 'javascript:void(0)') === false)
    check('#50 双语文案、CSS 与 Screen 接线完整：监听 securitypolicyviolation 早于首帧挂载，拦截后阻断 onFrameLoad 1.6s 覆盖，CSP/超时均提供浏览器打开',
      typeof T.ZH.scrFailCspT === 'string' && typeof T.ZH.scrFailCsp === 'string' && T.ZH.scrFailCsp.includes('{file}') &&
      typeof T.EN.scrFailCspT === 'string' && typeof T.EN.scrFailCsp === 'string' && T.EN.scrFailCsp.includes('{file}') &&
      src.includes("document.addEventListener('securitypolicyviolation', onCsp)") &&
      src.includes('!L.blocked.has(id) && !L.readied.has(id)') &&
      src.includes("fail.err === 'csp' && openHref") &&
      src.includes("fail.err === 'timeout' && openHref") &&
      src.includes('.ddp .ddp-fail .dd-bt{') && /\.ddp \.ddp-fail \.dd-bt\{[^}]*text-decoration:none/.test(src))

    // Screen 行为级闭环：拦截 → 出错卡（含外链和重试）→ 1.6s onLoad 不覆盖 → 无关 iframe 不误伤 → 重试清错卡 → 迟到 ready 恢复 → 已有帧重载被拦截保旧画面
    const docListeners = new Map()
    const winListeners = new Map()
    const origDoc = globalThis.document
    const origAddWin = globalThis.window.addEventListener
    const origRmWin = globalThis.window.removeEventListener
    const origSetT = globalThis.setTimeout
    const origClrT = globalThis.clearTimeout
    const timers = new Map()
    let tSeq = 1
    globalThis.setTimeout = (fn, ms) => { const id = tSeq++; timers.set(id, { fn, ms }); return id }
    globalThis.clearTimeout = (id) => { timers.delete(id) }
    globalThis.document = {
      addEventListener: (ev, fn) => { if (!docListeners.has(ev)) docListeners.set(ev, new Set()); docListeners.get(ev).add(fn) },
      removeEventListener: (ev, fn) => { docListeners.get(ev)?.delete(fn) },
    }
    globalThis.window.addEventListener = (ev, fn) => { if (!winListeners.has(ev)) winListeners.set(ev, new Set()); winListeners.get(ev).add(fn) }
    globalThis.window.removeEventListener = (ev, fn) => { winListeners.get(ev)?.delete(fn) }
    const emitDoc = (ev, payload) => { for (const fn of [...(docListeners.get(ev) || [])]) fn(payload) }
    const emitWin = (ev, payload) => { for (const fn of [...(winListeners.get(ev) || [])]) fn(payload) }
    const runTimers = (maxMs) => {
      for (const [id, t] of [...timers]) if (t.ms <= maxMs) { timers.delete(id); t.fn() }
    }
    const walk = (n, fn) => {
      if (!n) return
      if (Array.isArray(n)) { for (const x of n) walk(x, fn); return }
      if (typeof n === 'object') { fn(n); walk(n.children, fn) }
    }
    const prevRefs = keptRefs, prevAt = keptAt, prevHook = hookRun, prevFx = fxRun
    const refs = [], states = [], fx = { deps: [], at: 0, queue: [] }, cleanups = []
    const makeFrameEl = (s) => ({ tagName: 'IFRAME', getAttribute: (k) => (k === 'src' ? s : null), hasAttribute: () => false, contentWindow: { postMessage() {} } })
    const frameEls = new Map()
    const renderScreen = (props) => {
      keptRefs = refs; keptAt = 0
      hookRun = { states, at: 0 }
      fxRun = fx; fx.at = 0; fx.queue = []
      const tree = T.Screen(props)
      keptRefs = prevRefs; keptAt = prevAt; hookRun = prevHook; fxRun = prevFx
      walk(tree, (el) => {
        if (el.type === 'iframe' && typeof el.props.ref === 'function') {
          if (!frameEls.has(el.props.key)) frameEls.set(el.props.key, makeFrameEl(el.props.src))
          el.props.ref(frameEls.get(el.props.key))
        }
      })
      for (const fn of fx.queue) { const c = fn(); if (typeof c === 'function') cleanups.push(c) }
      return tree
    }
    try {
      const zhT = T.makeT({})
      const baseProps = { src: target, label: 'home.html', zoom: 1, reloadSeq: 0, t: zhT }
      renderScreen(baseProps)
      runTimers(0) // 触发首帧 load(null)
      let tree = renderScreen(baseProps)
      const firstIframes = []
      walk(tree, (el) => { if (el.type === 'iframe') firstIframes.push(el) })
      // 1) 无关的另一张 IFRAME target 不得误伤当前帧
      emitDoc('securitypolicyviolation', { effectiveDirective: 'frame-src', blockedURI: 'http://127.0.0.1:57406', disposition: 'enforce', target: makeFrameEl(target) })
      tree = renderScreen(baseProps)
      let failCard = null
      walk(tree, (el) => { if (el.props?.className === 'ddp-fail') failCard = el })
      check('#50 行为：无关 IFRAME target 的 CSP 事件不会误标当前加载帧', firstIframes.length === 1 && !failCard)

      // 2) 真实 Chromium 样式（target 为 document，blockedURI 为纯 origin）命中当前已挂载帧 → 秒出 CSP 错卡
      emitDoc('securitypolicyviolation', { effectiveDirective: 'frame-src', blockedURI: 'http://127.0.0.1:57406', disposition: 'enforce', target: globalThis.document })
      tree = renderScreen(baseProps)
      let linkEl = null, retryBtn = null
      failCard = null
      walk(tree, (el) => {
        if (el.props?.className === 'ddp-fail') failCard = el
        if (el.type === 'a' && el.props?.className === 'dd-bt') linkEl = el
        if (el.type === 'button' && el.props?.className === 'lk') retryBtn = el
      })
      // 模拟紧接着触发的 onLoad，等 1.6s 兜底也不得覆盖错卡
      firstIframes[0].props.onLoad()
      runTimers(2000)
      tree = renderScreen(baseProps)
      let failAfterLoad = null
      walk(tree, (el) => { if (el.props?.className === 'ddp-fail') failAfterLoad = el })
      check('#50 行为：命中 CSP 后秒出「当前客户端拦住了预览」与「在浏览器里打开」链接，且 1.6s onLoad 兜底不会把错卡覆盖成空白页',
        !!failCard && !!failAfterLoad && linkEl?.props?.href === target && linkEl?.props?.target === '_blank' && !!retryBtn)

      // 3) 点「重试」清掉错卡并挂起新帧，若新帧发出真实 ready 则正常 swap 显示
      retryBtn.props.onClick()
      tree = renderScreen(baseProps)
      let failAfterRetry = null
      const retryIframes = []
      walk(tree, (el) => {
        if (el.props?.className === 'ddp-fail') failAfterRetry = el
        if (el.type === 'iframe') retryIframes.push(el)
      })
      const secondEl = frameEls.get(retryIframes[0]?.props?.key)
      emitWin('message', { origin: 'http://127.0.0.1:57406', source: secondEl?.contentWindow, data: { dshDesign: 1, type: 'ready' } })
      tree = renderScreen(baseProps)
      let curIframe = null
      walk(tree, (el) => { if (el.type === 'iframe' && /\bcur\b/.test(el.props?.className || '')) curIframe = el })
      check('#50 行为：点重试清错卡并挂新帧，新帧发 ready 后正常进入 cur 显示', !failAfterRetry && retryIframes.length === 1 && !!curIframe)

      // 4) 已有正常画面（cur > 0）后触发重载，新帧遇 CSP 拦截 → 保住原画面不白屏，且移除失败新帧
      const reloadProps = { ...baseProps, reloadSeq: 1 }
      renderScreen(reloadProps)
      runTimers(450) // 400ms snapshot 兜底发起 load(null, true)
      tree = renderScreen(reloadProps)
      const framesDuringReload = []
      walk(tree, (el) => { if (el.type === 'iframe') framesDuringReload.push(el) })
      const newest = framesDuringReload.at(-1)
      emitDoc('securitypolicyviolation', { effectiveDirective: 'frame-src', blockedURI: 'http://127.0.0.1:57406', disposition: 'enforce', target: globalThis.document })
      newest?.props?.onLoad?.()
      runTimers(2000)
      tree = renderScreen(reloadProps)
      const framesAfterReloadCsp = []
      walk(tree, (el) => { if (el.type === 'iframe') framesAfterReloadCsp.push(el) })
      check('#50 行为：已有正常帧后台重载遇 CSP 拦截，保住原 cur 帧且 1.6s onLoad 不把空白新帧换上来',
        framesDuringReload.length === 2 && framesAfterReloadCsp.length === 1 && framesAfterReloadCsp[0].props.key === curIframe.props.key && /\bcur\b/.test(framesAfterReloadCsp[0].props.className))
    } finally {
      for (const c of cleanups) try { c() } catch {}
      globalThis.document = origDoc
      globalThis.window.addEventListener = origAddWin
      globalThis.window.removeEventListener = origRmWin
      globalThis.setTimeout = origSetT
      globalThis.clearTimeout = origClrT
    }
  }
}

{
  // #53：DSH 部署在反代子路径下时，客户端 API 前缀应按 document.baseURI 推导
  const loadWithBase = (baseURI, hasDoc = true) => {
    const origDoc = Object.getOwnPropertyDescriptor(globalThis, 'document')
    const origLoader = globalThis.window.__ModuleLoader__
    let loaded = null
    try {
      if (hasDoc) Object.defineProperty(globalThis, 'document', { configurable: true, writable: true, value: { baseURI, addEventListener() {} } })
      else delete globalThis.document
      globalThis.window.__ModuleLoader__ = { load: ({ factory }) => { loaded = factory((name) => (name === 'react' ? react : null)) } }
      new Function(src)()
      return loaded._test
    } finally {
      globalThis.window.__ModuleLoader__ = origLoader
      if (origDoc) Object.defineProperty(globalThis, 'document', origDoc)
      else delete globalThis.document
    }
  }
  const origFetch = Object.getOwnPropertyDescriptor(globalThis, 'fetch')
  const origLoc = Object.getOwnPropertyDescriptor(globalThis, 'location')
  const origSetT = globalThis.setTimeout
  const origClrT = globalThis.clearTimeout
  const probeApi = async (T, locHref) => {
    const urls = []
    Object.defineProperty(globalThis, 'fetch', {
      configurable: true,
      writable: true,
      value: async (u) => {
        urls.push(String(u))
        return { ok: true, status: 200, text: async () => JSON.stringify({ enabled: false }), json: async () => ({ enabled: false }) }
      },
    })
    Object.defineProperty(globalThis, 'location', { configurable: true, writable: true, value: new URL(locHref || 'http://nas.test:5666/') })
    globalThis.setTimeout = () => 1
    globalThis.clearTimeout = () => {}
    try {
      const p = T.poller('subpath-probe')
      p.refs = 1
      p.start()
      await T.toggleStore('subpath-probe').set(false)
      p.refs = 0
      p.stop()
      const wt = T.WorkThumbs({ w: { id: 'w1', exists: true, thumb: 't1', updated: 1, screens: 2, kind: 'web', trust: 'market', from: { id: 'tpl1', rev: 'r1' } } })
      const artTree = T.SingleThumb({ kind: 'web', src: '' })
      const artSrc = artTree?.children?.[0]?.props?.src || ''
      const openHref = T.remoteOpenUrl('http://127.0.0.1:41001/index.html', { sid: 's1', root: '/r' })
      const faceCss = T.sysFaceCss({ family: 'Inter', id: 'inter', weights: [400, 700] })
      return { urls, workSrc: wt.props.srcs[0], fallbackSrc: wt.props.fallback, artSrc, openHref, faceCss }
    } finally {
      globalThis.setTimeout = origSetT
      globalThis.clearTimeout = origClrT
      if (origFetch) Object.defineProperty(globalThis, 'fetch', origFetch)
      else delete globalThis.fetch
      if (origLoc) Object.defineProperty(globalThis, 'location', origLoc)
      else delete globalThis.location
    }
  }
  const cases = [
    ['反代子路径', 'http://nas.test:5666/app/Harness/dsh/', true, '/app/Harness/dsh/dsh-design-studio/api/'],
    ['根路径', 'http://nas.test:5666/', true, '/dsh-design-studio/api/'],
    ['index.html 结尾', 'http://nas.test:5666/app/Harness/dsh/index.html', true, '/app/Harness/dsh/dsh-design-studio/api/'],
    ['双斜杠开头合并为单斜杠', 'http://nas.test:5666//evil.com/dsh/', true, '/evil.com/dsh/dsh-design-studio/api/'],
    ['没有 document', '', false, '/dsh-design-studio/api/'],
    ['about:blank', 'about:blank', true, '/dsh-design-studio/api/'],
    ['桌面版 dsh-app://app/', 'dsh-app://app/', true, '/dsh-design-studio/api/'],
  ]
  for (const [label, baseURI, hasDoc, prefix] of cases) {
    const Tsub = loadWithBase(baseURI, hasDoc)
    const r = await probeApi(Tsub, 'http://nas.test:5666/app/Harness/dsh/')
    const stateUrl = r.urls.find((u) => u.includes('state?')) || ''
    const toggleUrl = r.urls.find((u) => u.endsWith('toggle')) || ''
    const ok = stateUrl.startsWith(prefix + 'state?') &&
      toggleUrl === prefix + 'toggle' &&
      r.workSrc === prefix + 'workthumb?id=w1&v=t1.1' &&
      r.fallbackSrc === prefix + 'mthumb?id=tpl1&r=r1' &&
      r.artSrc === prefix + 'art?f=kind-web.webp' &&
      r.openHref.startsWith(prefix + 'bundle?') &&
      r.faceCss.includes(`url("${prefix}fonts?id=inter")`) &&
      !r.workSrc.startsWith('//') && !/^https?:/i.test(r.workSrc)
    check(`#53 反代子路径 API 推导（${label}）`, ok, JSON.stringify({ prefix, stateUrl, toggleUrl, workSrc: r.workSrc, fallbackSrc: r.fallbackSrc, artSrc: r.artSrc, openHref: r.openHref }))
  }
}

// ── #55 浮窗右下角缩放手柄不被 .ddp 内部层叠盖住；全屏舞台打开时仍盖住全部 ──
{
  const S = mod._test.STYLE
  check('#55 根容器样式：.ddp 默认建立层叠上下文，全屏舞台打开时解除隔离，拖着文件时整块提上来',
    /\.ddp\{position:relative;outline:none;isolation:isolate\}/.test(S) &&
    /\.ddp:has\(\.ddp-mkd \.stage\.fit\.full\)\{isolation:auto\}/.test(S) && S.includes('.ddp[data-filedrag]{z-index:1}'))
  let closed
  const browser = createBrowser({
    launch: (...args) => {
      const child = spawn(...args)
      closed = once(child, 'close')
      return child
    },
  })
  if (!browser.available()) {
    console.log('↷ #55 真实浏览器层叠断言：未安装 Chromium 系浏览器，跳过')
  } else {
    const server = createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      res.end('<!doctype html><html><head><meta charset="utf-8"><style id="client"></style><style>html,body{margin:0;width:100%;height:100%;overflow:hidden}</style></head><body></body></html>')
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    try {
      const url = 'http://127.0.0.1:' + server.address().port
      await browser.withPage({ url, w: 960, h: 640 }, async (page) => {
        await page.eval(`document.getElementById('client').textContent = ${JSON.stringify(S)}`)
        const hit = await page.eval(`(() => {
          const probeFloat = (inner, opts = {}) => {
            document.body.innerHTML = ''
            const fl = document.createElement('div')
            fl.setAttribute('data-dockkit-float', '')
            fl.style.cssText = 'position:fixed;left:180px;top:60px;width:420px;height:360px;display:flex;flex-direction:column;z-index:100'
            const hd = document.createElement('div')
            hd.style.cssText = 'height:32px;flex:none'
            const body = document.createElement('div')
            body.style.cssText = 'flex:1;min-height:0;position:relative;overflow:hidden'
            body.innerHTML = '<div class="ddp">' + inner + '</div>'
            const handle = document.createElement('div')
            handle.setAttribute('data-dockkit-float-resize', '')
            handle.id = 'resize-handle'
            handle.style.cssText = 'position:absolute;right:0;bottom:0;width:20px;height:20px'
            fl.append(hd, body, handle)
            document.body.appendChild(fl)
            if (opts.placeFull) {
              const st = fl.querySelector('.stage.fit.full'), pane = fl.querySelector('.ddp')
              const a = st.getBoundingClientRect(), p = pane.getBoundingClientRect()
              if (Math.abs(a.left - p.left) + Math.abs(a.top - p.top) + Math.abs(a.width - p.width) + Math.abs(a.height - p.height) >= 2) {
                st.style.left = (p.left - a.left) + 'px'
                st.style.top = (p.top - a.top) + 'px'
                st.style.width = p.width + 'px'
                st.style.height = p.height + 'px'
              }
            }
            const r = handle.getBoundingClientRect()
            const el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
            return el?.id || el?.className || ''
          }
          const probeDocked = (inner) => {
            document.body.innerHTML = ''
            const side = document.createElement('div')
            side.style.cssText = 'position:fixed;right:0;top:40px;bottom:0;width:420px;display:flex;flex-direction:column'
            const pane = document.createElement('div')
            pane.style.cssText = 'flex:1;min-height:0;position:relative'
            pane.innerHTML = '<div class="ddp">' + inner + '</div>'
            const sash = document.createElement('div')
            sash.id = 'sidebar-sash'
            sash.style.cssText = 'position:absolute;left:0;top:0;bottom:0;width:8px'
            side.append(pane, sash)
            document.body.appendChild(side)
            const r = sash.getBoundingClientRect()
            const el = document.elementFromPoint(r.left + 4, r.top + 120)
            return el?.id || el?.className || ''
          }
          const home = '<header class="ddp-top dd-bar dd-top solid"></header><main class="ddp-home"><div class="ddp-pages"><div class="ddp-page current"><div class="ddp-homebd"></div></div></div></main>'
          const sub = '<header class="ddp-top dd-bar dd-top solid"></header><main class="ddp-home"><div class="ddp-pages"><div class="ddp-page current"><div class="ddp-library-page"><div class="ddp-qview"><div class="ddp-qbox"><div class="ddp-mkd dr"></div></div></div></div></div></div></main>'
          const full = '<header class="ddp-top dd-bar dd-top solid"></header><main class="ddp-home"><div class="ddp-pages"><div class="ddp-page current"><div class="ddp-library-page"><div class="ddp-qview"><div class="ddp-qbox"><div class="ddp-mkd dr"><div class="dr-stage"><div class="stage fit full" id="full-stage"></div></div></div></div></div></div></div></div></main>'
          return {
            home: probeFloat(home),
            homeTour: probeFloat(home + '<div class="dd-tour"><div class="tour-dim"></div></div>'),
            homeNewpaper: probeFloat(home + '<div class="ddp-newsheet ddp-newpaper"><div class="np-pg"></div></div>'),
            sub: probeFloat(sub),
            canvas: probeFloat('<header class="ddp-top dd-bar dd-top glass"></header><div class="ddp-stage"><div class="ddp-canvas"></div><div class="ddp-zoom"></div><div class="ddp-isl dd-isl"></div><div class="ddp-menu ddp-stmenu" style="left:200px;top:160px;height:200px"></div></div>'),
            canvasWait: probeFloat('<header class="ddp-top dd-bar dd-top glass"></header><div class="ddp-stage bz"><div class="ddp-wait"></div></div>'),
            canvasLightbox: probeFloat('<header class="ddp-top dd-bar dd-top glass"></header><div class="ddp-stage"></div><div class="ddp-ishot"></div>'),
            full: probeFloat(full),
            fullPlaced: probeFloat(full, { placeFull: true }),
            // 同一个面板反复开关全屏：关掉后手柄要回来；旁边另一个面板开着全屏也不连累这个
            toggled: (() => {
              probeFloat(full)
              const fl = document.querySelector('[data-dockkit-float]'), st = fl.querySelector('.stage'), handle = document.getElementById('resize-handle')
              const other = document.createElement('div')
              other.style.cssText = 'position:fixed;left:700px;top:60px;width:200px;height:200px;transform:translateZ(0)'
              other.innerHTML = '<div class="ddp">' + full + '</div>'
              document.body.appendChild(other)
              const at = () => { const r = handle.getBoundingClientRect(); const el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return el?.id || el?.className || '' }
              const seen = [at()]
              st.classList.remove('full'); seen.push(at())
              st.classList.add('full'); seen.push(at())
              st.classList.remove('full'); seen.push(at())
              return seen.join()
            })(),
            dockedHome: probeDocked(home),
            dockedFull: probeDocked(full),
          }
        })()`)
        check('#55 Chromium 浮窗：首页 / 弹层 / 子页 / 画布 / 等待态右下角均命中缩放手柄',
          ['home', 'homeTour', 'homeNewpaper', 'sub', 'canvas', 'canvasWait', 'canvasLightbox'].every((k) => hit[k] === 'resize-handle'),
          JSON.stringify(hit))
        // 拖文件：直接进到手柄那一角也归设计台；松手、拖别的东西、0.9 秒没动静、卸载后手柄都要回来
        const drag = await page.eval(`(async () => {
          const trackFileDrag = ${mod._test.trackFileDrag.toString()}
          const run = async (inner) => {
            document.body.innerHTML = '<div data-dockkit-float style="position:fixed;left:180px;top:60px;width:420px;height:360px;display:flex;flex-direction:column"><div style="flex:1;min-height:0;position:relative"><div class="ddp">' + inner + '</div></div><div id="resize-handle" data-dockkit-float-resize style="position:absolute;right:0;bottom:0;width:20px;height:20px"></div></div>'
            const pane = document.querySelector('.ddp'), handle = document.getElementById('resize-handle')
            const at = () => { const r = handle.getBoundingClientRect(); const el = document.elementFromPoint(r.left + 10, r.top + 10); return el === handle ? 'handle' : pane.contains(el) ? 'pane' : 'other' }
            const fire = (type, file = true) => { const dt = new DataTransfer(); if (file) dt.items.add(new File(['x'], 'a.png', { type: 'image/png' })); else dt.setData('text/plain', 'x'); document.elementFromPoint(590, 410).dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt })) }
            const stop = trackFileDrag(() => pane), seen = [at()]
            fire('dragenter', false); seen.push(at())
            fire('dragenter'); seen.push(at())
            fire('dragover'); fire('drop'); seen.push(at())
            fire('dragover'); seen.push(at())
            await new Promise((r) => setTimeout(r, 1100)); seen.push(at())
            fire('dragover'); stop(); seen.push(at())
            fire('dragenter'); seen.push(at())
            return seen.join()
          }
          // 刚碰到手柄、浏览器还没换目标就松手：这一串事件 DSH 一个都不该看到，面板收到一次 drop、文件还在
          const quick = (inner, target = 'handle', kinds = ['dragenter', 'dragover', 'dragleave', 'dragenter', 'drop']) => {
            document.body.innerHTML = '<div data-dockkit-float style="position:fixed;left:180px;top:60px;width:420px;height:360px"><div class="ddp">' + inner + '</div><div id="resize-handle" data-dockkit-float-resize style="position:absolute;right:0;bottom:0;width:20px;height:20px"></div></div><div data-dockkit-float style="position:fixed;left:700px;top:60px;width:100px;height:100px"><div id="other" data-dockkit-float-resize style="width:20px;height:20px"></div></div>'
            const pane = document.querySelector('.ddp'), host = [], got = []
            const see = (e) => host.push(e.type)
            for (const k of ['dragenter', 'dragover', 'dragleave', 'drop']) document.addEventListener(k, see)
            pane.addEventListener('drop', (e) => { e.preventDefault(); e.stopPropagation(); got.push([...e.dataTransfer.files].map((f) => f.name).join()) })
            const stop = trackFileDrag(() => pane)
            const dt = new DataTransfer(); dt.items.add(new File(['x'], 'a.png', { type: 'image/png' }))
            const to = document.getElementById(target === 'handle' ? 'resize-handle' : 'other')
            for (const k of kinds) to.dispatchEvent(new DragEvent(k, { bubbles: true, cancelable: true, dataTransfer: dt, clientX: 590, clientY: 410 }))
            stop()
            for (const k of ['dragenter', 'dragover', 'dragleave', 'drop']) document.removeEventListener(k, see)
            return 'DSH:' + host.length + ' 面板:' + got.join()
          }
          const home = '<main class="ddp-home"><div class="ddp-pages"></div></main>'
          return { quick: quick(home), quickOther: quick(home, 'other'), dropOnly: quick(home, 'handle', ['drop']), home: await run('<main class="ddp-home"><div class="ddp-pages"></div></main>'), canvas: await run('<div class="ddp-stage"><div class="ddp-canvas"></div></div>') }
        })()`)
        check('#55 Chromium 浮窗：拖着文件时右下角也归设计台（首页、画布），松手 / 拖文字 / 没动静 / 卸载后手柄回来',
          [drag.home, drag.canvas].every((v) => v === 'handle,handle,pane,handle,pane,handle,handle,handle'), JSON.stringify(drag))
        check('#55 Chromium 浮窗：文件刚碰到手柄就松手也归设计台，DSH 看不到；别的浮窗的手柄不管',
          drag.quick === 'DSH:0 面板:a.png' && drag.quickOther === 'DSH:5 面板:' && drag.dropOnly === 'DSH:0 面板:a.png', JSON.stringify(drag))
        check('#55 Chromium 浮窗：反复开关全屏、旁边另有面板全屏，手柄都跟着自己的面板走',
          hit.toggled === 'full-stage,resize-handle,full-stage,resize-handle', JSON.stringify(hit))
        check('#55 Chromium 浮窗：全屏舞台打开时盖住手柄（含按面板补齐定位），侧栏停靠正常',
          hit.full === 'full-stage' && hit.fullPlaced === 'full-stage' && hit.dockedHome === 'sidebar-sash' && hit.dockedFull === 'full-stage',
          JSON.stringify(hit))
      })
    } finally {
      browser.destroy()
      server.close()
      if (closed) await closed
    }
  }
}

// ── 改现有项目入口：工作区探测、首页 / ＋菜单、面板预填全选、多项目仓库、后端渲染、三语文案 ──
{
  const T = mod._test
  const tZ = T.makeT({}), tE = T.makeT({ locale: { bind: () => (k) => T.EN[k] } }), tR = T.makeT({ locale: { bind: () => (k) => T.RU[k] } })

  // 1. 三语文案与既有文案守门
  const keys = ['homeEditProj', 'editThisProj', 'projAppsPick', 'projServerText', 'projInserted', 'openProjNone']
  check('改现有项目三语文案齐全，中文精确匹配，insertedSend 原样未动',
    keys.every((k) => [T.ZH, T.EN, T.RU].every((d) => typeof d[k] === 'string' && d[k].length > 0)) &&
    T.ZH.homeEditProj === '改现有项目…' &&
    T.ZH.editThisProj === '改这个项目：{name}' &&
    T.ZH.projInserted === '已加入对话。写上想改什么，再发送' &&
    T.ZH.openProjNone === '没认出这是什么项目。先把它跑起来，再把本机地址（如 localhost:5173）贴到「打开 HTML…」里' &&
    T.ZH.projServerText === '〔改现有项目〕我要直接修改已有项目的界面：\n- 项目：{dir}\n- 框架：{fw}（页面由后端渲染）\n先加载 ui-design 技能，照 references/existing-project.md 来：按项目自己的方式启动，再调 preview_page 打开本机地址；启动不了就先告诉我缺什么。' &&
    T.ZH.insertedSend === '已加入对话，发出去就行' &&
    T.EN.insertedSend === 'Added to chat. Just send it' &&
    T.RU.insertedSend === 'Добавлено в чат. Просто отправьте' &&
    [T.ZH, T.EN, T.RU].every((d) => d.openProjNone.includes('localhost:5173') && d.editThisProj.includes('{name}') && d.projServerText.includes('{dir}') && d.projServerText.includes('{fw}')),
    JSON.stringify(keys.map((k) => [k, T.ZH[k], T.EN[k], T.RU[k]])))

  // 2. 纯函数：工作区项目判定、apps 归一化、跨平台路径拼接
  {
    let now = 0
    const book = T.loginBook(() => now), all = ['/a', '/b', '/c'], J = (x) => x.join()
    for (const k of all) book.gate(k)
    const first = J(book.inside('/a', all)) // 在 /a 登录进去（整页跳转）：/b /c 重新载
    book.gate('/b') // 旧的那一页临走又报了一次
    now = 3000
    const back = J(book.inside('/b', all)) + J(book.inside('/c', all)) + J(book.loggedIn('/c', all)), idle = J(book.inside('/a', all))
    now = 60000
    book.gate('/a') // 退出了、再登录
    const again = J(book.inside('/a', all))
    now = 120000
    book.gate('/b')
    const spa = J(book.loggedIn('/b', all)), dup = J(book.inside('/b', all))
    now = 180000
    book.gate('/a'); book.clear()
    check('在一屏登录进去：别的屏重新载一遍，跟着进去的不反过来再带一轮；没停在登录页的不算', first === '/b,/c' && back === '' && idle === '' && again === '/b,/c' && spa === '/a,/c' && dup === '' && J(book.inside('/a', all)) === '', JSON.stringify([first, back, idle, again, spa, dup]))
  }
  check('wsProjectOf / projAppsOf / joinProjectDir：识别前端、后端渲染与多项目仓库，忽略纯静态与非项目',
    T.wsProjectOf({ dir: '/p/shop', project: { name: 'shop', framework: 'react', label: 'React + Vite' } })?.name === 'shop' &&
    T.wsProjectOf({ dir: '/p/my-app', project: { framework: 'vue' } })?.name === 'my-app' &&
    T.wsProjectOf({ dir: '/p/spring', project: { name: 'spring-web', framework: '', server: 'Spring Boot + Thymeleaf' } })?.name === 'spring-web' &&
    T.wsProjectOf({ dir: '/p/mono', project: { name: 'mono', framework: '', apps: [{ dir: 'apps/web', name: 'web', label: 'React' }] } })?.name === 'mono' &&
    T.wsProjectOf({ dir: '/p/site', project: { name: 'site', framework: '', site: true } }) === null &&
    T.wsProjectOf({ dir: '/p/lib', project: { name: 'lib', framework: '', pkg: true } }) === null &&
    T.projAppsOf({}).length === 0 &&
    T.projAppsOf({ apps: [{ dir: 'apps/admin', label: 'Vue 3' }, { dir: '' }] }).map((a) => `${a.name}:${a.label}:${a.dir}`).join() === 'admin:Vue 3:apps/admin' &&
    T.joinProjectDir('/Users/me/mono', 'apps/admin') === '/Users/me/mono/apps/admin' &&
    T.joinProjectDir('/Users/me/mono/', './apps/admin') === '/Users/me/mono/apps/admin' &&
    T.joinProjectDir('C:\\work\\mono\\', 'apps/admin') === 'C:\\work\\mono\\apps\\admin' &&
    T.joinProjectDir('/Users/me/mono', '/abs/app') === '/abs/app')

  // 3. HomeWorks 空首页与有最近设计首页的入口形态 + 省略号样式
  {
    const prevHw = T.hwStore.list
    const findAll = (el, ok, out = []) => { findEl(el, (x) => { if (ok(x)) out.push(x); return false }); return out }
    try {
      T.hwStore.list = []
      let projClicks = 0, wsClicks = 0
      const emptyNoWs = T.HomeWorks({ t: tZ, cur: '', onNew: () => {}, onTemplates: () => {}, onHtml: () => {}, onProject: () => projClicks++, wsProj: null, onWsProject: () => wsClicks++ })
      const btnsNo = findAll(emptyNoWs, (el) => el.type === 'button' && /\bhome-starter\b/.test(el.props?.className || ''))
      btnsNo[2]?.props.onClick()
      const longName = 'very-long-enterprise-frontend-application-workspace-name'
      const emptyWithWs = T.HomeWorks({ t: tZ, cur: '', onNew: () => {}, onTemplates: () => {}, onHtml: () => {}, onProject: () => projClicks++, wsProj: { dir: '/p/long', name: longName, data: {} }, onWsProject: () => wsClicks++ })
      const btnsYes = findAll(emptyWithWs, (el) => el.type === 'button' && /\bhome-starter\b/.test(el.props?.className || ''))
      btnsYes[0]?.props.onClick()
      // 有最近设计时保持干净：不加卡片、横幅、模板墙或 .fr-more
      T.hwStore.list = [{ id: 'w1', title: '既有设计', dir: '/d/w1', kind: 'web', screens: 2, exists: true, updated: Date.now() }]
      const withWorks = T.HomeWorks({ t: tZ, cur: '', onOpen: () => {}, onAll: () => {}, onBack: () => {}, onNew: () => {}, onTemplates: () => {}, onHtml: () => {}, onProject: () => {}, wsProj: { dir: '/p/long', name: longName, data: {} }, onWsProject: () => {} })
      check('空首页无工作区项目：「改现有项目…」排第 3、用 I.code 图标与 home-starter 样式；有工作区项目：「改这个项目：{name}」排第 1、带省略号样式且直走 onWsProject',
        btnsNo.map(text).join('|') === '从模板开始|打开 HTML…|改现有项目…' &&
        btnsNo[2].children[0].type === T.KIND_ICON.code && projClicks === 1 &&
        btnsYes.map(text).join('|') === `改这个项目：${longName}|从模板开始|打开 HTML…` &&
        btnsYes[0].children[0].type === T.KIND_ICON.code && /\bproj\b/.test(btnsYes[0].props.className) &&
        btnsYes[0].children[1].type === 'span' && wsClicks === 1 &&
        /\.ddp \.home-starter>span\{min-width:0;overflow:hidden;text-overflow:ellipsis\}/.test(T.STYLE) &&
        /\.ddp \.home-starter\.proj\{[^}]*max-width:min\(var\(--fr-w\),100%\)/.test(T.STYLE) &&
        !findEl(withWorks, (el) => /\b(fr-more|home-starter)\b/.test(el.props?.className || '')) &&
        findAll(withWorks, (el) => /\bddp-recentcard\b/.test(el.props?.className || '')).length === 1,
        JSON.stringify({ no: btnsNo.map(text), yes: btnsYes.map(text), projClicks, wsClicks }))
    } finally {
      T.hwStore.list = prevHw
    }
  }

  // 4. OpenHtmlPanel：预填并全选、多项目列表渲染与键盘 ↑↓/Home/End/Esc
  {
    const prevDoc = globalThis.document
    let focused = 0, selected = 0, closed = 0, picked = null
    const fakeInput = { focus: () => focused++, select: () => selected++ }
    const fakeBtns = [0, 1, 2].map((i) => ({ id: i, focus() { globalThis.document.activeElement = this }, getClientRects: () => [{ width: 100 }] }))
    globalThis.document = { activeElement: fakeBtns[0] }
    try {
      const box = { states: [], at: 0 }, refs = [], fx = { deps: [], at: 0, queue: [] }
      const renderPanel = (props) => {
        const prev = [keptRefs, keptAt]
        box.at = 0; hookRun = box; keptRefs = refs; keptAt = 0; fx.at = 0; fxRun = fx
        let out
        try { out = T.OpenHtmlPanel(props) } finally { hookRun = null; fxRun = null; [keptRefs, keptAt] = prev }
        return out
      }
      // 4a. 预填工作区路径并全选
      const filledTree = renderPanel({ t: tZ, sid: 's', browse: null, title: tZ('openProject'), placeholder: tZ('projPlaceholder'), initial: '/Users/me/shop', selectInitial: true, onClose: () => {} })
      const formEl = findComp(filledTree, 'AddressForm')
      const fBox = { states: [], at: 0 }, fRefs = [], fFx = { deps: [], at: 0, queue: [] }
      const prev = [keptRefs, keptAt]
      hookRun = fBox; keptRefs = fRefs; keptAt = 0; fxRun = fFx
      let formOut
      try { formOut = formEl.type(formEl.props) } finally { hookRun = null; fxRun = null; [keptRefs, keptAt] = prev }
      const inp = findEl(formOut, (el) => el.type === 'input')
      fRefs[0].current = fakeInput
      for (const fn of fFx.queue.splice(0)) fn()
      // 空路径时不全选
      const emptyTree = T.OpenHtmlPanel({ t: tZ, sid: 's', browse: null, title: tZ('openProject'), initial: '', selectInitial: false, onClose: () => {} })
      const emptyInp = findEl(emptyTree, (el) => el.type === 'input')
      check('OpenHtmlPanel：工作区为项目时预填路径并全选，非项目保持空',
        inp?.props.value === '/Users/me/shop' && focused === 1 && selected === 1 && emptyInp?.props.value === '',
        JSON.stringify({ val: inp?.props.value, focused, selected, emptyVal: emptyInp?.props.value }))

      // 4b. 多项目列表：名字 + 框架 + 相对路径、最多 12 行可滚动样式、键盘 ↑↓/Home/End、Esc 收起
      const apps = [
        { dir: 'apps/admin', name: 'admin', label: 'Vue 3' },
        { dir: 'apps/web', name: 'web', label: 'React + Vite' },
        { dir: 'apps/docs', name: 'docs', label: 'Next.js' },
      ]
      const listTree = T.OpenHtmlPanel({
        t: tZ, sid: 's', browse: null, title: tZ('openProject'),
        apps, appsDir: '/Users/me/mono', hideForm: true,
        onPickApp: (a) => { picked = a },
        onClose: () => { closed++ },
      })
      const listbox = findEl(listTree, (el) => el.props?.role === 'listbox')
      const rows = []
      findEl(listbox, (el) => { if (el.props?.role === 'option') rows.push(el); return false })
      const nav = (key) => {
        let prevented = false
        listbox.props.onKeyDown({ key, preventDefault: () => { prevented = true }, currentTarget: { querySelectorAll: () => fakeBtns } })
        return { prevented, at: globalThis.document.activeElement.id }
      }
      const k1 = nav('ArrowDown'), k2 = nav('End'), k3 = nav('ArrowUp'), k4 = nav('Home')
      let escStopped = false
      listTree.props.onKeyDown({ key: 'Escape', preventDefault: () => {}, stopPropagation: () => { escStopped = true } })
      await rows[1].props.onClick()
      check('OpenHtmlPanel 多项目列表：每行含名字 + 框架 + 相对路径、12 行滚动样式、方向键 / Home / End 选行、Esc 收起、点选回调',
        !findEl(listTree, (el) => el.type === 'form') &&
        rows.length === 3 &&
        rows.map((r) => [findEl(r, (x) => x.props?.className === 'nm'), findEl(r, (x) => x.props?.className === 'fw'), findEl(r, (x) => x.props?.className === 'dir')].map(text).join('|')).join(';') ===
          'admin|Vue 3|apps/admin;web|React + Vite|apps/web;docs|Next.js|apps/docs' &&
        k1.prevented && k1.at === 1 && k2.at === 2 && k3.at === 1 && k4.at === 0 &&
        closed === 1 && escStopped && picked?.dir === 'apps/web' &&
        /\.ddp \.ddp-apps\{[^}]*max-height:calc\(12 \* 36px \+ 11 \* 2px\);overflow-y:auto/.test(T.STYLE),
        JSON.stringify({ rows: rows.map(text), k1, k2, k3, k4, closed, picked }))
    } finally {
      if (prevDoc === undefined) delete globalThis.document
      else globalThis.document = prevDoc
    }
  }

  // 5. Panel 端到端行为：工作区探测、空首页 / ＋菜单点击直插、旧会话晚到结果作废、单/多子项目（含桌面文件夹选择器）、后端渲染文案
  {
    const prevFetch = globalThis.fetch
    const prevDoc = globalThis.document
    const prevPicker = globalThis.__DSH_DIRECTORY_PICKER__
    const prevHw = T.hwStore.list
    const prevAdd = globalThis.window.addEventListener
    const prevRm = globalThis.window.removeEventListener
    const fakeEd = { querySelector: () => null, children: [{ textContent: '' }] }
    globalThis.document = {
      querySelectorAll: () => [fakeEd],
      addEventListener: () => {},
      removeEventListener: () => {},
      hasFocus: () => true,
      activeElement: null,
    }
    globalThis.window.addEventListener = () => {}
    globalThis.window.removeEventListener = () => {}
    T.hwStore.list = []
    const findRawComp = (el, name) => {
      if (el == null || el === false || typeof el !== 'object') return null
      if (Array.isArray(el)) { for (const x of el) { const r = findRawComp(x, name); if (r) return r } return null }
      if (typeof el.type === 'function' && el.type.name === name) return el
      return findRawComp(el.props?.content, name) || findRawComp(el.props?.children, name) || findRawComp(el.children, name)
    }
    const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve() }
    const makePanel = (initialSid) => {
      const box = { states: [], at: 0 }, refs = [], fx = { deps: [], at: 0, queue: [] }
      const inserted = []
      let curSid = initialSid
      const ia = { captureInsertion: () => ({ start: 0, end: 0 }), insertText: (x) => { inserted.push(x); return true }, submit: () => inserted.push('<submit>') }
      const render = (nextSid) => {
        if (nextSid !== undefined) curSid = nextSid
        T.poller(curSid).state = { url: '' }
        T.toggleStore(curSid).sync(true)
        const prev = [keptRefs, keptAt]
        box.at = 0; hookRun = box; keptRefs = refs; keptAt = 0; fx.at = 0; fxRun = fx
        let out
        try { out = body.comp({ ...body.opts.inject(curSid), inputActions: ia }) } finally { hookRun = null; fxRun = null; [keptRefs, keptAt] = prev }
        for (const fn of fx.queue.splice(0)) fn()
        return out
      }
      return { render, inserted }
    }
    const jsonResp = (obj) => new Response(JSON.stringify(obj), { status: 200, headers: { 'content-type': 'application/json' } })
    try {
      // 5a. 工作区不是项目 + 探测失败静默降级
      {
        const calls = []
        globalThis.fetch = async (u) => {
          const s = String(u)
          if (s.includes('project?')) { calls.push(s); return jsonResp({ dir: '/Users/me/notes', entry: '', project: { dir: '/Users/me/notes', empty: false, site: false, framework: '' } }) }
          return jsonResp({ works: [] })
        }
        const p = makePanel('sProjNone')
        let tree = p.render()
        await flush()
        tree = p.render()
        tree = p.render() // 再次渲染不再重复请求
        const probeCalls = [...calls]
        const hw = findComp(tree, 'HomeWorks')
        const more = findComp(tree, 'HomeMore')
        const openItems = more.props.groups[0][1]
        // 点击「改现有项目…」打开空路径面板
        await hw.props.onProject()
        tree = p.render()
        const panel = findRawComp(tree, 'OpenHtmlPanel')
        let noneErr = ''
        try { await panel.props.onSubmit('/Users/me/notes') } catch (e) { noneErr = e.message }
        check('工作区非项目：首页只探测一次、＋菜单维持 4 项、打开面板路径为空、认不出时报有出路的提示',
          probeCalls.length === 1 && probeCalls[0].includes('session=sProjNone') && probeCalls[0].includes('inspect=1') && probeCalls[0].includes('dest=.') &&
          calls.length === 2 &&
          hw.props.wsProj === null &&
          openItems.map((x) => x[1]).join('|') === '打开 HTML…|打开设计文件夹|打开现有项目|导入设计包（zip）' &&
          panel?.props.title === '打开现有项目' && panel?.props.initial === '' && panel?.props.selectInitial === false &&
          noneErr === T.ZH.openProjNone,
          JSON.stringify({ probeCalls, calls, openItems: openItems.map((x) => x[1]), initial: panel?.props.initial, noneErr }))

        // 探测接口失败：静默降级，不弹错、不挡首页
        globalThis.fetch = async (u) => {
          if (String(u).includes('project?')) throw new Error('network down')
          return jsonResp({ works: [] })
        }
        const pFail = makePanel('sProjErr')
        let fTree = pFail.render()
        await flush()
        fTree = pFail.render()
        check('工作区探测失败：静默当没有，不报错也不挡首页出现',
          findComp(fTree, 'HomeWorks')?.props.wsProj === null && !findComp(fTree, 'ToastSlot')?.props.toast)
      }

      // 5b. 工作区是前端项目：首页排第 1 + ＋菜单排第 1 且保留打开现有项目 + 点了直插并提示 projInserted + 面板预填
      {
        globalThis.fetch = async (u) => {
          const s = String(u)
          if (s.includes('project?')) return jsonResp({ dir: '/Users/me/shop', entry: '', project: { dir: '/Users/me/shop', name: 'shop-ui', framework: 'react', label: 'React + Vite', site: false } })
          return jsonResp({ works: [] })
        }
        const p = makePanel('sProjReact')
        let tree = p.render()
        await flush()
        tree = p.render()
        const hw = findComp(tree, 'HomeWorks')
        const more = findComp(tree, 'HomeMore')
        const openItems = more.props.groups[0][1]
        let menuOpenUi
        hookRun = { states: [true], at: 0 }
        try { menuOpenUi = T.HomeMore({ t: tZ, groups: more.props.groups }) } finally { hookRun = null }
        const firstMenuBtn = findRawComp({ children: [menuOpenUi] }, 'Presence')
        const menuFirstItem = findEl(firstMenuBtn?.children, (el) => el.props?.role === 'menuitem')
        // 点击首页「改这个项目：shop-ui」直插对话
        await hw.props.onWsProject()
        tree = p.render()
        const toast = findComp(tree, 'ToastSlot')?.props.toast
        // 点＋菜单里的「打开现有项目」（选别的文件夹）→ 面板预填工作区路径并全选
        await openItems[3][2]()
        tree = p.render()
        const panel = findRawComp(tree, 'OpenHtmlPanel')
        check('工作区是前端项目：首页和＋菜单均排第 1（＋菜单保留「打开现有项目」），点了直插文案并用 projInserted 提示，打开面板预填并全选工作区路径',
          hw.props.wsProj?.name === 'shop-ui' &&
          openItems.map((x) => x[1]).join('|') === '改这个项目：shop-ui|打开 HTML…|打开设计文件夹|打开现有项目|导入设计包（zip）' &&
          menuFirstItem?.children[1]?.type === 'span' && text(menuFirstItem) === '改这个项目：shop-ui' &&
          p.inserted.length === 1 && p.inserted[0].includes('/Users/me/shop') && p.inserted[0].includes('React + Vite') &&
          toast?.text === T.ZH.projInserted && !toast?.err &&
          panel?.props.initial === '/Users/me/shop' && panel?.props.selectInitial === true &&
          /\.ddp \.home-more \.ddp-menu\{[^}]*max-width:min\(280px,calc\(100cqw - 16px\)\)/.test(T.STYLE),
          JSON.stringify({ ws: hw.props.wsProj?.name, openItems: openItems.map((x) => x[1]), inserted: p.inserted, toast, init: panel?.props.initial }))
      }

      // 5c. 旧会话晚到的工作区结果必须作废
      {
        let resolveOld
        globalThis.fetch = async (u) => {
          const s = String(u)
          if (s.includes('session=sOldWs')) return new Promise((r) => { resolveOld = () => r(jsonResp({ dir: '/old/app', entry: '', project: { name: 'old-app', framework: 'vue', label: 'Vue 3' } })) })
          if (s.includes('session=sNewWs')) return jsonResp({ dir: '/new/empty', entry: '', project: { name: 'empty', framework: '', site: false } })
          return jsonResp({ works: [] })
        }
        const p = makePanel('sOldWs')
        p.render() // 发起 sOldWs 探测（尚未返回）
        let tree = p.render('sNewWs') // 切到 sNewWs
        await flush()
        tree = p.render('sNewWs')
        resolveOld() // sOldWs 晚到
        await flush()
        tree = p.render('sNewWs')
        check('会话切换后旧会话晚到的工作区结果作废，不污染新会话首页和＋菜单',
          findComp(tree, 'HomeWorks')?.props.wsProj === null &&
          findComp(tree, 'HomeMore')?.props.groups[0][1].map((x) => x[1]).join('|') === '打开 HTML…|打开设计文件夹|打开现有项目|导入设计包（zip）')
      }

      // 5d. 多项目仓库：单子项目直进 + 多子项目列表选中走通 + 桌面系统文件夹选择器弹出列表 + 后端渲染 projServerText
      {
        const reqs = []
        globalThis.fetch = async (u) => {
          const s = String(u)
          if (!s.includes('project?')) return jsonResp({ works: [] })
          const dest = new URL(s, 'http://x').searchParams.get('dest')
          reqs.push(dest)
          if (dest === '.') return jsonResp({ dir: '/Users/me/plain', entry: '', project: { framework: '', site: false } })
          if (dest === '/Users/me/one-mono') return jsonResp({ dir: '/Users/me/one-mono', entry: '', project: { name: 'one-mono', framework: '', apps: [{ dir: 'apps/web', name: 'web', label: 'React + Vite' }] } })
          if (dest === '/Users/me/one-mono/apps/web') return jsonResp({ dir: '/Users/me/one-mono/apps/web', entry: '', project: { name: 'web', framework: 'react', label: 'React + Vite' } })
          if (dest === '/Users/me/mono') return jsonResp({ dir: '/Users/me/mono', entry: '', project: { name: 'mono', framework: '', apps: [{ dir: 'apps/admin', name: 'admin', label: 'Vue 3' }, { dir: 'apps/web', name: 'web', label: 'React + Vite' }] } })
          if (dest === '/Users/me/mono/apps/admin') return jsonResp({ dir: '/Users/me/mono/apps/admin', entry: '', project: { name: 'admin', framework: 'vue', label: 'Vue 3' } })
          if (dest === '/Users/me/mono/apps/web') return jsonResp({ dir: '/Users/me/mono/apps/web', entry: '', project: { name: 'web', framework: 'react', label: 'React + Vite' } })
          if (dest === '/Users/me/spring-shop') return jsonResp({ dir: '/Users/me/spring-shop', entry: '', project: { name: 'spring-shop', framework: '', server: 'Spring Boot + Thymeleaf' } })
          return jsonResp({ dir: dest, entry: '', project: { framework: '', site: false } })
        }
        const p = makePanel('sProjFlows')
        let tree = p.render()
        await flush()
        tree = p.render()

        // 单子项目：直接拼绝对路径继续 inspectProject，不弹列表
        await findComp(tree, 'HomeWorks').props.onProject()
        tree = p.render()
        const okSingle = await findRawComp(tree, 'OpenHtmlPanel').props.onSubmit('/Users/me/one-mono')
        tree = p.render()
        const singleText = p.inserted.at(-1)
        const singleToast = findComp(tree, 'ToastSlot')?.props.toast?.text

        // 多子项目（网页版面板提交）：保留面板并列出子项目，选中后拼绝对路径走 inspectProject 并收起面板
        const keepMulti = await findRawComp(tree, 'OpenHtmlPanel').props.onSubmit('/Users/me/mono')
        tree = p.render()
        const multiPanel = findRawComp(tree, 'OpenHtmlPanel')
        const listedApps = multiPanel?.props.apps || []
        const okPicked = await multiPanel.props.onPickApp(listedApps[0])
        tree = p.render()
        const pickedText = p.inserted.at(-1)
        const pickedToast = findComp(tree, 'ToastSlot')?.props.toast?.text
        const closedAfterPick = !findRawComp(tree, 'OpenHtmlPanel')

        // 多子项目（桌面版系统文件夹选择器）：也能弹出列表，选中后走通
        globalThis.__DSH_DIRECTORY_PICKER__ = { pick: async () => '/Users/me/mono' }
        await findComp(tree, 'HomeWorks').props.onProject()
        tree = p.render()
        const deskPanel = findRawComp(tree, 'OpenHtmlPanel')
        const deskApps = deskPanel?.props.apps || []
        const deskHideForm = deskPanel?.props.hideForm === true
        await deskPanel.props.onPickApp(deskApps[1])
        tree = p.render()
        const deskText = p.inserted.at(-1)
        delete globalThis.__DSH_DIRECTORY_PICKER__

        // 后端渲染项目：插入 projServerText + projInserted 提示
        await findComp(tree, 'HomeWorks').props.onProject()
        tree = p.render()
        const okServer = await findRawComp(tree, 'OpenHtmlPanel').props.onSubmit('/Users/me/spring-shop')
        tree = p.render()
        const serverText = p.inserted.at(-1)
        const serverToast = findComp(tree, 'ToastSlot')?.props.toast?.text

        check('多项目仓库（单子项目直进 + 网页/桌面版多子项目选行走通）与后端渲染项目文案全部走通',
          okSingle === true && singleText?.includes('/Users/me/one-mono/apps/web') && singleToast === T.ZH.projInserted &&
          keepMulti === false && listedApps.length === 2 && listedApps[0].dir === 'apps/admin' &&
          okPicked === true && pickedText?.includes('/Users/me/mono/apps/admin') && pickedText?.includes('Vue 3') && pickedToast === T.ZH.projInserted && closedAfterPick &&
          deskHideForm && deskApps.length === 2 && deskText?.includes('/Users/me/mono/apps/web') && deskText?.includes('React + Vite') &&
          okServer === true && serverText === T.ZH.projServerText.replace('{dir}', '/Users/me/spring-shop').replace('{fw}', 'Spring Boot + Thymeleaf') && serverToast === T.ZH.projInserted,
          JSON.stringify({ reqs, okSingle, keepMulti, listedApps, okPicked, closedAfterPick, deskHideForm, okServer, serverToast }))
      }
    } finally {
      globalThis.fetch = prevFetch
      if (prevDoc === undefined) delete globalThis.document
      else globalThis.document = prevDoc
      if (prevPicker === undefined) delete globalThis.__DSH_DIRECTORY_PICKER__
      else globalThis.__DSH_DIRECTORY_PICKER__ = prevPicker
      globalThis.window.addEventListener = prevAdd
      globalThis.window.removeEventListener = prevRm
      T.hwStore.list = prevHw
    }
  }
}

// ── 改现有项目：改前的样子 ──
{
  const T = mod._test
  const r = T.preRouteOf
  check('改前：按路由记——# 路由、参数都算；登录页带的「登录后回哪」不算，同一页不会记成好几页',
    r('http://127.0.0.1:5/') === '/' && r('http://127.0.0.1:5/#/') === '/' && r('http://127.0.0.1:5/#/dashboard') === '/#/dashboard' &&
    r('http://127.0.0.1:5/#/login?redirect=%2Fdashboard') === '/#/login' && r('http://127.0.0.1:5/#/login') === '/#/login' &&
    r('http://127.0.0.1:5/index.php?page=users&back=%2Fa') === '/index.php?page=users' && r('http://127.0.0.1:5/users/') === '/users' && r('不是地址') === '')

  const prevFetch = globalThis.fetch, prevTimer = globalThis.setTimeout
  const said = { since: 100, touched: false }, asked = []
  const box = { states: [], at: 0 }, refs = [], fx = { deps: [], at: 0, queue: [] }
  const page = { href: 'http://127.0.0.1:5/#/list', n: 0 }
  let refreshed = 0
  const api = { refreshPage: () => { refreshed++ }, ready: () => true, capture: async () => ({ png: { n: ++page.n }, w: 800, h: 600, vw: page.vw || 815, vh: 600, href: page.href }) }
  const apis = { current: new Map([['s|/', api]]) }
  const use = (over = {}) => {
    const prev = [keptRefs, keptAt]
    box.at = 0; hookRun = box; keptRefs = refs; keptAt = 0; fx.at = 0; fxRun = fx
    try { return T.useBefore({ sid: 'S', on: true, targetKey: 'proxy|5', dark: false, apis, route: '/#/list', look: false, ...over }) } finally { hookRun = null; fxRun = null; [keptRefs, keptAt] = prev }
  }
  const kept = (route = '/#/list') => T.beforeStore.get('S|proxy|5|0|' + route)
  globalThis.fetch = async (url, init) => { asked.push(JSON.parse(init.body)); if (asked.at(-1).reset) Object.assign(said, { since: Date.now(), touched: false }); return { ok: true, status: 200, json: async () => ({ ...said }), text: async () => JSON.stringify(said) } }
  try {
    const b = use()
    await b.take('s|/')
    const first = await kept()
    said.since = first.at - 1
    await b.take('s|/')
    const better = await kept()
    check('改前：源码没动过时，后截的（数据载全了）换掉先截的；宽高记页面视口的',
      first?.blob.n === 1 && first.w === 815 && first.h === 600 && better.blob.n === 2 && asked.length === 2, JSON.stringify({ first, better, asked }))
    check('改前：问的时候带上手上最早那张的时间（DSH 重启过也接得上）；第一次没有就不带', !('since' in asked[0]) && asked[1].since === first.at, JSON.stringify(asked))
    page.vw = 400
    await b.take('s|/')
    check('改前：画布上按电脑宽度截的那张，不被面板里窄的换掉', (await kept()).blob.n === 2 && page.n === 3)
    page.vw = 815; page.n = 2
    said.touched = null; said.since = 0
    await b.take('s|/')
    const unsure = await kept()
    page.href = 'http://127.0.0.1:5/#/new'
    await b.take('s|/')
    check('改前：说不准动没动过——不覆盖留过的，也不拿这张冒充改前', unsure.blob.n === 2 && !(await kept('/#/new')))
    said.touched = true
    page.href = 'http://127.0.0.1:5/#/late'
    await b.take('s|/')
    const n = page.n
    await b.take('s|/')
    check('改前：源码动过以后才第一次看到的页面不冒充改前，而且不再白截', !(await kept('/#/late')) && page.n === n)
    await b.reset(['s|/'])
    check('改前：点「把现在当改前」——旧的全清掉，现在的样子留下，之后又能自动留',
      asked.some((x) => x.reset === true) && !(await kept()) && !(await kept('/#/new')) && (await kept('/#/late'))?.blob.n === page.n)
    said.touched = true
    const turn = await b.touchedInTurn()
    check('改前：收工时只问这一轮动没动过源码', turn === true && asked.at(-1).turn === true && !('since' in asked.at(-1)), JSON.stringify(asked.at(-1)))
    // 正在留的那一张还没写进去就换了项目：不能在清掉之后又写回来
    said.switched = true; said.touched = false; said.since = 0
    page.href = 'http://127.0.0.1:5/#/racing'
    let free; const gate = new Promise((r) => { free = r }), real = api.capture
    api.capture = async () => { await gate; return real() }
    const racing = b.take('s|/'), swapping = b.picked('/p/z')
    await new Promise((r) => prevTimer(r, 20)); free()
    await Promise.all([racing, swapping])
    api.capture = real
    check('改前：截到一半换了项目，这张不写回来', !(await kept('/#/racing')) && refreshed === 1)
    // 正在截的时候点了「把现在当改前」：重新算起之前的那张不能又写回来
    said.touched = false
    page.href = 'http://127.0.0.1:5/#/stale'
    let free2; const gate2 = new Promise((r) => { free2 = r })
    api.capture = async () => { await gate2; return real() }
    const early = b.take('s|/'), again = b.reset([])
    await new Promise((r) => prevTimer(r, 20)); free2()
    await Promise.all([early, again])
    api.capture = real
    check('改前：截到一半点了「把现在当改前」，之前那张不写回来', !(await kept('/#/stale')))
    // 反过来：重新算起的话还没问完就换了项目，这一轮不再截旧项目的
    const fetchWas = globalThis.fetch
    let free3; const gate3 = new Promise((r) => { free3 = r })
    globalThis.fetch = async (url, init) => { if (JSON.parse(init.body).reset) await gate3; return fetchWas(url, init) }
    page.href = 'http://127.0.0.1:5/#/cross'
    const rs = b.reset(['s|/']), pk = b.picked('/p/y')
    await new Promise((r) => prevTimer(r, 20)); free3()
    await Promise.all([rs, pk])
    globalThis.fetch = fetchWas
    check('改前：重新算起的半道上换了项目，旧项目的不留', !(await kept('/#/cross')))
    page.href = 'http://127.0.0.1:5/#/late'; await b.reset(['s|/']); said.touched = true
    said.switched = false
    await b.picked('/p/a')
    const stay = !!(await kept('/#/late'))
    said.switched = true
    await b.picked('/p/b')
    check('改前：挑的还是原来的项目，留着；换了个项目，以前留的清掉', asked.at(-1).project === '/p/b' && stay && !(await kept('/#/late')))
    const off = use({ on: false })
    const n2 = page.n
    await off.take('s|/')
    check('改前：本地文件的设计、看旧版本时不截', page.n === n2)
  } finally { globalThis.fetch = prevFetch; globalThis.setTimeout = prevTimer }

  check('模型收工：切到一个本来就闲着的会话不算收工；问的这一会儿里换了会话也不载', src.includes('wasBusy.current === sid && !busy') && src.includes('calmR.current !== `${sid}|${targetKey}`') && /\}, \[busy, sid\]\)/.test(src))
  check('模型收工：这一轮动过源码才重新载；用户正在页面里操作的不打扰；停在原来的位置和路由',
    /before\.touchedInTurn\(\)[\s\S]{0,420}document\.activeElement[\s\S]{0,80}refreshPage/.test(src) && /refreshPage: \(gentle\) => \{ if \(curRef\.current\) postTo\(curRef\.current, \{ type: 'snapshot', gentle: !!gentle \}\)/.test(src))
  check('改前：开发服务器的页面，「版本」那格、窄栏菜单、命令面板都换成「改前」；三种语言都有文案；Esc 能退',
    src.includes("!fileTarget && url ? h('button', { key: 'pre'") && src.includes("add('pre', I.splitV, t('pre'), togglePre") && src.includes("['', I.splitV, t('pre'), preOn, false, fromMore(togglePre)]") && src.includes('else if (preOn) setPre(false)') &&
    [T.ZH, T.EN, T.RU].every((d) => ['pre', 'preAfter', 'dPre', 'preAt', 'preNone', 'preSave', 'dPreSave', 'preReset', 'dPreReset', 'preResetDone', 'preFail'].every((k) => d[k])))
}

// ── 页面便签：详情页右侧的一列说明（notesRailOf 决定显不显示，StickyNotes 画出来） ──
{
  const T = mod._test
  const notes = [
    { id: 'a', n: 1, page: 'home.html', title: '欢迎页做什么', detail: '说明', type: 'rule' },
    { id: 'b', n: 2, page: 'detail.html', title: '详情页说明', detail: '' },
    { id: 'c', n: 3, page: 'home.html', title: '只给已付款标签页的说明', state: 'paid' },
    { id: 'd', n: 4, page: 'home.html', title: '只给默认标签页的说明', state: 'default' },
  ]
  const base = { anOn: true, file: { list: notes }, pageKey: 'home.html', rightOn: false, sheetOn: false, boxW: 900, oldVersion: false, editing: false, mark: false }
  const rail = T.notesRailOf(base)
  check('详情页便签列：只挑当前这一屏的便签，宽度封顶 320', !!rail && rail.notes.length === 1 && rail.notes[0].id === 'a' && rail.width === 320, JSON.stringify(rail))
  check('详情页便签列：窄了 / 开着别的面板 / 编辑中 / 旧版本 / 没开标注都不显示',
    [{ boxW: 559 }, { rightOn: true }, { sheetOn: true }, { editing: true }, { mark: true }, { oldVersion: true }, { anOn: false }]
      .every((patch) => T.notesRailOf({ ...base, ...patch }) === null))
  check('页面便签绑定 UI 标签页：当前标签页 + 没绑定的显示，别的不显示', (() => {
    const ids = (st) => T.notesRailOf({ ...base, stateName: st })?.notes.map((x) => x.id).join(',')
    return ids('paid') === 'a,c' && ids('default') === 'a,d' && ids('') === 'a'
  })())
  const empty = T.notesRailOf({ ...base, pageKey: 'other.html' })
  check('这一屏还没便签也留一列（空的），好让用户手写第一条', !!empty && empty.notes.length === 0)
  check('详情页便签列：560 宽时留 224 给便签，640 时按 40% 放宽到 256', T.notesRailOf({ ...base, boxW: 560 })?.width === 224 && T.notesRailOf({ ...base, boxW: 640 })?.width === 256)
  check('页面便签文案三种语言都有', [T.ZH, T.EN, T.RU].every((d) => d.stickyTitle && d.stickyBy && d.stickyHint))
  check('新便签 id：页名-序号，避开已有的', T.newNoteId([{ id: 'home-01' }], 'home.html') === 'home-02' && T.newNoteId([], 'my page.html') === 'my-page-01')
  check('便签连线：从卡片左边中点出发，接到元素右边中点', T.noteLinkPath({ x: 300, y: 100, w: 200, h: 60 }, { x: 40, y: 200, w: 80, h: 20 }) === 'M 300 130 C 237 130, 183 210, 120 210')
  check('框里点链接去了别的屏：便签列按实际地址找那一屏，不是原来的 focus',
    T.pageKeyFromHref('http://127.0.0.1:5/detail.html?state=paid#top') === 'detail.html' &&
    T.pageKeyFromHref('http://127.0.0.1:5/sub/') === 'sub/index.html' && T.pageKeyFromHref('not a url') === '')
  check('详情页便签列接线：单看按它留宽、把便签列画在同一舞台、页内编号也开着、点便签走现有的定位',
    src.includes('const sideOn = rightOn || railOn') && src.includes('rightOn ? rightW : railTotalW') &&
    src.includes('rail.two ? (fixRailW - railW) / 2') && src.includes("present('sticky-rail'") &&
    src.includes('const anShowsMarks = (anUp || railOn)') && src.includes('onFocus: focusAn') &&
    src.includes('pageKey: railPageKey') && src.includes('pageKeyFromHref(activeHref)') &&
    src.includes('stateName: railState') && src.includes('annotsOnState(sc.baseKey || sc.key, sc.state)') &&
    src.includes("post('annsave'") && src.includes('onSave: saveAnnList') &&
    src.includes("post('fixsave'") && src.includes('onSave: saveFixList') && src.includes('onSend: sendFix') &&
    src.includes('const startAnchorPick = (apply) =>') && src.includes("act === 'note' || act === 'fix'") &&
    src.includes('const noteActionOk = !!(anOn && singleOne && box.w >= 560 && !sheet && !ver && !mark && !textEdit && !styleEdit)') &&
    src.includes('noteOk: noteActionOk, fixOk: noteActionOk') &&
    src.includes('annotRects: (list) =>') && src.includes("type: 'annotRects'") &&
    src.includes('setNoteSeed({ seq: ++noteSeedSeq.current') && src.includes('h(NoteLinks, { key:'))
  const fixes = [
    { id: 'f1', page: 'home.html', title: '改按钮', detail: 'x', status: 'open' },
    { id: 'f2', page: 'home.html', title: '已修好', detail: 'x', status: 'resolved' },
    { id: 'f3', page: 'home.html', title: '已付款才出的问题', detail: 'x', status: 'sent', state: 'paid' },
  ]
  check('修复便签只显示当前页当前标签页里还没修好的（resolved 收起）',
    T.fixNotesOn({ list: fixes }, 'home.html', '').map((x) => x.id).join() === 'f1' &&
    T.fixNotesOn({ list: fixes }, 'home.html', 'paid').map((x) => x.id).join() === 'f1,f3')
  const wide = T.notesRailOf({ ...base, boxW: 1200, fixFile: { list: fixes } })
  check('宽屏左右两列：右边说明、左边修复；中等宽度收成一列页签', !!wide && wide.two && wide.fixWidth === 240 &&
    wide.fixes.map((x) => x.id).join() === 'f1' && T.notesRailOf({ ...base, boxW: 999, fixFile: { list: fixes } }).two === false)
  check('左列连线从修复卡右边中点到元素左边中点',
    T.noteLinkPath({ x: 300, y: 100, w: 200, h: 60 }, { x: 460, y: 200, w: 80, h: 20 }, 'left') === 'M 500 130 C 524 130, 436 210, 460 210')
  check('修复便签提示带 id / 屏 / 位置 / resolved 收尾',
    (() => { const p = T.fixAskText({ id: 'f1', page: 'home.html', state: 'paid', selector: '.go', anchorLabel: '按钮', title: '对齐', detail: '往左 8px' }, T.makeT(T.ZH)); return p.includes('f1') && p.includes('home.html') && p.includes('paid') && p.includes('.go') && p.includes('对齐') && p.includes('resolved') && p.includes('不要删除') })())
  check('双栏宽屏：顶栏不再盖住左列；底栏居中按左右列差值算，窄/双栏都跟着侧栏走',
    src.includes("asideNow.current = rightOn ? rightW : rail ? (rail.two ? railW - fixRailW : railW) : 0\n      rootProps.style['--rail-aside'] = asideNow.current + 'px'") &&
    src.includes('.ddp:has(>.ddp-stage.dd-rs)>*{--bar-aside:var(--rail-aside,340px)}') &&
    src.includes("rail && rail.two ? ' dd-both' : ''") && src.includes('.ddp .ddp-stage.dd-both .ddp-stickies{top:108px}'))
  const badAnn = T.StickyNotes({ ...base, t: T.makeT(T.ZH), notes: [], allNotes: [], errors: ['一条写坏的页面便签'] })
  const badAnnAdd = findEl(badAnn, (x) => x.type === 'button' && text(x).includes('新增便签'))
  check('annotations.json 写坏时显示错误并暂不让新增，避免界面保存把坏条目盖掉', text(badAnn).includes('一条写坏的页面便签') &&
    !!badAnnAdd && badAnnAdd.props.disabled === true)
}
{
  const T = mod._test
  let act = ''
  const tree = T.SelBar({ t: T.makeT(T.ZH), sel: { name: '更换' }, stage: { current: null }, dock: { current: null }, busy: false, free: true, styleOk: true, noteOk: true, fixOk: true, onAct: (a) => { act = a } })
  const noteBtn = findEl(tree, (el) => el.type === 'button' && text(el) === '加便签')
  check('元素操作条多一个「加便签」：点了走 note 动作', !!noteBtn && typeof noteBtn.props.onClick === 'function' && (noteBtn.props.onClick(), act === 'note'))
  const fixBtn = findEl(tree, (el) => el.type === 'button' && text(el) === '提修复')
  check('元素操作条多一个「提修复」：点了走 fix 动作', !!fixBtn && (fixBtn.props.onClick(), act === 'fix'))
  const psrc = fs.readFileSync(new URL('../lib/picker.js', import.meta.url), 'utf8')
  check('picker 能报锚点元素的矩形（便签连线的端点）', psrc.includes('function annotRects(ids)') && psrc.includes("d.type === 'annotRects'"))
}
{
  const T = mod._test
  let focusedNote = null
  const tree = T.StickyNotes({
    t: T.makeT(T.ZH), width: 310, sel: 'a',
    states: [{ name: 'paid', label: '已付款' }], stateName: 'paid',
    notes: [
      { id: 'a', n: 1, title: '这一步做什么', detail: '第一行\n- 第二行', type: 'rule', state: 'paid', selector: '.go', anchorLabel: '按钮', source: 'PRD 1', status: 'open' },
      { id: 'b', n: 2, title: '另一条说明', detail: '' },
    ],
    onFocus: (a) => { focusedNote = a },
  })
  const all = []
  const walk = (n) => { if (!n || typeof n !== 'object') return; if (Array.isArray(n)) return n.forEach(walk); all.push(n); walk(n.children) }
  walk(tree)
  const cards = all.filter((x) => x.props && x.props.role === 'button' && /\bddp-sticky\b/.test(x.props.className || ''))
  const on = cards.find((x) => x.props.className.includes(' sel'))
  const txt = text(tree)
  check('StickyNotes：一条便签一张卡，有标题、类型、编号、正文、元素锚点、标签页和出处', cards.length === 2 && txt.includes('页面便签') && txt.includes('新增便签') &&
    /业务规则/.test(txt) && txt.includes('这一步做什么') && txt.includes('第二行') && txt.includes('按钮') && txt.includes('PRD 1') && txt.includes('待确认') &&
    txt.includes('已付款') && txt.includes('所有标签页') && txt.includes('修改') && txt.includes('删除'))
  check('StickyNotes：选中的那张高亮；点一下回传那条便签', !!on && on.props['data-sticky'] === 'a' && typeof on.props.onClick === 'function' && (on.props.onClick(), focusedNote?.id === 'a'))
  check('StickyNotes：没选中的/没锚点的卡也能画，说明列宽等于给它的宽度减边距', cards.length === 2 && cards.every((c) => c.props.tabIndex === 0) &&
    findEl(tree, (x) => x.props?.className === 'ddp-stickies').props.style.width === 300)
}
{
  const T = mod._test, t = T.makeT(T.ZH)
  const initial = [{ id: 'home-01', n: 1, page: 'home.html', title: '原有', detail: '原文', type: 'rule', state: 'paid' }]
  let saved = null
  const props = {
    t, notes: initial, sel: '', width: 310, onFocus: () => {}, states: [{ name: 'paid', label: '已付款' }, { name: 'default', label: '默认' }],
    stateName: 'paid', allNotes: initial, pageKey: 'home.html',
    onSave: async (list, label) => { saved = { list, label }; return true },
  }
  const box = { states: [], at: 0 }, refs = []
  const render = () => {
    const prev = [keptRefs, keptAt]
    box.at = 0; hookRun = box; keptRefs = refs; keptAt = 0
    try { return T.StickyNotes(props) } finally { hookRun = null; [keptRefs, keptAt] = prev }
  }
  let tree = render()
  findEl(tree, (el) => el.type === 'button' && text(el) === '新增便签').props.onClick()
  tree = render()
  const field = (label) => findEl(tree, (el) => (el.type === 'input' || el.type === 'textarea') && el.props['aria-label'] === label)
  field('标题').props.onChange({ target: { value: '手写的便签' } })
  const rawFind = (el, ok) => {
    if (el == null || el === false || typeof el !== 'object') return null
    if (Array.isArray(el)) { for (const x of el) { const r = rawFind(x, ok); if (r) return r } return null }
    if (ok(el)) return el
    return rawFind(el.children, ok) || rawFind(el.props?.children, ok)
  }
  const rich = rawFind(tree, (el) => el.type === T.NoteRichEditor && el.props?.ariaLabel === '详细说明')
  check('便签编辑：标题输入框先拿到焦点，富文本区不抢 autoFocus', rich && rich.props.autoFocus !== true && !!findEl(tree, (el) => el.type === 'input' && el.props['aria-label'] === '标题' && el.props.autoFocus === true))
  rich.props.onChange('说明正文')
  findEl(tree, (el) => el.type === 'select' && el.props['aria-label'] === '标签页').props.onChange({ target: { value: 'default' } })
  tree = render()
  const form = findEl(tree, (el) => el.props?.className === 'ddp-sticky-edit')
  const done = form.props.onSubmit({ preventDefault() {} })
  if (done && typeof done.then === 'function') await done
  const added = saved && saved.list[saved.list.length - 1]
  check('StickyNotes 手写：点新增出表单，填标题/正文、选标签页→保存回传合法列表', !!added && added.id === 'home-02' && added.page === 'home.html' &&
    added.title === '手写的便签' && added.detail === '说明正文' && added.state === 'default' && added.by === 'user' && saved.label === '新增页面便签', JSON.stringify(saved))
  check('StickyNotes 手写：原来的便签保留，新增的不带 n', saved && saved.list.length === 2 && saved.list[0].id === 'home-01' && !('n' in added))
}
{
  const T = mod._test
  const tree = T.anBody('## 标题\n**粗** *斜* __下__ ~~删~~ ==亮== `码`')
  const has = (type) => !!findEl(tree, (el) => el.type === type)
  check('正文格式：标题 / 粗体 / 斜体 / 下划线 / 删除线 / 高亮 / 行内代码都能画', has('h4') && has('b') && has('i') && has('u') && has('s') && has('mark') && has('code') && text(tree).includes('标题'))
  const colored = T.anBody('看 <span style="color:#e5484d">**红字**</span> 结束')
  const span = findEl(colored, (el) => el.type === 'span' && el.props.style?.color === '#e5484d')
  check('文字颜色只接受 #hex 的 span，里面还能嵌粗体', !!span && !!findEl(span, (el) => el.type === 'b') && text(span) === '红字')
  const bad = T.anBody('<script>alert(1)</script><span style="background:url(x)">x</span>')
  check('别的 HTML 不执行，只当文字', !findEl(bad, (el) => el.type === 'script') && !findEl(bad, (el) => el.type === 'span') && text(bad).includes('<script>alert(1)</script>'))
  const blocks = T.anBody('- 一\n- 二\n\n1. 甲\n2. 乙\n\n> 引用\n\n```js\nlet x = 1\n```')
  check('正文块：无序 / 有序列表、引用、代码块', !!findEl(blocks, (el) => el.type === 'ul') && !!findEl(blocks, (el) => el.type === 'ol') &&
    !!findEl(blocks, (el) => el.type === 'blockquote') && !!findEl(blocks, (el) => el.type === 'pre') && text(blocks).includes('let x = 1'))
  check('文字格式工具条接在编辑器上（粗斜下划删除高亮颜色标题列表引用代码）',
    ['anFmtBold', 'anFmtItalic', 'anFmtUnderline', 'anFmtStrike', 'anFmtMark', 'anFmtRed', 'anFmtBlue', 'anFmtGreen', 'anFmtHeading', 'anFmtBullet', 'anFmtNumbered', 'anFmtQuote', 'anFmtCode']
      .every((k) => src.includes("t('" + k + "')")) && src.includes('ddp-sticky-tools') && src.includes('NoteRichEditor') &&
    src.includes("contentEditable: true") && src.includes("exec('bold')"))
  const w = T.toggleNoteWrap('hello world', 6, 11, '**', '**')
  check('格式切换：第一次包上 **，第二次在同一选区拆掉', w.text === 'hello **world**' && w.start === 8 && w.end === 13 &&
    T.toggleNoteWrap(w.text, w.start, w.end, '**', '**').text === 'hello world')
  const empty = T.toggleNoteWrap('ab', 1, 1, '**', '**', '粗体')
  check('格式切换：没选字时插入占位并选中它', empty.text === 'a**粗体**b' && empty.start === 3 && empty.end === 5)
  check('格式切换：选中文字能认出粗体 / 斜体 / 高亮 / 标题', T.noteFmtAt('hello **world**', 8, 13).bold === true && T.noteFmtAt('*word*', 1, 5).italic === true &&
    T.noteFmtAt('==key==', 2, 5).mark === true && T.noteFmtAt('## Title', 3, 8).heading === true && T.noteFmtAt('hello **world**', 8, 13).italic === false)
  const cs = '<span style="color:#e5484d">red</span>'
  check('格式切换：颜色也有选中状态', T.noteFmtAt(cs, cs.indexOf('red'), cs.indexOf('red') + 3).color === '#e5484d')
  const nestedMd = T.anBody('***双格式***')
  check('粗体里再点斜体（***x***）能读回成粗+斜，不显示星号',
    !!findEl(nestedMd, (x) => x.type === 'b' && !!findEl(x, (y) => y.type === 'i')) && text(nestedMd) === '双格式' &&
    T.noteRichHtml('***双格式***').includes('<b><i>双格式</i></b>') &&
    (() => { const out = T.noteRichMd((() => { const el2 = (tag, ch) => ({ nodeType: 1, tagName: tag, childNodes: ch, style: {} }); return el2('DIV', [el2('B', [el2('I', [{ nodeType: 3, nodeValue: 'x', textContent: 'x' }])])]) })()); return out === '<b>*x*</b>' && T.noteRichHtml(out).includes('<b><i>x</i></b>') })())
  check('元素名用可见文字，不拿 CSS 路径当名字', T.anchorLabelFromPick({ text: '更换', name: 'button.btn' }) === '更换' && T.anchorLabelFromPick({ text: '', name: 'div.cell' }) === 'div.cell')
}
{
  const T = mod._test, t = T.makeT(T.ZH)
  const rich = T.noteRichHtml('## 标题\n**粗** *斜* __下__ ~~删~~ ==亮== `码` <span style="color:#e5484d">红</span>')
  check('富文本编辑区收到安全 HTML（标题/粗斜下划删除高亮代码/颜色），不是源码字符串',
    rich.includes('<h2>标题</h2>') && rich.includes('<b>粗</b>') && rich.includes('<i>斜</i>') && rich.includes('<u>下</u>') &&
    rich.includes('<s>删</s>') && rich.includes('<mark>亮</mark>') && rich.includes('<code>码</code>') &&
    rich.includes('<span style="color:#e5484d">红</span>') && !rich.includes('**粗**'))
  check('富文本 HTML 会转义用户文字，不把 script 写进编辑区', T.noteRichHtml('<script>alert(1)</script>').includes('&lt;script&gt;alert(1)&lt;/script&gt;') &&
    !T.noteRichHtml('<script>alert(1)</script>').includes('<script>'))
  check('富文本初始 HTML 认列表/引用/代码块', (() => {
    const b = T.noteRichHtml('- 一\n- 二\n1. 甲\n> 引用\n```\nlet x = 1\n```')
    return b.includes('<ul><li>一</li><li>二</li></ul>') && b.includes('<ol><li>甲</li></ol>') &&
      b.includes('<blockquote>引用</blockquote>') && b.includes('<pre>let x = 1</pre>')
  })())
  const textOf = (nodes = []) => nodes.map((x) => x.nodeType === 3 ? x.nodeValue : textOf(x.childNodes)).join('')
  const el = (tag, children = [], style = {}) => ({ nodeType: 1, tagName: tag.toUpperCase(), childNodes: children, style, textContent: textOf(children) })
  const tx = (value) => ({ nodeType: 3, nodeValue: value, textContent: value })
  const md = T.noteRichMd(el('div', [el('p', [tx('hello '), el('b', [tx('world')])]), el('p', [tx('second')])]))
  check('富文本 HTML 回存成轻格式 Markdown（编辑后仍存 annotations 的格式）', md === 'hello **world**\nsecond', md)
  const inlineLine = T.noteRichMd(el('div', [tx('hello '), el('b', [tx('middle')]), tx(' again')]))
  check('空白编辑器一行中间加粗后，切源码和转回富文本仍是一行且空格保留',
    inlineLine === 'hello **middle** again' && T.noteRichHtml(inlineLine) === '<p>hello <b>middle</b> again</p>', JSON.stringify(inlineLine))
  const blocks = T.noteRichMd(el('div', [el('h2', [tx('Title')]), el('ul', [el('li', [tx('a')]), el('li', [tx('b')])]),
    el('ol', [el('li', [tx('one')])]), el('blockquote', [tx('q')]), el('pre', [tx('let x=1')]),
    el('p', [el('span', [tx('red')], { color: 'rgb(229, 72, 77)' })])]))
  check('富文本回存认标题/列表/引用/代码块/颜色',
    blocks.includes('## Title') && blocks.includes('- a\n- b') && blocks.includes('1. one') && blocks.includes('> q') &&
    blocks.includes('```\nlet x=1\n```') && blocks.includes('<span style="color:#e5484d">red</span>'))
  const literal = T.noteRichMd(el('div', [el('p', [tx('2 * 3 * 4 and __init__')])]))
  const literalBody = T.anBody(literal)
  check('编辑器里普通星号/双下划线存盘时转义，重新渲染不变斜体或下划线，文字原样',
    literal === '2 \\* 3 \\* 4 and \\_\\_init\\_\\_' && !findEl(literalBody, (x) => x.type === 'i') &&
    !findEl(literalBody, (x) => x.type === 'u') && text(literalBody) === '2 * 3 * 4 and __init__', JSON.stringify({ literal, txt: text(literalBody) }))
  const mixed = T.noteRichMd(el('div', [el('p', [el('b', [tx('a'), el('i', [tx('b')])])])]))
  check('只斜体一个词的部分格式（粗体里嵌斜体）往返后还保留两边的格式，不露出星号',
    mixed === '<b>a*b*</b>' && T.noteRichHtml(mixed).includes('<b>a<i>b</i></b>') && text(T.anBody(mixed)) === 'ab')
  const ed = T.NoteRichEditor({ t, value: '**粗**', onChange: () => {}, placeholder: '说明', ariaLabel: '详细说明' })
  check('便签编辑器默认是 contenteditable 富文本，工具条带「源码」切换', !!findEl(ed, (x) => x.props?.contentEditable === true && x.props?.['aria-label'] === '详细说明') &&
    !!findEl(ed, (x) => x.type === 'button' && text(x) === '源码'))
  const long = '这是很长的一段说明。'.repeat(12)
  const base = { t, width: 310, states: [], stateName: '', allNotes: [], pageKey: 'home.html', onSave: async () => true }
  const note = { id: 'a', n: 1, page: 'home.html', title: '长说明', detail: long, type: 'rule' }
  const folded = T.StickyNotes({ ...base, notes: [note], sel: '', allNotes: [note], onFocus: () => {} })
  const foldedCard = findEl(folded, (x) => x.type === 'article' && /ddp-sticky/.test(x.props?.className || ''))
  check('未选中的长便签折叠（满三行 + 展开全文），选中的完整展开',
    !!foldedCard && foldedCard.props.className.includes('folded') && text(folded).includes('展开全文') &&
    !!findEl(folded, (x) => x.props?.className === 'md clamp') &&
    (() => { const open = T.StickyNotes({ ...base, notes: [note], sel: 'a', allNotes: [note], onFocus: () => {} }); const c = findEl(open, (x) => x.type === 'article' && /ddp-sticky/.test(x.props?.className || '')); return !!c && !c.props.className.includes('folded') && !findEl(open, (x) => x.props?.className === 'md clamp') && !text(open).includes('展开全文') })())
  let sentFix = null
  const fixNote = { id: 'f1', page: 'home.html', title: '按钮偏了', detail: '往左 8px', status: 'sent', selector: '.go', anchorLabel: '提交' }
  const ftree = T.FixNotes({ ...base, notes: [fixNote], sel: '', allNotes: [fixNote], onSend: async (a) => { sentFix = a; return true } })
  check('左侧修复便签：蓝色一类、有状态/标题/动作', text(ftree).includes('修复便签') && text(ftree).includes('按钮偏了') && text(ftree).includes('已发 AI') &&
    text(ftree).includes('再发一次') && text(ftree).includes('标为已修好') && !!findEl(ftree, (x) => x.props?.className?.includes('ddp-fixnote')) &&
    !!findEl(ftree, (x) => x.props?.className?.includes('ddp-fixrail')))
  const sendBtn = findEl(ftree, (x) => x.type === 'button' && /ddp-fix-send/.test(x.props?.className || ''))
  if (sendBtn) sendBtn.props.onClick({ stopPropagation() {} })
  await new Promise((r) => setTimeout(r, 0))
  check('「让 AI 修 / 再发一次」把这条修复交给 onSend', sentFix && sentFix.id === 'f1')
  const twoFix = [
    { ...fixNote, id: 'f1', status: 'open', state: 'paid' },
    { ...fixNote, id: 'f2', status: 'open', state: 'default', title: '文案要改' },
    { ...fixNote, id: 'f3', status: 'resolved' },
    { ...fixNote, id: 'f4', status: 'open', page: 'other.html' },
  ]
  const allPrompt = T.fixAskAllText(twoFix.slice(0, 2), t)
  check('一页多条修复能合成一条对话：逐条带 id/title/state，并说明一起 resolved',
    allPrompt.includes('home.html') && allPrompt.includes('2') && allPrompt.includes('f1') && allPrompt.includes('f2') &&
    allPrompt.includes('文案要改') && allPrompt.includes('paid') && allPrompt.includes('resolved'))
  let sentAll = null
  const bulkTree = T.FixNotes({ ...base, notes: [twoFix[0]], sel: '', allNotes: twoFix,
    onSend: async () => true, onSendAll: async (list) => { sentAll = list; return true } })
  const bulkBtn = findEl(bulkTree, (x) => x.type === 'button' && /ddp-fix-all/.test(x.props?.className || ''))
  check('本页有多个待修便签时出现「本页全部让 AI 修」入口（跨标签页、排除已修好/别的页）',
    !!bulkBtn && text(bulkBtn) === '本页全部让 AI 修（2）' && !text(bulkTree).includes('本页全部让 AI 修（3）'))
  if (bulkBtn) bulkBtn.props.onClick()
  await new Promise((r) => setTimeout(r, 0))
  check('点「本页全部」把这一页所有未修好的修复一起交出去', Array.isArray(sentAll) && sentAll.length === 2 &&
    sentAll.map((a) => a.id).join() === 'f1,f2')
  check('修复便签连线的起点跟着栏位走：双栏在左用 left，单栏页签在同一边用 right',
    src.includes('side: rail.two ? \'left\' : \'right\'') && src.includes('onSendAll: sendFixBatch'))
  check('「让 AI 修」和「标为已修好」同一套轻量文字按钮，不再当黑色主按钮；本页入口仍是小文字',
    !!sendBtn && sendBtn.props.className === 'ddp-sticky-op ddp-fix-send' && !src.includes("className: 'dd-bt pri ddp-fix-send'") &&
    src.includes('.ddp .ddp-fix-actions .ddp-fix-send{display:inline-flex;align-items:center;height:22px;padding:0 6px;border-radius:5px;font-size:10.5px;line-height:22px;gap:4px;opacity:.8') &&
    src.includes('.ddp-fix-done{height:22px;padding:0 6px;font-size:10.5px;margin-left:auto;opacity:.8}') &&
    src.includes('.ddp-fix-all{flex:none;align-self:flex-end;display:inline-flex') && src.includes('background:transparent;color:#2f67ad'))
  const badFixTree = T.FixNotes({ ...base, notes: [], allNotes: [], errors: ['第一条 status 写坏了'] })
  const addFixBtn = findEl(badFixTree, (x) => x.type === 'button' && text(x) === '新增修复')
  check('fix-notes.json 写坏了会显示错误，并且暂时不让新增（避免静默丢掉坏条目）',
    text(badFixTree).includes('第一条 status 写坏了') && !!addFixBtn && addFixBtn.props.disabled === true)
}
{
  const T = mod._test, t = T.makeT(T.ZH)
  const old = { id: 'home-01', page: 'home.html', detail: '旧内容', status: 'open' }
  let saved = null, picked = null
  const props = {
    t, notes: [old], sel: '', width: 310, states: [], stateName: '', allNotes: [old], pageKey: 'home.html',
    onSave: async (list, label) => { saved = { list, label }; return true },
    onPickElement: (cb) => { picked = cb }, onSend: async () => true, onSendAll: async () => true,
  }
  const box = { states: [], at: 0 }, refs = []
  const render = () => {
    const prev = [keptRefs, keptAt]
    box.at = 0; hookRun = box; keptRefs = refs; keptAt = 0
    try { return T.FixNotes(props) } finally { hookRun = null; [keptRefs, keptAt] = prev }
  }
  const rawFind = (el, ok) => {
    if (el == null || el === false || typeof el !== 'object') return null
    if (Array.isArray(el)) { for (const x of el) { const r = rawFind(x, ok); if (r) return r } return null }
    if (ok(el)) return el
    return rawFind(el.children, ok) || rawFind(el.props?.children, ok)
  }
  let tree = render()
  findEl(tree, (el) => el.type === 'button' && text(el) === '新增修复').props.onClick()
  tree = render()
  check('修复便签编辑器不再要标题：只有正文内容输入，且内容区自动聚焦',
    !findEl(tree, (el) => el.type === 'input' && el.props['aria-label'] === '标题') &&
    (() => { const rich = rawFind(tree, (el) => el.type === T.NoteRichEditor && el.props?.ariaLabel === '详细说明'); return !!rich && rich.props.autoFocus === true })())
  const rich = rawFind(tree, (el) => el.type === T.NoteRichEditor && el.props?.ariaLabel === '详细说明')
  rich.props.onChange('把提交按钮右移 8px')
  tree = render()
  const details = () => findEl(tree, (el) => el.type === 'details' && el.props?.className === 'ddp-sticky-adv')
  check('未点选元素时「高级」保持折叠', details() && details().props.open === false)
  const pickBtn = findEl(tree, (el) => el.type === 'button' && text(el).includes('在页面上点选元素'))
  pickBtn.props.onClick()
  picked({ selector: '.submit', text: '提交', name: 'button.submit' })
  tree = render()
  check('在页面上点选元素后自动展开「高级」，并把刚选的选择器显示出来', details() && details().props.open === true &&
    findEl(tree, (el) => el.type === 'input' && el.props['aria-label'] === '元素选择器（可选）').props.value === '.submit')
  const form = findEl(tree, (el) => el.props?.className === 'ddp-sticky-edit ddp-fix-edit')
  const done = form.props.onSubmit({ preventDefault() {} })
  if (done && typeof done.then === 'function') await done
  const added = saved && saved.list.find((a) => a.id !== 'home-01')
  check('修复便签只填正文即可保存：新条目不带 title，但有 detail 与刚选的选择器',
    !!added && added.detail === '把提交按钮右移 8px' && !('title' in added) && added.selector === '.submit' && saved.label === '新增修复便签', JSON.stringify(saved))
  check('无标题修复提醒用正文第一行代替标题', T.fixAskText({ id: 'f9', page: 'home.html', detail: '把按钮右移 8px' }, t).includes('把按钮右移 8px'))
  check('点选元素的按钮加了强调样式（描边 + 主题底色 + 图标），两个编辑器点选后都会展开高级',
    src.includes('.ddp .ddp-stickies .ddp-sticky-edit .ddp-sticky-pick{box-sizing:border-box;width:100%;height:34px') &&
    src.includes('border:1px solid var(--dd-acc);border-radius:8px;background:var(--dd-acc-bg)') &&
    (src.match(/open: advOpen/g) || []).length === 2 && (src.match(/setAdvOpen\(true\)/g) || []).length >= 2)
}

// ── 便签：并发编辑、草稿归属、AI 修复状态 / 历史 / 收起 ──
{
  const T = mod._test, t = T.makeT(T.ZH)
  const initialNote = { id: 'home-01', n: 1, page: 'home.html', title: '旧标题', detail: '原文', state: 'paid', type: 'rule', legacy: { tone: 'warm' }, customEmpty: '', customList: [] }
  let saved = []
  let mode = 'conflict'
  const props = {
    t, notes: [initialNote], sel: '', width: 310, onFocus: () => {},
    states: [{ name: 'paid', label: '已付款' }, { name: 'default', label: '默认' }], stateName: 'paid',
    allNotes: [initialNote], pageKey: 'home.html', version: 'v1',
    onSave: async (list, label, sig) => { saved.push({ list, label, sig }); return mode === 'conflict' ? { ok: false, reason: 'changed' } : { ok: true } },
  }
  const box = { states: [], at: 0 }, refs = []
  const render = () => {
    const prev = [keptRefs, keptAt]
    box.at = 0; hookRun = box; keptRefs = refs; keptAt = 0
    try { return T.StickyNotes(props) } finally { hookRun = null; [keptRefs, keptAt] = prev }
  }
  const titleInput = (tree) => findEl(tree, (el) => el.type === 'input' && el.props['aria-label'] === '标题')
  let tree = render()
  findEl(tree, (el) => el.type === 'button' && text(el) === '修改').props.onClick({ stopPropagation() {} })
  tree = render()
  titleInput(tree).props.onChange({ target: { value: '窗口 A 的草稿' } })
  tree = render()
  // 另一个窗口刚保存完，这一侧轮询到了新版本、新内容；草稿还没提交。
  props.version = 'v2'
  props.allNotes = [{ ...initialNote, title: '窗口 B 刚保存的' }]
  props.notes = [{ ...initialNote, title: '窗口 B 刚保存的' }]
  tree = render()
  check('并发：别的窗口更新后，正在编辑的草稿不被轮询冲掉', titleInput(tree).props.value === '窗口 A 的草稿')
  // 页面 / state 都切走，草稿仍应属于开始编辑时的 home.html · paid。
  props.pageKey = 'detail.html'
  props.stateName = 'default'
  props.notes = []
  tree = render()
  let done = findEl(tree, (el) => el.props?.className === 'ddp-sticky-edit').props.onSubmit({ preventDefault() {} })
  if (done && typeof done.then === 'function') await done
  const first = saved[0]
  const firstNote = first && first.list.find((x) => x.id === 'home-01')
  check('并发：第一次保存沿用开始编辑时的版本基准，不拿轮询后的新签名覆盖别人',
    !!first && first.sig === 'v1' && firstNote && firstNote.title === '窗口 A 的草稿' && firstNote.page === 'home.html' && firstNote.state === 'paid')
  tree = render()
  check('并发：冲突后草稿原样保留，并明确提示仍在草稿里 / 再存会覆盖最新版本',
    titleInput(tree)?.props.value === '窗口 A 的草稿' && /草稿/.test(text(tree)) && /覆盖|冲突/.test(text(tree)), text(tree))
  check('数据兼容：条目里不认识的合法字段（含空字符串 / 空数组）跟着保留',
    firstNote && firstNote.legacy?.tone === 'warm' && firstNote.customEmpty === '' && Array.isArray(firstNote.customList), JSON.stringify(firstNote))
  mode = 'ok'
  tree = render()
  done = findEl(tree, (el) => el.props?.className === 'ddp-sticky-edit').props.onSubmit({ preventDefault() {} })
  if (done && typeof done.then === 'function') await done
  tree = render()
  check('并发：用户确认重存时改用最新版本基准并保留原归属，保存成功后草稿关闭',
    saved[1] && saved[1].sig === 'v2' && saved[1].list.find((x) => x.id === 'home-01')?.title === '窗口 A 的草稿' &&
    saved[1].list.find((x) => x.id === 'home-01')?.page === 'home.html' && !findEl(tree, (el) => el.props?.className === 'ddp-sticky-edit'),
    JSON.stringify(saved[1]))
}
{
  const T = mod._test, t = T.makeT(T.ZH)
  let saved = null
  const props = {
    t, notes: [], sel: '', width: 310, onFocus: () => {}, states: [{ name: 'paid', label: '已付款' }, { name: 'default', label: '默认' }],
    stateName: 'paid', allNotes: [], pageKey: 'home.html', version: 'v1',
    onSave: async (list, label, sig) => { saved = { list, label, sig }; return { ok: true } },
  }
  const box = { states: [], at: 0 }, refs = []
  const render = () => {
    const prev = [keptRefs, keptAt]
    box.at = 0; hookRun = box; keptRefs = refs; keptAt = 0
    try { return T.StickyNotes(props) } finally { hookRun = null; [keptRefs, keptAt] = prev }
  }
  const rawFind = (el, ok) => {
    if (el == null || el === false || typeof el !== 'object') return null
    if (Array.isArray(el)) { for (const x of el) { const r = rawFind(x, ok); if (r) return r } return null }
    if (ok(el)) return el
    return rawFind(el.children, ok) || rawFind(el.props?.children, ok)
  }
  let tree = render()
  findEl(tree, (el) => el.type === 'button' && text(el) === '新增便签').props.onClick()
  tree = render()
  findEl(tree, (el) => el.type === 'input' && el.props['aria-label'] === '标题').props.onChange({ target: { value: '跨页草稿' } })
  const rich = rawFind(tree, (el) => el.type === T.NoteRichEditor && el.props?.ariaLabel === '详细说明')
  rich.props.onChange('正文')
  tree = render()
  // 没提交就切到别的页面和标签页。
  props.pageKey = 'detail.html'
  props.stateName = 'default'
  tree = render()
  check('草稿归属：跨页面 / state 后表单还在，并标出它仍属于原来的页面和标签页',
    findEl(tree, (el) => el.type === 'input' && el.props['aria-label'] === '标题')?.props.value === '跨页草稿' &&
    text(tree).includes('home.html') && text(tree).includes('paid'))
  const done = findEl(tree, (el) => el.props?.className === 'ddp-sticky-edit').props.onSubmit({ preventDefault() {} })
  if (done && typeof done.then === 'function') await done
  const added = saved && saved.list[saved.list.length - 1]
  check('草稿归属：在别的页面保存新增便签，仍写回开始编辑时的页和 state，且用当时的版本基准',
    !!added && added.page === 'home.html' && added.state === 'paid' && saved.sig === 'v1', JSON.stringify(saved))
}
{
  const T = mod._test, t = T.makeT(T.ZH)
  const fix = (o) => ({ id: 'f1', page: 'home.html', detail: '改这里', status: 'open', ...o })
  const openA = fix({ id: 'f1' }), openB = fix({ id: 'f2', state: 'paid' })
  const draft = fix({ id: 'f3', status: 'draft', detail: '已经在聊天草稿里' })
  const sent = fix({ id: 'f4', status: 'sent', detail: '真的发出去了' })
  const resolved = fix({ id: 'f5', status: 'resolved', detail: '旧的历史修复' })
  const all = [openA, openB, draft, sent, resolved, fix({ id: 'f6', page: 'other.html' })]
  let sentAll = null, collapsed = 0
  const base = {
    t, notes: [openA, openB, draft, sent], allNotes: all, sel: '', width: 310, onFocus: () => {},
    states: [{ name: 'paid', label: '已付款' }, { name: 'default', label: '默认' }], stateName: '', pageKey: 'home.html',
    onSend: async () => true, onSendAll: async (list) => { sentAll = list; return true }, onCollapse: () => { collapsed++ },
  }
  const tree = T.FixNotes(base)
  const txt = text(tree)
  check('AI 修复状态：待修 / 已加入草稿 / 已发 AI 三种标签分得清',
    txt.includes('待修') && txt.includes('已加入草稿') && txt.includes('已发 AI') && txt.includes('再发一次'))
  check('历史记录能在侧栏查看，且不混进待处理列表 / 不影响新建',
    txt.includes('历史记录（1）') && txt.includes('旧的历史修复') && !findEl(tree, (el) => el.type === 'button' && text(el) === '新增修复')?.props.disabled)
  const bulk = findEl(tree, (el) => el.type === 'button' && /ddp-fix-all/.test(el.props?.className || ''))
  check('批量发送范围写明本页全部标签页的待修，未加入草稿 / 已发 / 历史 / 别的页不重复算',
    !!bulk && text(bulk) === '本页全部让 AI 修（2）' && txt.includes('范围') && txt.includes('全部标签页') && txt.includes('2 条'))
  if (bulk) bulk.props.onClick()
  await new Promise((r) => setTimeout(r, 0))
  check('点批量后交给 onSendAll 的只有那两条待修（open）', Array.isArray(sentAll) && sentAll.map((x) => x.id).join() === 'f1,f2')
  const hide = findEl(tree, (el) => el.type === 'button' && el.props['aria-label'] === '收起便签')
  check('便签栏有用户可点的收起入口，点了交给外层记住用户选择', !!hide && (hide.props.onClick({ stopPropagation() {} }), collapsed === 1))
  const sTree = T.StickyNotes({ ...base, errors: [] })
  check('说明便签栏也有同样的收起入口',
    !!findEl(sTree, (el) => el.type === 'button' && el.props['aria-label'] === '收起便签'))
}
{
  const T = mod._test, t = T.makeT(T.ZH)
  const bank = new Map()
  let saved = null
  const props = {
    t, notes: [], sel: '', width: 310, onFocus: () => {}, states: [{ name: 'paid', label: '已付款' }], stateName: 'paid',
    allNotes: [], pageKey: 'home.html', version: 'v1', draftBank: bank, draftKey: 'design-a|note-drafts|notes',
    onSave: async (list, label, sig) => { saved = { list, label, sig }; return { ok: true } },
  }
  const render = () => {
    const box = { states: [], at: 0 }, refs = []
    const prev = [keptRefs, keptAt]
    box.at = 0; hookRun = box; keptRefs = refs; keptAt = 0
    try { return T.StickyNotes(props) } finally { hookRun = null; [keptRefs, keptAt] = prev }
  }
  const rawFind = (el, ok) => {
    if (el == null || el === false || typeof el !== 'object') return null
    if (Array.isArray(el)) { for (const x of el) { const r = rawFind(x, ok); if (r) return r } return null }
    if (ok(el)) return el
    return rawFind(el.children, ok) || rawFind(el.props?.children, ok)
  }
  let tree = render()
  findEl(tree, (el) => el.type === 'button' && text(el) === '新增便签').props.onClick()
  tree = render()
  findEl(tree, (el) => el.type === 'input' && el.props['aria-label'] === '标题').props.onChange({ target: { value: '收起再回来还在' } })
  rawFind(tree, (el) => el.type === T.NoteRichEditor && el.props?.ariaLabel === '详细说明').props.onChange('正文')
  tree = render()
  // 收起便签栏会让组件卸载；再展开时从草稿库取回，仍归原页 / state，版本基准没变。
  tree = render()
  check('草稿跨卸载仍在：收起 / 换去画布再回来，表单内容、归属和版本基准都保留',
    findEl(tree, (el) => el.type === 'input' && el.props['aria-label'] === '标题')?.props.value === '收起再回来还在' &&
    findEl(tree, (el) => el.props?.className === 'ddp-sticky-edit'))
  const done = findEl(tree, (el) => el.props?.className === 'ddp-sticky-edit').props.onSubmit({ preventDefault() {} })
  if (done && typeof done.then === 'function') await done
  check('草稿跨卸载保存：仍写回原页 / state 和原版本，成功后草稿库清空',
    saved && saved.list[0].page === 'home.html' && saved.list[0].state === 'paid' && saved.sig === 'v1' && bank.size === 0,
    JSON.stringify(saved))
}
{
  const T = mod._test
  let w = { phase: 'plain', inFlight: [] }
  const item = { ids: ['f1'], text: '〔修复便签 f1〕改这里\n- 说明：旧正文' }
  let step = T.fixSendStep(w, { phase: 'plain', draft: item.text }, [item])
  check('AI 修复发送跟踪：只放进聊天草稿还不算已发送（此时状态还是 draft）',
    step.sent.length === 0 && step.watch.phase === 'plain')
  step = T.fixSendStep(step.watch, { phase: 'sending', draft: item.text }, [item])
  check('AI 修复发送跟踪：输入框真正进入 sending 时记住这次候选', step.sent.length === 0 && step.watch.inFlight.length === 1)
  step = T.fixSendStep(step.watch, { phase: 'plain', draft: item.text }, [item])
  check('AI 修复发送跟踪：发送失败 / 草稿还在时不能误算已发', step.sent.length === 0 && step.watch.inFlight.length === 0)
  step = T.fixSendStep(step.watch, { phase: 'sending', draft: item.text }, [item])
  const sentStep = T.fixSendStep(step.watch, { phase: 'plain', draft: '' }, [item])
  check('AI 修复发送跟踪：Host 接受、草稿清掉后才算实际发送', sentStep.sent.length === 1 && sentStep.sent[0] === item)
  let edited = T.fixSendStep({ phase: 'plain', inFlight: [] }, { phase: 'sending', draft: '〔修复便签 f1〕改这里\n- 说明：我改了一下正文' }, [item])
  const editedSent = T.fixSendStep(edited.watch, { phase: 'plain', draft: '' }, [item])
  check('AI 修复发送跟踪：发送前顺手改了提示正文，开头一行还在也能认出实际发送',
    edited.watch.inFlight.length === 1 && editedSent.sent.length === 1)
  const falseHit = T.fixSendStep({ phase: 'plain', inFlight: [] }, { phase: 'sending', draft: '请检查 f12 的样式' }, [item])
  const prefixHit = T.fixSendStep({ phase: 'plain', inFlight: [] }, { phase: 'sending', draft: '〔修复便签 fix-10〕改这里\n- 说明：旧正文' },
    [{ ids: ['fix-1'], text: '〔修复便签 fix-1〕改这里\n- 说明：旧正文' }])
  check('AI 修复发送跟踪：f12 不会误中 f1，fix-10 也不会误中 fix-1', falseHit.watch.inFlight.length === 0 && prefixHit.watch.inFlight.length === 0)
  const batchHead = '〔本页修复便签 home.html〕这一页有 2 条待修'
  const batchA = { ids: ['a', 'b'], marker: batchHead, text: batchHead + '\n1) id: a\n2) id: b' }
  const batchB = { ids: ['c', 'd'], marker: batchHead, text: batchHead + '\n1) id: c\n2) id: d' }
  const batchStuck = T.fixSendStep({ phase: 'plain', inFlight: [] }, { phase: 'sending', draft: batchB.text }, [batchA, batchB])
  check('AI 修复发送跟踪：同页同数量的另一批批量提示，不会把旧的同首行 pending 一起算发送',
    batchStuck.watch.inFlight.length === 1 && batchStuck.watch.inFlight[0] === batchB)
  const batchSent = T.fixSendStep(batchStuck.watch, { phase: 'plain', draft: '' }, [batchA, batchB])
  check('AI 修复发送跟踪：批量发送只把这一批（不是同页旧批）记为 sent', batchSent.sent.length === 1 && batchSent.sent[0] === batchB)
}
{
  const T = mod._test
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const values = new Map()
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (k) => values.get(k) ?? null, setItem: (k, v) => values.set(k, String(v)) } })
  try {
    check('便签栏默认展开，用户收起 / 展开的选择按设计记住',
      T.railHiddenOf('design-a') === false && T.railHiddenOf('design-b') === false &&
      (T.rememberRailHidden('design-a', true), T.railHiddenOf('design-a') === true && T.railHiddenOf('design-b') === false) &&
      (T.rememberRailHidden('design-a', false), T.railHiddenOf('design-a') === false))
  } finally {
    if (original) Object.defineProperty(globalThis, 'localStorage', original)
    else delete globalThis.localStorage
  }
}

// Maintainer regression: the element picker is asynchronous. Its list and revision
// must both come from the render that started the pick, for both note types.
{
  const T = mod._test, t = T.makeT(T.ZH)
  for (const C of [T.StickyNotes, T.FixNotes]) {
    const note = { id: 'one', page: 'a.html', title: 'one', detail: 'one', status: 'open' }
    const other = { id: 'two', page: 'a.html', title: 'old', detail: 'two', status: 'open' }
    let picker, call, disk = [note, other], version = 'v1'
    const props = {
      t, pageKey: 'a.html', version, width: 310, notes: disk, allNotes: disk, sel: '', onFocus() {},
      onPickElement: fn => picker = fn,
      onSave: async (list, label, sig) => {
        call = { sig, label }
        if (sig !== version) return { ok: false, reason: 'changed' }
        disk = list
        return { ok: true }
      },
    }
    const tree = C(props)
    const link = findEl(tree, el => el.type === 'button' && text(el) === t('anLink'))
    link?.props.onClick({ stopPropagation() {} })
    disk = [note, { ...other, title: 'new' }, { ...other, id: 'three' }]
    version = 'v2'
    if (picker) await picker({ selector: '.button', text: 'Button' })
    check('关联便签并发：旧列表必须带旧版本，不能覆盖另一个窗口的修改和新增', !!picker && call?.sig === 'v1' &&
      disk[1].title === 'new' && disk.some(a => a.id === 'three') && !disk[0].selector, JSON.stringify(call))
  }
}

// Maintainer regression: the actual note file transaction can be busy, or a
// different design can be displayed at acceptance. Only retry status writes;
// the already-accepted chat submission is never repeated.
{
  const { createTracker, parseTarget } = await import('../lib/core.js')
  const { readFixNotes, saveFixNotes } = await import('../lib/fix-notes.js')
  const os = await import('node:os'), path = await import('node:path')
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'note-ack-test-'))
  try {
    const T = mod._test
    const dirs = ['a', 'b'].map(name => path.join(base, name))
    for (const dir of dirs) {
      fs.mkdirSync(dir)
      fs.writeFileSync(path.join(dir, 'home.html'), '<p>test</p>')
      const r = saveFixNotes(dir, [
        { id: 'f1', page: 'home.html', detail: 'change', status: 'draft' },
        { id: 'f2', page: 'home.html', detail: 'unrelated', status: 'open' },
        { id: 'f3', page: 'home.html', detail: 'already done', status: 'resolved' },
      ])
      if (!r.ok) throw Error('test fixture ' + JSON.stringify(r))
    }
    const sid = 's'
    const tracker = createTracker({ open: async () => ({ origin: 'http://127.0.0.1:9' }) })
    const open = async dir => { await tracker.setTarget(sid, parseTarget(path.join(dir, 'home.html')), { source: 'user' }); return tracker.snapshot(sid).targetKey }
    const A = await open(dirs[0]), B = await open(dirs[1]); await open(dirs[0])
    const journal = T.createFixStatusJournal(), session = { journal, pending: [], watch: { phase: '', inFlight: [] } }
    const message = { ids: ['f1', 'f3'], text: 'fix f1 and f3', target: A }
    session.pending.push(message)
    T.observeFixSend(session, { phase: 'sending', draft: message.text })
    T.observeFixSend(session, { phase: 'plain', draft: message.text })
    check('拒绝发送仍保留草稿，不能产生已发回执', !await journal.flush(A, () => { throw Error('unexpected write') }))
    T.observeFixSend(session, { phase: 'sending', draft: message.text })
    await open(dirs[1])
    T.observeFixSend(session, { phase: 'plain', draft: '' })
    check('换设计后收到发送确认：不会写到当前的 B', !await journal.flush(B, () => { throw Error('wrong target') }) &&
      readFixNotes(dirs[1]).list[0].status === 'draft')
    await open(dirs[0])
    let stale = readFixNotes(dirs[0]), writes = []
    const edited = stale.list.map(({ n, ...a }) => ({ ...a, detail: a.id === 'f2' ? 'edited elsewhere' : a.detail }))
    if (!saveFixNotes(dirs[0], edited, stale.sig).ok) throw Error('fixture edit')
    const write = async batch => {
      const cur = stale || readFixNotes(dirs[0]); stale = null
      const next = T.fixStatusList(cur, batch)
      if (!next) return { ok: true }
      const r = tracker.editDir(sid, root => saveFixNotes(root, next, cur.sig), 'status', dirs[0], undefined,
        { targetKey: A, allowSingleFile: true })
      writes.push(r.reason || 'ok')
      return r
    }
    check('收到确认后发生并发修改：首次补记拒绝，回执仍可重试', !await journal.flush(A, write) && writes[0] === 'changed')
    tracker.observe(sid, { type: 'turn/start', time: Date.now(), data: { turn: 1 } })
    check('模型已开始工作：busy 不丢回执', !await journal.flush(A, write) && writes[1] === 'busy')
    tracker.observe(sid, { type: 'turn/end', time: Date.now(), data: { reason: { kind: 'completed' } } })
    check('回到原设计且空闲后只补记，保留并行编辑、已解决状态和 B 的数据',
      await journal.flush(A, write) && writes.join() === 'changed,busy,ok' &&
      readFixNotes(dirs[0]).list.map(a => a.status).join() === 'sent,open,resolved' &&
      readFixNotes(dirs[0]).list[1].detail === 'edited elsewhere' && readFixNotes(dirs[1]).list[0].status === 'draft')
    check('成功才移除回执：以后轮询不会重复写', !await journal.flush(A, write) && writes.length === 3 && session.pending.length === 0)
    // A later request appended while an earlier status transaction is still returning must survive that response.
    journal.put(A, ['f1'], 'draft')
    let release
    const old = journal.flush(A, () => new Promise(res => release = res))
    journal.put(A, ['f1'], 'sent')
    release({ ok: true }); await old
    let pending
    check('新的已发回执不会被旧的草稿写入回包清掉', await journal.flush(A, batch => { pending = batch; return { ok: true } }) &&
      pending[0].status === 'sent')
  } finally { fs.rmSync(base, { recursive: true, force: true }) }
}

// Actual element-action handler: a deliberate add-note/fix command must
// reveal the previously-collapsed rail and select the appropriate editor.
{
  const start = src.indexOf('      const onSelAct = (act) => {')
  const end = src.indexOf("        if (act === 'text' &&", start)
  const build = new Function('env', "with(env){" + src.slice(start,end) + "\n}; return onSelAct;}")
  for (const kind of ['note','fix']) {
    let hidden = true, tab, seed
    const handler = build({ selBarR:{ current:{ payload:{ kind:'element', selector:'.item', text:'item' }, sc:{ key:'a.html' } } },
      anOn:true, setSelBar(){}, setPicking(){}, setTextEdit(){}, setStyleEdit(){},
      setRailHidden:x=>hidden=x, setRailTab:x=>tab=x, setNoteSeed:x=>seed=x,
      noteSeedSeq:{current:0}, railPageKey:'a.html', railState:'paid', anchorLabelFromPick:x=>x.text })
    handler(kind)
    check('收起侧栏后从元素操作条新增便签会重新展开对应编辑器', !hidden && tab === (kind === 'fix' ? 'fix' : 'notes') &&
      seed?.kind === kind && seed?.pageKey === 'a.html' && seed?.stateName === 'paid' && seed?.selector === '.item')
  }
}

console.log(`\n${pass} 通过，${fail} 失败`)
process.exit(fail ? 1 : 0)
