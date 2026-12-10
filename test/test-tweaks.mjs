/**
 * 专属调节滑块（tweaks.js + 预览页面里的 picker）：
 *   node test/test-tweaks.mjs
 *
 * 读 tweaks.json（滑块 / 取色 / 几选一、写错了怎么说）；值规整；写回文件（tokens.css 的默认值、每屏 <html> 上的属性、tweaks.json 的 value）；
 * 体检（滑块有没有真接上）；写回走版本（core.js 的 editDir：改前改后各存一版、模型干活时不改）；
 * 本机装着 Chrome / Edge 时再真开一回：页面收到 tweak 后 CSS 变量和属性真变了，撤掉还原
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { parseTweaks, normValue, cssValue, shownValue, readTweaks, setVarDecl, setHtmlAttr, applyTweaks, syncFonts, lintTweaks, MAX_TWEAKS, hardColors } from '../lib/tweaks.js'
import { createTracker, parseTarget } from '../lib/core.js'
import { createHistory } from '../lib/history.js'
import { createHub } from '../lib/serve.js'
import { findBrowser, createBrowser } from '../lib/browser.js'
import { prepare } from '../lib/look.js'

let pass = 0
let fail = 0
function check(name, ok, extra = '') {
  if (ok) { pass++; console.log(`✓ ${name}`) } else { fail++; console.log(`✗ ${name} ${extra}`) }
}
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-tweaks-')))

const SAMPLE = {
  tweaks: [
    { id: 'density', label: '留白', var: '--density', min: 0.8, max: 1.4, step: 0.05, value: 1 },
    { id: 'radius', label: '圆角', var: '--radius-md', min: 0, max: 28, unit: 'px', value: 12, note: '卡片和按钮' },
    { id: 'brand', label: '主色', var: '--color-primary', type: 'color', value: 'rgb(194, 106, 50)' },
    { id: 'layout', label: '商品排法', attr: 'data-layout', options: [{ label: '两列', value: 'grid' }, { label: '大图', value: 'list' }], value: 'grid' },
  ],
}

// ── 读 ──
{
  const r = parseTweaks(JSON.stringify(SAMPLE))
  const [d, rad, br, lay] = r.list
  check('读：四个都认出来，没有错', r.list.length === 4 && !r.errors.length, JSON.stringify(r.errors))
  check('读：滑块带范围、步长、单位', d.kind === 'range' && d.min === 0.8 && d.step === 0.05 && rad.unit === 'px' && rad.note === '卡片和按钮')
  check('读：取色的值规整成 #rrggbb', br.kind === 'color' && br.value === '#c26a32', br.value)
  check('读：几选一（属性）', lay.kind === 'choice' && lay.attr === 'data-layout' && lay.options.length === 2 && lay.value === 'grid')
  check('读：也可以直接是数组；选项可以写成对象', parseTweaks(JSON.stringify([{ label: '排法', var: '--cols', options: { 两列: '2', 三列: '3' }, value: '3' }])).list[0].value === '3')
}
{
  const r = parseTweaks(JSON.stringify({ tweaks: [{ label: '坏的' }, { label: '没范围', var: '--x' }, { label: '属性没选项', attr: 'data-x' }, { label: '坏属性', attr: 'onclick', options: ['a', 'b'] }] }))
  check('读：写错的每个都说清楚', r.list.length === 0 && r.errors.length === 4 && /var/.test(r.errors[0]) && /min、max/.test(r.errors[1]) && /options/.test(r.errors[2]), JSON.stringify(r.errors))
  check('读：不是 JSON / 没有 tweaks 数组', /不是合法的 JSON/.test(parseTweaks('{').errors[0]) && /"tweaks"/.test(parseTweaks('{}').errors[0]))
  const many = parseTweaks(JSON.stringify(Array.from({ length: 12 }, (_, i) => ({ var: `--v${i}`, min: 0, max: 1 }))))
  check(`读：最多 ${MAX_TWEAKS} 个，多的只说一次`, many.list.length === MAX_TWEAKS && many.errors.length === 1, JSON.stringify(many.errors))
  check('读：选项值里不许有 < > " ; { }', parseTweaks(JSON.stringify([{ var: '--x', options: ['a', 'b;}'] }])).list.length === 0)
  check('读：id 重复的自动改名', parseTweaks(JSON.stringify([{ id: 'a', var: '--a', min: 0, max: 1 }, { id: 'a', var: '--b', min: 0, max: 1 }])).list.map((k) => k.id).join() === 'a,a-2')
}
{
  const [d, rad, br, lay] = parseTweaks(JSON.stringify(SAMPLE)).list
  check('值：越界的夹住、按步长取整', normValue(d, 9) === 1.4 && normValue(d, 1.12) === 1.1 && normValue(rad, '13.4') === 13)
  {
    const [odd, inf, opt] = parseTweaks(JSON.stringify([{ id: 'a', var: '--a', min: 1, max: 6, step: 4, value: 6 }, { id: 'b', var: '--b', min: 0, max: 1, step: 'Infinity' }, { id: 'c', var: '--c', options: ['a/*', 'b', '$&x', 'c!important', 'd e'] }])).list
    check('值：从 min 起按步长取整，不跑出范围', normValue(odd, 0) === 1 && normValue(odd, 100) === 5 && odd.value === 5, JSON.stringify(odd))
    check('值：步长不是有限正数就按 100 格', inf.step === 0.01)
    check('选项：注释、$、! 这些会写坏样式的不收', JSON.stringify(opt.options.map((o) => o.value)) === '["b","d e"]', JSON.stringify(opt.options))
    const [paren] = parseTweaks(JSON.stringify([{ var: '--p', options: ['1', '(', '[', 'calc(', 'a)', 'calc(1px + 2px)', 'url(a.png)'] }])).list
    check('选项：括号不成对的不收（会把后面的样式吞掉）', JSON.stringify(paren.options.map((o) => o.value)) === '["1","calc(1px + 2px)","url(a.png)"]', JSON.stringify(paren.options))
    const bad = (o) => parseTweaks(JSON.stringify([{ var: '--z', ...o }]))
    check('滑块：太小、太大、小数太多的范围不收（写回分不出来）', [{ min: 1e-7, max: 6e-7 }, { min: -1e308, max: 1e308 }, { min: 0, max: 1e-323 }, { min: 1.0000004, max: 1.0000005, step: 1e-7 }].every((o) => bad(o).list.length === 0 && bad(o).errors.length === 1))
    check('滑块：步长小数太多就按 100 格', bad({ min: 0, max: 1, step: 1e-7 }).list[0].step === 0.01)
  }
  check('值：颜色规整，认不出给 null', normValue(br, 'red') === '#ff0000' && normValue(br, 'nope') === null)
  check('值：不在选项里给 null', normValue(lay, 'list') === 'list' && normValue(lay, 'x') === null)
  check('值：写进 CSS 带单位；给人看的选项显示名字', cssValue(rad, 16) === '16px' && shownValue(lay, 'list') === '大图')
}

// ── 写回的几个小函数 ──
{
  const css = '/* --density: 9 */\n:root {\n  --density: 1;\n  --radius-md: 12px;\n}\n@media (prefers-color-scheme: dark) {\n  :root { --density: 1; }\n}\n.card { --density: 2; }\n'
  const out = setVarDecl(css, '--density', '1.2')
  check('写变量：改顶层 :root 那条，注释、@media 里的、别的选择器上的不动', out.includes(':root {\n  --density: 1.2;') && out.includes('/* --density: 9 */') && out.includes(':root { --density: 1; }') && out.includes('.card { --density: 2; }'), out)
  check('写变量：没有 :root 上的声明给 null', setVarDecl('.a { --x: 1 }', '--x', '2') === null)
  check('写变量：html 选择器也算', setVarDecl('html { --x: 1 }', '--x', '2') === 'html { --x: 2 }')
  // 实测：模型在 tokens.css 末尾又补了一段 :root 重写同一个变量，只改第一处等于没改
  const twice = ':root { --r: 16px; }\n/* 补充 */\n:root { --r: 16px; --d: 1; }\n'
  check('写变量：同一个变量顶层写了两遍，两处都改', setVarDecl(twice, '--r', '4px') === ':root { --r: 4px; }\n/* 补充 */\n:root { --r: 4px; --d: 1; }\n', setVarDecl(twice, '--r', '4px'))
  // 审查（Astra 0.6）报的几种写法
  check('写变量：字符串里的 /* */ 不当注释', setVarDecl(':root{--label:"/*";--r:1px;--label2:"*/";}', '--r', '9px') === ':root{--label:"/*";--r:9px;--label2:"*/";}')
  check('写变量：别的变量值里的「--r:」不算', setVarDecl(':root{--label: --r:1px; --r:2px;}', '--r', '9px') === ':root{--label: --r:1px; --r:9px;}')
  check('写变量：前面隔着注释的也认', setVarDecl(':root{ /* c */ --r: 1px }', '--r', '9px') === ':root{ /* c */ --r: 9px }')
  check('写属性：别的属性引号里的同名字不算', setHtmlAttr('<html data-note="example data-layout=grid" data-layout="grid"><body>', 'data-layout', 'list') === '<html data-note="example data-layout=grid" data-layout="list"><body>')
  check('写属性：大写、没引号、自闭合', setHtmlAttr('<HTML LANG=zh DATA-X=1>', 'data-x', '2') === '<HTML LANG=zh data-x="2">' && setHtmlAttr('<html/>', 'data-x', '1') === '<html data-x="1"/>')
  check('写变量：--r 不碰 --other--r', setVarDecl(':root { --other--r: 1px; --r: 2px; }', '--r', '9px') === ':root { --other--r: 1px; --r: 9px; }')
  check('写变量：字符串里的假声明不碰、引号不丢', setVarDecl(':root { --q: "--r: 1;"; --r: 2px; }', '--r', '9px') === ':root { --q: "--r: 1;"; --r: 9px; }')
  check('写变量：!IMPORTANT（大写）留着', setVarDecl(':root { --r: 2px !IMPORTANT; }', '--r', '9px') === ':root { --r: 9px !IMPORTANT; }')
  check('写变量：值里 url(data:…;…) 整段换掉', setVarDecl(':root { --bg: url(data:image/png;base64,AAA); }', '--bg', 'none') === ':root { --bg: none; }')
  check('写属性：注释、脚本里的 <html> 不算', setHtmlAttr('<!-- <html> --><!doctype html><html lang="zh">', 'data-x', 'a') === '<!-- <html> --><!doctype html><html lang="zh" data-x="a">')
  check('写属性：值里的 $& 不当替换写法', setHtmlAttr('<html data-x="1">', 'data-x', 'a$&b') === '<html data-x="a$&amp;b">')
  const onlyDark = '@media (prefers-color-scheme: dark) { :root { --x: 1; } }\n@media print { :root { --x: 3; } }'
  check('写变量：只有 @media 里有时默认不改，nested 才改第一处', setVarDecl(onlyDark, '--x', '2') === null && setVarDecl(onlyDark, '--x', '2', true) === '@media (prefers-color-scheme: dark) { :root { --x: 2; } }\n@media print { :root { --x: 3; } }')
}
check('写属性：没有就加在 <html> 上', setHtmlAttr('<!doctype html><html lang="zh"><body>', 'data-layout', 'list') === '<!doctype html><html lang="zh" data-layout="list"><body>')
check('写属性：有就改', setHtmlAttr('<html data-layout="grid" lang="zh">', 'data-layout', 'list') === '<html data-layout="list" lang="zh">')
check('写属性：前缀一样的别的属性不碰', setHtmlAttr('<html data-layout-x="1">', 'data-layout', 'list') === '<html data-layout-x="1" data-layout="list">', setHtmlAttr('<html data-layout-x="1">', 'data-layout', 'list'))
check('写属性：没有 <html> 给 null', setHtmlAttr('<div>', 'data-x', 'a') === null)

