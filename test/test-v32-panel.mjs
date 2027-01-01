import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { button, openPanel } from './fixtures/native-canvas/panel.mjs'

/** The panel of Grok Build as somebody uses it: real clicks in the whole canvas, the real daemon behind it. */
const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'studio-v32-use-')))
after(() => fs.rmSync(root, { recursive: true, force: true }))
process.env.DESIGN_STUDIO_HOME = path.join(root, 'studio')
process.env.DESIGN_STUDIO_OFFLINE = '1'
process.env.DESIGN_STUDIO_LOCK_DIR = path.join(root, 'locks')
const { startDaemon } = await import('../lib/standalone/daemon.js')
const { createBrowser, findBrowser } = await import('../lib/browser.js')
const { createLibrary } = await import('../lib/works.js')
const { resolveStudioPaths } = await import('../lib/paths.js')
const needsChrome = { skip: !findBrowser() && 'no Chromium browser', timeout: 90_000 }

const page = (title, heading) => `<!doctype html><html lang="zh"><head><meta charset="utf-8"><title>${title}</title><style>:root{--brand:#264653}body{margin:0;font:16px sans-serif;background:#fff7ee}h1{margin:40px}.cta{margin:0 40px;padding:10px 20px;border:0;background:var(--brand);color:#fff}</style></head><body><h1><span>${heading}</span></h1><button class="cta">选一款</button></body></html>`

/** `fn(ui, at)` with the panel of a new project on screen. */
async function use(t, name, fn, { target = 'index.html', index = page('咖啡', '新烘的豆子'), before, openWindow, ...options } = {}) {
  const home = path.join(root, name), dir = path.join(home, 'shop')
  fs.mkdirSync(dir, { recursive: true })
  fs.mkdirSync(path.join(home, '.cursor'))
  fs.writeFileSync(path.join(dir, 'index.html'), index)
  fs.writeFileSync(path.join(dir, 'order.html'), page('订单', '我的订单'))
  const paths = resolveStudioPaths({ mode: 'standalone', home, rootDir: path.join(home, '.design-studio') })
  const failures = []
  const start = () => startDaemon({ paths, idleMs: 0, ...(openWindow && { openWindow }), log: error => failures.push(error) })
  let daemon = await start()
  const browser = createBrowser()
  t.after(async () => { await browser.destroy(); await daemon.close() })
  const { sessionId } = daemon.sessions.open({ workspace: dir })
  const tool = (tool, args = {}) => daemon.host.callTool(sessionId, tool, args, { pane: true, owner: 'mcp' })
  before?.({ dir, paths })
  await tool('preview_page', { target })
  const { canvasFile } = (await tool('open_studio')).structuredContent
  await openPanel(browser, canvasFile, async ui => {
    await fn(ui, { dir, tool, stop: () => daemon.close(), start: async () => { daemon = await start() }, write: (file, text) => fs.writeFileSync(path.join(dir, file), text), read: file => fs.readFileSync(path.join(dir, file), 'utf8'), has: file => fs.existsSync(path.join(dir, file)), queued: () => daemon.outbox.list(sessionId).items })
    assert.deepEqual(await ui.problems(), [])
  }, options)
  assert.deepEqual(failures.map(error => error.stack || error), [])
}
async function until(fn, what) {
  for (const deadline = Date.now() + 12_000; ; await delay(40)) {
    const value = await fn()
    if (value) return value
    if (Date.now() > deadline) assert.fail('never: ' + what)
  }
}
/** Points at something in the page, until the bar with what one can do with it is there. */
async function select(ui, selector) {
  await ui.press(button('选择'))
  await until(async () => { await ui.tap(selector); await delay(200); return ui.app(`!!${button('问 AI')}`) }, 'the bar next to ' + selector)
}
const write = text => `(() => { const at = document.querySelector('[contenteditable]'); at.textContent = ${JSON.stringify(text)}; at.dispatchEvent(new InputEvent('input', { bubbles: true })); at.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })) })()`
const key = (name, more) => `document.querySelector('.ddp-stage').dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(name)}, bubbles: true, cancelable: true, composed: true, ...${JSON.stringify(more)} }))`

