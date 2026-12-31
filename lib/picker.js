/**
 * 注入到预览页面里的脚本（浏览器里跑，不是 Node）。
 *
 *   - 和右侧栏通信：只认外层 DSH 页面发来的消息（event.source === parent 且 origin 对得上）
 *   - 点选：鼠标移到哪高亮到哪，点一下选中元素；拖一下框出一块区域
 *   - 选中后把「位置、HTML、关键样式、组件源码位置（拿得到的话）」发回右侧栏，选中的地方留个虚线框
 *   - 改动高亮：刷新 / 热更新前后各记一份「指纹」，改了哪里就在哪里闪一下
 *   - 生成动画：模型刚做出来的一屏，元素从上到下依次浮现，一道扫描光带过去
 *   - 画布里缩小显示时，右侧栏告诉缩放比例，选取框、标签按比例放大，看得清
 *   - 设计变量：页面 :root 上的 CSS 变量（配色、字号、间距、圆角 …）连同出处报给右侧栏，显示成规范面板
 *   - 导出图片：把页面画成 PNG（样式逐个元素内联进 SVG foreignObject，图片、字体转成 data URL）交给右侧栏
 *   - 深色模式：页面带了深色样式就能一键切过去看
 *   - 本地文件预览：目录里有改动就通知右侧栏，右侧栏在后台载好新的一帧再换上来（不白屏）；
 *     单独在浏览器里打开时自己整页刷新。前后保住滚动位置
 *
 * 所有界面都画在一个 shadow root 里，不受页面样式影响，也不污染页面。
 */
(() => {
  if (window.__dshDesignPicker) return
  window.__dshDesignPicker = true

  let uiLang = /^zh\b/i.test(navigator.language) ? 'zh' : 'en'
  const cfg = window.__DSH_DESIGN__ || {}
  // 只和 DSH 说话：外层的源得是服务端给的那几个（桌面版 dsh-app://app、DSH 网页端）。
  // 别的网站把预览嵌进去：当没有外层（不发消息、也不听它的），页面照常显示
  const allowed = Array.isArray(cfg.parents) ? cfg.parents.filter((o) => typeof o === 'string' && o && o !== '*' && o !== 'null') : []
  const anc = location.ancestorOrigins && location.ancestorOrigins.length ? location.ancestorOrigins[0] : ''
  // 「源:*」= 这个地址的任意端口（DSH 声明的对外域名没写端口时）
  const fitsParent = (o) => o === anc || (o.endsWith(':*') && anc.startsWith(o.slice(0, -1)) && /^\d+$/.test(anc.slice(o.length - 1)))
  // 对话里的原生画布（MCP Apps）：外层自己也在沙盒里，没有对得上的源，只按来源窗口认、发给 *。
  // 这份页面只经画布自己的工具通道交出去、由它放进 srcdoc，不会被别的网站嵌
  const APP = cfg.app === true && window.parent !== window
  const parentOrigins = window.parent === window ? [] : APP ? ['*'] : anc ? (allowed.some(fitsParent) ? [anc] : []) : allowed.filter((o) => !o.endsWith(':*'))
  const parentWin = parentOrigins.length ? window.parent : null
  // 演示手机类设计时鼠标按住拖 = 手指划（见 makeTouchDrag）。最先建好：它吞「拖完松手那一下 click」的监听要排在本脚本别的 click 监听前面
  const touchDrag = makeTouchDrag(window, () => !picking && !textEdit && !styleOn)
  // 在右侧栏里不画滚动条（和手机上一样）：电脑设成「总是显示滚动条」时它占掉 15px，App 按 375 排版而不是 390，
  // 右侧栏的体检就和 check_design（无头浏览器不画滚动条）对不上
  if (parentWin) {
    const s = document.createElement('style')
    s.setAttribute('data-dsh-design', '')
    s.textContent = '*{scrollbar-width:none}*::-webkit-scrollbar{display:none}'
    ;(document.head || document.documentElement).appendChild(s)
  }
  // 别人做的设计（设计库来的、没改过）：服务端在脚本标签上标了 data-strict（远程看时在 cfg 里）。
  // 点站外链接不跳（页面本来就跑不了脚本、交不出表单，这里再挡住「点一下跳到别的网站」），告诉右侧栏拦下了
  const STRICT = !!cfg.strict || !!(document.currentScript && document.currentScript.getAttribute('data-strict') === '1')
  const SEED_KEY = '__dsh_design_seed__'
  // 远程看（右侧栏把这一屏打包放进沙盒 iframe 的 srcdoc，location 是 about:srcdoc）：这一屏原本的地址由右侧栏给
  const editSig = cfg.sig || document.currentScript?.getAttribute('data-edit-sig') || ''
  const HERE = cfg.remote && typeof cfg.href === 'string' ? cfg.href : ''
  const here = () => HERE || location.href
  const hereUrl = () => { try { return new URL(here()) } catch { return location } }
  /** 样式表从哪来：打包时内联成 <style data-href> 的，按原来的文件算 */
  const sheetHref = (sheet) => {
    if (sheet.href) return sheet.href
    const o = sheet.ownerNode
    const d = o && o.getAttribute ? o.getAttribute('data-href') : ''
    if (d && HERE) { try { return new URL(d, HERE).href } catch { /* 用这一页 */ } }
    return here()
  }

  function post(msg) {
    if (!parentWin) return
    // 指定收件的源：外层不是这个源就收不到（拿不到 ancestorOrigins 时每个认的源各发一次，只有对得上的那个收得到）
    for (const o of parentOrigins) {
      try { parentWin.postMessage({ dshDesign: 1, ...msg }, o) } catch { /* 外层不在了 */ }
    }
  }

  // 拖着文件进了这一页（页面铺满右侧栏时，外面的右侧栏收不到拖动）：告诉右侧栏亮出「松开打开 / 当参考图」的提示，
  // 松手也在这里接住、把文件转给右侧栏。提示只是一层画、不挡事件：页面自己的上传区照样收得到后面的拖动
  // 页面自己里面拖的（拖一下页面上的图、页面自己的拖放）不算：那不是要打开什么
  // 用 drag 不用 dragstart：页面取消了 dragstart（轮播图常这么做）就不会有 drag，也就不会有 dragend 来清掉标记
  let ownDrag = false
  let dropOwn = false
  addEventListener('drag', () => { ownDrag = true }, true)
  addEventListener('dragend', () => { ownDrag = false }, true)
  addEventListener('pointerup', () => { ownDrag = false }, true)
  const hasFiles = (dt) => !!dt && [...(dt.types || [])].includes('Files')
  // 页面自己接这次拖动：上传区在 dragover 上 preventDefault（或者拦住不让冒泡，见下面捕获阶段那个），或者落在 <input type=file> 上
  const pageTakes = (e) => e.defaultPrevented || (typeof e.composedPath === 'function' ? e.composedPath() : [e.target]).some((n) => n && n.tagName === 'INPUT' && String(n.type).toLowerCase() === 'file')
  let lastIn = 0
  let took = false // 刚才那下是页面自己接的：收起提示，松手也归页面
  const seen = new WeakSet() // 冒泡阶段见到过的 dragover（按事件记：页面忙时几个 dragover 会连着处理）
  const pageTook = () => {
    if (took) return
    took = true
    lastIn = 0
    post({ type: 'dragOut' })
  }
  // 只看 dragover：同一个元素上拖第二次时浏览器不一定再给 dragenter；dragenter 时也还不知道页面接不接
  // 挂在 window 冒泡阶段的最后，页面的处理先跑完；页面全局拦了 dragover 防误拖的就当页面接了（那种页面用「浏览…」或地址栏打开）
  const onOver = (e) => {
    seen.add(e)
    const dt = e.dataTransfer
    if (ownDrag || !hasFiles(dt)) return
    if (pageTakes(e)) return pageTook()
    took = false
    e.preventDefault() // 这里能松手：不然浏览器把文件当网页打开（或者根本不给 drop）
    dt.dropEffect = 'copy'
    const now = Date.now()
    if (now - lastIn < 200) return // 拖着时 dragover 一直来，隔一会儿报一次就够
    lastIn = now
    post({ type: 'dragIn', items: [...(dt.items || [])].slice(0, 20).map((x) => ({ kind: String(x.kind), type: String(x.type) })) })
  }
  const onDrop = (e) => {
    const dt = e.dataTransfer
    const own = dropOwn
    dropOwn = false
    if (own || !hasFiles(dt)) return
    if (took || pageTakes(e)) { took = false; return }
    e.preventDefault()
    const files = []
    for (const x of [...(dt.items || [])]) {
      if (x.kind !== 'file') continue
      // 文件夹只有 entry 分得出来，得在 drop 里同步取
      let entry
      try { entry = x.webkitGetAsEntry?.() } catch { /* regular file */ }
      const f = x.getAsFile()
      if (f || entry?.isDirectory) files.push({ f: f || new File([], entry.name), dir: !!entry?.isDirectory, entry })
    }
    // Desktop opens the original path. Read directory contents only if a web client requests them.
    for (const origin of parentOrigins) {
      const ports = []
      const payload = files.map(({ f, dir, entry }) => {
        if (!dir) return { f }
        const { port1, port2 } = new MessageChannel()
        port1.onmessage = async () => {
          try { port1.postMessage({ files: await window.__DSH_READ_FOLDER__(entry) }) }
          catch (err) { port1.postMessage({ error: String(err.message || err) }) }
          finally { port1.close() }
        }
        ports.push(port2)
        return { f, dir, port: port2 }
      })
      parentWin?.postMessage({ dshDesign: 1, type: 'dropIn', files: payload }, origin, ports)
    }
  }
  // 页面在 window 上挂的整页上传常常比这里晚注册（type=module 的脚本、框架挂载后）：每次事件在捕获阶段把上面两个摘下来重挂，
  // 排到 window 冒泡监听的最后，页面的处理（不管什么时候挂的）都先跑完，才看它接没接。
  // 重挂放在 document 的捕获阶段：window 捕获阶段的监听（页面的也算）都跑过了才轮到它
  const last = (type, fn) => { removeEventListener(type, fn); addEventListener(type, fn) }
  last('dragover', onOver)
  last('drop', onDrop)
  document.addEventListener('dragover', () => last('dragover', onOver), true)
  document.addEventListener('drop', () => last('drop', onDrop), true)
  addEventListener('dragover', (e) => {
    if (ownDrag || !hasFiles(e.dataTransfer)) return
    // 上传区拦住 dragover 不让冒泡（stopPropagation）时上面那个收不到：这一轮事件发完还没见到它，就是页面接了
    setTimeout(() => { if (!seen.has(e)) pageTook() }, 0)
  }, true)
  addEventListener('drop', () => {
    dropOwn = ownDrag
    ownDrag = false
  }, true)

  // ── 描述一个元素 ──────────────────────────────────────────────────────────

  const esc = (s) => (window.CSS && CSS.escape ? CSS.escape(s) : String(s).replace(/[^\w-]/g, '\\$&'))
  const GOOD_CLASS = /^[A-Za-z_][\w-]*$/
  // 状态类、哈希类（css-modules / styled-components 的随机后缀）不进选择器
  const NOISY_CLASS = /^(is-|has-)|(active|hover|focus|selected|open)$|^(css|sc|jsx|svelte|emotion)-[\w-]{4,}$|_[a-z0-9]{5,}$/i

  function nameOf(el) {
    let s = el.tagName.toLowerCase()
    if (el.id && GOOD_CLASS.test(el.id)) return s + '#' + el.id
    const cls = [...el.classList].filter((c) => GOOD_CLASS.test(c) && !NOISY_CLASS.test(c)).slice(0, 2)
    if (cls.length) s += '.' + cls.join('.')
    return s
  }

  /** 尽量短、又能唯一定位的 CSS 路径；最多往上 6 层 */
  function cssPath(el) {
    const parts = []
    for (let e = el; e && e.nodeType === 1 && e !== document.documentElement; e = e.parentElement) {
      if (e.id && GOOD_CLASS.test(e.id) && document.querySelectorAll('#' + esc(e.id)).length === 1) {
        parts.unshift('#' + esc(e.id))
        break
      }
      let s = e.tagName.toLowerCase()
      const cls = [...e.classList].filter((c) => GOOD_CLASS.test(c) && !NOISY_CLASS.test(c)).slice(0, 2)
      if (cls.length) s += '.' + cls.map(esc).join('.')
      const parent = e.parentElement
      if (parent) {
        const same = [...parent.children].filter((x) => x.tagName === e.tagName)
        if (same.length > 1) s += `:nth-of-type(${same.indexOf(e) + 1})`
      }
      parts.unshift(s)
      if (e.tagName === 'BODY' || parts.length >= 5) break
    }
    if (parts.length > 1 && parts[0] === 'body') parts.shift()
    return parts.join(' > ')
  }

  const clip = (s, n) => (s.length > n ? s.slice(0, n) + '…' : s)
  const textOf = (el) => clip((el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim(), 80)

  /** 元素的 HTML：太长就只留开头标签 + 子元素个数，长属性值（data URI、svg path）截断 */
  function htmlOf(el, max = 240) {
    const shallow = el.cloneNode(false)
    for (const a of [...shallow.attributes]) {
      if (a.value.length > 80) shallow.setAttribute(a.name, a.value.slice(0, 80) + '…')
    }
    const full = el.outerHTML.replace(/\s+/g, ' ')
    if (full.length <= max) return full
    const open = shallow.outerHTML.replace(/<\/[^>]+>$/, '').replace(/\s+/g, ' ')
    const kids = el.children.length
    const txt = textOf(el)
    const inner = kids ? ` …${kids} 个子元素… ` : clip(txt, 60)
    return open + inner + `</${el.tagName.toLowerCase()}>`
  }

  const NONE = new Set(['none', 'normal', 'auto', '0px', 'rgba(0, 0, 0, 0)', 'transparent', 'static'])

  /** 改样式时最常用到的几项，默认值不写 */
  function stylesOf(el) {
    const cs = getComputedStyle(el)
    const out = {}
    const pick = (k, label = k) => {
      const v = cs.getPropertyValue(k)
      if (v && !NONE.has(v)) out[label] = clip(v, 120)
    }
    pick('display')
    pick('color')
    pick('background-color')
    if (cs.backgroundImage !== 'none') out['background-image'] = clip(cs.backgroundImage, 120)
    pick('font-size')
    pick('font-weight')
    out['font-family'] = clip(cs.fontFamily.split(',')[0].replace(/["']/g, '').trim(), 40)
    pick('line-height')
    pick('padding')
    pick('margin')
    pick('border-radius')
    if (parseFloat(cs.borderTopWidth) > 0) out.border = `${cs.borderTopWidth} ${cs.borderTopStyle} ${cs.borderTopColor}`
    if (/flex|grid/.test(cs.display)) pick('gap')
    pick('box-shadow')
    pick('position')
    return out
  }

  /** React 19 开发版记录的是创建元素时的堆栈。取第一处业务源码文件（不带编译后行号，避免与源码行偏移），过滤打包产物。 */
  function reactStackFile(fiber) {
    try {
      const debug = fiber._debugStack
      const stack = typeof debug === 'string' ? debug : debug?.stack
      if (typeof stack !== 'string') return ''
      for (const raw of stack.split('\n')) {
        const frame = raw.trim()
        const v8 = /^at\s+/.test(frame)
        const body = v8 ? frame.replace(/^at\s+(?:async\s+)?/, '') : frame
        const named = v8 ? /^(.*?) \((.*)\)$/.exec(body) : /^([^@]*)@(.*)$/.exec(body)
        if (!v8 && !named) continue
        const fn = named?.[1] || ''
        if (/(?:^|[.\s])jsxDEV\w*\b|<anonymous>/.test(fn)) continue
        const loc = /^(.+?):([1-9]\d*):\d+$/.exec(named ? named[2] : body)
        if (!loc) continue
        let file = loc[1].split(/[?#]/, 1)[0]
        if (/^(?:https?|file):\/\//i.test(file)) {
          try {
            const url = new URL(file)
            file = decodeURIComponent(url.pathname)
            if (url.protocol === 'file:' && url.hostname) file = `//${url.hostname}${file}`
          } catch { continue }
          file = file.replace(/^\/@fs\/+/, '/').replace(/^\/([a-z]:[\\/])/i, '$1')
        } else {
          file = file.replace(/^webpack(?:-internal)?:\/\/[^/]*\/(?:\([^/]+\)\/)?/i, '')
        }
        if (!/^(?:[a-z]:[\\/])?[^:<>,]+\.(?:[cm]?[jt]sx?|vue|svelte|mdx)$/i.test(file)) continue
        if (/(?:^|[\\/])(?:node_modules|react-dom(?=[._\\/]|$)|react[\\/]jsx-dev-runtime|react_jsx-dev-runtime|_next)(?:[\\/._]|$)|^\/static\/js\/.+\.[cm]?js$/i.test(file)) continue
        if (/(?:\.chunk|(?:^|[\\/.-])bundle)\.[cm]?js$|^\/assets\/[^/]+-[A-Za-z0-9_-]{6,}\.[cm]?js$/i.test(file)) continue
        return file
      }
    } catch { /* 开发工具的堆栈属性也可能读不了 */ }
    return ''
  }

  function vueName(o) { return (o && (o.name || o.__name || o._componentTag || String(o.__file || '').split(/[\\/]/).pop().replace(/\.vue$/, ''))) || '' }
  /** 组件库自己的文件不算：node_modules 里的、Element Plus（只有光秃秃的 button.vue）、Element UI（packages/…，组件名 El 开头） */
  function vueOwn(o) { const f = String((o && o.__file) || ''); return !!f && /[\\/]/.test(f) && !/(?:^|[\\/])node_modules[\\/]/.test(f) && !(/^packages[\\/]/.test(f) && /^El[A-Z]/.test(vueName(o))) }

  /** Vue 2 / Vue 3：元素写在哪个组件的模板里（插槽里的算写它的那个组件）。点到组件库的零件时，组件名给零件的，文件给用它的业务文件 */
  function vueSource(el) {
    for (let e = el; e && e.nodeType === 1; e = e.parentElement) {
      let cur = null
      let next = null
      let opt = null
      const inst = (e.__vnode && e.__vnode.ctx) || e.__vueParentComponent
      if (inst && inst.type) {
        cur = inst
        opt = (x) => x.type
        next = (x) => (x.vnode && x.vnode.ctx) || x.parent
      } else if (e.__vue__ && e.__vue__.$options) {
        // Vue 2 只有组件的根元素上有实例：在它这次渲染的节点树里找到 el，节点的 context 就是写它的组件
        cur = e.__vue__
        const todo = [cur._vnode]
        for (let n = 0; todo.length && n < 20000; n++) {
          const v = todo.pop()
          if (!v) continue
          if (v.elm === el && v.context) { cur = v.context; break }
          if (v.elm && v.elm.contains && !v.elm.contains(el)) continue // 不在这一支里：几千行的表格也不用全走一遍
          if (Array.isArray(v.children)) for (const c of v.children) todo.push(c)
        }
        opt = (x) => x.$options
        next = (x) => (x.$vnode && x.$vnode.context) || x.$parent
      }
      if (!cur) continue
      const component = vueName(opt(cur))
      let any = ''
      for (let i = 0; cur && i < 60; i++, cur = next(cur)) {
        const o = opt(cur)
        if (vueOwn(o)) return { framework: 'Vue', component, file: o.__file }
        if (!any && o && o.__file) any = o.__file
      }
      return { framework: 'Vue', component, file: any }
    }
    return null
  }

  /** 组件和源码位置：React（开发版）、Vue、Svelte 能拿到就给 */
  function sourceOf(el) {
    try {
      const fiberKey = Object.keys(el).find((k) => k.startsWith('__reactFiber$'))
      if (fiberKey) {
        let f = el[fiberKey]
        let file = ''
        let comp = ''
        const fibers = []
        for (let i = 0; f && i < 40; i++, f = f.return) {
          fibers.push(f)
          if (!file && f._debugSource) file = `${f._debugSource.fileName}:${f._debugSource.lineNumber}`
          if (!comp && typeof f.type === 'function') comp = f.type.displayName || f.type.name || ''
          if (file && comp) break
        }
        if (!file) {
          try {
            const seen = new Set()
            for (const fiber of fibers) {
              for (let owner = fiber; owner && !seen.has(owner) && seen.size < 40; owner = owner._debugOwner) {
                seen.add(owner)
                file = reactStackFile(owner)
                if (file) break
              }
              if (file) break
            }
          } catch { /* 沿 _debugOwner 读不到时仍保留已拿到的组件名 */ }
        }
        if (comp || file) return { framework: 'React', component: comp, file }
      }
      const vue = vueSource(el)
      if (vue) return vue
      for (let e = el; e && e.nodeType === 1; e = e.parentElement) {
        const s = e.__svelte_meta
        if (s && s.loc) return { framework: 'Svelte', component: '', file: `${s.loc.file}:${s.loc.line}` }
      }
    } catch { /* 拿不到就算了 */ }
    return null
  }

  function rectOf(el) {
    const r = el.getBoundingClientRect()
    return { x: Math.round(r.left + scrollX), y: Math.round(r.top + scrollY), w: Math.round(r.width), h: Math.round(r.height) }
  }

  function describe(el) {
    return {
      name: nameOf(el),
      selector: cssPath(el),
      text: textOf(el),
      html: htmlOf(el),
      rect: rectOf(el),
      styles: stylesOf(el),
      source: sourceOf(el),
    }
  }

  /** 框选：挑出大部分落在框里的元素，只要最外层的，最多 10 个 */
  function elementsIn(box) {
    const picked = []
    const all = document.body ? document.body.getElementsByTagName('*') : []
    const limit = Math.min(all.length, 6000)
    for (let i = 0; i < limit; i++) {
      const el = all[i]
      if (el === host || picked.some((p) => p.contains(el))) continue
      const r = el.getBoundingClientRect()
      if (r.width < 2 || r.height < 2) continue
      const ix = Math.max(0, Math.min(r.right, box.right) - Math.max(r.left, box.left))
      const iy = Math.max(0, Math.min(r.bottom, box.bottom) - Math.max(r.top, box.top))
      if (ix * iy >= r.width * r.height * 0.8) {
        picked.push(el)
        if (picked.length >= 10) break
      }
    }
    if (!picked.length) {
      const c = under((box.left + box.right) / 2, (box.top + box.bottom) / 2)
      if (c) picked.push(c)
    }
    return picked
  }

  // ── 选取界面（shadow root 里） ─────────────────────────────────────────────

  let host = null
  let ui = null
  let picking = false

  const STYLE = `
:host{all:initial}
.layer{position:fixed;inset:0;z-index:2147483646;cursor:crosshair}
.box,.tag,.hint{z-index:2147483647}
.box{position:fixed;pointer-events:none;border:calc(1.5px * var(--k, 1)) solid #4d6bfe;background:rgba(77,107,254,.08);border-radius:3px;
  transition:left .08s ease,top .08s ease,width .08s ease,height .08s ease;display:none}
.box.region{border-style:dashed;transition:none}
.box.done{animation:pulse .9s ease-out 1}
@keyframes pulse{0%{box-shadow:0 0 0 0 rgba(77,107,254,.45)}100%{box-shadow:0 0 0 10px rgba(77,107,254,0)}}
.tag{position:fixed;pointer-events:none;display:none;padding:2px 7px;border-radius:5px;background:#4d6bfe;color:#fff;
  font:500 11px/16px -apple-system,system-ui,sans-serif;white-space:nowrap;max-width:60vw;overflow:hidden;text-overflow:ellipsis;
  transform:scale(var(--k, 1));transform-origin:0 100%}
.tag.below{transform-origin:0 0}
.tag i{font-style:normal;opacity:.75;margin-left:6px}
.hint{position:fixed;left:50%;top:10px;transform:translateX(-50%);pointer-events:none;padding:6px 12px;border-radius:999px;
  background:rgba(20,20,22,.86);color:#e8e8ea;font:12px/18px -apple-system,system-ui,sans-serif;white-space:nowrap;
  box-shadow:0 4px 16px rgba(0,0,0,.25);backdrop-filter:blur(8px)}
`

  // 画布里缩小显示时的放大倍数（1 / 缩放比例），选取框、标签、高亮都按它放大
  let K = 1
  function setK(k) {
    K = Math.max(1, Math.min(6, Number(k) || 1))
    if (host) host.style.setProperty('--k', K)
    if (fx) fx.host.style.setProperty('--k', K)
    if (editUi) editUi.host.style.setProperty('--k', K)
    placePin()
    if (anMarks.length) placeAnnots()
  }

  function mount(hint) {
    if (host) return
    host = document.createElement('dsh-design-picker')
    host.style.setProperty('--k', K)
    const root = host.attachShadow({ mode: 'closed' })
    root.innerHTML = `<style>${STYLE}</style><div class="layer"></div><div class="box"></div><div class="tag"></div><div class="hint">${uiLang === 'en' ? 'Click an element or drag a region. Esc cancels.' : '点选一个元素或拖出一块区域，Esc 取消'}</div>`
    ui = {
      layer: root.querySelector('.layer'),
      box: root.querySelector('.box'),
      tag: root.querySelector('.tag'),
      hint: root.querySelector('.hint'),
    }
    if (!hint) ui.hint.style.display = 'none'
    document.documentElement.appendChild(host)
    ui.layer.addEventListener('mousedown', onDown, true)
    ui.layer.addEventListener('mousemove', onMove, true)
    ui.layer.addEventListener('mouseup', onUp, true)
    ui.layer.addEventListener('mouseleave', () => hide(), true)
  }

  function unmount() {
    if (host) host.remove()
    host = null
    ui = null
  }

  /** 指针下面的页面元素（跳过我们自己的层） */
  function under(x, y) {
    const list = document.elementsFromPoint(x, y)
    for (const el of list) {
      if (el === host || el === document.documentElement) continue
      return el
    }
    return null
  }

  function place(r, cls) {
    ui.box.className = 'box' + (cls ? ' ' + cls : '')
    Object.assign(ui.box.style, { display: 'block', left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' })
  }

  function label(r, text, sub) {
    ui.tag.innerHTML = ''
    ui.tag.append(text)
    if (sub) {
      const i = document.createElement('i')
      i.textContent = sub
      ui.tag.append(i)
    }
    ui.tag.style.display = 'block'
    // 标签按左下角放大：盒子顶 = 框顶 - 22，看上去底边贴着框；上面放不下就放到框下面
    const fits = r.top - 2 - 20 * K > 4
    ui.tag.classList.toggle('below', !fits)
    ui.tag.style.left = Math.max(4, Math.min(r.left, innerWidth - 200 * K)) + 'px'
    ui.tag.style.top = (fits ? r.top - 22 : Math.min(innerHeight - 22 * K, r.bottom + 4)) + 'px'
  }

  function hide() {
    if (!ui) return
    ui.box.style.display = 'none'
    ui.tag.style.display = 'none'
  }

  let down = null
  let dragging = false

  function onDown(e) {
    if (e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    down = { x: e.clientX, y: e.clientY }
    dragging = false
  }

  function regionBox(e) {
    const left = Math.min(down.x, e.clientX)
    const top = Math.min(down.y, e.clientY)
    return { left, top, right: Math.max(down.x, e.clientX), bottom: Math.max(down.y, e.clientY), width: Math.abs(e.clientX - down.x), height: Math.abs(e.clientY - down.y) }
  }

  function onMove(e) {
    e.stopPropagation()
    if (down && !styleOn && (dragging || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6)) {
      dragging = true
      const b = regionBox(e)
      place(b, 'region')
      label(b, '区域', `${Math.round(b.width)}×${Math.round(b.height)}`)
      return
    }
    const el = under(e.clientX, e.clientY)
    if (!el) return hide()
    const r = el.getBoundingClientRect()
    place(r)
    label(r, nameOf(el), `${Math.round(r.width)}×${Math.round(r.height)}`)
  }

  function onUp(e) {
    if (!down) return
    e.preventDefault()
    e.stopPropagation()
    const wasDrag = dragging
    const b = wasDrag ? regionBox(e) : null
    down = null
    dragging = false
    if (styleOn) {
      // 调样式：选中它（留虚线框），接着还能点别的
      const el = under(e.clientX, e.clientY)
      if (!el || el === document.body) return
      rip(e.clientX, e.clientY)
      pickStyleEl(el)
      return
    }
    let payload
    let sel = null
    if (wasDrag && b.width > 6 && b.height > 6) {
      if (selectMode) clearSel(false) // 拖框：之前点住的元素不再算选中，区域直接进对话
      const els = elementsIn(b)
      payload = {
        kind: 'region',
        rect: { x: Math.round(b.left + scrollX), y: Math.round(b.top + scrollY), w: Math.round(b.width), h: Math.round(b.height) },
        elements: els.map((el) => ({ name: nameOf(el), selector: cssPath(el), text: textOf(el), source: sourceOf(el) })),
      }
      place(b, 'region done')
      pin({ left: b.left + scrollX, top: b.top + scrollY, width: b.width, height: b.height }, null, '区域')
    } else {
      const el = under(e.clientX, e.clientY)
      // 选择工具：点到空白（body、html）= 收起右侧栏的操作条、不再选中
      if (selectMode && (!el || el === document.body || el === document.documentElement)) { clearSel(true); return }
      if (!el) return
      payload = { kind: 'element', ...describe(el) }
      rip(e.clientX, e.clientY)
      place(el.getBoundingClientRect(), 'done')
      pin(null, el, nameOf(el))
      if (selectMode) {
        // 先选住，等右侧栏元素旁的操作条（改字、样式、问 AI）说做什么；记下能改的那段字，改字时不用再点一次
        selectedEl = el
        selNode = textIn(el, e.clientX, e.clientY)
        const b = selBox(el)
        sel = { box: b, text: !!selNode, comp: usesComps() }
        lastSelSig = `${b.left},${b.top},${b.width},${b.height}|${innerWidth}x${innerHeight}`
        watchSel(true)
      }
    }
    post({ type: 'picked', context:pickContext, ...(sel ? { sel } : {}), payload: { ...payload, sourceSig:editSig, href: here(), title: document.title, viewport: { w: innerWidth, h: innerHeight } } })
  }

  // ── 选择工具（选中暂停 + 指定动作）─────────────────────────────────────────
  //
  // 右侧栏发 pick 时带 select: true：点一个元素只选住它（留虚线框），把它在页面视口里的框报上去，
  // 右侧栏在元素旁边浮出操作条；用户点了哪个，右侧栏再发 selAct（text / style / ask / clear）。
  // 不带 select 的 pick、text、style 消息照旧（老的点选、改字、调样式一个都不变）

  // 60fps 上限（15ms 防 60Hz 屏抖动掉帧，300Hz 屏不按刷新率空跑布局测量）；页签隐藏时暂停，切回来有脏状态再补一帧（#42）
  const FRAME_MS = 15
  const frameCaps = []
  function frameCap(fn) {
    let raf = 0, last = -Infinity, dirty = false
    const step = (ts) => {
      raf = 0
      if (document.hidden) { dirty = true; return }
      const now = typeof ts === 'number' ? ts : performance.now()
      if (now - last < FRAME_MS) { raf = requestAnimationFrame(step); return }
      last = now
      dirty = false
      fn()
    }
    const run = () => {
      if (document.hidden) { dirty = true; return }
      if (!raf) raf = requestAnimationFrame(step)
    }
    run.resume = () => { if (dirty && !document.hidden) run() }
    run.cancel = () => { dirty = false; if (raf) { cancelAnimationFrame(raf); raf = 0 } }
    frameCaps.push(run)
    return run
  }
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) for (const cap of frameCaps) cap.resume()
  })

  let selectMode = false
  let selectedEl = null
  let selNode = null // 选中元素里拿来改字的那段文字节点（指针下面那段优先）
  let lastSelSig = ''
  let selRO = null
  let selMO = null
  const emitSelBox = frameCap(() => {
    if (!selectedEl || !selectedEl.isConnected) return
    const box = selBox(selectedEl)
    const vp = { w: innerWidth, h: innerHeight }
    const sig = `${box.left},${box.top},${box.width},${box.height}|${vp.w}x${vp.h}`
    if (sig === lastSelSig) return
    lastSelSig = sig
    post({ type: 'selBox', box, vp })
  })

  function selBox(el) {
    const r = el.getBoundingClientRect()
    const n = (v) => Math.round(v * 10) / 10
    return { left: n(r.left), top: n(r.top), width: n(r.width), height: n(r.height) }
  }

  /** 页面滚动、窗口变了、或页内布局变动：选中的元素挪了位置，告诉右侧栏把操作条跟过去（限 60fps，没变不发） */
  function onSelMove() { emitSelBox() }
  function watchSel(on) {
    for (const ev of ['scroll', 'resize']) {
      removeEventListener(ev, onSelMove, true)
      if (on) addEventListener(ev, onSelMove, { capture: true, passive: true })
    }
    if (selRO) { selRO.disconnect(); selRO = null }
    if (selMO) { selMO.disconnect(); selMO = null }
    if (!on) { emitSelBox.cancel(); lastSelSig = ''; return }
    if (typeof ResizeObserver === 'function') {
      selRO = new ResizeObserver(onSelMove)
      if (selectedEl) selRO.observe(selectedEl)
      if (document.body) selRO.observe(document.body)
      if (document.documentElement) selRO.observe(document.documentElement)
    }
    if (typeof MutationObserver === 'function' && document.body) {
      selMO = new MutationObserver((list) => {
        if (list.some((m) => m.target !== host && !(host && host.contains && host.contains(m.target)))) onSelMove()
      })
      selMO.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true })
    }
  }

  /** 不再选中；tell = 页面里收起的（Esc、点空白），告诉右侧栏把操作条也收了 */
  function clearSel(tell) {
    selectedEl = null
    selNode = null
    watchSel(false)
    unpin()
    hide()
    if (tell) post({ type: 'selNone', context: pickContext })
  }

  /** 选中元素里拿来改字的那段：指针 (x, y) 下面那段优先，没有就取它里面第一段看得见的字 */
  function textIn(el, x, y) {
    if (!el) return null
    if (x != null && y != null) {
      let node = null
      // 选取层盖在页面上面：量字的时候先让它不接指针，量完放回去
      if (ui) ui.layer.style.pointerEvents = 'none'
      try { node = textAt(x, y) } catch { node = null } finally { if (ui) ui.layer.style.pointerEvents = '' }
      if (node && el.contains(node)) return node
    }
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const p = n.parentElement
      if (!p || NO_TEXT.test(p.tagName) || !normWs(n.data) || !p.getClientRects().length) continue
      return n
    }
    return null
  }

  /** 调样式选中一个元素：留虚线框，把文件里的样子报给右侧栏（点选和操作条的「样式」共用） */
  function pickStyleEl(el) {
    styleSelect(el)
    const cel = usesComps() && el.closest ? el.closest('[data-dsh-c]') : null
    post({ type: 'stylePick', payload: { ...baseInfo(el), href: here(), ...(usesComps() ? { comp: cel ? String(cel.getAttribute('data-dsh-c') || '').slice(0, 64) || true : true } : {}) } })
  }

  /** 操作条上点了哪个：text = 对选住的那段字直接就地改；style = 选中它调样式；ask = 已加入对话；clear = 右侧栏收起了操作条 */
  function selAct(act) {
    if (act === 'clear') { clearSel(false); return }
    const el = selectedEl && selectedEl.isConnected ? selectedEl : null
    const node = selNode
    selectedEl = null
    selNode = null
    watchSel(false)
    if (!el || act === 'ask') return // 问 AI：虚线框留着，和点选加入对话之后一样
    if (act === 'text') {
      if (!textEdit) setTextEdit(true, false)
      unpin()
      const n = node && node.isConnected && el.contains(node) && normWs(node.data) ? node : textIn(el)
      if (n) beginEdit(n)
    } else if (act === 'style') {
      if (!styleOn) setStyleMode(true)
      pickStyleEl(el)
    }
  }

  function onKey(e) {
    if (picking && ['Enter',' '].includes(e.key)) return blockActivation(e)
    if (e.key === 'Escape' && picking && !e.isComposing && e.keyCode !== 229) {
      e.preventDefault()
      // #45：按一次 Esc 直接退出选择态（不再要求连按两次，且不阻断预览页内其他监听）
      stop(true)
    }
  }

  function blockActivation(e) {
    if (!picking) return
    e.preventDefault()
    e.stopImmediatePropagation()
  }
  let pickContext
  function start(hint = true, context, select = false) {
    pickContext = context
    selectMode = !!select
    if (picking) return
    picking = true
    if (!styleOn) unpin()
    mount(hint)
    addEventListener('keydown', onKey, true)
    for (const event of ['click','submit','auxclick']) addEventListener(event, blockActivation, true)
  }

  /** cancelled: 用户按了 Esc / 外面点了取消；false 时留一下选中框再收 */
  function stop(cancelled) {
    if (!picking) return
    picking = false
    down = null
    dragging = false
    // 选择工具收起：虚线框一起收。操作条上的「改字」「样式」紧跟在取消后面到，还要用选中的那个：稍后再放开，免得留着没用的引用
    if (selectMode) { watchSel(false); unpin() }
    removeEventListener('keydown', onKey, true)
    for (const event of ['click','submit','auxclick']) removeEventListener(event, blockActivation, true)
    if (cancelled) {
      if (selectMode) {
        const el = selectedEl
        lastSelSig = ''
        setTimeout(() => { if (!picking && selectedEl === el) { selectedEl = null; selNode = null } }, 1000)
      }
      unmount()
      post({ type: 'cancelled', style: styleOn }) // style：调样式里按了 Esc（右侧栏退出调样式）
      return
    }
    if (ui) {
      ui.layer.style.pointerEvents = 'none'
      ui.layer.style.cursor = 'auto'
      ui.hint.style.display = 'none'
      ui.tag.style.display = 'none'
    }
    const h = host
    setTimeout(() => { if (host === h) unmount() }, 900)
  }

  // ── 改动高亮 ──────────────────────────────────────────────────────────────
  //
  // 「指纹」= 每个元素的路径 → 它自己的哈希（标签、类名、自己的文字、几项算出来的样式）。
  // 新旧两份一比：哈希在旧的里面一个都找不到的元素就是改过的 / 新加的；只留最外层，最多 12 个。
  // 宽高不进指纹（一处改动会牵动一串祖先的尺寸）；状态类、inline style 也不进（轮播、动画会一直变）。

  const SIG_SKIP = new Set(['SCRIPT', 'STYLE', 'LINK', 'META', 'NOSCRIPT', 'TEMPLATE', 'BR', 'TITLE', 'HEAD', 'DSH-DESIGN-PICKER', 'DSH-DESIGN-FX', 'DSH-DESIGN-EDIT'])
  const SIG_PROPS = ['color', 'background-color', 'background-image', 'font-size', 'font-weight', 'font-style', 'font-family', 'text-align',
    'text-decoration-line', 'letter-spacing', 'border-radius', 'border-top-width', 'border-top-color', 'padding-top', 'padding-left',
    'margin-top', 'display', 'gap', 'box-shadow']
  const MAX_SIG = 2500

  function hashStr(s) {
    let h = 5381
    for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0
    return (h >>> 0).toString(36)
  }

  function ownText(el) {
    let s = ''
    for (const n of el.childNodes) if (n.nodeType === 3) s += n.nodeValue
    return s.replace(/\s+/g, ' ').trim().slice(0, 200)
  }

  function sigOf(el) {
    const cs = getComputedStyle(el)
    let s = el.tagName + '|' + [...el.classList].filter((c) => !NOISY_CLASS.test(c)).join('.') + '|' + ownText(el)
    const src = el.getAttribute('src')
    if (src) s += '|' + src.slice(0, 200)
    for (const k of SIG_PROPS) s += '|' + cs.getPropertyValue(k)
    return hashStr(s)
  }

  /** { map: 路径 → 哈希, els: 路径 → 元素 } */
  function snapshot() {
    const map = {}
    const els = {}
    let n = 0
    const walk = (el, path) => {
      const counts = {}
      for (const c of el.children) {
        if (n >= MAX_SIG) return
        if (SIG_SKIP.has(c.tagName)) continue
        const i = (counts[c.tagName] = (counts[c.tagName] || 0) + 1)
        const p = path + '/' + c.tagName + i
        map[p] = sigOf(c)
        els[p] = c
        n++
        if (c.tagName.toLowerCase() !== 'svg') walk(c, p)
      }
    }
    if (document.body) walk(document.body, '')
    return { map, els }
  }

  /** 和旧指纹比：{ count, whole, els }（whole = 整页都换了，不逐个闪） */
  function compare(oldMap, cur) {
    const seen = new Set(Object.values(oldMap))
    const changed = new Set()
    for (const [p, h] of Object.entries(cur.map)) if (oldMap[p] !== h && !seen.has(h)) changed.add(p)
    const total = Object.keys(cur.map).length
    const outer = []
    for (const p of changed) {
      let a = p
      let nested = false
      for (let i = a.lastIndexOf('/'); i > 0; i = a.lastIndexOf('/')) {
        a = a.slice(0, i)
        if (changed.has(a)) { nested = true; break }
      }
      if (!nested) outer.push(p)
    }
    const whole = changed.size > Math.max(30, total * 0.5)
    const els = whole ? [] : outer.map((p) => cur.els[p]).filter((el) => {
      const r = el.getBoundingClientRect()
      return r.width >= 2 && r.height >= 2
    }).slice(0, 12)
    return { count: outer.length, whole, els }
  }

  // 高亮和选中框画在另一个 shadow root 里，按页面坐标放（跟着页面滚）
  const FX_STYLE = `
:host{all:initial}
.hl{position:absolute;pointer-events:none;border-radius:6px;opacity:0;
  box-shadow:0 0 0 calc(2px * var(--k, 1)) #4d6bfe,0 0 calc(22px * var(--k, 1)) calc(4px * var(--k, 1)) rgba(77,107,254,.38);background:rgba(77,107,254,.07);
  animation:hl 2.6s cubic-bezier(.2,.7,.2,1) forwards}
.hl i{position:absolute;inset:0;border-radius:inherit;overflow:hidden}
.hl i::after{content:"";position:absolute;inset:0;transform:translateX(-110%);
  background:linear-gradient(100deg,transparent 25%,rgba(255,255,255,.65) 50%,transparent 75%);animation:sweep 1.1s .18s ease-out forwards}
.hl span,.pin span{position:absolute;left:-2px;top:-23px;padding:1px 8px;border-radius:5px;background:#4d6bfe;color:#fff;
  font:500 11px/19px -apple-system,BlinkMacSystemFont,"PingFang SC",system-ui,sans-serif;white-space:nowrap;
  box-shadow:0 4px 12px rgba(77,107,254,.35);transform:scale(var(--k, 1));transform-origin:0 100%}
.hl.below span,.pin.below span{top:auto;bottom:-23px;transform-origin:0 0}
@keyframes hl{0%{opacity:0;transform:scale(1.035)}9%{opacity:1;transform:scale(1)}78%{opacity:1}100%{opacity:0}}
@keyframes sweep{to{transform:translateX(110%)}}
.pin{position:absolute;pointer-events:none;border:calc(1.5px * var(--k, 1)) dashed #4d6bfe;border-radius:5px;background:rgba(77,107,254,.05);
  animation:pin-in .34s cubic-bezier(.3,1.4,.4,1)}
.rip{position:absolute;width:calc(36px * var(--k, 1));height:calc(36px * var(--k, 1));margin:calc(-18px * var(--k, 1)) 0 0 calc(-18px * var(--k, 1));border-radius:50%;
  box-shadow:0 0 0 calc(2px * var(--k, 1)) #4d6bfe;opacity:0;pointer-events:none;animation:rip .5s cubic-bezier(.2,.8,.2,1)}
@keyframes rip{from{opacity:.75;transform:scale(.3)}to{opacity:0;transform:scale(1.5)}}
.pin span{opacity:.92}
@keyframes pin-in{from{opacity:0;transform:scale(1.12)}}
.ck{position:absolute;pointer-events:none;border:calc(2px * var(--k, 1)) solid #f59e0b;border-radius:4px;background:rgba(245,158,11,.08)}
.ck.hi{border-color:#e5484d;background:rgba(229,72,77,.08)}
.ck>i{position:absolute;left:calc(-9px * var(--k, 1));top:calc(-9px * var(--k, 1));display:flex;gap:3px;transform:scale(var(--k, 1));transform-origin:0 0} /* 同一个元素有几条问题：序号并排，不叠在一起 */
.ck b{display:block;min-width:18px;height:18px;padding:0 4px;box-sizing:border-box;border-radius:9px;
  background:#f59e0b;color:#fff;font:700 11px/18px -apple-system,BlinkMacSystemFont,system-ui,sans-serif;text-align:center;box-shadow:0 2px 6px rgba(0,0,0,.25)}
.ck b.hi{background:#e5484d}
.ck.on{animation:ck-on 1.2s ease-out}
.ck.on b{animation:ck-pop .7s cubic-bezier(.2,.8,.2,1)}
@keyframes ck-pop{25%,75%{scale:1.3}50%{scale:1}}
.an{position:absolute;pointer-events:none;border-radius:4px}
.an.sel{outline:calc(2px * var(--k, 1)) solid #4d6bfe;outline-offset:calc(1px * var(--k, 1));background:rgba(77,107,254,.07)}
.an b{position:absolute;left:calc((var(--i, 0) * 21px - 9px) * var(--k, 1));top:calc(-9px * var(--k, 1));min-width:18px;height:18px;padding:0 4px;box-sizing:border-box;border-radius:9px;
  border:1.5px solid #4d6bfe;background:#fff;color:#4d6bfe;font:700 11px/15px -apple-system,BlinkMacSystemFont,system-ui,sans-serif;text-align:center;
  transform:scale(var(--k, 1));transform-origin:0 0;box-shadow:0 2px 6px rgba(0,0,0,.25);pointer-events:auto;cursor:pointer}
.an.sel b{background:#4d6bfe;color:#fff}
.an.kind-fix b{border-color:#2f70c9;background:#e5f0ff;color:#245c9e}
.an.kind-fix.sel b{background:#2f70c9;color:#fff}
.an.fl{animation:an-fl 1.2s ease-out}
@keyframes an-fl{0%,40%{box-shadow:0 0 0 calc(6px * var(--k, 1)) rgba(77,107,254,.35)}100%{box-shadow:0 0 0 0 rgba(77,107,254,0)}}
.cut{position:absolute;pointer-events:none;border:calc(2px * var(--k, 1)) solid #e5484d;border-radius:4px;box-shadow:0 0 0 1px rgba(255,255,255,.85)}
.cut.alt{border-color:#f59e0b;border-style:dashed}
.cut b{position:absolute;left:calc(-2px * var(--k, 1));bottom:100%;margin-bottom:calc(3px * var(--k, 1));padding:0 6px;border-radius:4px;background:#e5484d;color:#fff;
  font:600 12px/18px -apple-system,BlinkMacSystemFont,system-ui,sans-serif;white-space:nowrap;transform:scale(var(--k, 1));transform-origin:0 100%}
.cut.low b{bottom:auto;top:100%;margin:calc(3px * var(--k, 1)) 0 0;transform-origin:0 0}
@keyframes ck-on{0%,40%{box-shadow:0 0 0 calc(6px * var(--k, 1)) rgba(229,72,77,.35)}100%{box-shadow:0 0 0 0 rgba(229,72,77,0)}}
@media (prefers-reduced-motion:reduce){.pin,.ck.on b{animation:none}.rip{display:none}}
.scan{position:fixed;left:0;right:0;top:0;height:38vh;pointer-events:none;opacity:0;
  background:linear-gradient(180deg,rgba(77,107,254,0),rgba(77,107,254,.06) 55%,rgba(124,140,255,.22) 92%,rgba(77,107,254,0));
  animation:scan var(--dur, 1.2s) cubic-bezier(.45,0,.25,1) forwards}
.scan::after{content:"";position:absolute;left:0;right:0;bottom:8%;height:2px;
  background:linear-gradient(90deg,transparent,#8ea2ff 20%,#c4b5fd 50%,#5eead4 80%,transparent);box-shadow:0 0 14px 3px rgba(124,140,255,.55)}
@keyframes scan{0%{opacity:0;transform:translateY(-38vh)}12%{opacity:1}82%{opacity:1}100%{opacity:0;transform:translateY(100vh)}}
/* 生成动画：带名字的鼠标把版面框出来，再由上往下显出整屏 */
.bmask{position:fixed;inset:0;background:var(--bg,#fff);clip-path:inset(0 0 0 0)}
.bmask.go{transition:clip-path var(--dur,900ms) cubic-bezier(.55,.05,.25,1);clip-path:inset(100% 0 0 0)}
.bbox{position:fixed;box-sizing:border-box;width:0;height:0;border:calc(1.5px * var(--k, 1)) dashed var(--c);border-radius:calc(8px * var(--k, 1));
  background:color-mix(in srgb,var(--c) 6%,transparent);overflow:hidden;
  transition:width var(--d,340ms) cubic-bezier(.3,.7,.2,1),height var(--d,340ms) cubic-bezier(.3,.7,.2,1),opacity .3s ease,background .3s ease,border-color .3s ease}
.bbox::after{content:"";position:absolute;inset:0;transform:translateX(-100%);opacity:0;background:linear-gradient(90deg,transparent,color-mix(in srgb,var(--c) 22%,transparent),transparent)}
.bbox.fill{border-style:solid;border-color:color-mix(in srgb,var(--c) 42%,transparent);background:color-mix(in srgb,var(--c) 9%,transparent)}
.bbox.fill::after{opacity:1;animation:bshine 1.2s ease-in-out infinite}
.bbox b{position:absolute;left:calc(7px * var(--k, 1));top:calc(5px * var(--k, 1));opacity:0;transition:opacity .25s ease;
  font:600 calc(10.5px * var(--k, 1))/1.45 -apple-system,BlinkMacSystemFont,"PingFang SC","Segoe UI","Microsoft YaHei",sans-serif;letter-spacing:.02em;color:var(--c);white-space:nowrap}
.bbox.fill b{opacity:1}
.bcur.flip span{left:auto;right:calc(100% - 4px * var(--k, 1));border-radius:calc(8px * var(--k, 1)) calc(4px * var(--k, 1)) calc(8px * var(--k, 1)) calc(8px * var(--k, 1))}
.bcur.up span{top:auto;bottom:calc(100% - 2px * var(--k, 1))}
@keyframes bshine{to{transform:translateX(100%)}}
.bcur{position:fixed;left:0;top:0;z-index:2;opacity:0;will-change:transform;transition:opacity .25s ease}
.bcur.on{opacity:1}
.bcur svg{display:block;width:calc(17px * var(--k, 1));height:calc(21px * var(--k, 1));overflow:visible;filter:drop-shadow(0 1px 2px rgba(0,0,0,.28))}
.bcur span{position:absolute;left:calc(13px * var(--k, 1));top:calc(17px * var(--k, 1));padding:calc(2px * var(--k, 1)) calc(7px * var(--k, 1));
  border-radius:calc(4px * var(--k, 1)) calc(8px * var(--k, 1)) calc(8px * var(--k, 1)) calc(8px * var(--k, 1));background:var(--c);color:#fff;
  font:600 calc(11px * var(--k, 1))/1.35 -apple-system,BlinkMacSystemFont,"PingFang SC","Segoe UI","Microsoft YaHei",sans-serif;white-space:nowrap;box-shadow:0 2px 6px rgba(0,0,0,.18)}
`
  let fx = null

  function fxRoot() {
    if (fx && fx.host.isConnected) return fx
    const h = document.createElement('dsh-design-fx')
    h.style.cssText = 'position:absolute;left:0;top:0;width:0;height:0;z-index:2147483645;pointer-events:none'
    h.style.setProperty('--k', K)
    const root = h.attachShadow({ mode: 'closed' })
    root.innerHTML = `<style>${FX_STYLE}</style>`
    document.documentElement.appendChild(h)
    fx = { host: h, root }
    return fx
  }

  const PX = /^\d+(\.\d+)?px$/
  function frame(node, r, pad, radius) {
    Object.assign(node.style, {
      left: r.left - pad + 'px',
      top: r.top - pad + 'px',
      width: r.width + pad * 2 + 'px',
      height: r.height + pad * 2 + 'px',
    })
    if (radius && PX.test(radius) && radius !== '0px') node.style.borderRadius = `${parseFloat(radius) + pad}px`
    if (r.top < 28 * K) node.classList.add('below')
  }

  const docRect = (el) => {
    const r = el.getBoundingClientRect()
    return { left: r.left + scrollX, top: r.top + scrollY, width: r.width, height: r.height }
  }

  /** 点选落点一圈水波（选择、调样式点元素时） */
  function rip(x, y) {
    try { if (matchMedia('(prefers-reduced-motion: reduce)').matches) return } catch { /* 照常放 */ }
    const { root } = fxRoot()
    const r = document.createElement('i')
    r.className = 'rip'
    r.style.left = x + scrollX + 'px'
    r.style.top = y + scrollY + 'px'
    root.append(r)
    setTimeout(() => r.remove(), 600)
  }

  function flash(els) {
    const { root } = fxRoot()
    els.forEach((el, i) => {
      const b = document.createElement('div')
      b.className = 'hl'
      b.append(document.createElement('i'))
      frame(b, docRect(el), 3, getComputedStyle(el).borderTopLeftRadius)
      b.style.animationDelay = i * 80 + 'ms'
      if (i === 0) {
        const t = document.createElement('span')
        t.textContent = uiLang === 'en' ? `Updated ${els.length} ${els.length === 1 ? 'item' : 'items'}` : `已更新 ${els.length} 处`
        b.append(t)
      }
      root.append(b)
      setTimeout(() => b.remove(), 2800 + i * 80)
    })
  }

  const inView = (el) => {
    const r = el.getBoundingClientRect()
    return r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth
  }

  // 为了闪改动自动滚走之前的位置（页面和外面几层滚动区）。闪完滚回去，不然预览一直停在那儿，「一屏」类导出截的就是被滚走的画面。
  // 用户自己动了页面就作废：滚到哪算哪
  let scrollHome = null
  let scrollHomeTimer = 0
  const FLASH_MS = 420 + 2900
  const RETURN_MS = 1000 // 平滑滚回去最多要这么久；这段时间里截图、测量还能立刻跳回原位
  const dropScrollHome = () => { clearTimeout(scrollHomeTimer); scrollHome = null }
  for (const ev of ['wheel', 'touchmove', 'pointerdown']) addEventListener(ev, () => { if (scrollHome) dropScrollHome() }, { capture: true, passive: true })
  addEventListener('keydown', (e) => { if (scrollHome && /^(Arrow|Page|Home$|End$| $|Tab$)/.test(e.key)) dropScrollHome() }, true)
  const scrollersOf = (el) => {
    const out = []
    for (let a = el.parentElement; a && a !== document.documentElement; a = a.parentElement) {
      if (a !== document.scrollingElement && (a.scrollHeight > a.clientHeight + 1 || a.scrollWidth > a.clientWidth + 1)) out.push({ el: a, x: a.scrollLeft, y: a.scrollTop })
    }
    return out
  }
  /** 滚回自动滚走之前的位置（导出前不等动画） */
  function goScrollHome(behavior) {
    const h = scrollHome
    if (!h) return
    clearTimeout(scrollHomeTimer)
    if (behavior === 'smooth') scrollHomeTimer = setTimeout(dropScrollHome, RETURN_MS)
    else scrollHome = null
    try { scrollTo({ left: h.x, top: h.y, behavior }) } catch { scrollTo(h.x, h.y) }
    for (const s of h.inner) { try { s.el.scrollTo({ left: s.x, top: s.y, behavior }) } catch { /* 元素没了 */ } }
  }

  /** 用户要在现在这个位置上操作（画笔标注）：别滚回去，正在滚回去也停下 */
  function holdScroll() {
    const h = scrollHome
    if (!h) return
    dropScrollHome()
    try { scrollTo({ left: scrollX, top: scrollY, behavior: 'instant' }) } catch { /* 停不住就算了 */ }
    for (const s of h.inner) { try { s.el.scrollTo({ left: s.el.scrollLeft, top: s.el.scrollTop, behavior: 'instant' }) } catch { /* 元素没了 */ } }
  }

  /** 闪一下；改的地方都不在屏幕里就先滚过去，闪完滚回来。窗口在后台时没人看，不滚 */
  function play(els) {
    if (!els.length) return
    if (els.some(inView) || document.hidden) return flash(els)
    const inner = scrollersOf(els[0])
    if (!scrollHome) scrollHome = { x: scrollX, y: scrollY, inner }
    else for (const s of inner) if (!scrollHome.inner.some((o) => o.el === s.el)) scrollHome.inner.push(s)
    try { els[0].scrollIntoView({ behavior: 'smooth', block: 'center' }) } catch { els[0].scrollIntoView() }
    setTimeout(() => flash(els), 420)
    clearTimeout(scrollHomeTimer)
    scrollHomeTimer = setTimeout(() => goScrollHome('smooth'), FLASH_MS)
  }

  // ── 生成动画：元素按从上到下的顺序浮现，扫描光带一起往下走 ─────────────────
  //
  // 只动屏幕里（和下面一点）的元素；「原子」（没有子元素 / 有自己的文字 / 图片按钮这类）上浮 + 去模糊，
  // 有底色边框的容器（卡片）先淡入。用 Web Animations 的 fill: backwards，播完不留任何痕迹。

  const ATOMS = new Set(['IMG', 'SVG', 'VIDEO', 'CANVAS', 'BUTTON', 'INPUT', 'SELECT', 'TEXTAREA', 'HR', 'PICTURE', 'IFRAME'])
  const MAX_BUILD = 160

  function buildIn() {
    if (!document.body || typeof document.body.animate !== 'function') return
    const vh = innerHeight
    const vw = innerWidth
    const items = []
    const walk = (el) => {
      for (const c of el.children) {
        if (items.length >= MAX_BUILD) return
        if (SIG_SKIP.has(c.tagName)) continue
        const r = c.getBoundingClientRect()
        if (r.width < 1 || r.height < 1) { walk(c); continue }
        if (r.bottom < 0 || r.top > vh * 1.4) continue
        const cs = getComputedStyle(c)
        if (cs.visibility === 'hidden' || cs.opacity === '0') continue
        const atom = ATOMS.has(c.tagName.toUpperCase()) || !c.children.length || ownText(c)
        if (atom) { items.push({ el: c, r, atom: true }); continue }
        const surface = r.width < vw * 0.96 && (cs.backgroundColor !== 'rgba(0, 0, 0, 0)' || cs.backgroundImage !== 'none' ||
          parseFloat(cs.borderTopWidth) > 0 || cs.boxShadow !== 'none')
        if (surface) items.push({ el: c, r, atom: false })
        walk(c)
      }
    }
    walk(document.body)
    if (!items.length) return
    const span = Math.max(vh, 1)
    const DUR = 1300
    const ease = 'cubic-bezier(.2,.8,.2,1)'
    for (const it of items) {
      const y = Math.min(1.4, Math.max(0, it.r.top / span))
      const delay = Math.round((y / 1.4) * DUR * 0.78 + (Math.max(0, it.r.left) / vw) * 90)
      try {
        if (it.atom) {
          it.el.animate([{ opacity: 0, translate: '0 12px', filter: 'blur(6px)' }, { opacity: 1, translate: '0 0', filter: 'blur(0)' }],
            { duration: 620, delay: delay + 70, easing: ease, fill: 'backwards' })
        } else {
          it.el.animate([{ opacity: 0, scale: '0.97' }, { opacity: 1, scale: '1' }], { duration: 560, delay, easing: ease, fill: 'backwards' })
        }
      } catch { /* 个别元素动不了就跳过 */ }
    }
    const { root } = fxRoot()
    const scan = document.createElement('div')
    scan.className = 'scan'
    scan.style.setProperty('--dur', DUR + 260 + 'ms')
    root.append(scan)
    setTimeout(() => scan.remove(), DUR + 400)
    setTimeout(() => { if (linkSig) resendLinks() }, DUR + 800) // 动画时按钮挪了一点，播完按最终位置补报
  }

  // ── 生成动画 2：几只带名字的鼠标（排版 / 配色 / 文案）轮流把版面框出来，框里闪骨架，再由上往下显出整屏 ──
  //
  // 框的是页面里几大块的真实位置（这屏已经写好了，先量），所以动画和最后的画面对得上。
  // 系统开了「减少动态效果」就直接显示；点一下、滚一下、按个键就跳过。播完不留任何东西。

  const BUILD_TX = {
    zh: { cur: ['排版', '配色', '文案'], top: '顶栏', bottom: '底栏', side: '侧栏', img: '图片', title: '标题', list: '列表', form: '表单', card: '卡片', block: '内容' },
    en: { cur: ['Layout', 'Color', 'Copy'], top: 'Header', bottom: 'Footer', side: 'Sidebar', img: 'Image', title: 'Title', list: 'List', form: 'Form', card: 'Card', block: 'Section' },
  }
  const BUILD_C = ['#4d6bfe', '#e8590c', '#0ca678']
  const ARROW = '<svg viewBox="0 0 17 21"><path d="M1.2 1.2v15.6l4.3-4 3 6.6 2.9-1.3-3-6.5h6z" fill="var(--c)" stroke="#fff" stroke-width="1.5" stroke-linejoin="round"/></svg>'
  let building = null

  /** 页面里几大块（视口里看得见的部分）：外壳 div 一层层钻进去，太高的一块再拆一层，最多 7 块 */
  function buildBlocks() {
    const vw = innerWidth
    const vh = innerHeight
    const rectOf = (c) => {
      if (SIG_SKIP.has(c.tagName)) return null
      const r = c.getBoundingClientRect()
      if (r.width < 8 || r.height < 8 || r.bottom <= 0 || r.top >= vh || r.right <= 0 || r.left >= vw) return null
      const cs = getComputedStyle(c)
      if (cs.visibility === 'hidden' || cs.display === 'contents' || Number(cs.opacity) === 0) return null
      return r
    }
    const kidsOf = (el) => [...el.children].map((c) => ({ el: c, r: rectOf(c) })).filter((x) => x.r)
    const seen = (r) => Math.max(0, Math.min(r.bottom, vh) - Math.max(r.top, 0)) * Math.max(0, Math.min(r.right, vw) - Math.max(r.left, 0))
    let kids = document.body ? kidsOf(document.body) : []
    for (let d = 0; kids.length === 1 && d < 8; d++) kids = kidsOf(kids[0].el)
    const min = vw * vh * 0.012
    const split = (k) => {
      let sub = kidsOf(k.el)
      for (let d = 0; sub.length === 1 && d < 6; d++) sub = kidsOf(sub[0].el)
      return sub.filter((x) => seen(x.r) >= min)
    }
    // 太高的一块（整个内容区）往里拆，最多两层
    const expand = (k, depth) => {
      if (depth < 2 && k.r.height > vh * 0.55) {
        const sub = split(k)
        if (sub.length >= 2 && sub.length <= 6) return sub.flatMap((x) => expand(x, depth + 1))
      }
      return [k]
    }
    let out = kids.filter((k) => seen(k.r) >= min).flatMap((k) => expand(k, 0))
    const box = (r) => ({ top: r.top, bottom: r.bottom, left: r.left, right: r.right })
    for (const k of out) {
      k.b = box(k.r)
      const pos = getComputedStyle(k.el).position
      k.fixed = pos === 'fixed' || pos === 'sticky'
    }
    // 浮在上面的条（购物车条、底部导航）：底下那块的框截到它上面，免得两个框叠在一起
    const wide = (a, b) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) > (a.right - a.left) * 0.6
    for (const k of out) {
      if (k.fixed) continue
      for (const f of out) {
        if (!f.fixed || f === k || !wide(k.b, f.b)) continue
        if (f.b.top > k.b.top + vh * 0.1 && f.b.top < k.b.bottom) k.b.bottom = f.b.top - 6
        else if (f.b.bottom < k.b.bottom - vh * 0.1 && f.b.bottom > k.b.top) k.b.top = f.b.bottom + 6
      }
    }
    // 还叠着的（一层套一层）只留看得见更多的那个
    const inter = (a, b) => Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)) * Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left))
    out = out.filter((k) => k.b.bottom - k.b.top >= 12 && seen(k.b) >= min * 0.6)
    out.sort((a, b) => seen(b.b) - seen(a.b))
    out = out.filter((k, i) => !out.slice(0, i).some((o) => inter(k.b, o.b) > seen(k.b) * 0.5))
    if (out.length > 7) out = out.slice(0, 7)
    out.sort((a, b) => a.b.top - b.b.top || a.b.left - b.b.left)
    const pad = 2
    return out.map((k) => {
      const x = Math.max(pad, k.b.left)
      const y = Math.max(pad, k.b.top)
      return { el: k.el, r: k.r, x, y, w: Math.max(12, Math.min(vw - pad, k.b.right) - x), h: Math.max(12, Math.min(vh - pad, k.b.bottom) - y) }
    })
  }

  /** 这块大概是什么：顶栏 / 底栏 / 图片 / 表单 / 列表 / 标题 / 卡片 */
  function blockName(el, r, N) {
    const vh = innerHeight
    const tag = el.tagName.toLowerCase()
    const role = el.getAttribute('role') || ''
    const low = r.top > vh * 0.6
    if (tag === 'footer' || ((tag === 'nav' || role === 'tablist' || role === 'navigation') && low) || (r.bottom >= vh * 0.94 && r.height < vh * 0.16)) return N.bottom
    if (tag === 'header' || tag === 'nav' || role === 'banner' || (r.top <= vh * 0.06 && r.height < vh * 0.16)) return N.top
    if (el.querySelector('input:not([type=hidden]),textarea,select')) return N.form
    let media = 0
    for (const m of el.querySelectorAll('img,picture,video,canvas,svg')) {
      const q = m.getBoundingClientRect()
      if (q.width * q.height > 400) media += q.width * q.height
    }
    if (media > r.width * r.height * 0.45) return N.img
    if (r.width < innerWidth * 0.36 && r.height > vh * 0.3) return N.side
    const kids = [...el.children].filter((c) => c.getBoundingClientRect().height > 8)
    const tags = new Map()
    for (const c of kids) tags.set(c.tagName, (tags.get(c.tagName) || 0) + 1)
    const most = Math.max(0, ...tags.values())
    if (/^(ul|ol|table)$/.test(tag) || (kids.length >= 3 && kids.every((c) => Math.abs(c.getBoundingClientRect().height - kids[0].getBoundingClientRect().height) < 12)) ||
      (most >= 3 && most >= kids.length * 0.6)) return N.list
    if (el.matches('h1,h2,h3') || (el.querySelector('h1,h2') && r.height < vh * 0.3)) return N.title
    return r.height > vh * 0.4 ? N.block : N.card
  }

  function pageBg() {
    for (const el of [document.body, document.documentElement]) {
      if (!el) continue
      const c = getComputedStyle(el).backgroundColor
      if (c && c !== 'transparent' && !/rgba\(.*,\s*0\)$/.test(c)) return c
    }
    return '#fff'
  }

  function build(lang) {
    stopBuild()
    if (!document.body || (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches)) return
    const blocks = buildBlocks()
    if (!blocks.length) return buildIn()
    const N = BUILD_TX[lang] || BUILD_TX.zh
    const { root } = fxRoot()
    const vw = innerWidth
    const vh = innerHeight
    const nodes = []
    const timers = []
    const at = (ms, f) => timers.push(setTimeout(f, ms))
    const add = (el) => { root.append(el); nodes.push(el); return el }
    const mask = add(document.createElement('div'))
    mask.className = 'bmask'
    mask.style.setProperty('--bg', pageBg())
    // 三只鼠标从下面进来
    const curs = BUILD_C.map((c, i) => {
      const d = add(document.createElement('div'))
      d.className = 'bcur'
      d.style.setProperty('--c', c)
      d.innerHTML = ARROW
      const tag = document.createElement('span')
      tag.textContent = N.cur[i]
      d.append(tag)
      d.style.transform = `translate(${vw * (0.3 + i * 0.2)}px, ${vh + 10}px)`
      return { d, free: 0 }
    })
    const move = (cur, x, y, ms) => {
      x = Math.min(x, vw - 4)
      cur.d.classList.toggle('flip', x > vw - 84 * K)
      cur.d.classList.toggle('up', y > vh - 40 * K && y <= vh)
      cur.d.style.transition = `transform ${ms}ms cubic-bezier(.3,.7,.2,1), opacity .25s ease`
      cur.d.style.transform = `translate(${x}px, ${y}px)`
    }
    at(16, () => curs.forEach((c) => c.d.classList.add('on')))
    const MOVE = 260
    const DRAG = 330
    let end = 0
    const boxes = blocks.map((b, i) => {
      const cur = curs[i % curs.length]
      const t0 = Math.max(80 + i * 170, cur.free)
      cur.free = t0 + MOVE + DRAG + 60
      end = Math.max(end, cur.free)
      const box = add(document.createElement('div'))
      box.className = 'bbox'
      box.style.setProperty('--c', BUILD_C[i % BUILD_C.length])
      box.style.setProperty('--d', DRAG + 'ms')
      box.style.left = b.x + 'px'
      box.style.top = b.y + 'px'
      box.style.opacity = '0'
      const label = document.createElement('b')
      label.textContent = blockName(b.el, b.r, N)
      box.append(label)
      at(t0, () => move(cur, b.x, b.y, MOVE))
      at(t0 + MOVE, () => {
        box.style.opacity = '1'
        box.style.width = b.w + 'px'
        box.style.height = b.h + 'px'
        move(cur, b.x + b.w, b.y + b.h, DRAG)
      })
      at(t0 + MOVE + DRAG, () => box.classList.add('fill'))
      return { box, b }
    })
    // 框完了：停一下，再由上往下显出整屏（元素按从上到下浮现、扫描光带一起走），框跟着光带淡掉，鼠标散开
    const SHOW = end + 220
    const DUR = 950
    at(SHOW, () => {
      mask.style.setProperty('--dur', DUR + 'ms')
      mask.classList.add('go')
      for (const { box, b } of boxes) setTimeout(() => { box.style.opacity = '0' }, Math.round((Math.max(0, b.y) / vh) * DUR * 0.7))
      curs.forEach((c, i) => { move(c, vw * (0.25 + i * 0.25), vh + 30, 520); setTimeout(() => c.d.classList.remove('on'), 260) })
      buildIn()
    })
    const done = () => stopBuild()
    at(SHOW + DUR + 380, done)
    // 用户动了（点、滚、按键）：直接跳过，别挡着
    const skip = () => { if (building && !building.shown) done() }
    addEventListener('pointerdown', skip, true)
    addEventListener('wheel', skip, { capture: true, passive: true })
    addEventListener('keydown', skip, true)
    building = { nodes, timers, skip, shown: false }
    at(SHOW, () => { if (building) building.shown = true })
  }

  function stopBuild() {
    if (!building) return
    for (const t of building.timers) clearTimeout(t)
    for (const n of building.nodes) n.remove()
    removeEventListener('pointerdown', building.skip, true)
    removeEventListener('wheel', building.skip, { capture: true })
    removeEventListener('keydown', building.skip, true)
    building = null
  }

  // 选中后留一个虚线框，直到下次选择 / 页面刷新
  let pinned = null

  function pin(rect, el, text) {
    unpin()
    const { root } = fxRoot()
    const b = document.createElement('div')
    b.className = 'pin'
    const t = document.createElement('span')
    t.textContent = uiLang === 'en' ? `Selected “${text}”` : `已选「${text}」`
    b.append(t)
    root.append(b)
    pinned = { node: b, el, rect }
    placePin()
  }

  function placePin() {
    if (!pinned) return
    const r = pinned.el ? (pinned.el.isConnected ? docRect(pinned.el) : null) : pinned.rect
    if (!r) return unpin()
    frame(pinned.node, r, 2, pinned.el ? getComputedStyle(pinned.el).borderTopLeftRadius : '')
  }

  function unpin() {
    if (pinned) pinned.node.remove()
    pinned = null
  }

  addEventListener('resize', placePin)

  // ── 刷新、就绪（和右侧栏的握手） ──────────────────────────────────────────
  //
  // 右侧栏里：页面载完 → hello → 右侧栏回 init（上一帧的滚动位置和指纹）→ 恢复滚动、算出改了哪
  //   → ready → 右侧栏把这一帧淡入换上来 → reveal → 闪改动。
  // 还没换上来的那一帧（shown=false）不理会改动通知，右侧栏会再载一帧。

  let shown = !parentWin
  let booted = false
  let pending = null
  let busy = false

  const seedNow = () => ({ href: here(), scroll: scrollHome ? { x: scrollHome.x, y: scrollHome.y } : { x: scrollX, y: scrollY }, sig: snapshot().map })

  /** 选择器列表按顶层逗号拆开（括号、方括号里的逗号不算） */
  function splitSelectors(text) {
    const out = []
    let depth = 0
    let from = 0
    for (let i = 0; i < text.length; i++) {
      const c = text[i]
      if (c === '\\') i++
      else if (c === '(' || c === '[') depth++
      else if (c === ')' || c === ']') depth--
      else if (c === ',' && !depth) { out.push(text.slice(from, i)); from = i + 1 }
    }
    out.push(text.slice(from))
    return out
  }

  /** 去掉 :where / :is / :not / :has(...)，括号按配对找（可以套好几层）；fn 收到名字和括号里的内容 */
  function stripFns(s, fn) {
    const re = /:(where|is|not|has|matches|-webkit-any)\(/g
    let out = ''
    let from = 0
    let m
    while ((m = re.exec(s))) {
      let depth = 1
      let j = re.lastIndex
      for (; j < s.length && depth; j++) { if (s[j] === '(') depth++; else if (s[j] === ')') depth-- }
      out += s.slice(from, m.index)
      fn(m[1], s.slice(re.lastIndex, j - 1))
      from = j
      re.lastIndex = j
    }
    return out + s.slice(from)
  }

  /** 一个选择器的优先级 [id, 类 / 属性 / 伪类, 元素 / 伪元素]；:where 不算，:is / :not / :has 按括号里最高的算 */
  function specificity(sel) {
    let [a, b, c] = [0, 0, 0]
    let s = stripFns(sel.replace(/\\./g, '_'), (name, inner) => {
      if (name === 'where') return
      const top = splitSelectors(inner).map(specificity).reduce((x, y) => (rankCmp(x, y) >= 0 ? x : y), [0, 0, 0])
      a += top[0]; b += top[1]; c += top[2]
    })
    s = s.replace(/\[[^\]]*\]/g, () => { b++; return '' })
    s = s.replace(/#[^\s.#:[\]>+~,()]+/g, () => { a++; return '' })
    s = s.replace(/\.[^\s.#:[\]>+~,()]+/g, () => { b++; return '' })
    s = s.replace(/::[\w-]+(?:\([^)]*\))?/g, () => { c++; return '' })
    s = s.replace(/:[\w-]+(?:\([^)]*\))?/g, () => { b++; return '' })
    s.replace(/[^\s>+~,*|()&]+/g, () => { c++; return '' })
    return [a, b, c]
  }

  function rankCmp(x, y) {
    for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] - y[i]
    return 0
  }

  const SIZE_PROPS = ['width', 'height', 'min-width', 'min-height', 'inline-size', 'block-size', 'min-inline-size', 'min-block-size', 'aspect-ratio', 'font-size']
  const LOGICAL = { 'inline-size': 'width', 'block-size': 'height', 'min-inline-size': 'min-width', 'min-block-size': 'min-height' } // 横排时逻辑尺寸就是宽高
  let declMemo = new Map() // 这一次测量里每个元素的声明：一个元素只扫一遍样式表
  let cssOpaque = false // 有读不了的布局样式表（别的源的字体表不算）

  const noteOpaque = (sheet) => { if (!/font|typekit|icon/i.test(sheet.href || '')) cssOpaque = true }

  /** 这个元素的几个尺寸属性最终用的是哪一条：!important、行内、@layer 的先后（!important 时反过来）、选择器优先级、靠后的，依次比 */
  function declaredOf(el) {
    if (declMemo.has(el)) return declMemo.get(el)
    const best = {}
    let seq = 0
    const layerRoots = new Map() // 层的树：每层记自己在同级里第几个出现（谁先出现谁优先级低）
    let anon = 0
    const layerOf = (name, up) => {
      let at = up
      for (const part of (name || `#${++anon}`).split('.')) {
        const sib = at ? at.kids : layerRoots
        if (!sib.has(part)) sib.set(part, { path: [...(at ? at.path : []), sib.size + 1], kids: new Map() })
        at = sib.get(part)
      }
      return at
    }
    const offer = (style, spec, layer, inline) => {
      for (let i = 0; i < style.length; i++) { // 按写的先后：同一条规则里后写的盖前写的（width 和 inline-size 互相盖）
        const name = style[i]
        if (!SIZE_PROPS.includes(name)) continue
        const value = style.getPropertyValue(name)
        const order = ++seq
        const prop = LOGICAL[name] || name
        const imp = style.getPropertyPriority(name) ? 1 : 0
        // 比层：普通声明直接写的压过子层、后出现的压过先出现的；!important 全反过来
        const lr = [0, 1, 2, 3, 4, 5, 6, 7].map((d) => { const n = layer && layer.path[d]; return n ? (imp ? -n : n) : (imp ? -1e6 : 1e6) })
        const rank = [imp, inline ? 1 : 0, ...lr, ...spec, order]
        if (!best[prop] || rankCmp(rank, best[prop].rank) > 0) best[prop] = { rank, value }
      }
    }
    const on = (r) => {
      if (r.media && r.media.mediaText && !matchMedia(r.media.mediaText).matches) return false
      if (typeof CSSSupportsRule !== 'undefined' && r instanceof CSSSupportsRule && !CSS.supports(r.conditionText)) return false
      if (typeof CSSContainerRule !== 'undefined' && r instanceof CSSContainerRule) return false // 容器查询算不出来生不生效：页面最外层很少这么写，当不生效
      return true
    }
    const isLayer = (r) => typeof CSSLayerBlockRule !== 'undefined' && r instanceof CSSLayerBlockRule
    const isLayerList = (r) => typeof CSSLayerStatementRule !== 'undefined' && r instanceof CSSLayerStatementRule
    const scan = (rules, layer, parent) => {
      for (const r of rules) {
        if (isLayerList(r)) { for (const n of r.nameList) layerOf(n, layer); continue }
        if (r.styleSheet) { // @import
          if (!on(r)) continue
          let sub
          try { sub = r.styleSheet.cssRules } catch { noteOpaque(r.styleSheet); continue }
          scan(sub, r.layerName != null ? layerOf(r.layerName, layer) : layer, '')
          continue
        }
        if (r.cssRules && !r.selectorText) {
          if (on(r)) scan(r.cssRules, isLayer(r) ? layerOf(r.name, layer) : layer, parent)
          continue
        }
        if (!r.style || !r.selectorText) continue
        // 嵌套写法：子规则的选择器接在父规则后面
        const full = parent ? splitSelectors(r.selectorText).map((p) => (p.includes('&') ? p.replace(/&/g, `:is(${parent})`) : `:is(${parent}) ${p}`)).join(',') : r.selectorText
        if (SIZE_PROPS.some((p) => r.style.getPropertyValue(p))) {
          const parts = splitSelectors(full).filter((p) => { try { return el.matches(p) } catch { return false } })
          if (parts.length) offer(r.style, parts.map(specificity).reduce((x, y) => (rankCmp(x, y) >= 0 ? x : y)), layer, false)
        }
        if (r.cssRules && r.cssRules.length) scan(r.cssRules, layer, full)
      }
    }
    for (const sheet of document.styleSheets) {
      if (sheet.disabled || (sheet.media && sheet.media.mediaText && !matchMedia(sheet.media.mediaText).matches)) continue
      let rules
      try { rules = sheet.cssRules } catch { noteOpaque(sheet); continue } // 别的源的样式表读不了
      scan(rules, null, '')
    }
    offer(el.style, [0, 0, 0], null, true)
    declMemo.set(el, best)
    return best
  }

  const FLUID_UNIT = /[\d.](?:[sdl]?v[whib]|[sdl]?vmin|[sdl]?vmax)\b/

  /** 声明的值，CSS 变量换成实际的 */
  function declaredValue(el, prop) {
    const d = declaredOf(el)[prop]
    return String((d && d.value) || '').trim().replace(/var\(\s*(--[\w-]+)\s*(?:,[^)]*)?\)/g, (m, n) => getComputedStyle(el).getPropertyValue(n).trim() || m).toLowerCase()
  }

  /**
   * 这个元素的宽 / 高是怎么写的：'fixed' 写死；'floor' 有写死的下限（clamp、max）；'fluid' 跟着窗口或没写死的父级；
   * ''  没写；'unknown' 没写但有读不了的样式表，说不准
   */
  function sizeKind(el, prop) {
    const v = declaredValue(el, prop)
    if (!v) return cssOpaque ? 'unknown' : ''
    if (/^(auto|fit-content|max-content|min-content|initial|unset|inherit|revert)$/.test(v)) return ''
    if (FLUID_UNIT.test(v)) return /^(?:clamp|max)\(\s*[\d.]+px\s*,/.test(v) ? 'floor' : 'fluid'
    if (/[\d.]rem\b/.test(v) && FLUID_UNIT.test(declaredValue(document.documentElement, 'font-size'))) return 'fluid'
    if (/[\d.]%/.test(v)) {
      const up = el.parentElement ? boxKind(el.parentElement, prop.replace('min-', '')) : ''
      return up === 'fixed' || up === 'floor' ? 'fixed' : up === 'minfluid' ? 'minfluid' : 'fluid'
    }
    return 'fixed'
  }

  /** 宽 / 高连最小值一起看。'minfluid'：跟窗口走，但有写死的最小值 */
  function boxKind(el, prop) {
    const m = sizeKind(el, `min-${prop}`)
    const hasMin = m === 'fixed' || m === 'floor'
    const k = sizeKind(el, prop)
    if (k === 'fluid' && hasMin) return 'minfluid'
    if ((!k || k === 'unknown') && hasMin) return m
    return k
  }

  /** 写死的最小宽 / 高是多少像素（百分比的沿着父级找） */
  function minPx(el, prop) {
    for (let e = el; e; e = e.parentElement) {
      const floor = /^(?:clamp|max)\(\s*([\d.]+)px/.exec(declaredValue(e, prop)) // clamp(810px,…)、max(810px,…) 的下限
      if (floor) return parseFloat(floor[1])
      const min = getComputedStyle(e)[prop === 'width' ? 'minWidth' : 'minHeight']
      if (/px$/.test(min) && parseFloat(min)) return parseFloat(min)
      if (!/%/.test(declaredValue(e, prop)) && !/%/.test(min)) return 0
    }
    return 0
  }

  /**
   * 最外层那块的实际大小 [宽, 高]（幻灯片 / 海报常写死 1440×810，比框大的话画幅要跟它走）。
   * null：正好和框一样大、又不是写死的（自适应的）；0：不是一整页（几页竖着堆、还有别的东西往外撑）
   */
  function naturalSize() {
    const b = document.body
    if (!b) return null
    if (b.classList.contains('dg-page')) { // 图表（diagram.css）：图比窗口大时页面往右、往下长，按整页算
      const de = document.scrollingElement || document.documentElement
      const w = Math.ceil(Math.max(de.scrollWidth, b.scrollWidth))
      const h = Math.ceil(Math.max(de.scrollHeight, b.scrollHeight))
      return w > innerWidth + 1 || h > innerHeight + 1 ? [w, h] : null
    }
    declMemo = new Map()
    cssOpaque = false
    const skip = (el) => el.hasAttribute('data-dsh-design') || /^(SCRIPT|STYLE|LINK|NOSCRIPT|TEMPLATE)$/.test(el.tagName)
    const kidsOf = (el) => [...el.children].filter((k) => !skip(k))
    let box = null
    let area = 0
    for (const el of [...kidsOf(b), b]) { // 一样大时算里面那块
      const r = el.getBoundingClientRect()
      if (r.width * r.height > area) { area = r.width * r.height; box = el }
    }
    if (!box) return null
    // body 自己没写大小、里面只有一块：量那一块（窗口比它宽时 body 面积更大，但 body 的大小是窗口给的）
    const only = kidsOf(b)
    if (box === b && only.length === 1 && !['fixed', 'floor', 'minfluid', 'unknown'].includes(boxKind(b, 'width')) && !['fixed', 'floor', 'minfluid', 'unknown'].includes(boxKind(b, 'height')) && only[0].getBoundingClientRect().height) box = only[0]
    const wk = boxKind(box, 'width')
    let hk = boxKind(box, 'height')
    if ((!hk || hk === 'unknown') && /\d/.test(declaredValue(box, 'aspect-ratio'))) { // 高度没写：比例也算定了高度
      if (wk === 'fixed') hk = 'fixed'
      else if (wk === 'fluid' || wk === 'minfluid') hk = 'fluid'
    }
    const solid = (k) => k === 'fixed' || k === 'floor' || k === 'minfluid'
    const kids = kidsOf(box).map((k) => k.getBoundingClientRect()).filter((r) => r.width && r.height)
    const ratio = kids.length ? kids[0].width / kids[0].height : 0
    // 一样大的几页竖着堆（一个文件里放了几张幻灯片 / 海报）：外层高度写死的是一页里分上下块；每块太扁的也不像一页
    if (!solid(hk) && kids.length >= 2 && kids[0].height >= 300 && ratio >= 0.45 && ratio <= 2.4 && kids.every((r) => Math.abs(r.width - kids[0].width) < 2 && Math.abs(r.height - kids[0].height) < 2) && kids[1].top >= kids[0].bottom - 1) return 0
    let { left, top, right, bottom } = box.getBoundingClientRect()
    // body 的宽高没写死：是窗口或内容给的，按里面的内容算
    if (box === b && kids.length && !solid(wk) && wk !== 'unknown') { left = Math.min(...kids.map((r) => r.left)); right = Math.max(...kids.map((r) => r.right)) }
    if (box === b && kids.length && !solid(hk) && hk !== 'unknown') { top = Math.min(...kids.map((r) => r.top)); bottom = Math.max(...kids.map((r) => r.bottom)) }
    const size = (a, z, view, scroll) => (Math.abs(a + z - view) <= 2 ? z - a : Math.max(z + scroll, z - a)) // 居中的只算它自己，靠左的连左边的空一起
    let w = Math.ceil(size(left, right, innerWidth, scrollX))
    let h = Math.ceil(size(top, bottom, innerHeight, scrollY))
    if (box !== b && wk === 'fluid') w = innerWidth // 按窗口算的（100vw、110vh）：框放大了它跟着长，不能照着它放大
    if (box !== b && hk === 'fluid') h = innerHeight
    // 跟窗口走但有最小值的：只认最小值，别照着放大后的自己再放大（height:110vh 加 min-height）
    const follows = (k) => k === 'minfluid' || k === 'floor'
    const mw = follows(wk) ? minPx(box, 'width') : 0
    const mh = follows(hk) ? minPx(box, 'height') : 0
    if (follows(wk) && mw) w = Math.ceil(Math.max(innerWidth, mw))
    if (follows(hk) && mh) h = Math.ceil(Math.max(innerHeight, mh))
    // 宽高是内容撑出来的、比框小：那不是版面的大小，按框算（写死的小页面才照实报）
    if (!solid(wk) && w < innerWidth) w = innerWidth
    if (!solid(hk) && h < innerHeight) h = innerHeight
    const pinned = (k, min, view) => k === 'fixed' || (k === 'minfluid' && min >= view - 1) // 大小不随窗口变
    if (Math.abs(w - innerWidth) <= 1 && Math.abs(h - innerHeight) <= 1) return pinned(wk, mw, innerWidth) && pinned(hk, mh, innerHeight) ? [w, h] : null // 写死的正好装下也报：改稿后右侧栏才拿得到新大小
    const de = document.scrollingElement || document.documentElement
    return de.scrollWidth > Math.max(innerWidth, right + scrollX) + 40 || de.scrollHeight > Math.max(innerHeight, bottom + scrollY) + 40 ? 0 : [w, h]
  }

  /** 这一屏写了哪几个状态（<meta name="dsh-states">，原样给右侧栏解析）、现在是哪个 */
  function statesNow() {
    const m = document.querySelector('meta[name="dsh-states"]')
    // 状态跟着模拟数据走的页：前面加一行「#mock」告诉右侧栏（解析状态时这行不算），点名第一个状态不能当成「没写」
    return m ? { states: ((m.hasAttribute('data-mock') ? '#mock\n' : '') + String(m.getAttribute('content') || '')).slice(0, 400), state: curState() } : {}
  }

  function boot(seed, hash, lite = false) {
    if (booted) return
    booted = true
    // 素材库悬停缩略实时屏（lite: true）：只做最轻的 ready 握手，跳过全量样式表扫描、布局测量和快照，消除三帧并发卡顿
    if (lite) {
      const err = document.querySelector('meta[name="dsh-error"]')
      post({ type: 'ready', sourceSig: editSig, err: err ? String(err.getAttribute('content') || 'missing').slice(0, 20) : '' })
      return
    }
    const same = seed && seed.href === here()
    if (same && seed.scroll) scrollTo(seed.scroll.x, seed.scroll.y)
    // srcdoc 没有原页面的片段标识。hello 在 load 后发出，等布局完成再定位一次。
    else if (HERE && typeof hash === 'string' && /^#[^\s#]{1,200}$/.test(hash)) requestAnimationFrame(() => jumpTo(hash, 'instant'))
    pending = same && seed.sig ? compare(seed.sig, snapshot()) : null
    const meta = document.querySelector('meta[name="dsh-design"]')
    const err = document.querySelector('meta[name="dsh-error"]') // 预览服务器给的出错页（文件没了 / 开发服务器连不上）
    post({
      type: 'ready', sourceSig:editSig,
      title: document.title,
      err: err ? String(err.getAttribute('content') || 'missing').slice(0, 20) : '',
      href: here(),
      meta: meta ? String(meta.getAttribute('content') || '').slice(0, 80) : '',
      ...statesNow(),
      tokens: firstTokens(),
      links: firstLinks(),
      dark: hasDark(),
      natural: naturalSize(),
      changes: pending ? { count: pending.count, whole: pending.whole } : null,
    })
    postTop()
    if (document.readyState !== 'complete') addEventListener('load', postTop, { once: true }) // 顶栏的底色可能等样式表 / 字体载完才定
    if (shown) reveal()
  }

  // ── 设计变量：:root / html 上的 CSS 自定义属性（取算出来的值），带出处样式表 ─────
  const MAX_TOKENS = 80

  /** 页面样式表里 @font-face 声明过的字体名（小写；面板试字体时插进去的不算） */
  function fontFaces() {
    const out = new Set()
    const scan = (rules, depth) => {
      for (const r of rules) {
        if (r.type === 5 && r.style) out.add(r.style.getPropertyValue('font-family').trim().replace(/^["']|["']$/g, '').toLowerCase())
        else if (depth < 4 && r.styleSheet) { try { scan(r.styleSheet.cssRules, depth + 1) } catch { /* 别的源 */ } }
        else if (depth < 4 && r.cssRules) scan(r.cssRules, depth + 1)
      }
    }
    for (const sheet of document.styleSheets) {
      if (sheet.ownerNode && sheet.ownerNode.getAttribute && sheet.ownerNode.getAttribute('data-dsh-design')) continue
      try { scan(sheet.cssRules, 0) } catch { /* 别的源的样式表读不了 */ }
    }
    return out
  }

  function tokensOf() {
    // 同一个变量几处都写了：记页面上真正生效的那条（:root 压过 html、!important 压过普通、一样时后写的赢），
    // href / alias / noTry 都按它——试穿换风格只写那一份。先把所有声明收齐再比，加载顺序怎样都一样
    const best = new Map() // 变量 → { k, href, raw, noTry }
    const order = [] // 顶层写过的变量（按第一次出现），只在 @media 里写的不报
    const top = new Set()
    const cs = getComputedStyle(document.documentElement)
    let faces = null
    // 字体变量：打头的字体有没有 @font-face（外观面板据此判断选字体库的同名字体要不要存）
    const face = (value) => {
      const m = /^\s*(?:"([^"]+)"|'([^']+)')/.exec(value)
      if (!m) return false
      if (!faces) faces = fontFaces()
      return faces.has((m[1] || m[2]).trim().toLowerCase())
    }
    const ROOT_SEL = /(^|,)\s*(:root|html)\s*(,|$)/
    // nested：写在现在生效的 @media / @supports 里（手机宽度下覆盖主色）；mixed：和别的选择器写在一起（html, .checkout）。
    // 生效的是这两种时记 noTry：保存试穿只改得了单写 :root / html 的顶层那条，改了也不是屏幕上这个颜色，试穿不碰它
    const take = (r, href, nested) => {
      const sel = r.selectorText || ''
      if (!ROOT_SEL.test(sel)) return
      const spec = /(^|,)\s*:root\s*(,|$)/.test(sel) ? 1 : 0
      const mixed = !sel.split(',').every((x) => /^\s*(:root|html)\s*$/.test(x))
      for (let i = 0; i < r.style.length; i++) {
        const name = r.style[i]
        if (!name.startsWith('--')) continue
        const raw = r.style.getPropertyValue(name).trim()
        const k = spec + (r.style.getPropertyPriority(name) === 'important' ? 2 : 0)
        if (!nested && !top.has(name)) { top.add(name); order.push(name) }
        const b = best.get(name)
        if (b && k < b.k) continue
        best.set(name, { k, href, raw, noTry: nested || mixed })
      }
    }
    // CSS 层里（@import … layer(x)、@layer 块）带 !important 的变量：层里的 !important 压得过层外的，生效的是哪条比不清，
    // 这几个变量记 noTry（试穿不碰，免得写进没生效的那份文件）。层里的普通声明压不过层外的，不用管
    const layeredImp = new Set()
    // 远程预览打包时展开过 @import 的样式表（<style data-imports>）：里面的声明原来在哪个文件分不清，按入口文件写会写错地方
    const blurred = new Set()
    const isLayer = (r) => typeof CSSLayerBlockRule !== 'undefined' && r instanceof CSSLayerBlockRule
    const lay = (list, depth) => {
      if (!list || depth >= 6) return
      for (const r of list) {
        if (r.style) {
          if (!ROOT_SEL.test(r.selectorText || '')) continue
          for (let i = 0; i < r.style.length; i++) {
            const name = r.style[i]
            if (name.startsWith('--') && r.style.getPropertyPriority(name) === 'important') layeredImp.add(name)
          }
          continue
        }
        try { lay(r.styleSheet ? r.styleSheet.cssRules : r.cssRules, depth + 1) } catch { /* 别的源的读不了 */ }
      }
    }
    const walk = (list, href, nested, depth) => {
      for (const r of list) {
        if (r.style) { take(r, href, nested); continue }
        // @import 进来的样式表：按它自己的地址记（层叠顺序就在 @import 这个位置）。
        // 放进 CSS 层的（@import … layer(x)）和 @layer 块一样不按先后比：层里的普通声明压不过层外的，只记带 !important 的（见 lay）
        if (r.styleSheet && depth < 4) {
          if (r.layerName != null) { lay([r], depth); continue }
          try {
            const mq = r.media && r.media.mediaText
            if (!mq || matchMedia(mq).matches) walk(r.styleSheet.cssRules, sheetHref(r.styleSheet), nested, depth + 1)
          } catch { /* 别的源的读不了 */ }
          continue
        }
        if (!r.cssRules || depth >= 4) continue
        if (isLayer(r)) { lay(r.cssRules, depth); continue }
        let on = false
        try {
          if (r.media && typeof r.media.mediaText === 'string') on = matchMedia(r.media.mediaText).matches
          else if (typeof r.conditionText === 'string' && !r.media) on = CSS.supports(r.conditionText)
        } catch { on = false }
        if (on) walk(r.cssRules, href, true, depth + 1)
      }
    }
    for (const sheet of document.styleSheets) {
      let rules
      try { rules = sheet.cssRules } catch { continue } // 别的源的样式表读不了
      // 现在不生效的样式表（media="print"、关掉的）不算：试穿存的是屏幕上看到的那份
      if (sheet.disabled) continue
      try { const mq = sheet.media && sheet.media.mediaText; if (mq && !matchMedia(mq).matches) continue } catch { /* 认不出的 media 照算 */ }
      const href = sheetHref(sheet)
      try { if (sheet.ownerNode && sheet.ownerNode.hasAttribute('data-imports')) blurred.add(href) } catch { /* 照算 */ }
      walk(rules, href, false, 0)
    }
    const out = []
    for (const name of order) {
      if (out.length >= MAX_TOKENS) break
      const b = best.get(name)
      const value = (cs.getPropertyValue(name) || b.raw).trim()
      if (!value) continue
      out.push({
        name, value: clip(value, 160), href: b.href,
        ...(/^\s*["']/.test(value) && face(value) ? { face: true } : null),
        // alias：写的值里引用了别的变量（--primary: var(--brand)、--shadow: 0 2px 8px var(--c)）——试穿换风格时不动它
        ...(/var\(/i.test(b.raw) ? { alias: true } : null),
        ...(b.noTry || layeredImp.has(name) || blurred.has(b.href) ? { noTry: true } : null),
        ...(tweakVars.has(name) ? { tweaked: true } : null), // 正在试穿 / 拖滑块：value 是临时值
      })
    }
    return out
  }

  // ── 调样式：点一个元素选中，右侧栏拖滑块时先改在它的 inline style 上看效果 ───────────────
  //
  // 写回文件由右侧栏交给服务端：按「第几个这种标签 + id + 类」在源码里找到开头标签，并进 style 属性。
  // 没写回就换一个元素 / 退出：改过的样式还原。

  let styleOn = false
  let styleEl = null
  let styleOrig = null // 选中时 style 属性的原样（null = 原来没有）

  // 和 core.js 的 STYLE_PROPS 一字不差（五组：文字、颜色、间距、边框与阴影、布局与尺寸）
  const STYLE_KEYS = ['font-size', 'font-weight', 'color', 'background', 'border-radius', 'padding-top', 'padding-right', 'padding-bottom', 'padding-left', 'gap',
    'line-height', 'letter-spacing', 'text-align', 'opacity',
    'margin-top', 'margin-right', 'margin-bottom', 'margin-left',
    'border-width', 'border-style', 'border-color', 'box-shadow',
    'flex-direction', 'justify-content', 'align-items', 'width', 'height']
  /** 简写里用了 var()：分写读出来是空的，得看简写本身（border 简写里的变量多半是颜色，只算给描边颜色） */
  const shortOf = (k) => (k === 'background' ? 'background-color' : k.startsWith('padding-') ? 'padding' : k.startsWith('margin-') ? 'margin' : k === 'border-color' ? 'border' : k === 'flex-direction' ? 'flex-flow' : '')

  /** 这些属性在样式表里是不是用设计变量写的（按出现顺序取最后一条，不算优先级，只用来在面板上标出来） */
  function varsOf(el) {
    const out = {}
    const scan = (rules) => {
      for (const r of rules) {
        if (r.cssRules && !r.selectorText) {
          if (!r.media || matchMedia(r.media.mediaText).matches) scan(r.cssRules)
          continue
        }
        if (!r.style || !r.selectorText) continue
        let hit = false
        try { hit = el.matches(r.selectorText) } catch { hit = false }
        if (!hit) continue
        take(r.style)
      }
    }
    const take = (style) => {
      for (const k of STYLE_KEYS) {
        const raw = style.getPropertyValue(k) || (shortOf(k) ? style.getPropertyValue(shortOf(k)) : '')
        if (!raw) continue
        const m = /var\(\s*(--[\w-]+)/.exec(raw)
        if (m) out[k] = m[1]
        else delete out[k]
      }
    }
    for (const sheet of document.styleSheets) {
      let rules
      try { rules = sheet.cssRules } catch { continue }
      scan(rules)
    }
    if (el.getAttribute('style')) take(el.style)
    return out
  }

  // ── 每项样式现在是哪条规则给的（〔调样式〕交给模型时带上规则和文件行号，模型不用再 grep） ──

  /** 选择器列表按顶层的逗号拆开（括号、方括号里的逗号不算） */
  function splitList(s) {
    const out = []
    let depth = 0
    let cur = ''
    for (const ch of String(s)) {
      if (ch === '(' || ch === '[') depth++
      else if (ch === ')' || ch === ']') depth--
      if (ch === ',' && !depth) { out.push(cur.trim()); cur = '' } else cur += ch
    }
    if (cur.trim()) out.push(cur.trim())
    return out
  }
  /** 优先级（近似）：id × 1e6 + 类 / 属性 / 伪类 × 1e3 + 标签 / 伪元素；:where() 不算，:is / :not / :has 取括号里最高的那个分支 */
  function specOf(sel) {
    let extra = 0
    let s = String(sel).replace(/"[^"]*"|'[^']*'/g, '""').replace(/:where\((?:[^()]|\([^()]*\))*\)/g, '')
    s = s.replace(/:(?:is|not|has|matches)\(((?:[^()]|\([^()]*\))*)\)/g, (_, inner) => { extra += Math.max(0, ...splitList(inner).map(specOf)); return '' })
    const a = (s.match(/#[\w-]+/g) || []).length
    const b = (s.match(/\.[\w-]+|\[[^\]]*\]|:(?!:)[\w-]+/g) || []).length
    const c = (s.replace(/\[[^\]]*\]|\([^()]*\)/g, '').match(/(?:^|[\s>+~,])[a-z][\w-]*|::[\w-]+/gi) || []).length
    return a * 1e6 + b * 1e3 + c + extra
  }
  // 像状态的 class（is-active、on、selected……）：比「是不是同一种元素」时不算
  const STATE_CLS = /^(is-|has-)|^(active|on|sel|selected|current|hidden|show|open|disabled|checked|focus|hover)$/
  /**
   * 「各屏一起改」能不能写进这条规则：选择器（命中 el 的那一支）最后一节里得有 el 自己的一个 class（cls），
   * uni：选择器没有逗号并列、页面上这条规则命中的都和 el 是同一种（同标签、去掉状态 class 后 class 一样）——是的话（再经服务端核对各屏）默认各屏一起改；
   * 「button」「.card a」这种没有 el 的 class 的给 null（只改这一处）
   */
  function sharedOf(el, sel) {
    let cls = ''
    for (const part of splitList(sel)) {
      try { if (!el.matches(part)) continue } catch { continue }
      // 最后一节：顶层（括号、方括号外）最后一个组合符之后
      let depth = 0
      let at = 0
      for (let i = 0; i < part.length; i++) {
        const ch = part[i]
        if (ch === '(' || ch === '[') depth++
        else if (ch === ')' || ch === ']') depth--
        else if (!depth && (ch === ' ' || ch === '>' || ch === '+' || ch === '~')) at = i + 1
      }
      const last = part.slice(at).replace(/\[[^\]]*\]|\((?:[^()]|\([^()]*\))*\)/g, '')
      for (const m of last.matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)) if (el.classList.contains(m[1]) && !STATE_CLS.test(m[1])) { cls = m[1]; break }
      if (cls) break
    }
    if (!cls) return null
    const sig = (x) => x.tagName + '|' + [...x.classList].filter((c) => !STATE_CLS.test(c)).sort().join(' ')
    let hits = []
    try { hits = [...document.querySelectorAll(sel)] } catch { return null }
    const me = sig(el)
    // 逗号并列的（.save-btn, .cancel-btn）：别的屏可能是另一种元素，各屏核对只查得到 cls 这一种 → 不默认勾
    return { cls, cnt: hits.length, uni: splitList(sel).length === 1 && hits.every((x) => sig(x) === me), sig: me.slice(0, 300) }
  }
  // 面板上的几项各看哪些写法（简写也算）
  // border 简写、border-top 这种只管一边的在 CSSOM 里都展开成分写：看上边那一项就都算上
  const LONGHANDS = {
    'font-size': ['font-size', 'font'], 'font-weight': ['font-weight', 'font'], 'line-height': ['line-height', 'font'], color: ['color'], background: ['background', 'background-color'],
    'border-radius': ['border-radius', 'border-top-left-radius'], gap: ['gap', 'row-gap', 'column-gap'],
    'padding-top': ['padding', 'padding-top'], 'padding-right': ['padding', 'padding-right'], 'padding-bottom': ['padding', 'padding-bottom'], 'padding-left': ['padding', 'padding-left'],
    'margin-top': ['margin', 'margin-top'], 'margin-right': ['margin', 'margin-right'], 'margin-bottom': ['margin', 'margin-bottom'], 'margin-left': ['margin', 'margin-left'],
    'border-width': ['border', 'border-width', 'border-top-width'], 'border-style': ['border', 'border-style', 'border-top-style'], 'border-color': ['border', 'border-color', 'border-top-color'],
    'flex-direction': ['flex-direction', 'flex-flow'], 'justify-content': ['justify-content', 'place-content'], 'align-items': ['align-items', 'place-items'],
  }
  /** 插件自己塞进页面的 <style>（隐藏滚动条、深色预览抄出来的那份）：不是源码里的，不能当本页规则写回 */
  const ownSheet = (own) => !!(own && own.getAttribute && (own.hasAttribute('data-dsh-design') || own.id === '__dsh_design_dark__'))
  /**
   * 每项样式（STYLE_KEYS）现在由哪条规则决定：按 !important、优先级、先后挑出胜出的那条，
   * 给 { sel, href, n }（n：同一份样式表里同样选择器的第几条，服务端按它在源码里找行号）；
   * 元素上的行内 style 盖过它就是 { inline: true, ...被盖过的那条 }。只看生效的 @media；层（@layer）不细算。
   * keys 默认是调样式面板那几项；体检找原因时只问一项（如 margin-top）。
   * 规则写在这一页自己的 <style> 里：带 page: true（右侧栏的「本页同类 N 处」写回这一屏的 HTML）。
   * raw：给了就把胜出的那条（行内的优先）原样写法填进去（宽高要知道写的是 auto / 100% 还是像素，计算值看不出来）
   */
  function rulesOf(el, keys = STYLE_KEYS, raw = null) {
    const best = {}
    let order = 0
    // maybe：在 @layer / @container 这类没细算的块里，结论只是「大概」
    const scan = (rules, href, counts, active, maybe, page) => {
      for (const r of rules) {
        if (r.cssRules && !r.selectorText) {
          let on = active
          let unsure = maybe
          if (r.media) on = on && matchMedia(r.media.mediaText).matches
          else if (typeof CSSSupportsRule !== 'undefined' && r instanceof CSSSupportsRule) on = on && CSS.supports(r.conditionText)
          else unsure = true
          scan(r.cssRules, href, counts, on, unsure, page)
          continue
        }
        if (!r.style || !r.selectorText) continue
        const n = counts.get(r.selectorText) || 0
        counts.set(r.selectorText, n + 1)
        order++
        if (!active) continue
        let spec = -1
        for (const part of splitList(r.selectorText)) {
          try { if (el.matches(part)) spec = Math.max(spec, specOf(part)) } catch { /* 浏览器不认的选择器 */ }
        }
        if (spec < 0) continue
        for (const k of keys) {
          for (const L of LONGHANDS[k] || [k]) {
            if (!r.style.getPropertyValue(L)) continue
            const imp = r.style.getPropertyPriority(L) === 'important'
            const b = best[k]
            if (!b || imp > b.imp || (imp === b.imp && (spec > b.spec || (spec === b.spec && order >= b.order)))) best[k] = { sel: r.selectorText, href, n, imp, spec, order, maybe, page, raw: r.style.getPropertyValue(k) }
            break
          }
        }
      }
    }
    // 页面里的几段 <style> 合起来数（服务端在整个 HTML 里按第几条找）；外链的样式表各数各的（同一个文件引了两次也不累加）
    const countsOf = new Map()
    for (const sheet of document.styleSheets) {
      const mq = sheet.media && sheet.media.mediaText
      const active = !sheet.disabled && (!mq || matchMedia(mq).matches) // media="print" 或 disabled 不生效
      let rules
      try { rules = sheet.cssRules } catch { continue }
      const href = sheetHref(sheet)
      const own = sheet.ownerNode
      const external = !!sheet.href || !!(own && own.getAttribute && own.getAttribute('data-href'))
      // 非生效的本页 <style>：不参与胜出，但照样累加选择器序号 n，与服务端 core.js ruleAt 全文件计数保持一致
      if (!active) {
        if (!external && !ownSheet(own)) {
          if (!countsOf.has(href)) countsOf.set(href, new Map())
          scan(rules, href, countsOf.get(href), false, false, true)
        }
        continue
      }
      // 插件自己塞的：照样参与比谁胜出，但另外数、标成「大概」（右侧栏不拿它去写回）
      if (ownSheet(own)) { scan(rules, href, new Map(), true, true, false); continue }
      if (!external && !countsOf.has(href)) countsOf.set(href, new Map())
      scan(rules, href, external ? new Map() : countsOf.get(href), true, false, !external)
    }
    const out = {}
    const shares = new Map() // 同一条规则管好几项：同类数一遍就够
    for (const k of keys) {
      const b = best[k]
      const inl = (LONGHANDS[k] || [k]).find((L) => el.style.getPropertyValue(L))
      if (!shares.has(b && b.sel)) shares.set(b && b.sel, b && b.sel.length <= 200 && keys === STYLE_KEYS ? sharedOf(el, b.sel) : null)
      const sh = shares.get(b && b.sel)
      const share = sh ? { cls: sh.cls, cnt: sh.cnt, uni: sh.uni, sig: sh.sig } : {}
      const pg = b && b.page && !b.maybe ? { page: true } : {}
      // imp：现在生效的这个值带 !important（行内的、规则的都算）：预览和保存都照样带，不然第二次调同一个元素会被规则盖回去
      const inlImp = !!inl && el.style.getPropertyPriority(inl) === 'important'
      if (inl && (!b || !b.imp || inlImp)) out[k] = { inline: true, ...(b ? { sel: clip(b.sel, 200), href: b.href, n: b.n, ...share, ...pg, ...(b.maybe ? { maybe: true } : {}) } : {}), ...(inlImp ? { imp: true } : {}) }
      else if (b) out[k] = { sel: clip(b.sel, 200), href: b.href, n: b.n, ...share, ...pg, ...(b.maybe ? { maybe: true } : {}), ...(b.imp ? { imp: true } : {}) }
      if (raw) raw[k] = inl && (!b || !b.imp || inlImp) ? el.style.getPropertyValue(k) : b ? b.raw || '' : ''
    }
    return out
  }

  /** 面板上的几项读哪个计算值（简写读上边 / 左上那一项） */
  const COMPUTED_OF = { background: 'background-color', 'border-radius': 'border-top-left-radius', 'border-width': 'border-top-width', 'border-style': 'border-top-style', 'border-color': 'border-top-color' }
  const MEDIA_TAG = /^(img|svg|video|canvas|picture|iframe|audio|object|embed)$/
  /** 右侧栏要的：名字、选择器、源码里怎么找到它（loc）、现在的几项样式、它们各来自哪条规则 */
  function styleInfo(el) {
    const cs = getComputedStyle(el)
    const tag = el.tagName.toLowerCase()
    const same = [...document.getElementsByTagName(tag)]
    const css = {}
    for (const k of STYLE_KEYS) css[k] = cs.getPropertyValue(COMPUTED_OF[k] || k)
    // 新版 Chrome 有时把 flex-start / flex-end 报成 flow-start / flow-end：面板按写法认，统一成 flex-*
    for (const k of ['justify-content', 'align-items']) css[k] = String(css[k] || '').replace(/\bflow-(start|end)\b/g, 'flex-$1')
    const raw = {}
    const rules = rulesOf(el, STYLE_KEYS, raw)
    // 宽高：计算值永远是像素，看不出写的是「自动」还是「填满」；照写法给（没写就是 auto），像素另外给（面板「像素」那一档的起点）
    for (const k of ['width', 'height']) css[k] = /^[\w\s#%.,()+-]{1,80}$/.test(raw[k] || '') ? raw[k].trim() : 'auto'
    const r = el.getBoundingClientRect()
    return {
      name: nameOf(el),
      selector: cssPath(el),
      text: textOf(el),
      loc: { sig: editSig, pickedAt: Date.now(), tag, n: same.indexOf(el), total: same.length, id: el.getAttribute('id') || '', cls: [...el.classList] },
      css,
      vars: varsOf(el),
      rules,
      gradient: cs.backgroundImage !== 'none',
      // 面板按元素类型展开：flex / grid 容器、图片视频这类、有没有自己的字
      layout: /flex/.test(cs.display) ? 'flex' : /grid/.test(cs.display) ? 'grid' : '',
      isMedia: MEDIA_TAG.test(tag),
      hasText: [...el.childNodes].some((x) => x.nodeType === 3 && /\S/.test(x.nodeValue || '')),
      box: { width: Math.round(r.width), height: Math.round(r.height) },
    }
  }

  /** 读文件里的样子：这个元素正套着调样式的预览时，先撤掉预览再量，量完放回去（关掉过渡，免得量到动画中间的值、放回时闪一下） */
  function baseInfo(el) {
    if (!el || el !== styleEl) return styleInfo(el)
    const cur = el.getAttribute('style')
    if (cur === styleOrig) return styleInfo(el)
    const still = () => el.style.setProperty('transition', 'none', 'important')
    try {
      styleRevert()
      still()
      return styleInfo(el)
    } finally {
      if (cur === null) el.removeAttribute('style')
      else el.setAttribute('style', cur)
      still()
      void getComputedStyle(el).fontSize
      if (cur === null) el.removeAttribute('style')
      else el.setAttribute('style', cur)
    }
  }

  function styleRevert() {
    if (!styleEl) return
    if (styleOrig === null) styleEl.removeAttribute('style')
    else styleEl.setAttribute('style', styleOrig)
  }

  // 同类一起改时预览也套在同类别的元素上（不然拖着只看见选中的那一个在变）：[[元素, 原来的 style 属性]]
  let shareEls = []
  function shareRevert() {
    for (const [x, o] of shareEls) {
      if (o === null) x.removeAttribute('style')
      else x.setAttribute('style', o)
    }
    shareEls = []
  }

  function styleSelect(el) {
    if (el === styleEl) return
    shareRevert()
    styleRevert()
    styleEl = el
    styleOrig = el ? el.getAttribute('style') : null
    if (el) pin(null, el, nameOf(el))
    else unpin()
  }

  /** css：属性 → 值（这次一共改了哪些）；每次从原样重来，去掉的那项就回去了 */
  let styleImpEl = null
  let styleImp = new Set()
  function styleApply(css, share = '') {
    shareRevert()
    if (!styleEl) return
    styleRevert()
    // 胜出的规则带 !important（行内没带）：预览也带上，不然拖了看不出变化（保存时右侧栏一样带）
    if (styleImpEl !== styleEl) {
      styleImpEl = styleEl
      let r = {}
      try { r = rulesOf(styleEl) } catch { r = {} }
      styleImp = new Set(Object.keys(r).filter((k) => r[k] && r[k].imp))
    }
    const entries = Object.entries(css || {}).filter(([k, v]) => STYLE_KEYS.includes(k) && typeof v === 'string' && v)
    if (entries.length && typeof share === 'string' && share && share.length <= 400) {
      let list = []
      try { list = [...document.querySelectorAll(share)] } catch { list = [] }
      shareEls = list.filter((x) => x !== styleEl && !(x.closest && x.closest('[data-dsh-design]'))).slice(0, 400).map((x) => [x, x.getAttribute('style')])
    }
    for (const [k, v] of entries) {
      const pr = styleImp.has(k) ? 'important' : ''
      styleEl.style.setProperty(k, v, pr)
      for (const [x] of shareEls) x.style.setProperty(k, v, pr)
    }
    placePin()
  }

  /** 收起选取层，不通知右侧栏（模式是右侧栏自己切的） */
  function quietStop() {
    if (!picking) return
    picking = false
    removeEventListener('keydown', onKey, true)
    for (const event of ['click','submit','auxclick']) removeEventListener(event, blockActivation, true)
    unmount()
  }

  /** 右侧栏说选哪个（新载的一帧、换了一屏）：已经选着一个对得上的就不动 */
  function onStyleSel(selector) {
    if (!styleOn) return
    let el = null
    try {
      if (selector && styleEl && styleEl.isConnected && styleEl.matches(selector)) return
      el = selector ? document.querySelector(selector) : null
    } catch { el = null }
    styleSelect(el)
  }

  function setStyleMode(on) {
    if (on === styleOn) return
    if (on) {
      if (textEdit) setTextEdit(false)
      quietStop()
      styleOn = true
      start(false)
    } else {
      styleOn = false
      styleSelect(null)
      quietStop()
    }
  }

  // ── 直接改字：点一下文字就地改，回车写回文件 ─────────────────────────────────
  //
  // 改的是指针下面那一个文字节点（临时包一层可编辑的 span）。写回源码靠「这段文字 + 它是第几次出现」：
  // 按文档顺序数前面的文字节点里这段文字出现过几次，服务端在 HTML 的文字部分里数到同一处替换。

  const normWs = (x) => String(x || '').replace(/[\s\u00a0]+/g, ' ').trim()
  const NO_TEXT = /^(SCRIPT|STYLE|TEXTAREA|NOSCRIPT|TEMPLATE|TITLE)$/
  let textEdit = false
  // 模拟数据（mock.js）问：选取、改字、调样式开着时点页面是在选东西，别改数据
  try { Object.defineProperty(window, '__ddpBusy', { value: () => picking || textEdit || styleOn, configurable: true }) } catch { /* 页面占了 */ }
  let editUi = null
  let editing = null // { span, node, before, nth }
  // 正在改的那段字上面的小标签：元素类型和字号（和右侧栏灵动条上的按键提示一起看）
  const ED_TX = {
    zh: { h: '标题', p: '正文', button: '按钮', a: '链接', label: '标签', li: '列表', text: '文字' },
    en: { h: 'Heading', p: 'Body', button: 'Button', a: 'Link', label: 'Label', li: 'List', text: 'Text' },
  }

  function countIn(hay, needle) {
    if (!needle) return 0
    let n = 0
    for (let i = hay.indexOf(needle); i >= 0; i = hay.indexOf(needle, i + needle.length)) n++
    return n
  }

  /** 这个文字节点前面（文档顺序），同样的文字一共出现过几次 */
  function nthOf(node, want) {
    let n = 0
    const walker = document.createTreeWalker(document.documentElement, NodeFilter.SHOW_TEXT)
    for (let t = walker.nextNode(); t; t = walker.nextNode()) {
      if (t === node) return n
      const p = t.parentElement
      if (!p || NO_TEXT.test(p.tagName)) continue
      n += countIn(normWs(t.data), want)
    }
    return n
  }

  /** 指针下面的文字节点（有字的） */
  function textAt(x, y) {
    let node = null
    if (document.caretRangeFromPoint) {
      const r = document.caretRangeFromPoint(x, y)
      node = r && r.startContainer
    } else if (document.caretPositionFromPoint) {
      const c = document.caretPositionFromPoint(x, y)
      node = c && c.offsetNode
    }
    if (!node || node.nodeType !== 3 || !normWs(node.data)) return null
    const p = node.parentElement
    if (!p || NO_TEXT.test(p.tagName) || (editUi && editUi.host.contains(p))) return null
    // 指针确实落在这段字上（不是行尾的空白处）
    const range = document.createRange()
    range.selectNodeContents(node)
    const hit = [...range.getClientRects()].some((rc) => x >= rc.left - 2 && x <= rc.right + 2 && y >= rc.top - 2 && y <= rc.bottom + 2)
    return hit ? node : null
  }

  function editMount(hint) {
    if (editUi) return
    const hostEl = document.createElement('dsh-design-edit')
    hostEl.style.setProperty('--k', K)
    const root = hostEl.attachShadow({ mode: 'closed' })
    root.innerHTML = `<style>:host{all:initial}
.box{position:fixed;z-index:2147483646;pointer-events:none;display:none;border-radius:3px;border:calc(1.5px * var(--k, 1)) dashed #4fa8ff;background:rgba(79,168,255,.07)}
.tag{position:fixed;z-index:2147483647;pointer-events:none;display:none;align-items:center;gap:4px;height:18px;padding:0 7px 0 5px;border-radius:6px;transform:translateY(-100%) scale(var(--k, 1));transform-origin:0 100%;
background:linear-gradient(100deg,#a594ff,#5ec8f2 55%,#67e0c3);color:#0b1020;font:600 11px/18px -apple-system,system-ui,sans-serif;white-space:nowrap;box-shadow:0 4px 14px rgba(40,90,200,.28);animation:tg .22s cubic-bezier(.2,.8,.2,1) both}
.tag svg{width:11px;height:11px}
@keyframes tg{from{opacity:0;transform:translateY(calc(-100% + 4px)) scale(var(--k, 1))}}
@media (prefers-reduced-motion:reduce){.tag{animation:none}}
.hint{position:fixed;left:50%;top:10px;transform:translateX(-50%) scale(var(--k, 1));transform-origin:50% 0;z-index:2147483647;pointer-events:none;padding:6px 12px;border-radius:999px;
background:rgba(20,20,22,.86);color:#e8e8ea;font:12px/18px -apple-system,system-ui,sans-serif;white-space:nowrap;box-shadow:0 4px 16px rgba(0,0,0,.25)}</style>
<div class="box"></div><div class="tag"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M5 6h14M12 6v13"/></svg><span></span></div><div class="hint">${uiLang === 'en' ? 'Click text to edit. Enter saves, Esc exits.' : '点文字直接改，回车保存，Esc 退出'}</div>`
    editUi = { host: hostEl, box: root.querySelector('.box'), hint: root.querySelector('.hint'), tag: root.querySelector('.tag') }
    // 用了组件的屏（#30）：改的字不直接写文件、交给模型改——一进来就说清楚（不管之前看没看过提示）
    // 右侧栏自己有提示条（hint=false）时这里不再挂一条：组件的事由右侧栏那条说（editing 带 comp）
    if (!hint) editUi.hint.style.display = 'none'
    else if (usesComps()) editUi.hint.textContent = uiLang === 'en' ? 'This screen uses components. The model applies your text edits. Esc exits.' : '这屏用了组件，改的字会交给模型去改，Esc 退出'
    document.documentElement.appendChild(hostEl)
  }

  function editUnmount() {
    if (editUi) editUi.host.remove()
    editUi = null
  }

  function editBox(node) {
    if (!editUi) return
    if (!node) { editUi.box.style.display = 'none'; return }
    const range = document.createRange()
    range.selectNodeContents(node)
    const r = range.getBoundingClientRect()
    Object.assign(editUi.box.style, { display: 'block', left: r.left - 3 + 'px', top: r.top - 2 + 'px', width: r.width + 6 + 'px', height: r.height + 4 + 'px' })
  }

  /** 正在改的字上面挂标签（span 为空就收起）；滚动时跟着挪 */
  function editTag(span) {
    if (!editUi) return
    const tg = editUi.tag
    if (!span || !span.isConnected) { tg.style.display = 'none'; return }
    const el = span.parentElement || span
    const tx = ED_TX[uiLang] || ED_TX.zh
    const tn = el.closest('h1,h2,h3,h4,h5,h6,button,a,label,li,p')
    const kind = !tn ? tx.text : /^H\d$/.test(tn.tagName) ? tx.h : tx[tn.tagName.toLowerCase()] || tx.text
    const cs = getComputedStyle(el)
    tg.querySelector('span').textContent = `${kind} ${Math.round(parseFloat(cs.fontSize) || 0)}px`
    const r = span.getBoundingClientRect()
    Object.assign(tg.style, { display: 'flex', left: Math.max(2, r.left - 3) + 'px', top: Math.max(20 * K, r.top - 5) + 'px' })
  }
  function onEditScroll() { if (editing) editTag(editing.span) }

  function onEditMove(e) {
    if (!textEdit || editing) return
    editBox(textAt(e.clientX, e.clientY))
  }

  function onEditClick(e) {
    if (!textEdit) return
    if (editing && editing.span.contains(e.target)) return
    e.preventDefault()
    e.stopPropagation()
    if (editing) { finishEdit(true); return }
    const node = textAt(e.clientX, e.clientY)
    if (node) beginEdit(node)
  }

  function beginEdit(node) {
    const before = normWs(node.data)
    const nth = nthOf(node, before)
    const span = document.createElement('span')
    span.setAttribute('data-dsh-edit', '')
    span.style.cssText = 'outline:calc(1.5px * var(--dsh-k, 1)) solid #4fa8ff;outline-offset:3px;border-radius:3px;cursor:text;caret-color:#4fa8ff;box-shadow:0 0 0 calc(5px * var(--dsh-k, 1)) rgba(79,168,255,.14)'
    span.style.setProperty('--dsh-k', K)
    try { span.contentEditable = 'plaintext-only' } catch { span.contentEditable = 'true' }
    if (span.contentEditable !== 'plaintext-only') span.contentEditable = 'true'
    node.parentNode.insertBefore(span, node)
    span.appendChild(node)
    editing = { span, node, before, nth, raw: node.data }
    editBox(null)
    editTag(span)
    post({ type: 'editing', on: true, ...(usesComps() ? { comp: true } : {}) })
    span.focus()
    const sel = getSelection()
    const range = document.createRange()
    range.selectNodeContents(span)
    sel.removeAllRanges()
    sel.addRange(range)
    const comp = usesComps() && span.closest('[data-dsh-c]')
    editing.source = { sig: editSig, before, nth, href: here(), ...(comp ? { comp: String(comp.getAttribute('data-dsh-c') || '').slice(0, 64) } : {}) }
    span.addEventListener('input', () => { if (editing?.span === span) post({ type: 'editDraft', ...editing.source, after: normWs(span.innerText) }) })
    span.addEventListener('blur', () => finishEdit(true), { once: true })
  }

  /** 收尾：save=true 且改了就报给右侧栏；页面上先换成新字（文件改完会自己刷新） */
  function finishEdit(save) {
    const ed = editing
    if (!ed) return
    editing = null
    editTag(null)
    const after = normWs(ed.span.innerText)
    const text = document.createTextNode(save && after ? ed.raw.replace(ed.raw.trim(), after) : ed.raw)
    if (ed.span.parentNode) ed.span.parentNode.replaceChild(text, ed.span)
    if (save && after && after !== ed.before) post({ type: 'edited', ...ed.source, after })
    post({ type: 'editing', on: false })
  }

  function onEditKey(e) {
    if (!textEdit) return
    if (e.isComposing || e.keyCode === 229) return // 输入法还在选字：回车选词、Esc 取消组字都归输入法，别提前保存 / 丢掉这次改字
    if (editing) {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); finishEdit(true) }
      else if (e.key === 'Escape') { e.preventDefault(); finishEdit(false) }
      return
    }
    if (e.key === 'Escape') { e.preventDefault(); post({ type: 'editDone' }) }
  }

  function setTextEdit(on, hint = true) {
    if (on === textEdit) return
    if (on && styleOn) setStyleMode(false)
    textEdit = on
    if (on) {
      editMount(hint)
      document.documentElement.style.setProperty('cursor', 'text')
      addEventListener('mousemove', onEditMove, true)
      addEventListener('click', onEditClick, true)
      addEventListener('keydown', onEditKey, true)
      addEventListener('scroll', onEditScroll, true)
    } else {
      finishEdit(true)
      document.documentElement.style.removeProperty('cursor')
      removeEventListener('mousemove', onEditMove, true)
      removeEventListener('click', onEditClick, true)
      removeEventListener('keydown', onEditKey, true)
      removeEventListener('scroll', onEditScroll, true)
      editUnmount()
    }
  }

  // ── 屏与屏之间的跳转（画布上画连线、演示时点得动）────────────────────────────
  // 认这几种写法：<a href="detail.html">、data-href / data-to、onclick="location.href='detail.html'"
  const LINK_JS = /(?:location(?:\.href)?\s*=\s*|location\.(?:assign|replace)\(\s*)['"]([^'"]+)['"]/
  const MAX_LINKS = 60

  // 一页多状态（#30）：<html data-state="paid">，地址 order.html?state=paid 打开那个状态。状态名只认这种写法（和 serve.js 设状态的那段一样）
  const STATE_RE = /^[A-Za-z0-9_-]{1,32}$/
  const stateOfUrl = (u) => { const s = u.searchParams.get('state'); return s && STATE_RE.test(s) ? s : '' }
  const curState = () => document.documentElement.getAttribute('data-state') || ''
  /** 现在是不是在写了的状态里、又不是默认（第一个）那个 */
  const offDefault = () => { const d = declaredStates(); const c = curState(); return !!c && d.length > 0 && d.includes(c) && c !== d[0] }
  /** 这页 <meta name="dsh-states"> 里写了哪几个状态（不到两个当没写；和 states.js 的 parseStates 一个规矩） */
  const declaredStates = () => {
    const m = document.querySelector('meta[name="dsh-states"]')
    const out = []
    for (const part of String((m && m.getAttribute('content')) || '').split(/[,，;；\n]+/)) {
      const x = /^\s*([A-Za-z0-9_-]{1,32})/.exec(part)
      if (x && !out.includes(x[1])) out.push(x[1])
      if (out.length >= 8) break
    }
    return out.length >= 2 ? out : []
  }

  /** 这个元素点了去哪：{ path, state, back }；不是跳页的给 null。
   *  path：同一个站点的哪一页；state：带了 ?state= 就是那个状态；同一页换个状态也算跳（返回能退回来）。
   *  back：写了 data-back（返回上一屏：试用、远程看按走过的路退一步，没得退才去 href） */
  function linkTo(el) {
    let raw = el.getAttribute('href') || el.getAttribute('data-href') || el.getAttribute('data-to') || ''
    if (!raw && el.hasAttribute('onclick')) {
      const m = LINK_JS.exec(el.getAttribute('onclick') || '')
      if (m) raw = m[1]
    }
    raw = raw.trim()
    const back = el.hasAttribute('data-back')
    if (!raw || raw.startsWith('#') || /^(javascript|mailto|tel|sms|data):/i.test(raw)) return back ? { path: '', state: '', back } : null
    let u
    try { u = new URL(raw, here()) } catch { return back ? { path: '', state: '', back } : null }
    const me = hereUrl()
    if (u.origin !== me.origin) return back ? { path: '', state: '', back } : null
    let state = stateOfUrl(u)
    // 同一页：换个这页写了的状态算跳（没写的：老页面自己拿 ?state= 当参数，和以前一样当本页链接）；
    // 在别的状态里点指着本页、不带状态也不带锚点的链接（href="order.html"）= 回默认状态，也算跳
    // 回默认状态只认什么参数都不带的（?page=2 这种是页面自己的参数，照常当本页链接）
    if (u.pathname === me.pathname) {
      if (state && !declaredStates().includes(state)) state = ''
      // 状态跟着模拟数据走的页：「回默认」= 去掉点名的状态、回到跟着数据——地址里点名了才算跳，没点名（已经跟着数据）当本页链接
      const follow = !!document.querySelector('meta[name="dsh-states"][data-mock]')
      if (state ? state === curState() : u.search || u.hash || /#$/.test(raw) || (follow ? !declaredStates().includes(me.searchParams ? stateOfUrl(me) : '') : !offDefault())) return back ? { path: '', state: '', back } : null
    }
    let path = u.pathname
    try { path = decodeURIComponent(u.pathname) } catch { /* 原样 */ }
    // more：除了 state 还带了别的参数（?state=paid&page=2）
    return { path, state, back, hash: u.hash, more: [...u.searchParams.keys()].some((k) => k !== 'state') }
  }

  const LINK_SEL = 'a[href], [data-href], [data-to], [onclick]'

  /** 页面里跳到别的屏的地方：路径 + 在视口里的位置（画布上从这里画一条线到那一屏）
   *  shown：只要这会儿露在外面的（画布连线用；导出、交接要全部） */
  /** 这个元素跟着哪条挪到底部的栏走：往上找，先碰到别的 fixed 就是它自己定位，不跟栏走 */
  function barDyOf(el, bars) {
    for (let a = el; a && a.nodeType === 1; a = a.parentElement) {
      if (bars.has(a)) return bars.get(a)
      if (getComputedStyle(a).position === 'fixed') return undefined
    }
    return undefined
  }

  function linksOf(shown, bars) {
    const out = []
    const seen = new Set()
    for (const el of document.querySelectorAll(LINK_SEL)) {
      if (out.length >= MAX_LINKS) break
      if (host && host.contains(el)) continue
      const lk = linkTo(el)
      const p = lk ? lk.path : ''
      if (!p) continue
      const r = el.getBoundingClientRect()
      if (r.width < 2 || r.height < 2) continue
      const cs = getComputedStyle(el)
      // 正在播动画（生成动画、页面自己的淡入）的按钮这会儿透明度是 0，但它是看得见的按钮
      const moving = typeof el.getAnimations === 'function' && el.getAnimations().length > 0
      if (cs.visibility === 'hidden' || cs.display === 'none' || (!moving && Number(cs.opacity) === 0)) continue
      // 被固定的底栏 / 顶栏盖住的按钮（滚到它下面了）看不见，画布上别从它出线
      const top = shown ? document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) : null
      if (top && top !== el && !el.contains(top) && !(host && host.contains(top))) continue
      const k = p + '?' + lk.state + '|' + Math.round(r.left / 8) + '|' + Math.round(r.top / 8)
      if (seen.has(k)) continue
      seen.add(k)
      const text = clip(String(el.innerText || el.getAttribute('aria-label') || el.getAttribute('title') || '').replace(/\s+/g, ' ').trim(), 24)
      const barDy = bars && bars.size ? barDyOf(el, bars) : undefined
      out.push({ path: p, x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height), text, ...(barDy === undefined ? null : { barDy }), ...(lk.state ? { state: lk.state } : null) })
    }
    return out
  }

  // DSH（Electron）里跨源 iframe 刚载完时视口可能还是 0×0，尺寸稍后才到：
  // 先报一次，尺寸变了 / 过一会儿再算，位置不一样了就补报（画布连线跟着更新）
  let linkSig = ''
  let linkTimer = 0
  // 设计变量也一样：画幅变了（拖窄过了断点，手机宽度下的覆盖生效）来源可能跟着变，补报给右侧栏（试穿保存按它写）
  let tokSig = ''
  function firstTokens() {
    const tokens = tokensOf()
    tokSig = JSON.stringify(tokens.map((tk) => [tk.name, tk.href, tk.alias, tk.noTry]))
    return tokens
  }
  function firstLinks() {
    const links = linksOf(true)
    linkSig = JSON.stringify(links)
    addEventListener('resize', () => { clearTimeout(linkTimer); linkTimer = setTimeout(resendLinks, 120) })
    setTimeout(resendLinks, 600)
    return links
  }
  function resendLinks() {
    const links = linksOf(true)
    const sig = JSON.stringify(links)
    const tokens = tokensOf()
    // 只看来源变没变（值跟着试穿、拖滑块变，不算）
    const ts = JSON.stringify(tokens.map((tk) => [tk.name, tk.href, tk.alias, tk.noTry]))
    if (sig === linkSig && ts === tokSig) return
    linkSig = sig
    const withTokens = ts !== tokSig
    tokSig = ts
    post({ type: 'links', links, ...(withTokens ? { tokens } : {}) })
  }

  if (STRICT) {
    const offsite = (raw) => {
      const v = String(raw || '').trim()
      if (!v || v.startsWith('#')) return ''
      let u
      try { u = new URL(v, here()) } catch { return v.slice(0, 200) }
      return u.origin === hereUrl().origin ? '' : u.href.slice(0, 200)
    }
    addEventListener('click', (e) => {
      const a = e.target && e.target.closest ? e.target.closest('a[href], area[href]') : null
      if (!a) return
      const dl = a.hasAttribute('download')
      const out = offsite(a.getAttribute('href'))
      // 下载、开新窗口沙盒本来就不让；站外的地址这里直接挡（带 download 的按「下载」报）
      if (!out && !dl) return
      e.preventDefault()
      e.stopImmediatePropagation()
      post({ type: 'blocked', href: dl ? 'download' : out })
    }, true)
    if (window.navigation && typeof navigation.addEventListener === 'function') {
      navigation.addEventListener('navigate', (e) => {
        if (!e.cancelable || e.navigationType === 'traverse') return
        const out = offsite(e.destination && e.destination.url)
        if (!out && !e.downloadRequest) return
        e.preventDefault()
        post({ type: 'blocked', href: out || 'download' })
      })
    }
  }

  // 演示：点了跳页的地方，不在 iframe 里直接跳，告诉右侧栏换一屏（带过场动画）
  // 远程看也是：沙盒里的页面跳不过去（地址指着电脑本机），由右侧栏打包那一页换上来
  let interacting = false, historyKeys = false
  addEventListener('keydown', event => {
    if (parentWin && historyKeys && !editing && !demo && !event.defaultPrevented && window.__dshForwardHistoryKey?.(event)) event.preventDefault()
  })
  function leaveInteraction(event) {
    if (!interacting || !event.isTrusted || event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.keyCode === 229 ||
        event.target.closest?.('input, textarea, select, [contenteditable]:not([contenteditable=false]), dialog[open], [role=dialog]')) return
    event.preventDefault()
    post({ type:'leaveInteraction' })
  }
  addEventListener('keydown', leaveInteraction)
  let demo = false
  // 单看时点了「同一页换个状态」的链接（#30）：不在 iframe 里自己跳，告诉右侧栏换状态（屏名旁的「状态 ▾」跟着变）。
  // 右侧栏说了认这个（init 里 stateNav 是它让这一帧显示的那一页的路径）才拦：别的看法（对比、多尺寸）照常让页面自己跳；
  // 在这一帧里点链接去了别的页（单看时可以）：那页不归顶栏的状态菜单管，也让页面自己跳。
  // 没写 dsh-states、或者写的状态里没有这个的（老页面自己拿 ?state= 当筛选参数）：照常跳，不拦
  let stateNav = ''
  // 页面自己的点击处理先跑完（「没勾同意不让付款」会拦默认行为）：排到 window 上最后一个再看，拦了就随页面
  let stateWant = null
  /** 这个链接是不是本页换状态、交给右侧栏换：{ to, def, hash }；不是给 null。
   *  只认真的 <a href>（onclick / data-href 里的地址由页面自己的脚本决定跳不跳，猜不准就随页面），
   *  除了 state 还带别的参数的（?state=paid&page=2）也随页面——右侧栏换状态只认状态，别的参数会丢 */
  const stateLink = (el) => {
    // 开新窗口的（target="_blank"）随页面：不是在这一帧里换
    const l = el && el.isConnected && el.matches('a[href]') && !(el.target && el.target !== '_self') ? linkTo(el) : null
    let me = hereUrl().pathname
    try { me = decodeURIComponent(me) } catch { /* 原样 */ }
    if (!l || l.back || l.more || l.path !== me || me !== stateNav) return null
    const hash = /^#[^\s#]{1,200}$/.test(l.hash || '') ? l.hash : ''
    const d = declaredStates()
    // 状态跟着模拟数据走的页：不带状态的链接（「首页」）= 回到跟着数据——右侧栏点名过状态就去掉（clear），没点名就随页面自己跳；
    // 点名第一个状态（?state=第一个）才是点名，不是「回默认」
    if (document.querySelector('meta[name="dsh-states"][data-mock]')) {
      if (!l.state) { let had = ''; try { had = hereUrl().searchParams.get('state') || '' } catch { had = '' } return had && d.includes(had) ? { to: '', def: true, clear: true, hash } : null }
      return d.includes(l.state) ? { to: l.state, def: false, hash } : null
    }
    // 换到写了的某个状态；在别的状态里点指着本页、什么都不带的链接 = 回默认状态（顶栏的状态标签也跟着回去）
    const to = l.state || (offDefault() ? d[0] : '')
    if (!to || !d.includes(to)) return null
    return { to, def: to === d[0], hash }
  }
  const stateLast = (e) => {
    removeEventListener('click', stateLast)
    const w = stateWant
    stateWant = null
    if (!w || w.e !== e || e.defaultPrevented) return
    // 页面的点击处理跑完再看一遍（「去结算」点的时候才改 href）：按那时的地址
    const g = stateLink(w.el)
    if (!g) return
    e.preventDefault()
    // def：要的是默认状态（右侧栏没记默认那个的名字）；hash：链接里的锚点（order.html?state=paid#receipt），换好状态滚过去
    post({ type: 'stateGo', state: g.to, def: g.def, ...(g.clear ? { clear: true } : null), ...(g.hash ? { hash: g.hash } : null) })
  }
  // ── 演示手机类设计：鼠标按住拖 = 手指划 ──────────────────────────────────────
  // 电脑上试用手机 / 小程序 / 平板设计，人会按住左键上下拖（轮播左右拖），像在手机上划；原来只有滚轮 / 触控板滚得动。
  //   - 按下没挪够 5px：什么都不做（点卡片、单选标签、按钮、字母索引照旧）
  //   - 挪够了先定主方向（横 / 竖）。touch-action 不让这个方向（页面自己的轮播写了 pan-y）：不接管、不抓指针，事件原样给页面
  //   - 再在这个方向能滚的一串里（由里到外，遇到 overscroll-behavior: contain / none 就不往外传）挑第一块还有余地的，跟手 1:1 滚；
  //     门槛那 5px 不补（不一跳），其余的当下就滚（一下甩出 150px 的立刻滚 145px）。RTL、column-reverse 的负滚动范围照算
  //   - 拖的时候先关掉那块的平滑滚动和吸附（行内 scroll-behavior / scroll-snap-type 写成 !important），每一帧都跟手、不和强吸附打架
  //   - 松手按最后 80ms 的速度惯性滑行；吸附型的滑到离落点最近的吸附位（让浏览器自己挑），停稳了再把行内样式原样还回去。
  //     系统开了「减少动态效果」就不滑：自由滚动停在松手处，吸附型直接落到最近的吸附位
  //   - 拖过的这一下松手不算点击（不误开卡片）；滑行中按在滑着的那块上就停住（和手机一样），那一下也不算点击
  //   - 取消 / 失焦 / 切到后台：同步收干净（不起吸附动画）；拖着时滚轮 / 滚动键接手、页面自己滚了：让给它
  // 只用 w 上的东西（测试里给假的 window / document）
  function makeTouchDrag(w, gate) {
    const doc = w.document
    const MIN = 5 // 挪够这么多 px 才算拖
    const WIN = 80 // 松手速度按最后这么多 ms 算；最后一次挪动早于松手这么久 = 停住了再松的，不滑
    const VMAX = 8 // px/ms
    const FRAME = 1000 / 60
    const FREE = 0.94, FREE_STOP = 0.08 // 自由滚动：每 16.7ms 剩 94% 速度，慢到 0.08px/ms 停
    const SNAP = 0.92, SNAP_STOP = 0.16 // 吸附型利落一点（卡片翻页那种）
    const EAT_MS = 250
    // 这些上面按下不接管：输入框（选字、拖滑块）、页面自己的拖放、带控件的音视频。<label> <a> <button> 照接管（纸片集整张卡就是 <label>）
    const SKIP = 'input:not([type=radio]):not([type=checkbox]):not([type=button]):not([type=submit]):not([type=reset]):not([type=image]),' +
      'textarea,select,[contenteditable]:not([contenteditable=false]),[draggable=true],video[controls],audio[controls]'
    const KEEP_DRAG = '[draggable=true],input,textarea,[contenteditable]:not([contenteditable=false])'
    const SCROLLS = /^(auto|scroll|overlay)$/
    const CLIPS = /^(hidden|clip)$/
    const CONTAIN = /^(contain|none)$/
    const OURS = { 'scroll-behavior': 'auto', 'scroll-snap-type': 'none' } // 拖的时候写上去的（还的时候认这个：页面中途自己改了就留它的）
    // touch-action 按手指方向拆 4 位（pan-left = 内容往左滚 = 手指往右拖）
    const FR = 1, FL = 2, FD = 4, FU = 8, ALL = 15
    let on = false
    let press = null // 按着还没松：{ id, x0, y0, t0, lx, ly, x, y, mask, drag, dead, caught, pts }
    let ses = null // 正在接管的那块（拖着、或松手后在滑）：{ el, st, keep, bare, snap, ax, nx, ny, x, y, rx, ry, raf, moving }
    let eatUntil = 0
    const now = () => w.performance.now()
    const stamp = (e) => (e && typeof e.timeStamp === 'number' && e.timeStamp > 0 ? e.timeStamp : now())
    const root = () => doc.documentElement
    const se = () => doc.scrollingElement || doc.documentElement
    const css = (el) => { try { return el ? w.getComputedStyle(el) : null } catch { return null } }
    const elOf = (t) => (t && t.nodeType === 1 ? t : (t && t.parentElement) || null)
    const up = (el) => el.parentElement || (el.parentNode && el.parentNode.host) || null
    const clamp = (v, a, b) => Math.max(a, Math.min(b, v))
    const calm = () => { try { return !!(w.matchMedia && w.matchMedia('(prefers-reduced-motion: reduce)').matches) } catch { return false } }
    const hit = (path, sel) => path.some((el) => { try { return !!el.matches && el.matches(sel) } catch { return false } })
    const pans = (v) => {
      const s = String(v || 'auto')
      if (/auto|manipulation/.test(s)) return ALL
      return (/pan-(x|left)/.test(s) ? FR : 0) | (/pan-(x|right)/.test(s) ? FL : 0) | (/pan-(y|up)/.test(s) ? FD : 0) | (/pan-(y|down)/.test(s) ? FU : 0)
    }
    // 这个方向（d > 0：手指往右 / 往下）要哪一位；d = 0 两头都行
    const bit = (axis, d) => (axis === 'x' ? (d > 0 ? FR : d < 0 ? FL : FR | FL) : (d > 0 ? FD : d < 0 ? FU : FD | FU))

    /** 按下的地方（含 Shadow DOM 里、slot 进去的）由里到外的元素 */
    function pathOf(e) {
      const out = []
      let p = null
      try { p = typeof e.composedPath === 'function' ? e.composedPath() : null } catch { p = null }
      if (p) for (const n of p) if (n && n.nodeType === 1) out.push(n)
      if (!out.length) for (let el = elOf(e.target); el; el = up(el)) out.push(el)
      return out
    }

    // 滚动起点在「坐标大」那头（RTL 横向、column-reverse、vertical-rl……）时 scrollLeft / scrollTop 的范围是 [-max, 0]（Chrome / Safari / Firefox 现在都这样）。
    // 不在 0 上看正负就知道；停在 0 上按样式推：行内方向 rtl 反、块方向 *-rl 反，弹性盒主轴 reverse / 交叉轴 wrap-reverse 再翻一次（整页只看 <body> 的书写方向）
    function negOf(el, axis, c, page) {
      const v = axis === 'x' ? el.scrollLeft : el.scrollTop
      if (v < -0.5) return true
      if (v > 0.5) return false
      if (!c) return false
      const wm = String(c.writingMode || '')
      const vert = /^(vertical|sideways)/.test(wm)
      let inl = c.direction === 'rtl', blk = /-rl$/.test(wm)
      if (wm === 'sideways-lr') inl = !inl
      if (!page && /flex/.test(String(c.display || ''))) {
        const fd = String(c.flexDirection || ''), row = !/column/.test(fd), rev = /reverse/.test(fd), wrev = c.flexWrap === 'wrap-reverse'
        if (row ? rev : wrev) inl = !inl
        if (row ? wrev : rev) blk = !blk
      }
      return axis === 'x' ? (vert ? blk : inl) : (vert ? inl : blk)
    }
    const span = (el, axis) => Math.max(0, axis === 'x' ? el.scrollWidth - el.clientWidth : el.scrollHeight - el.clientHeight)
    const bounds = (el, axis, neg) => { const m = span(el, axis); return neg ? [-m, 0] : [0, m] }

    /** 按下的地方往上找能滚的：横、竖各一串（由里到外；overscroll-behavior 是 contain / none 的那块之后不再往外传），
     *  和这一下的 touch-action（照 Chrome：从按下的元素一路求交，算到最近一块能滚的为止；一直没有就算到 <html>） */
    function chainsAt(path) {
      const r = root(), b = doc.body, s = se()
      const rc = css(r)
      const rootVis = !rc || (rc.overflowX === 'visible' && rc.overflowY === 'visible')
      // <html> 两个方向都是 visible 时 <body> 的 overflow 归视口（body 自己不是滚动区）；不然 body 就是普通元素
      const bodyOwn = !!b && b !== s && !rootVis
      const X = [], Y = []
      let mask = ALL, sealed = false, endX = false, endY = false, top = false
      for (const el of path) {
        if (el === r || el === s || (el === b && !bodyOwn)) { top = true; break }
        const c = css(el)
        if (!c) continue
        if (!sealed) mask &= pans(c.touchAction)
        const sy = SCROLLS.test(c.overflowY), sx = SCROLLS.test(c.overflowX)
        const cy = sy && el.scrollHeight > el.clientHeight + 1
        const cx = sx && el.scrollWidth > el.clientWidth + 1
        if (cx || cy) sealed = true
        if (cy && !endY) Y.push({ el, neg: negOf(el, 'y', c) })
        if (cx && !endX) X.push({ el, neg: negOf(el, 'x', c) })
        // CSS Overscroll Behavior：任何滚动容器（含内容刚好一屏没溢出或 overflow:hidden 的）写了 contain / none 都挡住往外传；
        // 若里头原本没东西可滚，也记作零跨度边界块（zero:true，绝不改写它的 scrollTop/Left），确保在其上快甩仍吞掉误触点击
        if (!endY && (sy || c.overflowY === 'hidden') && CONTAIN.test(String(c.overscrollBehaviorY || ''))) {
          if (!cy && !Y.length) Y.push({ el, neg: false, zero: true })
          endY = true
        }
        if (!endX && (sx || c.overflowX === 'hidden') && CONTAIN.test(String(c.overscrollBehaviorX || ''))) {
          if (!cx && !X.length) X.push({ el, neg: false, zero: true })
          endX = true
        }
      }
      if (!top) return { x: X, y: Y, mask }
      if (!sealed) for (const el of [b, r]) { const c = el === r ? rc : css(el); if (c) mask &= pans(c.touchAction) }
      // 整页：视口的 overflow 是 hidden / clip 就不滚（纸片集开着名片详情时 <html> 锁了 overflow:hidden）。
      // 视口的 overflow 只看 <html>（两个方向都 visible 时才看 <body>），和 scrollingElement 是谁无关（怪异模式下它是 <body>）
      const vc = rootVis && b ? css(b) : rc
      const pc = css(b) || rc
      if (!endY && s.scrollHeight > s.clientHeight + 1 && !(vc && CLIPS.test(vc.overflowY))) Y.push({ el: s, neg: negOf(s, 'y', pc, true) })
      if (!endX && s.scrollWidth > s.clientWidth + 1 && !(vc && CLIPS.test(vc.overflowX))) X.push({ el: s, neg: negOf(s, 'x', pc, true) })
      return { x: X, y: Y, mask }
    }

    /** 过门槛：先定主方向，touch-action 不让就不接管（null）；再在那个方向的一串里挑第一块还有余地的 */
    function choose(p, dx, dy) {
      const horiz = Math.abs(dx) >= Math.abs(dy)
      let axis = horiz ? 'x' : 'y'
      if (!(p.mask & bit(axis, horiz ? dx : dy))) return null
      if (!p[axis].length) {
        // 这个方向上没东西可滚（竖着的页面上横着拖）：退到另一个方向（照样吞掉这下点击）；touch-action 也不让那个方向就不接管
        const o = horiz ? 'y' : 'x'
        if (!p[o].length || !(p.mask & bit(o, horiz ? dy : dx))) return null
        axis = o
      }
      const d = axis === 'x' ? dx : dy
      const room = (c) => {
        if (c.zero) return false
        const v = axis === 'x' ? c.el.scrollLeft : c.el.scrollTop
        const [lo, hi] = bounds(c.el, axis, c.neg)
        return d < 0 ? v < hi - 0.5 : d > 0 ? v > lo + 0.5 : hi > lo
      }
      const c = p[axis].find(room) || p[axis][0] // 里面那块到头了：交给外面还能滚的；都到头了就锁最里面那块（不动，但这下点击照样吞）
      const o = axis === 'x' ? 'y' : 'x'
      const twin = !c.zero && p[o][0] && p[o][0].el === c.el && !p[o][0].zero && (p.mask & bit(o, 0)) ? p[o][0] : null // 同一块两个方向都能滚：两个方向一起跟
      const neg = { [axis]: c.neg, [o]: twin ? twin.neg : false }
      const z = { [axis]: !!c.zero, [o]: false }
      return { el: c.el, ax: twin ? 'xy' : axis, nx: neg.x, ny: neg.y, zx: z.x, zy: z.y }
    }

    /** 接管一块：关掉平滑滚动和吸附（记下行内原样，还的时候一字不差）；零跨度边界块不动样式 */
    function take(el, ax, nx, ny, zx = false, zy = false) {
      const st = el === se() ? root() : el // 整页的平滑滚动、吸附写在 <html> 上
      const locked = (ax === 'x' && zx) || (ax === 'y' && zy)
      const c = locked ? null : css(st)
      const snap = !!c && !!c.scrollSnapType && c.scrollSnapType !== 'none'
      const keep = []
      const bare = !locked && !st.hasAttribute('style')
      if (!locked) {
        for (const k of snap ? ['scroll-behavior', 'scroll-snap-type'] : ['scroll-behavior']) {
          keep.push([k, st.style.getPropertyValue(k), st.style.getPropertyPriority(k)])
          st.style.setProperty(k, OURS[k], 'important')
        }
      }
      const x = el.scrollLeft, y = el.scrollTop
      return { el, st, keep, bare, snap, ax, nx, ny, zx, zy, x, y, rx: x, ry: y, raf: 0, moving: false }
    }
    const mine = (s, k) => { try { return s.st.style.getPropertyValue(k) === OURS[k] && s.st.style.getPropertyPriority(k) === 'important' } catch { return false } }
    function giveBack(s, k) {
      for (const [name, v, pr] of s.keep) {
        if ((k && name !== k) || !mine(s, name)) continue // 页面拖动中自己改过：留它的
        try { if (v) s.st.style.setProperty(name, v, pr); else s.st.style.removeProperty(name) } catch { /* 元素没了 */ }
      }
      if (!k && s.bare) { try { if (s.st.getAttribute('style') === '') s.st.removeAttribute('style') } catch { /* 元素没了 */ } }
    }
    /** 交还：停掉滑行，行内样式原样还回去 */
    function finish(s) {
      if (!s) return
      if (s.raf) { w.cancelAnimationFrame(s.raf); s.raf = 0 }
      s.moving = false
      if (ses === s) ses = null
      giveBack(s)
    }
    const put = (s, x, y) => {
      if (s.ax !== 'y' && !s.zx) { s.x = x; s.el.scrollLeft = x; s.rx = s.el.scrollLeft }
      if (s.ax !== 'x' && !s.zy) { s.y = y; s.el.scrollTop = y; s.ry = s.el.scrollTop }
    }
    // 别人动过（页面脚本、滚动条、滚动锚定、内容变短被浏览器夹回去）：现在的位置和上次写完读回来的对不上
    const stirred = (s) => (s.ax !== 'y' && !s.zx && Math.abs(s.el.scrollLeft - s.rx) > 0.5) || (s.ax !== 'x' && !s.zy && Math.abs(s.el.scrollTop - s.ry) > 0.5)
    const resync = (s) => { s.x = s.rx = s.el.scrollLeft; s.y = s.ry = s.el.scrollTop }
    const lim = (s) => {
      const [x0, x1] = s.zx ? [s.x, s.x] : bounds(s.el, 'x', s.nx)
      const [y0, y1] = s.zy ? [s.y, s.y] : bounds(s.el, 'y', s.ny)
      return { x0, x1, y0, y1 }
    }

    /** 吸附型：落点附近哪个吸附位（临时把吸附还回去、瞬间滚到落点让浏览器挑，读完关回去、滚回原处；同一帧里做完，看不到） */
    function snapAt(s, ex, ey) {
      const x0 = s.x, y0 = s.y
      if (!mine(s, 'scroll-snap-type')) return { x: x0, y: y0 } // 页面自己改了吸附：不量
      giveBack(s, 'scroll-snap-type')
      try {
        if (s.ax !== 'y') s.el.scrollLeft = ex
        if (s.ax !== 'x') s.el.scrollTop = ey
      } catch { /* 量不了就落在原处 */ }
      const to = { x: s.ax === 'y' ? x0 : s.el.scrollLeft, y: s.ax === 'x' ? y0 : s.el.scrollTop }
      s.st.style.setProperty('scroll-snap-type', OURS['scroll-snap-type'], 'important')
      put(s, x0, y0)
      return to
    }

    /** 松手：按速度滑（v：px/ms，正 = 往后滚） */
    function glide(s, vx, vy) {
      if (s.raf) { w.cancelAnimationFrame(s.raf); s.raf = 0 }
      if (s.ax === 'y') vx = 0
      if (s.ax === 'x') vy = 0
      if (stirred(s)) resync(s)
      if (calm()) { // 减少动态效果：不滑。吸附型直接落到最近的吸附位
        if (s.snap) { const to = snapAt(s, s.x, s.y); put(s, to.x, to.y) }
        finish(s)
        return
      }
      if (!s.snap) {
        const L0 = lim(s)
        if (s.zx || (vx < 0 && s.x <= L0.x0 + 0.5) || (vx > 0 && s.x >= L0.x1 - 0.5)) vx = 0
        if (s.zy || (vy < 0 && s.y <= L0.y0 + 0.5) || (vy > 0 && s.y >= L0.y1 - 0.5)) vy = 0
        if (Math.hypot(vx, vy) < FREE_STOP) { finish(s); return }
        let t = now()
        s.moving = true
        const step = (ts) => {
          s.raf = 0
          if (ses !== s) return
          if (!on || !gate() || stirred(s)) { finish(s); return } // 页面自己滚了：让给它
          const tt = typeof ts === 'number' ? ts : now()
          const dt = clamp(tt - t, 0, 64)
          t = Math.max(t, tt)
          const k = Math.pow(FREE, dt / FRAME)
          vx *= k
          vy *= k
          const L = lim(s)
          const wx = s.x + vx * dt, wy = s.y + vy * dt
          const nx = clamp(wx, L.x0, L.x1), ny = clamp(wy, L.y0, L.y1)
          if (nx !== wx) vx = 0 // 滚到头了
          if (ny !== wy) vy = 0
          put(s, nx, ny)
          if (Math.hypot(vx, vy) < FREE_STOP) { finish(s); return }
          s.raf = w.requestAnimationFrame(step)
        }
        s.raf = w.requestAnimationFrame(step)
        return
      }
      // 吸附型：照 0.92 衰减本该滑到哪（v × 16.7 / -ln 0.92 ≈ 200v），挑那附近的吸附位，缓出滑过去，起步速度接上松手的速度
      const fast = Math.hypot(vx, vy) >= SNAP_STOP
      const far = fast ? FRAME / -Math.log(SNAP) : 0 // 太慢的不往前推：就近吸
      const L = lim(s)
      const to = snapAt(s, clamp(s.x + vx * far, L.x0, L.x1), clamp(s.y + vy * far, L.y0, L.y1))
      const x0 = s.x, y0 = s.y, dx = to.x - x0, dy = to.y - y0
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) { put(s, to.x, to.y); finish(s); return }
      // easeOutCubic 起步速度 = 3 × 距离 / 时长：时长按松手速度定（接得上），没速度（或往反方向）按距离定
      const along = (d, v) => (d * v > 0 ? (3 * Math.abs(d)) / Math.abs(v) : 0)
      const fit = Math.max(along(dx, vx), along(dy, vy))
      const dur = fit ? clamp(fit, 180, 700) : 180 + Math.min(240, Math.hypot(dx, dy) * 1.6)
      const t0 = now()
      s.moving = fast
      const step = (ts) => {
        s.raf = 0
        if (ses !== s) return
        if (!on || !gate() || stirred(s)) { finish(s); return }
        const u = clamp(((typeof ts === 'number' ? ts : now()) - t0) / dur, 0, 1)
        const e = 1 - Math.pow(1 - u, 3)
        s.moving = (3 * Math.hypot(dx, dy) / dur) * (1 - u) * (1 - u) >= SNAP_STOP
        if (u >= 1) { put(s, to.x, to.y); finish(s); return }
        put(s, x0 + dx * e, y0 + dy * e)
        s.raf = w.requestAnimationFrame(step)
      }
      s.raf = w.requestAnimationFrame(step)
    }
    const settle = (s) => glide(s, 0, 0) // 没速度：自由滚动就停，吸附型落到最近的吸附位

    function velocity(p, t) {
      const pts = p.pts, last = pts[pts.length - 1]
      if (!last || t - last.t > WIN) return { x: 0, y: 0 }
      let i = pts.length - 1
      while (i > 0 && last.t - pts[i - 1].t <= WIN) i--
      if (last.t - pts[i].t < 8 && i > 0 && last.t - pts[i - 1].t <= WIN * 2) i-- // 窗口里只有一两个点：往前多取一个，别被抖动带偏
      const first = pts[i], dt = last.t - first.t
      if (dt <= 0) return { x: 0, y: 0 }
      return { x: clamp(-(last.x - first.x) / dt, -VMAX, VMAX), y: clamp(-(last.y - first.y) / dt, -VMAX, VMAX) }
    }
    /** 跟手：从上一个点挪到 (cx, cy)，按范围（含负的）夹住；单次连拖里内层到头、还有剩位移时顺着链交给外层还能滚的 */
    function drive(p, cx, cy) {
      let s = ses
      if (!s) return
      if (stirred(s)) resync(s) // 页面脚本 / 滚动条中途滚过：从现在的位置接着跟，不拽回去
      let mx = cx - p.lx, my = cy - p.ly
      p.lx = cx
      p.ly = cy
      const step = (ax, d) => {
        if (Math.abs(d) < 0.01) return 0
        const L = lim(s)
        const cur = ax === 'x' ? s.x : s.y
        const lo = ax === 'x' ? L.x0 : L.y0, hi = ax === 'x' ? L.x1 : L.y1
        const next = clamp(cur - d, lo, hi)
        if (ax === 'x') put(s, next, s.y)
        else put(s, s.x, next)
        return d - (cur - next) // 没吃掉的剩位移（同号）
      }
      let ax = s.ax, rem = 0
      if (s.ax === 'xy') {
        const rx = step('x', mx), ry = step('y', my)
        ax = Math.abs(ry) >= Math.abs(rx) ? 'y' : 'x'
        rem = ax === 'x' ? rx : ry
        const otherConsumed = Math.abs(ax === 'y' ? mx - rx : my - ry)
        if (Math.abs(rem) <= 0.5 || otherConsumed > 0.5) return
      } else {
        rem = step(ax, ax === 'x' ? mx : my)
        if (Math.abs(rem) <= 0.5) return
      }
      const chain = p[ax]
      let idx = chain.findIndex((c) => c.el === s.el)
      while (Math.abs(rem) > 0.5 && idx >= 0 && idx + 1 < chain.length) {
        let pick = -1
        for (let i = idx + 1; i < chain.length; i++) {
          const c = chain[i], [lo, hi] = bounds(c.el, ax, c.neg)
          const v = ax === 'x' ? c.el.scrollLeft : c.el.scrollTop
          if (rem < 0 ? v < hi - 0.5 : v > lo + 0.5) { pick = i; break }
        }
        if (pick < 0) break
        const next = chain[pick]
        finish(s)
        s = ses = take(next.el, ax, ax === 'x' ? next.neg : false, ax === 'y' ? next.neg : false)
        idx = pick
        rem = step(ax, rem)
      }
    }
    function track(p, t, x, y) {
      p.pts.push({ t, x, y })
      while (p.pts.length > 2 && t - p.pts[0].t > WIN * 2) p.pts.shift()
    }

    function listen(add) {
      const f = add ? w.addEventListener : w.removeEventListener
      f.call(w, 'pointermove', onMove, true)
      f.call(w, 'pointerup', onUp, true)
      f.call(w, 'pointercancel', onCancel, true)
    }
    function release(p) {
      const r = root()
      if (!r) return
      r.removeAttribute('data-dsh-dragging')
      try { if (r.hasPointerCapture && r.hasPointerCapture(p.id)) r.releasePointerCapture(p.id) } catch { /* 已经放了 */ }
    }
    /** 过 5px 门槛：进入拖动（move 和快甩直接到 up 两条路共用；touch-action 拒接返回 null） */
    function startDrag(p, cx, cy, t, capture) {
      const dx = cx - p.x0, dy = cy - p.y0
      if (Math.hypot(dx, dy) < MIN) return false
      const pick = choose(p, dx, dy)
      if (!pick) return null
      if (ses && ses.el === pick.el && !!ses.zx === !!pick.zx && !!ses.zy === !!pick.zy) { Object.assign(ses, { ax: pick.ax, nx: pick.nx, ny: pick.ny }); resync(ses) } // 滑行中按住接着拖同一块：接着用（样式还关着）
      else { finish(ses); ses = take(pick.el, pick.ax, pick.nx, pick.ny, pick.zx, pick.zy) }
      p.drag = true
      if (capture) {
        const r = root()
        r.setAttribute('data-dsh-dragging', '1')
        // 指针抓在 <html> 上：拖出设备屏幕（缩小显示的 iframe）也一直跟手；hover 不在卡片间乱跳
        try { r.setPointerCapture(p.id) } catch { /* 抓不了就靠 window 上的监听 */ }
      }
      // 门槛那 5px 不补（免得一跳），超出门槛的这一下就滚：一下甩出 150px 的立刻滚 145px，速度从按下那一刻算起
      if (pick.ax === 'xy') { const k = MIN / Math.hypot(dx, dy); p.lx = p.x0 + dx * k; p.ly = p.y0 + dy * k }
      else if (pick.ax === 'x') { p.lx = p.x0 + Math.sign(dx) * Math.min(MIN, Math.abs(dx)); p.ly = p.y0 }
      else { p.lx = p.x0; p.ly = p.y0 + Math.sign(dy) * Math.min(MIN, Math.abs(dy)) }
      p.pts = [{ t: p.t0, x: p.x0, y: p.y0 }]
      drive(p, cx, cy)
      track(p, t, cx, cy)
      return true
    }
    /** 按下这一下结束。up：真松手（拖过的按速度滑、吞掉这下点击）；lost：松手没收到（不滑、不吞，吸附型落位）；
     *  cancel：取消 / 失焦 / 切走 / 关了——同步收干净，不起吸附动画 */
    function endPress(e, how) {
      const p = press
      if (!p) return
      press = null
      listen(false)
      if (p.dead) { if (how === 'up') eatUntil = now() + EAT_MS; return } // 拖着被滚轮 / 键盘接手了：早交还了，松手那下点击照样吞
      if (!p.drag && how === 'up' && on && gate() && e && typeof e.clientX === 'number' && typeof e.clientY === 'number') {
        // 快甩时 pointermove 还没过门槛（甚至没来）、到松手坐标才跨过 5px：当下启拖、滚掉并吞掉点击
        const started = startDrag(p, e.clientX, e.clientY, stamp(e), false)
        if (started === null) { if (ses) settle(ses); return }
      }
      if (!p.drag) {
        // 只是点了一下：滑行中按住停下的那一下不算点击；停在半路的吸附型滑到最近的吸附位
        if (!ses) return
        if (how === 'cancel') { finish(ses); return }
        if (p.caught && how === 'up') eatUntil = now() + EAT_MS
        settle(ses)
        return
      }
      release(p)
      if (how === 'up') eatUntil = now() + EAT_MS
      if (!ses) return
      if (how === 'cancel') { finish(ses); return }
      let v = { x: 0, y: 0 }
      if (how === 'up') {
        const t = stamp(e)
        // 松手那一下离最后一次挪动还有一段（快甩时常见）：先补上再算速度（连拖切到外层后 ses 也会跟着更新）
        if (e && typeof e.clientX === 'number' && typeof e.clientY === 'number' && (e.clientX !== p.lx || e.clientY !== p.ly)) {
          drive(p, e.clientX, e.clientY)
          track(p, t, e.clientX, e.clientY)
        }
        v = velocity(p, t)
      }
      if (ses) glide(ses, v.x, v.y)
    }
    /** 过了门槛但不归我们管（touch-action）：放手，事件原样给页面 */
    function drop() {
      press = null
      listen(false)
      if (ses) settle(ses)
    }
    // 停掉一切：手上的、滑着的（失焦、切到后台）
    function halt() {
      if (press) endPress(null, 'cancel')
      if (ses) finish(ses)
    }

    function onDown(e) {
      eatUntil = 0 // 新的一下按下来了：上一下拖完要吞的 click 要么吞过了、要么不会来了
      if (press) endPress(null, 'lost') // 上一下的松手没收到
      const path = pathOf(e)
      const live = !!(ses && ses.raf)
      // 按在正滑着的那块里才算「按住停下」（那一下不算点击）；按在别处的按钮照常点得开
      const caught = live && ses.moving && (ses.el === se() || path.includes(ses.el))
      if (live) { w.cancelAnimationFrame(ses.raf); ses.raf = 0 } // 滑行中按下 = 停（和手机一样）
      const ok = on && gate() && e.button === 0 && e.pointerType === 'mouse' && e.isPrimary !== false && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey &&
        path.length > 0 && !hit(path, SKIP)
      const ch = ok ? chainsAt(path) : null
      if (!ch || !ch.mask || (!ch.x.length && !ch.y.length)) { if (ses) settle(ses); return } // 这里滚不了：点击原样放过去
      press = { id: e.pointerId, x0: e.clientX, y0: e.clientY, t0: stamp(e), lx: e.clientX, ly: e.clientY, x: ch.x, y: ch.y, mask: ch.mask, drag: false, dead: false, caught, pts: [] }
      listen(true)
    }
    function onMove(e) {
      const p = press
      if (!p || e.pointerId !== p.id) return
      if (typeof e.buttons === 'number' && !(e.buttons & 1)) { endPress(e, 'lost'); return } // 在窗口外松的手，没收到 pointerup
      if (p.dead) return
      if (!on || !gate()) { endPress(e, 'cancel'); return }
      const t = stamp(e)
      if (!p.drag) {
        const started = startDrag(p, e.clientX, e.clientY, t, true)
        if (started === null) drop() // 页面自己处理这个方向（轮播写了 touch-action: pan-y 等）：不抓指针、不吞点击
        return
      }
      if (!ses) return
      drive(p, e.clientX, e.clientY)
      track(p, t, e.clientX, e.clientY)
    }
    function onUp(e) { if (press && (e.pointerId == null || e.pointerId === press.id)) endPress(e, 'up') }
    function onCancel(e) { if (press && (e.pointerId == null || e.pointerId === press.id)) endPress(e, 'cancel') }
    function onBlur(e) { if (!e || !e.target || e.target === w) halt() }
    function onVis() { if (doc.visibilityState === 'hidden') halt() }
    // 滚轮 / 滚动键接手：立刻交还（吸附、平滑滚动照页面自己的）。拖着的时候也一样：这一下拖到此为止（不再跟手），松手那下点击照样吞
    function onTakeOver(e) {
      if (e && e.type === 'keydown' && !/^(Arrow|Page|Home$|End$| $)/.test(String(e.key || ''))) return
      const p = press
      if (p && p.drag && !p.dead) { p.dead = true; release(p) }
      if (ses) finish(ses)
    }
    // 图片、链接默认能拖出残影：拖着滚的时候不要（页面自己写了 draggable=true 的拖放、输入框里拖字照常；Shadow DOM 里的也认）
    function onDragStart(e) {
      if (!on || !gate()) return
      if (hit(pathOf(e), KEEP_DRAG)) return
      e.preventDefault()
    }
    // 拖完松手那一下 click（不管落在哪）吞掉：不误开卡片、不误点链接。一直挂着（最先挂上，排在别的 click 监听前），只在刚拖完的 250ms 里起作用。
    // 只认真点击：页面脚本在 pointerup 里自己 .click() 一下不算，不把这次机会用掉（不然后面那下真点击漏过去）
    w.addEventListener('click', (e) => {
      if (!eatUntil || !e.isTrusted) return
      const live = now() <= eatUntil
      eatUntil = 0
      if (!live) return
      e.preventDefault()
      e.stopImmediatePropagation()
    }, true)

    function set(v) {
      v = !!v
      if (v === on) return
      on = v
      const r = root()
      const f = v ? w.addEventListener : w.removeEventListener
      f.call(w, 'pointerdown', onDown, true)
      f.call(w, 'dragstart', onDragStart, true)
      f.call(w, 'wheel', onTakeOver, { capture: true, passive: true })
      f.call(w, 'keydown', onTakeOver, true)
      f.call(w, 'blur', onBlur)
      f.call(w, 'visibilitychange', onVis, true) // 冒泡到 window
      if (v) { if (r) r.setAttribute('data-dsh-touch', '1'); return }
      // 关了（退出演示、换成网页类）：手上的、滑着的全收掉，样式还回去
      const p = press
      press = null
      if (p) listen(false)
      if (r) {
        if (p && p.drag) { try { if (r.hasPointerCapture && r.hasPointerCapture(p.id)) r.releasePointerCapture(p.id) } catch { /* 已经放了 */ } }
        r.removeAttribute('data-dsh-dragging')
        r.removeAttribute('data-dsh-touch')
      }
      finish(ses)
      eatUntil = 0
    }
    return { set, on: () => on, busy: () => !!press || !!ses }
  }

  // 演示（试用）：显式页签 / 底栏或位于屏幕底部的 2–6 项导航条算切页签，不误伤顶部导航、面包屑和页脚；可点的东西按下去有真机那种轻按压
  const DEMO_TAB_SEL = '[role="tablist"], [role="tab"], .tabbar, .tab-bar, .tabs, .dock, .bottom-bar, .bottom-nav, .tab-nav, .pill-bar'
  function isDemoTab(el) {
    if (!el || !el.closest) return false
    if (el.closest(DEMO_TAB_SEL)) return true
    const nav = el.closest('nav, [role="navigation"], footer')
    if (!nav || !nav.getBoundingClientRect) return false
    const r = nav.getBoundingClientRect(), vh = innerHeight || document.documentElement.clientHeight || 0
    if (!vh || r.height <= 0 || r.height > 120 || r.top < vh * 0.72) return false
    const n = nav.querySelectorAll('a[href], button, [data-to], [data-href], [role="tab"]').length
    return n >= 2 && n <= 6
  }
  // 全包在 :where() 里（零优先级）：页面自己写了 transition / opacity 的照它的；按压用独立的 scale 属性，不覆盖页面自己的 transform
  const DEMO_HIT = ':where(html[data-dsh-demo]) :where(a[href],button,[data-to],[data-back],[data-href],[role="tab"],[role="button"]):where(:not(:disabled))'
  // 手机类（data-dsh-touch）：拖的时候不选中文字、不拖出图片 / 链接的残影（输入框照样能选字）；拖动中（data-dsh-dragging）整页抓手光标，
  // 按下那一项的轻按压收回去（手机上一划起来按压态就没了）
  const DEMO_DRAG = ':where(html[data-dsh-dragging]) :where(a[href],button,[data-to],[data-back],[data-href],[role="tab"],[role="button"])'
  const DEMO_TOUCH = DEMO_HIT + '{-webkit-tap-highlight-color:transparent;transition:scale 140ms cubic-bezier(.22,1,.36,1),opacity 120ms ease}' +
    DEMO_HIT + ':where(:active){scale:.968;opacity:.86}' +
    '@media (prefers-reduced-motion:reduce){' + DEMO_HIT + ':where(:active){scale:none;opacity:.8}}' +
    ':where(html[data-dsh-touch]){-webkit-user-select:none;user-select:none}' +
    ':where(html[data-dsh-touch]) :where(input,textarea,select,[contenteditable]:not([contenteditable=false])){-webkit-user-select:text;user-select:text}' +
    ':where(html[data-dsh-touch]) :where(img,a):where(:not([draggable="true"])){-webkit-user-drag:none}' +
    ':where(html[data-dsh-dragging]),:where(html[data-dsh-dragging]) *{cursor:grabbing!important}' +
    DEMO_DRAG + ':where(:active){scale:none;opacity:1}'
  let demoStyle = null
  // touch：手机 / 小程序 / 平板（右侧栏按设计类型给）——鼠标按住拖当手指划；网页 / 桌面不开（照常能选字）
  function setDemoMode(on, touch) {
    demo = on
    touchDrag.set(on && !!touch)
    const root = document.documentElement
    if (!root) return
    if (!on) { root.removeAttribute('data-dsh-demo'); return }
    root.setAttribute('data-dsh-demo', '1')
    if (demoStyle && demoStyle.isConnected) return
    demoStyle = document.createElement('style')
    demoStyle.setAttribute('data-dsh-design', 'demo')
    demoStyle.textContent = DEMO_TOUCH
    ;(document.head || root).appendChild(demoStyle)
  }
  addEventListener('click', (e) => {
    stateWant = null
    if (!stateNav || demo || HERE || picking || textEdit || styleOn || !parentWin) return
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
    const el = e.target && e.target.closest ? e.target.closest('a[href]') : null
    if (!el || !stateLink(el)) return
    stateWant = { e, el }
    removeEventListener('click', stateLast)
    addEventListener('click', stateLast)
  }, true)
  addEventListener('click', (e) => {
    if ((!demo && !HERE) || picking) return
    const el = e.target && e.target.closest ? e.target.closest(LINK_SEL + ', [data-back]') : null
    if (!el) return
    const l = linkTo(el)
    if (!l) {
      const raw = String(el.getAttribute('href') || '').trim()
      if (HERE && raw.startsWith('#')) { e.preventDefault(); jumpTo(raw) }
      // 原生画布的沙盒不放行弹窗，外网地址也换不进这一框：交给外面用浏览器打开
      else if (APP && !e.defaultPrevented && /^https?:/i.test(raw)) { e.preventDefault(); post({ type: 'external', href: raw.slice(0, 2000) }) }
      return
    }
    e.preventDefault()
    e.stopPropagation()
    // 点的是底栏 / 页签条里的项：告诉右侧栏这是切页签（原地溶入），不是往里推一屏
    const tab = !l.back && isDemoTab(el)
    post({ type: 'nav', path: l.path, ...(l.state ? { state: l.state } : null), ...(l.back ? { back: true } : null), ...(/^#[^\s#]{1,200}$/.test(l.hash || '') ? { hash: l.hash } : null), ...(tab ? { tab: true } : null) })
  }, true)

  // 手机扫码看、在浏览器里直接打开（没有右侧栏）：返回（data-back）就是浏览器的后退——从哪来回哪去；
  // 没有上一页（扫码直接进的这一屏）才照 href 走。在别人的页面里嵌着时不动（别把人家的页面往回退）
  if (!parentWin && window.top === window) {
    addEventListener('click', (e) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
      const el = e.target && e.target.closest ? e.target.closest('[data-back]') : null
      if (!el) return
      let prev = null
      try { prev = document.referrer ? new URL(document.referrer) : null } catch { prev = null }
      if (history.length < 2 || !prev || prev.origin !== location.origin) return
      e.preventDefault()
      history.back()
    })
  }

  /** 页内锚点（远程看时 <base> 指着原地址，#xx 会被当成跳到别的页面） */
  function jumpTo(hash, behavior = 'smooth') {
    let id = String(hash || '').replace(/^#/, '')
    try { id = decodeURIComponent(id) } catch { /* 原样 */ }
    const t = id ? document.getElementById(id) || document.getElementsByName(id)[0] : null
    if (t) t.scrollIntoView({ behavior, block: 'start' })
    else if (!id || id === 'top') scrollTo({ top: 0, behavior })
  }

  /** 原生画布里没有 <base>：脚本写的相对地址落在外层页面的地址上，换回这一屏原来的 */
  function homeUrl(u) {
    try {
      const home = new URL(document.baseURI)
      if (u.origin !== home.origin || !/^https?:$/.test(home.protocol)) return u
      if (u.pathname === home.pathname) return new URL(u.search + u.hash || '#', HERE)
      const dir = home.pathname.replace(/[^/]*$/, '')
      return new URL((u.pathname.startsWith(dir) ? './' + u.pathname.slice(dir.length) : u.pathname) + u.search + u.hash, HERE)
    } catch { return u }
  }

  // 远程看：脚本里跳页（location.href = 'x.html'、表单提交）也拦下来
  if (HERE && window.navigation && typeof navigation.addEventListener === 'function') {
    navigation.addEventListener('navigate', (e) => {
      if (!e.cancelable || e.navigationType === 'traverse' || e.downloadRequest) return
      let u
      try { u = new URL(e.destination.url) } catch { return }
      const me = hereUrl()
      if (APP) {
        if (u.protocol === 'about:') { if (!e.hashChange) e.preventDefault(); return } // 没写 action 的表单会把 srcdoc 自己冲成空白页
        u = homeUrl(u)
      }
      if (u.origin !== me.origin) { // 外网地址：随它
        if (APP) { e.preventDefault(); if (e.userInitiated && /^https?:$/.test(u.protocol)) post({ type: 'external', href: u.href.slice(0, 2000) }) }
        return
      }
      e.preventDefault()
      let state = stateOfUrl(u)
      // 同一页换个这页没写的状态（老页面自己拿 ?state= 当参数）：和以前一样不动（不重新打包这一页）
      if (u.pathname === me.pathname && state && !declaredStates().includes(state)) state = ''
      if (u.pathname === me.pathname && (!state || state === curState())) { if (u.hash) jumpTo(u.hash); return }
      let p = u.pathname
      try { p = decodeURIComponent(p) } catch { /* 原样 */ }
      post({ type: 'nav', path: p, ...(state ? { state } : null), ...(/^#[^\s#]{1,200}$/.test(u.hash) ? { hash: u.hash } : null) })
    })
  }

  /** 换上来了：刚生成的一屏播生成动画，否则闪改动 */
  function reveal(opts) {
    shown = true
    const c = pending
    pending = null
    if (opts && opts.build) build(opts.lang === 'en' ? 'en' : 'zh')
    else if (!opts?.quiet && c && c.els.length) setTimeout(() => play(c.els), 60)
    watchHmr()
  }

  // 开发服务器（热更新，不整页刷新）：模型干活时盯着 DOM，变了就比一次指纹
  let mo = null
  let moTimer = null
  let baseline = null
  const ours = (n) => n === host || (fx && n === fx.host)

  function watchHmr() {
    if (cfg.live || HERE || !shown || !window.MutationObserver) return // 远程看：文件改了右侧栏重新打包
    if (busy && !mo) {
      baseline = snapshot().map
      mo = new MutationObserver((recs) => {
        const real = recs.some((r) => !(ours(r.target) || (r.type === 'childList' && [...r.addedNodes, ...r.removedNodes].every(ours))))
        if (!real) return
        clearTimeout(moTimer)
        moTimer = setTimeout(checkHmr, 350)
      })
      mo.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true })
    } else if (!busy && mo) {
      // 回合结束后热更新还可能晚到一点，再等 3 秒
      setTimeout(() => {
        if (busy || !mo) return
        mo.disconnect()
        mo = null
        baseline = null
      }, 3000)
    }
  }

  function checkHmr() {
    if (!baseline) return
    const cur = snapshot()
    const c = compare(baseline, cur)
    baseline = cur.map
    if (!c.count) return
    play(c.els)
    post({ type: 'updated', changes: { count: c.count, whole: c.whole } })
  }

  // ── 导出图片：把页面画成 PNG（SVG foreignObject，样式逐个元素内联，图片 / 字体转成 data URL） ──
  // 右侧栏发 { type: 'capture', id, full, scale } → 回 { type: 'captured', id, png: Blob, w, h, links } 或 { error }
  // links：页面里跳到别的屏的地方，坐标换算到这张图上（导出 PDF / PPT 时做成能点的跳转）

  const SKIP_TAGS = new Set(['SCRIPT', 'NOSCRIPT', 'TEMPLATE', 'LINK', 'META', 'TITLE', 'BASE', 'DSH-DESIGN-PICKER', 'DSH-DESIGN-FX', 'DSH-DESIGN-PROBE'])
  const SKIP_PROP = /^(--|animation|transition|will-change|cursor|pointer-events|user-select|-webkit-user|caret-color|view-transition|content-visibility)/
  const MAX_INLINE = 12 * 1024 * 1024 // 图片 + 字体最多内联这么多字节，再多就跳过（不让导出卡死）
  const XHTML = 'http://www.w3.org/1999/xhtml'
  const SVGNS = 'http://www.w3.org/2000/svg'

  function makeSandbox() {
    const f = document.createElement('iframe')
    f.setAttribute('aria-hidden', 'true')
    f.style.cssText = 'position:fixed;left:-99999px;top:0;width:800px;height:600px;border:0;visibility:hidden'
    document.documentElement.appendChild(f)
    const doc = f.contentDocument
    if (!doc) { f.remove(); return shadowSandbox() } // 远程看（页面在沙盒 iframe 里）：再建的 iframe 是另一个不透明的源，进不去
    doc.open()
    doc.write('<!doctype html><html><head></head><body><svg xmlns="http://www.w3.org/2000/svg"></svg></body></html>')
    doc.close()
    const cache = new Map()
    return {
      defaults(el, pseudo) {
        const key = (el.namespaceURI || '') + '|' + el.localName + (pseudo || '')
        let map = cache.get(key)
        if (map) return map
        const d = doc.createElementNS(el.namespaceURI || XHTML, el.localName)
        const parent = el.namespaceURI === SVGNS && el.localName !== 'svg' ? doc.body.firstChild : doc.body
        parent.appendChild(d)
        const cs = f.contentWindow.getComputedStyle(d, pseudo || null)
        map = {}
        for (let i = 0; i < cs.length; i++) map[cs[i]] = cs.getPropertyValue(cs[i])
        d.remove()
        cache.set(key, map)
        return map
      },
      remove() { f.remove() },
    }
  }

  /** 量默认样式的另一种办法：关闭的 shadow root 里放一个元素（页面样式进不来；宿主 all: initial，继承的属性也是初始值） */
  function shadowSandbox() {
    const host = document.createElement('dsh-design-probe')
    host.style.cssText = 'all:initial;position:fixed;left:-99999px;top:0;width:800px;height:600px;visibility:hidden'
    document.documentElement.appendChild(host)
    const root = host.attachShadow({ mode: 'closed' })
    const body = document.createElement('div')
    root.appendChild(body)
    const svg = document.createElementNS(SVGNS, 'svg')
    body.appendChild(svg)
    const cache = new Map()
    return {
      defaults(el, pseudo) {
        const key = (el.namespaceURI || '') + '|' + el.localName + (pseudo || '')
        let map = cache.get(key)
        if (map) return map
        const d = document.createElementNS(el.namespaceURI || XHTML, el.localName)
        ;(el.namespaceURI === SVGNS && el.localName !== 'svg' ? svg : body).appendChild(d)
        const cs = getComputedStyle(d, pseudo || null)
        map = {}
        for (let i = 0; i < cs.length; i++) map[cs[i]] = cs.getPropertyValue(cs[i])
        d.remove()
        cache.set(key, map)
        return map
      },
      remove() { host.remove() },
    }
  }

  function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const r = new FileReader()
      r.onload = () => resolve(String(r.result))
      r.onerror = () => reject(r.error)
      r.readAsDataURL(blob)
    })
  }

  /** 资源 → data URL；拿不到（跨源、太大、超时）就给 null */
  function makeInliner() {
    const cache = new Map()
    let total = 0
    return (url) => {
      if (!url || url.startsWith('data:')) return Promise.resolve(url || null)
      if (cache.has(url)) return cache.get(url)
      const p = (async () => {
        try {
          const ctrl = new AbortController()
          const timer = setTimeout(() => ctrl.abort(), 8000)
          const res = await fetch(url, { signal: ctrl.signal, credentials: 'same-origin' })
          clearTimeout(timer)
          if (!res.ok) return null
          const blob = await res.blob()
          if (total + blob.size > MAX_INLINE) return null
          total += blob.size
          return await blobToDataUrl(blob)
        } catch { return null }
      })()
      cache.set(url, p)
      return p
    }
  }

  const URL_RE = /url\(\s*(['"]?)([^'")]+)\1\s*\)/g

  /** 把一段 CSS 值里的 url(...) 都换成 data URL */
  async function inlineUrls(value, base, inline, idp = '') {
    if (!value || value.indexOf('url(') < 0) return value
    // 指着这一页里的东西（SVG 的渐变、裁剪、滤镜：url(#area)）：留成页内引用，别当文件去下载
    const page = String(base || '').split('#')[0]
    const local = new Map()
    const jobs = []
    value.replace(URL_RE, (m, q, u) => {
      if (u.startsWith('#')) local.set(u, '#' + idp + u.slice(1))
      else {
        try { const a = new URL(u, base); if (a.hash && a.href.split('#')[0] === page) local.set(u, '#' + idp + a.hash.slice(1)) } catch { /* 怪地址 */ }
      }
      if (!local.has(u)) jobs.push(u)
      return m
    })
    const map = new Map()
    await Promise.all(jobs.map(async (u) => {
      let abs = u
      try { abs = new URL(u, base).href } catch { /* 原样 */ }
      map.set(u, await inline(abs))
    }))
    return value.replace(URL_RE, (m, q, u) => (local.has(u) ? `url("${local.get(u)}")` : map.get(u) ? `url("${map.get(u)}")` : 'none'))
  }

  const WIDTH_OF_STYLE = [['border-top-style', 'border-top-width'], ['border-right-style', 'border-right-width'], ['border-bottom-style', 'border-bottom-width'], ['border-left-style', 'border-left-width'], ['outline-style', 'outline-width'], ['column-rule-style', 'column-rule-width']]
  // 会继承的属性：和默认值一样也可能和父元素不一样（粗体节点里的 <small> 写回 400）。克隆出来是跟着父元素走的，这时也得写上
  const INHERITED = new Set(['color', 'font-family', 'font-size', 'font-style', 'font-weight', 'font-variant', 'font-variant-caps', 'font-variant-numeric', 'font-variant-ligatures', 'font-variant-east-asian',
    'font-stretch', 'font-feature-settings', 'font-variation-settings', 'font-kerning', 'font-optical-sizing', 'line-height', 'letter-spacing', 'word-spacing', 'text-align', 'text-align-last', 'text-indent',
    'text-transform', 'text-shadow', 'white-space', 'white-space-collapse', 'text-wrap', 'text-wrap-mode', 'text-wrap-style', 'word-break', 'overflow-wrap', 'line-break', 'hyphens', 'direction', 'writing-mode',
    'text-orientation', 'visibility', 'list-style-type', 'list-style-position', 'list-style-image', 'quotes', 'tab-size', 'text-rendering', '-webkit-font-smoothing', '-webkit-text-fill-color',
    '-webkit-text-stroke-color', '-webkit-text-stroke-width', 'text-underline-position', 'text-decoration-skip-ink', 'text-emphasis-style', 'text-emphasis-color', 'text-emphasis-position',
    'border-collapse', 'border-spacing', 'caption-side', 'empty-cells', 'color-scheme', 'paint-order', 'fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-opacity',
    'stroke-dasharray', 'stroke-dashoffset', 'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit', 'text-anchor', 'dominant-baseline'])
  function styleText(cs, def, out, up) {
    let s = ''
    for (let i = 0; i < cs.length; i++) {
      const p = cs[i]
      if (SKIP_PROP.test(p)) continue
      const v = cs.getPropertyValue(p)
      if (v === def[p] && !(up && INHERITED.has(p) && up.getPropertyValue(p) !== v)) continue
      if (out && v.indexOf('url(') >= 0) out.push(p)
      s += `${p}:${v};`
    }
    // 宽度 0、样式实线的边（Tailwind 的 *{border:0 solid}、图表连线的单边框）：宽度和默认一样被跳过，
    // 克隆出来只剩 solid，浏览器按初始宽度 medium（3px）画出来。样式不是 none 时宽度一定写上
    for (const [st, wd] of WIDTH_OF_STYLE) {
      const sv = cs.getPropertyValue(st)
      if (!sv || sv === 'none' || sv === 'hidden') continue
      const wv = cs.getPropertyValue(wd)
      if (wv === def[wd]) s += `${wd}:${wv};`
    }
    return s
  }

  /** 元素里直接有字，而且整个元素的内容都在一行里（子元素的字也算） */
  function oneLine(el) {
    let text = false
    for (const n of el.childNodes) if (n.nodeType === 3 && n.nodeValue.trim()) { text = true; break }
    if (!text) return false
    const r = el.ownerDocument.createRange()
    r.selectNodeContents(el)
    const rects = [...r.getClientRects()].filter((x) => x.width && x.height)
    if (!rects.length || rects.length > 40) return false
    const a = rects[0]
    return rects.every((x) => x.top < a.bottom - 1 && x.bottom > a.top + 1)
  }

  function canvasColor() {
    const bg = (e) => {
      if (!e) return ''
      const c = getComputedStyle(e).backgroundColor
      return !c || c === 'transparent' || /^rgba\(.*,\s*0\)$/.test(c) ? '' : c
    }
    const de = document.documentElement
    return bg(de) || bg(document.body) || (schemeDark() ? '#121212' : '#fff')
  }

  /**
   * 页面实际用的是深色配色吗（决定没写底色时画布是白的还是深的）：color-scheme（没写看 <meta name="color-scheme">）只有 dark，
   * 或 light、dark 都写了而系统偏好深色
   */
  function schemeDark() {
    let s = String(getComputedStyle(document.documentElement).colorScheme || 'normal')
    if (s === 'normal') { const m = document.querySelector('meta[name="color-scheme"]'); s = m ? String(m.getAttribute('content') || '') : '' }
    if (!/dark/.test(s)) return false
    return !/light/.test(s) || matchMedia('(prefers-color-scheme: dark)').matches
  }

  async function capture(opts) {
    goScrollHome('instant') // 正在为闪改动滚走：按原来的位置截
    const full = !!opts.full
    const scale = Math.min(3, Math.max(1, Number(opts.scale) || 2))
    const de = document.documentElement
    const W = Math.ceil(de.clientWidth || innerWidth)
    const bars = new Map() // 整页图里挪到底部的栏 → 往下挪了多少
    const H = Math.ceil(full ? Math.min(Number(opts.maxH) || Infinity, Math.max(de.scrollHeight, document.body ? document.body.scrollHeight : 0, innerHeight)) : innerHeight) // maxH：指定高度，别先画一张超长的图
    const box = makeSandbox()
    const inline = makeInliner()
    // 只截看得到的这一屏（不是整页）：页面滚过、里面的滚动区滚过、有贴住的（sticky）元素，画成图时都得照现在的样子摆
    const view = !full
    const stuck = view ? stickyShift(document) : new Map()
    // 页面滚过时 body 整体往上挪（transform），body 就成了里面固定元素的定位基准：跟着窗口走的固定元素按 body 的位置换算回去，还贴在窗口原来的地方
    const lift = view && !!(scrollX || scrollY) && !!document.body
    let bodyAt = null
    if (lift) {
      const br = document.body.getBoundingClientRect()
      const bcs = getComputedStyle(document.body)
      bodyAt = { l: br.left + (parseFloat(bcs.borderLeftWidth) || 0), t: br.top + (parseFloat(bcs.borderTopWidth) || 0) }
    }
    // 怪异模式下 body.scrollTop 就是页面滚动；内嵌页面的根元素滚过（它自己的页面滚动）也照样往回挪
    // 内嵌页面画的总是它现在看得到的那块：里面的滚动（整页导出时也算）都补
    const ownScroll = (el) => el.ownerDocument !== document || (view && el !== de && (el !== document.body || document.compatMode === 'CSS1Compat'))
    // 资源地址按元素所在的那页算（内嵌页面有自己的地址）
    const baseOf = (el) => { const b = el.ownerDocument.baseURI || ''; return /^https?:/.test(b) ? b : here() }
    // 子树里还在找定位基准的绝对 / 固定定位（a / f）：滚动区的孩子要是改成相对定位，会把这些绝对定位抢过来（换了基准、还被滚动区裁掉）
    const openOf = new Map()
    const pseudoRules = []
    const families = new Set()
    const jobs = []
    let seq = 0
    // <use href="icons.svg#x">：画成图时（SVG 当图片）不会去载别的文件，图标全没了。
    // 把用到的那个图标复制进画出来的页面，href 改成指它（和 bundle.js 远程看时一样的道理）
    const sprites = document.createElementNS(SVGNS, 'svg')
    sprites.setAttribute('style', 'position:absolute;width:0;height:0;overflow:hidden')
    const spriteDocs = new Map()
    const spriteIds = new Map()
    const spriteOf = (abs) => {
      if (spriteIds.has(abs)) return spriteIds.get(abs)
      const u = new URL(abs)
      const frag = decodeURIComponent(u.hash.slice(1))
      u.hash = ''
      if (!spriteDocs.has(u.href)) {
        spriteDocs.set(u.href, fetch(u.href, { credentials: 'same-origin' })
          .then((r) => (r.ok ? r.text() : ''))
          .then((t) => (t ? new DOMParser().parseFromString(t, 'image/svg+xml') : null))
          .catch(() => null))
      }
      const p = spriteDocs.get(u.href).then((doc) => {
        const src = doc && frag ? doc.getElementById(frag) : null
        if (!src || src.namespaceURI !== SVGNS) return ''
        const id = 'ddpu' + (++seq)
        const copy = document.importNode(src, true)
        copy.setAttribute('id', id)
        sprites.appendChild(copy)
        return id
      })
      spriteIds.set(abs, p)
      return p
    }

    // ctx：往下传「以哪个滚过的滚动区为定位基准」——a：绝对定位的后代该往回挪多少，f：固定定位的（滚动区有变换时）
    const NO_SHIFT = { a: [0, 0], f: [0, 0] }
    const idPre = new Map([[document, '']])
    // 给 <use> 复用的 SVG：defs、symbol 这类定义里的，和 <use href="#…"> 真引用到的元素（普通 <g>、<rect> 也算）及它们里面的
    const DEFS_SEL = 'symbol, defs, pattern, marker, mask, clipPath, linearGradient, radialGradient, filter'
    const reusedOf = new Map()
    const useTargets = (doc) => {
      let set = reusedOf.get(doc)
      if (!set) {
        set = new Set()
        for (const u of doc.querySelectorAll('use')) {
          const h = u.getAttribute('href') || u.getAttributeNS('http://www.w3.org/1999/xlink', 'href') || ''
          const t = h.startsWith('#') && doc.getElementById(h.slice(1))
          if (t) set.add(t)
        }
        reusedOf.set(doc, set)
      }
      return set
    }
    const reusedSvg = (el) => {
      if (el.closest(DEFS_SEL)) return true
      const set = useTargets(el.ownerDocument)
      for (let e = el; e && e.namespaceURI === SVGNS; e = e.parentElement) if (set.has(e)) return true
      return false
    }
    function walk(node, ctx = NO_SHIFT) {
      if (node.nodeType === 3) return document.createTextNode(node.nodeValue)
      if (node.nodeType !== 1) return null
      const el = node
      const idp = idPre.get(el.ownerDocument) || ''
      if (SKIP_TAGS.has(el.tagName.toUpperCase())) return null
      if (el.tagName === 'STYLE' && el.namespaceURI !== SVGNS) return null
      const cs = getComputedStyle(el)
      if (cs.display === 'none' && el.namespaceURI !== SVGNS) return null

      let c
      const tag = el.tagName
      if (tag === 'CANVAS') {
        c = document.createElementNS(XHTML, 'img')
        try { c.setAttribute('src', el.toDataURL()) } catch { /* 被污染的画布 */ }
      } else if (tag === 'IFRAME' || tag === 'VIDEO' || tag === 'OBJECT' || tag === 'EMBED') {
        c = document.createElementNS(XHTML, 'div')
      } else {
        c = el.namespaceURI === SVGNS ? document.createElementNS(SVGNS, el.localName) : document.createElementNS(XHTML, el.localName)
        for (const a of el.attributes) {
          if (a.name === 'style' || a.name.startsWith('on') || a.name === 'class' && el.namespaceURI !== SVGNS) continue
          if (a.name === 'srcset' || a.name === 'sizes' || a.name === 'loading') continue
          let v = a.value
          // 内嵌页面的 id 和页内引用加上这一页的前缀：几页里同名的渐变、裁剪不会串
          if (idp) {
            if (a.name === 'id') v = idp + v
            else if (/(^|:)href$/.test(a.name) && v.startsWith('#')) v = '#' + idp + v.slice(1)
            else if (v.indexOf('url(') >= 0) v = v.replace(/url\(\s*(['"]?)#([^'")]+)\1\s*\)/g, (m, q, id) => `url(#${idp}${id})`)
          }
          try { c.setAttributeNS(a.namespaceURI, a.name, v) } catch { /* 怪属性名 */ }
        }
      }
      if (el.namespaceURI === SVGNS && el.getAttribute('class')) c.setAttribute('class', el.getAttribute('class'))

      const withUrls = []
      const def = box.defaults(el)
      // 会继承的属性和父元素比（父层 32px 粗体、子标签用 CSS 改回 16px 常规，导出也得是 16px）。
      // 给 <use> 复用的（symbol、defs 里的，和被 <use> 直接引用的普通元素）不比，和 0.19.1 一样只和默认值比：
      // 克隆里它们跟着各处 <use> 继承，按定义处的父元素写死会坏事——currentColor 全变成定义处的一个色、50% 这类相对字号写死成定义处算出来的值
      const upEl = el.namespaceURI === SVGNS && reusedSvg(el) ? null : el.parentElement
      let st = styleText(cs, def, withUrls, upEl && upEl.ownerDocument === el.ownerDocument ? getComputedStyle(upEl) : null)
      if (el === de) st += (full ? `height:${H}px;max-height:none;` : '') + 'overflow:hidden;' // 整页：根元素写了 height:100%、max-height 也要放得下整页
      if (full && el === document.body) st += 'max-height:none;'
      // iframe / 视频换成了 div：默认的 300×150、行内排列也得写明（和 iframe 默认一样的样式上面省掉了）
      if (tag === 'IFRAME' || tag === 'VIDEO' || tag === 'OBJECT' || tag === 'EMBED') {
        st += `display:${cs.display === 'inline' ? 'inline-block' : cs.display};width:${cs.width};height:${cs.height};box-sizing:${cs.boxSizing};vertical-align:${cs.verticalAlign};overflow:hidden;`
      }
      // 贴住了：画成图时没有滚动，按量出来的偏移摆回现在的位置
      if (stuck.has(el)) { const [dx, dy] = stuck.get(el); st += `position:relative;inset:auto;left:${dx}px;top:${dy}px;` }
      // 以滚过的滚动区为基准的绝对 / 固定定位：跟着内容滚，往回挪（不管隔了几层）
      const owe = el.namespaceURI === SVGNS ? null : cs.position === 'absolute' ? ctx.a : cs.position === 'fixed' ? ctx.f : null
      if (owe && (owe[0] || owe[1])) st += shiftCss(cs, owe[0], owe[1])
      if (lift && cs.position === 'fixed' && el.namespaceURI !== SVGNS && el.ownerDocument === document && document.body.contains(el) && !fixedHeld(el)) {
        const x = parseFloat(cs.left)
        const y = parseFloat(cs.top)
        if (Number.isFinite(x) && Number.isFinite(y)) st += `left:${x - bodyAt.l}px;top:${y - bodyAt.t}px;right:auto;bottom:auto;`
      }
      // 整页：贴着窗口底部的固定元素（标签栏、操作条、悬浮按钮）放到整张图的底部。内联的 top 是按窗口算好的像素，上下都写死时 top 说了算，不挪就钉在第一屏底部、盖住中间的内容
      if (full && H > innerHeight && cs.position === 'fixed' && el.namespaceURI !== SVGNS && el.ownerDocument === document && document.body.contains(el) && !fixedHeld(el)) {
        const r = el.getBoundingClientRect()
        const y = parseFloat(cs.top)
        if (Number.isFinite(y) && r.height > 0 && r.height < innerHeight / 2 && r.top >= innerHeight / 2 && r.bottom <= innerHeight + 1 && bottomPinned(el)) {
          st += `top:${y + H - innerHeight}px;bottom:auto;`
          bars.set(el, H - innerHeight)
        }
      }
      // 原来一行放得下的字，画成图时也别折行（宽度是定死的，字体渲染差一丁点就会挤到第二行）
      if (el.namespaceURI !== SVGNS && cs.whiteSpace !== 'nowrap' && oneLine(el)) st += 'white-space:nowrap;'
      c.setAttribute('style', st)
      families.add(cs.fontFamily)
      if (withUrls.length) {
        // 等图片转好再换进去；换的时候读那一刻的 style（滚动区补的偏移是后来加上的，别盖掉）
        const vals = withUrls.map((p) => cs.getPropertyValue(p))
        jobs.push((async () => {
          const done = await Promise.all(vals.map((v) => inlineUrls(v, baseOf(el), inline, idp)))
          let s = c.getAttribute('style')
          withUrls.forEach((p, i) => { s = s.replace(`${p}:${vals[i]};`, `${p}:${done[i]};`) })
          c.setAttribute('style', s)
        })())
      }

      if (tag === 'IMG' && (el.currentSrc || el.src)) {
        const src = el.currentSrc || el.src
        jobs.push(inline(src).then((d) => { if (d) c.setAttribute('src', d); else c.removeAttribute('src') }))
      }
      if (el.namespaceURI === SVGNS && el.localName === 'image') {
        const href = el.getAttribute('href') || el.getAttributeNS('http://www.w3.org/1999/xlink', 'href')
        if (href) jobs.push(inline(new URL(href, baseOf(el)).href).then((d) => { if (d) c.setAttribute('href', d) }))
      }
      if (el.namespaceURI === SVGNS && el.localName === 'use') {
        const href = el.getAttribute('href') || el.getAttributeNS('http://www.w3.org/1999/xlink', 'href') || ''
        let abs = ''
        try { abs = href && !href.startsWith('#') ? new URL(href, baseOf(el)).href : '' } catch { /* 怪地址 */ }
        if (abs && abs.includes('#')) {
          jobs.push(spriteOf(abs).then((id) => {
            if (!id) return
            c.removeAttributeNS('http://www.w3.org/1999/xlink', 'href')
            c.setAttribute('href', '#' + id)
          }))
        }
      }
      if (tag === 'INPUT') {
        if (el.type === 'checkbox' || el.type === 'radio') { if (el.checked) c.setAttribute('checked', '') } else c.setAttribute('value', el.value)
      }
      if (tag === 'TEXTAREA') c.textContent = el.value
      if (tag === 'SELECT') c.setAttribute('data-v', el.value)

      // ::before / ::after（绝对 / 固定定位的：跟着它的定位基准滚，也算还在往外找基准的）
      let pa = false
      let pf = false
      if (el.namespaceURI !== SVGNS) {
        const pes = (tag === 'INPUT' || tag === 'TEXTAREA') && el.getAttribute('placeholder') ? ['::before', '::after', '::placeholder'] : ['::before', '::after']
        for (const pe of pes) {
          const ps = getComputedStyle(el, pe)
          const content = ps.getPropertyValue('content')
          if (pe !== '::placeholder' && (!content || content === 'none' || content === 'normal')) continue
          const cls = 'ddpx' + (++seq)
          c.setAttribute('class', ((c.getAttribute('class') || '') + ' ' + cls).trim())
          const urls = []
          let body = styleText(ps, box.defaults(el, pe), urls, cs)
          const pp = ps.position
          if (pp === 'absolute' || pp === 'fixed') {
            const mine = pp === 'absolute' ? holds(cs) : holds(cs, true)
            const owe = mine ? (ownScroll(el) ? [el.scrollLeft, el.scrollTop] : [0, 0]) : pp === 'absolute' ? ctx.a : ctx.f
            if (owe[0] || owe[1]) body += shiftCss(ps, owe[0], owe[1])
            if (!mine) { if (pp === 'absolute') pa = true; else pf = true }
            // 贴着窗口的（比如 body::before 铺的固定背景）：页面滚过、body 整体挪了，按 body 的位置换算回去
            if (pp === 'fixed' && !mine && lift && el.ownerDocument === document && document.body.contains(el) && !fixedHeld(el)) {
              const x = parseFloat(ps.left)
              const y = parseFloat(ps.top)
              if (Number.isFinite(x) && Number.isFinite(y)) body += `left:${x - bodyAt.l}px;top:${y - bodyAt.t}px;right:auto;bottom:auto;`
            }
          }
          const i = pseudoRules.length
          pseudoRules.push(`.${cls}${pe}{${body}}`)
          if (urls.length) jobs.push(inlineUrls(pseudoRules[i], baseOf(el), inline, idp).then((t) => { pseudoRules[i] = t }))
        }
      }

      // 下面这几种不往里走：自己是绝对 / 固定定位的也得记上（外层滚动区挪的时候要知道）
      if ((tag === 'IFRAME' || tag === 'CANVAS' || tag === 'VIDEO' || tag === 'TEXTAREA') && (cs.position === 'absolute' || cs.position === 'fixed')) {
        openOf.set(el, { a: cs.position === 'absolute', f: cs.position === 'fixed' })
      }
      if (tag === 'IFRAME') {
        // 同源的内嵌页面：把它的页面也复制进来（框住、按它自己的滚动摆）；拿不到的（跨域）铺一层浅灰，看得出这里有东西没截到
        let doc = null
        try { doc = el.contentDocument } catch { doc = null }
        let inner = null
        if (doc && doc.documentElement && depth < 3) {
          depth++
          try { inner = walkIn(doc) } finally { depth-- }
        }
        // 里面固定定位的元素以这一框为准：框自己没变换的，补一个不动的变换
        if (inner) {
          c.setAttribute('style', c.getAttribute('style') + 'overflow:hidden;' + (cs.transform !== 'none' ? '' : 'transform:translate(0,0);'))
          c.appendChild(inner)
        } else c.setAttribute('style', c.getAttribute('style') + 'background-color:rgba(127,127,127,.15);')
        return c
      }
      if (tag === 'CANVAS' || tag === 'VIDEO' || tag === 'TEXTAREA') return c
      // 自己滚过的滚动区：里面的东西按滚动距离往回挪（图里没有滚动）
      const ox = el.namespaceURI !== SVGNS && ownScroll(el) ? el.scrollLeft : 0
      const oy = el.namespaceURI !== SVGNS && ownScroll(el) ? el.scrollTop : 0
      // 跟着内容滚的背景（background-attachment: local）也往回挪
      if ((ox || oy) && /local/.test(cs.backgroundAttachment)) {
        const att = cs.backgroundAttachment.split(',').map((x) => x.trim())
        const pos = cs.backgroundPosition.split(',').map((p, i) => {
          if (att[i % att.length] !== 'local') return p.trim()
          const [x = '0%', y = '0%'] = splitTop(p.trim())
          return `calc(${x} - ${ox}px) calc(${y} - ${oy}px)`
        })
        c.setAttribute('style', c.getAttribute('style') + `background-position:${pos.join(', ')};`)
      }
      let oa = false
      let of = false
      const kids = []
      // 自己是定位基准的：它的后代按它的滚动挪；不是的，接着用外面传进来的
      const hF = holds(cs, true)
      const hA = hF || cs.position !== 'static' // 和 holds(cs) 一样，少算一遍
      const sub = hA || hF ? { a: hA ? [ox, oy] : ctx.a, f: hF ? [ox, oy] : ctx.f } : ctx
      for (const child of el.childNodes) {
        const k = walk(child, sub)
        if (k) kids.push([child, k])
        const o = child.nodeType === 1 && openOf.get(child)
        if (o) { oa = oa || o.a; of = of || o.f }
      }
      if (ox || oy) scrollBack(kids, cs, ox, oy, stuck, openOf)
      for (const [, k] of kids) c.appendChild(k)
      if (hA) oa = false
      if (hF) of = false
      if (pa) oa = true
      if (pf) of = true
      if (cs.position === 'absolute') oa = true
      if (cs.position === 'fixed') of = true
      if (oa || of) openOf.set(el, { a: oa, f: of })
      if (tag === 'SELECT') {
        const o = el.selectedOptions && el.selectedOptions[0]
        c.textContent = ''
        const opt = document.createElementNS(XHTML, 'option')
        opt.textContent = o ? o.textContent : ''
        c.appendChild(opt)
      }
      return c
    }
    // 内嵌页面的那一份：它自己的根元素也当滚动区（滚过就往回挪），不算外层页面的根
    let depth = 0
    const docs = new Set([document])
    function walkIn(doc) {
      // 内嵌页面里贴住的元素也按它现在的样子摆
      for (const [el, v] of stickyShift(doc)) stuck.set(el, v)
      docs.add(doc)
      if (!idPre.has(doc)) idPre.set(doc, `ddpf${++seq}-`)
      const r = doc.documentElement
      // 以整页为准的绝对定位跟着这一页滚
      const k = walk(r, { a: [r.scrollLeft, r.scrollTop], f: [0, 0] })
      if (k) k.setAttribute('style', (k.getAttribute('style') || '') + 'overflow:hidden;')
      return k
    }

    try {
      const top = topDark() // 和复制页面同一刻量（后面等图片、字体时页面可能又变了）
      const root = walk(de)
      // 字体：页面样式表里的 @font-face，只带用到的字族
      const faces = []
      const used = [...families].join(',').toLowerCase()
      // 内嵌页面的规则是它那个窗口的类，instanceof 认不出来，按 type 认（5 = @font-face）
      const isFace = (r) => r.type === 5 || r instanceof CSSFontFaceRule
      for (const d of docs) {
        for (const sheet of d.styleSheets) {
          let rules
          try { rules = sheet.cssRules } catch { continue }
          const base = d === document ? sheetHref(sheet) : sheet.href || d.baseURI
          const scan = (list) => {
            for (const r of list) {
              if (r.cssRules && !isFace(r)) { try { scan(r.cssRules) } catch { /* 读不了 */ } continue }
              if (!isFace(r)) continue
              const fam = (r.style.getPropertyValue('font-family') || '').replace(/['"]/g, '').trim().toLowerCase()
              if (fam && used.includes(fam)) faces.push(inlineUrls(r.cssText, base, inline))
            }
          }
          scan(rules)
        }
      }
      await Promise.all(jobs)
      const fontCss = (await Promise.all(faces)).join('\n')
      const style = document.createElementNS(XHTML, 'style')
      style.textContent = fontCss + '\n' + pseudoRules.join('\n') + '\n*::-webkit-scrollbar{display:none}'
      const body = [...root.childNodes].find((n) => n.localName === 'body')
      ;(body || root).insertBefore(style, (body || root).firstChild)
      if (sprites.childNodes.length) (body || root).appendChild(sprites)
      if (!full && (scrollX || scrollY) && body) {
        // 用 translate 属性挪：它在 transform / scale / rotate 外面一层，body 自己缩放旋转过也照样整体挪滚动距离
        const t0 = String(getComputedStyle(document.body).translate || 'none')
        const [tx = '0px', ty = '0px', tz = ''] = t0 === 'none' ? [] : splitTop(t0)
        body.setAttribute('style', body.getAttribute('style') + `translate:calc(${tx} - ${scrollX}px) calc(${ty} - ${scrollY}px)${tz ? ' ' + tz : ''};`)
      }
      const xml = new XMLSerializer().serializeToString(root)
      const svg = `<svg xmlns="${SVGNS}" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><foreignObject x="0" y="0" width="100%" height="100%">${xml}</foreignObject></svg>`
      const img = new Image()
      img.decoding = 'sync'
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
      await img.decode()
      const canvas = document.createElement('canvas')
      canvas.width = Math.round(W * scale)
      canvas.height = Math.round(H * scale)
      const ctx = canvas.getContext('2d')
      // 页面底色：浏览器会把 html / body 的背景铺满整个窗口，画成图时 body 下面那截要自己补上（深色页面不然底下一截是白的）
      ctx.fillStyle = canvasColor()
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
      const png = await new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob 失败'))), 'image/png'))
      return { png, w: W, h: H, scale, top, bars }
    } finally {
      box.remove()
    }
  }

  /** 贴住的（sticky）元素现在被贴偏了多少：量现在的位置，临时取消贴住再量一次，差就是偏移（同一刻改回去，不重画） */
  function stickyShift(doc) {
    const out = new Map()
    const list = []
    for (const el of doc.querySelectorAll('body *')) {
      if (getComputedStyle(el).position === 'sticky') list.push(el)
      if (list.length >= 400) break
    }
    if (!list.length) return out
    const live = list.map((el) => [el.offsetLeft, el.offsetTop])
    const st = doc.createElement('style')
    st.textContent = '[data-dsh-unstick]{position:relative!important;inset:auto!important}'
    doc.documentElement.appendChild(st)
    try {
      for (const el of list) el.setAttribute('data-dsh-unstick', '')
      // 按排版坐标量（offsetLeft / offsetTop 不受缩放、旋转影响；相对最近的定位祖先，外层也贴住了的那份不会重复算）
      list.forEach((el, i) => {
        const dx = live[i][0] - el.offsetLeft
        const dy = live[i][1] - el.offsetTop
        if (dx || dy) out.set(el, [dx, dy])
      })
    } finally {
      for (const el of list) el.removeAttribute('data-dsh-unstick')
      st.remove()
    }
    return out
  }

  /** 固定元素是不是被某个祖先（transform、filter 之类）接管了位置：接管了就跟着那个祖先走，不用挪 */
  /** 是靠 bottom 贴着窗口底部的（标签栏、悬浮按钮），不是写了 top 碰巧在下半屏的浮层。认不出来就当不是，留在原位 */
  function bottomPinned(el) {
    try {
      const m = el.computedStyleMap()
      return String(m.get('top')) === 'auto' && String(m.get('bottom')) !== 'auto'
    } catch {
      return false
    }
  }

  function fixedHeld(el) {
    for (let a = el.parentElement; a; a = a.parentElement) if (holds(getComputedStyle(a), true)) return true
    return false
  }

  /**
   * 滚过的滚动区：里面的东西按滚动距离往回挪（图里没有滚动）。kids：[原节点, 复制出来的] 按顺序，挪的时候可能换掉复制出来的那个。
   * 能不动定位就不动（改成相对定位会打乱上下层、把往外找基准的绝对定位框进来）：
   * 竖着滚的块容器 / 竖排 flex，给第一个在文档流里的块加负的上边距，后面的跟着往上走；横着滚的横排 flex 同理加左边距，块容器给每个块加左边距。
   * 别的排法（grid 之类）退回一个个用相对定位挪；绝对 / 固定定位的（以滚动区为准的）改它自己的 left / top
   */
  function scrollBack(kids, pcs, ox, oy, stuck, openOf) {
    const flex = /flex/.test(pcs.display)
    const grid = /grid/.test(pcs.display)
    const dir = String(pcs.flexDirection || 'row')
    const row = flex && dir === 'row'
    const col = flex && dir === 'column'
    const rtl = pcs.direction === 'rtl'
    const add = (k, css) => k.setAttribute('style', (k.getAttribute('style') || '') + css)
    const info = kids.map(([child, k]) => {
      if (child.nodeType !== 1) return { child, k, flow: true, text: !!(child.nodeValue || '').trim(), blank: !(child.nodeValue || '').trim() }
      const ccs = getComputedStyle(child)
      const out = ccs.position === 'absolute' || ccs.position === 'fixed'
      return { child, k, ccs, flow: !out, inline: !flex && !grid && /^inline/.test(ccs.display) }
    })
    const flow = info.filter((x) => x.flow && !x.blank)
    const first = flow[0]
    // 负边距能整列带着走的：普通的块（不浮动、不是 display:contents）
    const block = (x) => x && !x.text && !x.inline && x.ccs.float === 'none' && x.ccs.display !== 'contents'
    const floats = flow.some((x) => x.ccs && x.ccs.float !== 'none')
    // flex 主轴不是从头排的（居中、两端对齐……）：加了负边距会重新排，退回一个个挪
    const startish = (v) => /^(normal|flex-start|start|left|stretch)$/.test(String(v || 'normal'))
    let fy = oy
    let fx = ox
    let spacer = null
    if (oy && block(first) && !floats && !flex && !grid) {
      // 块容器：前面垫一个高 0、上边距为负的块（自己是 BFC，边距不和后面的叠），后面的照原来的边距（包括往里叠的）往下排
      spacer = document.createElementNS(XHTML, 'div')
      spacer.setAttribute('style', `display:flow-root;height:0;margin:-${oy}px 0 0;padding:0;border:0`)
      fy = 0
    } else if (oy && block(first) && col && startish(pcs.justifyContent)) {
      // flex 里边距不叠：直接给第一个加
      add(first.k, `margin-top:${(parseFloat(first.ccs.marginTop) || 0) - oy}px;`)
      fy = 0
    }
    if (ox && !rtl && block(first) && row && startish(pcs.justifyContent)) {
      add(first.k, `margin-left:${(parseFloat(first.ccs.marginLeft) || 0) - ox}px;`)
      fx = 0
    } else if (ox && !rtl && !flex && !grid && !floats && flow.length && flow.every(block)) {
      // 块是一个个摆的，横着各挪各的（宽度已经按原来的定死，不会被负边距撑宽）
      for (const x of flow) add(x.k, `margin-left:${(parseFloat(x.ccs.marginLeft) || 0) - ox}px;`)
      fx = 0
    }
    // 绝对 / 固定定位的在 walk 里按定位基准挪过了；剩下没挪成的一个个挪
    for (const x of info) {
      if (x.blank || !x.flow) continue
      if (fx || fy) x.k = scrolledKid(x.k, x.child, pcs, fx, fy, stuck, openOf.get(x.child))
    }
    info.forEach((x, i) => { kids[i][1] = x.k })
    if (spacer) kids.splice(kids.findIndex(([c]) => c === first.child), 0, [null, spacer])
  }

  /** 按空格拆一个 CSS 值（括号里的空格不拆：calc()、clamp() 整个算一段） */
  function splitTop(v) {
    const out = []
    let cur = ''
    let depth = 0
    for (const ch of String(v)) {
      if (ch === '(') depth++
      else if (ch === ')') depth = Math.max(0, depth - 1)
      if (/\s/.test(ch) && !depth) { if (cur) out.push(cur); cur = '' } else cur += ch
    }
    if (cur) out.push(cur)
    return out
  }

  /** 定位元素往回挪 (dx, dy)：只动挪了的那个方向；从右往左排的横向按 right 挪 */
  function shiftCss(cs, dx, dy) {
    let css = ''
    if (dy) { const y = parseFloat(cs.top); if (Number.isFinite(y)) css += `top:${y - dy}px;bottom:auto;` }
    if (dx) {
      if (cs.direction === 'rtl') { const r = parseFloat(cs.right); if (Number.isFinite(r)) css += `right:${r + dx}px;left:auto;` } else { const x = parseFloat(cs.left); if (Number.isFinite(x)) css += `left:${x - dx}px;right:auto;` }
    }
    return css
  }

  /**
   * 滚过的滚动区里的一个孩子，用相对定位往回挪。
   * 不跟着滚的不挪：固定定位（滚动区没接管它）、包含块在滚动区外面的绝对定位。
   * 本来没定位、里面又有还在往外找基准的绝对定位的（比如以外层为准的弹层）：改成相对定位会把它们框进来，这一块宁可不挪
   */
  function scrolledKid(k, child, pcs, ox, oy, stuck, open) {
    if (child.nodeType === 3) {
      if (!child.nodeValue.trim()) return k
      const s = document.createElementNS(XHTML, 'span')
      s.setAttribute('style', `position:relative;left:${-ox}px;top:${-oy}px;`)
      s.appendChild(k)
      return s
    }
    if (child.nodeType !== 1) return k
    const ccs = getComputedStyle(child)
    const pos = ccs.position
    if ((pos === 'fixed' && !holds(pcs, true)) || (pos === 'absolute' && !holds(pcs))) return k
    if (pos === 'static' && open && open.a) return k
    let x = 0
    let y = 0
    if (stuck.has(child)) [x, y] = stuck.get(child)
    else if (pos !== 'static' && pos !== 'sticky') { x = parseFloat(ccs.left) || 0; y = parseFloat(ccs.top) || 0 }
    const keep = pos === 'absolute' || pos === 'fixed'
    // 从右往左排的：右边的偏移才算数
    const hx = ccs.direction === 'rtl' && !stuck.has(child) && pos !== 'static' && pos !== 'sticky'
      ? `right:${(parseFloat(ccs.right) || 0) + ox}px;left:auto;`
      : `left:${x - ox}px;right:auto;`
    k.setAttribute('style', (k.getAttribute('style') || '') + `position:${keep ? pos : 'relative'};${ox ? hx : ''}${oy ? `top:${y - oy}px;bottom:auto;` : ''}`)
    return k
  }

  /** 这一屏用了哪些自带照片库的 AI 示意图（<img>、背景图、伪元素背景都算，按文件名）：导出时提醒上线前换真照片 */
  function aiPhotosNow() {
    const seen = new Set()
    const add = (u) => { for (const m of String(u || '').matchAll(/ai-photo-[a-z0-9-]+\.jpg/g)) seen.add(m[0]) }
    for (const im of document.images) add(im.currentSrc || im.src)
    for (const im of document.querySelectorAll('image')) add(im.getAttribute('href') || im.getAttribute('xlink:href'))
    // 打包预览时图片已经内联成 data:，名字记在这个 meta 里
    const noted = document.querySelector('meta[name="ddp-ai-photos"]')
    if (noted) add(noted.content)
    for (const el of [...document.querySelectorAll('*')].slice(0, 4000)) {
      for (const pseudo of [null, '::before', '::after']) {
        const cs = getComputedStyle(el, pseudo)
        if (cs.backgroundImage && cs.backgroundImage !== 'none') add(cs.backgroundImage)
        if (pseudo && cs.content && cs.content !== 'none' && cs.content !== 'normal') add(cs.content)
      }
    }
    return [...seen]
  }

  /**
   * 动态预览（lib/standalone/live-view.js）里消息要变成文字才送得出去，Blob 过不去：图换成 data: 地址。
   * 一条消息最多 4 MB，太大的 PNG 改成 JPEG
   */
  async function pngOut(blob) {
    if (typeof window.__dsLiveBridge !== 'function' || !(blob instanceof Blob)) return blob
    const read = (b) => new Promise((resolve, reject) => { const f = new FileReader(); f.onload = () => resolve(f.result); f.onerror = () => reject(f.error); f.readAsDataURL(b) })
    if (blob.size < 2.5e6) return read(blob)
    const bmp = await createImageBitmap(blob)
    const c = document.createElement('canvas')
    c.width = bmp.width
    c.height = bmp.height
    c.getContext('2d').drawImage(bmp, 0, 0)
    for (const q of [0.92, 0.75, 0.5]) {
      const b = await new Promise((resolve) => c.toBlob(resolve, 'image/jpeg', q))
      if (b && b.size < 2.5e6) return read(b)
    }
    throw new Error('capture too large')
  }

  async function onCapture(d) {
    try {
      const r = await capture(d)
      // 整页图从文档顶上画起，链接加上滚动距离；只截视口时就是视口里的位置
      // 挪到整张图底部的栏：里面的链接跟着栏走，它本来就不随页面滚
      const links = linksOf(false, r.bars).map(({ barDy, ...l }) => (!d.full ? l : barDy === undefined ? { ...l, x: l.x + scrollX, y: l.y + scrollY } : { ...l, y: l.y + barDy }))
        .filter((l) => l.x < r.w && l.y < r.h && l.x + l.w > 0 && l.y + l.h > 0)
      post({ type: 'captured', id: d.id, png: await pngOut(r.png), w: r.w, h: r.h, scale: r.scale, vw: innerWidth, vh: innerHeight, gate: !!cfg.dev && atGate(), title: document.title, links, top: r.top, href: here(), aiPhotos: aiPhotosNow() })
    } catch (e) {
      post({ type: 'captured', id: d.id, error: String((e && e.message) || e) })
    }
  }

  // 导出前预检：这一页实际多大、有几个点了没反应的链接（href="#"、指向不存在的文件）
  async function onMeasure(d) {
    goScrollHome('instant') // 正在为闪改动滚走：按原来的位置量
    try {
      if (document.readyState !== 'complete') await new Promise((r) => { addEventListener('load', r, { once: true }); setTimeout(r, 1500) })
      const de = document.documentElement
      const b = document.body
      const dead = [] // 每个死链接在页面上的纵坐标：导出的范围以外的不用报
      for (const a of document.querySelectorAll('a[href="#"],a[href=""]')) {
        if ((host && host.contains(a)) || a.hasAttribute('onclick') || a.hasAttribute('data-href') || a.hasAttribute('data-to')) continue
        const r = a.getBoundingClientRect()
        const seen = !a.checkVisibility || a.checkVisibility({ opacityProperty: true, visibilityProperty: true })
        if (seen && r.width >= 2 && r.height >= 2 && r.left < (de.clientWidth || innerWidth) && r.right > 0) dead.push(r.top + scrollY)
      }
      const found = linksOf().filter((l) => l.x < (de.clientWidth || innerWidth))
      const paths = found.map((l) => l.path)
      const gone = new Map()
      await Promise.all([...new Set(paths)].map(async (p) => {
        try {
          const r = await fetch(encodeURI(p), { cache: 'no-store' })
          gone.set(p, r.status === 404)
          if (r.body) r.body.cancel().catch(() => {})
        } catch { /* 查不了就不算 */ }
      }))
      for (const l of found) if (gone.get(l.path)) dead.push(l.y + scrollY)
      post({ type: 'measured', id: d.id, sy: scrollY, aiPhotos: aiPhotosNow(), w: de.clientWidth || innerWidth, h: innerHeight, pageW: Math.max(de.scrollWidth, b ? b.scrollWidth : 0), pageH: Math.max(de.scrollHeight, b ? b.scrollHeight : 0), natural: naturalSize(), dead })
    } catch (e) {
      post({ type: 'measured', id: d.id, error: String((e && e.message) || e) })
    }
  }

  // ── 设计体检：在画好的页面上实测常见毛病，标在页面上，报给右侧栏（给人看的文字由右侧栏按界面语言拼） ──
  //
  //   hscroll 超出屏幕（会横向滚动 / 被切掉），clipped 文字被截断，overflow 文字超出框，overlap 文字叠在一起
  //   contrast 对比度不够，tap 点击区太小，tiny 字太小，img 图片没加载出来，fonts 字号太杂
  //   covered 被固定栏压住（滚到底也看不全），tight 离固定栏太近，jserr 页面脚本报错，missing 样式表 / 脚本 / 字体没载出来
  //   mockmiss 页面用到的字段模拟数据里没有
  //   capsule 小程序右上角的胶囊（微信画的，页面盖不住）挡住了字或按钮
  //   island 灵动岛挡住了字或按钮，homebar 底栏里的字、图标伸进底部横条区，tabbar 标签栏超过 5 项，navbar 小程序这屏没有导航栏
  //   winctl 桌面软件的窗口按钮（Mac 红绿灯 / Windows 右上角三个）挡住了字或按钮
  // 有意为之的不报：省略号（text-overflow: ellipsis）、行数截断（line-clamp）、可以滚动的区域（轮播）、很淡的装饰大字。

  const CHECK_PER = 8 // 每类最多报几条
  const CHECK_RAW = 1500 // 一排同样的会合成一条，合之前先多看些
  const CHECK_MAX = 40
  const CHECK_ATOMS = 600 // 最多看多少个带字的元素
  const CLICKABLE = 'a[href],button,[role="button"],[role="tab"],[role="link"],input:not([type="hidden"]),select,textarea,summary,[onclick],[data-href]'
  // 小程序右上角的胶囊：离屏幕顶 48（状态栏 44 + 4）、离右边 7、87×32（和右侧栏外框画的一样）
  const CAP = { top: 48, right: 7, w: 87, h: 32 }
  // 预览手机的灵动岛：离顶 11、118×34、居中（和外框 .ddp-island 一样）；矮的手机（高不到宽的 1.9 倍）没有，也没有底部横条
  const ISLAND = { top: 11, w: 118, h: 34 }
  const HOMEBAR = 34 // 底部横条区（home indicator）的高
  const NAVBAR = { top: 44, h: 44 } // 小程序导航栏：状态栏 44 下面那 44
  // 桌面软件的窗口按钮（和右侧栏外框画的一样）：Mac 红绿灯在左上 x 20、y 20 起，三个 12px 圆点隔 8；Windows 最小化 / 最大化 / 关闭在右上角，各 46×32
  const LIGHTS = { x: 20, y: 20, d: 12, gap: 8 }
  const WINBTN = { w: 46, h: 32 }
  let checkMarks = []

  const isOurs = (el) => SIG_SKIP.has(el.tagName)
  function hiddenChain(el) {
    for (let e = el; e && e.nodeType === 1; e = e.parentElement) {
      const cs = getComputedStyle(e)
      if (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse' || +cs.opacity === 0) return true
    }
    return false
  }
  function animating(el) {
    for (let e = el; e && e.nodeType === 1; e = e.parentElement) {
      try { if (e.getAnimations().some((a) => a.playState === 'running')) return true } catch { return false }
    }
    return false
  }
  function opacityChain(el, stop) {
    let o = 1
    for (let e = el; e && e.nodeType === 1 && e !== stop; e = e.parentElement) o *= +getComputedStyle(e).opacity
    return o
  }

  /**
   * 'rgb(1, 2, 3)' / 'rgba(1, 2, 3, .5)' / 'color(srgb …)' → [r, g, b, a]。
   * oklch()、oklab()、lab()、lch()、hwb()、color(display-p3 …) 这些（算好的值保留原写法，Tailwind 4 默认就是 oklch）：交给 canvas 换成 sRGB。认不出就 null
   */
  const colorMemo = new Map()
  let colorCtx = null
  function rgba(s) {
    const m = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(s)
    if (m) return [+m[1], +m[2], +m[3], m[4] == null ? 1 : m[4].endsWith('%') ? parseFloat(m[4]) / 100 : +m[4]]
    const c = /^color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+%?))?\s*\)$/.exec(s)
    if (c) return [c[1] * 255, c[2] * 255, c[3] * 255, c[4] == null ? 1 : c[4].endsWith('%') ? parseFloat(c[4]) / 100 : +c[4]]
    if (typeof s !== 'string' || !/^(?:oklch|oklab|lab|lch|hwb|hsla?|color)\(/.test(s)) return null
    if (colorMemo.has(s)) return colorMemo.get(s)
    let out = null
    try {
      if (!colorCtx) { const cv = document.createElement('canvas'); cv.width = cv.height = 1; colorCtx = cv.getContext('2d', { willReadFrequently: true }) }
      const g = colorCtx
      g.fillStyle = '#010203'
      g.fillStyle = s
      if (g.fillStyle !== '#010203') {
        g.clearRect(0, 0, 1, 1)
        g.fillRect(0, 0, 1, 1)
        const d = g.getImageData(0, 0, 1, 1).data
        out = [d[0], d[1], d[2], d[3] / 255]
      }
    } catch { out = null }
    if (colorMemo.size > 500) colorMemo.clear()
    colorMemo.set(s, out)
    return out
  }
  const over = (top, under) => {
    const a = top[3]
    return [top[0] * a + under[0] * (1 - a), top[1] * a + under[1] * (1 - a), top[2] * a + under[2] * (1 - a), 1]
  }
  const lum = (c) => {
    const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4) }
    return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2])
  }
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05) }
  const hex = (c) => '#' + c.slice(0, 3).map((v) => Math.round(v).toString(16).padStart(2, '0')).join('').toUpperCase()

  const MEDIA = new Set(['IMG', 'VIDEO', 'CANVAS', 'IFRAME', 'PICTURE', 'OBJECT', 'EMBED'])
  /**
   * 字背后的底色，和字叠上去以后的颜色：从字往下一层层叠背景色，遇到不透明（且不在半透明的组里）的为止；
   * 透明度按组算（见 compose），字的透明度也一样。中间有背景图、渐变、图片视频就说不准，返回 null。
   * 字在屏幕里时按实际叠放顺序找（字下面压着的可能不是祖先，比如首屏背景视频、不可点的装饰底）；
   * 不在屏幕里、或被滚动区裁掉的按位置找（paintedBelow）。pool：页面上画了底的元素（见 paintPool）
   */
  function backdrop(el, pt, fg, pool) {
    let chain = null
    if (pt.x >= 0 && pt.y >= 0 && pt.x < innerWidth && pt.y < innerHeight) {
      const stack = paintedAt(pt.x, pt.y) // 不可点的背景层（装饰底图、卡片底色）也算
      const i = stack.indexOf(el)
      if (i >= 0) chain = stack.slice(i)
    }
    if (!chain) chain = paintedBelow(el, pt.x, pt.y, pool())
    if (!chain) return null
    const { base, explicit, onCanvas } = canvasBase()
    const layers = []
    let floor = false
    for (const e of chain) {
      if (isOurs(e)) continue
      if (e !== el && !e.contains(el) && opacityChain(e) <= 0.01) continue // 整个透明的装饰层（淡入前、藏起来的）什么都没画
      if (MEDIA.has(e.tagName) || (e instanceof SVGElement && e.tagName.toLowerCase() !== 'svg')) return null
      const cs = getComputedStyle(e)
      if (cs.backgroundImage && cs.backgroundImage !== 'none') return null
      const c = rgba(cs.backgroundColor)
      if (!c) return null
      if (onCanvas(e) || c[3] <= 0) continue
      layers.push([e, c])
      if (c[3] >= 0.999 && opacityChain(e) >= 0.999) { floor = true; break }
    }
    if (!floor && darkOn && !explicit) return null // 深色模式下画布底色不一定是白的
    layers.reverse()
    return { color: compose(layers, base), fg: fg ? compose([...layers, [el, fg]], base) : null }
  }

  /**
   * 页面上画了东西、看得见的元素（底色、背景图、图片视频、SVG 图形）和它们现在的框，按位置找背景用。
   * 按最近的固定 / 吸顶那层（自己或祖先，没有是 null）分组，组里按竖直位置分段放（rows，每段 POOL_ROW px）
   */
  const POOL_ROW = 256
  function paintPool() {
    const groups = new Map()
    const pins = new Map()
    const held = new Map() // 祖先里有给固定定位当包含块的（transform 之类）：里面的 fixed 其实跟着它走
    const heldIn = (e) => {
      if (!e || e.nodeType !== 1) return false
      if (!held.has(e)) held.set(e, holds(getComputedStyle(e), true) || heldIn(e.parentElement))
      return held.get(e)
    }
    const pinOf = (e) => {
      if (!e || e.nodeType !== 1) return null
      if (pins.has(e)) return pins.get(e)
      const pos = getComputedStyle(e).position
      const v = pos === 'sticky' || (pos === 'fixed' && !heldIn(e.parentElement)) ? e : pinOf(e.parentElement)
      pins.set(e, v)
      return v
    }
    const all = [document.documentElement, ...(document.body ? [document.body, ...document.body.getElementsByTagName('*')] : [])]
    for (const e of all) {
      if (isOurs(e)) continue
      const svg = e instanceof SVGElement && e.tagName.toLowerCase() !== 'svg'
      const cs = getComputedStyle(e)
      if (cs.visibility !== 'visible') continue
      const c = rgba(cs.backgroundColor)
      if (!svg && !MEDIA.has(e.tagName) && c && c[3] <= 0 && cs.backgroundImage === 'none') continue
      const r = e.getBoundingClientRect()
      if (r.width < 1 || r.height < 1) continue
      const pin = pinOf(e)
      if (!groups.has(pin)) groups.set(pin, { rows: new Map(), all: [] })
      const g = groups.get(pin)
      g.all.push([e, r])
      for (let k = Math.floor(r.top / POOL_ROW), n = Math.floor(r.bottom / POOL_ROW); k <= n; k++) {
        if (!g.rows.has(k)) g.rows.set(k, [])
        g.rows.get(k).push([e, r])
      }
    }
    // 固定 / 吸顶的那些对这个字来说看得见吗：整体透明的不算（量过记着）；被它自己那一支（不包着字的那几层）裁光的不算，
    // 和字共用的滚动区暂时裁掉的照算（字滚进来时它也跟着进来）
    const gone = new Map()
    const clear = (e) => {
      if (!gone.has(e)) gone.set(e, opacityChain(e) <= 0.01)
      return gone.get(e)
    }
    const shown = (e, r, el) => !clear(e) && !!restBox(e, true, el)({ l: r.left, r: r.right, t: r.top, b: r.bottom })
    return { groups, pinOf, shown, clear }
  }

  /** 底色不透明、没有背景图、不在半透明组里：叠到它就到底了 */
  function solidFloor(e) {
    if (MEDIA.has(e.tagName) || e instanceof SVGElement) return false
    const cs = getComputedStyle(e)
    const c = rgba(cs.backgroundColor)
    return !!c && c[3] >= 0.999 && cs.backgroundImage === 'none' && opacityChain(e) >= 0.999
  }

  /**
   * 字所在这一点（视口坐标，可以在屏幕外、被滚动区裁掉）下面画着的，从字往下排：框盖住这一点、画在字下面的（祖先，或按层叠顺序在它下面的）；
   * 只算它自己那一支的裁剪。字在能滚的区域（main、横向轮播）里没滚进来时，对那个区域外面的东西（和区域自己的底）来说，
   * 字滚进来以后在区域露出来的那块里——按就近滚进来算位置（由里往外一层层挪进去）。
   * 和字不在同一个固定 / 吸顶层里的跟着窗口走，字滚进来以后它在哪说不准：横向盖得住、画在字下面、又不在到底那层（字自己的底也算）下面的，
   * 返回 null（不查）。不滚页面（滚了会打断页面自己的滚动、带着外层画布一起滚）
   */
  function paintedBelow(el, x, y, pool) {
    const mine = new Set([null]) // 和字一起动的：不固定的，和字所在的各层固定 / 吸顶
    for (let p = pool.pinOf(el); p; p = pool.pinOf(p.parentElement)) mine.add(p)
    // 字外面会裁的各层（由里往外）和字一层层挪进去以后的位置：pts[j] = 挪进了前 j 层
    const boxes = []
    const pts = [{ x, y }]
    for (let e = el.parentElement; e && e !== document.body && e !== document.documentElement; e = e.parentElement) {
      const cs = getComputedStyle(e)
      const cx = cs.overflowX !== 'visible', cy = cs.overflowY !== 'visible'
      if (!cx && !cy) continue
      const r = e.getBoundingClientRect()
      const kx = e.offsetWidth ? r.width / e.offsetWidth : 1 // 这层实际的缩放（transform、zoom），和 restBox 一样换成视口像素
      const ky = e.offsetHeight ? r.height / e.offsetHeight : 1
      const l = r.left + e.clientLeft * kx, t = r.top + e.clientTop * ky
      const q = pts[pts.length - 1]
      boxes.push(e)
      pts.push({ x: cx ? Math.min(Math.max(q.x, l + 1), l + e.clientWidth * kx - 1) : q.x, y: cy ? Math.min(Math.max(q.y, t + 1), t + e.clientHeight * ky - 1) : q.y })
    }
    // c 看到的字在哪：c 外面那几层（c 自己能滚的话也算，它的底不跟着内容走）挪进去以后
    const ptFor = (c) => { let j = 0; while (j < boxes.length && (boxes[j] === c || !boxes[j].contains(c))) j++; return pts[j] }
    const near = new Set()
    for (const pin of mine) {
      const g = pool.groups.get(pin)
      if (!g) continue
      for (const k of new Set(pts.map((p) => Math.floor(p.y / POOL_ROW)))) for (const it of g.rows.get(k) || []) near.add(it)
    }
    const below = []
    for (const [c, r] of near) {
      if (c === el || el.contains(c)) continue
      const p = ptFor(c)
      if (p.x < r.left || p.x > r.right || p.y < r.top || p.y > r.bottom) continue
      if (!paintsOver(el, c)) continue // 盖在字上面的不算
      if (!c.contains(el)) {
        const vis = restBox(c, true, el)({ l: r.left, r: r.right, t: r.top, b: r.bottom })
        if (!vis || p.x < vis.l || p.x > vis.r || p.y < vis.t || p.y > vis.b) continue
      }
      below.push(c)
    }
    below.sort((a, b) => (paintsOver(a, b) ? -1 : paintsOver(b, a) ? 1 : 0))
    const { onCanvas } = canvasBase()
    const floor = [el, ...below].find((c) => !onCanvas(c) && solidFloor(c))
    const out = pts[pts.length - 1].x // 各层都挪进去以后的横向位置
    for (const [pin, g] of pool.groups) {
      if (mine.has(pin)) continue
      for (const [c, r] of g.all) {
        if (out < r.left || out > r.right || pool.clear(c) || el.contains(c)) continue
        if (floor && paintsOver(floor, c)) continue // 在到底那层下面（同一层的字都一样，记着）
        if (paintsOver(el, c) && pool.shown(c, r, el)) return null
      }
    }
    return [el, ...below]
  }

  /** 自己那几段文字在屏幕上的矩形（每行一块） */
  function textRects(el) {
    const out = []
    const rg = document.createRange()
    for (const n of el.childNodes) {
      if (n.nodeType !== 3 || !n.nodeValue.trim()) continue
      rg.selectNodeContents(n)
      for (const r of rg.getClientRects()) {
        if (r.width >= 1 && r.height >= 1) out.push({ l: r.left, t: r.top, r: r.right, b: r.bottom })
        if (out.length >= 24) return out
      }
    }
    return out
  }

  /** 最近的一个会裁掉内容的祖先（overflow: hidden / clip），和它是不是能滚 */
  function clipperOf(el) {
    for (let e = el.parentElement; e && e !== document.body && e !== document.documentElement; e = e.parentElement) {
      const cs = getComputedStyle(e)
      const ox = cs.overflowX, oy = cs.overflowY
      if (/auto|scroll/.test(ox) || /auto|scroll/.test(oy)) return { el: e, scroll: true }
      if (/hidden|clip/.test(ox) || /hidden|clip/.test(oy)) return { el: e, scroll: false, x: /hidden|clip/.test(ox), y: /hidden|clip/.test(oy) }
    }
    return null
  }

  /**
   * 这个元素的字真正露得出来的范围：被自己和外层的 overflow: hidden / clip 裁掉的看不见（表格里一行省略号的长标题，
   * 字的矩形会一直伸到隔壁列）。会滚的容器不算裁（滚一下就露出来），到它为止；绝对定位的不受中间没定位的祖先裁
   */
  function shownIn(el) {
    const box = { l: -Infinity, t: -Infinity, r: Infinity, b: Infinity }
    let free = '' // 从里往外：'absolute' 时跳过没定位的祖先
    for (let e = el; e && e !== document.body && e !== document.documentElement; e = e.parentElement) {
      const cs = getComputedStyle(e)
      const anchor = cs.position !== 'static' || (cs.transform && cs.transform !== 'none')
      if (free === 'absolute' && !anchor) continue
      const ox = cs.overflowX, oy = cs.overflowY
      if (e !== el && (/auto|scroll/.test(ox) || /auto|scroll/.test(oy))) break
      if (cs.display !== 'inline' && (/hidden|clip/.test(ox) || /hidden|clip/.test(oy))) {
        const r = e.getBoundingClientRect()
        if (/hidden|clip/.test(ox)) { box.l = Math.max(box.l, r.left); box.r = Math.min(box.r, r.right) }
        if (/hidden|clip/.test(oy)) { box.t = Math.max(box.t, r.top); box.b = Math.min(box.b, r.bottom) }
      }
      if (cs.position === 'fixed') break
      free = cs.position === 'absolute' ? 'absolute' : ''
    }
    return box
  }

  // ── 固定栏：贴着视口上 / 下边、横着铺开的固定 / 吸顶吸底 / 绝对定位的块（顶栏、Tab 栏、底部按钮条） ──

  const BAR_MAX = 0.4 // 栏最高占视口的这么多
  const se = () => document.scrollingElement || document.documentElement

  /** 能上下滚的地方：页面本身，和里面 overflow 是 auto / scroll 的区域（App 常把内容放在一个能滚的 main 里） */
  function scrollAreas() {
    const out = []
    if (se().scrollHeight > innerHeight + 1) out.push(se())
    const all = document.body.getElementsByTagName('*')
    for (let i = 0; i < all.length && out.length < 20; i++) {
      const el = all[i]
      if (el.scrollHeight <= el.clientHeight + 1 || el.clientHeight < 40 || isOurs(el)) continue
      if (/auto|scroll|overlay/.test(getComputedStyle(el).overflowY)) out.push(el)
    }
    return out
  }
  /** 都滚到顶 / 底（instant：页面写了 scroll-behavior: smooth 也一下到位） */
  function scrollAll(areas, end) {
    for (const el of areas) {
      const top = end ? el.scrollHeight : 0
      if (el === se()) scrollTo({ left: scrollX, top, behavior: 'instant' })
      else el.scrollTo({ left: el.scrollLeft, top, behavior: 'instant' })
    }
  }

  /** 滚完等两帧、再等新露出来的图和字体（页面的滚动监听、懒加载的图有机会跟上），再截图 */
  const afterScroll = (v) => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(v)))).then((v2) => settle().then(() => v2, () => v2))

  function barsAt(edge, inflow = false) {
    const out = []
    const vw = innerWidth, vh = innerHeight
    // inflow：页面本身不滚（flex / grid 撑满一屏、中间内容区自己滚）时，贴着屏幕边的普通元素也算栏
    const shell = inflow && (document.scrollingElement || document.documentElement).scrollHeight <= vh + 2
    const all = document.body.getElementsByTagName('*')
    for (let i = 0; i < all.length; i++) {
      const el = all[i]
      if (isOurs(el)) continue
      const pos = getComputedStyle(el).position
      if (pos !== 'fixed' && pos !== 'sticky' && pos !== 'absolute' && !shell) continue
      if (out.some((b) => b.el.contains(el))) continue // 栏里面的东西
      const r = el.getBoundingClientRect()
      if (r.width < vw * 0.5 || r.height < 16 || r.height > vh * BAR_MAX) continue
      if (edge === 'bottom' ? Math.abs(r.bottom - vh) > 2 : Math.abs(r.top) > 2) continue
      if (hiddenChain(el)) continue
      out.push({ el, r, pos, edge })
    }
    return out
  }

  /** 这一点上最上面那个元素（我们自己画的框不算） */
  const topAt = (x, y) => {
    const cx = Math.max(0, Math.min(innerWidth - 1, x)), cy = Math.max(0, Math.min(innerHeight - 1, y))
    for (const e of document.elementsFromPoint(cx, cy)) if (!isOurs(e)) return e
    return null
  }
  /** 栏在这一点是不是不透明的（有底色 / 背景图 / 毛玻璃，或者压着的是栏里的字、图标） */
  function barSolid(top, bar) {
    if (top !== bar && (MEDIA.has(top.tagName) || top instanceof SVGElement || ownText(top))) return true
    for (let e = top; e && e.nodeType === 1; e = e.parentElement) {
      const cs = getComputedStyle(e)
      const c = rgba(cs.backgroundColor)
      if ((c && c[3] > 0.5) || (cs.backgroundImage && cs.backgroundImage !== 'none') || (cs.backdropFilter && cs.backdropFilter !== 'none')) return true
      if (e === bar) break
    }
    return false
  }

  /**
   * 固定栏压没压住内容：没滚时看顶栏，滚到底（页面和里面能滚的区域）时看底栏。
   * 压住了报 covered；最近的字离栏不到 8px 报 tight。量完马上滚回去（同一帧里，看不到跳动）。
   * 返回每条栏的高度和离内容的距离（负数 = 压住了这么多）
   */
  /** 这一点在元素的某个外层（overflow 不是 visible 的）外面：被裁掉了，看不见 */
  function clippedAt(el, x, y) {
    for (let e = el.parentElement; e && e !== document.body && e !== document.documentElement; e = e.parentElement) {
      const cs = getComputedStyle(e)
      if (cs.overflowX !== 'visible' || cs.overflowY !== 'visible') {
        const r = e.getBoundingClientRect()
        if (x < r.left - 1 || x > r.right + 1 || y < r.top - 1 || y > r.bottom + 1) return true
      }
      if (cs.position === 'fixed') break // 固定定位的外层不再受更外面的裁剪
    }
    return false
  }

  /**
   * 栏上凸出来的那块（底栏中间的「+」圆钮、顶栏垂下来的头像）：栏本身没压住、凸出来的压住了也算。
   * 栏外面的字被它盖住 → covered（要再多留边距）；栏里自己的字（「记一笔」）被它盖住 → overlap。
   */
  function bumpCheck(add, atoms, bar, edge, covered) {
    const b = bar.r
    const bumps = []
    for (const d of bar.el.querySelectorAll('*')) {
      if (isOurs(d) || bumps.some((x) => x.el.contains(d))) continue
      const r = d.getBoundingClientRect()
      if (r.width < 12 || r.height < 12) continue
      if ((edge === 'bottom' ? b.top - r.top : r.bottom - b.bottom) < 4) continue
      if (hiddenChain(d)) continue
      bumps.push({ el: d, r })
    }
    for (const bump of bumps) {
      const p = bump.r
      for (const a of atoms) {
        if (covered.has(a.el) || bump.el.contains(a.el) || a.el.contains(bump.el)) continue
        const inBar = bar.el.contains(a.el)
        for (const r of textRects(a.el)) {
          const l = Math.max(r.l, p.left), rr = Math.min(r.r, p.right)
          if (rr - l < 2) continue
          // 栏外的字只看伸出栏的那段（栏本身压住的上面已经查过）；栏里的字看和凸块叠着的那段
          const lo = inBar ? p.top : edge === 'bottom' ? p.top : b.bottom
          const hi = inBar ? p.bottom : edge === 'bottom' ? b.top : p.bottom
          const t = Math.max(r.t, lo), bt = Math.min(r.b, hi)
          if (bt - t < 2) continue
          const x = (l + rr) / 2, y = (t + bt) / 2
          if (clippedAt(a.el, x, y)) continue
          const top = topAt(x, y)
          if (!top || !bump.el.contains(top) || !barSolid(top, bump.el)) continue
          covered.add(a.el)
          if (inBar) add('overlap', a.el, { other: nameOf(bump.el), otherText: ownText(bump.el).slice(0, 40), otherSel: cssPath(bump.el), px: Math.round(bt - t) }, 2)
          else add('covered', a.el, { px: Math.round(bt - t), edge, bar: `${nameOf(bar.el)} 凸出来的 ${nameOf(bump.el)}` }, 2)
          break
        }
      }
    }
  }

  function edgeCheck(add, atoms) {
    const areas = scrollAreas()
    const was = areas.map((el) => [el, el.scrollLeft, el.scrollTop])
    const out = []
    const covered = new Set()
    const look = (edge) => {
      for (const bar of barsAt(edge)) {
        const b = bar.r
        let near = null // 离栏最近的那行字：{ d, el }
        for (const a of atoms) {
          if (bar.el.contains(a.el) || covered.has(a.el)) continue
          for (const r of textRects(a.el)) {
            if (r.r <= b.left + 1 || r.l >= b.right - 1 || r.b <= 0 || r.t >= innerHeight) continue // 和栏不在一竖条上、不在视口里
            // 离栏多远（负数 = 伸进栏里了）；没滚时的顶栏、滚到底时的底栏后面的字已经没法再滚出来了，也算
            const d = edge === 'bottom' ? b.top - r.b : r.t - b.bottom
            if (d > 120) continue
            const x = (Math.max(r.l, b.left) + Math.min(r.r, b.right)) / 2
            const y = d < 0 ? (Math.max(r.t, b.top) + Math.min(r.b, b.bottom)) / 2 : (r.t + r.b) / 2
            if (clippedAt(a.el, x, y)) continue // 被外层裁掉了，本来就看不见
            const top = topAt(x, y)
            if (!top) continue
            const mine = a.el === top || a.el.contains(top)
            const under = !mine && bar.el.contains(top) && barSolid(top, bar.el)
            if (!mine && !under) continue // 被别的东西挡着、或者裁掉了：不算
            if (mine && d < 0) continue // 字画在栏上面（层级更高）：没被压住，也不算进离内容多远
            if (!near || d < near.d) near = { d, el: a.el }
            if (under && d < -2) {
              covered.add(a.el)
              add('covered', a.el, { px: Math.round(-d), edge, bar: nameOf(bar.el) }, 2)
              break
            }
          }
        }
        if (near && near.d >= 0 && near.d < 8 && !covered.has(near.el)) add('tight', near.el, { px: Math.round(near.d), edge, bar: nameOf(bar.el) }, 1)
        bumpCheck(add, atoms, bar, edge, covered)
        out.push({ edge, name: nameOf(bar.el), pos: bar.pos, h: Math.round(b.height), gap: near ? Math.round(near.d) : null })
      }
    }
    try {
      scrollAll(areas, false)
      look('top')
      if (areas.length) scrollAll(areas, true)
      look('bottom')
    } finally {
      for (const [el, x, y] of was) {
        if (el === se()) scrollTo({ left: x, top: y, behavior: 'instant' })
        else el.scrollTo({ left: x, top: y, behavior: 'instant' })
      }
    }
    return { bars: out, areas: areas.filter((el) => el !== se()).length }
  }

  /**
   * 体检附图：把出问题的元素摆回量的时候的样子（被栏压住的滚到顶 / 底，别的滚到屏幕中间），
   * 红框圈出它（叠字时两个都圈；被栏压住的把栏调成半透明，透出下面的字），
   * 给出裁剪范围（整页坐标；连上叠着的元素、压住它的栏，四周留 24px，至少约 40% 宽、30% 高，不伸出视口，看得到周围的排版）。
   * also：挨着的几条问题的元素，在图里的也圈上，inside 里说哪几个在图里。
   * 叠着的另一个用橙色虚线框；upper 说哪个画在上面（self / other）；label 是标在红框上的数字（如「压住 44px」）。
   * 元素没了、没有大小、不在屏幕里给 null
   */
  let cutMarks = []
  let cutUndo = []
  async function cropAt({ sel, other, edge, hscroll, also = [], label = '' }) {
    for (const m of cutMarks) m.remove()
    for (const f of cutUndo) f()
    cutMarks = []
    cutUndo = []
    const q = (s) => { try { return s ? document.querySelector(s) : null } catch { return null } }
    const el = q(sel)
    if (!el) return null
    if (edge === 'top' || edge === 'bottom') scrollAll(scrollAreas(), edge === 'bottom')
    else {
      try { el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' }) } catch { el.scrollIntoView() }
      if (hscroll) scrollTo({ left: 0, top: scrollY, behavior: 'instant' }) // 伸出屏幕的：照用户看到的截，别横着滚过去
    }
    await afterScroll()
    const vw = document.documentElement.clientWidth || innerWidth, vh = innerHeight
    const box = (e) => { const r = e && e.getBoundingClientRect(); return r && (r.width >= 1 || r.height >= 1) ? r : null }
    const own = box(el)
    if (!own || own.bottom <= 0 || own.top >= vh || own.right <= 0 || own.left >= vw) return null
    const parts = [own]
    const o = q(other)
    const oth = box(o)
    if (oth) parts.push(oth)
    if (edge) {
      const bar = barsAt(edge).find((b) => b.r.left < own.right && b.r.right > own.left)
      if (bar) {
        parts.push(bar.r)
        const was = bar.el.style.getPropertyValue('opacity'), pri = bar.el.style.getPropertyPriority('opacity')
        bar.el.style.setProperty('opacity', '0.3', 'important')
        cutUndo.push(() => { if (was) bar.el.style.setProperty('opacity', was, pri); else bar.el.style.removeProperty('opacity') })
      }
    }
    const { root } = fxRoot()
    const mark = (e, cls = '', text = '') => {
      const r = docRect(e)
      const d = document.createElement('div')
      d.className = 'cut' + cls
      Object.assign(d.style, { left: r.left - 3 + 'px', top: r.top - 3 + 'px', width: r.width + 6 + 'px', height: r.height + 6 + 'px' })
      if (text) {
        const t = document.createElement('b')
        t.textContent = String(text).slice(0, 40)
        d.append(t)
        if (e.getBoundingClientRect().top < 30) d.classList.add('low') // 上面放不下：标在框下面
      }
      root.append(d)
      cutMarks.push(d)
    }
    mark(el, '', label)
    if (oth) mark(o, ' alt')
    // 叠着的两个：重叠那块中间最上面的是谁
    let upper = ''
    if (oth) {
      const x = (Math.max(own.left, oth.left) + Math.min(own.right, oth.right)) / 2, y = (Math.max(own.top, oth.top) + Math.min(own.bottom, oth.bottom)) / 2
      const top = topAt(x, y)
      upper = top && el.contains(top) ? 'self' : top && o.contains(top) ? 'other' : ''
    }
    // 至少 min 那么大（太小看不出周围），先居中撑开，再挪回视口里
    const fit = (a, z, min, max) => {
      if (z - a < min) { const c = (a + z) / 2; a = c - min / 2; z = c + min / 2 }
      if (a < 0) { z -= a; a = 0 }
      if (z > max) { a -= z - max; z = max }
      return [Math.max(0, a), Math.min(max, z)]
    }
    const [l, r] = fit(Math.min(...parts.map((x) => x.left)) - 24, Math.max(...parts.map((x) => x.right)) + 24, Math.min(vw, Math.max(320, vw * 0.4)), vw)
    const [t, b] = fit(Math.min(...parts.map((x) => x.top)) - 24, Math.max(...parts.map((x) => x.bottom)) + 24, Math.min(vh, Math.max(200, vh * 0.3)), vh)
    if (r - l < 1 || b - t < 1) return null
    // 挨着的：至少一半在图里才算、才圈
    const inside = (Array.isArray(also) ? also : []).slice(0, 12).map((s) => {
      const e = q(s)
      const x = box(e)
      if (!x) return false
      const iw = Math.min(x.right, r) - Math.max(x.left, l), ih = Math.min(x.bottom, b) - Math.max(x.top, t)
      const ok = iw > 0 && ih > 0 && iw * ih >= 0.5 * x.width * Math.max(1, x.height)
      if (ok && e !== el && e !== o) mark(e)
      return ok
    })
    return { x: Math.round(l + scrollX), y: Math.round(t + scrollY), w: Math.round(r - l), h: Math.round(b - t), inside, upper }
  }

  /**
   * 两段字叠在一起，多半是哪儿挪了位置：从两个元素往上到共同的外层，找负 margin、绝对定位、transform。
   * 给 { sel, prop, value }（体检再按它找是哪条规则、哪个文件第几行），找不到给 null
   */
  function causeOf(A, B) {
    const chain = (e) => {
      const out = []
      for (let x = e; x && x !== document.body && !x.contains(e === A ? B : A) && out.length < 6; x = x.parentElement) out.push(x)
      return out
    }
    const both = [...chain(A), ...chain(B)]
    for (const e of both) {
      const cs = getComputedStyle(e)
      for (const side of ['top', 'left', 'bottom', 'right']) {
        const v = cs.getPropertyValue('margin-' + side)
        if (parseFloat(v) < -1) return { sel: cssPath(e), prop: 'margin-' + side, value: v }
      }
    }
    for (const e of both) {
      const pos = getComputedStyle(e).position
      if (pos === 'absolute' || pos === 'fixed') return { sel: cssPath(e), prop: 'position', value: pos }
    }
    for (const e of both) {
      if (getComputedStyle(e).transform !== 'none') return { sel: cssPath(e), prop: 'transform', value: '' }
    }
    return null
  }

  /** 页面里引用的地址 → 设计目录里的相对路径（同一个预览服务器上的）；外网的给 '' */
  function relOf(src) {
    try {
      const u = new URL(src, here())
      if (u.origin !== hereUrl().origin) return ''
      return decodeURIComponent(u.pathname).replace(/^\/+/, '')
    } catch { return '' }
  }

  // 一条样式管着一排元素（表格每行的按钮、列表每项的小字）：三处以上同样的只留头一个，记下同样的还有几处（like），别把别的问题挤掉
  const ALIKE = { contrast: (x) => `${x.fg}|${x.bg}|${x.need}`, tap: (x) => Math.min(x.w, x.h), tiny: (x) => x.size }
  // 第几个、类名里的编号（组件库给每列编的 el-table_1_column_3）不算不同；表格里是第几列算（各列多半各有各的样式）
  const plainSel = (s) => s.split(' > ').map((x) => (/^td\b/.test(x) ? x : x.replace(/:nth-of-type\(\d+\)/g, '')).replace(/\.[\w-]+/g, (m) => m.replace(/\d+/g, '#'))).join(' > ')
  const alikeKey = (it) => (it.el && ALIKE[it.type] ? `${it.type}|${plainSel(it.sel)}|${ALIKE[it.type](it)}` : '')
  function mergeAlike(issues) {
    const groups = new Map()
    const keyOf = alikeKey
    for (const it of issues) { const k = keyOf(it); if (k) groups.set(k, [...(groups.get(k) || []), it]) }
    const per = {}
    return issues.filter((it) => {
      const g = groups.get(keyOf(it))
      if (g && g.length > 2) {
        if (g[0] !== it) return false
        it.like = g.length - 1 + g.reduce((n, x) => n + (x.extra || 0), 0)
        delete it.extra
        it.likeText = [...new Set(g.map((x) => x.text.slice(0, 12)))].filter((x) => x && x !== it.text.slice(0, 12)).slice(0, 3)
      }
      return (per[it.type] = (per[it.type] || 0) + 1) <= CHECK_PER
    })
  }

  /**
   * 量一遍。返回 { issues, metrics }：metrics 是量的时候视口多大、页面多高、有哪些固定栏，
   * 让模型知道量的是什么（不只是一句「没问题」）
   */
  function runCheck(kind) {
    const issues = []
    const per = {}
    const rows = new Map() // 同一条样式管着的一排：头一个、收了几个
    const add = (type, el, extra, sev = 1) => {
      if ((per[type] = (per[type] || 0) + 1) > (ALIKE[type] ? CHECK_RAW : CHECK_PER)) return
      const r = el ? docRect(el) : null
      const it = { type, sev, el, sel: el ? cssPath(el) : '', name: el ? nameOf(el) : '', text: el ? ownText(el).slice(0, 40) : '', rect: r ? { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) } : null, ...extra }
      // 同一条样式的收四个就够说明白了，再多只记个数：几百行的表格别把后面别的问题挤没了
      const k = alikeKey(it)
      if (k) {
        const g = rows.get(k)
        if (g && g.n >= 4) { g.it.extra = (g.it.extra || 0) + 1; return }
        if (g) g.n++
        else rows.set(k, { it, n: 1 })
      }
      issues.push(it)
    }
    const body = document.body
    if (!body) return []
    const vw = document.documentElement.clientWidth || innerWidth

    // 带字的元素
    const atoms = []
    const all = body.getElementsByTagName('*')
    for (let i = 0; i < all.length && atoms.length < CHECK_ATOMS; i++) {
      const el = all[i]
      if (isOurs(el) || el.closest('dsh-design-picker,dsh-design-fx,dsh-design-edit,script,style,noscript,template,svg') || inFrame(el)) continue
      if (!ownText(el)) continue
      const cs = getComputedStyle(el)
      if (cs.display === 'none' || cs.visibility !== 'visible') continue
      const rects = textRects(el)
      if (!rects.length || hiddenChain(el)) continue
      atoms.push({ el, cs, rects })
    }

    // 1. 超出屏幕：最外面那个伸出去的元素（在能横向滚动的区域里的不算，那是轮播）
    const sw = document.documentElement.scrollWidth
    const culprits = []
    for (let i = 0; i < all.length && culprits.length < 3; i++) {
      const el = all[i]
      if (isOurs(el)) continue
      const r = el.getBoundingClientRect()
      if (r.width < 1 || r.height < 1) continue
      // 按 innerWidth 算：100vw 的块在有滚动条的系统上会多出一条滚动条宽，不算它
      const out = Math.max(r.right - innerWidth, -r.left)
      if (out <= 2) continue
      const cs = getComputedStyle(el)
      if (cs.position === 'fixed') continue
      const p = el.parentElement
      if (p && p !== body) {
        const pr = p.getBoundingClientRect()
        if (Math.max(pr.right - innerWidth, -pr.left) > 2) continue // 爸爸已经伸出去了，报爸爸
      }
      const cl = clipperOf(el)
      if (cl) continue // 在会滚 / 会裁的容器里：轮播、跑马灯，或者归「被截断」管
      if (hiddenChain(el)) continue
      culprits.push({ el, out: Math.round(out) })
    }
    if (kind !== 'diagram') for (const c of culprits) add('hscroll', c.el, { px: c.out, scroll: sw > vw + 1 }, 2)

    // 2. 文字被截断 / 超出框：自己的字伸出了所在的块（行内元素看外面那个块）。
    //    Range 量到的是排版后的位置，被裁掉的部分也量得到
    const clampOf = (cs) => (cs.webkitLineClamp && cs.webkitLineClamp !== 'none') || (cs.lineClamp && cs.lineClamp !== 'none')
    for (const a of atoms) {
      const { el } = a
      let box = el
      while (box.parentElement && /^(inline|contents)$/.test(getComputedStyle(box).display)) box = box.parentElement
      const bcs = box === el ? a.cs : getComputedStyle(box)
      if (box !== body && box !== document.documentElement && box.clientWidth > 0) {
        const br = box.getBoundingClientRect()
        const dx = Math.max(0, ...a.rects.map((r) => Math.max(r.r - br.right, br.left - r.l)))
        const dy = Math.max(0, ...a.rects.map((r) => Math.max(r.b - br.bottom, br.top - r.t)))
        const ox = bcs.overflowX, oy = bcs.overflowY
        // 大字的字形本来就会比行框宽、高一点（字距收紧、行高小于 1），差一点不算
        const slack = Math.max(3, (parseFloat(a.cs.fontSize) || 16) * 0.2)
        if (dx > slack && !/auto|scroll/.test(ox) && bcs.textOverflow !== 'ellipsis') { add(/hidden|clip/.test(ox) ? 'clipped' : 'overflow', el, { px: Math.round(dx) }, 2); continue }
        if (dy > slack && !/auto|scroll/.test(oy) && !clampOf(bcs)) { add(/hidden|clip/.test(oy) ? 'clipped' : 'overflow', el, { px: Math.round(dy) }, 2); continue }
      }
      // 被更外面的容器裁掉
      const cl = clipperOf(box)
      if (cl && !cl.scroll) {
        const box = cl.el.getBoundingClientRect()
        const cut = Math.max(...a.rects.map((r) => Math.max(cl.x ? r.r - box.right : 0, cl.x ? box.left - r.l : 0, cl.y ? r.b - box.bottom : 0, cl.y ? box.top - r.t : 0)))
        const ccs = getComputedStyle(cl.el)
        if (cut > 2 && ccs.textOverflow !== 'ellipsis' && !clampOf(ccs)) add('clipped', el, { px: Math.round(cut) }, 2)
      }
    }

    // 3. 文字叠在一起：不同元素的文字矩形（逐行）重叠超过小的那块的 30%；很淡的装饰字不算。
    //    一个在固定的顶栏 / 底栏里、一个在页面内容里的不算：内容滚动时本来就从栏下面过，滚到头还被压住由第 11 项（covered）查
    const pinBars = [...barsAt('top'), ...barsAt('bottom')].map((b) => b.el)
    const pins = new Map()
    const pinOf = (i) => {
      if (pins.has(i)) return pins.get(i)
      let hit = null
      for (let e = atoms[i].el; e && e !== document.body; e = e.parentElement) {
        const pos = getComputedStyle(e).position
        if (pinBars.includes(e) || pos === 'fixed' || pos === 'sticky') { hit = e; break }
      }
      pins.set(i, hit)
      return hit
    }
    // 字的矩形是字体的上下沿（比字号高一截），大字行高收得紧时会伸进上下的字里、其实没碰到（「zhēng fā」压在「蒸发」上面）：
    // 照 1.0.1 的矩形比，算叠了的再按行高居中收一收看：收完上下完全分开（两行的行框本身没叠）才不报，收完还叠着就照报。
    // 行高是没缩放的 CSS 像素，矩形是屏幕上的：页面用 transform / zoom 把整张幻灯片放大缩小时先换成一样的单位
    // 横竖缩放不一样（scaleY 拉伸、转了角度）或者量不出来：返回 null，照 1.0.1 原样比
    const scaleOf = (el) => {
      try {
        const w = el.offsetWidth, h = el.offsetHeight
        if (!(w > 0) || !(h > 0)) return null
        const b = el.getBoundingClientRect()
        const kx = b.width / w, ky = b.height / h
        if (!Number.isFinite(kx) || !Number.isFinite(ky) || !(ky > 0.05 && ky < 20)) return null
        return Math.abs(kx - ky) <= Math.max(kx, ky) * 0.03 + 2 / Math.min(w, h) ? ky : null
      } catch { return null }
    }
    // 只收一种：横排、行高写成数字而且不小于字号、字全是中日韩文字（方块字不出字身，行框本身不会叠，伸出去的只是字体上下沿）。
    // 带拉丁字母的（É 的重音、y g 的下伸会出行框）、行高比字号小（两行大字真可能压在一起）、行高 normal、竖排、
    // 转了角度的字（矩形比一行高得多），都照 1.0.1 原样比
    const CJK_ONLY = /^[\s\d\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff01-\uff5e\uac00-\ud7af·.,:;!?%()"'“”‘’《》—–-]+$/
    const HAS_CJK = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]/
    const inkOf = (r, cs, el) => {
      const own = ownText(el)
      if (!CJK_ONLY.test(own) || !HAS_CJK.test(own)) return r
      const fs = parseFloat(cs.fontSize) || 0
      const lh = parseFloat(cs.lineHeight)
      if (!fs || !Number.isFinite(lh) || lh < fs || /^(vertical|sideways)/.test(cs.writingMode || '')) return r
      const k = scaleOf(el)
      if (k == null) return r
      const keep = lh * k
      if (r.b - r.t <= keep || r.b - r.t > keep * 2) return r
      const mid = (r.t + r.b) / 2
      return { ...r, t: mid - keep / 2, b: mid + keep / 2 }
    }
    const boxes = []
    atoms.forEach((a, i) => {
      const fg = rgba(a.cs.color)
      if (fg && fg[3] * opacityChain(a.el) < 0.35) return
      const see = shownIn(a.el)
      for (const x of a.rects) {
        const r = { ...x, l: Math.max(x.l, see.l), t: Math.max(x.t, see.t), r: Math.min(x.r, see.r), b: Math.min(x.b, see.b) }
        if (r.r - r.l > 0 && r.b - r.t >= 4) boxes.push({ ...r, i, ink: inkOf(r, a.cs, a.el) })
      }
    })
    boxes.sort((x, y) => x.t - y.t)
    const pairs = new Set()
    for (let i = 0; i < boxes.length; i++) {
      const p = boxes[i]
      for (let j = i + 1; j < boxes.length && boxes[j].t < p.b; j++) {
        const q = boxes[j]
        if (q.i === p.i) continue
        const ow = Math.min(p.r, q.r) - Math.max(p.l, q.l)
        const oh = Math.min(p.b, q.b) - Math.max(p.t, q.t)
        if (ow <= 3 || oh <= 3) continue
        const small = Math.min((p.r - p.l) * (p.b - p.t), (q.r - q.l) * (q.b - q.t))
        if (ow * oh < small * 0.3) continue
        if (Math.min(p.ink.b, q.ink.b) - Math.max(p.ink.t, q.ink.t) <= 3) continue // 行框上下分开：只是字体上下沿伸过去了
        const A = atoms[p.i].el, B = atoms[q.i].el
        if (A.contains(B) || B.contains(A)) continue
        if (!pinOf(p.i) !== !pinOf(q.i)) continue
        const key = Math.min(p.i, q.i) + ':' + Math.max(p.i, q.i)
        if (pairs.has(key)) continue
        pairs.add(key)
        add('overlap', A, { other: nameOf(B), otherText: ownText(B).slice(0, 40), otherSel: cssPath(B), px: Math.round(oh), cause: causeOf(A, B) }, 2)
      }
    }

    // 4. 对比度（WCAG：正文 4.5，大字 3）。取底色那段装一次「量画着什么」的临时样式（见 withProbe），量完撤掉
    const sizes = new Map()
    // 字太小的下限：简历、单据证书按印刷算（正文 9pt 约 12px），11 起；嵌入式 >320 宽至少 14px；海报/幻灯片与数据大屏按视口换算
    const tinyMin = kind === 'app' || kind === 'miniprogram' ? 10 : kind === 'tablet' || kind === 'desktop' || kind === 'resume' || kind === 'document' ? 11 : kind === 'embedded' ? (vw <= 320 ? 12 : 14) : kind === 'poster' ? Math.max(18, Math.round(vw / 55)) : kind === 'slides' ? Math.max(15, Math.round(vw / 80)) : kind === 'bigscreen' ? Math.max(14, Math.round(vw / 120)) : 12
    let pool = null
    const poolOf = () => pool || (pool = paintPool()) // 有字不在屏幕里才建
    withProbe(() => { for (const a of atoms) {
      const { el, cs } = a
      const px = parseFloat(cs.fontSize) || 0
      sizes.set(Math.round(px * 2) / 2, (sizes.get(Math.round(px * 2) / 2) || 0) + 1)
      if (px && px < tinyMin && !el.closest('sup,sub')) add('tiny', el, { size: Math.round(px * 10) / 10, min: tinyMin }, 1)
      if (el.closest(':disabled,[aria-disabled="true"]')) continue
      const fill = cs.webkitTextFillColor
      let fg = rgba(fill && fill !== cs.color ? fill : cs.color)
      if (!fg || fg[3] === 0) continue // 渐变字之类
      const r0 = a.rects[0]
      const op = opacityChain(el)
      // 半透明还在变的（淡入动画、跟着滚动渐显的）量的是中间状态，不算
      if (op < 0.999 && (!inView(el) || animating(el))) continue
      const bd = backdrop(el, { x: (r0.l + r0.r) / 2, y: (r0.t + r0.b) / 2 }, fg, poolOf)
      if (!bd || !bd.fg) continue
      fg = bd.fg
      const cr = ratio(fg, bd.color)
      const bold = +cs.fontWeight >= 700
      const need = px >= 24 || (bold && px >= 18.66) ? 3 : 4.5
      if (cr < need - 0.05) add('contrast', el, { ratio: Math.round(cr * 100) / 100, need, fg: hex(fg), bg: hex(bd.color) }, cr < need * 0.75 ? 2 : 1)
    } })

    // 5. 点击区太小（App / 小程序 / 平板 44，网页 24，嵌入式屏幕小屏 36、一般 44；文字中间的链接不算；
    //    用鼠标点的网页里，一行字高的文字链接上下留得开、不挨着别的可点的也不算，和 WCAG 2.5.8 的间距例外一样）
    const minTap = kind === 'embedded' ? (vw <= 480 ? 36 : 44) : kind === 'app' || kind === 'miniprogram' || kind === 'tablet' ? 44 : kind === 'web' || kind === 'email' || kind === 'desktop' || kind === 'dshplugin' || kind === 'framed' ? 24 : 0
    if (minTap) {
      const small = []
      let targets = null
      // 看得见边框或底色的按钮：框多大就是多大，周围空也不放过；框只比字高一点的是被压扁了（盖样式时把上下内边距清掉了）
      const boxed = (cs) => (parseFloat(cs.borderTopWidth) > 0 && cs.borderTopStyle !== 'none' && (rgba(cs.borderTopColor) || [0, 0, 0, 0])[3] > 0.05) || (rgba(cs.backgroundColor) || [0, 0, 0, 0])[3] > 0.05 || cs.backgroundImage !== 'none'
      // 图标字体（字写的是 menu、画出来是图标）、表单控件、手机宽度的网页（用手指点）都不放过
      const roomy = (el, r) => {
        if (minTap !== 24 || vw <= 480 || r.width < minTap || r.height < 12 || !/[\p{L}\p{N}]/u.test(el.textContent) || el.matches('select,input,textarea') || /icon|symbol|awesome/i.test(getComputedStyle(el).fontFamily)) return false
        targets = targets || [...body.querySelectorAll(CLICKABLE)].map((e) => ({ e, r: e.getBoundingClientRect() })).filter((x) => x.r.width > 0 && x.r.height > 0)
        if (targets.length > 3000) return false
        const grow = (q) => { const d = Math.max(0, minTap - q.height) / 2; return [q.top - d, q.bottom + d] }
        const [t, b] = grow(r)
        return !targets.some((x) => {
          const side = Math.max(0, minTap - x.r.width) / 2 // 旁边是个小图标：它也要占 24 宽
          if (x.e === el || x.e.contains(el) || el.contains(x.e) || x.r.right + side <= r.left || x.r.left - side >= r.right) return false
          const [t2, b2] = grow(x.r)
          return t2 < b - 0.5 && b2 > t + 0.5
        })
      }
      for (const el of body.querySelectorAll(CLICKABLE)) {
        if (isOurs(el) || el.closest('dsh-design-picker,dsh-design-fx,dsh-design-edit') || inFrame(el)) continue
        const r = el.getBoundingClientRect()
        if (r.width < 1 || r.height < 1 || (r.width >= minTap && r.height >= minTap)) continue
        const cs = getComputedStyle(el)
        if (cs.display === 'inline' && el.parentElement && ownText(el.parentElement)) continue // 一段话里的链接
        if (el.closest(CLICKABLE) !== el && el.parentElement && el.parentElement.closest(CLICKABLE)) continue // 外面一层已经是可点的
        const box = boxed(cs)
        if (hiddenChain(el) || (!box && roomy(el, r))) continue
        small.push({ el, w: Math.round(r.width), h: Math.round(r.height), flat: box && !!el.textContent.trim() && r.height < parseFloat(cs.fontSize) * 1.5 })
      }
      small.sort((x, y) => Math.min(x.w, x.h) - Math.min(y.w, y.h))
      for (const s of small) add('tap', s.el, { w: s.w, h: s.h, min: minTap, ...(s.flat ? { flat: true } : {}) }, s.flat || Math.min(s.w, s.h) < minTap * 0.6 ? 2 : 1)
    }

    // 6. 图片没加载出来 & 缺失 alt
    let noAlt = 0
    for (const img of body.querySelectorAll('img')) {
      if (hiddenChain(img)) continue
      if (img.complete && img.naturalWidth === 0 && img.getAttribute('src')) add('img', img, { src: img.getAttribute('src').slice(0, 80) }, 2)
      else if (noAlt < 3 && img.getAttribute('alt') === null && img.getAttribute('aria-hidden') !== 'true' && img.getAttribute('role') !== 'presentation') {
        const r = img.getBoundingClientRect()
        if (r.width >= 32 && r.height >= 32) { add('imgalt', img, { src: (img.getAttribute('src') || '').slice(0, 60) }, 1); noAlt++ }
      }
    }

    // 7. 图片被拉变形：object-fit 是默认的 fill，显示的宽高比和原图差 4% 以上（SVG 自己保持比例，不算）
    for (const img of body.querySelectorAll('img')) {
      if (!img.complete || !img.naturalWidth || !img.naturalHeight || hiddenChain(img)) continue
      if (/\.svg(\?|#|$)|^data:image\/svg/i.test(img.currentSrc || img.src || '')) continue
      const r = img.getBoundingClientRect()
      if (r.width < 24 || r.height < 24) continue
      if ((getComputedStyle(img).objectFit || 'fill') !== 'fill') continue
      const skew = (r.width / r.height) / (img.naturalWidth / img.naturalHeight)
      if (Math.abs(Math.log(skew)) > Math.log(1.04)) add('distort', img, { nw: img.naturalWidth, nh: img.naturalHeight, w: Math.round(r.width), h: Math.round(r.height) }, 1)
    }

    // 8. 一行太长（网页 / 邮件 / 平板）：成段的字一行超过约 45 个汉字或 90 个字母，读着累。
    //    最宽那行有几个字宽（汉字一个字 1em，字母平均约 0.5em）；要折了行才算（一行写完的标题不管）；同一屏报几处就够
    if (kind === 'web' || kind === 'email' || kind === 'tablet') {
      let long = 0
      for (const a of atoms) {
        if (long >= 3) break
        const text = ownText(a.el)
        if (text.length < 60 || new Set(a.rects.map((r) => Math.round(r.t))).size < 2) continue
        const px = parseFloat(a.cs.fontSize) || 16
        const cjk = (text.match(/[\u3400-\u9fff\uf900-\ufaff]/g) || []).length > text.length * 0.3
        const max = cjk ? 45 : 90
        const per = Math.round(Math.max(...a.rects.map((r) => r.r - r.l)) / px * (cjk ? 1 : 2))
        if (per > max) { add('long', a.el, { chars: per, max }, 1); long++ }
      }
    }

    // 9. 短字被挤断了行：按钮、价格、标签这种几个字的折成了两行（「再来一 / 单」），或者一句短话最后一行只剩一两个字。
    //    一段话里跟着文字折行的行内元素不算（外面那个块的字多）；写了 <br> 的、竖排的不算
    let wraps = 0
    for (const a of atoms) {
      if (wraps >= 5) break
      const text = ownText(a.el).replace(/\s+/g, ' ').trim()
      if (text.length < 2 || text.length > 16 || a.el.querySelector('br') || /vertical/.test(a.cs.writingMode)) continue
      const tops = []
      for (const r of a.rects) if (!tops.some((t) => Math.abs(t - r.t) < 3)) tops.push(r.t)
      if (tops.length < 2) continue
      if (/^inline/.test(a.cs.display) && a.cs.display !== 'inline-block' && a.cs.display !== 'inline-flex') {
        let box = a.el.parentElement
        while (box && box !== body && /^(inline|contents)$/.test(getComputedStyle(box).display)) box = box.parentElement
        if (box && box !== body && (box.textContent || '').replace(/\s+/g, '').length > 20) continue
      }
      const px = parseFloat(a.cs.fontSize) || 16
      const lastTop = Math.max(...tops)
      const tail = a.rects.filter((r) => Math.abs(r.t - lastTop) < 3).reduce((m, r) => m + (r.r - r.l), 0) / px
      const short = text.replace(/\s/g, '').length <= 6 || !!a.el.closest('button,[role="button"]')
      if (short || tail <= 2.2) { add('wrap', a.el, { lines: tops.length }, 1); wraps++ }
    }

    // 10. 字号太杂（整屏一条）。嵌入式屏幕每个字号都要单独转一份字库（占 Flash），最多 4 种
    const used = [...sizes.keys()].sort((x, y) => x - y)
    const fontMax = kind === 'embedded' ? 4 : 7
    if (used.length > fontMax) add('fonts', null, { sizes: used, max: fontMax }, 1)

    // 11. 固定栏压住内容 / 贴得太近
    const edges = edgeCheck(add, atoms)

    // 12. 页面脚本报错、样式表 / 脚本 / 字体没载出来（<head> 最前面那段小脚本记下的；图片归第 6 条）
    for (const e of Array.isArray(window.__dshErrs) ? window.__dshErrs.slice(0, 20) : []) {
      if (e.res) {
        if (e.tag === 'img' || !e.src) continue
        const rel = relOf(e.src)
        if (rel && !rel.startsWith('__dsh_design__/')) add('missing', null, { what: e.tag === 'link' ? 'css' : e.tag, src: rel }, 2)
      } else if (!/__dsh_design__/.test(e.src || '')) {
        add('jserr', null, { msg: String(e.msg || '').slice(0, 160), src: relOf(e.src || '') || '', line: e.line || 0 }, 2)
      }
    }
    // 12b. 模拟数据（#30）：页面里用到、mock.json 里没有的字段（拼错了、漏写了；显示出来是空的）
    const miss = Array.isArray(window.__dshMockMissing) ? window.__dshMockMissing.filter((x) => typeof x === 'string').slice(0, 6) : []
    if (miss.length) add('mockmiss', null, { paths: miss.map((x) => x.slice(0, 60)).join('、') }, 1)
    try {
      for (const f of document.fonts || []) if (f.status === 'error') add('missing', null, { what: 'font', src: String(f.family || '').replace(/['"]/g, '') }, 1)
    } catch { /* 老浏览器 */ }

    // 13. 小程序：右上角胶囊挡住的字和按钮。不固定的按没滚时的位置算（滚下去本来就会从胶囊下面过）
    if (kind === 'miniprogram') capsuleCheck(add, atoms, vw)
    // 14. 手机：灵动岛挡住的、伸进底部横条区的，标签栏项数；小程序每屏要有导航栏
    if (kind === 'app' || kind === 'miniprogram') phoneCheck(add, atoms, vw, kind)
    // 15. 桌面软件：窗口按钮挡住的字和按钮
    if (kind === 'desktop') winCheck(add, atoms, vw)
    // 16. 图表：比画幅大、导图节点写法、一层太多、横条超出时间轴、节点字太多、字偏小（贴进 Word 看不清）
    if (kind === 'diagram' || document.querySelector('.dg.mm, .dg.tr, .dg.rm, .dg.ar')) diagramCheck(add, kind, vw)
    if (kind === 'diagram') smallTextCheck(add, vw)
    // 17. DSH 插件：外框被改动（结构、文字、样式和模板对不上）
    frameCheck(add, kind)
    // 18. 嵌入式屏幕：整屏放不下、板子上画不出来的写法、字体太多
    if (kind === 'embedded') embeddedCheck(add, atoms)
    // 19. 固定画幅整页不滚与印刷边距（bigscreen / resume / document / poster / slides）
    if (kind === 'bigscreen' || kind === 'resume' || kind === 'document' || kind === 'poster' || kind === 'slides') pageFitCheck(add, atoms, kind, vw)
    // 20. 邮件客户端兼容（禁 flex/grid、须用 table 布局）
    if (kind === 'email') emailCheck(add)

    issues.sort((x, y) => y.sev - x.sev)
    const se0 = se()
    return {
      issues: mergeAlike(issues).slice(0, CHECK_MAX),
      metrics: { w: vw, h: innerHeight, page: Math.max(se0.scrollHeight, innerHeight), bars: edges.bars, areas: edges.areas },
    }
  }

  /**
   * 元素在「各层都没滚」时露出来的那块（视口坐标）：窗口、内部滚动区滚过的量加回去，被外层裁掉的去掉。
   * 滚动量、边框都按那层实际的缩放（transform、zoom）换成视口像素；裁剪按 padding box、只裁 overflow 不是 visible 的那个方向。
   * 绝对 / 固定定位的只受包含块和更外面的管；固定 / 吸顶的那层按现在看到的位置算，它外面的滚动不管、裁剪照算。全被裁掉返回 null。
   * now：按现在的滚动位置算（只去掉裁掉的部分）。upto：只算到包着它的那层为止（更外面的裁剪不管）。
   * pos：量的是 el 的伪元素，它自己的定位方式（绝对定位的从 el 起只受包含块和更外面的裁，跳过中间不包它的层）
   */
  function restBox(el, now = false, upto = null, self = false, pos = '') {
    const chain = []
    let mode = pos === 'absolute' || pos === 'fixed' ? pos : ''
    let pinned = pos === 'fixed'
    for (let e = el; e && e !== document.documentElement; e = e.parentElement) {
      if (upto && e !== el && e.contains(upto)) break
      const cs = getComputedStyle(e)
      if (e !== el || self) { // self：量的是 el 里面的字，el 自己的 overflow 也裁它
        // clip-path 不管包含块，里面的都裁（形状在边框框以内，按边框框算个外沿）
        const cp = cs.clipPath && cs.clipPath !== 'none' ? e.getBoundingClientRect() : null
        const cpClip = cp && { l: cp.left, r: cp.right, t: cp.top, b: cp.bottom }
        if ((mode === 'absolute' && !holds(cs, false)) || (mode === 'fixed' && !holds(cs, true))) {
          if (cpClip) chain.push({ sx: 0, sy: 0, clip: cpClip })
          continue
        }
        const r = e.getBoundingClientRect()
        const kx = e.offsetWidth ? r.width / e.offsetWidth : 1
        const ky = e.offsetHeight ? r.height / e.offsetHeight : 1
        const box = cs.display !== 'inline' && cs.display !== 'contents' // overflow 对行内元素不起作用（clientWidth 是 0）
        const cx = box && e !== document.body && cs.overflowX !== 'visible'
        const cy = box && e !== document.body && cs.overflowY !== 'visible'
        // overflow: clip 可以往外放出 overflow-clip-margin 那么多（写了 border-box 从边框外沿算、content-box 从内容区算）
        const ocm = String(cs.overflowClipMargin || '')
        const len = (/(-?[\d.]+)px/.exec(ocm) || [])[1]
        const grow = (pad, bd) => (parseFloat(len) || 0) + (/border-box/.test(ocm) ? bd : /content-box/.test(ocm) ? -pad : 0)
        const mx = cs.overflowX === 'clip' ? grow(parseFloat(cs.paddingLeft) || 0, e.clientLeft) * kx : 0
        const my = cs.overflowY === 'clip' ? grow(parseFloat(cs.paddingTop) || 0, e.clientTop) * ky : 0
        let clip = cx || cy ? {
          l: cx ? r.left + e.clientLeft * kx - mx : -Infinity, r: cx ? r.left + (e.clientLeft + e.clientWidth) * kx + mx : Infinity,
          t: cy ? r.top + e.clientTop * ky - my : -Infinity, b: cy ? r.top + (e.clientTop + e.clientHeight) * ky + my : Infinity,
        } : null
        if (cpClip) clip = clip ? { l: Math.max(clip.l, cpClip.l), r: Math.min(clip.r, cpClip.r), t: Math.max(clip.t, cpClip.t), b: Math.min(clip.b, cpClip.b) } : cpClip
        chain.push({
          sx: pinned || now ? 0 : e.scrollLeft * kx,
          sy: pinned || now ? 0 : e.scrollTop * ky,
          clip,
        })
      }
      if (cs.position === 'fixed' || cs.position === 'sticky') pinned = true
      mode = cs.position
    }
    let dx = pinned || now ? 0 : scrollX
    let dy = pinned || now ? 0 : scrollY
    let box = { l: -Infinity, r: Infinity, t: -Infinity, b: Infinity }
    // 从外往里：每层的位置跟着它外面各层滚过的量走，它自己滚过的量只挪它里面的
    for (let i = chain.length - 1; i >= 0; i--) {
      const c = chain[i]
      if (c.clip) box = { l: Math.max(box.l, c.clip.l + dx), r: Math.min(box.r, c.clip.r + dx), t: Math.max(box.t, c.clip.t + dy), b: Math.min(box.b, c.clip.b + dy) }
      dx += c.sx
      dy += c.sy
    }
    return (r) => {
      const o = { l: Math.max(box.l, r.l + dx), r: Math.min(box.r, r.r + dx), t: Math.max(box.t, r.t + dy), b: Math.min(box.b, r.b + dy) }
      return o.r - o.l > 0 && o.b - o.t > 0 ? o : null
    }
  }

  /**
   * 盖在页面上面、页面盖不住的一块（胶囊、灵动岛）：可点的东西和字横竖都伸进去 2px 以上就报。
   * 按「各层都没滚」时露出来的那块量（不固定的滚下去本来就会从下面过）；px(o, ow, oh) 算报多少
   */
  function zoneCheck(add, atoms, zone, type, px, extra) {
    const hit = new Set()
    const into = (o) => {
      if (!o) return 0
      const ow = Math.min(o.r, zone.r) - Math.max(o.l, zone.l)
      const oh = Math.min(o.b, zone.b) - Math.max(o.t, zone.t)
      return ow > 2 && oh > 2 ? Math.round(px(o, ow, oh)) : 0
    }
    const check = (el, rects, self) => {
      if (hiddenChain(el) || [...hit].some((h) => h.contains(el) || el.contains(h))) return
      const rest = restBox(el, false, null, self)
      const n = Math.max(0, ...rects.map((r) => into(rest(r))))
      if (!n) return
      hit.add(el)
      add(type, el, { px: n, ...extra }, 2)
    }
    for (const el of document.body.querySelectorAll(CLICKABLE)) {
      if (isOurs(el) || el.closest('dsh-design-picker,dsh-design-fx,dsh-design-edit')) continue
      const r = el.getBoundingClientRect()
      if (r.width >= 1 && r.height >= 1) check(el, [{ l: r.left, r: r.right, t: r.top, b: r.bottom }])
    }
    for (const a of atoms) check(a.el, a.rects, true) // 字被它自己 overflow 裁掉的那截看不见，不算
  }

  function capsuleCheck(add, atoms, vw) {
    const cap = { l: vw - CAP.right - CAP.w, r: vw - CAP.right, t: CAP.top, b: CAP.top + CAP.h }
    // 报伸进去多宽（从胶囊左边算）
    zoneCheck(add, atoms, cap, 'capsule', (o, ow) => Math.min(ow, o.r - cap.l), { x: Math.round(cap.l) })
  }

  /** 页面 meta 说的是不是 Windows 软件（<meta name="dsh-design" content="desktop windows">）；不写是 Mac */
  function deskOs() {
    const m = document.querySelector('meta[name="dsh-design"]')
    const words = String(m ? m.getAttribute('content') || '' : '').toLowerCase().split(/[\s,;]+/)
    return words.some((w) => /^(windows|win|win10|win11)$/.test(w)) ? 'win' : 'mac'
  }

  /** 桌面软件：Mac 左上角红绿灯（连同四周 4px），Windows 右上角三个按钮，盖在页面上面，伸进去的字和按钮报 winctl */
  function winCheck(add, atoms, vw) {
    const os = deskOs()
    if (os === 'win') {
      const z = { l: vw - WINBTN.w * 3, r: vw, t: 0, b: WINBTN.h }
      zoneCheck(add, atoms, z, 'winctl', (o, ow) => Math.min(ow, o.r - z.l), { os })
    } else {
      const z = { l: LIGHTS.x - 4, r: LIGHTS.x + LIGHTS.d * 3 + LIGHTS.gap * 2 + 4, t: LIGHTS.y - 4, b: LIGHTS.y + LIGHTS.d + 4 }
      zoneCheck(add, atoms, z, 'winctl', (o, ow) => Math.min(ow, z.r - o.l), { os })
    }
  }

  /**
   * 外框锁住（DSH 插件的四个外框、用户外框库里的外框都一样）：模型只写 data-slot 里面。
   * 外框根 = 页面里第一个带 data-frame、里面有 data-slot 的元素（data-frame="外框 id/位置 id"）。
   * 结构指纹 = 外框里槽位以外的标签、class、style、data-slot 名和自己的字；和模板对不上就是外框被改了。
   * 该是什么指纹、量哪几处样式：外框库存外框时写进页面的 <template id="dsh-frame">（复制过来就带着，换台电脑也能查）；
   * 0.22.0 起的 DSH 外框页面里没有这段，按下面 FRAME_SIGS / FRAME_PROBES 查。都没有 → 报「外框没登记」。
   * 改了 DSH 外框文件要重算 FRAME_SIGS（test-look 会报出新指纹）。
   */
  const FRAME_SIGS = { 'dsh/sidebar': 'f6cf6564', 'dsh/settings': 'e85d0eca', 'dsh/view': '2522b3ea', 'dsh/panel': '0ea5d6de' }
  const FRAME_PROBES = [ // [选择器, 样式, 浅色值, 深色值（一样就省略）]
    ['.dsh-app', 'font-size', '14px'],
    ['.dsh-side', 'width', '280px'],
    ['.dsh-side', 'background-color', 'rgb(249, 250, 251)', 'rgb(27, 27, 28)'],
    ['.dsh-new', 'height', '38px'],
    ['.dsh-row', 'font-size', '15px'],
    ['.dsh-row', 'color', 'rgb(15, 17, 21)', 'rgb(249, 250, 251)'],
    ['.dsh-head', 'height', '76px'],
    ['.dsh-tab.on', 'color', 'rgb(65, 118, 230)', 'rgb(122, 170, 255)'],
    ['.dsh-right', 'width', '575px'],
    ['.dsh-modal', 'width', '800px'],
    ['.dsh-scell', 'font-size', '14px'],
  ]
  // 外框库的外框自动量的样式：插件样式漏出去（* / body / button 这种选择器、复用了外框的 class）多半改到这些。
  // 存外框时换几种槽位内容、换一种字体再量：跟着变的（标签宽度跟着插件名变、margin:auto 跟着挤）不记，只记稳的
  const FRAME_PROPS = ['display', 'visibility', 'opacity', 'position', 'top', 'left', 'transform', 'width', 'height', 'background-color', 'color', 'font-size', 'font-weight', 'font-family', 'line-height', 'padding', 'margin', 'border-top-width', 'border-radius', 'box-sizing', 'row-gap', 'column-gap', 'justify-content', 'align-items', 'flex-direction', 'fill', 'stroke', 'stroke-width', 'border-top-color', 'border-bottom-width', 'border-bottom-color', 'box-shadow', 'background-image', 'border-left-width', 'border-left-color', 'border-right-width', 'border-right-color', 'border-top-style', 'border-bottom-style', 'border-left-style', 'border-right-style',
    // 文字样子：插件写 body { letter-spacing / text-transform } 这种会漏到外框标题
    'letter-spacing', 'word-spacing', 'text-transform', 'text-align', 'font-style', 'text-decoration-line', 'text-shadow', 'white-space', 'filter', 'z-index', 'overflow-x', 'overflow-y',
    // 常见全局样式碰到的其余几样（都是写死的值，不跟内容变）
    'pointer-events', 'vertical-align', 'text-indent', 'text-overflow', 'font-variant-caps', 'list-style-type', 'clip-path', 'backdrop-filter', 'mix-blend-mode', 'outline-style',
    'background-size', 'background-position', 'object-fit', 'flex-wrap', 'flex-grow', 'flex-shrink', 'flex-basis', 'order', 'align-self', 'min-width', 'max-width', 'min-height', 'max-height',
    // 单独写的变换（scale: 0 / translate / rotate 不走 transform）
    'scale', 'translate', 'rotate',
    // SVG 图标透明、虚线；整体缩放、文字方向；遮罩图标；表单控件颜色、文字填充色
    'fill-opacity', 'stroke-opacity', 'stroke-dasharray', 'stroke-dashoffset', 'zoom', 'direction', 'writing-mode', 'mask-image', 'accent-color', '-webkit-text-fill-color',
    // 靠右 / 靠下定位的（right: 16px 的标题）；渐变的颜色
    'right', 'bottom', 'stop-color', 'stop-opacity', 'appearance']
  // 外框根元素的上层（body、html …）：插件写 body { transform: scale(.5) / opacity: 0 } 整个外框跟着变。只量这几样（不跟着画幅、内容变）
  const ANC_PROPS = new Set(['display', 'visibility', 'opacity', 'transform', 'scale', 'rotate', 'translate', 'filter', 'backdrop-filter', 'clip-path', 'mask-image', 'mix-blend-mode', 'zoom', 'writing-mode', 'direction'])
  const ancAnchor = new WeakMap() // 上层元素 → ['^', 往上几层]
  // 外框用 ::before / ::after 画的图标、分隔线：伪元素也照普通元素那一套全量（插件写 .x::before { content: none / opacity: 0 } 图标就没了）。
  // 两个 content 放前面：没画伪元素的元素只记 content（none），后面全空、存的时候截掉，页面里那段不变大
  const BASE_PROPS = FRAME_PROPS.slice()
  FRAME_PROPS.push('::before content', '::after content')
  for (const ps of ['::before', '::after']) for (const k of BASE_PROPS) FRAME_PROPS.push(`${ps} ${k}`)
  // 换字体那一轮：除了字体名本身（是我们故意改的），跟着字宽变的都不记——宽高、margin:auto、translate(-50%) 居中、百分比位置……
  // （换台电脑系统字体不一样，这些值本来就会变）
  const FONT_NAME_PROPS = new Set(['font-family', 'letter-spacing'].flatMap((k) => [k, `::before ${k}`, `::after ${k}`])) // 换字体那轮连字距一起改，这两样本身照记
  const noPseudo = (c) => c === 'none' || c === 'normal' || c === ''
  // 伪元素没画出来时它那些值记成这个（不是 null：null 是「跟着内容变、不查」，会把别的主题里画出来的那套也抵消掉）
  const NO_PSEUDO = '-'
  /** 外框元素的一个样式值：'::before opacity' 这种量伪元素；伪元素没画出来（content 是 none）的除了 content 都是 NO_PSEUDO */
  function frameVal(el, cs, prop, pcs) {
    const m = /^(::before|::after) (.+)$/.exec(prop)
    if (!m) return cs.getPropertyValue(prop)
    if (!pcs[m[1]]) pcs[m[1]] = getComputedStyle(el, m[1])
    const c = pcs[m[1]]
    if (m[2] !== 'content' && noPseudo(c.getPropertyValue('content'))) return NO_PSEUDO
    return c.getPropertyValue(m[2])
  }
  const FRAME_MAX_PROBES = 200
  const frameRoots = new WeakMap()
  /** SVG 自带的动画（<animate> / <animateTransform> / <set> …）改的元素：不在 getAnimations() 里，量到的是半截的值 */
  function smilTargets() {
    const out = []
    for (const a of document.querySelectorAll('animate, animateTransform, animateMotion, animateColor, set')) {
      if (a.namespaceURI !== SVGNS) continue
      const h = a.getAttribute('href') || a.getAttributeNS('http://www.w3.org/1999/xlink', 'href') || ''
      const t = h.startsWith('#') ? document.getElementById(h.slice(1)) : a.parentElement
      if (t) out.push(t)
    }
    return out
  }
  const isFrameRoot = (f) => {
    if (!frameRoots.has(f)) frameRoots.set(f, !!f.querySelector('[data-slot]'))
    return frameRoots.get(f)
  }
  function frameRoot() {
    for (const f of document.querySelectorAll('[data-frame]')) if (isFrameRoot(f)) return f
    return null
  }
  // 入口图标、名字那些小槽位跟着外框的样式走，也不查
  // 只认登记过的外框（DSH 自带的、页面里有外框库那段 <template id="dsh-frame"> 的）：普通设计里碰巧带 data-frame 的包裹层照常查
  const frameKnown = (f) => Object.prototype.hasOwnProperty.call(FRAME_SIGS, f.getAttribute('data-frame') || '') || !!document.getElementById('dsh-frame')
  const inFrame = (el) => {
    const f = el.closest && el.closest('[data-frame]')
    return !!(f && isFrameRoot(f) && frameKnown(f) && !el.closest('[data-slot="main"]'))
  }
  /**
   * <use> 引用的图标记成什么：本页里的 #x 记名字和那个图标的结构（id 改了、图标形状改了都变）；
   * 别的文件里的（icons.svg#x）记文件和名字；远程看打包进页面的（#dsh1-x）按 bundle.js 留下的 data-dsh-href 记：两边一样
   */
  // 第 2 版指纹记元素的全部属性（按名排序），只除开这些：class / style（单独记）、data-slot、
  // 图和引用的地址（src / srcset / href / xlink:href / poster：远程看会换成 data:，按 mediaSrc / svgRefs 里的原地址记）、
  // 用着会变的（open：用户点开 details；contenteditable / spellcheck：改字时）、插件自己加的 data-dsh-*
  const SIG_ATTR_SKIP = /^(class|style|data-slot|src|srcset|href|xlink:href|poster|open|contenteditable|spellcheck|data-dsh-.*)$/i
  const allAttrs = (el) => [...el.attributes].filter((a) => !SIG_ATTR_SKIP.test(a.name)).map((a) => `${a.name.toLowerCase()}=${a.value}`).sort().join('\u0001')
  /** 图 / 视频 / SVG image 的地址（远程看打包成 data: 的按 data-dsh-src 里原来的） */
  function mediaSrc(el) {
    const a = el.hasAttribute('src') ? 'src' : el.tagName.toLowerCase() === 'image' ? (el.hasAttribute('href') ? 'href' : 'xlink:href') : null
    const pick = (attr, keep) => el.getAttribute(keep) ?? (el.getAttribute(attr) || '') // 远程看打包过的按 bundle.js 留下的原值（连空格都不变）
    const s = a ? pick(a, 'data-dsh-src') : ''
    return el.hasAttribute('srcset') ? `${s}\u0001${pick('srcset', 'data-dsh-srcset')}` : s // <img srcset> / <source srcset> 换了图也认得出
  }
  const SIG_URL_RE = /url\(\s*(?:"[^"]*"|'[^']*'|[^)]*)\s*\)/gi
  /** SVG 元素引用的本页 id：渐变 / 图案的 href="#x"，fill / stroke / clip-path / mask / filter / marker 里的 url(#x)（属性、行内样式；computed 时连 CSS 写的也算） */
  function svgUrlIds(el, computed) {
    const ids = []
    if (el.tagName.toLowerCase() !== 'use') {
      const h = el.getAttribute('href') || el.getAttribute('xlink:href') || ''
      if (h.startsWith('#')) ids.push(h.slice(1))
    }
    const txt = [...SVG_REF_ATTRS.map((a) => el.getAttribute(a) || ''), el.getAttribute('style') || '']
    if (computed) { const cs = getComputedStyle(el); txt.push(cs.fill, cs.stroke, cs.filter, cs.clipPath, cs.maskImage || '', cs.markerStart || '', cs.markerMid || '', cs.markerEnd || '') }
    for (const t of txt) for (const m of String(t || '').matchAll(/url\(\s*["']?#([^"')\s]+)["']?\s*\)/g)) ids.push(m[1])
    return [...new Set(ids)]
  }
  /** 一个被引用的本页图标 / 渐变 / 裁剪长什么样（找不到记 missing）：每个元素记标签、class、行内样式、字、id、形状属性、第几层、它又引用的 */
  function refShape(id0, seen) {
    let id = id0
    try { id = decodeURIComponent(id) } catch { /* 原样 */ }
    const t = document.getElementById(id)
    if (!t) return `#${id}:missing`
    // 里面又引用别的：接着跟（seen 防绕圈，最多跟 20 个）
    if (seen.has(t) || seen.size >= 20) return `#${id}:seen`
    seen.add(t)
    const parts = []
    for (const x of [t, ...t.querySelectorAll('*')].slice(0, 60)) {
      let depth = 0
      for (let y = x; y && y !== t; y = y.parentElement) depth++
      parts.push([x.tagName.toLowerCase(), x.getAttribute('class') || '', (x.getAttribute('style') || '').replace(SIG_URL_RE, 'url()'), ownText(x), x.getAttribute('id') || '', allAttrs(x), depth, svgRefs(x, seen)].join('\u0001'))
    }
    return `#${id}:${parts.join('\u0002')}`
  }
  /**
   * 第 2 版指纹里 SVG 元素引用了什么：<use> 的图标（别的文件里的记文件和名字；远程看打包进页面的 #dsh1-x 按 bundle.js 留下的 data-dsh-href 记：两边一样），
   * 渐变、裁剪、遮罩……（属性、行内样式里的 url(#x)）——本页的记目标长什么样，目标没了、改了形状都认得出。
   * CSS 里写的引用不进指纹（深浅色、聚焦时可能换成别的 id）：那些按样式样本查，目标被删了 frameStyle 报
   */
  function svgRefs(el, seen = new Set()) {
    if (el.namespaceURI !== SVGNS) return ''
    const out = []
    if (el.tagName.toLowerCase() === 'use') {
      const raw = el.getAttribute('href') || el.getAttribute('xlink:href') || ''
      const h = (/^#dsh\d+-/.test(raw) && el.getAttribute('data-dsh-href')) || raw
      out.push(h.indexOf('#') !== 0 ? `ext:${h}` : refShape(h.slice(1), seen))
    }
    for (const id of svgUrlIds(el, false)) out.push(refShape(id, seen))
    return out.join('\u0003')
  }
  function frameSig(root, ver = 1) {
    const out = []
    // 第 2 版每个元素还记第几层：元素挪到别的父元素下（先后顺序没变）也认得出
    const walk = (el, depth = 0) => {
      if ((SIG_SKIP.has(el.tagName) && !(ver >= 2 && el.tagName === 'BR')) || /^DSH-DESIGN-/.test(el.tagName)) return // 第 2 版连 <br> 也记（删了换行会变样）
      const slot = el.getAttribute('data-slot')
      // 槽位本身只记标签和名字：槽位上的 class、style（调样式改的内边距、底色）算插件的
      // 第 2 版：行内样式里的 url(...) 只记「有个地址」（远程看时本地图会换成 data: 地址）
      const style = el.getAttribute('style') || ''
      // 第 2 版：行内样式、图的地址按原来的写法记（远程看时 bundle.js 换成 data: 地址，原来的留在 data-dsh-style / data-dsh-src）
      const row = slot === null ? [el.tagName.toLowerCase(), el.getAttribute('class') || '', ver >= 2 ? (el.getAttribute('data-dsh-style') ?? style) : style, '', ownText(el)] : [el.tagName.toLowerCase(), '', '', slot, '']
      if (ver >= 2 && slot === null) row.push(allAttrs(el), mediaSrc(el))
      // SVG 里的 id（<use> 靠它找图标）、<use> 引用的是哪个图标
      if (ver >= 2 && slot === null && el.namespaceURI === SVGNS) row.push(el.getAttribute('id') || '', svgRefs(el))
      if (ver >= 2) row.push(String(depth))
      out.push(row.join('|'))
      if (slot === null) for (const c of el.children) walk(c, depth + 1)
    }
    walk(root)
    return fnv(out.join('\n'))
  }
  function fnv(s) {
    let h = 0x811c9dc5
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) }
    return (h >>> 0).toString(16).padStart(8, '0')
  }
  /** 外框外面被引用（按 id 量的）那些目标的结构摘要 { id: 指纹 }：CSS 写的 filter: url(#x) 引用的滤镜参数改了也认得出（结构和深浅色无关） */
  const refDigests = (paths) => Object.fromEntries([...new Set(paths.filter((p) => Array.isArray(p) && typeof p[0] === 'string' && p[0].startsWith('#')).map((p) => p[0].slice(1)))].slice(0, 40).map((id) => [id, fnv(refShape(id, new Set()))]))
  /** 页面里外框库写的那段（该是什么指纹、量哪几处）；没有或写坏了 → null */
  function frameData() {
    const tag = document.getElementById('dsh-frame')
    const text = !tag ? '' : tag.tagName === 'TEMPLATE' ? tag.content.textContent : tag.tagName === 'SCRIPT' ? tag.textContent : ''
    if (!text) return null
    try {
      const d = JSON.parse(text)
      return d && typeof d === 'object' && typeof d.sig === 'string' ? d : null
    } catch { return null }
  }
  /** 外框里一个元素的位置：从根往下每层是第几个孩子（外框结构锁着，位置就是稳的） */
  function framePath(root, el) {
    if (ancAnchor.has(el)) return ancAnchor.get(el).slice()
    if (refAnchor.has(el)) return refAnchor.get(el).slice() // 外框外面、<use> 引用的图标：['#id', 第几个孩子 …]
    const path = []
    for (let x = el; x && x !== root; x = x.parentElement) path.unshift(Array.prototype.indexOf.call(x.parentElement ? x.parentElement.children : [], x))
    return path
  }
  function byPath(root, path) {
    let x = root
    const p = Array.isArray(path) ? path : []
    let k = 0
    if (p[0] === '^') { // 外框根元素往上几层
      for (let n = Number(p[1]) || 0; n > 0 && x; n--) x = x.parentElement
      return x && x !== root ? x : null
    }
    if (typeof p[0] === 'string' && p[0].startsWith('#')) { x = document.getElementById(p[0].slice(1)); k = 1 }
    for (; k < p.length; k++) { x = x && x.children[p[k]]; if (!x) return null }
    return x
  }
  /** 外框自己的元素（槽位和里面的不算），按页面顺序 */
  function frameOwn(root) {
    const out = []
    const walk = (el) => {
      if (SIG_SKIP.has(el.tagName) || /^DSH-DESIGN-/.test(el.tagName) || el.hasAttribute('data-slot')) return
      out.push(el)
      // SVG 图标：里面画出来的前几个（path、circle …）也量（插件写 path { stroke: none } 图标就没了）；图标里几百条线的只取前 6 个，不占满名额
      if (el.tagName.toLowerCase() === 'svg') { out.push(...[...el.querySelectorAll('*')].filter((x) => x.getClientRects().length).slice(0, 6)); return }
      for (const c of el.children) walk(c)
    }
    walk(root)
    // <use> 引用的本页图标（<defs> / <symbol> 里的，自己不画、getClientRects 是空的；外框里外都算）：它和里面前 6 个也量
    // （插件写 path { fill: none !important } 时，<use> 画出来的图标跟着变）。外框外面的按 id 找：['#id', 第几个孩子 …]
    // 图标里面又 <use> 别的图标：接着跟（targets 防绕圈，最多 20 个）
    // 渐变、图案、滤镜、裁剪、遮罩（fill: url(#g) 这种）也一样跟：插件写 stop { stop-color: transparent } 图标就没了
    const seen = new Set(out), targets = new Set()
    const ids = []
    const addIds = (el, computed) => {
      // 伪元素（::before { clip-path: url(#cut) } 画的图标）和 HTML 元素：看算出来的 filter / clip-path / mask（工具栏写 filter: url(#blur) 这种）
      if (computed) {
        for (const ps of el.namespaceURI === SVGNS ? ['::before', '::after'] : [null, '::before', '::after']) {
          const cs = getComputedStyle(el, ps)
          for (const t of [cs.filter, cs.clipPath, cs.maskImage || '']) for (const m of String(t || '').matchAll(/url\(\s*["']?#([^"')\s]+)["']?\s*\)/g)) ids.push(m[1])
        }
      }
      if (el.namespaceURI !== SVGNS) return
      if (el.tagName.toLowerCase() === 'use') { const h = el.getAttribute('href') || el.getAttribute('xlink:href') || ''; if (h.startsWith('#')) ids.push(h.slice(1)) }
      ids.push(...svgUrlIds(el, computed))
    }
    const ups = []
    for (let a = root.parentElement, n = 1; a && n <= 6; a = a.parentElement, n++) ups.push(a) // 上层（body { filter: url(#x) }）也看
    for (const el of [...ups, root, ...[...root.querySelectorAll('*')].filter((x) => !x.closest('[data-slot]'))]) addIds(el, true)
    for (let k = 0; k < ids.length && targets.size < 20; k++) {
      let id = ids[k]
      try { id = decodeURIComponent(id) } catch { /* 原样 */ }
      const t = document.getElementById(id)
      if (!t || targets.has(t) || t.closest('[data-slot]')) continue
      targets.add(t)
      for (const x of [t, ...t.querySelectorAll('*')]) addIds(x, true)
      const inside = root.contains(t)
      for (const x of [t, ...t.querySelectorAll('*')].slice(0, 7)) {
        if (seen.has(x)) continue
        seen.add(x); out.push(x); refEls.add(x)
        if (!inside) {
          const rel = []
          for (let y = x; y && y !== t; y = y.parentElement) rel.unshift(Array.prototype.indexOf.call(y.parentElement.children, y))
          refAnchor.set(x, [`#${id}`, ...rel])
        }
      }
    }
    return out
  }
  const SVG_REF_ATTRS = ['fill', 'stroke', 'filter', 'clip-path', 'mask', 'marker-start', 'marker-mid', 'marker-end']
  const refEls = new WeakSet() // <use> 引用的图标：没画出来也量
  const refAnchor = new WeakMap() // 外框外面的被引用图标 → ['#id', 第几个孩子 …]
  // 外框里藏着的（display: none 的菜单、提示）：只量 display、visibility（插件写 .menu { display: block } 菜单就露出来了）。
  // 浅色深色哪种下看得见就全量（shownEver）
  const hiddenEls = new WeakSet(), shownEver = new WeakSet()
  const frameVals = (el) => {
    const cs = getComputedStyle(el), pcs = {}, anc = ancAnchor.has(el), hid = hiddenEls.has(el) && !shownEver.has(el)
    return FRAME_PROPS.map((k) => ((anc && !ANC_PROPS.has(k)) || (hid && k !== 'display' && k !== 'visibility') ? null : frameVal(el, cs, k, pcs)))
  }
  /** 存外框时量哪些：外框自己的、看得见的元素（同类的也都量：插件可能只改到第二个按钮），再加藏着的（最多 30 个）和上层，最多 FRAME_MAX_PROBES 个 */
  function frameProbeEls(root) {
    const anc = []
    for (let a = root.parentElement, n = 1; a && n <= 6; a = a.parentElement, n++) { ancAnchor.set(a, ['^', n]); anc.push(a) }
    const own = frameOwn(root)
    const shown = own.filter((el) => el === root || refEls.has(el) || el.getClientRects().length).slice(0, FRAME_MAX_PROBES - anc.length)
    for (const el of shown) shownEver.add(el)
    const room = Math.min(30, FRAME_MAX_PROBES - anc.length - shown.length)
    const hidden = room > 0 ? own.filter((el) => !shown.includes(el) && !el.getClientRects().length).slice(0, room) : []
    for (const el of hidden) hiddenEls.add(el)
    return [...shown, ...hidden, ...anc]
  }
  // 颜色在不同版本的浏览器里写法可能不一样（rgb / oklch …）：字不一样时，两边都放到同一个元素上让浏览器自己换算一遍再比
  // 屏幕缩放（Windows 125% / 150%、Retina 2 倍）下边框、跟着字走的高度会差零点几像素：带 px 的值逐个数比，差不到 1px 算一样
  const PX_NUM = /-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi
  // 宽高、位置跟着字的上下沿取整走，125% 下输入框能差整 1px：放到 2px；字号不受缩放影响，照字比
  const PX_LOOSE = new Set(['width', 'height', 'top', 'left', 'right', 'bottom'])
  function samePx(a, b, prop) {
    const sa = String(a), sb = String(b)
    if (prop === 'font-size' || !/px/.test(sa) || sa.replace(PX_NUM, '#') !== sb.replace(PX_NUM, '#')) return false
    const na = sa.match(PX_NUM) || [], nb = sb.match(PX_NUM) || []
    const tol = PX_LOOSE.has(prop) ? 2 : 1
    return na.length === nb.length && na.every((x, i) => Math.abs(parseFloat(x) - parseFloat(nb[i])) < tol)
  }
  // transform：缩放、旋转那几个数要一样，平移（translate(-50%) 居中按字高算）差不到 1px 算一样
  // anyTr：平移不管（存外框时记成 ~ 开头的那种：平移跟着字宽、槽位内容变）
  function sameMatrix(a, b, anyTr = false) {
    const m = (v) => { const x = /^matrix(3d)?\((.*)\)$/.exec(String(v).trim()); return x ? { d3: !!x[1], n: x[2].split(',').map(Number) } : null }
    const ma = m(a), mb = m(b)
    if (!ma || !mb || ma.d3 !== mb.d3 || ma.n.length !== mb.n.length) return false
    const tr = ma.d3 ? [12, 13, 14] : [4, 5]
    return ma.n.every((x, i) => (tr.includes(i) ? anyTr || Math.abs(x - mb.n[i]) < 1 : Math.abs(x - mb.n[i]) < 0.001))
  }
  // 图的地址：远程看时换成 data:（那张算对得上）；本页的 #x 按片段名比；别的按相对页面目录的路径比
  // （外框库、设计目录里都是 assets/a/x.svg，绝对地址不一样；页面不在设计目录根上时按「结尾是这段路径」认）
  const VAL_URL_RE = /url\(\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|([^)]*?))\s*\)/g
  const urlKey = (u) => {
    u = String(u).trim().replace(/\\(.)/g, '$1')
    if (/^data:/i.test(u)) return '*'
    if (u.startsWith('#')) return u
    try {
      const x = new URL(u, location.href)
      if (x.origin === location.origin && x.pathname === location.pathname && x.hash) return x.hash
      const dir = location.pathname.replace(/[^/]*$/, '')
      const p = decodeURIComponent(x.pathname)
      const d = decodeURIComponent(dir)
      return (x.origin === location.origin && p.startsWith(d) ? p.slice(d.length) : `/${p.replace(/^\/+/, '')}`) + x.hash
    } catch { return u }
  }
  const sameKey = (k, w) => k === '*' || w === '*' || k === w || (k.startsWith('/') && !w.startsWith('/') && !w.startsWith('#') && k.endsWith(`/${w}`)) || (w.startsWith('/') && !k.startsWith('/') && !k.startsWith('#') && w.endsWith(`/${k}`))
  function sameUrls(a, b) {
    const ua = []; const ub = []
    const sa = String(a).replace(VAL_URL_RE, (m, x, y, z) => { ua.push(urlKey(x ?? y ?? z)); return 'url()' })
    const sb = String(b).replace(VAL_URL_RE, (m, x, y, z) => { ub.push(urlKey(x ?? y ?? z)); return 'url()' })
    return sa === sb && ua.length === ub.length && ua.every((k, i) => sameKey(k, ub[i]))
  }
  function sameVal(prop0, a, b) {
    if (a === b) return true
    const prop = String(prop0).replace(/^::(before|after) /, '') // 伪元素的按同名属性比
    // content 里的图（url(...)）远程看时换成 data: 地址：只比「有个图」
    if (prop === 'content' || prop === 'background-image' || prop === 'mask-image') return sameUrls(a, b)
    if (prop === 'transform') return String(b).startsWith('~') ? sameMatrix(a, String(b).slice(1), true) : sameMatrix(a, b)
    // 引用外部文件的（fill: url("assets/paint.svg#g")、filter: url("assets/fx.svg#f")）：外框库和设计目录端口不一样，地址按路径 + 片段比
    if (/^(fill|stroke|filter|backdrop-filter|clip-path|marker-start|marker-mid|marker-end)$/.test(prop) && /url\(/.test(a + b)) return sameUrls(a, b)
    // 新版 Chrome 有时把 flex-end / flex-start 报成 flow-end / flow-start（同一个浏览器开两次都可能不一样）：同一个意思
    if (/^(justify|align)-(content|items|self)$/.test(prop)) { const n = (v) => String(v).replace(/\bflow-(start|end)\b/g, 'flex-$1'); if (n(a) === n(b)) return true }
    if (/^(box-shadow|text-shadow|filter|backdrop-filter|clip-path|z-index|order|flex-grow|flex-shrink|scale|rotate)$/.test(prop)) return false // 阴影、滤镜里有颜色又有长度，照字比
    if (prop === 'fill' || prop === 'stroke') { if (/none|url\(/.test(a + b)) return false } else if (!/color$/.test(prop)) return samePx(a, b, prop)
    const tmp = document.createElement('dsh-design-norm')
    try {
      tmp.style.display = 'none'
      document.documentElement.appendChild(tmp)
      const conv = (v) => { tmp.style.removeProperty('color'); tmp.style.setProperty('color', v, 'important'); return getComputedStyle(tmp).color } // 行内 !important：页面里的 * { color: … !important } 盖不过它
      return conv(a) === conv(b)
    } catch { return false } finally { tmp.remove() }
  }
  /** 存外框用：现在看得见的外框元素的位置（深浅色各取一次、合起来再量） */
  // 存外框量默认样子：外框带 autofocus 的输入框先移走焦点（不然 :focus-within 的颜色记成了基准）
  // 正在用输入法组词（拼音还没选字）：这时 blur 会把拼音直接提交掉，样式这次不查
  let composing = false
  try {
    document.addEventListener('compositionstart', () => { composing = true }, true)
    document.addEventListener('compositionend', () => { composing = false }, true)
  } catch { /* 没有 document */ }
  /** 页面旁边一个文件的指纹（和 frames.js assetHashes 一样：按字节 FNV、去掉 \r）；读不到 → null */
  function fileHash(rel) {
    try {
      if (!/^https?:$/.test(location.protocol)) return null
      const x = new XMLHttpRequest()
      x.open('GET', new URL(rel, document.baseURI).href, false)
      x.overrideMimeType('text/plain; charset=x-user-defined')
      x.send()
      if (x.status !== 200) return null
      if (/\btext\/html\b/i.test(x.getResponseHeader('content-type') || '') && !/\.html?$/i.test(rel)) return null // 服务器拿网页顶替（远程看）：不算
      const t = x.responseText
      let h = 0x811c9dc5
      for (let i = 0; i < t.length; i++) { const b = t.charCodeAt(i) & 0xff; if (b === 13) continue; h ^= b; h = Math.imul(h, 0x01000193) }
      return (h >>> 0).toString(16).padStart(8, '0')
    } catch { return null }
  }
  const unfocus = () => { const a = document.activeElement; if (a && a !== document.body && typeof a.blur === 'function') a.blur() }
  function framePaths() {
    unfocus()
    const root = frameRoot()
    return root ? frameProbeEls(root).map((el) => framePath(root, el)) : []
  }
  /** 存外框用：这个页面的外框长什么样（id、指纹、槽位、几处样式在现在的深浅色下的值；跟着槽位内容、字体变的记 null） */
  /** 外框根元素左上角在页面上的位置（加上滚动） */
  const frameAt = (root) => { const r = root.getBoundingClientRect(); return [Math.round(r.left + (window.scrollX || 0)), Math.round(r.top + (window.scrollY || 0))] }
  function frameInfo(paths) {
    unfocus()
    const root = frameRoot()
    if (!root) return { found: !!document.querySelector('[data-frame]'), id: '', sig: '', slots: [], probes: null }
    // 量的时候关掉过渡（刚切深色时颜色还在渐变，量到半截的值）；动画直接跳到播完（和体检时一样：入场动画播完、停在最后一帧的样子），
    // 一直转的（infinite）跳不到头：它和它里面的这次都不记（体检时它们也在动、不查）
    const still = document.createElement('style')
    still.textContent = '*,*::before,*::after{transition:none!important}'
    ;(document.head || document.documentElement).appendChild(still)
    const spin = []
    for (const a of typeof document.getAnimations === 'function' ? document.getAnimations() : []) {
      try { a.finish() } catch { if (a.effect && a.effect.target) spin.push(a.effect.target) }
    }
    spin.push(...smilTargets())
    try {
      // 深色那次按浅色挑的那些量（按位置配对）：深浅色换图标的外框，浅色里那张深色下 display:none 也记下来
      const els = Array.isArray(paths) ? paths.map((p) => byPath(root, p) || root) : frameProbeEls(root)
      if (Array.isArray(paths)) paths.forEach((p, i) => { if (Array.isArray(p) && p[0] === '^' && els[i] !== root) ancAnchor.set(els[i], p.slice()) })
      const base = els.map(frameVals)
      const drop = base.map((v, i) => v.map(() => spin.some((t) => t === els[i] || (t.contains && t.contains(els[i])))))
      // transform 只是平移变了（translate(-50%) 居中跟着字宽、槽位内容走）：不整个丢，记成「平移不查」（值前面加 ~），缩放、旋转、被改成 none 照查
      const trOnly = base.map((v) => v.map(() => false))
      // 外框根元素在页面上的位置（插件写 body { padding: 24px }、在外框前面塞东西，整个外框挪开）：换槽位内容、换字体都不动才记
      const at0 = frameAt(root)
      let atOk = true
      const diff = (only, skip) => {
        els.forEach((el, i) => frameVals(el).forEach((x, k) => {
          const p = FRAME_PROPS[k]
          if ((only && !only.has(p)) || (skip && skip.has(p)) || x === base[i][k]) return
          if (/transform$/.test(p) && sameMatrix(x, base[i][k], true)) trOnly[i][k] = true
          else drop[i][k] = true
        }))
        const a = frameAt(root)
        if (a[0] !== at0[0] || a[1] !== at0[1]) atOk = false
      }
      const slots = [...root.querySelectorAll('[data-slot]')].filter((x) => !x.parentElement || !x.parentElement.closest('[data-slot]'))
      const saved = slots.map((x) => x.innerHTML)
      const TEXT = '示例文字示例文字 Sample text '.repeat(5)
      // 三种塞法：撑高（长段落）、撑宽（不换行的长字）、方块（48×48，比图标、按钮大一点）
      const big = (x, how) => (x.getAttribute('data-slot') === 'main'
        ? (how === 'wide' ? '<div style="width:2400px;height:40px"></div>' : '<div style="height:2400px"></div>')
        : how === 'box' ? '<span style="display:inline-block;width:48px;height:48px;vertical-align:middle"></span>'
          : `<span${how === 'wide' ? ' style="white-space:nowrap"' : ''}>${TEXT}</span>`)
      try {
        // 全空、全塞满、每个槽位单独塞满（别的空着）：哪种填法下变了的都不记
        slots.forEach((x) => { x.innerHTML = '' })
        diff()
        for (const wide of ['tall', 'wide', 'box']) {
          slots.forEach((x) => { x.innerHTML = big(x, wide) })
          diff()
          for (const one of slots.slice(0, 12)) {
            slots.forEach((x) => { x.innerHTML = x === one ? big(x, wide) : '' })
            diff()
          }
        }
      } finally {
        slots.forEach((x, i) => { x.innerHTML = saved[i] })
      }
      const font = document.createElement('style')
      font.textContent = '[data-frame],[data-frame] *{font-family:monospace!important;letter-spacing:3px!important}'
      document.head.appendChild(font)
      try { diff(null, FONT_NAME_PROPS) } finally { font.remove() }
      const r = root.getBoundingClientRect()
      return {
        found: true,
        id: root.getAttribute('data-frame') || '',
        tag: root.tagName.toLowerCase(),
        sig: frameSig(root, 2),
        sv: 2,
        sig1: frameSig(root, 1),
        slots: [...root.querySelectorAll('[data-slot]')].map((x) => x.getAttribute('data-slot')),
        nested: [...root.querySelectorAll('[data-slot] [data-slot]')].map((x) => x.getAttribute('data-slot')),
        rect: { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) },
        at: atOk ? at0 : null,
        // 外框里的 <details> 存的时候哪些是开着的（体检时按这个放回去量：用户点开菜单不算改了外框）
        od: (() => { const ds = [...root.querySelectorAll('details')].filter((d) => !d.closest('[data-slot]')); return ds.length ? ds.filter((d) => d.open).map((d) => framePath(root, d)) : null })(),
        // 外框里的 <dialog> 存的时候哪些开着（体检时开合跟这个不一样 = 用户开过 / 关过，这次不查样式）
        dl: (() => { const ds = [...root.querySelectorAll('dialog')].filter((d) => !d.closest('[data-slot]')); return ds.length ? ds.filter((d) => d.open).map((d) => framePath(root, d)) : null })(),
        probes: { p: FRAME_PROPS, e: els.map((el, i) => [framePath(root, el), base[i].map((x, k) => (drop[i][k] ? null : trOnly[i][k] ? `~${x}` : x))]) },
        refs: refDigests(els.map((el) => framePath(root, el))),
      }
    } finally {
      still.remove()
    }
  }
  function frameCheck(add, kind) {
    const data = frameData()
    let root = frameRoot()
    if (!root && data && typeof data.id === 'string') {
      // 页面带着外框的指纹，槽位却全没了（或者根元素也没了）：外框被改了
      root = [...document.querySelectorAll('[data-frame]')].find((x) => x.getAttribute('data-frame') === data.id) || null
      if (!root) { add('frame', null, { what: 'dom', frame: data.id, got: '' }, 2); return }
    }
    // DSH 自带外框（没有指纹那段）槽位全删了：按表里的 id 认出根
    if (!root) root = [...document.querySelectorAll('[data-frame]')].find((x) => Object.prototype.hasOwnProperty.call(FRAME_SIGS, x.getAttribute('data-frame'))) || null
    if (!root) return
    const id = root.getAttribute('data-frame') || ''
    const known = Object.prototype.hasOwnProperty.call(FRAME_SIGS, id)
    const want = data ? data.sig : known ? FRAME_SIGS[id] : ''
    if (!want) { if (kind === 'framed' || kind === 'dshplugin') add('frame', root, { what: 'nosig', frame: id }, 1); return } // 别的类型的页面碰巧有 data-frame / data-slot：不管
    const got = frameSig(root, data && data.sv === 2 ? 2 : 1)
    if (got !== want || (data && data.id && data.id !== id)) { add('frame', root, { what: 'dom', frame: id, got }, 2); return }
    // 外框的样式文件、assets/（雪碧图、图、字体）被改了：和库里存的指纹对不上（读不到的不管：远程看时已经打包进页面）
    const ah = data && data.ah && typeof data.ah === 'object' && !Array.isArray(data.ah) ? data.ah : null
    if (ah) for (const [f, h] of Object.entries(ah).slice(0, 30)) {
      const g = typeof h === 'string' ? fileHash(f) : null
      if (g && g !== h) { add('frame', root, { what: 'asset', frame: id, got: f }, 2); return }
    }
    // 外框外面被引用的目标（CSS 里 filter / clip-path / fill: url(#x) 的那些）：结构变了（滤镜参数、裁剪路径改了）或没了。
    // 和指纹一样是结构，鼠标停着、焦点在里面也查
    const rs = data && data.rs && typeof data.rs === 'object' && !Array.isArray(data.rs) ? data.rs : null
    if (rs) for (const [rid, h] of Object.entries(rs).slice(0, 40)) {
      if (typeof h === 'string' && fnv(refShape(rid, new Set())) !== h) { add('frame', root, { what: 'dom', frame: id, got: `#${rid}` }, 2); return }
    }
    if (data && data.probes && Array.isArray(data.probes.e)) {
      // 鼠标正停在外框上（槽位里也算：外框可能写了 .bar:hover）：:hover 样式没法撤，这次不查样式，挪开再查
      const hov = [...document.querySelectorAll(':hover')].pop()
      if (hov && root.contains(hov)) return
      // 外框自己的原生弹层开着（popover 点开的气泡、对话框）、点了外框里的 #锚点（:target 切换）：跟着用户点，这次不查样式
      const openLayer = (q) => { try { return root.matches(q) || [...root.querySelectorAll(q)].some((x) => !x.closest('[data-slot]')) } catch { return false } }
      if (openLayer(':popover-open') || openLayer(':modal') || openLayer(':target')) return
      const dlgs = [...root.querySelectorAll('dialog')].filter((d) => !d.closest('[data-slot]'))
      if (dlgs.length) {
        const was = new Set((Array.isArray(data.dl) ? data.dl : []).map((p) => byPath(root, p)))
        if (dlgs.some((d) => d.open !== was.has(d))) return
      }
      // 焦点在外框里（外框带 autofocus、用户点了外框的搜索框、或槽位里的输入框；外框可能写了 :focus-within）：
      // 先移走焦点量默认样子，量完原样还回去（光标位置也还原）
      const ae = document.activeElement
      const fe = ae && root.contains(ae) ? ae : null // 根元素自己有焦点（tabindex + :focus）也算
      // 正在「直接改字」或在可编辑的地方打字：移走焦点会把半截字提交掉——这次不查样式，改完（写回文件、页面刷新）自然再查
      if (editing || composing || (fe && fe.isContentEditable)) return
      let sel = null
      if (fe) {
        try { if (typeof fe.selectionStart === 'number') sel = [fe.selectionStart, fe.selectionEnd, fe.selectionDirection] } catch { /* 不是文字框 */ }
        fe.blur()
      }
      // 外框自己的勾选框、单选、下拉被用户动过（input:checked + label 变色）：先放回默认的样子量（存外框时量的就是默认样子），量完原样还回去。
      // 输入框里的字不动（改 value 会丢掉没打完的字和撤销记录）
      const mine = [...root.querySelectorAll('input[type="checkbox"], input[type="radio"], select')].filter((x) => !x.closest('[data-slot]'))
      // 单选按同组记：外框的单选放回默认会把同组（槽位里、外框外面的）选中的取消，这些也要原样还回去
      const ctl = mine.slice()
      for (const x of mine) {
        if (x.type !== 'radio' || !x.name) continue
        for (const y of document.querySelectorAll('input[type="radio"]')) if (y.name === x.name && y.form === x.form && !ctl.includes(y)) ctl.push(y)
      }
      const was = ctl.map((x) => (x.tagName === 'SELECT' ? [...x.options].map((o) => o.selected) : { c: x.checked, i: x.indeterminate }))
      // 外框里的 <details>（用户点开了菜单）：按存外框时开没开放回去，查完还原
      // 同名的 <details name="g">（手风琴：开一个关别的）槽位里、外框外面的也一起记，查完先关后开还回去
      const dets = Array.isArray(data.od) ? [...root.querySelectorAll('details')].filter((d) => !d.closest('[data-slot]')) : []
      const detAll = dets.slice()
      for (const d of dets) { const n = d.getAttribute('name'); if (n) for (const y of document.querySelectorAll('details')) if (y.getAttribute('name') === n && !detAll.includes(y)) detAll.push(y) }
      const odSet = new Set((Array.isArray(data.od) ? data.od : []).map((p) => byPath(root, p)))
      const detWas = detAll.map((d) => d.open)
      try {
        dets.forEach((d) => { const w = odSet.has(d); if (d.open !== w) d.open = w })
        for (const x of mine) {
          if (x.tagName === 'SELECT') { for (const o of x.options) o.selected = o.defaultSelected; continue }
          if (x.type === 'checkbox' || x.type === 'radio') { x.indeterminate = false; x.checked = x.defaultChecked }
        }
        frameStyle(add, root, data, id)
      } finally {
        try {
          // 单选先还没选的、再还选中的（选中一个会把同组别的取消）
          const order = ctl.map((x, i) => i).sort((a, b) => Number(!!(was[b] && was[b].c === false)) - Number(!!(was[a] && was[a].c === false)))
          for (const i of order) {
            const x = ctl[i], w = was[i]
            if (x.tagName === 'SELECT') { [...x.options].forEach((o, k) => { o.selected = !!w[k] }); continue }
            if (x.type === 'checkbox' || x.type === 'radio') { x.checked = w.c; x.indeterminate = w.i }
          }
        } catch { /* 还不回去就算了 */ }
        detAll.forEach((d, i) => { if (!detWas[i] && d.open) d.open = false })
        detAll.forEach((d, i) => { if (detWas[i] && !d.open) d.open = true })
        if (fe) { try { fe.focus({ preventScroll: true }); if (sel) fe.setSelectionRange(sel[0], sel[1], sel[2] || 'none') } catch { /* 还不回去就算了 */ } }
      }
      return
    }
    if (!known) return
    frameDshProbes(add, root, id)
  }
  /** 外框库的外框：样式样本逐个对（存外框时记下的浅色、深色几套） */
  function frameStyle(add, root, data, id) {
    {
      const props = Array.isArray(data.probes.p) ? data.probes.p : FRAME_PROPS
      // 存的时候值去了重放进表 v，元素那里记的是表里第几个（-1 = 跟着内容变、不查）
      const table = Array.isArray(data.probes.v) ? data.probes.v : null
      // 末尾截掉的（没画伪元素那一大段）补回 NO_PSEUDO：不是「不查」
      const val = (i) => (typeof i === 'number' && i >= 0 ? table[i] : null)
      const dec = (a) => (table && Array.isArray(a) ? props.map((_, k) => (k >= a.length ? NO_PSEUDO : val(a[k]))) : a)
      // {第几个: 值} 是「和 base 一样，只有这几个不同」（浅色的 base 是上一个元素的浅色，深色的是自己的浅色）
      const decAny = (a, base) => (Array.isArray(a) ? dec(a) : table && a && typeof a === 'object' && Array.isArray(base) ? base.map((x, k) => (Object.prototype.hasOwnProperty.call(a, k) ? val(a[k]) : x)) : null)
      const rows = []
      let prevLv = null
      for (const [path, light, ...darkSets] of data.probes.e) {
        const lv = decAny(light, prevLv)
        if (Array.isArray(lv)) prevLv = lv
        rows.push([path, lv, darkSets.map((d) => decAny(d, lv)).filter(Array.isArray)])
      }
      // 刚切深色、颜色还在过渡：直接跳到过渡完（看着没区别）；还在播的动画（和它里面继承颜色的）量到的是半截的值，这次不查
      const moving = []
      // 整页的（body 淡入、根元素滑入这种上层的动画也算）
      for (const a of typeof document.getAnimations === 'function' ? document.getAnimations() : []) {
        if (a.playState === 'finished') continue // 播完停在最后一帧的（入场动画）照查：存外框时量的也是播完的样子
        if (typeof CSSTransition === 'function' && a instanceof CSSTransition) { try { a.finish(); continue } catch { /* 下面当成还在动 */ } }
        if (a.effect && a.effect.target) moving.push(a.effect.target)
      }
      moving.push(...smilTargets())
      const isMoving = (el) => moving.some((m) => m === el || (m.contains && m.contains(el)))

      // mode：'light' 只认浅色；'dark' 深色那几种（真深色媒体 / 浅色系统上切深色）哪种对上都行；'either' 浅色深色都行
      const miss = (mode) => {
        for (const [path, lv, ds0] of rows) {
          const ds = ds0.slice()
          if (!ds.length) ds.push(lv)
          const sets = mode === 'light' ? [lv] : mode === 'dark' ? ds : isDark ? [...ds, lv] : [lv, ...ds]
          const vals = sets[0]
          const el = byPath(root, path)
          // 外框外面被引用的图标 / 渐变 / 裁剪（按 id 记的）整个没了：CSS 里 fill: url(#x) 引用的删了也算
          if (!el && Array.isArray(path) && typeof path[0] === 'string' && path[0].startsWith('#')) return { gone: path[0] }
          if (!el || el.hasAttribute('data-slot') || !Array.isArray(vals)) continue
          if (moving.length && isMoving(el)) continue
          const cs = getComputedStyle(el), pcs = {}
          for (let i = 0; i < props.length; i++) {
            const v = frameVal(el, cs, props[i], pcs)
            if (sets.some((x) => !Array.isArray(x) || typeof x[i] !== 'string' || sameVal(props[i], v, x[i]))) continue
            return { el, prop: props[i], want: vals[i], got: v }
          }
        }
        return null
      }
      // 按现在是深色还是浅色对：页面上写明了（data-theme / data-mode / class dark）就只认那一套；
      // 没写、系统是深色时说不准外框跟不跟系统（有的只认 data-theme）→ 哪套全对上都行
      const de = document.documentElement
      const attr = de.getAttribute('data-theme') || de.getAttribute('data-mode') || ''
      const darkSaid = attr === 'dark' || de.classList.contains('dark')
      const lightSaid = attr === 'light' || de.classList.contains('light')
      const sysDark = !darkSaid && !lightSaid && typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches
      const hasDarkSet = rows.some((x) => x[2].length > 0)
      const isDark = darkSaid || sysDark
      // 说不准时每个值浅色深色哪套对上都行：系统深色、页面没写明；外框自己没写深色（深色那套是 color-scheme:dark 下量的，页面自己写 data-theme="dark" 时不一定有）
      const loose = hasDarkSet && (sysDark || (data.fd === 1 && isDark))
      const bad = miss(loose ? 'either' : isDark ? 'dark' : 'light')
      if (bad && bad.gone) add('frame', root, { what: 'dom', frame: id, got: bad.gone }, 2)
      else if (bad) add('frame', bad.el, { what: 'style', frame: id, sel: cssPath(bad.el), prop: bad.prop, want: bad.want, got: bad.got }, 2)
      else if (Array.isArray(data.at) && data.at.length === 2 && !moving.some((m) => m === root || (m.contains && m.contains(root)))) {
        // 整个外框挪了位置（插件写 body { padding / margin }、在外框前面塞了东西）
        const a = frameAt(root)
        if (Math.abs(a[0] - data.at[0]) > 2 || Math.abs(a[1] - data.at[1]) > 2) add('frame', root, { what: 'style', frame: id, sel: cssPath(root), prop: '位置（左上角）', want: `x ${data.at[0]}, y ${data.at[1]}`, got: `x ${a[0]}, y ${a[1]}` }, 2)
      }
    }
  }
  /** DSH 自带外框（0.22.0–0.23.1 的设计，页面里没有样本）：按 FRAME_PROBES 那几处查 */
  function frameDshProbes(add, root, id) {
    const dark = document.documentElement.getAttribute('data-theme') === 'dark'
    for (const [sel, prop, light, darkV] of FRAME_PROBES) {
      const el = [root, ...root.querySelectorAll(sel)].find((x) => x.matches(sel) && !x.closest('[data-slot]')) // 只量外框自己的（槽位里插件也可能用同名类）
      if (!el) continue
      const want2 = dark && darkV ? darkV : light
      const v = getComputedStyle(el).getPropertyValue(prop)
      if (v !== want2) { add('frame', el, { what: 'style', frame: id, sel, prop, want: want2, got: v }, 2); return }
    }
  }

  /** 一层样式里 LVGL（单片机上的图形库）画不出来、或者要额外打开开关才画得出来的写法 → 代号列表 */
  function emfxOf(cs) {
    const out = []
    const none = (v) => !v || v === 'none'
    if (!none(cs.backdropFilter) || !none(cs.webkitBackdropFilter)) out.push('backdrop')
    if (!none(cs.filter)) out.push('filter')
    if (cs.mixBlendMode && cs.mixBlendMode !== 'normal') out.push('blend')
    if (!none(cs.textShadow)) out.push('tshadow')
    if (!none(cs.boxShadow)) {
      const n = cs.boxShadow.replace(/\([^)]*\)/g, '').split(',').length
      const blur = /\b(\d+(?:\.\d+)?)px\s+(?:\d+(?:\.\d+)?px\s+)?(\d+(?:\.\d+)?)px/.exec(cs.boxShadow)
      const bigBlur = (() => {
        const nums = [...cs.boxShadow.replace(/\([^)]*\)/g, '').matchAll(/(-?\d+(?:\.\d+)?)px/g)].map((m) => parseFloat(m[1]))
        return nums.length >= 3 && nums[2] > 20
      })()
      if (n > 1 || /\binset\b/.test(cs.boxShadow) || bigBlur) out.push('shadow')
    }
    const bg = cs.backgroundImage || ''
    if (/(radial|conic)-gradient\(/.test(bg)) out.push('grad')
    else {
      for (const m of bg.matchAll(/linear-gradient\(((?:[^()]|\([^()]*\))*)\)/g)) {
        const body = m[1]
        const deg = /^\s*(-?[\d.]+)deg/.exec(body)
        const corner = /^\s*to\s+(top|bottom)\s+(left|right)|^\s*to\s+(left|right)\s+(top|bottom)/.test(body)
        const stops = (body.match(/(rgba?|hsla?|color|oklch|oklab|lab|lch)\(|#[0-9a-f]{3,8}\b|\btransparent\b/gi) || []).length
        if (corner || (deg && Math.abs(parseFloat(deg[1])) % 90 > 0.5) || stops > 2) { out.push('grad'); break }
      }
    }
    if (/^matrix3d/.test(cs.transform || '') || !none(cs.perspective)) out.push('3d')
    if (!none(cs.clipPath)) out.push('clip')
    if (!none(cs.maskImage) || !none(cs.webkitMaskImage)) out.push('mask')
    if (cs.webkitBackgroundClip === 'text' || cs.backgroundClip === 'text') out.push('textclip')
    if (parseFloat(cs.webkitTextStrokeWidth) > 0) out.push('tstroke')
    return out
  }

  /** 嵌入式屏幕：板子上没有滚动条、画不出模糊这类效果、字库按字体单独转（占 Flash） */
  function embeddedCheck(add, atoms) {
    // 整屏放不下：页面能往下滚，或者字 / 按钮跑到屏幕下面去了（html、body 或最外层容器 overflow: hidden 时页面不滚，多出来的直接被裁掉）。
    // 在能滚的容器（overflow: auto 的长列表）里的不算
    const vh = innerHeight
    const de = document.scrollingElement || document.documentElement
    let bottom = Math.ceil(de.scrollHeight)
    const inScroller = (el) => {
      for (let e = el.parentElement; e && e !== document.body && e !== document.documentElement; e = e.parentElement) if (/auto|scroll/.test(getComputedStyle(e).overflowY)) return true
      return false
    }
    for (const a of atoms) {
      const b = Math.max(...a.rects.map((r) => r.b)) + scrollY
      if (b > vh + 2 && b > bottom && !inScroller(a.el)) bottom = Math.ceil(b)
    }
    for (const el of document.body.querySelectorAll(CLICKABLE)) {
      if (isOurs(el) || inFrame(el)) continue
      const r = el.getBoundingClientRect()
      const b = r.bottom + scrollY
      if (r.width >= 1 && r.height >= 1 && b > vh + 2 && b > bottom && !hiddenChain(el) && !inScroller(el)) bottom = Math.ceil(b)
    }
    if (bottom > vh + 2) add('emfit', null, { h: bottom, vh }, 2)
    const all = document.body.getElementsByTagName('*')
    let badLay = 0
    for (let i = 0, seen = 0; i < all.length && seen < 3000; i++) {
      const el = all[i]
      if (isOurs(el) || el.closest('dsh-design-picker,dsh-design-fx,dsh-design-edit,script,style,noscript,template,head') || inFrame(el)) continue
      seen++
      const cs = getComputedStyle(el)
      if (cs.display === 'none' || cs.display === 'contents') continue
      const fx = emfxOf(cs)
      if (el.tagName === 'VIDEO') fx.push('video')
      if (fx.length) {
        const r = el.getBoundingClientRect()
        if (r.width >= 1 && r.height >= 1 && !hiddenChain(el)) add('emfx', el, { fx }, 1)
      }
      if (badLay < 3 && (cs.float !== 'none' || (cs.columnCount && cs.columnCount !== 'auto') || /vertical/.test(cs.writingMode || ''))) {
        const r = el.getBoundingClientRect()
        if (r.width >= 1 && r.height >= 1 && !hiddenChain(el)) { add('emfx', el, { fx: ['layout'] }, 1); badLay++ }
      }
    }
    const fams = new Set()
    const weights = new Set()
    for (const a of atoms) {
      const f = String(a.cs.fontFamily || '').split(',')[0].replace(/["']/g, '').trim()
      if (f) fams.add(f)
      const w = parseInt(a.cs.fontWeight, 10)
      if (w) weights.add(w)
    }
    if (fams.size > 2) add('emfont', null, { n: fams.size, names: [...fams].slice(0, 5).join(' / ') }, 1)
    if (weights.size > 3) add('emweight', null, { n: weights.size, weights: [...weights].sort((x, y) => x - y).join(' / ') }, 1)
  }

  /** 固定画幅整页不滚动与纸张边距检查（bigscreen / resume / document / poster / slides） */
  function pageFitCheck(add, atoms, kind, vw) {
    const vh = innerHeight
    const de = document.scrollingElement || document.documentElement
    let bottom = Math.ceil(de.scrollHeight)
    const inScroller = (el) => {
      for (let e = el.parentElement; e && e !== document.body && e !== document.documentElement; e = e.parentElement) if (/auto|scroll/.test(getComputedStyle(e).overflowY)) return true
      return false
    }
    for (const a of atoms) {
      const b = Math.max(...a.rects.map((r) => r.b)) + scrollY
      if (b > vh + 2 && b > bottom && !inScroller(a.el)) bottom = Math.ceil(b)
    }
    if (bottom > vh + 2) add('pagefit', null, { kind, h: bottom, vh }, 2)
    if (kind === 'resume' || kind === 'document') {
      const minEdge = 40
      let worst = null
      for (const a of atoms) {
        if (hiddenChain(a.el)) continue
        for (const r of a.rects) {
          if (r.r - r.l < 2 || r.b - r.t < 2) continue
          const d = Math.min(r.l, r.t, vw - r.r, vh - r.b)
          if (d >= 0 && d < minEdge && (!worst || d < worst.d)) worst = { el: a.el, d: Math.round(d) }
        }
      }
      if (worst) add('margin', worst.el, { px: worst.d, min: 48 }, 1)
    }
  }

  /** 邮件客户端兼容检查：禁 flex/grid，须用 <table> 布局 */
  function emailCheck(add) {
    const all = document.body.getElementsByTagName('*')
    let bad = 0
    for (let i = 0; i < all.length && bad < 3; i++) {
      const el = all[i]
      if (isOurs(el) || el.closest('dsh-design-picker,dsh-design-fx,dsh-design-edit,script,style,template') || hiddenChain(el)) continue
      const d = getComputedStyle(el).display
      if (d === 'flex' || d === 'inline-flex' || d === 'grid' || d === 'inline-grid') {
        const r = el.getBoundingClientRect()
        if (r.width >= 20 && r.height >= 16) { add('emlayout', el, { display: d }, 2); bad++ }
      }
    }
    if (!document.body.querySelector('table')) add('emtable', null, {}, 1)
  }

  /** 图表（diagram.css）的结构问题：连线是样式按结构画的，结构写错了线就对不上 */
  function diagramCheck(add, kind, vw) {
    const de = document.scrollingElement || document.documentElement
    const pw = Math.ceil(de.scrollWidth), ph = Math.ceil(de.scrollHeight), vh = innerHeight
    if (kind === 'diagram' && (pw > vw + 2 || ph > vh + 2)) add('dgsize', null, { w: Math.max(pw, vw), h: Math.max(ph, vh), vw, vh }, 2)
    const shown = (el) => !hiddenChain(el) && el.getClientRects().length > 0
    // 下面都只看图里面（.dg.mm / .tr / .rm / .ar 根下面）：页面别处的 nav.mm、.tr-row 这种同名类不管
    // 导图：li 的第一个孩子得是 .mm-node，字也不能直接写在 li 里
    let bad = 0
    for (const li of document.querySelectorAll('.dg.mm li')) {
      if (bad >= 3) break
      const first = li.firstElementChild
      if ((first && first.classList.contains('mm-node') && !ownText(li)) || !shown(li)) continue
      add('dgli', li, {}, 2)
      bad++
    }
    // 一层太多：导图一列最多 8 个，技术路线图一行最多 6 个框
    for (const ul of document.querySelectorAll('.dg.mm ul')) {
      const n = [...ul.children].filter((x) => x.tagName === 'LI').length
      if (n > 8 && shown(ul)) add('dgmany', ul, { n, max: 8, what: 'branch' }, 1)
    }
    for (const row of document.querySelectorAll('.dg.tr .tr-row')) {
      if (row.children.length > 6 && shown(row)) add('dgmany', row, { n: row.children.length, max: 6, what: 'box' }, 2)
    }
    for (const layer of document.querySelectorAll('.dg.ar .ar-mods')) {
      const n = [...layer.children].filter((x) => !x.classList.contains('dg-link')).length
      if (n > 8 && shown(layer)) add('dgmany', layer, { n, max: 8, what: 'mod' }, 1)
    }
    const arSides = document.querySelectorAll('.dg.ar .ar-side')
    if (arSides.length > 2) add('dgmany', arSides[2], { n: arSides.length, max: 2, what: 'side' }, 1)
    for (const li of document.querySelectorAll('.dg.mm ul ul ul ul li')) {
      if (shown(li)) { add('dgdepth', li, {}, 1); break }
    }
    for (const node of document.querySelectorAll('.dg .mm-node, .dg .tr-box, .dg .ar-mod')) {
      if (shown(node) && getComputedStyle(node).position === 'absolute') { add('dgpos', node, {}, 2); break }
    }
    // 路线图：横条、里程碑落在时间轴外面（网格会多长出几列，表头和竖线就对不上了）
    for (const el of document.querySelectorAll('.dg.rm .rm-bar, .dg.rm .rm-ms')) {
      const rm = el.closest('.dg.rm')
      if (!rm || !shown(el)) continue
      const num = (e, k, d) => { const v = parseFloat(getComputedStyle(e).getPropertyValue(k)); return Number.isFinite(v) ? v : d }
      const cols = Math.round(num(rm, '--cols', 4))
      const ms = el.classList.contains('rm-ms')
      const from = num(el, ms ? '--at' : '--from', 1)
      const span = num(el, '--span', 1)
      if (from < 1 || span < 1 || from !== Math.round(from) || span !== Math.round(span) || from + span - 1 > cols) add('dgbar', el, { from, span, cols }, 2)
    }
    // 架构图两层之间的一排箭头：每个箭头都得落在上下两层的某个模块上（个数对不上、层里塞了占位的横箭头、模块分了组，都会连偏）
    let off = 0
    for (const link of document.querySelectorAll('.dg.ar .ar-main > .dg-links > .dg-link')) {
      if (off >= 3) break
      const row = link.parentElement
      const mods = [row.previousElementSibling, row.nextElementSibling]
        .filter((x) => x && x.classList.contains('ar-layer'))
        .map((x) => [...x.querySelectorAll(':scope > .ar-mods > :not(.dg-link)')].map((m) => m.getBoundingClientRect()))
      if (!mods.length || !shown(link)) continue
      const r = link.getBoundingClientRect(), cx = r.left + r.width / 2
      if (mods.some((list) => !list.some((m) => cx >= m.left && cx <= m.right))) { add('dglink', link, {}, 2); off++ }
    }
    // 节点字太多：只算节点自己的字，<small> 里的补充不算。汉字算 1 个，字母、数字算半个
    const MAX = [['.dg.mm .mm-node', 16], ['.dg.tr .tr-box', 28], ['.dg.rm .rm-bar', 24], ['.dg.ar .ar-mod', 16]]
    let long = 0
    for (const [sel, max] of MAX) {
      for (const el of document.querySelectorAll(sel)) {
        if (long >= 3) return
        let s = ''
        for (const n of el.childNodes) if (n.nodeType === 3 || (n.nodeType === 1 && !/^(SMALL|UL|OL)$/.test(n.tagName))) s += n.textContent
        s = s.replace(/\s+/g, '')
        const cjk = (s.match(/[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\uac00-\ud7af]/g) || []).length
        const chars = Math.round(cjk + (s.length - cjk) / 2)
        if (chars > max && shown(el)) { add('dgtext', el, { chars, max }, 1); long++ }
      }
    }
  }

  /**
   * 图表的字偏小：按字数取正文字号的中位数，比画幅宽 ÷ 100 还小就提醒。
   * 图贴进 Word 会缩到页宽（约 16 厘米 = 453 磅），画幅 1600 宽、正文 14px 只剩 4 磅
   */
  /** SVG 里的字（含 foreignObject 里的）按 viewBox 缩放到屏幕上才是真字号：取屏幕变换的缩放倍数，不在 SVG 里的是 1 */
  function svgScale(el) {
    const g = typeof SVGElement === 'function' && el instanceof SVGElement ? el : el.closest && el.closest('foreignObject')
    const m = g && typeof g.getScreenCTM === 'function' ? g.getScreenCTM() : null
    const k = m ? Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)) : 1
    return k > 0 && isFinite(k) ? k : 1
  }

  function smallTextCheck(add, vw) {
    const sizes = []
    let total = 0
    const tw = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT)
    for (let n = tw.nextNode(); n; n = tw.nextNode()) {
      const s = n.nodeValue.replace(/\s+/g, '')
      const el = n.parentElement
      if (!s || !el || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|TITLE)$/i.test(el.tagName) || hiddenChain(el) || !el.getClientRects().length) continue
      const fs = parseFloat(getComputedStyle(el).fontSize) * svgScale(el)
      if (!(fs > 0)) continue
      sizes.push([fs, s.length])
      total += s.length
    }
    if (total < 20 || !(vw > 0)) return
    sizes.sort((a, b) => a[0] - b[0])
    let acc = 0, med = 0
    for (const [fs, c] of sizes) { acc += c; if (acc * 2 >= total) { med = fs; break } }
    if (med && med < vw / 100) add('dgsmall', null, { px: Math.round(med * 10) / 10, vw, pt: Math.round((med * 453) / vw * 2) / 2, need: Math.ceil(vw / 70) }, 1)
  }

  /**
   * 伪元素在屏幕上的框（量不到它自己，按算出来的样式推）：
   * - 绝对 / 固定定位：算出来的 left / top / 宽高摆进包含块；
   * - 普通流：挨着前后的子元素（字、元素）摆，flex 按排列方向和对齐，行内的跟所在那行居中；
   * 最后套上它自己的 translate / rotate / scale / transform（绕 transform-origin）
   */
  const pxv = (v) => (/px$/.test(v) ? parseFloat(v) : NaN)
  /** 伪元素的边框框宽高（算出来的宽高按 box-sizing 加上内边距和边框）；算不出来的是 NaN */
  function pseudoSize(ps) {
    const extra = (a, b) => (ps.boxSizing === 'border-box' ? 0 : (parseFloat(ps['padding' + a]) || 0) + (parseFloat(ps['padding' + b]) || 0) + (parseFloat(ps['border' + a + 'Width']) || 0) + (parseFloat(ps['border' + b + 'Width']) || 0))
    return { w: pxv(ps.width) + extra('Left', 'Right'), h: pxv(ps.height) + extra('Top', 'Bottom') }
  }
  /** 行内的伪元素没有宽高：按行高（normal 按字号 1.2 倍） */
  const lineOf = (ps) => { const v = pxv(ps.lineHeight); return isNaN(v) ? (parseFloat(ps.fontSize) || 16) * 1.2 : v }
  /** 块级的显示方式：上下外边距在块布局里会合并 */
  const BLOCKISH = /^(block|flex|grid|table|list-item|flow-root)$/
  /** 替换元素：行内的也有上下外边距 */
  const REPLACED = /^(IMG|SVG|svg|VIDEO|CANVAS|IFRAME|EMBED|OBJECT|INPUT|SELECT|TEXTAREA|PICTURE)$/

  function pseudoBox(e, which, ps) {
    const { w } = pseudoSize(ps)
    let { h } = pseudoSize(ps)
    let kx = 1, ky = 1, l, t, W
    if (ps.position === 'absolute' || ps.position === 'fixed') {
      let cb = null
      for (let a = e; a && a !== document.documentElement; a = a.parentElement) if (holds(getComputedStyle(a), ps.position === 'fixed')) { cb = a; break }
      const r = cb ? cb.getBoundingClientRect() : { left: 0, top: 0 }
      if (cb && cb.offsetWidth) kx = r.width / cb.offsetWidth
      if (cb && cb.offsetHeight) ky = r.height / cb.offsetHeight
      const x = pxv(ps.left), y = pxv(ps.top)
      if ([x, y, w, h].some(isNaN)) return null
      l = r.left + ((cb ? cb.clientLeft : 0) + x + (parseFloat(ps.marginLeft) || 0)) * kx
      t = r.top + ((cb ? cb.clientTop : 0) + y + (parseFloat(ps.marginTop) || 0)) * ky
      W = w
    } else {
      const r = e.getBoundingClientRect()
      if (e.offsetWidth) kx = r.width / e.offsetWidth
      if (e.offsetHeight) ky = r.height / e.offsetHeight
      const cs = getComputedStyle(e)
      const side = (k) => (parseFloat(cs['padding' + k]) || 0) + (parseFloat(cs['border' + k + 'Width']) || 0)
      const c = { l: r.left + side('Left') * kx, t: r.top + side('Top') * ky, r: r.right - side('Right') * kx, b: r.bottom - side('Bottom') * ky }
      if (isNaN(h)) h = lineOf(ps)
      const H = h * ky
      // 普通流里挨着的子元素和字（第一行 / 最后一行的框）
      // 字量出来的是字形的框，按行高撑成整行（line-height: 40px 这种，行比字高）
      const lh = pxv(cs.lineHeight) * ky
      const line = (q) => (isNaN(lh) || lh <= q.bottom - q.top ? q : { top: (q.top + q.bottom - lh) / 2, bottom: (q.top + q.bottom + lh) / 2 })
      const near = []
      for (const n of e.childNodes) {
        if (n.nodeType === 3 && n.nodeValue.trim()) {
          const rg = document.createRange()
          rg.selectNodeContents(n)
          const rs = rg.getClientRects()
          if (rs.length) { const f = line(rs[0]), z = line(rs[rs.length - 1]); near.push({ first: f, last: z, mT: 0, mB: 0, block: false, top: f.top, bottom: z.bottom }) }
        } else if (n.nodeType === 1 && !isOurs(n)) {
          const s2 = getComputedStyle(n)
          const rs = s2.display !== 'none' && s2.position !== 'absolute' && s2.position !== 'fixed' ? n.getClientRects() : []
          // top / bottom 是带外边距的边；普通行内元素（span 这种）上下外边距不起作用，框按它的行高撑成整行
          const inl = s2.display === 'inline' && !REPLACED.test(n.tagName)
          const mT = inl ? 0 : (parseFloat(s2.marginTop) || 0) * ky, mB = inl ? 0 : (parseFloat(s2.marginBottom) || 0) * ky
          const ln = (q) => {
            const v = Math.max(pxv(s2.lineHeight) || 0, pxv(cs.lineHeight) || 0) * ky // 那一行至少有父元素的行高
            return !inl || !v || v <= q.bottom - q.top ? q : { top: (q.top + q.bottom - v) / 2, bottom: (q.top + q.bottom + v) / 2 }
          }
          if (rs.length) { const f = ln(rs[0]), z = ln(rs[rs.length - 1]); near.push({ first: f, last: z, mT, mB, block: BLOCKISH.test(s2.display), top: f.top - mT, bottom: z.bottom + mB }) }
        }
      }
      const flex = /flex/.test(cs.display), grid = /grid/.test(cs.display)
      const rev = flex && /reverse/.test(cs.flexDirection)
      if (rev && /column/.test(cs.flexDirection)) near.reverse() // 按屏幕上从上到下
      const before = (which === '::before') !== rev
      const mt = (parseFloat(ps.marginTop) || 0) * ky, mb = (parseFloat(ps.marginBottom) || 0) * ky
      if (!flex && !grid && /inline/.test(ps.display)) {
        const ln = near.length ? (before ? near[0].first : near[near.length - 1].last) : null
        t = ln ? (ln.top + ln.bottom - H) / 2 : c.t
      } else if (!flex || /column/.test(cs.flexDirection)) {
        const gap = flex || grid ? (parseFloat(cs.rowGap) || 0) * ky : 0
        const j = flex ? cs.justifyContent : ''
        // 另一个伪元素也在普通流里排着（::before 图标 + 字 + ::after 箭头）：一起算剩余空间
        const os = getComputedStyle(e, which === '::before' ? '::after' : '::before')
        const other = os.content !== 'none' && os.content !== 'normal' && os.display !== 'none' && os.position !== 'absolute' && os.position !== 'fixed'
        const osz = pseudoSize(os).h
        const oh = other ? ((isNaN(osz) ? lineOf(os) : osz) + (parseFloat(os.marginTop) || 0) + (parseFloat(os.marginBottom) || 0)) * ky : 0
        // 剩下的空按项数分（space-*），放不下（没剩）就不分
        const n = near.length + 1 + (other ? 1 : 0)
        const free = c.b - c.t - near.reduce((m, q) => m + q.bottom - q.top, 0) - H - mt - mb - oh - gap * (n - 1)
        const between = free <= 0 || !flex ? 0 : /space-between/.test(j) ? free / (n - 1) : /space-around/.test(j) ? free / n : /space-evenly/.test(j) ? free / (n + 1) : 0
        // 块布局里两个块级盒相邻，上下外边距合并成一个（正的取大、负的取小再相加）；flex / grid、行内块不合并
        const fold = (a, b, q) => (flex || grid || !q.block || !BLOCKISH.test(ps.display) ? a + b : Math.max(a, b, 0) + Math.min(a, b, 0))
        // 排到内容区的尾巴上：flex-start / normal（只有一项或放不下时的 space-between 也按它）在 column-reverse 里也是尾巴，start / end 不跟着反
        const atEnd = /flex-end/.test(j) ? !rev : /(^|\s)end$/.test(j) ? true : /flex-start|normal|stretch|space-between/.test(j) ? rev : false
        if (near.length) {
          // 挨着第一项前面 / 最后一项后面
          const q = before ? near[0] : near[near.length - 1]
          t = before ? q.first.top - fold(q.mT, mb, q) - gap - between - H : q.last.bottom + fold(q.mB, mt, q) + gap + between
        } else if (other && flex) {
          // 只有前后两个伪元素：从内容区起点按 justify-content 排
          const lead = /center/.test(j) ? free / 2 : free <= 0 ? (/space-around|space-evenly/.test(j) ? free / 2 : atEnd ? free : 0)
            : /space-around/.test(j) ? free / 4 : /space-evenly/.test(j) ? free / 3 : /space-between/.test(j) ? 0 : atEnd ? free : 0
          t = c.t + lead + mt + (before ? 0 : oh + gap + between)
        } else t = /center|space-around|space-evenly/.test(j) ? (c.t + mt + c.b - mb - H) / 2 : atEnd ? c.b - mb - H : c.t + mt
      } else {
        const a = ps.alignSelf && ps.alignSelf !== 'auto' ? ps.alignSelf : cs.alignItems
        t = /center/.test(a) ? (c.t + c.b - H) / 2 : /end/.test(a) ? c.b - H : c.t + mt
      }
      l = c.l
      W = isNaN(w) ? Math.max(1, (c.r - c.l) / kx) : w
      if (ps.position === 'relative') { l += (pxv(ps.left) || 0) * kx; t += (pxv(ps.top) || 0) * ky }
    }
    // 自己的变换：先 translate、rotate、scale，再 transform，都绕 transform-origin
    let m = new DOMMatrix()
    const set = (v) => v && v !== 'none'
    const len = (v, full) => (/%$/.test(v) ? parseFloat(v) / 100 * full : parseFloat(v) || 0)
    try {
      if (set(ps.translate)) { const [x, y = '0px'] = ps.translate.split(' '); m = m.translate(len(x, W), len(y, h)) }
      if (set(ps.rotate) && /^-?[\d.]+deg$/.test(ps.rotate)) m = m.rotate(parseFloat(ps.rotate))
      if (set(ps.scale)) { const [sx, sy = sx] = ps.scale.split(' ').map(parseFloat); m = m.scale(sx, sy) }
      if (set(ps.transform)) m = m.multiply(new DOMMatrix(ps.transform))
    } catch { /* 解析不了的变换就当没有 */ }
    const [ox, oy] = String(ps.transformOrigin).split(' ').map((v) => parseFloat(v) || 0)
    m = new DOMMatrix().translate(ox, oy).multiply(m).translate(-ox, -oy)
    const pts = [[0, 0], [W, 0], [0, h], [W, h]].map(([x, y]) => m.transformPoint(new DOMPoint(x, y)))
    const xs = pts.map((p) => l + p.x * kx), ys = pts.map((p) => t + p.y * ky)
    return { l: Math.min(...xs), t: Math.min(...ys), r: Math.max(...xs), b: Math.max(...ys) }
  }

  /** 一个元素里的图标（img、最外层的 svg）：不看框，只看画出来的东西 */
  function iconRects(root, pseudo = false) {
    const out = []
    for (const e of root.querySelectorAll('img,svg')) {
      if ((e.parentElement && e.parentElement.closest('svg')) || isOurs(e) || e.closest('dsh-design-picker,dsh-design-fx,dsh-design-edit')) continue
      const r = e.getBoundingClientRect()
      if (r.width >= 1 && r.height >= 1 && !hiddenChain(e)) out.push({ el: e, r: { l: r.left, t: r.top, r: r.right, b: r.bottom } })
    }
    if (!pseudo) return out
    // 图标字体、背景图标：::before / ::after 里放了字或 url() 图（空白、渐变遮罩这种装饰不算）。量不到伪元素的框，按它算出来的位置和大小推
    for (const e of [root, ...root.querySelectorAll('*')]) {
      if (isOurs(e) || e.closest('svg,dsh-design-picker,dsh-design-fx,dsh-design-edit')) continue
      for (const which of ['::before', '::after']) {
        const ps = getComputedStyle(e, which)
        if (ps.display === 'none' || ps.content === 'none' || ps.content === 'normal' || ps.visibility === 'hidden' || parseFloat(ps.opacity) === 0) continue
        const glyph = /^["'][\s\S]*\S[\s\S]*["']$/.test(ps.content.replace(/\\[0-9a-f]{1,6}\s?|\\./gi, 'x')) || /url\(/.test(ps.content + ps.backgroundImage + ps.webkitMaskImage + ps.maskImage)
        if (!glyph || hiddenChain(e)) continue
        // 无头体检时浏览器给了真实框（同一滚动位置）就用它；全问到了还没框的是没排出来；没给的（实时预览、宿主太多没问到）按样式推
        const at = scrollX + ',' + scrollY
        const fresh = window.__dshPseudoAt === at
        const got = fresh && e.__dshPseudo && e.__dshPseudo.at === at ? e.__dshPseudo : null
        const o = got ? got[which] || null : fresh && window.__dshPseudoAll ? null : pseudoBox(e, which, ps)
        // 伪元素是宿主的子盒：宿主自己的 overflow 也裁它；绝对 / 固定定位的按它自己的包含块裁（pos 交给 restBox）
        if (o && o.r - o.l >= 1 && o.b - o.t >= 1) out.push({ el: e, r: o, pos: ps.position })
      }
    }
    return out
  }

  /**
   * 底栏里横排、等宽、铺满大半条的一排（标签栏的几项）：找最多的那排，返回这几项。
   * 绝对 / 固定定位的子元素（当前项下面的小横线这种）不算项；能横着滑、或者伸出栏外一大截的一排（轮播、商品列表）不算
   */
  const slides = (el, top) => {
    for (let e = el; e; e = e === top ? null : e.parentElement) {
      if (/auto|scroll/.test(getComputedStyle(e).overflowX) && e.scrollWidth > e.clientWidth + 1) return true
    }
    return false
  }
  function tabCount(bar) {
    let best = []
    const walk = (el, depth) => {
      const ks = []
      for (const k of el.children) {
        if (isOurs(k)) continue
        const cs = getComputedStyle(k)
        if (cs.display === 'none' || cs.position === 'absolute' || cs.position === 'fixed') continue
        const r = k.getBoundingClientRect()
        if (r.width >= 1 && r.height >= 1) ks.push({ k, r })
      }
      if (ks.length > best.length) {
        const ws = ks.map((x) => x.r.width)
        const avg = ws.reduce((m, w) => m + w, 0) / ws.length
        const same = Math.max(...ws) - Math.min(...ws) <= Math.max(4, avg * 0.12)
        const row = Math.max(...ks.map((x) => x.r.top)) - Math.min(...ks.map((x) => x.r.top)) <= 4
        const fits = !slides(el, bar.el) && ks.every((x) => x.r.left >= bar.r.left - x.r.width / 4 && x.r.right <= bar.r.right + x.r.width / 4)
        if (ks.length >= 2 && same && row && fits && avg * ks.length >= bar.r.width * 0.7) best = ks.map((x) => x.k)
      }
      if (depth < 4) for (const k of el.children) if (!isOurs(k)) walk(k, depth + 1)
    }
    walk(bar.el, 0)
    return best
  }

  /**
   * 这排是切换页面的标签栏（不是一排操作按钮），按这个次序定：
   * - 这一排到栏之间（以及栏外面）写明了是工具栏（role=toolbar、class 带 toolbar / tools）：不是；
   * - 写明了是导航（role=tab / tablist、项链到别的页面（#/home 这种路由也算，光一个 # 不算）、标了 aria-current、栏 / 这一排 / 项的 class 或 id 带 tab、nav）：是；
   * - 一半以上是操作（裁剪、旋转、分享……）：不是；一半以上是页面名（首页、分类、我的……）：是；
   * - 全是 <button>：不是；
   * - 在 <nav> 里、项是占位链接（href="#"）、项标了选中（active、on……）、只有一项颜色不同（字或图标）：是
   * 认字时只看文字（字符图标 ✂、↻ 这种去掉）
   */
  const ON = /(^|[-_\s])(on|active|current|cur|selected)($|[-_\s])/i
  const PAGE_WORDS = new Set('首页 主页 分类 发现 消息 购物车 我的 我 个人 个人中心 通讯录 联系人 动态 社区 推荐 关注 订单 会员 商城 广场 朋友 视频 直播 学习 课程 工作台 应用 服务 钱包 资讯 附近 活动 收藏 设置 home discover explore messages message inbox chat chats cart profile me mine account settings feed library favorites orders shop store community friends contacts notifications activity wallet categories category deals news videos live learn courses'.split(' '))
  const TOOL_WORDS = new Set('裁剪 剪裁 旋转 翻转 滤镜 调色 调节 贴纸 文字 文本 画笔 涂鸦 马赛克 边框 美颜 特效 配乐 音乐 变速 分割 删除 复制 粘贴 撤销 重做 分享 点赞 评论 转发 下载 保存 编辑 加粗 斜体 下划线 对齐 插入 表格 链接 拍照 相册 亮度 对比度 饱和度 美化 模板 背景 橡皮 播放 暂停 静音 全屏 crop rotate flip filter filters adjust sticker stickers text draw brush erase eraser undo redo share like comment save edit delete copy paste bold italic underline align insert download trim split speed effects music play pause mute fullscreen'.split(' '))
  const classOf = (el) => (el.getAttribute('class') || '') + ' ' + el.id
  const labelOf = (k) => String(k.innerText || k.textContent || '').toLowerCase().replace(/[^\p{L}]+/gu, '')
  function navLike(bar, items) {
    const row = items[0].parentElement
    const boxes = [] // 这一排一直到栏（再往外由 closest 看）
    for (let e = row; e; e = e === bar.el ? null : e.parentElement) boxes.push(e)
    if (boxes.some((e) => e.matches('[role=toolbar]') || /(^|[-_\s])tool(bar|s)?($|[-_\s])/i.test(classOf(e))) || bar.el.closest('[role=toolbar]')) return false
    const page = (k) => k.matches('a[href]') && !/^(#?|javascript:.*)$/i.test(k.getAttribute('href').trim())
    if (items.some((k) => page(k) || k.matches('[role=tab],[aria-current]:not([aria-current=false])')) || boxes.some((e) => e.matches('[role=tablist]'))) return true
    if ([...boxes, ...items].some((e) => /tab(?!le)|(^|[-_\s])nav/i.test(classOf(e)))) return true
    const labels = items.map(labelOf)
    if (labels.filter((x) => TOOL_WORDS.has(x)).length * 2 >= items.length) return false
    if (labels.filter((x) => PAGE_WORDS.has(x)).length * 2 >= items.length) return true
    if (items.every((k) => k.matches('button,[role=button]'))) return false
    if (bar.el.closest('nav,[role=navigation]') || bar.el.querySelector('nav,[role=navigation]') || items.some((k) => k.matches('a[href]'))) return true
    if (items.some((k) => k.matches('[aria-selected=true]') || ON.test(classOf(k)) || [...k.querySelectorAll('*')].some((e) => ON.test(classOf(e))))) return true
    // 只有一项颜色不同：字的颜色，或者图标（svg 的 color / fill、图标字体的颜色）
    const tint = (k) => {
      const t = [k, ...k.querySelectorAll('*')].find((e) => ownText(e)) || k
      const ic = k.querySelector('svg,i,[class*=icon]')
      const ics = ic ? getComputedStyle(ic) : null
      return getComputedStyle(t).color + '|' + (ics ? ics.color + ics.fill : '')
    }
    const tints = items.map(tint)
    const odd = tints.filter((c) => tints.filter((x) => x === c).length === 1)
    return odd.length === 1 && new Set(tints).size === 2
  }

  /**
   * 手机（App、小程序）：
   * - 灵动岛挡住的字和按钮（外框画在页面上面，挡住的看不见）；
   * - 底栏里的字、图标伸进底部横条区（让出 34px，栏的底色可以铺下去）；
   * - 标签栏超过 5 项（小程序最多 5 项，微信直接报错）；
   * - 小程序：导航栏那条（44–88）什么都没有。
   * 矮的手机（高不到宽的 1.9 倍）没有灵动岛、横条，只看后两条
   */
  function phoneCheck(add, atoms, vw, kind) {
    const vh = innerHeight
    const tall = vh / vw >= 1.9
    if (!document.querySelector('meta[name="viewport"]')) add('viewport', null, {}, 1)
    if (tall) {
      const isl = { l: vw / 2 - ISLAND.w / 2, r: vw / 2 + ISLAND.w / 2, t: ISLAND.top, b: ISLAND.top + ISLAND.h }
      zoneCheck(add, atoms, isl, 'island', (o, ow, oh) => oh, {})
      // 拦截页面自己手画的假灵动岛（顶上正中深色无字圆角胶囊）
      for (const el of document.body.querySelectorAll('div,span')) {
        if (isOurs(el) || el.closest('dsh-design-picker,dsh-design-fx,dsh-design-edit') || hiddenChain(el) || ownText(el)) continue
        const r = el.getBoundingClientRect()
        if (r.top >= 4 && r.top <= 24 && r.width >= 75 && r.width <= 160 && r.height >= 20 && r.height <= 40 && Math.abs((r.left + r.right) / 2 - vw / 2) <= 12) {
          const cs = getComputedStyle(el)
          const bg = rgba(cs.backgroundColor)
          if (bg && bg[3] > 0.8 && bg[0] < 35 && bg[1] < 35 && bg[2] < 35 && parseFloat(cs.borderTopLeftRadius) >= 10) {
            add('fakeshell', el, { what: 'island' }, 1)
            break
          }
        }
      }
    }
    const line = vh - HOMEBAR
    for (const bar of barsAt('bottom', true)) {
      if (tall) {
        let worst = null
        // 只量看得见的那截：被自己（省略号、多行截断）或外层（轮播）裁掉的、在屏幕外的不算
        const look = (el, r, self, pos) => {
          const o = restBox(el, true, null, self, pos)(r)
          if (!o || o.r <= 0 || o.l >= vw || o.t >= vh || o.b <= 0) return
          const d = Math.min(o.b, vh) - line
          if (d > 6 && (!worst || d > worst.d)) worst = { el, d }
        }
        for (const a of atoms) if (bar.el.contains(a.el) && !hiddenChain(a.el)) for (const r of a.rects) look(a.el, r, true)
        for (const ic of iconRects(bar.el, true)) look(ic.el, ic.r, !!ic.pos, ic.pos)
        // 伸进几像素看不出来，不报；伸进 12px 以上算严重
        if (worst) add('homebar', worst.el, { px: Math.round(worst.d), bar: nameOf(bar.el) }, worst.d >= 12 ? 2 : 1)
      }
      const items = tabCount(bar)
      if (items.length > 5 && navLike(bar, items)) add('tabbar', bar.el, { n: items.length }, kind === 'miniprogram' ? 2 : 1)
    }
    if (kind !== 'miniprogram') return
    // 导航栏那条：没滚时有字、图标或按钮的竖直中线落在里面就算有
    const band = { t: NAVBAR.top, b: NAVBAR.top + NAVBAR.h }
    const inBand = (o) => o && (o.t + o.b) / 2 >= band.t && (o.t + o.b) / 2 <= band.b
    const seen = (el, rects, self) => {
      if (hiddenChain(el)) return false
      const rest = restBox(el, false, null, self)
      return rects.some((r) => inBand(rest(r)))
    }
    for (const a of atoms) if (seen(a.el, a.rects, true)) return
    for (const el of document.body.querySelectorAll(CLICKABLE)) {
      if (isOurs(el) || el.closest('dsh-design-picker,dsh-design-fx,dsh-design-edit')) continue
      const r = el.getBoundingClientRect()
      if (r.width >= 1 && r.height >= 1 && seen(el, [{ l: r.left, r: r.right, t: r.top, b: r.bottom }])) return
    }
    for (const ic of iconRects(document.body)) if (seen(ic.el, [ic.r])) return
    add('navbar', null, { t: band.t, b: band.b }, 1)
  }

  /**
   * 最底下的画布：html（没有就 body）的底色铺满整个窗口。html 有底色或背景图时画布用 html 的、body 的背景照常算；
   * 都没有时 body 的底色传到画布上。onCanvas(e)：它自己的底色就是画布，叠的时候别再算一遍。explicit：页面自己写了底色
   */
  function canvasBase() {
    if (probe && probe.canvas) return probe.canvas
    const de = document.documentElement
    const dcs = getComputedStyle(de)
    const htmlBg = rgba(dcs.backgroundColor)
    const htmlHas = (!!htmlBg && htmlBg[3] > 0) || dcs.backgroundImage !== 'none'
    const bodyBg = document.body ? rgba(getComputedStyle(document.body).backgroundColor) : null
    const blank = schemeDark() ? [18, 18, 18, 1] : [255, 255, 255, 1]
    const can = htmlHas ? htmlBg : bodyBg
    const explicit = !!can && can[3] > 0
    const out = { base: explicit ? (can[3] < 1 ? over(can, blank) : can) : blank, explicit, onCanvas: (e) => e === de || (e === document.body && !htmlHas) }
    if (probe) probe.canvas = out
    return out
  }

  /**
   * 从下往上叠 [元素, 颜色] 这些层，透明度和浏览器一样按组算：opacity < 1 的元素连同它里面的先合成（从全透明起），再整体变淡叠下去。
   * 元素的祖先不在层里（子元素伸出了它的框）也照算。base 是最底下的颜色（不透明），返回叠完的 [r, g, b, 1]
   */
  function compose(layers, base) {
    const pre = (c) => [c[0] * c[3], c[1] * c[3], c[2] * c[3], c[3]]
    const ov = (t, u) => [t[0] + u[0] * (1 - t[3]), t[1] + u[1] * (1 - t[3]), t[2] + u[2] * (1 - t[3]), t[3] + u[3] * (1 - t[3])]
    const stack = [{ owner: null, o: 1, c: [0, 0, 0, 0] }]
    const close = () => { const g = stack.pop(); const up = stack[stack.length - 1]; up.c = ov(g.c.map((v) => v * g.o), up.c) }
    const memo = new Map()
    const groupsOf = (e) => {
      if (memo.has(e)) return memo.get(e)
      const a = []
      for (let p = e; p && p.nodeType === 1; p = p.parentElement) { const o = +getComputedStyle(p).opacity; if (o < 1) a.unshift([p, o]) }
      memo.set(e, a)
      return a
    }
    for (const [e, col] of layers) {
      const want = groupsOf(e)
      let k = 0
      while (k < want.length && k + 1 < stack.length && stack[k + 1].owner === want[k][0]) k++
      while (stack.length > k + 1) close()
      for (let i = k; i < want.length; i++) stack.push({ owner: want[i][0], o: want[i][1], c: [0, 0, 0, 0] })
      if (col && col[3] > 0) { const g = stack[stack.length - 1]; g.c = ov(pre(col), g.c) }
    }
    while (stack.length > 1) close()
    const c = ov(stack[0].c, base)
    return [c[0], c[1], c[2], 1]
  }

  /**
   * 顶栏右边（胶囊那块）是不是深色：是的话外框画白色胶囊（和微信 navigationBarTextStyle: white 一样）。
   * 页面写了 <meta name="dsh-capsule" content="white|black"> 就照它；不然从下往上叠胶囊中心那点的各层：
   * 底色、渐变（取各色标的平均）、图片 / 视频 / canvas（按 object-fit / object-position 画到小画布上取那块的平均，跨域取不到就跳过）。
   * 透明度和浏览器一样按组算：opacity < 1 的元素连同里面的先合成，再整体变淡。装饰 SVG 跳过。
   * 导出带外框的图也用这个结果（截图复制页面那一刻量的），两边一致
   */
  function topDark() {
    try {
      const m = document.querySelector('meta[name="dsh-capsule"]')
      const say = m ? String(m.getAttribute('content') || '').trim().toLowerCase() : ''
      if (say === 'white' || say === 'black') return say === 'white'
      // Windows 桌面软件看右上角三个按钮那块，别的看胶囊那块
      const win = deskOs() === 'win'
      const x = win ? innerWidth - WINBTN.w * 1.5 : innerWidth - CAP.right - CAP.w / 2
      const y = win ? WINBTN.h / 2 : CAP.top + CAP.h / 2
      const hits = paintedAt(x, y).filter((e) => !isOurs(e) && !(e instanceof SVGElement)).reverse() // 从下往上
      const { base, onCanvas } = canvasBase()
      const layers = []
      for (const e of hits) {
        const cs = getComputedStyle(e)
        for (const l of [onCanvas(e) ? null : rgba(cs.backgroundColor), gradTone(cs.backgroundImage), MEDIA.has(e.tagName) ? mediaTone(e, cs) : null]) if (l) layers.push([e, l])
      }
      const c = compose(layers, base)
      return 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2] < 140
    } catch { return false }
  }
  /**
   * 量「这一点上画着什么」的那段时间：临时加一张样式表（放在层里，盖得过页面没分层的 !important）把 pointer-events 全设成 auto，
   * 命中测试就不会跳过不可点的背景层；量完撤掉——不改页面的 DOM，页面的 MutationObserver 不会知道。
   * 还盖不过的（行内 !important、页面更早的层里写的）先列出来，paintedAt 按位置补。fn 得是同步的；嵌套调用共用一次
   */
  let probe = null
  function withProbe(fn) {
    if (probe) return fn()
    const was = [...document.adoptedStyleSheets]
    let sheet = null
    try {
      sheet = new CSSStyleSheet()
      sheet.replaceSync('@layer dsh-design-probe{*{pointer-events:auto!important}}')
      document.adoptedStyleSheets = [...was, sheet]
    } catch { sheet = null }
    try {
      const extra = []
      for (const e of [document.documentElement, document.body, ...(document.body ? document.body.querySelectorAll('*') : [])]) {
        if (!e || isOurs(e) || e instanceof SVGElement) continue
        const cs = getComputedStyle(e)
        if (cs.pointerEvents === 'none' && cs.visibility === 'visible') extra.push(e)
      }
      probe = { extra, layers: new Map(), paths: new Map(), pairs: new Map(), canvas: null } // 后几个是量的这段时间里的缓存（页面不会变）
      return fn()
    } finally {
      probe = null
      if (sheet) document.adoptedStyleSheets = was
    }
  }
  /** 这一点上画着的元素（从上往下）：不可点的背景层也算；命中测试漏掉的按位置找出来、估个上下顺序插进去（被外层裁掉的不算） */
  function paintedAt(x, y) {
    return withProbe(() => {
      const list = document.elementsFromPoint(x, y)
      for (const e of probe.extra) {
        if (list.includes(e)) continue
        const r = e.getBoundingClientRect()
        if (x < r.left || x > r.right || y < r.top || y > r.bottom) continue
        const vis = restBox(e, true)({ l: r.left, r: r.right, t: r.top, b: r.bottom })
        if (!vis || x < vis.l || x > vis.r || y < vis.t || y > vis.b) continue
        const i = list.findIndex((h) => paintsOver(e, h))
        list.splice(i < 0 ? list.length : i, 0, e)
      }
      return list
    })
  }
  /** 会建层叠上下文的元素：z-index 只在它里面比，里面的东西整块跟着它排 */
  function stackRoot(e, cs) {
    if (e === document.documentElement) return true
    const zi = cs.zIndex !== 'auto'
    const p = e.parentElement
    return (zi && (cs.position !== 'static' || (!!p && /flex|grid/.test(getComputedStyle(p).display)))) || cs.position === 'fixed' || cs.position === 'sticky' ||
      +cs.opacity < 1 || moved(cs) || cs.filter !== 'none' || cs.perspective !== 'none' || cs.isolation === 'isolate' || cs.mixBlendMode !== 'normal' ||
      (!!cs.clipPath && cs.clipPath !== 'none') || (!!cs.maskImage && cs.maskImage !== 'none') || (!!cs.backdropFilter && cs.backdropFilter !== 'none') ||
      /paint|layout|strict|content/.test(cs.contain) || /transform|scale|translate|rotate|opacity|filter|perspective|z-index/.test(cs.willChange)
  }
  /** 能给绝对定位（fixed：给固定定位）当包含块的：定位了的，或 transform / perspective / filter / contain / will-change 这些 */
  function holds(cs, fixed) {
    return (!fixed && cs.position !== 'static') || moved(cs) || cs.perspective !== 'none' || cs.filter !== 'none' ||
      (!!cs.backdropFilter && cs.backdropFilter !== 'none') || /paint|layout|strict|content/.test(cs.contain) ||
      /transform|scale|translate|rotate|perspective|filter|contain/.test(cs.willChange)
  }
  /** 变换过的：transform，或单独写的 scale / translate / rotate */
  function moved(cs) {
    return cs.transform !== 'none' || (!!cs.scale && cs.scale !== 'none') || (!!cs.translate && cs.translate !== 'none') || (!!cs.rotate && cs.rotate !== 'none')
  }
  /**
   * a 画在 b 上面吗（命中测试漏掉的那几个用来估位置）：祖先在下、后代在上（负 z-index 跑到不建上下文的祖先底下的除外）；不相干的找两者共同的层叠上下文，
   * 各取在它里面代表自己的那个（往下第一个自己建上下文的，没有就是路上离自己最近的定位了的），比层级（负 z < 普通流 < 定位 / z 0 < 正 z），一样按文档顺序
   */
  function paintsOver(a, b) {
    const memo = probe && probe.pairs
    let row = memo && memo.get(a)
    if (row && row.has(b)) return row.get(b)
    const v = paintsOverNow(a, b)
    if (memo) { if (!row) memo.set(a, (row = new Map())); row.set(b, v) }
    return v
  }
  /** 叠放用到的几样（建不建层叠上下文、z-index、定位），量的这段时间里记着 */
  function layerOf(e) {
    const m = probe && probe.layers
    let v = m && m.get(e)
    if (v) return v
    const cs = getComputedStyle(e)
    v = { root: stackRoot(e, cs), z: parseInt(cs.zIndex, 10), pos: cs.position }
    if (m) m.set(e, v)
    return v
  }
  /** 从 html 到它的那串祖先（含自己），量的这段时间里记着 */
  function pathOf(e) {
    const m = probe && probe.paths
    let v = m && m.get(e)
    if (v) return v
    v = e.parentElement ? [...pathOf(e.parentElement), e] : [e]
    if (m) m.set(e, v)
    return v
  }
  function paintsOverNow(a, b) {
    // 后代 d 画在祖先 anc 底下：anc 自己不建层叠上下文，而 d 所在的、紧挨着 anc 的那个上下文是负 z-index 的（整块画到外面那层的最底下）
    const under = (anc, d) => {
      if (layerOf(anc).root) return false
      let top = null
      for (let x = d; x && x !== anc; x = x.parentElement) if (layerOf(x).root) top = x
      return !!top && layerOf(top).z < 0
    }
    if (a.contains(b)) return under(a, b)
    if (b.contains(a)) return !under(b, a)
    const pa = pathOf(a), pb = pathOf(b)
    let common = 0
    for (let i = 0; i < pa.length && pa[i] === pb[i]; i++) if (layerOf(pa[i]).root) common = i
    const rep = (path) => {
      let pos = null
      for (let k = common + 1; k < path.length; k++) {
        const v = layerOf(path[k])
        if (v.root) return { el: path[k], lv: Number.isFinite(v.z) && v.z !== 0 ? (v.z < 0 ? v.z - 1 : v.z + 1) : 1 }
        if (v.pos !== 'static') pos = path[k] // 定位了没建上下文的：各自按文档顺序排，取离自己最近的那个
      }
      return pos ? { el: pos, lv: 1 } : { el: path[path.length - 1], lv: 0 }
    }
    const ra = rep(pa), rb = rep(pb)
    if (ra.lv !== rb.lv) return ra.lv > rb.lv
    const [x, y] = ra.el === rb.el ? [a, b] : [ra.el, rb.el]
    return !!(y.compareDocumentPosition(x) & Node.DOCUMENT_POSITION_FOLLOWING)
  }
  /** 渐变 → 各色标的平均（rgb() 以外的写法也认，见 rgba）；没有渐变 / 只有图片地址 → null */
  function gradTone(bi) {
    if (!bi || bi === 'none' || !/gradient\(/.test(bi)) return null
    const cs = (bi.match(/(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\([^()]*\)/g) || []).map(rgba).filter(Boolean)
    if (!cs.length) return null
    const a = cs.reduce((s, c) => s + c[3], 0) / cs.length
    if (a <= 0) return [0, 0, 0, 0]
    const ch = (k) => cs.reduce((s, c) => s + c[k] * c[3], 0) / (a * cs.length)
    return [ch(0), ch(1), ch(2), a]
  }
  /** 图片 / 视频 / canvas 在胶囊那块的平均色：按内容框、object-fit、object-position 摆，裁在内容框里；没载完、跨域取不到 → null */
  function mediaTone(e, cs) {
    try {
      if (!/^(IMG|VIDEO|CANVAS)$/.test(e.tagName)) return null
      const nw = e.naturalWidth || e.videoWidth || e.width
      const nh = e.naturalHeight || e.videoHeight || e.height
      if (!nw || !nh) return null
      const r = e.getBoundingClientRect()
      const k = e.offsetWidth ? r.width / e.offsetWidth : 1
      const n = (v) => parseFloat(v) || 0
      const cl = r.left + (n(cs.borderLeftWidth) + n(cs.paddingLeft)) * k
      const ct = r.top + (n(cs.borderTopWidth) + n(cs.paddingTop)) * k
      const cw = r.right - (n(cs.borderRightWidth) + n(cs.paddingRight)) * k - cl
      const ch = r.bottom - (n(cs.borderBottomWidth) + n(cs.paddingBottom)) * k - ct
      if (cw <= 0 || ch <= 0) return null
      const fit = cs.objectFit || 'fill'
      let w = cw, h = ch
      if (fit !== 'fill') {
        let z = fit === 'cover' ? Math.max(cw / nw, ch / nh) : fit === 'none' ? k : Math.min(cw / nw, ch / nh)
        if (fit === 'scale-down') z = Math.min(k, z)
        w = nw * z
        h = nh * z
      }
      // object-position 算好的值是「横 竖」两项，每项是百分比、像素或 calc(百分比 ± 像素)（right 0 bottom 20px → 100% calc(100% - 20px)）；认不出的按居中
      const toks = []
      let depth = 0, cur = ''
      for (const ch of String(cs.objectPosition || '')) {
        if (ch === '(') depth++
        else if (ch === ')') depth--
        if (/\s/.test(ch) && !depth) { if (cur) toks.push(cur); cur = '' } else cur += ch
      }
      if (cur) toks.push(cur)
      const [px, py] = toks.length === 2 ? toks : []
      const WORD = { left: 0, top: 0, center: 50, right: 100, bottom: 100 }
      const at = (v, free) => {
        if (!v) return free / 2
        if (v in WORD) return (free * WORD[v]) / 100
        let pct = 0, pix = 0, ok = false
        for (const m of v.matchAll(/([+-])?\s*(\d*\.?\d+)(%|px)/g)) { const n = (m[1] === '-' ? -1 : 1) * parseFloat(m[2]); if (m[3] === '%') pct += n; else pix += n; ok = true }
        const r = (free * pct) / 100 + pix * k
        return ok && Number.isFinite(r) ? r : free / 2
      }
      const ox = cl + at(px, cw - w)
      const oy = ct + at(py, ch - h)
      const c = document.createElement('canvas')
      c.width = 22
      c.height = 8
      const g = c.getContext('2d')
      const capL = innerWidth - CAP.right - CAP.w
      const sx = c.width / CAP.w
      const sy = c.height / CAP.h
      g.beginPath()
      g.rect((cl - capL) * sx, (ct - CAP.top) * sy, cw * sx, ch * sy)
      g.clip()
      g.drawImage(e, (ox - capL) * sx, (oy - CAP.top) * sy, w * sx, h * sy)
      const d = g.getImageData(0, 0, c.width, c.height).data
      let R = 0, G = 0, B = 0, A = 0
      for (let i = 0; i < d.length; i += 4) { const a = d[i + 3] / 255; R += d[i] * a; G += d[i + 1] * a; B += d[i + 2] * a; A += a }
      return A > 0 ? [R / A, G / A, B / A, A / (d.length / 4)] : [0, 0, 0, 0]
    } catch { return null }
  }
  let lastTop = null
  const postTop = () => { const dk = topDark(); if (dk !== lastTop) { lastTop = dk; post({ type: 'top', dark: dk }) } }
  // 顶栏的颜色会变：切主题 / 调色的过渡放完、滚动后顶栏变实色、点了换状态、窗口换尺寸（媒体查询）、图片换了——过一下再量。
  // 节流：一直滚也每 120ms 量一次；这段时间里又有动静就再补量一次（页面在 rAF 里换样式的也赶得上）
  let topTimer = 0
  let topAgain = false
  const queueTop = () => {
    if (topTimer) { topAgain = true; return }
    const run = () => { postTop(); if (topAgain) { topAgain = false; topTimer = setTimeout(run, 120) } else topTimer = 0 }
    topTimer = setTimeout(run, 120)
  }
  // 图片的 load 传不到 window（load 事件的路径到 document 为止），所以挂在 document 上；resize 只在 window 上
  for (const ev of ['transitionend', 'animationend', 'scroll', 'click', 'load', 'error', 'loadeddata']) document.addEventListener(ev, queueTop, { capture: true, passive: true })
  addEventListener('resize', queueTop, { passive: true })
  try { matchMedia('(prefers-color-scheme: dark)').addEventListener('change', queueTop) } catch { /* 老浏览器 */ } // 系统换了深浅色

  /** 无头浏览器截图用：右上角画上微信的胶囊（真机上它盖在页面上面）。ghost 半透明，透出下面被挡住的东西；别的值撤掉 */
  let capEl = null
  function showCapsule(how) {
    if (capEl) { capEl.remove(); capEl = null }
    if (how !== 'solid' && how !== 'ghost') return null
    const white = topDark()
    const fg = white ? '#fff' : '#000'
    const soft = white ? 'rgba(255,255,255,.25)' : 'rgba(0,0,0,.15)'
    const h = document.createElement('dsh-design-fx')
    h.style.cssText = `position:fixed;top:${CAP.top}px;right:${CAP.right}px;width:${CAP.w}px;height:${CAP.h}px;z-index:2147483646;pointer-events:none;opacity:${how === 'ghost' ? 0.5 : 1}`
    h.attachShadow({ mode: 'closed' }).innerHTML = `<svg width="${CAP.w}" height="${CAP.h}" viewBox="0 0 ${CAP.w} ${CAP.h}" style="display:block;overflow:visible">` +
      `<rect x=".25" y=".25" width="${CAP.w - 0.5}" height="${CAP.h - 0.5}" rx="${CAP.h / 2 - 0.25}" fill="${white ? 'rgba(0,0,0,.15)' : 'rgba(255,255,255,.6)'}" stroke="${white ? 'rgba(255,255,255,.25)' : 'rgba(0,0,0,.08)'}" stroke-width=".5"/>` +
      `<g fill="${fg}"><circle cx="20.5" cy="16" r="2.2"/><circle cx="28" cy="16" r="3.1"/><circle cx="35.5" cy="16" r="2.2"/><circle cx="65" cy="16" r="2.6"/></g>` +
      `<path d="M43.5 9v14" stroke="${soft}" stroke-width=".5"/><circle cx="65" cy="16" r="7.5" fill="none" stroke="${fg}" stroke-width="2"/></svg>`
    document.documentElement.appendChild(h)
    capEl = h
    return { white }
  }

  /** 截图时把桌面软件的窗口按钮画上去（和右侧栏外框一样）：solid 实的、ghost 半透明，别的值撤掉 */
  let winEl = null
  function showWinCtl(how) {
    if (winEl) { winEl.remove(); winEl = null }
    if (how !== 'solid' && how !== 'ghost') return null
    const os = deskOs()
    const h = document.createElement('dsh-design-fx')
    let svg
    if (os === 'win') {
      const W = WINBTN.w, H = WINBTN.h
      const c = topDark() ? '#fff' : '#1f1f1f'
      h.style.cssText = `position:fixed;top:0;right:0;width:${W * 3}px;height:${H}px`
      svg = `<svg width="${W * 3}" height="${H}" viewBox="0 0 ${W * 3} ${H}" style="display:block" fill="none" stroke="${c}" stroke-width="1">` +
        `<path d="M${W / 2 - 5} ${H / 2 + 0.5}h10"/><rect x="${W * 1.5 - 4.5}" y="${H / 2 - 4.5}" width="9" height="9" rx="1"/>` +
        `<path d="M${W * 2.5 - 5} ${H / 2 - 5}l10 10M${W * 2.5 + 5} ${H / 2 - 5}l-10 10"/></svg>`
    } else {
      const { x, y, d, gap } = LIGHTS
      const w = d * 3 + gap * 2
      h.style.cssText = `position:fixed;top:${y}px;left:${x}px;width:${w}px;height:${d}px`
      svg = `<svg width="${w}" height="${d}" viewBox="0 0 ${w} ${d}" style="display:block">` +
        ['#FF5F57', '#FEBC2E', '#28C840'].map((c, i) => `<circle cx="${d / 2 + i * (d + gap)}" cy="${d / 2}" r="${d / 2 - 0.25}" fill="${c}" stroke="rgba(0,0,0,.12)" stroke-width=".5"/>`).join('') + '</svg>'
    }
    h.style.cssText += `;z-index:2147483646;pointer-events:none;opacity:${how === 'ghost' ? 0.5 : 1}`
    h.attachShadow({ mode: 'closed' }).innerHTML = svg
    document.documentElement.appendChild(h)
    winEl = h
    return { os }
  }

  /** 量之前等字体、图片载完（最多等 2 秒）：刚载入的页面字体没到时字宽不对，断行、截断都会量错 */
  async function settle() {
    const wait = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(r, ms))])
    try { if (document.fonts && document.fonts.ready) await wait(document.fonts.ready, 2000) } catch { /* 没有 fonts */ }
    // 懒加载的图：滚到视口里了也等（滚动截图时）
    const seen = (i) => { const r = i.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth }
    const imgs = [...document.images].filter((i) => !i.complete && (i.loading !== 'lazy' || seen(i)))
    if (imgs.length) await wait(Promise.all(imgs.map((i) => new Promise((r) => { i.addEventListener('load', r, { once: true }); i.addEventListener('error', r, { once: true }) }))), 2000)
  }

  function clearMarks() {
    for (const m of checkMarks) m.node.remove()
    checkMarks = []
  }

  function placeMarks() {
    for (const m of checkMarks) {
      if (!m.el || !m.el.isConnected) continue
      const r = docRect(m.el)
      Object.assign(m.node.style, { left: r.left - 2 + 'px', top: r.top - 2 + 'px', width: r.width + 4 + 'px', height: r.height + 4 + 'px' })
    }
  }
  addEventListener('resize', placeMarks)

  function markIssues(issues) {
    clearMarks()
    const { root } = fxRoot()
    issues.forEach((it, i) => {
      if (!it.el) return
      // 同一个元素的几条问题共用一个框，序号并排（不然框叠框、序号压序号，只看得到最后一个）
      let mk = checkMarks.find((x) => x.el === it.el)
      if (!mk) {
        const b = document.createElement('div')
        b.className = 'ck'
        b.append(document.createElement('i'))
        root.append(b)
        mk = { node: b, el: it.el }
        checkMarks.push(mk)
      }
      if (it.sev > 1) mk.node.classList.add('hi')
      const t = document.createElement('b')
      if (it.sev > 1) t.className = 'hi'
      t.textContent = String(i + 1)
      mk.node.firstChild.append(t)
    })
    placeMarks()
  }

  let lastIssues = []

  /** 右侧栏点了第 i 条：滚过去，那个框闪一下 */
  function focusIssue(i) {
    const it = lastIssues[i]
    if (!it || !it.el || !it.el.isConnected) return
    const go = () => {
      const mk = checkMarks.find((x) => x.el === it.el)
      if (mk) { mk.node.classList.remove('on'); void mk.node.offsetWidth; mk.node.classList.add('on') }
    }
    if (inView(it.el)) go()
    else {
      try { it.el.scrollIntoView({ behavior: 'smooth', block: 'center' }) } catch { it.el.scrollIntoView() }
      setTimeout(() => { placeMarks(); go() }, 450)
    }
  }
  async function onCheck(d) {
    let r
    try {
      goScrollHome('instant') // 量的时候要滚动，别把闪改动的回位打断、停在半路
      await settle()
      // 刚换上来的帧，ready 可能早于第一次排版（视口还是 0×0，量出来是空清单）：等排好版再量，等不到就照实说没量成，别当成「没问题」
      const laidOut = () => innerWidth > 0 && innerHeight > 0 && document.documentElement.clientWidth > 0 && document.documentElement.getClientRects().length > 0
      for (let i = 0; i < 60 && !laidOut(); i++) await new Promise((res) => setTimeout(res, 50))
      if (!laidOut()) throw new Error('layout')
      r = runCheck(String(d.kind || 'web'))
    } catch (e) {
      // 量的时候出错了：照实说没量成，别当成「没问题」
      console.warn('[dsh-design-studio] 体检出错', e)
      post({ type: 'checked', id: d.id, error: String((e && e.message) || e).slice(0, 200) })
      return
    }
    // 悄悄查（模型干完活顺手量一下，只要个数）：不动页面上的标记
    if (!d.quiet) {
      lastIssues = r.issues
      markIssues(r.issues)
    }
    post({ type: 'checked', id: d.id, issues: r.issues.map(({ el, ...rest }) => rest), metrics: r.metrics, width: r.metrics.w })
  }

  // ── 业务标注：编号圆点、选中才描框、点编号回报。内容（annotations.json）由右侧栏发来，全当数据：选择器只进 querySelector，文字只用 textContent ──
  let anMarks = [] // { a, el, node, dot }
  let anSel = ''
  let anMo = null
  let anRo = null
  let anReT = 0
  let anReGap = 250
  let anLast = ''

  const flatText = (s) => String(s || '').replace(/\s+/g, '').toLowerCase()
  const shownBox = (el) => {
    const r = el.getBoundingClientRect()
    if (r.width <= 0 && r.height <= 0) return false
    return !hiddenChain(el) // 自己或祖先 display:none、visibility:hidden、完全透明
  }

  /** el 里看得见的字：藏着的、完全透明的文字节点不算 */
  function seenText(el) {
    let s = ''
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    for (let n = w.nextNode(); n; n = w.nextNode()) if (n.parentElement && !hiddenChain(n.parentElement)) s += n.nodeValue
    return s
  }

  /** 文字里含这段字、看得见、最小的那个元素（一段字被 <a> 切开也认） */
  function annotByText(text) {
    const want = flatText(text)
    if (!want || !document.body) return null
    let best = null
    let bestLen = Infinity
    for (const el of document.body.querySelectorAll('*')) {
      if (SKIP_TAGS.has(el.tagName) || el.tagName === 'STYLE' || el.tagName === 'DSH-DESIGN-EDIT') continue
      const tx = flatText(el.textContent)
      if (tx.length > bestLen || !tx.includes(want)) continue
      if (tx.length === bestLen && !(best && best.contains(el))) continue // 一样长：子元素比父元素准，别的地方的同样文字不抢第一处
      if (!shownBox(el) || !flatText(el.innerText ?? el.textContent).includes(want) || !flatText(seenText(el)).includes(want)) continue // 容器看得见、字在藏着、折叠或透明的子元素里：不算
      best = el
      bestLen = tx.length
    }
    return best
  }

  /** 一条标注对应页面上哪个元素 → { el, how: selector / text / page（整屏的说明）/ ''（定位不到）, count: 选择器匹配到几个 } */
  function findAnnot(a) {
    const selector = String((a && a.selector) || '')
    const text = String((a && a.fallbackText) || '')
    if (!selector && !text) return { el: document.body, how: 'page', count: 0 } // 整屏的说明：编号放在页面左上角
    let count = 0
    let el = null
    if (selector) {
      try {
        const all = document.querySelectorAll(selector)
        count = all.length
        el = all[0] || null
      } catch { /* 选择器写法不对：当作没找到 */ }
      if (el) return { el, how: 'selector', count }
    }
    el = annotByText(text)
    return { el, how: el ? 'text' : '', count }
  }

  /** 元素没被能滚、能裁的容器挡住的那块（视口坐标）；全挡住了是 null：编号别飘在外面 */
  function annotVisible(el) {
    const r = el.getBoundingClientRect()
    const box = { left: r.left, top: r.top, right: r.right, bottom: r.bottom }
    let mode = getComputedStyle(el).position
    for (let p = el.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
      const o = getComputedStyle(p)
      if ((mode === 'absolute' && !holds(o, false)) || (mode === 'fixed' && !holds(o, true))) continue // 这层不是它的包含块，裁不到它
      mode = o.position
      if (o.overflowX === 'visible' && o.overflowY === 'visible') continue
      const c = p.getBoundingClientRect()
      if (o.overflowX !== 'visible') { box.left = Math.max(box.left, c.left); box.right = Math.min(box.right, c.right) }
      if (o.overflowY !== 'visible') { box.top = Math.max(box.top, c.top); box.bottom = Math.min(box.bottom, c.bottom) }
      if ((r.width > 0 && box.right <= box.left) || (r.height > 0 && box.bottom <= box.top)) return null
    }
    // 再和视口取交集（整个在视口外就按版面位置算，滚到了自然对）
    const vp = { left: Math.max(box.left, 0), top: Math.max(box.top, 0), right: Math.min(box.right, innerWidth), bottom: Math.min(box.bottom, innerHeight) }
    const seen = vp.right > vp.left && vp.bottom > vp.top ? vp : box
    return { ...seen, partial: seen.left > r.left + 1 || seen.top > r.top + 1 || seen.right < r.right - 1 || seen.bottom < r.bottom - 1 }
  }

  function placeAnnots() {
    for (const m of anMarks) {
      const vis = m.el && m.el.isConnected && shownBox(m.el) ? annotVisible(m.el) : null
      if (!vis) { m.node.style.display = 'none'; continue }
      const r = docRect(m.el)
      Object.assign(m.node.style, { display: '', left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' })
      // 编号放在露出来的那块的左上角；贴着页面边的往里挪，描框位置不变
      const b = m.el.getBoundingClientRect()
      const inset = (hid, at) => (hid > 1 ? hid + 9 * K : Math.max(0, 9 * K - at))
      const ml = inset(vis.left - b.left, r.left)
      const mt = inset(vis.top - b.top, r.top)
      m.dot.style.marginLeft = ml ? `${ml}px` : ''
      m.dot.style.marginTop = mt ? `${mt}px` : ''
    }
  }

  /** 页面内锚点元素现在在哪（iframe 视口 CSS px）：便签连线的端点用；找不到的 id 不返回 */
  function annotRects(ids) {
    const want = new Set(Array.isArray(ids) ? ids.slice(0, 200).map(String) : [])
    const out = {}
    for (const m of anMarks) {
      if (!want.has(m.a.id) || !m.el || !m.el.isConnected || !shownBox(m.el)) continue
      const r = m.el.getBoundingClientRect()
      if (r.width > 0 && r.height > 0) out[m.a.id] = { x: r.left, y: r.top, w: r.width, h: r.height }
    }
    return out
  }
  const queueAnnots = frameCap(() => { placeAnnots() })

  // 同一个元素上的几条：编号往右排开
  function spreadDots() {
    const perEl = new Map()
    for (const m of anMarks) {
      if (!m.el) continue
      const i = perEl.get(m.el) || 0
      perEl.set(m.el, i + 1)
      m.dot.style.setProperty('--i', i)
    }
  }
  const postAnnotState = () => post({ type: 'annotState', list: anMarks.map((m) => ({ id: m.a.id, how: m.how, count: m.count })) })

  /** 页面内容变了（切标签、脚本重画）：每条重新对一遍，后冒出来的补上编号、选择器换了对象跟过去、状态报回右侧栏。这一轮太费时就放慢 */
  function relocateAnnots() {
    anReT = 0
    const t0 = performance.now()
    let moved = false
    let state = false
    for (const m of anMarks) {
      const f = findAnnot(m.a)
      if (f.el !== m.el) { m.el = f.el; moved = true }
      if (f.how !== m.how || f.count !== m.count) { m.how = f.how; m.count = f.count; state = true }
    }
    if (moved) spreadDots()
    if (moved || state) placeAnnots()
    if (state) postAnnotState()
    anReGap = Math.min(3000, Math.max(250, (performance.now() - t0) * 20))
  }
  const onAnnotDom = () => { queueAnnots(); if (!anReT) anReT = setTimeout(relocateAnnots, anReGap) }

  function watchAnnots(on) {
    if (on && !anMo) {
      addEventListener('scroll', queueAnnots, true) // 捕获：里面能滚的区域也算
      addEventListener('resize', queueAnnots)
      document.addEventListener('load', onAnnotDom, true) // 图片晚到把版面推走（load 到不了 window，捕获挂在 document）
      addEventListener('change', onAnnotDom, true) // 纯 CSS 的切换（:checked 换标签内容）没有 DOM 变化
      addEventListener('input', onAnnotDom, true)
      addEventListener('transitionend', queueAnnots, true)
      addEventListener('animationend', queueAnnots, true)
      anMo = new MutationObserver(onAnnotDom)
      if (document.body) anMo.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true })
      anMo.observe(document.documentElement, { attributes: true }) // 根节点上切 class / data-view 换内容
      if (typeof ResizeObserver === 'function') {
        anRo = new ResizeObserver(queueAnnots) // 区域展开、字体换行，页面整体变高
        anRo.observe(document.documentElement)
        if (document.body) anRo.observe(document.body)
      }
    } else if (!on && anMo) {
      removeEventListener('scroll', queueAnnots, true)
      removeEventListener('resize', queueAnnots)
      document.removeEventListener('load', onAnnotDom, true)
      removeEventListener('change', onAnnotDom, true)
      removeEventListener('input', onAnnotDom, true)
      removeEventListener('transitionend', queueAnnots, true)
      removeEventListener('animationend', queueAnnots, true)
      anMo.disconnect()
      anMo = null
      if (anRo) anRo.disconnect()
      anRo = null
    }
  }

  function clearAnnots() {
    for (const m of anMarks) m.node.remove()
    anMarks = []
    clearTimeout(anReT)
    anReT = 0
    watchAnnots(false)
  }

  function setAnnotSel(id) {
    anSel = String(id || '')
    for (const m of anMarks) m.node.classList.toggle('sel', m.a.id === anSel)
  }

  const pickAnnot = (m) => { setAnnotSel(m.a.id); post({ type: 'annotPick', id: m.a.id }) }

  function showAnnots(list, sel) {
    clearAnnots()
    const items = Array.isArray(list) ? list.slice(0, 200) : []
    if (!items.length) { anSel = ''; return }
    const { root } = fxRoot()
    for (const a of items) {
      const f = findAnnot(a) // 这会儿定位不到的也留着：页面后面长出来时补上编号
      const node = document.createElement('div')
      node.className = 'an' + (a.kind === 'fix' ? ' kind-fix' : '')
      const dot = document.createElement('b')
      dot.textContent = String(a.n)
      const m = { a, el: f.el, how: f.how, count: f.count, node, dot }
      dot.addEventListener('click', (e) => { e.stopPropagation(); e.preventDefault(); pickAnnot(m) })
      node.append(dot)
      root.append(node)
      anMarks.push(m)
    }
    spreadDots()
    setAnnotSel(sel)
    placeAnnots()
    watchAnnots(true)
    postAnnotState()
    // 字体、图片晚到会把版面推走
    setTimeout(placeAnnots, 400)
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(placeAnnots).catch(() => {})
  }

  /** 右侧栏点了这张卡片：滚过去，描框，闪一下 */
  function focusAnnot(id) {
    anLast = String(id || '')
    setAnnotSel(id)
    const m = anMarks.find((x) => x.a.id === id)
    if (!m || !m.el || !m.el.isConnected) return
    const go = () => { m.node.classList.remove('fl'); void m.node.offsetWidth; m.node.classList.add('fl') }
    if (m.how === 'page') { scrollAll(scrollAreas(), false); placeAnnots(); go(); return }
    const vis = annotVisible(m.el)
    if (inView(m.el) && vis && !vis.partial) { go(); return }
    try { m.el.scrollIntoView({ behavior: 'smooth', block: 'center' }) } catch { m.el.scrollIntoView() }
    setTimeout(() => { placeAnnots(); go() }, 450)
  }

  /** 画布上每屏盖着一层挡板，点不到页面：右侧栏把点的位置告诉页面，点中编号就算点了它 */
  function hitAnnot(x, y) {
    for (const m of [...anMarks].reverse()) {
      if (m.node.style.display === 'none') continue
      const r = m.dot.getBoundingClientRect()
      if (x >= r.left - 3 && x <= r.right + 3 && y >= r.top - 3 && y <= r.bottom + 3) { pickAnnot(m); return }
    }
  }

  // ── 深色模式：页面带了深色样式（[data-theme="dark"] / .dark / prefers-color-scheme: dark）就能切 ──

  let darkOn = false
  let darkPrev = null

  function darkRules() {
    const media = []
    let attr = false
    const scan = (list) => {
      for (const r of list) {
        if (r.media && /prefers-color-scheme\s*:\s*dark/i.test(r.media.mediaText || '')) {
          for (const x of r.cssRules) media.push(x.cssText)
          continue
        }
        if (r.selectorText && /\[data-theme=["']?dark|\.dark\b|\[data-mode=["']?dark/i.test(r.selectorText)) attr = true
        if (r.cssRules && !r.media) { try { scan(r.cssRules) } catch { /* 读不了 */ } }
      }
    }
    for (const sheet of document.styleSheets) {
      try { scan(sheet.cssRules) } catch { /* 别的源 */ }
    }
    return { media, attr }
  }

  function hasDark() {
    const r = darkRules()
    return r.attr || r.media.length > 0
  }

  function setDark(on) {
    on = !!on
    if (on === darkOn) return
    darkOn = on
    const de = document.documentElement
    let tag = document.getElementById('__dsh_design_dark__')
    if (on) {
      darkPrev = { theme: de.getAttribute('data-theme'), mode: de.getAttribute('data-mode'), cls: de.classList.contains('dark') }
      de.setAttribute('data-theme', 'dark')
      de.setAttribute('data-mode', 'dark')
      de.classList.add('dark')
      if (!tag) {
        tag = document.createElement('style')
        tag.id = '__dsh_design_dark__'
        ;(document.head || de).appendChild(tag)
      }
      tag.textContent = ':root{color-scheme:dark}\n' + darkRules().media.join('\n')
    } else {
      if (darkPrev) {
        if (darkPrev.theme == null) de.removeAttribute('data-theme'); else de.setAttribute('data-theme', darkPrev.theme)
        if (darkPrev.mode == null) de.removeAttribute('data-mode'); else de.setAttribute('data-mode', darkPrev.mode)
        if (!darkPrev.cls) de.classList.remove('dark')
      }
      if (tag) tag.remove()
    }
  }

  // 调节滑块（右侧栏拖的时候）：CSS 变量写在 <html> 的行内样式上（带 !important，样式表里 !important 的默认值也压得住），
  // 属性直接改 <html> 上的；原来的行内值（连同优先级）、属性值都记着，撤掉时原样还原。不动文件
  const tweakVars = new Map() // 变量 → 原来的行内值 { v, p }（v 为空 = 原来没有）
  const tweakAttrs = new Map() // 属性 → 原来的值（null = 原来没有）
  // 字体库（#31）：面板里试字体库的字体时（还没存进设计），@font-face 从预览服务器拿，放在这个 <style> 里
  let tweakFonts = null
  function applyTweakFonts(list) {
    const ok = (Array.isArray(list) ? list : []).filter((f) => f && /^[A-Za-z0-9 ]{1,40}$/.test(f.family) && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(f.id)).slice(0, 8)
    const css = ok.map((f) => {
      const w = Array.isArray(f.weights) && f.weights.length === 2 && f.weights.every((x) => Number.isFinite(x)) ? `${f.weights[0]} ${f.weights[1]}` : '100 900'
      return `@font-face{font-family:"${f.family}";src:url("/__dsh_design__/font/${f.id}.woff2") format("woff2");font-weight:${w};font-display:swap}`
    }).join('\n')
    if (!css) { if (tweakFonts) { tweakFonts.remove(); tweakFonts = null } return }
    if (!tweakFonts) {
      tweakFonts = document.createElement('style')
      tweakFonts.setAttribute('data-dsh-design', 'fonts')
      ;(document.head || document.documentElement).appendChild(tweakFonts)
    }
    if (tweakFonts.textContent !== css) tweakFonts.textContent = css
  }

  function applyTweak(vars, attrs, fonts) {
    applyTweakFonts(fonts)
    const de = document.documentElement
    const nv = vars && typeof vars === 'object' ? vars : {}
    const na = attrs && typeof attrs === 'object' ? attrs : {}
    for (const [k, old] of [...tweakVars]) {
      if (Object.hasOwn(nv, k)) continue
      if (old.v) de.style.setProperty(k, old.v, old.p)
      else de.style.removeProperty(k)
      tweakVars.delete(k)
    }
    for (const [k, v] of Object.entries(nv)) {
      if (!/^--[\w-]{1,60}$/.test(k) || v == null || String(v).length > 200) continue
      if (!tweakVars.has(k)) tweakVars.set(k, { v: de.style.getPropertyValue(k), p: de.style.getPropertyPriority(k) })
      de.style.setProperty(k, String(v), 'important')
    }
    for (const [a, old] of [...tweakAttrs]) {
      if (Object.hasOwn(na, a)) continue
      if (old == null) de.removeAttribute(a)
      else de.setAttribute(a, old)
      tweakAttrs.delete(a)
    }
    for (const [a, v] of Object.entries(na)) {
      if (!/^data-[a-z0-9-]{1,40}$/.test(a) || v == null || String(v).length > 60) continue
      if (!tweakAttrs.has(a)) tweakAttrs.set(a, de.getAttribute(a))
      de.setAttribute(a, String(v))
    }
  }

  // 「和做出来的比」（#25）：右侧栏把设计稿和做出来的页面摆在一起看，两边滚动同步；
  // 套了外框的设计还要报 main 槽位在哪（真页面盖在槽位上），量法和 compare_design 是同一份（预览服务器发脚本时带上的）
  const slotBoxOf = typeof window.__DSH_DESIGN_SLOT__ === 'function' ? window.__DSH_DESIGN_SLOT__ : null
  const slotMainOf = typeof window.__DSH_DESIGN_MAIN__ === 'function' ? window.__DSH_DESIGN_MAIN__ : null
  let sync = null // { slot, el, quiet, raf, ro, route, timer, gesture }
  const NAV_KEY = '__ddp_nav' // 用户在页面里点过 / 按过键的时间：整页跳转后新页面也知道是用户点过去的
  /** 跟着滚的是哪块：套了外框只认槽位里面能滚的（没有就是页面本身），不然是页面主要的那块滚动区 */
  function syncArea() {
    const main = sync && sync.slot && slotMainOf ? slotMainOf() : null
    const areas = scrollAreas()
    if (main) {
      const inner = areas.filter((a) => a !== se() && main.contains(a))
      if (inner.length) return inner.sort((a, b) => (b.scrollHeight - b.clientHeight) - (a.scrollHeight - a.clientHeight))[0]
      return se() // 槽位滚不动：跟整页，不选外框的菜单
    }
    if (areas.includes(se())) return se()
    // 页面本身不滚：挑看得见的面积最大的那块（正文），不按能滚多远挑（后台页的长侧栏常比正文长）
    const big = areas.filter((a) => a.clientHeight >= innerHeight * 0.4 && !isOurs(a))
    return big.sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0] || mainArea()
  }
  const syncPos = (el) => (el === se() ? { x: scrollX, y: scrollY } : { x: el.scrollLeft, y: el.scrollTop })
  const flushSlot = frameCap(() => {
    if (!sync || !sync.slot) return
    let box = null
    try { box = slotBoxOf ? slotBoxOf() : null } catch { box = null }
    post({ type: 'slot', box })
  })
  function syncSlot() {
    if (!sync || !sync.slot) return
    flushSlot()
  }
  function onSyncScroll(e) {
    if (!sync) return
    const t = e.target === document || e.target === document.documentElement || e.target === document.body ? se() : e.target
    if (!(t instanceof Element)) return
    if (t === se()) syncSlot() // 页面整个滚了：槽位跟着挪
    if (t !== sync.el) {
      // 用户滚的是另一块大的滚动区：以后跟它（页面加载完才长出来的主滚动区、单页应用换了页）
      if (isOurs(t) || t.clientHeight < innerHeight * 0.4) return
      // 套了外框：只跟槽位里的（或整个页面）滚，左边长菜单滚了不管
      const main = sync.slot && slotMainOf ? slotMainOf() : null
      if (main && t !== se() && !main.contains(t)) return
      // 现在跟的那块还滚得动：新的得差不多大才换（长侧边栏、代码块滚了不换）
      const cur = sync.el
      const area = (el) => (el === se() ? innerWidth * innerHeight : el.clientWidth * el.clientHeight)
      if (cur && cur.isConnected && (cur.scrollHeight - cur.clientHeight >= 2 || cur.scrollWidth - cur.clientWidth >= 2) && area(t) < area(cur) * 0.5) return
      sync.el = t
    }
    if (performance.now() < sync.quiet) return // 是我们替另一边滚的，不再回传
    post({ type: 'scrolled', ...syncPos(t) })
  }
  // 页面换了路由（点了站内链接、单页应用换页）：报给右侧栏（比的不是这页了，红框、分数先收起来）
  function syncRoute() {
    if (!sync) return
    const r = location.pathname + location.search + location.hash
    if (r === sync.route) return
    const first = sync.route === null
    sync.route = r
    // 是不是用户点过去的（刚点过、按过键）：页面自己跳的（/ → /login、/ → /#/）右侧栏当成就是这页
    let user = performance.now() - sync.gesture < 3000
    if (first) { try { user = Date.now() - Number(sessionStorage.getItem(NAV_KEY) || 0) < 4000 } catch { /* 存不了就不算 */ } }
    post({ type: 'route', path: r, user })
  }
  // 脚本跳转、表单提交到站外：也不在对比框里跳
  function onSyncNavigate(e) {
    if (!sync || !e.cancelable || e.navigationType === 'traverse' || e.downloadRequest) return
    let u
    try { u = new URL(e.destination.url) } catch { return }
    if (!/^https?:$/.test(u.protocol) || u.origin === location.origin) return
    e.preventDefault()
    post({ type: 'blocked', href: u.href.slice(0, 200), why: 'sync' })
  }
  function onSyncGesture(e) {
    if (!sync) return
    sync.gesture = performance.now()
    try { sessionStorage.setItem(NAV_KEY, String(Date.now())) } catch { /* 存不了：只认这一页里的 */ }
    if (e.type !== 'click') return
    // 站外链接不在对比框里跳（外网页面盖进来、旧分数红框还挂着）：拦下，右侧栏报一声
    const a = e.target && e.target.closest ? e.target.closest('a[href], area[href]') : null
    if (!a || a.hasAttribute('download')) return
    // 没写 target 的按 <base target> 算（浏览器也这么算）
    let tg = String(a.getAttribute('target') || '').toLowerCase()
    if (!a.hasAttribute('target')) {
      const base = document.querySelector ? document.querySelector('base[target]') : null
      if (base) tg = String(base.getAttribute('target') || '').toLowerCase()
    }
    // _top / _parent 跳的是外面整个 DSH 窗口（对比框里的页面能把 DSH 换掉）：一律不让它跳出去
    const up = tg === '_top' || tg === '_parent'
    if (tg && tg !== '_self' && !up) return
    // 相对地址按 <base href> 算（浏览器也这么算：document.baseURI），不是按页面自己的地址
    const baseHref = (document && document.baseURI) || location.href
    let u
    try { u = new URL(a.getAttribute('href'), baseHref) } catch { u = null }
    if (up) {
      // javascript: 跳不了别的源的窗口，让页面自己的点击照常跑
      if (u && u.protocol === 'javascript:') return
      e.preventDefault()
      // 同一个站的：留在框里跳（等于 _self，路由照常报）；站外的、别的协议（about:blank、blob: 等）：拦下、报一声
      if (u && /^https?:$/.test(u.protocol) && u.origin === location.origin) { location.assign(u.href); return }
      e.stopImmediatePropagation()
      post({ type: 'blocked', href: u ? u.href.slice(0, 200) : String(a.getAttribute('href') || '').slice(0, 200), why: 'sync' })
      return
    }
    if (!u || !/^https?:$/.test(u.protocol) || u.origin === location.origin) return
    e.preventDefault()
    e.stopImmediatePropagation()
    post({ type: 'blocked', href: u.href.slice(0, 200), why: 'sync' })
  }
  // 表单也一样：<form target="_top|_parent">（或按钮 formtarget、继承 <base target>）提交的是外面整个 DSH 窗口，不让它跳出去
  function onSyncSubmit(e) {
    if (!sync) return
    const form = e.target
    if (!form || typeof form.getAttribute !== 'function') return
    const by = e.submitter && typeof e.submitter.getAttribute === 'function' ? e.submitter : null
    // 浏览器算目标的顺序：按钮的 formtarget → 表单的 target → <base target>
    const where = by && by.hasAttribute('formtarget') ? 'button' : form.hasAttribute('target') ? 'form' : 'base'
    let tg = where === 'button' ? by.getAttribute('formtarget') : where === 'form' ? form.getAttribute('target') : ''
    if (where === 'base') {
      const base = document.querySelector ? document.querySelector('base[target]') : null
      if (base) tg = base.getAttribute('target')
    }
    tg = String(tg || '').toLowerCase()
    if (tg !== '_top' && tg !== '_parent') return
    const method = String((by && by.hasAttribute('formmethod') ? by.getAttribute('formmethod') : form.getAttribute('method')) || '').toLowerCase()
    if (method === 'dialog') return // 只是关对话框，不跳
    const action = by && by.hasAttribute('formaction') ? by.getAttribute('formaction') : form.getAttribute('action')
    // 写了 action 的按 <base href> 算（document.baseURI）；没写的提交到页面自己的地址
    const baseHref = (document && document.baseURI) || location.href
    let u
    try { u = new URL(action || location.href, baseHref) } catch { u = null }
    // javascript: 跳不了别的源的窗口，和链接一样随它
    if (u && u.protocol === 'javascript:') return
    if (u && /^https?:$/.test(u.protocol) && u.origin === location.origin) {
      // 同一个站的：改成在框里提交（等于 _self，页面自己的提交处理照常跑、路由照常报）。浏览器在 submit 事件之后才读目标，事后改回去
      const el = where === 'button' ? by : form
      const attr = where === 'button' ? 'formtarget' : 'target'
      const had = el.hasAttribute(attr) ? el.getAttribute(attr) : null
      el.setAttribute(attr, '_self')
      setTimeout(() => {
        try { if (had === null) el.removeAttribute(attr); else el.setAttribute(attr, had) } catch { /* 页面已经换了 */ }
      }, 0)
      return
    }
    // 站外的、别的协议：拦下、报一声
    e.preventDefault()
    e.stopImmediatePropagation()
    post({ type: 'blocked', href: u ? u.href.slice(0, 200) : String(action || '').slice(0, 200), why: 'sync' })
  }
  function setSync(on, slot) {
    if (sync) {
      removeEventListener('scroll', onSyncScroll, true)
      removeEventListener('resize', syncSlot)
      removeEventListener('popstate', syncRoute)
      removeEventListener('hashchange', syncRoute)
      for (const ev of ['pointerdown', 'keydown', 'click']) removeEventListener(ev, onSyncGesture, true)
      removeEventListener('submit', onSyncSubmit, true)
      if (window.navigation && typeof navigation.removeEventListener === 'function') navigation.removeEventListener('navigate', onSyncNavigate)
      if (sync.ro) sync.ro.disconnect()
      flushSlot.cancel()
      clearInterval(sync.timer)
      sync = null
    }
    if (!on) return
    sync = { slot: !!slot, el: null, quiet: 0, raf: 0, ro: null, route: null, timer: 0, gesture: -1e9 }
    sync.el = syncArea()
    addEventListener('scroll', onSyncScroll, true)
    for (const ev of ['pointerdown', 'keydown', 'click']) addEventListener(ev, onSyncGesture, true)
    addEventListener('submit', onSyncSubmit, true)
    if (window.navigation && typeof navigation.addEventListener === 'function') navigation.addEventListener('navigate', onSyncNavigate)
    addEventListener('popstate', syncRoute)
    addEventListener('hashchange', syncRoute)
    sync.timer = setInterval(syncRoute, 500) // pushState 没有事件：隔一会儿看一眼
    syncRoute()
    if (sync.slot) {
      addEventListener('resize', syncSlot)
      const main = slotMainOf ? slotMainOf() : null
      if (main && typeof ResizeObserver === 'function') { sync.ro = new ResizeObserver(syncSlot); sync.ro.observe(main) }
      syncSlot()
    }
    post({ type: 'scrolled', ...syncPos(sync.el), first: true }) // 刚开始同步：报一下现在在哪（右侧栏决定谁跟谁）
  }
  function syncTo(x, y) {
    if (!sync) return
    // 原来那块没了、或滚不动（页面先出加载提示、主内容后长出来）：重新找能滚的那块
    const stuck = (x) => x.scrollHeight - x.clientHeight < 2 && x.scrollWidth - x.clientWidth < 2
    if (!sync.el || !sync.el.isConnected) sync.el = syncArea()
    else if (stuck(sync.el) && performance.now() - (sync.scan || 0) > 500) { sync.scan = performance.now(); sync.el = syncArea() } // 找一遍要量整页：别每次滚都找
    const el = sync.el
    sync.quiet = performance.now() + 150
    const to = { left: Math.max(0, Number(x) || 0), top: Math.max(0, Number(y) || 0), behavior: 'instant' }
    if (el === se()) scrollTo(to)
    else el.scrollTo(to)
    post({ type: 'scrolled', ...syncPos(el), set: true }) // 实际滚到哪（滚到头会停住）：只给那边记位置，不再转给另一边
  }

  addEventListener('message', (e) => {
    if (!parentWin || e.source !== parentWin || !(APP || parentOrigins.includes(e.origin))) return
    const d = e.data
    if (!d || d.dshDesign !== 1) return
    if (d.lang === 'en' || d.lang === 'zh' || d.lang === 'ru') uiLang = d.lang === 'zh' ? 'zh' : 'en'
    if (d.type === 'pick') start(d.hint !== false,d.context,d.select === true)
    else if (d.type === 'selAct') selAct(String(d.act || ''))
    else if (d.type === 'cancel') { if (!styleOn) stop(true) }
    else if (d.type === 'init') { if (d.relay) relay(); historyKeys = d.historyKeys === true; stateNav = typeof d.stateNav === 'string' ? d.stateNav : ''; boot(d.seed || null, d.hash, d.lite === true); watchDev() }
    else if (d.type === 'files') { relay(); onFiles(String(d.file || ''), Array.isArray(d.files) ? d.files : null) }
    else if (d.type === 'reveal') reveal(d)
    else if (d.type === 'zoom') setK(1 / (Number(d.z) || 1))
    else if (d.type === 'snapshot') { if (!(d.gentle && typing())) post({ type: 'snap', seed: seedNow() }) }
    else if (d.type === 'busy') { busy = !!d.on; watchHmr() }
    else if (d.type === 'unpin') unpin()
    else if (d.type === 'holdScroll') holdScroll()
    else if (d.type === 'reload') selfReload()
    else if (d.type === 'capture') onCapture(d)
    else if (d.type === 'measure') onMeasure(d)
    else if (d.type === 'check') onCheck(d)
    else if (d.type === 'checkClear') { clearMarks(); lastIssues = [] }
    else if (d.type === 'checkFocus') { holdScroll(); focusIssue(Number(d.i)) } // 用户点了别的地方要看，别再滚回去
    else if (d.type === 'annots') showAnnots(d.list, d.sel)
    else if (d.type === 'annotSel') setAnnotSel(d.id)
    else if (d.type === 'annotFocus') { holdScroll(); focusAnnot(String(d.id || '')) }
    else if (d.type === 'annotHit') hitAnnot(Number(d.x), Number(d.y))
    else if (d.type === 'annotRects') post({ type: 'annotRects', id: d.id, rects: annotRects(d.list) })
    else if (d.type === 'theme') { setDark(d.dark); postTop(); setTimeout(postTop, 400) }
    else if (d.type === 'interaction') interacting = !!d.on
    else if (d.type === 'demo') setDemoMode(!!d.on, !!d.touch)
    else if (d.type === 'edit') setTextEdit(!!d.on, d.hint !== false)
    else if (d.type === 'styleMode') setStyleMode(!!d.on)
    else if (d.type === 'readStyle' && styleOn) {
      let el
      try { el = document.querySelector(d.selector) } catch { /* selection no longer exists */ }
      const info = el && baseInfo(el)
      const loc = info?.loc
      const same = loc && loc.tag === d.loc?.tag && loc.id === d.loc.id &&
        (loc.id || (loc.n === d.loc.n && loc.total === d.loc.total && loc.cls.join(' ') === (d.loc.cls || []).join(' ')))
      post({ type: 'styleRefreshed', request: d.request, payload: same ? info : null })
    }
    else if (d.type === 'styleSel') onStyleSel(d.selector)
    else if (d.type === 'style') { styleApply(d.css, typeof d.share === 'string' ? d.share : ''); queueTop() }
    else if (d.type === 'tweak') { applyTweak(d.vars, d.attrs, d.fonts); queueTop() }
    else if (d.type === 'sync') setSync(!!d.on, !!d.slot)
    else if (d.type === 'scrollTo') syncTo(d.x, d.y)
  })

  // 无头浏览器（check_design / look_design 在电脑上另开的，见 browser.js）直接调这几个：
  // 量一遍、切深色、滚到底 / 滚到第几屏、取页面信息。都只读或只动这个页面自己
  function mainArea() {
    const areas = scrollAreas()
    if (areas.includes(se())) return se()
    return areas.sort((a, b) => (b.scrollHeight - b.clientHeight) - (a.scrollHeight - a.clientHeight))[0] || se()
  }
  try {
    Object.defineProperty(window, '__dshDesign', {
      value: Object.freeze({
        check: async (kind) => {
          await settle()
          const r = runCheck(String(kind || 'web'))
          return { issues: r.issues.map(({ el, ...rest }) => rest), metrics: r.metrics }
        },
        dark: (on, force) => { const has = hasDark(); if (has || force || !on) setDark(!!on); return has }, // force：没写深色也切（存外框时量 color-scheme:dark 下的样子）
        /** 存外框用：外框的 id、指纹、槽位、几处样式（现在的深浅色下） */
        frameInfo: (paths) => frameInfo(paths),
        framePaths: () => framePaths(),
        capsule: (how) => showCapsule(how),
        winctl: (how) => showWinCtl(how),
        /** 调节滑块的值套到页面上（和右侧栏拖的时候一样） */
        tweak: (vars, attrs) => { applyTweak(vars, attrs); return true },
        /** 页面上的设计变量（和发给右侧栏的一样：每个变量记生效那条声明的出处） */
        tokens: () => tokensOf(),
        settle: () => settle().then(() => true),
        /** 业务标注定位得到吗（只找，不画）：[{ id, how, count }] */
        annots: async (list) => {
          await settle()
          return (Array.isArray(list) ? list.slice(0, 200) : []).map((a) => { const f = findAnnot(a); return { id: a.id, how: f.how, count: f.count } })
        },
        /** 页面上现在画着哪几条业务标注的编号（id） */
        annotMarks: () => anMarks.filter((m) => m.node.isConnected && m.node.style.display !== 'none').map((m) => m.a.id),
        /** 最后被右侧栏定位的是哪条 */
        annotLast: () => anLast,
        /** 跳到别的屏的地方（路径和按钮上的字），量完查一下目标在不在 */
        links: () => linksOf().map(({ path, text }) => ({ path, text })),
        info: () => {
          const meta = document.querySelector('meta[name="dsh-design"]')
          return { title: document.title, meta: meta ? String(meta.getAttribute('content') || '').slice(0, 80) : '', page: Math.max(se().scrollHeight, innerHeight), w: innerWidth, h: innerHeight, topDark: topDark(), natural: naturalSize(), href: here(), gate: atGate() }
        },
        /**
         * 先点开再截 / 再量（弹窗、下拉、标签页）：按钮上的字或选择器 → 看得见的头一个，回它的中心点，真点由无头浏览器来。
         * live：连着真接口的项目，看着会改数据的（删除、提交、支付…）不点
         */
        press: (q, live) => {
          holdWindows()
          // 组件库会在两个字的按钮中间塞空格（「删 除」），前面还常有小图标字符
          const tidy = (x) => String(x || '').replace(/\s+/g, ' ').replace(/^[^\p{L}\p{N}]+/u, '').replace(/([\u4e00-\u9fff]) (?=[\u4e00-\u9fff])/g, '$1').trim()
          const want = String(q || '').replace(/\s+/g, ' ').trim()
          const seen = (el) => { const r = el.getBoundingClientRect(); return !isOurs(el) && r.width > 0 && r.height > 0 && !hiddenChain(el) }
          const say = (el) => String(el.innerText || (el.tagName === 'INPUT' && /^(button|submit|reset)$/i.test(el.type) ? el.value : '') || el.getAttribute('aria-label') || el.title || '').replace(/\s+/g, ' ').trim()
          const all = [...document.querySelectorAll(CLICKABLE)].filter(seen)
          let el = all.find((e) => say(e) === want) || (tidy(want) && all.find((e) => tidy(say(e)) === tidy(want)))
          if (!el) try { el = [...document.querySelectorAll(want)].find(seen) } catch { /* 不是选择器 */ }
          if (!el) el = all.find((e) => say(e).includes(want) && say(e).length <= want.length + 12) || [...document.body.querySelectorAll('*')].find((e) => ownText(e).replace(/\s+/g, ' ').trim() === want && seen(e)) // 没用按钮标签、点击绑在 div 上的
          if (!el) return { miss: [...new Set(all.map(say).filter((x) => x && x.length <= 20))].slice(0, 12) }
          const own = el.closest(CLICKABLE) || el
          const RISK = /^(?:批量|立即|马上|直接|去|一键|永久|彻底|全部|强制|确认|确定)*(?:删除|移除|清空|清除|注销|退出|登出|提交|确定|确认|保存|发布|上架|下架|支付|付款|购买|下单|结算|发送|审批|审核|通过|驳回|拒绝|同意|启用|停用|禁用|重置密码|撤销|作废|退款|转账|提现|归档|部署|重启)(?!管理|记录|列表|设置|方式|历史|中心|日志|统计|详情|模板|配置|报表|明细|状态|规则|流程|说明)|^(?:(?:bulk|batch|permanently|force) )*(?:delete|remove|clear|log ?out|sign ?out|submit|confirm|ok|yes|save|publish|unpublish|pay|buy|check ?out|place order|send|approve|reject|disable|enable|revoke|refund|archive|deploy|restart|reset password)\b(?! (?:history|settings|logs?|list|records?|management|templates?|methods?)\b)/i
          const risky = (x) => [x, ...x.querySelectorAll('[class]')].some((e) => /(?:^|[-_ ])(?:delete|remove|trash)(?:[-_ ]|$)/i.test(String(e.getAttribute('class') || '')))
            || [say(x), x.getAttribute('aria-label'), x.title].some((t) => RISK.test(tidy(t)))
          if (live && risky(own)) return { risky: say(own) || want }
          if (own.matches(':disabled,[aria-disabled="true"]')) return { off: say(own) || want }
          el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' })
          const r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2
          const hit = document.elementFromPoint(x, y)
          const under = hit && hit.closest(CLICKABLE) // 给的是一整块：真点下去点到的是里面的哪个按钮
          if (live && under && under !== own && el.contains(under) && risky(under)) return { risky: say(under) || want }
          if (hit && (el.contains(hit) || hit.contains(el))) return { x, y }
          own.click() // 被别的东西盖着：直接触发
          return { done: true }
        },
        /** 点了以后想开的新窗口（没真开） */
        opened: () => opened.slice(0, 3),
        /** 点完等弹窗滑出来（一直转的动画不等） */
        still: () => new Promise((r) => { setTimeout(r, 1500); setTimeout(() => Promise.all(document.getAnimations().filter((a) => a.effect && a.effect.getComputedTiming().endTime !== Infinity).map((a) => a.finished.catch(() => 0))).then(r), 120) }).then(() => settle()).then(() => true),
        /** 'end'：所有能滚的地方都滚到底；数字 i：主要的那块滚到第 i 屏（相邻两屏留出顶栏、底栏的高度，栏后面的内容下一屏能看到） */
        // 滚完等页面跟上再截图
        scroll: (where) => {
          const after = afterScroll
          if (where === 'end') { scrollAll(scrollAreas(), true); return after({ i: 0, of: 1 }) }
          const el = mainArea()
          const view = el === se() ? innerHeight : el.clientHeight
          const bars = [...barsAt('top'), ...barsAt('bottom')].reduce((m, b) => m + b.r.height, 0)
          const step = Math.max(Math.round(view * 0.5), Math.round(view - bars - 16))
          const max = Math.max(0, el.scrollHeight - view)
          const of = 1 + Math.ceil(max / step)
          const y = Math.min(max, Math.max(0, Number(where) || 0) * step)
          if (el === se()) scrollTo({ left: 0, top: y, behavior: 'instant' })
          else el.scrollTo({ left: 0, top: y, behavior: 'instant' })
          return after({ i: Number(where) || 0, of, y })
        },
        /** 一个元素的样式信息（和调样式选中它时报给右侧栏的一样：现在的值、用了哪些设计变量、各由哪条规则决定） */
        style: (sel) => {
          let el = null
          try { el = document.querySelector(sel) } catch { el = null }
          return el ? styleInfo(el) : null
        },
        /** 一个元素的某一项样式由哪条规则决定（体检找文件和行号用）：{ sel, href, n, maybe? } / { inline: true } / null */
        ruleOf: (sel, prop) => {
          let el = null
          try { el = document.querySelector(sel) } catch { el = null }
          return el ? rulesOf(el, [String(prop)])[String(prop)] || null : null
        },
        /** 体检的问题附图：{ sel, other?, edge?, hscroll?, also? } → 摆好、画红框，给裁剪范围 { x, y, w, h, inside }（整页坐标） */
        crop: (o) => cropAt(o || {}),
        /** 一个元素的位置（先滚到能看见；按整页坐标给，截图裁剪就是按整页坐标裁的） */
        rect: (sel) => {
          let el = null
          try { el = document.querySelector(sel) } catch { el = null }
          if (!el) return null
          try { el.scrollIntoView({ block: 'center', behavior: 'instant' }) } catch { el.scrollIntoView() }
          const r = el.getBoundingClientRect()
          // 视口的范围也给：裁剪别伸出视口（外面截出来是空白）
          return { x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height, vx: scrollX, vy: scrollY, vw: innerWidth, vh: innerHeight }
        },
      }),
    })
  } catch { /* 页面自己占了这个名字 */ }

  /**
   * 替模型点东西之前：页面要开的新窗口都接下来，只记地址、不真开。新窗口是另一页，管不着它发什么请求。
   * 只在无头浏览器里用，用完这页就关了，不用还原
   */
  const opened = []
  let holding = false
  function holdWindows() {
    if (holding) return
    holding = true
    const put = (u, how) => {
      let at = ''
      try { const x = new URL(String(u || ''), document.baseURI); at = /^https?:$/.test(x.protocol) ? x.pathname + x.search + x.hash : '' } catch { /* 空白窗口 */ }
      if (at && !opened.includes(at)) opened.push((how && !/^get$/i.test(how) ? how.toUpperCase() + ' ' : '') + at)
    }
    const away = (name) => { // 这个 target 会不会开出新窗口
      const t = String(name || (document.querySelector('base[target]') || { target: '' }).target || '').toLowerCase()
      return !!t && !/^_(?:self|top|parent)$/.test(t) && ![...document.querySelectorAll('iframe[name],frame[name]')].some((f) => f.name.toLowerCase() === t)
    }
    const link = (el) => el && el.closest && el.closest('a[href],area[href]')
    const linkAway = (a) => !!a && !a.hasAttribute('download') && away(a.getAttribute('target'))
    const open0 = window.open
    window.open = function (u, name, ...rest) {
      if (name && !away(name)) return open0.call(window, u, name, ...rest)
      put(u)
      const go = { assign: (x) => put(x), replace: (x) => put(x), reload() {}, get href() { return 'about:blank' }, set href(x) { put(x) } }
      const w = { closed: false, opener: null, close() {}, focus() {}, blur() {}, print() {}, postMessage() {}, addEventListener() {}, removeEventListener() {}, document: { open() {}, close() {}, write() {}, writeln() {}, body: document.createElement('body'), head: document.createElement('head') } }
      return Object.defineProperty(w, 'location', { get: () => go, set: (x) => put(x) })
    }
    addEventListener('click', (e) => { const a = link((e.composedPath && e.composedPath()[0]) || e.target); if (linkAway(a)) { put(a.href); e.preventDefault() } }, true)
    addEventListener('submit', (e) => {
      const f = e.target, by = e.submitter
      if (!away((by && by.getAttribute('formtarget')) || f.getAttribute('target'))) return
      put((by && by.getAttribute('formaction')) || f.getAttribute('action') || location.href, (by && by.getAttribute('formmethod')) || f.getAttribute('method'))
      e.preventDefault()
    }, true)
    // 没放进页面的链接（临时造一个再点）、脚本直接提交的表单：不经过上面两个
    const click0 = HTMLElement.prototype.click, send0 = EventTarget.prototype.dispatchEvent, submit0 = HTMLFormElement.prototype.submit
    HTMLElement.prototype.click = function () { if (!this.isConnected && linkAway(link(this))) return put(this.href); return click0.call(this) }
    EventTarget.prototype.dispatchEvent = function (e) { if (e && e.type === 'click' && this instanceof HTMLElement && !this.isConnected && linkAway(link(this))) { put(this.href); return true } return send0.call(this, e) }
    HTMLFormElement.prototype.submit = function () { if (away(this.getAttribute('target'))) return put(this.getAttribute('action') || location.href, this.getAttribute('method')); return submit0.call(this) }
  }

  /** 用户填过、还没交出去的格子（收工时要重新载这一页：别把填了一半的冲掉） */
  const filled = new Set()
  const asWas = new WeakMap() // 动它之前是什么。不比 defaultValue：React 会把它跟着改
  const valueNow = (el) => (el.isContentEditable ? el.textContent : /^(?:checkbox|radio)$/.test(el.type) ? String(el.checked) : String(el.value || '')).trim()
  const FIND = /^[^\p{L}]*(?:搜\s*索|查\s*询|筛\s*选|search|filter|query)/iu
  const btnText = (b) => String(b.innerText || b.value || b.getAttribute('aria-label') || '')
  const used = (box) => { for (const el of filled) if (box === el || box.contains(el)) filled.delete(el) } // 这一块里的已经用上了
  if (cfg.dev && !window.__dshHeadless) {
    const from = (e) => (e.composedPath && e.composedPath()[0]) || e.target
    const isPick = (el) => el.tagName === 'SELECT' || /^(?:checkbox|radio)$/.test(el.type)
    for (const t of ['focusin', 'beforeinput']) addEventListener(t, (e) => { const el = from(e); if (el && el.nodeType === 1 && !asWas.has(el)) asWas.set(el, valueNow(el)) }, true)
    addEventListener('input', (e) => {
      const el = e.isTrusted && from(e)
      if (!el || el.nodeType !== 1) return
      if (!asWas.has(el)) asWas.set(el, isPick(el) ? null : '') // 一打开光标就在里面：没赶上看原来是什么，当它是空的。得在这儿记下，不然下次点进来会把打了一半的当成原来的
      filled.add(el)
    }, true)
    // 交了：真提交走的算；脚本接过去的（return false、preventDefault）多半是校验没过或者还在存，只有搜索表单算用上了
    addEventListener('submit', (e) => {
      const f = e.target
      setTimeout(() => { if (!e.defaultPrevented || f.getAttribute('role') === 'search' || [...f.querySelectorAll('button,input[type="submit"],input[type="button"]')].some((b) => FIND.test(btnText(b)))) used(f) })
    }, true)
    addEventListener('keydown', (e) => { const el = from(e); if (e.isTrusted && e.key === 'Enter' && !e.isComposing && el && el.tagName === 'INPUT' && !el.form) used(el) }, true) // 搜索框按了回车
    addEventListener('click', (e) => {
      const b = e.isTrusted && e.target.closest && e.target.closest('button,[role="button"],input[type="submit"],input[type="button"]')
      if (!b || !FIND.test(btnText(b))) return
      let box = b.closest('form') || b // 没用表单标签的：往外找到头一块有填过的格子的
      while (box !== document.body && box.parentElement && ![...filled].some((el) => box.contains(el))) box = box.parentElement
      if (box !== document.body) used(box)
    }, true)
  }
  /** 用户正在这一页里填东西，或者填了一半还没交。勾选、下拉单独一两个的不算（多半是列表上的筛选，一选就用上了） */
  function typing() {
    let picks = 0
    for (const el of filled) {
      if (!el.isConnected) { filled.delete(el); continue }
      const r = el.getBoundingClientRect()
      if (!r.width || !r.height) continue
      if (asWas.get(el) === valueNow(el)) continue // 又改回去了
      if (el.tagName === 'SELECT' || /^(?:checkbox|radio)$/.test(el.type)) picks++
      else return true
    }
    if (picks > 2) return true
    let a = document.activeElement
    while (a && a.shadowRoot && a.shadowRoot.activeElement) a = a.shadowRoot.activeElement
    return document.hasFocus() && !!a && (a.isContentEditable || a.matches('textarea,select,input:not([type="button"]):not([type="submit"]):not([type="reset"]):not([type="checkbox"]):not([type="radio"])'))
  }

  /** 现在看到的是登录框：有露着的密码框，页面上又没多少别的字（后台里「改密码」那种页面不算） */
  function atGate() {
    // 藏着的弹窗里的不算；两三个密码框是注册、改密码；旁边有一排菜单的是登录后的页面（比如「安全设置」）
    const seen = (el) => { const r = el.getBoundingClientRect(); return r.width > 20 && r.height > 8 && (typeof el.checkVisibility !== 'function' || el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) }
    if ([...document.querySelectorAll('input[type=password]')].filter(seen).length !== 1) return false
    const menu = [...document.querySelectorAll('aside,[role="menu"],[class*="sidebar" i],[class*="side-bar" i],[class*="sider" i],[class*="el-menu" i],[class*="ant-menu" i]')].some((el) => el.querySelectorAll('a[href],li,[role="menuitem"]').length >= 3 && seen(el))
    return !menu && String((document.body && document.body.innerText) || '').replace(/\s+/g, '').length < 600
  }

  // ── 开发服务器的页面：在右侧栏里登录过，检查 / 截图用的无头浏览器跟着用（见 lib/dev-login.js）──
  // Cookie 由浏览器带在请求头里，这里只交名字（分得出哪些是 HttpOnly）和两份存储。只交给自己这个预览地址，只放内存
  const fetch0 = typeof window.fetch === 'function' ? window.fetch.bind(window) : null // 页面自己包过的不用
  function watchLogin() {
    if (!cfg.dev || !parentWin || !fetch0 || window.__dshHeadless) return
    const VALUE = 16 * 1024 // 登录凭据都很短；大块的是缓存，不要
    const TOTAL = 200 * 1024
    const dump = (name) => {
      const out = []
      try {
        const s = window[name]
        for (let i = 0, n = 0; i < s.length && out.length < 400; i++) {
          const k = s.key(i), v = s.getItem(k)
          if (/^__d(?:sh|dp)/.test(k) || v === null || v.length > VALUE) continue
          if ((n += k.length + v.length) > TOTAL) break
          out.push([k, v])
        }
      } catch { /* 不让存 */ }
      return out
    }
    let last = '', sent = 0, gate = null, busyNow = false, aged = false, past = 0
    const tick = async () => {
      if (busyNow || document.visibilityState === 'hidden') return
      let ck = ''
      try { ck = document.cookie } catch { /* 不让看 */ }
      const g = atGate()
      const body = JSON.stringify({ names: ck.split(';').map((x) => x.split('=')[0].trim()).filter(Boolean), local: dump('localStorage'), session: dump('sessionStorage'), era: cfg.era })
      const sig = ck + body + location.pathname + location.hash + g // 换页、登录框没了也交一次：HttpOnly 的登录 Cookie 页面看不到，登录完总会换页
      if (sig !== last || Date.now() - sent > 20000) { // 隔一会儿再交一次：开发服务器重启过，那边已经清掉了
        busyNow = true
        try {
          const r = await fetch0(location.origin + '/__dsh_design__/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body })
          if (r.ok || r.status === 409) { last = sig; sent = Date.now(); aged = r.status === 409 }
        } catch { /* 预览关了、正在换页：下一轮再说 */ } finally { busyNow = false }
      }
      if (aged && !typing()) post({ type: 'oldPage', era: cfg.era }) // 这一页是换项目以前载的，交的不算数：等手上填完了就重新载
      if (g || g !== gate) post({ type: 'gate', on: g }) // 停在登录页：右侧栏给「去登录」，单看时直接能点
      // 刚登录进去：画布上别的屏还停在登录页，告诉右侧栏把它们重新载一遍
      if (gate === true && !g) post({ type: 'loggedIn' })
      gate = g
      // 登录完整页跳走的（后端渲染的项目）：这是新的一页，不知道上一页是登录页。站稳了说一声「这页不是登录页」，由右侧栏对上一页。
      // 连着两回都不是才算（登录框是脚本画的，刚打开那一下还没出来）；多说两遍，免得正赶上换页没听见
      past = g || document.readyState !== 'complete' ? 0 : past > 4 || (document.body && document.body.innerText.trim()) ? past + 1 : 0
      if (past > 1 && past < 5) post({ type: 'inside' })
    }
    tick()
    setInterval(tick, 1500)
  }

  /** 右侧栏打过招呼（外层是它、不是别的网站）才开始 */
  let watchingDev = false
  function watchDev() {
    if (watchingDev) return
    watchingDev = true
    watchLogin()
    watchRoute()
  }

  /** 开发服务器的页面：单页应用换路由不重载，隔一会儿看一眼换到哪了，报给右侧栏 */
  function watchRoute() {
    if (!cfg.dev || !parentWin || window.__dshHeadless) return
    let last = location.pathname + location.search + location.hash
    const look = () => {
      const r = location.pathname + location.search + location.hash
      if (r !== last) { last = r; post({ type: 'at', path: r }) }
    }
    addEventListener('popstate', look)
    addEventListener('hashchange', look)
    try { globalThis.navigation.addEventListener('currententrychange', look) } catch { /* 老浏览器没有：靠下面隔一会儿看一眼 */ }
    setInterval(look, 500)
    // 没有热更新的（后端渲染的页面、静态服务器）：源码改了页面自己不会变，告诉右侧栏模型收工时帮它重载
    setTimeout(() => { if (!hotPage()) post({ type: 'cold' }) }, 2500)
  }
  function hotPage() {
    if (document.querySelector('script[src*="/@vite/"],script[src*="livereload"],script[src*="browser-sync"],script[src*="/_next/"],script[src*="/_nuxt/"],script[src*="hot-update"],script[src*="webpack-dev-server"]')) return true
    try { return Object.getOwnPropertyNames(window).some((k) => /^webpackHotUpdate|^(?:__BROWSER_SYNC__|LiveReload|__NEXT_DATA__|__NUXT__|__vite_plugin_react_preamble_installed__|\$RefreshReg\$)$/.test(k)) } catch { return true }
  }

  function selfReload() {
    try { sessionStorage.setItem(SEED_KEY, JSON.stringify({ ...seedNow(), at: Date.now() })) } catch { /* 隐私模式 / 太大 */ }
    location.reload()
  }

  function onLoad() {
    if (parentWin) {
      post({ type: 'hello', href: here() })
      setTimeout(() => boot(null), 1500) // 右侧栏没回话（老版本 / 不在 DSH 里）也照常就绪
      return
    }
    let seed = null
    try {
      seed = JSON.parse(sessionStorage.getItem(SEED_KEY) || 'null')
      sessionStorage.removeItem(SEED_KEY)
      if (seed && Date.now() - seed.at > 15000) seed = null
    } catch { seed = null }
    boot(seed)
  }

  if (document.readyState === 'complete') onLoad()
  else addEventListener('load', onLoad, { once: true })

  // 页面自己整页刷新（开发服务器的 full reload、点了页面里的链接）：把当前的指纹交给右侧栏，下一帧拿来比
  addEventListener('pagehide', () => {
    if (parentWin && shown && busy) post({ type: 'bye', seed: seedNow() })
  })

  /** 这一页在目录里的相对路径（/ 结尾的当 index.html） */
  function selfRel() {
    let p = ''
    const pn = hereUrl().pathname
    try { p = decodeURIComponent(pn) } catch { p = pn }
    p = p.replace(/^\/+/, '')
    if (!p || p.endsWith('/')) p += 'index.html'
    return p
  }

  /** 改的全是别的 HTML 页面（画布里另一屏）→ 跟这一页没关系，不用刷新。这页用到的组件文件（#30，components/x.html）改了不算别的 */
  function othersOnly(files) {
    if (!Array.isArray(files) || !files.length) return false
    const me = selfRel()
    const deps = compDeps()
    // 页面里有没展开的 <c-…>（还没有 components/ 时原样放着）：组件文件建出来了也要刷新
    let raw = null
    const rawC = () => (raw === null ? (raw = [...document.querySelectorAll('*')].some((el) => el.localName.startsWith('c-') && !customElements.get(el.localName))) : raw)
    return files.every((f) => { const r = String(f).replace(/\\/g, '/'); return /\.html?$/i.test(r) && r !== me && !deps.has(r) && !(r.startsWith('components/') && rawC()) })
  }

  /** 这页用到的组件文件（服务端展开时写在 <meta name="dsh-comp-deps">；含还没建的，建了也要刷新） */
  function compDeps() {
    const m = document.querySelector('meta[name="dsh-comp-deps"]')
    return new Set(String((m && m.getAttribute('content')) || '').split(',').filter(Boolean))
  }
  /** 这页用没用组件（#30）：用了的改字、调样式交给模型 */
  const usesComps = () => !!document.querySelector('meta[name="dsh-comp-deps"]')

  /** 目录里有文件改了（file 是最后一个，files 是这一批全部；空的 = 不知道改了啥） */
  function onFiles(file, files) {
    if (!shown) return
    if (othersOnly(files)) return
    if (parentWin) post({ type: 'changed', file, seed: seedNow() })
    else selfReload()
  }

  // 改动通知：在右侧栏里由右侧栏转告（init 里说 relay，之后发 files）。每屏各开一条 SSE 的话，
  // 画布上到 6 屏就占满浏览器对同一地址的 6 条连接，之后刷新要载的页面、样式表全排着队，预览从此不再变。
  // 不在右侧栏里（手机上看、单独打开），或右侧栏是老版本不转告（等 3 秒没说），才自己开 SSE。
  // 旧版本（/__dsh_design__/v/…）只读，不跟着目录改动刷新
  const LIVE = !!cfg.live && !!window.EventSource && !location.pathname.startsWith('/__dsh_design__/v/')
  let es = null
  let relayed = false
  const openEvents = () => {
    if (es || relayed || !LIVE) return
    es = new EventSource('/__dsh_design__/events')
    es.addEventListener('change', (e) => {
      let d = {}
      try { d = JSON.parse(e.data) || {} } catch { /* 没带文件名 */ }
      onFiles(d.file || '', d.files || null)
    })
  }
  function relay() {
    relayed = true
    if (es) { es.close(); es = null }
  }
  if (!parentWin) openEvents()
  else setTimeout(openEvents, 3000)
})()
