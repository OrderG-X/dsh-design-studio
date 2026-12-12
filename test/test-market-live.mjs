/**
 * 设计库详情「实时预览」：
 *   - 能实时跑的模板一打开就自动开实时页（截图先垫着），失败安静地留在截图，按钮还能再试
 *   - 请求发出后换到新版（或别的一套），旧回包晚到也不能把旧页面写回来
 *   - 实时页里点链接 / 返回（picker 报 nav）：换到对应那屏，底下圆点跟着走
 * 用一个最小的 hooks 运行时（按调用顺序记状态、依赖变了才跑 effect）把 MarketDetail 渲染几遍。
 */
import fs from 'node:fs'

const src = fs.readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8')
let slots = []
let idx = 0
let fxQueue = []
let cleanups = new Map()
const react = {
  createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
  useState: (init) => {
    const i = idx++
    if (!(i in slots)) slots[i] = typeof init === 'function' ? init() : init
    return [slots[i], (v) => { slots[i] = typeof v === 'function' ? v(slots[i]) : v }]
  },
  useEffect: (fn, deps) => {
    const i = idx++
    const old = slots[i]
    if (old && deps && old.length === deps.length && deps.every((d, j) => Object.is(d, old[j]))) return
    slots[i] = deps || null
    fxQueue.push([i, fn])
  },
  useRef: (v = null) => { const i = idx++; if (!(i in slots)) slots[i] = { current: v }; return slots[i] },
  useCallback: (fn) => fn,
  useMemo: (fn) => fn(),
  useLayoutEffect: () => {},
}
const winListeners = new Map()
let mod
globalThis.window = {
  __ModuleLoader__: { load: ({ factory }) => { mod = factory((name) => (name === 'react' ? react : null)) } },
  addEventListener: (k, fn) => { if (!winListeners.has(k)) winListeners.set(k, new Set()); winListeners.get(k).add(fn) },
  removeEventListener: (k, fn) => { winListeners.get(k)?.delete(fn) },
}
globalThis.location = { origin: 'http://127.0.0.1:1' }
new Function(src)()
const { MarketDetail, makeT } = mod._test

let pass = 0
let fail = 0
function check(name, ok, extra = '') {
  if (ok) { pass++; console.log(`✓ ${name}`) } else { fail++; console.log(`✗ ${name} ${extra}`) }
}

// 假接口：mlive 的回包手动放行（ok / 报错 / 另一版）；mstage 给两张截图
const pending = []
globalThis.fetch = async (url, opt) => {
  const body = opt && opt.body ? JSON.parse(opt.body) : {}
  if (String(url).endsWith('mlive')) {
    return new Promise((ok) => pending.push({
      body,
      reply: (data) => ok({ ok: true, status: 200, json: async () => data }),
      fail: () => ok({ ok: false, status: 502, json: async () => ({ error: 'offline' }) }),
    }))
  }
  if (String(url).endsWith('mstage')) return { ok: true, status: 200, json: async () => ({ shots: ['_shots/home.jpg', '_shots/detail.jpg'] }) }
  return { ok: true, status: 200, json: async () => (String(url).includes('inspire') ? { items: [] } : {}) }
}

