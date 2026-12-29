import fs from 'node:fs'
import path from 'node:path'
import { scopeFor, parseTarget, KINDS } from '../core.js'
import { canonicalPath } from '../design-scope.js'
import { validDevices } from '../page-settings.js'
import { MOCK_FILE, mockOf } from '../mock.js'
import { dirReader, designComponents, formatComponents } from '../comp-io.js'
import { annotationPrompt } from '../annotations.js'
import { specToJsonSchema, studio } from './shared.js'

/** preview_page 工具（tool.js 挂到 DSH；不在工作台的 apply 里挂，好让它单独开关、也能挂进设计模式） */
export const previewTool = {
  name: 'preview_page',
  description:
    '在右侧「设计工作台」实时预览本机 HTML 设计稿或开发服务器（后续改动自动刷新，无需重复调用）。新画或改设计稿前先加载 ui-design 技能；把已有项目改好看也先加载它，直接改源码、不新建设计稿；仅把回答做成一页且有 show_page 时改用 show_page。',
  parameters: specToJsonSchema({
    target: { type: 'string', required: true, description: '本机 HTML 绝对路径，或开发服务器地址/端口（如 5173）' },
    kind: {
      type: 'string',
      enum: KINDS,
      description: '设计类型（详见 ui-design 技能类型表），默认 web',
    },
    size: { type: 'string', description: '画幅 WxH，如 1080x1920，默认按类型' },
    devices: { type: 'array', items: { type: 'string' }, description: '初始响应式设备视口列表，如 ["390x844","820x1180"]' },
    screens: {
      type: 'array',
      items: { type: 'string' },
      description: '开发服务器要并排展示的路由，如 ["/","/#/login"]',
    },
  }),
  output: {
    schema: {
      type: 'object',
      additionalProperties: false,
      properties: { text: { type: 'string' }, url: { type: 'string' } },
      required: ['text'],
    },
    render: (_args, value) => [{ type: 'text', text: value.text }],
  },
  async execute(args, exec) {
    const session = exec && exec.agent && exec.agent.session
    const id = session && session.id
    if (!id) throw new Error('拿不到当前会话，没法打开预览')
    const tracker = studio.tracker
    if (!tracker) throw new Error('「设计工作台」在 DSH 的插件页里关着，打开后再预览')
    const target = parseTarget(args.target, tracker.cwdOf(id), studio.paths?.home)
    // 组件文件（#30）不是一屏：单独打开只是一块碎片，还会把 components/ 当成整套设计
    if (target.kind === 'file' && path.basename(path.dirname(target.file)) === 'components') {
      return { text: `${path.basename(target.file)} 是组件文件，不单独预览：打开用到它的那一屏（设计目录里的页面，比如 ${path.join(path.dirname(path.dirname(target.file)), 'index.html')}）。`, url: '' }
    }
    const opts = { source: 'tool', model: true }
    if (args.kind !== undefined) opts.kind = args.kind
    if (args.size !== undefined) opts.size = args.size
    if (args.screens !== undefined) opts.routes = args.screens
    if (args.devices !== undefined && !validDevices(args.devices)) throw Error('设备尺寸要写成 390x844')
    await tracker.setTarget(id, target, opts)
    const opened = tracker.snapshot(id)
    const actual = opened.target
    if (target.kind === 'file' && actual?.scope === 'file' &&
        (target.directory || canonicalPath(target.file) !== canonicalPath(actual.file))) {
      const menu = `左上角「${path.basename(actual.file)}」菜单 →「更多」`
      const next = target.directory ? `点「打开设计文件夹」，选择 ${target.root}。`
        : `点「打开 HTML…」，选择 ${target.file}。要同时查看多屏，可在同一菜单点「打开设计文件夹」，选择 ${target.root}。`
      return { text: `右侧「设计工作台」仍停在 ${actual.file}，没有切换到 ${target.directory ? target.root : target.file}。请让用户在${menu}${next}`, url: opened.url }
    }
    const key = opened.targetKey
    const saved = opened.pageSettings?.devices
    const requested = args.devices === undefined ? undefined : [...new Set(args.devices)]
    if (requested !== undefined && saved === undefined) {
      await tracker.setView(id, { initialSettings: true, settings: { target: key, devices: requested } })
    }
    const devices = tracker.snapshot(id).pageSettings?.devices
    const conflict = requested && saved && JSON.stringify(requested) !== JSON.stringify(saved)
      ? `传入的设备与设计已保存的设置不同，已保留用户设置${saved.length ? `（${saved.join('、')} CSS px）` : '（未开启多设备）'}。请按此设置继续，若需更改，请让用户在右侧「多设备」里更新。`
      : ''
    const what = actual.kind === 'file' ? actual.file : `localhost:${actual.port}${actual.path}`
    const cwd = tracker.cwdOf(id)
    const rootWarn = target.kind === 'file' && cwd && canonicalPath(target.root) === canonicalPath(cwd) &&
      (fs.existsSync(path.join(cwd, 'package.json')) || fs.existsSync(path.join(cwd, '.git')))
      ? '提醒：设计文件直接建在了工作区最外层，新设计请放到独立子文件夹（如 design/）以免污染项目根目录。'
      : ''
    const many = actual.scope === 'directory' ? '同目录再写别的 HTML 文件，会作为新的一屏并排出现。' : ''
    const over = opened.hidden ? `右侧最多显示 ${opened.screens.length} 屏，还有 ${opened.hidden} 屏没显示。` : ''
    let noteHint = ''
    if (studio.annotations > 0 && target.kind === 'file' && actual.kind === 'file') {
      try {
        const root = actual.root || path.dirname(actual.file)
        noteHint = annotationPrompt(root, opened.focus || '', scopeFor(actual).pages)
      } catch (e) { studio.log(e) }
    }
    return {
      text: `已在右侧「设计工作台」打开 ${what}。${target.kind === 'file' ? (actual.scope === 'file' ? '这个文件一改就自动刷新。' : '这个目录里的文件一改就自动刷新。' + many) : '开发服务器的热更新照常生效。'}${over}${conflict}${rootWarn}${devices?.length ? '适配设备：'+devices.join('、')+' CSS px。' : ''}${target.kind === 'file' ? compLine(id) : ''}${noteHint ? '\n' + noteHint : ''}`,
      url: opened.url,
    }
  },
}

