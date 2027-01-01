/**
 * The whole canvas inside the panel of Grok Build: host.js and client.js as everywhere else, without any
 * connection to the daemon. A panel may not talk to anybody. It has two ways:
 *
 *   in   the canvas file, which the daemon writes. It carries the answers to everything the canvas asks.
 *        A new version reloads the panel, which shows for a moment.
 *   out  the state of the canvas, which its host writes to a file beside it (save).
 *
 * So a question which is answered already gets its answer at once. Another one is put on the list, and the
 * answer comes with the next version. A change is done here first and then handed over (quiet), except for
 * those whose outcome only the daemon knows. What was open or half written survives the reload in `keep`.
 *
 * startPanel(…) → { theme(dark) }
 */
function startPanel({ box, data, saved, save, code, pages, scope, answerKey, installPageFrames, dark }) {
  const add = EventTarget.prototype.addEventListener
  const WAIT_MS = { ask: 30_000, call: 60_000 }
  const BULK = 20_000 // Characters. What is larger needs room.
  const BULK_ROOM = 24_000_000 // So much of it is kept until the daemon has confirmed it. MAX_DATA of native-notes.js is the end.
  const BULK_MS = 2500 // Of a longer document the oldest part goes after this time. The daemon reads several times in it.
  const NOTE = 250_000 // `message` in native-notes.js drops a longer one.
  const SIDE_BAR = 420, FLOATING = 72 // Widest side bar of the host, and how far its floating message box reaches into ours.
  const newId = () => crypto.randomUUID()
  const plain = value => (value && typeof value === 'object' && !Array.isArray(value) ? value : {})
  const list = value => (Array.isArray(value) ? value : [])

  const root = document.createElement('div')
  root.id = 'ds-root'
  // Every change of the design starts the whole panel again. Nothing moves in then: it is simply there.
  if (saved.touch || Object.keys(plain(saved.keep)).length) {
    root.setAttribute('data-ds-again', '')
    const settle = () => root.removeAttribute('data-ds-again')
    setTimeout(settle, 1200)
    for (const type of ['pointerdown', 'keydown']) add.call(root, type, settle, { once: true, capture: true }) // What the user starts moves as usual.
  }

  // ── What survives ──
  const kept = new Map(Object.entries(plain(saved.keep)))
  let keeping = 0
  let keptAt = 0
  const saveKeep = () => { clearTimeout(keeping); keeping = 0; keptAt = Date.now(); save('keep', Object.fromEntries(kept)) }
  // A single click is saved at once: the panel may be about to start again. While something is dragged, every 100 ms.
  const persist = () => { keeping ||= setTimeout(saveKeep, Math.max(0, keptAt + 100 - Date.now())) }
  const keep = {
    get: name => kept.get(name),
    has: name => kept.has(name),
    set(name, value) {
      if (value === undefined ? !kept.has(name) : Object.is(kept.get(name), value)) return
      if (value === undefined) kept.delete(name)
      else kept.set(name, value)
      persist()
    },
  }
  function storage(name) {
    const items = new Map(Object.entries(plain(kept.get(name))))
    const changed = () => keep.set(name, Object.fromEntries(items))
    return {
      get length() { return items.size },
      key: i => [...items.keys()][i] ?? null,
      getItem: key => items.get(String(key)) ?? null,
      setItem(key, value) { items.set(String(key), String(value)); changed() },
      removeItem(key) { if (items.delete(String(key))) changed() },
      clear() { items.clear(); changed() },
    }
  }

  // ── What the daemon has to do ──
  const done = plain(data.done) // call → { route, quiet, answer }
  const waiting = new Map(list(saved.calls).filter(call => call?.id && !done[call.id]).map(call => [call.id, call]))
  const asks = new Map(list(saved.asks).filter(ask => ask?.key && !data.answers[ask.key]).map(ask => [ask.key, ask]))
  let notes = list(saved.sent).filter(note => note?.id && !list(data.received).includes(note.id))
  // What is done starts the panel again, too. What was open is remembered before that.
  const saveCalls = () => { if (keeping) saveKeep(); save('calls', [...waiting.values()]) }
  const saveAsks = () => save('asks', [...asks.values()])
  // The answer starts the panel again. What was opened to ask for it is remembered first, and what is asked together goes together.
  let asking = 0
  const tellAsks = () => { asking ||= setTimeout(() => { asking = 0; if (keeping) saveKeep(); saveAsks() }, 150) }
  const CHANGES = new Set(['edit', 'style', 'layout', 'annsave', 'fixsave'])
  // Finished while the panel was reloading, or without success. Each is told once.
  const told = new Set(list(kept.get('told')))
  const resumed = []
  // Which notes a saved list has become. A note begun before that is still up to date.
  const NOTES = { annsave: 'annotations', fixsave: 'fixNotes' }
  const became = plain(kept.get('became'))
  for (const [id, { route, quiet, answer }] of Object.entries(done)) {
    if (told.has(id)) continue
    told.add(id)
    const call = list(saved.calls).find(each => each?.id === id)
    const failed = answer?.status >= 400 || answer?.data?.ok === false
    if (NOTES[route] && !failed && call) {
      const sig = answer?.data?.[NOTES[route]]?.sig
      const old = call.body.sig || ''
      // `local` is the first list, until its signature is known.
      if (sig) for (const name of old === '' || old === 'local' ? ['', 'local'] : [old]) became[route + '|' + name] = sig
    }
    // `local:` changes went into the history at once. Those which changed nothing have to leave it.
    const vain = !!quiet && (failed || (CHANGES.has(route) || call?.body.settings || call?.body.display) && !answer?.data?.change)
    if (quiet && !vain) continue
    resumed.push({ id, route, quiet: !!quiet, failed, vain, body: call?.body ?? {}, was: call?.was, designId: call?.designId, draftKey: call?.draftKey, data: answer?.data ?? {} })
  }
  keep.set('told', [...told].slice(-200))
  keep.set('became', Object.fromEntries(Object.entries(became).slice(-40)))
  if (waiting.size !== list(saved.calls).length) saveCalls()
  if (asks.size !== list(saved.asks).length) saveAsks()
  if (notes.length !== list(saved.sent).length) save('sent', notes)

  /** Nothing comes while this version of the file is shown. It rejects when the daemon does not answer at all. */
  const never = (ms, signal) => new Promise((resolve, reject) => {
    const abort = () => reject(new DOMException('Aborted', 'AbortError'))
    if (signal?.aborted) return abort()
    signal?.addEventListener('abort', abort, { once: true })
    setTimeout(() => reject(new TypeError('Failed to fetch')), ms)
  })
  const answered = (answer, status = 200) => ({ status, contentType: 'application/json', data: answer, base64: false })

  function ask(key, item, signal) {
    // Files are watched, so their answers are never old. What a dev server shows is only as old as the last look.
    const again = item.query?.fresh && data.state.target?.kind === 'proxy' || item.query?.refresh
    if (data.answers[key] && !again) return data.answers[key]
    if (!asks.has(key)) { asks.set(key, { key, at: Date.now(), ...item }); lookForMenu(); tellAsks() }
    return never(WAIT_MS.ask, signal)
  }

  // ── The state, with what was done here since the file was written ──
  const clock = Date.now()
  const base = { ...plain(data.state), draft: null, turn: false, busy: false, activeTask: null, asking: false }
  /** patchPages of page-settings.js, for what the canvas sends */
  function paged(old, { originals, page, current, followSource, devices }) {
    const screens = { ...old.screens }
    for (const [key, { kind, size }] of Object.entries(plain(originals))) screens[key] ??= { original: { kind, size } }
    if (page && screens[page] && current) screens[page] = { original: screens[page].original, ...(followSource ? { followSource: true } : { current: { kind: current.kind, size: current.size } }) }
    return { ...old, screens, ...(devices && { devices: [...new Set(devices)] }) }
  }
  function effect(state, { route, body }) {
    const next = { ...state }
    if (body.targetKey && body.targetKey !== state.targetKey) return state
    if (route === 'view') {
      for (const key of ['kind', 'size', 'view']) if (typeof body[key] === 'string') next[key] = body[key]
      if (body.display) next.display = { ...state.display, ...body.display }
      if (body.settings) next.pageSettings = paged(plain(state.pageSettings), body.settings)
      const screen = body.focus && list(state.screens).find(each => each.key === body.focus)
      if (screen) {
        next.focus = screen.key
        next.url = screen.url
        next.label = screen.label || state.label
        if (state.target?.kind === 'file') next.target = { ...state.target, file: [state.target.root, ...screen.key.split('/')].join(data.dirs.sep) }
      }
    }
    if (route === 'layout') next.positions = { ...state.positions, ...body.positions }
    // The signature stays. The daemon knows which version this panel started from.
    if (route === 'annsave') next.annotations = { ...plain(state.annotations), errors: [], sig: body.sig || state.annotations?.sig || 'local', list: list(body.annotations) }
    if (route === 'fixsave') next.fixNotes = { ...plain(state.fixNotes), errors: [], sig: body.sig || state.fixNotes?.sig || 'local', list: list(body.fixNotes) }
    return next
  }
  let local = [...waiting.values()].filter(call => call.quiet)
  const stateNow = () => local.reduce(effect, base)

  // ── Changes ──
  const clean = (name, rest) => String(name || rest).replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[^\w\u4e00-\u9fff-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50) || rest
  const taken = new Set(list(data.dirs?.taken))
  function exported(name, ext) {
    const start = clean(name, 'design')
    for (let i = 1; ; i++) {
      const own = i === 1 ? start : `${start}-${i}`
      if (taken.has(`${own}.${ext}`)) continue
      taken.add(`${own}.${ext}`)
      return { name: own, path: [data.dirs.exports, `${own}.${ext}`].join(data.dirs.sep) }
    }
  }
  const pictureType = text => (text.startsWith('iVBOR') ? 'png' : text.startsWith('/9j/') ? 'jpg' : text.startsWith('R0lG') ? 'gif' : text.startsWith('UklGR') ? 'webp' : '')
  const change = (id, kind, label, body) => ({ id: 'local:' + id, designId: base.designId, kind, label, pages: body.key ? [body.key] : Object.keys(plain(body.positions)), afterRev: base.rev + local.length + 1 })
  /** What the canvas is told right away. Undefined: only the daemon can say. */
  function instantly(id, route, body) {
    switch (route) {
      case 'view':
        return body.live ? { ok: true } : 'state'
      case 'layout': return 'state'
      case 'edit':
        return { ok: true, file: body.key, sig: body.sig, nth: body.nth, raw: body.after, orig: body.before, change: change(id, 'text', '', body) }
      case 'style':
        return body.rule ? undefined : { ok: true, file: body.key, sig: body.loc?.sig, change: change(id, 'style', body.name || '', body) }
      case 'annsave': return { ok: true, annotations: effect(stateNow(), { route, body }).annotations, change: change(id, 'dir', body.label || '', body) }
      case 'fixsave': return { ok: true, fixNotes: effect(stateNow(), { route, body }).fixNotes, change: change(id, 'dir', body.label || '', body) }
      case 'screenop': return body.op === 'copy' ? { ok: true, clipId: 'local:' + id, keys: body.keys, designId: base.designId } : undefined
      case 'export': {
        const file = exported(body.name, 'png')
        body.name = file.name
        return { path: file.path }
      }
      case 'doc': {
        if (body.cancel) return { ok: true }
        if (body.job && !body.done) return { ok: true, n: (body.at || 0) + list(body.pages).length }
        const file = exported(body.name, body.format)
        body.name = file.name
        return { path: file.path }
      }
      case 'ref': {
        const type = pictureType(String(body.data || ''))
        if (!type) return undefined
        body.name = `${clean(body.name, 'ref')}-${id.slice(0, 4)}`
        return { path: [body.newDesign ? data.dirs.newRefs : data.dirs.refs, `${body.name}.${type}`].join(data.dirs.sep) }
      }
      // What is shared follows the canvas. Nobody waits for that, and a panel which did would start again each time.
      case 'phone': return body.follow === undefined ? undefined : { ok: true }
      case 'pubshare': return body.update ? { ok: true } : undefined
      case 'before': return body.snapshot ? shots(body.snapshot) : { since: 0, touched: null, switched: false }
      case 'check': case 'look': case 'close': case 'task.cancel': case 'window.open': return { ok: true }
      default: return undefined
    }
  }
  /** Pictures of how it looked before. They are for this sitting, and large, so they stay here. */
  const before = new Map()
  function shots({ op, key, prefix, ...row }) {
    if (op === 'put') { before.set(key, { at: Date.now(), ...row }); return { ok: true } }
    if (op === 'get') { const row = before.get(key); return row ? { ok: true, ...row } : { ok: false } }
    const own = [...before].filter(([name]) => name.startsWith(prefix))
    if (op === 'first') return { ok: true, at: own.length ? Math.min(...own.map(([, each]) => each.at || Infinity)) : 0 }
    for (const [name] of own) before.delete(name)
    return { ok: true }
  }

  /**
   * Room for a picture. It stays until the next version of the file confirms it, also while no daemon runs.
   * Only a document gives way, to its own next part. Its end is refused without the first, and the user hears of it.
   */
  const sizeOf = body => JSON.stringify(body).length
  const sizes = new Map([...waiting.values()].map(call => [call.id, sizeOf(call.body)]).filter(([, size]) => size > BULK))
  let turn = Promise.resolve()
  let tooLarge = () => 'too-large'
  const roomFor = (size, job) => (turn = turn.then(async () => {
    for (;;) {
      for (const id of sizes.keys()) if (!waiting.has(id)) sizes.delete(id)
      const parts = [...sizes.keys()].filter(id => (({ route, body }) => route === 'doc' && job && body.job === job && !body.done)(waiting.get(id)))
      const full = ids => ids.length > 0 && size + ids.reduce((sum, id) => sum + sizes.get(id), 0) > BULK_ROOM
      if (!full([...sizes.keys()])) return true
      if (full([...sizes.keys()].filter(id => !parts.includes(id)))) return false
      const first = parts[0]
      await new Promise(resolve => setTimeout(resolve, Math.max(0, waiting.get(first).at + BULK_MS - Date.now())))
      waiting.delete(first)
    }
  }))
  // Where one looks now replaces where one looked before. Each setting is a step of its own.
  const looks = ({ quiet, route, body }) => (quiet && route === 'view' && !body.settings && !body.display ? Object.keys(body).sort().join() : '')
  async function write(route, given, signal) {
    const { session, draftKey, ...body } = given
    const id = newId()
    const about = { designId: base.designId, ...(draftKey && { draftKey }) }
    if (NOTES[route]) {
      // Begun on notes which somebody else has changed since. The form asks, as everywhere else.
      const notes = stateNow()[NOTES[route]]
      let sig = body.sig || ''
      for (let i = 0; i < 40 && sig !== (notes?.sig || '') && became[route + '|' + sig]; i++) sig = became[route + '|' + sig]
      if (sig !== (notes?.sig || '')) return answered({ ok: false, reason: 'changed', [NOTES[route]]: notes ?? null })
      body.sig = sig
    }
    const now = instantly(id, route, body)
    if (route === 'before') return answered(now) // Nothing for the daemon.
    if (now === undefined) {
      if (sizeOf(body) > BULK_ROOM) return answered({ ok: false, error: tooLarge() }, 413)
      waiting.set(id, { id, at: Date.now(), route, body, ...about })
      saveCalls()
      return never(WAIT_MS.call, signal)
    }
    // Without the notes as they were, a rejected save could not be told from what others wrote.
    const was = route === 'annsave' ? stateNow().annotations?.list : route === 'fixsave' ? stateNow().fixNotes?.list : undefined
    const call = { id, at: Date.now(), route, body, quiet: true, ...about, ...(was && { was }) }
    const size = sizeOf(body)
    if (size > BULK) {
      if (!await roomFor(size, route === 'doc' && body.job)) return answered({ ok: false, error: tooLarge() }, 413)
      call.at = Date.now()
      sizes.set(id, size)
    }
    const same = looks(call)
    if (same) for (const [old, each] of waiting) if (looks(each) === same) waiting.delete(old)
    const step = route === 'layout' || body.settings?.page || body.settings?.devices || body.display
    const undo = step ? { change: change(id, route === 'layout' ? 'layout' : 'settings', '', { key: body.settings?.page, positions: body.positions }) } : {}
    waiting.set(id, call)
    local = [...waiting.values()].filter(each => each.quiet)
    saveCalls()
    return answered(now === 'state' ? { ...stateNow(), ok: true, ...undo } : now)
  }

  // Only questions, although they are sent as POST.
  const QUESTIONS = new Set(['sharecheck', 'locate', 'states', 'compcheck', 'drift', 'hidden', 'mstage', 'mlive'])
  /** What a sheet wants to know as soon as it opens. The rest of these routes changes something. */
  const asksOnly = (route, body) => QUESTIONS.has(route) || route === 'phone' && body.keep === true || route === 'pubshare' && body.peek === true || route === 'pack' && body.info === true
  async function answer(method, route, params, signal) {
    if (method === 'GET') {
      if (route === 'state') return answered(stateNow())
      if (route === 'capabilities') return answered({ ok: true, ...data.boot, assetOrigin: '' })
      if (route === 'bundle' && params.draft !== undefined) return answered({ draft: null }) // What is being written comes when it is finished.
      return ask(answerKey(route, params), { route, query: params }, signal)
    }
    if (!asksOnly(route, params)) return write(route, params, signal)
    if (route === 'compcheck' && !params.v) {
      const all = data.answers[answerKey('compcheck', {}, true)]
      const wanted = Array.isArray(params.keys) ? params.keys.map(key => key.split(/[?#]/)[0]) : null
      if (all?.status === 200) return answered({ pages: list(all.data.pages).filter(page => !wanted || wanted.includes(page.page)) })
    }
    return ask(answerKey(route, params, true), { route, body: params }, signal)
  }

  // ── When not to reload ──
  const holds = new Set()
  let touching = 0
  let touch = { at: 0, typing: 0, hold: false }
  const saveTouch = () => { clearTimeout(touching); touching = 0; save('touch', { ...touch, hold: holds.size > 0 }) }
  const tellTouch = ms => { touching ||= setTimeout(saveTouch, ms) }
  const hold = (name, on) => { if (on ? !holds.has(name) : holds.delete(name)) { if (on) holds.add(name); touch.at = Date.now(); saveTouch() } }
  /** A reload would close a menu, and a menu shows as well without its pictures. */
  const lookForMenu = () => hold('menu', !!root.querySelector('[role=menu],.ddp-isl[role=dialog]'))
  // A field somebody writes in, or an export, may take longer than the daemon waits. It hears that this goes on.
  setInterval(() => {
    lookForMenu()
    if ((holds.has('text') || holds.has('export')) && Date.now() - touch.at > 15_000) { touch.at = Date.now(); saveTouch() }
  }, 300)
  const deep = () => { let at = document.activeElement; while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement; return at }
  const types = node => !!node && (node.isContentEditable || /^(?:textarea|select)$/.test(node.localName) || node.localName === 'input' && !/^(?:button|checkbox|radio|range|color|submit)$/.test(node.type))
  for (const type of ['pointerdown', 'pointerup', 'pointermove', 'wheel', 'keydown', 'input', 'compositionstart', 'compositionend']) add.call(window, type, event => {
    if (type === 'pointermove' && !event.buttons) return
    touch.at = Date.now()
    if (/^(?:keydown|input|composition)/.test(type) && types(deep())) touch.typing = touch.at
    if (type === 'compositionstart') holds.add('composing')
    if (type === 'compositionend') holds.delete('composing')
    if (type === 'pointerdown') holds.add('pressed')
    if (type === 'pointerup') holds.delete('pressed')
    tellTouch(type === 'pointerdown' ? 40 : 250)
  }, { capture: true, passive: true })
  add.call(window, 'pointercancel', () => { holds.delete('pressed'); tellTouch(250) }, true)

  // ── Forms ──
  // The host lets the panel run scripts, but not submit forms: they are not even told. So each one is told here.
  function submit(form, by) {
    if (!form.noValidate && !by?.formNoValidate && !form.reportValidity()) return
    const go = form.dispatchEvent(new SubmitEvent('submit', { bubbles: true, cancelable: true, submitter: by ?? null }))
    if (go && (by?.getAttribute('formmethod') ?? form.getAttribute('method'))?.toLowerCase() === 'dialog') form.closest('dialog')?.close(by?.value)
  }
  /** After everybody has heard of the click. Where a form is told by the browser, that is it. */
  function submitAfter(event, form, by) {
    let told = false
    const hear = each => { told ||= each.isTrusted }
    add.call(form, 'submit', hear, true)
    setTimeout(() => {
      form.removeEventListener('submit', hear, true)
      if (!told && !event.defaultPrevented && form.isConnected) submit(form, by)
    })
  }
  add.call(window, 'click', event => {
    const by = event.composedPath().find(node => node.localName === 'button' || node.localName === 'input')
    if (by?.form && !by.disabled && /^(?:submit|image)$/.test(by.type)) submitAfter(event, by.form, by)
  }, true)
  // Enter presses the button of a form. One without a button is submitted if it has a single field.
  add.call(window, 'keydown', event => {
    const field = event.composedPath()[0]
    if (event.key !== 'Enter' || event.isComposing || field.localName !== 'input' || !field.form || !types(field)) return
    const all = [...field.form.elements]
    if (!all.some(each => /^(?:submit|image)$/.test(each.type)) && all.filter(types).length === 1) submitAfter(event, field.form)
  }, true)
  HTMLFormElement.prototype.requestSubmit = function (by) { submit(this, by) }

  // ── The clipboard ──
  // The host may refuse it. Then the old way copies text, and copied screens can at least be pasted here.
  const clipboard = {
    async writeText(text) {
      if (text.startsWith('dsh-studio-screens:')) keep.set('clip', text)
      try { return await navigator.clipboard.writeText(text) } catch (error) {
        const field = Object.assign(document.createElement('textarea'), { value: text })
        field.style.cssText = 'position:fixed;top:0;opacity:0'
        const before = deep()
        root.append(field)
        field.select()
        const ok = document.execCommand('copy')
        field.remove()
        before?.focus?.({ preventScroll: true })
        if (!ok && kept.get('clip') !== text) throw error
      }
    },
    async write(items) {
      const text = items[0].types.includes('text/plain') ? await (await items[0].getType('text/plain')).text() : null
      if (text?.startsWith('dsh-studio-screens:')) keep.set('clip', text)
      try { return await navigator.clipboard.write(items) } catch (error) { if (text === null) throw error; return clipboard.writeText(text) }
    },
    async readText() {
      const own = kept.get('clip') ?? ''
      try { return await navigator.clipboard.readText() } catch (error) { if (own) return own; throw error }
    },
  }
  const ownNavigator = new Proxy(navigator, { get(real, key) { const value = key === 'clipboard' ? clipboard : real[key]; return typeof value === 'function' ? value.bind(real) : value } })

  // ── The part of host.js which is the connection ──
  function connect({ store, look, applyLook, api, toResponse, nativeFetch, say }) {
    tooLarge = () => say('tooLarge')
    const setTheme = isDark => { look.set({ theme: isDark ? 'dark' : 'light' }); applyLook() }
    panel.theme = setTheme
    setTheme(dark)
    const outbox = () => {
      const { pending = 0, ...rest } = plain(data.outbox)
      return { ...rest, pending: pending + notes.length }
    }
    async function request(input, init) {
      const url = api(input instanceof Request ? input.url : input)
      if (!url) return nativeFetch(input, init)
      const signal = init?.signal || (input instanceof Request ? input.signal : undefined)
      const method = String(init?.method || 'GET').toUpperCase()
      const [, root, name] = /^\/(dsh-design-studio|standalone)\/api\/(.+)$/.exec(url.pathname)
      const route = root === 'standalone' ? { capabilities: 'capabilities', 'task/cancel': 'task.cancel' }[name] : name
      if (!route) return toResponse(answered({ error: 'route-disabled' }, 404))
      return toResponse(await answer(method, route, method === 'GET' ? Object.fromEntries(url.searchParams) : JSON.parse(init?.body || '{}'), signal))
    }
    return {
      api, fetch: request,
      net: store({ sender: true, uncertain: [], busy: '', epoch: 0 }),
      connect: async () => ({ sessionId: data.boot.sessionId, workspaceRoot: data.boot.workspaceRoot, capabilities: data.boot.capabilities }),
      refresh: async () => ({ ok: true, outbox: outbox() }),
      claim: async () => {}, resolveUnsure: async () => {}, expand: async () => {}, openWindow: () => write('window.open', {}),
      /** Into the queue, from which AI picks it up. The same one never goes twice. */
      async submit({ targetKey, kind, text, items, attachments, fixNoteIds, sourceRev, requestId }) {
        const id = requestId || newId()
        if (!notes.some(note => note.id === id) && !list(data.received).includes(id)) {
          if (notes.length >= 50) return { ok: false, error: 'full' }
          const note = { id, at: Date.now(), kind: kind || 'prompt', text, targetKey: targetKey || null, sourceRev: sourceRev ?? null, fixNoteIds: list(fixNoteIds),
            attachments: attachments?.length ? attachments : list(items).map(({ label, icon }) => ({ label, kind: icon })) }
          if (JSON.stringify(note).length > NOTE) return { ok: false, error: say('tooLarge') }
          notes = [...notes, note]
          save('sent', notes)
        }
        return { ok: true, requestId: id, status: outbox() }
      },
      extras: () => ({
        frameMode: 'srcdoc', panel: true, still: Object.values(data.answers).some(answer => answer?.data?.still), assetBase: async () => '', keep, hold, resumed, firstState: stateNow, openWindow: () => void write('window.open', {}),
        openExternal(url) {
          if (!/^https?:/i.test(String(url))) return
          window.open(url, '_blank', 'noopener,noreferrer')
        },
      }),
    }
  }

  const places = { get: key => plain(kept.get('places'))[key], set: (key, at) => keep.set('places', { ...plain(kept.get('places')), [key]: at }) }
  const { shield } = installPageFrames({ pages, picker: code.picker, store: code.store, scope, places, pictures: plain(data.pictures) })

  // ── Runs the canvas ──
  const panel = { boot: { mode: 'panel', ...data.boot }, connect, theme() {} }
  const own = { localStorage: storage('localStorage'), sessionStorage: storage('sessionStorage'), fetch: window.fetch?.bind(window), navigator: ownNavigator, __DS_PANEL__: panel }
  const bound = new Map()
  const isClass = value => /^class\b/.test(Function.prototype.toString.call(value)) || /^[A-Z]/.test(value.name) && !!value.prototype
  const view = new Proxy(own, {
    get(target, key) {
      if (key === 'window' || key === 'self' || key === 'globalThis') return view
      if (Object.hasOwn(target, key)) return target[key]
      const value = window[key]
      if (typeof value !== 'function' || isClass(value)) return value
      if (bound.get(key)?.from !== value) bound.set(key, Object.assign(value.bind(window), { from: value }))
      return bound.get(key)
    },
    has: (target, key) => Object.hasOwn(target, key) || key in window,
    set(target, key, value) { if (/^on[a-z]+$/.test(String(key))) window[key] = value; else target[key] = value; return true },
  })
  const style = document.createElement('style')
  // The root of the host leaves room for its own padding, and what is fixed ends with it.
  // While the pointer is in the panel, its host shows a zoom bar of its own over the lower right corner: 36px high,
  // 12px from the edges. Nothing of ours may lie below it.
  style.textContent = 'body{padding:0!important}#root{min-height:100vh!important}' + code.css + '#ds-root{bottom:48px}'
  box.style.background = 'var(--ds-bg)'
  // With the panel enlarged, Grok Build floats its own message box over the lower end and does not say so. Then there is
  // no column of the conversation next to the panel: all that is left of the window is the side bar.
  const clear = () => {
    const rest = window.outerWidth - window.innerWidth
    root.style.setProperty('--dd-clear', window.innerWidth >= 700 && rest < SIDE_BAR ? FLOATING + 'px' : '0px')
  }
  window.addEventListener('resize', clear)
  clear()
  shield(root)
  box.replaceChildren(style, root)
  for (const name of ['react', 'reactDom', 'host', 'client']) code[name](...scope.map(key => (key === 'fetch' ? (...args) => view.fetch(...args) : view[key])), { names() {}, handlers() {}, module() {} })
  console.debug('[design-studio] panel ready in', Date.now() - clock, 'ms')
  return { theme: isDark => panel.theme(isDark) }
}
