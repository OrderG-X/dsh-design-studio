/**
 * 独立版的浏览器外壳：在 Codex、T3 Code、IDE 的内置浏览器或普通浏览器里跑设计台，不需要 DSH。
 *
 *   1. 用地址里的一次性票据换令牌，马上清掉地址栏；刷新页面时用 sessionStorage 里的令牌续上
 *   2. 给同源的设计台接口自动带上令牌（只进请求头，不进地址、不用 Cookie、不给别的源）
 *   3. 装出 client.js 需要的最小宿主（__ModuleLoader__、locale、slots …），拿到它注册的 PreviewTab 挂上
 *   4. 把 Outbox 投递、能力表、复制这些独立版才有的东西，用 standaloneHost 这个 prop 交给它
 *
 * 地址里带 pane=1 时，这一页开在宿主自己的浏览器面板里（Grok Build 桌面版的 Agent 窗口），紧挨着对话：
 * 不要顶栏，出错时请用户找 AI 而不是去终端，并且一直连着一条线，后台据此知道画布还开着。
 *
 * 页面是严格 CSP：不写内联脚本和样式属性，样式都在 host.css。
 *
 * 同一份外壳有两种传输（按 #ds-boot 里的 mode 分）：
 *   http     浏览器窗口，上面说的那套
 *   mcp-app  对话里的原生画布（MCP Apps 的 ui://，见 mcp-app-resource.js）。没有令牌，也不直接连后台：
 *            设计台接口全部换成 tools/call（studio_read / studio_write），主题、语言跟着宿主，消息直接发进对话
 *   panel    Grok Build 自己的面板。那里什么都连不了，由 panel-host.js 接（window.__DS_PANEL__）
 */