// ── 设计目录：写回、体检 ──
const dir = path.join(tmp, 'shop')
fs.mkdirSync(dir)
const TOKENS = ':root {\n  --density: 1;\n  --radius-md: 12px;\n  --color-primary: #c26a32;\n}\n'
const PAGE = (title) => `<!doctype html><html lang="zh"><head><meta charset="utf-8"><title>${title}</title><link rel="stylesheet" href="tokens.css"><link rel="stylesheet" href="app.css"></head><body><div class="cards"><div class="card">${title}</div><div class="card">B</div></div></body></html>`
const APP = '.card { padding: calc(16px * var(--density)); border-radius: var(--radius-md); background: var(--color-primary) }\n.cards { display: grid; grid-template-columns: 1fr 1fr; gap: 8px }\n[data-layout="list"] .cards { grid-template-columns: 1fr }\n'
fs.writeFileSync(path.join(dir, 'tokens.css'), TOKENS)
fs.writeFileSync(path.join(dir, 'app.css'), APP)
fs.writeFileSync(path.join(dir, 'home.html'), PAGE('首页'))
fs.writeFileSync(path.join(dir, 'list.html'), PAGE('列表'))
check('读文件：没有 tweaks.json 给 null', readTweaks(dir) === null)
fs.writeFileSync(path.join(dir, 'tweaks.json'), JSON.stringify(SAMPLE, null, 2))
check('读文件：有就读出来，同一个文件再读用缓存', readTweaks(dir).list.length === 4 && readTweaks(dir) === readTweaks(dir))
check('体检：都接上了就没话说', lintTweaks(dir).length === 0, JSON.stringify(lintTweaks(dir)))
{
  const r = applyTweaks(dir, { density: 1.2, radius: 20, brand: '#336699', layout: 'list', nope: 1 })
  const tok = fs.readFileSync(path.join(dir, 'tokens.css'), 'utf8')
  const tw = JSON.parse(fs.readFileSync(path.join(dir, 'tweaks.json'), 'utf8'))
  check('写回：四项都改了，说出从什么到什么', r.ok && r.changed.length === 4 && r.changed.find((c) => c.id === 'layout').to === '大图' && r.changed.find((c) => c.id === 'radius').from === '12px', JSON.stringify(r.changed))
  check('写回：变量的默认值写进 tokens.css', tok.includes('--density: 1.2;') && tok.includes('--radius-md: 20px;') && tok.includes('--color-primary: #336699;'), tok)
  check('写回：属性写到每屏的 <html> 上', ['home.html', 'list.html'].every((f) => /<html lang="zh" data-layout="list">/.test(fs.readFileSync(path.join(dir, f), 'utf8'))))
  check('写回：tweaks.json 的 value 跟着改', tw.tweaks[0].value === 1.2 && tw.tweaks[1].value === 20 && tw.tweaks[2].value === '#336699' && tw.tweaks[3].value === 'list')
  check('写回：改了哪些文件', ['tokens.css', 'home.html', 'list.html', 'tweaks.json'].every((f) => r.files.includes(f)) && !r.files.includes('app.css'), r.files.join())
  check('写回：和现在一样的值不算改动', applyTweaks(dir, { density: 1.2 }).changed.length === 0)
}
{
  fs.writeFileSync(path.join(dir, 'tweaks.json'), JSON.stringify({ tweaks: [...SAMPLE.tweaks, { id: 'gap', label: '间距', var: '--gap', min: 0, max: 40, unit: 'px', value: 8 }] }))
  const r = applyTweaks(dir, { gap: 16 })
  check('写回：样式里找不到默认值的记下来，不写', r.missed.length === 1 && r.missed[0].label === '间距' && !r.changed.length)
  const lint = lintTweaks(dir)
  check('体检：没被用到的变量说出来', lint.some((x) => /间距/.test(x) && /var\(--gap\)/.test(x)), JSON.stringify(lint))
  fs.writeFileSync(path.join(dir, 'tweaks.json'), JSON.stringify({ tweaks: [{ id: 'cols', label: '列数', attr: 'data-cols', options: ['2', '3'], value: '2' }, { id: 'tone', label: '色调', attr: 'data-layout', options: ['list', 'masonry'], value: 'list' }] }))
  const lint2 = lintTweaks(dir)
  check('体检：没有样式按属性区分 / 别的选项没有规则', lint2.some((x) => /列数/.test(x) && /data-cols/.test(x)) && lint2.some((x) => /色调/.test(x) && /masonry/.test(x)), JSON.stringify(lint2))
  fs.writeFileSync(path.join(dir, 'tweaks.json'), '{ broken')
  check('体检：tweaks.json 写坏了也说', /不是合法的 JSON/.test(lintTweaks(dir)[0]))
  fs.writeFileSync(path.join(dir, 'tweaks.json'), JSON.stringify(SAMPLE, null, 2))
}
{
  // 同一个变量在 tokens.css 和 app.css 顶层都写了：两处都改；只在深色 @media 里有的退到那一处
  const d2 = path.join(tmp, 'twice')
  fs.mkdirSync(d2)
  fs.writeFileSync(path.join(d2, 'tokens.css'), ':root { --radius-md: 16px; --density: 1; }\n')
  fs.writeFileSync(path.join(d2, 'app.css'), ':root { --radius-md: 16px; }\n@media (prefers-color-scheme: dark) { :root { --color-primary: #c26a32; } }\n.card { border-radius: var(--radius-md); padding: calc(8px * var(--density)); background: var(--color-primary) }\n')
  fs.writeFileSync(path.join(d2, 'home.html'), PAGE('首页'))
  fs.writeFileSync(path.join(d2, 'tweaks.json'), JSON.stringify({ tweaks: SAMPLE.tweaks.slice(0, 3) }))
  const r = applyTweaks(d2, { radius: 4, brand: '#336699' })
  const tok = fs.readFileSync(path.join(d2, 'tokens.css'), 'utf8')
  const app = fs.readFileSync(path.join(d2, 'app.css'), 'utf8')
  check('写回：两份样式顶层都有的变量，两处都改', r.ok && tok.includes('--radius-md: 4px;') && app.includes(':root { --radius-md: 4px; }'), tok + app)
  check('写回：只在 @media 里有的变量退到那一处', app.includes(':root { --color-primary: #336699; }') && !r.missed.length, JSON.stringify(r))
}
{
  // 外观面板里直接改设计变量（没有 tweaks.json 也行）：只改样式里的默认值，名字 / 值不老实的不认
  const d4 = path.join(tmp, 'look')
  fs.mkdirSync(d4)
  fs.writeFileSync(path.join(d4, 'tokens.css'), ':root { --bg: #fff; --primary: #c26a32; }\n')
  fs.writeFileSync(path.join(d4, 'home.html'), '<!doctype html><html><head><style>:root { --line: #eee; }</style></head><body></body></html>')
  const r = applyTweaks(d4, {}, { '--primary': '#336699', '--line': '#dddddd', '--nope': '#000', '--bad name': 'x', '--bg': 'red; } body { display:none' })
  const tok = fs.readFileSync(path.join(d4, 'tokens.css'), 'utf8')
  check('外观直接改：变量写进 tokens.css、页面 <style> 里的 :root', r.ok && tok.includes('--primary: #336699;') && fs.readFileSync(path.join(d4, 'home.html'), 'utf8').includes('--line: #dddddd;'), JSON.stringify(r))
  check('外观直接改：找不到的记下来；名字、值不老实的不写', r.missed.length === 1 && r.missed[0].id === '--nope' && tok.includes('--bg: #fff;') && !fs.existsSync(path.join(d4, 'tweaks.json')), JSON.stringify(r))
  check('外观直接改：什么都没给就是没东西可写', applyTweaks(d4, {}, {}).ok === false)
}
{
  // 外观面板改了一个有颜色滑块管着的变量：tweaks.json 里那个滑块的值跟着改（滑块不再显示旧颜色）
  const d5 = path.join(tmp, 'look-tw')
  fs.mkdirSync(d5)
  fs.writeFileSync(path.join(d5, 'tokens.css'), ':root { --color-primary: #c26a32; --radius-md: 16px; }\n')
  fs.writeFileSync(path.join(d5, 'home.html'), PAGE('首页'))
  fs.writeFileSync(path.join(d5, 'tweaks.json'), JSON.stringify({ tweaks: SAMPLE.tweaks.slice(0, 3) }))
  const r = applyTweaks(d5, {}, { '--color-primary': '#112233' })
  const saved = JSON.parse(fs.readFileSync(path.join(d5, 'tweaks.json'), 'utf8')).tweaks
  const bk = saved.find((x) => x.var === '--color-primary')
  check('外观改颜色：滑块管着同一个变量 → tweaks.json 里的值跟着改', r.ok && !!bk && String(bk.value).toLowerCase() === '#112233' && fs.readFileSync(path.join(d5, 'tokens.css'), 'utf8').includes('--color-primary: #112233;'), JSON.stringify({ r, bk }))
  // 同一次保存：滑块改成一种颜色、配色又把同一个变量设回原色 → 两边都以配色为准
  fs.writeFileSync(path.join(d5, 'tokens.css'), ':root { --color-primary: #c26a32; --radius-md: 16px; }\n')
  fs.writeFileSync(path.join(d5, 'tweaks.json'), JSON.stringify({ tweaks: SAMPLE.tweaks.slice(0, 3) }))
  const r2 = applyTweaks(d5, { brand: '#abcdef' }, { '--color-primary': '#c26a32' })
  const bk2 = JSON.parse(fs.readFileSync(path.join(d5, 'tweaks.json'), 'utf8')).tweaks.find((x) => x.var === '--color-primary')
  check('同一次保存滑块和配色都动了同一个颜色 → 文件和 tweaks.json 对得上', r2.ok && String(bk2.value).toLowerCase() === '#c26a32' && fs.readFileSync(path.join(d5, 'tokens.css'), 'utf8').includes('--color-primary: #c26a32;'), JSON.stringify({ r2, bk2 }))
}
if (process.platform !== 'win32') {
  // 软链接：指到设计目录外的样式、tweaks.json 不写
  const d3 = path.join(tmp, 'links')
  const outside = path.join(tmp, 'outside.css')
  fs.mkdirSync(d3)
  fs.writeFileSync(outside, ':root { --radius-md: 16px; }\n')
  fs.symlinkSync(outside, path.join(d3, 'tokens.css'))
  fs.writeFileSync(path.join(d3, 'home.html'), PAGE('首页'))
  fs.writeFileSync(path.join(d3, 'tweaks.json'), JSON.stringify({ tweaks: SAMPLE.tweaks.slice(1, 2) }))
  const r = applyTweaks(d3, { radius: 4 })
  check('写回：软链接到目录外的样式不写', fs.readFileSync(outside, 'utf8').includes('16px') && r.missed.length === 1, JSON.stringify(r))
  const tw2 = path.join(tmp, 'outside.json')
  fs.writeFileSync(tw2, JSON.stringify({ tweaks: SAMPLE.tweaks.slice(1, 2) }))
  fs.rmSync(path.join(d3, 'tweaks.json'))
  fs.symlinkSync(tw2, path.join(d3, 'tweaks.json'))
  check('写回：tweaks.json 是软链接就整个不写', applyTweaks(d3, { radius: 8 }).ok === false && !fs.readFileSync(tw2, 'utf8').includes('"value": 8'))
  fs.writeFileSync(tw2, 'SECRET_OUTSIDE')
  check('读：tweaks.json 是软链接当没有（目录外的内容不会出现在报错里）', readTweaks(d3) === null)
}

