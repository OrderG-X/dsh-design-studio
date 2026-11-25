/** 嵌入式工程识别，以及 LVGL / QML 的交接说明。 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { decodeEntities, tokenize } from './gallery/html.js'
import { scanCss } from './gallery/css.js'
import { FONT_DIR, loadFontIndex } from './fonts.js'
import { dirReader } from './comp-io.js'

export const EMBEDDED = new Set(['lvgl', 'qml'])

export function embeddedScreenFiles(rows, target) {
  const used = new Set()
  return new Map(rows.map(({ key }) => {
    const words = key.replace(/\.html?$/i, '').match(/[a-z0-9]+/gi) || []
    const stem = target === 'lvgl' ? words.join('_').toLowerCase() || 'screen'
      : words.map((word) => word[0].toUpperCase() + word.slice(1)).join('')
    const base = target === 'lvgl' ? 'ui_' + stem : /^[A-Z]/.test(stem) ? stem : 'Screen' + stem
    let name = base
    for (let index = 2; used.has(name.toLowerCase()); index++) name = base + '_' + index
    used.add(name.toLowerCase())
    return [key, 'screens/' + name + (target === 'lvgl' ? '.c' : 'Page.qml')]
  }))
}

// .pio 例外：PlatformIO 把 lib_deps 里的 LVGL 下到 .pio/libdeps/<环境>/lvgl（.pio/build 照样跳过）
const SKIP = /^(?:\.(?!pio$)|build$|debug$|release$|node_modules$)/i
const LVGL_DIRS = ['lvgl', 'Middlewares/Third_Party/lvgl', 'components/lvgl', 'lib/lvgl']
const read = (file) => { try { return fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '') } catch { return '' } }
const entries = (dir) => { try { return fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0) } catch { return [] } }
const joinRel = (dir, file) => dir ? dir + '/' + file : file

/** 从近到远，只读四层目录；不跟目录软链接，不查构建产物；最多看 4000 项（工作区很大时别卡住） */
const SCAN_MAX = 4000
function projectFiles(root) {
  const dirs = [{ rel: '', depth: 0 }]
  const files = []
  let seen = 0
  for (const { rel, depth } of dirs) {
    if (seen > SCAN_MAX) break
    for (const e of entries(path.join(root, rel))) {
      if (++seen > SCAN_MAX) break
      const at = joinRel(rel, e.name)
      if (e.isFile()) files.push({ name: e.name, rel, at, depth })
      if (e.isDirectory() && depth < 4 && !SKIP.test(e.name)) dirs.push({ rel: at, depth: depth + 1 })
    }
  }
  return files
}

const withoutCComments = (text) => text.replace(/\/\*[\s\S]*?\*\/|\/\/[^\r\n]*/g, ' ')
function define(text, name) {
  return new RegExp('^\\s*#\\s*define[ \\t]+' + name + '[ \\t]+\\(?[ \\t]*([A-Za-z0-9_]+)\\b', 'm').exec(text)?.[1] || ''
}
function numberMacro(text, name) {
  const value = define(text, name)
  return /^\d+$/.test(value) ? Number(value) : null
}

function lvglOf(root, files) {
  const headerRank = ({ name, rel, depth }) => {
    const at = rel.replace(/(?:^|\/)include\/lvgl$/, '')
    const known = LVGL_DIRS.indexOf(at)
    return (name === 'lv_version.h' ? 0 : 100) + (known >= 0 ? known : at ? 20 + depth : 5)
  }
  // 库只认工程里常见的几个位置（或工程本身就是 LVGL 库）：别把子文件夹里另一个工程的 LVGL 当成这个目录的
  const libAt = (rel) => { const at = rel.replace(/(?:^|\/)include\/lvgl$/, ''); return !at || LVGL_DIRS.includes(at) || /(?:^|\/)lvgl$/i.test(at) && at.split('/').length <= 3 || /^\.pio\/libdeps\/[^/]+\/lvgl$/i.test(at) }
  const headers = files.filter((f) => /^(lv_version|lvgl)\.h$/.test(f.name) && libAt(f.rel)).sort((a, b) => headerRank(a) - headerRank(b))
  for (const h of headers) {
    const at = h.rel.replace(/(?:^|\/)include\/lvgl$/, '')
    let version = withoutCComments(read(path.join(root, h.at)))
    // 9.6 的根头文件只转发到公开头文件；即使在第三方库里也只跟这个已知位置。
    // 9.6 的真文件写的是 #include "../include/lvgl/lv_version.h"
    if (h.name === 'lv_version.h' && /#\s*include\s*[<"](?:\.{1,2}\/)?include\/lvgl\/lv_version\.h[>"]/.test(version)) {
      version = withoutCComments(read(path.join(root, h.rel, 'include/lvgl/lv_version.h')))
    }
    const [major, minor, patch] = ['MAJOR', 'MINOR', 'PATCH'].map((part) => numberMacro(version, 'LVGL_VERSION_' + part))
    if (!major || minor === null) continue
    const confFile = files.find((f) => f.name === 'lv_conf.h' && !f.rel) ||
      files.find((f) => f.name === 'lv_conf.h' && f.rel !== at && !f.rel.startsWith(at + '/')) ||
      files.find((f) => f.name === 'lv_conf.h')
    const conf = confFile ? withoutCComments(read(path.join(root, confFile.at))) : ''
    const format = define(conf, 'LV_COLOR_FORMAT_DEFAULT')
    const formats = { LV_COLOR_FORMAT_RGB565: 16, LV_COLOR_FORMAT_RGB565_SWAPPED: 16, LV_COLOR_FORMAT_RGB888: 24, LV_COLOR_FORMAT_XRGB8888: 32, LV_COLOR_FORMAT_ARGB8888: 32, LV_COLOR_FORMAT_L8: 8, LV_COLOR_FORMAT_I1: 1 }
    const colorDepth = formats[format] ?? numberMacro(conf, 'LV_COLOR_DEPTH')
    const fontCompressed = numberMacro(conf, 'LV_USE_FONT_COMPRESSED')
    const buildFiles = at ? files.filter((f) => f.rel !== at && !f.rel.startsWith(at + '/')) : files.filter((f) => !f.rel)
    const ide = buildFiles.some((f) => f.name === '.cproject' || /\.ioc$/i.test(f.name)) ? 'STM32CubeIDE'
      : buildFiles.some((f) => /\.uvprojx$/i.test(f.name)) ? 'Keil MDK'
      : buildFiles.some((f) => f.name === 'platformio.ini') ? 'PlatformIO'
      : buildFiles.some((f) => f.name === 'CMakeLists.txt') ? 'CMake'
      : buildFiles.some((f) => /^Makefile$/i.test(f.name)) ? 'Make' : ''
    const detail = [ide, colorDepth ? colorDepth + ' 位色' : ''].filter(Boolean).join('，')
    return { framework: 'lvgl', label: 'LVGL ' + major + '.' + minor + (detail ? '（' + detail + '）' : ''),
      lvgl: { major, minor, patch, colorDepth, fontCompressed, ide, at: at || '.', conf: confFile ? confFile.at : '' } }
  }
  return null
}

