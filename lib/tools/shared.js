import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { toolHome } from '../paths.js'
import { originalOf, designOf, fitSize, metaOfFile, pickScreens } from '../look.js'

/**
 * 几行之间靠这个互通（同一个包里的模块 Node 只加载一次）：工作台起来后放 tracker、无头浏览器（browser）、开发服务器页面的登录状态（loginFor，见 dev-login.js）；
 * 「自动打开预览」那行开着时 autoOpen > 0
 */
export const studio = { tracker: null, impl: null, openPreview: null, autoOpen: 0, defaultOn: 0, offline: 0, annotations: 0, isEnabled: () => true, setEnabled: null, restampBlank: null, skillInvalidators: new Set(), check: null, look: null, browser: null, canvasThumbs: null, loginFor: null, selectedFocus: null, liveRoute: null, market: null, photos: null, materials: null, icons: null, fonts: null, sessionCwd: null, paths: null, collectNotices: null, log: () => {} }

// 参考图：没有本地设计目录（开发服务器 / 还没开始）时存这里
export { REFS_DIR } from '../paths.js'

export const toolSession = (exec, what) => {
  const session = exec && exec.agent && exec.agent.session
  const id = session && session.id
  if (!id) throw new Error(`拿不到当前会话，没法${what}`)
  if (!studio.tracker) throw new Error(`「设计工作台」在 DSH 的插件页里关着，打开后再${what}`)
  return id
}

export function specToJsonSchema(spec) {
  const properties = {}
  const required = []
  for (const [key, node] of Object.entries(spec)) {
    const { required: isRequired, ...rest } = node
    properties[key] = rest
    if (isRequired) required.push(key)
  }
  return { type: 'object', properties, ...(required.length ? { required } : {}) }
}

/** 路径里的 ~ 换成家目录，相对路径按会话的目录算 */
export const resolvePath = (p, cwd) => path.resolve(cwd, String(p).trim().replace(/^~(?=$|[\\/])/, toolHome()))

/** 无头浏览器用的尺寸：没写尺寸的幻灯片 / 海报按页面实际大小（和右侧栏的画幅一样） */
export const fitted = (b, d, names) => (d.auto && b && b.available() ? fitSize(b, pickScreens(d.snap, names, names && names.length ? 40 : 6).list, d.kind, d.size) : d.size)

/** 这个会话在预览的设计：哪几屏、哪类、多大（工具在无头浏览器里量 / 截图用） */
export function designFor(id, screenKey = '') {
  const rawSnap = studio.tracker.snapshot(id)
  const selected = screenKey || (studio.selectedFocus ? studio.selectedFocus(id, rawSnap) : rawSnap.focus)
  const snap = selected && selected !== rawSnap.focus ? { ...rawSnap, focus: selected } : rawSnap
  const t = snap.target
  const sc0 = (snap.screens || [])[0]
  const first = t && t.kind === 'file' ? path.join(path.dirname(t.file), (sc0 && sc0.key) || path.basename(t.file)) : ''
  const focus = t && t.kind === 'file'
    ? (snap.focus && snap.focus !== rawSnap.focus ? path.join(t.root || path.dirname(t.file), snap.focus) : t.file)
    : ''
  const row = snap.pageSettings?.screens?.[snap.focus]
  const declared = () => metaOfFile(focus) || (row?.original ? row.original.kind + ' ' + row.original.size : '') || (first && first !== focus ? metaOfFile(first) : '')
  return { snap, ...(row?.followSource ? originalOf(snap, declared()) : designOf({ ...snap, ...row?.current }, declared)) }
}

/** 工具结果显示成：文字 + 一张张图 */
export function withImages(value) {
  const blocks = [{ type: 'text', text: value.text }]
  for (const ref of Array.isArray(value.images) ? value.images : []) blocks.push({ type: 'image', attachment: ref })
  return blocks
}

/** 存成文件的截图（老版本 DSH）只留一天 */
function pruneLookDir(maxAge = 24 * 3600 * 1000) {
  let dirs = []
  try { dirs = fs.readdirSync(LOOK_DIR) } catch { return }
  const old = Date.now() - maxAge
  for (const d of dirs) {
    const dir = path.join(LOOK_DIR, d)
    try {
      for (const f of fs.readdirSync(dir)) {
        const p = path.join(dir, f)
        if (fs.statSync(p).mtimeMs < old) fs.rmSync(p, { force: true })
      }
      if (!fs.readdirSync(dir).length) fs.rmdirSync(dir)
    } catch { /* 删不掉下次再说 */ }
  }
}

/** look_design 截的图存进 DSH 的附件库；附件引用（可序列化）放在工具结果里，render 直接读 */
const LOOK_DIR = path.join(os.tmpdir(), 'dsh-design-look')

/**
 * 截的图交给 DSH：存进附件库，附件引用（可序列化）放进工具结果，render 直接读 → { images }。
 * 附件库用不了（老版本 DSH）：toFile 时存成文件 → { files }（一天前的顺手删掉），否则 {}
 */
export async function keepImages(ctx, id, list, toFile = false) {
  const attachments = ctx && typeof ctx.get === 'function' ? ctx.get('attachments') : null
  if (attachments) {
    try {
      const refs = await attachments.saveImages(list.map((s, i) => ({ data: s.jpg, mediaType: 'image/jpeg', name: `design-${String(s.key).replace(/[^\w-]+/g, '-')}-${i + 1}.jpg` })))
      return { images: [...refs] }
    } catch (e) { studio.log(e) }
  }
  if (!toFile) return {}
  pruneLookDir()
  const dir = path.join(LOOK_DIR, String(id).replace(/[^\w-]+/g, '_'))
  fs.mkdirSync(dir, { recursive: true })
  const files = list.map((s, i) => {
    const f = path.join(dir, `${Date.now().toString(36)}-${i + 1}-${String(s.key).replace(/[^\w.-]+/g, '-')}.jpg`)
    fs.writeFileSync(f, s.jpg)
    return f
  })
  return { files }
}
