/**
 * The Agent window of Grok Build, for a canvas file: it compiles the file, shows it under its policy, keeps
 * the state, writes it beside the file, and starts the panel again when the file changes. Its zoom bar lies over
 * the lower right corner, as it does there while the pointer is in the panel.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import { stripTypeScriptTypes } from 'node:module'
import { setTimeout as delay } from 'node:timers/promises'

const vendor = name => fs.readFileSync(new URL('../../../lib/standalone/web/vendor/' + name, import.meta.url), 'utf8')
const CSP = "default-src 'none'; script-src 'nonce-canvas' 'wasm-unsafe-eval'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; media-src data: blob:; worker-src blob:; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox allow-downloads"

/** Our own template has one element in it. Everything else is TypeScript, as in the host. */
function compile(source) {
  const [, names] = /^import \{([^}]*)\} from "cursor\/canvas";$/m.exec(source)
  return stripTypeScriptTypes(source.replace(/return <div ref=\{box\} style=\{\{(.*?)\}\} \/>;/, 'return React.createElement("div", { ref: box, style: {$1} });'), { mode: 'strip' })
    .replace(/^import \{[^}]*\} from "cursor\/canvas";$/m, () => `const {${names}} = kit;`).replace('export default function', 'return function')
}
const script = text => `<script nonce="canvas">${text.replace(/<(?=\/script|script|!--)/gi, '\\x3c')}</script>`
const html = (source, state, { dark, lang }) => `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${CSP}">
<style>*{margin:0;padding:0;box-sizing:border-box}html,body{min-height:100vh}body{padding:24px 32px;background:${dark ? '#181818' : '#fff'};font-family:system-ui}#root{min-height:calc(100vh - 48px);width:100%;overflow-x:auto;position:relative;contain:paint}#host-zoom{position:fixed;right:12px;bottom:12px;width:125px;height:36px;z-index:2147483647;background:#888}</style><div id="root"></div><div id="host-zoom"></div>
${script(vendor('react.production.min.js'))}${script(vendor('react-dom.production.min.js'))}${script(`
for (const name of ['localStorage', 'sessionStorage']) Object.defineProperty(window, name, { value: { getItem: () => null, setItem() {}, removeItem() {} } })
Object.defineProperty(navigator, 'language', { value: ${JSON.stringify(lang)} })
window.panel = ${JSON.stringify(state)}; window.failures = []
for (const type of ['error', 'unhandledrejection']) addEventListener(type, e => failures.push(String(e.reason?.stack || e.error?.stack || e.message)))
addEventListener('securitypolicyviolation', e => failures.push('blocked ' + e.violatedDirective + ' ' + e.blockedURI))
{ const say = console.error; console.error = (...all) => { failures.push(all.map(each => each?.stack || String(each)).join(' ').slice(0, 900)); say(...all) } }
const { useState, useEffect, useRef } = React
const kit = { useState, useEffect, useRef, useHostTheme: () => ({ text: { primary: 'rgba(${dark ? '255, 255, 255' : '20, 20, 20'}, .92)' } }), useCanvasState(key, start) {
  const [value, set] = useState(() => key in panel ? panel[key] : start)
  return [value, next => { panel[key] = typeof next === 'function' ? next(panel[key]) : next; set(panel[key]) }]
} }
const Canvas = (() => { 'use strict'; ${compile(source)} })()
ReactDOM.createRoot(document.getElementById('root')).render(React.createElement(Canvas))`)}`

export const button = name => `[...document.querySelectorAll('button, [role=menuitem], [role=tab], [role=radio]')].find(e => e.checkVisibility() && (e.textContent.trim() === ${JSON.stringify(name)} || e.getAttribute('aria-label') === ${JSON.stringify(name)}))`

