import { createHash, randomBytes } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { atomicWrite } from '../design-transactions.js'
import { studio } from '../tools/shared.js'
import { isWatched } from './feedback-watch.js'
import { dataFileOf, dropRecord, hasRecord, heading, holdsWords, isOurs, listRecords, ownerOf, readPanel, REQUEST_PREFIX, saveRecord, withCanvasLock } from './native-notes.js'
import { failed, panelCalls } from './panel-calls.js'
import { panelData, panelState } from './panel-data.js'
import { loadingPanel, panelSource, warmPanel } from './panel-file.js'

const TICK_MS = 400
const GAP_MS = 3000
const IDLE_MS = 1500
const EDIT_MS = 4000
const MAX_WAIT = 60_000
const MAX_FILE = 19 * 1024 * 1024
// The panel keeps these until it hears of them, which is in the next version of its file.
const CONFIRMED = new Set(['edit', 'style', 'layout', 'annsave', 'fixsave', 'export', 'doc', 'ref'])
const digest = text => createHash('sha256').update(text).digest('hex')
const exists = file => !!fs.lstatSync(file, { throwIfNoEntry: false })

/** How Grok Build names the directory of a project. */
export const projectSlug = dir => dir.replace(/[^a-zA-Z0-9]/g, '-').replace(/-+/g, '-').replace(/^-+|-+$/g, '')

/** Two workspaces may have the same slug. A record reserves its name even while its first file is being built. */
function canvasFileFor(paths, workspaceRoot) {
  const dir = path.join(paths.agentProjectsDir, projectSlug(workspaceRoot), 'canvases')
  const owner = ownerOf(workspaceRoot)
  const records = listRecords(paths)
  const files = ['design-studio', 'design-studio-' + owner].map(name => path.join(dir, name + '.canvas.tsx'))
  const recorded = files.find(file => records.some(r => r.owner === owner && r.file === file) && (!exists(file) || isOurs(file, owner)))
  return recorded || files.find(file => isOurs(file, owner)) ||
    files.find(file => !exists(file) && !exists(dataFileOf(file)) && !records.some(r => r.file === file))
}

// Replacing the file reloads the entire panel. Wait for hands to leave the keyboard, a stroke to finish,
// and the last file of a batch to arrive. Only a missing answer or a failed write can skip the normal gap.
function due(entry) {
  if (!entry.since || entry.calls.running) return false
  const now = Date.now()
  if (!entry.there || entry.loading) return true
  const panel = readPanel(entry.file)
  const { at = 0, typing = 0, hold } = panel?.touch || {}
  // A panel which was closed in the middle of something would hold forever. An open one keeps telling.
  if (now - entry.since >= MAX_WAIT && !(hold && now - at < MAX_WAIT)) return true
  if (!panel && exists(dataFileOf(entry.file))) return false
  if (hold || now - typing < 700 || now - at < 350) return false // What a click opens has to be on its way before the panel starts again.
  if (entry.urgent) return true
  return now - entry.writtenAt >= GAP_MS && now - entry.changedAt >= 700 &&
    (entry.editedAt ? now - Math.max(at, entry.editedAt) >= EDIT_MS : now - at >= IDLE_MS)
}

function schedule(entry, urgent = false) {
  entry.since ||= Date.now()
  entry.urgent ||= urgent
  entry.version++
}