const t = makeT({})
const said = []
const base = { id: 'alice__matcha', type: 'template', rev: 'aaa111aaa111', kind: 'app', title: { zh: '抹茶' }, screens: [{ file: 'home.html', title: { zh: '首页' } }, { file: 'detail.html', title: { zh: '详情' } }], license: 'CC0-1.0', author: { login: 'alice' } }
const props = (e) => ({ t, e, onBack: () => {}, onUseTpl: async () => {}, onUseStyle: () => {}, onSay: (m) => said.push(m) })
// 渲染一遍，再跑这遍里依赖变了的 effect（先跑上一次的清理）
const render = (e) => {
  idx = 0
  fxQueue = []
  const tree = MarketDetail(props(e))
  for (const [i, fn] of fxQueue) {
    const c = cleanups.get(i)
    if (typeof c === 'function') c()
    cleanups.set(i, fn())
  }
  return tree
}
const reset = () => { for (const c of cleanups.values()) if (typeof c === 'function') c(); cleanups = new Map(); slots = []; said.length = 0; pending.length = 0 }
function find(node, pred) {
  if (!node || typeof node !== 'object') return null
  if (Array.isArray(node)) { for (const x of node) { const f = find(x, pred); if (f) return f } return null }
  if (pred(node)) return node
  return find(node.children, pred)
}
function all(node, pred, out = []) {
  if (!node || typeof node !== 'object') return out
  if (Array.isArray(node)) { node.forEach((x) => all(x, pred, out)); return out }
  if (pred(node)) out.push(node)
  all(node.children, pred, out)
  return out
}
// 舞台在 FitStage 里（子组件不展开）：iframe / 图在它的 children 里
const btn = (tree, label) => find(tree, (n) => n.type === 'button' && n.children && n.children.includes(t(label)))
// 展台左上的看法切换（data-k：single 实时交互 / grid 全部 N 屏）；FitStage 里的那台真机
const seg = (tree, k) => find(tree, (n) => n.type === 'button' && n.props['data-k'] === k)
const stageOf = (tree) => find(tree, (n) => typeof n.type === 'function' && n.type.name === 'FitStage')
const iframe = (tree) => find(tree, (n) => n.type === 'iframe' && n.props.className === 'live')
const curLayer = (tree) => find(tree, (n) => typeof n.props?.className === 'string' && /^ddp-stscr cur/.test(n.props.className))
const tick = async () => { for (let k = 0; k < 4; k++) await new Promise((ok) => setTimeout(ok, 0)) }
const okReply = (e) => ({ origin: 'http://127.0.0.1:9', screens: ['home.html', 'detail.html'], id: e.id, rev: e.rev })

// 1) 打开就自动开实时页：截图先垫着，按钮是「看截图」
reset()
let tree = render(base)
await tick()
tree = render(base)
check('打开详情：能实时跑的模板自动发 mlive（带版本），不用点按钮', pending.length === 1 && pending[0].body.rev === base.rev, JSON.stringify(pending.map((p) => p.body)))
check('等实时页时：截图先垫着，「实时交互」已按下、在等（随时能切到「全部 N 屏」看静态图）', !!find(stageOf(tree), (n) => n.type === 'img' && /mshot/.test(n.props.src)) &&
  seg(tree, 'single')?.props['aria-pressed'] === true && seg(tree, 'single')?.props['aria-busy'] === true && !!btn(tree, 'mkLiveView') && seg(tree, 'grid')?.props['aria-pressed'] === false && !iframe(tree))

// 2) 回包和当前版本一致 → 显示实时页（沙盒只放我们带 nonce 的 picker），截图垫在下面等它载好
pending.shift().reply(okReply(base))
await tick()
tree = render(base)
const fr = iframe(tree)
check('版本对得上：显示实时页，沙盒 allow-scripts allow-same-origin', !!fr && fr.props.src === 'http://127.0.0.1:9/home.html' && fr.props.sandbox === 'allow-scripts allow-same-origin', JSON.stringify(fr && fr.props))
check('实时页还没载好：同一屏的截图垫在下面（不白闪）', all(stageOf(tree), (n) => n.type === 'img' && /mshot/.test(n.props.src)).length === 1)
// 载好：先走真实 hello → init → ready 握手，再发 demo 打开试用模式（页面里的链接、返回报给我们换屏）
const send = (data, source = fakeWin, origin = 'http://127.0.0.1:9') => { for (const fn of winListeners.get('message') || []) fn({ data, source, origin }) }
const posted = []
const fakeWin = { postMessage: (m, o) => posted.push([m, o]) }
fr.props.ref({ contentWindow: fakeWin })
send({ dshDesign: 1, type: 'hello' })
send({ dshDesign: 1, type: 'ready' })
tree = render(base)
check('实时页载好：先回 init 再发 demo（只发给预览端口自己的源）；App 带 touch:true（鼠标按住拖 = 手指划）',
  posted.some(([m, o]) => m.dshDesign === 1 && m.type === 'init' && m.relay === true && o === 'http://127.0.0.1:9') &&
  posted.some(([m, o]) => m.dshDesign === 1 && m.type === 'demo' && m.on === true && m.touch === true && o === 'http://127.0.0.1:9'), JSON.stringify(posted))

