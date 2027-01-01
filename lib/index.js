/**
 * dsh-design-studio（服务端）
 *
 *   preview_page 工具   模型做界面时调一次，右侧栏「设计工作台」打开这个页面（可以带类型：网页 / App / 海报 …）
 *   check_design 工具   模型写完 / 改完后调：无头浏览器按真实尺寸量每一屏（设计体检，可指定几种尺寸），测量数字和问题清单交回给模型；
 *                      电脑上没有 Chrome / Edge 时让右侧栏在显示着的页面上量（browser.js、look.js）
 *   look_design 工具    无头浏览器按真实尺寸截每一屏（顶上 / 滚到底 / 从上到下 / 某个元素），图直接回给模型
 *   自动发现           模型写了 HTML、或命令输出里出现 localhost:端口（开发服务器起来了），自动预览
 *   ui-design 技能     设计流程、设计原则、中文排版、各类型要点、避免 AI 味、自查清单（skills/ui-design/，DSH 有技能服务时才挂上）
 *
 * 拆成几行，每行在 DSH「插件」页里有自己的开关（见 cordis.patch.yml）：
 *   dsh-design-studio        工作台本体：右侧栏、接口、预览服务器、跟踪会话（这个文件的 apply）
 *   dsh-design-studio/auto   自动打开预览（auto.js）
 *   dsh-design-studio/default-on  新会话默认启用设计台（default-on.js）
 *   dsh-design-studio/tool   preview_page、check_design、look_design 三个工具（tool.js）
 *   dsh-design-studio/skill  ui-design 技能（skill.js）
 *   preset-design            设计模式：标准模式的全套工具 + 上面两行，人设换成做设计的
 * 工具和技能在顶层挂一份（所有模式都能用），设计模式里再挂一份（只关顶层那份，设计模式照样有）。
 *   接口（DSH 自己的地址，要登录态）：
 *     GET  /dsh-design-studio/api/state?session=  右侧栏轮询：预览什么、有哪几屏、要不要弹出来、模型在不在干活、
 *                                                   模型要不要体检（checkReq）
 *     POST /dsh-design-studio/api/check            体检结果交给 check_design { session, id, text, measured } 或 { session, id, error }
 *     POST /dsh-design-studio/api/drift            共用部件各屏写得不一样（体检面板单独一组）{ session } → { items, more, total }
 *     POST /dsh-design-studio/api/states           各屏写了哪几个状态（导出「每个状态各出一张」）{ session } → { map: { key: [{ name, label }] } }
 *                                                   （measured = 0：一屏都没量到，先不收，等别的右侧栏）
 *     POST /dsh-design-studio/api/open             地址栏输入新地址 { session, target }
 *     POST /dsh-design-studio/api/view             改类型 / 尺寸 / 视图，或换到另一屏 { session, kind?, size?, view?, focus? }
 *     POST /dsh-design-studio/api/close            清掉预览 { session }
 *     GET  /dsh-design-studio/api/history?session= 设计版本（每轮对话前后各存一版），新的在前
 *     POST /dsh-design-studio/api/restore          回到某一版 { session, n }（现在的先存一版）
 *     POST /dsh-design-studio/api/export           存导出的图片 { session, name, png: base64 } → 设计目录的 exports/
 *     POST /dsh-design-studio/api/doc              几屏拼成文档 { session, format: 'pdf' | 'pptx', name, title, bg, pages: [{ jpg: base64, w, h, title, links }] }
 *                                                   → 设计目录的 exports/（每屏一页；links: [{ x, y, w, h, to }] 点了跳到第 to 页）
 *     POST /dsh-design-studio/api/ref              存参考图 { session, name, data: base64 } → 设计目录的 refs/（没有设计目录就存插件缓存）
 *     POST /dsh-design-studio/api/reveal           在访达 / 资源管理器里显示刚导出的图片 { path }
 *     POST /dsh-design-studio/api/edit             预览里直接改字 { session, key, before, after, nth } → 写回那一屏的 HTML（改前改后各存一版）
 *     POST /dsh-design-studio/api/style            预览里调样式 { session, key, loc, css, name } → 写进那个元素在源码里的 style 属性（改前改后各存一版）
 *     POST /dsh-design-studio/api/locate           样式规则在源码第几行 { session, items: [{ href, sel, n }] } → { items: [{ file, line } | null] }
 *     GET  /dsh-design-studio/api/bundle?session=&key=&v=&parent=  远程看：这一屏连同样式、图片打成一份 → { html, deps }（放进沙盒 iframe；deps 改了再取）
 *     POST /dsh-design-studio/api/phone            手机上看：{ session, on: true, path } 开局域网入口（给链接和二维码）、
 *                                                   { on: false } 关掉、{ follow: path } 电脑上换了一屏手机跟着跳
 *     POST /dsh-design-studio/api/pubshare         公网链接（实验）：{ session, on: true, …整套演示的参数 } 用 cloudflared 临时通道放出整套 HTML 演示、
 *                                                   { on: false } 关掉、{ peek: true } 看状态（带二维码）、{ update: true, … } 换参数、
 *                                                   { download: true } 下载 cloudflared（人点了才下）、{ cancel: true } 取消下载
 *
 * 页面本身由 serve.js 开的独立端口提供（见那边的说明）。
 */

import crypto from 'node:crypto'
import fs from 'node:fs'
import { readDropFolder } from './drop-folder.js'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { bindToolPaths, resolveStudioPaths, userHome } from './paths.js'
import { execFile } from 'node:child_process'
import { createHub, webOrigins, trustedOrigins, resolveInRoot, ERR_CATCHER, stateScript, defang, draftPart, draftScript, compCard, insertFirst } from './serve.js'
import { absolutize, appRuntime, bundle, dataAssets, inlinePicker, isAssetBase, strictMeta, MAX_TOTAL as BUNDLE_MAX } from './bundle.js'
import { buildPack, PACK_SCREENS } from './htmlpack.js'
import { createLibrary } from './works.js'
import { createInspiration } from './inspire.js'
import { baseFor, freshDir, slugOf } from './gallery/use.js'
import { createLibraryRoutes } from './gallery/routes.js'
import { createMarket } from './gallery/market.js'
import { createMarketRoutes } from './gallery/market-routes.js'
import { decodeEntities, tokenize } from './gallery/html.js'
import { createIcons, loadIconIndex, loadBuiltinIcons } from './icons.js'
import { createPhotos, loadPhotoIndex, isPhotoAsset } from './photos.js'
import { createMaterials, loadMaterialIndex } from './materials.js'
import { scopeFor, sigOf, withPreviewToken, createSessionStore, createTracker, parseTarget, classSigs, exportOrder, startsDesign } from './core.js'
import { atomicWrite, withFileLock } from './design-transactions.js'
import { createDesignModel } from './design-model.js'
import { createDrafts } from './draft.js'
import { createHistory } from './history.js'
import { matchesTarget } from './design-scope.js'
import { createPhone } from './phone.js'
import { createPublicShare } from './tunnel.js'
import { qrMatrix } from './qr.js'
import { makePdf, makePptx, jpegInfo } from './doc.js'
import { projectTouched } from './before.js'
import { safeRoute } from './dev-login.js'
import { createBrowser, resolveBrowserPath } from './browser.js'
import { createCanvasThumbs, createDirRevs } from './canvthumb.js'
import { listSystems, setDefault, skillSection, tokensOf, getSystem, createSystem, updateSystem, duplicateSystem, deleteSystem, resolveSystemDir, writeOwn } from './system.js'
import { listFrames, frameSection, frameDir, renameFrame, removeFrame } from './frames.js'
import { readRules, saveRules, rulesNotice, RULES_MAX } from './rules.js'
import { listMotion, MOTION_DIR } from './motion.js'
import { readTweaks, applyTweaks, syncFonts, libFontsUsed, hardColors } from './tweaks.js'
import { createFonts, loadFontIndex, loadFontPreviews, libFontOf, stackOf, syncFontBlock, fontBlockIds, libFontIdOf, FONT_DIR } from './fonts.js'
import { readAnnotations, saveAnnotations, annotationSection } from './annotations.js'
import { readFixNotes, saveFixNotes } from './fix-notes.js'
import { createImpl } from './impl.js'
import { FRAMEWORKS, detectProject, projectFor, defaultFramework, implUrl, implServe, defaultDest, pickedDest, within, pinRoots, frameCss } from './handoff.js'
import { designKey, designNotice, editsNotice, latestUser, noticeMessage, langOf, relevantDesign, startsNewDesign } from './edits.js'
import { STATE_RE, statesOfFile } from './states.js'
import { projectDirectory } from './embedded-trust.js'
import { SHOT_DIR } from './embedded-shot.js'
import { MOCK_FILE, MOCK_MAX, mockExpr, mockOfBuf, mockScript, saveMock } from './mock.js'
import { expandPreview, precheckScreens, dirReader, versionReader, hasCompDir } from './comp-io.js'
import { designFor, resolvePath, studio } from './tools/shared.js'
import { compOf } from './tools/preview.js'
import { driftOf, locateRules } from './tools/inspect.js'
import { implRefill, implRoot, isDesignFile, keepImpl, runCompare } from './tools/handoff.js'

export { studio } from './tools/shared.js'
export { previewTool, readDesignChangesTool } from './tools/preview.js'
export { checkTool, lookTool } from './tools/inspect.js'
export { compareTool, handoffTool, implRefill, implRoot, isDesignFile } from './tools/handoff.js'
export { findComponentsTool, findIconsTool, fontTool, frameTool, photoTool, styleTool, systemTool, useIconsTool } from './tools/assets.js'

export const name = 'dsh-design-studio'
export const inject = ['webServer']

const API = '/dsh-design-studio/api/'
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])
const LOOPBACK_HOST = /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i
/**
 * DSH 的 WebServer 准入（0.2.2 起，默认 auth: 'required'）把验过登录与来源的 Peer 作为 handler 最后一个参数传进来。
 * 拿到它说明这一条请求 DSH 已经放过了，不用再按「只认本机」挡一次——否则从局域网地址、反向代理、域名进来的
 * 请求会被这一层挡掉（DSH 0.2.3 起 connection 的 requestRejection 也删了，老写法没有别的放行途径）。
 * 只认主人（peer.principal.kind === 'owner'，DSH 自己的共享接口也这么判）：别的身份直接 403。
 * 老版本 DSH 没有这个参数：req 上不会有这个标记，退回原来的 connection / loopback 判断。
 */
