import fs from 'node:fs'
import path from 'node:path'
import { portablePages, validDevices } from './page-settings.js'

export const PAGE_SETTINGS = 'page-settings.json'
export const SIDE_PAGE_SETTINGS = '.dsh-page-settings.json'
const FORMAT = 'dsh-design-studio/page-settings@1'

export function readPageSettingsBytes(bytes, { markedOnly = false, isProject = () => false } = {}) {
  let doc
  try { doc = JSON.parse(bytes?.toString('utf8')) } catch { return null }
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return null
  const { format, screens, devices } = doc
  if (format !== FORMAT && (markedOnly || Object.keys(doc).some(key => !['screens', 'devices'].includes(key)))) return null
  if (screens === undefined && devices === undefined) return null
  if (screens !== undefined && (!screens || typeof screens !== 'object' || Array.isArray(screens))) return null
  if (devices !== undefined && !validDevices(devices)) return null
  const keys = Object.keys(screens || {})
  const portable = portablePages(doc, keys)
  if (keys.some(key => !Object.hasOwn(portable.screens, key) || (screens[key].current !== undefined && !portable.screens[key].current))) return null
  if (format !== FORMAT && isProject(bytes)) return null
  delete doc.format
  return doc
}

export const pageSettingsBytes = doc => Buffer.from(JSON.stringify({ ...doc, format: FORMAT }, null, 2) + '\n')

export function directoryPageSettings(root, { strict, isProject } = {}) {
  function read(name, options) {
    const file = path.join(root, name)
    const st = fs.lstatSync(file, { throwIfNoEntry: false })
    const settings = st?.isFile() && st.size <= 512 * 1024 ? readPageSettingsBytes(fs.readFileSync(file), options) : null
    return { exists: !!st, settings }
  }
  try {
    const side = read(SIDE_PAGE_SETTINGS, { markedOnly: true })
    if (side.exists) {
      if (strict && !side.settings) throw Error('页面设置文件格式有误')
      return { file: SIDE_PAGE_SETTINGS, present: !!side.settings, settings: side.settings || {} }
    }
    const original = read(PAGE_SETTINGS, { isProject })
    const file = original.exists && !original.settings ? SIDE_PAGE_SETTINGS : PAGE_SETTINGS
    return { file, present: !!original.settings, settings: original.settings || {} }
  } catch (e) {
    if (strict) throw e
    return { file: SIDE_PAGE_SETTINGS, present: false, settings: {} }
  }
}
