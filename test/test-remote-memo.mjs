/**
 * 远程看（手机走外网 / 别的电脑打开 DSH 网页）的页面端打包缓存（不用开 DSH）：
 *   node test/test-remote-memo.mjs
 *
 * 用一个最小的 hooks 夹具把 lib/client.js 里的 Screen 跑起来，假 fetch 控制回包的内容和先后：
 * 换目录不串、强刷覆盖同一条、信任变了（退回旧版 / 别的会话）不再用没加规矩的包、在途旧回包被拒收、
 * 错目标回包不显示不存、晚到的旧回包不盖强刷结果、卸载 / 换页 / 刷新时排着的定时器作废。
 */
import fs from 'node:fs'

const raw = fs.readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8')
// 远程看的页面端缓存在 Screen 里，不对外：测试时把它们临时挂到 _test 上
const source = raw.replace('exports._test = {', 'exports._test = { Screen, bundleOf, memoKeyOf, memoPut, memoGet, memoDrop, bundleMemo, memoReset, memoInvalidate,')
if (source === raw) { console.log('✗ client.js 里找不到 exports._test'); process.exit(1) }
let active
let mod
const hook = (factory) => {
  const i = active.i++
  return active.slots[i] ||= factory()
}
const react = {
  createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
  useState: (init) => {
    const s = hook(() => ({ v: typeof init === 'function' ? init() : init }))
    return [s.v, (v) => { s.v = typeof v === 'function' ? v(s.v) : v }]
  },
  useRef: (v = null) => hook(() => ({ current: v })),
  useEffect: (fn, deps) => {
    const s = hook(() => ({ deps: null, cleanup: null }))
    if (!s.deps || !deps || deps.some((v, i) => v !== s.deps[i])) {
      active.effects.push(() => { s.cleanup?.(); s.cleanup = fn() })
      s.deps = deps
    }
  },
  useCallback: (fn) => fn,
  useMemo: (fn) => fn(),
  useLayoutEffect: () => {},
}
globalThis.location = new URL('https://dsh.example')
globalThis.window = {
  __ModuleLoader__: { load: ({ factory }) => { mod = factory((name) => name === 'react' ? react : null) } },
  addEventListener() {},
  removeEventListener() {},
}
new Function(source)()
const { Screen, memoKeyOf, memoPut, memoGet, memoDrop, bundleMemo, memoReset } = mod._test
const instance = (props) => ({ props, slots: [], i: 0, effects: [] })
function render(inst) {
  active = inst
  inst.i = 0
  inst.effects = []
  const tree = Screen(inst.props)
  for (const effect of inst.effects) effect()
  return tree
}
function unmount(inst) {
  for (const slot of inst.slots) slot.cleanup?.()
}
const wait = (ms = 20) => new Promise((resolve) => setTimeout(resolve, ms))
const frames = (tree) => tree.children.flat(Infinity)
  .filter((node) => node?.type === 'iframe').map((node) => ({ html: node.props.srcDoc, sandbox: node.props.sandbox }))
const life = (inst) => inst.slots.find((slot) => slot.current?.seeds)?.current
const clearMemo = () => { for (const key of bundleMemo.keys()) memoDrop(key) }

const src = 'http://127.0.0.1:41001/index.html'
const ORIGIN = 'http://127.0.0.1:41001'
const base = { sid: 's', root: '/design/A', at: 0, trust: 'T1', changes: [] }
const props = (r = base, url = src) => ({ src: url, remote: r, reloadSeq: 0 })
const keyAt = (r) => `${r.at || 0}:${r.trust}`
const put = (html, r = base, url = src, strict = false) => memoPut(memoKeyOf(url, r), keyAt(r), html, ['index.html'], strict)
const last = (inst) => frames(render(inst)).at(-1)

let requests = []
let reply = () => ({ html: 'NEW', strict: false, deps: ['index.html'], root: '/design/A', origin: ORIGIN })
globalThis.fetch = async (url) => {
  requests.push(url)
  const d = await reply(url)
  return { ok: true, json: async () => d }
}
let pass = 0
let fail = 0
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log(`✓ ${name}`) } else { fail++; console.log(`✗ ${name} ${extra}`) } }

// 1. 退回旧版后：memoReset 让当前页不再用留着的非 strict 包
clearMemo(); requests = []
put('OLD_NONSTRICT')
memoReset()
reply = () => ({ html: 'STRICT', strict: true, deps: ['index.html'], root: '/design/A', origin: ORIGIN })
const a = instance(props())
render(a); await wait()
ok('退回后（状态还是旧指纹）：不用留着的包，去服务端取', requests.length === 1 && last(a).html === 'STRICT', JSON.stringify({ n: requests.length, f: last(a) }))
unmount(a)

// 2. 已挂着的屏：信任指纹变了 → 重取
clearMemo(); requests = []
put('OLD_NONSTRICT')
const b = instance(props())
render(b); await wait()
ok('挂上时用留着的包（零请求）', requests.length === 0 && last(b).html === 'OLD_NONSTRICT')
life(b).loading = 0
b.props = props({ ...base, trust: 'T2' })
render(b); await wait(); await wait(500)
ok('轮询到新指纹：已挂着的屏重取', requests.length === 1 && /fresh=1/.test(requests[0]) && last(b).html === 'STRICT', JSON.stringify({ r: requests, f: last(b) }))
unmount(b)

// 3. 别的会话：留着的包是旧指纹存的，新指纹下重新打开 → 不命中
clearMemo(); requests = []
put('OLD_NONSTRICT')
const c = instance(props({ ...base, trust: 'T2' }))
render(c); await wait()
ok('别的会话（新指纹）重新打开：不用旧包', requests.length === 1 && last(c).html === 'STRICT')
unmount(c)

// 4. 请求发出后服务端换了目录：回包是 B 的，不能存到 A 的键下
clearMemo(); requests = []
reply = () => ({ html: 'FROM_B', strict: false, deps: ['index.html'], root: '/design/B', origin: 'http://127.0.0.1:41002' })
const d = instance(props())
render(d); await wait()
ok('错序回包（B 的内容）没进 A 的缓存', !memoGet(memoKeyOf(src, base), keyAt(base)), String(bundleMemo.size))
unmount(d)
reply = () => ({ html: 'NEW', strict: false, deps: ['index.html'], root: '/design/A', origin: ORIGIN })
const d2 = instance(props())
render(d2); await wait()
ok('切回 A：去服务端取，不显示 B', requests.length === 2 && last(d2).html === 'NEW')
unmount(d2)

// 5. 晚到的旧回包不盖强刷结果：X 普通请求挂着，Y 强刷先回来，X 后回来
clearMemo(); requests = []
let releaseOld
reply = (url) => /fresh=1/.test(url)
  ? { html: 'NEW_AFTER_REFRESH', strict: false, deps: ['index.html'], root: '/design/A', origin: ORIGIN }
  : new Promise((r) => { releaseOld = () => r({ html: 'OLD_LATE_REPLY', strict: false, deps: ['index.html'], root: '/design/A', origin: ORIGIN }) })
