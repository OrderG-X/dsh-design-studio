/**
 * 预览服务器：每个预览目标单独开一个 127.0.0.1 随机端口，页面在自己的源里跑。
 *
 *   file   本地 HTML：以它所在目录为根，静态给文件；目录里有改动就通过 SSE 让页面整页刷新
 *   proxy  本地开发服务器（vite / next / …）：原样转发，WebSocket 也转（热更新照常用）
 *
 * 为什么不挂在 DSH 自己的地址下：
 *   - 挂在子路径下，页面里 /assets/x.js 这种根路径会打到 DSH 自己身上；独立端口就没这个问题
 *   - DSH 桌面版不转发 WebSocket，开发服务器的热更新会断；自己的端口可以转
 *   - 页面和 DSH 不同源，预览的页面碰不到 DSH 的接口
 *
 * 每个 HTML 页面都注入 /__dsh_design__/picker.js：负责点选 / 框选，用 postMessage 和右侧栏通信。
 */

import crypto from 'node:crypto'
import fs from 'node:fs'
import { PREVIEW_TOKEN, sigOf, withPreviewToken } from './core.js'
import { readDropFolder } from './drop-folder.js'
import http from 'node:http'
import net from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { tokenize } from './gallery/html.js'
import { FRAME_MAIN, SLOT_BOX } from './slot.js'
import { STATE_RE, statesOfHtml } from './states.js'
import { MOCK_FILE, MOCK_MAX, mockOf, mockScript, mockBridge, parseMock } from './mock.js'
import { libFontIdOf } from './fonts.js'
import { dirReader, versionReader, expandPreview } from './comp-io.js'
import { catalog } from './components.js'
import { LOGIN_MAX, loginState } from './dev-login.js'

export const INTERNAL = '/__dsh_design__/'
const PICKER_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'picker.js')
const DRAFT_JS = path.join(path.dirname(fileURLToPath(import.meta.url)), 'draft-page.js')
// 草稿往外吐：模型一点点流的时候来多少吐多少（不拖后腿，右侧栏中途才来看也是先把写到的一口气给）；
// 整页一下子到的（模型服务把参数憋到最后一块给：一块 DRAFT_LUMP 字以上、紧跟着就写完了，或者来看时已经写完、draft.js 记着是整段到的）才排队，
// 每 50ms 一截、约 60 拍（3 秒）放完，一截至少 100 字
const DRAFT_TICK = 50
const DRAFT_STEP = 100
const DRAFT_SPREAD = 60
const DRAFT_LUMP = 1500
const MAX_SERVERS = 8
// Let a browser carrying old loopback cookies reach the cleanup response.
export const STANDALONE_MAX_HEADER_SIZE = 64 * 1024
const MAX_HTML = 8 * 1024 * 1024 // 要注入脚本的 HTML 最多读这么大
const UP_HOSTS = ['127.0.0.1', '::1'] // 开发服务器可能只听其中一个
const DEBOUNCE_MS = 120

export const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.bmp': 'image/bmp',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.wasm': 'application/wasm',
}

// 改动通知里不算的：版本库、依赖、系统垃圾
const EXPORTS = /^(exports([\\/][^\\/]+\.(png|pdf|pptx|html))?|refs([\\/][^\\/]+\.(png|jpe?g|gif|webp))?)$/i // 导出的图片 / PDF / PPT / HTML 演示、参考图（和第一次建的 exports / refs 目录）：不算设计改了
const IGNORED = /(^|[\\/])(\.git|node_modules|\.DS_Store|\.next|\.cache|\.turbo)([\\/]|$)/
const ANNOTATIONS = /^annotations\.json(\.[0-9a-z]+\.tmp)?$/i // 业务标注（DSH 写文件时先写 .tmp 再改名）：右侧栏靠轮询跟上，页面用不到它，别一改就整屏刷新
const FIX_NOTES = /^fix-notes\.json(\.[0-9a-z]+\.tmp)?$/i // 修复便签：同样只给侧栏，改它不刷新页面
const HANDOFF = /^handoff([\\/]|$)/i // 转成代码的交接包（说明和截图）：不算设计改了，也别在截图时把页面刷掉

/** 只认本机名 + 自己的端口（防 DNS 重绑定：外站把域名解析到 127.0.0.1 也进不来） */
export function hostOk(host, port) {
  const h = String(host || '').toLowerCase()
  return h === `127.0.0.1:${port}` || h === `localhost:${port}` || h === `[::1]:${port}`
}

/**
 * 最先跑的一小段：记下页面脚本报错、没载出来的样式表 / 脚本（设计体检报给模型）。
 * picker 在 </body> 前，等它装上，前面脚本的报错早过去了
 */
export const ERR_CATCHER = '<script>(()=>{if(window.__dshErrs)return;const L=window.__dshErrs=[];const add=(x)=>{if(L.length<30)L.push(x)};' +
  'addEventListener("error",(e)=>{const t=e.target;if(t&&t!==window&&t.tagName){const h=t.href;add({res:1,tag:t.tagName.toLowerCase(),src:String(t.currentSrc||t.src||(h&&typeof h.baseVal==="string"?h.baseVal:h)||"").slice(0,300)})}' +
  'else add({msg:String(e.message||"").slice(0,300),src:String(e.filename||"").slice(0,300),line:e.lineno||0})},true);' +
  'addEventListener("unhandledrejection",(e)=>{const r=e.reason;add({msg:String((r&&r.message)||r).slice(0,300),src:"",line:0})})})();(' + installHistoryKeys.toString() + ')()</script>'

// 在设计自己的脚本之前收下专用端口。普通消息监听器读不到端口，页面也不能指定撤销方向。
function installHistoryKeys() {
  if (parent === window || !window.MessagePort || Object.hasOwn(window, '__dshForwardHistoryKey')) return
  const send = Function.call.bind(MessagePort.prototype.postMessage)
  const close = Function.call.bind(MessagePort.prototype.close)
  const read = key => Function.call.bind(Object.getOwnPropertyDescriptor(MessageEvent.prototype, key).get)
  const sourceOf = read('source'), dataOf = read('data'), portsOf = read('ports')
  const stop = Function.call.bind(Event.prototype.stopImmediatePropagation)
  const phase = Function.call.bind(Object.getOwnPropertyDescriptor(Event.prototype, 'eventPhase').get)
  let port, stroke, redo, repeat
  addEventListener('message', e => {
    if (!e.isTrusted || sourceOf(e) !== parent) return
    const data = dataOf(e)
    if (data?.dshDesign !== 1 || data.type !== 'historyPort') return
    stop(e)
    if (port) close(port)
    port = portsOf(e)[0]
  }, true)
  addEventListener('pointerdown', e => {
    if (port && e.isTrusted) send(port, 'pointerdown')
  }, true)
  addEventListener('keydown', e => {
    stroke = null
    if (!port || !e.isTrusted || e.isComposing || e.keyCode === 229 || e.altKey || !(e.metaKey || e.ctrlKey)) return
    const key = e.key.toLowerCase()
    if (key !== 'z' && !(key === 'y' && e.ctrlKey)) return
    if (e.composedPath().some(el => el.isContentEditable || !el.readOnly && (el.matches?.('textarea,[role=textbox]:not([aria-readonly=true])') ||
        el.tagName === 'INPUT' && !['range','color','button','submit','reset','checkbox','radio','file','image','hidden'].includes(el.type)))) return
    stroke = e
    redo = e.shiftKey || key === 'y'
    repeat = e.repeat
  }, true)
  Object.defineProperty(window, '__dshForwardHistoryKey', { value: e => {
    if (!stroke || e !== stroke || !port || !phase(e)) return false
    stroke = null
    if (!repeat) send(port, redo)
    return true
  } })
}

/**
 * 一页多状态（#30）：地址带 ?state=paid、页面 <meta name="dsh-states"> 里写了 paid → 开画前把 <html data-state> 设成它（不闪默认状态）。
 * 页面没写这个状态（老页面自己拿 ?state= 当参数）给 ''：完全不碰页面的 data-state
 */
export function stateScript(html, url) {
  let s = ''
  try { s = new URL(String(url || ''), 'http://x').searchParams.get('state') || '' } catch { return '' }
  if (!STATE_RE.test(s) || !statesOfHtml(html).some((x) => x.name === s)) return ''
  // window.__dshState：模拟数据（mock.js）认它——这页状态跟着数据走时，这一屏临时当成这个状态
  return `<script>document.documentElement.setAttribute("data-state","${s}");window.__dshState="${s}"</script>`
}

/** 放进 <head> 最前面；没写 <head> 就放在 <html> / <!doctype> 后面（放到 doctype 前面页面会进怪异模式） */
/** 别人做的页面：规矩放到真实的 doctype 后、任何活动内容前，不能让页面里的假 <head>（比如写在注释里的）藏掉它 */
export function insertFirst(html, tag) {
  const first = tokenize(html).find(token => token.type !== 'comment' && (token.type !== 'text' || token.text.trim()))
  const at = first?.type === 'doctype' ? first.end : 0
  return html.slice(0, at) + tag + html.slice(at)
}
export function headInsert(html, tag) {
  const m = /<head\b[^>]*>/i.exec(html) || /<html\b[^>]*>/i.exec(html) || /^\s*<!doctype\b[^>]*>/i.exec(html)
  return m ? html.slice(0, m.index + m[0].length) + tag + html.slice(m.index + m[0].length) : tag + html
}

/**
 * 在 </body> 前（没有就在末尾）插入选取脚本，<head> 最前面放报错记录。
 * nonce：别人做的设计（设计库来的）加了「只准带这个记号的脚本跑」的规矩，我们自己的两段脚本带上它；data-strict 让 picker 拦外链
 */
export function injectPicker(html, { nonce = '', url = '', mock = null, sig = '' } = {}) {
  const n = nonce ? ` nonce="${nonce}"` : ''
  const tag = `<script src="${INTERNAL}picker.js"${n}${sig ? ` data-edit-sig="${sig}"` : ''}${nonce ? ' data-strict="1"' : ''}></script>`
  const i = html.toLowerCase().lastIndexOf('</body>')
  // 模拟数据（#30）：设计目录里有 mock.json 就每屏都带上（数据里的 < 都转义了，替换 nonce 碰不到它）
  const lead = ERR_CATCHER + stateScript(html, url) + mockScript(mock)
  return headInsert(i >= 0 ? html.slice(0, i) + tag + html.slice(i) : html + tag, nonce ? lead.replaceAll('<script>', `<script${n}>`) : lead)
}

const VOID_TAGS = new Set('area base br col embed hr img input link meta param source track wbr'.split(' '))
const COMP_PAGE_CSS = '<style>html,body{min-height:0!important;height:auto!important;overflow:visible!important}body{margin:0!important;padding:16px!important}</style>'

