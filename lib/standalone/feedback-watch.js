import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { atomicWrite } from '../design-transactions.js'
import { strandedNotes } from './native-notes.js'
import { peekOutbox } from './outbox.js'

/** Start of the line an agent waits for (`notify_on_output` in Grok Build). */
export const FEEDBACK_SIGNAL = 'DESIGN_STUDIO_FEEDBACK'

const POLL_MS = 1000
const BEAT_MS = 5000
const FRESH_MS = 20_000
const IDLE_MS = 12 * 3600_000
const FORGET_MS = 24 * 3600_000

const directory = runtimeDir => path.join(runtimeDir, 'watchers')
const beatFile = (runtimeDir, sessionId) =>
  path.join(directory(runtimeDir), createHash('sha256').update(sessionId).digest('hex') + '.json')

function readBeat(file) {
  try {
    const { mtimeMs } = fs.statSync(file)
    return { ...JSON.parse(fs.readFileSync(file, 'utf8')), age: Date.now() - mtimeMs }
  } catch { return undefined }
}

const alive = pid => {
  try { process.kill(pid, 0); return true } catch (e) { return e.code === 'EPERM' }
}

/** Whether an agent currently has a watcher running for this canvas. */
export function isWatched(runtimeDir, sessionId) {
  const beat = readBeat(beatFile(runtimeDir, sessionId))
  return beat !== undefined && beat.age < FRESH_MS
}

/**
 * Prints one line each time new feedback waits for this session. The agent runs it as a background command,
 * and the host wakes the conversation when that line appears. It says how much there is, never what: the
 * text comes from the canvas and only wait_for_feedback hands it out.
 *
 * It only reads the queue, so it works inside a command sandbox and never starts the daemon. The heartbeat
 * is a courtesy. Where it cannot be written, the canvas merely does not know that somebody listens.
 */
export function watchFeedback({
  paths, sessionId, workspace, stdout = process.stdout, signal, pollMs = POLL_MS, idleMs = IDLE_MS,
  parentPid = process.ppid, currentParent = () => process.ppid, now = Date.now,
}) {
  const id = randomUUID()
  const file = beatFile(paths.runtimeDir, sessionId)
  const announced = new Set() // Every name is used once. Feedback which was taken and given back has a new one.
  let beatAt = -Infinity
  let quiet = false
  let started // orders the watchers
  let changedAt = now()

  /** The conversation which opened the canvas last gets the feedback. An earlier watcher stays silent, because ending it would wake its conversation for nothing. */
  function beat() {
    beatAt = now()
    const other = readBeat(file)
    started ??= Math.max(Date.now(), (other?.started ?? 0) + 1)
    // After the computer slept every heartbeat is old. The later watcher may just not have run yet.
    quiet = other !== undefined && other.id !== id && other.started > started && (other.age < FRESH_MS || alive(other.pid))
    if (quiet) return
    try {
      fs.mkdirSync(directory(paths.runtimeDir), { recursive: true, mode: 0o700 })
      // Replaced as a whole: another watcher must never find it empty and think nobody else listens.
      atomicWrite(file, JSON.stringify({ id, started, pid: process.pid }), 0o600)
    } catch { /* A sandboxed command may not write here. */ }
  }

  function sweep() {
    try {
      for (const name of fs.readdirSync(directory(paths.runtimeDir))) {
        const old = path.join(directory(paths.runtimeDir), name)
        if (Date.now() - fs.statSync(old).mtimeMs > FORGET_MS) fs.unlinkSync(old)
      }
    } catch { /* Nothing to clean, or not allowed to. */ }
  }

  return new Promise(resolve => {
    let timer
    const finish = reason => {
      clearInterval(timer)
      signal?.removeEventListener('abort', abort)
      stdout.off?.('error', broken)
      if (readBeat(file)?.id === id) { try { fs.unlinkSync(file) } catch { /* It expires by itself. */ } }
      resolve(reason)
    }
    const abort = () => finish('aborted')
    const broken = () => finish('closed')

    function check() {
      // The host is gone. Nobody reads this any more.
      if (currentParent() !== parentPid) return finish('orphaned')
      let waiting
      try { waiting = peekOutbox(paths.outboxDir, sessionId) } catch { /* Read again next time. Until then nobody listens. */ }
      try { waiting?.push(...strandedNotes(paths, sessionId)) } catch { /* The queue still counts. */ }
      const fresh = waiting?.some(item => !announced.has(item))
      // Look again right before speaking: another watcher may have started a moment ago.
      if (waiting && (fresh || now() - beatAt >= BEAT_MS)) beat()
      if (fresh && !quiet) {
        changedAt = now()
        for (const item of waiting) announced.add(item)
        stdout.write(`${FEEDBACK_SIGNAL} ${waiting.length} waiting. Call wait_for_feedback with workspace ${JSON.stringify(workspace)}, handle the items, then ack_feedback.\n`)
      }
      if (now() - changedAt >= idleMs) {
        stdout.write('No canvas feedback for a long time, so watching ended. Nothing to do now. open_studio starts it again.\n')
        finish('idle')
      }
    }

    if (signal?.aborted) return resolve('aborted')
    signal?.addEventListener('abort', abort)
    stdout.on?.('error', broken)
    sweep()
    stdout.write('Watching the canvas for feedback.\n')
    timer = setInterval(check, pollMs)
    check()
  })
}
