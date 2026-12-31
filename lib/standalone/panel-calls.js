import fs from 'node:fs'
import { atomicWrite } from '../design-transactions.js'
import { journalOf } from './native-notes.js'

export const failure = (reason, status = 409) => ({
  status, contentType: 'application/json', data: { ok: false, reason, error: reason }, base64: false,
})
export const failed = answer => answer.status >= 400 || answer.data?.ok === false
const outdated = answer => failed(answer) && [answer.data?.reason, answer.data?.error].includes('changed')
const noFallback = new Set(['busy', 'moved', 'backup', 'changed', 'comp'])
const local = id => typeof id === 'string' && id.startsWith('local:')

/**
 * The panel optimistically edits the version that was written to it. Only advance from a version this
 * very panel changed. The real route still compares the resulting signature/revision with the disk.
 */
function relay(links, field, from, to) {
  if (from == null || to == null || to === from) return
  const old = links[field]
  // A reload can happen between any two writes. Keep the possible starting points of this
  // uninterrupted chain, bounded like the panel's queue, and drop them all on an outside change.
  const bases = old?.to === from ? old.bases : []
  links[field] = { bases: [...bases, from].slice(-256), to }
}
function next(links, field, value) {
  const link = links[field]
  return link?.bases.includes(value) ? link.to : value
}

function prepare(call, targetKey, links, ids) {
  const { route, id } = call
  const body = { ...call.body }
  delete body.session
  delete body.sessionId
  // On open, target is the requested path, validated by the normal workspace policy.
  if (route !== 'open') delete body.target
  if (targetKey) body.targetKey = targetKey
  else delete body.targetKey
  if (route === 'view' && body.selection) body.selection = { screen: body.selection.screen, targetKey }
  if (route === 'view' && body.settings) body.settings = { ...body.settings, target: targetKey }
  body.requestId = 'panel:' + id
  if (route === 'edit') body.sig = next(links, 'page:' + body.key, body.sig)
  if (route === 'style' && body.loc) body.loc = { ...body.loc, sig: next(links, 'page:' + body.key, body.loc.sig) }
  if (route === 'annsave' || route === 'fixsave') body.sig = next(links, route, body.sig === 'local' ? '' : body.sig ?? '')
  if (body.expectedLayoutRev !== undefined) body.expectedLayoutRev = next(links, 'layoutRev', body.expectedLayoutRev)
  if (body.expectedRev !== undefined) body.expectedRev = next(links, 'rev', body.expectedRev)
  for (const key of ['changeId', 'clipId']) if (local(body[key])) body[key] = ids[body[key]] ?? body[key]
  return body
}

function advance(call, body, data, links, ids) {
  const { id, route } = call
  if (data.change) {
    ids['local:' + id] = data.change.id
    relay(links, 'rev', data.change.beforeRev, data.change.afterRev)
  }
  if (data.clipId) ids['local:' + id] = data.clipId
  if (route === 'edit' || route === 'style') relay(links, 'page:' + body.key, body.sig ?? body.loc?.sig, data.sig)
  if (route === 'annsave') relay(links, route, body.sig, data.annotations?.sig)
  if (route === 'fixsave') relay(links, route, body.sig, data.fixNotes?.sig)
  if (route === 'layout') relay(links, 'layoutRev', body.expectedLayoutRev, data.layoutRev)
}

