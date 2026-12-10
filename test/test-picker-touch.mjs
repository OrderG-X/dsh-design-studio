import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

// 演示手机类设计时「鼠标按住拖 = 手指划」：取 picker IIFE 里的 makeTouchDrag（只用传进去的 window），
// 用假的 window / document / 元素跑：跟手、惯性、吸附还原、点击放行 / 吞掉、关掉时收干净。
// 真浏览器里的量（缩放 iframe、纸片集四种摆法）见交付说明；这里管逻辑不回退。
const script = fs.readFileSync(new URL('../lib/picker.js', import.meta.url), 'utf8')
const boot = '  if (window.__dshDesignPicker) return'
assert.ok(script.includes(boot))
const sandbox = {}
runInNewContext(script.replace(boot, '  globalThis.makeTouchDrag = makeTouchDrag\n  return'), sandbox)
const { makeTouchDrag } = sandbox

class Style {
  constructor(el) { this.el = el; this.m = new Map() }
  getPropertyValue(k) { return this.m.has(k) ? this.m.get(k)[0] : '' }
  getPropertyPriority(k) { return this.m.has(k) ? this.m.get(k)[1] : '' }
  setProperty(k, v, p = '') { if (!v) return this.removeProperty(k); this.m.set(k, [v, p]); this.el.attrs.set('style', this.text()) }
  removeProperty(k) { this.m.delete(k); if (this.el.attrs.has('style')) this.el.attrs.set('style', this.text()) }
  text() { return [...this.m].map(([k, [v, p]]) => `${k}: ${v}${p ? ' !important' : ''};`).join(' ') }
}
class El {
  // field：输入框一类（SKIP / KEEP_DRAG 都认）；snap：吸附步长（浏览器给程序滚动吸附，只要算出来的 scroll-snap-type 不是 none）
  // negX / negY：滚动范围是 [-max, 0]（RTL 横向、column-reverse：浏览器这么夹）
  constructor({ tag = 'div', parent = null, sh = 100, ch = 100, sw = 100, cw = 100, cs = {}, snap = 0, field = false, negX = false, negY = false } = {}) {
    Object.assign(this, { nodeType: 1, tagName: tag.toUpperCase(), parentElement: parent, parentNode: parent, scrollHeight: sh, clientHeight: ch, scrollWidth: sw, clientWidth: cw, cs, snap, field, negX, negY })
    this.attrs = new Map()
    this.style = new Style(this)
    this._top = 0
    this._left = 0
    this.cap = null
    this.tops = []
  }
  hasAttribute(k) { return this.attrs.has(k) }
  getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null }
  setAttribute(k, v) { this.attrs.set(k, String(v)) }
  removeAttribute(k) { this.attrs.delete(k) }
  // 只认这里用到的两种：输入框（SKIP / KEEP_DRAG 都有 textarea）、draggable=true
  matches(sel) { return (this.field && /textarea/.test(sel)) || (this.attrs.get('draggable') === 'true' && sel.includes('[draggable=true]')) }
  computed() {
    const c = this.cs
    return {
      overflowX: c.overflowX || 'visible',
      overflowY: c.overflowY || 'visible',
      touchAction: c.touchAction || 'auto',
      scrollSnapType: this.style.getPropertyValue('scroll-snap-type') || c.scrollSnapType || 'none',
      direction: c.direction || 'ltr',
      writingMode: c.writingMode || 'horizontal-tb',
      display: c.display || 'block',
      flexDirection: c.flexDirection || 'row',
      flexWrap: c.flexWrap || 'nowrap',
      overscrollBehaviorX: c.overscrollBehaviorX || 'auto',
      overscrollBehaviorY: c.overscrollBehaviorY || 'auto',
    }
  }
  snapTo(v) { return this.snap && this.computed().scrollSnapType !== 'none' ? Math.round(v / this.snap) * this.snap : v }
  fit(v, m, neg) { m = Math.max(0, m); return neg ? Math.max(-m, Math.min(0, v)) : Math.max(0, Math.min(m, v)) }
  get scrollTop() { return this._top }
  set scrollTop(v) { this._top = this.fit(this.snapTo(this.fit(v, this.scrollHeight - this.clientHeight, this.negY)), this.scrollHeight - this.clientHeight, this.negY); this.tops.push(this._top) }
  get scrollLeft() { return this._left }
  set scrollLeft(v) { this._left = this.fit(this.snapTo(this.fit(v, this.scrollWidth - this.clientWidth, this.negX)), this.scrollWidth - this.clientWidth, this.negX) }
  setPointerCapture(id) { this.cap = id }
  hasPointerCapture(id) { return this.cap === id }
  releasePointerCapture(id) { if (this.cap === id) this.cap = null }
}

function env({ gate = () => true } = {}) {
  const L = []
  let t = 1000
  let rid = 0
  const rafs = new Map()
  const html = new El({ tag: 'html' })
  const body = new El({ tag: 'body', parent: html })
  const doc = { documentElement: html, body, scrollingElement: html, visibilityState: 'visible' }
  const cap = (o) => (typeof o === 'boolean' ? o : !!(o && o.capture))
  const w = {
    document: doc,
    performance: { now: () => t },
    addEventListener(type, fn, o) { if (!L.some((l) => l.type === type && l.fn === fn && l.capture === cap(o))) L.push({ type, fn, capture: cap(o) }) },
    removeEventListener(type, fn, o) { const i = L.findIndex((l) => l.type === type && l.fn === fn && l.capture === cap(o)); if (i >= 0) L.splice(i, 1) },
    getComputedStyle: (el) => el.computed(),
    requestAnimationFrame: (fn) => { rafs.set(++rid, fn); return rid },
    cancelAnimationFrame: (id) => { rafs.delete(id) },
    matchMedia: (q) => ({ matches: /reduce/.test(q) && !!E.reduce }),
  }
  const g = { open: true }
  const td = makeTouchDrag(w, () => g.open && gate())
  const clicks = []
  w.addEventListener('click', (e) => clicks.push(e), true) // 页面自己的点击（排在吞点击的后面）
  const fire = (type, props = {}) => {
    const e = { type, timeStamp: t, defaultPrevented: false, stopped: false, preventDefault() { this.defaultPrevented = true }, stopImmediatePropagation() { this.stopped = true }, ...props }
    for (const l of L.filter((x) => x.type === type)) { if (e.stopped) break; l.fn(e) }
    return e
  }
  const P = { pointerId: 1, button: 0, buttons: 1, pointerType: 'mouse', isPrimary: true }
  const E = {
    w, td, g, html, body, doc, L, clicks, fire, reduce: false,
    now: () => t,
    tick: (ms) => { t += ms },
    frame: (ms = 16) => { t += ms; const fs = [...rafs]; rafs.clear(); for (const [, fn] of fs) fn(t) },
    rafs: () => rafs.size,
    run(max = 400) { const seen = []; let n = 0; while (rafs.size && n++ < max) { E.frame(); seen.push(E.last()) } return seen },
    last: () => null,
    down: (target, x, y, more = {}) => fire('pointerdown', { ...P, target, clientX: x, clientY: y, ...more }),
    move: (x, y, more = {}) => fire('pointermove', { ...P, clientX: x, clientY: y, ...more }),
    up: (x, y, more = {}) => fire('pointerup', { ...P, buttons: 0, clientX: x, clientY: y, ...more }),
    click: (target, more = {}) => fire('click', { target, button: 0, isTrusted: true, ...more }),
    // 从 (x0, y0) 拖到 (x1, y1)，每 dt ms 一步；more：按下那一下额外的属性（composedPath 等）
    drag(target, x0, y0, x1, y1, steps = 10, dt = 10, more = {}) {
      E.down(target, x0, y0, more)
      for (let i = 1; i <= steps; i++) { E.tick(dt); E.move(x0 + ((x1 - x0) * i) / steps, y0 + ((y1 - y0) * i) / steps) }
    },
  }
  return E
}
// 一块能竖着滚的区域（.deck）和它里面的卡片（<label>）
function deckEnv(opts = {}) {
  const E = env(opts)
  E.deck = new El({ parent: E.body, sh: opts.sh || 5000, ch: 800, cs: { overflowY: 'auto', ...(opts.deckCs || {}) }, snap: opts.snap || 0 })
  E.card = new El({ tag: 'label', parent: E.deck })
  E.last = () => E.deck.scrollTop
  E.td.set(true)
  return E
}

