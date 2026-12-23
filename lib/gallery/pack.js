/**
 * 设计目录 → 设计包（打 zip 给朋友、以后分享到市场都从这里出）
 *
 *   collectDesign(root)   挑要打进包的文件：只要白名单扩展名；跳过 refs/ exports/ handoff/ drafts/、_ 开头的草稿、隐藏文件（packDesign 再去掉别的 JSON）
 *   buildManifest(...)    没有 design.json 就生成一份（类型、尺寸读每屏的 meta，产品名从 <title> 拆），有就补齐屏列表
 *   packDesign(root, …)   规范化（去注释、站外链接改成 #、去表单地址）→ 图片去掉拍摄信息 → 用和机器人同一份规则查 → 出 zip
 *
 * 规则在 policy.js；这里只做「从用户的设计目录拿东西」这一层
 */

import fs from 'node:fs'
import path from 'node:path'
import { readPages, portablePages } from '../page-settings.js'
import { cleanPath, checkPack, normalizeHtml, titleOf, metaKind, message, LIMITS, capsOf, FORMAT, pctBytes, imageInfo, isDerivedLicense, ATTRIBUTION_FILE } from './policy.js'
import { writeZip } from './zip.js'
import { isPhotoAsset } from '../photos.js'
import { isMaterialAsset, materialSource } from '../materials.js'
import { stripFontBlock } from '../fonts.js'
import { decodeEntities, tokenize } from './html.js'
import { sizeFits } from '../kinds.js'

