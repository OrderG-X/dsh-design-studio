// 首页「组件库」（2.0）：assets/motion/<id>.html，一个文件一个能摸的动效组件（写法见 _review 里的《组件库-写法规矩》）
//   listMotion()          → [{ id, zh, en, cat, desc, desc_en, needs, play, hint, hint_en, source, prompt, prompt_en }]（按 FIRST + 分类顺序）
//   motionFile(id)        → 那个组件的源码（只认清单里的 id）
//   lintMotion(code, id)  → 写法问题列表（测试用，空 = 过）
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const MOTION_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'motion')
export const MOTION_CATS = ['mobile', 'shop', 'web', 'chart', 'embedded', 'ai', 'bg', 'button', 'input', 'slider', 'nav', 'card', 'gesture', 'loading', 'text']
const FIRST = ['like-jelly', 'dock-magnify', 'dial-knob', 'token-stream']
const OK_SRC = ['magicuidesign/magicui', 'codse/animata', 'nolly-studio/cult-ui', 'ibelick/motion-primitives', 'uiverse-io/galaxy', 'tobiasahlin/SpinKit', 'educlopez/smoothui', 'unovue/inspira-ui', 'youzan/vant', 'youzan/vant-weapp', 'guanmo-ai/ui-moments', 'framework7io/framework7', 'konstaui/konsta', 'saadeghi/daisyui', 'markmead/hyperui', 'ChartsCSS/charts.css', 'dip/cmdk', 'Tencent/weui', 'Tencent/tdesign-miniprogram', 'Tencent/tdesign-miniprogram-starter-retail', 'vineethtrv/css-loader', 'emilkowalski/sonner', 'emilkowalski/vaul', 'pacocoursey/cmdk', 'origin-space/originui', 'shadcn-ui/ui']
const ID_RE = /^[a-z][a-z0-9-]{1,40}$/

export function readMeta (code) {
  const m = code.match(/<script type="application\/json" id="meta">([\s\S]*?)<\/script>/)
  if (!m) return null
  try { return JSON.parse(m[1]) } catch { return null }
}

let cache = null
export function listMotion (dir = MOTION_DIR) {
  if (cache && cache.dir === dir) return cache.list
  let names = []
  try { names = fs.readdirSync(dir).filter((f) => f.endsWith('.html') && ID_RE.test(f.slice(0, -5))) } catch {}
  const list = []
  for (const f of names) {
    const meta = readMeta(fs.readFileSync(path.join(dir, f), 'utf8'))
    if (!meta || meta.id !== f.slice(0, -5)) continue
    const { id, zh, en, cat, desc, desc_en: descEn, needs, play, hint, hint_en: hintEn, source, prompt, prompt_en: promptEn } = meta
    list.push({ id, zh, en, cat, desc, desc_en: descEn || '', needs, play, hint, hint_en: hintEn || '', source: source || null, prompt, prompt_en: promptEn || '' })
  }
  const rank = (c) => { const i = FIRST.indexOf(c.id); return i >= 0 ? i : 100 + MOTION_CATS.indexOf(c.cat) }
  list.sort((a, b) => rank(a) - rank(b) || a.id.localeCompare(b.id))
  cache = { dir, list }
  return list
}

export function motionFile (id, dir = MOTION_DIR) {
  if (!ID_RE.test(String(id)) || !listMotion(dir).some((c) => c.id === id)) return null
  try { return fs.readFileSync(path.join(dir, id + '.html'), 'utf8') } catch { return null }
}

const ALIAS = {
  旋钮: 'slider', 滑块: 'slider', 按钮: 'button', 导航: 'nav', 标签栏: 'nav', 侧栏: 'nav',
  卡片: 'card', 卡片叠: 'card-stack-swipe', 堆叠: 'gesture', 手势: 'gesture', 抽屉: 'gesture', 弹窗: 'gesture', 输入: 'input',
  开关: 'input', 表单: 'input', 图表: 'chart', 数据: 'chart', 电商: 'shop', 商品: 'shop',
  购物车: 'shop', 移动: 'mobile', 手机: 'mobile', 网页: 'web', 嵌入式: 'embedded',
  仪表: 'embedded', 加载: 'loading', 骨架: 'loading', 文字: 'text', 标题: 'text', 背景: 'bg',
}

