import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { pickStyleText } from '../styles.js'
import { searchIcons } from '../icons.js'
import { MOTION_CATS, searchMotion, extractMotionSnippet } from '../motion.js'
import { searchPhotos, onlyByTheme, onlyByLook, ratioNote, orientOf, MAX_PHOTOS } from '../photos.js'
import { MATERIAL_KINDS, MATERIAL_USE, materialHint } from '../materials.js'
import { KINDS } from '../core.js'
import { extractSystem } from '../system.js'
import { saveFrame } from '../frames.js'
import { libFontsUsed, setVarDecl, setVarInHtml } from '../tweaks.js'
import { loadFontIndex, findFont, stackOf, syncFontBlock, fontBlockIds, fontPrefix, FONT_DIR } from '../fonts.js'
import { pinRoots } from '../handoff.js'
import { dirReader, pageUsesComponents } from '../comp-io.js'
import { keepImages, resolvePath, specToJsonSchema, studio, toolSession, withImages } from './shared.js'

/** extract_design_system 工具：从用户的网站 / 项目里提一套设计系统，放进库里，以后做新设计都照它来 */
export const systemTool = {
  name: 'extract_design_system',
  description:
    '从官网、项目目录或 HTML 提取品牌设计规范（配色/字体/圆角/组件）存入规范库并生成样张与 tokens.css。',
  parameters: specToJsonSchema({
    sources: { type: 'array', items: { type: 'string' }, required: true, description: '1–5 个网址、项目目录或 HTML 路径' },
    name: { type: 'string', description: '规范/品牌名，默认自动猜测' },
    default: { type: 'boolean', description: '设为默认规范，默认 true' },
  }),
  output: {
    schema: {
      type: 'object',
      additionalProperties: false,
      properties: { text: { type: 'string' }, images: { type: 'array', items: { type: 'object' } } },
      required: ['text'],
    },
    render: (_args, value) => withImages(value),
  },
  async execute(args, exec, ctx) {
    const session = exec && exec.agent && exec.agent.session
    const id = (session && session.id) || ''
    const a = args || {}
    const sources = (Array.isArray(a.sources) ? a.sources : [a.sources]).filter((x) => typeof x === 'string' && x.trim())
    if (!sources.length) return { text: '没给来源：sources 写网站地址、项目文件夹或 HTML 文件。' }
    const cwd = studio.tracker && id ? studio.tracker.cwdOf(id) : os.homedir()
    let r
    try {
      r = await extractSystem({ browser: studio.browser, sources, name: typeof a.name === 'string' ? a.name : '', cwd, makeDefault: a.default !== false })
    } catch (e) {
      return { text: `没提成：${String((e && e.message) || e).slice(0, 300)}` }
    }
    if (!r.images.length) return { text: r.text }
    const kept = await keepImages(ctx, id || 'system', r.images, true)
    if (kept.images) return { text: r.text, images: kept.images }
    return { text: `${r.text}\n（截图存在 ${path.join(r.dir, 'source')}）` }
  },
}

