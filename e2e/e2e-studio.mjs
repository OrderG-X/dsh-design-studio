/**
 * 设计台真机测试：全新的 DSH 网页版 + 本地「假模型」+ 无头 Chrome，在官方界面里走一遍第一期的功能
 *   ① 打包、装进全新的 DSH
 *   ② 假模型调 preview_page 打开一个三屏的 App 设计 → 右侧栏出画布；再调 check_design → 无头浏览器按真实尺寸量完把清单交回给模型；
 *     严重的问题附上局部截图；调 look_design → 工具结果里带一张真实渲染的截图；
 *     模型用提问卡问用户时，右侧栏提示「在等你回答」，答完就没了
 *   ③ 设计体检：首屏埋了四类问题（点击区、对比度、截断、小字），另两屏干净；点一条会定位；「让模型改」把清单放进输入框，发出去模型收得到
 *   ④ 改好首屏后「再查一次」→ 没问题
 *   ⑤ 导出 PDF / PPT / HTML 演示 → 设计目录 exports/ 里各一份，三页
 *   ⑥ 首页再出一版 home-b → 紧挨着首页；点它的「用这版」→ 输入框里是〔选定方向〕
 *   ⑦ 调样式：单看菜单屏，点「加入购物车」→ 面板认出它用的设计变量；拖圆角页面上先变，直接保存 → 源码里那个元素带上 style；
 *     再拖字号「放进对话」→ 输入框里是〔调样式〕；退出 → 没写回的改动撤掉
 *   ⑧ 换风格：外观面板「换风格」→ 一排风格卡，点「温暖手作」→ 输入框里是〔风格〕和整套配色
 *   ⑧b 画笔标注：工具栏「画笔标注」→ 在页面上画圈、箭头、写字，撤销 / 重做 →「放进对话」→ refs/ 里一张标注图（页面截图叠着画的），
 *     输入框里是〔标注〕和图的路径，叫模型先用 read_image 看；画布上画到两屏点「复制」→ 同一张图进剪贴板、不存文件（测试里换掉剪贴板，不碰真的）
 *   ⑨ 远程看：换个地址（remote.test，像手机走外网）打开同一个会话 → 连不上本机预览，右侧栏把这一屏打包放进沙盒 iframe：
 *     样式、写回的 style 都在，<base> 指着原地址（不漏 DSH 的地址），设计变量照样报上来；点页面里的链接换到那一屏；文件改了跟着变；体检照样量、导出照样能导
 *
 *   node e2e/e2e-studio.mjs [--dsh latest|next|<版本>] [--compat-smoke] [--keep]
 * 截图存到临时目录（结束时打印位置）；--keep 留着临时目录。要本机装着 Chrome（CHROME_BIN 可指定）。
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { round5Checks } from './round5.mjs'
import { round4Checks } from './round4.mjs'
import { dockChecks } from './dock.mjs'
import { forHost, hostCapabilities, is04 } from '../lib/preset.js'
import { onboardingChecks } from './onboarding.mjs'
import { spawn, spawnSync, execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const argv = process.argv.slice(2)
const DSH_SPEC = argv.includes('--dsh') ? argv[argv.indexOf('--dsh') + 1] : 'latest'
const KEEP = argv.includes('--keep')
const DESKTOP_EXE = argv.includes('--issue50') && process.env.DSH_ISSUE50_DESKTOP_EXE
const DESKTOP_PROFILE = DESKTOP_EXE && process.env.DSH_ISSUE50_DESKTOP_HOME
const MIGRATION = DESKTOP_EXE && process.env.DSH_ISSUE50_UPGRADE_STAGE
const MIGRATION_ROOT = MIGRATION && path.dirname(DESKTOP_PROFILE)
const ISSUE58 = argv.includes('--issue58')
const ISSUE50 = argv.includes('--issue50')
const COMPAT_SMOKE = ISSUE50 || argv.includes('--compat-smoke')
const MODE_ONLY = argv.includes('--mode-only') // 只跑「设计模式」那段（改 cordis.patch.yml 时用）
const ONLY_MODEL = argv.includes('--only-model') // 只跑「设计专用模型」那段（#68）
const ONLY_MOTION = argv.includes('--only-motion') // 只跑首页「组件库」那段（2.0）
const ONLY_WALL = argv.includes('--only-wall') // 只跑首页「风格库」那段（2.0）
const ONLY_LIB = argv.includes('--only-lib') // 只拍「市场」「我的」几页（2.0 打磨用）
const ONLY_ONBOARDING = argv.includes('--only-onboarding')
const ONLY_POLISH = argv.includes('--only-polish') // 打磨用：每页各种状态（深浅、窄栏、有内容）只拍右侧栏，存成 p-*.png
const ONLY_28 = argv.includes('--only-28') // 只跑 #28 调样式通知 + #29 屏多导出那两段（再加设计模式里的通知）
// --section <名>（可多个、可逗号分隔）：只跑列出的分段和它前面的准备；没给就跑全部。分段抛异常记一条 ✗、截图、恢复界面接着跑
const SECTIONS = argv.flatMap((a, i) => a === '--section' ? [argv[i + 1] || ''] : a.startsWith('--section=') ? [a.slice(10)] : []).join(',').split(',').map((x) => x.trim()).filter(Boolean)
const ANNOT = process.env.E2E_ANNOT === '1' // 业务标注的试验开关打开跑一遍（平时关着跑，看有没有带出别的变化）
const REGISTRY = 'https://registry.npmjs.org/'
const WIN = process.platform === 'win32'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const results = []
const check = (name, cond, extra = '') => {
  results.push({ name, ok: !!cond, extra: cond ? '' : String(extra) })
  console.log(`${cond ? '✓' : '✗'} ${name}${cond ? '' : `  ${extra}`}`)
  return !!cond
}
const failed = () => results.filter((r) => !r.ok)

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-studio-')))
const HOME = path.join(tmp, 'home')
fs.mkdirSync(HOME, { recursive: true })
// 外框库里先放一个外框：首页选「套外框」时下面列出来
{
  const fd = path.join(HOME, '.dsh', 'design-frames', 'demo-popup')
  fs.mkdirSync(fd, { recursive: true })
  fs.writeFileSync(path.join(fd, 'frame.json'), JSON.stringify({ id: 'demo-popup', name: '示例弹窗', size: [460, 640], css: [], frames: [{ id: 'popup', file: 'popup.html', name: '弹窗', slots: { main: '弹窗内容' } }] }))
  fs.writeFileSync(path.join(fd, 'popup.html'), '<!doctype html><html><head><meta charset="utf-8"><meta name="dsh-design" content="framed 460x640"></head><body><div data-frame="demo-popup/popup"><div data-slot="main"></div></div></body></html>')
}
const env = { ...process.env, HOME, USERPROFILE: HOME, DSH_HOME: path.join(tmp, 'dsh-home'), npm_config_registry: REGISTRY, DEEPSEEK_API_KEY: 'sk-e2e-fake', ...(COMPAT_SMOKE ? { DSH_DESIGN_LIBRARY_DIR: path.join(tmp, 'studio-works-isolated') } : {}) }
if (DESKTOP_EXE) {
  if (!DESKTOP_PROFILE || !path.resolve(DESKTOP_PROFILE).startsWith(path.resolve(os.tmpdir()) + path.sep)) throw new Error('Desktop profile must be disposable')
  env.DSH_HOME = DESKTOP_PROFILE
  env.DSH_DESKTOP_USER_DATA_DIR = MIGRATION ? path.join(MIGRATION_ROOT, 'upgrade-electron-data') : path.join(tmp, 'electron-data')
  if (MIGRATION) env.DSH_DESIGN_LIBRARY_DIR = path.join(MIGRATION_ROOT, 'works')
}
const pathKey = Object.keys(env).find(k => k.toUpperCase() === 'PATH') || 'PATH'
env[pathKey] = `${path.join(tmp, 'cli', 'node_modules', '.bin')}${path.delimiter}${env[pathKey] || ''}`
const run = (cmd, args, opts = {}) => {
  const r = spawnSync(cmd, args, { env, encoding: 'utf8', maxBuffer: 64 << 20, shell: WIN && cmd === 'npm', ...opts })
  return { code: r.status, stdout: r.stdout || '', out: ((r.stdout || '') + (r.stderr || '')).trim() }
}
const SHOTS = path.join(tmp, 'shots')
fs.mkdirSync(SHOTS, { recursive: true })

// 第一次打开有「预览版说明」挡着输入框：起 DSH 前在 web profile 的补丁层里记上已读（同 dsh-mobile 的 e2e）
function seedWelcome(cliDir) {
  const rel = path.join('@deepseek-ai', 'dsh-client-ui-settings-models', 'lib', 'client.js')
  const src = [path.join(tmp, 'cli', 'node_modules', rel), path.join(cliDir, 'node_modules', rel)].find((f) => fs.existsSync(f))
  const m = src && /WELCOME_NOTICE_SETTINGS_NAMESPACE = "([\w-]+)"[\s\S]{0,600}?WELCOME_NOTICE_VERSION = "([^"]+)"/.exec(fs.readFileSync(src, 'utf8'))
  if (!m) return '没找到版本号，照旧点「继续」'
  const [, id, version] = m
  if (!fs.existsSync(path.join(path.dirname(src), '..', '..', `dsh-client-${id}`))) return `存已读的 ${id} 不是插件，照旧点「继续」`
  const file = path.join(env.DSH_HOME, 'profiles', 'web', 'cordis.patch.yml')
  // 新建的补丁层是注释加一行 `[]`，先去掉它再接条目
  const old = (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '').replace(/^\[\]\s*$/m, '')
  if (new RegExp(`^- id: ${id}$`, 'm').test(old)) return `补丁层里已有 ${id}，没动`
  const entry = `- id: ${id}\n  name: "@deepseek-ai/dsh-client-${id}"\n  config:\n    welcomeNoticeVersion: ${JSON.stringify(version)}\n`
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, old && !old.endsWith('\n') ? `${old}\n${entry}` : old + entry)
  return `预先记上已读 ${version}`
}

// ── 设计稿：三屏 App，首屏埋问题 ──
const DESIGN = path.join(tmp, 'work', 'coffee-app')
const DECK = path.join(tmp, 'work', 'deck') // 幻灯片写死 1500×800，meta 没写尺寸（issue #10）
const DIAG = path.join(tmp, 'work', 'diagram') // 图表（思维导图）：用技能里的 diagram.css
const IMPL = path.join(tmp, 'work', 'impl') // 「做出来的」菜单屏（#25 和做出来的比）：少一行菜单，本机的小服务器出
let IMPL_PORT = 0
const cmpResults = [] // 模型调 compare_design 拿回来的文字
const WEBD = path.join(tmp, 'work', 'web') // 网页、meta 没写画幅（单看铺满右侧栏）：开右边面板时整体缩到面板左边（#22）
const TUNE = path.join(tmp, 'work', 'tune') // 调样式「各屏一起改」+ 手改后模型下一步收到通知（#28）
const BIG = path.join(tmp, 'work', 'big') // 70 屏的设计：右侧栏只显示 60 屏，导出要连收起来的 10 屏一起（#29）
const BIG_N = Math.max(70, Math.min(1000, Number(process.env.E2E_BIG_N) || 70)) // E2E_BIG_N=400：照 #29 那位的屏数量一量要多久
let tunePort = '' // 模型那一轮收到的整个请求
let rulesPing = '' // 2.0 项目规矩：存下以后下一轮模型收到的整个请求
let tuneDesign = '' // 设计模式会话里同样那一轮
const HEAD = (title) => `<!doctype html><html lang="zh"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><link rel="stylesheet" href="tokens.css">`
const BASE = 'body{margin:0;font:16px/1.5 -apple-system,"PingFang SC",sans-serif;background:var(--bg);color:var(--fg)}header{display:flex;align-items:center;justify-content:space-between;padding:16px 20px}h1{font-size:24px;margin:0}main{padding:0 20px}.go{display:flex;align-items:center;justify-content:center;width:100%;height:48px;border:0;border-radius:12px;background:var(--brand);color:#fff;font-size:16px;text-decoration:none}'
const HOME_BAD = `${HEAD('首页')}<style>${BASE}
.icon{width:26px;height:26px;border:0;border-radius:6px;background:#eee;font-size:13px;padding:0}
.hint{color:#c9c9c9}
.tag{display:block;width:150px;white-space:nowrap;overflow:hidden}
.fine{font-size:8px;color:#555}
</style></head><body><header><h1>晨光咖啡</h1><button class="icon" aria-label="搜索">搜</button></header>
<main><p class="hint">今天想喝点什么</p><span class="tag">本周新品：桂花燕麦拿铁限时供应中</span><p class="fine">价格以门店为准</p><a class="go" href="menu.html">去点单</a></main></body></html>`
const HOME_GOOD = `${HEAD('首页')}<style>${BASE}
.icon{width:44px;height:44px;border:0;border-radius:10px;background:#eee;font-size:15px;padding:0}
.hint{color:#555}
.tag{display:block;width:150px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.fine{font-size:12px;color:#555}
</style></head><body><header><h1>晨光咖啡</h1><button class="icon" aria-label="搜索">搜</button></header>
<main><p class="hint">今天想喝点什么</p><span class="tag">本周新品：桂花燕麦拿铁限时供应中</span><p class="fine">价格以门店为准</p><a class="go" href="menu.html">去点单</a></main></body></html>`
const MENU = `${HEAD('菜单')}<style>${BASE}li{padding:12px 0;border-bottom:1px solid #eee;list-style:none}ul{padding:0}</style></head><body>
<header><h1>菜单</h1></header><main><ul><li>美式 ¥18</li><li>拿铁 ¥22</li><li>桂花燕麦拿铁 ¥26</li></ul><a class="go" href="cart.html">加入购物车</a></main></body></html>`
const CART = `${HEAD('购物车')}<style>${BASE}p{margin:12px 0}</style></head><body>
<header><h1>购物车</h1></header><main><p>拿铁 × 1　¥22</p><p>合计 ¥22</p><button class="go">去结算</button></main></body></html>`
// 模型「改坏」购物车：浅灰小字
const CART_BAD = CART.replace('<p>合计 ¥22</p>', '<p style="color:#d4d4d4;font-size:8px">合计 ¥22（不含配送费）</p>')
function writeDesign() {
  fs.mkdirSync(DESIGN, { recursive: true })
  fs.writeFileSync(path.join(DESIGN, 'tokens.css'), ':root{--bg:#fffaf3;--fg:#2b1d14;--brand:#6b3e26}\n')
  // 画布按生成顺序排：一屏一屏写，隔一下
  const t0 = Date.now() / 1000 - 60
  ;[['home.html', HOME_BAD], ['menu.html', MENU], ['cart.html', CART]].forEach(([f, s], i) => {
    const p = path.join(DESIGN, f)
    fs.writeFileSync(p, s)
    fs.utimesSync(p, t0 + i * 5, t0 + i * 5)
  })
  if (ANNOT) fs.writeFileSync(path.join(DESIGN, 'annotations.json'), JSON.stringify(ANNOTS))
}
const ANNOTS = { annotations: [
  { id: 'menu-01', page: 'menu.html', type: 'rule', title: '价格含税', detail: '**第一行**\n- 列表项', selector: 'h1', anchorLabel: '标题', source: 'PRD 2.6', status: 'open' },
  { id: 'menu-02', page: 'menu.html', type: 'state', title: '售罄置灰', selector: '.go', fallbackText: '加入购物车' },
  { id: 'menu-03', page: 'menu.html', title: '找不到的', selector: '.gone' },
  { id: 'cart-01', page: 'cart.html', title: '合计含配送费', fallbackText: '去结算' },
  { id: 'cart-02', page: 'cart.html', title: '整屏的说明' },
] }

const ISSUE50_DIR = MIGRATION ? path.join(MIGRATION_ROOT,'网页 项目','issue50-site-cms') : path.join(tmp, 'work', 'issue50-site-cms')
const ISSUE50_STALL_PATH = path.join(tmp,'work','issue50-controlled-stall','retry-issue50.html')
const ISSUE50_KEY = MIGRATION ? '内容 页面.html' : 'content-issue50.html'
const FIRST_DRAFT = path.join(path.dirname(DESIGN), 'first-draft', 'first.html')
// ── 假模型：Anthropic Messages，SSE ──
const llmLog = []
function sse(res, blocks, stop) {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' })
  const ev = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`)
  ev('message_start', { message: { id: `msg_${Date.now()}`, type: 'message', role: 'assistant', model: 'deepseek-flash', content: [], stop_reason: null, usage: { input_tokens: 10, output_tokens: 0 } } })
  blocks.forEach((b, i) => {
    if (b.type === 'text') {
      ev('content_block_start', { index: i, content_block: { type: 'text', text: '' } })
      ev('content_block_delta', { index: i, delta: { type: 'text_delta', text: b.text } })
    } else {
      ev('content_block_start', { index: i, content_block: { type: 'tool_use', id: b.id, name: b.name, input: {} } })
      ev('content_block_delta', { index: i, delta: { type: 'input_json_delta', partial_json: JSON.stringify(b.input) } })
    }
    ev('content_block_stop', { index: i })
  })
  ev('message_delta', { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 5 } })
  ev('message_stop', {})
  res.end()
}
// 慢慢写一个文件：先流开头，隔一会儿再流完（文件要等工具跑了才落地）
function slowWrite(res, file, html, holdMs) {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' })
  const ev = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`)
  ev('message_start', { message: { id: `msg_${Date.now()}`, type: 'message', role: 'assistant', model: 'deepseek-flash', content: [], stop_reason: null, usage: { input_tokens: 10, output_tokens: 0 } } })
  ev('content_block_start', { index: 0, content_block: { type: 'tool_use', id: 'toolu_e2e_slow', name: 'write', input: {} } })
  const json = JSON.stringify({ file_path: file, content: html })
  const cut = Math.floor(json.length / 2)
  ev('content_block_delta', { index: 0, delta: { type: 'input_json_delta', partial_json: json.slice(0, cut) } })
  setTimeout(() => {
    ev('content_block_delta', { index: 0, delta: { type: 'input_json_delta', partial_json: json.slice(cut) } })
    ev('content_block_stop', { index: 0 })
    ev('message_delta', { delta: { stop_reason: 'tool_use', stop_sequence: null }, usage: { output_tokens: 5 } })
    ev('message_stop', {})
    res.end()
  }, holdMs)
}
const textOf = (m) => (typeof m.content === 'string' ? m.content : (m.content || []).map((c) => c.text || (c.type === 'tool_result' ? '[tool_result]' : '')).join(' '))
const fullChatMessages = []
let splitChatMessage = ''
let fixAsk = '' // 「加入对话」发出去后模型收到的那段
// 标准模式、设计模式各问一次：模型收到的工具、技能目录里有没有 DSH 自带的 dsh-doc；再让它加载 office 技能，看 Office 工具进来没有
const probes = []
const selfChecks = [] // 模型调 check_design 拿回来的结果
const selfCheckImgs = [] // 每次 check_design 结果里带了几张图（严重问题的局部截图）
const looks = [] // 模型调 look_design 拿回来的（原样的 tool_result 内容：一段字 + 几张图）
const resultOf = (m) => (Array.isArray(m.content) ? m.content : []).filter((c) => c.type === 'tool_result').map((c) => (typeof c.content === 'string' ? c.content : (c.content || []).map((x) => x.text || '').join(''))).join('\n')
let round5FirstFile, finishFirstScreen, round5Single = false
let finishPaletteWait
const llm = http.createServer((req, res) => {
  let raw = ''
  req.on('data', (c) => { raw += c })
  req.on('end', () => {
    let body = {}
    try { body = JSON.parse(raw) } catch {}
    const msgs = body.messages || []
    const last = msgs[msgs.length - 1] || {}
    const agent = Array.isArray(body.tools) && body.tools.length > 0
    llmLog.push({ path: req.url, model: body.model, agent, tools: (body.tools || []).map((t) => t.name), last: textOf(last).slice(0, 80), ...(COMPAT_SMOKE ? { markers: ['PROBE-OFF-ONLY','PROBE-ON-ONLY','PROBE-OFF-AGAIN','PROBE-DESIGN-MODE'].filter(marker => msgs.some(x=>textOf(x).includes(marker))), studioHint: JSON.stringify(body.system ?? '').includes('ui-design'), toolBindings: ['preview_page','check_design','look_design'].filter(k => JSON.stringify([body.system,body.tools]).includes(k)) } : {}) })
    if (!req.url.includes('/messages')) { res.writeHead(404); return res.end() }
    if (!agent) return sse(res, [{ type: 'text', text: '咖啡 App' }], 'end_turn')
    const said = textOf(last)
    if ((ISSUE58 || COMPAT_SMOKE) && said.includes('ISSUE58-OPEN') && !said.includes('[tool_result]')) {
      return sse(res,[{type:'tool_use',id:'toolu_issue58_'+llmLog.length,name:'preview_page',input:{target:path.join(tmp,'work','issue58','b.html'),kind:'desktop',size:'640x440',devices:['640x440']}}],'tool_use')
    }
    const firstScreen = said.match(/ROUND5-(FIRST|SINGLE)-(zh|en)/)
    if (firstScreen) {
      round5Single = firstScreen[1] === 'SINGLE'
      round5FirstFile = path.join(tmp, 'work', 'round5-' + firstScreen[1].toLowerCase() + '-' + firstScreen[2], 'home.html')
      return sse(res, [{ type: 'tool_use', id: 'toolu_r5_first', name: 'write', input: { file_path: round5FirstFile, content: HOME_GOOD } }], 'tool_use')
    }
    if (Array.isArray(last.content) && last.content.some(c => c.tool_use_id === 'toolu_r5_first')) {
      // SINGLE：不传 devices，走单屏视图（没有缩放条）
      return sse(res, [{ type:'tool_use', id:'toolu_r5_canvas', name:'preview_page', input:round5Single ? {target:round5FirstFile, kind:'app'} : {target:round5FirstFile, kind:'app', devices:['390x844']} }], 'tool_use')
    }
    if (Array.isArray(last.content) && last.content.some(c => c.tool_use_id === 'toolu_r5_canvas')) {
      finishFirstScreen = () => sse(res, [{ type: 'text', text: '好了。' }], 'end_turn')
      return
    }
    if (said.includes('WAIT-PALETTE')) {
      return sse(res, [{ type: 'tool_use', id: 'toolu_e2e_tokens', name: 'write', input: { file_path: path.join(path.dirname(FIRST_DRAFT), 'tokens.css'), content: ':root{--brand:#660874}' } }], 'tool_use')
    }
    if (Array.isArray(last.content) && last.content.some(c => c.type === 'tool_result' && c.tool_use_id === 'toolu_e2e_tokens')) {
      finishPaletteWait = () => sse(res, [{ type: 'text', text: '完成配色预览。' }], 'end_turn')
      return
    }
    if (said.includes('给招牌卡片加上收藏按钮')) fullChatMessages.push(said)
    if (said.includes('SPLIT-CHAT-TEST')) splitChatMessage = said
    // 探的那次加载技能回来了：MODE-PROBE 之后出现了工具结果（技能加载成功时 DSH 还会在后面再追加一条，所以不只看最后一条）
    const pr = probes[probes.length - 1]
    if (pr && !pr.after) {
      const at = msgs.map((m) => textOf(m)).findLastIndex((t) => t.includes('MODE-PROBE'))
      const back = at >= 0 && msgs.slice(at + 1).find((m) => Array.isArray(m.content) && m.content.some((c) => c.type === 'tool_result'))
      if (back) pr.after = { tools: (body.tools || []).map((t) => t.name), result: resultOf(back).slice(0, 200) }
    }
    if (said.includes('[tool_result]')) {
      if (ISSUE50 && Array.isArray(last.content) && last.content.some(c=>String(c.tool_use_id||'').startsWith('toolu_issue50_'))) console.log('Synthetic preview tool result: '+resultOf(last).slice(0,550))
      const ck = (last.content || []).find((c) => c.type === 'tool_result' && String(c.tool_use_id || '').startsWith('toolu_e2e_check'))
      if (ck) {
        selfCheckImgs.push(Array.isArray(ck.content) ? ck.content.filter((c) => c.type === 'image' && c.source && /jpe?g/.test(c.source.media_type || '') && (c.source.data || '').length > 1000).length : 0)
        selfChecks.push(resultOf(last))
      }
      if ((last.content || []).some((c) => c.type === 'tool_result' && c.tool_use_id === 'toolu_e2e_cmp')) cmpResults.push(resultOf(last))
      const look = (last.content || []).find((c) => c.type === 'tool_result' && c.tool_use_id === 'toolu_e2e_look')
      if (look) looks.push(look.content)
      return sse(res, [{ type: 'text', text: '好了。' }], 'end_turn')
    }
    if (said.includes('MODE-NEXT') && probes.length) { probes[probes.length - 1].next = (body.tools || []).map((t) => t.name); return sse(res, [{ type: 'text', text: '好。' }], 'end_turn') }
    if (said.includes('MODE-PROBE')) {
      probes.push({ tools: (body.tools || []).map((t) => t.name), doc: raw.includes('dsh-doc'), after: null })
      if (!(body.tools || []).some((t) => t.name === 'skill')) { probes[probes.length - 1].noSkill = true; return sse(res, [{ type: 'text', text: '没有 skill。' }], 'end_turn') }
      return sse(res, [{ type: 'tool_use', id: `toolu_e2e_skill${probes.length - 1}`, name: 'skill', input: { name: 'office' } }], 'tool_use')
    }
    if (raw.includes('LOAD-DESIGN') && !raw.includes('toolu_e2e_design')) return sse(res, [{ type: 'tool_use', id: 'toolu_e2e_design', name: 'skill', input: { name: 'ui-design' } }], 'tool_use')
    if (said.includes('ASK-ME')) {
      if (!(body.tools || []).some((t) => t.name === 'ask_user_question')) return sse(res, [{ type: 'text', text: '没有 ask_user_question。' }], 'end_turn')
      return sse(res, [{ type: 'tool_use', id: 'toolu_e2e_ask', name: 'ask_user_question', input: { questions: [{ id: 'feel', header: '风格', question: '想要什么感觉？', options: [{ label: '温暖手作' }, { label: '极简高级' }] }] } }], 'tool_use')
    }
    if (said.includes('MAKE-TAKE')) { fs.writeFileSync(path.join(DESIGN, 'home-b.html'), HOME_GOOD.replace('<title>首页</title>', '<title>首页 B</title>')); return sse(res, [{ type: 'text', text: '出了一版。' }], 'end_turn') }
    if (said.includes('SELF-CHECK')) {
      if (!(body.tools || []).some((t) => t.name === 'check_design')) return sse(res, [{ type: 'text', text: '没有 check_design。' }], 'end_turn')
      return sse(res, [{ type: 'tool_use', id: `toolu_e2e_check${selfChecks.length}`, name: 'check_design', input: {} }], 'tool_use')
    }
    if (said.includes('LOOK-AT')) {
      if (!(body.tools || []).some((t) => t.name === 'look_design')) return sse(res, [{ type: 'text', text: '没有 look_design。' }], 'end_turn')
      return sse(res, [{ type: 'tool_use', id: 'toolu_e2e_look', name: 'look_design', input: { screens: ['home.html'], size: '375x667' } }], 'tool_use')
    }
    if (said.includes('IMPL-CMP')) return sse(res, [{ type: 'tool_use', id: 'toolu_e2e_cmp', name: 'compare_design', input: { url: `http://localhost:${IMPL_PORT}/menu.html`, screen: 'menu.html' } }], 'tool_use')
    if (said.includes('DRAFT-FIRST')) return slowWrite(res, FIRST_DRAFT, `${HEAD('第一屏')}<meta name="dsh-design" content="app"></head><body><main><h1>第一屏草稿</h1><p>${'边写边看的内容。'.repeat(80)}</p></main></body></html>`, 8000)
    if (said.includes('OPEN-BIG')) return sse(res, [{ type: 'tool_use', id: 'toolu_e2e_open', name: 'preview_page', input: { target: path.join(BIG, `s${BIG_N}.html`) } }], 'tool_use')
    if (said.includes('OPEN-TUNE')) return sse(res, [{ type: 'tool_use', id: 'toolu_e2e_open', name: 'preview_page', input: { target: path.join(TUNE, 'a.html') } }], 'tool_use')
    if (raw.includes('RULES-PING') && !rulesPing) { rulesPing = raw; return sse(res, [{ type: 'text', text: '好。' }], 'end_turn') }
    if (raw.includes('TUNE-PORT') && !tunePort) { tunePort = raw; return sse(res, [{ type: 'text', text: '好，我先重读文件。' }], 'end_turn') }
    if (raw.includes('TUNE-DESIGN') && !tuneDesign) { tuneDesign = raw; return sse(res, [{ type: 'text', text: '好，我先重读文件。' }], 'end_turn') }
    if (said.includes('OPEN-SHOWCASE')) return sse(res, [{ type: 'tool_use', id: 'toolu_e2e_open', name: 'preview_page', input: { target: path.join(tmp, 'work', 'nail-booking', 'gallery.html') } }], 'tool_use')
    if (said.includes('OPEN-WEB')) return sse(res, [{ type: 'tool_use', id: 'toolu_e2e_open', name: 'preview_page', input: { target: path.join(WEBD, 'index.html') } }], 'tool_use')
    if (said.includes('OPEN-DIAGRAM')) return sse(res, [{ type: 'tool_use', id: 'toolu_e2e_open', name: 'preview_page', input: { target: path.join(DIAG, 'map.html') } }], 'tool_use')
    if (said.includes('OPEN-DECK')) return sse(res, [{ type: 'tool_use', id: 'toolu_e2e_open', name: 'preview_page', input: { target: path.join(DECK, 's1.html') } }], 'tool_use')
    // 别的任务写了个普通网页（没有设计标记）：不自动打开，设计台首页出「刚写好 xx ｜ 预览 ｜ ×」
    const plain = said.match(/PLAIN-HTML-(\w+)/)
    if (plain) fs.mkdirSync(path.join(tmp, 'work', 'plain'), { recursive: true })
    if (plain) return sse(res, [{ type: 'tool_use', id: 'toolu_e2e_plain_' + plain[1], name: 'write', input: { file_path: path.join(tmp, 'work', 'plain', plain[1] + '.html'), content: '<!doctype html><html><head><meta charset="utf-8"><title>普通网页</title></head><body><h1>普通网页 ' + plain[1] + '</h1>' + '<p>写代码时顺手写的网页。</p>'.repeat(120) + '</body></html>' } }], 'tool_use')
    if (Array.isArray(last.content) && last.content.some((c) => c.type === 'tool_result' && String(c.tool_use_id || '').startsWith('toolu_e2e_plain_'))) return sse(res, [{ type: 'text', text: '网页写好了。' }], 'end_turn')
    const stallAction = ISSUE50 && said.match(/ISSUE50-STALL-(RETRY|LATE|SWITCH|SLOW)/)
    if (stallAction) {
      const name=stallAction[1].toLowerCase()
      const target=path.join(path.dirname(ISSUE50_STALL_PATH),name,name+'-issue50.html')
      return sse(res,[{type:'tool_use',id:'toolu_issue50_'+name+'_'+llmLog.length,name:'preview_page',input:{target,kind:'web'}}],'tool_use')
    }
    if (ISSUE50 && said.includes('ISSUE50-OPEN')) {
      if (!(body.tools || []).some(t=>t.name==='preview_page')) return sse(res,[{type:'text',text:'Preview tool not registered for this session.'}],'end_turn')
      return sse(res,[{type:'tool_use',id:'toolu_issue50_'+String(MIGRATION||'clean').replaceAll('-','_')+'_'+llmLog.length,name:'preview_page',input:{target:path.join(ISSUE50_DIR,ISSUE50_KEY),kind:'web'}}],'tool_use')
    }
    if (said.includes('DESIGN-OPEN')) {
      if (!(body.tools || []).some((t) => t.name === 'preview_page')) return sse(res, [{ type: 'text', text: '没有 preview_page。' }], 'end_turn')
      return sse(res, [{ type: 'tool_use', id: 'toolu_e2e_open', name: 'preview_page', input: { target: path.join(DESIGN, 'home.html'), kind: 'app' } }], 'tool_use')
    }
    // 假装模型照清单改好了首屏 / 把购物车改坏了（直接写文件，和模型用工具写一样触发刷新）
    if (/〔设计检查〕|\[Design check\]/.test(said)) { fixAsk = said; fs.writeFileSync(path.join(DESIGN, 'home.html'), HOME_GOOD); return sse(res, [{ type: 'text', text: '改好了。' }], 'end_turn') }
    if (said.includes('BREAK-CART')) { fs.writeFileSync(path.join(DESIGN, 'cart.html'), CART_BAD); return sse(res, [{ type: 'text', text: '购物车改好了。' }], 'end_turn') }
    return sse(res, [{ type: 'text', text: '你好。' }], 'end_turn')
  })
})

// ── 无头 Chrome（CDP 走 --remote-debugging-pipe）──
function chromeBin() {
  const roots = [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].filter(Boolean)
  const c = {
    darwin: ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'],
    win32: roots.map((d) => path.join(d, 'Google', 'Chrome', 'Application', 'chrome.exe')),
    linux: ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable'],
  }
  return [process.env.CHROME_BIN, ...(c[process.platform] || [])].filter(Boolean).find((p) => fs.existsSync(p)) || null
}
// 只结束本次 spawn 的子进程。先按确切 PID 查 ps，再核对父 PID。
function stopOwned(child, signal) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return
  const state = spawnSync('ps', ['-p', String(child.pid), '-o', 'pid=,ppid='], { encoding: 'utf8' })
  const [pid, parent] = (state.stdout || '').trim().split(/\s+/).map(Number)
  if (pid === child.pid && parent === process.pid) child.kill(signal)
}
function launchChrome(bin) {
  const udd = path.join(tmp, 'chrome')
  const proc = spawn(bin, ['--remote-debugging-pipe', `--user-data-dir=${udd}`, '--headless=new', '--no-first-run', '--no-default-browser-check',
    '--window-size=1600,1000', `--lang=${process.env.E2E_LANG || 'zh-CN'}`, '--host-resolver-rules=MAP remote.test 127.0.0.1', '--no-proxy-server', ...(process.platform === 'darwin' ? ['--use-mock-keychain'] : []), ...(process.platform === 'linux' ? ['--no-sandbox'] : []), 'about:blank'],
  { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'], windowsHide: true })
  console.log('  Chrome PID ' + proc.pid)
  const pending = new Map()
  const events = [] // 没有 id 的消息（Target.attachedToTarget 这些）
  let seq = 0
  let buf = Buffer.alloc(0)
  proc.stdio[4].on('data', (d) => {
    buf = Buffer.concat([buf, d])
    let i
    while ((i = buf.indexOf(0)) >= 0) {
      const msg = JSON.parse(buf.subarray(0, i).toString('utf8'))
      buf = buf.subarray(i + 1)
      const p = msg.id && pending.get(msg.id)
      if (!p) { if (!msg.id) events.push(msg); continue }
      pending.delete(msg.id)
      if (msg.error) p.reject(new Error(msg.error.message)); else p.resolve(msg.result)
    }
  })
  const cdp = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const id = ++seq
    pending.set(id, { resolve, reject })
    proc.stdio[3].write(`${JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })}\0`)
    setTimeout(() => { if (pending.delete(id)) reject(new Error(`${method} 超时`)) }, 30000)
  })
  const close = () => new Promise((r) => {
    if (proc.exitCode !== null) return r()
    if (WIN) execFile('taskkill', ['/pid', String(proc.pid), '/T', '/F'], () => r())
    else { stopOwned(proc, 'SIGKILL'); setTimeout(r, 500) }
  })
  return { cdp, close, events }
}

async function launchDesktop(bin, cwd) {
  const port = 9240
  const proc = spawn(bin, ['--remote-debugging-address=127.0.0.1', '--remote-debugging-port='+port,
    '--user-data-dir='+env.DSH_DESKTOP_USER_DATA_DIR], {env,cwd,stdio:['ignore','pipe','pipe']})
  for (const stream of [proc.stdout,proc.stderr]) stream.on('data',d=>{webLog=(webLog+d).slice(-50000)})
  web=proc
  let desc
  for(let n=0;n<100&&!desc;n++) {
    if(proc.exitCode!==null) throw new Error('Packaged Desktop exited before DevTools')
    try { desc=await fetch('http://127.0.0.1:'+port+'/json/version',{signal:AbortSignal.timeout(900)}).then(r=>r.json()) } catch {}
    if(!desc) await sleep(500)
  }
  if(!desc?.webSocketDebuggerUrl) throw new Error('Packaged Desktop DevTools not available')
  const socket = new WebSocket(desc.webSocketDebuggerUrl)
  await new Promise((resolve,reject)=>{socket.addEventListener('open',resolve,{once:true});socket.addEventListener('error',reject,{once:true})})
  const events=[],pending=new Map()
  let seq=0
  socket.addEventListener('message',e=>{
    const msg=JSON.parse(e.data), p=pending.get(msg.id)
    if(p){pending.delete(msg.id);if(msg.error)p.reject(new Error(msg.error.message));else p.resolve(msg.result)}
    else if(!msg.id) events.push(msg)
  })
  return {events,close:async()=>socket.close(),cdp:(method,params={},sessionId)=>new Promise((resolve,reject)=>{
    const id=++seq;pending.set(id,{resolve,reject})
    socket.send(JSON.stringify({id,method,params,...(sessionId?{sessionId}:{})}))
    setTimeout(()=>{if(pending.delete(id))reject(new Error(method+' timeout'))},30000).unref()
  })}
}

// 设计模式 = DSH 标准模式的全部插件 + 设计台自己的两样（design-tool / design-skill）。拿装好的 DSH 的标准模式逐项比：
// DSH 加了插件或者改了配置，这里先红（rc.2 加的 Office 工具、自带技能目录就是这样漏掉的）
function presetDiff(cliRoot) {
  const req = createRequire(path.join(cliRoot, 'noop.js'))
  const yaml = req('js-yaml')
  const schema = yaml.DEFAULT_SCHEMA.extend([new yaml.Type('tag:yaml.org,2002:js', { kind: 'scalar', construct: (x) => ({ __jsExpr: x }) })])
  const plugins = (file) => { const doc = yaml.load(fs.readFileSync(file, 'utf8'), { schema }); let r = null; JSON.stringify(doc, (k, v) => { if (!r && v && Array.isArray(v.plugins)) r = v.plugins; return v }); return r || [] }
  const flat = (list, pre = '') => list.flatMap((e) => [[pre + e.id, e], ...(e.group && Array.isArray(e.config) ? flat(e.config, `${pre}${e.id}/`) : [])])
  const std = new Map(flat(plugins(path.join(cliRoot, 'node_modules', '@deepseek-ai', 'dsh-web-app', 'presets', 'standard.patch.yml'))))
  const version = req('@deepseek-ai/dsh/package.json').version
  const mine = new Map(flat(forHost({ plugins: plugins(path.join(ROOT, 'cordis.patch.yml')) }, version, hostCapabilities(path.join(cliRoot, 'noop.js'))).plugins))
  const js = (v) => !!v && typeof v === 'object' && '__jsExpr' in v
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
  // 故意不同的地方。ours：设计模式这边必须是 !!js 表达式（多包了一层「旧版 DSH 没有就跳过」）；
  // newer：新版标准模式才有的设置，旧版标准模式没写时设计模式也可以先写上（旧版会忽略这个键）
  const conditionalTools = new Set(['tool-office', 'tool-cordis', 'tool-document'])
  const ours = { 'tool-office': ['disabled'], 'tool-cordis': ['disabled'], 'tool-document': ['disabled'], 'skill-filesystem': ['customSkillDirs'], 'tool-fs': is04(version) ? [] : ['applyPatch'], 'delegation/workflow-ptc': ['disabled'], 'delegation/tool-workflow': ['disabled'] }
  const newer = { 'delegation/tool-subagent-control': ['interrupt'], 'delegation/tool-subagent': ['modelSelectionSettings'], 'tool-subagent': ['modelSelectionSettings'] }
  const out = []
  const cmp = (id, where, a = {}, b = {}) => {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if (where === '' && (k === 'config' || k === 'id')) continue
      const ok = (ours[id] || []).includes(k) ? js(b[k])
        : (newer[id] || []).includes(k) && !(k in a) ? true
        : same(a[k], b[k])
      if (!ok) out.push(`${id}${where}.${k} 不同`)
    }
  }
  for (const [id, e] of std) {
    const m = mine.get(id)
    if (!m) { out.push(`少了 ${id}`); continue }
    cmp(id, '', e, m) // 包名、disabled、group、isolate……整行除了 config 都要一样
    if (id === 'persona' || e.group) continue // 人设是设计台自己的；组的 config 是子插件，上面 flat 逐个比了
    cmp(id, ' 的 config', e.config || {}, m.config || {})
  }
  // 设计模式多出来的行：只许设计台自己的两行，和旧版 DSH 还没有的 Office 工具（它那行是「找得到包才开」）
  for (const [id, m] of mine) if (!std.has(id) && !/^design-/.test(id) && !(conditionalTools.has(id) && js(m.disabled))) out.push(`多了 ${id}`)
  return out
}

const MODE_DONE = Symbol('mode-done') // --mode-only 跑完那段就收尾
let web = null
let webLog = ''
let chrome = null

try {
  await new Promise((r) => llm.listen(0, '127.0.0.1', r))
  env.DEEPSEEK_BASE_URL = `http://127.0.0.1:${llm.address().port}`
  writeDesign()

  // ① 打包、装进全新的 DSH
  // A preinstalled isolated CLI speeds up repeated local checks; CI still exercises a clean install.
  const reusedCli = process.env.DSH_E2E_CLI_DIR
  if (reusedCli) fs.symlinkSync(path.resolve(reusedCli), path.join(tmp, 'cli'), 'dir')
  else fs.mkdirSync(path.join(tmp, 'cli'), { recursive: true })
  const dry = run('npm', ['pack', '--dry-run', '--json'], { cwd: ROOT })
  const packedFiles = dry.code === 0 ? JSON.parse(dry.stdout)[0].files.map(f => f.path) : []
  const artFiles = fs.readdirSync(path.join(ROOT, 'assets/art')).filter(f => f.endsWith('.webp'))
  check('npm 包含全部 32 张 WebP，排除美术总览图', artFiles.length === 32 && artFiles.every(f => packedFiles.includes('assets/art/' + f)) && !packedFiles.some(f => f.endsWith('/_overview.png')))
  const artifact = process.env.DSH_E2E_PACKAGE_DIR
  if (artifact) {
    const files = fs.readdirSync(artifact).filter(file => file.endsWith('.tgz'))
    if (files.length !== 1) throw new Error('期望唯一的 CI 插件包')
    fs.copyFileSync(path.join(artifact, files[0]), path.join(tmp, files[0]))
    console.log('使用 CI 制品：' + files[0])
  }
  const pack = artifact ? { code: 0, out: '' } : run('npm', ['pack', '--pack-destination', tmp], { cwd: ROOT })
  const tgz = fs.readdirSync(tmp).find((f) => f.endsWith('.tgz'))
  if (!check('打包', pack.code === 0 && tgz, pack.out.slice(-800))) throw new Error('打包失败')
  if (!reusedCli && !DESKTOP_EXE) {
    fs.writeFileSync(path.join(tmp, 'cli', 'package.json'), '{"private":true}')
    const inst = run('npm', ['i', `@deepseek-ai/dsh@${DSH_SPEC}`, 'pnpm@11', `--registry=${REGISTRY}`, '--no-audit', '--no-fund', '--loglevel=error'], { cwd: path.join(tmp, 'cli') })
    if (!check(`装 DSH ${DSH_SPEC}`, inst.code === 0, inst.out.slice(-800))) throw new Error('DSH 没装上')
  }
  const cliDir = path.join(tmp, 'cli', 'node_modules', '@deepseek-ai', 'dsh')
  const dshVersion = DESKTOP_EXE ? process.env.DSH_ISSUE50_DESKTOP_VERSION : JSON.parse(fs.readFileSync(path.join(cliDir, 'package.json'), 'utf8')).version
  if ((reusedCli || /^\d+\./.test(DSH_SPEC)) && dshVersion !== DSH_SPEC) throw new Error(`DSH 版本不匹配：期望 ${DSH_SPEC}，实际 ${dshVersion}`)
  console.log(`  （DSH ${dshVersion}）`)
  if (!DESKTOP_EXE) {
  let pd
  try { pd = presetDiff(path.join(tmp, 'cli')) } catch (e) { pd = [`比不了：${e.message}`] }
  check('设计模式和这版 DSH 的标准模式一致（故意不同的几处除外）', !pd.length, pd.join('；'))
  const add = run(process.execPath, [path.join(cliDir, 'lib', 'bin.js'), 'plugin', '--profile', 'web', 'add', path.join(tmp, tgz)], { cwd: tmp })
  if (!check('DSH 装上插件', add.code === 0, add.out.slice(-800))) throw new Error('插件没装上')
  console.log(`  （预览版说明：${seedWelcome(cliDir)}）`)
  } else {
    const pg = JSON.parse(fs.readFileSync(path.join(env.DSH_HOME,'profiles','desktop','node_modules','dsh-design-studio','package.json'),'utf8'))
    check('Desktop isolated profile contains Studio', pg.version === (process.env.DSH_ISSUE50_STUDIO_VERSION || JSON.parse(fs.readFileSync(path.join(ROOT,'package.json'),'utf8')).version), pg.version)
  }
  // Keep the host's first-use workspace (including approved executable fixtures) inside this isolated test.
  const documents = path.join(MIGRATION ? MIGRATION_ROOT : tmp, 'documents')
  fs.mkdirSync(documents, { recursive: true })
  const profilePatch = path.join(env.DSH_HOME, 'profiles', DESKTOP_EXE ? 'desktop' : 'web', 'cordis.patch.yml')
  const previous = fs.readFileSync(profilePatch, 'utf8').replace(/^\[\]\s*$/m, '')
  if (!MIGRATION || MIGRATION === 'save-old') fs.writeFileSync(profilePatch, previous + '\n- id: workspace-controller\n  config:\n    documentsDirectory: ' + JSON.stringify(documents) + '\n')
  // 2.8.7 起普通新会话默认关着设计台；完整流程走的是普通会话，先打开插件页「新会话默认启用设计台」那行（默认关的样子由 --compat-smoke 看）
  if (!COMPAT_SMOKE) fs.appendFileSync(profilePatch, '- id: dsh-design-studio-default-on\n  disabled: false\n')
  // 用户自己的 API：另一家，走同一台假模型的 /mine，看请求到底发去了哪
  if (ONLY_MODEL) {
    env.MINE_API_KEY = 'sk-mine-fake'
    fs.appendFileSync(profilePatch, `- id: llm-pi-ai\n  config:\n    providers:\n      mine:\n        displayName: My API\n        apiKeyEnv: MINE_API_KEY\n        api: anthropic-messages\n        baseURL: ${env.DEEPSEEK_BASE_URL}/mine\n        models:\n          - id: mine-big\n            name: Mine Big\n            contextWindow: 200000\n`)
  }
  if (ANNOT) {
    const patch = path.join(env.DSH_HOME, 'profiles', 'web', 'cordis.patch.yml')
    const old = (fs.existsSync(patch) ? fs.readFileSync(patch, 'utf8') : '').replace(/^\[\]\s*$/m, '')
    fs.writeFileSync(patch, old + (old && !old.endsWith('\n') ? '\n' : '') + '- id: dsh-design-studio-annotations\n  disabled: false\n')
  }
  const work = MIGRATION ? path.dirname(ISSUE50_DIR) : path.join(tmp, 'work')
  fs.mkdirSync(work,{recursive:true})
  let targetId, url
  if (DESKTOP_EXE) {
    chrome=await launchDesktop(DESKTOP_EXE,work)
    for(let n=0;n<120&&!targetId;n++){
      const {targetInfos}=await chrome.cdp('Target.getTargets')
      targetId=targetInfos.find(t=>t.type==='page'&&t.url.startsWith('dsh-app://app/'))?.targetId
      if(!targetId) await sleep(500)
    }
    if (!check('Packaged Electron dsh-app://app renderer',!!targetId)) throw new Error('Desktop document missing')
  } else {
  url = await new Promise((resolve) => {
    web = spawn(process.execPath, [path.join(cliDir, 'lib', 'bin.js'), 'web', '--no-open', '--port', '0', '--host', '127.0.0.1', '--trusted-host', 'remote.test'], { env, cwd: work, stdio: ['ignore', 'pipe', 'pipe'] })
    const on = (d) => { webLog = (webLog + d).slice(-50000); const m = /dsh web: (http:\/\/\S+)/.exec(webLog); if (m) resolve(m[1]) }
    web.stdout.on('data', on)
    web.stderr.on('data', on)
    web.on('exit', () => resolve(null))
    setTimeout(() => resolve(null), 180_000)
  })
  if (!check('DSH 网页版起来了', url, webLog.slice(-1500))) throw new Error('网页版没起来')

  const bin = chromeBin()
  if (!check('找到 Chrome', bin)) throw new Error('没有 Chrome')
  chrome = launchChrome(bin)
  ;({ targetId } = await chrome.cdp('Target.createTarget', { url }))
  }
  const { sessionId } = await chrome.cdp('Target.attachToTarget', { targetId, flatten: true })
  await chrome.cdp('Runtime.enable', {}, sessionId)
  // Other suites exercise the workbench with onboarding already completed.
  const allCoaches = Object.fromEntries(['pick','style','mark','demo','look','ver','data','multi'].map(key => [key, true]))
  const setOnboarding = (welcome, tools) => page(`localStorage.setItem('ddp-onboard-v1', ${JSON.stringify(JSON.stringify({version:1, welcome, tools}))}); window.dispatchEvent(new Event('ddp-onboard-v1'))`)
  const animationProbe = `((el, name) => {
    const animation = el?.getAnimations().find(a => a.animationName === name)
    if (!animation) return false
    animation.pause()
    animation.currentTime = animation.effect.getTiming().duration * .5
    return true
  })`
  // 画布 / 单页：左上屏名 ▾ 菜单里——「画布 · 全部 n 屏」或者某一屏（单页取第一屏）
  const VIEW = (pick) => `(async () => { const b = document.querySelector('.dd-cvbar .ddp-addr'); if (!b) return false; b.click(); await new Promise((r) => setTimeout(r, 150)); const it = ${pick}; if (it) it.click(); return !!it })()`
  const SINGLE = VIEW(`(() => { const k = (document.querySelector('.ddp-cell.sel .ddp-lab') || { dataset: {} }).dataset.key; const ls = [...document.querySelectorAll('.ddp-menu .ls button')]; return ls.find((x) => x.title === k) || ls.find((x) => x.classList.contains('sel')) || ls[0] })()`)
  const CANVAS = `(() => { const b = document.querySelector('.dd-cvbar .dd-cv'); if (!b || b.disabled) return false; b.click(); return true })()`
  // ── 1.0 的入口 ──
  // 标题栏「分享 / 导出 / 转成代码」开一张面板（data-sheet 写着是哪张），面板顶上切页签；已经开着就不再点（再点会收起）
  const W8 = 'const w = (n) => new Promise((r) => setTimeout(r, n));'
  const SHEET_IS = (name) => `!!document.querySelector('.dd-sheet[data-sheet="${name}"]')`
  const openSheet = (tip, name, tabRe) => `(async () => { ${W8}
    if (!${SHEET_IS(name)}) {
      const b = [...document.querySelectorAll('.dd-cvbar .ddp-btn')].find((x) => x.getClientRects().length && x.dataset.tip === '${tip}')
      if (b) { if (b.disabled) return false; b.click() }
      else {
        // 窄栏时分享 / 导出收进右浮岛「⋯」菜单
        const moreBtn = document.querySelector('.dd-actions-menu>button[aria-haspopup=menu]')
        if (!moreBtn) return false
        moreBtn.click()
        for (let i = 0; i < 20 && !document.querySelector('.dd-actions-menu [role=menuitem]'); i++) await w(100)
        const item = [...document.querySelectorAll('.dd-actions-menu [role=menuitem]')].find((x) => x.textContent.includes('${tip}'))
        if (!item || item.disabled) { document.querySelector('.dd-actions-menu>button[aria-haspopup=menu]')?.click(); return false }
        item.click()
      }
    }
    for (let i = 0; i < 40 && !${SHEET_IS(name)}; i++) await w(100)
    if (!${SHEET_IS(name)}) return false
    ${tabRe ? `const tb = [...document.querySelectorAll('.dd-sheet .dd-tabs [role=tab]')].find((x) => ${tabRe}.test(x.textContent)); if (!tb) return false; if (tb.getAttribute('aria-selected') !== 'true') { tb.click(); await w(350) }` : ''}
    return true })()`
  const confirmInsidePane = `(() => {
    const d = document.querySelector('.dd-confirm[open]')
    if (!d) return false
    const r = d.getBoundingClientRect(), p = d.closest('.ddp').getBoundingClientRect()
    return r.left >= p.left && r.right <= p.right && r.top >= p.top && r.bottom <= p.bottom
  })()`
  const closeSheet = `(async () => { const b = document.querySelector('.dd-sheet .dd-sh .dd-x'); if (b) b.click(); for (let i = 0; i < 30 && document.querySelector('.dd-sheet'); i++) await new Promise((r) => setTimeout(r, 100)); return !document.querySelector('.dd-sheet') })()`
  // 导出面板里点导出：kind = pdf / pptx / img（optRe 挑图片样式）；整套 HTML 演示在「分享 → HTML 演示」
  const exportJs = (kind, optRe) => kind === 'html'
    ? `(async () => { if (!(await ${openSheet('导出', 'export', '/HTML/')})) return false; const b = document.querySelector('.dd-sheet .dd-demo .dd-sf .dd-bt.pri'); if (!b) return false; b.click(); return true })()`
    : `(async () => { ${W8} if (!(await ${openSheet('导出', 'export', kind === 'img' ? '/图片|Image/' : kind === 'pptx' ? '/PPT/' : '/PDF/')})) return false
      ${optRe ? `const o = [...document.querySelectorAll('.dd-sheet .dd-opt')].find((x) => ${optRe}.test(x.textContent)); if (!o) return false; o.click(); await w(150)` : ''}
      const b = document.querySelector('.dd-sheet .dd-sf .dd-bt.pri'); if (!b || b.disabled) return false; b.click(); return true })()`
  // 命令面板：点灵动条左边那格，打字，回车执行第一条
  const palJs = (text) => `(async () => { ${W8} const c = document.querySelector('.ddp-dock .dd-cmd'); if (!c) return false; c.click()
    for (let i = 0; i < 20 && !document.querySelector('.dd-pal input'); i++) await w(60)
    const inp = document.querySelector('.dd-pal input'); if (!inp) return false
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(inp, ${JSON.stringify(text)}); inp.dispatchEvent(new Event('input', { bubbles: true })); await w(120)
    const first = (document.querySelector('.dd-pal .dd-pr.hi > span') || {}).textContent || ''
    inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true })); await w(150)
    return first })()`
  // 命令面板里打字后列出来的几行（不执行，Esc 收起）
  const palRows = (text) => `(async () => { ${W8} const c = [...document.querySelectorAll('.ddp-dock .dd-cmd')].find((x) => x.getClientRects().length); if (!c) return null; c.click()
    for (let i = 0; i < 20 && !document.querySelector('.dd-pal input'); i++) await w(60)
    const inp = document.querySelector('.dd-pal input'); if (!inp) return null
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(inp, ${JSON.stringify(text)}); inp.dispatchEvent(new Event('input', { bubbles: true })); await w(120)
    const rows = [...document.querySelectorAll('.dd-pal .dd-pr > span')].map((x) => x.textContent)
    inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true })); await w(300)
    return rows })()`
  // 文字、元素样式并进了底栏的「选择」：没有单独的按钮了，从命令面板执行同名那条（同一个开关，再执行一次就关）
  const palTool = (label) => `(async () => { ${W8} const c = [...document.querySelectorAll('.ddp-dock .dd-cmd')].find((x) => x.getClientRects().length); if (!c) return false; c.click()
    for (let i = 0; i < 20 && !document.querySelector('.dd-pal input'); i++) await w(60)
    const inp = document.querySelector('.dd-pal input'); if (!inp) return false
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(inp, ${JSON.stringify(label)}); inp.dispatchEvent(new Event('input', { bubbles: true })); await w(120)
    const row = [...document.querySelectorAll('.dd-pal .dd-pr')].find((r) => r.querySelector(':scope>span')?.textContent === ${JSON.stringify(label)})
    if (!row) { inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true })); return false }
    row.click(); await w(150); return true })()`
  const page = async (expression) => {
    const r = await chrome.cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId)
    if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception?.description || r.exceptionDetails.text) + ' ⏎求值: ' + expression.replace(/\s+/g, ' ').slice(0, 160))
    return r.result.value
  }
  const until = async (expression, ms = 60000) => {
    const end = Date.now() + ms
    let v = null
    while (Date.now() < end) {
      try { v = await page(expression) } catch { v = null }
      if (v) return v
      await sleep(500)
    }
    return v
  }
  const shot = async (name, pane) => {
    const clip = pane && { x: pane.x, y: pane.y, width: pane.w, height: pane.h, scale: 1 }
    const { data } = await chrome.cdp('Page.captureScreenshot', { format: 'png', clip }, sessionId)
    fs.writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(data, 'base64'))
  }
  const pauseMotion = async (name, action, ids, inspect) => {
    const paused = await page(`(async () => {
      const ids = ${JSON.stringify(ids)}, end = performance.now()+8000
      ${action}
      while (performance.now() < end) {
        const all = document.getAnimations()
        const found = ids.map(id => all.find(a => (a.animationName || a.id) === id && a.playState !== 'finished' && a.effect.target.closest('.ddp')))
        if (found.every(Boolean)) {
          if (${Boolean(inspect)}) found.push(...all.filter(a=>a.effect.target.matches('.dd-mode') && a.animationName==='dd-fade-out' && !found.includes(a)))
          for (const a of found) { a.pause(); a.currentTime = a.effect.getTiming().duration * .45 }
          window.ddStepAnimations = found
          return found.slice(0,ids.length).map(a => ({ name:a.animationName||a.id, opacity:+getComputedStyle(a.effect.target).opacity }))
        }
        await new Promise(requestAnimationFrame)
      }
      return []
    })()`)
    check(name + ' 实际动画同时处于中间帧', paused.length === ids.length && paused.every(a => a.opacity > 0 && a.opacity < 1), JSON.stringify(paused))
    if (paused.length) {
      try {
        if (inspect) await inspect()
        await shot('step5-' + name, await page(pane))
      }
      finally { await page('window.ddStepAnimations.forEach(a=>a.play());delete window.ddStepAnimations') }
    }
  }
  const pane = `(() => { const d = [...document.querySelectorAll('.ddp')].find((x) => x.getClientRects().length && x.getBoundingClientRect().width > 100); const r = d.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height } })()`
  const reviewShot = async name => shot('review-' + name, await page(pane))
  const hoverCard = async (selector, name) => {
    const card = 'document.querySelector(' + JSON.stringify(selector) + ')'
    if (!check(name+'可以悬停',await until('!!'+card,4000))) return
    const point = await page('(()=>{const e='+card+';e.scrollIntoView({block:"center",behavior:"instant"});const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+30}})()')
    await chrome.cdp('Input.dispatchMouseEvent', { type:'mouseMoved', ...point }, sessionId)
    await sleep(450)
    const geometry = await page('(()=>{const e='+card+',shadow=getComputedStyle(e,"::after"),surface=e.matches(".ddp-work")?getComputedStyle(e):getComputedStyle(e,"::before");const stack=e.querySelector(".ddp-paperstack");return {hover:e.matches(":hover"),up:new DOMMatrix(getComputedStyle(e).transform).m42,opacity:shadow.opacity,shadow:shadow.boxShadow,height:shadow.height,surfaceHeight:surface.height,radius:shadow.borderRadius,surfaceRadius:surface.borderRadius,paper:!!stack,lift:parseFloat(getComputedStyle(e).getPropertyValue("--dd-lift-hover"))||2,backs:stack?[...stack.querySelectorAll(".back")].map(x=>{const m=new DOMMatrix(getComputedStyle(x).transform);return {x:m.m41,rotate:Math.atan2(m.m12,m.m11)*180/Math.PI,cls:x.className}}):[]}})()')
    const surface = geometry.hover && geometry.opacity==='1' && geometry.shadow!=='none' && !geometry.shadow.includes('inset') && Math.abs(parseFloat(geometry.height)-parseFloat(geometry.surfaceHeight))<1 && geometry.radius===geometry.surfaceRadius
    if (geometry.paper) {
      const spread = geometry.backs.length >= 2 && geometry.backs.every(b => Math.abs(b.x) > 4 && Math.abs(b.rotate) > 4) && new Set(geometry.backs.map(b => Math.sign(b.x))).size > 1
      check(name+'纸层卡整卡不浮起，柔影贴合台面且后层向两侧展开', surface && Math.abs(geometry.up) < .5 && spread, JSON.stringify(geometry))
    } else {
      check(name+'整卡上浮 2px，柔影与圆角台面重合', surface && Math.abs(geometry.up + geometry.lift) < .5, JSON.stringify(geometry))
    }
    await reviewShot(name)
    await chrome.cdp('Input.dispatchMouseEvent', { type:'mouseMoved', x:1, y:1 }, sessionId)
  }
  const composer = '[contenteditable="true"], textarea'
  // 输入框里看得到的字（标签只显示短名字）
  const composerVisible = `(() => { const el = document.querySelector('${composer}'); return el ? (el.value ?? el.innerText) : '' })()`
  // 输入框里的整段：标签换回它存的那段（和发给模型的一样）
  const composerText = `(() => { const el = document.querySelector('${composer}'); if (!el) return ''; if (el.value != null) return el.value
    const ed = el.__lexicalEditor; const map = ed && ed.getEditorState()._nodeMap
    const walk = (n) => { if (n.nodeType === 3) return n.textContent
      if (n.dataset && n.dataset.composerChip != null) { const k = Object.keys(n).find((x) => x.startsWith('__lexicalKey_')); const nd = map && k ? map.get(n[k]) : null; return nd && typeof nd.__ref === 'string' ? '\\n' + nd.__ref + '\\n' : n.innerText }
      let s = ''; for (const c of n.childNodes) s += walk(c); if (n.tagName === 'P') s += '\\n'; return s }
    return walk(el) })()`
  // DSH 0.2.1 起我们的整段在输入框里是标签：最后一个这种标签上的字（不算图标）
  const chipDsh = !/^0\.([01]\.|2\.0)/.test(dshVersion)
  const chipLabel = (i) => page(`(() => { const c = [...document.querySelectorAll('[data-composer-chip="dsh-design-studio${i ? '-' + i : ''}"]')].pop(); if (!c) return ''; const ic = c.querySelector('[aria-hidden]'); return (ic ? c.innerText.replace(ic.textContent, '') : c.innerText).trim() })()`)
  // 新版：输入框里是这个标签、看不到整段；旧版：看得到整段
  const asChip = async (i, label, head) => {
    if (!chipDsh) return { ok: head.test(await page(composerText)), why: 'old dsh' }
    const got = await chipLabel(i)
    const vis = await page(composerVisible)
    return { ok: got === label && !head.test(vis), why: JSON.stringify({ got, vis: vis.slice(-120) }) }
  }
  if (!check('界面加载出输入框', await until(`!!document.querySelector('${composer}')`, 120000))) throw new Error('没有输入框')

  await setOnboarding(true, allCoaches)
  const CONTINUE = `[...document.querySelectorAll('button, [role="button"]')].find((x) => /^\\s*(继续|continue)\\s*$/i.test(x.textContent || ''))`
  const dismiss = async (ms) => {
    if (!(await until(`!!${CONTINUE}`, ms))) return
    for (let i = 0; i < 5 && await page(`!!${CONTINUE}`).catch(() => false); i++) {
      await page(`${CONTINUE}.click()`).catch(() => {})
      await sleep(800 + i * 700)
    }
  }
  await dismiss(8000)
  const enter = async () => {
    for (const type of ['keyDown', 'keyUp']) await chrome.cdp('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, ...(type === 'keyDown' ? { text: '\r' } : {}) }, sessionId)
  }
  const say = async (text) => {
    await dismiss(1000)
    await page(`(() => { const el = document.querySelector('${composer}'); el.focus(); return true })()`)
    await chrome.cdp('Input.insertText', { text }, sessionId)
    await sleep(300)
    await enter()
  }

  async function checkIssue58() {
    const dir = path.join(work,'issue58')
    fs.mkdirSync(dir,{recursive:true})
    for (const [key,title,meta] of [['a','Workspace','desktop windows'],['b','Settings','desktop 640x440']]) {
      const doc = '<!doctype html><html><head><meta charset="utf-8"><meta name="dsh-design" content="'+meta+'"><title>'+title+'</title><style>body{margin:0;padding:36px;background:#172437;color:#eaf3f8;font:20px system-ui}h1{font-size:36px}p{padding:20px;background:#2b4056;border-left:4px solid #83c9c3}</style></head><body><h1>'+title+'</h1><p id="dims"></p><script>function show(){dims.textContent=innerWidth+" × "+innerHeight}onresize=show;show()</script></body></html>'
      fs.writeFileSync(path.join(dir,key+'.html'),doc)
    }
    await say('ISSUE58-OPEN')
    const frames = `Array.from(document.querySelectorAll('.ddp iframe.ddp-frame.cur')).map(f=>[new URL(f.src).pathname.split('/').pop(),f.clientWidth,f.clientHeight])`
    const both = frames + '.filter(x=>(x[0]==="a.html"&&x[1]===1280&&x[2]===800)||(x[0]==="b.html"&&x[1]===640&&x[2]===440)).length===2'
    for (const stage of ['opened','reloaded']) {
      if (stage==='reloaded') await chrome.cdp('Page.reload',{},sessionId)
      const ok = await until(both,30000)
      const got = await page(frames)
      await shot('issue58-canvas-'+stage)
      if (!check('Issue 58 actual sidebar iframe CSS dimensions: '+stage,!!ok,JSON.stringify({frames:got,body:await page('document.body.innerText.slice(-400)'),model:llmLog.slice(-1)}))) throw new Error('Incorrect actual canvas sizes: '+JSON.stringify(got))
      for(const [key,w,h] of [['a',1280,800],['b',640,440]]) {
        const selector = '.ddp iframe.ddp-frame.cur[src$="/'+key+'.html"]'
        const actual = await inPage('document.querySelector('+JSON.stringify(selector)+')','[innerWidth,innerHeight]')
        if (!check('Issue 58 actual content '+key+' '+stage,actual?.join('x')===w+'x'+h,JSON.stringify(actual))) throw new Error('Incorrect content dimensions')
      }
    }
    // Click the same screen-selection menu as the user, not a backend-only focus API.
    for(const [key,w,h] of [['a',1280,800],['b',640,440],['a',1280,800]]) {
      const pick = VIEW("[...document.querySelectorAll('.ddp-menu .ls button')].find(b=>b.title==="+JSON.stringify(key+'.html')+")")
      if (!await page(pick)) throw new Error('Missing screen menu option '+key)
      const selected = await until(frames + '.some(x=>x[0]==='+JSON.stringify(key+'.html')+'&&x[1]==='+w+'&&x[2]==='+h+')')
      if (!check('Issue 58 screen menu selects '+key+' '+w+'×'+h,!!selected,JSON.stringify(await page(frames)))) throw new Error('Screen switch changed viewport')
    }
  }
  if (ISSUE58) { await checkIssue58(); throw MODE_DONE }
  if (ISSUE50) await chrome.cdp('Network.enable', {}, sessionId)
  if (COMPAT_SMOKE) {
    if (!MIGRATION) {
    const toggle = 'button.ddp-ctog'
    const ready = await until(`document.querySelector('${toggle}')?.getAttribute('aria-pressed') === 'false'`, 15000)
    check('fresh normal chat Studio UI starts off', ready, await page("document.querySelector('button.ddp-ctog')?.outerHTML||''"))
    const observed = async (marker) => {
      const from = llmLog.length
      await say(marker)
      for (let i = 0; i < 80; i++) {
        const hit = llmLog.slice(from).find(x => x.markers.includes(marker) && x.agent)
        if (hit) return hit
        await sleep(250)
      }
      return null
    }
    const designTools = ['preview_page','read_design_changes','check_design','look_design','extract_design_system','handoff_design','compare_design','find_photos','find_icons','use_icons','find_components','use_fonts','pick_style','save_frame']
    const off = await observed('PROBE-OFF-ONLY')
    check('first actual normal model request excludes all 14 Studio tools', off && off.tools.every(t => !designTools.includes(t)) && off.toolBindings.length === 0 && !off.studioHint, JSON.stringify(off))
    await sleep(2300)
    const clickOn = await page(`(() => { const b=document.querySelector('${toggle}'); if(!b || b.disabled) return false; b.click();return true })()`)
    const enabled = await until(`document.querySelector('${toggle}')?.getAttribute('aria-pressed') === 'true'`, 15000)
    const committed = clickOn && enabled && await until(`(() => {const b=document.querySelector('${toggle}');return b?.getAttribute('aria-pressed')==='true' && !b.disabled})()`, 15000)
    const on = committed ? await observed('PROBE-ON-ONLY') : null
    check('actual request after manual enable includes all 14 Studio tools', on && (designTools.every(t => on.tools.includes(t)) || (on.tools.includes('run_code') && on.toolBindings.length === 3)), JSON.stringify(on ?? llmLog.slice(-5).map(x=>({...x,last:x.last.slice(0,240)}))))
    await sleep(2300)
    await page(`document.querySelector('${toggle}')?.click(); true`)
    const again = await until(`document.querySelector('${toggle}')?.getAttribute('aria-pressed') === 'false'`, 15000) ? await observed('PROBE-OFF-AGAIN') : null
    check('actual request after disable omits Studio again', again && again.tools.every(t=>!designTools.includes(t)) && again.toolBindings.length===0 && !again.studioHint, JSON.stringify(again))
    const file = path.join(env.DSH_DESIGN_LIBRARY_DIR, 'works.json')
    fs.mkdirSync(env.DSH_DESIGN_LIBRARY_DIR, { recursive: true })
    const raw = JSON.stringify({format:1,works:[{dir:DESIGN,title:'smoke',scope:'directory',workId:'smoke',designId:'d-smoke',pinned:true}]})
    fs.writeFileSync(file, raw)
    const req = body => page(`fetch('/dsh-design-studio/api/works'${body ? `, ${JSON.stringify({method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})}` : ''}).then(async r => [r.status,await r.json()])`)
    const good = await req()
    check('installed Works route returns fixture with pin', good[0]===200 && good[1].works?.some(w=>w.workId==='smoke'&&w.pinned), JSON.stringify(good).slice(0,300))
    const corrupt = '{"works": ['
    fs.writeFileSync(file, corrupt)
    const denied = await req()
    const deniedEdit = await req({op:'unpin',workId:'smoke'})
    check('installed Works GET and edit reject unreadable state without overwriting', denied[0]===503 && deniedEdit[0]===503 && fs.readFileSync(file,'utf8')===corrupt, JSON.stringify([denied,deniedEdit]))
    fs.writeFileSync(file, raw)
    const edited = await req({op:'unpin',workId:'smoke'})
    check('normal Works edit succeeds after restoring valid state', edited[0]===200 && !JSON.parse(fs.readFileSync(file,'utf8')).works[0].pinned, JSON.stringify(edited))
    const label = (re) => `[...document.querySelectorAll('button, [role="button"], [role="menuitem"], [role="menuitemradio"], [role="option"]')].filter(x=>x.getClientRects().length && ${re}.test((x.textContent||'').trim()))`
    await sleep(1000)
    const made = await until(`(() => { const b=${label('/^(新会话|New (session|chat))/i')}[0]; if(!b) return false; b.click(); return true })()`, 8000)
    const mode = made && await until(`(() => { const b=${label('/^(标准模式|Standard)/i')}[0]; if(!b) return false; b.click(); return true })()`, 8000)
    const picked = mode && await until(`(() => { const b=${label('/^(设计模式|Design)/i')}.pop(); if(!b) return false; b.click(); return true })()`, 8000)
    const dready = picked && await until(`document.querySelector('${toggle}')?.getAttribute('aria-pressed') === 'true'`, 8000)
    const dm = dready ? await observed('PROBE-DESIGN-MODE') : null
    check('fresh Design mode retains Studio plus native tools in the model request', dm && designTools.every(t => dm.tools.includes(t)) && dm.tools.includes('edit') && (/^0\.[34]\./.test(dshVersion) ? dm.tools.includes('cordis_inspect') && dm.tools.includes('apply_patch') : !dm.tools.includes('apply_patch')), JSON.stringify({made,mode,picked,dready,dm}))
    }
    if (!ISSUE50) { await sleep(2000); await checkIssue58() }
    if (ISSUE50) {
      const dir = ISSUE50_DIR
      const key = ISSUE50_KEY
      const marker = 'studio-issue50-fixture-rendered-603a'
      const baseline = !MIGRATION || MIGRATION === 'save-old'
      if (baseline) {
      fs.mkdirSync(dir, { recursive: true })
      fs.writeFileSync(path.join(dir, key), HEAD('Issue 50') + '<meta name="dsh-design" content="web"></head><body><h1>'+marker+'</h1></body></html>')
      fs.writeFileSync(path.join(dir, 'library.html'), HEAD('Library') + '<meta name="dsh-design" content="web"></head><body><h1>library-fixture</h1></body></html>')
      if (MIGRATION) {
        fs.writeFileSync(path.join(dir,'设置 视图.html'),HEAD('Settings')+'<meta name="dsh-design" content="web"></head><body><h1>settings-fixture</h1></body></html>')
        fs.writeFileSync(path.join(dir,'design.json'),JSON.stringify({title:'issue50-site-cms'}))
        const toggle = 'button.ddp-ctog'
        const toggled = await until(`(()=>{const b=document.querySelector('${toggle}'); if(!b||b.disabled)return false; if(b.getAttribute('aria-pressed')!=='true')b.click(); return true})()`,12000)
        const enabled = toggled && await until(`(()=>{const b=document.querySelector('${toggle}');return !!b&&!b.disabled&&b.getAttribute('aria-pressed')==='true'})()`,12000)
        if (!check('Migration: manually enable Studio tooling in the signed old Desktop',!!enabled)) throw new Error('old Studio not enabled')
      }
      await say('ISSUE50-OPEN')
      const toolbar = await until("!!document.querySelector('.dd-proj .dd-pj') && document.querySelector('.dd-proj .dd-pj').textContent.includes('issue50-site-cms')", 25000)
      await shot('issue50-open')
      if (!check('Issue 50: preview_page opens the site-cms design pane', !!toolbar, JSON.stringify({model:llmLog.slice(-3), ui:await page("document.body.innerText.slice(-700)")}))) throw new Error('design pane did not open')
      }
      const q = '.ddp-scr iframe.ddp-frame.cur'
      const render = async (stage, expected = marker, frameSelector = q) => {
        const end = Date.now() + 15000
        let heading, targets = []
        while (Date.now() < end) {
          const visible = await page(`((f)=>!!(f?.getBoundingClientRect().width && f.getBoundingClientRect().height && !f.closest('.ddp-scr').querySelector('.ddp-skel:not(.gone)')))(document.querySelector(${JSON.stringify(frameSelector)}))`)
          if (visible) {
            const content = "document.querySelector('h1')?.innerText"
            heading = await inPage('document.querySelector('+JSON.stringify(frameSelector)+')', content).catch(()=>null)
            if (DESKTOP_EXE && heading !== expected) {
              // The Electron custom origin can place HTTP previews in separate renderer processes.
              const {targetInfos} = await chrome.cdp('Target.getTargets')
              targets = targetInfos.filter(t=>t.url.includes(encodeURI(key))).map(t=>[t.type,new URL(t.url).pathname])
              for (const t of targetInfos.filter(t=>t.type==='iframe'&&t.url.includes(encodeURI(key)))) {
                const child = await chrome.cdp('Target.attachToTarget',{targetId:t.targetId,flatten:true}).catch(()=>null)
                if (!child) continue
                try {
                  const r = await chrome.cdp('Runtime.evaluate',{expression:content,returnByValue:true},child.sessionId).catch(()=>null)
                  heading = r?.result?.value
                  if (heading===expected) break
                } finally { await chrome.cdp('Target.detachFromTarget',{sessionId:child.sessionId}).catch(()=>null) }
              }
            }
            if (heading === expected) break
          }
          await sleep(250)
        }
        const dom = await page("JSON.stringify({frames:[...document.querySelectorAll('.ddp-frame')].map(f=>({src:f.getAttribute('src'),active:f.classList.contains('cur')})),busy:document.querySelectorAll('.ddp-skel:not(.gone)').length})")
        const responses = chrome.events.filter(m=>m.method==='Network.responseReceived'&&m.params.response.url.includes(encodeURI(key))).map(m=>[m.params.response.status,m.params.response.url]).slice(-8)
        const ok = check('Issue 50: '+stage+' renders fixture and clears skeleton', heading===expected, JSON.stringify({heading,dom,responses,targets}))
        await shot('issue50-'+stage)
        return ok
      }
      const firstScreen = VIEW(`[...document.querySelectorAll('.ddp-menu .ls button')].find(b=>b.title===${JSON.stringify(key)})`)
      const checkSingle = async (stage, expected) => {
        let clicked = await page(firstScreen)
        if (!clicked) {
          const select = `.ddp-canvas .ddp-shield[data-key="${key}"]`
          const point = await page(`(()=>{ const el=document.querySelector(${JSON.stringify(select)}); if(!el)return null; el.scrollIntoView({block:'nearest'}); const r=el.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2} })()`)
          if (point) {
            for (const type of ['mousePressed','mouseReleased']) await chrome.cdp('Input.dispatchMouseEvent',{type,...point,button:'left',clickCount:1},sessionId)
            await page("document.querySelector('.ddp-canvas')?.focus()")
            for (const type of ['keyDown','keyUp']) await chrome.cdp('Input.dispatchKeyEvent',{type,key:'Enter',code:'Enter',windowsVirtualKeyCode:13},sessionId)
            clicked = true
          }
        }
        const single = '.ddp-body[data-view=single]:not([inert]) .ddp-scr iframe.ddp-frame.cur'
        const shown = clicked && await until(`!!document.querySelector(${JSON.stringify(single)})`,12000)
        if (!check('Issue 50: '+stage+' switches to the single-page view',!!shown, await page("JSON.stringify({mode:document.querySelector('.ddp-stage')?.dataset.mode,narrow:document.querySelector('.ddp-stage')?.className,frames:[...document.querySelectorAll('.ddp-frame.cur')].map(f=>new URL(f.src).pathname)})"))) return false
        return render(stage+'-single',expected,single)
      }
      if (MIGRATION) {
        const workApi = "fetch('/dsh-design-studio/api/works').then(async r=>[r.status,(await r.json()).works?.find(w=>w.name==='issue50-site-cms'&&w.exists)])"
        const proof = path.join(MIGRATION_ROOT,'original-work.json')
        if (baseline) {
          if (!await render('old-new') || !await checkSingle('old-new',marker)) throw new Error('old host did not render synthetic site')
          const saved = await until("(" + workApi + ").then(([code,w])=>code===200&&w?.workId&&w.screens===3&&w)",15000)
          if (!check('Migration: old signed Desktop wrote the real three-screen Work into its existing library',!!saved)) throw new Error('old work not saved')
          fs.writeFileSync(proof,JSON.stringify({workId:saved.workId,target:saved.target}))
        } else {
          const identity = JSON.parse(fs.readFileSync(proof,'utf8'))
          const [status,prior] = await page(workApi)
          if (!check('Migration: original Work ID, location and all three screens survive Desktop upgrade',status===200&&prior?.workId===identity.workId&&prior.target===identity.target&&prior.screens===3,JSON.stringify({status,screens:prior?.screens}))) throw new Error('old work identity changed')
          const toggle = 'button.ddp-ctog'
          const toggled=await until(`(()=>{const b=document.querySelector('${toggle}');if(!b||b.disabled)return false;if(b.getAttribute('aria-pressed')!=='true')b.click();return true})()`,12000)
          const enabled=toggled&&await until(`(()=>{const b=document.querySelector('${toggle}');return !!b&&!b.disabled&&b.getAttribute('aria-pressed')==='true'})()`,12000)
          if (!check('Migration: existing Work can be opened with Studio after relaunch',!!enabled)) throw new Error('Studio tooling unavailable after upgrade')
          await say('ISSUE50-OPEN '+MIGRATION)
          const opened=await until("!!document.querySelector('.dd-proj .dd-pj') && document.querySelector('.dd-proj .dd-pj').textContent.includes('issue50-site-cms')",25000)
          await shot('issue50-'+MIGRATION+'-toolbar')
          if (!check('Migration: preview_page reopened the unchanged library Work in the real Desktop renderer',!!opened, JSON.stringify({model:llmLog.slice(-3),ui:await page("document.body.innerText.slice(-750)")}))) throw new Error('old Work toolbar not opened')
          if (!await render(MIGRATION) || !await checkSingle(MIGRATION,marker)) throw new Error('old Work did not render after upgrade')
        }
        throw MODE_DONE
      }
      if (!await render('new')) throw new Error('new preview did not render')
      if (!await checkSingle('new',marker)) throw new Error('new single preview did not render')
      const works = path.join(env.DSH_DESIGN_LIBRARY_DIR, 'works.json')
      let index = {format:1,works:[]}
      if (fs.existsSync(works)) index = JSON.parse(fs.readFileSync(works,'utf8'))
      const priorDir = path.join(tmp,'work','issue50-saved-site')
      const workId = 'issue50-saved-168128'
      const workTitle = 'Studio saved fixture 168128'
      fs.mkdirSync(priorDir,{recursive:true})
      const savedMarker = 'studio-issue50-previously-saved-168128'
      fs.writeFileSync(path.join(priorDir,key),fs.readFileSync(path.join(dir,key),'utf8').replace(marker,savedMarker))
      fs.copyFileSync(path.join(dir,'library.html'), path.join(priorDir,'library.html'))
      index.works.push({dir:priorDir,title:workTitle,scope:'directory',workId,designId:'directory-'+workId,pinned:true})
      fs.mkdirSync(path.dirname(works), {recursive:true})
      fs.writeFileSync(works,JSON.stringify(index))
      const listed = await page(`fetch('/dsh-design-studio/api/works').then(async r=>[r.status,(await r.json()).works?.find(w=>w.workId===${JSON.stringify(workId)}&&w.exists)?.title])`)
      if (!check('Issue 50: previously saved different work is available for reopening', listed[0]===200 && listed[1], JSON.stringify(listed))) throw new Error('persisted work not in API')
      await page("document.querySelector('.dd-navt[data-tab=home]')?.click()")
      const mine = await until(`(()=>{const b=[...document.querySelectorAll('.dd-nav [role=tab]')].find(x=>/^(我的|Mine|My works)$/i.test(x.textContent.trim()));if(!b)return false;b.click();return true})()`, 8000)
      const card = `[...document.querySelectorAll('.ddp-page.current .ddp-work button.th')].find(c=>c.getAttribute('aria-label')===${JSON.stringify(listed[1])})`
      const saved = mine && await until(`!!(${card})`, 12000)
      if (!check('Issue 50: persisted Work card opens from My Works', !!saved, JSON.stringify({mine, nav:await page("[...document.querySelectorAll('.dd-nav [role=tab]')].map(x=>x.textContent.trim())"), cards:await page("[...document.querySelectorAll('.ddp-work button.th')].map(x=>x.getAttribute('aria-label'))")}))) throw new Error('no saved Work card')
      await page(`(${card}).click()`)
      if (await render('reopened',savedMarker)) await checkSingle('reopened',savedMarker)
      if (!DESKTOP_EXE && argv.includes('--issue50-controlled-stall')) {
        fs.mkdirSync(path.dirname(ISSUE50_STALL_PATH),{recursive:true})
        for(const name of ['retry','late','switch','slow']) {
          const dir = path.join(path.dirname(ISSUE50_STALL_PATH),name)
          fs.mkdirSync(dir,{recursive:true})
          fs.writeFileSync(path.join(dir,name+'-issue50.html'),HEAD('Issue 50 controlled '+name)+'<meta name="dsh-design" content="web"></head><body><h1>issue50-controlled-'+name+'</h1></body></html>')
        }
        await chrome.cdp('Fetch.enable',{patterns:[{urlPattern:'*retry-issue50.html*',resourceType:'Document'}]},sessionId)
        try {
          await say('ISSUE50-STALL-RETRY')
          const pattern = "document.querySelector('.ddp-scr iframe[src*=\"retry-issue50.html\"]')"
          const mounted=await until("!!("+pattern+")",10000)
          const stalled = chrome.events.filter(m=>m.method==='Fetch.requestPaused'&&m.params.request.url.includes('retry-issue50'))
          if (!check('Controlled fault: synthetic iframe Document intercepted without delivery',!!mounted&&stalled.length>0)) throw new Error('controlled fault not established')
          await sleep(21000)
          const notice = await page(`((f)=>({active:f.classList.contains('cur'),skeleton:!!f.closest('.ddp-scr').querySelector('.ddp-skel:not(.gone)'),alert:f.closest('.ddp-scr').querySelector('[role=alert]')?.innerText||''}))(${pattern})`)
          if (!check('Controlled fault: the first-frame timeout replaces skeleton with a retry message',!notice.active&&!notice.skeleton&&/超时|timed out/i.test(notice.alert),JSON.stringify(notice))) throw new Error('first-frame timeout diagnosis missing')
          await shot('issue50-controlled-delay')
          const seen = stalled.length
          const clicked = await page(`(()=>{const b=(${pattern})?.closest('.ddp-scr').querySelector('[role=alert] button'); if(!b)return false;b.click();b.click();return true})()`)
          for(let n=0;n<30&&chrome.events.filter(m=>m.method==='Fetch.requestPaused'&&m.params.request.url.includes('retry-issue50')).length<=seen;n++) await sleep(150)
          const again=chrome.events.filter(m=>m.method==='Fetch.requestPaused'&&m.params.request.url.includes('retry-issue50')).length
          if (!check('Controlled fault: double Retry dispatch starts exactly one new preview request',clicked&&again===seen+1,JSON.stringify({seen,again}))) throw new Error('retry did not request another frame')
        } finally {await chrome.cdp('Fetch.disable',{},sessionId)}
        const recovered=await until(`!!document.querySelector('.ddp-scr iframe.cur[src*="retry-issue50.html"]') && !document.querySelector('.ddp-scr [role=alert]')`,8000)
        const text = recovered && await inPage("document.querySelector('.ddp-scr iframe.cur[src*=\"retry-issue50.html\"]')","document.querySelector('h1')?.innerText").catch(()=>null)
        check('Controlled fault: retry renders the actual fixture and clears the failure',text==='issue50-controlled-retry',String(text))
        await shot('issue50-controlled-delay-recovered')
        const hold = async name => {
          const part = name+'-issue50.html'
          await chrome.cdp('Fetch.enable',{patterns:[{urlPattern:'*'+part+'*',resourceType:'Document'}]},sessionId)
          await say('ISSUE50-STALL-'+name.toUpperCase())
          const pattern = `document.querySelector('.ddp-scr iframe[src*="${part}"]')`
          const present = await until("!!("+pattern+")",10000)
          const hits=chrome.events.filter(m=>m.method==='Fetch.requestPaused'&&m.params.request.url.includes(part))
          if(!present||!hits.length) throw new Error('missing controlled iframe for '+name)
          return {part,pattern}
        }
        const showText = async (part,text) => {
          const sel = '.ddp-scr iframe.cur[src*="'+part+'"]'
          const painted = await until(`!!document.querySelector(${JSON.stringify(sel)}) && !document.querySelector('.ddp-scr [role=alert],.ddp-scr .ddp-skel:not(.gone)')`,9000)
          return painted && await inPage('document.querySelector('+JSON.stringify(sel)+')',"document.querySelector('h1')?.innerText").catch(()=>null)===text
        }
        try {
          const slow=await hold('slow')
          await sleep(1500)
          check('Lifecycle: a merely slow first frame stays loading without an early error',await page(`((f)=>!!f.closest('.ddp-scr').querySelector('.ddp-skel:not(.gone)')&&!f.closest('.ddp-scr').querySelector('[role=alert]'))(${slow.pattern})`))
          await chrome.cdp('Fetch.disable',{},sessionId)
          check('Lifecycle: slow normal preview still paints without Retry',await showText(slow.part,'issue50-controlled-slow'))

          const late=await hold('late')
          const timeout = await until(`/超时|timed out/i.test((${late.pattern})?.closest('.ddp-scr').querySelector('[role=alert]')?.innerText || '')`,25000)
          check('Lifecycle: a long first frame enters timeout state',!!timeout)
          await chrome.cdp('Fetch.disable',{},sessionId)
          check('Lifecycle: a late successful frame clears timeout without Retry',await showText(late.part,'issue50-controlled-late'))

          const previous=await hold('switch')
          await say('ISSUE50-OPEN')
          check('Lifecycle: switching project while first frame is pending shows the right content',await showText(key,marker))
          await chrome.cdp('Fetch.disable',{},sessionId)
          // Allow the old onload fallback and the old first-frame watchdog to expire.
          await sleep(21000)
          check('Lifecycle: old frame and timer cannot replace the newly opened project',await showText(key,marker) && !await page("!!("+previous.pattern+")"))
        } finally {await chrome.cdp('Fetch.disable',{},sessionId).catch(()=>{})}


      }
    }
    throw MODE_DONE
  }
  const setFullPane = async (on) => {
    const mode = on ? 'fullscreen' : 'push'
    const changed = await page(`(() => {
      const panel = document.querySelector('.ddp')?.closest('[data-sidebar-right-panel]')
      if (!panel) return false
      if (panel.dataset.sidebarRightPanel === '${mode}') return true
      const btn = panel.querySelector('button[aria-label="${on ? '全屏' : '退出全屏'}"],button[aria-label="${on ? 'Fullscreen' : 'Exit fullscreen'}"]')
      btn?.click()
      return !!btn
    })()`)
    return changed && await until(`document.querySelector('.ddp')?.closest('[data-sidebar-right-panel]')?.dataset.sidebarRightPanel === '${mode}'`, 4000)
  }
  const equalSizeCells = selector => until(`(() => {
    const cells = [...document.querySelectorAll(${JSON.stringify(selector)} + '>button')]
    const rects = cells.map(c => c.getBoundingClientRect())
    return cells.length >= 4 && rects.every(r => r.width > 0 && Math.abs(r.width - rects[0].width) < .05 && r.height === rects[0].height)
      && cells.every(c => c.scrollWidth <= c.clientWidth)
  })()`, 3000)
  const canvasBounds = async (capture = false) => {
    const dark = await page("document.body.hasAttribute('data-ds-dark-theme')")
    const viewport = await page('({width:innerWidth,height:innerHeight})')
    await page(CANVAS)
    await until("!!document.querySelector('.ddp-zoom')", 5000)
    const root = "document.querySelector('.dd-bar').closest('.ddp')"
    const css = await page(root + '.style.cssText')
    const widths = [320,360,375,440,480,481,490,540,560,720,721,900,1600]
    const results = []
    try {
      await page("document.body.setAttribute('data-ds-dark-theme','')")
      for (const width of widths) {
        if (width === 720) {
          await chrome.cdp('Emulation.setDeviceMetricsOverride', { width:Math.max(1840,viewport.width), height:viewport.height, deviceScaleFactor:0, mobile:false }, sessionId)
          if (!await setFullPane(true)) throw new Error('无法展开画布验收宽度')
        }
        await page(`${root}.style.maxWidth = '${width}px'`)
        // Opening a design can temporarily replace the dock with the activity capsule.
        // Measure the resting toolbar after the width change and its reveal transition.
        await until(`(() => {
          const bar = ${root}.querySelector('.ddp-dock:not(.away)')
          return ${root}.clientWidth === ${width} && bar && Math.abs(bar.getBoundingClientRect().height - bar.offsetHeight) < .05
        })()`, 8000)
        await sleep(220)
        const r = await page(`(() => {
          const d = ${root}, cv = d.querySelector('.dd-cvbar'), ri = cv && cv.querySelector('.dd-cvbar-r'), primary = cv && cv.querySelector('.ddp-btn.pri.dd-code'), title = cv && cv.querySelector('.dd-pj b')
          const rect = el => el ? el.getBoundingClientRect() : new DOMRect()
          const [p, box, ...islands] = [primary,d,...['.dd-mini','.ddp-dock','.ddp-zoom'].map(s => d.querySelector(s))].map(rect)
          const [l,c,z] = islands, [gap1,gap2] = [c.left-l.right, z.left-c.right]
          // 窄栏：版本、缩放挪进浮岛「⋯」，工具条撑满整排（和输入条一样宽）
          const narrow = d.querySelector('.ddp-stage').classList.contains('narrow'), fc = d.querySelector('.ddp-floatchat')?.getBoundingClientRect()
          const buttons = [...d.querySelectorAll('.ddp-dock button, .ddp-dock .bdg')]
          const inside = buttons.every(b => { const r = b.getBoundingClientRect(); return r.width>0 && r.left>=c.left && r.right<=c.right && r.top>=c.top && r.bottom<=c.bottom })
          const labels = cv ? [...cv.querySelectorAll('.secondary .lb')].filter(el => el.offsetWidth) : []
          return { width:d.clientWidth, overflow:ri ? ri.scrollWidth-ri.clientWidth : 0, primary:p.width > 0 && p.left >= box.left+4 && p.right <= box.right-4 && p.right <= innerWidth,
            title:!!title && (d.clientWidth<=375 || title.scrollWidth <= title.clientWidth || title.clientWidth >= 5*parseFloat(getComputedStyle(title).fontSize)), codeLabel:!!primary && !!primary.querySelector('.lb') && primary.querySelector('.lb').offsetWidth>0,
            more:!!cv && !!cv.querySelector('.dd-actions-menu'), labels:labels.length, heights:islands.map(i => i.height), gaps:[gap1,gap2],
            inside, narrow, aligned:inside && (narrow
              ? !l.width && !z.width && !!cv.querySelector('.dd-actions-menu') && (fc ? Math.abs(c.left-fc.left)<1 && Math.abs(c.right-fc.right)<1
                : Math.abs(c.width - Math.min(800, box.width - 2 * (box.width <= 480 ? 8 : 12))) < 1 && Math.abs((c.left - box.left) - (box.right - c.right)) < 1)
              : islands.every(i => i.height === c.height && Math.abs(i.top-c.top)<1) && l.left >= box.left && z.right <= box.right && gap1 >= 3 && Math.abs(gap1-gap2)<1.1) }
        })()`)
        results.push(r)
        if (width===900) {
          const gap=await page("(()=>{const frames=[...document.querySelectorAll('.ddp-body:not([inert]) .ddp-cell .ddp-dev')];return frames.length ? document.querySelector('.ddp-floatchat').getBoundingClientRect().top-Math.max(...frames.map(e=>e.getBoundingClientRect().bottom)) : null})()")
          check('全屏画布适应窗口时底排在输入框上方',gap!==null && gap>=0,String(gap))
          await reviewShot('08b-全屏画布')
        }
        if ([320,360,490,560].includes(width)) await shot((capture ? 'boundary-canvas-' : 'boundary-badge-') + width, await page(pane))
        if (width === 360) {
          await page("document.querySelector('.dd-actions-menu>button')?.click()")
          check('360px 顶栏保留素材库，更多菜单有分享、导出', await until("!!document.querySelector('.dd-nav [data-tab=assets]') && ['分享','导出'].every(t => [...document.querySelectorAll('.dd-actions-menu [role=menuitem]')].some(b => b.textContent === t && b.offsetWidth))", 2000))
          check('360px 窄栏：更多菜单还有版本和缩放', await page("['版本','放大','缩小','适合画布','实际大小'].every(t => [...document.querySelectorAll('.dd-actions-menu [role=menuitem]')].some(b => b.textContent === t)) && /^缩放\\d+%$/.test(document.querySelector('.dd-actions-menu .ddp-menu .hd')?.textContent || '')"))
          await page("[...document.querySelectorAll('.dd-actions-menu [role=menuitem]')].find(b => b.textContent === '导出')?.click()")
          check('更多里的导出打开导出面板', await until(SHEET_IS('export'), 3000))
          await page(closeSheet)
          check('窄栏导出关闭后焦点回到更多按钮', await until("document.activeElement===document.querySelector('.dd-actions-menu>button')",2000))
        }
      }
      check('画布浮岛无溢出、项目名有空间、代码按钮在可见边界内', results.every((r,i) => r.width === widths[i] && r.overflow <= 0 && r.primary && (r.width <= 375 ? !r.codeLabel : r.codeLabel) && r.title && (r.width < 640 ? r.more : !r.more && (r.width<=721 ? !r.labels : r.labels===2))), JSON.stringify(results))
      check('历史、工具坞、缩放同高居中、间距相等并且都在画布内', results.every(r => r.aligned), JSON.stringify(results.filter(r => !r.aligned)))
    } finally {
      await page(`${root}.style.cssText = ${JSON.stringify(css)}`)
      await page(`document.body.toggleAttribute('data-ds-dark-theme', ${dark})`)
      await setFullPane(false)
      await chrome.cdp('Emulation.clearDeviceMetricsOverride', {}, sessionId)
    }
  }
  const stateBarBounds = async lang => {
    await setFullPane(true)
    // Select the real fixture screen on the canvas and open it with Enter before measuring the toolbar.
    await until(`(() => {
      const root = [...document.querySelectorAll('.ddp')].find(el => el.getBoundingClientRect().width > 100)
      return root && !root.querySelector('.ddp-home,.dd-sheet,.ddp-menu,.dd-pal,dialog[open]') &&
        !!root.querySelector('.ddp-canvas .ddp-shield,.ddp-single')
    })()`, 8000)
    if (await page("!!document.querySelector('.ddp-canvas')")) {
      await page(`(() => {
        const cv = document.querySelector('.ddp-canvas')
        const el = cv.querySelector('.ddp-shield[data-key="menu.html"]') || cv.querySelector('.ddp-shield')
        if (!el) return
        const r = el.getBoundingClientRect(), at = { bubbles:true, pointerId:1, button:0, clientX:r.left+r.width/2, clientY:r.top+r.height/2 }
        el.dispatchEvent(new PointerEvent('pointerdown', { ...at, buttons:1 }))
        window.dispatchEvent(new PointerEvent('pointerup', at))
        cv.focus({ preventScroll:true })
      })()`)
      await pressKey('Enter', 13)
      // A sidebar remount can consume the pending key event. The screen menu is another real entry to this layout.
      const inSingle = await until("!!document.querySelector('.ddp-stage[data-mode^=single]')", 1500)
      if (!inSingle) await page(SINGLE)
    }
    const root = "document.querySelector('.dd-bar').closest('.ddp')"
    try {
      const hasStatus = await until("!!document.querySelector('.dd-cvbar .ddp-stt')", 10000)
      const stateContext = !hasStatus && await page(`[...document.querySelectorAll('.dd-bar')].map(top => {
        const root=top.closest('.ddp')
        return { visible:!!top.getClientRects().length, mode:root.querySelector('.ddp-stage')?.dataset.mode,
          screen:top.querySelector('.ddp-addr')?.textContent, picked:top.querySelector('.ddp-addr')?.getAttribute('aria-expanded'),
          menu:[...top.querySelectorAll('.ls button')].map(b=>b.title), project:top.querySelector('.dd-pj')?.textContent,
          frames:[...root.querySelectorAll('iframe')].slice(0,6).map(f=>f.getAttribute('src')?.split('?')[0].split('/').pop()) }
      })`)
      check(lang + ' 单屏顶栏显示状态按钮', hasStatus, JSON.stringify(stateContext))
      for (const width of [320,375,481,490,540,560]) {
        await page(`${root}.style.maxWidth = '${width}px'`)
        await sleep(280)
        const layout = await page(`(() => {
          const d = ${root}, cv = d.querySelector('.dd-cvbar'), ri = cv?.querySelector('.dd-cvbar-r'), p = cv?.querySelector('.ddp-btn.pri .lb'), s = cv?.querySelector('.ddp-stt')
          return { width:d.clientWidth, overflow:ri ? ri.scrollWidth-ri.clientWidth : 0, label:p?.offsetWidth || 0, state:s?.offsetWidth,
            inside:!p || !ri || (p.getBoundingClientRect().right<=ri.getBoundingClientRect().right && s?.getBoundingClientRect().left>=ri.getBoundingClientRect().left) }
        })()`)
        check(lang + ' ' + width + 'px 单屏带状态和代码按钮', layout.width === width && layout.overflow <= 0 && (width <= 375 ? layout.label === 0 : layout.label > 0) && layout.state > 0 && layout.inside, JSON.stringify(layout))
      }
    } finally {
      await page(`${root}.style.removeProperty('max-width')`)
      await page(CANVAS)
      await setFullPane(false)
    }
  }
  const openNew = async () => {
    if (!await page("!!document.querySelector('.ddp-newcard')")) {
      await page("document.querySelector('.dd-navt[data-tab=home]').click()")
      await until("!!document.querySelector('.ddp-newcard')", 3000)
    }
    await page(`document.querySelector('.ddp-newcard').click()`)
    return until(`!!document.querySelector('.ddp-newsheet')`, 3000)
  }
  const closeNew = async () => {
    if (await page(`!!document.querySelector('.ddp-newsheet .np-mdl.on .np-x')`)) {
      await page(`document.querySelector('.ddp-newsheet .np-mdl.on .np-x').click()`)
      await until(`!document.querySelector('.ddp-newsheet .np-mdl.on .np-sheet')`, 1500)
    }
    return page(`document.querySelector('.ddp-newsheet .np-hd .back').click()`)
  }
  const startNew = () => page(`document.querySelector('.ddp-newsheet .start').click()`)
  // 纸页新建面板：尺寸与位置收进同名小弹层；弹层里改草稿，「确定」才写回纸页
  const openSizes = async () => { await page(`document.querySelector('.ddp-newsheet .np-srow')?.click(), 1`); return until(`document.activeElement?.matches('.ddp-newsheet .np-mdl.on .np-sheet *')`, 2000) } // 焦点进了弹层才算打开好
  const closeSizes = async (commit = false) => {
    await page(`[...document.querySelectorAll('.ddp-newsheet .np-sheet .np-mf button')].find(b => b.textContent.trim() === '${commit ? '确定' : '取消'}')?.click(), 1`)
    return until(`!document.querySelector('.ddp-newsheet .np-mdl.on .np-sheet')`, 2000)
  }
  const pressKey = async (key, keyCode, modifiers = 0) => {
    for (const type of ['keyDown', 'keyUp']) await chrome.cdp('Input.dispatchKeyEvent', { type, key, code: /^[a-z]$/i.test(key) ? 'Key'+key.toUpperCase() : key, windowsVirtualKeyCode: keyCode, modifiers, ...(type === 'keyDown' && key.toLowerCase() === 'v' && modifiers ? {commands:['Paste']} : {}) }, sessionId)
  }
  // ── 分段容器：某段抛异常时记一条 ✗（段名+堆栈+截图）、恢复界面接着跑下一段；不算吞异常，失败照样计入退出码 ──
  const secWanted = (name) => !SECTIONS.length || SECTIONS.includes(name)
  const recoverUi = async () => {
    for (let i = 0; i < 3; i++) { await pressKey('Escape', 27).catch(() => {}); await sleep(250) }
    await page(`(() => { const t = document.querySelector('.dd-navt[data-tab=canvas]') || document.querySelector('.dd-navt[data-tab=home]'); if (t) t.click() })()`).catch(() => {})
    await sleep(700)
  }
  const sec = async (name, fn) => {
    if (!secWanted(name)) { console.log('—— 分段跳过 ' + name) ; return }
    try { await fn() } catch (e) {
      if (e === MODE_DONE) throw e
      check('分段「' + name + '」异常中断', false, String((e && e.stack) || e).split('\n').slice(0, 3).join(' ⏎ '))
      try { await shot('section-crash-' + name, await page(pane)) } catch {}
      await recoverUi()
    }
  }
  const historyKey = redo => pressKey('z', 90, (process.platform === 'darwin' ? 4 : 2) + (redo ? 8 : 0))
  const historyStroke = async (redo, modifierFirst, repeat = false) => {
    const mac = process.platform === 'darwin', mod = mac ? 4 : 2, key = mac ? 'Meta' : 'Control'
    const send = (type, key, code, modifiers, autoRepeat = false) => chrome.cdp('Input.dispatchKeyEvent', {
      type, key, code, modifiers, autoRepeat, windowsVirtualKeyCode: code === 'KeyZ' ? 90 : mac ? 91 : 17,
    }, sessionId)
    await send('keyDown', key, key+'Left', mod)
    await send('keyDown', 'z', 'KeyZ', mod + (redo ? 8 : 0))
    if (repeat) await send('keyDown','z','KeyZ',mod + (redo ? 8 : 0),true)
    if (modifierFirst) await send('keyUp',key,key+'Left',0)
    await send('keyUp','z','KeyZ',modifierFirst ? 0 : mod)
    if (!modifierFirst) await send('keyUp',key,key+'Left',0)
  }
  const clickElement = async expression => {
    const point = await page('(()=>{const el=('+expression+');if(!el)return null; const r=el.getBoundingClientRect();for(const dy of [.5,.25,.1,.75])for(const dx of [.5,.25,.75,.1]){const x=r.x+r.width*dx,y=r.y+r.height*dy;if(el.contains(document.elementFromPoint(x,y)))return {x,y}}return null})()')
    if (!point) throw Error('无法点击 '+expression)
    for (const type of ['mousePressed','mouseReleased']) await chrome.cdp('Input.dispatchMouseEvent',{type,...point,button:'left',clickCount:1},sessionId)
  }
  const pickFile = async (button, file) => {
    await chrome.cdp('Page.enable', {}, sessionId)
    await chrome.cdp('Page.setInterceptFileChooserDialog', { enabled: true }, sessionId)
    try {
      const from = chrome.events.length
      await chrome.cdp('Runtime.evaluate', { expression: button + '.click()', userGesture: true }, sessionId)
      for (let i = 0; i < 20; i++) {
        const event = chrome.events.slice(from).find(m => m.method === 'Page.fileChooserOpened' && m.sessionId === sessionId)
        if (event) {
          await chrome.cdp('DOM.setFileInputFiles', { files: [file], backendNodeId: event.params.backendNodeId }, sessionId)
          return event.params.mode
        }
        await sleep(150)
      }
    } finally { await chrome.cdp('Page.setInterceptFileChooserDialog', { enabled: false }, sessionId) }
  }
  const dropAt = async (sel, file, capture) => {
    // 「更多类型」展开、弹层淡出都会让落点挪动或被盖住：等位置停稳、真的露在最上面再拖
    const at = () => page(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); el.scrollIntoView({block:'nearest'}); const r = el.getBoundingClientRect(), x = r.x+r.width/2, y = r.y+r.height/2; return {x, y, clear: el.contains(document.elementFromPoint(x, y))} })()`)
    let spot = await at()
    for (let i = 0, still = 0; i < 40 && still < 3; i++) {
      await sleep(80)
      const next = await at()
      still = next.clear && next.x === spot.x && next.y === spot.y ? still + 1 : 0
      spot = next
    }
    const point = { x: spot.x, y: spot.y }
    const data = { items: [], files: Array.isArray(file) ? file : [file], dragOperationsMask: 1 }
    const drag = type => chrome.cdp('Input.dispatchDragEvent', { type, ...point, data }, sessionId)
    await drag('dragEnter'); await drag('dragOver')
    const hint = await until("document.querySelector('.ddp-drop b')?.textContent || (document.querySelector('.np-drop.over') ? document.querySelector('.np-drop .np-dover')?.textContent.trim() : '')", 3000)
    if (capture && hint) { await sleep(350); await shot(capture, await page(pane)) }
    await drag('drop')
    return hint
  }
  const refPng = path.join(tmp, 'reference.png')
  const sample = fs.readFileSync(path.join(ROOT, 'assets/hero-sm.jpg')).toString('base64')
  const png = await page(`(async () => { const i = new Image(); i.src = 'data:image/jpeg;base64,${sample}'; await i.decode(); const c=document.createElement('canvas'); c.width=240; c.height=240*i.height/i.width; c.getContext('2d').drawImage(i,0,0,c.width,c.height); return c.toDataURL('image/png').split(',')[1] })()`)
  fs.writeFileSync(refPng, Buffer.from(png,'base64'))
  // Compare the rendered media to the OUTER cover and each clipping ancestor.
  // An image can fit its own wrapper perfectly while that wrapper cuts away half the page.
  const previewBounds = async (boxSelector, mediaSelector, { single = false, ratio = 0, centered = true } = {}) => {
    const box = `document.querySelector(${JSON.stringify(boxSelector)})`
    if (!await until(`!!${box}`, 10000)) return '缺少预览框 ' + boxSelector
    await page(`${box}.scrollIntoView({block:'center', inline:'nearest'})`)
    const media = `${box}?.querySelector(${JSON.stringify(mediaSelector)})`
    const ready = await until(`(() => { const m = ${media}; return m && (!(m instanceof HTMLImageElement) || m.complete && m.naturalWidth > 0) })()`, 30000)
    if (!ready) return '缺少预览 ' + boxSelector
    return page(`(() => {
      const box = ${box}, media = ${media}, r = media.getBoundingClientRect(), b = box.getBoundingClientRect(), css = getComputedStyle(media)
      const outside = a => r.left < a.left - 1 || r.right > a.right + 1 || r.top < a.top - 1 || r.bottom > a.bottom + 1
      if (!r.width || !r.height || css.visibility === 'hidden' || outside(b)) return '媒体超出预览框'
      if (${centered} && (Math.abs(r.left+r.right-b.left-b.right)>2 || Math.abs(r.top+r.bottom-b.top-b.bottom)>2)) return '没有居中'
      for (let el = media.parentElement; el && el !== box; el = el.parentElement) {
        if (/hidden|clip|auto|scroll/.test(getComputedStyle(el).overflow) && outside(el.getBoundingClientRect())) return '祖先裁切 ' + el.className
      }
      if (${single}) {
        if (!media.closest('.ddp-singlethumb') || box.querySelector('.ddp-paperstack,.ddp-dev,.ddp-ths,.phone,.back,.front,.tall')) return '单页带有设备或叠页外形'
        if (css.objectFit !== 'contain' || css.objectPosition !== '50% 50%') return '未按原比例居中'
        if (${ratio} && Math.abs(media.naturalWidth / media.naturalHeight - ${ratio}) > .01) return '源图尺寸 ' + media.naturalWidth + '×' + media.naturalHeight
      }
      return ''
    })()`)
  }
  const checkFan = async (selector, label, pages, capture = false) => {
    const card = `document.querySelector(${JSON.stringify(selector)})`
    if (!check(label + '有多屏预览', await until(`!!${card}?.querySelector('.ddp-paperstack>.back')`, 10000))) return
    const pointOf = () => page(`(() => {
      const el = ${card}
      el.scrollIntoView({block:'center',behavior:'instant'})
      const r = el.getBoundingClientRect()
      return {x:r.x+r.width/2,y:r.y+30}
    })()`)
    let point = await pointOf()
    const mouse = (x,y) => chrome.cdp('Input.dispatchMouseEvent',{type:'mouseMoved',x,y},sessionId)
    const state = () => page(`(() => {
      const stack = ${card}.querySelector('.ddp-paperstack'), box = stack.getBoundingClientRect()
      return [...stack.children].map(el => {
        const r = el.getBoundingClientRect(), s = getComputedStyle(el)
        const m = s.transform === 'none' ? new DOMMatrix() : new DOMMatrix(s.transform)
        return {left:r.left-box.left, right:r.right-box.left, top:r.top-box.top, bottom:r.bottom-box.top, transform:s.transform, z:Number(s.zIndex),
          angle:Math.atan2(m.b,m.a)*180/Math.PI,
          inside:r.left>=box.left-0.5 && r.right<=box.right+0.5 && r.top>=box.top-0.5 && r.bottom<=box.bottom+0.5}
      })
    })()`)
    await mouse(2,2); await sleep(400)
    const before = await state()
    await mouse(point.x,point.y)
    const loaded = await until(`[...${card}.querySelectorAll('.ddp-paperstack img')].filter(i=>i.complete && i.naturalWidth>0).length === ${before.length}`, 20000)
    await sleep(400)
    // 图片加载完卡片会重渲染、列表也可能往下挪：重新量位置、再挪一次鼠标
    point = await pointOf()
    await mouse(point.x,point.y)
    await sleep(120)
    // 卡片挪过位置时扇形会重新展开（320 ms）：等它停稳再量
    await page(`Promise.race([Promise.allSettled(${card}.getAnimations({subtree:true}).filter(a => a instanceof CSSTransition).map(a => a.finished)), new Promise(r => setTimeout(r, 2000))]).then(() => 1)`)
    const [front, ...back] = await state()
    const hov = await page(`!!${card}?.matches(':hover') || (e => e && e.tagName + '.' + (e.className.baseVal ?? e.className))(document.elementFromPoint(${point.x},${point.y}))`)
    const fixed = front.transform === before[0].transform && ['left','right','top','bottom'].every(k => Math.abs(front[k]-before[0][k]) < 0.5)
    const fanned = (!pages || back.length === pages-1) && back.every((p,i) => {
      const angle = p.angle * (i === 0 ? -1 : 1)
      const edge = i === 0 ? front.left : front.right
      return angle >= 8 && angle <= 10 && p.z < front.z && p.left < edge && p.right > edge && p.inside
    })
    check(label + '首屏固定在最上，背页在卡内扇形展开且部分重叠', loaded && fixed && front.inside && fanned, JSON.stringify({before,front,back,hov,loaded}))
    if (capture) {
      const wasDark = await page("document.body.hasAttribute('data-ds-dark-theme')")
      for (const dark of [true,false]) {
        await page(`document.body.toggleAttribute('data-ds-dark-theme', ${dark})`)
        await until("!document.querySelector('.ddp-toast')", 5000)
        await sleep(350)
        await shot(dark ? 'drag-template-hover' : 'drag-template-hover-light',await page(pane))
      }
      await page(`document.body.toggleAttribute('data-ds-dark-theme', ${wasDark})`)
    }
    await mouse(2,2); await sleep(400)
    const [closedFront, ...closedBack] = await state()
    const folded = closedBack.every(p => {
      const overlap = Math.min(p.right,closedFront.right) - Math.max(p.left,closedFront.left)
      return Math.abs(p.angle) <= 2 && p.z < closedFront.z && overlap > .88 * (p.right-p.left)
    })
    check(label + '移开后收回', folded, JSON.stringify({closedFront,closedBack}))
    await chrome.cdp('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]},sessionId)
    const rest = await state()
    await mouse(point.x,point.y); await sleep(400)
    const after = await state()
    check(label + '减弱动效时保持原位', rest.length === after.length && rest.every((r, i) => r.transform === after[i].transform && ['left','right','top','bottom'].every(k => Math.abs(r[k] - after[i][k]) < 0.5)), JSON.stringify({ rest, after }))
    await chrome.cdp('Emulation.setEmulatedMedia',{features:[]},sessionId)
    await mouse(2,2)
  }
  const chatFlow = async () => {
    const bar = '.ddp-newcard'
    const floating = '.ddp-floatchat'
    const calls = () => llmLog.filter(r => r.agent).length
    const before = calls()
    check('分栏首页没有大输入框和浮动对话条', await page(`!!document.querySelector('${bar}') && !document.querySelector('.ddp-home textarea, ${floating}')`))
    if (ONLY_POLISH) {
      const backRoot = path.join(tmp, 'work', 'nail-booking')
      const landing = path.join(tmp, 'drag-home.htm')
      fs.writeFileSync(landing, '<!doctype html><title>拖入验收</title><h1>拖入验收</h1>')
      const second = path.join(tmp, 'second-design.html')
      const ignored = path.join(tmp, 'notes.txt')
      fs.copyFileSync(landing, second)
      fs.writeFileSync(ignored, 'notes')
      await dropAt('.ddp-newcard', [landing, second, refPng, ignored])
      const mixedDialog = "document.querySelector('.dd-confirm[open] .dd-drop-options')"
      check('混合拖放可逐一选设计，并列出参考图和跳过项', await until(mixedDialog + "?.querySelectorAll('input[type=radio]').length===2 && " + mixedDialog + "?.textContent.includes('reference.png') && " + mixedDialog + "?.textContent.includes('notes.txt')", 4000))
      check('混合拖入明确参考图去向且取消先获得焦点', await page("document.querySelector('.dd-confirm')?.innerText.includes('作为参考图附上') && document.activeElement.matches('.dd-confirm .dd-sf .ghost')"))
      await shot('batch2-drop-choices', await page(pane))
      const beforeConfirmTheme = await page("document.body.hasAttribute('data-ds-dark-theme')")
      await page("document.body.setAttribute('data-ds-dark-theme','')")
      check('确认遮罩裁到工作台并使用 46% 黑色', await page(`(() => {
        const d=document.querySelector('.dd-confirm'), r=d.closest('.ddp').getBoundingClientRect(), css=getComputedStyle(d,'::backdrop')
        const inset=css.clipPath.match(/[0-9.-]+px/g)?.map(parseFloat) || []
        return css.backgroundColor==='rgba(0, 0, 0, 0.46)' && inset.length>0 && Math.abs((inset[3] ?? inset[1] ?? inset[0])-Math.max(0,r.left))<1
      })()`))
      await shot('gem-confirm-bounds')
      await page("document.body.toggleAttribute('data-ds-dark-theme',"+beforeConfirmTheme+")")
      // Hit the native backdrop and pause the actual exit before the dialog leaves the top layer.
      const modalExit = await page(`(async () => {
        const d = document.querySelector('.dd-confirm[open]'), b = d.getBoundingClientRect()
        const x = b.left - 4, y = b.top + b.height / 2
        const target = document.elementFromPoint(x, y)
        if (target !== d) return false
        target.dispatchEvent(new PointerEvent('pointerdown', { bubbles:true, clientX:x, clientY:y }))
        await new Promise(requestAnimationFrame)
        return ${animationProbe}(d, 'dd-dialog-out')
      })()`)
      check('确认弹窗点遮罩后先退场，途中仍处于原生模态层', modalExit)
      if (modalExit) {
        await shot('step12-confirm-exit', await page(pane))
        await page("document.querySelector('.dd-confirm').getAnimations().forEach(a => a.play())")
      }
      check('取消混合拖放保留原首页', await until("!!document.querySelector('.ddp-newcard') && !document.querySelector('.dd-confirm[open]')", 3000))
      const htmlHint = await dropAt('.ddp-newcard', landing, 'drag-home-html')
      check('从首页拖入 HTML，在网页版直接打开成设计', htmlHint === '松手打开 HTML' && await until("document.querySelector('.ddp-addr')?.dataset.src?.includes('drag-home.htm') && !document.querySelector('.ddp-home')", 10000))
      // The relocation and canvas fixtures just created newer works. Keep the known target in the six recent cards.
      const recentPage = path.join(backRoot, 'gallery.html')
      const originalTime = fs.statSync(recentPage)
      const recentTime = new Date(Date.now() + 30000)
      fs.utimesSync(recentPage, recentTime, recentTime)
      await page("document.querySelector('.dd-navt[data-tab=home]').click()")
      // 卡片上不再带文件夹路径：先从作品列表里按路径查到名字，再按名字找卡
      const fetchBackTitle = () => page("fetch('/dsh-design-studio/api/works').then(r=>r.json()).then(d=>d.works.find(w=>w.dir==="+JSON.stringify(backRoot)+")?.title||'')")
      await waitFor(fetchBackTitle, 8000)
      const backTitle = await fetchBackTitle()
      await until(`(() => { const t = ${JSON.stringify(backTitle)}; return t && [...document.querySelectorAll('.ddp-recentcard')].some(c => c.querySelector('.foot b')?.textContent === t) })()`,8000)
      // v2.8（2cae2d5）起卡片点击不再有 420ms 形变动画，改为直接打开：验证点标题对的卡能进到这件作品
      const clicked = await page(`(() => {
        const card = [...document.querySelectorAll('.ddp-recentcard')].find(c => c.querySelector('.foot b')?.textContent === ${JSON.stringify(backTitle)})
        if (!card) return false
        card.click()
        return true
      })()`)
      fs.utimesSync(recentPage, originalTime.atime, originalTime.mtime)
      const openedRoot = () => page(`(() => { const u = performance.getEntriesByType('resource').map(r => r.name).filter(n => n.includes('/api/state?session=')).at(-1); return fetch(u).then(r => r.json()).then(s => s.target?.root || '') })()`)
      const opened = clicked && await until("!document.querySelector('.ddp-home') && !!document.querySelector('.ddp-addr')?.dataset.src",8000)
      await waitFor(async () => await openedRoot() === backRoot, 8000)
      const gotRoot = await openedRoot()
      check('点最近设计卡片直接打开对应作品', opened && gotRoot === backRoot, JSON.stringify({ clicked, backTitle, gotRoot }))

      await page("document.querySelector('.dd-navt[data-tab=home]').click()")
      await until("!!document.querySelector('.ddp-home .new-design')",5000)
    }
    await openNew()
    check('常用类型先显示六项', await page("document.querySelectorAll('.np-kinds>.np-kd[data-kind]').length === 6"))
    await page("document.querySelector('.np-kinds>.np-kd.more[aria-expanded=false]')?.click()")
    check('新建面板的 15 张类型图分别从本地加载成功', await until(`(() => {
      const cards = [...document.querySelectorAll('.ddp-newsheet [data-kind]')]
      return cards.length === 15 && cards.every(b => {
        const img = b.querySelector('img')
        return img?.complete && img.naturalWidth > 0 && img.getAttribute('src') === '/dsh-design-studio/api/art?f=kind-' + b.dataset.kind + '.webp'
      })
    })()`, 5000))
    const focused = await page(`document.activeElement.matches('.ddp-newsheet')`)
    await pressKey('Tab', 9, 8)
    const last = await page(`document.activeElement.matches('.ddp-newsheet .start')`)
    await pressKey('Tab', 9)
    const first = await page(`document.activeElement.matches('.ddp-newsheet .np-hd .back')`)
    check('打开面板即聚焦，Shift+Tab 和 Tab 在首尾循环', focused && last && first, JSON.stringify({ focused, last, first }))
    await page("document.querySelector('.ddp-newsheet .np-brow').click()")
    await until("document.activeElement?.matches('.np-mdl.on .np-sheet *')",3000)
    await page("document.querySelector('.np-sheet [data-tab=style]').click()")
    await until("!!document.querySelector('.np-sheet .ddp-sc') && document.activeElement?.matches('.np-sheet [data-tab=style]')",3000)
    await page("document.querySelector('.np-sheet .ddp-sc').click()")
    await until("!!document.querySelector('.np-sheet .ddp-samview')",3000)
    const focusInSam = await until(`document.activeElement?.matches('.np-sheet .ddp-samview .ddp-go')`, 2000) // 样板打开后焦点给「用这个风格」
    await pressKey('Escape',27)
    const backToCard = await until("!document.querySelector('.np-sheet .ddp-samview') && document.activeElement.matches('.np-sheet .ddp-sc')",2000)
    const afterEsc1 = await page(`JSON.stringify({ sam: !!document.querySelector('.np-sheet .ddp-samview'), mdl: !!document.querySelector('.np-mdl.on .np-sheet'), ae: document.activeElement?.className || document.activeElement?.tagName })`)
    await pressKey('Escape',27)
    const escOk = await until("!!document.querySelector('.ddp-newsheet') && !document.querySelector('.np-mdl.on .np-sheet') && document.activeElement.matches('.np-brow')",2000)
    check('新建里的 Esc 先退样板，再收起外观弹层并把焦点交回入口',focusInSam && backToCard && escOk, JSON.stringify({ focusInSam, backToCard, afterEsc1: JSON.parse(afterEsc1), escOk }))
    await openSizes()
    await page(`document.querySelector('.np-sheet .np-zc[aria-expanded=false]')?.click()`)
    const inSize = await until(`document.activeElement.matches('.np-sheet .ddp-szrow input')`, 2000)
    await pressKey('Escape', 27)
    const szEsc = await until(`!document.querySelector('.np-sheet .ddp-szrow') && document.activeElement.matches('.np-sheet .np-zc[aria-expanded=false]')`, 2000)
    check('自定义尺寸输入框内 Esc 只收起编辑器，焦点回到自定义按钮', inSize && szEsc, JSON.stringify({ inSize, szEsc, ae: await page(`document.activeElement?.className || ''`), row: await page(`!!document.querySelector('.np-sheet .ddp-szrow')`) }))
    await closeSizes()
    await until(`document.activeElement.matches('.ddp-newsheet .np-srow')`, 2000) // 弹层下一帧才把焦点还给入口，等它落定再挪走
    await page("document.querySelector('.np-kinds>.np-kd.more[aria-expanded=false]')?.click()")
    await page(`document.querySelector('.ddp-newsheet [data-kind=diagram]')?.click(); document.querySelector('[data-lexical-editor="true"]').focus()`)
    const outside = await page(`document.activeElement.matches('[data-lexical-editor="true"]')`)
    await pressKey('Escape', 27)
    const outEsc = await until(`!document.querySelector('.ddp-newsheet') && document.activeElement.matches('.ddp-newcard')`, 2000)
    check('焦点在面板外时 Esc 关闭新建面板并恢复入口焦点', outside && outEsc, JSON.stringify({ outside, outEsc, sheet: await page(`!!document.querySelector('.ddp-newsheet')`), ae: await page(`document.activeElement?.className || document.activeElement?.tagName || ''`) }))
    // 退场动画还没放完就又点「新建」：是一张新表单，焦点进得去（不落在还 inert 的旧壳里），「加入对话」可点
    await openNew()
    const leaving = await page(`(async () => {
      const frame = () => new Promise(r => requestAnimationFrame(r))
      document.querySelector('.ddp-newsheet .np-hd .back').click()
      await frame(); await frame()
      const out = !!document.querySelector('.dd-pres.out .ddp-newsheet')
      document.querySelector('.ddp-home .ddp-newcard').click()
      return out
    })()`)
    const reopened = await until(`(() => {
      const all = [...document.querySelectorAll('.ddp-newsheet')], s = all[0]
      return all.length === 1 && !s.closest('[inert],.dd-pres.out') && s.contains(document.activeElement) && !s.querySelector('.start').disabled
    })()`, 3000)
    check('新建面板刚关就重开：是新表单，焦点在面板里', leaving && reopened, JSON.stringify({ leaving, reopened, ae: await page(`document.activeElement?.className || document.activeElement?.tagName || ''`) }))
    await closeNew()
    await page(`document.querySelector('.home-more>button').click()`)
    const picked = await pickFile(`[...document.querySelectorAll('.home-more [role=menuitem]')].find(b => b.textContent === '参考图…')`, path.join(ROOT, 'assets/hero-sm.jpg'))
    check('首页更多菜单添加参考图时采用刚选的图表类型', picked === 'selectSingle' && await until(`(${composerText}).includes('照这张参考图画')`, 6000) && calls() === before,
      JSON.stringify({ picked, text: (await page(composerText)).slice(0, 120), calls: calls(), before }))
    await clearComposer()
    await openNew()
    await page("document.querySelector('.np-kinds>.np-kd.more[aria-expanded=false]')?.click()")
    await page(`document.querySelector('.ddp-newsheet [data-kind="embedded"]')?.click()`)
    await openSizes()
    const embedded = await page(`(() => { const g = document.querySelector('.np-sheet .np-sz:not(.device-grid)'); return { values: [...g.querySelectorAll('button small')].map(s => s.textContent), selected: g.querySelector('[aria-pressed=true] small')?.textContent } })()`)
    check('新建嵌入式屏幕默认 800×480，列出含 160×80 在内的常用屏幕', embedded.selected === '800×480' && embedded.values.includes('160×80') && embedded.values.includes('480×272') && embedded.values.includes('1024×600') && embedded.values.includes('1920×1080'), JSON.stringify(embedded))
    const specHasWhere = await page(`[...document.querySelectorAll('.np-sheet .np-dh h4')].some(x => x.textContent.trim() === '位置')`)
    if (ONLY_POLISH) {
      const root = "document.querySelector('.ddp-newsheet').closest('.ddp')"
      const original = await page(root + '.style.maxWidth')
      await page(root + ".style.maxWidth='560px'")
      await sleep(300)
      await shot('boundary-embedded', await page(pane))
      await page(`${root}.style.maxWidth=${JSON.stringify(original)}`)
    }
    await closeSizes()
    check('新建面板参考图直接可见，存放位置收进尺寸与位置弹层', specHasWhere && await page(`!!document.querySelector('.ddp-newsheet .np-drop')`))
    const pngHint = await dropAt('.ddp-newsheet .np-drop', refPng)
    const staged = await until("document.querySelector('.np-rf img')?.naturalWidth > 0",4000)
    check('新建面板拖 PNG 显示可移除缩略图，草稿尚未改变', pngHint === '松手加入参考' && staged && !(await page(composerText)).trim(), JSON.stringify({ pngHint, staged, sheets: await page("[...document.querySelectorAll('.ddp-newsheet')].map(s => s.closest('.dd-pres')?.className + ' ' + (s.querySelector('.np-alert')?.textContent || ''))"), draft: (await page(composerText)).slice(0, 80) }))
    if (staged) {
      await shot('drag-new-reference',await page(pane))
      const countSaved = () => page("fetch('/dsh-design-studio/api/inspire').then(r=>r.json()).then(d=>d.items.filter(it=>it.type==='image' && it.name==='reference.png').length)")
      const nr = await countSaved()
      await page("document.querySelector('.np-rf .keep')?.click()")
      await until("document.querySelector('.np-rf .keep')?.disabled", 4000)
      check('本地参考图仅在手动收藏后进入素材库', nr === 0 && await countSaved() === 1)
      await page("document.querySelector('.np-rf .x')?.click()")
      check('移除参考图后缩略图消失', await until("!document.querySelector('.np-rf')",2000))
      await page("[...document.querySelectorAll('.np-dact .np-ac')].find(b => b.textContent.includes('收藏'))?.click()")
      await until("!!document.querySelector('.np-mdl.on .np-pks .np-pk')",4000)
      await page("[...document.querySelectorAll('.np-pks .np-pk')].find(b => b.textContent.includes('reference.png'))?.click()")
      await page("[...document.querySelectorAll('.np-mf button')].find(b => b.textContent.trim() === '确定')?.click()")
      check('收藏参考图可直接在新建面板复用', await until("document.querySelector('.np-rf img')?.naturalWidth > 0 && !document.querySelector('.np-mdl.on .np-sheet')", 4000))
      await shot('b-收藏参考图',await page(pane))
      await closeNew()
      await openNew()
      check('关闭再打开新建面板仍保留参考图', await until("document.querySelector('.np-rf img')?.naturalWidth > 0", 4000))
      const brokenZip = path.join(tmp, 'broken.zip')
      fs.writeFileSync(brokenZip, 'invalid')
      await dropAt('.ddp-newsheet .np-drop', brokenZip)
      check('非图片文件在新建面板报错并保留参考图', await until("!!document.querySelector('.np-rf') && !!document.querySelector('.ddp-newsheet .np-alert[role=alert]')", 4000))
      await shot('batch1-invalid-zip', await page(pane))
    }
    await openSizes()
    await page(`document.querySelector('.np-sheet .np-zc[aria-expanded=false]')?.click()`)
    await until(`document.activeElement.matches('.np-sheet .ddp-szrow input')`, 2000)
    await page(`(() => { const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; document.querySelectorAll('.np-sheet .ddp-szrow input').forEach((el,i) => {set.call(el,i?'80':'160'); el.dispatchEvent(new Event('input',{bubbles:true}))}) })()`)
    await page(`document.querySelector('.np-sheet .ddp-szrow button[type=submit]')?.click()`)
    await until(`!document.querySelector('.np-sheet .ddp-szrow')`, 2000)
    await closeSizes(true)
    await closeNew()
    await openNew()
    check('重开后保留已确定的自定义尺寸和参考图', await until(`document.querySelector('.np-srow')?.textContent.includes('160×80') && !!document.querySelector('.np-rf img')`, 2000))
    check('合法的自定义尺寸可直接加入对话', await until(`!document.querySelector('.ddp-newsheet .start').disabled`, 2000))
    await startNew()
    const placed = await until(`(${composerText}).includes('〔新设计〕') && document.activeElement?.matches('[data-lexical-editor="true"]')`, 5000)
    await sleep(350)
    const newNotice = `document.querySelector('.dd-msg[role=status]')?.innerText.trim() === '已加入对话'`
    check('分栏点开始只插入配置，提示已加入对话，焦点在左侧',
      placed && calls() === before && await page(`${newNotice} && !document.querySelector('.ddp-newsheet,.ddp-home') && (${composerText}).includes('嵌入式屏幕，160×80，让 AI 挑')`) &&
      (!chipDsh || (await chipLabel('template')) === '新设计：嵌入式屏幕，160×80，让 AI 挑'))
    check('开始后新设计草稿包含参考图路径，尚未发送', calls() === before && /reference.*\.png/.test(await page(composerText)))
    await chrome.cdp('Input.insertText', { text: 'SPLIT-CHAT-TEST' }, sessionId)
    await enter()
    for (let n = 0; n < 40 && !splitChatMessage; n++) await sleep(150)
    check('左侧手动发送后模型收到新设计配置和补充文字', /〔新设计〕/.test(splitChatMessage) && splitChatMessage.includes('SPLIT-CHAT-TEST'))
    check('从宿主右栏进入全屏', await setFullPane(true))
    check('左侧输入框不可见时浮出对话条', await until(`!!document.querySelector('${floating}')`, 4000))
    const beforeFull = calls()
    await openNew()
    await startNew()
    check('全屏点开始提示已加入对话，焦点在小对话条', await until(`${newNotice} && document.activeElement.matches('${floating} input')`, 2000) && calls() === beforeFull)
    const nAfter1 = await page(`document.querySelectorAll('${floating} .attachment').length`)
    await openNew()
    await startNew()
    const nAfter2 = await page(`document.querySelectorAll('${floating} .attachment').length`)
    await until(`document.querySelectorAll('${floating} .attachment').length === 2`, 3000)
    if (nAfter2 !== 2) console.log('全屏标签计数', JSON.stringify({ nAfter1, nAfter2, now: await page(`document.querySelectorAll('${floating} .attachment').length`) }))
    await page(`document.querySelector('${floating} .attachment')?.click()`)
    const queued = await until(`document.querySelectorAll('${floating} .attachment').length === 1 && !(${composerText}).includes('〔新设计〕')`, 3000)
    check('全屏可连续加标签、移除一个，发送前左侧草稿仍为空', queued, JSON.stringify({ n: await page(`document.querySelectorAll('${floating} .attachment').length`), left: (await page(composerText)).slice(-80) }))
    await until(`!document.querySelector('.ddp-home') && !!document.querySelector('${floating}:not(.home)')`, 5000)
    await page(`document.querySelector('${floating} input').focus()`)
    await chrome.cdp('Input.insertText', { text: '给招牌卡片加上收藏按钮' }, sessionId)
    await page(`document.querySelectorAll('.dd-msg .dd-x').forEach(b => b.click())`)
    await sleep(360)
    await shot('step4-full-canvas')
    if (ONLY_POLISH) {
      const wasDark = await page(`document.body.hasAttribute('data-ds-dark-theme')`)
      await page(`document.body.removeAttribute('data-ds-dark-theme')`)
      await sleep(450)
      await shot('step4-full-canvas-light')
      await chrome.cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false }, sessionId)
      await sleep(600)
      const fits = await page(`(() => {
        const form = document.querySelector('${floating}')
        const field = form?.querySelector('input')?.getBoundingClientRect()
        const send = form?.querySelector('.send')?.getBoundingClientRect()
        const dock = document.querySelector('.ddp-dock')?.getBoundingClientRect()
        const r = form?.getBoundingClientRect()
        return !!r && r.left >= 0 && r.right <= innerWidth && field.width >= 70 && send.right <= r.right && r.bottom <= dock.top
      })()`)
      check('390px 全屏时能输入、移除标签和发送，对话条不盖住工具坞', fits, JSON.stringify(await page(`(() => { const form = document.querySelector('${floating}'); const r = form?.getBoundingClientRect(); const dock = document.querySelector('.ddp-dock')?.getBoundingClientRect(); return r ? { l: r.left, r: r.right, b: r.bottom, iw: innerWidth, dockTop: dock && dock.top, fw: form.querySelector('input')?.getBoundingClientRect().width } : 'no form' })()`)))
      await shot('step4-narrow-canvas')
      await chrome.cdp('Emulation.clearDeviceMetricsOverride', {}, sessionId)
      if (wasDark) await page(`document.body.setAttribute('data-ds-dark-theme', '')`)
      await sleep(350)
    }
    const clear = await page(`document.querySelector('${floating}').getBoundingClientRect().bottom <= document.querySelector('.ddp-dock').getBoundingClientRect().top`)
    await page(`document.querySelector('${floating} .send').click()`)
    for (let n = 0; n < 45 && !fullChatMessages.length; n++) await sleep(200)
    check('全屏画布的发送键将剩余标签和补充文字交给模型一次，对话条与工具坞互不遮挡', clear && fullChatMessages.length === 1 && (fullChatMessages[0].match(/〔新设计〕/g) || []).length === 1, fullChatMessages[0]?.slice(0, 200))
    check('从宿主右栏退出全屏', await setFullPane(false))
    check('恢复分栏时浮动条收起', await until(`!document.querySelector('${floating}')`, 3000))
    await until("!!document.querySelector('.ddp-dock .dd-cmd:not(.run)') && !document.querySelector('.ddp-busy')", 5000)
    const noCommand = await page(palRows('给标题换个颜色 XYZ'))
    if (noCommand === null) console.log('画布搜索异常', chrome.events.filter(m => m.method === 'Runtime.exceptionThrown' || m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error').slice(-3).map(m => String(m.params.exceptionDetails?.exception?.description || m.params.args?.map(a => a.description || a.value).join(' ')).split('\n')[0]))
    check('画布搜索不匹配时没有发送给模型的选项', Array.isArray(noCommand) && noCommand.length === 0, JSON.stringify(noCommand))
    if (ONLY_POLISH) {
      const editor = '[data-lexical-editor="true"]'
      await page(`document.querySelector('${editor}').style.visibility = 'hidden'`)
      await until(`!!document.querySelector('${floating} input')`, 4000)
      await page(`document.querySelector('${floating} input').focus()`)
      await chrome.cdp('Input.insertText', { text: '这句留在草稿' }, sessionId)
      const count = calls()
      await page(`document.querySelector('${editor}').style.removeProperty('visibility')`)
      check('单独隐藏输入框也能唤出对话条，恢复后待发文字回到左侧且没有发送', await until(`!document.querySelector('${floating}') && (${composerText}).includes('这句留在草稿')`, 3000) && calls() === count)
    }
  }
  // ⑭ 调样式「各屏一起改」（#28）：按钮的样式在共用的 app.css 里 → 面板默认勾「各屏一起改」，保存写进 app.css 的 .pill（两屏一起变）；
  // 然后发一句话 → 模型这一步的请求里带着插件补的通知（改了什么、先重读文件），对话里显示一行
  // design：在设计模式的新会话里再来一次（换个颜色），看通知在设计模式里也到得了模型
  const tuneCheck = async (design = false) => {
    const tag = design ? '设计模式' : '#28'
    const color = design ? '#2a9d8f' : '#e8843c'
    const rgb = design ? 'rgb(42, 157, 143)' : 'rgb(232, 132, 60)'
    const word = design ? 'TUNE-DESIGN' : 'TUNE-PORT'
    const got = () => (design ? tuneDesign : tunePort)
    if (!design || !fs.existsSync(TUNE)) { // --mode-only 时没先跑标准模式那段，这里补建
      fs.mkdirSync(TUNE, { recursive: true })
      fs.writeFileSync(path.join(TUNE, 'app.css'), 'body{margin:0;font:16px sans-serif}\n.pill {\n  display: inline-block;\n  padding: 8px 14px;\n  border-radius: 999px;\n  background: #3366ff;\n  color: #fff;\n}\n')
      const scr = (t) => `<!doctype html><html><head><meta charset="utf-8"><title>${t}</title><meta name="dsh-design" content="app"><link rel="stylesheet" href="app.css"></head><body><main><h1>${t}</h1><a class="pill" href="#">按住说话</a></main></body></html>`
      fs.writeFileSync(path.join(TUNE, 'a.html'), scr('遥控'))
      fs.writeFileSync(path.join(TUNE, 'b.html'), scr('说话中'))
    }
    await say('OPEN-TUNE 打开')
    const up = await until(`!!document.querySelector('iframe.ddp-frame[src*="a.html"]') && !!document.querySelector('iframe.ddp-frame[src*="b.html"]')`, 30000)
    if (!check(`调样式（${tag}）：打开两屏的设计`, up, await page(`[...document.querySelectorAll('iframe.ddp-frame')].map((f) => f.getAttribute('src')).join(' ')`))) return
    // 上一步停在首页：回到设计
    // 开过别的会话时页面里还留着那个会话藏起来的设计台：只认看得见的（V）
    const V = (js) => `(() => { const V = (sel) => [...document.querySelectorAll(sel)].find((x) => x.getClientRects().length) || null; return ${js} })()`
    await page(V(`(V('.dd-navt[data-tab=canvas]') || { click() {} }).click(), 1`))
    await until(V(`!V('.ddp-home')`), 5000)
    await sleep(1500)
    await page(palTool('元素样式'))
    await until(V(`!!V('.ddp-style')`), 5000)
    await sleep(500)
    await clickIn('a.html', 'a.pill')
    await until(V(`(V('.ddp-style .dd-sh .sub')?.title || '').startsWith('a.pill')`), 5000)
    const setBg = await page(`(() => {
      const row = [...document.querySelectorAll('.ddp-style .dd-f')].find((x) => x.getClientRects().length && x.querySelector('.lbl>span')?.textContent === '背景')
      const inp = row && row.querySelector('input[type=color]')
      if (!inp) return false
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(inp, '${color}')
      inp.dispatchEvent(new Event('input', { bubbles: true }))
      return true
    })()`)
    // 默认勾不勾要等服务端核对完各屏（sharecheck）：等到勾上，等不到就照实拿现在的
    await until(V(`/^各屏同类/.test(V('.ddp-style .dd-seg [aria-checked="true"]')?.textContent || '')`), 5000)
    const share = await until(V(`((g, n) => g && { text: g.innerText + ' / ' + (n ? n.title || n.textContent : ''), on: /^各屏同类/.test(g.querySelector('[aria-checked="true"]')?.textContent || '') })(V('.ddp-style .dd-seg'), V('.ddp-style footer .note'))`), 3000)
    if (!setBg || !share) {
      await shot(`14-tune-fail-${design ? 'design' : 'std'}`)
      console.log('  （调样式面板：' + JSON.stringify(await page(V(`({ style: (V('.ddp-style') || {}).innerText || '没有面板', who: (V('.ddp-style .dd-sh .sub') || {}).title || '', frames: [...document.querySelectorAll('iframe.ddp-frame')].map((f) => f.className + ' ' + f.getAttribute('src')).join(' | '), home: !!V('.ddp-home') })`))) + '）')
    }
    check(`调样式（${tag}）：样式来自共用的 app.css → 面板有「各屏同类」、默认选中、写着 app.css 的 .pill`, setBg && share && share.on && /各屏同类（本屏 1 处）/.test(share.text) && /app\.css/.test(share.text) && /\.pill/.test(share.text), JSON.stringify({ setBg, share }))
    if (!design) await shot('14-tune-share')
    await page(V(`V('.ddp-style footer .go').click()`))
    const cssOk = await waitFor(() => fs.readFileSync(path.join(TUNE, 'app.css'), 'utf8').includes(`background: ${color};`), 8000)
    const toast = await until(`/已写进 app\.css 的 \.pill/.test(document.body.innerText)`, 5000)
    check(`调样式（${tag}）：保存 → 写进 app.css 的 .pill，两屏的 HTML 都没加行内 style，提示「各屏一起变」`, cssOk && toast && !/style=/.test(fs.readFileSync(path.join(TUNE, 'a.html'), 'utf8')) && !/style=/.test(fs.readFileSync(path.join(TUNE, 'b.html'), 'utf8')), fs.readFileSync(path.join(TUNE, 'app.css'), 'utf8'))
    await sleep(2500) // 文件变了，两屏在后台换一帧
    const bBg = await inPage(`document.querySelector('iframe.ddp-frame[src*="b.html"]')`, `getComputedStyle(document.querySelector('a.pill')).backgroundColor`)
    check(`调样式（${tag}）：没点的那一屏也跟着变了`, bBg === rgb, String(bBg))
    await page(palTool('元素样式'))
    await sleep(300)
    await say(`${word} 把设计做进项目里`)
    const req = await waitFor(() => got(), 20000)
    const r = req || ''
    check(`手改通知（${tag}）：模型这一步的请求里有插件补的通知：改了 app.css 的 .pill、先重读文件`, r.includes('〔设计工作台〕') && r.includes('app.css 的 .pill 规则') && r.includes(color) && r.includes('先重新读'), r ? r.slice(Math.max(0, r.indexOf('〔设计工作台〕') - 20), r.indexOf('〔设计工作台〕') + 600) : '没收到')
    const messages = JSON.parse(r || '{}').messages || []
    const note = messages.flatMap(m => typeof m.content==='string' ? [m.content] : (m.content || []).map(block=>block.text || ''))
      .filter(body=>body.includes('用户自己在右侧设计工作台里改了设计')).at(-1) || ''
    const count = (note.match(/^\s*- /gm) || []).length
    const summary = '用户在设计工作台里手改了 '+count+' 处'
    const row = count && await until("([...document.querySelectorAll('body *')].find(e=>!e.closest('.ddp') && !e.children.length && e.getClientRects().length && e.textContent.includes("+JSON.stringify(summary)+"))?.textContent)",10000)
    // 通知在对话里那一步显示成一行：DSH 0.2.2 起才有（0.2.1 模型照样收到，界面不显示）
    if (/^0\.([01]\.|2\.[01]\b)/.test(dshVersion)) console.log(`  （DSH ${dshVersion} 不显示通知那一行：${row ? '这次显示了' : '没显示'}）`)
    else check(`手改通知（${tag}）：对话里显示与当前设计未读条数一致的通知`, !!row, '预期 '+summary+'，'+await page(`document.body.innerText.slice(-600)`))
    await shot(design ? '14-tune-notice-design' : '14-tune-notice')
  }

  // ⑮ 屏多（#29）：70 屏的设计，右侧栏只显示最新的 60 屏；导出 PDF / 整套 HTML 要 70 屏都在，截图时说到第几屏，
  // 收起来的那屏（s01）和显示的那屏（s70）互相跳的链接 PDF 里也能点
  const bigCheck = async () => {
    fs.mkdirSync(BIG, { recursive: true })
    const pad = (i) => String(i).padStart(String(BIG_N).length, '0')
    const last = `s${pad(BIG_N)}.html`
    fs.writeFileSync(path.join(BIG, 'app.css'), 'body{margin:0;font:16px sans-serif}main{height:667px;box-sizing:border-box;padding:24px;overflow:hidden}h1{margin:0 0 12px}.r{display:flex;gap:8px;align-items:center;padding:6px 0;border-bottom:1px solid #0001}.r i{width:20px;height:20px;border-radius:6px;background:#e8843c}\n')
    for (let i = 1; i <= BIG_N; i++) {
      const link = i === 1 ? `<a href="${last}">去最后一屏</a>` : i === BIG_N ? `<a href="s${pad(1)}.html">回第一屏</a>` : ''
      const rows = Array.from({ length: 14 }, (_, j) => `<div class="r"><i></i><span>第 ${i} 屏 · 第 ${j + 1} 行 遥控按钮</span></div>`).join('')
      fs.writeFileSync(path.join(BIG, `s${pad(i)}.html`), `<!doctype html><html><head><meta charset="utf-8"><title>第${i}屏</title><meta name="dsh-design" content="app 375x667"><link rel="stylesheet" href="app.css"></head><body><main style="background:hsl(${i * 5 % 360},60%,92%)"><h1>第${i}屏</h1>${link}${rows}</main></body></html>`)
    }
    await say('OPEN-BIG 打开')
    const up = await until(`!!document.querySelector('iframe.ddp-frame[src*="${last}"]')`, 30000)
    if (!check(`屏多（#29）：打开 ${BIG_N} 屏的设计`, up)) return
    await page(`(document.querySelector('.dd-navt[data-tab=canvas]') || { click() {} }).click(), 1`)
    await until(`!document.querySelector('.ddp-home')`, 5000)
    await sleep(3000)
    const files = (ext) => (fs.existsSync(path.join(BIG, 'exports')) ? fs.readdirSync(path.join(BIG, 'exports')) : []).filter((x) => x.endsWith('.' + ext))
    const run = async (kind, ext, ms) => {
      // PDF 走命令面板（和原来的菜单一样先预检）；整套 HTML 在「分享 → HTML 演示」
      if (kind === 'html') await page(exportJs('html'))
      else await page(palJs('导出 PDF'))
      const end = Date.now() + ms
      const toasts = new Set()
      let xo = ''
      while (Date.now() < end && !files(ext).length) {
        toasts.add(await page(`(document.querySelector('.ddp-toast') || {}).innerText || ''`).catch(() => ''))
        // 预检拦下来了（有内容被裁）：不会导出，别干等
        if ((xo = await page(`(document.querySelector('.dd-sheet[data-sheet="export"] .ddp-xo') || {}).innerText || ''`).catch(() => ''))) break
        await sleep(400)
      }
      return { f: files(ext)[0] ? path.join(BIG, 'exports', files(ext)[0]) : '', toasts: [...toasts].filter(Boolean), xo }
    }
    const t0 = Date.now()
    const pdf = await run('pdf', 'pdf', 300000 + BIG_N * 3000)
    const s = pdf.f ? fs.readFileSync(pdf.f, 'latin1') : ''
    const pages = (s.match(/\/Type \/Page\b/g) || []).length
    check(`屏多（#29）：导出 PDF 是 ${BIG_N} 页（收起来的 ${BIG_N - 60} 屏也在），截图时说到第几屏`, pages === BIG_N && pdf.toasts.some((x) => new RegExp(`正在截图 \\d+/${BIG_N}`).test(x)), JSON.stringify({ pages, secs: Math.round((Date.now() - t0) / 1000), toasts: pdf.toasts.slice(-4), xo: pdf.xo.slice(0, 300) }))
    console.log(`  （${BIG_N} 屏导出 PDF 用了 ${Math.round((Date.now() - t0) / 1000)} 秒，${pdf.f ? Math.round(fs.statSync(pdf.f).size / 1048576) : 0} MB）`)
    check(`屏多（#29）：收起来的第 1 屏和第 ${BIG_N} 屏互相跳的链接，PDF 里都能点`, (s.match(/\/Subtype \/Link /g) || []).length === 2, `${(s.match(/\/Subtype \/Link /g) || []).length} 个链接`)
    await shot('15-big-pdf')
    await sleep(500)
    const t1 = Date.now()
    const html = await run('html', 'html', 60000 + BIG_N * 300)
    const hs = html.f ? fs.readFileSync(html.f, 'utf8') : ''
    check(`屏多（#29）：整套 HTML 演示 ${BIG_N} 屏都在`, hs.includes(`id="ddp-s-${BIG_N - 1}"`) && !hs.includes(`id="ddp-s-${BIG_N}"`) && hs.includes('第1屏'), `${hs.length} 字`)
    console.log(`  （整套 HTML 用了 ${Math.round((Date.now() - t1) / 1000)} 秒，${Math.round(hs.length / 1048576)} MB）`)
  }

  // ⑬ 设计模式：会话顶上的模式切到「设计模式」，模型拿得到设计台的工具（整组起来了）；
  // 有 Office 的 DSH（0.2.2-rc.2 起）还要：加载 office 技能后有 Office 工具、技能目录里有 DSH 自带的 dsh-doc
  // 设计专用模型（#68）：在真界面里打开开关、选另一家，看请求真的发去那家；普通对话照旧
  const modelCheck = async () => {
    const label = (re) => `[...document.querySelectorAll('button, [role="button"], [role="menuitem"], [role="menuitemradio"], [role="option"]')].filter((x) => x.getClientRects().length && ${re}.test((x.textContent || '').trim()))`
    const fresh = async (design) => {
      await until(`(() => { const b = ${label('/^(新会话|New (session|chat))/i')}[0]; if (!b) return false; b.click(); return true })()`, 10000)
      await until(`${label('/^(标准模式|设计模式|Standard|Design)/i')}.length > 0`, 10000)
      await sleep(600)
      const want = design ? '设计模式|Design' : '标准模式|Standard', other = design ? '标准模式|Standard' : '设计模式|Design'
      if (await page(`${label(`/^(${want})/i`)}.length > 0`)) return true
      await until(`(() => { const b = ${label(`/^(${other})/i`)}[0]; if (!b) return false; b.click(); return true })()`, 10000)
      await until(`(() => { const i = ${label(`/^(${want})/`)}.pop(); if (!i) return false; i.click(); return true })()`, 5000)
      return until(`${label(`/^(${want})/i`)}.length > 0 && ${label(`/^(${other})/i`)}.length === 0`, 5000)
    }
    /** 说一句，回：这一轮的请求发去了哪（路径 + 模型名） */
    const asked = async (text) => {
      const n = llmLog.length
      await say(text)
      const turn = () => llmLog.slice(n).filter((x) => x.agent)
      for (let i = 0; i < 80 && !turn().length; i++) await sleep(250)
      await sleep(1500)
      return turn().map((x) => (x.path.startsWith('/mine') ? 'mine:' : 'deepseek:') + x.model)
    }
    const mine = (r) => r.length > 0 && r.every((x) => x === 'mine:mine-big'), own = (r) => r.length > 0 && r.every((x) => x.startsWith('deepseek:'))
    const dialog = "document.querySelector('.dd-confirm.dd-browser[open]')"
    const openDialog = async () => {
      if (!await page("[...document.querySelectorAll('.ddp')].some((x) => x.getBoundingClientRect().width > 100)")) await page("document.querySelector('.ddp-head').click()")
      await until("!!document.querySelector('.ddp-home, .ddp-page.current')", 15000)
      await sleep(1200) // 侧栏滑出来要一会儿
      await until("(() => { const b = [...document.querySelectorAll('.ddp button[aria-haspopup=menu]')].find((x) => x.getClientRects().length && x.closest('.dd-top')); if (!b) return false; b.click(); return true })()", 5000)
      await until("(() => { const b = [...document.querySelectorAll('.ddp [role=menuitem]')].find((x) => /设计专用模型/.test(x.textContent)); if (!b) return false; b.click(); return true })()", 5000)
      return until(`!!${dialog}?.querySelector('select')`, 8000)
    }
    const first = await asked('EMPTY-HOME')
    check('没开时：普通对话走 DSH 原来的模型', own(first), first.join())
    if (!check('「＋」菜单里能打开「设计专用模型」，模型清单读得到', await openDialog(), await page("document.querySelector('.ddp-page.current, .ddp')?.innerText.slice(0, 300)"))) return
    await sleep(400)
    await shot('model-1-off', await page(pane))
    check('默认关着，里面有自己加的那家', await page(`${dialog}.querySelector('[role=switch]').getAttribute('aria-checked') === 'false' && ${dialog}.querySelector('select').disabled && !!${dialog}.querySelector('optgroup[label="My API"]')`))
    await page(`${dialog}.querySelector('[role=switch]').click()`)
    await sleep(300)
    await page(`(() => { const s = ${dialog}.querySelector('select'), o = [...s.options].find((x) => x.textContent === 'Mine Big'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, o.value); s.dispatchEvent(new Event('change', { bubbles: true })) })()`)
    const told = await until(`${dialog}.querySelector('.br-msg')?.textContent || ''`, 8000)
    check('选好就生效，说清楚新开的设计对话会用它', /Mine Big/.test(told || ''), told)
    await shot('model-2-on', await page(pane))
    await page(`[...${dialog}.querySelectorAll('button')].find((x) => x.textContent === '关闭').click()`)
    await sleep(500)
    const same = await asked('EMPTY-HOME 再来一句')
    check('打开后：已经聊过的普通对话不变', own(same), same.join())
    check('新开一个设计模式的对话', await fresh(true))
    check('还没发话，输入框旁已经显示换好的模型', await until("document.body.innerText.includes('Mine Big')", 8000))
    await shot('model-3-design-chat')
    const des = await asked('EMPTY-HOME 做设计')
    check('设计模式的对话：请求真的发去了自己的 API', mine(des), des.join())
    await fresh(false)
    const plain = await asked('EMPTY-HOME 写代码')
    check('标准模式的新对话：照旧走原来的模型，DSH 的默认没被改掉', own(plain), plain.join())
    const flip = () => page("document.querySelector('.ddp-ctog').click()")
    const was = await page("document.querySelector('.ddp-ctog')?.getAttribute('aria-pressed')")
    if (was === 'true') { await flip(); await sleep(1200) }
    await flip()
    await sleep(1500)
    const turned = await asked('EMPTY-HOME 手动打开')
    check('手动打开「设计台」开关：这个对话换过去', mine(turned), turned.join())
    await flip()
    await sleep(1500)
    const back = await asked('EMPTY-HOME 关掉')
    check('关掉「设计台」开关：换回原来的', own(back), back.join())
    // 普通对话里放设计草稿：界面也是带着 draft 这样打开的
    // 对话编号不在地址栏里：看设计台自己的请求带的是哪个
    await page(`(() => { const real = window.fetch; window.fetch = (u, o) => { const m = /[?&]session=([^&]+)/.exec(String(u?.url || u)); if (m) window.__sid = decodeURIComponent(m[1]); return real(u, o) } })()`)
    const sid = await until('window.__sid', 15000)
    const drafted = await page(`fetch('/dsh-design-studio/api/toggle', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ session: ${JSON.stringify(sid)}, enabled: true, draft: true }) }).then((r) => r.status)`)
    const waiting = await asked('EMPTY-HOME 草稿还没开始做')
    check('普通对话里放了设计草稿：还没开始做设计，不换', drafted === 200 && own(waiting), sid + ' ' + drafted + ' ' + waiting.join())
    const off = await asked('MODE-PROBE 别的技能')
    check('加载的是别的技能：还是不换', own(off), off.join())
    const began = await asked('LOAD-DESIGN')
    // 换之前要先问这个模型还能不能用：假模型回得比这还快时，要到再下一步才换上
    const going = await asked('EMPTY-HOME 接着做')
    check('AI 真的加载了设计技能：接着就换过去', began[0]?.startsWith('deepseek:') && mine(going), began.join() + ' / ' + going.join())
    // 从这个对话分一个出来：带着同一个模型，关掉时也换得回去
    const forked = await until(`(() => { const b = [...document.querySelectorAll('button, [role="button"]')].filter((x) => x.getClientRects().length && /分支|分叉|Fork|Branch/i.test((x.getAttribute('aria-label') || '') + (x.title || '') + x.textContent)).pop(); if (!b) return false; b.click(); return true })()`, 5000)
    await sleep(2500)
    const sid2 = await until(`window.__sid !== ${JSON.stringify(sid)} && window.__sid`, 15000)
    check('分出来一个新对话', forked && !!sid2, String(sid2))
    const branch = await asked('EMPTY-HOME 分支')
    check('分出来的对话：带着自己的 API', mine(branch), branch.join())
    // 别的 DSH 窗口关掉了它：这边从下一句起换回原来的
    const conf = fs.readdirSync(HOME, { recursive: true }).map((f) => path.join(HOME, f)).find((f) => f.endsWith('dsh-design-studio-model.json'))
    const edit = (next) => { const c = JSON.parse(fs.readFileSync(conf, 'utf8')); fs.writeFileSync(conf, JSON.stringify({ ...c, ...next, rev: c.rev + 1 })) }
    edit({ on: false })
    const other = await asked('EMPTY-HOME 别处关掉了')
    check('别的窗口关掉后：分出来的对话下一句就换回原来的', own(other), other.join())
    // 上次选的下架了：打开开关不会卡死，能直接换一个
    edit({ pick: { provider: 'mine', model: 'gone' } })
    await openDialog()
    await page(`${dialog}.querySelector('[role=switch]').click()`)
    await sleep(800)
    check('上次选的用不了了：打开开关后能直接换一个', await page(`!${dialog}.querySelector('select').disabled && /gone/.test(${dialog}.querySelector('.br-msg.err')?.textContent || '')`), await page(`${dialog}.innerText`))
    await shot('model-4-gone', await page(pane))
    await page(`(() => { const s = ${dialog}.querySelector('select'), o = [...s.options].find((x) => x.textContent === 'Mine Big'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, o.value); s.dispatchEvent(new Event('change', { bubbles: true })) })()`)
    check('换一个就存好了', await until(`/Mine Big/.test(${dialog}.querySelector('.br-msg.ok')?.textContent || '')`, 8000), await page(`${dialog}.innerText`))
    await page(`${dialog}.querySelector('[role=switch]').click()`)
    const closed = await until(`/已关闭/.test(${dialog}.querySelector('.br-msg.ok')?.textContent || '') && ${dialog}.querySelector('.br-msg.ok').textContent`, 8000)
    check('关掉时说清楚这个对话现在用哪个', /现在用/.test(closed || '') && !/Mine Big/.test(closed || ''), closed)
    await shot('model-5-closed', await page(pane))
    await page(`[...${dialog}.querySelectorAll('button')].find((x) => x.textContent === '关闭').click()`)
    await sleep(500)
    await openDialog()
    await page(`[...${dialog}.querySelectorAll('button')].find((x) => /添加自己的 API/.test(x.textContent)).click()`)
    await sleep(1500)
    check('「添加自己的 API」直接打开 DSH 的模型设置', await until("[...document.querySelectorAll('[role=dialog], dialog[open]')].some((x) => /My API/.test(x.textContent))", 5000), await page("document.body.innerText.slice(-400)"))
    await shot('model-6-settings')
  }
  const modeCheck = async () => {
    const probe = async (tag) => {
      const n = probes.length
      await say(`MODE-PROBE ${tag}`)
      for (let i = 0; i < 120 && !(probes[n] && (probes[n].after || probes[n].noSkill)); i++) await sleep(250)
      // 加载技能后新增的工具，DSH 从下一轮才放进请求：再说一句
      if (probes[n]) { await sleep(1500); await say('MODE-NEXT 接着'); for (let i = 0; i < 80 && !probes[n].next; i++) await sleep(250) }
      return probes[n] || null
    }
    // 只看加载技能之后「下一轮」的工具：那时该在的都得在（不和加载那一轮的合在一起算）
    const officeOf = (p) => ((p && p.next) || []).filter((t) => /^office_/.test(t)).sort()
    const done = (p) => !!p && !p.noSkill && !!p.after && !!p.next // 探完了：有 skill 工具、加载技能回来了、下一轮也问到了
    const brief = (p) => JSON.stringify(p && { n: p.tools.length, doc: p.doc, office: officeOf(p), done: done(p), noSkill: !!p.noSkill, result: p.after && p.after.result })
    // 先在标准模式（这个会话）问一次，当作「应该是什么样」
    const std = await probe('standard')
    const label = (re) => `[...document.querySelectorAll('button, [role="button"], [role="menuitem"], [role="menuitemradio"], [role="option"]')].filter((x) => x.getClientRects().length && ${re}.test((x.textContent || '').trim()))`
    // 发过话的会话不能换模式：开个新会话再切
    await until(`(() => { const b = ${label('/^(新会话|New (session|chat))/i')}[0]; if (!b) return false; b.click(); return true })()`, 10000)
    await until(`!document.querySelector('[data-message-id], .conversation-turn') || ${label('/^(标准模式|Standard)/i')}.length > 0`, 10000)
    const opened = await until(`(() => { const b = ${label('/^(标准模式|Standard)/i')}[0]; if (!b) return false; b.click(); return true })()`, 10000)
    const picked = opened && await until(`(() => { const i = ${label('/^(设计模式|Design)/')}.pop(); if (!i) return false; i.click(); return true })()`, 5000)
    const now = await until(`${label('/^(设计模式|Design mode)$/i')}.length > 0 && ${label('/^(标准模式|Standard)/i')}.length === 0`, 5000)
    if (!check('会话顶上的模式切到「设计模式」', opened && picked && now, JSON.stringify({ opened, picked, now, btns: await page(`[...document.querySelectorAll('button, [role="button"], [role^="menuitem"], [role="option"]')].filter((x) => x.getClientRects().length).map((x) => (x.textContent || '').trim()).filter(Boolean).slice(0, 40)`) }))) return
    await shot('12-design-mode')
    const des = await probe('design')
    console.log(`  （标准 ${brief(std)}）\n  （设计 ${brief(des)}）`)
    const t = (des && des.tools) || []
    check('设计模式：模型拿得到设计台的工具（整组起来了）', ['preview_page', 'check_design', 'look_design', 'skill'].every((x) => t.includes(x)), brief(des))
    // 这版 DSH 带不带 Office（0.2.2-rc.2 起）：带的话两边都必须有三个 Office 工具和 dsh-doc，不能「两边都没有」也算一样
    const hasOffice = fs.existsSync(path.join(cliDir, '..', 'dsh-tool-office'))
    const hasDoc = fs.existsSync(path.join(cliDir, '..', 'dsh-agent-preset', 'skills', 'dsh-doc'))
    const want = JSON.stringify(hasOffice ? ['office_convert', 'office_recalculate', 'office_render'] : [])
    const why = `标准 ${brief(std)}；设计 ${brief(des)}`
    check('设计模式：标准模式和设计模式都探完了（没超时）', done(std) && done(des), why)
    check(`设计模式：Office 工具和标准模式一样（这版 DSH ${hasOffice ? '有' : '没有'} Office）`, JSON.stringify(officeOf(std)) === want && JSON.stringify(officeOf(des)) === want, why)
    check(`设计模式：DSH 自带的技能（dsh-doc）和标准模式一样（这版 DSH ${hasDoc ? '有' : '没有'}）`, !!std && !!des && std.doc === hasDoc && des.doc === hasDoc, why)
    // #28 的通知在设计模式的会话里也要到得了模型（设计台本体挂在最外层，不在设计模式那组里）
    await tuneCheck(true)
  }
  // 公网链接开着时在左边栏归档这个会话：链接马上失效（插件听 DSH 的归档事件）。要真通道，E2E_REAL_TUNNEL=1 才跑
  const archiveCheck = async () => {
    const sid = await page(`(() => { const n = performance.getEntriesByType('resource').map((e) => e.name).filter((x) => /\\/dsh-design-studio\\/api\\/state\\?/.test(x)).pop(); return n ? new URL(n).searchParams.get('session') : '' })()`)
    if (!check('归档：拿到当前会话', !!sid, sid)) return
    const api = (name, body) => page(`fetch('/dsh-design-studio/api/${name}', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: ${JSON.stringify(JSON.stringify(body))} }).then((r) => r.json())`)
    const screens = fs.readdirSync(DESIGN).filter((f) => f.endsWith('.html')).sort().slice(0, 3).map((key) => ({ key, label: key }))
    await api('open', { session: sid, target: path.join(DESIGN, screens[0].key) })
    const st = await api('pubshare', { session: sid, on: true, target: `file|${DESIGN}`, title: 'archive', kind: 'app', w: 390, h: 844, screens })
    let link = ''
    for (let i = 0; i < 90 && !link; i++) { const x = await api('pubshare', { session: sid, peek: true }); if (x.on && x.state === 'ready') link = x.url; else await sleep(1000) }
    if (!check('归档：先开一条真公网链接', /trycloudflare\.com\//.test(link), JSON.stringify(st))) return
    let ok = 0
    for (let i = 0; i < 10 && ok !== 200; i++) { ok = await fetch(link).then((r) => r.status).catch(() => 0); if (ok !== 200) await sleep(1500) }
    check('归档：链接先是打得开的', ok === 200, String(ok))
    // 左边栏这个会话那一行的「归档」按钮（悬停才显示，直接点）：从带着会话 id 的元素往上找到有归档按钮的那一行
    const clicked = await page(`(() => {
      const sid = ${JSON.stringify(sid)}
      const marks = [...document.querySelectorAll('*')].filter((e) => !e.closest('.ddp') && [...e.attributes].some((a) => a.value.includes(sid)))
      for (const m of marks) {
        for (let e = m; e && e !== document.body; e = e.parentElement) {
          const b = [...e.querySelectorAll('button[aria-label]')].filter((x) => /归档|Archive/i.test(x.getAttribute('aria-label')) && !/取消|Unarchive/i.test(x.getAttribute('aria-label')))
          if (b.length === 1) { b[0].click(); return b[0].getAttribute('aria-label') }
          if (b.length > 1) break
        }
      }
      return 'marks=' + marks.length + ' btns=' + [...document.querySelectorAll('button[aria-label]')].map((x) => x.getAttribute('aria-label')).filter((l) => /归档|Archive/i.test(l)).join('|')
    })()`)
    // 会话还有活儿在跑时 DSH 会先问一句：点确认
    await sleep(800)
    await page(`(() => { const d = document.querySelector('[role=dialog], [role=alertdialog]'); const b = d && [...d.querySelectorAll('button')].filter((x) => /归档|Archive|停止|Stop/i.test(x.textContent)).pop(); if (b) b.click(); return !!b })()`)
    let after = 200
    for (let i = 0; i < 8 && after === 200; i++) { await sleep(1000); after = await fetch(link).then((r) => r.status).catch(() => 0) }
    const peek = await api('pubshare', { session: sid, peek: true })
    // 点的得是「归档」按钮；关掉的原因不能是「换了设计 / 到点 / 断了」（归档走的是 stop，不留原因）
    check('归档会话：公网链接马上失效、插件里也关了', /^(归档|Archive)/i.test(clicked || '') && after !== 200 && !peek.on && !peek.ended && !peek.error, JSON.stringify({ clicked, after, peek: { on: peek.on, ended: peek.ended, error: peek.error } }))
    console.log(`  （归档点的是：${clicked}）`)
    await shot('13-archived')
  }
  const round4 = () => round4Checks({ dir:path.join(tmp,'work','device-review'), html:HOME_GOOD, tokens:fs.readFileSync(path.join(DESIGN,'tokens.css'),'utf8'),
    page, until, clickElement, pressKey, palTool, full:setFullPane, check, shot, pane, sleep,
    clipboard:origin=>chrome.cdp('Browser.grantPermissions',{origin,permissions:['clipboardReadWrite','clipboardSanitizedWrite']}) })
  const englishHistoryCheck = async () => {
    const dir = path.join(tmp,'work','english-history')
    fs.mkdirSync(dir,{recursive:true})
    for (const file of ['home','detail']) fs.writeFileSync(path.join(dir,file+'.html'),'<meta name="dsh-design" content="app 390x844"><h1>'+file+'</h1>')
    const endpoint = await page("performance.getEntriesByType('resource').map(x=>x.name).filter(x=>x.includes('/api/state?session=')).at(-1)")
    const session = new URL(endpoint).searchParams.get('session')
    await page("fetch('/dsh-design-studio/api/open',{method:'POST',headers:{'Content-Type':'application/json'},body:"+JSON.stringify(JSON.stringify({session,target:dir}))+"}).then(r=>r.json())")
    await until("document.querySelector('.dd-pj b')?.textContent==='english-history' && document.querySelectorAll('.ddp-cell iframe.cur').length===2",8000)
    const click = sel => clickElement('document.querySelector('+JSON.stringify(sel)+')')
    await click('.dd-proj .dd-pj')
    await click('.dd-pm [data-setting=page] [role=menuitem]')
    await click('.dd-pm .dd-multi button')
    const toast = "document.querySelector('.dd-pres:not(.out)>.ddp-toast')"
    await until(toast+"?.textContent.includes('device')",3000)
    check('R8 英文一台设备使用单数',await page("/1 device(?!s)/.test("+toast+"?.textContent)"))
    check('R4 英文设置回执的撤销说明随界面语言',await page("("+toast+")?.querySelector('.dd-bt')?.title==='Undo Page Setup'"))
    await reviewShot('R4-R8-English-device')
    await pressKey('Escape',27)
    await until("!document.querySelector('.dd-pm')",2000)
    await click('.dd-proj .dd-pj')
    await click('.dd-pm [data-setting=page] [role=menuitem]')
    await until("!!document.querySelector('.dd-pm .dd-multi button')",2000)
    await click('.dd-pm .dd-multi button')
    await until("document.querySelector('.dd-pm .dd-multi button')?.getAttribute('aria-checked')==='false'",3000)
    await pressKey('Escape',27)
    await until("!document.querySelector('.dd-pm')",2000)
    const tile = '.ddp-shield[data-key="home.html"]'
    await until("!!document.querySelector("+JSON.stringify(tile)+")",6000)
    await click(tile)
    const mod = process.platform==='darwin'?4:2
    await chrome.cdp('Browser.grantPermissions',{origin:new URL(endpoint).origin,permissions:['clipboardReadWrite','clipboardSanitizedWrite']})
    await pressKey('c',67,mod)
    // Earlier scenarios may already have left a screen on the clipboard. Wait for this copy to finish.
    const resultText = "("+toast+")?.querySelector(':scope > span')?.textContent"
    if (!await until(resultText+"?.startsWith('Copied ') && navigator.clipboard.readText().then(t=>t.startsWith('dsh-studio-screens:v1:')).catch(()=>false)",4000)) throw Error('没有收到当前屏幕的复制结果')
    await pressKey('v',86,mod)
    check('R4 英文粘贴提示使用当前语言',await until(resultText+"==='Pasted 1 screen' && !!document.querySelector('[data-cell*=copy]')",4000))
    await click('.ddp-shield[data-key="home-copy.html"]')
    // Force one real revision conflict, as can happen when the file watcher sees the new copy.
    await page(`window.originalScreenFetch = window.fetch; window.fetch = function(url, opts) {
      if (!String(url).endsWith('/api/screenop')) return window.originalScreenFetch(url,opts)
      const body=JSON.parse(opts.body)
      if (body.op!=='remove') return window.originalScreenFetch(url,opts)
      window.fetch=window.originalScreenFetch
      return window.fetch(url,{...opts, body:JSON.stringify({...body,expectedRev:body.expectedRev-1})})
    }`)
    try {
      await pressKey('Delete',46)
      const retry = "("+toast+")?.querySelector('button.dd-bt')"
      const offered = await until("("+retry+")?.textContent==='Retry'",4000)
      check('R4 英文删屏发生版本冲突时提示当前语言并保留文件',offered && await page(resultText+"==='The design has changed'") && fs.existsSync(path.join(dir,'home-copy.html')))
      if (offered) await clickElement(retry)
    } finally { await page("window.fetch=window.originalScreenFetch;delete window.originalScreenFetch") }
    const removed = resultText+"==='Removed 1 screen' && !document.querySelector('[data-cell*=copy]')"
    check('R4 英文移除提示使用当前语言',await until(removed,4000) && !fs.existsSync(path.join(dir,'home-copy.html')))
    await reviewShot('R4-English-remove')
  }
  const canvasCommandsCheck = async () => {
    const dir = path.join(tmp,'work','canvas-commands')
    fs.mkdirSync(dir,{recursive:true})
    for (const key of ['a','b','c']) fs.writeFileSync(path.join(dir,key+'.html'), HEAD(key)+'<script>window.exposedPorts=0;addEventListener("message",e=>{window.exposedPorts+=e.ports.length},true)</script></head><body><button>'+key+'</button></body></html>')
    const endpoint = await page("performance.getEntriesByType('resource').map(x=>x.name).filter(x=>x.includes('/api/state?session=')).at(-1)")
    const sid = new URL(endpoint).searchParams.get('session')
    const state = () => page(`fetch(${JSON.stringify(endpoint)}).then(r=>r.json())`)
    const before = await state()
    const open = target => page(`fetch('/dsh-design-studio/api/open',{method:'POST',headers:{'Content-Type':'application/json'},body:${JSON.stringify(JSON.stringify({session:sid,target}))}}).then(r=>r.json())`)
    const modifier = process.platform==='darwin' ? 4 : 2
    const ready = () => until("['a.html','b.html','c.html'].every(k=>[...document.querySelectorAll('.ddp-canvas .ddp-shield')].some(el=>el.dataset.key===k))",10000)
    const keypress = async (key,code,mods=0) => {
      await page("document.querySelector('.ddp-canvas').focus()")
      await pressKey(key,code,mods)
    }
    const gesture = (key,dx=0,dy=0,shift=false,button=0) => page(`(()=>{
      const key = ${JSON.stringify(key)}, el = key ? [...document.querySelectorAll('.ddp-shield')].find(e=>e.dataset.key===key) : document.querySelector('.ddp-canvas'), r=el.getBoundingClientRect()
      const init={pointerId:42,bubbles:true,cancelable:true,button:${button},shiftKey:${shift},clientX:r.x+8,clientY:r.y+8}
      el.dispatchEvent(new PointerEvent('pointerdown',init))
      const end={...init,clientX:init.clientX+${dx},clientY:init.clientY+${dy}}
      if (${dx} || ${dy}) window.dispatchEvent(new PointerEvent('pointermove',end))
      window.dispatchEvent(new PointerEvent('pointerup',end))
    })()`)
    try {
      const one = await open(path.join(dir,'a.html'))
      check('C01 同目录选单个 HTML 只打开该页',one.scope==='file' && one.screens?.length===1 && one.screens[0].key==='a.html',one.scope)
      const folder = await open(dir)
      check('C01 显式打开目录使用独立身份和完整页序',folder.scope==='directory' && folder.designId!==one.designId && folder.screens.length===3)
      await until("document.querySelector('.dd-pj b')?.textContent==='canvas-commands'",10000)
      if (!await page("document.querySelector('.ddp-stage').dataset.mode==='overview'")) await page(CANVAS)
      if (!await ready()) throw Error('C08 画布没有三张测试屏 '+JSON.stringify(await page("({project:document.querySelector('.dd-pj b')?.textContent,mode:document.querySelector('.ddp-stage')?.dataset.mode,cells:[...document.querySelectorAll('[data-cell]')].map(x=>x.dataset.cell),shields:[...document.querySelectorAll('.ddp-shield')].map(x=>x.dataset.key)})")))
      const camera = () => page("document.querySelector('.ddp-world').style.transform")
      for (const [name,target,button,space] of [['空白',null,0,false],['空格','a.html',0,true],['中键','b.html',1,false]]) {
        await page("document.querySelector('.ddp-canvas').focus()")
        if (space) await chrome.cdp('Input.dispatchKeyEvent',{type:'keyDown',key:' ',code:'Space',windowsVirtualKeyCode:32},sessionId)
        if (space) await until("document.querySelector('.ddp-canvas').classList.contains('drag')",2000)
        const before = await camera()
        await gesture(target,32,18,false,button)
        if (space) await chrome.cdp('Input.dispatchKeyEvent',{type:'keyUp',key:' ',code:'Space',windowsVirtualKeyCode:32},sessionId)
        const changed = await until("document.querySelector('.ddp-world').style.transform!=="+JSON.stringify(before),3000)
        const positions = (await state()).positions || {}
        check('C07 '+name+'拖动仅移动镜头',changed && !Object.keys(positions).length,JSON.stringify({before,after:await camera(),positions}))
      }
      await keypress('1',49,modifier)
      await sleep(500) // 等适配镜头和屏位置的动画结束，再按屏的实际边界框选。
      await page("(()=>{const canvas=document.querySelector('.ddp-canvas'),a=document.querySelector('.ddp-cell[data-cell=\x22a.html\x22]').getBoundingClientRect(); const b=a.x+Math.min(a.width/2,20),y=a.y+Math.min(a.height/2,20);const emit=(el,type,x,y)=>el.dispatchEvent(new PointerEvent(type,{bubbles:true,cancelable:true,pointerId:17,shiftKey:true,button:0,clientX:x,clientY:y}));emit(canvas,'pointerdown',a.x-3,a.y-3);emit(window,'pointermove',b,y);emit(window,'pointerup',b,y)})()")
      check('C08 框选屏幕不改排布',await until("document.querySelector('.ddp-cell[aria-selected=true]')?.dataset.cell==='a.html'",3000) && !Object.keys((await state()).positions || {}).length)
      const side = await page("(()=>{const [a,b]=[...document.querySelectorAll('.ddp-cell')].slice(0,2).map(el=>el.getBoundingClientRect());return Math.abs(a.x-b.x)>Math.abs(a.y-b.y)?'right':'down'})()")
      await keypress(side==='right'?'ArrowRight':'ArrowDown',side==='right'?39:40)
      check('C08 方向键按实际位置换屏',await until("document.querySelector('.ddp-cell[aria-selected=true]')?.dataset.cell==='b.html'",3000))
      await gesture('a.html'); await gesture('b.html',0,0,true)
      check('C08 Shift 多选保留两屏',await until("document.querySelectorAll('.ddp-cell[aria-selected=true]').length===2",3000))
      await gesture('b.html',35,20)
      const persisted = await until(`fetch(${JSON.stringify(endpoint)}).then(r=>r.json()).then(s=>s.positions?.['a.html'] && s.positions['b.html'])`,4000)
      check('C08 拖动两个选中屏一次保存两组位置',!!persisted)
      await keypress('z',90,modifier)
      check('C05 撤销一次恢复整组排布',await until(`fetch(${JSON.stringify(endpoint)}).then(r=>r.json()).then(s=>!s.positions?.['a.html'])`,4000))
      await keypress('z',90,modifier+8)
      check('C05 重做恢复两屏落点',await until(`fetch(${JSON.stringify(endpoint)}).then(r=>r.json()).then(s=>!!s.positions?.['b.html'])`,4000))
      const originalDraft=await page(composerVisible)
      await page("document.querySelector("+JSON.stringify(composer)+").focus()")
      await chrome.cdp('Input.insertText',{text:'C05-native-undo'},sessionId)
      await chrome.cdp('Input.dispatchKeyEvent',{type:'keyDown',key:'z',code:'KeyZ',windowsVirtualKeyCode:90,modifiers:modifier,commands:['Undo']},sessionId)
      await chrome.cdp('Input.dispatchKeyEvent',{type:'keyUp',key:'z',code:'KeyZ',windowsVirtualKeyCode:90,modifiers:modifier},sessionId)
      check('C05 对话输入框原生撤销只改输入文字',await until("("+composerVisible+")==="+JSON.stringify(originalDraft),3000) && !!(await state()).positions?.['b.html'])
      await keypress('0',48,modifier)
      check('C07 实际大小为 100%',await until("document.querySelector('.ddp-zoom').innerText.includes('100%')",3000))
      await keypress('=',187,modifier)
      check('C07 快捷键放大到 125%',await until("document.querySelector('.ddp-zoom').innerText.includes('125%')",2000))
      await keypress('-',189,modifier)
      check('C07 快捷键缩小回到 100%',await until("document.querySelector('.ddp-zoom').innerText.includes('100%')",2000))
      await keypress('1',49,modifier)
      await page("(()=>{const cell=document.querySelector('[data-cell=\\x22a.html\\x22]'),r=cell.getBoundingClientRect();cell.dispatchEvent(new MouseEvent('contextmenu',{clientX:r.x+r.width/2,clientY:r.y+r.height/2,bubbles:true,cancelable:true}))})()")
      check('C09 已选屏右键保留组选和复制移除命令',await until("document.querySelector('.ddp-stmenu')?.innerText.includes('复制屏幕') && !document.querySelector('.ddp-stmenu').innerText.includes('再出两版')",3000))
      await shot('c09-group-menu',await page(pane))
      const binding = await page("document.querySelector('.dd-cmd')?.dataset.tipK || ''")
      const letter = binding.match(/[KJ]$/i)?.[0]?.toLowerCase()
      if (letter) await pressKey(letter,letter.toUpperCase().charCodeAt(0),modifier+(/[⇧]|shift/i.test(binding)?8:0))
      const paletteOpen = await until("!!document.querySelector('.dd-pal input')",2000)
      await pressKey('Escape',27)
      check('K2 右键菜单上打开命令面板一次 Esc 关闭',paletteOpen && await until("!document.querySelector('.dd-pal,.ddp-stmenu') && document.activeElement.dataset.cell==='a.html'",1500),JSON.stringify({binding,paletteOpen,remaining:await page("document.querySelector('.dd-pal,.ddp-stmenu')?.className")}))
      await shot('review-palette-esc',await page(pane))
      if (await page("!!document.querySelector('.dd-pal')")) await pressKey('Escape',27)
      await pressKey('Escape',27)
      await chrome.cdp('Browser.grantPermissions',{origin:new URL(endpoint).origin,permissions:['clipboardReadWrite','clipboardSanitizedWrite']})
      await keypress('c',67,modifier)
      const copied = await until("navigator.clipboard.readText().then(t=>t.startsWith('dsh-studio-screens:v1:')).catch(()=>false)",4000)
      check('C09 真实剪贴板有本次复制的屏令牌',copied, copied ? '' : await page(`(async () => JSON.stringify({
        focus: document.activeElement.className, foreground: document.hasFocus(), menu: !!document.querySelector('.ddp-menu'),
        message: document.querySelector('.ddp-toast')?.textContent,
        clipboard: await navigator.clipboard.readText().then(text => text.startsWith('dsh-studio-screens:v1:') ? 'screen token' : 'no screen token', e => e.name+' '+e.message)
      }))()`))
      if (copied) {
        await until("document.querySelector('.ddp-toast')?.innerText.includes('已复制')",2000) // 复制收尾了再粘贴，和人的手速一样
        await keypress('v',86,modifier)
        const pasted = await until("document.querySelectorAll('.ddp-cell[aria-selected=true][data-cell*=copy]').length===2",4000)
        check('粘贴选中新副本且真实文件存在',pasted && fs.existsSync(path.join(dir,'a-copy.html')),JSON.stringify({files:fs.readdirSync(dir),status:await page("document.querySelector('.ddp-toast')?.innerText")}))
        if (pasted) {
          await keypress('Delete',46)
          const removal = "document.querySelectorAll('.ddp-cell[data-cell*=copy]').length===0"
          const retry = "[...document.querySelectorAll('.dd-msg button')].find(b=>b.textContent==='重试')"
          await until("("+removal+") || !!("+retry+")",3000)
          if (await page("! ("+removal+") && !!("+retry+")")) {
            await until("document.querySelector('.dd-msg')?.textContent.includes('已更新')",1000)
            await page("("+retry+").click()")
          }
          check('Delete 将副本归档',await until("document.querySelectorAll('.ddp-cell[data-cell*=copy]').length===0",3000) && !fs.existsSync(path.join(dir,'b-copy.html')),JSON.stringify({files:fs.readdirSync(dir),status:await page("document.querySelector('.ddp-toast')?.innerText")}))
          const toastAction = "[...document.querySelectorAll('.dd-pres:not(.out)>.ddp-toast button.dd-bt')].find(b=>b.textContent.startsWith('撤销'))"
          await until("("+toastAction+")?.textContent.includes('撤销')",2500)
          await shot('review-undo-toast',await page(pane))
          await clickElement(toastAction)
          const restored = await until("document.querySelectorAll('.ddp-cell[data-cell*=copy]').length===2",4000)
          await historyKey(true)
          check('U1 点击提示撤销后直接重做同一批屏',restored && await until(removal,3000))
          if (!await page(removal)) {
            await keypress('z',90,modifier+8)
            await until(removal,3000)
          }
          await keypress('z',90,modifier)
          check('撤销归档恢复字节',await until("document.querySelectorAll('.ddp-cell[data-cell*=copy]').length===2",4000) && fs.existsSync(path.join(dir,'b-copy.html')) && fs.readFileSync(path.join(dir,'b-copy.html'),'utf8')===fs.readFileSync(path.join(dir,'b.html'),'utf8'))
          const removeSelectedCopies = async () => {
            if (!await page("document.querySelectorAll('.ddp-cell[data-cell*=copy][aria-selected=true]').length===2")) {
              await gesture(null)
              await gesture('a-copy.html')
              await gesture('b-copy.html',0,0,true)
            }
            await keypress('Delete',46)
            const removed = "("+removal+") && !!("+toastAction+")"
            await until(removed+" || !!("+retry+")",3000)
            if (!await page(removed) && await page("("+retry+")?.closest('.dd-msg')?.textContent.includes('设计已更新')")) {
              await page("("+retry+").click()")
            }
            const receipt = await until(removed,3000)
            if (receipt) await page("("+toastAction+").focus()")
            return receipt
          }
          const keyboardReceipt = await removeSelectedCopies()
          await historyKey(false)
          check('U3 键盘撤销后移除提示失效',keyboardReceipt && await until("document.querySelectorAll('.ddp-cell[data-cell*=copy]').length===2 && !("+toastAction+")",1500),
            JSON.stringify({keyboardReceipt,toast:await page("document.querySelector('.ddp-toast')?.innerText")}))
          const dragReceipt = await removeSelectedCopies()
          const oldPosition = JSON.stringify((await state()).positions?.['a.html'])
          await gesture('a.html',26,18)
          const movedPage = await until("fetch("+JSON.stringify(endpoint)+").then(r=>r.json()).then(s=>JSON.stringify(s.positions?.['a.html'])!=="+JSON.stringify(oldPosition)+")",3000)
          check('U3 拖动另一屏后移除提示失效',dragReceipt && movedPage && await until("!("+toastAction+")",2000),
            JSON.stringify({movedPage,oldPosition,position:(await state()).positions?.['a.html'],toast:await page("document.querySelector('.ddp-toast')?.innerText")}))
          await shot('review-stale-toast',await page(pane))
          await keypress('z',90,modifier)
          await sleep(250)
          await keypress('z',90,modifier)
          await until("document.querySelectorAll('.ddp-cell[data-cell*=copy]').length===2",3000)

        }
      }
      await gesture('a.html')
      await page("document.querySelector('[data-cell=\x22a.html\x22]').dispatchEvent(new KeyboardEvent('keydown',{key:'F10',shiftKey:true,bubbles:true,cancelable:true}))")
      const count=llmLog.length
      const variant=".ddp-stmenu [role=menuitem]"
      const added=await page(`(()=>{const b=[...document.querySelectorAll('${variant}')].filter(b=>b.textContent.includes('两版'));if(b.length!==1)return false;b[0].click();return true})()`)
      check('D01 单屏菜单只加一个待发指令',added && await until(`(${composerText}).includes('两')`,3000) && llmLog.length===count)
      if(added) await clearComposer()

      await keypress('Enter',13)
      const interaction = ".ddp-single .dd-single-interact"
      check('C10 在总览按 Enter 打开单屏，明确提供交互入口',await until("!!document.querySelector("+JSON.stringify(interaction)+") && document.querySelector('.ddp-stage').dataset.mode==='single-view'",5000))
      if (await page("!!document.querySelector("+JSON.stringify(interaction)+")")) {
        await page("document.querySelector("+JSON.stringify(interaction)+").click()")
        const frame = "document.querySelector('.ddp-single iframe.cur')"
        await until("!!"+frame,4000)
        await inPage(frame,"document.body.style.minHeight='250vh'; document.querySelector('button').focus(); scrollTo({top:120,behavior:'instant'})")
        check('C10 单屏交互滚动网页自身',await inPage(frame,'scrollY')>0 && await page("document.querySelector('.ddp-stage').dataset.mode==='single-interact'"))
        await shot('c10-single-interact',await page(pane))
        await pressKey('Escape',27)
        check('C10 iframe 内 Esc 退回单屏选择并归还画布焦点',await until("document.querySelector('.ddp-stage').dataset.mode==='single-view' && document.activeElement===document.querySelector('.ddp-stage')",3000))
        const screen = (await state()).focus
        await clickElement("document.querySelector('.dd-proj .dd-pj')")
        await until("!!document.querySelector('.dd-pm [data-setting=page] [role=menuitem]')",2000)
        await page("document.querySelector('.dd-pm [data-setting=page] [role=menuitem]').click()")
        await until("!!document.querySelector('[data-setting=kind]>button')",2000)
        await page("document.querySelector('[data-setting=kind]>button').click()")
        await until("!!document.querySelector('.dd-pm [data-kind=poster]')",2000)
        await page("document.querySelector('.dd-pm [data-kind=poster]').click()")
        const pageKind = () => JSON.parse(fs.readFileSync(path.join(dir,'page-settings.json'),'utf8')).screens[screen]?.current?.kind
        const changedKind = await waitFor(()=>pageKind()==='poster',3000)
        const fullscreen = await page("document.querySelector('.ddp').closest('[data-sidebar-right-panel]')?.dataset.sidebarRightPanel==='fullscreen'")
        if (fullscreen) await setFullPane(false)
        const chat = "[...document.querySelectorAll('p,span,div')].find(e=>!e.children.length && !e.closest('.ddp,button,[contenteditable]') && /DESIGN-OPEN|EMPTY-HOME/.test(e.textContent) && e.getClientRects().length)"
        await page("("+chat+")?.scrollIntoView({block:'center'})")
        await clickElement(chat)
        const beforeChat = await state(), beforeFile = fs.readFileSync(path.join(dir,'page-settings.json'),'utf8')
        // DSH 0.3 起点对话正文，焦点落在对话的滚动区（不是 body）：只要不在设计台里、也不在能打字的地方就算在外面
        const idle = "(e=>!e.closest('.ddp') && !e.matches('input,textarea,select,[contenteditable]'))(document.activeElement)"
        const outside = await page(idle)
        await page("window.chatUndoHandled=null;window.addEventListener('keydown',function observe(e){if(e.key==='z'){window.chatUndoHandled=e.defaultPrevented;window.removeEventListener('keydown',observe)}})")
        await historyStroke(false,false)
        await sleep(350)
        check('R1 对话消息正文按撤销不接管焦点、不写设置或修订', outside && await page(idle+" && window.chatUndoHandled===false") &&
          (await state()).rev===beforeChat.rev && fs.readFileSync(path.join(dir,'page-settings.json'),'utf8')===beforeFile)
        if (pageKind()!=='poster') { await page("document.querySelector('.ddp-stage').focus()"); await historyKey(true); await waitFor(()=>pageKind()==='poster',2000) }
        if (fullscreen) await setFullPane(true)
        await until("!!document.querySelector("+JSON.stringify(interaction)+")",3000)
        await clickElement("document.querySelector("+JSON.stringify(interaction)+")")
        await until("document.querySelector('.ddp-stage').dataset.mode==='single-interact'",3000)
        await clickElement(frame)
        const inFrame = await page("document.activeElement===("+frame+")")
        check('R2 预览页面的消息监听器收不到历史通道端口',await inPage(frame,'window.exposedPorts')===0)
        const beforeUndo = (await state()).rev
        await historyStroke(false,true,true)
        check('U1 单页 iframe 获焦后可撤销页面设置',inFrame && changedKind && await waitFor(()=>pageKind()!=='poster',3000),
          JSON.stringify({inFrame,changedKind,screen,after:pageKind(),focus:await page("document.activeElement.className")}))
        check('R2 单页先松修饰键且长按重复只撤销一次',pageKind()!=='poster' && (await state()).rev===beforeUndo+1)
        if (pageKind()!=='poster') {
          await until("!!document.querySelector('.ddp-single iframe.cur')",3000)
          await clickElement(frame)
          await historyStroke(true,false)
          check('R2 单页先松 Z 的快按重做按下时确定方向',await waitFor(()=>pageKind()==='poster',3000) && (await state()).rev===beforeUndo+2)
          // Hold the first receipt so the second real chord arrives while the first write is in flight.
          await page("window.realReplayFetch=window.fetch;window.fetch=async(...args)=>{const r=await window.realReplayFetch(...args);if(String(args[0]).endsWith('/api/replay')&&!window.firstReplayHeld){window.firstReplayHeld=true;await new Promise(resolve=>window.releaseReplay=resolve)}return r}")
          try {
            await clickElement(frame)
            await historyStroke(false,true)
            const inFlight = await until("!!window.releaseReplay",2000)
            await historyStroke(true,false)
            await page("window.releaseReplay?.()")
            check('R2 快速连按撤销和重做分别执行一次',inFlight && await waitFor(()=>pageKind()==='poster',3000) && (await state()).rev===beforeUndo+4)
          } finally { await page("window.releaseReplay?.();window.fetch=window.realReplayFetch;delete window.realReplayFetch;delete window.releaseReplay;delete window.firstReplayHeld") }
        }

      }

      // Register a single-page design, save a version, move the directory on disk, then locate it from its missing Works card.
      const source = path.join(tmp,'work','relocate-before'), dest = path.join(tmp,'work','relocate-after'), name = 'relocate-page.html'
      fs.mkdirSync(source,{recursive:true})
      fs.writeFileSync(path.join(source,'tokens.css'),':root{--ink:#163256}body{color:var(--ink)}')
      fs.writeFileSync(path.join(source,name),HEAD('迁移页 · 搬迁测试')+'<meta name="dsh-design" content="web"></head><body>搬迁前的页面</body></html>')
      const original = await open(path.join(source,name))
      const postStudio = (route,body) => page("fetch('/dsh-design-studio/api/"+route+"',{method:'POST',headers:{'Content-Type':'application/json'},body:"+JSON.stringify(JSON.stringify({session:sid,...body}))+"}).then(r=>r.json())")
      await postStudio('view',{targetKey:original.targetKey,display:{dark:true},requestId:'relocate-fixture-'+Date.now()})
      const versions = () => page("fetch('/dsh-design-studio/api/history?session='+encodeURIComponent("+JSON.stringify(sid)+")).then(r=>r.json()).then(d=>d.versions)")
      const prior=(await versions())[0]
      await open(dir)
      await ready()
      fs.renameSync(source,dest)
      await page("document.querySelector('.dd-navt[data-tab=home]').click()")
      await tabClick('.dd-nav','我的')
      await until("!document.querySelector('.ddp-page.leaving,.ddp-subpage.leaving') && !!document.querySelector('.ddp-page.current .ddp-workswrap')",5000)
      // 卡片上不再带文件夹路径：先从作品列表里按路径查到名字，再按名字找卡（名字跟着文件夹走，搬完要重查）
      const titleAt = folder => page("fetch('/dsh-design-studio/api/works').then(r=>r.json()).then(d=>d.works.find(w=>w.dir==="+JSON.stringify(folder)+")?.title||'')")
      const cardAt = (workTitle,gone) => "[...document.querySelectorAll('.ddp-page.current .ddp-work:not([inert] *)')].find(c=>c.querySelector('.nm b')?.textContent==="+JSON.stringify(workTitle)+" && c.classList.contains('gone')==="+gone+")"
      const missing = cardAt(await titleAt(source),true)
      const hasMissing=await until("("+missing+")?.classList.contains('gone')",5000)
      if (hasMissing) {
        await page("("+missing+").querySelector('.dd-wkm>.ddp-btn').click()")
        await until("!!("+missing+")?.querySelector('.dd-wkm [role=menuitem]')",2000)
        await page("[...("+missing+").querySelectorAll('.dd-wkm [role=menuitem]')].find(b=>b.textContent.includes('重新定位')).click()")
        await until("!!document.querySelector('dialog[open] .ddp-input')",3000)
        await page("document.querySelector('dialog[open] .ddp-input').focus()")
        await chrome.cdp('Input.insertText',{text:path.join(dest,name)},sessionId)
        await until("document.querySelector('dialog[open] .ddp-input')?.value==="+JSON.stringify(path.join(dest,name))+" && !!document.querySelector('dialog[open] footer button:last-child:not(:disabled)')",3000)
        check('C04 重新定位的路径框和标题对齐、不贴边',await page("(()=>{const d=document.querySelector('dialog[open]').getBoundingClientRect(),i=document.querySelector('dialog[open] .ddp-input').getBoundingClientRect(),t=document.querySelector('dialog[open] .dd-sh>b').getBoundingClientRect();return Math.abs(i.left-t.left)<=1 && d.right-i.right>=12 && i.width>=d.width*.6})()"))
        await shot('c04-locate',await page(pane))
        await page("document.querySelector('dialog[open] footer button:last-child').click()")
        await waitFor(()=>titleAt(dest),8000)
        const movedCard=cardAt(await titleAt(dest),false)
        const located=await until("!!("+movedCard+") && !document.querySelector('dialog[open]')",8000)
        const locationStatus=located ? '' : await page("JSON.stringify({dialog:document.querySelector('dialog[open]')?.innerText,input:document.querySelector('dialog[open] .ddp-input')?.value,works:[...document.querySelectorAll('.ddp-page.current .ddp-work .nm b')].map(n=>n.textContent)})")
        if (located) {
          await page("("+movedCard+").querySelector('.th').click()")
          await until("document.querySelector('.dd-pj b')?.textContent==='relocate-page.html'",6000)
        }
        const after=await state(), history=await versions()
        const archived = prior && history.find(v=>v.n===prior.n && v.at===prior.at)
        const pack = archived && await postStudio('pack',{targetKey:after.targetKey,n:archived.n,at:archived.at})
        const plan = archived && await postStudio('restore',{targetKey:after.targetKey,n:archived.n,at:archived.at,op:'plan'})
        check('C04 我的作品定位移动后的单页，历史版仍可打包与计划还原',located && after.designId===original.designId && after.target.file===path.join(dest,name) && pack?.ok && !!plan?.planId,JSON.stringify({located,locationStatus,after:after.target?.file,versions:history.length,identity:after.designId===original.designId,archive:archived?.n,pack:pack?.error || pack?.errors,plan:plan?.error || !!plan?.planId}))
      } else check('C04 我的作品列出待重新定位的旧地址',false)
    } finally {
      await open(before.target?.directory ? before.target.root : before.target.file)
      await until(`!!document.querySelector('iframe.cur[src*="'+${JSON.stringify(encodeURIComponent(path.basename(before.target.file)))}+'"]')`,10000)
    }
  }
  const pageSettingsCheck = async () => {
    const dir = path.join(tmp, 'work', 'settings-fixture')
    fs.mkdirSync(dir, { recursive: true })
    const file = path.join(dir, 'settings.html')
    const fixture = HOME_GOOD.replace('</title>', ' · 晨光咖啡</title><meta name="dsh-design" content="diagram 1460x1100">')
      .replace('</main>', '<section style="min-height:150vh"><h2>本周菜单</h2><p>桂花燕麦拿铁</p><p>冷萃美式</p></section></main>')
    fs.writeFileSync(file, fixture.replace('</head>', '<link rel="stylesheet" href="site.css"></head>'))
    fs.writeFileSync(path.join(dir,'site.css'), 'h1{letter-spacing:0}[data-theme="dark"] body{background:#18212b;color:white}')
    fs.writeFileSync(path.join(dir,'other.css'), '/* old */')
    fs.writeFileSync(path.join(dir, 'mock.json'), JSON.stringify({ available: true, title: '桂花拿铁', servings: 2, orders: ['A'] }))
    fs.writeFileSync(path.join(dir,'tokens.css'), fs.readFileSync(path.join(DESIGN,'tokens.css'),'utf8') +
      ':root{--font-body:system-ui,sans-serif;--radius-md:12px}body{font-family:var(--font-body)}.go{border-radius:var(--radius-md)}')
    fs.writeFileSync(path.join(dir,'tweaks.json'),JSON.stringify([{id:'radius',label:'按钮圆角',var:'--radius-md',min:0,max:32,unit:'px',value:12}]))
    const stateUrl = await page("performance.getEntriesByType('resource').map(x=>x.name).filter(x=>x.includes('/api/state?session=')).at(-1)")
    const sid = new URL(stateUrl).searchParams.get('session')
    const old = await page(`fetch(${JSON.stringify(stateUrl)}).then(r=>r.json())`)
    const open = target => page(`fetch('/dsh-design-studio/api/open',{method:'POST',headers:{'Content-Type':'application/json'},body:${JSON.stringify(JSON.stringify({session:sid,target}))}}).then(r=>r.json())`)
    const btn = '.dd-proj .dd-pj'
    const menu = async (root = false) => {
      await until(`!!document.querySelector('${btn}')`, 5000)
      await page(`if(document.querySelector('${btn}').getAttribute('aria-expanded')!=='true') document.querySelector('${btn}').click()`)
      await until("!!document.querySelector('.dd-pm')", 3000)
      // 方案 A：项目菜单第一层是切换 / 新建 / 打开，页面设置在「页面设置」那一层
      if (!root && await page("!document.querySelector('.dd-pm [data-setting=kind]') && !!document.querySelector('.dd-pm [data-setting=page] [role=menuitem]')")) {
        await page("document.querySelector('.dd-pm [data-setting=page] [role=menuitem]').click()")
        await until("!!document.querySelector('.dd-pm [data-setting=kind]')", 3000)
      }
    }
    const click = async (sel, prefix='') => {
      const find = `[...document.querySelectorAll(${JSON.stringify(sel)})].find(b=>b.textContent.startsWith(${JSON.stringify(prefix)})&&!b.disabled)`
      if (!await until(`!!(${find})`, 3000)) throw Error('页面设置找不到 '+sel+' '+prefix)
      await page(`(${find}).click()`)
      await sleep(150)
    }
    const capture = async name => {
      await sleep(750)
      await shot('page-settings-'+name, await page(pane))
    }
    const kind = async type => { await menu(); await click('.dd-pm [role=menuitem]', '类型'); if (!await page('!!document.querySelector(\'.dd-pm [data-kind="'+type+'"]\')')) await click('.dd-pm button','更多类型'); await click('.dd-pm [data-kind="'+type+'"]') }
    const dark = await page("document.body.hasAttribute('data-ds-dark-theme')")
    const wasFull = await page("document.querySelector('.ddp')?.closest('[data-sidebar-right-panel]')?.dataset.sidebarRightPanel==='fullscreen'")
    try {
      const many = path.join(tmp,'work','switch-menu-fixture')
      fs.mkdirSync(many,{recursive:true})
      for(let i=1;i<=7;i++) fs.writeFileSync(path.join(many,'page'+i+'.html'),'<title>Keyboard '+i+'</title><h1>'+i+'</h1>')
      await open(many)
      await until("document.querySelector('.ddp-addr') && document.querySelectorAll('.ddp-cell').length===7",8000)
      await page("document.querySelector('.ddp-addr').click()")
      const searchFocus = await until("document.activeElement.matches('.dd-sm input') && !document.activeElement.value",2000)
      await pressKey('Escape',27)
      check('换屏器空搜索框一次 Esc 收起并归还焦点',searchFocus && await until("!document.querySelector('.dd-sm') && document.activeElement.matches('.ddp-addr')",2000))
      const tabOut = async (trigger, menu) => {
        await clickElement("document.querySelector("+JSON.stringify(trigger)+")")
        if (!await until("!!document.activeElement.closest("+JSON.stringify(menu)+")",1500)) return false
        for(let i=0;i<24 && await page("!!document.activeElement.closest("+JSON.stringify(menu)+")");i++) await pressKey('Tab',9)
        return until("!document.querySelector("+JSON.stringify(menu)+") && document.activeElement!==document.body",1000)
      }
      check('K3 Tab 离开切屏菜单后自然收起',await tabOut('.ddp-addr','.ddp-where [role=menu]'))
      if (await page("!!document.querySelector('.dd-sm')")) await page("document.querySelector('.ddp-addr').click()")
      await page("document.querySelector('.dd-proj').closest('.ddp').style.maxWidth='450px'")
      await until("!!document.querySelector('.dd-actions-menu>button')",3000)
      check('K3 Tab 离开更多菜单后自然收起',await tabOut('.dd-actions-menu>button','.dd-actions-menu [role=menu]'))
      await shot('review-menu-tab',await page(pane))
      if (await page("!!document.querySelector('.dd-actions-menu [role=menu]')")) await page("document.querySelector('.dd-actions-menu>button').click()")
      await page("document.querySelector('.ddp').style.removeProperty('max-width')")
      await open(dir)
      await until("!!document.querySelector('.ddp-frame.cur[src*=\u0022settings.html\u0022]')", 10000)
      await setFullPane(true)
      await page("document.querySelector('.dd-proj').closest('.ddp').style.maxWidth='900px'")
      await menu()
      check('页面设置首先聚焦类型',await page("document.activeElement.matches('.dd-pm [data-setting=kind] [role=menuitem]')"))
      await page("document.querySelector('.dd-pm .dd-device-actions button:last-child').focus()")
      await pressKey('Tab',9)
      check('Tab 离开页面设置就收起菜单',await until("!document.querySelector('.dd-pm')",2000))
      await kind('app')
      check('改类型出现可撤销提示', await until("document.querySelector('.dd-msg')?.innerText.includes('已改成 App')",3000))
      await capture('undo')
      await page("void(window.gemMessage=document.querySelector('.ddp-toast'))")
      await clickElement("document.querySelector('.dd-nav [data-tab=assets]')")
      check('画布直达素材库时背景不可操作，焦点落在素材页导航',await until("document.querySelector('.ddp-library-page') && getComputedStyle(document.querySelector('.ddp-stage')).visibility==='hidden' && document.activeElement.matches('.dd-nav [data-tab=assets][aria-selected=true]')",2000))
      await pressKey('k',75,8+(process.platform==='darwin'?4:2))
      check('素材库挡住画布命令面板快捷键',await page("!document.querySelector('.dd-pal') && getComputedStyle(document.querySelector('.ddp-stage')).visibility==='hidden'"))
      await clickElement("document.querySelector('.dd-navt[data-tab=canvas]')")
      const homeOut=await page(`(async()=>{ await new Promise(requestAnimationFrame);await new Promise(requestAnimationFrame);const st=document.querySelector('.ddp-stage');return {home:!!document.querySelector('.ddp-home'), visibility:st && getComputedStyle(st).visibility, focus:document.activeElement?.matches('.dd-navt[data-tab=canvas]')} })()`)
      check('素材库点画布页签瞬间回画布：画布原样可用、焦点回画布页签',!homeOut?.home && homeOut.visibility==='visible' && homeOut.focus, JSON.stringify(homeOut))
      await until("!document.querySelector('.ddp-home')",2000)
      check('往返素材库同一条提示保留原节点',await page("window.gemMessage?.isConnected && window.gemMessage===document.querySelector('.ddp-toast') && document.querySelectorAll('.ddp-toast').length===1"))
      await click('.dd-msg button','撤销')
      await menu()
      check('撤销还原识别出的类型和尺寸', await until("document.querySelector('.dd-pm')?.textContent.includes('路线图与导图') && document.querySelector('.dd-pm')?.textContent.includes('1460 × 1100')",3000))
      await kind('app')
      await menu()
      const activeToast = '.dd-pres:not(.out) > .dd-msg'
      const undoRestore = async name => {
        const message = 'document.querySelector('+JSON.stringify(activeToast)+')?.innerText'
        if (!await until('('+message+" || '').includes("+JSON.stringify(name)+')',4000)) throw Error('未看到恢复提示 '+name)
        await click(activeToast+' button', '撤销')
      }
      const clearToast = async () => { await page("document.querySelector('"+activeToast+" .dd-x')?.click()"); await until("!document.querySelector('.dd-msg.ddp-toast')",1500) }
      const countIs = n => "document.querySelector('.dd-pm .dd-restore-all')?.textContent === '全部恢复 " + n + "'"
      check('换类型自动带上的尺寸只计一次修改', await until(countIs(1),1200))
      await capture('type-default')
      await click('.dd-pm [data-setting=kind] .dd-restore-one')
      check('恢复类型连同其默认尺寸回到文件画幅',await until("document.querySelector('.dd-pm [data-setting=size]')?.textContent.includes('1460 × 1100')",1200))
      await undoRestore('已恢复为 路线图与导图')
      await click('.dd-pm [role=menuitem]', '尺寸')
      await click('.dd-pm [data-size="375x667"]')
      await menu()
      check('类型与尺寸各有可读圆点、独立恢复键，底部计两项', await until(countIs(2) + " && document.querySelectorAll('.dd-pm .dd-change-dot[aria-label=已改]').length===2 && document.querySelectorAll('.dd-pm .dd-restore-one').length===2 && !document.querySelector('.dd-pm button button')",3000))
      await clearToast()
      for (const [width, dark] of [[560,false],[360,true]]) {
        await page("document.querySelector('.dd-proj').closest('.ddp').style.maxWidth='"+width+"px';document.body.toggleAttribute('data-ds-dark-theme',"+dark+")")
        await capture('changed-'+width)
      }
      await page("document.body.removeAttribute('data-ds-dark-theme');document.querySelector('.ddp').style.maxWidth='560px'")
      await chrome.cdp('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]},sessionId)
      await page("window.ddOldValueSeen=false;window.ddValueObserver=new MutationObserver(()=>{if(document.querySelector('.dd-value-out'))window.ddOldValueSeen=true});window.ddValueObserver.observe(document.querySelector('.dd-pm'),{childList:true,subtree:true});document.querySelector('.dd-pm [data-setting=kind] .dd-restore-one').focus()")
      await click('.dd-pm [data-setting=kind] .dd-restore-one')
      check('恢复按钮消失时焦点交还同一行',await until("document.activeElement.matches('[data-setting=kind]>button') && !document.querySelector('[data-setting=kind] .dd-restore-one')",2500))
      check('单项恢复类型保留尺寸与菜单，提示可撤销', await until(countIs(1) + " && document.querySelector('.dd-pm [data-setting=size] .changed')?.textContent.includes('375 × 667') && document.querySelector('.dd-msg')?.innerText.includes('已恢复为 路线图与导图')",3000))
      check('减少动态效果下恢复值全程只显示一份文字',await page("window.ddValueObserver.disconnect();!window.ddOldValueSeen && !document.querySelector('.dd-value-out')"))
      await chrome.cdp('Emulation.setEmulatedMedia',{features:[]},sessionId)
      await capture('restored')
      await undoRestore('已恢复为 路线图与导图')
      check('提示条撤销后两项均回到改动状态', await until(countIs(2),3000))
      await click('.dd-pm [role=menuitem]', '类型')
      check('原类型在折叠列表里可见且首行为具体恢复目标', await page("!!document.querySelector('.dd-pm [data-kind=diagram]') && document.querySelector('.dd-pm [role=menuitem]').textContent==='恢复为 路线图与导图'"))
      await capture('types')
      await click('.dd-pm button','更多类型')
      check('展开后保留全部十五种类型且没有旧标签', await page("document.querySelectorAll('.dd-pm [data-kind]').length===15 && !document.querySelector('.dd-pm').textContent.includes('原来')"))
      await page("document.querySelector('.dd-pm .dd-restore-row').focus()")
      await click('.dd-pm [role=menuitem]', '恢复为')
      check('子页恢复后焦点交给返回按钮',await until("document.activeElement.matches('.dd-pm .dd-mback') && !document.querySelector('.dd-pm .dd-restore-row')",3000))
      check('子页恢复后留在类型页并收起恢复行', await until("!!document.querySelector('.dd-pm [data-kind=diagram][aria-checked=true]') && !document.querySelector('.dd-pm [role=menuitem]')",3000))
      await click('.dd-mback')
      await click('.dd-pm .dd-restore-all')
      check('全部恢复后清除标记，菜单头撤销和重做占位固定', await until("!document.querySelector('.dd-pm .dd-change-dot,.dd-pm .dd-restore-all') && document.querySelector('.dd-pm-head [aria-label^=撤销]') && !!document.querySelector('.dd-pm-head [aria-label^=重做]:disabled')",4000), await page("document.querySelector('.dd-pm')?.innerText + ' / ' + document.querySelector('.dd-msg')?.innerText"))
      await click('.dd-pm-head button[aria-label^=撤销]')
      check('菜单头撤销整组恢复后重新出现尺寸圆点',await until(countIs(1),3000))
      await click('.dd-pm-head button[aria-label^=重做]')
      check('菜单头重做清除最后的修改',await until("!!document.querySelector('.dd-pm') && !document.querySelector('.dd-pm .dd-change-dot')",3000))
      await kind('app')
      await menu()
      await click('.dd-pm [role=menuitem]','尺寸')
      check('尺寸菜单首格为文件画幅，当前画幅有勾选且格子不标默认', await page("document.querySelector('.dd-size-grid [data-size]').dataset.size==='1460x1100' && document.querySelector('.dd-size-grid [aria-checked=true]').dataset.size==='390x844' && !/原来|默认/.test(document.querySelector('.dd-pm').innerText) && document.querySelectorAll('.dd-pm .dd-restore-row').length===0 && !document.querySelector('.ddp-szrow button:nth-of-type(2)')"))
      await capture('sizes')
      await click('.dd-device-actions button', '取消')
      await clearToast()
      const changeInput = async (selector, value, event = 'input') => {
        const input = 'document.querySelector('+JSON.stringify(selector)+')'
        if (!await until('!!'+input,4000)) throw Error('找不到输入框 '+selector)
        await page("(()=>{const x="+input+";Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(x,"+JSON.stringify(value)+");x.dispatchEvent(new Event("+JSON.stringify(event)+",{bubbles:true}));})()")
      }
      await page(palTool('元素样式'))
      const font = '.ddp-style input[type=range][aria-label=字号]'
      await until("!!document.querySelector('.ddp-style')",3000)
      for (let attempt = 0; attempt < 3; attempt++) {
        await sleep(420)
        await inPage("document.querySelector('iframe.ddp-frame.cur[src*=settings]')","scrollTo({top:0,behavior:'instant'})")
        await clickIn('settings.html','h1')
        if (await until("document.querySelector('.ddp-style .dd-sh .sub')?.title.startsWith('h1')",1500)) break
      }
      await changeInput(font, '31')
      await click('.ddp-style footer button','保存')
      await until("document.querySelector('.dd-msg')?.innerText.includes('已保存') || !document.querySelector('.ddp-style .dd-restore-all')",3000)
      await page("document.querySelector('.ddp-style .dd-x').focus()")
      await pressKey('z',90,process.platform==='darwin'?4:2)
      check('撤销已保存样式后，选中元素读回文件字号',await until("document.querySelector('.ddp-style input[aria-label=字号]')?.value==='24'",4000))
      await capture('style-undo')
      await changeInput(font,'30')
      await click('.ddp-style footer button','保存')
      await sleep(400)
      check('撤销后无需重新点选即可再次保存',/font-size:\s*30px/.test(fs.readFileSync(file,'utf8')))
      // 回到同一基线，继续测独立的草稿恢复。
      await page("document.querySelector('.ddp-style .dd-x').focus()")
      await pressKey('z',90,process.platform==='darwin'?4:2)
      await until("document.querySelector('.ddp-style input[aria-label=字号]')?.value==='24'",3000)
      const openStyleGrp = async (g) => {
        await page("(() => { const h = document.querySelector('.ddp-style .dd-grp[data-g=" + g + "] .dd-gh'); if (h && h.getAttribute('aria-expanded') !== 'true') h.click(); return 1 })()")
        await until("document.querySelector('.ddp-style .dd-grp[data-g=" + g + "] .dd-gh')?.getAttribute('aria-expanded')==='true'", 2000)
      }
      await openStyleGrp('space')
      await until(`!!document.querySelector('.ddp-style input[aria-label="内边距 上下"]')`, 3000)
      await changeInput('.ddp-style input[aria-label="内边距 上下"]', '12')
      check('上下内边距两个 CSS 属性共计一行',await until("document.querySelector('.ddp-style .dd-restore-all')?.textContent==='全部恢复 1' && !document.querySelector('.ddp-style footer .note')?.textContent.includes('改了')",3000))
      await click('.ddp-style .dd-restore-all')
      check('成对内边距恢复只报一项',await until("document.querySelector('.ddp-toast')?.innerText.includes('已恢复 1 项') && !document.querySelector('.ddp-style .dd-restore-all')",3000))
      await changeInput(font, '32')
      await openStyleGrp('border')
      await changeInput('.ddp-style input[type=range][aria-label=圆角]', '16')
      check('调样式的两个改动分别计数', await until("document.querySelector('.ddp-style .dd-restore-all')?.textContent==='全部恢复 2'",3000))
      await capture('style')
      check('重复点选带预览修改的同一元素仍以文件字号为恢复目标', await clickIn('settings.html','h1') && await until("document.querySelector('.ddp-style [aria-label=字号]').closest('.dd-f').querySelector('.dd-restore-one')?.title==='恢复为 24px'",3000))
      const fontRow = "document.querySelector("+JSON.stringify(font)+").closest('.dd-f')"
      await page(fontRow+".querySelector('.dd-restore-one').focus()")
      await enter()
      check('样式单项恢复焦点归还同行控件',await until("document.activeElement.matches('.ddp-style input[aria-label=字号]')",1500))
      const restoreToast = "document.querySelector('.dd-pres:not(.out)>.ddp-toast')"
      check('R6 草稿恢复提示只写撤销，悬停为恢复样式',await until("("+restoreToast+")?.textContent.includes('已恢复为 24px') && ("+restoreToast+")?.querySelector('.dd-bt')?.textContent==='撤销' && ("+restoreToast+")?.querySelector('.dd-bt')?.title.includes('恢复样式')",2000),
        await page("("+restoreToast+")?.innerText+' / '+("+restoreToast+")?.querySelector('.dd-bt')?.title"))
      await reviewShot('06a-样式恢复焦点')
      check('调样式单项恢复只移除字号覆盖，圆角保留', await until("document.querySelector('.ddp-style .dd-restore-all')?.textContent==='全部恢复 1' && !"+fontRow+".querySelector('.dd-change-dot') && document.querySelector('.dd-msg')?.textContent.includes('已恢复为')",3000))
      await historyKey(false)
      const sliderUndo = await until(fontRow+".querySelector('input').value==='32'",1500)
      check('U2 字号滑块原焦点撤销单项草稿恢复',sliderUndo)
      await capture('draft-undo-slider')
      if (sliderUndo) {
        await historyKey(true)
        check('U2 字号滑块重做草稿恢复',await until(fontRow+".querySelector('input').value==='24'",1500))
        await historyKey(false)
      } else await undoRestore('已恢复为 24px')
      check('撤销单项恢复后字号恢复 32', await until(fontRow+".querySelector('input').value==='32' && !!"+fontRow+".querySelector('.dd-change-dot')",3000))
      await page(fontRow+".querySelector('.lbl>span').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))")
      check('双击滑块名字恢复到文件字号', await until(fontRow+".querySelector('input').value==='24'",3000))
      await page(closeSheet)
      await clearToast()
      await click('.ddp-dock button[data-tip="整套主题"]')
      await click('.dd-sheet [role=tab]', '风格')
      await hoverCard('.dd-stg .ddp-sc','02a-主题风格卡')
      await click('.dd-sheet [role=tab]', '全局样式')
      await changeInput('.ddp-lkc input[type=color]', '#f3e4d6')
      check('主题颜色显示修改值、圆点和独立恢复键', await until("!!document.querySelector('.ddp-lkc .dd-restore-one') && document.querySelector('.ddp-lkc .changed')?.textContent.includes('#F3E4D6')",3000))
      await click('.dd-tkr.fnt')
      const localFont = '.dd-fnt.sys[aria-pressed=false]'
      const hasFont = await page("!!document.querySelector('"+localFont+"')")
      if (hasFont) {
        await click(localFont)
        check('字体子页标记更换后的字体并提供具体恢复目标', await until("!!document.querySelector('.dd-fph .dd-change-dot') && document.querySelector('.dd-fph .dd-restore-one').title.startsWith('恢复为 ')",3000))
      }
      await click('.dd-fph button', '返回')
      await capture('theme')
      if (hasFont) {
        await click('.dd-setting-line:has(.dd-tkr.fnt) .dd-restore-one')
        check('恢复字体保留配色草稿',await until("!document.querySelector('.dd-tkr.fnt .dd-change-dot') && document.querySelector('.ddp-look .dd-restore-all')?.innerText==='全部恢复 1'",3000))
      }
      await page("document.querySelector('.ddp-lkc .dd-restore-one').focus()")
      await enter()
      check('配色单项恢复焦点归还同行控件',await until("document.activeElement.matches('.ddp-lkc input[type=color]')",1500))
      await reviewShot('06b-配色恢复焦点')
      await historyKey(false)
      const colorUndo = await until("document.querySelector('.ddp-lkc input').value==='#f3e4d6'",1500)
      check('U2 取色器原焦点撤销主题草稿恢复',colorUndo)
      if (!colorUndo) await undoRestore('已恢复为 #fffaf3')
      check('撤销颜色恢复后保留本次配色', await until("document.querySelector('.ddp-lkc input').value==='#f3e4d6'",3000))
      await click('.dd-sheet [role=tab]', '微调')
      await changeInput('.ddp-lktw input[type=range]', '20')
      check('微调和配色共用计数，滑块保留文件值刻度',await until("document.querySelector('.ddp-look .dd-restore-all')?.innerText==='全部恢复 2' && !!document.querySelector('.ddp-lktw .dd-sl-base')",3000))
      await page("document.querySelector('.ddp-lktw .lbl>span').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))")
      check('双击微调名字恢复单个滑块',await until("document.querySelector('.ddp-lktw input').value==='12' && document.querySelector('.ddp-look .dd-restore-all')?.innerText==='全部恢复 1'",3000))
      await page("document.querySelector('.ddp-lktw input').focus()")
      await historyKey(false)
      const tweakUndo = await until("document.querySelector('.ddp-lktw input').value==='20'",1500)
      if (tweakUndo) await historyKey(true)
      check('U2 微调滑块撤销和重做单项恢复',tweakUndo && await until("document.querySelector('.ddp-lktw input').value==='12'",1500))
      await click('.ddp-look .dd-restore-all')
      check('主题全部恢复后去除所有草稿',await until("!document.querySelector('.ddp-look .dd-restore-all')",3000))
      await historyKey(false)
      const themeBack = await until("document.querySelector('.ddp-look .dd-restore-all')?.textContent.includes('1')",2000)
      if (themeBack) await historyKey(true)
      check('U2 整套主题全部恢复可连续撤销重做',themeBack && await until("!document.querySelector('.ddp-look .dd-restore-all')",2000))
      await page(closeSheet)
      await menu()
      await click('.dd-pm [role=menuitemcheckbox]','多设备')
      const selectedDevice = (id, selected) => until("document.querySelector('.dd-pm [data-size=\""+id+"\"]')?.getAttribute('aria-checked') === '"+selected+"' && !document.querySelector('.dd-pm [data-size]:disabled')",3000)
      check('开启多设备立即保存默认组合', await selectedDevice('390x844', true) && JSON.parse(fs.readFileSync(path.join(dir,'page-settings.json'),'utf8')).devices.join() === '390x844')
      const deviceToast = text => until("Array.from(document.querySelectorAll('.dd-pres:not(.out)>.ddp-toast')).some(e=>e.textContent.includes("+JSON.stringify(text)+") && [...e.querySelectorAll('button')].some(b=>b.textContent.startsWith('撤销')))",1500)
      check('开启多设备提供撤销',await deviceToast('1 台设备'))
      await sleep(300)
      const savedBeforeClear = fs.readFileSync(path.join(dir,'page-settings.json'),'utf8')
      const deviceRevision = () => page("fetch("+JSON.stringify(stateUrl)+").then(r=>r.json()).then(s=>s.rev)")
      const revBeforeClear = await deviceRevision()
      await click('.dd-pm [data-size="390x844"]')
      const stayed = await selectedDevice('390x844',false)
      check('R3 清空最后一台仍是草稿，子页可取消或应用',stayed &&
        await page("document.querySelector('.dd-device-actions button.pri')?.textContent==='应用'") &&
        savedBeforeClear===fs.readFileSync(path.join(dir,'page-settings.json'),'utf8') && await deviceRevision()===revBeforeClear)
      await reviewShot('R3-清空设备')
      if (stayed) {
        await click('.dd-device-actions button','取消')
        await menu()
        await click('.dd-pm [data-setting=devices] button')
        await selectedDevice('390x844',true)
        await click('.dd-pm [data-size="390x844"]')
        await click('.dd-device-actions .pri')
        check('R3 应用空组合关闭菜单并只写一次',await until("!document.querySelector('.dd-pm')",2000) &&
          JSON.parse(fs.readFileSync(path.join(dir,'page-settings.json'),'utf8')).devices.length===0 && await deviceRevision()===revBeforeClear+1)
        check('关闭多设备提供撤销',await deviceToast('已关闭多设备'))
        await clickElement("document.querySelector('.ddp-dock .dd-cmd')")
        await until("document.activeElement.matches('.dd-pal input')",2000)
        await chrome.cdp('Input.insertText',{text:'多设备'},sessionId)
        await until("document.querySelector('.dd-pal .dd-pr.hi')?.textContent.includes('多设备')",2000)
        await enter()
        await selectedDevice('390x844',false)
        await click('.dd-pm [data-size="820x1180"]')
        check('R3 命令面板选设备实时预览，取消恢复关闭状态',await until("[...document.querySelectorAll('.ddp-cell iframe.cur')].some(f=>f.clientWidth===820)",4000) &&
          JSON.parse(fs.readFileSync(path.join(dir,'page-settings.json'),'utf8')).devices.length===0)
        await pressKey('Escape',27)
        await until("!document.querySelector('.dd-pm')",2000)
        await menu()
      }
      await click('.dd-pm [role=menuitemcheckbox]','多设备')
      await selectedDevice('390x844',true)
      const deviceFile = () => fs.readFileSync(path.join(dir,'page-settings.json'),'utf8')
      const originalDevices = deviceFile()
      const entryRev = await page("fetch("+JSON.stringify(stateUrl)+").then(r=>r.json()).then(s=>s.rev)")
      const exits = ['取消','×','菜单外','Esc']
      const trials = [true,false].flatMap(add => exits.map(exit => ({add,exit})))
      for (const trial of trials) {
        const { add, exit } = trial
        const device = add ? '884x1104' : '390x844'
        await page("document.querySelector('.dd-pm [data-size=\""+device+"\"]').focus()")
        await enter()
        const previewed = await selectedDevice(device,add)
        if (exit==='菜单外') {
          // A single preview fills its viewport and hides the multi-device zoom control.
          // Click actual host background outside the menu in either layout.
          const point = await page(`(() => {
            for (let y=10; y<innerHeight; y+=20) for (let x=10; x<innerWidth; x+=20) {
              const el=document.elementFromPoint(x,y)
              if (el && !el.closest('.dd-pm,.dd-pj,button,a,input,textarea,iframe,[role=button],[contenteditable=true]') &&
                  (el.closest('.ddp-stage') || ['BODY','MAIN'].includes(el.tagName))) return {x,y}
            }
          })()`)
          if (!point) throw Error('找不到菜单外的画布空白')
          for (const type of ['mousePressed','mouseReleased']) await chrome.cdp('Input.dispatchMouseEvent',{type,...point,button:'left',clickCount:1},sessionId)
        }
        else if (exit==='Esc') await pressKey('Escape',27)
        else await click(exit==='取消' ? '.dd-device-actions button' : '.dd-pm-head .dd-x')
        await until("!document.querySelector('.dd-pm')",2000)
        await menu()
        const revision = await page("fetch("+JSON.stringify(stateUrl)+").then(r=>r.json()).then(s=>s.rev)")
        check('R3 '+(add?'加选':'清空')+'后'+exit+'还原组合且无历史写入',previewed && deviceFile()===originalDevices && revision===entryRev)
        if (exit==='取消') await shot('review-device-cancel',await page(pane))
        if (deviceFile()!==originalDevices) { await click('.dd-pm-head [aria-label^=撤销]'); await until("document.querySelector('.dd-pm [data-setting=devices]')?.innerText.includes('1')",2000) }
        if(trial!==trials.at(-1)) await click('.dd-pm [data-setting=devices] button')
      }
      await click('.dd-pm [data-setting=devices] button')
      await click('.dd-pm [data-size="884x1104"]')
      await selectedDevice('884x1104',true)
      await click('.dd-pm [data-size="820x1180"]')
      await selectedDevice('820x1180',true)
      for (const w of [360,560,900]) for (const theme of [true,false]) {
        await page(`document.querySelector('.dd-proj').closest('.ddp').style.maxWidth='${w}px';document.body.toggleAttribute('data-ds-dark-theme',${theme})`)
        await sleep(220)
        check('设备菜单无横向溢出 '+w+' '+(theme?'深':'浅'), await page("(()=>{const e=document.querySelector('.dd-pm'),r=e.getBoundingClientRect(),p=e.closest('.ddp').getBoundingClientRect();return e.scrollWidth<=e.clientWidth+1 && r.left>=p.left-1 && r.right<=p.right+1})()"))
      }
      await capture('devices')
      await click('.dd-mback')
      check('R3 返回后主菜单保留设备草稿，点应用前无写入',deviceFile()===originalDevices && await deviceRevision()===entryRev &&
        await page("document.querySelector('.dd-device-actions .pri')?.textContent==='应用'"))
      check('画布左上显示设计名', await page("document.querySelector('.dd-pj b').textContent.trim().length>0 && document.querySelector('.dd-pj b').textContent!=='页面设置'"))
      await capture('g-device-draft')
      await click('.dd-device-actions button:last-child')
      const frames = "[...document.querySelectorAll('.ddp-cell iframe.cur')].map(f=>[f.clientWidth,f.clientHeight].join('x')).sort().join(',')"
      check('手机、折叠展开、平板三个真实视口', await until(frames+"==='390x844,820x1180,884x1104'",8000), await page(frames))
      check('各设备并排且可独立操作', await page("(()=>{const a=[...document.querySelectorAll('.ddp-cell')];return a.length===3 && a.every((e,i)=>!e.querySelector('.ddp-shield')&&(!i||e.offsetLeft>a[i-1].offsetLeft+a[i-1].offsetWidth))})()"))
      const tablet = "[...document.querySelectorAll('.ddp-cell iframe.cur')].find(f=>f.clientWidth===820)"
      await clickElement(tablet)
      const tabletFocused = await page("document.activeElement===("+tablet+")")
      await historyStroke(false,true)
      const deviceUndo = await until("document.querySelectorAll('.ddp-cell iframe.cur').length<3",3000)
      check('U1 点击平板预览后直接撤销设备组合',tabletFocused && deviceUndo,JSON.stringify({tabletFocused,deviceUndo,focus:await page('document.activeElement.className'),frames:await page(frames)}))
      if (deviceUndo) {
        await until("!!document.querySelector('.ddp-cell iframe.cur')",3000)
        await clickElement("document.querySelector('.ddp-cell iframe.cur')")
        const phoneFocused = await page("document.activeElement.matches('.ddp-cell iframe.cur')")
        await historyStroke(true,false)
        check('U1 点击手机预览后直接重做设备组合',phoneFocused && await until(frames+"==='390x844,820x1180,884x1104'",5000))
      }
      await menu()
      check('自动尺寸随类型计一项，多设备开关与自选组合各计一项', await until(countIs(3),3000))
      await click('.dd-pm [data-setting=devices] .dd-restore-one')
      check('单独恢复设备组合保留多设备开关', await until(countIs(2) + " && document.querySelector('.dd-pm .dd-multi button').getAttribute('aria-checked')==='true' && document.querySelectorAll('.ddp-cell iframe.cur').length===1",4000))
      await undoRestore('已恢复为 390 × 844')
      check('撤销设备组合恢复后三块真实视口重现', await until(countIs(3)+' && '+frames+"==='390x844,820x1180,884x1104'",6000))
      await click('.dd-pm .dd-restore-all')
      check('一次全部恢复同时写回页面与设备，开关回到关', await until("!!document.querySelector('.dd-pm') && !document.querySelector('.dd-pm .dd-restore-all') && document.querySelector('.dd-pm .dd-multi button').getAttribute('aria-checked')==='false'",4000))
      await undoRestore('已恢复 3 项')
      check('一次撤销同时找回类型、尺寸和设备组合', await until(countIs(3)+' && '+frames+"==='390x844,820x1180,884x1104'",6000))
      await click('.dd-device-actions button','取消')
      const frameAt = i => "document.querySelectorAll('.ddp-cell iframe.cur')["+i+"]"
      const moved = await inPage(frameAt(0),"scrollTo({top:160,behavior:'instant'}); scrollY")
      check('滚动手机独立于另外两台设备', moved > 0 && await inPage(frameAt(1),'scrollY') === 0 && await inPage(frameAt(2),'scrollY') === 0)
      await inPage(frameAt(0),"scrollTo({top:0,behavior:'instant'})")
      await page("document.querySelector('.dd-msg .dd-x')?.click()")
      await capture('canvas')
      const pickScope = async value => {
        await page(openSheet('导出','export','/图片/'))
        await page(`(()=>{const s=document.querySelector('.dd-sheet .dd-device-scope select');s.value=${JSON.stringify(value)};s.dispatchEvent(new Event('change',{bubbles:true}))})()`)
        await sleep(250)
      }
      const exportNames = () => fs.readdirSync(path.join(dir,'exports'),{withFileTypes:false}).filter(n=>n.endsWith('.png'))
      const exportCount = async n => {
        const start = Date.now()
        while(Date.now()-start<30000) {
          if(fs.existsSync(path.join(dir,'exports')) && exportNames().length>=n) break
          await sleep(250)
        }
        return fs.existsSync(path.join(dir,'exports')) ? exportNames() : []
      }
      await pickScope('820x1180')
      await page(closeSheet)
      await page(palTool('文字'))
      await sleep(250)
      const editCursor = await Promise.all([0,1,2].map(async i => {
        const frame = frameAt(i)
        return [await page(frame + '.clientWidth'), await inPage(frame, 'document.documentElement.style.cursor')]
      }))
      check('只选平板改字时，仅平板进入文字编辑', editCursor.every(([w, cursor]) => (w === 820) === (cursor === 'text')) && await page("document.querySelector('.dd-edbar').textContent.includes('文字对所有设备生效')"), JSON.stringify(editCursor))
      await capture('text-scope')
      await page(palTool('文字'))
      await pickScope('884x1104')
      await page(exportJs('img','/无设备框/'))
      const one = await exportCount(1)
      check('只导出指定折叠屏的 PNG',one.length === 1 && one[0].includes('884x1104'),String(one))
      await pickScope('')
      await page(exportJs('img','/无设备框/'))
      const all = await exportCount(4)
      check('导出全部设备实图像素匹配三个 CSS 视口', ['390x844','884x1104','820x1180'].every(size => {
        const name = all.find(n => n.includes(size))
        if (!name) return false
        const png = fs.readFileSync(path.join(dir, 'exports', name))
        const [w,h] = size.split('x').map(Number)
        const scale = png.readUInt32BE(16) / w
        return scale >= 1 && png.readUInt32BE(20) === h * scale
      }), String(all))
      for (const format of ['pdf', 'pptx']) {
        if (format === 'pdf') await page(`(() => { const original = window.fetch; window.fetch = function(url, opts) {
          if (String(url).endsWith('/api/doc') && opts?.body) {
            const payload = JSON.parse(opts.body)
            if (payload.done && payload.name.includes('820x1180')) { window.fetch = original; return Promise.resolve(new Response('{"error":"test-once"}', {status:503})) }
          }
          return original.apply(this, arguments)
        } })()`)
        await page(exportJs(format))
        if (format === 'pdf') {
          const partial = await until("document.querySelectorAll('[data-export-ok=true]').length===2 && document.querySelector('[data-export-ok=false]')?.dataset.exportDevice==='820x1180'", 30000)
          const successes = fs.readdirSync(path.join(dir, 'exports')).filter(f => f.endsWith('.pdf'))
          check('单台设备导出失败，已成功的文件仍可打开', partial && successes.length === 2)
          if (partial) {
            await capture('device-pdf-partial')
            await page("document.querySelector('[data-export-ok=false] button').click()")
            await until("document.querySelectorAll('[data-export-ok=true]').length===3", 30000)
            check('只重试平板，其余两份 PDF 原路径保留', successes.every(f => fs.existsSync(path.join(dir, 'exports', f))))
          }
        }
        const ready = await until("document.querySelectorAll('.dd-export-results p button').length === 3", 30000)
        const files = fs.readdirSync(path.join(dir, 'exports')).filter(f => f.endsWith('.' + format))
        check('多设备 ' + format + ' 可分别打开三份文件', ready && files.length === 3, JSON.stringify(files))
        if (ready && format === 'pdf') {
          check('导出结果独立于检查卡', await page("document.querySelectorAll('.dd-export-results [data-export-device]').length===3 && !document.querySelector('.dd-xck [data-export-device]')"))
          const dock = await page("(()=>{const b=document.querySelector('.ddp-dock [data-tip]');b?.dispatchEvent(new PointerEvent('pointerover',{bubbles:true}));return !!b})()")
          await sleep(450)
          check('导出抽屉打开时，工具坞悬停不遮底栏动作',dock && await page("!!document.querySelector('.dd-sheet footer button') && !document.querySelector('.ddp-tipbox:not(.pane).on')"))
          await capture('device-pdf-results')
        }
      }
      await page(closeSheet)
      await click('.ddp-dock button[data-tip="数据"]')
      await click('.ddp-data [role=switch]')
      const input = '.ddp-data input[aria-label=title]'
      await page("(()=>{const x=document.querySelector("+JSON.stringify(input)+");x.focus();x.value='燕麦拿铁';x.blur()})()")
      check('模拟数据修改文字与开关计两项，仅文字有恢复键', await until("document.querySelector('.ddp-data .dd-restore-all')?.textContent==='全部恢复 2' && document.querySelectorAll('.ddp-data .dd-restore-one').length===1",3000))
      await clearToast()
      await capture('mock-fields')
      await page("document.querySelector('.ddp-data .dd-restore-one').focus()")
      await enter()
      check('数据单项恢复焦点归还同行控件',await until("document.activeElement.matches('.ddp-data input[aria-label=title]')",1500))
      await reviewShot('06c-数据恢复焦点')
      check('模拟数据单字段恢复不影响开关', await until("document.querySelector('.ddp-data input[aria-label=title]').value==='桂花拿铁' && document.querySelector('.ddp-data [role=switch]').getAttribute('aria-checked')==='false'",3000))
      await undoRestore('已恢复为 桂花拿铁')
      check('模拟数据单字段恢复可撤销',await until("document.querySelector('.ddp-data input[aria-label=title]').value==='燕麦拿铁'",3000))
      const reset = '.ddp-data .dd-restore-all'
      await until(`!document.querySelector('${reset}').disabled`,3000)
      await click(reset)
      check('重置前确认影响所有屏', await until("document.querySelector('.dd-confirm[open]')?.textContent.includes('所有屏')",2000))
      check('全屏模拟数据确认框完整显示在设计台内', await page(confirmInsidePane))
      check('确认框默认焦点是取消', await page("document.activeElement===document.querySelector('.dd-confirm footer .ghost')"))
      await capture('mock-reset')
      await click('.dd-confirm .dd-sf .ghost')
      check('取消后保留本次模拟数据', await page("document.querySelector('.ddp-data [role=switch]').getAttribute('aria-checked') === 'false'"))
      await click(reset)
      await click('.dd-confirm .dd-sf .pri')
      check('确认后收到重置结果再报成功', await until("document.querySelector('.ddp-data [role=switch]')?.getAttribute('aria-checked') === 'true' && document.querySelector('.dd-msg')?.textContent.includes('已恢复为初始数据')",3000))
      await page(closeSheet)
      await undoRestore('已恢复为初始数据')
      await historyKey(true)
      await click('.ddp-dock button[data-tip="数据"]')
      const redoneData = await until("document.querySelector('.ddp-data input[aria-label=title]')?.value==='桂花拿铁' && document.querySelector('.ddp-data [role=switch]')?.getAttribute('aria-checked')==='true'",2000)
      check('U2 面板关闭后仍可键盘重做模拟数据恢复',redoneData)
      if (redoneData) { await page("document.querySelector('.ddp-data .dd-x').focus()"); await historyKey(false) }
      await page(closeSheet)
      await click('.ddp-dock button[data-tip="数据"]')
      check('关闭数据面板后撤销整组恢复，重新打开仍有两个改动',await until("document.querySelector('.ddp-data .dd-restore-all')?.innerText==='全部恢复 2'",4000))
      await page(closeSheet)
      await click('.ddp-dock button[data-tip="数据"]')
      const expanded = await until("!!document.querySelector('.ddp-data .fold[aria-expanded=true]')",2000)
      await clickElement("document.querySelector('.ddp-data .dd-sh')")
      await pressKey('Escape',27)
      check('K1 数据分组展开时 Esc 关闭数据面板',expanded && await until("!document.querySelector('.ddp-data')",1500))
      await shot('review-data-esc',await page(pane))
      await page(closeSheet)
      const metadata = JSON.parse(fs.readFileSync(path.join(dir,'page-settings.json'),'utf8'))
      check('设计文件保留原画幅与所选设备', metadata.screens['settings.html'].original.size==='1460x1100' && metadata.devices.length===3)
      const display = async dark => {
        const { targetKey } = await page(`fetch(${JSON.stringify(stateUrl)}).then(r=>r.json())`)
        const payload = JSON.stringify({session:sid,targetKey,display:{dark,fit:!dark}})
        return page(`fetch('/dsh-design-studio/api/view',{method:'POST',headers:{'Content-Type':'application/json'},body:${JSON.stringify(payload)}}).then(r=>r.json())`)
      }
      await display(true)
      const historicNumber = await page("fetch('/dsh-design-studio/api/history?session='+encodeURIComponent("+JSON.stringify(sid)+")).then(r=>r.json()).then(v=>v.versions[0].n)")
      fs.writeFileSync(path.join(dir,'site.css'), 'h1{letter-spacing:1px}[data-theme=\"dark\"] body{background:#18212b;color:white}')
      fs.writeFileSync(path.join(dir,'other.css'), '/* current */')
      await kind('poster')
      await menu()
      check('海报禁用多设备并提示固定画幅', await page("!!document.querySelector('.dd-pm [title*=固定画幅] button:disabled')"))
      check('G1 固定画幅已选设备可见且蓝点等于恢复数',await page("(()=>{const m=document.querySelector('.dd-pm');return m.querySelector('.dd-multi').innerText.includes('3 台') && m.querySelectorAll('.dd-change-dot').length===Number(m.querySelector('.dd-restore-all').textContent.match(/\\d+/)[0])})()"))
      await capture('hidden-device-count')
      await click('.dd-pm .dd-restore-all')
      check('海报上全部恢复同时清空隐藏的已存设备',await until("!document.querySelector('.dd-pm .dd-restore-all')",2000) && !JSON.parse(fs.readFileSync(path.join(dir,'page-settings.json'),'utf8')).devices.length)
      await capture('hidden-devices-restored')
      await click('.dd-pm-head button[aria-label^=撤销]')
      check('一次撤销找回海报及原设备组合',await until("document.querySelector('.dd-pm [data-setting=kind]')?.textContent.includes('海报')",2500) && JSON.parse(fs.readFileSync(path.join(dir,'page-settings.json'),'utf8')).devices.length===3)
      await click(btn)
      await display(false)
      const versions = await page("fetch('/dsh-design-studio/api/history?session='+encodeURIComponent("+JSON.stringify(sid)+")).then(r=>r.json()).then(v=>v.versions)")
      const historical = versions.find(v=>v.n===historicNumber && v.viewports?.['settings.html']?.kind==='app' && v.devices?.length===3)
      check('C03 版本保存设备组合及当时的画幅',!!historical)
      if (historical) {
        await click('.ddp-stage button[data-tip="版本"]')
        check('G5 版本卡直接显示撤销和操作名称',await until("[...document.querySelectorAll('.dd-vc .src')].some(e=>e.textContent==='撤销页面设置')",2000))
        await capture('named-history')
        await click('.ddp-hist .dd-vc','第 '+historical.n+' 版')
        await click('.ddp-dock .dd-bt.ghost')
        const expected = historical.viewports['settings.html']
        const frames = await until("(()=>{const a=[...document.querySelectorAll('.ddp-cmp .dd-cmp-frame iframe.cur')];return a.length===2 && a.map(f=>[f.clientWidth,f.clientHeight])})()",8000)
        check('C03 对比两侧 iframe 实际画幅分别属于历史和当前版',frames && frames[0].join() === [expected.w,expected.h].join() && frames[0].join()!==frames[1].join(),JSON.stringify(frames))
        const cmpFrames = ".ddp-cmp .dd-cmp-frame iframe.cur"
        const deadline = Date.now() + 8000
        let themes
        do {
          themes = await Promise.all([0,1].map(i => inPage("document.querySelectorAll('"+cmpFrames+"')["+i+"]", "document.documentElement.dataset.theme || 'light'")))
          if (themes[0] === 'dark' && themes[1] === 'light') break
          await sleep(150)
        } while (Date.now() < deadline)
        check('历史深色与当前浅色分别渲染', themes[0] === 'dark' && themes[1] === 'light', JSON.stringify(themes))
        const cmpRoot = "document.querySelector('.ddp-cmp').closest('.ddp')"
        const priorWidth = await page(cmpRoot+".style.maxWidth")
        await page(cmpRoot+".style.maxWidth='1200px'")
        await sleep(600)
        const shifted = await page("(()=>{const e=document.querySelector('.ddp-cmp').closest('.ddp-single');return {right:e.style.right,x:parseFloat(getComputedStyle(e).translate),width:e.closest('.ddp').clientWidth}})()")
        check('宽栏版本对比用位移给历史侧栏让位',shifted.width>1000 && !shifted.right && shifted.x<0,JSON.stringify(shifted))
        await reviewShot('07-版本对比侧栏')
        const compareMove=await page(`(async()=>{
          const stage=document.querySelector('.ddp-cmp').closest('.ddp-stage'),single=stage.querySelector('[data-view=compare]>.ddp-single')
          stage.querySelector('.dd-sheet .dd-x').click()
          const end=performance.now()+700
          while(performance.now()<end){
            const move=single.getAnimations().find(a=>a.transitionProperty==='translate')
            if(move){move.pause();move.currentTime=move.effect.getTiming().duration*.45;return parseFloat(getComputedStyle(single).translate)}
            await new Promise(requestAnimationFrame)
          }
          return 0
        })()`)
        check('开关历史侧栏时版本对比存在真实移动中间帧',compareMove<0 && compareMove>-170,String(compareMove))
        await reviewShot('07b-版本对比让位中间帧')
        await page("document.querySelector('.ddp-cmp').closest('.ddp-single').getAnimations().forEach(a=>a.play())")
        await until("!document.querySelector('.dd-sheet')",3000)
        await click('.ddp-stage button[data-tip="版本"]')
        await page(cmpRoot+".style.maxWidth="+JSON.stringify(priorWidth))
        await capture('c03-compare')
        await click('.ddp-dock button','回到这一版')
        await until("!!document.querySelector('.dd-confirm[open]')",3000)
        check('G3 还原清单主次有序且只列非零操作',await page("(()=>{const d=document.querySelector('.dd-confirm');return d.innerText.includes('将恢复') && !/归档|补回 0|page-settings.json/.test(d.innerText) && [...d.querySelectorAll('details:not([open]) summary')].some(s=>s.textContent.includes('不会改动'))})()"))
        await capture('restore-confirm')
        await click('.dd-confirm details:not([open]) summary')
        check('还原清单列出页面引用的样式与不会恢复的文件',await page("document.querySelector('.dd-confirm').innerText.includes('site.css') && document.querySelector('.dd-confirm').innerText.includes('other.css')"))
        await capture('restore-plan')
        await click('.dd-confirm .dd-sf .pri')
        const summary = await until("document.querySelector('.dd-msg')?.innerText.includes('已回到第') && document.querySelector('.dd-msg').innerText", 4000)
        check('回退完成提示与已还原和跳过的文件一致', /恢复 [1-9]\d* 个文件/.test(summary) && summary.includes('其他文件未改动') && fs.readFileSync(path.join(dir,'site.css'),'utf8').includes('letter-spacing:0') && fs.readFileSync(path.join(dir,'other.css'),'utf8')==='/* current */', String(summary))
        await capture('restore-result')
        await page(closeSheet)
      }
      await open(file)
      await until("document.querySelector('.dd-pj b')?.textContent.includes('settings.html')",5000)
      await click('.ddp-dock button[data-tip="整套主题"]')
      await click('.dd-sheet [role=tab]', '全局样式')
      await changeInput('.ddp-lkc input[type=color]', '#f3e4d6')
      const localSave = ".ddp-look footer .go"
      if (await page("!document.querySelector("+JSON.stringify(localSave)+").disabled")) await click(localSave)
      for (const tab of ['全局样式','微调','风格']) {
        await click('.dd-sheet [role=tab]',tab)
        if(tab==='风格') await click('.dd-stg .ddp-sc')
        check('G2 单文件'+tab+'主操作是加入对话，保存限制仅悬停可见',await page("(()=>{const f=document.querySelector('.ddp-look footer');return !f.innerText.includes('文件夹') && [...f.querySelectorAll('button.pri')].some(b=>b.textContent==='加入对话' && !b.disabled) && f.querySelector('button.go:disabled')?.dataset.tipD?.includes('文件夹') && (!f.querySelector('.dd-restore-all') || f.firstElementChild.matches('.dd-restore-all'))})()"))
        await capture(tab==='全局样式' ? 'single-file-theme' : tab==='风格' ? 'single-file-style' : 'single-file-tweak')
      }
      await page(closeSheet)
      const plain = path.join(dir,'plain.html')
      fs.writeFileSync(plain,'<!doctype html><title>Plain</title><h1>Plain</h1>')
      await open(plain)
      await until("document.querySelector('.dd-pj b')?.textContent==='plain.html'",5000)
      await click('.ddp-dock button[data-tip="整套主题"]')
      await click('.dd-sheet [role=tab]','风格')
      await page("document.querySelector('.dd-stg .ddp-sc').focus()")
      await enter()
      check('R7 无公共样式表的单文件风格页只显示取消和加入对话',await page("[...document.querySelectorAll('.ddp-look footer button')].map(b=>b.textContent).join()==='取消,加入对话' && !!document.querySelector('.ddp-look footer .pri:enabled')"))
      await capture('R7-不可试穿')
      await page(closeSheet)
      await open(file)
      await until("document.querySelector('.dd-pj b')?.textContent==='settings.html'",5000)
      await menu(true)
      check('G6 单文件左上文件名菜单根层就有两种打开入口',await page("document.querySelector('.dd-pj b').textContent==='settings.html' && ['打开 HTML…','打开设计文件夹'].every(label=>[...document.querySelectorAll('.dd-pm [role=menuitem]')].some(e=>e.textContent===label))"))
      await capture('open-menu')
      await pressKey('Escape',27)
      const mixed = path.join(tmp, 'work', 'mixed-export')
      fs.mkdirSync(mixed, { recursive:true })
      const sample = (kind, title) => '<!doctype html><meta name="dsh-design" content="' + kind + '"><title>' + title + '</title><style>body{font:32px sans-serif;background:#eff4f7;color:#193e51;margin:32px}.wide{display:none}@media(min-width:900px){.wide{display:block}.narrow{display:none}}</style><h1>' + title + '</h1><p class="wide">桌面布局</p><p class="narrow">手机布局</p>'
      fs.writeFileSync(path.join(mixed, 'index.html'), sample('app 390x844', '手机页'))
      fs.writeFileSync(path.join(mixed, 'desktop.html'), sample('web 1280x800', '桌面页'))
      await open(mixed)
      await until("!!document.querySelector('iframe.cur[src*=\u0022desktop.html\u0022]')", 8000)
      await page(VIEW("document.querySelector('.ddp-menu .ls button[title=\u0022index.html\u0022]')"))
      check('单看手机页后导出混合画幅', await until("!!document.querySelector('.ddp-single iframe.cur[src*=\u0022index.html\u0022]')", 5000))
      await page(`window.docRows = []; window.docFetch = window.fetch; window.fetch = function(url,opts) {
        if (String(url).endsWith('/api/doc') && opts?.body) { const p = JSON.parse(opts.body); for (const row of p.pages || []) window.docRows.push({ key:row.key, w:row.w, h:row.h }) }
        return window.docFetch.apply(this, arguments)
      }`)
      try {
        for (const format of ['pdf','pptx']) {
          await page('window.docRows = []')
          await page(exportJs(format))
          const rows = await until('window.docRows.length === 2 && window.docRows', 25000)
          check(format + ' 按各页实际画幅截取手机和桌面布局', rows && rows.some(r => r.key === 'index.html' && r.w === 390 && r.h === 844) && rows.some(r => r.key === 'desktop.html' && r.w === 1280 && r.h === 800), JSON.stringify(rows))
          await until("!!document.querySelector('.dd-msg')?.innerText.includes('." + format + "')", 5000)
          await page(closeSheet)
        }
        const deck = fs.readdirSync(path.join(mixed, 'exports')).find(f => f.endsWith('.pptx'))
        if (deck) {
          const rows = await page('window.docRows')
          const i = rows.findIndex(r => r.key === 'desktop.html') + 1
          const jpg = spawnSync('unzip', ['-p',path.join(mixed,'exports',deck),'ppt/media/image'+i+'.jpeg'], {maxBuffer:8<<20})
          if (jpg.status === 0) fs.writeFileSync(path.join(SHOTS,'mixed-export-desktop.jpg'),jpg.stdout)
        }
      } finally { await page('window.fetch = window.docFetch; delete window.docFetch; delete window.docRows') }
      // 组件页的回车操作标为「加入对话」，一次回车就应得到待发草稿。
      const compDir = path.join(tmp,'work','component-draft')
      fs.mkdirSync(path.join(compDir,'components'), {recursive:true})
      const tpl = '<article><h1>{{title}}</h1></article><style>article{display:inline-block;margin:30px}h1{width:max-content}</style>'
      const cp = path.join(compDir,'component-test.html')
      const html = '<!doctype html><html><head><title>组件页</title></head><body><c-card title="周末徒步"></c-card></body></html>'
      fs.writeFileSync(path.join(compDir,'components','card.html'), tpl)
      fs.writeFileSync(cp, html)
      // 这个回归样例不要挤掉首页截图预置的六件最近作品。
      fs.utimesSync(cp, new Date(1), new Date(1))
      await setFullPane(false)
      await open(cp)
      await until("!!document.querySelector('iframe.cur[src*=\"component-test.html\"]')",8000)
      await page(palTool('文字'))
      await clickIn('component-test.html','h1')
      await until("document.querySelector('.dd-edbar.on')?.textContent.includes('加入对话')",3000)
      const requests = llmLog.length
      await chrome.cdp('Input.insertText', {text:'周末露营'}, sessionId)
      await pressKey('Enter', 13)
      const received = await until(`(${composerText}).includes('周末露营') && (${composerText}).includes('components/card.html')`,5000)
      check('组件文字按回车即加入对话，由用户发送，组件和页面保留原文', received && requests === llmLog.length && fs.readFileSync(cp, 'utf8') === html && fs.readFileSync(path.join(compDir,'components','card.html'),'utf8') === tpl)
      await clearComposer()
    } finally {
      await page(`document.querySelector('.dd-proj')?.closest('.ddp').style.removeProperty('max-width');document.body.toggleAttribute('data-ds-dark-theme',${dark})`)
      await setFullPane(wasFull)
      if (old.target?.file) {
        await open(old.target.directory ? old.target.root : old.target.file)
        const selector = 'iframe.cur[src*="' + encodeURIComponent(path.basename(old.target.file)) + '"]'
        if (!await until("!!document.querySelector(" + JSON.stringify(selector) + ")", 12000)) throw Error('页面设置测试未恢复原设计 ' + old.target.root)
      }
    }
  }
  const logCheck = () => {
    const errs = webLog.split('\n').filter((l) => /dsh-design-studio/i.test(l) && /error|fail|失败/i.test(l))
    check('DSH 日志里没有设计台的报错', !errs.length, errs.slice(0, 5).join('\n'))
  }
  // ⑮ 首页组件库（2.0）：页签「组件库」→ 每个组件一张能摸的卡片（沙盒 iframe）、分类筛选、「放进对话」→ 输入框里是「动效」标签、详情页看代码和配方
  const clearComposer = async () => {
    await page(`(() => { const el = document.querySelector('${composer}'); if (el) el.focus(); return 1 })()`)
    for (const type of ['keyDown', 'keyUp']) await chrome.cdp('Input.dispatchKeyEvent', { type, key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, modifiers: process.platform === 'darwin' ? 4 : 2, ...(type === 'keyDown' ? { commands: ['selectAll'] } : {}) }, sessionId)
    for (const type of ['keyDown', 'keyUp']) await chrome.cdp('Input.dispatchKeyEvent', { type, key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 }, sessionId)
    await sleep(300)
  }
  const tabClick = (where, name) => until(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(where + ' [role=tab]')})].find((x) => !x.closest('[inert],.ddp-page.leaving') && x.getClientRects().length && [...x.childNodes].find((c) => c.textContent.trim())?.textContent === ${JSON.stringify(name)}); if (b) b.click(); return !!b })()`, 5000)
  const openFrames = async () => {
    await page("document.querySelector('.dd-mine-more>button').click()")
    return until("[...document.querySelectorAll('.dd-mine-more [role=menuitem]')].find(b => b.textContent === '外壳')?.click() || document.querySelector('.ddp-frm')", 4000)
  }
  const openAssets = async (name) => {
    if (!await page(`!!document.querySelector('.ddp-page.current .ddp-library-page')`)) await tabClick('.dd-nav', '素材库')
    if (await page("!!document.querySelector('.ddp-page.current .ddp-library-page') && !document.querySelector('.ddp-page.current .ddp-assetbrowser')")) await tabClick('.dd-nav', '素材库')
    if (await page("!!document.querySelector('.ddp-page.current .ddp-library-page :is(.asset-back,.qback)')")) await page("document.querySelector('.ddp-page.current .ddp-library-page :is(.asset-back,.qback)').click()")
    await until(`!!document.querySelector('.ddp-page.current .ddp-assetseg')`, 5000)
    const selected = await tabClick('.ddp-assetseg', name)
    await page("document.querySelector('.ddp-page.current .ddp-library-page :is(.asset-back,.qback)')?.click()")
    return selected
  }
  const hoverLibraryTip = async (selector) => {
    const point = await page(`(() => { const b = document.querySelector(${JSON.stringify(selector)}), r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, name: b.dataset.tip, reason: b.dataset.tipD, disabled: b.getAttribute('aria-disabled') === 'true', opacity: Number(getComputedStyle(b).opacity) } })()`)
    await chrome.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x, y: point.y }, sessionId)
    const visible = await until(`(() => { const tip = document.querySelector(':is(.ddp-home,.dd-top)>.dd-tip-anchor .dd-pres:not(.out)>.ddp-tipbox.on'); return tip?.querySelector('b')?.textContent === ${JSON.stringify(point.name)} && (tip.querySelector('span')?.textContent || '') === ${JSON.stringify(point.reason || '')} })()`, 3000)
    await chrome.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 0, y: 0 }, sessionId)
    return visible && (!point.disabled || (!!point.reason && point.opacity < 1))
  }
  // v2.8 素材库筛选 = 索引行（client.js AssetIndex）：主维度文字页签放不下的收进「更多 N ▾」，计数在读屏名「名字（N）」里
  const idxRootSel = '.ddp-assetbrowser .asset-index'
  const readAssetIndex = async () => {
    if (!await until(`!!document.querySelector('${idxRootSel} .idx-l .idx-tab')`, 5000)) return null
    const order = await page(`[...document.querySelectorAll('${idxRootSel} .idx-measure .idx-tab')].map(x => x.textContent.trim())`)
    const visible = await page(`[...document.querySelectorAll('${idxRootSel} .idx-l .idx-tab')].map(b => { const m = /（(\\d+)）$/.exec(b.getAttribute('aria-label') || ''); return [b.firstChild.textContent.trim(), m ? +m[1] : -1] })`)
    let hidden = []
    if (await page(`!!document.querySelector('${idxRootSel} .idx-more')`)) {
      await page(`document.querySelector('${idxRootSel} .idx-more').click()`)
      await until(`!!document.querySelector('${idxRootSel} .idx-menu.cols button')`, 3000)
      hidden = await page(`[...document.querySelectorAll('${idxRootSel} .idx-menu.cols button')].map(b => [b.querySelector('span')?.textContent.trim(), +b.querySelector('em').textContent])`)
      await page(`document.querySelector('${idxRootSel} .idx-more').click()`)
      await until(`!document.querySelector('${idxRootSel} .idx-menu.cols')`, 2000)
    }
    const rows = new Map()
    for (const [name, n] of visible) rows.set(name, n)
    for (const [name, n] of hidden) if (!rows.has(name)) rows.set(name, n)
    return { order, rows }
  }
  // 按名字点一个索引页签：在行里直接点，收进「更多」就开菜单点（点完菜单自收）。返回读到的计数，没有返回 -1
  const pickAssetIndex = async (name) => page(`(async () => {
    const idx = document.querySelector('${idxRootSel}')
    if (!idx) return -1
    const num = b => { const m = /（(\\d+)）$/.exec(b?.getAttribute('aria-label') || ''); return m ? +m[1] : -1 }
    const direct = [...idx.querySelectorAll('.idx-l .idx-tab')].find(x => x.firstChild.textContent.trim() === ${JSON.stringify(name)})
    if (direct) { const n = num(direct); direct.click(); return n }
    const more = idx.querySelector('.idx-more')
    if (!more) return -1
    more.click()
    await new Promise(r => setTimeout(r, 250))
    const item = [...document.querySelectorAll('.idx-menu.cols button')].find(x => x.querySelector('span')?.textContent.trim() === ${JSON.stringify(name)})
    if (!item) { more.click(); return -1 }
    const n = +item.querySelector('em').textContent
    item.click()
    return n
  })()`)
  const motionCheck = async () => {
    const files = fs.readdirSync(path.join(ROOT, 'assets', 'motion')).filter((f) => f.endsWith('.html')).length
    const go = await openAssets('组件')
    const n = await until(`document.querySelectorAll('.ddp-mtwrap .ddp-assetcard').length >= ${files} && document.querySelectorAll('.ddp-mtwrap .ddp-assetcard').length`, 10000)
    // 只挂屏幕附近的组件页：顶上第一张挂着、最后一张还没挂；滚到底最后一张挂上、第一张摘掉；滚回来第一张又挂上
    const lazy = () => page(`(() => { const c = [...document.querySelectorAll('.ddp-mtwrap .ddp-assetcard')]; return { n: document.querySelectorAll('.ddp-mtwrap .ddp-assetcard iframe').length, first: !!c[0]?.querySelector('iframe'), last: !!c[c.length - 1]?.querySelector('iframe') } })()`)
    const toBd = (y) => page(`(() => { const m = document.querySelector('.ddp-lib .bd, .ddp-page.current .ddp-library-page .bd'); m.scrollTop = ${y}; return m.scrollTop })()`)
    await until(`!!document.querySelector('.ddp-mtwrap .ddp-assetcard iframe')`, 5000)
    await sleep(600)
    const ifr = await page(`(() => { const list = [...document.querySelectorAll('.ddp-mtwrap .ddp-assetcard iframe')]; return list.length > 0 && list.every((f) => f.getAttribute('sandbox') === 'allow-scripts allow-same-origin' && /\\/api\\/motion\\?f=[a-z0-9-]+\\.html&theme=(dark|light)&r=[0-9a-f]{10}$/.test(f.getAttribute('src'))) })()`)
    const opaque = await until(`(() => { const list = [...document.querySelectorAll('.ddp-mtwrap .ddp-assetcard iframe')]; return list.length > 0 && list.every((f) => { try { return f.contentDocument === null } catch { return true } }) })()`, 5000)
    const atTop = await lazy()
    check(`组件库：页签点进去 ${files} 张卡片都在，挂着的组件页都是沙盒且运行时保持不透明源`, go && n === files && ifr && opaque && atTop.n > 0, JSON.stringify({ go, n, files, ifr, opaque, atTop }))
    await toBd(1e7)
    await sleep(900)
    const atEnd = await lazy()
    await toBd(0)
    await sleep(900)
    const backTop = await lazy()
    check('组件库：只挂屏幕附近的组件页，滚到哪挂到哪、滚回来再挂上', atTop.first && !atTop.last && atTop.n < files && atEnd.last && !atEnd.first && atEnd.n < files && backTop.first && !backTop.last, JSON.stringify({ atTop, atEnd, backTop, files }))
    const head = await page(`fetch('/dsh-design-studio/api/motion?f=like-jelly.html').then((r) => ({ s: r.status, csp: r.headers.get('content-security-policy') || '' }))`)
    const bad = await page(`Promise.all(['../package.json', '_template.html', 'nope.html'].map((f) => fetch('/dsh-design-studio/api/motion?f=' + encodeURIComponent(f)).then((r) => r.status)))`)
    const cspSb = (head.csp || '').split(';').map((s) => s.trim()).find((s) => /^sandbox(?:\s|$)/i.test(s)) || ''
    const cspSbTokens = cspSb.split(/\s+/).slice(1)
    check('组件库：组件文件带精确 CSP sandbox allow-scripts（不含 allow-same-origin）、只认清单里的', head.s === 200 && cspSbTokens.length === 1 && cspSbTokens[0] === 'allow-scripts' && /default-src 'none'/.test(head.csp) && /frame-ancestors 'self'/.test(head.csp) && bad.every((x) => x === 404), JSON.stringify({ head, cspSbTokens, bad }))
    await sleep(3000)
    await shot('16-motion')
    // 鼠标停在组件卡片上（里面是 iframe）滚滚轮：列表要能往下滚，不能被卡片吃掉
    {
      const at = await page(`(() => { const f = document.querySelector('.ddp-mtwrap .ddp-assetcard iframe'), r = f.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } })()`)
      const top0 = await page(`document.querySelector('.ddp-lib .bd, .ddp-page.current .ddp-library-page .bd').scrollTop`)
      await chrome.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y }, sessionId)
      for (let i = 0; i < 4; i++) { await chrome.cdp('Input.dispatchMouseEvent', { type: 'mouseWheel', x: at.x, y: at.y, deltaX: 0, deltaY: 200 }, sessionId); await sleep(120) }
      await sleep(600)
      const top1 = await page(`document.querySelector('.ddp-lib .bd, .ddp-page.current .ddp-library-page .bd').scrollTop`)
      check('组件库：鼠标停在组件卡片上滚滚轮，列表往下滚（卡片不吃滚轮）', top1 > top0 + 100, JSON.stringify({ at, top0, top1 }))
      await page(`(() => { const m = document.querySelector('.ddp-lib .bd, .ddp-page.current .ddp-library-page .bd'); if (m) m.scrollTop = 0; return 1 })()`)
      await sleep(300)
    }
    {
      const fr = []
      const walk = (n) => { if (!n) return; fr.push(n.frame.url + (n.frame.unreachableUrl ? ' !' + n.frame.unreachableUrl : '')); for (const c of n.childFrames || []) walk(c) }
      walk((await chrome.cdp('Page.getFrameTree', {}, sessionId)).frameTree)
      // 沙盒 iframe 多半在单独的进程里（不在这页的 frame 树上）：再从浏览器的 target 列表里找
      for (const x of (await chrome.cdp('Target.getTargets', {}).catch(() => ({ targetInfos: [] }))).targetInfos) if (x.type === 'iframe') fr.push(x.url)
      const mine = fr.filter((u) => /\/api\/motion\?f=/.test(u))
      check('组件库：卡片里的组件真载出来了（没有出错页）', mine.length > 0 && !fr.some((u) => /^chrome-error:|!/.test(u)), JSON.stringify({ n: mine.length, bad: fr.filter((u) => /^chrome-error:|!/.test(u)).slice(0, 3) }))
    }
    await page(`(() => { const m = document.querySelector('.ddp-lib .bd, .ddp-page.current .ddp-library-page .bd'); if (m) m.scrollTop = 900; return 1 })()`)
    await sleep(2000)
    await shot('16-motion-scrolled')
    await page(`(() => { const m = document.querySelector('.ddp-lib .bd, .ddp-page.current .ddp-library-page .bd'); if (m) m.scrollTop = 0; return 1 })()`)
    // 分类：点「按钮」只剩按钮那几张，再点回「全部」
    const nBtn = await pickAssetIndex('按钮')
    await sleep(400)
    const shown = await page(`document.querySelectorAll('.ddp-mtwrap .ddp-assetcard').length`)
    await page(`[...document.querySelectorAll('.ddp-assetbrowser .asset-index .idx-l .idx-tab')].find(b => b.dataset.k === '')?.click(), 1`)
    await sleep(400)
    check('组件库：点「按钮」只剩按钮那几张，点回「全部」都回来', nBtn > 0 && shown === nBtn && await page(`document.querySelectorAll('.ddp-mtwrap .ddp-assetcard').length`) === files, JSON.stringify({ nBtn, shown }))
    // 放进对话：第一张（果冻点赞）→ 输入框里是「动效：果冻点赞」标签，整段带配方和源码路径；设计库不关（还能接着挑）
    await clearComposer()
    await page(`document.querySelector('.ddp-mtwrap .ddp-assetcard .put').click(), 1`)
    await sleep(800)
    const chip = await asChip('motion', '动效：果冻点赞', /〔动效组件〕/)
    const full = await page(composerText)
    check('组件库「加入对话」：输入框里是「动效：果冻点赞」标签，整段带配方和源码路径，组件库还开着', chip.ok && /〔动效组件〕果冻点赞（Jelly Like）/.test(full) && /配方：/.test(full) && /assets[\\/]motion[\\/]like-jelly\.html/.test(full) && await page(`!!document.querySelector('.ddp-mtwrap .ddp-assetgrid')`), chip.why + ' ' + full.slice(0, 300))
    await shot('16-motion-chip')
    await clearComposer()
    // 详情页：点名字 → 大舞台 + 代码（几行）/ 配方；左上返回回到列表
    await page(`document.querySelector('.ddp-mtwrap .ddp-assetcard .asset-open').click(), 1`)
    const rc = await until(`(() => { const p = document.querySelector('.ddp-mtd pre.rc'); return p ? p.textContent : '' })()`, 8000)
    await sleep(1500)
    await shot('16-motion-detail')
    await page(`[...document.querySelectorAll('.ddp-mtd .dd-seg button')][1].click(), 1`)
    const det = await until(`(() => { const p = document.querySelector('.ddp-mtd pre'); return p && p.textContent.includes('data-comp="like-jelly"') ? document.querySelector('.ddp-mtd .cdh span').textContent : '' })()`, 8000)
    const big = await page(`!!document.querySelector('.ddp-mtst.big iframe')`)
    check('组件库详情：大舞台、先看配方，切到代码（一个文件几行）', /^\d+ 行/.test(det || '') && (rc || '').length > 40 && big, JSON.stringify({ det, rc: (rc || '').slice(0, 40), big }))
    await page(`(() => { const b = [...document.querySelectorAll('.ddp-page.current .ddp-library-page :is(.asset-back,.qback)')].find((x) => x.getClientRects().length); if (b) b.click(); return !!b })()`)
    const backList = await until(`document.querySelectorAll('.ddp-mtwrap .ddp-assetcard').length > 0 && !document.querySelector('.ddp-mtd')`, 3000)
    check('组件库详情：左上返回回到列表', backList)
    const savedCard = '.ddp-assetcard[data-id="like-jelly"]'
    await page(`document.querySelector('${savedCard} .fav').click()`)
    const starred = await until(`document.querySelector('${savedCard} .fav')?.getAttribute('aria-pressed') === 'true'`, 3000)
    await tabClick('.dd-nav', '我的')
    await until(`!!document.querySelector('.ddp-mineseg')`, 3000)
    await tabClick('.ddp-mineseg', '收藏')
    const savedRow = '.ddp-insp .ddp-fav[data-id="like-jelly"]'
    const collected = await until(`document.querySelector('${savedRow} .fv')?.innerText.includes('果冻点赞')`, 5000)
    if (collected) await page(`document.querySelector('${savedRow} .fv').click()`)
    const savedDetail = await until(`document.querySelector('.ddp-mtd .asset-actions .fav')?.getAttribute('aria-pressed') === 'true'`, 3000)
    if (savedDetail) await page(`document.querySelector('.ddp-mtd .asset-back').click()`)
    check('组件卡的星同步到「我的 › 收藏」，从收藏打开详情再返回原位', starred && collected && savedDetail && await until(`!!document.querySelector('${savedRow}')`, 3000))
    // 组件库叠在首页上面：点的是组件库那层自己的「首页」（底下首页那排页签被盖住了，点它不算）
    await page(`(() => { const b = [...document.querySelectorAll('.dd-nav [role=tab]')].find((x) => x.getClientRects().length && x.innerText.trim() === '首页'); if (b) b.click(); return !!b })()`)
    check('组件库：点「首页」页签回到首页（组件库那层收起）', await until(`!document.querySelector('.ddp-page.current .ddp-library-page') && !!document.querySelector('.ddp-home')`, 3000))
  }
  // ⑯ 首页风格库（2.0）：20 套风格的展台卡、按类型 / 气质筛、悬停散开、点开详情（整套样板、试穿到当前设计、用这套开做）、Esc 先关详情
  const wallCheck = async () => {
    const want = JSON.parse(fs.readFileSync(path.join(ROOT, 'lib', 'showcase.json'), 'utf8'))
    await until(`!!document.querySelector('.ddp-newcard')`, 10000)
    // 首页顶上：没有大标题；「＋」里分「打开」「其他」两组，不再重复「新建设计」
    await sleep(1200)
    await shot('17-home')
    const opened = await openNew()
    await page(`[...document.querySelectorAll('.ddp-newsheet .np-ft button')].find(b => b.textContent.trim() === '取消')?.click()`)
    const calm = await until(`!document.querySelector('.ddp-newsheet') && document.activeElement?.matches('.new-design')`, 2000)
    await shot('17-home-calm')
    const again = await openNew()
    check('首页可反复打开新建面板，取消后焦点回到新建设计', opened && calm && again)
    // v2.8 纸页新建：主页面依次是类型、外观、参考、尺寸与位置四个分区；模板收进「外观」弹层
    await page(`document.querySelector('.ddp-newsheet .np-kinds>.np-kd[data-kind=app]')?.click(), 1`)
    const order = await page(`[...document.querySelectorAll('.ddp-newsheet .np-bd>.np-sec .np-sh h3')].map(x => x.textContent.trim()).join(',')`)
    await page(`document.querySelector('.ddp-newsheet .np-brow')?.click(), 1`)
    const tplTab = await until(`!!document.querySelector('.np-mdl.on .np-sheet [data-tab=template]')`, 3000)
    await closeNew()
    check('新建纸页：类型 → 外观 → 参考 → 尺寸与位置，模板在「外观」弹层里', order === '类型,外观,参考,尺寸与位置' && tplTab, JSON.stringify({ order, tplTab }))
    await shot('17-new-slim')
    check('首页保持清爽：只有新建卡和最近设计，不挂市场模板行', await page(`!document.querySelector('.ddp-home .ddp-market,.ddp-home .ddp-assetcard,.ddp-home .ddp-stylelib') && !!document.querySelector('.ddp-home .ddp-recent')`))
    await page(`document.querySelector('.home-more>button').click()`)
    const plus = await page(`[...document.querySelectorAll('.home-more [role=menuitem]')].map(b => b.innerText.trim()).join('|')`)
    const plusGroups = await page(`[...document.querySelectorAll('.home-more [role=group]')].map(g => g.getAttribute('aria-label')).join('|')`)
    await shot('17-home-more')
    check('顶栏加号分「打开」「其他」两组，不再重复新建设计，末尾提供怎么用', plusGroups === '打开|其他' && plus === '打开 HTML…|打开设计文件夹|打开现有项目|导入设计包（zip）|参考图…|设计规范…|无头浏览器|怎么用', plusGroups + ' / ' + plus)
    await pressKey('Escape', 27)
    const img = await page(`fetch('/dsh-design-studio/api/showcase?f=paceslip-1.webp').then((r) => ({ s: r.status, type: r.headers.get('content-type') }))`)
    const bad = await page(`Promise.all(['../showcase.json', 'nope.webp'].map((f) => fetch('/dsh-design-studio/api/showcase?f=' + encodeURIComponent(f)).then((r) => r.status)))`)
    const recent = await page(`document.querySelectorAll('.ddp-recentcard').length`)
    check('最近设计第一格是新建卡，最多显示六个作品', recent > 0 && recent <= 6 && await page(`!!document.querySelector('.ddp-recent .ddp-newcard:first-child')`))
    await page(`document.querySelector('.ddp-recent .ddp-sectionhead button').click()`)
    check('全部最近设计打开「我的 › 设计」', await until(`!!document.querySelector('.ddp-mineseg button:first-child[aria-selected=true]')`, 5000))
    await tabClick('.dd-nav', '首页')
    await openAssets('风格')
    const cards = '.ddp-page.current .ddp-stylelib .ddp-assetcard'
    await until(`document.querySelectorAll('${cards}').length >= ${want.length}`, 8000)
    const ids = await page(`[...document.querySelectorAll('${cards}')].map((c) => c.dataset.id)`)
    const community = ids.filter((id) => !want.some((x) => x.id === id))
    check('素材库包含全部自带风格，同一网格合入社区风格并去重', want.every((x) => ids.includes(x.id) && !ids.includes('orderg-x__' + x.id)) && new Set(ids).size === ids.length, JSON.stringify(ids))
    check('详情样板图可以读取，清单外的文件返回 404', img.s === 200 && /webp/.test(img.type || '') && bad.every((x) => x === 404))
    const sampleCount = await page(`[...document.querySelectorAll('${cards}')].filter((c) => !c.querySelector('img') && c.querySelector('.specimen .palette i') && c.querySelector('.specimen strong') && c.querySelector('.specimen .texture i')).length`)
    check('每张风格卡展示色板、字体、按钮和卡片材质', sampleCount === ids.length)
    await shot('17-styles')
    const search = '.ddp-assetbrowser .mkq input'
    await page(`(() => { const el = document.querySelector('${search}'); el.focus(); return true })()`)
    await chrome.cdp('Input.insertText', { text: '瑞士网格' }, sessionId)
    check('搜风格后留下匹配的小样', await until(`document.querySelectorAll('${cards}').length === 1 && document.querySelector('${cards}').dataset.id === 'swiss'`, 3000))
    await page(`(() => { const el = document.querySelector('${search}'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ''); el.dispatchEvent(new Event('input', { bubbles: true })) })()`)
    await until(`document.querySelectorAll('${cards}').length >= ${want.length}`, 3000)
    const moodIdx = await readAssetIndex()
    const counts = moodIdx ? moodIdx.order.map(name => moodIdx.rows.get(name) ?? -1) : []
    const partition = []
    for (let i = 1; i < counts.length; i++) {
      if (!counts[i]) continue
      await pickAssetIndex(moodIdx.order[i])
      const subset = await page(`[...document.querySelectorAll('${cards}')].map(c => c.dataset.id)`)
      check('气质筛选显示的卡数与计数一致（' + i + '）', subset.length === counts[i], JSON.stringify({ mood: moodIdx.order[i], n: counts[i], shown: subset.length }))
      partition.push(...subset)
    }
    await page(`[...document.querySelectorAll('.ddp-assetbrowser .asset-index .idx-l .idx-tab')].find(b => b.dataset.k === '')?.click()`)
    check('内置和社区风格各归入一组，计数总和与全部一致',
      counts.length > 1 && counts[0] === ids.length && partition.length === ids.length && ids.every(id => partition.includes(id)) && await page(`document.querySelectorAll('.ddp-assetbrowser .asset-index').length === 1`))
    check('风格小样大字与风格名一致', await page(`[...document.querySelectorAll('${cards}')].every(c => c.querySelector('.specimen strong').textContent === c.querySelector('.identity b').textContent)`))
    const sampleCard = cards + '[data-id="' + want[0].id + '"]'
    await until(`!!document.querySelector('${sampleCard} .asset-open')`, 3000)
    const nm = await page(`document.querySelector('${sampleCard} .asset-open').getAttribute('aria-label')`)
    const hits = await page(`(() => {
      const card = document.querySelector('${sampleCard}')
      card.scrollIntoView({ block: 'center' })
      return ['.cover', '.put', '.fav'].map((selector) => {
        const r = card.querySelector(selector).getBoundingClientRect()
        return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest('button')?.className
      })
    })()`)
    check('风格小样、加入对话和星标的点击区域互不遮挡', hits[0] === 'asset-open' && hits[1] === 'put' && hits[2]?.includes('fav'), JSON.stringify(hits))
    await clearComposer()
    await page(`document.querySelector('${sampleCard} .put').click()`)
    await until(`/〔风格〕/.test(${composerText})`, 3000)
    const chat = await asChip('look', '风格：' + nm, /〔风格〕/)
    check('加入对话放入对应风格标签，素材库留在原位', chat.ok && await page(`!!document.querySelector('.ddp-stylelib')`), chat.why)
    await clearComposer()
    await page(`document.querySelector('${sampleCard} .fav').click()`)
    const starred = await until(`document.querySelector('${sampleCard} .fav')?.getAttribute('aria-pressed') === 'true'`, 5000)
    const savedIds = await page(`fetch('/dsh-design-studio/api/inspire').then(r => r.json()).then(d => d.items.map(x => x.mid))`)
    check('收藏风格后星标变实心，收藏里保存原风格 ID', starred && savedIds.includes('orderg-x__' + want[0].id),
      JSON.stringify({ id: want[0].id, starred, savedIds }))
    await tabClick('.dd-nav', '我的')
    await tabClick('.ddp-mineseg', '收藏')
    const favCard = '.ddp-insp .ddp-assetcard[data-id="' + want[0].id + '"]'
    const section = await until(`document.querySelector('${favCard} .fav[aria-pressed=true]')?.closest('section')?.querySelector('h4').textContent`, 4000)
    check('已加星的风格以小样出现在收藏的素材', section === '收藏的素材' && await page(`document.querySelector('${favCard} .specimen strong').textContent`) === nm)
    await page(`document.querySelector('${favCard} .fav').click()`)
    check('收藏页点击星标即取消', await until(`!document.querySelector('${favCard}')`, 4000))
    await tabClick('.dd-nav', '素材库')
    await openAssets('风格')
    check('风格库同步取消星标', await until(`document.querySelector('${sampleCard} .fav')?.getAttribute('aria-pressed') === 'false'`, 4000))
    if (community.length) {
      await page(`document.querySelector('${cards}[data-id="${community[0]}"] .asset-open').click()`)
      check('社区风格详情显示原大样板，可以返回', await until(`!!document.querySelector('.ddp-page.current .ddp-library-page .ddp-swd .ddp-sam')`, 3000))
      await page(`document.querySelector('.ddp-page.current .ddp-library-page :is(.asset-back,.qback)').click()`)
    }
    // 详情：点第一张 → 整套样板横着摆；开着设计时有「试穿到…」
    const first = want[0]
    await page(`document.querySelector('.ddp-stylelib .ddp-assetcard[data-id="${first.id}"] .asset-open').click(), 1`)
    const det = await until(`(() => { const d = document.querySelector('.ddp-page.current .ddp-library-page .ddp-swd'); return d && d.querySelectorAll('.strip .sc').length ? { sc: d.querySelectorAll('.strip .sc').length, h2: d.querySelector('h2').innerText, acts: [...d.querySelectorAll('.asset-actions .dd-bt')].map((b) => b.innerText.trim()), tryDesign: d.querySelector('.asset-actions [data-tip^="试穿到"]')?.getAttribute('aria-label'), back: !!document.querySelector('.ddp-page.current .ddp-library-page :is(.asset-back,.qback)') } : null })()`, 5000)
    await sleep(1500)
    await shot('17-wall-detail')
    check('风格详情保留返回和整套样板，操作只有星标、试穿和加入对话', !!det && det.sc === first.samples[0].screens.length && det.back && det.acts.includes('试穿') && /^试穿到/.test(det.tryDesign || '') && det.acts.join() === '试穿,加入对话' && await page(`document.querySelectorAll('.ddp-swd .asset-actions button').length === 3`), JSON.stringify(det))
    check('悬停试穿显示当前设计和说明，禁用时半透明并给出原因', await hoverLibraryTip('.ddp-swd .asset-actions [data-tip]'))
    // Esc 先关详情，首页还在
    await page(`document.querySelector('.ddp-page.current .ddp-library-page .ddp-swd h2').click(), 1`)
    for (const type of ['keyDown', 'keyUp']) await chrome.cdp('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }, sessionId)
    const escOk = await until(`!document.querySelector('.ddp-page.current .ddp-library-page .ddp-swd') && !!document.querySelector('.ddp-stylelib .ddp-assetgrid')`, 3000)
    check('风格库详情：Esc 先回列表，首页没收起', escOk && await page(`!!document.querySelector('.ddp-home')`))
    await page(`document.querySelector('${cards}[data-id="${first.id}"] .asset-open').click()`)
    const linked = await until(`document.querySelector('.ddp-swd .ddp-related button>b')?.textContent`, 5000)
    await page(`document.querySelector('.ddp-swd .ddp-related button').click()`)
    check('点关联模板进入同名模板详情', !!linked && await until(`document.querySelector('.ddp-mkd .dr-ht h2 b')?.textContent === ${JSON.stringify(linked)}`, 4000))
    await page(`document.querySelector('.ddp-mkd .qback').click()`)
    check('从关联模板返回原风格详情', await until(`document.querySelector('.ddp-swd .asset-title h2')?.textContent === ${JSON.stringify(nm)}`, 3000))
    await tabClick('.dd-nav', '首页')
    await clearComposer()
    await openNew()
    await page(`document.querySelector('.ddp-newsheet .np-brow').click()`)
    await until(`!!document.querySelector('.np-mdl.on .np-sheet [data-tab=style]')`, 3000)
    await page(`document.querySelector('.np-sheet [data-tab=style]').click()`)
    await until(`!!document.querySelector('.np-sheet .np-stys .ddp-sc')`, 5000)
    await page(`[...document.querySelectorAll('.np-sheet .np-stys .ddp-sc')].find(b => b.textContent.includes(${JSON.stringify(nm)}))?.click()`)
    // 点风格卡先看样板，「用这个风格」才选上
    await until(`!!document.querySelector('.np-sheet .ddp-samview .ddp-go')`, 5000)
    await page(`document.querySelector('.np-sheet .ddp-samview .ddp-go')?.click()`)
    await until(`!document.querySelector('.np-sheet .ddp-samview')`, 3000)
    await page(`[...document.querySelectorAll('.np-sheet .np-mf button')].find(b => b.textContent.trim() === '确定')?.click()`)
    check('新建面板选用风格只更新本地选择，未写入对话', await until(`!document.querySelector('.np-mdl.on .np-sheet') && document.querySelector('.ddp-newsheet .np-brow')?.textContent.includes(${JSON.stringify(nm)})`, 3000) && !(await page(composerText)).trim())
    await shot('17-wall-used')
    await closeNew()
    const wasDark = await page(`document.body.hasAttribute('data-ds-dark-theme')`)
    await page(wasDark ? `document.body.removeAttribute('data-ds-dark-theme')` : `document.body.setAttribute('data-ds-dark-theme', '')`)
    await openAssets('风格'); await sleep(500); await shot('17-styles-alt')
    await page(`document.querySelector('${cards} .asset-open').click()`)
    await until(`!!document.querySelector('.ddp-swd .strip img')`, 3000)
    await shot('17-style-detail-alt')
    await page(`document.querySelector('.ddp-page.current .ddp-library-page :is(.asset-back,.qback)').click()`)
    await tabClick('.dd-nav', '首页')
    await page(wasDark ? `document.body.setAttribute('data-ds-dark-theme', '')` : `document.body.removeAttribute('data-ds-dark-theme')`)
    await sleep(300)
    await openNew()
    const esc = async () => {
      for (const type of ['keyDown', 'keyUp']) await chrome.cdp('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }, sessionId)
    }
    await esc()
    const stayed = await until(`!!document.querySelector('.ddp-home') && !document.querySelector('.ddp-newsheet')`, 3000)
    await esc()
    check('浏览页：第一次 Esc 收起新建，第二次回画布', stayed && await until(`!document.querySelector('.ddp-home')`, 3000))
    await page(`document.querySelector('.dd-navt[data-tab=home]').click(), 1`)
    check('重新打开首页时显示收起的新建面板', await until(`!!document.querySelector('.ddp-home .ddp-newcard') && !document.querySelector('.ddp-newsheet')`, 10000))

  }
  // ⑰ 市场 / 我的（2.0 打磨）：每页深浅各拍一张，页签、分段、详情都点得通
  const libCheck = async () => {
    const tab = (where, name) => page(`(() => { const b = [...document.querySelectorAll('${where} [role=tab]')].find((x) => x.getClientRects().length && x.textContent.trim() === '${name}'); if (b) b.click(); return !!b })()`)
    const both = async (name) => {
      await sleep(900)
      await shot(name)
      const wasDark = await page(`document.body.hasAttribute('data-ds-dark-theme')`)
      await page(wasDark ? `document.body.removeAttribute('data-ds-dark-theme'), 1` : `document.body.setAttribute('data-ds-dark-theme', ''), 1`)
      await sleep(700)
      await shot(name + (wasDark ? '-light' : '-dark'))
      await page(wasDark ? `document.body.setAttribute('data-ds-dark-theme', ''), 1` : `document.body.removeAttribute('data-ds-dark-theme'), 1`)
    }
    await openAssets('模板')
    const n = await until(`document.querySelectorAll('.ddp-page.current .ddp-library-page .ddp-market .ddp-assetcard').length`, 20000)
    const posterBounds = await previewBounds('.ddp-market [data-id="orderg-x__winter-soup"] .cover', 'img', { single: true, ratio: 4/5 })
    check('模板卡保留立冬海报完整的 4∶5 画幅', !posterBounds, posterBounds)
    await checkFan('.ddp-market [data-id="orderg-x__nail-booking"]', '素材库小程序', 3)
    await page(`(() => { const im = [...document.querySelectorAll('.ddp-page.current .ddp-library-page .ddp-market img')]; return Promise.all(im.slice(0, 8).map((i) => i.complete ? 1 : new Promise((r) => { i.onload = i.onerror = r; setTimeout(r, 4000) }))).then(() => im.length) })()`)
    await both('19-market')
    const mkTabs = await page(`[...document.querySelectorAll('.ddp-assetseg button')].map((b) => [[...b.childNodes].find((c) => c.textContent.trim())?.textContent, b.querySelector('small')?.textContent])`)
    check('素材库四个子页签按顺序显示各类数量', mkTabs.map(([name]) => name).join() === '模板,风格,组件,设计规范' && mkTabs.every(([, count]) => /^\d+$/.test(count)), JSON.stringify(mkTabs))
    await page(`document.querySelector('.ddp-page.current .ddp-library-page .ddp-market .ddp-assetcard .asset-open').click(), 1`)
    const det = await until(`!!document.querySelector('.ddp-page.current .ddp-library-page .ddp-mkd .stage img, .ddp-page.current .ddp-library-page .ddp-mkd .stage .ddp-libnone')`, 30000)
    await until(`!!document.querySelector('.ddp-page.current .ddp-library-page .ddp-mkd .stage img')`, 30000)
    await both('19-market-detail')
    const detailHeader = (primary) => page(`(() => {
      const head = document.querySelector('.ddp-page.current .ddp-library-page :is(.ddp-assethead,.dr-hd)'), back = head?.querySelector(':is(.asset-back,.qback)')
      return !!back && back.dataset.tip === '返回' && !!head.querySelector('h2')?.textContent
        && !!head.querySelector('.fav[aria-pressed]') && head.querySelector(':is(.asset-actions,.dr-hr) .pri')?.textContent === ${JSON.stringify(primary)}
    })()`)
    const headers = [await detailHeader('用这个开始')]
    await clearComposer()
    await page(`[...document.querySelectorAll('.ddp-mkd .dr-hr button')].find(b => b.textContent === '当参考').click()`)
    const tplChip = await until(`/〔模板参考〕/.test(${composerText})`, 3000)
    await page(`document.querySelector('.ddp-page.current .ddp-library-page :is(.asset-back,.qback)').click(), 1`)
    const back = await until(`!document.querySelector('.ddp-page.current .ddp-library-page .ddp-mkd') && document.querySelectorAll('.ddp-page.current .ddp-library-page .ddp-assetcard').length > 0`, 5000)
    check('市场：卡片摆出来、点开详情有样图、左上返回回到列表', n > 0 && det && back, JSON.stringify({ n, det, back }))
    for (const name of ['风格', '组件', '设计规范']) {
      await tabClick('.ddp-assetseg', name)
      await until(`!!document.querySelector('.ddp-assetbrowser .asset-open')`, 20000)
      await page(`document.querySelector('.ddp-assetbrowser .asset-open').click()`)
      await until(`!!document.querySelector('.ddp-page.current :is(.ddp-assethead,.dr-hd)')`, 5000)
      headers.push(await detailHeader('加入对话'))
      if (name === '设计规范') {
        await page(`document.querySelector('.ddp-mkd .dr-hd .pri').click()`)
        const sysChip = await until(`/〔套用设计系统〕/.test(${composerText})`, 5000)
        const body = await page(composerText)
        const dir = body.match(/〔套用设计系统〕[^\n]*?」（(.+?)）：/)?.[1]
        check('模板参考和套用设计规范可连续加入对话，规范目录含实际 CSS', tplChip && sysChip && body.includes('〔模板参考〕') && dir && fs.existsSync(path.join(dir, 'tokens.css')), body.slice(-400))
        await clearComposer()
        const name = await page(`document.querySelector('.ddp-mkd .dr-hd h2').textContent`)
        await page(`[...document.querySelectorAll('.ddp-mkd .dr-hd button')].find(b => b.textContent === '装进我的规范').click()`)
        check('在素材库装进我的规范后，设计规范目录能读到它', await until(`fetch('/dsh-design-studio/api/systems').then(r => r.json()).then(d => d.systems.some(x => x.name === ${JSON.stringify(name)}))`, 10000))
        const useButton = "[...document.querySelectorAll('.ddp-mkd .dr-hd button')].find(b => b.textContent === '去使用')"
        if (await until("!!(" + useButton + ")", 4000)) await page("(" + useButton + ").click()")
        check('去使用直达已装的设计规范', await until("document.querySelector('.ddp-minebrand .dd-sysc .nm b')?.textContent === " + JSON.stringify(name), 4000))
        await tabClick('.dd-nav', '素材库')
        check('从我的设计规范回素材库仍是原设计规范详情', await until("document.querySelector('.ddp-mkd .dr-hd h2')?.textContent === " + JSON.stringify(name), 3000))
      }
      await page(`document.querySelector('.ddp-page.current :is(.asset-back,.qback)').click()`)
    }
    check('模板、风格、组件、设计规范的详情顶栏都有返回、标题、星标和对应主按钮', headers.length === 4 && headers.every(Boolean), JSON.stringify(headers))
    await page(`document.querySelector('.asset-options>button').click()`)
    // 2.8 起刷新是排序旁边单独的圆钮；菜单开着点它，菜单不收、底行写着进度和结果
    const refresh = '.asset-options>.asset-refresh[aria-disabled=false]'
    const refreshReady = await until(`document.querySelector('${refresh}')?.dataset.tip === '刷新目录' && !!document.querySelector('.asset-options .asset-sortmenu')`, 30000)
    // 在点击前观察状态，缓存命中也能记录很短的「正在更新」。
    const updating = refreshReady && await page(`(async () => {
      const button = document.querySelector('${refresh}'), status = document.querySelector('.asset-options .asset-sortmenu')
      const seen = new Promise(resolve => {
        const observer = new MutationObserver(() => { if (status.textContent.includes('正在更新')) finish(true) })
        const finish = value => { observer.disconnect(); clearTimeout(timer); resolve(value) }
        const timer = setTimeout(() => finish(false), 3000)
        observer.observe(status, { subtree:true, childList:true, characterData:true })
      })
      button.click()
      return seen
    })()`)
    const outcome = updating && await until(`document.querySelector('${refresh}') && document.querySelector('.asset-options [role=status]')?.textContent.match(/已更新|更新失败/)?.[0]`, 45000)
    const refreshTip = await page(`document.querySelector('.asset-options>button').dataset.tip`)
    console.log('  目录刷新结果：' + outcome)
    check('设计规范的排序按钮读「排序：最新」（不提精选），刷新期间弹层保持打开并显示结果', updating && !!outcome && refreshTip === '排序：最新', JSON.stringify({ updating, outcome, refreshTip }))
    await page(`document.querySelector('.asset-options>button[aria-expanded=true]')?.click()`)
    await tab('.dd-nav', '我的')
    await tabClick('.ddp-mineseg', '设计')
    const wk = await until(`document.querySelectorAll('.ddp-page.current .ddp-library-page .ddp-workswrap .ddp-work').length`, 10000)
    await both('19-mine')
    await openFrames()
    await sleep(500)
    await both('19-mine-frames')
    await tabClick('.ddp-mineseg', '收藏')
    const ins = await until(`!!document.querySelector('.ddp-page.current .ddp-library-page .ddp-insp')`, 5000)
    await both('19-mine-inspire')
    await tabClick('.ddp-mineseg', '设计规范')
    const brandNames = await page(`fetch('/dsh-design-studio/api/systems').then(r => r.json()).then(d => d.systems.map(x => x.name))`)
    check('我的四个页签可切换，设计规范列出刚装好的规范', wk > 0 && ins && brandNames.length > 0 && await until(`JSON.stringify([...document.querySelectorAll('.ddp-minebrand .dd-sysc .nm b')].map(b => b.textContent).sort()) === ${JSON.stringify(JSON.stringify([...brandNames].sort()))}`, 5000))
    // 设计规范（2.3）：「＋ 新建规范」→ 填名字、改主色（样张马上跟着变）、点胶囊 → 保存直接写盘；编辑改名 → 保存；
    // ⋯ 复制一份 → 删除走行内确认（不弹系统框），副本和原件都删掉，列表回到原样
    {
      const MB = '.ddp-page.current .ddp-library-page .ddp-minebrand'
      const q = (sel) => `document.querySelector(${JSON.stringify(MB + ' ' + sel)})`
      const press = async (sel, label) => !!await until(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(MB + ' ' + sel)})].find(x => x.textContent.trim() === ${JSON.stringify(label)} && x.getClientRects().length); if (b && !b.disabled) { b.click(); return true } return false })()`, 5000)
      const fill = (sel, v) => page(`(() => { const el = ${q(sel)}; Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, ${JSON.stringify(v)}); el.dispatchEvent(new Event('input', { bubbles: true })); return true })()`)
      const sysList = () => page(`fetch('/dsh-design-studio/api/systems').then(r => r.json()).then(d => d.systems)`)
      const sysNamed = (nm) => until(`fetch('/dsh-design-studio/api/systems').then(r => r.json()).then(d => d.systems.find(x => x.name === ${JSON.stringify(nm)}) || null)`, 8000)
      const card = (nm) => `[...document.querySelectorAll(${JSON.stringify(MB + ' .dd-sysc')})].find(c => c.querySelector('.nm b')?.textContent === ${JSON.stringify(nm)})`
      const more = async (nm, label) => {
        await page(`${card(nm)}.querySelector('.dd-sysm>button').click(), 1`)
        return !!await until(`(() => { const b = [...${card(nm)}.querySelectorAll('.ddp-menu button')].find(x => x.textContent.trim() === ${JSON.stringify(label)}); if (b) { b.click(); return true } return false })()`, 3000)
      }
      const before = (await sysList()).length
      const name = 'E2E 规范', renamed = 'E2E 规范 改', copyName = renamed + ' 副本'
      const opened = await press('.dd-sysh button', '新建规范') && !!await until(`!!${q('.dd-sysed .nmf input')}`, 4000)
      await fill('.dd-sysed .nmf input', name)
      await fill('.dd-sysclr:nth-child(5) .hx', '#e11d48')
      const live = !!await until(`getComputedStyle(${q('.dd-syspv .bp')}).backgroundColor === 'rgb(225, 29, 72)'`, 3000)
      const pill = await press('.dd-sysr button', '胶囊') && !!await until(`getComputedStyle(${q('.dd-syspv .bp')}).borderTopLeftRadius === '999px'`, 3000)
      await shot('19-mine-guidelines-new', await page(pane))
      await press('.dd-sysed .ft button', '保存规范')
      const made = await sysNamed(name)
      const madeTok = made ? fs.readFileSync(path.join(made.dir, 'tokens.css'), 'utf8') : ''
      const listed = !!await until(`!!${card(name)} && !${q('.dd-sysed')}`, 4000)
      check('设计规范：新建页改主色、点胶囊样张马上跟着变，保存直接写盘、回到列表', opened && live && pill && !!made && made.hasSpecimen && /--color-primary:\s*#e11d48/i.test(madeTok) && listed, JSON.stringify({ opened, live, pill, made: made && made.id, listed }))
      await page(`${card(name)}.querySelector('.ed').click(), 1`)
      const editing = !!await until(`${q('.dd-sysed .nmf input')}?.value === ${JSON.stringify(name)} && [...document.querySelectorAll(${JSON.stringify(MB + ' .dd-sysr button')})].find(b => b.textContent.trim() === '胶囊')?.getAttribute('aria-checked') === 'true'`, 5000)
      await fill('.dd-sysed .nmf input', renamed)
      const dirty = !!await until(`!!${q('.dd-sysed .hd .dirty')}`, 2000)
      await press('.dd-sysed .ft button', '保存规范')
      const saved = await sysNamed(renamed)
      const savedMeta = saved ? JSON.parse(fs.readFileSync(path.join(saved.dir, 'system.json'), 'utf8')) : {}
      check('设计规范：编辑带出原值（胶囊选中），改名显示未保存，保存后同一套更新、主色保留', editing && dirty && !!saved && saved.id === made?.id && savedMeta.name === renamed &&
        /--color-primary:\s*#e11d48/i.test(fs.readFileSync(path.join(saved.dir, 'tokens.css'), 'utf8')), JSON.stringify({ editing, dirty, saved: saved && saved.id }))
      // 审查补测：「我的 › 设计规范」编辑页有改动时，切「收藏」、点一级「首页」都先问；继续编辑留着，放弃改动才走，盘上不动
      {
        const draft = renamed + ' 草稿'
        await page(`${card(renamed)}?.querySelector('.ed')?.click(), 1`)
        await until(`${q('.dd-sysed .nmf input')}?.value === ${JSON.stringify(renamed)}`, 5000)
        await fill('.dd-sysed .nmf input', draft)
        await until(`!!${q('.dd-sysed .hd .dirty')}`, 2000)
        await tabClick('.ddp-mineseg', '收藏')
        const askMine = !!await until(`!!${q('.dd-sysed>.sure')} && !document.querySelector('.ddp-page.current .ddp-library-page .ddp-insp')`, 3000)
        await page(`${q('.dd-sysed>.sure .dd-bt.ghost')}?.click(), 1`)
        const keptMine = !!await until(`!${q('.dd-sysed>.sure')} && ${q('.dd-sysed .nmf input')}?.value === ${JSON.stringify(draft)}`, 2000)
        await tabClick('.dd-nav', '首页')
        const askHome = !!await until(`!!${q('.dd-sysed>.sure')} && !!document.querySelector('.ddp-page.current .ddp-library-page')`, 3000)
        await page(`${q('.dd-sysed>.sure .dd-bt.danger')}?.click(), 1`)
        const leftHome = !!await until(`!document.querySelector('.ddp-page.current .ddp-library-page')`, 4000)
        await tabClick('.dd-nav', '我的')
        await until(`!!document.querySelector('.ddp-page.current .ddp-library-page .ddp-mineseg')`, 4000)
        await tabClick('.ddp-mineseg', '设计规范')
        const backList = !!await until(`!!${card(renamed)} && !${q('.dd-sysed')}`, 5000)
        const disk = (await sysList()).map((x) => x.name)
        check('设计规范（我的）：有改动时切「收藏」、点「首页」都先问；继续编辑留着，放弃改动才走，盘上不动', askMine && keptMine && askHome && leftHome && backList && disk.includes(renamed) && !disk.includes(draft),
          JSON.stringify({ askMine, keptMine, askHome, leftHome, backList }))
      }
      await page(`window.__ddConfirm = window.confirm; window.confirm = () => { window.__ddConfirmed = true; return true }, 1`)
      const duped = await more(renamed, '复制一份') && !!await sysNamed(copyName) && !!await until(`!!${card(copyName)}`, 4000)
      const asked = await more(copyName, '删除') && !!await until(`!!${card(copyName)}?.querySelector('.sure .dd-bt.danger')`, 3000)
      await page(`${card(copyName)}.querySelector('.sure .dd-bt.danger').click(), 1`)
      const gone1 = !!await until(`fetch('/dsh-design-studio/api/systems').then(r => r.json()).then(d => !d.systems.some(x => x.name === ${JSON.stringify(copyName)}))`, 6000)
      await more(renamed, '删除')
      await until(`!!${card(renamed)}?.querySelector('.sure .dd-bt.danger')`, 3000)
      await page(`${card(renamed)}.querySelector('.sure .dd-bt.danger').click(), 1`)
      const gone2 = !!await until(`fetch('/dsh-design-studio/api/systems').then(r => r.json()).then(d => !d.systems.some(x => x.name === ${JSON.stringify(renamed)}))`, 6000)
      const native = await page(`window.__ddConfirmed === true`)
      await page(`window.confirm = window.__ddConfirm, 1`)
      check('设计规范：⋯ 复制一份，删除走行内确认（不弹系统框），文件夹一起删、列表回到原样', duped && asked && gone1 && gone2 && !native && !!saved && !fs.existsSync(saved.dir) && (await sysList()).length === before,
        JSON.stringify({ duped, asked, gone1, gone2, native }))
    }
    await tab('.dd-nav', '首页')
    await until(`!document.querySelector('.ddp-page.current .ddp-library-page')`, 3000)
  }
  // 打磨用：只拍设计台那一栏，深浅各一张；最后把窗口变窄再拍几页
  const navigationShots = async (seed) => {
    const rootSel = "document.querySelector('.ddp-home').closest('.ddp')"
    const paintTab = async label => {
      const pt = await page(`(() => { const button = [...document.querySelectorAll('.dd-nav [role=tab]')].find(b => b.textContent === ${JSON.stringify(label)})
        const r = button.getBoundingClientRect(); return { x:r.left+r.width/2, y:r.top+r.height/2 } })()`)
      for (const type of ['mouseMoved','mousePressed','mouseReleased']) await chrome.cdp('Input.dispatchMouseEvent',{ type, ...pt, button:type==='mouseMoved'?'none':'left', clickCount:type==='mouseMoved'?0:1 },sessionId)
      await chrome.cdp('Input.dispatchMouseEvent',{type:'mouseMoved',x:2,y:2},sessionId)
    }
    const wasDark = await page("document.body.hasAttribute('data-ds-dark-theme')")
    const rootWidth = await page(rootSel + ".style.maxWidth")
    const homeFocus=await page("({stage:document.querySelector('.ddp-home').closest('.ddp').querySelector('.ddp-stage').inert,tab:document.activeElement.matches('.dd-nav [aria-selected=true]'),tip:!!document.querySelector('.ddp-stage .ddp-tipbox'),active:document.activeElement.className})")
    check('浏览页禁用背后画布、焦点落到当前页签',homeFocus.stage && homeFocus.tab && !homeFocus.tip,JSON.stringify(homeFocus))
    const headerStable = await page("window.step12Header=document.querySelector('.dd-top'); !!window.step12Header")
    for (const [w, dark] of [[560,false],[360,true]]) {
      await page(rootSel + ".style.maxWidth='" + w + "px'")
      await page("document.body.toggleAttribute('data-ds-dark-theme'," + dark + ")")
      for (const [name, label] of [['home','首页'],['assets','素材库'],['mine','我的']]) {
        await paintTab(label)
        if (name === 'assets') await openAssets('模板')
        if (name === 'mine') await tabClick('.ddp-mineseg','设计')
        await until("!document.querySelector('.ddp-page.leaving')", 2000)
        await page("var pageBody = document.querySelector('.ddp-page.current :is(.ddp-homebd,.bd)'); if (pageBody) pageBody.scrollTop = 0")
        if (name === 'home') {
          const covers = await until(`(() => {
            const body = document.querySelector('.ddp-page.current .ddp-homebd')
            const bottom = body.getBoundingClientRect().bottom
            const visible = [...body.querySelectorAll('.ddp-recentcard')].filter(card => card.getBoundingClientRect().top < bottom)
            return visible.length > 0 && visible.every(card => card.querySelector('.front img,.ddp-singlethumb img')?.naturalWidth > 0)
          })()`, 30000)
          check('首页可见的作品封面加载完成 · ' + w, covers)
        }
        await sleep(600)
        await shot('step12-' + name + '-' + w + (dark ? '-dark' : '-light'), await page(pane))
        check('三页共用同一顶栏且保留＋ · '+w+' '+label, headerStable && await page("document.querySelectorAll('.dd-top').length === 1 && document.querySelector('.dd-top') === window.step12Header && !!window.step12Header.querySelector('.home-more>button')"))
      }
    }
    await tabClick('.dd-nav','首页')
    await until("!document.querySelector('.ddp-page.leaving')", 2000)
    await paintTab('素材库')
    const scroll = await until(`(() => { const bd = document.querySelector('.ddp-page.current .ddp-lib>.bd')
      if (!bd || bd.scrollHeight <= bd.clientHeight + 60) return false
      bd.scrollTop = 60; return bd.scrollTop })()`, 4000)
    await paintTab('我的')
    await until("!document.querySelector('.ddp-page.leaving')",2000)
    await paintTab('素材库')
    const restored = await until("document.querySelector('.ddp-page.current .ddp-lib>.bd')?.scrollTop===60",2000)
    const scrollState = await page("(() => { const b=document.querySelector('.ddp-page.current .ddp-lib>.bd'); return [b?.scrollTop,b?.scrollHeight,b?.clientHeight] })()")
    check('切走再回来保留素材库滚动位置', scroll === 60 && restored, JSON.stringify({ scroll, scrollState }))
    await until("!document.querySelector('.ddp-page.leaving,.ddp-subpage.leaving')",2000)
    // 二级栏吸顶（停在原位、滚过后才铺毛玻璃底线），点当前二级页签 / 当前一级页签 / 右下角按钮都平滑回顶
    const topNav = await page(`(async () => {
      const bd = document.querySelector('.ddp-page.current .ddp-lib>.bd'), bar = bd.querySelector('.ddp-assetbrowser>.ddp-mkbar'), fab = bd.parentElement.querySelector(':scope>.ddp-totop')
      const wait = ms => new Promise(r => setTimeout(r, ms)), at = () => Math.round(bar.getBoundingClientRect().top - bd.getBoundingClientRect().top)
      bd.scrollTop = 0; await wait(100); const rest = at(), calm = !bd.hasAttribute('data-scrolled') && !fab.classList.contains('on')
      const far = Math.min(1500, bd.scrollHeight - bd.clientHeight); bd.scrollTop = far; await wait(300)
      const stuck = { same: at() === rest, glass: bd.hasAttribute('data-scrolled') && getComputedStyle(bar, '::after').opacity === '1', fab: fab.classList.contains('on') === far > 320 }
      document.querySelector('.ddp-page.current .ddp-assetseg [aria-selected=true]').click()
      const hid = !fab.classList.contains('on')
      await wait(1500); const sub = bd.scrollTop
      bd.scrollTop = far; await wait(300)
      document.querySelector('.dd-nav [aria-selected=true]').click()
      await wait(1500); const main = bd.scrollTop
      bd.scrollTop = far; await wait(300)
      fab.click()
      await wait(1500)
      return { rest, calm, far, stuck, hid, sub, main, fabEnd: bd.scrollTop, on: fab.classList.contains('on'), same: document.querySelector('.ddp-page.current .ddp-lib>.bd') === bd }
    })()`)
    check('素材库二级栏吸顶不跳；点当前二级、一级页签和右下角按钮都平滑回顶', topNav.far > 0 && topNav.calm && topNav.stuck.same && topNav.stuck.glass && topNav.stuck.fab &&
      topNav.hid && topNav.sub === 0 && topNav.main === 0 && topNav.fabEnd === 0 && !topNav.on && topNav.same, JSON.stringify(topNav))
    const switchList = async (selector, text, name) => {
      const moved=await page(`(async () => {
        const bar=document.querySelector('${selector}').closest('.ddp-mkbar'), button=[...bar.querySelectorAll('button')].find(b=>b.textContent.startsWith('${text}'))
        button.click()
        await new Promise(requestAnimationFrame)
        const active=document.querySelector('.ddp-subpage.enter'), old=document.querySelector('.ddp-subpage.leaving')
        return document.querySelectorAll('.ddp-mkbar').length===1 && document.querySelector('.ddp-mkbar')===bar &&
          ${animationProbe}(active,'dd-page-in') && ${animationProbe}(old,'dd-page-out') && getComputedStyle(active).getPropertyValue('--dd-travel').trim()==='8px'
      })()`)
      check(name+'二级切换仅列表做 8px 过渡，工具栏是同一节点',moved)
      if(moved) { await shot('gem-list-'+name,await page(pane)); await page("document.querySelectorAll('.ddp-subpage').forEach(e=>e.getAnimations().forEach(a=>a.play()))") }
      await until("!document.querySelector('.ddp-subpage.leaving')",2000)
    }
    const radius = await page(`(() => {
      const home=document.querySelector('.dd-nav'), hb=home.querySelector('[aria-selected=true]'), hc=getComputedStyle(home,'::before'), hm=new DOMMatrixReadOnly(hc.transform)
      const seg=document.querySelector('.ddp-assetseg'), tab=seg?.querySelector('button.on')
      const paper=tab && { radius:getComputedStyle(tab).borderTopLeftRadius + '/' + getComputedStyle(tab).borderBottomLeftRadius,
        before:getComputedStyle(tab,'::before').width, after:getComputedStyle(tab,'::after').width, track:getComputedStyle(seg,'::before').display }
      return { home:Math.abs(hm.a-1)<.001 && Math.abs(hm.d-1)<.001 && Math.abs(parseFloat(hc.width)-hb.offsetWidth)<1,
        paper:paper && paper.radius==='10px/0px' && paper.before==='10px' && paper.after==='10px' && paper.track==='none' }
    })()`)
    check('360px 顶栏滑块用按钮真实宽度，二级页签为带反向圆角的纸页签',radius.home && radius.paper,JSON.stringify(radius))
    for (const label of ['模板','组件']) {
      await openAssets(label)
      const selector='.ddp-page.current .ddp-subpage.current .asset-open'
      await until(`!!document.querySelector('${selector}')`,5000)
      await page(`document.querySelector('${selector}').click()`)
      const quick = label === '模板'
      const detail=await until(quick ? "!!document.querySelector('.ddp-page.current .ddp-qbox')" : "!!document.querySelector('.ddp-page.current :is(.asset-back,.qback)')",3000)
      if (quick) await until("document.querySelector('.ddp-qbox')?.contains(document.activeElement)",2000)
      else await page("document.activeElement.blur()")
      await pressKey('Escape',27)
      const left=await until(quick ? "!document.querySelector('.ddp-qview') && !!document.querySelector('.ddp-page.current .ddp-assetseg')" : "!document.querySelector('.ddp-page.current :is(.asset-back,.qback)') && !!document.querySelector('.ddp-page.current .ddp-assetseg')",3000)
      check(label+(quick?'快速预览在焦点留在弹层时一次 Esc 返回列表':'详情在焦点回到页面空白后一次 Esc 返回列表'),detail && left, JSON.stringify(await page("({detail:!!document.querySelector('.ddp-page.current :is(.asset-back,.qback)'),quick:!!document.querySelector('.ddp-qview'), active:document.activeElement.className, pane:!!document.querySelector('.ddp-home'),expanded:[...document.querySelectorAll('.ddp-page.current [aria-expanded=true]')].map(e=>e.className), visible:[...document.querySelectorAll('.ddp')].map(e=>e.getBoundingClientRect().width)})")))
      if(!left){await page("document.querySelector('.ddp-qview .ddp-qbox')?.dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,key:'Escape'}))");if(!await page("!!document.querySelector('.ddp-home')")) await page("document.querySelector('.dd-navt[data-tab=home]').click()");await openAssets(label)}
    }
    await until("!document.querySelector('.ddp-page.leaving,.ddp-subpage.leaving')",2000)
    await switchList('.ddp-assetseg','风格','素材库')
    await paintTab('我的')
    await until("!document.querySelector('.ddp-page.leaving')",2000)
    await switchList('.ddp-mineseg','收藏','我的')
    await page("document.querySelector('.dd-mine-more>button').click()")
    const frameMotion=await page(`(async()=>{ document.querySelector('.dd-mine-more [role^=menuitem]').click(); await new Promise(requestAnimationFrame); return !!document.querySelector('.ddp-subpage.enter') && document.querySelectorAll('.ddp-mkbar').length===1 })()`)
    check('我的外壳也使用二级列表过渡',frameMotion)
    await paintTab('首页')
    await until("!document.querySelector('.ddp-page.leaving')",2000)
    const mid = await page(`(async () => {
      document.querySelector('.dd-nav [data-tab=assets]').click()
      await new Promise(requestAnimationFrame)
      return [${animationProbe}(document.querySelector('.ddp-page.enter'),'dd-page-in'),
        ${animationProbe}(document.querySelector('.ddp-page.leaving'),'dd-page-out')].every(Boolean)
    })()`)
    check('浏览页内容在同一帧反向离场、正向进入', mid)
    if (mid) {
      await shot('step12-page-transition', await page(pane))
      await page("document.querySelectorAll('.ddp-page').forEach(el => el.getAnimations().forEach(a => a.play()))")
    }
    await page("document.querySelector('.home-more>button').click()")
    check('素材库的＋可打开菜单并聚焦第一项', await until("document.activeElement===document.querySelector('.home-more [role=menuitem]')",2000))
    const menuExit = await page(`(async () => {
      document.querySelector('.home-more>button').click()
      await new Promise(requestAnimationFrame)
      return ${animationProbe}(document.querySelector('.home-more .ddp-menu'),'dd-menu-out')
    })()`)
    check('菜单在退场途中保留节点',menuExit)
    if (menuExit) {
      await shot('step12-menu-exit',await page(pane))
      await page("document.querySelector('.home-more .ddp-menu').getAnimations().forEach(a=>a.play())")
    }
    check('菜单关完归还＋焦点', await until("!document.querySelector('.home-more .ddp-menu') && document.activeElement===document.querySelector('.home-more>button')",2000))
    await tabClick('.dd-nav','首页')
    await until("!document.querySelector('.ddp-page.leaving')",2000)
    const openMineCard = async slug => {
      await tabClick('.dd-nav','我的')
      await until("document.querySelector('.dd-nav [aria-selected=true]')?.textContent==='我的' && !document.querySelector('.ddp-page.leaving')",4000)
      await tabClick('.ddp-page.current .ddp-mineseg','设计')
      const title = seed.designs.find((it) => it.id === 'orderg-x__' + slug)?.title.zh || slug
      const sel='.ddp-page.current .ddp-subpage.current .ddp-work .th[aria-label='+JSON.stringify(title)+']'
      if (!await until('!!document.querySelector('+JSON.stringify(sel)+')',7000))
        throw Error('作品未出现在设计页 '+slug+' '+await page("document.querySelector('.ddp-page.current')?.innerText"))
      return page(`(async()=>{document.querySelector(${JSON.stringify(sel)}).click()
        const end=performance.now()+4000
        while(performance.now()<end){await new Promise(requestAnimationFrame)
          if(!document.querySelector('.ddp-home')) return !!document.querySelector('.dd-navt[data-tab=canvas][aria-selected=true]') && !!document.querySelector('.dd-cvbar .dd-proj .dd-pj') }
        return false })()`)
    }
    check('从我的打开另一份设计，直接上画布、顶栏画布页签成当前页',await openMineCard('winter-soup'))
    await shot('gem-mine-exit',await page(pane))
    await until("!document.querySelector('.ddp-home')",3000)
    await page("document.querySelector('.dd-navt[data-tab=home]').click()")
    await openMineCard('nail-booking')
    await until("!document.querySelector('.ddp-home')",3000)
    await page("document.querySelector('.dd-navt[data-tab=home]').click()")
    await until("!!document.querySelector('.dd-navt[data-tab=canvas]')",2000)
    await page(rootSel + ".style.maxWidth = " + JSON.stringify(rootWidth))
    await page("document.body.toggleAttribute('data-ds-dark-theme'," + wasDark + ")")
  }
  const polishShots = async (seed) => {
    const overflow = []
    const pshot = async (name) => {
      await sleep(900)
      const r = await page(pane)
      if (name.startsWith('narrow-')) {
        const clipped = await page(`(() => {
          const bd = document.querySelector('.ddp-page.current .ddp-library-page .bd')
          if (!bd) return false
          const rect = bd.getBoundingClientRect()
          const out = [...bd.querySelectorAll('.asset-back,.asset-actions button,.dr-hd button,.ddp-assetcard .put,.ddp-assetcard .fav')].filter(b => !b.closest('.dr-relgrid')).find(b => { // 详情底下「更多同类」是横着滑的
            const box = b.getBoundingClientRect()
            return box.width && (box.left < rect.left - 1 || box.right > rect.right + 1)
          })
          if (out) return out.className + ' ' + out.textContent
          return bd.scrollWidth > bd.clientWidth + 1 && '横向能滚 ' + bd.scrollWidth + '/' + bd.clientWidth + ' ' + [...bd.querySelectorAll('*')].filter(e => e.getClientRects().length && e.getBoundingClientRect().right > rect.right + 1).slice(0, 4).map(e => e.tagName + '.' + (e.className.baseVal ?? e.className)).join(' ')
        })()`)
        if (Math.abs(r.w - 360) > 1 || clipped) overflow.push([name, r.w, clipped])
      }
      await shot('p-' + name, r)
    }
    const wasDark = await page(`document.body.hasAttribute('data-ds-dark-theme')`)
    const theme = (dark) => page(dark ? `document.body.setAttribute('data-ds-dark-theme', ''), 1` : `document.body.removeAttribute('data-ds-dark-theme'), 1`)
    const both = async (name) => { await theme(true); await pshot(name + '-d'); await theme(false); await pshot(name + '-l'); await theme(wasDark) }
    const click = (sel, text) => page(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(sel)})].find((x) => x.getClientRects().length && (${JSON.stringify(text || '')} === '' || x.innerText.trim().startsWith(${JSON.stringify(text || '')}))); if (b) b.click(); return !!b })()`)
    const scrollTo = (y) => page(`(() => { const m = document.querySelector('.ddp-page.current .ddp-library-page .bd') || document.querySelector('.ddp-homebd'); if (m) m.scrollTop = ${y}; return 1 })()`)
    const typeInto = async (sel, text) => {
      if (sel.includes('.mkq input') && await page(`!!document.querySelector('.ddp-assetbrowser>.ddp-mkbar.compact:not(.searching)>.asset-qbtn')`)) {
        await page(`document.querySelector('.ddp-assetbrowser>.ddp-mkbar>.asset-qbtn').click()`)
        await until(`document.activeElement?.matches('.ddp-assetbrowser .mkq input')`, 2000)
      }
      await page(`document.querySelector(${JSON.stringify(sel)}).focus(), 1`)
      if (!(await page(`document.activeElement === document.querySelector(${JSON.stringify(sel)})`))) return false
      await chrome.cdp('Input.insertText', { text }, sessionId)
      return true
    }
    const matrix = async (label, cases, { capture, fan } = {}) => {
      await setFullPane(true)
      try {
        for (const w of [360, 560, 900]) {
          await page(`document.querySelector('.dd-nav').closest('.ddp').style.maxWidth = '${w}px'`)
          for (const dark of [true, false]) {
            await theme(dark)
            const errors = []
            for (const [cover, media, options] of cases) {
              const error = await previewBounds(cover, media, options)
              if (error) errors.push(cover + ' ' + error)
            }
            const actual = await page(pane)
            check(w + 'px ' + (dark ? '深' : '浅') + '色 ' + label + '预览完整', actual.w === w && !errors.length, [actual.w, ...errors].join(' / '))
            if (capture && dark && (w === 360 || w === 560 && capture === 'templates')) {
              await until("!document.querySelector('.ddp-toast')", 2500)
              await sleep(350)
              await shot('single-' + capture + '-' + w, actual)
            }
            if (fan) await checkFan(fan, w + 'px ' + (dark ? '深' : '浅') + '色多屏', 3)
          }
        }
      } finally {
        await page("document.querySelector('.dd-nav').closest('.ddp').style.removeProperty('max-width')")
        await setFullPane(false)
        await theme(wasDark)
      }
    }
    const poster = { single: true, ratio: 4/5 }, coverMoon = '[data-id="orderg-x__winter-soup"] .cover'
    check('首页一张新建卡、六张作品卡', await until(`document.querySelectorAll('.ddp-recentcard').length === 6 && !!document.querySelector('.ddp-recent .ddp-newcard:first-child')`, 15000))
    await until(`[...document.querySelectorAll('.ddp-recentcard img')].every(i => i.complete && i.naturalWidth > 0)`, 20000)
    await scrollTo(0); await both('home')
    await checkFan('.ddp-recentcard:has(.ddp-paperstack)', '最近设计')
    // v2.8 起卡片不再带路径 title：按卡内标题文本标注一次，供几何测量定位（只读文本、不写产品行为）
    const moonTitle = seed.designs.find((it) => it.id === 'orderg-x__winter-soup')?.title.zh || 'winter-soup'
    await page(`[...document.querySelectorAll('.ddp-recentcard')].forEach(c => { const b = c.querySelector('.foot b'); if (b) c.dataset.e2eTitle = b.textContent })`)
    const moonCard = '.ddp-recentcard[data-e2e-title=' + JSON.stringify(moonTitle) + ']'
    if (!await page('!!document.querySelector(' + JSON.stringify(moonCard) + ')')) throw new Error('首页最近设计里找不到 ' + moonTitle)
    await matrix('首页最近设计', [
      [moonCard + ' .cover', 'img', poster],
    ], { capture: 'recent' })
    await openNew()
    await page("document.querySelector('.np-kinds>.np-kd.more[aria-expanded=false]')?.click()")
    await until(`document.querySelectorAll('.ddp-newsheet [data-kind]').length === 15`, 4000)
    const kindNames = new Map(await page(`[...document.querySelectorAll('.ddp-newsheet [data-kind]')].map(b => [b.dataset.kind, b.textContent.trim()])`))
    // 类型词表（client.js 的 ASK_KINDS）：素材库筛选里套数一样时按它排
    const homeTypes = ['app', 'miniprogram', 'web', 'poster', 'slides', 'diagram', 'dshplugin', 'framed', 'tablet', 'desktop', 'embedded', 'email', 'resume', 'document', 'bigscreen'].map(k => kindNames.get(k))
    await closeNew()
    await openAssets('风格')
    await until(`document.querySelectorAll('.ddp-stylelib .ddp-assetcard').length >= 20`, 8000)
    await click('.ddp-stylelib .ddp-assetcard .fav')
    await both('library-styles')
    await matrix('素材库风格', [['.ddp-stylelib .cover', '.specimen']])
    // 风格详情：幻灯片和海报那两套（设备框不一样）
    const want = JSON.parse(fs.readFileSync(path.join(ROOT, 'lib', 'showcase.json'), 'utf8'))
    for (const k of ['slides', 'poster', 'email']) {
      const x = (k === 'poster' && want.find((y) => y.samples.some((m) => m.tpl === 'orderg-x__winter-soup'))) || want.find((y) => y.samples[0].kind === k) || want.find((y) => y.samples.some((m) => m.kind === k))
      if (!x) continue
      await click(`.ddp-stylelib .ddp-assetcard[data-id="${x.id}"] .asset-open`)
      await until(`!!document.querySelector('.ddp-page.current .ddp-library-page .ddp-swd .strip .sc')`, 5000)
      if (x.samples.length > 1) await page(`document.querySelectorAll('.ddp-page.current .ddp-library-page .ddp-swseg button')[${x.samples.findIndex((m) => m.kind === k)}].click()`)
      await sleep(800)
      await both('wall-detail-' + k)
      if (k === 'poster') await matrix('风格详情关联模板', [['.ddp-related .preview:has(img[src*="winter-soup"])', 'img', poster]])
      await click('.ddp-page.current .ddp-library-page :is(.asset-back,.qback)')
      await until(`!document.querySelector('.ddp-page.current .ddp-library-page .ddp-swd')`, 3000)
    }
    // 组件库：列表 / 详情
    await openAssets('组件')
    await until(`document.querySelectorAll('.ddp-mtwrap .ddp-assetcard').length > 10`, 10000)
    await click('.ddp-mtwrap .ddp-assetcard .fav')
    await sleep(2500); await both('motion')
    await matrix('素材库组件', [['.ddp-mtwrap .cover', 'iframe']])
    await click('.ddp-mtwrap .ddp-assetcard .asset-open')
    await until(`!!document.querySelector('.ddp-mtd pre.rc')`, 8000)
    await sleep(1200); await both('motion-detail')
    await click('.ddp-page.current .ddp-library-page :is(.asset-back,.qback)')
    // 市场：模板（收藏两张）/ 设计规范（+详情）/ 风格（存一张）
    await openAssets('模板')
    await until(`document.querySelectorAll('.ddp-page.current .ddp-library-page .ddp-assetcard').length`, 20000)
    await page(`[...document.querySelectorAll('.ddp-page.current .ddp-library-page .ddp-assetcard .fav')].slice(0, 2).forEach((b) => b.click()), 1`)
    await sleep(600); await both('market')
    const multi = '.ddp-market [data-id="orderg-x__nail-booking"]'
    for (const id of ['winter-soup', 'nail-booking']) {
      const fav = '.ddp-market [data-id="orderg-x__' + id + '"] .fav'
      if (await page(`document.querySelector('${fav}')?.getAttribute('aria-pressed') === 'false'`)) await click(fav)
      await until(`document.querySelector('${fav}')?.getAttribute('aria-pressed') === 'true'`, 5000)
    }
    await matrix('素材库模板', [
      ['.ddp-market [data-id="orderg-x__autumn-sale"] .cover', 'img', { single: true }],
      ['.ddp-market ' + coverMoon, 'img', poster],
    ], { capture: 'templates', fan: multi })
    await checkFan('.ddp-market [data-id="orderg-x__nail-booking"]', '素材库小程序', 3, true)
    await checkFan('.ddp-market [data-id="orderg-x__lingjing-pitch"]', '素材库幻灯片', 3)
    await checkFan('.ddp-market [data-id="orderg-x__time-bookshop"]', '素材库两页网页', 2)
    await openAssets('设计规范')
    await sleep(800); await both('market-sys')
    await matrix('素材库设计规范', [['.ddp-market .cover:has(.asset-system img)', 'img']])
    if (await page(`!!document.querySelector('.ddp-market .ddp-assetcard')`)) {
      await click('.ddp-page.current .ddp-library-page .ddp-market .ddp-assetcard .asset-open')
      await until(`!!document.querySelector('.ddp-page.current .ddp-library-page .ddp-mkd .stage img')`, 30000)
      await both('market-sys-detail')
      await click('.ddp-page.current .ddp-library-page :is(.asset-back,.qback)')
      await sleep(500)
    }
    await openAssets('模板')
    await until(`document.querySelectorAll('.ddp-market .ddp-assetcard').length`, 8000)
    await click('.ddp-page.current .ddp-library-page .ddp-market .ddp-assetcard .asset-open')
    await until(`!!document.querySelector('.ddp-page.current .ddp-library-page .ddp-mkd .stage img')`, 30000)
    await both('market-detail')
    await click('.ddp-page.current .ddp-library-page :is(.asset-back,.qback)')
    // 我的：设计 / 外壳 / 收藏（存一个网址，收藏和风格上面已经有了）
    await click('.dd-nav [role=tab]', '我的')
    await until(`document.querySelectorAll('.ddp-page.current .ddp-library-page .ddp-workswrap .ddp-work').length`, 10000)
    check('设计列表底部只保留作品，打开 HTML 入口仍在菜单', await page("!!document.querySelector('.ddp-workswrap .ddp-work') && !document.querySelector('.ddp-workswrap .ddp-works + .ddp-libtip') && !!document.querySelector('.home-more>button')"))
    const worksFooter = '.ddp-workswrap .ddp-work:last-child'
    await page("document.querySelector(" + JSON.stringify(worksFooter) + ").scrollIntoView({block:'end',behavior:'instant'})")
    await shot('batch2-recovery-footer', await page(pane))
    await page("document.querySelector('.ddp-workswrap .ddp-work').scrollIntoView({block:'start',behavior:'instant'})")
    await both('mine')
    const workTh = (title) => '.ddp-work .th[aria-label=' + JSON.stringify(title) + ']'
    await matrix('我的设计海报、横版幻灯片和长网页', [
      [workTh(moonTitle), 'img', poster],
      [workTh('single-slide'), 'img', { single: true, ratio: 16/9 }],
      [workTh('long-web'), 'img', { single: true, ratio: 1/3 }],
    ])
    await openFrames()
    check('我的 → 外壳时分段条不高亮设计页签', await page(`(() => {
      const seg = document.querySelector('.ddp-mineseg')
      return !!seg && seg.classList.contains('none') && !seg.querySelector('[aria-selected=true]') && parseFloat(getComputedStyle(seg, '::before').opacity) === 0
    })()`))
    await both('mine-frames')
    await matrix('我的外壳', [['.ddp-frm .th', '.fw>i']])
    await tabClick('.ddp-mineseg', '设计规范')
    await matrix('我的设计规范色样', [['.ddp-minebrand .dd-sysc', '.sw', { centered: false }]])
    await click('.ddp-page.current .ddp-library-page .ddp-mineseg button', '收藏')
    await until(`!!document.querySelector('.ddp-page.current .ddp-library-page .ddp-insp')`, 5000)
    if (await typeInto('.ddp-page.current .ddp-library-page .ddp-urlform input', 'https://example.com/brand')) { await sleep(200); await click('.ddp-page.current .ddp-library-page .ddp-urlform button[type=submit]'); await sleep(800) }
    await click('.ddp-insp .ddp-insec .lk', '存成我的风格')
    const ownCard = await until(`[...document.querySelectorAll('.ddp-insp section')].find(s => s.querySelector('h4')?.textContent === '我的风格')?.querySelector('.ddp-assetcard .specimen strong')?.textContent`, 5000)
    check('自己保存的风格在我的风格中使用同款小样卡', !!ownCard && await page(`!!document.querySelector('.ddp-insp .ddp-assetcard>.rm')`))
    await page(`document.querySelectorAll('.dd-msg .dd-x').forEach(b => b.click())`)
    await both('mine-inspire')
    await matrix('我的收藏', [['.ddp-fav .im:has(img[src*="winter-soup"])', 'img', poster]], { capture: 'favorites' })
    // 窄栏：窗口窄 420，几页各拍一张深色
    const vw = await page('innerWidth')
    const vh = await page('innerHeight')
    await chrome.cdp('Emulation.setDeviceMetricsOverride', { width: vw - 420, height: vh, deviceScaleFactor: 0, mobile: false }, sessionId)
    await sleep(1200)
    // DSH 默认侧栏宽随宿主版本而变。固定插件容器，逐页验证 360px。
    await page(`document.querySelector('.ddp-page.current .ddp-library-page').closest('.ddp').style.maxWidth = '360px'`)
    await theme(true)
    await both('narrow-mine-inspire')
    await tabClick('.ddp-mineseg', '设计规范')
    check('360px 设计规范页读到已安装的规范', await until(`!!document.querySelector('.ddp-minebrand .dd-sysc')`, 5000))
    await both('narrow-mine-brand')
    await tabClick('.dd-nav', '素材库')
    const categories = []
    for (const [label, shotName] of [['模板', 'market'], ['风格', 'library-styles'], ['组件', 'motion'], ['设计规范', 'systems']]) {
      await openAssets(label)
      await until("!!document.querySelector('.ddp-assetbrowser .asset-open')", 8000)
      await scrollTo(0)
      // 2.8 起窄栏只留一行：页签在左，搜索收成放大镜、和排序 / 刷新并排在右；放不下（英文）才把按钮挪到上面一行
      const bar = ".ddp-assetbrowser>.ddp-mkbar"
      const barRow = await page(`(() => {
        const bar = document.querySelector('${bar}'), box = bar.getBoundingClientRect()
        const seg = bar.querySelector('.ddp-assetseg').getBoundingClientRect(), tools = [...bar.querySelectorAll('.asset-qbtn,.asset-options>button')].map(b => b.getBoundingClientRect())
        const wrap = bar.classList.contains('wrap')
        return { compact: bar.classList.contains('compact'), wrap, tools: tools.length, inside: [seg, ...tools].every(r => r.width > 0 && r.left >= box.left - 1 && r.right <= box.right + 1),
          apart: wrap ? tools.every(r => r.bottom <= seg.top + 1) : tools.every(r => r.left >= seg.right - 1), overflow: bar.scrollWidth > bar.clientWidth + 1 }
      })()`)
      check('360px ' + label + '工具栏：页签和搜索、排序按钮不相叠不出栏', barRow.compact && barRow.tools >= 2 && barRow.inside && barRow.apart && !barRow.overflow, JSON.stringify(barRow))
      await click(bar + '>.asset-qbtn')
      check('360px ' + label + '点放大镜展开搜索框：焦点进去、不被挤扁，Esc 收回', await until(`document.activeElement?.matches('${bar}.searching>.mkq input') && document.querySelector('${bar}>.mkq').getBoundingClientRect().width >= 140`, 2000)
        && (await pressKey('Escape', 27), await until(`!document.querySelector('${bar}.searching')`, 2000)))
      await pshot('narrow-' + shotName)
      if (label === '模板' || label === '风格') {
        // v2.8 起筛选是「索引行」：左边主维度文字页签（放不下的收进「更多」），右边细分弹层；计数写进读屏名「名字（N）」
        const idxRoot = '.ddp-assetbrowser .asset-index'
        if (!await until('!!document.querySelector(' + JSON.stringify(idxRoot + ' .idx-l .idx-tab') + ')', 5000)) throw new Error(label + '没有筛选索引行')
        const order = await page(`[...document.querySelectorAll('${idxRoot} .idx-measure .idx-tab')].map(x => x.textContent.trim())`)
        const visibleRows = await page(`[...document.querySelectorAll('${idxRoot} .idx-l .idx-tab')].map(b => { const m = /（(\\d+)）$/.exec(b.getAttribute('aria-label') || ''); return [b.firstChild.textContent.trim(), m ? +m[1] : -1, b.dataset.k] })`)
        let overflowRows = []
        if (await page(`!!document.querySelector('${idxRoot} .idx-more')`)) {
          await page(`document.querySelector('${idxRoot} .idx-more').click()`)
          await until(`!!document.querySelector('${idxRoot} .idx-menu.cols button')`, 3000)
          overflowRows = await page(`[...document.querySelectorAll('${idxRoot} .idx-menu.cols button')].map(b => [b.querySelector('span')?.textContent.trim(), +b.querySelector('em').textContent])`)
          await page(`document.querySelector('${idxRoot} .idx-more').click()`)
          await until(`!document.querySelector('${idxRoot} .idx-menu.cols')`, 2000)
        }
        const rowMap = new Map()
        for (const [name, n] of visibleRows) rowMap.set(name, n)
        for (const [name, n] of overflowRows) if (!rowMap.has(name)) rowMap.set(name, n)
        const state = {
          rows: [['全部', rowMap.get('全部') ?? -1], ...order.slice(1).map(name => [name, rowMap.get(name) ?? -1])],
          singleRow: await page(`(() => { const kids = [...document.querySelectorAll('${idxRoot} .idx-l>button,${idxRoot} .idx-l>.idx-pop>button')].filter(b => b.getClientRects().length)
            return kids.length > 1 && new Set(kids.map(b => b.offsetTop)).size === 1 })()`),
          total: await page(`document.querySelectorAll('.ddp-assetbrowser .asset-open').length`),
        }
        if (state.rows.some(([, n]) => n < 0)) throw new Error(label + '索引行计数读不全：' + JSON.stringify(state.rows))
        categories.push(order.join(','))
        const picked = state.rows.find(([name, n], i) => i > 0 && n > 0 && visibleRows.some(([vn]) => vn === name))
        if (!picked) throw new Error(label + '索引行里没有可点的分类')
        const [name, count] = picked
        await pshot('narrow-' + shotName + '-filters')
        if (label === '模板') {
          // 行业 ▾：多选勾选弹层，按命中数降序、不列 0 套（除非正选着）、不出栏；Esc 收起把焦点还给触发器
          await page(`document.querySelector('${idxRoot} .idx-trig[data-facet=industry]')?.click()`)
          const industry = await until(`(() => {
            const menu = document.querySelector('${idxRoot} .idx-menu.checks')
            if (!menu) return null
            const rows = [...menu.querySelectorAll('button')]
            if (!rows.length) return null
            const n = rows.map(b => Number(b.querySelector('em').textContent))
            const r = menu.getBoundingClientRect(), pane = menu.closest('.ddp').getBoundingClientRect()
            return { n, sorted: n.every((x, i) => !i || n[i - 1] >= x), zero: rows.some((b, i) => !n[i] && b.getAttribute('aria-pressed') !== 'true'),
              checks: rows.every(b => !!b.querySelector('i.ck')), overflow: rows.some(b => b.scrollWidth > b.clientWidth + 1),
              inside: r.left >= pane.left - 1 && r.right <= pane.right + 1 }
          })()`, 3000)
          check('360px 行业弹层：勾选列表按数量降序、不列 0 套、不溢出不出栏', !!industry && industry.sorted && !industry.zero && industry.checks && !industry.overflow && industry.inside, JSON.stringify(industry))
          await page(`document.querySelector('${idxRoot} .idx-menu.checks button')?.click()`)
          check('勾一个行业后触发器高亮、出现「重置」，弹层不收起', await page(`!!document.querySelector('${idxRoot} .idx-trig[data-facet=industry].active') && !!document.querySelector('${idxRoot} .idx-r>.idx-reset') && !!document.querySelector('${idxRoot} .idx-menu.checks')`))
          await pressKey('Escape', 27)
          check('行业弹层 Esc 收起，焦点回到「行业」触发器', await until(`document.activeElement?.matches('${idxRoot} .idx-trig[data-facet=industry]') && document.activeElement.getAttribute('aria-expanded') === 'false'`, 2000))
          // 风格 ▾：单选色条弹层；点一张自动收起、触发器显示风格名；「重置」一次清空并把焦点挪回「全部」
          await page(`document.querySelector('${idxRoot} .idx-trig[data-facet=style]')?.click()`)
          const styleMenu = await until(`(() => {
            const menu = document.querySelector('${idxRoot} .idx-menu.swatches')
            if (!menu) return null
            const cards = [...menu.querySelectorAll('button')]
            if (!cards.length) return null
            const n = cards.map(b => Number(b.querySelector('em').textContent))
            return { n, sorted: n.every((x, i) => !i || n[i - 1] >= x), strips: cards.every(b => b.querySelectorAll('.sw3>i').length === 3) }
          })()`, 3000)
          check('360px 风格弹层：三色条列表按数量降序，每张三色条', !!styleMenu && styleMenu.sorted && styleMenu.strips, JSON.stringify(styleMenu))
          const styleFirst = await page(`(() => { const b = document.querySelector('${idxRoot} .idx-menu.swatches button'); const r = { name: b.querySelector('span:not(.sw3)')?.textContent.trim(), n: +b.querySelector('em').textContent }; b.click(); return r })()`)
          const styleApplied = await until(`!document.querySelector('${idxRoot} .idx-menu.swatches') && document.querySelector('${idxRoot} .idx-trig[data-facet=style]')?.classList.contains('active')`, 2000)
          const styleCards = await page(`document.querySelectorAll('.ddp-assetbrowser .asset-open').length`)
          check('点一张风格：自动收起、触发器高亮，命中数与卡片一致', !!styleApplied && styleCards === styleFirst.n, JSON.stringify({ ...styleFirst, styleCards }))
          await page(`document.querySelector('${idxRoot} .idx-r>.idx-reset')?.click()`)
          check('重置一次清空行业与风格，焦点挪回「全部」页签', await until(`!document.querySelector('${idxRoot} .idx-r>.idx-reset') && !document.querySelector('${idxRoot} .idx-trig.active') && document.activeElement?.matches('${idxRoot} .idx-tab')`, 2000))
                 // 产品规则（client.js AssetBrowser 注释）：索引按目录套数降序、同数按类型词表顺序
          const kindOrder = state.rows.slice(1)
          const orderOk = kindOrder.every(([, n], i) => {
            if (!i) return true
            const [pn, pc] = [kindOrder[i - 1][0], kindOrder[i - 1][1]], [cn, cc] = [kindOrder[i][0], n]
            if (pc < cc) return false
            if (pc === cc && homeTypes.indexOf(pn) > homeTypes.indexOf(cn)) return false
            return true
          })
          check('模板索引按套数降序、同数按类型词表顺序', orderOk, JSON.stringify(kindOrder))
        }
        // 点一个可见的分类页签：命中数与卡片数一致；点回「全部」还原
        const tabPoint = await page(`(() => {
          const chip = [...document.querySelectorAll('${idxRoot} .idx-l .idx-tab')].find(b => b.firstChild.textContent.trim() === ${JSON.stringify(name)})
          if (!chip) return { hit: false }
          const r = chip.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2
          return { x, y, hit: document.elementFromPoint(x, y)?.closest('button') === chip }
        })()`)
        check('360px ' + label + '索引页签可直接点击', tabPoint.hit)
        for (const type of ['mousePressed', 'mouseReleased']) await chrome.cdp('Input.dispatchMouseEvent', { type, x: tabPoint.x, y: tabPoint.y, button: 'left', clickCount: 1 }, sessionId)
        check('360px ' + label + '索引行单行不折行且计数与卡片一致', state.singleRow && state.rows[0][1] === state.total &&
          state.rows.slice(1).reduce((sum, [, n]) => sum + n, 0) === state.total &&
          await until(`document.querySelectorAll('.ddp-assetbrowser .asset-open').length === ${count}`, 3000))
        await page(`[...document.querySelectorAll('${idxRoot} .idx-l .idx-tab')].find(b => b.dataset.k === '')?.click()`)
        await until(`document.querySelectorAll('.ddp-assetbrowser .asset-open').length === ${state.total}`, 3000)
        // 排序菜单：方向键在菜单里走，Esc 收起把焦点还给排序钮；读屏名与悬停提示一致
        await page(`document.querySelector('.asset-options>.asset-sortbtn')?.click()`)
        await until(`!!document.querySelector('.asset-options .dd-pres:not(.out) .asset-sortmenu')`, 3000)
        const keyboard = await page(`(() => {
          const popup = document.querySelector('.asset-options .asset-sortmenu')
          if (!popup?.getAttribute('aria-label')) return false
          const first = popup.querySelector('button')
          first.focus()
          first.dispatchEvent(new KeyboardEvent('keydown', { bubbles:true, key:'ArrowDown' }))
          return popup.contains(document.activeElement) && (document.activeElement !== first || popup.querySelectorAll('button').length === 1) // 模板没搜东西时只有「最新」一项
        })()`)
        await pressKey('Escape', 27)
        check('360px ' + label + '排序菜单支持方向键，Esc 收起后焦点回到按钮，读屏名称和提示一致', keyboard && await page(`(() => {
          const b = document.querySelector('.asset-options>.asset-sortbtn'), tip = b?.getAttribute('aria-label') || ''
          return b === document.activeElement && b.getAttribute('aria-expanded') === 'false' && b.dataset.tip === tip && tip.startsWith('排序')
        })()`, 3000))
      }
    }
    check('模板与风格索引行都读到了，风格保留气质固定顺序', categories[0]?.startsWith('全部,') &&
      categories[0].includes('幻灯片') && categories[0].includes('网页') &&
      categories[1] === '全部,极简,质感,潮流,商业,东方,社区', categories.join(' / '))
    for (const [label, type] of [['组件', 'component'], ['模板', 'template'], ['设计规范', 'system']]) {
      await openAssets(label)
      const sel = '.ddp-assetbrowser .ddp-assetcard[data-type="' + type + '"] .asset-open'
      const ready = await until(`!!document.querySelector(${JSON.stringify(sel)})`, 20000)
      if (!ready) throw new Error('没有可拍的素材：' + label)
      await click(sel)
      await until(`!!document.querySelector('.ddp-page.current :is(.ddp-assethead,.dr-hd)')`, 5000)
      await pshot('narrow-' + type + '-detail')
      if (type !== 'component') {
        const nm = await page(`(() => { const b = document.querySelector('.ddp-page.current .dr-hd h2 b'); return { text: b.textContent, cut: b.scrollWidth > b.clientWidth + 1, w: b.clientWidth } })()`)
        check('360px ' + label + '详情的名字看得清（写得全，或至少 80px）', !nm.cut || nm.w >= 80, JSON.stringify(nm))
      }
      await click('.ddp-page.current .ddp-library-page :is(.asset-back,.qback)')
    }
    await click('.dd-nav [role=tab]', '首页'); await until(`!document.querySelector('.ddp-page.current .ddp-library-page')`, 3000)
    await scrollTo(0); await pshot('narrow-home')
    const width = value => page(`document.querySelector('.ddp-newcard').closest('.ddp').style.maxWidth = '${value}px'`)
    await chrome.cdp('Emulation.clearDeviceMetricsOverride', {}, sessionId)
    await width(560)
    await scrollTo(0)
    await theme(true)
    check('深色首页宽 560px，顶栏一级页签已加载', await until("document.querySelectorAll('.dd-top .dd-nav .dd-navt').length >= 3 && document.querySelector('.ddp-home').closest('.ddp').clientWidth === 560", 4000))
    await pshot('home-560-d')
    await width(360)
    await scrollTo(0)
    check('360px 最近设计显示两列，新建卡与作品卡同宽同高', await until(`(() => {
      const grid = document.querySelector('.ddp-recent .ddp-assetgrid'), [card, work, next] = [...grid.children].map(b => b.getBoundingClientRect())
      return grid.closest('.ddp').clientWidth === 360 && Math.abs(card.width - work.width) < 1 && card.height === work.height &&
        card.top === work.top && card.left === next.left && next.top > card.top
    })()`, 4000))
    await both('home-360')
    await openNew()
    await page("document.querySelector('.np-kinds>.np-kd.more[aria-expanded=false]')?.click()")
    await click('.np-kinds>.np-kd[data-kind=embedded]')
    check('360px 类型卡片换行、面板和所有标签宽度都放得下', await until(`(() => {
      const d = document.querySelector('.ddp-newsheet')
      if (!d) return false
      const cards = [...d.querySelectorAll('.np-kinds>.np-kd')]
      return d.querySelectorAll('[data-kind]').length === 15 && cards.length === 7 && new Set(cards.map(b => b.offsetTop)).size > 1 &&
        [d, ...d.querySelectorAll('.np-bd,.np-sec,.np-kinds,.np-mk,.np-kd,.np-kc,.np-drop')].every(el => el.scrollWidth <= el.clientWidth + 1)
    })()`, 3000))
    await openSizes()
    check('嵌入式尺寸和自定义共用等宽等高网格', await equalSizeCells('.np-sheet .np-sz:not(.device-grid)'))
    await setFullPane(true)
    for (const w of [360,560,900]) {
      await width(w)
      for (const dark of [true,false]) {
        await theme(dark); await sleep(250)
        const shape = await page(`(() => {
          const root=document.querySelector('.ddp-newsheet'), b=root.querySelector('.np-sheet .np-zc[aria-expanded]')
          return {w:root.closest('.ddp').clientWidth,custom:b?.firstElementChild.textContent,detail:b?.lastElementChild.textContent,
            icons:[...root.querySelectorAll('.np-kinds>.np-kd img')].every(i=>i.clientWidth===26 && i.clientHeight===26) && [...root.querySelectorAll('.np-mk .np-kc img')].every(i=>i.clientWidth===18 && i.clientHeight===18),
            fits:[...root.querySelectorAll('.np-bd,.np-kinds,.np-mk,.np-drop,.np-sheet .np-mb,.np-sheet .np-sz')].every(e=>e.scrollWidth<=e.clientWidth+1)}
        })()`)
        check(w+'px '+(dark?'深':'浅')+'色新建面板，自定义双行、类型图标按纸页规格、标签无溢出', shape.w===w && shape.custom==='自定义' && shape.detail==='宽×高' && shape.icons && shape.fits,JSON.stringify(shape))
        await shot('drag-new-'+w+(dark?'-dark':'-light'),await page(pane))
      }
    }
    await setFullPane(false); await width(360)
    await both('new-embedded-360')
    await theme(true)
    const clickButton = async (selector) => {
      const point = await page(`(() => { const b = document.querySelector(${JSON.stringify(selector)}); b.scrollIntoView({block:'nearest'}); const r = b.getBoundingClientRect(); return { x:r.x+r.width/2, y:r.y+r.height/2 } })()`)
      for (const type of ['mousePressed', 'mouseReleased']) await chrome.cdp('Input.dispatchMouseEvent', { type, ...point, button:'left', clickCount:1 }, sessionId)
    }
    await closeSizes()
    await clickButton('.np-kinds>.np-kd[data-kind=app]')
    await openSizes()
    check('App 五个机型预设，默认 390×844，名称同步给读屏', await until(`(() => {
      const b = [...document.querySelectorAll('.np-sheet .np-sz:not(.device-grid) .np-zc[aria-label]')]
      return b.length === 5 && b.every(el => el.getAttribute('aria-label') === el.querySelector('span').textContent + ' ' + el.querySelector('small').textContent)
        && b.filter(el => el.getAttribute('aria-pressed') === 'true').map(el => el.getAttribute('aria-label')).join() === 'iPhone 14 390×844' && document.querySelector('.ddp-newsheet .np-brow')?.getAttribute('aria-label').startsWith('外观')
    })()`, 3000))
    check('新建 App 默认单选尺寸', await page("document.querySelector('.np-sheet .np-tgl')?.getAttribute('aria-pressed')==='false' && document.querySelectorAll('.np-sheet .np-sz:not(.device-grid) .np-zc[aria-pressed=true]').length===1"))
    await clickButton('.np-sheet .np-tgl')
    await until("!!document.querySelector('.np-sheet .device-grid')", 3000)
    await clickButton('.np-sheet .device-grid [data-size="884x1104"]')
    await clickButton('.np-sheet .device-grid [data-size="820x1180"]')
    check('新建时可同时选择手机、折叠屏和平板', await page("[...document.querySelectorAll('.np-sheet .device-grid [aria-checked=true]')].map(b=>b.dataset.size).sort().join(',')==='390x844,820x1180,884x1104'"))
    await clickButton('.np-sheet .np-tgl')
    await until("!document.querySelector('.np-sheet .device-grid')", 3000)
    await pshot('new-app-360-d')
    await clickButton('.np-sheet .np-sz:not(.device-grid) .np-zc[aria-expanded]')
    await until("!!document.querySelector('.np-sheet .ddp-szrow')", 3000)
    await pshot('new-custom-360-d')
    await closeNew()
    await clickButton('.home-more>button')
    await pshot('home-more-360-d')
    await pressKey('Escape', 27)
    await theme(wasDark)
    await openAssets('风格'); await both('narrow-library-styles')
    const search = '.ddp-assetbrowser .mkq input'
    await typeInto(search, '水下邮局')
    check('素材库搜索空状态插画已加载', await until(`document.querySelector('.ddp-stylelib .ddp-empty img[src$="empty-search.webp"]')?.naturalWidth > 0`, 5000))
    await both('assets-empty-360')
    await click('.asset-next button', '在组件中查找')
    check('空结果可带关键词跨类查找', await until("document.querySelector('.mkq input')?.placeholder === '搜索组件' && document.querySelector('.mkq input').value === '水下邮局'", 3000))
    await click('.asset-next button', '清除筛选')
    await openAssets('风格')
    check('返回风格保留之前的搜索', await page("document.querySelector('.mkq input').value === '水下邮局'"))
    await shot('b-跨类搜索', await page(pane))
    await page(`document.querySelector(${JSON.stringify(search)}).select()`)
    await pressKey('Backspace', 8)
    await until("!!document.querySelector('.ddp-stylelib .asset-open')", 4000)
    await pressKey('Escape', 27) // 收回搜索框，露出页签
    await until("!document.querySelector('.ddp-assetbrowser>.ddp-mkbar.searching')", 2000)
    const segNow = await page(`(() => {
      const el = document.querySelector('.ddp-assetbrowser .ddp-assetseg'), tabs = [...el.querySelectorAll('button')], active = el.querySelector('.on')
      const inside = b => { const r = document.createRange(); r.selectNodeContents(b); const t = r.getBoundingClientRect(), q = b.getBoundingClientRect(); return t.left >= q.left - 1 && t.right <= q.right + 1 } // 选中页签两边的反向圆角伸出去 10px，不算溢出
      return { whole: tabs.every(inside), byContent: tabs.at(-1).offsetWidth > tabs[0].offsetWidth, fits: el.clientWidth >= el.scrollWidth - 1, count: /\\d/.test(active.textContent),
        noPill: getComputedStyle(el, '::before').display === 'none', radius: getComputedStyle(active).borderTopLeftRadius, feet: [getComputedStyle(active, '::before').width, getComputedStyle(active, '::after').width] }
    })()`)
    check('360px 素材页签按内容宽度分配，选中的带套数、是纸页签', segNow.whole && segNow.byContent && segNow.fits && segNow.count && segNow.noPill && segNow.radius === '10px' && segNow.feet.join() === '10px,10px', JSON.stringify(segNow))
    await click('.ddp-stylelib .asset-open'); await until(`!!document.querySelector('.ddp-page.current .ddp-library-page .ddp-swd .strip .sc')`, 5000); await both('narrow-wall-detail')
    check('详情页没有 ×：顶栏画布页签悬停写着当前设计名，左边仍可返回列表', await page(`(() => {
      const tab = document.querySelector('.dd-navt[data-tab=canvas]'), back = document.querySelector('.ddp-swd .asset-back')
      return !!tab && !!back && tab.dataset.tip === '画布' && !!tab.dataset.tipD && !tab.hasAttribute('aria-haspopup')
    })()`))
    check('360px 悬停画布页签出现当前设计名的说明', await hoverLibraryTip('.dd-navt[data-tab=canvas]'))
    check('360px 风格详情的三个操作同排', await page(`new Set([...document.querySelectorAll('.ddp-swd .asset-actions button')].map(b => Math.round(b.getBoundingClientRect().y + b.offsetHeight / 2))).size === 1`))
    await page(`document.querySelector('.ddp-swd .ddp-related')?.scrollIntoView({block:'end'})`)
    await both('narrow-wall-templates')
    await click('.ddp-page.current .ddp-library-page :is(.asset-back,.qback)')
    await theme(wasDark)
    await page(`document.querySelector('.ddp-page.current .ddp-library-page').closest('.ddp').style.removeProperty('max-width')`)
    await chrome.cdp('Emulation.clearDeviceMetricsOverride', {}, sessionId)
    await sleep(800)
    await openAssets('模板')
    await setFullPane(true)
    const setLibraryWidth = w => page(`document.querySelector('.ddp-assetbrowser').closest('.ddp').style.maxWidth = '${w}px'`)
    await setLibraryWidth(840)
    await until("!!document.querySelector('.asset-index .idx-l .idx-tab')", 5000)
    await pickAssetIndex('幻灯片')
    const sortButton = '.asset-options>.asset-sortbtn'
    check('宽栏选择载体只高亮索引页签；排序按钮是默认「最新」、不出高亮点、读屏与提示一致', await until(`(() => {
      const b = document.querySelector('${sortButton}'), active = document.querySelector('.asset-index .idx-l .idx-tab.on')
      return active?.firstChild.textContent.trim() === '幻灯片' && !b.classList.contains('dot') &&
        b.dataset.tip === b.getAttribute('aria-label') && b.dataset.tip === '排序：最新' &&
        !document.querySelector('.ddp-market .asset-sec,.ddp-market .asset-pick')
    })()`, 3000))
    await page(`[...document.querySelectorAll('.asset-index .idx-l .idx-tab')].find(b => b.dataset.k === '')?.click()`)
    await typeInto('.ddp-mkbar .mkq input', '幻灯片')
    check('搜索幻灯片后可见幻灯片模板', await until(`[...document.querySelectorAll('.ddp-market .ddp-assetcard .identity .phrase')].some(b => b.textContent.includes('幻灯片'))`, 4000), JSON.stringify(await page(`({ q: document.querySelector('.mkq input')?.value, n: document.querySelectorAll('.ddp-market .ddp-assetcard').length, small: [...document.querySelectorAll('.ddp-market .ddp-assetcard .identity')].slice(0, 4).map(b => b.innerText) })`)))
    check('有搜索词时排序默认最相关', await until(`document.querySelector('${sortButton}')?.dataset.tip === '排序：最相关'`, 3000))
    await click(sortButton)
    check('有搜索词时菜单里显示「最相关 / 最新」，默认最相关', await until(`(() => { const b = [...document.querySelectorAll('.asset-options .asset-sortmenu>button[aria-pressed]')]; return b.map(x => x.textContent).join() === '最相关,最新' && b[0].getAttribute('aria-pressed') === 'true' })()`, 3000))
    await click('.asset-options .asset-sortmenu button', '最新')
    check('搜索时换到最新后按钮出高亮点且读出最新', await page(`(() => { const b = document.querySelector('${sortButton}'); return b.classList.contains('dot') && b.dataset.tip.includes('最新') })()`))
    await openAssets('设计规范')
    // 让同一测试浏览器以英文重新进入真实 DSH，新旧宿主均从浏览器语言启动。
    await chrome.cdp('Emulation.setUserAgentOverride', { userAgent: await page('navigator.userAgent'), acceptLanguage: 'en-US,en' }, sessionId)
    await chrome.cdp('Page.reload', {}, sessionId)
    await until("document.documentElement.lang === 'en' && !!document.querySelector('.ddp-head')", 20000)
    await page("document.querySelector('.ddp-head')?.click()")
    await until("!!document.querySelector('.ddp-top .dd-nav')", 12000)
    if (!await page("!!document.querySelector('.ddp-home')")) await page("document.querySelector('.dd-navt[data-tab=home]')?.click()")
    await setFullPane(true)
    await width(600)
    check('英文 600px 首页显示新建卡和顶栏加号', await until(`document.querySelector('.ddp.en .ddp-newcard')?.innerText === 'New' && !!document.querySelector('.ddp.en .dd-top .home-more>button') && document.querySelector('.ddp.en').clientWidth === 600`, 4000))
    await pshot('en-home-600')
    await tabClick('.dd-nav', 'Library')
    const english = await tabClick('.ddp-assetseg[lang=en]', 'Templates')
    if (!english) throw new Error('未能打开英文素材库')
    await setFullPane(true)
    await until("!!document.querySelector('.ddp-market .asset-open')", 5000)
    const measured = []
    const widths = [320, 360, 531, 600, 680, 720, 840]
    for (const w of widths) {
      await setLibraryWidth(w)
      await sleep(300) // 等页签选中块的宽度过渡结束再量
      const layout = await page(`(() => {
        const bar = document.querySelector('.ddp-assetbrowser>.ddp-mkbar'), seg = bar.querySelector('.ddp-assetseg')
        const s = seg.getBoundingClientRect(), tools = [...bar.querySelectorAll('.asset-qbtn,.asset-options>button')].map(b => b.getBoundingClientRect())
        return { pane:bar.closest('.ddp').clientWidth, bar:bar.clientWidth, scroll:bar.scrollWidth, tabs:seg.scrollWidth - seg.clientWidth,
          apart:tools.length > 0 && tools.every(r => r.left >= s.right - 1 || r.bottom <= s.top + 1), search:Math.round(bar.querySelector('.mkq').getBoundingClientRect().width) }
      })()`)
      measured.push(layout)
      if (w === 600) {
        const cardWidths = await page("[...document.querySelectorAll('.ddp-assetbrowser .ddp-assetcard .identity b')].slice(0, 6).map(b => [Math.round(b.getBoundingClientRect().width), b.scrollWidth > b.clientWidth + 1])")
        check('英文 600px 模板卡标题不被按钮挤成单字母（写得全，或至少 90px）', cardWidths.length >= 2 && cardWidths.every(([cw, cut]) => !cut || cw >= 90), JSON.stringify(cardWidths))
        await pshot('en-600-assets')
      }
    }
    check('英文素材库在 320–840px 无横向溢出，页签和搜索、排序按钮不相叠', english && measured.every((r,i) =>
      r.pane === widths[i] && r.scroll <= r.bar && r.tabs <= 0 && r.apart), JSON.stringify(measured))
    check('英文素材库各宽度搜索框都不被挤成缝（≥ 180px）', measured.every(r => r.search >= 180), JSON.stringify(measured.map(r => ({ pane: r.pane, search: r.search }))))
    await page("document.querySelector('.dd-navt[data-tab=canvas]')?.click()")
    await stateBarBounds('en')
    await englishHistoryCheck()
    await round4()
    const pane0 = await page(pane)
    check('打磨截图：各页都拍到了', fs.readdirSync(SHOTS).filter((f) => f.startsWith('p-')).length >= 30 && pane0.w > 100 && !overflow.length, JSON.stringify(overflow))
  }
  const onboard = onboardingChecks({ page, until, check, shot, pane, sleep, pressKey, setFullPane, tabClick, palJs, setOnboarding, allCoaches, cdp: (method, params) => chrome.cdp(method, params, sessionId),
    mouseClick: async ({x,y}, draw) => {
      await chrome.cdp('Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:'left',buttons:1,clickCount:1},sessionId)
      if (draw) await chrome.cdp('Input.dispatchMouseEvent',{type:'mouseMoved',x:x+18,y:y+9,button:'left',buttons:1},sessionId)
      await chrome.cdp('Input.dispatchMouseEvent',{type:'mouseReleased',x:x+(draw?18:0),y:y+(draw?9:0),button:'left',clickCount:1},sessionId)
    } })
  if (argv.includes('--only-round5')) {
    for (const lang of ['zh', 'en']) {
      if (lang === 'en') {
        await chrome.cdp('Emulation.setUserAgentOverride', { userAgent:await page('navigator.userAgent'), acceptLanguage:'en-US,en' }, sessionId)
        await chrome.cdp('Page.reload', {}, sessionId)
        await until("document.documentElement.lang==='en' && !!document.querySelector('.ddp-head')", 20000)
      }
      await round5Checks({ lang, dir:path.join(tmp, 'work'), html:HOME_GOOD, say, page, until, check, shot, pane, sleep,
        finish:() => { finishFirstScreen?.(); finishFirstScreen = null }, full:setFullPane, clickElement, inPage, clickIn, enter,
        insert:text => chrome.cdp('Input.insertText', { text }, sessionId) })
    }
    throw MODE_DONE
  }
  if (argv.includes('--only-dock')) {
    for (const lang of ['zh', 'en']) {
      if (lang === 'en') {
        await chrome.cdp('Emulation.setUserAgentOverride', { userAgent:await page('navigator.userAgent'), acceptLanguage:'en-US,en' }, sessionId)
        await chrome.cdp('Page.reload', {}, sessionId)
        await until("document.documentElement.lang==='en' && !!document.querySelector('.ddp-head')", 20000)
      }
      await dockChecks({ lang, dir:path.join(tmp, 'work'), html:HOME_GOOD, say, page, until, check, shot, pane, sleep,
        finish:() => { finishFirstScreen?.(); finishFirstScreen = null }, full:setFullPane, clickElement, inPage, clickIn, enter, pressKey,
        insert:text => chrome.cdp('Input.insertText', { text }, sessionId) })
    }
    throw MODE_DONE
  }
  if (argv.includes('--only-round4')) {
    await say('DESIGN-OPEN 做一个咖啡 App')
    await until("!!document.querySelector('.ddp-cell iframe.cur')",60000)
    await round4()
    await chrome.cdp('Emulation.setUserAgentOverride',{userAgent:await page('navigator.userAgent'),acceptLanguage:'en-US,en'},sessionId)
    await chrome.cdp('Page.reload',{},sessionId)
    await until("document.documentElement.lang==='en' && document.querySelector('.ddp-head')",20000)
    if (!await page("!!document.querySelector('.ddp-stage')")) await page("document.querySelector('.ddp-head').click()")
    await until("!!document.querySelector('.ddp-stage')",12000)
    await round4()
    throw MODE_DONE
  }
  if (MODE_ONLY) { await modeCheck(); logCheck(); throw MODE_DONE }
  if (ONLY_MODEL) { await modelCheck(); logCheck(); throw MODE_DONE }
  if (argv.includes('--only-pick')) { // 点选 →「加入对话」（#34）：旧选择不挡新的、点链接跳过页、并排看全部状态、消息条不盖点选条
    await say('DESIGN-OPEN 做一个咖啡 App')
    await until(`document.querySelectorAll('.ddp-cell iframe.cur').length >= 3`, 60000)
    await sleep(2500)
    await pickChecks()
    logCheck()
    throw MODE_DONE
  }
  if (argv.includes('--only-impl-narrow')) { // 只跑「还原度对比」窄栏：报错消息条还在时打开「⋯」，每项都点得到（不被消息条盖住）
    await say('DESIGN-OPEN 做一个咖啡 App')
    await until(`!!document.querySelector('.dd-cvbar .dd-proj .dd-pj')`, 30000)
    fs.mkdirSync(IMPL, { recursive: true })
    fs.copyFileSync(path.join(DESIGN, 'tokens.css'), path.join(IMPL, 'tokens.css'))
    fs.writeFileSync(path.join(IMPL, 'menu.html'), fs.readFileSync(path.join(DESIGN, 'menu.html'), 'utf8').replace('<li>桂花燕麦拿铁 ¥26</li>', ''))
    const srv = http.createServer((q, r) => { const f = path.join(IMPL, path.basename(new URL(q.url, 'http://x').pathname)); fs.readFile(f, (e, b) => { if (e) { r.writeHead(404); return r.end() } r.writeHead(200, { 'Content-Type': f.endsWith('.css') ? 'text/css' : 'text/html; charset=utf-8' }); r.end(b) }) })
    await new Promise((r) => srv.listen(0, '127.0.0.1', r))
    IMPL_PORT = srv.address().port
    await say('IMPL-CMP 比一下菜单')
    await until(`[...document.querySelectorAll('.ddp-toast')].map((x) => x.textContent).find((x) => /模型刚和实际页面比过/.test(x)) || ''`, 60000)
    await page(`[...document.querySelectorAll('.ddp-toast button')].find((x) => x.textContent === '还原度对比').click()`)
    await until(`!!document.querySelector('.ddp-ibar .ddp-iurl')`, 15000)
    const iroot = "document.querySelector('.ddp-ibar').closest('.ddp')"
    await page("document.querySelector('.ddp-ibar .ddp-iurl').click()")
    await until("!!document.querySelector('.ddp-iform input')", 3000)
    await page(`(() => { const i = document.querySelector('.ddp-iform input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, 'https://example.com/'); i.dispatchEvent(new Event('input', { bubbles: true })); i.form.requestSubmit() })()`)
    await sleep(1500)
    await page(`document.querySelector('.ddp-iform input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
    await sleep(300)
    await page(`[...document.querySelectorAll('.ddp-ibar .ddp-imode button')].find((x) => x.textContent === '叠加').click()`)
    for (const w of [400, 320]) {
      await page(`${iroot}.style.maxWidth = '${w}px'`)
      await sleep(600)
      await page("document.querySelector('.ddp-ibar .dd-imore>.ddp-btn').click()")
      await sleep(600)
      const info = await page(`(() => { const mu = document.querySelector('.ddp-ibar .dd-imore .ddp-menu'); if (!mu) return 'no menu'
        return [...mu.querySelectorAll('button')].map(b => { const q = b.getBoundingClientRect(), e = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2); return b.textContent + ' @' + Math.round(q.left) + ',' + Math.round(q.top) + ' ' + Math.round(q.width) + 'x' + Math.round(q.height) + ' -> ' + (e ? [e, e.parentElement, e.parentElement && e.parentElement.parentElement, e.closest('[class*=ddp-],[class*=dd-]')].map(x => x ? x.tagName + '.' + String(x.className).slice(0, 60) + ' z' + getComputedStyle(x).zIndex : '-').join(' < ') : 'null') }).join(' || ') + ' || menu ' + JSON.stringify(mu.getBoundingClientRect()) + ' op ' + getComputedStyle(mu).opacity + ' vis ' + getComputedStyle(mu).visibility + ' pe ' + getComputedStyle(mu).pointerEvents })()`)
      check(`还原度对比 ${w}px 叠加、报错条还在：「⋯」每项都点得到`, !/dd-msg|no menu/.test(info) && /差异高亮/.test(info) && /重新比/.test(info), info)
      await shot('impl-menu-' + w, await page(pane))
      await page("document.querySelector('.ddp-ibar .dd-imore>.ddp-btn').click()")
      await sleep(400)
    }
    logCheck()
    throw MODE_DONE
  }
  if (ONLY_POLISH || ONLY_ONBOARDING) {
    // DSH 在发出第一条消息后挂载会话标题栏。先建一个没有设计的会话，再从标题栏进插件。
    await page("window.ddBootFetch=window.fetch;window.fetch=async(...args)=>{const response=await window.ddBootFetch(...args);return String(args[0]).includes('/api/state?session=')?new Response(JSON.stringify({...await response.clone().json(),url:'',loading:true}),{headers:{'Content-Type':'application/json'}}):response}")
    await say('EMPTY-HOME')
    await until("!!document.querySelector('.ddp-head') && document.body.innerText.includes('你好。')", 10000)
    await page("window.ddBootTimes={start:performance.now()};window.ddBootObserver=new MutationObserver(()=>{const t=window.ddBootTimes;if(document.querySelector('.dd-boot .ddp-skel'))t.shown??=performance.now();else if(t.shown&&!t.end)t.end=performance.now()});window.ddBootObserver.observe(document.body,{childList:true,subtree:true});document.querySelector('.ddp-head').click()")
    const boot = await until("!!document.querySelector('.dd-boot .ddp-skel')",5000)
    check('慢速首屏显示骨架',boot)
    if (boot) await shot('step5-09-首屏骨架',await page(pane))
    await page("window.fetch=window.ddBootFetch;delete window.ddBootFetch")
    check('首次打开空首页可直接新建设计', await until("!!document.querySelector('.ddp-home .new-design') && !document.querySelector('.ddp-recentcard')", 10000))
    const bootTimes=await page("window.ddBootObserver.disconnect();window.ddBootTimes")
    check('骨架延迟至少 300ms 出现，出现后至少保留 400ms', bootTimes.shown-bootTimes.start>=298 && bootTimes.end-bootTimes.shown>=398, JSON.stringify(bootTimes))
    // This fixture is seeded for the later new-design suite. Test a genuinely empty frame library first.
    const frameFixture = path.join(HOME, '.dsh', 'design-frames', 'demo-popup')
    const parkedFrame = path.join(tmp, 'parked-frame')
    fs.renameSync(frameFixture, parkedFrame)
    try { await onboard.home() } finally { fs.renameSync(parkedFrame, frameFixture) }
    if (ONLY_ONBOARDING) {
      // 方案 A 顶栏实测：360 / 560 / 640 / 1000 × 深浅 ×（画布 / 素材库），同一条 52 高贴顶，不溢出、不叠、不挤；窄栏页签只剩图标
      const barLayout = async (lang, proj) => {
        const out = []
        await setFullPane(true) // 量 1000 要侧栏全屏，不然右侧栏最宽只有 ~720
        for (const w of [360, 560, 640, 1000]) for (const dark of [false, true]) {
          await page(`document.querySelector('.dd-top').closest('.ddp').style.maxWidth='${w}px';document.body.toggleAttribute('data-ds-dark-theme',${dark})`)
          await sleep(300)
          for (const view of proj ? ['canvas', 'library'] : ['home']) {
            if (view === 'library') { await page("document.querySelector('.dd-nav [data-tab=assets]').click()"); await until("!!document.querySelector('.ddp-home .ddp-library-page')", 4000); await sleep(300) }
            const r = await page(`(() => {
              const bar = document.querySelector('.dd-top'), d = bar.closest('.ddp'), br = bar.getBoundingClientRect(), dr = d.getBoundingClientRect()
              const kids = [...bar.children].filter(c => c.getClientRects().length && !c.matches('.dd-sp'))
              const rs = kids.map(c => c.getBoundingClientRect())
              const inside = rs.every(r => r.left >= br.left - .5 && r.right <= br.right + .5 && r.top >= br.top - .5 && r.bottom <= br.bottom + .5)
              const overlap = rs.some((r, i) => i && r.left < rs[i - 1].right - .5)
              const pj = bar.querySelector('.dd-ptab .dd-pj'), tabs = [...bar.querySelectorAll('.dd-navt')]
              const squashed = (!!pj && pj.getBoundingClientRect().width < 60) || tabs.some(t => t.getBoundingClientRect().width < 28)
              const hit = tabs.every(t => { const q = t.getBoundingClientRect(); return document.elementFromPoint(q.x + q.width / 2, q.y + q.height / 2)?.closest('.dd-navt') === t })
              return { w: Math.round(dr.width), h: Math.round(br.height), top: Math.round(br.top - dr.top), inside, overlap, squashed, hit,
                scroll: d.scrollWidth > d.clientWidth + 1 || bar.scrollWidth > bar.clientWidth + 1, labels: tabs.map(t => getComputedStyle(t.querySelector('.lb')).display !== 'none'),
                icons: tabs.map(t => { const s = t.querySelector('svg'); const q = s && s.getBoundingClientRect(); return !!(q && q.width > 0 && q.height > 0) }),
                glass: bar.classList.contains('glass'), bg: getComputedStyle(bar).backgroundColor }
            })()`)
            out.push({ lang, want: w, dark, view, ...r })
            await shot(`bar-${lang}-${w}-${dark ? 'dark' : 'light'}-${view}`, await page(pane))
            if (view === 'library') { await page("document.querySelector('.dd-navt[data-tab=canvas]').click()"); await until("!document.querySelector('.ddp-home')", 4000); await sleep(200) }
          }
        }
        await page("document.querySelector('.dd-top').closest('.ddp').style.removeProperty('max-width');document.body.removeAttribute('data-ds-dark-theme')")
        const bad = out.filter(r => Math.abs(r.w - r.want) > 1 || r.h !== 52 || r.top !== 0 || !r.inside || r.overlap || r.squashed || r.scroll || !r.hit || (r.view === 'canvas') !== r.glass)
        check(`顶栏 ${lang}${proj ? '' : ' 无项目'} 360/560/640/1000 深浅${proj ? '、画布与素材库' : ''}：同一条 52 高贴顶，不溢出不叠不挤不遮`, !bad.length, JSON.stringify(bad))
        // ≤480 先只留字；字也放不下才只剩图标（360 的英文 + 项目名）；宽栏图标和字都在
        const tabLook = (r) => r.w > 480 ? '11' : lang === 'en' && proj ? '01' : '10'
        check(`顶栏 ${lang}${proj ? '' : ' 无项目'}：一级页签窄栏只留字、字放不下才换成图标，宽栏图标和字都在`, out.every(r => r.labels.every((hasLabel, idx) => `${+hasLabel}${+r.icons[idx]}` === tabLook(r))), JSON.stringify(out.map(r => [r.w, r.view, r.labels.map(Number).join(''), r.icons.map(Number).join('')])))
        return out
      }
      await barLayout('zh', false)
      // 关着自动预览 / 不是在做设计时模型写的网页：首页一条「刚写好 xx」，点「预览」就开，× 收掉同一个文件不再提示（2.0 发版审查 GLM #1）
      const hintQ = "document.querySelector('.ddp-home .ddp-hint')"
      await say('PLAIN-HTML-plaina 写个网页')
      const hintA = await until("!!" + hintQ + "?.textContent.includes('plaina.html')", 15000)
      const hintTx = hintA && await page(hintQ + ".textContent")
      check('普通网页不自动打开，首页出「刚写好 plaina.html ｜ 预览 ｜ ×」', !!hintA && /刚写好\s*plaina\.html预览/.test(hintTx) && await page("!document.querySelector('.dd-cvbar .dd-proj .dd-pj') && !!" + hintQ + ".querySelector('.x')"), hintTx)
      await shot('home-hint', await page(pane))
      await page(hintQ + ".querySelector('.x').click()")
      check('点 × 收起提示', await until('!' + hintQ, 3000))
      await say('PLAIN-HTML-plainb 再写一个')
      check('换一个新写的网页又提示', await until(hintQ + "?.textContent.includes('plainb.html')", 15000))
      await page(hintQ + ".querySelector('.go').click()")
      check('点「预览」打开刚写的网页', await until("!!document.querySelector('iframe.ddp-frame[src*=\"plainb.html\"]')", 15000))
      await say('DESIGN-OPEN 做一个咖啡 App')
      await until("!!document.querySelector('iframe.ddp-frame[src*=\"home.html\"]') && !!document.querySelector('.dd-cvbar .dd-proj .dd-pj')",30000)
      await barLayout('zh', true)
      await onboard.canvas()
      await page("document.querySelector('.dd-navt[data-tab=home]').click()")
      check('打开作品后仅保留新建与最近设计', await until("!!document.querySelector('.ddp-recentcard') && !document.querySelector('.home-starter')",6000))
      await page("document.querySelector('.ddp-home .new-design').click()")
      await until("!!document.querySelector('.ddp-newsheet')", 4000)
      await setOnboarding(false, {})
      await sleep(250)
      check('有新建面板时首次开场等候', await page("!!document.querySelector('.ddp-newsheet') && !document.querySelector('.dd-tour')"))
      await chrome.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] }, sessionId)
      await page("document.querySelector('.ddp-newsheet .np-hd .back').click()")
      check('关闭面板后出现开场，减少动态时遮罩淡入且光圈不闪', await until(`(() => {
        const tour = document.querySelector('.dd-tour'), ring = tour?.querySelector('.tour-ring')
        return ring && getComputedStyle(tour).animationName === 'dd-fade' && getComputedStyle(ring,'::after').animationName === 'none'
      })()`, 5000))
      await page("document.querySelector('.tour-card .dd-x').click()")
      await until("!document.querySelector('.dd-tour')", 3000)
      await chrome.cdp('Emulation.setEmulatedMedia', { features: [] }, sessionId)
      await chrome.cdp('Page.reload', {}, sessionId)
      await until("!!document.querySelector('.ddp-head')", 20000)
      await page("document.querySelector('.ddp-head')?.click()")
      await until("!!document.querySelector('.ddp-top .dd-nav')", 12000)
      if (!await page("!!document.querySelector('.ddp-home')")) await page("document.querySelector('.dd-navt[data-tab=home]')?.click()")
      check('实际刷新后回到首页仍记得开场已关闭', await until("!!document.querySelector('.ddp-recentcard') && !document.querySelector('.dd-tour') && JSON.parse(localStorage.getItem('ddp-onboard-v1')).welcome", 6000))
      // 英文界面再量一遍顶栏
      await chrome.cdp('Emulation.setUserAgentOverride', { userAgent: await page('navigator.userAgent'), acceptLanguage: 'en-US,en' }, sessionId)
      await chrome.cdp('Page.reload', {}, sessionId)
      await until("document.documentElement.lang === 'en' && !!document.querySelector('.ddp-head')", 20000)
      await page("document.querySelector('.ddp-head')?.click()")
      await until("!!document.querySelector('.dd-cvbar .dd-proj .dd-pj')", 15000)
      if (await page("!!document.querySelector('.dd-navt[data-tab=canvas]')")) await page("document.querySelector('.dd-navt[data-tab=canvas]').click()")
      await until("!document.querySelector('.ddp-home') && !!document.querySelector('iframe.ddp-frame')", 15000)
      await barLayout('en', true)
      logCheck(); throw MODE_DONE
    }
    await sec('home-empty', async () => {
    await page("document.querySelector('.home-more>button').click()")
    await until("!![...document.querySelectorAll('.home-more [role=menuitem]')].find(b=>b.textContent.includes('HTML'))",2500)
    await page("[...document.querySelectorAll('.home-more [role=menuitem]')].find(b=>b.textContent.includes('HTML')).click()")
    await until("!!document.querySelector('.ddp-openhtml input')",2500)
    const htmlExit = await page(`(async () => { const panel=document.querySelector('.ddp-openhtml'); panel.querySelector('.hd button').click(); await new Promise(requestAnimationFrame); return ${animationProbe}(panel,'dd-dialog-out') })()`)
    check('打开 HTML 面板收起时保持节点直到退场结束',htmlExit)
    if (htmlExit) { await shot('gem-html-exit',await page(pane)); await page("document.querySelector('.ddp-openhtml').getAnimations().forEach(a=>a.play())") }
    await until("!document.querySelector('.ddp-openhtml')",2000)
    const emptyDark = await page("document.body.hasAttribute('data-ds-dark-theme')")
    await page("document.body.setAttribute('data-ds-dark-theme',''); document.querySelector('.ddp-newcard').closest('.ddp').style.maxWidth='360px'")
    await sleep(300)
    await shot('p-home-empty-360-d', await page(pane))
    await openNew()
    const splitFade=await page(`(async()=>{
      const sheet=document.querySelector('.ddp-newsheet')
      sheet.querySelector('.np-hd .back').click()
      await new Promise(requestAnimationFrame)
      await new Promise(requestAnimationFrame)
      const pres=sheet.closest('.dd-pres'), card=${animationProbe}(sheet,'dd-dialog-out')
      return {card,out:pres?.classList.contains('out'),hidden:pres?.getAttribute('aria-hidden'),sheet:getComputedStyle(sheet).opacity,paper:sheet.classList.contains('ddp-newpaper')}
    })()`)
    check('深色新建纸页退场时保持节点并播放退出动画',splitFade.card && splitFade.out && splitFade.hidden==='true' && splitFade.paper && +splitFade.sheet<1,JSON.stringify(splitFade))
    if(splitFade.card) await shot('gem-new-exit',await page(pane))
    await page("document.querySelector('.ddp-newsheet')?.getAnimations({subtree:true}).forEach(a=>a.play())")
    await until("!document.querySelector('.ddp-newsheet')",2000)
    await page(`document.body.toggleAttribute('data-ds-dark-theme', ${emptyDark}); document.querySelector('.ddp-newcard').closest('.ddp').style.removeProperty('max-width')`)
    await tabClick('.dd-nav', '我的')
    const emptyButton = await until("!!document.querySelector('.ddp-workswrap .new-design')", 5000)
    check('我的作品为空时本地插画已加载', await until(`document.querySelector('.ddp-workswrap .ddp-empty img[src$="empty-works.webp"]')?.naturalWidth > 0`, 5000))
    if (emptyButton) {
      const dark = await page("document.body.hasAttribute('data-ds-dark-theme')")
      await page(`document.body.setAttribute('data-ds-dark-theme',''); document.querySelector('.ddp-workswrap').closest('.ddp').style.maxWidth='360px'`)
      await sleep(500)
      check('我的空状态：360px 时两个按钮同高且上下对齐', await page(`(() => {
        const [a,b] = [...document.querySelectorAll('.ddp-workswrap .acts button')].map(el => el.getBoundingClientRect())
        return a.height >= 44 && a.height === b.height && a.top === b.top
      })()`))
      await shot('p-mine-empty-360-d', await page(pane))
      await page("document.body.removeAttribute('data-ds-dark-theme')")
      await sleep(250)
      await shot('p-mine-empty-360-l', await page(pane))
      await page("document.querySelector('.ddp-workswrap').closest('.ddp').style.removeProperty('max-width')")
      await page(`document.body.toggleAttribute('data-ds-dark-theme', ${dark})`)
    }
    if (emptyButton) await page("document.querySelector('.ddp-workswrap .new-design').click()")
    check('我的设计为空时可打开同一面板', emptyButton && await until("!!document.querySelector('.ddp-newsheet .np-kd.more')", 3000))
    if (emptyButton) await closeNew()
    await tabClick('.dd-nav', '首页')
    })
    const originalDark = await page("document.body.hasAttribute('data-ds-dark-theme')")
    fs.mkdirSync(path.dirname(FIRST_DRAFT), { recursive: true })
    await say('WAIT-PALETTE')
    try {
      check('首屏生成中显示占位框、三只鼠标和状态胶囊', await until("document.querySelectorAll('.ddp-wait .ddp-gd .c').length === 3 && !!document.querySelector('.dd-cap .dd-orb')", 6000))
      check('仅写好 tokens.css 时，首屏等待动画使用工程的深主色', await until("document.querySelector('.ddp-wait')?.closest('.ddp').style.getPropertyValue('--dd-design-accent') === '#660874'", 6000))
      await page("document.querySelector('.ddp-wait').closest('.ddp').style.maxWidth='560px'")
      await setFullPane(true)
      for (const width of [360, 1000]) {
        await page(`document.querySelector('.ddp-wait').closest('.ddp').style.maxWidth='${width}px'`)
        check(width + 'px 首屏等待时停止和输入框都能点击', await until(`(() => {
          const root = document.querySelector('.ddp-wait')?.closest('.ddp')
          const stop = root?.querySelector('.dd-stop'), chat = root?.querySelector('.ddp-floatchat')
          if (!stop || !chat) return false
          const b = stop.getBoundingClientRect(), c = chat.getBoundingClientRect()
          return b.bottom < c.top && stop.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2))
        })()`,3000))
        await sleep(800)
        await shot('batch1-wait-' + width, await page(pane))
      }
      await setFullPane(false)
      await page("document.querySelector('.ddp-wait').closest('.ddp').style.maxWidth='560px'")
      // 等三只鼠标都走到自己的框，截图保留三个人名。
      await until("document.querySelector('.ddp-gd') && [...document.querySelectorAll('.ddp-gd .c')].every(c => !c.getAnimations().some(a => a.playState === 'running'))", 10000)
      for (const dark of [true,false]) {
        await page(`document.body.toggleAttribute('data-ds-dark-theme', ${dark})`)
        await sleep(200)
        await shot('boundary-wait-' + (dark ? 'dark' : 'light'), await page(pane))
      }
    } finally {
      finishPaletteWait?.()
      await page(`document.querySelector('.ddp')?.style.removeProperty('max-width'); document.body.toggleAttribute('data-ds-dark-theme',${originalDark})`)
    }
    await until("!!document.querySelector('.ddp-home .new-design')", 6000)
    const { createLibrary } = await import('../lib/works.js')
    const works = createLibrary({ dir: path.join(HOME, '.dsh', 'dsh-design-studio') })
    const seedDir = path.join(ROOT, 'gallery-seed')
    const seed = JSON.parse(fs.readFileSync(path.join(seedDir, 'index.json'), 'utf8'))
    const brandDir = path.join(HOME, '.dsh', 'design-systems', 'nail-booking')
    fs.mkdirSync(brandDir, { recursive: true })
    const nails = seed.designs.find(e => e.id === 'orderg-x__nail-booking')
    // 自带模板不一定带 tokens.css，这里固定一份
    const brandTokens = ':root{--color-bg:#F6EFE6;--color-surface:#FFF9F2;--color-text:#2B1D14;--color-muted:#6E5A4B;--color-line:#E7D9C8;--color-primary:#A9542A;--color-on-primary:#FFFFFF;--color-accent:#5E7A4A;--font-sans:"PingFang SC","Microsoft YaHei",system-ui,sans-serif;--text-md:14px;--text-xl:20px;--space-4:16px;--radius-md:16px;--shadow:0 8px 24px rgba(120,72,30,.12)}\n'
    fs.writeFileSync(path.join(brandDir, 'tokens.css'), brandTokens)
    fs.writeFileSync(path.join(brandDir, 'system.json'), JSON.stringify({ name: nails.title.zh }))
    const slugs = ['nail-booking', 'winter-soup', 'mist-writer', 'book-club', 'lingjing-pitch', 'time-bookshop']
    for (const [i, slug] of slugs.entries()) {
      const e = seed.designs.find((it) => it.id === 'orderg-x__' + slug)
      const dir = path.join(tmp, 'work', slug)
      fs.cpSync(path.join(seedDir, 'd', e.id, e.rev), dir, { recursive: true })
      const updated = new Date(Date.now() + (slug === 'winter-soup' ? 3600000 : -i * 5 * 3600000))
      for (const screen of e.screens) fs.utimesSync(path.join(dir, screen.file), updated, updated)
      works.put(dir, { title: e.title.zh, kind: e.kind })
    }
    const designFile = path.join(tmp,'work','nail-booking','design.json')
    fs.writeFileSync(path.join(path.dirname(designFile), 'tokens.css'), brandTokens)
    const manifest = JSON.parse(fs.readFileSync(designFile,'utf8'))
    fs.writeFileSync(designFile,JSON.stringify({ ...manifest, accent:'#660874' }))
    for (const name of fs.readdirSync(path.dirname(designFile)).filter(n => /\.html$/i.test(n))) {
      const file = path.join(path.dirname(designFile), name)
      fs.writeFileSync(file, fs.readFileSync(file,'utf8').replace(/<head\b[^>]*>/i, '$&<meta name="dsh-states" content="normal:正常,alarm:报警"><link rel="stylesheet" href="tokens.css">'))
    }
    await say('OPEN-SHOWCASE 打开甲上美甲')
    await until(`!!document.querySelector('.dd-cvbar .dd-proj .dd-pj')`, 30000)
    check('打开设计后清单主色优先于 tokens 主色', await until("document.querySelector('.dd-bar')?.closest('.ddp').style.getPropertyValue('--dd-design-accent') === '#660874'", 5000))
    await onboard.canvas()
    await page("document.querySelector('.dd-navt[data-tab=home]').click()")
    await until("!!document.querySelector('.ddp-home .ddp-recentcard')",8000)
    check('已有设计后两个空首页起点消失', await page("document.querySelectorAll('.home-starter').length===0 && !!document.querySelector('.ddp-recentcard')"))
    await sec('mine-page', async () => {
    await tabClick('.dd-nav','我的')
    await until("document.querySelectorAll('.ddp-page.current .ddp-works .ddp-work').length>=2",7000)
    await hoverCard('.ddp-page.current .ddp-work.cur','02b-我的当前卡')
    const pocketTitle = seed.designs.find((it) => it.id === 'orderg-x__mist-writer').title.zh
    const removal = '.ddp-page.current .ddp-works .ddp-work:has(.th[aria-label=' + JSON.stringify(pocketTitle) + '])'
    await page("document.querySelector('"+removal+" .dd-wkm>button').click()")
    const beforeRemoval = await page("document.querySelectorAll('.ddp-page.current .ddp-works .ddp-work').length")
    const tileGeometry = "Array.from(document.querySelectorAll('.ddp-page.current .ddp-works .ddp-work'),n=>[n.offsetLeft,n.offsetTop,n.offsetHeight]).join('/')"
    const tiles = await page(tileGeometry)
    await page("[...document.querySelectorAll('.dd-wkm [role=menuitem]')].find(b=>b.textContent.includes('移出')).click()")
    check('确认移出浮在卡片内部，其余卡片尺寸与位置不变',await page(tileGeometry)===tiles && await page("getComputedStyle(document.querySelector('.ddp-work .sure')).position==='absolute'"))
    await pauseMotion('08-列表删除', "document.querySelector('.ddp-work .sure .danger').click();", ['dd-remove'])
    check('余项按位移滑到新位置',await page("(async()=>{const end=performance.now()+3000;while(performance.now()<end){if(document.getAnimations().some(a=>a.id==='dd-reflow' && a.effect.getKeyframes().some(f=>f.translate && f.translate!=='0px 0px')))return true;await new Promise(requestAnimationFrame)}return false})()"))
    check('移出后余项重新排位',await until("document.querySelectorAll('.ddp-page.current .ddp-works .ddp-work').length==="+(beforeRemoval-1),3000))
    const removalUndo = "[...document.querySelectorAll('.dd-pres:not(.out)>.ddp-toast button')].find(b=>b.textContent==='撤销' && b.parentElement.textContent.includes('已移出列表'))"
    check('移出结果提供本次操作的撤销按钮',await until('!!('+removalUndo+')',4000))
    await page('('+removalUndo+')?.click()')
    check('移出仍可撤销',await until("document.querySelectorAll('.ddp-page.current .ddp-works .ddp-work').length==="+beforeRemoval+" && !!document.querySelector("+JSON.stringify(removal)+")",4000))
    await tabClick('.dd-nav','首页')
    })
    await sec('nav-shots', () => navigationShots(seed))
    // The catalog has multi-slide decks and multi-page websites. Exercise real
    // single-page works with a custom slide size and a web page three times its width.
    for (const [slug, kind, size, height] of [['single-slide', 'slides', '1440x810', 810], ['long-web', 'web', '800x600', 2400]]) {
      const dir = path.join(tmp, 'work', slug), file = path.join(dir, 'index.html')
      fs.mkdirSync(dir)
      fs.writeFileSync(file, '<!doctype html><meta name="dsh-design" content="' + kind + ' ' + size + '"><style>body{margin:0;height:' + height + 'px;background:linear-gradient(#123,#fed)}</style><title>' + slug + '</title><footer style="position:absolute;bottom:0">Fin</footer>')
      fs.utimesSync(file, new Date(0), new Date(0))
      works.put(dir, { title: slug, kind })
    }
    await page("document.querySelector('.dd-navt[data-tab=canvas]').click()")
    await until("!document.querySelector('.ddp-home')",2500)
    await sec('canvas-bounds', () => canvasBounds(true))
    await sec('state-bar', () => stateBarBounds('zh'))
    await sec('canvas-commands', () => canvasCommandsCheck())
    await sec('page-settings', () => pageSettingsCheck())
    await page(`document.querySelector('.dd-navt[data-tab=home]').click(), 1`)
    check('打磨截图：先回到设计台首页', await until(`!!document.querySelector('.ddp-home .ddp-newcard')`, 20000))
    await sec('chat', chatFlow)
    await page(`document.querySelector('.dd-navt[data-tab=home]').click()`)
    await until(`!!document.querySelector('.ddp-home .ddp-newcard')`, 5000)
    await sec('polish-shots', () => polishShots(seed))
    logCheck()
    throw MODE_DONE
  }
  if (ONLY_LIB) {
    fs.mkdirSync(WEBD, { recursive: true })
    fs.writeFileSync(path.join(WEBD, 'index.html'), '<!doctype html><html><head><meta charset="utf-8"><title>网页</title></head><body><h1>网页</h1></body></html>')
    await say('OPEN-WEB 打开网页')
    await until(`!!document.querySelector('.dd-cvbar .dd-proj .dd-pj')`, 30000)
    await page(`document.querySelector('.dd-navt[data-tab=home]').click(), 1`)
    check('市场 / 我的：先回到设计台首页', await until(`!!document.querySelector('.ddp-home .ddp-newcard')`, 20000))
    await sec('lib', libCheck)
    logCheck()
    throw MODE_DONE
  }
  if (ONLY_WALL) {
    fs.mkdirSync(WEBD, { recursive: true })
    fs.writeFileSync(path.join(WEBD, 'index.html'), '<!doctype html><html><head><meta charset="utf-8"><title>网页</title></head><body><h1>网页</h1></body></html>')
    await say('OPEN-WEB 打开网页')
    await until(`!!document.querySelector('.dd-cvbar .dd-proj .dd-pj')`, 30000)
    await page(`document.querySelector('.dd-navt[data-tab=home]').click(), 1`)
    check('风格库：先回到设计台首页', await until(`!!document.querySelector('.ddp-home .ddp-newcard')`, 20000))
    await sec('wall', wallCheck)
    logCheck()
    throw MODE_DONE
  }
  if (ONLY_MOTION) {
    fs.mkdirSync(WEBD, { recursive: true })
    fs.writeFileSync(path.join(WEBD, 'index.html'), '<!doctype html><html><head><meta charset="utf-8"><title>网页</title></head><body><h1>网页</h1></body></html>')
    await say('OPEN-WEB 打开网页')
    await until(`!!document.querySelector('.dd-cvbar .dd-proj .dd-pj')`, 30000)
    await page(`document.querySelector('.dd-navt[data-tab=home]').click(), 1`)
    check('组件库：先回到设计台首页', await until(`!!document.querySelector('.ddp-home .ddp-newcard')`, 20000))
    await sec('motion', motionCheck)
    logCheck()
    throw MODE_DONE
  }
  if (ONLY_28) { await sec('tune', () => tuneCheck()); await sec('big', bigCheck); await sec('mode', modeCheck); logCheck(); throw MODE_DONE }

  async function waitFor(fn, ms) {
    const end = Date.now() + ms
    while (Date.now() < end) { const v = fn(); if (v) return v; await sleep(300) }
    return null
  }

  async function nodeIn(key, selector) {
    const { root } = await chrome.cdp('DOM.getDocument', { depth: -1, pierce: true }, sessionId)
    let doc = null
    const walk = (n) => {
      if (doc || !n) return
      if (n.nodeName === 'IFRAME' && n.contentDocument && /ddp-frame cur/.test((n.attributes || []).join(' ')) && (n.attributes || []).some((x) => String(x).includes(key))) doc = n.contentDocument
      for (const c of n.children || []) walk(c)
      if (n.contentDocument) walk(n.contentDocument)
    }
    walk(root)
    if (!doc) return 0
    const { nodeId } = await chrome.cdp('DOM.querySelector', { nodeId: doc.nodeId, selector }, sessionId)
    return nodeId
  }

  async function pickChecks() {
    // 选择工具：点中元素旁边浮出操作条（改字 ｜ 样式 ｜ 问 AI），「问 AI」直接放进对话；页面改过、重载过，操作条收起，过期的不带（#34）
    const SELBAR = `document.querySelector('.dd-selbar')`
    const chips = () => page(`document.querySelectorAll('[data-composer-chip="dsh-design-studio"]').length`)
    const sent = () => page(`String((${composerText}) || '')`)
    const count = (text, part) => text.split(part).length - 1
    const barOn = () => page(`!!${SELBAR}`)
    const toast = () => page(`document.querySelector('.ddp-toast.dd-msg')?.innerText.trim() || ''`)
    const pickMode = async () => { await page(`document.querySelector('.ddp-dock button.pick').click()`); await sleep(800) }
    const add = async () => { await page(`${SELBAR}?.querySelector('.sb.ai')?.click()`); await sleep(1500) }
    const pickIn = async (key, selector) => { // 画布上点另一屏的第一下可能只是选中那一屏：没出操作条就再点一下
      for (let i = 0; i < 3; i++) {
        await clickIn(key, selector)
        if (await until(`!!${SELBAR}`, 2500)) return true
      }
      return false
    }
    const touch = async (file) => { fs.appendFileSync(path.join(DESIGN, file), `\n<!-- changed ${Date.now()} -->\n`); await sleep(5000) }
    const single = async (key) => {
      await page(CANVAS)
      await sleep(800)
      await page(`(() => {
        const s = document.querySelector('.ddp-shield[data-key="${key}"]')
        if (!s) return
        const r = s.getBoundingClientRect()
        const o = { bubbles: true, button: 0, clientX: r.left + 10, clientY: r.top + 10 }
        s.dispatchEvent(new PointerEvent('pointerdown', o))
        window.dispatchEvent(new PointerEvent('pointerup', o))
      })()`)
      await sleep(300)
      await page(SINGLE)
      await until(`!!document.querySelector('iframe.ddp-frame.cur[src*="${key}"]')`, 15000)
      await sleep(1500)
    }

    // ① 选中以后那页改过了：操作条跟着收，接着选别的照样能问 AI
    await pickMode()
    const first = await pickIn('home.html', 'h1')
    await touch('home.html')
    check('#34 选中以后那页改过、重载了：操作条收起', first && !(await barOn()), JSON.stringify({ first, bar: await barOn() }))
    await pickIn('menu.html', 'a.go')
    let n = await chips()
    await add()
    let text = await sent()
    check('#34 改过页面以后接着选，「问 AI」把新选的放进对话，旧的不带', await chips() === n + 1 && text.includes('〔选中元素〕a.go') && !text.includes('〔选中元素〕h1') && !(await barOn()), `${await chips()}/${n} ${await toast()}`)

    // ② 选完那页改了：不能把改之前的元素交给 AI；重新选一次就行
    await pickIn('menu.html', 'h1')
    await touch('menu.html')
    n = await chips()
    if (await barOn()) await add()
    check('#34 选完页面改过：不带进对话（操作条收起，或者叫重新选）', await chips() === n && !(await barOn()), `${await toast()} | ${await barOn()}`)
    await pickIn('menu.html', 'h1')
    await add()
    check('#34 重新选一次就加得进去', await chips() === n + 1, `${await chips()}/${n} ${await toast()}`)
    await pickMode()

    // ③ 交互里点链接跳到别的页，再点选
    await single('home.html')
    await page(`document.querySelector('.dd-single-interact')?.click()`)
    await sleep(800)
    await clickIn('home.html', 'a.go')
    let jumped = false
    for (let i = 0; i < 30 && !jumped; i++) { await sleep(300); jumped = !!(await nodeIn('home.html', 'ul li')) }
    check('#34 交互里点链接跳到了菜单页', jumped)
    await sleep(1500)
    await pickMode()
    n = await chips()
    const menuBefore = count(await sent(), 'menu.html')
    await pickIn('home.html', 'h1')
    await add()
    text = await sent()
    check('#34 跳页后第一次选就加得进去，写的是跳到的那页', await chips() === n + 1 && count(text, 'menu.html') > menuBefore, `${await chips()}/${n} ${await toast()}`)
    // ⑤ 选完把跳到的那页改了名：预览里那页没了，选的就不能再带进对话
    {
      const from = path.join(DESIGN, 'menu.html')
      const to = path.join(DESIGN, 'menu-renamed.html')
      n = await chips()
      const picked = await pickIn('home.html', 'h1')
      fs.renameSync(from, to)
      try {
        await sleep(5000)
        const still = await barOn()
        if (still) await add()
        check('#34 选完那页改了名：不带进对话（操作条收起，或者叫重新选）', picked && await chips() === n && (!still || await toast() === '页面已更新，请重新选择') && !(await barOn()), JSON.stringify({ picked, still, chips: await chips(), n, toast: await toast(), bar: await barOn() }))
      } finally { fs.renameSync(to, from); await sleep(4000) }
    }
    await pickMode()

    // ④ 并排看全部状态：开着的时候页面改了
    const menuFile = path.join(DESIGN, 'menu.html')
    const menu0 = fs.readFileSync(menuFile, 'utf8')
    try {
      fs.writeFileSync(menuFile, menu0.replace(/<head\b[^>]*>/i, '$&<meta name="dsh-states" content="default:有菜品, empty:空菜单">'))
      await sleep(4000)
      await single('menu.html')
      await until(`!!document.querySelector('.dd-cvbar .ddp-stt')`, 10000)
      await page(`document.querySelector('.dd-cvbar .ddp-stt').click()`)
      await sleep(800)
      await page(`[...document.querySelectorAll('[role=menuitem],[role=menuitemradio],[role=menuitemcheckbox],[role=option]')].find((x) => x.textContent.includes('并排看全部状态'))?.click()`)
      await until(`document.querySelectorAll('.ddp-cell iframe.cur[src*="menu.html"]').length === 2`, 15000)
      await sleep(2000)
      await touch('menu.html')
      await pickMode()
      n = await chips()
      await pickIn('menu.html', 'h1')
      await add()
      check('#34 并排看全部状态时页面改过，再选照样加得进去', await chips() === n + 1, `${await chips()}/${n} ${await toast()}`)
      await shot('pick-34', await page(pane))
    } finally { fs.writeFileSync(menuFile, menu0) }
  }

  async function clickIn(key, selector) {
    const id = await nodeIn(key, selector)
    if (!id) return false
    const { quads } = await chrome.cdp('DOM.getContentQuads', { nodeId: id }, sessionId)
    const q = quads && quads[0]
    if (!q) return false
    const x = (q[0] + q[2] + q[4] + q[6]) / 4
    const y = (q[1] + q[3] + q[5] + q[7]) / 4
    await chrome.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }, sessionId)
    for (const type of ['mousePressed', 'mouseReleased']) await chrome.cdp('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 }, sessionId)
    return true
  }

  async function inPage(frameExpr, expression) {
    await chrome.cdp('Runtime.enable', {}, sessionId)
    const { result } = await chrome.cdp('Runtime.evaluate', { expression: frameExpr }, sessionId)
    const { node } = await chrome.cdp('DOM.describeNode', { objectId: result.objectId }, sessionId)
    const c = chrome.events.filter((m) => m.sessionId === sessionId && m.method === 'Runtime.executionContextCreated' && m.params.context.auxData && m.params.context.auxData.frameId === node.frameId && m.params.context.auxData.isDefault).pop()
    const r = await chrome.cdp('Runtime.evaluate', { expression, contextId: c.params.context.id, returnByValue: true }, sessionId)
    return r.result && r.result.value
  }

  // 跨段共享的变量都提升到这里：分段容器各自成闭包，段里读写的还是同一批
  let frames, flagged, look, CHECK_BTN, BADGE, items, has, end, gone, EXPORTS, pdf, demo, picked, openCanvasGuide, who, live, after, left, pv, drag, tool, fr, red, cp, hit, inFrame, title, rf, pngs, VERDOCK, side, project, pmMain, pmClose, menuOpen, setCustomSize, custom, back, box, pdfsNow, openExport, webCur
  // ②0 第一屏边写边看：右侧栏关着，草稿一开始流就弹出来，不等文件落地
  await sec('write-stream', async () => {
  fs.mkdirSync(path.dirname(FIRST_DRAFT), { recursive: true })
  fs.writeFileSync(path.join(path.dirname(FIRST_DRAFT), 'tokens.css'), ':root{--brand:#660874}')
  const drawerShut = await page(`!document.querySelector('.ddp-stage, .ddp-home')`)
  await say('DRAFT-FIRST 写第一屏')
  const earlyDraft = await until(`!!document.querySelector('.ddp-stage, .ddp-home')`, 7000)
  check('第一屏边写边看：右侧栏关着，草稿开始流就弹出来（文件还没落地）', drawerShut === true && !!earlyDraft && !fs.existsSync(FIRST_DRAFT), JSON.stringify({ drawerShut, earlyDraft, landed: fs.existsSync(FIRST_DRAFT) }))
  await sleep(1500) // 草稿框淡入、垫底色要一两拍：别截在半路（文件 8 秒后才落地，等这一下不碍事）
  const priorDark = await page("document.body.hasAttribute('data-ds-dark-theme')")
  await page("document.body.setAttribute('data-ds-dark-theme','')")
  check('首屏草稿在落盘前读到 tokens.css 深主色', await until("document.querySelector('.ddp[style]')?.style.getPropertyValue('--dd-design-accent') === '#660874'", 3000) && !fs.existsSync(FIRST_DRAFT))
  await shot('draft-first-dark-accent', await page(pane))
  await page(`document.body.toggleAttribute('data-ds-dark-theme',${priorDark})`)
  await shot('draft-first')
  for (let i = 0; i < 60 && !fs.existsSync(FIRST_DRAFT); i++) await sleep(250)
  await sleep(2500)

  })
  // ② 模型调 preview_page → 右侧栏画布三屏
  await sec('preview', async () => {
  await say('DESIGN-OPEN 做一个咖啡 App')
  frames = await until(`document.querySelectorAll('iframe[src*="127.0.0.1"]').length >= 3 && document.querySelectorAll('iframe[src*="127.0.0.1"]').length`, 60000)
  check('右侧栏打开，画布三屏', frames >= 3, `iframe ${frames}；模型请求 ${JSON.stringify(llmLog.slice(-3))}；页面 ${(await page('document.body.innerText.slice(-500)').catch((e) => e.message))}`)
  await sleep(2500) // 等预览页里的 picker 就绪

  })
  await sec('round4', round4)
  await sec('canvas-commands', canvasCommandsCheck)
  await sec('page-settings', pageSettingsCheck)
  await sec('canvas-first', async () => {
  await until("!!document.querySelector('.ddp-cell iframe.cur')", 8000)
  await shot('1-canvas')
  check('无清单主色时等待配色继承 tokens 品牌色', await until("document.querySelector('.dd-bar')?.closest('.ddp').style.getPropertyValue('--dd-design-accent') === '#6b3e26'", 5000))
  await page(`document.querySelector('.dd-navt[data-tab=home]').click()`)
  await until(`!!document.querySelector('.ddp-newcard')`, 5000)

  })
  await sec('chat', chatFlow)
  // ②b 模型自己体检：调 check_design → 右侧栏量完把清单交回
  await sec('check-design', async () => {
  // 有问题的屏：无头浏览器量的按「屏名 + 编号的问题」分段，设计目录写在开头；右侧栏量的每条带完整路径
  flagged = (txt) => {
    if (!txt) return []
    if (txt.startsWith('用无头浏览器')) return txt.includes(DESIGN) ? txt.split('\n\n').slice(1).filter((x) => /\n {2}\d+\. /.test(x)).map((x) => x.split(/[「\n]/)[0]) : ['（没写设计目录）']
    return ['home.html', 'menu.html', 'cart.html'].filter((k) => txt.includes(path.join(DESIGN, k)))
  }
  await say('SELF-CHECK 自己量一下')
  const self1 = await waitFor(() => selfChecks[0], 40000)
  check('模型调 check_design，量完把清单交回', self1 && /量了 3 屏.*发现 4 个问题/.test(self1), self1 || JSON.stringify(llmLog.slice(-3)))
  check('清单里有首屏和四类问题，另两屏没有', !!self1 && JSON.stringify(flagged(self1)) === '["home.html"]' && ['点击区太小', '对比度不够', '文字被截断', '字太小'].every((x) => self1.includes(x)), self1)
  check('严重问题附了局部截图，清单里写看图几', selfCheckImgs[0] >= 1 && /附了 \d+ 张局部截图/.test(self1 || '') && /看图 1/.test(self1 || ''), `${selfCheckImgs[0]} 张；${self1}`)
  if (self1) console.log(`  （check_design：${self1.split('\n')[0]}）`)

  })
  // ②b' 模型要看真实像素：调 look_design → 工具结果里带一张 JPEG 图交给模型
  await sec('look-design', async () => {
  await say('LOOK-AT 看一眼首屏')
  look = await waitFor(() => looks[0], 40000)
  const imgs = Array.isArray(look) ? look.filter((c) => c.type === 'image') : []
  const lookText = Array.isArray(look) ? look.filter((c) => c.type === 'text').map((c) => c.text).join('') : String(look || '')
  check('模型调 look_design，拿回一张真实渲染的图', imgs.length === 1 && imgs[0].source && /jpe?g/.test(imgs[0].source.media_type || '') && (imgs[0].source.data || '').length > 2000 && /375×667/.test(lookText), JSON.stringify(look || llmLog.slice(-3)).slice(0, 400))

  })
  // ②c 模型用提问卡问用户 → 右侧栏不转圈，提示在等回答；答完就没了
  await sec('ask-card', async () => {
  const ASKING = `[...document.querySelectorAll('.ddp-busy, .ddp-chip')].some((c) => /在等你回答|waiting for your answer/.test(c.textContent))`
  await say('ASK-ME 先问问我')
  const asking = await until(ASKING, 30000)
  check('模型提问时右侧栏提示「在等你回答」', asking, await page(`[...document.querySelectorAll('.ddp-busy, .ddp-chip')].map((c) => c.textContent).join(' | ') || '没有提示条'`))
  await shot('1a-asking')
  const answered = await page(`(() => {
    const opt = [...document.querySelectorAll('button, [role="radio"]')].find((b) => /温暖手作/.test(b.textContent || ''))
    if (!opt) return 'no option'
    opt.click()
    return 'ok'
  })()`)
  await sleep(500)
  await page(`(() => { const b = [...document.querySelectorAll('button')].find((x) => /^\s*(提交|Submit)\s*$/.test(x.textContent || '')); if (b) b.click(); return !!b })()`)
  const notAsking = await until(`!(${ASKING})`, 20000)
  check('答完以后提示没了', answered === 'ok' && notAsking, `${answered} / ${await page(`[...document.querySelectorAll('.ddp-busy, .ddp-chip')].map((c) => c.textContent).join(' | ')`)}`)
  await sleep(3000) // 这一轮结束后的自动体检

  })
  // ③ 设计体检
  await sec('audit', async () => {
  CHECK_BTN = `[...document.querySelectorAll('.ddp-dock button')].find((b) => /^(检查|Check)$/.test(b.dataset.tip || ''))`
  BADGE = `(${CHECK_BTN}?.querySelector('.bdg')?.textContent || '')`
  check('工具栏有体检按钮', await until(`!!${CHECK_BTN}`, 10000))
  const badge = await until(BADGE, 15000)
  check('打开设计自动量了一下，按钮上标着 4', badge === '4', `「${badge}」`)
  await shot('1b-badge')
  await canvasBounds()
  await page(`${CHECK_BTN}.click()`)
  const DONE = `(() => { const p = document.querySelector('.ddp-check'); return p && !/正在检查|Checking/.test(p.querySelector('.dd-sh .sub')?.textContent || '') })()`
  check('体检面板出来、跑完', await until(DONE, 30000), await page(`document.querySelector('.ddp-check')?.innerText || '没有面板'`))
  items = await page(`[...document.querySelectorAll('.ddp-check .ddp-ck .nm')].map((x) => x.textContent)`)
  console.log(`  （体检结果：${items.join(' ｜ ')}）`)
  has = (re) => items.some((x) => re.test(x))
  check('查出点击区太小', has(/点击区太小|Tap target/))
  check('查出对比度不够', has(/对比度不够|contrast/i))
  check('查出文字被截断', has(/文字被截断|clipped|cut off/i))
  check('查出字太小', has(/字太小|too small/i))
  const groups = await page(`[...document.querySelectorAll('.ddp-check .ddp-ck .vl')].map((x) => x.textContent).slice(0, 8)`)
  check('问题都在首屏（菜单、购物车干净）', !items.some((x) => /菜单|购物车/.test(x)) && !groups.some((g) => /菜单|购物车|menu|cart/i.test(g)), JSON.stringify(groups))
  await page("[...document.querySelectorAll('.ddp-check button')].find(b=>b.textContent==='查全部').click()")
  check('查全部报告实际已查、失败和未查数', await until("document.querySelector('.ddp-check .dd-sf [role=status]')?.textContent.includes('已查 3，失败 0，未查 0')", 20000))
  await shot('2-check')
  await page(`document.querySelector('.ddp-check .ddp-ck').click()`)
  await sleep(700)
  await shot('3-focus')

  // 让模型改 → 输入框里是体检清单，发出去模型收得到
  await page(`document.querySelector('.ddp-check .dd-sf .dd-bt.pri').click()`)
  const asked = await until(`(() => { const t = ${composerText}; return /〔设计检查〕|\\[Design check\\]/.test(t) && t })()`, 5000)
  check('「加入对话」把清单放进输入框', asked, await page(composerText))
  if (asked) console.log(`  （输入框：${asked.replace(/\n/g, ' ⏎ ').slice(0, 260)}…）`)
  check('清单写明哪一屏、什么问题', /首页|home/.test(asked || '') && /对比度|contrast/i.test(asked || ''), asked)
  const ckChip = await asChip('check', `检查：${((asked || '').match(/发现 (\d+) 个问题/) || [])[1]} 个问题`, /〔设计检查〕/)
  check('检查清单在输入框里是一个标签「检查：N 个问题」' + (chipDsh ? '' : '（旧版 DSH 插成字）'), ckChip.ok, ckChip.why)
  await page(`(() => { const el = document.querySelector('${composer}'); el.focus(); return true })()`)
  await enter()
  end = Date.now() + 20000
  while (Date.now() < end && !fixAsk) await sleep(500)
  check('发出去模型收到体检清单', fixAsk, JSON.stringify(llmLog.slice(-3)))
  if (chipDsh) {
    const bubble = await until(`(() => { const p = [...document.querySelectorAll('.ddp-pickpill[data-i="check"]')].pop(); return p && p.innerText })()`, 5000)
    check('发出去的消息里也是「检查：N 个问题」标签，不是一大段字', /^检查：\d+ 个问题$/.test(bubble || '') && !/〔设计检查〕/.test(await page('document.body.innerText')), bubble)
  }

  })
  // ④ 模型改好首屏 → 这一轮完了自动再量，按钮上的数字没了；打开面板也是干净的
  await sec('fix-verify', async () => {
  gone = await until(`!${BADGE}`, 20000)
  check('模型改完自动再量：按钮上的数字没了', gone, `还是「${await page(BADGE)}」`)
  await page(`${CHECK_BTN}.click()`)
  const clean = await until(`(() => { const p = document.querySelector('.ddp-check'); return p && !/正在检查|Checking/.test(p.innerText) && !!p.querySelector('.ok') })()`, 30000)
  check('打开面板：没问题', clean, await page(`document.querySelector('.ddp-check')?.innerText || '没有面板'`))
  await shot('4-clean')

  // 面板开着，模型又改了购物车（改坏）→ 这一轮完了面板自己刷新；购物车那屏被面板挡着就挪出来
  await say('BREAK-CART 改一下购物车')
  const cartIssues = await until(`(() => { const p = document.querySelector('.ddp-check'); return p && !/正在检查|Checking/.test(p.querySelector('.dd-sh .sub')?.textContent || '') && p.querySelectorAll('.ddp-ck').length && /购物车/.test(p.querySelector('.bd').innerText) && p.querySelectorAll('.ddp-ck').length })()`, 30000)
  check('面板开着时模型改完，面板自己重新量（购物车出了问题）', cartIssues >= 2, await page(`document.querySelector('.ddp-check')?.innerText || '没有面板'`))
  await sleep(900) // 画布挪动的动画
  const seen = await page(`(() => {
    const cell = [...document.querySelectorAll('.ddp-cell')].find((c) => /购物车/.test(c.querySelector('.ddp-lab')?.textContent || ''))
    const p = document.querySelector('.dd-sheet')
    if (!cell || !p) return 'no cell / panel'
    const a = cell.getBoundingClientRect(), b = p.getBoundingClientRect()
    // 窄栏：面板是底下的抽屉，屏要在它上面；宽：面板在右边，屏在它左边
    return (p.classList.contains('wide') ? a.right <= b.left + 2 : a.top < b.top - 40) ? 'ok' : 'cell ' + [a.left, a.right, a.top, a.bottom].map(Math.round).join(',') + ' panel ' + [b.left, b.top].map(Math.round).join(',')
  })()`)
  check('有问题的那屏不被面板挡住', seen === 'ok', seen)
  await shot('4b-cart')
  await page(closeSheet)

  // 面板关着时模型再自己量一次：这回问题在购物车
  await say('SELF-CHECK 再量一下')
  const self2 = await waitFor(() => selfChecks[1], 40000)
  check('面板关着也能自己体检：清单只列购物车', JSON.stringify(flagged(self2)) === '["cart.html"]', self2 || JSON.stringify(llmLog.slice(-3)))
  await sleep(3500) // 这一轮结束后的自动体检

  })
  // ⑤ 导出 PDF / PPT
  await sec('export', async () => {
  EXPORTS = path.join(DESIGN, 'exports')
  const exportAs = async (kind, ext) => {
    const item = await page(exportJs(kind))
    if (!check(kind === 'html' ? '分享面板有「HTML 演示」、点得了导出' : `导出面板有 ${ext.toUpperCase()} 页签、点得了导出`, item)) return null
    const end2 = Date.now() + 60000
    let f = null
    while (Date.now() < end2 && !(f = (fs.existsSync(EXPORTS) ? fs.readdirSync(EXPORTS) : []).find((x) => x.endsWith('.' + ext)))) await sleep(500)
    const toast = await until(`(() => { const t = document.querySelector('.ddp-toast'); return t && t.innerText })()`, 5000)
    check(`导出 ${ext.toUpperCase()} 存进设计目录 exports/`, f, `toast ${toast}`)
    if (toast) console.log(`  （提示：${toast.replace(/\n/g, ' ')}）`)
    return f && path.join(EXPORTS, f)
  }
  await page("window.__beforeHidden = window.fetch; window.fetch = (u, ...args) => String(u).endsWith('/api/hidden') ? Promise.reject(Error('list unavailable')) : window.__beforeHidden(u,...args)")
  try {
    await page(exportJs('pdf'))
    check('完整清单读取失败时停止导出并提供重试', await until("document.querySelector('.dd-msg.err')?.innerText.includes('重试')", 4000) && (!fs.existsSync(EXPORTS) || !fs.readdirSync(EXPORTS).some(f => f.endsWith('.pdf'))))
    await shot('batch1-list-failure', await page(pane))
  } finally { await page("window.fetch = window.__beforeHidden") }
  pdf = await exportAs('pdf', 'pdf')
  if (pdf) {
    const s = fs.readFileSync(pdf, 'latin1')
    check('PDF 三页', (s.match(/\/Type \/Page\b/g) || []).length === 3, `${(s.match(/\/Type \/Page\b/g) || []).length} 页`)
    check('PDF 里「去点单」「加入购物车」能点、跳到下一页', (s.match(/\/Subtype \/Link /g) || []).length === 2, `${(s.match(/\/Subtype \/Link /g) || []).length} 个链接`)
    check('PDF 有每屏的书签', /\/Type \/Outlines [^>]*\/Count 3/.test(s))
  }
  await sleep(500)
  const pptx = await exportAs('pptx', 'pptx')
  if (pptx) {
    const py = spawnSync('python3', ['-c', 'import sys; from pptx import Presentation; p = Presentation(sys.argv[1]); print(len(p.slides), p.slide_width, p.slide_height)', pptx], { encoding: 'utf8' })
    if (py.status === 0) {
      const [n, w, hh] = py.stdout.trim().split(/\s+/).map(Number)
      check('PPT 三张、竖版（App 画幅）', n === 3 && hh > w, py.stdout.trim())
    } else console.log(`  （没装 python-pptx，PPT 只看了文件：${(py.stderr || '').trim().split('\n').pop()}）`)
    const jumps = spawnSync('python3', ['-c', 'import sys, zipfile; z = zipfile.ZipFile(sys.argv[1]); print(" ".join(str(z.read(f"ppt/slides/slide{i}.xml").decode().count("hlinksldjump")) for i in (1, 2, 3)))', pptx], { encoding: 'utf8' })
    check('PPT 里按钮能点（放映时跳到下一张）', jumps.stdout.trim() === '1 1 0', jumps.stdout.trim() || jumps.stderr)
  }
  await sleep(500)
  // 只模拟菜单屏截图失败，另两屏仍要写成一张图，并列出缺少的文件。
  const exportFrame = "document.querySelector('.ddp-stage iframe.ddp-frame.cur[src]')"
  const captureFlag = 'e2e-fail-menu-capture'
  const fault = await chrome.cdp('Page.addScriptToEvaluateOnNewDocument', {
    runImmediately: true,
    source: `if (location.pathname.endsWith('/menu.html')) {
      const native = HTMLCanvasElement.prototype.toBlob
      HTMLCanvasElement.prototype.toBlob = function(cb,...args) {
        if (sessionStorage.getItem('${captureFlag}')) { cb(null); return }
        return native.call(this,cb,...args)
      }
    }`,
  }, sessionId)
  await inPage(exportFrame, `sessionStorage.setItem('${captureFlag}', '1')`)
  try {
    const before = new Set(fs.readdirSync(EXPORTS))
    await page(exportJs('img', '/整套展示图/'))
    const partial = await until("/缺少.*菜单/.test(document.querySelector('.dd-msg.warn')?.textContent || '') && !document.querySelector('.dd-msg.warn')?.textContent.includes('menu.html')", 30000)
    check('展示图缺一屏时保存其余两屏，结果标出缺失的菜单屏', partial && fs.readdirSync(EXPORTS).some(f => f.endsWith('.png') && !before.has(f)))
    await shot('batch1-partial-showcase', await page(pane))
  } finally {
    await inPage(exportFrame, `sessionStorage.removeItem('${captureFlag}')`)
    await chrome.cdp('Page.removeScriptToEvaluateOnNewDocument', { identifier: fault.identifier }, sessionId)
  }
  // 整套 HTML 演示（#26）：一个文件、三屏都在、没有本机地址；导出时不算设计改了
  demo = await exportAs('html', 'html')
  if (demo) {
    const s = fs.readFileSync(demo, 'utf8')
    fs.copyFileSync(demo, path.join(SHOTS, '5-demo.html')) // 跟截图一起留着：之后从 file:// 打开看真导出的样子
    check('HTML 演示：三屏都在，没有本机地址', [0, 1, 2].every((i) => s.includes(`id="ddp-s-${i}"`)) && !s.includes('id="ddp-s-3"') && !/127\.0\.0\.1|localhost|__dsh_design__/.test(s), `${s.length} 字`)
  }
  // 公网链接（#27，实验）：导出菜单进去，先说清楚是公网可见（有没有 cloudflared 给「生成链接」或「下载」）。
  // E2E_REAL_TUNNEL=1 时真开一条 Cloudflare 临时通道：链接打得开、是这套演示、关了马上失效（要联网，CI 不跑）
  const pubItem = await page(openSheet('分享', 'share', '/在线链接|Online link/'))
  check('分享面板有「在线链接」页签', pubItem)
  const pubIntro = await until(`(() => { const p = document.querySelector('.ddp-pub'); return p && /不在身边|not nearby/.test(p.innerText) && [...p.querySelectorAll('.dd-bt')].map((b) => b.textContent).join('|') })()`, 8000)
  check('公网链接面板：先说清楚公网可见，给「生成链接」或「下载 cloudflared」', /生成链接|Create link|下载|Download/.test(pubIntro || ''), pubIntro)
  await shot('5-publink')
  // 要测真通道却没有「生成链接」（本机找不到 cloudflared）：明说没测，别悄悄跳过
  if (process.env.E2E_REAL_TUNNEL === '1') check('真通道：本机找得到 cloudflared（有「生成链接」）', /生成链接|Create link/.test(pubIntro || ''), pubIntro)
  if (process.env.E2E_REAL_TUNNEL === '1' && /生成链接|Create link/.test(pubIntro || '')) {
    await page(`[...document.querySelectorAll('.ddp-pub .dd-bt')].find((b) => /生成链接|Create link/.test(b.textContent)).click()`)
    const link = await until(`(() => { const i = document.querySelector('.ddp-pub .ddp-publink'); return i && i.value })()`, 90000)
    check('真通道：连上了，给出 trycloudflare 链接和二维码', /^https:\/\/[a-z0-9-]+\.trycloudflare\.com\/[\w-]{20,}$/.test(link || '') && !!(await page(`!!document.querySelector('.ddp-pub .qr path')`)), link)
    await shot('5-publink-on')
    if (link) {
      let got = null
      for (let i = 0; i < 10 && !(got && got.status === 200); i++) { got = await fetch(link).then(async (r) => ({ status: r.status, text: await r.text() })).catch((e) => ({ status: 0, text: e.message })); if (got.status !== 200) await sleep(1500) }
      check('真通道：从公网打开是这套演示（三屏都在）', got && got.status === 200 && [0, 1, 2].every((i) => got.text.includes(`id="ddp-s-${i}"`)), got && got.status)
      const root = await fetch(link.replace(/\/[^/]+$/, '/')).then((r) => r.status).catch(() => 0)
      check('真通道：不带口令的根地址 404', root === 404, String(root))
      await page(`[...document.querySelectorAll('.ddp-pub .dd-bt')].find((b) => /停止分享|Stop sharing/.test(b.textContent)).click()`)
      await sleep(3000)
      const after = await fetch(link).then((r) => r.status).catch(() => 0)
      check('真通道：停止分享后链接马上失效', after !== 200, String(after))
    }
  }
  await page(closeSheet)
  await sleep(1500)
  const stray = await page(`(document.body.innerText.match(/(已更新|Updated) coffee-app[^\\n]*/) || [''])[0]`)
  check('导出的 PDF / PPT / HTML 不算设计改动（不报「已更新」）', !stray, stray)
  await shot('5-exported')

  })
  // ⑥ 首页再出一版 → home-b 紧挨着首页；点它的「用这版」→ 输入框里是〔选定方向〕
  await sec('variant', async () => {
  await page("document.querySelector('.ddp-lab[data-key=\"home.html\"] .dd-screen-more').click()")
  const variantButton = "[...document.querySelectorAll('.ddp-stmenu [role=menuitem]')].find(b=>b.textContent==='让模型再出两版')"
  const variantsMenu = await until("!!("+variantButton+")",3000)
  if (variantsMenu) {
    await shot('b-屏的更多', await page(pane))
    await page("("+variantButton+").click()")
  }
  check('屏的更多可为本屏准备两版草稿', variantsMenu && await until(composerText + ".includes('home-b.html')", 3000))
  await clearComposer()
  await say('MAKE-TAKE 首页再出一版')
  const order = await until(`(() => { const l = [...document.querySelectorAll('.ddp-cell .ddp-lab > span:first-of-type')].map((x) => x.textContent); return l.length >= 4 && l.join(',') })()`, 30000)
  // 标签是页面标题，标题没载出来时先显示文件名：两种都认
  check('再出的一版紧挨着原版', /(首页|home),(首页 B|home-b)(,|$)/.test(order || ''), order)
  check('几个版本并排：每屏标题旁都有「用这版」，不用先选中', /A(首页|home)(用这版|Use this take),B(首页 B|home-b)(用这版|Use this take)/.test(await page(`[...document.querySelectorAll('.ddp-cell .ddp-lab')].map((x) => { const c = x.cloneNode(true); c.querySelectorAll('.lb').forEach((e) => e.remove()); return c.textContent }).join(',')`) || ''))
  // 先点一下那一屏选中它（按钮在选中的那屏标签旁）
  // （那一屏可能在画面外，鼠标点不到，直接发 pointer 事件：按在那屏上、在窗口上松开）
  await page(`(() => {
    const s = document.querySelector('.ddp-shield[data-key="home-b.html"]')
    if (!s) return
    const r = s.getBoundingClientRect()
    const o = { bubbles: true, button: 0, clientX: r.left + 10, clientY: r.top + 10 }
    s.dispatchEvent(new PointerEvent('pointerdown', o))
    window.dispatchEvent(new PointerEvent('pointerup', o))
  })()`)
  await sleep(400)
  picked = await page(`(() => {
    const cell = [...document.querySelectorAll('.ddp-cell')].find((c) => /首页 B|home-b/.test(c.querySelector('.ddp-lab')?.textContent || ''))
    const b = cell && cell.querySelector('[title^="用这版"], [title^="Use this take"]')
    if (!b) return 'no button'
    b.click()
    return 'ok'
  })()`)
  await sleep(600)
  const pickText = await page(composerText)
  check('点「用这版」→ 输入框里是〔选定方向〕，原版挪进 drafts/', picked === 'ok' && /〔选定方向〕就用/.test(pickText) && /home\.html/.test(pickText) && /drafts\//.test(pickText), `${picked}：${pickText.slice(0, 160)}`)
  const dirChip = await asChip('layers', '选定方向', /〔选定方向〕/)
  check('选定方向在输入框里是一个标签', dirChip.ok, dirChip.why)
  await shot('6-pick')

  })
  // ⑦ 调样式：先单看菜单屏（画布可能挪过，元素在画面外点不到）
  await sec('style', async () => {
  await page(`(() => {
    const s = document.querySelector('.ddp-shield[data-key="menu.html"]')
    if (!s) return
    const r = s.getBoundingClientRect()
    const o = { bubbles: true, button: 0, clientX: r.left + 10, clientY: r.top + 10 }
    s.dispatchEvent(new PointerEvent('pointerdown', o))
    window.dispatchEvent(new PointerEvent('pointerup', o))
  })()`)
  await sleep(300)
  await page(SINGLE)
  await until(`!!document.querySelector('iframe.ddp-frame.cur[src*="menu.html"]')`, 15000)
  await sleep(1500)
  // 1.0.1：DSH 每个会话各挂一个设计台。别的会话里藏着的那个停在首页 / 设计库 / 命令面板上时，看得见的这个单键、← →、Esc 照样能用
  {
    await page(`(() => { const g = document.createElement('div'); g.className = 'ddp'; g.id = 'e2e-ghost'; g.style.display = 'none'; g.innerHTML = '<div class="ddp-home over"></div><div class="ddp-pages"><div class="ddp-page current"><div class="ddp-library-page"></div></div></div><div class="ddp-isl dd-pal"></div>'; document.body.appendChild(g); return true })()`)
    const press = (k) => page(`(() => { const s = [...document.querySelectorAll('.ddp-stage')].find((x) => x.getClientRects().length); if (!s) return false; s.focus(); s.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(k)}, bubbles: true, cancelable: true })); return true })()`)
    const curSrc = () => page(`(() => { const f = document.querySelector('iframe.ddp-frame.cur'); return f ? f.getAttribute('src') || '' : '' })()`)
    // 1.0.2：翻屏时上一屏留在底下、新的一屏好了滑进来，中间不露出空白占位（每帧看一眼）
    await page(`(() => { window.__skel = 0; const t0 = performance.now(); const tick = () => { const st = [...document.querySelectorAll('.ddp-stage')].find((x) => x.getClientRects().length); if (st && [...st.querySelectorAll('.ddp-skel:not(.gone)')].some((x) => x.getClientRects().length)) window.__skel++; if (performance.now() - t0 < 2500) requestAnimationFrame(tick) }; requestAnimationFrame(tick); return 1 })()`)
    await pauseMotion('01-单页翻屏', "const st=document.querySelector('.ddp-stage.isl');st.focus();st.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true,cancelable:true}));", ['dd-fin-r','dd-frame-out'])
    const moved = await until(`!document.querySelector('iframe.ddp-frame.cur[src*="menu.html"]')`, 6000)
    const after = await curSrc()
    await sleep(2600)
    const skel = await page('window.__skel')
    check('1.0.2：单看翻屏不先闪一下空白占位（上一屏留着，新的一屏好了再盖上）', moved && skel === 0, `skel=${skel}`)
    await sleep(800)
    await press('ArrowLeft')
    const back = await until(`!!document.querySelector('iframe.ddp-frame.cur[src*="menu.html"]')`, 6000)
    check('1.0.1：别的会话藏着的设计台停在首页 / 设计库时，这里 ← → 照样翻屏', !!moved && !!back, `moved=${moved} (${after}) back=${back}`)
    await sleep(800)
    await page("document.querySelector('.ddp-dock button.pick').click()")
    const pickOn = await until(`document.querySelector('.ddp-dock button.ddp-tool.pick')?.getAttribute('aria-pressed') === 'true'`, 4000)
    await press('v')
    const pickOff = await until(`document.querySelector('.ddp-dock button.ddp-tool.pick')?.getAttribute('aria-pressed') === 'false'`, 4000)
    check('1.0.1：同上，单键 V 从选择回到选屏', !!pickOn && !!pickOff, `on=${pickOn} off=${pickOff}`)
    await page(`document.getElementById('e2e-ghost')?.remove()`)
    await sleep(500)
  }
  await setFullPane(true)
  const reviewRoot = "document.querySelector('.ddp-stage').closest('.ddp')"
  await page(reviewRoot+".style.maxWidth='1200px'")
  await sleep(700)
  const chatClear = await page("(()=>{const r=document.querySelector('.ddp-body:not([inert]) .ddp-fit').getBoundingClientRect(),chat=document.querySelector('.ddp-floatchat').getBoundingClientRect();return chat.top-r.bottom})()")
  check('全屏单页留出悬浮输入框高度',chatClear>=1,String(chatClear))
  await reviewShot('08-全屏输入框')
  const interactBadge = await page("(()=>{const e=document.querySelector('.dd-single-interact'),s=getComputedStyle(e,'::after');return {top:parseFloat(s.top),right:parseFloat(s.right),radius:parseFloat(getComputedStyle(e).getPropertyValue('--fr'))}})()")
  check('交互徽章在手机内屏圆角安全区', interactBadge.top>=16 && interactBadge.right>=interactBadge.radius*.45, JSON.stringify(interactBadge))
  await reviewShot('05-交互徽章')
  const samePhone = async () => {
    const bounds = await page("Array.from(document.querySelectorAll('.ddp-body .ddp-fit'),e=>{const r=e.getBoundingClientRect();return [r.x,r.y,r.width,r.height]})")
    check('单页和演示中间帧的手机边界一致',bounds.length===2 && bounds[0].every((v,i)=>Math.abs(v-bounds[1][i])<1),JSON.stringify(bounds))
  }
  await pauseMotion('02-视图切换', "document.querySelector('.ddp-dock .dm').click();", ['dd-view-in','dd-fade-out'], samePhone)
  await until("!!document.querySelector('.dd-mode [data-tip*=退出]') && !document.querySelector('.dd-view-out')",2500)
  await page("document.querySelector('.dd-mini').click()")
  await sleep(600)
  check('演示时手机居中在历史面板左侧',await page("(()=>{const r=document.querySelector('.ddp-demo .ddp-fit').getBoundingClientRect(),s=document.querySelector('.ddp-stage').getBoundingClientRect(),p=document.querySelector('.dd-sheet').getBoundingClientRect();return r.right<=p.left && r.x+r.width/2<s.x+s.width/2-100})()"))
  await reviewShot('03c-演示侧栏')
  await page(closeSheet)
  await sleep(600)
  await pauseMotion('复查-03b-退演示', "document.querySelector('.dd-mode .dd-x').click();", ['dd-view-in','dd-fade-out'], async()=>{
    await samePhone()
    const bars=await page("Array.from(document.querySelectorAll('.ddp-dock'),el=>{const s=getComputedStyle(el);return [s.visibility,+s.opacity]})")
    check('退出演示中间帧至多一条底栏可见',bars.filter(([v,o])=>v==='visible' && o>.01).length<=1,JSON.stringify(bars))
  })
  await until("!document.querySelector('.dd-mode') && !document.querySelector('.dd-view-out')",3000)
  await page(reviewRoot+".style.maxWidth='390px'")
  await sleep(600)
  await pauseMotion('复查-03d-窄栏进演示', "document.querySelector('.ddp-dock .dm').click();", ['dd-view-in','dd-fade-out'], samePhone)
  await until("!document.querySelector('.dd-view-out')",2000)
  await page("document.querySelector('.dd-mode .dd-x').click()")
  await until("!document.querySelector('.dd-mode')",3000)
  await page(reviewRoot+".style.removeProperty('max-width')")
  await setFullPane(false)
  await page("document.querySelector('.ddp-dock .dm').click()")
  await until("!!document.querySelector('.dd-mode [data-tip*=退出]')",2500)
  openCanvasGuide = async () => {
    await page("document.querySelector('.dd-proj .dd-pj').click()")
    await until("!!document.querySelector('.dd-pm')",2000)
    await page("[...document.querySelectorAll('.dd-pm button')].find(b=>b.textContent.trim()==='更多').click()")
    await until("[...document.querySelectorAll('.dd-pm button')].some(b=>b.textContent==='怎么用')",2000)
    await page("[...document.querySelectorAll('.dd-pm button')].find(b=>b.textContent==='怎么用').click()")
    return until("!!document.querySelector('.dd-guide[open]')",2000)
  }
  await openCanvasGuide()
  await page("document.querySelector('.guide-grid button[aria-label^=换风格]').click()")
  check('演示里试换风格先退出演示才开面板',await until("!!document.querySelector('.dd-sheet[data-sheet=look]') && !document.querySelector('.ddp-body[data-view=demo]')",4000))
  await page("document.querySelector('.dd-sheet .dd-x').click()")
  await until("!document.querySelector('.dd-sheet')",2500)
  await until("!!document.querySelector('.ddp-body[data-view=single]:not([inert]) iframe.cur') && !document.querySelector('.dd-view-out')",5000)
  await setFullPane(true)
  for (const [width, prefix] of [[390,'03-窄栏'],[1200,'05-宽栏']]) {
    await page("document.querySelector('.ddp-stage').closest('.ddp').style.maxWidth='"+width+"px'")
    await sleep(700)
    const clearPeeks = "(()=>{const active=document.querySelector('.ddp-body:not([inert]) .ddp-single'),main=active.querySelector('.ddp-fit').getBoundingClientRect(),previews=[...active.querySelectorAll('.ddp-peek>div>.ddp-dev')];return previews.length && previews.every(p=>{const r=p.getBoundingClientRect();return r.right<=main.left+1 || r.left>=main.right-1})})()"
    if (width===1200) check('不同画幅的邻屏缩略图避开当前单页',await page(clearPeeks))
    await shot('step5-'+prefix+'-开前',await page(pane))
    await page(palTool('元素样式'))
    await until("!!document.querySelector('.dd-sheet:not([inert] *)')",3000)
    await sleep(700)
    await shot('step5-'+prefix+'-开后',await page(pane))
    if (width===1200) check('面板让位后邻屏仍在当前单页之外',await page(clearPeeks))
    check(prefix+'面板让位后设备和面板互不遮挡',await page("(()=>{const a=document.querySelector('.dd-sheet').getBoundingClientRect(),b=document.querySelector('.ddp-single .ddp-fit').getBoundingClientRect();return b.bottom<=a.top+1 || b.right<=a.left+1})()"))
    await page(closeSheet)
    await until("!document.querySelector('.dd-sheet')",3000)
  }
  await page("document.querySelector('.ddp').style.removeProperty('max-width')")
  await setFullPane(false)
  await sleep(500)
  await page(palTool('元素样式'))
  const panelTip = await until(`((x) => /尚未选中元素/.test(x) && x)(document.querySelector('.ddp-style')?.innerText || '')`, 5000)
  await sleep(800) // 抽屉升起来、画布让出位置
  const aside = await page(`(() => { const d = document.querySelector('.dd-sheet'), f = document.querySelector('iframe.ddp-frame.cur'); if (!d || !f) return 'none'; const a = d.getBoundingClientRect(), b = f.getBoundingClientRect(); return a.left >= b.right - 1 || b.bottom <= a.top + 1 })()`)
  check('调样式：面板打开，显示尚未选中元素；单页的手机让开面板（窄栏在抽屉上面，宽栏在左边）', /尚未选中元素/.test(panelTip || '') && aside === true, `${panelTip} / clear=${aside}`)
  // 预览页里的元素：从 DOM 树进 iframe 找到它，量出在整个窗口里的位置（同站的 iframe，DOM.getDocument 能穿进去）
  const styleAttr = async (key, selector) => {
    const id = await nodeIn(key, selector)
    if (!id) return null
    const { attributes } = await chrome.cdp('DOM.getAttributes', { nodeId: id }, sessionId)
    const i = attributes.indexOf('style')
    return i >= 0 ? attributes[i + 1] : ''
  }
  const slide = (label, v) => page(`(() => {
    const row = [...document.querySelectorAll('.ddp-style .dd-f')].find((x) => x.querySelector('.lbl>span')?.textContent === ${JSON.stringify(label)})
    const r = row && row.querySelector('input[type=range]')
    if (!r) return false
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(r, ${JSON.stringify(String(v))})
    r.dispatchEvent(new Event('input', { bubbles: true }))
    return true
  })()`)
  await clickIn('menu.html', 'a.go')
  // 头部给人看的是「按钮「加入购物车」」，选择器在 title 里；变量显示中文名，原名在 title 里
  who = await until(`(document.querySelector('.ddp-style .dd-sh .sub')?.title || '').split('，')[0]`, 5000)
  const bgVar = await page(`[...document.querySelectorAll('.ddp-style .dd-f')].find((x) => x.querySelector('.lbl>span')?.textContent === '背景')?.querySelector('em.v')?.title || ''`)
  check('调样式：点页面里的按钮 → 面板认出它、背景用的是设计变量 --brand', who === 'a.go' && /--brand\b/.test(bgVar), `${who} / ${bgVar}`)
  // #24 复制色值：背景用的是变量 --brand，复制出去的是它的值 #6B3E26；按钮字先变「已复制」再换回来
  const colGo = await page(`(() => {
    window.__ddpCp = null
    try { Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: (x) => { window.__ddpCp = x; return Promise.resolve() } } }) } catch { return 'no-stub' }
    const b = [...document.querySelectorAll('.ddp-style .dd-f')].find((x) => x.querySelector('.lbl>span')?.textContent === '背景')?.querySelector('.lbl .cp')
    if (!b) return 'no-button'
    b.click()
    return 'ok'
  })()`)
  const colTxt = await until(`window.__ddpCp || ''`, 3000)
  const colSaid = await until(`[...document.querySelectorAll('.ddp-style .lbl .cp')].some((x) => x.classList.contains('ok') && x.dataset.tip === '已复制')`, 3000)
  const colBack = await until(`![...document.querySelectorAll('.ddp-style .lbl .cp')].some((x) => x.classList.contains('ok'))`, 4000)
  check('调样式：背景旁点「复制」→ 复制出变量的色值 #6B3E26，按钮先说「已复制」再换回「复制」', colGo === 'ok' && colTxt === '#6B3E26' && colSaid && colBack, `${colGo} / ${colTxt} / ${colSaid} / ${colBack}`)
  await page(`delete navigator.clipboard`) // 换回真的剪贴板，后面复制图片还要用
  await page(`(() => { const h = document.querySelector('.ddp-style .dd-grp[data-g=border]>.dd-gh'); if (h?.getAttribute('aria-expanded') === 'false') h.click(); return 1 })()`)
  await until(`!!document.querySelector('.ddp-style .dd-grp[data-g=border].on')`, 2000)
  check('调样式：拖得到「圆角」滑杆', await slide('圆角', 24))
  await sleep(400)
  await page(closeSheet)
  await page(palTool('元素样式'))
  check('关样式面板再打开保留选中元素和未保存的圆角', await until("!!document.querySelector('.ddp-style footer .go:not(:disabled)')", 3000))
  live = await styleAttr('menu.html', 'a.go')
  check('调样式：拖圆角，页面上先变（还没写进文件）', /border-radius:\s*24px/.test(live || '') && !fs.readFileSync(path.join(DESIGN, 'menu.html'), 'utf8').includes('border-radius: 24px'), live)
  await page(`document.querySelector('.ddp-style footer .go').click()`)
  const savedOk = await waitFor(() => fs.readFileSync(path.join(DESIGN, 'menu.html'), 'utf8').includes('<a class="go" href="cart.html" style="border-radius: 24px">'), 8000)
  const savedMsg = await until(`/样式已保存到 menu\.html/.test(document.body.innerText)`, 5000)
  check('调样式：直接保存 → 源码里那个元素带上 style，提示写回了', savedOk && savedMsg, fs.readFileSync(path.join(DESIGN, 'menu.html'), 'utf8').slice(-260))
  await sleep(2500) // 文件变了，预览在后台换一帧
  await slide('字号', 18)
  await sleep(400)
  await page(`[...document.querySelectorAll('.ddp-style footer button')].find((x) => x.textContent === '加入对话').click()`)
  await sleep(500)
  const askTxt = await page(composerText)
  check('调样式：再拖字号「加入对话」→ 输入框里是〔调样式〕和改了什么', /〔调样式〕a\.go/.test(askTxt) && /字号 16px → 18px/.test(askTxt) && askTxt.includes(path.join(DESIGN, 'menu.html')), askTxt.slice(0, 200))
  const styChip = await asChip('style', '元素样式', /〔调样式〕/)
  check('调样式在输入框里是一个标签「元素样式」', styChip.ok, styChip.why)
  await shot('7-style')
  await page(palTool('元素样式'))
  await sleep(600)
  after = await styleAttr('menu.html', 'a.go')
  check('调样式：退出 → 没写回的字号撤掉，写回的圆角还在', after !== null && /border-radius:\s*24px/.test(after) && !/font-size/.test(after) && !(await page(`!!document.querySelector('.ddp-style')`)), after)

  })
  // ⑦a 改字（1.0）：点开一段字 → 页面里字的上方有「标题和字号」小标签、灵动条上方换成「↵ 保存 · Esc 取消」；
  await sec('text-edit', async () => {
  // 回车写回文件，改字开着时不弹「已改好」，胶囊里多「这次改了 1 处 · 撤销」；点撤销 → 文件换回原样
  const menuFile = () => fs.readFileSync(path.join(DESIGN, 'menu.html'), 'utf8')
  const menu0 = menuFile()
  await page(palTool('文字'))
  await until(`!!document.querySelector('.ddp-stage>.dd-pres>.dd-edbar')`, 4000)
  await clickIn('menu.html', 'h1')
  const edOn = await until(`((b) => b && b.classList.contains('on') && b.innerText)(document.querySelector('.ddp-stage>.dd-pres>.dd-edbar'))`, 4000)
  // 小标签在页面里关着的 shadow root 里：用 DOM 树（pierce 能穿进去）找 class="tag"、style 里 display: flex 的那个
  const edTag = await (async () => {
    const { root } = await chrome.cdp('DOM.getDocument', { depth: -1, pierce: true }, sessionId)
    let hit = ''
    const txt = (n) => (n.nodeType === 3 ? n.nodeValue : (n.children || []).map(txt).join(''))
    const walk = (n, inShadow) => {
      if (hit || !n) return
      const a = n.attributes || []
      const at = (k) => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : '' }
      if (inShadow && at('class') === 'tag' && /display:\s*flex/.test(at('style'))) { hit = txt(n).trim(); return }
      for (const c of n.children || []) walk(c, inShadow)
      for (const r of n.shadowRoots || []) walk(r, true)
      if (n.contentDocument) walk(n.contentDocument, false)
    }
    walk(root, false)
    return hit
  })()
  check('改字：点开标题 → 灵动条上方是「↵ 保存 · Esc 取消」，页面里有「标题和字号」小标签', /保存/.test(edOn || '') && /取消/.test(edOn || '') && /^标题 \d+px$/.test(edTag || ''), `${edOn} / ${edTag}`)
  await chrome.cdp('Input.insertText',{text:'草稿输入'},sessionId)
  const textMod = process.platform==='darwin' ? 4 : 2
  for (const type of ['keyDown','keyUp']) await chrome.cdp('Input.dispatchKeyEvent',{type,key:'z',code:'KeyZ',windowsVirtualKeyCode:90,modifiers:textMod,...(type==='keyDown'?{commands:['Undo']}:{})},sessionId)
  const editorFrame = "document.querySelector('.ddp-single iframe.cur')"
  check('U1 正在编辑文字时保留原生撤销',menuFile()===menu0 && await inPage(editorFrame,"document.querySelector('[data-dsh-edit]')?.innerText==='菜单'"))
  await inPage(editorFrame,"getSelection().selectAllChildren(document.querySelector('[data-dsh-edit]'))")
  await chrome.cdp('Input.insertText', { text: '饮品单' }, sessionId)
  await sleep(200)
  for (const type of ['keyDown', 'keyUp']) await chrome.cdp('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, ...(type === 'keyDown' ? { text: '\r' } : {}) }, sessionId)
  const edSaved = await waitFor(() => menuFile().includes('<h1>饮品单</h1>'), 8000)
  const edBar = await until(`((b) => b && !b.classList.contains('on') && b.querySelector('.n') && b.querySelector('.dd-bt') ? b.innerText : '')(document.querySelector('.ddp-stage>.dd-pres>.dd-edbar'))`, 5000)
  const edToast = await page(`/已改好/.test(document.body.innerText)`)
  check('改字：回车写回文件；改字开着不弹「已改好」，胶囊里是「这次改了 1 处 · 撤销」', edSaved && /这次改了 1 处/.test(edBar || '') && /撤销/.test(edBar || '') && !edToast, `${edSaved} / ${edBar} / toast=${edToast}`)
  await historyKey(false)
  const savedUndo = await waitFor(() => menuFile() === menu0,2500)
  check('U1 改字回车保存后原地撤销',savedUndo && await page("document.activeElement.matches('.ddp-stage,.ddp-canvas')"))
  if (savedUndo) {
    await until("!![...document.querySelectorAll('.dd-edbar button:enabled')].find(b=>b.textContent.includes('重做'))",3000)
    await historyKey(true)
    await waitFor(() => menuFile().includes('<h1>饮品单</h1>'),3000)
    await until("!![...document.querySelectorAll('.dd-edbar button:enabled')].find(b=>b.textContent.includes('撤销') && b.title.includes('饮品单'))",3000)
  }
  const textUndo = "[...document.querySelectorAll('.ddp-stage>.dd-pres:not(.out)>.dd-edbar button:enabled')].find(b=>b.textContent.includes('撤销'))"
  await clickElement(textUndo)
  const edUndone = await waitFor(() => menuFile() === menu0, 8000)
  check('U1 点文字条撤销后焦点回到画布',edUndone && await page("document.activeElement.matches('.ddp-stage,.ddp-canvas')"))
  const edGone = await until(`!document.querySelector('.ddp-stage>.dd-pres>.dd-edbar .n')`, 4000)
  check('改字：点「撤销」→ 文件换回原样，「这次改了几处」跟着没了', edUndone && edGone, menuFile().slice(-200))
  await page(palTool('文字'))
  await page(palTool('文字'))
  const redo = "[...document.querySelectorAll('.dd-edbar button')].find(b => b.textContent.includes('重做'))"
  check('R5 文字条显示短动作，悬停显示标题和元素角色',await until("("+redo+")?.textContent==='重做改字' && ("+redo+").title.includes('饮品单') && !/a\\.go/.test([...document.querySelectorAll('.dd-edbar button')].map(b=>b.textContent+b.title).join())",2000))
  await shot('review-redo-text',await page(pane))
  const barRoot = "document.querySelector('.dd-edbar').closest('.ddp')", barWidth = await page(barRoot+".style.maxWidth")
  try {
    for (const width of [400,560]) {
      await page(barRoot+".style.maxWidth='"+width+"px'")
      await sleep(220)
      check('R5 '+width+'px 文字条的按钮均在侧栏内',await page("(()=>{const bar=document.querySelector('.dd-pres:not(.out)>.dd-edbar'),r=bar.closest('.ddp').getBoundingClientRect();return [...bar.querySelectorAll('button')].every(b=>{const box=b.getBoundingClientRect();return box.width>0 && box.left>=r.left && box.right<=r.right && (!b.querySelector('span') || getComputedStyle(b.querySelector('span')).textOverflow==='ellipsis')})})()"))
      if(width===400) await shot('review-R5-400',await page(pane))
    }
  } finally { await page(barRoot+".style.maxWidth="+JSON.stringify(barWidth)) }
  await page(`(${redo})?.click()`)
  check('切换文字工具再回来，重做还原刚才保存的文字', await waitFor(() => menuFile().includes('<h1>饮品单</h1>'), 4000))
  await page("document.querySelector('.dd-edbar button')?.click()")
  await waitFor(() => menuFile() === menu0, 4000)
  await sleep(1800)
  await clickIn('menu.html', 'h1')
  await chrome.cdp('Input.insertText', { text: '待保留的标题' }, sessionId)
  await sleep(200)
  const menuPath = path.join(DESIGN, 'menu.html')
  try {
    fs.writeFileSync(menuPath, menu0 + '\n<!-- changed outside the editor -->')
    const draft = await until("document.querySelector('.ddp-stage>.dd-pres>.ddp-hint')?.textContent.includes('待保留的标题')", 12000)
    check('输入中源文件刷新，保留草稿且不覆盖外部修改', draft && menuFile().includes('changed outside') && !menuFile().includes('待保留的标题'))
    await shot('batch1-text-draft', await page(pane))
    await page("[...document.querySelectorAll('.ddp-stage>.dd-pres>.ddp-hint button')].find(b => b.textContent.includes('放弃草稿'))?.click()")
  } finally { fs.writeFileSync(menuPath, menu0) }
  await sleep(2000) // 文件变了，预览在后台换一帧
  await page(palTool('文字'))
  await until(`!document.querySelector('.ddp-stage>.dd-pres>.dd-edbar')`, 4000)

  })
  // ⑦b 点选元素 → 输入框：DSH 0.2.1 起是一个短标签（悬停看详情，发出去是整段），更早的版本插成一段字
  await sec('pick', async () => {
  await page(`document.querySelector('.ddp-dock button.pick').click()`)
  await sleep(300)
  const requestsBeforePick = llmLog.length
  await clickIn('menu.html', 'a.go')
  await until("!!document.querySelector('.dd-selbar')",3000)
  check('选择：点中元素旁边浮出操作条，链接没有跳转，也没找模型', await page("document.querySelector('.ddp-stage').dataset.mode==='element-edit' && !!document.querySelector('iframe.cur[src*=\"menu.html\"]')") && requestsBeforePick===llmLog.length)
  const pickBar = await page("(()=>{const b=document.querySelector('.dd-selbar');return {labels:[...b.querySelectorAll('.sb>span')].map(x=>x.textContent).join('|'),fee:b.querySelector('.fee')?.textContent||'',off:[...b.querySelectorAll('.sb')].filter(x=>x.disabled).length,over:Math.max(...[...b.querySelectorAll('.sb')].map(x=>x.scrollWidth-x.clientWidth))}})()")
  check('操作条：改字、样式标「0 扣费」，问 AI 在最右，三个都能点，字没被挤出按钮', pickBar.labels === '改字|样式|问 AI' && pickBar.fee === '0 扣费' && pickBar.off === 0 && pickBar.over <= 1, JSON.stringify(pickBar))
  await shot('7b-selbar')
  await page("document.querySelector('.dd-selbar .sb.ai').click()")
  await sleep(800)
  check('问 AI：放进对话后操作条收起', await page("!document.querySelector('.dd-selbar')"))
  const pq = await page(`(() => { const c = [...document.querySelectorAll('[data-composer-chip="dsh-design-studio"]')]; const last = c[c.length - 1]; const r = last && last.getBoundingClientRect(); return { n: c.length, h: r ? Math.round(r.height) : 0, x: r ? r.x + r.width / 2 : 0, y: r ? r.y + r.height / 2 : 0, text: last ? (last.querySelector('[aria-hidden]') ? last.innerText.replace(last.querySelector('[aria-hidden]').textContent, '') : last.innerText).trim() : '', mark: last && last.querySelector('[aria-hidden]') ? getComputedStyle(last.querySelector('[aria-hidden]')).fontSize : '', quotes: document.querySelectorAll('[data-composer-quote]').length, all: ${composerText}, vis: ${composerVisible} } })()`)
  check('点选元素 → 输入框里' + (chipDsh ? '是一个短标签「1 个元素」' : '是〔选中元素〕a.go（旧版 DSH 插成字）'),
    chipDsh ? pq.n === 1 && pq.text === '1 个元素' && pq.mark !== '' && pq.mark === '0px' && pq.h > 0 && pq.h < 32 && pq.quotes === 0 && /〔选中元素〕a\.go/.test(pq.all) && !/〔选中元素〕/.test(pq.vis) : pq.n === 0 && /〔选中元素〕a\.go/.test(pq.all) && /HTML：/.test(pq.all), JSON.stringify({ ...pq, all: pq.all.slice(-200), dshVersion }))
  if (chipDsh) {
    await chrome.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pq.x, y: pq.y }, sessionId)
    const card = await until(`(() => { const c = document.querySelector('.ddp-pickcard'); return c && c.style.display !== 'none' && c.innerText })()`, 3000)
    const cardBg = await page(`getComputedStyle(document.querySelector('.ddp-pickcard')).backgroundColor`)
    check('点选标签：悬停出详情卡（元素、位置、文件，有底色）', !!card && /a\.go/.test(card) && /menu\.html/.test(card) && !/rgba\(0, 0, 0, 0\)|transparent/.test(cardBg), card + ' ' + cardBg)
    await sleep(300) // 卡片淡入完再截图
    await shot('7b-pick-chip')
    await chrome.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 5 }, sessionId)
    await sleep(200)
    const gone = await page(`(() => { const c = document.querySelector('.ddp-pickcard'); return !c || c.style.display === 'none' })()`)
    check('点选标签：鼠标移开详情卡收起', gone)
    // 点完直接打字：字要接在标签后面（光标别跑到输入框最前面）
    await chrome.cdp('Input.insertText', { text: '改成红色' }, sessionId)
    await sleep(300)
    const typed = await page(composerVisible)
    check('点选标签：接着打的字在标签后面', typed.indexOf('1 个元素') >= 0 && typed.indexOf('改成红色') > typed.indexOf('1 个元素'), JSON.stringify({ chip: typed.indexOf('1 个元素'), typed: typed.indexOf('改成红色'), len: typed.length, head: typed.slice(0, 30), active: await page(`(() => { const a = document.activeElement; return a ? a.tagName + (a.getAttribute('data-lexical-editor') ? '[lexical]' : '') + (a.tagName === 'IFRAME' ? a.src : '') : null })()`) }))
  }

  // 在某个 iframe 里算（frameExpr 是在 DSH 页面里找到那个 iframe 的表达式）
  })
  // ⑦c 业务标注：开关关着没有按钮；开着：按钮带条数、面板和编号、卡片和编号互相定位、点选时编号收起
  await sec('annotate', async () => {
  // 1.0：业务标注并进「体检」面板的第二个页签；命令面板里有「业务标注」这条
  const anToggle = palJs('需求说明')
  if (!ANNOT) check('业务标注：开关关着时没有入口（命令面板里也没有）', !((await page(palRows('需求说明'))) || ['?']).some((x) => /需求说明/.test(x)))
  else {
    await page(CANVAS)
    await sleep(600)
    const anCmd = await until(`(${palRows('需求说明')}).then((r) => (r || []).includes('需求说明'))`, 15000)
    check('业务标注：命令面板里有「业务标注」', anCmd)
    await page(anToggle)
    check('业务标注：开在「体检」面板的「业务标注」页签', await until(`((tb) => !!tb && tb.getAttribute('aria-selected') === 'true')([...document.querySelectorAll('.dd-sheet[data-sheet="check"] [role=tab]')].find((x) => /需求说明/.test(x.textContent)))`, 5000))
    const cards = await until(`document.querySelectorAll('.ddp-anp .ddp-ancard').length`, 5000)
    check('业务标注：点开出卡片', cards === ANNOTS.annotations.length, String(cards))
    const lost = await until(`[...document.querySelectorAll('.ddp-anp .ddp-ancard.lost')].map((x) => x.getAttribute('data-an')).join()`, 15000)
    check('业务标注：定位不到的标出来（编号真画到页面里了）', lost === 'menu-03', lost)
    check('业务标注：定位不到的排在这一屏最后', await page(`[...document.querySelectorAll('.ddp-anp .ddp-ancard')].map((x) => x.getAttribute('data-an')).join()`) === 'menu-01,menu-02,menu-03,cart-01,cart-02', await page(`[...document.querySelectorAll('.ddp-anp .ddp-ancard')].map((x) => x.getAttribute('data-an')).join()`))
    check('业务标注：正文的加粗和列表', await page(`(() => { const c = document.querySelector('[data-an="menu-01"]'); return !!c.querySelector('.md b') && !!c.querySelector('.md li') && !!c.querySelector('.tag') })()`))
    check('业务标注：有定位不到的就有「加入对话」', await page(`[...document.querySelectorAll('.ddp-anp .dd-sf button')].some((b) => b.textContent.includes('加入对话'))`))
    await shot('6b-annot-canvas')
    // 页面里的元素 → 外层坐标（画布缩放过）：编号在元素左上角
    const dotAt = async (key, sel) => {
      const frame = `(() => { const s = document.querySelector('.ddp-shield[data-key="${key}"]'); return s ? s.parentElement.querySelector('iframe:not([style*="hidden"])') || s.parentElement.querySelector('iframe') : document.querySelector('.ddp-body iframe') })()`
      const { result } = await chrome.cdp('Runtime.evaluate', { expression: frame }, sessionId)
      const { node } = await chrome.cdp('DOM.describeNode', { objectId: result.objectId }, sessionId)
      const { executionContextId } = await chrome.cdp('Page.createIsolatedWorld', { frameId: node.frameId, worldName: 'e2e-an' }, sessionId)
      const r = await chrome.cdp('Runtime.evaluate', { expression: `(() => { const b = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return [b.left, b.top] })()`, contextId: executionContextId, returnByValue: true }, sessionId)
      const fr = await page(`(() => { const f = ${frame}; const b = f.getBoundingClientRect(); return [b.left, b.top, b.width / f.offsetWidth] })()`)
      return { x: fr[0] + r.result.value[0] * fr[2] + 2, y: fr[1] + r.result.value[1] * fr[2] + 2 }
    }
    const realClick = async ({ x, y }) => {
      await chrome.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }, sessionId)
      for (const type of ['mousePressed', 'mouseReleased']) await chrome.cdp('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 }, sessionId)
    }
    const selCard = `(document.querySelector('.ddp-anp .ddp-ancard.sel') || { getAttribute() { return '' } }).getAttribute('data-an')`
    await page(`document.querySelector('[data-an="cart-01"]').click(), 1`)
    check('业务标注：点卡片选中它', await until(`${selCard} === 'cart-01'`, 3000))
    await sleep(700)
    await realClick(await dotAt('menu.html', '.go'))
    check('业务标注：画布上点编号，右边对应的卡片选中', await until(`${selCard} === 'menu-02'`, 3000), await page(selCard))
    // 页面里现在画着哪几条（编号在 closed shadow 里，问页面自己；点选模式没有挡板，按屏名找 iframe）
    const cellFrame = (key) => `document.querySelector('.ddp-lab[data-key="${key}"]').closest('.ddp-cell').querySelector('iframe')`
    const marksIn = async (key) => (await inPage(cellFrame(key), 'window.__dshDesign.annotMarks()')) || []
    check('业务标注：页面上画着编号（定位不到的不画）', (await marksIn('menu.html')).join() === 'menu-01,menu-02', JSON.stringify(await marksIn('menu.html')))
    check('业务标注：整屏的说明也有编号', (await marksIn('cart.html')).includes('cart-02'), JSON.stringify(await marksIn('cart.html')))
    await inPage(cellFrame('cart.html'), `(() => { const m = document.createElement('main'); m.id = 'e2e-main'; m.style.cssText = 'height:80px;overflow:auto'; m.innerHTML = '<div style="height:600px"></div>'; document.body.append(m); m.scrollTop = 300; return m.scrollTop })()`)
    await page(`document.querySelector('[data-an="cart-02"]').click(), 1`)
    await sleep(500)
    check('业务标注：点整屏的说明，里面的滚动区也回顶', (await inPage(cellFrame('cart.html'), `document.getElementById('e2e-main').scrollTop`)) === 0)
    await inPage(cellFrame('cart.html'), `(document.getElementById('e2e-main').remove(), 1)`)
    const pickBtn = `[...document.querySelectorAll('.ddp-tool')].find((b) => /^(选择|选择中)/.test(b.textContent.trim()))`
    await page(`${pickBtn}.click(), 1`)
    await sleep(600)
    check('业务标注：点选时编号收起', (await marksIn('menu.html')).length === 0, JSON.stringify(await marksIn('menu.html')))
    await page(`${pickBtn}.click(), 1`)
    await sleep(800)
    check('业务标注：退出点选后编号回来', (await marksIn('menu.html')).length === 2, JSON.stringify(await marksIn('menu.html')))
    await realClick(await dotAt('menu.html', 'h1'))
    check('业务标注：回来后的编号点得到', await until(`${selCard} === 'menu-01'`, 3000), await page(selCard))
    // 页面后来才长出那个元素：补上编号，状态跟着变；藏在里面滚动区的，点卡片滚出来
    await inPage(cellFrame('menu.html'), `(() => { const d = document.createElement('div'); d.id = 'e2e-sc'; d.style.cssText = 'height:40px;overflow:auto'; d.innerHTML = '<div style="height:400px"></div><p class="gone">后来才有</p>'; document.body.append(d); return 1 })()`)
    check('业务标注：页面后来长出元素 → 卡片不再标定位不到', await until(`!document.querySelector('[data-an="menu-03"].lost')`, 5000))
    check('业务标注：藏在里面滚动区没滚到的，编号先不飘出来', !(await marksIn('menu.html')).includes('menu-03'), JSON.stringify(await marksIn('menu.html')))
    await page(`document.querySelector('[data-an="menu-03"]').click(), 1`)
    await sleep(900)
    check('业务标注：点卡片把里面滚动区滚到它，编号出来', (await inPage(cellFrame('menu.html'), `document.getElementById('e2e-sc').scrollTop`)) > 0 && (await marksIn('menu.html')).includes('menu-03'), JSON.stringify(await marksIn('menu.html')))
    const partAt = await inPage(cellFrame('menu.html'), `(() => { const d = document.getElementById('e2e-sc'); const p = d.querySelector('.gone'); d.scrollTop = p.offsetTop - d.offsetTop - d.clientHeight + 8; return d.scrollTop })()`)
    await sleep(300)
    await page(`document.querySelector('[data-an="menu-03"]').click(), 1`)
    await sleep(900)
    const pageY = await inPage(cellFrame('menu.html'), `(() => { const h = document.getElementById('e2e-sc'); h.style.height = '40px'; const sp = document.createElement('div'); sp.id = 'e2e-sp'; sp.style.height = '1600px'; document.body.append(sp); const b = document.querySelector('h1').getBoundingClientRect(); scrollTo(0, scrollY + b.top + b.height / 2); return scrollY })()`)
    await sleep(300)
    await page(`document.querySelector('[data-an="menu-01"]').click(), 1`)
    await sleep(900)
    const pageYAfter = await inPage(cellFrame('menu.html'), `(() => { const y = scrollY; document.getElementById('e2e-sp').remove(); scrollTo(0, 0); return y })()`)
    check('业务标注：被视口边切掉一截的也滚过去', pageYAfter < pageY, JSON.stringify([pageY, pageYAfter]))
    check('业务标注：只露出一点点的也滚过去', (await inPage(cellFrame('menu.html'), `document.getElementById('e2e-sc').scrollTop`)) > partAt)
    await inPage(cellFrame('menu.html'), `(document.getElementById('e2e-sc').remove(), 1)`)
    check('业务标注：元素又没了 → 标回定位不到', await until(`!!document.querySelector('[data-an="menu-03"].lost')`, 5000))
    // 和交付面板互斥（先开「转成代码」再开标注，只留一个）
    await page(openSheet('转成代码', 'code'))
    const hoUp = await until(`!!document.querySelector('.ddp-ho') && !document.querySelector('.ddp-anp')`, 5000)
    await page(anToggle)
    check('业务标注：和「转成代码」面板互斥', hoUp && await until(`!!document.querySelector('.ddp-anp') && !document.querySelector('.ddp-ho')`, 3000), await page(`document.querySelectorAll('.ddp-ho').length + '/' + document.querySelectorAll('.ddp-anp').length`))
    // 改文件：卡片跟着变，页面不重载
    const probe = await (async () => {
      const { result } = await chrome.cdp('Runtime.evaluate', { expression: `document.querySelector('.ddp-shield[data-key="menu.html"]').parentElement.querySelector('iframe')` }, sessionId)
      const { node } = await chrome.cdp('DOM.describeNode', { objectId: result.objectId }, sessionId)
      return node.frameId
    })()
    const world = async () => (await chrome.cdp('Page.createIsolatedWorld', { frameId: probe, worldName: 'e2e-an2' }, sessionId)).executionContextId
    await chrome.cdp('Runtime.evaluate', { expression: `document.documentElement.setAttribute('data-e2e-mark', '1')`, contextId: await world() }, sessionId)
    const more = { annotations: [...ANNOTS.annotations.slice(0, 2), ANNOTS.annotations[3], { id: 'menu-09', page: 'menu.html', title: '新加的一条', selector: 'h1' }] }
    fs.writeFileSync(path.join(DESIGN, 'annotations.json'), JSON.stringify(more))
    check('业务标注：改文件后卡片跟着变', await until(`!!document.querySelector('[data-an="menu-09"]') && !document.querySelector('[data-an="menu-03"]')`, 8000))
    await sleep(1200)
    const still = await chrome.cdp('Runtime.evaluate', { expression: `document.documentElement.getAttribute('data-e2e-mark')`, contextId: await world(), returnByValue: true }, sessionId)
    check('业务标注：改文件页面不重载', still.result.value === '1', JSON.stringify(still.result))
    // 转到单页：编号跟过去；点卡片换屏
    await page(`document.querySelector('[data-an="cart-01"]').click(), 1`)
    await sleep(400)
    await page(SINGLE)
    await until(`!!document.querySelector('.ddp-anp')`, 3000)
    await sleep(1200)
    await shot('6b-annot-single')
    await page(`window.__anGone = 0; window.__anT = setInterval(() => { if (![...document.querySelectorAll('.dd-sheet [role=tab]')].some((x) => /需求说明/.test(x.textContent))) window.__anGone++ }, 30), 1`)
    await page(`document.querySelector('[data-an="menu-02"]').click(), 1`)
    check('业务标注：单页时点别的屏的卡片，换到那一屏', await until(`/菜单|menu/i.test((document.querySelector('.dd-cvbar .ddp-addr') || {}).textContent || '') || !!document.querySelector('iframe[src*="menu.html"]')`, 6000))
    await sleep(1500)
    const singleFrame = `[...document.querySelectorAll('.ddp-body iframe')].filter((f) => f.getClientRects().length && getComputedStyle(f).visibility !== 'hidden').pop()`
    let focused = ''
    for (let i = 0; i < 25 && focused !== 'menu-02'; i++) { focused = await inPage(singleFrame, 'window.__dshDesign.annotLast()').catch(() => ''); if (focused !== 'menu-02') await sleep(200) }
    check('业务标注：换过去以后定位到那一条', focused === 'menu-02', String(focused))
    // 页面里的链接把这一帧带到别的屏：标注跟着实际那屏走，不把菜单的规则标到购物车上
    await inPage(singleFrame, `(document.querySelector('a.go').click(), 1)`)
    let after = []
    for (let i = 0; i < 30 && !after.includes('cart-01'); i++) { await sleep(200); after = (await inPage(singleFrame, 'window.__dshDesign && window.__dshDesign.annotMarks()').catch(() => [])) || [] }
    check('业务标注：点页面里的链接到购物车，编号换成购物车的', after.includes('cart-01') && !after.includes('menu-01'), JSON.stringify(after))
    await page(`document.querySelector('[data-an="menu-01"]').click(), 1`)
    let back = []
    for (let i = 0; i < 40 && !back.includes('menu-01'); i++) { await sleep(200); back = (await inPage(singleFrame, 'window.__dshDesign && window.__dshDesign.annotMarks()').catch(() => [])) || [] }
    await sleep(300)
    const backFocus = await inPage(singleFrame, 'window.__dshDesign.annotLast()')
    check('业务标注：走到别的屏后点这屏的卡片，回到这屏并定位', back.includes('menu-01') && !back.includes('cart-01') && backFocus === 'menu-01', JSON.stringify({ back, backFocus }))
    check('业务标注：换屏过程中按钮一直在（换屏的回包也带标注）', await page(`(clearInterval(window.__anT), window.__anGone)`) === 0, String(await page('window.__anGone')))
    await page(anToggle)
    check('业务标注：再点一下面板收起', await until(`!document.querySelector('.ddp-anp')`, 3000))
    fs.writeFileSync(path.join(DESIGN, 'annotations.json'), JSON.stringify(ANNOTS))
    await sleep(800)
  }

  })
  // ⑧ 换风格：外观面板 →「换风格」→ 点一张卡
  await sec('look-switch', async () => {
  await page(`document.querySelector('.ddp-dock button[data-tip="整套主题"]').click()`)
  await sleep(300)
  await page(`[...document.querySelectorAll('.dd-sheet[data-sheet="look"] .dd-tabs [role=tab]')].find((x) => /^风格/.test(x.textContent.trim())).click()`)
  const recN = await until(`document.querySelectorAll('.ddp-styles .ddp-sc').length`, 5000)
  await page(`[...document.querySelectorAll('.dd-lkbar .dd-seg button')].find((x) => /^全部/.test(x.textContent)).click()`)
  const cards = await until(`document.querySelectorAll('.ddp-styles .ddp-sc').length > 5 && document.querySelectorAll('.ddp-styles .ddp-sc').length`, 5000)
  await sleep(400) // 面板淡入完再截图
  await shot('8-styles')
  const warmCard = `[...document.querySelectorAll('.ddp-sc')].find((x) => x.querySelector('.nm')?.textContent === '温暖手作')`
  // 预览页面在 iframe 里（本机另一个端口，同一个进程）：开个隔离环境读它的 DOM 和样式
  let frameErr = ''
  const frameEval = async (urlPart, expression) => {
    try {
      // urlPart 为空：画面上正在看的那屏（这时停在单看「菜单」，别的屏没挂）
      const { result } = await chrome.cdp('Runtime.evaluate', { expression: `((l) => l.find((f) => f.classList.contains('cur')) || l.pop())([...document.querySelectorAll('.ddp iframe.ddp-frame')].filter((f) => f.src.includes(${JSON.stringify(urlPart)}) && !/__ddp_comp=|__dsh_design__/.test(f.src) && f.getBoundingClientRect().width > 0))` }, sessionId)
      if (!result || !result.objectId) { frameErr = 'no iframe: ' + await page(`[...document.querySelectorAll('iframe')].map((f) => f.className + ' ' + f.getAttribute('src') + ' ' + Math.round(f.getBoundingClientRect().width)).join(' | ')`); return null }
      const { node } = await chrome.cdp('DOM.describeNode', { objectId: result.objectId }, sessionId)
      const w = await chrome.cdp('Page.createIsolatedWorld', { frameId: node.frameId, worldName: 'e2e' }, sessionId)
      const r = await chrome.cdp('Runtime.evaluate', { expression, contextId: w.executionContextId, returnByValue: true }, sessionId)
      if (r.exceptionDetails) frameErr = 'eval: ' + JSON.stringify(r.exceptionDetails).slice(0, 200)
      return r.exceptionDetails ? null : r.result.value
    } catch (e) { frameErr = 'cdp: ' + (e && e.message); return null }
  }
  const frameBg = () => frameEval('', `getComputedStyle(document.documentElement).getPropertyValue('--bg').trim().toLowerCase()`)
  const bg0 = await frameBg()
  await page(`${warmCard}.click()`)
  const stPicked = await until(`document.querySelector('.ddp-sc.on .nm')?.textContent === '温暖手作' && document.querySelector('.dd-sheet .dd-sf .note b')?.textContent`, 3000)
  // 2.0 试穿：点一张卡，页面当场换上它的底色（tokens.css 没动），底栏写着「试穿「温暖手作」」
  let bgTry = null
  for (let i = 0; i < 20 && bgTry !== '#f6efe6'; i++) { bgTry = await frameBg(); if (bgTry !== '#f6efe6') await sleep(250) }
  check('试穿风格：点「温暖手作」→ 页面当场换上它的底色，文件没动，底栏写着试穿', bg0 === '#fffaf3' && bgTry === '#f6efe6' && /温暖手作/.test(stPicked || '') && /试穿/.test(stPicked || '') && fs.readFileSync(path.join(DESIGN, 'tokens.css'), 'utf8').includes('#fffaf3'), `${bg0} → ${bgTry} · ${stPicked} · ${frameErr}`)
  await page(`${warmCard}.click()`)
  const sam = await until(`document.querySelector('.ddp-samview .meta b')?.textContent`, 3000)
  await sleep(300)
  await shot('8b-sample')
  check('换风格：推荐 5 张；点卡片先选中（底栏写着它），再点看原大样板，输入框还没动', recN === 5 && /温暖手作/.test(stPicked || '') && sam === '温暖手作' && !/〔风格〕/.test(await page(composerText)), `${recN} / ${stPicked} / ${sam}`)
  // 「让 AI 整体换」：照旧把〔风格〕整段放进输入框、面板收起；试穿跟着脱下
  await page(`[...document.querySelectorAll('.dd-sheet[data-sheet="look"] .dd-sf .dd-bt')].find((b) => /加入对话/.test(b.textContent)).click()`)
  await sleep(500)
  const styTxt = await page(composerText)
  check('换风格：全部二十张风格卡，底栏点「加入对话」→ 输入框里是〔风格〕、整套配色和换风格的要求', cards === 20 && /〔风格〕温暖手作/.test(styTxt) && styTxt.includes('#F6EFE6') && /把现在的设计换成这个风格/.test(styTxt) && !(await page(`!!document.querySelector('.ddp-styles')`)),
    `${cards} 张；${styTxt.slice(-300)}`)
  const lookChip = await asChip('look', '风格：温暖手作', /〔风格〕/)
  check('风格在输入框里是一个标签「风格：温暖手作」', lookChip.ok, lookChip.why)
  let bgOff = null
  for (let i = 0; i < 20 && bgOff !== '#fffaf3'; i++) { bgOff = await frameBg(); if (bgOff !== '#fffaf3') await sleep(250) }
  check('试穿风格：面板一收起，试穿就脱下（页面回到文件里的底色）', bgOff === '#fffaf3', String(bgOff) + ' ' + frameErr)
  // 「保存这个风格」：顶上的「风格」按钮打开风格页 → 点卡 → 写进 tokens.css；提示换好了、还有几处写死的颜色，能一键交给 AI
  const tokens0 = fs.readFileSync(path.join(DESIGN, 'tokens.css'), 'utf8')
  await page(`document.querySelector('.ddp-dock [data-tip="整套主题"]').click()`)
  await until("[...document.querySelectorAll('.dd-sheet[data-sheet=look] [role=tab]')].find(b => b.textContent === '风格')?.click() || document.querySelector('.ddp-styles')", 4000)
  await until(`document.querySelectorAll('.ddp-styles .ddp-sc').length > 0`, 5000)
  await page(`[...document.querySelectorAll('.dd-lkbar .dd-seg button')].find((x) => /^全部/.test(x.textContent)).click()`)
  await until(`!!(${warmCard})`, 3000)
  await page(`${warmCard}.click()`)
  await until(`[...document.querySelectorAll('.dd-sheet[data-sheet="look"] .dd-sf .dd-bt.pri')].some((b) => /保存这个风格/.test(b.textContent) && !b.disabled)`, 3000)
  await sleep(700) // 面板刚升上来、风格卡还在依次淡入：等放完再截
  await shot('8a-try-on')
  await page(`[...document.querySelectorAll('.dd-sheet[data-sheet="look"] .dd-sf .dd-bt.pri')].find((b) => /保存这个风格/.test(b.textContent)).click()`)
  left = await until(`document.querySelector('.dd-tryleft')?.innerText`, 8000)
  const tokens1 = fs.readFileSync(path.join(DESIGN, 'tokens.css'), 'utf8')
  check('试穿风格：「保存这个风格」→ tokens.css 换成温暖手作的底色、文字、主色，提示「已换成「温暖手作」」', /--bg:\s*#F6EFE6/i.test(tokens1) && /--fg:\s*#2B1D14/i.test(tokens1) && /--brand:\s*#A9542A/i.test(tokens1) && /已换成「温暖手作」/.test(left || ''), `${tokens1.trim()} · ${left}`)
  await shot('8a-try-applied')
  let bgSaved = null
  for (let i = 0; i < 20 && bgSaved !== '#f6efe6'; i++) { await sleep(250); bgSaved = await frameBg() }
  check('试穿风格：存下以后页面照文件就是新底色', bgSaved === '#f6efe6', String(bgSaved))
  const fixBtn = await page(`!![...document.querySelectorAll('.dd-tryleft .dd-bt')].find((b) => /加入对话/.test(b.textContent))`)
  if (fixBtn) {
    await page(`[...document.querySelectorAll('.dd-tryleft .dd-bt')].find((b) => /加入对话/.test(b.textContent)).click()`)
    await sleep(500)
    const fixChip = await asChip('look', '换风格补齐', /〔换风格补齐〕/)
    check('试穿风格：页面里还有写死的颜色 →「加入对话」放进输入框，是一个标签', fixChip.ok && /写死的颜色/.test(await page(composerText)), fixChip.why)
    } else check('试穿风格：页面里还有写死的颜色 → 提示带「加入对话」', false, String(left))
  if (await page(`!!document.querySelector('.dd-sheet[data-sheet="look"]')`)) await page(`document.querySelector('.ddp-dock [data-tip="整套主题"]').click()`)
  fs.writeFileSync(path.join(DESIGN, 'tokens.css'), tokens0)
  await sleep(1000)

  })
  // ⑧a2 规矩与组件（2.0，原「规范与组件」）：主题 →「规矩与组件」：勾一条常用规矩 → 存下 → rules.md 写出来、下一轮模型收到〔项目规矩〕；
  await sec('rules', async () => {
  // 组件墙：components/ 里的组件单独渲染一张卡（没有屏在用就借第一屏的样式）、「用到对话里」是一个标签
  fs.mkdirSync(path.join(DESIGN, 'components'), { recursive: true })
  fs.writeFileSync(path.join(DESIGN, 'components', 'promo-pill.html'), '<span class="promo-pill" style="display:inline-block;padding:6px 14px;border-radius:99px;background:var(--brand);color:#fff">{{text | 新品上市}}</span>')
  await page(`document.querySelector('.ddp-dock button[data-tip="整套主题"]').click()`)
  await until(`!!document.querySelector('.dd-sheet[data-sheet="look"] .dd-tabs')`, 5000)
  await page(`[...document.querySelectorAll('.dd-sheet[data-sheet="look"] .dd-tabs [role=tab]')].find((x) => /^规矩与组件/.test(x.textContent.trim())).click()`)
  const rulesUp = await until(`!!document.querySelector('.dd-rulesf textarea') && document.querySelectorAll('.dd-rp').length`, 5000)
  const cardUp = await until(`document.querySelector('.dd-cpc code')?.textContent`, 8000)
  await page(`[...document.querySelectorAll('.dd-rp')].find((b) => /主按钮文字不超过 4 个字/.test(b.textContent)).click()`)
  await sleep(200)
  const ta = await page("document.querySelector('.dd-rulesf textarea').value")
  await page("document.querySelector('.dd-rulesf .row .ghost').click()")
  check('恢复规则后清空草稿并提供撤销',await until("!document.querySelector('.dd-rulesf textarea').value && document.querySelector('.dd-pres:not(.out)>.ddp-toast')?.innerText.includes('已恢复 1 项')",4000))
  await page("[...document.querySelectorAll('.dd-pres:not(.out)>.ddp-toast button')].find(b=>b.textContent.startsWith('撤销'))?.click()")
  check('撤销规则恢复后找回未保存文字',await until("document.querySelector('.dd-rulesf textarea').value==="+JSON.stringify(ta),3000))
  await page(`[...document.querySelectorAll('.dd-rulesf .dd-bt.pri')].find((b) => /^保存$/.test(b.textContent)).click()`)
  let rulesFile = ''
  for (let i = 0; i < 20 && !rulesFile; i++) { await sleep(250); try { rulesFile = fs.readFileSync(path.join(DESIGN, 'rules.md'), 'utf8') } catch {} }
  check('规矩与组件：6 条常用规矩，点一条加进框里，存下写进设计目录的 rules.md', rulesUp === 6 && /- 主按钮文字不超过 4 个字/.test(ta || '') && rulesFile.includes('- 主按钮文字不超过 4 个字'), `${rulesUp} / ${ta} / ${rulesFile}`)
  check('规矩与组件：点过的常用规矩显示「已加上」（再点能去掉）', await page(`[...document.querySelectorAll('.dd-rp')].find((b) => /主按钮文字不超过 4 个字/.test(b.textContent))?.getAttribute('aria-pressed') === 'true'`))
  pv = await until(`(() => { const f = document.querySelector('.dd-cpc .pv iframe'); return f && f.getAttribute('src') })()`, 5000)
  // 卡片里的小页面不跑脚本（沙盒）：直接向预览端口要这一页，看组件展开了、页面别的块没跟来
  const pvTxt = pv ? await fetch(pv).then((r) => r.text()).then((t) => (/<span class="promo-pill"[^>]*>新品上市<\/span>/.test(t) && !/<h1/i.test(t) ? '新品上市' : t.slice(0, 300))).catch((e) => String(e)) : null
  await shot('8c-rules')
  check('规矩与组件：组件墙一张卡「<c-promo-pill>」，写着没有屏在用，单独渲染出默认的字', cardUp === '<c-promo-pill>' && /还没有屏在用/.test(await page(`document.querySelector('.dd-cpc .mt')?.textContent || ''`)) && /__ddp_comp=promo-pill/.test(pv || '') && pvTxt === '新品上市', `${cardUp} / ${pv} / ${pvTxt}`)
  await page(`[...document.querySelectorAll('.dd-cpc .dd-bt')].find((b) => /加入对话/.test(b.textContent)).click()`)
  await sleep(500)
  // 输入框里前面几步留下的标签还在（「选定方向」也是同一种图标）：只看有没有一个「组件」标签，整段里带着写法
  const compLabels = chipDsh ? await page(`[...document.querySelectorAll('[data-composer-chip="dsh-design-studio-layers"]')].map((c) => { const ic = c.querySelector('[aria-hidden]'); return (ic ? c.innerText.replace(ic.textContent, '') : c.innerText).trim() })`) : ['组件']
  const compAll = await page(composerText)
  check('规矩与组件：「加入对话」→ 输入框里是一个「组件」标签，带写法', (compLabels || []).includes('组件') && /〔组件 promo-pill〕写法：<c-promo-pill text="新品上市" \/>/.test(compAll) && (!chipDsh || !/〔组件 promo-pill〕/.test(await page(composerVisible))), JSON.stringify(compLabels))
  await say('RULES-PING 下一步')
  for (let i = 0; i < 40 && !rulesPing; i++) await sleep(250)
  check('规矩与组件：存下以后，模型下一轮收到〔项目规矩〕和那条规矩', rulesPing.includes('〔项目规矩〕') && rulesPing.includes('主按钮文字不超过 4 个字'), rulesPing ? rulesPing.slice(0, 200) : '没等到')
  fs.rmSync(path.join(DESIGN, 'components'), { recursive: true, force: true })
  fs.rmSync(path.join(DESIGN, 'rules.md'), { force: true })
  await sleep(1000)

  })
  // ⑧a3 外观 →「设计规范」（审查补测）：最后一张卡的「⋯」菜单整个看得见（删除没被列表裁掉）；
  await sec('systems', async () => {
  // 新建页逐字输入主色，打到 #e11 不提前变成 #ee1111；有改动时 Esc 先失焦、再按出「放弃改动」确认，面板不关；
  // 点 × 关面板、切页签也先问，点「放弃改动」才真关 / 真切
  {
    const LK = '.dd-sheet[data-sheet="look"]'
    const sysApi = (body) => page(`fetch('/dsh-design-studio/api/systems', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: ${JSON.stringify(JSON.stringify(body))} }).then(r => r.json())`)
    const made = []
    for (const nm of ['E2E 菜单甲', 'E2E 菜单乙']) { const d = await sysApi({ action: 'create', name: nm }); if (d?.system?.id) made.push(d.system.id) }
    if (!await page(`!!document.querySelector('${LK}')`)) await page(`document.querySelector('.ddp-dock button[data-tip="整套主题"]').click()`)
    await until(`!!document.querySelector('${LK} .dd-tabs')`, 5000)
    const lookTabClick = (re) => page(`[...document.querySelectorAll('${LK} .dd-tabs [role=tab]')].find((x) => ${re}.test(x.textContent.trim())).click(), 1`)
    await lookTabClick('/^设计规范/')
    const cardsUp = await until(`document.querySelectorAll('${LK} .dd-sysc').length >= 2 && [...document.querySelectorAll('${LK} .dd-sysc .nm b')].some((b) => b.textContent === 'E2E 菜单乙')`, 8000)
    // 最后一张卡的「⋯」：等菜单动画走完，量删除那一项在不在所有裁切祖先的可见范围里、点得到
    await page(`[...document.querySelectorAll('${LK} .dd-sysc')].at(-1).querySelector('.dd-sysm>button').click(), 1`)
    const lastMenu = await until(`(() => {
      const m = [...document.querySelectorAll('${LK} .dd-sysc')].at(-1).querySelector('.ddp-menu')
      if (!m || m.getAnimations().some((a) => a.playState === 'running')) return null
      const del = [...m.querySelectorAll('button')].find((b) => b.textContent.trim() === '删除')
      if (!del) return null
      let top = 0, bottom = innerHeight
      for (let p = m.parentElement; p; p = p.parentElement) { const s = getComputedStyle(p); if (s.display !== 'contents' && (s.overflowY !== 'visible' || s.overflowX !== 'visible')) { const r = p.getBoundingClientRect(); top = Math.max(top, r.top); bottom = Math.min(bottom, r.bottom) } }
      const r = del.getBoundingClientRect(), mr = m.getBoundingClientRect()
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
      return { menuIn: mr.top >= top - 1 && mr.bottom <= bottom + 1, delIn: r.top >= top && r.bottom <= bottom - 12, hit: !!hit && del.contains(hit), up: m.classList.contains('up'), inner: m.scrollHeight - m.clientHeight }
    })()`, 4000)
    await shot('8d-guidelines-last-menu')
    check('设计规范：最后一张卡的「⋯」菜单整个看得见，删除没被列表裁掉、点得到', !!cardsUp && !!lastMenu && lastMenu.menuIn && lastMenu.delIn && lastMenu.hit && lastMenu.inner <= 1, JSON.stringify(lastMenu))
    await pressKey('Escape', 27)
    await until(`![...document.querySelectorAll('${LK} .dd-sysc')].at(-1).querySelector('.ddp-menu')`, 2000)
    // 新建页逐字输入主色
    await page(`[...document.querySelectorAll('${LK} .dd-sysh button')].find((b) => b.textContent.trim() === '新建规范').click(), 1`)
    await until(`!!document.querySelector('${LK} .dd-sysed .dd-sysclr:nth-child(5) .hx')`, 4000)
    await page(`(() => { const el = document.querySelector('${LK} .dd-sysed .dd-sysclr:nth-child(5) .hx'); el.focus(); el.select(); return 1 })()`)
    const bp = `getComputedStyle(document.querySelector('${LK} .dd-syspv .bp')).backgroundColor`
    const pv0 = await page(bp)
    for (const ch of '#e11') await chrome.cdp('Input.insertText', { text: ch }, sessionId)
    await sleep(300)
    const mid = await page(`({ v: document.querySelector('${LK} .dd-sysed .dd-sysclr:nth-child(5) .hx').value, bg: ${bp} })`)
    for (const ch of 'd48') await chrome.cdp('Input.insertText', { text: ch }, sessionId)
    const fullBg = await until(`${bp} === 'rgb(225, 29, 72)' && ${bp}`, 3000)
    check('设计规范：逐字输入主色，打到 #e11 不提前变成 #ee1111，打满 6 位才换色', mid.v === '#e11' && mid.bg === pv0 && mid.bg !== 'rgb(238, 17, 17)' && fullBg === 'rgb(225, 29, 72)', JSON.stringify({ pv0, mid, fullBg }))
    // Esc：第一次在输入框里只失焦；第二次（焦点在外面）拉出放弃确认，面板不关；再按一次收起确认，还在编辑页
    await pressKey('Escape', 27)
    const blurred = await until(`!document.querySelector('${LK} .dd-sysed')?.contains(document.activeElement) || document.activeElement === document.body`, 2000)
    await pressKey('Escape', 27)
    const askEsc = await until(`!!document.querySelector('${LK} .dd-sysed>.sure') && !!document.querySelector('${LK}')`, 2000)
    await pressKey('Escape', 27)
    const stayEsc = await until(`!document.querySelector('${LK} .dd-sysed>.sure') && !!document.querySelector('${LK} .dd-sysed')`, 2000)
    check('设计规范：编辑有改动时 Esc 先失焦，再按弹出放弃确认（面板不关），再按收起确认、留在编辑页', !!blurred && !!askEsc && !!stayEsc, JSON.stringify({ blurred, askEsc, stayEsc }))
    // 点 × 关面板：先问；继续编辑 → 还开着
    await page(`document.querySelector('${LK} .dd-sh>.dd-x').click(), 1`)
    const askClose = await until(`!!document.querySelector('${LK} .dd-sysed>.sure')`, 2000)
    await page(`document.querySelector('${LK} .dd-sysed>.sure .dd-bt.ghost').click(), 1`)
    const keptOpen = await until(`!document.querySelector('${LK} .dd-sysed>.sure') && !!document.querySelector('${LK} .dd-sysed')`, 2000)
    // 切页签：先问；放弃改动 → 真切到「全局样式」
    await lookTabClick('/^全局样式/')
    const askTab = await until(`!!document.querySelector('${LK} .dd-sysed>.sure') && /^设计规范/.test(document.querySelector('${LK} .dd-tabs [aria-selected=true]')?.textContent.trim() || '')`, 2000)
    await page(`document.querySelector('${LK} .dd-sysed>.sure .dd-bt.danger').click(), 1`)
    const switched = await until(`!document.querySelector('${LK} .dd-sysed') && /^全局样式/.test(document.querySelector('${LK} .dd-tabs [aria-selected=true]')?.textContent.trim() || '')`, 3000)
    check('设计规范：有没保存的改动时，点 × 关面板、切页签都先问；继续编辑留着，放弃改动才切走', !!askClose && !!keptOpen && !!askTab && !!switched, JSON.stringify({ askClose, keptOpen, askTab, switched }))
    // 审查补测：有改动时点「转成代码」开别的面板也先问；选字体库的字体样张真加载；保存中整张表单锁着，点 × / 切页签都先不走
    {
      const ED = `${LK} .dd-sysed`
      const fillLK = (sel, v) => page(`(() => { const el = document.querySelector(${JSON.stringify(ED + ' ' + sel)}); Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, ${JSON.stringify(v)}); el.dispatchEvent(new Event('input', { bubbles: true })); return 1 })()`)
      await lookTabClick('/^设计规范/')
      await until(`!!document.querySelector('${LK} .dd-sysh')`, 5000)
      await page(`[...document.querySelectorAll('${LK} .dd-sysh button')].find((b) => b.textContent.trim() === '新建规范')?.click(), 1`)
      await until(`!!document.querySelector('${ED} .nmf input')`, 4000)
      const lockName = 'E2E 保存中'
      await fillLK('.nmf input', lockName)
      await until(`!!document.querySelector('${ED} .hd .dirty')`, 2000)
      await page(`document.querySelector(".dd-cvbar button[data-tip='转成代码']")?.click(), 1`)
      const askCode = await until(`!!document.querySelector('${ED}>.sure') && !document.querySelector('.dd-sheet[data-sheet="code"]')`, 3000)
      await page(`document.querySelector('${ED}>.sure .dd-bt.ghost')?.click(), 1`)
      const keptCode = await until(`!document.querySelector('${ED}>.sure') && document.querySelector('${ED} .nmf input')?.value === ${JSON.stringify(lockName)}`, 2000)
      check('设计规范：有改动时点「转成代码」开别的面板也先问，继续编辑留着', !!askCode && !!keptCode, JSON.stringify({ askCode, keptCode }))
      // 字体库下好了：选它当标题字体，设计台页面注册 @font-face、真载上（没下好就跳过这条）
      const lf = await page(`fetch('/dsh-design-studio/api/fonts').then((r) => r.json()).then((d) => ({ ready: !!d.ready, f: (d.fonts || []).find((x) => x.lang === 'zh') || (d.fonts || [])[0] || null }))`).catch(() => null)
      if (lf && lf.ready && lf.f) {
        await page(`(() => { const s = document.querySelector('${ED} .dd-sysfont select'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, ${JSON.stringify(lf.f.stack)}); s.dispatchEvent(new Event('change', { bubbles: true })); return 1 })()`)
        const loaded = await until(`!!document.head.querySelector('style[data-dsh-sys-font=${JSON.stringify(lf.f.id)}]') && [...document.fonts].some((x) => x.family.replace(/["']/g, '') === ${JSON.stringify(lf.f.family)} && x.status === 'loaded')`, 10000)
        const fd = await page(`getComputedStyle(document.querySelector('${LK} .dd-syspv')).getPropertyValue('--fd').trim()`)
        await shot('8d-guidelines-lib-font')
        check('设计规范：选字体库的标题字体，样张用真字体（设计台页面注册 @font-face 并载上）', !!loaded && fd === lf.f.stack, JSON.stringify({ loaded, fd, id: lf.f.id }))
      } else console.log('  （字体库没下好：跳过「样张真字体」这条）')
      // 保存中：让保存慢 1.5 秒，期间整张表单锁着；点 × 关面板、切页签都先不走（不弹放弃确认），存完回列表
      await page(`(() => { const of = window.fetch; window.__ddFetch = of; window.fetch = (u, o) => (o && o.method === 'POST' && String(u).endsWith('/api/systems') ? new Promise((r) => setTimeout(() => r(of(u, o)), 1500)) : of(u, o)); return 1 })()`)
      await page(`[...document.querySelectorAll('${ED} .ft button')].find((b) => b.textContent.trim() === '保存规范')?.click(), 1`)
      const locked = await until(`(() => { const els = [...document.querySelectorAll('${ED} .fm input, ${ED} .fm select, ${ED} .fm textarea, ${ED} .dd-sysr button, ${ED} .ft input')]; return els.length >= 20 && els.every((x) => x.disabled) })()`, 1000)
      await page(`document.querySelector('${LK} .dd-sh>.dd-x')?.click(), 1`)
      await lookTabClick('/^全局样式/')
      const held = await page(`!!document.querySelector('${ED}') && !document.querySelector('${ED}>.sure') && /^设计规范/.test(document.querySelector('${LK} .dd-tabs [aria-selected=true]')?.textContent.trim() || '')`)
      const doneSave = await until(`!document.querySelector('${ED}') && !!document.querySelector('${LK} .dd-sysh')`, 8000)
      await page(`(window.fetch = window.__ddFetch || window.fetch), 1`)
      const lockMade = (await page(`fetch('/dsh-design-studio/api/systems').then((r) => r.json()).then((d) => d.systems.find((x) => x.name === ${JSON.stringify(lockName)}) || null)`))
      if (lockMade?.id) made.push(lockMade.id)
      check('设计规范：保存中整张表单锁着，点 × 关面板、切页签都先不走（不弹放弃确认），存完回列表', !!locked && !!held && !!doneSave && !!lockMade, JSON.stringify({ locked, held, doneSave, made: !!lockMade }))
    }
    if (await page(`!!document.querySelector('${LK}')`)) await page(`document.querySelector('${LK} .dd-sh>.dd-x').click(), 1`)
    await until(`!document.querySelector('${LK}')`, 3000)
    for (const id of made) await sysApi({ action: 'delete', id })
  }

  })
  // ⑧b 画笔标注：真鼠标在台面上画（CDP 的鼠标事件，和人点的一样走 pointer 事件）
  await sec('brush', async () => {
  const mouse = (type, x, y) => chrome.cdp('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 }, sessionId)
  drag = async (x0, y0, x1, y1) => {
    await mouse('mousePressed', x0, y0)
    for (let i = 1; i <= 8; i++) await mouse('mouseMoved', x0 + ((x1 - x0) * i) / 8, y0 + ((y1 - y0) * i) / 8)
    await mouse('mouseReleased', x1, y1)
  }
  tool = (name) => page(`document.querySelector('.ddp-mk-tools button[aria-label="${name}"]').click()`)
  await page("document.querySelector('.ddp-dock button[data-tip=标注]').click()")
  await until("!!document.querySelector('.ddp-mk-isl')",3000)
  await until("!document.querySelector('.ddp-mk-isl').getAnimations().some(a=>a.playState==='running')",2000)
  const markExit=await page(`(async()=>{const el=document.querySelector('.ddp-mark');el.querySelector('.r1>button:last-child').click();await new Promise(requestAnimationFrame);
    const a=el.getAnimations().find(a=>a.animationName==='dd-fade-out');if(!a)return null;
    for(const anim of el.getAnimations({subtree:true})){anim.pause();anim.currentTime=anim.effect.getTiming().duration*.45}
    const islands=[...el.closest('.ddp-stage').querySelectorAll('.ddp-dock,.dd-mini,.ddp-zoom')]
    const exposed=islands.filter(node=>{const s=getComputedStyle(node);return s.display!=='none' && s.visibility==='visible' && +s.opacity>.01})
    return {inert:!!el.closest('[inert]'),opacity:+getComputedStyle(el).opacity,exposed:exposed.length}
  })()`)
  check('标注层保持到退场结束且不再拦截操作', markExit?.inert && markExit.opacity>0 && markExit.opacity<1,JSON.stringify(markExit))
  check('标注岛退场期间底栏和侧岛保持收起',markExit?.exposed===0,JSON.stringify(markExit))
  await reviewShot('09-标注退场')
  await page("document.querySelector('.ddp-mark')?.getAnimations({subtree:true}).forEach(a=>a.play())")
  await until("!document.querySelector('.ddp-mark')",2000)
  await setOnboarding(true, { ...allCoaches, mark: false })
  await page(`document.querySelector('.ddp-dock button[data-tip="标注"]').click()`)
  const markOn = await until(`!!document.querySelector('.ddp-mark .cv')`, 5000)
  check('画笔标注：右上角有 ×（底下还有「取消」）', await page(`!!document.querySelector('.ddp-mk-isl .r1>.ddp-btn[aria-label="关闭"]:last-child')`))
  check('画笔标注：盖上画布，工具栏有七种笔 + 撤销 / 重做 / 清掉，颜色和粗细', markOn && await page(`document.querySelectorAll('.ddp-mk-tools > .ddp-btn').length`) === 10 &&
    await page(`document.querySelectorAll('.ddp-mk-sz .ddp-btn').length`) === 3 && await page(`!!document.querySelector('.ddp-mk-color')`), await page(`document.querySelector('.ddp-mark')?.innerText || '没有标注层'`))
  // 不知道怎么用的人：中间有三步说明，岛上面的胶囊写着现在这支笔怎么画；「放进对话」先是淡的
  const how0 = await page(`({ coach: document.querySelector('.ddp-mk-coach')?.innerText || '', bar: document.querySelector('.ddp-mk-how')?.innerText || '', idle: !!document.querySelector('.ddp-mk-bar .go.idle') })`)
  await sleep(250)
  await shot('8c0-markup-how')
  check('画笔标注：打开就教怎么用（首次三步、防止重复操作说明、笔尖有悬停说明、加入对话先是淡的）', /直接在页面上画/.test(how0.coach) && /加入对话/.test(how0.coach) && !how0.bar && await page("document.querySelector('.ddp-mk-tools [aria-label=画笔]')?.dataset.tipD.includes('按住拖动')") && how0.idle, JSON.stringify(how0))
  // 画在台面上看得到的那一屏中间
  fr = await page(`(() => { const s = document.querySelector('.ddp-stage').getBoundingClientRect(); const r = [...document.querySelectorAll('.ddp-stage iframe')].map((x) => x.getBoundingClientRect()).find((r) => r.width > 80 && r.height > 80 && r.left >= s.left - 1 && r.right <= s.right + 1 && r.top >= s.top - 1 && r.bottom <= s.bottom + 1); return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null })()`)
  if (fr) {
    await tool('圆圈')
    const ovalHow = await page(`document.querySelector('.ddp-mk-tools [aria-label=圆圈][aria-pressed=true]')?.dataset.tipD || ''`)
    check('画笔标注：圆圈被选中，悬停可读画法', !!ovalHow && /圈出要改的地方/.test(ovalHow), ovalHow)
    await drag(fr.x - 40, fr.y - 30, fr.x + 40, fr.y + 30)
    await until("!document.querySelector('.ddp-mk-coach')",1500)
    const how1 = await page(`({ coach: !!document.querySelector('.ddp-mk-coach'), idle: !!document.querySelector('.ddp-mk-bar .go.idle') })`)
    check('画笔标注：画了第一笔，说明收起、「加入对话」亮起来', !how1.coach && !how1.idle, JSON.stringify(how1))
    await tool('箭头')
    await drag(fr.x - 90, fr.y + 90, fr.x - 45, fr.y + 35)
    await tool('文字')
    await mouse('mousePressed', fr.x - 60, fr.y + 110)
    await mouse('mouseReleased', fr.x - 60, fr.y + 110)
    await until(`document.activeElement?.tagName === 'TEXTAREA' && !!document.activeElement.closest('.ddp-mark')`, 3000)
    await chrome.cdp('Input.insertText', { text: '这里改大' }, sessionId)
    await enter()
    await sleep(200)
  }
  red = await page(`(() => { const c = document.querySelector('.ddp-mark .cv'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] > 200 && d[i + 1] < 90 && d[i + 2] < 90 && d[i + 3] > 200) n++; return n })()`)
  const undoOff = `document.querySelector('.ddp-mk-tools button[title^="撤销"]').disabled`
  const redoOff = `document.querySelector('.ddp-mk-tools button[title^="重做"]').disabled`
  await page(`document.querySelector('.ddp-mk-tools button[title^="撤销"]').click()`)
  await sleep(150)
  const redOne = await page(`(() => { const c = document.querySelector('.ddp-mark .cv'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] > 200 && d[i + 1] < 90 && d[i + 2] < 90 && d[i + 3] > 200) n++; return n })()`)
  const canRedo = !(await page(redoOff))
  await page("document.querySelector('.ddp-mark').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))")
  const exitedBrush = await until("!document.querySelector('.ddp-mark')", 2000)
  if (exitedBrush) await page("document.querySelector('.ddp-dock button[data-tip=标注]').click()")
  check('标注按 Esc 退出再打开，保留笔迹和撤销位置', !!exitedBrush && await until("!!document.querySelector('.ddp-mark .cv') && !(" + redoOff + ') && !(' + undoOff + ')',3000))
  await page(`document.querySelector('.ddp-mk-tools button[title^="重做"]').click()`)
  await sleep(150)
  await shot('8c-markup')
  check('画笔标注：画了红圈、箭头和字；撤销少一笔，能重做', !!fr && red > 300 && redOne > 50 && redOne < red && canRedo && !(await page(undoOff)) && (await page(redoOff)), `frame ${JSON.stringify(fr)}，红点 ${red} → 撤销后 ${redOne}，可重做 ${canRedo}`)
  // 窗口变窄（侧栏被拉窄也一样）：页面挪了、缩了，画的跟着那一屏走
  const markAt = `(() => { const c = document.querySelector('.ddp-mark .cv'); const cr = c.getBoundingClientRect(); const k = c.width / cr.width; const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0, sx = 0, sy = 0; for (let i = 0; i < d.length; i += 4) if (d[i] > 200 && d[i + 1] < 90 && d[i + 2] < 90 && d[i + 3] > 200) { const p = i / 4; n++; sx += (p % c.width) / k; sy += Math.floor(p / c.width) / k }
    const f = [...document.querySelectorAll('.ddp-stage iframe.cur')].map((x) => x.getBoundingClientRect()).find((r) => r.width > 80 && r.height > 80 && r.right > cr.left && r.left < cr.right)
    return n && f ? { x: sx / n, y: sy / n, fl: f.left - cr.left, ft: f.top - cr.top, fw: f.width } : null })()`
  const mk0 = await page(markAt)
  const vw = await page('innerWidth')
  const vh = await page('innerHeight')
  await chrome.cdp('Emulation.setDeviceMetricsOverride', { width: vw - 260, height: vh, deviceScaleFactor: 0, mobile: false }, sessionId)
  await sleep(900)
  const mk1 = await page(markAt)
  await chrome.cdp('Emulation.clearDeviceMetricsOverride', {}, sessionId)
  await sleep(900)
  const mk2 = await page(markAt)
  const follows = (a, b) => !!a && !!b && Math.abs(b.x - (b.fl + (a.x - a.fl) * (b.fw / a.fw))) < 3 && Math.abs(b.y - (b.ft + (a.y - a.ft) * (b.fw / a.fw))) < 3
  check('画笔标注：窗口变窄页面挪了，画的跟着那一屏走；变回来也对得上', follows(mk0, mk1) && follows(mk0, mk2) && Math.abs(mk1.fl - mk0.fl) + Math.abs(mk1.fw - mk0.fw) > 20, JSON.stringify({ mk0, mk1, mk2 }))
  // 字写到一半直接点聊天输入框：字留下，焦点留在输入框，不被标注层抢回去
  let typing = false
  if (fr) {
    await tool('文字')
    await mouse('mousePressed', fr.x + 30, fr.y - 90)
    await mouse('mouseReleased', fr.x + 30, fr.y - 90)
    typing = await until(`document.activeElement?.tagName === 'TEXTAREA' && !!document.activeElement.closest('.ddp-mark')`, 3000)
    if (typing) await chrome.cdp('Input.insertText', { text: '间距' }, sessionId)
  }
  cp = await page(`(() => { const r = [...document.querySelectorAll('${composer}')].find((x) => !x.closest('.ddp')).getBoundingClientRect(); return { x: r.left + Math.min(40, r.width / 2), y: r.top + r.height / 2 } })()`)
  await mouse('mousePressed', cp.x, cp.y)
  await mouse('mouseReleased', cp.x, cp.y)
  await sleep(400)
  check('画笔标注：字写一半点聊天输入框，字留下、焦点留在输入框', typing && await page(`!!document.activeElement && !document.activeElement.closest('.ddp-mark') && !!document.activeElement.closest('${composer}, [contenteditable], textarea')`) &&
    !(await page(`!!document.querySelector('.ddp-mark textarea')`)), await page(`document.activeElement ? document.activeElement.tagName + '.' + document.activeElement.className : 'none'`))
  const refsBefore = fs.existsSync(path.join(DESIGN, 'refs')) ? fs.readdirSync(path.join(DESIGN, 'refs')).length : 0
  await page(`[...document.querySelectorAll('.ddp-mk-bar button')].find((x) => /加入对话/.test(x.textContent)).click()`)
  const markGone = await until(`!document.querySelector('.ddp-mark') && /〔标注〕/.test(${composerText})`, 30000)
  const markTxt = await page(composerText)
  const markFile = (/〔标注〕(\S+?\.png)/.exec(markTxt) || [])[1] || ''
  let markPng = null
  try { markPng = fs.readFileSync(markFile) } catch { markPng = null }
  const pw = markPng && markPng.length > 24 ? markPng.readUInt32BE(16) : 0
  const ph = markPng && markPng.length > 24 ? markPng.readUInt32BE(20) : 0
  check('画笔标注：「加入对话」→ 标注图存进设计目录的 refs/，输入框里是〔标注〕、图的路径、用 read_image 看的要求和图上写的字', markGone && path.dirname(markFile) === path.join(DESIGN, 'refs') &&
    /^markup-/.test(path.basename(markFile)) && /read_image/.test(markTxt) && /图上写的字：「这里改大」、「间距」/.test(markTxt) && markPng && markPng.readUInt32BE(0) === 0x89504e47 && pw >= 160 && ph >= 160 && markPng.length > 8000 &&
    fs.readdirSync(path.join(DESIGN, 'refs')).length === refsBefore + 1, `${markTxt.slice(-260)} / ${markFile} ${pw}×${ph} ${markPng ? markPng.length : 0}B`)
  const mkChip = await asChip('mark', '标注图', /〔标注〕/)
  check('标注在输入框里是一个标签「标注图」', mkChip.ok, mkChip.why)
  if (chipDsh) {
    const mc = await page(`(() => { const c = [...document.querySelectorAll('[data-composer-chip="dsh-design-studio-mark"]')].pop(); const r = c && c.getBoundingClientRect(); return r ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null })()`)
    if (mc) await chrome.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: mc.x, y: mc.y }, sessionId)
    const mcard = await until(`(() => { const c = document.querySelector('.ddp-pickcard'); const im = c && c.querySelector('img'); return c && c.style.display !== 'none' && im && im.complete && im.naturalWidth > 50 && c.innerText })()`, 3000)
    await sleep(300)
    await shot('8d-mark-chip')
    check('标注标签：悬停看得到标注图的小图和图上写的字', !!mcard && /标注图/.test(mcard) && /这里改大/.test(mcard), mcard)
    await chrome.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 5 }, sessionId)
  }
  await sleep(1200)
  check('画笔标注：存图不算设计改动（不报「已更新」）', !(await page(`(document.body.innerText.match(/(已更新|Updated) coffee-app[^\\n]*/) || [''])[0]`)))
  // 画布上一笔自由线从一屏画到另一屏：窗口变窄画布换了行，两头各跟各的屏；取消后回单页
  await page(CANVAS)
  await sleep(900)
  await page(`document.querySelector('.ddp-dock button[data-tip="标注"]').click()`)
  await until(`!!document.querySelector('.ddp-mark .cv')`, 5000)
  const twoAt = `(() => { const s = document.querySelector('.ddp-stage').getBoundingClientRect(); const c = document.querySelector('.ddp-mark .cv').getBoundingClientRect()
    return [...document.querySelectorAll('.ddp-stage .ddp-cell iframe.cur')].map(x => [x.closest('.ddp-cell').dataset.cell, x.getBoundingClientRect()]).filter(([, r]) => r.width > 40 && r.height > 40 && r.left >= s.left - 1 && r.right <= s.right + 1 && r.top >= s.top - 1 && r.bottom <= s.bottom + 1)
      .map(([i, r]) => ({ i, x: r.left + r.width / 2, y: r.top + r.height / 2, cx: r.left + r.width / 2 - c.left, cy: r.top + r.height / 2 - c.top, w: r.width })) })()`
  const blueNear = (q) => page(`(() => { const c = document.querySelector('.ddp-mark .cv'); const k = c.width / c.getBoundingClientRect().width; const d = c.getContext('2d').getImageData(Math.round((${q.cx} - 6) * k), Math.round((${q.cy} - 6) * k), Math.round(12 * k), Math.round(12 * k)).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] < 120 && d[i + 1] > 90 && d[i + 1] < 180 && d[i + 2] > 200 && d[i + 3] > 200) n++; return n })()`)
  // 最后两屏：换行时最后一屏挪到下一行，前一屏不动
  const two0 = (await page(twoAt)).slice(-2)
  let pen = null
  if (two0.length === 2) {
    await page(`document.querySelector('.ddp-mk-color button[title="#3b82f6"]').click()`)
    await tool('画笔')
    const [A, B] = two0
    await mouse('mousePressed', A.x, A.y)
    for (let i = 1; i <= 16; i++) await mouse('mouseMoved', A.x + ((B.x - A.x) * i) / 16, A.y + ((B.y - A.y) * i) / 16)
    await mouse('mouseReleased', B.x, B.y)
    await sleep(200)
    pen = { A, B, at0: [await blueNear(A), await blueNear(B)], tries: [] }
    // 变窄变高，直到画布换行（B 相对 A 的位置不是整体缩放能对上的）
    for (const [cut, tall] of [[200, 0], [260, 700], [320, 1400], [380, 2400], [440, 3400]]) {
      await chrome.cdp('Emulation.setDeviceMetricsOverride', { width: vw - cut, height: vh + tall, deviceScaleFactor: 0, mobile: false }, sessionId)
      await sleep(900)
      let A1, B1, at
      // ResizeObserver, the canvas wrap animation and the ink repaint settle independently.
      const end = Date.now() + 3000
      do {
        const now = await page(twoAt)
        A1 = now.find(q => q.i === A.i)
        B1 = now.find(q => q.i === B.i)
        if (!A1 || !B1) break
        at = [await blueNear(A1), await blueNear(B1)]
        if (at.every(n => n > 4)) break
        await sleep(150)
      } while (Date.now() < end)
      if (!A1 || !B1) { pen.tries.push({ cut, gone: true }); continue }
      const kk = A1.w / A.w
      const wrapped = Math.hypot(B1.cx - A1.cx - (B.cx - A.cx) * kk, B1.cy - A1.cy - (B.cy - A.cy) * kk) > 20
      pen.tries.push({ cut, wrapped, at })
      if (wrapped) break
    }
    await chrome.cdp('Emulation.clearDeviceMetricsOverride', {}, sessionId)
    await sleep(900)
    const back = await page(twoAt)
    pen.at2 = [await blueNear(back.find((q) => q.i === A.i) || A), await blueNear(back.find((q) => q.i === B.i) || B)]
  }
  hit = pen && pen.tries.find((x) => x.wrapped)
  check('画笔标注：画布上自由线从一屏画到另一屏，换行后两头各跟各的屏', !!hit && [...pen.at0, ...hit.at, ...pen.at2].every((n) => n > 4) && pen.tries.every((x) => x.gone || x.at.every((n) => n > 4)), JSON.stringify(pen || two0))
  // 「复制」（issue #6）：拼成同一张图放进剪贴板，标注层关上，不往 refs/ 存文件。剪贴板换成假的：收下图量一下尺寸，不碰机器上真的剪贴板
  // 记下调 write 那一刻还算不算用户点的（拼完图再写，Safari 这类就不让写了）；收下的图数一数蓝色笔迹
  await page(`(() => { window.__ddpClip = null
    navigator.clipboard.write = async (items) => {
      const act = navigator.userActivation ? navigator.userActivation.isActive : null
      const it = items[0]; const b = await it.getType('image/png'); const bm = await createImageBitmap(b)
      const c = document.createElement('canvas'); c.width = bm.width; c.height = bm.height; const x = c.getContext('2d'); x.drawImage(bm, 0, 0)
      const d = x.getImageData(0, 0, c.width, c.height).data; let blue = 0
      for (let i = 0; i < d.length; i += 4) if (d[i] < 120 && d[i + 1] > 90 && d[i + 1] < 180 && d[i + 2] > 200) blue++
      window.__ddpClip = { act, n: items.length, types: [...it.types], type: b.type, size: b.size, w: bm.width, h: bm.height, blue } }
    return true })()`)
  const refsCp = fs.readdirSync(path.join(DESIGN, 'refs')).length
  // 画标注时画布的缩放按钮被标注层盖着点不到：收起来，不和底栏叠在一起；关了标注再出来
  const zoomShown = `(() => { const z = document.querySelector('.ddp-zoom'); return !!z && getComputedStyle(z).display !== 'none' })()`
  const zoomHid = !(await page(zoomShown))
  const cpBtn = await page(`(() => { const b = [...document.querySelectorAll('.ddp-mk-bar button')].find((x) => x.textContent === '复制'); if (!b) return null; const r = b.getBoundingClientRect(); return { title: b.title, x: r.left + r.width / 2, y: r.top + r.height / 2 } })()`) || { title: '', x: 0, y: 0 }
  await mouse('mousePressed', cpBtn.x, cpBtn.y)
  await mouse('mouseReleased', cpBtn.x, cpBtn.y)
  const copied = await until(`!document.querySelector('.ddp-mark') && window.__ddpClip`, 30000)
  const cpSaid = await until(`[...document.querySelectorAll('.ddp-toast')].map((x) => x.textContent).find((x) => /标注图复制好了/.test(x)) || ''`, 3000)
  const zoomBack = await page(zoomShown)
  // 两屏并排拼一张：宽高比比一屏手机（约 0.46）宽得多；蓝色那一笔在图上
  check('画笔标注：「复制」→ 点的这一下就交给剪贴板，标注图（两屏 + 画的蓝线）进剪贴板、标注层关上、提示复制好了，不往 refs/ 存文件', /剪贴板/.test(cpBtn.title) && /C\)$/.test(cpBtn.title) && !!copied && copied.act !== false && copied.n === 1 && copied.type === 'image/png' &&
    copied.types.join() === 'image/png' && copied.w / copied.h > 0.75 && copied.blue > 150 && copied.size > 8000 && !!cpSaid && fs.readdirSync(path.join(DESIGN, 'refs')).length === refsCp, JSON.stringify({ cpBtn, copied, cpSaid }))
  check('画笔标注：画的时候画布的缩放按钮收起来（点不到，免得压在底栏下），关了标注再出来', zoomHid && zoomBack, JSON.stringify({ zoomHid, zoomBack }))
  await until(`!document.querySelector('.ddp-mark')`, 3000)
  await page(SINGLE)
  await sleep(900)

  })
  // ⑨ 远程看：同一个会话换个地址打开（remote.test 指向本机，DSH 信任这个域名；页面里 127.0.0.1 指的是「那台设备自己」，预览连不上）
  await sec('remote', async () => {
  const here = await page('location.href')
  const remoteOf = (u) => u.replace(/\/\/(127\.0\.0\.1|localhost):/, '//remote.test:')
  const rurl = remoteOf(here)
  // 先用 dsh web 打印的带口令的地址登录（Cookie 按域名记），再到同一个会话
  const { targetId: rt } = await chrome.cdp('Target.createTarget', { url: remoteOf(url) })
  const { sessionId: rs } = await chrome.cdp('Target.attachToTarget', { targetId: rt, flatten: true })
  await chrome.cdp('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }, rs) // 沙盒 iframe 在单独的进程里
  const rpage = async (expression) => {
    const r = await chrome.cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, rs)
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text)
    return r.result.value
  }
  const runtil = async (expression, ms = 30000) => {
    const end = Date.now() + ms
    let v = null
    while (Date.now() < end) {
      try { v = await rpage(expression) } catch { v = null }
      if (v) return v
      await sleep(500)
    }
    return v
  }
  // 远程页里的沙盒 iframe：挨个问（新的在前），拆掉了的跳过
  inFrame = async (expression, ok = (v) => !!v) => {
    const live = new Map()
    for (const m of chrome.events) {
      if (m.sessionId !== rs) continue
      if (m.method === 'Target.attachedToTarget' && m.params.targetInfo.type === 'iframe') live.set(m.params.sessionId, 1)
      if (m.method === 'Target.detachedFromTarget') live.delete(m.params.sessionId)
    }
    for (const s of [...live.keys()].reverse()) {
      try {
        const r = await chrome.cdp('Runtime.evaluate', { expression, returnByValue: true }, s)
        if (!r.exceptionDetails && ok(r.result.value)) return r.result.value
      } catch { /* 这一帧拆掉了 */ }
    }
    return null
  }
  const frameUntil = async (expression, ok, ms = 20000) => {
    const end = Date.now() + ms
    let v = null
    while (Date.now() < end) {
      v = await inFrame(expression, ok)
      if (v) return v
      await sleep(500)
    }
    return v
  }
  await runtil(`!!document.querySelector('${composer}')`, 60000)
  if (rurl !== remoteOf(url)) {
    await chrome.cdp('Page.navigate', { url: rurl }, rs)
    await sleep(1500)
  }
  // 地址里不带会话：在左边会话列表里点同名的那个
  title = String(await page('document.title')).replace(/\s+[—-]\s+DeepSeek Harness\s*$/, '').trim()
  await runtil(`(() => {
    const t = ${JSON.stringify(title)}
    const el = [...document.querySelectorAll('body *')].find((x) => !x.children.length && x.textContent.trim() === t && !x.closest('header'))
    if (!el) return false
    ;(el.closest('button, a, [role="button"], [role="treeitem"], [role="row"], li') || el).click()
    return true
  })()`, 20000)
  await runtil(`!!document.querySelector('.ddp-head')`, 60000)
  await rpage(`localStorage.setItem('ddp-onboard-v1', ${JSON.stringify(JSON.stringify({version:1,welcome:true,tools:allCoaches}))}); window.dispatchEvent(new Event('ddp-onboard-v1'))`)
  if (!(await rpage(`!!document.querySelector('.ddp-scr, .ddp-away')`).catch(() => false))) await rpage(`document.querySelector('.ddp-head').click()`).catch(() => {})
  const rframe = await runtil(`(() => { const f = document.querySelector('iframe.ddp-frame.cur'); return f && !document.querySelector('.ddp-away') ? JSON.stringify({ doc: f.hasAttribute('srcdoc'), src: f.getAttribute('src'), sandbox: f.getAttribute('sandbox') }) : '' })()`, 30000)
  rf = rframe ? JSON.parse(rframe) : {}
  check('远程看：换个地址打开 → 预览打包放进沙盒 iframe（不再只给一句说明）', rf.doc && !rf.src && rf.sandbox === 'allow-scripts allow-forms',
    `${here} → ${rurl}；${rframe || (await rpage(`(document.querySelector('.ddp-away') || document.querySelector('.ddp-scr') || document.body).innerText.slice(0, 200)`).catch((e) => e.message))}`)
  const PROBE = `JSON.stringify({ base: document.baseURI, title: document.title, text: document.body.innerText.slice(0, 200), bg: document.querySelector('a.go, button.go') ? getComputedStyle(document.querySelector('a.go, button.go')).backgroundColor : '', style: document.querySelector('a.go')?.getAttribute('style') || '', picker: !!window.__dshDesignPicker })`
  const m1 = JSON.parse((await frameUntil(PROBE, (v) => /menu\.html"/.test(v || ''))) || '{}')
  check('远程看：页面样式（设计变量的品牌色）、写回的圆角都在，picker 也在', m1.bg === 'rgb(107, 62, 38)' && /border-radius:\s*24px/.test(m1.style) && m1.picker, JSON.stringify(m1))
  check('远程看：<base> 指着这一屏原来的地址，页面里拿不到 DSH 的地址', /^http:\/\/127\.0\.0\.1:\d+\/menu\.html$/.test(m1.base || ''), m1.base)
  await rpage(`document.querySelector('.ddp-dock button[data-tip="整套主题"]').click()`).catch(() => {})
  const toks = await runtil(`!!document.querySelector('.ddp-look [title^="--brand"]') && document.querySelector('.ddp-look').innerText`, 8000)
  check('远程看：页面和右侧栏说得上话（设计变量报上来了）', !!toks, await rpage(`document.querySelector('.ddp-look')?.innerText.slice(0, 200) || '没有外观面板'`).catch((e) => e.message))
  await rpage(`document.querySelector('.ddp-dock button[data-tip="整套主题"]').click()`).catch(() => {})
  await sleep(400)
  {
    const { data } = await chrome.cdp('Page.captureScreenshot', { format: 'png' }, rs)
    fs.writeFileSync(path.join(SHOTS, '9-remote.png'), Buffer.from(data, 'base64'))
  }
  await inFrame(`(document.querySelector('a.go').click(), true)`, (v) => v === true)
  const c1 = JSON.parse((await frameUntil(PROBE, (v) => /cart\.html"/.test(v || ''))) || '{}')
  check('远程看：点页面里的「加入购物车」→ 这一框换成购物车', c1.title === '购物车' && /拿铁 × 1/.test(c1.text || ''), JSON.stringify(c1))
  fs.writeFileSync(path.join(DESIGN, 'cart.html'), fs.readFileSync(path.join(DESIGN, 'cart.html'), 'utf8').replace('拿铁 × 1', '拿铁 × 2'))
  const c2 = JSON.parse((await frameUntil(PROBE, (v) => /拿铁 × 2/.test(v || ''), 20000)) || '{}')
  check('远程看：文件改了 → 跟着重新打包换上来', /cart\.html$/.test(c2.base || '') && /拿铁 × 2/.test(c2.text || ''), JSON.stringify(c2))
  await rpage(`${CHECK_BTN}.click()`).catch(() => {})
  const rck = await runtil(`(() => { const p = document.querySelector('.ddp-check'); return p && !/正在检查|Checking/.test(p.querySelector('.dd-sh .sub')?.textContent || '') && p.querySelectorAll('.ddp-ck').length })()`, 30000)
  let rdiag = ''
  if (!(rck >= 2)) {
    const panel = await rpage(`document.querySelector('.ddp-check')?.innerText.slice(0, 300) || '没有面板'`).catch((e) => e.message)
    const frames = await rpage(`JSON.stringify([...document.querySelectorAll('.ddp iframe')].map((f) => [f.className, (f.src || '').slice(-40), Math.round(f.getBoundingClientRect().width)]))`).catch((e) => e.message)
    const inside = await inFrame(`JSON.stringify({ href: location.href.slice(-40), ready: document.readyState, bad: !!document.querySelector('p[style*="d4d4d4"]'), two: document.body.innerText.includes('拿铁 × 2') })`)
    await sleep(2500)
    await rpage(`document.querySelector('.dd-sheet .dd-sh .dd-x')?.click()`).catch(() => {})
    await sleep(400)
    await rpage(`${CHECK_BTN}.click()`).catch(() => {})
    const again = await runtil(`(() => { const p = document.querySelector('.ddp-check'); return p && !/正在检查|Checking/.test(p.querySelector('.dd-sh .sub')?.textContent || '') && p.querySelectorAll('.ddp-ck').length })()`, 30000)
    rdiag = JSON.stringify({ panel, frames, inside, again })
  }
  check('远程看：体检照样量得出（改坏的购物车：浅灰小字）', rck >= 2, rdiag)
  await rpage(`document.querySelector('.dd-sheet .dd-sh .dd-x')?.click()`).catch(() => {})
  await sleep(400)
  pngs = () => (fs.existsSync(path.join(DESIGN, 'exports')) ? fs.readdirSync(path.join(DESIGN, 'exports')).filter((f) => f.endsWith('.png')) : [])
  const pngBefore = pngs().length
  await rpage(exportJs('img', '/（无设备框）$/')).catch(() => {})
  const exMsg = await runtil(`(document.body.innerText.match(/(已导出|导出失败)[^\\n]*/) || [''])[0]`, 30000)
  check('远程看：导出这一屏照样能导（沙盒里也画得出图），纯画面文件名带 -plain', /已导出/.test(exMsg || '') && pngs().length > pngBefore && pngs().some((x) => /-plain\.png$/.test(x)), `${exMsg} / ${pngs().join(',')}`)
  await chrome.cdp('Target.closeTarget', { targetId: rt }).catch(() => {})

  })
  // ⑨y 版本面板开着：看旧版本时灵动条换成「第 n 版 ｜ 对比 ｜ 回到这一版 ×」，在面板下面不被盖住，「回到这一版」点得到；对比时手机让到面板上面
  await sec('versions', async () => {
  await page(`document.querySelector('.ddp-isl.dd-mini').click()`)
  const oldVer = await until(`document.querySelectorAll('.ddp-hist .dd-vc').length >= 2`, 8000)
  // 1.0 版本卡片：旧版本的缩略图后台截（verthumb），图要真能出来；卡片写着第几版、什么时候
  const verPic = await until(`((c) => c && [...c.querySelectorAll('.pv img')].some((i) => i.complete && i.naturalWidth > 0) && c.innerText)(document.querySelectorAll('.ddp-hist .dd-vc')[1])`, 25000)
  check('版本面板：一排卡片，旧版本卡片上有那一版的缩略图、第几版、什么时候', !!verPic && /第 \d+ 版/.test(verPic) && /(今天|昨天|月)/.test(verPic), String(verPic))
  await page(`document.querySelectorAll('.ddp-hist .dd-vc')[1].click()`)
  VERDOCK = `document.querySelector('.dd-isl.dd-mode[aria-label="版本"]')`
  await until(`!!(${VERDOCK} && ${VERDOCK}.querySelector('.dd-bt.pri'))`, 8000)
  await sleep(500)
  await openCanvasGuide()
  check('旧版本上手指南禁用换风格',await page("!!document.querySelector('.guide-grid button[aria-label^=换风格]:disabled')"))
  await reviewShot('补充-旧版本指南')
  check('旧版本的怎么用保留导出并禁用转成代码',await page("!!document.querySelector('.guide-actions .secondary:disabled') && !document.querySelector('.guide-actions button[aria-label^=导出]').disabled"))
  await page("document.querySelector('.dd-guide .dd-x').click()")
  await until("!document.querySelector('.dd-guide')",2000)
  // 灵动条在面板（抽屉）下面、不叠；「回到这一版」点得到
  const dockClear = `((d, p) => d && p ? d.getBoundingClientRect().top >= p.getBoundingClientRect().bottom - 1 : null)(${VERDOCK}, document.querySelector('.dd-sheet'))`
  const hitOf = (sel) => `((b) => { if (!b) return null; const r = b.getBoundingClientRect(); return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === b })(${sel})`
  const bannerClear = await page(dockClear)
  const restoreHit = await page(hitOf(`${VERDOCK}.querySelector('.dd-bt.pri')`))
  await shot('banner-side')
  await page(`${VERDOCK}.querySelector('.dd-bt.pri').focus(); ${VERDOCK}.querySelector('.dd-bt.pri').click()`)
  // Restoring first asks the server to compare the live files with the snapshot.
  const restoreTitle = await until("document.querySelector('.dd-confirm[open]')?.getAttribute('aria-label')")
  check('版本回退前列出目标设计和版本', /「[^」]+」回到第 [0-9]+ 版/.test(restoreTitle || ''), restoreTitle || '确认框未打开')
  check('分栏还原确认框完整显示在设计台内', await page(confirmInsidePane))
  await shot('batch1-restore-confirm', await page(pane))
  await page("document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key:'Escape', bubbles:true }))")
  check('Esc 只关还原确认并归还焦点', await until(`!document.querySelector('.dd-confirm') && document.activeElement === ${VERDOCK}?.querySelector('.dd-bt.pri')`,2000))
  await page(`${VERDOCK}.querySelector('.dd-bt.ghost').click()`)
  await until(`!!document.querySelector('.ddp-cmp')`, 8000)
  await sleep(400)
  const phoneClear = await page(`((a, p) => a && p ? a.getBoundingClientRect().bottom <= p.getBoundingClientRect().top + 1 : null)(document.querySelector('.ddp-fit'), document.querySelector('.dd-sheet'))`)
  await shot('compare-side')
  check('版本面板：看旧版本时灵动条换形态、在面板下面不叠，「回到这一版」点得到', !!oldVer && bannerClear === true && restoreHit === true, JSON.stringify({ oldVer, bannerClear, restoreHit }))
  check('版本面板：对比时手机让到面板上面', phoneClear === true, JSON.stringify({ phoneClear }))
  const canvasBtn = `document.querySelector('.dd-cvbar .dd-cv')`
  await page(`${canvasBtn}.click()`)
  await sleep(500)
  const cmpLeft = await page(`({ cmp: !!document.querySelector('.ddp-cmp'), sel: ${canvasBtn}.classList.contains('on'), banner: !!(${VERDOCK} && ${VERDOCK}.querySelector('.dd-bt.pri')) })`)
  check('版本对比时点「画布」：退出对比回到画布，按钮和实际一致', cmpLeft && !cmpLeft.cmp && cmpLeft.sel && cmpLeft.banner, JSON.stringify(cmpLeft))
  await page(`(() => { const d = document.querySelector('.ddp'); d.style.width = '480px'; d.style.flex = 'none' })()`)
  await sleep(600)
  const narrowVer = await page(`({ clear: ${dockClear}, hit: ${hitOf(`${VERDOCK}.querySelector('.dd-bt.pri')`)} })`)
  await shot('banner-narrow')
  await page(`document.querySelector('.ddp').style.cssText = ''`)
  await sleep(300)
  check('版本面板：侧栏窄时灵动条也在面板下面，「回到这一版」点得到', narrowVer && narrowVer.clear === true && narrowVer.hit === true, JSON.stringify(narrowVer))
  // 1.0 标题栏：标志、⊞ 屏名 ▾ ｜ 导出 ▾ ⋯ 转成代码；底下的灵动条也不能出框
  const EN = { 分享: 'Share', 导出: 'Export', 转成代码: 'Build as code', 选择: 'Select', 文字: 'Text', 元素样式: 'Element style', 标注: 'Annotate', 演示: 'Present', 整套主题: 'Design theme', 检查: 'Check', 找命令: 'Find a command', 和现在对比: 'Compare with now', 回到这一版: 'Restore this' }
  const navFit = (w, en) => page(`(async () => {
    const d = document.querySelector('.ddp'), css = d.style.cssText
    const lbs = [...document.querySelectorAll('.ddp-top .lb, .ddp-top .ddp-btn > span, .ddp-dock .ddp-tool > span, .ddp-dock .dd-cmd > span, .ddp-dock .dd-bt')].filter((x) => !x.children.length), old = lbs.map((x) => x.textContent)
    if (${en}) lbs.forEach((x) => { x.textContent = ${JSON.stringify(EN)}[x.textContent] || x.textContent })
    d.style.width = '${w}px'; d.style.flex = 'none'
    await new Promise((r) => setTimeout(r, 400)) // 灵动条按宽度换样子（全字 / 收起「说一句」/ 只剩图标）是重新渲染出来的，等它换好
    const kids = [...document.querySelector('.ddp-top').children].filter(c => c.offsetWidth), i = kids.findIndex((c) => c.classList.contains('dd-sp'))
    const right = Math.max(...kids.slice(0, i).map((c) => c.getBoundingClientRect().right))
    const left = Math.min(...kids.slice(i + 1).map((c) => c.getBoundingClientRect().left))
    const box = d.getBoundingClientRect(), isl = document.querySelector('.ddp-dock').getBoundingClientRect()
    const r = { w: ${w}, en: ${en}, gap: Math.round(left - right), isl: isl.left >= box.left - 1 && isl.right <= box.right + 1 }
    d.style.cssText = css; lbs.forEach((x, i) => { x.textContent = old[i] })
    return r
  })()`)
  const navs = []
  for (const w of [320, 380, 441, 460, 480, 500, 520, 540, 560, 600, 640]) for (const en of [false, true]) navs.push(await navFit(w, en))
  check('窄侧栏：看旧版本时顶部两组按钮不互相压、「第 n 版」那条不出框（中英文，320 到 640）', navs.every((x) => x.gap >= 0 && x.isl), JSON.stringify(navs.filter((x) => x.gap < 0 || !x.isl)))
  // 看旧版本时导出整套 HTML 演示（#26）：导的是那一版的屏，文件名带 v 几
  const htmlBefore = new Set(fs.existsSync(EXPORTS) ? fs.readdirSync(EXPORTS) : [])
  await page(openSheet('导出', 'export', '/HTML/'))
  check('历史 HTML 和 ZIP 的来源按动作分别标明', await page("document.querySelector('.dd-demo .dd-col:first-child h6')?.textContent.includes('版') && /打包第 [0-9]+ 版/.test(document.querySelector('.dd-demo .dd-col .wide')?.textContent || '')"))
  await shot('batch1-share-version', await page(pane))
  await page(exportJs('html'))
  const verHtml = await waitFor(() => (fs.existsSync(EXPORTS) ? fs.readdirSync(EXPORTS) : []).find((x) => x.endsWith('.html') && !htmlBefore.has(x)), 20000)
  const verToast = await until(`(() => { const t = document.querySelector('.ddp-toast'); return t && t.innerText })()`, 3000)
  check('看旧版本时导出 HTML 演示：导的是那一版（文件名带 v 几）', !!verHtml && /^v\d+-/.test(verHtml) && fs.readFileSync(path.join(EXPORTS, verHtml), 'utf8').includes('id="ddp-s-0"'), `${verHtml} / ${verToast}`)
  await page(closeSheet)
  await page(`${VERDOCK}.querySelector('.dd-x').click()`)
  await sleep(400)
  const navs2 = []
  for (const w of [320, 380, 441, 460, 480, 500, 520, 540, 560, 600, 640]) for (const en of [false, true]) navs2.push(await navFit(w, en))
  check('窄侧栏：平常时顶部两组按钮不互相压、灵动条不出框（中英文，320 到 640）', navs2.every((x) => x.gap >= 0 && x.isl), JSON.stringify(navs2.filter((x) => x.gap < 0 || !x.isl)))

  })
  // ⑨y2 和做出来的比（#25）：模型调 compare_design 比菜单屏 → 提示「看对比」→ 真页面经预览服务器嵌进来；
  await sec('compare', async () => {
  //   拖线 / 叠加（透明度、反色）/ 并排；「重新比」照现在的画幅比一次；分数点开看拼图；地址不对说清楚；导出菜单里也能进；退出回到原来的工具
  fs.mkdirSync(IMPL, { recursive: true })
  fs.copyFileSync(path.join(DESIGN, 'tokens.css'), path.join(IMPL, 'tokens.css'))
  fs.writeFileSync(path.join(IMPL, 'menu.html'), fs.readFileSync(path.join(DESIGN, 'menu.html'), 'utf8').replace('<li>桂花燕麦拿铁 ¥26</li>', ''))
  const implSrv = http.createServer((q, r) => {
    const f = path.join(IMPL, path.basename(new URL(q.url, 'http://x').pathname))
    fs.readFile(f, (e, b) => { if (e) { r.writeHead(404); return r.end() } r.writeHead(200, { 'Content-Type': f.endsWith('.css') ? 'text/css' : 'text/html; charset=utf-8' }); r.end(b) })
  })
  await new Promise((r) => implSrv.listen(0, '127.0.0.1', r))
  IMPL_PORT = implSrv.address().port
  await say('IMPL-CMP 比一下菜单')
  const implToast = await until(`[...document.querySelectorAll('.ddp-toast')].map((x) => x.textContent).find((x) => /模型刚和实际页面比过/.test(x)) || ''`, 60000)
  await waitFor(() => cmpResults.length > 0, 10000)
  check('和做出来的比：模型比完（拿到差异）→ 右侧栏提示「看对比」', /差异 \d/.test(cmpResults[0] || '') && /菜单/.test(implToast) && /还原度对比/.test(implToast), `${implToast} / ${(cmpResults[0] || '').slice(0, 120)}`)
  await page(`[...document.querySelectorAll('.ddp-toast button')].find((x) => x.textContent === '还原度对比').click()`)
  const implSrc = await until(`(() => { const f = document.querySelector('.ddp-icmp .im iframe'); return f && f.getAttribute('src') })()`, 15000)
  await sleep(1500)
  // 嵌进来的是做出来的那页（少一行菜单），走的是设计台的预览服务器（端口不是开发服务器自己的）
  const implLis = async () => {
    const { root } = await chrome.cdp('DOM.getDocument', { depth: -1, pierce: true }, sessionId)
    let doc = null
    const walk = (n) => {
      if (doc || !n) return
      if (n.nodeName === 'IFRAME' && n.contentDocument && (n.attributes || []).some((x) => String(x) === implSrc)) doc = n.contentDocument
      for (const c of n.children || []) walk(c)
      if (n.contentDocument) walk(n.contentDocument)
    }
    walk(root)
    if (!doc) return -1
    const { nodeIds } = await chrome.cdp('DOM.querySelectorAll', { nodeId: doc.nodeId, selector: 'li' }, sessionId)
    return nodeIds.length
  }
  const implView = await page(`(() => {
    const b = document.querySelector('.ddp-ibar'), dock = b
    return { url: b && b.querySelector('.ddp-iurl') ? b.querySelector('.ddp-iurl').textContent : '', score: b && b.querySelector('.ddp-iscore') ? b.querySelector('.ddp-iscore').textContent : '',
      knob: !!document.querySelector('.ddp-icmp .ddp-knob'), tags: [...document.querySelectorAll('.ddp-ilg .ch')].map((x) => x.textContent).join('|'),
      tools: dock ? [...dock.querySelectorAll('.ddp-imode button, .ddp-ibx')].map((x) => x.textContent + (x.classList.contains('on') ? '*' : '')).join('|') : '', pick: !!document.querySelector('.ddp-dock button.pick') }
  })()`)
  const lis = await implLis()
  await shot('impl-split')
  check('和做出来的比：灵动条换成「地址 ｜ 拖线 / 叠加 / 并排 ｜ 差异 ｜ 重新比 ×」，拖线把手、两边标签', implView.url === `localhost:${IMPL_PORT}/menu.html` && /^差异 \d+(\.\d)?%$/.test(implView.score) && implView.knob && implView.tags === '设计稿|实际页面' && /^卷帘\*\|叠加\|并排/.test(implView.tools) && !implView.pick, JSON.stringify(implView))
  check('和做出来的比：嵌进来的是做出来的那页（少一行菜单），经设计台的预览服务器', /^http:\/\/127\.0\.0\.1:\d+\/menu\.html$/.test(implSrc || '') && !(implSrc || '').includes(':' + IMPL_PORT + '/') && lis === 2, `${implSrc} / li=${lis}`)
  const ibar = (name) => page(`[...document.querySelectorAll('.ddp-ibar .ddp-imode button, .ddp-ibar .ddp-idiff')].find((x) => x.textContent === '${name}').click()`)
  await ibar('叠加')
  await sleep(400)
  const ov1 = await page(`(() => { const im = document.querySelector('.ddp-icmp.ov > .im'); return im ? { op: im.style.opacity, range: document.querySelector('.ddp-iop input').value } : null })()`)
  await page(`(() => { const i = document.querySelector('.ddp-iop input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, '80'); i.dispatchEvent(new Event('input', { bubbles: true })) })()`)
  await sleep(300)
  const ov2 = await page(`document.querySelector('.ddp-icmp.ov > .im').style.opacity`)
  await ibar('差异高亮')
  await sleep(300)
  const ov3 = await page(`(() => { const im = document.querySelector('.ddp-icmp.ov > .im'); return { blend: im.style.mixBlendMode, op: im.style.opacity, off: document.querySelector('.ddp-iop input').disabled } })()`)
  await shot('impl-overlay')
  check('和做出来的比：叠加 → 真页面半透明（默认 50%，拖到 80%）；反色 → 差值混合、透明度条停用', ov1 && ov1.op === '0.5' && ov1.range === '50' && ov2 === '0.8' && ov3.blend === 'difference' && ov3.off, JSON.stringify({ ov1, ov2, ov3 }))
  await ibar('差异高亮')
  await ibar('并排')
  await sleep(1500)
  side = await page(`(() => { const s = [...document.querySelectorAll('.ddp-iside')]; return { n: s.length, impl: s[1] ? !!s[1].querySelector('.im iframe') : false, design: s[0] ? !!s[0].querySelector('.ly iframe') : false, gap: s[1] && s[0] ? Math.round(s[1].getBoundingClientRect().left - s[0].getBoundingClientRect().right) : -1 } })()`)
  await shot('impl-side')
  check('和做出来的比：并排 → 左设计稿、右做出来的，中间留空', side.n === 2 && side.impl && side.design && side.gap > 0, JSON.stringify(side))
  await ibar('卷帘')
  await page(`[...document.querySelectorAll('.ddp-ibar .dd-bt')].find((x) => /重新比/.test(x.textContent)).click()`)
  const reSaid = await until(`[...document.querySelectorAll('.ddp-toast')].map((x) => x.textContent).find((x) => /比完了：差异/.test(x)) || ''`, 60000)
  const reTip = await until(`(() => { const s = document.querySelector('.ddp-ibar .ddp-iscore'); return s && /你点的/.test(s.getAttribute('data-tip-d') || '') && s.getAttribute('data-tip-d') })()`, 8000)
  check('和做出来的比：「重新比」→ 照现在的画幅比一次，提示差异，分数记成你点的', !!reSaid && !!reTip, `${reSaid} / ${reTip}`)
  await page(`document.querySelector('.ddp-ibar .ddp-iscore').click()`)
  const shotOk = await until(`(() => { const i = document.querySelector('.ddp-ishot img'); return i && i.complete && i.naturalWidth > 300 && i.naturalWidth })()`, 8000)
  if (shotOk) {
    const wasDark=await page("document.body.hasAttribute('data-ds-dark-theme')")
    await page("document.body.removeAttribute('data-ds-dark-theme')")
    await sleep(250)
    const lightbox=await page("(()=>{const box=document.querySelector('.ddp-ishot'),s=getComputedStyle(box.querySelector('.dd-bt')),r=document.querySelector('.ddp-toast').getBoundingClientRect();return {color:s.color,background:s.backgroundColor,above:box.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))}})()")
    check('浅色灯箱取消清晰且盖住提示条',lightbox.color==='rgb(255, 255, 255)' && lightbox.background!=='rgba(0, 0, 0, 0)' && lightbox.above,JSON.stringify(lightbox))
    await shot('step5-07-大图灯箱', await page(pane))
    await page("document.body.toggleAttribute('data-ds-dark-theme',"+wasDark+")")
  }
  await page("document.querySelector('.ddp-ishot').click()")
  await sleep(200)
  check('和做出来的比：点分数看拼图（设计稿 | 做出来的 | 差异），点一下关掉', !!shotOk && !(await page(`!!document.querySelector('.ddp-ishot')`)), String(shotOk))
  await page(`document.querySelector('.ddp-ibar .ddp-iurl').click()`)
  await until(`!!document.querySelector('.ddp-iform input')`, 3000)
  await page(`(() => { const i = document.querySelector('.ddp-iform input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, 'https://example.com/'); i.dispatchEvent(new Event('input', { bubbles: true })); i.form.requestSubmit() })()`)
  const badSaid = await until(`[...document.querySelectorAll('.ddp-toast')].map((x) => x.textContent).find((x) => /地址不对/.test(x)) || ''`, 8000)
  await page(`document.querySelector('.ddp-iform input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
  await sleep(300)
  const badBack = await page(`({ url: !!document.querySelector('.ddp-ibar .ddp-iurl'), cmp: !!document.querySelector('.ddp-icmp') })`)
  check('和做出来的比：填了外网地址 → 说只认本机的；Esc 收起输入框，还在对比', !!badSaid && badBack.url && badBack.cmp, `${badSaid} / ${JSON.stringify(badBack)}`)
  const bmp = Buffer.alloc(58)
  bmp.write('BM'); bmp.writeUInt32LE(58,2); bmp.writeUInt32LE(54,10); bmp.writeUInt32LE(40,14)
  bmp.writeInt32LE(1,18); bmp.writeInt32LE(1,22); bmp.writeUInt16LE(1,26); bmp.writeUInt16LE(24,28)
  const bmpFile = path.join(work,'display.bmp')
  fs.writeFileSync(bmpFile,bmp)
  const implAddress = async value => {
    await page("document.querySelector('.ddp-ibar .ddp-iurl')?.click()")
    await until("!!document.querySelector('.ddp-iform input')",3000)
    await page(`(() => { const i=document.querySelector('.ddp-iform input'); i.value=${JSON.stringify(value)}; i.form.requestSubmit() })()`)
  }
  await implAddress(bmpFile)
  const bmpShown = await until("document.querySelector('.ddp-icmp .im iframe.cur')?.src.includes('display.bmp')",6000)
  const bmpFrame = bmpShown && (await chrome.cdp('Page.getFrameTree',{},sessionId)).frameTree.childFrames?.find(x => x.frame.url.includes('/display.bmp'))
  let decoded = false
  if (bmpFrame) {
    const {executionContextId} = await chrome.cdp('Page.createIsolatedWorld',{frameId:bmpFrame.frame.id,worldName:'bmp-check'},sessionId)
    const {result} = await chrome.cdp('Runtime.evaluate',{contextId:executionContextId,expression:"document.contentType==='image/bmp' && document.images[0]?.naturalWidth===1",returnByValue:true},sessionId)
    decoded = result.value
  }
  check('右侧比对栏真实解码 BMP', decoded)
  project = path.join(documents, 'deepseek-harness', 'default-workspace', 'display-project')
  fs.mkdirSync(path.join(project,'qml'), { recursive:true })
  fs.writeFileSync(path.join(project,'qml','Main.qml'),'import QtQuick\nWindow { visible: true; function devShow(screen, state) { color = state === "alarm" ? "red" : "green" } }')
  await implAddress(project)
  const prompt = await until("document.querySelector('.ddp-run-sheet')?.innerText",8000)
  check('工程出图弹窗显示目录、命令、运行和取消', prompt?.includes(project) && prompt.includes('qml_shot.py') && prompt.includes('运行') && prompt.includes('取消'), prompt || await page("document.querySelector('.ddp')?.innerText.slice(-500)"))
  if (prompt) {
    await shot('render-confirm',await page(pane))
    await page("document.querySelector('.ddp-run-sheet .ghost').click()")
    check('取消工程出图收起确认框', await until("!document.querySelector('.ddp-run-sheet')",3000))
    if (process.env.DSH_PYSIDE_PYTHON) {
      await implAddress(project)
      await until("!!document.querySelector('.ddp-run-sheet .pri')",5000)
      await page("document.querySelector('.ddp-run-sheet .pri').click()")
      check('同意后生成并显示 QML 截图', await until("document.querySelector('.ddp-icmp .im iframe.cur')?.src.includes('.png')",18000))
    }
  }
  await implAddress(`http://localhost:${IMPL_PORT}/menu.html`)
  await until("!!document.querySelector('.ddp-iurl')",5000)
  // 侧栏 ≤480：对比条一排放得下——「打开」、方式、× 都点得到；差异高亮、重新比这些进「⋯」，菜单不被输入条挡（2.0 发版审查 Astra #1）
  {
    const iroot = "document.querySelector('.ddp-ibar').closest('.ddp')"
    const css0 = await page(iroot + '.style.cssText')
    const ibarOk = async (label, w) => {
      await sleep(450)
      const x = await page(`(() => { const m = document.querySelector('.ddp-ibar'); if (!m) return null
        const mr = m.getBoundingClientRect(), root = m.closest('.ddp').getBoundingClientRect()
        const els = [...m.querySelectorAll('button,input')].filter(b => b.getClientRects().length && !b.closest('.ddp-menu'))
        const bs = els.map(b => { const r = b.getBoundingClientRect(); return { k:(b.className || b.type) + ':' + b.textContent.trim().slice(0, 6), l:r.left, r:r.right, hit:b.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)) } })
        return { l:Math.round(mr.left - root.left), r:Math.round(mr.right - root.left), w:Math.round(root.width), out:bs.filter(b => b.l < mr.left - .5 || b.r > mr.right + .5).map(b => b.k), miss:bs.filter(b => !b.hit).map(b => b.k), n:bs.length, more:!!m.querySelector('.dd-imore') } })()`)
      check(`和做出来的比 ${w}px ${label}：一排放得下、都点得到、不出界`, !!x && x.n >= 2 && !x.out.length && !x.miss.length && x.l >= 0 && x.r <= x.w, JSON.stringify(x))
      return x
    }
    for (const w of [480, 400, 320]) {
      await page(`${iroot}.style.maxWidth = '${w}px'`)
      await until(`${iroot}.clientWidth === ${w}`, 3000)
      await page("document.querySelector('.ddp-ibar .ddp-iurl').click()")
      await until("!!document.querySelector('.ddp-iform input')", 3000)
      await ibarOk('填地址', w)
      await page(`document.querySelector('.ddp-iform input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
      await until("!!document.querySelector('.ddp-ibar .ddp-iurl')", 3000)
      const sp = await ibarOk('卷帘', w)
      check(`和做出来的比 ${w}px：次要的收进「⋯」`, !!sp && sp.more, JSON.stringify(sp))
      await ibar('叠加')
      await ibarOk('叠加', w)
      await page("document.querySelector('.ddp-ibar .dd-imore>.ddp-btn').click()")
      await until("!!document.querySelector('.ddp-ibar .dd-imore .ddp-menu')", 3000)
      await sleep(350)
      const mn = await page(`(() => { const mu = document.querySelector('.ddp-ibar .dd-imore .ddp-menu'), root = mu.closest('.ddp').getBoundingClientRect(), r = mu.getBoundingClientRect()
        const bs = [...mu.querySelectorAll('button')].map(b => { const q = b.getBoundingClientRect(); return { t:b.textContent.trim(), hit:b.contains(document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2)) } })
        return { items:bs.map(b => b.t).join('|'), miss:bs.filter(b => !b.hit).map(b => b.t), inRoot:r.left >= root.left - .5 && r.right <= root.right + .5 && r.top >= root.top } })()`)
      check(`和做出来的比 ${w}px：「⋯」里有差异高亮、重新比，每项点得到`, /差异高亮/.test(mn.items) && /重新比/.test(mn.items) && !mn.miss.length && mn.inRoot, JSON.stringify(mn))
      await page("document.querySelector('.ddp-ibar .dd-imore>.ddp-btn').click()")
      await until("!document.querySelector('.ddp-ibar .dd-imore .ddp-menu')", 3000)
      await ibar('卷帘')
      await shot('impl-narrow-' + w)
    }
    await page(`${iroot}.style.cssText = ${JSON.stringify(css0)}`)
    await sleep(450)
  }
  await page(`document.querySelector('.ddp-ibar .dd-x').click()`)
  await sleep(500)
  const implGone = await page(`({ cmp: !!document.querySelector('.ddp-icmp'), banner: !!document.querySelector('.ddp-ibar'), pick: !!document.querySelector('.ddp-dock button.pick') })`)
  // 「转成代码」面板底下有「和做出来的比」：记着的地址直接打开
  await page(openSheet('转成代码', 'code'))
  // 1.0.2：步骤条只认这次 DSH 里真写好的交接包；只是自己点了「重新比」、没交接过 → 停在第 1 步（和 1.0.1 一样）。走到后面几步的单元测试在 test-client
  const hoStep = await until(`(() => { const ls = [...document.querySelectorAll('.dd-sheet .dd-steps li')]; return ls.length === 3 && ls[0].classList.contains('on') && ls[0].getAttribute('aria-current') === 'step' && !ls[1].classList.contains('done') && !ls[2].classList.contains('on') })()`, 5000)
  check('1.0.2：没交接过、只是比过 → 转成代码的步骤条停在第 1 步', hoStep, await page(`[...document.querySelectorAll('.dd-sheet .dd-steps li')].map((x) => x.className + ':' + x.textContent).join(' | ')`))
  // 步骤条随抽屉先出现，底部操作等 project 请求返回后才挂载。
  const compareReady = await until(`(() => {
    const btn = [...document.querySelectorAll('.dd-sheet[data-sheet="code"] .dd-sf button')].find(b => b.textContent.trim() === '还原度对比')
    if (!btn || btn.disabled) return false
    btn.click()
    return true
  })()`, 10000)
  if (!compareReady) throw new Error('转成代码面板未出现可用的还原度对比按钮')
  const menuBack = await until(`(() => { const f = document.querySelector('.ddp-icmp .im iframe'); return f && f.getAttribute('src') })()`, 10000)
  // 对比开着导出这一屏：导出的就是比的那屏（设计稿那边登记给了右侧栏）
  await sleep(800)
  const pngB = pngs().length
  await page(openSheet('导出', 'export', '/图片/'))
  const exLabel = await page(`(() => { const b = [...document.querySelectorAll('.dd-sheet .dd-opt')].find((x) => x.textContent.trim().endsWith('（无设备框）')); return b ? b.textContent : '' })()`)
  await page(exportJs('img', '/（无设备框）$/'))
  const exSaid = await until(`(document.body.innerText.match(/(已导出|导出失败)[^\\n]*/) || [''])[0]`, 30000)
  check('和做出来的比：对比开着也能导出这一屏（导出面板写的是比的那屏）', /已导出/.test(exSaid || '') && (pngs().length > pngB || pngs().some((f) => Date.now() - fs.statSync(path.join(DESIGN, 'exports', f)).mtimeMs < 30000)) && /菜单|menu/i.test(exLabel), `${exLabel} / ${exSaid}`)
  await page(closeSheet)
  await page(`document.querySelector('.ddp-ibar .dd-x').click()`)
  await sleep(400)
  check('和做出来的比：× 退出 → 回到原来的工具；「转成代码」面板里「和做出来的比」再进来，记着的地址直接打开', !implGone.cmp && !implGone.banner && implGone.pick && !!menuBack, JSON.stringify({ implGone, menuBack }))
  implSrv.close()

  })
  // ⑨z 幻灯片比默认画幅大、meta 没写尺寸（issue #10）：画幅跟页面走，导出不裁。这时是单看模式，同一个组件换到别的设计目录（导出的消息要发对地址）
  await sec('slide-oversize', async () => {
  fs.mkdirSync(DECK, { recursive: true })
  fs.writeFileSync(path.join(DECK, 's1.html'), '<!doctype html><html><head><meta charset="utf-8"><title>第一页</title><meta name="dsh-design" content="slides"><style>body{margin:0}.s{width:1500px;height:800px;background:#123;color:#fff}</style></head><body><div class="s"><h1 style="margin:0">标题</h1></div></body></html>')
  await say('OPEN-DECK 打开幻灯片')
  const deckSize = await until(`(() => { const f = document.querySelector('iframe.ddp-frame.cur[src*="s1.html"]'); return f && f.clientWidth + 'x' + f.clientHeight === '1500x800' && '1500x800' })()`, 30000)
  check('画幅探测：幻灯片写死 1500×800、meta 没写尺寸 → 画幅跟着变', deckSize === '1500x800', await page(`(() => { const f = document.querySelector('iframe.ddp-frame.cur'); return f ? f.src + ' ' + f.clientWidth + 'x' + f.clientHeight : '没有 iframe' })()`))
  await sleep(1500)
  await shot('10-deck')

  })
  // ⑨z2 自定义画幅（#23）：屏名菜单「画幅」一行 → 自定义… 填 1200×700 → 画布照这个；再恢复默认
  await sec('custom-size', async () => {
  // 1.0：画幅 / 多尺寸 / 按画幅显示都在左上项目名 ▾（页面设置）里；画幅是点进去的一层
  const PM = `document.querySelector('.dd-cvbar .dd-proj .dd-pj')`
  pmMain = `(async () => { const b = ${PM}; if (!b) return false; if (b.getAttribute('aria-expanded') !== 'true') { b.click(); await new Promise((r) => setTimeout(r, 200)) } const bk = document.querySelector('.dd-pm .dd-mback'); if (bk) { bk.click(); await new Promise((r) => setTimeout(r, 150)) } const pg = !document.querySelector('.dd-pm [data-setting=kind]') && document.querySelector('.dd-pm [data-setting=page] [role=menuitem]'); if (pg) { pg.click(); await new Promise((r) => setTimeout(r, 150)) } return !!document.querySelector('.dd-pm') })()`
  pmClose = `(() => { const b = ${PM}; if (b && b.getAttribute('aria-expanded') === 'true') b.click() })()`
  menuOpen = `(async () => { if (document.querySelector('.ddp-szrow')) return true; if (!(await ${pmMain})) return false; const it = [...document.querySelectorAll('.dd-pm [role=menuitem]')].find((x) => /^(尺寸|Size)/.test(x.textContent)); if (it) it.click(); await new Promise((r) => setTimeout(r, 150)); return !!document.querySelector('.ddp-szrow') })()`
  const szRow0 = (await page(menuOpen)) && (await page(`document.querySelector('.ddp-szrow').textContent`))
  check('自定义画幅：屏名菜单里有「画幅」一行，显示文件画幅 1500×800，原尺寸格已选中且不标默认', /1500×800/.test(szRow0 || '') && !/默认/.test(szRow0 || '') && await page("document.querySelector('.dd-size-grid [aria-checked=true]')?.dataset.size==='1500x800' && !document.querySelector('.dd-pm .dd-restore-row')"), szRow0)
  // 菜单已开：点「自定义…」、填宽高、（截图）、点「好」
  setCustomSize = async (w, hh, shotName) => {
    await page(`[...document.querySelectorAll('.ddp-szrow button')].find((x) => /自定义/.test(x.textContent)).click()`)
    await sleep(200)
    await page(`(() => { const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; const [w, hh] = document.querySelectorAll('.ddp-szrow input'); set.call(w, '${w}'); w.dispatchEvent(new Event('input', { bubbles: true })); set.call(hh, '${hh}'); hh.dispatchEvent(new Event('input', { bubbles: true })) })()`)
    await sleep(200)
    if (shotName) await shot(shotName)
    await page(`document.querySelector('.ddp-szrow button[type="submit"]').click()`)
  }
  await setCustomSize(1200, 700, '10-deck-size-edit')
  custom = await until(`((f) => f && f.clientWidth === 1200 && f.clientHeight === 700)(document.querySelector('iframe.ddp-frame.cur'))`, 8000)
  check('自定义画幅：填 1200×700 点「好」→ 画布变成 1200×700', !!custom, await page(`((f) => f ? f.clientWidth + 'x' + f.clientHeight : '没有 iframe')(document.querySelector('iframe.ddp-frame.cur'))`))
  await sleep(600)
  await shot('10-deck-size-custom')
  const szRow1 = (await page(menuOpen)) && (await page(`document.querySelector('.ddp-szrow').textContent`))
  check('自定义画幅：菜单里写着 1200×700（自定义），有具体恢复尺寸', /1200×700/.test(szRow1 || '') && /自定义/.test(szRow1 || '') && await page("document.querySelectorAll('.dd-pm .dd-restore-row').length===1 && document.querySelector('.dd-pm .dd-restore-row').textContent==='恢复为 1500 × 800' && !document.querySelector('.ddp-szrow .dd-restore-one')"), szRow1)
  await shot('10-deck-size-menu')
  await page(`[...document.querySelectorAll('.dd-pm .dd-restore-row')].find((x) => /恢复为/.test(x.textContent)).click()`)
  back = await until(`((f) => f && f.clientWidth === 1500 && f.clientHeight === 800)(document.querySelector('iframe.ddp-frame.cur'))`, 8000)
  check('自定义画幅：恢复默认 → 回到 1500×800', !!back, await page(`((f) => f ? f.clientWidth + 'x' + f.clientHeight : '没有 iframe')(document.querySelector('iframe.ddp-frame.cur'))`))
  await sleep(600)

  })
  // ⑨z3 嵌入式常用尺寸：类型换成「嵌入式屏幕」→ 尺寸页列常用屏（带寸数）、「横竖对调」、小屏 160×80 / 自定义 128×64 都照着显示；再换回幻灯片
  await sec('embedded', async () => {
  const embFr = `((f) => f ? f.clientWidth + 'x' + f.clientHeight : '没有 iframe')(document.querySelector('iframe.ddp-frame.cur'))`
  const pickKind = async (label) => {
    await page(pmMain)
    await page(`[...document.querySelectorAll('.dd-pm [role=menuitem]')].find((x) => /^(类型|Type)/.test(x.textContent)).click()`)
    await sleep(150)
    const option = `[...document.querySelectorAll('.dd-pm [role=menuitemradio]')].find(x => x.textContent.includes(${JSON.stringify(label)}))`
    if (!await page('!!(' + option + ')')) await page("[...document.querySelectorAll('.dd-pm button')].find(b => b.textContent === '更多类型')?.click()")
    await until('!!(' + option + ')', 3000)
    await page('(' + option + ').click()')
  }
  await pickKind('嵌入式屏幕')
  const emb0 = await until(`((f) => f && f.clientWidth === 800 && f.clientHeight === 480)(document.querySelector('iframe.ddp-frame.cur'))`, 8000)
  check('嵌入式常用尺寸：类型换成嵌入式 → 800×480', !!emb0, await page(embFr))
  await sleep(400)
  const embMenu = (await page(menuOpen)) && (await page(`document.querySelector('.dd-pm').innerText`))
  check('嵌入式常用尺寸：尺寸页有「横竖对调 480 × 800」、常用屏带寸数（4.3 寸、0.96 寸），800×480 保留寸数', /横竖对调/.test(embMenu || '') && /480 × 800/.test(embMenu || '') && /4\.3 寸\s*480×272/.test(embMenu || '') && /0\.96 寸\s*160×80/.test(embMenu || '') && /5 寸\s*800×480/.test(embMenu || '') && !/800×480 · 默认/.test(embMenu || ''), embMenu)
  check('画布画幅菜单的尺寸格同宽同高', await equalSizeCells('.dd-pm .dd-size-grid'))
  await shot('10-emb-size-menu')
  await page(`[...document.querySelectorAll('.dd-pm [role=menuitem]')].find((x) => /横竖对调/.test(x.textContent)).click()`)
  const rot = await until(`((f) => f && f.clientWidth === 480 && f.clientHeight === 800)(document.querySelector('iframe.ddp-frame.cur'))`, 8000)
  check('嵌入式常用尺寸：点「横竖对调」→ 竖屏 480×800', !!rot, await page(embFr))
  await sleep(400)
  await page(menuOpen)
  await page(`[...document.querySelectorAll('.dd-pm [role=menuitemradio]')].find((x) => x.dataset.size === "160x80").click()`)
  const tiny = await until(`((f) => f && f.clientWidth === 160 && f.clientHeight === 80)(document.querySelector('iframe.ddp-frame.cur'))`, 8000)
  check('嵌入式常用尺寸：点 0.96 寸 160×80 → 画布 160×80', !!tiny, await page(embFr))
  await sleep(400)
  await page(menuOpen)
  await setCustomSize(128, 64)
  const oled = await until(`((f) => f && f.clientWidth === 128 && f.clientHeight === 64)(document.querySelector('iframe.ddp-frame.cur'))`, 8000)
  check('嵌入式常用尺寸：自定义 128×64（两位数也能填）→ 画布 128×64', !!oled, await page(embFr))
  await sleep(400)
  await page(menuOpen)
  await page(`[...document.querySelectorAll('.dd-pm .dd-restore-row')].find((x) => /恢复为/.test(x.textContent)).click()`)
  await sleep(300)
  await pickKind('幻灯片')
  const deckBack = await until(`((f) => f && f.clientWidth === 1500 && f.clientHeight === 800)(document.querySelector('iframe.ddp-frame.cur'))`, 8000)
  check('嵌入式常用尺寸：恢复默认、换回幻灯片 → 回到 1500×800', !!deckBack, await page(embFr))
  await page(pmClose)
  await sleep(600)
  const deckCmd = await page(palJs('导出 PDF'))
  check('命令面板：打「导出 PDF」回车 → 第一条就是「导出 PDF」', deckCmd === '导出 PDF', String(deckCmd))
  const deckEnd = Date.now() + 60000
  const deckPdf = () => { const d = path.join(DECK, 'exports'); const f = fs.existsSync(d) && fs.readdirSync(d).find((x) => x.endsWith('.pdf')); return f ? path.join(d, f) : '' }
  const deckToasts = new Set()
  while (Date.now() < deckEnd && !deckPdf()) { deckToasts.add(await page(`(document.querySelector('.ddp-toast') || {}).innerText || ''`).catch(() => '')); await sleep(500) }
  box = deckPdf() ? /\/MediaBox \[\s*0 0 ([\d.]+) ([\d.]+)/.exec(fs.readFileSync(deckPdf(), 'latin1')) : null
  check('画幅探测：导出的 PDF 比例是页面的（没被默认画幅裁掉）', box && Math.abs(box[1] / box[2] - 1500 / 800) < 0.01, box ? box.slice(1).join('x') : `没有 PDF；提示 ${[...deckToasts].join(' / ')}；work ${fs.readdirSync(path.join(tmp, 'work'), { recursive: true }).filter((x) => /deck|pdf$/.test(x)).join(' ')}`)

  })
  // ⑨za 导出选项和预检（issue #10）：单看模式也要导出所有屏；有内容会被裁先给看清单；版面、拼版传到文件里
  await sec('export-precheck', async () => {
  fs.writeFileSync(path.join(DECK, 's2.html'), '<!doctype html><html><head><meta charset="utf-8"><title>第二页</title><meta name="dsh-design" content="slides"><style>body{margin:0}.s{width:1500px;height:800px;background:#345;color:#fff}</style></head><body><div class="s"><a href="#">占位</a> <a href="nope.html">没这页</a> <a href="s1.html">回去</a></div></body></html>')
  fs.writeFileSync(path.join(DECK, 's3.html'), '<!doctype html><html><head><meta charset="utf-8"><title>第三页</title><meta name="dsh-design" content="slides"><style>body{margin:0}.s{width:1500px;height:800px}</style></head><body><div class="s" style="background:#567"></div><div class="s" style="background:#789"></div></body></html>')
  pdfsNow = () => fs.readdirSync(path.join(DECK, 'exports')).filter((x) => x.endsWith('.pdf'))
  // 命令面板里「导出 PDF」：和原来菜单里直接点一样，先预检（有会被裁的先打开导出面板给看清单，同样的结果只拦一次）
  openExport = async () => { await page(palJs('导出 PDF')) }
  await sleep(3500) // 等新文件进屏列表
  await page(`[...document.querySelectorAll('.ddp-stage button, .ddp-stage [role=button]')].find((x) => x.textContent.trim() === '单页查看').click()`)
  check('预检：切到单看，只挂着一屏', !!(await until(`document.querySelectorAll('iframe.ddp-frame.cur').length === 1`, 8000)), await page(`document.querySelectorAll('iframe.ddp-frame.cur').length`))
  // issue #14：导航里的「画布」排在「首页」后面，单看时点一下就回画布
  const navOrder = await page(`[...document.querySelectorAll('.dd-nav .dd-navt')].map((b) => b.textContent.trim()).join()`)
  await page(`document.querySelector('.dd-cvbar .dd-cv').click()`)
  const backCanvas = await until(`document.querySelectorAll('iframe.ddp-frame.cur').length >= 3 && document.querySelector('.dd-cvbar .dd-cv').classList.contains('on')`, 8000)
  check('导航：「画布」在「首页」后面，单看时点一下回画布', /^首页,画布/.test(navOrder) && !!backCanvas, navOrder)
  await page(`[...document.querySelectorAll('.ddp-stage button, .ddp-stage [role=button]')].find((x) => x.textContent.trim() === '单页查看').click()`)
  await until(`document.querySelectorAll('iframe.ddp-frame.cur').length === 1`, 8000)
  const pdfBefore = pdfsNow().length
  await openExport()
  const xoOpened = await until(`((el) => el && /超出页面尺寸/.test(el.innerText) && /链接/.test(el.innerText))(document.querySelector('.ddp-xo'))`, 30000)
  check('预检：有内容会被裁，先给看清单，不直接导出', !!xoOpened && pdfsNow().length === pdfBefore, await page(`(document.querySelector('.ddp-xo') || {}).innerText || '没有面板'`))
  await until(`!document.querySelector('.ddp-ghost')`, 15000)
  const xoText = await page(`document.querySelector('.ddp-xo').innerText`)
  check('预检：比画幅大 1 屏、死链接 2 个（href="#" 和指向不存在的文件）', /1 个页面超出页面尺寸/.test(xoText) && /2 个链接/.test(xoText), xoText)
  await shot('10-export-options')
  await page(`(() => { const b = (t) => [...document.querySelectorAll('.ddp-xo .dd-chip, .ddp-xo .dd-seg > button')].find((x) => x.textContent === t).click(); b('16:9') })()`)
  await sleep(100)
  await page(`[...document.querySelectorAll('.ddp-xo .dd-chip, .ddp-xo .dd-seg > button')].find((x) => x.textContent === '每页 2 屏').click()`)
  await sleep(100)
  await page(`document.querySelector('.ddp-xo .dd-sf .dd-bt.pri').click()`)
  const optEnd = Date.now() + 60000
  while (Date.now() < optEnd && pdfsNow().length === pdfBefore) await sleep(400)
  const optFile = pdfsNow().map((x) => path.join(DECK, 'exports', x)).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0]
  const optText = pdfsNow().length > pdfBefore ? fs.readFileSync(optFile, 'latin1') : ''
  check('导出选项：单看模式三屏都导出，16:9、每页 2 屏 → 两页', (optText.match(/\/MediaBox \[0 0 960 540\]/g) || []).length === 2 && (optText.match(/\/Subtype \/Image/g) || []).length === 3, optText ? (optText.match(/\/MediaBox[^\]]*\]/g) || []).join() : '没有新 PDF')
  await until(`!document.querySelector('.ddp-ghost')`, 15000)
  await page(closeSheet)
  await sleep(200)
  const pdfSecond = pdfsNow().length
  await openExport()
  const secondEnd = Date.now() + 60000
  while (Date.now() < secondEnd && pdfsNow().length === pdfSecond) await sleep(400)
  check('预检：同样的结果只拦一次，再点直接导出', pdfsNow().length === pdfSecond + 1 && !(await page(`!!document.querySelector('.ddp-xo')`)))

  })
  // ⑨zb 「按内容改画幅」：meta 写小了的页面，预检给按钮，点了画幅跟内容走
  await sec('fit-content', async () => {
  fs.writeFileSync(path.join(DECK, 's1.html'), fs.readFileSync(path.join(DECK, 's1.html'), 'utf8').replace('content="slides"', 'content="slides 1280x720"'))
  const shrunk = await until(`((f) => f && f.clientWidth === 1280)(document.querySelector('iframe.ddp-frame.cur'))`, 15000)
  await openExport()
  const fitBtn = await until(`[...document.querySelectorAll('.ddp-xo .dd-xbt')].some((b) => b.textContent.includes('1500 × 800'))`, 30000)
  check('按内容改画幅：meta 写小了，预检给出按钮', !!shrunk && !!fitBtn, await page(`(document.querySelector('.ddp-xo') || {}).innerText || '没有面板'`))
  await page(`[...document.querySelectorAll('.ddp-xo .dd-xbt')].find((b) => b.textContent.includes('1500 × 800')).click()`)
  check('按内容改画幅：点了画幅变成内容的大小', !!(await until(`((f) => f && f.clientWidth === 1500 && f.clientHeight === 800)(document.querySelector('iframe.ddp-frame.cur'))`, 10000)), await page(`((f) => f ? f.clientWidth + 'x' + f.clientHeight : '')(document.querySelector('iframe.ddp-frame.cur'))`))
  await page(closeSheet)

  })
  // ⑨zc 整页截图：根元素写了 height:100%，底下的内容也要截得到
  await sec('fullpage-shot', async () => {
  fs.writeFileSync(path.join(DECK, 's1.html'), '<!doctype html><html><head><meta charset="utf-8"><title>第一页</title><meta name="dsh-design" content="slides 1500x800"><style>html,body{height:100%;margin:0}.a{height:800px;background:#123}.b{height:300px;background:#f00}</style></head><body><div class="a"></div><div class="b"></div></body></html>')
  await sleep(2500) // 等热更新换上新页面
  await page(openSheet('导出', 'export', '/PDF/'))
  await until(`!!document.querySelector('.ddp-xo')`, 8000)
  await page(`[...document.querySelectorAll('.ddp-xo .dd-chip, .ddp-xo .dd-seg > button')].find((x) => x.textContent === '完整长页').click()`)
  await sleep(100)
  await page(`[...document.querySelectorAll('.ddp-xo .dd-chip, .ddp-xo .dd-seg > button')].find((x) => x.textContent === '跟随页面尺寸').click()`)
  await sleep(100)
  await page(`[...document.querySelectorAll('.ddp-xo .dd-chip, .ddp-xo .dd-seg > button')].find((x) => x.textContent === '每页 1 屏').click()`)
  await sleep(100)
  const fullBefore = pdfsNow().length
  await page(`document.querySelector('.ddp-xo .dd-sf .dd-bt.pri').click()`)
  const fullEnd = Date.now() + 60000
  while (Date.now() < fullEnd && pdfsNow().length === fullBefore) await sleep(400)
  const fullFile = pdfsNow().map((x) => path.join(DECK, 'exports', x)).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0]
  const fullBuf = pdfsNow().length > fullBefore ? fs.readFileSync(fullFile) : Buffer.alloc(0)
  const fullHead = /\/Subtype \/Image \/Width (\d+) \/Height (\d+)[^>]*\/Length (\d+) >>\nstream\n/.exec(fullBuf.toString('latin1'))
  const rootPx = fullHead ? await page(`new Promise((done) => { const img = new Image(); img.onload = () => { const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; const x = c.getContext('2d'); x.drawImage(img, 0, 0); const d = x.getImageData(10, img.height - 10, 1, 1).data; done([img.width, img.height, d[0] > 200 && d[1] < 60 && d[2] < 60].join()) }; img.onerror = () => done('图坏了'); img.src = 'data:image/jpeg;base64,${fullBuf.subarray(fullHead.index + fullHead[0].length, fullHead.index + fullHead[0].length + +fullHead[3]).toString('base64')}' })`) : '没有图'
  await page(closeSheet)
  check('整页截图：根元素写了 height:100% 也截得到底下', /^3000,22\d\d,true$/.test(String(rootPx)), String(rootPx))

  })
  // ⑨zd 导出哪些：挑几屏（默认勾上正在看的那屏）再勾一屏 → PDF 只有这两页；底栏写着「PDF，2 页」
  await sec('export-pick', async () => {
  await page(openSheet('导出', 'export', '/PDF/'))
  await until(`!!document.querySelector('.ddp-xo .dd-rc')`, 8000)
  await page(`[...document.querySelectorAll('.ddp-xo .dd-rc > button')].find((b) => /挑几屏/.test(b.textContent)).click()`)
  await sleep(150)
  const scPk = await page(`[...document.querySelectorAll('.ddp-xo .dd-pk > button')].map((b) => b.getAttribute('aria-checked')).join()`)
  await page(`[...document.querySelectorAll('.ddp-xo .dd-pk > button')].find((b) => b.getAttribute('aria-checked') === 'false').click()`)
  await sleep(150)
  const scSum = await page(`document.querySelector('.ddp-xo .dd-sf .note').textContent`)
  const scopeBefore = pdfsNow().length
  await page(`document.querySelector('.ddp-xo .dd-sf .dd-bt.pri').click()`)
  const scopeEnd = Date.now() + 60000
  while (Date.now() < scopeEnd && pdfsNow().length === scopeBefore) await sleep(400)
  const scopeFile = pdfsNow().map((x) => path.join(DECK, 'exports', x)).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0]
  const scopeText = pdfsNow().length > scopeBefore ? fs.readFileSync(scopeFile, 'latin1') : ''
  await page(`[...document.querySelectorAll('.ddp-xo .dd-rc > button')].find((b) => /全部/.test(b.textContent)).click()`)
  await page(closeSheet)
  check('导出哪些：挑几屏默认勾上正在看的，再勾一屏 → PDF 两页、底栏写「PDF，2 页」', (scPk.match(/true/g) || []).length === 1 && /^PDF，2 页/.test(scSum) && (scopeText.match(/\/Subtype \/Image/g) || []).length === 2, `${scPk} / ${scSum} / ${(scopeText.match(/\/Subtype \/Image/g) || []).length}`)

  })
  // ⑨zd 图表（思维导图）：画幅按 meta；导出没有「整页长图」，纯画面是两倍清晰的 PNG；meta 不写尺寸、图比默认画幅大 → 画幅跟着图长
  await sec('mindmap', async () => {
  fs.mkdirSync(DIAG, { recursive: true })
  for (const f of ['tokens.css', 'diagram.css']) fs.copyFileSync(path.join(ROOT, 'skills', 'ui-design', f), path.join(DIAG, f))
  const MAP = fs.readFileSync(path.join(ROOT, 'test', 'fixtures', 'diagram', 'mindmap.html'), 'utf8')
  fs.writeFileSync(path.join(DIAG, 'map.html'), MAP)
  await say('OPEN-DIAGRAM 打开思维导图')
  const dgSize = await until(`((f) => f && f.clientWidth + 'x' + f.clientHeight === '1600x1000')(document.querySelector('iframe.ddp-frame.cur[src*="map.html"]'))`, 30000)
  check('图表：画幅按 meta（1600×1000）', !!dgSize, await page(`((f) => f ? f.src + ' ' + f.clientWidth + 'x' + f.clientHeight : '没有 iframe')(document.querySelector('iframe.ddp-frame.cur'))`))
  await sleep(1500)
  await shot('10-diagram')
  await page(openSheet('导出', 'export', '/图片/'))
  const dgMenu = await page(`[...document.querySelectorAll('.dd-sheet .dd-opt')].map((x) => x.textContent).join(' | ')`)
  check('图表：导出图片的样式有「纯画面」、没有「整页长图」', /无设备框/.test(dgMenu) && !/整页长图/.test(dgMenu), dgMenu)
  await page("window.__imageCopies = 0; window.__savedWrite = navigator.clipboard.write; navigator.clipboard.write = async () => { window.__imageCopies++ }")
  await page(exportJs('img', '/无设备框/'))
  const dgPng = () => { const d = path.join(DIAG, 'exports'); const f = fs.existsSync(d) && fs.readdirSync(d).find((x) => x.endsWith('.png')); return f ? path.join(d, f) : '' }
  const dgEnd = Date.now() + 60000
  while (Date.now() < dgEnd && !dgPng()) await sleep(400)
  await sleep(500)
  const dgBuf = dgPng() ? fs.readFileSync(dgPng()) : Buffer.alloc(0)
  const copyBtn = "[...document.querySelectorAll('.dd-msg button')].find(b => b.textContent === '复制图片')"
  check('导出 PNG 不改剪贴板，显示文件和复制图片均可主动选择', await until(`!!(${copyBtn}) && window.__imageCopies === 0 && document.querySelector('.dd-msg')?.innerText.includes('显示')`, 3000))
  await shot('batch1-image-result', await page(pane))
  await page(`(${copyBtn})?.click()`)
  check('点击复制图片后只写一次剪贴板', await until("window.__imageCopies === 1",2000))
  await page("navigator.clipboard.write = window.__savedWrite")
  const dgWH = dgBuf.length > 24 ? [dgBuf.readUInt32BE(16), dgBuf.readUInt32BE(20)] : []
  if (dgBuf.length) fs.copyFileSync(dgPng(), path.join(SHOTS, '10-diagram-export.png')) // 连线（伪元素画的）有没有画进去，看这张
  check('图表：纯画面导出 PNG，两倍清晰、比例对（3200×2000）', dgWH.join('x') === '3200x2000', dgWH.join('x') || '没有 PNG')
  const WIDE = MAP.replace('content="diagram 1600x1000"', 'content="diagram"').replace('</head>', '<style>.mm .mm-side, .mm .mm-side ul { --gx: 150px !important }</style></head>')
  fs.writeFileSync(path.join(DIAG, 'map.html'), WIDE)
  const dgWide = await until(`((f) => f && f.clientWidth > 1700 && f.clientWidth + 'x' + f.clientHeight)(document.querySelector('iframe.ddp-frame.cur[src*="map.html"]'))`, 20000)
  check('图表：meta 不写尺寸、图比 1600 宽 → 画幅跟着图变宽', !!dgWide, await page(`((f) => f ? f.clientWidth + 'x' + f.clientHeight : '没有 iframe')(document.querySelector('iframe.ddp-frame.cur'))`))
  await shot('10-diagram-wide')

  })
  // ⑨ze 网页铺满单看、右边开着面板（issue #22）：页面按原来的宽度定住、整体缩到面板左边——不重排，贴右边的内容也不被面板挡住
  await sec('web-panel', async () => {
  fs.mkdirSync(WEBD, { recursive: true })
  const webHtml = (h1) => `<!doctype html><html><head><meta charset="utf-8"><title>首页</title><meta name="dsh-design" content="web"><style>body{margin:0;font:16px sans-serif}.r{position:absolute;right:0;top:0;width:200px;height:120px;background:#c33}.tall{height:3000px}</style></head><body><h1>${h1}</h1><div class="r">贴右边</div><div class="tall"></div></body></html>`
  fs.writeFileSync(path.join(WEBD, 'index.html'), webHtml('网页'))
  await say('OPEN-WEB 打开网页')
  webCur = `document.querySelector('iframe.ddp-frame.cur[src*="index.html"]')`
  await until(`!!${webCur}`, 30000)
  await sleep(1000)
  await inPage(webCur, 'scrollTo(0, 900), scrollY')
  const webW0 = await page(`${webCur}.clientWidth`), webH0 = await page(`${webCur}.clientHeight`)
  await page(`document.querySelector('.ddp-dock button[data-tip="整套主题"]').click()`)
  await until(`!!document.querySelector('.ddp-look')`, 5000)
  await sleep(800) // 面板淡入、缩放过渡
  // 1.0：宽过 1000 面板是右边一张（页面定住宽高、缩到它左边）；窄栏是底下的抽屉（宽度不变、页面在抽屉上面）
  const webGeo = await page(`(() => { const f = ${webCur}, r = f.getBoundingClientRect(), s = document.querySelector('.dd-sheet'), p = s.getBoundingClientRect(); return { w: f.clientWidth, h: f.clientHeight, right: Math.round(r.right), bottom: Math.round(r.bottom), panel: Math.round(p.left), top: Math.round(p.top), wide: s.classList.contains('wide') } })()`)
  const webY = await inPage(webCur, 'scrollY')
  check('网页铺满单看、右边开着面板（#22）：页面宽高不变（不重排）、滚动位置不丢，整个在面板左边（不被挡）', webGeo.w === webW0 && webY === 900 && (webGeo.wide ? webGeo.h === webH0 && webGeo.right <= webGeo.panel : webGeo.bottom <= webGeo.top + 1), JSON.stringify({ webW0, webH0, webY, ...webGeo }))
  await shot('10-web-panel')
  await page(`document.querySelector('.ddp-dock button[data-tip="整套主题"]').click()`)
  await sleep(300)
  // 对比（#22）：开版本面板、点上一版、对比；版本面板开 / 关时页面宽高一样，开着时整个在面板左边
  await page(`document.querySelector('.ddp-isl.dd-mini').click()`)
  const webVers = await until(`document.querySelectorAll('.ddp-hist .dd-vc').length >= 2 && document.querySelectorAll('.ddp-hist .dd-vc').length`, 8000)
  // 点上一版对比：版本记在这个会话最早那套设计上，上一版里没有这一屏（左边是「这一版里没有」）；右边是现在的网页，量它
  await page(`document.querySelectorAll('.ddp-hist .dd-vc')[1].click()`)
  await until(`!!(${VERDOCK} && ${VERDOCK}.querySelector('.dd-bt.ghost'))`, 8000)
  await page(`${VERDOCK}.querySelector('.dd-bt.ghost').click()`)
  await until(`document.querySelectorAll('.ddp-cmp iframe').length >= 1`, 8000)
  await sleep(800)
  const cmpGeo = () => page(`(() => { const fr = [...document.querySelectorAll('.ddp-cmp iframe')], c = document.querySelector('.ddp-cmp'), p = document.querySelector('.dd-sheet'); return { n: fr.length, w: fr.map((f) => f.clientWidth), h: fr.map((f) => f.clientHeight), right: c ? Math.round(c.getBoundingClientRect().right) : null, bottom: fr.length ? Math.round(Math.max(...fr.map((f) => f.getBoundingClientRect().bottom))) : null, panel: p ? Math.round(p.getBoundingClientRect().left) : null, top: p ? Math.round(p.getBoundingClientRect().top) : null, wide: !!p && p.classList.contains('wide') } })()`)
  const cmpOn = await cmpGeo()
  await shot('10-web-compare')
  await page(closeSheet)
  await sleep(800)
  const cmpOff = await cmpGeo()
  check('网页对比、开着版本面板（#22）：页面宽高和不开面板时一样（不重排），整个在面板左边', !!webVers && cmpOn.n >= 1 && cmpOff.n === cmpOn.n && cmpOff.panel === null && JSON.stringify(cmpOn.w) === JSON.stringify(cmpOff.w) && (cmpOn.wide ? JSON.stringify(cmpOn.h) === JSON.stringify(cmpOff.h) && cmpOn.right <= cmpOn.panel : cmpOn.bottom <= cmpOn.top + 1), JSON.stringify({ webVers, cmpOn, cmpOff }))
  await page(`${VERDOCK}.querySelector('.dd-x').click()`)
  await sleep(300)

  })
  // ⑨zf 自定义画幅 + 多尺寸（#23）：网页自定义成 1000×700 → 多尺寸并排的手机 / 平板 / 电脑后面多一档「自定义 1000」；关掉、恢复默认
  await sec('multi-size', async () => {
  // 先在菜单里把「按画幅显示」关掉（铺满）：填了画幅要自动换回按画幅显示，单看就是 1000×700
  const fitItem = `[...document.querySelectorAll('.ddp-menu [role=menuitemcheckbox]')].find((x) => /按尺寸/.test(x.textContent))`
  await page(pmMain)
  if (await page(`${fitItem}.getAttribute('aria-checked') === 'true'`)) { await page(`${fitItem}.click()`); await page(`document.querySelector('.dd-device-actions button:last-child').click()`); await sleep(300) }
  await page(pmMain)
  const fillOff = await page(`${fitItem}.getAttribute('aria-checked')`)
  await page(menuOpen)
  await setCustomSize(1000, 700)
  const webSized = await until(`((f) => f && f.clientWidth === 1000 && f.clientHeight === 700)(${webCur})`, 8000)
  await page(pmMain)
  const fitOn = await page(`${fitItem}.getAttribute('aria-checked')`)
  await page(pmClose)
  const fitStored = await page(`localStorage.getItem('ddp-fit-for') || ''`)
  check('自定义画幅（#23）：网页之前切成铺满，填 1000×700 → 换回按画幅显示，单看就是 1000×700（记在本机，重开也在）', fillOff === 'false' && !!webSized && fitOn === 'true' && /"1000x700"/.test(fitStored), JSON.stringify({ fillOff, fitOn, fitStored, frame: await page(`((f) => f ? f.clientWidth + 'x' + f.clientHeight : '没有 iframe')(${webCur})`) }))
  await sleep(500)
  await page(pmMain)
  await page(`document.querySelector('.dd-pm [role=menuitemcheckbox]').click()`)
  await page(`document.querySelector('.dd-device-actions button:last-child').click()`)
  await page(pmClose)
  const multiLabs = await until(`((ls) => ls.length >= 4 && ls.join('|'))([...document.querySelectorAll('.ddp-cell .ddp-lab')].map((x) => x.textContent.trim()))`, 10000)
  // 标签先出来、iframe 晚一点才挂上：等到那一档的 iframe 量得到
  const frs = `[...document.querySelectorAll('.ddp-cell iframe')].map((f) => f.clientWidth + 'x' + f.clientHeight).join(' ')`
  const multiFr = (await until(`((s) => /\\b1000x700\\b/.test(s) && s)(${frs})`, 10000)) || (await page(frs))
  check('多尺寸（#23）：自定义了 1000×700 → 并排多出一档「自定义 1000」，那块就是 1000×700', /自定义 1000/.test(multiLabs || '') && /\b1000x700\b/.test(multiFr || ''), `${multiLabs} / ${multiFr}`)
  await sleep(800)
  await shot('10-web-sizes-custom')
  await page(pmMain)
  await page(`document.querySelector('.dd-pm [role=menuitemcheckbox]').click()`)
  await page(`document.querySelector('.dd-device-actions button:last-child').click()`)
  await sleep(300)
  await page(menuOpen)
  await page(`[...document.querySelectorAll('.dd-pm .dd-restore-row')].find((x) => /恢复为/.test(x.textContent)).click()`)
  await sleep(500)
  check('多尺寸（#23）：恢复文件尺寸后菜单只留自定义入口', await until(`(async () => { await ${menuOpen}; const r = document.querySelector('.ddp-szrow'); return !!r && !/默认|恢复为/.test(r.innerText) && !document.querySelector('.dd-pm .dd-restore-row') && r.querySelector('button')?.textContent.includes('自定义') })()`, 5000))
  await page(pmClose)
  await sleep(300)
  // 恢复默认：回到之前选的铺满（不改记住的偏好；后面的拖放也要单页铺满）
  await page(pmMain)
  const fitBack = await page(`${fitItem}.getAttribute('aria-checked')`)
  await page(pmClose)
  const webFill = await page(`((f) => f && f.clientWidth !== 1000 && f.clientWidth !== 1440)(${webCur})`)
  const fitLeft = await page(`localStorage.getItem('ddp-fit-for') || ''`)
  check('自定义画幅（#23）：恢复默认 → 网页回到铺满（不改记住的「按画幅显示」），本机记的也清掉', fitBack === 'false' && !!webFill && !/1000x700/.test(fitLeft), JSON.stringify({ fitBack, fitLeft, frame: await page(`((f) => f ? f.clientWidth + 'x' + f.clientHeight : '没有 iframe')(${webCur})`) }))
  await sleep(300)

  })
  // ⑨zg 分享到设计市场（gallery PR #33）：表单多了分类（必选 1–2 个，从市场词表里选）、标签（可选）、设计里的文字；没选分类点不了「检查」
  await sec('share-market', async () => {
  await page("document.querySelector('.dd-nav [data-tab=assets]').click()")
  await tabClick('.dd-nav', '我的')
  await tabClick('.ddp-mineseg', '设计')
  await until("!!document.querySelector('.ddp-work.cur .dd-wkm>button')", 6000)
  await page("document.querySelector('.ddp-work.cur .dd-wkm>button').click()")
  await page("[...document.querySelectorAll('.ddp-work.cur [role=menuitem]')].find(b => b.textContent === '投稿到市场').click()")
  await until(`document.querySelectorAll('.ddp-share .chips[aria-label^="分类"] button').length`, 10000)
  // 分类先只露几个，点「全部 N」展开
  await page(`(() => { const m = document.querySelector('.ddp-share .chips[aria-label^="分类"] .more'); if (m) m.click() })()`)
  await sleep(200)
  const shChips = await page(`document.querySelectorAll('.ddp-share .chips[aria-label^="分类"] button:not(.more)').length`)
  await page(`(() => { const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; const ins = document.querySelectorAll('.ddp-share input.who'); for (const [i, v] of [[0, '街角网页'], [1, '一屏的街角小店网页']]) { set.call(ins[i], v); ins[i].dispatchEvent(new Event('input', { bubbles: true })) } ; for (const c of document.querySelectorAll('.ddp-share .agree input')) if (!c.checked) c.click() })()`)
  await sleep(300)
  const shGo = `document.querySelector('.ddp-share footer .go')`
  await page(`${shGo}.click()`)
  const shOff = await until(`document.activeElement.matches('.ddp-share .chips[aria-invalid=true] button') && ${shGo}.textContent === '检查并打包'`, 2000)
  await shot('batch1-submit-required', await page(pane))
  await page(`document.querySelector('.ddp-share .chips[aria-label^="分类"] button').click()`)
  await page(`[...document.querySelectorAll('.ddp-share .chips[aria-label^="标签"] button')].slice(0, 2).forEach((b) => b.click())`)
  await sleep(300)
  const shOn = await page(`!${shGo}.disabled`)
  const shPicked = await page(`({ c: document.querySelectorAll('.ddp-share .chips[aria-label^="分类"] button.on').length, t: document.querySelectorAll('.ddp-share .chips[aria-label^="标签"] button.on').length, lang: (document.querySelector('.ddp-share [role=radiogroup] [aria-checked=true]') || {}).textContent })`)
  check('分享到设计市场（gallery PR #33）：表单有分类 / 标签 / 设计里的文字；缺分类时定位到分类，选好后可打包', shChips >= 10 && shOff === true && shOn === true && shPicked.c === 1 && shPicked.t === 2 && shPicked.lang === '中文', JSON.stringify({ shChips, shOff, shOn, shPicked }))
  await page(`document.querySelector('.ddp-share .chips[aria-label^="分类"]').scrollIntoView({ block: 'center' })`)
  await sleep(300)
  await shot('10-share-form')
  await page("(" + (() => {
    const send = window.fetch
    window.__receiptCalls = []
    window.__restoreReceipt = () => { window.fetch = send }
    window.fetch = (url, init) => {
      const route = new URL(typeof url === 'string' ? url : url.url, location.href).pathname.split('/').pop()
      const response = (body, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }))
      if (route === 'ghauth') return response({ ready: true, login: 'studio-test' })
      const body = init?.body && typeof init.body === 'string' ? JSON.parse(init.body) : {}
      if (route === 'pack' && body.share) return response({ ok: true, path: '/fixture/coffee.zip', share: { title: '街角网页', manualRef: 'local-ref', license: 'CC0-1.0' } })
      if (route === 'submit') {
        window.__receiptCalls.push(body)
        const progress = { login: 'studio-test', stage: 'uploaded', canWithdraw: true, repo: 'studio-test/gallery', branch: 'submission-test', branchUrl: 'https://example.test/branch', zipUrl: 'https://example.test/zip' }
        if (body.op === 'withdraw') return response({ ok: true, progress: { ...progress, canWithdraw: false, stage: 'withdrawn' } })
        if (body.op === 'verify') return response({ ok: true, issue: { number: 81, url: 'https://example.test/issues/81', state: 'open' } })
        return response({ error: 'net', progress }, 502)
      }
      return send.call(window, url, init)
    }
  }).toString() + ')()')
  try {
    const action = async label => {
      const button = "[...document.querySelectorAll('.ddp-share button')].find(b => b.textContent === " + JSON.stringify(label) + " && !b.disabled)"
      if (!await until("!!(" + button + ")", 3000)) throw new Error('投稿缺少按钮 ' + label)
      await page("(" + button + ").click()")
    }
    await page(shGo + '.click()')
    await until(shGo + "?.textContent === '一键投稿'", 3000)
    await page(shGo + '.click()')
    const partial = await until("document.querySelector('.ddp-share a[href=\"https://example.test/branch\"]')?.textContent.includes('submission-test')", 3000)
    check('投稿分支回执占整行，操作按钮有间隔', await page("(()=>{const box=document.querySelector('.dd-receipt');return !!box && Math.abs(box.getBoundingClientRect().width-(box.parentElement.clientWidth-parseFloat(getComputedStyle(box.parentElement).paddingLeft)-parseFloat(getComputedStyle(box.parentElement).paddingRight)))<2 && [...box.querySelectorAll('*')].some(e=>getComputedStyle(e).display==='flex' && parseFloat(getComputedStyle(e).gap)>=6)})()"))
    await shot('b-投稿分支回执', await page(pane))
    await action('重试')
    check('投稿部分成功显示公开分支，重试沿用原包和账号', partial && await until("window.__receiptCalls.length === 2 && window.__receiptCalls.every(r => r.path === '/fixture/coffee.zip' && r.login === 'studio-test')", 3000))
    await action('撤回公开分支')
    await until("!!document.querySelector('dialog[open]')", 2000)
    await page("[...document.querySelectorAll('dialog[open] button')].find(b => b.textContent === '撤回公开分支').click()")
    check('主动确认后撤回公开分支', await until("window.__receiptCalls.at(-1)?.op === 'withdraw' && !document.querySelector('.ddp-share a[href=\"https://example.test/branch\"]')", 3000))
    await page("[...document.querySelectorAll('.ddp-share button')].find(b => b.textContent.includes('网页表单'))?.click()")
    await until("!!document.querySelector('.ddp-share input[aria-label=投稿单号或链接]')", 3000)
    await page("(() => { const el = document.querySelector('.ddp-share input[aria-label=投稿单号或链接]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,'81'); el.dispatchEvent(new Event('input',{bubbles:true})) })()")
    await action('核对投稿单')
    check('手动核单成功才显示审核中和投稿链接', await until("document.querySelector('.ddp-share a[href=\"https://example.test/issues/81\"]') && document.querySelector('.ddp-share').textContent.includes('审核中')", 3000))
  } finally { await page('window.__restoreReceipt()') }
  await page(closeSheet)
  await sleep(300)

  })
  // ⑩ 打开已有的 HTML（#8）：网页版没有桌面版的桥 → 不显示「浏览…」、拖进来提示输路径；装上假桥（和桌面版一样的接口）→ 选文件、拖进来、选文件夹都能用
  await sec('open-html', async () => {
  const OTHER = path.join(tmp, 'work', 'other-site')
  fs.mkdirSync(OTHER, { recursive: true })
  fs.writeFileSync(path.join(OTHER, 'landing.html'), `${HEAD('落地页')}</head><body><main><h1>落地页</h1></main></body></html>`)
  fs.utimesSync(path.join(OTHER, 'landing.html'), Date.now() / 1000 - 30, Date.now() / 1000 - 30)
  fs.writeFileSync(path.join(OTHER, 'about.html'), `${HEAD('关于')}</head><body><main><h1>关于我们</h1></main></body></html>`)
  const BROWSE = `document.querySelector('.dd-cvbar button[title="选一个本地 HTML 文件打开"]')`
  // 工具栏左边是屏名菜单：开的是哪个文件看它的 data-src；要输地址点项目名 ▾ 里的「打开 HTML…」
  const addrText = `((el) => el ? el.dataset.src || '' : '')(document.querySelector('.ddp-addr'))`
  const openAddr = async () => {
    // 1.0：项目名 ▾ →「打开 HTML…」→ 左上换成地址框
    await page(`(async () => { if (!(await ${pmMain})) return false; const bk = document.querySelector('.dd-pm .dd-mback'); if (bk) { bk.click(); await new Promise(r => setTimeout(r, 150)) } const it = [...document.querySelectorAll('.dd-pm [role=menuitem]')].find((x) => /打开 HTML|Open HTML/.test(x.textContent)); if (it) it.click(); return !!it })()`).catch(() => {})
    return until(`!!document.querySelector('.dd-cvbar .ddp-input')`, 3000)
  }
  const NOTES = path.join(tmp, 'work', 'notes.txt')
  fs.writeFileSync(NOTES, 'x')
  const DROPDIR = path.join(tmp, 'work', 'drop-dir')
  fs.mkdirSync(DROPDIR, { recursive: true })
  fs.writeFileSync(path.join(DROPDIR, 'first.html'), `${HEAD('第一屏')}</head><body><main><h1>第一屏</h1></main></body></html>`)
  // 真拖放（浏览器自己发的 dragenter / dragover / drop，带真文件）：落点默认是右侧栏的地址栏；at 给的是别的元素（比如预览页面的 iframe）
  const centerOf = (sel) => page(`(() => { const els = [...document.querySelectorAll(${JSON.stringify(sel)})].map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0).sort((a, b) => b.width * b.height - a.width * a.height); const r = els[0]; return r ? [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)] : null })()`)
  const realDrop = async (files, at = '.dd-cvbar .dd-where') => {
    const pt = await centerOf(at)
    if (!pt) return `找不到 ${at}`
    const [x, y] = pt
    const data = { items: [], files, dragOperationsMask: 1 }
    await chrome.cdp('Input.dispatchDragEvent', { type: 'dragEnter', x, y, data }, sessionId)
    await chrome.cdp('Input.dispatchDragEvent', { type: 'dragOver', x, y, data }, sessionId)
    const shown = await until(`!!document.querySelector('.ddp-drop') && document.querySelector('.ddp-drop').innerText`, 3000)
    await chrome.cdp('Input.dispatchDragEvent', { type: 'dragOver', x, y, data }, sessionId)
    if (await page(DSH_MASK)) dshMask.push(`拖着 ${path.basename(files[0])} 时`)
    await chrome.cdp('Input.dispatchDragEvent', { type: 'drop', x, y, data }, sessionId)
    await sleep(300)
    if (await page(DSH_MASK)) dshMask.push(`${path.basename(files[0])} 松手后`)
    return shown || '没出蒙层'
  }
  // DSH 自己的「文件或图片拖动到此处即可添加」（整页蒙层，挂在 body 上）：拖进右侧栏时不该出来，松手后更不能卡着
  const DSH_MASK = `[...document.querySelectorAll('[role=status]')].some((e) => !e.closest('.ddp') && /拖动到此处|添加文件或图片/.test(e.textContent || ''))`
  const dshMask = []
  await openAddr()
  const webBrowse = await page(`!!${BROWSE}`)
  await page(`document.querySelector('.dd-cvbar .ddp-input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`).catch(() => {})
  await sleep(300)
  await page("document.querySelector('.dd-navt[data-tab=home]').click()")
  await until("!!document.querySelector('.ddp-home .new-design')", 5000)
  const homePng = await dropAt('.ddp-newcard', refPng)
  check('首页拖入 PNG 自动打开面板并显示参考图', homePng === '松手加为参考图' && await until("document.querySelector('.ddp-newsheet .np-rf img')?.naturalWidth > 0", 4000))
  // 2.8 起新建面板自己接文件：只收图当参考，不会被 HTML 带走；要打开 HTML 拖到面板外面
  const refsInPanel = () => page("document.querySelectorAll('.ddp-newsheet .np-rf img').length")
  const refsWere = await refsInPanel()
  const panelDrop = await dropAt('.ddp-newsheet .np-drop', [path.join(OTHER, 'about.html'), refPng])
  check('新建面板同时拖入 HTML 和 PNG，只收图当参考，面板不关、不打开页面', panelDrop === '松手加入参考' && await until(`document.querySelectorAll('.ddp-newsheet .np-rf img').length === ${refsWere + 1}`, 4000) &&
    !(await page(`/about\\.html/.test(${addrText})`)), JSON.stringify({ panelDrop, refsWere, now: await refsInPanel() }))
  await closeNew()
  await until("!document.querySelector('.ddp-newsheet')", 3000)
  const webDrop = await dropAt('.ddp-newcard', [path.join(OTHER, 'about.html'), refPng], 'drag-home-html')
  const webOpened = await until(`/about\\.html/.test(${addrText})`, 10000)
  check('首页同时拖入 HTML 和 PNG，打开页面并在画布显示同批参考图', !webBrowse && /松手打开 HTML/.test(webDrop) && webOpened &&
    await until(`document.querySelector('.ddp-canvas-refs img[alt="reference.png"]')?.naturalWidth > 0`, 4000))
  const folderHint = await realDrop([DROPDIR])
  check('网页版拖入文件夹，按内容打开第一屏', /松手打开 HTML/.test(folderHint) && await until(`/first\\.html/.test(${addrText})`, 10000))
  // 装上假桥：pathFor 按文件名查表（真桌面版是 Electron 的 webUtils.getPathForFile），选文件夹给一个固定的目录
  await page(`(() => { window.__e2ePaths = ${JSON.stringify({ 'landing.html': path.join(OTHER, 'landing.html'), 'about.html': path.join(OTHER, 'about.html'), 'drop-dir': DROPDIR })}
    window.__DSH_HOST_PATHS__ = { pathFor: (f) => window.__e2ePaths[f.name] || '' }
    window.__e2eDir = ${JSON.stringify(path.join(tmp, 'work', 'app-code'))}
    window.__DSH_DIRECTORY_PICKER__ = { pick: async () => window.__e2eDir }; return true })()`)
  await openAddr()
  const hasBrowse = await until(`!!${BROWSE}`, 3000)
  await shot('10-browse')
  const chooser = await pickFile(BROWSE, path.join(OTHER, 'landing.html'))
  const browsed = await until(`/landing\\.html/.test(${addrText}) && ${addrText}`, 15000)
  check('打开已有的 HTML：地址栏旁「浏览…」→ 系统选文件 → 直接打开这个文件', hasBrowse && !!browsed && chooser === 'selectSingle', JSON.stringify({ hasBrowse, chooser, browsed, addr: await page(addrText) }))
  const pageDrop = await realDrop([path.join(OTHER, 'about.html')])
  const dropped = await until(`/about\\.html/.test(${addrText}) && ${addrText}`, 15000)
  check('打开已有的 HTML：把 HTML 文件拖进右侧栏 → 蒙层写「松手打开 HTML」，松手就打开', /松手打开 HTML/.test(pageDrop) && !!dropped, JSON.stringify({ pageDrop, dropped, addr: await page(addrText) }))
  const otherDrop = await realDrop([NOTES])
  await sleep(500)
  check('打开已有的 HTML：拖别的文件 → 提示不支持，不动预览', /不支持这种文件/.test(otherDrop) && /about\.html/.test(await page(addrText)) && !(await page(`!!document.querySelector('.ddp-drop')`)), otherDrop)
  check('跳过的文件只出现在设计台提示中，不进入宿主对话附件', await page(`(() => {
    const copy = document.body.cloneNode(true)
    copy.querySelectorAll('.ddp,script,style').forEach(node => node.remove())
    const outside = copy.textContent + [...copy.querySelectorAll('[title],[aria-label]')].map(el => el.title || el.getAttribute('aria-label')).join(' ')
    return !outside.includes('notes.txt') && document.querySelector('.ddp .dd-msg')?.textContent.includes('notes.txt')
  })()`))
  // 文件夹（没有 index.html）→ 开最先做的那屏
  await openAddr()
  await page(`(() => { const el = document.querySelector('.dd-cvbar .ddp-input'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(el, ${JSON.stringify(OTHER)}); el.dispatchEvent(new Event('input', { bubbles: true })); return true })()`)
  await page(`document.querySelector('.dd-cvbar form').requestSubmit()`)
  const dirOpen = await until(`/landing\\.html/.test(${addrText}) && ${addrText}`, 15000)
  check('打开已有的 HTML：输一个没有 index.html 的文件夹 → 开最先做的那屏', !!dirOpen, await page(addrText))
  // 拖文件夹进来 → 开里面的页面
  const dirDrop = await realDrop([DROPDIR])
  const dirDropped = await until(`/first\.html/.test(${addrText}) && ${addrText}`, 15000)
  check('打开已有的 HTML：把文件夹拖进来 → 蒙层识别 HTML 或文件夹，开里面的页面', /松手打开 HTML/.test(dirDrop) && !!dirDropped, JSON.stringify({ dirDrop, addr: await page(addrText) }))
  // 单页铺满时拖到预览页面上（iframe 会把拖动吃掉）：页面转告右侧栏，照样盖上蒙层、松手打开
  await page(SINGLE).catch(() => {})
  await until(`!!document.querySelector('.ddp iframe')`, 8000)
  await sleep(800)
  const frameDrop = await realDrop([path.join(OTHER, 'about.html')], '.ddp iframe')
  const frameDropped = await until(`/about\.html/.test(${addrText}) && ${addrText}`, 15000)
  check('打开已有的 HTML：拖到铺满的预览页面上 → 也出蒙层、松手打开', /松手打开 HTML/.test(frameDrop) && !!frameDropped, JSON.stringify({ frameDrop, addr: await page(addrText) }))
  // 同一次拖动：拖进预览页面 → 拖到对话区 → 再拖回同一处，蒙层得再出来、DSH 自己的蒙层不能卡着
  // （同站的预览页面里，浏览器回到同一元素时不再给 dragenter，所以 picker 也报 dragover；这里的环境不一定复现得出那个情况）
  await sleep(1500)
  {
    const fp = await centerOf('.ddp iframe')
    const cp = await centerOf(composer)
    const data = { items: [], files: [path.join(OTHER, 'landing.html')], dragOperationsMask: 1 }
    const at = ([x, y], type) => chrome.cdp('Input.dispatchDragEvent', { type, x, y, data }, sessionId)
    let back = ''
    if (fp && cp) {
      await at(fp, 'dragEnter'); await at(fp, 'dragOver')
      const first = await until(`!!document.querySelector('.ddp-drop')`, 3000)
      await at(cp, 'dragOver'); await sleep(250); await at(cp, 'dragOver')
      const gone = await until(`!document.querySelector('.ddp-drop')`, 3000)
      await at(fp, 'dragOver'); await sleep(250); await at(fp, 'dragOver')
      back = await until(`!!document.querySelector('.ddp-drop') && document.querySelector('.ddp-drop').innerText`, 3000)
      // 蒙层没出来就别松手（会掉进页面或对话框），取消这次拖动
      await at(fp, back ? 'drop' : 'dragCancel')
      back = first && gone ? back : `first=${first} gone=${gone}`
    }
    const againOk = await until(`/landing\\.html/.test(${addrText}) && ${addrText}`, 15000)
    const stuck = await page(DSH_MASK)
    check('打开已有的 HTML：拖进预览页面、拖到对话区、再拖回同一处 → 蒙层照样出来、松手打开，DSH 自己的蒙层不卡着', /松手打开 HTML/.test(back || '') && !!againOk && !stuck, JSON.stringify({ back, stuck, addr: await page(addrText) }))
  }
  // 页面自己有上传区：先经过页面空白处（出提示）再拖进上传区 → 提示收起，文件归页面，不打开、不当参考图
  // z1 只 preventDefault；z2 还拦住不让冒泡
  {
    const UP = path.join(OTHER, 'upload.html')
    const zone = (id, top, stop) => `<div id="${id}" style="position:fixed;left:50%;top:${top}%;width:200px;height:90px;margin-left:-100px;background:#eef">拖到这里上传</div>
<script>${id}.addEventListener('dragover', (e) => { e.preventDefault()${stop ? '; e.stopPropagation()' : ''} })
${id}.addEventListener('drop', (e) => { e.preventDefault()${stop ? '; e.stopPropagation()' : ''}; document.body.setAttribute('data-got', (document.body.getAttribute('data-got') || '') + '${id}:' + [...e.dataTransfer.files].map((f) => f.name).join(',') + ';') })</script>`
    fs.writeFileSync(UP, `${HEAD('上传')}</head><body><main><h1>上传</h1>${zone('z1', 30, false)}${zone('z2', 65, true)}</main></body></html>`)
    await openAddr()
    await page(`(() => { const el = document.querySelector('.dd-cvbar .ddp-input'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(el, ${JSON.stringify(UP)}); el.dispatchEvent(new Event('input', { bubbles: true })); return true })()`)
    await page(`document.querySelector('.dd-cvbar form').requestSubmit()`)
    await until(`/upload\\.html/.test(${addrText})`, 15000)
    // 同目录有几屏时会回到画布（卡片上盖着点选层）：切回单页铺满，拖动才落在页面里
    await page(SINGLE).catch(() => {})
    await until("!!document.querySelector('.dd-single-interact') || document.querySelector('.ddp-stage')?.dataset.mode==='single-interact'",3000)
    await page("document.querySelector('.dd-single-interact')?.click()")
    await sleep(1200)
    const FRAME = `[...document.querySelectorAll('.ddp-stage iframe.cur')].filter((f) => /upload\\.html/.test(f.src) && f.getBoundingClientRect().width > 0).pop()`
    // 在预览页面里求值（同站 iframe：拿到它的 frameId，开一个隔离环境，DOM 是同一份）
    const inFrame = async (expr) => {
      const { result } = await chrome.cdp('Runtime.evaluate', { expression: FRAME }, sessionId)
      if (!result || !result.objectId) return null
      const { node } = await chrome.cdp('DOM.describeNode', { objectId: result.objectId }, sessionId)
      const { executionContextId } = await chrome.cdp('Page.createIsolatedWorld', { frameId: node.frameId, worldName: 'e2e-up' }, sessionId)
      const r = await chrome.cdp('Runtime.evaluate', { expression: expr, contextId: executionContextId, returnByValue: true }, sessionId)
      return r.result && r.result.value
    }
    // 页面里的元素 → 外层坐标（预览可能缩放）
    const ptOf = async (id) => {
      const fr = await page(`(() => { const r = ${FRAME}.getBoundingClientRect(); return [r.left, r.top, r.width] })()`)
      const inner = await inFrame(`(() => { const r = document.getElementById('${id}').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2, innerWidth] })()`)
      if (!fr || !inner) return null
      const k = fr[2] / inner[2]
      return [Math.round(fr[0] + inner[0] * k), Math.round(fr[1] + inner[1] * k)]
    }
    const blank = await until(`(() => {
      const f = ${FRAME}
      if (!f) return null
      const r = f.getBoundingClientRect()
      for (const fy of [.48,.2,.8]) for (const fx of [.2,.8,.12,.88]) {
        const x = Math.round(r.left + r.width * fx), y = Math.round(r.top + r.height * fy)
        if (document.elementFromPoint(x,y) === f) return [x,y]
      }
      return null
    })()`, 5000)
    const PNG = path.join(tmp, 'ref.png') // 别写进正在看的目录：会触发换帧，读到的是新的一帧
    fs.writeFileSync(PNG, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'))
    const said0 = await page(composerText)
    const res = []
    for (const id of ['z1', 'z2']) {
      const zp = await ptOf(id)
      const data = { items: [], files: [NOTES, PNG], dragOperationsMask: 1 }
      const at = ([x, y], type) => chrome.cdp('Input.dispatchDragEvent', { type, x, y, data }, sessionId)
      if (!zp || !blank) { res.push(`${id}: 找不到位置`); continue }
      await at(blank, 'dragEnter'); await at(blank, 'dragOver'); await sleep(250); await at(blank, 'dragOver')
      const hint = await until(`!!document.querySelector('.ddp-drop.soft')`, 3000)
      await at(zp, 'dragOver'); await sleep(250); await at(zp, 'dragOver')
      const off = await until(`!document.querySelector('.ddp-drop')`, 3000)
      const UPF = `JSON.stringify([...document.querySelectorAll('.ddp iframe')].filter((f) => /upload\\.html/.test(f.src)).map((f) => f.className + '|' + Math.round(f.getBoundingClientRect().width)))`
      const pre = await page(`(() => { const e = document.elementFromPoint(${zp[0]}, ${zp[1]}); return (e ? e.tagName + '.' + e.className : '') + ' ' + ${UPF} })()`)
      const t0 = Date.now()
      await at(zp, 'drop')
      await sleep(600)
      const got = await inFrame(`document.body.getAttribute('data-got') || ''`)
      if (!got) {
        const post = await page(UPF)
        await sleep(1500)
        res.push({ id, miss: true, pre, post, later: await inFrame(`document.body.getAttribute('data-got') || ''`), framesLater: await page(UPF), ms: Date.now() - t0 })
      }
      const under = await page(`(() => { const e = document.elementFromPoint(${blank[0]}, ${blank[1]}); return e ? e.tagName + '.' + e.className : '' })()`)
      res.push({ id, hint, off, got, under })
    }
    // 整页上传：页面用 type=module 的脚本在 window 上挂（比注入的 picker 晚注册）→ 不出提示，文件只归页面
    const ALL = path.join(OTHER, 'upload-all.html')
    fs.writeFileSync(ALL, `${HEAD('整页上传')}</head><body><main><h1>整页上传</h1></main><script type="module">addEventListener('dragover', (e) => e.preventDefault())
addEventListener('drop', (e) => { e.preventDefault(); document.body.setAttribute('data-got', (document.body.getAttribute('data-got') || '') + 'all:' + [...e.dataTransfer.files].map((f) => f.name).join(',') + ';') })</script></body></html>`)
    await openAddr()
    await page(`(() => { const el = document.querySelector('.dd-cvbar .ddp-input'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(el, ${JSON.stringify(ALL)}); el.dispatchEvent(new Event('input', { bubbles: true })); return true })()`)
    await page(`document.querySelector('.dd-cvbar form').requestSubmit()`)
    await until(`/upload-all\\.html/.test(${addrText})`, 15000)
    await page(SINGLE).catch(() => {})
    await until("!!document.querySelector('.dd-single-interact') || document.querySelector('.ddp-stage')?.dataset.mode==='single-interact'",3000)
    await page("document.querySelector('.dd-single-interact')?.click()")
    await sleep(1200)
    {
      const FR = `[...document.querySelectorAll('.ddp iframe')].filter((f) => /upload-all\\.html/.test(f.src) && f.getBoundingClientRect().width > 0).pop()`
      const pt = await page(`(() => { const f = ${FR}; if (!f) return null; const r = f.getBoundingClientRect(); return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)] })()`)
      const data = { items: [], files: [path.join(OTHER, 'about.html'), PNG], dragOperationsMask: 1 }
      const at = ([x, y], type) => chrome.cdp('Input.dispatchDragEvent', { type, x, y, data }, sessionId)
      let all = { pt }
      if (pt) {
        await at(pt, 'dragEnter'); await at(pt, 'dragOver'); await sleep(250); await at(pt, 'dragOver'); await sleep(400)
        const hint = await page(`!!document.querySelector('.ddp-drop')`)
        await at(pt, 'drop'); await sleep(800)
        const { result } = await chrome.cdp('Runtime.evaluate', { expression: FR }, sessionId)
        let got = ''
        if (result && result.objectId) {
          const { node } = await chrome.cdp('DOM.describeNode', { objectId: result.objectId }, sessionId)
          const { executionContextId } = await chrome.cdp('Page.createIsolatedWorld', { frameId: node.frameId, worldName: 'e2e-all' }, sessionId)
          got = ((await chrome.cdp('Runtime.evaluate', { expression: `document.body.getAttribute('data-got') || ''`, contextId: executionContextId, returnByValue: true }, sessionId)).result || {}).value
        }
        all = { hint, got, addr: await page(addrText) }
      }
      res.push({ id: 'all', hint: !all.hint, off: true, got: all.got, all })
    }
    const addrNow = await page(addrText)
    const said1 = await page(composerText)
    check('打开已有的 HTML：页面自己有上传区（只拦 dragover / 还拦冒泡 / module 脚本挂在 window 上的整页上传）→ 文件只归页面（不打开、不当参考图）',
      res.every((r) => r && r.hint && r.off && new RegExp(`${r.id}:${r.id === 'all' ? 'about\\.html' : 'notes\\.txt'},ref\\.png;`).test(r.got || '')) && /upload-all\.html/.test(addrNow) && said1 === said0,
      JSON.stringify({ res, addrNow, said: said1 === said0 ? '没变' : String(said1).slice(-200) }))
  }
  check('打开已有的 HTML：拖进右侧栏时 DSH 自己的「拖到这里添加」不出来、松手后也不卡着', !dshMask.length, dshMask.join('；'))
  // 转成代码的「代码放在」：旁边的选文件夹按钮 → 填进去
  // 转成代码是顶上的主按钮；「代码放在」平时只显示文件夹名（完整路径在 title 第一行），点了才是输入框
  const HO_DEST = "((el) => (el ? (el.tagName === 'INPUT' ? el.value : el.title.split('\\n')[0]) : ''))(document.querySelector('.ddp-ho .pathrow input, .ddp-ho .pathv'))"
  await page(openSheet('转成代码', 'code')).catch(() => {})
  const hoDir = await until(`!!document.querySelector('.ddp-ho .ddp-dirbtn')`, 8000)
  if (hoDir) await page(`document.querySelector('.ddp-ho .ddp-dirbtn').click()`)
  const hoVal = await until(`${HO_DEST} === ${JSON.stringify(path.join(tmp, 'work', 'app-code'))}`, 5000)
  check('转成代码：「代码放在」旁的选文件夹按钮 → 选的目录填进去', hoDir && hoVal, await page(`(document.querySelector('.ddp-ho') || {}).innerText || '没有面板'`))
  // 检查文件夹还没回来时「开始」点不了；这时自己点了框架，检查回来也不改掉
  const PROJ = path.join(tmp, 'work', 'vue-proj')
  fs.mkdirSync(PROJ, { recursive: true })
  fs.writeFileSync(path.join(PROJ, 'package.json'), '{"dependencies":{"vue":"3"}}')
  await page(`(() => { const f = window.fetch; window.__e2eFetch = f; window.fetch = (u, o) => (/project\\?.*dest=/.test(String(u)) ? new Promise((r) => setTimeout(r, 1500)).then(() => f(u, o)) : f(u, o)); window.__e2eDir = ${JSON.stringify(PROJ)}; document.querySelector('.ddp-ho .ddp-dirbtn').click(); return true })()`)
  const busyGo = await until(`(document.querySelector('.ddp-ho .dd-sf .dd-bt.pri') || {}).disabled === true && /正在看这个文件夹/.test(document.querySelector('.ddp-ho').innerText)`, 3000)
  await page(`[...document.querySelectorAll('.ddp-ho .opt')].find((b) => /纯 HTML/.test(b.textContent))?.click()`)
  const kept = await until(`(() => { const ho = document.querySelector('.ddp-ho'); const on = ho && ho.querySelector('.opt.on'); return !!ho && !/正在看这个文件夹/.test(ho.innerText) && /Vue/.test(ho.innerText) && !ho.querySelector('.dd-sf .dd-bt.pri').disabled && !!on && on.textContent })()`, 8000)
  await page(`(() => { if (window.__e2eFetch) window.fetch = window.__e2eFetch; return true })()`)
  check('转成代码：检查文件夹时「开始」点不了；这时自己点了框架，检查回来也不改掉', !!busyGo && /纯 HTML/.test(kept || ''), JSON.stringify({ busyGo, kept, ho: await page(`(document.querySelector('.ddp-ho') || {}).innerText || ''`) }))
  // 先自己点了框架，再选个纯 HTML 站点：不按文件夹自动改成「纯 HTML」
  const STATIC = path.join(tmp, 'work', 'static-site')
  fs.mkdirSync(STATIC, { recursive: true })
  fs.writeFileSync(path.join(STATIC, 'index.html'), '<h1>x</h1>')
  await page(`[...document.querySelectorAll('.ddp-ho .opt')].find((b) => /Vue 3/.test(b.textContent))?.click()`)
  await page(`(() => { window.__e2eDir = ${JSON.stringify(STATIC)}; document.querySelector('.ddp-ho .ddp-dirbtn').click(); return true })()`)
  const keptVue = await until(`(() => { const ho = document.querySelector('.ddp-ho'); const on = ho && ho.querySelector('.opt.on'); return ${HO_DEST} === ${JSON.stringify(STATIC)} && !ho.querySelector('.dd-sf .dd-bt.pri').disabled && !!on && on.textContent })()`, 5000)
  check('转成代码：先点了 Vue 再选纯 HTML 站点 → 框架还是 Vue', /Vue 3/.test(keptVue || ''), JSON.stringify({ keptVue }))
  // 选了个有别的东西的文件夹（比如 ~/Projects）→ 在里面新建 <设计名>-app，下面说一声
  const PARENT = path.join(tmp, 'work', 'picked-parent')
  fs.mkdirSync(PARENT, { recursive: true })
  fs.writeFileSync(path.join(PARENT, 'notes.md'), 'x')
  await page(`(() => { window.__e2eDir = ${JSON.stringify(PARENT)}; document.querySelector('.ddp-ho .ddp-dirbtn').click(); return true })()`).catch(() => {})
  const nested = path.join(PARENT, 'other-site-app')
  const hoNest = await until(`${HO_DEST} === ${JSON.stringify(nested)} && (document.querySelector('.ddp-ho .moved') || {}).innerText`, 5000)
  check('转成代码：选了有别的东西的文件夹 → 改放进里面新建的 <设计名>-app，下面说一声', /已经有别的东西/.test(hoNest || '') && /other-site-app/.test(hoNest || ''), await page(`(document.querySelector('.ddp-ho') || {}).innerText || '没有面板'`))
  const scopeButton = ".ddp-ho .dd-col .dd-seg [role=radio]:last-child"
  const scopeAvailable = await page("!!document.querySelector(" + JSON.stringify(scopeButton) + ")")
  if (scopeAvailable) await page("document.querySelector(" + JSON.stringify(scopeButton) + ").click()")
  await page(closeSheet)
  const codeEntry = ".dd-cvbar button[data-tip='转成代码']"
  await page("document.querySelector(" + JSON.stringify(codeEntry) + ").focus()")
  await page(openSheet('转成代码', 'code'))
  const draftBack = await until(`${HO_DEST} === ${JSON.stringify(nested)} && /Vue/.test(document.querySelector('.ddp-ho .opt.on')?.textContent || '')`, 5000)
  const scopeBack = !scopeAvailable || await page("document.querySelector(" + JSON.stringify(scopeButton) + ")?.getAttribute('aria-checked') === 'true'")
  check('转代码关后再开能恢复目录、框架和选屏范围', draftBack && scopeBack)
  // 等恢复后的分栏入场，再拍到真实可见的框架、目录和页面范围。
  await page("document.querySelector('.ddp-ho .opt.on')?.focus()")
  await sleep(850)
  await shot('batch2-handoff-draft', await page(pane))
  await page("document.querySelector('.ddp-ho .opt.on').focus();document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))")
  check('转代码面板按一次 Esc 关闭并把焦点还给入口', await until("!document.querySelector('.dd-sheet') && document.activeElement?.matches(" + JSON.stringify(codeEntry) + ")", 3000))
  await page(openSheet('转成代码', 'code'))
  await until(`${HO_DEST} === ${JSON.stringify(nested)}`, 5000)
  await page(`document.querySelector('.ddp-ho .dd-sf .dd-bt.pri')?.click()`).catch(() => {})
  const goTxt = await until(`(() => { const t = ${composerText}; return t.includes(${JSON.stringify(nested)}) && t })()`, 5000)
  check('转成代码：点「加入对话」→ 交给模型的目录就是新建的那个', !!goTxt, String(await page(composerText)).slice(-300))
  await page(closeSheet).catch(() => {})
  // 地址栏输错打不开 → 报错；点到别处还是会收起来（不能把工具栏一直藏着）
  await chrome.cdp('Emulation.setFocusEmulationEnabled', { enabled: true }, sessionId).catch(() => {})
  await openAddr()
  await page(`(() => { const el = document.querySelector('.dd-cvbar .ddp-input'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(el, '/没有这个/x.html'); el.dispatchEvent(new Event('input', { bubbles: true })); return true })()`)
  await page(`document.querySelector('.dd-cvbar form').requestSubmit()`)
  const addrErr = await until(`(document.querySelector('.dd-cvbar .ddp-err') || {}).innerText`, 5000)
  await page(`(() => { const c = [...document.querySelectorAll('textarea, [contenteditable=true]')].find((e) => !e.closest('.ddp')); (c || document.body).focus(); if (!c) document.querySelector('.dd-cvbar .ddp-input').blur(); return !!c })()`)
  const barBack = await until(`!document.querySelector('.dd-cvbar .wide') && !!document.querySelector('.ddp-addr')`, 3000)
  check('地址栏：输错路径报错后点到别处 → 照样收起、工具栏回来', !!addrErr && !!barBack, JSON.stringify({ addrErr, editing: await page(`!!document.querySelector('.dd-cvbar .wide')`) }))
  await chrome.cdp('Emulation.setFocusEmulationEnabled', { enabled: false }, sessionId).catch(() => {})
  // 这一屏打不开（1.0 出错卡）：画布上一屏跳到不存在的页面 → 红边卡片（重试 / 让模型改）、标签旁「打不开」；回到原来的页面卡片自己走
  {
    // 这个用例在整套设计的画布里导航，显式打开目录。
    await openAddr()
    await page("(()=>{const e=document.querySelector('.dd-cvbar .ddp-input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,"+JSON.stringify(OTHER)+");e.dispatchEvent(new Event('input',{bubbles:true}));e.form.requestSubmit()})()")
    await until("document.querySelector('.dd-pj b')?.textContent==='other-site'",4000)
    await page(CANVAS)
    await until("!!document.querySelector('.ddp-cell iframe.ddp-frame.cur')",5000)
    await sleep(1200)
    const was = await page(`(() => { const f = [...document.querySelectorAll('.ddp iframe.ddp-frame.cur')].find((x) => x.getBoundingClientRect().width > 60); if (!f) return ''; const s = f.getAttribute('src'); f.src = s.replace(/[^/?#]+\.html/, 'e2e-missing.html'); return s })()`)
    const card = await until(`(() => { const c = document.querySelector('.ddp-fail'); return c && c.innerText })()`, 10000)
    const tag = await page(`[...document.querySelectorAll('.ddp-failtag')].map((x) => x.textContent).join()`)
    const acts = await page(`[...document.querySelectorAll('.ddp-fail button')].map((b) => b.textContent.trim()).join('|')`)
    check('这一屏打不开：红边出错卡写清哪个文件，带「重试」「加入对话」，标签旁「打不开」', /这一屏打不开/.test(card || '') && /e2e-missing\.html 找不到了/.test(card || '') && acts === '重试|加入对话' && tag === '打不开', JSON.stringify({ card, acts, tag }))
    await shot('10c-screen-fail')
    if (was) await page(`(() => { const f = [...document.querySelectorAll('.ddp iframe.ddp-frame.cur')].find((x) => /e2e-missing/.test(x.src)); if (f) f.src = ${JSON.stringify(was)}; return 1 })()`)
    const back = await until(`!document.querySelector('.ddp-fail') && !document.querySelector('.ddp-failtag')`, 10000)
    check('这一屏打不开：回到能开的页面 → 出错卡和「打不开」自己没了', back)
  }
  })
  // ⑫ 首页风格面板不被下面的「接着做」盖住（issue #9）
  await page(`document.querySelector('.dd-navt[data-tab=home]').click(), 1`)
  const homeUp = await until(`!!document.querySelector('.ddp-home .ddp-newcard')`, 20000)
  if (check('工具栏回到设计台首页', homeUp, await page(`document.querySelector('.ddp') ? document.querySelector('.ddp').className : '没有 .ddp'`))) {
    await sec('home-cover', async () => {
    await openNew()
    await page(`document.querySelector('.ddp-newsheet .np-brow').click()`)
    const popUp = await until(`!!document.querySelector('.np-mdl.on .np-sheet')`, 5000)
    await sleep(500)
    const covered = popUp ? await page(`(() => { const p = document.querySelector('.np-mdl.on .np-sheet'); const r = p.getBoundingClientRect(); let bad = 0; for (const x of [.15, .5, .85]) for (const y of [.15, .5, .85]) { const e = document.elementFromPoint(r.left + r.width * x, r.top + r.height * y); if (!e || !p.contains(e)) bad++ } return bad })()`) : -1
    check('首页外观弹层：九个点都点得到弹层（没被下面盖住）', covered === 0, `被盖住 ${covered} 个点`)
    await shot('11-home-pop')
    await page(`document.querySelector('.np-mdl.on .np-x')?.click()`)
    await until(`!document.querySelector('.np-mdl.on .np-sheet')`, 3000)
    await page("document.querySelector('.np-kinds>.np-kd.more[aria-expanded=false]')?.click()")
    await page(`document.querySelector('.np-mk .np-kc[data-kind="framed"]').click()`)
    const frRow = await until(`(() => { const r = document.querySelector('.ddp-newsheet .np-opts'); return r ? [...r.querySelectorAll('.np-chip')].map((b) => b.textContent.trim()) : null })()`, 8000)
    await page(`[...document.querySelectorAll('.ddp-newsheet .np-opts .np-chip')].find((b) => b.textContent.trim() === '示例弹窗')?.click(), 1`)
    const frOn = await page(`(() => { const b = [...document.querySelectorAll('.ddp-newsheet .np-opts .np-chip')].find((x) => x.textContent.trim() === '示例弹窗'); return !!b && b.getAttribute('aria-pressed') === 'true' })()`)
    check('首页「套外框」：下面列出外框库里的外框（新外框 + 示例弹窗），点了选上', JSON.stringify(frRow) === JSON.stringify(['新外壳', '示例弹窗']) && frOn, JSON.stringify({ frRow, frOn }))
    await shot('11-home-frames')
    await closeNew()
    })
    // 我的作品 › 外框 ⋯（1.0 补的入口）：改名（输入框，回车存进 frame.json）、删除（点两下，挪进外框库的 .trash）
    await sec('frames-menu', async () => {
    {
      const od = path.join(HOME, '.dsh', 'design-frames', 'old-side')
      fs.mkdirSync(od, { recursive: true })
      fs.writeFileSync(path.join(od, 'frame.json'), JSON.stringify({ id: 'old-side', name: '旧侧栏', size: [360, 720], css: [], frames: [{ id: 'side', file: 'side.html', name: '侧栏', slots: { main: '侧栏内容' } }] }))
      fs.writeFileSync(path.join(od, 'side.html'), '<!doctype html><html><head><meta charset="utf-8"><meta name="dsh-design" content="framed 360x720"></head><body><div data-frame="old-side/side"><div data-slot="main"></div></div></body></html>')
    }
    await page(`(() => { const b = [...document.querySelectorAll('.dd-nav [role=tab]')].find((x) => x.textContent.trim() === '我的'); if (b) b.click(); return !!b })()`)
    await until(`!!document.querySelector('.ddp .mktabs')`, 8000)
    await openFrames()
    await until(`document.querySelectorAll('.ddp-frm').length >= 2`, 8000)
    const frMenu = (name, item) => page(`(async () => { const c = [...document.querySelectorAll('.ddp-page.current .ddp-frm')].find((x) => x.querySelector('.nm b')?.textContent === ${JSON.stringify(name)}); if (!c) return 'no card'; c.querySelector('.dd-wkm>.ddp-btn').click(); await new Promise((r) => setTimeout(r, 250)); const it = [...c.querySelectorAll('.dd-pres:not(.out) .ddp-menu button')].find((b) => b.textContent.trim() === ${JSON.stringify(item)}); if (!it) return 'no item'; it.click(); await new Promise((r) => setTimeout(r, 250)); return 'ok' })()`)
    const frMenuItems = await page(`(async () => { const c = document.querySelector('.ddp-page.current .ddp-frm'); c.querySelector('.dd-wkm>.ddp-btn').click(); await new Promise((r) => setTimeout(r, 250)); const xs = [...c.querySelectorAll('.dd-pres:not(.out) .ddp-menu button')].filter((b) => b.getClientRects().length).map((b) => b.textContent.trim()); c.querySelector('.dd-wkm>.ddp-btn').click(); return xs.join('|') })()`)
    const renGo = await frMenu('示例弹窗', '改名')
    await until(`!!document.querySelector('.ddp-frm input.rn')`, 3000)
    await chrome.cdp('Input.insertText', { text: '演示弹窗' }, sessionId)
    await enter()
    const fdemo = path.join(HOME, '.dsh', 'design-frames', 'demo-popup', 'frame.json')
    const renamed = await waitFor(() => { try { return JSON.parse(fs.readFileSync(fdemo, 'utf8')).name === '演示弹窗' } catch { return false } }, 5000)
    const renShown = await until(`[...document.querySelectorAll('.ddp-frm .nm b')].some((b) => b.textContent === '演示弹窗')`, 5000)
    check('我的作品 › 外框 ⋯：菜单有「用这个外框做新设计 / 改名 / 在文件夹里显示 / 删除」，改名回车 → frame.json 和卡片都换成新名字', /用这个外壳做新设计\|改名\|在文件夹里显示\|删除/.test(frMenuItems || '') && renGo === 'ok' && renamed && renShown, JSON.stringify({ frMenuItems, renGo, renamed, renShown }))
    const delGo = await frMenu('旧侧栏', '删除')
    await page(`(() => { const b = document.querySelector('.ddp-frm .sure .dd-bt.danger'); if (b) b.click(); return !!b })()`)
    const delGone = await until(`![...document.querySelectorAll('.ddp-frm .nm b')].some((b) => b.textContent === '旧侧栏') && /外壳已删除/.test(document.body.innerText)`, 5000)
    let trashed = []
    try { trashed = fs.readdirSync(path.join(HOME, '.dsh', 'design-frames', '.trash')) } catch { /* 没挪 */ }
    check('我的作品 › 外框 ⋯ 删除：再点一下确认 → 卡片没了、提示「外框已删除」，文件夹挪进外框库的 .trash', delGo === 'ok' && delGone && trashed.length === 1, JSON.stringify({ delGo, delGone, trashed }))
    await shot('11b-works-frames')
    await page(`(() => { const b = [...document.querySelectorAll('.dd-nav [role=tab]')].find((x) => x.textContent.trim() === '首页'); if (b) b.click(); return !!b })()`)
    await until(`!document.querySelector('.ddp-page.current .ddp-library-page')`, 3000)
    })
    await sec('motion', motionCheck)
    await sec('wall', wallCheck)
    await sec('lib', libCheck)
  }
  await chrome.cdp('Emulation.setFocusEmulationEnabled', { enabled: false }, sessionId).catch(() => {})
  await sec('tune', () => tuneCheck())
  await sec('big', bigCheck)
  await sec('mode', modeCheck)
  if (process.env.E2E_REAL_TUNNEL === '1') await archiveCheck()
  logCheck()
} catch (e) {
  if (e !== MODE_DONE) {
    check('没有异常', false, (e && e.stack) || e)
    const lastErrors = (chrome?.events || []).filter(m => m.method === 'Runtime.exceptionThrown' || m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error').slice(-4)
    for (const m of lastErrors) console.log(String(m.params.exceptionDetails?.exception?.description || m.params.args?.map(a => a.description || a.value).join(' ')).slice(0, 850))
  }
} finally {
  if (failed().length) console.log(`\n—— DSH 日志（最后 3000 字）——\n${webLog.slice(-3000)}`)
  if (chrome) await chrome.close()
  if (web) {
    if (WIN) execFile('taskkill', ['/pid', String(web.pid), '/T', '/F'], () => {})
    else stopOwned(web, 'SIGTERM')
  }
  llm.close()
  console.log(`\n${results.length - failed().length}/${results.length} 通过；截图在 ${SHOTS}${KEEP ? `；临时目录 ${tmp}` : ''}`)
  if (!KEEP) {
    await sleep(1500)
    // 截图留着看：挪到系统临时目录下单独一个文件夹，其余删掉
    const keepShots = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-studio-shots-'))
    for (const f of fs.readdirSync(SHOTS)) fs.renameSync(path.join(SHOTS, f), path.join(keepShots, f))
    console.log(`截图挪到 ${keepShots}`)
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 })
  }
  process.exit(failed().length ? 1 : 0)
}
