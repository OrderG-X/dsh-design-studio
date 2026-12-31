/**
 * 转成代码（handoff.js）：
 *   node test/test-handoff.mjs
 *
 * 认出现有项目（框架、Tailwind、TypeScript、包管理）；文件名 → 路由；几屏共用的部分；做出来的页面地址只认本机；
 * 交接说明的内容（屏和路由、跳转、设计变量、共用组件、交互、滑块、素材、做法）；
 * 本机装着 Chrome / Edge 时再真开一回：交接包的截图；compare_design 一样的页面差异很小、改过的页面标出差在哪
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import http from 'node:http'
import { IMAGE_FILE, imageDims, detectProject, projectFor, isCode, defaultFramework, routeOf, pagePathOf, sharedParts, slotHtml, isFramed, implUrl, implServe, handoffMd, handoffScreens, findHandoffScreen, buildHandoff, screenShotSize, compareScreens, diffIn, blockAt, FRAMEWORKS, defaultDest, pickedDest, within, localOnly, collectEmbeddedFonts, embeddedAssetsMd, embeddedTextFonts } from '../lib/handoff.js'
import { exportEmbeddedIcons, writeEmbeddedIcons, finishEmbeddedIcons, embeddedIconsMd } from '../lib/handoff-embedded.js'
import zlib from 'node:zlib'
import { compareTool, handoffTool, studio } from '../lib/index.js'
import { createHub } from '../lib/serve.js'
import { findBrowser, createBrowser } from '../lib/browser.js'

let pass = 0
let fail = 0
function check(name, ok, extra = '') {
  if (ok) { pass++; console.log(`✓ ${name}`) } else { fail++; console.log(`✗ ${name} ${extra}`) }
}
// 用 native：Windows 的临时目录是 RUNNER~1 这种短名，projectFor 往上找时按真实路径（长名）走
const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-handoff-')))

// ── 项目 ──
{
  const p = path.join(tmp, 'app')
  fs.mkdirSync(p)
  check('项目：没有 package.json 就不是项目', detectProject(p).pkg === false)
  fs.writeFileSync(path.join(p, 'package.json'), JSON.stringify({ name: 'shop-web', dependencies: { react: '18', 'react-dom': '18' }, devDependencies: { vite: '5', typescript: '5', tailwindcss: '3' } }))
  fs.writeFileSync(path.join(p, 'pnpm-lock.yaml'), '')
  const d = detectProject(p)
  check('项目：React + Vite、Tailwind、TypeScript、pnpm', d.pkg && d.framework === 'react' && d.label === 'React + Vite' && d.tailwind && d.ts && d.pm === 'pnpm' && d.name === 'shop-web', JSON.stringify(d))
  fs.writeFileSync(path.join(p, 'package.json'), JSON.stringify({ dependencies: { next: '15', react: '19' } }))
  check('项目：Next.js 排在 React 前面', detectProject(p).framework === 'next')
  fs.writeFileSync(path.join(p, 'package.json'), JSON.stringify({ dependencies: { nuxt: '3', vue: '3' } }))
  check('项目：Nuxt 算 vue', detectProject(p).framework === 'vue' && detectProject(p).label === 'Nuxt')
}
check('框架：九种都有名字，新建命令带项目名占位（原生小程序、纯 HTML、嵌入式没有脚手架）', Object.keys(FRAMEWORKS).join() === 'react,vue,next,html,uniapp,weapp,flutter,lvgl,qml' && FRAMEWORKS.react.create.includes('{name}') && FRAMEWORKS.uniapp.create.includes('{name}') && !FRAMEWORKS.html.create && !FRAMEWORKS.weapp.create)

// ── Flutter ──
{
  const app = path.join(tmp, 'flutter-app')
  const sub = path.join(app, 'lib', 'screens')
  fs.mkdirSync(sub, { recursive: true })
  fs.mkdirSync(path.join(app, 'web'))
  fs.writeFileSync(path.join(app, 'web', 'index.html'), '<div></div>')
  fs.writeFileSync(path.join(app, 'pubspec.yaml'), '\uFEFFname: flutter_app\r\ndependencies:\r\n  flutter:\r\n    sdk: flutter # Flutter SDK\r\nflutter:\r\n  uses-material-design: true\r\n')
  const flutter = detectProject(app)
  check('Flutter：有 Flutter SDK 依赖，识别为现有工程', flutter.framework === 'flutter' && flutter.label === 'Flutter' && !flutter.empty && !flutter.pkg && isCode(flutter))
  check('Flutter：现有子目录、未建的子目录和带 index.html 的 web/ 都沿用工程根', [sub, path.join(sub, 'new'), path.join(app, 'web')].every((dir) => projectFor(dir).dir === app && projectFor(dir).framework === 'flutter'))
  check('Flutter：默认跟现有工程，嵌入式设计仍默认 LVGL', defaultFramework(projectFor(sub), 'app') === 'same' && defaultFramework(flutter, 'embedded') === 'lvgl' && pickedDest(sub).dest === sub)

  const dart = path.join(tmp, 'dart_cli')
  fs.mkdirSync(dart)
  fs.writeFileSync(path.join(dart, 'pubspec.yaml'), 'name: dart_cli\ndescription: |\n  sdk: flutter\nenvironment:\n  sdk: ^3.0.0\ndependencies:\n  args: ^2.0.0 # sdk: flutter\n  cli:\n    path: |\n      sdk: flutter\n# dependencies:\n#   flutter: {sdk: flutter}\n')
  check('Flutter：纯 Dart 包的 SDK、注释和多行文本不误判', !detectProject(dart).framework && !isCode(projectFor(dart)) && defaultFramework(projectFor(dart), 'app') === 'react')
  fs.writeFileSync(path.join(dart, 'pubspec.yaml'), 'name: dart_cli\ndev_dependencies:\n  flutter_test: { sdk: "flutter" } # Flutter SDK\n')
  check('Flutter：也识别行内写法和开发依赖', detectProject(dart).framework === 'flutter')

  const root = path.join(tmp, 'flutter-design')
  fs.mkdirSync(path.join(root, 'components'), { recursive: true })
  fs.writeFileSync(path.join(root, 'index.html'), '<main><c-item-card></c-item-card><a href="detail.html">详情</a></main>')
  fs.writeFileSync(path.join(root, 'detail.html'), '<main><c-item-card></c-item-card><a data-back href="index.html">返回</a></main>')
  fs.writeFileSync(path.join(root, 'components', 'item-card.html'), '<article>商品</article>')
  fs.writeFileSync(path.join(root, 'tokens.css'), ':root { --color-primary: #1460de; }')
  fs.writeFileSync(path.join(root, 'icons.svg'), '<svg><symbol id="check" viewBox="0 0 24 24"/></svg>')
  const dest = path.join(tmp, 'flutter_new')
  const out = await buildHandoff(null, { root, kind: 'app', dest, project: detectProject(dest), framework: 'flutter' })
  const md = fs.readFileSync(out.file, 'utf8')
  const expected = ['Flutter（Dart，跨端 App / Web）', 'flutter --version', '停下并告知用户', 'flutter create flutter_new',
    'tokens.css', 'lib/theme/tokens.dart', 'ThemeData', 'ColorScheme', 'TextTheme', 'TextLeadingDistribution.even', '1:1', 'lib/screens/', 'MaterialApp.routes',
    'lib/widgets/item_card.dart', 'icons.svg', 'flutter pub add flutter_svg', 'flutter_svg', 'pubspec.yaml', 'flutter.assets', 'flutter.fonts', 'ThemeData.fontFamily', 'Navigator.maybePop',
    'flutter run -d web-server --web-port <端口> --no-web-resources-cdn', '热重启', 'compare_design', '本机地址', '模拟器截图', '图片路径', 'CanvasKit', '组件对齐', '`/detail`']
  const missing = expected.filter((s) => !md.includes(s))
  check('Flutter：HANDOFF.md 包含 SDK、脚手架、主题、路由、组件、资源和两种验收方式', md === out.md && !missing.length && !/npm |src\/styles\/tokens\.css|\.tsx/.test(md), missing.join('、'))
  const same = await buildHandoff(null, { root, kind: 'app', dest: sub, project: projectFor(sub), framework: 'same' })
  check('Flutter：same 用现有工程根，跳过脚手架', same.md.includes('Flutter（跟项目一样）') && same.md.includes(`做到：\`${app}\``) && same.md.includes('flutter pub get') && !same.md.includes('flutter create'))
  const react = path.join(tmp, 'react-host')
  fs.mkdirSync(react)
  fs.writeFileSync(path.join(react, 'package.json'), '{"dependencies":{"react":"19"}}')
  const mismatch = await buildHandoff(null, { root, dest: react, project: projectFor(react), framework: 'flutter' })
  check('Flutter：现有 React 工程里单独建 Flutter 子项目', mismatch.md.includes(`在 \`${react}\` 下新建独立 Flutter 子项目`) && mismatch.md.includes('flutter create flutter_app') && !mismatch.md.includes('沿用现有 Flutter 工程'))
  const otherTarget = await buildHandoff(null, { root, dest: app, project: projectFor(app), framework: 'react' })
  check('Flutter：明确选择 React 时单独建子项目且不撞 Flutter 自带 web/ 目录', otherTarget.md.includes('在 Flutter 工程下单独建立 React + Vite') && otherTarget.md.includes('web_app') && !otherTarget.md.includes('vite@latest web`') && !otherTarget.md.includes('flutter --version'))
}

// ── 小程序项目（issue #4）：uni-app（命令行 / HBuilderX）、微信原生、Taro ──
{
  const mp = path.join(tmp, 'mini')
  const mk = (name, files) => {
    const d = path.join(mp, name)
    for (const [f, c] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), typeof c === 'string' ? c : JSON.stringify(c)) }
    return d
  }
  const cli = mk('cli', { 'package.json': { name: 'wallet', dependencies: { '@dcloudio/uni-app': '3.0.0-4060620250520001', vue: '^3.4.21' }, devDependencies: { '@dcloudio/vite-plugin-uni': '3.0.0', typescript: '5' } }, 'src/pages.json': { pages: [{ path: 'pages/index/index' }] }, 'src/manifest.json': {}, 'index.html': '<div id="app"></div>' })
  const d1 = detectProject(cli)
  check('小程序：命令行建的 uni-app → uni-app（Vue 3），页面在 src/', d1.pkg && d1.framework === 'uniapp' && d1.label === 'uni-app（Vue 3）' && d1.pagesAt === 'src/' && d1.ts, JSON.stringify(d1))
  const cli2 = mk('cli2', { 'package.json': { dependencies: { '@dcloudio/uni-app': '^2.0.2', vue: '^2.6.11' } }, 'src/pages.json': '{ "pages": [] }' })
  check('小程序：Vue 2 的 uni-app 也认得出', detectProject(cli2).label === 'uni-app（Vue 2）')
  const hbx = mk('hbx', { 'manifest.json': '/* 应用配置 */\n{ "name": "钱包", "vueVersion": "3" }', 'pages.json': '{\n  // 页面\n  "pages": [{ "path": "pages/index/index" }]\n}', 'App.vue': '<script>export default {}</script>', 'pages/index/index.vue': '<template><view /></template>' })
  const d2 = detectProject(hbx)
  check('小程序：HBuilderX 建的 uni-app（没有 package.json，配置里有注释）→ 认得出，Vue 3', !d2.pkg && d2.framework === 'uniapp' && d2.hbx && d2.label === 'uni-app（HBuilderX，Vue 3）' && d2.pagesAt === '', JSON.stringify(d2))
  check('小程序：HBuilderX 没写 vueVersion → Vue 2', detectProject(mk('hbx2', { 'manifest.json': '{}', 'pages.json': '{"pages":[]}' })).label === 'uni-app（HBuilderX，Vue 2）')
  const hbx3 = mk('hbx3', { 'manifest.json': '{"vueVersion":"3"}', 'pages.json': '{"pages":[]}', 'package.json': { dependencies: { 'uview-plus': '3', dayjs: '1' } } })
  check('小程序：HBuilderX 项目装了 npm 包（有 package.json、没写 uni-app 依赖）→ 还是 HBuilderX 的 uni-app', detectProject(hbx3).framework === 'uniapp' && detectProject(hbx3).hbx && detectProject(hbx3).pkg)
  check('小程序：只有 manifest.json（网页的 PWA 清单）、或者 pages.json 没写 pages → 不算 uni-app', !detectProject(mk('pwa', { 'manifest.json': '{"name":"x"}', 'index.html': '<p>' })).framework && !detectProject(mk('half', { 'manifest.json': '{}', 'pages.json': '{}' })).framework)
  const wx = mk('wx', { 'project.config.json': { miniprogramRoot: 'miniprogram/', appid: 'wx123', compileType: 'miniprogram' }, 'miniprogram/app.json': { pages: ['pages/index/index'] } })
  const d3 = detectProject(wx)
  check('小程序：微信原生（project.config.json + miniprogram/app.json）→ 原生，页面在 miniprogram/', !d3.pkg && d3.framework === 'weapp' && d3.pagesAt === 'miniprogram/' && !d3.hbx, JSON.stringify(d3))
  check('小程序：原生小程序 app.json 在根目录、装了 Vant Weapp → 还是原生', detectProject(mk('wx2', { 'project.config.json': { appid: 'touristappid' }, 'app.json': { pages: [] }, 'package.json': { dependencies: { '@vant/weapp': '1' } } })).framework === 'weapp')
  check('小程序：miniprogramRoot 指到项目外面（../）不跟着走，按根目录找', detectProject(mk('wx3', { 'project.config.json': { miniprogramRoot: '../wx/miniprogram' }, 'app.json': {} })).pagesAt === '' && !detectProject(mk('wx4', { 'project.config.json': { miniprogramRoot: '../wx/miniprogram' } })).framework)
  check('小程序：只有 project.config.json、没有 app.json → 不算', !detectProject(mk('wx5', { 'project.config.json': {} })).framework)
  const taro = mk('taro', { 'package.json': { dependencies: { '@tarojs/taro': '4', react: '18' } }, 'project.config.json': { miniprogramRoot: 'dist/' }, 'dist/app.json': {} })
  check('小程序：Taro（编译过、dist 里有 app.json）→ Taro，不当原生', detectProject(taro).framework === 'taro' && detectProject(taro).label === 'Taro')
  const taroSr = mk('taro-sr', { 'package.json': { dependencies: { '@tarojs/taro': '4', react: '18' } }, 'config/index.ts': "const config = {\n  projectName: 'x',\n  designWidth: 750,\n  sourceRoot: 'client',\n  outputRoot: 'dist',\n}" })
  const taroBad = mk('taro-bad', { 'package.json': { dependencies: { '@tarojs/taro': '4' } }, 'config/index.js': "module.exports = { sourceRoot: '../outside' }" })
  check('小程序：Taro 的源码目录照 config/index 的 sourceRoot（没写是 src/，出了项目的不认）', detectProject(taro).pagesAt === 'src/' && detectProject(taroSr).pagesAt === 'client/' && detectProject(taroBad).pagesAt === 'src/', JSON.stringify([detectProject(taro).pagesAt, detectProject(taroSr).pagesAt, detectProject(taroBad).pagesAt]))
  check('默认框架：HBuilderX / 原生小程序 → 跟项目一样；小程序设计放空文件夹 → uni-app；别的设计照旧 React', defaultFramework(d2, 'miniprogram') === 'same' && defaultFramework(d3, 'web') === 'same' && defaultFramework(detectProject(path.join(mp, 'nope')), 'miniprogram') === 'uniapp' && defaultFramework(null, 'miniprogram') === 'uniapp' && defaultFramework(null, 'app') === 'react' && defaultFramework(null) === 'react')
  const des = path.join(mp, 'wallet-design')
  check('选的文件夹：HBuilderX 项目 / 它里面的 pages → 就放这里，算那个项目', pickedDest(hbx, des).dest === hbx && !pickedDest(hbx, des).why && pickedDest(path.join(hbx, 'pages'), des).dest === path.join(hbx, 'pages') && projectFor(path.join(hbx, 'pages', 'index')).dir === hbx && projectFor(path.join(wx, 'miniprogram')).dir === wx)
  check('放哪：会话目录是 HBuilderX 项目 → 放会话目录', defaultDest(des, hbx, detectProject(hbx)) === hbx)
  check('页面路径：index / home → pages/index/index，别的 pages/名字/名字；Taro 是 index', pagePathOf('home.html') === 'pages/index/index' && pagePathOf('My Cart.html') === 'pages/my-cart/my-cart' && pagePathOf('menu.html', 'taro') === 'pages/menu/index')
}
check('路由：index / home → /，别的 /名字', routeOf('index.html') === '/' && routeOf('Home.html') === '/' && routeOf('Order Detail.html') === '/order-detail' && routeOf('cart.htm') === '/cart')
{
  const parts = sharedParts(new Map([
    ['home.html', '<header class="topbar"><a class="topbar-logo">x</a></header><main class="hero"></main><nav class="tabbar active"></nav>'],
    ['cart.html', '<header class="topbar"></header><div class="list"></div><nav class="tabbar"></nav>'],
    ['me.html', '<nav class="tabbar"></nav><span class="topbar">x</span>'],
  ]))
  check('共用：几屏都有的外层 class 列出来（里面的 topbar-logo、状态 class 不算）', parts.map((p) => `${p.cls}:${p.n}`).join() === 'tabbar:3,topbar:2', JSON.stringify(parts))
}
{
  // #25 套了外框：外框是宿主画的，几屏都有的外框 class 不算「共用部分」，只看槽位里的
  const shell = (main) => `<div class="dsh-app" data-frame="dsh/view"><aside class="dsh-side"><div class="dsh-row on">会话</div></aside><div class="dsh-tabs"><div class="dsh-tab on"><span data-slot="tab-label">书稿</span></div></div><div data-slot="main">${main}</div></div>`
  const fp = sharedParts(new Map([
    ['write.html', shell('<div class="toolbar"><div class="toolbar-btn">a</div></div><section class="editor"><div>x</div></section>')],
    ['flow.html', shell('<div class="toolbar"></div><ul class="steps"></ul>')],
  ]))
  check('共用：套了外框的页面只看槽位里的（dsh-app / dsh-side 这些外框 class 不列，toolbar 照列）', fp.map((p) => `${p.cls}:${p.n}`).join() === 'toolbar:2', JSON.stringify(fp))
  check('外框认法和体检一样：DSH 自带的 / 带外框库那段 template 的才算；普通页面里写了 data-frame="phone" 的手机示意框不算', isFramed(shell('')) && isFramed('<template id="dsh-frame">{}</template><div data-frame="pop/main"><div data-slot="main"></div></div>') && !isFramed('<div class="mock" data-frame="phone"><div data-slot="main"><header class="topbar"></header></div></div>') && !isFramed('<div data-frame="dsh/view"></div>'))
  check('槽位：嵌套同名标签配对对、自闭合不算层；没套外框原样给', slotHtml(shell('<div class="a"><div class="b"><img src="x"/></div></div><br/>')) === '书稿\n<div class="a"><div class="b"><img src="x"/></div></div><br/>' && slotHtml('<div class="x">plain</div>') === '<div class="x">plain</div>', JSON.stringify(slotHtml(shell('<div class="a"><div class="b"><img src="x"/></div></div><br/>'))))
}
check('地址：端口 → localhost；本机地址原样；本地文件 → file://', implUrl('5173') === 'http://localhost:5173/' && implUrl('http://127.0.0.1:3000/login') === 'http://127.0.0.1:3000/login' && implUrl('localhost:8080/a') === 'http://localhost:8080/a')
{
  let msg = ''
  try { implUrl('https://example.com') } catch (e) { msg = e.message }
  check('地址：别的网站不比', /只比本机/.test(msg), msg)
  msg = ''
  try { implUrl('nope.html', tmp) } catch (e) { msg = e.message }
  check('地址：本地文件不存在说清楚', /找不到/.test(msg))
  // 记下来的 file:// 地址再拿来比（右侧栏「重新比」）、文件夹用里面的 index.html、不是网页不比
  const site = path.join(tmp, 'impl-site')
  fs.mkdirSync(site, { recursive: true })
  fs.writeFileSync(path.join(site, 'index.html'), '<p>hi</p>')
  fs.writeFileSync(path.join(site, 'a.html'), '<p>a</p>')
  fs.writeFileSync(path.join(site, 'notes.txt'), 'x')
  const fileA = implUrl('a.html', site)
  check('地址：本地 HTML → file://，记下来的 file:// 再给一次还认', fileA.startsWith('file://') && implUrl(fileA) === fileA, fileA)
  check('地址：给文件夹用里面的 index.html', implUrl(site) === implUrl(path.join(site, 'index.html')))
  msg = ''
  try { implUrl('notes.txt', site) } catch (e) { msg = e.message }
  check('地址：不是 .html 的文件不比', /只比网页/.test(msg), msg)
  fs.writeFileSync(path.join(site, 'shot.PNG'), 'x')
  check('地址：截图文件（PNG / JPG）也能比，不带 #参数', implUrl('shot.PNG', site).endsWith('/shot.PNG') && IMAGE_FILE.test('a.jpeg') && !IMAGE_FILE.test('a.svg'))
  msg = ''
  try { implUrl(tmp) } catch (e) { msg = e.message }
  check('地址：没有 index.html 的文件夹不比', /index\.html/.test(msg), msg)
  check('地址：本地 HTML 带 #路由 / ?参数 原样留着（file:// 再给一次也留着）', implUrl('a.html#/login', site).endsWith('a.html#/login') && implUrl(implUrl('a.html?x=1#/y', site)).endsWith('a.html?x=1#/y'))
  check('地址：网络共享里的文件不比', ['//srv/share/a.html', '\\\\srv\\share\\a.html', 'file://srv/share/a.html'].every((x) => { try { implUrl(x, site); return false } catch (e) { return /网络共享/.test(e.message) } }))
  // 预览服务器的根：默认 HTML 所在文件夹（Vite 的 /assets）；引用了 ../ 就往上提，最多 3 层
  fs.mkdirSync(path.join(site, 'pages', 'deep'), { recursive: true })
  fs.writeFileSync(path.join(site, 'pages', 'login.html'), '<link href="../css/app.css"><img src="x.png">')
  fs.writeFileSync(path.join(site, 'pages', 'deep', '我 的.html'), '<style>@import url("../../../../../../a.css")</style>')
  const sv0 = implServe(path.join(site, 'a.html'))
  const sv1 = implServe(path.join(site, 'pages', 'login.html'), site)
  const sv3 = implServe(path.join(site, 'pages', 'deep', '我 的.html'), tmp)
  check('预览根：没引用上级 → HTML 所在文件夹', sv0.root === site && sv0.rel === '/a.html', JSON.stringify(sv0))
  check('预览根：引用了 ../css → 提一层，地址带子文件夹', sv1.root === site && sv1.rel === '/pages/login.html', JSON.stringify(sv1))
  let linked = false
  try { fs.symlinkSync(path.join(site, 'pages', 'login.html'), path.join(site, 'pages', 'link.html')); linked = true } catch { /* Windows 没权限建软链接：跳过这项 */ }
  if (linked) check('预览根：软链接不读、不往上提', implServe(path.join(site, 'pages', 'link.html'), site).root === path.join(site, 'pages'))
  check('预览根：会话目录外的 HTML 不往上提', implServe(path.join(site, 'pages', 'login.html'), path.join(tmp, 'elsewhere')).root === path.join(site, 'pages'))
  check('预览根：在会话目录里就不提出会话目录', implServe(path.join(site, 'pages', 'deep', '我 的.html'), path.join(site, 'pages')).root === path.join(site, 'pages'))
  check('预览根：不提到家目录', (() => { const d = path.join(os.homedir(), 'dsh-impl-no-such', 'x.html'); return implServe(d).root === path.dirname(d) })())
  check('预览根：../ 再多也最多提 3 层，文件名按段编码', sv3.root === path.dirname(site) && sv3.rel.endsWith('/impl-site/pages/deep/' + encodeURIComponent('我 的.html')), JSON.stringify(sv3))
  check('地址：~/ 按家目录算', (() => { try { implUrl('~/dsh-impl-no-such-file.html') } catch (e) { return e.message.includes(os.homedir()) } return false })())
}
check('本机：localhost / 127.0.0.1 / ::1、本地文件算；外网、别的协议不算', localOnly('http://localhost:5173/a') && localOnly('https://127.0.0.1/') && localOnly('http://[::1]:3000/') && localOnly('file:///tmp/a.html') && localOnly('about:blank') && !localOnly('http://example.com/') && !localOnly('http://localhost.evil.com/') && !localOnly('ftp://localhost/') && !localOnly('不是地址'))

