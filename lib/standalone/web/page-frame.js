/**
 * <ds-page>: a frame for hosts whose panel allows no frames (Grok Build).
 *
 * The page lives in a shadow root as real elements, <html> and <body> included. Its scripts, and picker.js,
 * were written into the canvas file by page-code.js as functions. They get a window and a document of their
 * own here, so that they see what they would see in an iframe: their own size, scroll position, coordinates,
 * storage, messages and events. The canvas around it uses the element like an iframe too: `srcdoc`,
 * `contentWindow.postMessage`, a `load` event, and none of the events from within.
 *
 * Runs once, before the canvas: installPageFrames({ pages, picker, store, scope, places, pictures }). `places` remembers
 * how far each page was scrolled, for when the whole panel starts again. `pictures` are the local files a script
 * may show, by their path in the design: no address of this computer can be reached from here.
 */
function installPageFrames({ pages, picker, store, scope, places = new Map(), pictures = {} }) {
  const TAG = 'ds-page'
  const REAL = { window, document }
  const nativeAdd = EventTarget.prototype.addEventListener
  const nativeRemove = EventTarget.prototype.removeEventListener
  const LEAVE = 'https://page.invalid/' // The address relative links start from. picker.js turns it back into the real one.

  // ── CSS ──

  const setAttr = Element.prototype.setAttribute
  // Many disks do not care about upper and lower case, and then neither do the pages.
  const anyCase = new Map(Object.entries(pictures).map(([name, url]) => [name.toLowerCase(), url]))
  const PICTURED = { img: ['src', 'srcset'], source: ['src', 'srcset'], video: ['src', 'poster'], input: ['src'], image: ['href', 'xlink:href'] }

  const ROOT = ':is(html,:root)'
  const KEEP = String.raw`\/\*[\s\S]*?\*\/|"(?:[^"\\\n]|\\[\s\S])*"|'(?:[^'\\\n]|\\[\s\S])*'|url\(\s*[^"')\s][^)]*\)|[.#](?![^\s,{}>+~]*::backdrop)(?:[a-z_-]|\\[\s\S])(?:[\w-]|\\[\s\S])*`
  const ADAPT = new RegExp(`(${KEEP}|@(?:media|container|import|supports)\\b[^{;]*)|:root(?![\\w-])|(?<![\\w#.-])([-+]?(?:\\d+\\.?\\d*|\\.\\d+)(?:e[-+]?\\d+)?)[sld]?(vw|vh|vi|vb|vmin|vmax|rem)(?![\\w-])|[^\\s,{}>+~]*::backdrop|:modal(?![\\w-])|:popover-open(?![\\w-])`, 'gi')
  /** A stylesheet for a document → one for a shadow root as large as the frame. `rem`: see rems(). */
  const adapt = (css, rem = false) => String(css).replace(ADAPT, (whole, keep, number, unit) => {
    if (keep !== undefined) return keep
    if (number !== undefined) return unit.toLowerCase() === 'rem' && !rem ? whole : `calc(${number} * var(--ds-${unit.toLowerCase()}))`
    if (whole === ':modal') return '[data-ds-modal]'
    if (whole === ':popover-open') return '[data-ds-open]'
    return /::backdrop$/i.test(whole) ? 'ds-backdrop' : ROOT
  })
  /** And back, for whoever reads the styles of a page. */
  const restore = css => (typeof css !== 'string' || !css.includes('--ds-') && !css.includes(':is(html') && !css.includes('data-ds-') && !css.includes('ds-backdrop') ? css : css
    .replace(/calc\(([-+\d.e]+) \* var\(--ds-(v\w+|rem)\)\)/gi, '$1$2').replace(/:is\(html, ?:root\)/g, ':root')
    .replaceAll('[data-ds-modal]', ':modal').replaceAll('[data-ds-open]', ':popover-open').replaceAll('ds-backdrop', '::backdrop'))

  const FEATURE = /\(\s*(?:(min-|max-)?(width|height|aspect-ratio|orientation)\s*(?::\s*([^()]+?))?|([^()<>=]+?)\s*(<=|>=|<|>|=)\s*([^()<>=]+?)(?:\s*(<=|>=|<|>|=)\s*([^()<>=]+?))?)\s*\)/gi
  const pixels = (text, w, h) => {
    const m = /^([-+]?[\d.]+)(px|em|rem|vw|vh|pt|cm|mm|in)?$/i.exec(String(text).trim())
    return m ? Number(m[1]) * ({ em: 16, rem: 16, vw: w / 100, vh: h / 100, pt: 4 / 3, cm: 96 / 2.54, mm: 9.6 / 2.54, in: 96 }[(m[2] || '').toLowerCase()] ?? 1) : NaN
  }
  const ratio = text => { const [a, b = 1] = String(text).split('/').map(Number); return a / b }
  const compare = (a, sign, b) => ({ '<': a < b, '>': a > b, '<=': a <= b, '>=': a >= b, '=': a === b }[sign])
  /** Answers what a query asks about the size of the page. The rest of it is still for the browser. */
  const sized = (query, w, h) => String(query).replace(FEATURE, (whole, edge, name, value, a, sign, b, sign2, c) => {
    let yes
    if (name) {
      const is = name.toLowerCase()
      if (is === 'orientation') yes = !value || value.trim().toLowerCase() === (h >= w ? 'portrait' : 'landscape')
      else {
        const have = is === 'width' ? w : is === 'height' ? h : w / h
        const want = value === undefined ? 0 : is === 'aspect-ratio' ? ratio(value) : pixels(value, w, h)
        if (Number.isNaN(want)) return whole
        yes = value === undefined ? have > 0 : edge ? (edge.toLowerCase() === 'min-' ? have >= want - 0.001 : have <= want + 0.001) : Math.abs(have - want) < 0.001
      }
    } else {
      const sizes = { width: w, height: h, 'aspect-ratio': w / h }
      const read = text => sizes[text.toLowerCase()] ?? (text.includes('/') ? ratio(text) : pixels(text, w, h))
      if (![a, b, c].some(text => text && text.toLowerCase() in sizes)) return whole
      yes = compare(read(a), sign, read(b)) && (!sign2 || compare(read(b), sign2, read(c)))
    }
    return yes ? '(min-width:0px)' : '(max-width:0px)'
  })

  const asked = new WeakMap() // MediaList → what the page wrote
  const mediaText = Object.getOwnPropertyDescriptor(MediaList.prototype, 'mediaText')
  Object.defineProperty(MediaList.prototype, 'mediaText', { ...mediaText, get() { return asked.get(this) ?? mediaText.get.call(this) }, set(text) { asked.delete(this); mediaText.set.call(this, text) } })
  for (const [Rule, name] of [[CSSStyleRule, 'selectorText'], [CSSRule, 'cssText'], [CSSStyleDeclaration, 'cssText']]) {
    const own = Object.getOwnPropertyDescriptor(Rule.prototype, name)
    if (own?.get && own.configurable) Object.defineProperty(Rule.prototype, name, { ...own, get() { return restore(own.get.call(this)) } })
  }
  const getValue = CSSStyleDeclaration.prototype.getPropertyValue
  CSSStyleDeclaration.prototype.getPropertyValue = function (name) { return restore(getValue.call(this, name)) }

  // The letter size as it is written. The computed one can be larger: browsers have a smallest size, which `rem` ignores.
  try { CSS.registerProperty({ name: '--ds-em', syntax: '<length>', inherits: false, initialValue: '0px' }) } catch { /* It is there already. */ }

  // Fonts of a shadow root are ignored. They belong to the document.
  const faces = new Set()
  function liftFonts(css) {
    for (const [face] of String(css).matchAll(/@font-face\s*\{[^{}]*\}/gi)) {
      if (faces.has(face)) continue
      faces.add(face)
      const style = document.createElement('style')
      style.textContent = face
      document.head.append(style)
    }
  }

  // ── Whose element is it ──

  const frames = new WeakMap() // shadow root → frame, or null for one outside of any page
  function frameOf(node) {
    if (!node || node.nodeType === undefined) return null
    const root = node.getRootNode()
    if (root === document || !(root instanceof ShadowRoot)) return null
    let frame = frames.get(root)
    if (frame === undefined) { frame = frameOf(root.host); if (root.host.isConnected) frames.set(root, frame) }
    return frame
  }
  const wrapGet = (Class, name, change) => {
    const own = Object.getOwnPropertyDescriptor(Class.prototype, name)
    if (own?.get && own.configurable) Object.defineProperty(Class.prototype, name, { ...own, get() { return change(this, own.get.call(this)) } })
  }
  const wrapCall = (Class, name, make) => {
    const own = Class?.prototype[name]
    if (typeof own === 'function') Object.defineProperty(Class.prototype, name, { value: make(own), writable: true, configurable: true })
  }
  const rawRect = Element.prototype.getBoundingClientRect
  for (const Class of [Element, Range]) {
    const nodeOf = Class === Range ? range => range.startContainer : element => element
    wrapCall(Class, 'getBoundingClientRect', own => function () { const rect = own.call(this), frame = frameOf(nodeOf(this)); return frame ? frame.localRect(rect) : rect })
    wrapCall(Class, 'getClientRects', own => function () {
      const rects = own.call(this), frame = frameOf(nodeOf(this))
      return frame ? Object.assign([...rects].map(rect => frame.localRect(rect)), { item(i) { return this[i] || null } }) : rects
    })
  }
  wrapGet(Node, 'ownerDocument', (node, real) => frameOf(node)?.document || real)
  wrapGet(HTMLAnchorElement, 'href', (link, real) => {
    const written = frameOf(link) ? link.getAttribute('href') : null
    if (written === null) return real
    try { return new URL(written, LEAVE).href } catch { return written }
  })
  const marked = new WeakMap() // An event which started in a page → its frame
  for (const [name, axis] of [['clientX', 'x'], ['clientY', 'y'], ['x', 'x'], ['y', 'y'], ['pageX', 'x'], ['pageY', 'y']]) {
    wrapGet(MouseEvent, name, (event, real) => {
      const frame = marked.get(event)
      return frame ? frame.local(real - (name.startsWith('page') ? (axis === 'x' ? scrollX : scrollY) : 0), axis) + (name.startsWith('page') ? frame.scrolled(axis) : 0) : real
    })
    if (window.Touch && name.length > 1) wrapGet(Touch, name, (touch, real) => {
      const frame = frameOf(touch.target)
      return frame ? frame.local(real, axis) + (name.startsWith('page') ? frame.scrolled(axis) : 0) : real
    })
  }
  wrapCall(Element, 'scrollIntoView', own => function (...args) {
    const frame = frameOf(this)
    if (!frame) return own.apply(this, args)
    // Only the page scrolls, not the canvas it lies on. Scrolling smoothly has only begun by then, and this ends it.
    const around = []
    for (let node = frame.host; node; node = node.parentElement || node.getRootNode().host) around.push([node, node.scrollLeft, node.scrollTop])
    own.apply(this, args)
    for (const [node, left, top] of around) if (node.scrollHeight > node.clientHeight || node.scrollWidth > node.clientWidth) node.scrollTo({ left, top, behavior: 'instant' })
  })

  // What is on top of everything would be on top of the whole panel. In a page it stays in the page.
  const lift = (element, name) => {
    element.setAttribute(name, '')
    const back = element.ownerDocument.createElement('ds-backdrop')
    element.before(back)
    lifted.set(element, back)
  }
  const lifted = new WeakMap()
  const lower = (element, name) => { element.removeAttribute(name); lifted.get(element)?.remove(); lifted.delete(element) }
  wrapCall(window.HTMLDialogElement, 'showModal', own => function () {
    if (!frameOf(this)) return own.call(this)
    if (this.open) throw new DOMException('The dialog is open already.', 'InvalidStateError')
    lift(this, 'data-ds-modal')
    this.show()
    this.querySelector('[autofocus],button,input,select,textarea,a[href],[tabindex]')?.focus({ preventScroll: true })
  })
  wrapCall(window.HTMLDialogElement, 'close', own => function (...args) { lower(this, 'data-ds-modal'); return own.apply(this, args) })
  const popover = (element, open) => {
    const is = element.hasAttribute('data-ds-open')
    if (is === open) return is
    const states = { oldState: is ? 'open' : 'closed', newState: open ? 'open' : 'closed' }
    if (!element.dispatchEvent(Object.assign(new Event('beforetoggle', { cancelable: open }), states))) return is
    if (open) {
      if (element.getAttribute('popover') !== 'manual') frameOf(element).page.querySelectorAll('[popover][data-ds-open]:not([popover=manual])').forEach(other => { if (!other.contains(element)) popover(other, false) })
      lift(element, 'data-ds-open')
    } else lower(element, 'data-ds-open')
    element.dispatchEvent(Object.assign(new Event('toggle'), states))
    return open
  }
  wrapCall(HTMLElement, 'showPopover', own => function (...args) { return frameOf(this) ? void popover(this, true) : own.apply(this, args) })
  wrapCall(HTMLElement, 'hidePopover', own => function (...args) { return frameOf(this) ? void popover(this, false) : own.apply(this, args) })
  wrapCall(HTMLElement, 'togglePopover', own => function (force) {
    return frameOf(this) ? popover(this, typeof force === 'boolean' ? force : force?.force ?? !this.hasAttribute('data-ds-open')) : own.call(this, force)
  })

  // ── What happens in a page stays in the page ──

  const UI = ['pointerdown', 'pointerup', 'pointermove', 'pointerover', 'pointerout', 'pointercancel', 'mousedown', 'mouseup', 'mousemove', 'mouseover', 'mouseout', 'click', 'dblclick', 'auxclick', 'contextmenu',
    'wheel', 'touchstart', 'touchmove', 'touchend', 'touchcancel', 'keydown', 'keyup', 'keypress', 'beforeinput', 'input', 'change', 'copy', 'cut', 'paste', 'compositionstart', 'compositionupdate', 'compositionend',
    'dragstart', 'drag', 'dragend', 'dragenter', 'dragover', 'dragleave', 'drop', 'focusin', 'focusout', 'focus', 'blur', 'submit', 'reset', 'scroll', 'load', 'error', 'selectstart', 'toggle']
  const frameIn = event => event.composedPath().find(node => node.localName === TAG && node !== event.composedPath()[0])
  let within = null // The frame which has the focus.
  let pressed = null
  const enter = frame => {
    if (within === frame) return
    const before = within
    within = frame
    // The window around an iframe loses the focus. Menus close on that.
    if (frame && !before) window.dispatchEvent(new Event('blur'))
    else if (!frame) window.dispatchEvent(new Event('focus'))
  }
  for (const type of UI) nativeAdd.call(window, type, event => {
    if (event.target === window || event.target === document) return
    const frame = frameIn(event)?.frame || null
    if (frame) marked.set(event, frame)
    if (type === 'pointerdown') { pressed = frame; enter(frame); frame?.undo?.postMessage(type) }
    if (type === 'focusin') enter(frame)
    // Dragging out of an iframe, the iframe still hears of it.
    if (pressed && pressed !== frame && /^(?:pointer|mouse)(?:move|up)$/.test(type) && event.isTrusted) {
      const copy = new event.constructor(type, event)
      marked.set(copy, pressed)
      pressed.view?.dispatchEvent(copy)
    }
    if (/^(?:mouseup|pointercancel)$/.test(type)) pressed = null
  }, { capture: true, passive: true })
  /** Its listeners do not hear of what happens inside of a page. */
  function shield(target) {
    const wrapped = new WeakMap()
    const wrap = listener => {
      if (!listener || typeof listener !== 'function' && typeof listener !== 'object') return listener
      let own = wrapped.get(listener)
      if (!own) wrapped.set(listener, own = function (event) { if (!marked.has(event)) return typeof listener === 'function' ? listener.call(this, event) : listener.handleEvent(event) })
      return own
    }
    Object.defineProperty(target, 'addEventListener', { configurable: true, writable: true, value(type, listener, options) { return nativeAdd.call(this, type, UI.includes(type) ? wrap(listener) : listener, options) } })
    Object.defineProperty(target, 'removeEventListener', { configurable: true, writable: true, value(type, listener, options) { return nativeRemove.call(this, type, UI.includes(type) ? wrap(listener) : listener, options) } })
  }
  shield(window)
  shield(document)

  // A page with a mistake is a page with a mistake, not a broken canvas.
  const tell = (error, frame) => {
    console.error('[page]', error)
    const to = frame || within
    to?.view?.dispatchEvent(new ErrorEvent('error', { message: String(error?.message || error), error, cancelable: true }))
  }
  nativeAdd.call(window, 'error', event => {
    if (event.target !== window || !(event instanceof ErrorEvent)) return
    if (/^ResizeObserver loop/.test(event.message)) return
    event.stopImmediatePropagation()
    tell(event.error || event.message)
  }, true)
  nativeAdd.call(window, 'unhandledrejection', event => {
    event.stopImmediatePropagation()
    event.preventDefault()
    console.error('[page]', event.reason)
  }, true)

  // ── A page ──

  const SHELL = `ds-view,ds-scroll{all:initial}ds-view,ds-scroll>html{--ds-em:1em}html{display:block;position:relative;min-height:0}noscript,ds-page-data{display:none!important}
dialog[data-ds-modal]{position:fixed;inset:0;margin:auto;max-width:calc(100% - 38px);max-height:calc(100% - 38px);z-index:2147483600}ds-backdrop{display:block;position:fixed;inset:0;background:rgba(0,0,0,.1);z-index:2147483599}
[popover]{display:none}[popover][data-ds-open]{display:block;position:fixed;inset:0;margin:auto;width:fit-content;height:fit-content;z-index:2147483600}ds-backdrop:has(+[popover]){background:none;pointer-events:none}`
  const size = 'display:block!important;position:absolute!important;inset:0!important;margin:0!important;padding:0!important;border:0!important;'
  const isClass = value => /^class\b/.test(Function.prototype.toString.call(value)) || /^[A-Z]/.test(value.name) && !!value.prototype

  class Frame {
    constructor(host) {
      this.host = host
      this.dead = false
      this.timers = { timeout: new Set(), interval: new Set(), frame: new Set() }
      this.watchers = new Set()
      this.offs = []
      this.said = new WeakSet() // Its messages to the canvas. No browser vouches for them as for those of an iframe.
      this.names = {}
      this.handlers = []
      this.queries = new Set()
      this.root = host.shadow
      frames.set(this.root, this)
      this.view = document.createElement('ds-view')
      this.view.style.cssText = size + 'overflow:hidden!important;contain:strict!important;background:Canvas'
      this.scroller = document.createElement('ds-scroll')
      this.scroller.style.cssText = size + 'overflow:auto;scrollbar-width:none'
      this.view.append(this.scroller)
      this.outer = this.port()
      this.window = this.makeWindow()
      this.document = this.makeDocument()
    }

    /** The two windows see each other as something they can post to. */
    port() {
      const frame = this
      const deliver = (to, source, data, transfer) => {
        const list = Array.isArray(transfer) ? transfer : transfer?.transfer || []
        const copy = structuredClone({ data, list }, { transfer: list })
        setTimeout(() => {
          if (frame.dead) return
          if (source === outer && copy.data?.type === 'historyPort') { frame.undo = copy.list[0]; return }
          const event = new MessageEvent('message', { data: copy.data, origin: 'null', ports: copy.list.filter(item => item instanceof MessagePort) })
          Object.defineProperty(event, 'source', { value: source })
          if (source === frame.inner) frame.said.add(event)
          to().dispatchEvent(event)
        })
      }
      this.inner = { closed: false, focus() { frame.host.focus({ preventScroll: true }) }, blur() {}, postMessage(data, origin, transfer) { deliver(() => frame.view, outer, data, transfer ?? (typeof origin === 'object' ? origin : undefined)) } }
      const outer = { closed: false, focus() {}, blur() {}, postMessage(data, origin, transfer) { deliver(() => REAL.window, frame.inner, data, transfer ?? (typeof origin === 'object' ? origin : undefined)) } }
      outer.parent = outer.top = outer
      return outer
    }

    // Coordinates. The canvas draws the page scaled, and somewhere on it.
    place() {
      const own = rawRect.call(this.view)
      return { left: own.left, top: own.top, scale: own.width / (this.view.offsetWidth || 1) || 1 }
    }
    local(value, axis) { const at = this.place(); return (value - (axis === 'x' ? at.left : at.top)) / at.scale }
    outside(x, y) { const at = this.place(); return [x * at.scale + at.left, y * at.scale + at.top] }
    localRect(rect) { const at = this.place(); return new DOMRect((rect.x - at.left) / at.scale, (rect.y - at.top) / at.scale, rect.width / at.scale, rect.height / at.scale) }
    scrolled(axis) { return axis === 'x' ? this.scroller.scrollLeft : this.scroller.scrollTop }
    get width() { return this.view.clientWidth }
    get height() { return this.view.clientHeight }

    /** Listeners of the window sit on the outer box, those of the document on the inner one. */
    listen(node, type, listener, options) {
      const capture = typeof options === 'object' ? options?.capture : options
      const at = node === this.view && type === 'scroll' && !capture ? this.scroller : node
      nativeAdd.call(at, type, listener, options)
    }
    unlisten(node, type, listener, options) {
      nativeRemove.call(node, type, listener, options)
      if (type === 'scroll') nativeRemove.call(this.scroller, type, listener, options)
    }

    /** `window.onresize = …` */
    handler(node, store, key, value) {
      const type = key.slice(2)
      if (store[key]) this.unlisten(node, type, store[key].run)
      store[key] = typeof value === 'function' ? { value, run: event => { if (value.call(this.window, event) === false) event.preventDefault() } } : null
      if (store[key]) this.listen(node, type, store[key].run)
    }

    timer(kind, start, stop) {
      const running = this.timers[kind]
      return [(run, ...rest) => {
        if (this.dead || typeof run !== 'function') return 0
        const id = start((...args) => { if (kind !== 'interval') running.delete(id); if (!this.dead) try { run(...args) } catch (error) { tell(error, this) } }, ...rest)
        running.add(id)
        return id
      }, id => { running.delete(id); stop(id) }]
    }

    makeWindow() {
      const frame = this
      const bound = new Map()
      const on = {}
      const [setT, clearT] = this.timer('timeout', setTimeout.bind(window), clearTimeout.bind(window))
      const [setI, clearI] = this.timer('interval', setInterval.bind(window), clearInterval.bind(window))
      const [setF, clearF] = this.timer('frame', requestAnimationFrame.bind(window), cancelAnimationFrame.bind(window))
      const scrollTo = by => (a, b) => {
        const to = typeof a === 'object' && a ? a : { left: a, top: b }
        frame.scroller.scrollBy && (by ? frame.scroller.scrollBy(to) : frame.scroller.scrollTo(to))
      }
      const watcher = Class => class extends Class {
        constructor(run, options) { super(run, options?.root === frame.document ? { ...options, root: frame.scroller } : options); frame.watchers.add(this) }
        observe(node, options) { return super.observe(node === frame.document ? frame.scroller : node === frame.window ? frame.view : node, options) }
      }
      const navigation = new EventTarget()
      const history = {
        state: null, length: 1, scrollRestoration: 'auto',
        pushState(state) { this.state = state; this.length++ }, replaceState(state) { this.state = state }, back() {}, forward() {}, go() {},
      }
      const location = {
        origin: 'null', protocol: 'about:', host: '', hostname: '', port: '', pathname: 'srcdoc', search: '', ancestorOrigins: [],
        assign(to) { frame.go(to) }, replace(to) { frame.go(to) }, reload() { frame.host.reload() }, toString() { return this.href },
      }
      let hash = ''
      Object.defineProperties(location, {
        href: { enumerable: true, get: () => 'about:srcdoc' + hash, set: to => frame.go(to) },
        hash: { enumerable: true, get: () => hash, set: to => { const next = to && !String(to).startsWith('#') ? '#' + to : String(to || ''); if (next !== hash) { hash = next === '#' ? '' : next; frame.jump(hash); frame.view.dispatchEvent(new HashChangeEvent('hashchange')) } } },
      })
      const own = {
        parent: this.outer, top: this.outer, opener: null, frameElement: null, name: '', length: 0, closed: false, origin: 'null',
        location, history, navigation, History: class History { pushState() {} replaceState() {} },
        addEventListener: (type, listener, options) => frame.listen(frame.view, type, listener, options),
        removeEventListener: (type, listener, options) => frame.unlisten(frame.view, type, listener, options),
        dispatchEvent: event => frame.view.dispatchEvent(event),
        postMessage: (data, origin, transfer) => frame.inner.postMessage(data, origin, transfer),
        setTimeout: setT, clearTimeout: clearT, setInterval: setI, clearInterval: clearI, requestAnimationFrame: setF, cancelAnimationFrame: clearF,
        scrollTo: scrollTo(false), scroll: scrollTo(false), scrollBy: scrollTo(true),
        matchMedia: query => frame.matchMedia(query),
        // Undo and redo of the canvas, for a key the page had no use for. As installHistoryKeys of serve.js.
        __dshForwardHistoryKey(event) {
          const key = event.key.toLowerCase()
          if (!frame.undo || !event.isTrusted || event.isComposing || event.keyCode === 229 || event.altKey || !(event.metaKey || event.ctrlKey) || key !== 'z' && !(key === 'y' && event.ctrlKey)) return false
          if (event.composedPath().some(node => node.isContentEditable || node.matches?.('textarea,[role=textbox],input:not([type=range],[type=color],[type=button],[type=submit],[type=reset],[type=checkbox],[type=radio],[type=file],[type=image])'))) return false
          if (!event.repeat) frame.undo.postMessage(event.shiftKey || key === 'y')
          return true
        },
        getSelection: () => (frame.root.getSelection ? frame.root.getSelection() : REAL.window.getSelection()),
        Image: Object.assign(function Image(...size) { const image = new REAL.window.Image(...size); frame.catchPictures(image); return image }, { prototype: REAL.window.Image.prototype }),
        MutationObserver: watcher(MutationObserver), IntersectionObserver: watcher(IntersectionObserver), ResizeObserver: watcher(ResizeObserver),
        open: to => { if (to) frame.go(to, true); return null },
        close() {}, focus() {}, blur() {}, print() {}, stop() {}, moveTo() {}, resizeTo() {}, alert() {}, confirm: () => false, prompt: () => null, // Like in a sandboxed iframe.
        customElements: {
          get: name => customElements.get(name), whenDefined: name => customElements.whenDefined(name), upgrade: node => customElements.upgrade(node), getName: Class => customElements.getName?.(Class) ?? null,
          // Several screens can bring the same one. The first stays.
          define: (name, Class, options) => { if (!customElements.get(name)) customElements.define(name, Class, options) },
        },
        visualViewport: Object.defineProperties(new EventTarget(), {
          width: { get: () => frame.width }, height: { get: () => frame.height }, scale: { value: 1 }, offsetLeft: { value: 0 }, offsetTop: { value: 0 },
          pageLeft: { get: () => frame.scrolled('x') }, pageTop: { get: () => frame.scrolled('y') },
        }),
      }
      const live = {
        document: () => frame.document, innerWidth: () => frame.width, innerHeight: () => frame.height, outerWidth: () => frame.width, outerHeight: () => frame.height,
        scrollX: () => frame.scrolled('x'), pageXOffset: () => frame.scrolled('x'), scrollY: () => frame.scrolled('y'), pageYOffset: () => frame.scrolled('y'),
      }
      for (const name of Object.keys(live)) Object.defineProperty(own, name, { configurable: true, enumerable: true, get: live[name], set(value) { Object.defineProperty(own, name, { value, writable: true, configurable: true }) } })
      Object.defineProperty(own, 'location', { configurable: true, get: () => location, set: to => frame.go(to) })
      this.navigation = navigation
      const proxy = new Proxy(own, {
        get(target, key) {
          if (key === 'window' || key === 'self' || key === 'globalThis' || key === 'frames') return proxy
          if (typeof key === 'string' && /^on[a-z]+$/.test(key)) return on[key]?.value ?? null
          if (Object.hasOwn(target, key)) return target[key]
          if (typeof key === 'string' && Object.hasOwn(frame.names, key)) { try { return frame.names[key][0]() } catch { return undefined } }
          let value
          try { value = REAL.window[key] } catch { return undefined } // The storage of a sandbox. A page gets its own.
          if (typeof value !== 'function' || isClass(value)) return value
          if (!bound.has(key) || bound.get(key).from !== value) bound.set(key, Object.assign(value.bind(REAL.window), { from: value }))
          return bound.get(key)
        },
        set(target, key, value) {
          if (typeof key === 'string' && /^on[a-z]+$/.test(key)) frame.handler(frame.view, on, key, value)
          else if (Object.getOwnPropertyDescriptor(target, key)?.set) target[key] = value
          else Object.defineProperty(target, key, { value, writable: true, configurable: true, enumerable: true })
          return true
        },
        has: (target, key) => key in target || Object.hasOwn(frame.names, key) || key in REAL.window,
        deleteProperty: (target, key) => delete target[key],
      })
      return proxy
    }

    makeDocument() {
      const frame = this
      const { root } = this
      const on = {}
      const pick = selector => String(selector).replace(/:root(?![\w-])/g, 'html')
      const node = value => (value === frame.document ? frame.scroller : value)
      const inside = list => list.filter(element => element.getRootNode() === root && element !== frame.view && element !== frame.scroller)
      const at = (x, y) => inside(root.elementsFromPoint(...frame.outside(x, y)))
      const caret = (x, y) => {
        const [left, top] = frame.outside(x, y)
        return document.caretPositionFromPoint?.(left, top, { shadowRoots: [root, ...frame.nested()] }) || null
      }
      const own = {
        title: '', readyState: 'loading', cookie: '', referrer: '', currentScript: null, URL: 'about:srcdoc', documentURI: 'about:srcdoc', baseURI: LEAVE, domain: '',
        querySelector: selector => root.querySelector(pick(selector)), querySelectorAll: selector => root.querySelectorAll(pick(selector)),
        getElementById: id => root.getElementById(id),
        getElementsByName: name => root.querySelectorAll(`[name="${CSS.escape(name)}"]`),
        getElementsByClassName: name => frame.page.getElementsByClassName(name),
        getElementsByTagName: name => (/^html$/i.test(name) ? [frame.page] : frame.page.getElementsByTagName(name)),
        elementsFromPoint: at, elementFromPoint: (x, y) => at(x, y)[0] || null,
        caretPositionFromPoint: caret,
        caretRangeFromPoint(x, y) {
          const spot = caret(x, y)
          if (!spot?.offsetNode) return null
          const range = document.createRange()
          range.setStart(spot.offsetNode, Math.min(spot.offset, spot.offsetNode.length ?? spot.offsetNode.childNodes.length))
          range.collapse(true)
          return range
        },
        addEventListener: (type, listener, options) => frame.listen(frame.scroller, type, listener, options),
        removeEventListener: (type, listener, options) => frame.unlisten(frame.scroller, type, listener, options),
        dispatchEvent: event => frame.scroller.dispatchEvent(event),
        contains: other => other === frame.document || frame.page.contains(other),
        createTreeWalker: (from, ...rest) => document.createTreeWalker(node(from), ...rest),
        createNodeIterator: (from, ...rest) => document.createNodeIterator(node(from), ...rest),
        getSelection: () => frame.window.getSelection(), getAnimations: () => root.getAnimations(),
        hasFocus: () => within === frame && document.hasFocus(),
        createElement(...args) { const element = document.createElement(...args); frame.catchPictures(element); return element },
        write() {}, writeln() {}, open() {}, close() {},
        startViewTransition(run) { const done = Promise.resolve().then(typeof run === 'function' ? run : run?.update); return { ready: done, finished: done, updateCallbackDone: done, skipTransition() {} } },
      }
      const live = {
        defaultView: () => frame.window, location: () => frame.window.location, documentElement: () => frame.page, scrollingElement: () => frame.page,
        head: () => frame.page?.querySelector(':scope > head') || null, body: () => frame.page?.querySelector(':scope > body, :scope > frameset') || null,
        activeElement: () => root.activeElement || frame.document.body, styleSheets: () => root.styleSheets,
        images: () => root.querySelectorAll('img'), links: () => root.querySelectorAll('a[href],area[href]'), forms: () => root.querySelectorAll('form'), scripts: () => root.querySelectorAll('script'),
        firstElementChild: () => frame.page, childElementCount: () => 1, children: () => [frame.page], childNodes: () => [frame.page], parentNode: () => null, ownerDocument: () => null,
      }
      for (const [name, get] of Object.entries(live)) Object.defineProperty(own, name, { configurable: true, get, set: value => { if (name === 'location') frame.go(value) } })
      Object.defineProperty(own, 'adoptedStyleSheets', { configurable: true, get: () => [...root.adoptedStyleSheets], set: list => { root.adoptedStyleSheets = [...list] } })
      const bound = new Map()
      return new Proxy(own, {
        get(target, key) {
          if (typeof key === 'string' && /^on[a-z]+$/.test(key)) return on[key]?.value ?? null
          if (key in target && !(key in Object.prototype)) return target[key]
          const value = REAL.document[key]
          if (typeof value !== 'function') return value
          if (!bound.has(key)) bound.set(key, value.bind(REAL.document))
          return bound.get(key)
        },
        set(target, key, value) {
          if (typeof key === 'string' && /^on[a-z]+$/.test(key)) frame.handler(frame.scroller, on, key, value)
          else target[key] = value
          return true
        },
        has: (target, key) => key in target || key in REAL.document,
        getPrototypeOf: () => HTMLDocument.prototype,
      })
    }

    nested() { return [...this.root.querySelectorAll('*')].map(element => element.shadowRoot).filter(Boolean) }

    matchMedia(query) {
      const frame = this
      const list = new EventTarget()
      const read = () => REAL.window.matchMedia(sized(query, frame.width, frame.height))
      let was = read().matches
      const check = () => {
        const { matches } = read()
        if (matches === was) return
        was = matches
        const event = Object.assign(new Event('change'), { matches, media: query })
        list.dispatchEvent(event)
        list.onchange?.(event)
      }
      Object.defineProperties(list, { matches: { get: () => read().matches }, media: { value: String(query) }, onchange: { value: null, writable: true } })
      list.addListener = run => list.addEventListener('change', run)
      list.removeListener = run => list.removeEventListener('change', run)
      const real = REAL.window.matchMedia(String(query).replace(FEATURE, '(min-width:0px)'))
      real.addEventListener('change', check)
      this.offs.push(() => real.removeEventListener('change', check))
      this.queries.add(check)
      return list
    }

    // ── Styles ──
    restyle(style) {
      if (style.localName !== 'style' || style.namespaceURI !== 'http://www.w3.org/1999/xhtml' && !style.textContent) return
      const text = style.textContent
      if (style.dsText === text) return
      liftFonts(text)
      const next = adapt(text, this.rem)
      if (next !== text) style.textContent = next
      style.dsText = next
      this.media(style.sheet?.cssRules)
    }
    restyleInline(element) {
      const text = element.getAttribute('style')
      if (text && /\dv(?:w|h|i|b|min|max)\b|\d[sld]v[whib]/i.test(text) || this.rem && text && /\drem\b/i.test(text)) { const next = adapt(text, this.rem); if (next !== text) element.setAttribute('style', next) }
    }
    /** What a script writes as assets/a.png. */
    picture(url) {
      const text = String(url).trim()
      if (!text || /^[a-z][\w+.-]*:|^[\\/]{2}|^#/i.test(text)) return url
      try { const name = decodeURIComponent(new URL(text, LEAVE + this.key).pathname).slice(1); return pictures[name] || anyCase.get(name.toLowerCase()) || url } catch { return url }
    }
    /** The new value of an attribute. Where the picture comes from stays beside it for picker.js, which writes the same mark elsewhere. */
    pictureFor(element, name, value) {
      const was = String(value)
      const now = name === 'srcset' ? was.replace(/([^\s,]\S*?)(,?)(?=\s|$)/g, (all, url, comma) => (/^[\d.]+[wxh]$/.test(url) ? all : this.picture(url) + comma)) : this.picture(was)
      if (now !== was && name !== 'poster') setAttr.call(element, name === 'srcset' ? 'data-dsh-srcset' : 'data-dsh-src', was)
      return now
    }
    /** An address is replaced as it is set: the browser starts to load a picture before any observer runs. */
    catchPictures(element) {
      const names = PICTURED[element.localName]
      if (!this.pictured || !names || element.dsPictures) return
      const frame = this
      Object.defineProperty(element, 'dsPictures', { value: true })
      Object.defineProperty(element, 'setAttribute', { configurable: true, writable: true, value(name, value) { setAttr.call(this, name, names.includes(String(name).toLowerCase()) ? frame.pictureFor(this, String(name).toLowerCase(), value) : value) } })
      for (const name of names) {
        let from = element
        while (from && !Object.hasOwn(from, name)) from = Object.getPrototypeOf(from)
        const own = from && Object.getOwnPropertyDescriptor(from, name)
        if (own?.set) Object.defineProperty(element, name, { configurable: true, get() { return own.get.call(this) }, set(value) { own.set.call(this, frame.pictureFor(this, name, value)) } })
      }
    }
    repicture(element) {
      if (!this.pictured) return
      this.catchPictures(element)
      for (const name of PICTURED[element.localName] || []) {
        const was = element.getAttribute(name), now = was && this.pictureFor(element, name, was)
        if (now !== was) setAttr.call(element, name, now)
      }
      const style = element.getAttribute('style')
      if (!style || !/url\(/i.test(style)) return
      const next = style.replace(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^"')\s]+))\s*\)/gi, (all, a, b, c) => { const was = a ?? b ?? c, now = this.picture(was); return now === was ? all : `url("${now}")` })
      if (next !== style) element.setAttribute('style', next)
    }
    /** Queries about the size mean the size of the page, not that of the panel. */
    media(rules) {
      if (!rules) return
      const { width, height } = this
      const walk = list => {
        for (const rule of list) {
          if (rule.media) {
            const text = asked.get(rule.media) ?? mediaText.get.call(rule.media)
            const now = sized(text, width, height)
            if (now !== text || asked.has(rule.media)) { if (mediaText.get.call(rule.media) !== now) mediaText.set.call(rule.media, now); asked.set(rule.media, text) }
          }
          const inner = rule.cssRules || rule.styleSheet?.cssRules
          if (inner?.length && rule.type !== 1) walk(inner)
        }
      }
      walk(rules)
    }
    resize() {
      const { width, height, view } = this
      if (width === this.wasWidth && height === this.wasHeight) return
      const first = this.wasWidth === undefined
      this.wasWidth = width
      this.wasHeight = height
      const units = { vw: width, vh: height, vi: width, vb: height, vmin: Math.min(width, height), vmax: Math.max(width, height) }
      for (const [name, value] of Object.entries(units)) view.style.setProperty('--ds-' + name, value / 100 + 'px')
      for (const sheet of this.root.styleSheets) {
        const { media } = sheet
        const text = asked.get(media) ?? mediaText.get.call(media)
        const now = sized(text, width, height)
        if (now !== text || asked.has(media)) { mediaText.set.call(media, now); asked.set(media, text) }
        try { this.media(sheet.cssRules) } catch { /* Not ours to read. */ }
      }
      this.dress()
      if (first) return
      view.dispatchEvent(new UIEvent('resize'))
      this.window.visualViewport.dispatchEvent(new Event('resize'))
      for (const check of this.queries) check()
    }
    /**
     * `rem` is the letter size of the document around the panel. Where a page has another one, it becomes a
     * variable. Most pages have the usual one, and nothing in them changes.
     */
    rems() {
      const { page, view } = this
      const measure = element => parseFloat(getValue.call(getComputedStyle(element), '--ds-em'))
      const { style } = page
      if (this.pinned && style.getPropertyValue('font-size') === this.pinned.now && style.getPropertyPriority('font-size')) style.setProperty('font-size', this.pinned.was, this.pinned.priority)
      this.pinned = null
      // For the size of <html> itself it means the usual one.
      const usual = measure(view)
      view.style.setProperty('--ds-rem', usual + 'px')
      if (!this.rem) {
        if (measure(page) === usual && parseFloat(getComputedStyle(REAL.document.documentElement).fontSize) === usual) return
        this.rem = true
        for (const style of this.root.querySelectorAll('style:not([data-dsh-design])')) if (style.dsText) {
          const next = adapt(restore(style.dsText), true)
          if (next === style.dsText) continue
          style.textContent = style.dsText = next
          this.media(style.sheet?.cssRules)
        }
        for (const element of this.root.querySelectorAll('[style*=rem i]')) this.restyleInline(element)
      }
      const size = measure(page)
      view.style.setProperty('--ds-rem', size + 'px')
      if (Math.abs(measure(page) - size) < 0.01) return
      this.pinned = { was: style.getPropertyValue('font-size'), priority: style.getPropertyPriority('font-size') }
      style.setProperty('font-size', size + 'px', 'important')
      this.pinned.now = style.getPropertyValue('font-size')
    }
    /** The background and the overflow of <html> and <body> belong to the window. */
    dress() {
      const { page, view, scroller } = this
      const body = this.document.body
      if (!page || !body) return
      this.rems()
      if (this.hides) { page.style.removeProperty('overflow'); this.hides = false }
      const html = getComputedStyle(page), inner = getComputedStyle(body)
      const from = /^rgba\(0, 0, 0, 0\)$|^transparent$/.test(html.backgroundColor) && html.backgroundImage === 'none' ? inner : html
      const clear = /^rgba\(0, 0, 0, 0\)$|^transparent$/.test(from.backgroundColor)
      view.style.colorScheme = html.colorScheme
      view.style.background = ''
      view.style.backgroundColor = clear ? 'Canvas' : from.backgroundColor
      if (from.backgroundImage !== 'none') for (const name of ['backgroundImage', 'backgroundPosition', 'backgroundSize', 'backgroundRepeat']) view.style[name] = from[name]
      const x = html.overflowX, y = html.overflowY
      const over = x === 'visible' && y === 'visible' ? [inner.overflowX, inner.overflowY] : [x, y]
      scroller.style.overflowX = over[0] === 'visible' ? 'auto' : over[0]
      scroller.style.overflowY = over[1] === 'visible' ? 'auto' : over[1]
      scroller.style.scrollBehavior = html.scrollBehavior
      scroller.style.scrollSnapType = html.scrollSnapType
      scroller.style.scrollPadding = html.scrollPadding
      if (x !== 'visible' || y !== 'visible') { page.style.setProperty('overflow', 'visible', 'important'); this.hides = true }
    }

    // ── Links and handlers ──
    go(to, tab = false) {
      let url
      try { url = new URL(String(to), LEAVE) } catch { return }
      if (url.origin === new URL(LEAVE).origin && /^#/.test(String(to))) { this.window.location.hash = url.hash; return }
      const event = Object.assign(new Event('navigate', { cancelable: true }), { navigationType: 'push', destination: { url: url.href }, downloadRequest: null, hashChange: false, userInitiated: tab || performance.now() - (this.touched || -1e4) < 1000 })
      this.navigation.dispatchEvent(event)
    }
    jump(hash) {
      let id = String(hash || '').slice(1)
      try { id = decodeURIComponent(id) } catch { /* As it is. */ }
      const to = id && (this.root.getElementById(id) || this.root.querySelector(`[name="${CSS.escape(id)}"]`))
      if (to) to.scrollIntoView()
      else if (!id || id === 'top') this.scroller.scrollTo(0, 0)
    }
    follow(event) {
      if (event.type === 'keydown') {
        if (event.key !== 'Escape' || event.defaultPrevented) return
        const top = [...this.root.querySelectorAll('dialog[data-ds-modal],[popover][data-ds-open]:not([popover=manual])')].at(-1)
        if (top?.localName !== 'dialog') top?.hidePopover()
        else if (top.dispatchEvent(new Event('cancel', { cancelable: true }))) top.close()
        return
      }
      if (event.type === 'submit') {
        const form = event.target
        if (event.defaultPrevented || form.method === 'dialog') return
        event.preventDefault()
        if (form.getAttribute('action')) this.go(form.getAttribute('action'))
        return
      }
      const target = event.composedPath()[0]
      const button = target.closest?.('[popovertarget]')
      if (button && !event.defaultPrevented) {
        const to = this.root.getElementById(button.getAttribute('popovertarget'))
        event.preventDefault()
        if (to) popover(to, { show: true, hide: false }[button.getAttribute('popovertargetaction')] ?? !to.hasAttribute('data-ds-open'))
      } else this.root.querySelectorAll('[popover][data-ds-open]:not([popover=manual])').forEach(open => { if (!open.contains(target)) popover(open, false) })
      const link = target.closest?.('a[href],area[href]')
      if (!link) return
      const href = link.getAttribute('href')
      const stopped = event.defaultPrevented
      event.preventDefault() // The panel itself must never go anywhere.
      if (stopped || /^javascript:/i.test(href)) return
      this.go(href, link.target === '_blank')
    }
    /** <button onclick="open()">, taken out of the HTML by page-code.js. */
    wire(element) {
      for (const part of element.getAttribute('data-ds-on').split(' ')) {
        const [type, index] = part.split(':')
        const run = this.handlers[Number(index)]
        if (!run) continue
        const to = element.localName === 'body' && /^(?:load|resize|scroll|hashchange|popstate|message|storage|blur|focus|error|beforeunload|pagehide|pageshow)$/.test(type) ? this.view : element
        this.listen(to, type, event => { if (run.call(element, event) === false) event.preventDefault() })
      }
      element.removeAttribute('data-ds-on')
    }
    /** The same in HTML which a script writes. Only calls of the page's own functions, with plain arguments. */
    wireLate(element) {
      for (const { name, value } of [...element.attributes]) {
        if (!/^on[a-z]+$/.test(name) || element.dsWired?.[name] === value) continue
        element.dsWired = { ...element.dsWired, [name]: value }
        const steps = value.split(/;(?=(?:[^'"]*(?:'[^']*'|"[^"]*"))*[^'"]*$)/).map(step => /^\s*(return\s+)?([\w$]+(?:\.[\w$]+)*)\s*\(([\s\S]*)\)\s*$/.exec(step) || (step.trim() ? null : undefined)).filter(step => step !== undefined)
        if (steps.some(step => !step)) continue
        this.listen(element, name.slice(2), event => {
          if (element.getAttribute(name) !== value) return
          const read = path => path.split('.').reduce(([, at], key, i) => [at, i ? at?.[key] : key === 'this' ? element : key === 'event' ? event : this.window[key]], [])
          for (const [, , call, args] of steps) {
            const [owner, run] = read(call)
            const list = args.trim() ? args.split(/,(?=(?:[^'"]*(?:'[^']*'|"[^"]*"))*[^'"]*$)/).map(text => {
              const arg = text.trim()
              if (/^(['"])[\s\S]*\1$/.test(arg)) return arg.slice(1, -1).replace(/\\(['"\\])/g, '$1')
              try { return JSON.parse(arg) } catch { return read(arg)[1] }
            }) : []
            if (typeof run === 'function' && run.apply(owner, list) === false) event.preventDefault()
          }
        })
      }
    }

    adopt(node) {
      if (node.nodeType === 3) { if (node.parentNode?.localName === 'style') this.restyle(node.parentNode); return }
      if (node.nodeType !== 1) return
      const all = [node, ...node.querySelectorAll('*')]
      for (const element of all) {
        if (element.localName === 'style') this.restyle(element)
        if (element.hasAttribute('style')) this.restyleInline(element)
        this.repicture(element)
        if (this.handlers.length && element.hasAttribute('data-ds-on')) this.wire(element)
        for (const { name } of element.attributes) if (name.length > 2 && name.startsWith('on')) { this.wireLate(element); break }
      }
    }

    mount(html) {
      const parsed = new DOMParser().parseFromString(html, 'text/html')
      const boot = parsed.querySelector('script[type="ds/page"]'), seed = parsed.querySelector('script[type="ds/store"]')
      const info = boot ? JSON.parse(boot.textContent) : {}
      let data = {}
      try { data = JSON.parse(seed?.textContent.replace('/*ds-app-store*/', '') || '{}') } catch { /* An empty one. */ }
      this.key = String(info.store?.key || '').split('/').map(encodeURIComponent).join('/')
      this.pictured = Object.keys(pictures).length > 0
      boot?.remove()
      seed?.remove()
      const page = this.page = document.adoptNode(parsed.documentElement)
      this.document.title = page.querySelector('title')?.textContent || ''
      // <html> is the scroller of a page, and has nothing above it but the document.
      const scroller = this.scroller, frame = this
      Object.defineProperties(page, {
        parentElement: { get: () => null }, parentNode: { get: () => frame.document }, ownerDocument: { get: () => frame.document },
        scrollTop: { get: () => scroller.scrollTop, set: value => { scroller.scrollTop = value } }, scrollLeft: { get: () => scroller.scrollLeft, set: value => { scroller.scrollLeft = value } },
        scrollHeight: { get: () => scroller.scrollHeight }, scrollWidth: { get: () => scroller.scrollWidth }, clientHeight: { get: () => scroller.clientHeight }, clientWidth: { get: () => scroller.clientWidth },
        scrollTo: { value: this.window.scrollTo }, scroll: { value: this.window.scrollTo }, scrollBy: { value: this.window.scrollBy },
      })
      const shell = document.createElement('style')
      shell.setAttribute('data-dsh-design', '')
      shell.textContent = shell.dsText = SHELL
      this.root.replaceChildren(shell, this.view)
      this.adopt(page)
      scroller.append(page)
      for (const style of page.querySelectorAll('style')) this.media(style.sheet?.cssRules)
      const changed = list => {
        let outside = false
        for (const change of list) {
          outside ||= change.target === page || change.target === this.document.body || change.target.localName === 'style' || change.target.localName === 'head'
          if (change.type === 'attributes') {
            if (change.attributeName === 'style') this.restyleInline(change.target)
            if (change.attributeName !== 'class') this.repicture(change.target)
          }
          else if (change.type === 'characterData') this.adopt(change.target)
          else { change.addedNodes.forEach(node => this.adopt(node)); if (change.target.localName === 'style') this.restyle(change.target) }
        }
        if (!outside) return
        this.dress()
        watch.takeRecords()
      }
      const watch = new MutationObserver(changed)
      this.catchUp = () => { const list = watch.takeRecords(); if (list.length) changed(list) }
      watch.observe(scroller, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['style', 'class', ...(this.pictured ? ['src', 'srcset', 'poster', 'href', 'xlink:href'] : [])] })
      const sizes = new ResizeObserver(() => { if (!this.dead) this.resize() })
      sizes.observe(this.view)
      this.watchers.add(watch).add(sizes)
      this.resize()
      for (const type of ['click', 'auxclick', 'submit', 'keydown']) nativeAdd.call(this.root, type, event => this.follow(event))
      for (const type of ['pointerdown', 'keydown']) nativeAdd.call(this.view, type, () => { this.touched = performance.now() }, true)
      // Nothing gets out, except for the capturing phase, which shield() takes care of.
      for (const type of UI) nativeAdd.call(this.root, type, event => event.stopPropagation())
      const seen = () => this.scroller.dispatchEvent(new Event('visibilitychange', { bubbles: true }))
      nativeAdd.call(document, 'visibilitychange', seen)
      this.offs.push(() => nativeRemove.call(document, 'visibilitychange', seen))
      const media = page.querySelectorAll('img')
      const done = Promise.race([Promise.all([...media].map(image => image.complete || image.loading === 'lazy' ? null : new Promise(resolve => { image.onload = image.onerror = resolve }))), new Promise(resolve => setTimeout(resolve, 3000))])
      return Promise.all([this.run(info, data), done]).then(() => {
        if (this.dead) return
        this.document.readyState = 'complete'
        this.scroller.dispatchEvent(new Event('readystatechange'))
        this.view.dispatchEvent(new Event('load'))
        this.view.dispatchEvent(new Event('pageshow'))
        this.host.dispatchEvent(new Event('load'))
        this.remember(info)
      })
    }

    remember({ config }) {
      const key = this.host.getAttribute('data-place') || config?.href || config?.page
      if (!key) return
      const at = places.get(key)
      if (at && !this.scroller.scrollTop && !this.scroller.scrollLeft) this.scroller.scrollTo({ left: at[0], top: at[1], behavior: 'instant' })
      nativeAdd.call(this.scroller, 'scroll', () => places.set(key, [Math.round(this.scroller.scrollLeft), Math.round(this.scroller.scrollTop)]), { passive: true })
    }

    run(info, data) {
      const { window: win } = this
      // Mock data replaces window.fetch later on.
      const call = (code, extra) => { try { code(...scope.map(name => (name === 'fetch' ? (...args) => win.fetch(...args) : win[name])), extra) } catch (error) { tell(error, this) } }
      const late = []
      const help = {
        names: names => Object.assign(this.names, names),
        handlers: list => { this.handlers = list; this.page.parentNode && this.root.querySelectorAll('[data-ds-on]').forEach(element => this.wire(element)) },
        module: run => late.push(run),
        failed: error => tell(error, this),
      }
      if (info.config) win.__DSH_DESIGN__ = info.config
      if (info.store) call(store, { config: info.store, data })
      // The attributes wait until the functions they call are there.
      if (info.id && pages[info.id] && this.host.getAttribute('sandbox') !== '') { call(pages[info.id], help); this.catchUp() } // picker.js measures the page right after.
      if (info.config) call(picker, { names() {}, handlers() {}, module() {} })
      this.document.readyState = 'interactive'
      this.scroller.dispatchEvent(new Event('readystatechange'))
      return Promise.race([Promise.all(late.map(run => run().catch(error => tell(error, this)))), new Promise(resolve => setTimeout(resolve, 1000))]).then(() => {
        if (!this.dead) this.scroller.dispatchEvent(new Event('DOMContentLoaded', { bubbles: true }))
      })
    }

    destroy() {
      if (this.dead) return
      this.view.dispatchEvent(new Event('pagehide'))
      this.dead = true
      for (const id of this.timers.timeout) clearTimeout(id)
      for (const id of this.timers.interval) clearInterval(id)
      for (const id of this.timers.frame) cancelAnimationFrame(id)
      for (const watcher of this.watchers) watcher.disconnect()
      for (const off of this.offs) off()
      if (within === this) within = null
      if (pressed === this) pressed = null
      this.root.replaceChildren()
    }
  }

  customElements.define(TAG, class extends HTMLElement {
    static observedAttributes = ['srcdoc']
    constructor() { super(); this.shadow = this.attachShadow({ mode: 'open' }); this.frame = null }
    get contentWindow() { return this.frame?.inner || null }
    get contentDocument() { return null }
    said(event) { return !!this.frame?.said.has(event) }
    get srcdoc() { return this.getAttribute('srcdoc') || '' }
    set srcdoc(html) { this.setAttribute('srcdoc', html) }
    connectedCallback() { if (!this.hasAttribute('tabindex')) this.tabIndex = -1; this.reload() }
    disconnectedCallback() { this.frame?.destroy(); this.frame = null }
    attributeChangedCallback() { if (this.isConnected) this.reload() }
    reload() {
      this.frame?.destroy()
      this.frame = null
      if (!this.hasAttribute('srcdoc')) return
      this.frame = new Frame(this)
      this.frame.mount(this.srcdoc)
    }
  })

  return { shield, frameOf, adapt, restore, sized }
}