const x = instance(props())
render(x); await wait()
const y = instance(props())
render(y); await wait()
life(y).loading = 0
y.props = { ...y.props, reloadSeq: 1 }
render(y); await wait(500)
ok('强刷换上了新内容', last(y).html === 'NEW_AFTER_REFRESH', JSON.stringify(last(y)))
releaseOld(); await wait()
const z = instance(props())
render(z); await wait()
ok('X 的旧回包晚到也没盖掉：再打开是强刷的内容', last(z).html === 'NEW_AFTER_REFRESH', JSON.stringify({ f: last(z), n: requests.length }))

// 6. 卸载后的旧回包：同上，X 卸载了再回来
clearMemo(); requests = []
const x2 = instance(props())
render(x2); await wait()
unmount(x2)
releaseOld(); await wait()
ok('卸载后回来的回包不写缓存', bundleMemo.size === 0, String(bundleMemo.size))

// 7. 在途请求按旧信任打包，回来前信任变了：不显示、不存，按新信任重取
clearMemo(); requests = []
let releaseT1
reply = (url) => requests.length === 1
  ? new Promise((r) => { releaseT1 = () => r({ html: 'T1_NONSTRICT', strict: false, deps: ['index.html'], root: '/design/A', origin: ORIGIN }) })
  : { html: 'T2_STRICT', strict: true, deps: ['index.html'], root: '/design/A', origin: ORIGIN }
const e = instance(props())
render(e); await wait()
e.props = props({ ...base, trust: 'T2' })
render(e); await wait()
releaseT1(); await wait(100)
const ef = frames(render(e))
ok('信任变了：旧信任的在途回包没显示，重取到加规矩的那份', !ef.some((f) => f.html === 'T1_NONSTRICT') && ef.at(-1)?.html === 'T2_STRICT' && requests.length === 2, JSON.stringify({ ef, n: requests.length }))
ok('旧信任的回包也没进缓存', ![...bundleMemo.values()].some((v) => v.html === 'T1_NONSTRICT'))
unmount(e)

// 8. 强刷在途时又挂上同一屏（比如切到多尺寸）：这次也强取，不发普通请求（普通请求可能先到服务端拿到旧包）
clearMemo(); requests = []
const pend = []
reply = (url) => /fresh=1/.test(url)
  ? new Promise((r) => pend.push(() => r({ html: 'F_NEW', strict: false, deps: ['index.html'], root: '/design/A', origin: ORIGIN })))
  : { html: 'N_OLD', strict: false, deps: ['index.html'], root: '/design/A', origin: ORIGIN }
const f1 = instance(props())
render(f1); await wait()
life(f1).loading = 0
f1.props = { ...f1.props, reloadSeq: 1 }
render(f1); await wait(500) // 强刷 F 发出，挂着
const n1 = instance(props())
render(n1); await wait()
ok('强刷在途时新挂上的同一屏也强取', /fresh=1/.test(requests.at(-1)) && requests.length === 3, JSON.stringify(requests))
for (const go of pend) go()
await wait()
ok('两份都回来后：缓存里是新内容，新挂上的那屏显示新内容', memoGet(memoKeyOf(src, base), keyAt(base))?.html === 'F_NEW' && frames(render(n1)).at(-1)?.html === 'F_NEW')
unmount(f1); unmount(n1)

// 9. 回包是别的目录的：不显示，重取到自己的再显示
clearMemo(); requests = []
reply = () => requests.length === 1
  ? { html: 'FROM_B', strict: false, deps: ['index.html'], root: '/design/B', origin: 'http://127.0.0.1:41002' }
  : { html: 'BACK_TO_A', strict: false, deps: ['index.html'], root: '/design/A', origin: ORIGIN }
const g = instance(props())
render(g); await wait(); await wait(500)
const gf = frames(render(g))
ok('别的目录的回包不显示；重取后显示自己的', !gf.some((x) => x.html === 'FROM_B') && gf.at(-1)?.html === 'BACK_TO_A' && requests.length === 2, JSON.stringify({ gf, n: requests.length }))
unmount(g)

// 10. 一直对不上：重取三回后当没取回来（显示「没取回来」），不显示错目录的内容、不存
clearMemo(); requests = []
reply = () => ({ html: 'ALWAYS_B', strict: false, deps: ['index.html'], root: '/design/B', origin: ORIGIN })
const h1 = instance(props())
render(h1); await wait(2500)
const htree = render(h1)
ok('一直对不上：重取三回后不显示、显示没取回来、不进缓存', frames(htree).length === 0 && requests.length === 4 && bundleMemo.size === 0 && JSON.stringify(htree).includes('ddp-away'), JSON.stringify({ n: requests.length, m: bundleMemo.size }))
unmount(h1)

// 11. 首次加载的定时器还没跑就卸载：不发请求
clearMemo(); requests = []
reply = () => ({ html: 'X', strict: false, deps: ['index.html'], root: '/design/A', origin: ORIGIN })
const k = instance(props())
render(k)
unmount(k)
await wait(50)
ok('首次加载前就卸载：不发请求、不写缓存', requests.length === 0 && bundleMemo.size === 0, String(requests.length))

// 12. 旧信任的帧已经加进来、还没换上（页面没回话），信任变了：撤掉它，不靠页面回话也会重取
clearMemo(); requests = []
put('PENDING_NONSTRICT')
reply = () => ({ html: 'T2_STRICT', strict: true, deps: ['index.html'], root: '/design/A', origin: ORIGIN })
const m = instance(props())
render(m); await wait()
ok('夹具：旧帧加进来了、还在等换上（loading 未清）', frames(render(m)).some((x) => x.html === 'PENDING_NONSTRICT') && life(m).loading > 0)
m.props = props({ ...base, trust: 'T2' })
render(m); await wait(600)
const mf = frames(render(m))
ok('信任变了：没换上的旧帧撤掉，重取到加规矩的那份', !mf.some((x) => x.html === 'PENDING_NONSTRICT') && mf.at(-1)?.html === 'T2_STRICT' && requests.length === 1, JSON.stringify({ mf, n: requests.length }))
unmount(m)

// 13. 空指纹 → 有指纹：也当作变了（之前显示的帧可能没核对过信任）
clearMemo(); requests = []
const q = instance(props({ ...base, trust: '' }))
render(q); await wait()
life(q).loading = 0
const n0 = requests.length
q.props = props({ ...base, trust: 'T2' })
render(q); await wait(600)
ok('空指纹 → 有指纹：重取一次', requests.length === n0 + 1, String(requests.length - n0))
unmount(q)

// 14. 正在显示没加规矩的帧，信任变了、重取又失败：立刻撤下，显示「没取回来」，不让旧脚本接着跑
clearMemo(); requests = []
put('SHOWN_NONSTRICT')
const w = instance(props())
render(w); await wait()
life(w).loading = 0
reply = () => { throw new Error('offline') }
w.props = props({ ...base, trust: 'T2' })
render(w); await wait(50)
const wtree = render(w)
ok('信任变了：没加规矩的帧立刻撤下', !frames(wtree).some((x) => x.html === 'SHOWN_NONSTRICT'), JSON.stringify(frames(wtree)))
ok('重取失败：显示没取回来', JSON.stringify(wtree).includes('ddp-away'), JSON.stringify(wtree).slice(0, 200))
unmount(w)