/** 一页的 <head>（到 </head> 为止，没有就补一个）和 <body> 开头标签 */
function headAndBody(html, toks) {
  let headEnd = -1
  let bodyTag = '<body>'
  for (const t of toks) {
    if (headEnd < 0 && t.type === 'endtag' && t.tag.name === 'head') headEnd = t.end
    if (t.type === 'tag' && t.tag.name === 'body') { if (headEnd < 0) headEnd = t.start; bodyTag = html.slice(t.start, t.end); break }
  }
  let head = headEnd > 0 ? html.slice(0, headEnd) : '<!doctype html><html><head><meta charset="utf-8">'
  if (!/<\/head>\s*$/i.test(head)) head += '</head>'
  return { head, bodyTag }
}

/** 从 i 号标签起的一整段（含里面同名嵌套的）；自闭合、空元素就是它自己 */
function elementAt(html, toks, i) {
  const t = toks[i]
  if (t.tag.selfClosing || VOID_TAGS.has(t.tag.name)) return html.slice(t.start, t.end)
  let depth = 0
  for (let j = i; j < toks.length; j++) {
    const u = toks[j]
    if (u.type === 'tag' && u.tag.name === t.tag.name && !u.tag.selfClosing) depth++
    else if (u.type === 'endtag' && u.tag.name === t.tag.name && --depth === 0) return html.slice(t.start, u.end)
  }
  return ''
}

const pageOf = (head, bodyTag, piece) => head.replace(/<\/head>\s*$/i, COMP_PAGE_CSS + '</head>') + '\n' + bodyTag + '\n' + piece + '\n</body></html>'

/**
 * 组件墙（2.0），展开前：拿一屏当底，只留 <head>（样式、字体照这屏）和这屏第一次用 <c-名> 的那一整段（含里面嵌的）；
 * 这屏没用到就摆 fallback（默认一个空的 <c-名></c-名>）。<body> 自己的属性留着（有的样式挂在 body 的 class 上）
 */
export function compPage(html, name, fallback = '') {
  const tag = 'c-' + name
  const toks = tokenize(html)
  const { head, bodyTag } = headAndBody(html, toks)
  let piece = ''
  for (let i = 0; i < toks.length && !piece; i++) if (toks[i].type === 'tag' && toks[i].tag.name === tag) piece = elementAt(html, toks, i)
  return pageOf(head, bodyTag, piece || fallback || `<${tag}></${tag}>`)
}

/**
 * 组件墙（2.0），展开后：整屏已经展开好，找第一个 data-dsh-c="名" 的元素（嵌在别的组件里的也算，参数都是算好的），
 * 连同各组件的 <style data-dsh-comp-css> 一起摆出来。找不到给 ''
 */
export function compPageExpanded(html, name) {
  const toks = tokenize(html)
  let piece = ''
  for (let i = 0; i < toks.length && !piece; i++) {
    const t = toks[i]
    // data-dsh-cs：外层组件的根就是里层组件时，这个元素同时属于几个组件
    if (t.type === 'tag' && t.tag.attrs.some((a) => (a.name === 'data-dsh-c' && a.value === name) || (a.name === 'data-dsh-cs' && String(a.value || '').split(/\s+/).includes(name)))) piece = elementAt(html, toks, i)
  }
  if (!piece) return ''
  const { head, bodyTag } = headAndBody(html, toks)
  // 组件样式展开时已经放进 <head>（页面自己的样式前面，页面能覆盖它）：已经在的不再往后补，不然排到页面样式后面，页面的覆盖就失效了
  const css = toks.filter((t) => t.type === 'tag' && t.tag.name === 'style' && t.tag.attrs.some((a) => a.name === 'data-dsh-comp-css')).map((t) => elementAt(html, toks, toks.indexOf(t))).filter((x) => !head.includes(x)).join('')
  return pageOf(head.replace(/<\/head>\s*$/i, css + '</head>'), bodyTag, piece)
}

/** 组件墙的一张卡：先整屏展开，按算好参数的真实例摆，没有再摆一个默认的 */
export function compCard(src, read, page, name) {
  const out = compPageExpanded(expandPreview(src, read, page).html, name)
  if (out) return out
  const it = catalog(read, [name])[0]
  const args = it && !it.error ? it.params.filter((p) => p.required).map((p) => ` ${p.name}="${p.name}"`).join('') : ''
  return expandPreview(compPage(src, name, `<c-${name}${args}></c-${name}>`), read, page).html
}

/**
 * 别人做的设计（设计库市场来的、拖进来的 zip，且没被改过）预览时的硬规矩：
 * 只有带 nonce 的脚本（我们注入的 picker）能跑；不联网（样式、图片、字体只能是自己这个预览地址或 data:）；
 * 表单交不出去；不能嵌别的页面、不能改 <base>
 */
export function strictCsp(nonce) {
  return [
    "default-src 'none'",
    `script-src 'nonce-${nonce}'`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "media-src 'self' data: blob:",
    "connect-src 'self'",
    "frame-src 'none'",
    "child-src 'none'",
    "worker-src 'none'",
    "manifest-src 'none'",
    "object-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
  ].join('; ')
}

/** 硬规矩预览的其他响应头 */
export const STRICT_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-DNS-Prefetch-Control': 'off',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), clipboard-read=(), payment=(), usb=(), serial=(), hid=(), bluetooth=(), display-capture=()',
}
/**
 * 硬规矩预览前再拆掉 CSP 管不到的几样：<meta http-equiv>（自动跳走）、<link rel="preconnect / dns-prefetch / prerender …">（偷偷连外网）、
 * a[ping]。只改属性名（data-dsh-off-…），不改别的字。正常的设计库内容本来就没有这些（检查规则拒收），这里是兜底
 */
export function defang(html) {
  const edits = []
  for (const tk of tokenize(html)) {
    if (tk.type !== 'tag') continue
    const t = tk.tag
    for (const a of t.attrs) {
      const off = (t.name === 'meta' && a.name === 'http-equiv')
        || (t.name === 'link' && a.name === 'rel' && !/^\s*(stylesheet|icon|shortcut icon|apple-touch-icon)\s*$/i.test(a.value))
        || a.name === 'ping'
      if (off) edits.push(a.start)
    }
  }
  let out = html
  for (const at of edits.sort((a, b) => b - a)) out = out.slice(0, at) + 'data-dsh-off-' + out.slice(at)
  return out
}

// 别人做的 SVG 被当页面直接打开时：不准跑任何脚本
const STRICT_SVG_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src data:"

const hiddenSegment = (segment) => segment.startsWith('.')

/** 真实路径在根目录里面，且不能通过软链接读隐藏文件 */
function inRoot(root, real) {
  const realRoot = fs.realpathSync(root)
  return real === realRoot || (real.startsWith(realRoot + path.sep) &&
    !path.relative(realRoot, real).split(path.sep).some(hiddenSegment))
}

function previewPath(pathname) {
  let rel
  try { rel = decodeURIComponent(pathname) } catch { return null }
  if (rel.includes('\0')) return null
  if (path.sep === '\\') rel = rel.replace(/\\/g, '/') // Windows：反斜杠也是分隔符，先换成 / 再去掉 ..（不然 ..\ 绕得出去）
  const normalized = path.posix.normalize('/' + rel)
  return normalized.split('/').some(hiddenSegment) ? null : normalized
}

// 开发服务器代理：/node_modules/.vite/deps/…、/.well-known/…、/node_modules/.bin/… 是开发服务器自己的地址，隐藏目录不能一刀切。
// 只拦 ..（跳出）、\0，和明摆着是仓库 / 密钥的隐藏目录（.git、.env*、.ssh 这些）；其余（含解不开的编码）交给开发服务器自己处理
const PROXY_SECRET = /^\.(git|svn|hg|ssh|gnupg|aws|azure|docker|kube|env(\..*)?|envrc|npmrc|yarnrc(\.yml)?|netrc|pypirc|htpasswd|git-credentials)$/i

