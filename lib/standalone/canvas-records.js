import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

const MAX_RECORDS = 256
const TTL_MS = 30 * 24 * 60 * 60 * 1000
const HANDLE = /^[A-Za-z0-9_-]{43}$/
const isText = value => typeof value === 'string' && value !== ''

/**
 * What has to outlive the MCP process of a conversation the host names: which session each canvas belongs
 * to, and which directory the model chose. A canvas handle is a secret, so only its SHA-256 is written.
 * One file per record: several MCP processes share the directories. Losing one only means the canvas has
 * to be opened, or the directory named, again. So nothing here throws.
 */
export function createCanvasRecords(root, { now = Date.now } = {}) {
  const canvases = path.join(root, 'canvases'), choices = path.join(root, 'choices'), issued = path.join(root, 'issued')
  const fileOf = (dir, key) => path.join(dir, createHash('sha256').update(key).digest('hex') + '.json')
  const drop = file => { try { fs.unlinkSync(file) } catch { /* Another process was first. */ } }

  function prune(dir) {
    const files = fs.readdirSync(dir).filter(name => name.endsWith('.json')).map(name => {
      const file = path.join(dir, name)
      try { return { file, at: fs.statSync(file).mtimeMs } } catch { return undefined }
    }).filter(Boolean).sort((a, b) => b.at - a.at)
    files.forEach(({ file, at }, i) => { if (i >= MAX_RECORDS || now() - at > TTL_MS) drop(file) })
  }

  function write(dir, key, value) {
    const file = fileOf(dir, key)
    const temp = `${file}.${randomUUID()}.tmp`
    try {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
      fs.writeFileSync(temp, JSON.stringify(value), { flag: 'wx', mode: 0o600 })
      fs.renameSync(temp, file)
      prune(dir)
      return true
    } catch { drop(temp); return false }
  }

  function read(dir, key) {
    const file = fileOf(dir, key)
    try {
      if (now() - fs.statSync(file).mtimeMs > TTL_MS) return undefined
      const value = JSON.parse(fs.readFileSync(file, 'utf8'))
      return isText(value?.workspace) && path.isAbsolute(value.workspace) ? value : undefined
    } catch { return undefined }
  }

  return {
    /** A canvas nobody has used yet. Codex may read the page over one connection and keep it for another. */
    issue: handle => write(issued, handle, { workspace: path.resolve(root) }),
    isIssued: handle => isText(handle) && HANDLE.test(handle) && !!read(issued, handle),
    /**
     * From its first use on it belongs to somebody, and only find() may bring it back. Several processes may
     * know it: removing the file succeeds for one of them, and only that one may bind the canvas.
     */
    use(handle) {
      try { fs.unlinkSync(fileOf(issued, handle)); return true } catch { return false }
    },
    /** free: opened from the menu of the host, so it may go back to the start page. That one keeps to `project`, one directory or several. */
    save(handle, { workspace, threadId, sessionId }, { free = false, project } = {}) {
      if (HANDLE.test(handle)) write(canvases, handle, { workspace, threadId, sessionId, ...(free && { free }), ...(project && { project }) })
    },
    /** One which shows the start page: it belongs to nothing yet. */
    saveHome(handle, project) { if (HANDLE.test(handle)) write(canvases, handle, { workspace: path.resolve(root), home: true, ...(project && { project }) }) },
    find(handle) {
      const { workspace, threadId, sessionId, home, free, project } = isText(handle) && HANDLE.test(handle) && read(canvases, handle) || {}
      const projects = [project].flat().filter(isText), limit = projects.length > 0 && { project: projects }
      if (home === true) return { home, ...limit }
      return isText(threadId) && isText(sessionId) ? { workspace, threadId, sessionId, ...(free === true && { free }), ...limit } : undefined
    },
    forget: handle => drop(fileOf(canvases, handle)),
    choose: (threadId, workspace, launch) => write(choices, threadId, { workspace, launch }),
    forgetChoice: threadId => drop(fileOf(choices, threadId)),
    choiceOf: threadId => read(choices, threadId),
  }
}