/** save_frame 工具：把写好的外框存进外框库（检查、算指纹、截图） */
export const frameTool = {
  name: 'save_frame',
  description:
    '校验并保存自定义外壳（含 frame.json 与 data-slot 页面）到外壳库，先读 ui-design 的 references/frames.md。',
  parameters: specToJsonSchema({
    dir: { type: 'string', required: true, description: '外壳目录路径（含 frame.json）' },
  }),
  output: {
    schema: {
      type: 'object',
      additionalProperties: false,
      properties: { text: { type: 'string' }, images: { type: 'array', items: { type: 'object' } } },
      required: ['text'],
    },
    render: (_args, value) => withImages(value),
  },
  async execute(args, exec, ctx) {
    const session = exec && exec.agent && exec.agent.session
    const id = (session && session.id) || ''
    const a = args || {}
    if (typeof a.dir !== 'string' || !a.dir.trim()) return { text: '没给 dir：写好外壳的文件夹（里面有 frame.json）。' }
    const cwd = studio.tracker && id ? studio.tracker.cwdOf(id) : os.homedir()
    const src = resolvePath(a.dir, cwd)
    let st = null
    try { st = fs.statSync(src) } catch { /* 下面说 */ }
    if (!st || !st.isDirectory()) return { text: `找不到文件夹：${src}` }
    // 外框里用组件（#30）：外框库存的是单个页面，认不了 components/，存了也是空标签
    try {
      const htmls = fs.readdirSync(src).filter((n) => /\.html?$/i.test(n)).slice(0, 500)
      const rd = dirReader(src)
      const hit = htmls.find((n) => { try { return pageUsesComponents(fs.readFileSync(path.join(src, n), 'utf8'), rd) } catch { return false } })
      if (hit) return { text: `外壳里不能用组件（<c-…>）：${hit} 用了组件。外壳存的是单个页面，把组件的内容直接写进外壳页面再存。` }
    } catch { /* 读不了：交给 saveFrame 报 */ }
    let r
    try {
      r = await saveFrame({ browser: studio.browser, src })
    } catch (e) {
      return { text: `外壳没存：${String((e && e.message) || e).slice(0, 300)}` }
    }
    if (!r.images.length) return { text: r.text }
    const kept = await keepImages(ctx, id || 'frame', r.images, true)
    if (kept.images) return { text: r.text, images: kept.images }
    return { text: r.text }
  },
}

const ORIENT = { landscape: '横图', portrait: '竖图', square: '方图' }

const themeNames = (index) => Object.values(index.themes).map((x) => x.label).join('、')
/** 别的几类里有没有对得上的：给模型指条路，不用它自己猜该搜哪类 */
function elsewhere(query, ratio, not) {
  const out = []
  for (const [kind, label] of Object.entries(MATERIAL_KINDS)) {
    const lib = kind !== not && studio.materials && studio.materials[kind]
    if (!lib || onlyByTheme(lib.index, { query })) continue
    const hits = searchPhotos(lib.index, { query, ratio, count: 3, seed: query })
    if (hits.length) out.push(`kind: "${kind}"（${label}）有：${hits.map((p) => p.alt).join('、')}`)
  }
  return out.length ? `真素材里有对得上的，换 kind 再搜一次：${out.join('；')}。` : ''
}

