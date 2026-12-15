/**
 * 静态设计规范检查器（lib/lint-design.js）及新增机制化校验回归测试：
 *   node --test test/test-lint-design.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { lintDesign, formatDesignLint } from '../lib/lint-design.js'
import { mockExpr } from '../lib/mock.js'
import { expandComponents } from '../lib/components.js'
import { hardColors, lintTweaks } from '../lib/tweaks.js'
import { lintAnnotations } from '../lib/annotations.js'
import { createBrowser } from '../lib/browser.js'
import { createHub } from '../lib/serve.js'
import { detailOf } from '../lib/look.js'
import { saveFrame } from '../lib/frames.js'

function mk(t, files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-lint-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(dir, rel)
    fs.mkdirSync(path.dirname(abs), { recursive: true })
    fs.writeFileSync(abs, content)
  }
  return dir
}

test('lintDesign: clean modern app passes with 0 findings', (t) => {
  const dir = mk(t, {
    'tokens.css': ':root { --bg: #F2F2F7; --surface: #FFFFFF; --text: #111111; --primary: #007AFF; }\n',
    'home.html': `<!doctype html><html lang="zh"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="dsh-design" content="app"><title>首页 · 豆谱</title><link rel="stylesheet" href="tokens.css"></head><body><h1>今日手冲</h1><a href="detail.html" data-back>返回</a></body></html>`,
  })
  const r = lintDesign(dir, { kind: 'app' })
  assert.deepEqual(r, [])
  assert.equal(formatDesignLint(r), '')
})

const page = '<meta name="dsh-design" content="web"><link rel="stylesheet" href="tokens.css">'

test('tokens-starter: new and legacy palettes get one hint, customized colors do not', (t) => {
  const neutral = fs.readFileSync(new URL('../skills/ui-design/tokens.css', import.meta.url), 'utf8')
  const legacy = ':root { --color-bg: oklch(98.5% 0.006 85); --color-primary: oklch(55% 0.15 45) }'
  const hints = (css) => lintDesign(mk(t, { 'tokens.css': css, 'a.html': page, 'b.html': page }))
    .map(({ code, file, sev }) => [code, file, sev])
  for (const css of [neutral, legacy, neutral.toLowerCase(), neutral.replace('[data-theme="dark"]', '@media (prefers-color-scheme: dark) { :root') + '\n}']) {
    assert.deepEqual(hints(css), [['tokens-starter', 'tokens.css', 1]])
  }
  assert.deepEqual(lintDesign(mk(t, { 'tokens.css': neutral, 'a.html': page.replace('"web"', '"diagram"') })), [])
  for (const css of [neutral.replace('#2563EB', '#006246'), legacy.replace('0.15', '0.16'),
    neutral + ':root{--color-accent:#116622}', '/* ' + legacy + ' */ :root{--color-primary:#18181b}', ':root{--color-bg:#fafaf9}']) {
    assert.deepEqual(hints(css), [])
  }
})