export const readDesignChangesTool = {
  name: 'read_design_changes',
  description: '读取设计工作台未读手改摘要与页面设置；收到手改通知时先调用，more 为真继续读。',
  parameters: specToJsonSchema({
    targetKey: { type: 'string', required: true, description: '通知中的 targetKey' },
    from: { type: 'integer', minimum: 1, description: '起始序号，默认最早未读' },
    limit: { type: 'integer', minimum: 1, maximum: 10 },
  }),
  output: {
    schema: { type: 'object' },
    render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
  },
  async execute(args, exec) {
    const id = exec?.agent?.session?.id
    if (!id || !studio.tracker || !args.targetKey) throw Error('缺少已打开的设计范围')
    await studio.tracker.readySnapshot(id)
    return studio.tracker.readChanges(id, args)
  },
}

/** 组件（#30）：这套设计（本地文件）各屏组件的错、提醒、没人用的组件；没组件给 null。各屏和组件都没改过就不重算 */
const compSeen = new Map() // 目录 → { stamp, r }
export function compOf(id) {
  const t = studio.tracker.snapshot(id).target
  if (!t || t.kind !== 'file') return null
  const root = t.root || path.dirname(t.file)
  const keys = scopeFor(t).pages.slice(0, 600)
  // 组件文件、mock.json，还有页面引的本地脚本（接不接管 <c-…> 要看它们有没有自己注册 c-*）
  const files = [...keys, MOCK_FILE, ...(() => { try { return fs.readdirSync(path.join(root, 'components')).map((n) => 'components/' + n) } catch { return [] } })(),
    ...(() => { try { return fs.readdirSync(root).filter((n) => /\.m?js$/i.test(n)) } catch { return [] } })()]
  const stamp = files.map((k) => { try { const s = fs.statSync(path.join(root, k)); return `${k}:${s.mtimeMs}:${s.size}` } catch { return '' } }).join('|')
  const hit = compSeen.get(root)
  if (hit && hit.stamp === stamp) return hit.r
  let r = null
  try {
    let mock = null
    try { const m = mockOf(root); mock = m && !m.err ? m.data : null } catch { mock = null } // 和预览同一套：软链接当没有、太大不读
    r = designComponents(root, keys, dirReader(root), mock)
  } catch (e) { studio.log(e); return null }
  if (!r.items.length && !r.pages.length) r = null
  compSeen.delete(root)
  compSeen.set(root, { stamp, r })
  if (compSeen.size > 8) compSeen.delete(compSeen.keys().next().value)
  return r
}
/** 体检报告末尾：组件的问题（没有就空） */
export const compNotes = (id) => { const r = compOf(id); const lines = r ? formatComponents(r) : []; return lines.length ? `\n\n组件（components/）：\n${lines.join('\n')}` : '' }
/** preview_page / check_design 末尾一行短目录：长对话压缩后模型也知道有哪些组件、参数怎么传 */
export const compLine = (id) => { const r = compOf(id); return r && r.line ? `\n${r.line}` : '' }