/** find_photos 工具：从自带图库按描述找图，复制进设计目录（图用本地文件，分享、导出、离线预览都带得走） */
export const photoTool = {
  name: 'find_photos',
  description: '从内置图库搜图复制到 assets/，返回路径、主色和摆法；缺主视觉先来找真东西。用户给的照片优先。',
  parameters: specToJsonSchema({
    query: { type: 'string', required: true, description: '画面描述，如「银茶壶」' },
    kind: { type: 'string', enum: ['photo', ...Object.keys(MATERIAL_KINDS)], description: 'photo AI 场景照（默认）、object 抠底实物、texture 织物花砖、art 名画植物图' },
    dir: { type: 'string', description: '设计目录，默认当前预览' },
    count: { type: 'number', description: `1–${MAX_PHOTOS}，默认 3` },
    ratio: { type: 'string', enum: Object.keys(ORIENT) },
  }),
  output: {
    schema: { type: 'object', additionalProperties: false, properties: { text: { type: 'string' } }, required: ['text'] },
    render: (_args, value) => [{ type: 'text', text: value.text }],
  },
  async execute(args, exec) {
    const id = toolSession(exec, '找照片')
    const a = args || {}
    const kind = Object.hasOwn(MATERIAL_KINDS, a.kind) ? a.kind : ''
    const what = kind ? MATERIAL_KINDS[kind] : '照片'
    const photos = kind ? studio.materials && studio.materials[kind] : studio.photos
    if (!photos) return { text: `这个版本的设计台没带${kind ? '真素材' : '照片'}库。这次用 CSS / SVG 画，并告诉用户这里需要一张什么样的图。` }
    const query = typeof a.query === 'string' ? a.query.trim() : ''
    if (!query) return { text: 'query 不能空：写要什么样的图，如「民宿 卧室」「银茶壶」。' }
    const cwd = studio.sessionCwd ? await studio.sessionCwd(id) : studio.tracker.cwdOf(id)
    const t = studio.tracker.stateOf(id).target
    const root = t && t.kind === 'file' ? t.root : ''
    const dir = typeof a.dir === 'string' && a.dir.trim() ? resolvePath(a.dir, cwd) : root
    if (!dir) return { text: '不知道放哪：先建好这套设计的文件夹，把路径写进 dir。' }
    const allowed = pinRoots([cwd, root])
    if (!allowed(dir)) return { text: `${dir} 不在会话目录（${cwd}）里，图不能放那儿。放进这套设计自己的文件夹。` }
    const ratio = Object.hasOwn(ORIENT, a.ratio) ? a.ratio : ''
    const search = (used) => searchPhotos(photos.index, { query, ratio, count: a.count, used, seed: dir })
    // 先搜一遍：库里没有就不用下载
    if (!search(new Set()).length) {
      return { text: `${what}里没有符合「${query}」的。${elsewhere(query, ratio, kind)}${what}现有：${themeNames(photos.index)}。换个说法再找；实在没有就用 CSS / SVG 画，并告诉用户这里需要一张什么样的图。` }
    }
    try {
      const placed = await photos.provide({ dir, allowed, pick: search })
      const want = Math.min(MAX_PHOTOS, Math.max(1, Math.floor(Number(a.count)) || 3))
      const look = onlyByLook(photos.index, { query })
      const broad = !look && onlyByTheme(photos.index, { query })
      const few = !broad && !look && placed.length < want ? `具体画面只找到这 ${placed.length} 张；要更多就只写题材再搜一次。\n` : ''
      const list = placed.map(({ p, rel }, i) => `${i + 1}. ${rel}（${ORIENT[orientOf(p.w, p.h)]} ${p.w}×${p.h}）alt：${p.alt} / ${p.altEn}${kind ? `\n   ${p.look}\n   ${materialHint(p)}` : ''}`)
      const other = broad ? elsewhere(query, ratio, kind) : ''
      return {
        text:
          `${broad ? `按题材找到 ${placed.length} 张（没有和「${query}」里具体画面对得上的标签，看描述合不合适再用；不合适就用 CSS / SVG 画，并告诉用户这里需要什么样的图）` : look ? `按颜色或花纹找到 ${placed.length} 张（是什么东西看下面的描述）` : `找到 ${placed.length} 张`}，已放进 ${path.join(dir, 'assets')}：\n${list.join('\n')}\n${few}${other ? `${other}\n` : ''}${ratioNote(placed.map((x) => x.p), ratio)}` +
          '这是按关键词找的，先看上面的描述和需求对不对得上，对不上的别用（没用上的图不会进分享包）。\n' +
          (kind
            ? `${MATERIAL_USE[kind]}\nalt 按界面语言选一个；HTML 不在这个文件夹时改相对路径。\n` +
              '这些是克利夫兰艺术博物馆的公开藏品（CC0），可以直接上线、不用署名。别写成用户自己的产品、店里的东西或「馆藏原作」；当商品图占位时，告诉用户上线前换成真商品。'
            : '用法：<img src="assets/文件名" alt="…"> 配 object-fit: cover；alt 按界面语言选一个；HTML 不在这个文件夹时改相对路径。\n' +
              '这些是 AI 生成的示意图，不是用户真实的店铺或产品：别写「实拍」，也别把图上的场景当事实写进文案；做完告诉用户上线前换成真实照片。'),
      }
    } catch (e) {
      studio.log(e)
      if (e && e.code === 'off') return { text: /^(?:1|true|yes|on)$/i.test(process.env.DESIGN_STUDIO_OFFLINE || '')
        ? `设了不联网（环境变量 DESIGN_STUDIO_OFFLINE），${what}下载不了。这次用 CSS / SVG 画，并告诉用户：去掉这个变量、重启软件就能用自带图库。`
        : `「素材库不联网」开着，${what}下载不了。这次用 CSS / SVG 画，并告诉用户：关掉这个开关就能用自带图库。` }
      if (e && e.code === 'link') return { text: `${path.join(dir, 'assets')} 指向了这个文件夹外面，图不能放那儿。` }
      if (e && /^(EACCES|EPERM|EROFS|ENOTDIR|EEXIST|ENOSPC)$/.test(e.code || '')) return { text: `${path.join(dir, 'assets')} 写不进去（${e.code}）。换一个文件夹，或者这次用 CSS / SVG 画。` }
      return { text: `${what}这会儿下载不了（网络问题）。这次先用 CSS / SVG 画，并告诉用户这里需要一张什么样的图，稍后可以再试。` }
    }
  },
}