test('ai-slop-visual: only same-rule gradient titles or five same-class decorations per screen', (t) => {
  const badge = '<span class="badge small">春季</span>'
  const style = 'background:linear-gradient(90deg,#6366f1,#d946ef);-webkit-background-clip:text;color:transparent'
  const dir = mk(t, {
    'tokens.css': ':root{--title:#124639}',
    'decor.html': page + badge.repeat(5),
    'brow.html': page + '<p class=eyebrow>专题</p>'.repeat(5),
    'capsule.html': page + '<div class=pill>专题</div>'.repeat(5),
    'hero.html': page + '<h1 style="' + style + '">渐变标题</h1>',
    'linked.html': page + '<link href="title.css" rel="stylesheet"><h1>标题</h1>',
    'title.css': 'h1{background-image:linear-gradient(blue,pink);background-clip:text}',
    'counts.html': page + badge.repeat(4) + '<b class=pill>标签</b><i class=badge-icon></i>',
    'normal.html': page + badge.repeat(4) + '<style>.foil{' + style + '} h1{background-clip:text} h2{background:linear-gradient(blue,pink)}</style>',
    'chapters.html': page + ('<section>' + badge + '</section>').repeat(8) + '<div hidden>' + badge.repeat(6) + '</div>',
    'unused.css': 'h1{' + style + '}',
    'devices.html': page + '<span class="badge"><b>在线</b><small>30 W</small></span>'.repeat(7),
    'diagram.html': page.replace('"web"', '"diagram"') + badge.repeat(5),
    'rows.html': page + '<table>' + ('<tr><td>' + badge + '</td></tr>').repeat(6) + '</table>' +
      '<button class="pill">筛选</button>'.repeat(6) + '<nav>' + badge.repeat(5) + '</nav>',
    'ignored.html': page + '<template>' + badge.repeat(5) + '</template><script>"' + badge.repeat(6) + '"</script>' +
      '<!--' + badge.repeat(6) + '--><style>/*h1{' + style + '}*/</style>',
  })
  const results = lintDesign(dir)
  assert.ok(results.every((x) => x.code === 'ai-slop-visual' && x.sev === 1))
  assert.deepEqual(results.map((x) => x.file).sort(), ['brow.html', 'capsule.html', 'decor.html', 'hero.html', 'title.css'])
})

test('hard-colors: SVG, gradients and translucent material paints leave the try-on count intact', (t) => {
  const paints = '.ink{color:#234567;background:#765432;border:1px solid #fedcba}'.repeat(10)
  const dir = mk(t, {
    'tokens.css': ':root{--paper:#fff}',
    'home.html': page + '<svg><style>' + paints + '</style><svg><path style="color:#123"/></svg></svg>' +
      '<div style="background:rgb(34 20 88 / 12%);color:oklch(80% 0.1 10 / .45)"></div>'.repeat(20),
    'app.css': '.groove{background:repeating-radial-gradient(#000,#231510 2px);color:rgba(20,90,40,.7);border:1px solid #abc6;box-shadow:0 2px #123}'.repeat(30),
  })
  assert.ok(hardColors(dir).n >= 60)
  assert.deepEqual(lintDesign(dir), [])
})

test('hard-colors: flags mostly hardcoded controls in HTML, linked CSS and components, respects file scope', (t) => {
  const solid = '.btn{background:#144;color:rgb(123 40 0);border:1px solid oklch(50% 0.1 25)}'.repeat(5)
  const dir = mk(t, {
    'tokens.css': ':root{--ink:#123456}',
    'home.html': page + '<link rel="stylesheet" href="styles/button.css">',
    'styles/button.css': solid,
    'components/action.html': '<style>' + solid + '</style>',
    'second.html': page + '<button style="color:#312456">确认</button>'.repeat(13),
    'clean.html': page + '<style>' + '.tag{color:var(--ink,#123)}'.repeat(20) + '</style>',
  })
  const results = lintDesign(dir)
  assert.equal(results.length, 1)
  assert.equal(results[0].code, 'hard-colors')
  for (const file of ['styles/button.css', 'components/action.html', 'second.html']) assert.ok(results[0].msg.includes(file))
  assert.deepEqual(lintDesign(dir, { singleFile: true, files: ['clean.html'] }), [])
})

test('lintDesign: catches external URLs, static scripts, history.back, placeholders, AI slop, emoji icons, and missing tokens', (t) => {
  const dir = mk(t, {
    'tokens.css': ':root { --primary: #007AFF; }\n',
    'poster.html': `<!doctype html><html><head><title>海报</title><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter"></head><body><img src="https://example.com/a.jpg"><h1>Powered by AI 一站式平台</h1><p>Lorem ipsum dolor sit amet</p><button>🚀 立即体验</button><a onclick="history.back()">返回</a><script>alert(1)</script></body></html>`,
  })
  const r = lintDesign(dir, { kind: 'poster' })
  const codes = new Set(r.map((x) => x.code))
  for (const want of ['no-meta', 'ext-res', 'static-script', 'history-back', 'placeholder-copy', 'ai-slop', 'emoji-icon', 'no-tokens']) {
    assert.ok(codes.has(want), `missing expected code ${want} in ${[...codes].join(',')}`)
  }
  assert.match(formatDesignLint(r), /静态规范检查/)
})

