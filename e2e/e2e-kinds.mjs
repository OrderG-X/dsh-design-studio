/**
 * 设计台 2.2 新类型（简历、单据证书、数据大屏）+ 开源改写件锁许可的真机测试：一次性 dsh web + 本地假模型 + 无头 Chrome
 *   ① 新建设计：「更多」里有简历、单据证书、数据大屏，图标、文字都在
 *   ② 右侧栏打开三种页面（只写 meta，不传 kind / size）：简历 794×1123 像一张纸、横版证书 1123×794、数据大屏 1920×1080 整屏放得下
 *   ③ 两屏简历导出 PDF：每屏一页，A4 大小
 *   ④ design.json 写 MIT + derivedFrom 的设计：「打包」「分享到市场」许可锁定不能选 CC0；整套、只打一屏的 zip 里许可、出处、ATTRIBUTION.md 都在
 *   ⑤ 设计市场（临时插件目录里的离线种子改一条成 MIT）：详情页许可那行
 *
 *   node e2e/e2e-kinds.mjs [--dsh latest|<版本>] [--keep] [--out <截图目录>] [--serve]
 * --serve：装好、打开后不跑检查，开一个本机控制口（地址写在临时目录 ctl.json），给调试用；POST /quit 收尾。
 * 不碰真的 ~/.dsh、~/Documents：HOME、DSH_HOME、工作区都在临时目录。结束时只按 PID 收掉自己起的进程。
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const argv = process.argv.slice(2)
const arg = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d)
const DSH_SPEC = arg('--dsh', 'latest')
const KEEP = argv.includes('--keep')
const SERVE = argv.includes('--serve')
const OUT = arg('--out', '')
const REGISTRY = 'https://registry.npmjs.org/'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const MAX_MS = Number(process.env.E2E_MAX_MIN || (SERVE ? 90 : 25)) * 60_000

const results = []
const check = (name, cond, extra = '') => {
  results.push({ name, ok: !!cond, extra: cond ? '' : String(extra) })
  console.log(`${cond ? '✓' : '✗'} ${name}${cond ? '' : `  ${extra}`}`)
  return !!cond
}

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-kinds-')))
console.log('临时目录 ' + tmp)
const HOME = path.join(tmp, 'home')
const DSH_HOME = path.join(tmp, 'dsh-home')
const WORK = path.join(tmp, 'work')
const SHOTS = path.join(tmp, 'shots')
for (const d of [HOME, DSH_HOME, WORK, SHOTS, path.join(DSH_HOME, 'storages')]) fs.mkdirSync(d, { recursive: true })
// 工作区先写好：不然 DSH 第一次起来会在真的 ~/Documents/deepseek-harness 里建目录
{
  const wid = '30303030-3030-4030-8030-303030303031'
  const now = new Date().toISOString()
  fs.writeFileSync(path.join(DSH_HOME, 'storages', 'workspace.json'), JSON.stringify({ unit: { name: 'workspace', version: 2 }, global: { initialized: true, workspaceIds: [wid], archivedSessionIds: [], pinnedSessionIds: [], defaultWorkspaceId: wid }, tables: { workspaces: { [wid]: { path: WORK, title: 'work', sessionIds: [], createdAt: now, updatedAt: now } } } }, null, 2))
}
const env = { ...process.env, HOME, USERPROFILE: HOME, DSH_HOME, npm_config_registry: REGISTRY, DEEPSEEK_API_KEY: 'sk-e2e-fake',
  // 市场：指一个连不上的本机地址，只用插件自带的离线种子（下面改过一条成 MIT）
  DSH_DESIGN_GALLERY_REGISTRY: 'http://127.0.0.1:9' }
env.PATH = `${path.join(tmp, 'cli', 'node_modules', '.bin')}${path.delimiter}${env.PATH}`
const run = (cmd, args, opts = {}) => {
  const r = spawnSync(cmd, args, { env, encoding: 'utf8', maxBuffer: 64 << 20, ...opts })
  return { code: r.status, stdout: r.stdout || '', out: ((r.stdout || '') + (r.stderr || '')).trim() }
}
const realDocs = path.join(os.homedir(), 'Documents', 'deepseek-harness')
const docsBefore = fs.existsSync(realDocs) ? fs.statSync(realDocs).mtimeMs : null

// ── 样例页 ──
const page = (title, meta, body, css = '') => `<!doctype html><html lang="zh"><head><meta charset="utf-8"><meta name="dsh-design" content="${meta}"><title>${title}</title><style>
*{box-sizing:border-box}body{margin:0;font:14px/1.6 -apple-system,"PingFang SC",sans-serif;color:#1f2933;background:#fff}${css}</style></head><body>${body}</body></html>`
// 简历照技能（references/resume.md）的写法：html、body 写死 794×1123、overflow hidden，一页一屏
const RESUME_CSS = 'html,body{width:794px;height:1123px;overflow:hidden}.pg{padding:56px 56px}h1{font-size:30px;margin:0 0 4px}h2{font-size:15px;margin:20px 0 8px;padding-bottom:4px;border-bottom:1px solid #d5dae1;letter-spacing:.04em}.meta{color:#52606d;font-size:13px}.side{float:right;width:88px;height:88px;border-radius:50%;background:#e4e7eb;display:grid;place-items:center;font-size:30px;color:#52606d}ul{margin:0;padding-left:18px}li{margin:3px 0}p{margin:4px 0}'
const RESUME1 = page('第 1 页 · 林晓简历', 'resume', `<div class="pg"><div class="side">林</div><h1>林晓</h1><p class="meta">产品设计师　lin.xiao@example.com　138 0000 0000　上海</p>
<h2>简介</h2><p>七年产品设计经验，做过电商、本地生活和企业工具，擅长把复杂流程拆成清楚的几步。</p>
<h2>工作经历</h2>${['示例科技　高级产品设计师　2022 至今', '示例网络　产品设计师　2019 到 2022', '示例工作室　交互设计师　2017 到 2019'].map((x) => `<p><b>${x}</b></p><ul><li>负责下单流程改版，转化提升 12%</li><li>搭建组件库，覆盖 140 个组件</li><li>带两位新人，做设计评审</li></ul>`).join('')}
<h2>技能</h2><p>交互设计、视觉设计、可用性测试、Figma、原型制作</p></div>`, RESUME_CSS)
const RESUME2 = page('第 2 页 · 林晓简历', 'resume', `<div class="pg"><h1>项目经历</h1><p class="meta">林晓　第 2 页</p>
${Array.from({ length: 6 }, (_, i) => `<h2>项目 ${i + 1}：示例项目</h2><p>背景、目标和我负责的部分。用三五句话讲清楚做了什么、为什么这么做、结果怎样。</p><ul><li>结果一：指标提升</li><li>结果二：用户反馈变好</li></ul>`).join('')}
<h2>教育</h2><p>示例大学　工业设计　本科　2013 到 2017</p></div>`, RESUME_CSS)
// 没照技能写死宽高的「流式」简历（模型常这么写）：第一页内容 1000px 高，A4 一页放得下；第二页很短
const FLUID = (h, n) => page(`第 ${n} 页 · 流式简历`, 'resume', `<div class="pg"><h1>王一</h1><p class="meta">wang.yi@example.com　138 0000 0000</p><p>这一页内容高 ${h}px（A4 一页是 1123px）。</p></div>`, `.pg{padding:56px;height:${h}px;background:#f7f9fb}h1{margin:0;font-size:30px}`)
const CERT = page('结业证书', 'document 1123x794', `<div class="c"><div class="in"><p class="k">CERTIFICATE</p><h1>结业证书</h1><p class="n">林晓</p>
<p class="t">完成「示例设计训练营」全部课程，成绩优秀，特发此证。</p><div class="ft"><span>示例学院　2026 年 12 月</span><span class="seal">示例</span></div></div></div>`,
'html,body{width:1123px;height:794px;overflow:hidden}.c{width:1123px;height:794px;padding:36px;background:#fbf7ee}.in{height:100%;border:3px double #b08d57;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;position:relative}.k{letter-spacing:.4em;color:#b08d57;margin:0}h1{font-size:56px;margin:0;color:#3d2c12}.n{font-size:34px;margin:8px 0;border-bottom:1px solid #b08d57;padding:0 40px}.t{font-size:18px;color:#52606d}.ft{position:absolute;bottom:48px;left:80px;right:80px;display:flex;justify-content:space-between;align-items:center;color:#52606d}.seal{width:96px;height:96px;border:2px dashed #c0392b;border-radius:50%;display:grid;place-items:center;color:#c0392b}')
const SCREEN = page('运营大屏', 'bigscreen', `<header><b>示例城市运营中心</b><span>2026-12-01 10:00</span></header><main>
${['今日订单', '在线用户', '平均时长', '告警'].map((x, i) => `<section class="p p${i}"><h3>${x}</h3><p class="big">${[12846, 3209, '4.2 分', 3][i]}</p></section>`).join('')}
<section class="mid"><h3>全市热力</h3><svg viewBox="0 0 400 220" width="100%" height="85%"><rect width="400" height="220" fill="#0b2545"/>${Array.from({ length: 18 }, (_, i) => `<circle cx="${20 + (i * 53) % 360}" cy="${30 + (i * 37) % 170}" r="${6 + (i % 5) * 4}" fill="#3bc9db" opacity=".6"/>`).join('')}</svg></section></main>`,
'html,body{width:1920px;height:1080px;overflow:hidden;background:#06142e;color:#e6f1ff;font-size:16px}header{height:88px;display:flex;align-items:center;justify-content:space-between;padding:0 40px;font-size:32px;border-bottom:1px solid #1d3b6b}header span{font-size:20px;color:#8fb3e8}main{display:grid;grid-template-columns:400px 1fr 400px;grid-template-rows:1fr 1fr;gap:24px;padding:24px 40px;height:992px}.p{background:#0b2545;border:1px solid #1d3b6b;border-radius:8px;padding:20px}.p0{grid-column:1;grid-row:1}.p1{grid-column:1;grid-row:2}.p2{grid-column:3;grid-row:1}.p3{grid-column:3;grid-row:2}.mid{grid-column:2;grid-row:1/3;background:#0b2545;border:1px solid #1d3b6b;border-radius:8px;padding:20px}h3{margin:0;font-size:20px;color:#8fb3e8}.big{font-size:56px;font-weight:700;margin:16px 0}')
const QUOTE_CSS = '.pg{padding:56px}h1{font-size:28px;margin:0}table{width:100%;border-collapse:collapse;margin-top:20px}td,th{border-bottom:1px solid #d5dae1;padding:8px;text-align:left}.sum{text-align:right;font-size:18px;margin-top:12px}.seal{width:96px;height:96px;border:2px dashed #c0392b;border-radius:50%;display:grid;place-items:center;color:#c0392b;margin-left:auto;margin-top:40px}'
const QUOTE = (n) => page(`${n % 2 ? '报价单' : '条款'} · 开源报价单`, 'document', `<div class="pg"><h1>报价单</h1><p>示例设计工作室　报价编号 Q-2026-00${n}</p><table><tr><th>项目</th><th>数量</th><th>金额</th></tr><tr><td>品牌设计</td><td>1</td><td>¥ 8,000</td></tr><tr><td>官网设计</td><td>1</td><td>¥ 12,000</td></tr></table><p class="sum">合计 ¥ 20,000</p><div class="seal">示例</div></div>`, QUOTE_CSS)
const MIT_JSON = { title: { zh: '开源报价单', en: 'Open quote' }, kind: 'document', license: 'MIT', derivedFrom: 'https://github.com/example-org/open-quote-template' }
const ATTR = '# 署名\n\n本模板改写自 open-quote-template（https://github.com/example-org/open-quote-template），作者 Example Org，MIT 许可。\n\n## MIT License\n\nCopyright (c) 2024 Example Org\n\nPermission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files, to deal in the Software without restriction.\n\nTHE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND.\n'
const D = {
  resume: path.join(WORK, 'resume'), fluid: path.join(WORK, 'resume-fluid'), tall: path.join(WORK, 'resume-tall'), cert: path.join(WORK, 'cert'), screen: path.join(WORK, 'screen'),
  mit: path.join(WORK, 'mit-quote'), mitOne: path.join(WORK, 'mit-one'),
}
function writeDesigns() {
  const t0 = Date.now() / 1000 - 60
  const put = (dir, files) => {
    fs.mkdirSync(dir, { recursive: true })
    Object.entries(files).forEach(([f, s], i) => { const p = path.join(dir, f); fs.writeFileSync(p, typeof s === 'string' ? s : JSON.stringify(s, null, 2)); fs.utimesSync(p, t0 + i * 5, t0 + i * 5) })
  }
  put(D.resume, { 'p1.html': RESUME1, 'p2.html': RESUME2 })
  put(D.fluid, { 'a.html': FLUID(1000, 1), 'b.html': FLUID(600, 2) })
  put(D.tall, { 'tall.html': FLUID(1300, 1) }) // 内容比一页（1123）高一点：单个文件打开（按 794 宽量）
  put(D.cert, { 'cert.html': CERT })
  put(D.screen, { 'dash.html': SCREEN })
  put(D.mit, { 'quote.html': QUOTE(1), 'terms.html': QUOTE(2), 'design.json': MIT_JSON, 'ATTRIBUTION.md': ATTR })
  // 只打一屏用的另一份：从没按目录打开过
  // 名字和整套那份不一样，「我的」里才分得清
  const oneName = (x) => x.replaceAll('开源报价单', '单屏报价单')
  put(D.mitOne, { 'quote.html': oneName(QUOTE(3)), 'terms.html': oneName(QUOTE(4)), 'design.json': { ...MIT_JSON, title: { zh: '单屏报价单', en: 'One-screen quote' } }, 'ATTRIBUTION.md': ATTR })
}

// ── 假模型：Anthropic Messages，SSE。「OPEN-xxx」→ preview_page 打开对应的设计（不传 kind / size，靠页面 meta） ──
const OPEN = { RESUME: path.join(D.resume, 'p1.html'), FLUID: path.join(D.fluid, 'a.html'), CERT: path.join(D.cert, 'cert.html'), SCREEN: path.join(D.screen, 'dash.html'), MIT: path.join(D.mit, 'quote.html') }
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
const textOf = (m) => (typeof m.content === 'string' ? m.content : (m.content || []).map((c) => c.text || (c.type === 'tool_result' ? '[tool_result]' : '')).join(' '))
const toolResults = []
const llm = http.createServer((req, res) => {
  let raw = ''
  req.on('data', (c) => { raw += c })
  req.on('end', () => {
    let body = {}
    try { body = JSON.parse(raw) } catch {}
    if (!req.url.includes('/messages')) { res.writeHead(404); return res.end() }
    const msgs = body.messages || []
    const last = msgs[msgs.length - 1] || {}
    const agent = Array.isArray(body.tools) && body.tools.length > 0
    if (!agent) return sse(res, [{ type: 'text', text: '新类型测试' }], 'end_turn')
    if (Array.isArray(last.content) && last.content.some((c) => c.type === 'tool_result')) {
      toolResults.push(last.content.filter((c) => c.type === 'tool_result').map((c) => (typeof c.content === 'string' ? c.content : (c.content || []).map((x) => x.text || '').join(''))).join('\n'))
      return sse(res, [{ type: 'text', text: '好了。' }], 'end_turn')
    }
    const m = /OPEN-([A-Z]+)/.exec(textOf(last))
    if (m && OPEN[m[1]]) return sse(res, [{ type: 'tool_use', id: `toolu_open_${m[1].toLowerCase()}_${Date.now()}`, name: 'preview_page', input: { target: OPEN[m[1]] } }], 'tool_use')
    return sse(res, [{ type: 'text', text: '你好。' }], 'end_turn')
  })
})

// ── 无头 Chrome（CDP 走 --remote-debugging-pipe）──
function chromeBin() {
  return [process.env.CHROME_BIN, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].filter(Boolean).find((p) => fs.existsSync(p)) || null
}
// 只结束本次 spawn 的子进程：先按确切 PID 查 ps，核对父 PID 是这个 node
function stopOwned(child, signal) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return
  const st = spawnSync('ps', ['-p', String(child.pid), '-o', 'pid=,ppid='], { encoding: 'utf8' })
  const [pid, parent] = (st.stdout || '').trim().split(/\s+/).map(Number)
  if (pid === child.pid && parent === process.pid) child.kill(signal)
}
function launchChrome(bin) {
  const udd = path.join(tmp, 'chrome')
  const proc = spawn(bin, ['--remote-debugging-pipe', `--user-data-dir=${udd}`, '--headless=new', '--no-first-run', '--no-default-browser-check',
    '--window-size=1600,1000', '--lang=zh-CN', '--no-proxy-server', '--use-mock-keychain', 'about:blank'],
  { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] })
  console.log('  Chrome PID ' + proc.pid)
  const pending = new Map()
  const events = []
  let seq = 0
  let buf = Buffer.alloc(0)
  proc.stdio[4].on('data', (d) => {
    buf = Buffer.concat([buf, d])
    let i
    while ((i = buf.indexOf(0)) >= 0) {
      const msg = JSON.parse(buf.subarray(0, i).toString('utf8'))
      buf = buf.subarray(i + 1)
      const p = msg.id && pending.get(msg.id)
      if (!p) { if (!msg.id) { events.push(msg); if (events.length > 5000) events.splice(0, 1000) } continue }
      pending.delete(msg.id)
      if (msg.error) p.reject(new Error(msg.error.message)); else p.resolve(msg.result)
    }
  })
  const cdp = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const id = ++seq
    pending.set(id, { resolve, reject })
    proc.stdio[3].write(`${JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })}\0`)
    setTimeout(() => { if (pending.delete(id)) reject(new Error(`${method} 超时`)) }, 60000)
  })
  const close = () => new Promise((r) => { if (proc.exitCode !== null) return r(); stopOwned(proc, 'SIGKILL'); setTimeout(r, 500) })
  return { proc, cdp, close, events }
}

// 预览版说明（第一次打开挡着输入框）：起 DSH 前在 web profile 的补丁层里记上已读（同 e2e-studio）
function seedWelcome(cliDir) {
  const rel = path.join('@deepseek-ai', 'dsh-client-ui-settings-models', 'lib', 'client.js')
  const src = [path.join(tmp, 'cli', 'node_modules', rel), path.join(cliDir, 'node_modules', rel)].find((f) => fs.existsSync(f))
  const m = src && /WELCOME_NOTICE_SETTINGS_NAMESPACE = "([\w-]+)"[\s\S]{0,600}?WELCOME_NOTICE_VERSION = "([^"]+)"/.exec(fs.readFileSync(src, 'utf8'))
  if (!m) return '没找到版本号'
  const [, id, version] = m
  if (!fs.existsSync(path.join(path.dirname(src), '..', '..', `dsh-client-${id}`))) return `存已读的 ${id} 不是插件`
  const file = path.join(DSH_HOME, 'profiles', 'web', 'cordis.patch.yml')
  const old = (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '').replace(/^\[\]\s*$/m, '')
  if (new RegExp(`^- id: ${id}$`, 'm').test(old)) return `已有 ${id}`
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, (old && !old.endsWith('\n') ? `${old}\n` : old) + `- id: ${id}\n  name: "@deepseek-ai/dsh-client-${id}"\n  config:\n    welcomeNoticeVersion: ${JSON.stringify(version)}\n`)
  return `预先记上已读 ${version}`
}

// DSH 进程树下设计台起的无头 Chrome（按 PID 记下，收尾时只收这些、只删它们的临时用户目录）
const owned = new Map() // pid -> user-data-dir
function scanOwned(rootPid) {
  if (!rootPid) return
  const ps = spawnSync('ps', ['-axo', 'pid=,ppid=,command='], { encoding: 'utf8', maxBuffer: 32 << 20 }).stdout || ''
  const rows = ps.split('\n').map((l) => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(l)).filter(Boolean).map((m) => ({ pid: +m[1], ppid: +m[2], cmd: m[3] }))
  const kids = new Set([rootPid])
  for (let changed = true; changed;) { changed = false; for (const r of rows) if (kids.has(r.ppid) && !kids.has(r.pid)) { kids.add(r.pid); changed = true } }
  for (const r of rows) {
    if (!kids.has(r.pid) || r.pid === rootPid) continue
    const u = /--user-data-dir=(\S*dsh-design-browser-[A-Za-z0-9]+)/.exec(r.cmd)
    if (u && !/--type=/.test(r.cmd)) owned.set(r.pid, u[1])
  }
}

let web = null
let webLog = ''
let chrome = null
let ctlServer = null
let scanTimer = null
const pidFile = path.join(tmp, 'pids.json')
const savePids = () => fs.writeFileSync(pidFile, JSON.stringify({ node: process.pid, web: web?.pid || 0, chrome: chrome?.proc.pid || 0, owned: [...owned] }))
const deadline = setTimeout(() => { console.log('超时，收尾'); finish().then(() => process.exit(2)) }, MAX_MS)
let finished = false
async function finish() {
  if (finished) return
  finished = true
  clearTimeout(deadline)
  clearInterval(scanTimer)
  scanOwned(web?.pid)
  if (ctlServer) ctlServer.close()
  if (chrome) await chrome.close()
  if (web) {
    stopOwned(web, 'SIGTERM')
    for (let i = 0; i < 40 && web.exitCode === null && web.signalCode === null; i++) await sleep(250)
    stopOwned(web, 'SIGKILL')
  }
  llm.close()
  // 设计台的无头 Chrome：DSH 退出时它自己会删；还活着的按 PID 收掉，目录按记下的删
  for (const [pid, dir] of owned) {
    const st = spawnSync('ps', ['-p', String(pid), '-o', 'command='], { encoding: 'utf8' })
    if ((st.stdout || '').includes(dir)) { try { process.kill(pid, 'SIGKILL') } catch {} }
    try { fs.rmSync(dir, { recursive: true, force: true }) } catch {}
  }
  if (OUT) {
    fs.mkdirSync(OUT, { recursive: true })
    for (const f of fs.readdirSync(SHOTS)) fs.copyFileSync(path.join(SHOTS, f), path.join(OUT, f))
    fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify(results, null, 1))
  }
  const docsAfter = fs.existsSync(realDocs) ? fs.statSync(realDocs).mtimeMs : null
  console.log(`真的 ~/Documents/deepseek-harness 没动：${docsAfter === docsBefore}`)
  console.log(`收掉的设计台浏览器：${[...owned.keys()].join(',') || '无'}`)
  if (!KEEP) fs.rmSync(tmp, { recursive: true, force: true })
  else console.log('留着临时目录 ' + tmp)
}

try {
  await new Promise((r) => llm.listen(0, '127.0.0.1', r))
  env.DEEPSEEK_BASE_URL = `http://127.0.0.1:${llm.address().port}`
  writeDesigns()

  // ① 打包、装进全新的 DSH
  fs.mkdirSync(path.join(tmp, 'cli'), { recursive: true })
  const dry = run('npm', ['pack', '--dry-run', '--json'], { cwd: ROOT })
  const packed = dry.code === 0 ? JSON.parse(dry.stdout)[0].files.map((f) => f.path) : []
  check('npm 包里有三张新类型图标', ['resume', 'document', 'bigscreen'].every((k) => packed.includes(`assets/art/kind-${k}.webp`)), packed.filter((f) => f.includes('kind-')).join(','))
  check('npm 包里有三份新技能参考', ['resume', 'document', 'bigscreen'].every((k) => packed.includes(`skills/ui-design/references/${k}.md`)))
  const pk = run('npm', ['pack', '--pack-destination', tmp], { cwd: ROOT })
  const tgz = fs.readdirSync(tmp).find((f) => f.endsWith('.tgz'))
  if (!check('打包', pk.code === 0 && tgz, pk.out.slice(-800))) throw new Error('打包失败')
  fs.writeFileSync(path.join(tmp, 'cli', 'package.json'), '{"private":true}')
  const inst = run('npm', ['i', `@deepseek-ai/dsh@${DSH_SPEC}`, 'pnpm@11', `--registry=${REGISTRY}`, '--no-audit', '--no-fund', '--loglevel=error'], { cwd: path.join(tmp, 'cli') })
  if (!check(`装 DSH ${DSH_SPEC}`, inst.code === 0, inst.out.slice(-800))) throw new Error('DSH 没装上')
  const cliDir = path.join(tmp, 'cli', 'node_modules', '@deepseek-ai', 'dsh')
  console.log(`  （DSH ${JSON.parse(fs.readFileSync(path.join(cliDir, 'package.json'), 'utf8')).version}）`)
  const add = run(process.execPath, [path.join(cliDir, 'lib', 'bin.js'), 'plugin', '--profile', 'web', 'add', path.join(tmp, tgz)], { cwd: tmp })
  if (!check('DSH 装上插件', add.code === 0, add.out.slice(-800))) throw new Error('插件没装上')
  console.log(`  （预览版说明：${seedWelcome(cliDir)}）`)
  const profilePatch = path.join(DSH_HOME, 'profiles', 'web', 'cordis.patch.yml')
  const documents = path.join(tmp, 'documents')
  fs.mkdirSync(documents, { recursive: true })
  fs.writeFileSync(profilePatch, fs.readFileSync(profilePatch, 'utf8').replace(/^\[\]\s*$/m, '') + '\n- id: workspace-controller\n  config:\n    documentsDirectory: ' + JSON.stringify(documents) + '\n'
    + '- id: dsh-design-studio-default-on\n  disabled: false\n') // 2.8.7 起普通新会话默认关着设计台，这里要它开着
  // ⑤ 准备：临时目录里装好的插件，离线种子改一条成 MIT 改写件（worktree 里的种子不动）
  const seedIndex = spawnSync('find', [tmp, '-path', '*dsh-design-studio*/gallery-seed/index.json', '-not', '-path', `${ROOT}/*`], { encoding: 'utf8' }).stdout.split('\n').filter((f) => f && f.startsWith(tmp))
  let mitEntry = null
  for (const f of seedIndex) {
    const ix = JSON.parse(fs.readFileSync(f, 'utf8'))
    const e = ix.designs.find((x) => x.type === 'template')
    e.license = 'MIT'
    e.derivedFrom = 'https://github.com/example-org/bookshop-template'
    mitEntry = { id: e.id, title: e.title }
    fs.writeFileSync(f, JSON.stringify(ix))
  }
  check('临时插件目录里的离线种子改了一条成 MIT', seedIndex.length > 0 && mitEntry, JSON.stringify(seedIndex))

  const url = await new Promise((resolve) => {
    web = spawn(process.execPath, [path.join(cliDir, 'lib', 'bin.js'), 'web', '--no-open', '--port', '0', '--host', '127.0.0.1'], { env, cwd: WORK, stdio: ['ignore', 'pipe', 'pipe'] })
    const on = (d) => { webLog = (webLog + d).slice(-50000); const m = /dsh web: (http:\/\/\S+)/.exec(webLog); if (m) resolve(m[1]) }
    web.stdout.on('data', on)
    web.stderr.on('data', on)
    web.on('exit', () => resolve(null))
    setTimeout(() => resolve(null), 180_000)
  })
  savePids()
  scanTimer = setInterval(() => { scanOwned(web?.pid); savePids() }, 2000)
  if (!check('DSH 网页版起来了', url, webLog.slice(-1500))) throw new Error('网页版没起来')
  const bin = chromeBin()
  if (!check('找到 Chrome', bin)) throw new Error('没有 Chrome')
  chrome = launchChrome(bin)
  savePids()
  const { targetId } = await chrome.cdp('Target.createTarget', { url })
  const { sessionId } = await chrome.cdp('Target.attachToTarget', { targetId, flatten: true })
  await chrome.cdp('Runtime.enable', {}, sessionId)
  await chrome.cdp('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false }, sessionId)

  const evaluate = async (expression) => {
    const r = await chrome.cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId)
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text)
    return r.result.value
  }
  const until = async (expression, ms = 30000) => {
    const end = Date.now() + ms
    let v = null
    while (Date.now() < end) {
      try { v = await evaluate(expression) } catch { v = null }
      if (v) return v
      await sleep(400)
    }
    return v
  }
  const PANE = `(() => { const d = [...document.querySelectorAll('.ddp')].find((x) => x.getClientRects().length && x.getBoundingClientRect().width > 100); if (!d) return null; const r = d.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height } })()`
  const shot = async (name, clip) => {
    if (clip === 'pane') clip = await evaluate(PANE)
    const c = clip && { x: clip.x, y: clip.y, width: clip.w, height: clip.h, scale: 1 }
    const { data } = await chrome.cdp('Page.captureScreenshot', { format: 'png', ...(c ? { clip: c } : {}) }, sessionId)
    fs.writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(data, 'base64'))
    return `${name}.png`
  }
  const composer = '[contenteditable="true"], textarea'
  if (!check('界面加载出输入框', await until(`!!document.querySelector('${composer}')`, 120000))) throw new Error('没有输入框')
  // 引导都当看过了
  const coaches = Object.fromEntries(['pick', 'style', 'mark', 'demo', 'look', 'ver', 'data', 'multi'].map((k) => [k, true]))
  await evaluate(`localStorage.setItem('ddp-onboard-v1', ${JSON.stringify(JSON.stringify({ version: 1, welcome: true, tools: coaches }))}); window.dispatchEvent(new Event('ddp-onboard-v1'))`)
  const CONTINUE = `[...document.querySelectorAll('button, [role="button"]')].find((x) => /^\\s*(继续|continue)\\s*$/i.test(x.textContent || ''))`
  const dismiss = async (ms) => {
    if (!(await until(`!!${CONTINUE}`, ms))) return
    for (let i = 0; i < 5 && await evaluate(`!!${CONTINUE}`).catch(() => false); i++) { await evaluate(`${CONTINUE}.click()`).catch(() => {}); await sleep(800 + i * 700) }
  }
  await dismiss(8000)
  const say = async (text) => {
    await dismiss(800)
    await evaluate(`(() => { const el = document.querySelector('${composer}'); el.focus(); return true })()`)
    await chrome.cdp('Input.insertText', { text }, sessionId)
    await sleep(300)
    for (const type of ['keyDown', 'keyUp']) await chrome.cdp('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, ...(type === 'keyDown' ? { text: '\r' } : {}) }, sessionId)
  }
  const sid = async () => evaluate(`(() => { const n = performance.getEntriesByType('resource').map((e) => e.name).filter((x) => /\\/dsh-design-studio\\/api\\/state\\?/.test(x)).pop(); return n ? new URL(n).searchParams.get('session') : '' })()`)
  const api = async (route, body) => evaluate(`fetch('/dsh-design-studio/api/${route}',{method:'POST',headers:{'Content-Type':'application/json'},body:${JSON.stringify(JSON.stringify({ session: await sid(), ...body }))}}).then(r=>r.json())`)
  const stateOf = async () => { const s = await sid(); return evaluate(`fetch('/dsh-design-studio/api/state?session=${encodeURIComponent(s)}').then(r=>r.json())`) }
  const ctx = { tmp, WORK, D, SHOTS, OUT, mitEntry, check, evaluate, until, shot, say, sid, api, stateOf, sleep, chrome, sessionId, toolResults, results, scan: () => { scanOwned(web?.pid); savePids() } }

  if (SERVE) {
    // 调试：开控制口，POST /eval（表达式）/ /run（模块路径，默认导出 async (ctx)）/ /say / /quit
    await new Promise((resolve) => {
      ctlServer = http.createServer((req, res) => {
        let raw = ''
        req.on('data', (c) => { raw += c })
        req.on('end', async () => {
          const out = (v) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(v, null, 1)) }
          try {
            if (req.url === '/eval') return out(await evaluate(raw))
            if (req.url === '/say') { await say(raw); return out(true) }
            if (req.url.startsWith('/shot')) return out(await shot(new URL(req.url, 'http://x').searchParams.get('name') || 'x', 'pane'))
            if (req.url === '/run') { const mod = await import(pathToFileURL(raw.trim()).href + '?t=' + Date.now()); return out(await mod.default(ctx)) }
            if (req.url === '/quit') { out(true); return resolve() }
            out({ error: 'unknown' })
          } catch (e) { out({ error: String(e && e.stack || e) }) }
        })
      })
      ctlServer.listen(0, '127.0.0.1', () => {
        fs.writeFileSync(path.join(tmp, 'ctl.json'), JSON.stringify({ port: ctlServer.address().port }))
        console.log(`控制口 http://127.0.0.1:${ctlServer.address().port}`)
      })
    })
  } else {
    await checks(ctx)
  }
} catch (e) {
  check('没有意外出错', false, e && e.stack || e)
  console.log(webLog.slice(-1500))
} finally {
  await finish()
  const bad = results.filter((r) => !r.ok)
  console.log(`\n${results.length - bad.length} 过，${bad.length} 不过`)
  process.exit(bad.length ? 1 : 0)
}