function queryTerms (query) {
  const q = String(query || '').slice(0, 200).toLowerCase().trim()
  if (!q) return []
  const tokens = q.split(/[\s,，、;；:：/|+&()（）\[\]【】"'“”]+/).filter((t) => /[a-z0-9\u4e00-\u9fff]/.test(t) && (t.length >= 2 || /[\u4e00-\u9fff]/.test(t)))
  const terms = new Set(tokens)
  for (const [k, v] of Object.entries(ALIAS)) {
    if (q.includes(k)) { terms.add(k); terms.add(v) }
  }
  return [...terms]
}

function termScore (c, t) {
  const id = c.id.toLowerCase()
  if (id === t) return 100
  let s = 0
  if (id.includes(t)) s = Math.max(s, 60)
  if (String(c.zh || '').toLowerCase().includes(t) || String(c.en || '').toLowerCase().includes(t)) s = Math.max(s, 50)
  if (c.cat === t || String(c.cat || '').toLowerCase().includes(t)) s = Math.max(s, 30)
  if (String(c.desc || '').toLowerCase().includes(t) || String(c.desc_en || '').toLowerCase().includes(t)) s = Math.max(s, 20)
  if (String(c.prompt || '').toLowerCase().includes(t) || String(c.prompt_en || '').toLowerCase().includes(t)) s = Math.max(s, 10)
  return s
}

/** 离线检索内置动效组件：支持 category / needs 筛选与中英文多关键词打分 */
export function searchMotion ({ query = '', category = '', needs = '', count = 10 } = {}, dir = MOTION_DIR) {
  let list = listMotion(dir)
  if (category) {
    if (!MOTION_CATS.includes(category)) return []
    list = list.filter((c) => c.cat === category)
  }
  if (needs) {
    if (needs !== 'css' && needs !== 'js') return []
    list = list.filter((c) => c.needs === needs)
  }
  const n = count == null || count === '' ? NaN : Number(count)
  const lim = Number.isFinite(n) ? Math.min(20, Math.max(1, Math.floor(n))) : 10
  const rawQuery = String(query || '').trim()
  const terms = queryTerms(rawQuery)
  if (!rawQuery) return list.slice(0, lim)
  if (!terms.length) return []
  const ranked = []
  list.forEach((c, i) => {
    const score = terms.reduce((sum, t) => sum + termScore(c, t), 0)
    if (score > 0) ranked.push({ c, i, score })
  })
  ranked.sort((a, b) => b.score - a.score || a.i - b.i)
  return ranked.slice(0, lim).map((x) => x.c)
}

function stageInner (code) {
  const open = '<div class="stage-fit">'
  const i = code.indexOf(open)
  if (i < 0) return ''
  const start = i + open.length
  let depth = 1
  const re = /<!--[\s\S]*?-->|<div(?=\s|>|\/)(?:[^>"']|"[^"]*"|'[^']*')*>|<\/div\s*>/gi
  re.lastIndex = start
  let m
  while ((m = re.exec(code))) {
    if (m[0].startsWith('<!--')) continue
    if (m[0][1] === '/') depth--
    else if (!/\/\s*>$/.test(m[0])) depth++
    if (depth === 0) return code.slice(start, m.index).trim()
  }
  return ''
}

/** 取出单个组件干净的 HTML / CSS / JS（剥掉演示舞台外壳），只认清单里的 id */
export function extractMotionSnippet (id, dir = MOTION_DIR) {
  const code = motionFile(id, dir)
  if (!code) return null
  const meta = readMeta(code)
  if (!meta) return null
  const st = code.match(/<style data-comp>([\s\S]*?)<\/style>/)
  const sc = code.match(/<script data-comp>([\s\S]*?)<\/script>/)
  const html = stageInner(code)
  let css = st ? st[1].trim() : ''
  const js = sc ? sc[1].trim() : ''
  const usesHidden = /<[a-z][^>]*\shidden(?=[\s>=/])/i.test(html) || /\.hidden\s*=|(?:set|toggle)Attribute\(\s*['"]hidden/.test(js)
  if (usesHidden && !/\[hidden\]\s*\{[^}]*display\s*:\s*none\s*!important/.test(css)) {
    css += `\n.c-${meta.id} [hidden]{display:none!important}`
  }
  return { meta, html, css, js }
}

const len = (s) => [...(s || '')].length
export function lintMotion (raw, id) {
  const code = raw.replace(/\r/g, '') // Windows 检出会变 CRLF，大小按 LF 算
  const bad = []; const meta = readMeta(code)
  if (!meta) return ['没有 meta 或不是合法 JSON']
  for (const k of ['id', 'zh', 'en', 'cat', 'desc', 'desc_en', 'needs', 'play', 'hint', 'hint_en', 'prompt', 'prompt_en']) if (!meta[k]) bad.push('meta 缺 ' + k)
  if (!('source' in meta)) bad.push('meta 缺 source')
  if (meta.id !== id) bad.push('meta.id 和文件名不一致')
  if (!MOTION_CATS.includes(meta.cat)) bad.push('cat 不认识：' + meta.cat)
  if (!['css', 'js'].includes(meta.needs)) bad.push('needs 只能是 css / js')
  if (!['auto', 'hover', 'press', 'drag'].includes(meta.play)) bad.push('play 不认识')
  if (len(meta.zh) > 6) bad.push('zh 超过 6 个字')
  if (len(meta.hint) > 6) bad.push('hint 超过 6 个字')
  if (len(meta.hint_en) > 20) bad.push('hint_en 超过 20 个字母')
  if (/[\u4e00-\u9fff]/.test((meta.desc_en || '') + (meta.hint_en || '') + (meta.prompt_en || ''))) bad.push('desc_en / hint_en / prompt_en 里有中文')
  if (len(meta.prompt_en) > 0 && (len(meta.prompt_en) < 120 || len(meta.prompt_en) > 480)) bad.push('prompt_en 要 120–480 个字符')
  if (len(meta.prompt) < 60 || len(meta.prompt) > 360) bad.push('prompt 要 60–360 字')
  if (meta.needs === 'css' && /<script data-comp>/.test(code)) bad.push('needs 写 css 却有 <script data-comp>')
  if (meta.needs === 'js' && !/<script data-comp>/.test(code)) bad.push('needs 写 js 却没有 <script data-comp>')
  if (meta.source) {
    const s = meta.source
    for (const k of ['name', 'url', 'license', 'author']) if (!s[k]) bad.push('source 缺 ' + k)
    if (!OK_SRC.some((r) => String(s.url || '').toLowerCase().startsWith('https://github.com/' + r.toLowerCase() + '/blob/'))) bad.push('source.url 要是白名单仓库里的具体文件')
    if (s.license !== 'MIT') bad.push('source 许可不是 MIT')
    if (!/改写自/.test(code)) bad.push('改写的组件要写「改写自 …」出处注释')
  }
  const kb = Buffer.byteLength(code.replace(/<script type="application\/json" id="meta">[\s\S]*?<\/script>/, '')) / 1024; const cap = meta.source ? 16 : 12 // meta（中英说明、配方）不算
  if (kb > cap) bad.push(`文件 ${kb.toFixed(1)}KB，超过 ${cap}KB`)
  // 下面三条是桌面版 / 真实打字踩过的坑
  const markup = (code.match(/class="stage-fit"[\s\S]*?(?=<script)/) || [''])[0]
  const script = (code.match(/<script data-comp>([\s\S]*?)<\/script>/) || ['', ''])[1]
  const typing = /<textarea\b|contenteditable|<input\b(?![^>]*type="(?:checkbox|radio|range|color|file)")[^>]*>/.test(markup)
  if (/type="submit"|addEventListener\(\s*['"]submit['"]|requestSubmit|\.submit\(\)/.test(code) || /<form\b(?:(?!<\/form>)[\s\S])*?<button\b(?![^>]*\btype=)/.test(markup)) bad.push('别靠表单提交：组件页在沙盒里，submit 事件根本不触发；按钮写 type="button"，回车在 keydown 里处理')
  if (typing && /\binnerHTML\s*\+?=/.test(script)) bad.push('有输入框的组件别用 innerHTML：用户打的字会被当网页代码；用 createElement + textContent，或把内容写在页面里只切显示')
  if (typing && /['"]Enter['"]/.test(script) && !/isComposing/.test(script)) bad.push('管回车要挡住拼音没上屏的那一下：if (e.isComposing) 时不算确认')
  if ((/<[a-z][^>]*\shidden(?=[\s>=/])/.test(markup) || /\.hidden\s*=|(?:set|toggle)Attribute\(\s*['"]hidden/.test(script)) && !/\[hidden\]\s*\{[^}]*display\s*:\s*none\s*!important/.test(code)) bad.push('用了 hidden 就要写 [hidden]{display:none!important}：不然后面某条 display 会把它盖掉，藏不住')
  for (const t of ['<style data-stage>', '<style data-comp>', '<script data-stage>', 'class="stage-fit"', '只改这一段']) if (!code.includes(t)) bad.push('缺 ' + t)
  if (!code.includes('if (innerWidth > 0 && innerHeight > 0)') || !code.includes('new ResizeObserver(fit).observe(root)')) bad.push('舞台缩放要挡住 0 宽高、框变化时重算（桌面版会卡成空白）')
  if (!new RegExp(`class="c-${id}[" ]`).test(code) || !code.includes(`data-comp="${id}"`)) bad.push('根元素 class / data-comp 不对')
  if (!/@media\s*\(prefers-reduced-motion:\s*reduce\)/.test(code)) bad.push('缺减少动效')
  if (/localStorage|sessionStorage|indexedDB/.test(code)) bad.push('用了浏览器存储')
  if (/<[a-z][^>]*\son[a-z]+\s*=/i.test(code)) bad.push('有行内事件')
  if (/(src|href)\s*=\s*["']?(https?:)?\/\//i.test(code) || /url\(\s*["']?(https?:)?\/\//i.test(code) || /@import/.test(code) || /\bfetch\(|XMLHttpRequest|WebSocket|EventSource/.test(code)) bad.push('联网了')
  const st = code.match(/<style data-comp>([\s\S]*?)<\/style>/)
  if (st) {
    let css = st[1].replace(/\/\*[\s\S]*?\*\//g, '')
    css = css.replace(/@keyframes\s+[\w-]+\s*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '')
    const sels = []; css.replace(/([^{}]+)\{/g, (_, s) => { s = s.trim(); if (s && !s.startsWith('@')) sels.push(...s.split(',').map((x) => x.trim())); return '' })
    const wrong = sels.filter((s) => !s.startsWith(`.c-${id}`))
    if (wrong.length) bad.push('样式选择器没以 .c-' + id + ' 开头：' + wrong.slice(0, 3).join(' / '))
    const kf = [...st[1].matchAll(/@keyframes\s+([\w-]+)/g)].map((x) => x[1])
    const loose = kf.filter((k) => !k.startsWith(id + '-') && !(k.includes('-') && st[1].includes('.' + k.split('-')[0] + '-')))
    if (loose.length) bad.push('@keyframes 没带组件前缀：' + loose.join(' / '))
  }
  return bad
}
