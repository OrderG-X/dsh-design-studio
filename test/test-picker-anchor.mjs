import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import test from 'node:test'
import { createBrowser } from '../lib/browser.js'

const picker = readFileSync(new URL('../lib/picker.js', import.meta.url), 'utf8')

test('远程 srcdoc 收到 init.hash 后滚到目标，重复消息不重跳，刷新时优先恢复快照', async (t) => {
  let closed
  const browser = createBrowser({ launch: (...args) => {
    const child = spawn(...args)
    t.diagnostic('Chrome PID ' + child.pid)
    closed = once(child, 'close')
    return child
  } })
  if (!browser.available()) return t.skip('未安装 Chromium 系浏览器')
  // 给外层一个真实的源，内层和远程预览一样是隔离的 srcdoc。直接加载 picker，不依赖 DSH。
  const server = createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html' })
    res.end('<!doctype html><body></body>')
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const url = 'http://127.0.0.1:' + server.address().port
    const href = 'http://127.0.0.1:41001/b.html?state=paid'
    const cfg = JSON.stringify({ remote: true, href, parents: [url] })
    const html = `<!doctype html><body style="margin:0;height:3000px"><div style="height:1350px"></div>
      <div id="receipt">Receipt</div><script>window.__DSH_DESIGN__=${cfg};\n${picker}</script>`
    await browser.withPage({ url, w: 400, h: 850 }, async (page) => {
      const scroll = async (hash, seed = null) => {
        const init = { dshDesign: 1, type: 'init', hash, seed, relay: true }
        await page.eval(`new Promise((resolve, reject) => {
          const f = document.createElement('iframe')
          f.sandbox = 'allow-scripts'
          f.width = 390; f.height = 800
          const timeout = setTimeout(() => reject(new Error('picker did not reply')), 4000)
          function on(e) {
            if (e.source !== f.contentWindow || e.data?.dshDesign !== 1) return
            if (e.data.type === 'hello') {
              f.contentWindow.postMessage(${JSON.stringify(init)}, '*')
              f.contentWindow.postMessage({dshDesign:1, type:'init', hash:'#top'}, '*')
            } else if (e.data.type === 'ready') {
              clearTimeout(timeout)
              removeEventListener('message', on)
              resolve(true)
            }
          }
          addEventListener('message', on)
          f.srcdoc = ${JSON.stringify(html)}
          document.body.replaceChildren(f)
        })`)
        return page.frameEval(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() =>
          resolve([scrollY, document.getElementById('receipt').getBoundingClientRect().top]))))`)
      }
      assert.deepEqual(await scroll('#receipt'), [1350, 0])
      assert.deepEqual(await scroll('#%72eceipt'), [1350, 0])
      assert.deepEqual(await scroll('#receipt', { href, scroll: { x: 0, y: 210 } }), [210, 1140])
      assert.deepEqual(await scroll('receipt'), [0, 1350])
    })
  } finally {
    browser.destroy()
    server.close()
    await closed
  }
})