// 15. 错目标排了 300ms 重试，期间用户刷新成功：旧重试不再多取一次
clearMemo(); requests = []
reply = () => requests.length === 1
  ? { html: 'FROM_B', strict: false, deps: ['index.html'], root: '/design/B', origin: ORIGIN }
  : { html: 'A_OK', strict: false, deps: ['index.html'], root: '/design/A', origin: ORIGIN }
const u = instance(props())
render(u); await wait() // 第一次回来是 B：拒收，排 300ms 重试
u.props = { ...u.props, reloadSeq: 1 }
render(u); await wait(100) // 用户点刷新（没有当前帧 → 立刻强取）
const n2 = requests.length
await wait(500)
ok('刷新成功后，排着的旧重试没再多取', requests.length === n2 && frames(render(u)).at(-1)?.html === 'A_OK', JSON.stringify({ before: n2, after: requests.length }))
unmount(u)

// 16. 之前连续失败到停了，信任变了：重试次数从头算，再失败一次还会重试
clearMemo(); requests = []
let failN = 0
reply = () => { failN++; throw new Error('offline') }
const v1 = instance(props())
render(v1); await wait(9500) // 首次 + 三次重试都失败（1.5s、3s、4.5s）
const stopped = requests.length
reply = () => requests.length === stopped + 1 ? (() => { throw new Error('blip') })() : { html: 'BACK', strict: true, deps: ['index.html'], root: '/design/A', origin: ORIGIN }
v1.props = props({ ...base, trust: 'T2' })
render(v1); await wait(2000)
ok('失败停下后信任变了：新一轮失败一次仍会重试并取回', requests.length === stopped + 2 && frames(render(v1)).at(-1)?.html === 'BACK', JSON.stringify({ stopped, n: requests.length }))
unmount(v1)

// ── issue #43：打包请求排队（电脑 3 个 / 手机 1 个）、同地址在途共用、选中的插队、不要了就掐掉 ──
{
  const { bundleFetch, bundleQ } = mod._test
  const realFetch = globalThis.fetch
  let calls = []
  // 每个请求挂着，测试里手动放；记下 signal，看掐没掐
  globalThis.fetch = (url, init) => new Promise((resolve, reject) => {
    const c = { url, init, done: false }
    c.ok = (html = 'H:' + url) => { c.done = true; resolve({ ok: true, status: 200, json: async () => ({ html, deps: [], root: '/design/A', origin: ORIGIN }) }) }
    init?.signal?.addEventListener('abort', () => { c.aborted = true; const e = new Error('aborted'); e.name = 'AbortError'; reject(e) })
    calls.push(c)
  })
  const settled = (p) => { const s = { v: undefined, e: undefined, done: false }; p.then((v) => { s.v = v; s.done = true }, (e) => { s.e = e; s.done = true }); return s }
  const mobile = (on) => {
    if (on) { window.matchMedia = (q) => ({ matches: /pointer:\s*coarse/.test(q) }); window.innerWidth = 402 } else { delete window.matchMedia; delete window.innerWidth }
  }
  try {
    // 1. 电脑上最多同时 3 个，放掉一个才发第 4 个
    calls = []
    const ps = ['a', 'b', 'c', 'd', 'e'].map((k) => settled(bundleFetch('/bundle?key=' + k)))
    await wait()
    ok('打包排队：电脑上同时最多 3 个', calls.length === 3 && bundleQ.active === 3 && bundleQ.wait.length === 2, JSON.stringify({ n: calls.length, a: bundleQ.active }))
    calls[0].ok(); await wait()
    ok('打包排队：放掉一个才发下一个', calls.length === 4 && ps[0].done && ps[0].v.html === 'H:/bundle?key=a', String(calls.length))
    for (const c of calls) if (!c.done) c.ok()
    await wait()
    for (const c of calls) if (!c.done) c.ok()
    await wait()
    ok('打包排队：都回来后名额全还上', ps.every((s) => s.done) && bundleQ.active === 0 && bundleQ.wait.length === 0, JSON.stringify({ a: bundleQ.active, w: bundleQ.wait.length }))

    // 2. 手机上一次只取一个
    mobile(true)
    calls = []
    const m1 = settled(bundleFetch('/bundle?key=m1')), m2 = settled(bundleFetch('/bundle?key=m2'))
    await wait()
    ok('打包排队：手机上一次只取一个', calls.length === 1 && bundleQ.wait.length === 1)
    calls[0].ok(); await wait()
    ok('打包排队：手机上前一个回来才取下一个', calls.length === 2 && m1.done && !m2.done)
    calls[1].ok(); await wait()
    mobile(false)

    // 3. 同一个地址（不是强取）在途：共用一个请求；强取另发
    calls = []
    const s1 = settled(bundleFetch('/bundle?key=same', { shared: true })), s2 = settled(bundleFetch('/bundle?key=same', { shared: true }))
    const s3 = settled(bundleFetch('/bundle?key=same', { shared: false }))
    await wait()
    ok('同地址在途共用一个请求；强取不共用', calls.length === 2, String(calls.length))
    calls[0].ok('SHARED'); calls[1].ok('FORCED'); await wait()
    ok('共用的两个都拿到同一份', s1.v?.html === 'SHARED' && s2.v?.html === 'SHARED' && s3.v?.html === 'FORCED' && bundleQ.inflight.size === 0)

    // 4. 名额满了：正在看 / 选中的那屏（front）插到最前面
    calls = []
    const hold = ['h1', 'h2', 'h3'].map((k) => settled(bundleFetch('/bundle?key=' + k)))
    const back = settled(bundleFetch('/bundle?key=back')), sel = settled(bundleFetch('/bundle?key=sel', { front: true }))
    await wait()
    calls[0].ok(); await wait()
    ok('名额空出来先取选中的那屏', calls[3]?.url === '/bundle?key=sel', calls.map((c) => c.url).join())
    for (const c of calls) if (!c.done) c.ok()
    await wait(); for (const c of calls) if (!c.done) c.ok()
    await wait()
    ok('插队的、排后面的都取回来了', hold.every((s) => s.done) && back.done && sel.done)

    // 5. 不要了：排着的直接撤（不发）；在途的、共用的人都不要了才掐掉，名额立刻还
    calls = []
    const busy = ['x1', 'x2', 'x3'].map((k) => settled(bundleFetch('/bundle?key=' + k)))
    const ac = new AbortController()
    const queued = settled(bundleFetch('/bundle?key=queued', { signal: ac.signal }))
    await wait()
    ac.abort(); await wait()
    ok('排着队的不要了：从队里撤掉、不发请求、报 AbortError', queued.done && queued.e?.name === 'AbortError' && bundleQ.wait.length === 0 && !calls.some((c) => c.url === '/bundle?key=queued'))
    for (const c of calls) c.ok()
    await wait()
    calls = []
    const a1 = new AbortController(), a2 = new AbortController()
    const u1 = settled(bundleFetch('/bundle?key=two', { signal: a1.signal, shared: true })), u2 = settled(bundleFetch('/bundle?key=two', { signal: a2.signal, shared: true }))
    await wait()
    a1.abort(); await wait()
    ok('共用的一个人不要了：请求不掐，另一个照样等', calls.length === 1 && !calls[0].aborted && u1.e?.name === 'AbortError' && !u2.done)
    a2.abort(); await wait()
    ok('都不要了：真的掐掉请求、名额立刻还', calls[0].aborted === true && u2.e?.name === 'AbortError' && bundleQ.active === 0, JSON.stringify({ a: bundleQ.active }))
    void busy
  } finally {
    globalThis.fetch = realFetch
    mobile(false)
  }
}