/** 页面文本 → 去掉注释、解开各种转义、全小写，用来判断提没提到某个文件 */
function refsFold(s) {
  const t = decodeEntities(s.replace(/<!--[\s\S]*?-->/g, ' ').replace(/\/\*[\s\S]*?\*\//g, ' ')).text
  return t
    .replace(/\\([0-9a-f]{1,6})\s?/gi, (m, h) => { const c = parseInt(h, 16); return c > 0 && c <= 0x10ffff ? String.fromCodePoint(c) : m })
    .replace(/%[0-9a-f]{2}/gi, (m) => { try { return decodeURIComponent(m) } catch { return m } })
    .toLowerCase()
}

const PACK_EXT = /\.(html?|css|svg|png|jpe?g|webp|gif|avif|json|md)$/i
const HTML_EXT = /\.html?$/i
const SKIP_DIRS = new Set(['refs', 'exports', 'handoff', 'drafts', 'node_modules', 'dist', 'build'])
const SKIP_FILES = new Set() // ATTRIBUTION.md 要跟着走：CC BY 的署名转手也不能丢
const MAX_SCAN = 2000

/** 目录里要打进包的文件 → { files: [{ path, abs }], skipped: [相对路径], tooBig: bool } */
export function collectDesign(root) {
  const files = []
  const skipped = []
  let scanned = 0
  let tooBig = false
  const walk = (dir, rel, depth) => {
    let list
    try { list = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
    list.sort((a, b) => a.name.localeCompare(b.name))
    for (const d of list) {
      if (++scanned > MAX_SCAN) { tooBig = true; return }
      const r = rel ? `${rel}/${d.name}` : d.name
      if (d.name.startsWith('.')) continue
      if (d.isDirectory()) {
        if (SKIP_DIRS.has(d.name.toLowerCase()) || d.name.startsWith('_')) continue
        if (depth >= LIMITS.depth) { skipped.push(r + '/'); continue }
        walk(path.join(dir, d.name), r, depth + 1)
        continue
      }
      if (!d.isFile()) { skipped.push(r); continue } // 软链接之类不跟
      if (d.name.startsWith('_') || SKIP_FILES.has(d.name.toLowerCase())) continue
      if (!PACK_EXT.test(d.name)) { skipped.push(r); continue }
      files.push({ path: r, abs: path.join(dir, d.name) })
    }
  }
  walk(root, '', 0)
  return { files, skipped, tooBig }
}

const CJK = /[㐀-鿿豈-﫿]/
const oneLine = (s, n) => [...String(s || '').replace(/[\x00-\x1f\x7f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim()].slice(0, n).join('')
const textOf = (s, n) => { const v = oneLine(s, n); return v ? (CJK.test(v) ? { zh: v } : { en: v }) : null }
/** 填的字和原来那种语言的一样（预填了没改）→ 用原来的（中英都在）；改了 → 用填的 */
const typed = (v, old) => (v && old && typeof old === 'object' && !Array.isArray(old) && Object.entries(v).every(([k, x]) => old[k] === x) ? old : v)

/** 「首页 · 晨光咖啡」→ { screen: '首页', product: '晨光咖啡' } */
export function splitTitle(title) {
  const m = /^(.*?)\s*[·•|｜]\s*(.+)$/.exec(String(title || '').trim())
  return m ? { screen: m[1].trim(), product: m[2].trim() } : { screen: String(title || '').trim(), product: '' }
}

/** dsh-design meta 里的尺寸、系统（poster 1080x1920、desktop windows） */
function metaExtra(html) {
  const tag = /<meta\b[^>]*\bname\s*=\s*["']?dsh-design["']?[^>]*>/i.exec(html.slice(0, 65536))
  const c = tag && /\bcontent\s*=\s*(["'])([^"']*)\1/i.exec(tag[0])
  const words = c ? c[2].toLowerCase().split(/[\s,;]+/) : []
  const sz = words.map((w) => /^(\d{2,4})[x×*](\d{2,4})$/.exec(w)).find(Boolean) // 两位数：嵌入式小屏（160x80、128x64）
  return { size: sz ? `${sz[1]}x${sz[2]}` : '', os: words.includes('windows') ? 'windows' : words.includes('mac') ? 'mac' : '' }
}

/**
 * 包的清单：有 design.json 就在它的基础上补（屏列表以现在目录里的为准，顺序先照清单），没有就从页面里读出来
 * screens：listScreens 排好的顶层页面文件名；htmls：文件名 → 内容
 */
export function buildManifest({ existing = null, screens, htmls, version = '', license = '', author = '', title = '', description = '', categories, tags, designLang, shareHash = '' }) {
  const m = existing && typeof existing === 'object' && !Array.isArray(existing) ? { ...existing } : {}
  const first = htmls.get(screens[0]) || ''
  const kinds = screens.map((f) => metaKind(htmls.get(f) || '')).filter(Boolean)
  const titles = new Map(screens.map((f) => [f, splitTitle(titleOf(htmls.get(f) || ''))]))
  const product = [...titles.values()].map((x) => x.product).find(Boolean) || ''
  const extra = metaExtra(first)
  const out = {
    format: FORMAT,
    type: 'template',
    // 分享时填的名字、介绍优先（改了就只留填的那种语言，免得另一种还是旧名字；没改就原样留着中英两种）
    title: typed(textOf(title, 24), m.title) || (m.title && typeof m.title === 'object' ? m.title : textOf(product || titleOf(first), 24) || { zh: '我的设计' }),
    ...(typed(textOf(description, 120), m.description) ? { description: typed(textOf(description, 120), m.description) } : m.description ? { description: m.description } : {}),
    kind: m.kind || kinds[0] || 'web',
    // 画幅这个类型收不下（网页写了 160x80）就不写，导入后按页面写的
    ...(() => { const s = [m.size, extra.size].find((x) => x && sizeFits(String(x), m.kind || kinds[0] || 'web')); return s ? { size: String(s) } : {} })(),
    ...(m.os || extra.os ? { os: m.os || extra.os } : {}),
    screens: screens.map((f) => {
      const old = Array.isArray(m.screens) ? m.screens.find((s) => s && s.file === f) : null
      const t = old && old.title ? old.title : textOf(titles.get(f).screen, 24)
      return t ? { file: f, title: t } : { file: f }
    }),
  }
  for (const k of ['style', 'categories', 'tags', 'lang', 'dark', 'assets']) if (m[k] !== undefined) out[k] = m[k]
  // 分享表单这次选的分类、标签、语言（传了就以它为准；空列表 = 不要了）
  for (const [k, v] of [['categories', categories], ['tags', tags]]) if (Array.isArray(v)) { if (v.length) out[k] = v; else delete out[k] }
  if (designLang) out.lang = designLang
  // 开源改写件（MIT 这类）：许可照原项目的，这次选的不算（再分享、再打包都不能变成 CC0）
  out.license = isDerivedLicense(m.license) ? m.license : license || m.license || 'CC0-1.0'
  // 署名：这次填了名字就用它；没填沿用清单里原来的（从市场装的模板改的，原作者在 derivedFrom 里，不在这）
  const who = oneLine(author, 40)
  if (who && out.license === 'CC-BY-4.0') out.author = { name: who } // CC0 不用署名
  else if (m.author && typeof m.author === 'object' && !m.from) out.author = m.author
  out.ai = { generated: true, tool: `dsh-design-studio${version ? '@' + version : ''}` }
  // 从别人的模板改的：带上原作（作者__名字@版本）
  const from = m.from && typeof m.from === 'object' ? m.from : null
  if (m.derivedFrom) out.derivedFrom = m.derivedFrom
  else if (from && typeof from.id === 'string' && typeof from.rev === 'string') out.derivedFrom = `${from.id}@${from.rev}`.slice(0, 90)
  if (/^[0-9a-f]{32}$/.test(shareHash)) out.shareHash = shareHash
  return out
}

/**
 * 网页 / 样式里内嵌的图片（data:image/…;base64,…）也去掉拍摄信息；改了就记一笔。
 * 只改「一整段连续 base64、后面紧跟引号或右括号」的标准写法；中间夹了换行、实体、百分号的不动（改坏了图就打不开），
 * 那种带信息的由检查拦下（imgMetaInline），让作者换成单独的图片文件
 */
export function stripInline(text, file = '', notes = null) {
  let changed = false
  // 格式按字节认（写成 webp 的 PNG 也按 PNG 去）
  const typeOf = (buf) => { const i = imageInfo(buf); return i ? i.type : '' }
  const out = String(text).replace(/(data:image\/([a-z0-9.+-]+)(?:;[a-z0-9=._-]+)*;base64,)([A-Za-z0-9+/=]+)(?=["')]|&quot;|&#39;|&apos;)/gi, (all, head, t, b64) => {
    const buf = Buffer.from(b64, 'base64')
    const ty = typeOf(buf)
    if (!ty) return all
    const clean = stripMeta(buf, ty)
    if (clean === buf || clean.length === buf.length) return all
    changed = true
    return head + clean.toString('base64')
  })
  // 不带 base64 的百分号写法（data:image/png,%89PNG…）：解出字节、去掉信息，改写成标准的 base64 写法
  const out2 = out.replace(/data:image\/([a-z0-9.+-]+)(?:;(?!base64)[a-z0-9=._-]+)*,((?:%[0-9A-Fa-f]{2}|[A-Za-z0-9!$*+.\/:;=?@_~-])+)(?=["')]|&quot;|&#39;|&apos;)/gi, (all, t, body) => {
    const buf = pctBytes(body)
    const ty = typeOf(buf)
    if (!ty) return all
    const clean = stripMeta(buf, ty)
    if (clean === buf || clean.length === buf.length) return all
    changed = true
    return `data:image/${ty === 'jpg' ? 'jpeg' : ty};base64,${clean.toString('base64')}`
  })
  if (changed && notes) notes.push({ code: 'exif', x: file })
  return changed ? out2 : text
}

/** JPEG / PNG / WebP / GIF 去掉拍摄信息（EXIF、GPS、XMP、文字块、注释）；看不懂的原样返回（AVIF 不改，带着信息的由检查拦下） */
export function stripMeta(buf, ext) {
  try {
    if (ext === 'webp') {
      if (buf.length < 12 || buf.toString('latin1', 0, 4) !== 'RIFF' || buf.toString('latin1', 8, 12) !== 'WEBP') return buf
      const parts = []
      let i = 12
      let dropped = false
      while (i + 8 <= buf.length) {
        const t = buf.toString('latin1', i, i + 4)
        const len = buf.readUInt32LE(i + 4)
        const end = i + 8 + len + (len & 1)
        if (end > buf.length) return buf
        if (t === 'EXIF' || t === 'XMP ') dropped = true
        else if (t === 'VP8X') { const c = Buffer.from(buf.subarray(i, end)); c[8] &= ~0x0c; parts.push(c) } // 去掉「有 EXIF / XMP」两个标记
        else parts.push(buf.subarray(i, end))
        i = end
      }
      if (!dropped) return buf
      const body = Buffer.concat(parts)
      const head = Buffer.from('RIFF\0\0\0\0WEBP', 'latin1')
      head.writeUInt32LE(body.length + 4, 4)
      return Buffer.concat([head, body])
    }
    if (ext === 'gif') {
      if (buf.length < 13 || buf.toString('latin1', 0, 3) !== 'GIF') return buf
      let i = 13
      if (buf[10] & 0x80) i += 3 * (1 << ((buf[10] & 7) + 1))
      const parts = [buf.subarray(0, i)]
      const sub = (j) => { while (j < buf.length && buf[j] !== 0) j += buf[j] + 1; return j + 1 }
      while (i < buf.length) {
        const t = buf[i]
        if (t === 0x3b) { parts.push(buf.subarray(i, i + 1)); return Buffer.concat(parts) }
        if (t === 0x21) {
          const label = buf[i + 1]
          const end = sub(i + 2)
          if (end > buf.length) return buf
          const xmp = label === 0xff && buf[i + 2] === 11 && buf.toString('latin1', i + 3, i + 11) === 'XMP Data'
          if (label !== 0xfe && !xmp) parts.push(buf.subarray(i, end))
          i = end
        } else if (t === 0x2c) {
          const packed = buf[i + 9]
          let j = i + 10
          if (packed & 0x80) j += 3 * (1 << ((packed & 7) + 1))
          const end = sub(j + 1)
          if (end > buf.length) return buf
          parts.push(buf.subarray(i, end))
          i = end
        } else return buf
      }
      return buf
    }
    if (ext === 'jpg' || ext === 'jpeg') {
      if (buf[0] !== 0xff || buf[1] !== 0xd8) return buf
      const parts = [buf.subarray(0, 2)]
      let i = 2
      while (i + 4 <= buf.length) {
        if (buf[i] !== 0xff) return buf
        const mk = buf[i + 1]
        if (mk === 0xda) { parts.push(buf.subarray(i)); return Buffer.concat(parts) } // 图像数据开始：后面原样
        if (mk === 0xd8 || (mk >= 0xd0 && mk <= 0xd7) || mk === 0x01) { parts.push(buf.subarray(i, i + 2)); i += 2; continue }
        const len = buf.readUInt16BE(i + 2)
        if (len < 2 || i + 2 + len > buf.length) return buf
        // APP1（EXIF / XMP）、APP13（Photoshop）、COM（注释）去掉；APP0（JFIF）、APP2（ICC 色彩）、APP14（Adobe）留着
        if (!(mk === 0xe1 || mk === 0xed || mk === 0xfe)) parts.push(buf.subarray(i, i + 2 + len))
        i += 2 + len
      }
      return buf
    }
    if (ext === 'png') {
      if (buf.length < 8 || buf.readUInt32BE(0) !== 0x89504e47) return buf
      const parts = [buf.subarray(0, 8)]
      let i = 8
      while (i + 12 <= buf.length) {
        const len = buf.readUInt32BE(i)
        const type = buf.toString('latin1', i + 4, i + 8)
        if (i + 12 + len > buf.length) return buf
        if (!['eXIf', 'tEXt', 'iTXt', 'zTXt', 'tIME'].includes(type)) parts.push(buf.subarray(i, i + 12 + len))
        i += 12 + len
        if (type === 'IEND') break
      }
      return Buffer.concat(parts)
    }
  } catch { /* 看不懂就原样 */ }
  return buf
}

// 导入器和市场的清单只接受小写 .html。仅在包内改名，保留原文件、屏顺序和画幅。
function normalizePageNames(files, manifest) {
  const names = new Map()
  const used = new Set(files.filter(f => !HTML_EXT.test(f.path) || f.path.endsWith('.html')).map(f => f.path.toLowerCase()))
  for (const f of files) {
    if (!HTML_EXT.test(f.path) || f.path.endsWith('.html')) continue
    const stem = f.path.replace(HTML_EXT, '')
    let name = stem + '.html'
    // 同时存在 detail.html 与 detail.htm / detail.HTML 时，保留全部屏且不撞名。
    for (let i = 2; used.has(name.toLowerCase()); i++) name = stem + '-' + i + '.html'
    names.set(f.path, name)
    used.add(name.toLowerCase())
  }
  if (!names.size) return
  for (const screen of manifest.screens) screen.file = names.get(screen.file) || screen.file
  const settings = manifest.pageSettings
  if (settings) settings.screens = Object.fromEntries(Object.entries(settings.screens).map(([key, row]) => [names.get(key) || key, row]))
  for (const f of files) {
    if (!HTML_EXT.test(f.path)) continue
    f.path = names.get(f.path) || f.path
    const text = f.data.toString('utf8')
    const dir = path.posix.dirname(f.path)
    let start = 0, out = ''
    for (const t of tokenize(text)) {
      if (t.type !== 'tag') continue
      for (const a of t.tag.attrs) {
        if (!['href', 'xlink:href', 'data-href', 'data-to', 'src'].includes(a.name)) continue
        const raw = a.raw.split(/[?#]/, 1)[0]
        let rel = decodeEntities(raw, true).text.trim()
        if (!rel || /^(?:\/|[a-z][\w+.-]*:)/i.test(rel)) continue
        try { rel = decodeURIComponent(rel) } catch { continue }
        const name = names.get(path.posix.join(dir, rel))
        if (!name) continue
        // 沿用原来的相对路径、查询参数和锚点，只改文件名。
        const basename = encodeURIComponent(path.posix.basename(name)).replaceAll("'", '%27')
        out += text.slice(start, a.vStart) + raw.slice(0, raw.lastIndexOf('/') + 1) + basename
        start = a.vStart + raw.length
      }
    }
    if (start) f.data = Buffer.from(out + text.slice(start))
  }
}

/**
 * 打包前的全部步骤。screens：要打进包的屏（顺序就是包里的顺序）
 * 返回 { ok, errors: [{ code, x, line, msg, sev }], flags, notes: [自动修了什么], skipped, manifest, files: [{ path, data }] }
 */
export function packDesign(root, { screens, version = '', license = '', author = '', mode = 'zip', lang = 'zh', title = '', description = '', categories, tags, designLang, shareHash = '', secrets = [], archived, versionRow, single, dependencies, settings: savedSettings, inherit = null, sourceOf = materialSource }) {
  const scoped = archived || dependencies
  const entries = archived ? [...archived].map(([key, data]) => ({ path: key, data })) : dependencies ? Object.entries(dependencies).map(([key, abs]) => ({ path: key, abs })) : null
  const { files: picked, skipped, tooBig } = scoped ? { files: entries.filter(f => PACK_EXT.test(f.path)), skipped: [], tooBig: false } : collectDesign(root)
  const notes = []
  const errors = []
  if (tooBig) errors.push({ code: 'count', n: '2000+', max: capsOf(mode).files, sev: 'error' })
  const screenSet = new Set(screens.map((s) => s.toLowerCase()))
  let existing = null
  const files = []
  const htmls = new Map()
  for (const f of picked) {
    if (f.path === 'design.json') {
      try { if (!single) existing = JSON.parse(f.data?.toString('utf8') || fs.readFileSync(f.abs, 'utf8')) } catch { existing = null }
      continue
    }
    // 不在画布上的顶层页面（方向稿删掉了、改名前的旧文件）：不打包
    if (HTML_EXT.test(f.path) && !f.path.includes('/') && !screenSet.has(f.path.toLowerCase())) { skipped.push(f.path); continue }
    // 别的 JSON（设置、记录、导出的数据…）：模板用不上（不能跑脚本），可能带着个人信息，不打包；只留调节滑块的 tweaks.json
    // 和模拟数据 mock.json（#30：原型的数据源，少了它页面上的绑定全是占位、几种状态一起露出来；JSON 整份查个人信息）
    if (/\.json$/i.test(f.path) && f.path !== 'tweaks.json' && f.path !== 'mock.json') { skipped.push(f.path); continue }
    let data
    try {
      const size = f.data ? f.data.length : fs.statSync(f.abs).size
      if (size > 4 * 1024 * 1024) { errors.push({ code: 'big', x: f.path, n: Math.ceil(size / 1024) + 'KB', max: '400KB', sev: 'error' }); continue }
      data = f.data || fs.readFileSync(f.abs)
    } catch { continue }
    const ext = f.path.slice(f.path.lastIndexOf('.') + 1).toLowerCase()
    // 字体库（#31）：字体文件不进包（市场只收系统字体），设计台管的 @font-face 那段去掉，字体栈后面的系统字体顶上
    if (HTML_EXT.test(f.path) || ext === 'css') {
      const raw = data.toString('utf8')
      const bare = stripFontBlock(raw)
      if (bare !== raw) { notes.push({ code: 'fontLib', x: f.path }); data = Buffer.from(bare, 'utf8') }
    }
    if (HTML_EXT.test(f.path)) {
      const r = normalizeHtml(data.toString('utf8'), { file: f.path })
      if (r.changes.length) notes.push(...r.changes)
      const text = stripInline(r.text, f.path, notes)
      htmls.set(f.path, text)
      files.push({ path: f.path, data: Buffer.from(text, 'utf8') })
    } else if (ext === 'css' || ext === 'svg') {
      const text = data.toString('utf8')
      const clean = stripInline(text, f.path, notes)
      files.push({ path: f.path, data: clean === text ? data : Buffer.from(clean, 'utf8') })
    } else if (ext === 'jpg' || ext === 'jpeg' || ext === 'png' || ext === 'webp' || ext === 'gif') {
      const clean = stripMeta(data, ext)
      if (clean.length !== data.length) notes.push({ code: 'exif', x: f.path })
      files.push({ path: f.path, data: clean })
    } else {
      files.push({ path: f.path, data })
    }
  }
  // 自带照片库和真素材的图：找图时多拿的、页面没用上的不打包。宁可多带：页面里（解码后）提到这个文件名就留，注释里的不算
  // mock.json 也算（#30：头像、商品图写在模拟数据里，页面用 data-mock-attr 绑上）
  const refText = files.filter((f) => /\.(html?|css|svg)$/i.test(f.path) || f.path === 'mock.json').map((f) => refsFold(Buffer.from(f.data).toString('utf8'))).join('\n')
  const dropped = new Set()
  for (let i = files.length - 1; i >= 0; i--) {
    const f = files[i]
    const ai = isPhotoAsset(f.path)
    if (HTML_EXT.test(f.path) || (!ai && !isMaterialAsset(f.path))) continue
    if (refText.includes(path.posix.basename(f.path).toLowerCase())) { if (ai) notes.push({ code: 'aiPhoto', x: f.path }) }
    else { skipped.push(f.path); dropped.add(f.path.toLowerCase()); files.splice(i, 1) }
  }
  // 以实际入包的文件逐屏核对，读失败、被跳过或同一屏请求两次都不能算成功。
  const packed = new Set(files.filter(f => HTML_EXT.test(f.path)).map(f => f.path))
  const order = screens.filter((s) => {
    if (packed.delete(s)) return true
    errors.push({ code: 'screenMissing', x: s, sev: 'error' })
    return false
  })
  const manifest = buildManifest({ existing, screens: order, htmls, version, license, author, title, description, categories, tags, designLang, shareHash })
  // 开源改写件（inherit：设计目录 design.json 里的许可和出处）：只打一屏、打旧版本时也照原样带上许可、出处和 ATTRIBUTION.md
  if (inherit && isDerivedLicense(inherit.license)) {
    manifest.license = inherit.license
    if (!manifest.derivedFrom && inherit.derivedFrom) manifest.derivedFrom = inherit.derivedFrom
  }
  // 开源改写件或由路由显式标记含图标/素材署名（inherit.attribution）时，单屏 / 旧版本打包保留 ATTRIBUTION.md
  if (inherit && (isDerivedLicense(inherit.license) || inherit.attribution) && !files.some((f) => f.path.toLowerCase() === ATTRIBUTION_FILE.toLowerCase())) {
    // 只认设计目录里的普通文件（软链接不跟，免得把目录外的文件打进包），大小和别的文件一样设上限
    try {
      // 文件名大小写和检查一样不计较（attribution.md 也认），区分大小写的磁盘上照样找得到
      const name = fs.readdirSync(root).find((n) => n.toLowerCase() === ATTRIBUTION_FILE.toLowerCase())
      if (name) {
        const abs = path.join(root, name)
        const st = fs.lstatSync(abs)
        if (st.isFile() && st.size <= 64 * 1024) files.push({ path: ATTRIBUTION_FILE, data: fs.readFileSync(abs) })
      }
    } catch { /* 没有：检查会报缺 */ }
  }
  if (mode === 'zip') {
    const settings = portablePages(savedSettings || (single ? {} : readPages(root, true)), order)
    if (versionRow) {
      const first = versionRow.viewports[order[0]]
      if (first) { manifest.kind = first.kind; manifest.size = first.w + 'x' + first.h }
      for (const row of manifest.screens) {
        const v = versionRow.viewports[row.file]
        if (v && !settings.screens[row.file]) settings.screens[row.file] = { original: { kind: v.kind, size: v.w + 'x' + v.h } }
      }
    }
    if (Object.keys(settings.screens).length || settings.devices !== undefined) manifest.pageSettings = settings
  }
  if (dropped.size && Array.isArray(manifest.assets)) manifest.assets = manifest.assets.filter((x) => !(x && typeof x.path === 'string' && dropped.has(String(cleanPath(x.path) || x.path).toLowerCase())))
  // 带走的真素材替用户登记出处（投稿要求写明；已经写了的不动）
  for (const f of files) {
    const url = sourceOf(f.path, f.data)
    if (!url) continue
    if (!Array.isArray(manifest.assets)) manifest.assets = []
    if (!manifest.assets.some((x) => x && typeof x.path === 'string' && String(cleanPath(x.path) || x.path).toLowerCase() === f.path.toLowerCase())) manifest.assets.push({ path: f.path, source: 'cc0', url })
  }
  normalizePageNames(files, manifest)
  files.unshift({ path: 'design.json', data: Buffer.from(JSON.stringify(manifest, null, 2) + '\n', 'utf8') })
  const r = checkPack(files, { mode })
  // 只该留在作者电脑上的东西（分享记号）：哪个文件里有都拦
  for (const sec of secrets.filter((x) => typeof x === 'string' && x.length >= 16)) {
    for (const f of files) if (Buffer.from(f.data).includes(sec)) errors.push({ code: 'secret', x: f.path, sev: 'error' })
  }
  const all = [...errors, ...r.errors].map((p) => ({ ...p, msg: message(p, lang) }))
  return {
    ok: !all.length,
    errors: all,
    flags: r.flags.map((p) => ({ ...p, msg: message(p, lang) })),
    notes,
    skipped: skipped.slice(0, 50),
    manifest,
    files,
    bytes: r.bytes,
  }
}

/** 包 → zip（design.json 在最前，屏按顺序，其余按路径） */
export function zipOf(pack, now = new Date()) {
  if (pack.ok === false) throw Error(pack.errors[0].msg)
  const rank = new Map(pack.manifest.screens.map((s, i) => [s.file, i]))
  const files = [...pack.files].sort((a, b) => {
    if (a.path === 'design.json') return -1
    if (b.path === 'design.json') return 1
    const ra = rank.has(a.path) ? rank.get(a.path) : 1e6
    const rb = rank.has(b.path) ? rank.get(b.path) : 1e6
    return ra - rb || a.path.localeCompare(b.path)
  })
  return writeZip(files, { now })
}