{
  const root = path.join(tmp, 'encodings')
  fs.mkdirSync(root)
  const tokens = path.join(root, 'tokens.css')
  const html = path.join(root, 'bad.html')
  const config = path.join(root, 'tweaks.json')
  const settings = JSON.stringify(SAMPLE)
  const valid = Buffer.from('\ufeff:root { --density: 1; --brand: red } /* 中文 */')
  fs.writeFileSync(config, settings)
  fs.writeFileSync(tokens, valid)
  const legacyHtml = '<html><style>:root { --brand: red; --density: 1 }</style></html>'
  const gbk = Buffer.concat([Buffer.from(legacyHtml), Buffer.from([0xd6, 0xd0])])
  for (const bytes of [gbk, Buffer.from('\ufeff' + legacyHtml, 'utf16le'), Buffer.from(legacyHtml, 'utf16le')]) {
    fs.writeFileSync(html, bytes)
    let prepared = false
    for (const [values, vars] of [[{ layout: 'list' }, {}], [{ density: 1.2 }, {}], [{}, { '--brand': 'blue' }]]) {
      const r = applyTweaks(root, values, vars, { beforeWrite: () => { prepared = true } })
      check('属性、滑块和直接改变量遇到非 UTF-8 页面时整批保留原字节',
        r.reason === 'encoding' && /bad\.html.*UTF-8/.test(r.error) && !prepared && fs.readFileSync(html).equals(bytes) &&
        fs.readFileSync(tokens).equals(valid) && fs.readFileSync(config, 'utf8') === settings)
    }
    let error
    try { syncFonts(root, ['tokens.css', 'bad.html'], ['sample'], { fonts: [{ id: 'sample', family: 'Sample' }] }) } catch (e) { error = e }
    check('同步字体整批提前检查编码，前面的有效文件也没有部分写入',
      error?.code === 'encoding' && fs.readFileSync(tokens).equals(valid) && fs.readFileSync(html).equals(bytes))
  }
  fs.writeFileSync(html, '<html></html>')
  const cp1252 = Buffer.from(JSON.stringify([{ id: 'density', label: 'café', var: '--density', min: 0, max: 2, value: 1 }]), 'latin1')
  fs.writeFileSync(config, cp1252)
  const invalid = applyTweaks(root, { density: 1.5 })
  check('非 UTF-8 的 tweaks.json 报编码错误，滑块配置和样式保留原字节',
    invalid.reason === 'encoding' && /tweaks\.json.*UTF-8/.test(invalid.error) &&
    /UTF-8/.test(readTweaks(root).errors[0]) && fs.readFileSync(config).equals(cp1252) && fs.readFileSync(tokens).equals(valid))
  fs.writeFileSync(config, settings)
  const badCss = Buffer.concat([Buffer.from(':root{--brand:red}/*'), Buffer.from([0xd6, 0xd0]), Buffer.from('*/')])
  fs.writeFileSync(tokens, badCss)
  const r = applyTweaks(root, {}, { '--brand': 'blue' }, { where: { '--brand': 'tokens.css' } })
  check('试穿风格的定向写入拒绝 GBK 样式表', r.reason === 'encoding' && /tokens\.css.*UTF-8/.test(r.error) && fs.readFileSync(tokens).equals(badCss))
  fs.writeFileSync(tokens, valid)
  const unrelated = Buffer.from('其他页面', 'utf16le')
  fs.writeFileSync(html, unrelated)
  check('无关的旧编码页面不影响 UTF-8 样式表中的变量', applyTweaks(root, {}, { '--brand': 'green' }).ok && fs.readFileSync(html).equals(unrelated))
  fs.writeFileSync(tokens, valid)
  check('带 BOM 的合法 UTF-8 仍可写回，保留 BOM 和中文',
    applyTweaks(root, {}, { '--brand': 'blue' }).ok && fs.readFileSync(tokens, 'utf8') === valid.toString().replace('red', 'blue'))
}

