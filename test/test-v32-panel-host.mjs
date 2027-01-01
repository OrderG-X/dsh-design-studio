import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import { after, test } from 'node:test'
import { createBrowser, findBrowser } from '../lib/browser.js'
import { answerKey } from '../lib/standalone/panel-file.js'

/** How the panel of Grok Build hands over what was done in it. Nothing may get lost on the way, also while no daemon runs. */
const needsChrome = { skip: !findBrowser() && 'no Chromium browser', timeout: 60_000 }
const browser = createBrowser()
const server = http.createServer((req, res) => { res.setHeader('Content-Type', 'text/html'); res.end('<!doctype html><title>panel</title>') })
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const url = `http://127.0.0.1:${server.address().port}/`
after(async () => { await browser.destroy(); server.closeAllConnections(); server.close() })
const source = fs.readFileSync(new URL('../lib/standalone/web/panel-host.js', import.meta.url), 'utf8')

const note = (id, text) => ({ id, text })
const STATE = { targetKey: 'T', designId: 'D', rev: 4, target: { kind: 'file', root: '/p' }, screens: [{ key: 'a.html' }, { key: 'b.html' }], annotations: { sig: 's', list: [note('1', 'one')] } }
/** `fn` runs in the page: `post(route, body)`, `submit(note)`, `state` as the host keeps it, `resumed`, `wait(ms)`. */
const run = (fn, { data = {}, saved = {} } = {}) => browser.withPage({ url, w: 600, h: 400 }, async page => page.eval(`(async () => {
  ${answerKey}
  ${source}
  const state = ${JSON.stringify(saved)}
  let net, resumed
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
  const none = () => {}
  startPanel({
    box: document.body, dark: true, pages: {}, scope: ['window'], answerKey, saved: structuredClone(state), save: (name, value) => { state[name] = structuredClone(value) },
    data: { boot: { capabilities: {} }, state: ${JSON.stringify(STATE)}, answers: {}, done: {}, received: [], outbox: {}, dirs: { sep: '/', exports: '/p/exports', refs: '/p/refs', newRefs: '/r', taken: [] }, ...${JSON.stringify(data)} },
    installPageFrames: () => ({ shield: none }),
    code: { css: '', react: none, reactDom: none, client: none, host(view) {
      net = view.__DS_PANEL__.connect({ store: value => value, look: { set: none }, applyLook: none, api: url => new URL(url, 'http://studio'), toResponse: answer => answer, nativeFetch: none, say: key => key })
      resumed = net.extras().resumed
    } },
  })
  const post = async (route, body) => (await net.fetch('/dsh-design-studio/api/' + route, { method: 'POST', body: JSON.stringify(body) })).data
  return (${fn})({ post, submit: message => net.submit(message), state, resumed, wait })
})()`))

test('settings of two screens are two steps, only the place one looks at is replaced', needsChrome, async () => {
  const calls = await run(async ({ post, state }) => {
    const size = (page, size) => post('view', { targetKey: 'T', settings: { page, originals: {}, current: { kind: 'web', size } } })
    const first = await size('a.html', '390x844')
    await size('b.html', '800x600')
    await post('view', { targetKey: 'T', focus: 'a.html' })
    await post('view', { targetKey: 'T', focus: 'b.html' })
    return { undo: first.change.kind, bodies: state.calls.map(call => call.body.settings?.page || call.body.focus) }
  })
  assert.deepEqual(calls, { undo: 'settings', bodies: ['a.html', 'b.html', 'b.html'] })
})

test('a picture stays until it is confirmed, however long no daemon runs', needsChrome, async () => {
  const seen = await run(async ({ post, state, wait }) => {
    const { path } = await post('export', { name: 'drawing', png: 'iVBOR' + 'x'.repeat(500_000) })
    await wait(3500)
    return { path, kept: state.calls.map(call => call.body.png.length) }
  })
  assert.deepEqual(seen, { path: '/p/exports/drawing.png', kept: [500_005] })
})

test('a long document makes room for itself, never for or from something else', needsChrome, async () => {
  const [at, refused] = await run(async ({ post, state }) => {
    const part = (job, at) => post('doc', { job, at, pages: ['x'.repeat(7_000_000)] })
    const picture = name => post('ref', { name, data: 'iVBOR' + 'x'.repeat(7_000_000) })
    await picture('one')
    await part('job11111', 0)
    await part('job22222', 0)
    const answers = [await picture('two'), await part('job22222', 1), await part('job33333', 0)]
    return [state.calls.map(call => call.body.job ? call.body.job[3] + call.body.at : call.body.name.slice(0, 3)), answers.map(({ error }) => error ?? null)]
  })
  assert.deepEqual([at, refused], [['one', '10', '21'], ['tooLarge', null, 'tooLarge']])
})

test('pictures from before a restart of the panel count, the end of a document stays', needsChrome, async () => {
  const big = 'x'.repeat(8_000_000)
  const waiting = (id, route, body) => ({ id, at: 1, route, body, quiet: true })
  const [ids, error] = await run(async ({ post, state }) => {
    const { error } = await post('ref', { name: 'more', data: 'iVBOR' + 'x'.repeat(8_000_000) })
    return [state.calls.map(call => call.id), error]
  }, { saved: { calls: [waiting('one', 'ref', { data: big }), waiting('two', 'ref', { data: big }), waiting('end', 'doc', { job: 'job12345', at: 0, done: true, pages: [big] })] } })
  assert.deepEqual([ids, error], [['one', 'two', 'end'], 'tooLarge'])
})