// ── issue #43：Screen 卸载 / 换页时，在途的打包请求真的掐掉 ──
{
  const realFetch = globalThis.fetch
  const sigs = []
  globalThis.fetch = (url, init) => { sigs.push(init?.signal); return new Promise(() => {}) }
  try {
    clearMemo()
    const s = instance(props())
    render(s); await wait()
    ok('Screen 取打包时带了 signal', sigs.length === 1 && sigs[0] && !sigs[0].aborted)
    unmount(s); await wait()
    ok('卸载：在途的打包请求掐掉', sigs[0].aborted === true)
    const s2 = instance(props())
    render(s2); await wait()
    s2.props = props(base, 'http://127.0.0.1:41001/other.html')
    render(s2); await wait()
    ok('换页：上一页在途的请求掐掉，新的一页另取', sigs[1].aborted === true && sigs.length === 3 && !sigs[2].aborted, String(sigs.length))
    unmount(s2); await wait()
    ok('换页后卸载：新的一页的请求也掐掉', sigs[2].aborted === true)
    const { bundleQ } = mod._test
    ok('都掐掉后名额全还上', bundleQ.active === 0 && bundleQ.wait.length === 0, JSON.stringify({ a: bundleQ.active, w: bundleQ.wait.length }))
  } finally {
    globalThis.fetch = realFetch
  }
}

// ── issue #43：手机上第一次挂页面排队（一次只放一个 iframe，上一个载完再放下一个）；电脑上不排 ──
{
  const local = (k) => ({ src: `https://preview.example/${k}.html`, reloadSeq: 0 })
  const ifr = (tree) => tree.children.flat(Infinity).filter((n) => n?.type === 'iframe')
  window.matchMedia = (q) => ({ matches: /pointer:\s*coarse/.test(q) }); window.innerWidth = 402
  try {
    const a1 = instance(local('a')), b1 = instance(local('b')), c1 = instance(local('c'))
    render(a1); render(b1); render(c1); await wait()
    ok('手机：几屏同时挂上，只有第一屏先放 iframe', ifr(render(a1)).length === 1 && ifr(render(b1)).length === 0 && ifr(render(c1)).length === 0)
    ifr(render(a1))[0].props.onLoad(); await wait(220)
    ok('手机：第一屏载完，第二屏才放', ifr(render(b1)).length === 1 && ifr(render(c1)).length === 0)
    unmount(b1); await wait()
    ok('手机：排到的那屏卸载了，名额让给下一屏', ifr(render(c1)).length === 1)
    unmount(a1); unmount(c1)
  } finally {
    delete window.matchMedia; delete window.innerWidth
  }
  const d1 = instance(local('d')), e1 = instance(local('e'))
  render(d1); render(e1); await wait()
  ok('电脑：不排队，几屏一起挂', ifr(render(d1)).length === 1 && ifr(render(e1)).length === 1)
  unmount(d1); unmount(e1)
}

// ── 交叉审查（Astra P1 #1）：作废前发出去的请求，新挂上的同一屏不跟着用；回包不按新的改动时间、新的号写进缓存 ──
{
  const pend = []
  globalThis.fetch = (url) => { requests.push(url); return new Promise((r) => pend.push((html) => r({ ok: true, json: async () => ({ html, strict: false, deps: ['index.html'], root: '/design/A', origin: ORIGIN }) }))) }
  try {
    // 1. 在途 → 退回旧版（memoReset）→ 状态轮询到新的改动时间，重新打开同一屏
    clearMemo(); requests = []; pend.length = 0
    const old = instance(props())
    render(old); await wait()
    ok('夹具：旧请求在途', requests.length === 1 && pend.length === 1)
    memoReset()
    const r5 = { ...base, at: 5 }
    const fresh = instance(props(r5))
    render(fresh); await wait()
    ok('作废后重新打开同一屏（新的改动时间）：另发一个请求，不跟着旧的', requests.length === 2 && pend.length === 2, String(requests.length))
    pend[0]('OLD_BEFORE_RESET'); await wait()
    ok('旧回包没写进新的缓存条目，新挂上的那屏也没显示它',
      !memoGet(memoKeyOf(src, r5), keyAt(r5)) && ![...bundleMemo.values()].some((v) => v.html === 'OLD_BEFORE_RESET') && !frames(render(fresh)).some((f) => f.html === 'OLD_BEFORE_RESET'))
    pend[1]('NEW_AFTER_RESET'); await wait()
    ok('新请求的回包写进缓存、显示出来', memoGet(memoKeyOf(src, r5), keyAt(r5))?.html === 'NEW_AFTER_RESET' && last(fresh)?.html === 'NEW_AFTER_RESET')
    unmount(old); unmount(fresh)

    // 2. 改动时间没变、只是作废了（memoReset / memoInvalidate）：也不跟着作废前的那个
    for (const [name, kill] of [['memoReset', () => memoReset()], ['memoInvalidate', () => mod._test.memoInvalidate(memoKeyOf(src, base))]]) {
      clearMemo(); requests = []; pend.length = 0
      const a1 = instance(props())
      render(a1); await wait()
      kill()
      const a2 = instance(props())
      render(a2); await wait()
      ok(`${name} 之后同一屏同一改动时间重新打开：另发请求`, requests.length === 2, String(requests.length))
      pend[0]('STALE'); await wait()
      ok(`${name} 之后：作废前的回包不写缓存、新挂上的不显示`, !memoGet(memoKeyOf(src, base), keyAt(base)) && !frames(render(a2)).some((f) => f.html === 'STALE'))
      pend[1]('FRESH'); await wait()
      ok(`${name} 之后：新请求的回包写进缓存`, memoGet(memoKeyOf(src, base), keyAt(base))?.html === 'FRESH')
      unmount(a1); unmount(a2)
    }

    // 3. 没作废、同一改动时间同一信任：两屏照样共用一个请求（画布 + 单看、多尺寸）
    clearMemo(); requests = []; pend.length = 0
    const c1 = instance(props()), c2 = instance(props())
    render(c1); render(c2); await wait()
    ok('同一份没作废：两屏共用一个请求', requests.length === 1, String(requests.length))
    pend[0]('SHARED_OK'); await wait()
    ok('共用的两屏都显示、缓存写了', last(c1)?.html === 'SHARED_OK' && last(c2)?.html === 'SHARED_OK' && memoGet(memoKeyOf(src, base), keyAt(base))?.html === 'SHARED_OK')
    unmount(c1); unmount(c2)

    // 4. 信任变了（新指纹）重新打开：也不跟着旧指纹在途的那个
    clearMemo(); requests = []; pend.length = 0
    const t1 = instance(props())
    render(t1); await wait()
    const t2 = instance(props({ ...base, trust: 'T2' }))
    render(t2); await wait()
    ok('别的信任指纹打开同一屏：另发请求', requests.length === 2, String(requests.length))
    pend[0]('T1_PACK'); pend[1]('T2_PACK'); await wait()
    ok('各自显示各自指纹的那份；缓存里是后到的新指纹那份（同一条目按指纹认）', last(t1)?.html === 'T1_PACK' && last(t2)?.html === 'T2_PACK' && memoGet(memoKeyOf(src, base), keyAt({ ...base, trust: 'T2' }))?.html === 'T2_PACK' && !memoGet(memoKeyOf(src, base), keyAt(base)))
    unmount(t1); unmount(t2)
  } finally {
    globalThis.fetch = async (url) => { requests.push(url); const d = await reply(url); return { ok: true, json: async () => d } }
  }
}