test('pointing at something and asking for a change reaches AI with its place', needsChrome, t => use(t, 'ask', async (ui, at) => {
  assert.deepEqual(await ui.app(`(r => [r.x, r.y, r.width - innerWidth, r.height - innerHeight])(document.querySelector('#ds-root').getBoundingClientRect())`), [0, 0, 0, -48], 'All of it, but for the zoom bar of the host')
  await select(ui, '.cta')
  await ui.press(button('问 AI'))
  await ui.type('换成深绿')
  await ui.press(`document.querySelector('.ddp-floatchat .send:not(:disabled)')`)
  const [message] = await until(() => { const list = at.queued(); return list.length && list }, 'the message')
  assert.match(message.text, /换成深绿/)
  assert.match(message.text, /index\.html/)
  assert.match(message.text, /cta/)
}))

// The host does not let a panel submit forms or ask with confirm(). The fixture has the same policy.
test('a message goes with its button and with Enter, a deleted note comes back', needsChrome, t => use(t, 'forms', async (ui, at) => {
  const field = '.ddp-floatchat input'
  await ui.type('第一句', field)
  await ui.press(`document.querySelector('.ddp-floatchat .send:not(:disabled)')`)
  await until(() => at.queued().length === 1, 'the message sent with the button')
  await ui.type('第二句', field)
  await ui.tapOn(`document.querySelector('${field}')`)
  await ui.enter()
  await until(() => at.queued().length === 2, 'the message sent with Enter')
  assert.deepEqual(at.queued().map(({ text }) => text), ['第一句', '第二句'])
  await ui.press(`document.querySelector('.dd-screen-more')`)
  await ui.press(button('双击只看这一屏'))
  await ui.press(button('删除'))
  await until(() => !at.read('annotations.json').includes('第一条'), 'the note is gone')
  await ui.press(button('撤销'))
  await until(() => at.read('annotations.json').includes('第一条'), 'the note is back')
}, { w: 1100, before: ({ dir }) => fs.writeFileSync(path.join(dir, 'annotations.json'), JSON.stringify([{ id: 'a', page: 'index.html', title: '第一条' }])) }))

const windows = []
const openWindow = async url => { windows.push(url); return { mode: 'app' } }
test('sharing starts in the separate window, not in the panel', needsChrome, t => use(t, 'share', async ui => {
  await ui.press(button('分享'))
  for (const [tab, go, title] of [['手机预览', '开启手机预览', 1], ['在线链接', null, 2]]) {
    if (title > 1) await delay(3100) // Until then it is the window which has just been opened.
    await ui.press(`[...document.querySelectorAll('.dd-sheet [role=tab]')].find(e => e.textContent.trim() === ${JSON.stringify(tab)})`)
    await ui.press(`[...document.querySelectorAll('.dd-shbd .dd-bt.pri')].find(e => !e.disabled${go ? ` && e.textContent.trim() === ${JSON.stringify(go)}` : ''})`)
    await until(() => windows.length === title, 'the window for ' + tab)
  }
  assert.match(await ui.app('document.body.innerText'), /分享要在独立窗口里开/)
}, { openWindow }))

test('a project AI wants to run is confirmed in the separate window, and refused from the panel', needsChrome, t => use(t, 'run', async (ui, at) => {
  windows.length = 0
  const { text } = await at.tool('compare_design', { screen: 'index.html', url: 'device' })
  assert.match(text, /确认/, text)
  await ui.press(button('打开独立窗口'))
  await until(() => windows.length === 1, 'the window')
  await ui.until(button('取消'))
  await ui.press(button('取消'))
  await ui.until(`!${button('打开独立窗口')}`)
  assert.equal(windows.length, 1)
}, { openWindow, before: ({ dir }) => { fs.mkdirSync(path.join(dir, 'device', 'qml'), { recursive: true }); fs.writeFileSync(path.join(dir, 'device', 'qml', 'Main.qml'), 'import QtQuick\nItem {}\n') } }))

