import fs from 'node:fs'
import path from 'node:path'

export async function round5Checks({ lang, dir, html, say, page, until, check, shot, pane, sleep, finish, full, clickElement, inPage, clickIn, enter, insert }) {
  const q = sel => 'document.querySelector(' + JSON.stringify(sel) + ')'
  const wait = async (expr, ms = 6000) => {
    if (!await until('!!(' + expr + ')', ms)) throw Error('Timed out waiting for ' + expr + ' — ' + await page("document.querySelector('.ddp')?.innerText.slice(-700) || document.body.innerText.slice(-400)"))
  }
  const click = async sel => { await wait(q(sel)); await clickElement(q(sel)) }
  const snap = async id => {
    await sleep(300)
    const leftovers = await page(`(() => {
      const root = document.querySelector('.ddp-stage')
      const fields = [...root.querySelectorAll('[aria-label], [title]')].filter(el => el.getClientRects().length)
        .flatMap(el => [el.title, el.getAttribute('aria-label')])
      return [root.innerText, ...fields].flatMap(text => (text || '').split('\\n'))
        .filter(text => text.includes('·') || text.includes('(s)'))
    })()`)
    check(lang + ' ' + id + ' 工作台文案、悬停和读屏名', !leftovers.length, JSON.stringify(leftovers))
    await shot('round5-' + lang + '-' + id, await page(pane))
  }
  const width = async n => {
    await page(q('.ddp-stage') + ".closest('.ddp').style.maxWidth='" + n + "px'")
    await wait(q('.ddp-stage') + ".closest('.ddp').clientWidth===" + n)
    await sleep(300)
  }
  const first = path.join(dir, 'round5-first-' + lang)
  fs.mkdirSync(first, {recursive:true})
  const tokens = fs.readFileSync(path.join(dir, 'coffee-app', 'tokens.css'))
  fs.writeFileSync(path.join(first, 'tokens.css'), tokens)
  const checkIslands = async (label, capsule) => {
    const geometry = await page(`(() => {
      const stage = document.querySelector('.ddp-stage'), bounds = stage.getBoundingClientRect()
      const rect = selector => stage.querySelector(selector)?.getBoundingClientRect()
      const v = rect('.dd-mini'), c = rect(${JSON.stringify(capsule)}), z = rect('.ddp-zoom'), f = document.querySelector('.ddp-floatchat')?.getBoundingClientRect()
      // 窄栏：版本、缩放挪进顶栏「⋯」，胶囊撑满整排（和输入条一样宽）
      const narrow = stage.classList.contains('narrow')
      return { narrow, tools:parseFloat(stage.style.getPropertyValue('--tools-width')), zoom:narrow ? 1 : parseFloat(stage.style.getPropertyValue('--zoom-width')),
        clear:narrow ? !!(c && f && !v.width && !z.width && Math.abs(c.left - f.left) < 1 && Math.abs(c.right - f.right) < 1)
          : !!(v && c && z && v.right <= c.left && z.left >= c.right && v.left >= bounds.left && z.right <= bounds.right) }
    })()`)
    check(lang + ' T1 ' + label + '，版本和缩放分居胶囊两侧（窄栏时胶囊占整排）', geometry.clear && geometry.tools > 0 && geometry.zoom > 0, JSON.stringify(geometry))
  }
  // 卡住 30 秒以上：把页面时钟往后拨 35 秒，胶囊显示停滞时长，总时长在悬停里
  const staleOn = () => page("(() => { if (!window.__r5now) { const n = Date.now; window.__r5now = n; Date.now = () => n() + 35000 } return true })()")
  const staleOff = () => page("(() => { if (window.__r5now) { Date.now = window.__r5now; delete window.__r5now } return true })()")
  const checkStale = async label => {
    const idleText = lang === 'en' ? /^No progress for (\d+:\d\d)$/ : /^(\d+:\d\d) 没有新进展$/
    const elapsedTitle = lang === 'en' ? /^(\d+:\d\d) elapsed$/ : /^已用时 (\d+:\d\d)$/
    await until('(' + idleText + ").test(document.querySelector('.dd-cap:not(.done) .txt small')?.textContent || '')", 4000)
    const r = await page(`(() => {
      const stage = document.querySelector('.ddp-stage'), cap = stage.querySelector('.dd-cap:not(.done)'), small = cap?.querySelector('.txt small')
      // 藏起来的（窄栏里挪进顶栏「⋯」）当没有
      const box = sel => { const r = stage.querySelector(sel)?.getBoundingClientRect(); return r && r.width ? r : null }
      const v = box('.dd-mini'), c = cap?.getBoundingClientRect(), z = box('.ddp-zoom')
      const fits = el => el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1
      const stop = cap?.querySelector('.dd-stop')?.getBoundingClientRect()
      return { text: small?.textContent, title: small?.title, fits: !!small && [...cap.querySelectorAll('.txt>*')].every(fits),
        clear: !!(c && (!v || v.right <= c.left + 0.5) && (!z || z.left >= c.right - 0.5)), stop: !!(stop && stop.right <= c.right + 0.5 && stop.width >= 24) }
    })()`)
    const seconds = value => {
      if (!value) return NaN
      const [min, sec] = value.split(':').map(Number)
      return min * 60 + sec
    }
    const idle = seconds(idleText.exec(r.text)?.[1]), elapsed = seconds(elapsedTitle.exec(r.title)?.[1])
    check(lang + ' U ' + label + '，卡住时长可见、本轮总时长在悬停里、不压版本按钮', r.fits && r.clear && r.stop && idle >= 30 && elapsed >= idle, JSON.stringify(r))
  }
  await say('ROUND5-FIRST-' + lang)
  try {
    await wait(q('.ddp-stage .dd-cap:not(.done)') + ' && ' + q('.ddp-dock.away') + ' && ' + q('iframe.cur[src*="home.html"]'), 12000)
    await full(true)
    for (const [tools, viewport] of [[5,900], [6,900], [6,400], [6,320]]) {
      await width(viewport)
      if (tools === 6 && viewport === 900) fs.writeFileSync(path.join(first, 'mock.json'), '{"orders":2}')
      await wait(q('.ddp-dock.away') + '?.querySelectorAll(".ddp-tool").length===' + tools)
      await checkIslands('生成中首屏 ' + tools + ' 个工具，' + viewport + 'px', '.dd-cap:not(.done)')
      if (viewport === 320) {
        const readable = await page(`[...document.querySelectorAll('.dd-cap:not(.done) .txt>*')].every(el => el.clientWidth >= el.scrollWidth-1)`)
        check(lang + ' T1 320px 等待时的状态短句和计时完整显示', readable)
      }
      await snap('T1-' + tools + '-' + viewport)
    }
    await staleOn()
    try {
      for (const viewport of [401, 350, 320]) {
        await width(viewport)
        await checkStale('带缩放条卡住 30 秒，' + viewport + 'px')
        await snap('U1-' + viewport)
      }
    } finally { await staleOff() }
  } finally { finish() }
  await wait(q('.dd-cap.done'))
  await checkIslands('320px 生成刚完成', '.dd-cap.done')
  await wait('!' + q('.ddp-dock.away'))
  const singleDir = path.join(dir, 'round5-single-' + lang)
  fs.mkdirSync(singleDir, {recursive:true})
  fs.writeFileSync(path.join(singleDir, 'tokens.css'), tokens)
  await say('ROUND5-SINGLE-' + lang)
  try {
    await wait(q('.ddp-stage .dd-cap:not(.done)') + ' && ' + q('.ddp-dock.away') + ' && ' + q('.ddp-single iframe.cur'), 12000)
    check(lang + ' U 单屏生成中没有缩放条', await page('!' + q('.ddp-stage .ddp-zoom')))
    await staleOn()
    try {
      for (const viewport of [400, 350, 320]) {
        await width(viewport)
        await checkStale('单屏没有缩放条卡住 30 秒，' + viewport + 'px')
        await snap('U2-' + viewport)
      }
    } finally { await staleOff() }
  } finally { finish() }
  await wait(q('.dd-cap.done'))
  await wait('!' + q('.ddp-dock.away'))
  const target = path.join(dir, 'round5-edit-' + lang)
  fs.mkdirSync(target, {recursive:true})
  const settings = path.join(target, 'page-settings.json')
  const original = { original:{kind:'app', size:'390x844'} }
  fs.writeFileSync(settings, JSON.stringify({ screens:{'home.html':original, 'menu.html':original}, devices:['412x901'] }))
  // A tablet drag surface deliberately keeps focus in the menu on mousedown.
  const control = '<style>#drag{display:none}@media(min-width:800px){#drag{display:block;position:fixed;inset:0;width:100%;height:100%;background:#fffaf3}}</style><button id="drag">Drag to pan</button><script>drag.onmousedown=e=>{e.preventDefault();parent.postMessage({round5Down:e.isTrusted && e.defaultPrevented},"*")}</script>'
  const content = html.replace('</head>', '<meta name="dsh-design" content="app 390x844"></head>').replace('</body>', control + '</body>')
  for (const file of ['home.html', 'menu.html']) fs.writeFileSync(path.join(target, file), content)
  fs.writeFileSync(path.join(target, 'tokens.css'), tokens)
  const stateUrl = await page("performance.getEntriesByType('resource').map(r=>r.name).filter(n=>n.includes('/api/state?session=')).at(-1)")
  const state = () => page('fetch(' + JSON.stringify(stateUrl) + ').then(r=>r.json())')
  const session = new URL(stateUrl).searchParams.get('session')
  const openTarget = target => page("fetch('/dsh-design-studio/api/open',{method:'POST',headers:{'Content-Type':'application/json'},body:" + JSON.stringify(JSON.stringify({session,target})) + '}).then(r=>r.json())')
  await openTarget(target)
  const frame = n => "[...document.querySelectorAll('.ddp-cell iframe.cur')].find(f=>f.clientWidth===" + n + ")"
  await wait(frame(412))
  if (lang === 'en') {
    for (const [viewport, icons] of [[900, false], [650, false], [400, true]]) {
      await width(viewport)
      const fits = await page(`(() => {
        const d = ${q('.ddp-dock')}, icon = d.classList.contains('ico')
        return icon === ${icons} && [...d.querySelectorAll('.ddp-tool')].every(b => {
          const label = b.querySelector('span'), a = label.getBoundingClientRect(), r = b.getBoundingClientRect()
          return icon ? !a.width : a.width > 0 && a.left >= r.left-1 && a.right <= r.right+1 && label.scrollWidth <= label.clientWidth+1
        })
      })()`)
      check('en S6 ' + viewport + 'px 英文标签完整或切换为图标', fits, await page(q('.ddp-dock') + '.className'))
    }
  }
  await width(1040)
  await click('.dd-pj')
  await click('.dd-pm [data-setting=page] [role=menuitem]')
  await click('.dd-pm [data-setting=devices] button[role=menuitem]')
  const saved = fs.readFileSync(settings, 'utf8'), rev = (await state()).rev
  await click('.dd-pm [data-size="820x1180"]')
  await wait(frame(820))
  await sleep(450)
  await inPage(frame(820), "document.querySelector('#drag').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}))")
  await sleep(180)
  check(lang + ' T3 合成指针事件保留设备草稿', await page('!!' + q('.dd-pm') + ' && !!(' + frame(820) + ')'))
  await page('window.round5Down=false;window.addEventListener("message",function down(e){if(e.data?.round5Down){window.round5Down=true;window.removeEventListener("message",down)}})')
  await clickElement(frame(820))
  const closed = await until('!' + q('.dd-pm') + ' && !(' + frame(820) + ') && !!(' + frame(412) + ')', 2500)
  const down = await page('window.round5Down'), unchanged = (await state()).rev === rev && fs.readFileSync(settings,'utf8') === saved
  check(lang + ' T3 保持焦点的预览控件实点后丢弃草稿，修订和文件保持原值', closed && down && unchanged, JSON.stringify({closed, down, unchanged}))
  await snap('T3')
  if (!closed) await click('.dd-pm-head .dd-x:last-child')

  const textDir = path.join(dir, 'round5-text-' + lang)
  fs.mkdirSync(textDir, {recursive:true})
  const file = 'heading-' + lang + '.html', home = path.join(textDir, file)
  fs.writeFileSync(home, html.replace('</head>', '<meta name="dsh-design" content="app 390x844"></head>'))
  fs.writeFileSync(path.join(textDir, 'tokens.css'), tokens)
  await openTarget(home)
  const single = q('.ddp-single iframe.cur[src*="' + file + '"]')
  await wait(single)
  const openTextTool = async () => {
    const label = lang === 'en' ? 'Text' : '文字'
    await page(`(async () => { const w = (ms) => new Promise((r) => setTimeout(r, ms)); const c = document.querySelector('.ddp-dock .dd-cmd'); if (!c) return false; c.click(); for (let i = 0; i < 20 && !document.querySelector('.dd-pal input'); i++) await w(50); const inp = document.querySelector('.dd-pal input'); if (!inp) return false; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(inp, ${JSON.stringify(label)}); inp.dispatchEvent(new Event('input', { bubbles: true })); await w(120); const row = [...document.querySelectorAll('.dd-pal .dd-pr')].find((r) => r.querySelector(':scope>span')?.textContent === ${JSON.stringify(label)}); if (!row) return false; row.click(); return true })()`)
  }
  await openTextTool()
  const bar = '.dd-pres:not(.out)>.dd-edbar'
  for (let i = 0; i < 30 && await inPage(single, "document.documentElement.style.cursor") !== 'text'; i++) await sleep(100)
  // The first editable frame can be replaced as its original size is recorded.
  for (let i = 0; i < 3; i++) {
    await clickIn(file, 'h1')
    if (await until('!!' + q(bar + '.on'), 1200)) break
  }
  await wait(q(bar + '.on'))
  await insert('Coffee')
  await enter()
  await wait(q(bar + ' .n'))
  if (!fs.readFileSync(home,'utf8').includes('<h1>Coffee</h1>')) throw Error('Heading edit did not reach the file')
  await click('.dd-pj')
  await click('.dd-pm [data-setting=page] [role=menuitem]')
  await click('.dd-pm [data-setting=kind] button[role=menuitem]')
  await click('.dd-pm [data-kind=poster]')
  await wait(q('.dd-pres:not(.out)>.ddp-toast .dd-bt'))
  if (await page('!!' + q('.dd-pm'))) await click('.dd-pm-head .dd-x:last-child')
  await click('.dd-pres:not(.out)>.ddp-toast .dd-bt')
  await wait(single)
  await page(q('.dd-pres:not(.out)>.ddp-toast .dd-x') + '?.click()')
  if (await page(`!${q(bar)}`)) await openTextTool()
  await wait(q(bar) + '?.querySelectorAll("button:enabled").length===3') // 撤销、重做、退出
  for (const n of [400, 320]) {
    await width(n)
    const layout = await page(`(() => {
      const b = ${q(bar)}, r = b.getBoundingClientRect(), buttons = [...b.querySelectorAll('button')]
      const boxes = buttons.map(e=>e.getBoundingClientRect())
      return { width:r.width, height:r.height, actions:buttons.map(b => b.textContent.trim()), count:b.querySelector('.n')?.textContent,
        wrapped:boxes[1].top >= boxes[0].bottom, countFull:(n=>n.clientWidth>0 && n.scrollWidth<=n.clientWidth+1)(b.querySelector('.n')), titled:buttons.slice(0,2).every(e=>!!e.title),
        hintHidden:[...b.querySelectorAll('.tx,.sep')].every(e=>getComputedStyle(e).display==='none' || e.getBoundingClientRect().width<=1),
        visible:buttons.every((e,i)=>{const a=boxes[i];return a.top>=r.top-1 && a.bottom<=r.bottom+1 &&
          a.left>=r.left-1 && a.right<=r.right+1 && e.contains(document.elementFromPoint(a.x+a.width/2,a.y+a.height/2))}) }
    })()`)
    const expected = lang === 'en' ? ['1 edit', 'Undo Text', 'Redo Page Setup', 'Exit'] : ['这次改了 1 处', '撤销改字', '重做页面设置', '退出']
    check(lang + ' T2 ' + n + 'px 改字计数、两枚历史按钮和「退出」可读可点，隐藏提示的分隔线收起', layout.count === expected[0] && layout.actions.join() === expected.slice(1).join() && layout.visible && layout.hintHidden && layout.countFull && layout.titled && !layout.wrapped, JSON.stringify(layout))
    await snap('T2-' + n)
  }
  await full(false)
}
