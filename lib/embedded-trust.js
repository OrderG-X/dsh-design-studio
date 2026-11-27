import fs from 'node:fs/promises'
import { createReadStream } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash, createHmac, randomBytes } from 'node:crypto'

const inside = (dir, root) => {
  const rel = path.relative(root, dir)
  return !path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep)
}

export async function projectDirectory(dir, workspace) {
  if (!workspace || !path.isAbsolute(workspace)) throw new Error('找不到当前会话的工作区目录，无法出图。')
  const real = await fs.realpath(dir)
  if (!inside(real, await fs.realpath(workspace))) throw new Error('工程出图只允许当前工作区内的目录。')
  return real
}

// Hash the private copy that will actually be compiled. Later edits to the
// working tree cannot substitute different source bytes after approval.
export async function withProjectCopy(dir, workspace, use) {
  const real = await projectDirectory(dir, workspace)
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-render-'))
  const copy = path.join(tmp, 'project')
  try {
    if (inside(tmp, real)) throw new Error('请选择工作区里的具体工程目录。')
    await fs.cp(real, copy, { recursive: true, verbatimSymlinks: true, filter: src => path.basename(src) !== '.git' })
    async function visit(rel) {
      const tree = createHash('sha256')
      const at = path.join(copy, rel)
      for (const name of (await fs.readdir(at)).sort()) {
        const file = path.join(at, name)
        const key = path.join(rel, name)
        const stat = await fs.lstat(file)
        if (stat.isDirectory()) {
          tree.update(JSON.stringify(['dir', name, await visit(key)]))
        } else if (stat.isSymbolicLink()) {
          const link = await fs.readlink(file)
          const target = path.resolve(real, rel, link)
          if (!inside(target, real) || path.relative(real, target).split(path.sep).includes('.git')) throw new Error('工程链接指向出图目录外：' + key)
          // Rebase absolute links onto this copy. Each link in a chain is checked.
          const local = path.relative(path.dirname(path.join(real, key)), target) || '.'
          await fs.unlink(file)
          await fs.symlink(local, file)
          tree.update(JSON.stringify(['link', key, local]))
        } else if (stat.isFile()) {
          const hash = createHash('sha256')
          for await (const chunk of createReadStream(file)) hash.update(chunk)
          tree.update(JSON.stringify(['file', key, stat.mode & 0o777, hash.digest('hex')]))
        } else throw new Error('工程中有无法复制的特殊文件：' + key)
      }
      return tree.digest('hex')
    }
    const fingerprint = await visit('')
    return await use({ dir: real, copy, fingerprint })
  } finally {
    await fs.rm(tmp, { recursive: true, force: true })
  }
}

// Only the panel can return a challenge, bound to the session, design, screen
// and exact copy. The model tool never takes an approval field.
export function createRenderConsent() {
  const secret = randomBytes(32)
  const grants = new Map()
  return (project, scope, reply) => {
    const { dir, fingerprint } = project
    if (grants.get(dir) === fingerprint) return { allowed: true }
    const ticket = createHmac('sha256', secret).update(JSON.stringify([scope, dir, fingerprint])).digest('hex')
    if (ticket === reply) {
      grants.set(dir, fingerprint)
      return { allowed: true }
    }
    return { allowed: false, ticket }
  }
}