// 3) 页面里点了「详情」链接：推进到第 2 屏，圆点跟着走；data-back：按走过的路退回来
send({ dshDesign: 1, type: 'nav', path: '/detail.html' }, { postMessage() {} })
tree = render(base)
check('别的帧（不是正在看的那帧）报的 nav 不认', iframe(tree).props.src.endsWith('/home.html'))
send({ dshDesign: 1, type: 'nav', path: '/detail.html' }, fakeWin, 'http://evil.test')
tree = render(base)
check('别的源报的 nav 不认', iframe(tree).props.src.endsWith('/home.html'))
send({ dshDesign: 1, type: 'nav', path: '/detail.html' })
tree = render(base)
// 底下胶片带（截图缩略图，读屏名是屏名）/ 文字页签里正在看的那屏
const dotsOn = () => all(tree, (n) => n.type === 'button' && n.props['aria-current'] === 'true' && /^(dr-thumb|on)$/.test(n.props.className || '')).map((n) => n.props['aria-label'] || n.children.join(''))
check('点了页面里的链接：推进到「详情」（iOS 推进过场），底下圆点跟着走', curLayer(tree)?.props.className.includes(' push') && find(curLayer(tree), (n) => n.type === 'iframe').props.src.endsWith('/detail.html') && dotsOn().join() === '详情', JSON.stringify({ cls: curLayer(tree)?.props.className, dots: dotsOn() }))
const fr2 = find(curLayer(tree), (n) => n.type === 'iframe')
const win2 = { postMessage() {} }
fr2.props.ref({ contentWindow: win2 })
send({ dshDesign: 1, type: 'hello' }, win2)
send({ dshDesign: 1, type: 'ready' }, win2)
tree = render(base)
send({ dshDesign: 1, type: 'nav', path: '', back: true }, win2)
tree = render(base)
check('data-back：按走过的路退回首页（返回过场），圆点回到首页', curLayer(tree)?.props.className.includes(' pop') && dotsOn().join() === '首页', JSON.stringify({ cls: curLayer(tree)?.props.className, dots: dotsOn() }))

// 4) 同一套出了新版：旧请求晚到 → 丢掉；新版自己的自动请求照常
reset()
tree = render(base)
await tick()
const v2 = { ...base, rev: 'bbb222bbb222' }
tree = render(v2) // 目录刷新：详情换成新版（重新自动开实时页）
await tick()
check('换了新版：新版自己再发一次 mlive', pending.length === 2 && pending[1].body.rev === v2.rev, JSON.stringify(pending.map((p) => p.body)))
pending.shift().reply(okReply(base))
await tick()
tree = render(v2)
check('换了新版后旧回包晚到：不显示旧页面', !iframe(tree))
pending.shift().reply(okReply(v2))
await tick()
tree = render(v2)
check('新版回包：显示实时页', !!iframe(tree))

// 5) 换到别的一套：旧请求晚到 → 丢掉
reset()
tree = render(base)
await tick()
const other = { ...base, id: 'bob__other', rev: 'ccc333ccc333' }
tree = render(other)
await tick()
pending.shift().reply(okReply(base))
await tick()
tree = render(other)
check('换到别的一套后旧回包晚到：不显示', !iframe(tree))