// ── 写回走版本：editDir ──
{
  const history = createHistory({ base: path.join(tmp, 'history'), log: () => {} })
  const tracker = createTracker({ open: async () => ({ origin: 'http://127.0.0.1:1', url: 'http://127.0.0.1:1/home.html' }), log: () => {}, history, store: { load: () => ({}), save: () => {} }, alive: () => true })
  await tracker.setTarget('s1', parseTarget(dir), { source: 'user', popup: false })
  const before = tracker.versions('s1').length
  const r = tracker.editDir('s1', (root) => applyTweaks(root, { density: 1.3 }), (x) => `调节：${x.changed.map((c) => c.label).join()}`)
  const vs = tracker.versions('s1')
  check('editDir：写回了，改后存了一版带说明', r.ok && r.changed.length === 1 && vs.length > before && vs.some((v) => /调节：留白/.test(v.label)), JSON.stringify(vs.map((v) => v.label)))
  tracker.observe('s1', { type: 'turn_started' })
  tracker.stateOf('s1').turn = true
  check('editDir：模型在干活时不改', tracker.editDir('s1', (root) => applyTweaks(root, { density: 1 })).reason === 'busy' && /--density: 1\.3/.test(fs.readFileSync(path.join(dir, 'tokens.css'), 'utf8')))
  tracker.stateOf('s1').turn = false
  check('editDir：开发服务器的预览不改', tracker.editDir('nobody', () => ({ ok: true })).reason === 'not-file')
}

