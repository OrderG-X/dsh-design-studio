/**
 * <ds-page>, the frame for panels which allow no frames:
 *   node --test test/test-v32-page-frame.mjs
 *
 * Real pages and the real picker.js, under the same Content Security Policy as the panel of Grok Build.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import { after, test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { createBrowser } from '../lib/browser.js'
import { bundle, inlinePicker } from '../lib/bundle.js'
import { compile, SCOPE, splitPage } from '../lib/standalone/page-code.js'

const lib = file => fs.readFileSync(new URL('../lib/' + file, import.meta.url), 'utf8')
const PICKER = lib('picker.js')
const bundled = lib('bundle.js')
const SHIM = bundled.slice(bundled.indexOf('function appShim(C, D) {'), bundled.indexOf('/** 垫片连同配置打成一个 <script>'))

const CSP = "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; media-src data: blob:; worker-src blob:; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; sandbox allow-scripts"
const browser = createBrowser()
after(() => browser.destroy())
const live = (name, fn) => test(name, { skip: browser.available() ? false : 'no Chromium', timeout: 60_000 }, fn)

/** Pages as the studio bundles them, in frames 390 × 700, drawn at the scale of 0.5. */
async function show(t, pages, fn, { files = {}, strict = false } = {}) {
  const split = pages.map((html, i) => splitPage(bundle(html, {
    key: `p${i}.html`, base: `http://127.0.0.1:9/p${i}.html`, mode: 'mcp-app', read: rel => (files[rel] === undefined ? null : Buffer.from(files[rel])),
    tail: inlinePicker(PICKER, '', `http://127.0.0.1:9/p${i}.html`, '', '', { app: true }),
  }), { run: !strict }))
  const code = `${lib('standalone/web/page-frame.js')}
const tools = installPageFrames({
  scope: ${JSON.stringify(SCOPE)}, picker: ${compile([{ code: PICKER }]).code}, store: function (${SCOPE.join(', ')}, $) { (${SHIM.trim()})($.config, $.data) },
  pages: { ${split.filter(page => page.code).map(page => `${JSON.stringify(page.id)}: ${page.code}`).join(',\n')} },
})
window.outside = []
addEventListener('message', event => { heard.push({ from: [...document.querySelectorAll('ds-page')].findIndex(frame => frame.contentWindow === event.source), ...event.data }) })
for (const type of ['click', 'keydown', 'pointerdown']) for (const capture of [true, false]) { addEventListener(type, () => outside.push(type), capture); document.addEventListener(type, () => outside.push(type), capture) }
window.page = i => document.querySelectorAll('ds-page')[i].frame
window.loads = 0;
${JSON.stringify(split.map(page => page.html))}.forEach((html, i) => {
  const frame = document.createElement('ds-page')
  frame.style.cssText = 'position:absolute;top:60px;width:390px;height:700px;transform-origin:0 0;transform:scale(.5);left:' + (40 + i * 220) + 'px'
  frame.addEventListener('load', () => loads++)
  frame.srcdoc = html
  document.body.append(frame)
})`
  const server = http.createServer((req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*')
    if (process.env.DUMP) fs.writeFileSync(process.env.DUMP, code)
    if (req.url === '/app.js') return res.setHeader('Content-Type', 'text/javascript; charset=utf-8').end(code)
    if (req.url === '/lead.js') return res.setHeader('Content-Type', 'text/javascript').end("window.heard = []; window.problems = []; addEventListener('error', event => problems.push(event.message + ' ' + event.lineno + ':' + event.colno))")
    if (req.url !== '/') return res.writeHead(404).end()
    res.setHeader('Content-Security-Policy', CSP) // As in the panel it has no origin: reading window.localStorage throws.
    res.setHeader('Content-Type', 'text/html; charset=utf-8')
    res.end('<!doctype html><meta charset="utf-8"><style>body{margin:0;background:#ddd;height:2000px}</style><body><script src="/lead.js"></script><script type="module" src="/app.js"></script>')
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => { server.closeAllConnections(); server.close() })
  await browser.withPage({ url: `http://127.0.0.1:${server.address().port}/`, w: 1000, h: 800 }, async page => {
    const ui = {
      ...page, run: page.eval, split,
      in: (code, i = 0) => page.eval(`(() => { const { window, document } = page(${i}); return (${code}) })()`),
      async until(expression) {
        for (const deadline = Date.now() + 4000; ; await delay(30)) {
          const value = await page.eval(`(() => { try { return ${expression} } catch { return null } })()`)
          if (value) return value
          if (Date.now() > deadline) assert.fail(`never: ${expression}\n${await page.eval('JSON.stringify([problems, heard]).slice(0, 2000)')}`)
        }
      },
      tell: (message, i = 0) => page.eval(`page(${i}).host.contentWindow.postMessage(${JSON.stringify({ dshDesign: 1, ...message })}, '*')`),
    }
    await ui.until(`loads === ${pages.length}`)
    await fn(ui)
  })
}

const HOME = `<!doctype html><html lang="en" class="day"><head><title>Home</title><style>
:root{--ink:rgb(1, 2, 3)} html{scroll-behavior:auto} body{margin:0;background:rgb(250, 240, 230);font:16px/1.5 sans-serif;color:var(--ink)}
h1{margin:0;font-size:10vw} .tall{height:200vh} .bar{position:fixed;left:0;right:0;bottom:0;height:50px;background:red}
.box{width:100px;height:40px;margin:20px} @media (max-width:500px){.box{width:77px}} @media (min-width:501px){.box{width:99px}}
html.day .box{color:rgb(9, 9, 9)} dialog::backdrop{background:rgb(0, 0, 9)}
</style></head><body onload="mark('loaded')"><h1>Title</h1><button class="box" onclick="add(2); return false">Add</button><p id="n">0</p>
<a id="go" href="about.html?x=1">About</a><a id="down" href="#end">Down</a><dialog id="d">Hi<button onclick="document.getElementById('d').close()">x</button></dialog><div id="list"></div>
<div class="tall"></div><p id="end">End</p><nav class="bar">Bar</nav>
<script>
  let n = 0
  var marks = []
  function mark(what) { marks.push(what) }
  function add(by) { n += by; document.getElementById('n').textContent = n; localStorage.setItem('n', n) }
  window.total = 5
  mark('w' + innerWidth + ' ' + total + ' ' + (matchMedia('(max-width: 400px)').matches ? 'narrow' : 'wide'))
  document.addEventListener('DOMContentLoaded', () => mark('ready ' + document.title))
  document.getElementById('list').innerHTML = '<button id="late" onclick="add(10)">late</button>'
  addEventListener('scroll', () => { marks.scrolled = scrollY })
</script><script type="module">import { word } from './js/a.js'; document.documentElement.dataset.word = word()</script></body></html>`
const FILES = { 'js/a.js': 'import tail, { head as front } from "./b.js"; export function word() { return front + tail }', 'js/b.js': 'export const head = "he"; export default "llo"' }

live('A page runs like in an iframe', t => show(t, [HOME, HOME], async ui => {
  assert.equal(ui.split[0].error, '')
  assert.deepEqual(await ui.in('window.marks.slice()'), ['w390 5 narrow', 'ready Home', 'loaded'])
  await ui.until(`page(0).page.dataset.word === 'hello'`)
  const style = (selector, name) => ui.in(`getComputedStyle(document.querySelector('${selector}')).${name}`)
  assert.equal(await style('body', 'color'), 'rgb(1, 2, 3)', ':root')
  assert.equal(await style('.box', 'width'), '77px', '@media means the width of the page')
  assert.equal(await style('.box', 'color'), 'rgb(9, 9, 9)', 'classes of <html>')
  assert.equal(await style('h1', 'fontSize'), '39px', 'vw')
  assert.equal(await style('.tall', 'height'), '1400px', 'vh')
  assert.equal(await ui.run('getComputedStyle(page(0).view).backgroundColor'), 'rgb(250, 240, 230)', 'The background of <body> covers the window')
  // Its own coordinates, whatever the canvas does with it.
  assert.deepEqual(await ui.in(`(r => [r.x, r.y, r.width, r.height])(document.querySelector('.bar').getBoundingClientRect())`), [0, 650, 390, 50])
  assert.equal(await ui.in(`document.elementFromPoint(100, 680).className`), 'bar')
  // Resizing.
  await ui.run(`page(0).host.style.width = '600px'`)
  await ui.until(`getComputedStyle(page(0).document.querySelector('.box')).width === '99px'`)
  assert.equal(await style('h1', 'fontSize'), '60px')
  assert.equal(await ui.in(`document.styleSheets[1].cssRules[7].media.mediaText`), '(max-width: 500px)', 'Whoever reads the rules sees what was written')
  assert.equal(await ui.in(`document.styleSheets[1].cssRules[0].selectorText`), ':root')
  assert.match(await ui.in(`document.styleSheets[1].cssRules[3].cssText`), /font-size: 10vw/)
}, { files: FILES }))

live('What is done in a page stays in it', t => show(t, [HOME, HOME], async ui => {
  const center = (selector, i = 0) => ui.run(`(() => { const [x, y] = (r => page(${i}).outside(r.x + r.width / 2, r.y + r.height / 2))(page(${i}).document.querySelector('${selector}').getBoundingClientRect()); return [x, y] })()`)
  const click = async (selector, i) => { await ui.click(...await center(selector, i)) }
  await ui.in(`document.addEventListener('click', event => { window.at = [Math.round(event.clientX), Math.round(event.clientY), event.target.localName] })`)
  await click('.box')
  assert.equal(await ui.in(`document.getElementById('n').textContent`), '2')
  assert.equal(await ui.in(`document.getElementById('n').textContent`, 1), '0')
  const box = await ui.in(`(r => [Math.round(r.x + r.width / 2), Math.round(r.y + r.height / 2), 'button'])(document.querySelector('.box').getBoundingClientRect())`)
  const at = await ui.in('window.at')
  assert.ok(Math.abs(at[0] - box[0]) <= 2 && Math.abs(at[1] - box[1]) <= 2 && at[2] === 'button', JSON.stringify([at, box]))
  assert.deepEqual(await ui.run('outside'), [])
  await click('#late')
  assert.equal(await ui.in(`document.getElementById('n').textContent`), '12', 'A handler in HTML which a script wrote')
  await ui.until(`heard.some(m => m.dsApp && m.op === 'set' && m.k === 'n' && m.v === '12')`) // Storage goes through the canvas.
  // Links ask the canvas. Anchors scroll the page and nothing around it.
  await click('#go')
  await ui.until(`heard.some(m => m.type === 'nav' && /about\\.html$/.test(m.path))`)
  await click('#down')
  await ui.until('page(0).scroller.scrollTop > 500')
  await ui.until('page(0).window.marks.scrolled > 500')
  assert.equal(await ui.run('scrollY'), 0)
  assert.equal(await ui.in('document.documentElement.scrollTop === window.scrollY && window.scrollY > 500'), true)
  assert.equal(await ui.run('location.pathname'), '/')
  // A dialog is on top of its page, not of the panel.
  await ui.in('window.scrollTo(0, 0)')
  await ui.in(`document.getElementById('d').showModal()`)
  const [dialog, back] = await ui.in(`[document.getElementById('d').getBoundingClientRect(), document.querySelector('ds-backdrop').getBoundingClientRect()].map(r => [r.x, r.y, r.right, r.bottom])`)
  assert.ok(dialog[0] > 0 && dialog[2] < 390 && Math.abs((dialog[1] + dialog[3]) / 2 - 350) < 2, String(dialog))
  assert.deepEqual(back, [0, 0, 390, 700])
  assert.equal(await ui.in(`getComputedStyle(document.querySelector('ds-backdrop')).backgroundColor`), 'rgb(0, 0, 9)')
  await click('#d button')
  assert.equal(await ui.in(`document.getElementById('d').open || !!document.querySelector('ds-backdrop')`), false)
  await click('.box', 1)
  assert.equal(await ui.in(`document.getElementById('n').textContent`, 1), '2')
}, { files: FILES }))

live('picker.js works in it', t => show(t, [HOME, HOME], async ui => {
  await ui.until(`heard.some(m => m.type === 'hello' && m.from === 0) && heard.some(m => m.type === 'hello' && m.from === 1)`)
  await ui.tell({ type: 'init', relay: true, lang: 'en' })
  await ui.until(`heard.some(m => m.type === 'ready' && m.from === 0)`)
  await ui.tell({ type: 'pick', on: true, scale: 0.5, lang: 'en' })
  await delay(150)
  const [x, y] = await ui.run(`(() => { const r = page(0).document.querySelector('.box').getBoundingClientRect(); return page(0).outside(r.x + 20, r.y + 10) })()`)
  await ui.click(x, y)
  const picked = await ui.until(`heard.find(m => m.type === 'picked' || m.type === 'select' || m.type === 'pick')`)
  assert.match(JSON.stringify(picked), /button/)
  assert.equal(await ui.in(`document.getElementById('n').textContent`), '0', 'Choosing is not pressing')
}, { files: FILES }))

live('A page of someone else does not run', t => show(t, [HOME], async ui => {
  assert.equal(await ui.in(`document.getElementById('n').textContent`), '0')
  assert.equal(await ui.in('window.marks'), undefined)
  await ui.until(`heard.some(m => m.type === 'hello')`)
}, { files: FILES, strict: true }))

const MODULES = `<!doctype html><title>Modules</title><p id="n"></p><p id="m"></p><button id="b">+</button>
<script type="module">import { count, step as by, add, on } from './js/count.js'; import * as all from './js/again.js'; import { count as passed } from './js/again.js'
const show = () => { document.getElementById('n').textContent = [count, all.count, passed, \`\${count}\`, JSON.stringify({ count, by }), count > 0 ? count : 'none'].join(' ') }
const own = [7].map(n => n + 1)[0]
document.getElementById('b').onclick = () => { add(); show(); document.body.dataset.on = on(); document.body.dataset.own = own }
show()</script>
<script type="module">import { a } from './js/a.js'; document.body.dataset.cycle = a()</script>
<script type="module">document.getElementById('m').textContent = [typeof import.meta.url, new URL('x.png', import.meta.url).pathname, import.meta.env === undefined].join(' ')</script>
<script type="module">throw Error('mine')</script>
<script type="module">this is not a script</script>
<script type="module">document.body.dataset.last = 'ran'</script>`
const MODULE_FILES = {
  'js/count.js': 'export let count = 0\nexport let on = function () { return this === undefined }\nconst step = 2\nexport { step }\nexport function add() { count += step }',
  'js/again.js': 'export * from "./count.js"',
  'js/a.js': 'import { b } from "./b.js"\nexport const a = () => b() + 1\nexport const one = 1', 'js/b.js': 'import { one } from "./a.js"\nexport const b = () => one + 1',
}
live('Modules see values which change, know their address, and fail one by one', t => show(t, [MODULES], async ui => {
  const text = id => ui.in(`document.getElementById('${id}').textContent`)
  await ui.until(`page(0).document.body.dataset.last === 'ran'`)
  assert.equal(await text('n'), '0 0 0 0 {"count":0,"by":2} none')
  assert.equal(await text('m'), 'string /x.png true')
  await ui.in(`document.getElementById('b').click()`)
  assert.equal(await text('n'), '2 2 2 2 {"count":2,"by":2} 2')
  assert.deepEqual(await ui.in('({ ...document.body.dataset })'), { cycle: '3', last: 'ran', on: 'true', own: '8' })
  assert.match(ui.split[0].error, /./)
}, { files: MODULE_FILES }))

const LETTERS = (html, more = '') => `<!doctype html><style>html{${html}} :root{--gap:2rem} body{margin:0;font-size:1.6rem} #a{width:10rem;padding-left:var(--gap)} .h-\\[3rem\\]{height:3rem} .w-\\[50vw\\]{width:50vw} .wide{font-size:20px} @media (min-width:20rem){#c{width:7rem}} ${more}</style><div id="a"></div><div id="b" style="width:4rem" class="h-[3rem]"></div><div id="c" class="w-[50vw]"></div><div id="d" class="w-[50vw]"></div>`
live('rem means the letter size of the page', t => show(t, [LETTERS('font-size:62.5%'), LETTERS(''), LETTERS('font-size:1.25rem'), LETTERS('font-size:10px')], async ui => {
  const sizes = i => ui.in(`(style => [style('a').width, style('a').paddingLeft, style('b').width, style('b').height, style('c').width, style('d').width, getComputedStyle(document.body).fontSize, getComputedStyle(document.documentElement).fontSize])(id => getComputedStyle(document.getElementById(id)))`, i)
  assert.deepEqual(await sizes(0), ['100px', '20px', '40px', '30px', '70px', '195px', '16px', await ui.run(`getComputedStyle(Object.assign(document.body.appendChild(document.createElement('p')), { style: 'font-size:62.5%' })).fontSize`)])
  assert.deepEqual(await sizes(1), ['160px', '32px', '64px', '48px', '112px', '195px', '25.6px', '16px'])
  assert.deepEqual(await sizes(2), ['200px', '40px', '80px', '60px', '140px', '195px', '32px', '20px'])
  assert.equal(await ui.in(`document.styleSheets[1].cssRules[3].cssText`), '#a { width: 10rem; padding-left: var(--gap); }', 'Whoever reads the rules sees what was written')
  // Scripts which fit the letter size to the window.
  for (const [i, size] of [[0, 20], [1, 12], [2, 8]]) {
    await ui.in(`document.documentElement.style.fontSize = '${size}px'`, i)
    await ui.until(`getComputedStyle(page(${i}).document.getElementById('a')).width === '${size * 10}px'`)
  }
  await ui.in(`document.getElementById('b').style.width = '5rem'`, 1)
  await ui.until(`getComputedStyle(page(1).document.getElementById('b')).width === '60px'`)
  await ui.in(`document.documentElement.className = 'wide'`, 3)
  await ui.until(`getComputedStyle(page(3).document.getElementById('a')).width === '200px'`)
}))

/** Runs modules without a browser. */
async function runModules(entry, files) {
  const page = splitPage(bundle(`<!doctype html><script type="module">${entry}</script>`, { key: 'p.html', base: 'http://127.0.0.1:9/p.html', mode: 'mcp-app', read: rel => (files[rel] === undefined ? null : Buffer.from(files[rel])) }))
  assert.equal(page.error, '')
  const out = [], late = []
  const own = { window: { out }, setTimeout }
  new Function(`return (${page.code})`)()(...SCOPE.map(name => own[name]), { names() {}, handlers() {}, module: run => late.push(run), failed: error => { throw error } })
  await Promise.all(late.map(run => run()))
  return out
}
test('An imported name is not mixed up with others of the same name', async () => {
  const files = { 'v.js': 'export let v = 1; export const up = () => { v++ }' }
  const cases = {
    'window.out.push(v)': [1, 2], 'const o = { v: 5, w: v }; window.out.push(o.v, o.w)': [5, 1, 5, 2], 'const o = { v() { return v } }; window.out.push(o.v())': [1, 2],
    'window.out.push(((a, { v }) => v)(0, { v: 9 }))': [9, 9], 'try { throw 4 } catch (v) { window.out.push(v) }': [4, 4], 'const f = function (v) { return v }; window.out.push(f(3))': [3, 3],
    'let a = 0, v = 6; window.out.push(v)': [6, 6], 'for (const v of [8]) window.out.push(v)': [8, 8], 'const { x: v } = { x: 5 }; window.out.push(v)': [5, 5],
    'window.out.push(true ? v : 0, [v][0], `${v + 1}`)': [1, 1, '2', 2, 2, '3'], 'switch (1) { case v: window.out.push("one"); break; default: window.out.push("more") }': ['one', 'more'],
    'class A { static get v() { return 3 } get w() { return v } } window.out.push(A.v, new A().w)': [3, 1, 3, 2], 'if (v) { window.out.push(v) }': [1, 2],
  }
  for (const [body, expected] of Object.entries(cases)) {
    assert.deepEqual(await runModules(`import { v, up } from './v.js'; const go = () => { ${body} }; go(); up(); go()`, files), expected, body)
  }
})