test('words are changed on the page without a reload, and undone', needsChrome, t => use(t, 'words', async (ui, at) => {
  await select(ui, 'h1 span')
  const starts = ui.starts
  await ui.press(button('改字'))
  // What was selected is what is edited. Nobody has to click it a second time.
  await until(() => ui.design(`!!document.querySelector('h1 [contenteditable]')`), 'the cursor in the heading')
  await ui.design(write('今天的豆子'))
  await until(() => at.read('index.html').includes('今天的豆子'), 'the change in the file')
  assert.equal(ui.starts, starts)
  await ui.again(starts)
  assert.equal(await ui.design(`document.querySelector('h1').textContent`), '今天的豆子')
  await ui.press(button('退出'))
  await ui.app(`document.querySelector('.ddp-stage').focus()`)
  await ui.app(key('z', { metaKey: true }))
  await until(() => at.read('index.html').includes('新烘的豆子'), 'the undone change')
  await until(async () => await ui.design(`document.querySelector('h1').textContent`) === '新烘的豆子', 'the old heading')
  // The file is again what it was before the first change. The next one still finds its place.
  await select(ui, 'h1 span')
  await ui.press(button('改字'))
  await until(() => ui.design(`!!document.querySelector('h1 [contenteditable]')`), 'the cursor in the heading again')
  await ui.design(write('明天的豆子'))
  await until(() => at.read('index.html').includes('明天的豆子'), 'the change after the undo')
}))

test('a colour of the whole design is saved in both screens, what is open stays open', needsChrome, t => use(t, 'theme', async (ui, at) => {
  await ui.press(button('整套主题'))
  await ui.until(`document.querySelector('.dd-sheet input[type=color]')`)
  assert.doesNotMatch(await ui.app(`document.querySelector('.dd-sheet').innerText`), /\bds\b/, 'Our own variables are not part of the design')
  await ui.type('#aa3300', '.dd-sheet input[type=color]')
  await ui.press(`(b => b && !b.disabled ? b : null)(${button('保存')})`)
  await until(() => ['index.html', 'order.html'].every(file => at.read(file).includes('#aa3300')), 'the colour in the files')
  await until(async () => await ui.design(`getComputedStyle(document.querySelector('.cta')).backgroundColor`) === 'rgb(170, 51, 0)', 'the colour on the page')
  await ui.until(`document.querySelector('.dd-sheet input[type=color]')`)
}))

test('an earlier version is looked at, and comes back after a question', needsChrome, t => use(t, 'versions', async (ui, at) => {
  await select(ui, 'h1 span')
  await ui.press(button('改字'))
  await until(() => ui.design(`!!document.querySelector('h1 [contenteditable]')`), 'the cursor in the heading')
  const starts = ui.starts
  await ui.design(write('今天的豆子'))
  await ui.again(starts)
  await ui.press(button('版本'))
  await ui.until(`document.querySelectorAll('.dd-vc').length > 2`)
  await ui.press(`[...document.querySelectorAll('.dd-vc')].at(-1)`)
  await until(async () => await ui.design(`document.querySelector('h1').textContent`) === '新烘的豆子', 'the earlier version')
  assert.match(at.read('index.html'), /今天的豆子/)
  await ui.press(button('回到这一版'))
  await ui.press(`[...document.querySelectorAll('dialog[open] button')].find(e => e.textContent.trim() === '回到这一版')`)
  await until(() => at.read('index.html').includes('新烘的豆子'), 'the restored file')
}))

test('a screen is copied, pasted and removed, also without a clipboard', needsChrome, t => use(t, 'screens', async (ui, at) => {
  await ui.app(`Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: () => Promise.reject(new Error('refused')), readText: () => Promise.reject(new Error('refused')) } })`)
  const more = `document.querySelector('.dd-screen-more')`
  await ui.press(more)
  await ui.press(button('复制屏幕'))
  await ui.toast('已复制 1 屏')
  await ui.press(more)
  await ui.press(button('粘贴屏幕'))
  await until(() => at.has('index-copy.html'), 'the copy')
  await ui.until(`document.querySelectorAll('ds-page.ddp-frame.cur').length === 3`)
  await ui.press(more)
  await ui.press(button('移除屏幕'))
  await until(() => !at.has('index-copy.html') || !at.has('index.html'), 'the removed screen')
}))

