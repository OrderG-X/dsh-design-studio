/**
 * 设计稿静态质量与规范检查器（无浏览器也能跑；接入 check_design 末尾，也可供独立探针与 CI 复用）。
 *
 * 把过去散落在 SKILL.md / references/*.md 里可机械判定的一批硬规则转为可执行 lint：
 * - 外网图片 / 外网字体 URL（禁外链）
 * - 无交互静态载体中的 <script> / on* 事件
 * - 缺失 <meta name="dsh-design">、占位文案与典型 AI 口号、图标位 Emoji
 * - history.back() 误用（应改 <a data-back>）
 * - tokens.css 漏引、占位色板、常规控件写死色与重复视觉装饰
 * - resume / document 真实个人信息（复用 policy.js personalAll）与仿造发票 / 18 位信用代码
 * - mock.json 存在时误用 localStorage / sessionStorage
 * - design.json 的 screens 清单与实际屏文件失步
 * - dshplugin / framed 自写 <style> 漏加 [data-slot="main"] 前缀
 * - embedded 使用 vw/vh/rem 单位，或中文界面仅写系统字体未用 use_fonts
 * - email 使用 flex/grid 或非 @media <style> 规则
 * - Home Assistant .ha-card 嵌套卡片、库字体超过 2 款
 */
import fs from 'node:fs'
import path from 'node:path'
import { personalAll, metaKind } from './gallery/policy.js'
import { tokenize } from './gallery/html.js'
import { cssTokens } from './gallery/css.js'
import { resolveInRoot } from './serve.js'
import { libFontsUsed } from './tweaks.js'
import { parseColor, tokensOf } from './system.js'
import { libIdsNamed, loadFontIndex } from './fonts.js'
import { parseMeta } from './look.js'

const MAX_READ = 512 * 1024
const STATIC_NO_SCRIPT = new Set(['bigscreen', 'resume', 'document', 'poster', 'slides', 'email', 'diagram'])
const NO_TOKEN_CHECK = new Set(['email', 'dshplugin', 'framed', 'diagram'])