{
  const root = path.join(tmp, 'concurrent-sliders')
  fs.mkdirSync(root)
  const file = name => path.join(root, name)
  fs.writeFileSync(file('home.html'), '<html><body>x</body></html>')
  fs.writeFileSync(file('tokens.css'), ':root { --density: 1; }')
  fs.writeFileSync(file('tweaks.json'), JSON.stringify(SAMPLE))
  const history = createHistory({ base: path.join(tmp, 'slider-history') })
  const options = { transactionBase: path.join(tmp, 'slider-transactions'), open: async () => ({ origin: 'http://localhost:1234' }), history }
  const second = createTracker(options)
  let otherSave
  // Commit the other slider after the first computes its patch, before backup verification.
  const first = createTracker({ ...options, history: { ...history, verifyBackup(...args) {
    otherSave ??= second.editDir('second', root => applyTweaks(root, { density: 1.3 }), 'density')
    return history.verifyBackup(...args)
  } } })
  for (const [tracker, id] of [[first, 'first'], [second, 'second']]) await tracker.setTarget(id, parseTarget(root), { source: 'user' })
  const saveLayout = () => first.editDir('first', root => applyTweaks(root, { layout: 'list' }), 'layout')
  const stale = saveLayout()
  const config = () => Object.fromEntries(readTweaks(root).list.map(k => [k.id, k.value]))
  check('两个滑块交错保存时给出 changed，另一滑块的配置和样式都在',
    otherSave?.ok && stale.reason === 'changed' && config().density === 1.3 && config().layout === 'grid' &&
    fs.readFileSync(file('tokens.css'), 'utf8').includes('--density: 1.3') && !fs.readFileSync(file('home.html'), 'utf8').includes('data-layout'))
  check('从现有配置重试后两个值都保存', saveLayout().ok && config().density === 1.3 && config().layout === 'list' &&
    fs.readFileSync(file('home.html'), 'utf8').includes('data-layout="list"'))
}

