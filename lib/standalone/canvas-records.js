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
  const canvases = path.join(root, 'canvases'), choices = path.join(root, 'choices')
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
    } catch { drop(temp) }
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
    save(handle, { workspace, threadId, sessionId }) {
      if (HANDLE.test(handle)) write(canvases, handle, { workspace, threadId, sessionId })
    },
    find(handle) {
      const { workspace, threadId, sessionId } = isText(handle) && HANDLE.test(handle) && read(canvases, handle) || {}
      return isText(threadId) && isText(sessionId) ? { workspace, threadId, sessionId } : undefined
    },
    forget: handle => drop(fileOf(canvases, handle)),
    choose: (threadId, workspace, launch) => write(choices, threadId, { workspace, launch }),
    forgetChoice: threadId => drop(fileOf(choices, threadId)),
    choiceOf: threadId => read(choices, threadId),
  }
}
