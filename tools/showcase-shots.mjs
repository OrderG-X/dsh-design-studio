// 首页风格墙的样板图：把设计市场里各风格的成品模板逐屏截成 webp，放进 assets/showcase/（随插件发，离线也能看）。
// node tools/showcase-shots.mjs [市场仓库目录，默认 ../dsh-design-gallery]
// lib/showcase.json：每套风格几份样板（samples，每份是市场里的一个模板）；截图按 samples[].screens 的个数、模板 design.json 里的屏顺序，
// 按模板的画幅；手机竖屏宽 540、方的 760、横的 1100 像素封顶（最多 2 倍），文件名 <模板名>-<第几屏>.webp。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { KIND_SIZE } from '../lib/kinds.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const GALLERY = path.resolve(process.argv[2] || path.join(ROOT, '..', 'dsh-design-gallery'))
const OUT = path.join(ROOT, 'assets', 'showcase')
const LIST = JSON.parse(fs.readFileSync(path.join(ROOT, 'lib', 'showcase.json'), 'utf8'))
const CHROME = process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

fs.mkdirSync(OUT, { recursive: true })
const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'ddp-showcase-stage-'))
const udd = fs.mkdtempSync(path.join(os.tmpdir(), 'ddp-showcase-'))
const proc = spawn(CHROME, ['--remote-debugging-pipe', `--user-data-dir=${udd}`, '--headless=new', '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', '--no-proxy-server', '--use-mock-keychain', '--lang=zh-CN', 'about:blank'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] })
const pending = new Map(); let seq = 0; let buf = Buffer.alloc(0)
proc.stdio[4].on('data', (d) => { buf = Buffer.concat([buf, d]); let i; while ((i = buf.indexOf(0)) >= 0) { const msg = JSON.parse(buf.subarray(0, i).toString('utf8')); buf = buf.subarray(i + 1); const p = msg.id && pending.get(msg.id); if (!p) continue; pending.delete(msg.id); if (msg.error) p.reject(new Error(msg.error.message)); else p.resolve(msg.result) } })
const cdp = (method, params = {}, sessionId) => new Promise((resolve, reject) => { const id = ++seq; pending.set(id, { resolve, reject }); proc.stdio[3].write(`${JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })}\0`); setTimeout(() => { if (pending.delete(id)) reject(new Error(`${method} 超时`)) }, 30000) })

let total = 0
try {
  const { targetId } = await cdp('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await cdp('Target.attachToTarget', { targetId, flatten: true })
  await cdp('Page.enable', {}, sessionId)
  for (const x of LIST.flatMap((st) => st.samples)) {
    const dir = path.join(GALLERY, 'templates', x.tpl)
    const man = JSON.parse(fs.readFileSync(path.join(dir, 'design.json'), 'utf8'))
    const parsedSize = Array.isArray(man.size)
      ? man.size
      : typeof man.size === 'string' && /^\d{2,4}\s*[x×]\s*\d{2,4}$/i.test(man.size)
        ? man.size.split(/[x×]/i).map(Number)
        : null
    const [w, h] = parsedSize || KIND_SIZE[man.kind] || [390, 844]
    const cap = h > w * 1.3 ? 540 : h >= w ? 760 : 1100
    await cdp('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: Math.min(2, cap / w), mobile: true }, sessionId)
    const screens = (man.screens || []).slice(0, x.screens.length)
    for (const [i, s] of screens.entries()) {
      await cdp('Page.navigate', { url: 'file://' + path.join(dir, s.file) }, sessionId)
      await sleep(900)
      await cdp('Runtime.evaluate', { expression: 'document.fonts ? document.fonts.ready.then(() => 1) : 1', awaitPromise: true }, sessionId)
      const { data } = await cdp('Page.captureScreenshot', { format: 'webp', quality: 56, clip: { x: 0, y: 0, width: w, height: h, scale: 1 } }, sessionId)
      const name = `${x.tpl.replace(/^orderg-x__/, '')}-${i + 1}.webp`
      const f = path.join(stage, name)
      fs.writeFileSync(f, Buffer.from(data, 'base64'))
      total += fs.statSync(f).size
      console.log(`${name}  ${s.file}  ${(fs.statSync(f).size / 1024).toFixed(0)} KB`)
    }
  }
  const built = new Set(fs.readdirSync(stage))
  for (const name of built) fs.copyFileSync(path.join(stage, name), path.join(OUT, name))
  for (const old of fs.readdirSync(OUT)) {
    if (/\.webp$/i.test(old) && !built.has(old)) fs.unlinkSync(path.join(OUT, old))
  }
  console.log(`共 ${(total / 1024).toFixed(0)} KB → ${OUT}`)
} finally {
  proc.kill('SIGKILL')
  // Chrome 退出要一小会儿，这时删它的目录会撞上还在写的文件
  await sleep(500)
  fs.rmSync(udd, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  fs.rmSync(stage, { recursive: true, force: true })
}