test('没开：按住拖不接管，点击原样放行；开了挂 data-dsh-touch，关了监听全摘掉', () => {
  const E = env()
  const deck = new El({ parent: E.body, sh: 5000, ch: 800, cs: { overflowY: 'auto' } })
  const card = new El({ tag: 'label', parent: deck })
  const base = E.L.length
  E.drag(card, 100, 600, 100, 400)
  E.up(100, 400)
  assert.equal(deck.scrollTop, 0)
  assert.equal(E.click(card).defaultPrevented, false)
  E.td.set(true)
  assert.equal(E.html.getAttribute('data-dsh-touch'), '1')
  assert.ok(E.L.length > base)
  E.td.set(false)
  assert.equal(E.html.hasAttribute('data-dsh-touch'), false)
  assert.equal(E.L.length, base, '关掉后只剩常驻的那个 click 监听（和页面的）')
})

test('短点（< 5px）：不滚、不吞点击（卡片、单选标签、按钮照常）', () => {
  const E = deckEnv()
  E.down(E.card, 100, 600)
  E.tick(30); E.move(103, 597)
  E.tick(30); E.up(103, 597)
  assert.equal(E.deck.scrollTop, 0)
  assert.equal(E.html.hasAttribute('data-dsh-dragging'), false)
  const c = E.click(E.card)
  assert.equal(c.defaultPrevented, false)
  assert.equal(E.clicks.length, 1)
  assert.equal(E.deck.hasAttribute('style'), false, '没拖就不碰行内样式')
})

test('拖：过了门槛 1:1 跟手（只扣门槛那 5px，不一跳也不丢），拖着时关平滑滚动、整页抓手；松手惯性越滑越慢、行内样式原样还回去、这下点击吞掉', () => {
  const E = deckEnv()
  E.deck.style.setProperty('scroll-behavior', 'smooth')
  E.drag(E.card, 100, 600, 100, 400) // 10 步每步 20px：第一步过门槛（扣掉 5px 滚 15），后 9 步滚 180
  assert.equal(E.deck.scrollTop, 195)
  assert.equal(E.html.getAttribute('data-dsh-dragging'), '1')
  assert.equal(E.deck.style.getPropertyValue('scroll-behavior'), 'auto')
  assert.equal(E.deck.style.getPropertyPriority('scroll-behavior'), 'important')
  assert.equal(E.html.cap, 1, '指针抓在 <html> 上：拖出缩小的 iframe 也跟手')
  E.up(100, 400)
  assert.equal(E.html.hasAttribute('data-dsh-dragging'), false)
  assert.equal(E.html.cap, null)
  const c = E.click(E.card)
  assert.ok(c.defaultPrevented && c.stopped, '拖完松手那一下 click 吞掉（不误开卡片）')
  assert.equal(E.clicks.length, 0)
  const seen = E.run()
  assert.ok(seen.length > 5, '惯性滑了好几帧')
  for (let i = 1; i < seen.length; i++) assert.ok(seen[i] >= seen[i - 1])
  const steps = seen.map((v, i) => v - (i ? seen[i - 1] : 195))
  assert.ok(steps[0] > steps[steps.length - 1], '越滑越慢')
  assert.ok(E.deck.scrollTop > 500 && E.deck.scrollTop < 900, String(E.deck.scrollTop)) // v=2px/ms · 0.94 衰减 ≈ 再滑 500px 出头
  assert.equal(E.deck.style.getPropertyValue('scroll-behavior'), 'smooth', '页面自己写的行内平滑滚动原样还回去')
  assert.equal(E.deck.style.getPropertyPriority('scroll-behavior'), '')
  assert.equal(E.td.busy(), false)
  assert.equal(E.click(E.card).defaultPrevented, false, '只吞一下')
})

test('停住再松（最后一次挪动早于松手 80ms 以上）：不惯性；没写过行内样式的连 style 属性都不留', () => {
  const E = deckEnv()
  E.drag(E.card, 100, 600, 100, 400)
  E.tick(120)
  E.up(100, 400)
  assert.equal(E.rafs(), 0)
  assert.equal(E.deck.scrollTop, 195)
  assert.equal(E.deck.hasAttribute('style'), false)
  assert.equal(E.click(E.card).defaultPrevented, true)
})

test('吸附型（scroll-snap-type: y mandatory）：拖时关吸附逐像素跟手，松手缓出落到最近的吸附位（整卡），再把吸附原样还回去', () => {
  const E = deckEnv({ snap: 100, deckCs: { scrollSnapType: 'y mandatory' } })
  E.drag(E.card, 100, 600, 100, 400)
  assert.equal(E.deck.scrollTop, 195, '拖的时候不被吸附拽走')
  assert.equal(E.deck.style.getPropertyValue('scroll-snap-type'), 'none')
  E.tick(120)
  E.up(100, 400) // 没速度：就近吸
  const seen = E.run()
  assert.equal(E.deck.scrollTop, 200)
  assert.ok(seen.every((v) => v >= 195 && v <= 200) && seen.length > 3, JSON.stringify(seen))
  assert.equal(E.deck.hasAttribute('style'), false)
  assert.equal(E.deck.computed().scrollSnapType, 'y mandatory')
  // 快甩：照 0.92 衰减的落点（≈ 当前 + 200·v）挑吸附位，起步速度接得上，最后正好停在整卡上
  E.deck.tops.length = 0
  E.drag(E.card, 100, 600, 100, 400)
  E.up(100, 400)
  E.run()
  assert.equal(E.deck.scrollTop, 800, String(E.deck.scrollTop)) // 395 + 2px/ms · 200 ≈ 795 → 800
  assert.equal(E.deck.scrollTop % 100, 0)
  assert.equal(E.deck.hasAttribute('style'), false)
})

test('吸附还原一字不差：页面行内原本写了带 !important 的 scroll-snap-type，滑完原样还回去', () => {
  const E = deckEnv({ snap: 100 })
  E.deck.style.setProperty('scroll-snap-type', 'y mandatory', 'important')
  E.drag(E.card, 100, 600, 100, 400)
  assert.equal(E.deck.style.getPropertyValue('scroll-snap-type'), 'none')
  E.tick(120)
  E.up(100, 400)
  E.run()
  assert.equal(E.deck.scrollTop, 200)
  assert.equal(E.deck.style.getPropertyValue('scroll-snap-type'), 'y mandatory')
  assert.equal(E.deck.style.getPropertyPriority('scroll-snap-type'), 'important')
  assert.equal(E.deck.style.getPropertyValue('scroll-behavior'), '')
})