/** `fn(ui)` with the panel open on `file`. The state goes to the data file as long as it is. */
export async function openPanel(browser, file, fn, { w = 900, h = 900, dark = true, lang = 'zh-CN', state = {} } = {}) {
  const dataFile = file.replace(/\.tsx$/, '.data.json')
  let shown = '', starts = 0, over = false, saved = JSON.stringify(state)
  const server = http.createServer((req, res) => {
    if (req.url !== '/') return res.writeHead(404).end()
    res.setHeader('Content-Type', 'text/html; charset=utf-8')
    res.setHeader('Content-Security-Policy', CSP)
    res.end(html(shown, JSON.parse(saved), { dark, lang }))
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const url = `http://127.0.0.1:${server.address().port}/`
  shown = fs.readFileSync(file, 'utf8')
  try {
    await browser.withPage({ url, w, h }, async page => {
      let turn = Promise.resolve()
      const alone = run => { const done = turn.then(run); turn = done.catch(() => {}); return done }
      const problems = []
      const pump = (async () => {
        while (!over) {
          await alone(async () => {
            const now = await page.eval('JSON.stringify(window.panel ?? null)').catch(() => 'null')
            if (now !== 'null' && now !== saved) fs.writeFileSync(dataFile, saved = now)
            const next = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : shown
            if (next === shown) return
            problems.push(...await page.eval('failures').catch(() => []))
            shown = next
            starts++
            await page.eval('window.leaving = true, location.reload()').catch(() => {})
            for (let i = 0; i < 200 && !await page.eval(`!window.leaving && !!document.querySelector('.ddp')`).catch(() => false); i++) await delay(25)
          })
          await delay(60)
        }
      })()
      const app = expression => alone(() => page.eval(expression))
      const ui = {
        ...page, app, get starts() { return starts },
        state: () => app('panel'),
        /** In the page of a screen. One which is just being replaced is waited for. */
        async design(expression, i = 0) {
          for (;;) {
            await ui.until(`!!document.querySelectorAll('ds-page.ddp-frame.cur')[${i}]?.frame`, 'design ' + i)
            const [there, value] = await app(`(f => f ? [true, ((window, document) => (${expression}))(f.window, f.document)] : [false])(document.querySelectorAll('ds-page.ddp-frame.cur')[${i}]?.frame)`)
            if (there) return value
          }
        },
        async until(expression, what = expression, run = app, ms = 12_000) {
          for (const deadline = Date.now() + ms; ; await delay(40)) {
            const value = await run(`(() => { try { const value = ${expression}; return value?.nodeType ? true : value } catch { return null } })()`).catch(() => null)
            if (value) return value
            if (Date.now() > deadline) assert.fail(`never: ${what}\n` + await app(`document.getElementById('ds-root')?.innerText.slice(0, 700) + JSON.stringify([failures, panel.asks, (panel.calls || []).map(c => c.route)]).slice(0, 2500)`))
          }
        },
        async press(expression) { await ui.until(expression); await app(`(${expression}).click()`) },
        /** The middle of an element of the design, in the panel */
        at: (selector, i = 0) => ui.until(`(() => { const f = document.querySelectorAll('ds-page.ddp-frame.cur')[${i}].frame, r = f.document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return f.outside(r.x + r.width / 2, r.y + r.height / 2) })()`),
        async tap(selector, i) { const [x, y] = await ui.at(selector, i); await alone(() => page.click(x, y)) },
        async tapOn(expression) { await ui.until(expression); const [x, y] = await app(`(r => [r.x + r.width / 2, r.y + r.height / 2])((${expression}).getBoundingClientRect())`); await alone(() => page.click(x, y)) },
        type: (text, selector = '.ddp-floatchat input') => app(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); el.focus(); Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, ${JSON.stringify(text)}); el.dispatchEvent(new Event('input', { bubbles: true })) })()`),
        toast: text => ui.until(`document.querySelector('.ddp').innerText.includes(${JSON.stringify(text)})`, 'the message ' + text),
        /** The panel has started again since `before`. */
        again: before => ui.until(String(true), '', async () => starts > before),
        problems: async () => [...problems, ...await app('failures')],
      }
      try {
        await ui.until(`document.querySelectorAll('ds-page.ddp-frame.cur').length`)
        await fn(ui)
      } finally { over = true; await pump }
    })
  } finally { server.closeAllConnections(); server.close() }
}