export const findIconsTool = {
  name: 'find_icons',
  description: '离线按中英文关键词查找单色图标，返回可交给 use_icons 的 id。内置图标随时可用。',
  parameters: specToJsonSchema({
    query: { type: 'string', required: true, description: '如 温控、返回、battery' },
    set: { type: 'string', enum: ['tabler', 'phosphor'] },
    weight: { type: 'string', enum: ['outline', 'filled', 'regular', 'bold', 'fill'] },
    count: { type: 'integer', minimum: 1, maximum: 30, default: 12 },
  }),
  output: photoTool.output,
  execute(args) {
    if (!studio.icons) return { text: '设计工作台图标库未加载。' }
    const hits = searchIcons(studio.icons.index, args)
    return { text: hits.map(p => `${p.id}（${p.zh}，${p.set}/${p.weight}，${p.builtin ? '内置' : '扩展'}）`).join('\n') || '没有匹配的图标。' }
  },
}

export const useIconsTool = {
  name: 'use_icons',
  description: '把 find_icons 返回的图标合并到设计目录的 icons.svg，返回 HTML 引用方式。扩展图标首次使用需要下载。',
  parameters: specToJsonSchema({
    ids: { type: 'array', required: true, items: { type: 'string' }, minItems: 1, maxItems: 24 },
    dir: { type: 'string', description: '设计目录，默认当前预览' },
  }),
  output: photoTool.output,
  async execute(args, exec) {
    const session = toolSession(exec, '放图标')
    if (!studio.icons) return { text: '设计工作台图标库未加载。' }
    const cwd = studio.sessionCwd ? await studio.sessionCwd(session) : studio.tracker.cwdOf(session)
    const target = studio.tracker.stateOf(session).target
    const root = target?.kind === 'file' ? target.root : ''
    const dir = args?.dir?.trim() ? resolvePath(args.dir, cwd) : root
    if (!dir) return { text: '请在 dir 填写设计文件夹。' }
    try {
      const { written, missing } = await studio.icons.writeIconsSvg(dir, args?.ids, pinRoots([cwd, root]))
      const snapKind = studio.tracker.stateOf(session)?.kind || studio.tracker.snapshot?.(session)?.kind || ''
      const lines = written.length ? [
        `已写入 ${path.join(dir, 'icons.svg')}`,
        ...written.map(id => `<svg class="icon" width="24" height="24" aria-hidden="true"><use href="icons.svg#ic-${id}"></use></svg>`),
        ...(snapKind === 'embedded' ? ['嵌入式导出时按目标控件尺寸渲染单个 symbol，指定 currentColor。LVGL 可导出单色 Alpha 蒙版，QML 可使用独立 SVG 或透明 PNG。'] : []),
      ] : []
      for (const p of missing) lines.push(`${p.id} 未写入（${p.reason}）。可选内置图标：${p.alternatives.join('、')}`)
      return { text: lines.join('\n') }
    } catch (e) {
      studio.log(e)
      return { text: `无法写入图标：${e.message}` }
    }
  },
}