function qmlOf(root, files) {
  // CMake / qmake 的项目文件优先。双版本 CMake 要看实际构建选的是哪一套。
  const cmake = files.filter((f) => f.name === 'CMakeLists.txt' && f.depth <= 1)
    .map((f) => read(path.join(root, f.at)).replace(/#\[\[.*?\]\]|#[^\r\n]*/gs, '')).join('\n')
  const qtPackages = [...cmake.matchAll(/\bfind_package\s*\(\s*Qt([56])?\b([^)]*)\)/gi)]
  const quick = qtPackages.some((m) => /(?:^|\s|")(?:Quick|Qml)(?=\s|"|$)/i.test(m[2]))
  const majors = new Set(qtPackages.map((m) => Number(m[1])).filter(Boolean))
  if (quick || /\bqt(?:6)?_add_qml_module\s*\(/i.test(cmake)) {
    const major = majors.size === 1 ? [...majors][0] : majors.size === 0 && /\bqt(?:6)?_add_qml_module\s*\(/i.test(cmake) ? 6 : 0
    return { major, build: 'CMake' }
  }
  for (const f of files.filter((f) => /\.pro$/i.test(f.name) && f.depth <= 1)) {
    const pro = read(path.join(root, f.at)).replace(/#[^\r\n]*/g, '').replace(/\\\r?\n/g, ' ')
    if (!/\bQT[ \t]*(?:\+?=|\*=)[^\r\n]*\b(?:quick|qml)\b/i.test(pro)) continue
    const major = Number(/^[ \t]*(?:QT_MAJOR_VERSION[ \t]*=[ \t]*([56])\b|QT_VERSION[ \t]*=[ \t]*([56])\.)/m.exec(pro)?.slice(1).find(Boolean)) || 0
    return { major, build: 'qmake' }
  }
  if (files.some((f) => /\.qmlproject$/i.test(f.name) && f.depth <= 1)) return { major: 0, build: 'Qt Design Studio' }
  if (files.some((f) => f.name === 'qmldir' && f.depth <= 1 &&
    files.some((q) => /\.qml$/i.test(q.name) && (!f.rel || q.rel === f.rel || q.rel.startsWith(f.rel + '/'))))) {
    return { major: 0, build: '' }
  }
  return null
}

export function detectEmbeddedProject(root) {
  if (!root) return null
  // 这个目录自己得像工程（顶层有工程文件或 LVGL 常放的目录）：工作区里放着几个工程时，别把里面某一个当成整个工作区
  if (!entries(root).some((e) => e.isDirectory()
    ? LVGL_DIRS.some((dir) => dir.split('/')[0] === e.name) || e.name === 'qml'
    : /^(?:lv_version\.h|lvgl\.h|lv_conf\.h|CMakeLists\.txt|Makefile|platformio\.ini|\.cproject|qmldir)$|\.(?:ioc|uvprojx|pro|qmlproject)$/i.test(e.name))) return null
  const files = projectFiles(root)
  const lvgl = lvglOf(root, files)
  if (lvgl) return lvgl
  const qt = qmlOf(root, files)
  return qt && { framework: 'qml', label: 'Qt' + (qt.major ? ' ' + qt.major : '') + ' QML' + (qt.build ? '（' + qt.build + '）' : ''), qt }
}

function scanScreen(html) {
  const styles = []
  const inlineStyles = []
  const links = []
  const texts = []
  const tags = []
  let ignored = ''
  for (const t of tokenize(String(html))) {
    if (t.type === 'text' && t.raw === 'style') styles.push(t.text)
    if (t.type === 'endtag' && t.tag.name === ignored) ignored = ''
    if (t.type === 'tag') {
      const { name } = t.tag
      const attrs = new Map(t.tag.attrs.map((a) => [a.name, a.value]))
      if (attrs.has('style')) inlineStyles.push(attrs.get('style'))
      if (name === 'link' && /(?:^|\s)stylesheet(?:$|\s)/i.test(attrs.get('rel') || '')) links.push(attrs.get('href'))
      if (!ignored && /^(head|script|style|title|noscript|defs|symbol)$/.test(name) && !t.tag.selfClosing) ignored = name
      if (ignored || /^(meta|link)$/.test(name)) continue
      tags.push({ name, attrs })
      for (const attr of ['placeholder', 'alt']) if (attrs.has(attr)) texts.push(attrs.get(attr))
      if (name === 'input' && !/^(hidden|password|checkbox|radio)$/i.test(attrs.get('type') || '') && attrs.has('value')) texts.push(attrs.get('value'))
    }
    if (!ignored && (t.type === 'text' || t.type === 'cdata')) texts.push(t.type === 'cdata' ? t.text : decodeEntities(t.text).text)
  }
  return { styles, inlineStyles, texts, tags, links }
}

function cssRel(root, screen, href) {
  const source = (href || '').trim()
  if (!source || /^(?:[\w+.-]+:|\/\/)/.test(source)) return ''
  let name
  try { name = decodeURIComponent(source.split(/[?#]/)[0]) } catch { return '' }
  if (!name) return ''
  const base = path.join(root, path.dirname(screen))
  const file = name.startsWith('/') ? path.resolve(root, '.' + name) : path.resolve(base, name)
  const rel = path.relative(root, file)
  if (!rel || rel.startsWith('..' + path.sep) || rel === '..' || path.isAbsolute(rel)) return ''
  return rel.split(path.sep).join('/')
}

function cssSources(root, screens, css) {
  const sources = new Map()
  if (root) {
    const readLocal = dirReader(root)
    const add = (rel) => { if (rel && !sources.has(rel)) sources.set(rel, readLocal(rel)?.toString('utf8') || '') }
    add('tokens.css')
    for (const [key, sc] of screens) for (const href of sc.links) {
      add(cssRel(root, key, href))
    }
    // Map 的迭代也会读到新加进来的 @import；见过的文件不再读。
    for (const [key, text] of sources) {
      for (const m of text.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/@import\s+(?:url\(\s*['"]?([^'")\s]+)['"]?\s*\)|['"]([^'"]+)['"])/gi)) {
        add(cssRel(root, key, m[1] || m[2]))
      }
    }
  }
  return [...sources.values(), css, ...[...screens.values()].flatMap((sc) => [...sc.styles, ...sc.inlineStyles])]
}

function fontSizes(css) {
  const vars = new Map()
  const used = []
  for (const text of css) {
    for (const [, prop, value] of text.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/(?:^|[;{])\s*(font-size|font|--[\w-]+)\s*:\s*([^;{}]+)/gim)) {
      if (prop.startsWith('--')) {
        const values = vars.get(prop) || []
        values.push(value)
        vars.set(prop, values)
        if (/^--(?:(?:font|text|type)-size(?:-|$)|(?:font|text)-(?:xs|sm|base|md|lg|xl|[2-9]xl)(?:-|$)|fs-)/i.test(prop)) used.push(value)
      } else if (prop.toLowerCase() === 'font-size') used.push(value)
      else {
        // 简写只拿字号，跳过斜杠后面的行高。
        const size = /\b(?:\d*\.)?\d+(?:px|rem)\b|var\([^)]*\)/i.exec(value.split('/')[0])
        if (size) used.push(size[0])
      }
    }
  }
  const sizes = new Set()
  const seen = new Set()
  for (const value of used) {
    for (const m of value.matchAll(/var\(\s*(--[\w-]+)|(?<![\w.-])(\d*\.?\d+)\s*(px|rem)\b/gi)) {
      if (m[1]) {
        if (!seen.has(m[1])) used.push(...(vars.get(m[1]) || []))
        seen.add(m[1])
      } else {
        const size = Math.round(Number(m[2]) * (m[3].toLowerCase() === 'rem' ? 16 : 1))
        if (Number.isSafeInteger(size) && size > 0) sizes.add(size)
      }
    }
  }
  return [...sizes].sort((a, b) => a - b)
}

/** 静态收集所有屏和原型数据里的字形、字号。遍历 Unicode 码点，保留扩展汉字和非 ASCII 标点。 */
export function collectEmbeddedFonts(htmlByKey, { root = '', css = '', mockData } = {}) {
  const screens = new Map([...htmlByKey].map(([key, html]) => [key, scanScreen(html)]))
  const chars = new Set()
  const add = (value) => { for (const char of value) if (!/[\p{Cc}\p{Cs}\u200B\uFEFF]/u.test(char)) chars.add(char) }
  for (const screen of screens.values()) for (const value of screen.texts) add(value)
  const pending = [mockData]
  while (pending.length) {
    const value = pending.pop()
    if (typeof value === 'string') add(value)
    else if (value && typeof value === 'object') for (const child of Object.values(value)) pending.push(child)
  }
  const sources = cssSources(root, screens, css)
  // 样式里 ::before / ::after 写的字（content:"℃"、"\2103"）：正文里没有也要进字库
  for (const src of sources) {
    for (const [, v] of String(src || '').replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/(?:^|[;{\s])content\s*:\s*([^;{}]+)/gi)) {
      for (const m of v.matchAll(/"((?:[^"\\]|\\[\s\S])*)"|'((?:[^'\\]|\\[\s\S])*)'/g)) {
        add((m[1] ?? m[2]).replace(/\\([0-9a-fA-F]{1,6})\s?|\\([\s\S])/g, (_x, hex, ch) => {
          if (!hex) return ch === '\n' ? '' : ch
          const cp = parseInt(hex, 16)
          return cp > 0 && cp <= 0x10FFFF && (cp < 0xD800 || cp > 0xDFFF) ? String.fromCodePoint(cp) : ''
        }))
      }
    }
  }
  const characters = [...chars].sort((a, b) => a.codePointAt(0) - b.codePointAt(0)).join('')
  const sizes = fontSizes(sources)
  const { weights, pairs } = fontWeights(sources)
  // <b> <strong> <h1>–<h6> <th> 浏览器默认是粗体
  if ([...screens.values()].some((sc) => sc.tags.some((t) => /^(b|strong|h[1-6]|th)$/.test(t.name)))) weights.add(700)
  // data-var：会变的值（温度、时间、计数），转代码时留成变量
  const vars = [...new Set([...screens.values()].flatMap((sc) => sc.tags.map((t) => t.attrs.get('data-var')).filter(Boolean)))]
  return { characters, sizes, weights: [...weights].sort((a, b) => a - b), pairs, vars }
}

/** 用到的字重（400 总在）和同一条规则里写在一起的「字号 × 字重」（非常规字重的） */
function fontWeights(css) {
  // 行内 style="…" 只有声明、没有花括号：包一层当一条规则
  const text = css.map((t) => { const x = String(t || '').replace(/\/\*[\s\S]*?\*\//g, ''); return /[{}]/.test(x) ? x : '{' + x + '}' }).join('\n')
  const vars = new Map()
  for (const [, k, v] of text.matchAll(/(--[\w-]+)\s*:\s*([^;{}]+)/g)) if (!vars.has(k)) vars.set(k, v.trim())
  const res = (v, d = 0) => { const m = /^var\(\s*(--[\w-]+)\s*(?:,\s*([^)]+))?\)$/.exec(String(v).trim()); return m && d < 6 ? res(vars.get(m[1]) ?? m[2] ?? '', d + 1) : String(v).trim() }
  const W = (v) => { const x = res(v).toLowerCase(); return x === 'bold' || x === 'bolder' ? 700 : x === 'normal' ? 400 : /^[1-9]00$/.test(x) ? Number(x) : 0 }
  const S = (v) => { const m = /^(\d*\.?\d+)(px|rem)$/i.exec(res(v)); return m ? Math.round(Number(m[1]) * (m[2].toLowerCase() === 'rem' ? 16 : 1)) : 0 }
  const weights = new Set([400])
  const pairs = new Map()
  for (const [, body] of text.matchAll(/\{([^{}]*)\}/g)) {
    let w = 0
    let sz = 0
    for (const [, p, v] of body.matchAll(/(?:^|;)\s*(font-weight|font-size|font)\s*:\s*([^;]+)/gi)) {
      const prop = p.toLowerCase()
      if (prop === 'font-weight') w = W(v) || w
      else if (prop === 'font-size') sz = S(v) || sz
      else for (const x of res(v).split('/')[0].trim().split(/\s+/)) { if (!w && W(x)) w = W(x); if (!sz && S(x)) sz = S(x) }
    }
    if (w) weights.add(w)
    if (w && w !== 400 && sz) pairs.set(sz + 'x' + w, [sz, w])
  }
  return { weights, pairs: [...pairs.values()].sort((a, b) => a[0] - b[0] || a[1] - b[1]) }
}

const shellArg = (s) => "'" + s.replace(/'/g, "'\\''") + "'"
const FONT_EXT = /\.(ttf|otf|woff2?)$/i

let fontIndex
/** 字体库（dsh-fonts/<id>.woff2）里的哪一款：带 lang（zh / latin）、weights（[最细, 最粗] 是可变字体） */
function libFont(file) {
  if (path.basename(path.dirname(file)) !== FONT_DIR) return null
  if (fontIndex === undefined) fontIndex = loadFontIndex()
  const id = /^([a-z0-9-]+)\.woff2$/.exec(path.basename(file))?.[1]
  return (id && fontIndex?.fonts.find((f) => f.id === id)) || null
}
// 不是字体库里的：看文件名像不像中文字体
const CJK_NAME = /(?:^|[-_ ])(?:sc|tc|cjk|hans|hant|zh|cn|chinese)(?:[-_ .]|$)|source-?han|noto-?(?:sans|serif)-?(?:sc|tc|cjk)|hei|song|kai|alibaba|harmony|misans|pingfang|yahei/i
const cjkFont = (file) => { const f = libFont(file); return f ? f.lang === 'zh' : CJK_NAME.test(path.basename(file)) }

/** 设计里的字体文件：main 拿来转全部字（有中文时挑中文字体），others 是另外几款（数字字体之类） */
function designFonts(root, cjk = true) {
  const all = []
  for (const folder of ['fonts', FONT_DIR]) for (const e of entries(path.join(root, folder))) if (e.isFile() && FONT_EXT.test(e.name)) all.push(path.resolve(root, folder, e.name))
  const main = (cjk && all.find(cjkFont)) || all[0] || ''
  return { main, others: all.filter((f) => f !== main) }
}

/**
 * 字体文件 → 转换工具（lv_font_conv）和 Qt 都认的静态 TTF。实测：lv_font_conv 读不了 WOFF2；
 * 字体库的可变字体默认是最细那档（思源黑体是 100），直接转字会变细——按设计用到的字重各切一份。
 * 中间文件放 tmp，最终的静态 TTF 放 out（LVGL 两个都是 _src/，只拿去转字库；QML 的 out 就是要打包的目录）。
 * @returns { cmds, files: Map(字重 → TTF 路径), prepared }（prepared：有没有要先跑的 fonttools 命令）
 */
function fontPrep(font, weights, tmp, out = tmp) {
  const files = new Map()
  const variable = Array.isArray(libFont(font)?.weights)
  const web = /\.woff2?$/i.test(font)
  if (!font || (!variable && !web)) { for (const w of weights) files.set(w, font); return { cmds: [], files, prepared: false } }
  // 输出文件名自己起：只留字母数字（字体文件名里的空格、$()、引号不进命令）
  const stem = path.basename(font).replace(/\.[^.]+$/, '').replace(/[^\w.-]+/g, '_').replace(/^[-.]+/, '') || 'font'
  const src = (variable ? tmp : out) + '/' + stem + '.ttf'
  const cmds = ['# 没有 fonttools 时先装：pip install fonttools brotli', 'mkdir -p ' + [...new Set([tmp, out])].join(' ')]
  cmds.push(/\.woff2$/i.test(font) ? 'fonttools ttLib.woff2 decompress ' + shellArg(font) + ' -o ' + src
    : 'python3 -c "import sys; from fontTools.ttLib import TTFont; f = TTFont(sys.argv[1]); f.flavor = None; f.save(sys.argv[2])" ' + shellArg(font) + ' ' + src)
  if (!variable) { for (const w of weights) files.set(w, src); return { cmds, files, prepared: true } }
  const [lo, hi] = libFont(font).weights
  for (const w of weights) {
    const file = out + '/' + stem + '-' + w + '.ttf'
    // --static：别的轴（字号光学尺寸之类）也定在默认值；--update-name-table：字体名改成「… Bold」，Qt 按字重认得出
    cmds.push('fonttools varLib.instancer ' + src + ' wght=' + Math.min(hi, Math.max(lo, w)) + ' --static --update-name-table -o ' + file)
    files.set(w, file)
  }
  return { cmds, files, prepared: true }
}

function fontMd(root, htmlByKey, mockData, rows) {
  const { characters, sizes, weights, pairs } = collectEmbeddedFonts(htmlByKey, { root, mockData })
  // ASCII 另用 --range；重复字形会让旧版转换工具报错。
  const symbols = [...characters].filter((c) => !/^[\x20-\x7E]$/.test(c)).join('')
  const glyphCount = 95 + [...symbols].length
  const { main: font, others } = designFonts(root, !!symbols)
  // 字号 × 字重：优先用浏览器按设计尺寸量出来的；量不到才静态扫样式表（每个字号一份常规体 + 同一条规则里写了的粗体）
  const seen = renderedFonts(rows, libFont(font)?.family)
  const px = sizes.length ? sizes : [16]
  const bold = seen ? [] : pairs.filter(([n, w]) => w !== 400 && px.includes(n))
  const unpaired = seen ? [] : weights.filter((w) => w !== 400 && !bold.some(([, x]) => x === w))
  const combos = seen || [...px.map((n) => [n, 400]), ...bold]
  const missed = seen ? sizes.filter((n) => !rows.some((r) => r.fonts.some((x) => x[0] === n))) : []
  const used = [...new Set(combos.map(([n]) => n))]
  const prep = fontPrep(font, [...new Set(combos.map(([, w]) => w))], 'ui/assets/fonts/_src')
  const fontOf = (w) => shellArg(prep.files.get(w) || font || '把这里换成用户确认的字体.ttf')
  const estimates = combos.map(([n]) => 0.38 * n * n * glyphCount)
  const total = estimates.reduce((sum, n) => sum + n, 0)
  const kb = (n) => (n / 1024).toFixed(1)
  const conv = (n, w) => 'npx lv_font_conv --no-compress --format lvgl --bpp 4 --size ' + n + ' --font ' + fontOf(w) + ' --range 0x20-0x7E' +
    (symbols ? ' --symbols ' + shellArg(symbols) : '') + ' -o ui/assets/fonts/ui_font_' + n + (w === 400 ? '' : '_w' + w) + '.c'
  // 字形可能含反引号，围栏要比参数里最长的一串反引号更长。
  const commands = [...prep.cmds, 'mkdir -p ui/assets/fonts', ...combos.map(([n, w]) => conv(n, w))]
  const fence = '`'.repeat(Math.max(3, 1 + Math.max(0, ...(commands.join('\n').match(/`+/g) || []).map((v) => v.length))))
  return [
    '### LVGL 字库', '',
    '- 字形由设计台从全部屏和 mock 字符串取并集。每档预计 ' + glyphCount + ' 个字形（含 95 个可打印 ASCII）。' + (seen
      ? '字号和字重是在浏览器里按设计尺寸实际量出来的（`<b>` 套在粗体里会变得更粗这类也算进去了），每种组合转一份（文件名带 `_w<字重>` 的是非常规字重）。'
      : '字号是静态扫描（rem 按 16px），请对照实际样式和行内手调值复核。' + (sizes.length ? '' : ' 没扫到明确字号，暂列默认 16px。')),
    '- Flash 粗估按未压缩 4bpp 的 `0.38 × 字号² × 字形数` 计算。' + combos.map(([n, w]) => n + 'px' + (w === 400 ? '' : ' 字重 ' + w)).map((x, i) => x + ' ≈ ' + kb(estimates[i]) + ' KB').join('，') + '，合计 ≈ ' + kb(total) + ' KB。',
    ...(total > 512 * 1024 ? ['- **字库预估超过 512 KB。** 先和用户确认 Flash 余量，优先精简字号，再评估外置 Flash。'] : []),
    ...(used.length > 4 ? ['- **字号超过 4 档。** 和用户确认可合并的字号，减少字库体积。'] : []),
    font ? '- 命令里用的是设计里的字体 `' + path.basename(font) + '`，先核对它覆盖所有字形并可随项目分发。' + (prep.prepared ? '转换工具只认 TTF / OTF：开头几条先用 fonttools 把它转成 TTF' + (Array.isArray(libFont(font)?.weights) ? '，再按用到的字重各切一份（这是可变字体，不切的话默认是最细的一档）' : '') + '；`_src/` 里是中间文件，不用编进固件。' : '')
      : '- 先问用户用哪款字体文件（TTF / OTF）；没有指定时可建议开放授权的 Noto Sans SC。把下面的字体路径换成确认的文件。',
    ...(missed.length ? ['- 样式表里还写了 ' + missed.map((n) => n + 'px').join('、') + '，可在浏览器里按设计尺寸打开各屏、各状态都没看到（多半是点了才出现的弹窗、提示，或者没用上的样式）：真用到的照下面的命令补转一份（字重照那几处的样式）。'] : []),
    ...(bold.length ? ['- 粗体按样式里写在一起的字号各转一份（文件名带 `_w<字重>`），用在那几处控件上。'] : []),
    ...(unpaired.length ? ['- 设计里还用了字重 ' + unpaired.join(' / ') + '（粗体标题、`<b>` 之类），没扫出用在哪个字号：照样式找到那几处的字号，' + (Array.isArray(libFont(font)?.weights) ? '用 `fonttools varLib.instancer` 切出那档字重，' : '') + '照上面的命令补转。'] : []),
    ...(others.length ? ['- 设计里还放了 ' + others.map((f) => '`' + path.basename(f) + '`').join('、') + '：上面的命令只用 `' + path.basename(font) + '`。用到那几款的地方（多半是大号数字）照样各转一份，只收用到的字（如 `--symbols ' + shellArg('0123456789.:-%°') + '`、字号照那几处的样式），再在对应控件上换成那份字库。'] : []),
    '- 在目标目录用 POSIX Shell 运行下列命令。保留 `--no-compress`；转换器默认压缩，目标工程没开 `LV_USE_FONT_COMPRESSED 1` 时文字会空白。',
    '', fence + 'sh', ...commands, fence, '',
    '- 字库文件加入构建，用 `LV_FONT_DECLARE` 声明后按字号应用到全局样式。任意输入、设备返回的任意中文需要单独确认运行时字库、回退字体和存储方案。', '',
  ]
}

/** 用浏览器量实际显示大小，包含 CSS 布局和图片的原始宽高比。 */
export const embeddedImageSizes = `(() => {
  const out = []
  for (const el of document.querySelectorAll('*')) {
    const s = getComputedStyle(el)
    if (s.display === 'none' || s.visibility === 'hidden') continue
    const srcs = []
    const name = el.localName
    if (name === 'img') srcs.push(el.currentSrc || el.getAttribute('src'))
    if (name === 'use' || name === 'image') srcs.push(el.getAttribute('href') || el.getAttribute('xlink:href'))
    for (const m of s.backgroundImage.matchAll(/url\\("([^"]+)"\\)/g)) srcs.push(m[1])
    if (!srcs.length) continue
    const box = (name === 'use' ? el.ownerSVGElement || el : el).getBoundingClientRect()
    if (box.width > 0 && box.height > 0) for (const src of srcs) {
      if (src && !/^(?:data|blob):/i.test(src)) out.push([src, Math.round(box.width), Math.round(box.height)])
    }
  }
  return out
})()`

/** 浏览器里真实画出来的「字号 | 字重 | 第一个字体名」：<b> 套在粗体里会变成 900 这种，光扫样式表看不出来。
 *  这屏写了几个状态（<meta name="dsh-states">）的，每个状态切过去各量一遍（报警弹窗之类只在别的状态里露面），量完切回来 */
export const embeddedTextFonts = `(() => {
  const out = new Set()
  const put = (s) => out.add(Math.round(parseFloat(s.fontSize)) + '|' + (parseInt(s.fontWeight, 10) || 400) + '|' + s.fontFamily.split(',')[0].replace(/["']/g, '').trim().toLowerCase())
  const shown = (c) => c && c !== 'none' && c !== 'normal' && /[^\\s"']/.test(c)
  const scan = () => { for (const el of document.querySelectorAll('body *')) {
    const s = getComputedStyle(el)
    if (s.display === 'none' || s.visibility === 'hidden') continue
    const r = el.getBoundingClientRect()
    if (!r.width || !r.height) continue
    // 自己的字、输入框里的值 / 占位字、下拉框选中的那项、::before / ::after 里写的字（°C 这种）
    if ([...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) put(s)
    if (/^(input|textarea)$/.test(el.localName)) {
      if (el.value) put(s)
      else if (el.placeholder) put(getComputedStyle(el, '::placeholder'))
    }
    if (el.localName === 'select' && el.selectedOptions && el.selectedOptions.length) put(s)
    for (const pe of ['::before', '::after']) { const ps = getComputedStyle(el, pe); if (shown(ps.content)) put(ps) }
  } }
  scan()
  const de = document.documentElement
  const meta = [...document.querySelectorAll('meta')].find((m) => (m.getAttribute('name') || '').toLowerCase() === 'dsh-states')
  const names = meta ? (meta.getAttribute('content') || '').split(/[,，;；\\n]+/).map((p) => (/^\\s*([A-Za-z0-9_-]{1,32})/.exec(p) || [])[1]).filter(Boolean).slice(0, 8) : []
  if (names.length >= 2) {
    const was = de.getAttribute('data-state')
    for (const n of names) { if (n === was) continue; de.setAttribute('data-state', n); scan() }
    if (was === null) de.removeAttribute('data-state'); else de.setAttribute('data-state', was)
  }
  return [...out].map((x) => { const [z, w, f] = x.split('|'); return [Number(z), Number(w), f] })
})()`

/** 量出来的字号 × 字重（只算主字体那几处）。有一屏没量过（分批还没截到、截图过期）就返回 null，退回静态扫描，免得漏字号 */
function renderedFonts(rows, family) {
  if (!rows?.length || rows.some((r) => r.stale || !Array.isArray(r.fonts))) return null
  const all = rows.flatMap((r) => r.fonts).filter((x) => Array.isArray(x) && x[0] > 0 && x[1] > 0)
  if (!all.length) return null
  const fam = String(family || '').toLowerCase()
  const mine = fam && all.some((x) => x[2] === fam) ? all.filter((x) => x[2] === fam) : all
  return [...new Map(mine.map(([z, w]) => [z + 'x' + w, [z, w]])).values()].sort((a, b) => a[0] - b[0] || a[1] - b[1])
}

function embeddedImages(htmlByKey, rows, root) {
  const all = new Map()
  const byKey = new Map(rows.map((r) => [r.key, r]))
  const readLocal = dirReader(root)
  for (const [key, html] of htmlByKey) {
    // 统一相对地址；本地预览 URL 的路径和设计目录中的文件路径相对应。
    const row = byKey.get(key)
    const page = new URL(row?.url || key, 'http://design.invalid/')
    const add = (ref, size = '') => {
      if (!ref || /^(?:data|blob):/i.test(ref)) return
      let src
      try {
        const url = new URL(ref, page)
        const local = url.origin === page.origin && url.protocol === page.protocol
        const file = page.protocol === 'file:' && local ? path.relative(root, fileURLToPath(url)).split(path.sep).join('/') : decodeURIComponent(url.pathname).replace(/^\//, '')
        src = local ? (ref.startsWith('#') ? key : file) + url.hash : url.href
      } catch { return }
      const sizes = all.get(src) || new Map()
      const found = sizes.get(key) || new Set()
      if (size) found.add(size)
      sizes.set(key, found)
      all.set(src, sizes)
    }
    const { styles, inlineStyles, tags, links } = scanScreen(html)
    const actual = new Set()
    if (!row?.stale && Array.isArray(row?.images)) for (const [src, w, h] of row.images) {
      add(src, w + '×' + h)
      try { actual.add(new URL(src, page).href) } catch { /* 静态来源继续核对 */ }
    }
    const staticAdd = (ref, size) => {
      try { if (ref && !actual.has(new URL(ref, page).href)) add(ref, size) } catch { /* 无效地址 */ }
    }
    let svg = new Map()
    let css = styles.join('\n')
    for (const href of links) {
      const local = cssRel(root, key, href)
      if (!local) continue
      const sheet = readLocal(local)?.toString('utf8') || ''
      css += '\n' + sheet
      for (const { url, kind } of scanCss(sheet).refs) {
        if (kind === 'font') continue
        try { staticAdd(new URL(url, new URL(href, page)).href) } catch { /* 无效地址 */ }
      }
    }
    for (const { url, kind } of scanCss([...styles, ...inlineStyles].join('\n')).refs) if (kind !== 'font') staticAdd(url)
    css = css.replace(/\/\*[\s\S]*?\*\//g, '')
    for (const { name, attrs } of tags) {
      if (name === 'svg') svg = attrs
      const src = name === 'img' ? attrs.get('src') : name === 'use' || name === 'image' ? attrs.get('href') || attrs.get('xlink:href') : name === 'video' ? attrs.get('poster') : ''
      if (!src) continue
      const box = name === 'use' ? svg : attrs
      const id = box.get('id')
      const classes = (box.get('class') || '').split(/\s+/)
      let declarations = ''
      for (const [, selectors, rule] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        if (selectors.split(',').some((s) => {
          s = s.trim()
          return s === (name === 'use' ? 'svg' : name) || id && s === '#' + id || s.startsWith('.') && classes.includes(s.slice(1))
        })) declarations += rule + ';'
      }
      declarations += box.get('style') || ''
      const dimension = (axis) => {
        const decl = [...declarations.matchAll(new RegExp('(?:^|;)\\s*' + axis + '\\s*:\\s*([^;]+)', 'gi'))].at(-1)?.[1]
        const n = /^(\d*\.?\d+)(?:px)?$/i.exec((decl || box.get(axis) || '').trim())?.[1]
        return n ? Math.round(Number(n)) : 0
      }
      const w = dimension('width'), h = dimension('height')
      staticAdd(src, w && h ? w + '×' + h : w ? w + 'px 宽' : h ? h + 'px 高' : '')
    }
  }
  return [...all].map(([src, screens]) => '- `' + src.replace(/`/g, 'ʼ').replace(/[\r\n]/g, ' ') + '` — ' +
    [...screens].map(([key, sizes]) => key + '（' + ([...sizes].join(' / ') || '显示尺寸待实测') + '）').join('、'))
}

function imageMd(root, htmlByKey, rows, v8) {
  const images = embeddedImages(htmlByKey, rows, root)
  return [
    '### LVGL 图片', '',
    ...(images.length ? images : ['- 静态扫描没有找到独立图片；内联矢量和动态素材按设计稿核对。']),
    '- 按上面的显示尺寸（像素）预裁切或栅格化，转好的 C 文件放进 `ui/assets/images/`。CSS 背景记录的是元素框尺寸，转换前按 `background-size` 核对；缺尺寸的在设计预览里量一下。',
    v8
      ? '- 用 8.x 的 `lv_img_conv`。在临时素材目录运行 `./lv_img_conv.js logo.png -f -c CF_TRUE_COLOR_ALPHA`，再把输出的 C 文件移进 `ui/assets/images/`。单色图标用 `CF_ALPHA_8_BIT`，运行时按主题着色。描述符用 `lv_img_dsc_t`。'
      : '- 用目标库版本的 `scripts/LVGLImage.py`（依赖 pypng、lz4）。示例 `python3 /path/to/lvgl/scripts/LVGLImage.py --ofmt C --cf RGB565A8 -o ui/assets/images logo.png`。不透明图片可用 `RGB565`，单色图标用 `A8` 后按主题着色。描述符用 `lv_image_dsc_t`。',
    '- `icons.svg` 的每个使用到的 symbol 单独导出；图片 C 数组按目标大版本转换，8.x 和 9.x 的描述符和格式不能混用。', '',
  ]
}

const LVGL_API = [
  '- 8.3：`lv_scr_act` / `lv_scr_load`、`lv_btn_create`、`lv_img_create` / `lv_img_set_zoom`、`lv_obj_add_flag` / `lv_obj_clear_flag`、`lv_obj_clear_state`、`lv_coord_t`、样式 `img_opa` / `shadow_ofs_x`。',
  '- 9.0–9.5：`lv_screen_active` / `lv_screen_load`、`lv_button_create`、`lv_image_create` / `lv_image_set_scale`、`lv_obj_add_flag` / `lv_obj_remove_flag`、`lv_obj_remove_state`、`int32_t`、样式 `image_opa` / `shadow_offset_x`。',
  '- 9.6：沿用 9.x 控件名；弃用通用 flag API，隐藏用 `lv_obj_set_hidden` / `lv_obj_is_hidden`，点击和滚动用 `lv_obj_set_clickable` / `lv_obj_set_scrollable`。查找对象改用 `lv_obj_find_by_name`；布局注册改用 `lv_layout_create`；默认色格式读 `LV_COLOR_FORMAT_DEFAULT`。',
]

function lvglMd({ project, size }) {
  const lv = project?.lvgl
  const v8 = lv?.major === 8
  const recent = !lv || lv.major === 9 && lv.minor >= 6
  const supported = !lv || lv.major === 8 || lv.major === 9
  const api = v8 ? LVGL_API[0] : recent ? LVGL_API[2] : LVGL_API[1]
  const scroll = v8 ? 'lv_obj_clear_flag(root, LV_OBJ_FLAG_SCROLLABLE)' : recent ? 'lv_obj_set_scrollable(root, false)' : 'lv_obj_remove_flag(root, LV_OBJ_FLAG_SCROLLABLE)'
  return [
    '## 做成 LVGL C（独立 ui/）', '',
    lv ? '- 检测到 LVGL ' + [lv.major, lv.minor, lv.patch].filter((v) => v != null).join('.') + '，库目录 `' + lv.at + '`。'
      : '- 未检测到 LVGL 版本，默认按 LVGL 9.x 的最新版（9.6）设计。先向用户确认版本再写实现。工程里没有 LVGL 源码时插件在电脑上出不了图：请用户把 LVGL 放进工程（如 `lvgl/`），或者用 PlatformIO 装好依赖。',
    '- **先读目标工程的 LVGL 头文件，逐个核对每个要用的函数名和签名。** 只为目标版本写一套 C 代码。',
    supported ? '- 本次使用这一行的 API。' + api.slice(2) : '- 当前版本超出下表覆盖范围。先以项目头文件确认可用 API，再实现。',
    '', '### API 对照（查表用）', '', ...LVGL_API, '',
    '### 文件和接入', '',
    '- 所有新增界面代码放进 `ui/`。`ui.c` / `ui.h` 提供 `ui_init()` 和切屏入口；`ui_theme.c` 用文件级静态 `lv_style_t`，每个样式只初始化一次，别在函数里创建栈上的 `lv_style_t`。事件回调桩集中在 `ui_events.c`。',
    '- 一屏一对 `screens/ui_<screen>.c` / `.h`，共用控件放 `components/`，素材放 `assets/fonts/`、`assets/images/`。写 `ui/CMakeLists.txt` 和 `ui/README.md`，列出源文件、头文件目录、所用控件和集成顺序。`ui/tools/ui_dev.c` 只在电脑上出图用（见「在电脑上出图」），别加进固件构建。',
    '- 宿主初始化 LVGL、显示和输入后再调用 `ui_init()`。只在独立目录交付，已有同名模块先核对。保留宿主的 `main.c`、驱动、链接脚本、`lv_conf.h` 和 CubeMX 的 USER CODE 区；所需改动写入接入说明。',
    '- 设计尺寸 ' + size.join('×') + ' 像素。CSS flex / grid 映射到 LVGL flex / grid，固定布局照像素和对齐方式落地。屏幕根节点禁止滚动' + (supported ? '（`' + scroll + '`）' : '') + '，只有设计明确要滚动的列表才开。',
    '- 滑块（`lv_slider`）、弧形（`lv_arc`）的圆钮大小跟着轨道粗细走：钮要比轨道大，就用 `LV_PART_KNOB` 的 `pad_all` 往外撑（钮直径 = 轨道粗细 + 2 × pad）。给 KNOB 设 width / height 不生效，钮会缩成轨道粗细的小点；比对时这种小控件变形只占很少像素，要对着截图看。',
    '- `dsh-states` 对应每屏的状态枚举和状态设置函数；`data-back` 对应固定大小的页面栈，栈满要处理，栈空才走设计里的备用目的地。实体按键或旋钮用焦点组，保留设计稿的焦点、按下和禁用状态。',
    '- 在接入说明中按用到的能力列配置，例如 `LV_USE_FLEX` / `LV_USE_GRID`、`LV_USE_LABEL`' +
      (supported ? '、`' + (v8 ? 'LV_USE_BTN` / `LV_USE_IMG`、`LV_DRAW_COMPLEX' : 'LV_USE_BUTTON` / `LV_USE_IMAGE`、`LV_DRAW_SW_COMPLEX') + '`，并确认 `' + (recent ? 'LV_COLOR_FORMAT_DEFAULT' : 'LV_COLOR_DEPTH') + '`' : '') +
      '。' + (lv?.colorDepth ? ' 读到 ' + lv.colorDepth + ' 位色。' : '') + (lv?.fontCompressed != null ? ' 读到 `LV_USE_FONT_COMPRESSED ' + lv.fontCompressed + '`。' : ''),
    '',
  ]
}

function qmlMd({ project, size }) {
  const qt = project?.qt
  const v5 = qt?.major === 5
  return [
    '## 做成 Qt Quick / QML（独立 qml/）', '',
    qt?.major ? '- 检测到 Qt ' + qt.major + (qt.build ? '，构建方式 ' + qt.build : '') + '。'
      : '- Qt 主版本未确认' + (qt?.build ? '（检测到 ' + qt.build + '）' : '') + '。先确认实际 Qt 版本和构建方式；新模块暂按 Qt 6 / CMake 规划，使用 Qt 5 时按 Qt 5 写法调整。',
    '- 所有界面代码放进 `qml/`。`Main.qml` 用固定 ' + size.join('×') + ' 的窗口，最小和最大尺寸设相同，用 `StackView` 管理切页和返回；根页面不滚动，按设计给列表等局部区域加滚动。根窗口加一个 `devShow(screen, state)`（在电脑上出图用，见「在电脑上出图」）。',
    '- `theme/Theme.qml` 用主题单例集中定义变量和深浅色开关。把 mock 数据和可变状态放进 `state/AppState.qml` 单例，之后由 C++ 提供真实数据；单例写 `pragma Singleton`，在所在目录的 `qmldir` 里登记（`singleton Theme 1.0 Theme.qml`）。',
    '- 自己的 QML 文件之间用相对目录导入（`import "theme"`、`import "screens"`），别用模块 URI 导入：这样不经过构建、直接加载 `qml/Main.qml` 也能跑（插件在电脑上出图就是这样加载的）。',
    '- 每屏放一个 `screens/<Name>Page.qml`，共用控件放 `components/`。`dsh-states` 对应 QML `State`；`data-back` 在有上一页时调用 `StackView.pop()`，否则使用设计里的备用目的地。',
    '- 按设计固定像素、anchors、Row / Column / Grid 或 Qt Quick Layouts 实现。无 GPU 的板子通常走软件渲染，默认避免 QtGraphicalEffects、MultiEffect 和自定义着色器。',
    v5
      ? '- 按 Qt 5.15 使用带版本号的导入 `import QtQuick 2.15`、`import QtQuick.Controls 2.15`、`import QtQuick.Layouts 1.15`。用配置或环境变量把 Qt Quick Controls 的样式固定为 `Default`（例如 `QT_QUICK_CONTROLS_STYLE=Default`），进入 QML 前设置。'
      : '- Qt 6 使用不带版本号的导入 `import QtQuick`、`import QtQuick.Controls`、`import QtQuick.Layouts`。用配置或环境变量把 Qt Quick Controls 的样式固定为 `Basic`（例如 `QT_QUICK_CONTROLS_STYLE=Basic`），进入 QML 前设置。',
    v5
      ? '- 提供 `qml/` 下的 `.pro`、`.qrc`、`qmldir`，用资源文件打包 QML、字体和图片并登记单例。接入现有 Qt 5 CMake 工程时，在接入说明交代如何纳入同一份资源文件。'
      : '- 提供 `qml/CMakeLists.txt`，用 `qt_add_qml_module` 把 `qml/` 下的 QML、各目录的 `qmldir`、字体和图片都打进资源，写清模块 URI（给宿主加载入口用）。接入已有 Qt 6 qmake 工程前，确认如何构建或加载独立模块。',
    '- 将中文字体的 TTF/OTF 打包到 `assets/fonts/`（做法见下面「图片和字体」），用 `FontLoader` 加载并设成界面字体；板子上多半没有中文字体。',
    '- `icons.svg` 拆成单个图标文件放进 `assets/images/`；依赖 SVG 时先确认板子有 QtSvg，或导出为设计尺寸的 PNG。写 `qml/README.md` 交代构建、运行、资源路径和接入步骤。',
    '',
  ]
}

export function embeddedHandoffMd(target, options) {
  return target === 'lvgl' ? lvglMd(options) : qmlMd(options)
}

export function embeddedAssetsMd(target, { root, htmlByKey, rows, mockData, project }) {
  return [...varMd(target, htmlByKey), ...(target === 'lvgl'
    ? ['## 图片和字体', '', ...fontMd(root, htmlByKey, mockData, rows), ...imageMd(root, htmlByKey, rows, project?.lvgl?.major === 8)]
    : ['## 图片和字体', '', '- 按上面 QML 模块的资源路径打包设计用到的图片、图标和字体。', '',
      ...qmlFontMd(root, htmlByKey, mockData, rows), ...embeddedImages(htmlByKey, rows, root), ''])]
}

/** 设计里标了 data-var 的地方：会变的值，别写死成设计稿上的示例 */
function varMd(target, htmlByKey) {
  const { vars } = collectEmbeddedFonts(htmlByKey)
  if (!vars.length) return []
  return ['## 会变的值（data-var）', '',
    '- 设计里标了 ' + vars.map((v) => '`' + v + '`').join('、') + '：页面上的数是示例。' +
      (target === 'lvgl' ? '每个做成一个更新函数（如 `ui_set_' + vars[0].replace(/\W+/g, '_') + '(...)` 里调 `lv_label_set_text_fmt`），在 `ui.h` 里声明，宿主拿到真实数据时调用。'
        : '每个做成 `AppState` 单例的一个属性，界面绑定它，C++ 那边更新。'),
    '']
}

/** QML 的字体：网页字体先转 TTF，可变字体按用到的字重各切一个静态 TTF（板子上的 Qt 不一定认可变字体的字重轴） */
function qmlFontMd(root, htmlByKey, mockData, rows) {
  const { characters, weights: scanned } = collectEmbeddedFonts(htmlByKey, { root, mockData })
  const cjk = [...characters].some((c) => /[\u2E80-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF\uFF00-\uFFEF]/.test(c))
  const { main: font, others } = designFonts(root, cjk)
  const seen = font && renderedFonts(rows, libFont(font)?.family)
  const weights = seen ? [...new Set(seen.map(([, w]) => w))].sort((a, b) => a - b) : scanned
  if (!font) return ['- 设计里没有字体文件：先问用户用哪款（TTF / OTF），没有指定时可建议开放授权的 Noto Sans SC，打包进 `qml/assets/fonts/`。', '']
  const prep = fontPrep(font, weights, 'qml/assets/fonts/_src', 'qml/assets/fonts')
  const files = [...new Set(prep.files.values())]
  const lines = ['- 界面字体是设计里的 `' + path.basename(font) + '`，先核对字形覆盖和授权。']
  if (prep.prepared) {
    lines.push('- 它是' + (Array.isArray(libFont(font)?.weights) ? '可变字体，按设计用到的字重（' + weights.join(' / ') + '）各切一个静态 TTF' : '网页字体，先转成 TTF') + '，再打包（`_src/` 是中间文件，别打包）：', '', '```sh', ...prep.cmds, '```', '')
  }
  lines.push('- 打包并用 `FontLoader` 加载：' + files.map((f) => '`' + (prep.prepared ? f.replace(/^qml\//, '') : 'assets/fonts/' + path.basename(f)) + '`').join('、') + '；同一字体族的几档字重都加载后，用 `font.weight` 选字重。')
  const missedW = seen ? scanned.filter((w) => !rows.some((r) => r.fonts.some((x) => x[1] === w))) : []
  if (missedW.length) lines.push('- 样式表里还写了字重 ' + missedW.join(' / ') + '，可在浏览器里打开各屏、各状态都没看到（多半是点了才出现的弹窗，或者没用上的样式）：真用到的照上面的命令补切一份。')
  if (others.length) lines.push('- 设计里还有 ' + others.map((f) => '`' + path.basename(f) + '`').join('、') + '（数字字体之类）：照同样的办法转成 TTF 再打包。')
  lines.push('')
  return lines
}

export function embeddedVerifyMd(target, size, dest = '') {
  const [w, h] = size
  const where = dest ? '`' + dest + '`' : '工程目录'
  const shot = target === 'lvgl' ? [
    '### 在电脑上出图：插件自己编', '',
    '- `compare_design` 的 `url` 填工程目录（' + where + '），插件用电脑上的 gcc / clang 把工程里的 LVGL 源码、`ui/` 下所有 `.c` 和插件自带的出图程序编在一起，画一张 ' + w + '×' + h + ' 的图再比。LVGL 库第一次要编一会儿（之后有缓存），每次只重编 `ui/`。',
    '- 要你写一个切屏入口 **`ui/tools/ui_dev.c`**（只在电脑上用，别加进固件构建）：',
    '',
    '```c',
    '#include "ui.h"',
    '#include <string.h>',
    '/* screen：设计文件名去掉 .html（如 "home"）；state：状态名，默认状态是 "" */',
    'void ui_dev_show(const char * screen, const char * state)',
    '{',
    '    /* 切到那一屏、那个状态，把要显示的模拟数据设好 */',
    '}',
    '```',
    '',
    '- 插件编的时候：`ui/tools/` 里只编 `ui_dev.c`（别的出图程序不用写）；字库、图片的 `.c` 要放在 `ui/` 下面；`ui/` 里别引用 HAL、驱动、RTOS 的头文件。工程的 `lv_conf.h` 只搬颜色深度、字体、控件、绘制效果这些和画面有关的开关（内存、时钟、DMA2D、系统这些板子上的设置在电脑上用不了）。',
    '- 插件报编译错误就照着改；报「没有 C 编译器」时请用户装（Mac：`xcode-select --install`；Windows：MSYS2 的 gcc；Linux：gcc）。实在出不了图，请用户从模拟器或板子上截一张 ' + w + '×' + h + ' 的图，`url` 填图片路径。', '',
  ] : [
    '### 在电脑上出图：插件自己跑', '',
    '- `compare_design` 的 `url` 填工程目录（' + where + '），插件用 Python 的 PySide6 离屏加载 `qml/Main.qml`，调根对象的 `devShow(屏, 状态)`，截一张 ' + w + '×' + h + ' 的图再比。控件样式按 Basic。',
    '- 要你在 `Main.qml` 的根窗口里加一个切屏入口（出图用，留着也不影响产品）：',
    '',
    '```qml',
    '// screen：设计文件名去掉 .html（如 "home"）；state：状态名，默认状态是 ""',
    'function devShow(screen, state) {',
    '    // 切到那一屏、那个状态，把要显示的模拟数据设好',
    '}',
    '```',
    '',
    '- 界面只能用 QML 自己（和 `state/AppState.qml` 这类 QML 单例）跑起来：插件不编 C++，`main.cpp` 里注册的东西电脑上出图时没有。',
    '- PySide6 交给插件找（也认环境变量 `DSH_PYSIDE_PYTHON`），别自己在终端查或装，写好 `devShow` 就直接调 `compare_design`。插件报「没装 PySide6」时才问用户能不能装（`python3 -m pip install PySide6`，几百 MB；装在虚拟环境里的话把那个 python 的路径设到环境变量 `DSH_PYSIDE_PYTHON`）。不装就请用户从 Qt Creator 或板子上截一张 ' + w + '×' + h + ' 的图，`url` 填图片路径。', '',
  ]
  return [
    '## 做法和验收', '',
    '1. 按上面的目录和目标版本搭骨架，照屏幕表逐屏实现。先做共用控件，样式取自设计变量和用户手调值。',
    '2. 目标程序不能直接用浏览器运行。每做完一屏调 `compare_design`：`screen` 填设计文件名，`url` 填工程目录（' + where + '，插件自己出图，见下面），这屏有状态的用 `state` 逐个比。',
    '3. 修正位置、颜色和缺失元素。字边缘一圈零散的差异是字体渲染不同，可以不管；差异块里整块挪位、颜色不对、少了东西的要改。**过关线**：差异块里没有整块控件（按钮、滑块、卡片）挪位、变形、缺失，剩下的只落在字边缘（做对了一般在 2–5%）；而且对着截图把文字、数字、单位逐个核对过（写错单位像素比不太出来）。',
    '4. 交付时列明完成的屏、接入和运行方法、核对过的状态及剩余差异。', '',
    ...shot,
  ]
}