test('lintDesign: catches PII, fake tax invoice, USCC, mock localStorage, design.json drift, frame scope, embedded units, email layout, HA nested card', (t) => {
  const docDir = mk(t, {
    'doc.html': `<!doctype html><html><head><meta name="dsh-design" content="document"><title>单据 · 测试</title></head><body><p>增值税专用发票 统一社会信用代码 91110108MA01ABCD23 联系 13912347788</p></body></html>`,
  })
  const docCodes = new Set(lintDesign(docDir, { kind: 'document' }).map((x) => x.code))
  assert.ok(docCodes.has('pii') && docCodes.has('fake-gov'))

  const mockDir = mk(t, {
    'mock.json': JSON.stringify({ count: 1 }),
    'design.json': JSON.stringify({ screens: [{ file: 'home.html' }, { file: 'missing.html' }] }),
    'home.html': `<!doctype html><html><head><meta name="dsh-design" content="app"><title>首页 · 原型</title></head><body><script>localStorage.setItem("a","1")</script></body></html>`,
    'extra.html': `<!doctype html><html><head><meta name="dsh-design" content="app"><title>多余 · 原型</title></head><body><p>ok</p></body></html>`,
  })
  const mockCodes = new Set(lintDesign(mockDir, { kind: 'app' }).map((x) => x.code))
  assert.ok(mockCodes.has('mock-storage') && mockCodes.has('design-screens'))

  const frameDir = mk(t, {
    'panel.html': `<!doctype html><html><head><meta name="dsh-design" content="dshplugin"><title>面板 · 插件</title><style>body { color: red } [data-slot="main"] .ok { color: blue }</style></head><body><div data-slot="main"></div></body></html>`,
  })
  assert.ok(lintDesign(frameDir, { kind: 'dshplugin' }).some((x) => x.code === 'frame-scope'))

  const embDir = mk(t, {
    'hmi.html': `<!doctype html><html><head><meta name="dsh-design" content="embedded 800x480"><title>主屏 · 冷水机</title><style>.box{width:50vw;font-family:"PingFang SC",sans-serif}</style></head><body><div class="box">温度监控</div></body></html>`,
  })
  const embCodes = new Set(lintDesign(embDir, { kind: 'embedded' }).map((x) => x.code))
  assert.ok(embCodes.has('embedded-unit') && embCodes.has('embedded-zh-font'))

  const emailDir = mk(t, {
    'mail.html': `<!doctype html><html><head><meta name="dsh-design" content="email"><title>周报 · 邮件</title><style>.row{display:flex}</style></head><body><div class="row">Hi</div></body></html>`,
  })
  const emailCodes = new Set(lintDesign(emailDir, { kind: 'email' }).map((x) => x.code))
  assert.ok(emailCodes.has('email-layout') && emailCodes.has('email-style'))

  const haDir = mk(t, {
    'ha.html': `<!doctype html><html><head><meta name="dsh-design" content="tablet"><title>全屋 · HA</title></head><body><div class="ha-card"><div class="ha-card">嵌套</div></div></body></html>`,
  })
  assert.ok(lintDesign(haDir, { kind: 'tablet' }).some((x) => x.code === 'ha-nested-card'))
})