test('整页滚：<html> 锁了 overflow:hidden（纸片集开着名片详情）不接管；body 的 overflow:hidden 归视口时也不接管', () => {
  const E = env()
  E.td.set(true)
  const card = new El({ tag: 'label', parent: E.body })
  Object.assign(E.html, { scrollHeight: 3000, clientHeight: 800 })
  E.drag(card, 100, 600, 100, 400); E.up(100, 400)
  assert.equal(E.html.scrollTop, 195, '整页能滚：跟手')
  E.run()
  E.html.scrollTop = 0
  E.html.cs = { overflowY: 'hidden', overflowX: 'hidden' }
  E.drag(card, 100, 600, 100, 400); E.up(100, 400)
  assert.equal(E.html.scrollTop, 0)
  assert.equal(E.click(card).defaultPrevented, false, '没接管：点击照常')
  E.html.cs = {}
  E.body.cs = { overflowY: 'hidden', overflowX: 'hidden' }
  E.drag(card, 100, 600, 100, 400); E.up(100, 400)
  assert.equal(E.html.scrollTop, 0)
  assert.equal(E.html.hasAttribute('style'), false)
})

test('整页的平滑滚动 / 吸附写在 <html> 上：拖时改 <html> 的行内样式，滑完摘干净', () => {
  const E = env()
  E.td.set(true)
  const card = new El({ tag: 'label', parent: E.body })
  Object.assign(E.html, { scrollHeight: 3000, clientHeight: 800, cs: { scrollSnapType: 'none' } })
  E.drag(card, 100, 600, 100, 400)
  assert.equal(E.html.style.getPropertyValue('scroll-behavior'), 'auto')
  assert.equal(E.html.style.getPropertyValue('scroll-snap-type'), '', '没吸附的不碰 scroll-snap-type')
  E.up(100, 400)
  E.run()
  assert.equal(E.html.hasAttribute('style'), false)
  assert.equal(E.html.getAttribute('data-dsh-touch'), '1')
})

test('输入框、页面自己的拖放、touch-action:none 上按下不接管；<label> / <a> 照接管', () => {
  const E = deckEnv()
  const input = new El({ tag: 'input', parent: E.deck, field: true })
  E.drag(input, 100, 600, 100, 400); E.up(100, 400)
  assert.equal(E.deck.scrollTop, 0)
  assert.equal(E.click(input).defaultPrevented, false)
  const pad = new El({ parent: E.deck, cs: { touchAction: 'none' } })
  E.drag(pad, 100, 600, 100, 400); E.up(100, 400)
  assert.equal(E.deck.scrollTop, 0)
  const a = new El({ tag: 'a', parent: E.deck })
  E.drag(a, 100, 600, 100, 500); E.tick(120); E.up(100, 500)
  assert.equal(E.deck.scrollTop, 95)
})

test('只认鼠标左键、没按修饰键、没在点选 / 改字 / 调样式', () => {
  const E = deckEnv()
  const tryDrag = (more) => { E.down(E.card, 100, 600, more); for (let i = 1; i <= 5; i++) { E.tick(10); E.move(100, 600 - i * 20, more) } E.up(100, 500, more) }
  tryDrag({ pointerType: 'touch' })
  tryDrag({ button: 2 })
  tryDrag({ metaKey: true })
  assert.equal(E.deck.scrollTop, 0)
  E.g.open = false // 点选开着
  tryDrag({})
  assert.equal(E.deck.scrollTop, 0)
  assert.equal(E.click(E.card).defaultPrevented, false)
})

test('横竖各有一块：按拖的主方向锁定（横着拖走轮播条、竖着拖走整页）', () => {
  const E = env()
  E.td.set(true)
  Object.assign(E.html, { scrollHeight: 3000, clientHeight: 800 })
  const strip = new El({ parent: E.body, sw: 2000, cw: 390, cs: { overflowX: 'auto' } })
  const item = new El({ tag: 'a', parent: strip })
  E.drag(item, 300, 400, 100, 410); E.tick(120); E.up(100, 410)
  assert.equal(strip.scrollLeft, 195)
  assert.equal(E.html.scrollTop, 0)
  E.drag(item, 300, 400, 310, 200); E.tick(120); E.up(310, 200)
  assert.equal(strip.scrollLeft, 195)
  assert.equal(E.html.scrollTop, 195)
})

test('滑行中：再按一下就停（那一下不算点击）；滚轮接手立刻交还样式', () => {
  const E = deckEnv()
  E.drag(E.card, 100, 600, 100, 400); E.up(100, 400); E.click(E.card)
  E.frame(); E.frame()
  const at = E.deck.scrollTop
  assert.ok(at > 195 && E.rafs() === 1)
  E.tick(16)
  E.down(E.card, 100, 300)
  assert.equal(E.rafs(), 0, '按下就停')
  E.tick(60); E.up(100, 300)
  assert.equal(E.click(E.card).defaultPrevented, true, '按住停下的那一下不算点击')
  assert.equal(E.deck.scrollTop, at)
  assert.equal(E.deck.hasAttribute('style'), false)
  E.drag(E.card, 100, 600, 100, 400); E.up(100, 400); E.click(E.card)
  E.frame()
  assert.equal(E.deck.style.getPropertyValue('scroll-behavior'), 'auto')
  E.fire('wheel', { target: E.card, deltaY: 10 })
  assert.equal(E.rafs(), 0)
  assert.equal(E.deck.hasAttribute('style'), false)
  assert.equal(E.td.busy(), false)
})

test('拖完没来 click（按下松开不在同一处）：下一次按下就作废，不会误吞下一次正常点击；250ms 后也作废', () => {
  const E = deckEnv()
  E.drag(E.card, 100, 600, 100, 400); E.tick(120); E.up(100, 400)
  E.down(E.card, 100, 300); E.tick(40); E.up(100, 300)
  assert.equal(E.click(E.card).defaultPrevented, false)
  E.drag(E.card, 100, 600, 100, 400); E.tick(120); E.up(100, 400)
  E.tick(300)
  assert.equal(E.click(E.card).defaultPrevented, false)
})

test('拖动中关演示（右侧栏发 demo:false / touch:false）：手上的、滑着的全收掉，样式和属性还原，监听摘干净', () => {
  const E = deckEnv({ snap: 100, deckCs: { scrollSnapType: 'y mandatory' } })
  const base = E.L.filter((l) => l.type === 'click').length
  E.drag(E.card, 100, 600, 100, 420)
  assert.equal(E.html.getAttribute('data-dsh-dragging'), '1')
  E.td.set(false)
  assert.equal(E.html.hasAttribute('data-dsh-dragging'), false)
  assert.equal(E.html.hasAttribute('data-dsh-touch'), false)
  assert.equal(E.html.cap, null)
  assert.equal(E.deck.hasAttribute('style'), false)
  assert.equal(E.rafs(), 0)
  assert.deepEqual(E.L.map((l) => l.type), Array(base).fill('click'))
  E.move(100, 300); E.up(100, 300)
  assert.equal(E.click(E.card).defaultPrevented, false)
  // 滑行中关
  E.td.set(true)
  E.drag(E.card, 100, 600, 100, 400); E.up(100, 400); E.click(E.card); E.frame()
  assert.equal(E.rafs(), 1)
  E.td.set(false)
  assert.equal(E.rafs(), 0)
  assert.equal(E.deck.hasAttribute('style'), false)
})