// ── 真浏览器：页面收到 tweak ──
const bin = findBrowser()
if (!bin) console.log('（没找到 Chrome / Edge，跳过真浏览器那几条）')
else {
  const hub = createHub({ parents: () => [] })
  const entry = await hub.open({ kind: 'file', root: dir })
  const b = createBrowser({ bin })
  try {
    const r = await b.withPage({ url: `${entry.origin}/home.html`, w: 600, h: 400 }, async (page) => {
      await prepare(page, false)
      const read = () => page.eval(`(() => { const c = document.querySelector('.card'); const s = getComputedStyle(c); return { pad: s.paddingTop, radius: s.borderTopLeftRadius, bg: s.backgroundColor, cols: getComputedStyle(document.querySelector('.cards')).gridTemplateColumns.split(' ').length, attr: document.documentElement.getAttribute('data-layout') } })()`)
      const a = await read()
      await page.eval(`window.__dshDesign.tweak({ '--density': '1.5', '--radius-md': '2px', '--color-primary': '#336699' }, { 'data-layout': 'grid' })`)
      const b2 = await read()
      await page.eval('window.__dshDesign.tweak({}, {})')
      const c = await read()
      return { a, b: b2, c }
    })
    check('真浏览器：拖滑块（CSS 变量）页面跟着变', r.b.pad === '24px' && r.b.radius === '2px' && r.b.bg === 'rgb(51, 102, 153)', JSON.stringify(r))
    check('真浏览器：几选一（<html> 属性）页面跟着变', r.a.cols === 1 && r.a.attr === 'list' && r.b.cols === 2 && r.b.attr === 'grid', JSON.stringify(r))
    check('真浏览器：撤掉后回到文件里的样子（原来的属性还原）', r.c.pad === r.a.pad && r.c.radius === r.a.radius && r.c.attr === 'list' && r.c.cols === 1, JSON.stringify(r))
    // 试穿（2.0）：几份样式表都写了同一个变量 → 记页面上真正生效的那条的出处；值里引用了别的变量的算 alias
    const d6 = path.join(tmp, 'eff')
    fs.mkdirSync(path.join(d6, 'styles'), { recursive: true })
    fs.writeFileSync(path.join(d6, 'styles', 'contrast.css'), ':root { --bg: #fff; --primary: #aaa; --shadow: 0 2px 8px var(--c); --c: #000 }\n')
    fs.writeFileSync(path.join(d6, 'styles', 'base.css'), ':root { --primary: #123456; --accent: #111111; --brand: #111111; --hi: #111111; --lb: #111111 }\nhtml { --bg: #000 }\n@media (min-width: 9999px) { :root { --primary: #999 } }\n')
    fs.writeFileSync(path.join(d6, 'styles', 'mobile.css'), '@media (max-width: 700px) { :root { --accent: #444444 } }\n')
    // 先加载的手机覆盖带 !important（后加载的基础表压不过它）；和别的选择器写在一起的赢了也记 noTry
    fs.writeFileSync(path.join(d6, 'styles', 'early.css'), '@media (max-width: 700px) { :root { --ink: #444444 !important } }\n:root, .x { --mix: #222 }\n')
    fs.writeFileSync(path.join(d6, 'styles', 'late.css'), ':root { --ink: #111111 }\nhtml { --mix: #333 }\n@layer x { :root { --lb: #555555 !important } }\n')
    fs.writeFileSync(path.join(d6, 'styles', 'brand.css'), ':root { --brand: #abcdef }\n')
    fs.writeFileSync(path.join(d6, 'styles', 'wrap.css'), '@import url("brand.css");\n@import url("vendor.css") layer(vendor);\n')
    fs.writeFileSync(path.join(d6, 'styles', 'vendor.css'), ':root { --primary: #224488; --hi: #224488 !important }\n') // 放进层里的：压不过层外的 base.css
    fs.writeFileSync(path.join(d6, 'styles', 'print.css'), ':root { --primary: #000 }\n')
    fs.writeFileSync(path.join(d6, 'home.html'), '<!doctype html><html><head><link rel="stylesheet" href="styles/early.css"><link rel="stylesheet" href="styles/late.css"><link rel="stylesheet" href="styles/contrast.css"><link rel="stylesheet" href="styles/base.css"><link rel="stylesheet" media="print" href="styles/print.css"><link rel="stylesheet" href="styles/mobile.css"><link rel="stylesheet" href="styles/wrap.css"></head><body>x</body></html>')
    const e6 = await hub.open({ kind: 'file', root: d6 })
    const toks = await b.withPage({ url: `${e6.origin}/home.html`, w: 400, h: 300 }, async (page) => {
      await prepare(page, false)
      return page.eval('window.__dshDesign.tokens()')
    })
    const tk6 = Object.fromEntries((toks || []).map((x) => [x.name, x]))
    check('真浏览器：同名变量后加载的赢 → 出处记 base.css（打印样式不算）；:root 压过 html → --bg 记 contrast.css', /styles\/base\.css$/.test(tk6['--primary']?.href || '') && tk6['--primary']?.value === '#123456' && /styles\/contrast\.css$/.test(tk6['--bg']?.href || '') && !tk6['--primary']?.alias, JSON.stringify(toks))
    check('真浏览器：值里引用了别的变量（0 2px 8px var(--c)）算 alias，试穿不碰', tk6['--shadow']?.alias === true && !tk6['--c']?.alias, JSON.stringify(toks))
    check('真浏览器：这个宽度下 @media 里的覆盖赢了 → 记 noTry（试穿不碰）；没生效的 @media 不算', tk6['--accent']?.noTry === true && tk6['--accent']?.value === '#444444' && !tk6['--primary']?.noTry, JSON.stringify(toks))
    check('真浏览器：先加载的 @media 覆盖带 !important → 也记 noTry（加载顺序无关）', tk6['--ink']?.noTry === true && tk6['--ink']?.value === '#444444', JSON.stringify(toks))
    check('真浏览器：生效的是 :root, .x 这种和别的选择器写在一起的 → noTry', tk6['--mix']?.noTry === true, JSON.stringify(toks))
    check('真浏览器：@import … layer() 放进层里的不算（层外的 base.css 才生效）', /styles\/base\.css$/.test(tk6['--primary']?.href || '') && tk6['--primary']?.value === '#123456', JSON.stringify(tk6['--primary']))
    check('真浏览器：层里带 !important 的（@import … layer()、@layer 块）压过层外的 → noTry，不按层外的出处写', tk6['--hi']?.noTry === true && tk6['--hi']?.value === '#224488' && tk6['--lb']?.noTry === true && tk6['--lb']?.value === '#555555', JSON.stringify([tk6['--hi'], tk6['--lb']]))
    check('真浏览器：@import 进来的样式表按它自己的地址记', /styles\/brand\.css$/.test(tk6['--brand']?.href || '') && tk6['--brand']?.value === '#abcdef', JSON.stringify(tk6['--brand']))
  } finally {
    b.stop()
    hub.closeAll()
  }
}