test('lintDesign (ablation regression): catches unknown data-mock-*, DIY <c-*> runtime, window.name store, embedded web FX, missing data-var, and demo toggles', (t) => {
  const diyDir = mk(t, {
    'mock.json': JSON.stringify({ count: 1 }),
    'components/bean-card.html': '<div class="bc"></div>',
    'store.js': 'window.name = JSON.stringify({ ok: 1 }); customElements.define("c-bean-card", class extends HTMLElement {});',
    'home.html': `<!doctype html><html><head><meta name="dsh-design" content="app"><title>首页 · 豆谱</title></head><body><span data-mock-count="x" data-mock-fav="y">0</span><script>const x=new XMLHttpRequest();x.open("GET","components/bean-card.html",false);</script></body></html>`,
  })
  const diyCodes = new Set(lintDesign(diyDir, { kind: 'app' }).map((x) => x.code))
  assert.ok(diyCodes.has('unknown-mock-attr'), [...diyCodes].join(','))
  assert.ok(diyCodes.has('diy-comp-runtime'), [...diyCodes].join(','))
  assert.ok(diyCodes.has('mock-storage'), [...diyCodes].join(','))

  const badHmi = mk(t, {
    'tokens.css': ':root { --g1: linear-gradient(#111,#222); --g2: linear-gradient(#222,#333); --g3: linear-gradient(#333,#444); }\n',
    'app.css': '@keyframes blink { 0%{opacity:1} 50%{opacity:.2} } .dot { animation: blink 1s infinite; background: radial-gradient(#0ff,#000); filter: brightness(1.1); }\n',
    'monitor.html': `<!doctype html><html><head><meta name="dsh-design" content="embedded 800x480"><title>主监控 · 锐冷</title><link rel="stylesheet" href="tokens.css"></head><body><div>24.6 °C / 18.7 L/min</div><button>超温演示</button></body></html>`,
  })
  const badHmiCodes = new Set(lintDesign(badHmi, { kind: 'embedded' }).map((x) => x.code))
  assert.ok(badHmiCodes.has('embedded-fx'), [...badHmiCodes].join(','))
  assert.ok(badHmiCodes.has('embedded-no-datavar'), [...badHmiCodes].join(','))
  assert.ok(badHmiCodes.has('embedded-demo-toggle'), [...badHmiCodes].join(','))

  const cleanHmi = mk(t, {
    'tokens.css': ':root { --bg: #0c1216; --text: #edf2f5; }\n',
    'app.css': 'html,body{margin:0;width:800px;height:480px;overflow:hidden;background:var(--bg);color:var(--text)}\n',
    'monitor.html': `<!doctype html><html data-state="normal"><head><meta name="dsh-design" content="embedded 800x480"><meta name="dsh-states" content="normal:正常, alarm:超温"><title>主监控 · 锐冷</title><link rel="stylesheet" href="tokens.css"></head><body><span data-var="temp_out">24.6 °C</span></body></html>`,
  })
  assert.deepEqual(lintDesign(cleanHmi, { kind: 'embedded' }), [])
})

test('mockExpr: explicit helpful errors for ?. and ??', () => {
  const X = mockExpr()
  assert.throws(() => X.lex('user?.name'), /不支持可选链/)
  assert.throws(() => X.lex('user.name ?? "匿名"'), /不支持空值合并/)
})

test('lintDesign detects contact links with innocuous labels', (t) => {
  const dir = mk(t, {
    'phone.html': '<meta name="dsh-design" content="resume"><a href="tel:%2B86-13912347788">Call</a>',
    'mail.html': '<meta name="dsh-design" content="document"><a href="mailto:contact%40qq.com?subject=Hi">Email</a>',
    'example.html': '<meta name="dsh-design" content="resume"><a href="mailto:name@example.com">Contact</a>',
  })
  const pii = lintDesign(dir).filter((x) => x.code === 'pii')
  assert.deepEqual(pii.map((x) => [x.file, x.sev]), [['mail.html', 2], ['phone.html', 2]])
})

