/**
 * 设计技能、拆开的几行、设计模式的测试（不用开 DSH）：
 *   node test/test-skill.mjs
 *
 * 技能文件都在、提到的参考文件都有；提供者交出来的东西过得了 DSH 技能服务的校验；
 * 技能分两层：SKILL.md 是每次都发的精简总控（不超过 4000 字符），细则在 references/ 里按需读——
 *   每一篇都从 SKILL.md 找得到、互相提到的不断链、写到「读某篇的某一节」的那一节真的在；
 * 技能那行（DSH 有技能服务时）把提供者挂上；工具那行挂 preview_page 和 check_design，工作台没开时说清楚；
 * check_design 经轮询（checkReq）交给右侧栏、右侧栏 POST /api/check 交回来，右侧栏没开就超时说明；
 * 自动打开预览那行开关得了；bundle patch 里每行都对得上包的入口，设计模式带齐标准模式的插件和这两行。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { Readable } from 'node:stream'
import os from 'node:os'

// 插件把预览记录、版本、设计系统存在 ~/.dsh 下（载入时就定好路径）：先把家目录换成临时的，免得测试写进真 DSH 的缓存
const fakeHome = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-skill-home-')))
process.env.HOME = fakeHome
process.env.USERPROFILE = fakeHome
process.on('exit', () => fs.rmSync(fakeHome, { recursive: true, force: true }))
const { parseTarget } = await import('../lib/core.js')
const { apply, skillProvider, designSkill, previewTool, checkTool, studio } = await import('../lib/index.js')
const skillRow = await import('../lib/skill.js')
const toolRow = await import('../lib/tool.js')
const autoRow = await import('../lib/auto.js')
const { default: DesignPreset } = await import('../lib/preset.js')

let pass = 0
let fail = 0
function check(name, ok, extra = '') {
  if (ok) { pass++; console.log(`✓ ${name}`) } else { fail++; console.log(`✗ ${name} ${extra}`) }
}

const dir = designSkill.resourceBase.path
const body = fs.readFileSync(path.join(dir, 'SKILL.md'), 'utf8')
check('SKILL.md 在', body.length > 1000)
check('技能覆盖六种工作台标签，加入对话后等用户发送',
  ['〔新设计〕', '〔模板参考〕', '〔用设计系统新建〕', '〔换风格补齐〕', '〔抽组件〕', '〔组件 名称〕'].every(tag => body.includes('- ' + tag))
  && body.includes('发出后才处理'))
const refs = [...new Set(body.match(/references\/[\w-]+\.md/g) || [])]
check('提到的参考文件都在', refs.length >= 5 && refs.every((r) => fs.existsSync(path.join(dir, r))), refs.join(','))

// 两层结构：SKILL.md 只留每次开工都要用的主干，细则拆在 references/ 里按需读
const refDir = path.join(dir, 'references')
const refFiles = fs.readdirSync(refDir).filter((f) => f.endsWith('.md'))
const refText = Object.fromEntries(refFiles.map((f) => [f, fs.readFileSync(path.join(refDir, f), 'utf8')]))
check('SKILL.md 是精简的总控（不超过 4000 字符）', body.length <= 4000, String(body.length))
check('SKILL.md 末尾不留空行（载入时后面还要接设计系统那一节）', /\n$/.test(body) && !/\n\n$/.test(body))
const orphans = refFiles.filter((f) => !body.includes('references/' + f))
check('references/ 里每一篇都从 SKILL.md 找得到（没有孤儿文档）', refFiles.length >= 20 && orphans.length === 0, orphans.join(','))
const linked = (text) => (text.match(/references\/[\w-]+\.md/g) || []).map((r) => r.slice('references/'.length))
// 设计目录里用户自己的文件（rules.md、HANDOFF.md 这些）不是参考文档，同名不算断链
const notAReference = new Set(['SKILL.md', 'rules.md', 'ATTRIBUTION.md', 'HANDOFF.md', 'DESIGN.md'])
const bare = refFiles.flatMap((f) => [...refText[f].matchAll(/`([\w-]+\.md)`/g)].map((m) => m[1]))
const broken = [...new Set([...refFiles.flatMap((f) => linked(refText[f])), ...linked(body), ...bare])].filter((f) => !notAReference.has(f) && !refFiles.includes(f))
check('references/ 之间互相提到的都在（没有断链）', broken.length === 0, broken.join(','))
const section = /(references\/[\w-]+\.md)`「([^」]+)」/g
const dangling = [
  ...refFiles.flatMap((f) => [...refText[f].matchAll(section)].map((m) => [f, m[1], m[2]])),
  ...[...body.matchAll(section)].map((m) => ['SKILL.md', m[1], m[2]]),
].filter(([, file, name]) => !fs.readFileSync(path.join(dir, file), 'utf8').includes(name))
check('写到「读某篇的某一节」的，那一节真的在', dangling.length === 0, JSON.stringify(dangling))
check('工具结果里让模型去查的还在：技能里有「自查」清单、「调节滑块」',
  /^## 自查/m.test(body) && body.includes('调节滑块'))
check('设计功底在 craft.md：原则、中英排版、别有「AI 味」、风格卡',
  ['## 设计原则与做工', '## 中英排版', '## 别有「AI 味」', '## 风格卡', '## 自查清单', 'tabular-nums', '运动能量'].every((x) => refText['craft.md'].includes(x)))
check('新设计默认直接完成，三方向与风格卡都可选',
  ['直接开做', '3 行「设计主张」', '1–2 个问题', '仅用户明确要对比方案', '`pick_style` 仅作可选', '禁沿用占位色', '十个行业'].every((x) => body.includes(x)) &&
  refText['workflow-extra.md'].includes('可选探索模式'))
check('材质与动效技法从总控和做工页都可达，包含五套案例与减弱动效处理',
  [body, refText['craft.md']].every((s) => s.includes('references/techniques.md')) &&
  ['paceslip', 'miwen-vinyl', 'cardfolio', 'mochi-lingo', 'ios-sky', 'stroke-dashoffset', 'animation-timeline', '@property', 'perspective', '@view-transition', 'backdrop-filter', 'prefers-reduced-motion'].every((x) => refText['techniques.md']?.includes(x)) &&
  refText['craft.md'].includes('opacity: 0'))
check('低频流程在 workflow-extra.md：新做设计、适配设备、页面状态、配图字体、滑块、项目规矩、标记大全、转成代码、改现有项目与原生小程序',
  ['## 新做设计', '## 适配设备', '## 页面状态', '## 配图与字体取舍', '## 调节滑块与 `rules.md`', '## 标记大全', '## 转成代码', '## 改现有的前端项目与原生小程序', 'home-a.html', '`framework` 填 `same`'].every((x) => refText['workflow-extra.md'].includes(x)))
check('Home Assistant 参考与 tokens-ha.css：主题变量、卡片、sections 网格、实体状态色',
  ['tokens-ha.css', 'ha-card', 'Sections', '--state-'].every((x) => refText['homeassistant.md'].includes(x)) &&
  ['--primary-color', '--state-active-color'].every((x) => fs.readFileSync(path.join(dir, 'tokens-ha.css'), 'utf8').includes(x)))
{
  const app = fs.readFileSync(path.join(dir, 'references', 'app.md'), 'utf8')
  const devices = [['标准手机', '390×844'], ['大折叠内屏', '884×1104'], ['平板竖屏', '820×1180']]
  check('App 技能入口能按尺寸辨认三种设备，细则为每种设备展示一种布局并要求逐设备看图',
    devices.every(([name, size]) => body.includes(size + ' ' + name) && app.split('\n').some(line => line.includes(name) && line.includes(size))) &&
    new Set([...app.matchAll(/grid-template-areas:\s*([^;]+);/g)].map(match => match[1])).size >= devices.length &&
    app.includes('look_design') && app.includes('check_design'))
}
check('六种类型都讲到', ['web', 'app', 'tablet', 'poster', 'slides', 'email'].every((k) => body.includes('`' + k + '`')))
{
  const css = fs.readFileSync(path.join(dir, 'tokens.css'), 'utf8')
  const [light, dark = ''] = css.split('[data-theme="dark"] {')
  check('起手色为中性占位，要求按产品重写，保留暗色与减弱动效（深色主色配白字不撞白）',
    light.includes('不要沿用占位值') && ['--color-bg: #FAFAF9', '--color-surface: #FFFFFF', '--color-surface-2: #F4F4F5',
      '--color-text: #18181B', '--color-muted: #52525B', '--color-line: #E4E4E7', '--color-primary: #2563EB', '--color-accent: #0D9488'].every((x) => light.includes(x)) &&
    ['--color-bg: #111113', '--color-surface: #18181B', '--color-surface-2: #27272A', '--color-primary: #2563EB', '--color-primary-ink: #FFFFFF', 'prefers-reduced-motion: reduce'].every((x) => dark.includes(x)))
}
check('图表：类型表里有 diagram，指向细则；diagram.css 在、四种图都有、没有脚本', body.includes('`diagram`') && body.includes('references/diagram.md') && (() => { const css = fs.readFileSync(path.join(dir, 'diagram.css'), 'utf8'); return ['.mm-root', '.tr-row', '.rm-bar', '.ar-layer'].every((x) => css.includes(x)) && !/<script|javascript:|@import|url\(/i.test(css) })())
{
  const md = fs.readFileSync(path.join(dir, 'references', 'diagram.md'), 'utf8')
  const fx = fs.readFileSync(path.join(dir, 'references', 'diagram-fx.md'), 'utf8')
  const css = fs.readFileSync(path.join(dir, 'diagram.css'), 'utf8')
  check('图表细则：申报书炫酷样式（fx-*）按需拆至 diagram-fx.md，diagram.css 部件齐备且走 tokens', ['## 申报书炫酷样式', 'references/diagram-fx.md'].every((x) => md.includes(x)) && ['fx-page', 'fx-rail', 'fx-flow', 'fx-loop', '--color-primary'].every((x) => fx.includes(x)) && ['.fx-page', '.fx-title', '.fx-panel', '.fx-rail', '.fx-band', '.fx-tag', '.fx-slab', '.fx-item', '.fx-arrow', '.fx-loop', '.fx-ribbon', '.fx-core', '.fx-flow', '.fx-warm', '.fx-cool'].every((x) => css.includes(x)) && /--fx-1: var\(--color-primary/.test(css))
  check('图表细则：先理逻辑骨架请用户确认、版块之间要有关系、照参考图画、字号按画幅定；diagram.css 有 dg-link、字号乘 --dg-scale', ['## 先理逻辑，确认了再画', '逻辑骨架', '（推测）', '## 版块之间要有关系', '## 照参考图画', '## 字号', 'dg-links', '画幅宽 ÷ 70'].every((x) => md.includes(x)) && body.includes('先列「逻辑骨架」请用户确认') && ['.dg-link', '.dg-links', '.dg-link.up', '.dg-link.two'].every((x) => css.includes(x)) && !/font(-size)?: [^;]*\d+px;/.test(css.replace(/calc\([^;]*var\(--dg-scale, 1\.25\)\)/g, '')))
}

// 按 DSH 技能服务（dsh-skill）的校验规则过一遍
const list = await skillProvider.list()
const c = list[0]
check('名字是短横线小写', /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(c.name))
check('候选项字段齐全', c.description.length > 0 && typeof c.source === 'string' && Number.isFinite(c.rank) && c.provider === skillProvider.name &&
  typeof c.invocation.modelInvocable === 'boolean' && typeof c.invocation.userInvocable === 'boolean')
const def = await skillProvider.get(c)
check('载入的内容是 SKILL.md 加上设计系统一节，带资源目录', def.content.startsWith(body) && def.content.slice(body.length).includes('## 设计系统') && def.resourceBase.kind === 'directory' && def.name === c.name && def.provider === c.provider)

// 技能那行：有技能服务就挂上
const mounted = []
const fake = (withSkills) => ({
  logger: { warn: () => {} },
  effect: () => {},
  webServer: { register: () => () => {}, getOrigin: () => 'http://127.0.0.1:1' },
  tools: { register: () => {} },
  on: () => {},
  get: () => null,
  inject: (deps, fn) => { if (withSkills && deps.includes('skills')) fn({ skills: { registerProvider: (f) => mounted.push(f({ invalidate() {} })) } }) },
})
skillRow.apply(fake(true))
check('DSH 有技能服务 → 挂上设计技能', mounted.length === 1 && mounted[0] === skillProvider)
let threw = false
try { skillRow.apply(fake(false)) } catch { threw = true }
check('没有技能服务也照常启动', !threw && mounted.length === 1)
apply(fake(true))
check('工作台本体不再自己挂技能（交给技能那行）', mounted.length === 1)

// 工具那行：挂 preview_page；工作台关着时调用会说清楚
const tools = []
toolRow.apply({ tools: { register: (t) => tools.push(t) } })
check('工具那行挂上 preview_page、check_design、look_design、extract_design_system、handoff_design、compare_design、find_photos、find_icons、use_icons、find_components、use_fonts、pick_style、save_frame', tools.map((x) => x.name).join() === 'preview_page,read_design_changes,check_design,look_design,extract_design_system,handoff_design,compare_design,find_photos,find_icons,use_icons,find_components,use_fonts,pick_style,save_frame' && tools[0].parameters.required.includes('target') && tools.find(x => x.name === 'extract_design_system').parameters.required.includes('sources') && tools.find(x => x.name === 'compare_design').parameters.required.includes('url'))
check('find_components 已挂接：name、参数与执行', (() => {
  const t = tools.find((x) => x.name === 'find_components')
  return !!t && ['query', 'category', 'needs', 'id', 'count'].every((k) => k in (t.parameters.properties || {})) && /tokens\.css/.test(t.description)
})())
{ const t = tools.find((x) => x.name === 'find_components'); const hit = await t.execute({ query: '旋钮', count: 3 }); check('find_components：搜索命中旋钮', /dial-knob/.test(hit.text) && /id 再次调用 find_components/.test(hit.text), hit.text); const full = await t.execute({ id: 'dial-knob' }); check('find_components：按 id 取精简源码', /```html/.test(full.text) && /```css/.test(full.text) && /```js/.test(full.text) && !/<style data-stage>/.test(full.text) && !/<script data-stage>/.test(full.text) && /接入要点/.test(full.text)) }
const saved = studio.tracker
studio.tracker = null
let msg = ''
try { await previewTool.execute({ target: '/tmp/x.html' }, { agent: { session: { id: 's1' } } }) } catch (e) { msg = e.message }
check('工作台关着 → 提示去插件页打开', /插件页/.test(msg), msg)
msg = ''
try { await checkTool.execute({}, { agent: { session: { id: 's1' } } }) } catch (e) { msg = e.message }
check('工作台关着 → 体检也提示去插件页打开', /插件页/.test(msg), msg)
studio.tracker = saved

// check_design 走一圈：模型调工具 → 轮询里出现 checkReq → 右侧栏交回结果 → 工具拿到那段字
{
  const routes = {}
  const events = {}
  const disposers = []
  const live = [] // DSH 里活着的会话（插件问会话目录用）
  apply({
    logger: { warn: () => {} },
    effect: (fn) => { const d = fn(); if (typeof d === 'function') disposers.push(d) },
    webServer: { register: (r) => { routes[r.path.split('/').pop()] = r.handler; return () => {} }, getOrigin: () => 'http://127.0.0.1:1' },
    tools: { register: () => {} },
    on: (event, handler) => { events[event] = handler },
    get: (name) => (name === 'sessions' ? { list: () => live } : null),
  })
  const call = (name, method, url, body) => new Promise((resolve) => {
    const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : [])
    Object.assign(req, { method, url, headers: { host: '127.0.0.1:1' }, socket: { remoteAddress: '127.0.0.1' } })
    const res = { headersSent: false, writeHead(code) { this.code = code; this.headersSent = true }, end(s) { resolve({ code: this.code, body: JSON.parse(s) }) } }
    routes[name](req, res)
  })
  const exec = { agent: { session: { id: 'sCk' } } }
  const realTracker = studio.tracker
  // 这一段测右侧栏那条路：当这台电脑上没有无头浏览器（有浏览器的那条路见 test-look.mjs）
  const realBrowser = studio.browser
  check('工作台起来时备好无头浏览器（用到才开）', !!realBrowser && typeof realBrowser.withPage === 'function' && realBrowser.running() === false)
  studio.browser = null
  studio.tracker = { snapshot: () => ({ url: '' }) }
  const none = await checkTool.execute({}, exec)
  check('check_design：还没预览 → 让模型先调 preview_page', /preview_page/.test(none.text), none.text)
  studio.tracker = { snapshot: () => ({ url: 'http://127.0.0.1:9/home.html' }) }
  const pending = checkTool.execute({}, exec)
  studio.tracker = realTracker
  const st1 = await call('state', 'GET', '/dsh-design-studio/api/state?session=sCk')
  const id = st1.body.checkReq
  check('check_design：轮询里出现 checkReq', typeof id === 'string' && id.length > 0, JSON.stringify(st1.body))
  const other = await call('state', 'GET', '/dsh-design-studio/api/state?session=sOther')
  check('check_design：别的会话的轮询里没有', other.body.checkReq === undefined)
  const wrong = await call('check', 'POST', '/dsh-design-studio/api/check', { session: 'sCk', id: 'nope', text: 'x' })
  check('check_design：对不上号的结果不收', wrong.body.ok === false)
  const held = await call('check', 'POST', '/dsh-design-studio/api/check', { session: 'sCk', id, text: 'home：没量成（timeout）', measured: 0 })
  const st1b = await call('state', 'GET', '/dsh-design-studio/api/state?session=sCk')
  check('check_design：一屏都没量到的结果先记着，接着等别的右侧栏', held.body.held === true && st1b.body.checkReq === id, JSON.stringify(held.body))
  const right = await call('check', 'POST', '/dsh-design-studio/api/check', { session: 'sCk', id, text: '量了 3 屏，发现 1 个问题：…', measured: 3 })
  const got = await pending
  check('check_design：右侧栏交回的那段字就是工具结果', right.body.ok === true && got.text === '量了 3 屏，发现 1 个问题：…', JSON.stringify(got))
  const st2 = await call('state', 'GET', '/dsh-design-studio/api/state?session=sCk')
  check('check_design：交回以后 checkReq 就没了', st2.body.checkReq === undefined)
  const late = await studio.check('sLate', 50)
  check('check_design：右侧栏没开 → 超时给空，工具说明量不了', late === null)
  const viaTool = await (async () => {
    const real = studio.check
    studio.check = (sid) => real(sid, 50)
    studio.tracker = { snapshot: () => ({ url: 'http://127.0.0.1:9/home.html' }) }
    try { return await checkTool.execute({}, { agent: { session: { id: 'sLate2' } } }) } finally { studio.check = real; studio.tracker = realTracker }
  })()
  check('check_design：右侧栏没开 → 让模型照自查清单自己看', /没开着/.test(viaTool.text) && /自查/.test(viaTool.text), viaTool.text)
  const noReply = await (async () => {
    const real = studio.check
    studio.check = (sid) => real(sid, 300)
    studio.tracker = { snapshot: () => ({ url: 'http://127.0.0.1:9/home.html' }) }
    try {
      const p = checkTool.execute({}, { agent: { session: { id: 'sDead' } } })
      const st = await call('state', 'GET', '/dsh-design-studio/api/state?session=sDead')
      await call('check', 'POST', '/dsh-design-studio/api/check', { session: 'sDead', id: st.body.checkReq, text: 'home：没量成（timeout）', measured: 0 })
      return await p
    } finally { studio.check = real; studio.tracker = realTracker }
  })()
  check('check_design：右侧栏开着但预览没回应 → 到点说清楚没量成', /没回应/.test(noReply.text), noReply.text)
  const openTimeout = await (async () => {
    const real = studio.check
    studio.check = (sid) => real(sid, 80)
    studio.tracker = { snapshot: () => ({ url: 'http://127.0.0.1:9/home.html' }) }
    try {
      const p = checkTool.execute({}, { agent: { session: { id: 'sOpenTo' } } })
      const st = await call('state', 'GET', '/dsh-design-studio/api/state?session=sOpenTo')
      check('check_design (#44)：侧栏轮询已拿到 checkReq', typeof st.body.checkReq === 'string' && st.body.checkReq.length > 0)
      return await p
    } finally { studio.check = real; studio.tracker = realTracker }
  })()
  check('check_design (#44)：侧栏开着但 30 秒超时没收到回传 → 明确提示开着但超时，不再误报「没开着」',
    /开着/.test(openTimeout.text) && /30 秒内没收到量测结果/.test(openTimeout.text) && !/没开着/.test(openTimeout.text), openTimeout.text)
  const closedWithToolbarPoll = await (async () => {
    const real = studio.check
    studio.check = (sid) => real(sid, 80)
    studio.tracker = { snapshot: () => ({ url: 'http://127.0.0.1:9/home.html' }) }
    try {
      const p = checkTool.execute({}, { agent: { session: { id: 'sClosedBar' } } })
      const st = await call('state', 'GET', '/dsh-design-studio/api/state?session=sClosedBar&panel=0')
      check('check_design (#44)：侧栏未开仅顶栏/开关轮询（panel=0）不下发 checkReq', st.body.checkReq === undefined)
      return await p
    } finally { studio.check = real; studio.tracker = realTracker }
  })()
  check('check_design (#44)：侧栏未开但顶栏/开关在轮询（panel=0）→ 仍准确提示「没开着」', /没开着/.test(closedWithToolbarPoll.text), closedWithToolbarPoll.text)
  // 单侧栏收起立即清掉它的 cid 心跳（不等 12 秒 TTL），同会话另一个仍开着的侧栏不受影响
  await call('state', 'GET', '/dsh-design-studio/api/state?session=sCid&panel=1&cid=winA')
  await call('state', 'GET', '/dsh-design-studio/api/state?session=sCid&panel=1&cid=winB')
  await call('state', 'GET', '/dsh-design-studio/api/state?session=sCid&panel=0&cid=winA')
  const stillB = await studio.check('sCid', 50)
  await call('state', 'GET', '/dsh-design-studio/api/state?session=sCid&panel=0&cid=winB')
  const bothClosed = await studio.check('sCid', 50)
  check('check_design (#44)：按 cid 独立维护心跳——关掉 A 窗口时 B 仍在线，两窗都关掉后立刻判离线（不等 12 秒）',
    stillB?.timedOut === true && bothClosed === null, JSON.stringify({ stillB, bothClosed }))
  // look_design 已排队但唯一在线侧栏收起（panel=0）时立即结算，不等 60 秒超时
  await call('state', 'GET', '/dsh-design-studio/api/state?session=sLkClose&panel=1&cid=only1')
  const tLk = Date.now()
  const lkP = studio.look('sLkClose', { screens: ['a.html'] }, 10000)
  await call('state', 'GET', '/dsh-design-studio/api/state?session=sLkClose&panel=0&cid=only1')
  const lkRes = await lkP
  check('look_design (#41/#44)：最后一个在线侧栏收起时立刻结算挂起截图，不等 60 秒超时', lkRes === null && Date.now() - tLk < 2000, JSON.stringify({ lkRes, dt: Date.now() - tLk }))
  // Current design and saved user settings travel with the next real model step.
  {
    const first = path.join(fakeHome, 'opened-a')
    const next = path.join(fakeHome, 'opened-b')
    for (const dir of [first, next]) {
      fs.mkdirSync(dir)
      // 屏按创建时间排：两个文件隔开一点再建（Windows 上同一瞬间建的分不出先后，会按名字排）
      for (const key of ['home.html', 'detail.html']) {
        fs.writeFileSync(path.join(dir, key), '<meta name="dsh-design" content="app 390x844"><title>测试</title>')
        await new Promise((r) => setTimeout(r, 50))
      }
    }
    const session = 'sDesignNotice'
    const modelExec = { agent: { session: { id: session } } }
    const api = (route, body) => call(route, 'POST', '/x', { session, ...body })
    const request = (id, content) => ({ id, role: 'user', source: { kind: 'user' }, content })
    const step = async user => (await events['agent/pre-step'](modelExec, async () => ({ kind: 'enter', messages: [user] }))).messages
    const note = m => m.slice(1).map(n => n.content[0].text).join('\n')
    const open = await api('open', { target: first })
    const user = request('u1', '改首页')
    const initial = await step(user)
    check('从旧稿打开后，普通编辑请求附上设计目录和当前屏，保留用户原消息', open.code === 200 && initial[0] === user
      && note(initial).includes(first) && note(initial).includes('home.html') && initial[1]?.source.form === 'notice')
    check('同一模型步骤重复进入时，当前设计通知不重复', (await step(user)).length === 1)
    const key = 'file|' + first
    const baseline = await api('view', { settings: { target: key, originals: { 'detail.html': { kind: 'app', size: '390x844' } } } })
    check('首次记录界面原值不发手改通知', baseline.code === 200 && !note(await step(request('u2', '看看这个设计'))).includes('保存页面设置'))
    const settings = { target: key, page: 'detail.html', current: { kind: 'tablet', size: '820x1180' }, devices: ['820x1180', '884x1104'] }
    const edited = await api('view', { settings })
    const sameUser = request('u3', '接着改详情')
    const after = note(await step(sameUser))
    check('右侧保存类型、尺寸、设备，立刻进模型下一步的手改通知', edited.code === 200 && after.includes('保存页面设置') && after.includes('detail.html: tablet / 820x1180')
      && after.includes('820x1180、884x1104'))
    const preserved = await previewTool.execute({ target: path.join(first, 'detail.html'), devices: ['390x844'] }, modelExec)
    check('模型显式传入不同设备时保留用户设置，并告知实际设备', preserved.text.includes('已保留用户设置') && preserved.text.includes('820x1180、884x1104')
      && realTracker.snapshot(session).pageSettings.devices.join() === '820x1180,884x1104')
    await api('view', { settings: { target: key, devices: [] } })
    const keptOff = await previewTool.execute({ target: path.join(first, 'detail.html'), devices: ['390x844'] }, modelExec)
    check('用户关闭多设备后，模型仍不能用空列表覆盖回开启', keptOff.text.includes('未开启多设备') && realTracker.snapshot(session).pageSettings.devices.length === 0)
    const manual = await api('open', { target: next })
    const selected = await api('view', { selection: { target: 'file|' + next, screen: 'detail.html' } })
    const switched = note(await step(request('u4', '改刚选中的这屏')))
    check('切项目后仅注入新设计和已选屏，原项目设置留在原项目', manual.code === 200 && selected.code === 200
      && switched.includes(next) && switched.includes('当前屏：detail.html') && !switched.includes(first) && !switched.includes('未开启多设备'))
    await api('view', { selection: { target: 'file|' + first, screen: '' } })
    check('旧设计迟到的点选不能清空当前选中屏', note(await step(request('u4a', '继续当前设计'))).includes('当前屏：detail.html'))
    await api('view', { selection: { target: 'file|' + next, screen: '' } })
    check('取消画布选择后恢复当前预览屏提示', note(await step(request('u4b', '继续当前设计'))).includes('当前屏：home.html'))
    check('新建设计标签不会混入之前手动打开的设计', (await step(request('u5', '[New design system project] Create one'))).length === 1)
    const init = await previewTool.execute({ target: path.join(next, 'home.html'), devices: ['390x844'] }, modelExec)
    check('新设计首次预览可以初始化设备', init.text.includes('390x844') && realTracker.snapshot(session).pageSettings.devices.join() === '390x844')
    await api('open', { target: first })
    const back = note(await step(request('u6', '继续之前的设计')))
    check('切回原作品后送出仍待同步的用户修改', back.includes(first) && back.includes('保存页面设置') && back.includes('未开启多设备'))
    await api('close')
    check('关闭设计后不注入旧项目上下文', (await step(request('u7', '聊新问题'))).length === 1)
  }
  // A reference follows the requested session. New-design uploads use the independent cache.
  {
    const root = path.join(fakeHome, 'reference-project')
    fs.mkdirSync(root)
    fs.writeFileSync(path.join(root, 'index.html'), '<title>Reference test</title>')
    const session = 'refs'
    const entered = await call('open', 'POST', '/x', { session, target: root })
    const data = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j70cAAAAASUVORK5CYII='
    const ref = (extra = {}) => call('ref', 'POST', '/x', { session, data, name: 'reference.png', ...extra })
    const saved = await ref({ targetKey: entered.body.targetKey, root })
    const newDesign = await ref({ newDesign: true })
    const late = await ref({ targetKey: 'directory-0000000000000000' })
    check('参考图：设计内保存、带图新建走各自目录，拒绝错误会话目标', entered.code === 200 && saved.code === 200
      && saved.body.path === path.join(root, 'refs', 'reference.png')
      && newDesign.code === 200 && newDesign.body.path.startsWith(path.join(fakeHome, '.dsh', 'cache', 'dsh-design-studio', 'refs') + path.sep)
      && fs.readFileSync(saved.body.path).toString('base64') === data && fs.readFileSync(newDesign.body.path).toString('base64') === data
      && late.code === 409 && late.body.error === 'designChanged', JSON.stringify([saved.body, newDesign.body, late.body]))
  }
  // 调样式找行号：浏览器给的规则（样式表地址 + 选择器 + 第几条）→ 项目里的文件和行号
  {
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-locate-')))
    fs.mkdirSync(path.join(dir, '样式'))
    fs.writeFileSync(path.join(dir, '样式', 'app.css'), '.a{}\n.btn {\n  color: red\n}\n')
    fs.writeFileSync(path.join(dir, 'home.html'), '<style>\n.btn{padding:0}\n</style>')
    await realTracker.setTarget('sLoc', parseTarget(path.join(dir, 'home.html')), { source: 'tool' })
    const o = realTracker.snapshot('sLoc').origin
    const r = await call('locate', 'POST', '/x', { session: 'sLoc', items: [
      { href: `${o}/${encodeURIComponent('样式')}/app.css`, sel: '.btn', n: 0 }, { href: `${o}/home.html`, sel: '.btn', n: 0 }, { href: `${o}/home.html`, sel: '.nope', n: 0 },
      { href: 'http://evil.example/x.css', sel: '.btn', n: 0 }, { href: `${o}/__dsh_design__/picker.js`, sel: '.btn', n: 0 }, { href: `${o}/../../etc/passwd`, sel: 'x', n: 0 },
    ] })
    const it = r.body.items || []
    check('调样式找行号：样式表（中文目录）和页面里的 <style> 都找到行号', it[0] && it[0].file === '样式/app.css' && it[0].line === 2 && it[1] && it[1].file === 'home.html' && it[1].line === 2, JSON.stringify(it))
    check('调样式找行号：找不到的给文件不给行号；别的地址、插件自己的、跑出目录的一律不管', it[2] && it[2].line === 0 && it[3] === null && it[4] === null && (it[5] === null || it[5].line === 0), JSON.stringify(it))
    const none = await call('locate', 'POST', '/x', { session: 'nobody', items: [{ href: `${o}/home.html`, sel: '.btn', n: 0 }] })
    check('调样式找行号：别的会话（没开着预览）一律给空', JSON.stringify(none.body.items) === '[null]', JSON.stringify(none.body))
    fs.rmSync(dir, { recursive: true, force: true })
  }
  // 转成代码面板：新会话（没跑过工具，插件不知道目录）从设计库打开了小程序设计 → 问 DSH 要会话目录，认出 HBuilderX 项目（issue #4）
  {
    const hb = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-hbx-')))
    fs.writeFileSync(path.join(hb, 'manifest.json'), '{ "vueVersion": "3" }')
    fs.writeFileSync(path.join(hb, 'pages.json'), '{ "pages": [] }')
    fs.mkdirSync(path.join(hb, '面馆'))
    fs.writeFileSync(path.join(hb, '面馆', 'menu.html'), '<!doctype html><meta name="dsh-design" content="miniprogram"><title>点单</title><p>点单')
    await realTracker.setTarget('sHbx', parseTarget(path.join(hb, '面馆', 'menu.html')), { source: 'user' })
    const before = await call('project', 'GET', '/x?session=sHbx')
    live.push({ id: 'sHbx', header: { cwd: hb } })
    const r = await call('project', 'GET', '/x?session=sHbx')
    check('转成代码面板：新会话问 DSH 要目录 → 认出 HBuilderX 项目，默认「跟项目一样」、放进项目；小程序设计带上 kind', r.body.cwd === hb && r.body.fw === 'same' && r.body.dest === hb && r.body.kind === 'miniprogram' && r.body.project.framework === 'uniapp' && before.body.cwd !== hb, JSON.stringify([before.body.cwd, r.body.cwd, r.body.fw, r.body.dest, r.body.kind]))
    live.length = 0
    fs.rmSync(hb, { recursive: true, force: true })
  }
  // 会话级开关（issue #37）：按会话启停设计台工具、技能、预步骤通知和自动预览，重启可保留，归档时清理
  {
    const regTools = []
    toolRow.apply({ tools: { register: (t, opts) => regTools.push({ t, opts }) } })
    let skillInv = 0
    const ac = new AbortController()
    skillRow.apply({
      logger: { warn: () => {} },
      inject: (deps, fn) => {
        if (deps.includes('skills')) fn({ skills: { registerProvider: (f) => f({ signal: ac.signal, invalidate: () => { skillInv++ } }) } })
      },
    })
    const callRaw = (name, method, url, rawBody) => new Promise((resolve) => {
      const req = Readable.from(rawBody !== undefined ? [Buffer.from(rawBody)] : [])
      Object.assign(req, { method, url, headers: { host: '127.0.0.1:1' }, socket: { remoteAddress: '127.0.0.1' } })
      const res = { headersSent: false, writeHead(code) { this.code = code; this.headersSent = true }, end(s) { resolve({ code: this.code, body: JSON.parse(s) }) } }
      routes[name](req, res)
    })
    const stInit = await call('state', 'GET', '/dsh-design-studio/api/state?session=sTogA')
    const badMethod = await callRaw('toggle', 'GET', '/dsh-design-studio/api/toggle')
    const badJson = await callRaw('toggle', 'POST', '/dsh-design-studio/api/toggle', '{bad')
    const badMissing = await call('toggle', 'POST', '/dsh-design-studio/api/toggle', { session: '', enabled: false })
    const badLong = await call('toggle', 'POST', '/dsh-design-studio/api/toggle', { session: 'x'.repeat(300), enabled: false })
    const badBool = await call('toggle', 'POST', '/dsh-design-studio/api/toggle', { session: 'sTogA', enabled: 'false' })
    const badNoBool = await call('toggle', 'POST', '/dsh-design-studio/api/toggle', { session: 'sTogA' })
    const offRes = await call('toggle', 'POST', '/dsh-design-studio/api/toggle', { session: 'sTogA', enabled: false })
    const stOff = await call('state', 'GET', '/dsh-design-studio/api/state?session=sTogA')
    const stOther = await call('state', 'GET', '/dsh-design-studio/api/state?session=sTogB')
    const scopeA = { scope: { session: { id: 'sTogA' } } }
    const scopeB = { scope: { session: { id: 'sTogB' } } }
    const listOff = await skillProvider.list(scopeA)
    const getOff = await skillProvider.get(designSkill, scopeA)
    const listOther = await skillProvider.list(scopeB)
    const toolsOff = regTools.every(({ opts }) => opts?.when({ agent: { session: { id: 'sTogA' } } }) === false)
    const toolsOther = regTools.every(({ opts }) => opts?.when({ agent: { session: { id: 'sTogB' } } }) === true)
    let guardMsg = ''
    try { await regTools[0].t.execute({ target: '/tmp/x.html' }, { agent: { session: { id: 'sTogA' } } }) } catch (e) { guardMsg = e.message }
    // 关闭后 open / view / close 回包均保留 enabled: false，且 agent/pre-step 不注入设计台通知
    const tmpDir = path.join(fakeHome, 'tog-design')
    fs.mkdirSync(tmpDir)
    fs.writeFileSync(path.join(tmpDir, 'home.html'), '<meta name="dsh-design" content="web"><title>测试A</title>')
    fs.writeFileSync(path.join(tmpDir, 'detail.html'), '<meta name="dsh-design" content="web"><title>测试B</title>')
    const openOff = await call('open', 'POST', '/x', { session: 'sTogA', target: tmpDir })
    const viewOff = await call('view', 'POST', '/x', { session: 'sTogA', focus: 'detail.html' })
    const userMsg = { id: 'uTog', role: 'user', source: { kind: 'user' }, content: '改首页' }
    const preOff = await events['agent/pre-step']({ agent: { session: { id: 'sTogA' } } }, async () => ({ kind: 'enter', messages: [userMsg] }))
    const closeOff = await call('close', 'POST', '/x', { session: 'sTogA' })
    await call('open', 'POST', '/x', { session: 'sTogA', target: tmpDir })
    // 持久化目录按会话独立文件记下了关闭的会话
    const disabledDir = path.join(fakeHome, '.dsh', 'cache', 'dsh-design-studio-disabled')
    const savedDisabled = fs.readdirSync(disabledDir).filter(f => f.endsWith('.json')).map(f => JSON.parse(fs.readFileSync(path.join(disabledDir, f), 'utf8')).id)
    // 重新打开 → 工具、技能和通知恢复，且再次触发技能缓存失效
    const onRes = await call('toggle', 'POST', '/dsh-design-studio/api/toggle', { session: 'sTogA', enabled: true })
    const listBack = await skillProvider.list(scopeA)
    const toolsBack = regTools.every(({ opts }) => opts?.when({ agent: { session: { id: 'sTogA' } } }) === true)
    const preOn = await events['agent/pre-step']({ agent: { session: { id: 'sTogA' } } }, async () => ({ kind: 'enter', messages: [userMsg] }))
    // 写盘失败 → 返回 500。目录被普通文件占住时没有会话标记，仍沿用未标记会话的状态。
    fs.rmSync(disabledDir, { recursive: true, force: true })
    fs.writeFileSync(disabledDir, 'block') // 同名普通文件占坑导致 mkdir/write 必败
    const invBeforeFail = skillInv
    const failRes = await call('toggle', 'POST', '/dsh-design-studio/api/toggle', { session: 'sPersistFail', enabled: false })
    const blockedState = await call('state', 'GET', '/dsh-design-studio/api/state?session=sPersistFail')
    const memAfterFail = studio.isEnabled('sPersistFail')
    const invAfterFail = skillInv
    fs.rmSync(disabledDir, { force: true }) // 恢复存储
    const retryRes = await call('toggle', 'POST', '/dsh-design-studio/api/toggle', { session: 'sPersistFail', enabled: false })
    // 归档会话保留关闭记录，卸载技能提供者不再触发失效回调
    await call('toggle', 'POST', '/dsh-design-studio/api/toggle', { session: 'sTogArc', enabled: false })
    events['workspace/session-archived']({ sessionId: 'sTogArc' })
    const stArc = await call('state', 'GET', '/dsh-design-studio/api/state?session=sTogArc')
    const invBeforeAbort = skillInv
    ac.abort()
    await call('toggle', 'POST', '/dsh-design-studio/api/toggle', { session: 'sTogA', enabled: false })
    await call('toggle', 'POST', '/dsh-design-studio/api/toggle', { session: 'sTogA', enabled: true })
    check('会话级开关：校验方法与参数（非 POST 405，非法 JSON / 缺 session / 超长 / 非布尔 enabled 均返 400）',
      badMethod.code === 405 && badJson.code === 400 && badMissing.code === 400 && badLong.code === 400 && badBool.code === 400 && badNoBool.code === 400,
      JSON.stringify([badMethod.code, badJson.code, badMissing.code, badLong.code, badBool.code, badNoBool.code]))
    check('会话级开关：未标记的旧会话开启，关闭只影响当前会话；open / view / close 回包均保留开关及来源',
      stInit.body.enabled === true && stInit.body.enabledBy === 'implicit' && offRes.code === 200 && offRes.body.enabled === false &&
      stOff.body.enabled === false && stOther.body.enabled === true && savedDisabled.includes('sTogA') && onRes.body.enabled === true &&
      [offRes, onRes, stOff, openOff, viewOff, closeOff].every(r => r.body.enabledBy === 'manual') &&
      openOff.body.enabled === false && viewOff.body.enabled === false && closeOff.body.enabled === false)
    check('会话级开关：写盘失败返 500 且不改开关不刷缓存，恢复后重试成功',
      failRes.code === 500 && failRes.body.ok === false && memAfterFail === true && invAfterFail === invBeforeFail &&
      blockedState.code === 200 && blockedState.body.enabled && blockedState.body.enabledBy === 'implicit' &&
      retryRes.code === 200 && retryRes.body.enabled === false,
      JSON.stringify({ failRes, memAfterFail, enabledBy: blockedState.body.enabledBy, invBeforeFail, invAfterFail, retryRes }))
    check('会话级开关：关闭后 14 个工具 when 返回 false、强行执行报错、ui-design 技能隐身并刷新缓存，其他会话不受影响',
      regTools.length === 14 && toolsOff && toolsOther && /已关闭设计工作台/.test(guardMsg) &&
      listOff.length === 0 && getOff === undefined && listOther.length === 1 && listBack.length === 1 && toolsBack && skillInv >= 3 && skillInv === invBeforeAbort)
    check('会话级开关：关闭后 agent/pre-step 不注入设计上下文，重开恢复；会话归档保留开关',
      preOff.messages.length === 1 && preOn.messages.length > 1 && stArc.body.enabled === false && stArc.body.enabledBy === 'manual')
    const patchText = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'cordis.patch.yml'), 'utf8')
    check('触发词收紧：在已有工程里加功能、修问题不启动设计台（#37），把老项目改好看才加载，而且只走 existing-project.md；开关关闭时不启动',
      /在已有前端工程里加功能、修问题[^。]*不加载/.test(designSkill.description) && /把已有项目的界面改好看/.test(designSkill.description) &&
      body.includes('在现有工程里加功能、修问题，直接改代码') && /把已有项目改好看[^\n]*references\/existing-project\.md/.test(body) && patchText.includes('disabled by the user'))
    const old = fs.readFileSync(path.join(dir, 'references', 'existing-project.md'), 'utf8')
    check('改已有项目的细则：不动功能文案和依赖，登录请用户来、不绕过去，改了公共样式要抽查别的页面，说清怎么退回',
      ['不加依赖', '不加临时登录页', '没点名', '怎么退回', '/#/login', 'BROWSER=none'].every((x) => old.includes(x)))
  }
  studio.tracker = { snapshot: () => ({ url: 'http://127.0.0.1:9/home.html' }) }
  const t0 = Date.now()
  const waiting = checkTool.execute({}, exec)
  studio.browser = realBrowser
  disposers.forEach((d) => d())
  const stopped = await waiting
  studio.tracker = realTracker
  check('check_design：插件停掉时等着的体检马上返回', Date.now() - t0 < 1000 && /没开着/.test(stopped.text) && studio.check === null, stopped.text)
  check('插件停掉时无头浏览器也收走', studio.browser === null)
  // 模拟 DSH 冷重启：前一个实例完全停掉后再挂载新实例，确认从磁盘重载 sPersistFail 仍保持关闭
  {
    const routes2 = {}
    const disposers2 = []
    apply({
      logger: { warn: () => {} },
      effect: (fn) => { const d = fn(); if (typeof d === 'function') disposers2.push(d) },
      webServer: { register: (r) => { routes2[r.path.split('/').pop()] = r.handler; return () => {} }, getOrigin: () => 'http://127.0.0.1:1' },
      tools: { register: () => {} },
      on: () => {},
      get: () => null,
    })
    const reloaded = await new Promise((resolve) => {
      const req = Readable.from([])
      Object.assign(req, { method: 'GET', url: '/dsh-design-studio/api/state?session=sPersistFail', headers: { host: '127.0.0.1:1' }, socket: { remoteAddress: '127.0.0.1' } })
      const res = { headersSent: false, writeHead(code) { this.code = code; this.headersSent = true }, end(s) { resolve({ code: this.code, body: JSON.parse(s) }) } }
      routes2.state(req, res)
    })
    const reloadSkill = await skillProvider.list({ scope: { session: { id: 'sPersistFail' } } })
    // 多实例并发共享目录：两个实例分别关闭 sMultiA 和 sMultiB 互不覆盖，且 A 能更新 B 写入的独立标记文件
    const routes3 = {}
    const disposers3 = []
    apply({
      logger: { warn: () => {} },
      effect: (fn) => { const d = fn(); if (typeof d === 'function') disposers3.push(d) },
      webServer: { register: (r) => { routes3[r.path.split('/').pop()] = r.handler; return () => {} }, getOrigin: () => 'http://127.0.0.1:1' },
      tools: { register: () => {} },
      on: () => {},
      get: () => null,
    })
    const postTo = (rt, body) => new Promise((resolve) => {
      const req = Readable.from([Buffer.from(JSON.stringify(body))])
      Object.assign(req, { method: 'POST', url: '/dsh-design-studio/api/toggle', headers: { host: '127.0.0.1:1' }, socket: { remoteAddress: '127.0.0.1' } })
      const res = { headersSent: false, writeHead(code) { this.code = code; this.headersSent = true }, end(s) { resolve({ code: this.code, body: JSON.parse(s) }) } }
      rt.toggle(req, res)
    })
    const [mA, mB] = await Promise.all([
      postTo(routes2, { session: 'sMultiA', enabled: false }),
      postTo(routes3, { session: 'sMultiB', enabled: false }),
    ])
    const getFrom = (rt, sid) => new Promise((resolve) => {
      const req = Readable.from([])
      Object.assign(req, { method: 'GET', url: '/dsh-design-studio/api/state?session=' + encodeURIComponent(sid), headers: { host: '127.0.0.1:1' }, socket: { remoteAddress: '127.0.0.1' } })
      const res = { headersSent: false, writeHead(code) { this.code = code; this.headersSent = true }, end(s) { resolve({ code: this.code, body: JSON.parse(s) }) } }
      rt.state(req, res)
    })
    // 实例 3 关闭 sMultiB 后，已运行的实例 2 实时读到 false；实例 2 开启 sMultiB 后，实例 3 实时读到 true
    const crossOffSeenBy2 = (await getFrom(routes2, 'sMultiB')).body.enabled
    const dd = path.join(fakeHome, '.dsh', 'cache', 'dsh-design-studio-disabled')
    const bothSaved = fs.readdirSync(dd).filter(f => f.endsWith('.json')).map(f => JSON.parse(fs.readFileSync(path.join(dd, f), 'utf8')).id)
    const multiOn = await postTo(routes2, { session: 'sMultiB', enabled: true })
    const crossOnSeenBy3 = (await getFrom(routes3, 'sMultiB')).body.enabled
    const afterDisk = fs.readdirSync(dd).filter(f => f.endsWith('.json')).map(f => JSON.parse(fs.readFileSync(path.join(dd, f), 'utf8')))
    const restamp = studio.restampBlank
    disposers2.forEach((d) => d())
    const keptRestamp = studio.restampBlank === restamp
    disposers3.forEach((d) => d())
    check('会话级开关：卸载旧实例保留当前默认开关回调，卸载当前实例时清除',
      typeof restamp === 'function' && keptRestamp && studio.restampBlank === null)
    check('会话级开关：模拟重启冷重载后持久化生效，双实例并发关闭互不覆盖且跨实例实时读到最新状态',
      reloaded.body.enabled === false && reloadSkill.length === 0 && mA.code === 200 && mB.code === 200 &&
      crossOffSeenBy2 === false && bothSaved.includes('sMultiA') && bothSaved.includes('sMultiB') &&
      multiOn.code === 200 && crossOnSeenBy3 === true && afterDisk.some(m => m.id === 'sMultiA' && m.enabled === false) &&
      afterDisk.some(m => m.id === 'sMultiB' && m.enabled === true && !m.auto),
      JSON.stringify({ reloaded: reloaded.body.enabled, reloadSkill, crossOffSeenBy2, bothSaved, multiOn, crossOnSeenBy3, afterDisk }))
  }
}

// 自动打开预览那行：开着 +1，关掉还原
const effects = []
const before = studio.autoOpen
autoRow.apply({ effect: (fn) => effects.push(fn()) })
check('自动打开预览那行开着', studio.autoOpen === before + 1)
effects.forEach((d) => d())
check('关掉就还原', studio.autoOpen === before)

// bundle patch：每行的入口包里都有；设计模式带齐标准模式的插件
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
const patch = fs.readFileSync(path.join(root, 'cordis.patch.yml'), 'utf8').replace(/\r\n/g, '\n') // Windows 上签出可能是 CRLF
const rowNames = [...patch.matchAll(/^\s+name: '?(dsh-design-studio[^'\s]*)'?$/gm)].map((m) => m[1])
check('patch 里的几行都能从包里找到', rowNames.length >= 6 && rowNames.every((n) => n === 'dsh-design-studio' || pkg.exports['./' + n.split('/')[1]]), rowNames.join(','))
for (const sub of ['auto', 'default-on', 'offline', 'annotations', 'tool', 'skill', 'preset']) {
  const ok = ['zh', 'en'].every((l) => {
    const f = pkg.exports[`./${sub}/locale/*.json`]
    const meta = f && JSON.parse(fs.readFileSync(path.join(root, f.replace('*', l)), 'utf8')).meta
    return meta && meta.title && meta.description
  })
  check(`${sub} 那行有中英文名字和说明`, ok)
}
check('有设计模式', /- id: preset-design\n\s+name: dsh-design-studio\/preset\n/.test(patch) && /\n\s+id: design\n/.test(patch))
check('设计模式优先交完整交互稿并保留预览、检查和交接工具',
  ['first pass', 'core flow', 'preview_page', 'check_design', 'look_design', 'handoff_design', 'compare_design'].every((x) => patch.includes(x)))
const need = ['dsh-persona', 'dsh-tool-bash', 'dsh-tool-pwsh', 'dsh-tool-fs', 'dsh-tool-fs-search', 'dsh-skill-filesystem', 'dsh-tool-skill', 'dsh-plan-mode', 'dsh-compaction-basic', 'dsh-tool-subagent', 'dsh-tool-ask-user', 'dsh-tool-todo', 'dsh-tool-web']
check('设计模式带齐标准模式的工具', need.every((n) => patch.includes(`'@deepseek-ai/${n}'`)))
check('设计模式挂了预览工具和设计技能', /name: dsh-design-studio\/tool\n\s+- id: design-skill\n\s+name: dsh-design-studio\/skill\s*$/.test(patch))
// 设计模式那行自己不引 @deepseek-ai/*（用 link: 装在 DSH 目录外面时找不到），照官方预设的样子注册
{
  const src = fs.readFileSync(path.join(root, 'lib', 'preset.js'), 'utf8')
  check('设计模式那行不引 DSH 的包', !/from\s+['"]@deepseek-ai\//.test(src))
  const got = []
  const off = () => { got.push('off') }
  const cfg = { id: 'design', plugins: [] }
  const it = new DesignPreset({ agentPresets: { register: async (c) => { got.push(c); return off } } }, cfg)[Symbol.for('cordis.init')]()
  const first = await it.next()
  check('设计模式按官方预设的方式注册、交出反注册', got[0] === cfg && first.value === off && DesignPreset.inject.includes('agentPresets') && DesignPreset[Symbol.for('cordis.group')] === true)
}
// 装好的 DSH 里有的话，拿它的标准模式比一比：少了哪个插件
try {
  const req = createRequire(import.meta.url)
  const std = fs.readFileSync(req.resolve('@deepseek-ai/dsh-web-app/presets/standard.patch.yml'), 'utf8')
  const names = (t) => new Set([...t.matchAll(/name: '(@deepseek-ai\/[^']+)'/g)].map((m) => m[1]))
  const mine = names(patch)
  // list-agents 只有 0.2.1 有、0.2.2 去掉了；写上它新版就装不上，所以旧版少它不算
  const missing = [...names(std)].filter((n) => !mine.has(n) && n !== '@deepseek-ai/dsh-agent-preset' && n !== '@deepseek-ai/dsh-tool-subagent-control/list-agents')
  check('和装好的 DSH 标准模式一致', missing.length === 0, missing.join(','))
  // 反过来：标准模式里已经没有的插件（比如 0.2.2 去掉的 list-agents），设计模式也不能留——装不上会让整个设计模式不出来
  const extra = [...mine].filter((n) => !names(std).has(n))
  check('设计模式没有 DSH 已经去掉的插件', extra.length === 0, extra.join(','))
} catch { /* 没装 DSH 就不比 */ }

console.log(`\n${pass} 通过，${fail} 失败`)
process.exit(fail ? 1 : 0)
