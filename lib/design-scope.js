import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'

const digest = value => createHash('sha1').update(value).digest('hex').slice(0, 16)

export function canonicalPath(value) {
  try { return fs.realpathSync(value) } catch { return path.resolve(value) }
}

export const directoryId = root => 'directory-' + digest(path.resolve(root))
export const fileId = file => 'file-' + digest(path.resolve(file))

export function identifyTarget(target, { cwd = '', known } = {}) {
  if (target.kind === 'proxy') {
    const designId = 'proxy-' + digest(JSON.stringify([cwd, target.port]))
    return { ...target, designId, targetKey: designId, scope: 'proxy' }
  }
  const root = path.resolve(target.root)
  const file = target.file ? path.join(root, path.basename(target.file)) : ''
  const scope = target.directory ? 'directory' : 'file'
  const designId = known || (scope === 'directory' ? directoryId(canonicalPath(root)) : fileId(path.join(canonicalPath(root), path.basename(file))))
  return { ...target, root, file, designId, targetKey: designId, scope }
}

export function matchesTarget(target, token) {
  if (!target || typeof token !== 'string') return false
  if (target.targetKey && token === target.targetKey) return true
  if (target.kind === 'proxy') return token === 'proxy|' + target.port
  return token.startsWith('file|') && path.isAbsolute(token.slice(5)) && canonicalPath(token.slice(5)) === canonicalPath(target.root)
}

export function fileEntry(target) {
  const entry = target.file ? path.basename(target.file) : ''
  try { return entry && fs.lstatSync(path.join(target.root, entry)).isFile() ? entry : '' } catch { return '' }
}