/** find_components 工具：离线检索内置交互/动效组件，传 id 提取精简源码 */
export const findComponentsTool = {
  name: 'find_components',
  description: '查内置交互动效组件，或传 id 取精简源码融入 tokens.css。',
  parameters: specToJsonSchema({
    query: { type: 'string' },
    category: { type: 'string', enum: MOTION_CATS },
    needs: { type: 'string', enum: ['css', 'js'] },
    id: { type: 'string' },
    count: { type: 'integer', minimum: 1, maximum: 20 },
  }),
  output: photoTool.output,
  execute(args) {
    const a = args || {}
    const id = typeof a.id === 'string' ? a.id.trim() : ''
    if (id) {
      const r = extractMotionSnippet(id)
      if (!r) {
        const shown = id.length > 40 ? id.slice(0, 40) + '…' : id
        return { text: `没有找到组件「${shown}」。可用分类（${MOTION_CATS.length} 个）：${MOTION_CATS.join('、')}。先用 query 或 category 调用 find_components 搜索，再把返回的 id 传进来。` }
      }
      const m = r.meta
      const lines = [
        `${m.zh} / ${m.en}（${m.id}，分类 ${m.cat}，${m.needs === 'js' ? '含JS' : '纯CSS'}，play: ${m.play}）`,
        `配方：${m.prompt}`,
        '',
        'HTML:',
        '```html',
        r.html,
        '```',
        '',
        'CSS:',
        '```css',
        r.css,
        '```',
      ]
      if (r.js) lines.push('', 'JS:', '```js', r.js, '```')
      lines.push(
        '',
        '接入要点：',
        '1. 保留结构与手感，把颜色、字族、圆角改接到当前项目的 tokens.css 变量与材质，别生硬贴异色补丁；保留源码中的开源出处注释（如「改写自…」）；',
        '2. 若整套 ≥4 屏且该块在 ≥2 屏复用，抽进 components/<名>.html 用 <c-名> 引用；',
        '3. 邮件（email）不使用组件库；若为 needs: js 组件，仅用于可交互载体（海报/PPT/简历/单据/大屏/图表不要写 <script>；导出分享 zip 会清理脚本）。',
      )
      return { text: lines.join('\n') }
    }
    const hits = searchMotion({ query: a.query, category: a.category, needs: a.needs, count: a.count })
    if (hits.length) {
      const rows = hits.map((c) => `${c.id}（${c.zh} / ${c.en}，${c.cat}，${c.needs === 'js' ? '含JS' : '纯CSS'}，${c.play}）— ${c.desc}`)
      return { text: rows.join('\n') + '\n\n传入 id 再次调用 find_components 即可取出精简源码与配方。' }
    }
    return { text: `没有找到匹配的组件。可用分类（${MOTION_CATS.length} 个）：${MOTION_CATS.join('、')}。换个关键词或按 category 筛选试试。` }
  },
}

const FONT_CAT = { sans: '黑体 / 无衬线', serif: '宋体 / 衬线', display: '标题', hand: '书法手写', mono: '等宽' }
/** 传未知字体名时返回可用字体清单，方便模型按需查阅 */
const fontMenu = () => {
  const idx = loadFontIndex()
  if (!idx) return ''
  const zh = idx.fonts.filter((f) => f.lang === 'zh').map((f) => `${f.zh}（${FONT_CAT[f.cat]}，${f.nzh}）`)
  const en = idx.fonts.filter((f) => f.lang !== 'zh').map((f) => `${f.en}（${f.nzh}）`)
  return `中文：${zh.join('；')}。英文（只有英文和数字）：${en.join('；')}。`
}