test('a drawing goes to AI as a picture, exports land in the project', needsChrome, t => use(t, 'pictures', async (ui, at) => {
  const starts = ui.starts
  await ui.press(button('标注'))
  await ui.until(button('荧光笔'))
  const drag = (type, x, y) => `document.elementFromPoint(${x}, ${y}).dispatchEvent(new PointerEvent('${type}', { bubbles: true, composed: true, cancelable: true, clientX: ${x}, clientY: ${y}, pointerId: 1, isPrimary: true, buttons: ${type === 'pointerup' ? 0 : 1}, pointerType: 'mouse' }))`
  for (const step of [drag('pointerdown', 300, 180), drag('pointermove', 340, 200), drag('pointermove', 420, 230), drag('pointerup', 420, 230)]) { await ui.app(step); await delay(30) }
  await ui.press(`(b => b && !b.disabled ? b : null)(${button('加入对话')})`)
  await until(() => at.has('refs') && fs.readdirSync(path.join(at.dir, 'refs')).some(name => name.endsWith('.png')), 'the drawing')
  assert.equal(ui.starts, starts)
  await ui.press(button('导出'))
  await ui.press(button('PDF'))
  await ui.press(button('导出 PDF'))
  const file = path.join(at.dir, 'exports')
  await until(() => fs.existsSync(file) && fs.readdirSync(file).some(name => name.endsWith('.pdf')), 'the PDF')
  assert.equal(fs.readFileSync(path.join(file, fs.readdirSync(file).find(name => name.endsWith('.pdf')))).subarray(0, 5).toString(), '%PDF-')
}))

test('words which could not be written, because the file changed, are kept', needsChrome, t => use(t, 'conflict', async (ui, at) => {
  await select(ui, 'h1 span')
  await ui.press(button('改字'))
  await until(() => ui.design(`!!document.querySelector('h1 [contenteditable]')`), 'the cursor in the heading')
  const starts = ui.starts
  at.write('index.html', at.read('index.html').replace('新烘的豆子', '别人写的'))
  await delay(1500)
  assert.equal(ui.starts, starts) // Not while somebody is writing.
  await ui.design(write('今天的豆子'))
  await ui.again(starts)
  await until(() => ui.app(`document.querySelector('.ddp').innerText.includes('今天的豆子')`), 'the words, to be put somewhere')
  assert.match(at.read('index.html'), /别人写的/)
}))

test('a style which could not be written, because the file changed, stays on the element', needsChrome, t => use(t, 'styles', async (ui, at) => {
  const go = `[...document.querySelectorAll('.dd-bt.pri.go')].find(e => !e.disabled)`
  await select(ui, '.cta')
  await ui.press(button('样式'))
  await ui.until(button('粗'))
  // The panel may start again right after a click, so the click is remembered at once.
  assert.equal(await ui.app(`(async () => {
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
    for (let was; was !== panel.keep;) { was = panel.keep; await wait(150) }
    ${button('粗')}.click()
    await wait(30)
    return JSON.stringify(panel.keep).includes('"font-weight":"700"')
  })()`), true)
  await ui.until(go)
  const starts = ui.starts
  at.write('index.html', at.read('index.html').replace('新烘的豆子', '别人写的'))
  await ui.press(go)
  await ui.again(starts)
  await until(async () => /^(700|bold)$/.test(await ui.design(`getComputedStyle(document.querySelector('.cta')).fontWeight`)), 'the style on the page')
  assert.doesNotMatch(at.read('index.html'), /font-weight/)
  await ui.press(go)
  await until(() => /class="cta"[^>]*font-weight: ?(700|bold)/.test(at.read('index.html')), 'the style in the file')
  assert.match(at.read('index.html'), /别人写的/)
}))

