/**
 * 远程看的打包缓存（不用开 DSH）：
 *   node test/test-bundle-cache.mjs
 *
 * 一屏打包好、文件没改过 → 直接复用上次那份并带上 ETag；带 If-None-Match 回来 → 304，body 一个字节都不传；
 * 改了这一屏用到的文件 → 重新打包；改目录里别的文件 → 仍然 304；坏 key / 缺屏照旧报错。
 * 另外管两种「印记看不出来」的情况：fresh=1 必须真的重取；刚写过的文件不进缓存。
 * ETag 按内容算（浏览器手上的旧内容不会被 304 认成新的）；目录监听报了改动就作废；打包时文件被删不进缓存；
 * picker 换了不用旧包；文件没动但信任变了（要加硬规矩）不用旧包。
 * raw=1 的独立页从同源读取 raw=doc，设计留在隔离的 iframe，两种请求都绕过 JSON 缓存。
 * 目录里没改过的东西全在临时目录里（HOME 也指过去），不碰真实的 ~/.dsh 和设计目录。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import http from 'node:http'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createBrowser } from '../lib/browser.js'
import { tokenize } from '../lib/gallery/html.js'

let pass = 0
let fail = 0
function check(name, ok, extra = '') {
  if (ok) { pass++; console.log(`✓ ${name}`) } else { fail++; console.log(`✗ ${name} ${extra}`) }
}

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'dsp-cache-home-'))
const design = fs.mkdtempSync(path.join(os.tmpdir(), 'dsp-cache-design-'))
// 插件把「每个会话预览什么」写在 ~/.dsh 下：先挪开，别碰真实目录（STORE_FILE 在模块加载时算出来）
// Windows 上 os.homedir() 认的是 USERPROFILE，两个都指过去；起真 Chrome 时再还原真实 HOME / USERPROFILE
const realHome = process.env.HOME
const realProfile = process.env.USERPROFILE
process.env.HOME = home
process.env.USERPROFILE = home

// 审计到的「刚写过就不进缓存」是按 mtime 算的（2 秒内）：夹具先把时间调旧，否则第一次打包都不进缓存
const OLD = new Date(Date.now() - 30000)
const writeOld = (name, text) => {
  const f = path.join(design, name)
  fs.writeFileSync(f, text)
  fs.utimesSync(f, OLD, OLD)
  return f
}
writeOld('tokens.css', ':root{--brand:#c8763e}\n')
writeOld('app.css', 'body{margin:0}\n')
const pixel = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a4foAAAAASUVORK5CYII='
writeOld('pixel.png', Buffer.from(pixel, 'base64'))
writeOld('mock.json', '{"cover":"pixel.png","link":"https://evil.example"}')
writeOld('a.html', `<!doctype html><base href="https://example.test/" target="_blank">
<link rel="stylesheet" href="tokens.css"><link rel="stylesheet" href="app.css"><h1>A</h1><img src="pixel.png">
<a id="details-link" href="#details">details</a><a id="top-link" href="#">top</a><div id="details"></div>
<A id="next" title="a > b" HREF=b.html?unused=1&amp;state=paid#sec>go</A>
<map><area id="nested" href='./sub/detail.html#top'></map><a id="bad-state" href="b.html?state=%3Cx%3E#">go</a>
<a id="root" href="/">root</a><a id="directory" href="./?state=default#top">directory</a><a id="sub" href="sub/">sub</a>
<a id="wrong-case" href="sub/Detail.html">wrong case</a>
<a id="state-only" href="?state=paid">state</a><a id="external" href="https://example.test/">external</a>
<form id="local-form" action="submit"><button>Send</button></form>
<!-- <a href="b.html">comment</a> --><textarea><area href="b.html"></textarea>`)
const screenB = `<!doctype html><meta name="dsh-states" content="default:a, paid:b"><meta http-equiv="refresh" content="120"><title>Screen B &amp; state</title>
<link rel="stylesheet" href="tokens.css"><script data-note="a > b">window.designScriptMarker = true</script><h1>B</h1>
<a id="back" href="./a.html#details" target="_blank">back</a><a id="fragment" href="#sec">section</a><div id="sec"></div>
<a id="https" href="https://evil.example" target="_blank">external</a>
<map><area id="relative-host" href="//evil.example" target="other"></map>
<a id="script-url" href="javascript:alert(1)">script</a><a id="missing" href="missing.html">missing</a>
<svg><a id="svg-link" xlink:href="https://evil.example"><text>external</text></a>
<a href="#sec"><text>section</text><set id="change-link" attributeName="href" to="#archive"></set></a>
<circle r="8"><animate id="change-size" attributeName="r" to="10"></animate></circle></svg>
<form id="strict-form" action="https://evil.example" target="_top"><button id="submit" formaction="https://evil.example">Send</button></form>
<a id="mock-link" href="#sec" data-mock-attr="href: link">mock</a>
<a id="archive" href="snapshot-only.html#archive">archive</a><a id="live" href="live-only.html">live</a>
<a id="root" href="/">root</a><a id="directory" href="./?state=default#top">directory</a><a id="sub" href="sub/">sub</a>`
writeOld('b.html', screenB)
writeOld('index.html', '<!doctype html><title>Home</title><meta name="dsh-states" content="default:Home, empty:Empty"><h1 id="top">Index</h1><a id="next" href="next.html?state=paid#sec">Next</a><a id="sub" href="sub/">Sub</a><script>document.documentElement.dataset.designScript = "ran"</script>')
writeOld('snapshot-only.html', '<h1>Snapshot screen</h1>')
fs.mkdirSync(path.join(design, 'sub'))
writeOld('sub/index.html', '<h1>Sub index</h1><a id="detail" href="detail.html">detail</a>')
writeOld('sub/detail.html', '<h1 id="top">Nested screen</h1><a id="up" href="../b.html">up</a><a id="sub" href="./">sub</a>')

const routes = new Map()
const disposers = []
const ctx = {
  logger: { warn() {} },
  effect(fn) { const d = fn(); if (typeof d === 'function') disposers.push(d); return () => {} },
  get() { return null },
  on() {},
  webServer: {
    getOrigin: () => 'http://127.0.0.1:3080',
    register: (r) => { routes.set(r.path.replace('/dsh-design-studio/api/', ''), r.handler); return () => {} },
  },
}

const { apply, studio } = await import('../lib/index.js')
apply(ctx)
const tracker = studio.tracker

if (!tracker || !routes.get('bundle')) {
  console.log('✗ 插件没起来（没有 tracker 或 bundle 路由）')
  process.exit(1)
}

function call(url, headers = {}, peer) {
  return new Promise((resolve) => {
    const res = {
      headersSent: false,
      writeHead(code, h) { this.status = code; this.headers = h || {}; this.headersSent = true },
      setHeader() {}, getHeader() {},
      end(b) { resolve({ status: this.status, headers: this.headers, body: b ? String(b) : '' }) },
    }
    const req = { url, method: 'GET', headers: { host: '127.0.0.1:3080', ...headers }, socket: { remoteAddress: '127.0.0.1' } }
    Promise.resolve(routes.get('bundle')(req, res, peer)).catch((e) => resolve({ status: 0, headers: {}, body: '', error: e.message }))
  })
}

const url = (key, extra = '', v = 0) => `http://127.0.0.1:3080/dsh-design-studio/api/bundle?session=t&key=${encodeURIComponent(key)}&v=${v}${extra}`
const sha = (s) => crypto.createHash('sha1').update(s).digest('hex').slice(0, 12)
const htmlOf = (r) => { try { return JSON.parse(r.body).html || '' } catch { return '' } }
const attrOf = (html, id, name = 'href') => tokenize(html)
  .find((token) => token.type === 'tag' && token.tag.attrs.some((attr) => attr.name === 'id' && attr.value === id))
  ?.tag.attrs.find((attr) => attr.name === name)?.value
const hasBase = (html) => tokenize(html).some((token) => token.type === 'tag' && token.tag.name === 'base')
function asDoc(href) {
  const doc = new URL(href, remotePage)
  doc.searchParams.set('raw', 'doc')
  return doc
}

await tracker.setTarget('t', { kind: 'file', file: path.join(design, 'a.html'), root: design, directory: true }, { source: 'user', popup: false })

const targetKey = tracker.snapshot('t').targetKey
const remotePage = new URL('https://dsh.example.test/api/plugins/dsh-design-studio/bundle?session=t&key=a.html&raw=1')
const remoteHeaders = { host: remotePage.host }
const ownerPeer = { principal: { kind: 'owner' } }
const rawA = await call(remotePage.href, remoteHeaders, ownerPeer)
check('独立页：200 HTML、禁止缓存、嗅探和发送 referrer', rawA.status === 200
  && rawA.headers['Content-Type'] === 'text/html; charset=utf-8' && rawA.headers['Cache-Control'] === 'no-store'
  && rawA.headers['X-Content-Type-Options'] === 'nosniff' && rawA.headers['Referrer-Policy'] === 'no-referrer' && !rawA.headers.ETag)
const shellCsp = rawA.headers['Content-Security-Policy'] || ''
const shellNonce = /script-src 'nonce-([^']+)'/.exec(shellCsp)?.[1]
check('独立页：外壳只运行 nonce 脚本，同源 fetch，设计内容不进外壳', !!shellNonce
  && shellCsp === `default-src 'none'; script-src 'nonce-${shellNonce}'; style-src 'unsafe-inline'; connect-src 'self'; frame-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`
  && rawA.body.includes(`<script nonce="${shellNonce}">`) && rawA.body.includes('<iframe id="f"')
  && !/<h1>A|pixel\.png|example\.test|<base|srcdoc=/.test(rawA.body))
const docA = await call(asDoc(remotePage).href, remoteHeaders, ownerPeer)
const a = htmlOf(docA)
const { strict: strictA, title: titleA, key: keyA, state: stateA } = JSON.parse(docA.body)
check('独立页文档：200 JSON，不缓存、不嗅探，带屏信息', docA.status === 200
  && docA.headers['Content-Type'] === 'application/json; charset=utf-8' && docA.headers['Cache-Control'] === 'no-store'
  && docA.headers['X-Content-Type-Options'] === 'nosniff' && strictA === false && titleA === 'a.html' && keyA === 'a.html' && stateA === '')
check('独立页文档：一整屏带内联的 CSS、图片和模拟数据图片，不带 picker', a.startsWith('<!doctype html>')
  && a.includes('<h1>A</h1>') && a.includes('body{margin:0}') && a.includes(`src="data:image/png;base64,${pixel}"`)
  && a.includes(`"pixel.png":"data:image/png;base64,${pixel}"`) && !/picker\.js|__DSH_READ_FOLDER__|__DSH_DESIGN__/.test(a))
check('独立页文档：移除 base，保留页内锚点、外链（新标签 noopener）和本地表单', !hasBase(a)
  && attrOf(a, 'details-link') === '#details' && attrOf(a, 'top-link') === '#'
  && attrOf(a, 'external') === 'https://example.test/' && attrOf(a, 'external', 'target') === '_blank' && /\bnoopener\b/.test(attrOf(a, 'external', 'rel') || '')
  && attrOf(a, 'local-form', 'action') === 'submit')
const nextHref = attrOf(a, 'next')
const nextUrl = new URL(nextHref || '', remotePage)
check('独立页：换屏保留远程主机、接口路径、目标、状态和锚点', nextHref?.startsWith('?') && nextUrl.origin === remotePage.origin
  && nextUrl.pathname === remotePage.pathname && nextUrl.hash === '#sec'
  && Object.entries({ session: 't', key: 'b.html', targetKey, state: 'paid', raw: '1' }).every(([key, value]) => nextUrl.searchParams.get(key) === value)
  && !nextUrl.searchParams.has('unused') && a.includes('&amp;state=paid') && attrOf(a, 'next', 'data-dsh-raw-nav') === '')
const rawFollow = await call(asDoc(nextUrl).href, remoteHeaders, ownerPeer)
check('独立页：跟随换屏链接打开下一屏并设置状态、标题', rawFollow.status === 200
  && htmlOf(rawFollow).includes('<h1>B</h1>') && htmlOf(rawFollow).includes('setAttribute("data-state","paid")')
  && JSON.parse(rawFollow.body).title === 'Screen B & state' && JSON.parse(rawFollow.body).state === 'paid')
const stateHref = attrOf(a, 'state-only')
const badStateHref = attrOf(a, 'bad-state')
check('独立页：同页状态链接仍指向这一屏；丢弃不合法的状态并保留空锚点', stateHref?.startsWith('?')
  && new URLSearchParams(stateHref).get('key') === 'a.html' && new URLSearchParams(stateHref).get('state') === 'paid'
  && badStateHref?.startsWith('?') && badStateHref.endsWith('#') && !new URL(badStateHref, remotePage).searchParams.has('state'))
check('独立页：保留注释、textarea 和未登记为屏的相对链接', a.includes('<!-- <a href="b.html">comment</a> -->')
  && a.includes('<textarea><area href="b.html"></textarea>') && attrOf(a, 'wrong-case') === 'sub/Detail.html')

function hasDirectoryLinks(html) {
  const root = new URL(attrOf(html, 'root') || '', remotePage)
  const directory = new URL(attrOf(html, 'directory') || '', remotePage)
  const sub = new URL(attrOf(html, 'sub') || '', remotePage)
  return root.searchParams.get('key') === 'index.html' && directory.searchParams.get('key') === 'index.html'
    && directory.searchParams.get('state') === 'default' && directory.hash === '#top' && sub.searchParams.get('key') === 'sub/index.html'
    && ['root', 'directory', 'sub'].every(id => attrOf(html, id, 'data-dsh-raw-nav') === '')
}
check('独立页：根目录、带状态的当前目录、子目录都补 index.html', hasDirectoryLinks(a))
const nestedHref = attrOf(a, 'nested')
const nestedUrl = asDoc(nestedHref)
const nested = await call(nestedUrl.href, remoteHeaders, ownerPeer)
check('独立页：实际子目录的 area 和 ../ 都能换屏', nestedHref?.startsWith('?')
  && nestedUrl.searchParams.get('key') === 'sub/detail.html' && nestedUrl.hash === '#top' && nested.status === 200
  && htmlOf(nested).includes('Nested screen') && new URLSearchParams(attrOf(htmlOf(nested), 'up')).get('key') === 'b.html'
  && new URLSearchParams(attrOf(htmlOf(nested), 'sub')).get('key') === 'sub/index.html')

const first = await call(url('a.html'))
const payload = first.status === 200 ? JSON.parse(first.body) : {}
check('第一次打包：200 + ETag', first.status === 200 && /^W\/"[0-9a-f]+"$/.test(String(first.headers.ETag)), `${first.status} ${first.headers.ETag}`)
check('缓存头允许条件请求（不再是 no-store）', first.headers['Cache-Control'] === 'private, max-age=0, must-revalidate', String(first.headers['Cache-Control']))
check('回包带着打的是哪个目标（目录、预览地址），右侧栏拿它核对', payload.root === design && /^http:\/\/127\.0\.0\.1:\d+$/.test(payload.origin || ''), `${payload.root} ${payload.origin}`)
check('回的是这一屏的整页 HTML 和依赖清单', typeof payload.html === 'string' && payload.html.length > 0 && Array.isArray(payload.deps)
  && payload.deps.includes('tokens.css') && payload.deps.includes('app.css'), JSON.stringify(payload.deps))
check('先取独立页仍能取到带 picker 和依赖的 JSON 包', !!payload.html?.includes('window.__DSH_READ_FOLDER__=') && payload.deps.includes('pixel.png'))
check('JSON 包仍用预览地址作 base，原链接不改', payload.html?.includes(`<base href="${payload.origin}/a.html">`)
  && attrOf(payload.html, 'next') === 'b.html?unused=1&state=paid#sec')

const again = await call(url('a.html'))
check('同一屏再要一次：直接复用上次那份（同内容）', again.status === 200 && sha(again.body) === sha(first.body) && again.headers.ETag === first.headers.ETag)

const revalidated = await call(url('a.html'), { 'if-none-match': first.headers.ETag })
check('带 If-None-Match：304 且不传 body', revalidated.status === 304 && revalidated.body === '', `${revalidated.status} ${revalidated.body.length}`)
const stale = await call(url('a.html'), { 'if-none-match': 'W/"something-else"' })
check('ETag 对不上：照常 200 给内容', stale.status === 200 && htmlOf(stale).length > 0)

writeOld('notes.txt', 'x')
const unrelated = await call(url('a.html'), { 'if-none-match': first.headers.ETag })
check('目录里改了用不到的文件：仍然 304', unrelated.status === 304, String(unrelated.status))
fs.rmSync(path.join(design, 'notes.txt'))

// 改这一屏用到的 CSS，刚写完 → 重新打包，但不进缓存（响应没有 ETag）
const tokensFile = path.join(design, 'tokens.css')
fs.writeFileSync(tokensFile, ':root{--brand:#1f6feb}\n')
const justWritten = await call(url('a.html'), { 'if-none-match': first.headers.ETag })
check('刚改过的依赖：重新打包且这次不进缓存（没有 ETag）', justWritten.status === 200 && !justWritten.headers.ETag, `${justWritten.status} ${justWritten.headers.ETag}`)
check('新内容确实进去了', htmlOf(justWritten).includes('#1f6feb') || htmlOf(justWritten).includes('#1F6FEB'))
// 时间调旧（模拟「已经稳定下来」）→ 又能进缓存，且内容还是新的
fs.utimesSync(tokensFile, OLD, OLD)
const settled = await call(url('a.html'))
check('文件稳定下来后重新进缓存（有 ETag，内容仍是新的）', settled.status === 200 && !!settled.headers.ETag
  && (htmlOf(settled).includes('#1f6feb') || htmlOf(settled).includes('#1F6FEB')))

// 同 mtime 同大小改写（粗精度盘上的真实情形）：不带 fresh 会一直给旧的那份，带 fresh 必须换出来
const before = fs.readFileSync(tokensFile)
const st = fs.statSync(tokensFile)
fs.writeFileSync(tokensFile, before.toString('utf8').replace('#1f6feb', '#c8763e'))
fs.utimesSync(tokensFile, st.atime, st.mtime)                      // 把 mtime 原样按回去，印记不变
const sameStamp = fs.statSync(tokensFile)
check('夹具确实构造出「内容变了、印记没变」', sameStamp.size === st.size && Math.round(sameStamp.mtimeMs) === Math.round(st.mtimeMs))
const blind = await call(url('a.html'), { 'if-none-match': settled.headers.ETag })
check('印记没变时，普通请求还以为是最新的（这正是要 fresh 的原因）', blind.status === 304, String(blind.status))
const forced = await call(url('a.html', '&fresh=1'), { 'if-none-match': settled.headers.ETag })
check('fresh=1：跳过缓存、重新打包，换出新内容', forced.status === 200
  && (htmlOf(forced).includes('#c8763e') || htmlOf(forced).includes('#C8763E')), String(forced.status))
const afterFresh = await call(url('a.html'), { 'if-none-match': forced.headers.ETag })
check('fresh 那次把缓存更新了：下一次普通请求就是新内容', afterFresh.status === 304, String(afterFresh.status))
const afterFreshBody = await call(url('a.html'))
check('缓存里确实是新内容', htmlOf(afterFreshBody).includes('#c8763e') || htmlOf(afterFreshBody).includes('#C8763E'))

check('fresh 换出了新内容，ETag 也跟着换了（按内容算）', !!forced.headers.ETag && forced.headers.ETag !== settled.headers.ETag, `${settled.headers.ETag} → ${forced.headers.ETag}`)
// 浏览器普通地址下还存着旧内容（fresh 是另一个地址，它那份没被换掉），带旧 ETag 来问：不能 304
const oldTag = await call(url('a.html'), { 'if-none-match': settled.headers.ETag })
check('带旧内容的 ETag 来问：给 200 和新内容，不会 304 让浏览器接着用旧的', oldTag.status === 200
  && (htmlOf(oldTag).includes('#c8763e') || htmlOf(oldTag).includes('#C8763E')), String(oldTag.status))

// 印记看不出来的改动、也没人点刷新：等目录监听报上来，缓存跟着作废，普通请求就是新内容
const lastN = () => { const c = tracker.stateOf('t').changes || []; return c.length ? c[c.length - 1].n : 0 }
const until = async (fn, ms) => { const end = Date.now() + ms; while (Date.now() < end) { if (fn()) return true; await new Promise((r) => setTimeout(r, 50)) } return fn() }
await new Promise((r) => setTimeout(r, 400)) // 前面几次写的监听先报完
const n0 = lastN()
const st2 = fs.statSync(tokensFile)
fs.writeFileSync(tokensFile, fs.readFileSync(tokensFile, 'utf8').replace(/#c8763e/i, '#2d9b5a'))
fs.utimesSync(tokensFile, st2.atime, st2.mtime) // 印记照样不变
check('目录监听报了这次改动', await until(() => lastN() > n0, 5000), `changeN ${n0} → ${lastN()}`)
const watched = await call(url('a.html'), { 'if-none-match': afterFresh.headers.ETag || forced.headers.ETag })
check('监听报了改动：缓存作废，普通请求拿到新内容', watched.status === 200 && /#2d9b5a/i.test(htmlOf(watched)), String(watched.status))

// 打包这段时间里，读过的文件被删了（读完 tokens.css、还在读 app.css 时）：这一份不能进缓存
await new Promise((r) => setTimeout(r, 400))
const realRead = fs.readFileSync
const realStat = fs.statSync
let armed = true
fs.readFileSync = function (f, ...rest) {
  const out = realRead.call(this, f, ...rest)
  if (armed && typeof f === 'string' && f.endsWith(`${path.sep}app.css`)) { armed = false; fs.renameSync(tokensFile, tokensFile + '.gone') }
  return out
}
let racedDel
try { racedDel = await call(url('a.html', '&fresh=1')) } finally { fs.readFileSync = realRead }
check('夹具确实在打包中途删了文件', !armed && !fs.existsSync(tokensFile))
check('打包中途删了用到的文件：照常给内容，但不进缓存（没有 ETag）', racedDel.status === 200 && !racedDel.headers.ETag, `${racedDel.status} ${racedDel.headers.ETag}`)
fs.renameSync(tokensFile + '.gone', tokensFile)

const other = await call(url('b.html'))
const otherAgain = await call(url('b.html'), { 'if-none-match': other.headers.ETag })
check('另一屏单独缓存：自己的 ETag、自己 304', other.status === 200 && other.headers.ETag !== first.headers.ETag && otherAgain.status === 304)

const badKey = await call(url('../etc/passwd.html'))
check('越界的 key：400', badKey.status === 400, String(badKey.status))
const missing = await call(url('nope.html'))
check('没有这一屏：404', missing.status === 404, String(missing.status))

{
  const rawError = async (key, status, error, extra = '', headers = {}, peer) => {
    for (const mode of ['1', 'doc']) {
      const out = await call(url(key, '&raw=' + mode + extra), headers, peer)
      if (out.status !== status || out.headers['Content-Type'] !== 'application/json; charset=utf-8' || out.body !== JSON.stringify({ error })) return false
    }
    return true
  }
  check('独立页：不存在的屏返回 JSON 404', await rawError('nope.html', 404, 'no-screen'))
  check('独立页：越界的 key 返回 JSON 400', await rawError('../etc/passwd.html', 400, 'bad key'))
  check('独立页：目标已变更时返回 JSON 409', await rawError('a.html', 409, 'moved', '&targetKey=old-target'))
  check('独立页：admit 拒绝跨站请求和非主人身份', await rawError('a.html', 403, 'forbidden', '', { 'sec-fetch-site': 'cross-site' })
    && await rawError('a.html', 403, 'forbidden', '', {}, { principal: { kind: 'guest' } }))
  const owner = await call(url('a.html', '&raw=1'), { host: 'dsh.example.test' }, { principal: { kind: 'owner' } })
  check('独立页：通过 DSH WebServer 准入的远程主人可打开', owner.status === 200 && owner.body.includes('<iframe id="f"'))
}

// picker 换了（升级了插件、运行中替换了文件）：不能再给内联着旧 picker 的那份
await new Promise((r) => setTimeout(r, 400)) // 前面挪回 tokens.css 的监听先报完，别在两次请求之间清掉缓存
let pickerReads = 0
fs.readFileSync = function (f, ...rest) {
  if (typeof f === 'string' && f.endsWith(`${path.sep}picker.js`)) pickerReads++
  return realRead.call(this, f, ...rest)
}
try {
  const cached = await call(url('b.html'))
  pickerReads = 0
  const rawB = await call(url('b.html', '&raw=1'), { 'if-none-match': cached.headers.ETag })
  const docB = await call(url('b.html', '&raw=doc'), { 'if-none-match': cached.headers.ETag })
  check('先取 JSON 包，再带它的 ETag 请求独立页：200 且没有 picker', rawB.status === 200 && rawB.headers['Content-Type'] === 'text/html; charset=utf-8'
    && docB.status === 200 && htmlOf(docB).includes('<h1>B</h1>') && htmlOf(docB).includes('window.designScriptMarker = true')
    && !htmlOf(docB).includes('__DSH_READ_FOLDER__'))
  const revalidatedB = await call(url('b.html'), { 'if-none-match': cached.headers.ETag })
  check('独立页不读取 picker，也不驱逐 JSON 缓存：JSON 请求仍命中 304', pickerReads === 0 && revalidatedB.status === 304, `${pickerReads} ${revalidatedB.status}`)
  fs.statSync = function (f, ...rest) {
    const s = realStat.call(this, f, ...rest)
    return typeof f === 'string' && f.endsWith(`${path.sep}picker.js`) ? { ...s, size: s.size + 1, isFile: () => true } : s
  }
  const swapped = await call(url('b.html'))
  check('picker 换了：不用留着的包，重新打包', pickerReads === 1 && swapped.status === 200, `${pickerReads} ${swapped.status}`)
} finally {
  fs.readFileSync = realRead
  fs.statSync = realStat
}

// 一页多状态（#30）：?state=paid 打包时就把 <html data-state> 设好（srcdoc 里没有地址参数）；和不带状态的分开缓存；怪名字不设
{
  const SET = 'document.documentElement.setAttribute("data-state","paid")'
  writeOld('o.html', '<!doctype html><html data-state="default"><head><meta name="dsh-states" content="default:待付款, paid:已付款"></head><body><a href="?state=paid">付</a></body></html>')
  const plain = await call(url('o.html'))
  const paid = await call(url('o.html', '&state=paid'))
  const bad = await call(url('o.html', '&state=' + encodeURIComponent('<x>')))
  const old = await call(url('a.html', '&state=paid'))
  check('状态：带 ?state=paid 的那份开画前设好 data-state，地址也带上状态（返回、跳转按它算）', paid.status === 200 && htmlOf(paid).includes(SET) && /"href":"[^"]*\/o\.html\?state=paid"/.test(htmlOf(paid)), htmlOf(paid).slice(0, 400))
  check('状态：页面没写这个状态（老页面自己拿 ?state= 当参数）→ 不设', old.status === 200 && !htmlOf(old).includes(SET))
  check('状态：和不带状态的分开缓存（不同 ETag、不带的那份没设状态）', !!paid.headers.ETag && paid.headers.ETag !== plain.headers.ETag && !htmlOf(plain).includes('setAttribute("data-state","'), `${plain.headers.ETag} ${paid.headers.ETag}`)
  check('状态：怪名字不设、当没带', bad.status === 200 && !htmlOf(bad).includes('setAttribute("data-state","'))
}

// 文件没动、信任变了：这套是装好的别人的设计系统，退回一版和现在一模一样的旧版——文件一个都没写，
// 但退回来的页面从此按别人做的预览（要加硬规矩）。不能再给缓存里那份没加规矩的
const ver = tracker.keepVersion('t', '测试')
const { LIBRARY_DIR } = await import('../lib/works.js')
const libFile = path.join(LIBRARY_DIR, 'works.json')
let lib = { format: 1, works: [] }
try { lib = JSON.parse(fs.readFileSync(libFile, 'utf8')) } catch { /* 还没有 */ }
// 「我的作品」里已经记着这个目录（自己做的）：换成「装好的别人的设计系统」（/var → /private/var 这种按真实路径比）
const realDesign = fs.realpathSync(design)
lib.works = lib.works.filter((w) => { try { return fs.realpathSync(w.dir) !== realDesign } catch { return true } })
lib.works.push({ dir: realDesign, trust: 'zip', kind: 'system', hashes: { 'other.html': 'f'.repeat(64) } })
fs.mkdirSync(LIBRARY_DIR, { recursive: true })
fs.writeFileSync(libFile, JSON.stringify(lib))
const warm = await call(url('b.html'))
let warmBody = {}
try { warmBody = JSON.parse(warm.body) } catch { /* 下面报 */ }
check('夹具：退回之前这一屏不加规矩、进了缓存', warm.status === 200 && warmBody.strict === false && !!warm.headers.ETag, `${warm.status} ${warmBody.strict} ${warm.headers.ETag}`)
const bBefore = fs.statSync(path.join(design, 'b.html'))
const trustBefore = tracker.snapshot('t').trust
tracker.restoreVersion('t', ver && ver.n)
await tracker.setTarget('t2', { kind: 'file', file: path.join(design, 'b.html'), root: design }, { source: 'user', popup: false })
const trustAfter = tracker.snapshot('t').trust
check('信任指纹跟着变了，别的会话看到的也是新的（远程看的右侧栏按它作废留着的包）', !!trustBefore && !!trustAfter && trustAfter !== trustBefore && tracker.snapshot('t2').trust === trustAfter, `${trustBefore} → ${trustAfter} / ${tracker.snapshot('t2').trust}`)
const bAfter = fs.statSync(path.join(design, 'b.html'))
check('夹具：退回时文件一个都没写（印记不变）', bBefore.mtimeMs === bAfter.mtimeMs && bBefore.ino === bAfter.ino)
const nestedOutsideScope = await call(url('sub/detail.html', '&raw=doc').replace('session=t&', 'session=t2&'))
check('单文件目标的独立页不能直接打开同目录的子屏', nestedOutsideScope.status === 404 && nestedOutsideScope.body === '{"error":"no-screen"}')
const nowStrict = await call(url('b.html'), { 'if-none-match': warm.headers.ETag })
let strictBody = {}
try { strictBody = JSON.parse(nowStrict.body) } catch { /* 下面报 */ }
check('信任变了、文件没动：重新打包成加规矩的那份，不回 304', nowStrict.status === 200 && strictBody.strict === true, `${nowStrict.status} strict=${strictBody.strict}`)