// 6) 自动开的失败（断网、下载不下来）：安静地留在截图，不弹提示，按钮回到「实时预览」；用户再点失败才提示
reset()
tree = render(base)
await tick()
pending.shift().fail()
await tick()
tree = render(base)
check('自动开实时页失败：退回截图、不弹提示，「实时交互」不再转圈、点了能重试', !iframe(tree) && !!find(stageOf(tree), (n) => n.type === 'img' && /mshot/.test(n.props.src)) && !said.length && !!btn(tree, 'mkLiveView') && !seg(tree, 'single').props['aria-busy'], JSON.stringify(said))
btn(tree, 'mkLiveView').props.onClick()
await tick()
tree = render(base)
check('用户再点「实时交互」：重新发 mlive', pending.length === 1)
pending.shift().fail()
await tick()
tree = render(base)
check('用户点的失败：提示一句，留在截图', !iframe(tree) && said.length === 1 && said[0].startsWith(t('mkStageFail', { msg: '' }).slice(0, 3)), JSON.stringify(said))

// 7) 服务端已经换成新版（回包版本不同）：自动开的安静退回截图；用户点的提示刚出了新版
reset()
tree = render(base)
await tick()
pending.shift().reply({ ...okReply(base), rev: 'ddd444ddd444' })
await tick()
tree = render(base)
check('自动开时回包是另一版：不显示、不提示，退回截图', !iframe(tree) && !said.length && !!btn(tree, 'mkLiveView'))
btn(tree, 'mkLiveView').props.onClick()
await tick()
pending.shift().reply({ ...okReply(base), rev: 'ddd444ddd444' })
await tick()
tree = render(base)
check('用户点时回包是另一版：不显示，提示刚出了新版', !iframe(tree) && said.some((m) => m.includes(t('mkErr_stale'))), JSON.stringify(said))

// 8) 「全部 N 屏」随时切到静态截图平铺，再点「实时交互」用已经开好的那份（不再发请求）
reset()
tree = render(base)
await tick()
pending.shift().reply(okReply(base))
await tick()
tree = render(base)
seg(tree, 'grid').props.onClick()
tree = render(base)
check('点「全部 2 屏」：切成静态截图平铺（不挂实时页）', !iframe(tree) && seg(tree, 'grid').props['aria-pressed'] === true && all(tree, (n) => n.props?.className === 'dr-tile').length === 2 && !!btn(tree, 'mkLiveView'))
btn(tree, 'mkLiveView').props.onClick()
tree = render(base)
check('再点「实时交互」：直接用开好的那份，不重发', !!iframe(tree) && pending.length === 0)

// 9) 固定画幅（海报、幻灯片…）不自动开
reset()
tree = render({ ...base, kind: 'poster', id: 'x__poster' })
await tick()
check('固定画幅的模板：不自动开实时页', pending.length === 0)

// 10) 演示手机类（App / 小程序 / 平板）：demo 带 touch:true，鼠标按住拖当手指划；网页 / 桌面 touch:false（照常能选字）
for (const [kind, want] of [['app', true], ['miniprogram', true], ['tablet', true], ['web', false], ['desktop', false]]) {
  reset()
  const e = { ...base, kind, id: 'x__' + kind }
  tree = render(e)
  await tick()
  if (!pending.length) { const b = btn(render(e), 'mkLiveView'); if (b) b.props.onClick(); await tick() }
  const req = pending.shift()
  if (!req) { check(`${kind}：开得了实时页`, false); continue }
  req.reply(okReply(e))
  await tick()
  tree = render(e)
  const f = iframe(tree)
  const got = []
  const win = { postMessage: (m, o) => got.push([m, o]) }
  if (f) {
    f.props.ref({ contentWindow: win })
    send({ dshDesign: 1, type: 'hello' }, win)
    send({ dshDesign: 1, type: 'ready' }, win)
  }
  const demo = got.find(([m]) => m.type === 'demo')
  check(`${kind}：实时页的 demo 消息 touch === ${want}`, !!demo && demo[0].on === true && demo[0].touch === want && demo[1] === 'http://127.0.0.1:9', JSON.stringify(got))
}

console.log(`\n${pass} 通过，${fail} 失败`)
if (fail) process.exit(1)