const NOTES = [{ id: 'a', page: 'index.html', title: '第一条' }, { id: 'b', page: 'index.html', title: '第二条' }]
const withNotes = { w: 1100, before: ({ dir }) => fs.writeFileSync(path.join(dir, 'annotations.json'), JSON.stringify(NOTES)) }
const titles = at => { const all = JSON.parse(at.read('annotations.json')); return (all.annotations || all).map(note => note.title) }
const oneScreen = async ui => { await ui.press(`document.querySelector('.dd-screen-more')`); await ui.press(button('双击只看这一屏')) }
const save = `[...document.querySelectorAll('.dd-bt.pri')].find(e => e.textContent.trim() === '保存' && !e.disabled)`

test('a note is saved together with what somebody else has just changed and removed', needsChrome, t => use(t, 'notes', async (ui, at) => {
  await oneScreen(ui)
  await ui.press(button('新增便签'))
  await ui.type('我的', 'input[placeholder="标题"]')
  at.write('annotations.json', JSON.stringify([{ ...NOTES[0], title: '别人改的' }, { id: 'c', page: 'index.html', title: '别人的' }]))
  await ui.press(save)
  await until(() => titles(at).includes('我的'), 'the note in the file')
  assert.deepEqual(titles(at), ['别人改的', '别人的', '我的'])
}, withNotes))

test('a note which somebody else has changed as well is not replaced without a question', needsChrome, t => use(t, 'clash', async (ui, at) => {
  await oneScreen(ui)
  await ui.press(button('修改'))
  await ui.type('我改的', 'input[placeholder="标题"]')
  at.write('annotations.json', JSON.stringify([{ ...NOTES[0], title: '别人改的' }, NOTES[1]]))
  await ui.press(save)
  await ui.toast('这条便签刚被别人改过')
  assert.deepEqual(titles(at), ['别人改的', '第二条'])
  await ui.press(button('重试'))
  await until(() => titles(at)[0] === '我改的', 'the note of the user')
}, withNotes))

test('a note begun before somebody else changed it asks as well, when the panel has restarted meanwhile', needsChrome, t => use(t, 'begun', async (ui, at) => {
  await oneScreen(ui)
  await ui.press(button('修改'))
  const starts = ui.starts
  await ui.type('我改的', 'input[placeholder="标题"]')
  at.write('annotations.json', JSON.stringify([{ ...NOTES[0], title: '别人改的' }, NOTES[1]]))
  await ui.again(starts)
  await ui.until(`document.querySelector('input[placeholder="标题"]')?.value === '我改的'`)
  await ui.press(save)
  await delay(1500)
  assert.deepEqual(titles(at), ['别人改的', '第二条'])
  await ui.press(save)
  await until(() => titles(at)[0] === '我改的', 'the note of the user, after they decided')
}, withNotes))

test('what could not be written stays with its design, also after AI opened another one', needsChrome, t => use(t, 'moved', async (ui, at) => {
  fs.mkdirSync(path.join(at.dir, 'other'))
  at.write('other/index.html', page('别的', '另一套'))
  await select(ui, 'h1 span')
  await ui.press(button('改字'))
  await until(() => ui.design(`!!document.querySelector('h1 [contenteditable]')`), 'the cursor in the heading')
  await at.tool('preview_page', { target: 'other/index.html' })
  const starts = ui.starts
  await ui.design(write('今天的豆子'))
  await ui.again(starts)
  await until(async () => await ui.design(`document.querySelector('h1').textContent`) === '另一套', 'the other design')
  assert.doesNotMatch(at.read('index.html') + at.read('other/index.html'), /今天的豆子/)
  await at.tool('preview_page', { target: 'index.html' })
  await until(() => ui.app(`document.querySelector('.ddp').innerText.includes('今天的豆子')`), 'the words, back at their design')
}))