test('松手没收到（在窗口外松的：pointermove 的 buttons 变 0）：当取消，不惯性、不吞点击；失焦同理', () => {
  const E = deckEnv()
  E.drag(E.card, 100, 600, 100, 400)
  E.tick(10); E.move(100, 380, { buttons: 0 })
  assert.equal(E.html.hasAttribute('data-dsh-dragging'), false)
  assert.equal(E.rafs(), 0)
  assert.equal(E.click(E.card).defaultPrevented, false)
  E.drag(E.card, 100, 600, 100, 400)
  E.fire('blur', {})
  assert.equal(E.html.hasAttribute('data-dsh-dragging'), false)
  assert.equal(E.deck.hasAttribute('style'), false)
})

test('图片 / 链接的原生拖拽残影：演示手机类时拦掉，页面自己的拖放、输入框不拦，没开时不拦', () => {
  const E = deckEnv()
  const img = new El({ tag: 'img', parent: E.deck })
  assert.equal(E.fire('dragstart', { target: img }).defaultPrevented, true)
  const field = new El({ tag: 'input', parent: E.deck, field: true })
  assert.equal(E.fire('dragstart', { target: field }).defaultPrevented, false)
  E.td.set(false)
  assert.equal(E.fire('dragstart', { target: img }).defaultPrevented, false)
})

test('picker 接线：demo 消息带 touch，setDemoMode 开关 touchDrag；样式全是零优先级，拖动中抓手、按压收回', () => {
  assert.ok(script.includes("else if (d.type === 'demo') setDemoMode(!!d.on, !!d.touch)"))
  assert.ok(script.includes('touchDrag.set(on && !!touch)'))
  assert.ok(script.includes('const touchDrag = makeTouchDrag(window, () => !picking && !textEdit && !styleOn)'))
  // 建在别的 click 监听前面（吞点击要排第一）
  assert.ok(script.indexOf('const touchDrag = makeTouchDrag(') < script.indexOf("addEventListener('click'"))
  const css = script.slice(script.indexOf('const DEMO_TOUCH'), script.indexOf('let demoStyle'))
  assert.ok(css.includes(":where(html[data-dsh-touch]){-webkit-user-select:none;user-select:none}"))
  assert.ok(css.includes('-webkit-user-select:text;user-select:text'))
  assert.ok(css.includes(':where(html[data-dsh-touch]) :where(img,a):where(:not([draggable="true"])){-webkit-user-drag:none}'), '页面自己写了 draggable=true 的图片 / 链接照样能拖')
  assert.ok(css.includes(':where(html[data-dsh-dragging]),:where(html[data-dsh-dragging]) *{cursor:grabbing!important}'))
  assert.ok(css.includes("DEMO_DRAG + ':where(:active){scale:none;opacity:1}'"))
  // 收回按压排在按压规则后面（同为零优先级，后写的赢）
  assert.ok(css.indexOf("DEMO_DRAG + ':where(:active)") > css.indexOf("DEMO_HIT + ':where(:active){scale:.968"))
})

// ── 三方审查（Astra / Grok / GLM）挑出来的 9 处 ──────────────────────────────────

test('①一下甩出去（只来一次 pointermove）：当下就滚（扣掉门槛 5px），速度从按下那一刻算，照样惯性；松手处离最后一次挪动还有一段的先补上', () => {
  const E = deckEnv()
  E.down(E.card, 100, 600)
  E.tick(16); E.move(100, 450)
  assert.equal(E.deck.scrollTop, 145, '150px 一下：立刻滚 145，不是 0')
  E.up(100, 450)
  assert.equal(E.rafs(), 1, '按下→这一下的速度（150px / 16ms）够惯性')
  assert.equal(E.click(E.card).defaultPrevented, true)
  E.run()
  assert.ok(E.deck.scrollTop > 145 + 500, String(E.deck.scrollTop))
  // 松手那一下比最后一次 pointermove 远：先补上那 90px 再算速度
  const F = deckEnv()
  F.down(F.card, 100, 600)
  F.tick(10); F.move(100, 590)
  assert.equal(F.deck.scrollTop, 5)
  F.tick(10); F.up(100, 500)
  assert.equal(F.deck.scrollTop, 95, '松手处补上')
  assert.equal(F.rafs(), 1, '补上的那段算进速度')
  // 横着一下甩（锁横向）：同样只扣 5px
  const H = env()
  H.td.set(true)
  const strip = new El({ parent: H.body, sw: 2000, cw: 390, cs: { overflowX: 'auto' } })
  const it = new El({ tag: 'a', parent: strip })
  H.down(it, 300, 400); H.tick(12); H.move(180, 404)
  assert.equal(strip.scrollLeft, 115)
})

test('②touch-action：横着拖在写了 pan-y 的轮播上不接管（不抓指针、不滚整页、不吞点击），竖着拖照滚整页；pan-x / pan-left / pan-down 按方向放行', () => {
  const E = env()
  E.td.set(true)
  Object.assign(E.html, { scrollHeight: 3000, clientHeight: 800 })
  // 页面自己用 JS 做的横向轮播：overflow hidden + touch-action: pan-y
  const car = new El({ parent: E.body, cs: { touchAction: 'pan-y', overflowX: 'hidden' } })
  const slide = new El({ tag: 'a', parent: car })
  const pageMoves = []
  E.w.addEventListener('pointermove', (e) => pageMoves.push(e.clientX), false) // 轮播自己的监听
  E.drag(slide, 300, 400, 100, 405)
  assert.equal(E.html.cap, null, '没抓指针：轮播照样收得到 move / up')
  assert.equal(E.html.hasAttribute('data-dsh-dragging'), false)
  assert.equal(E.html.scrollTop, 0, '横着拖不偷去滚整页')
  assert.equal(pageMoves.length, 10)
  E.up(100, 405)
  assert.equal(E.click(slide).defaultPrevented, false)
  assert.equal(E.td.busy(), false)
  assert.equal(E.html.hasAttribute('style'), false)
  // 竖着拖同一个轮播：交给整页
  E.drag(slide, 200, 600, 204, 400); E.tick(120); E.up(204, 400)
  assert.equal(E.html.scrollTop, 195)
  // pan-x 反过来：竖着拖不接管；横着拖（没东西横滚、竖向又不让）也不接管
  E.html.scrollTop = 0
  const px = new El({ parent: E.body, cs: { touchAction: 'pan-x' } })
  const t2 = new El({ parent: px })
  E.drag(t2, 200, 600, 204, 400); E.tick(120); E.up(204, 400)
  E.drag(t2, 300, 400, 100, 404); E.tick(120); E.up(100, 404)
  assert.equal(E.html.scrollTop, 0)
  assert.equal(E.html.cap, null)
  // pan-left = 内容往左滚 = 手指往右拖：只放行这个方向
  const pl = new El({ parent: E.body, sw: 2000, cw: 390, cs: { overflowX: 'auto', touchAction: 'pan-left' } })
  const t3 = new El({ tag: 'a', parent: pl })
  pl.scrollLeft = 600
  E.drag(t3, 100, 400, 300, 400); E.tick(120); E.up(300, 400)
  assert.equal(pl.scrollLeft, 405, '手指往右：放行')
  E.drag(t3, 300, 400, 100, 400); E.tick(120); E.up(100, 400)
  assert.equal(pl.scrollLeft, 405, '手指往左：pan-left 不让，不接管')
  assert.equal(E.click(t3).defaultPrevented, false)
  // pan-down = 内容往下滚 = 手指往上拖
  const pd = new El({ parent: E.body, sh: 3000, ch: 600, cs: { overflowY: 'auto', touchAction: 'pan-down' } })
  const t4 = new El({ parent: pd })
  E.drag(t4, 100, 600, 100, 400); E.tick(120); E.up(100, 400)
  assert.equal(pd.scrollTop, 195)
  E.drag(t4, 100, 400, 100, 600); E.tick(120); E.up(100, 600)
  assert.equal(pd.scrollTop, 195, '手指往下：pan-down 不让')
  // 和 Chrome 一样只算到最近一块能滚的：外面包着 pan-y 的不管里面那条横滚的
  const wrap = new El({ parent: E.body, cs: { touchAction: 'pan-y' } })
  const row = new El({ parent: wrap, sw: 2000, cw: 390, cs: { overflowX: 'auto' } })
  const t5 = new El({ tag: 'a', parent: row })
  E.drag(t5, 300, 400, 100, 404); E.tick(120); E.up(100, 404)
  assert.equal(row.scrollLeft, 195)
})

