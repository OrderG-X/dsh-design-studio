import fs from 'node:fs'
import path from 'node:path'
import { setImmediate as yieldTurn } from 'node:timers/promises'
import { answerKey, sizeOf } from './panel-file.js'
import { failed, failure } from './panel-calls.js'
import { assertWithinWorkspace } from './policy.js'

const READS = ['history', 'colors', 'rules', 'comps', 'works', 'frames', 'systems', 'inspire', 'market', 'showcase', 'motion', 'fonts', 'browser']
const POSTS = ['states', 'drift', 'hidden', 'compcheck']
const LIMIT = 12 * 1024 * 1024
const art = new Map()
const images = fs.readdirSync(new URL('../../assets/art/', import.meta.url)).filter(f => f.endsWith('.webp')).sort()

/** Mirror exportDir and refRoute. A symlink out of the workspace must never yield a directory listing. */
function directories(paths, workspace, target) {
  const local = target?.directory ? target.root : workspace
  const resolve = name => assertWithinWorkspace(path.join(local, name), workspace, { allowMissingLeaf: true }).resolved
  const exports = resolve('exports')
  const refs = target?.directory ? resolve('refs') : target?.scope === 'file' ? path.join(paths.refsDir, target.designId) : paths.refsDir
  let taken = []
  try { if (exports) taken = fs.readdirSync(exports).sort() } catch { /* Created on first export. */ }
  return { sep: path.sep, exports: exports || '', refs: refs || '', newRefs: paths.refsDir, taken }
}

const question = (route, params = {}, post = false) => ({ key: answerKey(route, params, post), route, [post ? 'body' : 'query']: params })
const bundle = key => question('bundle', { key, v: '', mode: 'mcp-app' })

// Bundle dependencies include missing files. Reopening an unchanged design or editing another screen
// should not compile all of its scripts again.
function dependencies(root, deps) {
  return deps.map(rel => {
    const file = assertWithinWorkspace(rel, root).resolved
    const stat = file && fs.statSync(file, { throwIfNoEntry: false })
    return stat ? [stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join(':') : '-'
  }).join('|')
}

export async function panelState(call) {
  const caps = await call('capabilities')
  const view = await call('state', { panel: '0', cid: 'studio-native-panel' })
  if (failed(caps) || failed(view)) throw Error('Canvas session unavailable')
  const { sessionId, workspaceRoot, capabilities, outbox } = caps.data
  const state = { ...view.data, draft: null, turn: false, busy: false, activeTask: null, asking: false, turnFor: 0 }
  return { boot: { sessionId, workspaceRoot, capabilities }, outbox, state }
}

/** Remember questions, not arbitrary paths supplied by the panel. The caller binds every answer to a session. */
export function panelData({ paths, call }) {
  const requests = new Map()
  let cache = new Map()
  let target, generation = 0

  function ask(item) {
    if (requests.get(item.key)?.at === item.at) return false
    requests.delete(item.key)
    requests.set(item.key, item)
    if (requests.size > 128) requests.delete(requests.keys().next().value)
    if (item.route === 'bundle' && (item.query.fresh || item.query.v)) generation++
    cache.delete(item.key)
    return true
  }

  function start(base, done, received) {
    const dirs = directories(paths, base.boot.workspaceRoot, base.state.target)
    return { ...base, answers: {}, done: { ...done }, received: [...received], dirs }
  }

  async function compose(data) {
    const { state, boot, outbox } = data
    const { targetKey, screens = [], focus } = state
    const proxy = state.target?.kind === 'proxy'
    const design = JSON.stringify([targetKey, state.origin, state.trust, state.mock?.fp])
    const version = JSON.stringify([design, state.rev, state.vrev, state.openRev, state.taskSeq, state.watch])
    const shot = JSON.stringify([design, state.openRev, state.taskSeq, outbox.acknowledged, generation])
    const kept = new Map()
    const order = new Map()
    const add = item => { if (!order.has(item.key)) order.set(item.key, item) }
    for (const f of images) add(question('art', { f }))
    if (focus) add(bundle(focus))
    for (const item of [...requests.values()].reverse()) add(item)
    for (const screen of screens) add(bundle(screen.key))
    for (const route of READS) add(question(route))
    for (const route of POSTS) add(question(route, {}, true))
    const reserved = Buffer.byteLength(JSON.stringify(data))
    let room = LIMIT - reserved
    let resumed = Date.now()
    for (const item of order.values()) {
      const { route, key, body, query } = item
      if (Date.now() - resumed > 12) { await yieldTurn(); resumed = Date.now() }
      const isPage = route === 'bundle'
      const { session, sessionId, target: ignored, targetKey: want, assetBaseUrl, ...params } = body || query
      if (targetKey) params.targetKey = targetKey
      const canonical = proxy && isPage ? bundle(params.key).key : key
      const before = kept.get(canonical) || cache.get(canonical)
      const stamp = proxy && isPage ? shot : isPage && before?.deps ? design : version
      let row = before
      if (row && (row.stamp !== stamp || row.deps && row.files !== dependencies(state.target.root, row.deps))) row = null
      if (!row) {
        let answer
        if (want && want !== targetKey || session && session !== boot.sessionId || sessionId && sessionId !== boot.sessionId) answer = failure('moved')
        else if (route === 'art' && art.has(key)) answer = art.get(key)
        else {
          answer = await call(route, params, !!body)
          if (route === 'art' && images.includes(params.f) && !failed(answer)) art.set(key, answer)
        }
        const deps = !proxy && isPage && !params.v && Array.isArray(answer.data?.deps) ? answer.data.deps : null
        row = { answer, stamp: deps ? design : stamp, deps, files: deps && dependencies(state.target.root, deps) }
      }
      const cost = sizeOf(row.answer) + Buffer.byteLength(JSON.stringify(key)) + 2
      const current = isPage && key === bundle(focus).key
      // Even the focused page can exceed the hard limit on its own. Give an explicit answer in that case.
      if (cost > room + (current ? 4 * 1024 * 1024 : 0) && route !== 'art') {
        if (current || requests.has(key)) data.answers[key] = failure('answer-too-large', 413)
        continue
      }
      room -= cost
      kept.set(canonical, row)
      data.answers[key] = row.answer
    }
    cache = kept
    return data
  }

  return {
    ask, start, compose,
    invalidate(route) {
      if (route === 'works' || route === 'rules') cache.delete(answerKey(route, {}))
    },
    reopen() { generation++ },
    bind(key) {
      if (target !== undefined && target !== key) { cache.clear(); requests.clear() }
      target = key
    },
  }
}