// ── 代码放哪 ──
{
  const ws = path.join(tmp, 'ws')
  const des = path.join(ws, 'Shop Design')
  fs.mkdirSync(des, { recursive: true })
  check('放哪：会话目录没项目、设计目录在它下面 → 会话目录里新建 <名字>-app', defaultDest(des, ws, detectProject(ws)) === path.join(ws, 'shop-design-app'))
  fs.writeFileSync(path.join(ws, 'package.json'), '{"dependencies":{"react":"18"}}')
  check('放哪：会话目录是个项目（设计目录在它里面也行）→ 就放会话目录', defaultDest(des, ws, detectProject(ws)) === ws)
  fs.writeFileSync(path.join(des, 'package.json'), '{"dependencies":{"react":"18"}}')
  check('放哪：会话目录就是设计目录（有 package.json 也一样）→ 放旁边，不放进设计目录', defaultDest(des, des, detectProject(des)) === path.join(ws, 'shop-design-app'))
  check('放哪：设计目录在别处 → 放设计目录旁边', defaultDest(des, path.join(tmp, 'other'), detectProject(path.join(tmp, 'other'))) === path.join(ws, 'shop-design-app'))
  check('放哪：已经叫 xx-app 的设计 → xx-app-code', defaultDest(path.join(tmp, 'my-app'), tmp, null) === path.join(tmp, 'my-app-code'))
  // 会话目录有 package.json 就算项目（后端也一样）：放哪个子目录让写代码的模型看清结构定
  const be = path.join(tmp, 'be')
  fs.mkdirSync(path.join(be, 'designs', 'shop'), { recursive: true })
  fs.writeFileSync(path.join(be, 'package.json'), '{"dependencies":{"express":"4"}}')
  check('放哪：会话目录是后端项目 → 照样放会话目录（和选这个文件夹一样）', defaultDest(path.join(be, 'designs', 'shop'), be, detectProject(be)) === be && pickedDest(be, path.join(be, 'designs', 'shop')).dest === be)
  // 右侧栏「选文件夹」选了哪个
  const pk = path.join(tmp, 'picked')
  fs.mkdirSync(path.join(pk, 'empty'), { recursive: true })
  fs.writeFileSync(path.join(pk, 'empty', '.DS_Store'), '')
  fs.mkdirSync(path.join(pk, 'proj'))
  fs.writeFileSync(path.join(pk, 'proj', 'package.json'), '{"dependencies":{"vue":"3"}}')
  fs.writeFileSync(path.join(pk, 'notes.md'), 'x')
  const pd = (dir) => { const r = pickedDest(dir, des); return `${r.dest}|${r.why}` }
  check('选的文件夹：是个项目 → 就放进去', pd(path.join(pk, 'proj')) === `${path.join(pk, 'proj')}|`)
  check('选的文件夹：空的（只有 .DS_Store）→ 就放进去', pd(path.join(pk, 'empty')) === `${path.join(pk, 'empty')}|`)
  check('选的文件夹：还不存在 → 就用它', pd(path.join(pk, 'new')) === `${path.join(pk, 'new')}|`)
  check('选的文件夹：有别的东西（比如 ~/Projects）→ 在里面新建 <名字>-app', pd(pk) === `${path.join(pk, 'shop-design-app')}|nested`)
  // 有 package.json 或 index.html 的都算项目，就放进去：后端、monorepo 根目录也一样（不猜是不是前端，交接说明让模型看清结构）
  fs.mkdirSync(path.join(pk, 'api'))
  fs.writeFileSync(path.join(pk, 'api', 'package.json'), '{"dependencies":{"express":"4"}}')
  fs.mkdirSync(path.join(pk, 'mono'))
  fs.writeFileSync(path.join(pk, 'mono', 'package.json'), '{"private":true,"workspaces":["packages/*"]}')
  fs.mkdirSync(path.join(pk, 'static'))
  fs.writeFileSync(path.join(pk, 'static', 'index.html'), '<h1>x</h1>')
  fs.mkdirSync(path.join(pk, 'readme'))
  fs.writeFileSync(path.join(pk, 'readme', 'README.md'), '# x')
  check('选的文件夹：后端、monorepo 根目录（有 package.json）→ 就放进去', pd(path.join(pk, 'api')) === `${path.join(pk, 'api')}|` && pd(path.join(pk, 'mono')) === `${path.join(pk, 'mono')}|`)
  check('选的文件夹：没有 package.json 的纯 HTML 站点（有 index.html）→ 就放进去', pd(path.join(pk, 'static')) === `${path.join(pk, 'static')}|` && detectProject(path.join(pk, 'static')).site && !detectProject(path.join(pk, 'static')).pkg)
  check('选的文件夹：只有 README 的文件夹（不是项目）→ 在里面新建', pd(path.join(pk, 'readme')) === `${path.join(pk, 'readme', 'shop-design-app')}|nested`)
  fs.mkdirSync(path.join(pk, 'repo', '.git'), { recursive: true })
  fs.writeFileSync(path.join(pk, 'repo', 'README.md'), '# x')
  check('选的文件夹：刚建的仓库（有 .git，只有 README）→ 就放进去', pd(path.join(pk, 'repo')) === `${path.join(pk, 'repo')}|`)
  // 选了项目里面的子目录（src/pages）→ 就放这里，算那个项目的（不在里面另起一个新项目）
  fs.mkdirSync(path.join(pk, 'proj', 'src', 'pages'), { recursive: true })
  fs.writeFileSync(path.join(pk, 'proj', 'src', 'main.js'), '')
  fs.writeFileSync(path.join(pk, 'proj', 'src', 'pages', 'Home.vue'), '')
  const sub = path.join(pk, 'proj', 'src')
  check('选的文件夹：现有项目里的子目录（src）→ 就放这里，框架跟那个项目', pd(sub) === `${sub}|` && projectFor(sub).dir === path.join(pk, 'proj') && defaultFramework(projectFor(sub)) === 'same' && defaultFramework(projectFor(path.join(sub, 'pages'))) === 'same')
  if (process.platform !== 'win32') {
    fs.symlinkSync(sub, path.join(tmp, 'src-link'))
    check('选的文件夹：软链接到项目里的子目录 → 按真实位置认出那个项目', pd(path.join(tmp, 'src-link')) === `${path.join(tmp, 'src-link')}|` && projectFor(path.join(tmp, 'src-link')).dir === path.join(pk, 'proj'))
  }
  check('项目：自己就是项目的不往上找；哪个项目都不在里面的、还不存在的（要新建）→ 就是它自己', projectFor(path.join(pk, 'proj')).dir === path.join(pk, 'proj') && !projectFor(path.join(pk, 'readme')).pkg && !projectFor(path.join(pk, 'proj', 'src', 'new-app')).pkg)
  fs.mkdirSync(path.join(pk, 'shop-design-app'))
  fs.writeFileSync(path.join(pk, 'shop-design-app', 'home.html'), 'x')
  check('选的文件夹：本来就叫 <名字>-app（上回转成纯 HTML 放过，没有 index.html）→ 就放这里，不再套一层', pd(path.join(pk, 'shop-design-app')) === `${path.join(pk, 'shop-design-app')}|`)
  check('选的文件夹：选了设计目录本身 → 改放设计目录旁边（说是 beside）', pd(des) === `${path.join(ws, 'shop-design-app')}|beside`)
  fs.mkdirSync(path.join(des, 'sub'))
  check('选的文件夹：选了设计目录里的空文件夹 → 也改放旁边', pd(path.join(des, 'sub')) === `${path.join(ws, 'shop-design-app')}|beside`)
  // 像不像 monorepo 根目录（只用来在交接说明里提醒放进子包）：workspaces / lerna / pnpm-workspace 列了别的包；只列 '.' 的、pnpm-workspace 只写设置的不算
  const mk = (name, files) => { const d = path.join(pk, name); for (const [f, c] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), c) } return d }
  let mi = 0
  const isMono = (files) => detectProject(mk(`mono-${++mi}`, files)).mono
  check('monorepo 根目录：workspaces 数组 / {packages} / lerna.json / pnpm-workspace 两种写法都认得', isMono({ 'package.json': '{"workspaces":["apps/*"]}' }) && isMono({ 'package.json': '{"workspaces":{"packages":["apps/*"]}}' }) && isMono({ 'package.json': '{}', 'lerna.json': '{}' }) && isMono({ 'package.json': '{}', 'pnpm-workspace.yaml': 'packages:\n  - apps/*\n' }) && isMono({ 'package.json': '{}', 'pnpm-workspace.yaml': "packages: ['apps/*', \"packages/*\"]\n" }))
  check('monorepo 根目录：只列了自己（\'.\'）、pnpm-workspace 只写设置、没有 workspaces → 不算', !isMono({ 'package.json': '{"workspaces":["."]}' }) && !isMono({ 'package.json': '{}', 'pnpm-workspace.yaml': "packages:\n  - '.'\nonlyBuiltDependencies:\n  - esbuild\n" }) && !isMono({ 'package.json': '{}', 'pnpm-workspace.yaml': 'onlyBuiltDependencies:\n  - esbuild\n' }) && !isMono({ 'package.json': '{"dependencies":{"react":"19"}}' }))
  const preact = mk('preact', { 'package.json': '{"dependencies":{"preact":"10"}}', 'src/index.js': '' })
  check('框架：Preact / Ember / React Native 也认得出', detectProject(preact).label === 'Preact' && detectProject(mk('ember', { 'package.json': '{"devDependencies":{"ember-source":"5"}}' })).label === 'Ember' && detectProject(mk('rn', { 'package.json': '{"dependencies":{"react":"19","react-native":"0.80"}}' })).label === 'React Native')
  check('monorepo 根目录：Windows 换行（CRLF）、带 BOM 的 pnpm-workspace.yaml 也认得', isMono({ 'package.json': '{}', 'pnpm-workspace.yaml': 'packages:\r\n  - "apps/*"\r\n' }) && isMono({ 'package.json': '{}', 'pnpm-workspace.yaml': '\uFEFFpackages:\n  - apps/*\n' }))
  check('monorepo 根目录：Nx 集成式（nx.json，根上没有 project.json）算；Nx 单项目（有 project.json）不算', isMono({ 'package.json': '{"devDependencies":{"nx":"20"}}', 'nx.json': '{}' }) && !isMono({ 'package.json': '{"devDependencies":{"nx":"20"}}', 'nx.json': '{}', 'project.json': '{}' }))
  const odd = (c) => { const d = mk(`odd-${++mi}`, { 'package.json': c }); try { return detectProject(d).pkg } catch (e) { return 'throw ' + e.message } }
  check('package.json 是 null / 数组 / 写坏了 / 带 BOM：不抛错，能读的照读', odd('null') === false && odd('[1]') === false && odd('{oops') === false && odd('\uFEFF{"dependencies":{"vue":"3"}}') === true)
  check('默认框架：嵌入式屏幕的设计放进纯 HTML 站点 / React 项目 → 还是 LVGL（只出 LVGL / QML）', defaultFramework(detectProject(path.join(pk, 'static')), 'embedded') === 'lvgl' && defaultFramework(detectProject(preact), 'embedded') === 'lvgl')
  check('默认框架：认得出的项目跟它一样、纯 HTML 站点纯 HTML、别的 React', defaultFramework(detectProject(preact)) === 'same' && defaultFramework(detectProject(path.join(pk, 'static'))) === 'html' && defaultFramework(detectProject(path.join(pk, 'api'))) === 'react' && defaultFramework(detectProject(path.join(pk, 'nope'))) === 'react' && defaultFramework(null) === 'react')
  const ng = mk('ng', { 'package.json': '{"dependencies":{"@angular/core":"20"}}', 'src/index.html': '<app-root></app-root>', 'src/main.ts': '' })
  const lib = mk('lib', { 'package.json': '{"name":"lib"}', 'docs/index.html': '<h1>docs</h1>' })
  check('选的文件夹：Angular / webpack 项目里带 index.html 的 src → 算那个项目（框架跟它）；认不出框架的库仓库里的 docs/ 站点 → 还是纯 HTML', pd(path.join(ng, 'src')) === `${path.join(ng, 'src')}|` && projectFor(path.join(ng, 'src')).dir === ng && defaultFramework(projectFor(path.join(ng, 'src'))) === 'same' && projectFor(path.join(lib, 'docs')).site && !projectFor(path.join(lib, 'docs')).pkg && defaultFramework(projectFor(path.join(lib, 'docs'))) === 'html', JSON.stringify([pd(path.join(ng, 'src')), defaultFramework(projectFor(path.join(ng, 'src'))), defaultFramework(projectFor(path.join(lib, 'docs')))]))
  check('在里面：本身、子目录、还没建的子目录都算；旁边的不算', within(des, des) && within(path.join(des, 'src'), des) && within(path.join(des, 'a', 'b'), des) && !within(path.join(ws, 'Shop Design-app'), des) && !within(ws, des))
  if (process.platform !== 'win32') {
    fs.symlinkSync(des, path.join(tmp, 'alias'))
    check('在里面：软链接的别名也认得出是设计目录', within(path.join(tmp, 'alias'), des) && within(path.join(tmp, 'alias', 'src'), des))
  }
  if (process.platform === 'darwin' || process.platform === 'win32') check('在里面：大小写不同也算（mac / Windows）', within(path.join(ws, 'shop design', 'src'), des))
}