test('a drawing made while no daemon runs arrives when it is back', needsChrome, t => use(t, 'offline', async (ui, at) => {
  await at.stop()
  await ui.press(button('标注'))
  await ui.until(button('荧光笔'))
  const drag = (type, x, y) => `document.elementFromPoint(${x}, ${y}).dispatchEvent(new PointerEvent('${type}', { bubbles: true, composed: true, cancelable: true, clientX: ${x}, clientY: ${y}, pointerId: 1, isPrimary: true, buttons: ${type === 'pointerup' ? 0 : 1}, pointerType: 'mouse' }))`
  for (const step of [drag('pointerdown', 300, 180), drag('pointermove', 340, 200), drag('pointermove', 420, 230), drag('pointerup', 420, 230)]) { await ui.app(step); await delay(30) }
  await ui.press(`(b => b && !b.disabled ? b : null)(${button('加入对话')})`)
  await until(async () => (await ui.state()).calls.some(call => call.route === 'ref' || call.route === 'export'), 'the picture in the state')
  await delay(3000)
  await at.start()
  await until(() => at.has('refs') && fs.readdirSync(path.join(at.dir, 'refs')).some(name => name.endsWith('.png')), 'the drawing')
}))

const busy = page('咖啡', '新烘的豆子').replace('</body>', `<p>/* CODE */ null</p><script>const $ = selector => document.querySelector(selector); const DATA = 1, CODE = 2, history = 3; const __ds_e = 1; $('h1 span').textContent = '脚本写的'</script></body>`)
test('a page may use the names and marks of the panel itself', needsChrome, t => use(t, 'names', async ui => {
  assert.equal(await ui.design(`document.querySelector('h1').textContent`), '脚本写的')
  assert.equal(await ui.design(`document.querySelector('p').textContent`), '/* CODE */ null')
}, { index: busy }))

test('the scripts of a design by others do not run beside the canvas, also after a change', needsChrome, t => use(t, 'others', async ui => {
  assert.equal(await ui.design(`document.querySelector('h1').textContent`), '新烘的豆子')
  await ui.toast('这是页面当时的样子')
}, { index: busy, before: ({ dir, paths }) => createLibrary({ dir: paths.libraryDir }).put(dir, { title: '咖啡', trust: 'market', hashes: {} }) }))