// 别人做的（加硬规矩）带状态：设状态那段也要带 nonce，不然被 CSP 拦掉、永远停在默认状态
{
  const sp = await call(url('b.html', '&state=paid'))
  const h = htmlOf(sp)
  const nonce = (/script-src 'nonce-([^']+)'/.exec(h) || [])[1]
  check('状态（加硬规矩）：设状态的脚本带着 CSP 里那个 nonce', sp.status === 200 && JSON.parse(sp.body).strict === true && !!nonce && h.includes(`<script nonce="${nonce}">document.documentElement.setAttribute("data-state","paid")`), h.slice(0, 600))

  const doc = await call(url('b.html', '&raw=doc&state=paid'))
  const raw = htmlOf(doc)
  const rawNonce = /script-src 'nonce-([^']+)'/.exec(raw)?.[1]
  check('独立页（加硬规矩）：沙盒只放行带 nonce 的脚本，保留内联样式和 data: 资源', doc.status === 200 && !!rawNonce
    && raw.startsWith('<!doctype html><meta http-equiv="Content-Security-Policy"') && JSON.parse(doc.body).strict
    && raw.includes("style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:;"))
  check('独立页（加硬规矩）：meta、切屏桥、状态和模拟数据脚本用同一个 nonce', !!rawNonce
    && raw.includes(`<script nonce="${rawNonce}">(function rawLinkBridge(`)
    && raw.includes(`<script nonce="${rawNonce}">document.documentElement.setAttribute("data-state","paid")`)
    && raw.includes(`<script nonce="${rawNonce}">(function mockRuntime(`))
  check('独立页（加硬规矩）：去掉设计脚本和 picker，禁用原页面的刷新设置', raw.includes('<h1>B</h1>')
    && raw.includes('data-dsh-off-http-equiv="refresh"') && !/designScriptMarker|__DSH_READ_FOLDER__/.test(raw))
  check('独立页（加硬规矩）：根目录、带状态的当前目录、子目录都补 index.html', hasDirectoryLinks(raw))
  const back = attrOf(raw, 'back')
  const backUrl = new URL(back || '', remotePage)
  check('独立页（加硬规矩）：没有 base，保留锚点并在当前标签打开有效的另一屏', !hasBase(raw)
    && attrOf(raw, 'fragment') === '#sec' && back?.startsWith('?') && backUrl.pathname === remotePage.pathname
    && backUrl.searchParams.get('key') === 'a.html' && backUrl.searchParams.get('raw') === '1' && backUrl.hash === '#details'
    && attrOf(raw, 'back', 'target') === undefined)
  check('独立页（加硬规矩）：阻止外链、脚本地址、未登记的屏和外部 SVG 链接', ['https', 'relative-host', 'script-url', 'missing'].every((id) => attrOf(raw, id) === '#'
    && attrOf(raw, id, 'target') === undefined) && attrOf(raw, 'svg-link', 'xlink:href') === '#')
  check('独立页（加硬规矩）：SVG 动画不能换链接地址，普通的尺寸动画保留', attrOf(raw, 'change-link', 'attributename') === undefined
    && attrOf(raw, 'change-size', 'attributename') === 'r')
  check('独立页（加硬规矩）：清理表单地址和提交按钮的覆盖地址，模拟数据不能重新写入外链', attrOf(raw, 'strict-form', 'action') === undefined
    && attrOf(raw, 'strict-form', 'target') === undefined && attrOf(raw, 'submit', 'formaction') === undefined
    && attrOf(raw, 'mock-link') === '#sec' && attrOf(raw, 'mock-link', 'data-mock-attr') === undefined)
  check('严格 JSON 包仍保留原页面的脚本，由其 CSP 限制执行', h.includes('designScriptMarker') && h.includes('window.__DSH_READ_FOLDER__='))

  writeOld('b.html', screenB.replace('<h1>B</h1>', '<h1>Current B</h1>'))
  fs.rmSync(path.join(design, 'snapshot-only.html'))
  writeOld('live-only.html', '<h1>Current screen</h1>')
  const latest = await call(url('b.html', '&raw=doc'))
  const previous = await call(url('b.html', `&raw=doc&state=paid&at=${ver?.at}`, ver?.n))
  const wrongAt = await call(url('b.html', '&raw=1&at=1', ver?.n))
  check('独立页：v 和 at 选中旧快照，仍会设置 state', !!ver && latest.status === 200 && htmlOf(latest).includes('<h1>Current B</h1>')
    && previous.status === 200 && htmlOf(previous).includes('<h1>B</h1>') && htmlOf(previous).includes('setAttribute("data-state","paid")'))
  check('独立页：版本时间不匹配时返回 JSON 404', wrongAt.status === 404 && wrongAt.body === '{"error":"no-screen"}')
  const archiveHref = attrOf(htmlOf(previous), 'archive')
  const archiveUrl = new URL(archiveHref || '', remotePage)
  const archive = await call(asDoc(archiveUrl).href, remoteHeaders, ownerPeer)
  check('独立页：旧版链接保留目标和快照编号、时间，且用快照的屏清单', archiveHref?.startsWith('?') && archiveUrl.hash === '#archive'
    && Object.entries({ session: 't', key: 'snapshot-only.html', targetKey, v: String(ver?.n), at: String(ver?.at), raw: '1' })
      .every(([key, value]) => archiveUrl.searchParams.get(key) === value)
    && archive.status === 200 && htmlOf(archive).includes('<h1>Snapshot screen</h1>') && attrOf(htmlOf(previous), 'live') === '#'
    && attrOf(htmlOf(latest), 'archive') === 'snapshot-only.html#archive' && new URLSearchParams(attrOf(htmlOf(latest), 'live')).get('key') === 'live-only.html')
}