/** use_fonts 工具（#31）：从字体库把一款字体放进设计（复制文件 + 写 @font-face），给了 var 就顺便把变量换成它 */
export const fontTool = {
  name: 'use_fonts',
  description:
    '引入免费可商用字体到设计目录 dsh-fonts/ 并写 @font-face（普通界面用系统字体即可；传未知字体名可列全部可用字体）。',
  parameters: specToJsonSchema({
    font: { type: 'string', required: true, description: '字体名，如「思源宋体」' },
    var: { type: 'string', description: '顺便绑定的 CSS 变量如 --font-display' },
    file: { type: 'string', description: '相对设计目录的现有 .css 或 .html 文件，默认 tokens.css' },
    dir: { type: 'string', description: '设计目录，默认当前预览' },
  }),
  output: {
    schema: { type: 'object', additionalProperties: false, properties: { text: { type: 'string' } }, required: ['text'] },
    render: (_args, value) => [{ type: 'text', text: value.text }],
  },
  async execute(args, exec) {
    const id = toolSession(exec, '放字体')
    const a = args || {}
    const lib = studio.fonts
    if (!lib) return { text: '这个版本的设计台没带字体库。用系统字体栈。' }
    const f = findFont(lib.index, typeof a.font === 'string' ? a.font : '')
    if (!f) return { text: `字体库里没有「${String(a.font || '').slice(0, 40)}」。有这些：${fontMenu()}没有合适的就用系统字体栈。` }
    const cwd = studio.sessionCwd ? await studio.sessionCwd(id) : studio.tracker.cwdOf(id)
    const t = studio.tracker.stateOf(id).target
    const root = t && t.kind === 'file' ? t.root : ''
    const dir = typeof a.dir === 'string' && a.dir.trim() ? resolvePath(a.dir, cwd) : root
    if (!dir) return { text: '不知道放哪：先建好这套设计的文件夹，把路径写进 dir。' }
    const allowed = pinRoots([cwd, root])
    if (!allowed(dir)) return { text: `${dir} 不在会话目录（${cwd}）里，字体不能放那儿。放进这套设计自己的文件夹。` }
    const rel = (typeof a.file === 'string' && a.file.trim() ? a.file.trim() : 'tokens.css').replace(/\\/g, '/').replace(/^\.\//, '')
    if (!/\.(css|html?)$/i.test(rel) || rel.split('/').includes('..') || path.isAbsolute(rel)) return { text: 'file 要填设计目录里的 .css 或 .html（相对路径）。' }
    const file = path.join(dir, rel)
    // 要改的文件得是这套设计自己的：真实位置在设计文件夹里（中间哪层是指到别处的软链接也不行）
    const own = () => {
      try {
        if (!fs.lstatSync(file).isFile()) return 'none'
        const realDir = fs.realpathSync(dir)
        return fs.realpathSync(file).startsWith(realDir + path.sep) ? '' : 'out'
      } catch { return 'none' }
    }
    const bad = own()
    if (bad === 'none') return { text: `${file} 不存在：先建好 ${rel}（设计变量写在里面），再调 use_fonts。` }
    if (bad === 'out') return { text: `${file} 指向了这套设计外面（软链接），不能改。把 @font-face 写进这套设计自己的样式文件。` }
    const v = typeof a.var === 'string' ? a.var.trim() : ''
    if (v && !/^--[A-Za-z0-9_-]{1,60}$/.test(v)) return { text: 'var 要写 CSS 变量名，如 --font-display。' }
    try {
      await lib.provide(dir, [f], allowed)
    } catch (e) {
      studio.log(e)
      if (e && e.code === 'off') return { text: '「素材库不联网」开着，字体库下载不了。这次用系统字体栈，并告诉用户：关掉这个开关就能用字体库。' }
      if (e && e.code === 'link') return { text: `${path.join(dir, FONT_DIR)} 指向了这个文件夹外面，字体不能放那儿。` }
      if (e && /^(EACCES|EPERM|EROFS|ENOTDIR|EEXIST|ENOSPC)$/.test(e.code || '')) return { text: `${path.join(dir, FONT_DIR)} 写不进去（${e.code}）。这次用系统字体栈。` }
      return { text: '字体库这会儿下载不了（网络问题）。这次先用系统字体栈，稍后可以再试。' }
    }
    // 下载完再读（第一次要下好一会儿，这期间文件可能被改过）；从这里到写回不再等别的，几次调用不会互相盖掉
    if (own()) return { text: `${file} 读不了。` }
    let text
    try { text = fs.readFileSync(file, 'utf8') } catch { return { text: `${file} 读不了。` } }
    const isHtml = /\.html?$/i.test(rel)
    const stack = stackOf(f)
    let varNote = ''
    const before = v ? libFontsUsed(dir, lib.index) : null
    if (v) {
      const next = isHtml ? (setVarInHtml(text, v, stack) ?? setVarInHtml(text, v, stack, true)) : (setVarDecl(text, v, stack) ?? setVarDecl(text, v, stack, true))
      if (next === null) varNote = `${rel} 的 :root 里没有 ${v}，没改变量：自己把要用的变量写成 ${stack}。\n`
      else { text = next; varNote = `${v} 已经换成：${stack}\n` }
    }
    // 这次把变量原来的库字体换走了、整套设计都不再写它的名字：那段里去掉它（别的一概只加不减）
    const after = before ? libFontsUsed(dir, lib.index, { [rel]: text }) : null
    const drop = before && !before.partial && !after.partial ? [...before].filter((x) => !after.has(x) && x !== f.id) : []
    const synced = syncFontBlock(text, [f.id], lib.index, { prefix: fontPrefix(rel), isHtml, drop })
    if (synced !== null) text = synced
    if (!fontBlockIds(text).includes(f.id)) {
      return { text: isHtml ? `${rel} 里没有 <style>，@font-face 放不进去，什么都没改（字体文件已经放进 ${FONT_DIR}/）。file 改填这页引用的 .css（如 tokens.css），或者先在这页 <head> 里加一个 <style>。` : `${rel} 里没能写进 @font-face，什么都没改。` }
    }
    try { fs.writeFileSync(file, text) } catch (e) { return { text: `${file} 写不进去（${e.code || e.message}）。` } }
    const one = !Array.isArray(f.weights)
    const notes = [
      one ? '这款只有一种粗细：标题写 700、800 也不会变粗（已经让浏览器别硬描粗），要对比就靠字号。' : '',
      f.lang !== 'zh' ? '这款只有英文和数字，中文由字体栈后面的系统字体显示。' : '只带了常用的 6763 个汉字，生僻字由字体栈后面的系统字体显示。',
    ].filter(Boolean).join('')
    return {
      text:
        `已放进 ${path.join(dir, FONT_DIR, `${f.id}.woff2`)}（${f.zh}，${(f.size / 1024 / 1024).toFixed(1)} MB），${rel} 开头写好了 @font-face（「dsh-fonts」那段由设计台管，别改）。\n` +
        varNote +
        (v ? '' : `用法：font-family 写 ${stack}\n`) +
        notes + '\n' +
        `之后改 ${rel} 用局部修改，别整个重写（重写了那段会丢，再调一次 use_fonts）。免费可商用（SIL OFL 1.1），可以告诉用户。`,
    }
  },
}

/** pick_style 工具：用户没定风格时按题材给风格灵感（模型自己定，消费类题目总落回米色暖调；给了具体配色它照做得很好） */
export const styleTool = {
  name: 'pick_style',
  description: '可选灵感：按题材给参考卡，已有原创配色可不调用。',
  parameters: specToJsonSchema({
    subject: { type: 'string', required: true, description: '设计题材（用户原话）' },
    kind: { type: 'string', enum: KINDS, description: '设计类型' },
    count: { type: 'number', description: '方向数 1–3，默认 1' },
  }),
  output: {
    schema: { type: 'object', additionalProperties: false, properties: { text: { type: 'string' } }, required: ['text'] },
    render: (_args, value) => [{ type: 'text', text: value.text }],
  },
  async execute(args) {
    const a = args || {}
    const subject = typeof a.subject === 'string' ? a.subject.trim() : ''
    if (!subject) return { text: 'subject 不能空：写这次要做什么，用用户的原话。' }
    return { text: pickStyleText(subject, typeof a.kind === 'string' ? a.kind : '', a.count) }
  },
}
