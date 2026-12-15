/**
 * 用户在右侧栏亲手改了设计（调样式、改字、保存页面设置、回到某一版）之后，模型下一步开始前插件补给它的一段说明。
 *
 * 为什么要：模型记得的是自己上次写的内容，不一定重读文件；用户手调的颜色、字，它接着改或做进项目时会用回旧样子（#28）。
 * 走 DSH 的 agent/pre-step（和 DSH 自带的时间、操作卡片提醒一样），以「通知」的样子进对话：用户看得到一行，模型拿到全文。
 */


import { designOf, metaOfFile, originalOf } from './look.js'
import path from 'node:path'

export const designKey = target => target?.targetKey || (!target ? '' : target.kind === 'file' ? 'file|' + target.root : 'proxy|' + target.port)

export function latestUser(messages) {
  return (messages || []).findLast(m => m?.source?.kind === 'user')
}

function messageText(m) {
  const c = m?.content
  return typeof c === 'string' ? c : Array.isArray(c) ? c.filter(b => b?.type === 'text').map(b => b.text).join('\n') : ''
}

export function startsNewDesign(message) {
  return /^\s*(?:〔(?:新设计|用设计系统新建|用设计规范新建)〕|\[(?:New design|New design system project|New design guidelines? project)\]|(?:请|帮我)?(?:新建|新做|从零设计)(?:一套|一个|一份|设计)|(?:please\s+)?(?:start|create)\s+(?:a\s+)?new\s+(?:design|project))/im.test(messageText(message))
}

const DESIGN_TAG = /〔(?:选中元素|选中区域|设计变量|参考图|设计屏|再出两版|设计交接|标注)〕|\[(?:Selected (?:element|area)|Design (?:screen|variable|handoff)|Reference image)\]/i
const PAGE_REQUEST = /(?:改|调整|优化|完善|继续|交接|做进|检查|导出|按).{0,26}(?:设计|界面|画布|首页|详情|页面|当前屏|这屏|原型|选中)|(?:设计|界面|画布|首页|详情|页面|这屏|原型).{0,20}(?:改|调整|优化|完善|继续|交接|做进|检查|导出)|\b(?:edit|update|tweak|change|continue|handoff|implement|export|check)\b.{0,45}\b(?:design|screen|page|canvas|prototype|home|selection)\b/i
const DESIGN_TOOLS = new Set(['preview_page', 'check_design', 'look_design', 'compare_design', 'handoff_design', 'read_design_changes'])