export function createNativeCanvases({ paths, bound, sessions, outbox, registerCanvas, callCanvas, log = () => {} }) {
  const entries = new Map()
  const started = Date.now()
  let timer, stopped = false
  const live = entry => !stopped && entries.get(entry.sessionId) === entry
  const owns = entry => live(entry) && hasRecord(paths, entry.sessionId) && (!entry.there || isOurs(entry.file, entry.owner))
  const commit = (entry, run) => withCanvasLock(paths, () => { if (!owns(entry)) return false; run(); return true })

  function remember(entry) {
    const { sessionId, file, owner, targetKey, received, writtenAt, stamp, inherited, loading } = entry
    saveRecord(paths, { sessionId, file, owner, targetKey, received: [...received], writtenAt, stamp, inherited, loading })
  }

  function release(entry) {
    entries.delete(entry.sessionId)
    entry.disconnect?.()
    if (!entries.size) { clearInterval(timer); timer = null }
  }

  function track(record) {
    const { sessionId: id, file, owner } = record
    const entry = {
      sessionId: id, file, owner, there: isOurs(file, owner), received: new Set(record.received), targetKey: record.targetKey || '',
      inherited: record.inherited, version: 0, writtenAt: record.writtenAt || 0, changedAt: 0, stamp: record.stamp,
      loading: record.loading, since: record.loading ? Date.now() : 0,
    }
    const handle = randomBytes(32).toString('base64url')
    const connect = () => registerCanvas(id, handle, { panel: true, onDisconnect: stop => { entry.disconnect = stop } })
    const call = async (route, params = {}, post = false) => {
      if (!live(entry)) throw Error('Canvas no longer open')
      if (!entry.disconnect) connect()
      const send = () => callCanvas(id, post ? 'studio_write' : 'studio_read', { canvasHandle: handle, route, [post ? 'body' : 'query']: params }, {})
      let { structuredContent: answer } = await send()
      if (answer.status === 401 && live(entry)) { connect(); answer = (await send()).structuredContent }
      const { status, contentType, data, base64 } = answer
      return { status, contentType, data, base64 }
    }
    entry.read = () => panelState(call)
    entry.data = panelData({ paths, call })
    entry.calls = panelCalls({
      paths, sessionId: id, previous: entry.inherited, log, commit: run => commit(entry, run),
      current: async () => {
        // The first call after a restart needs the restored preview. Collect its payload before waiting.
        if (!entry.ready) {
          await bound(id, () => studio.tracker.readySnapshot(id))
          entry.ready = true
        }
        return bound(id, () => studio.tracker.stateOf(id).target?.targetKey || '')
      },
      write: (route, params) => call(route, params, true),
      notify({ route, quiet, answer }) {
        if (!quiet || failed(answer)) { entry.data.invalidate(); schedule(entry, true) }
        else if (CONFIRMED.has(route)) {
          entry.editedAt = Date.now()
          schedule(entry)
        } else if (route === 'view') entry.viewed = true
      },
    })
    entries.set(id, entry)
    timer ??= setInterval(tick, TICK_MS).unref()
    return entry
  }

  /** Messages are synchronous so wait_for_feedback sees even the ones sent just before it ran. */
  function collect(entry) {
    if (!owns(entry)) return
    const panel = readPanel(entry.file)
    if (!panel || entry.lastPanel === panel.stamp) return
    const id = entry.sessionId
    let retry = false
    for (const note of panel.sent) {
      if (entry.received.has(note.id)) continue
      const { kind, text, targetKey, attachments, fixNoteIds, sourceRev } = note
      const queued = bound(id, row => outbox.enqueue({
        sessionId: id, workspaceId: row.workspaceId, requestId: REQUEST_PREFIX + note.id,
        kind, text, targetKey, attachments, fixNoteIds, sourceRev,
      }))
      if (!queued.ok) { retry = true; break }
      entry.received.add(note.id)
      schedule(entry)
    }
    if (panel.changedAt >= started && entry.stamp !== panel.stamp && (panel.calls.length || panel.asks.length || panel.touch.at > entry.writtenAt)) entry.opened = true
    entry.calls.accept(panel, entry.targetKey)
    for (const item of panel.asks) if (entry.data.ask(item)) schedule(entry, true)
    if (!entry.checked) {
      entry.checked = true
      for (const [id, result] of Object.entries(entry.calls.done)) {
        if (!panel.told.includes(id) && (!result.quiet || failed(result.answer))) schedule(entry, true)
      }
    }
    entry.lastPanel = retry ? undefined : panel.stamp
    entry.full = retry
    if (entry.received.size > 200) entry.received = new Set([...entry.received].slice(-200))
    if (panel.sent.length && entry.stamp !== panel.stamp) commit(entry, () => remember(entry))
  }

  function put(entry, data) {
    const text = heading(entry.owner) + (data ? panelSource(data) : loadingPanel)
    if (Buffer.byteLength(text) > MAX_FILE) throw Error('Canvas exceeds the host file limit')
    const hash = digest(text)
    commit(entry, () => {
      const { file, owner } = entry
      if (exists(file) && !isOurs(file, owner)) throw Error('Canvas file belongs to somebody else')
      if (entry.there && !entry.hash) entry.hash = digest(fs.readFileSync(file))
      if (entry.hash !== hash || !entry.there) {
        fs.mkdirSync(path.dirname(file), { recursive: true })
        atomicWrite(file, text, 0o600)
        entry.there = true
        entry.writtenAt = Date.now()
        entry.hash = hash
      }
      entry.loading = !data
      if (data) entry.targetKey = data.state.targetKey || ''
      entry.stamp = entry.lastPanel
      remember(entry)
      if (!data) return
      entry.since = entry.editedAt = 0
      entry.urgent = false
    })
  }

  async function refresh(entry) {
    if (!entry.ready) {
      await bound(entry.sessionId, () => studio.tracker.readySnapshot(entry.sessionId))
      entry.ready = true
    }
    if (!owns(entry)) return
    const base = await entry.read()
    const { state, outbox } = base
    entry.data.bind(state.targetKey || '')
    const visible = JSON.stringify([state, outbox])
    if (entry.visible !== visible) {
      // A view is already on screen. Do not turn its echo into another reload.
      const external = JSON.stringify([state.targetKey, state.changedAt, state.taskSeq, state.annotations?.sig, state.fixNotes?.sig, state.renderRequest?.id, outbox])
      if (!entry.viewed || external !== entry.external) {
        entry.changedAt = Date.now()
        schedule(entry)
      }
      entry.external = external
      entry.visible = visible
    }
    entry.viewed = false
    if (await entry.data.poll()) schedule(entry, true)
    if (!due(entry)) return
    const version = entry.version
    const began = Date.now()
    const data = entry.data.start(base, entry.calls.done, entry.received)
    await Promise.all([entry.data.compose(data), warmPanel()])
    // A slow page may have finished after the model switched designs.
    if (owns(entry) && Date.now() - began > TICK_MS) {
      const latest = await entry.read()
      if (latest.state.targetKey !== state.targetKey || latest.state.openRev !== state.openRev) return
    }
    if (!owns(entry)) return
    collect(entry)
    if (entry.version !== version || !due(entry)) return
    put(entry, data)
  }

  function run(entry) {
    if (entry.running) return entry.running
    entry.running = refresh(entry).then(() => { entry.error = '' }).catch(error => {
      if (live(entry) && error.message !== entry.error) log(error)
      entry.error = error.message
    }).finally(() => { entry.running = undefined })
    return entry.running
  }

  function tick() {
    for (const entry of entries.values()) {
      try {
        const id = entry.sessionId
        if (!sessions.get(id) || !owns(entry)) {
          release(entry)
          if (!holdsWords(paths, entry)) withCanvasLock(paths, () => dropRecord(paths, id))
          continue
        }
        // Collect even while rendering a slow dev server. The oldest of many large payloads disappears in 2.5 seconds.
        collect(entry)
        if (entry.running || entry.calls.running) continue
        if (entry.since || entry.opened || isWatched(paths.runtimeDir, id)) run(entry)
      } catch (error) {
        if (error.message !== entry.error) log(error)
        entry.error = error.message
      }
    }
  }

  async function open(row) {
    if (!fs.existsSync(path.dirname(paths.agentProjectsDir))) return ''
    const { sessionId: id, workspaceRoot } = row
    const owner = ownerOf(workspaceRoot)
    try {
      const prior = [...entries.values()].find(other => other.owner === owner && other.sessionId !== id)
      if (prior) {
        if (!prior.there && prior.running) await prior.running
        collect(prior)
        if (prior.full) return ''
        if (prior.calls.running) await prior.calls.running
      }
      const entry = withCanvasLock(paths, () => {
        const file = canvasFileFor(paths, workspaceRoot)
        if (!file) return
        const existing = entries.get(id)
        if (existing?.file === file && owns(existing)) return existing
        if (existing) release(existing)
        const before = [...entries.values()].find(other => other.file === file)
        const record = listRecords(paths).find(item => item.sessionId === id && item.file === file)
        const inherited = before ? before.calls.handover(readPanel(file)?.calls || []) : record?.inherited
        const next = track({ ...record, sessionId: id, file, owner, inherited, received: before?.received ?? record?.received })
        if (before) {
          release(before)
          dropRecord(paths, before.sessionId)
        }
        remember(next)
        return next
      })
      if (!entry) return ''
      entry.opened = entry.ready = true
      entry.data.reopen()
      schedule(entry, !entry.there)
      collect(entry)
      const opening = entry.calls.running ? entry.calls.running.then(() => run(entry)) : run(entry)
      let timeout
      try { await Promise.race([opening, new Promise(resolve => { timeout = setTimeout(resolve, 2200) })]) }
      finally { clearTimeout(timeout) }
      // A slow developer server must not make open_studio time out or open a second, browser canvas.
      if (!entry.there && entry.running && owns(entry)) put(entry)
      return owns(entry) && entry.there ? entry.file : ''
    } catch (error) { log(error); return '' }
  }

  /**
   * Puts a canvas in the menu of Grok Build before anybody asked for one, so the user can open it alone.
   * One which is there already stays with its conversation. It is only written again if it is out of date.
   */
  async function offer(row) {
    const owner = ownerOf(row.workspaceRoot)
    const record = listRecords(paths).find(item => item.owner === owner && isOurs(item.file, owner))
    if (!record) {
      const file = await open(row)
      const entry = entries.get(row.sessionId)
      if (entry) entry.opened = false // Nobody looks at it yet.
      return file
    }
    const entry = entries.get(record.sessionId)
    if (entry && !entry.since) schedule(entry)
    return record.file
  }

  for (const record of listRecords(paths)) {
    const row = sessions.get(record.sessionId)
    if (row && isOurs(record.file, ownerOf(row.workspaceRoot))) track({ ...record, owner: ownerOf(row.workspaceRoot) })
    else if (!holdsWords(paths, record)) dropRecord(paths, record.sessionId)
  }

  return {
    open, offer, has: id => entries.has(id),
    collect(id) { if (entries.has(id)) try { collect(entries.get(id)) } catch (error) { log(error) } },
    /** An operation of a panel runs, or its result is being written. Stopping now would leave its outcome unknown. */
    busy: () => [...entries.values()].some(entry => entry.running || entry.calls.running),
    active: () => [...entries.keys()].some(id => isWatched(paths.runtimeDir, id)),
    settled: async id => {
      for (;;) {
        const entry = entries.get(id)
        const pending = entry && (entry.running || entry.calls.running)
        if (!pending) return
        await pending
      }
    },
    dispose() {
      stopped = true
      clearInterval(timer)
      for (const entry of entries.values()) release(entry)
    },
  }
}