// ── 试穿风格「保存这个风格」（2.0）：每个变量只写进它生效的那份公共样式表 ──
{
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ddp-only-')))
  fs.mkdirSync(path.join(d, 'styles'))
  fs.writeFileSync(path.join(d, 'styles', 'tokens.css'), ':root { --primary: #123456; --brand-2: var(--primary) }\n')
  const other = '<!doctype html><html><head><link rel="stylesheet" href="styles/tokens.css"><style>:root{--primary:var(--campaign)} </style></head><body></body></html>'
  fs.writeFileSync(path.join(d, 'promo.html'), other)
  fs.writeFileSync(path.join(d, 'app.css'), ':root { --primary: #999 }\n')
  const r = applyTweaks(d, {}, { '--primary': '#a9542a', '--brand-2': '#000' }, { where: { '--primary': 'styles/tokens.css', '--brand-2': 'styles/tokens.css' } })
  const tk = fs.readFileSync(path.join(d, 'styles', 'tokens.css'), 'utf8')
  check('试穿保存：子目录里的公共样式表写进去', r.ok && r.changed.some((c) => c.id === '--primary') && tk.includes('--primary: #a9542a'), JSON.stringify(r) + tk)
  check('试穿保存：引用别的变量的那条不改（--brand-2: var(--primary) 留着）', tk.includes('--brand-2: var(--primary)') && r.missed.some((m) => m.id === '--brand-2'))
  check('试穿保存：别的屏自己 <style> 里的、别的样式表里的同名变量不动', fs.readFileSync(path.join(d, 'promo.html'), 'utf8') === other && fs.readFileSync(path.join(d, 'app.css'), 'utf8') === ':root { --primary: #999 }\n')
  const bad = applyTweaks(d, {}, { '--primary': '#000' }, { where: { '--primary': '../x.css', '--a': '/etc/passwd', '--b': 'promo.html', '--c': '.hidden/a.css' } })
  check('试穿保存：越出目录、不是 .css 的不认 → 一项都没写', bad.ok && !bad.changed.length && bad.missed.length === 1 && fs.readFileSync(path.join(d, 'styles', 'tokens.css'), 'utf8') === tk)
  // 目录外的文件放在这次测试自己的临时目录里（几个工作树同时跑测试不互相删）
  const outDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ddp-out-')))
  const outside = path.join(outDir, 'outside.css')
  fs.writeFileSync(outside, ':root{--primary:#111}')
  if (process.platform !== 'win32') {
    fs.symlinkSync(outside, path.join(d, 'link.css'))
    const ln = applyTweaks(d, {}, { '--primary': '#000' }, { where: { '--primary': 'link.css' } })
    check('试穿保存：软链接指到外面的不写', !ln.changed.length && fs.readFileSync(outside, 'utf8') === ':root{--primary:#111}')
  }
  fs.rmSync(outDir, { recursive: true, force: true })
  // 进不了版本记录的（四层深、dist/ 里的）：不写，免得「能在版本里撤回」是空话
  fs.mkdirSync(path.join(d, 'src', 'styles', 'themes', 'light'), { recursive: true })
  fs.writeFileSync(path.join(d, 'src', 'styles', 'themes', 'light', 'tokens.css'), ':root { --primary: #123 }\n')
  fs.mkdirSync(path.join(d, 'dist'))
  fs.writeFileSync(path.join(d, 'dist', 'a.css'), ':root { --bg: #fff }\n')
  const deep = applyTweaks(d, {}, { '--primary': '#000', '--bg': '#000' }, { where: { '--primary': 'src/styles/themes/light/tokens.css', '--bg': 'dist/a.css' } })
  if (process.platform !== 'win32') {
    // styles2 → dist 的软链接目录：版本记录不跟软链接，写了撤不回 → 不写
    fs.symlinkSync(path.join(d, 'dist'), path.join(d, 'styles2'))
    const ali = applyTweaks(d, {}, { '--bg': '#000' }, { where: { '--bg': 'styles2/a.css' } })
    check('试穿保存：软链接目录里的样式表（版本记录收不到）不写', !ali.changed.length && fs.readFileSync(path.join(d, 'dist', 'a.css'), 'utf8').includes('#fff'), JSON.stringify(ali))
  }
  check('试穿保存：进不了版本记录的样式表（太深、dist/）不写', !deep.changed.length && fs.readFileSync(path.join(d, 'src', 'styles', 'themes', 'light', 'tokens.css'), 'utf8').includes('#123') && fs.readFileSync(path.join(d, 'dist', 'a.css'), 'utf8').includes('#fff'), JSON.stringify(deep))
  // 两份样式表都写了 --primary：首页生效的是 base.css 那条，contrast.css 那条是别的屏用的 → 只改 base.css 的
  fs.writeFileSync(path.join(d, 'styles', 'contrast.css'), ':root { --bg: #fff; --primary: #aaa; --shadow: 0 2px 8px var(--shadow-color) }\n')
  fs.writeFileSync(path.join(d, 'styles', 'base.css'), ':root { --primary: #123 }\n')
  const two = applyTweaks(d, {}, { '--bg': '#fdf6ec', '--primary': '#c0392b', '--shadow': '0 1px 2px #000' }, { where: { '--bg': 'styles/contrast.css', '--primary': 'styles/base.css', '--shadow': 'styles/contrast.css' } })
  const ct = fs.readFileSync(path.join(d, 'styles', 'contrast.css'), 'utf8')
  check('试穿保存：几份样式表都有同名变量 → 只改它生效的那份，别的屏用的那条不动', two.ok && ct.includes('--bg: #fdf6ec') && ct.includes('--primary: #aaa') && fs.readFileSync(path.join(d, 'styles', 'base.css'), 'utf8').includes('--primary: #c0392b'), JSON.stringify(two) + ct)
  fs.writeFileSync(path.join(d, 'styles', 'base.css'), ':root { --primary: #123 }\nhtml, .checkout { --primary: #0a0 }\n')
  applyTweaks(d, {}, { '--primary': '#c0392b' }, { where: { '--primary': 'styles/base.css' } })
  check('试穿保存：同一份里和别的选择器写在一起的（html, .checkout）不动，单写 :root 的改', fs.readFileSync(path.join(d, 'styles', 'base.css'), 'utf8') === ':root { --primary: #c0392b }\nhtml, .checkout { --primary: #0a0 }\n', fs.readFileSync(path.join(d, 'styles', 'base.css'), 'utf8'))
  check('试穿保存：值里引用了别的变量（0 2px 8px var(--c)）的不改成定值', ct.includes('--shadow: 0 2px 8px var(--shadow-color)') && two.missed.some((m) => m.id === '--shadow'))
  check('试穿保存：没给出处的变量一个文件都不碰', applyTweaks(d, {}, { '--bg': '#000' }, { where: {} }).changed.length === 0 && fs.readFileSync(path.join(d, 'styles', 'contrast.css'), 'utf8') === ct)
  fs.rmSync(d, { recursive: true, force: true })
}

