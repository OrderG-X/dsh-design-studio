/** 开发服务器要登录才看得到的页面：右侧栏里登录过，检查 / 截图用的无头浏览器跟着用；没登录就老实说 */
import http from 'node:http'
import { cookiesOf, pairsOf, loginState, isLoginRoute, safeRoute, routeOf, strayOf, seedScript, NOBODY } from '../lib/dev-login.js'
import { createHub, INTERNAL } from '../lib/serve.js'
import { findBrowser, createBrowser, writes } from '../lib/browser.js'
import { pickScreens, measureAll, shootAll, formatMeasure, formatShots, loginNote } from '../lib/look.js'
import { checkTool, lookTool } from '../lib/tools/inspect.js'
import { studio } from '../lib/tools/shared.js'

let pass = 0, fail = 0
const check = (name, ok, extra = '') => { ok ? pass++ : fail++; console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : ' ' + extra}`) }

// ── 纯函数 ──
{
  const c = cookiesOf('sid=abc=1; theme=dark; ; bad; sid=old; a b=1', ['theme'])
  check('Cookie：值里能有 =，同名取第一个，不成样子的丢掉', JSON.stringify(c.map((x) => [x.name, x.value])) === '[["sid","abc=1"],["theme","dark"]]', JSON.stringify(c))
  check('Cookie：页面看不到的标成 HttpOnly', c[0].httpOnly === true && c[1].httpOnly === false)
  check('存储：只要字符串对，设计台自己的不要', JSON.stringify(pairsOf([['t', '1'], ['x'], [1, 2], ['__dsh_seed', 'x'], ['__ddp_nav', '1'], null])) === '[["t","1"]]')
  const lay = loginState('sidebarStatus=0; Admin-Token=abc; menuOpen=1; sidebar_user=u42', { local: [['collapsed', 'true'], ['app-sidebar', '"closed"'], ['drawer-auth', 'eyJhbGciOi'], ['token', '1']], session: [] })
  check('面板窄、后台自己收起了侧栏：这类开关不带，登录的照带', lay.cookies.map((c) => c.name).join() === 'Admin-Token,sidebar_user' && lay.local.map((x) => x[0]).join() === 'drawer-auth,token', JSON.stringify(lay))
  const yes = ['/login', '/#/login', '/#/login?redirect=/x', '/user/login', '/zh-CN/sign_in', '/log_in', '/admin/login.php', '/signup.html', '/register', '/auth/reset-password/step2', '/auth', '/sso', '/account/forgot-password', '/user-login']
  const no = ['/', '/#/', '/dashboard', '/settings/sso', '/system/auth', '/logs/login', '/device/register', '/kyc/passport', '/events/signup', '/settings/password', '/auth/users', '/passport/123', '/user', '/#/system/login-log']
  check('登录、注册、找回密码认得出；名字像、其实是登录后的页面不误认', yes.every(isLoginRoute) && !no.some(isLoginRoute), JSON.stringify({ miss: yes.filter((x) => !isLoginRoute(x)), wrong: no.filter(isLoginRoute) }))
  check('单点登录带回来的凭据不留在路由里，别的参数照留',
    safeRoute('/dashboard?access_token=SECRET&tab=2') === '/dashboard?tab=2' && safeRoute('/cb?code=4f9a8b7c6d5e4f3a&state=abcdefabcdef') === '/cb' &&
    safeRoute('/#/home?token=x&page=3') === '/#/home?page=3' && safeRoute('/x#access_token=abc&expires_in=3600') === '/x' && safeRoute('/index.php?page=users&code=CN') === '/index.php?page=users&code=CN' &&
    safeRoute('/a?j=eyJhbGciOiJIUzI1') === '/a' && safeRoute('/#/table') === '/#/table' && safeRoute('/docs#intro') === '/docs#intro')
  const note = loginNote([{ key: '/a', stray: { at: '/login', moved: true, login: true } }, { key: '/', stray: { at: '/', moved: false, login: true } }])
  check('被带去登录页的、原地弹登录框的分开说', /\/a 停在了登录页（\/login）/.test(note) && /\/ 现在显示的是登录框（本来就是在改登录页的话不用管）/.test(note) && loginNote([{ key: '/a' }]) === '', note)
  check('什么都没有：当没登录过', loginState('', {}) === null && loginState('', null) === null && loginState('a=1', null).cookies.length === 1)
  check('路由：去掉查询串，留单页应用的 #/ 路由', routeOf('http://127.0.0.1:1/#/login?redirect=%2Fa') === '/#/login' && routeOf('http://127.0.0.1:1/a/%E4%B8%AD?x=1#top') === '/a/中')
  check('登录页认得出', ['/login', '/#/login', '/user/login/', '/#/sign-in', '/auth', '/login.html', '/account/signin/', '/#/register', '/forgot-password', '/passport/login'].every(isLoginRoute))
  check('别的页面不当登录页', ['/', '/#/', '/dashboard', '/#/table/login-log', '/auth/roles', '/blog/how-to-login-fast', '/loginlog', '/registered'].every((r) => !isLoginRoute(r)), ['/', '/#/', '/dashboard', '/#/table/login-log', '/auth/roles', '/blog/how-to-login-fast', '/loginlog', '/registered'].filter(isLoginRoute).join())
  const O = 'http://127.0.0.1:9'
  check('停在原地：没事', strayOf(O + '/#/', { href: O + '/' }) === null && strayOf(O + '/a/', { href: O + '/a?x=1' }) === null)
  check('跳去登录页：认得出', JSON.stringify(strayOf(O + '/#/table', { href: O + '/#/login?redirect=/table' })) === '{"at":"/#/login","moved":true,"login":true}')
  check('正常跳转：只说跳到哪', JSON.stringify(strayOf(O + '/', { href: O + '/#/dashboard' })) === '{"at":"/#/dashboard","moved":true,"login":false}')
  check('地址没变、换成了登录框：也认得出，但不算跳走', JSON.stringify(strayOf(O + '/app', { href: O + '/app', gate: true })) === '{"at":"/app","moved":false,"login":true}')
  check('跳去的地址不像登录页、页面上却是登录框：也算被挡', JSON.stringify(strayOf(O + '/console/orders', { href: O + '/console/login', gate: true })) === '{"at":"/console/login","moved":true,"login":true}')
  check('要看的就是登录页：不算被挡', strayOf(O + '/login', { href: O + '/login', gate: true }) === null)
  check('登录状态里有 </script>：不会撑破脚本', !seedScript(O, { local: [['a', '</script>']], session: [] }).includes('</script>'))
  const snap = { url: 'http://127.0.0.1:9/', target: { kind: 'proxy' }, screens: [{ key: '/', url: 'http://127.0.0.1:9/', label: '/' }] }
  const p = pickScreens(snap, ['/#/table', '/', '//evil.com/x', '/__dsh_design__/login'], 4)
  check('没摆出来的路由也能直接看，跳不出这个地址', p.list.map((x) => x.url).join() === 'http://127.0.0.1:9/#/table,http://127.0.0.1:9/' && p.missing.length === 2, JSON.stringify(p))
  check('本地文件的设计不认路由', pickScreens({ ...snap, target: { kind: 'file' } }, ['/x'], 4).missing.length === 1)
}

// ── 一个要登录的后台：没登录跳 /login，数据 400ms 后才回来，还挂着一条长轮询 ──
const seen = []
const PAGE = (body) => `<!doctype html><html><head><title>后台</title><meta name="viewport" content="width=device-width"></head><body>${body}</body></html>`
const dev = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x')
  seen.push(u.pathname)
  const authed = /(^|; )sid=ok/.test(req.headers.cookie || '')
  if (u.pathname === '/poll') return // 一直不回
  if (u.pathname === '/api') return setTimeout(() => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ n: authed ? 42 : 0 })) }, 400)
  res.setHeader('Content-Type', 'text/html; charset=utf-8')
  const PW = '<input type=password style="width:200px;height:32px">'
  if (u.pathname === '/late') return res.end(PAGE(`<h1>稍等</h1><script>setTimeout(()=>location.replace('/login?late=1'),450)</script>`)) // 页面起来以后才自己跳去登录
  if (u.pathname === '/slow.js') return setTimeout(() => { res.setHeader('Content-Type', 'text/javascript'); res.end('1') }, 500)
  // 后台常见：数据到了，「加载中」的白层还要再蒙一会儿才收；?forever 一直不收
  if (u.pathname === '/mask') return res.end(PAGE(`<h1>列表</h1><div class="el-loading-mask" id=m style="position:absolute;inset:0;background:rgba(255,255,255,.9)"></div><div class="el-loading-mask" style="display:none"></div>${u.search ? '' : '<script>setTimeout(()=>{document.getElementById("m").remove()},1600)</script>'}`))
  if (u.pathname === '/dialog') return res.end(PAGE(`<h1>订单</h1><button id=add>新增订单</button> <button class="el-button"><i class="el-icon-delete"></i></button> <button onclick="fetch('/wipe')">删除</button> <div id=tab onclick="document.title='点了标签'">已通过</div> <button disabled>导出</button>
    <div id=m style="display:none;position:fixed;inset:80px;background:#fff;border:1px solid #ccc"><h2>新增订单</h2><p id=d style="color:#ccc">弹窗里很淡的字</p></div>
    <script>document.getElementById('add').addEventListener('click',(e)=>{if(!e.isTrusted)return;document.getElementById('m').style.display='block';fetch('/api')})</script>`))
  // 字上看不出来的：图标按钮点了直接写库；弹窗打开时用 POST 查数据；表单整页提交
  if (u.pathname === '/quiet') return res.end(PAGE(`<h1>工单</h1><button id=arc onclick="fetch('/api/ticket/archive',{method:'POST'}).catch(()=>{document.title='没收成'})">收起来</button>
    <button id=pick onclick="fetch('/api/dept/list',{method:'POST'}).then(()=>{document.title='部门来了'})">选部门</button>
    <form method=post action="/api/ticket/close"><button id=go>转交</button></form> <a id=bye href="/user/logout">换个账号</a>
    <a href="/ticket/ship/9">发货</a> <button onclick="alert('注意');location.href='/ticket/ship/8'">先提醒</button> <a href="/quiet?tab=2">第二页签</a> <a href="/customer/9">看客户</a> <button onclick="fetch('/ticket/ship?id=7').catch(()=>{})">发一下</button>
    <button onclick="fetch('/user/edit?id=3').then(()=>{document.title='取到了'})">编辑</button>${u.search ? '<script>document.title="第二页"</script>' : ''}`))
  // 新窗口：链接、表单、脚本、临时造的链接；系统确认框；组件库塞了空格的字；一整块里的删除；展开的菜单里有删除链接
  if (u.pathname === '/pop') return res.end(PAGE(`<h1>单据</h1><a target=_blank href="/user/logout?by=a">看详情</a> <form method=post target=_blank action="/api/bill/close"><button>打单子</button></form>
    <button onclick="const w=window.open('');w.location.href='/api/bill/delete/1';document.title='开完了'">预览单子</button>
    <button onclick="const a=document.createElement('a');a.target='_blank';a.href='/user/logout?by=b';a.click()">导一份</button>
    <button onclick="document.title=confirm('要处理这张单子吗？')?'处理了':'没处理'">处理</button> <button onclick="fetch('/wipe')">删 除</button> <button onclick="fetch('/wipe')">🗑 永久删除</button>
    <div class=card style="width:120px;padding:10px"><button onclick="fetch('/wipe')" style="width:100px;height:40px">删除</button></div>
    <button onclick="document.getElementById('mm').hidden=false">更多</button><p id=mm hidden><a href="/bill/delete/3">不要了</a> <a href="/bill/none">没有的页</a></p>`))
  if (u.pathname === '/form') return res.end(PAGE(`<form id=edit onsubmit="return false"><input id=inp style="width:200px;height:30px"></form><div><div><input id=kw style="width:200px;height:30px"><select id=st><option>全部<option>停用</select></div><button type=button id=find>查询</button></div><form id=seek onsubmit="return false"><input id=q2 style="width:200px;height:30px"><button>搜 索</button></form><div id=sh></div><script>document.getElementById('sh').attachShadow({mode:'open'}).innerHTML='<input id=in2 style="width:200px;height:30px">'</script>`))
  if (u.pathname === '/settings/password') return res.end(PAGE(`<aside><ul><li>概览</li><li>订单</li><li>设置</li></ul></aside><h1>安全设置</h1>${PW}`))
  if (u.pathname === '/change') return res.end(PAGE(`<h1>改密码</h1>${PW}${PW}${PW}`))
  if (u.pathname === '/hidden') return res.end(PAGE(`<h1>列表</h1><div style="opacity:0">${PW}</div><div style="visibility:hidden">${PW}</div>`))
  if (u.pathname === '/keep') return res.end(PAGE(`<h1 id=k></h1><script>document.getElementById('k').textContent=localStorage.getItem('left')||'干净';localStorage.setItem('left','上一页留的');document.cookie='left=1'</script>`))
  // 后端渲染的登录：表单整页提交，成了跳走，密码错了跳回来
  if (u.pathname === '/signin') return res.end(PAGE(`<h1>登录</h1><form method=post action="/enter"><input name=pw type=password style="width:200px;height:32px"><button>登录</button></form>`))
  if (u.pathname === '/enter') { let b = ''; req.on('data', (d) => { b += d }); return req.on('end', () => { res.writeHead(302, { Location: b === 'pw=right' ? '/hidden' : '/signin' }); res.end() }) }
  if (u.pathname === '/login') return res.end(u.search ? PAGE('<script src="/slow.js"></script><h1>登录</h1>' + PW) : PAGE('<h1>登录</h1><input type=text style="width:200px;height:32px"><input type=password style="width:200px;height:32px">'))
  if (!authed) { res.writeHead(302, { Location: '/login' }); return res.end() }
  res.end(PAGE(`<h1 id=t>加载中</h1><p id=who></p><script>
    window.http = document.cookie.includes('sid')
    document.getElementById('who').textContent = (localStorage.getItem('name') || '没名字') + (sessionStorage.getItem('tab') || '')
    fetch('/poll').catch(()=>{})
    fetch('/api').then(r=>r.json()).then(d=>{ document.getElementById('t').textContent='今日订单 '+d.n })
  </script>`))
})
await new Promise((r) => dev.listen(0, '127.0.0.1', r))
// 装成右侧栏：把页面放在框里，记下它发来的话
const panel = http.createServer((req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8')
  res.end(`<!doctype html><input id=chat><iframe id=f style="width:700px;height:500px"></iframe><script>const got=[];addEventListener('message',(e)=>{if(e.data&&e.data.dshDesign)got.push(e.data)});const f=document.getElementById('f');const say=(m)=>f.contentWindow.postMessage({dshDesign:1,...m},'*');f.onload=()=>say({type:'init'});f.src=decodeURIComponent(location.search.slice(1))</script>`)
})
await new Promise((r) => panel.listen(0, '127.0.0.1', r))
const hub = createHub({ parents: () => ['http://127.0.0.1:1', 'http://127.0.0.1:' + panel.address().port], log: () => {} })
const { origin } = await hub.open({ kind: 'proxy', port: dev.address().port })
// 页面是「哪一期」的：写在注入的脚本里，交登录状态时带回来
const eraNow = async () => Number(/"era":(\d+)/.exec(await (await fetch(origin + INTERNAL + 'picker.js')).text())[1])
const give = async (headers = {}, body = { names: [], local: [['name', '小王']], session: [['tab', '·一店']] }) => fetch(origin + INTERNAL + 'login', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', Cookie: 'sid=ok', ...headers }, body: typeof body === 'string' ? body : JSON.stringify({ era: await eraNow(), ...body }) })
try {
  check('没交过：没有登录状态', hub.loginFor(origin + '/') === null)
  check('别的网站发的不收', (await give({ Origin: 'http://evil.test' })).status === 403 && (await give({ 'Sec-Fetch-Site': 'cross-site' })).status === 403)
  check('不是 JSON 的不收（表单能跨站发）', (await give({ 'Content-Type': 'text/plain' })).status === 403)
  check('没有读的接口', (await fetch(origin + INTERNAL + 'login')).status === 405)
  check('写坏的、太大的不收', (await give({}, '{')).status === 400 && (await give({}, JSON.stringify({ local: [['a', 'x'.repeat(600 * 1024)]] }))).status === 413 && hub.loginFor(origin) === null)
  const ok = await give()
  check('右侧栏自己的页面交的：收下，什么都不回', ok.status === 204 && (await ok.text()) === '')
  check('不往开发服务器转', !seen.some((x) => x.startsWith('/__dsh')))
  const s = hub.loginFor(origin + '/a')
  check('按预览地址、开发服务器自己的地址都找得到', s && s.cookies[0].httpOnly === true && hub.loginFor(`http://localhost:${dev.address().port}/`) === s)
  check('别的地址拿不到', hub.loginFor('http://127.0.0.1:1/') === null && hub.loginFor('http://evil.test:' + dev.address().port) === null && hub.loginFor('x') === null)
  const file = await hub.open({ kind: 'file', root: import.meta.dirname })
  check('本地文件的预览没有这个接口', (await fetch(file.origin + INTERNAL + 'login', { method: 'POST', headers: { Origin: file.origin, 'Content-Type': 'application/json' }, body: '{}' })).status === 404)

  // 点开弹窗时哪些请求算改数据：拿不准的算会
  const say = (list) => list.filter(([m, p, body, type]) => writes({ url: 'http://localhost:8080' + p, method: m, postData: body }, type)).map(([m, p]) => m + ' ' + p).join()
  const reads = [['GET', '/api/order/1'], ['GET', '/src/views/Delete.vue?t=1'], ['GET', '/api/deleted'], ['GET', '/api/removed-items'], ['OPTIONS', '/api/order/delete'], ['POST', '/api/order/list'], ['POST', '/post/getPayInfo'], ['POST', '/api/v1/userList'], ['POST', '/search/orders'], ['POST', '/graphql', '{"query":"query A { orders { id } }"}'], ['POST', '/graphql', '{"query":"{ orders { id } }"}'],
    ['GET', '/user/edit?id=3', '', 'XHR'], ['GET', '/system/user/add', '', 'Document'], ['GET', '/user/edit?id=3&_t=171&dialog=1', '', 'XHR'], ['GET', '/admin/auth/user/1/change/?_popup=1', '', 'Document'], ['GET', '/system/dept/add/100?_=17', '', 'XHR'], ['POST', '/api/order/load'], ['POST', '/api/order/loadData'], ['POST', '/api/refund/page'], ['POST', '/api/refundList'], ['POST', '/user/info'], ['GET', '/api/sendRecords', '', 'XHR'], ['GET', '/index.php?r=order/list'], ['GET', '/api/order/getDeleteList', '', 'XHR'], ['GET', '/api/order/3', '', 'XHR'], ['POST', '/api/order/list/2', '', 'XHR'], ['POST', '/search', 'kw=1', 'Document'], ['POST', '/api/approve/getList', '{}', 'XHR']]
  const wr = [['GET', '/user/logOut'], ['GET', '/article/del.php?id=3'], ['GET', '/index.php?m=order&a=doDelete'], ['DELETE', '/api/order/list'], ['PUT', '/api/order/1'], ['POST', '/api/orders'], ['POST', '/api/order/updateList'], ['POST', '/user/profile'], ['POST', '/api/order/closeAll'], ['POST', '/api/resetOptions'], ['GET', '/order/ship?id=1', '', 'XHR'], ['GET', '/order/approve/3'], ['GET', '/index.php?r=order/ship&id=1', '', 'Document'], ['GET', '/user/add?name=a&phone=1', '', 'XHR'], ['GET', '/user/changeStatus?id=1&status=2', '', 'XHR'], ['POST', '/user/1/change/', 'name=a', 'Document'], ['POST', '/list/save'], ['POST', '/graphql', '{"query":"fragment F on A { id }\\nmutation B { del }"}'], ['POST', '/graphql', ''],
    ['POST', '/graphql', '{"query":"# x\\rmutation { del }"}'], ['POST', '/api/order/listDelete'], ['POST', '/api/order/pageSave'], ['POST', '/api/order/delete/list'], ['POST', '/api/order/findAndRemove'], ['GET', '/api/order/batchDelete?id=1'], ['GET', '/api/user/logout.json'], ['GET', '/api/order/approve/3', '', 'XHR'], ['GET', '/api/order/updateStatus?id=1', '', 'Fetch'], ['POST', '/orders/list', 'a=1', 'Document'], ['POST', '/api/list.php', 'action=delete&id=3', 'XHR'], ['POST', '/api/list', '_method=put', 'XHR']]
  check('认得出哪些请求会改数据', say(reads) === '' && say(wr).split(',').length === wr.length, say(reads) + ' | ' + say(wr))

  // ── 真浏览器 ──
  const bin = findBrowser()
  if (!bin) console.log('（没装 Chrome，跳过真浏览器）')
  else {
    const b = createBrowser({ bin })
    try {
      const login = hub.loginFor(origin)
      const read = `(async()=>({ t: document.querySelector('h1').textContent, who: (document.getElementById('who')||{}).textContent, js: window.http, at: location.pathname, href: window.__dshDesign.info().href, gate: window.__dshDesign.info().gate }))()`
      const open = (o) => b.withPage({ url: origin + '/home', w: 800, h: 600, dev: true, ...o }, async (page) => { await page.quiet(); return page.eval(read) })
      const out = await open({})
      check('没给登录状态：停在登录页，认得出是登录框', out.at === '/login' && out.gate === true, JSON.stringify(out))
      const t0 = Date.now()
      const inn = await open({ login })
      check('带着登录状态：看到登录后的页面', inn.at === '/home' && inn.who === '小王·一店', JSON.stringify(inn))
      check('等接口回来再看：不是「加载中」', inn.t === '今日订单 42', inn.t)
      check('挂着的长轮询不拖死', Date.now() - t0 < 12000, String(Date.now() - t0))
      check('HttpOnly 的 Cookie 页面脚本照样看不到', inn.js === false)
      const after = await open({})
      check('用完就扔：下一个没带的还是没登录', after.at === '/login', JSON.stringify(after))
      const gateAt = (path) => b.withPage({ url: origin + path, w: 800, h: 600, dev: true, login: NOBODY }, async (page) => { await page.quiet(); return page.eval('window.__dshDesign.info().gate') })
      const gs = await Promise.all(['/login', '/settings/password', '/change', '/hidden'].map(gateAt))
      check('登录框认得准：设置里的密码框、改密码的三个框、藏着的弹窗都不算', gs.join() === 'true,false,false,false', gs.join())
      const maskAt = (path) => b.withPage({ url: origin + path, w: 800, h: 600, dev: true, login: NOBODY }, async (page) => { const t = Date.now(); await page.quiet(); return { on: await page.eval('!!document.getElementById("m")'), ms: Date.now() - t } })
      const [masked, forever] = await Promise.all([maskAt('/mask'), maskAt('/mask?forever')])
      check('等「加载中」的白层收掉再拍；一直不收的也不会卡死', !masked.on && forever.on && forever.ms < 15000, JSON.stringify([masked, forever]))
      const wrapped = { withPage: (o, fn) => b.withPage({ ...o, dev: true, login: NOBODY }, fn) }
      const late = await shootAll(wrapped, { screens: [{ key: '/late', url: origin + '/late' }], size: [800, 600], at: 'top' })
      check('等着等着页面自己跳去登录页：照样截得到、说得清，不报错', !!late[0].jpg && late[0].stray?.login === true && late[0].stray.at === '/login', JSON.stringify({ ...late[0], jpg: !!late[0].jpg }))
      check('空身份：登录页看得到', (await b.withPage({ url: origin + '/login', w: 800, h: 600, dev: true, login: NOBODY }, (page) => page.eval(read))).at === '/login')

      // 装在右侧栏里：收工时重新载，填了一半的不冲掉；换了项目，旧的那一页自己请求重新载
      const inPanel = await b.withPage({ url: `http://127.0.0.1:${panel.address().port}/?${encodeURIComponent(origin + '/form')}`, w: 800, h: 600, store: true }, async (page) => {
        const wait = (ms) => new Promise((r) => setTimeout(r, ms))
        for (let i = 0; i < 60 && !(await page.eval(`got.some((x)=>x.type==='gate')`)); i++) await wait(50)
        const gentle = async () => { await page.eval(`got.length=0;say({type:'snapshot',gentle:true})`); await wait(200); return page.eval(`got.filter((x)=>x.type==='snap').length`) }
        const fill = (sel, text) => page.frameEval(`(()=>{const el=${sel};el.focus();document.execCommand('insertText',false,${JSON.stringify(text)})})()`)
        const clear = (id) => page.frameEval(`(()=>{const el=document.getElementById('${id}');el.focus();el.select();document.execCommand('delete')})()`)
        const out = { idle: await gentle() }
        await fill(`document.getElementById('inp')`, '写了一半')
        await page.eval(`document.getElementById('chat').focus()`)
        out.half = await gentle()
        await page.frameEval(`document.getElementById('edit').requestSubmit()`)
        out.refused = await gentle() // 脚本把提交拦下了（校验没过）：字还在，不算交了
        await fill(`document.getElementById('kw')`, '张三')
        const at = await page.frameEval(`(()=>{document.activeElement.blur();const r=document.getElementById('find').getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2]})()`)
        const box = await page.eval(`(()=>{const r=f.getBoundingClientRect();return [r.left+f.clientLeft,r.top+f.clientTop]})()`)
        await page.click(box[0] + at[0], box[1] + at[1])
        out.beside = await gentle() // 点了「查询」：只有它旁边那块用上了，另一张表单里的还留着
        await page.frameEval(`document.getElementById('inp').focus();document.activeElement.blur()`)
        out.again = await gentle() // 离开又点回来看了一眼：还是没交
        await clear('inp')
        await page.frameEval(`document.activeElement.blur()`)
        out.searched = await gentle()
        await fill(`document.getElementById('q2')`, '李四')
        await page.frameEval(`document.getElementById('seek').requestSubmit();document.activeElement.blur()`)
        out.seek = await gentle()
        await fill(`document.getElementById('sh').shadowRoot.getElementById('in2')`, '影子里的')
        await page.frameEval(`document.getElementById('sh').shadowRoot.activeElement.blur()`)
        out.shadow = await gentle()
        await page.frameEval(`document.getElementById('sh').remove()`)
        out.gone = await gentle()
        await page.eval('got.length=0')
        hub.forgetLogin(dev.address().port, true)
        await page.frameEval(`localStorage.setItem('x','1')`)
        for (let i = 0; i < 80 && !(await page.eval(`got.some((x)=>x.type==='oldPage')`)); i++) await wait(50)
        out.old = await page.eval(`got.filter((x)=>x.type==='oldPage').length`)
        return out
      })
      check('收工重新载：填了一半（点到聊天框去了、提交被拦下了、旁边点了查询、在 Shadow DOM 里）不冲掉；清空了、查过了、不在了的照常载', JSON.stringify([inPanel.idle, inPanel.half, inPanel.refused, inPanel.beside, inPanel.again, inPanel.searched, inPanel.seek, inPanel.shadow, inPanel.gone]) === '[1,0,0,0,0,1,1,0,1]', JSON.stringify(inPanel))
      check('换了项目：还开着的旧页面自己请求重新载，不会一直登录不上', inPanel.old >= 1, JSON.stringify(inPanel))

      // 后端渲染的项目登录完整页跳走：新的一页报「不是登录页」；密码错了又回到登录页的不报
      const jumped = await b.withPage({ url: `http://127.0.0.1:${panel.address().port}/?${encodeURIComponent(origin + '/signin')}`, w: 800, h: 600, store: true }, async (page) => {
        const wait = (ms) => new Promise((r) => setTimeout(r, ms))
        const until = async (js, ms) => { for (let i = 0; i < ms / 50; i++) { if (await page.eval(js)) return true; await wait(50) } return false }
        const send = async (pw) => { await page.eval('got.length=0'); await page.frameEval(`(()=>{const i=document.querySelector('input[type=password]');i.value='${pw}';i.form.requestSubmit()})()`) }
        const out = { gate: await until(`got.some((x)=>x.type==='gate'&&x.on)`, 5000) }
        await send('wrong')
        out.again = await until(`got.some((x)=>x.type==='gate'&&x.on)`, 5000)
        await wait(3500)
        out.wrong = await page.eval(`got.filter((x)=>x.type==='inside').length`)
        await send('right')
        out.right = await until(`got.some((x)=>x.type==='inside')`, 8000)
        return out
      })
      check('整页跳转的登录：进去了报一声，密码错了回到登录页的不报', jumped.gate && jumped.again && jumped.wrong === 0 && jumped.right, JSON.stringify(jumped))
      await give()

      // 量和截：没登录的说清楚，不拿登录页充数
      const dv = { withPage: (o, fn) => b.withPage({ ...o, dev: true }, fn) }
      const screens = [{ key: '/home', url: origin + '/home' }, { key: '/orders', url: origin + '/orders' }]
      const rows = await measureAll(dv, { screens, sizes: [[800, 600]], kind: 'web', dark: false })
      check('检查：被登录挡住的屏不量', rows.every((r) => /没登录，停在了 \/login/.test(r.error) && !r.issues.length), JSON.stringify(rows.map((r) => r.error)))
      const text = formatMeasure(rows, { sizes: [[800, 600]], existing: true })
      check('检查：开头就说怎么办，不许往项目里塞东西', /^⚠ 要登录才看得到：\/home、\/orders/.test(text) && /登录一次/.test(text) && /别往项目里加临时登录页/.test(text), text.slice(0, 200))
      const shots = await shootAll(dv, { screens, size: [800, 600], at: 'top' })
      check('截图：同一个登录页只给一张', shots.filter((x) => x.jpg).length === 1 && /和上面那张一样/.test(shots[1].error), JSON.stringify(shots.map((x) => x.error || 'jpg')))
      check('截图：说明里也讲清楚', loginNote(shots).includes('/home、/orders') && formatShots(shots, {}).startsWith('⚠'))

      // 整个工具走一遍
      const was = { ...studio }
      const snap = { url: origin + '/home', origin, targetKey: 'k', turns: 0, focus: '/home', kind: 'web', target: { kind: 'proxy', port: dev.address().port, path: '/home' }, screens: [{ key: '/home', url: origin + '/home', label: '/home' }] }
      Object.assign(studio, { tracker: { snapshot: () => snap, cwdOf: () => '/' }, browser: b, loginFor: hub.loginFor, liveRoute: () => '', log: () => {} })
      const exec = { agent: { session: { id: 's' } } }
      const imgs = { get: () => ({ saveImages: async (l) => l.map((x) => ({ id: x.name })) }) }
      const got = await checkTool.execute({ images: false }, exec, imgs)
      check('check_design：自动带上登录状态，还说了一声', /带着右侧栏里的登录状态/.test(got.text) && !/没登录/.test(got.text), got.text.slice(0, 300))
      const pic = await lookTool.execute({ screens: ['/orders'] }, exec, imgs)
      check('look_design：没摆出来的路由也能截，带着登录状态', pic.images?.length === 1 && /\/orders/.test(pic.text) && /登录状态/.test(pic.text), pic.text)
      // 先点开再看：弹窗里的问题量得出来；会改数据的不点
      const opened = await lookTool.execute({ screens: ['/dialog'], click: '新增订单' }, exec, imgs)
      check('look_design：先点开弹窗再截，说清楚是点开以后的', opened.images?.length === 1 && opened.text.includes('/dialog（点开「新增订单」）'), opened.text)
      const inside = await checkTool.execute({ screens: ['/dialog'], sizes: ['800x600'], click: '#add', images: false }, exec, imgs)
      const outside = await checkTool.execute({ screens: ['/dialog'], sizes: ['800x600'], images: false }, exec, imgs)
      check('check_design：点开以后弹窗里的字也量；没点开的不混在一起比', inside.text.includes('弹窗里很淡的字') && !outside.text.includes('弹窗里很淡的字') && !outside.text.includes('比上次'), inside.text + outside.text)
      const refuse = await Promise.all(['删除', '.el-button', '导出', '没有这个'].map((click) => lookTool.execute({ screens: ['/dialog'], click }, exec, imgs).then((x) => x.text)))
      check('先点开：真项目里删除（光一个垃圾桶图标也算）不点，灰的、没有的说清楚', !seen.includes('/wipe') && /会改数据，没点/.test(refuse[0]) && /会改数据，没点/.test(refuse[1]) && /是灰的/.test(refuse[2]) && /没找到能点的「没有这个」，页面上能点的有：新增订单/.test(refuse[3]), JSON.stringify(refuse))
      const div = await lookTool.execute({ screens: ['/dialog'], click: '已通过' }, exec, imgs)
      check('先点开：没用按钮标签做的标签页也点得到；「已通过」这种不当成审批', div.images?.length === 1 && div.text.includes('点了标签'), div.text)
      const guarded = await Promise.all(['收起来', '选部门', '转交', '换个账号'].map((click) => lookTool.execute({ screens: ['/quiet'], click }, exec, imgs)))
      const hits = seen.filter((x) => /archive|close|logout|dept/.test(x)).join()
      check('先点开：字上看不出会改数据的，请求也拦在浏览器里，图照截、说清楚；用 POST 查数据的放行', hits === '/api/dept/list' && guarded.every((x) => x.images?.length === 1)
        && /POST \/api\/ticket\/archive.*拦下了/.test(guarded[0].text) && guarded[1].text.includes('部门来了') && !/拦下/.test(guarded[1].text)
        && /POST \/api\/ticket\/close.*拦下了/.test(guarded[2].text) && /GET \/user\/logout，像是会改数据，拦下了/.test(guarded[3].text), hits + JSON.stringify(guarded.map((x) => x.text)))
      const jump = await Promise.all(['发货', '先提醒', '第二页签', '发一下', '编辑', '看客户'].map((click) => lookTool.execute({ screens: ['/quiet'], click }, exec, imgs)))
      check('先点开：要整页跳走的不跟（老后台「发货」常就是个链接），图照截、说清楚去哪；同一页换参数、取编辑表单的放行', !seen.some((x) => /ship/.test(x)) && jump.every((x) => x.images?.length === 1)
        && /GET \/ticket\/ship\/9，像是会改数据/.test(jump[0].text) && /要跳到 \/customer\/9，没跟过去/.test(jump[5].text) && !seen.includes('/customer/9') && /「注意」/.test(jump[1].text) && /GET \/ticket\/ship\/8，像是会改数据/.test(jump[1].text) && !/没跟过去|拦下/.test(jump[2].text) && jump[2].text.includes('第二页')
        && /GET \/ticket\/ship，像是会改数据/.test(jump[3].text) && jump[4].text.includes('取到了'), seen.filter((x) => /ship/.test(x)).join() + JSON.stringify(jump.map((x) => x.text)))
      const pop = (click) => lookTool.execute({ screens: ['/pop'], click }, exec, imgs)
      const pops = await Promise.all(['看详情', '打单子', '预览单子', '导一份'].map(pop))
      const leaked = () => seen.filter((x) => /by=|bill\/(?:close|delete)|wipe/.test(x)).join()
      check('先点开：要开新窗口的都不真开（新窗口里发什么管不着），说清楚想开哪个', leaked() === '' && pops.every((x) => x.images?.length === 1 && /要开新窗口/.test(x.text)) && pops[1].text.includes('POST /api/bill/close') && pops[2].text.includes('/api/bill/delete/1') && pops[2].text.includes('开完了'), leaked() + JSON.stringify(pops.map((x) => x.text)))
      const t1 = Date.now(), ask = await pop('处理')
      check('先点开：弹系统确认框的不卡死，不替用户确认，说清楚问的是什么', ask.images?.length === 1 && /「要处理这张单子吗？」（没替用户点确定）/.test(ask.text) && ask.text.includes('没处理') && Date.now() - t1 < 25000, ask.text)
      const sly = await Promise.all(['删除', '删 除', '永久删除', '.card'].map(pop))
      check('先点开：「删 除」「永久删除」、选中一整块正好点到里面的删除，都不点', leaked() === '' && sly.every((x) => /会改数据，没点/.test(x.text)), leaked() + JSON.stringify(sly.map((x) => x.text)))
      const no = await checkTool.execute({ screens: ['/pop'], sizes: ['800x600'], click: '永久删除' }, exec, imgs)
      check('check_design：没点成的照实说，不推给「没装浏览器」', /没量成/.test(no.text) && /会改数据，没点/.test(no.text) && !/Chrome/.test(no.text), no.text)
      const more = await checkTool.execute({ screens: ['/pop'], sizes: ['800x600'], click: '更多', images: false }, exec, imgs)
      check('check_design：真项目不查死链（「删除」「通过」常就是个链接，去打开等于替用户点）', leaked() === '' && !seen.includes('/bill/none') && !/一次都没量成|都能打开/.test(more.text), leaked() + more.text)
      const front = await lookTool.execute({ screens: ['/login'] }, exec, imgs)
      check('look_design：看登录页本身时不带', front.images?.length === 1 && !/登录状态/.test(front.text), front.text)
      studio.loginFor = () => null
      const keep = async () => (await lookTool.execute({ screens: ['/keep'] }, exec, imgs)).text
      await keep()
      const read2 = await studio.browser.withPage({ url: origin + '/keep', w: 800, h: 600, dev: true, login: NOBODY }, (page) => page.eval(`document.getElementById('k').textContent`))
      check('没登录过时也各开各的：上一页留下的存储、Cookie 不带到下一页', read2 === '干净', read2)
      studio.loginFor = hub.loginFor
      studio.liveRoute = () => '/orders'
      check('look_design：没点名就看用户眼前那页', /\/orders/.test((await lookTool.execute({}, exec, imgs)).text))
      Object.assign(studio, was)
    } finally { b.destroy() }
  }
  hub.forgetLogin(dev.address().port)
  check('换了项目：这个端口的登录状态清掉', hub.loginFor(origin) === null)
  await give()
  check('页面再交一次就又有了', hub.loginFor(origin) !== null)
  const old = await eraNow()
  hub.forgetLogin(dev.address().port, true)
  const stale = await give({}, { names: [], local: [['name', '旧']], session: [], era: old }), none = await give({}, { names: [], local: [], session: [], era: undefined })
  const kept = hub.loginFor(origin)
  await give({}, { names: [], local: [['name', '新']], session: [] })
  check('换了项目：旧项目那一页还开着，它再交来的不收（回 409，那一页自己会请求重新载）；新载入的页面交的才收', stale.status === 409 && none.status === 409 && kept === null && hub.loginFor(origin)?.local[0][1] === '新')
  const viaName = await new Promise((resolve) => { const u = new URL(origin); const q = http.request({ host: '127.0.0.1', port: u.port, path: INTERNAL + 'login', method: 'POST', headers: { Host: 'localhost:' + u.port, Origin: origin, 'Content-Type': 'application/json' } }, (r) => { r.resume(); resolve(r.statusCode) }); q.end('{}') })
  check('Host 对不上的不收', viaName === 403 && hub.loginFor(origin) !== null, String(viaName))
  hub.close((await hub.open({ kind: 'proxy', port: dev.address().port })).key)
  check('预览关了：登录状态跟着没了', hub.loginFor(origin) === null)
} finally {
  hub.closeAll()
  panel.closeAllConnections?.()
  panel.close()
  dev.closeAllConnections?.()
  dev.close()
}
console.log(`\n${pass} pass / ${fail} fail`)
process.exitCode = fail ? 1 : 0