// ── 嵌入式工程和交接包 ──
{
  const mk = (name, files) => {
    const dir = path.join(tmp, name)
    for (const [rel, source] of Object.entries(files)) {
      const file = path.join(dir, rel)
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(file, source)
    }
    return dir
  }
  const version = (major, minor, patch) => `#define LVGL_VERSION_MAJOR ${major}\n#define LVGL_VERSION_MINOR ${minor}\n#define LVGL_VERSION_PATCH ${patch}\n`
  const cube = mk('cube', {
    'Middlewares/Third_Party/lvgl/lvgl.h': version(8, 3, 11),
    'Core/Inc/lv_conf.h': '// #define LV_COLOR_DEPTH 32\n#define LV_COLOR_DEPTH (16)\n#define LV_USE_FONT_COMPRESSED 0',
    'station.ioc': '',
    'Debug/lvgl/lv_version.h': version(9, 6, 0),
  })
  const cubeProject = detectProject(cube)
  check('嵌入式工程：LVGL 8.3 的 lvgl.h、CubeIDE 和 lv_conf.h', isCode(cubeProject) && !cubeProject.pkg && cubeProject.framework === 'lvgl' &&
    cubeProject.label === 'LVGL 8.3（STM32CubeIDE，16 位色）' && cubeProject.lvgl.patch === 11 && cubeProject.lvgl.fontCompressed === 0 &&
    cubeProject.lvgl.at === 'Middlewares/Third_Party/lvgl', JSON.stringify(cubeProject))
  const settings = {
    'Middlewares/Third_Party/lvgl/lv_version.h': '#warning deprecated\n#include "../include/lvgl/lv_version.h"', // 9.6 真文件就是这么写的
    'Middlewares/Third_Party/lvgl/include/lvgl/lv_version.h': version(9, 6, 0),
    'CMakeLists.txt': 'project(firmware)',
    'lv_conf.h': '#define LV_COLOR_FORMAT_DEFAULT LV_COLOR_FORMAT_RGB565\n#define LV_USE_FONT_COMPRESSED 1',
  }
  const modern = mk('lvgl96', settings)
  const modernProject = detectProject(modern)
  check('嵌入式工程：LVGL 9.6 转发头、CMake 和新版色格式', modernProject.framework === 'lvgl' &&
    modernProject.label === 'LVGL 9.6（CMake，16 位色）' && modernProject.lvgl.fontCompressed === 1 &&
    modernProject.lvgl.at === 'Middlewares/Third_Party/lvgl', JSON.stringify(modernProject))
  const middle = mk('lvgl92', { 'lib/lvgl/lv_version.h': version(9, 2, 2), 'platformio.ini': '' })
  const skips = mk('no-embedded', Object.fromEntries(['.git', 'build', 'Debug', 'Release', 'node_modules', 'a/b/c/d/e']
    .map((dir) => [dir + '/lv_version.h', version(9, 6, 0)])))
  check('嵌入式工程：跳过构建目录和四层以外的头文件', detectProject(skips).framework === '')
  // 工作区里放着几个工程：工作区本身不算工程（不然代码会被放进工作区根目录、跟着子工程的版本写）
  const ews = mk('emb-ws', { 'fw-a/Middlewares/Third_Party/lvgl/lvgl.h': version(8, 3, 11), 'fw-a/a.ioc': '', 'fw-b/lib/lvgl/lv_version.h': version(9, 6, 0), 'fw-b/platformio.ini': '', 'notes/readme.md': 'x' })
  check('嵌入式工程：只有子文件夹里是工程的工作区不算工程；子工程各认各的', detectProject(ews).framework === '' && detectProject(path.join(ews, 'fw-a')).lvgl?.major === 8 && detectProject(path.join(ews, 'fw-b')).lvgl?.minor === 6
    && projectFor(path.join(ews, 'fw-b', 'ui')).lvgl?.minor === 6, JSON.stringify(detectProject(ews)))
  // 工程里另放着一份别的 LVGL（例子、备份）：只认常放的位置
  const odd = mk('odd', { 'lib/lvgl/lv_version.h': version(9, 2, 2), 'platformio.ini': '', 'docs/old/backup/x/lv_version.h': version(8, 3, 0) })
  check('嵌入式工程：只认 LVGL 常放的位置', detectProject(odd).lvgl?.minor === 2, JSON.stringify(detectProject(odd).lvgl))
  const qt6 = mk('qt6', { 'CMakeLists.txt': '# find_package(Qt5 COMPONENTS Quick)\nfind_package(Qt6 6.5 REQUIRED COMPONENTS\n  Core Quick)\nqt_add_qml_module(app URI Station)' })
  const qt5 = mk('qt5', { 'station.pro': 'QT_MAJOR_VERSION = 5\nQT += core \\\n quick qml\n' })
  const qtUnknown = mk('qt-unknown', { 'station.pro': 'QT += quick' })
  const qtModule = mk('qt-module', { 'qml/qmldir': 'module Station', 'qml/Station.qml': 'import QtQuick' })
  const qtDesign = mk('qt-design', { 'station.qmlproject': '' })
  const qtDual = mk('qt-dual', { 'CMakeLists.txt': 'find_package(QT NAMES Qt6 Qt5 REQUIRED COMPONENTS Quick)\nfind_package(Qt${QT_VERSION_MAJOR} REQUIRED COMPONENTS Quick)' })
  check('嵌入式工程：识别 Qt 6 CMake、Qt 5 qmake，qmake 或双版本 CMake 未指定就保留未知', detectProject(qt6).label === 'Qt 6 QML（CMake）' &&
    detectProject(qt5).qt?.major === 5 && detectProject(qt5).qt?.build === 'qmake' && detectProject(qtUnknown).qt?.major === 0 &&
    detectProject(qtDual).qt?.major === 0)
  check('嵌入式工程：识别 qmlproject 和 qmldir 模块', detectProject(qtModule).framework === 'qml' && detectProject(qtDesign).qt?.build === 'Qt Design Studio')
  const layout = path.join(cube, 'Core', 'Src')
  fs.mkdirSync(layout)
  check('嵌入式工程：默认跟现有工程、工程目录或子目录可直接选，新稿默认 LVGL',
    defaultFramework(cubeProject, 'embedded') === 'same' && defaultFramework(null, 'embedded') === 'lvgl' &&
    defaultFramework(detectProject(qt6)) === 'same' && pickedDest(cube).dest === cube && projectFor(layout).dir === cube &&
    defaultFramework(projectFor(path.join(layout, 'new-ui'))) === 'same' &&
    pickedDest(layout).dest === layout && defaultDest(path.join(tmp, 'other-design'), cube, cubeProject) === cube)
  check('嵌入式目标：两种都手搭骨架，无路由依赖', ['lvgl', 'qml'].every((target) => FRAMEWORKS[target].create === '' && FRAMEWORKS[target].router === ''))

  const root = mk('station-design', {
    'fonts/设备字体 A.ttf': '',
    'tokens.css': ':root { --font-size-sm: 12px; --text-base: var(--normal); --normal: 1rem; --radius: 9px; }',
    'css/screen.css': '.logo { width: 80px; height: 24px; } .copy { font-size: 20px; }',
    'mock.json': JSON.stringify({ values: ['流量', { state: '报警' }] }),
    'home.html': '<head><title>无关</title><link rel="stylesheet" href="css/screen.css"><meta name="dsh-states" content="idle:运行,warn:报警"></head>' +
      '<!-- 注释 --><style>/* font-size:100px */p{font-size:24px}</style><script>忽略</script>' +
      '<p>温度 &#x8BBE; &deg; &#x20000; &amp;</p><img class="logo" src="img/logo.png"><input placeholder="湿度" style="font-size: 28px"><a data-back href="details.html">返回</a>',
    'details.html': '<p style="font: bold 32px/64px sans-serif">设置</p><svg width="18" height="20"><use href="icons.svg#settings"></use></svg>',
  })
  const screens = handoffScreens(root)
  const rows = screens.map((sc) => ({ ...sc, shots: [sc.label + '-1.jpg'] }))
  const htmlByKey = new Map(screens.map((sc) => [sc.key, fs.readFileSync(path.join(root, sc.key), 'utf8')]))
  const mockData = { values: ['流量', { state: '报警' }] }
  const font = collectEmbeddedFonts(htmlByKey, { root, mockData })
  check('嵌入式字库：收集屏幕、实体、扩展汉字和模拟数据，跳过无关内容及间距变量', [...'温度设°𠀀&湿设置流量报警'].every((c) => font.characters.includes(c)) &&
    ![...'无关注释忽略'].some((c) => font.characters.includes(c)) && String(font.sizes) === '12,16,20,24,28,32', JSON.stringify(font))
  const makeMd = (framework, dest, project = detectProject(dest), kind = 'embedded') =>
    handoffMd({ root, rows, kind, size: [800, 480], framework, dest, project, htmlByKey })
  const md8 = makeMd('lvgl', cube)
  const md92 = makeMd('same', middle)
  const md96 = makeMd('same', modern)
  check('LVGL 交接：8.3 / 9.2 / 9.6 各选正确的根节点滚动 API 和转图工具',
    md8.includes('lv_obj_clear_flag(root, LV_OBJ_FLAG_SCROLLABLE)') && md8.includes('lv_img_conv.js') &&
    md92.includes('lv_obj_remove_flag(root, LV_OBJ_FLAG_SCROLLABLE)') && md96.includes('lv_obj_set_scrollable(root, false)') &&
    md96.includes('LVGLImage.py') && md96.includes('LV_COLOR_FORMAT_DEFAULT'))
  check('LVGL 交接：列实际素材和尺寸、全套不压缩字库、Flash 估算和字号提醒',
    md96.includes('img/logo.png` — home.html（80×24）') && md96.includes('icons.svg#settings` — details.html（18×20）') &&
    (md96.match(/npx lv_font_conv --no-compress/g) || []).length === font.sizes.length + font.pairs.length && font.pairs.length > 0 &&
    [...'温设𠀀流报警'].every((c) => md96.split('\n').filter((l) => l.startsWith('npx')).every((l) => l.includes(c))) &&
    md96.includes('设备字体 A.ttf') && md96.includes('字号超过 4 档') && md96.includes('合计 ≈'),
    md96.slice(md96.indexOf('## 图片和字体'), md96.indexOf('## 做法和验收')))
  const fresh = mk('station-empty', { 'README.md': '' })
  check('LVGL 交接：无版本时说明默认和确认要求', makeMd('lvgl', fresh).includes('最新版（9.6）'))
  const huge = handoffMd({ root, rows, kind: 'embedded', size: [800, 480], framework: 'lvgl', dest: modern, project: modernProject,
    htmlByKey: new Map([['home.html', '<p style="font-size:150px">温度</p>']]) })
  check('LVGL 交接：字库总预估超过 512 KB 时提醒 Flash 余量', huge.includes('字库预估超过 512 KB'))
  // 浏览器量出来的字号 × 字重（<b> 套在粗体里是 900）：每种组合转一份；别的字体（数字字体）不算进主字体
  const libRoot = mk('emb-lib-font', { 'home.html': '<p style="font-weight:700">温度 <b data-var="t">92</b></p>' })
  fs.mkdirSync(path.join(libRoot, 'dsh-fonts'))
  fs.writeFileSync(path.join(libRoot, 'dsh-fonts', 'noto-sans-sc.woff2'), 'x')
  const libHtml = new Map([['home.html', fs.readFileSync(path.join(libRoot, 'home.html'), 'utf8')]])
  const measured = embeddedAssetsMd('lvgl', { root: libRoot, htmlByKey: libHtml, rows: [{ key: 'home.html', fonts: [[48, 900, 'noto sans sc'], [14, 700, 'noto sans sc'], [20, 400, 'jetbrains mono']] }] }).join('\n')
  const notMeasured = embeddedAssetsMd('lvgl', { root: libRoot, htmlByKey: libHtml, rows: [{ key: 'home.html', fonts: [[48, 900, 'noto sans sc']] }, { key: 'b.html' }] }).join('\n')
  const qmlMeasured = embeddedAssetsMd('qml', { root: libRoot, htmlByKey: libHtml, rows: [{ key: 'home.html', fonts: [[48, 900, 'noto sans sc'], [14, 700, 'noto sans sc']] }] }).join('\n')
  // 样式表里写了、各屏各状态都没量到的字号（点了才出现的弹窗）：不转，但提示
  const popRoot = mk('emb-popup', { 'home.html': '<p style="font-size:16px">温度</p><div style="font-size:32px;font-weight:700">缺水</div>' })
  fs.mkdirSync(path.join(popRoot, 'dsh-fonts'))
  fs.writeFileSync(path.join(popRoot, 'dsh-fonts', 'noto-sans-sc.woff2'), 'x')
  const popHtml = new Map([['home.html', fs.readFileSync(path.join(popRoot, 'home.html'), 'utf8')]])
  const popMd = embeddedAssetsMd('lvgl', { root: popRoot, htmlByKey: popHtml, rows: [{ key: 'home.html', fonts: [[16, 400, 'noto sans sc']] }] }).join('\n')
  const popQml = embeddedAssetsMd('qml', { root: popRoot, htmlByKey: popHtml, rows: [{ key: 'home.html', fonts: [[16, 400, 'noto sans sc']] }] }).join('\n')
  check('嵌入式字库：样式表里有、量的时候没看到的字号 / 字重不转，但提示可能是弹窗要补转',
    popMd.includes('ui_font_16.c') && !popMd.includes('ui_font_32') && /还写了 32px.*弹窗/.test(popMd) && /还写了字重 700.*弹窗/.test(popQml), popMd + popQml)
  // ::after 里写的单位（正文里没有）也要进字库
  const unitMd = embeddedAssetsMd('lvgl', { root: mk('emb-unit', { 'home.html': '<style>.t::after{content:"℃"}.p::before{content:"\\25B2 "}</style><p class="t">25</p><p class="p">1</p>' }),
    htmlByKey: new Map([['home.html', '<style>.t::after{content:"℃"}.p::before{content:"\\25B2 "}</style><p class="t">25</p><p class="p">1</p>']]), rows: [] }).join('\n')
  check('嵌入式字库：::before / ::after 里写的字（℃、\\25B2 转义）收进 --symbols', /--symbols '[^']*℃/.test(unitMd) && /--symbols '[^']*▲/.test(unitMd), unitMd.split('\n').filter((l) => l.startsWith('npx')).join('\n'))
  // 字体文件名带空格、$()：输出文件名只留安全字符，命令里不会执行文件名里的东西
  const oddRoot = mk('emb-odd-font', { 'home.html': '<p>温度</p>' })
  fs.mkdirSync(path.join(oddRoot, 'fonts'))
  fs.writeFileSync(path.join(oddRoot, 'fonts', 'dev $(id) A.woff2'), 'x')
  const oddMd = embeddedAssetsMd('lvgl', { root: oddRoot, htmlByKey: new Map([['home.html', '<p>温度</p>']]), rows: [] }).join('\n')
  const oddQml = embeddedAssetsMd('qml', { root: oddRoot, htmlByKey: new Map([['home.html', '<p>温度</p>']]), rows: [] }).join('\n')
  const sh = (md) => md.slice(md.indexOf('```sh'), md.indexOf('```', md.indexOf('```sh') + 5))
  check('嵌入式字库：字体文件名带空格和 $()，命令里只在引号里出现原名，输出文件名换成安全的',
    [oddMd, oddQml].every((md) => !/\$\(id\)/.test(sh(md).replace(/'[^']*'/g, '')) && /fonts\/(_src\/)?dev_id_A\.ttf/.test(sh(md))), sh(oddMd) + sh(oddQml))
  check('嵌入式字库：量出来的字号 × 字重各转一份（48px 900、14px 700），切 900 那档，不转数字字体的字号；有一屏没量过就退回静态扫描；QML 切 700 / 900 两档',
    measured.includes('ui_font_48_w900.c') && measured.includes('wght=900') && measured.includes('ui_font_14_w700.c') && !measured.includes('ui_font_20') && !measured.includes('ui_font_14.c') && measured.includes('实际量出来的') &&
    notMeasured.includes('静态扫描') && !notMeasured.includes('ui_font_48_w900.c') &&
    qmlMeasured.includes('wght=700') && qmlMeasured.includes('wght=900') && !qmlMeasured.includes('wght=400'), measured)
  const qm6 = makeMd('qml', qt6)
  const qm5 = makeMd('same', qt5)
  check('QML 交接：Qt 6 无版本导入、Basic 和 CMake；Qt 5 版本导入、Default 和资源文件',
    qm6.includes('`import QtQuick`') && qm6.includes('QT_QUICK_CONTROLS_STYLE=Basic') && qm6.includes('qt_add_qml_module') &&
    qm5.includes('`import QtQuick 2.15`') && qm5.includes('QT_QUICK_CONTROLS_STYLE=Default') && qm5.includes('`.qrc`') && !qm5.includes('`import QtQuick`'))
  check('嵌入式交接：同表保留截图、状态和模拟数据，验收让插件编工程出图（写好 ui_dev_show / devShow）',
    [md8, md92, md96, qm6, qm5, makeMd('qml', qt6, detectProject(qt6), 'miniprogram')].every((md) =>
      md.includes('home-1.jpg') && md.includes('mock.json') && md.includes('`url` 填工程目录') && md.includes('插件自己') &&
      md.includes('800×480') && !/3%|npm create|vite@latest|建议路由|开发服务器|小程序设计做成网页/.test(md)) &&
    md8.includes('screens/ui_home.c') && md8.includes('同一屏的状态设置函数') && qm6.includes('screens/HomePage.qml') && qm6.includes('同一页面的 QML `State`') &&
    [md8, md92, md96].every((md) => md.includes('ui/tools/ui_dev.c') && md.includes('void ui_dev_show(const char * screen, const char * state)')) &&
    [qm6, qm5].every((md) => md.includes('function devShow(screen, state)') && md.includes('DSH_PYSIDE_PYTHON')))
  const viewports = []
  const browser = {
    available: () => true,
    withPage: ({ url, w, h }, run) => {
      viewports.push([w, h])
      return run({
        eval: async (code) => code.includes('.links') ? [] : code.includes('.scroll') ? { of: 1 } : code.includes('.info') ? {}
          : code.includes('backgroundImage.matchAll') && url.endsWith('/home.html') ? [['img/logo.png', 72, 18]] : true,
        shot: async () => Buffer.from(url),
      })
    },
  }
  const built = await buildHandoff(browser, { root, kind: 'embedded', project: modernProject, dest: modern })
  check('嵌入式交接包：默认 800×480、跟随工程，图片实测尺寸优先于静态扫描',
    built.shots === 2 && String(viewports) === '800,480,800,480' && !built.md.includes('home-mobile.jpg') &&
    built.md.includes('LVGL 9.6.0') && built.md.includes('img/logo.png` — home.html（72×18）') && !built.md.includes('home.html（80×24）'))
  // 画幅改成常用的小屏 / 竖屏：截图、说明里的分辨率都跟着走，别处不再冒出默认的 800×480
  for (const [w, h] of [[480, 272], [172, 320]]) {
    viewports.length = 0
    const sized = await buildHandoff(browser, { root, kind: 'embedded', size: [w, h], project: modernProject, dest: modern })
    check(`嵌入式交接包：画幅 ${w}×${h} 时截图和说明都按它`, String(viewports) === `${w},${h},${w},${h}` && sized.md.includes(`${w}×${h}`) && !sized.md.includes('800×480') && !sized.md.includes('800x480'), String(viewports) + ' ' + (sized.md.match(/800[×x]480.{0,40}/) || [''])[0])
  }
}

// ── 交接包不跟软链接写到别处 ──
if (process.platform !== 'win32') {
  const outside = path.join(tmp, 'outside')
  fs.mkdirSync(outside)
  fs.writeFileSync(path.join(outside, 'keep.jpg'), 'keep')
  fs.writeFileSync(path.join(outside, 'secret.md'), 'secret')
  const d1 = path.join(tmp, 'linked1')
  fs.mkdirSync(d1)
  fs.symlinkSync(outside, path.join(d1, 'handoff'))
  let err = ''
  try { await buildHandoff(null, { root: d1, screens: [], dest: path.join(tmp, 'x') }) } catch (e) { err = e.message }
  check('交接包：handoff 是软链接 → 不写，外面的图也没删', /不是普通文件夹/.test(err) && fs.existsSync(path.join(outside, 'keep.jpg')), err)
  const d2 = path.join(tmp, 'linked2')
  fs.mkdirSync(path.join(d2, 'handoff'), { recursive: true })
  fs.symlinkSync(outside, path.join(d2, 'handoff', 'shots'))
  err = ''
  try { await buildHandoff(null, { root: d2, screens: [], dest: path.join(tmp, 'x') }) } catch (e) { err = e.message }
  check('交接包：shots 是软链接 → 不写', /不是普通文件夹/.test(err) && fs.existsSync(path.join(outside, 'keep.jpg')), err)
  const d3 = path.join(tmp, 'linked3')
  fs.mkdirSync(path.join(d3, 'handoff'), { recursive: true })
  fs.symlinkSync(path.join(outside, 'secret.md'), path.join(d3, 'handoff', 'HANDOFF.md'))
  await buildHandoff(null, { root: d3, screens: [], dest: path.join(tmp, 'x') })
  check('交接包：HANDOFF.md 是软链接 → 换成普通文件，链接指的文件不动', fs.readFileSync(path.join(outside, 'secret.md'), 'utf8') === 'secret' && fs.lstatSync(path.join(d3, 'handoff', 'HANDOFF.md')).isFile())
}

check('差异框：找重叠最多的元素', blockAt([{ x: 0, y: 0, w: 100, h: 100, d: 'a' }, { x: 40, y: 40, w: 20, h: 20, d: 'b' }], { x: 38, y: 38, w: 24, h: 24 }).d === 'b' && blockAt([], { x: 0, y: 0, w: 1, h: 1 }) === null)

// ── 设计目录 ──
const design = path.join(tmp, 'shop')
fs.mkdirSync(path.join(design, 'img'), { recursive: true })
fs.writeFileSync(path.join(design, 'tokens.css'), '/* 设计系统「Lumen」的设计变量 */\n:root {\n  --color-bg: #f6f1e7;\n  --color-text: #1d1d1b;\n  --color-primary: #1f3d2b;\n  --radius-md: 12px;\n}\n')
fs.writeFileSync(path.join(design, 'app.css'), '.btn:hover { opacity: .9 }\n.card { border-radius: var(--radius-md) }\n')
fs.writeFileSync(path.join(design, 'img', 'hero.jpg'), 'x')
fs.writeFileSync(path.join(design, 'tweaks.json'), JSON.stringify([{ id: 'r', label: '圆角', var: '--radius-md', min: 0, max: 24, unit: 'px', value: 12 }]))
const PAGE = (title, body, extra = '') => `<!doctype html><html lang="zh"><head><meta charset="utf-8"><title>${title}</title><link rel="stylesheet" href="tokens.css"><link rel="stylesheet" href="app.css">
<style>body{margin:0;background:var(--color-bg);color:var(--color-text);font:16px/1.6 -apple-system,"PingFang SC",sans-serif}
.topbar{height:56px;display:flex;align-items:center;padding:0 24px;background:#fff}.hero{padding:48px 24px}h1{font-size:40px;margin:0 0 12px}
.btn{display:inline-block;padding:12px 22px;border-radius:999px;background:var(--color-primary);color:#fff;text-decoration:none}
.card{background:#fff;margin:0 24px 16px;padding:20px}${extra}</style></head><body>${body}</body></html>`
fs.writeFileSync(path.join(design, 'home.html'), PAGE('首页', '<header class="topbar">Lumen</header><section class="hero"><h1>每天一杯好咖啡</h1><a class="btn" href="menu.html">看菜单</a></section><div class="card">本周推荐：埃塞俄比亚</div><div class="card">新店开业</div>'))
fs.writeFileSync(path.join(design, 'menu.html'), PAGE('菜单', '<header class="topbar">Lumen</header><section class="hero"><h1>菜单</h1><form><input placeholder="搜索"></form><a href="cart.html">购物车</a></section><div class="card">手冲 ¥38</div><script>document.querySelector("input").addEventListener("input",()=>{})</script>'))
{
  const rows = [
    { key: 'home.html', label: 'home', title: '首页', links: [{ path: '/menu.html' }], shots: ['home-1.jpg'], mobile: 'home-mobile.jpg' },
    { key: 'menu.html', label: 'menu', title: '菜单', links: [{ path: '/cart.html' }], shots: ['menu-1.jpg', 'menu-2.jpg'] },
  ]
  const htmlByKey = new Map(['home.html', 'menu.html'].map((k) => [k, fs.readFileSync(path.join(design, k), 'utf8')]))
  const dest = path.join(tmp, 'shop-app')
  const md = handoffMd({ root: design, rows, kind: 'web', size: [1280, 800], framework: 'react', dest, project: detectProject(dest), system: 'Lumen', htmlByKey, now: new Date('2026-10-30T10:00:00Z') })
  check('交接说明：生成时间是本机时间，写明时区', /生成时间：\d{4}-\d\d-\d\d \d\d:\d\d（UTC[+-]\d{1,2}(:\d\d)?）/.test(md), md.split('\n').find((x) => x.includes('生成时间')))
  check('交接说明：标题、设计目录、新建项目的命令', md.startsWith('# 交接：shop → React + Vite') && md.includes(`\`${design}\``) && md.includes('npm create vite@latest shop-app -- --template react-ts'))
  check('交接说明：屏和路由表，跳到的屏，没有的那屏标出来', /\| 首页 \| home\.html \| `\/` \| home-1\.jpg、home-mobile\.jpg \| menu \|/.test(md) && /\| 菜单 \| menu\.html \| `\/menu` \|.*cart\.html（没有这一屏）/.test(md), md)
  check('交接说明：设计系统、设计变量（颜色列出来）', md.includes('设计系统：Lumen') && md.includes('`--color-primary: #1f3d2b`') && md.includes('`app.css`'))
  check('交接说明：共用的 topbar / card 做成组件', md.includes('`.topbar`：2 屏都有') && md.includes('→ `Topbar` 组件') && md.includes('`.card`'))
  check('交接说明：脚本、输入控件、悬停样式、滑块都提到', /menu\.html：1 段脚本.*1 个输入控件/.test(md) && /悬停.*1 处/.test(md) && /圆角（--radius-md，现在是 12px）/.test(md), md)
  check('交接说明：素材、做法（每屏 compare_design，3% 以内）', md.includes('`img/hero.jpg`') && md.includes('compare_design') && md.includes('3%'))
  {
    const at = new Date(2026, 10, 21, 0, 29).getTime()
    const tunedMd = handoffMd({ root: design, rows, kind: 'web', size: [1280, 800], framework: 'react', dest, project: detectProject(dest), system: '', htmlByKey,
      tuned: [{ at, label: '调样式「a.voicebtn」', changed: ['home.html'] }, { at, label: '调样式「a.voicebtn」→ app.css', changed: ['app.css', 'home.html'] }, { at, label: '改字「按住开讲」', changed: ['home.html'] }, { at, label: '做一个登录页', changed: ['login.html'] }] })
    check('交接：列出用户手调过的（模型自己做的那几版不列），说清以文件为准、行内的值带进组件', /## 用户手调过的（以这些为准）/.test(tunedMd) && /11-21 00:29 调样式「a\.voicebtn」（home\.html）/.test(tunedMd) && /→ app\.css（app\.css、home\.html）/.test(tunedMd) && /改字「按住开讲」/.test(tunedMd) && !/做一个登录页/.test(tunedMd) && /行内 style 上的值要带进对应的组件/.test(tunedMd), tunedMd.slice(0, 600))
    check('交接：开头就说行内 style 多半是用户手调的', /行内 `style="…"` 多半是用户在工作台里手调的/.test(tunedMd) && !/## 用户手调过的/.test(md))
  }
  const same = handoffMd({ root: design, rows, kind: 'web', size: [1280, 800], framework: 'same', dest: '/x/proj', project: { dir: '/x/proj', pkg: true, name: 'proj', framework: 'vue', label: 'Vue + Vite', tailwind: true, ts: true, pm: 'pnpm' }, system: '', htmlByKey })
  check('交接说明：网页设计没有小程序要点', !md.includes('小程序要点'))
  const bareMd = handoffMd({ root: design, rows, kind: 'web', size: [1280, 800], framework: 'react', dest: '/x/api', project: { dir: '/x/api', pkg: true, name: 'api', framework: '', label: '', tailwind: false, ts: false, pm: 'npm' }, system: '', htmlByKey })
  check('交接说明：现有项目没认出前端框架（后端 / monorepo 根目录）→ 让模型先看清结构再定放哪，不在原地新建项目', /没认出前端框架/.test(bareMd) && /先看清它的结构/.test(bareMd) && !/新建项目/.test(bareMd) && !/create vite@latest api/.test(bareMd) && /npm create vite@latest web/.test(bareMd), bareMd.split('\n').find((l) => l.startsWith('1. 搭骨架')))
  // 后端仓库里用选文件夹窗口新建了个空文件夹再选它 → 就在这里新建前端项目（不说「已经有东西」，不再套一层 web）
  const be = path.join(tmp, 'be')
  fs.mkdirSync(path.join(be, 'frontend'), { recursive: true })
  fs.writeFileSync(path.join(be, 'package.json'), '{"dependencies":{"express":"5"}}')
  const freshMd = handoffMd({ root: design, rows, kind: 'web', size: [1280, 800], framework: 'react', dest: path.join(be, 'frontend'), project: projectFor(path.join(be, 'frontend')), system: '', htmlByKey })
  const freshStep = freshMd.split('\n').find((l) => l.startsWith('1. 搭骨架')) || ''
  check('交接说明：认不出前端框架的项目里选了个空的新文件夹 → 就在这里新建前端项目（在上一层跑脚手架）', /新建项目 `npm create vite@latest frontend/.test(freshStep) && freshStep.includes(`在 \`${be}\` 里跑`) && !/先看清它的结构/.test(freshMd), freshStep)
  // monorepo 里新建的空子包：根上装了 React（依赖提到根上）也照样在这里新建；pnpm 的仓库用 pnpm 装
  const monoNew = (name, files, framework) => {
    const r = path.join(tmp, name)
    fs.mkdirSync(path.join(r, 'apps', 'admin'), { recursive: true })
    for (const [f, c] of Object.entries(files)) fs.writeFileSync(path.join(r, f), c)
    const d = path.join(r, 'apps', 'admin')
    const md = handoffMd({ root: design, rows, kind: 'web', size: [1280, 800], framework, dest: d, project: projectFor(d), system: '', htmlByKey })
    return { r, step: md.split('\n').find((l) => l.startsWith('1. 搭骨架')) || '' }
  }
  const mr = monoNew('mono-react', { 'package.json': '{"workspaces":["apps/*"],"devDependencies":{"react":"19"}}' }, 'same')
  check('交接说明：monorepo 根上装了 React，选空的 apps/admin、跟项目一样 → 在 apps 里新建 React 子包，不再让模型去找别的应用', /新建项目 `npm create vite@latest admin -- --template react-ts`/.test(mr.step) && mr.step.includes(`在 \`${path.join(mr.r, 'apps')}\` 里跑`) && !/先看根目录/.test(mr.step), mr.step)
  const mpn = monoNew('mono-pnpm', { 'package.json': '{"devDependencies":{"turbo":"2"}}', 'pnpm-workspace.yaml': 'packages:\n  - apps/*\n', 'pnpm-lock.yaml': '' }, 'next')
  check('交接说明：pnpm 的 monorepo 里新建子包 → 脚手架和装依赖都用 pnpm', /--use-pnpm/.test(mpn.step) && !/--use-npm/.test(mpn.step) && /用 pnpm 装好依赖/.test(mpn.step), mpn.step)
  const ms = monoNew('mono-svelte', { 'package.json': '{"workspaces":["apps/*"],"devDependencies":{"svelte":"5"}}' }, 'same')
  const mx = monoNew('mono-nuxt', { 'package.json': '{"workspaces":["apps/*"],"devDependencies":{"nuxt":"4","vue":"3"}}' }, 'same')
  check('交接说明：monorepo 根上是没有现成脚手架命令的框架（Svelte、Nuxt）→ 让模型在这个空文件夹里照别的子包新建，不套 Vue + Vite 的命令', /在这个空文件夹里新建一个 Svelte 子项目/.test(ms.step) && /在这个空文件夹里新建一个 Nuxt 子项目/.test(mx.step) && !/create vite|vue-router/.test(mx.step), mx.step)
  // 已经有东西、又没有 package.json 的目录（Python 后端、别的语言的仓库）：也别在原地 / 旁边跑脚手架
  const pyMd = handoffMd({ root: design, rows, kind: 'web', size: [1280, 800], framework: 'react', dest: '/x/svc', project: { dir: '/x/svc', pkg: false, site: false, empty: false, name: 'svc', framework: '' }, system: '', htmlByKey })
  check('交接说明：有东西但不是 Node 项目（Python 仓库）→ 不在原地新建，前端放进里面新的子目录', /不是 Node 项目/.test(pyMd) && /先看清它的结构/.test(pyMd) && !/新建项目：/.test(pyMd) && !/create vite@latest svc/.test(pyMd), pyMd.split('\n').filter((l) => /做到|搭骨架/.test(l)).join('\n'))
  const siteMd = handoffMd({ root: design, rows, kind: 'web', size: [1280, 800], framework: 'html', dest: '/x/site', project: { dir: '/x/site', pkg: false, site: true, empty: false, name: 'site', framework: '' }, system: '', htmlByKey })
  check('交接说明：转成纯 HTML 放进已有的站点 → 提醒别覆盖现有页面，就加在这个站点里（不另建子目录）', /别覆盖现有的页面/.test(siteMd) && !/新的子目录/.test(siteMd), siteMd.split('\n').filter((l) => /做到|搭骨架/.test(l)).join('\n'))
  const siteReact = handoffMd({ root: design, rows, kind: 'web', size: [1280, 800], framework: 'react', dest: '/x/site', project: { dir: '/x/site', pkg: false, site: true, empty: false, name: 'site', framework: '' }, system: '', htmlByKey })
  check('交接说明：已有纯 HTML 站点改用 React → 前端放进里面新的子目录，不在原地跑脚手架', /新的子目录/.test(siteReact) && !/新建项目 `/.test(siteReact))
  const monoMd = handoffMd({ root: design, rows, kind: 'web', size: [1280, 800], framework: 'same', dest: '/x/mono', project: { dir: '/x/mono', pkg: true, mono: true, name: 'mono', framework: 'react', label: 'React', tailwind: false, ts: false, pm: 'pnpm' }, system: '', htmlByKey })
  check('交接说明：像 monorepo 根目录 → 先找现成的前端应用（根目录或 apps/），没有再新建子包', /monorepo 根目录：先看根目录和 apps\//.test(monoMd) && !/没认出前端框架/.test(monoMd))
  check('交接说明：普通前端项目不多这两句', !/monorepo|没认出前端框架/.test(same))
  const mp = handoffMd({ root: design, rows, kind: 'miniprogram', size: [375, 812], framework: 'react', dest, project: null, system: '', htmlByKey })
  const mpWx = handoffMd({ root: design, rows, kind: 'miniprogram', size: [375, 812], framework: 'weapp', dest, project: null, system: '', htmlByKey })
  check('交接说明：小程序设计做成小程序 → 讲清 rpx 换算、状态栏和胶囊不用做、tabBar 写进 app.json', mpWx.includes('## 小程序要点') && mpWx.includes('1px = 2rpx') && mpWx.includes('wx.getMenuButtonBoundingClientRect()') && mpWx.includes('写进 `app.json` 的 `tabBar`'), mpWx)
  const dk = handoffMd({ root: design, rows, kind: 'desktop', size: [1280, 800], framework: 'react', dest, project: null, system: '', htmlByKey })
  check('交接说明：桌面软件讲清 Electron / Tauri、窗口按钮系统画、拖动区；网页和小程序没有这段', dk.includes('## 桌面软件要点') && dk.includes('hiddenInset') && dk.includes('-webkit-app-region: drag') && dk.includes('138×32') && !md.includes('桌面软件要点') && !mp.includes('桌面软件要点'))
  // 小程序的写法（issue #4）
  const mini = (framework, project, d = dest) => handoffMd({ root: design, rows, kind: 'miniprogram', size: [375, 812], framework, dest: d, project, system: '', htmlByKey })
  check('交接说明：小程序设计选了 React（网页）→ 做成手机网页（px、不用 wx.*、不写小程序配置），要真小程序就换 uniapp / weapp 重出', mp.includes('## 小程序设计做成网页（H5）') && mp.includes('framework: uniapp') && !mp.includes('## 做成 uni-app') && !mp.includes('## 小程序要点') && !/换成 rpx|getMenuButton|app\.config|app\.json/.test(mp), mp)
  const hb = { dir: '/x/wallet', pkg: false, name: 'wallet', framework: 'uniapp', label: 'uni-app（HBuilderX，Vue 3）', hbx: true, pagesAt: '', empty: false }
  const uHb = mini('same', hb, '/x/wallet')
  check('交接说明：跟 HBuilderX 项目一样 → 加页面登记进 pages.json、uni.* 的 API（胶囊位置分平台写）、page 上的变量、HBuilderX 里运行；不跑脚手架、不写包管理、不问 dev:h5', uHb.includes('## 做成 uni-app') && uHb.includes('#ifdef MP-WEIXIN') && !uHb.includes('没配网页版') && uHb.includes('| 首页 | home.html | `pages/index/index` |') && uHb.includes('| 菜单 | menu.html | `pages/menu/menu` |') && uHb.includes('登记进 `pages.json`') && uHb.includes('uni.getMenuButtonBoundingClientRect()') && uHb.includes('`page { --color-primary') && uHb.includes('运行 → 运行到浏览器') && uHb.includes('没有 package.json') && !uHb.includes('degit') && !uHb.includes('包管理') && !uHb.includes('不是 Node 项目') && !/没认出前端框架/.test(uHb) && uHb.includes('## 屏幕和页面'), uHb)
  const uNew = mini('uniapp', detectProject(path.join(tmp, 'nope-uni')), path.join(tmp, 'wallet-app'))
  check('交接说明：新建 uni-app → degit 模板（附 gitee 地址）、页面在 src/pages、网页版 npm run dev:h5 拿来比、mp-weixin 出小程序', uNew.includes('npx degit dcloudio/uni-preset-vue#vite-ts wallet-app') && uNew.includes('gitee.com/dcloud/uni-preset-vue') && uNew.includes('`src/pages.json`') && uNew.includes('`src/pages/<名字>/<名字>.vue`') && uNew.includes('npm run dev:h5') && uNew.includes('#/pages/index/index') && uNew.includes('dist/dev/mp-weixin') && uNew.includes('rpx') && uNew.includes('2MB'), uNew)
  const cliP = { dir: '/x/w', pkg: true, name: 'w', framework: 'uniapp', label: 'uni-app（Vue 3）', pagesAt: 'src/', ts: true, pm: 'pnpm', empty: false }
  const uCli = mini('same', cliP, '/x/w')
  check('交接说明：跟命令行 uni-app 项目一样 → 页面放 src/pages、登记 src/pages.json，包管理照项目，不新建；没配网页版先问', uCli.includes('放进 `src/pages/`，登记进 `src/pages.json`') && uCli.includes('包管理 pnpm') && !uCli.includes('degit') && uCli.includes('`src/static/`') && uCli.includes('没配网页版'), uCli)
  const uReact = mini('uniapp', { dir: '/x/web', pkg: true, name: 'web', framework: 'react', label: 'React + Vite', pm: 'npm', empty: false }, '/x/web')
  check('交接说明：手选 uni-app、目标却是 React 网页项目 → 在里面另建 uni-app 子项目，不往 React 项目里登记 pages.json', uReact.includes('是 React + Vite 项目，不是') && uReact.includes('npx degit dcloudio/uni-preset-vue#vite-ts uni-app') && !uReact.includes('在现有项目里加页面') && uReact.includes('相对那个子项目'), uReact)
  const wNew = mini('weapp', null, path.join(tmp, 'wallet-wx'))
  check('交接说明：新建原生小程序 → 手搭骨架（touristappid）、WXML / wx:for / setData、WXSS 别用 * 和 :hover、compare_design 比不了让用户在开发者工具看', wNew.includes('## 做成原生小程序') && wNew.includes('touristappid') && wNew.includes('wx:for') && wNew.includes('hover-class') && wNew.includes('`compare_design` 比不了') && wNew.includes('微信开发者工具') && !wNew.includes('npx') && !wNew.includes('npm run'), wNew)
  const wHas = mini('same', { dir: '/x/wx', pkg: false, name: 'wx', framework: 'weapp', label: '微信原生小程序', pagesAt: 'miniprogram/', empty: false }, '/x/wx')
  check('交接说明：跟原生小程序项目一样 → 页面放 miniprogram/pages、登记 miniprogram/app.json，不搭骨架', wHas.includes('`miniprogram/pages/<名字>/`') && wHas.includes('登记进 `miniprogram/app.json`') && !wHas.includes('touristappid'), wHas)
  const wBe = mini('uniapp', { dir: '/x/api', pkg: true, name: 'api', framework: '', label: '', pm: 'npm', empty: false }, '/x/api')
  check('交接说明：后端项目里做小程序前端（issue #4 的情况）→ 先看清结构，另建子目录用 uni-app 搭', /没认出前端框架/.test(wBe) && wBe.includes('npx degit dcloudio/uni-preset-vue#vite-ts web') && wBe.includes('## 做成 uni-app'), wBe)
  const tr = mini('same', { dir: '/x/t', pkg: true, name: 't', framework: 'taro', label: 'Taro', pm: 'npm', empty: false }, '/x/t')
  check('交接说明：跟 Taro 项目一样 → View / Text、别改 designWidth、Taro.* 的 API（分平台）、page 和 .taro_page 上的变量、页面在 src/pages、页面路径 pages/名字/index', tr.includes('## 做成 Taro') && tr.includes('别改项目的 designWidth') && !tr.includes('改成 375') && tr.includes('Taro.getMenuButtonBoundingClientRect()') && tr.includes("TARO_ENV === 'weapp'") && tr.includes('page, .taro_page') && tr.includes('放进 `src/pages/`，登记进 `src/app.config`') && tr.includes('`pages/menu/index`') && tr.includes('npm run dev:h5') && tr.includes('没配网页版'), tr)
  const trSr = mini('same', { dir: '/x/t', pkg: true, name: 't', framework: 'taro', label: 'Taro', pm: 'npm', empty: false, pagesAt: 'client/' }, '/x/t')
  check('交接说明：Taro 改过 sourceRoot → 页面、app.config、全局样式、资源都照它的目录，不写 src/', trSr.includes('放进 `client/pages/`，登记进 `client/app.config`') && trSr.includes('源码目录是 `client/`') && trSr.includes('`client/app` 的全局样式') && trSr.includes('`client/app.config` 的 `tabBar`') && !/`src\/(pages|app)/.test(trSr), trSr)
  const mpHtml = new Map([['menu.html', '<header class="mp-top"><div class="mp-status">9:41</div><div class="mp-nav"><h1>点单</h1></div></header><main class="mp-page"><div class="card">面</div></main><nav class="mp-tabbar"><a>点单</a></nav>'], ['cart.html', '<header class="mp-top"><div class="mp-status">9:41</div><div class="mp-nav"><h1>购物车</h1></div></header><main class="mp-page"><div class="card">面</div></main><nav class="mp-tabbar"><a>点单</a></nav>']])
  const sk = (framework) => handoffMd({ root: design, rows, kind: 'miniprogram', size: [375, 812], framework, dest: path.join(tmp, 'sk'), project: null, system: '', htmlByKey: mpHtml })
  const skU = sk('uniapp')
  const skR = sk('react')
  check('交接说明：小程序骨架（状态栏 / 导航栏 / 标签栏）照微信的做法，不做成组件；别的共用部分照旧', skU.includes('`.mp-status`：预览手机的状态栏，不做') && skU.includes('`.mp-tabbar`：底部标签栏：写进 `src/pages.json` 的 `tabBar`') && skU.includes('`.mp-nav`：导航栏：纯色底就用默认导航栏') && !skU.includes('MpStatus') && skU.includes('→ `Card` 组件') && skR.includes('`.mp-status`：预览手机的状态栏，网页里不做') && skR.includes('`.mp-tabbar`：→ 固定在底部的导航组件'), skU)
  check('交接说明：网页设计不多小程序那几节', !md.includes('小程序') && !same.includes('## 做成'))
  // #25 DSH 插件 / 外框库的设计：外框不用做，只做槽位；compare_design 只比 main
  const fd = path.join(tmp, 'framed-design')
  fs.mkdirSync(fd)
  fs.writeFileSync(path.join(fd, 'dsh-shell.css'), '.dsh-app{display:flex}')
  const fHtml = new Map([['write.html', '<div class="dsh-app" data-frame="dsh/sidebar"><aside class="dsh-side"><input class="dsh-search"></aside><div data-slot="main"><div class="toolbar"><input class="title"></div></div></div><script>go()</script>']])
  const fMd = handoffMd({ root: fd, rows: [], kind: 'dshplugin', size: [1280, 800], framework: 'react', dest: path.join(tmp, 'fd-app'), project: null, system: '', htmlByKey: fHtml })
  check('交接说明：DSH 插件的设计 → 外壳要点：外壳是 DSH 画的不用做、compare_design 只比 main、整屏比才传 whole', fMd.includes('## 外壳要点') && /DSH 桌面端自己画的，\*\*不用做\*\*/.test(fMd) && fMd.includes('只截设计稿里 `main` 那块') && fMd.includes('whole: true') && !/DshApp|DshSide/.test(fMd), fMd)
  check('交接说明：套了外框的屏，输入控件只数槽位里的（外框上的搜索框不算），页尾脚本照数', fMd.includes('write.html：1 段脚本（改成框架里的状态和事件）；1 个输入控件'), fMd)
  check('交接说明：dsh-shell.css 不算公共样式；外壳部件不搬，但变量（浅色、深色两段）和槽位基础样式要带上；没有 tokens.css 时说变量在它里面', fMd.includes('外壳的样式表（`dsh-shell.css`）：外壳部件的样式') && fMd.includes('浅色、深色两段') && fMd.includes('没有 tokens.css：套外壳的屏用的是外壳样式表（`dsh-shell.css`）里的变量') && !/别的样式表：.*dsh-shell/.test(fMd) && !fMd.includes('把 tokens.css') && fMd.includes('外壳样式表（`dsh-shell.css`）里的变量和槽位基础样式照「外壳要点」带进去'), fMd)
  const libMd = handoffMd({ root: fd, rows: [], kind: 'framed', size: [400, 600], framework: 'react', dest: path.join(tmp, 'fd-app'), project: null, system: '', htmlByKey: new Map([['pop.html', '<template id="dsh-frame">{}</template><div class="pop" data-frame="chrome-popup/main"><div data-slot="main"></div></div>']]) })
  check('交接说明：外壳库的外壳 → 说「那个软件 / 浏览器」画的，照它的插件清单填小槽位', libMd.includes('## 外壳要点') && libMd.includes('那个软件 / 浏览器自己画的') && libMd.includes('插件清单'), libMd)
  const mixMd = handoffMd({ root: fd, rows: [], kind: 'dshplugin', size: [1280, 800], framework: 'react', dest: path.join(tmp, 'fd-app'), project: null, system: '', htmlByKey: new Map([...fHtml, ['welcome.html', '<main class="hero"><h1>欢迎</h1></main>']]) })
  check('交接说明：套外壳的屏和普通屏混着 → 点名哪几屏套了外壳，别的屏照常整页做；没套外壳那几屏自己的变量照旧收', mixMd.includes('write 这几屏套了 DSH 插件的外壳') && mixMd.includes('别的屏（welcome）没套外壳，照常整页做') && !fMd.includes('别的屏') && mixMd.includes('先把没套外壳那几屏 `<style>`') && !fMd.includes('先把没套外壳'), mixMd)
  const onlyPlain = handoffMd({ root: fd, rows: [], kind: 'dshplugin', size: [1280, 800], framework: 'react', dest: path.join(tmp, 'fd-app'), project: null, system: '', htmlByKey: new Map([['welcome.html', '<main class="hero"><h1>欢迎</h1></main>']]) })
  check('交接说明：DSH 插件设计里只交接没套外壳的屏 → 不写外壳要点', !onlyPlain.includes('外壳要点'), onlyPlain)
  check('交接说明：没套外壳的不多外壳要点', !md.includes('外壳要点') && !same.includes('外壳要点'))
  const t2 = path.join(tmp, 'empty-tokens')
  fs.mkdirSync(t2)
  fs.writeFileSync(path.join(t2, 'tokens.css'), '.x { color: red }')
  const md2 = handoffMd({ root: t2, rows: [], kind: 'web', size: [1280, 800], framework: 'html', dest: '/x', project: null, system: '', htmlByKey: new Map() })
  check('交接说明：有 tokens.css 但没读到变量 ≠ 没有 tokens.css', /没读到变量/.test(md2) && !/没有 tokens\.css/.test(md2))
  check('交接说明：跟现有项目一样（Tailwind 要映射变量，不新建）', same.startsWith('# 交接：shop → Vue + Vite（跟项目一样）') && /现有项目 proj：Vue \+ Vite \+ Tailwind，TypeScript，包管理 pnpm/.test(same) && /theme\.extend/.test(same) && !/npm create/.test(same))
}

// ── 完整交接清单和分批截图（替身浏览器让 CI 无须装 Chrome） ──
{
  const root = path.join(tmp, 'many-screens')
  const components = path.join(root, 'components')
  fs.mkdirSync(components, { recursive: true })
  const key = (n) => `screen-${String(n).padStart(3, '0')}.html`
  const nav = path.join(components, 'nav-link.html')
  const writeNav = (n) => fs.writeFileSync(nav, `<nav><a href="${key(n)}">导航</a></nav>`)
  writeNav(13)
  fs.writeFileSync(path.join(components, 'shared-nav.html'), '<header><c-nav-link/></header>')
  fs.writeFileSync(path.join(components, 'activity-card.html'), `<article class="activity-card" data-status="open" data-variant="wide">
    <h2>{{title}}</h2><img src="{{cover | }}"><i>{{size | small}}</i><b data-mock-text="activity.subtitle"></b><slot/>
    </article><style>.activity-card[data-status="closed"]{opacity:.6}</style>`)
  for (let n = 1; n <= 61; n++) {
    const to = n === 61 ? 13 : n === 13 ? 50 : 61
    const content = {
      1: '<form><input></form><c-shared-nav/>',
      2: '<c-shared-nav/>',
      13: '<form><input></form><c-activity-card title="活动" :cover="photo"/>',
      61: `<c-activity-card :title="activity.title" :cover='gallery[0]["cover"]'/><!-- <c-activity-card :cover="ignored" /> -->`,
    }[n] || ''
    fs.writeFileSync(path.join(root, key(n)), `<title>第 ${n} 屏</title><a href="./${key(to)}?state=open">跳转</a>${content}`)
  }
  const origin = 'http://127.0.0.1:4661'
  const catalog = handoffScreens(root, origin)
  check('完整清单：61 屏，按文件名、无扩展名和建议路由找到第 13、50、61 屏', catalog.length === 61 && catalog[60].batch === 6
    && findHandoffScreen(catalog, key(13))?.key === key(13) && findHandoffScreen(catalog, 'screen-050')?.key === key(50) && findHandoffScreen(catalog, '/screen-061')?.url === origin + '/' + key(61))
  const browser = {
    available: () => true,
    withPage: ({ url }, run) => run({
      eval: async (code) => code.includes('.links') ? [] : code.includes('.scroll') ? { of: 1 } : code.includes('.info') ? {} : true,
      shot: async () => Buffer.from(url),
    }),
  }
  const first = await buildHandoff(browser, { root, catalog, kind: 'app' })
  const tableRows = (md) => md.split('\n').filter((line) => /^\| .*\| screen-\d+\.html \|/.test(line))
  const rowFor = (md, n) => tableRows(md).find((line) => line.includes(`| ${key(n)} |`))
  check('第一批：只截 12 屏，表格一直列全并写出无浏览器也能读到的跳转', first.shots === 12 && tableRows(first.md).length === 61
    && rowFor(first.md, 13)?.includes('第 2 批截 | screen-050') && rowFor(first.md, 61)?.includes('第 6 批截 | screen-013') && first.pending.join() === '2,3,4,5,6')
  const jpg = (stem) => fs.readFileSync(path.join(first.dir, 'shots', stem), 'utf8')
  const a = jpg('screen-001-1.jpg')
  const firstFile = path.join(root, key(1))
  fs.writeFileSync(firstFile, fs.readFileSync(firstFile, 'utf8').replace('第 1 屏', '新标题').replace('<input>', '<input><input>'))
  writeNav(50)
  const second = await buildHandoff(browser, { root, catalog, batch: 2, kind: 'app' })
  const md = fs.readFileSync(second.file, 'utf8')
  check('第二批：新增 12 张，保留首批截图，仍列全部 61 屏', second.shots === 12 && jpg('screen-001-1.jpg') === a
    && jpg('screen-013-1.jpg').endsWith(key(13)) && tableRows(md).length === 61 && rowFor(md, 1)?.includes('screen-001-1.jpg')
    && rowFor(md, 50)?.includes('第 5 批截') && md.includes(`${key(13)}：1 个输入控件`))
  check('页面和嵌套共用导航改动：第一批受影响屏列为待重截，标题、链接、逐屏说明用新版',
    rowFor(md, 1)?.includes('新标题') && rowFor(md, 1)?.includes('截图已过期') && md.includes(`${key(1)}：2 个输入控件`)
    && rowFor(md, 2)?.includes('截图已过期') && rowFor(first.md, 2)?.includes('screen-013') && rowFor(md, 2)?.includes('screen-050')
    && !rowFor(md, 2)?.includes('screen-013') && !rowFor(md, 3)?.includes('截图已过期') && second.pending.join() === '1,3,4,5,6')
  check('组件契约：列代码文件、参数、插槽、状态、变体、使用屏和 mock 字段', [
    '## 组件', '### ActivityCard', 'components/ActivityCard.tsx', '多个路由引用同一个组件文件', 'title`（必填）',
    'size`（选填，默认 `"small"`）', '默认插槽', '`data-status` `closed`、`open`', '`data-variant` `wide`',
    `用在 \`${key(13)}\`、\`${key(61)}\``, '读取 mock 字段 `activity.subtitle`、`activity.title`、`gallery[0]["cover"]`、`photo`',
  ].every((s) => md.includes(s)) && !md.includes('`ignored`'))
  const redone = await buildHandoff(browser, { root, catalog, batch: 1, kind: 'app' })
  check('重截第一批后清掉过期提示', redone.pending.join() === '3,4,5,6' && !rowFor(redone.md, 2)?.includes('截图已过期'))
  const snapshot = {
    target: { kind: 'file', root, file: path.join(root, key(1)), directory: true },
    screens: catalog.slice(0, 60), origin, url: catalog[0].url, focus: key(1), kind: 'app', size: [390, 844],
  }
  const tracker = { snapshot: () => snapshot, stateOf: () => snapshot, cwdOf: () => tmp, versions: () => [], markHandoff: () => {} }
  const exec = { agent: { session: { id: 'many-screens' } } }
  const urls = []
  const previous = { tracker: studio.tracker, browser: studio.browser }
  try {
    studio.tracker = tracker
    studio.browser = { available: () => true, withPage: ({ url }) => { urls.push(url); throw new Error('浏览器替身结束比对') } }
    const compared = await compareTool.execute({ screen: 'screen-061', url: '5173', size: '390x844' }, exec)
    check('比对工具：指定画布上没有的第 61 屏，确实打开这一屏的预览地址', urls[0] === origin + '/' + key(61) && compared.text.includes('浏览器替身结束比对'))
    studio.browser = null
    const result = await handoffTool.execute({ screens: [key(61)] }, exec)
    // 一张都没截成（没浏览器）：不让模型反复调下一批空跑，说先照 HANDOFF.md 写、截图以后补
    check('交接工具：无浏览器也能指定第 61 屏，只回摘要和路径，不叫模型空跑下一批', result.text.includes(key(61))
      && result.text.includes(second.file) && !result.text.includes('handoff_design batch=') && result.text.includes('截图以后再补') && !result.images
      && result.text.includes('Chrome / Edge') && !result.text.includes('## 屏幕和路由'), result.text)
    check('重新指定第 61 屏补说明，未覆盖之前的图片', jpg('screen-001-1.jpg') === a && jpg('screen-013-1.jpg').endsWith(key(13)))
    for (let n = 62; n <= 200; n++) fs.writeFileSync(path.join(root, key(n)), `<title>第 ${n} 屏</title>`)
    const last = await handoffTool.execute({ batch: 17 }, exec)
    check('交接工具：第 17 批包含第 200 屏，清单没有因画布或批量大小截断', last.text.includes(key(200))
      && tableRows(fs.readFileSync(second.file, 'utf8')).length === 200)
    const smallRoot = path.join(tmp, 'two-screens')
    fs.mkdirSync(smallRoot)
    for (const name of ['index.html', 'detail.html']) fs.writeFileSync(path.join(smallRoot, name), '<title>小项目</title>')
    snapshot.target = { kind: 'file', root: smallRoot, file: path.join(smallRoot, 'index.html'), directory: true }
    snapshot.screens = handoffScreens(smallRoot, origin)
    studio.browser = {
      ...browser,
      withPage: (opts, run) => {
        if (opts.url.endsWith('/detail.html')) throw new Error('详情截失败')
        return browser.withPage(opts, run)
      },
    }
    snapshot.pageSettings = { devices: ['390x844','884x1104','820x1180'] }
    const small = await handoffTool.execute({}, exec)
    const smallDoc = path.join(smallRoot, 'handoff', 'HANDOFF.md')
    check('交接包列出用户选择的全部 CSS 视口', fs.readFileSync(smallDoc,'utf8').includes('390x844、884x1104、820x1180'))
    check('交接工具：12 屏以内也只回本批摘要、失败项和路径', small.text.includes('新增或更新 1 张截图')
      && small.text.includes(smallDoc) && small.text.includes(path.join(smallRoot, 'handoff', 'shots'))
      && small.text.includes('detail.html：详情截失败') && !small.text.includes('## 屏幕和路由') && !small.images
      && fs.readFileSync(smallDoc, 'utf8').includes('## 做法和验收'))
  } finally {
    Object.assign(studio, previous)
  }
}

// 一屏分段和手机图都截完才替换以前的一套。
{
  const root = path.join(tmp, 'atomic-shots')
  fs.mkdirSync(root)
  fs.writeFileSync(path.join(root, 'index.html'), '<title>长页</title>')
  let version = 'old'
  let failure = ''
  const browser = {
    available: () => true,
    withPage: ({ w }, run) => {
      const mobile = w === 390
      let part = 0
      return run({
        eval: async (code) => {
          if (code.includes('.links')) return []
          if (!code.includes('.scroll')) return {}
          part = Number(code.match(/scroll\((\d+)\)/)[1]) + 1
          return { of: 2 }
        },
        shot: async () => {
          const label = mobile ? 'mobile' : String(part)
          if (label === failure) throw new Error(`失败 ${label}`)
          return Buffer.from(`${version}-${label}`)
        },
      })
    },
  }
  const first = await buildHandoff(browser, { root })
  const shotDir = path.join(first.dir, 'shots')
  const bytes = () => ['1', '2', 'mobile'].map((part) => fs.readFileSync(path.join(shotDir, `index-${part}.jpg`), 'utf8')).join()
  version = 'new'
  for (const part of ['2', 'mobile']) {
    failure = part
    const result = await buildHandoff(browser, { root })
    check(`重截长页失败（${part}）：保留上一套完整截图，记为待重截`, first.shots === 3 && bytes() === 'old-1,old-2,old-mobile'
      && result.shots === 0 && result.rows[0].error === `失败 ${part}` && result.pending.join() === '1'
      && result.md.includes('index-1.jpg、index-2.jpg、index-mobile.jpg'))
  }
  failure = ''
  const redone = await buildHandoff(browser, { root })
  check('重截全部成功：整套替换并清掉失败提示', bytes() === 'new-1,new-2,new-mobile' && redone.shots === 3 && !redone.pending.length)
}

// ── Wave 2B：几屏尺寸不一样的设计：每屏按自己的尺寸截，不是全按当前那屏的 ──
{
  const root = path.join(tmp, 'mixed-size')
  fs.mkdirSync(root)
  fs.writeFileSync(path.join(root, 'desk.html'), '<title>桌面</title>')
  fs.writeFileSync(path.join(root, 'pad.html'), '<title>平板</title>')
  fs.writeFileSync(path.join(root, 'follow.html'), '<!doctype html><html><head><meta name="dsh-design" content="app 390x844"></head><body>跟源</body></html>')
  fs.writeFileSync(path.join(root, 'plain.html'), '<title>没单独设</title>')
  const pageSettings = { screens: {
    'desk.html': { original: { kind: 'web', size: '1280x800' }, current: { kind: 'web', size: '1280x800' } },
    'pad.html': { original: { kind: 'web', size: '1280x800' }, current: { kind: 'tablet', size: '768x1024' } },
    'follow.html': { original: { kind: 'app', size: '390x844' }, followSource: true },
  } }
  const opened = []
  const browser = {
    available: () => true,
    withPage: ({ url, w, h }, run) => {
      opened.push({ key: path.basename(decodeURIComponent(new URL(url).pathname)), w, h })
      return run({
        eval: async (code) => (code.includes('.links') ? [] : code.includes('.scroll') ? { of: 1 } : {}),
        shot: async () => Buffer.from('x'),
      })
    },
  }
  // 当前那屏是 desk（1280×800）：整套 size 就是它的
  const r = await buildHandoff(browser, { pageSettings, root, kind: 'web', size: [1280, 800] })
  const main = (k) => opened.find((o) => o.key === k) // 每屏第一次开是按设计尺寸截；之后的 390 宽是手机宽补图
  const sizeOf = (k) => (main(k) ? `${main(k).w}x${main(k).h}` : '')
  check('混合尺寸交接：平板那屏按它自己的 768×1024 截（不是当前那屏的 1280×800）', sizeOf('pad.html') === '768x1024', JSON.stringify(opened))
  check('混合尺寸交接：桌面那屏照 1280×800；跟着源文件走的按源文件声明的 390×844；没单独设的用整套的尺寸',
    sizeOf('desk.html') === '1280x800' && sizeOf('follow.html') === '390x844' && sizeOf('plain.html') === '1280x800', JSON.stringify(opened))
  check('混合尺寸交接：手机宽补图只给宽于 600 的屏（390 宽那屏不补）',
    opened.filter((o) => o.key === 'pad.html').length === 2 && opened.filter((o) => o.key === 'follow.html').length === 1, JSON.stringify(opened))
  check('混合尺寸交接：HANDOFF.md 里写的每屏尺寸和截图用的一致', r.md.includes('pad.html：tablet，768x1024') && r.md.includes('desk.html：web，1280x800'), r.md.slice(0, 800))
  check('screenShotSize：没页面设置 / 尺寸写坏了 → 用整套的尺寸',
    screenShotSize(undefined, root, 'pad.html', [1, 2]).join() === '1,2' && screenShotSize({ screens: { 'a.html': { current: { kind: 'web', size: '5x5' } } } }, root, 'a.html', [3, 4]).join() === '3,4')
}

// ── P2 回归：副屏没有页面设置那一行、但自己的 HTML 里声明了尺寸 → 按它自己声明的截，不跟着当前那屏的 1280×800 ──
{
  const root = path.join(tmp, 'declared-size')
  fs.mkdirSync(root)
  fs.writeFileSync(path.join(root, 'desk.html'), '<!doctype html><html><head><meta name="dsh-design" content="web 1280x800"></head><body>桌面</body></html>')
  fs.writeFileSync(path.join(root, 'phone.html'), '<!doctype html><html><head><meta name="dsh-design" content="app 390x844"></head><body>手机</body></html>')
  fs.writeFileSync(path.join(root, 'sizeonly.html'), '<!doctype html><html><head><meta name="dsh-design" content="768x1024"></head><body>只写尺寸</body></html>')
  fs.writeFileSync(path.join(root, 'bad.html'), '<!doctype html><html><head><meta name="dsh-design" content="app 5x5"></head><body>写坏了</body></html>')
  fs.writeFileSync(path.join(root, 'plain.html'), '<title>没声明</title>')
  // 只有当前那屏（desk）有页面设置；其余几屏一行都没有
  const pageSettings = { screens: { 'desk.html': { original: { kind: 'web', size: '1280x800' }, current: { kind: 'web', size: '1280x800' } } } }
  const opened = []
  const browser = {
    available: () => true,
    withPage: ({ url, w, h }, run) => {
      opened.push({ key: path.basename(decodeURIComponent(new URL(url).pathname)), w, h })
      return run({
        eval: async (code) => (code.includes('.links') ? [] : code.includes('.scroll') ? { of: 1 } : {}),
        shot: async () => Buffer.from('x'),
      })
    },
  }
  await buildHandoff(browser, { pageSettings, root, kind: 'web', size: [1280, 800] })
  const first = (k) => { const o = opened.find((x) => x.key === k); return o ? `${o.w}x${o.h}` : '' }
  check('交接：副屏没有页面设置、HTML 自己声明 app 390×844 → 按 390×844 截（不是当前那屏的 1280×800）', first('phone.html') === '390x844', JSON.stringify(opened))
  check('交接：声明里只写了尺寸（没写类型）按整套的类型认；没声明 / 声明写坏了的照用整套的尺寸；有设置的那屏照旧',
    first('sizeonly.html') === '768x1024' && first('plain.html') === '1280x800' && first('bad.html') === '1280x800' && first('desk.html') === '1280x800', JSON.stringify(opened))
  check('screenShotSize：没页面设置那一行 → 先看这屏自己 HTML 的声明',
    screenShotSize(undefined, root, 'phone.html', [1280, 800], 'web').join() === '390,844' && screenShotSize({ screens: {} }, root, 'plain.html', [1280, 800], 'web').join() === '1280,800' &&
    screenShotSize({ screens: { 'phone.html': { original: { kind: 'app', size: '390x844' } } } }, root, 'phone.html', [1280, 800], 'web').join() === '390,844')
}

// ── 真浏览器 ──
const bin = findBrowser()
if (!bin) console.log('（没找到 Chrome / Edge，跳过真浏览器那几条）')
else {
  // 比对用的几屏先写好（预览开着时再往设计目录写文件，页面会自己刷新，打断截图）
  const plain = (bg, extra = '') => `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0}body{background:${bg};font:16px sans-serif}${extra}</style></head><body><p>Hi</p></body></html>`
  const inner = (end) => `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;height:100%;overflow:hidden}main{height:100vh;overflow:auto}.tall{height:2000px;background:#fff}.end{height:300px;background:${end}}</style></head><body><main><div class="tall">Hi</div><div class="end"></div></main></body></html>`
  const themed = plain('#fff', '[data-theme="dark"] body{background:#111;color:#eee}')
  fs.writeFileSync(path.join(design, 'white.html'), plain('#fff'))
  fs.writeFileSync(path.join(design, 'inner.html'), inner('#e00'))
  fs.writeFileSync(path.join(design, 'theme.html'), themed)
  // 深色的三种写法：属性 + 原生输入框、只有媒体查询、媒体查询写在前面被后面的规则盖住
  const forms = '<label>用户名<input value="name"></label><label>密码<input value="pw" type="password"></label>'
  const darkCases = {
    'dk-attr.html': plain('#fff', '[data-theme=dark] body{background:#000;color:#fff} input{display:block;width:400px;height:60px;margin:16px}').replace('<p>Hi</p>', forms),
    'dk-media.html': plain('#fff', '@media (prefers-color-scheme: dark){body{background:#000;color:#fff}} input{display:block;width:400px;height:60px;margin:16px}').replace('<p>Hi</p>', forms),
    'dk-order.html': '<!doctype html><html><head><meta charset="utf-8"><style>@media (prefers-color-scheme: dark){body{background:#000;color:#fff}} body{background:#fff;color:#000;margin:0}</style></head><body><p>Hi</p></body></html>',
  }
  for (const [f, html] of Object.entries(darkCases)) fs.writeFileSync(path.join(design, f), html)
  // #25 套了外框的一屏：800×600，左边 200 宽的侧栏和顶上 60 高的标题栏是外框，main 槽位 600×540
  const slotBody = (card) => `<h1 style="margin:20px;font:24px sans-serif;color:#123">书稿</h1><div class="card" style="margin:20px;height:120px;background:${card}"></div>`
  // 槽位自己带内边距（像 DSH 设置分区左右留 24px）：那是宿主留的白，只截内容那块
  fs.writeFileSync(path.join(design, 'framed-pad.html'), `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0}.app{display:grid;grid-template-columns:200px 1fr;grid-template-rows:60px 1fr;width:800px;height:600px}.side{grid-row:1/3;background:#2b2f36}.bar{background:#e4e7ec}[data-slot=main]{background:#fff;overflow:auto;padding:0 24px 24px}</style><template id="dsh-frame">{}</template></head><body><div class="app" data-frame="t/main"><aside class="side"></aside><div class="bar"></div><div data-slot="main">${slotBody('#4d6bfe')}</div></div></body></html>`)
  fs.writeFileSync(path.join(design, 'mock.html'), `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;background:#eee}.mock{width:300px;height:500px;margin:20px;background:#fff}</style></head><body><div class="mock" data-frame="phone"><div data-slot="main"><p>Hi</p></div></div></body></html>`)
  fs.writeFileSync(path.join(design, 'framed.html'), `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0}.app{display:grid;grid-template-columns:200px 1fr;grid-template-rows:60px 1fr;width:800px;height:600px}.side{grid-row:1/3;background:#2b2f36;color:#fff}.bar{background:#e4e7ec}[data-slot=main]{background:#fff;overflow:hidden}</style><template id="dsh-frame">{}</template></head><body><div class="app" data-frame="t/main"><aside class="side">侧栏</aside><div class="bar">标题栏</div><div data-slot="main">${slotBody('#4d6bfe')}</div></div></body></html>`)
  const hub = createHub({ parents: () => [] })
  const entry = await hub.open({ kind: 'file', root: design })
  const b = createBrowser({ bin })
  try {
    const screens = ['home.html', 'menu.html'].map((key) => ({ key, url: `${entry.origin}/${key}`, label: key.replace('.html', '') }))
    const r = await buildHandoff(b, { root: design, screens, kind: 'web', size: [1024, 700], framework: 'react', dest: path.join(tmp, 'shop-app'), system: 'Lumen' })
    const shots = fs.readdirSync(path.join(design, 'handoff', 'shots')).sort()
    check('交接包：HANDOFF.md 写了', fs.existsSync(r.file) && r.file === path.join(design, 'handoff', 'HANDOFF.md') && fs.readFileSync(r.file, 'utf8') === r.md)
    check('交接包：每屏截图 + 网页手机宽的一张', shots.includes('home-1.jpg') && shots.includes('home-mobile.jpg') && shots.includes('menu-1.jpg') && r.shots === shots.length, shots.join())
    check('交接包：标题、跳转从页面上拿到了', r.rows[0].title === '首页' && r.rows[0].links.some((l) => /menu\.html/.test(l.path)) && /\| 首页 \| home\.html .*\| menu \|/.test(r.md), JSON.stringify(r.rows[0].links))
    const again = await buildHandoff(b, { root: design, screens: screens.slice(0, 1), kind: 'app', size: [390, 844], framework: 'html', dest: path.join(tmp, 'site') })
    const after = fs.readdirSync(path.join(design, 'handoff', 'shots'))
    check('交接包：只清重截的那一屏的旧图；App 不截手机宽那张', after.includes('home-1.jpg') && !after.includes('home-mobile.jpg') && after.includes('menu-1.jpg') && after.includes('menu-mobile.jpg') && !again.rows[0].mobile)

    // 做出来的：一份一样的（本地文件，没有设计台的脚本），一份改过的（按钮颜色、标题字号、少一张卡片）
    const impl = path.join(tmp, 'impl')
    fs.mkdirSync(impl)
    for (const f of ['tokens.css', 'app.css']) fs.copyFileSync(path.join(design, f), path.join(impl, f))
    fs.copyFileSync(path.join(design, 'home.html'), path.join(impl, 'same.html'))
    fs.writeFileSync(path.join(impl, 'diff.html'), fs.readFileSync(path.join(design, 'home.html'), 'utf8')
      .replace('h1{font-size:40px', 'h1{font-size:30px').replace('background:var(--color-primary);color:#fff', 'background:#c0392b;color:#fff').replace('<div class="card">新店开业</div>', ''))
    const design0 = screens[0]
    const same = await compareScreens(b, { design: design0, impl: pathToFileURL(path.join(impl, 'same.html')).href, size: [1024, 700] })
    check('比对：一样的页面差异 < 1%，说基本一致', same.pct < 1 && /基本一致/.test(same.text), same.text)
    const diff = await compareScreens(b, { design: design0, impl: pathToFileURL(path.join(impl, 'diff.html')).href, size: [1024, 700] })
    check('比对：改过的页面差异明显，列出差在哪几块', diff.pct > 1 && diff.boxes.length >= 1 && /差得最多的几块/.test(diff.text), diff.text)
    // 大画幅（#21）：差异逐点算，热力图隔 2 点画。图用画布在页面里画出来（CI 的 Mac 截 1500×1500 以上的大图会超时）
    // 1px 细线（表格边框）去掉也要算出来（审查发现隔点取样会把整条细线跳过去）
    const big = await b.withPage({ url: 'about:blank', w: 200, h: 200 }, (page) => page.eval(`(async () => {
      const draw = (grid) => { const c = document.createElement('canvas'); c.width = 1600; c.height = 1600; const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 1600, 1600)
        g.fillStyle = '#4d6bfe'; g.fillRect(200, 200, 600, 300); g.fillStyle = '#222'; g.font = '40px sans-serif'; g.fillText('Hello', 240, 640)
        if (grid) { for (let y = 0; y < 1600; y += 33) g.fillRect(0, y, 1600, 1); for (let x = 0; x < 1600; x += 91) g.fillRect(x, 0, 1, 1600) }
        return c.toDataURL('image/png').split(',')[1] }
      const plain = draw(false), lined = draw(true), labels = ['a', 'b', '{pct}%']
      const same = await (${diffIn})(plain, draw(false), labels), lines = await (${diffIn})(lined, plain, labels)
      return { same: same.pct, lines: lines.pct }
    })()`))
    check('比对：大画幅一样的 < 1%；去掉 1px 细线也算得出差异', big.same < 1 && big.lines > 1, JSON.stringify(big))
    check('比对：差异块认得出是哪个元素（标题 / 按钮 / 卡片）', diff.boxes.some((x) => x.design && /h1|btn|card|每天一杯好咖啡|看菜单|新店开业/.test(`${x.design.d}${x.design.t || ''}`)), JSON.stringify(diff.boxes.map((x) => x.design)))
    check('比对：拼图是 JPEG，比单张宽（三栏）', diff.jpg[0] === 0xff && diff.jpg[1] === 0xd8 && diff.jpg.length > 5000)
    const bottom = await compareScreens(b, { design: design0, impl: pathToFileURL(path.join(impl, 'same.html')).href, size: [1024, 700], at: 'bottom' })
    check('比对：滚到底也能比', /滚到底/.test(bottom.text) && bottom.pct < 1, bottom.text)
    // 截图文件（LVGL / QML 这类浏览器跑不了的）：直接拿图比；2 倍大的截图缩回设计尺寸再比
    const png1 = await b.withPage({ url: design0.url, w: 1024, h: 700 }, (page) => page.shot({ format: 'png' }))
    const png2 = Buffer.from(await b.withPage({ url: 'about:blank', w: 200, h: 200 }, (page) => page.eval(`(async () => {
      const i = new Image(); i.src = 'data:image/png;base64,${png1.toString('base64')}'; await i.decode()
      const c = document.createElement('canvas'); c.width = 2048; c.height = 1400; c.getContext('2d').drawImage(i, 0, 0, 2048, 1400)
      return c.toDataURL('image/png').split(',')[1] })()`)), 'base64')
    const img1 = await compareScreens(b, { design: design0, impl: 'file:///x/shot.png', shown: '/x/shot.png', size: [1024, 700], implImage: png1 })
    const img2 = await compareScreens(b, { design: design0, impl: 'file:///x/shot2.png', shown: '/x/shot2.png', size: [1024, 700], implImage: png2 })
    check('比对截图：同样的图差异 < 1%，写明比的是截图、不说「做出来的是空白处」', img1.pct < 1 && /设计稿 vs 截图 \/x\/shot\.png/.test(img1.text) && !/空白处/.test(img1.text), img1.text)
    check('比对截图：2 倍大的截图缩回设计尺寸再比，说清缩放', img2.pct < 3 && /截图是 2048×1400，缩放到 1024×700 再比/.test(img2.text) && !/比例和设计稿不一样/.test(img2.text), img2.text)
    check('比对截图：读得出 PNG / JPEG 的宽高', JSON.stringify(imageDims(png2)) === '[2048,1400]' && JSON.stringify(imageDims(diff.jpg)) !== 'null')
    // 板子 / 模拟器常是 16 位色（RGB565），出图程序常存 BMP：同一张图量化成 565 存 BMP，认得出、不算差（纯色块、字都不该算差）
    const rgba = Buffer.from(await b.withPage({ url: 'about:blank', w: 200, h: 200 }, (page) => page.eval(`(async () => {
      const i = new Image(); i.src = 'data:image/png;base64,${png1.toString('base64')}'; await i.decode()
      const c = document.createElement('canvas'); c.width = i.width; c.height = i.height; const g = c.getContext('2d'); g.drawImage(i, 0, 0)
      const d = g.getImageData(0, 0, c.width, c.height).data; let s = ''
      for (let k = 0; k < d.length; k += 0x8000) s += String.fromCharCode.apply(null, d.subarray(k, k + 0x8000))
      return btoa(s) })()`)), 'base64')
    const bmp = Buffer.alloc(54 + 1024 * 700 * 3)
    bmp.write('BM'); bmp.writeUInt32LE(bmp.length, 2); bmp.writeUInt32LE(54, 10); bmp.writeUInt32LE(40, 14)
    bmp.writeInt32LE(1024, 18); bmp.writeInt32LE(-700, 22); bmp.writeUInt16LE(1, 26); bmp.writeUInt16LE(24, 28)
    const q5 = (v) => ((v >> 3) << 3) | (v >> 5), q6 = (v) => ((v >> 2) << 2) | (v >> 6)
    for (let k = 0, o = 54; k < rgba.length; k += 4, o += 3) { bmp[o] = q5(rgba[k + 2]); bmp[o + 1] = q6(rgba[k + 1]); bmp[o + 2] = q5(rgba[k]) }
    fs.writeFileSync(path.join(design, 'emb-fonts.html'), '<!doctype html><html><head><meta charset="utf-8"><style>.u::after{content:"°C";font-size:11px}input::placeholder{font-size:13px}</style></head><body style="font-family:Arial"><p style="font-weight:700;font-size:20px">温度 <b>92</b></p><p style="display:none;font-size:99px">藏起来</p><span style="font-size:14px">说明</span><input value="25" style="font-size:32px"><input placeholder="水温" style="font-size:30px"><span class="u" style="font-size:14px">9</span></body></html>')
    await new Promise((r) => setTimeout(r, 800)) // 同下：刚写的文件会叫页面刷新，等它过去再开
    const fontsSeen = await b.withPage({ url: `${entry.origin}/emb-fonts.html`, w: 800, h: 480 }, (page) => page.eval(embeddedTextFonts))
    fs.writeFileSync(path.join(design, 'emb-states.html'), '<!doctype html><html data-state="idle"><head><meta charset="utf-8"><meta name="dsh-states" content="idle:待机, alarm:报警"><style>.al{display:none;font-size:32px;font-weight:700}[data-state="alarm"] .al{display:block}</style></head><body style="font-family:Arial"><p style="font-size:16px">待机</p><div class="al">水箱缺水</div></body></html>')
    await new Promise((r) => setTimeout(r, 800)) // 同下：刚写的文件会叫页面刷新，等它过去再开
    const stSeen = await b.withPage({ url: `${entry.origin}/emb-states.html`, w: 800, h: 480 }, async (page) => [await page.eval(embeddedTextFonts), await page.eval('document.documentElement.getAttribute("data-state")')])
    check('嵌入式字库：写了几个状态的屏每个状态各量一遍（报警状态才露面的 32px 粗体也量到），量完切回原来的状态',
      JSON.stringify(stSeen[0].map(([z, w]) => z + 'x' + w).sort()) === '["16x400","32x700"]' && stSeen[1] === 'idle', JSON.stringify(stSeen))
    check('嵌入式字库：在浏览器里量出 <b> 套在粗体里是 900、输入框的值和占位字、::after 里的字，藏起来的不算', JSON.stringify(fontsSeen.map(([z, w]) => z + 'x' + w).sort()) === '["11x400","13x400","14x400","20x700","20x900","32x400"]', JSON.stringify(fontsSeen))
    // 图标导出：雪碧图里的图标按显示尺寸、颜色画出来；只在报警状态露面的也导；彩色图片给 PNG；大的内联 SVG（进度环）不导
    const png = (w, h, px) => {
      const crc = (buf) => { let c = ~0; for (const v of buf) { c ^= v; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xEDB88320 & -(c & 1)) } return ~c >>> 0 }
      const chunk = (type, data) => { const b = Buffer.alloc(12 + data.length); b.writeUInt32BE(data.length, 0); b.write(type, 4); data.copy(b, 8); b.writeUInt32BE(crc(b.subarray(4, 8 + data.length)), 8 + data.length); return b }
      const raw = Buffer.alloc((w * 4 + 1) * h)
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) Buffer.from(px(x, y)).copy(raw, y * (w * 4 + 1) + 1 + x * 4)
      const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6
      return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
    }
    fs.writeFileSync(path.join(design, 'flag.png'), png(4, 2, (x) => (x < 2 ? [220, 30, 30, 255] : [30, 60, 220, 255])))
    fs.writeFileSync(path.join(design, 'icons.svg'), '<svg xmlns="http://www.w3.org/2000/svg"><symbol id="cup" viewBox="0 0 24 24"><path d="M4 8h12v6a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4zM16 10h2a2 2 0 0 1 0 4h-2" fill="none" stroke="currentColor" stroke-width="2"/></symbol><symbol id="bell" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4" fill="currentColor"/></symbol><defs><linearGradient id="gr"><stop offset="0" stop-color="#f00"/><stop offset="1" stop-color="#00f"/></linearGradient></defs><symbol id="grad" viewBox="0 0 10 10"><rect width="10" height="10" fill="url(#gr)"/></symbol><symbol id="ghost" viewBox="0 0 10 10"><rect width="10" height="10" fill="url(#nope)"/></symbol></svg>')
    fs.writeFileSync(path.join(design, 'emb-icons.html'), '<!doctype html><html data-state="idle"><head><meta charset="utf-8"><meta name="dsh-states" content="idle, alarm"><style>html,body{margin:0;background:#fff7e8}.ic{position:absolute;width:24px;height:24px;color:#137167;stroke-linecap:round}.warn{color:#e5533d}.al{display:none}[data-state="alarm"] .al{display:block}</style></head><body>' +
      '<svg class="ic" style="left:10px;top:10px"><use href="icons.svg#cup"/></svg><svg class="ic warn" style="left:50px;top:10px"><use href="icons.svg#cup"/></svg>' +
      '<svg class="ic warn al" style="left:90px;top:10px;width:32px;height:32px"><use href="icons.svg#bell"/></svg>' +
      '<img src="flag.png" style="position:absolute;left:10px;top:60px;width:40px;height:20px">' +
      '<svg aria-label="minus" style="position:absolute;left:60px;top:60px;width:20px;height:20px;color:#1d1b3a" viewBox="0 0 20 20"><path d="M4 9.25h12" stroke="currentColor" stroke-width="1.5"/></svg>' +
      '<svg class="sq" style="position:absolute;left:100px;top:60px;width:20px;height:20px" viewBox="0 0 20 20"><rect x="3" y="3" width="14" height="14" fill="#e5533d"/></svg>' +
      '<svg class="sq" style="position:absolute;left:130px;top:60px;width:20px;height:20px" viewBox="0 0 20 20"><circle cx="10" cy="10" r="7" fill="#e5533d"/></svg>' +
      '<svg style="position:absolute;left:190px;top:60px;width:20px;height:20px"><use href="icons.svg#grad"/></svg>' +
      '<svg style="position:absolute;left:220px;top:60px;width:20px;height:20px"><use href="icons.svg#ghost"/></svg>' +
      '<svg aria-label="duo" style="position:absolute;left:160px;top:60px;width:20px;height:20px" viewBox="0 0 20 20"><rect width="10" height="20" fill="#808080"/><rect x="10" width="10" height="20" fill="#a0a0a0"/></svg>' +
      '<svg style="position:absolute;left:200px;top:10px;width:120px;height:120px" viewBox="0 0 100 100"><circle cx="50" cy="50" r="40" fill="none" stroke="#f63" stroke-width="10"/></svg></body></html>')
    // 预览服务看到刚写的文件会叫页面刷新（防抖 120ms）：等它过去再开，免得量到一半页面被刷掉
    await new Promise((r) => setTimeout(r, 800))
    const ic = await b.withPage({ url: `${entry.origin}/emb-icons.html`, w: 400, h: 200 }, async (page) => {
      const got = await exportEmbeddedIcons(page)
      const state = await page.eval('document.documentElement.getAttribute("data-state")')
      // 跟截图对一遍：A8 × 颜色叠在底色上，应该和浏览器自己画的那块一样
      const cup = got.icons.find((x) => x.name === 'cup' && x.color === '#137167')
      const shot = (await page.shot({ clip: { x: 10, y: 10, width: 24, height: 24 }, format: 'png' })).toString('base64')
      const diff = await page.eval(`(async () => {
        const im = new Image(); await new Promise((r) => { im.onload = r; im.src = 'data:image/png;base64,${shot}' })
        const c = document.createElement('canvas'); c.width = 24; c.height = 24; const g = c.getContext('2d'); g.drawImage(im, 0, 0)
        const d = g.getImageData(0, 0, 24, 24).data, a = atob(${JSON.stringify(cup ? cup.a : '')}), bg = [255, 247, 232], fg = [0x13, 0x71, 0x67]
        let worst = 0
        for (let i = 0; i < 576; i++) { const k = a.charCodeAt(i) / 255; for (let ch = 0; ch < 3; ch++) worst = Math.max(worst, Math.abs(Math.round(bg[ch] * (1 - k) + fg[ch] * k) - d[i * 4 + ch])) }
        return worst })()`)
      return { got, state, diff }
    })
    const icons = ic.got.icons
    const one = (n, w, color) => icons.find((x) => x.name === n && x.w === w && (color === undefined || x.color === color))
    check('图标导出：雪碧图里的图标按显示尺寸画出来，单色的认出颜色（同一个图标两种颜色各一份）',
      one('cup', 24, '#137167')?.mono && one('cup', 24, '#e5533d')?.mono && Buffer.from(one('cup', 24, '#137167').a, 'base64').length === 576, JSON.stringify(icons.map((x) => [x.name, x.w, x.h, x.mono, x.color])))
    check('图标导出：只在报警状态露面的也导了，量完切回原来的状态', one('bell', 32, '#e5533d')?.mono && ic.state === 'idle', JSON.stringify(icons.map((x) => x.name)) + ic.state)
    check('图标导出：彩色图片给 PNG 不给 A8；120px 的内联 SVG（进度环）不导', one('flag', 40) && !one('flag', 40).mono && !icons.some((x) => x.w === 120) && ic.got.missed.join() === 'ghost 20×20', JSON.stringify([icons.map((x) => [x.name, x.w, x.mono]), ic.got.missed]))
    check('图标导出：透明度 × 颜色叠在底色上，和浏览器截的那块一样（每个通道差不超过 3）', ic.diff <= 3, String(ic.diff))
    check('图标导出：细线图标没有实心像素，颜色也是设计里写的那个（不被抗锯齿带偏）', one('minus', 20, '#1d1b3a')?.mono, JSON.stringify(icons.map((x) => [x.name, x.color])))
    check('图标导出：同名同尺寸同颜色、形状不同（没起名的内联 SVG）各导一份', icons.filter((x) => x.name === 'sq' && x.w === 20 && x.mono && x.color === '#e5533d').length === 2, JSON.stringify(icons.map((x) => [x.name, x.w, x.color])))
    check('图标导出：symbol 引用雪碧图里的渐变也画得出来（彩色给 PNG）；画出来是空的记进「没导成」', one('grad', 20) && !one('grad', 20).mono && ic.got.missed.includes('ghost 20×20'), JSON.stringify([icons.map((x) => [x.name, x.w, x.mono]), ic.got.missed]))
    check('图标导出：两种灰拼的不算单色，只给 PNG（不然着色成一种颜色）', one('duo', 20) && !one('duo', 20).mono, JSON.stringify(one('duo', 20) && [one('duo', 20).mono, one('duo', 20).color]))
    // 样式表里的隐藏、旋转（CSS 转 180° 的返回箭头、属性里的 transform、CSS 转 90° 的图片）导出来要和页面上看到的一样
    fs.writeFileSync(path.join(design, 'emb-xf.html'), '<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;background:#fff7e8}.p{position:absolute;color:#137167}.flip{transform:rotate(180deg)}.off{display:none}.tilt{transform:rotate(45deg);transform-origin:12px 12px}.turn{transform:rotate(90deg)}</style></head><body>' +
      '<svg class="p flip" aria-label="back" style="left:10px;top:10px;width:24px;height:24px" viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2.5"/></svg>' +
      '<svg class="p" aria-label="mix" style="left:50px;top:10px;width:24px;height:24px" viewBox="0 0 24 24"><path transform="rotate(90 12 12)" d="M4 6h10" stroke="currentColor" stroke-width="3"/><rect class="off" width="24" height="24" fill="#00f"/><rect class="tilt" x="9" y="2" width="6" height="6" fill="currentColor"/></svg>' +
      '<img class="p turn" src="flag.png" style="left:100px;top:20px;width:40px;height:20px"></body></html>')
    await new Promise((r) => setTimeout(r, 800))
    const xf = await b.withPage({ url: `${entry.origin}/emb-xf.html`, w: 300, h: 120 }, async (page) => {
      const got = await exportEmbeddedIcons(page)
      const out = {}
      for (const [sel, name] of [['[aria-label=back]', 'back'], ['[aria-label=mix]', 'mix'], ['img', 'flag']]) {
        const [x, y, w, h] = await page.eval(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round) })()`)
        const it = got.icons.find((i) => i.name === name)
        if (!it || it.w !== w || it.h !== h) { out[name] = { bad: it ? [it.w, it.h, w, h] : 'missing' }; continue }
        const shot = (await page.shot({ clip: { x, y, width: w, height: h }, format: 'png' })).toString('base64')
        out[name] = await page.eval(`(async () => {
          const load = (s) => new Promise((ok) => { const im = new Image(); im.onload = () => ok(im); im.src = 'data:image/png;base64,' + s })
          const a = await load(${JSON.stringify(shot)}), b = await load(${JSON.stringify(it.png)})
          const can = () => { const c = document.createElement('canvas'); c.width = ${w}; c.height = ${h}; return c.getContext('2d') }
          const ga = can(), gb = can(); ga.drawImage(a, 0, 0); gb.fillStyle = '#fff7e8'; gb.fillRect(0, 0, ${w}, ${h}); gb.drawImage(b, 0, 0)
          const da = ga.getImageData(0, 0, ${w}, ${h}).data, db = gb.getImageData(0, 0, ${w}, ${h}).data
          let worst = 0, sum = 0
          for (let i = 0; i < da.length; i += 4) for (let ch = 0; ch < 3; ch++) { const d = Math.abs(da[i + ch] - db[i + ch]); worst = Math.max(worst, d); sum += d }
          return { worst, mean: +(sum / (${w} * ${h} * 3)).toFixed(2), mono: ${!!it.mono} }
        })()`)
      }
      return out
    })
    check('图标导出：样式表里的隐藏、CSS 旋转、属性 transform、转了 90° 的图片，导出来和页面上一样',
      xf.back?.worst <= 8 && xf.back.mono && xf.mix?.mean <= 2 && xf.mix.mono && xf.flag?.mean <= 2 && !xf.flag.mono, JSON.stringify(xf))
    // 照着页面截图把关：常见写法（裁切、行内渐变色、半透明图片、半像素位置、居中平移）照常导出；
    // 插件画不出来的（父元素整个转了、图标带阴影滤镜）不导，进「没导成」，不交出一张错图
    fs.writeFileSync(path.join(design, 'emb-gate.html'), '<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;background:#fff7e8}.p{position:absolute;color:#137167}.clipme{clip-path:url(#hc2)}.spin{position:absolute;left:300px;top:100px;transform:rotate(90deg)}.mid{position:absolute;left:50%;top:150px;transform:translate(-50%,-50%)}</style></head><body>' +
      '<svg width="0" height="0" style="position:absolute"><defs><clipPath id="hc2"><rect width="12" height="24"/></clipPath></defs></svg>' +
      '<svg class="p" aria-label="half" style="left:10px;top:10px;width:24px;height:24px" viewBox="0 0 24 24"><defs><clipPath id="hc"><rect width="12" height="24"/></clipPath></defs><rect width="24" height="24" fill="#e5533d" clip-path="url(#hc)"/></svg>' +
      '<svg class="p" aria-label="half_css" style="left:50px;top:10px;width:24px;height:24px" viewBox="0 0 24 24"><rect class="clipme" width="24" height="24" fill="#e5533d"/></svg>' +
      '<svg class="p" aria-label="sgrad" style="left:90px;top:10px;width:24px;height:24px" viewBox="0 0 24 24"><defs><linearGradient id="sg"><stop offset="0" style="stop-color:#f00"/><stop offset="1" style="stop-color:#00f"/></linearGradient></defs><rect width="24" height="24" fill="url(#sg)"/></svg>' +
      '<img class="p" alt="" src="flag.png" style="left:130px;top:10px;width:40px;height:20px;opacity:.5">' +
      '<img class="p" alt="" src="flag.png" style="left:130px;top:40px;width:40px;height:20px">' +
      '<svg width="0" height="0" style="position:absolute"><symbol id="pagesym" viewBox="0 0 24 24"><rect class="red" x="4" y="4" width="16" height="16"/></symbol></svg><style>.red{fill:#e5533d}</style>' +
      '<svg class="p" style="left:230px;top:10px;width:24px;height:24px"><use href="#pagesym"/></svg>' +
      '<svg class="p" aria-label="halfpx" style="left:190.5px;top:10.5px;width:24px;height:24px" viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2.5"/></svg>' +
      '<div class="mid"><svg aria-label="centred" style="display:block;width:24px;height:24px;color:#137167" viewBox="0 0 24 24"><path d="M5 12l5 5 9-9" fill="none" stroke="currentColor" stroke-width="2.5"/></svg></div>' +
      '<div class="spin"><svg aria-label="spun" style="display:block;width:24px;height:24px;color:#137167" viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2.5"/></svg></div>' +
      '<svg class="p" aria-label="shadow" style="left:10px;top:150px;width:24px;height:24px;filter:drop-shadow(3px 3px 0 #000)" viewBox="0 0 24 24"><circle cx="12" cy="12" r="8" fill="currentColor"/></svg>' +
      '<svg class="p" aria-label="faintduo" style="left:60px;top:150px;width:20px;height:20px;opacity:.2" viewBox="0 0 20 20"><rect width="10" height="20" fill="#f00"/><rect x="10" width="10" height="20" fill="#00f"/></svg>' +
      '<div class="p" style="left:100px;top:150px;filter:brightness(.8)"><svg aria-label="parentdim" style="display:block;width:20px;height:20px" viewBox="0 0 20 20"><rect width="20" height="20" fill="#f00"/></svg></div>' +
      '<div class="p" style="left:130px;top:150px;filter:opacity(.8)"><svg aria-label="parentfade" style="display:block;width:20px;height:20px" viewBox="0 0 20 20"><rect width="20" height="20" fill="#f00"/></svg></div>' +
      '<div class="p" style="left:160px;top:150px;-webkit-mask-image:linear-gradient(#000,transparent);mask-image:linear-gradient(#000,transparent)"><svg aria-label="parentmask" style="display:block;width:20px;height:20px" viewBox="0 0 20 20"><rect width="20" height="20" fill="#f00"/></svg></div>' +
      '</body></html>')
    await new Promise((r) => setTimeout(r, 800))
    const gate = await b.withPage({ url: `${entry.origin}/emb-gate.html`, w: 400, h: 200 }, (page) => exportEmbeddedIcons(page))
    const gn = (n) => gate.icons.find((x) => x.name === n)
    const alphaOf = (it) => { const d = Buffer.from(it.png, 'base64'); return d.length }
    check('图标导出：裁一半（属性 / 样式表里的 clip-path）、行内写的渐变色、半透明图片（和不透明的各一份）、页面样式表上色的 symbol、半像素位置、居中平移，都照常导出',
      ['half', 'half_css', 'sgrad', 'flag', 'halfpx', 'centred'].every(gn) && gn('half').mono && gn('half_css').mono && !gn('sgrad').mono && !gn('flag').mono &&
        gate.icons.filter((x) => x.name === 'flag').length === 2 && gn('pagesym')?.mono && gn('pagesym').color === '#e5533d',
      JSON.stringify([gate.icons.map((x) => [x.name, x.w, x.h, x.mono, x.color]), gate.missed]))
    check('图标导出：整体很淡（opacity .2）的双色图标算彩色，不导成单色', gn('faintduo') && !gn('faintduo').mono, JSON.stringify(gn('faintduo') && [gn('faintduo').mono, gn('faintduo').color]))
    check('图标导出：插件画不出来的（父元素整个转了、带阴影滤镜、父元素变暗 / 变淡滤镜、父元素渐隐蒙版）不导，进「没导成」', !gn('spun') && !gn('shadow') && !gn('parentdim') && gate.missed.includes('spun 24×24') && gate.missed.some((m) => /^shadow /.test(m)) && gate.missed.includes('parentdim 20×20') && gate.missed.includes('parentfade 20×20') && gate.missed.includes('parentmask 20×20') && !gn('parentfade') && !gn('parentmask'),
      JSON.stringify([gate.icons.map((x) => x.name), gate.missed]))
    // 分批交接：先交 A、B 两屏，再改了共用的 sprite.svg、只重交 B → A 载入过的文件变了，算过期，不再说「图标已经导好」
    {
      const bd = path.join(tmp, 'emb-batch')
      fs.mkdirSync(bd, { recursive: true })
      const sprite = (shape) => `<svg xmlns="http://www.w3.org/2000/svg"><symbol id="dot" viewBox="0 0 10 10">${shape}</symbol></svg>`
      fs.writeFileSync(path.join(bd, 'sprite.svg'), sprite('<circle cx="5" cy="5" r="4" fill="currentColor"/>'))
      for (const k of ['a', 'b']) fs.writeFileSync(path.join(bd, k + '.html'), '<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:0;background:#fff;color:#137167"><svg style="position:absolute;left:10px;top:10px;width:20px;height:20px"><use href="sprite.svg#dot"/></svg></body></html>')
      const be = await hub.open({ kind: 'file', root: bd })
      const scr = ['a.html', 'b.html'].map((key) => ({ key, url: `${be.origin}/${key}`, label: key.replace('.html', '') }))
      const opts = { root: bd, kind: 'embedded', size: [400, 200], framework: 'lvgl', dest: path.join(tmp, 'emb-batch-out') }
      const settle = () => new Promise((r) => setTimeout(r, 800)) // 预览服务看到改文件会叫页面刷新，等它过去
      await settle()
      const r1 = await buildHandoff(b, { ...opts, screens: scr })
      const r1b = await buildHandoff(b, { ...opts, screens: scr.slice(1) })
      fs.writeFileSync(path.join(bd, 'sprite.svg'), sprite('<rect x="1" y="1" width="8" height="8" fill="currentColor"/>'))
      await settle()
      const r2 = await buildHandoff(b, { ...opts, screens: scr.slice(1) })
      check('图标导出：共用的图标文件改了、只重交一屏 → 另一屏算过期（待重交），不再说「图标已经导好」；没改就照旧',
        /插件已经导好了/.test(r1.md) && /插件已经导好了/.test(r1b.md) && !r1b.pending.length && r2.pending.length === 1 && !/插件已经导好了/.test(r2.md),
        JSON.stringify([/插件已经导好了/.test(r1.md), /插件已经导好了/.test(r1b.md), r1b.pending, r2.pending, /插件已经导好了/.test(r2.md)]))
      // 换了 LVGL 大版本（9 → 8）只重交 A：B 还是 9.x 的 C 数组，算过期，不混着说「已经导好」
      await buildHandoff(b, { ...opts, screens: scr })
      const v8 = await buildHandoff(b, { ...opts, screens: scr.slice(0, 1), project: { framework: 'lvgl', lvgl: { major: 8, minor: 3 } } })
      const h8 = fs.readFileSync(path.join(bd, 'handoff', 'icons', 'lvgl', 'icons.h'), 'utf8')
      check('图标导出：换了 LVGL 大版本只重交一屏 → 另一屏算过期，icons.h 只有 8.x 的声明，不说「已经导好」',
        v8.pending.length === 1 && !/插件已经导好了/.test(v8.md) && /LV_IMG_DECLARE/.test(h8) && !/LV_IMAGE_DECLARE/.test(h8), JSON.stringify([v8.pending, /插件已经导好了/.test(v8.md), h8]))
    }
    for (const [target, major] of [['lvgl', 9], ['lvgl', 8], ['qml', 9]]) {
      const hd = path.join(tmp, `icons-${target}${major}`)
      const rows = [{ key: 'emb-icons.html', icons: JSON.parse(JSON.stringify(ic.got)) }]
      writeEmbeddedIcons(hd, rows, { target, major })
      finishEmbeddedIcons(hd, rows, { target, major })
      const files = fs.readdirSync(path.join(hd, 'icons')).sort()
      const md = embeddedIconsMd(rows, target, major)
      if (target === 'lvgl') {
        const c = fs.readFileSync(path.join(hd, 'icons', 'lvgl', 'icon_cup_24x24.c'), 'utf8')
        const h = fs.readFileSync(path.join(hd, 'icons', 'lvgl', 'icons.h'), 'utf8')
        check(`图标导出 LVGL ${major}.x：单色的写成 A8 C 数组 + icons.h，彩色的只给 PNG`,
          (major === 8 ? /LV_IMG_CF_ALPHA_8BIT/.test(c) && /LV_IMG_DECLARE\(icon_cup_24x24\);/.test(h) : /LV_COLOR_FORMAT_A8/.test(c) && /\.stride = 24/.test(c) && /LV_IMAGE_DECLARE\(icon_bell_32x32\);/.test(h)) &&
          !fs.existsSync(path.join(hd, 'icons', 'lvgl', 'icon_flag_40x20.c')) && files.includes('flag_40x20.png') && files.includes('cup_24x24_137167.png') && files.includes('cup_24x24_e5533d.png'), files.join() + '\n' + h)
        check(`图标导出 LVGL ${major}.x：交接说明列清单、给着色写法，叫模型别自己转、别开浏览器`,
          /插件已经导好了/.test(md.lines.join('\n')) && new RegExp(major === 8 ? 'img_recolor_opa' : 'image_recolor_opa').test(md.lines.join('\n')) && /别开浏览器/.test(md.lines.join('\n')) && md.mono === 5 && md.color === 3, md.lines.join('\n'))
      } else {
        check('图标导出 QML：只给 PNG（每种颜色一张），不写 C', !fs.existsSync(path.join(hd, 'icons', 'lvgl')) && files.includes('cup_24x24_e5533d.png') && /Image \{ source/.test(md.lines.join('\n')), files.join())
      }
    }
    // 记录里的图标文件被删了：清单作废，退回「自己转」；重导的时候旧文件清掉
    {
      const hd = path.join(tmp, 'icons-sweep')
      const rows = [{ key: 'emb-icons.html', icons: JSON.parse(JSON.stringify(ic.got)) }]
      writeEmbeddedIcons(hd, rows, { target: 'lvgl', major: 9 })
      fs.writeFileSync(path.join(hd, 'icons', 'old_16x16.png'), 'x')
      fs.writeFileSync(path.join(hd, 'icons', 'lvgl', 'icon_old_16x16.c'), 'x')
      finishEmbeddedIcons(hd, rows, { target: 'lvgl', major: 9 })
      check('图标导出：不再用到的旧图标文件清掉', !fs.existsSync(path.join(hd, 'icons', 'old_16x16.png')) && !fs.existsSync(path.join(hd, 'icons', 'lvgl', 'icon_old_16x16.c')) && fs.existsSync(path.join(hd, 'icons', 'lvgl', 'icons.h')))
      check('图标导出：有一屏没导（截图过期）就不说「导好了」', embeddedIconsMd([{ key: 'a', icons: rows[0].icons }, { key: 'b', stale: true }], 'lvgl') === null)
      // 分批交接：别的屏占着的文件名不动，这次同名不同样的另起名字
      const px = (bytes) => ({ name: 'cup', w: 2, h: 2, mono: true, color: '#000000', a: Buffer.from(bytes).toString('base64'), png: Buffer.from(bytes).toString('base64') })
      const hb = path.join(tmp, 'icons-batch')
      const ra = [{ key: 'a.html', icons: { icons: [px([255, 0, 0, 255])], missed: [] } }]
      writeEmbeddedIcons(hb, ra, { target: 'lvgl', major: 9 })
      const ca = fs.readFileSync(path.join(hb, 'icons', 'lvgl', 'icon_cup_2x2.c'), 'utf8')
      const rb = [{ key: 'b.html', icons: { icons: [px([0, 255, 255, 0])], missed: [] } }]
      writeEmbeddedIcons(hb, rb, { target: 'lvgl', major: 9, keep: ra })
      const rc = [{ key: 'c.html', icons: { icons: [px([255, 0, 0, 255])], missed: [] } }]
      writeEmbeddedIcons(hb, rc, { target: 'lvgl', major: 9, keep: [...ra, ...rb] })
      check('图标导出：分批交接不覆盖别的屏的同名图标（不同样的另起 _2，一样的共用）',
        rb[0].icons[0].stem === 'cup_2x2_2' && rc[0].icons[0].stem === 'cup_2x2' && fs.readFileSync(path.join(hb, 'icons', 'lvgl', 'icon_cup_2x2.c'), 'utf8') === ca, JSON.stringify([rb[0].icons, rc[0].icons]))
      // 图标文件夹是软链接：不写不删；单个文件是软链接：只换掉链接本身
      const user = path.join(tmp, 'user-assets')
      fs.mkdirSync(user, { recursive: true })
      fs.writeFileSync(path.join(user, 'user-logo.png'), 'mine')
      fs.writeFileSync(path.join(user, 'cup_2x2.png'), 'mine too')
      const hl = path.join(tmp, 'icons-link')
      fs.mkdirSync(hl, { recursive: true })
      fs.symlinkSync(user, path.join(hl, 'icons'))
      const rl = [{ key: 'a.html', icons: { icons: [px([255, 0, 0, 255])], missed: [] } }]
      writeEmbeddedIcons(hl, rl, { target: 'lvgl', major: 9 })
      finishEmbeddedIcons(hl, [{ key: 'a.html', icons: [] }], { target: 'lvgl', major: 9 })
      const hf = path.join(tmp, 'icons-filelink')
      fs.mkdirSync(path.join(hf, 'icons'), { recursive: true })
      fs.writeFileSync(path.join(user, 'target.txt'), 'keep me')
      fs.symlinkSync(path.join(user, 'target.txt'), path.join(hf, 'icons', 'cup_2x2_000000.png'))
      fs.writeFileSync(path.join(hf, 'icons', 'notes_v2.png'), 'user file')
      const rf = [{ key: 'a.html', icons: { icons: [px([255, 0, 0, 255])], missed: [] } }]
      writeEmbeddedIcons(hf, rf, { target: 'lvgl', major: 9 })
      finishEmbeddedIcons(hf, rf, { target: 'lvgl', major: 9 })
      check('图标导出：icons 是软链接就不导不删；单个文件是软链接只换链接；不是插件起的名字不删',
        rl[0].icons === undefined && fs.readdirSync(user).sort().join() === 'cup_2x2.png,target.txt,user-logo.png' &&
        fs.readFileSync(path.join(user, 'target.txt'), 'utf8') === 'keep me' && !fs.lstatSync(path.join(hf, 'icons', 'cup_2x2_000000.png')).isSymbolicLink() &&
        fs.existsSync(path.join(hf, 'icons', 'notes_v2.png')), fs.readdirSync(user).join())
      const html = new Map([['emb-icons.html', fs.readFileSync(path.join(design, 'emb-icons.html'), 'utf8')]])
      const lv = embeddedAssetsMd('lvgl', { root: design, htmlByKey: html, rows }).join('\n').split('### LVGL 图片')[1] || ''
      const qrows = [{ key: 'emb-icons.html', icons: JSON.parse(JSON.stringify(ic.got)) }]
      writeEmbeddedIcons(path.join(tmp, 'icons-qml-list'), qrows, { target: 'qml' })
      const qm = embeddedAssetsMd('qml', { root: design, htmlByKey: html, rows: qrows }).join('\n')
      check('图标导出：图片清单里不再重复列已导好的（LVGL 只去掉有 C 数组的，彩色的留着自己转；QML 全去掉）',
        !/icons\.svg#cup/.test(lv) && /flag\.png/.test(lv) && !/icons\.svg#cup/.test(qm) && !/- `flag\.png`/.test(qm) && /flag_40x20\.png/.test(qm), lv + '\n----\n' + qm)
    }
    const img3 = await compareScreens(b, { design: design0, impl: 'file:///x/shot.bmp', shown: '/x/shot.bmp', size: [1024, 700], implImage: bmp })
    check('比对截图：16 位色的 BMP 也认得，量化误差不算差异', JSON.stringify(imageDims(bmp)) === '[1024,700]' && img3.pct < 1 && !/缩放/.test(img3.text), img3.text)
    // 截图差 3–10%：不说基本一致；说清字边缘不用抠、整块控件要改，并提醒逐字核对文字
    for (let y = 300; y < 480; y++) for (let x = 100; x < 330; x++) { const o = 54 + (y * 1024 + x) * 3; bmp[o] = 0; bmp[o + 1] = 0; bmp[o + 2] = 255 }
    const img4 = await compareScreens(b, { design: design0, impl: 'file:///x/shot.bmp', shown: '/x/shot.bmp', size: [1024, 700], implImage: bmp })
    check('比对截图：差 3–10% 不算基本一致，说清字边缘不用抠、整块控件要改，提醒逐字核对', img4.pct > 3 && img4.pct < 10 && !/基本一致/.test(img4.text) && /字边缘/.test(img4.text) && /整块控件/.test(img4.text) && /逐个核对/.test(img4.text), img4.text)

    // 整屏淡灰 vs 白：无损截图，不当噪点
    fs.writeFileSync(path.join(impl, 'grey.html'), plain('#e8e8e8'))
    const grey = await compareScreens(b, { design: { key: 'white.html', url: `${entry.origin}/white.html`, label: 'white' }, impl: pathToFileURL(path.join(impl, 'grey.html')).href, size: [800, 600] })
    check('比对：整屏 #fff 对 #e8e8e8 算差异，不算基本一致', grey.pct > 50 && !/基本一致/.test(grey.text), grey.text)
    // 本地 HTML 在子文件夹、样式在上级（../css）：经预览服务器（根往上提）截，样式载得到；结果里写原来的 file:// 地址
    fs.mkdirSync(path.join(impl, 'site', 'pages'), { recursive: true })
    fs.mkdirSync(path.join(impl, 'site', 'css'), { recursive: true })
    fs.writeFileSync(path.join(impl, 'site', 'css', 'w.css'), 'html,body{background:#fff!important}')
    fs.writeFileSync(path.join(impl, 'site', 'pages', 'p.html'), plain('#e8e8e8').replace('</head>', '<link rel="stylesheet" href="../css/w.css"></head>'))
    const pFile = path.join(impl, 'site', 'pages', 'p.html')
    const sv = implServe(pFile, impl)
    const svEntry = await hub.open({ kind: 'file', root: sv.root })
    const up = await compareScreens(b, { design: { key: 'white.html', url: `${entry.origin}/white.html`, label: 'white' }, impl: `${svEntry.origin}${sv.rel}`, shown: pathToFileURL(pFile).href, size: [800, 600] })
    check('比对：子文件夹里的本地 HTML 引用 ../css → 经预览服务器样式也载得到；结果写 file:// 地址', up.pct < 1 && up.text.includes(pathToFileURL(pFile).href) && !up.text.includes(svEntry.origin), `${up.pct} ${up.text.split('\n')[0]}`)

    // 内容在能滚的 main 里：滚到底要滚 main
    fs.writeFileSync(path.join(impl, 'inner.html'), inner('#00e'))
    const innerB = await compareScreens(b, { design: { key: 'inner.html', url: `${entry.origin}/inner.html`, label: 'inner' }, impl: pathToFileURL(path.join(impl, 'inner.html')).href, size: [800, 600], at: 'bottom' })
    check('比对：滚到底连里面能滚的 main 一起滚（底下红 vs 蓝看得出来）', innerB.pct > 20, innerB.text)

    // 深色写在 [data-theme="dark"] 上：两边都切过去
    fs.writeFileSync(path.join(impl, 'theme.html'), themed)
    const dk = await compareScreens(b, { design: { key: 'theme.html', url: `${entry.origin}/theme.html`, label: 'theme' }, impl: pathToFileURL(path.join(impl, 'theme.html')).href, size: [800, 600], dark: true })
    check('比对：data-theme 的深色两边都切了，同一份文件差异 < 1%', dk.pct < 1, dk.text)
    for (const [f, html] of Object.entries(darkCases)) {
      fs.writeFileSync(path.join(impl, f), html)
      const r = await compareScreens(b, { design: { key: f, url: `${entry.origin}/${f}`, label: f }, impl: pathToFileURL(path.join(impl, f)).href, size: [600, 400], dark: true })
      check(`比对：深色两边准备得一样（${f}：输入框、媒体查询、规则先后），同一份文件差异 < 1%`, r.pct < 1, r.text)
    }

    // #25 套了外框：只截 main 槽位，做出来的页面（只有槽位那块）按槽位尺寸开
    const plainSlot = (card) => `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;background:#fff}</style></head><body>${slotBody(card)}</body></html>`
    fs.writeFileSync(path.join(impl, 'slot.html'), plainSlot('#4d6bfe'))
    fs.writeFileSync(path.join(impl, 'slot-red.html'), plainSlot('#c0392b'))
    const fDesign = { key: 'framed.html', url: `${entry.origin}/framed.html`, label: 'framed' }
    const fr = await compareScreens(b, { design: fDesign, impl: pathToFileURL(path.join(impl, 'slot.html')).href, size: [800, 600] })
    check('比对：设计稿套了外壳 → 只比 main 槽位 600×540，做出来的同样内容差异 < 1%', fr.pct < 1 && fr.text.includes('只比外壳里的 main 槽位 600×540') && /基本一致/.test(fr.text), fr.text)
    const frRed = await compareScreens(b, { design: fDesign, impl: pathToFileURL(path.join(impl, 'slot-red.html')).href, size: [800, 600] })
    check('比对：槽位里卡片颜色不一样 → 差异块认出是卡片，位置按槽位算（不带外框的 200 / 60 偏移）', frRed.pct > 1 && frRed.boxes.length >= 1 && frRed.boxes.some((x) => x.design && /card/.test(x.design.d) && x.x < 60 && x.y < 120), JSON.stringify(frRed.boxes))
    const frPad = await compareScreens(b, { design: { key: 'framed-pad.html', url: `${entry.origin}/framed-pad.html`, label: 'framed-pad' }, impl: pathToFileURL(path.join(impl, 'slot.html')).href, size: [800, 600] })
    check('比对：槽位带内边距（宿主留的白）→ 只截内容那块 552×516，同样内容差异 < 1%', frPad.pct < 1 && frPad.text.includes('main 槽位 552×516'), frPad.text)
    fs.copyFileSync(path.join(design, 'mock.html'), path.join(impl, 'mock.html'))
    const mock = await compareScreens(b, { design: { key: 'mock.html', url: `${entry.origin}/mock.html`, label: 'mock' }, impl: pathToFileURL(path.join(impl, 'mock.html')).href, size: [800, 600] })
    check('比对：普通页面里的 data-frame="phone"（没登记的）照整屏比', !mock.text.includes('槽位') && mock.text.includes('800×600') && mock.pct < 1, mock.text)
    const frSmall = await compareScreens(b, { design: fDesign, impl: pathToFileURL(path.join(impl, 'slot.html')).href, size: [500, 400] })
    check('比对：开的尺寸装不下外框 → 说一声槽位只露出一部分、不填 size 按外框尺寸比', /装不下整个外壳，槽位只露出 300×340.*size 填外壳自己的尺寸 800x600/.test(frSmall.text), frSmall.text)
    const frHidden = await compareScreens(b, { design: fDesign, impl: pathToFileURL(path.join(impl, 'slot.html')).href, size: [190, 300] })
    check('比对：开的尺寸里槽位完全露不出来 → 不退回整屏比，停下说去掉 size', frHidden.pct === null && !frHidden.jpg && /露不出来。size 填外壳自己的尺寸 800x600 再比/.test(frHidden.text), frHidden.text)
    const frWhole = await compareScreens(b, { design: fDesign, impl: pathToFileURL(path.join(impl, 'slot.html')).href, size: [800, 600], whole: true })
    check('比对：whole 整屏比 → 外框算进差异（原来 #25 的样子）', frWhole.pct > 10 && !frWhole.text.includes('main 槽位'), frWhole.text)

    // 本机地址 302 跳到外网：拦下，不开
    const srv = http.createServer((req, res) => {
      if (req.url === '/js') { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<!doctype html><p>Hi</p><script>location.href = "http://example.com/"</script>'); return }
      res.writeHead(302, { Location: 'http://example.com/' })
      res.end()
    })
    await new Promise((r) => srv.listen(0, '127.0.0.1', r))
    let err = ''
    try { await compareScreens(b, { design: design0, impl: `http://127.0.0.1:${srv.address().port}/go`, size: [800, 600] }) } catch (e) { err = e.message }
    check('比对：本机地址 302 跳到外网的被拦下', /不是允许的地址/.test(err) && /example\.com/.test(err), err)
    let js = null
    err = ''
    try { js = await compareScreens(b, { design: design0, impl: `http://127.0.0.1:${srv.address().port}/js`, size: [800, 600] }) } catch (e) { err = e.message }
    srv.close()
    check('比对：页面用脚本跳到外网也拦下，不拿出错页比', !js && /跳到了本机以外的地址，拦下了：https?:\/\/example\.com/.test(err), err || (js && js.text))
  } finally {
    b.stop()
    hub.closeAll()
  }
}

// ── Vue 2 / monorepo 子项目 / 后端渲染 ──
{
  const mk = (name, files) => {
    const dir = path.join(tmp, name)
    for (const [rel, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true })
      fs.writeFileSync(path.join(dir, rel), typeof text === 'string' ? text : JSON.stringify(text))
    }
    return dir
  }

  // Vue 2：framework 不变，label 写清楚；看不出版本的按 Vue 3
  const v2cli = detectProject(mk('vue2-cli', { 'package.json': { dependencies: { vue: '^2.6.11', '@vue/cli-service': '5' } } }))
  check('Vue 2：^2.6 + @vue/cli-service → Vue 2 + Vue CLI', v2cli.framework === 'vue' && v2cli.label === 'Vue 2 + Vue CLI' && Array.isArray(v2cli.apps) && v2cli.server === '', JSON.stringify(v2cli))
  check('Vue 2：2.7 + vite → Vue 2 + Vite', detectProject(mk('vue2-vite', { 'package.json': { dependencies: { vue: '2.7.16' }, devDependencies: { vite: '5' } } })).label === 'Vue 2 + Vite')
  check('Vue 3：label 保持原样', detectProject(mk('vue3-cli', { 'package.json': { dependencies: { vue: '^3.4.0', '@vue/cli-service': '5' } } })).label === 'Vue')
  check('Vue 3：latest / * / workspace:* 当 Vue 3', ['latest', '*', 'workspace:*'].every((v, i) => detectProject(mk(`vue-unknown-${i}`, { 'package.json': { dependencies: { vue: v } } })).label === 'Vue'))

  // monorepo 子项目
  const wsArray = detectProject(mk('apps-array', {
    'package.json': { private: true, workspaces: ['apps/*'] },
    'apps/admin/package.json': { name: 'admin-web', dependencies: { vue: '^2.6.0' }, devDependencies: { '@vue/cli-service': '5' } },
    'apps/shop/package.json': { name: 'shop-web', dependencies: { react: '18' }, devDependencies: { vite: '5' } },
    'apps/plain/package.json': { name: 'plain' },
    'apps/docs/README.md': 'x',
  }))
  check('monorepo apps：workspaces 数组，认出前端子项目并按 dir 排序', wsArray.mono && wsArray.framework === '' && JSON.stringify(wsArray.apps) === JSON.stringify([
    { dir: 'apps/admin', name: 'admin-web', framework: 'vue', label: 'Vue 2 + Vue CLI' },
    { dir: 'apps/shop', name: 'shop-web', framework: 'react', label: 'React + Vite' },
  ]), JSON.stringify(wsArray))
  const wsObj = detectProject(mk('apps-object', {
    'package.json': { private: true, workspaces: { packages: ['packages/**', 'tools/exact'] } },
    'packages/ui/package.json': { name: '@acme/ui', dependencies: { vue: '3' } },
    'tools/exact/package.json': { name: 'tool', devDependencies: { svelte: '5' } },
  }))
  check('monorepo apps：workspaces { packages }、** 按一层、精确目录也认', JSON.stringify(wsObj.apps.map((x) => [x.dir, x.name, x.framework, x.label])) === JSON.stringify([
    ['packages/ui', '@acme/ui', 'vue', 'Vue'],
    ['tools/exact', 'tool', 'svelte', 'Svelte'],
  ]), JSON.stringify(wsObj))
  const fallback = detectProject(mk('apps-fallback', {
    'package.json': { private: true },
    'lerna.json': {},
    'apps/web/package.json': { dependencies: { react: '18' } },
    'packages/lib/package.json': { name: 'ui-lib', dependencies: { vue: '3' } },
  }))
  check('monorepo apps：没有 workspaces / pnpm 配置时试 apps/* 和 packages/*', fallback.mono && fallback.apps.map((x) => x.dir).join() === 'apps/web,packages/lib', JSON.stringify(fallback))
  const pnpm = detectProject(mk('apps-pnpm', {
    'package.json': { private: true },
    'pnpm-workspace.yaml': "# 子项目\npackages:\n  - 'apps/*' # 应用\n  - \"packages/**\"\n  - tools/site\n  - '!apps/legacy'\n",
    'apps/admin/package.json': { name: 'admin', dependencies: { react: '18' } },
    'apps/legacy/package.json': { name: 'legacy', dependencies: { react: '18' } },
    'packages/ui/package.json': { name: 'ui', dependencies: { vue: '3' } },
    'tools/site/package.json': { name: 'site', dependencies: { svelte: '5' } },
  }))
  check('monorepo apps：pnpm-workspace.yaml 解析引号/注释、支持排除项', JSON.stringify(pnpm.apps.map((x) => x.dir)) === JSON.stringify(['apps/admin', 'packages/ui', 'tools/site']), JSON.stringify(pnpm))

  const outside = mk('outside-app', { 'package.json': { name: 'outside', dependencies: { react: '18' } } })
  const safeRoot = mk('apps-safe', {
    'package.json': { private: true, workspaces: ['apps/*', '!apps/skip', '../outside-app', '/tmp/outside-app', 'apps/../outside-app', 'apps/*/deep'] },
    'apps/ok/package.json': { name: 'ok', dependencies: { react: '18' } },
    'apps/skip/package.json': { name: 'skip', dependencies: { react: '18' } },
  })
  let linked = false
  if (process.platform !== 'win32') {
    try {
      fs.symlinkSync(outside, path.join(safeRoot, 'apps', 'link-out'))
      fs.symlinkSync(path.join(safeRoot, 'apps', 'ok'), path.join(safeRoot, 'apps', 'link-in'))
      linked = true
    } catch { /* 没权限建软链接：只测路径越界 */ }
  }
  const safe = detectProject(safeRoot)
  check('monorepo apps：排除项、.. / 绝对路径 / 嵌套通配都跳过；软链接不算', JSON.stringify(safe.apps) === JSON.stringify([{ dir: 'apps/ok', name: 'ok', framework: 'react', label: 'React' }]) && (!linked || !safe.apps.some((x) => x.dir.includes('link'))), JSON.stringify(safe.apps))

  const rootFw = detectProject(mk('apps-root-fw', {
    'package.json': { private: true, workspaces: ['apps/*'], dependencies: { react: '18' } },
    'apps/admin/package.json': { name: 'admin', dependencies: { vue: '3' } },
  }))
  check('monorepo apps：依赖提到根上、根自己没有页面：照样列出子项目', rootFw.framework === 'react' && rootFw.apps.length === 1 && rootFw.apps[0].dir === 'apps/admin', JSON.stringify(rootFw))
  const rootApp = detectProject(mk('apps-root-app', {
    'package.json': { private: true, workspaces: ['packages/*'], dependencies: { react: '18' } },
    'src/main.jsx': '', 'packages/ui/package.json': { name: 'ui', dependencies: { react: '18' } },
  }))
  check('monorepo apps：根自己就是个应用（有 src）时不列，直接改根', rootApp.framework === 'react' && rootApp.apps.length === 0, JSON.stringify(rootApp))

  const hoist = detectProject(mk('apps-hoisted', {
    'package.json': { private: true, workspaces: ['apps/*', 'packages/*'], dependencies: { vue: '^3.4.0', vite: '5' } },
    'apps/admin/package.json': { name: 'admin', scripts: { dev: 'vite' } }, 'apps/admin/index.html': '<div id=app>',
    'packages/ui/package.json': { name: 'ui' }, 'packages/ui/src/index.ts': '',
  }))
  check('monorepo apps：框架只写在根上的，按子项目自己有没有页面入口认；公共组件包不算', JSON.stringify(hoist.apps.map((x) => [x.dir, x.framework, x.label])) === '[["apps/admin","vue","Vue + Vite"]]', JSON.stringify(hoist))
  {
    const root = hoist.dir, admin = path.join(root, 'apps/admin'), one = projectFor(admin), ui = projectFor(path.join(root, 'packages/ui'))
    fs.mkdirSync(path.join(admin, 'src'), { recursive: true })
    const inside = projectFor(path.join(admin, 'src'))
    check('monorepo apps：挑了框架只写在根上的子项目：还认得是什么（不当成纯 HTML 打开），公共组件包照旧不算', one.framework === 'vue' && one.label === 'Vue + Vite' && one.name === 'admin' && one.site && path.basename(one.dir) === 'admin' && defaultFramework(one) === 'same' && inside.framework === 'vue' && path.basename(inside.dir) === 'admin' && !ui.framework, JSON.stringify([one, inside, ui]))
  }
  const mixed = mk('apps-api', { 'package.json': { private: true, workspaces: ['web/*'] }, 'web/admin/package.json': { name: 'admin', dependencies: { react: '18' } }, 'api/manage.py': '', 'site/index.php': '' })
  const api = projectFor(path.join(mixed, 'api'))
  check('选了仓库里单独一块后端：要改的就是它，不往上找到根', api.server === 'Django' && !api.framework && path.basename(api.dir) === 'api' && !api.apps.length, JSON.stringify(api))

  const many = { 'package.json': { private: true, workspaces: ['apps/*'] } }
  for (let i = 0; i < 15; i++) many[`apps/app-${String(i).padStart(2, '0')}/package.json`] = { name: `app-${i}`, dependencies: { react: '18' } }
  const capped = detectProject(mk('apps-many', many))
  check('monorepo apps：按 dir 排序最多 12 个', capped.apps.length === 12 && capped.apps[0].dir === 'apps/app-00' && capped.apps[11].dir === 'apps/app-11', JSON.stringify(capped.apps.map((x) => x.dir)))

  const scanCap = { 'package.json': { private: true, workspaces: ['apps/*'] } }
  for (let i = 0; i < 201; i++) scanCap[`apps/d${String(i).padStart(3, '0')}/package.json`] = { name: `d${i}` }
  scanCap['apps/d200/package.json'] = { name: 'late', dependencies: { react: '18' } }
  const capScan = detectProject(mk('apps-scan-cap', scanCap))
  check('monorepo apps：子目录扫描总数最多 200 个', capScan.apps.length === 0, JSON.stringify(capScan.apps))

  const none = detectProject(path.join(tmp, 'no-such-project-xyz'))
  check('detectProject：不存在的目录不抛错，apps 空、server 空', none.framework === '' && none.apps.length === 0 && none.server === '', JSON.stringify(none))

  // 后端渲染：命中只填 server，framework 仍是 ''
  const srv = (name, files) => detectProject(mk(`server-${name}`, files))
  const springTh = srv('spring-th', { 'pom.xml': '<project/>', 'src/main/resources/templates/home.html': '<h1>x</h1>' })
  check('后端：Spring Boot + Thymeleaf（pom + templates，无 .ftl）', springTh.framework === '' && springTh.server === 'Spring Boot + Thymeleaf' && springTh.apps.length === 0, JSON.stringify(springTh))
  const springFt = srv('spring-ft', { 'build.gradle.kts': '', 'src/main/resources/templates/mail/a.ftlh': '<p>' })
  const springFtl = srv('spring-ftl', { 'build.gradle': '', 'src/main/resources/templates/a/b.ftl': '<p>' })
  check('后端：Spring Boot + FreeMarker（gradle / kts，两层内 .ftl / .ftlh）', springFt.server === 'Spring Boot + FreeMarker' && springFtl.server === 'Spring Boot + FreeMarker', JSON.stringify([springFt.server, springFtl.server]))
  const springDeep = srv('spring-deep', { 'pom.xml': '', 'src/main/resources/templates/a/b/c.ftl': '' })
  check('后端：Spring 模板只看到两层，三层外 .ftl 不算 FreeMarker', springDeep.server === 'Spring Boot + Thymeleaf', JSON.stringify(springDeep))
  const jsp = srv('jsp', { 'pom.xml': '', 'src/main/webapp/WEB-INF/views/order.jsp': '<% %>' })
  check('后端：Java + JSP（webapp 三层内 .jsp）', jsp.server === 'Java + JSP', JSON.stringify(jsp))
  const jspDeep = srv('jsp-deep', { 'pom.xml': '', 'src/main/webapp/a/b/c/d.jsp': '' })
  check('后端：JSP 只看到三层以内', jspDeep.server === '', JSON.stringify(jspDeep))
  check('后端：Laravel（artisan + resources/views）', srv('laravel', { 'artisan': '#!/usr/bin/env php', 'resources/views/welcome.blade.php': '' }).server === 'Laravel')
  check('后端：Django（manage.py）', srv('django', { 'manage.py': '#!/usr/bin/env python' }).server === 'Django')
  check('后端：Ruby on Rails（config.ru / Gemfile + app/views）', srv('rails', { 'config.ru': '', 'app/views/home.html.erb': '' }).server === 'Ruby on Rails' && srv('rails-gem', { 'Gemfile': '', 'app/views/home.html.erb': '' }).server === 'Ruby on Rails')
  check('后端：Flask（app.py / wsgi.py + templates）', srv('flask', { 'app.py': '', 'templates/index.html': '' }).server === 'Flask' && srv('flask-wsgi', { 'wsgi.py': '', 'templates/index.html': '' }).server === 'Flask')
  check('后端：ASP.NET（*.csproj + Views 或 Pages）', srv('aspnet', { 'Web.csproj': '<Project/>', 'Views/Home/Index.cshtml': '' }).server === 'ASP.NET' && srv('aspnet-pages', { 'Web.csproj': '<Project/>', 'Pages/Index.cshtml': '' }).server === 'ASP.NET')
  const node = srv('node', { 'package.json': { dependencies: { express: '4' } }, 'views/index.ejs': '<%= title %>' })
  check('后端：Node.js 模板（express 等 + views，framework 仍为空）', node.framework === '' && node.server === 'Node.js 模板', JSON.stringify(node))
  const php = srv('php', { 'index.php': '<?php' })
  const phpPub = srv('php-pub', { 'composer.json': { require: {} }, 'public/index.php': '<?php' })
  check('后端：PHP（index.php / composer.json + public/*.php）', php.server === 'PHP' && phpPub.server === 'PHP', JSON.stringify([php.server, phpPub.server]))
  const siteOnly = srv('site-only', { 'index.html': '<h1>Hi</h1>', 'README.md': 'x' })
  check('后端：纯 HTML 站点（只有 index.html）不误认，新字段为空', siteOnly.site && siteOnly.framework === '' && siteOnly.server === '' && siteOnly.apps.length === 0, JSON.stringify(siteOnly))
  const appsVsServer = detectProject(mk('apps-be', {
    'package.json': { private: true, workspaces: ['apps/*'] },
    'manage.py': '',
    'apps/web/package.json': { dependencies: { react: '18' } },
  }))
  check('后端：有 monorepo 子项目时不再判后端', appsVsServer.apps.length === 1 && appsVsServer.server === '', JSON.stringify(appsVsServer))
  const fwVsServer = detectProject(mk('fw-be', { 'package.json': { dependencies: { vue: '3' } }, 'manage.py': '' }))
  check('后端：前端框架和后端都有时两样都认出来', fwVsServer.framework === 'vue' && fwVsServer.server === 'Django', JSON.stringify(fwVsServer))
  const laravelVue = detectProject(mk('fw-laravel', { 'package.json': { devDependencies: { vue: '3', vite: '5' } }, artisan: '', 'resources/views/app.blade.php': '' }))
  const phpVue = detectProject(mk('fw-php', { 'package.json': { dependencies: { vue: '3' } }, 'index.php': '' }))
  check('后端：Laravel + Vue 两样都说；光一个 index.php 不算', laravelVue.label === 'Vue + Vite' && laravelVue.server === 'Laravel' && phpVue.server === '', JSON.stringify([laravelVue, phpVue]))
  const fl = detectProject(path.join(tmp, 'flutter-app'))
  check('新字段：Flutter 等提前返回的识别结果也有 apps / server', Array.isArray(fl.apps) && fl.apps.length === 0 && fl.server === '', JSON.stringify([fl.apps, fl.server]))
}

fs.rmSync(tmp, { recursive: true, force: true })
console.log(`\n${pass} 通过，${fail} 失败`)
process.exit(fail ? 1 : 0)