test('saveFrame rejects personal information in a contact link before rendering', async (t) => {
  const src = mk(t, {
    'frame.json': JSON.stringify({ id: 'test-popup', name: 'Popup', size: [400, 500], css: [], frames: [{ id: 'popup', file: 'popup.html', name: 'Popup', slots: { main: 'Main' } }] }),
    'popup.html': '<!doctype html><html><head><title>Popup</title></head><body><main data-frame="test-popup/popup"><div data-slot="main"><a href="tel:13912347788">Call</a></div></main></body></html>',
  })
  const result = await saveFrame({ src, dir: path.join(src, 'library'), browser: null })
  assert.equal(result.ok, false)
  assert.match(result.text, /个人信息/)
})

test('frame scope splits only top-level selector commas', (t) => {
  const dir = mk(t, {
    'scoped.html': '<meta name="dsh-design" content="framed"><style>[data-slot="main"] :is(h1,h2), [data-slot="main"] [data-label="one,two"] {color:red}</style>',
    'leak.html': '<meta name="dsh-design" content="framed"><style>[data-slot="main"] :is(h1,h2), body {color:red}</style>',
  })
  const r = lintDesign(dir).filter(({ code }) => code === 'frame-scope')
  assert.deepEqual(r.map(({ file }) => file), ['leak.html'])
})

test('email lint finds desktop rules next to @media and bans scripts even with mock.json', (t) => {
  const dir = mk(t, {
    'mock.json': '{}',
    'mixed.html': '<meta name="dsh-design" content="email"><style>p{margin:0}@media(max-width:600px){p{font-size:16px}}</style><script>void 0</script>',
    'mobile.html': '<meta name="dsh-design" content="email"><style>@media(max-width:600px){p{font-size:16px}}</style>',
  })
  const r = lintDesign(dir).filter(({ code }) => code === 'email-style' || code === 'static-script')
  assert.deepEqual(r.map(({ file, code }) => [file, code]), [['mixed.html', 'static-script'], ['mixed.html', 'email-style']])
})

test('CSS rule boundaries ignore comment braces and braces in quoted or escaped strings', (t) => {
  const dir = mk(t, {
    'mail.html': '<meta name="dsh-design" content="email"><style>@media(max-width:600px){.x::before{content:"{"}} .foo{color:red}</style>',
    'frame.html': '<meta name="dsh-design" content="framed"><style>' + "@media (max-width:600px) { /* }}} */ [data-slot=\"main\"] [data-label=\"a\\\"{\"]::before {content:'\\'{'} } .foo{color:red}" + '</style>',
    'scoped.html': '<meta name="dsh-design" content="framed"><style>' + "@media (max-width:600px) { /* {{{ */ [data-slot=\"main\"] [data-label=\"a\\\"{\"]::before {content:'\\'}'} } [data-slot=\"main\"] p::before{content:\"/*\"}" + '</style>',
  })
  const r = lintDesign(dir).filter(({ code }) => code === 'email-style' || code === 'frame-scope')
  assert.deepEqual(r.map(({ file, code }) => [file, code]).sort(), [['frame.html', 'frame-scope'], ['mail.html', 'email-style']])
  assert.match(formatDesignLint(r), /\.foo/)
})

test('embedded units are checked in single- and double-quoted style attributes', (t) => {
  const meta = '<meta name="dsh-design" content="embedded">'
  const dir = mk(t, {
    'double.html': meta + '<div style="width:100vw;height:20rem"></div>',
    'single.html': meta + "<div style='height:10vh'></div>",
    'px.html': meta + '<div data-style="width:100vw" style="width:800px;height:480px;--label:\'20rem\';/* 99vh */"></div>',
    'web.html': '<meta name="dsh-design" content="web"><div style="width:100vw"></div>',
  })
  assert.deepEqual(lintDesign(dir).filter(({ code }) => code === 'embedded-unit').map(({ file }) => file).sort(), ['double.html', 'single.html'])
})

