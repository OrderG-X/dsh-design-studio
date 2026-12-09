/**
 * 客户端冒烟测试（不用开 DSH）：
 *   node test/test-client.mjs
 *
 * 用假的 __ModuleLoader__ / react / ctx 把 lib/client.js 跑一遍：标签页类型、标签页内容、标题栏按钮都注册上；
 * 自动弹出只在这个会话正显示时生效；选中内容整理成的文字格式对。
 */
import fs from 'node:fs'
import { versionAction } from '../lib/edits.js'
import { readDropFolder } from '../lib/drop-folder.js'
import { STYLE_PROPS as STYLE_PROPS_CORE } from '../lib/core.js'

const src = fs.readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8')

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
check('首页：顶上三个页签「首页 / 素材库 / 我的」，首页选中', barTabs.length === 3 && barTabs[0].props['aria-selected'] === true && barTabs.map(text).join(',') === '首页,素材库,我的', barTabs.map(text).join(','))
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
    const filters = el => el.props?.className === 'asset-inline-filters' || el.props?.className === 'asset-menu-filters'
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
      check('宽栏的筛选芯片在吸顶栏外面，紧跟在它下面一起滚', at >= 0 && kids[at + 1]?.props?.className === 'asset-inline-filters' &&
        !kids[at].children.flat().some(el => el?.props?.className === 'asset-inline-filters'))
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
    // 首次市场请求失败（d=null, err 非空）时，风格页选项菜单仍保留刷新重试入口（tip 为「排序和刷新」而非仅「排序」）
    mod._test.marketStore.v = null
    const view = LibraryView({ t: makeT({}), tab: 'styles', nav: navOf() })
    const browser = findEl(view, el => el.props?.className === 'ddp-assetbrowser')
    const bar = browser.children.flat().find(el => el?.props?.className?.includes?.('ddp-mkbar'))
    const opts = bar?.children?.flat?.().find(el => typeof el?.type === 'function' && el.type.name === 'AssetOptions')
    const withErr = opts.type({ ...opts.props, catalog: { d: null, err: 'network', busy: false, load: () => {} } })
    const noCat = opts.type({ ...opts.props, catalog: null })
    const errTip = withErr.children[0]?.props?.['data-tip'] || ''
    const plainTip = noCat.children[0]?.props?.['data-tip'] || ''
    check('首次市场请求失败时，风格页选项菜单仍保留刷新重试入口', errTip.includes('排序和刷新') && plainTip.includes('排序') && !plainTip.includes('刷新'), JSON.stringify({ errTip, plainTip }))
  }
  check('二级栏吸顶停在原位，滚动后才铺毛玻璃底线且不左右撑出横向溢出；筛选菜单受滚动区高度约束可滚；回到顶部藏起时不可聚焦',
    /\.ddp-lib>\.bd>:is\(\.ddp-assetbrowser,\.ddp-mine-content\)>\.ddp-mkbar\{position:sticky;top:0;/.test(STYLE) &&
    /\.ddp-lib>\.bd>:is\(\.ddp-assetbrowser,\.ddp-mine-content\)>\.ddp-mkbar::after\{[^}]*inset:calc\(-1px - var\(--bd-pt,0px\)\) 0 -8px;/.test(STYLE) &&
    /\.ddp-lib>\.bd\[data-scrolled\][^{]*\.ddp-mkbar::after\{opacity:1;pointer-events:auto\}/.test(STYLE) &&
    /\.ddp-mkbar \.asset-options \.ddp-menu\{[^}]*max-height:[^}]*--bd-h[^}]*overflow-y:auto[^}]*overscroll-behavior:contain/.test(STYLE) &&
    /\.ddp-totop\{[^}]*visibility:hidden[^}]*transition:[^}]*var\(--dd-d2\)/.test(STYLE) && /\.ddp-totop\.on\{[^}]*visibility:visible/.test(STYLE) &&
    !/asset-inline-filters\{[^}]*sticky/.test(STYLE))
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
const types = []
findEl(initial, el => { if (el.props?.['data-kind']) types.push(el.props['data-kind']); return false })
check('新建先列常用类型并提供更多类型', types.join() === mod._test.ASK_KINDS.slice(0,6).join() && !!findEl(initial, el => el.props?.className?.includes('new-more-types')))
check('初始选中网页、默认尺寸 1280×800（收成一行）和让 AI 挑，可加入对话', !!findEl(initial, el => el.props?.['data-kind'] === 'web' && el.props['aria-pressed']) &&
  text(findEl(initial, el => el.props?.className?.startsWith?.('new-sizeline'))) === '默认尺寸 1280×800改尺寸' && text(initial).includes('让 AI 挑') &&
  !!findEl(initial, el => el.type === 'button' && !el.props.disabled && text(el) === '加入对话'))
const plusGroups = findComp(bar, 'HomeMore').props.groups
const plusNames = plusGroups.flatMap(([, items]) => items.map(x => x[1]))
check('首页顶栏「＋」去掉重复的新建，分「打开」「其他」两组', plusGroups.map(([name, items]) => name + '：' + items.map(x => x[1]).join(' / ')).join(' ｜ ') ===
  '打开：打开 HTML… / 打开设计文件夹 / 打开现有项目 / 导入设计包（zip） ｜ 其他：参考图… / 设计规范… / 无头浏览器 / 怎么用' && !plusNames.includes('新建设计'), plusNames.join(' '))