test('③RTL 横向 / column-reverse 竖向：滚动范围 [-max, 0]，跟手方向自然、惯性和吸附都在范围里，不会跳回 0', () => {
  const E = env()
  E.td.set(true)
  const strip = new El({ parent: E.body, sw: 2000, cw: 390, cs: { overflowX: 'auto', direction: 'rtl' }, negX: true })
  const it = new El({ tag: 'a', parent: strip })
  const seen = []
  E.down(it, 100, 400)
  for (let i = 1; i <= 10; i++) { E.tick(10); E.move(100 + i * 20, 400); seen.push(strip.scrollLeft) }
  assert.deepEqual(seen, [-15, -35, -55, -75, -95, -115, -135, -155, -175, -195], '手指往右：内容跟着往右（scrollLeft 往负走），每步都跟')
  E.up(300, 400)
  const g = []
  while (E.rafs()) { E.frame(); g.push(strip.scrollLeft) }
  assert.ok(g.length > 5 && g.every((v, i) => v <= 0 && v >= -1610 && v <= (i ? g[i - 1] : -195)), JSON.stringify(g))
  assert.ok(strip.scrollLeft < -500, String(strip.scrollLeft))
  // 一路甩到头：停在 -max，不回 0
  E.drag(it, 100, 400, 390, 400, 6, 8); E.up(390, 400); E.run()
  assert.equal(strip.scrollLeft, -1610)
  // 往回拖（手指往左）：回到 0 就停，不变正
  E.drag(it, 390, 400, 0, 400, 10, 10); E.tick(120); E.up(0, 400)
  E.drag(it, 390, 400, 0, 400, 10, 10); E.tick(120); E.up(0, 400)
  E.drag(it, 390, 400, 0, 400, 10, 10); E.tick(120); E.up(0, 400)
  E.drag(it, 390, 400, 0, 400, 10, 10); E.tick(120); E.up(0, 400)
  E.drag(it, 390, 400, 0, 400, 10, 10); E.tick(120); E.up(0, 400)
  assert.equal(strip.scrollLeft, 0)
  // 在起点（0）上往起点方向拖：没余地，不动，但这下照样算拖（吞点击）
  E.drag(it, 300, 400, 100, 400); E.tick(120); E.up(100, 400)
  assert.equal(strip.scrollLeft, 0)
  assert.equal(E.click(it).defaultPrevented, true)
  // 吸附型 RTL：落到 [-max, 0] 里的吸附位
  const sn = new El({ parent: E.body, sw: 2000, cw: 390, cs: { overflowX: 'auto', direction: 'rtl', scrollSnapType: 'x mandatory' }, negX: true, snap: 100 })
  const si = new El({ tag: 'a', parent: sn })
  E.drag(si, 100, 400, 300, 400); E.tick(120); E.up(300, 400)
  assert.equal(sn.scrollLeft, -195)
  E.run()
  assert.equal(sn.scrollLeft, -200)
  assert.equal(sn.hasAttribute('style'), false)
  E.drag(si, 100, 400, 300, 400); E.up(300, 400); E.run()
  assert.ok(sn.scrollLeft <= -500 && sn.scrollLeft >= -1610 && sn.scrollLeft % 100 === 0, String(sn.scrollLeft))
  // 不靠样式、只看值：已经滚在负数上的也认
  const neg = new El({ parent: E.body, sw: 2000, cw: 390, cs: { overflowX: 'auto' }, negX: true })
  const ni = new El({ tag: 'a', parent: neg })
  neg.scrollLeft = -500
  E.drag(ni, 300, 400, 100, 400); E.tick(120); E.up(100, 400)
  assert.equal(neg.scrollLeft, -305)
  // column-reverse：起点在底部，手指往下拖 = 看上面的 = scrollTop 往负走
  const F = env()
  F.td.set(true)
  const list = new El({ parent: F.body, sh: 3000, ch: 800, cs: { overflowY: 'auto', display: 'flex', flexDirection: 'column-reverse' }, negY: true })
  const li = new El({ parent: list })
  F.drag(li, 100, 400, 100, 600); F.up(100, 600)
  assert.equal(list.scrollTop, -195)
  F.last = () => list.scrollTop
  const lg = F.run()
  assert.ok(lg.length > 3 && lg.every((v) => v <= -195 && v >= -2200), JSON.stringify(lg))
  // 整页 RTL（看 <body> 的方向）
  const P = env()
  P.td.set(true)
  P.body.cs = { direction: 'rtl' }
  Object.assign(P.html, { scrollWidth: 2000, clientWidth: 390, negX: true })
  const pc = new El({ tag: 'a', parent: P.body })
  P.drag(pc, 100, 400, 300, 400); P.tick(120); P.up(300, 400)
  assert.equal(P.html.scrollLeft, -195)
})