/** One ordered writer. Never retry an operation whose outcome was interrupted, even a non-idempotent export. */
export function panelCalls({ paths, sessionId, write, current, commit, notify, log, previous }) {
  const file = journalOf(paths, sessionId)
  const saved = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {}
  const done = Object.assign(Object.create(null), saved.done)
  const ids = Object.assign(Object.create(null), saved.ids)
  const seen = new Set([...Object.keys(previous || {}), ...(saved.seen || [])])
  const queue = new Map()
  let links = saved.links || {}
  let running, active = saved.active
  // Never put the payload of a multi-megabyte export in the journal. If its state has expired by
  // the time the daemon returns, a receipt still tells the user it needs to be submitted again.
  let pending = saved.pending || []
  function save() {
    const waiting = [...queue.values()].filter(({ call }) => call.id !== active?.id).map(({ call: { id, route, quiet } }) => ({ id, route, quiet }))
    return commit(() => atomicWrite(file, JSON.stringify({ seen: [...seen], done, ids, links, active, pending: waiting }), 0o600))
  }
  let recovered = !!active
  if (active) {
    done[active.id] = { route: active.route, quiet: active.quiet, answer: failure('interrupted') }
    seen.add(active.id)
    active = undefined
  }

  async function perform(call, targetKey) {
    const { route, body: given } = call
    if (route === 'window.open' && Math.abs(Date.now() - call.at) > 60_000) return failure('expired')
    if (given.session && given.session !== sessionId || given.sessionId && given.sessionId !== sessionId) return failure('session-mismatch')
    if (targetKey !== await current() || given.targetKey && given.targetKey !== targetKey ||
        route !== 'open' && given.target && given.target !== targetKey) return failure('moved')
    if (links.targetKey !== targetKey) links = { targetKey }
    const body = prepare(call, targetKey, links, ids)
    if (route === 'style' && !/^[0-9a-f]{16}$/.test(body.loc?.sig)) return failure('changed')
    let answer = await write(route, body)
    // An undo, a restored version or an editor can bring back the very version a chain has started from. Then
    // what the panel sent is right as it is. The real route compares it with the disk again.
    if (outdated(answer)) {
      links = { targetKey }
      const own = prepare(call, targetKey, links, ids)
      if (JSON.stringify(own) !== JSON.stringify(body)) {
        Object.assign(body, own, { requestId: own.requestId + ':own' })
        answer = await write(route, body)
      }
    }
    if (route === 'style' && body.rule && answer.status === 200 && answer.data?.ok === false && !noFallback.has(answer.data.reason)) {
      delete body.rule
      body.requestId += ':inline'
      answer = await write(route, body)
    }
    if (!failed(answer) && answer.data) advance(call, body, answer.data, links, ids)
    return answer
  }

  async function drain() {
    while (queue.size) {
      const { call, targetKey } = queue.values().next().value
      const { id, route, quiet = false } = call
      active = { id, route, quiet: quiet === true }
      if (!save()) return
      let answer
      try { answer = await perform(call, targetKey) } catch (error) { log(error); answer = failure('interrupted') }
      // The full state is already sent once in DATA. Repeating it in every optimistic view can fill the file.
      if (quiet && !failed(answer) && answer.data) {
        const { state, ...data } = answer.data
        answer = { ...answer, data: route === 'view' ? { ok: true, change: data.change } : data }
      }
      done[id] = { route, quiet: quiet === true, answer }
      seen.add(id)
      active = undefined
      queue.delete(id)
      if (!save()) return
      notify(done[id])
    }
  }

  function accept(panel, targetKey) {
    const present = new Set(panel.calls.map(call => call.id))
    let removed = false
    for (const { id, route, quiet } of pending) if (!present.has(id) && !seen.has(id)) {
      done[id] = { route, quiet, answer: failure('interrupted') }
      seen.add(id)
      recovered = true
    }
    pending = []
    for (const id of panel.told) {
      if (!present.has(id) && done[id]) { delete done[id]; removed = true }
    }
    const queued = queue.size
    for (const call of panel.calls) {
      if (seen.has(call.id) && !done[call.id] && !panel.told.includes(call.id)) {
        // A previous session already consumed this id. Acknowledge it without passing its data across.
        const answer = previous?.[call.id] ? failure('interrupted') : { status: 200, contentType: 'application/json', data: { ok: true }, base64: false }
        done[call.id] = { route: call.route, quiet: true, answer }
      }
      if (seen.has(call.id) || queue.has(call.id)) continue
      queue.set(call.id, { call, targetKey })
    }
    if (removed || recovered || running && queued !== queue.size) { save(); recovered = false }
    if (!running && queue.size) running = drain().catch(log).finally(() => { running = undefined })
  }
  function handover(calls) {
    return Object.fromEntries(calls.filter(({ id }) => seen.has(id)).map(({ id }) => [id, !!done[id] && failed(done[id].answer)]))
  }
  return { accept, done, handover, get running() { return running } }
}