// ── 检查 ──
async function checks(ctx) {
  const { check, evaluate, until, shot, say, api, stateOf, sleep, D } = ctx
  const W8 = 'const w = (n) => new Promise((r) => setTimeout(r, n));'
  const py = (code, ...args) => {
    // PDF 用 pypdf（装在用户的 site-packages 里，所以不加 -I）；在本次的临时目录里跑，读的都是本次生成的文件
    const r = spawnSync('python3', ['-c', code, ...args], { cwd: ctx.tmp, encoding: 'utf8' })
    try { return JSON.parse(r.stdout) } catch { return { error: (r.stderr || r.stdout || '').slice(-400) } }
  }
  const pdfInfo = (f) => py('import sys,json\nfrom pypdf import PdfReader\nr=PdfReader(sys.argv[1])\nprint(json.dumps([[round(float(p.mediabox.width),1),round(float(p.mediabox.height),1)] for p in r.pages]))', f)
  const zipInfo = (f) => py('import sys,json,zipfile\nz=zipfile.ZipFile(sys.argv[1])\nm=json.loads(z.read("design.json"))\na="ATTRIBUTION.md" in z.namelist()\nprint(json.dumps({"files":z.namelist(),"license":m.get("license"),"derivedFrom":m.get("derivedFrom"),"screens":[s["file"] for s in m["screens"]],"attr":a,"attrText":z.read("ATTRIBUTION.md").decode()[:60] if a else ""}))', f)
  const isA4 = (p) => Math.abs(p[0] - 595.3) < 2 && Math.abs(p[1] - 841.9) < 2
  const homeShown = `!!document.querySelector('.ddp-home')`
  const goHome = async () => {
    if (!(await evaluate(homeShown))) await evaluate(`(document.querySelector('.dd-navt[data-tab=home]') || { click() {} }).click(), 1`)
    return until(homeShown, 15000)
  }
  const leaveHome = async () => { await evaluate(`(document.querySelector('.dd-navt[data-tab=canvas]') || { click() {} }).click(), 1`); return until(`!document.querySelector('.ddp-home')`, 5000) }
  const tab = (name) => until(`(() => { const b = [...document.querySelectorAll('.dd-nav [role=tab]')].find((x) => x.getClientRects().length && x.textContent.trim() === ${JSON.stringify(name)}); if (b) b.click(); return !!b })()`, 5000)
  const opened = async (file, n = 1) => {
    await leaveHome() // 地址和画布只在「画布」页上有
    const ok = await until(`(() => { const a = document.querySelector('.ddp-addr'); return !!a && (a.dataset.src || '').endsWith(${JSON.stringify(path.basename(file))}) && [...document.querySelectorAll('.ddp-dev')].filter((d) => d.getClientRects().length).length >= ${n} })()`, 40000)
    await leaveHome()
    await sleep(2500) // 量完、画幅定下来
    return ok
  }
  const settings = async () => ((await stateOf()).pageSettings || {}).screens || {}
  const devs = `[...document.querySelectorAll('.ddp-dev')].filter((d) => d.getClientRects().length).map((d) => { const r = d.getBoundingClientRect(), s = getComputedStyle(d); return { cls: d.className, style: d.getAttribute('style'), w: r.width, h: r.height, l: r.left, t: r.top, r: r.right, b: r.bottom, pad: s.padding, radius: parseFloat(s.borderRadius) } })`
  const stageRect = `(() => { const r = document.querySelector('.ddp-stage').getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom } })()`
  const closeSheet = `(async () => { ${W8} const b = document.querySelector('.dd-sheet .dd-sh .dd-x'); if (b) b.click(); for (let i = 0; i < 30 && document.querySelector('.dd-sheet'); i++) await w(100); return !document.querySelector('.dd-sheet') })()`
  // 「我的」里某个作品卡片的菜单项（导出设计包 / 投稿到市场）
  const workMenu = async (dirEnd, item) => {
    await goHome()
    await tab('我的')
    await until(`!!document.querySelector('.ddp-page.current .ddp-work')`, 8000)
    // 卡片上不写目录了：先问作品列表这个目录叫什么，再按名字找卡片
    return evaluate(`(async () => { ${W8}
      const works = (await fetch('/dsh-design-studio/api/works').then((r) => r.json())).works || []
      const title = works.find((x) => (x.dir || '').endsWith(${JSON.stringify(dirEnd)}))?.title
      const card = [...document.querySelectorAll('.ddp-page.current .ddp-work')].find((c) => title && c.querySelector('.th')?.getAttribute('aria-label') === title)
      if (!card) return 'no card'
      card.querySelector('.dd-wkm>.ddp-btn').click(); await w(500)
      const it = [...card.querySelectorAll('.dd-wkm [role=menuitem]')].find((b) => b.textContent.trim() === ${JSON.stringify(item)})
      if (!it) return 'no item'
      it.click(); return true })()`)
  }
  const sheetInfo = `(() => { const sh = document.querySelector('.dd-sheet'); if (!sh) return null; return { sheet: sh.dataset.sheet, lock: sh.querySelector('.dd-lock')?.textContent || '', radios: [...sh.querySelectorAll('[role=radio]')].map((x) => x.textContent.trim()), text: sh.innerText } })()`
  const packNow = async () => evaluate(`(async () => { ${W8}
    const b = document.querySelector('.dd-sheet[data-sheet=pack] .dd-sf .dd-bt.pri'); if (!b || b.disabled) return 'no button'
    b.click(); await w(500)
    for (let i = 0; i < 150 && !document.querySelector('.ddp-pack .okbox, .ddp-pack .errs, .ddp-pack .warn'); i++) await w(200)
    return document.querySelector('.ddp-pack .okbox, .ddp-pack .errs, .ddp-pack .warn')?.innerText || 'timeout' })()`)
  const downloads = path.join(ctx.tmp, 'home', 'Downloads')
  const takeZip = (as) => {
    const f = fs.existsSync(downloads) ? fs.readdirSync(downloads).find((x) => x.endsWith('.zip')) : null
    if (!f) return null
    const to = path.join(ctx.tmp, as)
    fs.renameSync(path.join(downloads, f), to)
    return to
  }
  const exportPdf = async (dir) => {
    // 新导出的 PDF：整个临时目录里找（单个文件打开的设计不一定存在设计目录的 exports/ 里）
    const pdfs = () => { const out = []; const walk = (d) => { let l = []; try { l = fs.readdirSync(d, { withFileTypes: true }) } catch { return } for (const e of l) { const f = path.join(d, e.name); if (e.isDirectory()) { if (!['cli', 'chrome', 'node_modules'].includes(e.name)) walk(f) } else if (e.name.endsWith('.pdf')) out.push(f) } }; walk(ctx.tmp); return out }
    const before = new Set(pdfs())
    const summary = await evaluate(`(async () => { ${W8}
      const b = [...document.querySelectorAll('.dd-cvbar .ddp-btn')].find((x) => x.getClientRects().length && x.dataset.tip === '导出'); if (!b) return null
      if (!document.querySelector('.dd-sheet[data-sheet=export]')) b.click()
      for (let i = 0; i < 40 && !document.querySelector('.dd-sheet[data-sheet=export]'); i++) await w(100)
      const tb = [...document.querySelectorAll('.dd-sheet .dd-tabs [role=tab]')].find((x) => /^PDF/.test(x.textContent.trim())); if (!tb) return null
      if (tb.getAttribute('aria-selected') !== 'true') { tb.click(); await w(400) }
      await w(1200)
      return document.querySelector('.dd-sheet .dd-sf .note')?.textContent || '' })()`)
    const name = `3-导出PDF面板-${path.basename(dir)}`
    await shot(name, 'pane')
    await evaluate(`(() => { const b = document.querySelector('.dd-sheet .dd-sf .dd-bt.pri'); if (!b || b.disabled) return false; b.click(); return true })()`)
    let pdf = null
    for (let i = 0; i < 90 && !pdf; i++) {
      await sleep(1000)
      const now = pdfs().filter((x) => !before.has(x))
      if (now.length) { await sleep(1500); pdf = now[0] }
    }
    await evaluate(closeSheet)
    return { summary, pdf: pdf && path.relative(ctx.tmp, pdf), pages: pdf ? pdfInfo(pdf) : null, shot: name }
  }

  // ② 横版证书（先开一个设计，首页才有「回到」）
  await say('OPEN-CERT 打开证书')
  check('② 右侧栏打开横版证书', await opened(path.join(D.cert, 'cert.html')))
  let ps = await settings()
  let dv = await evaluate(devs)
  const cert = dv[0] || {}
  check('② 横版证书：认成单据证书、画幅 1123x794', JSON.stringify(ps['cert.html']?.original) === JSON.stringify({ kind: 'document', size: '1123x794' }) && /k-document/.test(cert.cls) && /width: 1123px; height: 794px/.test(cert.style), JSON.stringify({ ps, cert }))
  check('② 横版证书：画出来是横的 A4（宽高比约 1.41），一张纸、没有设备外框', cert.w > 0 && Math.abs(cert.w / cert.h - 1123 / 794) < 0.02 && cert.radius <= 4 && /^0px/.test(cert.pad), JSON.stringify(cert))
  await shot('2b-横版证书', 'pane')

  // ① 新建设计：「更多」里的三个新类型
  check('① 回到设计台首页', await goHome())
  await tab('首页')
  await evaluate(`document.querySelector('.ddp-newcard').click()`)
  check('① 新建设计面板打开', await until(`!!document.querySelector('.ddp-newsheet')`, 5000))
  // 2.8 起新建是一张纸页：常用六个带图标的大格子，「更多」展开后按用途分组（18px 小图标 + 名字）
  const first6 = await evaluate(`[...document.querySelectorAll('.np-kinds .np-kd[data-kind]')].map((b) => b.dataset.kind)`)
  await evaluate(`document.querySelector('.np-kinds>.np-kd.more[aria-expanded=false]')?.click()`)
  await sleep(700)
  const groups = await evaluate(`[...document.querySelectorAll('.np-mk .row')].map((r) => [...r.querySelectorAll('.np-kc')].map((b) => { const i = b.querySelector('img'); return { kind: b.dataset.kind, text: b.textContent.trim(), loaded: !!i && i.complete && i.naturalWidth > 0, w: i ? i.clientWidth : 0, h: i ? i.clientHeight : 0, fits: b.scrollWidth <= b.clientWidth + 1 } }))`)
  const kinds = groups.flat()
  const want = { resume: '简历', document: '单据证书', bigscreen: '数据大屏' }
  check('① 常用六个：网页、App、小程序、嵌入式屏幕、幻灯片、海报', JSON.stringify(first6) === JSON.stringify(['web', 'app', 'miniprogram', 'embedded', 'slides', 'poster']), JSON.stringify(first6))
  check('① 「更多」里有简历、单据证书、数据大屏，图标载出来（18×18）、文字对、不溢出', Object.entries(want).every(([k, zh]) => { const x = kinds.find((y) => y.kind === k); return x && x.text === zh && x.loaded && x.w === 18 && x.h === 18 && x.fits }), JSON.stringify(kinds.filter((k) => want[k.kind])))
  const rows = groups.map((r) => r.map((k) => k.kind).join())
  check('① 三个新类型分在对的组：数据大屏跟屏幕类，单据证书、简历跟邮件', rows.includes('tablet,desktop,bigscreen') && rows.includes('document,resume,email'), JSON.stringify(rows))
  await shot('1-新建-更多类型', 'pane')
  const presets = await evaluate(`(async () => { ${W8} const out = {}; for (const k of ['resume', 'bigscreen', 'document']) {
    document.querySelector('.np-mk [data-kind=' + k + ']').click(); await w(300)
    document.querySelector('.ddp-newsheet .np-srow').click(); await w(500)
    out[k] = [...document.querySelectorAll('.np-sheet .np-sz>.np-zc:not([aria-expanded])')].map((b) => b.textContent.replace(/\\s+/g, ' ').trim())
    if (k !== 'document') { [...document.querySelectorAll('.np-sheet .np-mf button')].find((b) => b.textContent.trim() === '取消').click(); await w(500) } } return out })()`)
  const has = (k, s) => (presets[k] || []).some((x) => x.replace(/\s/g, '').includes(s))
  check('① 尺寸预设：简历 794×1123；单据证书 794×1123、1123×794、1080×1350；数据大屏 1920×1080、2560×1440、3840×2160',
    has('resume', '794×1123') && has('document', '794×1123') && has('document', '1123×794') && has('document', '1080×1350') && has('bigscreen', '1920×1080') && has('bigscreen', '2560×1440') && has('bigscreen', '3840×2160'), JSON.stringify(presets))
  await shot('1b-新建-单据证书尺寸', 'pane')
  await evaluate(`(async () => { ${W8} document.querySelector('.np-sheet .np-x')?.click(); await w(500); document.querySelector('.ddp-newsheet .np-hd .back').click() })()`)
  await sleep(500)
  await leaveHome()

  // ② 两屏简历
  await say('OPEN-RESUME 打开简历')
  check('② 右侧栏打开两屏简历', await opened(path.join(D.resume, 'p1.html'), 2))
  ps = await settings()
  dv = await evaluate(devs)
  check('② 简历：两屏都认成简历、画幅 794x1123', ['p1.html', 'p2.html'].every((k) => JSON.stringify(ps[k]?.original) === JSON.stringify({ kind: 'resume', size: '794x1123' })) && dv.length === 2 && dv.every((d) => /k-resume/.test(d.cls) && /width: 794px; height: 1123px/.test(d.style)), JSON.stringify({ ps, dv: dv.map((d) => d.style) }))
  check('② 简历：像一张 A4 纸（宽高比约 0.707、圆角 ≤ 4、没有外框内衬）', dv.length === 2 && dv.every((d) => Math.abs(d.w / d.h - 794 / 1123) < 0.02 && d.radius <= 4 && /^0px/.test(d.pad)), JSON.stringify(dv))
  await shot('2a-简历两屏', 'pane')

  // ③ 简历两屏导出 PDF
  const ex = await exportPdf(D.resume)
  check('③ 导出面板说「2 页，794 × 1123」', /2 页.*794 × 1123/.test(ex.summary || ''), ex.summary)
  check('③ 简历 PDF：两页，每页 A4（595×842pt）', Array.isArray(ex.pages) && ex.pages.length === 2 && ex.pages.every(isA4), JSON.stringify(ex))

  // ② 数据大屏
  await say('OPEN-SCREEN 打开大屏')
  check('② 右侧栏打开数据大屏', await opened(path.join(D.screen, 'dash.html')))
  ps = await settings()
  dv = await evaluate(devs)
  const sr = await evaluate(stageRect)
  const big = dv[0] || {}
  check('② 数据大屏：认成数据大屏、画幅 1920x1080', JSON.stringify(ps['dash.html']?.original) === JSON.stringify({ kind: 'bigscreen', size: '1920x1080' }) && /k-bigscreen/.test(big.cls) && /width: 1920px; height: 1080px/.test(big.style), JSON.stringify({ ps, big }))
  check('② 数据大屏：缩小后 16:9 整屏都在右侧栏里', big.w > 0 && Math.abs(big.w / big.h - 16 / 9) < 0.02 && big.l >= sr.l - 1 && big.r <= sr.r + 1 && big.t >= sr.t - 1 && big.b <= sr.b + 1, JSON.stringify({ big, sr }))
  await shot('2c-数据大屏', 'pane')

  // 附加：没写死宽高的流式简历（画布里先按网页 1280×800 量）
  await say('OPEN-FLUID 打开流式简历')
  check('附加 右侧栏打开流式简历', await opened(path.join(D.fluid, 'a.html'), 2))
  ps = await settings()
  dv = await evaluate(devs)
  check('附加 流式简历（内容 1000px 高、一页放得下）：画幅还是 794x1123', JSON.stringify(ps['a.html']?.original) === JSON.stringify({ kind: 'resume', size: '794x1123' }), JSON.stringify({ a: ps['a.html']?.original, b: ps['b.html']?.original, dv: dv.map((d) => d.style) }))
  await shot('6-流式简历画幅', 'pane')
  const ex2 = await exportPdf(D.fluid)
  check('附加 流式简历 PDF：两页都是 A4', Array.isArray(ex2.pages) && ex2.pages.length === 2 && ex2.pages.every(isA4), JSON.stringify({ summary: ex2.summary, pages: ex2.pages }))
  // 附加：单个文件打开、内容 1300px 高（超出一页）的流式简历：按 794 宽量，看画幅会不会跟着内容变长
  await api('open', { target: path.join(D.tall, 'tall.html') })
  await until(`(document.querySelector('.ddp-addr')?.dataset.src || '').endsWith('tall.html')`, 15000)
  await sleep(3000)
  const stT = await stateOf()
  const tallSize = stT.pageSettings?.screens?.['tall.html']?.original
  check('附加 超出一页的流式简历（单个文件打开，内容 1300px）：画幅还是 794x1123', stT.scope === 'file' && JSON.stringify(tallSize) === JSON.stringify({ kind: 'resume', size: '794x1123' }), JSON.stringify({ scope: stT.scope, tallSize }))
  await shot('7-超出一页的流式简历', 'pane')
  const ex3 = await exportPdf(D.tall)
  check('附加 超出一页的流式简历 PDF：一页 A4', Array.isArray(ex3.pages) && ex3.pages.length === 1 && ex3.pages.every(isA4), JSON.stringify({ summary: ex3.summary, pages: ex3.pages }))

  let si
  // ④ 自己做的设计（简历，CC0）：许可问完以后照常给选 CC0 / CC BY，打包按钮能点（没被锁、也没一直禁用）
  check('④ 自己的简历：「我的」里找到它的「导出设计包」', (await workMenu('/resume', '导出设计包')) === true)
  await until(`document.querySelectorAll('.dd-sheet[data-sheet=pack] [role=radio]').length >= 2`, 8000)
  si = await evaluate(sheetInfo)
  const goOk = await evaluate(`(() => { const b = document.querySelector('.dd-sheet[data-sheet=pack] .dd-sf .dd-bt.pri'); return !!b && !b.disabled })()`)
  check('④ 自己的简历：打包面板给选 CC0 / CC BY，没有锁定，打包按钮能点', si?.sheet === 'pack' && !si.lock && si.radios.length === 2 && goOk, JSON.stringify({ si, goOk }))
  await evaluate(closeSheet)
  check('④ 自己的简历：「我的」里找到它的「投稿到市场」', (await workMenu('/resume', '投稿到市场')) === true)
  await until(`[...document.querySelectorAll('.dd-sheet[data-sheet=submit] [role=radio]')].some((x) => /CC0|随便用/.test(x.textContent))`, 10000)
  si = await evaluate(sheetInfo)
  check('④ 自己的简历：投稿面板授权给选 CC0 / CC BY，第一条确认是原创那句', si?.sheet === 'submit' && !si.lock && si.radios.some((x) => /CC0|随便用/.test(x)) && !/改写自开源模板/.test(si.text || ''), JSON.stringify({ lock: si?.lock, radios: si?.radios }))
  await evaluate(closeSheet)

  // ④ 开源改写件：整套
  await say('OPEN-MIT 打开开源报价单')
  check('④ 右侧栏打开开源报价单（design.json 写 MIT + derivedFrom）', await opened(path.join(D.mit, 'quote.html'), 2))
  const LOCK = 'MIT（改写自 github.com/example-org/open-quote-template），沿用原许可'
  check('④ 「我的」里找到它的「导出设计包」', (await workMenu('/mit-quote', '导出设计包')) === true)
  await until(`!!document.querySelector('.dd-sheet[data-sheet=pack] .dd-lock')`, 8000)
  si = await evaluate(sheetInfo)
  check('④ 打包：许可锁定显示「MIT（改写自 …）」，没有 CC0 / CC BY 可选', si?.sheet === 'pack' && si.lock === LOCK && !si.radios.length && !/CC0|CC BY/.test(si.text), JSON.stringify(si))
  await shot('4a-打包-许可锁定', 'pane')
  const r1 = await packNow()
  const z1 = takeZip('whole.zip')
  const i1 = z1 ? zipInfo(z1) : null
  check('④ 打包通过检查，存成 zip', /已存到/.test(r1) && !!z1, r1)
  check('④ 整套 zip：design.json 还是 MIT + derivedFrom 网址，ATTRIBUTION.md 在，两屏都在', i1 && i1.license === 'MIT' && i1.derivedFrom === 'https://github.com/example-org/open-quote-template' && i1.attr && /署名/.test(i1.attrText) && i1.screens.length === 2, JSON.stringify(i1))
  await shot('4b-打包-完成', 'pane')
  await evaluate(closeSheet)
  check('④ 「我的」里找到它的「投稿到市场」', (await workMenu('/mit-quote', '投稿到市场')) === true)
  await until(`!!document.querySelector('.dd-sheet[data-sheet=submit] .dd-lock')`, 8000)
  si = await evaluate(sheetInfo)
  check('④ 投稿到市场：许可锁定显示「MIT（改写自 …）」，授权那栏没有 CC0 / CC BY 可选', si?.sheet === 'submit' && si.lock === LOCK && si.radios.every((x) => !/CC|随便用|署名/.test(x)), JSON.stringify({ lock: si?.lock, radios: si?.radios }))
  check('④ 投稿到市场：第一条确认换成「改写自开源模板」那句', /改写自开源模板/.test(si?.text || ''), (si?.text || '').slice(0, 300))
  await shot('4c-投稿到市场-许可锁定', 'pane')
  await evaluate(closeSheet) // 不投

  // ④ 只打一屏：另一份从没按目录打开过的，按单个文件打开
  const one = await api('open', { target: path.join(D.mitOne, 'quote.html') })
  await sleep(3000)
  const st1 = await stateOf()
  check('④ 只打一屏：按单个文件打开（scope=file，只有 quote.html）', st1.scope === 'file' && JSON.stringify(st1.pages) === '["quote.html"]', JSON.stringify({ err: one?.error, scope: st1.scope, pages: st1.pages }))
  check('④ 只打一屏：「我的」里找到它的「导出设计包」', (await workMenu('/mit-one', '导出设计包')) === true)
  await until(`!!document.querySelector('.dd-sheet[data-sheet=pack] .dd-lock')`, 8000)
  si = await evaluate(sheetInfo)
  check('④ 只打一屏：打包许可同样锁定', si?.sheet === 'pack' && si.lock === LOCK && !si.radios.length, JSON.stringify(si))
  await shot('4d-只打一屏-许可锁定', 'pane')
  const r2 = await packNow()
  const z2 = takeZip('one.zip')
  const i2 = z2 ? zipInfo(z2) : null
  check('④ 只打一屏 zip：只有 quote.html 一屏，许可 MIT + derivedFrom，ATTRIBUTION.md 在', /已存到/.test(r2) && i2 && i2.license === 'MIT' && i2.derivedFrom === 'https://github.com/example-org/open-quote-template' && i2.attr && JSON.stringify(i2.screens) === '["quote.html"]' && !i2.files.includes('terms.html'), JSON.stringify({ r2, i2 }))
  await shot('4e-只打一屏-完成', 'pane')
  await evaluate(closeSheet)
  // 导出 → HTML / ZIP 页签里的「发整套文件」那栏
  await leaveHome()
  const hz = await evaluate(`(async () => { ${W8}
    const b = [...document.querySelectorAll('.dd-cvbar .ddp-btn')].find((x) => x.getClientRects().length && x.dataset.tip === '导出'); b.click()
    for (let i = 0; i < 40 && !document.querySelector('.dd-sheet[data-sheet=export]'); i++) await w(100)
    const tb = [...document.querySelectorAll('.dd-sheet .dd-tabs [role=tab]')].find((x) => /HTML/.test(x.textContent)); tb.click()
    for (let i = 0; i < 40 && !document.querySelector('.dd-sheet .dd-lock'); i++) await w(100)
    return { lock: document.querySelector('.dd-sheet .dd-lock')?.textContent || '', radios: [...document.querySelectorAll('.dd-sheet [role=radio]')].map((x) => x.textContent.trim()) } })()`)
  check('④ 导出 → HTML / ZIP 页签：许可同样锁定', hz.lock === LOCK && !hz.radios.length, JSON.stringify(hz))
  await shot('4f-导出HTMLZIP-许可锁定', 'pane')
  await evaluate(closeSheet)

  // ⑤ 设计市场：离线种子里改成 MIT 的那条
  const title = ctx.mitEntry?.title?.zh || ''
  await goHome()
  await tab('素材库')
  await until(`[...document.querySelectorAll('.ddp-page.current .ddp-assetcard')].some((c) => c.querySelector('.identity b')?.textContent.trim() === ${JSON.stringify(title)})`, 15000)
  const cardMeta = await evaluate(`(() => { const c = [...document.querySelectorAll('.ddp-page.current .ddp-assetcard')].find((c) => c.querySelector('.identity b')?.textContent.trim() === ${JSON.stringify(title)}); return c ? c.querySelector('.foot').innerText.replace(/\\n/g, ' ') + ' ' + (c.querySelector('abbr.lic')?.getAttribute('aria-label') || '') : '' })()`)
  check('⑤ 市场列表：MIT 那条的说明行正常（可商用、要署名，没有 undefined）', /可商用/.test(cardMeta) && /署名/.test(cardMeta) && !/undefined|null/.test(cardMeta), cardMeta)
  await shot('5a-市场列表', 'pane')
  await evaluate(`(() => { const c = [...document.querySelectorAll('.ddp-page.current .ddp-assetcard')].find((c) => c.querySelector('.identity b')?.textContent.trim() === ${JSON.stringify(title)}); c.querySelector('button.asset-open').click() })()`)
  await until(`!!document.querySelector('.ddp-page.current .ddp-mkd .qback')`, 8000)
  await sleep(1500)
  // 许可收进规格表：格子里写短的，完整那句在「?」里
  const detail = await evaluate(`(async () => { ${W8} const d = document.querySelector('.ddp-page.current .ddp-mkd .dr-specs>[data-k=lic]'); if (!d) return ''; d.querySelector('button')?.click(); await w(400); return d.innerText + ' ' + [...d.querySelectorAll('*')].flatMap((x) => [x.getAttribute('aria-label'), x.dataset.tip, x.dataset.tipD, x.title]).filter(Boolean).join(' ') })()`)
  check('⑤ 市场详情：许可那行是「MIT（改写自 github.com/example-org/bookshop-template）：可商用…ATTRIBUTION.md…」', /MIT（改写自 github\.com\/example-org\/bookshop-template）/.test(detail) && /ATTRIBUTION\.md/.test(detail) && !/undefined/.test(detail), detail.slice(0, 600))
  await shot('5b-市场详情', 'pane')
}