/** 转给开发服务器的原始请求地址能不能放行（看原始 req.url：转发的就是它，new URL 会把 .. 先吃掉） */
function proxyPathOk(rawUrl) {
  let p = String(rawUrl || '')
  const cut = p.search(/[?#]/)
  if (cut >= 0) p = p.slice(0, cut)
  for (const part of p.split(/[\\/]/)) {
    let seg
    try { seg = decodeURIComponent(part) } catch { seg = part } // 一段解不开不连累别的段（%2e%2e 照样认得出）
    if (seg.includes('\0')) return false
    if (seg.split(/[\\/]/).some((x) => x === '..' || PROXY_SECRET.test(x))) return false // %2F 解出来的 / 也算分隔
  }
  return true
}

/** URL 路径 → 根目录下的真实文件；隐藏文件或跳出根目录（含软链接）返回 null */
export function resolveInRoot(root, pathname) {
  const normalized = previewPath(pathname)
  if (!normalized) return null
  const abs = path.resolve(root, '.' + normalized)
  const base = path.resolve(root)
  if (abs !== base && !abs.startsWith(base + path.sep)) return null // 文件还不存在（正在写的草稿）也不许出根目录
  let real
  try { real = fs.realpathSync(abs) } catch { return { abs, real: null } }
  if (!inRoot(root, real)) return null
  return { abs, real }
}

/** 文件在设计目录里的相对路径（报错用；真实路径对不上就给文件名） */
function relOf(root, file) {
  try {
    const r = path.relative(fs.realpathSync(root), file).split(path.sep).join('/')
    return r && !r.startsWith('..') ? r : path.basename(file)
  } catch { return path.basename(file) }
}

/** 正在写的页面里第一个组件标签（#30） */
const COMP_TAG = /<c-[a-z]/i
/** 写到一半的页面里第一个真正的 <c-…>（注释、<script>、<style> 里提到的不算）；from 之前是已经放出去的（只用来认是不是在注释里）。没有给 null */
function compTagAt(buf, from = 0) {
  const re = /<c-[a-z]/gi
  re.lastIndex = from
  let m
  while ((m = re.exec(buf))) {
    const before = buf.slice(0, m.index)
    const inside = (s, open, close) => s.search(new RegExp(`${open}(?![\\s\\S]*${close})`, 'i')) >= 0
    if (inside(before, '<!--', '-->')) continue
    const bare = before.replace(/<!--[\s\S]*?-->/g, '') // 注释里提到的 <script> 不算
    if (inside(bare, '<script\\b', '</script') || inside(bare, '<style\\b', '</style')) continue
    return m
  }
  return null
}
/**
 * 对话里的原生画布连不上预览服务器，边写边看靠一次次来问：回从 from 起已经写到的那一截（和 serveDraft 流出去的一样，
 * 停在第一个组件前、最前面插草稿脚本）。next：下次从哪接着要；done：没有后续了
 * tag：插在最前面的脚本；map：换地址（见 bundle.js 的 absolutize）
 */
export function draftPart(d, { from = 0, en = false, tag = '', map = (s) => s } = {}) {
  const text = d.text
  const cm = compTagAt(text)
  let end = cm ? cm.index : text.length
  if (!cm && !d.done) {
    // 写到一半的标签先留着：换地址要看整个标签
    const lt = text.lastIndexOf('<')
    if (lt > text.lastIndexOf('>')) end = lt
    if (/[\ud800-\udbff]/.test(text[end - 1] || '')) end--
  }
  from = Math.max(0, Math.min(Math.floor(Number(from)) || 0, end))
  const done = !!cm || !!d.done
  let out = map(text.slice(from, end))
  if (!from) {
    const inj = draftInjector(tag)
    out = inj.push(out)
    if (!out.includes(tag)) {
      if (!done) return { id: d.id, text: '', next: 0, done, lump: !!d.lump }
      out += inj.flush()
    }
  }
  return { id: d.id, text: out + (cm ? compWait(en) : ''), next: end, done, lump: !!d.lump }
}

/** 草稿页里的小脚本，直接写进页面用（srcdoc 没有地址参数，语言在这里定） */
export function draftScript(en) {
  return fs.readFileSync(DRAFT_JS, 'utf8').replace("new URLSearchParams(location.search).get('lang') !== 'en'", String(!en))
}

/** 草稿停在组件前时挂的一句（固定在画面顶上，深浅色都看得清） */
// 草稿停在第一个组件前时挂的一句（ddp-draft-wait：draft-page.js 的鼠标、刷色不碰它；--ddp-k 跟画布缩放，缩小了字不变小）
const compWait = (en) => `<ddp-draft-wait data-dsh-comp-wait style="position:fixed;left:50%;top:12px;transform:translateX(-50%) scale(var(--ddp-k,1));transform-origin:50% 0;z-index:2147483647;padding:6px 12px;border-radius:999px;background:rgba(20,20,24,.82);color:#fff;font:13px/1.4 system-ui,sans-serif;white-space:nowrap;box-shadow:0 2px 8px rgba(0,0,0,.2)">${en ? 'This page uses components; it shows in full once written' : '这页用了组件，写完显示完整页面'}</ddp-draft-wait>`

function send(res, code, body, headers = {}) {
  res.writeHead(code, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', ...headers })
  res.end(body)
}

function sendCached(req, res, headers, body) {
  const tag = headers.ETag.replace(/^W\//, '')
  const match = String(req.headers['if-none-match'] || '').split(',').some((v) => {
    const token = v.trim().replace(/^W\//, '')
    return token === '*' || token === tag
  })
  res.writeHead(match ? 304 : 200, headers)
  if (match || req.method === 'HEAD') return res.end()
  if (typeof body === 'function') return body()
  res.end(body)
}

// code：missing（文件没了）/ down（开发服务器连不上）；页面里的设计台脚本报给右侧栏，那一屏换成出错卡（重试 / 让模型改）
function errorPage(title, detail, retry, code) {
  return injectPicker(`<!doctype html><html><head><meta charset="utf-8"><meta name="dsh-error" content="${code || 'missing'}">${retry ? '<meta http-equiv="refresh" content="2">' : ''}
<title>${title}</title><style>
html,body{height:100%;margin:0}body{display:flex;align-items:center;justify-content:center;font:14px/1.6 -apple-system,system-ui,sans-serif;color:#8a8f98;background:transparent}
div{text-align:center;max-width:360px;padding:24px}b{display:block;color:#c9ccd2;font-weight:500;margin-bottom:4px}
</style></head><body><div><b>${title}</b>${detail}</div></body></html>`)
}

/**
 * 桌面版 DSH 的界面在 dsh-app://app/（自己注册的标准协议），右侧栏就在这个源里；
 * 预览页面里的 picker 只和它（以及 opts.parents 给的 DSH 网页端地址）说话，别的网站嵌进来收不到、也指挥不动
 */
export const DESKTOP_ORIGIN = 'dsh-app://app'

/** DSH 网页端的源（浏览器里开 DSH 时右侧栏在这里；本机地址的 localhost / 127.0.0.1 / [::1] 写法都认） */
export function webOrigins(origin) {
  let u
  try { u = new URL(origin) } catch { return [] }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return []
  const out = [u.origin]
  if (/^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i.test(u.host)) {
    for (const h of ['127.0.0.1', 'localhost', '[::1]']) out.push(`${u.protocol}//${h}${u.port ? ':' + u.port : ''}`)
  }
  return [...new Set(out)]
}

/**
 * DSH 声明过的对外地址（dsh-client-connection 的 trustedHosts：反向代理 / 域名，写成 host 或 host:port）→ 网页端可能的源。
 * 前面是 http 还是 https 看不出来，两种都认；没写端口的匹配任意端口，记成 「源:*」（picker 按外层的真实源比对）
 */
export function trustedOrigins(hosts) {
  const out = []
  for (const h of Array.isArray(hosts) ? hosts : []) {
    if (typeof h !== 'string' || !h || /[/?#@\s]/.test(h)) continue
    const anyPort = !/(^|[^:]):\d+$|\]:\d+$/.test(h)
    for (const proto of ['http:', 'https:']) {
      let u
      try { u = new URL(`${proto}//${h}`) } catch { continue }
      out.push(u.origin)
      if (anyPort) out.push(`${proto}//${u.host}:*`)
    }
  }
  return [...new Set(out)]
}

/**
 * @param opts.log 出错时写日志
 * @param opts.onChange (key, file, files) 目录里有文件改了（file 目标；files：这一批的相对路径）
 * @param opts.onWatch  (key) 开始监听一个目录（之前没在听：那段时间改了什么不知道）
 * @param opts.onUnwatch (key) 不再监听（关了、监听出错）：之后改了什么不知道
 * @param opts.history  设计版本（lib/history.js）：/__dsh_design__/v/<版本>/<文件> 给出那一版的文件
 * @param opts.parents  () → 还有哪些 DSH 页面的源能嵌预览（DSH 网页端的地址）
 * @param opts.strict   { html(buf) → 这份 HTML 是别人做的、没改过吗, root(dir) → 这个目录是别人做的设计吗 }：是就加硬规矩
 */
/**
 * 草稿页往外吐的时候，在 doctype 后面插上草稿脚本（插在 doctype 前面会进怪异模式）。
 * 开头可能被切成好几块：攒到能判断为止。
 */
export function draftInjector(tag) {
  const LIMIT = 4096
  let buf = ''
  let done = false
  let mid = false // 开头的注释太长：已经先吐出去一截，buf 接着在注释里面
  let open = false // 看到 buf 末尾时还在一段没收尾的注释里
  return {
    push(text) {
      if (done) return text
      buf += text
      let out = ''
      let inCmt = mid
      let i = inCmt ? 0 : /^\uFEFF?\s*/.exec(buf)[0].length // buf[0, i) 看过了：空白、完整的注释
      const at = (k) => {
        done = true
        const s = out + buf.slice(0, k) + tag + buf.slice(k)
        buf = ''
        return s
      }
      // 还得等：攒太多了就先把看过的（注释里的也行，留两个字防 --> 被切开）吐出去，接着等 doctype
      const hold = () => {
        open = inCmt
        if (buf.length <= LIMIT) return out
        const k = inCmt ? Math.max(i, buf.length - 2) : i
        out += buf.slice(0, k)
        buf = buf.slice(k)
        mid = inCmt
        return out
      }
      // 开头的注释跳过去（<!-- license --> 后面才是 doctype）；doctype 后面插，没有 doctype 就插在注释后面
      for (;;) {
        if (inCmt) {
          const e = buf.indexOf('-->', i)
          if (e < 0) return hold()
          inCmt = false
          i = e + 3
          i += /^\s*/.exec(buf.slice(i))[0].length
          continue
        }
        const rest = buf.slice(i)
        if (!rest) return hold()
        if (rest.startsWith('<!--')) {
          inCmt = true
          i += 4
          continue
        }
        if (rest.length < 9 && ('<!doctype'.startsWith(rest.toLowerCase()) || '<!--'.startsWith(rest))) return hold() // 还没到全
        if (/^<!doctype/i.test(rest)) {
          const e = buf.indexOf('>', i)
          if (e >= 0) return at(e + 1)
          return rest.length > LIMIT ? at(i) : hold() // 这么长还没完：不像 doctype，不等了
        }
        return at(i)
      }
    },
    flush() {
      if (done) return ''
      done = true
      // 停在一段没写完的注释里：先把注释收上，脚本才会跑
      const out = open ? buf + '-->' + tag : mid ? buf + tag : tag + buf
      buf = ''
      return out
    },
  }
}

export function createHub({ log = () => {}, onChange = () => {}, onWatch = () => {}, onUnwatch = () => {}, history = null, parents = () => [], strict = null, drafts = null, skipAnnots = () => false, fontFile = () => null, fixedPool = false } = {}) {
  const strictHtml = (buf) => { try { return !!(strict && strict.html && strict.html(buf)) } catch (e) { log(e); return true } }
  const strictRoot = (dir) => { try { return !!(strict && strict.root && strict.root(dir)) } catch (e) { log(e); return true } }
  const strictVer = (dir) => { try { return !!(strict && strict.versions && strict.versions(dir)) } catch (e) { log(e); return true } }

  const htmlCache = new Map() // file → { sig, buf, editSig, expanded, defanged }（仅无 components/ 目录时复用，nonce 每次现生）
  function htmlStatSig(file) {
    try {
      const s = fs.statSync(file, { bigint: true })
      return s.isFile() ? `${s.ino}:${s.size}:${s.mtimeNs}:${s.ctimeNs}` : ''
    } catch { return '' }
  }
  function sendHtmlCached(res, req, entry, file, type, read, page) {
    const sig = htmlStatSig(file)
    if (!sig || fs.existsSync(path.join(entry.root, 'components'))) return false
    const hit = htmlCache.get(file)
    const mock = mockOf(entry.root)
    if (hit && hit.sig === sig) {
      htmlCache.delete(file)
      htmlCache.set(file, hit)
      const strict = strictHtml(hit.buf)
      if (strict) {
        if (hit.defanged === null) {
          if (hit.expanded === null) {
            let t = hit.buf.toString('utf8')
            try { t = expandPreview(t, read, page).html } catch (e) { log(e) }
            hit.expanded = t
          }
          hit.defanged = defang(hit.expanded)
        }
        const nonce = crypto.randomBytes(16).toString('base64')
        send(res, 200, req.method === 'HEAD' ? '' : previewHtml(req, hit.defanged, { nonce, mock, sig: hit.editSig }), { 'Content-Type': type, 'Content-Security-Policy': strictCsp(nonce), ...STRICT_HEADERS })
        return true
      }
      if (hit.expanded === null) {
        let t = hit.buf.toString('utf8')
        try { t = expandPreview(t, read, page).html } catch (e) { log(e) }
        hit.expanded = t
      }
      send(res, 200, req.method === 'HEAD' ? '' : previewHtml(req, hit.expanded, { mock, sig: hit.editSig }), { 'Content-Type': type })
      return true
    }
    return false
  }
  function cacheHtml(entry, file, buf, editSig, expanded, defanged) {
    if (buf.length > 512 * 1024 || fs.existsSync(path.join(entry.root, 'components'))) return
    const sig = htmlStatSig(file)
    if (!sig) return
    htmlCache.delete(file)
    htmlCache.set(file, { sig, buf, editSig, expanded, defanged })
    while (htmlCache.size > 48) htmlCache.delete(htmlCache.keys().next().value)
  }

  /**
   * 发一份 HTML：别人做的加硬规矩（CSP + nonce），我们的脚本照常注入；mock：这个设计的模拟数据（没有给 null）。
   * read：从哪读组件（#30，设计目录或某一版的快照）；给了就先把 <c-…> 展开。别人做的按原始字节认（展开前），展开后再去脚本
   */
  function sendHtml(res, req, buf, type, force = false, mock = null, read = null, page = '', cacheCtx = null) {
    const strict = force || strictHtml(buf)
    const sig = read ? sigOf(buf) : ''
    let text = buf.toString('utf8')
    if (read && req.method !== 'HEAD') {
      try { text = expandPreview(text, read, page).html } catch (e) { log(e) }
    }
    if (strict) {
      const clean = req.method === 'HEAD' ? '' : defang(text)
      if (cacheCtx && req.method !== 'HEAD') cacheHtml(cacheCtx.entry, cacheCtx.file, buf, sig, text, clean)
      const nonce = crypto.randomBytes(16).toString('base64')
      return send(res, 200, req.method === 'HEAD' ? '' : previewHtml(req, clean, { nonce, mock, sig }), { 'Content-Type': type, 'Content-Security-Policy': strictCsp(nonce), ...STRICT_HEADERS })
    }
    if (cacheCtx && req.method !== 'HEAD') cacheHtml(cacheCtx.entry, cacheCtx.file, buf, sig, text, null)
    send(res, 200, req.method === 'HEAD' ? '' : previewHtml(req, text, { mock, sig }), { 'Content-Type': type })
  }
  const servers = new Map() // key → entry
  // A displaced session can revive its preview on the next state poll. Keep
  // only prefix names, never credentials, for at most one pool of such sessions.
  const displaced = new Map()
  let usage = 0

  function touch(entry) {
    entry.used = fixedPool ? ++usage : Date.now()
  }

  function isViewed(entry, at = Date.now()) {
    return entry.clients.size > 0 || (entry.viewedUntil || 0) > at
  }

  function markViewed(origin, ttlMs = 15_000) {
    if (!origin) return false
    const until = Date.now() + ttlMs
    for (const e of servers.values()) {
      if (e.origin !== origin) continue
      e.viewedUntil = Math.max(e.viewedUntil || 0, until)
      touch(e)
      return true
    }
    return false
  }

  /** 满了先关一个：优先没人看的里面最久没用的；独立版 8 个全在看时只允许换掉当前会话自己的旧槽，否则报满不互踢 */
  function evict(requestScope = '') {
    if (servers.size < MAX_SERVERS) return
    const at = Date.now()
    const all = [...servers.values()].sort((a, b) => a.used - b.used)
    let victim = all.find(e => !isViewed(e, at) && (fixedPool || !e.slot.sockets.size))
    if (!victim && fixedPool && requestScope) victim = all.find(e => e.sessionScope === requestScope)
    if (!victim) {
      if (fixedPool) throw Object.assign(new Error('预览已满（最多同时打开 8 个画布），请先关闭不用的画布标签页'), { code: 'preview-full', status: 429 })
      victim = all[0]
    }
    if (fixedPool && victim.kind === 'proxy') {
      displaced.set(victim.sessionScope, victim.cookiePrefix)
      if (displaced.size > MAX_SERVERS) displaced.delete(displaced.keys().next().value)
    }
    close(victim.key)
  }

  function parentOrigins() {
    let more = []
    try { more = parents() || [] } catch (e) { log(e) }
    return [...new Set([DESKTOP_ORIGIN, ...more.filter((o) => typeof o === 'string' && o)])]
  }

  function draftJs(res) {
    fs.readFile(DRAFT_JS, 'utf8', (err, src) => {
      if (err) return send(res, 500, 'draft script missing')
      send(res, 200, src, { 'Content-Type': MIME['.js'] })
    })
  }

  /** 正在写的那一页（地址带 ?__ddp_draft=）：先吐出已经写到的，之后来一截吐一截，写完收尾（浏览器边收边画） */
  function serveDraft(req, res, entry, pathname) {
    if (entry.kind !== 'file' || !drafts || strictRoot(entry.root)) return send(res, 404, 'not found')
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'method not allowed')
    const hit = resolveInRoot(entry.root, pathname)
    if (!hit) return send(res, 403, 'forbidden')
    let want = ''
    let en = false
    try { const sp = new URL(req.url, 'http://x').searchParams; want = sp.get('__ddp_draft') || ''; en = sp.get('lang') === 'en' } catch { /* route 里已经验过 */ }
    if (entry.target?.scope === 'file' && path.basename(hit.abs) !== path.basename(entry.target.file)) return send(res, 404, 'not in design')
    const got = drafts.get(hit.abs)
    // 地址里的编号对得上才给：同一个文件又开始重写（别的会话、或下一次写）时，旧框子拿到的是真文件，不串到新的那份
    const d = got && String(got.id) === want ? got : null
    if (!d) return serveFile(req, res, entry, pathname) // 已经写完收走了：给真文件
    res.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
    if (req.method === 'HEAD') return res.end()
    const inj = draftInjector(`<script src="${INTERNAL}draft.js"></script>`)
    let off = () => {}
    let ended = false
    // 一大段一下子到：排着队一截截放，看着还是一段段长出来的；<head> 里的样式看不见，一口气给。
    // step 是 0 = 没在排队，来多少吐多少
    const q = { buf: '', body: false, src: false, timer: null, step: 0, big: false, comp: false, seen: '' } // seen：已经放出去的（认注释、脚本用）
    const spread = (len) => Math.max(DRAFT_STEP, Math.ceil(len / DRAFT_SPREAD))
    const stop = () => {
      ended = true
      clearTimeout(q.timer)
      off()
    }
    const pump = () => {
      q.timer = null
      if (ended) return
      if (q.big) {
        q.big = false
        if (q.src) q.step = Math.max(q.step, spread(q.buf.length)) // 一大块到了紧跟着就写完了：整页憋到最后给的，慢放
      }
      let n = q.buf.length
      if (!q.body) {
        const m = /<body\b[^>]*>/i.exec(q.buf) || /<\/head\s*>/i.exec(q.buf)
        if (m) {
          q.body = true
          n = m.index + m[0].length
          if (q.step) q.step = spread(q.buf.length - n) // 剩下的正文按原来的时长放
        } else if (q.src) q.body = true // 写完了也没找到 <body>：整页都按拍子放
      }
      if (q.body && q.step && n === q.buf.length) n = Math.min(n, q.step)
      if (n < q.buf.length && /[\ud800-\udbff]/.test(q.buf[n - 1] || '')) n++ // 别把表情切成两半
      // 用了组件（#30）：边写边看看不了（<c-…> 要整页写完才展开），放到第一个组件前停下，挂一句「写完显示完整页面」，
      // 写完右侧栏换成真文件（展开好的）。末尾半截的「<c」「<c-」先留着，下一块到了再认
      const cm = compTagAt(q.seen + q.buf, q.seen.length)
      const ci = cm ? cm.index - q.seen.length : -1
      let held = false
      if (cm && ci < n) { n = ci; q.comp = true }
      else if (!q.src) { const tail = /<(?:c-?)?$/i.exec(q.buf.slice(0, n)); if (tail) { n = tail.index; held = !n } }
      const s = inj.push(q.buf.slice(0, n))
      if (!q.comp) q.seen += q.buf.slice(0, n)
      q.buf = q.comp ? '' : q.buf.slice(n)
      try { if (s) res.write(s) } catch (e) { log(e) }
      if (q.comp) {
        stop()
        try { res.end(inj.flush() + compWait(en)) } catch (e) { log(e) }
        return
      }
      if (q.buf && !held) q.timer = setTimeout(pump, DRAFT_TICK)
      else if (held) { /* 只剩半截「<c」：等下一块到了 out() 再叫 */ }
      else if (!q.src) q.step = 0 // 放完了：之后又是一点点流的，来多少吐多少
      else {
        stop()
        try { res.end(inj.flush()) } catch (e) { log(e) }
      }
    }
    // how：'lump' 慢放；'now' 一口气给；不填 = 流过来的一块，一大块的话等这一下过完看是不是紧跟着就写完了
    const out = (text, how) => {
      if (ended) return
      if (text) {
        q.buf += text
        if (how === 'lump') q.step = Math.max(q.step, spread(q.buf.length))
        else if (!how && text.length >= DRAFT_LUMP) q.big = true
      }
      if (q.big) {
        if (!q.timer) q.timer = setTimeout(pump, 0)
        return
      }
      if (!q.timer) pump()
    }
    const finish = () => {
      q.src = true
      out('')
    }
    off = drafts.sub(hit.abs, (ev) => {
      if (ev.text) out(ev.text)
      if (ev.done) finish()
    })
    res.on('close', stop)
    res.on('error', stop)
    // 来看时已经写到的：整段一下子到、已经写完的补放一遍；别的（还在写，或一路流着写完、右侧栏换了个框重新打开的）一口气给
    if (d.done) q.src = true // 先记下已经写完（找不到 <body> 的页面靠它整页按拍子放）
    out(d.text, d.done && d.lump ? 'lump' : 'now')
    if (d.done) finish()
  }

  // 开发服务器的页面是「哪一期」的：换了项目就换一期，旧的那一期交来的登录状态不要。
  // 每次开出来的预览都从没用过的号数起；不比时间——远程看的那台电脑，钟可能不一样
  let eras = Date.now()
  const eraOf = (entry) => (entry.era ||= ++eras)
  let pickerSource
  function picker(req, res, entry) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'method not allowed')
    try {
      const st = fs.statSync(PICKER_FILE)
      const sig = `${st.mtimeMs}:${st.size}`
      if (pickerSource?.sig !== sig) pickerSource = { sig, src: fs.readFileSync(PICKER_FILE), variants: new Map() }
    } catch { return send(res, 500, 'picker missing') }
    const cfg = JSON.stringify({ live: entry.kind === 'file', ...(entry.kind === 'proxy' ? { dev: true, era: eraOf(entry) } : null), parents: parentOrigins() })
    const { src, variants } = pickerSource
    let variant = variants.get(cfg)
    if (!variant) {
      // 外框槽位在哪（和 compare_design 同一份量法）
      const prefix = Buffer.from(`window.__DSH_DESIGN__=${cfg};\nwindow.__DSH_READ_FOLDER__=${readDropFolder};\nwindow.__DSH_DESIGN_SLOT__=()=>${SLOT_BOX};\nwindow.__DSH_DESIGN_MAIN__=()=>${FRAME_MAIN};\n`)
      const body = Buffer.concat([prefix, src])
      variant = { body, etag: `"${crypto.createHash('sha256').update(body).digest('hex').slice(0, 24)}"` }
      if (variants.size >= 8) variants.delete(variants.keys().next().value)
      variants.set(cfg, variant)
    }
    // 每次重验证，可信父源配置一改就换脚本。
    sendCached(req, res, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'private, no-cache', ETag: variant.etag }, variant.body)
  }

  /** 「数据」面板背后的小页：只有运行时 + 转告右侧栏的那段（设计目录里没有 mock.json 就没有） */
  function mockPage(req, res, entry) {
    const m = entry.kind === 'file' ? mockOf(entry.root) : null
    if (!m) return send(res, 404, 'no mock data')
    const nonce = crypto.randomBytes(16).toString('base64')
    const parents = JSON.stringify(parentOrigins()).replace(/</g, '\\u003c')
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>mock</title>${mockScript(m)}</head><body><script>(${mockBridge})(${parents})</script></body></html>`
    send(res, 200, req.method === 'HEAD' ? '' : html.replaceAll('<script>', `<script nonce="${nonce}">`), { 'Content-Type': MIME['.html'], 'Content-Security-Policy': strictCsp(nonce), ...STRICT_HEADERS })
  }

  // ── 本地文件 ──────────────────────────────────────────────────────────────

  function serveFile(req, res, entry, pathname) {
    const hit = resolveInRoot(entry.root, pathname)
    if (!hit) return send(res, 403, 'forbidden')
    if (entry.target?.scope === 'file') {
      const requested = path.relative(entry.root, hit.abs).split(path.sep).join('/')
      const page = path.basename(entry.target.file)
      if ((!requested || /\.html?$/i.test(requested)) && requested !== page && !requested.startsWith('components/')) return send(res, 404, 'not in design')
    }
    let file = hit.real
    let st
    if (file) {
      try { st = fs.statSync(file) } catch { st = null }
      if (st && st.isDirectory()) {
        // 目录补 index.html：它自己也可能是指到根外的软链接，取真实路径再查一遍
        try { file = fs.realpathSync(path.join(file, 'index.html')) } catch { file = null }
        if (file && !inRoot(entry.root, file)) return send(res, 403, 'forbidden')
        st = null
      }
    }
    if (file && entry.target?.scope === 'file' && /\.html?$/i.test(file)) {
      const rel = path.relative(fs.realpathSync(entry.root), file).split(path.sep).join('/')
      if (rel !== path.basename(entry.target.file) && !rel.startsWith('components/')) return send(res, 404, 'not in design')
    }
    // 字体库的字体（#31）：dsh-fonts/<库 id>.woff2 不在了（复制设计时漏了、手动删了），从字体库缓存给，和导出、历史预览一样
    if (!file) {
      const fm = /(?:^|\/)(dsh-fonts\/[a-z0-9-]+\.woff2)$/.exec(String(pathname))
      const id = fm && libFontIdOf(fm[1])
      if (id) { try { file = fontFile(id) } catch (e) { log(e) } }
      if (file) {
        return serveAsset(req, res, file, 'font/woff2', { 'X-Content-Type-Options': 'nosniff' })
      }
    }
    if (!file) {
      const html = errorPage('找不到这个文件', String(pathname).replace(/[<>&]/g, ''), false, 'missing')
      return send(res, 404, html, { 'Content-Type': 'text/html; charset=utf-8' })
    }
    const ext = path.extname(file).toLowerCase()
    const type = MIME[ext] || 'application/octet-stream'
    if (ext === '.html' || ext === '.htm') {
      // 组件墙（2.0）：/<屏>.html?__ddp_comp=<名>：只摆这一屏第一次用这个组件的那段，样式照这屏的 <head>（相对地址照常对得上）
      const cq = /[?&]__ddp_comp=([a-z][a-z0-9-]{0,40})(?:&|$)/.exec(req.url)
      const read = dirReader(entry.root)
      if (cq && !read(`components/${cq[1]}.html`)) return send(res, 404, 'no such component')
      const page = relOf(entry.root, file)
      if (!cq && sendHtmlCached(res, req, entry, file, type, read, page)) return
      fs.readFile(file, (err, buf) => {
        if (err) return send(res, 500, '读不了这个文件')
        if (cq) {
          // 别人做的按原始字节认（裁剪、展开之前），照样上硬规矩；先整屏展开，按算好参数的真实例摆，没有再摆一个默认的
          const force = strictHtml(buf)
          let out = ''
          try {
            const src = buf.toString('utf8')
            out = req.method === 'HEAD' ? src : compCard(src, read, page, cq[1])
          } catch (e) { log(e); return send(res, 500, 'component preview failed') }
          return sendHtml(res, req, Buffer.from(out), type, force, mockOf(entry.root), null, page)
        }
        sendHtml(res, req, buf, type, false, mockOf(entry.root), read, page, { entry, file })
      })
      return
    }
    // 别的源不能把这里的文件当子资源拿走
    const extra = strictRoot(entry.root) ? { 'X-Content-Type-Options': 'nosniff', ...(ext === '.svg' ? { 'Content-Security-Policy': STRICT_SVG_CSP } : {}) } : {}
    serveAsset(req, res, file, type, extra, st)
  }

  function serveAsset(req, res, file, type, extra, st) {
    try { st ||= fs.statSync(file) } catch { return send(res, 404, 'not found') }
    if (!st.isFile()) return send(res, 404, 'not found')
    const etag = `W/"${st.mtimeMs}-${st.size}-${st.ctimeMs}-${st.ino}"`
    sendCached(req, res, { 'Content-Type': type, 'Cache-Control': 'private, no-cache', ETag: etag, 'Cross-Origin-Resource-Policy': 'same-origin', ...extra }, () => {
      const stream = fs.createReadStream(file)
      const cleanup = () => { if (!stream.destroyed) stream.destroy() }
      res.once('close', cleanup)
      res.on('error', cleanup)
      stream.on('error', () => res.destroy())
      stream.pipe(res)
    })
  }

  /**
   * 字体库的字体（#31）：/__dsh_design__/font/<id>.woff2，面板里试字体、还没存进设计时页面从这里拿。
   * 只给目录里列着、已经下载好的（fontFile 管）；同源用，别的源拿不走
   */
  function libFont(req, res, pathname) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'method not allowed')
    const m = /^\/__dsh_design__\/font\/([a-z0-9]+(?:-[a-z0-9]+)*)\.woff2$/.exec(pathname)
    let file = null
    try { file = m ? fontFile(m[1]) : null } catch (e) { log(e) }
    if (!file) return send(res, 404, 'no such font')
    fs.readFile(file, (err, buf) => {
      if (err) return send(res, 404, 'no such font')
      res.writeHead(200, { 'Content-Type': 'font/woff2', 'Cache-Control': 'max-age=3600', 'Cross-Origin-Resource-Policy': 'same-origin', 'X-Content-Type-Options': 'nosniff' })
      res.end(req.method === 'HEAD' ? undefined : buf)
    })
  }

  /** 旧版本那时候的 mock.json（那一版没有就没有） */
  function versionMock(root, v) {
    try {
      const f = history && history.fileOf(root, v, MOCK_FILE)
      if (!f) return null
      const st = fs.statSync(f)
      // 旧版本的屏单独一份（scope v）：开旧版本不会把现在点出来的数据当成「旧指纹」清掉
      return st.size > MOCK_MAX ? null : { ...parseMock(fs.readFileSync(f, 'utf8')), scope: 'v' }
    } catch { return null }
  }

  /** 旧版本里的文件（只读；HTML 照样注入 picker，好在画布里显示和对比） */
  function serveVersion(req, res, entry, pathname) {
    if (!previewPath(pathname)) return send(res, 403, 'forbidden')
    const m = /^\/__dsh_design__\/v\/(\d+)\/(.*)$/.exec(pathname)
    let rel = ''
    try { rel = m ? decodeURIComponent(m[2]) : '' } catch { rel = '' }
    let file = m && history && !rel.split('/').includes('..') ? history.fileOf(entry.target || entry.root, Number(m[1]), rel) : null
    // 字体库的字体不进版本记录（#31）：旧版本要的从字体库缓存拿（目录里列着、下载好了的才给）
    if (!file && m && libFontIdOf(rel)) { try { file = fontFile(libFontIdOf(rel)) } catch (e) { log(e) } }
    if (!file) return send(res, 404, 'no such version file')
    const ext = path.extname(rel || 'index.html').toLowerCase()
    const type = MIME[ext] || 'application/octet-stream'
    fs.readFile(file, (err, buf) => {
      if (err) return send(res, 404, 'no such version file')
      // 装好的别人的设计系统：旧版本里的页面一律加规矩
      if (ext === '.html' || ext === '.htm') return sendHtml(res, req, buf, type, strictVer(entry.root), versionMock(entry.target || entry.root, Number(m[1])), versionReader(history, entry.target || entry.root, Number(m[1])), rel || 'index.html')
      const extra = strictRoot(entry.root) ? { 'X-Content-Type-Options': 'nosniff', ...(ext === '.svg' ? { 'Content-Security-Policy': STRICT_SVG_CSP } : {}) } : {}
      res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store', 'Cross-Origin-Resource-Policy': 'same-origin', ...extra })
      res.end(req.method === 'HEAD' ? undefined : buf)
    })
  }

  /** SSE：目录里有改动就推一条 change，页面收到后整页刷新 */
  function events(res, entry) {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    })
    const beat = setInterval(() => {
      if (writeEvent(entry, res, ': ping\n\n')) touch(entry) // 页面还开着：算在用（满了不先关它）
    }, 20000)
    const cleanup = () => {
      clearInterval(beat)
      entry.clients.delete(res)
    }
    entry.clients.set(res, cleanup)
    res.once('close', cleanup)
    res.on('error', () => { cleanup(); res.destroy() })
    writeEvent(entry, res, ': hi\n\n')
  }

  function writeEvent(entry, res, event) {
    if (!(res.writableEnded || res.destroyed)) {
      try { res.write(event); return true } catch { res.destroy() }
    }
    entry.clients.get(res)?.()
    return false
  }

  /** 目录里有改动：攒一小会儿一起报（file 是最后一个，files 是这一批全部；页面靠 files 判断跟自己有没有关系） */
  function watch(entry) {
    let timer = null
    let last = ''
    const batch = new Set()
    // 同一个目录可能有好几份设计各开一个服务器（key 不同、watchKey 相同）：最后一个不听了才报「不再监听」
    const lost = () => {
      for (const other of servers.values()) if (other !== entry && other.watchKey === entry.watchKey && other.watcher) return
      try { onUnwatch(entry.watchKey) } catch (e) { log(e) }
    }
    try {
      const w = fs.watch(entry.root, { recursive: true }, (_type, name) => {
        if (entry.watcher !== w) return
        const rel = String(name || '')
        if (rel === 'page-settings.json' || IGNORED.test(rel) || /(^|[\\/])\./.test(rel) || EXPORTS.test(rel) || HANDOFF.test(rel) || (skipAnnots() && (ANNOTATIONS.test(rel) || FIX_NOTES.test(rel)))) return
        last = rel
        batch.add(rel.split(path.sep).join('/'))
        clearTimeout(timer)
        timer = setTimeout(() => {
          // 一批改了太多文件就不列了（空的 = 不知道改了啥，页面整屏刷新），列一半会漏掉这一屏用到的
          const files = batch.size > 50 ? [] : [...batch]
          batch.clear()
          const event = `event: change\ndata: ${JSON.stringify({ file: last, files })}\n\n`
          for (const c of entry.clients.keys()) writeEvent(entry, c, event)
          try { onChange(entry.watchKey, path.join(entry.root, last), files) } catch (e) { log(e) }
        }, DEBOUNCE_MS)
      })
      entry.watcher = w
      const stop = () => {
        clearTimeout(timer)
        batch.clear()
        if (entry.watcher !== w) return
        entry.watcher = null
        entry.stopWatching = null
        try { w.close() } catch { /* 已经关了 */ }
        lost()
      }
      entry.stopWatching = stop
      // 监听出错（句柄用光、目录被删…）：关掉、清空，下次 open 再补上
      w.on('error', (e) => {
        log(e)
        stop()
      })
      try { onWatch(entry.watchKey) } catch (e) { log(e) }
    } catch (e) {
      log(e)
      entry.watcher = null
      lost()
    }
  }

  // ── 开发服务器 ────────────────────────────────────────────────────────────

  /**
   * 开发服务器听在哪个本机地址上：新版 Vite 等在 Mac 上 localhost 解析成 ::1，只听 IPv6；
   * 先试 127.0.0.1 再试 ::1，连得上的记下来（连不上了再重新找）
   */
  function upHost(entry) {
    if (entry.upHost) return Promise.resolve(entry.upHost)
    return new Promise((resolve) => {
      let i = 0
      const next = () => {
        if (i >= UP_HOSTS.length) return resolve(UP_HOSTS[0])
        const host = UP_HOSTS[i++]
        const s = net.connect({ port: entry.port, host })
        s.setTimeout(1500)
        s.once('connect', () => { s.destroy(); entry.upHost = host; resolve(host) })
        s.once('error', () => { s.destroy(); next() })
        s.once('timeout', () => { s.destroy(); next() })
      }
      next()
    })
  }

  // Cookies, unlike Storage, are shared across ports. A scoped proxy uses a
  // private prefix on the browser side and restores the app's names upstream.
  function scopedCookies(value, prefix) {
    return String(value || '').split(';').map(item => item.trim()).filter(item => item.startsWith(prefix))
      .map(item => item.slice(prefix.length)).join('; ')
  }

  function installCookies(prefix, filter, generation, tokenParam) {
    // Web Storage belongs to the origin, so a recycled port can still have
    // another project's values. Headless pages start in a fresh seeded context.
    if (!window.__dshHeadless) {
      for (const key of ['localStorage', 'sessionStorage']) {
        try {
          const store = window[key]
          const previous = store.getItem('__dsh_preview')
          if (previous === prefix) continue
          if (previous) store.clear()
          store.setItem('__dsh_preview', prefix)
        } catch { /* Storage unavailable in this browser. */ }
      }
    }
    if (generation && tokenParam && typeof window.WebSocket === 'function') {
      const NativeWS = window.WebSocket
      function ScopedWebSocket(url, protocols) {
        let next = url
        try {
          const parsed = new URL(String(url), location.href)
          if ((parsed.protocol === 'ws:' || parsed.protocol === 'wss:') && parsed.host === location.host) {
            parsed.searchParams.set(tokenParam, generation)
            next = parsed.href
          }
        } catch { /* let native WebSocket handle invalid URLs */ }
        return arguments.length > 1 ? new NativeWS(next, protocols) : new NativeWS(next)
      }
      ScopedWebSocket.prototype = NativeWS.prototype
      for (const k of ['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED']) ScopedWebSocket[k] = NativeWS[k]
      window.WebSocket = ScopedWebSocket
    }
    const native = Object.getOwnPropertyDescriptor(Document.prototype, 'cookie')
    if (!native?.get || !native.set) return
    Object.defineProperty(document, 'cookie', {
      configurable: true,
      get() { return filter(native.get.call(this), prefix) },
      set(value) { native.set.call(this, prefix + String(value).trimStart()) },
    })
  }

  // Local files share loopback cookies too. Install the same filter before
  // any project scripts run, including for cached or nonce-protected HTML.
  function previewHtml(req, html, opts = {}) {
    const page = injectPicker(html, { url: req.url, ...opts })
    const prefix = req.previewCookiePrefix
    const generation = req.previewGeneration || ''
    if (!prefix && !generation) return page
    const nonce = opts.nonce ? ` nonce="${opts.nonce}"` : ''
    return headInsert(page, `<script${nonce}>(${installCookies})(${JSON.stringify(prefix || '')}, ${scopedCookies}, ${JSON.stringify(generation)}, ${JSON.stringify(PREVIEW_TOKEN)})</script>`)
  }

  /** 发往开发服务器的头：Host / Origin / Referer 换回它自己的，免得被它的「只认本机名」挡掉 */
  function upstreamHeaders(headers, entry) {
    const out = { ...headers, host: `localhost:${entry.port}` }
    if (entry.cookiePrefix) {
      out.cookie = scopedCookies(out.cookie, entry.cookiePrefix)
      if (!out.cookie) delete out.cookie
      if (out.referer?.includes(PREVIEW_TOKEN)) delete out.referer
    }
    const mine = entry.origin
    const theirs = `http://localhost:${entry.port}`
    if (out.origin === mine) out.origin = theirs
    if (typeof out.referer === 'string' && out.referer.startsWith(mine)) out.referer = theirs + out.referer.slice(mine.length)
    return out
  }

  function proxy(req, res, entry) {
    const headers = upstreamHeaders(req.headers, entry)
    const wantsHtml = /text\/html/.test(String(req.headers.accept || ''))
    if (wantsHtml) headers['accept-encoding'] = 'identity' // 要往 HTML 里插脚本，别压缩
    upHost(entry).then((host) => forward(req, res, entry, headers, host)).catch((e) => fail(res, e))
  }

  function forward(req, res, entry, headers, host) {
    if (res.destroyed || entry.slot.binding !== entry) return // 浏览器已经走了
    let gone = false
    const prefix = entry.cookiePrefix
    const up = http.request({ host, port: entry.port, method: req.method, path: req.url, headers }, (upRes) => {
      const abort = () => res.destroy()
      upRes.on('error', abort)
      upRes.on('aborted', abort)
      const h = { ...upRes.headers }
      if (prefix && h['set-cookie']) {
        const cookies = h['set-cookie'].map(value => prefix + value.replace(/;\s*domain=[^;]*/ig, ''))
        // Keep all Set-Cookie values on the response so writeHead's upstream
        // headers cannot replace the slot binding or late cleanup headers.
        res.setHeader('Set-Cookie', cookies.concat(res.getHeader('set-cookie') || []))
        delete h['set-cookie']
      }
      if (entry.generation) {
        h['cache-control'] = 'no-store'
        delete h['clear-site-data']
        delete h['referrer-policy']
      }
      delete h['x-frame-options']
      if (typeof h.location === 'string') h.location = h.location.replace(/^https?:\/\/(localhost|127\.0\.0\.1):\d+/i, entry.origin)
      const isHtml = /text\/html/i.test(String(h['content-type'] || '')) && !h['content-encoding']
      if (!isHtml || req.method === 'HEAD') {
        if (fixedPool && /^text\/event-stream\b/i.test(h['content-type'] || '') && req.method !== 'HEAD') {
          const cleanup = () => entry.clients.delete(res)
          entry.clients.set(res, cleanup)
          res.once('close', cleanup)
        }
        res.writeHead(upRes.statusCode || 502, h)
        upRes.pipe(res)
        return
      }
      const chunks = []
      let size = 0
      const onData = (c) => {
        size += c.length
        chunks.push(c)
        if (size <= MAX_HTML) return
        // 太大的 HTML：不注入了，攒下的连同后面的原样流下去（不截断）
        upRes.off('data', onData)
        upRes.off('end', onEnd)
        delete h['content-security-policy']
        res.writeHead(upRes.statusCode || 200, h)
        for (const x of chunks) res.write(x)
        upRes.pipe(res)
      }
      const onEnd = () => {
        delete h['content-length']
        delete h['content-security-policy'] // 会挡住注入的脚本和被嵌入
        delete h['transfer-encoding']
        res.writeHead(upRes.statusCode || 200, h)
        // 写在 <meta> 里的 CSP 和响应头里的一样，会挡住注入的脚本，只在预览里去掉
        const html = Buffer.concat(chunks).toString('utf8').replace(/<meta\b[^>]*\bhttp-equiv\s*=\s*["']?content-security-policy\b[^>]*>/gi, '')
        res.end(previewHtml(req, html))
      }
      upRes.on('data', onData)
      upRes.on('end', onEnd)
    })
    // 下游（浏览器 / 手机入口）断了：上游也断，不然开发服务器的长连接（SSE 热更新）一直挂着
    res.on('close', () => {
      if (res.writableFinished) return
      gone = true
      up.destroy()
    })
    up.on('error', (e) => {
      if (gone) return
      entry.upHost = ''
      if (e && e.code === 'ECONNREFUSED') entry.login = null // 停掉了：再起来的可能是同一个端口上的另一个项目；还是它的话页面会再交一次
      if (res.headersSent) return res.destroy()
      const html = errorPage(`连不上 localhost:${entry.port}`, '开发服务器可能还没启动，起来后这里会自动刷新。', true, 'down')
      send(res, 502, html, { 'Content-Type': 'text/html; charset=utf-8' })
    })
    req.pipe(up)
  }

  /**
   * 右侧栏里的页面把登录状态交过来（见 dev-login.js）：Cookie 从请求头拿，存储在请求体里。
   * 只收这个预览自己的页面发的（同源的 POST + JSON，别的网站发不出来）；只记在内存里，没有读的接口。
   * 自己接住、不往开发服务器转
   */
  function takeLogin(req, res, entry) {
    if (entry.kind !== 'proxy') return send(res, 404, 'not found')
    if (req.method !== 'POST') return send(res, 405, 'method not allowed')
    const site = req.headers['sec-fetch-site']
    if (req.headers.origin !== entry.origin || `http://${req.headers.host}` !== entry.origin || (site && site !== 'same-origin') || !/^application\/json\b/i.test(String(req.headers['content-type'] || ''))) return send(res, 403, 'forbidden')
    const prefix = entry.cookiePrefix
    const cookies = prefix ? scopedCookies(req.headers.cookie, prefix) : req.headers.cookie
    if (entry.sessionScope) {
      const dest = req.headers['sec-fetch-dest']
      const mode = req.headers['sec-fetch-mode']
      const sameOriginFetch = dest === 'empty' || (dest === undefined && ['cors', 'same-origin'].includes(mode))
      // The HttpOnly binding also lets a storage-only app log in or log out.
      // Never import an unprefixed loopback cookie, even for an empty session.
      if (site !== 'same-origin' || !sameOriginFetch || (!cookies && !hasBinding(req, entry))) return send(res, 403, 'forbidden')
    }
    const chunks = []
    let size = 0
    req.on('data', (c) => {
      size += c.length
      if (size <= LOGIN_MAX) chunks.push(c)
      else chunks.length = 0
    })
    req.on('error', () => res.destroy())
    req.on('end', () => {
      if (size > LOGIN_MAX) return send(res, 413, 'too large')
      let body
      try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch { return send(res, 400, 'bad json') }
      // 换了项目：旧项目那一页还开着，它再交来的不要；回 409，那一页自己会请右侧栏重新载
      if (entry.slot.binding !== entry || prefix !== entry.cookiePrefix ||
          Number(body && body.era) !== eraOf(entry)) return send(res, 409, 'old page')
      entry.login = loginState(cookies, body)
      if (prefix && entry.login) entry.login.cookiePrefix = prefix
      send(res, 204, '')
    })
  }

  /** 这个地址（预览地址，或开发服务器自己的本机地址）现在的登录状态；没登录过、不是开发服务器给 null */
  function loginFor(url, sessionScope = '') {
    let u
    try { u = new URL(/^\d+$/.test(url) ? 'http://localhost:' + url : url) } catch { return null }
    if (u.protocol !== 'http:') return null
    const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(u.hostname)
    const generation = u.searchParams.get(PREVIEW_TOKEN)
    for (const e of servers.values()) {
      if (e.kind === 'proxy' && e.sessionScope === sessionScope && e.login && (!e.generation || !generation || generation === e.generation) &&
          (e.origin === u.origin || (local && Number(u.port || 80) === e.port))) return e.login
    }
    return null
  }

  /** 换了项目、关了预览：这个端口的登录状态不要了。switched：换了项目，现在开着的那一页也是旧的，之后只收新载入的页面交的 */
  function forgetLogin(port, switched = false, sessionScope = '') {
    if (switched) displaced.delete(sessionScope)
    for (const e of servers.values()) {
      if (e.kind !== 'proxy' || e.port !== Number(port) || e.sessionScope !== sessionScope) continue
      e.login = null
      if (switched) {
        e.era = ++eras
        // An explicit project switch revokes this binding even on the same port.
        if (e.cookiePrefix) e.cookiePrefix = randomPrefix()
      }
    }
  }

  /** WebSocket（热更新）：原样接到开发服务器上，两头对接 */
  function upgrade(req, socket, head, entry) {
    if (entry.kind !== 'proxy' || (entry.sessionScope && ownsPort(entry.port)) || !hostOk(req.headers.host, entry.listenPort) || !proxyPathOk(req.url)) return socket.destroy()
    if (entry.generation) {
      if (!hasBinding(req, entry)) return socket.destroy()
      let url
      try { url = new URL(req.url, entry.origin) } catch { return socket.destroy() }
      const tokens = url.searchParams.getAll(PREVIEW_TOKEN)
      if (tokens.length !== 1 || tokens[0] !== entry.generation) return socket.destroy()
      const qIdx = req.url.indexOf('?')
      if (qIdx >= 0) {
        const query = req.url.slice(qIdx + 1).split('&').filter(pair => !new URLSearchParams(pair).has(PREVIEW_TOKEN)).join('&')
        req.url = req.url.slice(0, qIdx) + (query ? '?' + query : '')
      }
    }
    upHost(entry).then((host) => pipeSocket(req, socket, head, entry, host)).catch((e) => { log(e); socket.destroy() })
  }

  function pipeSocket(req, socket, head, entry, host) {
    if (socket.destroyed || entry.slot.binding !== entry) return socket.destroy()
    const up = net.connect(entry.port, host, () => {
      const headers = upstreamHeaders(req.headers, entry)
      let raw = `${req.method} ${req.url} HTTP/${req.httpVersion}\r\n`
      for (const [k, v] of Object.entries(headers)) {
        for (const one of Array.isArray(v) ? v : [v]) raw += `${k}: ${one}\r\n`
      }
      up.write(raw + '\r\n')
      if (head && head.length) up.write(head)
      up.pipe(socket)
      socket.pipe(up)
    })
    // 一头断了（含预览服务器被关、开发服务器停了）另一头也关，不留挂着的连接
    const done = () => { up.destroy(); socket.destroy() }
    up.on('error', done)
    socket.on('error', done)
    up.on('close', done)
    socket.on('close', done)
  }

  // ── 开关 ──────────────────────────────────────────────────────────────────

  /** 处理请求时出了意外：回 500，异常绝不往外冒（DSH 遇到没接住的异常会整个退出） */
  function fail(res, e) {
    log(e)
    try {
      if (!res.headersSent) send(res, 500, 'internal error')
      else res.destroy()
    } catch { /* 连接已经没了 */ }
  }

  const bindingName = entry => '__ds_slot_' + entry.listenPort + '='
  function hasBinding(req, entry) {
    const expected = bindingName(entry) + entry.generation
    return !!entry.generation && String(req.headers.cookie || '').split(';').some(part => part.trim() === expected)
  }

  /** 手机看经局域网入口转发过来：它替手机带上这份预览的口令。换了目标、过了期的给 '' */
  function passFor({ origin, generation } = {}) {
    const entry = generation && [...servers.values()].find(e => e.origin === origin && e.generation === generation)
    return entry ? bindingName(entry) + generation : ''
  }

  function retireCookies(req, res) {
    const header = req.headers.cookie
    if (!header?.includes('__ds_')) return
    const slots = new Set()
    const prefixes = new Set()
    for (const entry of servers.values()) {
      slots.add(bindingName(entry).slice(0, -1))
      if (entry.cookiePrefix) prefixes.add(entry.cookiePrefix)
    }
    // Under header pressure, retire displaced prefixes before live ones.
    if (header.length < 12 * 1024) for (const prefix of displaced.values()) prefixes.add(prefix)
    const expired = new Set()
    let budget = 4096
    for (const part of header.split(';')) {
      const i = part.indexOf('=')
      if (i < 0) continue
      const name = part.slice(0, i).trim()
      // Reflect only valid cookie names, never the header value or attributes.
      if (!/^__ds_[!#$%&'*+.^_`|~\w-]+$/.test(name)) continue
      if (slots.has(name) || prefixes.has(/^__ds_[0-9a-f]+_/.exec(name)?.[0])) continue
      const deletion = name + '=; Path=/; Max-Age=0'
      if (expired.has(deletion) || deletion.length > budget) continue
      expired.add(deletion)
      budget -= deletion.length
      if (expired.size >= 16) break
    }
    if (expired.size) res.setHeader('Set-Cookie', [...expired].concat(res.getHeader('set-cookie') || []))
  }

  // A slow upstream or file read can overlap another session's revival.
  // Consult the pool at header commit, after admission, for every response.
  class PreviewResponse extends http.ServerResponse {
    writeHead(...args) {
      if (this.req.previewGeneration) retireCookies(this.req, this)
      return super.writeHead(...args)
    }
  }

  // A document explicitly names its generation. Assets, HMR and app routes
  // keep their original root-relative URLs and use a port-specific cookie.
  // Never accept an expired document URL just because the browser has since
  // received a new cookie for this port.
  function admitPreview(req, res, url, entry) {
    if (url.origin !== entry.origin) return false
    const tokens = url.searchParams.getAll(PREVIEW_TOKEN)
    if (tokens.length) {
      if (tokens.length !== 1 || tokens[0] !== entry.generation || !['GET', 'HEAD'].includes(req.method)) return false
      // Preserve the app's original query encoding and keep our token off the upstream.
      const query = req.url.slice(req.url.indexOf('?') + 1).split('&')
        .filter(pair => !new URLSearchParams(pair).has(PREVIEW_TOKEN)).join('&')
      req.url = req.url.split('?', 1)[0] + (query ? '?' + query : '')
      if (!hasBinding(req, entry)) {
        const name = bindingName(entry)
        if (String(req.headers.cookie || '').split(';').some(part => part.trim().startsWith(name))) {
          res.setHeader('Clear-Site-Data', '"storage"')
        }
        res.setHeader('Set-Cookie', name + entry.generation + '; Path=/; HttpOnly; SameSite=Strict')
      }
    } else {
      // An old document can retry a subresource or SSE after its socket closes.
      if (req.headers.referer) {
        let from
        try { from = new URL(req.headers.referer) } catch { return false }
        const previous = from.searchParams.get(PREVIEW_TOKEN)
        if (from.origin === entry.origin && previous && previous !== entry.generation) return false
      }
      // A deterministic app prefix identifies a workspace, not a generation.
      if (!hasBinding(req, entry)) return false
    }
    res.setHeader('Referrer-Policy', 'same-origin')
    return true
  }

  function route(req, res, entry) {
    if (!entry.kind) return send(res, 404, 'not found')
    if (entry.sessionScope && ownsPort(entry.port)) return send(res, 403, 'forbidden')
    if (!hostOk(req.headers.host, entry.listenPort)) return send(res, 403, 'forbidden')
    if (entry.boundRoot) {
      // The original directory itself might be replaced with a symlink after open.
      let current
      try { current = fs.realpathSync.native(entry.root) } catch { /* moved or deleted */ }
      if (current !== entry.boundRoot) return send(res, 403, 'forbidden')
    }
    let url
    try { url = new URL(req.url, entry.origin) } catch { return send(res, 400, 'bad url') }
    if (entry.generation && !admitPreview(req, res, url, entry)) return send(res, 403, 'forbidden')
    if (entry.generation) req.previewGeneration = entry.generation
    if (entry.cookiePrefix) req.previewCookiePrefix = entry.cookiePrefix
    touch(entry)
    const { pathname } = url
    if (pathname === INTERNAL + 'picker.js') return picker(req, res, entry)
    if (pathname === INTERNAL + 'draft.js') return draftJs(res)
    if (pathname === INTERNAL + 'login') return takeLogin(req, res, entry)
    if (pathname === INTERNAL + 'mock.html') return mockPage(req, res, entry)
    if (pathname.startsWith(INTERNAL + 'font/')) return libFont(req, res, pathname)
    // 草稿就挂在这一屏自己的地址上（/menu.html?__ddp_draft=…），页面里的相对地址（tokens.css、图片）照常对得上
    if (entry.kind === 'file' && /[?&]__ddp_draft=/.test(req.url)) return serveDraft(req, res, entry, pathname)
    if (pathname === INTERNAL + 'events') {
      if (entry.kind === 'file') return events(res, entry)
      return send(res, 204, '')
    }
    if (entry.kind === 'file') {
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'method not allowed')
      if (pathname.startsWith(INTERNAL + 'v/')) return serveVersion(req, res, entry, pathname)
      return serveFile(req, res, entry, pathname)
    }
    // 代理不按本地文件的规矩拦隐藏目录（Vite 的 /node_modules/.vite/deps 等要放行），只拦跳出和密钥目录
    if (!proxyPathOk(req.url)) return send(res, 403, 'forbidden')
    return proxy(req, res, entry)
  }

  function handler(entry) {
    return (req, res) => {
      try { route(req, res, entry) } catch (e) { fail(res, e) }
    }
  }

  function randomPrefix() { return '__ds_' + crypto.randomBytes(12).toString('hex') + '_' }

  function cookiePrefix(target, sessionScope) {
    if (!sessionScope) return ''
    if (target.kind !== 'proxy') return fixedPool ? randomPrefix() : ''
    const workspace = sessionScope.split(':', 1)[0]
    const id = crypto.createHash('sha256').update(workspace + ':' + Number(target.port)).digest('hex')
    return '__ds_' + id.slice(0, 12) + '_'
  }

  // Standalone CSP pins these listeners for the lifetime of the console. Each
  // binding is a new object so a late callback cannot mutate its successor.
  const pool = new Set()
  function newListener(want = 0) {
    const slot = { sockets: new Set(), listenPort: 0, origin: '', binding: null }
    const server = http.createServer(fixedPool ? { maxHeaderSize: STANDALONE_MAX_HEADER_SIZE, ServerResponse: PreviewResponse } : {}, (req, res) => {
      if (!slot.binding) return send(res, 404, 'not found')
      slot.binding.handler(req, res)
    })
    server.on('upgrade', (req, socket, head) => {
      if (!slot.binding) return socket.destroy()
      try { upgrade(req, socket, head, slot.binding) } catch (e) { log(e); socket.destroy() }
    })
    server.on('connection', (s) => {
      slot.sockets.add(s)
      s.on('close', () => slot.sockets.delete(s))
    })
    server.on('clientError', (_e, s) => s.destroy())
    server.on('error', (e) => log(e)) // 一直挂着：没人接的 error 会让整个进程退出
    slot.server = server
    const listen = (p) => new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen(p, '127.0.0.1', () => {
        server.off('error', reject)
        resolve()
      })
    })
    const wanted = Number.isInteger(Number(want)) && want > 0 && want < 65536 ? Number(want) : 0
    slot.ready = (wanted ? listen(wanted).catch(() => listen(0)) : listen(0)).then(() => {
      slot.listenPort = server.address().port
      slot.origin = `http://127.0.0.1:${slot.listenPort}`
    })
    return slot
  }

  async function previewOrigins() {
    // A request which was still on its way when everything closed must not open the listeners again: nobody would close them.
    while (fixedPool && !over && pool.size < MAX_SERVERS) {
      const slot = newListener()
      pool.add(slot)
      slot.ready.catch(() => pool.delete(slot))
    }
    const slots = fixedPool ? [...pool] : [...servers.values()].map(e => e.slot)
    await Promise.all(slots.map(slot => slot.ready))
    return slots.filter(slot => slot.server.listening).map(slot => slot.origin)
  }

  function ownsPort(port) {
    const slots = fixedPool ? pool : [...servers.values()].map(e => e.slot)
    for (const slot of slots) if (slot.listenPort === port) return true
    return false
  }

  function describe(entry) {
    const { key, origin, generation } = entry
    return generation ? { key, origin, generation } : { key, origin }
  }

  /**
   * 拿到（没有就开）一个目标的预览服务器。
   * @param target { kind: 'file', root } | { kind: 'proxy', port }
   * @param opts.port 想用的端口（被关掉后重开时先试原来的，地址不变；被占了就随便挑一个）
   * @returns { key, origin }
   */
  async function open(target, { port: want = 0, sessionScope = '', boundRoot = '' } = {}) {
    if (fixedPool) {
      if (!sessionScope) throw Error('Missing preview scope')
      await previewOrigins() // preview_page can run before the first GET /
      if (target.kind === 'proxy' && ownsPort(Number(target.port))) throw Error('Cannot proxy a preview listener')
    }
    const watchKey = target.kind === 'file' ? `file:${path.resolve(target.root)}`
      : sessionScope ? `proxy:${sessionScope}:${target.port}` : `proxy:${target.port}`
    const targetKey = target.designId && target.kind === 'file' ? watchKey + '|' + target.designId : watchKey
    const key = fixedPool && target.kind === 'file' ? sessionScope + '|' + targetKey : targetKey
    let have = servers.get(key)
    // Gallery captures supply a file but no designId. Reuse a compatible
    // canvas without broadening a single-file binding or crossing sessions.
    if (!have && fixedPool && target.kind === 'file' && target.file && !target.designId) {
      have = [...servers.values()].find(e => e.sessionScope === sessionScope && e.watchKey === watchKey &&
        e.boundRoot === boundRoot && (e.target.scope !== 'file' || e.target.file === target.file))
    }
    if (have) {
      touch(have)
      // 同一份设计（designId 不变）换了入口：单文件改名后重新定位、或换了范围。按这次的为准，不然还只认旧文件名（404 not in design）
      if (have.kind === 'file' && target.kind === 'file' && target.designId) have.target = target
      if (!fixedPool) await have.slot.ready
      if (servers.get(have.key) === have && have.kind === 'file' && !have.watcher) watch(have) // 先开的时候目录还没建（边写边看的第一屏）：现在补上监听
      return describe(have)
    }
    evict(sessionScope)
    if (target.kind === 'proxy') displaced.delete(sessionScope)
    const slot = fixedPool ? [...pool].find(slot => !slot.binding) : newListener(want)
    if (!slot) throw Error('Preview pool closed')
    const entry = {
      slot, key, watchKey, target: fixedPool || (target.designId && target.kind === 'file') ? target : null,
      get origin() { return slot.origin },
      get listenPort() { return slot.listenPort },
      generation: fixedPool ? crypto.randomBytes(24).toString('hex') : '',
      kind: target.kind, sessionScope, boundRoot,
      cookiePrefix: cookiePrefix(target, sessionScope),
      root: target.kind === 'file' ? path.resolve(target.root) : null,
      port: target.kind === 'proxy' ? Number(target.port) : null,
      clients: new Map(),
      watcher: null,
    }
    touch(entry)
    entry.handler = handler(entry)
    slot.binding = entry
    servers.set(key, entry)
    try {
      if (!fixedPool) await slot.ready
    } catch (e) {
      if (servers.get(key) === entry) servers.delete(key)
      throw e
    }
    if (servers.get(key) === entry && entry.kind === 'file') watch(entry)
    return describe(entry)
  }

  function close(key) {
    const entry = servers.get(key)
    if (!entry) return
    servers.delete(key)
    entry.slot.binding = null
    entry.login = null
    entry.stopWatching?.()
    for (const cleanup of entry.clients.values()) cleanup()
    for (const s of entry.slot.sockets) s.destroy()
    entry.slot.sockets.clear()
    if (!fixedPool) entry.slot.server.close()
  }

  let over = false
  function closeAll() {
    over = true
    displaced.clear()
    for (const key of [...servers.keys()]) close(key)
    for (const slot of pool) {
      for (const socket of slot.sockets) socket.destroy()
      slot.server.close()
    }
    pool.clear()
  }

  /** 这个地址的预览服务器还开着吗（满了会关掉最久没用的，会话那边发现没了就重开） */
  function alive(origin, generation) {
    for (const e of servers.values()) if (e.origin && e.origin === origin && (!generation || generation === e.generation)) return true
    return false
  }

  // Gallery and history captures construct a URL from the origin alone.
  // Bind it only inside its own session, before the browser queues navigation.
  function browserUrl(url, scopeFor) {
    const parsed = new URL(url)
    const slot = [...pool].find(s => s.origin === parsed.origin)
    if (!slot) return url
    const entry = slot.binding
    if (!entry || entry.sessionScope !== scopeFor()) throw Error('Preview session changed')
    const token = parsed.searchParams.get(PREVIEW_TOKEN)
    if (token !== null && token !== entry.generation) throw Error('Preview target changed')
    touch(entry)
    return token === null ? withPreviewToken(url, entry.generation) : url
  }

  /** 现在一共连着几条改动通知（SSE）：右侧栏里的页面靠转告，不该自己开（浏览器对同一地址最多 6 条连接） */
  function listeners() {
    let n = 0
    for (const e of servers.values()) n += e.clients.size
    return n
  }

  return { open, close, closeAll, alive, markViewed, listeners, loginFor, forgetLogin, previewOrigins, ownsPort, browserUrl, passFor, size: () => servers.size }
}