test('④嵌套同方向：里面那块到头了交给外面还能滚的；overscroll-behavior: contain / none 的到头就停（不往外传）', () => {
  const E = env()
  E.td.set(true)
  Object.assign(E.html, { scrollHeight: 3000, clientHeight: 800 })
  const outer = new El({ parent: E.body, sh: 5000, ch: 800, cs: { overflowY: 'auto' } })
  const inner = new El({ parent: outer, sh: 1000, ch: 400, cs: { overflowY: 'auto' } })
  const item = new El({ tag: 'label', parent: inner })
  inner.scrollTop = 600 // 到底了
  E.drag(item, 100, 600, 100, 400); E.tick(120); E.up(100, 400)
  assert.equal(inner.scrollTop, 600)
  assert.equal(outer.scrollTop, 195, '里面到底：外面接着滚')
  E.drag(item, 100, 400, 100, 600); E.tick(120); E.up(100, 600)
  assert.equal(inner.scrollTop, 405, '往回：里面有余地就是里面')
  assert.equal(outer.scrollTop, 195)
  // 外面也到底了：一路传到整页
  outer.scrollTop = 4200
  inner.scrollTop = 600
  E.drag(item, 100, 600, 100, 400); E.tick(120); E.up(100, 400)
  assert.equal(E.html.scrollTop, 195)
  // 全到头了（往上拖到顶上）：锁最里面那块，不动，但这下照样不算点击
  inner.scrollTop = 0; outer.scrollTop = 0; E.html.scrollTop = 0
  E.drag(item, 100, 400, 100, 600); E.tick(120); E.up(100, 600)
  assert.deepEqual([inner.scrollTop, outer.scrollTop, E.html.scrollTop], [0, 0, 0])
  assert.equal(E.click(item).defaultPrevented, true)
  // contain：到底了也不往外传
  const box = new El({ parent: outer, sh: 1000, ch: 400, cs: { overflowY: 'auto', overscrollBehaviorY: 'contain' } })
  const bi = new El({ tag: 'label', parent: box })
  box.scrollTop = 600
  E.drag(bi, 100, 600, 100, 400); E.tick(120); E.up(100, 400)
  assert.deepEqual([box.scrollTop, outer.scrollTop, E.html.scrollTop], [600, 0, 0])
  assert.equal(E.click(bi).defaultPrevented, true)
  // none 一样；只拦自己那个方向（横向照常传）
  box.cs = { overflowY: 'auto', overscrollBehaviorY: 'none' }
  E.drag(bi, 100, 600, 100, 400); E.tick(120); E.up(100, 400)
  assert.equal(outer.scrollTop, 0)
  // 外面那块写了 contain：传到它为止，不再传到整页
  outer.cs = { overflowY: 'auto', overscrollBehaviorY: 'contain' }
  outer.scrollTop = 4200
  inner.scrollTop = 600
  E.drag(item, 100, 600, 100, 400); E.tick(120); E.up(100, 400)
  assert.deepEqual([outer.scrollTop, E.html.scrollTop], [4200, 0])
})

test('⑤系统开了「减少动态效果」：松手不惯性——自由滚动停在松手处，吸附型直接落到最近的吸附位，样式当下还回去', () => {
  const E = deckEnv()
  E.reduce = true
  E.drag(E.card, 100, 600, 100, 400); E.up(100, 400)
  assert.equal(E.rafs(), 0)
  assert.equal(E.deck.scrollTop, 195)
  assert.equal(E.deck.hasAttribute('style'), false)
  assert.equal(E.td.busy(), false)
  assert.equal(E.click(E.card).defaultPrevented, true, '拖过的这下照样不算点击')
  const F = deckEnv({ snap: 100, deckCs: { scrollSnapType: 'y mandatory' } })
  F.reduce = true
  F.drag(F.card, 100, 600, 100, 420); F.up(100, 420) // 甩得再快也不往前推
  assert.equal(F.rafs(), 0)
  assert.equal(F.deck.scrollTop, 200)
  assert.equal(F.deck.hasAttribute('style'), false)
  assert.equal(F.deck.computed().scrollSnapType, 'y mandatory')
})

test('⑥pointercancel / 失焦 / 切到后台：同步收干净——放开指针、停掉动画、吸附样式当下还回去，不起新的吸附动画', () => {
  const E = deckEnv({ snap: 100, deckCs: { scrollSnapType: 'y mandatory' } })
  E.drag(E.card, 100, 600, 100, 420)
  assert.equal(E.deck.scrollTop, 175)
  E.fire('pointercancel', { pointerId: 1 })
  assert.equal(E.rafs(), 0, '不起吸附动画')
  assert.equal(E.deck.hasAttribute('style'), false, 'scroll-snap-type: none !important 不会留着')
  assert.equal(E.html.cap, null)
  assert.equal(E.html.hasAttribute('data-dsh-dragging'), false)
  assert.equal(E.td.busy(), false)
  assert.equal(E.click(E.card).defaultPrevented, false)
  // 拖着切到后台
  E.drag(E.card, 100, 600, 100, 420)
  E.doc.visibilityState = 'hidden'
  E.fire('visibilitychange', {})
  assert.deepEqual([E.rafs(), E.deck.hasAttribute('style'), E.html.cap, E.td.busy()], [0, false, null, false])
  E.doc.visibilityState = 'visible'
  // 吸附动画滑到一半失焦
  E.drag(E.card, 100, 600, 100, 400); E.up(100, 400); E.click(E.card); E.frame()
  assert.equal(E.rafs(), 1)
  E.fire('blur', { target: E.w })
  assert.deepEqual([E.rafs(), E.deck.hasAttribute('style'), E.td.busy()], [0, false, false])
  // 自由滚动滑到一半切到后台
  const F = deckEnv()
  F.drag(F.card, 100, 600, 100, 400); F.up(100, 400); F.frame()
  F.doc.visibilityState = 'hidden'
  F.fire('visibilitychange', {})
  assert.deepEqual([F.rafs(), F.deck.hasAttribute('style'), F.td.busy()], [0, false, false])
  // 页面里某个输入框失焦（不是窗口失焦）：不算
  F.doc.visibilityState = 'visible'
  F.drag(F.card, 100, 600, 100, 400)
  F.fire('blur', { target: new El({ tag: 'input', parent: F.deck }) })
  assert.equal(F.html.getAttribute('data-dsh-dragging'), '1')
})

test('⑦拖着的时候滚轮 / 滚动键接手：这一下拖到此为止（样式还回去、放开指针，再挪不跟），松手那下照样不算点击；页面中途自己滚了：从那里接着跟、滑行让给它', () => {
  const E = deckEnv()
  E.drag(E.card, 100, 600, 100, 400)
  assert.equal(E.deck.scrollTop, 195)
  E.fire('wheel', { deltaY: 10 })
  assert.equal(E.deck.hasAttribute('style'), false)
  assert.equal(E.html.cap, null)
  assert.equal(E.html.hasAttribute('data-dsh-dragging'), false)
  E.tick(10); E.move(100, 300)
  assert.equal(E.deck.scrollTop, 195, '接手之后再挪不跟')
  E.up(100, 300)
  assert.equal(E.rafs(), 0)
  assert.equal(E.click(E.card).defaultPrevented, true)
  assert.equal(E.td.busy(), false)
  // 滚动键一样；Shift 这种不算
  E.drag(E.card, 100, 600, 100, 500)
  E.fire('keydown', { key: 'Shift' })
  assert.equal(E.html.getAttribute('data-dsh-dragging'), '1')
  E.fire('keydown', { key: 'PageDown' })
  assert.equal(E.html.hasAttribute('data-dsh-dragging'), false)
  E.up(100, 500)
  // 页面脚本中途把它滚到 1000：下一步从 1000 接着跟，不拽回去
  const F = deckEnv()
  F.drag(F.card, 100, 600, 100, 400)
  F.deck.scrollTop = 1000
  F.tick(10); F.move(100, 380)
  assert.equal(F.deck.scrollTop, 1020)
  F.tick(120); F.up(100, 380)
  // 滑行中页面自己滚了：停下让给它
  F.drag(F.card, 100, 600, 100, 400); F.up(100, 400); F.frame()
  F.deck.scrollTop = 50
  F.frame()
  assert.deepEqual([F.rafs(), F.deck.scrollTop, F.deck.hasAttribute('style'), F.td.busy()], [0, 50, false, false])
})

