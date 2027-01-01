/**
 * 不碰 DSH 的核心逻辑（方便单测）：
 *   parseTarget  用户 / 模型给的地址 → 预览目标
 *   parseKind / parseSize  设计类型（网页 / App / 海报 …）和画幅尺寸
 *   listScreens  一个目录里的几屏（HTML 文件，按生成顺序）
 *   createTracker 每个会话的预览状态，以及从会话事件里自动发现「该预览什么」
 */

import { styleElement } from './edits.js'
import { designWriteScope } from './history.js'
import { tokenize } from './gallery/html.js'
import { identifyTarget, canonicalPath, matchesTarget, fileEntry } from './design-scope.js'
import { atomicWrite, createTransactions, designText, fingerprint, readItem, studioError, withFileLock } from './design-transactions.js'
import { directoryPageSettings, pageSettingsBytes } from './design-page-settings.js'
import { originalOf, metaOfFile, parseMeta } from './look.js'
import { readPages, savePages, patchPages, recoverOriginal, fileOriginal } from './page-settings.js'
import crypto from 'node:crypto'
import fs from 'node:fs'
import { userHome } from './paths.js'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { tokensOf } from './system.js'
import { createJsonStringDecoder } from './draft.js'

const HTML_EXT = /\.html?$/i
const LOCAL_URL = /^(?:https?:\/\/)?(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]):(\d{2,5})(\/[^\s]*)?$/i
// 命令输出里的本机地址（开发服务器启动时会打印）
const URL_IN_TEXT = /\bhttps?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]):(\d{2,5})(\/[^\s"'`<>)\]]*)?/gi
const LIVE_MS = 120000 // 事件时间离现在超过这么久就当是重放历史
const DRAFT_LIVE_MS = 8000 // 草稿写完这么久以内右侧栏才看到：还放一遍（轮询 0.7 秒一次，放一遍三四秒，留足余量）
const CHANGE_LOG = 20 // 记最近几批文件改动（远程看按它补齐两次轮询之间的改动）
const DESIGN_SKILL = 'ui-design'
const ASK_TOOL = 'ask_user_question' // DSH 的提问卡：模型问了、在等用户回答
const DESIGN_META = /<meta[^>]+name=["']?dsh-design\b/i
// 只查看、不启动服务的命令（curl 一下别的项目的端口，不该把那个端口当成在做的设计）
const PROBE_CMD = /\b(curl|wget|httpie|xh|lsof|netstat|ss|nc|telnet|kill|pkill|open|ps)\b/i
// 启动开发服务器的命令，或者服务器启动时打印的那一行
const DEV_CMD = /\b(dev|serve|server|start|preview|watch|vite|next|nuxt|astro|webpack|parcel|storybook|hugo|jekyll|eleventy)\b|http\.server|http-server|live-server|browser-sync/i
const BANNER = /\b(local|listening|running|serving|started|ready|available|preview)\b/i
const SHELL_TOOL = /^(bash|shell|sh|zsh|powershell|pwsh|exec|run_command|terminal)$/i
// 放到后台跑的命令（DSH：bash 带 run_in_background，或前台超时转后台）回一个 job id，输出要用 job_output 去读
const JOB_READ_TOOL = /^(job_output|bash_output|read_job|job_read)$/i
const BG_JOB = /\bbackground job\s+`?([\w.:-]{3,})/i
const MAX_SCREENS = 60 // 右侧最多显示几屏，再多的收起来并提示（画布同时只挂 24 屏，见 client.js 的 LIVE_MAX）
const MAX_ROUTES = 300 // 开发服务器的路由先都记着（只为算出收起了几屏）；再多就是写飞了

// 设计类型：决定右侧用什么画幅显示（网页框、手机、小程序、平板、桌面软件窗口、嵌入式屏幕、海报、幻灯片、邮件、简历、单据证书、数据大屏、图表）
import { KINDS, sizeFits } from './kinds.js'
import { mockOf } from './mock.js'
import { pageUsesComponents, dirReader } from './comp-io.js'
export { KINDS }
const KIND_ALIAS = {
  website: 'web', site: 'web', page: 'web', landing: 'web', dashboard: 'web',
  phone: 'app', mobile: 'app', ios: 'app', android: 'app',
  mini: 'miniprogram', miniapp: 'miniprogram', weapp: 'miniprogram', wechat: 'miniprogram', 小程序: 'miniprogram',
  pad: 'tablet', ipad: 'tablet',
  pc: 'desktop', electron: 'desktop', tauri: 'desktop', mac: 'desktop', macos: 'desktop', windows: 'desktop', win: 'desktop', 桌面: 'desktop', 桌面软件: 'desktop',
  hmi: 'embedded', mcu: 'embedded', stm32: 'embedded', lvgl: 'embedded', qml: 'embedded', qt: 'embedded', 嵌入式: 'embedded', 嵌入式屏幕: 'embedded', 工控屏: 'embedded', 中控屏: 'embedded', 'embedded screen': 'embedded',
  social: 'poster', image: 'poster', banner: 'poster', card: 'poster', flyer: 'poster', cover: 'poster',
  slide: 'slides', deck: 'slides', ppt: 'slides', presentation: 'slides',
  mail: 'email', newsletter: 'email', edm: 'email',
  cv: 'resume', 'résumé': 'resume', 简历: 'resume', 履历: 'resume', 个人简历: 'resume',
  documents: 'document', invoice: 'document', receipt: 'document', quote: 'document', quotation: 'document', certificate: 'document', 'business card': 'document', 单据: 'document', 发票: 'document', 收据: 'document', 报价单: 'document', 证书: 'document', 奖状: 'document', 合同: 'document', 名片: 'document', 单据证书: 'document',
  dataviz: 'bigscreen', datascreen: 'bigscreen', 'data screen': 'bigscreen', 'big screen': 'bigscreen', 大屏: 'bigscreen', 数据大屏: 'bigscreen', 可视化大屏: 'bigscreen', 驾驶舱: 'bigscreen',
  mindmap: 'diagram', 'mind-map': 'diagram', roadmap: 'diagram', architecture: 'diagram', arch: 'diagram', flowchart: 'diagram', 思维导图: 'diagram', 导图: 'diagram', 脑图: 'diagram', 路线图: 'diagram', 技术路线图: 'diagram', 架构图: 'diagram', 图表: 'diagram', 路线图与导图: 'diagram', '路线图·导图': 'diagram',
  dsh: 'dshplugin', 'dsh-plugin': 'dshplugin', dshplug: 'dshplugin', harness: 'dshplugin', dsh插件: 'dshplugin', 'dsh 插件': 'dshplugin',
  frame: 'framed', 外框: 'framed', 自定外框: 'framed', 套外框: 'framed', 外壳: 'framed', 自定义外壳: 'framed',
}

/** 类型名（含常见别名）→ KINDS 里的一个；认不出返回 '' */
export function parseKind(input) {
  const k = String(input || '').trim().toLowerCase()
  if (!k) return ''
  if (KINDS.includes(k)) return k
  return KIND_ALIAS[k] || ''
}

/** 「1080x1920」「1080×1920」→ '1080x1920'；不像尺寸返回 '' */
export function parseSize(input) {
  const m = /^\s*(\d{2,5})\s*[x×*,]\s*(\d{2,5})\s*$/i.exec(String(input || ''))
  if (!m) return ''
  const w = Number(m[1])
  const h = Number(m[2])
  // 64 起：嵌入式小屏（160×80、128×64）；别的类型太小的到 look.js / 右侧栏会退回默认画幅
  if (w < 64 || h < 64 || w > 8000 || h > 8000) return ''
  return `${w}x${h}`
}

/** 右侧显示的几屏：超过上限时留最新生成的，最早的先收起来。keep：正打开的那屏，不在里面也留着（挤掉最早的一屏） */
/** 写的是不是组件文件（某个目录下 components/ 里的 HTML，#30） */
const inCompDir = (abs) => path.basename(path.dirname(String(abs || ''))) === 'components'
/** 下一页正文先到时草稿挂在哪个文件夹：写的是组件（components/x.html）就挂在设计根目录，不挂进 components/ */
const draftDirOf = (abs) => (inCompDir(abs) ? path.dirname(path.dirname(abs)) : path.dirname(abs))

export function listScreens(root, keep = '', order = manifestOrder(root)) {
  const born = screensByBirth(root)
  let kept = born.slice(-MAX_SCREENS)
  if (keep && !kept.includes(keep)) {
    if (kept.length >= MAX_SCREENS) kept.shift()
    // 按创建顺序放回原位（打开文件夹取的是最早的一屏，别排到最后）；不在顶层的（一般不会有）放最后
    kept = born.includes(keep) ? born.filter((x) => x === keep || kept.includes(x)) : [...kept, keep]
  }
  return inManifestOrder(kept, order)
}

/**
 * 导出用的全部屏（#29）：右侧栏显示的（拖过顺序的照拖过的）+ 收起来的，照全部屏的顺序（order：设计清单 / 生成先后）把收起来的插回原位，
 * 打开的是最早那屏（index）时它还排第一。不在 order 里的收起来的接在最后；同一屏只出一次
 */
export function exportOrder(shown, hidden, order) {
  const rank = new Map((order || []).map((k, i) => [k, i]))
  const hid = [...new Set(hidden || [])]
  const out = []
  const seen = new Set()
  const put = (k) => { if (!seen.has(k)) { seen.add(k); out.push(k) } }
  let j = 0
  for (const k of shown || []) {
    const r = rank.get(k)
    if (r !== undefined) while (j < hid.length && (rank.has(hid[j]) ? rank.get(hid[j]) : Infinity) < r) put(hid[j++])
    put(k)
  }
  while (j < hid.length) put(hid[j++])
  return out
}

/** 目录里所有的屏。按文件名找、改全套的时候用这个，别漏掉收起来的 */
export function allScreens(root, order = manifestOrder(root)) {
  return inManifestOrder(screensByBirth(root), order)
}

/** 顶层的 HTML 文件，按创建时间（= 模型生成的顺序）排 */
function screensByBirth(root) {
  let dirents
  try { dirents = fs.readdirSync(root, { withFileTypes: true }) } catch { return [] }
  const out = []
  for (const d of dirents) {
    // . 开头是隐藏文件，_ 开头当草稿 / 模型的临时探针（_probe.html、_layout.html），都不算一屏
    if (!d.isFile() || !HTML_EXT.test(d.name) || d.name.startsWith('.') || d.name.startsWith('_')) continue
    let born = 0
    try {
      const st = fs.statSync(path.join(root, d.name))
      born = st.birthtimeMs || st.ctimeMs
    } catch { continue }
    out.push({ name: d.name, born })
  }
  out.sort((a, b) => a.born - b.born || a.name.localeCompare(b.name))
  return out.map((x) => x.name)
}

/** 有设计清单（design.json，从设计库来的模板 / 分享过的设计）：按清单里的顺序排，清单外的（模型后加的）按创建时间排在后面 */
function inManifestOrder(names, order) {
  if (!order.length) return names
  const rank = new Map(order.map((f, i) => [f.toLowerCase(), i]))
  const listed = names.filter((x) => rank.has(x.toLowerCase())).sort((a, b) => rank.get(a.toLowerCase()) - rank.get(b.toLowerCase()))
  return [...listed, ...names.filter((x) => !rank.has(x.toLowerCase()))]
}

function readDesignManifest(root) {
  try {
    const file = path.join(root, 'design.json')
    const st = fs.lstatSync(file)
    if (!st.isFile() || st.size > 256 * 1024) return null
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch { return null }
}

function designAccent(root, manifest) {
  if (typeof manifest?.accent === 'string' && manifest.accent.length <= 128 && manifest.accent.trim()) return manifest.accent.trim()
  try {
    const file = path.join(root, 'tokens.css')
    const st = fs.lstatSync(file)
    if (!st.isFile() || st.size > 256 * 1024) return ''
    const vars = tokensOf(fs.readFileSync(file, 'utf8'))
    const names = Object.keys(vars).filter(n => !/ink|text|fg|on-|soft|veil|line|muted|bg/i.test(n))
    let key = names.find(n => /(?:^|-)(?:primary|brand)(?:-(?:500|base|main|default))?$/i.test(n)) || names.find(n => /primary|brand|accent/i.test(n))
    const seen = new Set()
    while (key && !seen.has(key)) {
      seen.add(key)
      const value = vars[key]?.trim() || ''
      const alias = /^var\(\s*(--[\w-]+)\s*\)$/.exec(value)
      if (!alias) return value.length <= 128 ? value : ''
      key = alias[1]
    }
  } catch { /* A first draft can precede its stylesheet. */ }
  return ''
}

/** design.json 里 screens 的文件名（读不了、写错了都当没有） */
export function manifestOrder(root, m = readDesignManifest(root)) {
  if (!m || !Array.isArray(m.screens)) return []
  return m.screens.map((s) => (s && typeof s.file === 'string' ? s.file : typeof s === 'string' ? s : '')).filter((f) => f && !/[\\/]/.test(f) && HTML_EXT.test(f)).slice(0, MAX_SCREENS)
}

/** 开发服务器上要并排看的几个路由 */
function normRoutes(list) {
  if (!Array.isArray(list)) return null
  const out = []
  for (const r of list) {
    let s = String(r || '').trim()
    if (!s) continue
    const m = LOCAL_URL.exec(s)
    if (m) s = m[3] || '/'
    if (!s.startsWith('/')) s = '/' + s
    if (!out.includes(s)) out.push(s)
    if (out.length >= MAX_ROUTES) break
  }
  return out.length ? out : null
}

/** Windows 上 DSH 用 Git Bash 跑命令，模型给的路径常是 /c/Users/… 这种写法：换成 C:\\Users\\…；别的系统原样 */
export function fromBashPath(p, platform = process.platform) {
  if (platform !== 'win32') return p
  const m = /^\/([a-zA-Z])(?:\/(.*))?$/.exec(p)
  return m ? `${m[1].toUpperCase()}:\\${(m[2] || '').replace(/\//g, '\\')}` : p
}

/**
 * @returns {{ kind: 'file', file, root } | { kind: 'proxy', port, path }}
 * @throws Error 带中文说明
 */
export function parseTarget(input, cwd = userHome(), home = userHome()) {
  let s = String(input || '').trim()
  // Windows「复制为路径」会带一对引号："C:\a\b.html"
  const q = /^(["'“])(.*)(["'”])$/.exec(s)
  if (q && (q[1] === q[3] || (q[1] === '“' && q[3] === '”'))) s = q[2].trim()
  if (!s) throw new Error('地址是空的')
  if (/^\d{2,5}$/.test(s)) return proxyTarget(Number(s), '/')
  const m = LOCAL_URL.exec(s)
  if (m) return proxyTarget(Number(m[2]), m[3] || '/')
  if (/^https?:\/\//i.test(s)) throw new Error('只能预览本机的页面：本地 HTML 文件，或 localhost 上的开发服务器')
  let p = null
  // 标准的 file:// 地址交给 Node 转（Windows 上是 file:///C:/…，直接去掉前缀会变成 /C:/…）
  if (/^file:\/\//i.test(s)) try { p = fileURLToPath(s) } catch { /* file://~/… 之类的写法，按下面的老办法 */ }
  const full = (x) => {
    x = fromBashPath(x)
    if (x === '~' || x.startsWith('~/') || x.startsWith('~\\')) x = path.join(home, x.slice(1))
    return path.resolve(cwd, x)
  }
  if (p === null) {
    const raw = s.replace(/^file:\/\//i, '')
    p = raw
    // %20 之类按网址解开；但文件名里本来就带 %（「浏览…」选的、拖进来的都是原样路径）且原样存在时，别解
    if (raw.includes('%') && !fs.existsSync(full(raw))) {
      try { p = decodeURIComponent(raw) } catch { /* 原样用 */ }
    }
  }
  p = full(p)
  let st
  try { st = fs.statSync(p) } catch { throw new Error(`找不到：${p}`) }
  if (st.isDirectory()) {
    // 有 index.html 开它；没有就开最先做的那屏（设计目录一屏一个文件，画布上会把同目录的几屏都排出来）
    const files = allScreens(p)
    const first = files.find(file => file === 'index.html') || files.find(file => file.toLowerCase() === 'index.html') || files[0]
    if (!first) {
      try { fs.readdirSync(p) } catch (e) { throw new Error(`读不了这个文件夹（${e.code === 'EACCES' || e.code === 'EPERM' ? '没有权限' : e.code || e.message}）：${p}`) }
      throw new Error(`这个文件夹里没有 HTML 文件：${p}`)
    }
    p = path.join(p, first)
  } else if (!HTML_EXT.test(p)) {
    throw new Error(`只能预览 .html 文件：${p}`)
  }
  return { kind: 'file', file: p, root: path.dirname(p), ...(st.isDirectory() ? { directory: true } : {}) }
}

function proxyTarget(port, pathname) {
  if (!(port >= 1 && port <= 65535)) throw new Error(`端口不对：${port}`)
  return { kind: 'proxy', port, path: pathname.startsWith('/') ? pathname : '/' + pathname }
}

/** 预览服务器上的地址 */
export function urlFor(target, origin) {
  if (target.kind === 'file') {
    const rel = path.relative(target.root, target.file).split(path.sep).map(encodeURIComponent).join('/')
    return `${origin}/${rel}`
  }
  return origin + target.path
}

// The standalone listener may be rebound while an older canvas is still open.
// Keep the capability out of saved targets, route keys and native DSH URLs.
export const PREVIEW_TOKEN = '__ds_preview_token'
export function withPreviewToken(url, generation) {
  if (!url || !generation) return url
  const at = url.indexOf('#')
  const base = at < 0 ? url : url.slice(0, at)
  return base + (base.includes('?') ? '&' : '?') + PREVIEW_TOKEN + '=' + generation + (at < 0 ? '' : url.slice(at))
}

/** 工具栏上显示的短名字 */
export function labelOf(target) {
  return target.kind === 'file' ? path.basename(target.file) : `localhost:${target.port}${target.path === '/' ? '' : target.path}`
}

export function sameTarget(a, b) {
  if (!a || !b || a.kind !== b.kind) return false
  return a.kind === 'file' ? a.file === b.file : a.port === b.port && a.path === b.path
}

/** 工具参数（JSON 字符串或对象）里的写文件路径；不是写文件返回 '' */
const WRITE_TOOL = /^(write|edit|multi_?edit|create_file|str_replace\w*)$/i

function writtenPath(name, args) {
  if (!WRITE_TOOL.test(String(name || ''))) return ''
  let a = args
  if (typeof a === 'string') {
    try { a = JSON.parse(a) } catch { return '' }
  }
  if (!a || typeof a !== 'object') return ''
  const p = a.file_path || a.filePath || a.path
  return typeof p === 'string' ? p : ''
}

function textsOf(content) {
  if (typeof content === 'string') return [content]
  if (!Array.isArray(content)) return []
  return content.filter((c) => c && c.type === 'text' && typeof c.text === 'string').map((c) => c.text)
}

/** HTML 文件里写了 <meta name="dsh-design">（设计技能让模型写的类型标记）就是设计稿 */
export function isDesignHtml(file) {
  try {
    const fd = fs.openSync(file, 'r')
    try {
      const buf = Buffer.alloc(65536)
      const n = fs.readSync(fd, buf, 0, buf.length, 0)
      return DESIGN_META.test(buf.subarray(0, n).toString('utf8'))
    } finally { fs.closeSync(fd) }
  } catch { return false }
}

/** 用户自己调了设计技能（输入框里打 /ui-design） */
function userLoadedSkill(data) {
  if (!data || !data.source || data.source.kind !== 'user') return false
  const c = data.content
  const text = typeof c === 'string' ? c : Array.isArray(c) ? c.filter((b) => b && b.type === 'text').map((b) => b.text).join('\n') : ''
  return new RegExp(`<skill_content[^>]*name=["']${DESIGN_SKILL}["']|^\\s*/${DESIGN_SKILL}\\b`, 'm').test(text)
}

/** 这件事说明 AI 在这个会话里动手做设计了：加载设计技能，或调预览工具 */
export function startsDesign(event) {
  const d = event?.data || {}
  if (event?.type === 'user/message') {
    if (!userLoadedSkill(d)) return false
    const all = typeof d.content === 'string' ? d.content : d.content.filter((b) => b?.type === 'text').map((b) => b.text).join('\n')
    if (new RegExp(`<skill_content[^>]*name=["']${DESIGN_SKILL}["']`).test(all)) return true
    const text = typeof d.content === 'string' ? d.content : d.content.find((b) => b?.type === 'text')?.text || ''
    // 命令只认开头那句，后面是空白、结尾或中文。正文、代码里提到的，和 /ui-design/api、/ui-design?x=1 这样的地址都不是
    return new RegExp(`^\\s*/${DESIGN_SKILL}(?=[.,:;!]?(?:\\s|$)|[^\\x00-\\x7f])`).test(text)
  }
  return event?.type === 'tool/call' && (d.name === 'preview_page' || (d.name === 'skill' && argsOf(d.arguments).name === DESIGN_SKILL))
}

function argsOf(a) {
  if (a && typeof a === 'object') return a
  try { return JSON.parse(a) || {} } catch { return {} }
}

/**
 * 这条命令输出里有没有「开发服务器起来了」的地址：只认 bash 跑的启动命令（或输出里像启动信息的那一行），
 * curl / wget 之类只是去看别的端口的不算。
 */
export function devServerIn(command, text, skipPorts = new Set()) {
  const cmd = String(command || '')
  if (PROBE_CMD.test(cmd.replace(/\b(dev|serve|server|start|preview)\b/gi, ''))) return null
  const lines = String(text || '').split('\n').filter((l) => /https?:\/\//i.test(l) && (DEV_CMD.test(cmd) || BANNER.test(l)))
  return lines.length ? serverUrlIn(lines.join('\n'), skipPorts) : null
}

/** 命令输出里最后一个本机地址（开发服务器常常先打 Local: 再打 Network:，取 localhost 那个） */
// ── 预览里直接改字：在 HTML 源码的文字部分里找到那一处换掉 ──────────────────────

/** 一份文件内容的指纹（撤销改字时核对文件后来没被别处改过） */
export const sigOf = (text) => crypto.createHash('sha1').update(String(text)).digest('hex').slice(0, 16)

// 转义写法放前面：「Research &」在源码里是「Research &amp;」，先试 & 会只吃掉一个 &、把 amp; 留在原地（撤销改字时写坏）
const ENT = {
  '&': '(?:&amp;|&#0*38;|&#x0*26;|&)',
  '<': '(?:&lt;|&#0*60;|&#x0*3c;|<)',
  '>': '(?:&gt;|&#0*62;|&#x0*3e;|>)',
  '"': '(?:&quot;|&#0*34;|&#x0*22;|")',
  "'": "(?:&apos;|&#0*39;|&#x0*27;|')",
}
const WS_SRC = '(?:\\s|&[nN][bB][sS][pP];|&#0*160;|&#[xX]0*[aA]0;)+'
const escHtml = (x) => x.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

const entityPattern = src => src.replace(/[a-z]/g, ch => '[' + ch + ch.toUpperCase() + ']')
/** 页面上看到的一段字（空白已合并）→ 匹配它在源码里各种写法的正则 */
function textPattern(text, insensitive = false) {
  let src = ''
  for (const ch of text) {
    if (/\s/.test(ch)) { if (!src.endsWith(WS_SRC)) src += WS_SRC }
    else src += ENT[ch] ? entityPattern(ENT[ch]) : ch.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')
  }
  return new RegExp(src, insensitive ? 'gi' : 'g')
}

const SKIP_TAG = /^(?:script|style|textarea|noscript|template|title)$/i
const isVisText = t => t && t.type === 'text' && (!t.raw || t.raw === 'xmp' || t.raw === 'plaintext')

function* textMatches(html, re) {
  const tokens = tokenize(html)
  const stack = []
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]
    if (t.type === 'tag' && SKIP_TAG.test(t.tag.name) && (!t.tag.selfClosing || t.tag.name === 'template')) stack.push(t.tag.name)
    else if (t.type === 'endtag' && stack.length) {
      const idx = stack.lastIndexOf(t.tag.name)
      if (idx >= 0) stack.length = idx
    }
    if (stack.length || !isVisText(t)) continue
    // 正文里的字面 < 会单独分词，仍属于相邻的同一个 DOM 文字节点。
    let end = t.end
    while (isVisText(tokens[i + 1]) && tokens[i + 1].raw === t.raw && tokens[i + 1].start === end) end = tokens[++i].end
    for (const match of html.slice(t.start, end).matchAll(re)) yield { at: t.start + match.index, raw: match[0] }
  }
}

/**
 * 把 HTML 里第 nth 处（从 0 数，只数页面上看得到的文字，按出现顺序）before 换成 after。
 * before / after 是页面上看到的样子（空白合并过）；after 会转义成 HTML。
 * @returns {{ ok: true, html } | { ok: false, reason: 'empty' | 'not-found' }}
 */
export function replaceText(html, before, after, nth = 0, raw = '') {
  const norm = (x) => String(x || '').replace(/[\s\u00a0]+/g, ' ').trim()
  const from = norm(before)
  const to = norm(after)
  if (!from || !to) return { ok: false, reason: 'empty' }
  for (const insensitive of [false, true]) {
    let seen = 0
    for (const match of textMatches(html, textPattern(from, insensitive))) {
      if (seen++ !== nth) continue
      // Undo restores the original spelling of entities, whitespace and transformed text.
      const rawOk = typeof raw === 'string' && raw && !/<[a-zA-Z\/!?]/.test(raw) && new RegExp(`^(?:${textPattern(to).source})$`, 'i').test(raw)
      if (raw && !rawOk) return { ok: false, reason: 'changed' }
      const put = rawOk ? raw : escHtml(to)
      const out = html.slice(0, match.at) + put + html.slice(match.at + match.raw.length)
      let next = 0
      for (const found of textMatches(out, textPattern(to))) {
        if (found.at >= match.at) break
        next++
      }
      return { ok: true, html: out, nth: next, orig: match.raw }
    }
    if (seen) break // The picker counts exact-case occurrences, even when nth is now out of range.
  }
  return { ok: false, reason: 'not-found' }
}

// ── 预览里调样式：在 HTML 源码里找到那个元素的开头标签，把改的样式并进它的 style 属性 ─────────

/** 开头标签（属性值里可以有 >）；注释整块跳过，脚本 / 样式 / 模板这类连内容一起跳过（模板里的元素不在页面上；<SCRIPT> 大写也算） */
const TAG_SCAN = /<!--[\s\S]*?-->|<(script|style|textarea|title|template)\b(?:[^>"']|"[^"]*"|'[^']*')*>[\s\S]*?<\/\1\s*>|<([a-zA-Z][\w-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/gi
const ATTR = /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g
/**
 * 能调的几项（文字、颜色、间距、边框与阴影、布局与尺寸五组）；值只许数字、单位、颜色、var(--x)、关键字这类，
 * 引号、分号、尖括号、冒号、斜杠、反斜杠一律不收（url(、expression 另外挡）。
 * 负数（-0.02em）、小数（1.5）、auto、百分比、fit-content、多层阴影（0 4px 12px rgba(0, 0, 0, 0.12)）都收
 */
export const STYLE_PROPS = ['font-size', 'font-weight', 'color', 'background', 'border-radius', 'padding-top', 'padding-right', 'padding-bottom', 'padding-left', 'gap',
  'line-height', 'letter-spacing', 'text-align', 'opacity',
  'margin-top', 'margin-right', 'margin-bottom', 'margin-left',
  'border-width', 'border-style', 'border-color', 'box-shadow',
  'flex-direction', 'justify-content', 'align-items', 'width', 'height']
const STYLE_VALUE = /^[\w\s#%.,()+-]{1,160}$/
/** 值最长几个字：阴影（多层的）放宽到 160，别的 80 */
const styleMax = (prop) => (prop === 'box-shadow' ? 160 : 80)

function attrsOf(s) {
  const out = {}
  ATTR.lastIndex = 0
  for (let m = ATTR.exec(s); m; m = ATTR.exec(s)) {
    const k = m[1].toLowerCase()
    if (!(k in out)) out[k] = { v: m[2] ?? m[3] ?? m[4] ?? '', at: m.index, len: m[0].length }
  }
  return out
}

/**
 * 页面上那个元素在源码里是哪个开头标签。loc：{ tag, n（页面上第几个这种标签）, total（页面上一共几个）, id, cls（页面上的类） }。
 * 页面上和源码里这种标签一样多：按第几个找，再核对 id 和类（页面脚本可能加了类，源码里的类都在就行）；
 * 对不上（页面脚本加过元素）：只认 id 和类完全一样、而且只有一个的。都不行就算找不到，宁可交给模型也别改错地方。
 */
export function findTag(html, { tag, n = 0, total = -1, id = '', cls = [] } = {}) {
  const name = String(tag || '').toLowerCase()
  if (!/^[a-z][\w-]*$/.test(name)) return null
  const list = []
  TAG_SCAN.lastIndex = 0
  for (let m = TAG_SCAN.exec(html); m; m = TAG_SCAN.exec(html)) {
    if (m[1] || !m[2] || m[2].toLowerCase() !== name) continue
    list.push({ start: m.index, end: m.index + m[0].length, name: m[2], attrs: m[3] || '' })
  }
  const want = new Set((Array.isArray(cls) ? cls : []).map(String))
  const classesOf = (x) => { const a = attrsOf(x.attrs); return { id: a.id ? a.id.v : '', cls: a.class ? a.class.v.split(/\s+/).filter(Boolean) : [] } }
  const same = (x) => { const a = classesOf(x); return a.id === String(id || '') && a.cls.length === want.size && a.cls.every((k) => want.has(k)) }
  const x = list[n]
  if (x && total === list.length) {
    const a = classesOf(x)
    if (a.id === String(id || '') && a.cls.every((k) => want.has(k))) return x
  }
  const hits = list.filter(same)
  return hits.length === 1 ? hits[0] : null
}

/** style 属性按 ; 拆成一条条（括号、引号里的不拆，比如 url(data:…;base64,…)） */
function splitDecls(s) {
  const out = []
  let depth = 0
  let q = ''
  let cur = ''
  for (const ch of s) {
    if (q) { if (ch === q) q = ''; cur += ch; continue }
    if (ch === '"' || ch === "'") q = ch
    else if (ch === '(') depth++
    else if (ch === ')') depth = Math.max(0, depth - 1)
    else if (ch === ';' && !depth) { out.push(cur); cur = ''; continue }
    cur += ch
  }
  out.push(cur)
  return out.map((d) => d.trim()).filter(Boolean)
}

/**
 * 把 css（属性 → 值，值为空 = 去掉这一条）并进原来的 style（已解开实体的文字）：改过的原地换（同名的几条只留一条），新的放最后；
 * 写 background 时去掉 background-color / -image，写 border-width / -style / -color 时去掉四边各自的那项（不然前后打架）。
 * 原来那条后面还写着会盖过它的简写（margin-top 在前、margin 在后；line-height 在前、font 在后）：挪到最后，不然原地换了也白换。
 * 自定义属性（--x）区分大小写，原样留着。
 */
export function mergeStyle(style, css) {
  const decls = declsOf(style)
  for (const [k, v] of Object.entries(css || {})) {
    const prop = k.toLowerCase()
    const kills = KILLS[prop]
    if (kills) for (let i = decls.length - 1; i >= 0; i--) if (kills.includes(decls[i][0])) decls.splice(i, 1)
    let i = decls.findIndex(([p]) => p === prop)
    for (let j = decls.length - 1; j > i && i >= 0; j--) if (decls[j][0] === prop) decls.splice(j, 1)
    if (!v) { if (i >= 0) decls.splice(i, 1); continue }
    const over = OVERRIDERS[prop]
    if (i >= 0 && over && decls.slice(i + 1).some(([p]) => p !== prop && over.includes(p))) { decls.splice(i, 1); i = -1 }
    if (i >= 0) decls[i][1] = v
    else decls.push([prop, v])
  }
  return decls.map(([p, v]) => `${p}: ${v}`).join('; ')
}

/** 属性值里的实体解回来（style 里用得到的：引号、&、尖括号） */
const unAttr = (s) => String(s)
  .replace(/&(quot|#0*34|#x0*22);/gi, '"').replace(/&(apos|#0*39|#x0*27);/gi, "'")
  .replace(/&(lt|#0*60|#x0*3c);/gi, '<').replace(/&(gt|#0*62|#x0*3e);/gi, '>').replace(/&(amp|#0*38|#x0*26);/gi, '&')

/** 只留能调的那几项、值合规的；一项都不剩返回 null */
export function cleanCss(css) {
  const out = {}
  for (const [k, v] of Object.entries(css && typeof css === 'object' ? css : {})) {
    const prop = String(k).toLowerCase()
    const val = String(v ?? '').trim()
    if (!STYLE_PROPS.includes(prop)) continue
    if (val && (!STYLE_VALUE.test(val) || val.length > styleMax(prop) || /url\s*\(|expression/i.test(val))) continue
    out[prop] = val
  }
  return Object.keys(out).length ? out : null
}

/** 选择器写法统一：去引号、:: → :、空白压成一个、组合符和括号两边不留空格 */
const normSel = (s) => String(s || '').replace(/["']/g, '').replace(/::/g, ':').replace(/\s+/g, ' ').replace(/ ?([>+~,()]) ?/g, '$1').trim()

/**
 * 一条样式规则在源码（.css，或 HTML 里的 <style>）的第几行。
 * sel 是浏览器给的（规范化过：组合符两边加空格、属性值加双引号），源码里可能写得紧凑、换了引号、多了换行：都认（大小写照原样比）。
 * 不用拼正则：逐个字符找规则开头的「{」，把它前面那段选择器统一写法后比较，一遍扫完。
 * n：同样选择器的第几条（源码顺序，@media 里的也算）。找不到给 0
 */
export function findRule(text, sel, n = 0) {
  const r = ruleAt(text, sel, n)
  return r ? r.src.slice(0, r.at).split('\n').length : 0
}

/** 注释换成空格（位置、行号不变），找规则、拆声明时用它，改的时候照位置改原文 */
const blankComments = (text) => String(text || '').replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))

/** 第 n 条选择器是 sel 的规则：{ at: 选择器开头, brace: 「{」的位置, src: 去掉注释的全文 }；找不到给 null */
function ruleAt(text, sel, n = 0) {
  const want = normSel(sel)
  if (!want || want.length > 400) return null
  const raw = String(text || '')
  // HTML 只看 <style> 里面（脚本、正文里像 CSS 的字不算）；HTML 注释、<script>、<template> 里写着的 <style> 浏览器不当样式表，也不算
  // （本页同类一起改会照这里找到的位置写回 HTML，不能写进脚本里）。CSS 注释只在这几段里换成空格
  const regions = []
  let src
  if (/<style\b/i.test(raw)) {
    const re = /<!--[\s\S]*?(?:-->|$)|<(script|template|textarea|title|noscript)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)|<style\b[^>]*>/gi
    let m
    let out = ''
    let last = 0
    while ((m = re.exec(raw))) {
      if (!/^<style/i.test(m[0])) continue
      const from = m.index + m[0].length
      const end = raw.slice(from).search(/<\/style\s*>/i)
      const to = end < 0 ? raw.length : from + end
      out += raw.slice(last, from) + blankComments(raw.slice(from, to))
      last = to
      regions.push([from, to])
      re.lastIndex = to
    }
    src = out + raw.slice(last)
  } else {
    src = blankComments(raw)
    regions.push([0, src.length])
  }
  let k = 0
  for (const [from, to] of regions) {
    let start = from
    // 外面套着的是 @规则（@media、@layer…，里面的照常数）还是样式规则（.dark { .btn {} } 这种嵌套的：右侧栏不数，这里也不数，不然第 n 条对不上、改错规则）
    const stack = []
    for (let i = from; i < to; i++) {
      const ch = src[i]
      if (ch === '"' || ch === "'") { // 字符串里的 { } ; 不算
        let j = i + 1
        while (j < to && src[j] !== ch && src[j] !== '\n') j += src[j] === '\\' ? 2 : 1
        i = j
      } else if (ch === '{') {
        const pre = src.slice(start, i)
        const at = pre.trimStart().startsWith('@')
        if (!at && !stack.includes('s') && normSel(pre) === want && k++ === n) return { at: start + (pre.length - pre.trimStart().length), brace: i, src }
        stack.push(at ? 'a' : 's')
        start = i + 1
      } else if (ch === '}') { stack.pop(); start = i + 1 } else if (ch === ';') start = i + 1
    }
  }
  return null
}

/** 从 i（引号）跳到字符串结尾 */
function skipString(src, i, to) {
  const q = src[i]
  let j = i + 1
  while (j < to && src[j] !== q && src[j] !== '\n') j += src[j] === '\\' ? 2 : 1
  return j
}

/** 从「{」跳到配对的「}」；没配上给 -1 */
function closeOf(src, brace) {
  let depth = 0
  for (let i = brace; i < src.length; i++) {
    const ch = src[i]
    if (ch === '"' || ch === "'") i = skipString(src, i, src.length)
    else if (ch === '{') depth++
    else if (ch === '}' && !--depth) return i
  }
  return -1
}

const SIDES = ['top', 'right', 'bottom', 'left']
/** 写这一项时顺手去掉的（它们被这一项整个盖住，留着前后打架）：background 去掉 -color / -image；border-width 去掉四边各自的粗细，样式、颜色同理 */
const KILLS = {
  background: ['background-color', 'background-image'],
  'border-width': SIDES.map((s) => `border-${s}-width`),
  'border-style': SIDES.map((s) => `border-${s}-style`),
  'border-color': SIDES.map((s) => `border-${s}-color`),
}
const killsOf = (props) => new Set(props.flatMap((p) => [p, ...(KILLS[p] || [])]))

/** 行内 style 写了这些，就会盖过样式表里的 p（简写、分写都算） */
const CORNERS = ['border-top-left-radius', 'border-top-right-radius', 'border-bottom-right-radius', 'border-bottom-left-radius']
/** 只管某一边的边框简写（border-top: 1px solid）和逻辑方向的（border-inline…） */
const BORDER_SIDES = [...SIDES.map((s) => `border-${s}`), 'border-block', 'border-inline', 'border-block-start', 'border-block-end', 'border-inline-start', 'border-inline-end']
const borderOver = (c) => [`border-${c}`, 'border', ...BORDER_SIDES, ...SIDES.map((s) => `border-${s}-${c}`),
  ...['block', 'inline'].flatMap((d) => [`border-${d}-${c}`, `border-${d}-start-${c}`, `border-${d}-end-${c}`])]
const boxOver = (box, side) => {
  const axis = side === 'top' || side === 'bottom' ? 'block' : 'inline'
  const end = side === 'top' || side === 'left' ? 'start' : 'end'
  return [`${box}-${side}`, box, `${box}-${axis}`, `${box}-${axis}-${end}`]
}
const OVERRIDERS = {
  background: ['background', 'background-color', 'background-image'],
  'font-size': ['font-size', 'font'],
  'font-weight': ['font-weight', 'font'],
  'line-height': ['line-height', 'font'],
  'border-radius': ['border-radius', ...CORNERS],
  gap: ['gap', 'grid-gap', 'row-gap', 'column-gap', 'grid-row-gap', 'grid-column-gap'],
  ...Object.fromEntries(['padding', 'margin'].flatMap((box) => SIDES.map((s) => [`${box}-${s}`, boxOver(box, s)]))),
  'border-width': borderOver('width'),
  'border-style': borderOver('style'),
  'border-color': borderOver('color'),
  'flex-direction': ['flex-direction', 'flex-flow'],
  'justify-content': ['justify-content', 'place-content'],
  'align-items': ['align-items', 'place-items'],
  width: ['width', 'inline-size'],
  height: ['height', 'block-size'],
}
/** 逻辑内外边距（跟书写方向走）：拆不准，行内写了就别改共用规则 */
const LOGICAL_PAD = /^padding-(block|inline)(-start|-end)?$/
const LOGICAL_BOX = { padding: LOGICAL_PAD, margin: /^margin-(block|inline)(-start|-end)?$/ }
/** 边框只管某一边、逻辑方向的写法：拆不准 */
const SIDE_BORDER = /^border-(top|right|bottom|left|block|inline)(-start|-end)?(-width|-style|-color)?$/
const overridersOf = (props) => new Set(props.flatMap((p) => OVERRIDERS[p] || [p]))
/** 简写 → 拆开处理（或拆不了就退回只改这一处），清行内时不整条去掉 */
const SPLIT_SHORT = new Set(['padding', 'margin', 'border', 'font', 'flex-flow', 'place-content', 'place-items'])

const BORDER_STYLES = /^(none|hidden|dotted|dashed|solid|double|groove|ridge|inset|outset)$/i
const BORDER_WIDTH = /^(thin|medium|thick|-?[\d.]+[a-z%]*|calc\(.*\))$/i
/** border 简写拆成粗细、样式、颜色（没写的给初始值：medium / none / currentcolor）；用了 var()、认不出：null（拆不准） */
function splitBorder(v) {
  let s = String(v || '').trim()
  const imp = /!\s*important\s*$/i.test(s)
  if (imp) s = s.replace(/!\s*important\s*$/i, '').trim()
  if (!s || /\b(var|env|attr)\s*\(/i.test(s)) return null
  const out = {}
  for (const tok of wordsOf(s)) {
    const c = BORDER_STYLES.test(tok) ? 'style' : BORDER_WIDTH.test(tok) ? 'width' : 'color'
    if (out[c]) return null
    out[c] = tok
  }
  if (/^(inherit|initial|unset|revert|revert-layer)$/i.test(s)) return null
  const all = { width: out.width || 'medium', style: out.style || 'none', color: out.color || 'currentcolor' }
  for (const c of Object.keys(all)) if (imp) all[c] += ' !important'
  return all
}

/** 按顶层空白拆开（括号里的空格不拆） */
function wordsOf(s) {
  const t = []
  let depth = 0
  let cur = ''
  for (const ch of String(s)) {
    if (ch === '(') depth++
    else if (ch === ')') depth = Math.max(0, depth - 1)
    if (/\s/.test(ch) && !depth) { if (cur) t.push(cur); cur = '' } else cur += ch
  }
  if (cur) t.push(cur)
  return t
}

/** padding / margin 简写拆成上右下左四个值（括号里的空格不拆）；用了 var()/env()、个数不对：null（拆不准） */
function expandBox(v) {
  let s = String(v || '').trim()
  const imp = /!\s*important\s*$/i.test(s)
  if (imp) s = s.replace(/!\s*important\s*$/i, '').trim()
  if (/\b(var|env|attr)\s*\(/i.test(s)) return null
  const t = wordsOf(s)
  if (t.length < 1 || t.length > 4) return null
  const [a, b = a, c = a, d = b] = t
  return [a, b, c, d].map((x) => (imp ? `${x} !important` : x))
}

/** 拆好的行内 style：[[属性, 值], …]（属性小写，--x 原样） */
const declsOf = (style) => splitDecls(String(style || '')).map((d) => {
  const i = d.indexOf(':')
  if (i <= 0) return null
  const p = d.slice(0, i).trim()
  return [p.startsWith('--') ? p : p.toLowerCase(), d.slice(i + 1).trim()]
}).filter(Boolean)

/** 把新的 style 文字（已解开实体）写回 x 这个开头标签；空的就去掉 style 属性 */
function putStyle(html, x, a, style) {
  const next = String(style || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;')
  let attrs
  if (a) attrs = (next ? x.attrs.slice(0, a.at) + `style="${next}"` : x.attrs.slice(0, a.at).replace(/\s+$/, '')) + x.attrs.slice(a.at + a.len)
  // 自闭合的 / 前面得是空白或引号（src=a.png/ 里的 / 是属性值的一部分）
  else if (next) attrs = /(^|["'\s])\/\s*$/.test(x.attrs) ? x.attrs.replace(/\s*\/\s*$/, ` style="${next}" /`) : x.attrs + ` style="${next}"`
  else attrs = x.attrs
  return html.slice(0, x.start) + `<${x.name}${attrs}>` + html.slice(x.end)
}

/**
 * 共用规则改了 props 以后，页面上那个元素（loc，见 findTag）行内 style 里会盖过它的都去掉（见 OVERRIDERS），不然改了规则这里看着没变。
 * 行内 padding / margin 简写只改了其中几边：拆成四边，只去掉改了的那几边，别的边照旧；
 * 行内 border 简写只改了粗细 / 样式 / 颜色里的几项：拆成三项，只去掉改了的，别的照旧。
 * 拆不了（简写里用了 var()、个数不对、只管某一边的边框简写、逻辑方向的写法），或行内写了 font 简写又改了字号 / 粗细 / 行高
 * （flex-flow / place-content / place-items 同理）：{ ok: false, reason: 'inline' }，调用方别改共用规则（改了这里也看不出变化）。
 * 找不到元素、行内没写：原样给回。
 * @returns {{ ok: true, html } | { ok: false, reason: 'inline' }}
 */
export function clearInline(html, loc, props) {
  const x = findTag(html, loc || {})
  const a = x && attrsOf(x.attrs).style
  if (!a) return { ok: true, html }
  const style = unAttr(a.v)
  const decls = declsOf(style)
  const has = (p) => decls.some(([q]) => q === p)
  const list = (Array.isArray(props) ? props : []).map((p) => String(p).toLowerCase())
  const inline = { ok: false, reason: 'inline' }
  if (list.some((p) => p === 'font-size' || p === 'font-weight' || p === 'line-height') && has('font')) return inline
  if (list.includes('flex-direction') && has('flex-flow')) return inline
  if (list.includes('justify-content') && has('place-content')) return inline
  if (list.includes('align-items') && has('place-items')) return inline
  const css = {}
  // 带 !important 的不让后面不带的盖掉（padding: 8px !important; padding-top: 2px → 上边还是 8px）
  const imp = (v) => /!\s*important\s*$/i.test(v)
  for (const box of ['padding', 'margin']) {
    const changed = SIDES.filter((s) => list.includes(`${box}-${s}`))
    if (!changed.length) continue
    if (decls.some(([q]) => LOGICAL_BOX[box].test(q))) return inline
    if (!has(box)) continue
    // 照先后算出每一边实际的值（后写的赢），简写拆掉、没改的那几边写成分写
    const eff = {}
    const take = (side, v) => { if (eff[side] && imp(eff[side]) && !imp(v)) return; eff[side] = v }
    for (const [p, v] of decls) {
      if (p === box) { const four = expandBox(v); if (!four) return inline; SIDES.forEach((s, i) => take(s, four[i])) }
      else if (p.startsWith(box + '-') && SIDES.includes(p.slice(box.length + 1))) take(p.slice(box.length + 1), v)
    }
    css[box] = ''
    for (const s of SIDES) css[`${box}-${s}`] = changed.includes(s) ? '' : eff[s] || ''
  }
  const parts = ['width', 'style', 'color']
  const bchg = parts.filter((c) => list.includes(`border-${c}`))
  if (bchg.length) {
    if (decls.some(([q]) => SIDE_BORDER.test(q) && !/^border-(top|right|bottom|left)-(width|style|color)$/.test(q))) return inline
    if (has('border')) {
      const eff = {}
      const take = (c, v) => { if (eff[c] && imp(eff[c]) && !imp(v)) return; eff[c] = v }
      for (const [p, v] of decls) {
        if (p === 'border') { const three = splitBorder(v); if (!three) return inline; for (const c of parts) take(c, three[c]) }
        else if (/^border-(width|style|color)$/.test(p)) take(p.slice(7), v)
      }
      css.border = ''
      for (const c of parts) css[`border-${c}`] = bchg.includes(c) ? '' : eff[c] || ''
    }
  }
  for (const q of overridersOf(list)) if (!SPLIT_SHORT.has(q) && !(q in css)) css[q] = ''
  const next = mergeStyle(style, css)
  if (next === mergeStyle(style, {})) return { ok: true, html }
  return { ok: true, html: putStyle(html, x, a, next) }
}

/**
 * 把 css（调样式面板那几项）写进样式表里第 n 条选择器是 sel 的规则：这条规则里同名的先删掉（写 background 时连 background-color / -image），
 * 新的放在规则最后（同一条规则里后写的赢）。原来那条带 !important 的，新的也带上。嵌套的子规则（&:hover {…}）、注释、字符串里的 ; { } 都不动；
 * 缩进、换行（CRLF）照这条规则原来的样子。
 * @returns {{ ok: true, text } | { ok: false, reason: 'empty' | 'not-found' }}
 */
export function setRuleProps(text, sel, n, css) {
  const clean = cleanCss(css)
  if (!clean) return { ok: false, reason: 'empty' }
  const orig = String(text || '')
  const r = ruleAt(orig, sel, Math.max(0, Math.floor(Number(n) || 0)))
  if (!r) return { ok: false, reason: 'not-found' }
  const { src, brace } = r
  const close = closeOf(src, brace)
  if (close < 0) return { ok: false, reason: 'not-found' }
  const kills = killsOf(Object.keys(clean))
  // 这条规则里顶层的一段段：声明（含结尾的 ;，和它前面的空白）/ 嵌套的子规则
  const segs = []
  let start = brace + 1
  let depth = 0
  for (let i = brace + 1; i < close; i++) {
    const ch = src[i]
    if (ch === '"' || ch === "'") { i = skipString(src, i, close); continue }
    if (ch === '(') depth++
    else if (ch === ')') depth = Math.max(0, depth - 1)
    else if (ch === ';' && !depth) { segs.push({ s: start, e: i + 1, semi: true }); start = i + 1 }
    else if (ch === '{' && !depth) { const c = closeOf(src, i); if (c < 0 || c > close) return { ok: false, reason: 'not-found' }; segs.push({ s: start, e: c + 1, nested: true }); i = c; start = c + 1 }
  }
  // 最后一条没写分号：它后面的空白（「}」前的换行）留给 tail
  let tail = start
  if (src.slice(start, close).trim()) { tail = start + src.slice(start, close).trimEnd().length; segs.push({ s: start, e: tail, semi: false }) }
  // 这条规则里会盖过新写的那项的（同名的、简写：padding 盖 padding-left、font 盖 font-size……）带 !important：新的那项也带上，不然白写
  const important = new Set()
  let indent = ''
  let multi = false
  const kept = []
  for (const g of segs) {
    if (g.nested) { kept.push(g); continue }
    const body = src.slice(g.s, g.e)
    if (!indent) { const m = /\n([ \t]*)\S/.exec(body); if (m) { indent = m[1]; multi = true } }
    const i = body.indexOf(':')
    const prop = i > 0 ? body.slice(0, i).trim().toLowerCase() : ''
    if (prop && /!\s*important/i.test(body)) for (const p of Object.keys(clean)) if (overridersOf([p]).has(prop) || killsOf([p]).has(prop)) important.add(p)
    if (prop && kills.has(prop)) continue
    kept.push(g)
  }
  const eol = orig.includes('\r\n') ? '\r\n' : '\n'
  if (!multi && /\n/.test(src.slice(brace + 1, close))) { multi = true; indent = '  ' }
  let out = orig.slice(0, brace + 1)
  let last = null
  for (const g of kept) { out += orig.slice(g.s, g.e); last = g }
  if (last && !last.nested && !last.semi) out += ';'
  const decls = Object.entries(clean).filter(([, v]) => v).map(([p, v]) => `${p}: ${v}${important.has(p) ? ' !important' : ''};`)
  // 最后一段和「}」之间：注释照原样留着，新的写在注释后面、「}」前的空白前面
  const mid = orig.slice(tail, close)
  const ws = mid.slice(mid.trimEnd().length)
  out += mid.slice(0, mid.length - ws.length)
  out += multi ? decls.map((d) => `${eol}${indent}${d}`).join('') : ' ' + decls.join(' ')
  out += multi ? (/\n/.test(ws) ? ws : eol) : (ws || ' ')
  out += orig.slice(close)
  return { ok: true, text: out, imp: [...important] }
}

/** 像状态的 class（is-active、on、selected……）：比「是不是同一种元素」时不算（和 picker 的 STATE_CLS 一字不差） */
const STATE_CLS = /^(is-|has-)|^(active|on|sel|selected|current|hidden|show|open|disabled|checked|focus|hover)$/

/** 这份 HTML 里带 class cls 的元素各是哪种：「标签大写|去掉状态 class 后排好的 class」，和 picker 的 sharedOf 一样算 */
export function classSigs(html, cls) {
  const out = new Set()
  if (!cls) return out
  for (const m of String(html || '').matchAll(/<([a-z][a-z0-9-]*)\b([^>]*)>/gi)) {
    const a = attrsOf(m[2])
    if (!a.class) continue
    const list = [...new Set(unAttr(a.class.v).split(/\s+/).filter(Boolean))]
    if (!list.includes(cls)) continue
    out.add(m[1].toUpperCase() + '|' + list.filter((c) => !STATE_CLS.test(c)).sort().join(' '))
  }
  return out
}

/** 这份 HTML 里有几个元素带着 class cls、行内 style 又写了 props 里的哪一项（之前「直接保存」写的，盖过样式表） */
export function inlineOverrides(html, cls, props) {
  if (!cls) return 0
  const kills = overridersOf(props)
  let n = 0
  for (const m of String(html || '').matchAll(/<[a-z][a-z0-9-]*\b([^>]*)>/gi)) {
    const a = attrsOf(m[1])
    if (!a.class || !a.style || !unAttr(a.class.v).split(/\s+/).includes(cls)) continue
    if (splitDecls(unAttr(a.style.v)).some((d) => kills.has(d.slice(0, d.indexOf(':')).trim().toLowerCase()))) n++
  }
  return n
}

/** 这份 HTML 里（注释、脚本、模板里的不算）有几个元素带着 class cls：本页同类一起改的回执里说「本页 N 处」 */
export function classCount(html, cls) {
  if (!cls) return 0
  let n = 0
  const src = String(html || '')
  TAG_SCAN.lastIndex = 0
  for (let m = TAG_SCAN.exec(src); m; m = TAG_SCAN.exec(src)) {
    if (m[1] || !m[2]) continue
    const a = attrsOf(m[3] || '')
    if (a.class && unAttr(a.class.v).split(/\s+/).includes(cls)) n++
  }
  return n
}

/**
 * 把 css 写进页面上那个元素（loc，见 findTag）在源码里的 style 属性。
 * @returns {{ ok: true, html } | { ok: false, reason: 'empty' | 'not-found' }}
 */
export function setStyle(html, loc, css, imp = []) {
  const clean = cleanCss(css)
  if (!clean) return { ok: false, reason: 'empty' }
  const x = findTag(html, loc)
  if (!x) return { ok: false, reason: 'not-found' }
  const a = attrsOf(x.attrs).style
  // imp：盖着它的规则带 !important 的那几项，行内也带上（不然白写）
  const hi = new Set(Array.isArray(imp) ? imp.map((p) => String(p).toLowerCase()) : [])
  const vals = Object.fromEntries(Object.entries(clean).map(([k, v]) => [k, v && hi.has(k) ? `${v} !important` : v]))
  return { ok: true, html: putStyle(html, x, a, mergeStyle(a ? unAttr(a.v) : '', vals)) }
}

export function serverUrlIn(text, skipPorts = new Set()) {
  let found = null
  URL_IN_TEXT.lastIndex = 0
  let m
  while ((m = URL_IN_TEXT.exec(String(text || '')))) {
    const port = Number(m[1])
    if (skipPorts.has(port)) continue
    if (!found) found = { port, path: m[2] || '/' }
  }
  return found
}

/**
 * 每个会话一份预览状态。
 *
 * state: { target, origin, url, label, source, rev, openRev, turn, writing, changedAt, error, kind, size, view, routes, screens }
 *   source   'tool' 模型调工具 | 'user' 用户在地址栏输入 | 'auto' 自动发现
 *   kind     设计类型（'' = 看页面自己的 <meta name="dsh-design">，再没有就当网页）
 *   size     画幅尺寸 '1080x1920'（'' = 按类型默认）
 *   view     'canvas' 几屏并排 | 'single' 只看一屏 | '' 自动（有好几屏就并排）
 *   screens  并排的几屏：本地文件是同目录的 HTML 文件名，开发服务器是路由
 *   openRev  每次要右侧栏自动弹出来就 +1（客户端看到变大就打开标签页）
 *   rev      页面内容变了就 +1（文件改动）
 *   turn     这个会话正在跑一轮（预览上显示「正在生成」）
 *   turns    这次运行里干完了几轮（右侧栏看它变了就自动体检）
 *   asking   模型用提问卡问了用户、在等回答（右侧栏不转圈，提示去对话里回答）
 *
 * @param opts.open (target) => Promise<{ origin }>  开预览服务器
 * @param opts.skipPorts () => Set<number>            不当开发服务器的端口（DSH 自己、预览服务器）
 * @param opts.store { load(): object, save(object) }  记住每个会话预览的是什么（DSH 重启后接着显示）
 */
// 插件塞进输入框的块：头一行认出说的是什么，后面几行是给模型看的细节（不算用户的话）
const BLOCK_HEAD = [
  [/^〔选中元素〕(.*?)(「.*」)?$/, (m) => m[2] || m[1]],
  [/^〔选中区域〕/, () => '选中区域'],
  [/^〔设计变量〕([^:：\s]+)/, (m) => m[1]],
  [/^(〔参考图〕|\[Reference image\])/, () => '参考图'],
  [/^\[Референс\]/, () => 'референс'],
]
const BLOCK_DETAIL = /^((文件|页面|位置|组件|HTML|样式|包含|主要颜色)：|(Main colors|File|Page):|Основные цвета:|- |照这张参考图|(Restyle|Design) .*this reference|(Переделай текущий дизайн по этому|Сделай дизайн в стиле этого|Повтори раскладку и детали этого|Нарисуй эту схему по|Перерисуй текущую схему по) референс)/
const TEXT_ASK = /^(?:把页面上的「(.+?)」改成「(.*?)」|Change the text "(.+?)" to "(.*?)"|Замени на странице текст «(.+?)» на «(.*?)» \([^\n]*; только этот текст, больше ничего\)\.)/

/** 用户这一句说了什么（给版本起名）：只认用户自己打的字；点选 / 变量 / 参考图的块换成一个短名字，取前 40 个字 */
export function askOf(data) {
  if (!data || !data.source || data.source.kind !== 'user') return ''
  const c = data.content
  const text = typeof c === 'string' ? c : Array.isArray(c) ? c.filter((b) => b && b.type === 'text').map((b) => b.text).join('\n') : ''
  const subjects = []
  let words = ''
  // 块有时紧贴在用户那句话后面（同一行），先断开
  const lines = String(text).replace(/(?=〔(选中元素|选中区域|设计变量|参考图)〕|\[Reference image\]|\[Референс\])/g, '\n').split('\n')
  for (const l of lines.map((x) => x.trim())) {
    if (!l || l.startsWith('<') || BLOCK_DETAIL.test(l)) continue
    const head = BLOCK_HEAD.find(([re]) => re.test(l))
    if (head) {
      const sub = head[1](l.match(head[0])).trim()
      if (sub && !subjects.includes(sub)) subjects.push(sub)
      continue
    }
    const ta = l.match(TEXT_ASK)
    if (ta) { words = words || `改字「${ta[1] || ta[3] || ta[5]}」→「${ta[2] ?? ta[4] ?? ta[6] ?? ''}」`; continue }
    words = words || l
  }
  const sub = subjects.slice(0, 2).join('、') + (subjects.length > 2 ? ' 等' : '')
  const line = sub && words ? sub + (/[\u3400-\u9fff]/.test(words) ? '，' : ', ') + words : sub ? ((sub === '参考图' || sub === 'референс') ? '照参考图改' : `改${sub}`) : words
  return line.length > 40 ? line.slice(0, 40) + '…' : line
}

/**
 * @param opts.alive (origin) → 这个预览服务器还开着吗（开的太多时旧的会被关掉；发现没了就重开）
 */
export function scopeFor(target) {
  if (!target) return { pages: [], writableKeys: [], entry: '', assetRoot: '' }
  if (target.kind === 'proxy') return { pages: [], writableKeys: [], entry: target.path, assetRoot: '' }
  if (!target.directory) {
    const entry = fileEntry(target)
    const pages = entry ? [entry] : []
    return { scope: target.scope, pages, entry, writableKeys: pages, assetRoot: target.root }
  }
  const pages = allScreens(target.root)
  const wanted = path.basename(target.file || '')
  const entry = pages.includes(wanted) ? wanted : pages.find(key => key.toLowerCase() === wanted.toLowerCase()) || pages[0] || ''
  return { scope: target.scope, pages, entry, writableKeys: pages, assetRoot: target.root }
}

export function createSessionStore(file) {
  function load() {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')) }
    catch (e) { if (e.code === 'ENOENT') return {}; throw e }
  }
  return {
    load,
    update: merge => withFileLock(file + '.lock', () => {
      let current
      try { current = load() }
      catch (e) {
        if (!(e instanceof SyntaxError)) throw e
        fs.renameSync(file, file + '.corrupt.' + crypto.randomUUID())
        current = {}
      }
      const data = merge(current)
      atomicWrite(file, JSON.stringify(data))
      return data
    }),
  }
}

export function createTracker({ open, drafts = null, skipPorts = () => new Set(), now = Date.now, log = () => {}, store = null, proxyRoot = null, history = null, alive = () => true, autoOpen = () => true, beforeRestore = () => {}, onWrite = () => {}, home = userHome(), transactionBase = null, sharedRootLocksDir, transactionWrite, resolveDesign = () => null, trust = () => '', watchTag = () => '', onTarget = null }) {
  const states = new Map() // sessionId → state
  const cwds = new Map() // sessionId → 最近一次工具的工作目录
  let saved = {}
  try { saved = (store && store.load()) || {} } catch (e) { log(e) }
  const pendingSessions = new Map()
  const restoring = new Set()
  const restoreJobs = new Map()
  const transactions = createTransactions({ base: transactionBase, lockBase: sharedRootLocksDir, log, now, write: transactionWrite })
  const restorePlans = new Map()
  const clips = new Map()
  const opening = new Map()
  const knownTargets = new Map()

  function accepts(target, key) {
    if (!matchesTarget(target, key)) return false
    if (key === target.targetKey || target.kind !== 'file') return true
    return (knownTargets.get(canonicalPath(target.root))?.size || 0) < 2
  }

  function metadataFor(id, st) {
    const target = st.target
    const scope = scopeFor(target)
    const db = transactions.load(target.designId)
    const first = db.initialOwned || st.initialScreens || []
    const manifest = readDesignManifest(target.root)
    const archive = history?.latest?.(target)
    const current = new Set([scope.entry, ...first, ...manifestOrder(target.root, manifest), ...(db.owned || []), ...(st.writtenPages || [])])
    const written = [...(db.managed || []), ...db.edits.flatMap(edit => edit.files)]
    const managed = [...new Set([...(archive?.managed || []), ...written, ...(st.writtenAssets || []),
      ...(Array.isArray(manifest?.assets) ? manifest.assets.map(asset => typeof asset === 'string' ? asset : asset?.path).filter(Boolean) : []),
    ])]
    const directory = target.directory ? directorySettings(target, true) : null
    const saved = directory?.settings || {}
    for (const key of archive?.owned || []) current.add(key)
    for (const key of Object.keys(saved.screens || {})) current.add(key)
    for (const key of scope.pages) if (isDesignHtml(path.join(target.root, key))) current.add(key)
    const owned = scope.pages.filter(key => current.has(key))
    const available = new Set(scope.pages)
    const shown = st.screens.filter(key => available.has(key))
    const visible = new Set(shown)
    const pages = target.directory ? exportOrder(shown, scope.pages.filter(key => !visible.has(key)), scope.pages) : scope.pages
    return { ...scope, pages, owned, managed, initial: first, settingsPresent: directory?.present, settingsFile: directory?.file,
      settings: directory ? saved : pageMetadata(id, st, true), kind: st.kind, size: st.size, view: st.view, display: db.display }
  }

  /** 用户换了个项目：「改前」的起点作废，等新项目的页面打开再记（同一个端口也算新的） */
  function forgetOpened(id) {
    const st = states.get(id)
    if (!st?.openedAt) return
    st.openedAt = 0
    if (st.target) persist(id, st)
  }

  function changeScope(id, targetKey) {
    const st = states.get(id)
    const t = st?.target
    if (!t || targetKey !== undefined && !accepts(t, targetKey)) throw studioError('moved', '设计已切换')
    return [st, t]
  }

  function publishChange(st, result, { version = true } = {}) {
    if (!result.change || result.change.afterRev !== st.rev + 1) return result
    for (const [id, other] of states) {
      if (other.target?.designId !== st.target.designId) continue
      other.rev++
      if (version) other.vrev++
      refreshScreens(other)
      const scope = scopeFor(other.target)
      if (other.target.directory && other.target.file !== (scope.entry ? path.join(other.target.root, scope.entry) : '')) {
        other.target = { ...other.target, file: scope.entry ? path.join(other.target.root, scope.entry) : '' }
        other.url = scope.entry ? urlFor(other.target, other.origin) : ''
        other.label = labelOf(other.target)
      }
      persist(id, other)
    }
    return result
  }

  function commit(id, st, change, options = {}) {
    const result = transactions.update(st.target, { ...change, rev: st.rev })
    updateFocus(st, result.focus)
    return publishChange(st, result, options)
  }

  function updateFocus(st, focus) {
    if (!focus || !st.target?.directory || path.basename(st.target.file || '') !== focus.from || focus.to === focus.from) return
    const file = focus.to ? path.join(st.target.root, focus.to) : ''
    st.target = { ...st.target, file }
    st.url = file ? urlFor(st.target, st.origin) : ''
    st.label = labelOf(st.target)
  }

  const resultState = (id, result) => result.ok && result.change ? { ...result, state: snapshot(id) } : result
  function writeResult(fn) {
    try { return fn() } catch (e) {
      log(e)
      return { ok: false, reason: e.code || 'backup', error: e.message }
    }
  }

  function persist(id, st, opts) {
    if (!store) return
    const onlyIfPresent = !!(opts && opts.onlyIfPresent)
    const restoredFrom = onlyIfPresent ? undefined : opts
    const value = st.target ? { target: st.target, source: st.source, design: st.design, kind: st.kind, size: st.size, view: st.view, routes: st.routes, openedAt: st.target.kind === 'proxy' ? st.openedAt || undefined : undefined, proxyDesigns: st.proxyDesigns, initialScreens: st.initialScreens, legacyFitTarget: st.legacyFitTarget || undefined, order: st.target.kind === 'file' ? st.screens : undefined, cwd: cwds.get(id) || saved[id]?.cwd || undefined, at: now() } : null
    const update = { value, restoredFrom, onlyIfPresent }
    pendingSessions.set(id, update)
    try { flushSessions() } catch (e) {
      log(e)
      if (restoredFrom || onlyIfPresent) { pendingSessions.delete(id); return false }
      if (value) saved[id] = value
      else delete saved[id]
    }
    return !update.stale
  }

  function flushSessions() {
    if (!store || !pendingSessions.size) return
    const merge = current => {
      const sessions = new Map(Object.entries(current || {}))
      for (const [key, update] of pendingSessions) {
        // Opening a server is asynchronous. A close or replacement during open wins.
        const latest = sessions.get(key)
        if (update.onlyIfPresent && !latest) {
          update.stale = true
          continue
        }
        if (update.restoredFrom && !isDeepStrictEqual(latest, update.restoredFrom)) {
          // Two simultaneous restores of the same saved view can both finish.
          update.stale = !latest || JSON.stringify({ ...update.value, at: latest.at }) !== JSON.stringify(latest)
          continue
        }
        const { value } = update
        if (value === null) sessions.delete(key)
        else sessions.set(key, value)
      }
      if (sessions.size > 200) {
        const oldest = [...sessions].sort((a, b) => a[1].at - b[1].at).slice(0, sessions.size - 200)
        for (const [key] of oldest) sessions.delete(key)
      }
      return Object.fromEntries(sessions)
    }
    if (store.update) saved = store.update(merge)
    else {
      const data = merge(store.load())
      store.save(data)
      saved = data
    }
    pendingSessions.clear()
  }

  /** 内存里没有、盘上记着的：重新开预览服务器（文件还在才开），不弹右侧栏 */
  function restore(id) {
    if (!saved[id]?.target || restoring.has(id)) return
    let rec
    try { rec = store.load()?.[id] } catch (e) { log(e); return }
    if (!rec?.target) {
      delete saved[id]
      const st = states.get(id)
      if (st) { st.missingTarget = ''; st.missingDesignId = '' }
      return
    }
    saved[id] = rec
    const retained = rec.target
    let input = retained
    if (retained.kind === 'file' && retained.scope !== 'directory') {
      const entry = path.basename(retained.file || '')
      const hadSiblings = [rec.order, rec.initialScreens].some(keys => Array.isArray(keys) && keys.includes(entry) && keys.some(key => key !== entry))
      // Explicit user-opened single files can live beside a folder with its own history.
      // Tool/auto openings created by this version always start as folders.
      if (hadSiblings || ((!retained.scope || rec.source === 'tool' || rec.source === 'auto') &&
          (history?.legacyEntry?.(retained.root, entry) || typeof readDesignManifest(retained.root)?.from?.zip === 'string'))) {
        input = { kind: 'file', root: retained.root, file: retained.file, directory: true }
      }
    }
    let t = resolveDesign(input, { restore: true }) || input
    if (t.kind === 'file') t = { ...t, legacyViewport: retained.legacyViewport || { kind: rec.kind || '', size: rec.size || '' } }
    if (t.kind === 'file' && !t.directory && t.designId && t.file !== retained.file) {
      transactions.relocateFile(t.designId, path.basename(retained.file || ''), path.basename(t.file || ''))
    }
    if (t.kind === 'file' && !fileEntry(t)) {
      stateOf(id).missingTarget = t.file
      stateOf(id).missingDesignId = t.designId || ''
      if (!t.directory) return
      const next = scopeFor(t).entry
      if (!next && !fs.existsSync(t.root)) return
      t = { ...t, file: next ? path.join(t.root, next) : '' }
    }
    // 以前不分是不是在做设计、自动打开的（比如别的项目的端口）：不是设计稿就不再接着显示
    if (rec.source === 'auto' && !rec.design && !(t.kind === 'file' && isDesignHtml(t.file))) return
    stateOf(id).design = stateOf(id).design || !!rec.design
    stateOf(id).proxyDesigns = rec.proxyDesigns || (rec.proxyPages && t.kind === 'proxy' ? { [t.port]: rec.proxyPages } : {})
    const legacyFitTarget = rec.legacyFitTarget || ((!retained.scope || input !== retained || retained.scope === 'directory') && (retained.kind === 'file' ? 'file|' + retained.root : 'proxy|' + retained.port))
    restoring.add(id)
    const job = setTarget(id, t, { source: rec.source || 'auto', popup: false, kind: rec.kind || '', size: rec.size || '', view: rec.view || '', routes: rec.routes || null, order: rec.order, initial: rec.initialScreens, legacyFitTarget, legacyRoot: retained.root, restore: true, restoredFrom: rec })
      .catch((e) => log(e))
      .finally(() => { restoring.delete(id); restoreJobs.delete(id) })
    restoreJobs.set(id, job)
  }

  async function readySnapshot(id) {
    snapshot(id)
    await restoreJobs.get(id)
    return snapshot(id)
  }

  /** 预览服务器被关了（开的太多，没人连着的旧服务器先关）：照原样重开一个，先试原来的端口（地址不变，右侧栏不用重载） */
  function revive(id, st) {
    if (restoring.has(id)) return
    const t = st.target
    let port = 0
    try { port = Number(new URL(st.origin).port) || 0 } catch { port = 0 }
    restoring.add(id)
    const job = Promise.resolve()
      .then(() => open(t, { port }))
      .then(({ origin, generation }) => {
        if (st.target !== t) return // 这期间换了别的页面
        st.origin = origin
        st.generation = generation
        st.url = urlFor(t, origin)
      })
      .catch((e) => log(e))
      .finally(() => { restoring.delete(id); restoreJobs.delete(id) })
    if (st.generation) restoreJobs.set(id, job)
  }

  function stateOf(id) {
    let st = states.get(id)
    if (!st) {
      st = { target: null, origin: '', url: '', label: '', source: '', rev: 0, openRev: 0, turn: false, writing: '', changedAt: 0, error: '',
        kind: '', size: '', view: '', routes: null, screens: [], ask: '', vrev: 0, design: false, hint: '', calls: new Map(), jobs: new Map() }
      states.set(id, st)
    }
    return st
  }

  function cwdOf(id, fallback = home) {
    // DSH 重启后还没跑过工具时内存里没有，用缓存里记的（右侧栏「转成代码」要靠它找项目）
    return cwds.get(id) || (saved[id] && saved[id].cwd) || fallback
  }

  // 独立宿主先绑定工作区，再打开目标。工具临时切换目录不能改掉工作区或端口登录归属。
  function setCwd(id, cwd) {
    if (!id || typeof cwd !== 'string' || !path.isAbsolute(cwd)) throw studioError('cwd', '请提供工作区绝对路径')
    const dir = fs.realpathSync(cwd)
    if (!fs.statSync(dir).isDirectory()) throw studioError('cwd', '工作区必须是文件夹')
    const st = stateOf(id)
    const previous = cwdOf(id, '')
    st.boundCwd = true
    cwds.set(id, dir)
    if (st.target && previous !== dir) {
      if (st.target.kind === 'proxy') {
        st.target = identifyTarget(st.target, { cwd: dir })
        st.proxyDesigns = {}
        st.proxyPages = {}
        st.openedAt = 0
        st.rev++
        left(id, st.target)
      }
      persist(id, st, { onlyIfPresent: true })
    }
    return dir
  }

  /**
   * 新的一屏排到最后；同一屏的几个版本挨在一起、按字母排，方便挑：
   * 「再出两版」的 login-b.html / login-c.html 紧跟在 login.html 后面；开局的三个方向 home-a / home-b / home-c 哪个先写完都排成 a、b、c
   */
  function placeScreen(list, k) {
    const VAR = /^(.+)-([a-z])\.html?$/
    const part = (x) => {
      const v = VAR.exec(x.toLowerCase())
      return v ? { stem: v[1], letter: v[2] } : { stem: x.toLowerCase().replace(/\.html?$/, ''), letter: '' }
    }
    const me = part(k)
    const group = me.letter ? list.map((x, i) => ({ i, ...part(x) })).filter((x) => x.stem === me.stem) : []
    if (group.length) {
      const after = group.find((x) => x.letter > me.letter)
      list.splice(after ? after.i : group[group.length - 1].i + 1, 0, k)
      return
    }
    list.push(k)
  }


  function refreshScreens(st) {
    const t = st.target
    st.hidden = 0
    if (!t) { st.screens = []; return }
    if (t.kind === 'file') {
      const manifest = readDesignManifest(t.root)
      st.zipPages = typeof manifest?.from?.zip === 'string'
      const order = manifestOrder(t.root, manifest)
      st.accent = designAccent(t.root, manifest)
      const scope = scopeFor(t)
      const all = scope.pages
      const me = scope.entry
      const found = t.directory ? listScreens(t.root, me, order) : all
      const preferred = transactions.load(t.designId, 'screenOrder').screenOrder
      if (preferred) st.screens = preferred.filter(key => found.includes(key))
      // 已经排好的几屏位置不动：编辑器改文件常是写临时文件再换名，创建时间会变，按它重排画布会乱跳
      const list = st.screens.filter((k) => found.includes(k))
      for (const k of found) {
        if (list.includes(k)) continue
        const later = found.slice(found.indexOf(k) + 1).find(key => list.includes(key))
        if (found.length === MAX_SCREENS && later && all.includes(k)) list.splice(list.indexOf(later), 0, k)
        else placeScreen(list, k)
      }
      st.screens = list
      st.hidden = Math.max(0, all.length - list.length)
    } else {
      const list = st.routes ? [...st.routes] : []
      if (!list.includes(t.path)) list.unshift(t.path)
      const kept = list.slice(0, MAX_SCREENS)
      if (!kept.includes(t.path)) kept[MAX_SCREENS - 1] = t.path // 正看的这个路由始终在
      st.screens = kept
      st.hidden = list.length - kept.length
    }
  }

  /** 和现在预览的是不是同一个目录 / 同一个开发服务器（是的话类型、视图这些设置留着） */
  function sameRoot(a, b) {
    if (!a || !b || a.kind !== b.kind) return false
    return a.designId === b.designId
  }

  /**
   * 换了类型、画幅没一起改：记着的画幅新类型收不下（嵌入式 160×80 切到平板）就清掉，回到页面写的；收得下的（网页 180×320 切 App）留着。
   * 右侧栏的类型菜单和模型的 preview_page 都走这里
   */
  function dropUnfitSize(st, kind, size) {
    if (kind !== undefined && size === undefined && st.size && st.kind && !sizeFits(st.size, st.kind)) st.size = ''
  }

  /** 设预览目标并开服务器；popup 为真时让右侧栏弹出来。kind / size / view / routes 不传就沿用（换了目录就清掉） */
  async function setTarget(id, input, { source, popup = true, kind, size, view, routes, order, initial, legacyFitTarget, legacyRoot, restore = false, restoredFrom, model = source === 'tool' } = {}) {
    const st = stateOf(id)
    const local = input.kind === 'file'
    const active = st.target
    if (model && local && active?.scope === 'file' && canonicalPath(input.root) === canonicalPath(active.root)) {
      input = active
      source = st.source
    } else if (local && !restore && !input.designId && (source === 'auto' || model)) {
      input = { ...input, directory: true }
    }
    const known = resolveDesign(input, { restore }) || input
    const target = identifyTarget(known, { cwd: cwdOf(id), known: known.designId })
    if (target.kind === 'file' && target.designId === active?.designId && !target.legacyViewport && active.legacyViewport) target.legacyViewport = active.legacyViewport
    if (target.directory) {
      const entry = scopeFor(target).entry
      target.file = entry ? path.join(target.root, entry) : ''
    }
    if (target.kind === 'file') {
      if (!scopeFor(target).entry && !target.directory) throw studioError('gone', '找不到这份设计文件')
      transactions.recover(target)
      if (target.directory) {
        if (legacyRoot && canonicalPath(legacyRoot) === canonicalPath(target.root)) history?.migrateLegacy?.(legacyRoot, target)
        const db = transactions.load(target.designId)
        if (!db.initialOwned) {
          const archived = history?.latest?.(target)
          const manifest = manifestOrder(target.root)
          const keys = Array.isArray(initial) ? initial : archived ? archived.owned || [scopeFor(target).entry] :
            manifest.length ? manifest : scopeFor(target).pages
          transactions.modify(target, current => {
            if (current.initialOwned) return false
            current.initialOwned = keys.filter(Boolean)
          })
        }
      }
    }
    if (model && active?.scope === 'file' && input === active) return st
    // 只传了端口、另外列了要看的路由：就摆这几屏，别再多摆一个会跳走的首页
    const wanted = target.kind === 'proxy' && (target.path || '/') === '/' ? normRoutes(routes) : null
    if (wanted && !wanted.includes('/')) target.path = wanted[0]
    const ticket = Symbol()
    opening.set(id, ticket)
    const { origin, generation } = await open(target)
    if (opening.get(id) !== ticket) throw studioError('moved', '设计已切换')
    opening.delete(id)
    const changed = !sameTarget(st.target, target) || !sameRoot(st.target, target)
    if (!sameRoot(st.target, target)) {
      st.legacyFitTarget = legacyFitTarget || ''
      st.proxyPages = target.kind === 'proxy' ? st.proxyDesigns?.[target.port] || {} : {}
      st.kind = ''
      st.size = ''
      st.view = ''
      st.routes = null
      st.screens = []
      st.initialScreens = Array.isArray(initial) ? initial : target.kind === 'file' && scopeFor(target).entry ? [scopeFor(target).entry] : []
      st.writtenPages = new Set()
      st.writtenAssets = new Set()
    }
    if (Array.isArray(order)) st.screens = order.filter((k) => typeof k === 'string')
    if (kind !== undefined) st.kind = parseKind(kind)
    if (size !== undefined) st.size = parseSize(size)
    dropUnfitSize(st, kind, size)
    if (view !== undefined) st.view = view === 'canvas' || view === 'single' ? view : ''
    if (routes !== undefined) st.routes = normRoutes(routes)
    // 换到别的目录了：正在写的草稿是原来那套的，不再报（不然新设计里同名的那屏会被它挡住）
    if (st.draft && !(target.kind === 'file' && st.draft.root === target.root)) st.draft = null
    st.missingTarget = ''
    st.missingDesignId = ''
    if (target.kind === 'file') {
      const root = canonicalPath(target.root)
      const identities = knownTargets.get(root) || new Set()
      identities.add(target.designId)
      knownTargets.set(root, identities)
    }
    // 「改前」从哪算起：这套页面打开的时候；这一轮已经在干活了就从开工算（模型可能先改了代码才打开页面）
    // DSH 重启后恢复的沿用原来记的；没记着就是 0（不知道），不能拿重启那一刻当起点：源码可能早改过了
    if (target.kind === 'proxy') {
      if (restore) st.openedAt = Number(restoredFrom?.openedAt) || 0
      else if (!st.openedAt || !sameRoot(st.target, target)) st.openedAt = st.turn && st.turnAt ? st.turnAt : now()
    }
    st.target = target
    st.origin = origin
    st.generation = generation
    st.url = target.kind === 'file' && !target.file ? '' : urlFor(target, origin)
    st.label = labelOf(target)
    st.source = source
    if (source === 'tool' || source === 'user') st.design = true // 模型调了预览工具 / 用户自己打开：这个会话就是在做设计
    st.hint = ''
    st.error = ''
    if (changed) st.rev++
    if (popup) st.openRev++
    refreshScreens(st)
    if (target.kind === 'file' && target.file && (source === 'tool' || source === 'user')) {
      const key = path.basename(target.file)
      try {
        transactions.run(target, () => {
          const doc = pageMetadata(id, st, true)
          if (doc.screens?.[key]) {
            const repaired = target.directory ? recoverOriginal(doc, target.root, key, st, history, target) : doc
            if (repaired !== doc) writeBaseline(id, st, repaired)
          } else {
            const meta = metaOfFile(target.file)
            if (meta || st.kind || st.size) {
              const first = originalOf(st, meta)
              // Fixed artworks without a declared size need the live page's content measurement.
              if (!first.auto) writeBaseline(id, st, patchPages(doc, st.screens, {
                originals: { [key]: { kind: first.kind, size: first.size.join('x') } }
              }))
            }
          }
        })
      } catch (e) { log(e) }
    }
    if (!persist(id, st, restoredFrom) && restoredFrom) st.target = null
    left(id, st.target)
    return st
  }

  /** 换了预览目标 / 关了预览：说一声（登录状态要跟着清）。报不成不影响预览 */
  function left(id, target) {
    if (onTarget) try { onTarget(id, target) } catch (e) { log(e) }
  }
  const proxyPorts = () => new Set([...states.values()].filter((st) => st.target?.kind === 'proxy').map((st) => st.target.port))

  function directorySettings(target, strict) {
    return directoryPageSettings(target.root, { strict, isProject: bytes => history?.legacyProjectSettings?.(target, bytes) })
  }

  function pageMetadata(id, st, strict = false) {
    const target = st.target
    const stored = transactions.load(target.designId, 'settings').settings
    if (target.kind === 'file') return target.directory ? directorySettings(target, strict).settings : stored || {}
    if (stored) return stored
    if (proxyRoot) {
      const shared = readPages(proxyRoot(cwdOf(id), target.port), strict)
      if (shared.screens || shared.devices) return shared
    }
    return st.proxyPages || {}
  }

  function writeBaseline(id, st, next) {
    const target = st.target
    if (target.directory) atomicWrite(path.join(target.root, directorySettings(target, true).file), pageSettingsBytes(next), 0o644)
    else {
      transactions.modify(target, db => { db.settings = next })
      if (!transactionBase && target.kind === 'proxy' && proxyRoot) {
        const root = proxyRoot(cwdOf(id), target.port)
        fs.mkdirSync(root, { recursive: true })
        savePages(root, next)
      }
    }
  }

  async function setView(id, { kind, size, view, focus, settings, targetKey, requestId, display, initialSettings = false } = {}) {
    const [st, target] = changeScope(id, targetKey ?? settings?.target)
    if (settings && !targetKey && !settings.target) throw studioError('moved', '设计已切换')
    if (focus && target.kind === 'file' && !scopeFor(target).pages.includes(focus)) throw studioError('scope', `没有这一屏：${focus}`)
    if (focus && target.kind === 'proxy' && !String(focus).startsWith('/')) throw studioError('scope', `路由要以 / 开头：${focus}`)
    let result = { ok: true }
    if (settings || display !== undefined) {
      const previous = transactions.run(target, () => {
        const cached = transactions.cached(target, 'settings', requestId)
        if (cached) return cached
        const old = pageMetadata(id, st, true)
        const keys = target.kind === 'file' ? scopeFor(target).pages : st.screens
        if (settings && target.kind === 'file' && settings.originals) {
          const originals = { ...settings.originals }
          for (const key of Object.keys(originals)) {
            if (keys.includes(key) && !old.screens?.[key]) originals[key] = fileOriginal(target.root, key, st, originals[key])
          }
          settings = { ...settings, originals }
        }
        const next = settings ? patchPages(old, keys, settings) : old
        const changed = JSON.stringify(next) !== JSON.stringify(old)
        const formal = settings?.page || settings?.devices !== undefined || display !== undefined
        if (changed && !formal) {
          writeBaseline(id, st, next)
        } else if ((changed && formal) || display !== undefined) {
          // Model initialization of device choices is a baseline, not a manual transaction.
          const initializing = initialSettings && settings.devices !== undefined && old.devices === undefined
          if (initializing) {
            writeBaseline(id, st, next)
          } else {
            if (target.kind === 'file' && busyRoot(target.root)) throw studioError('busy', '模型正在写这个设计')
            const writes = new Map()
            const metadata = {}
            if (changed && target.directory) writes.set(directorySettings(target, true).file, pageSettingsBytes(next))
            else if (changed) metadata.settings = next
            if (display !== undefined) {
              const clean = Object.fromEntries(Object.entries(display || {}).filter(([key, value]) => ['dark', 'fit'].includes(key) && typeof value === 'boolean'))
              metadata.display = { ...transactions.load(target.designId, 'display').display, ...clean }
            }
            keepVersion(st, '', 'pre', id)
            const screen = settings?.page
            const row = next.screens?.[screen]
            const detail = { screen, page: row?.current || row?.original, ...(settings?.devices !== undefined ? { devices: next.devices } : {}), ...(display !== undefined ? { display: metadata.display } : {}) }
            result = commit(id, st, { detail, kind: 'settings', label: '页面设置', pages: settings?.page ? [settings.page] : [], writes, settingsFiles: [...writes.keys()], metadata, requestId })
            if (result.change) {
              if (!transactionBase && target.kind === 'proxy' && proxyRoot && changed) writeBaseline(id, st, next)
              keepVersion(st, '页面设置', 'me', id)
            }
          }
        }
      })
      if (previous) return resultState(id, previous)
    }
    if (kind !== undefined) st.kind = parseKind(kind)
    if (size !== undefined) st.size = parseSize(size)
    dropUnfitSize(st, kind, size)
    if (view !== undefined) st.view = view === 'canvas' || view === 'single' ? view : ''
    if (focus) {
      const t = st.target
      const key = String(focus)
      if (t.kind === 'file') {
        await setTarget(id, { ...t, file: path.join(t.root, key) }, { source: st.source, popup: false })
      } else {
        if (!key.startsWith('/')) throw new Error(`路由要以 / 开头：${key}`)
        await setTarget(id, { kind: 'proxy', port: t.port, path: key }, { source: st.source, popup: false })
      }
    }
    persist(id, st, { onlyIfPresent: true })
    return { ...st, ...resultState(id, result) }
  }

  function clear(id) {
    const st = stateOf(id)
    opening.delete(id)
    st.missingTarget = ''
    st.missingDesignId = ''
    st.target = null
    st.draft = null
    st.url = ''
    st.label = ''
    st.source = ''
    st.rev++
    persist(id, st)
    left(id, null)
  }

  /** 预览服务器报告某个目录里有文件改了：用到这个目录的会话都 rev+1（files：改了哪些，远程看的右侧栏按它决定哪几屏重新打包） */
  function changed(root, files) {
    for (const [id, st] of states) {
      if (st.target && st.target.kind === 'file' && canonicalPath(st.target.root) === canonicalPath(root)) {
        st.rev++
        st.changedAt = now()
        if (st.turn) st.progressAt = st.changedAt
        // 文件太多（预览服务器那边已经截断了）就不列：空的 = 不知道改了啥，右侧栏整屏刷新
        const original = Array.isArray(files) ? files.filter(f => typeof f === 'string') : []
        const list = st.target.directory ? original : original.filter(key => key === path.basename(st.target.file) || !/^[^/]+\.html?$/i.test(key))
        if (original.length && !list.length) { st.rev--; continue }
        st.changedFiles = list.length > 50 ? [] : list
        // 最近几批改动（递增序号）：远程看的右侧栏两次轮询之间可能来了好几批，按序号取并集，别只看最后一批
        st.changeN = (st.changeN || 0) + 1
        st.changes = [...(st.changes || []), { n: st.changeN, files: st.changedFiles }].slice(-CHANGE_LOG)
        const had = new Set(st.screens) // 这一批之前画布上有哪几屏（下面认「原版是不是这一批刚改名出来的」）
        const before = st.screens.join('\n')
        refreshScreens(st)
        if (st.target.directory && !st.target.file && st.screens.length) {
          st.target = { ...st.target, file: path.join(st.target.root, st.screens[0]) }
          st.url = urlFor(st.target, st.origin)
          st.label = labelOf(st.target)
        }
        if (st.screens.join('\n') !== before) persist(id, st)
        // 正开着的那个方向被挪走了（「用这版」：home-a 挪进 drafts、选中的改名成 home）：同名的原版已经在了就换过去，
        // 别在画布上留一格「这一屏打不开」等模型下回预览
        // 只认「用这版」的挪法：开着的那个这一批挪进了 drafts/（原版已经在，或这一批之前就不在画布上），
        // 或者原版是这一批刚出现的（选中的就是开着的这个、直接改名成原版）。
        // 用户自己把 guide-a 改成别的名字、顺手改了早就在的 guide.html，或者 drafts/ 里有上一回的同名旧稿时，都别跳。
        // 这一批改了哪些不知道（太多、列表空的）就不换：留着出错卡，用户点一下重试 / 让模型改
        const v = st.target.directory && list.length && !fs.existsSync(st.target.file) && /^(.+)-[a-z](\.html?)$/i.exec(path.basename(st.target.file))
        const dir = v ? path.dirname(st.target.file) : ''
        const base = v && path.join(dir, v[1] + v[2])
        if (base && fs.existsSync(base)) {
          const rel = (f) => path.relative(root, f).split(path.sep).join('/')
          const drafted = path.join(dir, 'drafts', path.basename(st.target.file))
          const moved = list.includes(rel(drafted)) && fs.existsSync(drafted)
          // 原版这一批刚出现；或者老的原版这一批挪进了 drafts/、选中的这个改名顶上（单看着 login-b 时「用这版」；
          // drafts 里已有同名旧稿时模型可能另起名字，比如 drafts/login-previous.html，所以只看这一批有没有东西进了 drafts/）
          const draftsRel = rel(path.join(dir, 'drafts')) + '/'
          // 这一批画布上多出了别的屏（开着的这个被改名成别的名字了）就不是「用这版」：别跳到原版。
          // 只算画布认的屏（和 allScreens 同一套筛法）：模型顺手写的 _probe.html、隐藏文件不算
          const renamed = allScreens(dir).some((n) => n !== path.basename(base) && !had.has(rel(path.join(dir, n))) && list.includes(rel(path.join(dir, n))))
          const fresh = list.includes(rel(base)) && (!had.has(rel(base)) || list.some((f) => f.startsWith(draftsRel) && fs.existsSync(path.join(root, f))))
          if (!renamed && (moved || fresh)) setTarget(id, { ...st.target, file: base }, { source: st.source, popup: false }).catch((e) => log(e))
        }
      }
    }
  }

  function auto(id, target) {
    setTarget(id, target, { source: 'auto' }).catch((e) => log(e))
  }

  const absOf = (sessionId, p) => path.resolve(cwdOf(sessionId), p.replace(/^~(?=\/|$)/, home))
  // 状态条说「正在写 x」的文件：在现在这套设计的文件夹里；还没有设计时，写什么都算（第一屏还在路上）
  const ownsFile = (st, abs) => !st.target || (st.target.kind === 'file' && (abs === st.target.file || st.target.directory && abs.startsWith(st.target.root + path.sep)))

  /**
   * 模型边说边推的流（DSH 的 agent/assistant-stream）。写文件时参数要流好几分钟才到 tool/call，
   * 这里提前从半截参数里认出工具名和文件名，状态条就不会一直「在想」；顺手数一下写了多少行。
   */
  function stream(sessionId, frame) {
    const st = sessionId && frame ? states.get(sessionId) : null
    if (!st || !st.turn) return
    if (frame.type === 'chunk' || frame.type === 'start' || frame.type === 'end') st.progressAt = now()
    if (frame.type === 'start' || frame.type === 'end') {
      // 这一次说完了：没写完的页面收尾（在看的 iframe 停在写到的地方）
      if (st.parts) for (const part of st.parts.values()) if (part.draft && drafts) drafts.end(part.draft, part.did)
      st.parts = null
      if (frame.type === 'start') {
        st.tool = ''
        st.writing = ''
        st.lines = 0
        // 写完落了地的留着（右侧栏靠它认出「刚才看着写的就是这屏」，单屏好换过去）；没写完的作废
        if (st.draft && !(st.draft.file && fs.existsSync(st.draft.file))) st.draft = null
      }
      return
    }
    const c = frame.type === 'chunk' ? frame.chunk : null
    if (!c || c.type !== 'tool-call-delta') return
    const parts = st.parts || (st.parts = new Map())
    let part = parts.get(c.index)
    if (!part) {
      part = { name: '', head: '', tail: '', file: '', lines: 0, last: '', abs: '', dec: null, draft: '', did: 0, prov: '' }
      parts.set(c.index, part)
      if (parts.size > 16) {
        // 挤掉最早的一个：先挑没在写页面的；挤掉的草稿收个尾，别让在看的一直挂着
        let k = null
        for (const [i, p] of parts) if (i !== c.index && !(p.draft && p.dec && !p.dec.done)) { k = i; break }
        if (k === null) for (const i of parts.keys()) if (i !== c.index) { k = i; break }
        const old = parts.get(k)
        if (old && old.draft && drafts) drafts.end(old.draft, old.did) // 只收它自己那份：同一个文件后来又开始重写的不动
        parts.delete(k)
      }
    }
    if (c.name) part.name = String(c.name)
    if (!part.name) return
    st.tool = part.name
    if (!WRITE_TOOL.test(part.name)) return
    const delta = typeof c.argumentsDelta === 'string' ? c.argumentsDelta : ''
    if (part.dec) {
      // 页面正文在流：还原出来的一截直接推给在看的预览
      const was = part.dec.done
      const text = part.dec.push(delta)
      if (text && part.draft && drafts) drafts.push(part.draft, text, part.did)
      if (part.dec.done) {
        if (!was && part.draft && drafts) drafts.end(part.draft, part.did)
        // 有的模型把正文排在文件名前面（DeepSeek V4.1 就这样）：正文写完了，接着从后面认文件名
        if (!part.file) {
          part.tail = (part.tail + delta).slice(-16384) // 只留最后一段：文件名在正文后面，前面再大的一块也挤不掉它
          const p = pathIn(part.tail)
          if (p) settle(sessionId, st, part, absOf(sessionId, p))
        }
      }
    } else if (!part.skip && part.head.length < 8192 && part.file !== '-') {
      part.head += delta
      if (!part.file) {
        const p = pathIn(part.head)
        if (p) settle(sessionId, st, part, absOf(sessionId, p))
      }
      // 整页写（write 的 content / create 的 file_text）：开一份草稿，边写边给预览
      const body = part.file !== '-' && drafts ? /"(?:content|file_text)"\s*:\s*"/.exec(part.head) : null
      if (body) startBody(sessionId, st, part, part.head.slice(body.index + body[0].length))
    }
    // 参数是 JSON：内容里的换行是两个字 \n；跨块切开的也算上
    const seen = (part.last + delta).match(/\\n/g)
    part.lines += seen ? seen.length : 0
    part.last = delta.slice(-1)
    if (part.file !== '-') {
      if (part.file) st.writing = part.file
      st.lines = part.lines // 文件名还没到（正文在前）也数行：状态条和占位里的鼠标都靠它动
    }
  }

  const pathIn = (text) => {
    const m = /"(?:file_path|filePath|path)"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(text)
    if (!m) return ''
    try { return JSON.parse(`"${m[1]}"`) } catch { return m[1] }
  }

  /** 认出了这次写的是哪个文件：记下；正文在前、草稿先挂在临时名字上的，现在对上真名字（不是一屏就作废） */
  function settle(sessionId, st, part, abs) {
    part.abs = abs
    part.file = ownsFile(st, abs) ? path.basename(abs) : '-'
    if (part.file !== '-') st.lastDir = draftDirOf(abs)
    if (!part.draft || !part.prov) return
    const d = st.draft
    const cur = !!d && d.serve === part.draft && !d.file
    if (part.file !== '-' && HTML_EXT.test(abs) && path.dirname(abs) === part.prov && !/^[._]/.test(part.file)) {
      if (cur) d.file = abs
    } else {
      // 不是一屏（子文件夹里的、探针、样式表）：作废，临时地址也读不到了（右侧栏已经在看后面那份的也作废）
      if (cur) st.draft = null
      if (drafts) drafts.drop(part.draft, part.did)
      part.draft = ''
    }
    part.prov = ''
  }

  let provisional = 0
  /**
   * 正文开始流了：要不要开草稿。名字先到的看名字（这套设计第一层的网页）；正文先到的看开头像不像网页，
   * 先挂在设计文件夹里一个临时名字上（相对地址照样对得上），名字到了再对上。
   * 还没有设计（第一屏）时先给这个文件夹开预览服务器，草稿从那里看。
   */
  function startBody(sessionId, st, part, rest) {
    const known = !!part.file
    const over = /(?:^|[^\\])(?:\\\\)*"/.test(rest) // 正文已经流完了（碰到没转义的引号）：不用再等
    if (!known && rest.length < 64 && !over) return // 正文先到：多攒一点再认是不是网页
    let ok = known ? HTML_EXT.test(part.abs) && !inCompDir(part.abs) : /^\s*<(?:!doctype\s+html|html)\b/i.test(rest)
    if (ok && !st.target && !st.design) {
      // 页面开头自己写了设计类型标记（<meta name="dsh-design">）：也是在做设计
      if (/<meta[^>]*dsh-design/i.test(rest)) st.design = true
      else if (rest.length <= 3000 && !over) return // 还在开头：等等标记
      else ok = false // 开头这么长还没有标记：不是在做设计（比如写代码的会话写了个网页），不开
    }
    const root = !ok ? '' : st.target && st.target.kind === 'file' ? st.target.root : known ? path.dirname(part.abs) : st.lastDir || ''
    // 只给「一屏」开：设计文件夹第一层的网页，_ / . 开头的是模型的探针、草稿，不算
    if (ok && known && (path.dirname(part.abs) !== root || /^[._]/.test(part.file))) ok = false
    if (ok && !root) ok = false
    if (known && !ok) {
      part.skip = true
      return
    }
    // 正文先到的不开草稿也要跟着还原：好知道正文在哪儿结束，后面才认得出文件名
    part.dec = createJsonStringDecoder()
    part.tail = ''
    let draft = null
    if (ok) {
      const serve = known ? part.abs : path.join(root, `__ddp_draft_${++provisional}__.html`)
      part.draft = serve
      part.prov = known ? '' : root // 挂在临时名字上的：记着它属于哪个文件夹，名字到了自己核对（不管这时右侧栏在看哪份）
      draft = { file: known ? part.abs : '', serve, root, id: drafts.begin(serve), origin: st.target ? st.origin : '' }
      if (!st.target) draft.accent = designAccent(root, readDesignManifest(root))
      part.did = draft.id // 草稿编号：之后推、收尾、作废都核对它（同一个文件又开始重写时，旧的不碰新的）
      st.draft = draft
    }
    const text = part.dec.push(rest)
    if (draft && text) drafts.push(draft.serve, text, draft.id)
    if (part.dec.done) {
      if (draft) drafts.end(draft.serve, draft.id)
      if (!known) {
        part.tail = rest // 正文里的引号都转义过（\"），认文件名不会认到正文里去
        const p = pathIn(rest)
        if (p) settle(sessionId, st, part, absOf(sessionId, p))
      }
    }
    // 第一屏的草稿开始流了：右侧栏关着就什么都看不到，弹一次（规矩和模型开了新页面一样，「自动打开预览」关着不弹）
    if (draft && !st.target && autoOpen(sessionId)) st.openRev++
    if (draft && !draft.origin) {
      open({ kind: 'file', file: draft.serve, root }).then((r) => {
        if (st.draft === draft) draft.origin = r.origin
      }, (e) => log(e))
    }
  }

  function startTurn(st, taskId) {
    st.textQuestion = false
    st.turn = true
    st.waitingAccent = ''
    st.end = ''
    st.progressAt = st.turnAt = st.turnSeen = now()
    st.activeTask = { id: taskId || crypto.randomUUID(), startedAt: st.turnAt, status: 'running' }
    st.tool = ''
    keepVersion(st, '')
  }

  function endTurn(st, live, reason) {
    // 先解除忙碌状态。即使中断或保存快照失败，下一次轮询也能发现这轮已经结束。
    st.turn = false
    st.activeTask = null
    st.taskSeq = (st.taskSeq || 0) + 1
    if (live) st.end = String(reason || '')
    if (st.ho && st.ho.end == null) st.ho = { ...st.ho, end: st.end || 'done' }
    st.turnAt = 0
    st.tool = ''
    st.writing = ''
    st.lines = 0
    if (st.parts && drafts) for (const part of st.parts.values()) if (part.draft) drafts.end(part.draft, part.did)
    st.parts = null
    // 最后一屏整页一下子到、马上就说完了：落了地的草稿留着（快照里刚写完的几秒还报，右侧栏放完它）
    if (!(st.draft && st.draft.file && fs.existsSync(st.draft.file))) st.draft = null
    st.asking = false
    const label = st.ask
    st.ask = ''
    if (live) {
      st.turns = (st.turns || 0) + 1 // DSH 只统计实时回合，忽略历史重放
      const v = keepVersion(st, label, 'ai')
      if (v && v.n > 1) onWrite(st.target)
    }
  }

  function beginTask(id, { taskId, label } = {}) {
    const st = stateOf(id)
    if (st.turn) {
      if (!taskId || taskId !== st.activeTask?.id) return { ok: false, reason: 'busy' }
    } else {
      if (typeof label === 'string') st.ask = label
      startTurn(st, taskId)
    }
    return { ok: true, taskId: st.activeTask.id, taskSeq: st.taskSeq || 0 }
  }

  function finishTask(id, { taskId, status = 'done' } = {}) {
    const st = states.get(id)
    const active = st?.activeTask
    // 迟到的任务回调不能结束后来才开始的任务。
    if (!active || taskId !== active.id) return { ok: false, reason: 'moved' }
    if (!['done', 'failed', 'aborted'].includes(status)) throw studioError('status', '未知的任务结束状态')
    endTurn(st, true, status === 'done' ? 'completed' : status === 'failed' ? 'error' : 'aborted')
    return { ok: true, taskId: active.id, status, taskSeq: st.taskSeq }
  }

  /** 会话事件 → 状态；自动发现只在没有目标、或目标也是自动发现的时候动手 */
  function observe(sessionId, event) {
    if (!sessionId || !event) return
    const d = event.data || {}
    const live = typeof event.time !== 'number' || now() - event.time < LIVE_MS
    const st = stateOf(sessionId)
    switch (event.type) {
      case 'user/message': {
        const ask = live ? askOf(d) : ''
        if (ask) st.ask = ask
        if (userLoadedSkill(d)) st.design = true
        break
      }
      case 'assistant/message': {
        if (!live || !st.turn) break
        const blocks = d.message?.content
        if (Array.isArray(blocks)) {
          const text = blocks.filter(b => b?.type === 'text').map(b => b.text).join('').trimEnd()
          st.textQuestion = !blocks.some(b => b?.type === 'tool-call') && /[？?][”"’')）]*$/.test(text)
          st.progressAt = now()
        }
        break
      }
      case 'turn/start':
        if (live) startTurn(st, d.taskId)
        break
      case 'turn/end':
        endTurn(st, live, d.reason?.kind)
        break
      case 'tool/call': {
        if (live) st.progressAt = now()
        // 加载了设计技能 / 调了预览工具：这个会话在做设计（重放历史时也认，DSH 重启后不丢）
        if (d.name === 'skill' && argsOf(d.arguments).name === DESIGN_SKILL) st.design = true
        if (d.name === 'preview_page') st.design = true
        if (!live) break
        if (d.name === ASK_TOOL) st.asking = true
        st.tool = String(d.name || '') // 状态条按它说「正在体检」「正在跑命令」…
        if (d.callId) {
          st.calls.set(d.callId, { name: d.name, args: argsOf(d.arguments) })
          if (st.calls.size > 64) st.calls.delete(st.calls.keys().next().value)
        }
        const p = writtenPath(d.name, d.arguments)
        if (!p) break
        const abs = absOf(sessionId, p)
        if (ownsFile(st, abs)) {
          st.writing = path.basename(abs)
          st.lastDir = draftDirOf(abs) // 下一页要是正文先到，草稿先挂在这个文件夹里（组件文件挂在设计根目录）
        }
        // 组件文件（#30，components/x.html）不是一屏：先写组件时别把 components/ 当成整套设计打开，第一个真页面才定预览目录
        if (HTML_EXT.test(abs) && !inCompDir(abs) && (!st.target || (st.source === 'auto' && st.target.kind === 'file'))) {
          st.pendingHtml = abs // 写完（tool/result）再预览，免得打开一个还不存在的文件
        }
        break
      }
      case 'tool/result': {
        if (live && st.turn) st.progressAt = now()
        if (!st.boundCwd && d.meta && typeof d.meta.cwd === 'string' && d.meta.cwd) {
          cwds.set(sessionId, d.meta.cwd)
          if (st.target && saved[sessionId] && saved[sessionId].cwd !== d.meta.cwd) persist(sessionId, st)
        }
        st.writing = ''
        st.lines = 0
        st.tool = ''
        if (!live) break
        const pending = st.pendingHtml
        st.pendingHtml = ''
        const callId = (d.message && (d.message.toolCallId || (d.message.source && d.message.source.callId))) || d.callId || ''
        const call = callId ? st.calls.get(callId) : null
        if (callId) st.calls.delete(callId)
        if (!st.target && st.turn && call && !d.message?.isError) {
          const written = writtenPath(call.name, call.args)
          if (written && /^(tokens\.css|design\.json)$/.test(path.basename(written))) {
            const root = path.dirname(absOf(sessionId, written))
            st.waitingAccent = designAccent(root, readDesignManifest(root))
          }
        }
        if (call && !d.message?.isError && st.target?.kind === 'file') {
          const written = writtenPath(call.name, call.args)
          const abs = written && absOf(sessionId, written)
          if (abs) {
            const absCanon = path.join(canonicalPath(path.dirname(abs)), path.basename(abs))
            if (st.target.directory) {
              const key = path.relative(canonicalPath(st.target.root), absCanon).split(path.sep).join('/')
              if (key && !key.startsWith('../')) {
                if (!key.includes('/') && HTML_EXT.test(key)) st.writtenPages?.add(key)
                else st.writtenAssets?.add(key)
                onWrite(st.target)
              }
            } else if (st.target.file && absCanon === canonicalPath(st.target.file)) {
              onWrite(st.target)
            }
          }
        }
        if (call?.name === 'read_design_changes' && !d.message?.isError && !d.cancelled && !d.message?.cancelled) {
          confirmRead(sessionId, call.args, d.message?.content)
        }
        if (!call || call.name === ASK_TOOL) st.asking = false
        if (pending && fs.existsSync(pending) && (!st.target || st.source === 'auto') && !(st.target && st.target.file === pending)) {
          // 只有在做设计（加载了设计技能、或页面写了设计类型标记）才自动打开；别的任务写的网页只记下来，不弹
          // 用户关了「自动打开预览」：也只记下来，右侧栏给个按钮
          if (st.design || isDesignHtml(pending)) {
            st.design = true
            if (autoOpen(sessionId)) auto(sessionId, { kind: 'file', file: pending, root: path.dirname(pending) })
            else st.hint = pending
          } else st.hint = pending
        }
        if (st.target && st.source !== 'auto') break
        if (!st.design || !call) break
        const err = d.message && d.message.isError
        if (err) break
        const texts = textsOf(d.message && d.message.content)
        let command = ''
        if (SHELL_TOOL.test(String(call.name))) {
          command = String(call.args.command || '')
          for (const text of texts) {
            const m = BG_JOB.exec(text)
            if (!m) continue
            st.jobs.set(m[1], command)
            if (st.jobs.size > 32) st.jobs.delete(st.jobs.keys().next().value)
          }
        } else if (JOB_READ_TOOL.test(String(call.name))) {
          // 不认识的 job（比如插件重启前起的）：命令当空的，只认像启动信息的那一行
          command = st.jobs.get(String(call.args.job_id || call.args.jobId || call.args.id || '')) || ''
        } else break
        for (const text of texts) {
          const found = devServerIn(command, text, skipPorts())
          if (found) {
            // 项目部署在子目录下（Vite 的 base、Vue CLI 的 publicPath）：启动信息里的地址以 / 结尾，照它开，开根目录是 404
            const t = { kind: 'proxy', port: found.port, path: /^\/[^\s?#]*\/$/.test(found.path) ? found.path : '/' }
            // 已经开着这个端口：正看着哪一页就留在哪一页
            if (!(st.target?.kind === 'proxy' && st.target.port === t.port) && autoOpen(sessionId)) auto(sessionId, t)
            break
          }
        }
        break
      }
    }
  }

  /** 本地文件预览：存一版（和上一版一样就不存）；存了就让右侧栏刷新版本列表 */
  function keepVersion(st, label, by = '', id = [...states].find(([, value]) => value === st)?.[0]) {
    if (!history || !st.target || st.target.kind !== 'file') return null
    const was = history.skipped ? history.skipped(st.target) : null
    let v = null
    try { v = history.snapshot(st.target, label, by, metadataFor(id, st)) } catch (e) { log(e) }
    const now = history.skipped ? history.skipped(st.target) : null
    if (v || !was !== !now) st.vrev++ // 存上了、刚变成没存成、或没存成的提示该收起：都重拉
    return v
  }

  /** 预览里直接改字：在这一屏（key = 文件名）的 HTML 里把第 nth 处 before 换成 after，改前改后各存一版 */
  function editText(id, { target, targetKey = target, requestId, key, before, after, nth = 0, sig = '', raw = '' } = {}) {
    if (targetKey !== undefined) {
      const active = states.get(id)?.target
      if (!active || active.kind !== 'file' || !accepts(active, targetKey)) return { ok: false, reason: 'moved' }
      if (!key || !/^[a-f0-9]{16}$/.test(sig)) return { ok: false, reason: 'changed' }
    }
    const short = String(after).replace(/\s+/g, ' ').trim()
    // sig：撤销时带上改完那一刻文件的样子；之后文件又被别处改过（编辑器、模型）就不撤，免得按旧的「第几处」换错地方
    return rewrite(id, key, (html) => (sig && sigOf(html) !== String(sig) ? { ok: false, reason: 'changed' } : replaceText(html, before, after, Math.max(0, Math.floor(Number(nth) || 0)), typeof raw === 'string' ? raw : '')),
      `改字「${short.length > 16 ? short.slice(0, 16) + '…' : short}」`,
      { kind: 'text', before: String(before).replace(/\s+/g, ' ').trim().slice(0, 60), after: short.slice(0, 60) }, requestId)
  }

  /** 预览里调样式：把 css 写进这一屏（key）里那个元素（loc，见 findTag）的 style 属性，改前改后各存一版 */
  function editStyle(id, { key, loc, css, name, imp, requestId } = {}) {
    const short = String(name || (loc && loc.tag) || '').trim()
    const clean = cleanCss(css)
    return rewrite(id, key, (html) => loc?.sig && sigOf(html) !== loc.sig ? { ok: false, reason: 'changed' } : setStyle(html, loc || {}, css, imp), `调样式「${styleElement(short)}」`,
      { kind: 'style', name: short, css: clean || {}, inline: true }, requestId)
  }

  /**
   * 调样式写进共用的样式表（各屏一起变）：file 是设计目录里的 .css（调用方已核对过在目录里），把 css 写进第 n 条 sel 规则；
   * 这一屏（key）那个元素（loc）行内 style 里同名的几项去掉（不然盖过样式表，看着没变）。改前改后各存一版。
   * cls：选择器里元素带的那个 class，数一数别的屏还有几处行内写着自己的值（之前直接保存的），告诉用户没跟着变。
   * page：规则写在这一屏自己的 <style> 里（本页同类一起改）：file 必须就是这一屏的 HTML（真实路径对得上），别的 HTML 一律不写；
   * 规则和元素在同一份文件里，一次读进来、改规则、清行内，一次落盘、一次版本。只动这一屏，所以单页预览也能用。
   */
  function editRule(id, { key, loc, file, sel, n = 0, css, name, cls = '', page = false, requestId } = {}) {
    const st = states.get(id)
    const t = st && st.target
    if (!t || t.kind !== 'file') return { ok: false, reason: 'not-file' }
    if (busyRoot(t.root)) return { ok: false, reason: 'busy' }
    const pageSheet = page === true
    if (!pageSheet && t.scope !== 'directory') return { ok: false, reason: 'scope' }
    const previous = transactions.cached(t, 'rule', requestId)
    if (previous) return resultState(id, previous)
    const rootReal = fs.realpathSync(t.root)
    let real = ''
    try { real = fs.realpathSync(String(file || '')) } catch { real = '' }
    if (!real || !real.startsWith(rootReal + path.sep) || !(pageSheet ? HTML_EXT.test(real) : /\.css$/i.test(real))) return { ok: false, reason: 'no-rule' }
    const stat = fs.statSync(real)
    if (Number.isFinite(loc?.pickedAt) && Math.floor(stat.mtimeMs) > loc.pickedAt) return { ok: false, reason: 'changed' }
    if (!stat.isFile() || stat.size > (pageSheet ? 8 : 2) * 1024 * 1024) return { ok: false, reason: 'no-rule' }
    const screen = String(key || path.basename(t.file))
    if (!scopeFor(t).writableKeys.includes(screen)) return { ok: false, reason: 'changed' }
    const sfile = path.join(t.root, screen)
    let source
    let screenReal = ''
    try {
      screenReal = fs.realpathSync(sfile)
      if (path.dirname(sfile) !== t.root || !HTML_EXT.test(screen) || !screenReal.startsWith(rootReal + path.sep) || fs.statSync(screenReal).size > 8 * 1024 * 1024) return { ok: false, reason: 'changed' }
      source = designText(fs.readFileSync(screenReal), screen)
    } catch (e) { return { ok: false, reason: e.code === 'encoding' ? 'encoding' : 'changed', error: e.message } }
    // 本页 <style>：规则文件不是这一屏自己（别的屏、软链接指到别处）就不写
    if (pageSheet && real !== screenReal) return { ok: false, reason: 'no-rule' }
    if (loc?.sig && sigOf(source) !== loc.sig) return { ok: false, reason: 'changed' }
    if (pageUsesComponents(source, dirReader(t.root))) return { ok: false, reason: 'comp' }
    const props = Object.keys(cleanCss(css) || {})
    const short = String(name || (loc && loc.tag) || '').trim()
    if (pageSheet) {
      const r = setRuleProps(source, sel, n, css)
      if (!r.ok) return r
      // <style> 里的内容不算标签（findTag 整块跳过），改了规则以后按 loc 照样找得到那个元素
      const cleaned = clearInline(r.text, loc || {}, props)
      if (!cleaned.ok) return cleaned
      const html = cleaned.html
      const label = `调样式「${styleElement(short)}」→ ${screen} 的 <style>`
      const count = classCount(html, cls)
      return writeResult(() => {
        keepVersion(st, '', 'pre', id)
        if (!history?.verifyBackup?.(t, [screen])) return { ok: false, reason: 'backup' }
        const response = { sig: sigOf(html), file: screen, sel: String(sel || ''), others: 0, imp: r.imp || [], scope: 'page', count }
        const result = commit(id, st, { kind: 'rule', label, pages: [screen], writes: new Map([[screen, html]]), expected: new Map([[screen, fingerprint(source)]]), requestId, response,
          detail: { name: short, css: cleanCss(css) || {}, sel: String(sel || '').slice(0, 120), file: screen, page: true } })
        if (result.change) keepVersion(st, label, 'me', id)
        return resultState(id, result)
      })
    }
    let cssBefore
    try { cssBefore = designText(fs.readFileSync(real), path.basename(real)) }
    catch (e) { if (e.code === 'encoding') return { ok: false, reason: e.code, error: e.message }; throw e }
    const r = setRuleProps(cssBefore, sel, n, css)
    if (!r.ok) return r
    const cleaned = clearInline(source, loc || {}, props)
    if (!cleaned.ok) return cleaned
    const html = cleaned.html !== source ? cleaned.html : null
    const rel = path.relative(rootReal, real).split(path.sep).join('/')
    const label = `调样式「${styleElement(short)}」→ ${path.basename(rel)}`
    const writes = new Map([[rel, r.text], ...(html === null ? [] : [[screen, html]])])
    let others = 0
    for (const k of scopeFor(t).pages) {
      if (k === screen) continue
      try { if (inlineOverrides(fs.readFileSync(path.join(t.root, k), 'utf8'), cls, props)) others++ } catch { /* 读不了不算 */ }
    }
    return writeResult(() => {
      keepVersion(st, '', 'pre', id)
      if (!history?.verifyBackup?.(t, [...writes.keys()])) return { ok: false, reason: 'backup' }
      const response = { sig: html === null ? loc?.sig : sigOf(html), file: rel, sel: String(sel || ''), others, imp: r.imp || [], scope: 'sheet' }
      const expected = new Map([[rel, fingerprint(cssBefore)], ...(html === null ? [] : [[screen, fingerprint(source)]])])
      const result = commit(id, st, { kind: 'rule', label, pages: [screen], writes, expected, requestId, response,
        detail: { name: short, css: cleanCss(css) || {}, sel: String(sel || '').slice(0, 120), file: rel } })
      if (result.change) keepVersion(st, label, 'me', id)
      return resultState(id, result)
    })
  }

  function unreadEdits(id, target = states.get(id)?.target) {
    if (!target?.designId) return []
    const db = transactions.load(target.designId, 'edits', 'seen')
    return db.edits.filter(event => event.seq > (db.seen[id] || 0))
  }

  const readReceipts = new Map()
  function readChanges(id, { targetKey, from, limit } = {}) {
    const [st, target] = changeScope(id, targetKey)
    const entries = unreadEdits(id).map(event => ({ ...event, root: target.root }))
    const batch = entries.filter(event => !from || event.seq >= from).slice(0, Math.min(10, Math.max(1, Number(limit) || 10)))
    if (!batch.length) return { entries: [], more: false }
    const paths = [...new Set(batch.flatMap(event => event.files.filter(key => !(event.settingsFiles || ['page-settings.json']).includes(key))))]
    let total = 0
    const fileRows = {}
    let completeThrough = batch.at(-1).seq
    for (const key of paths) {
      try {
        const item = readItem(target.root, key)
        const size = item.data?.length || 0
        const BINARY_EXT = /\.(?:png|jpe?g|gif|webp|bmp|ico|avif|tiff?|pdf|woff2?|ttf|otf|eot|zip|gz|tar|7z|mp3|mp4|mov|webm|wav|ogg|wasm|bin|exe|dll|so|dylib)$/i
        const isBinary = item.data != null && (BINARY_EXT.test(key) || item.data.includes(0))
        const text = !isBinary ? (item.data?.toString('utf8') ?? null) : null
        const isText = !isBinary && (text === null || Buffer.from(text).equals(item.data))
        if (!isText) {
          fileRows[key] = { binary: true, path: key, bytes: size, sha256: item.hash, exists: true, hash: item.hash }
        } else if (!item.hash) {
          fileRows[key] = { text, exists: false, hash: item.hash }
          total += size
        } else if (size <= 4096 && size + total <= 48 * 1024) {
          fileRows[key] = { text, exists: true, hash: item.hash }
          total += size
        } else {
          const note = `文件较大（${size} 字节），请用文件读取工具按需读取路径：${key}`
          fileRows[key] = { summary: note, bytes: size, exists: true, hash: item.hash }
          total += Buffer.byteLength(note)
        }
      } catch {
        fileRows[key] = { unavailable: true }
        completeThrough = Math.min(completeThrough, batch.find(event => event.files.includes(key)).seq - 1)
      }
    }
    const receipt = crypto.randomUUID()
    readReceipts.set(receipt, { id, designId: target.designId, root: target.root, from: batch[0].seq, through: completeThrough, expires: now() + 120000 })
    if (readReceipts.size > 1000) readReceipts.delete(readReceipts.keys().next().value)
    const db = transactions.load(target.designId)
    return { receipt, designId: target.designId, targetKey: target.targetKey, entries: batch, more: entries.at(-1).seq > batch.at(-1).seq,
      files: fileRows, settings: pageMetadata(id, st, true), screens: scopeFor(target).pages, display: db.display || {} }
  }

  // 只有签发的连续、可读批次可以推进游标。检查和写入放在同一事务里，避免乱序确认回退或跳过手改。
  function ackChanges(id, receipt) {
    const r = readReceipts.get(receipt)
    const reject = reason => ({ ok: false, through: 0, reason })
    if (!r) return reject('missing')
    if (r.id !== id) return reject('session')
    if (now() >= r.expires) {
      readReceipts.delete(receipt)
      return reject('expired')
    }
    const target = states.get(id)?.target
    if (!target || target.designId !== r.designId || target.root !== r.root) return reject('moved')
    let reason = ''
    try {
      transactions.modify(target, db => {
        // 取项目锁可能需要等待，落盘前再核对一次有效期。
        if (now() >= r.expires) {
          readReceipts.delete(receipt)
          reason = 'expired'
          return false
        }
        const last = Math.max(db.seen[id] || 0, (db.edits[0]?.seq || 1) - 1)
        if (r.from > last + 1) reason = 'gap'
        else if (r.through <= last) reason = 'stale'
        if (reason) return false
        db.seen[id] = r.through
      })
    } catch (e) {
      log(e)
      return reject(e.code || 'save')
    }
    if (reason) return reject(reason)
    readReceipts.delete(receipt)
    return { ok: true, through: r.through, reason: '' }
  }

  function confirmRead(id, args, content) {
    const target = states.get(id)?.target
    if (!target || !matchesTarget(target, args.targetKey)) return
    const texts = textsOf(content)
    for (const text of texts) {
      let output
      try { output = JSON.parse(text) } catch { continue }
      if (output?.receipt) ackChanges(id, output.receipt)
    }
  }

  /**
   * 改这一屏（key = 文件名）的 HTML：fn(原文) → { ok, html }。
   * 开发服务器的页面源码在项目里、不一定是这份 HTML，不在这里改（右侧栏改成让模型去改）。
   * 模型正在干活时不改：它可能正整份重写这个文件，改了也会被盖掉。
   */
  function rewrite(id, key, fn, label, detail = null, requestId) {
    const st = states.get(id)
    const t = st && st.target
    if (!t || t.kind !== 'file') return { ok: false, reason: 'not-file' }
    const previous = transactions.cached(t, detail.kind, requestId)
    if (previous) return resultState(id, previous)
    if (busyRoot(t.root)) return { ok: false, reason: 'busy' }
    const name = String(key || path.basename(t.file))
    if (!scopeFor(t).writableKeys.includes(name)) return { ok: false, reason: 'no-screen' }
    const file = path.join(t.root, name)
    if (path.dirname(file) !== t.root || !HTML_EXT.test(name) || !fs.existsSync(file)) return { ok: false, reason: 'no-screen' }
    // 软链接指到目录外的不读也不写
    let real = ''
    try { real = fs.realpathSync(file) } catch { real = '' }
    if (!real.startsWith(fs.realpathSync(t.root) + path.sep)) return { ok: false, reason: 'no-screen' }
    let was
    try { was = designText(fs.readFileSync(file), name) }
    catch (e) { if (e.code === 'encoding') return { ok: false, reason: e.code, error: e.message }; throw e }
    // 用了组件的屏（#30）：画面上的字和元素是展开出来的，按「第几处」写回会写到页面别处，交给模型改
    if (pageUsesComponents(was, dirReader(t.root))) return { ok: false, reason: 'comp', sig: sigOf(was) }
    const r = fn(was)
    if (!r.ok) return r
    const response = { file: name, prev: sigOf(was), sig: sigOf(r.html), ...(typeof r.nth === 'number' ? { nth: r.nth } : {}), ...(typeof r.orig === 'string' ? { orig: r.orig } : {}) }
    if (was === r.html) return { ok: true, ...response }
    return writeResult(() => {
      keepVersion(st, '', 'pre', id)
      if ((detail?.kind === 'style' || history?.verifyBackup) && !history?.verifyBackup?.(t, [name])) return { ok: false, reason: 'backup' }
      const result = commit(id, st, { kind: detail.kind, label, pages: [name], detail, writes: new Map([[name, r.html]]), expected: new Map([[name, fingerprint(was)]]), requestId, response })
      if (result.change) keepVersion(st, label, 'me', id)
      return resultState(id, result)
    })
  }

  /** 这个目录有没有会话的模型正在干活（它可能正整份重写文件，这时改了会被盖掉）；经软链接打开的同一个目录也算 */
  function busyRoot(root) {
    const realOf = (p) => { try { return fs.realpathSync(p) } catch { return p } }
    const mine = realOf(root)
    for (const o of states.values()) if (o.turn && o.target && o.target.kind === 'file' && (o.target.root === root || realOf(o.target.root) === mine)) return true
    return false
  }

  /**
   * 改设计目录里的几个文件（调节滑块写回：tokens.css、每屏 <html> 上的属性、tweaks.json）：fn(目录) → { ok, files, … }；
   * 改前改后各存一版。开发服务器的页面、模型正在干活时不改；给了 expectRoot 而现在看的不是它也不改
   */
  function editDir(id, fn, label, expectRoot, expectedRev, { targetKey, requestId, effect, allowSingleFile = false } = {}) {
    const st = states.get(id)
    const t = st?.target
    if (!t || t.kind !== 'file') return { ok: false, reason: 'not-file' }
    if (expectRoot !== undefined && (expectRoot || !targetKey) && (!expectRoot || canonicalPath(expectRoot) !== canonicalPath(t.root)) || targetKey && !accepts(t, targetKey)) return { ok: false, reason: 'moved' }
    if (!t.directory && !allowSingleFile) return { ok: false, reason: 'scope' }
    const previous = transactions.cached(t, 'dir', requestId)
    if (previous) return resultState(id, previous)
    if (expectedRev !== undefined && expectedRev !== st.rev) return { ok: false, reason: 'changed' }
    if (busyRoot(t.root)) return { ok: false, reason: 'busy' }
    const writes = new Map()
    const expected = new Map()
    keepVersion(st, '', 'pre', id)
    const remember = key => { if (!expected.has(key)) expected.set(key, readItem(t.root, key).hash) }
    const planning = {
      root: t.root,
      verify: files => {
        if (!history?.verifyBackup?.(t, files)) return false
        for (const key of files) remember(key)
        return true
      },
      put: (key, value) => { remember(key); writes.set(key, value) },
      read: key => {
        if (writes.has(key)) return writes.get(key)
        const item = readItem(t.root, key)
        if (!expected.has(key)) expected.set(key, item.hash)
        return item.data
      },
    }
    const r = designWriteScope.run(planning, () => fn(t.root))
    if (!r?.ok || !writes.size) return r
    if (!t.directory && [...writes.keys()].some((key) => !/^(?:annotations|fix-notes)\.json$/.test(key))) return { ok: false, reason: 'scope' }
    const name = typeof label === 'function' ? label(r) : label
    const pages = scopeFor(t).pages.filter(key => writes.has(key))
    const result = writeResult(() => commit(id, st, { kind: 'dir', label: String(name || ''), pages, writes, expected, requestId, response: r }))
    if (result.change) {
      effect?.(t.root)
      keepVersion(st, name, 'me', id)
    }
    return resultState(id, result)
  }

  /** 这套设计的模拟数据：{ fp, err }，没有 mock.json 给 null */
  function mockInfo(root) {
    try { const m = mockOf(root); return m ? { fp: m.fp, err: m.err || '' } : null } catch { return null }
  }

  /** 版本列表（新的在前）；开发服务器没有版本（项目自己有 git） */
  function versions(id) {
    const st = states.get(id)
    if (!history || !st || !st.target || st.target.kind !== 'file') return []
    return history.list(st.target)
  }
  /** 最近一次版本没存成的原因（目录太大）；没有给 null */
  function versionSkip(id) {
    const st = states.get(id)
    if (!history || !history.skipped || !st || !st.target || st.target.kind !== 'file') return null
    return history.skipped(st.target)
  }

  /** 回到某一版：现在的先存一版，再写回那一版的文件（目录监听会让预览自己刷新） */
  function restoreVersion(id, n, want = {}) {
    const [st, t] = changeScope(id, want.targetKey)
    return transactions.run(t, () => restoreLocked(id, st, t, n, want))
  }

  function restoreLocked(id, st, t, n, want) {
    if (!history || t.kind !== 'file') throw studioError('scope', '这个预览没有版本记录')
    if (want.root && canonicalPath(want.root) !== canonicalPath(t.root)) throw studioError('moved', '已经换了项目')
    if (want.targetKey && (!Number.isFinite(Number(want.at)) || !Number(want.at))) throw studioError('gone', '缺少版本时间')
    const cached = want.op !== 'plan' && transactions.cached(t, 'restore', want.requestId)
    if (cached) return resultState(id, cached)
    if (busyRoot(t.root)) throw studioError('busy', '模型正在写这个设计，请稍后还原')
    const version = history.find(t, n, want.at || undefined)
    if (!version) throw studioError('gone', '这一版已经不在了')
    const scope = metadataFor(id, st)
    const plan = history.plan(t, version, scope)
    const db = transactions.load(t.designId)
    const metadata = { display: plan.display }
    const focus = path.basename(t.file || '')
    const fallback = !plan.screens.includes(focus) ? plan.screens[0] || '' : focus
    if (!t.directory) metadata.settings = plan.settings
    if (t.directory && JSON.stringify(scope.pages) !== JSON.stringify(plan.screens)) metadata.screenOrder = plan.screens
    const signature = fingerprint(JSON.stringify([t.designId, canonicalPath(t.root), version.n, version.at, scope.pages, scope.owned,
      scope.settings, db.display, scope.pages.map(key => [key, readItem(t.root, key).hash]), plan.hashes, plan.skipped, plan.missing]))
    if (want.op === 'plan') {
      const planId = crypto.randomUUID()
      restorePlans.set(planId, { id, signature, expires: now() + 300000 })
      if (restorePlans.size > 200) restorePlans.delete(restorePlans.keys().next().value)
      const { overwrite, add, archive } = plan
      return { ok: true, planId, overwrite, add, archive, settingsFiles: plan.settingsFiles, skipped: plan.skipped, missing: plan.missing, screens: plan.screens,
        displayChanged: JSON.stringify(db.display ?? null) !== JSON.stringify(plan.display),
        settingsChanged: !t.directory && JSON.stringify(db.settings ?? null) !== JSON.stringify(plan.settings) }
    }
    if (want.targetKey || want.planId) {
      const approved = restorePlans.get(want.planId)
      if (!approved || approved.id !== id || approved.signature !== signature || now() > approved.expires) throw studioError('changed', '还原范围已更新，请重新预览')
    }
    let saved
    try {
      saved = history.take(t, '回退前', true, '', scope)
      const originals = [...plan.writes.keys()].filter(key => readItem(t.root, key).data !== null)
      if (!history.verifyBackup(t, originals)) throw Error('备份校验失败')
    } catch (e) { throw studioError('backup', '还原前无法存档：' + e.message) }
    const hashes = history.versionHtmlHashes(t, version)
    if (!plan.writes.size && Object.entries(metadata).every(([key, value]) => JSON.stringify(db[key] ?? null) === JSON.stringify(value))) {
      beforeRestore(t.root, hashes)
      return { ok: true, restored: 0, skipped: plan.skipped, missing: plan.missing, saved }
    }
    const result = commit(id, st, { kind: 'restore', label: `回到第 ${n} 版`, pages: plan.screens, writes: plan.writes, settingsFiles: plan.settingsFiles, expected: new Map(plan.hashes.map(([key, before]) => [key, before])), metadata,
      beforeOrder: scope.pages, detail: { n, count: plan.writes.size }, focus: { before: focus, after: fallback }, response: { restored: plan.writes.size, skipped: plan.skipped, missing: plan.missing, saved }, requestId: want.requestId,
      beforeWrite: () => beforeRestore(t.root, hashes) })
    if (result.change) keepVersion(st, `回到第 ${n} 版`, 'me', id)
    return resultState(id, result)
  }

  function lockedChange(id, body, fn) {
    return writeResult(() => {
      const [st, target] = changeScope(id, body.targetKey || '')
      return transactions.run(target, () => fn(st, target))
    })
  }

  function replay(id, body) {
    return lockedChange(id, body, (st, t) => {
      const cached = transactions.cached(t, 'replay', body.requestId)
      if (cached) return resultState(id, cached)
      if (t.kind === 'file' && busyRoot(t.root)) throw studioError('busy', '模型正在写这个设计')
      if (!['undo', 'redo'].includes(body.direction)) throw studioError('scope', '无效的重放方向')
      const result = transactions.replay(t, { ...body, rev: st.rev, beforeWrite: writes => t.kind === 'file' ?
        beforeRestore(t.root, [...writes].filter(([key, value]) => value && HTML_EXT.test(key)).map(([, value]) => fingerprint(value.data || value))) : undefined })
      updateFocus(st, result.focus)
      publishChange(st, result)
      if (result.change && result.change.kind !== 'layout') keepVersion(st, (body.direction === 'undo' ? '撤销：' : '重做：') + result.change.label, 'me', id)
      return resultState(id, result)
    })
  }

  function position(value) {
    if (!value || !Number.isFinite(value.x) || !Number.isFinite(value.y) || Math.abs(value.x) > 1000000 || Math.abs(value.y) > 1000000) throw studioError('scope', '无效的屏幕位置')
    return { x: value.x, y: value.y }
  }

  function layout(id, body) {
    return lockedChange(id, body, (st, t) => {
      const cached = transactions.cached(t, 'layout', body.requestId)
      if (cached) return resultState(id, cached)
      if (body.version || t.scope === 'proxy' || t.kind !== 'file') throw studioError('scope', '这份排布只读')
      const db = transactions.load(t.designId)
      if (body.expectedLayoutRev !== db.layoutRev) throw studioError('changed', '画布排布已更新')
      const accepted = scopeFor(t).pages
      const positions = { ...db.positions }
      const pages = Object.keys(body.positions || {})
      for (const key of pages) {
        if (!accepted.includes(key)) throw studioError('scope', '找不到这一屏：' + key)
        if (body.positions[key] === null) delete positions[key]
        else positions[key] = position(body.positions[key])
      }
      return resultState(id, commit(id, st, { kind: 'layout', label: '移动屏幕', pages, metadata: { positions }, requestId: body.requestId }, { version: false }))
    })
  }

  function screenop(id, body) {
    return lockedChange(id, body, (st, t) => {
      const operation = 'screen-' + body.op
      const cached = transactions.cached(t, operation, body.requestId)
      if (cached) return resultState(id, cached)
      if (body.version || body.v || t.kind !== 'file' || !['copy', 'paste', 'remove'].includes(body.op)) throw studioError('scope', '这一屏只读')
      if (body.expectedRev !== st.rev) throw studioError('changed', '设计已更新')
      const scope = metadataFor(id, st)
      const keys = Array.isArray(body.keys) ? [...new Set(body.keys)] : []
      if (keys.some(key => !scope.pages.includes(key))) throw studioError('scope', '选择中有不可用的屏')
      if (body.op !== 'paste' && !keys.length) throw studioError('scope', '请先选择屏')
      const db = transactions.load(t.designId)
      if (body.op === 'copy') {
        const clipId = crypto.randomUUID()
        const rows = scope.pages.filter(key => keys.includes(key)).map(key => ({ key, hash: readItem(t.root, key).hash, position: db.positions[key] }))
        clips.set(clipId, { designId: t.designId, rows, expires: now() + 30 * 60 * 1000 })
        if (clips.size > 200) clips.delete(clips.keys().next().value)
        return { ok: true, clipId, keys: rows.map(row => row.key), designId: t.designId }
      }
      if (!t.directory) throw studioError('scope', '请先打开设计文件夹')
      if (busyRoot(t.root)) throw studioError('busy', '模型正在写这个设计')
      const settings = { ...scope.settings, screens: { ...scope.settings.screens } }
      const positions = { ...db.positions }
      const writes = new Map()
      const expected = new Map()
      const newKeys = []
      if (body.op === 'remove') {
        for (const key of keys) {
          if (!scope.owned.includes(key)) throw studioError('scope', '无法确认文件归属：' + key)
          const original = readItem(t.root, key)
          if (!original.data) throw studioError('changed', key + ' 已移除')
          expected.set(key, original.hash)
          writes.set(key, null)
          delete settings.screens[key]
          delete positions[key]
        }
      } else {
        const clip = clips.get(body.clipId)
        if (!clip || clip.designId !== t.designId || clip.expires < now()) throw studioError('gone', '剪贴板里的屏已失效')
        for (const row of clip.rows) {
          const source = readItem(t.root, row.key)
          if (source.hash !== row.hash || !source.data) throw studioError('changed', row.key + ' 已更新')
          const ext = path.extname(row.key)
          const name = row.key.slice(0, -ext.length)
          let num = 1
          let key
          do { key = name + '-copy' + (num === 1 ? '' : '-' + num) + ext; num++ }
          while (writes.has(key) || fs.lstatSync(path.join(t.root, key), { throwIfNoEntry: false }))
          expected.set(key, null)
          writes.set(key, { data: source.data, mode: source.mode })
          if (settings.screens[row.key]) settings.screens[key] = settings.screens[row.key]
          if (row.position) positions[key] = { x: row.position.x + 32, y: row.position.y + 32 }
          newKeys.push(key)
        }
      }
      const settingsFiles = []
      if (JSON.stringify(settings.screens) !== JSON.stringify(scope.settings.screens || {})) {
        writes.set(scope.settingsFile, pageSettingsBytes(settings))
        settingsFiles.push(scope.settingsFile)
      }
      const screenOrder = [...scope.pages.filter(key => writes.get(key) !== null), ...newKeys]
      const owned = [...new Set([...(db.owned || []), ...scope.owned, ...newKeys])]
      keepVersion(st, '', 'pre', id)
      const originals = [...writes.keys()].filter(key => readItem(t.root, key).data !== null)
      if (!history?.verifyBackup?.(t, originals)) throw studioError('backup', '屏文件备份校验失败')
      const oldFocus = path.basename(t.file || '')
      const nextFocus = screenOrder.includes(oldFocus) ? oldFocus : screenOrder[0] || ''
      const change = commit(id, st, { kind: operation, label: newKeys.length ? '粘贴屏幕' : '移除屏幕', pages: newKeys.length ? newKeys : keys,
        writes, settingsFiles, expected, beforeOrder: scope.pages, metadata: { screenOrder, owned, positions }, focus: { before: oldFocus, after: nextFocus }, requestId: body.requestId, response: { newKeys } })
      if (change.change) keepVersion(st, change.change.label, 'me', id)
      return resultState(id, change)
    })
  }

  async function relocate(moved, location) {
    if (moved.file) transactions.relocateFile(moved.designId, path.basename(location || ''), path.basename(moved.file))
    for (const [id, rec] of Object.entries(saved)) {
      if (rec.target?.designId !== moved.designId && !moved.aliases?.includes(rec.target?.directory ? rec.target.root : rec.target?.file)) continue
      const target = resolveDesign(rec.target, { restore: true })
      if (!target) continue
      pendingSessions.set(id, { value: { ...rec, target }, restoredFrom: rec })
      const st = states.get(id)
      if (st?.target?.designId === moved.designId) {
        await setTarget(id, target, { source: st.source, popup: false, restore: true })
        st.rev++
        st.vrev++
      }
    }
    flushSessions()
  }

  /** 正在写的那页：预览服务器上的草稿地址 + 它在设计里的名字（和 screens 的 key 一样） */
  function draftOf(st) {
    const d = st ? st.draft : null
    if (!d || !d.origin) return null
    const relOf = (f) => path.relative(d.root, f).split(path.sep).join('/')
    const sv = relOf(d.serve || d.file)
    if (!sv || sv.startsWith('..')) return null
    // 就挂在这一屏自己的地址上，带个记号（serve.js 认它）：页面里的相对地址照常对得上。
    // 正文先到的先挂在临时名字上，key 空着（还不知道是哪屏），名字到了再填。
    // live：还在写、或刚写完（右侧栏这时才看到也值得放一遍：整页一下子到的，预览服务器会一截截放）
    const rec = drafts && drafts.get(d.serve)
    const live = !!rec && rec.id === d.id && (!rec.done || Date.now() - (rec.endAt || 0) < DRAFT_LIVE_MS)
    if (!st.turn && !live) return null // 这一轮说完了：只报刚写完的那份
    // 页面开头写的设计类型（<meta name="dsh-design" content="miniprogram 390x844">）：真文件还没摆出来时，右侧栏靠它套对外框
    const mt = rec && /<meta\b[^>]*\bname\s*=\s*["']?dsh-design\b[^>]*>/i.exec(rec.text.slice(0, 6000))
    const mc = mt && /\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(mt[0])
    // lump：写完了、而且是整段一下子到的（右侧栏放完这份再换真文件；一路流着写的落地就换）
    return { ...(d.accent ? { accent: d.accent } : {}), key: d.file ? relOf(d.file) : '', url: `${d.origin}/${sv.split('/').map(encodeURIComponent).join('/')}?__ddp_draft=${d.id}`, live, lump: !!(live && rec.done && rec.lump), meta: mc ? (mc[1] ?? mc[2] ?? '').slice(0, 80) : '' }
  }

  // Give the first canvas render the page's own declaration, before its iframe
  // reports metadata. Cache bounded reads by file identity; do not follow links.
  const metaHints = new Map()
  function pageHint(target, key) {
    if (!key || path.basename(key) !== key) return null
    const name = path.join(target.root, key)
    try {
      const s = fs.lstatSync(name)
      if (!s.isFile()) return null
      const stamp = [s.dev, s.ino, s.size, s.mtimeMs, s.ctimeMs].join('/')
      const cached = metaHints.get(name)
      if (cached?.stamp === stamp) return cached.hint
      const meta = parseMeta(metaOfFile(name))
      const hint = meta.kind || meta.size ? meta : null
      if (metaHints.size >= 256) metaHints.delete(metaHints.keys().next().value)
      metaHints.set(name, { stamp, hint })
      return hint
    } catch { return null }
  }

  function snapshot(id) {
    const st = states.get(id)
    if (!(st && st.target)) restore(id)
    else if (st.origin && !alive(st.origin, st.generation)) revive(id, st)
    const progressAt = st?.progressAt || st?.turnAt || 0
    const turnFor = st && st.turn && st.turnAt ? Math.max(0, now() - st.turnAt) : 0
    const task = { taskSeq: st?.taskSeq || 0, activeTask: st?.activeTask ? { ...st.activeTask } : null, busy: !!st?.turn }
    if (!st || !st.target) return { ...task, ...(st?.turn && st.waitingAccent && !st.draft ? { accent: st.waitingAccent } : {}), missingTarget: states.get(id)?.missingTarget || '', missingDesignId: st?.missingDesignId || '', target: null, rev: st ? st.rev : 0, openRev: st ? st.openRev : 0, turn: st ? st.turn : false, turnFor, progressAt, textQuestion: !!st?.textQuestion, tool: (st && st.turn && st.tool) || '', turns: st ? st.turns || 0 : 0, end: (st && st.end) || '', ho: (st && st.ho) || null, asking: !!(st && st.asking), writing: (st && st.turn && st.writing) || '', lines: (st && st.turn && st.lines) || 0, draft: draftOf(st), hint: st && st.hint && fs.existsSync(st.hint) ? st.hint : '', loading: restoring.has(id) }
    const { target, url, label, source, rev, openRev, turn, writing, changedAt, kind, size, view, origin } = st
    const file = target.kind === 'file'
    const db = transactions.load(target.designId, 'layoutRev', 'positions', 'display')
    const scope = scopeFor(target)
    return {
      ...task,
      pageSettings: pageMetadata(id, st),
      designId: target.designId, targetKey: target.targetKey, scope: target.scope, legacyFitTarget: st.legacyFitTarget || undefined,
      layoutRev: db.layoutRev, positions: db.positions, display: db.display || {},
      pages: scope.pages, entry: scope.entry, assetRoot: scope.assetRoot, writableKeys: scope.writableKeys,
      zipPages: file && !!st.zipPages,
      rootBusy: file && busyRoot(target.root),
      ...(file && st.accent ? { accent: st.accent } : {}),
      target: file ? { kind: 'file', file: target.file, root: target.root, designId: target.designId, targetKey: target.targetKey, scope: target.scope, ...(target.directory ? { directory: true } : {}) } : { kind: 'proxy', port: target.port, path: target.path, designId: target.designId, targetKey: target.targetKey, scope: target.scope },
      url: withPreviewToken(url, st.generation),
      label,
      source,
      rev,
      openRev,
      turn,
      turnFor, progressAt, textQuestion: !!st.textQuestion,
      tool: (turn && st.tool) || '',
      turns: st.turns || 0,
      end: st.end || '',
      ho: st.ho || null,
      asking: !!st.asking,
      writing,
      lines: (turn && st.lines) || 0,
      draft: draftOf(st),
      changedAt,
      changedFiles: st.changedFiles || [],
      changes: st.changes || [],
      kind,
      size,
      view,
      origin,
      vrev: st.vrev,
      trust: file ? trust() : '', // 「哪些算别人做的」的指纹：所有会话共用，远程看的右侧栏按它作废留着的打包结果
      watch: file ? watchTag(target.root) : '', // 预览服务器有没有在监听这个目录（开始 / 停止监听就变）：画布缩略图按它重新要（停了就得自己定时再要）
      mock: file ? mockInfo(target.root) : null, // 模拟数据（#30）：有 mock.json 才有；fp 变了右侧栏的「数据」面板重新连
      focus: file ? (target.file ? path.basename(target.file) : '') : target.path,
      missingTarget: file && !target.directory && !scope.entry ? target.file : '',
      hidden: st.hidden || 0, // 超过上限收起来的屏数
      maxScreens: MAX_SCREENS,
      screens: st.screens.map((key) => ({
        key,
        url: withPreviewToken(file ? `${origin}/${encodeURIComponent(key)}` : origin + key, st.generation),
        label: file ? key.replace(HTML_EXT, '') : key,
        ...(file && { declaredViewport: pageHint(target, key) }),
      })),
    }
  }

  /**
   * 右侧栏收起来没显示的那几屏（屏多过上限时最早的那些，#29）：按设计清单 / 创建顺序，导出全部屏时接在显示的前面。
   * 不是本地文件的设计、没收起来的给 []
   */
  function hiddenScreens(id) {
    const st = states.get(id)
    const t = st && st.target
    if (!t || t.kind !== 'file') return [] // 不看 st.hidden：刚加的屏目录监听还没报上来时，现扫的才准
    const on = new Set(st.screens)
    return scopeFor(t).pages.filter((k) => !on.has(k))
  }

  /** handoff_design 真写好了交接包：记下是哪套设计（步骤条：这轮还在跑就是「模型在做」） */
  function markHandoff(sessionId, root) {
    const st = stateOf(sessionId)
    st.ho = { root: String(root || ''), at: now(), end: st.turn ? null : 'done' }
  }

  return { scopeFor, accepts, readySnapshot, relocate, unreadEdits, readChanges, ackChanges, replay, layout, screenop, observe, beginTask, finishTask, stream, setTarget, setView, clear, changed, snapshot, setCwd, cwdOf, stateOf, forgetOpened, proxyPorts, versions, versionSkip, markHandoff, restoreVersion, editText, editStyle, editRule, editDir, hiddenScreens, keepVersion: (id, label) => keepVersion(stateOf(id), label) }
}