const ADMITTED = Symbol('dsh-design-studio:admitted-peer')
const MAX_BODY = 64 * 1024
const MAX_SHOT = 8 * 1024 * 1024 // 一张「改前」的图（解码后）
const MAX_EXPORT = 48 * 1024 * 1024 // 导出图片的请求体（base64）
const MAX_DOC = 160 * 1024 * 1024 // 导出 PDF / PPT 的请求体（几十屏的 JPEG，base64）
const MAX_PAGES = 1000 // PDF / PPT 最多几页（#29：画布只显示 60 屏，导出要全部）
const DOC_CHUNK = 40 // 分批传的时候一批最多几页（截图一张几百 KB，几百屏一次传不动）
const DOC_JOB_BYTES = 1024 * 1024 * 1024 // 一份 PDF / PPT 攒的图片最多这么多
const DOC_JOB_TTL = 10 * 60 * 1000 // 一批传完到下一批最多等多久（右侧栏关了、换了设计就别一直占着内存）
const CHECK_WAIT = 30000 // check_design 等右侧栏量完的最长时间（右侧栏每屏最多等 6 秒载入 + 15 秒量完，几屏一起量）
const LOOK_WAIT = 60000 // look_design 无浏览器降级时等右侧栏抓图的最长时间（单张 capture 最多 30s，留足空间）
const MAX_LOOK_SHOT = 6 * 1024 * 1024 // 单张侧栏回传图上限
const MAX_LOOK_BASE64 = 4 * Math.ceil(MAX_LOOK_SHOT / 3)
const MAX_LOOK_BODY = 4 * MAX_LOOK_BASE64 + MAX_BODY
const LOOK_POLL_TTL = 12000 // 后台 5 秒低频心跳下也能稳定识别侧栏在线，关闭后 12 秒内过期（#41/#44）
const LOOK_ERROR_GRACE = 1500
function loadStudioSettings(file) {
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
    return { browserPath: typeof raw?.browserPath === 'string' ? raw.browserPath.trim() : '' }
  } catch { return { browserPath: '' } }
}
function saveStudioSettings(file, patch) {
  const next = { ...loadStudioSettings(file), ...patch }
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`
  try {
    fs.writeFileSync(tmp, JSON.stringify(next, null, 2), { flag: 'wx', mode: 0o600 })
    fs.renameSync(tmp, file)
  } catch (e) {
    if (e.code !== 'EEXIST') { try { fs.unlinkSync(tmp) } catch { /* 已收走或未创建 */ } }
    throw e
  }
  return next
}
const SESSION_ID_MAX = 256
const SKILL_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'skills', 'ui-design')
const PICKER_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'picker.js')
// 首页风格墙（2.0）：每套风格几屏成品样板（tools/showcase-shots.mjs 从设计市场的模板截的），随插件发
const SHOWCASE_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'showcase')
const ART_DIR = fileURLToPath(new URL('../assets/art/', import.meta.url))
const SHOWCASE_LIST = path.join(path.dirname(fileURLToPath(import.meta.url)), 'showcase.json')
const SKILL_RANK = 600 // 和 DSH 自带的技能同一档；用户 / 项目里同名的技能优先

/** 设计技能：模型做界面设计时加载（DSH 的 skill 工具），也能让用户手动调 */
export const designSkill = {
  name: 'ui-design',
  description:
    '从零设计、修改设计稿（网页、App、小程序、桌面、嵌入式、海报、幻灯片、简历、单据、大屏、路线图/导图、DSH 插件），或把已有项目的界面改好看（改版、美化、换风格）前先加载。' +
    '在已有前端工程里加功能、修问题、照现有样子写页面时，或只把回答做成一页且有 show_page 时，不加载。',
  whenToUse: '要新画或改设计稿、要把已有项目改好看时（在已有工程里加功能、修问题，或用 show_page 时不加载）',
  invocation: { modelInvocable: true, userInvocable: true },
  provider: 'dsh-design-studio',
  source: 'bundled',
  resourceBase: { kind: 'directory', path: SKILL_DIR },
  rank: SKILL_RANK,
  locator: path.join(SKILL_DIR, 'SKILL.md'),
}

// DSH 查未挂载会话的技能目录时只传预设作用域，不含会话 ID。保留通用目录，
// 不猜测它属于哪个会话。实际模型调用以独立的 agent 作用域查询，list 和 get 都要检查。
const skillSessionId = (options) => {
  const sid = options && options.scope && options.scope.session && options.scope.session.id
  return sid ? String(sid) : ''
}

export const skillProvider = {
  name: 'dsh-design-studio',
  list: (options) => {
    const sid = skillSessionId(options)
    if (sid && !studio.isEnabled(sid)) return Promise.resolve([])
    return Promise.resolve([designSkill])
  },
  async get(_candidate, options) {
    const sid = skillSessionId(options)
    if (sid && !studio.isEnabled(sid)) return undefined
    const { name, description, whenToUse, invocation, provider, source, resourceBase } = designSkill
    // 用户的设计系统（默认用哪套、库里有哪些）每次现读，提了新的下次加载技能就知道
    let extra = ''
    try { extra = skillSection() } catch (e) { studio.log(e) }
    try { extra += frameSection() } catch (e) { studio.log(e) }
    if (studio.annotations > 0) extra += annotationSection()
    return { name, description, whenToUse, invocation, provider, source, resourceBase, content: (await fs.promises.readFile(designSkill.locator, 'utf8')) + extra }
  },
}

const VERSION = (() => { try { return JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version || '' } catch { return '' } })()

function ownHost(ctx) {
  try { return new URL(ctx.webServer.getOrigin()).host } catch { return '' }
}

function fenceOk(req, own) {
  const host = String(req.headers.host || '')
  if (!LOOPBACK_HOST.test(host) && !(own && host === own)) return false
  if (req.headers['sec-fetch-site'] === 'cross-site') return false
  const origin = req.headers.origin
  if (origin === undefined) return true
  try { return new URL(origin).host === host } catch { return false }
}

function connectionOf(ctx) {
  try {
    const c = ctx.get('connection')
    return c && typeof c.requestRejection === 'function' ? c : null
  } catch {
    return null
  }
}

function json(res, code, body) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(body))
}

const RAW_HEADERS = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
}
const RAW_SANDBOX = 'allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads allow-modals'

function validBundleKey(key) {
  return typeof key === 'string' && /^[^\\\x00-\x1f\x7f]+\.html?$/i.test(key)
    && key.split('/').every(part => part && part !== '.' && part !== '..')
}

// This script runs on the DSH origin. Screen HTML is only ever sent to the opaque frame.
function rawShell(scope, initial, validKey, statePattern, sandbox) {
  const status = document.getElementById('status')
  let frame = document.getElementById('f')
  let pending

  async function load({ key, state, hash }, push = false) {
    if (!validKey(key)) return
    const url = new URL(location.href)
    url.search = new URLSearchParams({ ...scope, key, raw: '1' })
    if (typeof state === 'string' && statePattern.test(state)) url.searchParams.set('state', state)
    url.hash = typeof hash === 'string' && hash.startsWith('#') ? hash : ''
    const doc = new URL(url)
    doc.hash = ''
    doc.searchParams.set('raw', 'doc')
    pending?.abort()
    const controller = pending = new AbortController()
    try {
      const response = await fetch(doc, { credentials: 'same-origin', cache: 'no-store', signal: controller.signal })
      if (!response.ok) throw new Error(String(response.status))
      const screen = await response.json()
      if (controller.signal.aborted) return
      const next = frame.cloneNode(false)
      next.setAttribute('sandbox', screen.strict ? 'allow-scripts' : sandbox)
      doc.searchParams.set('raw', 'frame')
      next.src = doc.href + url.hash
      next.addEventListener('load', () => {
        if (next === frame) next.contentWindow.postMessage({ dshRawScreen: 1, html: screen.html, hash: url.hash }, '*')
      }, { once: true })
      if (push && url.href !== location.href) history.pushState(null, '', url)
      document.title = screen.title
      status.hidden = true
      frame.replaceWith(next)
      frame = next
    } catch {
      if (!controller.signal.aborted) status.hidden = false
    }
  }

  addEventListener('message', ({ source, origin, data }) => {
    if (source === frame.contentWindow && origin === 'null' && data?.dshRawNav === 1) load(data, true)
  })
  addEventListener('popstate', () => {
    const query = new URLSearchParams(location.search)
    load({ key: query.get('key') || initial.key, state: query.get('state') || '', hash: location.hash })
  })
  load({ ...initial, hash: location.hash })
}

// Serve the receiver over HTTP so the shell's CSP does not propagate into the rendered design.
// A direct srcdoc inherits that policy, blocking the state script and bundled media.
function rawFrame() {
  addEventListener('message', function show({ source, origin, data }) {
    if (source !== parent || origin !== location.origin || data?.dshRawScreen !== 1 || typeof data.html !== 'string') return
    removeEventListener('message', show)
    document.open()
    let id = ''
    try { id = decodeURIComponent((data.hash || location.hash || '').slice(1)) } catch { id = '' }
    const jump = () => {
      if (!id) return
      const anchor = document.getElementById(id) || document.getElementsByName(id)[0]
      if (!anchor) return
      anchor.scrollIntoView()
      if (!scrollY) {
        const y = anchor.getBoundingClientRect().top
        if (y > 0) scrollTo(0, Math.round(y))
      }
    }
    if (id) {
      document.addEventListener('DOMContentLoaded', jump, { once: true })
      addEventListener('load', jump, { once: true })
    }
    document.write(data.html)
    document.close()
    if (id) {
      jump()
      setTimeout(jump, 0)
      requestAnimationFrame(jump)
    }
  })
}

function rawLinkBridge(strict) {
  document.addEventListener('click', (event) => {
    if (event.defaultPrevented) return
    const link = event.target.closest?.('a, area')
    if (!link) return
    const href = (link.getAttribute('href') || link.getAttribute('xlink:href') || '').trim()
    if (!href) return
    if (link.hasAttribute('data-dsh-raw-nav') && href.startsWith('?')) {
      const url = new URL(href, location.href)
      if (url.searchParams.get('raw') === '1' && url.searchParams.get('key')) {
        event.preventDefault()
        parent.postMessage({
          dshRawNav: 1, key: url.searchParams.get('key'), state: url.searchParams.get('state'),
          hash: url.hash || (href.endsWith('#') ? '#' : ''),
        }, '*')
        return
      }
    }
    if (strict || href.startsWith('#') || link.hasAttribute('download')) return
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    let url, baseOrigin = ''
    try { url = new URL(href, location.href); baseOrigin = new URL(location.href).origin } catch { return }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return
    if (url.origin === baseOrigin) return
    const target = (link.getAttribute('target') || '').trim().toLowerCase()
    if (target && target !== '_self') return
    event.preventDefault()
    window.open(url.href, '_blank', 'noopener,noreferrer')
  })
}

function sendRawShell(res, scope, initial) {
  const nonce = crypto.randomBytes(16).toString('base64')
  const args = JSON.stringify([scope, initial]).replace(/</g, '\\u003c')
  res.writeHead(200, {
    ...RAW_HEADERS,
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Security-Policy': "default-src 'none'; script-src 'nonce-" + nonce
      + "'; style-src 'unsafe-inline'; connect-src 'self'; frame-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  })
  res.end('<!doctype html><html style="height:100%"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Design preview</title>'
    + '<body style="height:100%;margin:0"><p id="status" role="status" hidden>Preview unavailable</p>'
    + '<iframe id="f" title="Design preview" style="border:0;width:100%;height:100%;display:block"></iframe>'
    + '<script nonce="' + nonce + '">(' + rawShell + ')(...' + args + ', ' + validBundleKey + ', ' + STATE_RE + ', "' + RAW_SANDBOX + '")</script></body></html>')
}

function sendRawFrame(res) {
  res.writeHead(200, {
    ...RAW_HEADERS,
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Security-Policy': "frame-ancestors 'self'; sandbox " + RAW_SANDBOX,
  })
  res.end('<!doctype html><meta charset="utf-8"><script>(' + rawFrame + ')()</script>')
}

function readBody(req, limit = MAX_BODY) {
  // Only an in-process Peer can supply an already verified standalone body.
  // Preserve each route's byte limit without copying large image/PDF payloads.
  const body = req[ADMITTED]?.standaloneBody
  if (body) return body.bytes > limit ? Promise.reject(new Error('too large')) : Promise.resolve(body.value)
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (c) => {
      size += c.length
      if (size > limit) {
        reject(new Error('too large'))
        req.destroy()
      } else chunks.push(c)
    })
    req.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')) } catch { reject(new Error('bad json')) }
    })
    req.on('error', reject)
  })
}

const SHOT_MAX = 60 // 每个会话最多留几张「改前」，和浏览器里那份（client.js 的 PRE_MAX、PRE_DAYS）一样
const SHOT_DAYS = 30
const SHOT_BYTES = 200 * 1024 * 1024 // 所有会话加起来
const SHOT_TYPES = { 'image/png': /^\x89PNG/, 'image/jpeg': /^\xff\xd8\xff/, 'image/webp': /^RIFF[\s\S]{4}WEBP/ }

/**
 * 「改前」的图存在电脑上：对话里的原生画布是沙盒页面，没有 IndexedDB。
 * 键由画布给（会话|目标|深浅|路由），只能动自己会话的。每张两个文件：.json 记尺寸和时间，.img 是图。
 */
function createShotStore(dir, now = Date.now) {
  const sha = (text) => crypto.createHash('sha256').update(text).digest('hex')
  const folder = (session) => path.join(dir, sha(session).slice(0, 32))
  const readMeta = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return null } }
  const ls = (d) => { try { return fs.readdirSync(d) } catch { return [] } }
  const rows = (d) => ls(d).filter((n) => /^[a-f0-9]{64}\.json$/.test(n)).map((n) => ({ base: path.join(d, n.slice(0, -5)), meta: readMeta(path.join(d, n)) }))
  const remove = (base) => { for (const ext of ['.json', '.img']) fs.rmSync(base + ext, { force: true }) }
  const mine = (session, key) => typeof key === 'string' && key.length <= 4000 && key.startsWith(session + '|')
  const trim = (d) => {
    const old = now() - SHOT_DAYS * 864e5
    const at = (x) => Number(x.meta?.at) || 0
    rows(d).sort((a, b) => at(b) - at(a)).forEach((x, i) => { if (i >= SHOT_MAX || at(x) < old) remove(x.base) })
    const all = ls(dir).filter((n) => /^[a-f0-9]{32}$/.test(n)).flatMap((n) => rows(path.join(dir, n)))
      .map((x) => ({ ...x, size: fs.statSync(x.base + '.img', { throwIfNoEntry: false })?.size || 0 })).sort((a, b) => at(b) - at(a))
    let total = 0
    for (const x of all) if ((total += x.size) > SHOT_BYTES) remove(x.base)
  }
  return {
    run(session, { op, key, prefix, ...shot }) {
      const d = folder(session)
      if (op === 'put' || op === 'get') {
        if (!mine(session, key)) return { ok: false, reason: 'bad-key' }
        const base = path.join(d, sha(key))
        if (op === 'get') {
          const meta = readMeta(base + '.json')
          if (!meta || meta.key !== key || !(Number(meta.at) >= now() - SHOT_DAYS * 864e5)) return { ok: true, shot: null }
          try { return { ok: true, shot: { ...meta, data: fs.readFileSync(base + '.img').toString('base64') } } } catch { return { ok: true, shot: null } }
        }
        const img = typeof shot.data === 'string' && /^[A-Za-z0-9+/]+={0,2}$/.test(shot.data) ? Buffer.from(shot.data, 'base64') : null
        if (!img || !SHOT_TYPES[shot.mime]?.test(img.subarray(0, 12).toString('latin1'))) return { ok: false, reason: 'bad-image' }
        if (img.length > MAX_SHOT) return { ok: false, reason: 'too-big' }
        const size = (n) => { const x = Math.round(Number(n)); return x > 0 && x <= 20000 ? x : 0 }
        if (!size(shot.w) || !size(shot.h)) return { ok: false, reason: 'bad-size' }
        fs.mkdirSync(d, { recursive: true, mode: 0o700 })
        atomicWrite(base + '.img', img, 0o600)
        atomicWrite(base + '.json', JSON.stringify({ key, at: Math.min(now(), Number(shot.at) || now()), w: size(shot.w), h: size(shot.h), gate: shot.gate === true, mime: shot.mime }), 0o600)
        trim(d)
        return { ok: true }
      }
      if (!mine(session, prefix)) return { ok: false, reason: 'bad-key' }
      const hits = rows(d).filter((x) => String(x.meta?.key).startsWith(prefix))
      if (op === 'first') return { ok: true, at: hits.length ? Math.min(...hits.map((x) => Number(x.meta.at) || now())) : 0 }
      if (op !== 'drop') return { ok: false, reason: 'bad-op' }
      for (const x of hits) remove(x.base)
      return { ok: true, dropped: hits.length }
    },
  }
}

/** 数据面板背后那一小页的桥：和 mock.js 的 mockBridge 一样的话，只是外层是不透明的源，按来源窗口认、发给 * */
function appMockBridge() {
  const M = window.__dshMock
  if (!M || window.parent === window) return
  const post = (m) => { try { window.parent.postMessage({ ddpMock: 1, ...m }, '*') } catch { /* 外层不在了 */ } }
  const snap = () => post({ type: 'data', data: M.data, initial: M.initial, err: M.error, fp: M.fp })
  snap.__dshKeep = true
  M.on(snap)
  addEventListener('message', (e) => {
    const d = e.data
    if (e.source !== window.parent || !d || d.ddpMock !== 1) return
    try {
      if (d.type === 'get') snap()
      else if (d.type === 'set' && Array.isArray(d.keys) && d.keys.length && d.keys.length <= 30) M.set(d.keys.map(String), d.value)
      else if (d.type === 'restore' && Array.isArray(d.keys)) {
        if (d.fp !== M.fp) throw Error('Data changed')
        M.restore(d.keys, d.expected, d.value, d.all && !d.keys.length)
        post({ type: 'restored', id: d.id })
      } else if (d.type === 'reset') { M.reset(true); post({ type: 'resetDone' }) }
    } catch (err) { post({ type: 'fail', id: d.id, msg: String((err && err.message) || err).slice(0, 200) }) }
  })
  snap()
}

function disabledMarker(dir, key) {
  return path.join(dir, crypto.createHash('sha256').update(key).digest('hex') + '.json')
}

export function createDisabledStore(dir, log = () => {}) {
  const implicit = Object.freeze({ enabled: true, source: 'implicit' })
  const manualOff = Object.freeze({ enabled: false, source: 'manual' })
  const keyOf = sid => {
    const key = typeof sid === 'string' ? sid.trim() : ''
    return key.length <= SESSION_ID_MAX ? key : ''
  }
  const statusOf = sid => {
    const key = keyOf(sid)
    if (!key) return implicit
    try {
      const data = JSON.parse(fs.readFileSync(disabledMarker(dir, key), 'utf8'))
      if (data?.id !== key) throw new Error('invalid session toggle marker')
      // draft：往对话里放设计草稿时顺手打开的，不是用户亲手点的开关
      if (data.enabled === true) return { enabled: true, source: data.auto === true ? 'default' : 'manual', ...(data.draft === true ? { draft: true } : {}) }
      if (data.enabled === false && data.auto === true) return { enabled: false, source: 'default' }
      return manualOff // 2.8.6 及以前只写 { id }
    } catch (e) {
      if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return implicit
      // 旧版只要文件存在就关闭。空文件、损坏或读不到时同样保护用户的关闭选择，手动操作可修复。
      log(e)
      return manualOff
    }
  }
  const invalidateSkills = () => {
    for (const fn of [...studio.skillInvalidators]) {
      try { fn() } catch (e) { log(e) }
    }
  }
  // DSH 按作用域缓存技能目录。这里只记上次看到的布尔值，读开关仍以磁盘为准。
  const seen = new Map()
  const observe = sid => {
    const key = keyOf(sid)
    const st = statusOf(key)
    if (key) {
      const prev = seen.get(key)
      seen.set(key, st.enabled) // 先记再通知，目录刷新重入时不会反复失效
      if (prev !== undefined && prev !== st.enabled) invalidateSkills()
    }
    return st
  }
  const update = (sid, on, auto, draft = false) => {
    const key = keyOf(sid)
    if (!key) return true
    const file = disabledMarker(dir, key)
    const enabled = on === true
    // 临时锁只串行化同一会话的读改写。锁里重读，避免另一实例的手动选择被默认值覆盖。
    const before = withFileLock(file + '.lock', () => {
      const st = statusOf(key)
      if (auto && (st.source === 'manual' || (st.source === 'default' && st.enabled === enabled))) return st
      if (draft && st.source === 'manual' && st.enabled) return st
      atomicWrite(file, JSON.stringify({ id: key, enabled, ...(auto ? { auto: true } : {}), ...(draft && enabled ? { draft: true } : {}) }), 0o600)
      return st
    })
    if (auto && before.source === 'manual') return before.enabled
    if (before.enabled !== enabled) {
      if (seen.has(key)) seen.set(key, enabled)
      invalidateSkills()
    }
    return enabled
  }
  return {
    statusOf, observe,
    isEnabled: sid => observe(sid).enabled,
    setEnabled: (sid, on, draft) => update(sid, on, false, draft === true),
    stampDefault: (sid, on) => update(sid, on, true),
    /** 草稿带开的（byDefault：还有默认带开的）转成正式开着。锁里再看一眼：别的窗口刚关掉的，不能又给打开 */
    settle(sid, byDefault) {
      const key = keyOf(sid)
      const loose = () => { const st = statusOf(key); return st.draft || (byDefault && st.source === 'default' && st.enabled) }
      if (!key || !loose()) return false
      const file = disabledMarker(dir, key)
      return withFileLock(file + '.lock', () => {
        if (!loose()) return false
        atomicWrite(file, JSON.stringify({ id: key, enabled: true }), 0o600)
        return true
      })
    },
    forget: sid => seen.delete(keyOf(sid)),
  }
}

export function apply(ctx) {
  const log = (e) => {
    try { ctx.logger.warn(`dsh-design-studio: ${e && e.message ? e.message : e}`) } catch { /* 没 logger 就算了 */ }
  }
  // 不依赖导入顺序，独立宿主可以在启动时直接提供完整路径表。
  let injected
  try { injected = ctx.get?.('studioPaths') } catch { /* 旧宿主可能不认识这个可选服务 */ }
  const paths = injected ?? resolveStudioPaths()
  const { home = userHome(), systemsDir: SYSTEMS_DIR, refsDir: REFS_DIR } = paths
  const fileStore = createSessionStore(paths.storeFile)
  const disabledStore = createDisabledStore(paths.disabledDir, log)
  const toggleFields = sid => {
    const { enabled, source } = disabledStore.statusOf(sid)
    return { enabled, enabledBy: source }
  }
  // 这些服务是可选的。Cordis 不允许直接读取未 inject 的服务，用 get 兼容旧版。
  const service = name => ctx.get?.(name) ?? (Object.hasOwn(ctx, name) ? ctx[name] : undefined)
  // Only the independent host supplies a request-local workspace. Cordis keeps
  // its existing library and port ownership semantics.
  const standalone = paths.mode === 'standalone' ? service('standaloneScope') : null
  const resolveSessionPreset = session => {
    const presets = service('agentPresets')
    return presets?.presetForSession?.(session) ?? session.header?.agentPreset ?? presets?.defaultId ?? null
  }
  const applyPreset = (id, preset) => {
    disabledStore.stampDefault(id, preset === 'design' || studio.defaultOn > 0)
  }
  const isStarted = session => {
    const boundary = service('agents')?.turnBoundaryOf?.(session)
    return boundary ? boundary.lastTurn !== 0 || boundary.openTurnStartSeq !== null
      : Boolean(session.events?.length || session.seq || session.firstLiveSeq)
  }
  const canReapplyDefault = session => {
    if (!session?.id || session.header?.parentSession || session.header?.isSeeded || (session.inheritedEventCount ?? 0) > 0) return false
    return !isStarted(session)
  }
  // 设计专用模型（#68）。算做设计的：设计模式的对话、用户亲手打开「设计台」的对话、AI 真的开始做设计的对话。
  // 「新会话默认启用设计台」带开的、只放了草稿的，没开始做之前不算：多半在写代码，不该悄悄花用户的 API
  const designModel = createDesignModel({
    file: path.join(path.dirname(paths.settingsFile), 'dsh-design-studio-model.json'),
    dir: path.join(path.dirname(paths.settingsFile), 'dsh-design-studio-model'),
    write: (file, data) => atomicWrite(file, data, 0o600), lock: withFileLock, service, fresh: canReapplyDefault, log,
    counts: (session, preset = resolveSessionPreset(session)) => {
      const { enabled, source, draft } = disabledStore.statusOf(session.id)
      if (!enabled) return ''
      if (preset === 'design' || (source === 'manual' && !draft)) return 'yes'
      // 从设计对话分出来的没有自己的开关记录：带过来的模型先留着，关掉时再一起换回去
      return source === 'implicit' && (session.header?.isSeeded || (session.inheritedEventCount ?? 0) > 0) ? 'keep' : ''
    },
  })
  /** AI 开始做设计：从这时起和亲手打开的一样。默认带开的只认打开这个功能以后新开的对话 */
  const designBegan = (session) => {
    const { id, header } = session
    if (disabledStore.settle(id, !header?.parentSession && resolveSessionPreset(session) !== 'design' && designModel.covers(session))) queueMicrotask(() => void designModel.sync(id, 'asked')) // 对话记录正在写这一条，写完再换
  }
  // session/created 同样会在恢复会话时发出。监听器同步抛错会让 DSH 撤销整次创建。
  const stampSession = (session, mounted = false) => {
    try {
      const id = session?.id
      if (!id) return
      const { source } = disabledStore.observe(id)
      // 磁盘上已有默认标记的空白会话（重启复用或主插件晚于 default-on 挂载）跟随当前默认值重算。
      if (source === 'default' && canReapplyDefault(session)) return applyPreset(id, resolveSessionPreset(session))
      if (source !== 'implicit') return
      const header = session.header || {}
      const inherited = session.inheritedEventCount ?? 0
      // 新分支从继承前缀末尾开始，恢复的会话则从完整旧日志末尾开始。
      if (session.firstLifecycleSeq > inherited) return
      // 0.2.2 恢复空日志也会补 session/end-seed。新建普通会话在创建回调时尚无任何事件。
      if (!mounted && !header.isSeeded && session.firstLifecycleSeq === 0 && session.seq > 0) return
      // 启动时已挂载、或旧版缺少生命周期信息时，保守地只补最近一分钟的新会话。
      if ((mounted || session.firstLifecycleSeq == null) && Date.now() - header.createdAt > 60_000) return
      if (isStarted(session) && !header.isSeeded && !inherited) return
      if (header.parentSession) {
        if (!disabledStore.isEnabled(header.parentSession)) disabledStore.stampDefault(id, false)
        return
      }
      // DSH 的独立 fork 只有继承前缀，没有父 ID，不用普通新会话的默认值覆盖它。
      if (header.isSeeded || inherited > 0) return
      applyPreset(id, resolveSessionPreset(session))
    } catch (e) { log(e) }
  }
  // DSH 会直接复用已挂载的空白会话。已有默认标记的会话无需再按创建时间推断新旧。
  const restampBlank = () => {
    try {
      for (const session of service('sessions')?.list?.() ?? []) {
        try {
          if (!canReapplyDefault(session) || disabledStore.statusOf(session.id).source !== 'default') continue
          applyPreset(session.id, resolveSessionPreset(session))
        } catch (e) { log(e) } // 单个会话写入失败不影响其余会话
      }
    } catch (e) { log(e) }
  }
  if (typeof ctx.on === 'function') {
    ctx.on('session/created', stampSession)
    ctx.on('session/disposed', session => { disabledStore.forget(session?.id); designModel.forget(session?.id) })
    ctx.on('agent-preset/selected', (id, preset) => {
      try {
        // 恢复旧会话和创建子代理也可能追加预设事件，保留旧状态和继承的选择。
        const session = service('sessions')?.get?.(id)
        if (session && !canReapplyDefault(session)) return
        if (disabledStore.statusOf(id).source !== 'default') return
        applyPreset(id, preset)
      } catch (e) { log(e) } finally { void designModel.sync(id, 'created', { preset }) } // 开关定下来以后再看模型
    })
    // 新对话的第一步开始前就换好。在子代理自己的作用域里发，所以要 global 才收得到
    ctx.on('agent/created', async (payload) => { const id = payload?.agent?.session?.id; if (id) await designModel.sync(id) }, { global: true })
    // 一轮开始、读模型之前：别的 DSH 窗口可能已经关掉了这个功能。这里不能等，要换回去就当场换
    ctx.on('agent/status', (payload) => {
      try { if (payload?.status === 'running') designModel.align(payload.agent?.session?.id) } catch (e) { log(e) }
    }, { global: true })
  }
  ctx.effect(() => {
    studio.isEnabled = disabledStore.isEnabled
    studio.setEnabled = disabledStore.setEnabled
    studio.restampBlank = restampBlank
    try {
      for (const session of service('sessions')?.list?.() ?? []) stampSession(session, true)
      for (const agent of service('agents')?.list?.() ?? []) if (agent.session) void designModel.sync(agent.session.id) // 插件比对话晚挂上
    } catch (e) { log(e) }
    return () => {
      if (studio.isEnabled === disabledStore.isEnabled) studio.isEnabled = () => true
      if (studio.setEnabled === disabledStore.setEnabled) studio.setEnabled = null
      if (studio.restampBlank === restampBlank) studio.restampBlank = null
    }
  }, 'dsh-design-studio: session toggle')
  const previewPorts = new Set()
  let tracker = null
  let revokeMovedShares = () => {}
  let reaches
  const library = createLibrary({ dir: paths.libraryDir, home, log, beforeMove: (work, to) => history.validateMove({ root: work.dir, designId: work.designId }, to, work.scope) })
  if (standalone) {
    const { list, get, resolveTarget } = library
    // An opaque workId must enforce the same boundary as a direct file path.
    // Installed design systems live in the shared library of the user, never in a workspace.
    const includes = work => standalone.includesWork(work) || work.kind === 'system' && within(work.dir, SYSTEMS_DIR)
    reaches = dir => !!dir && (includes({ dir }) || within(dir, SYSTEMS_DIR))
    library.list = () => list().filter(includes)
    library.get = dir => {
      const work = get(dir)
      return work && includes(work) ? work : null
    }
    library.resolveTarget = (input, opts) => {
      standalone.checkTarget(input)
      const resolved = resolveTarget(input, opts)
      standalone.checkTarget(resolved)
      return resolved
    }
  }
  const history = createHistory({ base: paths.historyDir, log, findDesign: root => library.get(root)?.designId })
  // 设计市场：目录和批次包从 npm 镜像来，验过签名、逐个文件核对过才用；市场上的页面原样预览时也加硬规矩
  const seedDir = fileURLToPath(new URL('../gallery-seed', import.meta.url))
  // 「设计库不联网」那行开着：市场不访问任何网址
  const market = createMarket({ cacheDir: paths.galleryCache, stateDir: paths.libraryDir, version: VERSION, log, seedDir: fs.existsSync(path.join(seedDir, 'index.json')) ? seedDir : '', online: () => studio.offline === 0 })
  /**
   * 2.0 项目规矩是不是别人写的（这套设计导入时包里带的、原样没改；市场里还没装、正在看的）：
   * 右侧栏的提示和给模型的通知都用它。没有规矩时也要调（旧版本装的设计第一次看到时记一笔）；判断出错时按别人写的算
   */
  const rulesForeign = (root, text) => {
    try {
      const buf = text ? Buffer.from(text, 'utf8') : null
      const own = library.rulesFromPackage(root, buf)
      return !!text && (own || market.isStaging(root))
    } catch (e) { log(e); return !!text }
  }
  const drafts = createDrafts({ log }) // 正在写的页面（边写边看）：tracker 往里推，预览服务器往外吐
  const thumbDirs = createDirRevs() // 画布缩略图（issue #17）：各目录的资源修订号，预览服务器报改动时更新
  const hub = createHub({
    log,
    fixedPool: !!standalone,
    history,
    drafts,
    skipAnnots: () => studio.annotations > 0, // 业务标注开着时这个文件只给右侧栏看，改了不刷新页面
    fontFile: (id) => (studio.fonts ? studio.fonts.cached(id) : null), // 字体库（#31）：面板里试字体时页面从这里拿（还没存进设计）
    strict: { html: (buf) => library.strictHtml(buf) || market.strictHtml(buf), root: (dir) => library.strictRoot(dir) || market.isStaging(dir), versions: (dir) => library.strictVersions(dir) },
    // 桌面版的 dsh-app://app 是默认就认的；这里补上 DSH 网页端的地址，和 DSH 配置里声明的对外地址（反向代理 / 域名）
    parents: () => {
      let own = []
      try { own = webOrigins(ctx.webServer.getOrigin()) } catch { own = [] }
      const conn = connectionOf(ctx)
      return [...own, ...trustedOrigins(conn && conn.trustedHosts)]
    },
    onChange: (key, file, files) => {
      if (!key.startsWith('file:')) return
      dropBundlesOf(key.slice(5))
      thumbDirs.touched(key.slice(5)) // 先于 tracker：页面看到改动再来要缩略图时，目录的修订号已经变了
      if (tracker) tracker.changed(key.slice(5), files)
    },
    onWatch: (key) => { if (key.startsWith('file:')) thumbDirs.watched(key.slice(5)) },
    onUnwatch: (key) => { if (key.startsWith('file:')) thumbDirs.unwatched(key.slice(5)) },
  })
  const open = async (target, opts) => {
    try {
      if (standalone) {
        opts = { ...opts, sessionScope: standalone.scopeFor() }
        if (target.kind === 'proxy') {
          if (hub.ownsPort(target.port) || target.port === Number(ownHost(ctx).split(':')[1])) throw Error('不能代理设计台自己的端口')
        } else {
          // Verified materials and pictures of a built project are the plugin's own, outside of every workspace.
          const own = market.isStaging(target.root) || within(target.root, SHOT_DIR)
          opts = { ...opts, boundRoot: own ? fs.realpathSync(target.root) : standalone.resolve(target.root) }
        }
      }
      const r = await hub.open(target, opts)
      previewPorts.add(Number(new URL(r.origin).port))
      return r
    } finally {
      for (const port of previewPorts) if (!hub.alive('http://127.0.0.1:' + port)) previewPorts.delete(port)
    }
  }
  const proxyRoot = (cwd, port) => path.join(path.dirname(paths.storeFile), 'dev-pages', crypto.createHash('sha256').update(JSON.stringify([cwd, port])).digest('hex'))
  const sameDir = (a, b) => !!a && !!b && within(a, b) && within(b, a)
  const loginOwner = new Map() // 端口 → { id, dir }：最近是哪个会话、哪个项目在看它
  const beforeAt = new Map() // 会话 → 用户点「把现在当改前」的那一刻（没点过就从页面打开算，见 tracker 的 openedAt）
  const pickedProjects = new Map() // 会话 → 「改现有项目」里挑的文件夹（可能不在工作区里）
  /**
   * 这个端口上的登录状态从现在起算 id 这个会话、dir 这个项目的；原来是别的项目的就清掉。
   * 会话开在家目录、又没挑过项目：说不出是哪个项目，换了会话就当换了项目（清掉也只是等右侧栏再交一次）。
   * 还是那个会话、只是这会儿才知道它开在哪：没换
   */
  function claimLogin(port, id, dir) {
    const scope = standalone?.scopeFor(id)
    const key = scope || port
    const was = loginOwner.get(key)
    if (was && (was.port !== port || (was.id === id ? !!was.dir && !sameDir(was.dir, dir) : dir === home || !sameDir(was.dir, dir)))) {
      hub.forgetLogin(was.port, true, scope)
    }
    loginOwner.set(key, { id, dir, port })
  }
  const bootedAt = Date.now()
  const remember = (map, session, value) => {
    map.delete(session)
    map.set(session, value)
    while (map.size > 50) map.delete(map.keys().next().value)
  }
  tracker = createTracker({
    open,
    proxyRoot,
    watchTag: (root) => thumbDirs.tag(root),
    drafts,
    log,
    history,
    home,
    transactionBase: paths.transactionsDir,
    sharedRootLocksDir: paths.sharedRootLocksDir,
    resolveDesign: library.resolveTarget,
    // 记会话的同时，在做的设计目录补进「我的作品」
    store: { load: fileStore.load, update: merge => {
      revokeMovedShares()
      const data = fileStore.update(merge)
      try { library.sync(data) } catch (e) { log(e) }
      return data
    } },
    alive: hub.alive,
    // 登录状态跟着项目走：同一个端口换了个项目、没有会话再开着它，就清掉（见 dev-login.js）
    onTarget: (id, target) => {
      standalone?.onTarget?.(id, target)
      if (target?.kind === 'proxy') claimLogin(target.port, id, pickedProjects.get(id) || tracker.cwdOf(id, '') || '')
      if (standalone) {
        const scope = standalone.scopeFor(id)
        const was = loginOwner.get(scope)
        if (was && target?.kind !== 'proxy') {
          hub.forgetLogin(was.port, true, scope)
          loginOwner.delete(scope)
        }
        return
      }
      const used = tracker.proxyPorts()
      for (const port of [...loginOwner.keys()]) if (!used.has(port)) { hub.forgetLogin(port, true); loginOwner.delete(port) }
    },
    autoOpen: (sid) => studio.autoOpen > 0 && disabledStore.isEnabled(sid),
    // 装好的别人的设计系统退回旧版：退回来的页面先记成别人做的（预览照样加规矩）
    beforeRestore: library.stagePast,
    onWrite: (target) => promoteDesign(target),
    trust: () => { try { return library.trustRev() } catch (e) { log(e); return '' } },
    skipPorts: () => {
      const s = new Set(previewPorts)
      const own = ownHost(ctx).split(':')[1]
      if (own) s.add(Number(own))
      return s
    },
  })
  ctx.effect(() => () => { drafts.clear(); hub.closeAll(); previewPorts.clear() }, 'dsh-design-studio: preview servers')
  const pendingRenders = new Map()
  function queueRender(id, root, args, prompt) {
    // Pending prompts belong to this plugin instance and to the design that created them.
    for (const [key, old] of pendingRenders) if (old.expires <= Date.now()) pendingRenders.delete(key)
    pendingRenders.set(id, { id: crypto.randomUUID(), root, args, prompt, expires: Date.now() + 10 * 60000 })
  }
  function renderFor(id, root) {
    const pending = pendingRenders.get(id)
    if (pending?.root === root && pending.expires > Date.now()) return pending
    pendingRenders.delete(id)
    return null
  }
  const implStore = createImpl({ file: paths.implFile, log }) // 「和做出来的比」：每屏对应的页面地址、上次比对的分数
  ctx.effect(() => {
    studio.tracker = tracker
    studio.paths = paths
    bindToolPaths(paths)
    studio.collectNotices = collectNotices
    studio.log = log
    studio.market = market
    const iconIndex = loadIconIndex()
    const iconBuiltin = loadBuiltinIcons()
    const icons = iconIndex ? createIcons({ market, cacheDir: paths.iconsCache, index: iconIndex, builtin: iconBuiltin, log }) : null
    studio.icons = icons
    const photoIndex = loadPhotoIndex()
    const photos = photoIndex ? createPhotos({ market, cacheDir: paths.photosCache, index: photoIndex, log }) : null
    studio.photos = photos
    const materialIndex = loadMaterialIndex()
    const materials = materialIndex ? createMaterials({ market, cacheDir: paths.materialsCache, index: materialIndex, log }) : null
    studio.materials = materials
    const fontIndex = loadFontIndex()
    const fonts = fontIndex ? createFonts({ market, cacheDir: paths.fontsCache, index: fontIndex, log }) : null
    studio.fonts = fonts
    studio.queueRender = queueRender
    studio.workspaceOf = dshCwd
    studio.sessionCwd = sessionCwd
    studio.impl = implStore
    studio.openPreview = open
    studio.loginFor = hub.loginFor
    if (standalone) {
      studio.sessionScope = standalone.scopeFor
      standalone.previewOrigins = hub.previewOrigins
      standalone.previewAlive = hub.alive
    }
    return () => {
      if (studio.impl === implStore) { implStore.flush(); studio.impl = null }
      if (studio.openPreview === open) studio.openPreview = null
      if (studio.loginFor === hub.loginFor) studio.loginFor = null
      if (standalone && studio.sessionScope === standalone.scopeFor) delete studio.sessionScope
      if (studio.tracker === tracker) {
        studio.tracker = null
        studio.paths = null
        bindToolPaths()
        studio.collectNotices = null
        studio.log = () => {}
      }
      if (studio.market === market) { market.abort(); studio.market = null }
      if (studio.icons === icons) studio.icons = null
      if (studio.photos === photos) studio.photos = null
      if (studio.materials === materials) studio.materials = null
      if (studio.fonts === fonts) studio.fonts = null
      if (studio.sessionCwd === sessionCwd) { studio.queueRender = null; pendingRenders.clear(); studio.workspaceOf = null; studio.sessionCwd = null }
    }
  }, 'dsh-design-studio: tracker')
  // check_design / look_design 用的无头浏览器：用到时才开，闲置自己关，这一行停用时关掉；支持自定义路径免重启切换（#40）
  ctx.effect(() => {
    const browser = createBrowser({ home, custom: loadStudioSettings(paths.settingsFile).browserPath, log })
    if (standalone) {
      const { withPage } = browser
      browser.withPage = async (opts, run) => withPage({ ...opts, url: hub.browserUrl(opts.url, standalone.scopeFor) }, run)
    }
    studio.browser = browser
    return () => {
      browser.destroy()
      if (studio.browser === browser) studio.browser = null
    }
  }, 'dsh-design-studio: headless browser')
  const phone = createPhone({
    upstream: (session) => tracker.snapshot(session).origin || '',
    pass: (session) => hub.passFor(tracker.stateOf(session)),
    targetKey: (session) => tracker.stateOf(session).target?.targetKey || '',
    log,
  })
  ctx.effect(() => () => phone.stopAll(), 'dsh-design-studio: phone links')
  // 公网链接（#27）：只放整套 HTML 演示，每次有人打开按现在的文件打包（文件没改就用上次的）
  const pub = createPublicShare({
    paths,
    build: (p) => {
      const { pack, files } = packDesign(p.target || p.root, 0, p)
      return { html: pack.html, deps: files }
    },
    // 这个会话换了设计（或关了）：关掉，别把不在眼前的设计一直开在公网上（插件自己每 5 秒看一眼，不靠右侧栏开着）
    alive: (session, p) => {
      const t = tracker.stateOf(session).target
      return t?.kind === 'file' && t.targetKey === p.targetKey && t.root === p.root && (t.directory || t.file === p.file)
    },
    log,
  })
  // 所有切换（界面、模型、自动预览）都由 tracker 提交后保存；在这里撤销旧分享。
  revokeMovedShares = () => { phone.revokeMoved(); pub.revokeMoved() }
  ctx.effect(() => () => { pub.stopAll(); pub.cancelTool() }, 'dsh-design-studio: public links')

  // ── 接口 ──────────────────────────────────────────────────────────────────

  function admit(req, res, ownerOnly = false) {
    const peer = req[ADMITTED]
    if (peer) {
      // DSH 的 WebServer 准入已经验过登录与来源（见 ADMITTED 的说明）；设计台只给「主人」用：别的身份（以后 DSH 加的访客之类）一律不让进
      if (peer.principal && peer.principal.kind === 'owner') return true
      json(res, 403, { error: 'forbidden' })
      return false
    }
    const conn = connectionOf(ctx)
    if (conn) {
      const rejected = conn.requestRejection(req)
      if (rejected) {
        json(res, rejected, { error: rejected === 401 ? 'unauthorized' : 'forbidden' })
        return false
      }
      return true
    }
    if (ownerOnly || !LOOPBACK.has(req.socket.remoteAddress) || !fenceOk(req, ownHost(ctx))) {
      json(res, 403, { error: 'forbidden' })
      return false
    }
    return true
  }

  // ── 模型调 check_design：轮询里带上 checkReq，右侧栏量完 POST /api/check 交回来；右侧栏没开就等到超时 ──
  const checks = new Map()
  let checkSeq = 0
  function requestCheck(session, ms = CHECK_WAIT) {
    const had = checks.get(session)
    if (had) return had.promise
    const c = { id: `c${++checkSeq}-${Date.now().toString(36)}` }
    c.promise = new Promise((resolve) => {
      c.done = (r) => {
        clearTimeout(c.timer)
        if (checks.get(session) === c) checks.delete(session)
        resolve(r)
      }
      c.timer = setTimeout(() => {
        if (c.fallback) return c.done(c.fallback)
        // #44：按最近是否仍有真实展开的侧栏面板在线区分「侧栏没开 / 已关」和「侧栏仍开着但 30 秒超时」
        const open = sidebarOnline(session)
        c.done(open ? { timedOut: true, sidebarOpen: true, measured: 0, text: '', error: '' } : null)
      }, ms)
    })
    checks.set(session, c)
    return c.promise
  }
  ctx.effect(() => {
    studio.check = requestCheck
    return () => {
      if (studio.check === requestCheck) studio.check = null
      for (const c of [...checks.values()]) c.done(null)
    }
  }, 'dsh-design-studio: check')

  // ── 无头浏览器不可用时 look_design 降级复用右侧栏已渲染预览抓图（#41）：轮询带 lookReq，右侧栏 POST /api/look 回传 JPEG ──
  const looks = new Map()
  const lastPollAt = new Map() // session → Map<clientId, timestamp>：按客户端独立记心跳，单个侧栏收起立即清掉它自己，不影响同会话别处开着的侧栏
  let lookSeq = 0
  let lookDead = false
  function sidebarOnline(session) {
    const m = lastPollAt.get(session)
    if (!m) return false
    const now = Date.now()
    for (const [k, ts] of m) if (now - ts > LOOK_POLL_TTL) m.delete(k)
    if (!m.size) { lastPollAt.delete(session); return false }
    return true
  }
  function cancelLooks(session) {
    const queue = looks.get(session)
    looks.delete(session)
    lastPollAt.delete(session)
    for (const lk of [...(queue || [])]) lk.done(null)
  }
  function requestLook(session, opts = {}, ms = LOOK_WAIT) {
    if (lookDead || !sidebarOnline(session)) return Promise.resolve(null)
    const screens = Array.isArray(opts.screens) ? opts.screens.map(String).filter(Boolean).slice(0, 4) : []
    const full = !!opts.full
    const dark = !!opts.dark
    const targetKey = String(opts.targetKey ?? tracker.snapshot(session).targetKey ?? '')
    const sig = JSON.stringify([targetKey, full, dark, screens])
    const queue = looks.get(session) || []
    const had = queue.find((lk) => lk.sig === sig)
    if (had) return had.promise
    const lk = { id: `l${++lookSeq}-${Date.now().toString(36)}`, screens, full, dark, targetKey, sig }
    lk.promise = new Promise((resolve) => {
      lk.done = (r) => {
        clearTimeout(lk.timer)
        clearTimeout(lk.fallbackTimer)
        const i = queue.indexOf(lk)
        if (i >= 0) queue.splice(i, 1)
        if (!queue.length && looks.get(session) === queue) looks.delete(session)
        resolve(r)
      }
      lk.timer = setTimeout(() => {
        const saved = lk.fallback
        if (!saved?.shots.some((s) => s.jpg)) return lk.done(saved || null)
        if (String(tracker.snapshot(session).targetKey || '') !== lk.targetKey) {
          return lk.done({ shots: [], error: '预览的设计已切换，本次抓图已作废' })
        }
        const byKey = new Map(saved.shots.map((s) => [s.key, s]))
        const shots = screens.length ? screens.map((key) => byKey.get(key.slice(0, 200)) || {
          key, error: '截图超时，未在时限内完成',
        }) : saved.shots
        lk.done({ ...saved, shots })
      }, ms)
    })
    queue.push(lk)
    looks.set(session, queue)
    return lk.promise
  }
  ctx.effect(() => {
    studio.look = requestLook
    return () => {
      lookDead = true
      if (studio.look === requestLook) studio.look = null
      for (const session of looks.keys()) cancelLooks(session)
      lastPollAt.clear()
    }
  }, 'dsh-design-studio: look fallback')

  /** 业务标注：开关开着才有这些键（null = 还没有文件）。签名没变就不再传一遍（一份可能上百 KB，轮询很勤） */
  function annotsField(session, an = '', fx = '') {
    const t = tracker.stateOf(session).target
    if (!(studio.annotations > 0) || !t || t.kind !== 'file') return {}
    let annotations = null
    let fixNotes = null
    try {
      const r = readAnnotations(t.root)
      annotations = r && an && r.sig === an ? { sig: r.sig, same: true } : r
    } catch (e) { log(e) }
    try {
      const r = readFixNotes(t.root)
      fixNotes = r && fx && r.sig === fx ? { sig: r.sig, same: true } : r
    } catch (e) { log(e) }
    return { annotations, fixNotes }
  }

  const workLocation = t => t?.kind === 'file' ? (t.directory ? t.root : t.file || t.root) : ''

  function promoteDesign(target) {
    const location = workLocation(target)
    if (location) { try { library.promote(location) } catch (e) { log(e) } }
  }

  function promoteEdit(result) {
    if (result.ok && result.change) promoteDesign(result.state?.target)
    return result
  }

  function state(req, res) {
    if (!admit(req, res)) return
    const query = new URL(req.url, 'http://x').searchParams
    const session = query.get('session') || ''
    const fromPanel = query.get('panel') !== '0'
    const cid = String(query.get('cid') || '_default').slice(0, 32)
    if (!lookDead && req.method === 'GET' && session && session.length <= SESSION_ID_MAX) {
      if (fromPanel) {
        let m = lastPollAt.get(session)
        if (!m) { m = new Map(); lastPollAt.set(session, m) }
        m.delete(cid)
        m.set(cid, Date.now())
        if (m.size > 32) m.delete(m.keys().next().value)
        if (lastPollAt.size > 1000) lastPollAt.delete(lastPollAt.keys().next().value)
      } else {
        const m = lastPollAt.get(session)
        if (m) m.delete(cid)
        if (!sidebarOnline(session)) {
          // 清理其他窗口过期心跳后若已无在线侧栏：立刻结算还在等着的 look_design（有中途图交中途图，没有返 null），不等 60 秒
          const q = looks.get(session)
          if (q && q.length) {
            looks.delete(session)
            for (const lk of [...q]) lk.done(lk.fallback || null)
          }
        }
      }
    }
    const ph = phone.status(session)
    const c = fromPanel ? checks.get(session) : null
    const brInfo = studio.browser && typeof studio.browser.info === 'function' ? studio.browser.info() : { available: !!(studio.browser && studio.browser.available()), source: 'none' }
    // 调节滑块：tweaks.json 改了（模型写的 / 写回的）右侧栏跟着变
    const t = tracker.stateOf(session).target
    let tweaks = null
    if (t?.directory) { try { tweaks = readTweaks(t.root) } catch (e) { log(e) } }
    const snap = tracker.snapshot(session)
    if (fromPanel && snap.origin) hub.markViewed(snap.origin)
    let lk = fromPanel ? looks.get(session)?.[0] : null
    while (lk && (snap.targetKey || '') !== lk.targetKey) {
      lk.done({ shots: [], error: '预览的设计已切换，本次抓图已作废' })
      lk = looks.get(session)?.[0]
    }
    const pending = renderFor(session, implRoot(snap))
    const location = workLocation(snap.target)
    let trial = false
    if (location) { try { trial = Boolean(library.get(location)?.trial) } catch (e) { log(e) } }
    json(res, 200, { ...snap, ...stateSaveLocation(session), ...toggleFields(session), trial, ...(pending ? { renderRequest: { id: pending.id, dir: pending.prompt.dir, commands: pending.prompt.commands } } : {}), impl: implStore.list(implRoot(snap)), strict: strictScreens(snap), phone: { on: ph.on, seen: ph.seen || 0 }, pub: pub.status(session, { brief: true }), tweaks, browser: { available: !!brInfo.available, source: brInfo.source || 'none' }, ...annotsField(session, query.get('an'), query.get('fx')), ...(c ? { checkReq: c.id } : {}), ...(lk ? { lookReq: { id: lk.id, screens: lk.screens, full: lk.full, dark: lk.dark, targetKey: lk.targetKey } } : {}) })
  }

  async function toggleRoute(req, res) {
    if (!admit(req, res)) return
    if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'method not allowed' })
    let body
    try { body = await readBody(req) } catch (e) { return json(res, 400, { ok: false, error: e.message }) }
    const session = typeof body?.session === 'string' ? body.session.trim() : ''
    if (!session || session.length > SESSION_ID_MAX) return json(res, 400, { ok: false, error: 'invalid session' })
    if (typeof body.enabled !== 'boolean') return json(res, 400, { ok: false, error: 'enabled must be boolean' })
    try {
      const enabled = disabledStore.setEnabled(session, body.enabled, body.draft)
      if (body.draft !== true) await designModel.sync(session, 'asked') // 只是放草稿，不算他要换
      json(res, 200, { ok: true, enabled, enabledBy: 'manual' })
    } catch (e) {
      log(e)
      json(res, 500, { ok: false, error: 'persist failed' })
    }
  }

  /** 正在看的几屏里，哪些是别人做的、没改过的（地址列表）：右侧栏给它们的 iframe 加沙盒、不给剪贴板 */
  const strictCache = new Map() // 文件 → { sig, strict }
  function strictScreens(snap) {
    const t = snap.target
    if (!t || t.kind !== 'file' || !Array.isArray(snap.screens)) return []
    const out = []
    const files = new Set([...snap.screens.map((s) => s.key), snap.focus].filter(Boolean))
    let librarySig = ''
    if (files.size) {
      try { librarySig = library.trustRev() } catch {
        // 作品索引读不出来，不能沿用旧的普通预览许可。
        return [...files].map(key => `${snap.origin}/${encodeURIComponent(key)}`)
      }
    }
    for (const key of files) {
      const file = path.join(t.root, key)
      let st
      try { st = fs.statSync(file) } catch { continue }
      const sig = `${st.mtimeMs}:${st.size}:${librarySig}`
      let hit = strictCache.get(file)
      if (!hit || hit.sig !== sig) {
        let strict = false
        try { strict = st.size <= 8 * 1024 * 1024 && library.strictHtml(fs.readFileSync(file)) } catch {
          out.push(`${snap.origin}/${encodeURIComponent(key)}`)
          continue
        }
        hit = { sig, strict }
        strictCache.set(file, hit)
        if (strictCache.size > 500) strictCache.delete(strictCache.keys().next().value)
      }
      if (hit.strict) out.push(`${snap.origin}/${encodeURIComponent(key)}`)
    }
    return out
  }

  /** 调节滑块写回文件：values = { id: 值 }；外观面板里直接改的设计变量：vars = { '--名字': 值 } */
  async function tweakRoute(req, res) {
    if (!admit(req, res)) return
    if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' })
    let body
    try { body = await readBody(req) } catch (e) { return json(res, 400, { error: e.message }) }
    const values = body.values && typeof body.values === 'object' && !Array.isArray(body.values) ? body.values : {}
    try {
      const vars = body.vars && typeof body.vars === 'object' && !Array.isArray(body.vars) ? body.vars : null
      const session = String(body.session || '')
      const want = String(body.root || '')
      const style = typeof body.label === 'string' ? body.label.replace(/[\x00-\x1f]/g, ' ').trim().slice(0, 30) : ''
      // 字体库（#31）：换成字体库的字体要先下载好、复制进设计的 dsh-fonts/（只往右侧栏正看着的这套设计里放）
      const lib = studio.fonts
      const picks = lib && vars ? [...new Set(Object.values(vars).map((v) => libFontOf(lib.index, v)).filter(Boolean))] : []
      if (picks.length) {
        const t = tracker.stateOf(session).target
        if (!t || t.kind !== 'file') return json(res, 200, { ok: false, reason: 'not-file' })
        if (t.root !== want) return json(res, 200, { ok: false, reason: 'moved' })
        try {
          await lib.ensure()
        } catch (e) {
          log(e)
          return json(res, 200, { ok: false, reason: e && e.code === 'off' ? 'font-off' : e && /^(link|EACCES|EPERM|EROFS|ENOTDIR|ENOSPC)$/.test(e.code || '') ? 'font-write' : 'font-net' })
        }
      }
      const r = tracker.editDir(session, (root) => {
        // 只在这次改了字体栈时才扫整套设计（只改颜色、拖滑块不用读一遍所有文件）
        const fontish = (v) => /["']/.test(String(v)) || /(?:^|,)\s*(?:serif|sans-serif|monospace|cursive|fantasy|system-ui|ui-[\w-]+)\s*(?:,|$)/i.test(String(v))
        const before = lib && vars && Object.values(vars).some(fontish) ? libFontsUsed(root, lib.index) : null
        const x = applyTweaks(root, values, vars, {
          where: body.where && typeof body.where === 'object' && !Array.isArray(body.where) ? body.where : undefined,
          beforeWrite: picks.length ? () => {
            try { lib.place(root, picks, pinRoots([root])) }
            catch (cause) { throw Object.assign(new Error('font placement failed', { cause }), { code: 'studioFontWrite' }) }
          } : undefined,
        })
        // 变量写进了哪些样式，那里的 @font-face 那段跟着变：选了字体库的加上；这次换走了、整套设计都不再写名字的去掉（别的不动）
        if (x.ok && x.files.length && lib) {
          const after = before ? libFontsUsed(root, lib.index) : null
          const drop = before && !before.partial && !after.partial ? [...before].filter((id) => !after.has(id)) : []
          x.files = [...new Set([...x.files, ...syncFonts(root, x.files, picks.map((f) => f.id), lib.index, { drop })])]
        }
        return x
        // 试穿风格「就用这个」（2.0）带着风格名：版本里写「换风格：温暖手作」，比一串变量名好认
      }, (x) => (style ? `换风格：${style}` : `调节：${x.changed.map((c) => `${c.label} ${c.to}`).join('、')}`).slice(0, 60), want, Number.isSafeInteger(body.expectedRev) ? body.expectedRev : undefined, { targetKey: body.targetKey, requestId: body.requestId })
      json(res, 200, promoteEdit(r))
    } catch (e) {
      if (e.code === 'studioFontWrite') {
        log(e.cause)
        return json(res, 200, { ok: false, reason: 'font-write' })
      }
      json(res, 500, { error: e.message })
    }
  }

  /**
   * 字体库（#31）：GET → 列表和下载状态，GET ?id=... → 已缓存的字体文件；
   * POST → 下载（第一次点字体库的字体时，好在页面上马上换给用户看）
   */
  async function fontsRoute(req, res) {
    if (!admit(req, res)) return
    const lib = studio.fonts
    if (req.method === 'GET') {
      const id = new URL(req.url, 'http://x').searchParams.get('id')
      if (id !== null) {
        const file = lib?.cached(id)
        if (!file) return json(res, 404, { error: 'no font' })
        // 核对缓存根目录、版本目录与文件本身都不是软链接，且先读进内存再回 200（失败干净回 404）
        let buf = null
        let fd = null
        try {
          const verDir = path.dirname(file)
          const cacheRoot = path.dirname(verDir)
          if (!fs.lstatSync(cacheRoot).isDirectory() || !fs.lstatSync(verDir).isDirectory() || !fs.lstatSync(file).isFile()) return json(res, 404, { error: 'no font' })
          const realRoot = fs.realpathSync(cacheRoot)
          const realVer = fs.realpathSync(verDir)
          const realFile = fs.realpathSync(file)
          if (path.dirname(realVer) !== realRoot || path.dirname(realFile) !== realVer) return json(res, 404, { error: 'no font' })
          const flags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0)
          fd = fs.openSync(file, flags)
          if (!fs.fstatSync(fd).isFile()) return json(res, 404, { error: 'no font' })
          buf = fs.readFileSync(fd)
        } catch {
          return json(res, 404, { error: 'no font' })
        } finally {
          if (fd !== null) try { fs.closeSync(fd) } catch { /* 已关 */ }
        }
        res.writeHead(200, { 'Content-Type': 'font/woff2', 'Content-Length': buf.length, 'Cache-Control': 'private, max-age=31536000, immutable' })
        res.end(buf)
        return
      }
    }
    if (!lib) return json(res, 200, { fonts: [], ready: false, none: true })
    if (req.method === 'POST') {
      try { await readBody(req) } catch (e) { return json(res, 400, { error: e.message }) }
      try {
        await lib.ensure()
      } catch (e) {
        return json(res, 200, { ok: false, reason: e && e.code === 'off' ? 'off' : 'net' })
      }
      return json(res, 200, { ok: true, ready: true })
    }
    const pv = fontPreviews || (fontPreviews = loadFontPreviews())
    json(res, 200, {
      ready: lib.ready(),
      size: lib.index.fonts.reduce((n, f) => n + f.size, 0),
      fonts: lib.index.fonts.map((f) => ({ id: f.id, family: f.family, zh: f.zh, en: f.en, cat: f.cat, lang: f.lang, nzh: f.nzh, nen: f.nen, size: f.size, stack: stackOf(f), weights: f.weights, pv: pv[f.id] || null })),
    })
  }
  let fontPreviews = null

  /** 「数据」面板的「存成初始数据」（#30）：POST { session, root, data, fp } → 写回 mock.json（记一版、告诉模型用户改了） */
  async function mockSaveRoute(req, res) {
    if (!admit(req, res)) return
    if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' })
    let body
    try { body = await readBody(req, MOCK_MAX + 64 * 1024) } catch (e) { return json(res, 400, { error: e.message }) }
    try {
      const r = tracker.editDir(String(body.session || ''), (root) => saveMock(root, body.data, typeof body.fp === 'string' ? body.fp : ''), () => '模拟数据：存成初始数据', String(body.root || ''), undefined, { targetKey: body.targetKey, requestId: body.requestId })
      json(res, 200, promoteEdit(r))
    } catch (e) {
      json(res, 500, { error: e.message })
    }
  }

  /** 页面便签的右侧栏手改：POST { session, targetKey, root, sig, annotations, requestId, label } → 写回 annotations.json（走版本、并发校验） */
  async function annSaveRoute(req, res) {
    if (!admit(req, res)) return
    if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' })
    let body
    try { body = await readBody(req, 2 * 1024 * 1024) } catch (e) { return json(res, 400, { error: e.message }) }
    try {
      const r = tracker.editDir(String(body.session || ''), (root) => saveAnnotations(root, body.annotations, typeof body.sig === 'string' ? body.sig : ''),
        () => String(body.label || '编辑页面便签').slice(0, 80), String(body.root || ''), undefined, { targetKey: body.targetKey, requestId: body.requestId, allowSingleFile: true })
      if (r && r.ok === false) {
        // 冲突时也把现在磁盘上的版本带回去：面板马上拿到新签名，用户确认后可以立刻基于最新版本重存。
        if (r.reason === 'changed') {
          const t = tracker.stateOf(String(body.session || '')).target
          if (t && t.kind === 'file') r.annotations = readAnnotations(t.root)
        }
        return json(res, 200, r)
      }
      const out = promoteEdit(r)
      if (out && out.ok) {
        const t = tracker.stateOf(String(body.session || '')).target
        if (t && t.kind === 'file') out.annotations = readAnnotations(t.root)
      }
      json(res, 200, out)
    } catch (e) {
      json(res, 500, { error: e.message })
    }
  }

  /** 修复便签的手改 / 发给 AI / 标记已修复：POST { session, targetKey, root, sig, fixNotes, requestId, label } → 写回 fix-notes.json */
  async function fixSaveRoute(req, res) {
    if (!admit(req, res)) return
    if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' })
    let body
    try { body = await readBody(req, 2 * 1024 * 1024) } catch (e) { return json(res, 400, { error: e.message }) }
    try {
      const r = tracker.editDir(String(body.session || ''), (root) => saveFixNotes(root, body.fixNotes, typeof body.sig === 'string' ? body.sig : ''),
        () => String(body.label || '编辑修复便签').slice(0, 80), String(body.root || ''), undefined, { targetKey: body.targetKey, requestId: body.requestId, allowSingleFile: true })
      if (r && r.ok === false) {
        if (r.reason === 'changed') {
          const t = tracker.stateOf(String(body.session || '')).target
          if (t && t.kind === 'file') r.fixNotes = readFixNotes(t.root)
        }
        return json(res, 200, r)
      }
      const out = promoteEdit(r)
      if (out && out.ok) {
        const t = tracker.stateOf(String(body.session || '')).target
        if (t && t.kind === 'file') out.fixNotes = readFixNotes(t.root)
      }
      json(res, 200, out)
    } catch (e) {
      json(res, 500, { error: e.message })
    }
  }

  // ── 和做出来的比（#25）────────────────────────────────────────────────────

  /** 这个会话正在看的设计里有这一屏：{ snap, root }，没有给 null */
  const implScreen = (session, key) => {
    const snap = tracker.snapshot(session)
    const root = implRoot(snap)
    if (!root || !key || !(snap.screens || []).some((x) => x.key === key)) return null
    return { snap, root }
  }
  /** 填的本地文件就是设计稿里的某一屏（拿设计稿和自己比） */

  /**
   * POST { session, screen, url?, whole? } → { url, live, rec }
   * 填了地址（或改了整屏 / 只比槽位）先记下；再按记着的地址开一个预览服务器（开发服务器走代理、热更新照常；本地 HTML 按目录开），
   * 页面里注入设计台脚本（两边滚动同步）。地址只认本机的，不能是设计稿自己
   */
  async function implRoute(req, res) {
    if (!admit(req, res)) return
    if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' })
    let body
    try { body = await readBody(req) } catch (e) { return json(res, 400, { error: e.message }) }
    const session = String(body.session || '')
    const key = String(body.screen || '')
    const at = implScreen(session, key)
    if (!at) return json(res, 404, { error: 'no-screen' })
    let rec = implStore.get(at.root, key)
    let url = rec ? rec.url : ''
    // 相对路径按会话目录算（新会话也问 DSH 要，和「打开本地设计」一样）；本地 HTML 的预览根也不出会话目录
    // 用户填的：按 DSH 里这个会话的目录算（模型可能在子目录跑过工具，记着的不一定是会话目录）
    let cwd = ''
    try { cwd = await dshCwd(session) } catch { cwd = '' }
    if (!cwd) cwd = tracker.cwdOf(session)
    if (typeof body.url === 'string' && body.url.trim()) {
      try { url = implUrl(body.url.trim().slice(0, 2000), cwd, designFor(session).kind) } catch (e) { return json(res, 400, { error: 'bad-url', msg: e.message }) }
    }
    if (!url) return json(res, 404, { error: 'no-url' })
    let u = null
    try { u = new URL(url) } catch { /* 记录文件被手改坏了 */ }
    if (!u || !/^(https?|file):$/.test(u.protocol)) return json(res, 400, { error: 'bad-url', msg: '' })
    const port = Number(u.port || (u.protocol === 'https:' ? 443 : 80))
    // 设计稿自己（预览地址、或设计目录里的那几屏文件）、设计台别的预览页、DSH 自己的网页：都不是做出来的项目
    const own = Number(ownHost(ctx).split(':')[1]) || 0
    if ((at.snap.origin && url.startsWith(at.snap.origin + '/')) || (u.protocol !== 'file:' && (previewPorts.has(port) || port === own)) || isDesignFile(at, u)) return json(res, 400, { error: 'self' })
    if (u.protocol === 'https:') return json(res, 400, { error: 'https' }) // 代理只会接 http 的开发服务器
    const before = rec // 换地址前的记录：补图时只有同一个地址才沿用上次比的设置
    if (url !== (rec && rec.url) || (typeof body.whole === 'boolean' && body.whole !== (rec && rec.whole))) {
      rec = implStore.set(at.root, key, { url, by: 'user', ...(typeof body.whole === 'boolean' ? { whole: body.whole } : {}) })
    }
    let live
    try {
      const dir = u.protocol === 'file:' ? fileURLToPath(u) : ''
      if (dir && fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory()) {
        // LVGL / QML 工程：右侧栏看的是最近一次在电脑上出的图；还没出过就现在出一张（顺便比一次）
        await projectDirectory(dir, await dshCwd(session))
        const state = String(body.state || '')
        let img = rec && rec.url === url && (rec.state || '') === state && rec.img && fs.existsSync(rec.img) ? rec.img : ''
        if (!img) {
          const again = implRefill(before, url, key, state)
          const out = await runCompare(session, again.args, { panel: true, ticket: body.ticket })
          if (out.prompt) return json(res, 200, { url, prompt: out.prompt })
          if (!out.r || !out.rendered) return json(res, 500, { error: 'open', msg: String(out.text || '').slice(0, 600) })
          if (implRoot(tracker.snapshot(session)) !== at.root || implStore.get(at.root, key)?.url !== url) return json(res, 409, { error: 'stale' })
          rec = keepImpl(session, out, again.by, again.sizeGiven) || rec
          img = out.rendered.file
        }
        const r = await open({ kind: 'file', root: path.dirname(img) })
        live = withPreviewToken(`${r.origin}/${encodeURIComponent(path.basename(img))}?t=${Math.round(fs.statSync(img).mtimeMs)}`, r.generation)
      } else if (u.protocol === 'file:') {
        const s = implServe(fileURLToPath(u), cwd)
        const r = await open({ kind: 'file', root: s.root })
        live = withPreviewToken(`${r.origin}${s.rel}${u.search}${u.hash}`, r.generation)
      } else {
        const r = await open({ kind: 'proxy', port })
        live = withPreviewToken(r.origin + u.pathname + u.search + u.hash, r.generation)
      }
    } catch (e) {
      log(e)
      return json(res, 500, { error: 'open', msg: String((e && e.message) || e).slice(0, 200) })
    }
    json(res, 200, { url, live, rec })
  }

  async function renderReplyRoute(req, res) {
    if (!admit(req, res)) return
    if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' })
    let body
    try { body = await readBody(req) } catch (e) { return json(res, 400, { error: e.message }) }
    const session = String(body.session || '')
    const pending = renderFor(session, implRoot(tracker.snapshot(session)))
    if (!pending || body.id !== pending.id) return json(res, 409, { error: 'stale' })
    pendingRenders.delete(session)
    if (body.run !== true) return json(res, 200, { ok: true })
    const out = await runCompare(session, pending.args, { panel: true, ticket: pending.prompt.ticket })
    if (out.prompt) {
      queueRender(session, pending.root, pending.args, out.prompt)
      return json(res, 200, { pending: true })
    }
    if (!out.r || !out.rendered) return json(res, 200, { error: 'failed', text: out.text })
    if (implRoot(tracker.snapshot(session)) !== pending.root) return json(res, 409, { error: 'stale' })
    const rec = keepImpl(session, out, 'user', true)
    return json(res, 200, { ok: true, rec })
  }

  /** POST { session, screen, size, dark } → 照记着的地址在无头浏览器里比一次（和 compare_design 一样），记下分数 → { rec, text } */
  async function implCmpRoute(req, res) {
    if (!admit(req, res)) return
    if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' })
    let body
    try { body = await readBody(req) } catch (e) { return json(res, 400, { error: e.message }) }
    const session = String(body.session || '')
    const key = String(body.screen || '')
    const at = implScreen(session, key)
    if (!at) return json(res, 404, { error: 'no-screen' })
    const rec = implStore.get(at.root, key)
    if (!rec) return json(res, 404, { error: 'no-url' })
    // 眼前看的不是记录里的地址了（模型刚换了地址、画面还没跟上）：不比，等画面换过去
    if (typeof body.url === 'string' && body.url && body.url !== rec.url) return json(res, 200, { error: 'stale' })
    // 画幅能设 64–8000（自定义画幅；嵌入式小屏 64 起）：照眼前的比，不走模型那边 200 起的尺寸规矩
    const size = body.size || rec.size || ''
    const out = await runCompare(session, { url: rec.url, screen: key, size, at: rec.at, dark: typeof body.dark === 'boolean' ? body.dark : rec.dark, whole: rec.whole, state: String(body.state || '') }, { panel: true, ticket: body.ticket })
    if (out.prompt) return json(res, 200, { url: rec.url, prompt: out.prompt })
    if (!out.r) return json(res, 200, { error: 'failed', text: out.text })
    // 比的这会儿换了设计、或这屏改填了别的地址：这次的分数不算数，别写回去
    const now = implStore.get(at.root, key)
    if (out.root !== at.root || implRoot(tracker.snapshot(session)) !== at.root || !now || now.url !== rec.url) return json(res, 200, { error: 'stale' })
    const next = keepImpl(session, out, 'user', !!size)
    json(res, 200, { rec: next, text: out.r.text, ok: !!out.r.jpg })
  }

  /** GET ?session=&screen= → 最近一次比对的拼图（设计稿 | 做出来的 | 差异） */
  function implShotRoute(req, res) {
    if (!admit(req, res)) return
    const q = new URL(req.url, 'http://x').searchParams
    const key = q.get('screen') || ''
    const at = implScreen(q.get('session') || '', key)
    const rec = at && implStore.get(at.root, key)
    const matches = rec && (!q.has('state') || (rec.state || '') === q.get('state')) && (!q.has('v') || String(rec.when) === q.get('v'))
    const jpg = matches ? implStore.shot(at.root, key) : null
    if (!jpg) return json(res, 404, { error: 'none' })
    res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': jpg.length, 'Cache-Control': 'no-store' })
    res.end(jpg)
  }

  /** 外框库：GET 列出来（首页「套外框」下面挑外框用）；POST { op: rename | delete | reveal, id, name?, en? }（我的作品 › 外框 ⋯） */
  async function framesRoute(req, res) {
    if (!admit(req, res)) return
    if (req.method === 'POST') {
      let body
      try { body = await readBody(req) } catch (e) { return json(res, 400, { error: e.message }) }
      const id = String(body.id || '')
      const op = String(body.op || '')
      if (op === 'reveal') {
        const d = frameDir(id, paths.framesDir)
        if (!d) return json(res, 404, { error: 'noFrame' })
        const [cmd, args] = process.platform === 'darwin' ? ['open', [d]] : process.platform === 'win32' ? ['explorer', [d]] : ['xdg-open', [d]]
        execFile(cmd, args, (e) => { if (e && process.platform !== 'win32') log(e) }) // explorer 正常也返回 1
        return json(res, 200, { ok: true })
      }
      const r = op === 'rename' ? renameFrame(id, body.name, { en: !!body.en, dir: paths.framesDir }) : op === 'delete' ? removeFrame(id, paths.framesDir) : { ok: false, error: 'bad op' }
      return json(res, r.ok ? 200 : r.error === 'noFrame' ? 404 : 400, r)
    }
    let list = []
    try { list = listFrames(paths.framesDir) } catch (e) { log(e) }
    json(res, 200, { frames: list.map((x) => ({ id: x.id, name: x.name, nameEn: x.nameEn, size: x.size, positions: x.frames.map((f) => f.name) })) })
  }

  // 同一套设计规范的写操作按顺序串行，避免字体下载异步回来覆盖后一次保存
  const sysLocks = new Map()
  async function withSysLock(key, fn) {
    const prev = sysLocks.get(key) || Promise.resolve()
    const next = prev.catch(() => {}).then(fn)
    sysLocks.set(key, next)
    try { return await next } finally { if (sysLocks.get(key) === next) sysLocks.delete(key) }
  }

  /** 把规范里用到的字体库字体放进 <dir>/dsh-fonts/ 并同步 tokens.css 的 @font-face（下载后再重读并原子写，避免丢更新） */
  async function syncSystemFonts(sysDir) {
    const lib = studio.fonts
    if (!lib) return ''
    const tokFile = path.join(sysDir, 'tokens.css')
    const readWanted = () => {
      let css
      try { css = fs.readFileSync(tokFile, 'utf8') } catch { return null }
      const tok = tokensOf(css)
      const wanted = []
      for (const k of ['--font-sans', '--font-display']) {
        const f = libFontOf(lib.index, tok[k] || '')
        if (f && !wanted.some((x) => x.id === f.id)) wanted.push(f)
      }
      return { css, wanted }
    }
    const first = readWanted()
    if (!first) return ''
    let warn = ''
    if (first.wanted.length) {
      try {
        await lib.provide(sysDir, first.wanted, (real) => real === fs.realpathSync(sysDir))
      } catch (e) {
        log(e)
        warn = e && e.code === 'off' ? 'font-off' : 'font-net'
      }
    }
    if (warn) return warn
    // await 结束后重读最新 tokens.css 并用原子写写回，绝不用旧快照覆盖并发改动
    const fresh = readWanted()
    if (!fresh) return ''
    const curIds = fontBlockIds(fresh.css)
    const wantIds = fresh.wanted.map((f) => f.id)
    const drop = curIds.filter((id) => !wantIds.includes(id))
    if (wantIds.length || drop.length) {
      const synced = syncFontBlock(fresh.css, wantIds, lib.index, { prefix: FONT_DIR, isHtml: false, drop })
      if (synced !== null && synced !== fresh.css) writeOwn(tokFile, synced)
    }
    return ''
  }

  /**
   * 设计规范库：
   *   GET  /api/systems            列出来
   *   GET  /api/systems?id=<id>    读一套的完整可编辑详情
   *   POST /api/systems            { id, default } | { action: 'create'|'save'|'duplicate'|'delete'|'reveal', ... }
   */
  async function systemsRoute(req, res) {
    if (!admit(req, res)) return
    const errRes = (e) => {
      if (e && e.code === 'notFound') return json(res, 404, { error: e.message })
      if (e && e.code === 'invalid') return json(res, 400, { error: e.message })
      log(e)
      return json(res, 500, { error: '操作设计规范失败' })
    }
    if (req.method === 'GET') {
      const qId = new URL(req.url, 'http://x').searchParams.get('id')
      if (qId !== null) {
        try {
          return json(res, 200, { dir: SYSTEMS_DIR, system: getSystem(SYSTEMS_DIR, qId) })
        } catch (e) {
          return errRes(e)
        }
      }
      return json(res, 200, { dir: SYSTEMS_DIR, systems: listSystems(SYSTEMS_DIR) })
    }
    if (req.method === 'POST') {
      let body
      try { body = await readBody(req) } catch (e) { return json(res, 400, { error: e.message }) }
      const action = String(body.action || 'default')
      try {
        if (action === 'create') {
          const system = createSystem(SYSTEMS_DIR, body)
          const fontWarn = await withSysLock(system.id, () => syncSystemFonts(system.dir))
          return json(res, 200, { dir: SYSTEMS_DIR, system: getSystem(SYSTEMS_DIR, system.id), systems: listSystems(SYSTEMS_DIR), ...(fontWarn ? { fontWarn } : {}) })
        }
        if (action === 'save') {
          const id = String(body.id || '')
          const { system, fontWarn } = await withSysLock(id, async () => {
            const saved = updateSystem(SYSTEMS_DIR, id, body)
            const warn = await syncSystemFonts(saved.dir)
            return { system: getSystem(SYSTEMS_DIR, saved.id), fontWarn: warn }
          })
          return json(res, 200, { dir: SYSTEMS_DIR, system, systems: listSystems(SYSTEMS_DIR), ...(fontWarn ? { fontWarn } : {}) })
        }
        if (action === 'duplicate') {
          const id = String(body.id || '')
          const srcDir = resolveSystemDir(SYSTEMS_DIR, id)
          const prevWork = library.get(srcDir)
          const system = duplicateSystem(SYSTEMS_DIR, id, body.name)
          // 复制市场安装的规范时，副本同样登记严格沙箱（登记失败必须回滚副本目录）
          if (prevWork && (prevWork.trust === 'market' || prevWork.trust === 'zip')) {
            try {
              library.put(system.dir, {
                title: system.name,
                kind: 'system',
                trust: prevWork.trust,
                hashes: prevWork.hashes,
                pastHashes: prevWork.pastHashes,
                from: prevWork.from,
                hidden: true,
                hiddenAt: Date.now(),
              })
            } catch (e) {
              try { fs.rmSync(system.dir, { recursive: true, force: true }) } catch { /* 清理失败忽略 */ }
              throw e
            }
          }
          return json(res, 200, { dir: SYSTEMS_DIR, system, systems: listSystems(SYSTEMS_DIR) })
        }
        if (action === 'delete') {
          const id = String(body.id || '')
          const r = await withSysLock(id, () => deleteSystem(SYSTEMS_DIR, id))
          return json(res, 200, { dir: SYSTEMS_DIR, deleted: r.id, systems: listSystems(SYSTEMS_DIR) })
        }
        if (action === 'reveal') {
          const d = resolveSystemDir(SYSTEMS_DIR, String(body.id || ''))
          const [cmd, args] = process.platform === 'darwin' ? ['open', [d]] : process.platform === 'win32' ? ['explorer', [d]] : ['xdg-open', [d]]
          execFile(cmd, args, (e) => { if (e && process.platform !== 'win32') log(e) })
          return json(res, 200, { ok: true })
        }
        if (action !== 'default') return json(res, 400, { error: '未知操作' })
        const id = String(body.id || '')
        // 只认库里列得出来的那几套（id 就是库目录下的文件夹名，别让 ../ 之类指到外面）
        const sys = listSystems(SYSTEMS_DIR).find((x) => x.id === id)
        if (!sys) return json(res, 404, { error: 'no such system' })
        if (body.default === false) { if (sys.default) setDefault(SYSTEMS_DIR, '') }
        else setDefault(SYSTEMS_DIR, id)
      } catch (e) {
        return errRes(e)
      }
      return json(res, 200, { dir: SYSTEMS_DIR, systems: listSystems(SYSTEMS_DIR) })
    }
    return json(res, 405, { error: 'method not allowed' })
  }

  /** 设计系统的缩略图（样张截图，没有就用第一张网站截图） */
  function systhumbRoute(req, res) {
    if (!admit(req, res)) return
    const id = new URL(req.url, 'http://x').searchParams.get('id') || ''
    const sys = listSystems(SYSTEMS_DIR).find((x) => x.id === id)
    if (!sys) return json(res, 404, { error: 'no such system' })
    const src = path.join(sys.dir, 'source')
    // 只给 source/ 里真的图片文件：软链接、文件夹都不认（别借缩略图读到库外面的文件）
    const own = (f) => { try { return fs.lstatSync(f).isFile() } catch { return false } }
    let srcOk = false
    try { srcOk = fs.lstatSync(src).isDirectory() } catch { srcOk = false }
    if (!srcOk) return json(res, 404, { error: 'no preview' })
    let file = path.join(src, 'preview.jpg')
    if (!own(file)) {
      let first = ''
      try { first = fs.readdirSync(src).find((f) => /\.jpg$/i.test(f) && own(path.join(src, f))) || '' } catch { first = '' }
      if (!first) return json(res, 404, { error: 'no preview' })
      file = path.join(src, first)
    }
    res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store' })
    fs.createReadStream(file).on('error', () => res.end()).pipe(res)
  }

  /** 转成代码前：会话目录是不是个前端项目（右侧栏默认选「跟项目一样」、填好放哪） */
  async function projectRoute(req, res) {
    if (!admit(req, res)) return
    const q = new URL(req.url, 'http://x').searchParams
    const session = q.get('session') || ''
    // 新会话（还没跑过工具，比如从设计库「用这个开始」、浏览打开的）插件不知道目录：问 DSH，别拿家目录当项目找
    const cwd = await sessionCwd(session)
    const p = detectProject(cwd)
    const t = tracker.stateOf(session).target
    const root = t && t.kind === 'file' ? t.root : ''
    // root 一起回去：右侧栏按它认这份建议是不是给现在这套设计的；project 按最终放的目录认（默认框架跟着它选）
    // 带 dest：用户刚选了个文件夹，按它定最终放哪；带 inspect=1：仅识别现有项目类型供「打开现有项目」入口使用
    const picked = (q.get('dest') || '').trim()
    if (q.get('inspect') === '1' && picked) {
      const dir = resolvePath(picked, cwd)
      let isDir = false
      try { isDir = fs.statSync(dir).isDirectory() } catch { isDir = false }
      if (!isDir) return json(res, 200, { dir, entry: '', project: { dir, empty: true, site: false, framework: '' } })
      const proj = standalone ? detectProject(dir) : projectFor(dir)
      const rootDir = proj?.dir || dir
      const safeEntry = (rel) => {
        const cand = path.join(rootDir, rel)
        try { return fs.lstatSync(cand).isFile() && within(cand, rootDir) ? cand : '' } catch { return '' }
      }
      const entry = proj?.site ? (['index.html', 'src/index.html', 'public/index.html', 'app/index.html'].map(safeEntry).find(Boolean) || '') : ''
      return json(res, 200, { dir: rootDir, entry, project: proj })
    }
    const pk = picked ? (standalone ? { dest: picked, why: '' } : pickedDest(resolvePath(picked, cwd), root)) : null
    const dest = pk ? pk.dest : standalone ? cwd : defaultDest(root, cwd, p)
    const project = standalone ? detectProject(dest) : projectFor(dest)
    // 设计类型跟着回去：小程序的设计右侧栏多两个选项（uni-app、原生小程序），默认 uni-app
    const kind = root ? designFor(session).kind : ''
    json(res, 200, { cwd, root, kind, project, fw: defaultFramework(project, kind), dest, why: pk ? pk.why : '', frameworks: Object.fromEntries(Object.entries(FRAMEWORKS).map(([k, v]) => [k, v.label])) })
  }

  async function checkRoute(req, res) {
    if (!admit(req, res)) return
    if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' })
    let body
    try { body = await readBody(req) } catch (e) { return json(res, 400, { error: e.message }) }
    const c = checks.get(String(body.session || ''))
    if (!c || c.id !== body.id) return json(res, 200, { ok: false })
    const r = { text: String(body.text || '').slice(0, 20000), error: String(body.error || '').slice(0, 500), measured: Number(body.measured) || 0 }
    // 一屏都没量到：先记着，等别的右侧栏（比如电脑上的）交真结果；到点还没有就用它
    if (!r.error && !r.measured) {
      c.fallback = r
      return json(res, 200, { ok: true, held: true })
    }
    c.done(r)
    json(res, 200, { ok: true })
  }

  /** 无头浏览器探测与自定义路径配置（#40）：GET 看当前探测结果，POST 保存并热切换（免重启）或测试连接 */
  async function browserRoute(req, res) {
    if (!admit(req, res, req.method === 'POST')) return
    const b = studio.browser
    if (req.method === 'GET') {
      if (!b) return json(res, 200, { ok: true, custom: loadStudioSettings(paths.settingsFile).browserPath, bin: null, source: 'none', available: false, invalidCustom: false, version: '', envBin: String(process.env.DSH_DESIGN_BROWSER || process.env.CHROME_BIN || '') })
      const info = typeof b.refresh === 'function' && !b.available() ? b.refresh() : (typeof b.info === 'function' ? b.info() : { custom: '', bin: b.bin?.() || null, source: b.available() ? 'known' : 'none', available: !!b.available(), invalidCustom: false, version: '', envBin: '' })
      return json(res, 200, { ok: true, ...info })
    }
    if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' })
    let body
    try { body = await readBody(req) } catch (e) { return json(res, 400, { error: e.message }) }
    if (!body || typeof body !== 'object' || Array.isArray(body) ||
        ('test' in body && typeof body.test !== 'boolean') ||
        (typeof body.path !== 'string' && ('path' in body || body.test !== true))) {
      return json(res, 400, { ok: false, error: 'path must be a string and test must be a boolean' })
    }
    const raw = (body.path || '').trim()
    if (body.test === true) {
      if (!b || typeof b.testBin !== 'function') return json(res, 503, { ok: false, error: '浏览器模块未就绪' })
      const r = await b.testBin(raw)
      return json(res, 200, r)
    }
    if (raw) {
      const resolved = resolveBrowserPath(raw, { home })
      if (!resolved) return json(res, 400, { ok: false, error: '路径不存在或不可执行（macOS 可直接填 .app 路径）' })
    }
    try {
      saveStudioSettings(paths.settingsFile, { browserPath: raw })
    } catch (e) {
      log(e)
      return json(res, 500, { ok: false, error: '配置保存失败' })
    }
    const info = b && typeof b.setBin === 'function' ? b.setBin(raw) : { custom: raw, bin: raw || null, source: raw ? 'custom' : 'none', available: !!raw, invalidCustom: false, version: '', envBin: '' }
    json(res, 200, { ok: true, ...info })
  }

  /** 设计专用模型（#68）：GET 看选了哪个、有哪些能选；POST { on, provider, model } 保存并马上对当前对话生效 */
  async function modelRoute(req, res) {
    if (!admit(req, res, req.method === 'POST')) return
    const asked = new URL(req.url, 'http://x').searchParams.get('session') || ''
    if (req.method === 'GET') return json(res, 200, { ok: true, ...await designModel.info(asked.slice(0, SESSION_ID_MAX)) })
    if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'method not allowed' })
    let body
    try { body = await readBody(req) } catch (e) { return json(res, 400, { ok: false, error: e.message }) }
    const fit = (v) => v === undefined || (typeof v === 'string' && v.length <= 300)
    if (typeof body?.on !== 'boolean' || (body.rev !== undefined && !Number.isSafeInteger(body.rev)) || !fit(body.provider) || !fit(body.model) || !fit(body.session)) return json(res, 400, { ok: false, error: 'invalid model choice' })
    const session = (body.session || '').trim()
    try { await designModel.save(body, session) } catch (e) {
      log(e)
      const known = e.message === 'model unavailable' || e.message === 'model changed elsewhere'
      return json(res, known ? 409 : 500, { ok: false, error: known ? e.message : 'persist failed' })
    }
    json(res, 200, { ok: true, ...await designModel.info(session) })
  }

  /** look_design 降级抓图回传（#41）：右侧栏复用 picker.capture() 截好的 JPEG 回传给挂起的 look_design 调用 */
  async function lookRoute(req, res) {
    if (!admit(req, res)) return
    if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' })
    let body
    try { body = await readBody(req, MAX_LOOK_BODY) } catch (e) { return json(res, 400, { error: e.message }) }
    const session = String(body?.session || '')
    const lk = looks.get(session)?.[0]
    if (!lk || lk.id !== body?.id) return json(res, 200, { ok: false })
    const sentKey = typeof body?.targetKey === 'string' ? body.targetKey : ''
    const nowKey = String(tracker.snapshot(session).targetKey || '')
    if (nowKey !== lk.targetKey) {
      lk.done({ shots: [], error: '预览的设计已切换，本次抓图已作废' })
      return json(res, 200, { ok: false, reason: 'moved' })
    }
    if (sentKey && sentKey !== lk.targetKey) return json(res, 200, { ok: false, reason: 'moved' })
    const err = String(body?.error || '').slice(0, 500)
    const rawShots = Array.isArray(body?.shots) ? body.shots.slice(0, 4) : []
    const shots = []
    const height = (v, fallback) => {
      const n = Math.round(Number(v))
      return Number.isFinite(n) && n > 0 ? Math.min(10_000_000, n) : fallback
    }
    for (const s of rawShots) {
      if (!s || typeof s !== 'object') continue
      const key = String(s.key || '').slice(0, 200)
      const label = String(s.label || key).slice(0, 200)
      const w = Math.max(0, Math.min(8192, Math.round(Number(s.w) || 0)))
      const h = Math.max(0, Math.min(16384, Math.round(Number(s.h) || 0)))
      if (s.error) {
        shots.push({ key, label, w, h, error: String(s.error).slice(0, 300) })
        continue
      }
      const b64 = typeof s.data === 'string' ? s.data.replace(/^data:image\/jpeg;base64,/i, '') : ''
      if (!b64 || b64.length > MAX_LOOK_BASE64 || b64.length % 4 !== 0 || /[^A-Za-z0-9+/=]/.test(b64)) continue
      const buf = Buffer.from(b64, 'base64')
      if (buf.length < 64 || buf.length > MAX_LOOK_SHOT || buf[0] !== 0xff || buf[1] !== 0xd8 || buf[2] !== 0xff ||
          buf.at(-2) !== 0xff || buf.at(-1) !== 0xd9 || buf.toString('base64') !== b64) continue
      const capturedH = height(s.capturedH, h)
      const actualH = Math.max(capturedH, height(s.actualH, height(s.scrollH, h)))
      shots.push({ key, label, w, h, scrollH: actualH, actualH, capturedH, truncated: s.truncated === true || (lk.full && actualH > capturedH), jpg: buf })
    }
    const hasImage = shots.some((s) => s.jpg)
    const saved = lk.fallback?.shots.some((s) => s.jpg) ? lk.fallback.shots : []
    const merge = () => {
      const byKey = new Map(shots.map((s) => [s.key, s]))
      for (const s of saved) {
        const next = byKey.get(s.key)
        if (!next || (s.jpg && !next.jpg)) byKey.set(s.key, s)
      }
      return [...byKey.values()].slice(0, 4)
    }
    if (body.partial === true) {
      if (hasImage || saved.length) {
        // 逐屏保留有效图，取消历史窗口报错触发的短计时，继续等最终结果或总时限。
        clearTimeout(lk.fallbackTimer)
        lk.fallback = { shots: merge(), error: '' }
      }
      return json(res, 200, { ok: true })
    }
    if (hasImage || (saved.length && Array.isArray(body.shots))) {
      lk.done({ shots: saved.length ? merge() : shots, error: err })
      return json(res, 200, { ok: true })
    }
    if (saved.length) return json(res, 200, { ok: true, held: true })
    // 历史窗口可能先报错，短等当前的预览窗口回图。
    if (err || shots.some((x) => x.error)) {
      if (!lk.fallback) {
        lk.fallback = { shots, error: err }
        lk.fallbackTimer = setTimeout(() => lk.done(lk.fallback), LOOK_ERROR_GRACE)
      }
      return json(res, 200, { ok: true, held: true })
    }
    lk.done({ shots: [], error: '右侧栏没有回传有效的 JPEG 截图' })
    json(res, 200, { ok: false, reason: 'invalid-images' })
  }

  function dropReaderRoute(req, res) {
    if (!admit(req, res)) return
    res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' })
    res.end('export ' + readDropFolder.toString())
  }

  // Browsers expose file contents instead of OS paths. Import into a fresh directory.
  async function importHtmlRoute(req, res) {
    if (!admit(req, res)) return
    if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' })
    let dest
    try {
      const { files, name, session, directory } = await readBody(req, MAX_EXPORT)
      if (!session || !Array.isArray(files) || !files.length || files.length > 1024) throw new Error('Invalid file list')
      let total = 0
      const entries = files.map(({ path: rel, data }) => {
        if (typeof rel !== 'string' || rel.length > 4096 || rel.split('/').some(part =>
          !part || part.startsWith('.') || part === 'node_modules' || /[\\:\x00-\x1f]/.test(part)) ||
          typeof data !== 'string') throw new Error('Invalid file')
        const buf = Buffer.from(data, 'base64')
        total += buf.length
        if (total > 32 * 1024 * 1024) throw new Error('32 MB')
        return { rel, buf }
      })
      const pages = entries.map(f => f.rel).filter(rel => /\.html?$/i.test(rel) && !rel.startsWith('components/'))
      if (!pages.length) throw new Error('未找到 HTML 文件 / No HTML file')
      const base = baseFor(await sessionCwd(session), home)
      fs.mkdirSync(base, { recursive: true })
      const fresh = freshDir(fs.realpathSync(base), slugOf(name, 'design'))
      fs.mkdirSync(fresh)
      dest = fresh
      for (const { rel, buf } of entries) {
        const file = path.join(dest, rel)
        fs.mkdirSync(path.dirname(file), { recursive: true })
        fs.writeFileSync(file, buf, { flag: 'wx' })
      }
      // Let the normal open route resolve the root and screen order.
      const target = pages.length === 1 ? path.join(dest, pages[0]) : pages.some(p => !p.includes('/')) ? dest
        : path.join(dest, pages.sort((a, b) => a.split('/').length - b.split('/').length)[0])
      json(res, 200, { target: directory === true && target !== dest ? path.dirname(target) : target })
    } catch (e) {
      if (dest) fs.rmSync(dest, { recursive: true, force: true })
      json(res, 400, { error: e.message })
    }
  }

  async function openRoute(req, res) {
    if (!admit(req, res)) return
    if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' })
    let body
    try { body = await readBody(req) } catch (e) { return json(res, 400, { error: e.message }) }
    const session = String(body.session || '')
    if (!session) return json(res, 400, { error: '缺 session' })
    try {
      // 输入框里写的相对路径按会话目录算（新会话也问 DSH 要）
      const cwd = await sessionCwd(session)
      const work = typeof body.workId === 'string' && library.list().find(w => w.workId === body.workId && !w.hidden)
      if (body.workId && !work) throw Error('找不到这份作品')
      const target = work ? { kind: 'file', root: work.dir, file: work.file || '', directory: work.scope === 'directory', designId: work.designId }
        : parseTarget(body.target, cwd, home)
      if (work?.scope === 'directory' && !fs.existsSync(work.dir)) throw Error('找不到设计文件夹')
      // 组件文件（#30）不是一屏：拖进来、选中它都不当整套设计开
      if (target.kind === 'file' && path.basename(path.dirname(target.file)) === 'components' && /\.html?$/i.test(target.file)) throw new Error(`${path.basename(target.file)} 是组件文件，不单独打开：打开用到它的那一屏`)
      await tracker.setTarget(session, target, { source: 'user', popup: false })
      designSelection.delete(session)
      const ph = phone.status(session)
      json(res, 200, { ...tracker.snapshot(session), ...toggleFields(session), ...annotsField(session), phone: { on: ph.on, seen: ph.seen || 0 }, pub: pub.status(session, { brief: true }) })
    } catch (e) {
      if (e.code === 'worksUnavailable') throw e
      json(res, 400, { error: e.message })
    }
  }

  const designSelection = new Map()
  function selectDesignScreen(session, snap, target, screen) {
    if (!tracker.accepts(snap.target, target)) return
    if (screen === '') designSelection.delete(session)
    else if (typeof screen === 'string' && snap.screens?.some(s => s.key === screen)) designSelection.set(session, { target: designKey(snap.target), from: snap.focus, screen })
  }

  function selectedFocus(session, snap) {
    const selection = designSelection.get(session)
    if (selection?.target === designKey(snap.target) && selection.from === snap.focus && snap.screens?.some(s => s.key === selection.screen)) {
      return selection.screen
    }
    return snap.focus
  }

  // 开发服务器单看时，用户在页面里点到了哪个路由（只记内存；换了屏、换了设计就不算）
  const liveRoutes = new Map()
  function noteLive(session, live) {
    const route = typeof live.route === 'string' && /^\/(?!\/)[^\s\\]{0,2000}$/.test(live.route) ? safeRoute(live.route) : ''
    if (!route) return liveRoutes.delete(session)
    liveRoutes.delete(session)
    liveRoutes.set(session, { targetKey: String(live.targetKey || ''), focus: String(live.focus || ''), route })
    while (liveRoutes.size > 50) liveRoutes.delete(liveRoutes.keys().next().value)
  }
  const liveRoute = (session, snap) => {
    const x = liveRoutes.get(session)
    return x && snap.target?.kind === 'proxy' && x.targetKey === (snap.targetKey || '') && x.focus === snap.focus ? x.route : ''
  }

  /** 用户在「改现有项目」里挑了哪个文件夹。换了个项目 → true：以前的「改前」、登录状态都不是它的了 */
  async function pickProject(session, dir) {
    const was = pickedProjects.get(session) || await sessionCwd(session)
    remember(pickedProjects, session, dir)
    const t = tracker.stateOf(session).target
    if (t?.kind === 'proxy') claimLogin(t.port, session, dir)
    if (sameDir(was, dir)) return false
    beforeAt.delete(session)
    tracker.forgetOpened(session)
    if (t?.kind === 'proxy') hub.forgetLogin(t.port, true, standalone?.scopeFor(session))
    return true
  }
  /**
   * 右侧栏留「改前」的图之前问一声：从起点到现在源码动过没有。
   * POST { session, targetKey, since?, reset?, turn? } → { since, touched }（touched：true / false / null 说不准）。
   * project：用户刚挑了要改的项目 → { switched }。
   * turn：只问最近这一轮（模型收工时要不要把页面重新载一遍）。
   * since：右侧栏手上最早那张「改前」的时间——DSH 重启过，这边不记得什么时候打开的，按更早的算
   * snapshot（只有独立版）：{ op: 'put' | 'get' | 'first' | 'drop', … } 存取「改前」的图。对话里的原生画布没有 IndexedDB
   */
  const shots = standalone ? createShotStore(path.join(paths.cacheDir, 'before')) : null
  async function beforeRoute(req, res) {
    if (!admit(req, res)) return
    if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' })
    let body
    try { body = await readBody(req, shots ? MAX_SHOT * 1.4 : undefined) } catch (e) { return json(res, 400, { error: e.message }) }
    const session = String(body.session || '')
    if (shots && session && body.snapshot && typeof body.snapshot === 'object') return json(res, 200, shots.run(session, body.snapshot))
    if (session && typeof body.project === 'string' && body.project) {
      const dir = path.resolve(body.project)
      if (!fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory()) return json(res, 400, { error: 'no such folder' })
      return json(res, 200, { switched: await pickProject(session, dir) })
    }
    const snap = session ? tracker.stateOf(session) : null
    if (!snap?.target || snap.target.kind !== 'proxy') return json(res, 200, { since: 0, touched: true })
    if (targetMoved(res, session, body.targetKey)) return
    const key = designKey(snap.target)
    const dirs = [await sessionCwd(session), pickedProjects.get(session)]
    if (body.turn === true) return json(res, 200, { since: snap.turnSeen || 0, touched: snap.turnSeen ? await projectTouched(dirs, snap.turnSeen) : null })
    if (body.reset === true) remember(beforeAt, session, { key, at: Date.now() })
    const said = beforeAt.get(session)
    const base = said?.key === key ? said.at : snap.openedAt
    if (!base) return json(res, 200, { since: 0, touched: null }) // 不知道什么时候打开的（DSH 重启过、刚换了项目）
    const since = Math.min(base, Number(body.since) > 0 ? Number(body.since) : Infinity)
    const touched = await projectTouched(dirs, since, { idle: since === base && base >= bootedAt && !(snap.turnSeen >= base) })
    json(res, 200, { since, touched })
  }

  ctx.effect(() => {
    studio.selectedFocus = selectedFocus
    studio.liveRoute = liveRoute
    return () => {
      if (studio.selectedFocus === selectedFocus) studio.selectedFocus = null
      if (studio.liveRoute === liveRoute) studio.liveRoute = null
    }
  }, 'dsh-design-studio: selection')

  async function modelSnapshot(session) {
    const snap = await tracker.readySnapshot(session)
    const focus = selectedFocus(session, snap)
    if (focus !== snap.focus) return { ...snap, focus }
    if (designSelection.has(session)) designSelection.delete(session)
    return snap
  }

  async function viewRoute(req, res) {
    if (!admit(req, res)) return
    if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' })
    let body
    try { body = await readBody(req) } catch (e) { return json(res, 400, { error: e.message }) }
    const session = String(body.session || '')
    if (!session) return json(res, 400, { error: '缺 session' })
    if (body.live && typeof body.live === 'object') { noteLive(session, body.live); return json(res, 200, { ok: true }) }
    const patch = body.settings ? { settings: body.settings } : {}
    if (body.display && typeof body.display === 'object') patch.display = body.display
    for (const k of ['kind', 'size', 'view', 'focus']) if (typeof body[k] === 'string') patch[k] = body[k]
    try {
      const result = (!body.selection || Object.keys(patch).length)
        ? await tracker.setView(session, { ...patch, targetKey: body.targetKey, requestId: body.requestId }) : null
      const after = tracker.snapshot(session)
      if (patch.focus) designSelection.delete(session)
      if (body.selection || patch.settings?.page) selectDesignScreen(session, after,
        body.selection?.targetKey || body.selection?.target || body.targetKey || patch.settings?.target,
        body.selection?.screen ?? patch.settings?.page)
      if (result?.change) promoteDesign(after.target)
      const afterWithToggle = { ...after, ...toggleFields(session) }
      json(res, 200, { ...afterWithToggle, ok: true, ...(result?.change ? { change: result.change, state: afterWithToggle } : {}), ...annotsField(session), pub: pub.status(session, { brief: true }) })
    } catch (e) {
      json(res, 400, { ok: false, reason: e.code || 'changed', error: e.message })
    }
  }

  async function closeRoute(req, res) {
    if (!admit(req, res)) return
    if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' })
    let body
    try { body = await readBody(req) } catch (e) { return json(res, 400, { error: e.message }) }
    const session = String(body.session || '')
    cancelLooks(session)
    tracker.clear(session)
    designSelection.delete(session)
    phone.stop(session)
    pub.stop(session)
    json(res, 200, { ...tracker.snapshot(session), ...toggleFields(session) })
  }

  /**
   * 项目规矩（2.0）：GET ?session= → { text, fp, exists }；POST { session, root, text, fp } 存回 rules.md（存一版、模型知道你改了）。
   * fp 对不上（这期间模型改过）不写，回包带上现在那份，右侧栏换成它
   */
  async function rulesRoute(req, res) {
    if (!admit(req, res)) return
    if (req.method === 'GET') {
      const session = new URL(req.url, 'http://x').searchParams.get('session') || ''
      const t = tracker.stateOf(session).target
      if (!t || t.kind !== 'file') return json(res, 200, { ok: false, reason: 'not-file' })
      const r = readRules(t.root)
      if (!r) return json(res, 200, { ok: false, reason: 'not-own' })
      // 导入的模板原样带来的：右侧栏说一句「这是模板带来的，AI 只当参考」（和给模型的通知用同一个判断）
      return json(res, 200, { ok: true, root: t.root, ...r, foreign: rulesForeign(t.root, r.text) })
    }
    if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' })
    let body
    try { body = await readBody(req, RULES_MAX * 4 + 4096) } catch (e) { return json(res, 400, { error: e.message }) }
    try {
      const r = tracker.editDir(String(body.session || ''), root => saveRules(root, body.text, typeof body.fp === 'string' ? body.fp : ''),
        '改项目规矩（rules.md）', String(body.root || ''), undefined, {
          targetKey: body.targetKey, requestId: body.requestId,
          effect: root => { try { library.adoptRules(root) } catch (e) { log(e) } },
        })
      json(res, 200, promoteEdit(r))
    } catch (e) {
      json(res, 500, { error: e.message })
    }
  }

  /** 组件墙（2.0）：GET ?session= → 组件目录（名字、参数、有没有插槽、错在哪、被哪几屏用了）。画面由预览端口的 <屏>?__ddp_comp=<名> 出 */
  function compsRoute(req, res) {
    if (!admit(req, res)) return
    const session = new URL(req.url, 'http://x').searchParams.get('session') || ''
    const t = tracker.stateOf(session).target
    if (!t || t.kind !== 'file') return json(res, 200, { ok: false, items: [] })
    const r = compOf(session)
    const items = r ? r.items.map((x) => ({ name: x.name, params: x.params.map((p) => ({ name: p.name, required: !!p.required, def: p.def })), slot: !!x.slot, error: x.error || '', usedBy: (r.usedBy.get(x.name) || []).slice(0, 50), usedN: (r.usedBy.get(x.name) || []).length })) : [] // usedBy 只给前 50 屏，屏数另给全的
    json(res, 200, { ok: true, items })
  }

  /** GET ?session= → 设计目录里写死的颜色有多少（试穿风格「就用这个」之后提示：这些不跟着变）、有没有深色版 */
  // 组件页地址带上内容指纹：响应缓存一小时，升级插件后不能还拿旧的那份（不能用文件时间：npm 打包把时间全固定成 1985 年）
  let motionListCache
  const motionBuffers = new Map()
  function motionItem(file) {
    if (!motionBuffers.has(file)) {
      let item = null
      try {
        const light = fs.readFileSync(path.join(MOTION_DIR, file))
        const rev = crypto.createHash('sha1').update(light).digest('hex').slice(0, 10)
        item = { light, rev }
      } catch { /* 组件文件缺失 */ }
      motionBuffers.set(file, item)
    }
    return motionBuffers.get(file)
  }
  // GET motion → 组件库清单（带源码在哪，「放进对话」时告诉模型）；GET motion?f=like-jelly.html → 那个组件（只认清单里的 id）。
  // 组件是我们自己写的，但会跑脚本：响应头 CSP sandbox 让它是不透明来源，直接在标签页打开也碰不到 DSH 的登录和接口
  function motionRoute(req, res) {
    if (!admit(req, res)) return
    const query = new URL(req.url, 'http://x').searchParams
    const f = query.get('f')
    if (f == null) {
      motionListCache ||= { list: listMotion().map((c) => {
        const file = c.id + '.html'
        return { ...c, file: path.join(MOTION_DIR, file), rev: motionItem(file)?.rev || '0' }
      }) }
      return json(res, 200, motionListCache)
    }
    const item = motionBuffers.has(f) || listMotion().some((c) => f === c.id + '.html') ? motionItem(f) : null
    if (!item) return json(res, 404, { error: 'no such component' })
    // 深色时一开始就带上主题：舞台脚本在页尾才设，晚一步会先闪一下浅底
    const buf = query.get('theme') === 'dark'
      ? (item.dark ||= Buffer.from(item.light.toString('utf8').replace('<html ', '<html data-theme="dark" '), 'utf8'))
      : item.light
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Length': buf.length,
      'Cache-Control': 'private, max-age=3600',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "sandbox allow-scripts; default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; font-src data:; frame-ancestors 'self'",
    })
    res.end(buf)
  }

  // GET showcase → 风格墙清单（每套风格几份成品样板，每份几屏截图）；GET showcase?f=alley-noodles-1.webp → 那张图（只认清单里的名字）
  let showcaseCache = null
  function showcaseRoute(req, res) {
    if (!admit(req, res)) return
    if (!showcaseCache) {
      try {
        const files = new Set()
        const ok = (x) => x && typeof x === 'object'
        const list = JSON.parse(fs.readFileSync(SHOWCASE_LIST, 'utf8')).filter((x) => ok(x) && /^[a-z][\w-]{0,40}$/.test(x.id) && Array.isArray(x.samples)).map((x) => ({
          id: x.id,
          vibe: x.vibe || '',
          samples: x.samples.filter((m) => ok(m) && /^[\w-]{1,80}$/.test(m.tpl || '') && Array.isArray(m.screens)).map((m) => {
            const base = m.tpl.replace(/^orderg-x__/, '')
            const shots = m.screens.map((sc, i) => `${base}-${i + 1}.webp`).filter((f) => fs.existsSync(path.join(SHOWCASE_DIR, f)))
            shots.forEach((f) => files.add(f))
            return { tpl: m.tpl, kind: m.kind || 'app', title: m.title || {}, biz: m.biz || {}, total: m.total || shots.length, ar: /^\d+\/\d+$/.test(m.ar || '') ? m.ar : '', screens: m.screens.slice(0, shots.length), shots }
          }).filter((m) => m.shots.length),
        })).filter((x) => x.samples.length)
        showcaseCache = { list, files }
      } catch (e) {
        log(e)
        showcaseCache = { list: [], files: new Set() }
      }
    }
    const f = new URL(req.url, 'http://x').searchParams.get('f')
    if (f == null) return json(res, 200, { list: showcaseCache.list })
    if (!showcaseCache.files.has(f)) return json(res, 404, { error: 'no such shot' })
    sendWebp(res, path.join(SHOWCASE_DIR, f))
  }

  function artRoute(req, res) {
    if (!admit(req, res)) return
    const file = new URL(req.url, 'http://x').searchParams.get('f') || ''
    if (!/^[a-z][a-z0-9-]{0,48}\.webp$/.test(file)) return json(res, 404, { error: 'no such art' })
    sendWebp(res, path.join(ART_DIR, file))
  }

  function sendWebp(res, file) {
    let buf
    try { buf = fs.readFileSync(file) } catch { return json(res, 404, { error: 'no such shot' }) }
    res.writeHead(200, { 'Content-Type': 'image/webp', 'Content-Length': buf.length, 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff' })
    res.end(buf)
  }

  function colorsRoute(req, res) {
    if (!admit(req, res)) return
    const session = new URL(req.url, 'http://x').searchParams.get('session') || ''
    const t = tracker.stateOf(session).target
    if (!t || t.kind !== 'file') return json(res, 200, { n: 0, files: [], dark: false })
    json(res, 200, hardColors(t.root))
  }

  function historyRoute(req, res) {
    if (!admit(req, res)) return
    const session = new URL(req.url, 'http://x').searchParams.get('session') || ''
    json(res, 200, { versions: tracker.versions(session), skip: tracker.versionSkip ? tracker.versionSkip(session) : null })
  }

  async function restoreRoute(req, res) {
    if (!admit(req, res)) return
    if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' })
    let body
    try { body = await readBody(req) } catch (e) { return json(res, 400, { error: e.message }) }
    try {
      const r = tracker.restoreVersion(String(body.session || ''), Number(body.n), { targetKey: body.targetKey, op: body.op, planId: body.planId, requestId: body.requestId, root: typeof body.root === 'string' ? body.root : '', at: Number(body.at) || 0 })
      json(res, 200, { ...r, versions: tracker.versions(String(body.session || '')) })
    } catch (e) {
      json(res, 400, { ok: false, reason: e.code || 'backup', error: e.message })
    }
  }

  const transactionRoute = operation => async (req, res) => {
    if (!admit(req, res)) return
    if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' })
    let body
    try { body = await readBody(req) } catch (e) { return json(res, 400, { error: e.message }) }
    const result = tracker[operation](String(body.session || ''), body)
    json(res, 200, operation === 'screenop' ? promoteEdit(result) : result)
  }

  /** 预览里直接改字：写回这一屏的 HTML；找不到那段字就告诉右侧栏（它会改成让模型去改） */
  async function editRoute(req, res) {
    if (!admit(req, res)) return
    if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' })
    let body
    try { body = await readBody(req) } catch (e) { return json(res, 400, { error: e.message }) }
    try {
      if (body.scope && body.scope !== body.device) return json(res, 200, { ok: false, reason: 'scope' })
      const result = tracker.editText(String(body.session || ''), { targetKey: String(body.targetKey || body.target || ''), requestId: body.requestId, key: body.key, before: body.before, after: body.after, nth: body.nth, sig: typeof body.sig === 'string' ? body.sig : '', raw: typeof body.raw === 'string' ? body.raw : '' })
      json(res, 200, promoteEdit(result))
    } catch (e) {
      json(res, 500, { error: e.message })
    }
  }

  /** 预览里调样式：写进那个元素在源码里的 style 属性；找不到它就告诉右侧栏（它会改成让模型去改） */
  async function styleRoute(req, res) {
    if (!admit(req, res)) return
    if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' })
    let body
    try { body = await readBody(req) } catch (e) { return json(res, 400, { error: e.message }) }
    try {
      const id = String(body.session || '')
      // 右侧栏点的时候是哪套设计：中途换了（这次保存晚到）就不写，免得写进另一套同名的屏
      if ((body.targetKey || body.target) && !tracker.accepts(tracker.stateOf(id).target, body.targetKey || body.target)) return json(res, 200, { ok: false, reason: 'moved' })
      const rule = body.rule && typeof body.rule === 'object' ? body.rule : null
      const result = rule ? styleToRule(id, body, rule)
        : tracker.editStyle(id, { key: body.key, loc: body.loc, css: body.css, name: body.name, requestId: body.requestId, imp: Array.isArray(body.imp) ? body.imp.slice(0, 20) : [] })
      json(res, 200, promoteEdit(result))
    } catch (e) {
      json(res, 500, { error: e.message })
    }
  }

  /**
   * 调样式「各屏一起改」：写进右侧栏指的那条规则（{ href, sel, n, cls }，href 是预览地址上的样式表）。
   * 只认这个会话预览的本地目录里的 .css；外框的样式表（锁着的）不写。写不了给 { ok: false, reason }，右侧栏退回只改这一处。
   * 本页同类一起改：href 是正在改的这一屏自己（规则在它的 <style> 里）也认，但真实路径必须就是这一屏的 HTML，别的 HTML 一律不写
   */
  function styleToRule(id, body, rule) {
    const st = tracker.stateOf(id)
    const t = st && st.target
    if (!t || t.kind !== 'file' || !st.origin) return { ok: false, reason: 'not-file' }
    let u
    try { u = new URL(String(rule.href || '')) } catch { return { ok: false, reason: 'no-rule' } }
    const page = /\.html?$/i.test(u.pathname)
    if (u.origin !== st.origin || u.pathname.startsWith('/__dsh_design__/') || !(page || /\.css$/i.test(u.pathname))) return { ok: false, reason: 'no-rule' }
    const hit = resolveInRoot(t.root, u.pathname)
    if (!hit || !hit.real) return { ok: false, reason: 'no-rule' }
    const key = String(body.key || path.basename(t.file))
    if (page) {
      let pageReal = ''
      try { pageReal = fs.realpathSync(path.join(t.root, path.basename(key))) } catch { pageReal = '' }
      if (!pageReal || hit.real !== pageReal || path.basename(key) !== key) return { ok: false, reason: 'no-rule' }
      return tracker.editRule(id, { key, loc: body.loc, file: hit.abs, page: true, sel: String(rule.sel || '').slice(0, 400), n: Math.max(0, Math.floor(Number(rule.n) || 0)), css: body.css, name: body.name, requestId: body.requestId, cls: String(rule.cls || '').slice(0, 80) })
    }
    let html = ''
    try { html = fs.readFileSync(path.join(t.root, path.basename(key)), 'utf8') } catch { /* 读不了就当没套外壳 */ }
    const locked = new Set(frameCss(t.root, [html]).map((x) => x.toLowerCase()))
    if (locked.has(path.basename(hit.abs).toLowerCase())) return { ok: false, reason: 'frame' }
    return tracker.editRule(id, { key, loc: body.loc, file: hit.abs, sel: String(rule.sel || '').slice(0, 400), n: Math.max(0, Math.floor(Number(rule.n) || 0)), css: body.css, name: body.name, requestId: body.requestId, cls: String(rule.cls || '').slice(0, 80) })
  }

  /**
   * 「各屏一起改」默认勾不勾（#28）：设计里所有屏（收起来的也算）带这个 class 的元素，是不是都和选中的同一种（sig：picker 算的「标签|class」）。
   * 有一处不一样（.btn 既是按钮又是链接）、读不了、太大：same: false，右侧栏默认只改这一处。
   * 按目录 + class 记一下（各屏的修改时间、大小都没变就不重读），点来点去不用每次全读
   */
  const shareSeen = new Map() // `${root}|${cls}` → { stamp, sigs: Set(sig) }，只留最近 20 个
  /** 体检面板里「部件各屏写得不一样」那一组（#30）：{ session } → { items, more, total }（不是本地文件 / 不到两屏：items 空） */
  async function driftRoute(req, res) {
    if (!admit(req, res)) return
    if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' })
    let body
    try { body = await readBody(req) } catch (e) { return json(res, 400, { error: e.message }) }
    const r = driftOf(String(body.session || ''))
    json(res, 200, r || { items: [], more: 0, total: 0 })
  }

  /** 导出「每个状态各出一张」（#30）：各屏写了哪几个状态 { session } → { map: { key: [{ name, label }] } }（只列写了的屏） */
  async function statesRoute(req, res) {
    if (!admit(req, res)) return
    if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' })
    let body
    try { body = await readBody(req) } catch (e) { return json(res, 400, { error: e.message }) }
    const st = tracker.stateOf(String(body.session || ''))
    const t = st && st.target
    if (!t || t.kind !== 'file') return json(res, 200, { map: {} })
    const map = {}
    for (const k of tracker.scopeFor(t).pages.slice(0, MAX_PAGES)) {
      const list = statesOfFile(path.join(t.root, k))
      if (list.length) map[k] = list
    }
    json(res, 200, { map })
  }

  async function shareCheckRoute(req, res) {
    if (!admit(req, res)) return
    if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' })
    let body
    try { body = await readBody(req) } catch (e) { return json(res, 400, { error: e.message }) }
    const st = tracker.stateOf(String(body.session || ''))
    const t = st && st.target
    const cls = String(body.cls || '')
    const sig = String(body.sig || '')
    if (!t || t.kind !== 'file' || !/^-?[_a-zA-Z][\w-]{0,79}$/.test(cls) || !sig) return json(res, 200, { same: false })
    const files = tracker.scopeFor(t).pages.slice(0, MAX_PAGES)
    const stats = files.map((k) => { try { return fs.statSync(path.join(t.root, k)) } catch { return null } })
    const stamp = files.map((k, i) => (stats[i] ? `${k}:${stats[i].mtimeMs}:${stats[i].size}` : '')).join('|')
    const ck = `${t.root}|${cls}`
    let hit = shareSeen.get(ck)
    if (!hit || hit.stamp !== stamp) {
      const sigs = new Set()
      for (const [i, k] of files.entries()) {
        if (!stats[i]) continue // 刚删掉的屏不算
        if (stats[i].size > 2 * 1024 * 1024) { sigs.add('?'); break }
        try { for (const x of classSigs(fs.readFileSync(path.join(t.root, k), 'utf8'), cls)) sigs.add(x) } catch { sigs.add('?') }
        if (sigs.size > 1) break
      }
      hit = { stamp, sigs }
      shareSeen.delete(ck)
      shareSeen.set(ck, hit)
      while (shareSeen.size > 20) shareSeen.delete(shareSeen.keys().next().value)
    }
    json(res, 200, { target: targetKeyOf(t), same: hit.sigs.size === 1 && hit.sigs.has(sig) })
  }

  /**
   * 调样式交给模型前：每项样式胜出的那条规则在源码第几行（picker 给 { href, sel, n }，这里在设计目录的文件里找）。
   * 只认这个会话预览的本地目录里的文件；开发服务器的样式多半是编译出来的，不找
   */
  async function locateRoute(req, res) {
    if (!admit(req, res)) return
    if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' })
    let body
    try { body = await readBody(req) } catch (e) { return json(res, 400, { error: e.message }) }
    const items = Array.isArray(body.items) ? body.items.slice(0, 12) : []
    json(res, 200, { items: locateRules(tracker.stateOf(String(body.session || '')), items) })
  }

  // ── 远程看的打包缓存 ──────────────────────────────────────────────────────
  // 一屏连同样式、图片打成一整份很贵（3MB 的屏要几十毫秒，而且同步阻塞事件循环），但只要这一屏
  // 用到的文件一个都没动，结果就完全一样。按「每个文件的 mtime + 大小 + inode」判断上次那份还能不能用；
  // 能用就直接给，并带上 ETag：浏览器带 If-None-Match 过来时回 304，body 一个字节都不传。
  // 远程访问的主要成本就在这份 body 上——画布一次要 N 份，切 单页 ↔ 画布、关掉侧栏再开都要再来一遍。
  const bundleCache = new Map() // `${session}|${root}|${v}|${key}` → { etag, root, href, parent, v, picker, body, stamps, bytes }
  let bundleBytes = 0
  const BUNDLE_CACHE_BYTES = 64 * 1024 * 1024 // 存着的字符串总量上限，超了按 LRU 丢
  const BUNDLE_CACHE_MAX = 64
  const BUNDLE_CACHE_ONE = 24 * 1024 * 1024 // 单份太大（图多）就不进缓存，免得一份把整池占满

  function dropBundle(name) {
    const e = bundleCache.get(name)
    if (!e) return
    bundleBytes -= e.bytes
    bundleCache.delete(name)
  }

  /**
   * 目录里有改动（预览服务器的监听报上来的）：这个目录的打包结果全不要了。
   * 印记看不出来的改动（保留 mtime 的覆盖、粗精度盘上同一刻度里改两次、大小没变）靠这个兜住
   */
  function dropBundlesOf(root) {
    const r = path.resolve(root)
    for (const [name, e] of bundleCache) if (e.root === r) dropBundle(name)
  }

  function keepBundle(name, entry) {
    dropBundle(name)
    bundleCache.set(name, entry)
    bundleBytes += entry.bytes
    while (bundleCache.size > BUNDLE_CACHE_MAX || bundleBytes > BUNDLE_CACHE_BYTES) {
      const oldest = bundleCache.keys().next()
      if (oldest.done) break
      dropBundle(oldest.value)
    }
  }

  /**
   * 一个文件现在的样子。inode 也看：编辑器常写临时文件再换名，mtime 可能没变但文件已经换了。
   * 读不到记 '-'，后来才建出来的文件会让判断从 '-' 变成新值，缓存自然失效。
   */
  function stampOf(ref, v, rel) {
    try {
      const f = bundleFile(ref, v, rel)
      if (!f) return '-'
      const s = fs.statSync(f)
      return `${s.mtimeMs}:${s.size}:${s.ino}`
    } catch {
      return '-'
    }
  }

  /**
   * 打包时这个文件从哪读。打包（read）、印记（stampOf）、命中时重算 strict 都走这一套：
   * 旧版本里没有这个文件时，都退回目录里的当前文件，不然退回的那份改了、缓存却不会失效
   */
  function bundleFile(ref, v, rel) {
    const root = typeof ref === 'string' ? ref : ref.root
    let f = ''
    if (v) f = history.fileOf(ref, v, rel) || ''
    // 组件文件（#30）：旧版本只认那一版快照里的，没有就是没有（不拿现在的顶上，不然旧版本会混进新组件）
    if (v && /^components\//.test(rel)) return f
    // 模拟数据和预览一个规矩（serve.js versionMock / mockOf）：旧版本只认那一版自己的 mock.json（那版没有就是没有，
    // 不拿现在的顶上）；现在的是软链接就当没有
    if (rel === MOCK_FILE) {
      if (v) return f
      const p = path.join(root, MOCK_FILE)
      try { return fs.lstatSync(p).isFile() ? p : '' } catch { return '' }
    }
    if (!f && !v) {
      const hit = resolveInRoot(root, '/' + rel.split('/').map(encodeURIComponent).join('/'))
      f = hit && hit.real ? hit.real : ''
    }
    // 字体库（#31）：dsh-fonts/<库 id>.woff2 不进版本记录、也可能被手动删了，从字体库缓存拿（和 serve.js 历史预览一样）
    if (!f && studio.fonts && libFontIdOf(rel)) f = studio.fonts.cached(libFontIdOf(rel)) || ''
    return f
  }

  /** picker.js 的指纹：它被内联进每一份包里，换了就不能再用留着的包 */
  function pickerStamp() {
    try {
      const s = fs.statSync(PICKER_FILE)
      return `${s.size}:${Math.round(s.mtimeMs)}`
    } catch {
      return '-'
    }
  }

  /**
   * 交打包结果：浏览器手上那份就是这份（ETag 按内容算，对上了内容就一样）就 304，让它用自己缓存的。
   */
  function sendBundle(req, res, entry) {
    const headers = {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'private, max-age=0, must-revalidate',
      ETag: entry.etag,
    }
    // 反代可能压缩过：同一份内容的字节表示不止一种，所以是弱校验（W/）
    const inm = String(req.headers['if-none-match'] || '')
    if (inm && inm.split(',').some((x) => x.trim() === entry.etag)) {
      res.writeHead(304, headers)
      res.end()
      return
    }
    headers['Content-Length'] = Buffer.byteLength(entry.body)
    res.writeHead(200, headers)
    res.end(entry.body)
  }

  /** 独立页先去掉原设计的脚本，再加设状态和模拟数据的脚本。执行权限由 CSP 控制。 */
  function stripDesignScripts(text) {
    let out = ''
    let from = 0
    let inScript = false
    for (const token of tokenize(text)) {
      if (token.tag?.name === 'script') {
        if (!inScript) out += text.slice(from, token.start)
        inScript = token.type === 'tag' && !token.tag.selfClosing
        from = token.end
      } else if (token.raw === 'script') {
        from = token.end
      }
    }
    return inScript ? out : out + text.slice(from)
  }

  /** 独立页也能打开设计目录的子页，画布和单文件目标仍然用原来的屏清单。 */
  function nestedBundleScreen(root, key) {
    const parts = key.split('/')
    if (parts.length < 2 || parts.some(part => /^[._]/.test(part)) || parts[0] === 'components') return false
    try {
      let dir = root
      for (const [i, part] of parts.entries()) {
        const child = fs.readdirSync(dir, { withFileTypes: true }).find(entry => entry.name === part)
        if (i === parts.length - 1) return !!child?.isFile()
        if (!child?.isDirectory()) return false
        dir = path.join(dir, part)
      }
    } catch { /* 文件夹已改动或不可读 */ }
    return false
  }

  /** 独立页用查询参数换屏，保留浏览器当前用的主机和接口路径。 */
  function rawNavigation(html, { key, isScreen, scope, strict }) {
    const screenUrl = new URL('https://design.invalid/' + key.split('/').map(encodeURIComponent).join('/'))
    const screenLink = (href) => {
      if (!href || /^(?:[a-z][\w+.-]*:|[/\\]{2})/i.test(href)) return ''
      try {
        const url = new URL(href, screenUrl)
        const pathname = url.pathname
        const next = decodeURIComponent((pathname.endsWith('/') ? pathname + 'index.html' : pathname).slice(1))
        if (url.origin !== screenUrl.origin || !validBundleKey(next) || !isScreen(next)) return ''
        const q = new URLSearchParams({ ...scope, key: next, raw: '1' })
        const state = url.searchParams.get('state')
        if (STATE_RE.test(state || '')) q.set('state', state)
        return `?${q}${url.hash || (href.includes('#') ? '#' : '')}`
      } catch { return '' }
    }

    const mock = strict ? mockExpr() : null
    // 模拟数据也不能在渲染后给严格页面的链接换地址或打开方式。
    const changesLink = (value) => {
      try { return mock.parsePairs(value).some(({ name }) => /^(href|xlink:href|target|ping)$/i.test(name)) }
      catch { return false } // 无效的绑定也不会由模拟数据脚本执行
    }
    let out = ''
    let from = 0
    const replace = (start, end, value = '') => {
      out += html.slice(from, start) + value
      from = end
    }
    for (const token of tokenize(html)) {
      if (token.type !== 'tag') continue
      const { name, attrs } = token.tag
      // 页面自己带的 <base> 也会改变查询参数和锚点的跳转地址。
      if (name === 'base') {
        replace(token.start, token.end)
        continue
      }
      const link = name === 'a' || name === 'area'
      const form = name === 'form'
      let extLink = false
      let targetAttr = null
      let relAttr = null
      if (link && !strict) {
        const hasDownload = attrs.some((a) => a.name === 'download')
        const hrefAttr = attrs.find((a) => a.name === 'href' || a.name === 'xlink:href')
        if (!hasDownload && hrefAttr) {
          const clean = hrefAttr.value.replace(/^[\x00-\x20]+|[\x00-\x20]+$/g, '').replace(/[\t\r\n]/g, '')
          if (/^https?:\/\//i.test(clean) && !screenLink(clean)) {
            targetAttr = attrs.find((a) => a.name === 'target') || null
            const tv = targetAttr ? targetAttr.value.trim().toLowerCase() : ''
            if (!tv || tv === '_self') {
              extLink = true
              relAttr = attrs.find((a) => a.name === 'rel') || null
            }
          }
        }
      }
      for (const attr of attrs) {
        const n = attr.name
        if ((link && n === 'data-dsh-raw-nav') || (strict && (
          (link && (n === 'target' || n === 'ping' || (n === 'data-mock-attr' && changesLink(attr.value))))
          || (form && (n === 'action' || n === 'target')) || n === 'formaction' || n === 'formtarget'
          || n === 'xml:base'
          || ((name === 'animate' || name === 'set') && n === 'attributename' && /^(href|xlink:href|target)$/i.test(attr.value.trim()))
        ))) {
          replace(attr.start, attr.end)
          continue
        }
        if (extLink && attr === targetAttr) {
          replace(attr.start, attr.end, 'target="_blank"')
          continue
        }
        if (extLink && attr === relAttr) {
          const parts = new Set(attr.value.trim().split(/\s+/).filter(Boolean).map((x) => x.toLowerCase()))
          parts.add('noopener')
          parts.add('noreferrer')
          replace(attr.start, attr.end, `rel="${[...parts].join(' ').replace(/"/g, '&quot;')}"`)
          continue
        }
        if (!link || (n !== 'href' && n !== 'xlink:href')) continue
        const href = attr.value.replace(/^[\x00-\x20]+|[\x00-\x20]+$/g, '').replace(/[\t\r\n]/g, '')
        if (href.startsWith('#')) continue
        const next = screenLink(href)
        if (next) replace(attr.start, attr.end, `${n}="${next.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}" data-dsh-raw-nav`)
        else if (strict) replace(attr.start, attr.end, `${n}="#"`)
      }
      if (extLink && (!targetAttr || !relAttr)) {
        const end = token.tag.selfClosing ? token.end - 2 : token.end - 1
        const add = `${targetAttr ? '' : ' target="_blank"'}${relAttr ? '' : ' rel="noopener noreferrer"'}`
        replace(end, end, add)
      }
    }
    return out + html.slice(from)
  }

  /** 正在写的那一页写到哪了（原生画布一次次来问，见 serve.js 的 draftPart）；已经写完收走了给 null */
  function draftOf(t, key, { id, from, en, assetBaseUrl }) {
    if (!/\.html?$/i.test(key) || library.strictRoot(t.root) || market.isStaging(t.root)) return null
    const hit = resolveInRoot(t.root, '/' + key.split('/').map(encodeURIComponent).join('/'))
    if (!hit || (t.scope === 'file' && path.basename(hit.abs) !== path.basename(t.file))) return null
    const d = drafts.get(hit.abs)
    if (!d || String(d.id) !== id) return null
    return draftPart(d, { from, en, tag: appRuntime({ assetBaseUrl, key }) + '<script>' + draftScript(en) + '</script>', map: (text) => absolutize(text, { key, assetBaseUrl }) })
  }

  /**
   * 远程看（手机走外网 / 别的电脑打开 DSH 网页，连不上本机的预览端口）：这一屏连同样式、图片打成一份 HTML（见 bundle.js），
   * 右侧栏拿带 picker 的 JSON；独立页用同源外壳读取 raw=doc，把设计放进不透明源的沙盒 iframe。
   * parent：右侧栏所在的源，picker 只和它说话。v：看旧版本。
   *
   * mode=mcp-app：给对话里的原生画布（MCP Apps 的 ui://）用，见 bundle.js 的 mode。assetBaseUrl 是这个目标的素材网关地址，
   * 旧版本网关不给，全部打进页面。这个模式下还能取：draft=<编号>&from=<位置> 正在写的那一页；comp=<名> 组件卡；mock=1 数据面板背后的小页
   */
  function bundleRoute(req, res) {
    if (!admit(req, res)) return
    const q = new URL(req.url, 'http://x').searchParams
    const session = q.get('session') || ''
    const st = tracker.stateOf(session)
    const t = st && st.target
    if (!t || t.kind !== 'file') return json(res, 404, { error: 'not-file' })
    const key = q.get('key') || path.basename(t.file)
    if (!validBundleKey(key)) return json(res, 400, { error: 'bad key' })
    const v = Math.max(0, Math.floor(Number(q.get('v')) || 0))
    const at = q.get('at')
    if (q.get('targetKey') && !matchesTarget(t, q.get('targetKey'))) return json(res, 409, { error: 'moved' })
    const row = v > 0 ? tracker.versions(session).find(x => x.n === v && (!at || Number(at) === x.at)) : null
    const rawMode = q.get('raw')
    const raw = rawMode === '1' || rawMode === 'doc' || rawMode === 'frame'
    const app = !raw && q.get('mode') === 'mcp-app'
    const assetBaseUrl = app && !v ? q.get('assetBaseUrl') || '' : ''
    if (assetBaseUrl && !isAssetBase(assetBaseUrl)) return json(res, 400, { error: 'bad assetBaseUrl' })
    if (app && q.has('draft')) return json(res, 200, { draft: draftOf(t, key, { id: q.get('draft'), from: q.get('from'), en: q.get('lang') === 'en', assetBaseUrl }) })
    const pages = new Set(v > 0 ? row?.screens : tracker.scopeFor(t).pages)
    const isScreen = (rel) => pages.has(rel) || (raw && !v && t.directory && nestedBundleScreen(t.root, rel))
    if (!isScreen(key)) return json(res, 404, { error: 'no-screen' })
    const scope = { session, targetKey: t.targetKey }
    if (row) {
      scope.v = row.n
      if (row.at != null) scope.at = row.at
    }
    let parent = ''
    try { const u = new URL(q.get('parent') || ''); if (u.protocol === 'http:' || u.protocol === 'https:') parent = u.origin } catch { parent = '' }
    // 一页多状态（#30）：?state=paid 打包时就把 <html data-state> 设好（沙盒里的 srcdoc 没有地址参数，设状态那段读不到）
    const state = STATE_RE.test(q.get('state') || '') ? q.get('state') : ''
    const href = st.origin ? `${st.origin}/${v ? `__dsh_design__/v/${v}/` : ''}${key.split('/').map(encodeURIComponent).join('/')}${state ? '?state=' + state : ''}` : ''
    if (rawMode === '1' || rawMode === 'frame') {
      const file = bundleFile(t, v, key)
      const stat = file ? fs.statSync(file, { throwIfNoEntry: false }) : null
      if (!stat?.isFile() || stat.size > BUNDLE_MAX) return json(res, 404, { error: 'no-screen' })
      return rawMode === '1' ? sendRawShell(res, scope, { key, state }) : sendRawFrame(res)
    }
    const name = `${session}|${t.root}|${v}|${key}|${state}${app ? '|app|' + assetBaseUrl : ''}`
    // fresh=1：右侧栏要求「真的重取」（刷新按钮、目录里刚改过、失败重试）。这种情况下服务端必须重新打包，
    // 不能拿印记去复用——mtime 精度粗的盘（HFS+ 1s、FAT32 2s、部分网络盘）上，同一刻度里改两次、
    // 大小又没变，印记一模一样，光靠标记永远换不出新内容
    const fresh = q.get('fresh') === '1'
    // 打的是哪个目标：右侧栏拿它核对，请求发出后会话换了目录（或预览服务器换了端口）的回包不存进它的缓存
    const whose = { targetKey: t.targetKey, root: t.root, origin: st.origin || '', ...(app && (library.strictRoot(t.root) || market.isStaging(t.root)) ? { foreign: true } : {}) } // foreign：别人做的设计，改过也算（Grok Build 的面板没有沙盒，不跑它的脚本）
    // 先看大小，太大的不读（打包总量也封顶，见 bundle.js）
    const big = new Set() // 有、但太大没读的
    const readRel = (rel) => {
      const f = bundleFile(t, v, rel)
      if (!f) return null
      const s = fs.statSync(f)
      if (s.isFile() && s.size > BUNDLE_MAX) big.add(rel)
      return s.isFile() && s.size <= BUNDLE_MAX ? fs.readFileSync(f) : null
    }
    // 别人做的设计（设计库来的、没改过）：加硬规矩，右侧栏的沙盒也不放行表单
    // 市场来的原版也算（和本地预览、正式打包同一套判定）
    const strictOf = (page) => library.strictHtml(page) || market.strictHtml(page) || (v > 0 && library.strictVersions(t.root))
    if (app && q.has('comp')) {
      const comp = q.get('comp')
      const page = /^[a-z][a-z0-9-]{0,40}$/.test(comp) && readRel(`components/${comp}.html`) ? readRel(key) : null
      if (!page) return json(res, 404, { error: 'no-component' })
      try {
        const strict = strictOf(page)
        const text = compCard(page.toString('utf8'), readRel, key, comp)
        // 卡片不跑脚本（画布给的沙盒也不放行），只要样子
        const lead = strict ? strictMeta('none', assetBaseUrl) : ''
        return json(res, 200, { html: bundle(strict ? defang(text) : text, { key, read: readRel, base: href, lead, mode: 'mcp-app', assetBaseUrl }), ...whose })
      } catch (e) { log(e); return json(res, 500, { error: 'component preview failed' }) }
    }
    if (app && q.get('mock') === '1') {
      const mk = mockOfBuf(readRel(MOCK_FILE), big.has(MOCK_FILE))
      if (!mk) return json(res, 404, { error: 'no-mock' })
      return json(res, 200, { html: '<!doctype html><html><head><meta charset="utf-8"><title>mock</title>' + appRuntime({ key }) + mockScript(mk, { scope: t.designId })
        + `</head><body><script>(${appMockBridge})()</script></body></html>`, ...whose })
    }
    const had = raw || fresh ? null : bundleCache.get(name)
    // 上次那份还能用：用到的文件一个都没动，地址没换（预览端口变了，里面的 <base> 就不一样了），
    // 内联的 picker 没换，而且现在仍然不用加硬规矩——文件没动、信任却变了（退回旧版时记下了别人做的页面）
    // 也不能再给那份没加规矩的。进缓存的都是不加规矩的，所以这里只要看现在是不是要加
    let hit = false
    try {
      hit = !!had && had.href === href && had.parent === parent && had.v === v && had.picker === pickerStamp()
        && [...had.stamps].every(([rel, stamp]) => stampOf(t, v, rel) === stamp)
      if (hit) { const page = readRel(key); hit = !!page && !strictOf(page) }
    } catch {
      hit = false
    }
    if (hit) {
      keepBundle(name, had) // 挪到队尾，当 LRU 用
      return sendBundle(req, res, had)
    }
    if (!raw) dropBundle(name)
    const started = Date.now()
    const picker = raw ? '' : pickerStamp()
    const deps = new Set() // 这一屏用到的文件（含没找到的）：右侧栏看到这些改了才重新打包
    const pre = new Map() // 读之前的印记：和读完后的对不上（打包这段时间里被改、被删）就不进缓存
    const read = (rel) => {
      if (!raw && !deps.has(rel)) { deps.add(rel); pre.set(rel, stampOf(t, v, rel)) }
      return readRel(rel)
    }
    if (!(v > 0)) read.hasCompDir = () => hasCompDir(t.root) // 旧版本：快照里有用到的组件文件才算（见 adopts）
    try {
      const page = read(key)
      if (!page) return json(res, 404, { error: 'no-screen' })
      const strict = strictOf(page)
      const nonce = strict ? crypto.randomBytes(16).toString('base64') : ''
      // 页面写了这个状态才设（老页面自己拿 ?state= 当参数的不动）
      const setState = state ? stateScript(page.toString('utf8'), '?state=' + state) : ''
      // 模拟数据（#30）：读 mock.json 也记进用到的文件（改了就重新打包）；存的键按设计目录分开（右侧栏同一个源里放着几套设计）
      const mk = mockOfBuf(read(MOCK_FILE), big.has(MOCK_FILE)) // 太大的：和预览一样带上运行时、报「太大」
      // 数据里写的本地图片：远程那边够不着预览地址，和页面里的图一样换成 data: 地址
      const over = []
      const mockAssets = mk && !assetBaseUrl ? dataAssets(mk.data, read, BUNDLE_MAX, over, (rel) => big.has(rel)) : null
      // 换不下的图（太大）：不悄悄留成坏图，报进这屏的页面错误（体检、屏上看得到）
      const mockErr = mk ? [mk.err, over.length ? `数据里的图太大，远程看时没带上：${over.slice(0, 3).join('、')}${over.length > 3 ? ' 等' : ''}` : ''].filter(Boolean).join('；') : ''
      const mockTag = mk ? mockScript({ ...mk, assets: mockAssets, err: mockErr }, { scope: t.designId }) : ''
      const scripts = (app ? appRuntime({ assetBaseUrl, key }) : '') + (raw ? '<script>(' + rawLinkBridge + ')(' + (strict ? 'true' : 'false') + ')</script>' : ERR_CATCHER) + setState + mockTag
      const lead = strict ? (raw ? '' : strictMeta(nonce, assetBaseUrl)) + scripts.replaceAll('<script>', `<script nonce="${nonce}">`) : scripts
      // 组件（#30）：先展开（读组件也走 read：记进用到的文件，组件一改就重新打包）；别人做的按原始字节认，展开后再去脚本
      let text = page.toString('utf8')
      try { text = expandPreview(text, read, key).html } catch (e) { log(e) }
      if (strict) text = defang(raw ? stripDesignScripts(text) : text)
      const tail = raw ? '' : inlinePicker(`window.__DSH_READ_FOLDER__=${readDropFolder};\n` + fs.readFileSync(PICKER_FILE, 'utf8'), parent, href, nonce, sigOf(page), { app })
      let html = bundle(text, { key, read, base: href, injectBase: !raw, lead, tail, ...(app ? { mode: 'mcp-app', assetBaseUrl } : {}) })
      if (raw) {
        html = rawNavigation(html, { key, isScreen, scope, strict })
        const tokens = tokenize(html)
        if (strict) {
          html = insertFirst(html, strictMeta(nonce))
        }
        const title = decodeEntities(tokens.find(token => token.raw === 'title')?.text || '').text.trim() || key
        res.writeHead(200, {
          ...RAW_HEADERS,
          'Content-Type': 'application/json; charset=utf-8',
        })
        return res.end(JSON.stringify({ html, strict, title, key, state }))
      }
      // 打包后图片变成 data: 地址，文件名没了：把用到的 AI 示意图记在页面里，导出时照样提醒
      const aiNames = [...deps].filter((x) => isPhotoAsset(x)).map((x) => path.basename(x))
      if (aiNames.length) html = html.replace(lead, () => `${lead}<meta name="ddp-ai-photos" content="${aiNames.join(',').replace(/[^a-z0-9.,-]/gi, '')}">`)
      // 用到的文件太多就不列也不缓存（null = 右侧栏不按文件筛）：一次 stat 两百多个不划算，宁可重新打包
      if (deps.size > 200) return json(res, 200, { html, deps: null, strict, ...whose })
      // strict 那一份里带的是这次现生成的随机 nonce：不复用，也就不进缓存
      if (strict) return json(res, 200, { html, deps: [...deps], strict, ...whose })
      const stamps = new Map([...deps].map((rel) => [rel, stampOf(t, v, rel)]))
      const body = JSON.stringify({ html, deps: [...deps], strict, ...whose })
      // 这几种情况不进缓存：打包这段时间里有文件变了（读之前和读完后的印记对不上：被改、被换、被删，
      // 可能是半新半旧），picker 换了，或者某个文件刚刚才写过（2 秒内的 mtime 说明它还在被反复改，
      // 粗精度盘上这时候的印记不可信）
      const raced = picker !== pickerStamp() || [...stamps].some(([rel, s]) => {
        if (pre.get(rel) !== s) return true
        if (s === '-') return false
        const ms = Number(s.slice(0, s.indexOf(':')))
        return ms >= started || started - ms < 2000
      })
      if (body.length > BUNDLE_CACHE_ONE || raced) return json(res, 200, { html, deps: [...deps], strict, ...whose })
      // ETag 按交出去的内容算：内容不一样 ETag 就一定不一样，浏览器手上的旧内容不会被 304 认成新的
      // （按文件印记算的话，印记看不出来的改动会让新旧两份共用一个 ETag）
      const etag = 'W/"' + crypto.createHash('sha256').update(body).digest('hex').slice(0, 32) + '"'
      const entry = { etag, root: path.resolve(t.root), href, parent, v, picker, body, stamps, bytes: body.length }
      keepBundle(name, entry)
      sendBundle(req, res, entry)
    } catch (e) {
      if (e.code === 'worksUnavailable') throw e
      json(res, 500, { error: e.message })
    }
  }

  const exported = new Set() // 这次运行里导出过的图片（只许在访达里显示这些）

  /** 导出的图片存哪：本地文件预览存设计目录的 exports/，开发服务器存「下载」 */
  function exportDir(session) {
    const st = tracker.stateOf(session)
    if (standalone) return standalone.resolve(path.join(st.target?.directory ? st.target.root : tracker.cwdOf(session), 'exports'), true)
    if (st.target?.directory) return path.join(st.target.root, 'exports')
    return path.join(home, 'Downloads')
  }

  /** 存进导出目录：文件名只留字母数字中文和 -，同名不覆盖（加 -2、-3 …） */
  function writeExport(session, name, ext, buf) {
    const base = String(name || 'design').replace(new RegExp(`\\.${ext}$`, 'i'), '').replace(/[^\w\u4e00-\u9fff-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'design'
    const dir = exportDir(session)
    fs.mkdirSync(dir, { recursive: true })
    // 独占创建（wx）：查名和写入之间别人刚好建了同名文件，也不会盖掉它，换下一个名字
    for (let i = 1; i < 1000; i++) {
      const file = path.join(dir, i === 1 ? `${base}.${ext}` : `${base}-${i}.${ext}`)
      try { fs.writeFileSync(file, buf, { flag: 'wx' }) } catch (e) { if (e.code === 'EEXIST') continue; throw e }
      exported.add(file)
      return file
    }
    throw new Error('too many files with this name')
  }
  function saveExport(res, session, name, ext, buf) {
    try {
      json(res, 200, { path: writeExport(session, name, ext, buf) })
    } catch (e) {
      json(res, 500, { error: e.message })
    }
  }

  /** 导出途中换了设计：还按开始时的那套比一下，对不上就不存（不然 A 的文件会落到 B 的 exports/ 里） */
  const targetKeyOf = designKey
  function targetMoved(res, session, expect) {
    if (typeof expect !== 'string' || !expect || tracker.accepts(tracker.stateOf(session).target, expect)) return false
    json(res, 409, { error: 'designChanged' })
    return true
  }

  async function exportRoute(req, res) {
    if (!admit(req, res)) return
    if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' })
    let body
    try { body = await readBody(req, MAX_EXPORT) } catch (e) { return json(res, 400, { error: e.message }) }
    const buf = Buffer.from(String(body.png || ''), 'base64')
    if (buf.length < 8 || buf.readUInt32BE(0) !== 0x89504e47) return json(res, 400, { error: '不是 PNG' })
    if (targetMoved(res, String(body.session || ''), (body.targetKey || body.target))) return
    saveExport(res, String(body.session || ''), body.name, 'png', buf)
  }

  /**
   * 导出图片 / PDF / PPT 前的组件预检（#30）：截图不经打包，组件出错的红框会被当成正常画面存下来，所以先查。
   * POST { session, keys?, v? } → { pages: [{ page, errors }] }（只列有错的；某一版就从那一版的快照读）
   */
  async function compCheckRoute(req, res) {
    if (!admit(req, res)) return
    if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' })
    let body
    try { body = await readBody(req) } catch (e) { return json(res, 400, { error: e.message }) }
    const st = tracker.stateOf(String(body.session || ''))
    const t = st && st.target
    if (!t || t.kind !== 'file') return json(res, 200, { pages: [] })
    const v = Math.max(0, Math.floor(Number(body.v) || 0))
    // 没挑屏 = 整套：某一版就按那一版存下的屏（后来删掉的屏旧版里还在，截图会截到）
    if (targetMoved(res, String(body.session || ''), body.targetKey || body.target)) return
    const version = v > 0 ? history.find(t, v, body.at) : null
    if (v > 0 && !version) return json(res, 404, { error: 'gone' })
    const allowed = version ? tracker.versions(String(body.session || '')).find(row => row.n === v).screens : tracker.scopeFor(t).pages
    const keys = Array.isArray(body.keys) ? [...new Set(body.keys.filter(k => typeof k === 'string').map(k => k.replace(/^v\d+\|/, '').split(/[?#]/)[0]))].slice(0, 2000) : allowed
    const missing = keys.filter(key => !allowed.includes(key))
    if (missing.length) return json(res, 409, { error: 'scope', files: missing })
    const read = v > 0 ? versionReader(history, t, v) : dirReader(t.root)
    let pages = []
    try { pages = precheckScreens(keys, read) } catch (e) { log(e); return json(res, 500, { error: 'compcheck' }) } // 查不了不当成没错
    json(res, 200, { pages: pages.slice(0, 50).map((x) => ({ page: x.page, errors: x.errors.slice(0, 5).map((d) => ({ code: d.code, message: d.message, file: d.file, line: d.line, fix: d.fix })) })) })
  }

  /**
   * 屏多过上限（#29）：导出用的全部屏，按导出的先后（显示的照右侧栏的顺序，收起来的照设计清单 / 生成先后插回原位），带页面标题（导出的目录、演示的下拉里用）。
   * 右侧栏导出前现问这一份，不靠它自己记的（刚加的屏、改了名的收起来的屏，它都还没轮询到）。没收起来的给空（右侧栏就用显示的这些）
   */
  async function hiddenRoute(req, res) {
    if (!admit(req, res)) return
    if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' })
    let body
    try { body = await readBody(req) } catch (e) { return json(res, 400, { error: e.message }) }
    const session = String(body.session || '')
    const st = tracker.stateOf(session)
    const t = st.target
    const hid = tracker.hiddenScreens(session)
    if (!hid.length) return json(res, 200, { target: targetKeyOf(t), list: [] })
    const on = new Set(hid)
    const all = exportOrder(st.screens, hid, tracker.scopeFor(t).pages)
    const keys = all.slice(0, MAX_PAGES) // 一次最多导出这么多屏，多的（排在最后的）右侧栏提示没导出
    const list = keys.map((key) => {
      let title = ''
      try {
        const fd = fs.openSync(path.join(t.root, key), 'r')
        try { const buf = Buffer.alloc(8192); const n = fs.readSync(fd, buf, 0, buf.length, 0); title = (/<title[^>]*>([^<]{1,120})<\/title>/i.exec(buf.subarray(0, n).toString('utf8')) || [])[1] || '' } finally { fs.closeSync(fd) }
      } catch { title = '' }
      return { key, title: title.replace(/\s+/g, ' ').trim(), hidden: on.has(key) }
    })
    json(res, 200, { target: targetKeyOf(t), list, cut: all.length - keys.length })
  }

  // PDF / PPT 分批传（#29）：几百屏的截图一次传不动，右侧栏每截几十屏传一批，最后一批带 done 再拼。job → { session, pages, bytes, at }
  const docJobs = new Map()
  const sweepDocJobs = () => { const old = Date.now() - DOC_JOB_TTL; for (const [k, j] of docJobs) if (j.at < old) docJobs.delete(k) }
  // 导出到一半退出 / 右侧栏关了：没人再来传，也按时清掉攒着的截图（不等下一次导出）
  ctx.effect(() => { const iv = setInterval(sweepDocJobs, 60 * 1000); if (iv.unref) iv.unref(); return () => { clearInterval(iv); docJobs.clear() } }, 'dsh-design-studio: doc jobs')

  /** 一页截图：JPEG + CSS 尺寸 + 标题 + 跳转链接；不是 JPEG 给 null */
  function docPage(p) {
    const jpg = Buffer.from(String((p && p.jpg) || ''), 'base64')
    const info = jpegInfo(jpg)
    if (!info) return null
    // 页面大小（CSS 像素）：没给或不像话就按图片的一半算（截图是 2 倍）
    const ok = (v) => Number.isFinite(+v) && +v >= 16 && +v <= 30000
    const w = ok(p.w) && ok(p.h) ? +p.w : info.width / 2
    const h = ok(p.w) && ok(p.h) ? +p.h : info.height / 2
    // 跳转链接原样带过去，doc.js 里挑掉不合法的；分批传的链接写的是目标屏的 key（到最后才知道它是第几页）
    return { jpg, w, h, key: typeof p.key === 'string' ? p.key.slice(0, 300) : '', title: String(p.title || '').slice(0, 80), links: Array.isArray(p.links) ? p.links.slice(0, 50) : [] }
  }

  /** 几屏拼成 PDF / PPT：每屏一页，页面大小按那一屏的 CSS 尺寸。带 job 的是分批传：没 done 的只攒着 */
  async function docRoute(req, res) {
    if (!admit(req, res)) return
    if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' })
    let body
    try { body = await readBody(req, MAX_DOC) } catch (e) { return json(res, 400, { error: e.message }) }
    const session = String(body.session || '')
    const job = typeof body.job === 'string' && /^[a-z0-9]{8,40}$/i.test(body.job) ? body.job : ''
    let pages = []
    if (job) {
      sweepDocJobs()
      if (body.cancel) { if (docJobs.get(job)?.session === session) docJobs.delete(job); return json(res, 200, { ok: true }) } // 导出到一半换了设计
      // at：右侧栏说之前已经传了几页。前面传过、这里却没了（等太久被清掉、DSH 重启过），或页数对不上：别拿半截拼，整份重来
      const sent = typeof body.at === 'number' ? Math.max(0, Math.floor(body.at)) : -1
      let j = docJobs.get(job)
      if (!j) {
        if (sent > 0) return json(res, 410, { error: 'jobGone' })
        j = { session, pages: [], bytes: 0, at: Date.now() }
        docJobs.set(job, j)
      }
      if (j.session !== session) return json(res, 400, { error: 'job' })
      if (sent >= 0 && j.pages.length !== sent) { docJobs.delete(job); return json(res, 409, { error: 'jobGone' }) }
      for (const p of Array.isArray(body.pages) ? body.pages.slice(0, DOC_CHUNK) : []) {
        const pg = docPage(p)
        if (!pg) { docJobs.delete(job); return json(res, 400, { error: '不是 JPEG' }) }
        j.bytes += pg.jpg.length
        if (j.pages.length >= MAX_PAGES || j.bytes > DOC_JOB_BYTES) { docJobs.delete(job); return json(res, 413, { error: 'tooBig' }) }
        j.pages.push(pg)
      }
      j.at = Date.now()
      if (!body.done) return json(res, 200, { ok: true, n: j.pages.length })
      docJobs.delete(job)
      pages = j.pages
      // 链接：目标屏的 key 换成第几页（没截上的屏不算）
      const at = new Map(pages.map((p, i) => [p.key, i]))
      // 跳到某个状态（order.html?state=paid）：这次没按状态各出一页就跳到那屏
      const toOf = (k) => (at.has(k) ? at.get(k) : at.has(k.split('?')[0]) ? at.get(k.split('?')[0]) : -1)
      for (const p of pages) p.links = p.links.map((l) => (l && typeof l.key === 'string' ? { x: l.x, y: l.y, w: l.w, h: l.h, to: toOf(l.key) } : l)).filter((l) => l && l.to >= 0)
    } else {
      for (const p of Array.isArray(body.pages) ? body.pages.slice(0, MAX_PAGES) : []) {
        const pg = docPage(p)
        if (!pg) return json(res, 400, { error: '不是 JPEG' })
        pages.push(pg)
      }
    }
    const format = body.format === 'pdf' || body.format === 'pptx' ? body.format : ''
    if (!format) return json(res, 400, { error: 'format 只能是 pdf / pptx' })
    if (!pages.length) return json(res, 400, { error: '没有页面' })
    const title = String(body.title || '').slice(0, 120)
    let buf
    try {
      const bg = String(body.bg || '')
      const opts = { layout: String(body.layout || '').slice(0, 20), cols: body.cols === 2 ? 2 : 1 }
      buf = format === 'pdf' ? makePdf(pages, { title, bg, ...opts }) : makePptx(pages, { title, bg, ...opts })
    } catch (e) {
      return json(res, 400, { error: e.message })
    }
    if (targetMoved(res, session, (body.targetKey || body.target))) return
    saveExport(res, session, body.name, format, buf)
  }

  /** 整套 HTML 演示的参数（导出和公网链接共用）：挑掉不合法、重复的屏；画幅、深浅色、调节值按右侧栏给的。没有屏给 null */
  function packParams(body) {
    const okKey = (k) => typeof k === 'string' && /^[^\\]+\.html?$/i.test(k) && !k.split('/').some((p) => !p || p === '.' || p === '..')
    const seen = new Set()
    const screens = []
    for (const s of Array.isArray(body.screens) ? body.screens.slice(0, PACK_SCREENS) : []) {
      if (!s || !okKey(s.key) || seen.has(s.key)) continue
      seen.add(s.key)
      screens.push({ key: s.key, label: String(s.label || s.key).slice(0, 80), top: s.top === true })
    }
    if (!screens.length) return null
    const dim = (x, d) => (Number.isFinite(+x) && +x >= 64 && +x <= 8000 ? Math.round(+x) : d)
    const tw = body.tweak && typeof body.tweak === 'object' ? body.tweak : null
    const plain = (o) => Object.fromEntries(Object.entries(o && typeof o === 'object' ? o : {}).filter(([k, x]) => typeof k === 'string' && k.length < 80 && (typeof x === 'string' || typeof x === 'number' || x === null || typeof x === 'boolean')).slice(0, 200))
    return {
      screens,
      kind: typeof body.kind === 'string' ? body.kind : 'web',
      w: dim(body.w, 1280),
      h: dim(body.h, 800),
      os: body.os === 'win' ? 'win' : '',
      dark: body.dark === true,
      scheme: body.scheme === 'dark' ? 'dark' : 'light',
      // fonts：外观面板里选了、还没存的字体库字体（只要 id，打包时从字体库缓存读）
      tweak: tw ? { vars: plain(tw.vars), attrs: plain(tw.attrs), fonts: Array.isArray(tw.fonts) ? [...new Set(tw.fonts.map((x) => (x && typeof x === 'object' ? x.id : x)).filter((x) => typeof x === 'string' && /^[a-z0-9-]{1,40}$/.test(x)))].slice(0, 8) : [] } : null,
      title: String(body.title || '').slice(0, 120),
      lang: body.lang === 'en' ? 'en' : 'zh',
      fit: body.fit === true,
    }
  }

  /** 打包一个设计目录（v 是历史版本，0 = 现在的文件）：deps 是读过的相对路径，files 是对应的文件（公网链接按它们判断要不要重新打包） */
  function packDesign(ref, v, params) {
    const root = typeof ref === 'string' ? ref : ref.root
    const version = v > 0 && history.find(ref, v, params.at)
    if (v > 0) {
      if (!version) throw Object.assign(Error('这一版已经不在了'), { code: 'gone' })
      history.contents(ref, version)
    }
    if (typeof ref === 'object') {
      const allowed = version ? history.list(ref).find(row => row.n === v).screens : tracker.scopeFor(ref).pages
      const absent = params.screens.map(s => s.key).filter(key => !allowed.includes(key))
      if (absent.length) throw Object.assign(Error('设计范围已更新'), { code: 'scope', files: absent })
    }
    const deps = new Set()
    const files = new Set()
    const big = new Set() // 有、但太大没读的（数据里绑的图读不了要报出来，不能当没有）
    const versionRow = version ? history.list(ref).find(row => row.n === v) : null
    const settings = versionRow?.settings || params.pageSettings
    const read = (rel) => {
      if (rel === 'page-settings.json' && settings) return Buffer.from(JSON.stringify(settings))
      deps.add(rel)
      const f = bundleFile(ref, v, rel)
      files.add(f || path.join(root, ...rel.split('/')))
      if (!f) return null
      const s = fs.statSync(f)
      if (s.isFile() && s.size > BUNDLE_MAX) big.add(rel)
      return s.isFile() && s.size <= BUNDLE_MAX ? fs.readFileSync(f) : null
    }
    if (!(v > 0)) read.hasCompDir = () => hasCompDir(root) // 旧版本：快照里有用到的组件文件才算（见 adopts）
    const strictOf = (page) => library.strictHtml(page) || market.strictHtml(page) || (v > 0 && library.strictVersions(root))
    const libFont = (id) => {
      const f = studio.fonts && studio.fonts.index.fonts.find((x) => x.id === id)
      const p = f && studio.fonts.cached(id)
      return p ? { family: f.family, weights: f.weights, data: fs.readFileSync(p) } : null
    }
    const viewport = versionRow?.viewports?.[params.screens[0]?.key]
    const overall = viewport ? { kind: viewport.kind, w: viewport.w, h: viewport.h, os: viewport.os, dark: !!version.display?.dark, fit: !!version.display?.fit, tweak: null } : {}
    let pack
    try { pack = buildPack({ ...params, ...overall, viewports: versionRow?.viewports, read, bigOf: (rel) => big.has(rel), strictOf, libFont }) } catch (e) {
      // 打不出来（比如组件有错、缺组件）：带上这次读过和想读的文件，公网链接看着它们，改好了自己重打
      if (e && typeof e === 'object') e.deps = [...files]
      throw e
    }
    return { pack, deps, files: [...files] }
  }

  /**
   * 整套 HTML 演示（#26）：本地文件的设计，所有屏打进一个 .html（见 htmlpack.js），存进 exports/。
   * 屏、版本、画幅、深浅色、外壳、调节滑块还没存的值都按右侧栏眼前的来；不截图，几秒出来
   */
  async function htmlPackRoute(req, res) {
    if (!admit(req, res)) return
    if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' })
    let body
    try { body = await readBody(req, 1024 * 1024) } catch (e) { return json(res, 400, { error: e.message }) }
    const session = String(body.session || '')
    const st = tracker.stateOf(session)
    const t = st && st.target
    if (!t || t.kind !== 'file') return json(res, 400, { error: 'not-file' })
    if (targetMoved(res, session, (body.targetKey || body.target))) return
    const v = Math.max(0, Math.floor(Number(body.n || body.v) || 0))
    if (v && body.targetKey && !body.at) return json(res, 400, { error: 'gone' })
    const params = packParams(body)
    if (!params) return json(res, 400, { error: 'noScreens' })
    let pack, deps
    try {
      ;({ pack, deps } = packDesign(t, v, { ...params, at: body.at, pageSettings: tracker.snapshot(session).pageSettings, ...(v ? { title: (params.title || path.basename(t.root)) + ' (v' + v + ')' } : {}) }))
    } catch (e) {
      // compErr（#30）：哪几屏的组件有错，右侧栏列出来、能点过去
      return json(res, e.code ? 400 : 500, { error: e.code || e.message, ...(e.pages ? { pages: e.pages } : {}), ...(e.files ? { files: e.files.slice(0, 10), message: e.message } : {}) })
    }
    // 打包时会话换了设计：别把 A 的演示存进 B 的 exports/
    if (targetMoved(res, session, (body.targetKey || body.target))) return
    const ai = new Set([...deps].filter((x) => isPhotoAsset(x)).map((x) => path.basename(x)))
    try {
      const file = writeExport(session, v && !new RegExp('(?:^|-)v' + v + '(?:-|$)').test(String(body.name || '')) ? String(body.name || 'design') + '-v' + v : body.name, 'html', Buffer.from(pack.html, 'utf8'))
      json(res, 200, { path: file, ...(v ? { n: v, at: history.find(t, v, body.at)?.at } : {}), count: pack.count, missing: pack.missing, skipped: pack.skipped.slice(0, 20), skippedN: pack.skipped.length, gone: (pack.gone || []).slice(0, 20), goneN: (pack.gone || []).length, ai: ai.size, bytes: pack.html.length })
    } catch (e) {
      json(res, 500, { error: e.message })
    }
  }

  /** 图片格式看文件头，不信文件名 */
  function imageExt(buf) {
    if (buf.length < 12) return ''
    if (buf.readUInt32BE(0) === 0x89504e47) return 'png'
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg'
    if (buf.toString('latin1', 0, 4) === 'GIF8') return 'gif'
    if (buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'webp'
    return ''
  }

  /** 存参考图：本地文件预览存设计目录的 refs/，不然存插件缓存；同名不覆盖 */
  async function refRoute(req, res) {
    if (!admit(req, res)) return
    if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' })
    let body
    try { body = await readBody(req, MAX_EXPORT) } catch (e) { return json(res, 400, { error: e.message }) }
    const buf = Buffer.from(String(body.data || ''), 'base64')
    const ext = imageExt(buf)
    if (!ext) return json(res, 400, { error: '不是图片' })
    const session = String(body.session || '')
    const st = tracker.stateOf(session)
    // 画笔标注带着画的那份设计的目录来：这期间换了设计，别把旧图存进新设计
    if (targetMoved(res, session, body.targetKey)) return
    if (typeof body.root === 'string' && !(st.target && st.target.kind === 'file' && st.target.root === body.root)) return json(res, 409, { error: 'moved' })
    const localDir = !body.newDesign && st.target?.directory ? path.join(st.target.root, 'refs') : ''
    const dir = localDir ? (standalone ? standalone.resolve(localDir, true) : localDir)
      : !body.newDesign && st.target?.scope === 'file' ? path.join(REFS_DIR, st.target.designId) : REFS_DIR
    const base = String(body.name || 'ref').replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[^\w\u4e00-\u9fff-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'ref'
    try {
      fs.mkdirSync(dir, { recursive: true })
      let file = path.join(dir, `${base}.${ext}`)
      for (let i = 2; fs.existsSync(file) && i < 1000; i++) file = path.join(dir, `${base}-${i}.${ext}`)
      fs.writeFileSync(file, buf, { flag: 'wx' })
      json(res, 200, { path: file })
    } catch (e) {
      json(res, 500, { error: e.message })
    }
  }

  async function revealRoute(req, res) {
    if (!admit(req, res)) return
    if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' })
    let body
    try { body = await readBody(req) } catch (e) { return json(res, 400, { error: e.message }) }
    const file = String(body.path || '')
    if (!exported.has(file) || !fs.existsSync(file)) return json(res, 404, { error: 'not exported here' })
    const [cmd, args] = process.platform === 'darwin' ? ['open', ['-R', file]]
      : process.platform === 'win32' ? ['explorer', [`/select,${file}`]]
        : ['xdg-open', [path.dirname(file)]]
    execFile(cmd, args, (e) => { if (e && process.platform !== 'win32') log(e) }) // explorer 正常也返回 1
    json(res, 200, { ok: true })
  }

  /** 手机上看：开 / 关局域网入口，或让开着的手机跟着跳到另一屏 */
  async function phoneRoute(req, res) {
    if (!admit(req, res)) return
    if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' })
    let body
    try { body = await readBody(req) } catch (e) { return json(res, 400, { error: e.message }) }
    const session = String(body.session || '')
    if (!session) return json(res, 400, { error: '缺 session' })
    if (targetMoved(res, session, body.targetKey || body.target)) return
    const target = tracker.stateOf(session).target
    const acceptsPage = value => {
      if (target?.kind !== 'file') return true
      if (!value.startsWith('/') || value.startsWith('//')) return false
      try {
        const pathname = new URL(value, 'http://localhost').pathname
        const key = decodeURIComponent(pathname.slice(1))
        return scopeFor(target).pages.includes(key)
      } catch { return false }
    }
    if (typeof body.follow === 'string') return json(res, acceptsPage(body.follow) ? 200 : 409, { ok: acceptsPage(body.follow) && phone.follow(session, body.follow) })
    if (body.on === false) {
      phone.stop(session)
      return json(res, 200, phone.status(session))
    }
    if (!tracker.snapshot(session).origin) return json(res, 400, { error: '还没有在预览的页面' })
    // keep：右侧栏只是换了一屏，入口已经关了（别处点了停止、闲着自动关）就别重开
    if (body.keep === true && !phone.status(session).on) return json(res, 200, phone.status(session))
    const requested = typeof body.path === 'string' && body.path.startsWith('/') ? body.path : '/'
    const entry = scopeFor(target).entry
    const show = target?.kind === 'file' && requested === '/' && entry ? '/' + encodeURIComponent(entry) : requested
    if (!acceptsPage(show)) return json(res, 409, { error: 'scope' })
    const st = await phone.start(session, show)
    // 二维码一行一串 0 / 1，右侧栏画成 SVG
    json(res, 200, st.on ? { ...st, qr: qrMatrix(st.url).map((row) => row.map((c) => (c ? 1 : 0)).join('')) } : st)
  }

  /**
   * 公网链接（#27，实验）：{ session, on: true, …整套演示的参数 } 开（开着就换参数），{ on: false } 关，
   * { peek: true } 只看状态（连上了带二维码）。只能右侧栏里人点开，不给模型工具
   */
  async function pubShareRoute(req, res) {
    if (!admit(req, res)) return
    if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' })
    let body
    try { body = await readBody(req, 1024 * 1024) } catch (e) { return json(res, 400, { error: e.message }) }
    const session = String(body.session || '')
    if (!session) return json(res, 400, { error: '缺 session' })
    const withQr = (x) => (x.on && x.url ? { ...x, qr: qrMatrix(x.url).map((row) => row.map((c) => (c ? 1 : 0)).join('')) } : x)
    if (body.on === false) {
      pub.stop(session)
      return json(res, 200, { ...pub.status(session), tool: pub.hasTool() })
    }
    // 看状态：顺带说本机有没有 cloudflared（没有的话右侧栏先请人下载）
    if (body.peek === true) return json(res, 200, { ...withQr(pub.status(session)), tool: pub.hasTool() })
    // 人点了「下载」：从 Cloudflare 官方 GitHub 下到插件自己的目录，进度在 peek 里；「取消」停下
    if (body.download === true || body.cancel === true) {
      if (body.cancel === true) pub.cancelTool()
      else pub.fetchTool()
      return json(res, 200, { ...pub.status(session), tool: pub.hasTool() })
    }
    const t = tracker.stateOf(session).target
    if (!t || t.kind !== 'file') return json(res, 400, { error: 'not-file' })
    if (targetMoved(res, session, (body.targetKey || body.target))) return
    const params = packParams(body)
    if (!params) return json(res, 400, { error: 'noScreens' })
    if (params.screens.some(screen => !tracker.scopeFor(t).pages.includes(screen.key))) return json(res, 409, { error: 'scope' })
    const p = { root: t.root, file: t.directory ? '' : t.file, target: t, targetKey: t.targetKey, pageSettings: tracker.snapshot(session).pageSettings, ...params }
    // 右侧栏换了屏、画幅、深浅色：开着就跟着换，没开不新开（开要人点）
    if (body.update === true) return json(res, 200, { ok: pub.update(session, p) })
    const r = await pub.start(session, p, { name: params.title || path.basename(t.root) })
    // 没开起来的原因（没装 cloudflared、打包不出来）start 直接给；开着的照状态给
    const now = pub.status(session)
    json(res, 200, { ...withQr(now.on ? now : { ...now, ...r }), tool: pub.hasTool() })
  }

  // 设计库：我的作品、灵感、打 zip、拖 zip 进来用
  const inspiration = createInspiration({ dir: paths.libraryDir, log })
  const saveLocations = new Map()
  const saveLocationTtl = 10000
  const fallbackSaveLocation = { saveBase: baseFor('', home), saveInProject: false, saveReady: true }
  const pendingSaveLocation = { saveBase: baseFor('', home), saveInProject: false, saveReady: false }

  function saveLocationEntry(id) {
    const entry = saveLocations.get(id)
    if (entry) return entry
    if (saveLocations.size >= 200) {
      const idle = [...saveLocations].find(([, value]) => !value.pending)
      if (!idle) return null
      saveLocations.delete(idle[0])
    }
    const next = { at: 0 }
    saveLocations.set(id, next)
    return next
  }

  function rememberSaveLocation(entry, cwd) {
    const saveBase = baseFor(cwd, home)
    const saveInProject = Boolean(cwd && path.resolve(cwd) !== path.resolve(home) && saveBase === path.resolve(cwd))
    const location = { saveBase, saveInProject, saveReady: true }
    if (entry) Object.assign(entry, { cwd, location, at: Date.now() })
    return location
  }

  function stateSaveLocation(id) {
    if (!id) return fallbackSaveLocation
    const cwd = tracker.cwdOf(id, '')
    const entry = saveLocationEntry(id)
    const fresh = entry?.location && Date.now() - entry.at < saveLocationTtl
    if (cwd) return fresh && entry.cwd === cwd ? entry.location : rememberSaveLocation(entry, cwd)
    if (entry && !entry.pending && !fresh) void sessionCwd(id).catch(log)
    return entry?.location || (entry?.pending ? pendingSaveLocation : fallbackSaveLocation)
  }

  /**
   * 会话目录：跑过工具的会话插件自己记着；新会话（还没跑过工具）问 DSH——先看活着的会话，再查存下来的会话头。
   * 都拿不到给家目录（「用这个开始」就放到 ~/DSH 设计）
   */
  async function sessionCwd(id) {
    const known = tracker.cwdOf(id, '')
    if (known) return known
    const entry = saveLocationEntry(id)
    if (entry?.pending) return entry.pending
    const pending = Promise.resolve().then(() => dshCwd(id)).then(cwd => {
      const current = tracker.cwdOf(id, '') || cwd
      rememberSaveLocation(entry, current)
      return current || home
    }).finally(() => { if (entry) entry.pending = null })
    if (entry) entry.pending = pending
    return pending
  }
  /** DSH 里这个会话的目录（会话头里记的）；问不到回空 */
  async function dshCwd(id) {
    const bound = paths.mode === 'standalone' && tracker.cwdOf(id, '')
    if (bound) return bound
    const ok = (c) => typeof c === 'string' && path.isAbsolute(c) ? c : ''
    try {
      const ss = ctx && typeof ctx.get === 'function' ? ctx.get('sessions') : null
      const live = ss && typeof ss.list === 'function' ? [...ss.list()].find((s) => s && s.id === id) : null
      const c = live && ok(live.header && live.header.cwd)
      if (c) return c
    } catch (e) { log(e) }
    try {
      const q = ctx && typeof ctx.get === 'function' ? ctx.get('sessionQuery') : null
      if (q && typeof q.listSessions === 'function') {
        const rec = (await q.listSessions()).find((r) => r && r.header && r.header.id === id)
        const c = rec && ok(rec.header.cwd)
        if (c) return c
      }
    } catch (e) { log(e) }
    return ''
  }
  const lib = createLibraryRoutes({ home, thumbDir: paths.worksThumbDir, admit, readBody, json, tracker, library, history, inspiration, studio, open, storeLoad: fileStore.load, version: VERSION, exported, log, sessionCwd, vocab: () => market.vocab(), catalog: () => market.view(), marketThumb: (id) => market.thumbFile(id), reaches })
  // 画布上睡着的屏的缩略图（issue #17）
  const canvasThumbs = createCanvasThumbs({
    dir: paths.canvasThumbDir,
    tracker,
    dirs: thumbDirs,
    browser: () => studio.browser,
    trust: () => { try { return library.trustRev() } catch (e) { log(e); return '' } },
    strictRoot: (root) => { try { return library.strictRoot(root) || market.isStaging(root) } catch (e) { log(e); return true } },
    admit,
    json,
    log,
  })
  studio.canvasThumbs = canvasThumbs
  const marketSnapshot = (session) => {
    const snap = tracker.snapshot(session)
    const location = workLocation(snap.target)
    let trial = false
    if (location) { try { trial = Boolean(library.get(location)?.trial) } catch (e) { log(e) } }
    return { ...snap, ...stateSaveLocation(session), ...toggleFields(session), trial, strict: strictScreens(snap) }
  }
  /** 还没装的模板在原生画布里实时看：打成一份 HTML，规矩和预览服务一样（模板自己的脚本不跑、不连外网，只留 picker 换屏） */
  function packStaged(root, key) {
    const read = rel => {
      const hit = resolveInRoot(root, '/' + String(rel).split('/').map(encodeURIComponent).join('/'))
      const stat = hit && fs.statSync(hit.abs, { throwIfNoEntry: false })
      return stat?.isFile() && stat.size <= BUNDLE_MAX ? fs.readFileSync(hit.abs) : null
    }
    const page = read(key)
    if (!page) return ''
    const nonce = crypto.randomBytes(16).toString('base64')
    let text = page.toString('utf8')
    try { text = expandPreview(text, read, key).html } catch (e) { log(e) }
    const lead = strictMeta(nonce) + (appRuntime({ key }) + ERR_CATCHER).replaceAll('<script>', `<script nonce="${nonce}">`)
    // Links between the screens are told apart from those which lead out by this address. Nothing is ever loaded from it.
    const href = new URL(String(key).split('/').map(encodeURIComponent).join('/'), 'https://template.invalid/').href
    const tail = inlinePicker(fs.readFileSync(PICKER_FILE, 'utf8'), '', href, nonce, sigOf(page), { app: true })
    return bundle(defang(stripDesignScripts(text)), { key, read, base: '', lead, tail, mode: 'mcp-app' })
  }
  const mk = createMarketRoutes({ admit, readBody, json, tracker, library, market, open, systemsDir: SYSTEMS_DIR, renderMarketThumb: lib.renderMarketThumb, packPage: packStaged, log, sessionCwd, snapshot: marketSnapshot })

  const routes = { dropreader: dropReaderRoute, importhtml: importHtmlRoute, works: lib.works, workthumb: lib.workthumb, scrthumb: canvasThumbs.route, verthumb: canvasThumbs.verRoute, pack: lib.pack, usezip: lib.usezip, ghauth: lib.ghauth, submit: lib.submit, inspire: lib.inspire, inspimg: lib.inspimg, ...mk, state, toggle: toggleRoute, model: modelRoute, open: openRoute, view: viewRoute, before: beforeRoute, close: closeRoute, history: historyRoute, colors: colorsRoute, showcase: showcaseRoute, art: artRoute, motion: motionRoute, rules: rulesRoute, comps: compsRoute, restore: restoreRoute, replay: transactionRoute('replay'), layout: transactionRoute('layout'), screenop: transactionRoute('screenop'), hidden: hiddenRoute, edit: editRoute, style: styleRoute, sharecheck: shareCheckRoute, compcheck: compCheckRoute, drift: driftRoute, states: statesRoute, bundle: bundleRoute, ref: refRoute, export: exportRoute, doc: docRoute, htmlpack: htmlPackRoute, pubshare: pubShareRoute, reveal: revealRoute, phone: phoneRoute, check: checkRoute, look: lookRoute, browser: browserRoute, locate: locateRoute, tweak: tweakRoute, fonts: fontsRoute, mocksave: mockSaveRoute, annsave: annSaveRoute, fixsave: fixSaveRoute, systems: systemsRoute, frames: framesRoute, systhumb: systhumbRoute, project: projectRoute, impl: implRoute, implcmp: implCmpRoute, renderreply: renderReplyRoute, implshot: implShotRoute }
  for (const [key, handler] of Object.entries(routes)) {
    ctx.effect(() => ctx.webServer.register({
      kind: 'exact',
      path: API + key,
      handler: async (req, res, peer) => {
        if (peer) req[ADMITTED] = peer // 新版 DSH 准入给的 Peer：admit() 认它，见 ADMITTED 的说明
        // 冷启动恢复会话时，state 在返回 Promise 之前就可能同步抛错。保留会话，下一次轮询再试。
        try { await handler(req, res) } catch (e) {
          log(e)
          if (res.headersSent) return
          if (e?.code === 'worksUnavailable') return json(res, 503, { error: e.code })
          json(res, 500, { error: 'internal' })
        }
      },
    }), `dsh-design-studio: ${key} route`)
  }

  // 项目规矩（2.0）：这个会话第一次干活、rules.md 改了以后，开工前给模型一份（同一份不重复给）
  const rulesSent = new Map()
  const designSent = new Map()
  function rulesNote(id, lang, t, record) {
    if (!t || t.kind !== 'file' || t.scope === 'file') return null
    const r = readRules(t.root)
    const prev = record && rulesSent.get(id)
    const foreign = rulesForeign(t.root, r ? r.text : '') // 没有规矩也先判断一次：旧版本装的设计这时记下「包里没带」
    if (!r || !r.text.trim()) { if (prev) rulesSent.delete(id); return null }
    const key = t.root + '\0' + r.fp
    if (prev === key) return null
    if (record) rulesSent.set(id, key)
    return rulesNotice(r.text, t.root, lang, !!prev && prev.startsWith(t.root + '\0'), foreign)
  }

  // 直接取上下文时始终给出当前设计和规矩，不消耗 DSH 的发送记录或手改回执。
  // 传入 messages 时沿用 pre-step 的相关性判断、试用转正和去重。
  async function collectNotices(id, { messages, lang = langOf(messages) } = {}) {
    if (!id) return []
    const sid = String(id)
    if (!disabledStore.isEnabled(sid)) return []
    const user = messages && latestUser(messages)
    if (messages && (!user || startsNewDesign(user))) return []
    const snap = await modelSnapshot(sid)
    const key = designKey(snap.target)
    if (!key || (messages && !relevantDesign(user, snap, messages))) return []
    if (messages) promoteDesign(snap.target)
    const edits = tracker.unreadEdits(sid).slice(0, 20)
    const note = editsNotice(edits, lang, key)
    if (note) note.id = 'studio-edits-' + crypto.createHash('sha256').update(JSON.stringify([sid, key, edits[0].seq, edits.at(-1).seq])).digest('hex').slice(0, 24)
    const design = designNotice(snap, lang)
    const rules = rulesNote(sid, lang, snap.target, !!messages)
    if (!messages) return [note, design, rules].filter(Boolean)

    const last = designSent.get(sid)
    const userId = user.id || user
    const current = (snap.source === 'user' || edits.length || snap.pageSettings?.devices !== undefined
      || Object.values(snap.pageSettings?.screens || {}).some(p => p.current || p.followSource)) && design
    const notes = [
      note, current && (last?.userId !== userId || last?.text !== current.text) ? current : null, rules,
    ].filter(n => n && !messages.some(message => message.id === n.id))
    if (current) designSent.set(sid, { userId, text: current.text })
    else designSent.delete(sid)
    return notes
  }

  // ── 自动发现 ──────────────────────────────────────────────────────────────

  if (typeof ctx.on === 'function') {
    ctx.on('session/event', (session, event) => {
      try {
        if (!session || !event || !session.id) return
        designModel.note(session.id, event)
        tracker.observe(session.id, event)
        if (startsDesign(event)) designBegan(session)
        // 工具跑了很久，别处可能已经关掉了专用模型：DSH 马上要定下一步用哪个，赶在那之前对一次（记录写完才能换，所以排到后面）
        if (event.type === 'tool/result') queueMicrotask(() => { try { designModel.align(session.id) } catch (e) { log(e) } })
      } catch (e) {
        log(e)
      }
    })
    // 会话归档了：它的公网链接马上关（面板进不去了，别让链接一直开到点）。老版本 DSH 没有这个事件，就只是收不到
    ctx.on('workspace/session-archived', (req) => {
      try {
        const id = req && req.sessionId
        if (id) pub.stop(String(id)) // 留下会话开关，取消归档后沿用
      } catch (e) {
        log(e)
      }
    }, { global: true })
    // 用户在右侧栏亲手改了设计：模型下一步开始前补一条说明（DSH 自带的时间、操作卡片提醒也是这么加的），
    // 免得它凭自己之前写的内容接着改、做进项目时用回旧样子（#28）。老版本 DSH 没有这个事件，就只是收不到
    ctx.on('agent/pre-step', async (payload, next) => {
      // dsh-tool-skill 在 next() 内查缓存，先同步其他 DSH 实例改过的开关。
      const id = payload?.agent?.session?.id
      if (id) {
        disabledStore.observe(id)
        try { designModel.align(id) } catch (e) { log(e) } // 一轮做很久时，别处关掉了也能从下一步换回去
      }
      const decision = typeof next === 'function' ? await next() : undefined
      try {
        if (!decision || decision.kind !== 'enter' || !Array.isArray(decision.messages) || (payload && payload.signal && payload.signal.aborted)) return decision
        const notes = await collectNotices(id, { messages: decision.messages })
        if (!notes.length) return decision
        return { ...decision, messages: [...decision.messages, ...notes.map((n) => noticeMessage(n, n.id || crypto.randomUUID()))] }
      } catch (e) {
        log(e)
        return decision
      }
    }, { prepend: true })
    // 模型边说边推的流：写大文件时参数要流好几分钟，靠它提前知道在写哪个文件（老版本 DSH 没有这个事件，就只是收不到）
    ctx.on('agent/assistant-stream', (e) => {
      try {
        const id = e && e.agent && e.agent.session && e.agent.session.id
        if (id && e.frame) tracker.stream(id, e.frame)
      } catch (err) {
        log(err)
      }
    }, { global: true })
  }
}
