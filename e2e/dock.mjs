import fs from 'node:fs'
import path from 'node:path'

// 底栏统一（11-29）：底下一排（版本、工具条、缩放、生成中胶囊）和输入条同高同圆角、左右对齐、上下间距一样；
// 工具条任何宽度只排一行，放不下时进「窄栏」：版本、缩放挪进顶栏「⋯」，工具条撑满整排
export async function dockChecks({ lang, dir, html, say, page, until, check, shot, pane, sleep, finish, full, clickElement, inPage, clickIn, enter, insert, pressKey }) {
  const en = lang === 'en'
  const q = sel => 'document.querySelector(' + JSON.stringify(sel) + ')'
  const wait = async (expr, ms = 6000) => {
    if (!await until('!!(' + expr + ')', ms)) throw Error('Timed out waiting for ' + expr + ' — ' + await page("document.querySelector('.ddp')?.innerText.slice(-700) || document.body.innerText.slice(-400)"))
  }
  const click = async sel => { await wait(q(sel)); await clickElement(q(sel)) }
  const snap = async id => { await sleep(300); await shot('dock-' + lang + '-' + id, await page(pane)) }
  const width = async n => {
    await page(q('.ddp-stage') + ".closest('.ddp').style.maxWidth='" + n + "px'")
    await wait(q('.ddp-stage') + ".closest('.ddp').clientWidth===" + n)
    await sleep(450)
  }
  const barH = w => w <= 480 ? 44 : 48
  // 量底栏：看得见的几块（display 不是 none、有宽）各自的框、圆角；输入条的框；工具按钮是不是一行
  const geometry = `(() => {
    const stage = document.querySelector('.ddp-stage'), root = stage.closest('.ddp'), sb = stage.getBoundingClientRect()
    const shown = el => !!el && getComputedStyle(el).display !== 'none' && getComputedStyle(el).visibility !== 'hidden' && el.offsetWidth > 0
    const box = el => { const r = el.getBoundingClientRect(); return { l:r.left - sb.left, r:r.right - sb.left, t:r.top - sb.top, b:r.bottom - sb.top, w:r.width, h:r.height, rad:parseFloat(getComputedStyle(el).borderTopLeftRadius) } }
    const cap = stage.querySelector('.ddp-busy.dd-cap:not(.out)')
    const dock = stage.querySelector('.ddp-dock:not(.dd-mode)'), mode = stage.querySelector('.dd-pres:not(.out)>.dd-mode')
    const ver = stage.querySelector('.dd-mini'), zoom = stage.querySelector('.ddp-zoom'), fc = root.querySelector('.ddp-floatchat')
    const row = [ver, cap ? cap : mode || dock, zoom].filter(shown)
    const buttons = dock ? [...dock.querySelectorAll(':scope>button')] : []
    const tops = buttons.map(b => Math.round(b.getBoundingClientRect().top))
    const small = cap?.querySelector('.txt small')
    return { w:root.clientWidth, row:row.map(el => ({ cls:el.className.split(' ').slice(0, 3).join(' '), ...box(el) })),
      ver:shown(ver), zoom:shown(zoom), zoomEl:!!zoom, fc:fc && shown(fc) ? box(fc) : null,
      dock:dock ? { ...box(dock), away:dock.classList.contains('away'), rows:new Set(tops).size, n:buttons.length,
        inside:buttons.every(b => { const r = b.getBoundingClientRect(), d = dock.getBoundingClientRect(); return r.width > 0 && r.left >= d.left - .5 && r.right <= d.right + .5 }) } : null,
      cap:cap ? { ...box(cap), small:small ? { text:small.textContent, title:small.title, lines:Math.round(small.getBoundingClientRect().height / parseFloat(getComputedStyle(small).lineHeight || 15)), clip:small.scrollWidth > small.clientWidth + 1 && getComputedStyle(small).textOverflow !== 'ellipsis' } : null } : null }
  })()`
  const near = (a, b, d = 1.01) => Math.abs(a - b) <= d
  // 一排：同高、同圆角、互不相叠、都在台子里；输入条和这一排左右对齐、上下隔 8
  const checkRow = async (label, opts = {}) => {
    const g = await page(geometry)
    const h = barH(g.w), row = g.row
    const sameH = row.length > 0 && row.every(b => near(b.h, h))
    const sameR = row.length > 0 && row.every(b => near(b.rad, row[0].rad)) && (!g.fc || near(g.fc.rad, row[0].rad))
    const sorted = [...row].sort((a, b) => a.l - b.l)
    const apart = sorted.every((b, i) => !i || b.l >= sorted[i - 1].r - .5) && sorted.every(b => b.l >= -.5 && b.r <= g.w + .5)
    const left = sorted[0], right = sorted[sorted.length - 1]
    const narrow = !g.ver
    const fcOk = !g.fc || (near(g.fc.h, h) && near(g.fc.l, left.l) && (!(g.zoom || narrow) || near(g.fc.r, right.r)) && near(left.t - g.fc.b, 8))
    const oneRow = !g.dock || g.dock.away || (g.dock.rows === 1 && g.dock.inside)
    const ok = sameH && sameR && apart && fcOk && oneRow && (opts.extra ? opts.extra(g) : true)
    check(lang + ' 底栏 ' + label + '：同高 ' + h + '、同圆角、不相叠、输入条左右对齐且隔 8、工具一行', ok, JSON.stringify({ sameH, sameR, apart, fcOk, oneRow, g }))
    return g
  }
  const menuBtn = '.dd-cvbar .dd-actions-menu>[aria-haspopup]'
  const menuItems = () => page(`[...${liveMenu}.children].map(x => (x.querySelector('span')?.textContent || x.textContent).trim() + (x.querySelector('em') ? '|' + x.querySelector('em').textContent : ''))`)
  // 刚关上的菜单还在退场（.dd-pres.out 里），不算开着
  const liveMenu = "[...document.querySelectorAll('.dd-cvbar .dd-actions-menu .ddp-menu')].find(m => !m.closest('.dd-pres.out'))"
  const openMore = async () => {
    if (!await page('!!' + liveMenu)) {
      await until("!document.querySelector('.dd-cvbar .dd-actions-menu .ddp-menu')", 2000)
      await click(menuBtn)
    }
    await wait(liveMenu)
    await until('!' + liveMenu + ".getAnimations().some(a => a.playState === 'running')", 2000) // 等菜单展开动画走完再点
  }
  const menuClick = async name => {
    await openMore()
    const sel = `[...${liveMenu}.querySelectorAll('button')].find(b => b.querySelector('span')?.textContent.trim() === ${JSON.stringify(name)})`
    await wait(sel)
    await clickElement(sel)
  }
  const T = en
    ? { history:'Versions', zoomIn:'Zoom in', demo:'Present', look:'Design theme', text:'Text' }
    : { history:'版本', zoomIn:'放大', demo:'演示', look:'整套主题', text:'文字' }
  const first = path.join(dir, 'round5-first-' + lang) // 假模型把首屏写在这里（和第 5 轮共用）
  fs.mkdirSync(first, { recursive:true })
  const tokens = fs.readFileSync(path.join(dir, 'coffee-app', 'tokens.css'))
  fs.writeFileSync(path.join(first, 'tokens.css'), tokens)
  const widths = [900, 650, 480, 400, 350, 320]

  // ① 生成中：胶囊就是工具条的忙碌态，同高同圆角；窄栏撑满整排；小字一行
  const staleOn = () => page("(() => { if (!window.__dkNow) { const n = Date.now; window.__dkNow = n; Date.now = () => n() + 35000 } return true })()")
  const staleOff = () => page("(() => { if (window.__dkNow) { Date.now = window.__dkNow; delete window.__dkNow } return true })()")
  await say('ROUND5-FIRST-' + lang)
  try {
    await wait(q('.ddp-stage .dd-cap:not(.done)') + ' && ' + q('.ddp-dock.away') + ' && ' + q('iframe.cur[src*="home.html"]'), 12000)
    await full(true)
    for (const w of widths) {
      await width(w)
      await checkRow('生成中 ' + w + 'px', { extra: g => !!g.cap && !!g.cap.small && g.cap.small.lines === 1 && !g.cap.small.clip && (g.ver || (g.fc && near(g.cap.l, g.fc.l) && near(g.cap.r, g.fc.r))) })
      await snap('busy-' + w)
    }
    await staleOn()
    try {
      for (const w of [650, 350, 320]) {
        await width(w)
        const idle = en ? /^No progress for \d+:\d\d$/ : /^\d+:\d\d 没有新进展$/
        await until('(' + idle + ").test(document.querySelector('.dd-cap:not(.done) .txt small')?.textContent || '')", 4000)
        const g = await checkRow('卡住 30 秒 ' + w + 'px', { extra: g => !!g.cap?.small && idle.test(g.cap.small.text) && /\d+:\d\d/.test(g.cap.small.title) && g.cap.small.lines === 1 })
        void g
        await snap('stale-' + w)
      }
    } finally { await staleOff() }
  } finally { finish() }
  await wait(q('.dd-cap.done'))
  await wait('!' + q('.ddp-dock.away'), 12000)

  // ② 平时：画布（有缩放）各宽度一排；窄栏时版本、缩放进顶栏「⋯」
  let narrowSeen = false
  for (const w of widths) {
    await width(w)
    const g = await checkRow('画布 ' + w + 'px', { zoom:true, extra: g => g.ver || (g.fc && g.dock && near(g.dock.l, g.fc.l) && near(g.dock.r, g.fc.r) && !g.zoom) })
    await snap('idle-' + w)
    if (w === 320 || w === 400) {
      const topWhere = await page(`(() => {
        const w = document.querySelector('.dd-cvbar .dd-where'), a = w?.querySelector('.ddp-addr'), lb = a?.querySelector('.lb2')
        if (!w || !a) return null
        const wr = w.getBoundingClientRect(), ar = a.getBoundingClientRect()
        return { aw:ar.width, inside:ar.left >= wr.left - .5 && ar.right <= wr.right + .5, hit:a.contains(document.elementFromPoint(ar.left + ar.width / 2, ar.top + ar.height / 2)),
          lbHidden:!lb || getComputedStyle(lb).display === 'none' }
      })()`)
      check(lang + ' 窄栏 ' + w + 'px：顶栏切屏下拉按钮完整可点、屏名不竖切', !!topWhere && topWhere.aw >= 20 && topWhere.inside && topWhere.hit && topWhere.lbHidden, JSON.stringify(topWhere))
    }
    if (!g.ver) {
      narrowSeen = true
      await openMore()
      const items = await menuItems()
      const zoomItem = items.find(x => x.startsWith(T.zoomIn))
      check(lang + ' 窄栏 ' + w + 'px：顶栏「⋯」里有版本和缩放（带当前百分比）', items.includes(T.history) && !!zoomItem && items.some(x => /\d+%/.test(x)), JSON.stringify(items))
      await snap('more-' + w)
      const pct = () => page(`(() => { const z = document.querySelector('.ddp-zoom'); return z ? parseInt(z.textContent) : 0 })()`)
      const before = await pct()
      await menuClick(T.zoomIn)
      check(lang + ' 窄栏 ' + w + 'px：「⋯」里放大管用', await until(`(() => { const z = document.querySelector('.ddp-zoom'); return z && parseInt(z.textContent) > ${before} })()`, 3000), String(before))
      const mod = process.platform === 'darwin' ? 4 : 2
      const mid = await pct()
      await page("document.querySelector('.ddp-canvas')?.focus()") // 缩放快捷键只在画布里有焦点时管用（和平时一样）
      await pressKey('-', 189, mod)
      check(lang + ' 窄栏 ' + w + 'px：缩放快捷键照常', await until(`(() => { const z = document.querySelector('.ddp-zoom'); return z && parseInt(z.textContent) < ${mid} })()`, 3000), String(mid))
      await menuClick(T.history)
      check(lang + ' 窄栏 ' + w + 'px：「⋯」里点版本打开版本面板', await until("!!document.querySelector('.dd-pres:not(.out)>.dd-sheet .ddp-hist, .dd-pres:not(.out)>.dd-sheet [data-sheet=ver]')", 3000) || await until("!!document.querySelector('.dd-sheet .ddp-hist')", 1500))
      await snap('ver-sheet-' + w)
      // 面板在输入条上面，不压住
      const clear = await page(`(() => { const s = document.querySelector('.dd-pres:not(.out)>.dd-sheet'), f = document.querySelector('.ddp-floatchat'); if (!s || !f) return null; return f.getBoundingClientRect().top - s.getBoundingClientRect().bottom })()`)
      check(lang + ' 窄栏 ' + w + 'px：版本面板底边在输入条上面', clear !== null && clear >= 7, String(clear))
      await pressKey('Escape', 27)
      await until("!document.querySelector('.dd-pres:not(.out)>.dd-sheet')", 3000)
    }
  }
  check(lang + ' 窄宽度进了窄栏（版本、缩放挪走）', narrowSeen)

  // ②b 窄宽下看旧版本、演示：条占整排、按钮都在条里点得到、× 不被顶出去（Gemini 复查 #2）
  const modeOk = async (label, w) => {
    await sleep(450)
    const x = await page(`(() => { const m = document.querySelector('.dd-pres:not(.out)>.dd-mode'); if (!m) return null
      const mr = m.getBoundingClientRect(), root = m.closest('.ddp').getBoundingClientRect(), b = m.querySelector('.dd-mt>b')
      const bs = [...m.querySelectorAll('button')].map(b => { const r = b.getBoundingClientRect(); return { l:r.left, r:r.right, hit:b.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)) } })
      return { h:mr.height, l:mr.left - root.left, r:mr.right - root.left, w:root.width, inside:bs.every(b => b.l >= mr.left - .5 && b.r <= mr.right + .5), hit:bs.every(b => b.hit), n:bs.length,
        titleOk:!b || b.scrollWidth <= b.clientWidth + 1, title:b?.textContent || '' } })()`)
    check(lang + ' ' + label + ' ' + w + 'px：条高 ' + barH(w) + '、按钮都在条里点得到、不出界、版本号完整', !!x && x.n >= 2 && x.inside && x.hit && x.titleOk && x.l >= -.5 && x.r <= x.w + .5 && near(x.h, barH(w)), JSON.stringify(x))
  }
  await width(320)
  await menuClick(T.history)
  await wait(q('.dd-pres:not(.out)>.dd-sheet .dd-vc:not(.now)'))
  await clickElement(q('.dd-pres:not(.out)>.dd-sheet .dd-vc:not(.now)'))
  await wait(q('.dd-pres:not(.out)>.dd-mode'))
  if (await page('!!' + q('.dd-pres:not(.out)>.dd-sheet'))) {
    await pressKey('Escape', 27)
    await until("!document.querySelector('.dd-pres:not(.out)>.dd-sheet')", 3000)
  }
  for (const w of [320, 375, 400, 480]) {
    await width(w)
    await modeOk('看旧版本', w)
    await snap('mode-ver-' + w)
  }
  const cmpBtn = "[...document.querySelectorAll('.dd-pres:not(.out)>.dd-mode button')].find(b => b.hasAttribute('aria-pressed'))"
  await clickElement(cmpBtn)
  await until(cmpBtn + ".getAttribute('aria-pressed') === 'true'", 3000)
  for (const w of [400, 375, 320]) {
    await width(w)
    await modeOk('旧版本和现在比', w)
    await snap('mode-cmp-' + w)
  }
  await clickElement(q('.dd-pres:not(.out)>.dd-mode .dd-x'))
  await until("!document.querySelector('.dd-pres:not(.out)>.dd-mode')", 3000)

  // ③ 宽过 1000、右边开着面板：输入条和底栏一起让到左边那块，左右照样对齐、不压面板
  const tabsOk = async (label) => {
    const info = await page(`(() => {
      const sh = document.querySelector('.dd-pres:not(.out)>.dd-sheet'), bar = sh?.querySelector('.dd-sh>.dd-tabs')
      if (!sh || !bar) return null
      const sr = sh.getBoundingClientRect(), br = bar.getBoundingClientRect()
      const tabs = [...bar.querySelectorAll('button')].map(b => {
        const r = b.getBoundingClientRect(), sp = b.querySelector('span')
        return { text:b.textContent.trim(), l:r.left, r:r.right, hit:b.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)),
          ell:!sp || getComputedStyle(sp).textOverflow === 'ellipsis', full:!sp || sp.scrollWidth <= sp.clientWidth }
      })
      return { n:tabs.length, barFit:br.right <= sr.right - 6 && bar.scrollWidth <= bar.clientWidth + 1,
        allHit:tabs.every(t => t.hit && t.l >= sr.left && t.r <= sr.right - 6 && t.ell),
        shortFull:tabs.filter(t => t.text.length <= 7).every(t => t.full), tabs }
    })()`)
    check(lang + ' ' + label + '：5 个页签全在面板内可点、短词不截断、长词右侧省略', !!info && info.n === 5 && info.barFit && info.allHit && info.shortFull, JSON.stringify(info))
  }
  await width(1100)
  await click('.ddp-dock button[data-tip="' + T.look + '"]')
  await wait(q('.dd-pres:not(.out)>.dd-sheet'))
  await sleep(500)
  const side = await checkRow('1100px 右边开着面板', { zoom:true })
  const panelGap = await page(`(() => { const s = document.querySelector('.dd-pres:not(.out)>.dd-sheet').getBoundingClientRect(), f = document.querySelector('.ddp-floatchat').getBoundingClientRect(); return s.left - f.right })()`)
  check(lang + ' 1100px 右边面板不压输入条和底栏', panelGap >= 8 && side.row.every(b => b.r <= side.w - 330), String(panelGap))
  await tabsOk('1100px 整套主题页签')
  await snap('side-1100')
  await pressKey('Escape', 27)
  await until("!document.querySelector('.dd-pres:not(.out)>.dd-sheet')", 3000)

  // ④ 窄栏开着面板（抽屉）：在输入条上面，不压
  await width(400)
  await click('.ddp-dock button[data-tip="' + T.look + '"]')
  await wait(q('.dd-pres:not(.out)>.dd-sheet'))
  await sleep(500)
  const drawerGap = await page(`(() => { const s = document.querySelector('.dd-pres:not(.out)>.dd-sheet').getBoundingClientRect(), f = document.querySelector('.ddp-floatchat').getBoundingClientRect(); return f.top - s.bottom })()`)
  check(lang + ' 400px 抽屉底边在输入条上面隔一档', drawerGap >= 7 && drawerGap <= 20, String(drawerGap))
  await tabsOk('400px 整套主题页签')
  await snap('drawer-400')
  // 最窄 280：轮流选中每一个页签，别的再怎么收也看得见两三个字，选中的写全并滚进来
  await width(280)
  const thin = []
  for (let i = 0; i < 5; i++) {
    await page(`document.querySelectorAll('.dd-pres:not(.out)>.dd-sheet .dd-sh>.dd-tabs>button')[${i}].click()`)
    await sleep(250)
    thin.push(await page(`(() => {
      const bar = document.querySelector('.dd-pres:not(.out)>.dd-sheet .dd-sh>.dd-tabs'), br = bar.getBoundingClientRect(), on = bar.querySelector('.on'), r = on.getBoundingClientRect()
      return { on:on.textContent.trim(), text:[...bar.querySelectorAll('button>span')].map(s => s.clientWidth), full:on.firstElementChild.scrollWidth <= on.firstElementChild.clientWidth, seen:r.left >= br.left - 1 && r.right <= br.right + 1 }
    })()`))
  }
  check(lang + ' 280px 整套主题页签：没有压成空按钮的，选中的写全、滚得进来', new Set(thin.map(x => x.on)).size === 5 && thin.every(x => x.full && x.seen && Math.min(...x.text) >= 18), JSON.stringify(thin))
  await snap('drawer-280')
  await page("document.querySelectorAll('.dd-pres:not(.out)>.dd-sheet .dd-sh>.dd-tabs>button')[0].click()")
  await width(400)
  await pressKey('Escape', 27)
  await until("!document.querySelector('.dd-pres:not(.out)>.dd-sheet')", 3000)

  // ⑤ 演示：窄栏里演示条占整排，× 看得见点得到
  for (const w of [650, 400, 375, 320]) {
    await width(w)
    await click('.ddp-dock button[data-tip="' + T.demo + '"]')
    await wait(q('.dd-pres:not(.out)>.dd-mode'))
    await sleep(450)
    const g = await checkRow('演示 ' + w + 'px', { extra: g => true })
    const x = await page(`(() => { const m = document.querySelector('.dd-pres:not(.out)>.dd-mode'), b = m.querySelector('.dd-x'), r = b.getBoundingClientRect(), mr = m.getBoundingClientRect()
      return { hit:b.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)), inside:r.right <= mr.right + .5 && mr.right <= m.closest('.ddp').getBoundingClientRect().right, h:mr.height } })()`)
    check(lang + ' 演示 ' + w + 'px：退出 × 看得见点得到、条高 ' + barH(w), x.hit && x.inside && near(x.h, barH(w)), JSON.stringify({ x, g }))
    await modeOk('演示', w)
    await snap('demo-' + w)
    await clickElement(q('.dd-pres:not(.out)>.dd-mode .dd-x'))
    await until("!document.querySelector('.dd-pres:not(.out)>.dd-mode')", 3000)
  }

  // ⑥ 改字条：次级高度 36，和输入条隔 8；窄了换行也不裁按钮
  const textDir = path.join(dir, 'dock-text-' + lang)
  fs.mkdirSync(textDir, { recursive:true })
  const file = 'dock-' + lang + '.html', home = path.join(textDir, file)
  fs.writeFileSync(home, html.replace('</head>', '<meta name="dsh-design" content="app 390x844"></head>'))
  fs.writeFileSync(path.join(textDir, 'tokens.css'), tokens)
  const stateUrl = await page("performance.getEntriesByType('resource').map(r=>r.name).filter(n=>n.includes('/api/state?session=')).at(-1)")
  const session = new URL(stateUrl).searchParams.get('session')
  await page("fetch('/dsh-design-studio/api/open',{method:'POST',headers:{'Content-Type':'application/json'},body:" + JSON.stringify(JSON.stringify({ session, target:home })) + '}).then(r=>r.json())')
  const single = q('.ddp-single iframe.cur[src*="' + file + '"]')
  await wait(single, 12000)
  await width(900)
  await checkRow('单屏没有缩放 900px', { extra: g => !g.zoomEl })
  await snap('single-900')
  await page("window.__dkHist=window.fetch;window.fetch=async(...a)=>{if(String(a[0]).includes('/api/history'))await new Promise(r=>setTimeout(r,350));return window.__dkHist(...a)}")
  try {
    await click('.dd-mini')
    await wait(q('.dd-pres:not(.out)>.dd-sheet[data-sheet="ver"]'))
    const stale = await page("document.querySelectorAll('.dd-sheet[data-sheet=\"ver\"] .dd-vc:not(.now)').length")
    check(lang + ' 切设计后版本列表已清空：未拉回前不露出上一套设计的旧版本', stale === 0 && await page("!document.querySelector('.dd-pres:not(.out)>.dd-mode')"), String(stale))
    await sleep(450)
    await snap('ver-switch')
  } finally {
    await page("if(window.__dkHist){window.fetch=window.__dkHist;delete window.__dkHist}")
  }
  await pressKey('Escape', 27)
  await until("!document.querySelector('.dd-pres:not(.out)>.dd-sheet')", 3000)
  const bar = '.dd-pres:not(.out)>.dd-edbar'
  await page(`(async () => { const w = (ms) => new Promise((r) => setTimeout(r, ms)); const c = document.querySelector('.ddp-dock .dd-cmd'); if (!c) return false; c.click(); for (let i = 0; i < 20 && !document.querySelector('.dd-pal input'); i++) await w(50); const inp = document.querySelector('.dd-pal input'); if (!inp) return false; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(inp, ${JSON.stringify(T.text)}); inp.dispatchEvent(new Event('input', { bubbles: true })); await w(120); const row = [...document.querySelectorAll('.dd-pal .dd-pr')].find((r) => r.querySelector(':scope>span')?.textContent === ${JSON.stringify(T.text)}); if (!row) return false; row.click(); return true })()`)
  for (let i = 0; i < 30 && await inPage(single, 'document.documentElement.style.cursor') !== 'text'; i++) await sleep(100)
  for (let i = 0; i < 3; i++) {
    await clickIn(file, 'h1')
    if (await until('!!' + q(bar + '.on'), 1200)) break
  }
  await wait(q(bar + '.on'))
  await insert('Dock')
  await enter()
  // 回车偶尔落在写回之前：没写回就再点一次标题、再回车
  for (let i = 0; i < 3 && !await until('!!' + q(bar + ' .n'), 4000); i++) {
    await clickIn(file, 'h1')
    await until('!!' + q(bar + '.on'), 1500)
    await insert('!')
    await enter()
  }
  await wait(q(bar + ' .n'))
  for (const w of [650, 400, 320]) {
    await width(w)
    const r = await page(`(() => {
      const b = ${q(bar)}, f = document.querySelector('.ddp-floatchat'), r = b.getBoundingClientRect(), fr = f.getBoundingClientRect()
      const buttons = [...b.querySelectorAll('button')]
      return { h:r.height, gap:fr.top - r.bottom, wrap:buttons.length > 1 && buttons[1].getBoundingClientRect().top >= buttons[0].getBoundingClientRect().bottom,
        visible:buttons.every(e => { const a = e.getBoundingClientRect(); return a.top >= r.top - 1 && a.bottom <= r.bottom + 1 && a.left >= r.left - 1 && a.right <= r.right + 1 && e.contains(document.elementFromPoint(a.x + a.width / 2, a.y + a.height / 2)) }) }
    })()`)
    check(lang + ' 改字条 ' + w + 'px：一行高 36（换行时每行 36）、和输入条隔 8、按钮不裁', r.visible && near(r.gap, 8) && (r.wrap ? r.h >= 72 - 1 : near(r.h, 36)), JSON.stringify(r))
    await snap('text-' + w)
  }
  await click('.ddp-dock .ddp-tool.pick') // 改字开着时「选择」亮着，点一下就退出
  await until('!' + q(bar), 3000)
  await width(900)
}