// ── bundleFetch：共用别人在途请求的，拿到的是那个请求发出时的号（_ticket），不是自己加入时的 ──
{
  const { bundleFetch, bundleQ } = mod._test
  const realFetch = globalThis.fetch
  const hang = []
  globalThis.fetch = () => new Promise((r) => hang.push(() => r({ ok: true, status: 200, json: async () => ({ html: 'T', deps: [], root: '/design/A', origin: ORIGIN }) })))
  try {
    const p1 = bundleFetch('/bundle?key=tk', { shared: true, dedupKey: 'k|1', ticket: 5 })
    const p2 = bundleFetch('/bundle?key=tk', { shared: true, dedupKey: 'k|1', ticket: 9 })
    const p3 = bundleFetch('/bundle?key=tk', { shared: true, dedupKey: 'k|2', ticket: 11 })
    await wait()
    ok('同地址、去重键不同：另发请求', hang.length === 2, String(hang.length))
    for (const go of hang) go()
    const [d1, d2, d3] = await Promise.all([p1, p2, p3])
    ok('共用的两个都拿到发请求那一刻的号（5），另发的拿自己的号', d1._ticket === 5 && d2._ticket === 5 && d3._ticket === 11 && d1.html === 'T' && bundleQ.inflight.size === 0 && bundleQ.active === 0)
  } finally {
    globalThis.fetch = realFetch
  }
}

// ── 交叉审查（Astra P2 #6）：超时只了结一次（名额还一次、等着的都告诉、之后传输层再回什么都不认）；传输层自己断了不当「这边不要了」 ──
{
  const { bundleFetch, bundleQ } = mod._test
  const realFetch = globalThis.fetch
  const realST = globalThis.setTimeout
  const timeouts = []
  globalThis.setTimeout = (fn, ms, ...rest) => (ms === 120000 ? (timeouts.push(fn), 0) : realST(fn, ms, ...rest))
  const calls = []
  // 连 abort 都不理的传输层：只能手动放
  globalThis.fetch = (url, init) => new Promise((resolve) => { calls.push({ url, init, go: () => resolve({ ok: true, status: 200, json: async () => ({ html: 'LATE', deps: [], root: '/design/A', origin: ORIGIN }) }) }) })
  const settled = (p) => { const s = { v: undefined, e: undefined, n: 0 }; p.then((v) => { s.v = v; s.n++ }, (e) => { s.e = e; s.n++ }); return s }
  window.matchMedia = (q) => ({ matches: /pointer:\s*coarse/.test(q) }); window.innerWidth = 402 // 手机：一次只取一个
  try {
    const s1 = settled(bundleFetch('/bundle?key=hung', { shared: true, dedupKey: 'hung' }))
    const s2 = settled(bundleFetch('/bundle?key=hung', { shared: true, dedupKey: 'hung' }))
    const s3 = settled(bundleFetch('/bundle?key=next'))
    await wait()
    ok('夹具：挂死的那个占着手机上唯一的名额，下一个排着', calls.length === 1 && bundleQ.active === 1 && bundleQ.wait.length === 1 && timeouts.length === 1)
    timeouts[0](); await wait()
    ok('超时：共用它的两个都收到 timeout、在途标记拿掉、名额让给下一个', s1.e?.message === 'timeout' && s2.e?.message === 'timeout' && !bundleQ.inflight.has('hung') && calls.length === 2 && bundleQ.active === 1 && calls[0].init.signal.aborted === true,
      JSON.stringify({ e1: s1.e?.message, a: bundleQ.active, n: calls.length }))
    timeouts[0](); await wait()
    ok('超时再触发一次：名额不会多还（还是 1 个在用）', bundleQ.active === 1, String(bundleQ.active))
    calls[0].go(); await wait()
    ok('挂死的传输层后来又回了：不认（等着的人只收到一次结果）', s1.n === 1 && s2.n === 1 && s1.v === undefined && bundleQ.active === 1)
    calls[1].go(); await wait()
    ok('下一个照常取回、名额全还上', s3.v?.html === 'LATE' && bundleQ.active === 0 && bundleQ.wait.length === 0)
    void s3
  } finally {
    globalThis.setTimeout = realST
    globalThis.fetch = realFetch
    delete window.matchMedia; delete window.innerWidth
  }

  // Screen：传输层自己报 AbortError（这边没掐）→ 照失败算：不卡在「正在载」、显示没取回来、过一会儿重试
  clearMemo(); requests = []
  let n = 0
  reply = () => { n++; if (n === 1) { const e = new Error('aborted by network'); e.name = 'AbortError'; throw e } return { html: 'AFTER_NET_ABORT', strict: false, deps: ['index.html'], root: '/design/A', origin: ORIGIN } }
  const na = instance(props())
  render(na); await wait(50)
  const natree = render(na)
  ok('传输层断了（AbortError，这边没掐）：清掉「正在载」、显示没取回来', life(na).loading === 0 && JSON.stringify(natree).includes('ddp-away'), JSON.stringify({ loading: life(na).loading }))
  await wait(1700)
  ok('传输层断了：过一会儿自己重试、取回来', requests.length === 2 && last(na)?.html === 'AFTER_NET_ABORT', JSON.stringify({ n: requests.length, f: last(na) }))
  unmount(na)

  // 用户点刷新时传输层断了：同样不卡（刷新按钮再点还能取）
  clearMemo(); requests = []; n = 0
  reply = () => { n++; if (n === 2) { const e = new Error('aborted by network'); e.name = 'AbortError'; throw e } return { html: 'R' + n, strict: false, deps: ['index.html'], root: '/design/A', origin: ORIGIN } }
  const rf = instance(props())
  render(rf); await wait()
  life(rf).loading = 0
  rf.props = { ...rf.props, reloadSeq: 1 }
  render(rf); await wait(500)
  ok('刷新时传输层断了：不卡在「正在载」', life(rf).loading === 0 && requests.length === 2, JSON.stringify({ loading: life(rf).loading, n: requests.length }))
  await wait(1700)
  ok('刷新时传输层断了：重试取回新内容', requests.length === 3 && last(rf)?.html === 'R3', JSON.stringify({ n: requests.length, f: last(rf) }))
  unmount(rf)
}