test('⑧滑行中按在别处（不在滑着的那块里）：照常点得开；拖完吞点击只认真点击，页面脚本自己 .click() 不把机会用掉', () => {
  const E = env()
  E.td.set(true)
  Object.assign(E.html, { scrollHeight: 3000, clientHeight: 800 })
  const strip = new El({ parent: E.body, sw: 4000, cw: 390, cs: { overflowX: 'auto' } })
  const it = new El({ tag: 'a', parent: strip })
  const btn = new El({ tag: 'button', parent: E.body })
  E.drag(it, 300, 400, 100, 400); E.up(100, 400); E.click(it); E.frame()
  assert.equal(E.rafs(), 1)
  E.tick(16); E.down(btn, 50, 700)
  assert.equal(E.rafs(), 0, '照样停')
  E.tick(40); E.up(50, 700)
  assert.equal(E.click(btn).defaultPrevented, false, '按在轮播外的按钮：第一下就点得开')
  // 按在滑着的那块里：不算点击
  E.drag(it, 300, 400, 100, 400); E.up(100, 400); E.click(it); E.frame()
  E.tick(16); E.down(it, 200, 400); E.tick(40); E.up(200, 400)
  assert.equal(E.click(it).defaultPrevented, true)
  // 整页在滑：按哪都算按在里面
  const card = new El({ tag: 'label', parent: E.body })
  E.drag(card, 100, 600, 100, 400); E.up(100, 400); E.click(card); E.frame()
  E.tick(16); E.down(btn, 50, 700); E.tick(40); E.up(50, 700)
  assert.equal(E.click(btn).defaultPrevented, true)
  E.run()
  // 页面在 pointerup 里自己 .click()（不是真点击）：放过去，也不占掉吞真点击的那次机会
  const F = deckEnv()
  F.drag(F.card, 100, 600, 100, 400); F.tick(120); F.up(100, 400)
  assert.equal(F.click(F.card, { isTrusted: false }).defaultPrevented, false)
  assert.equal(F.clicks.length, 1)
  assert.equal(F.click(F.card).defaultPrevented, true, '后面那下真点击照样吞')
})

test('⑨视口 overflow 按 <html> 算（怪异模式 scrollingElement 是 <body> 也一样）；页面拖动中自己改了行内样式就留它的；Shadow DOM 走 composedPath', () => {
  // 怪异模式：scrollingElement = <body>；<html> overflow:hidden、<body> visible → 视口锁着，不滚
  const E = env()
  E.doc.scrollingElement = E.body
  E.td.set(true)
  Object.assign(E.body, { scrollHeight: 3000, clientHeight: 800 })
  E.html.cs = { overflowX: 'hidden', overflowY: 'hidden' }
  const card = new El({ tag: 'label', parent: E.body })
  E.drag(card, 100, 600, 100, 400); E.tick(120); E.up(100, 400)
  assert.equal(E.body.scrollTop, 0)
  assert.equal(E.click(card).defaultPrevented, false)
  E.html.cs = {}
  E.drag(card, 100, 600, 100, 400); E.tick(120); E.up(100, 400)
  assert.equal(E.body.scrollTop, 195, '<html> 不锁：整页（<body>）照滚')
  E.body.cs = { overflowY: 'hidden' }
  E.drag(card, 100, 600, 100, 400); E.tick(120); E.up(100, 400)
  assert.equal(E.body.scrollTop, 195, '<html> visible 时视口用 <body> 的 hidden')
  // 拖动中页面自己把 scroll-behavior 改成 smooth：还的时候不盖掉
  const F = deckEnv()
  F.drag(F.card, 100, 600, 100, 400)
  F.deck.style.setProperty('scroll-behavior', 'smooth')
  F.tick(120); F.up(100, 400)
  assert.equal(F.deck.style.getPropertyValue('scroll-behavior'), 'smooth')
  assert.equal(F.td.busy(), false)
  // Shadow DOM：slot 进影子里滚动区的光照 DOM 内容（往上找 parentElement 找不到那块滚动区）
  const G = env()
  G.td.set(true)
  const host = new El({ tag: 'x-list', parent: G.body })
  const shadow = { nodeType: 11, host }
  const scroller = new El({ parent: null, sh: 2000, ch: 600, cs: { overflowY: 'auto' } })
  scroller.parentNode = shadow
  const slot = new El({ tag: 'slot', parent: scroller })
  const p = new El({ tag: 'p', parent: host })
  const via = (...els) => ({ composedPath: () => [...els, G.doc, G.w] })
  G.drag(p, 100, 600, 100, 400, 10, 10, via(p, slot, scroller, shadow, host, G.body, G.html)); G.tick(120); G.up(100, 400)
  assert.equal(scroller.scrollTop, 195)
  // 影子里的输入框：window 上看 target 是宿主，composedPath 里有输入框 → 不接管、不拦拖拽
  const deck = new El({ parent: G.body, sh: 5000, ch: 800, cs: { overflowY: 'auto' } })
  const host2 = new El({ tag: 'x-field', parent: deck })
  const input = new El({ tag: 'input', parent: null, field: true })
  input.parentNode = { nodeType: 11, host: host2 }
  G.drag(host2, 100, 600, 100, 400, 10, 10, via(input, input.parentNode, host2, deck, G.body, G.html)); G.tick(120); G.up(100, 400)
  assert.equal(deck.scrollTop, 0)
  assert.equal(G.fire('dragstart', { target: host2, ...via(input, input.parentNode, host2, deck, G.body, G.html) }).defaultPrevented, false)
  const img = new El({ tag: 'img', parent: null })
  assert.equal(G.fire('dragstart', { target: host2, ...via(img, input.parentNode, host2, deck, G.body, G.html) }).defaultPrevented, true)
  // 页面自己写了 draggable=true 的（宿主上）：拖拽照常
  host2.setAttribute('draggable', 'true')
  assert.equal(G.fire('dragstart', { target: host2, ...via(img, input.parentNode, host2, deck, G.body, G.html) }).defaultPrevented, false)
})

test('⑩快甩在松手时才跨过 5px 门槛：照样滚、有惯性且吞掉点击（不会误开卡片）', () => {
  const E = deckEnv()
  E.down(E.card, 100, 500)
  E.tick(12); E.move(100, 497) // pointermove 只挪了 3px，还没过门槛
  assert.equal(E.deck.scrollTop, 0)
  E.tick(16); E.up(100, 400) // 松手时总位移 100px
  assert.equal(E.deck.scrollTop, 95, '松手补启拖动，扣 5px 门槛后滚 95')
  assert.equal(E.click(E.card).defaultPrevented, true, '不会误点卡片')
  assert.ok(E.rafs() > 0, '快甩照样有惯性')
  E.last = () => E.deck.scrollTop
  const g = E.run()
  assert.ok(g.length > 2 && g.at(-1) > 140, JSON.stringify(g))
  assert.equal(E.deck.hasAttribute('style'), false)
  // 同样情形但在 touch-action: pan-y 轮播上横甩到 pointerup：仍放给页面不吞点击
  const F = env()
  F.td.set(true)
  Object.assign(F.html, { scrollHeight: 3000, clientHeight: 800 })
  const car = new El({ parent: F.body, cs: { touchAction: 'pan-y' } })
  const sl = new El({ tag: 'a', parent: car })
  F.down(sl, 200, 400); F.tick(12); F.move(197, 400); F.tick(16); F.up(100, 400)
  assert.equal(F.html.scrollTop, 0)
  assert.equal(F.click(sl).defaultPrevented, false)
})

