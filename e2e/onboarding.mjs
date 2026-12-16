// Exercise onboarding explicitly. The rest of the suite starts with all hints dismissed.
export function onboardingChecks({ page, until, check, shot, pane, sleep, pressKey, setFullPane, tabClick, palJs, setOnboarding, allCoaches, mouseClick, cdp }) {
  const exists = selector => '!!document.querySelector(' + JSON.stringify(selector) + ')'
  const wait = selector => until(exists(selector), 4500)
  const gone = selector => until('!' + exists(selector), 4500)
  const click = async (selector, label) => {
    const expr = '[...document.querySelectorAll(' + JSON.stringify(selector) + ')].find(b => !b.closest("[inert]") && b.getClientRects().length && ' +
      (label ? 'b.textContent.trim() === ' + JSON.stringify(label) : 'true') + ')'
    if (!await until('!!(' + expr + ')', 3500)) throw Error('Missing onboarding control ' + selector + ' ' + (label || ''))
    await page('(' + expr + ').click()')
  }
  const read = () => page("JSON.parse(localStorage.getItem('ddp-onboard-v1'))")
  const capture = async name => { await sleep(500); await shot('onboard-' + name, await page(pane)) }
  const moreGuide = async () => { await click('.home-more>button'); await click('.home-more [role=menuitem]', '怎么用'); return wait('.dd-guide[open]') }
  const closeGuide = async () => { await click('.dd-guide .guide-foot button', '关闭'); await gone('.dd-guide') }
  const tour = '.dd-tour:not([inert] *)'
  const reset = async () => { await setOnboarding(false, {}); return wait(tour+'[data-step="1"]') }
  const home = async () => {
    const dark = await page("document.body.hasAttribute('data-ds-dark-theme')")
    await setFullPane(true)
    const width = w => page("document.querySelector('.ddp-home').closest('.ddp').style.maxWidth='"+w+"px'")
    try {
      check('空首页有模板和 HTML 两个可操作的起点', await until("document.querySelectorAll('.home-starter').length===2 && [...document.querySelectorAll('.home-starter')].every(b=>!b.disabled)",4000))
      // 空首页：插画、主按钮、次入口整组居中不溢出；常规宽度次入口一行，主按钮是组里唯一的实底
      for (const [w, theme] of [[1000,'light'],[650,'dark'],[360,'light'],[560,'light']]) {
        await width(w); await page("document.body.toggleAttribute('data-ds-dark-theme',"+(theme==='dark')+")"); await sleep(400)
        const fit = await page(`(() => {
          const box=document.querySelector('.ddp-firstrun'), bd=box.closest('.ddp-homebd'), r=el=>el.getBoundingClientRect(), pane=r(box.closest('.ddp'))
          const art=r(box.querySelector('.fr-art')), main=r(box.querySelector('.new-design')), more=[...box.querySelectorAll('.home-starter')].map(r), mid=x=>x.left+x.width/2
          const solid=getComputedStyle(box.querySelector('.new-design')).backgroundColor
          return { art:art.height>=108 && art.bottom<main.top, mid:[art,main].every(x=>Math.abs(mid(x)-mid(pane))<=1), in:more.every(x=>x.left>=pane.left && x.right<=pane.right && x.top>main.bottom), row:more[0].top===more[1].top,
            text:[...box.querySelectorAll('.home-starter')].every(b=>b.scrollWidth<=b.clientWidth), solid:solid!=='rgba(0, 0, 0, 0)', noscroll:bd.scrollHeight<=bd.clientHeight+1 && bd.scrollWidth<=bd.clientWidth }
        })()`)
        check('空首页 '+w+'px '+theme+' 插画、新建、两个次入口居中成组不溢出', Object.values(fit).every(Boolean), JSON.stringify(fit))
        await capture('empty-home-'+w+'-'+theme)
      }
      await width(560); await page("document.body.removeAttribute('data-ds-dark-theme')"); await sleep(300)
      const press = await page("(()=>{const r=document.querySelector('.ddp-firstrun .new-design').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2,w:r.width}})()")
      await cdp('Input.dispatchMouseEvent',{type:'mouseMoved',x:press.x,y:press.y})
      await cdp('Input.dispatchMouseEvent',{type:'mousePressed',x:press.x,y:press.y,button:'left',buttons:1,clickCount:1}); await sleep(350)
      const pressed = await page("document.querySelector('.ddp-firstrun .new-design').getBoundingClientRect().width")
      await cdp('Input.dispatchMouseEvent',{type:'mouseMoved',x:press.x,y:press.y+300,buttons:1})
      await cdp('Input.dispatchMouseEvent',{type:'mouseReleased',x:press.x,y:press.y+300,button:'left',clickCount:1})
      check('空首页鼠标按住「新建」有缩小反馈', Math.abs(pressed/press.w-.98)<.004, JSON.stringify({press,pressed}))
      await click('.home-starter','打开 HTML…')
      const panelFit = await until("!!document.querySelector('.ddp-start .ddp-openhtml')",3000) && (await sleep(500), await page(`(()=>{const bd=document.querySelector('.ddp-homebd').getBoundingClientRect(),p=document.querySelector('.ddp-openhtml').getBoundingClientRect(),a=document.querySelector('.fr-art').getBoundingClientRect();return {top:p.top-bd.top,below:a.top-p.bottom,side:Math.min(p.left-bd.left,bd.right-p.right)}})()`))
      check('空首页展开「打开 HTML」小面板不被顶栏裁掉、不贴边、不压住插画', !!panelFit && panelFit.top>=8 && panelFit.below>=16 && panelFit.side>=14, JSON.stringify(panelFit))
      await capture('empty-home-openhtml')
      await page("document.querySelector('.ddp-openhtml .hd .ddp-btn').click()"); await gone('.ddp-openhtml')
      await page("document.body.removeAttribute('data-ds-dark-theme')")
      await capture('01-empty-home')
      for (const [w, theme] of [[560,'light'],[360,'dark']]) {
        await width(w); await page("document.body.toggleAttribute('data-ds-dark-theme',"+(w===360)+")")
        check(w+'px 开场第一步出现', await reset())
        await capture('tour-1-'+w+'-'+theme)
        await click('.tour-card footer button','下一步')
        check(w+'px 开场第二步锚定真实页签', await wait(tour+'[data-step="2"]') && await page(`(() => {
          const el=document.querySelector('.dd-nav [role=tab]'), b=el.getBoundingClientRect(), card=document.querySelector('.tour-card').getBoundingClientRect()
          return document.elementFromPoint(b.x+b.width/2,b.y+b.height/2)?.closest('button')===el && card.left>=el.closest('.ddp').getBoundingClientRect().left && card.right<=el.closest('.ddp').getBoundingClientRect().right
        })()`))
        check('开场第二步只有完成动作 '+w,await page("document.querySelectorAll('.tour-card footer button').length===1"))
        await capture('tour-2-'+w+'-'+theme)
        await pressKey('ArrowLeft',37); check('左方向键返回第一步 '+w, await wait(tour+'[data-step="1"]'))
        await pressKey('ArrowRight',39); await click('.tour-card footer button','知道了')
        check('完成两步并记住 '+w, await gone('.dd-tour') && (await read()).welcome && await page("document.activeElement.matches('.dd-nav [aria-selected=true]')"))
      }
      await reset(); await pressKey('Escape',27)
      check('Esc 跳过并记住',await gone('.dd-tour') && (await read()).welcome)
      await reset(); await click('.tour-card footer button','跳过')
      check('跳过按钮结束开场',await gone('.dd-tour') && (await read()).welcome)
      await reset()
      const target = await page(`(() => {const el=document.querySelector('.ddp-home .new-design'),r=el.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;return {x,y,hit:document.elementFromPoint(x,y)?.closest('button')===el}})()`)
      await mouseClick(target)
      check('高亮新建真按钮能直接点开原面板',target.hit && await wait('.ddp-newsheet') && (await read()).welcome)
      await click('.ddp-newsheet .np-hd .back'); await gone('.ddp-newsheet')
      await tabClick('.dd-nav','我的')
      await wait('.ddp-workswrap .acts')
      await capture('empty-designs')
      await click('.dd-mine-more>button')
      await click('.dd-mine-more [role=menuitem]'); await wait('.ddp-workswrap img[src$="empty-frames.webp"]')
      await capture('empty-frames')
      await click('.ddp-workswrap .acts button','套外壳新建')
      check('空外框动作开启外框类型',await wait('.ddp-newsheet [data-kind=framed][aria-pressed=true],.ddp-newsheet [data-kind=framed].on'))
      await click('.ddp-newsheet [data-kind=web]'); await click('.ddp-newsheet .np-hd .back'); await gone('.ddp-newsheet')
      await tabClick('.ddp-mineseg','收藏'); await wait('.ddp-insp .ddp-insec'); await capture('empty-favorites')
      await tabClick('.ddp-mineseg','设计规范'); await wait('.dd-brand .dd-emp button'); await capture('empty-brand')
      check('设计规范空态有新建规范主按钮和从网站提取', await page("[...document.querySelectorAll('.dd-brand .dd-emp button')].map(b=>b.textContent.trim()).join()==='新建规范,从网站提取' && !!document.querySelector('.dd-brand .dd-emp .dd-bt.pri')"))
      await click('.dd-brand .dd-emp button','从网站提取'); check('设计规范空态点从网站提取聚焦提取地址', await page("document.activeElement.matches('.dd-sysf input')"))
      await tabClick('.ddp-mineseg','设计'); await tabClick('.dd-nav','首页'); await wait('.home-starter')
      check('回首页不再自动出开场',await gone('.dd-tour'))
      await width(560); await page("document.body.removeAttribute('data-ds-dark-theme')")
      check('加号末项打开怎么用，含六张上手卡',await moreGuide() && await page("document.querySelectorAll('.guide-grid article').length===6"))
      await capture('guide-start')
      await click('.dd-guide [role=tab]','快捷键'); await capture('guide-shortcuts')
      check('三组快捷键保留21项，切换平移和按住平移分开',await page("document.querySelectorAll('.guide-body dl').length===3 && document.querySelectorAll('.guide-body kbd').length===21 && ['平移工具','按住临时平移'].every(v=>document.querySelector('.guide-body').textContent.includes(v))"))
      await click('.guide-foot button','再看一遍新手引导')
      check('帮助里重放开场',await wait(tour)); await click('.tour-card>.dd-x'); await gone('.dd-tour')
    } finally {
      await page("document.querySelector('.ddp').style.removeProperty('max-width'); document.body.toggleAttribute('data-ds-dark-theme',"+dark+")")
      await setFullPane(false); await setOnboarding(true,allCoaches)
    }
  }
  const canvas = async () => {
    try {
      await setOnboarding(false,{})
      const pickTool='.ddp-dock button[data-tip="选择"]'
      await wait(pickTool)
      await sleep(300)
      check('K5 升级落在画布时暂缓引导并保留未读',await gone('.dd-tour') && !(await read()).welcome)
      await click(pickTool)
      check('K5 首页引导暂缓时工具提示仍按需显示',await wait('[data-coach=pick]') && !(await read()).welcome)
      await click(pickTool)
      await gone('[data-coach=pick]')
      await click('.dd-navt[data-tab=home]')
      const deferred = await wait(tour+'[data-step="1"]')
      check('K5 第一次回首页显示延后的引导',deferred)
      await capture('deferred-home')
      if (deferred) await click('.tour-card footer button','跳过')
      await click('.dd-navt[data-tab=canvas]')
      await gone('.ddp-home')
      await click('.dd-navt[data-tab=home]')
      check('K5 看过以后再次回首页不重复',await gone('.dd-tour') && (await read()).welcome)
      await click('.dd-navt[data-tab=canvas]')
      await gone('.ddp-home')
      await click(pickTool)
      check('真正打开编辑元素才出选择提示',await wait('[data-coach=pick]') && await page("document.querySelector('.ddp-dock .pick').getAttribute('aria-pressed')==='true' && !document.querySelector('.dd-single-interact')"))
      await capture('first-canvas-pick')
      await click(pickTool); await gone('[data-coach=pick]')
      await click('.ddp-dock button[data-tip="标注"]')
      check('切到标注只出一个提示，尚未记已读',await wait('[data-coach=mark]') && await page("document.querySelectorAll('[data-coach]').length===1") && !(await read()).tools.mark)
      await capture('coach-mark')
      const cardPoint=await page("(()=>{const r=document.querySelector('.ddp-mk-coach').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+8}})()")
      await mouseClick(cardPoint)
      check('标注教学卡拦截画笔，画法只在工具悬停',await wait('[data-coach=mark]') && !(await read()).tools.mark && await gone('.ddp-mk-how'))
      await click('.ddp-mk-isl .r1>.ddp-btn:last-child'); await gone('.ddp-mark')
      await click('.ddp-dock button[data-tip="标注"]'); await wait('[data-coach=mark]')
      const pt=await page("(()=>{const r=document.querySelector('.ddp-mark .cv').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()")
      await mouseClick(pt,true)
      check('画第一笔就收起并持久化',await gone('[data-coach=mark]') && (await read()).tools.mark)
      await click('.ddp-mk-isl .r1>.ddp-btn:last-child'); await gone('.ddp-mark')
      await click('.ddp-dock button[data-tip="整套主题"]'); await wait('.dd-sheet[data-sheet=look]')
      check('全局样式不会提示试穿',await gone('[data-coach=look]'))
      await click('.dd-sheet .dd-sh .dd-x'); await gone('.dd-sheet')
      await page(palJs('换风格')); await wait('[data-coach=look]'); await capture('coach-look')
      await click('[data-coach=look] .dd-x'); check('提示 × 只关闭当前工具',await gone('[data-coach=look]') && (await read()).tools.look && !(await read()).tools.pick)
      await click('.dd-sheet .dd-sh .dd-x'); await gone('.dd-sheet')
      await click('.dd-proj .dd-pj'); await click('.dd-pm button','更多'); await click('.dd-pm button','怎么用')
      check('页面设置更多打开怎么用',await wait('.dd-guide[open]')); await closeGuide()
      await page(palJs('新手')); check('命令面板可按新手关键词打开怎么用',await wait('.dd-guide[open]'))
      await click('.guide-foot button','重新打开工具提示')
      check('重新打开工具提示保留开场记录',await gone('.dd-guide') && (await read()).welcome && !Object.keys((await read()).tools).length)
    } finally { await setOnboarding(true,allCoaches) }
  }
  return { home, canvas }
}
