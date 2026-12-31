import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { atomicWrite, withFileLock } from '../design-transactions.js'

const workspaceIdOf = root => createHash('sha256').update(root).digest('hex')

function workspaceRootOf(workspace) {
  if (typeof workspace !== 'string' || !workspace.trim()) throw new TypeError('workspace is required')
  const root = fs.realpathSync.native(path.resolve(workspace))
  if (!fs.statSync(root).isDirectory()) throw new TypeError('workspace must be a directory')
  return root
}

export function createSessionRegistry({ dir, log = () => {}, now = () => Date.now() }) {
  if (typeof dir !== 'string' || !dir.trim()) throw new TypeError('dir is required')
  const file = path.resolve(dir, 'sessions.json')
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  const stat = fs.lstatSync(dir)
  if (!stat.isDirectory()) throw new Error('Unsafe session directory')
  if ((stat.mode & 0o777) !== 0o700) fs.chmodSync(dir, 0o700)

  function load() {
    const entry = fs.lstatSync(file, { throwIfNoEntry: false })
    if (!entry) return Object.create(null)
    if (!entry.isFile() || entry.nlink !== 1) throw new Error('Unsafe session registry')
    if ((entry.mode & 0o777) !== 0o600) fs.chmodSync(file, 0o600)
    const db = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (!db || typeof db !== 'object' || Array.isArray(db) || Object.entries(db).some(([id, row]) =>
      id !== row?.sessionId || !path.isAbsolute(row.workspaceRoot) || workspaceIdOf(row.workspaceRoot) !== row.workspaceId)) {
      throw new Error('Invalid session registry')
    }
    return Object.setPrototypeOf(db, null)
  }

  function update(fn) {
    return withFileLock(file + '.lock', () => {
      const db = load()
      const result = fn(db)
      if (result) {
        atomicWrite(file, JSON.stringify(db), 0o600)
        if (process.umask() & 0o600) fs.chmodSync(file, 0o600)
      }
      return result
    })
  }

  const inThread = (db, threadId, workspaceId) => Object.values(db)
    .filter(row => row.threadId === threadId && row.workspaceId === workspaceId)
    .sort((a, b) => b.lastSeenAt - a.lastSeenAt)[0]

  /**
   * threadId 是宿主的对话编号。同一对话回到同一工作区时接着用原来的会话，换工作区另开一个。
   * 旧 sessions.json 的行没有 threadId：不会被别的对话认领，只有明确给出 sessionId 或
   * adoptSessionId（本连接先前开出、还没归属任何对话的会话）才会绑上。
   */
  function open({ workspace, sessionId, label, threadId, adoptSessionId } = {}) {
    const workspaceRoot = workspaceRootOf(workspace)
    if (sessionId != null && typeof sessionId !== 'string') throw new TypeError('Invalid sessionId')
    if (threadId != null && (typeof threadId !== 'string' || !threadId.trim() || threadId.length > 256)) {
      throw new TypeError('Invalid threadId')
    }
    return update(db => {
      const at = now()
      const workspaceId = workspaceIdOf(workspaceRoot)
      let existing = sessionId && db[sessionId]
      if (existing) {
        if (existing.workspaceRoot !== workspaceRoot) throw new Error('Session workspace mismatch')
        if (threadId && existing.threadId && existing.threadId !== threadId) throw new Error('Session thread mismatch')
      } else if (threadId) {
        const adopted = typeof adoptSessionId === 'string' && db[adoptSessionId]
        existing = inThread(db, threadId, workspaceId) ||
          (adopted && !adopted.threadId && adopted.workspaceId === workspaceId && adopted)
      }
      if (existing) {
        if (threadId) existing.threadId = threadId
        existing.lastSeenAt = at
        return existing
      }
      // Never adopt an unknown caller-provided id (including one that was removed).
      const id = randomUUID()
      return db[id] = {
        sessionId: id, workspaceId, workspaceRoot,
        label: typeof label === 'string' && label.trim() ? label.trim() : path.basename(workspaceRoot),
        ...(threadId && { threadId }),
        createdAt: at, lastSeenAt: at,
      }
    })
  }

  /** 只认原来那一个：编号、工作区、所属对话都对得上才接着用。对不上回 null，绝不新建 */
  function resume({ sessionId, workspace, threadId } = {}) {
    if (typeof sessionId !== 'string' || !sessionId) return null
    const workspaceRoot = workspaceRootOf(workspace)
    return update(db => {
      const row = Object.hasOwn(db, sessionId) && db[sessionId]
      if (!row || row.workspaceRoot !== workspaceRoot || (row.threadId ?? null) !== (threadId ?? null)) return null
      row.lastSeenAt = now()
      return row
    })
  }

  function list({ workspace } = {}) {
    const root = workspace === undefined ? null : workspaceRootOf(workspace)
    return Object.values(load()).filter(session => !root || session.workspaceRoot === root)
      .sort((a, b) => b.lastSeenAt - a.lastSeenAt)
  }

  function findByThread({ threadId, workspace } = {}) {
    if (typeof threadId !== 'string' || !threadId) return null
    return inThread(load(), threadId, workspaceIdOf(workspaceRootOf(workspace))) ?? null
  }

  function get(id) {
    return typeof id === 'string' ? load()[id] ?? null : null
  }

  function touch(id) {
    if (typeof id !== 'string') return null
    return update(db => {
      if (!db[id]) return null
      db[id].lastSeenAt = now()
      return db[id]
    })
  }

  function remove(id) {
    return typeof id === 'string' && update(db => !!db[id] && delete db[id])
  }

  return { open, resume, get, list, findByThread, touch, remove }
}
