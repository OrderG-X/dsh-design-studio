/**
 * 独立版的浏览器外壳：在 Codex、T3 Code、IDE 的内置浏览器或普通浏览器里跑设计台，不需要 DSH。
 *
 *   1. 用地址里的一次性票据换令牌，马上清掉地址栏；刷新页面时用 sessionStorage 里的令牌续上
 *   2. 给同源的设计台接口自动带上令牌（只进请求头，不进地址、不用 Cookie、不给别的源）
 *   3. 装出 client.js 需要的最小宿主（__ModuleLoader__、locale、slots …），拿到它注册的 PreviewTab 挂上
 *   4. 把 Outbox 投递、能力表、复制这些独立版才有的东西，用 standaloneHost 这个 prop 交给它
 *
 * 页面是严格 CSP：不写内联脚本和样式属性，样式都在 host.css。
 */
(() => {
  'use strict'

  const { React, ReactDOM } = window
  const h = React.createElement
  const API_ROOTS = ['/dsh-design-studio/api/', '/standalone/api/']
  const CURRENT = 'ds-standalone-session' // 这个标签页开着哪个会话（地址栏清掉以后，刷新靠它找回来）
  const PREFS = { lang: 'ds-standalone-lang', theme: 'ds-standalone-theme' }
  // policy.js 没放行、也没单独起能力名的几块。服务端哪天给了同名能力，以服务端为准
  const SHELL_CAPABILITIES = { pack: false, impl: false, favorites: false, motion: false, worksRelocate: false }

  const TEXT = {
    zh: {
      auto: '自动', langLabel: '语言', themeAuto: '跟随系统', themeLight: '浅色', themeDark: '深色', themeLabel: '外观：{v}',
      expiredT: '会话票据已失效', expiredD: '请让 Agent 重新打开画布，或者在终端运行：',
      expiredBar: '会话票据已失效，没发出去的内容还在。请让 Agent 重新打开画布，或者运行 design-studio ui。',
      offlineT: '连不上 Design Studio', offlineD: '后台可能已经退出。让 Agent 重新打开画布，或者在终端运行：',
      brokenT: '画布没能打开', retry: '重试', reload: '重新载入',
      offline: '连不上后台', expired: '会话票据已失效', full: '队列满了，先让 Agent 处理几条',
      switchExpired: '新链接票据已失效或无效，已保留当前画布和草稿。',
      switchOffline: '连不上后台，无法切换新链接，已保留当前画布和草稿。',
      dismiss: '知道了',
    },
    en: {
      auto: 'Auto', langLabel: 'Language', themeAuto: 'System', themeLight: 'Light', themeDark: 'Dark', themeLabel: 'Appearance: {v}',
      expiredT: 'This session link has expired', expiredD: 'Ask your agent to open the canvas again, or run this in a terminal:',
      expiredBar: 'This session has expired. Unsent content is still here. Ask your agent to open the canvas again, or run design-studio ui.',
      offlineT: 'Cannot reach Design Studio', offlineD: 'The background service may have stopped. Ask your agent to open the canvas again, or run this in a terminal:',
      brokenT: 'The canvas could not open', retry: 'Try again', reload: 'Reload',
      offline: 'cannot reach the service', expired: 'the session has expired', full: 'the queue is full, let your agent handle some items first',
      switchExpired: 'The new session link is invalid or expired. Your current canvas and draft were kept.',
      switchOffline: 'Cannot reach Design Studio to switch sessions. Your current canvas and draft were kept.',
      dismiss: 'Dismiss',
    },
    ru: {
      auto: 'Авто', langLabel: 'Язык', themeAuto: 'Как в системе', themeLight: 'Светлая', themeDark: 'Тёмная', themeLabel: 'Тема: {v}',
      expiredT: 'Ссылка на сессию устарела', expiredD: 'Попросите агента снова открыть холст или выполните в терминале:',
      expiredBar: 'Сессия устарела. Неотправленное сохранено. Попросите агента снова открыть холст или выполните design-studio ui.',
      offlineT: 'Нет связи с Design Studio', offlineD: 'Возможно, служба остановлена. Попросите агента снова открыть холст или выполните в терминале:',
      brokenT: 'Не удалось открыть холст', retry: 'Повторить', reload: 'Перезагрузить',
      offline: 'нет связи со службой', expired: 'сессия устарела', full: 'очередь заполнена, пусть агент сначала обработает часть',
      switchExpired: 'Новая ссылка недействительна или устарела. Текущий холст и черновик сохранены.',
      switchOffline: 'Нет связи с Design Studio для переключения. Текущий холст и черновик сохранены.',
      dismiss: 'Закрыть',
    },
  }

  // 服务端把 nonce 换进这个占位标签，或者另外插一个：没换掉的占位不能让 client.js 当真
  for (const meta of document.querySelectorAll('meta[name="ds-nonce"]')) if (/^__.*__$/.test(meta.content)) meta.remove()

  // ── 小工具 ────────────────────────────────────────────────────────────────

  function store(initial) {
    let value = initial
    const subs = new Set()
    return {
      get: () => value,
      set(patch) {
        if (Object.keys(patch).every(key => Object.is(value[key], patch[key]))) return
        value = { ...value, ...patch }
        for (const fn of [...subs]) fn()
      },
      subscribe(fn) { subs.add(fn); return () => subs.delete(fn) },
    }
  }
  const useStore = s => React.useSyncExternalStore(s.subscribe, s.get)

  // 浏览器禁了存储也能用，只是记不住
  function storage(name) {
    const memory = new Map()
    return {
      get(key) { try { return window[name].getItem(key) } catch { return memory.get(key) ?? null } },
      set(key, value) { memory.set(key, value); try { window[name].setItem(key, value) } catch { /* 只留在内存里 */ } },
      remove(key) { memory.delete(key); try { window[name].removeItem(key) } catch { /* 同上 */ } },
    }
  }
  const tab = storage('sessionStorage')
  const prefs = storage('localStorage')

  const systemLang = () => {
    const tag = String(navigator.language || '').toLowerCase()
    return tag.startsWith('zh') ? 'zh' : tag.startsWith('ru') ? 'ru' : 'en'
  }
  const pick = (value, list) => (list.includes(value) ? value : 'auto')

  const ui = store({
    phase: 'boot', // boot | gate | ready
    reason: '', // gate 的原因：expired | offline | broken
    detail: '',
    expired: false,
    notice: '', // 切换新链接失败等非阻塞提示的文案 key
    langPref: pick(prefs.get(PREFS.lang), Object.keys(TEXT)),
    themePref: pick(prefs.get(PREFS.theme), ['light', 'dark']),
    tab: null, // { Component, props }
    workspaceRoot: '',
  })
  const langOf = () => (ui.get().langPref === 'auto' ? systemLang() : ui.get().langPref)
  const say = (key, vars = {}) => TEXT[langOf()][key].replace(/\{(\w+)\}/g, (_, name) => vars[name] ?? '')

  // ── 深浅色、语言 ──────────────────────────────────────────────────────────

  const darkMedia = window.matchMedia('(prefers-color-scheme: dark)')
  function applyLook() {
    const { themePref } = ui.get()
    const dark = themePref === 'auto' ? darkMedia.matches : themePref === 'dark'
    document.documentElement.dataset.dsTheme = dark ? 'dark' : 'light'
    document.documentElement.lang = { zh: 'zh-CN', en: 'en', ru: 'ru' }[langOf()]
    document.body.toggleAttribute('data-ds-dark-theme', dark) // client.js 的深色样式认这个属性
  }
  function setPref(kind, value) {
    if (value === 'auto') prefs.remove(PREFS[kind])
    else prefs.set(PREFS[kind], value)
    ui.set({ [kind + 'Pref']: value })
    applyLook()
  }
  darkMedia.addEventListener('change', applyLook)
  applyLook()

  // ── 令牌：只在这个闭包里，不挂到 window，也不进 standaloneHost ─────────────

  let auth = null // { token, sessionId, workspaceRoot }
  const nativeFetch = window.fetch.bind(window)

  /** 要带令牌的设计台接口（同源 + 固定前缀；先规范化再比，../ 绕不出去）。自带短票的地址不算：两样一起给会被拒 */
  function privateUrl(value) {
    try {
      const url = new URL(value, document.baseURI)
      return url.origin === location.origin && API_ROOTS.some(root => url.pathname.startsWith(root)) && !url.searchParams.has('_grant') ? url : null
    } catch { return null }
  }

  function authorizedFetch(input, init) {
    const request = input instanceof Request ? input : null
    if (!auth || !privateUrl(request ? request.url : input)) return nativeFetch(input, init)
    const used = auth.token
    const headers = new Headers(init?.headers || request?.headers)
    headers.set('Authorization', 'Bearer ' + used)
    // 不带 Cookie；接口不该跳转，真跳了就报错，别让令牌跟过去
    return nativeFetch(input, { ...init, headers, credentials: 'omit', redirect: 'error' }).then(response => {
      if (used === auth?.token) {
        if (response.status === 401) ui.set({ expired: true })
        else if (response.ok) ui.set({ expired: false })
      }
      return response
    })
  }

  /** 换票、续活时用：连不上给 status 0，不抛错 */
  async function call(url, { body, token } = {}) {
    try {
      const response = await nativeFetch(url, {
        method: body ? 'POST' : 'GET', credentials: 'omit', redirect: 'error', cache: 'no-store',
        headers: { ...(body && { 'Content-Type': 'application/json' }), ...(token && { Authorization: 'Bearer ' + token }) },
        body: body && JSON.stringify(body),
      })
      return { ok: response.ok, status: response.status, data: await response.json().catch(() => ({})) }
    } catch { return { ok: false, status: 0, data: {} } }
  }

  const recordKey = sessionId => location.origin + ':' + sessionId
  function recallExact(sessionId) {
    if (!sessionId) return null
    try {
      const saved = JSON.parse(tab.get(recordKey(sessionId)))
      return saved?.token && saved.sessionId === sessionId ? saved : null
    } catch { return null }
  }
  function recall(sessionId) {
    return recallExact(sessionId || tab.get(CURRENT))
  }
  function remember({ token, sessionId, workspaceRoot }) {
    tab.set(recordKey(sessionId), JSON.stringify({ token, sessionId, workspaceRoot }))
    tab.set(CURRENT, sessionId)
  }

  /** 读出地址里的票据，立刻从地址栏和这条历史记录里抹掉 */
  function takeHash() {
    if (!location.hash) return {}
    const params = new URLSearchParams(location.hash.slice(1))
    history.replaceState(null, '', location.pathname + location.search)
    return { ticket: params.get('ticket') || '', session: params.get('session') || '' }
  }

  /** 先用票据换；票据用过或没给，就用这个标签页存着的令牌。失败给 { reason } */
  async function connect({ ticket, session } = {}) {
    let reason = 'expired'
    if (ticket) {
      const { ok, status, data } = await call('/standalone/api/exchange', { body: { ticket } })
      if (ok && data.token && data.sessionId) {
        const next = { token: data.token, sessionId: data.sessionId, workspaceRoot: data.workspaceRoot || '' }
        remember(next)
        return { ...next, capabilities: data.capabilities || {} }
      }
      if (!status) reason = 'offline'
    }
    const saved = recall(session)
    if (saved) {
      const { ok, status, data } = await call('/standalone/api/capabilities', { token: saved.token })
      if (ok) {
        const next = { ...saved, workspaceRoot: data.workspaceRoot || saved.workspaceRoot }
        remember(next)
        return { ...next, capabilities: data.capabilities || {} }
      }
      if (status === 401 || status === 403) tab.remove(recordKey(saved.sessionId))
      reason = status === 401 || status === 403 ? 'expired' : 'offline'
    }
    return { reason }
  }

  /** 已挂载画布时处理地址栏新链接：票据换不到或目标会话未续活时绝不回退到旧 CURRENT，也不刷掉当前页 */
  async function switchSession({ ticket, session } = {}) {
    if (ticket) {
      const { ok, status, data } = await call('/standalone/api/exchange', { body: { ticket } })
      if (ok && data.token && data.sessionId) {
        const next = { token: data.token, sessionId: data.sessionId, workspaceRoot: data.workspaceRoot || '' }
        return { ok: true, ...next }
      }
      return { ok: false, reason: !status ? 'offline' : 'expired' }
    }
    if (session) {
      const saved = recallExact(session)
      if (!saved) return { ok: false, reason: 'expired' }
      const { ok, status, data } = await call('/standalone/api/capabilities', { token: saved.token })
      if (ok) {
        const next = { ...saved, workspaceRoot: data.workspaceRoot || saved.workspaceRoot }
        return { ok: true, ...next }
      }
      if (status === 401 || status === 403) tab.remove(recordKey(saved.sessionId))
      return { ok: false, reason: !status ? 'offline' : 'expired' }
    }
    return { ok: false, reason: 'expired' }
  }

  // ── 私有图片：<img> 带不了请求头，取成 Blob 再给它 ────────────────────────

  const IDLE_BLOB_MS = 5000 // 没人用了再留几秒：列表来回切不用重取
  const blobs = new Map() // 完整地址 → { refs, url, ready, abort, timer, dropped }

  async function privateBlob(href, signal) {
    const response = await window.fetch(href, { signal, priority: 'low' })
    if (!response.ok) throw new Error('HTTP ' + response.status)
    return response.blob()
  }

  function dropBlob(key, entry) {
    entry.dropped = true
    entry.abort.abort()
    if (blobs.get(key) === entry) blobs.delete(key)
    if (entry.url) URL.revokeObjectURL(entry.url)
  }

  /** 借一张私有图：{ ready: Promise<blob 地址>, release() }。同一个地址共用一份，最后一个归还后释放 */
  function resolveMediaUrl(value) {
    const target = privateUrl(value)
    if (!target) return { ready: Promise.resolve(String(value)), release() {} }
    const key = target.href
    let entry = blobs.get(key)
    if (!entry) {
      const created = entry = { refs: 0, url: '', timer: 0, dropped: false, abort: new AbortController() }
      created.ready = privateBlob(key, created.abort.signal).then(blob => {
        if (created.dropped) throw new Error('released')
        return (created.url = URL.createObjectURL(blob))
      })
      created.ready.catch(() => { if (blobs.get(key) === created) blobs.delete(key) }) // 失败的不留，下次重取
      blobs.set(key, created)
    }
    clearTimeout(entry.timer)
    entry.refs++
    let released = false
    return {
      ready: entry.ready,
      release() {
        if (released) return
        released = true
        if (--entry.refs === 0) entry.timer = setTimeout(dropBlob, entry.url ? IDLE_BLOB_MS : 0, key, entry)
      },
    }
  }

  const PrivateImg = React.forwardRef(function PrivateImg({ src, loading, onError, ...rest }, ref) {
    const node = React.useRef(null)
    const load = React.useRef(null) // 换成另一个私有地址（组件的 onError 会直接改 img.src 换后备图）
    const raw = React.useRef(src) // 组件以为自己正显示的地址
    React.useImperativeHandle(ref, () => node.current)
    React.useLayoutEffect(() => {
      const img = node.current
      let lease = null
      let dead = false
      load.current = value => {
        lease?.release()
        raw.current = value
        const mine = lease = resolveMediaUrl(value)
        const current = () => !dead && lease === mine
        mine.ready.then(url => { if (current()) img.src = url }, () => { if (current()) img.dispatchEvent(new Event('error')) })
      }
      let watcher = null
      if (loading === 'lazy' && typeof IntersectionObserver === 'function') {
        watcher = new IntersectionObserver(entries => {
          if (!entries.some(entry => entry.isIntersecting)) return
          watcher.disconnect()
          load.current(src)
        }, { rootMargin: '600px' })
        watcher.observe(img)
      } else load.current(src)
      return () => {
        dead = true
        watcher?.disconnect()
        lease?.release()
      }
    }, [src, loading])
    return h('img', { ...rest, ref: node, onError: event => {
      // 出错处理会读 src、换后备图：先摆回原来的地址给它看，看完马上拿掉，同一轮里浏览器不会真去请求
      const img = event.currentTarget
      img.setAttribute('src', raw.current)
      onError?.(event)
      const next = img.getAttribute('src')
      if (next === raw.current) img.removeAttribute('src')
      else if (privateUrl(next)) {
        img.removeAttribute('src')
        load.current(next)
      }
    } })
  })

  // 给 client.js 的 React：只多一件事，私有接口的 <img> 换成上面这个
  const clientReact = {
    ...React,
    createElement: (type, props, ...children) =>
      React.createElement(type === 'img' && props?.src && privateUrl(props.src) ? PrivateImg : type, props, ...children),
  }

  // ── Outbox ────────────────────────────────────────────────────────────────

  const outboxes = new Map()
  function outboxOf(sessionId) {
    let box = outboxes.get(sessionId)
    if (box) return box
    const state = store({ pending: 0, leased: 0, acknowledged: 0, waiters: 0, lastText: '', lastSeq: 0 })
    let watching = 0
    let timer = 0
    let run = 0 // 换一轮就加一：旧的那次回来不再排下一次
    let live = false // 这一页见过没处理完的反馈；没见过就不拿很久以前的「已接收」出来说
    let lastTextSeq = 0 // 按 item.seq 单调递增维护最近一条反馈文本，防止 50 条分页轮询覆盖第 51+ 条

    function take(status, submitted) {
      if (!status) return
      const { pending = 0, leased = 0, acknowledged = 0, waiters = 0 } = status
      if (pending + leased > 0) live = true
      let lastText = state.get().lastText
      if (submitted?.text) {
        const subSeq = Number.isSafeInteger(submitted.seq) && submitted.seq > 0 ? submitted.seq
          : (Number.isSafeInteger(status.lastSeq) && status.lastSeq > 0 ? status.lastSeq : lastTextSeq + 1)
        if (subSeq >= lastTextSeq) {
          lastTextSeq = subSeq
          lastText = submitted.text
        }
      }
      if (Array.isArray(status.items)) {
        let best = null
        for (const item of status.items) {
          if (!item?.text) continue
          const seq = Number.isSafeInteger(item.seq) && item.seq > 0 ? item.seq : 0
          if (seq > 0) {
            if (seq > lastTextSeq && (!best || seq > best.seq)) best = { seq, text: item.text }
          } else if (lastTextSeq === 0) {
            best = { seq: 0, text: item.text }
          }
        }
        if (best) {
          if (best.seq > lastTextSeq) lastTextSeq = best.seq
          lastText = best.text
        }
      }
      state.set({ pending, leased, acknowledged: live ? acknowledged : 0, waiters, lastText, lastSeq: lastTextSeq })
    }
    async function poll() {
      const mine = ++run
      clearTimeout(timer)
      if (!watching || document.hidden) return
      let wait = 10_000
      try {
        const response = await window.fetch('/standalone/api/outbox/status?session=' + encodeURIComponent(sessionId), { cache: 'no-store' })
        if (response.ok) {
          const status = await response.json()
          if (mine !== run) return
          take(status)
          wait = state.get().pending + state.get().leased > 0 ? 1500 : 5000
        }
      } catch { /* 连不上：画布自己会报，这里慢一点再问 */ }
      if (mine === run && watching) timer = setTimeout(poll, wait)
    }
    document.addEventListener('visibilitychange', () => { if (!document.hidden) poll() })
    box = {
      get: state.get,
      subscribe(fn) {
        const off = state.subscribe(fn)
        if (++watching === 1) poll()
        return () => { off(); if (--watching === 0) { run++; clearTimeout(timer) } }
      },
      submitted(status, submitted) {
        live = true
        const entry = typeof submitted === 'string' ? { text: submitted, seq: status?.lastSeq } : submitted
        take(status || state.get(), entry)
        poll()
      },
    }
    outboxes.set(sessionId, box)
    return box
  }

  async function submitDraft({ sessionId, targetKey, kind, text, items, attachments, fixNoteIds, sourceRev, requestId } = {}) {
    const session = sessionId || auth.sessionId
    const fail = reason => ({ ok: false, error: TEXT.zh[reason] ? say(reason) : reason })
    try {
      const response = await window.fetch('/standalone/api/outbox', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(20_000), // 一直不回也要放开输入框；再发是同一个 requestId，不会重复
        body: JSON.stringify({
          sessionId: session,
          targetKey: targetKey || null,
          kind: kind || 'prompt',
          text,
          // 正文已经拼在 text 里，这里只列有哪几块，不重复传内容
          attachments: attachments?.length ? attachments : (items || []).map(({ label, icon }) => ({ label, kind: icon })),
          fixNoteIds: fixNoteIds || [],
          sourceRev: sourceRev ?? null,
          requestId: requestId || crypto.randomUUID(),
        }),
      })
      const data = await response.json().catch(() => ({}))
      if (response.status === 401 || response.status === 403) return fail('expired')
      if (!response.ok || data.ok !== true) return fail(data.reason || data.error || 'HTTP ' + response.status)
      outboxOf(session).submitted(data.status, { text: data.item?.text || text, seq: data.item?.seq ?? data.status?.lastSeq })
      return { ok: true, item: data.item, deduped: !!data.deduped, status: data.status }
    } catch { return fail('offline') }
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch { /* 有的内置浏览器不给剪贴板权限，退回老办法 */ }
    const back = document.activeElement
    const area = document.createElement('textarea')
    area.value = text
    area.style.cssText = 'position:fixed;top:0;left:0;opacity:0'
    document.body.append(area)
    area.select()
    let ok = false
    try { ok = document.execCommand('copy') } catch { ok = false }
    area.remove()
    back?.focus?.({ preventScroll: true })
    return ok
  }

  /** 换一个 30 秒左右就过期、只认这一个路径的短票地址：给实在带不了请求头、又不能用 Blob 的地方 */
  async function grantUrl(value) {
    const target = privateUrl(value)
    if (!target) return String(value)
    const response = await window.fetch('/standalone/api/grant', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: auth.sessionId, pathname: target.pathname }),
    })
    const data = await response.json().catch(() => ({}))
    if (!response.ok || !(data.url || data.grant)) throw new Error(data.error || 'HTTP ' + response.status)
    if (data.url) return data.url
    target.searchParams.set('_grant', data.grant)
    return target.pathname + target.search
  }

  async function cancelTask(sessionId) {
    const sid = sessionId || auth?.sessionId || ''
    if (!sid) return { ok: false, error: 'no-session' }
    const response = await window.fetch('/standalone/api/task/cancel', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ session: sid }),
    })
    return response.json().catch(() => ({ ok: response.ok }))
  }

  // ── 装 client.js ──────────────────────────────────────────────────────────

  function loadClient() {
    let tabSlot = null
    const dictionaries = new Map()
    const ctx = {
      effect(fn) { return fn() }, // 外壳和页面同生共死，不用收拾
      inject(deps, fn) {
        if (!Array.isArray(deps) || !deps.includes('sessions')) return () => {}
        const scope = {
          effect: fn2 => fn2(),
          sessions: { binding: id => ({ session: { cancel: () => cancelTask(id) } }) },
        }
        fn(scope)
        return () => {}
      },
      locale: {
        register: (ns, dictionary) => { dictionaries.set(ns, dictionary); return () => dictionaries.delete(ns) },
        bind: ns => key => dictionaries.get(ns)?.[langOf()]?.[key] || '',
      },
      sidebarRight: { mounted: { getSnapshot: () => auth?.sessionId }, openTab() {} },
      sidebarRightTabs: { register: () => () => {} },
      slots: {
        // 独立版只有画布这一个位置；对话、标题栏那几处用不上，不装
        inject: (name, register) => (name === 'sidebar.right.pane.tab' ? register() : () => {}),
        register: (options, Component) => { tabSlot = { options, Component }; return () => {} },
      },
    }
    return new Promise((resolve, reject) => {
      window.__ModuleLoader__ = {
        load({ id, factory }) {
          try {
            if (id !== 'dsh-design-studio') throw new Error('Unexpected module ' + id)
            factory(name => (name === 'react' ? clientReact : null)).apply(ctx)
            if (!tabSlot) throw new Error('Canvas was not registered')
            resolve(tabSlot)
          } catch (error) { reject(error) }
        },
      }
      const script = document.createElement('script')
      script.src = '/standalone/web/client.js'
      script.onerror = () => reject(new Error('client.js'))
      document.head.append(script)
    })
  }

  async function open(credentials) {
    ui.set({ phase: 'boot' })
    const { reason, capabilities, ...next } = await connect(credentials)
    if (reason) return ui.set({ phase: 'gate', reason, detail: '' })
    auth = next
    // 先把令牌接进 fetch，再装画布：第一次问状态就带着令牌
    window.fetch = authorizedFetch
    const standaloneHost = Object.freeze({
      capabilities: Object.freeze({ ...SHELL_CAPABILITIES, ...capabilities }),
      workspaceRoot: auth.workspaceRoot,
      submitDraft,
      cancelTask,
      copyText,
      useOutboxStatus: sessionId => {
        const box = outboxOf(sessionId)
        return React.useSyncExternalStore(box.subscribe, box.get)
      },
      resolveMediaUrl,
      fetchBlobUrl: async (value, { signal } = {}) => {
        const target = privateUrl(value)
        return target ? URL.createObjectURL(await privateBlob(target.href, signal)) : String(value)
      },
      grantUrl,
    })
    try {
      const { options, Component } = await loadClient()
      const props = { ...options.inject(auth.sessionId), sessionId: auth.sessionId, standaloneHost }
      const name = auth.workspaceRoot.split(/[\\/]/).filter(Boolean).pop()
      if (name) document.title = name + ' | Design Studio'
      ui.set({ phase: 'ready', tab: { Component, props }, workspaceRoot: auth.workspaceRoot })
    } catch (error) {
      console.error('[design-studio]', error)
      ui.set({ phase: 'gate', reason: 'broken', detail: error.message })
    }
  }

  // 同一个标签页里再点一次新链接：地址只差 # 后面，浏览器不会重新载入，得自己接
  let switchSeq = 0
  window.addEventListener('hashchange', async () => {
    const credentials = takeHash()
    if (!credentials.ticket && !credentials.session) return
    if (ui.get().phase !== 'ready') return open(credentials)
    if (!credentials.ticket && credentials.session === auth.sessionId) return
    const mine = ++switchSeq
    const next = await switchSession(credentials)
    if (mine !== switchSeq) return // 已有更新的切换请求，丢弃晚到的旧结果
    if (!next.ok) {
      // 票据无效或连不上后台：保留当前已挂载画布和草稿，绝不整页重载，只弹清晰提示
      return ui.set({ notice: next.reason === 'offline' ? 'switchOffline' : 'switchExpired' })
    }
    remember({ token: next.token, sessionId: next.sessionId, workspaceRoot: next.workspaceRoot })
    if (next.sessionId === auth.sessionId) {
      // 还是这个会话：原地换上新令牌，画布和没发出去的草稿都不动
      auth = { token: next.token, sessionId: next.sessionId, workspaceRoot: next.workspaceRoot }
      return ui.set({ expired: false, notice: '' })
    }
    location.reload() // 换了有效的新会话：整页重来，不把两套设计混在一起
  })

  // ── 界面 ──────────────────────────────────────────────────────────────────

  const icon = (...paths) => h('svg', { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
    ...paths.map(d => h('path', { key: d, d })))
  const THEMES = {
    auto: ['themeAuto', 'light', () => icon('M12 3.5a8.5 8.5 0 1 0 0 17a8.5 8.5 0 1 0 0-17z', 'M12 3.5v17', 'M12 8l6.8-3M12 13l8.4-3.6M12 18l7.4-3.2')],
    light: ['themeLight', 'dark', () => icon('M12 8a4 4 0 1 0 0 8a4 4 0 1 0 0-8z', 'M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4')],
    dark: ['themeDark', 'auto', () => icon('M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z')],
  }

  function Bar({ langPref, themePref, workspaceRoot }) {
    const name = workspaceRoot.split(/[\\/]/).filter(Boolean).pop()
    const [label, next, glyph] = THEMES[themePref]
    const theme = say('themeLabel', { v: say(label) })
    return h('header', { className: 'ds-bar' },
      h('h1', { title: workspaceRoot || undefined }, 'Design Studio', name && h('small', null, name)),
      h('select', { value: langPref, 'aria-label': say('langLabel'), title: say('langLabel'), onChange: event => setPref('lang', event.target.value) },
        h('option', { value: 'auto' }, say('auto')), h('option', { value: 'zh' }, '中文'), h('option', { value: 'en' }, 'English'), h('option', { value: 'ru' }, 'Русский')),
      h('button', { type: 'button', title: theme, 'aria-label': theme, onClick: () => setPref('theme', next) }, glyph()))
  }

  function Gate({ reason, detail, onRetry }) {
    return h('main', { className: 'ds-gate', role: 'alert' },
      h('h2', null, say(reason + 'T')),
      reason === 'broken' ? h('p', null, detail) : h(React.Fragment, null, h('p', null, say(reason + 'D')), h('code', null, 'design-studio ui')),
      reason === 'expired' ? null : h('button', { type: 'button', onClick: onRetry }, say(reason === 'broken' ? 'reload' : 'retry')))
  }

  // 画布自己崩了也给条出路，别留一张白页
  class Guard extends React.Component {
    constructor(props) { super(props); this.state = { error: null } }
    static getDerivedStateFromError(error) { return { error } }
    render() {
      const { error } = this.state
      return error ? h(Gate, { reason: 'broken', detail: String(error?.message || error), onRetry: () => location.reload() }) : this.props.children
    }
  }

  const first = takeHash()
  function Shell() {
    const state = useStore(ui)
    const { phase, reason, detail, expired, notice, tab: canvas } = state
    return h('div', { className: 'ds-shell' },
      h(Bar, state),
      phase === 'ready' && expired ? h('div', { className: 'ds-expired', role: 'alert' }, h('span', null, say('expiredBar')),
        h('button', { type: 'button', onClick: () => { window.fetch('/standalone/api/capabilities').catch(() => {}) } }, say('retry'))) : null,
      phase === 'ready' && notice ? h('div', { className: 'ds-notice', role: 'alert' }, h('span', null, say(notice)),
        h('button', { type: 'button', onClick: () => ui.set({ notice: '' }) }, say('dismiss'))) : null,
      h('div', { className: 'ds-canvas' },
        // 语言变了 lang 跟着变，画布重画一遍文案，不重挂
        phase === 'ready' ? h(Guard, null, h(canvas.Component, { ...canvas.props, lang: langOf() }))
          : phase === 'gate' ? h(Gate, { reason, detail, onRetry: () => (reason === 'broken' ? location.reload() : open(first)) }) : null))
  }

  ReactDOM.createRoot(document.getElementById('ds-root')).render(h(Shell))
  open(first)
})()
