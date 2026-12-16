import fs from 'node:fs'
import path from 'node:path'

// Exercise the menu, iframe and toolbar in a real host in either language.
export async function round4Checks({ dir, html, tokens, page, until, clickElement, pressKey, palTool, full, check, shot, pane, clipboard, sleep }) {
  const q = sel => 'document.querySelector('+JSON.stringify(sel)+')'
  const click = async sel => {
    if (!await until('!!'+q(sel), 4000)) throw Error('Missing '+sel)
    await clickElement(q(sel))
  }
  const stateUrl = await page("performance.getEntriesByType('resource').map(x=>x.name).filter(x=>x.includes('/api/state?session=')).at(-1)")
  const state = () => page('fetch('+JSON.stringify(stateUrl)+').then(r=>r.json())')
  const session = new URL(stateUrl).searchParams.get('session')
  const open = target => page("fetch('/dsh-design-studio/api/open',{method:'POST',headers:{'Content-Type':'application/json'},body:"+JSON.stringify(JSON.stringify({session,target}))+"}).then(r=>r.json())")
  const old = await state()
  const en = await page("document.documentElement.lang.startsWith('en')")
  const lang = en ? 'en' : 'zh'
  dir += '-'+lang
  const root = q('.ddp-stage')+".closest('.ddp')"
  const previous = await page(root+'.style.maxWidth')
  const fullscreen = await page(root+".closest('[data-sidebar-right-panel]').dataset.sidebarRightPanel==='fullscreen'")
  const width = async n => { await page(root+".style.maxWidth='"+n+"px'"); await until(root+'.clientWidth==='+n,3000); await sleep(260) }
  const capture = async name => { await sleep(200); await shot('round4-'+lang+'-'+name, await page(pane)) }
  const settingsFile = path.join(dir,'page-settings.json')
  const original = { original:{kind:'app',size:'390x844'} }
  fs.mkdirSync(dir,{recursive:true})
  for (const key of ['home','menu']) fs.writeFileSync(path.join(dir,key+'.html'),html.replace('</head>','<meta name="dsh-design" content="app 390x844"></head>'))
  fs.writeFileSync(path.join(dir,'tokens.css'),tokens)
  fs.writeFileSync(settingsFile,JSON.stringify({screens:{'home.html':original,'menu.html':original},devices:['412x901']}))
  const file = () => fs.readFileSync(settingsFile,'utf8')
  const custom = '.dd-pm [data-size="412x901"]', tablet = '.dd-pm [data-size="820x1180"]'
  const devices = '.dd-pm [data-setting=devices] button[role=menuitem]'
  const frame = w => "[...document.querySelectorAll('.ddp-cell iframe.cur')].find(f=>f.clientWidth==="+w+")"
  const menu = async () => { if (!await page(q('.dd-pj')+".getAttribute('aria-expanded')==='true'")) await click('.dd-pj'); await until('!!'+q('.dd-pm'),2500); if (await page('!'+q('.dd-pm .dd-multi'))) await click('.dd-pm [data-setting=page] [role=menuitem]'); await until('!!'+q('.dd-pm .dd-multi'),2500) }
  const toast = '.dd-pres:not(.out)>.ddp-toast'
  const message = q(toast+'>span')+'?.textContent'
  const clear = async () => { await page(q(toast+' .dd-x')+'?.click()'); await until('!'+q(toast),2000) }
  // Alter one outgoing request so the tracker itself returns the failure.
  const staleRequest = (route, patch) => page(`window.roundFetch=window.fetch;window.fetch=(url,opts)=>{
    if(!String(url).endsWith('/api/'+${JSON.stringify(route)})) return window.roundFetch(url,opts)
    window.fetch=window.roundFetch
    return window.fetch(url,{...opts,body:JSON.stringify({...JSON.parse(opts.body),...${JSON.stringify(patch)}})})
  }`)
  try {
    await open(dir)
    await until('!!('+frame(412)+')',10000)
    await full(true); await width(900)
    await menu(); await click(devices)
    const before = file(), rev = (await state()).rev
    await click(custom)
    const retained = await page(q(custom)+"?.getAttribute('aria-checked')==='false'")
    await capture('S1')
    if (retained) {
      await click(custom)
      check(lang+' S1 勾回恢复自定义设备预览',await until('!!('+frame(412)+')',3000) && file()===before)
      await click(custom)
    }
    check(lang+' S1 可取消再选同一自定义设备',retained && await until('!'+q('[data-cell$="@412x901"]'),2500))
    await click('.dd-pm .dd-mback')
    check(lang+' S7 空草稿两行都显示零',await page(q('.dd-multi em')+"?.textContent.includes('0') && "+q('[data-setting=devices] .dd-value-stack>span:last-child')+"?.textContent==='0'"))
    await capture('S7')
    await click(devices); await click(tablet)
    await until('!!('+frame(820)+')',4000)
    await clickElement(frame(820))
    const dismissed = await until('!'+q('.dd-pm')+' && !!('+frame(412)+') && !('+frame(820)+')',2200)
    check(lang+' S2 实点平板 iframe 丢弃草稿且不写修订',dismissed && (await state()).rev===rev && file()===before)
    await capture('S2')
    if (!dismissed) await click('.dd-pm-head .dd-x:last-child')
    await menu()
    await staleRequest('view',{targetKey:'stale-design'})
    await click('.dd-pm .dd-multi button')
    await until('!!'+message,3000)
    check(lang+' S5 页面设置 HTTP 错误随界面语言',await page(message) === (en?'The active design has changed':'当前设计已切换'))
    await capture('S5')
    await clear()
    await menu(); await click('.dd-pm .dd-multi button')
    await until(q('.dd-multi button')+"?.getAttribute('aria-checked')==='false'",3000)
    await click('.dd-pm-head .dd-x:last-child')
    await staleRequest('replay',{changeId:'unavailable-change'})
    await click(toast+' .dd-bt')
    await until(q(toast+' .dd-bt')+'?.textContent==='+JSON.stringify(en?'Retry':'重试'),3000)
    check(lang+' S4 撤销缺失记录给出当前语言的结果',await page(message)===(en?'This change is no longer available':'这条改动记录已失效'))
    await capture('S4')
    await clear()
    await clipboard(new URL(stateUrl).origin)
    await click('.ddp-shield[data-key="home.html"]')
    const mod = process.platform==='darwin'?4:2
    await pressKey('c',67,mod)
    await until(message+'?.includes('+JSON.stringify(en?'Copied':'已复制')+')',3000)
    check(lang+' S8 复制单屏使用正确计数',await page(message)===(en?'Copied 1 screen':'已复制 1 屏'))
    await capture('S8')
    await pressKey('v',86,mod)
    await until(q('[data-cell*=copy]')+' && '+q(toast+' .dd-bt'),5000)
    await click(toast+' .dd-bt')
    await until('!'+q('[data-cell*=copy]'),4000)
    await clear()
    for (const n of [900,650,400]) {
      await width(n)
      const metrics = await page(`(()=>{const d=${q('.ddp-dock')}, buttons=[...d.querySelectorAll('.ddp-tool')];return {
        icons:d.classList.contains('ico'), fits:buttons.every(b=>{const label=b.querySelector('span:not(.bdg)'),r=b.getBoundingClientRect(),s=label.getBoundingClientRect();return !s.width || (s.left>=r.left-1 && s.right<=r.right+1)}),
        measured:Math.abs(d.offsetWidth-parseFloat(d.closest('.ddp-stage').style.getPropertyValue('--tools-width')))<=1
      }})()`)
      check(lang+' S6 '+n+'px 工具标签留在按钮内且宽度与实测相符',metrics.fits && metrics.measured && (n!==900 || !metrics.icons) && (n!==400 || metrics.icons),JSON.stringify(metrics))
      if(n!==400) await capture('S6-'+n)
    }
    if (!await page(palTool(en?'Text':'文字'))) throw Error('Missing text tool')
    const bar = '.dd-pres:not(.out)>.dd-edbar'
    await until(q(bar)+"?.querySelectorAll('button').length===3",2500)
    // ≤440 三颗都在时撤销、重做只留图标，名字还在按钮里（读屏念得到），悬停写着具体是哪一步
    check(lang+' S3 400px 两个历史操作留图标、「退出」完整可读',await page(`(()=>{const b=${q(bar)},r=b?.getBoundingClientRect(),all=[...(b?.querySelectorAll('button')||[])],[undo,redo,exit]=all;return all.length===3 &&
      b.querySelector('.tx').offsetWidth<=1 && !!b.querySelector('.tx').textContent && [undo,redo].every(x=>!!x.querySelector('svg') && !!x.textContent.trim() && !!x.title) &&
      exit.scrollWidth<=exit.clientWidth && all.every(x=>{const a=x.getBoundingClientRect();return a.width>=24 && a.left>=r.left && a.right<=r.right})})()`))
    await capture('S3')
    if (!await page(palTool(en?'Text':'文字'))) throw Error('Missing text tool')
  } finally {
    await page('if(window.roundFetch){window.fetch=window.roundFetch;delete window.roundFetch}')
    await page(root+'.style.maxWidth='+JSON.stringify(previous))
    if (!fullscreen) await full(false)
    if (old.target?.file) await open(old.target.directory ? old.target.root : old.target.file)
  }
}
