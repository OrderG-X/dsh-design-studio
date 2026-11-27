// Page metadata lives alongside the design, so a different session sees the same originals.
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { metaOfFile, parseMeta, originalOf } from './look.js'
import { KINDS, sizeFits } from './kinds.js'

export const adaptive = kind => ['web', 'app', 'miniprogram', 'tablet', 'desktop'].includes(kind)
export const validDevices = list => Array.isArray(list) && list.length <= 20 && list.every(size => typeof size === 'string' && sizeFits(size, 'web'))
const validPage = p => p && KINDS.includes(p.kind) && sizeFits(p.size, p.kind)
const name = 'page-settings.json'

export function portablePages(doc, keys) {
  const screens = {}
  for (const key of keys) {
    const row = doc?.screens?.[key]
    if (!validPage(row?.original)) continue
    const page = p => ({ kind: p.kind, size: p.size })
    screens[key] = { original: page(row.original), ...(validPage(row.current) ? { current: page(row.current) } : row.followSource === true ? { followSource: true } : {}) }
  }
  return { screens, ...(validDevices(doc?.devices) ? { devices: [...new Set(doc.devices)] } : {}) }
}

export function readPages(root, strict = false) {
  try {
    const f = path.join(root, name)
    const stat = fs.lstatSync(f)
    if (!stat.isFile() || stat.size > 512 * 1024) throw Error('页面设置文件无法读取')
    const doc = JSON.parse(fs.readFileSync(f, 'utf8'))
    if (!doc || typeof doc !== 'object' || Array.isArray(doc) || (doc.screens && (typeof doc.screens !== 'object' || Array.isArray(doc.screens)))) throw Error('页面设置文件格式有误')
    if (doc.devices !== undefined && !validDevices(doc.devices)) throw Error('设备设置格式有误')
    for (const row of Object.values(doc.screens || {})) {
      if (!validPage(row?.original) || row.current !== undefined && !validPage(row.current)) throw Error('屏幕设置格式有误')
    }
    return doc
  } catch (e) {
    if (strict && e.code !== 'ENOENT') throw e
    return {}
  }
}

export function savePages(root, doc) {
  const f = path.join(root, name), tmp = path.join(root, '.' + name + '.' + randomUUID() + '.tmp')
  try {
    fs.writeFileSync(tmp, JSON.stringify(doc, null, 2) + '\n', { flag: 'wx' })
    fs.renameSync(tmp, f)
  } finally { fs.rmSync(tmp, { force: true }) }
}

// A retained first snapshot before page settings existed can prove the HTML declaration.
export function recoverOriginal(doc, root, key, session, history, ref = root) {
  const row = doc.screens?.[key]
  if (!row || !history?.fileOf || (!session.kind && !session.size)) return doc
  const current = parseMeta(metaOfFile(path.join(root, key)))
  if (!validPage(current) || (current.kind === row.original.kind && current.size === row.original.size)) return doc
  const legacy = { kind: session.kind || current.kind, size: session.size || current.size }
  if (row.original.kind !== legacy.kind || row.original.size !== legacy.size) return doc
  const first = history.list(ref).at(-1)
  if (first?.n !== 1 || history.fileOf(ref, 1, name)) return doc
  const archived = history.fileOf(ref, 1, key)
  if (!archived) return doc
  const declared = parseMeta(metaOfFile(archived))
  if (declared.kind !== current.kind || declared.size !== current.size) return doc
  return { ...doc, screens: { ...doc.screens, [key]: { ...row, original: declared } } }
}

export function fileOriginal(root, key, session, measured) {
  const input = metaOfFile(path.join(root, key))
  if (!input && !session.kind && !session.size) return measured
  const source = originalOf(session, input)
  if (source.auto && measured?.kind === source.kind && validPage(measured)) return measured
  return { kind: source.kind, size: source.size.join('x') }
}

export function patchPages(doc, keys, patch) {
  const next = { ...doc, screens: { ...doc.screens } }
  for (const [key, original] of Object.entries(patch.originals || {})) {
    if (!keys.includes(key) || !validPage(original)) throw Error('无效的页面或原始尺寸')
    if (!Object.hasOwn(next.screens, key)) next.screens[key] = { original: { kind: original.kind, size: original.size } }
  }
  if (patch.page) {
    const row = next.screens[patch.page]
    if (!keys.includes(patch.page) || !validPage(row?.original)) throw Error('这屏的原始设置还未就绪')
    if (!validPage(patch.current)) throw Error('无效的类型或尺寸')
    const effective = row.current || row.original
    if (patch.expected && (effective.kind !== patch.expected.kind || effective.size !== patch.expected.size)) throw Error('页面设置已更新，请重新打开菜单')
    const updated = { ...row }
    if (patch.followSource) {
      updated.followSource = true
      delete updated.current
    } else {
      delete updated.followSource
      updated.current = { kind: patch.current.kind, size: patch.current.size }
    }
    next.screens[patch.page] = updated
  }
  if (patch.devices !== undefined) {
    if (patch.expectedDevices !== undefined && JSON.stringify(doc.devices || []) !== JSON.stringify(patch.expectedDevices)) throw Error('设备组合已更新，请重新打开页面设置')
    if (!validDevices(patch.devices)) throw Error('无效的设备尺寸')
    next.devices = [...new Set(patch.devices)]
  }
  return next
}
