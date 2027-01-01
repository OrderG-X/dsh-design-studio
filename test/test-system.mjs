/**
 * 自动提取设计系统（system.js）：
 *   node test/test-system.mjs
 *
 * 颜色解析和换算、对比度；扫项目文件夹（CSS 变量、写死的颜色、字体、Tailwind、组件库）；
 * 从量到的数字定角色（背景 / 正文 / 次要 / 主色 …）、字号阶梯；写出来的 tokens.css / components.css / DESIGN.md；
 * 库：列出来、设默认、给技能补的一节；
 * 本机装着 Chrome / Edge 时再真开一回：从一个网页提一套，角色、字体、圆角、组件、截图都对
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { parseColor, hexOf, contrast, deltaE, lch, scanProject, withCjk, typeScale, synthesize, tokensCss, componentsCss, designMd, specimenHtml, tokensOf, patchRootVars, listSystems, getSystem, createSystem, updateSystem, duplicateSystem, deleteSystem, setDefault, defaultSystem, skillSection, resolveSource, extractSystem } from '../lib/system.js'
import { findBrowser, createBrowser } from '../lib/browser.js'

let pass = 0
let fail = 0
function check(name, ok, extra = '') {
  if (ok) { pass++; console.log(`✓ ${name}`) } else { fail++; console.log(`✗ ${name} ${extra}`) }
}
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-system-')))
const hex = (s) => hexOf(parseColor(s))
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex')

// ── 颜色 ──
check('颜色：#abc / #aabbcc / rgb / rgba / hsl / 名字', hex('#abc') === '#aabbcc' && hex('rgb(31, 61, 43)') === '#1f3d2b' && hex('rgba(0,0,0,.5)') === '#000000' && hex('hsl(0 100% 50%)') === '#ff0000' && hex('white') === '#ffffff')
check('颜色：oklch 认得出', /^#[0-9a-f]{6}$/.test(hex('oklch(62% 0.14 150)')))
check('颜色：shadcn 那种只写三个数的 HSL', hex('222.2 47.4% 11.2%') === '#0f172a', hex('222.2 47.4% 11.2%'))
check('颜色：透明 / 认不出给 null', parseColor('transparent') === null && parseColor('nope') === null && parseColor('') === null)
check('颜色：rgba 透明度留着', parseColor('rgba(0,0,0,.5)')[3] === 0.5)
check('对比度：黑白 21', Math.round(contrast([0, 0, 0], [255, 255, 255])) === 21)
check('色差：一样的是 0，黑白很大', deltaE([10, 20, 30], [10, 20, 30]) === 0 && deltaE([0, 0, 0], [255, 255, 255]) > 90)
check('OKLCH：灰色几乎没有彩度，橙色有', lch([128, 128, 128]).C < 0.01 && lch([200, 118, 43]).C > 0.1)

// ── 字体、字号 ──
check('字体：没有中文字体的补上苹方 / 雅黑', /PingFang SC/.test(withCjk('"Inter", sans-serif')) && withCjk('"PingFang SC", sans-serif').match(/PingFang/g).length === 1)
{
  const ts = typeScale([[16, 100], [14, 30], [20, 10], [32, 5], [56, 2]], 16, 56)
  check('字号阶梯：正文是 md，最大的放在 4xl，从小到大', ts.md === 16 && ts['4xl'] === 56 && Object.values(ts).every((v, i, a) => !i || v >= a[i - 1]), JSON.stringify(ts))
}

// ── 扫项目 ──
const proj = path.join(tmp, 'proj')
fs.mkdirSync(path.join(proj, 'src'), { recursive: true })
fs.mkdirSync(path.join(proj, 'node_modules', 'x'), { recursive: true })
fs.writeFileSync(path.join(proj, 'package.json'), JSON.stringify({ name: 'acme-web', dependencies: { react: '18', antd: '5' }, devDependencies: { tailwindcss: '3' } }))
fs.writeFileSync(path.join(proj, 'src', 'theme.css'), ':root {\n  --brand: #e4572e;\n  --background: #fffdf8;\n  --foreground: #222;\n  --radius: 12px;\n}\nbody { font-family: "Inter", sans-serif; color: #222 }\n.btn { background: #e4572e; border-radius: 12px }\n.card { border-radius: 16px; border: 1px solid #eee5d8 }\n')
fs.writeFileSync(path.join(proj, 'tailwind.config.js'), 'module.exports = { theme: { extend: { colors: { brand: "#e4572e" } } } }\n')
fs.writeFileSync(path.join(proj, 'node_modules', 'x', 'big.css'), ':root { --nope: #123456 }')
fs.writeFileSync(path.join(proj, 'index.html'), `<!doctype html><html><head><title>Acme</title></head><body><h1>Acme</h1><p>${'我们做好用的工具。'.repeat(20)}</p></body></html>`)
fs.writeFileSync(path.join(proj, 'shell.html'), '<!doctype html><html><body><div id="root"></div><script type="module" src="/src/main.tsx"></script></body></html>')
const sc = scanProject(proj)
check('扫项目：认出名字、组件库、Tailwind', sc.name === 'acme-web' && sc.libs.includes('Ant Design') && sc.libs.includes('Tailwind CSS') && /brand/.test(sc.tailwind), JSON.stringify({ name: sc.name, libs: sc.libs }))
check('扫项目：CSS 变量、颜色、字体、圆角都数到了', sc.vars.has('--brand') && [...sc.colors.keys()].length >= 3 && [...sc.fonts.keys()].some((f) => /Inter/.test(f)) && sc.radii.has('12'))
check('扫项目：node_modules 不扫', !sc.vars.has('--nope'))
check('扫项目：有内容的 HTML 入口找到了，空壳（Vite 那种）不算', sc.entries.some((f) => f.endsWith('index.html')) && !sc.entries.some((f) => f.endsWith('shell.html')))
{
  const sys = synthesize([], sc, { name: 'Acme' })
  check('只扫项目也能定角色：主色是品牌橙，背景是变量里的底色', hexOf(sys.colors.primary) === '#e4572e' && hexOf(sys.colors.bg) === '#fffdf8', JSON.stringify(Object.fromEntries(Object.entries(sys.colors).map(([k, v]) => [k, hexOf(v)]))))
  check('只扫项目：正文色对背景对比够', contrast(sys.colors.text, sys.colors.bg) >= 4.5)
  const css = tokensCss(sys, { source: proj, date: '2026-10-30' })
  const tok = tokensOf(css)
  check('tokens.css：模板里的变量名都有', ['--color-bg', '--color-surface', '--color-text', '--color-muted', '--color-line', '--color-primary', '--color-primary-ink', '--color-accent', '--font-sans', '--font-display', '--text-md', '--space-4', '--radius-md', '--shadow-sm'].every((k) => tok[k]), Object.keys(tok).join())
  check('tokens.css：开头写着设计系统的名字（交接时认得出）', /设计系统「Acme」/.test(css.split('\n')[0]))
  check('tokens.css：带深色那一份', /prefers-color-scheme:\s*dark|\[data-theme="?dark/.test(css))
  const comp = componentsCss(sys)
  check('components.css：按钮、输入框、卡片、文字样式都有，用变量', ['.btn', '.btn-secondary', '.input', '.card', '.display', '.body'].every((c) => comp.includes(c + ' {') || comp.includes(c + ',') || comp.includes(c + ':')) && /var\(--color-primary\)/.test(comp))
  const md = designMd(sys, { source: proj })
  check('DESIGN.md：有颜色表、字体、品牌气质待补', /--color-primary/.test(md) && /字体/.test(md) && /品牌气质/.test(md))
  check('样张 HTML：link 了两份 CSS', /href="tokens\.css"/.test(specimenHtml(sys, {})) && /href="components\.css"/.test(specimenHtml(sys, {})))
}

// ── 网页上量来的怪值别把样式表写坏 ──
{
  const sys = synthesize([], sc, { name: '*/body{display:none}/*' })
  sys.font.sans = '"x";}body{display:none}'
  sys.shadow.md = '0 1px red;}*{color:red'
  const css = tokensCss(sys, { source: 'a */ b', date: '2026-10-30' })
  const bare = css.replace(/\/\*[\s\S]*?\*\//g, '')
  check('tokens.css：名字、来源里的 */ 关不掉注释，怪字体、怪阴影换成默认', !/display:none|color:red/.test(bare) && /--font-sans: "PingFang SC"/.test(css) && tokensOf(css)['--shadow-md'] === '0 6px 20px rgb(0 0 0 / 0.08)', bare.slice(0, 300))
  const comp = componentsCss(sys).replace(/\/\*[\s\S]*?\*\//g, '')
  check('components.css：名字里的 */ 关不掉注释', !/display:none/.test(comp))
}
check('读变量：字符串里的 { } 不算括号', JSON.stringify(tokensOf(':root {\n--mark:"}";\n--color-primary:#123456;\n}')) === '{"--mark":"\\"}\\"","--color-primary":"#123456"}' && tokensOf(':root {\n--mark:"{";\n--color-primary:#123456;\n}\n[data-theme=dark]{--color-primary:#ffffff;}')['--color-primary'] === '#123456')
check('读变量：一行写完的 :root、最后一条没分号、注释里的不算', JSON.stringify(tokensOf(':root{--color-primary:#123456;--r:4px}')) === '{"--color-primary":"#123456","--r":"4px"}' && JSON.stringify(tokensOf('/* :root{--x:1} */\n:root {\n  --y: red;\n}')) === '{"--y":"red"}')

// ── 来源 ──
check('来源：网址、不带协议的域名、文件夹、HTML 文件', resolveSource('https://www.example.com/a').label === 'example.com' && resolveSource('example.com').kind === 'url' && resolveSource(proj).kind === 'dir' && resolveSource(path.join(proj, 'index.html')).kind === 'file')
{
  let msg = ''
  try { resolveSource(path.join(proj, 'package.json')) } catch (e) { msg = e.message }
  check('来源：别的文件说清楚', /不是 HTML 文件/.test(msg), msg)
}

// ── 库 ──
const lib = path.join(tmp, 'lib')
check('库：没有时列表空，技能里只说怎么提', listSystems(lib).length === 0 && /extract_design_system/.test(skillSection(lib)) && !/默认设计系统/.test(skillSection(lib)))
for (const [id, name, at] of [['acme', 'Acme', 1], ['lumen', 'Lumen', 2]]) {
  fs.mkdirSync(path.join(lib, id), { recursive: true })
  fs.writeFileSync(path.join(lib, id, 'tokens.css'), ':root {\n  --color-bg: #fff;\n  --color-primary: #e4572e;\n  --font-sans: "Inter", sans-serif;\n  --radius-md: 12px;\n}\n')
  fs.writeFileSync(path.join(lib, id, 'system.json'), JSON.stringify({ name, sources: ['https://' + id + '.com'], createdAt: at }))
}
check('库：两套，新的在前，没有默认', listSystems(lib).map((x) => x.id).join() === 'lumen,acme' && !defaultSystem(lib))
check('库：没设默认时技能里说点名才用', /没设默认/.test(skillSection(lib)) && /Acme/.test(skillSection(lib)))
setDefault(lib, 'acme')
{
  const l = listSystems(lib)
  check('库：设了默认排第一、带颜色和字体', l[0].id === 'acme' && l[0].default && l[0].colors.primary === '#e4572e' && l[0].font === 'Inter', JSON.stringify(l[0]))
  const s = skillSection(lib)
  check('技能：默认那套写清楚目录和做法（复制 tokens.css、components.css，不问感觉）', /默认设计系统.*Acme/.test(s) && s.includes(path.join(lib, 'acme')) && /tokens\.css/.test(s) && /不推风格卡/.test(s) && /其他.*Lumen|Lumen/.test(s))
}
{
  let msg = ''
  try { setDefault(lib, 'nope') } catch (e) { msg = e.message }
  check('库：设一个没有的报错', /没有这套/.test(msg))
  setDefault(lib, '')
  check('库：取消默认', !defaultSystem(lib))
}

// ── 提取：明说不设默认就不设；库里的文件夹是软链接就不写 ──
{
  const lib3 = path.join(tmp, 'lib3')
  const r = await extractSystem({ browser: null, sources: [proj], name: 'Acme', dir: lib3, makeDefault: false })
  check('提取：default:false 时库里原来没默认也不设', r.id === 'Acme' && !r.isDefault && !defaultSystem(lib3) && fs.existsSync(path.join(lib3, 'Acme', 'tokens.css')))
  const again = await extractSystem({ browser: null, sources: [proj], name: 'Acme', dir: lib3, makeDefault: false })
  check('提取：同名旧提取原位覆盖并留 .prev', again.id === r.id && again.replaced && fs.existsSync(path.join(r.dir, '.prev', 'DESIGN.md')))

  const protectedLib = path.join(tmp, 'protected-extract')
  for (const name of ['Custom', 'Market']) {
    const original = createSystem(protectedLib, { name, notes: `${name} notes` })
    const metaFile = path.join(original.dir, 'system.json')
    if (name === 'Market') fs.writeFileSync(metaFile, JSON.stringify({ name, market: { id: 'alice__market', rev: '1' } }))
    const files = ['system.json', 'tokens.css', 'components.css', 'components.html', 'DESIGN.md']
    const before = files.map((f) => fs.readFileSync(path.join(original.dir, f), 'utf8'))
    const result = await extractSystem({ browser: null, sources: [proj], name, dir: protectedLib, makeDefault: true })
    check(`提取：同名 ${name} 保留原目录，新提取分配 -2`, result.id === `${name}-2` && !result.replaced &&
      defaultSystem(protectedLib) === result.id && files.every((f, i) => fs.readFileSync(path.join(original.dir, f), 'utf8') === before[i]) &&
      !fs.existsSync(path.join(original.dir, '.prev')))
  }
  if (process.platform !== 'win32') {
    const outside = path.join(tmp, 'outside')
    fs.mkdirSync(outside)
    fs.writeFileSync(path.join(outside, 'tokens.css'), 'keep')
    const lib4 = path.join(tmp, 'lib4')
    fs.mkdirSync(lib4)
    fs.symlinkSync(outside, path.join(lib4, 'Acme'))
    let err = ''
    try { await extractSystem({ browser: null, sources: [proj], name: 'Acme', dir: lib4 }) } catch (e) { err = e.message }
    check('提取：库里同名的是软链接 → 不写，链接指的文件不动', /不是普通文件夹/.test(err) && fs.readFileSync(path.join(outside, 'tokens.css'), 'utf8') === 'keep' && fs.readdirSync(outside).length === 1, err)
    fs.rmSync(path.join(lib3, 'Acme', 'components.css'))
    fs.symlinkSync(path.join(outside, 'tokens.css'), path.join(lib3, 'Acme', 'components.css'))
    await extractSystem({ browser: null, sources: [proj], name: 'Acme', dir: lib3, makeDefault: false })
    check('提取：库里的文件是软链接 → 换成普通文件，链接指的文件不动', fs.readFileSync(path.join(outside, 'tokens.css'), 'utf8') === 'keep' && fs.lstatSync(path.join(lib3, 'Acme', 'components.css')).isFile())
  }
  const fileCollision = path.join(lib3, 'Acme-file')
  fs.writeFileSync(fileCollision, 'keep')
  let fileError = ''
  try { await extractSystem({ browser: null, sources: [proj], name: 'Acme-file', dir: lib3 }) } catch (e) { fileError = e.message }
  check('提取：同名普通文件仍然拦截', /不是普通文件夹/.test(fileError) && fs.readFileSync(fileCollision, 'utf8') === 'keep')
}

// ── 真浏览器 ──
const bin = findBrowser()
if (!bin) console.log('（没找到 Chrome / Edge，跳过真浏览器那几条）')
else {
  const site = path.join(tmp, 'site')
  fs.mkdirSync(site)
  fs.writeFileSync(path.join(site, 'index.html'), `<!doctype html><html lang="zh"><head><meta charset="utf-8"><title>Lumen 咖啡 | 每天一杯好咖啡</title>
<style>
:root{--green:#1f3d2b;--cream:#f6f1e7;--amber:#c8762b;--ink:#1d1d1b;--muted:#6b6b63;--line:#e3dccd}
body{margin:0;background:var(--cream);color:var(--ink);font-family:Georgia,"PingFang SC",sans-serif;font-size:16px;line-height:1.6}
header{display:flex;align-items:center;justify-content:space-between;padding:18px 48px;background:#fff;border-bottom:1px solid var(--line)}
.logo{font-size:22px;font-weight:700;color:var(--green)}
nav a{margin-left:24px;color:var(--ink);text-decoration:none}
.hero{padding:96px 48px}
h1{font-size:56px;line-height:1.1;margin:0 0 16px;color:var(--green)}
p{color:var(--muted)}
.btn{display:inline-block;padding:12px 24px;border-radius:999px;background:var(--green);color:#fff;font-weight:600;border:0;font-size:16px}
.cards{display:grid;grid-template-columns:repeat(3,1fr);gap:24px;padding:0 48px 64px}
.card{background:#fff;border-radius:16px;padding:24px;box-shadow:0 4px 16px rgba(31,61,43,.08);border:1px solid var(--line)}
.card h3{margin:0;color:var(--ink)}
input{padding:10px 14px;border:1px solid var(--line);border-radius:10px;background:#fff}
a.more{color:var(--amber)}
</style></head><body>
<header><div class="logo">Lumen</div><nav><a href="#">菜单</a><a href="#">门店</a><a href="#">关于我们</a></nav></header>
<section class="hero"><h1>每天一杯好咖啡</h1><p>精选产地豆，当天烘焙，送到你家门口。每一包都写着烘焙日期。</p><button class="btn">立即订购</button><p><input placeholder="邮箱"></p></section>
<div class="cards">${['埃塞俄比亚', '哥伦比亚', '云南保山'].map((x) => `<div class="card"><h3>${x}</h3><p>花香、柑橘，明亮的酸。适合手冲和冷萃。</p><a class="more" href="#">了解更多</a></div>`).join('')}</div>
</body></html>`)
  const b = createBrowser({ bin })
  try {
    const out = path.join(tmp, 'systems')
    const t0 = Date.now()
    const r = await extractSystem({ browser: b, sources: [path.join(site, 'index.html')], dir: out })
    const c = Object.fromEntries(Object.entries(r.sys.colors).map(([k, v]) => [k, hexOf(v)]))
    check('真浏览器：品牌名取标志上的字', r.name === 'Lumen' && r.id === 'Lumen', r.name)
    check('真浏览器：背景、主色、点睛色、边框对', c.bg === '#f6f1e7' && c.primary === '#1f3d2b' && c.accent === '#c8762b' && c.line === '#e3dccd', JSON.stringify(c))
    check('真浏览器：正文是 body 的深色，段落的灰是次要文字', c.text === '#1d1d1b' && c.muted === '#6b6b63', JSON.stringify(c))
    check('真浏览器：主按钮胶囊形、卡片圆角 16', r.sys.pill === true && Object.values(r.sys.radius).includes(16), JSON.stringify(r.sys.radius))
    check('真浏览器：字体是 Georgia', /Georgia/.test(r.sys.font.sans), r.sys.font.sans)
    check('真浏览器：量到主按钮、输入框、卡片、顶栏', r.sys.comps.button && r.sys.comps.input && r.sys.comps.card && r.sys.comps.header)
    check('真浏览器：五个文件都写了，设成了默认', ['tokens.css', 'components.css', 'components.html', 'DESIGN.md', 'system.json'].every((f) => fs.existsSync(path.join(r.dir, f))) && r.isDefault && defaultSystem(out) === 'Lumen')
    check('真浏览器：截了网页、组件和样张（样张也存成缩略图）', r.images.length >= 3 && r.images.some((x) => x.key === 'specimen') && r.images.every((x) => x.jpg[0] === 0xff) && fs.existsSync(path.join(r.dir, 'source', 'preview.jpg')), r.images.map((x) => x.key).join())
    check('真浏览器：给模型的字里有颜色、下一步', /primary #1f3d2b/.test(r.text) && /接下来/.test(r.text))
    check('真浏览器：几秒内提完', Date.now() - t0 < 20000, `${Date.now() - t0}ms`)
    const again = await extractSystem({ browser: b, sources: [path.join(site, 'index.html')], dir: out, makeDefault: false })
    check('真浏览器：再提一次同名的覆盖，原来的留在 .prev', again.replaced && fs.existsSync(path.join(again.dir, '.prev', 'DESIGN.md')) && /重新提取/.test(again.text))
  } finally {
    b.stop()
  }
}

// ── patchRootVars：精准改顶层 :root，不碰深色模式、注释和其它变量 ──
{
  const sample = [
    '/* --color-bg: #000000; */',
    ':root {',
    '  --color-bg: #ffffff; /* 页面底色 */',
    '  --color-primary: #112233 !important;',
    '  --color-primary-ink: #ffffff;',
    '  --custom-keep: 42px',
    '}',
    '[data-theme="dark"] {',
    '  --color-bg: #111111;',
    '  --color-primary: #88aaff;',
    '}',
    '@media (min-width: 900px) {',
    '  :root { --color-bg: #eeeeee; }',
    '}',
  ].join('\n')
  const patched = patchRootVars(sample, [
    ['--color-bg', '#faf9f5'],
    ['--color-primary', '#d9480f'],
    ['--color-accent', '#2f9e44'],
  ])
  const tok = tokensOf(patched)
  check('patchRootVars：更新已有变量并补齐缺失变量，保留 !important 和注释',
    tok['--color-bg'] === '#faf9f5' &&
    tok['--color-primary'] === '#d9480f !important' &&
    tok['--color-primary-ink'] === '#ffffff' &&
    tok['--color-accent'] === '#2f9e44' &&
    tok['--custom-keep'] === '42px' &&
    /\/\* 页面底色 \*\//.test(patched) &&
    /\/\* --color-bg: #000000; \*\//.test(patched), patched)
  check('patchRootVars：不动 [data-theme="dark"] 和 @media 里的变量',
    /\[data-theme="dark"\] \{\n  --color-bg: #111111;\n  --color-primary: #88aaff;/.test(patched) &&
    /@media \(min-width: 900px\) \{\n  :root \{ --color-bg: #eeeeee; \}/.test(patched), patched)
}

{
  const media = '@media (prefers-color-scheme: dark) { --color-primary: #eee; --dark-only: #000; }'
  const child = '& .child { --color-primary: #abc; --child-only: 1px }'
  const source = `:root { --color-primary: #111; ${media} --color-bg: #fff; ${child} }`
  const read = tokensOf(source)
  check('读变量：跳过 :root 内嵌的 @media 和子规则', read['--color-primary'] === '#111' && read['--color-bg'] === '#fff' &&
    !Object.hasOwn(read, '--dark-only') && !Object.hasOwn(read, '--child-only'))
  const patched = patchRootVars(source, { '--color-primary': '#222', '--dark-only': '#444' })
  const readPatched = tokensOf(patched)
  check('改变量：保留嵌套规则，只更新和补齐 :root 直接声明', patched.includes(media) && patched.includes(child) &&
    readPatched['--color-primary'] === '#222' && readPatched['--dark-only'] === '#444', patched)
}

// ── 可视化 CRUD：新建、读取、编辑、复制、删除与安全边界 ──
{
  const crudDir = path.join(tmp, 'crud')
  const created = createSystem(crudDir, {
    name: '极简暖白',
    colors: { bg: '#faf8f5', surface: '#ffffff', text: '#1c1917', muted: '#78716c', primary: '#f59e0b', accent: '#0ea5e9', line: '#e7e5e4' },
    fonts: { sans: '"PingFang SC", sans-serif', display: 'Georgia, "Songti SC", serif' },
    radius: 'pill',
    notes: '# 极简暖白\n\n留白充足，按钮全圆角。\n',
    makeDefault: true,
  })
  const createdTok = tokensOf(fs.readFileSync(path.join(created.dir, 'tokens.css'), 'utf8'))
  check('新建规范：五个文件齐全、亮主色自动配深字、设默认生效',
    created.name === '极简暖白' &&
    created.default === true &&
    created.hasSpecimen === true &&
    created.radius.pill === true &&
    createdTok['--color-primary'] === '#f59e0b' &&
    createdTok['--color-primary-ink'] === '#111111' &&
    created.notes.includes('按钮全圆角') &&
    ['tokens.css', 'components.css', 'components.html', 'DESIGN.md', 'system.json'].every((f) => fs.existsSync(path.join(created.dir, f))),
    JSON.stringify({ id: created.id, ink: createdTok['--color-primary-ink'], pill: created.radius.pill }))

  const created2 = createSystem(crudDir, { name: '极简暖白' })
  check('新建同名规范：自动分配不冲突的文件夹名，不覆盖原规范', created2.id !== created.id && created2.id.startsWith(created.id + '-'), created2.id)

  // 校验恶意输入被拒绝
  let badColor = '', badFont = '', badName = ''
  try { createSystem(crudDir, { name: '坏色', colors: { primary: 'not-a-color' } }) } catch (e) { badColor = e.message }
  try { createSystem(crudDir, { name: '坏字', fonts: { sans: 'Inter; } body { display: none' } }) } catch (e) { badFont = e.message }
  try { createSystem(crudDir, { name: '   ' }) } catch (e) { badName = e.message }
  check('新建规范：拦截无效颜色、CSS 注入字体和空名称', !!badColor && !!badFont && !!badName, JSON.stringify({ badColor, badFont, badName }))

  // 编辑自定义规范
  const edited = updateSystem(crudDir, created.id, {
    name: '极简深蓝',
    colors: { ...created.colors, primary: '#1d4ed8' },
    fonts: { sans: '"PingFang SC", sans-serif', display: '' },
    radius: 'sharp',
    notes: '# 极简深蓝\n\n全直角、克制蓝。\n',
  })
  const editedTok = tokensOf(fs.readFileSync(path.join(edited.dir, 'tokens.css'), 'utf8'))
  const editedSpec = fs.readFileSync(path.join(edited.dir, 'components.html'), 'utf8')
  const editedComp = fs.readFileSync(path.join(edited.dir, 'components.css'), 'utf8')
  check('编辑规范：主色改深后按钮字自动切白、圆角切直角同步 components.css、样张同步标题',
    edited.name === '极简深蓝' &&
    editedTok['--color-primary'] === '#1d4ed8' &&
    editedTok['--color-primary-ink'] === '#ffffff' &&
    editedTok['--font-display'] === 'var(--font-sans)' &&
    editedTok['--radius-md'] === '0px' &&
    edited.radius.pill === false &&
    /border-radius:\s*var\(--radius-md\)/.test(editedComp) &&
    editedSpec.includes('极简深蓝') &&
    edited.notes.includes('克制蓝'),
    JSON.stringify({ ink: editedTok['--color-primary-ink'], disp: editedTok['--font-display'], rad: editedTok['--radius-md'] }))

  // 市场规范编辑：保留额外变量、oklch 未改颜色、自定义样张和 market 来源，去掉 market.self
  const mkId = 'demo__alice'
  const mkDir = path.join(crudDir, mkId)
  fs.mkdirSync(mkDir, { recursive: true })
  fs.writeFileSync(path.join(mkDir, 'tokens.css'), ':root {\n  --color-bg: oklch(98% 0.01 85);\n  --color-primary: #224466;\n  --color-primary-ink: #fafafa;\n  --brand-glow: 0 0 12px #224466;\n}\n[data-theme="dark"] {\n  --color-bg: #0a0a0a;\n}\n')
  fs.writeFileSync(path.join(mkDir, 'components.html'), '<!doctype html><html><body>MARKET-CUSTOM-HTML</body></html>')
  fs.writeFileSync(path.join(mkDir, 'DESIGN.md'), '# 原说明')
  fs.writeFileSync(path.join(mkDir, 'system.json'), JSON.stringify({ name: '市场规范', market: { id: 'alice__demo', rev: '1', self: 'abc123' }, createdAt: 100 }))
  const mkCur = getSystem(crudDir, mkId)
  const mkEd = updateSystem(crudDir, mkId, { name: '我改过的市场规范', colors: mkCur.colors, notes: '# 我改过的说明' })
  const mkCss = fs.readFileSync(path.join(mkDir, 'tokens.css'), 'utf8')
  const mkMeta = JSON.parse(fs.readFileSync(path.join(mkDir, 'system.json'), 'utf8'))
  check('编辑市场规范：未改颜色保留 oklch 和额外变量、不动市场样张、保 market 删 self',
    mkEd.name === '我改过的市场规范' &&
    mkCss.includes('oklch(98% 0.01 85)') &&
    mkCss.includes('--brand-glow: 0 0 12px #224466;') &&
    mkCss.includes('--color-primary-ink: #fafafa;') &&
    fs.readFileSync(path.join(mkDir, 'components.html'), 'utf8').includes('MARKET-CUSTOM-HTML') &&
    mkMeta.market?.id === 'alice__demo' &&
    !mkMeta.market?.self,
    JSON.stringify({ mkMeta, mkCss }))

  // 复制规范（含软链接安全跳过）
  if (process.platform !== 'win32') {
    const extSecret = path.join(tmp, 'secret.txt')
    fs.writeFileSync(extSecret, 'secret-data')
    fs.symlinkSync(extSecret, path.join(mkDir, 'leak.txt'))
  }
  const dup = duplicateSystem(crudDir, mkId)
  const dupMeta = JSON.parse(fs.readFileSync(path.join(dup.dir, 'system.json'), 'utf8'))
  check('复制规范：新建独立目录、保留市场来源但去 self、不复制软链接',
    dup.id !== mkId &&
    dup.name.includes('副本') &&
    dupMeta.market?.id === 'alice__demo' &&
    !dupMeta.market?.self &&
    !fs.existsSync(path.join(dup.dir, 'leak.txt')),
    JSON.stringify({ dupId: dup.id, dupMeta }))

  // 删除默认规范同时清空 default，且拒绝路径穿越和软链接
  deleteSystem(crudDir, created.id)
  check('删除默认规范：目录已删且默认已清空', !fs.existsSync(created.dir) && !defaultSystem(crudDir))
  check('删除规范：先放进 .trash，列表里没有', fs.readdirSync(path.join(crudDir, '.trash')).some((name) => name.startsWith(created.id)) && !listSystems(crudDir).some((x) => x.id === created.id || x.id === '.trash'))
  let travErr = ''
  try { deleteSystem(crudDir, '../proj') } catch (e) { travErr = e.message }
  check('删除规范：拦截路径穿越', !!travErr && fs.existsSync(proj), travErr)
  if (process.platform !== 'win32') {
    const extDir = path.join(tmp, 'ext-keep')
    fs.mkdirSync(extDir)
    fs.writeFileSync(path.join(extDir, 'tokens.css'), ':root { --color-bg: #fff; }')
    fs.symlinkSync(extDir, path.join(crudDir, 'sym-sys'))
    let symErr = ''
    try { deleteSystem(crudDir, 'sym-sys') } catch (e) { symErr = e.message }
    check('删除规范：拒绝软链接，绝不删外部目录', !!symErr && fs.existsSync(path.join(extDir, 'tokens.css')), symErr)
  }
}

// ── 回归：只改名不污染第三方 tokens.css ──
{
  const vLib = path.join(tmp, 'vendor-lib')
  const vId = 'vendor-sys'
  const vDir = path.join(vLib, vId)
  fs.mkdirSync(vDir, { recursive: true })
  const vendorCss = [
    ':root, html {',
    '  --color-bg: #fff;',
    '  --color-primary: #224466;',
    '}',
    '@media (max-width: 600px) {',
    '  :root { --color-bg: #111; }',
    '}',
    '',
  ].join('\n')
  fs.writeFileSync(path.join(vDir, 'tokens.css'), vendorCss)
  fs.writeFileSync(path.join(vDir, 'system.json'), JSON.stringify({ name: '第三方规范', sources: ['https://vendor.example'], createdAt: 1 }))
  const vTok = tokensOf(vendorCss)
  check('第三方 tokens.css：读到顶层 :root, html 里的底色，不读 @media 里的', vTok['--color-bg'] === '#fff' && vTok['--color-primary'] === '#224466', JSON.stringify(vTok))
  updateSystem(vLib, vId, { name: '只改个名' })
  const vAfter = fs.readFileSync(path.join(vDir, 'tokens.css'), 'utf8')
  check('第三方 tokens.css：只改名不改色，原文不动、不平白补 --color-primary-ink', vAfter === vendorCss && !Object.hasOwn(tokensOf(vAfter), '--color-primary-ink'), vAfter)
}

// ── 回归：patchRootVars 插在 @charset / @import 之后 ──
{
  const lead = '@charset "utf-8";\n@import url("base.css");\nbody { color: #000; }'
  const out = patchRootVars(lead, { '--color-bg': '#ffffff', '--color-primary': '#d9480f' })
  const iCharset = out.indexOf('@charset')
  const iImport = out.indexOf('@import')
  const iRoot = out.indexOf(':root')
  check('patchRootVars：没有 :root 时新块插在 @charset / @import 之后',
    iCharset === 0 && iImport > iCharset && iRoot > iImport &&
    out.startsWith('@charset "utf-8";\n@import url("base.css");\n') &&
    tokensOf(out)['--color-primary'] === '#d9480f', out)
  const dataImports = '@charset "utf-8";\n@import url(data:text/css;charset=utf-8,.x%7Bcolor:red;%7D);\n@import url("next.css");\n'
  const inserted = patchRootVars(dataImports + 'body { color: #000; }', { '--color-primary': '#d9480f' })
  check('patchRootVars：无引号 data URL 的分号不截断 @import', inserted.startsWith(dataImports + ':root {'), inserted)
  check('patchRootVars：data URL 后已有 :root 时直接更新',
    patchRootVars(dataImports + ':root { --a: url(data:text/plain;a;b); --b: red; }', { '--a': 'url(new.css)' }) ===
    dataImports + ':root { --a: url(new.css); --b: red; }')
}

// ── 回归：原子写断开硬链接，不写穿到库外面的文件 ──
if (process.platform !== 'win32') {
  const hlLib = path.join(tmp, 'hardlink-lib')
  const hlId = 'hard'
  const hlDir = path.join(hlLib, hlId)
  fs.mkdirSync(hlDir, { recursive: true })
  const hlOrig = ':root {\n  --color-bg: #ffffff;\n  --color-primary: #224466;\n  --color-primary-ink: #ffffff;\n}\n'
  const extCss = path.join(tmp, 'ext-hardlink.css')
  fs.writeFileSync(extCss, hlOrig)
  fs.linkSync(extCss, path.join(hlDir, 'tokens.css'))
  fs.writeFileSync(path.join(hlDir, 'system.json'), JSON.stringify({ name: '硬链接规范', sources: ['https://hard.example'], createdAt: 2 }))
  const hlGot = updateSystem(hlLib, hlId, { colors: { primary: '#b54708' } })
  const hlCss = fs.readFileSync(path.join(hlDir, 'tokens.css'), 'utf8')
  const extAfter = fs.readFileSync(extCss, 'utf8')
  check('原子写：改主色后规范里的 tokens.css 更新，外部硬链接文件一点不动',
    tokensOf(hlCss)['--color-primary'] === '#b54708' && hlGot.colors.primary === '#b54708' &&
    extAfter === hlOrig && hlCss !== extAfter, JSON.stringify({ extAfter, hlCss }))
}

// ── 回归：样张哈希保护（自动同步 vs 用户手改） ──
{
  const specLib = path.join(tmp, 'spec-lib')
  const s1 = createSystem(specLib, { name: '样张保护' })
  const meta1 = JSON.parse(fs.readFileSync(path.join(s1.dir, 'system.json'), 'utf8'))
  check('样张哈希：新建规范在 system.json 记下 specimenHash', typeof meta1.specimenHash === 'string' && /^[0-9a-f]{64}$/.test(meta1.specimenHash), String(meta1.specimenHash))
  const ex = await extractSystem({ browser: null, sources: [proj], name: '提取哈希', dir: specLib, makeDefault: false })
  const metaEx = JSON.parse(fs.readFileSync(path.join(ex.dir, 'system.json'), 'utf8'))
  const exSpec = fs.readFileSync(path.join(ex.dir, 'components.html'), 'utf8')
  check('样张哈希：提取规范也记下 specimenHash，且与样张对得上', typeof metaEx.specimenHash === 'string' && metaEx.specimenHash === sha(exSpec), String(metaEx.specimenHash))

  // 未手改（哈希对得上）+ 外链字体：改名 / 改色应同步重建样张并保留外链
  const specFile = path.join(s1.dir, 'components.html')
  const fontUrl = 'https://fonts.googleapis.com/css2?family=Inter:wght@400;600&display=swap'
  const withLink = fs.readFileSync(specFile, 'utf8').replace('</head>', `<link rel="stylesheet" href="${fontUrl}">\n</head>`)
  fs.writeFileSync(specFile, withLink)
  const m1 = JSON.parse(fs.readFileSync(path.join(s1.dir, 'system.json'), 'utf8'))
  m1.specimenHash = sha(withLink)
  fs.writeFileSync(path.join(s1.dir, 'system.json'), JSON.stringify(m1, null, 2))

  const synced = updateSystem(specLib, s1.id, { name: '样张同步', colors: { primary: '#7c3aed' } })
  const specSynced = fs.readFileSync(specFile, 'utf8')
  const metaSynced = JSON.parse(fs.readFileSync(path.join(s1.dir, 'system.json'), 'utf8'))
  check('样张：没手改过时改名改色会同步标题和色值，外链字体保留、哈希更新',
    specSynced.includes('样张同步') && specSynced.includes('#7c3aed') &&
    specSynced.includes('<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600') &&
    metaSynced.specimenHash === sha(specSynced) && synced.name === '样张同步', specSynced.slice(0, 400))

  // 用户手改过（哈希对不上）：绝不覆盖
  const manual = specSynced.replace('</body>', '<!-- user-custom -->\n</body>')
  fs.writeFileSync(specFile, manual)
  const stillEdited = updateSystem(specLib, s1.id, { name: '再改一次', colors: { primary: '#0891b2' } })
  const specAfterManual = fs.readFileSync(specFile, 'utf8')
  const tokAfterManual = tokensOf(fs.readFileSync(path.join(s1.dir, 'tokens.css'), 'utf8'))
  check('样张：用户手改过 components.html 后改名改色绝不覆盖（tokens 照常更新）',
    specAfterManual === manual && specAfterManual.includes('<!-- user-custom -->') &&
    stillEdited.name === '再改一次' && tokAfterManual['--color-primary'] === '#0891b2', specAfterManual.slice(0, 300))

  const legacyFile = path.join(ex.dir, 'components.html')
  const legacyMetaFile = path.join(ex.dir, 'system.json')
  const { specimenHash, ...legacyMeta } = metaEx
  const legacyHtml = exSpec.replace('<!-- dsh-specimen -->\n', '').replaceAll('设计规范', '设计系统')
    .replace('</title>\n\n', `</title>\n<link rel="stylesheet" href="${fontUrl.replace('&', '&amp;')}">\n`)
  const writeLegacy = (html) => {
    fs.writeFileSync(legacyFile, html)
    fs.writeFileSync(legacyMetaFile, JSON.stringify(legacyMeta))
  }
  const readSpec = (root) => fs.readFileSync(path.join(root, 'components.html'), 'utf8')
  const readHash = (root) => JSON.parse(fs.readFileSync(path.join(root, 'system.json'), 'utf8')).specimenHash
  writeLegacy(legacyHtml)
  const legacyCopy = duplicateSystem(specLib, ex.id, '旧样张副本')
  const copiedHtml = readSpec(legacyCopy.dir)
  check('旧样张：复制自动样张时改名并记录新哈希', copiedHtml.includes('<title>旧样张副本（设计规范）</title>') &&
    readHash(legacyCopy.dir) === sha(copiedHtml) && readSpec(ex.dir) === legacyHtml && !readHash(ex.dir))
  updateSystem(specLib, ex.id, { name: '旧样张更新', colors: { primary: '#7c3aed' } })
  const migrated = readSpec(ex.dir)
  check('旧样张：更新自动样张的标题和色值，保留外链并记录新哈希', migrated.includes('<title>旧样张更新（设计规范）</title>') &&
    migrated.includes('#7c3aed') && migrated.includes(fontUrl.replace('&', '&amp;')) && readHash(ex.dir) === sha(migrated))

  const customizations = [
    ['样式', legacyHtml.replace('max-width: 1120px', 'max-width: 1200px')],
    ['内容', legacyHtml.replace('</main>', '<p>自定义内容</p>\n</main>')],
    ['脚本', legacyHtml.replace('</body>', '<script>/* 用户脚本 */</script>\n</body>')],
  ]
  for (const [kind, editedHtml] of customizations) {
    writeLegacy(editedHtml)
    updateSystem(specLib, ex.id, { name: '手改旧样张' })
    const copy = duplicateSystem(specLib, ex.id, `保留旧样张${kind}`)
    check(`旧样张：更新和复制时保留用户手改的${kind}`, readSpec(ex.dir) === editedHtml && readSpec(copy.dir) === editedHtml &&
      !readHash(ex.dir) && !readHash(copy.dir))
  }
  fs.rmSync(legacyFile)
  const missingCopy = duplicateSystem(specLib, ex.id, '补齐缺失样张')
  check('样张：复制无样张的规范时补齐并记录哈希', readHash(missingCopy.dir) === sha(readSpec(missingCopy.dir)) &&
    !fs.existsSync(legacyFile))
}

// ── 回归：市场规范不支持 pill ──
{
  const mkLib = path.join(tmp, 'market-lib')
  const mkId = 'market-pill'
  const mkDir = path.join(mkLib, mkId)
  fs.mkdirSync(mkDir, { recursive: true })
  fs.writeFileSync(path.join(mkDir, 'tokens.css'), ':root {\n  --color-bg: #ffffff;\n  --color-primary: #224466;\n  --radius-sm: 4px;\n  --radius-md: 8px;\n  --radius-lg: 12px;\n  --radius-xl: 16px;\n}\n')
  const mkComp = '.btn {\n  border-radius: var(--radius-md);\n}\n.tag {\n  border-radius: var(--radius-sm);\n}\n'
  fs.writeFileSync(path.join(mkDir, 'components.css'), mkComp)
  fs.writeFileSync(path.join(mkDir, 'system.json'), JSON.stringify({ name: '市场胶囊', market: { id: 'alice__pill', rev: '2' }, createdAt: 5 }))
  const got = updateSystem(mkLib, mkId, { radius: 'pill' })
  const gotComp = fs.readFileSync(path.join(mkDir, 'components.css'), 'utf8')
  const gotTok = tokensOf(fs.readFileSync(path.join(mkDir, 'tokens.css'), 'utf8'))
  check('市场规范：传 pill 也不改 components.css，radius.pill 为 false',
    gotComp === mkComp && got.radius.pill === false && gotTok['--radius-md'] === '16px',
    JSON.stringify({ pill: got.radius.pill, comp: gotComp, rad: gotTok['--radius-md'] }))
}

fs.rmSync(tmp, { recursive: true, force: true })
console.log(`\n${pass} 通过，${fail} 失败`)
process.exit(fail ? 1 : 0)
