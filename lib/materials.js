/**
 * 真素材库：克利夫兰艺术博物馆的公开藏品（CC0），给不会画图的模型直接用。find_photos 传 kind 时走这里。
 *
 * - 三类：object 抠好底的实物、texture 织物花砖、art 画和版画。每类一个 npm 包，用到哪类才下哪类。
 * - 目录 materials-index.json 随插件发，搜索不联网。每件都写清长什么样、主色、放什么底、画面哪边空、纸底什么色：
 *   很多模型看不见图，全靠这些字判断怎么用。
 * - 搜索、下载、逐张核对、复制都是 photos.js 那一套。
 * - 复制进设计目录的文件名都带 museum- 前缀：打包时认它登记出处，转代码时说明可以直接上线。
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createPhotos } from './photos.js'

export const MATERIAL_PREFIX = 'museum-'
export const MATERIAL_EXT = '.webp'
export const MATERIAL_KINDS = { object: '抠底实物', texture: '织物花砖', art: '画和版画' }
export const MATERIALS_CACHE = process.env.DSH_DESIGN_MATERIALS_CACHE || path.join(os.homedir(), '.dsh', 'cache', 'dsh-design-studio', 'materials')
const INDEX_FILE = fileURLToPath(new URL('./materials-index.json', import.meta.url))
const ID_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/

/** 读目录 → { object, texture, art }，每类一份 photos.js 认得的目录；格式不对的条目不要 */
export function loadMaterialIndex(file = INDEX_FILE) {
  let raw
  try { raw = JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return null }
  if (!raw || raw.format !== 1 || !raw.packs || !raw.themes || !Array.isArray(raw.items)) return null
  const out = {}
  for (const kind of Object.keys(MATERIAL_KINDS)) {
    const pack = raw.packs[kind]
    if (!pack || typeof pack.package !== 'string' || typeof pack.version !== 'string') return null
    const photos = raw.items.filter((p) => p && p.kind === kind && ID_RE.test(String(p.id)) && /^[0-9a-f]{64}$/.test(String(p.sha256)) && p.w > 0 && p.h > 0 && raw.themes[p.theme])
    const themes = Object.fromEntries(Object.entries(raw.themes).filter(([k]) => photos.some((p) => p.theme === k)))
    out[kind] = { format: 1, package: pack.package, version: pack.version, generic: raw.generic || [], loose: true, themes, photos } // loose：只说了颜色也给
  }
  return out
}

/** 每类一份取图的；某类没下过不影响别的类 */
export function createMaterials({ market, index = loadMaterialIndex(), cacheDir = MATERIALS_CACHE, log = () => {}, now = Date.now } = {}) {
  const out = {}
  for (const kind of Object.keys(MATERIAL_KINDS)) {
    out[kind] = createPhotos({ market, index: index[kind], cacheDir: path.join(cacheDir, kind), folder: kind, prefix: MATERIAL_PREFIX, ext: MATERIAL_EXT, log, now })
  }
  return out
}

const ID_IN_NAME = new RegExp(`^${MATERIAL_PREFIX}([a-z0-9-]+)\\${MATERIAL_EXT}$`)
/** 这个文件是不是真素材（按文件名认） */
export const isMaterialAsset = (name) => ID_IN_NAME.test(path.posix.basename(String(name).replace(/\\/g, '/')))

let sources = null
/** 真素材的出处网址；认不出（用户自己起了同样前缀的名字）给空。给了 data 就核对内容：用户拿自己的图换掉的也不算 */
export function materialSource(name, data) {
  const m = ID_IN_NAME.exec(path.posix.basename(String(name).replace(/\\/g, '/')))
  if (!m) return ''
  if (!sources) sources = new Map(Object.values(loadMaterialIndex() || {}).flatMap((x) => x.photos.map((p) => [p.id, p])))
  const p = sources.get(m[1])
  if (!p || (data && crypto.createHash('sha256').update(data).digest('hex') !== p.sha256)) return ''
  return p.source
}

const SIDE = { top: '上方', bottom: '下方', left: '左侧', right: '右侧' }
const INK = { dark: '深色字', light: '浅色字' }

/** 看不见图也知道怎么摆：主色、放什么底、哪边能压字 */
export function materialHint(p) {
  const bits = []
  if (Array.isArray(p.hex) && p.hex.length) bits.push(`主色 ${p.hex.join(' ')}`)
  if (p.kind === 'object') bits.push(p.on === 'dark' ? '放深底（浅底上边缘会糊）' : p.on === 'light' ? '放浅底（深底上边缘会糊）' : '深底浅底都行')
  if (p.kind === 'art') {
    if (p.paper) bits.push(`四边是干净的纸底 ${p.paper}：页面（或那一块）底色设成它，图就和页面连成一片，字放旁边的空白里`)
    if (p.quiet) bits.push(`${SIDE[p.quiet.side]}空（${p.quiet.hex}），可压${INK[p.quiet.ink]}`)
    else if (!p.paper) bits.push('画面满，字放画外')
  }
  return bits.join('；')
}

export const MATERIAL_USE = {
  object: '用法：透明底，直接叠在任何底色上，别加白框、别裁成圆角卡片。当主角就放大到占画面一半左右，可以出血、压住标题一角；要落地感就在下面垫一块柔和的椭圆影子，或用 filter: drop-shadow。',
  texture: '用法：大面积铺（background-size: cover），不能无缝平铺，别用 repeat。花纹密，字别直接压上去：垫一块纯色，颜色从主色里取。也可以只露一条边、一个角。',
  art: '用法：整张当主视觉或半幅出血（object-fit: cover），整页配色从主色里取。标题只压在写明空的那一侧，其余情况放画外；别蒙整层黑。',
}