// 新建瘦身：首屏只露类型 → 同类型模板 → 风格 → 一行尺寸 → 更多选项；尺寸、存放位置、参考图点开才出，填过的自动展开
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
  const order = []
  const body = findEl(initial, el => el.props?.className === 'new-body')
  for (const k of [body.children].flat(Infinity)) if (k && typeof k === 'object') order.push(k.props?.className || (k.type === 'section' ? text(k.children?.[0]).slice(0, 4) : k.type))
  check('新建首屏顺序：类型、风格、一行尺寸、一行「存到」、更多选项（目录没模板时不出模板行），没有文件夹输入和参考图', order.join() === '类型,风格,new-size,new-where,dd-bt ghost new-more' &&
    text(findEl(initial, el => el.props?.className === 'new-where')).startsWith('存到：默认（DSH 设计）') &&
    !findEl(initial, el => el.props?.className?.includes?.('new-sizes')) && !findEl(initial, el => el.type === 'input' && el.props['aria-label'] === '存放位置') &&
    !text(initial).includes(plusNames[4]) && findEl(initial, el => el.props?.className?.split?.(' ').includes('new-more'))?.props['aria-expanded'] === false, order.join())
  const render = liveOf(NewDesignForm, { ...openedForm.props, draft: { current: { kind: 'web' } } })
  let ui = render()
  findEl(ui, el => el.type === 'button' && text(el) === '改尺寸').props.onClick()
  findEl(ui, el => el.props?.className?.split?.(' ').includes('new-more')).props.onClick()
  ui = render()
  check('点「改尺寸」展开预设和自定义，点「更多选项」只露出参考图（存放位置不在这里了）',
    !!findEl(ui, el => el.type === 'button' && el.props['aria-pressed'] && el.props['aria-label'] === '默认 1280×800') &&
    !findEl(ui, el => el.type === 'input' && el.props['aria-label'] === '存放位置') && text(ui).includes(plusNames[4]) &&
    findEl(ui, el => el.type === 'button' && text(el) === '收起')?.props['aria-expanded'] === true)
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
  const kept = liveOf(NewDesignForm, { ...openedForm.props, draft: { current: { kind: 'app', customSize: '414x896', folder: '/Designs/Brand' } } })()
  const line = findEl(kept, el => el.props?.className?.startsWith?.('new-sizeline'))
  const keptWhere = findEl(kept, el => el.props?.className?.startsWith?.('dd-savewhere'))
  check('改过尺寸、填过存放位置的草稿：尺寸行高亮并展开，「存到」一行高亮写出文件夹名', line.props.className.includes(' on') && text(line).startsWith('尺寸 414×896') &&
    !!findEl(kept, el => el.props?.className?.includes?.('new-sizes')) && keptWhere.props.className.includes(' on') && text(keptWhere).startsWith('存到：Brand') &&
    findEl(kept, el => el.props?.className?.split?.(' ').includes('new-more'))?.props['aria-expanded'] === false)
  // 同类型模板：纯按上架时间新的在前（精选不再置顶），最多 4 张、不贴「精选」角标；点一张直接「用这个开始」并收起新建
  const T = mod._test
  const tpl = (id, kind, featured, added) => ({ id, type: 'template', kind, featured, added, title: { zh: '模板' + id, en: 'Tpl ' + id }, screens: ['a.html', 'b.html'], rev: '1' })
  T.marketStore.v = { keys: true, designs: [tpl('w1', 'web', false, '2026-11-01'), tpl('w2', 'web', true, '2026-10-01'), tpl('w3', 'web', false, '2026-11-20'),
    tpl('w4', 'web', true, '2026-11-02'), tpl('w5', 'web', false, '2026-09-01'), tpl('a1', 'app', true, '2026-11-03'), { id: 's1', type: 'system', kind: 'web', featured: true }], systems: [], styles: [] }
  try {
    check('同类型模板排序：只按上架时间新的在前（精选不置顶），最多 4 套，不混别的类型', T.kindTemplates(T.marketStore.v.designs, 'web').map(e => e.id).join() === 'w3,w4,w1,w2' &&
      T.kindTemplates(T.marketStore.v.designs, 'diagram').length === 0)
    const used = [], closed = []
    const tplForm = liveOf(NewDesignForm, { ...openedForm.props, draft: { current: { kind: 'web' } }, onUseTpl: (e, dest) => used.push(e.id + (dest ? '@' + dest : '')), onClose: v => closed.push(v) })
    const withTpl = tplForm()
    const cards = []
    findEl(withTpl, el => { if (el.props?.className === 'new-tpl') cards.push(el); return false })
    check('新建里选网页出 4 张同类型模板（按最新），排在类型和风格之间', cards.map(c => c.props['data-id']).join() === 'w3,w4,w1,w2' &&
      text(findEl(withTpl, el => el.props?.className === 'new-tpls')).startsWith('从模板开始') && cards[0].props['aria-label'].includes('预览「模板w3」'))
    check('新建模板小卡不贴「精选」角标', cards.every(c => !findEl(c, el => el.props?.className === 'pick')) && !('tplPickBadge' in T.ZH) && !('tplPickBadge' in T.EN))
    cards[1].props.onClick()
    const peeked = tplForm()
    const peek = [peeked.children].flat(Infinity).find(k => k && k.type === T.QuickPeek)
    check('点模板卡先开快速预览、不直接落地，新建面板还开着', used.join() === '' && closed.join() === '' && peek?.props.id === 'w4' && peek.props.list.map(e => e.id).join() === 'w3,w4,w1,w2' && peek.props.where.dest === '')
    await peek.props.onUseTpl(T.marketStore.v.designs[3], '/Work/Brand')
    check('预览里「用这个开始」才落地：带上「存到」改过的位置，新建面板收起（不还焦点）', used.join() === 'w4@/Work/Brand' && closed.join() === 'false')
    const failClosed = []
    let failRefsCleared = false
    const failForm = liveOf(NewDesignForm, { ...openedForm.props, onClose: (r) => failClosed.push(String(r)), setRefs: () => { failRefsCleared = true }, onUseTpl: async () => false })
    const failCard = findEl(failForm(), el => el.props?.className === 'new-tpl')
    failCard.props.onClick()
    const failPeek = [failForm().children].flat(Infinity).find(k => k && k.type === T.QuickPeek)
    await failPeek.props.onUseTpl(T.marketStore.v.designs[0], '/bad')
    check('预览里「用这个开始」失败时：不清空参考图、不关新建面板', !failRefsCleared && failClosed.length === 0)
    const diagram = liveOf(NewDesignForm, { ...openedForm.props, draft: { current: { kind: 'diagram' } }, onUseTpl: () => {} })()
    check('这类没有模板（路线图）时整块不出、不占位', !findEl(diagram, el => el.props?.className === 'new-tpls'))
  } finally { T.marketStore.v = null }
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
    grps.every(g => findEl(g, el => el.props?.className === 'mgh')) && typeof menu.props.onKeyDown === 'function' && items.length === 8 &&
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
      /const z = clampZ\(c\.z \* factor\)\r?\n\s*auto\.current = false\r?\n\s*zoomed\.current = true/.test(src) && /if \(type === 'pan'\) \{ auto\.current = false; setCam/.test(src))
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
}
{
  const { autoStyle, makeT, ZH } = mod._test
  const id = (text, kind) => (autoStyle(text, kind) || { id: null }).id
  check('自动风格：按题材挑卡', id('做一个城市民宿预订 App：首页推荐、房源详情、下单确认，三屏', 'app') === 'fresh' && id('奶茶店点单小程序：菜单、购物车、取餐码', 'miniprogram') === 'playful' && id('A landing page for an AI meeting-notes SaaS called Murmur', 'web') === 'tech' && id('A habit tracker app for runners: today, weekly stats, profile', 'app') === 'sport' && id('社区咖啡馆小程序', 'miniprogram') === 'retro',
    [id('做一个城市民宿预订 App', 'app'), id('奶茶店点单小程序', 'miniprogram'), id('SaaS', 'web'), id('runners', 'app'), id('社区咖啡馆小程序', 'miniprogram')].join())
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
check('标签：每种图标注册一个 @ 的来源，不出候选、不占菜单标题', sources.length === 13 && src0.name === 'dsh-design-studio' && sources.every((x) => x.name.startsWith('dsh-design-studio') && x.trigger === '@' && x.showGroupTitle === false) && new Set(sources.map((x) => x.name)).size === 13 && (await src0.candidates()).length === 0, sources.map((x) => x.name).join(','))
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
const { chipOf, makeT, ZH: LZ, EN: LE, formatCheck, formatTweaks, formatTpl, formatPrep } = mod._test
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
check('翻译：填进去的内容里有「{notes}」也原样保留', tZ('mkAsk', { path: '/d/project-{notes}/refs/m.png', where: 'home', notes: '' }).startsWith('〔标注〕/d/project-{notes}/refs/m.png\n这是'))
check('中文 / 英文翻译都拿得到', tZ('chipMark') === '标注图' && tE('chipMark') === 'Annotation' && LZ.chipOne === '1 个元素')
{
  // 两套文案一个不少，占位符也对得上（漏一边或写错 {名字} 时界面上会露出键名 / 花括号）
  const holes = (v) => [...String(v).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',')
  const zk = Object.keys(LZ).filter((k) => typeof LZ[k] === 'string')
  const ek = Object.keys(LE).filter((k) => typeof LE[k] === 'string')
  const miss = [...zk.filter((k) => !(k in LE)).map((k) => 'EN 缺 ' + k), ...ek.filter((k) => !(k in LZ)).map((k) => 'ZH 缺 ' + k)]
  const diff = new Set(['vMore']) // 故意不同：中文「等 {n} 个」、英文「and {rest} more」，调用时两个都给
  const bad = zk.filter((k) => k in LE && !diff.has(k) && holes(LZ[k]) !== holes(LE[k])).map((k) => `${k}: ${holes(LZ[k])} ≠ ${holes(LE[k])}`)
  check('中文 / 英文文案：键一个不少、占位符一致', !miss.length && !bad.length, [...miss, ...bad].slice(0, 10).join('\n'))
}
{
  // 每条文案都有人用（删功能时顺手删文案，别攒一堆没人用的）；拼出来的键按前缀放过
  const libSrc = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? libSrc(new URL(f.name + '/', d)) : /\.m?js$/.test(f.name) ? [fs.readFileSync(new URL(f.name, d), 'utf8')] : []))
  const lf = src.replace(/\r\n/g, '\n') // Windows 拉下来是 CRLF
  const zs = lf.indexOf('const ZH = {'), es = lf.indexOf('const EN = {'), ee = lf.indexOf('\n    }\n', es)
  const rest = [lf.slice(0, zs), lf.slice(ee), ...libSrc(new URL('../lib/', import.meta.url)).filter((x) => x !== src)].join('\n')
  const DYN = /^(ck|cd|ckOs|ckZone|ckEdge|ckWhen|ckWhat|ckFx|mkHow|anT|el|tkn|mkErr|zipWhy|pkNote|shGhErr|shSubErr)_|^styleW\d+$/
  const unused = Object.keys(LZ).filter((k) => typeof LZ[k] === 'string' && !DYN.test(k) && !new RegExp(`\\b${k}\\b`).test(rest))
  check('文案：每个键都有人用', !unused.length, unused.join(' '))
  // 同一套文案里一个键写了两次：后面那条悄悄盖掉前面的（#30 的「并排看全部状态」被风格卡的「全部」盖过）
  const dup = [[zs, es], [es, ee]].flatMap(([a, b]) => {
    const seen = new Set()
    return [...lf.slice(a, b).matchAll(/^ {6}([A-Za-z0-9_]+):/gm)].map((m) => m[1]).filter((k) => (seen.has(k) ? true : (seen.add(k), false)))
  })
  check('文案：同一套里没有重复的键', !dup.length, dup.join(' '))
}
const W = '文件：/d/home.html'
check('微调选项被模型移除后，仍可把草稿值加入对话', formatTweaks(tZ, [], { oldGap: 24 }).includes('oldGap → 24'))
const issue = { type: 'contrast', sel: 'p.tip', text: '小字', fg: '#cccccc', bg: '#ffffff', ratio: 1.6, size: 12 }
for (const [tt, lang] of [[tZ, '中文'], [tE, '英文']]) {
  const cases = [
    ['mark', 'chipMark', tt('mkAsk', { path: '/d/refs/markup-home.png', where: 'home · menu', notes: tt('mkNotes', { notes: '「这里改大」' }) })],
    ['mark', 'chipMark', tt('mkAsk', { path: '/d/refs/markup-home.png', where: 'home', notes: '' })],
    ['text', 'chipText', tt('textAsk', { before: '去点单', after: '马上点（快）', where: W })],
    ['style', 'chipStyle', formatStyleAsk(tt, sty, { target: { kind: 'file', file: '/d/home.html', root: '/d' } })],
    ['layers', 'chipVariant', tt('variantText', { name: '首页', b: 'home', where: W })],
    ['layers', 'chipDir', tt('pickText', { name: '首页 B', where: W, others: 'home.html、home-c.html', base: 'home' })],
    ['layers', 'chipDir', tt('pickKeep', { name: '首页', where: W, others: 'home-b.html' })],
    ['check', 'chipCheck', formatCheck(tt, [{ label: '首页', url: 'http://127.0.0.1:9/home.html', issues: [issue, { ...issue, sel: 'h1' }] }, { label: '菜单', url: 'http://127.0.0.1:9/menu.html', issues: [issue] }], fileSt)],
    ['code', 'chipCode', tt('hoText', { fw: 'React + Vite', dest: '/d/app', scope: tt('lang') === 'en' ? 'All screens' : '全部屏', key: 'react', only: '', check: tt('hoCheck') })],
    ['code', 'chipCode', tt('hoText', { fw: tt('hoFlutter'), dest: '/d/fl', scope: tt('lang') === 'en' ? 'All screens' : '全部屏', key: 'flutter', only: '', check: tt('hoCheckFlutter') })],
    ['folder', 'chipEditProj', tt('projEditText', { dir: '/d/my-react-app', fw: 'React + Vite' })],
    ['folder', 'chipEditProj', tt('projWeappText', { dir: '/d/my-weapp', fw: tt('hoWeapp') })],
    ['folder', 'chipEditProj', tt('projEmbedText', { dir: '/d/my-lvgl', fw: tt('hoLvgl') })],
    ['folder', 'chipEditProj', tt('projFlutterText', { dir: '/d/my-flutter', fw: tt('hoFlutter') })],
    ['folder', 'chipEditProj', tt('projNativeText', { dir: '/d/my-rn', fw: 'React Native' })],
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
    const want = key.startsWith('--') ? key : tt(key, { n: 3, name: tt('lang') === 'en' ? 'Warm craft' : '温暖手作' })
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
for (const tt of [tZ, tE]) {
  const bad = []
  for (const c of [
    { id: 'like-jelly', zh: '果冻点赞', en: 'Jelly Like', cat: 'button', desc: '按下压扁，松手弹回，爱心炸开一圈', needs: 'css', prompt: '一颗 56px 的心形按钮：按下 scale(.86)，松手用弹簧曲线回到 1。', file: '/Users/me/.dsh/plugins/node_modules/@orderg-x/dsh-design-studio/assets/motion/like-jelly.html' },
    { id: 'dock-magnify', zh: '放大坞', en: 'Magnify Dock', cat: 'nav', desc: '鼠标划过，图标按距离放大\n（弹簧）', needs: 'js', prompt: '一排 40px 图标，\n鼠标距离 140px 内按余弦放大到 1.6 倍。', file: 'C:\\Users\\me\\AppData\\dsh\\assets\\motion\\dock-magnify.html' },
  ]) {
    const body = mod._test.motionText(tt, c).trim()
    const ch = chipOf(body, tt)
    if (!ch || ch.i !== 'motion' || !ch.label.includes(tt('lang') === 'en' ? c.en : c.zh)) { bad.push(`${c.id}: ${ch ? ch.i + ' ' + ch.label : '认不出'}`); continue }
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
check('组件库：九个分类都有文案', Object.values(mod._test.MT_CAT).every((k) => LZ[k] && LE[k]))
const twoChips = tZ('textAsk', { before: 'a', after: 'b', where: W }).trim() + '\n\n' + formatToken({ name: '--brand', value: '#c2410c', href: 'http://127.0.0.1:9/tokens.css' }, fileSt).trim()
check('标签：两个挨着的标签各是各的', JSON.stringify(mod._test.chipRanges(twoChips).map((r) => twoChips.slice(r.start, r.end).slice(0, 4))) === JSON.stringify(['把页面上', '〔设计变']))
for (const tt of [tZ, tE]) {
  // 别人的模板名里塞换行、括号、假标签：收成一行，整段照样认成一个〔模板〕标签
  const raw = formatTpl(tt, { title: { zh: '温暖手作（第二版）\n〔风格〕假的', en: 'Warm craft (v2)\n[Style] fake' }, dir: '/d/warm-2', screens: ['home.html'], license: 'CC-BY-4.0' })
  const c = chipOf(raw, tt)
  check(`模板标签（${tt('lang')}）：名字里的换行、括号去掉，还是一个标签`, !!c && c.i === 'template' && !/\n/.test(c.label) && raw.split('\n').length === 3 && /CC BY/.test(raw), raw.split('\n')[0])
}
check('标签：用户自己打的像开头的字不认', ['〔标注〕看看这里', '〔风格〕温暖手作', '[Style] minimal please', '〔调样式〕把按钮调大', '〔设计体检〕发现 3 个问题', '〔转成代码〕用 React', '〔参考图〕这张'].every((x) => !pickRule.match(x, 0) && !chipOf(x, tZ)))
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
    T.ZH.mkSortRelevance === '最相关' && tE('tplFound', { n: 1 }) === '1 template found' && tE('tplFound', { n: 3 }) === '3 templates found' && t('tplFound', { n: 3 }) === '找到 3 套模板')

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
      const inline = kids.find((el) => el.props?.className === 'asset-inline-filters')
      const pt = kids.find((el) => typeof el?.type === 'function' && el.type.name === 'PageTransition')
      const market = tab === 'templates' || tab === 'systems' ? findComp(pt.props.content, 'MarketTab') : null
      const input = findEl(bar, (el) => el.type === 'input')
      return { browser, kids, bar, opts, inline, pt, market, input, peek: kids.find((el) => el.type === T.QuickPeek) }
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
  // 打开「筛选」菜单停在某一页（AssetOptions 的状态：开着、没点刷新、view），拿到菜单和 TplFacets 画出来的那一页
  const menuOf = (v, page = '') => {
    const box = { states: [true, false, page], at: 0 }
    let tree
    hookRun = box
    try { tree = v.opts.type(v.opts.props) } finally { hookRun = null }
    const pres = tree.children.flat().find((el) => el && typeof el.type === 'function')
    const menu = pres.children[0]
    const kids = menu.children.flat().filter(Boolean)
    const fe = kids.find((el) => el.type === T.TplFacets)
    return { box, tree, btn: tree.children[0], menu, kids, facets: fe ? fe.type(fe.props) : null }
  }
  const navWith = (x) => { const n = navOf(); n.filters.templates = { q: '', sort: 'new', filter: '', cats: [], style: '', dark: '', ...x }; return n }
  {
    // 窄栏（compact）：筛选芯片照样常驻在吸顶栏下面，不塞进菜单；菜单里是两级筛选（深浅 / 行业 / 风格）
    // 所有初值 false 的状态都当成 true：窄栏 compact、菜单开着
    const narrow = view(navOf(), { states: new Proxy([], { set: (a, k, v) => { a[k] = v === false ? true : v; return true } }) })
    const at = narrow.kids.indexOf(narrow.bar)
    check('窄栏也常驻类型筛选条：紧跟吸顶栏、不进图标菜单，菜单只放筛选', narrow.bar.props.className.includes('compact') && narrow.kids[at + 1] === narrow.inline &&
      !!findEl(narrow.inline, (el) => el.props?.className === 'ddp-swf1') && !('chips' in narrow.opts.props) && !!narrow.opts.props.facets && narrow.opts.props.compact === true)
    const wide = view(navOf())
    check('宽栏同样：吸顶栏下面一条筛选芯片，吸顶栏里没有', !wide.bar.props.className.includes('compact') && !!wide.inline && !findEl(wide.bar, (el) => el.props?.className === 'asset-inline-filters'))
    check('模板搜索框占位带例子，读屏名称仍是「搜索模板」', wide.input.props.placeholder === T.ZH.tplSearchHint && wide.input.props['aria-label'] === '搜索模板')
    const chips = findEl(wide.inline, (el) => el.props?.className === 'ddp-swf1').children.flat()
    check('筛选芯片是中性胶囊：不再一类一个颜色（没有 --c）', chips.length > 3 && chips.every((b) => !b.props.style))
  }
  {
    // 无搜索无条件：没有精选区，网格直接接在筛选芯片下面，按最新排；排序只剩「最新」一种，菜单里不列排序、按钮只叫「筛选」
    const v = view(navOf())
    check('无搜索无筛选：网格按上架时间新的在前（精选不置顶），排序只有「最新」', v.market.props.list.map((e) => e.id).join() === 'books,cafe,admin,pitch,ha,happy' &&
      !('featured' in v.market.props) && !v.market.props.found && v.opts.props.sorts.map(([k]) => k).join() === 'new' && v.opts.props.sort === 'new' && v.opts.props.badge === 0 && !v.opts.props.changed,
      JSON.stringify({ list: v.market.props.list.map((e) => e.id), sorts: v.opts.props.sorts }))
    const tree = v.market.type(v.market.props)
    const secs = allRaw(tree, (el) => el.type === 'section')
    const grids = allRaw(tree, (el) => typeof el.props?.className === 'string' && el.props.className.startsWith('ddp-assetgrid'))
    check('去掉「精选推荐」横滑区和「全部模板 共 N 套」标题：只有一个网格', secs.length === 0 && grids.length === 1 && grids[0].props.className === 'ddp-assetgrid' &&
      !text(tree).includes('精选') && !text(tree).includes('全部模板'), text(tree).slice(0, 40))
    const cards = allRaw(tree, (el) => el.type?.name === 'AssetCard')
    const cafe = cards.find((c) => c.props.id === 'cafe'), books = cards.find((c) => c.props.id === 'books')
    const dots = (c) => { const d = findRaw(c.props.extra, (el) => el.props?.className === 'asset-dots'); return d ? d.children.flat().map((i) => i.props.style.background) : [] }
    check('卡片副行「类型、行业、屏数」，不写许可和作者；要署名的另挂「署」小标', cafe.props.meta === '小程序，餐饮，3 屏' && !cafe.props.tag &&
      books.props.meta === '网页，零售电商，1 页' && books.props.tag?.type === 'abbr' && text(books.props.tag) === '署' && books.props.tag.props.title === '可商用，要署名', `${cafe.props.meta} / ${books.props.meta}`)
    check('卡片配色点最多 4 个、只认合法色值；精选卡也不贴「精选」角标', dots(cafe).join() === '#fff8f0,#2b1d14,#c2410c' &&
      cards.every((c) => !findRaw(c.props.extra, (el) => el.props?.className === 'asset-pick')) && !('hidePick' in cafe.props), dots(cafe).join())
    const sTree = view(navWith({ q: '咖啡' })).market
    const sCards = allRaw(sTree.type(sTree.props), (el) => el.type?.name === 'AssetCard')
    check('搜索结果里的精选卡同样没有「精选」角标', sCards.length === 2 && sCards.every((c) => !findRaw(c.props.extra, (el) => el.props?.className === 'asset-pick')))
    check('模板卡片不再直接渲染「用这个开始」按钮（点卡片先预览再开始）', !findEl(cafe, (el) => el.type === 'button' && el.props.className === 'put'))
    check('精选相关文案和排序名都删干净了', ['tplPickBadge', 'tplFeatured', 'tplAll', 'tplTotal', 'mkSortFeatured'].every((k) => !(k in T.ZH) && !(k in T.EN)) &&
      T.ZH.mkSortDefault === '默认' && T.EN.mkSortDefault === 'Default' && !/featured/i.test(src.slice(src.indexOf('function marketCard'), src.indexOf('function libraryNavigation'))))
    const m = menuOf(v)
    check('没得换排序：菜单里不列排序区，按钮显示「筛选」（不是「筛选与排序」）', text(m.btn).includes('筛选') && !text(m.btn).includes('排序') && m.btn.props['aria-label'].startsWith('筛选') &&
      !m.kids.some((el) => el.props?.className === 'asset-fh') && !m.kids.some((el) => el.props?.['aria-pressed'] !== undefined && el.type === 'button'), text(m.btn))
  }
  {
    // 有搜索词：默认最相关、显示「找到 N 套」；手动改过排序就按手动的，清空搜索后下次再搜还是最相关
    const nav = navWith({ q: '咖啡' })
    let v = view(nav)
    check('有搜索词：多出「最相关」并默认选它，按相关度排，顶上「找到 N 套模板」', v.opts.props.sorts.map(([k]) => k).join() === 'relevance,new' && v.opts.props.sort === 'relevance' &&
      v.market.props.list.map((e) => e.id).join() === 'cafe,books' && v.market.props.found === '找到 2 套模板' && !v.opts.props.changed)
    const m = menuOf(v)
    const sortBtns = m.kids.filter((el) => el.type === 'button' && el.props['aria-pressed'] !== undefined)
    check('有搜索词时菜单显示排序区「最相关 / 最新」，按钮叫「筛选与排序」', text(m.btn).includes('筛选与排序') && m.kids.some((el) => el.props?.className === 'asset-fh' && text(el) === '排序') &&
      sortBtns.map(text).join() === '最相关,最新' && sortBtns[0].props['aria-pressed'] === true, sortBtns.map(text).join())
    v.opts.props.setSort('new')
    v = view(nav)
    const manual = v.opts.props.sort === 'new' && v.market.props.list.map((e) => e.id).join() === 'books,cafe' && v.opts.props.changed
    v.input.props.onChange({ target: { value: '' } })
    v = view(nav)
    const cleared = v.opts.props.sort === 'new' && !v.opts.props.sorts.some(([k]) => k === 'relevance')
    v.input.props.onChange({ target: { value: '书' } })
    v = view(nav)
    check('搜索时手动改了排序就照手动的；清空搜索不留「最相关」，下次再搜又默认最相关', manual && cleared && v.opts.props.sort === 'relevance', JSON.stringify({ manual, cleared, sort: v.opts.props.sort }))
    nav.filters.templates = { q: '', sort: 'updated', filter: '' } // 旧版留下的「最近更新」、没有新字段
    v = view(nav)
    check('旧导航状态（sort=updated、没有 cats 等字段）回落到最新，不报错', v.opts.props.sort === 'new' && v.opts.props.badge === 0 && !!v.market)
    nav.filters.templates = { q: '', sort: 'featured', filter: '' } // 旧版留下的「推荐」
    v = view(nav)
    check('旧导航状态 sort=featured 也回落到最新', v.opts.props.sort === 'new' && v.opts.props.sorts.some(([k]) => k === v.opts.props.sort))
    const rs = [{ item: { id: 'a', added: '2026-01-01' }, score: 2 }, { item: { id: 'b', added: '2026-02-01' }, score: 2 }, { item: { id: 'c', updated: '2026-03-01' }, score: 1 }]
    check('排序函数：最新按上架时间（没写退回更新时间）；最相关同分按时间新的在前', [...rs].sort(T.marketSort('new')).map((r) => r.item.id).join() === 'c,b,a' &&
      [...rs].sort(T.marketSort('relevance')).map((r) => r.item.id).join() === 'b,a,c' && [...rs].sort(T.marketSort('featured')).map((r) => r.item.id).join() === 'c,b,a')
  }
  {
    // 风格页签：原来的「推荐」其实是 showcase.json 的手工顺序，改叫「默认」，行为不变；各页签默认排序不同，切页签不落空
    const nav = navOf()
    let v = view(nav, null, catalog, 'styles')
    check('风格页签排序「默认 / 名称」，默认选「默认」，导航状态记 default', v.opts.props.sorts.map(([k]) => k).join() === 'default,name' && v.opts.props.sort === 'default' &&
      nav.filters.styles.sort === 'default' && v.opts.props.sorts[0][1] === 'mkSortDefault' && !v.opts.props.changed)
    nav.filters.styles.sort = 'featured' // 旧版留下的
    v = view(nav, null, catalog, 'styles')
    check('风格页签旧状态 sort=featured 回落到「默认」', v.opts.props.sort === 'default')
    const sys = view(navOf(), null, catalog, 'systems')
    const sm = menuOf(sys)
    check('设计规范没搜索：排序只有「最新」，不列排序，按钮读「目录」并只放刷新', sys.opts.props.sorts.map(([k]) => k).join() === 'new' && sys.opts.props.sort === 'new' &&
      text(sm.btn).includes('目录') && !sm.kids.some((el) => el.type === 'button' && el.props['aria-pressed'] !== undefined) && sm.kids.some((el) => el.type === 'button' && text(el) === '刷新'), text(sm.btn))
    check('各页签默认排序：风格 default，模板 / 设计规范 new', T.defaultSort('styles') === 'default' && T.defaultSort('templates') === 'new' && T.defaultSort('systems') === 'new')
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
    // 叠加筛选：行业多选 + 深浅；0 个的芯片灰掉（正选着的不灰）；已选条件变成可删芯片；按钮带条件数
    const nav = navWith({ cats: ['saas', 'home'], dark: 'dark' })
    const v = view(nav)
    const chips = findEl(v.inline, (el) => el.props?.className === 'ddp-swf1').children.flat()
    const chip = (k) => chips.find((b) => b.props['data-k'] === k)
    check('叠加条件后命中 0 的类型芯片灰掉，「全部类型」和有命中的不灰', chip('desktop').props.disabled === false && chip('embedded').props.disabled === false &&
      chip('web').props.disabled === true && chip('').props.disabled === false && text(chip('')) === '全部类型2')
    check('条件生效时显示「找到 2 套」，筛选按钮带 3 个条件', v.market.props.list.map((e) => e.id).sort().join() === 'admin,ha' &&
      v.market.props.found === '找到 2 套模板' && v.opts.props.badge === 3)
    const active = findEl(v.inline, (el) => el.props?.className === 'asset-active')
    const btns = active.children.flat()
    check('已选条件成了可删芯片：工具软件 ×、家居生活 ×、深色 ×，外加清除筛选', btns.map((b) => b.props['aria-label'] || text(b)).join('|') === '去掉「工具软件」|去掉「家居生活」|去掉「深色」|清除筛选',
      btns.map((b) => b.props['aria-label'] || text(b)).join('|'))
    btns[0].props.onClick({ currentTarget: { closest: () => null } })
    check('点掉一个行业：只去掉它', nav.filters.templates.cats.join() === 'home' && nav.filters.templates.dark === 'dark')
    btns[btns.length - 1].props.onClick({ currentTarget: { closest: () => null } })
    check('清除筛选：行业、风格、深浅、类型全清，搜索词不动', nav.filters.templates.cats.length === 0 && !nav.filters.templates.style && !nav.filters.templates.dark && !nav.filters.templates.filter && nav.filters.templates.q === '')
  }
  {
    // 两级筛选菜单：根页 3 行（深浅三段 / 行业入口 / 风格入口），点入口换子页；行业两列勾选列表多选，风格三色卡单选选完回根页
    // 多加几套让各行业 / 风格数量拉开：家居 3、宠物 3，其余 1；可爱 4、科技 2，其余 1
    const more = [
      D('bistro', { title: { zh: '猫咖', en: 'Cat cafe' }, categories: ['pets'], style: 'cute', added: '2026-06-01' }),
      D('kennel', { title: { zh: '宠物寄养', en: 'Kennel' }, kind: 'app', categories: ['pets', 'home'], style: 'cute', added: '2026-05-01' }),
      D('lamp', { title: { zh: '灯光', en: 'Lights' }, categories: ['home'], style: 'cute', dark: true, added: '2026-04-01' }),
    ]
    const cat2 = { ...catalog, designs: [...designs, ...more] }
    const root = (nav) => { const v = view(nav, null, cat2); return { v, ...menuOf(v) } }
    let r = root(navWith({}))
    const rows = r.facets.children.flat().filter(Boolean)
    const entry = (k) => rows.find((el) => el.props?.['data-facet'] === k)
    const seg = findRaw(rows[0], (el) => el.props?.role === 'radiogroup')
    check('根页只有 3 行：深浅三段开关、行业入口、风格入口（没选时都写「全部」，带 › 箭头）', rows.length === 3 && rows[0].props.className === 'frow' && !!seg &&
      seg.children.flat().map(text).join('|') === '全部|浅色6|深色3' && entry('industry')?.props['aria-label'] === '行业：全部' && entry('style')?.props['aria-label'] === '风格：全部' &&
      [entry('industry'), entry('style')].every((b) => b.type === 'button' && findRaw(b, (el) => el.type === T.KIND_ICON.chev)), rows.map((el) => el.props?.className).join())
    check('根页不再有 38 颗胶囊墙：没有行业 / 风格按钮列表', !findRaw(r.facets, (el) => el.props?.className === 'asset-flist' || el.props?.className === 'asset-fcards'))
    entry('industry').props.onClick()
    check('点「行业」切到行业子页', r.box.states[2] === 'industry')
    // 行业子页：按命中数降序（同数保原词表序），0 套的不列
    r = root(navWith({}))
    let sub = menuOf(r.v, 'industry')
    const list = () => findRaw(sub.facets, (el) => el.props?.className === 'asset-flist')
    const names = () => list().children.flat().map((b) => b.props['data-k'] + ':' + text(findRaw(b, (el) => el.type === 'em')))
    check('行业子页：两列勾选列表，按数量降序、同数保原顺序', names().join() === 'home:3,pets:3,food:1,retail:1,saas:1,business:1' &&
      list().children.flat().every((b) => b.type === 'button' && findRaw(b, (el) => el.props?.className === 'ck') && b.props['aria-pressed'] === false), names().join())
    const head = findRaw(sub.facets, (el) => el.props?.className === 'asset-fhead')
    const back = findRaw(head, (el) => el.props?.className === 'asset-fback')
    check('行业子页顶栏：‹ 行业 返回（Esc 先点它），没选时没有「清除」', text(back) === '行业' && back.props['data-esc-back'] === '' && !!findRaw(back, (el) => el.type === T.KIND_ICON.back) &&
      !findRaw(head, (el) => el.props?.className === 'lk') && !sub.kids.some((el) => el.type === 'button' && text(el) === '刷新'), text(head))
    const nav = navWith({ dark: 'dark' })
    r = root(nav); sub = menuOf(r.v, 'industry')
    check('叠上深色：0 套的行业直接隐藏', names().join() === 'home:2,saas:1', names().join())
    list().children.flat()[1].props.onClick()
    check('点一行即时勾选，停在子页方便多选', nav.filters.templates.cats.join() === 'saas' && sub.box.states[2] === 'industry')
    nav.filters.templates.cats = ['saas', 'food']
    r = root(nav); sub = menuOf(r.v, 'industry')
    check('已选中但 0 套的行业保留在末尾（方便取消），勾选态打勾', names().join() === 'home:2,saas:1,food:0' &&
      list().children.flat().filter((b) => b.props['aria-pressed']).map((b) => b.props['data-k']).join() === 'saas,food' &&
      list().children.flat().filter((b) => b.props['aria-pressed']).every((b) => findRaw(b, (el) => el.type === T.KIND_ICON.check)), names().join())
    check('根页行业摘要：多选写「已选 N 项」', menuOf(r.v).facets.children.flat().find((el) => el?.props?.['data-facet'] === 'industry').props['aria-label'] === '行业：已选 2 项')
    const clear = findRaw(findRaw(sub.facets, (el) => el.props?.className === 'asset-fhead'), (el) => el.props?.className === 'lk')
    clear.props.onClick({ currentTarget: { parentElement: null } })
    check('行业子页「清除」：清掉全部行业，深浅不动，仍停在子页', text(clear) === '清除' && nav.filters.templates.cats.length === 0 && nav.filters.templates.dark === 'dark' && sub.box.states[2] === 'industry')
    nav.filters.templates.cats = ['retail']
    r = root(nav)
    check('根页行业摘要：单选写行业名', menuOf(r.v).facets.children.flat().find((el) => el?.props?.['data-facet'] === 'industry').props['aria-label'] === '行业：零售电商')
    // 风格子页：三色卡网格，降序，0 套隐藏，单选并自动回根页
    nav.filters.templates = { q: '', sort: 'new', filter: '', cats: [], style: '', dark: '' }
    r = root(nav); sub = menuOf(r.v, 'style')
    const cards = () => findRaw(sub.facets, (el) => el.props?.className === 'asset-fcards').children.flat()
    const cardIds = () => cards().map((b) => b.props['data-k'] + ':' + text(findRaw(b, (el) => el.type === 'em')))
    const warm = T.STYLES.find((x) => x.id === 'warm')
    const strip = (b) => findRaw(b, (el) => el.props?.className === 'sw').children.flat().map((i) => i.props.style.background)
    check('风格子页：三色卡按数量降序（同数保自带风格顺序）', cardIds().join() === 'cute:4,tech:2,warm:1,editorial:1,swiss:1', cardIds().join())
    check('每张色卡：上方 bg / primary / accent 三色条 + 名称 + 数量', cards().every((b) => strip(b).length === 3 && strip(b).every((c) => /^#[0-9a-f]{6}$/.test(c)) && !!findRaw(b, (el) => el.type === 'b')) &&
      strip(cards().find((b) => b.props['data-k'] === 'warm')).join() === [warm.c.bg, warm.c.primary, warm.c.accent].map((c) => c.toLowerCase()).join(), strip(cards()[0]).join())
    nav.filters.templates.dark = 'dark'
    r = root(nav); sub = menuOf(r.v, 'style')
    check('叠上深色：0 套的风格直接隐藏', cardIds().join() === 'tech:2,cute:1', cardIds().join())
    cards()[0].props.onClick()
    check('点一张色卡：选中这个风格并自动回根页', nav.filters.templates.style === 'tech' && sub.box.states[2] === '')
    r = root(nav)
    const stEntry = r.facets.children.flat().find((el) => el?.props?.['data-facet'] === 'style')
    check('根页风格摘要：小色点 + 风格名', stEntry.props['aria-label'] === '风格：专业科技' && /^#[0-9a-f]{6}$/i.test(findRaw(stEntry, (el) => el.props?.className === 'dot')?.props.style.background || ''))
    sub = menuOf(r.v, 'style')
    const on = cards().find((b) => b.props['aria-pressed'])
    check('风格子页：已选的打亮，有「清除」', on?.props['data-k'] === 'tech' && on.props.className.includes('on') && text(findRaw(sub.facets, (el) => el.props?.className === 'lk')) === '清除')
    on.props.onClick()
    check('再点已选风格就取消，同样回根页', nav.filters.templates.style === '' && sub.box.states[2] === '')
    // 叠到一个都不剩：风格入口灰掉；子页给一句说明
    nav.filters.templates = { q: '', sort: 'new', filter: '', cats: ['food'], style: '', dark: 'dark' }
    r = root(nav)
    check('叠上其他条件后风格一个不剩：根页风格入口灰掉', r.facets.children.flat().find((el) => el?.props?.['data-facet'] === 'style').props.disabled === true)
    check('子页没得选时给一句说明', text(findRaw(menuOf(r.v, 'style').facets, (el) => el.props?.className === 'asset-fnone')) === T.ZH.fNone)
    // 深浅：0 套的灰掉，正选着的能点掉
    nav.filters.templates = { q: '', sort: 'new', filter: '', cats: ['saas'], style: '', dark: 'dark' }
    r = root(nav)
    const tones = findRaw(r.facets, (el) => el.props?.role === 'radiogroup').children.flat()
    check('深浅三段：当前深色选中，浅色 0 套灰掉', tones.map((b) => b.props['aria-checked']).join() === 'false,false,true' && tones[1].props.disabled === true && text(tones[2]) === '深色1')
    tones[2].props.onClick()
    check('正选着的深浅再点一下就取消', nav.filters.templates.dark === '')
  }
  {
    // Esc 两段：子页先回根页（焦点回入口那一行），根页再按才收起
    const v = view(navWith({}))
    const esc = () => ({ key: 'Escape', defaultPrevented: false, preventDefault() { this.dp = true }, stopPropagation() { this.sp = true } })
    const sub = menuOf(v, 'industry')
    const e1 = esc()
    sub.tree.props.onKeyDown(e1)
    check('子页按 Esc：回根页、不收起菜单，拦下事件', sub.box.states[2] === '' && sub.box.states[0] === true && e1.dp && e1.sp)
    const top = menuOf(v, '')
    const e2 = esc()
    top.tree.props.onKeyDown(e2)
    check('根页按 Esc：收起菜单', top.box.states[0] === false && e2.dp)
    const dismiss = src.slice(src.indexOf('function useDismiss'), src.indexOf('function useDismiss') + 3000)
    check('窗口级 Esc（useDismiss）也认子页：有 data-esc-back 先点返回，不直接收起', /querySelector\('\.ddp-menu \[data-esc-back\]'\)/.test(dismiss) && /if \(up\) \{ up\.click\(\); return \}/.test(dismiss))
    const opts = src.slice(src.indexOf('function AssetOptions'), src.indexOf('function QuickPeek'))
    check('收起时把子页重置回根页；限高 fit() 跟着 view 重算；换页焦点去返回 / 回入口行', /useEffect\(\(\) => \{ if \(!open\) setView\(''\) \}, \[open\]\)/.test(opts) &&
      /\}, \[open, compact, view\]\)/.test(opts) && opts.includes("focus: next ? '.asset-fback' : '[data-facet=\"' + view + '\"]'") && opts.includes('reduced()'))
  }
  {
    // 选项菜单：模板的按钮带图标 + 字 + 数量徽标
    const v = view(navWith({ cats: ['food'] }))
    const btn = v.opts.type(v.opts.props).children[0]
    check('「筛选」按钮：图标 + 文字 + 条件数徽标，读屏名称带条件数', btn.props['aria-label'].startsWith('筛选') && btn.props['aria-label'].includes('1 个筛选条件') &&
      text(btn).includes('筛选') && !!findEl(btn, (el) => el.type === 'b' && el.props.className === 'n' && text(el) === '1'), btn.props['aria-label'])
    check('风格信息带三色调色板（只认合法色值）', JSON.stringify(T.tplStyleInfo(t, catalog, 'warm').c) === JSON.stringify({ bg: '#f6efe6', primary: '#a9542a', accent: '#5e7a4a' }) &&
      JSON.stringify(T.tplStyleInfo(t, { styles: [{ id: 'c1', title: { zh: '社区', en: 'Comm' }, style: { c: { bg: 'url(x)', primary: '#123', accent: 'red' } } }] }, 'c1').c) === JSON.stringify({ bg: '', primary: '#112233', accent: '' }))
  }
  {
    // 顶栏一行还是两行：按真实宽度算（页签自然宽 + 选项按钮 + 间距 + 搜索框 180px），16px 迟滞；量不到布局时按兜底阈值
    const C = T.assetBarCompact
    const zh = { segW: 364, optsW: 72, gap: 8, lang: 'zh' } // 中文四个页签（带图标和数字）+「筛选」按钮
    check('侧边栏 560 / 600px（栏宽减去两边 16px）中文必然换两行，保证搜索框宽度', C({ ...zh, w: 560 - 32 }) && C({ ...zh, w: 600 - 32 }) && C({ ...zh, w: 531 - 32 }))
    check('大屏单行：放得下时一行，且搜索框至少 180px', !C({ ...zh, w: 1000 }) && !C({ ...zh, w: 632 }) &&
      [632, 700, 800, 1200].every((w) => C({ ...zh, w }) || w - zh.segW - zh.optsW - 2 * zh.gap >= 180) && [...Array(900).keys()].map((i) => i + 300).every((w) => C({ ...zh, w }) || w - zh.segW - zh.optsW - 2 * zh.gap >= 180))
    check('16px 迟滞：进两行看 w < need，退回一行要 w ≥ need + 16', C({ ...zh, w: 631 }) && !C({ ...zh, w: 632 }) && C({ ...zh, w: 640, was: true }) && C({ ...zh, w: 647, was: true }) && !C({ ...zh, w: 648, was: true }))
    check('组件页没有选项按钮：只算页签 + 搜索框', !C({ segW: 364, optsW: 0, gap: 8, lang: 'zh', w: 552 }) && C({ segW: 364, optsW: 0, gap: 8, lang: 'zh', w: 551 }))
    check('量不到布局（单测 segW=0）按兜底阈值：中文 680、英文 780', C({ w: 600, lang: 'zh' }) && !C({ w: 680, lang: 'zh' }) && C({ w: 700, lang: 'en' }) && !C({ w: 780, lang: 'en' }) && C({ w: 690, lang: 'zh', was: true }))
    const ab = src.slice(src.indexOf('function AssetBrowser'), src.indexOf('function libraryNavigation'))
    check('顶栏测量：不再写死 530 / 680，量页签每个按钮 + 选项按钮，MutationObserver + syncOpts 兜底按钮延迟挂载，依赖含 hasOpts 且切页重置迟滞',
      !/clientWidth <= \(lang === 'en' \? 680 : 530\)/.test(src) && ab.includes('[...seg.children]') && ab.includes("querySelector(':scope > .asset-options')") &&
      ab.includes('MutationObserver') && ab.includes('syncOpts()') && ab.includes("}, [lang, cur, tab, counts.join(','), active.length, sorts.length, hasOpts])") && ab.includes('prevTab.current !== tab'))
    check('无选项按钮（如组件页）时非 compact 顶栏切两列网格，不多扣第二个间距',
      /\.ddp-assetbrowser>\.ddp-mkbar:not\(\.compact\):not\(:has\(>\.asset-options\)\)\{grid-template-columns:minmax\(0,max-content\) minmax\(0,1fr\)\}/.test(T.STYLE))
    let movedTo = ''
    const zeroSub = menuOf(view(navWith({ q: '不存在的词', cats: ['food'] })), 'industry')
    const foodBtn = findRaw(zeroSub.facets, (el) => el.props?.['data-k'] === 'food')
    foodBtn.props.onClick({ currentTarget: { nextElementSibling: null, previousElementSibling: null, closest: () => ({ querySelector: () => ({ focus: () => { movedTo = 'back' } }) }) } })
    check('行业子页取消 0 套已选项（节点消失）：先挪焦点到返回/相邻项，不掉到 body', movedTo === 'back')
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
    const nav2 = box.children[0], detail = box.children[1]
    const navBtns = (n) => { const out = []; findEl(n, (el) => { if (el.type === 'button') out.push(el); return false }); return out }
    const byCls = (n, c) => navBtns(n).find((b) => String(b.props.className || '').split(' ').includes(c))
    check('浮层：对话框、第 2 / 3 套、上一套 / 下一套都能点，详情复用 MarketDetail', box.props.role === 'dialog' && box.props['aria-modal'] === true && text(findEl(nav2, (el) => el.props?.className === 'of')) === '第 2 / 3 套' &&
      !byCls(nav2, 'qprev').props.disabled && !byCls(nav2, 'qnext').props.disabled && detail.type === T.MarketDetail && detail.props.key === 'books' && !!detail.props.peek)
    {
      // 吸顶导航条：最左「← 返回」（带边框的实体胶囊）、最右「×」，都关浮层；顺序：返回 → 上一套 · 第几套 · 下一套 → 键位 → ×
      const kids = nav2.children.flat().filter(Boolean)
      const back = byCls(nav2, 'qback'), x = byCls(nav2, 'qx')
      const closes = []
      const qpC = T.QuickPeek({ t, list, id: 'books', onGo: () => {}, onClose: () => closes.push('close'), onUseTpl: () => {}, onPutMarket: () => {}, onSay: () => {} })
      const navC = qpC.children[0].children[0]
      byCls(navC, 'qback').props.onClick(); byCls(navC, 'qx').props.onClick()
      check('快速预览吸顶导航条：左边「← 返回」、右边「×」都调 onClose，带 Esc 提示与可读名字', closes.join() === 'close,close' &&
        kids[0] === back && kids[kids.length - 1] === x && text(back) === '返回' && back.props['aria-keyshortcuts'] === 'Escape' && x.props['aria-label'] === t('closeT') && x.props['aria-keyshortcuts'] === 'Escape' &&
        kids[1].props.className === 'qstep' && !!findEl(kids[1], (el) => el.props?.className === 'of'), closes.join())
      check('快速预览里详情头不再放第二个返回（只有浮层导航条那一个）', (() => {
        const head = T.MarketDetail({ ...detail.props, favorite: { saved: null, add: {}, onSay: () => {} } })
        const hd = findRaw(head, (el) => el.type === T.AssetHeader)
        const tree = T.AssetHeader(hd.props)
        return hd.props.onBack == null && !navBtns(tree).some((b) => /asset-back/.test(b.props.className || '')) && tree.props.className.includes('inpeek')
      })())
      const S2 = T.STYLE
      check('快速预览样式：导航条吸顶（sticky + 毛玻璃），对话框最宽 1080、不超过面板高，详情自己滚', /\.ddp \.ddp-qbox \.qnav\{position:sticky;top:0;z-index:6;[^}]*backdrop-filter:blur\(16px\)/.test(S2) &&
        /\.ddp \.ddp-qbox\{display:flex;flex-direction:column;width:min\(100%,1080px\);max-height:100%/.test(S2) && /\.ddp \.ddp-qbox>\.ddp-mkd\{[^}]*overflow:auto/.test(S2) &&
        /\.ddp \.ddp-qbox \.qnav \.dd-bt\.qback\{[^}]*box-shadow:inset 0 0 0 1px var\(--dd-line2\)/.test(S2))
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
    await qpFail.children[0].children[1].props.onUseTpl(list[1], '/bad')
    check('浮层里点「用这个开始」失败（如路径非法）：留在浮层里不关', failCalls.join() === 'use', failCalls.join())
    const firstNav = T.QuickPeek({ t, list, id: 'cafe', onGo: () => {}, onClose: () => {} }).children[0].children[0]
    check('第一套：上一套灰掉，下一套能点（返回、× 一直能点）', byCls(firstNav, 'qprev').props.disabled === true && byCls(firstNav, 'qnext').props.disabled === false &&
      !byCls(firstNav, 'qback').props.disabled && !byCls(firstNav, 'qx').props.disabled)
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
      for (const fn of fx.queue.splice(0)) { const c = fn(); if (typeof c === 'function') cleanups.push(c) }
      const liveBtn = findRaw(tree, (el) => el.type === 'button' && (el.children || []).includes(t('mkLive')))
      liveBtn.props.onClick()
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
      /\.ddp \.ddp-qview\{position:absolute;inset:0;z-index:8;[^}]*overflow:auto/.test(STYLE))
    check('筛选芯片去掉彩虹色：没有按类着色的规则，选中用主题主色实底，深色主题换深字，有键盘焦点和禁用样式',
      !/ddp-swf1\.ddp-swf1\.ddp-swf1/.test(STYLE) && !/var\(--c\)/.test(STYLE.slice(STYLE.indexOf('.ddp :is(.ddp-swf1'), STYLE.indexOf('.ddp .ddp-swcomm{'))) &&
      /\.ddp :is\(\.ddp-swf1,\.asset-facets \.fseg\)>button\.on\{background:var\(--dd-acc\);box-shadow:none;color:#fff/.test(STYLE) &&
      /body\[data-ds-dark-theme\] \.ddp :is\(\.ddp-swf1,[^{]*\)>button\.on\{color:#111112\}/.test(STYLE) &&
      /:is\(\.ddp-swf1,[^{]*\)>button:focus-visible\{outline:2px solid var\(--dd-acc\)/.test(STYLE) && /:is\(\.ddp-swf1,[^{]*\)>button:disabled\{opacity:\.4/.test(STYLE))
    check('精选相关样式删干净：没有精选区 / 横滑行 / 卡片和新建小卡的精选角标，也没有旧的行业风格胶囊墙', !/\.asset-sec|asset-row|\.asset-pick|\.new-tpl \.pv>\.pick|\.fchips/.test(STYLE))
    check('两级筛选样式：行业两列对齐列表（超长省略），风格三色卡网格自适应列数，筛选弹窗宽 min(360px, 100cqw - 32px)',
      /\.ddp \.asset-flist\{display:grid;grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/.test(STYLE) && /\.ddp-menu button>span\{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap\}/.test(STYLE) &&
      /\.ddp \.asset-fcards\{display:grid;grid-template-columns:repeat\(auto-fill,minmax\(64px,1fr\)\)/.test(STYLE) && /\.ddp \.asset-fcards>button>b\{min-width:0;overflow:hidden;text-overflow:ellipsis/.test(STYLE) &&
      /\.ddp \.ddp-mkbar \.asset-options\.facets \.ddp-menu\{width:min\(360px,calc\(100cqw - 32px\)\)/.test(STYLE) && /\.ddp \.asset-options \.ddp-menu\.changing\{/.test(STYLE))
    check('两行顶栏：组件页没有右侧按钮时搜索框占满第 2 行；「我的」搜索框至少 180px 不被挤扁', /\.ddp \.ddp-assetbrowser \.ddp-mkbar\.compact \.mkq:last-child\{grid-column:1\/-1\}/.test(STYLE) &&
      /\.ddp \.ddp-mine-content>\.ddp-mkbar \.mkq\{min-width:180px\}/.test(STYLE))
    check('窄栏类型筛选单行横滑，不吸顶', /@container \(max-width:560px\)\{\.ddp \.asset-inline-filters \.ddp-swf1\{flex-wrap:nowrap;overflow-x:auto/.test(STYLE) && !/asset-inline-filters\{[^}]*sticky/.test(STYLE))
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
  check('焦点在操作条上按 Esc：收起操作条', esc.join() === 'clear')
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
    /if \(selectMode && selectedEl\) clearSel\(true\)\n\s*else stop\(true\)/.test(pk) && /post\(\{ type: 'picked', context:pickContext, \.\.\.\(sel \? \{ sel \} : \{\}\)/.test(pk))
  check('复审补齐：组件屏不标 0 扣费、点模板清参考图、fill 视口与 DOM 变动跟随、首页浮层翻卡滚回视口',
    pk.includes('comp: usesComps()') && pk.includes('new ResizeObserver(onSelMove)') && pk.includes('new MutationObserver(') && pk.includes("post({ type: 'selBox', box, vp })") &&
    lf.includes('free: fileTarget && !selBar.comp') && lf.includes('const useTpl = async (e, dest) =>') && lf.includes('if (ok !== false) { setRefs([]); onClose(false) }'))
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
  check('顶栏：没开项目也是同一条（✦ + 三个一级页签 + 右侧＋），实底、贴顶 52 高、不再有首页自己的页签条和 ×',
    !!top && top.props.className.includes(' solid') && !top.props.className.includes('has-proj') && raw[0]?.props?.className?.includes('dd-logo') &&
    raw.some(k => k.type === T.NavTabs) && raw.some(k => k.type === T.HomeMore) && tabs.map(text).join() === '首页,素材库,我的' && tabs[0].props['aria-selected'] === true &&
    tabs.every(b => b.props['aria-label'] || b.props.title || text(b)) &&
    /\.ddp \.ddp-top\.dd-bar\{left:0;right:0;top:0;z-index:12;height:52px/.test(S) && !/ddp-homebar|ddp-homeback|\.ddp-home\.over/.test(S + src))
  check('顶栏：画布上毛玻璃浮在画布上，浏览页实底；窄栏一级页签只剩图标（带悬停提示），无项目 400 以上带字、360 不把图标一并藏掉',
    /\.ddp \.dd-top\.glass\{[^}]*backdrop-filter:var\(--dd-blur\)/.test(S) && /\.ddp \.dd-top\.solid\{background:var\(--dd-bg\)/.test(S) &&
    /@container \(max-width:819px\)\{\.ddp \.dd-top\.has-proj \.dd-navt \.lb\{display:none\}/.test(S) &&
    /@container \(min-width:400px\) and \(max-width:480px\)\{\.ddp \.dd-top:not\(\.has-proj\) \.dd-navt svg\{display:none\}/.test(S) &&
    /@container \(max-width:399px\)\{\.ddp \.dd-top \.dd-navt \.lb\{display:none\}/.test(S) &&
    /\.\.\.tipA\(t\(/.test(src.slice(src.indexOf('function NavTabs'), src.indexOf('function NavTabs') + 2500)))
  check('平级路由 canvas / home / library / mine：去掉首页浮层、冻结画布、直达素材库、回原页的几套状态',
    src.includes("const route = !homeVisible ? 'canvas' : !lib ? 'home' : isAssetTab(lib) ? 'library' : 'mine'") &&
    !/\b(directLibrary|homeReturn|homeAt|setHomeAt)\b/.test(src) && /\.ddp\.browsing>\.ddp-stage\{visibility:hidden\}/.test(S) &&
    /\.ddp-page\.enter,\.ddp-subpage\.enter\{animation:dd-page-in var\(--dd-d2\)/.test(S))
  check('Esc：先关弹层 / 菜单 / 快速预览 / 详情，浏览页顶层开着项目才回画布',
    /if \(libFocusNow\.current \|\| rootRef\.current\.querySelector\('\[aria-expanded="true"\], \.ddp-qview, \.ddp-newsheet, dialog\[open\], \.dd-pal, \.dd-tour'\)\) return\s*e\.preventDefault\(\)\s*goCanvas\(\)/.test(src))
  check('项目页签：不在画布时点它直接回画布（不变成 ×），在画布上才开项目菜单；试用的带「试用」标和一键保留',
    /'aria-haspopup': away \? undefined : 'menu'/.test(src) && /tipA\(name, away \? t\('projBack'\)/.test(src) && src.includes("op: 'keep', dir: where") &&
    T.ZH.trialKeep === '保留' && T.EN.trialKeep === 'Keep' && T.ZH.projBack && T.EN.projBack)
  // 模板：卡片不再直接「用这个开始」，只在快速预览 / 详情里开始；带上改过的存放位置；试过的不进最近
  const tplCardEl = T.AssetCard({ t, id: 'a', name: 'A', type: 'template', meta: '小程序，餐饮，3 屏', onOpen: () => {}, favorite: {}, onAction: undefined })
  const sysCardEl = T.AssetCard({ t, id: 'b', name: 'B', type: 'system', onOpen: () => {}, favorite: {}, onAction: () => {} })
  const tplChips = []
  findEl(tplCardEl, (el) => { if (el.props?.className === 'dd-mchip') tplChips.push(text(el)); return false })
  check('模板卡片去掉直接开始（不渲染 .put 按钮，避免点了报错；收藏、色点、授权标还在），副行拆成小圆角标签框，设计规范卡片的加入对话不变',
    !findEl(tplCardEl, (el) => el.type === 'button' && el.props?.className === 'put') && !!findEl(sysCardEl, (el) => el.type === 'button' && el.props?.className === 'put') &&
    tplChips.join('|') === '小程序|餐饮|3 屏' &&
    src.includes('onOpen, onAction: isTpl ? undefined : () => onPutMarket(e) })') && /const tag = isTpl && credit \?/.test(src) && /className: 'asset-dots'/.test(src))
  check('详情 / 快速预览里「用这个开始」按模板隔离存放位置；只有改过才发 dest，位置不对停留不关并给出中英文提示',
    src.includes('const [localDest, setLocalDest] = useState(\'\')') && !src.includes('const [saveDest, setSaveDest]') &&
    src.includes('isTpl && where ? h(SaveWhere, { t, where, value: destValue, onChange: setDestValue, onSay }) : null') &&
    src.includes('...(dest ? { dest } : {})') && src.includes("if (er.message === 'badDest') { sayErr(t('saveBadDest')); return false }") &&
    src.includes('if (poll && d.snap) { poll.set(d.snap); poll.kick() }') && src.includes('window.CSS && window.CSS.escape') &&
    !/insert\(formatTpl\(/.test(src.slice(src.indexOf('async function useMarket'), src.indexOf('async function useMarket') + 1500)) && T.ZH.saveBadDest && T.EN.saveBadDest)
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
      gView.enabled === true && gView.pending === null)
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
  check('去 AI 味：Logo、主按钮、对比拖柄不再发青色霓虹光', !/0 0 26px color-mix\(in srgb,var\(--dd-c2\)/.test(S) && !/0 0 24px color-mix\(in srgb,var\(--dd-c2\)/.test(S) &&
    !/0 6px 22px color-mix\(in srgb,var\(--dd-c2\)/.test(S) && !/ddp-knob[^{]*\{[^}]*var\(--dd-c2\)/.test(S) && !/ddp-knob::before\{[^}]*linear-gradient/.test(S) &&
    /\.ddp \.dd-bar \.ddp-btn\.pri\{[^}]*box-shadow:var\(--dd-sh1\)/.test(S) && /\.ddp \.dd-logo:hover\{background:var\(--dd-f2\)\}/.test(S) && /\.ddp \.dd-logo\.on\{background:var\(--dd-f2\);box-shadow:inset 0 0 0 1px var\(--dd-line2\)\}/.test(S))
  check('去 AI 味：通用主按钮、拖动条圆头和按住光圈、底栏工具高亮都不再带青色外发光', /\.ddp \.dd-bt\.pri\{[^}]*box-shadow:var\(--dd-sh1\)\}/.test(S) &&
    !/box-shadow:[^;}]*color-mix\(in srgb,var\(--dd-c[12]\) \d+%,transparent\)/.test(S) && !/dd-slw>i\{[^}]*var\(--dd-c2\)/.test(S))
  check('去 AI 味：滑块进度、进度条、首页标题强调都是纯色，不再渐变裁切字', !/linear-gradient\(90deg,var\(--dd-c1\),var\(--dd-c2\)\)/.test(S) && /\.ddp \.dd-prog>i\{[^}]*background:var\(--dd-t1\)/.test(S) &&
    /\.ddp \.ddp-hero h1 em\{font-style:normal;color:var\(--dd-t1\)/.test(S) && !/ddp-hero h1 em\{[^}]*background-clip:text/.test(S))
  check('顶栏一级页签：亮色浮起白滑块 + 细描边，暗色 --dd-s3 + 顶部内高光，选中字用正文色', /\.ddp \.dd-nav::before\{[^}]*background:var\(--dd-s1\);box-shadow:0 1px 2px rgba\(20,20,19,\.08\),inset 0 0 0 \.5px var\(--dd-line2\)/.test(S) &&
    /body\[data-ds-dark-theme\] \.ddp \.dd-nav::before\{background:var\(--dd-s3\);box-shadow:inset 0 1px 0 rgba\(255,255,255,\.08\),0 1px 3px rgba\(0,0,0,\.38\)\}/.test(S) &&
    /\.ddp \.dd-nav \.dd-navt\.on\{color:var\(--dd-t1\)/.test(S) && /\.ddp \.dd-nav \.dd-navt\.on:focus-visible\{outline-color:var\(--dd-t1\)\}/.test(S) && !/\.dd-navt\.on\{color:#fff/.test(S))
  check('素材库分段：零彩虹零光晕，滑块和顶栏同源（白 / --dd-s3），图标跟字同色，组件不用四角星', !/--seg-c|--tab-c/.test(S + src) &&
    !pick('.ddp .ddp-mkbar .dd-seg.ddp-assetseg.ddp-assetseg::before').includes('0 8px 18px') && /\.ddp-assetseg\.ddp-assetseg::before\{background:var\(--dd-s1\)/.test(S) &&
    Object.values(T.ASSET_LOOK).every((x) => x.length === 1 && !/^#/.test(x[0])) && T.ASSET_LOOK.components[0] !== 'sparkle' && T.ASSET_LOOK.components[0] === 'states')
  {
    const mark = T.BrandMark()
    const parts = kids(mark)
    check('顶栏 Logo：单色精工 SVG 徽标（实心圆角底 + 取景四角 + 中心画框），不再是紫蓝四角星图；类名和回首页不变', mark.type === 'svg' && mark.props.className === 'dd-mark' &&
      parts.some((x) => x.type === 'rect' && x.props.className === 'bd') && parts.some((x) => x.type === 'path' && x.props.className === 'in') && !src.includes("art('brand-mark'") &&
      /className: 'dd-logo'[^\n]*onClick: \(\) => navTo\(''\) \}, h\(BrandMark\)\)/.test(src) && /\.ddp \.dd-mark \.bd\{fill:currentColor\}/.test(S))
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
    const bar = T.TrialBar({ t, prev: '/Users/me/old', onBack: () => acts.push('back'), onKeep: () => acts.push('keep') })
    const btns = bar.children.flat().filter(Boolean)
    btns.forEach((b) => b.props.onClick())
    const noPrev = T.TrialBar({ t, prev: '', onBack: () => {}, onKeep: () => {} }).children.flat().filter(Boolean)
    check('试用态顶栏：「返回原设计」+「保留」常驻（带说明），没有原设计时只剩「保留」', acts.join() === 'back,keep' && btns.length === 2 && text(btns[0]).includes('返回原设计') && text(btns[1]).includes('保留') &&
      btns.every((b) => b.props['data-tip'] && b.props['aria-label']) && noPrev.length === 1 && noPrev[0].props.className.includes('dd-trkeep'))
    check('试用态接线：进试用记住原设计（连着试也记最早那个，不等轮询回写 st.trial），保留 / 换到正式设计就清掉；只在画布视图、st.trial 时挂在项目页签右边',
      src.includes("if (d.trial) setTrialPrev((p) => (p && p.previous ? { ...p, dir: d.dir, seen: false } : previous ? { previous, dir: d.dir, seen: false } : null))") &&
      src.includes("if (st?.trial) { if (!trialPrev.seen) setTrialPrev({ ...trialPrev, seen: true }) } else if (st && trialPrev.seen) setTrialPrev(null)") &&
      /!addr && url && onCanvasView && st\?\.trial \? h\(TrialBar, \{ key: 'trial'/.test(src) && src.indexOf("h(TrialBar, { key: 'trial'") > src.indexOf("key: 'proj', t, history") &&
      src.indexOf("h(TrialBar, { key: 'trial'") < src.indexOf("h(NavTabs, { key: 'nav', t, tab: lib") && /@container \(max-width:1100px\)\{\.ddp \.dd-bar \.dd-trialbar \.dd-trback \.lb\{display:none\}/.test(S) &&
      /@container \(max-width:980px\)\{\.ddp \.dd-top\.has-proj:has\(\.dd-trialbar\) \.dd-navt \.lb\{display:none\}/.test(S) &&
      /\.ddp \.dd-bar \.dd-trialbar \.dd-trkeep\{[^}]*color:color-mix\(in srgb,var\(--dd-ok\) 70%,#000\)/.test(S) &&
      T.ZH.trialBackTip && T.EN.trialBackTip && T.ZH.trialKeepTip && T.EN.trialKeepTip)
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
      /\.ddp \.ddp-mkd \.stage\.fit\.fit\.full\{position:fixed;inset:0;z-index:60/.test(S) && /\.ddp:has\(\.ddp-mkd \.stage\.fit\.full\) :is\(\.ddp-top,\.ddp-floatchat,\.ddp-qbox>\.qnav,\.ddp-totop\)\{visibility:hidden\}/.test(S) &&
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
    const demoAt = src.indexOf('      if (demo) {\n        const aside = rightOn')
    const demoSrc = src.slice(demoAt, src.indexOf('      } else if (inStAll) {', demoAt))
    check('演示：只渲染一台静止的设备外壳，各层屏放进它的视口（.ddp-demo-stage），不再每层各包一台设备', (demoSrc.match(/h\(Device,/g) || []).length === 1 &&
      demoSrc.indexOf("h('div', { className: 'ddp-demo-stage ' + motion }, ...layers)") > demoSrc.indexOf('h(Device, {') && T.DEMO_IOS.app && T.DEMO_IOS.miniprogram && T.DEMO_IOS.tablet && !T.DEMO_IOS.web && !T.DEMO_IOS.desktop)
    check('演示过场：iOS 推屏 380ms (.32,.72,0,1)、旧屏左移 28% 压暗 .18、返回旧屏在上层滑走、页签溶入 .986→1，减少动态效果淡出底层不遮挡',
      /\.ddp-demo-stage\.ios \.lay\{transition:transform 380ms cubic-bezier\(\.32,\.72,0,1\)/.test(S) && /\.ddp-demo-stage\.ios \.lay\.top\.f\.wait\{transform:translate3d\(100%,0,0\)\}/.test(S) &&
      /\.ddp-demo-stage\.ios \.lay\.under\.f\.out\{transform:translate3d\(-28%,0,0\)\}/.test(S) && /\.ddp-demo-stage\.ios \.lay\.under\.f\.out::after\{opacity:\.18\}/.test(S) &&
      /\.ddp-demo-stage\.ios \.lay\.under\.b\{z-index:3;box-shadow:-14px 0 36px rgba\(0,0,0,\.22\)\}/.test(S) && /\.ddp-demo-stage\.ios \.lay\.under\.b\.out\{transform:translate3d\(100%,0,0\)\}/.test(S) &&
      /\.ddp-demo-stage \.lay\.top\.t\.wait\{opacity:0;transform:scale\(\.986\)\}/.test(S) &&
      /@media \(prefers-reduced-motion:reduce\)\{\s*\.ddp \.ddp-demo-stage \.lay\{transform:none!important[\s\S]*?\.ddp \.ddp-demo-stage \.lay\.top\.wait,\.ddp \.ddp-demo-stage \.lay\.under\.out\{opacity:0\}/.test(S) &&
      !/\.ddp-demo \.lay\.wait\.f\{transform:translateX\(var\(--dd-x3\)\)\}/.test(S))
    check('Screen 把页面报的 tab 透传给 onNav（第 5 个参数），拉取失败也触发 onShown 防演示冻死', src.includes("d.hash : '', d.tab === true)") && src.includes('if (!curRef.current) { setFailed(true); if (P.current.onShown) P.current.onShown() }'))
    const pk = fs.readFileSync(new URL('../lib/picker.js', import.meta.url), 'utf8')
    check('picker：仅显式底栏 / 页签或底部 2–6 项导航条才带 tab:true（不误伤顶部导航与页脚）；试用时挂 data-dsh-demo，按压用独立 scale .968',
      pk.includes(`const DEMO_TAB_SEL = '[role="tablist"], [role="tab"], .tabbar, .tab-bar, .tabs, .dock, .bottom-bar, .bottom-nav, .tab-nav, .pill-bar'`) &&
      pk.includes('function isDemoTab(el)') && pk.includes('const tab = !l.back && isDemoTab(el)') && pk.includes('...(tab ? { tab: true } : null)') &&
      pk.includes("else if (d.type === 'demo') setDemoMode(!!d.on)") && pk.includes("root.setAttribute('data-dsh-demo', '1')") && pk.includes("root.removeAttribute('data-dsh-demo')") &&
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

console.log(`\n${pass} 通过，${fail} 失败`)
process.exit(fail ? 1 : 0)
