import fs from 'node:fs'
import path from 'node:path'
import { setImmediate as yieldTurn } from 'node:timers/promises'
import { answerKey, sizeOf } from './panel-file.js'
import { failed, failure } from './panel-calls.js'
import { pictureReader, picturesNamed, picturesOf } from './panel-pictures.js'
import { assertWithinWorkspace } from './policy.js'

const READS = ['history', 'colors', 'rules', 'comps', 'works', 'frames', 'systems', 'inspire', 'market', 'showcase', 'motion', 'fonts', 'browser']
const POSTS = ['states', 'drift', 'hidden', 'compcheck']
const LIMIT = 12 * 1024 * 1024
// Ready-made material. Its address names its version, so an answer is good for as long as there is room.
const isMaterial = (route, params) => /^(?:art|mthumb|mshot|mstage|mlive)$/.test(route) || /^(?:motion|showcase)$/.test(route) && !!params.f
const LIBRARY_MS = 10 * 60_000 // Whoever has not looked at anything new in the library for this long is somewhere else.
const SCREENS = 5 * 1024 * 1024 // For the screens of a template which nobody has asked for yet.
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
  const pictures = pictureReader()
  const named = new WeakMap() // answer → the pictures its scripts name
  let cache = new Map()
  let target, generation = 0, polled = 0

  function ask(item) {
    if (requests.get(item.key)?.at === item.at) return false
    requests.delete(item.key)
    requests.set(item.key, item)
    if (requests.size > 128) requests.delete(requests.keys().next().value)
    if (item.route === 'bundle' && (item.query.fresh || item.query.v)) generation++
    cache.delete(item.key)
    if (item.route === 'market') cache.delete(answerKey('market', {}))
    return true
  }

  /**
   * Every question starts the panel again. So who asks for one cover gets them all, and who opens a template gets
   * its screens. `answers` has what is known by now.
   */
  function related(asked, answers) {
    const own = new Map()
    const add = (route, params, post) => { const item = question(route, params, post); own.set(item.key, item) }
    const template = asked.find(({ route }) => route === 'mstage' || route === 'mlive')?.body
    const stage = template && answers[answerKey('mstage', { id: template.id, rev: template.rev }, true)]?.data
    for (const f of stage?.shots || []) add('mshot', { id: template.id, f, r: stage.rev })
    const live = template && asked.map(({ route, key, body }) => route === 'mlive' && body.id === template.id && answers[key]?.data).find(Boolean)
    for (const screen of live?.screens || []) if (screen !== live.screen) add('mlive', { id: live.id, rev: live.rev, mode: 'mcp-app', screen }, true)
    if (asked.some(({ route }) => route === 'mthumb')) {
      for (const { id, rev, thumb } of answers[answerKey('market', {})]?.data?.designs || []) if (thumb) add('mthumb', { id, r: rev })
    }
    const demo = asked.find(({ route, query }) => route === 'motion' && query.f)?.query
    if (demo) {
      for (const { id, rev } of answers[answerKey('motion', {})]?.data?.list || []) add('motion', { f: id + '.html', theme: demo.theme, r: rev })
    }
    return own.values()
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
    const version = JSON.stringify([design, state.rev, state.vrev, state.openRev, state.taskSeq, state.watch, state.phone?.on, state.pub])
    const shot = JSON.stringify([design, state.openRev, state.taskSeq, outbox.acknowledged, generation])
    const kept = new Map()
    const order = new Map()
    const add = item => { if (!order.has(item.key)) order.set(item.key, item) }
    for (const f of images) add(question('art', { f }))
    if (focus) add(bundle(focus))
    const recent = [...requests.values()].reverse()
    const material = recent.filter(({ route, query, body }) => isMaterial(route, query || body))
    const browsing = Date.now() - Math.max(0, ...material.map(({ at }) => at)) < LIBRARY_MS
    // The screens of one template are large. Those of the ones before are asked for again when somebody goes back.
    const open = recent.find(({ route }) => route === 'mlive')?.body.id
    const asked = recent.filter(item => (browsing || !material.includes(item)) && (item.route !== 'mlive' || item.body.id === open))
    for (const item of asked) add(item)
    for (const screen of screens) add(bundle(screen.key))
    for (const route of READS) add(question(route))
    for (const route of POSTS) add(question(route, {}, true))
    const reserved = Buffer.byteLength(JSON.stringify(data))
    let room = LIMIT - reserved
    let resumed = Date.now()
    async function settle(item, limit = Infinity) {
      const { route, key, body, query } = item
      if (Date.now() - resumed > 12) { await yieldTurn(); resumed = Date.now() }
      const isPage = route === 'bundle'
      const { session, sessionId, target: ignored, targetKey: want, assetBaseUrl, ...params } = body || query
      if (targetKey) params.targetKey = targetKey
      const canonical = proxy && isPage ? bundle(params.key).key : key
      const before = kept.get(canonical) || cache.get(canonical)
      const stamp = isMaterial(route, params) && (!before || !failed(before.answer)) ? 'material' : proxy && isPage ? shot : isPage && before?.deps ? design : version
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
        row = { answer, stamp: deps ? design : failed(answer) && stamp === 'material' ? version : stamp, deps, files: deps && dependencies(state.target.root, deps) }
      }
      const cost = sizeOf(row.answer) + Buffer.byteLength(JSON.stringify(key)) + 2
      const current = isPage && key === bundle(focus).key
      // Even the focused page can exceed the hard limit on its own. Give an explicit answer in that case.
      if (cost > limit || cost > room + (current ? 4 * 1024 * 1024 : 0) && route !== 'art') {
        if (current || requests.has(key)) data.answers[key] = failure('answer-too-large', 413)
        return 0
      }
      room -= cost
      kept.set(canonical, row)
      data.answers[key] = row.answer
      return cost
    }
    for (const item of order.values()) await settle(item)
    if (browsing) {
      let screens = SCREENS
      for (const item of related(asked, data.answers)) if (!order.has(item.key) && room > 0) {
        if (item.route !== 'mlive') await settle(item)
        else if (screens > 0) screens -= await settle(item, screens)
      }
    }
    cache = kept
    // Once for all screens, and only in the room which is left: no screen gives way to a picture.
    // A design which is one file shows the pictures next to it as well.
    const root = state.target?.kind === 'file' && state.target.root
    data.pictures = {}
    const pages = new Map()
    if (root) for (const key of new Set([focus, ...screens.map(screen => screen.key)])) {
      const answer = key && data.answers[bundle(key).key]
      // The scripts of others do not run in the panel.
      if (typeof answer?.data?.html !== 'string' || answer.data.strict || answer.data.foreign) continue
      if (!named.has(answer)) named.set(answer, picturesNamed(answer.data.html))
      pages.set(key, named.get(answer))
      await yieldTurn()
    }
    // What a script names in full comes first, on all screens.
    for (const whole of [true, false]) for (const [key, names] of pages) {
      for (const rel of picturesOf(names, key, root, whole)) {
        if (rel in data.pictures) continue
        const url = pictures.read(root, rel)
        if (!url || url.length + rel.length + 8 > room) continue
        room -= url.length + rel.length + 8
        data.pictures[rel] = url
      }
      await yieldTurn()
    }
    return data
  }

  return {
    ask, start, compose,
    /** Something was written. What it changes is not always in the state. */
    invalidate() {
      for (const [key, { stamp }] of cache) if (stamp !== 'material' && !key.startsWith('bundle ')) cache.delete(key)
    },
    /** A tool which is being fetched tells how far it is, and the state does not. True if there is news. */
    async poll() {
      let news = false
      if (Date.now() - polled < 1500) return news
      polled = Date.now()
      for (const { route, key, body } of requests.values()) {
        const row = route === 'pubshare' && cache.get(key)
        if (!row || !row.answer.data?.dl || row.answer.data.dl.done) continue
        const answer = await call(route, body, true)
        if (JSON.stringify(answer.data) === JSON.stringify(row.answer.data)) continue
        row.answer = answer
        news = true
      }
      return news
    },
    reopen() { generation++ },
    bind(key) {
      if (target !== undefined && target !== key) { cache.clear(); requests.clear(); pictures.clear() }
      target = key
    },
  }
}