// ── 交叉审查（Astra P2 #7）：排着队的那屏变成正在看 / 选中的（front false → true）：它的请求插到最前面 ──
{
  const { bundleFetch, bundleQ } = mod._test
  const realFetch = globalThis.fetch
  const calls = []
  globalThis.fetch = (url) => new Promise((resolve) => { calls.push({ url, go: (html = 'P:' + url) => resolve({ ok: true, status: 200, json: async () => ({ html, deps: ['index.html'], root: '/design/A', origin: ORIGIN }) }) }) })
  try {
    clearMemo()
    const hold = ['q1', 'q2', 'q3'].map((k) => bundleFetch('/bundle?key=' + k))
    const sa = instance({ ...props(base, 'http://127.0.0.1:41001/pa.html'), front: false })
    const sb = instance({ ...props(base, 'http://127.0.0.1:41001/pb.html'), front: false })
    render(sa); render(sb); await wait()
    ok('夹具：名额满了，两屏排着（A 在前）', calls.length === 3 && bundleQ.wait.length === 2 && /pa\.html/.test(bundleQ.wait[0].url))
    sb.props = { ...sb.props, front: true }
    render(sb); await wait()
    ok('B 变成正在看的：它的请求挪到最前面', /pb\.html/.test(bundleQ.wait[0]?.url || ''), bundleQ.wait.map((j) => j.url).join())
    calls[0].go(); await wait()
    ok('名额空出来先取 B', /pb\.html/.test(calls[3]?.url || ''), calls.map((c) => c.url).join())
    for (const c of calls) c.go()
    await wait()
    for (const c of calls.slice(4)) c.go()
    await wait()
    ok('A、B 都取回来、显示出来', last(sa)?.html?.includes('pa.html') && last(sb)?.html?.includes('pb.html'))
    await Promise.all(hold)
    unmount(sa); unmount(sb)
    ok('名额全还上', bundleQ.active === 0 && bundleQ.wait.length === 0)
  } finally {
    globalThis.fetch = realFetch
  }
}

// ── 交叉审查（Grok P1 #2 / Astra P2 #3）：手机上远程看（srcdoc）第一次挂也排队：留着的包、刚取回来的包都一次只放一个 ──
{
  const ifr = (tree) => tree.children.flat(Infinity).filter((nd) => nd?.type === 'iframe')
  const urls = ['m1', 'm2', 'm3', 'm4'].map((k) => `http://127.0.0.1:41001/${k}.html`)
  window.matchMedia = (q) => ({ matches: /pointer:\s*coarse/.test(q) }); window.innerWidth = 402
  try {
    // 1. 4 屏都有留着的包（零请求）：只放第一屏，载完再放下一屏
    clearMemo(); requests = []
    for (const u of urls) put('CACHED:' + u, base, u)
    const xs = urls.map((u) => instance(props(base, u)))
    for (const x of xs) render(x)
    await wait()
    const counts = () => xs.map((x) => ifr(render(x)).length)
    ok('手机 + 4 屏留着的包：只先挂第一屏的 srcdoc，不四份一起解析', requests.length === 0 && JSON.stringify(counts()) === '[1,0,0,0]', JSON.stringify(counts()))
    ifr(render(xs[0]))[0].props.onLoad(); await wait(220)
    ok('第一屏载完，才放第二屏', JSON.stringify(counts()) === '[1,1,0,0]', JSON.stringify(counts()))
    // 排着的第四屏变成正在看的：插到第三屏前面
    xs[3].props = { ...xs[3].props, front: true }
    render(xs[3]); await wait()
    ifr(render(xs[1]))[0].props.onLoad(); await wait(220)
    ok('排着的那屏变成正在看的：先放它', JSON.stringify(counts()) === '[1,1,0,1]', JSON.stringify(counts()))
    for (const x of xs) unmount(x)
    await wait()

    // 2. 没留包、刚取回来的：同样一次只放一个
    clearMemo(); requests = []
    reply = (u) => ({ html: 'FETCHED:' + u, strict: false, deps: ['index.html'], root: '/design/A', origin: ORIGIN })
    const ys = urls.slice(0, 3).map((u) => instance(props(base, u)))
    for (const y of ys) render(y)
    await wait(60)
    const yc = () => ys.map((y) => ifr(render(y)).length)
    ok('手机 + 3 屏刚取回来：都取回来了，也只先挂第一屏', requests.length === 3 && JSON.stringify(yc()) === '[1,0,0]', JSON.stringify({ n: requests.length, c: yc() }))
    ifr(render(ys[0]))[0].props.onLoad(); await wait(220)
    ok('刚取回来的：第一屏载完才放第二屏', JSON.stringify(yc()) === '[1,1,0]', JSON.stringify(yc()))
    unmount(ys[1]); await wait()
    ok('排到的那屏卸载了：让给下一屏', ifr(render(ys[2])).length === 1)
    unmount(ys[0]); unmount(ys[2])
  } finally {
    delete window.matchMedia; delete window.innerWidth
  }
  // 电脑上照旧：留着的包几屏一起挂
  clearMemo()
  for (const u of urls) put('CACHED:' + u, base, u)
  const ds = urls.map((u) => instance(props(base, u)))
  for (const x of ds) render(x)
  await wait()
  ok('电脑：留着的包几屏一起挂，不排队', ds.every((x) => ifr(render(x)).length === 1))
  for (const x of ds) unmount(x)
}