// ── 试穿风格之后：页面里写死的颜色（2.0） ──
{
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ddp-hard-'))
  fs.writeFileSync(path.join(d, 'tokens.css'), ':root { --bg: #fff; --text: #222 }\n[data-theme="dark"] { --bg: #111 }\n.btn { color: #fff; box-shadow: 0 1px 2px rgba(0,0,0,.2) }\n')
  fs.writeFileSync(path.join(d, 'app.css'), '/* #abc 注释里的不算 */\n.card { background: var(--surface, #fafafa); border: 1px solid #e5e5e5; }\n.mask { background: rgba(0,0,0,.4) }\n.hero { background: url(a.png) #f00; color: oklch(50% 0.1 30) }\n')
  fs.writeFileSync(path.join(d, 'home.html'), '<!doctype html><style>:root{--x:#000} h1{color:#333}</style><svg><path fill="#f00"/></svg><script>const c = "#fff"</script><p style="color: red; background:#eee">x</p>')
  fs.mkdirSync(path.join(d, 'components'))
  fs.writeFileSync(path.join(d, 'components', 'card.html'), '<style>.c{border-color:#ddd}</style><div class="c"></div>')
  const r = hardColors(d)
  const by = Object.fromEntries(r.files.map((f) => [f.file, f.n]))
  // tokens.css：变量声明不算，.btn 的白字算 1；app.css：后备值、半透明遮罩、url 里的不算 → 边框、#f00、oklch 共 3；
  // home.html：<style> 里 h1 算 1，style="" 里 red（颜色名）和 background #eee 各算 1，SVG、脚本里的不算；组件 1
  check('写死的颜色：只数管颜色的属性，变量声明、var() 后备值、半透明遮罩、SVG、脚本里的都不算；颜色名也算', by['tokens.css'] === 1 && by['app.css'] === 3 && by['home.html'] === 3 && by['components/card.html'] === 1 && r.n === 8, JSON.stringify(r))
  check('写死的颜色：有深色版变量 → dark（试穿只换了浅色那套）', r.dark === true)
  fs.writeFileSync(path.join(d, 'app.css'), '.b{background-color: tomato; border: 1px solid transparent; color: currentColor} .t{text-decoration: underline}\n')
  check('写死的颜色：tomato 这种颜色名算，transparent、currentColor、underline 不算', Object.fromEntries(hardColors(d).files.map((f) => [f.file, f.n]))['app.css'] === 1, JSON.stringify(hardColors(d)))
  // 页面 <link> 进来的子目录样式表也数；没被页面用的子目录样式表（导出的代码、草稿）不数
  fs.mkdirSync(path.join(d, 'styles'))
  fs.mkdirSync(path.join(d, 'code'))
  fs.writeFileSync(path.join(d, 'styles', 'tokens.css'), ':root { --primary: #123 }\nbutton { background: tomato }\n')
  fs.writeFileSync(path.join(d, 'code', 'app.css'), '.x { color: #f00 }\n')
  fs.writeFileSync(path.join(d, 'home.html'), '<!doctype html><link rel="stylesheet" href="styles/tokens.css?v=2"><link rel="stylesheet" href="../outside.css"><p>x</p>')
  const sub = Object.fromEntries(hardColors(d).files.map((f) => [f.file, f.n]))
  check('写死的颜色：页面 <link> 的子目录样式表（styles/tokens.css）也数，没被用的、目录外的不数', sub['styles/tokens.css'] === 1 && !sub['code/app.css'], JSON.stringify(sub))
  fs.mkdirSync(path.join(d, 'dist'))
  fs.writeFileSync(path.join(d, 'dist', 'theme.css'), 'button { color: tomato }\n')
  fs.writeFileSync(path.join(d, 'home.html'), '<!doctype html><link rel="stylesheet" href="dist/theme.css"><p>x</p>')
  check('写死的颜色：页面直接 <link> 的 dist/ 样式也数（数和存不是一个边界）', Object.fromEntries(hardColors(d).files.map((f) => [f.file, f.n]))['dist/theme.css'] === 1)
  fs.rmSync(d, { recursive: true, force: true })
  check('写死的颜色：目录不在了 → 0', hardColors(d).n === 0)
}

fs.rmSync(tmp, { recursive: true, force: true })
console.log(`\n${pass} 通过，${fail} 失败`)
process.exit(fail ? 1 : 0)
