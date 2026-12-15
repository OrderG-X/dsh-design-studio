/**
 * 首页组件库（2.0）：
 *   node test/test-motion.mjs
 *
 * assets/motion 每个组件都照《组件库写法规矩》写（meta、前缀、不联网、减少动效、大小、来源白名单）；
 * 模板/退役/旧文件没混进来；改写开源的都在 THIRD_PARTY_NOTICES.md 里写了出处和许可；
 * 清单排序（四个样板在前）、只认清单里的 id
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { MOTION_DIR, MOTION_CATS, listMotion, motionFile, lintMotion, searchMotion, extractMotionSnippet } from '../lib/motion.js'

let pass = 0
let fail = 0
function check(name, ok, extra = '') {
  if (ok) { pass++; console.log(`✓ ${name}`) } else { fail++; console.log(`✗ ${name} ${extra}`) }
}
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')

const files = fs.readdirSync(MOTION_DIR)
check('没混进模板、退役、旧文件', !files.some((f) => f.startsWith('_') || f === 'preview.html' || f === 'index.json'), files.filter((f) => !/^[a-z][a-z0-9-]+\.html$/.test(f)).join(' '))
check('只有组件 HTML', files.every((f) => /^[a-z][a-z0-9-]+\.html$/.test(f)))

const list = listMotion()
check('清单数量和文件一致', list.length === files.length, `${list.length} vs ${files.length}`)
check('至少 30 个组件', list.length >= 30, String(list.length))
check('四个样板排最前', list.slice(0, 4).map((c) => c.id).join() === 'like-jelly,dock-magnify,dial-knob,token-stream')
check('每个分类都有组件', MOTION_CATS.every((k) => list.some((c) => c.cat === k)), MOTION_CATS.filter((k) => !list.some((c) => c.cat === k)).join())
check('id 不重名', new Set(list.map((c) => c.id)).size === list.length)
check('中文名不重名', new Set(list.map((c) => c.zh)).size === list.length)

let lintBad = 0
for (const c of list) {
  const bad = lintMotion(fs.readFileSync(path.join(MOTION_DIR, c.id + '.html'), 'utf8'), c.id)
  if (bad.length) { lintBad++; check(`${c.id} 写法`, false, bad.join('；')) }
}
check(`全部 ${list.length} 个组件写法过关`, lintBad === 0)
check('Windows 换行不影响大小判断', lintMotion(fs.readFileSync(path.join(MOTION_DIR, 'like-jelly.html'), 'utf8').replace(/\n/g, '\r\n'), 'like-jelly').length === 0)

// 机械检查真能拦住
const jelly = fs.readFileSync(path.join(MOTION_DIR, 'like-jelly.html'), 'utf8')
check('拦：联网', lintMotion(jelly.replace('</style>', '@import url(https://x.test/a.css);</style>'), 'like-jelly').some((s) => s.includes('联网')))
check('拦：用存储', lintMotion(jelly.replace('<script data-stage>', '<script data-stage>localStorage;'), 'like-jelly').some((s) => s.includes('存储')))
check('拦：选择器没前缀', lintMotion(jelly.replace('<style data-comp>', '<style data-comp>\n.other{color:red}'), 'like-jelly').some((s) => s.includes('选择器')))
check('拦：来源不在白名单', lintMotion(jelly.replace('"source":null', '"source":{"name":"X","url":"https://github.com/someone/else/blob/main/a.css","license":"MIT","author":"x"}').replace('"source": null', '"source": {"name":"X","url":"https://github.com/someone/else/blob/main/a.css","license":"MIT","author":"x"}'), 'like-jelly').some((s) => s.includes('白名单')))

// 出处
const notices = fs.readFileSync(path.join(ROOT, 'THIRD_PARTY_NOTICES.md'), 'utf8')
const srcs = list.filter((c) => c.source)
check('有改写开源的组件', srcs.length >= 3, String(srcs.length))
for (const c of srcs) {
  const repo = c.source.url.split('/').slice(3, 5).join('/')
  check(`${c.id} 的出处写进 THIRD_PARTY_NOTICES（${repo}）`, notices.includes(repo) && notices.includes('MIT'))
}
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'))
check('npm 包带上组件和出处', pkg.files.includes('assets/motion') && pkg.files.includes('THIRD_PARTY_NOTICES.md'))

// 取文件只认清单
check('取得到清单里的组件', (motionFile('like-jelly') || '').includes('data-comp="like-jelly"'))
check('不认没有的', motionFile('no-such-comp') === null)
check('不认路径穿越', motionFile('../package') === null && motionFile('..%2fpackage') === null)
check('不认模板', motionFile('_template') === null)

// 检索与源码提取（find_components）：168 个组件全量校验，舞台壳必须剥干净
{
  let htmlBad = []; let cssBad = []; let jsBad = []; let metaBad = []; let leakBad = []
  for (const c of list) {
    const r = extractMotionSnippet(c.id)
    if (!r || !r.meta) { metaBad.push(c.id); continue }
    if (!r.html.startsWith('<') || !r.html.includes(`data-comp="${c.id}"`) || r.html.includes('stage-fit')) htmlBad.push(c.id)
    if (!r.css || !r.css.includes(`.c-${c.id}`) || r.css.includes('stage-fit')) cssBad.push(c.id)
    if (c.needs === 'js' && !r.js) jsBad.push(c.id + '(空)')
    if (c.needs === 'css' && r.js !== '') jsBad.push(c.id + '(不该有JS)')
    if (/<style data-stage>|<script data-stage>|class="stage-fit"/.test(r.html) || /\bdata-stage\b/.test(r.js)) leakBad.push(c.id)
    if (r.meta.id !== c.id || r.meta.zh !== c.zh || r.meta.en !== c.en) metaBad.push(c.id + '(meta)')
  }
  check(`全部 ${list.length} 个组件都能提取出非空 html（以 < 开头且含 data-comp）`, metaBad.length === 0 && htmlBad.length === 0, [...metaBad, ...htmlBad].slice(0, 5).join())
  check(`全部 ${list.length} 个组件都能提取出非空 css（含 .c-id）`, cssBad.length === 0, cssBad.slice(0, 5).join())
  check('needs 与 js 提取一致（js 非空 / css 为空）', jsBad.length === 0, jsBad.slice(0, 5).join())
  check('提取结果不含演示舞台壳（data-stage / stage-fit）', leakBad.length === 0 && !extractMotionSnippet('dial-knob').html.includes('<div class="stage-fit">'), leakBad.slice(0, 5).join())
  check('提取出的组件根 HTML 完整闭合（嵌套 div 不截错）', (() => {
    const h = extractMotionSnippet('dial-knob').html
    return h.startsWith('<div class="c-dial-knob"') && h.endsWith('</div>') && (h.match(/<div\b/g) || []).length === (h.match(/<\/div>/g) || []).length
  })())
  const dj = extractMotionSnippet('dial-knob')
  check('js 提取只含组件脚本（不含演示舞台 DEMO）', dj.js.includes("querySelectorAll('.c-dial-knob')") && !dj.js.includes('DEMO') && dj.css.includes('.c-dial-knob'))
  check('纯 CSS 组件 js 为空字符串且不出 script 块', (() => { const r = extractMotionSnippet('like-jelly'); return r.js === '' && r.css.includes('.c-like-jelly') && r.html.includes('data-comp="like-jelly"') })())
  check('不存在的 id 提取返回 null', extractMotionSnippet('no-such-comp') === null && extractMotionSnippet('../package') === null && extractMotionSnippet('_template') === null)

  // searchMotion：筛选、打分、别名、数量夹取
  check('searchMotion：无 query 按原顺序返回', searchMotion().map((c) => c.id).join() === list.slice(0, 10).map((c) => c.id).join())
  check('searchMotion：category 筛选', (() => { const r = searchMotion({ category: 'chart', count: 20 }); return r.length > 0 && r.length <= 20 && r.every((c) => c.cat === 'chart') })())
  check('searchMotion：未知 category 返回空', searchMotion({ category: 'nope' }).length === 0)
  check('searchMotion：needs=css/js 筛选', (() => { const css = searchMotion({ needs: 'css', count: 20 }); const js = searchMotion({ needs: 'js', count: 20 }); return css.length > 0 && css.every((c) => c.needs === 'css') && js.length > 0 && js.every((c) => c.needs === 'js') })())
  check('searchMotion：中文别名（旋钮→slider）', searchMotion({ query: '旋钮', count: 20 }).some((c) => c.id === 'dial-knob') && searchMotion({ query: '旋钮', count: 20 }).every((c) => c.cat === 'slider' || /旋钮/.test(c.zh) || /旋钮/.test(c.desc)))
  check('searchMotion：中文别名（底部抽屉→gesture）', searchMotion({ query: '底部抽屉', count: 20 }).some((c) => c.cat === 'gesture'))
  check('searchMotion：精确 id 排第一', searchMotion({ query: 'like-jelly' })[0]?.id === 'like-jelly')
  check('searchMotion：英文关键词命中', searchMotion({ query: 'swipe' }).length > 0 && searchMotion({ query: 'chart' }).some((c) => c.cat === 'chart'))
  check('searchMotion：无命中返回空', searchMotion({ query: 'zzzz-nothing-here' }).length === 0)
  check('searchMotion：count 夹在 1..20', searchMotion({ count: 999 }).length === 20 && searchMotion({ count: 0 }).length === 1 && searchMotion({ count: -5 }).length === 1)
  check('searchMotion：英文/中文关键词可叠加筛选', searchMotion({ query: '按钮', needs: 'css', count: 20 }).every((c) => c.needs === 'css'))

  // find_components 工具
  const { findComponentsTool } = await import('../lib/tools/assets.js')
  check('find_components：工具名与参数齐全', findComponentsTool.name === 'find_components' && ['query', 'category', 'needs', 'id', 'count'].every((k) => k in findComponentsTool.parameters.properties) && findComponentsTool.output === (await import('../lib/tools/assets.js')).photoTool.output)
  const listed = await findComponentsTool.execute({ query: '旋钮', count: 5 })
  check('find_components：搜索返回列表与提示', /dial-knob（.*slider.*）— /.test(listed.text) && listed.text.includes('传入 id 再次调用 find_components'))
  const full = await findComponentsTool.execute({ id: 'dial-knob' })
  check('find_components：按 id 返回精简源码与配方与接入要点', full.text.includes('咔哒旋钮') && full.text.includes('配方：') && full.text.includes('```html') && full.text.includes('```css') && full.text.includes('```js') && full.text.includes('tokens.css') && full.text.includes('components/<名>.html') && full.text.includes('导出分享 zip 会清理脚本') && !full.text.includes('data-stage') && !full.text.includes('stage-fit'))
  const cssOnly = await findComponentsTool.execute({ id: 'like-jelly' })
  check('find_components：纯 CSS 组件不带 JS 代码块', cssOnly.text.includes('纯CSS') && cssOnly.text.includes('```css') && !cssOnly.text.includes('```js'))
  const miss = await findComponentsTool.execute({ id: 'no-such-comp' })
  check('find_components：未知 id 给友好提示与分类', miss.text.includes('没有找到') && MOTION_CATS.every((k) => miss.text.includes(k)))
  const none = await findComponentsTool.execute({ query: 'zzzz-nothing-here' })
  check('find_components：搜索未命中给全部分类列表', none.text.includes('没有找到') && MOTION_CATS.every((k) => none.text.includes(k)))
  const byCat = await findComponentsTool.execute({ category: 'gesture', count: 3 })
  check('find_components：分类搜索可用', byCat.text.split('\n').filter((l) => l.includes('（')).length === 3)
  check('find_components 边界：调频旋钮排第一、卡片叠命中 card-stack-swipe、纯符号返回空、count=null 用默认 10、data-table 自动保留 [hidden]、超长未知 id 截断回显',
    searchMotion({ query: '调频旋钮' })[0]?.id === 'dial-knob' &&
    searchMotion({ query: '卡片叠' })[0]?.id === 'card-stack-swipe' &&
    searchMotion({ query: '-' }).length === 0 &&
    searchMotion({ count: null }).length === 10 &&
    extractMotionSnippet('data-table').css.includes('[hidden]{display:none!important}') &&
    extractMotionSnippet('direction-tabs').css.includes('[hidden]{display:none!important}') &&
    (await findComponentsTool.execute({ id: 'x'.repeat(100) })).text.includes('…') &&
    full.text.includes('开源出处注释') &&
    full.text.includes('邮件（email）不使用组件库'))
}

// 风格墙（首页）：20 套风格都有样板，每张样板图都在、没有多余的，风格 id 都是插件认得的风格卡
{
  const sc = JSON.parse(fs.readFileSync(path.join(ROOT, 'lib', 'showcase.json'), 'utf8'))
  const client = fs.readFileSync(path.join(ROOT, 'lib', 'client.js'), 'utf8')
  const ids = [...client.matchAll(/^ {6}\{ id: '([a-z]+)', zh: '[^']+', en: '[^']+', dzh:/gm)].map((m) => m[1])
  const want = sc.flatMap((st) => st.samples.flatMap((m) => m.screens.map((x, i) => `${m.tpl.replace(/^orderg-x__/, '')}-${i + 1}.webp`)))
  const have = fs.readdirSync(path.join(ROOT, 'assets', 'showcase'))
  check('风格墙：20 套风格，都是插件的风格卡', sc.length === 20 && ids.length === 20 && sc.every((st) => ids.includes(st.id)), sc.map((x) => x.id).filter((x) => !ids.includes(x)).join())
  check('风格墙：每份样板有中英标题、行业、屏名', sc.every((st) => ['min', 'mat', 'trend', 'biz', 'east'].includes(st.vibe) && st.samples.length && st.samples.every((m) => m.title.zh && m.title.en && m.biz.zh && m.biz.en && m.total >= m.screens.length && m.screens.every((x) => x.zh && x.en))))
  check('风格墙：样板图一张不少、没有多余的', want.every((f) => have.includes(f)) && have.length === want.length, `少 ${want.filter((f) => !have.includes(f)).join()} 多 ${have.filter((f) => !want.includes(f)).join()}`)
  const kb = have.reduce((n, f) => n + fs.statSync(path.join(ROOT, 'assets', 'showcase', f)).size, 0) / 1024
  check('风格墙：样板图一共不超过 2.5MB（随插件发）', kb < 2560, kb.toFixed(0) + 'KB')
}

console.log(`\n${pass} 通过，${fail} 失败`)
if (fail) process.exit(1)
