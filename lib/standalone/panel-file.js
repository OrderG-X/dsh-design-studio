import fs from 'node:fs'
import { parentPort, Worker, workerData } from 'node:worker_threads'
import { compile, SCOPE, splitPage } from './page-code.js'

/**
 * The canvas file of Grok Build: the whole canvas, the design it shows, and the answers to what it asks.
 * web/panel-host.js describes how the two sides talk.
 */
const read = file => fs.readFileSync(new URL(file, import.meta.url), 'utf8')

// A partial DATA would let the app consume one-time notices and issue more requests before it can show a page.
export const loadingPanel = `import { useEffect, useHostTheme, useRef } from "cursor/canvas";
export default function DesignStudio() {
  const box = useRef(null);
  const theme = useHostTheme();
  useEffect(() => { box.current.textContent = "Design Studio…"; }, []);
  return <div ref={box} style={{ position: "fixed", inset: 0, display: "grid", placeItems: "center", color: theme.text.primary, opacity: 0.65, font: "14px system-ui" }} />;
}`

/** Names one question. Whoever asks from here is left out: there is only one. Written into the canvas file as well. */
export function answerKey(route, params, post) {
  const skip = post ? ['session', 'requestId', 'targetKey', 'target'] : ['session', 'cid', 'an', 'fx', 'panel', 'fresh', 'assetBaseUrl', 'targetKey']
  const sort = value => (Array.isArray(value) ? value.map(sort) : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(key => [key, sort(value[key])])) : value)
  const own = Object.fromEntries(Object.entries(params || {}).filter(([key, value]) => !skip.includes(key) && value !== undefined && value !== null && (post || String(value) !== '')).map(([key, value]) => [key, post ? value : String(value)]))
  return `${post ? 'POST ' : ''}${route} ${JSON.stringify(sort(own))}`
}

/** There are no frames in the panel. Everything which means one means <ds-page>. */
export const withoutFrames = code => code.replace(/(?<=['"\s>,(])iframe(?=['".,:{\s])/g, 'ds-page').replaceAll("'IFRAME'", "'DS-PAGE'")

function must({ code, error }, name) {
  if (!code) throw new Error(`${name}: ${error}`)
  return code
}

let parts
/** The part which is the same for everybody. */
function runtime() {
  if (parts) return parts
  const bundle = read('../bundle.js')
  const shim = bundle.slice(bundle.indexOf('function appShim(C, D) {'), bundle.indexOf('/** 垫片连同配置打成一个 <script>'))
  const lib = (name, code) => `${name}: ${must(compile([{ code }]), name)}`
  return parts = `const SCOPE = ${JSON.stringify(SCOPE)};
${answerKey}
${read('web/page-frame.js')}
${read('web/panel-host.js')}
const CODE = {
css: ${JSON.stringify(read('web/host.css'))},
store: function (${SCOPE.join(', ')}, $) { (${shim.trim()})($.config, $.data) },
${lib('picker', read('../picker.js'))},
${lib('react', read('web/vendor/react.production.min.js'))},
${lib('reactDom', read('web/vendor/react-dom.production.min.js'))},
${lib('host', withoutFrames(read('web/host.js')))},
${lib('client', withoutFrames(read('../client.js')))}
};`
}

// Compiling the client is the expensive part of the first open. Keep the daemon responsive to other sessions.
let warming
if (workerData?.studioPanelRuntime === import.meta.url) parentPort.postMessage(runtime())
export function warmPanel() {
  if (parts) return
  return warming ??= new Promise((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: { studioPanelRuntime: import.meta.url }, execArgv: [] })
    worker.once('message', code => { parts = code; resolve() })
    worker.once('error', reject)
    worker.once('exit', () => { if (!parts) reject(Error('Panel runtime unavailable')) })
  }).finally(() => { warming = undefined })
}

/** For JavaScript which is itself in a file: JSON is a part of it, except for two characters of old. */
const literal = value => JSON.stringify(value).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')

const split = new WeakMap()
/** An answer with a page in it: the page without its scripts, and those by themselves. */
function pageOf(answer) {
  // A demo of a component is a page by itself. It is one of ours, so its script runs.
  const demo = answer?.status === 200 && typeof answer.data === 'string' && /^\s*<!doctype html/i.test(answer.data)
  if (!demo && (answer?.status !== 200 || typeof answer.data?.html !== 'string')) return null
  let page = split.get(answer)
  if (!page && demo) {
    const { html, id, code } = splitPage(answer.data)
    split.set(answer, page = { answer: { ...answer, data: html }, id, code })
  }
  if (!page) {
    // The static DOM has no bootstrap of its own. Give the picker the original page address.
    const config = answer.data.snapshot && { live: false, remote: true, app: true, strict: true, href: answer.data.href, sig: '', parents: [] }
    const seed = config ? '<script>window.__DSH_DESIGN__=' + literal(config).replaceAll('<', '\\u003c') + ';\n</script>' : ''
    const source = seed + answer.data.html
    const { strict, foreign, ...data } = answer.data
    let made = splitPage(source, { run: !strict })
    // Elsewhere a frame keeps the scripts of others away from the canvas. Here they would share its rights.
    const still = !!(foreign && made.code)
    if (still) made = splitPage(source, { run: false })
    const { html, id, code } = made
    split.set(answer, page = { answer: { ...answer, data: { ...data, strict, html, ...(still && { still }) } }, id, code })
  }
  return page
}

const sizes = new WeakMap()
/** UTF-8 bytes, including escaping, compiled scripts and page metadata. */
export function sizeOf(answer) {
  if (!sizes.has(answer)) {
    const page = pageOf(answer)
    sizes.set(answer, Buffer.byteLength(literal(page?.answer ?? answer)) + (page ? Buffer.byteLength(page.code) : 0))
  }
  return sizes.get(answer)
}

/**
 * @param data { boot, state, answers, done, received, outbox, dirs }. `answers` by answerKey, each one
 * { status, contentType, data, base64 }.
 */
export function panelSource(data) {
  const pages = new Map()
  const answers = {}
  for (const [key, answer] of Object.entries(data.answers)) {
    const page = pageOf(answer)
    if (page?.id) pages.set(page.id, page.code)
    answers[key] = page?.answer ?? answer
  }
  const code = `${runtime()}\nconst PAGES = {\n${[...pages].map(([id, text]) => `${JSON.stringify(id)}: ${text}`).join(',\n')}\n};`
  // In one go: a page may have the same words in it.
  return read('web/panel.tsx').replace(/\/\* DATA \*\/ null|\/\* CODE \*\//g, mark => (mark === '/* CODE */' ? code : literal({ ...data, answers })))
}