// ── 交叉审查（Astra signoff-43 P2 #1）：单看远程看时框里点链接 A → B（带状态）：Screen 报框里实际显示的那页（「在浏览器里打开」跟着走）；
// 换了屏，旧帧晚到的 ready 不算新屏的；别的源、javascript: 之类的地址不认 ──
{
  const realAdd = window.addEventListener, realRm = window.removeEventListener, realFetch = globalThis.fetch
  const hs = []
  window.addEventListener = (type, fn) => { if (type === 'message') hs.push(fn) }
  window.removeEventListener = (type, fn) => { const i = hs.indexOf(fn); if (i >= 0) hs.splice(i, 1) }
  const asked = []
  globalThis.fetch = async (url) => {
    const q = new URL(url, 'https://dsh.example').searchParams
    asked.push(q.get('key') + (q.get('state') ? '?state=' + q.get('state') : ''))
    return { ok: true, json: async () => ({ html: 'PAGE:' + q.get('key'), strict: false, deps: [q.get('key')], root: '/design/A', origin: ORIGIN }) }
  }
  // 假的 iframe：同一帧（key）一直是同一个元素，消息按它的 contentWindow 认
  const els = new Map()
  const attach = (tree) => {
    for (const n of tree.children.flat(Infinity)) if (n?.type === 'iframe') {
      let el = els.get(n.props.key)
      if (!el) {
        const messages = []
        el = { messages, contentWindow: { postMessage(d) { messages.push(d) } }, hasAttribute: (a) => a === 'srcdoc', getAttribute: () => null, doc: n.props.srcDoc }
        els.set(n.props.key, el)
      }
      n.props.ref(el)
    }
    return [...els.values()]
  }
  const send = (el, data) => { for (const fn of [...hs]) fn({ origin: 'null', source: el.contentWindow, data: { dshDesign: 1, ...data }, isTrusted: true }) }
  const hello = (el, href) => {
    send(el, { type: 'hello', href })
    return el.messages.findLast((d) => d.type === 'init')
  }
  const A = ORIGIN + '/a.html', B = ORIGIN + '/b.html?state=paid', C = ORIGIN + '/c.html'
  const seen = []
  try {
    clearMemo()
    const s = instance({ ...props(base, A), onActiveHref: (h) => seen.push(h) })
    render(s); await wait()
    const [el1] = attach(render(s))
    send(el1, { type: 'ready', href: A })
    render(s)
    // 框里点了去 B（带状态和锚点）：远程看换成那一页的包，新的一帧载好报 B?state=paid#receipt（打包接口不带 hash 也不丢）
    send(el1, { type: 'nav', path: '/b.html', state: 'paid', hash: '#receipt' })
    await wait()
    const el2 = attach(render(s)).find((el) => el.doc === 'PAGE:b.html')
    ok('远程跨屏 A → B，收到 B 的 hello 后把 #receipt 交给 srcdoc', hello(el2, B)?.hash === '#receipt')
    if (el2) send(el2, { type: 'ready', href: B })
    ok('signoff-43 #1 远程单看：框里 A → B（带状态和锚点）：Screen 先报 A、换到 B 后报 B?state=paid#receipt', JSON.stringify(seen) === JSON.stringify([A, B + '#receipt']) && asked.at(-1) === 'b.html?state=paid', JSON.stringify({ seen, asked }))
    // 页面脚本自己发的 ready：别的源、javascript: 不认
    const n0 = seen.length
    if (el2) {
      send(el2, { type: 'ready', href: 'javascript:alert(1)' })
      send(el2, { type: 'ready', href: 'https://evil.example/b.html' })
      send(el2, { type: 'ready', href: 'data:text/html,x' })
    }
    ok('signoff-43 #1 别的源、javascript:、data: 的地址不报（不会变成「在浏览器里打开」的链接）', seen.length === n0, JSON.stringify(seen.slice(n0)))
    // 换屏（src → C）：渲染完、换页的 effect 还没跑时，B 那一帧晚到的 ready 不算 C 的
    s.props = { ...s.props, src: C }
    active = s; s.i = 0; s.effects = []
    Screen(s.props)
    if (el2) send(el2, { type: 'ready', href: B })
    const lateOk = seen.length === n0
    for (const fx of s.effects) fx()
    await wait()
    const el3 = attach(render(s)).find((el) => el.doc === 'PAGE:c.html')
    if (el3) send(el3, { type: 'ready', href: C })
    ok('signoff-43 #1 换屏后：旧帧晚到的 ready 不算新屏的；新屏载好报 C', lateOk && seen.at(-1) === C && seen.length === n0 + 1, JSON.stringify({ lateOk, seen: seen.slice(n0) }))
    // 同页 stateGo 带 #receipt 换状态，随后触发 reloadSeq 刷新（无论页面回 snap 还是超时兜底），仍保留 #receipt；再次不带锚点换状态则清掉
    let switchedState = ''
    s.props = { ...props(base, A), onActiveHref: (h) => seen.push(h), onStateGo: (st) => { switchedState = st } }
    render(s); await wait()
    const elA = attach(render(s)).filter((el) => el.doc === 'PAGE:a.html').at(-1)
    if (elA) send(elA, { type: 'ready', href: A, states: 'default,paid' })
    render(s)
    if (elA) send(elA, { type: 'nav', path: '/a.html', state: 'paid', hash: '#receipt' })
    const A_PAID = ORIGIN + '/a.html?state=paid'
    s.props = { ...s.props, src: A_PAID }
    render(s); await wait()
    const elAPaid1 = attach(render(s)).filter((el) => el.doc === 'PAGE:a.html').at(-1)
    ok('远程同页链接经 nav 切到 paid，init 也带 #receipt', switchedState === 'paid' && hello(elAPaid1, A_PAID)?.hash === '#receipt')
    if (elAPaid1) send(elAPaid1, { type: 'ready', href: A_PAID })
    render(s)
    const afterState = seen.at(-1)
    // 同页强刷 1（页面正常回复 snap 带 seed）：不应把 #receipt 丢掉
    s.props = { ...s.props, reloadSeq: 1 }
    render(s)
    if (elAPaid1) send(elAPaid1, { type: 'snap', seed: { href: A_PAID, scroll: { x: 0, y: 120 } } })
    await wait()
    const elAPaid2 = attach(render(s)).filter((el) => el.doc === 'PAGE:a.html').at(-1)
    const refresh = hello(elAPaid2, A_PAID)
    ok('同页刷新保留用户的滚动位置，不重复跳到地址栏里的锚点', refresh?.seed?.scroll?.y === 120 && !refresh.hash)
    if (elAPaid2) send(elAPaid2, { type: 'ready', href: A_PAID })
    render(s)
    const afterSnapReload = seen.at(-1)
    // 同页强刷 2（页面没回复 snapshot，走 400ms 兜底 load(null, true)）：也不应丢 #receipt
    s.props = { ...s.props, reloadSeq: 2 }
    render(s); await wait(460)
    const elAPaid3 = attach(render(s)).filter((el) => el.doc === 'PAGE:a.html').at(-1)
    if (elAPaid3) send(elAPaid3, { type: 'ready', href: A_PAID })
    render(s)
    const afterTimeoutReload = seen.at(-1)
    // 同页再次点不带锚点的 stateGo：清掉旧的 #receipt
    if (elAPaid3) send(elAPaid3, { type: 'stateGo', state: 'paid', hash: '' })
    await wait()
    const elAPaid4 = attach(render(s)).filter((el) => el.doc === 'PAGE:a.html').at(-1)
    ok('没有锚点的同页切换不再把 #receipt 交给 srcdoc', hello(elAPaid4, A_PAID)?.hash === '')
    if (elAPaid4) send(elAPaid4, { type: 'ready', href: A_PAID })
    render(s)
    const afterClear = seen.at(-1)
    // 刷新在途（L.loading 未清）时点同页带 #receipt 的状态链：等刷新完再载的那一帧（带 seed）仍保留 #receipt
    s.props = { ...s.props, reloadSeq: 3 }
    render(s)
    if (elAPaid4) send(elAPaid4, { type: 'snap', seed: { y: 10 } })
    await wait()
    const elAPaid5 = attach(render(s)).filter((el) => el.doc === 'PAGE:a.html').at(-1)
    // 此时 elAPaid5 还没 ready（L.loading === id），旧帧 elAPaid4 仍可点击：点 ?state=paid#receipt 排队 L.again
    if (elAPaid4) send(elAPaid4, { type: 'stateGo', state: 'paid', hash: '#receipt' })
    // 刷新帧 elAPaid5 ready 后 swap 触发 snapshot，elAPaid5 回 snap（带 seed）载入 elAPaid6
    if (elAPaid5) send(elAPaid5, { type: 'ready', href: A_PAID })
    render(s)
    if (elAPaid5) send(elAPaid5, { type: 'snap', seed: { href: A_PAID, scroll: { x: 0, y: 10 } } })
    await wait()
    const elAPaid6 = attach(render(s)).filter((el) => el.doc === 'PAGE:a.html').at(-1)
    const queued = hello(elAPaid6, A_PAID)
    ok('刷新时新点的锚点优先于排队帧快照里的旧位置', queued?.hash === '#receipt' && !queued.seed?.scroll)
    if (elAPaid6) send(elAPaid6, { type: 'ready', href: A_PAID })
    const afterMidRefreshHash = seen.at(-1)
    ok('signoff-43 #3 同页换状态带 #receipt 后刷新预览，仍保留 #receipt 锚点；刷新在途点击也保留；再换无锚点清掉',
      switchedState === 'paid' && afterState === A_PAID + '#receipt' && afterSnapReload === A_PAID + '#receipt' && afterTimeoutReload === A_PAID + '#receipt' && afterClear === A_PAID && afterMidRefreshHash === A_PAID + '#receipt',
      JSON.stringify({ switchedState, afterState, afterSnapReload, afterTimeoutReload, afterClear, afterMidRefreshHash }))
    // 排队时切到别的屏（B 屏无锚点）：A 屏排着的 #receipt 立刻作废，不会串到 B 屏
    render(s)
    s.props = { ...s.props, reloadSeq: 4 }
    render(s)
    if (elAPaid6) send(elAPaid6, { type: 'snap', seed: { y: 10 } })
    await wait()
    // 刷新在途点 ?state=paid#receipt，随即趁未完成切到无锚点的 B 屏
    if (elAPaid6) send(elAPaid6, { type: 'stateGo', state: 'paid', hash: '#receipt' })
    const B_PLAIN = ORIGIN + '/b.html'
    s.props = { ...s.props, src: B_PLAIN }
    render(s); await wait()
    const elBPlain = attach(render(s)).filter((el) => el.doc === 'PAGE:b.html').at(-1)
    if (elBPlain) send(elBPlain, { type: 'ready', href: B_PLAIN })
    ok('signoff-43 #4 刷新排队时切到无锚点的 B 屏，A 屏排队的 #receipt 不会串到 B 屏', seen.at(-1) === B_PLAIN, seen.at(-1))
    s.props = { ...s.props, src: C + '#bad#hash' }
    render(s); await wait()
    const bad = attach(render(s)).filter((el) => el.doc === 'PAGE:c.html').at(-1)
    ok('远程 src 的无效锚点不会进入 init', hello(bad, C)?.hash === '')
    unmount(s)

    // 本地预览：刷新在途点 ?state=paid#receipt，新帧超过 3 秒才回 snap(seed)，排队帧仍带上 #receipt
    const LOCAL_ORIGIN = 'https://preview.example'
    const L_PAID = LOCAL_ORIGIN + '/a.html?state=paid'
    const localEls = new Map()
    const attachLocal = (tree) => {
      for (const n of tree.children.flat(Infinity)) if (n?.type === 'iframe') {
        let el = localEls.get(n.props.key)
        if (!el) { el = { contentWindow: { postMessage() {} }, hasAttribute: () => false, getAttribute: () => null, src: n.props.src }; localEls.set(n.props.key, el) }
        n.props.ref(el)
      }
      return [...localEls.values()]
    }
    const sendLocal = (el, data) => { for (const fn of [...hs]) fn({ origin: LOCAL_ORIGIN, source: el.contentWindow, data: { dshDesign: 1, ...data }, isTrusted: true }) }
    const realNow = Date.now
    let nowOff = 0
    Date.now = () => realNow() + nowOff
    try {
      const ls = instance({ src: L_PAID, reloadSeq: 0, onStateGo: () => {} })
      render(ls); await wait()
      const l1 = attachLocal(render(ls)).at(-1)
      if (l1) sendLocal(l1, { type: 'ready', href: L_PAID })
      render(ls)
      ls.props = { ...ls.props, reloadSeq: 1 }
      render(ls)
      if (l1) sendLocal(l1, { type: 'snap', seed: { href: L_PAID } })
      await wait()
      const l2 = attachLocal(render(ls)).at(-1)
      // l2 仍在途（未 ready），旧帧 l1 点同页 ?state=paid#receipt 排队
      if (l1) sendLocal(l1, { type: 'stateGo', state: 'paid', hash: '#receipt' })
      if (l2) sendLocal(l2, { type: 'ready', href: L_PAID })
      render(ls)
      // 模拟新帧收到 snapshot 后超过 3 秒（5 秒后）才回 snap(seed)
      nowOff = 5000
      if (l2) sendLocal(l2, { type: 'snap', seed: { href: L_PAID } })
      await wait()
      const l3 = attachLocal(render(ls)).at(-1)
      ok('signoff-43 #5 本地预览刷新排队且超过 3 秒才回 snap(seed)，仍保留 #receipt 锚点', l3?.src === L_PAID + '#receipt', l3?.src)
      // 本地预览：刷新排队期间新帧已跳去同源 B 屏（seed.href 为 B，props.src 仍是 A），不把 A 的 #receipt 带给 B
      if (l3) sendLocal(l3, { type: 'ready', href: L_PAID })
      render(ls)
      ls.props = { ...ls.props, reloadSeq: 2 }
      render(ls)
      if (l3) sendLocal(l3, { type: 'snap', seed: { href: L_PAID } })
      await wait()
      const l4 = attachLocal(render(ls)).at(-1)
      if (l3) sendLocal(l3, { type: 'stateGo', state: 'paid', hash: '#receipt' })
      const L_B = LOCAL_ORIGIN + '/b.html'
      if (l4) sendLocal(l4, { type: 'ready', href: L_B })
      render(ls)
      if (l4) sendLocal(l4, { type: 'snap', seed: { href: L_B } })
      await wait()
      const l5 = attachLocal(render(ls)).at(-1)
      ok('signoff-43 #6 本地预览刷新排队期间新帧已跳去同源 B 屏，不把 A 屏的 #receipt 串到 B 屏', l5?.src === L_B, l5?.src)
      unmount(ls)
    } finally {
      Date.now = realNow
    }
  } finally {
    window.addEventListener = realAdd
    window.removeEventListener = realRm
    globalThis.fetch = realFetch
  }
}

console.log(`\n${pass} 通过，${fail} 失败`)
process.exit(fail ? 1 : 0)
