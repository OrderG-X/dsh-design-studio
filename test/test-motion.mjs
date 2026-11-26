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
import { MOTION_DIR, MOTION_CATS, listMotion, motionFile, lintMotion } from '../lib/motion.js'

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