export function relevantDesign(user, snap, messages = []) {
  if (!snap.target || startsNewDesign(user)) return false
  const text = messageText(user)
  const claimed = [...text.matchAll(/(?:targetKey|designId)\s*[:=]\s*["']?((?:directory|file|proxy)-[a-f0-9]{16})/gi)].map(match => match[1])
  if (claimed.length && !claimed.includes(snap.designId)) return false
  if (/另一套|另一个设计|别的设计|different design|another design/i.test(text) && !claimed.length) return false
  const explicit = [...text.matchAll(/(?:^|[\s\x60"'：:])((?:[A-Za-z]:[\\/]|\/)[^\r\n\x60"'<>]*?\.html?)(?=$|[\s\x60"'，。])/g)].map(match => match[1])
  if (snap.target.kind === 'file' && explicit.length) {
    const allowed = new Set((snap.pages || [snap.focus]).map(key => path.join(snap.target.root, key)))
    if (!explicit.some(file => allowed.has(path.resolve(file)))) return false
  }
  if (claimed.length || DESIGN_TAG.test(text) || PAGE_REQUEST.test(text)) return true
  if ((snap.pages || []).some(page => text.includes(page)) && /改|继续|调整|edit|change|continue/i.test(text)) return true
  const afterUser = messages.slice(messages.lastIndexOf(user) + 1)
  return afterUser.some(message => message.content?.some?.(item => item?.type === 'tool-call' && DESIGN_TOOLS.has(item.name || item.toolName)))
}

const pageSize = (p, fallback, zh) => [p?.kind || fallback?.kind, p?.size || fallback?.size].filter(Boolean).join(' / ') || (zh ? '按页面原始设置' : 'page defaults')
const deviceSizes = (devices, zh) => devices?.join(zh ? '、' : ', ') || (zh ? '未开启多设备' : 'multi-device off')

/** 只传当前设计和指定屏的设置，历史项目或对话草稿不会混进来。 */
export function designNotice(snap, lang) {
  if (!snap.target) return null
  const zh = !lang || lang === 'zh'
  const { target, focus, pageSettings: pages = {} } = snap
  const location = target.kind === 'file' ? target.scope === 'file' ? target.file : target.root : `http://localhost:${target.port}${target.path}`
  const settings = Object.entries(pages.screens || {}).filter(([key, value]) => key === focus || value.current || value.followSource)
  const effectivePage = (key, row) => {
    if (row?.current) return row.current
    const meta = target.kind === 'file' ? () => metaOfFile(path.join(target.root, key)) : () => ''
    const original = row?.original
    const defaults = { kind: snap.kind || original?.kind, size: snap.size || original?.size }
    const p = row?.followSource ? originalOf(defaults, meta()) : designOf(defaults, meta)
    return { kind: p.kind, size: p.auto ? '' : p.size.join('x') }
  }
  if (!settings.some(([key]) => key === focus)) settings.unshift([focus, null])
  const lines = settings.map(([key, row]) => `- ${key}: ${pageSize(effectivePage(key, row), null, zh)}`)
  const text = zh
    ? [`〔设计工作台〕当前设计：${location}。当前屏：${focus}。`, ...lines,
      ...(pages.devices === undefined ? [] : [`适配设备（CSS px）：${deviceSizes(pages.devices, zh)}。`]),
      '这条请求若是继续编辑或交接当前设计，请以以上设置为准，先读对应文件，再继续。'].join('\n')
    : [`[Design Studio] Current design: ${location}. Current screen: ${focus}.`, ...lines,
      ...(pages.devices === undefined ? [] : [`Device viewports (CSS px): ${deviceSizes(pages.devices, zh)}.`]),
      'If this request edits or hands off the current design, use these settings and first re-read the relevant files.'].join('\n')
  return { text, summary: zh ? `当前设计：${focus}` : `Current design: ${focus}` }
}

const CJK = /[㐀-鿿豈-﫿]/

/** 用户这一轮说的话里有中文就用中文写说明，否则英文（DSH 没告诉插件界面语言） */
export function langOf(messages) {
  for (const m of [...(messages || [])].reverse()) {
    if (!m || !m.source || m.source.kind !== 'user') continue
    const text = messageText(m)
    if (text.trim()) return CJK.test(text) ? 'zh' : 'en'
  }
  return 'zh'
}

const cssText = (css) => Object.entries(css || {}).map(([k, v]) => `${k}: ${v || '(去掉)'}`).join('; ')
const cssTextEn = (css) => Object.entries(css || {}).map(([k, v]) => `${k}: ${v || '(removed)'}`).join('; ')

const roles = {
  button:['按钮','Button'], a:['链接','Link'], h:['标题','Heading'], p:['段落','Paragraph'], img:['图片','Image'],
  input:['输入框','Input'], li:['列表项','List item'], ul:['列表','List'], nav:['导航','Navigation'],
  header:['顶栏','Header'], footer:['底栏','Footer'], text:['文字','Text'], box:['区块','Block'],
}
export function styleElement(name, lang = 'zh') {
  const value = String(name || '')
  const tag = value.toLowerCase().match(/^[a-z][a-z0-9]*/)?.[0]
  const key = /btn|button/i.test(value) ? 'button' : /^h[1-6]$/.test(tag) ? 'h'
    : /^(textarea|select)$/.test(tag) ? 'input' : /^(picture|video)$/.test(tag) ? 'img'
    : tag === 'ol' ? 'ul' : /^(span|b|strong|em|label|time|small)$/.test(tag) ? 'text' : tag
  const role = Object.values(roles).find(([zh]) => zh === value) || (Object.hasOwn(roles, key) ? roles[key] : roles.box)
  return role[lang === 'en' ? 1 : 0]
}
const actionNames = {
  '页面设置':'Page settings', '移除屏幕':'Remove screens', '粘贴屏幕':'Paste screens', '移动屏幕':'Move screens',
  '模拟数据：存成初始数据':'Save initial mock data', '改项目规矩（rules.md）':'Edit project rules (rules.md)',
}
function actionNameEn(label) {
  if (!label) return ''
  if (Object.hasOwn(actionNames, label)) return actionNames[label]
  if (label.startsWith('调节：')) return 'Adjust: ' + label.slice(3).split('、').join(', ')
  return label.replace(/^回到第 (\d+) 版$/, 'Return to version $1')
    .replace(/^改字「(.*)」$/, 'Edit text “$1”').replace(/^调样式「(.*?)」/, (_, name) => 'Edit style “' + styleElement(name, 'en') + '”')
    .replace(/^换风格：/, 'Apply style: ')
}
export function versionAction(v) {
  if (v.by !== 'me' || !v.label) return {}
  const replay = /^(撤销|重做)[：:]\s*(.+)$/.exec(v.label)
  const action = (replay ? replay[2] : v.label).replace(/^调样式「(.*?)」/, (_, name) => '调样式「' + styleElement(name) + '」')
  return { action, labelEn:actionNameEn(action), ...(replay && { direction:replay[1] === '撤销' ? 'undo' : 'redo' }) }
}

/** 一条手改记录说成一行 */
function line(e, zh) {
  const label = String(e.label || '').replaceAll(' · ', zh ? '，' : ', ')
  const files = (e.files || []).join(zh ? '、' : ', ') + (e.more ? (zh ? ` 等 ${e.files.length + e.more} 个文件` : ` and ${e.more} more`) : '')
  if (e.kind === 'replay') {
    const verb = e.direction === 'undo' ? (zh ? '撤销了' : 'Undid') : (zh ? '重做了' : 'Redid')
    return `- ${verb} ${zh ? label : actionNameEn(label)}${files ? (zh ? '，' : ', ') + files : ''}`
  }
  if (e.kind === 'settings') {
    const parts = []
    if (e.screen) parts.push(`${e.screen}: ${pageSize(e.page, null, zh)}`)
    if (e.devices !== undefined) parts.push(`${zh ? '适配设备' : 'Device viewports'}: ${deviceSizes(e.devices, zh)}`)
    if (typeof e.display?.dark === 'boolean') parts.push(e.display.dark ? (zh ? '深色' : 'dark') : (zh ? '浅色' : 'light'))
    if (typeof e.display?.fit === 'boolean') parts.push(e.display.fit ? (zh ? '按画幅显示' : 'fit viewport') : (zh ? '铺满' : 'fill'))
    return [zh ? '- 保存页面设置' : '- Saved page settings', ...parts].join(zh ? '，' : ', ')
  }
  if (e.kind === 'style') return zh
    ? `- ${files}：调样式「${e.name}」→ ${cssText(e.css)}（写在这个元素的行内 style 上）`
    : `- ${files}: restyled "${e.name}" → ${cssTextEn(e.css)} (written as an inline style on that element)`
  if (e.kind === 'rule') {
    const pageOnly = /\.html?$/i.test(String(e.file || ''))
    return zh
      ? `- ${files}：调样式「${e.name}」→ 写进 ${e.file} 的 ${e.sel} 规则：${cssText(e.css)}（${pageOnly ? '本页用这条规则的元素一起变' : '用这条规则的各屏一起变'}）`
      : `- ${files}: restyled "${e.name}" → written into the ${e.sel} rule in ${e.file}: ${cssTextEn(e.css)} (${pageOnly ? 'matching elements on this screen change' : 'every screen using that rule changes'})`
  }
  if (e.kind === 'text') return zh
    ? `- ${files}：改字「${e.before}」→「${e.after}」`
    : `- ${files}: changed the text "${e.before}" to "${e.after}"`
  if (e.kind === 'restore') return zh
    ? `- 整套设计回到了第 ${e.n} 版（${e.count} 个文件换回那一版的内容）`
    : `- The whole design was restored to version ${e.n} (${e.count} files now hold that version's content)`
  return zh ? `- ${files}：${label || '改了'}` : `- ${files}: ${label || 'edited'}`
}

/**
 * @param edits 核心记下的手改（见 core.js 的 noteEdit），旧的在前
 * @returns {{ text, summary } | null}
 */
export function editsNotice(edits, lang = 'zh', targetKey = '') {
  const list = (edits || []).filter(Boolean)
  if (!list.length) return null
  const zh = !lang || lang === 'zh'
  const roots = [...new Set(list.map((e) => e.root).filter(Boolean))]
  const where = roots.length ? roots.map((r) => `\`${r}\``).join(zh ? '、' : ', ') : ''
  const lines = list.map((e) => line(e, zh))
  const text = zh
    ? [`〔设计工作台〕你上次写完之后，用户自己在右侧设计工作台里改了设计${where ? `（${where}）` : ''}，操作按时间排列：`, ...lines,
      '接着改这套设计、或者把它做进项目里之前：先重新读上面这些文件，以文件现在的内容为准，别照你之前写的内容来，也别把这些改回去（除非用户这次就是要你改）。行内 style 上的值是用户手调的：做成组件时把它并进组件的样式。'].join('\n')
    : [`[Design Studio] Since you last wrote, the user edited the design by hand in the Design Studio sidebar${where ? ` (${where})` : ''}. Changes in chronological order:`, ...lines,
      'Before you change this design again or build it into a project: re-read the files above and treat their current content as the truth. Do not go by what you wrote earlier, and do not undo these edits (unless the user asks for that now). Values in inline styles were tuned by the user: when you turn the element into a component, carry those values into the component\'s styles.'].join('\n')
  const instruction = targetKey ? (zh
    ? '\n先调用 read_design_changes，targetKey 为 ' + targetKey + '，从序号 ' + list[0].seq + ' 开始。按工具返回的文件内容、移除状态和有效设置继续；还有记录时继续读。'
    : '\nFirst call read_design_changes with targetKey ' + targetKey + ' starting at sequence ' + list[0].seq + '. Use the returned file contents, removals and effective settings, and read any further entries.') : ''
  const n = list.length
  const summary = zh ? `用户在设计工作台里手改了 ${n} 处` : `The user hand-edited the design (${n} ${n === 1 ? 'edit' : 'edits'})`
  return { text: text + instruction, summary }
}

/** 给 DSH 的一条「通知」消息（和 @deepseek-ai/dsh-llm 的 createUserMessage 出来的一样：有 id、冻住） */
export function noticeMessage({ text, summary }, id) {
  const deepFreeze = (o) => { Object.freeze(o); for (const v of Object.values(o)) if (v && typeof v === 'object' && !Object.isFrozen(v)) deepFreeze(v); return o }
  return deepFreeze({ id, role: 'user', source: { kind: 'design-studio', form: 'notice', summary }, content: [{ type: 'text', text }] })
}