(() => {
  'use strict'

  const { React, ReactDOM } = window
  const h = React.createElement
  const API_ROOTS = ['/dsh-design-studio/api/', '/standalone/api/']
  const PANE = 'ds-standalone-pane' // 这个标签页是不是宿主的浏览器面板
  const CURRENT = 'ds-standalone-session' // 这个标签页开着哪个会话（地址栏清掉以后，刷新靠它找回来）
  const PREFS = { lang: 'ds-standalone-lang', theme: 'ds-standalone-theme' }
  const TEXT = {
    zh: {
      launchT: '打开一个设计', launchD: '接着上次的做，或者从头来一个。', launchNew: '新建设计', launchFolder: '打开文件夹', launchPicking: '在弹出的窗口里选…', launchEmptyT: '还没有设计', launchEmptyD: '新建一个，或者打开你已有的项目文件夹。', launchAll: '所有设计', launchScreen: '1 屏', launchScreens: '{n} 屏', launchFailed: '没能打开：{msg}', launchNoFolder: '这台电脑上打不开选文件夹的窗口', launchPickOpen: '选文件夹的窗口已经开着，先在那边选好或取消', launchOld: '旧版设计台还在干活，等它做完会自动换成新版', launchBadFolder: '这个文件夹不能当项目用，换一个里面的文件夹', launchLoading: '正在找你的设计…',
      auto: '自动', langLabel: '语言', themeAuto: '跟随系统', themeLight: '浅色', themeDark: '深色', themeLabel: '外观：{v}',
      expiredT: '会话票据已失效', expiredD: '请让 Agent 重新打开画布，或者在终端运行：',
      expiredBar: '会话票据已失效，没发出去的内容还在。请让 Agent 重新打开画布，或者运行 design-studio ui。',
      offlineT: '连不上 Design Studio', offlineD: '后台可能已经退出。让 Agent 重新打开画布，或者在终端运行：',
      brokenT: '画布没能打开', retry: '重试', reload: '重新载入',
      offline: '连不上后台', expired: '会话票据已失效', full: '队列满了，先让 Agent 处理几条',
      switchExpired: '新链接票据已失效或无效，已保留当前画布和草稿。',
      switchOffline: '连不上后台，无法切换新链接，已保留当前画布和草稿。',
      dismiss: '知道了',
      appExpiredD: '关掉这个标签页，再点一次 Design Studio 就好，没发出去的内容还在。', appOfflineD: '后台可能刚重启。点「重试」，还不行就关掉这个标签页，再点一次 Design Studio。',
      appExpiredBar: '这个画布已失效。关掉这个标签页，再点一次 Design Studio。', readonly: '另一个画布正在负责发送，这里只能看', takeOver: '改回这里发送',
      notSender: '另一个画布正在负责发送', refused: '你没有同意发送', unsure: '这条不确定发出去没有：{text}', resend: '重发', forget: '不用了',
      queued: '对话没收下，已排队等 AI 来取', waiting: '设计台画布里有 {n} 条排队的反馈。用 wait_for_feedback 领取并处理，再用 ack_feedback 确认。', waitingRefused: '没能在对话里提醒 AI。反馈还在排队，跟它说一声「去取设计台的反馈」就行', resendFailed: '没能重发，这条还留着，稍后再试', resendRefused: '你没有同意发送，这条还留着',
      draftFailed: '没能放进输入框',
      copied: '已复制。在新对话里粘贴发送，AI 就会接着改', copyFailed: '这里发不了消息，也没能复制。请在对话的右侧面板里打开 Design Studio 再发',
      copyWhere: '设计在 {at}。改完后用 Design Studio 的 preview_page 打开它（workspace 填 {root}）。',
      noThread: '还不知道该发到哪个对话。请在对应的对话里打开画布再发送', tooLarge: '内容太大，这个画布一次传不了这么多',
      slowAssets: '图片和字体改走慢一点的通道。重新打开设计台会恢复', fullscreen: '全屏打开', window: '独立窗口打开', windowOpened: '已在独立窗口打开。在那边发的内容会排队，等 AI 来取', windowFailed: '没能打开独立窗口。可以在终端运行 design-studio ui', noDraft: '这个应用不支持放进输入框',
    },
    en: {
      launchT: 'Open a design', launchD: 'Pick up where you left off, or start a new one.', launchNew: 'New design', launchFolder: 'Open folder', launchPicking: 'Choose in the dialog…', launchEmptyT: 'No designs yet', launchEmptyD: 'Start a new one, or open a project folder you already have.', launchAll: 'All designs', launchScreen: '1 screen', launchScreens: '{n} screens', launchFailed: 'Could not open it: {msg}', launchNoFolder: 'This computer has no folder dialog to show', launchPickOpen: 'A folder dialog is already open. Choose there or cancel it first', launchOld: 'An earlier Design Studio is still at work. The new one takes over when it is done', launchBadFolder: 'This folder cannot be a project. Choose one inside it', launchLoading: 'Looking for your designs…',
      auto: 'Auto', langLabel: 'Language', themeAuto: 'System', themeLight: 'Light', themeDark: 'Dark', themeLabel: 'Appearance: {v}',
      expiredT: 'This session link has expired', expiredD: 'Ask your agent to open the canvas again, or run this in a terminal:',
      expiredBar: 'This session has expired. Unsent content is still here. Ask your agent to open the canvas again, or run design-studio ui.',
      offlineT: 'Cannot reach Design Studio', offlineD: 'The background service may have stopped. Ask your agent to open the canvas again, or run this in a terminal:',
      brokenT: 'The canvas could not open', retry: 'Try again', reload: 'Reload',
      offline: 'cannot reach the service', expired: 'the session has expired', full: 'the queue is full, let your agent handle some items first',
      switchExpired: 'The new session link is invalid or expired. Your current canvas and draft were kept.',
      switchOffline: 'Cannot reach Design Studio to switch sessions. Your current canvas and draft were kept.',
      dismiss: 'Dismiss',
      appExpiredD: 'Close this tab and click Design Studio again. Unsent content is kept.', appOfflineD: 'The background service may have just restarted. Try again. If that does not help, close this tab and click Design Studio again.',
      appExpiredBar: 'This canvas has expired. Close this tab and click Design Studio again.', readonly: 'Another canvas is sending messages. This one is view only', takeOver: 'Send from here',
      notSender: 'another canvas is sending messages', refused: 'you did not allow it', unsure: 'This may not have been sent: {text}', resend: 'Send again', forget: 'Skip',
      queued: 'The conversation did not accept it. It is queued for AI to pick up', waiting: 'The Design Studio canvas has {n} queued feedback items. Receive them with wait_for_feedback, handle them, then confirm with ack_feedback.', waitingRefused: 'AI could not be reminded in the conversation. Your feedback is still queued. Ask AI to receive the Design Studio feedback', resendFailed: 'Could not send it again. The message is kept, so try again later', resendRefused: 'You did not allow it. The message is kept', draftFailed: 'it could not be put in the message box',
      copied: 'Copied. Paste it into a new conversation and send it, and AI takes over', copyFailed: 'this page cannot send messages, and copying failed. Open Design Studio in the side panel of a conversation, then send again',
      copyWhere: 'The design is at {at}. When done, open it with preview_page of Design Studio (workspace: {root}).',
      noThread: 'it is not clear which conversation to send to. Open the canvas from that conversation, then send again', tooLarge: 'this is too large for the canvas to send at once',
      slowAssets: 'Images and fonts now load over a slower route. Open Design Studio again to restore speed', fullscreen: 'Full screen', window: 'Open in a window', windowOpened: 'Opened in its own window. Messages sent there are queued for AI to pick up', windowFailed: 'The window could not open. You can run design-studio ui in a terminal', noDraft: 'this app cannot fill the message box',
    },
    ru: {
      launchT: 'Открыть дизайн', launchD: 'Продолжите прошлую работу или начните новую.', launchNew: 'Новый дизайн', launchFolder: 'Открыть папку', launchPicking: 'Выберите в окне…', launchEmptyT: 'Дизайнов пока нет', launchEmptyD: 'Начните новый или откройте папку проекта.', launchAll: 'Все дизайны', launchScreen: 'Экранов: 1', launchScreens: 'Экранов: {n}', launchFailed: 'Не удалось открыть: {msg}', launchNoFolder: 'На этом компьютере нет окна выбора папки', launchPickOpen: 'Окно выбора папки уже открыто. Сначала выберите в нём папку или отмените', launchOld: 'Прежняя версия Design Studio ещё работает. Новая включится, когда она закончит', launchBadFolder: 'Эта папка не подходит. Выберите папку внутри неё', launchLoading: 'Ищем ваши дизайны…',
      auto: 'Авто', langLabel: 'Язык', themeAuto: 'Как в системе', themeLight: 'Светлая', themeDark: 'Тёмная', themeLabel: 'Тема: {v}',
      expiredT: 'Ссылка на сессию устарела', expiredD: 'Попросите агента снова открыть холст или выполните в терминале:',
      expiredBar: 'Сессия устарела. Неотправленное сохранено. Попросите агента снова открыть холст или выполните design-studio ui.',
      offlineT: 'Нет связи с Design Studio', offlineD: 'Возможно, служба остановлена. Попросите агента снова открыть холст или выполните в терминале:',
      brokenT: 'Не удалось открыть холст', retry: 'Повторить', reload: 'Перезагрузить',
      offline: 'нет связи со службой', expired: 'сессия устарела', full: 'очередь заполнена, пусть агент сначала обработает часть',
      switchExpired: 'Новая ссылка недействительна или устарела. Текущий холст и черновик сохранены.',
      switchOffline: 'Нет связи с Design Studio для переключения. Текущий холст и черновик сохранены.',
      dismiss: 'Закрыть',
      appExpiredD: 'Закройте эту вкладку и снова нажмите Design Studio. Неотправленное сохранено.', appOfflineD: 'Возможно, служба только что перезапустилась. Повторите. Если не поможет, закройте вкладку и снова нажмите Design Studio.',
      appExpiredBar: 'Этот холст устарел. Закройте вкладку и снова нажмите Design Studio.', readonly: 'Сообщения отправляет другой холст. Здесь только просмотр', takeOver: 'Отправлять отсюда',
      notSender: 'сообщения отправляет другой холст', refused: 'вы не разрешили отправку', unsure: 'Возможно, не отправлено: {text}', resend: 'Отправить снова', forget: 'Не нужно',
      queued: 'Диалог не принял сообщение. Оно в очереди для ИИ', waiting: 'На холсте Design Studio есть отзывы в очереди: {n}. Получите их через wait_for_feedback, обработайте и подтвердите через ack_feedback.', waitingRefused: 'Не удалось напомнить ИИ в диалоге. Отзывы всё ещё в очереди. Попросите ИИ получить отзывы из Design Studio', resendFailed: 'Не удалось отправить снова. Сообщение сохранено, повторите позже', resendRefused: 'Вы не разрешили отправку. Сообщение сохранено', draftFailed: 'не удалось вставить в поле ввода',
      copied: 'Скопировано. Вставьте в новый диалог и отправьте, ИИ продолжит', copyFailed: 'эта страница не отправляет сообщения, и скопировать не удалось. Откройте Design Studio в боковой панели диалога и отправьте снова',
      copyWhere: 'Дизайн находится в {at}. Когда закончите, откройте его через preview_page из Design Studio (workspace: {root}).',
      noThread: 'неясно, в какой диалог отправлять. Откройте холст из нужного диалога и отправьте снова', tooLarge: 'это слишком много для одной отправки с холста',
      slowAssets: 'Картинки и шрифты идут более медленным путём. Откройте Design Studio снова, чтобы ускорить', fullscreen: 'На весь экран', window: 'Открыть в окне', windowOpened: 'Открыто в отдельном окне. Сообщения оттуда попадут в очередь для ИИ', windowFailed: 'Не удалось открыть окно. Выполните в терминале design-studio ui', noDraft: 'приложение не умеет заполнять поле ввода',
    },
  }

  /** 原生画布的启动数据；浏览器窗口里没有这个标签，是 null */
  const boot = window.__DS_PANEL__?.boot ?? (() => {
    try {
      const data = JSON.parse(document.getElementById('ds-boot')?.textContent || 'null')
      return data?.mode === 'mcp-app' && typeof data.canvasHandle === 'string' ? data : null
    } catch { return null }
  })()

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
    const tag = String(look.get().locale || navigator.language || '').toLowerCase()
    return tag.startsWith('zh') ? 'zh' : tag.startsWith('ru') ? 'ru' : 'en'
  }
  const pick = (value, list) => (list.includes(value) ? value : 'auto')

  // 宿主给的外观（只有原生画布有）
  const look = store({ theme: '', locale: '', inline: false, canExpand: false })
  const ui = store({
    phase: 'boot', // boot | launch | gate | ready
    reason: '', // gate 的原因：expired | offline | broken
    detail: '',
    expired: false,
    notice: '', // 切换新链接失败等非阻塞提示的文案 key
    langPref: pick(prefs.get(PREFS.lang), Object.keys(TEXT)),
    themePref: pick(prefs.get(PREFS.theme), ['light', 'dark']),
    tab: null, // { Component, props }
    workspaceRoot: '',
    launcher: false, // 从侧栏点开的：能退回去换一个设计
  })
  const langOf = () => (ui.get().langPref === 'auto' ? systemLang() : ui.get().langPref)
  const say = (key, vars = {}) => TEXT[langOf()][key].replace(/\{(\w+)\}/g, (_, name) => vars[name] ?? '')

  // ── 深浅色、语言 ──────────────────────────────────────────────────────────

  const darkMedia = window.matchMedia('(prefers-color-scheme: dark)')
  function applyLook() {
    const { themePref } = ui.get()
    const auto = look.get().theme ? look.get().theme === 'dark' : darkMedia.matches
    const dark = themePref === 'auto' ? auto : themePref === 'dark'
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
    if (boot) return native.api(value)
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
    if (params.has('pane')) tab.set(PANE, '1')
    return { ticket: params.get('ticket') || '', session: params.get('session') || '' }
  }

  /** 开在宿主的浏览器面板里，紧挨着对话 */
  const inPane = () => !boot && tab.get(PANE) === '1'

  /** 一直连着，后台就知道画布还开着；切到别的标签页也算开着。断了慢慢重连 */
  let paneLine = null
  async function holdPane() {
    paneLine?.abort()
    const mine = paneLine = new AbortController()
    for (let wait = 1000; !mine.signal.aborted; wait = Math.min(wait * 2, 30_000)) {
      try {
        const { ok, status, body } = await window.fetch('/standalone/api/pane', { signal: mine.signal, cache: 'no-store' })
        if (status === 401 || status === 403) return // 会话没了，重连也没用
        if (ok) {
          wait = 1000
          for (const reader = body.getReader(); !(await reader.read()).done;);
        }
      } catch { /* 后台退了或者正在重启 */ }
      await new Promise(resolve => setTimeout(resolve, wait))
    }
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

  /** 给 <img> 用的地址。宿主给原生画布的 CSP 不放行 blob:，换成 data: */
  const blobUrl = blob => boot ? new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  }) : URL.createObjectURL(blob)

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
      created.ready = privateBlob(key, created.abort.signal).then(blobUrl).then(url => {
        if (!created.dropped) return (created.url = url)
        URL.revokeObjectURL(url)
        throw new Error('released')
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

  /** 面板里不许有 iframe，换成 page-frame.js 的 <ds-page>。React 不管自定义元素的 className、srcDoc 和 load，这里接上 */
  const PageFrame = React.forwardRef(function PageFrame({ className, srcDoc, tabIndex, onLoad, src, allow, referrerPolicy, loading, ...rest }, ref) {
    const node = React.useRef(null)
    const heard = React.useRef(onLoad)
    heard.current = onLoad
    React.useImperativeHandle(ref, () => node.current)
    React.useLayoutEffect(() => {
      const frame = node.current
      const load = event => heard.current?.(event)
      frame.addEventListener('load', load)
      return () => frame.removeEventListener('load', load)
    }, [])
    return h('ds-page', { ...rest, ref: node, class: className, srcdoc: srcDoc, tabindex: tabIndex })
  })

  // 给 client.js 的 React：只多一件事，私有接口的 <img> 换成上面这个
  const clientReact = {
    ...React,
    createElement: (type, props, ...children) =>
      React.createElement(type === 'img' && props?.src && privateUrl(props.src) ? PrivateImg : type === 'ds-page' ? PageFrame : type, props, ...children),
  }

  // ── Outbox ────────────────────────────────────────────────────────────────

  const outboxes = new Map()
  document.addEventListener('visibilitychange', () => { if (!document.hidden) for (const box of outboxes.values()) box.poll() })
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
        if (boot) { // 原生画布另有一处定时问发送情况，排队的几条一起带回来
          take((await native.refresh())?.outbox)
          if (mine === run && watching) timer = setTimeout(poll, state.get().pending + state.get().leased > 0 ? 1500 : 5000)
          return
        }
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
    box = {
      poll,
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

  // 正文已经拼在 text 里，这里只列有哪几块，不重复传内容
  const attachmentsOf = (attachments, items) => attachments?.length ? attachments : (items || []).map(({ label, icon }) => ({ label, kind: icon }))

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
          attachments: attachmentsOf(attachments, items),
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

  // ── 原生画布（MCP Apps）──────────────────────────────────────────────────
  // 宿主是对话应用。画布和它只有 postMessage 上的 JSON-RPC 这一条路，设计台接口也从这里走（tools/call），
  // 后台控制台的端口一次都不碰。唯一直接连的是只读的素材网关，连不上就退回这条路。

  const LOCAL = 'https://design-studio.invalid'
  /** 只认相对地址，或者和这一页同一个源的地址。素材网关、别的网站都不算 */
  function api(value) {
    try {
      const url = new URL(String(value), LOCAL)
      if (url.origin !== LOCAL && (url.origin === 'null' || url.origin !== location.origin)) return null
      const path = /\/((?:dsh-design-studio|standalone)\/api\/.+)$/.exec(url.pathname)?.[1]
      return path ? new URL('/' + path + url.search, LOCAL) : null
    } catch { return null }
  }
  function toResponse({ status, contentType, data, base64 }) {
    let body = null
    if (![204, 205, 304].includes(status)) {
      if (base64) body = Uint8Array.from(atob(data || ''), char => char.charCodeAt(0))
      else body = typeof data === 'string' && !/\bjson\b/.test(contentType) ? data : JSON.stringify(data ?? null)
    }
    return new Response(body, { status: status >= 200 && status <= 599 ? status : 500, headers: { 'Content-Type': contentType || 'application/octet-stream' } })
  }

  const native = boot?.mode === 'panel' ? window.__DS_PANEL__.connect({ store, look, applyLook, api, toResponse, nativeFetch, say }) : boot && (() => {
    const CALL_MS = 60_000
    const SEND_MS = 60_000 // 宿主可能要用户点确认
    const LATE_MS = 10 * 60_000 // 等过了头的，回执再晚也只多认这么久
    const THREAD_MS = 150 // 刚打开就发：「从哪个对话打开的」可能晚一点才到
    // 宿主到本机进程那一段一行最多 16 MiB，超了整行丢掉、不会有回音。留出外面包的那层
    const MAX_CALL_BYTES = 15 * 1024 * 1024
    const PULSE_MS = 4000
    const ABANDON_MS = 60_000 // 取消了、超时了的请求，宿主再过这么久没答复就当它没了
    const PROBE_MS = 2500
    const GRANT_MS = 12 * 3600_000
    const SPARE_MS = 10 * 60_000 // 凭证还剩这么久就续
    const CACHE_CHARS = 24 * 1024 * 1024
    const ACTIONS = { capabilities: 'capabilities', 'outbox/status': 'outbox.status', 'task/cancel': 'task.cancel' }

    const net = store({ sender: true, uncertain: [], busy: '', epoch: 0 })
    let host = { capabilities: {}, context: {} }
    let sawTool = false // 从对话里的工具调用打开的
    let liveOn = false
    let interrupts = false // 这个宿主收到消息会先停掉 AI 手上的活

    // ── JSON-RPC ──
    const pending = new Map()
    let seq = 0
    const post = message => window.parent.postMessage({ jsonrpc: '2.0', ...message }, '*')
    /** onDone：宿主真的答复了才叫。这边取消、等过了头，它可能还在办 */
    function request(method, params, { signal, timeout = CALL_MS, onDone } = {}) {
      return new Promise((resolve, reject) => {
        if (signal?.aborted) { onDone?.(); return reject(new DOMException('Aborted', 'AbortError')) }
        const id = ++seq
        const stop = () => done(reject, new DOMException('Aborted', 'AbortError'))
        const timer = timeout && setTimeout(() => done(reject, Object.assign(new Error('timeout'), { timeout: true })), timeout)
        const done = (settle, value, answered) => {
          if (!pending.delete(id)) return
          if (answered) onDone?.()
          else if (onDone) {
            // 一直没回音也不能永远占着
            const give = setTimeout(() => { pending.delete(id); onDone() }, ABANDON_MS)
            pending.set(id, () => { clearTimeout(give); pending.delete(id); onDone() })
          }
          clearTimeout(timer)
          signal?.removeEventListener('abort', stop)
          settle(value)
        }
        pending.set(id, message => {
          if (message.error) done(reject, Object.assign(new Error(String(message.error.message || 'error')), { rpc: true, code: message.error.code }), true)
          else done(resolve, message.result ?? {}, true)
        })
        signal?.addEventListener('abort', stop, { once: true })
        post({ id, method, params })
      })
    }
    window.addEventListener('message', event => {
      const message = event.data
      if (event.source !== window.parent || message?.jsonrpc !== '2.0') return
      if (!message.method) return pending.get(message.id)?.(message)
      const answer = result => message.id !== undefined && post({ id: message.id, ...result })
      switch (message.method) {
        case 'ui/notifications/host-context-changed': return takeContext(message.params)
        case 'ui/notifications/tool-input':
        case 'ui/notifications/tool-input-partial':
        case 'ui/notifications/tool-result': sawTool = true; return
        case 'ping': return answer({ result: {} })
        case 'ui/resource-teardown':
          Promise.resolve(liveOn && write('live.stop')).catch(() => {}).then(() => answer({ result: {} }))
          return
        default: answer({ error: { code: -32601, message: 'Method not found' } })
      }
    })

    // ── 外观跟着宿主 ──
    let themed = new Set()
    /** Codex 全屏时输入条浮在画布底部。它报了占哪一块，底下几条整体抬到它上面 */
    function covered(rects) {
      const tops = (Array.isArray(rects) ? rects : []).filter(rect => rect?.width > 0 && rect.height > 0 && rect.y + rect.height / 2 > window.innerHeight / 2).map(rect => rect.y)
      return tops.length ? Math.round(Math.max(0, Math.min(window.innerHeight - Math.min(...tops), window.innerHeight / 3))) : 0
    }
    function takeContext(patch) {
      if (!patch || typeof patch !== 'object') return
      const context = host.context = { ...host.context, ...patch }
      const style = document.documentElement.style
      const variables = Object.entries(context.styles?.variables || {})
        .filter(([name, value]) => /^--[\w-]{1,80}$/.test(name) && typeof value === 'string' && value.length <= 300)
      const now = new Set(variables.map(([name]) => name))
      for (const name of themed) if (!now.has(name)) style.removeProperty(name)
      for (const [name, value] of variables) style.setProperty(name, value)
      themed = now
      // 底色和字色成对给了才换，只换一半可能看不清
      document.documentElement.toggleAttribute('data-ds-host', now.has('--color-background-primary') && now.has('--color-text-primary'))
      const inset = context.safeAreaInsets || {}
      for (const side of ['top', 'right', 'bottom', 'left']) style.setProperty('--ds-safe-' + side, (Number(inset[side]) || 0) + 'px')
      style.setProperty('--dd-clear', covered(context['openai/occludingRects']) + 'px')
      look.set({
        theme: context.theme === 'dark' || context.theme === 'light' ? context.theme : '',
        locale: typeof context.locale === 'string' ? context.locale : '',
        inline: context.displayMode === 'inline',
        canExpand: Array.isArray(context.availableDisplayModes) && context.availableDisplayModes.includes('fullscreen'),
      })
      applyLook()
      // 嵌在对话里时高度由画布自己报；全屏时宿主说了算
      if (context.displayMode === 'inline') {
        const { height, maxHeight } = context.containerDimensions || {}
        post({ method: 'ui/notifications/size-changed', params: { width: Math.round(window.innerWidth), height: Math.round(height || Math.min(maxHeight || 720, 720)) } })
      }
    }
    const expand = () => request('ui/request-display-mode', { mode: 'fullscreen' }).then(({ mode }) => mode && takeContext({ displayMode: mode }), () => {})

    // ── 设计台接口 → tools/call ──
    /** 按 UTF-8 字节算。一个字最多三个字节，字数够少的不用真去编码 */
    function tooLarge(value) {
      const text = JSON.stringify(value)
      return text.length * 3 > MAX_CALL_BYTES && new TextEncoder().encode(text).length > MAX_CALL_BYTES
    }
    // Antigravity 一个画布最多同时四个 tools/call，多的直接报错。排队，轮到了再发
    let atOnce = Infinity, running = 0
    const line = []
    async function inTurn(run, signal) {
      if (running >= atOnce) await new Promise((resolve, reject) => {
        const go = () => { signal?.removeEventListener('abort', leave); resolve() }
        const leave = () => { line.splice(line.indexOf(go), 1); reject(new DOMException('Aborted', 'AbortError')) }
        if (signal?.aborted) return reject(new DOMException('Aborted', 'AbortError'))
        signal?.addEventListener('abort', leave, { once: true })
        line.push(go)
      })
      else running++
      // 排到的直接接过前一个的位子，running 不用动
      return run(() => { if (line.length) line.shift()(); else running-- })
    }
    async function callTool(name, args, options) {
      const params = { name, arguments: { ...args, canvasHandle: boot.canvasHandle } }
      if (tooLarge(params)) return { ok: false, status: 413, contentType: 'application/json', data: { ok: false, error: say('tooLarge') }, base64: false }
      const result = await inTurn(onDone => request('tools/call', params, { ...options, onDone }), options?.signal).catch(error => {
        // 插件升级后 Antigravity 只认新版画布，还开着的旧标签页一律拒收。重连没有用，只能重新打开
        if (error.rpc && /no enabled MCP App/i.test(error.message)) { error.stale = true; ui.set({ expired: true }) }
        throw error
      })
      const answer = result.structuredContent
      if (!answer || typeof answer !== 'object') throw new Error(result.content?.find(item => item.type === 'text')?.text || 'No answer')
      if (answer.status === 401 || answer.status === 403 && answer.data?.error === 'canvas-session-mismatch') ui.set({ expired: true })
      else if (answer.ok) ui.set({ expired: false })
      return answer
    }
    const read = async (route, query, options) => (await callTool('studio_read', { route, query: query || {} }, options)).data
    const write = async (route, body, options) => (await callTool('studio_write', { route, body: body || {} }, options)).data

    // 没有浏览器缓存可用：带 ETag 的回包留一份，下次问一句没变就不用再传
    const cache = new Map()
    let cached = 0
    function keep(key, entry) {
      const old = cache.get(key)
      if (old) { cached -= old.size; cache.delete(key) }
      if (!entry || entry.size > CACHE_CHARS / 4) return
      cache.set(key, entry)
      cached += entry.size
      for (const [oldest, { size }] of cache) {
        if (cached <= CACHE_CHARS) break
        cached -= size
        cache.delete(oldest)
      }
    }
    // 下载、编译常常比宿主给一次调用的时间长。后台那边接着做，断了就再问一次：这几样重复问只会接上，不会做两遍
    const PATIENT = new Set(['mstage', 'mlive', 'fonts', 'impl', 'implcmp'])
    async function patiently(route, body, signal) {
      for (let left = 6; ; left--) {
        const at = Date.now()
        try {
          const answer = await callTool('studio_write', { route, body }, { signal })
          if (answer.status !== 499 || !left) return answer
        } catch (error) {
          if (error.name === 'AbortError' || error.stale || !left || Date.now() - at < 20_000) throw error
        }
      }
    }
    async function send(route, body, signal) {
      if (PATIENT.has(route)) return patiently(route, body, signal)
      // 装进来只能做一次，所以先把要下载的下完
      if (route === 'muse' || route === 'msystem') {
        const staged = await patiently('mstage', { id: body.id }, signal)
        if (!staged.ok) return staged
      }
      return callTool('studio_write', { route, body }, { signal })
    }
    async function fetchApi(input, init) {
      const given = input instanceof Request ? input : null
      const url = api(given ? given.url : input)
      if (!url) return nativeFetch(input, init)
      const method = String(init?.method || given?.method || 'GET').toUpperCase()
      const signal = init?.signal || given?.signal
      const [, root, route] = /^\/(dsh-design-studio|standalone)\/api\/(.+)$/.exec(url.pathname)
      const name = root === 'standalone' ? ACTIONS[route] : route
      if (!name) return toResponse({ status: 404, contentType: 'application/json', data: { error: 'route-disabled' } })
      try {
        if (method === 'GET') {
          const key = name + url.search
          const old = cache.get(key)
          const answer = await callTool('studio_read', { route: name, query: Object.fromEntries(url.searchParams), ...(old && { etag: old.answer.etag }) }, { signal })
          if (name === 'state' && answer.status === 200) noteState(answer.data)
          if (answer.status === 304 && old) { keep(key, old); return toResponse(old.answer) }
          keep(key, answer.etag && answer.status === 200 ? { answer, size: (typeof answer.data === 'string' ? answer.data : JSON.stringify(answer.data ?? '')).length } : null)
          return toResponse(answer)
        }
        const raw = init?.body ?? (given ? await given.text() : '')
        if (typeof raw !== 'string') return toResponse({ status: 415, contentType: 'application/json', data: { error: 'json-only' } })
        return toResponse(await send(name, raw ? JSON.parse(raw) : {}, signal))
      } catch (error) {
        if (error.name === 'AbortError') throw error
        throw new TypeError('Failed to fetch', { cause: error }) // 和真的断网一样，调用的地方照常处理
      }
    }

    // ── 素材网关：大图、字体、脚本直接取，不走消息 ──
    const reach = new Map() // 源 → 够不够得着
    const bases = new Map() // 设计 → 现在用的地址（'' 是全部走消息）
    const asking = new Map()
    let grant = null // { targetKey, generation, baseUrl, origin, expiresAt, seen }
    let wanted = '' // 画布最近一次要的是哪套设计
    let strayed = false // 去要凭证时后台开着的是别的设计：等它换回来再要
    let latest = { targetKey: '', generation: '', rev: 0 } // 状态里最近一次说的：哪套设计、第几代、改到第几版
    async function probe(origin) {
      if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(origin)) return false
      try {
        // 有回音就算通，状态码不管。CSP 没放行（后台重启换了端口）、后台没开都会报错
        await nativeFetch(origin + '/', { mode: 'no-cors', credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(PROBE_MS) })
        reach.set(origin, true)
      } catch { reach.set(origin, false) }
      return reach.get(origin)
    }
    /** 网关只回不透明的源。宿主给画布自己的域名时，借一个沙盒框去问，才看得到状态码。问不到给 0 */
    function askInSandbox(url) {
      return new Promise(resolve => {
        const frame = document.createElement('iframe')
        const done = status => { clearTimeout(timer); window.removeEventListener('message', hear); frame.remove(); resolve(status) }
        const hear = event => { if (event.source === frame.contentWindow && typeof event.data?.dsGrant === 'number') done(event.data.dsGrant) }
        const timer = setTimeout(done, PROBE_MS, 0)
        window.addEventListener('message', hear)
        frame.setAttribute('sandbox', 'allow-scripts')
        frame.setAttribute('allow', 'loopback-network')
        frame.referrerPolicy = 'no-referrer'
        frame.hidden = true
        frame.srcdoc = `<script>fetch(${JSON.stringify(url)},{method:'HEAD',mode:'cors',credentials:'omit',cache:'no-store'}).then(r=>r.status,()=>0).then(s=>parent.postMessage({dsGrant:s},'*'))</script>`
        document.body.append(frame)
      })
    }
    /** 手上这张凭证：ok 还能用，只有 204 算；gone 网关有回音、且明确 404 不认这张了；down 没有回音或 5xx 异常，改走消息 */
    async function examine({ origin, baseUrl }) {
      if (!/^http:\/\/127\.0\.0\.1:\d+\/g\/[\w-]+\/$/.test(baseUrl)) return 'down'
      let status = 0
      if (window.origin === 'null') {
        try {
          status = (await nativeFetch(baseUrl, { method: 'HEAD', mode: 'cors', credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(PROBE_MS) })).status
        } catch { reach.set(origin, false); return 'down' }
      } else {
        if (!await probe(origin)) return 'down'
        status = await askInSandbox(baseUrl) || await askInSandbox(baseUrl) // 机器忙时头一次可能来不及，再问一次
        if (!status) { reach.set(origin, false); return 'down' } // 沙盒里够不着，几屏设计也一样
      }
      if (status === 204) { reach.set(origin, true); return 'ok' }
      if (status === 404) { reach.set(origin, true); return 'gone' }
      reach.set(origin, false)
      return 'down'
    }
    async function renew(targetKey) {
      let base = ''
      strayed = false
      const seen = latest
      try {
        const next = await read('asset.grant', { ttlMs: GRANT_MS })
        if (next?.ok && next.targetKey === targetKey) {
          grant = { ...next, seen }
          const usable = reach.get(next.origin) === false ? false
            : window.origin === 'null' ? await examine(next) === 'ok'
              : (reach.get(next.origin) ?? await probe(next.origin))
          if (usable) base = next.baseUrl
          else ui.set({ notice: 'slowAssets' })
        } else strayed = !!next?.ok
      } catch { strayed = true } // 连不上后台时画布自己会报，过一会儿再要。开发服务器没有素材凭证，不算
      const old = bases.get(targetKey)
      bases.set(targetKey, base)
      if (!strayed && old !== undefined && old !== base) net.set({ epoch: net.get().epoch + 1 }) // 已经按旧地址打包的几屏要重来
      return base
    }
    async function assetBase(targetKey) {
      wanted = targetKey || ''
      if (!targetKey) return ''
      const good = () => grant?.targetKey === targetKey && grant.expiresAt - Date.now() > SPARE_MS && bases.has(targetKey)
      // 上次看过之后状态变了：另一个画布可能把设计换走又换了回来，地址一样、凭证已经作废
      if (good() && bases.get(targetKey) && grant.seen !== latest) await verify()
      if (good()) return bases.get(targetKey)
      if (!asking.has(targetKey)) asking.set(targetKey, renew(targetKey).finally(() => asking.delete(targetKey)))
      return asking.get(targetKey)
    }
    let verifying = null
    /** 核对手上的凭证，作废的扔掉。几处一起问只问一次 */
    function verify() {
      return verifying ??= (async () => {
        const held = grant, seen = latest
        const replaced = seen.targetKey === held.targetKey && seen.generation && held.generation && seen.generation !== held.generation
        const fresh = !replaced && held.expiresAt - Date.now() > SPARE_MS && await examine(held) === 'ok'
        if (grant !== held) return
        if (fresh) held.seen = seen
        else grant = null
      })().finally(() => { verifying = null })
    }
    /** 看一眼素材还取不取得到。后台重启、凭证到期、设计换走又换回来，图片都会全断 */
    async function checkAssets() {
      if (!wanted || document.hidden) return
      if (grant?.targetKey === wanted) {
        if (!bases.get(wanted)) return // 网关够不着，已经全部走消息
        await verify()
        if (grant) return
      } else if (!strayed && !bases.get(wanted)) return // 开发服务器：没有素材凭证
      await assetBase(wanted)
    }
    /** 每次问到状态都看一眼：设计、代次、版本有一样变了，手上的凭证就要重新核对 */
    function noteState(state) {
      if (!state?.target) return
      const { targetKey, rev } = state
      let generation = ''
      try { generation = new URL(state.url).searchParams.get('__ds_preview_token') || '' } catch { /* 还没有要看的页 */ }
      if (latest.targetKey === targetKey && latest.generation === generation && latest.rev === rev) return
      latest = { targetKey, generation, rev }
      if (!bases.has(targetKey)) return // 这套还没取过素材
      wanted = targetKey // 换回以前看过的设计：几屏会直接用留着的那份打包，不会再来要地址
      void checkAssets()
    }

    // ── 发送 ──
    const experimental = () => host.capabilities.experimental || {}
    const canMessage = () => !!host.capabilities.message
    const canDraft = () => canMessage() && !!experimental()['openai/message']?.draft
    // 从全局入口打开的没有所属对话，直接发可能发错地方：只放进输入框，由用户看着发
    const inConversation = () => sawTool || !!host.context.toolInfo
    const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
    const handed = new Set() // 这一页交给宿主了、正等它回话的请求号
    const unsaved = new Map() // 结果没写进账本的：请求号 → { action 要补写的动作, from 重发前的请求号 }

    // ── 每条最后怎么样了：告诉 client.js（便签的状态跟着变）──
    // { type: 'sent' | 'fallback' | 'drafted' | 'dismissed', requestId } 或 { type: 'resent', previousRequestId, nextRequestId }
    const hearers = new Set()
    const traced = new Set() // client.js 还在等下文的请求号
    function report(event) {
      if (event.type === 'resent') { if (traced.delete(event.previousRequestId)) traced.add(event.nextRequestId) }
      else traced.delete(event.requestId)
      for (const hear of [...hearers]) { try { hear(event) } catch (error) { console.error('[design-studio]', error) } }
    }
    function onDelivery(hear) { hearers.add(hear); return () => hearers.delete(hear) }
    /** 盯着一条说不准的，有了下文就报。刷新过页面、在别的画布里处理掉的，也查得到 */
    function traceDelivery(requestId) { if (requestId) { traced.add(requestId); void refresh() } }
    /**
     * 盯着的这条到哪一步了。在别的画布里重发过的，顺着 replacedBy 找到最后那条，盯着的号也跟着换：
     * 旧号作废不等于用户放弃，最后那条还没下文就接着等
     */
    async function follow(requestId, { entries, resolutions = {} }) {
      const seen = new Set()
      let id = requestId, done = null
      const open = () => entries.some(entry => entry.requestId === id)
      while (!seen.has(id) && !open()) {
        seen.add(id)
        done = Object.hasOwn(resolutions, id) ? resolutions[id] : null
        if (!done?.replacedBy) break
        id = done.replacedBy
      }
      if (id !== requestId) report({ type: 'resent', previousRequestId: requestId, nextRequestId: id })
      if (open()) return
      if (done && !done.replacedBy) report({ type: done.state, requestId: id })
      else if (!handed.has(id)) await lookUp(id) // 正等宿主回话的不问：状态是它登记之前取的，一问就把它改成「不明」了
    }
    /** 太久以前的，状态里已经不带了：问它是怎么了结的。「不明」只对在途的生效，了结过的原样回它的结果 */
    async function lookUp(requestId) {
      const answer = await write('delivery.uncertain', { requestId }).catch(() => null)
      if (!traced.has(requestId)) return
      if (answer?.replacedBy) report({ type: 'resent', previousRequestId: requestId, nextRequestId: answer.replacedBy }) // 下次问到状态时接着查新的
      else if (['sent', 'drafted', 'fallback', 'dismissed'].includes(answer?.state)) report({ type: answer.state, requestId })
      else if (answer?.reason === 'unknown-request') report({ type: 'dismissed', requestId }) // 账本里没有了：说不出送到了，便签就不能算发过
    }

    let refreshing = null
    /** 发送权在不在这边、有哪几条说不准。几处一起问只问一次 */
    function refresh() {
      return refreshing ??= read('delivery.status', interrupts && !reminding && inConversation() ? { reminders: 1 } : {}).then(async status => {
        if (!status?.ok) return null
        const entries = status.entries ||= []
        for (const entry of entries) {
          const { requestId } = entry
          const todo = unsaved.get(requestId)
          const answer = todo && await write(todo.action, { requestId, ...todo.more }).catch(() => null)
          if (!answer) continue
          unsaved.delete(requestId)
          if (answer.ok) entry.state = answer.state
          if (todo.from) report({ type: 'resent', previousRequestId: todo.from, nextRequestId: requestId })
        }
        net.set({
          sender: status.isSender !== false || !status.sender,
          uncertain: same(net.get().uncertain, entries.filter(entry => entry.state === 'uncertain')),
        })
        for (const id of [...traced]) if (traced.has(id)) await follow(id, status)
        void remind(status)
        return status
      }).catch(() => null).finally(() => { refreshing = null })
    }
    const same = (old, next) => JSON.stringify(old) === JSON.stringify(next) ? old : next
    async function claim() {
      const result = await write('delivery.claim').catch(() => null)
      if (result?.ok) net.set({ sender: true })
      await refresh()
    }

    const messageOf = (text, send) => ({
      role: 'user', content: [{ type: 'text', text }],
      ...(experimental()['openai/message'] && { _meta: { 'openai/message': { target: 'active', send } } }),
    })
    async function draftMessage(text) {
      if (!net.get().sender) throw Object.assign(new Error(say('notSender')), { code: 'not-sender' })
      if (!canDraft()) throw new Error(say('noDraft'))
      const result = await request('ui/message', messageOf(text, false), { timeout: 15_000 })
      if (result.isError) throw new Error(say('noDraft'))
    }

    // 连接断了、宿主一时忙不过来：可能已经送到了。别的词对上了也不算数，「连接被拒绝」不是用户拒绝，「暂时不支持」不是没有通道
    const TROUBLE = /connection|network|socket|transport|stream|pipe|server|service|session|disconnect|econn|time[ds]?[ -]?out|temporar|unavailable|not available|right now|try again|retry|rate[ -]?limit|too many|busy|连接|連接|連線|网络|網絡|網路|断开|服务|服務|超时|超時|暂时|暫時|稍后|稍後|繁忙|接続|ネットワーク|サーバ|タイムアウト|一時的|соединен|сет[ьи]|сервер|времен/i
    // 明说是用户自己不发。宿主各说各的话，文案对不上的另有 result.isError。光说 aborted、cancelled 的不知道是谁停的，不算
    const REFUSED = new RegExp([
      '(?<![a-z])user(?!name|[ _-]?(?:agent|message|input|prompt|turn|request))[^.:;\\n]{0,40}?(?:cancel|declin|den(?:y|ied)|refus|reject|abort|dismiss)',
      '(?:cancel\\w*|declined|denied|refused|rejected|aborted|dismissed) by (?:the )?user',
      '(?:用户|使用者)[^。；\\n]{0,20}取消|已取消|拒[绝絕絶否]|不同意|却下|取り消|キャンセル',
      'пользовател[^.;\\n]{0,40}?(?:отмен|отклон|отказ)',
    ].join('|'), 'i')
    /** 没交成是哪一种：none 宿主没有这条通道；refused 用户不同意；unsure 说不准。拿不准的都算说不准 */
    function verdict({ code, rpc, refused, message }) {
      if (refused) return 'refused'
      if (code === -32601) return 'none'
      if (!rpc || TROUBLE.test(message)) return 'unsure'
      if (REFUSED.test(message)) return 'refused'
      return /method not found|unknown method|^\W*unsupported\W*$/i.test(message) ||
        /ui\/message/i.test(message) && /unsupported|not (?:supported|implemented)|不支持/i.test(message) ? 'none' : 'unsure'
    }
    // 怕打断才排队的，AI 收尾后没来取，后台会叫这边在对话里提一句。只提醒，不带原文：内容还在队列里，AI 只会拿到一份
    let reminding = false, told = ''
    async function remind({ reminder }) {
      if (!reminder || reminding) return
      const token = reminder.requestIds.join('\n')
      if (token !== told) {
        reminding = true
        try {
          // 迟到的回执也认。没回音的这段时间不向后台要新的，免得提两次
          const { isError } = await request('ui/message', messageOf(say('waiting', { n: reminder.pending }), true), { timeout: SEND_MS + LATE_MS })
          if (isError) throw Object.assign(new Error('rejected'), { rpc: true, refused: true })
        } catch (error) {
          if (verdict(error) === 'unsure') return // 没说提过，后台过一阵会再给一次
          ui.set({ notice: 'waitingRefused' })
        } finally { reminding = false }
        told = token
      }
      await settle('delivery.reminded', token, { requestIds: reminder.requestIds })
    }
    const failed = reason => ({ ok: false, error: TEXT.zh[reason] ? say(reason) : reason })

    /** 这条该怎么交：send 直接发，draft 只放进输入框，'' 不知道是哪个对话、又放不进输入框，不能发 */
    async function pickWay() {
      for (const end = Date.now() + THREAD_MS; !inConversation() && Date.now() < end;) await sleep(30)
      return inConversation() ? 'send' : canDraft() ? 'draft' : ''
    }

    /**
     * 从侧栏点开的整页，有的宿主（Antigravity）规定没有对话，消息发不出去，排队也没人来取。
     * 就把要求连同设计在哪一起复制好，粘到哪个对话都能接着干。
     */
    async function copyOut(text) {
      const { target } = await read('state', { panel: '0', cid: 'studio-copy' }).catch(() => ({}))
      const at = target?.url || (target?.directory || !target?.file ? target?.root : target.file) || auth.workspaceRoot
      const ok = await copyText(text.trimEnd() + '\n\n' + say('copyWhere', { at, root: auth.workspaceRoot }))
      if (!ok) return failed('copyFailed')
      ui.set({ notice: 'copied' })
      return { ok: true, how: 'copied' }
    }

    /** 记账 → 交给宿主 → 按结果了结。回 { ok, how, requestId } 或 { ok: false, error } */
    async function submit({ targetKey, kind, text, items, attachments, fixNoteIds, sourceRev, requestId }) {
      if (ui.get().launcher && !canMessage()) return copyOut(text)
      const way = await pickWay()
      if (!way) return failed('noThread') // 不记账：内容还在画布的输入条里
      const id = requestId || newId()
      const payload = {
        kind: kind || 'prompt', text, attachments: attachmentsOf(attachments, items),
        fixNoteIds: fixNoteIds || [], targetKey: targetKey || null, sourceRev: sourceRev ?? null,
      }
      let begun
      try { begun = await write('delivery.begin', { requestId: id, payload }) } catch { return failed('offline') }
      if (!begun?.ok) {
        if (begun?.reason === 'not-sender') { net.set({ sender: false }); return failed('notSender') }
        return failed(begun?.reason || begun?.error || 'offline')
      }
      // 之前登记过的：看它到了哪一步，绝不自己再交一次。登记了又说不准交没交过的，转成「不明」让用户定
      if (!begun.proceed) {
        // 在别的画布里重发过了：再交一次就是两份，盯着新的那条就行
        if (begun.replacedBy) { void refresh(); return { ok: true, how: 'unsure', requestId: begun.replacedBy, deduped: true } }
        if (begun.state === 'dismissed') return submit({ targetKey, kind, text, items, attachments, fixNoteIds, sourceRev, requestId: newId() })
        if (begun.state === 'pending' && !handed.has(id)) await settle('delivery.uncertain', id)
        void refresh()
        return { ok: true, how: { sent: 'sent', drafted: 'drafted', fallback: 'queued' }[begun.state] || 'unsure', requestId: id, deduped: true }
      }
      const done = await handOver(id, text, way, begun.busy)
      if (done.how !== 'refused' && done.how !== 'draftFailed') return done
      // 用户自己点了不发，或者没能放进输入框：别转进队列又被取走，内容退回画布的输入条
      await settle('delivery.uncertain', id)
      await settle('delivery.dismiss', id)
      return failed(done.how)
    }

    /** 登记过的一条真的交给宿主。用户不同意、没放进输入框的不在这里了结：第一次发和重发，内容留在不同的地方 */
    async function handOver(id, text, way, busy) {
      let error = null, late = null
      // 直接发会打断 AI 手上的活的，先排队，它做完一步就会看到
      // 后台没说忙不忙（升级时还没换掉的旧后台）的也当它忙
      const hold = canMessage() && interrupts && busy !== false
      if (!canMessage() || hold) error = Object.assign(new Error('unsupported'), { code: -32601 })
      else {
        handed.add(id)
        late = request('ui/message', messageOf(text, way === 'send'), { timeout: SEND_MS + LATE_MS })
          .then(result => { if (result.isError) throw Object.assign(new Error('rejected'), { rpc: true, refused: true }) })
        const clear = () => handed.delete(id)
        late.then(clear, clear)
        error = await Promise.race([late.then(() => null, e => e), sleep(SEND_MS).then(() => Object.assign(new Error('timeout'), { timeout: true }))])
      }
      const doneMore = way === 'draft' ? { drafted: true } : undefined
      if (!error) {
        void settle('delivery.complete', id, doneMore)
        void setContext(null)
        report({ type: way === 'send' ? 'sent' : 'drafted', requestId: id })
        return { ok: true, how: way === 'send' ? 'sent' : 'drafted', requestId: id }
      }
      const why = verdict(error)
      if (why === 'refused') return { ok: false, how: 'refused' }
      // 迟到的回执：确认送到了，就不用再问用户。这期间已经重发、放弃了的，账本不会再改，也就不报。
      // 说没收、用户不同意的，绝不能记成送到了：那条还留在顶上，要重发还是不要由用户定
      const awaitLate = () => {
        if (error.timeout) late.then(async () => {
          const saved = await settle('delivery.complete', id, doneMore)
          if (saved?.ok !== false) report({ type: way === 'send' ? 'sent' : 'drafted', requestId: id })
          await refresh()
        }, async e => {
          await refresh()
          if (verdict(e) === 'refused' && net.get().uncertain.some(entry => entry.requestId === id)) ui.set({ notice: 'resendRefused' })
        })
      }
      // 本来只想放进输入框、由用户看着发的，绝不转进队列：那等于没问过用户就交给了 AI
      if (way === 'draft') {
        awaitLate()
        return { ok: false, how: 'draftFailed' }
      }
      if (why === 'none') {
        const moved = await settle('delivery.fail', id, hold ? { held: true } : undefined)
        void refresh()
        if (moved?.ok) {
          outboxOf(auth.sessionId).submitted(moved.outbox, { text })
          report({ type: 'fallback', requestId: id })
          // 旧后台不会叫这边提醒，只能请用户说一声
          const notice = hold && busy === undefined ? 'waitingRefused' : ''
          if (notice) ui.set({ notice })
          return { ok: true, how: 'queued', requestId: id, notice }
        }
        return moved ? failed(String(moved.reason || 'offline').replace(/^outbox-/, '')) : { ok: true, how: 'unsure', requestId: id }
      }
      await settle('delivery.uncertain', id)
      void refresh()
      awaitLate()
      return { ok: true, how: 'unsure', requestId: id }
    }

    // 三次都没写成的，等连上了补这一笔。说「没收」时不能补成「没收」：可能早就转进队列了
    const AFTERWARDS = { 'delivery.complete': 'delivery.complete', 'delivery.uncertain': 'delivery.uncertain', 'delivery.fail': 'delivery.uncertain' }
    /** 了结一条。没写成就再试两次，还不成就记着，下次问到状态时补上 */
    async function settle(action, requestId, more) {
      for (let i = 0; i < 3; i++) {
        try {
          const answer = await write(action, { requestId, ...more })
          unsaved.delete(requestId)
          return answer
        } catch { await sleep(400 * (i + 1)) }
      }
      if (AFTERWARDS[action]) unsaved.set(requestId, { action: AFTERWARDS[action], ...(action === 'delivery.complete' && more && { more }) })
      return null
    }

    /** 说不准发没发出去的那条：重发（用户点的，换新的请求号）或者不要了 */
    async function resolveUnsure(entry, again) {
      if (net.get().busy) return
      net.set({ busy: entry.requestId })
      try {
        if (again) await resend(entry.requestId)
        else if ((await settle('delivery.dismiss', entry.requestId))?.ok) report({ type: 'dismissed', requestId: entry.requestId })
        await refresh()
      } finally { net.set({ busy: '' }) }
    }

    /** 旧的作废、新的登记是账本里的同一笔。没办成的，旧的那条原样留着 */
    async function resend(previousRequestId) {
      const way = await pickWay()
      if (!way) return ui.set({ notice: 'noThread' })
      const nextRequestId = newId()
      const moved = await settle('delivery.resend', previousRequestId, { nextRequestId })
      if (moved?.ok !== true) {
        // 办成了、回包丢了：新的那条停在「在途」，连上后改成「不明」接着问用户
        if (!moved) unsaved.set(nextRequestId, { action: 'delivery.uncertain', from: previousRequestId })
        if (moved?.reason === 'not-sender') net.set({ sender: false })
        else if (!moved?.state) ui.set({ notice: 'resendFailed' }) // 带 state 的是已经有了下文，刷新就收掉
        return
      }
      report({ type: 'resent', previousRequestId, nextRequestId: moved.requestId })
      if (!moved.proceed) {
        if (moved.state === 'pending' && !handed.has(moved.requestId)) await settle('delivery.uncertain', moved.requestId)
        return
      }
      const done = await handOver(moved.requestId, moved.payload.text, way, moved.busy)
      if (done.how === 'queued') return ui.set({ notice: done.notice || 'queued' })
      if (done.ok) return
      // 画布里已经没有这份草稿了，不能作废：留在顶上，改了主意还能再发
      await settle('delivery.uncertain', moved.requestId)
      ui.set({ notice: done.how === 'refused' ? 'resendRefused' : 'resendFailed' })
    }

    // ── 选中的内容跟着用户下一条消息走 ──
    let contextWant = null, contextHas = false, contextBusy = false
    async function setContext(value) {
      contextWant = { value }
      if (contextBusy || !host.capabilities.updateModelContext) return
      contextBusy = true
      while (contextWant) {
        const { value: next } = contextWant
        contextWant = null
        if (!next && !contextHas) continue
        const item = next && { type: 'text', text: next.text, _meta: { 'openai/title': next.title, 'openai/group': { title: next.group } } }
        const params = next
          ? { content: [item], ...(host.capabilities.updateModelContext.structuredContent && { structuredContent: { designStudio: next.data } }) }
          : { content: [] }
        try { await request('ui/update-model-context', params, { timeout: 10_000 }); contextHas = !!next } catch { /* 宿主不收就算了，点「加入对话」照样能带过去 */ }
      }
      contextBusy = false
    }

    // ── 链接、文件 ──
    let lastLink = { url: '', at: 0 }
    function openExternal(value) {
      let url
      try { url = new URL(value) } catch { return }
      if (!/^https?:$/.test(url.protocol)) return
      if (lastLink.url === url.href && Date.now() - lastLink.at < 1000 || Date.now() - lastLink.at < 300) return // 页面脚本也能发，别让它连着开
      lastLink = { url: url.href, at: Date.now() }
      if (host.capabilities.openLinks) request('ui/open-link', { url: url.href }).catch(() => {})
      else window.open(url.href, '_blank', 'noopener,noreferrer')
    }
    document.addEventListener('click', event => {
      const link = event.target.closest?.('a[href]')
      if (!link || event.defaultPrevented || !/^https?:/i.test(link.getAttribute('href'))) return
      event.preventDefault()
      openExternal(link.href)
    })
    const openFile = path => request('openai/files/open', { path }, { timeout: 15_000 })

    // ── 后台浏览器的画面 ──
    const liveCall = async (run) => {
      const data = await run()
      return typeof data?.ok === 'boolean' ? data : { ok: false, code: 'internal' }
    }
    const live = {
      start: params => { liveOn = true; return liveCall(() => write('live.start', params)) },
      frame: params => liveCall(() => read('live.frame', params)),
      input: params => liveCall(() => write('live.input', params)),
    }

    let beat = 0, beating = false
    function pulse() {
      setTimeout(async () => {
        if (!document.hidden && ui.get().phase === 'ready') {
          await refresh()
          if (++beat % 8 === 0) await checkAssets()
        }
        pulse()
      }, PULSE_MS)
    }
    // 藏着的时候不问；露出来马上问一次，别让人对着过时的「能发送」点
    // 素材也看一眼：藏着的时候别的画布可能换过设计，凭证就作废了
    const back = () => { if (!document.hidden && ui.get().phase === 'ready') { void refresh(); void checkAssets() } }
    document.addEventListener('visibilitychange', back)
    window.addEventListener('focus', back)
    window.addEventListener('resize', () => takeContext({}))

    /** 宿主没照规范说清楚的地方。都是读过它们的实现才加的，别按名字猜 */
    function adapt(info, context) {
      // Grok Build 桌面版（原 Cursor）3.36 收 ui/message，却没声明。AI 正忙时它会先停掉再发。
      // 它也收 update-model-context，但清不掉，选过的会一直挂在后面的消息上，所以不用
      if (context?.userAgent === 'cursor' || /^(?:cursor|grok build)\b/i.test(info?.name || '')) {
        host.capabilities.message ??= {}
        interrupts = true
      }
      if (/antigravity/i.test(info?.name || '') || Object.keys(context || {}).some(key => key.startsWith('com.google.antigravity/'))) atOnce = 4
    }
    const openWindow = () => write('window.open').then(done => ui.set({ notice: done?.ok ? 'windowOpened' : 'windowFailed' }), () => ui.set({ notice: 'windowFailed' }))

    let greeted = false
    /** 宿主只认一次握手。从首页打开设计还会走到这里，那时只问后台，宿主后来报的（主题、输入条占哪一块）都留着 */
    async function greet() {
      if (greeted) return
      const answer = await request('ui/initialize', {
        protocolVersion: '2026-01-26',
        appInfo: { name: 'design-studio', version: String(boot.version || '') },
        appCapabilities: { availableDisplayModes: ['inline', 'fullscreen'] },
      }, { timeout: 15_000 })
      greeted = true
      host = { capabilities: { ...answer.hostCapabilities }, context: {} }
      adapt(answer.hostInfo, answer.hostContext)
      takeContext(answer.hostContext || {})
      post({ method: 'ui/notifications/initialized' })
    }

    async function connectApp() {
      try {
        await greet()
        // 启动数据里可能已经有了，以后台现在说的为准
        const now = await callTool('studio_read', { route: 'capabilities', query: {} })
        if (!now.ok) return { reason: now.data?.error === 'canvas-workspace-ambiguous' && now.data.launcher ? 'choose' : now.data?.error === 'canvas-workspace-ambiguous' ? 'expired' : now.status === 401 || now.status === 403 ? 'expired' : 'offline' }
        const origin = now.data.assetOrigin || boot.assetOrigin || ''
        const [reachable] = await Promise.all([origin ? probe(origin) : false, claim()])
        if (origin && !reachable) ui.set({ notice: 'slowAssets' })
        if (!beating) pulse()
        beating = true
        return {
          launcher: now.data.launcher === true,
          sessionId: now.data.sessionId || boot.sessionId, workspaceRoot: now.data.workspaceRoot || boot.workspaceRoot || '',
          capabilities: { ...boot.capabilities, ...now.data.capabilities },
        }
      } catch (error) {
        console.error('[design-studio]', error)
        return { reason: error.stale ? 'expired' : 'offline' }
      }
    }

    /** 首页要的几样。失败抛出后台说的原因 */
    const launch = async (route, params, post, options) => {
      const { ok, data } = await callTool(post ? 'studio_write' : 'studio_read', { route: 'launch.' + route, [post ? 'body' : 'query']: params || {} }, options)
      if (!ok) throw new Error(data?.message || data?.error || 'offline')
      return data
    }

    return {
      launch, api, fetch: fetchApi, connect: connectApp, refresh, claim, submit, resolveUnsure, expand, openWindow, net,
      /** 只有原生画布才有的那部分 standaloneHost */
      extras: () => ({
        frameMode: 'srcdoc', sendsNow: true, live,
        assetBase, useAssetEpoch: () => useStore(net).epoch, useCanSend: () => useStore(net).sender,
        draftMessage, setContext, openExternal, onDelivery, traceDelivery,
        ...(experimental()['openai/files'] && { openFile }),
      }),
    }
  })()
  const newId = () => crypto.randomUUID?.() || Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('')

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

  /** 和 lib/drop-folder.js 是同一段（测试里比对）：拖进来的文件夹，一个个文件读出来 */
  async function readDropFolder(folder) {
    const files = []
    let bytes = 0
    async function visit(dir, prefix) {
      const reader = dir.createReader()
      for (;;) {
        const batch = await new Promise((resolve, reject) => reader.readEntries(resolve, reject))
        if (!batch.length) break
        for (const entry of batch) {
          if (entry.name.startsWith('.') || entry.name === 'node_modules') continue
          const path = prefix + entry.name
          if (entry.isDirectory) await visit(entry, path + '/')
          else {
            const file = await new Promise((resolve, reject) => entry.file(resolve, reject))
            bytes += file.size
            if (files.length >= 1024 || bytes > 32 * 1024 * 1024) throw new Error('1024 files / 32 MB')
            files.push({ path, file })
          }
        }
      }
    }
    await visit(folder, '')
    return files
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

  // 原生画布的 client.js 就在这一页里，排在这段脚本后面：先把接的地方摆好
  const inlineClient = boot && new Promise(resolve => { window.__ModuleLoader__ = { load: resolve } })

  let client
  const loadClient = () => client ??= installClient().catch(error => { client = undefined; throw error })
  async function installClient() {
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
    const mount = ({ id, factory }) => {
      if (id !== 'dsh-design-studio') throw new Error('Unexpected module ' + id)
      factory(name => (name === 'react' ? clientReact : null)).apply(ctx)
      if (!tabSlot) throw new Error('Canvas was not registered')
      return tabSlot
    }
    if (boot) return inlineClient.then(mount)
    return new Promise((resolve, reject) => {
      window.__ModuleLoader__ = {
        load(module) { try { resolve(mount(module)) } catch (error) { reject(error) } },
      }
      const script = document.createElement('script')
      script.src = '/standalone/web/client.js'
      script.onerror = () => reject(new Error('client.js'))
      document.head.append(script)
    })
  }

  async function open(credentials) {
    ui.set({ phase: 'boot', notice: '', expired: false })
    const { reason, capabilities, launcher = false, ...next } = await (boot ? native.connect() : connect(credentials))
    // 从侧栏点开的，没有对话、也没说是哪个项目：由用户自己选
    if (reason === 'choose') return ui.set({ phase: 'launch', tab: null, launcher: true })
    if (reason) return ui.set({ phase: 'gate', reason, detail: '' })
    auth = next
    // 先把令牌接进 fetch，再装画布：第一次问状态就带着令牌
    window.fetch = boot ? native.fetch : authorizedFetch
    if (inPane()) void holdPane()
    const standaloneHost = Object.freeze({
      capabilities: Object.freeze({ ...capabilities }),
      workspaceRoot: auth.workspaceRoot,
      leaveGuards,
      frameMode: 'native', // 这一页和预览服务器在同一台电脑上，直接嵌
      submitDraft: boot ? native.submit : submitDraft,
      cancelTask,
      copyText,
      useOutboxStatus: sessionId => {
        const box = outboxOf(sessionId)
        return React.useSyncExternalStore(box.subscribe, box.get)
      },
      resolveMediaUrl,
      fetchBlobUrl: async (value, { signal } = {}) => {
        const target = privateUrl(value)
        return target ? blobUrl(await privateBlob(target.href, signal)) : String(value)
      },
      grantUrl,
      readDropFolder,
      ...(boot && native.extras()),
    })
    try {
      const { options, Component } = await loadClient()
      const props = { ...options.inject(auth.sessionId), sessionId: auth.sessionId, standaloneHost }
      const name = auth.workspaceRoot.split(/[\\/]/).filter(Boolean).pop()
      if (name) document.title = name + ' | Design Studio'
      ui.set({ phase: 'ready', tab: { Component, props }, workspaceRoot: auth.workspaceRoot, launcher })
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
      if (inPane()) void holdPane()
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
      reason === 'broken' ? h('p', null, detail) : boot || inPane() ? h('p', null, say(reason === 'expired' ? 'appExpiredD' : 'appOfflineD'))
        : h(React.Fragment, null, h('p', null, say(reason + 'D')), h('code', null, 'design-studio ui')),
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

  const ago = at => {
    const minutes = Math.round((at - Date.now()) / 60_000), hours = Math.round(minutes / 60), days = Math.round(hours / 24)
    const format = new Intl.RelativeTimeFormat(document.documentElement.lang, { numeric: 'auto' })
    return Math.abs(minutes) < 60 ? format.format(minutes, 'minute') : Math.abs(hours) < 24 ? format.format(hours, 'hour')
      : Math.abs(days) < 30 ? format.format(days, 'day') : new Date(at).toLocaleDateString(document.documentElement.lang)
  }
  const covers = new Map() // 作品 → 最新的封面，退回首页时不用再取
  function Cover({ design }) {
    const had = covers.get(design.id)
    const [src, setSrc] = React.useState(had?.updated === design.updated ? had.src : '')
    const box = React.useRef(null)
    React.useEffect(() => {
      if (src) return undefined
      let gone = false
      // 滑到跟前才取，作品多也不会一口气全截一遍
      const seen = new IntersectionObserver(rows => {
        if (!rows.some(row => row.isIntersecting)) return
        seen.disconnect()
        native.launch('thumb', { id: design.id }).then(({ contentType, data }) => {
          if (!data) return
          const src = `data:${contentType};base64,${data}`
          covers.set(design.id, { updated: design.updated, src })
          if (!gone) setSrc(src)
        }, () => {}) // 没截出来就留着底色
      }, { rootMargin: '200px' })
      seen.observe(box.current)
      return () => { gone = true; seen.disconnect() }
    }, [])
    return h('span', { ref: box, className: 'ds-cover', 'aria-hidden': true }, src ? h('img', { src, alt: '', className: /^(?:app|miniprogram)$/.test(design.kind) ? 'tall' : undefined }) : icon('M4 5h16v14H4z', 'M4 9h16'))
  }

  /** 从宿主侧栏点开的首页：挑一个设计、新建、打开文件夹。选完就是平常的画布 */
  function Launcher() {
    const [designs, setDesigns] = React.useState(null)
    const [busy, setBusy] = React.useState('') // 正在打开的那个：作品编号 | new | folder
    const [error, setError] = React.useState('')
    const [lost, setLost] = React.useState('') // 列表没取到：为什么
    const here = React.useRef(true)
    const asked = React.useRef({ last: 0, shown: 0 }) // 问了几回、显示的是第几回的：慢的那回后到，别盖住新的
    const load = () => {
      const turn = ++asked.current.last
      return native.launch('list').then(({ designs }) => {
        if (!here.current || turn < asked.current.shown) return
        asked.current.shown = turn
        setDesigns(designs)
        setLost('')
      }, failure => { if (here.current) setLost(failure.message) })
    }
    React.useEffect(() => {
      here.current = true
      void load()
      const back = () => { if (!document.hidden) void load() }
      document.addEventListener('visibilitychange', back)
      // 有的宿主切走再切回来不说一声，AI 在别处新做的设计也要自己冒出来
      const timer = setInterval(back, 5000)
      return () => { here.current = false; clearInterval(timer); document.removeEventListener('visibilitychange', back) }
    }, [])
    const run = (name, work) => async () => {
      if (busy) return
      setBusy(name)
      setError('')
      try { if (await work() !== false) return await open(first) } catch (failure) {
        if (here.current) setError({ 'folder-dialog-unavailable': say('launchNoFolder'), 'folder-dialog-open': say('launchPickOpen'), 'not-a-project': say('launchBadFolder'), 'daemon-outdated': say('launchOld'), offline: say('offlineT') }[failure.message] || say('launchFailed', { msg: failure.message }))
      }
      if (here.current) setBusy('')
    }
    const start = body => native.launch('open', { lang: langOf(), ...body }, true)
    const folder = async () => {
      const { token } = await native.launch('pick', { lang: langOf() }, true)
      for (;;) {
        const { state, error: why } = await native.launch('picked', { token })
        if (!here.current || state === 'cancelled') return false
        if (state === 'failed') throw new Error(why)
        if (state === 'chosen') return start({ token })
      }
    }
    return h('main', { className: 'ds-launch' },
      h('header', null,
        h('div', null, h('h1', null, say('launchT')), h('p', null, say('launchD'))),
        h('div', { className: 'ds-launch-do' },
          h('button', { type: 'button', 'aria-disabled': !!busy, onClick: run('folder', folder) }, say(busy === 'folder' ? 'launchPicking' : 'launchFolder')),
          h('button', { type: 'button', className: 'main', 'aria-disabled': !!busy, onClick: run('new', () => start({ create: true })) }, say('launchNew')))),
      error ? h('p', { className: 'ds-launch-error', role: 'alert' }, error) : null,
      // 列表已经在了就留着：自动刷新偶尔失败一次不打断人，真连不上时点哪个都会说
      lost && !designs ? h('div', { className: 'ds-launch-empty', role: 'alert' }, h('h2', null, say(lost === 'daemon-outdated' ? 'launchOld' : 'offlineT')), lost === 'daemon-outdated' ? null : h('p', null, say('appOfflineD')),
        h('button', { type: 'button', onClick: () => { setLost(''); void load() } }, say('retry')))
        : !designs ? h('p', { className: 'ds-launch-empty', role: 'status' }, say('launchLoading'))
        : !designs.length ? h('div', { className: 'ds-launch-empty' }, h('h2', null, say('launchEmptyT')), h('p', null, say('launchEmptyD')))
          : h('ul', null, designs.map(design => h('li', { key: design.id },
            h('button', { type: 'button', 'aria-disabled': !!busy, 'aria-busy': busy === design.id || undefined, onClick: run(design.id, () => start({ id: design.id })) },
              h(Cover, { key: design.updated, design }),
              h('strong', null, design.title),
              h('small', null, [design.project !== design.title && design.project, say(design.screens === 1 ? 'launchScreen' : 'launchScreens', { n: design.screens }), ago(design.updated)].filter(Boolean).flatMap((text, i) => [i ? ' ' : null, h('span', { key: i }, text)])))))))
  }
  let leaving = false
  // 画布里有没保存的改动时先问一声，点了「放弃改动」再来走一遍
  const leaveGuards = new Set()
  const goHome = () => { if (![...leaveGuards].some(hold => hold(leaveDesign))) void leaveDesign() }
  async function leaveDesign() {
    if (leaving) return
    leaving = true
    try {
      await native.launch('home', {}, true)
      document.title = 'Design Studio'
      ui.set({ phase: 'launch', tab: null, notice: '', expired: false })
    } catch { ui.set({ notice: 'offlineT' }) } finally { leaving = false }
  }

  /** 原生画布顶上的几条：只在有事时出来。外观、语言跟着宿主，不放工具栏 */
  function NativeBars({ ready, launcher, name }) {
    const { sender, uncertain, busy } = useStore(native.net)
    const { inline, canExpand } = useStore(look)
    const entry = uncertain[0]
    const button = (label, onClick, quiet) => h('button', { type: 'button', className: quiet ? 'quiet' : undefined, disabled: !!busy, onClick }, say(label))
    return h(React.Fragment, null,
      ready && launcher ? h('nav', { className: 'ds-crumb', 'aria-label': 'Design Studio' }, h('button', { type: 'button', onClick: goHome }, icon('M15 6l-6 6l6 6'), say('launchAll')), h('span', { title: name }, name),
        inline && !canExpand ? h('button', { type: 'button', className: 'end', onClick: native.openWindow }, say('window')) : null) : null,
      inline && canExpand ? h('div', { className: 'ds-notice calm' }, h('span', null, 'Design Studio'), button('fullscreen', native.expand)) : null,
      ready && !launcher && inline && !canExpand ? h('div', { className: 'ds-notice calm' }, h('span', null, 'Design Studio'), button('window', native.openWindow)) : null,
      ready && !sender ? h('div', { className: 'ds-notice calm', role: 'status' }, h('span', null, say('readonly')), button('takeOver', native.claim, true)) : null,
      ready && sender && entry ? h('div', { className: 'ds-notice', role: 'status' },
        h('span', { title: entry.text }, say('unsure', { text: String(entry.text || '').trim().split('\n')[0].slice(0, 60) })),
        button('resend', () => native.resolveUnsure(entry, true)), button('forget', () => native.resolveUnsure(entry, false), true)) : null)
  }

  const first = boot ? {} : takeHash()
  function Shell() {
    const state = useStore(ui)
    const { phase, reason, detail, expired, notice, tab: canvas } = state
    useStore(look)
    return h('div', { className: 'ds-shell' },
      boot ? h(NativeBars, { ready: phase === 'ready', launcher: state.launcher, name: state.workspaceRoot.split(/[\\/]/).filter(Boolean).pop() }) : inPane() ? null : h(Bar, state),
      phase === 'ready' && expired ? h('div', { className: 'ds-expired', role: 'alert' }, h('span', null, say(boot || inPane() ? 'appExpiredBar' : 'expiredBar')),
        h('button', { type: 'button', onClick: () => { window.fetch('/standalone/api/capabilities').catch(() => {}) } }, say('retry'))) : null,
      phase === 'ready' && notice ? h('div', { className: 'ds-notice', role: 'alert' }, h('span', null, say(notice)),
        h('button', { type: 'button', onClick: () => ui.set({ notice: '' }) }, say('dismiss'))) : null,
      h('div', { className: 'ds-canvas' },
        // 语言变了 lang 跟着变，画布重画一遍文案，不重挂
        phase === 'ready' ? h(Guard, null, h(canvas.Component, { ...canvas.props, key: canvas.props.sessionId, lang: langOf() }))
          : phase === 'launch' ? h(Launcher)
          : phase === 'gate' ? h(Gate, { reason, detail, onRetry: () => (reason === 'broken' ? location.reload() : open(first)) }) : null))
  }

  ReactDOM.createRoot(document.getElementById('ds-root')).render(h(Shell))
  open(first)
})()