const EXT_IMG_RE = /<img\b[^>]*\bsrc\s*=\s*["']?(?:https?:)?\/\/[^"'\s>]+/i
const EXT_CSS_LINK_RE = /<link\b[^>]*\brel\s*=\s*["']?[^"'>]*\bstylesheet\b[^>]*\bhref\s*=\s*["']?(?:https?:)?\/\/[^"'\s>]+|<link\b[^>]*\bhref\s*=\s*["']?(?:https?:)?\/\/[^"'\s>]+[^>]*\brel\s*=\s*["']?[^"'>]*\bstylesheet\b/i
const EXT_CSS_URL_RE = /@import\s+(?:url\(\s*)?["']?(?:https?:)?\/\/|url\(\s*["']?(?:https?:)?\/\//i
const SCRIPT_TAG_RE = /<script\b(?![^>]*\btype\s*=\s*["']?(?:application\/(?:ld\+)?json|importmap)["']?)[^>]*>/i
const INLINE_HANDLER_RE = /\bon(?:click|load|error|change|input|submit|keydown|keyup|mouseover|focus|blur)\s*=/i
const HISTORY_BACK_RE = /\bhistory\.(?:back\s*\(|go\s*\(\s*-1\s*\))/i

const PLACEHOLDER_RE = /\b(?:lorem\s+ipsum|dolor\s+sit\s+amet|placeholder\s+text|sample\s+text)\b|标题一|标题二|示例文字|占位文字|这里写简介|请输入内容示例/i
const AI_SLOP_RE = /\b(?:powered\s+by\s+ai|unlock\s+the\s+power|supercharge\s+your|seamless\s+experience)\b|一站式(?:解决|平台|服务)|极致体验|全方位赋能|智能赋能/i
// 常见被拿来替代图标的 UI Emoji（放在按钮/导航/图标容器里或独立文字节点）
const UI_EMOJI_RE = /[\u{1F300}-\u{1F6FF}\u{1F900}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u
const USCC_RE = /\b[0-9A-HJ-NPQRTUWXY]{2}\d{6}[0-9A-HJ-NPQRTUWXY]{10}\b/
const FAKE_INVOICE_RE = /增值税(?:专用|普通)发票|全国统一发票监制章|国家税务总局监制/
const STORAGE_RE = /\b(?:localStorage|sessionStorage)\b|\bwindow\.name\s*=/
const VALID_MOCK_ATTRS = new Set(['data-mock-text', 'data-mock-show', 'data-mock-each', 'data-mock-item', 'data-mock-attr', 'data-mock-class', 'data-mock-set', 'data-mock-model', 'data-mock-reset'])
const MOCK_ATTR_RE = /\b(data-mock-[a-z][a-z0-9-]*)\b/gi
const DIY_COMP_CE_RE = /customElements\.define\s*\(\s*['"]c-/i
const SYNC_XHR_RE = /\bXMLHttpRequest\b[\s\S]{0,240}\.open\s*\([^)]*,\s*false\s*\)/i
const EMBED_BAD_UNIT_RE = /^[+-]?(?:\d*\.)?\d+(?:e[+-]?\d+)?(?:vw|vh|dvh|svh|lvh|rem)$/i
const EMBED_SYS_ZH_FONT_RE = /font-family\s*:[^;{}]*(?:PingFang|Hiragino|Microsoft\s+YaHei|微软雅黑|SimHei|SimSun|Heiti)/i
const EMBED_WEB_FX_RE = /\b(?:radial-gradient|conic-gradient)\s*\(|@keyframes\b|\banimation(?:-name)?\s*:(?!\s*none\b)|\bfilter\s*:(?!\s*none\b)/i
const EMBED_LIN_GRAD_RE = /\blinear-gradient\s*\(/gi
const EMBED_DEMO_TOGGLE_RE = /<(?:button|a|label|span|div)\b[^>]*>[^<]{0,20}(?:超温演示|超温演练|模拟超温|报警测试|演示模式|模拟告警|模拟报警|故障演示)[^<]{0,20}<\/(?:button|a|label|span|div)>/i
const EMBED_TELEMETRY_RE = /\d+(?:\.\d+)?\s*(?:°C|℃|%|L\/min|bar|MPa|kPa|kW|μS|mS|rpm|Hz)/i
const CJK_RE = /[\u4e00-\u9fff]/

function readSafe(file) {
  try {
    const st = fs.lstatSync(file)
    if (!st.isFile() || st.size > MAX_READ) return ''
    return fs.readFileSync(file, 'utf8')
  } catch { return '' }
}

function listHtml(root) {
  try {
    return fs.readdirSync(root)
      .filter((n) => /\.html?$/i.test(n) && !n.startsWith('.') && !n.startsWith('_'))
      .filter((n) => { try { return fs.lstatSync(path.join(root, n)).isFile() } catch { return false } })
      .sort()
  } catch { return [] }
}

function stripTags(html) {
  return String(html)
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|template|svg)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** 文字中看不见的联系方式也会跟着设计稿发出去。 */
export function contactHrefPII(tags) {
  return tags.flatMap(({ type, tag }) => {
    const href = type === 'tag' ? tag.attrs.find((a) => a.name === 'href')?.value.trim() : ''
    const value = /^(?:mailto|tel):([^?]*)/i.exec(href || '')?.[1]
    if (!value) return []
    let decoded = value
    try { decoded = decodeURIComponent(value) } catch { /* 仍检查原始值 */ }
    return personalAll(decoded)
  })
}

function stylesInHtml(html) {
  const out = []
  for (const m of String(html).matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)) out.push(m[1])
  return out
}

/** 提取顶层及分组规则里的样式选择器，用于作用域和邮件检查。 */
function topRules(css) {
  const tokens = cssTokens(css)
  const out = []
  function collect(from, to, inMedia) {
    let i = from
    while (i < to) {
      while (i < to && ['ws', 'comment', ';', '}'].includes(tokens[i].t)) i++
      if (i === to) break
      const start = i
      while (i < to && !['{', '}', ';'].includes(tokens[i].t)) i++
      if (i === to || tokens[i++].t !== '{') continue
      const open = i - 1
      let depth = 1
      while (i < to && depth) {
        const { t } = tokens[i++]
        if (t === '{') depth++
        if (t === '}') depth--
      }
      const first = tokens[start]
      if (first.t === 'at') {
        const name = first.v.toLowerCase()
        if (['media', 'supports', 'layer', 'container'].includes(name)) collect(open + 1, depth ? i : i - 1, inMedia || name === 'media')
      } else {
        const sel = tokens.slice(start, open).map(({ t, s, e }) => t === 'comment' ? ' ' : css.slice(s, e)).join('').trim()
        if (sel) out.push({ sel, inMedia })
      }
    }
  }
  collect(0, tokens.length, false)
  return out
}

function hasEmbeddedUnit(css) {
  return cssTokens(css).some(({ t, v }) => t === 'num' && EMBED_BAD_UNIT_RE.test(v))
}

function splitSelectors(text) {
  const parts = []
  let start = 0, depth = 0, quote = ''
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (ch === '\\') { i++; continue }
    if (quote) { if (ch === quote) quote = ''; continue }
    if (ch === '"' || ch === "'") quote = ch
    else if (ch === '(' || ch === '[') depth++
    else if (ch === ')' || ch === ']') depth--
    else if (ch === ',' && depth === 0) { parts.push(text.slice(start, i)); start = i + 1 }
  }
  parts.push(text.slice(start))
  return parts.map((s) => s.trim()).filter(Boolean)
}

function cssImports(css) {
  return [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/@import\s+(?:url\(\s*)?(?:"([^"]+)"|'([^']+)'|([^\s;)]+))/gi)]
    .map((m) => m[1] ?? m[2] ?? m[3])
}

function localStyles(root, refs, texts) {
  const linked = new Set()
  for (const [href, from] of refs) {
    try {
      if (!href || /^(?:[a-z][a-z0-9+.-]*:|\/\/|\\)/i.test(href.trim())) continue
      const url = new URL(href, 'http://lint.invalid/' + from.split('/').map(encodeURIComponent).join('/'))
      if (url.origin !== 'http://lint.invalid') continue
      const hit = resolveInRoot(root, url.pathname)
      if (!hit?.real || !/\.css$/i.test(hit.abs)) continue
      const rel = path.relative(root, hit.abs).split(path.sep).join('/')
      if (linked.has(rel) || linked.size >= 200) continue
      linked.add(rel)
      if (!texts.has(rel)) texts.set(rel, readSafe(hit.abs))
      for (const imported of cssImports(texts.get(rel))) refs.push([imported, rel])
    } catch { /* 无法解析的链接不读取 */ }
  }
  return linked
}

// 只认浅色 :root 的起手配色，避免把深色覆盖、注释或单个巧合色当成默认设计。
const PALETTE_KEYS = ['bg', 'primary', 'accent', 'surface', 'surface-2', 'text', 'muted', 'line', 'primary-ink']
const STARTERS = [
  ['#fafaf9', '#2563eb', '#0d9488', '#ffffff', '#f4f4f5', '#18181b', '#52525b', '#e4e4e7', '#ffffff'],
  ['oklch(98.5% 0.006 85)', 'oklch(55% 0.15 45)', 'oklch(70% 0.12 160)', 'oklch(100% 0 0)', 'oklch(96% 0.01 85)',
    'oklch(22% 0.02 60)', 'oklch(50% 0.02 60)', 'oklch(91% 0.01 85)', 'oklch(99% 0 0)'],
]
function stripAtMedia(css) {
  let out = '', i = 0
  while (i < css.length) {
    const m = css.slice(i).match(/@media\b[^{]*\{/i)
    if (!m) { out += css.slice(i); break }
    out += css.slice(i, i + m.index)
    i += m.index + m[0].length
    let depth = 1
    while (i < css.length && depth > 0) {
      if (css[i] === '{') depth++
      else if (css[i] === '}') depth--
      i++
    }
  }
  return out
}
function starterPalette(css) {
  // 只检查顶层（非 @media）的 :root；@media (prefers-color-scheme: dark) { :root { … } } 不算定制浅色。
  const top = stripAtMedia(css.replace(/\/\*[\s\S]*?\*\//g, ' '))
  const roots = top.match(/:root\s*\{[^{}]*--color-[^{}]*\}/gi)
  if (roots?.length > 1) return false
  const vars = tokensOf(top)
  const colors = PALETTE_KEYS.map((key) => vars['--color-' + key]?.trim().toLowerCase().replace(/\s+/g, ' '))
  if (!colors[0] || !colors[1]) return false
  return STARTERS.some((palette) => colors.every((value, i) => !value || value === palette[i]))
}

const VOID_TAG = /^(area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/

// 只在同一父元素下数装饰，避免把不同章节的眉标、不同记录的状态列累加。SVG 与模板不参与视觉检查。
function visualMarkup(tags) {
  const styles = []
  const stack = [{}]
  let repeated
  for (const [i, { type, tag, raw, text }] of tags.entries()) {
    if (type === 'endtag') {
      if (stack.at(-1).name === tag.name) stack.pop()
      continue
    }
    const parent = stack.at(-1)
    if (raw === 'style' && !parent.skip) styles.push(text)
    if (type !== 'tag') continue
    const skip = parent.skip || /^(svg|template)$/.test(tag.name)
    const structured = parent.structured || /^(table|nav|ul|ol|select|a|button)$/.test(tag.name) ||
      tag.attrs.some((a) => /^(hidden|role|onclick|tabindex|for)$/.test(a.name))
    if (!tag.selfClosing && !VOID_TAG.test(tag.name)) stack.push({ name: tag.name, skip, structured })
    if (skip) continue
    const inline = tag.attrs.find((a) => a.name === 'style')?.value
    if (inline) styles.push(tag.name + '{' + inline + '}')
    // 带子结构的设备状态、计数器等不算简单的装饰短标。
    if (structured || !/^(span|div|p|small|b|em|strong|label|i)$/.test(tag.name) || tags[i + 1]?.type === 'tag') continue
    const cls = tag.attrs.find((a) => a.name === 'class')?.value || ''
    const name = cls.split(/\s+/).find((c) => /^(eyebrow|pill|badge)$/i.test(c))?.toLowerCase()
    if (!name) continue
    parent[name] = (parent[name] || 0) + 1
    if (parent[name] >= 5) repeated = [name, parent[name]]
  }
  return { css: styles.join('\n'), repeated }
}

function hasGradientTitle(css) {
  if (!/background-clip\s*:\s*text/i.test(css)) return false
  for (const [, selector, body] of css.matchAll(/(?:^|(?<=[{}]))([^{}]+)\{([^{}]*)\}/g)) {
    if (/\b(?:h[12]|headline|title|gradient-text)\b/i.test(selector) &&
        /(?:^|;)\s*(?:-webkit-)?background-clip\s*:\s*text\b/i.test(body) &&
        /(?:^|;)\s*background(?:-image)?\s*:[^;]*\b(?:linear|radial|conic)-gradient\(/i.test(body)) return true
  }
  return false
}

// 试穿工具 hardColors 仍按色值计数。静态检查按声明计数，渐变、透明叠层和 SVG 绘制不算写死的控件色。
function solidUiColors(css) {
  let solid = 0, total = 0
  for (const [, value] of css.matchAll(/(?:^|[;{])\s*(?:color|background(?:-color)?|border(?:-(?:top|right|bottom|left|block|inline)(?:-start|-end)?)?(?:-color)?|outline(?:-color)?|accent-color|caret-color)\s*:\s*([^;{}]+)/gi)) {
    if (/\b(?:var|[\w-]*gradient|color-mix)\(/i.test(value)) { total++; continue }
    const color = /(?:^|\s)(#[\da-f]{3,8}|(?:rgba?|hsla?|oklch)\([^()]*\)|white|black|red|blue|green|gr[ae]y|orange)(?=\s|!|$)/i.exec(value)?.[1]
    if (!color) continue
    total++
    if (parseColor(color)?.[3] === 1) solid++
  }
  return { solid, total }
}

/** 检查图标位 / 按钮 / 导航文本中的 Emoji（避免拿 Emoji 当图标） */
function hasIconEmoji(html) {
  const clean = String(html).replace(/<!--[\s\S]*?-->/g, ' ').replace(/<(script|style|template)\b[\s\S]*?<\/\1>/gi, ' ')
  // 1) 类名含 icon/ico/badge/nav/tab/btn 的短元素内含 emoji；2) <button>/<a>/<nav> 内部短标签含 emoji
  for (const m of clean.matchAll(/<(?:span|i|div|em|b|button|a)\b([^>]*)>([^<]{1,24})<\/(?:span|i|div|em|b|button|a)>/gi)) {
    const attrs = m[1] || ''
    const inner = (m[2] || '').trim()
    if (!inner || !UI_EMOJI_RE.test(inner)) continue
    if (/\b(?:icon|ico|nav|tab|btn|menu|badge|avatar-ic)/i.test(attrs) || /^<(?:button|a)\b/i.test(m[0]) || [...inner].length <= 3) {
      return inner.slice(0, 12)
    }
  }
  return ''
}

/** 检测是否嵌套了 .ha-card */
function hasNestedHaCard(tags) {
  let depth = 0
  const stack = []
  for (const { type, tag: el } of tags) {
    if (!el) continue
    const tag = el.name
    if (type === 'tag') {
      if (el.selfClosing || VOID_TAG.test(tag)) continue
      const isCard = /(?:^|\s)ha-card(?=\s|$)/.test(el.attrs.find((a) => a.name === 'class')?.value || '')
      if (isCard && depth > 0) return true
      if (isCard) depth++
      stack.push({ tag, isCard })
    } else if (type === 'endtag') {
      for (let k = stack.length - 1; k >= 0; k--) {
        if (stack[k].tag === tag) {
          for (let j = stack.length - 1; j >= k; j--) if (stack[j].isCard) depth--
          stack.length = k
          break
        }
      }
    }
  }
  return false
}

/**
 * 静态扫描一个设计目录并返回结构化问题列表。
 * @param {string} root 设计根目录
 * @param {{ kind?: string, files?: string[], singleFile?: boolean }} [opts]
 * @returns {{ code: string, sev: 1|2, file: string, msg: string }[]}
 */
export function lintDesign(root, opts = {}) {
  if (!root || !fs.existsSync(root)) return []
  const findings = []
  const seen = new Set()
  const add = (code, sev, file, msg) => {
    const key = `${code}|${file}|${msg.slice(0, 40)}`
    if (seen.has(key)) return
    seen.add(key)
    findings.push({ code, sev, file, msg })
  }

  const allFiles = opts.singleFile ? [] : listHtml(root)
  const files = Array.isArray(opts.files)
    ? opts.files.filter((f) => /\.html?$/i.test(f) && path.basename(f) === f && fs.existsSync(path.join(root, f)))
    : allFiles
  if (!files.length) return []

  const hasTokens = fs.existsSync(path.join(root, 'tokens.css'))
  const hasMock = fs.existsSync(path.join(root, 'mock.json'))
  const hasComps = (() => {
    try { return fs.readdirSync(path.join(root, 'components')).some((n) => /\.html?$/i.test(n)) } catch { return false }
  })()
  const hasDshFonts = fs.existsSync(path.join(root, 'dsh-fonts'))
  let inferredKind = opts.kind || ''
  let anyHa = false
  let anyEmbedded = inferredKind === 'embedded'
  let anyEmbeddedZh = false
  let anyEmbeddedDataVar = false
  let embeddedTelemetryCount = 0
  let embeddedLinGrads = 0

  const cssTexts = new Map()
  const htmlTexts = []
  const styleRefs = []
  const embeddedRefs = []
  const hardFiles = []
  const checkVisual = (file, text, { repeated, active = true } = {}) => {
    const css = text.replace(/\/\*[\s\S]*?\*\//g, ' ')
    if (repeated) {
      add('ai-slop-visual', 1, file, '本屏有 ' + repeated[1] + ' 个同类 ' + repeated[0] + '，可检查是否都传达了不同信息，保留必要的状态标记')
    } else if (active && hasGradientTitle(css)) {
      add('ai-slop-visual', 1, file, '标题使用渐变文字，可确认它是否呼应品牌或材质，并检查最浅处的可读性')
    }
    if (!hasTokens) return
    const { solid, total } = solidUiColors(css)
    if (solid > 12 && solid * 2 > total) hardFiles.push({ file, n: solid })
  }

  for (const file of files) {
    const html = readSafe(path.join(root, file))
    if (!html) continue
    htmlTexts.push(html)
    const rawMeta = metaKind(html)
    const parsedMeta = parseMeta(rawMeta)
    const kind = parsedMeta.kind || opts.kind || inferredKind || ''
    if (kind && !inferredKind) inferredKind = kind
    if (kind === 'embedded') anyEmbedded = true

    // 1. 类型标记 <meta name="dsh-design">
    if (!rawMeta) {
      add('no-meta', 1, file, `缺少 <meta name="dsh-design" content="${kind || 'web'}"> 类型标记`)
    }

    // 2. 外网图片 / 外网样式表 / 外网字体 URL
    const noComments = html.replace(/<!--[\s\S]*?-->/g, ' ')
    const styles = stylesInHtml(noComments)
    const tags = tokenize(noComments)
    const links = tags.flatMap(({ type, tag }) => {
      if (type !== 'tag' || tag.name !== 'link') return []
      const attr = (name) => tag.attrs.find((a) => a.name === name)?.value || ''
      return /(?:^|\s)stylesheet(?=\s|$)/i.test(attr('rel')) ? [attr('href')] : []
    })
    const refs = [...links, ...styles.flatMap(cssImports)].map((href) => [href, file])
    styleRefs.push(...refs)
    if (kind === 'embedded') embeddedRefs.push(...refs)
    if (EXT_IMG_RE.test(noComments) || EXT_CSS_LINK_RE.test(noComments) || styles.some((s) => EXT_CSS_URL_RE.test(s))) {
      add('ext-res', 2, file, '引用了外网图片、样式表或字体 URL（请改用本地素材、find_photos、use_fonts 或 SVG）')
    }

    // 3. 静态载体禁止 <script> / on* 事件
    if (STATIC_NO_SCRIPT.has(kind) && (!hasMock || kind === 'email')) {
      if (SCRIPT_TAG_RE.test(noComments) || INLINE_HANDLER_RE.test(noComments)) {
        add('static-script', 2, file, `${kind} 设计稿不应包含 <script> 或行内事件属性，请改用纯 HTML/CSS/SVG`)
      }
    }

    // 4. 禁止 history.back()
    if (HISTORY_BACK_RE.test(noComments)) {
      add('history-back', 1, file, '检测到 history.back()：原型返回按钮请写成 <a href="目标屏.html" data-back>')
    }

    // 5. 占位文案与典型 AI 口号
    const plain = stripTags(html)
    if (PLACEHOLDER_RE.test(plain)) {
      const m = PLACEHOLDER_RE.exec(plain)
      add('placeholder-copy', 1, file, `发现占位文案「${m[0]}」：请替换为真实场景内容`)
    }
    if (AI_SLOP_RE.test(plain)) {
      const m = AI_SLOP_RE.exec(plain)
      add('ai-slop', 1, file, `发现套路化空洞口号「${m[0]}」：请改写为具体产品功能或真实数字`)
    }

    const visual = visualMarkup(tags)
    // 图解和幻灯片常用同一层的多个标签标注节点。
    checkVisual(file, visual.css, { repeated: kind === 'diagram' || kind === 'slides' ? null : visual.repeated })

    // 6. Emoji 当图标
    const emoji = hasIconEmoji(noComments)
    if (emoji) {
      add('emoji-icon', 1, file, `疑似用 Emoji「${emoji}」当图标：请改用 find_icons + use_icons 的 icons.svg 单色矢量图标`)
    }

    // 7. 真实个人信息 PII（resume / document 升级为严重，其余提醒）及单据仿造红线
    const pii = [...personalAll(plain), ...contactHrefPII(tags)]
    if (pii.length) {
      const codes = [...new Set(pii.map((x) => x.code))].join('、')
      add('pii', kind === 'resume' || kind === 'document' ? 2 : 1, file, `疑似包含真实个人信息（${codes}）：请改用示例假号（如 138 0000 0000 / name@example.com）`)
    }
    if (kind === 'document') {
      if (USCC_RE.test(plain) || FAKE_INVOICE_RE.test(plain)) {
        add('fake-gov', 2, file, '检测到 18 位信用代码或真实税务发票监制字样：单据仅作版式展示，请用虚构编号与非官方名称')
      }
    }

    // 8. mock.json 存在时禁自写 localStorage / sessionStorage / window.name，并校验未知 data-mock-* 属性
    if (hasMock && STORAGE_RE.test(noComments)) {
      add('mock-storage', 1, file, '已有 mock.json 时请用 mock.get/set，不要混用 localStorage / sessionStorage / window.name')
    }
    const unknownMock = [...new Set([...noComments.matchAll(MOCK_ATTR_RE)].map((m) => m[1].toLowerCase()).filter((a) => !VALID_MOCK_ATTRS.has(a)))]
    if (unknownMock.length) {
      add('unknown-mock-attr', 2, file, `使用了未支持的模拟数据属性（${unknownMock.slice(0, 4).join('、')}）：仅支持 data-mock-text/show/each/item/attr/class/set/model/reset`)
    }
    if (hasComps && (DIY_COMP_CE_RE.test(noComments) || SYNC_XHR_RE.test(noComments))) {
      add('diy-comp-runtime', 2, file, '检测到自写 <c-*> customElements 或同步 XHR 加载器：平台服务端已自动展开 components/*.html，自写加载器会导致卡片空白或重复')
    }

    // 9. tokens.css 漏引
    if (hasTokens && !NO_TOKEN_CHECK.has(kind) && !/<link\b[^>]*\bhref\s*=\s*["']?[^"'>]*tokens\.css\b/i.test(noComments)) {
      add('no-tokens', 1, file, '设计目录已有 tokens.css，但本屏未通过 <link> 引入')
    }

    // 10. dshplugin / framed 作用域检查
    if (kind === 'dshplugin' || kind === 'framed') {
      for (const s of styles) {
        const badSels = topRules(s)
          .filter((r) => r.sel && !r.sel.startsWith('@'))
          .flatMap((r) => splitSelectors(r.sel))
          .filter((sel) => !/\[data-slot\s*=|^(?:from|to|\d+%)$|^@/.test(sel))
        if (badSels.length) {
          add('frame-scope', 2, file, `外壳页面自写样式未加 [data-slot="main"] 前缀（如 ${badSels.slice(0, 3).join('、')}），可能污染外壳`)
          break
        }
      }
    }

    // 11. email 检查：禁 flex/grid 与非 @media <style>
    if (kind === 'email') {
      if (/\bdisplay\s*:\s*(?:inline-)?(?:flex|grid)\b/i.test(noComments)) {
        add('email-layout', 2, file, '邮件客户端不兼容 flex/grid，请改用 <table> 表格布局')
      }
      if (styles.some((s) => topRules(s).some((r) => r.sel && !r.inMedia))) {
        add('email-style', 1, file, '邮件核心样式应写在元素行内 style="..." 上，<style> 仅用于 @media 手机适配')
      }
    }

    // 12. embedded 检查：vw/vh/rem、中文字体、Web 动效/渐变、固件变量 data-var、生产栏演示开关
    if (kind === 'embedded') {
      if (CJK_RE.test(plain)) anyEmbeddedZh = true
      if (/\bdata-var\s*=/i.test(noComments)) anyEmbeddedDataVar = true
      if (EMBED_TELEMETRY_RE.test(plain)) embeddedTelemetryCount++
      if (styles.some(hasEmbeddedUnit) || tags.some(({ type, tag }) => type === 'tag' &&
        tag.attrs.some(({ name, value }) => name === 'style' && hasEmbeddedUnit(value)))) {
        add('embedded-unit', 1, file, '嵌入式页面不要使用 vw/vh/rem 单位，请全部用绝对 px（按目标分辨率固定）')
      }
      if (anyEmbeddedZh && !hasDshFonts && styles.some((s) => EMBED_SYS_ZH_FONT_RE.test(s))) {
        add('embedded-zh-font', 1, file, '嵌入式中文界面只写了桌面系统字体（PingFang/微软雅黑）：板子打包字库需要开源字体文件，请用 use_fonts 引入')
      }
      for (const s of styles) {
        if (EMBED_WEB_FX_RE.test(s)) {
          add('embedded-fx', 1, file, '嵌入式样式含网页动效/滤镜/径向渐变（@keyframes/animation/filter/radial-gradient）：LVGL 请改用纯色分层与 1px 实线描边')
        }
        embeddedLinGrads += (s.match(EMBED_LIN_GRAD_RE) || []).length
      }
      if (EMBED_DEMO_TOGGLE_RE.test(noComments)) {
        add('embedded-demo-toggle', 1, file, '量产 HMI 状态栏/软键里不要放置「模拟/演示/报警测试」开关：请改用 <meta name="dsh-states"> + html[data-state="..."] 切态')
      }
    }

    // 13. Home Assistant 嵌套卡片检查
    if (/\bha-card\b/.test(noComments)) {
      anyHa = true
      if (hasNestedHaCard(tags)) {
        add('ha-nested-card', 1, file, 'Home Assistant 规范禁止 .ha-card 内再嵌套 .ha-card')
      }
    }
  }

  const linked = localStyles(root, styleRefs, cssTexts)
  const embeddedCss = localStyles(root, embeddedRefs, cssTexts)
  if (!anyEmbedded && !opts.singleFile) {
    try {
      for (const f of fs.readdirSync(root)) {
        if (/\.css$/i.test(f) && !f.startsWith('.') && f !== 'diagram.css' && f !== 'dsh-shell.css' && !cssTexts.has(f)) {
          cssTexts.set(f, readSafe(path.join(root, f)))
        }
      }
    } catch { /* 目录已关闭 */ }
  }
  // CSS 文件级检查（外链、embedded 单位、mock 场景 storage、外部脚本）
  for (const [cssFile, css] of cssTexts) {
    if (!css) continue
    if (EXT_CSS_URL_RE.test(css)) {
      add('ext-res', 2, cssFile, '样式表引用了外网 URL（@import 或 url(http...)），请改为本地资源')
    }
    checkVisual(cssFile, css, { active: linked.has(cssFile) })
    if (!embeddedCss.has(cssFile)) continue
    if (hasEmbeddedUnit(css)) {
      add('embedded-unit', 1, cssFile, '嵌入式样式表不要使用 vw/vh/rem，请改用固定 px')
    }
    if (anyEmbeddedZh && !hasDshFonts && EMBED_SYS_ZH_FONT_RE.test(css)) {
      add('embedded-zh-font', 1, cssFile, '嵌入式中文样式表仅写了桌面系统字体：请用 use_fonts 引入本地开源字体文件')
    }
    if (EMBED_WEB_FX_RE.test(css)) {
      add('embedded-fx', 1, cssFile, '嵌入式样式表含网页动效/滤镜/径向渐变（@keyframes/animation/filter/radial-gradient）：LVGL 请改用纯色分层与 1px 实线描边')
    }
    embeddedLinGrads += (css.match(EMBED_LIN_GRAD_RE) || []).length
  }
  if (anyEmbedded && embeddedLinGrads > 2) {
    add('embedded-fx', 1, 'tokens.css', `嵌入式样式共使用 ${embeddedLinGrads} 处 linear-gradient：LVGL 界面应以纯色层级和 1px 描边为主，避免网页渐变堆叠`)
  }
  if (anyEmbedded && embeddedTelemetryCount > 0 && !anyEmbeddedDataVar) {
    add('embedded-no-datavar', 1, files[0], '嵌入式实时读数未标注 data-var="name"：动态数值加 data-var 可供 LVGL/Qt 固件导出自动建变量')
  }

  if (!opts.singleFile && (hasMock || hasComps)) {
    try {
      for (const js of fs.readdirSync(root).filter((n) => /\.m?js$/i.test(n) && !n.startsWith('.'))) {
        const src = readSafe(path.join(root, js))
        if (hasMock && STORAGE_RE.test(src)) {
          add('mock-storage', 1, js, '已有 mock.json 时请用 mock.get/set，不要混用 localStorage / sessionStorage / window.name')
        }
        if (hasComps && (DIY_COMP_CE_RE.test(src) || SYNC_XHR_RE.test(src))) {
          add('diy-comp-runtime', 2, js, '检测到自写 <c-*> customElements 或同步 XHR 加载器：平台服务端已自动展开 components/*.html，自写加载器会导致渲染异常')
        }
      }
    } catch { /* ignore */ }
  }

  // 14. 同一文件中大量常规界面色写死且占多数才提示，避免把多屏零星用色累加。
  if (hasTokens && !NO_TOKEN_CHECK.has(inferredKind) && !anyHa && starterPalette(cssTexts.get('tokens.css') ?? readSafe(path.join(root, 'tokens.css')))) {
    add('tokens-starter', 1, 'tokens.css', '仍在使用起手占位色板，建议按产品气质定制背景、主色和强调色')
  }
  if (hasTokens && !NO_TOKEN_CHECK.has(inferredKind) && !anyHa) {
    if (hasComps && !opts.singleFile && !anyEmbedded) {
      const dir = path.join(root, 'components')
      try {
        if (fs.lstatSync(dir).isDirectory()) {
          for (const name of listHtml(dir).slice(0, 200)) {
            const { css } = visualMarkup(tokenize(readSafe(path.join(dir, name))))
            checkVisual('components/' + name, css, { active: false })
          }
        }
      } catch { /* 目录已关闭 */ }
    }
    if (hardFiles.length) {
      const top = hardFiles.sort((a, b) => b.n - a.n).slice(0, 3).map((x) => x.file + '(' + x.n + ')').join('、')
      add('hard-colors', 1, 'tokens.css', '这些文件的常规界面色多数写死（' + top + '），建议把重复的文字、底色和边框色收进 tokens.css，便于换肤')
    }
  }

  // 15. design.json screens 清单同步检查
  const djPath = path.join(root, 'design.json')
  if (!opts.singleFile && fs.existsSync(djPath)) {
    try {
      const dj = JSON.parse(readSafe(djPath))
      if (Array.isArray(dj.screens)) {
        const listed = new Set(dj.screens.map((s) => typeof s === 'string' ? s : s && s.file).filter(Boolean))
        const actual = new Set(allFiles)
        const miss = [...listed].filter((f) => !actual.has(f))
        const extra = [...actual].filter((f) => !listed.has(f))
        if (miss.length || extra.length) {
          const parts = []
          if (miss.length) parts.push(`缺文件 ${miss.join('、')}`)
          if (extra.length) parts.push(`未登记 ${extra.join('、')}`)
          add('design-screens', 1, 'design.json', `design.json 的 screens 与目录屏文件不一致（${parts.join('；')}），请同步更新`)
        }
      }
    } catch { /* invalid design.json handled elsewhere */ }
  }

  // 16. 字体库数量检查（最多 2 款库字体）
  if (hasDshFonts) {
    try {
      const idx = loadFontIndex()
      if (idx) {
        const used = anyEmbedded || opts.singleFile
          ? new Set([...htmlTexts, ...cssTexts.values()].flatMap((text) => libIdsNamed(text, idx)))
          : libFontsUsed(root, idx)
        if (used.size > 2) {
          const names = idx.fonts.filter((f) => used.has(f.id)).map((f) => f.zh || f.en || f.id)
          add('too-many-fonts', 1, 'dsh-fonts/', `引入了 ${used.size} 款字体库字体（${names.join('、')}）：一套设计最多 2 款（标题 1 + 正文/等宽 1）`)
        }
      }
    } catch { /* ignore */ }
  }

  findings.sort((a, b) => b.sev - a.sev)
  return findings.slice(0, 20)
}

/** 格式化为附加到 check_design 报告末尾的短清单 */
export function formatDesignLint(findings) {
  if (!findings || !findings.length) return ''
  const lines = findings.map((f) => `  - ${f.sev >= 2 ? '[严重] ' : ''}${f.file}：${f.msg}`)
  return `\n\n静态规范检查（${findings.length} 项）：\n${lines.join('\n')}`
}