test('pictures which only a script names are there, also in strings put together and in styles', needsChrome, t => use(t, 'scripted', async (ui, at) => {
  const loaded = selector => until(() => ui.design(`document.querySelector(${JSON.stringify(selector)})?.naturalWidth === 1`), selector)
  for (const id of ['whole', 'made', 'joined', 'html', 'late', 'module', 'case']) await loaded('#' + id)
  assert.match(await ui.design(`document.querySelector('#styled').style.backgroundImage`), /^url\("data:image\/png/)
  assert.equal(await ui.design(`document.querySelector('#whole').getAttribute('data-dsh-src')`), 'assets/a.png')
  assert.equal(await ui.design(`window.broken || 0`), 0)
  assert.equal(await ui.design(`document.body.dataset.kind`), 'true 0')
  await ui.design(`document.querySelector('button').click()`)
  await until(() => ui.design(`document.querySelector('#whole').getAttribute('data-dsh-src') === './assets/b.png?v=2'`), 'the other picture')
  await loaded('#whole')
  assert.equal(at.has('assets/a.png'), true)
}, { index: `<!doctype html><html lang="zh"><head><meta charset="utf-8"><title>器物</title></head><body><button>换</button><img id="whole"><img id="made"><img id="joined"><div id="list"></div><div id="styled"></div>
<script>const items = [{ id: 'a', src: "assets/a.png" }]
const at = id => document.getElementById(id)
for (const image of document.images) image.onerror = () => { window.broken = (window.broken || 0) + 1 }
at('whole').src = items[0].src
at('made').src = \`assets/\${items[0].id}.png\`
at('joined').src = 'assets/' + items[0].id + '.png'
at('list').innerHTML = '<img id="html" src="/assets/b.png">'
const late = new Image()
late.id = 'late'
late.onload = () => at('list').append(late)
late.src = 'assets/a.png'
at('styled').style.backgroundImage = "url('assets/a.png')"
document.body.dataset.kind = (late instanceof Image) + ' ' + Object.keys(late).length
document.querySelector('button').onclick = () => { at('whole').src = './assets/b.png?v=2' }
</script><img id="module"><img id="case"><script type="module" src="app.js"></script></body></html>`, before: ({ dir }) => {
  fs.mkdirSync(path.join(dir, 'assets'))
  fs.writeFileSync(path.join(dir, 'data.js'), "export const picture = 'assets/tea%20cup.png', name = 'big'\n")
  fs.writeFileSync(path.join(dir, 'app.js'), "import { picture, name } from './data.js'\ndocument.querySelector('#module').src = picture\ndocument.querySelector('#case').src = `assets/${name}.png`\n")
  for (const name of ['a.png', 'b.png', 'tea cup.png', 'Big.PNG']) fs.writeFileSync(path.join(dir, 'assets', name), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aPnkAAAAASUVORK5CYII=', 'base64'))
} }))

test('a menu stays open while its pictures are on the way', needsChrome, t => use(t, 'menu', async ui => {
  const starts = ui.starts
  await ui.press(button('Canvas2 screens'))
  await delay(1500)
  assert.equal(await ui.app(`!!document.querySelector('[role=menu]')`), true)
  assert.equal(ui.starts, starts)
}, { lang: 'en-US', dark: false }))

test('a page of a dev server is there to point at, as it looked', needsChrome, async t => {
  const server = http.createServer((req, res) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8')
    res.end(`<!doctype html><title>店铺</title><style>.cta{color:rgb(1,2,3)}</style><main id="app"></main><script>document.querySelector('#app').innerHTML = '<h1>跑起来的页面</h1><button class="cta">下单</button>'</script>`)
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => { server.closeAllConnections(); server.close() })
  await use(t, 'server', async (ui, at) => {
    assert.equal(await ui.design(`document.querySelector('h1').textContent`), '跑起来的页面')
    await ui.toast('这是页面当时的样子')
    await select(ui, '.cta')
    await ui.press(button('问 AI'))
    await ui.type('大一点')
    await ui.press(`document.querySelector('.ddp-floatchat .send:not(:disabled)')`)
    const [message] = await until(() => { const list = at.queued(); return list.length && list }, 'the message')
    assert.match(message.text, /大一点/)
    assert.match(message.text, /下单/)
  }, { target: `http://localhost:${server.address().port}/` })
})

test('what is opened from the home view is on screen, not behind it', needsChrome, t => use(t, 'opened', async ui => {
  await ui.until(`document.querySelector('.ddp-home')?.checkVisibility()`)
  await ui.again(0)
  await ui.until(`!document.querySelector('.ddp-home, .ddp-openhtml')?.checkVisibility()`)
  assert.equal(await ui.design(`document.querySelector('h1').textContent`), '别的设计')
}, { before: ({ dir }) => { fs.mkdirSync(path.join(dir, 'other')); fs.writeFileSync(path.join(dir, 'other', 'index.html'), page('别的', '别的设计')) },
  state: { keep: { browsing: true, htmlOpen: true }, calls: [{ id: 'open-another-1', at: Date.now(), route: 'open', body: { target: path.join(root, 'opened', 'shop', 'other', 'index.html') } }] } }))

for (const w of [530, 900]) test(`the zoom bar of the host covers no button, ${w} wide`, needsChrome, t => use(t, 'zoom' + w, async ui => {
  const covered = () => ui.app(`(bar => [...document.querySelectorAll('#ds-root button, #ds-root input, #ds-root [role=tab]')].filter(e => e.checkVisibility()).filter(e => { const r = e.getBoundingClientRect(); return r.width && r.right > bar.left && r.bottom > bar.top && r.top < innerHeight && r.left < innerWidth }).map(e => e.getAttribute('aria-label') || e.textContent))(document.getElementById('host-zoom').getBoundingClientRect())`)
  assert.deepEqual(await covered(), [])
  await ui.tapOn(button('整套主题'))
  await ui.until(button('保存'))
  await delay(400)
  assert.deepEqual(await covered(), [])
  if (process.env.SHOT) fs.writeFileSync(process.env.SHOT + w + '.png', await ui.shot({ format: 'png' }))
}, { w }))