test('embedded CSS lint follows links and local imports only from checked screens', (t) => {
  const dir = mk(t, {
    'main.html': '<meta name="dsh-design" content="embedded"><link href="styles/panel.css?v=1" rel="stylesheet"><style>@import "inline.css";</style>',
    'other.html': '<meta name="dsh-design" content="embedded"><link rel="stylesheet" href="other.css">',
    'styles/panel.css': '@import url("../shared.css"); .panel{height:10vh}',
    'shared.css': '@import "./styles/panel.css"; .widget{width:1rem}',
    'inline.css': '.other{width:1vw}',
    'other.css': '.other{width:1vw}',
    'unlinked.css': '.other{width:1vw;background:url(https://example.com/a.png)}',
  })
  const r = lintDesign(dir, { files: ['main.html'] })
  assert.deepEqual(r.filter(({ code }) => code === 'embedded-unit').map(({ file }) => file).sort(), ['inline.css', 'shared.css', 'styles/panel.css'])
  assert.ok(!r.some(({ file }) => file === 'unlinked.css' || file === 'other.css'))
})

test('Home Assistant nested cards require an exact class token', (t) => {
  const dir = mk(t, {
    'header.html': '<meta name="dsh-design" content="tablet"><div class="ha-card"><div class="ha-card-header"></div></div>',
    'nested.html': '<meta name="dsh-design" content="tablet"><div class=ha-card><div class="extra ha-card small"></div></div>',
  })
  assert.deepEqual(lintDesign(dir).filter(({ code }) => code === 'ha-nested-card').map(({ file }) => file), ['nested.html'])
})

test('tweak color defaults compare equivalent CSS colors', (t) => {
  const dir = mk(t, {
    'tokens.css': ':root{--surface:#FfF;--ink:rgb(16 16 16);--overlay:#fff8}.card{background:var(--surface);color:var(--ink);border-color:var(--overlay)}',
    'tweaks.json': JSON.stringify([
      { id: 'surface', label: 'Surface', var: '--surface', type: 'color', value: '#ffffff' },
      { id: 'ink', label: 'Ink', var: '--ink', type: 'color', value: '#101010' },
      { id: 'overlay', label: 'Overlay', var: '--overlay', type: 'color', value: '#ffffff' },
    ]),
  })
  const r = lintTweaks(dir)
  assert.equal(r.length, 1)
  assert.match(r[0], /Overlay.*默认值不一致/)
})

test('components: rejects ../ relative src/href paths', () => {
  const read = (f) => f === 'components/hero-pic.html' ? '<div class="hp"><img src="../assets/a.png"></div>' : null
  const r = expandComponents('<c-hero-pic />', { read, page: 'home.html' })
  assert.ok(r.errors.some((e) => e.code === 'rel-path'), JSON.stringify(r.errors))
})

test('lintTweaks: detects mismatched :root default and invalid <html> attr value', (t) => {
  const dir = mk(t, {
    'tokens.css': ':root { --density: 2; }\n',
    'app.css': '.card { padding: calc(16px * var(--density)); }\n[data-layout="list"] .card { padding: 8px }\n',
    'home.html': '<!doctype html><html lang="zh" data-layout="bogus"><head></head><body><div class="card">x</div></body></html>',
    'tweaks.json': JSON.stringify({
      tweaks: [
        { id: 'd', label: '密度', var: '--density', min: 0.8, max: 2, value: 1 },
        { id: 'l', label: '版式', attr: 'data-layout', options: ['grid', 'list'], value: 'grid' },
      ],
    }),
  })
  const list = lintTweaks(dir)
  assert.ok(list.some((x) => /默认值不一致/.test(x)), JSON.stringify(list))
  assert.ok(list.some((x) => /bogus/.test(x)), JSON.stringify(list))
})