// 真正经过 HTTP 和 admit()，请求头由 Chrome 生成。
{
  let chromeClosed
  const browser = createBrowser({
    launch(cmd, args, opts) {
      const child = spawn(cmd, args, { ...opts, env: { ...process.env, ...(realHome ? { HOME: realHome } : {}), ...(realProfile ? { USERPROFILE: realProfile } : {}) } })
      chromeClosed = new Promise(resolve => child.once('close', resolve))
      console.log(`  Chrome PID ${child.pid}`)
      return child
    },
  })
  if (!browser.info().available) {
    console.log('↷ 未找到 Chrome，请设置 CHROME_BIN 运行独立页浏览器回归测试')
  } else {
    let extHits = 0
    const extServer = http.createServer((req, res) => {
      extHits++
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      res.end('<!doctype html><title>External OK</title><p>ok</p>')
    })
    extServer.listen(0, '127.0.0.1')
    await once(extServer, 'listening')
    const extUrl = `http://127.0.0.1:${extServer.address().port}/ok`
    writeOld('index.html', `<!doctype html><title>Home</title><meta name="dsh-states" content="default:Home, empty:Empty"><h1 id="top">Index</h1><a id="next" href="next.html?state=paid#sec">Next</a><a id="sub" href="sub/">Sub</a><a id="ext" href="${extUrl}">Ext</a><script>document.documentElement.dataset.designScript = "ran"</script>`)
    const nextHtml = `<!doctype html><title>Paid &amp; ready</title><meta name="dsh-states" content="default:Open, paid:Paid">
<h1>Next</h1><div style="height:1100px"></div><section id="sec">Paid section</section><img id="image" src="pixel.png" onload="document.documentElement.dataset.imageHandler = 'ran'">
<a id="root" href="/">root</a><a id="dir" href="./?state=default#top">directory</a>
<div style="height:800px"></div><script>document.documentElement.dataset.designScript = "ran"</script>`
    writeOld('next.html', nextHtml)
    lib.works.push({ dir: realDesign, trust: 'zip', hashes: { 'next.html': crypto.createHash('sha256').update(nextHtml).digest('hex') } })
    fs.writeFileSync(libFile, JSON.stringify(lib))
    const requests = []
    const server = http.createServer((req, res) => {
      const { pathname, searchParams } = new URL(req.url, 'http://127.0.0.1')
      if (pathname !== remotePage.pathname) {
        res.writeHead(404).end()
        return
      }
      const raw = searchParams.get('raw')
      const site = req.headers['sec-fetch-site']
      const key = searchParams.get('key')
      res.on('finish', () => requests.push({ raw, site, key, status: res.statusCode }))
      if (raw === '1') res.setHeader('Set-Cookie', 'dsh_bundle_test=session; Path=/; SameSite=Lax')
      routes.get('bundle')(req, res)
    })
    try {
      server.listen(0, '127.0.0.1')
      await once(server, 'listening')
      const start = new URL(remotePage.pathname, `http://127.0.0.1:${server.address().port}`)
      start.search = new URLSearchParams({ session: 't', key: 'index.html', targetKey, raw: '1' })
      await browser.withPage({ url: start.href, w: 800, h: 600 }, async page => {
        async function waitForScreen(key, heading) {
          const deadline = Date.now() + 10000
          while (Date.now() < deadline) {
            const current = await page.eval('new URL(location.href).searchParams.get("key")').catch(() => '')
            if (current === key) {
              const shown = await page.frameEval('document.readyState === "complete" && document.querySelector("h1")?.textContent', { timeoutMs: 1500 }).catch(() => '')
              if (shown === heading) return
            }
            await new Promise(resolve => setTimeout(resolve, 50))
          }
          throw new Error(`未打开 ${key}: ${JSON.stringify(requests)}`)
        }
        const click = (id, opts) => page.frameEval(`document.getElementById(${JSON.stringify(id)}).click()`, opts)
        const sandbox = () => page.eval('document.getElementById("f").getAttribute("sandbox")')
        await waitForScreen('index.html', 'Index')
        check('Chrome：独立页直接打开 200，普通屏在宽松沙盒里运行设计脚本', requests.some(r => r.raw === '1' && r.status === 200)
          && await sandbox() === 'allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads allow-modals'
          && await page.frameEval('document.documentElement.dataset.designScript === "ran"'))
        check('Chrome：外壳可见 DSH cookie，沙盒页不能读取外壳 DOM 或 cookie', await page.eval('document.cookie.includes("dsh_bundle_test=session")')
          && await page.frameEval(`(() => {
            const blocked = read => { try { read(); return false } catch (e) { return e.name === 'SecurityError' } }
            return self.origin === 'null' && blocked(() => parent.document) && blocked(() => document.cookie)
          })()`))
        await click('next')
        await waitForScreen('next.html', 'Next')
        {
          const deadline = Date.now() + 1500
          while (Date.now() < deadline && !(await page.frameEval('scrollY > 900 && document.querySelector("#image").naturalWidth === 1').catch(() => false))) {
            await new Promise(resolve => setTimeout(resolve, 30))
          }
        }
        check('Chrome：点击下一屏，raw=doc 带 same-origin 返回 200', requests.some(r =>
          r.raw === 'doc' && r.key === 'next.html' && r.site === 'same-origin' && r.status === 200))
        const strictDiag = {
          sb: await sandbox(),
          top: await page.eval('({ title: document.title, hash: location.hash, state: new URL(location.href).searchParams.get("state") })'),
          fr: await page.frameEval('({ state: document.documentElement.dataset.state, designScript: document.documentElement.dataset.designScript, imgH: document.documentElement.dataset.imageHandler, scrollY, nw: document.querySelector("#image")?.naturalWidth })'),
        }
        check('Chrome：严格屏只允许脚本，状态、锚点、图片和标题生效', strictDiag.sb === 'allow-scripts'
          && strictDiag.top.title === 'Paid & ready' && strictDiag.top.hash === '#sec' && strictDiag.top.state === 'paid'
          && strictDiag.fr.state === 'paid' && !strictDiag.fr.designScript && !strictDiag.fr.imgH && strictDiag.fr.scrollY > 900 && strictDiag.fr.nw === 1,
          JSON.stringify(strictDiag))
        await page.eval('history.back()')
        await waitForScreen('index.html', 'Index')
        await page.eval('history.forward()')
        await waitForScreen('next.html', 'Next')
        check('Chrome：浏览器后退、前进恢复原屏和锚点', await page.eval('location.hash === "#sec"'))
        await click('root')
        await waitForScreen('index.html', 'Index')
        check('Chrome：点击 / 回到 index.html，恢复该屏的沙盒权限', await sandbox() === 'allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads allow-modals')
        await click('next')
        await waitForScreen('next.html', 'Next')
        await click('dir')
        await waitForScreen('index.html', 'Index')
        check('Chrome：点击 ./ 回到 index.html，保留状态与锚点', await page.eval('location.hash === "#top" && new URL(location.href).searchParams.get("state") === "default"')
          && await page.frameEval('document.documentElement.dataset.state === "default"'))
        await click('sub')
        await waitForScreen('sub/index.html', 'Sub index')
        await click('detail')
        await waitForScreen('sub/detail.html', 'Nested screen')
        check('Chrome：子目录索引和详情都能换屏', requests.some(r => r.raw === 'doc' && r.key === 'sub/detail.html' && r.status === 200))
        const docs = requests.filter(r => r.raw === 'doc')
        check('Chrome：每次换屏都走真实同源请求，没有 403', docs.length === 9
          && docs.every(r => r.site === 'same-origin' && r.status === 200) && requests.every(r => r.status === 200), JSON.stringify(requests))
        await page.eval('history.go(-4)')
        await waitForScreen('index.html', 'Index')
        await click('ext', { userGesture: true })
        {
          const deadline = Date.now() + 4000
          while (!extHits && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 40))
        }
        check('Chrome：普通屏点默认外链在 noopener 新标签打开（不被外壳 frame-src 拦截）', extHits >= 1
          && await page.eval('new URL(location.href).searchParams.get("key") === "index.html"'), `extHits=${extHits}`)
        const beforeDyn = extHits
        await page.frameEval(`(() => { const a = document.getElementById('next'); a.setAttribute('href', ${JSON.stringify(extUrl + '?dyn=1')}); a.click() })()`, { userGesture: true })
        {
          const deadline = Date.now() + 4000
          while (extHits <= beforeDyn && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 40))
        }
        check('Chrome：普通屏脚本把站内链动态改成外链也能打开新标签', extHits > beforeDyn
          && await page.eval('new URL(location.href).searchParams.get("key") === "index.html"'), `before=${beforeDyn},after=${extHits}`)
      })
    } catch (error) {
      check('Chrome 独立页导航', false, error.stack)
    } finally {
      browser.destroy()
      await chromeClosed
      if (server.listening) await new Promise(resolve => server.close(resolve))
      if (extServer.listening) await new Promise(resolve => extServer.close(resolve))
    }
  }
}

for (const d of disposers) { try { d() } catch { /* 关预览服务器 */ } }
try { fs.rmSync(home, { recursive: true, force: true }) } catch { /* 临时目录，删不掉也无所谓 */ }
try { fs.rmSync(design, { recursive: true, force: true }) } catch { /* 同上 */ }

console.log(`\n${pass} 通过，${fail} 失败`)
process.exit(fail ? 1 : 0)
