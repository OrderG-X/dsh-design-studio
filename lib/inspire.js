/**
 * 设计库 › 灵感：只存在用户电脑上，不上传、不统计
 *
 *   <库>/inspiration.json          { format: 1, items: [{ id, type, at, … }] }，新的在前
 *     image  { name, file, w, h }   拖进来的参考图（图在 <库>/inspiration/<file>）→「照这个做」走参考图流程
 *     url    { url, name }          存下的网址 →「提取设计系统」
 *     style  { name, style, mid? }  我的风格（从当前设计存下来的一组配色、字体、圆角；mid＝从市场收藏的那张）→ 和内置风格卡放一起用
 *     component { mid, name }       收藏的内置组件，按稳定 id 在当前组件清单里打开
 *     market { mid, mtype, name }   收藏的市场设计（模板 / 设计系统）：只记 id；离线看靠市场缓存，下架了界面标「已下架」
 *
 * 风格的字段和风格卡一样（policy.checkStyle 的白名单）；本机存的不卡对比度（分享时才卡）
 */

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { listMotion } from './motion.js'
import { LIBRARY_DIR } from './works.js'
import { checkStyle, imageInfo } from './gallery/policy.js'
import { ID_RE } from './gallery/market.js'

const MAX_ITEMS = 300
const MAX_IMAGE = 6 * 1024 * 1024
const IMG_EXT = { png: 'png', jpg: 'jpg', webp: 'webp', gif: 'gif', avif: 'avif' }
const oneLine = (s, n) => [...String(s == null ? '' : s).replace(/[\x00-\x1f\x7f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim()].slice(0, n).join('')

export function createInspiration({ dir = LIBRARY_DIR, log = () => {}, now = Date.now } = {}) {
  const file = path.join(dir, 'inspiration.json')
  const imgDir = path.join(dir, 'inspiration')

  function load() {
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
      if (raw && Array.isArray(raw.items)) return { format: 1, trash: Array.isArray(raw.trash) ? raw.trash.filter(it => it?.type === 'image' && typeof it.id === 'string' && typeof it.file === 'string' && Number.isFinite(it.removedAt)) : [], items: raw.items.filter((x) => x && typeof x.id === 'string' && /^[a-z0-9]{8,32}$/.test(x.id)) }
    } catch (e) {
      if (e.code !== 'ENOENT') {
        log(e)
        try { fs.copyFileSync(file, `${file}.bad-${now()}`) } catch { /* 算了 */ }
      }
    }
    return { format: 1, items: [], trash: [] }
  }

  const newId = () => crypto.randomBytes(8).toString('hex')

  function cleanFailedFile(p) {
    try { fs.rmSync(p, { force: true }) } catch (e) { log(e) }
  }

  function save(data) {
    const expired = data.trash.filter(it => now() - it.removedAt > 30 * 86400000)
    data.trash = data.trash.filter(it => !expired.includes(it))
    fs.mkdirSync(dir, { recursive: true })
    const tmp = `${file}.${process.pid}.${newId()}.tmp`
    try {
      fs.writeFileSync(tmp, JSON.stringify(data, null, 1), { mode: 0o600 })
      fs.renameSync(tmp, file)
      for (const item of expired) if (item.file === path.basename(item.file) && !data.items.some(it => it.file === item.file)) cleanFailedFile(path.join(imgDir, item.file))
    } catch (e) {
      cleanFailedFile(tmp)
      throw e
    }
  }

  function ensureRoom(data) {
    if (data.items.length >= MAX_ITEMS) {
      throw Object.assign(new Error(`收藏已满（最多 ${MAX_ITEMS} 项）。请先整理收藏。`), { code: 'inspirationFull' })
    }
  }

  function add(data, item) {
    ensureRoom(data)
    const it = { id: newId(), at: now(), ...item }
    data.items.unshift(it)
    save(data)
    return it
  }

  /** 参考图：data 是图片的 Buffer */
  function addImage({ name, data }) {
    if (!Buffer.isBuffer(data) || !data.length) throw new Error('不是图片')
    if (data.length > MAX_IMAGE) throw new Error('图片太大（最多 6MB）')
    const info = imageInfo(data)
    const ext = info && IMG_EXT[info.type]
    if (!ext) throw new Error('不是图片')
    const index = load()
    ensureRoom(index)
    const id = newId()
    const it = { id, at: now(), type: 'image', name: oneLine(name, 60) || 'image', file: `${id}.${ext}`, w: info.w, h: info.h }
    const image = path.join(imgDir, it.file)
    fs.mkdirSync(imgDir, { recursive: true })
    const fd = fs.openSync(image, 'wx', 0o600)
    try {
      try { fs.writeFileSync(fd, data) } finally { fs.closeSync(fd) }
      index.items.unshift(it)
      save(index)
    } catch (e) {
      cleanFailedFile(image)
      throw e
    }
    return it
  }

  /** 网址：只收 http(s)，带不带协议都行 */
  function addUrl({ url, name }) {
    let s = String(url || '').trim()
    if (!/^https?:\/\//i.test(s)) s = 'https://' + s
    let u
    try { u = new URL(s) } catch { throw new Error('不是网址') }
    if (!/^https?:$/.test(u.protocol) || !u.hostname.includes('.') || s.length > 500) throw new Error('不是网址')
    const data = load()
    const href = u.href
    const old = data.items.find((x) => x.type === 'url' && x.url === href)
    if (old) return old
    return add(data, { type: 'url', url: href, name: oneLine(name, 60) || u.hostname })
  }

  /** 我的风格：字段按风格卡的白名单查；对比度本机不卡 */
  function addStyle({ name, style, mid }) {
    const problems = checkStyle(style).filter((p) => p.code !== 'contrast')
    if (problems.length) throw new Error(`风格不对：${problems.map((p) => p.x).join('、')}`)
    const s = {}
    for (const k of ['c', 'head', 'w', 'radius', 'shadow', 'nzh', 'nen', 'dzh', 'den', 'bgImage']) if (style[k] !== undefined) s[k] = style[k]
    // 从市场收藏的：同一张只存一份
    const from = typeof mid === 'string' && ID_RE.test(mid) ? mid : ''
    const data = load()
    if (from) {
      const old = data.items.find((x) => x.type === 'style' && x.mid === from)
      if (old) return old
    }
    return add(data, { type: 'style', name: oneLine(name, 24) || '我的风格', style: s, ...(from ? { mid: from } : {}) })
  }

  /** 收藏市场上的一套：同一套只记一次 */
  function addMarket({ mid, mtype, name }) {
    const id = String(mid || '')
    if (!ID_RE.test(id) || (mtype !== 'template' && mtype !== 'system')) throw new Error('不是市场上的设计')
    const data = load()
    const old = data.items.find((x) => x.type === 'market' && x.mid === id)
    if (old) return old
    return add(data, { type: 'market', mid: id, mtype, name: oneLine(name, 40) || id.split('__')[1] })
  }

  function addComponent({ mid }) {
    const c = listMotion().find((x) => x.id === mid)
    if (!c) throw new Error('找不到这个组件')
    const data = load()
    const old = data.items.find((x) => x.type === 'component' && x.mid === mid)
    return old || add(data, { type: 'component', mid, name: c.zh })
  }

  function remove(id) {
    const data = load()
    const i = data.items.findIndex((x) => x.id === id)
    if (i < 0) return false
    const [gone] = data.items.splice(i, 1)
    if (gone.type === 'image' && gone.file) try { fs.rmSync(path.join(imgDir, path.basename(gone.file)), { force: true }) } catch { /* 算了 */ }
    save(data)
    return true
  }

  function trashImage(id) {
    const data = load()
    const i = data.items.findIndex(it => it.id === id && it.type === 'image')
    if (i < 0) throw new Error('找不到参考图')
    data.trash.unshift({ ...data.items.splice(i, 1)[0], removedAt: now() })
    save(data)
  }

  function restoreImage(id) {
    const data = load()
    const i = data.trash.findIndex(it => it.id === id && now() - it.removedAt <= 30 * 86400000)
    if (i < 0) throw new Error('参考图已不在回收站')
    ensureRoom(data)
    const { removedAt, ...item } = data.trash.splice(i, 1)[0]
    data.items.unshift(item)
    save(data)
  }

  /** 图片文件的绝对路径（只认登记过的） */
  function imageFile(id) {
    const it = load().items.find((x) => x.id === id && x.type === 'image')
    if (!it || !it.file || path.basename(it.file) !== it.file) return null
    const p = path.join(imgDir, it.file)
    return fs.existsSync(p) ? p : null
  }

  return { list: () => load().items, trashList: () => load().trash.filter(it => now() - it.removedAt <= 30 * 86400000).map(({ id, name }) => ({ id, name })), addImage, addUrl, addStyle, addMarket, addComponent, remove, trashImage, restoreImage, imageFile, file }
}