test('lintAnnotations: detects invalid type/status, dangling related id, and fragile nth-child selector', (t) => {
  const dir = mk(t, {
    'home.html': '<h1>首页</h1>',
    'annotations.json': JSON.stringify([
      { id: 'a1', page: 'home.html', title: '规则', type: 'weird', status: 'draft', related: ['nope'], selector: 'div > div:nth-child(2)' },
    ]),
  })
  const list = lintAnnotations(dir)
  assert.ok(list.some((x) => /weird/.test(x)), JSON.stringify(list))
  assert.ok(list.some((x) => /draft/.test(x)), JSON.stringify(list))
  assert.ok(list.some((x) => /nope/.test(x)), JSON.stringify(list))
  assert.ok(list.some((x) => /脆弱/.test(x)), JSON.stringify(list))
})

test('picker.js DOM checks: pagefit, margin, emlayout, emtable, viewport, fakeshell, emfx textclip, dgdepth', async (t) => {
  const browser = createBrowser()
  if (!browser.available()) return t.skip('no headless browser')
  t.after(() => browser.stop())
  const hub = createHub({ parents: () => [] })
  t.after(() => hub.closeAll())
  const dir = mk(t, {
    'resume.html': '<!doctype html><html><head><meta name="dsh-design" content="resume"><style>html,body{margin:0;padding:0;font-size:14px}.tall{height:1400px}</style></head><body><p style="margin:4px">贴边简历文字</p><div class="tall"></div></body></html>',
    'mail.html': '<!doctype html><html><head><meta name="dsh-design" content="email"><style>.row{display:flex;gap:12px}</style></head><body><div class="row"><div>A</div><div>B</div></div></body></html>',
    'app.html': '<!doctype html><html><head><meta name="dsh-design" content="app"><style>body{margin:0}.isl{position:fixed;top:11px;left:132px;width:126px;height:34px;background:#000;border-radius:17px}</style></head><body><div class="isl"></div><main style="padding-top:70px">内容</main></body></html>',
    'hmi.html': '<!doctype html><html><head><meta name="dsh-design" content="embedded 800x480"><style>body{margin:0;width:800px;height:480px}.t{font-size:28px;background:linear-gradient(#f00,#00f);-webkit-background-clip:text;color:transparent;box-shadow:0 4px 32px #000}</style></head><body><div class="t">状态</div></body></html>',
  })
  const entry = await hub.open({ kind: 'file', root: dir })
  const run = (file, kind, w, h) => browser.withPage({ url: `${entry.origin}/${file}`, w, h }, (p) => p.eval(`window.__dshDesign.check(${JSON.stringify(kind)})`))

  const rRes = await run('resume.html', 'resume', 794, 1123)
  assert.ok(rRes.issues.some((i) => i.type === 'pagefit'), JSON.stringify(rRes.issues))
  assert.ok(rRes.issues.some((i) => i.type === 'margin'), JSON.stringify(rRes.issues))

  const rMail = await run('mail.html', 'email', 640, 960)
  assert.ok(rMail.issues.some((i) => i.type === 'emlayout') && rMail.issues.some((i) => i.type === 'emtable'), JSON.stringify(rMail.issues))

  const rApp = await run('app.html', 'app', 390, 844)
  assert.ok(rApp.issues.some((i) => i.type === 'viewport') && rApp.issues.some((i) => i.type === 'fakeshell'), JSON.stringify(rApp.issues))

  const rHmi = await run('hmi.html', 'embedded', 800, 480)
  const fxList = rHmi.issues.filter((i) => i.type === 'emfx').flatMap((i) => i.fx || [])
  assert.ok(fxList.includes('textclip') && fxList.includes('shadow'), JSON.stringify(rHmi.issues))

  // 确认 detailOf 覆盖全部新增检查码
  for (const code of ['pagefit', 'margin', 'emlayout', 'emtable', 'viewport', 'fakeshell', 'emweight', 'dgdepth', 'dgpos', 'imgalt']) {
    assert.ok(detailOf({ type: code, kind: 'resume', h: 1400, vh: 1123, px: 4, min: 48, display: 'flex', n: 4, weights: '400 / 500 / 700 / 900' }).length > 0, `empty detailOf for ${code}`)
  }
})