test('⑪单次连续拖动里内层滚到底后，剩余位移顺滑交给外层，且两层行内样式都还原干净', () => {
  const E = env()
  E.td.set(true)
  Object.assign(E.html, { scrollHeight: 3000, clientHeight: 800 })
  const outer = new El({ parent: E.body, sh: 5000, ch: 800, cs: { overflowY: 'auto' } })
  const inner = new El({ parent: outer, sh: 1000, ch: 400, cs: { overflowY: 'auto' } })
  const item = new El({ tag: 'label', parent: inner })
  inner.scrollTop = 590 // 距底只剩 10px
  E.down(item, 100, 600)
  E.tick(16); E.move(100, 400) // 一次连续往上拖 200px（扣 5px 门槛 = 195px）
  assert.equal(inner.scrollTop, 600, '内层吃完剩下的 10px')
  assert.equal(inner.hasAttribute('style'), false, '内层交接出去后样式当场还干净')
  assert.equal(outer.scrollTop, 185, '剩余 185px 顺滑交给外层')
  E.tick(16); E.up(100, 400)
  E.last = () => outer.scrollTop
  const g = E.run()
  assert.ok(g.length > 2 && g.at(-1) > 185, '松手惯性作用在接手的外层上')
  assert.equal(outer.hasAttribute('style'), false)
  // 若内层写了 overscroll-behavior-y: contain，则吃完 10px 就停，外层纹丝不动
  const box = new El({ parent: outer, sh: 1000, ch: 400, cs: { overflowY: 'auto', overscrollBehaviorY: 'contain' } })
  const bi = new El({ tag: 'label', parent: box })
  outer.scrollTop = 0; box.scrollTop = 590
  E.down(bi, 100, 600); E.tick(16); E.move(100, 400); E.tick(120); E.up(100, 400)
  assert.equal(box.scrollTop, 600)
  assert.equal(outer.scrollTop, 0)
})

test('⑫内容刚好一屏未溢出的滚动面板写了 overscroll-behavior: contain / none，仍挡住背景滚动且快甩不误点', () => {
  for (const ob of ['contain', 'none']) {
    const E = env()
    E.td.set(true)
    Object.assign(E.html, { scrollHeight: 3000, clientHeight: 800 })
    const modal = new El({ parent: E.body, sh: 400, ch: 400, cs: { overflowY: 'auto', overscrollBehaviorY: ob } })
    const btn = new El({ tag: 'button', parent: modal })
    E.drag(btn, 100, 500, 100, 300); E.tick(16); E.up(100, 300)
    assert.equal(E.html.scrollTop, 0, `overscroll-behavior-y:${ob} 挡住背景`)
    assert.equal(E.click(btn).defaultPrevented, true, `overscroll-behavior-y:${ob} 快甩不误触卡片点击`)
    assert.equal(modal.hasAttribute('style'), false)
    // 短点（< 5px）仍照常触发
    E.down(btn, 100, 400); E.tick(12); E.up(100, 402)
    assert.equal(E.click(btn).defaultPrevented, false)
  }
})

test('⑬双轴容器距底 10px 竖向快甩 200px：内层吃完 10px 后剩余 185px 顺滑交给外层', () => {
  const E = env()
  E.td.set(true)
  Object.assign(E.html, { scrollHeight: 3000, clientHeight: 800 })
  const outer = new El({ parent: E.body, sh: 5000, ch: 800, cs: { overflowY: 'auto' } })
  const inner = new El({ parent: outer, sw: 1200, cw: 390, sh: 1000, ch: 400, cs: { overflowX: 'auto', overflowY: 'auto' } })
  const card = new El({ tag: 'label', parent: inner })
  inner.scrollTop = 590 // 距底只剩 10px
  E.down(card, 100, 600)
  E.tick(16); E.move(100, 400) // 扣 5px 门槛 = 195px：内层 10px + 外层 185px
  assert.equal(inner.scrollTop, 600)
  assert.equal(inner.hasAttribute('style'), false)
  assert.equal(outer.scrollTop, 185)
  E.tick(16); E.up(100, 400)
  E.last = () => outer.scrollTop
  const g = E.run()
  assert.ok(g.length > 2 && g.at(-1) > 185, JSON.stringify(g))
  assert.equal(outer.hasAttribute('style'), false)
})

test('⑭横滚 + 竖刚好一屏（contain）纯竖向快甩不排空动画，下一帧前轻点照常生效', () => {
  const E = env()
  E.td.set(true)
  Object.assign(E.html, { scrollHeight: 3000, clientHeight: 800 })
  const strip = new El({ parent: E.body, sw: 2000, cw: 390, sh: 400, ch: 400, cs: { overflowX: 'auto', overflowY: 'auto', overscrollBehaviorY: 'contain' } })
  const card = new El({ tag: 'button', parent: strip })
  E.drag(card, 100, 500, 100, 300); E.tick(16); E.up(100, 300)
  assert.equal(E.html.scrollTop, 0)
  assert.equal(strip.scrollTop, 0)
  assert.equal(E.rafs(), 0, '不排空动画')
  assert.equal(strip.hasAttribute('style'), false, '行内样式已同步清净')
  assert.equal(E.click(card).defaultPrevented, true, '快甩那下吞掉')
  // 紧接着在下一帧前轻点 2px：不被误吞
  E.down(card, 100, 400); E.tick(8); E.up(100, 402)
  assert.equal(E.click(card).defaultPrevented, false, '紧接着轻点照常生效')
})

test('⑮overflow:hidden 且内容溢出的面板写了 overscroll-behavior:contain：横纵都不滚裁切内容，也不滚背景', () => {
  const E = env()
  E.td.set(true)
  Object.assign(E.html, { scrollWidth: 2000, clientWidth: 390, scrollHeight: 3000, clientHeight: 800 })
  const clip = new El({ parent: E.body, sw: 2000, cw: 390, sh: 2000, ch: 400, cs: { overflowX: 'hidden', overflowY: 'hidden', overscrollBehaviorX: 'contain', overscrollBehaviorY: 'contain' } })
  const item = new El({ tag: 'button', parent: clip })
  E.drag(item, 100, 500, 100, 300); E.tick(16); E.up(100, 300)
  assert.deepEqual([clip.scrollTop, E.html.scrollTop, E.rafs()], [0, 0, 0])
  assert.equal(clip.hasAttribute('style'), false)
  assert.equal(E.click(item).defaultPrevented, true)
  E.drag(item, 300, 400, 100, 400); E.tick(16); E.up(100, 400)
  assert.deepEqual([clip.scrollLeft, E.html.scrollLeft, E.rafs()], [0, 0, 0])
  assert.equal(clip.hasAttribute('style'), false)
  assert.equal(E.click(item).defaultPrevented, true)
})