test('a note begun on an older list is refused at once, one begun before an own save is not', needsChrome, async () => {
  const saved = { calls: [{ id: 'n1', at: 1, route: 'annsave', quiet: true, body: { sig: '', annotations: [] } }] }
  const done = { n1: { route: 'annsave', quiet: true, answer: { status: 200, data: { ok: true, change: { id: 'c' }, annotations: { sig: 's' } } } } }
  const answers = await run(async ({ post, state }) => {
    const save = async sig => { const { ok, reason } = await post('annsave', { targetKey: 'T', sig, annotations: [{ id: '1', text: 'mine' }] }); return [ok, reason ?? null] }
    return [await save('q'), await save(''), await save('local'), await save('s'), state.calls.map(call => call.body.sig)]
  }, { data: { done }, saved })
  assert.deepEqual(answers, [[false, 'changed'], [true, null], [true, null], [true, null], ['s', 's', 's']])
})

test('the first note is known by its own save only, not by what others made of the list later', needsChrome, async () => {
  const save = (id, sig) => ({ id, at: 1, route: 'annsave', quiet: true, body: { sig, annotations: [] } })
  const saved = { calls: [save('n1', ''), save('n2', 'theirs')] }
  const done = Object.fromEntries([['n1', 'first'], ['n2', 's']].map(([id, sig]) => [id, { route: 'annsave', quiet: true, answer: { status: 200, data: { ok: true, change: { id }, annotations: { sig } } } }]))
  const answers = await run(async ({ post }) => Promise.all(['local', 'first', 'theirs'].map(async sig => (await post('annsave', { targetKey: 'T', sig, annotations: [] })).ok)), { data: { done }, saved })
  assert.deepEqual(answers, [false, false, true])
})

test('moving a screen and saving a note can be undone in their order', needsChrome, async () => {
  const kinds = await run(async ({ post, state }) => {
    const changes = [await post('layout', { targetKey: 'T', positions: { 'a.html': { x: 1, y: 2 } } }), await post('annsave', { targetKey: 'T', sig: 's', annotations: [{ id: '1', text: 'mine' }], label: 'L' })].map(({ change }) => change)
    return { steps: changes.map(({ kind, pages, afterRev }) => [kind, pages, afterRev]), ids: changes.map((change, i) => change.id === 'local:' + state.calls[i].id), was: state.calls[1].was }
  })
  assert.deepEqual(kinds, { steps: [['layout', ['a.html'], 5], ['dir', [], 6]], ids: [true, true], was: [note('1', 'one')] })
})

test('what failed comes back with everything it takes to do it again, once', needsChrome, async () => {
  const call = (id, route, body, more) => ({ id, at: 1, route, body, quiet: true, ...more })
  const ok = data => ({ status: 200, data: { ok: true, ...data } }), bad = reason => ({ status: 200, data: { ok: false, reason } })
  const saved = { calls: [call('e1', 'edit', { key: 'a.html', after: 'new' }), call('n1', 'annsave', { annotations: [note('1', 'mine')] }, { was: [note('1', 'one')] }), call('e2', 'edit', {}), call('e3', 'layout', {})] }
  const done = { e1: { route: 'edit', quiet: true, answer: bad('comp') }, n1: { route: 'annsave', quiet: true, answer: bad('changed') }, e2: { route: 'edit', quiet: true, answer: ok({ change: { id: 'c' } }) }, e3: { route: 'layout', quiet: true, answer: ok() } }
  const all = await run(({ resumed, state }) => ({ resumed: resumed.map(({ id, failed, vain, was, body, data }) => [id, failed, vain, was?.[0].text, body.after, data.reason]), left: state.calls }), { data: { done }, saved })
  assert.deepEqual(all.left, [])
  assert.deepEqual(JSON.parse(JSON.stringify(all.resumed)), [['e1', true, true, null, 'new', 'comp'], ['n1', true, true, 'one', null, 'changed'], ['e3', false, true, null, null, null]])
  const again = await run(({ resumed }) => resumed.length, { data: { done }, saved: { ...saved, keep: { told: Object.keys(done) } } })
  assert.equal(again, 0)
})

test('the answer to one write is never the answer to the next one', needsChrome, async () => {
  const saved = { calls: [{ id: 'o1', at: 1, route: 'open', body: { target: 'a.html' } }] }
  const done = { o1: { route: 'open', quiet: false, answer: { status: 200, data: { ok: true, opened: 'a.html' } } } }
  const [routes, targets] = await run(async ({ post, state, wait }) => {
    void post('open', { target: 'b.html' }).catch(() => {})
    await wait(100)
    return [state.calls.map(call => call.route), state.calls.map(call => call.body.target)]
  }, { data: { done }, saved })
  assert.deepEqual([routes, targets], [['open'], ['b.html']])
})

test('a message the daemon could not take is refused, not lost', needsChrome, async () => {
  const [long, short, sent] = await run(async ({ submit, state }) => [await submit({ text: 'x'.repeat(260_000) }), (await submit({ text: 'short' })).ok, state.sent.length])
  assert.deepEqual([long, short, sent], [{ ok: false, error: 'tooLarge' }, true, 1])
})

test('with the panel enlarged, what lies at the lower end makes room for the message box of the host', needsChrome, async () => {
  const seen = await run(async () => {
    const at = (inner, outer) => {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: inner })
      Object.defineProperty(window, 'outerWidth', { configurable: true, value: outer })
      window.dispatchEvent(new Event('resize'))
      return document.getElementById('ds-root').style.getPropertyValue('--dd-clear')
    }
    return { enlarged: at(1325, 1600), beside: at(380, 1600), wide: at(900, 1600), small: at(380, 700) }
  })
  assert.deepEqual(seen, { enlarged: '72px', beside: '0px', wide: '0px', small: '0px' })
})
