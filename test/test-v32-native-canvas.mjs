import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import http from 'node:http'
import { openPanel } from './fixtures/native-canvas/panel.mjs'
import { answerKey } from '../lib/standalone/panel-file.js'

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'studio-v32-panel-')))
after(() => fs.rmSync(root, { recursive: true, force: true }))
process.env.DESIGN_STUDIO_HOME = path.join(root, 'studio')
process.env.DESIGN_STUDIO_OFFLINE = '1'
process.env.DESIGN_STUDIO_LOCK_DIR = path.join(root, 'locks')
const { connectDaemon, startDaemon } = await import('../lib/standalone/daemon.js')
const { projectSlug } = await import('../lib/standalone/native-canvas.js')
const { dataFileOf, holdsWords, journalOf, listRecords, MARK, ownerOf, readPanel, removeNativeCanvases, strandedNotes } = await import('../lib/standalone/native-notes.js')
const { watchFeedback, FEEDBACK_SIGNAL } = await import('../lib/standalone/feedback-watch.js')
const { peekOutbox } = await import('../lib/standalone/outbox.js')
const { createBrowser, findBrowser } = await import('../lib/browser.js')
const { resolveStudioPaths } = await import('../lib/paths.js')

const chrome = findBrowser()
const needsChrome = { skip: !chrome && 'no Chromium browser', timeout: 90_000 }
const { sigOf } = await import('../lib/core.js')
const LONG = '<!doctype html><html lang="zh"><head><meta charset="utf-8"><title>咖啡</title></head><body><h1>新烘的豆子</h1><a class="cta">选一款</a></body></html>'
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aPnkAAAAASUVORK5CYII='

async function until(fn, ms = 15_000) {
  for (const deadline = Date.now() + ms; ;) {
    const value = await fn()
    if (value) return value
    if (Date.now() > deadline) assert.fail('Condition not met within ' + ms + ' ms')
    await delay(50)
  }
}

async function fixture(t, name, { pages = { 'index.html': LONG }, desktop = true, ...options } = {}) {
  const home = path.join(root, name)
  const dir = path.join(home, 'My project.1')
  fs.mkdirSync(dir, { recursive: true })
  if (desktop) fs.mkdirSync(path.join(home, '.cursor'))
  for (const [file, html] of Object.entries(pages)) fs.writeFileSync(path.join(dir, file), html)
  const paths = resolveStudioPaths({ mode: 'standalone', home, rootDir: path.join(home, '.design-studio') })
  const failures = []
  let daemon
  const start = async () => {
    daemon = await startDaemon({ paths, idleMs: 0, log: error => failures.push(error), ...options })
    return daemon
  }
  await start()
  t.after(() => daemon.close())
  t.after(() => assert.deepEqual(failures.map(e => e.stack || e), []))
  const { sessionId } = daemon.sessions.open({ workspace: dir })
  const tool = async (tool, args = {}) => {
    const result = await daemon.host.callTool(sessionId, tool, args, { pane: true, owner: 'mcp' })
    assert.ok(!result.isError, result.text)
    return result
  }
  return { home, dir, paths, sessionId, tool, start, stop: () => daemon.close(), get daemon() { return daemon } }
}

const read = file => JSON.parse(/^const DATA = (.*);$/m.exec(fs.readFileSync(file, 'utf8'))[1])
const say = (file, state) => fs.writeFileSync(dataFileOf(file), JSON.stringify(state))
const call = (id, route, body, quiet = true) => ({ id, route, body, quiet, at: Date.now() })
const note = (id, text, more = {}) => ({ id, at: Date.now(), text, ...more })
const bundle = (key = 'index.html') => answerKey('bundle', { key, mode: 'mcp-app', v: '' })
const receipt = (f, id) => {
  const file = journalOf(f.paths, f.sessionId)
  return fs.existsSync(file) && JSON.parse(fs.readFileSync(file)).done[id]
}
async function show(f, target = 'index.html') {
  if (target) await f.tool('preview_page', { target })
  const { canvasFile } = (await f.tool('open_studio')).structuredContent
  assert.ok(canvasFile)
  return canvasFile
}

test('without the desktop app nothing is written, and the browser panel is used', async t => {
  const f = await fixture(t, 'none', { desktop: false })
  const { structuredContent: data } = await f.tool('open_studio')
  assert.equal(data.canvasFile, undefined)
  assert.match(data.canvasUrl, /^http:\/\/127\.0\.0\.1/)
  assert.equal(fs.existsSync(path.join(f.home, '.cursor')), false)
})

test('a daemon started by an earlier version, which knows fewer paths, still opens the panel', needsChrome, async t => {
  const f = await fixture(t, 'upgraded')
  await f.stop()
  const { agentProjectsDir, ...paths } = f.paths
  const client = await connectDaemon({ paths })
  t.after(async () => { await client.call('shutdown').catch(() => {}); client.close() })
  const { sessionId } = await client.call('session.open', { workspace: f.dir })
  const { structuredContent: data } = await client.call('tool.call', { sessionId, name: 'open_studio', args: {}, pane: true, owner: 'mcp' })
  assert.ok(data.canvasFile?.startsWith(agentProjectsDir), JSON.stringify(data))
})

test('a file of the same name which somebody else wrote stays as it is', needsChrome, async t => {
  const f = await fixture(t, 'foreign')
  const canvases = path.join(f.paths.agentProjectsDir, projectSlug(f.dir), 'canvases')
  fs.mkdirSync(canvases, { recursive: true })
  const theirs = path.join(canvases, 'design-studio.canvas.tsx')
  fs.writeFileSync(theirs, '// mine')
  const { structuredContent: { canvasFile } } = await f.tool('open_studio')
  assert.equal(path.basename(canvasFile), `design-studio-${ownerOf(f.dir)}.canvas.tsx`)
  assert.equal(read(canvasFile).state.target, null)
  assert.deepEqual(removeNativeCanvases(f.paths, { dryRun: true }), [{ file: canvasFile, kept: '' }])
  assert.ok(fs.existsSync(canvasFile))
  say(canvasFile, {})
  assert.deepEqual(removeNativeCanvases(f.paths), [{ file: canvasFile, kept: '' }])
  assert.deepEqual(fs.readdirSync(canvases), ['design-studio.canvas.tsx'])
  assert.equal(fs.readFileSync(theirs, 'utf8'), '// mine')
  assert.deepEqual(listRecords(f.paths), [])
})

test('first open includes the whole canvas, all its artwork and both screens, with a live feedback queue', needsChrome, async t => {
  const f = await fixture(t, 'first', { pages: { 'index.html': LONG, 'order.html': LONG.replace('咖啡', '订单') } })
  const file = await show(f)
  assert.equal(path.relative(f.home, file).split(path.sep).join('/'), `.cursor/projects/${projectSlug(f.dir)}/canvases/design-studio.canvas.tsx`)
  assert.ok(fs.readFileSync(file, 'utf8').startsWith(MARK))
  const { state, boot, answers, outbox } = read(file)
  assert.equal(boot.sessionId, f.sessionId)
  assert.equal(boot.workspaceRoot, f.dir)
  assert.equal(outbox.pending, 0)
  for (const key of ['index.html', 'order.html']) assert.match(answers[bundle(key)].data.html, /新烘的豆子/)
  for (const f of fs.readdirSync(new URL('../assets/art/', import.meta.url)).filter(f => f.endsWith('.webp'))) {
    const answer = answers[answerKey('art', { f })]
    assert.equal(answer.status, 200, f)
    assert.ok(answer.base64 && answer.data.length > 0)
  }
  for (const route of ['states', 'drift', 'hidden', 'compcheck']) assert.ok(answers[answerKey(route, {}, true)], route)
  assert.equal((await f.daemon.host.callTool(f.sessionId, 'open_studio', {}, { ui: true })).structuredContent.alreadyOpen, false)
  const browser = createBrowser({ home: f.home })
  t.after(() => browser.destroy())
  const lines = [], stop = new AbortController()
  const watcher = watchFeedback({ paths: f.paths, sessionId: f.sessionId, workspace: f.dir, signal: stop.signal, pollMs: 50, stdout: { write: line => lines.push(line) } })
  t.after(() => { stop.abort(); return watcher })
  await openPanel(browser, file, async ui => {
    await ui.until("document.querySelector('h1')?.textContent === '新烘的豆子'", 'first screen', ui.design)
    await ui.type('把标题换成深绿')
    await ui.press("document.querySelector('.ddp-floatchat .send:not(:disabled)')")
    await until(() => lines.some(line => line.startsWith(FEEDBACK_SIGNAL)))
    const { items } = (await f.tool('wait_for_feedback')).structuredContent
    assert.equal(items.length, 1)
    assert.equal(items[0].text, '把标题换成深绿')
    assert.equal(items[0].targetKey, state.targetKey)
    await f.tool('ack_feedback', { ids: [items[0].id] })
    await ui.again(0)
    await ui.until('!panel.sent?.length')
    assert.equal(read(file).outbox.acknowledged, 1)
    assert.deepEqual(await ui.problems(), [])
    assert.equal(lines.filter(line => line.startsWith(FEEDBACK_SIGNAL)).length, 1)
  })
})

test('two edits from one page revision, undo and redo across reloads, and a real external conflict', needsChrome, async t => {
  const f = await fixture(t, 'edit')
  const file = await show(f)
  const { targetKey } = read(file).state
  const key = 'index.html', page = path.join(f.dir, key), text = () => fs.readFileSync(page, 'utf8')
  const edit = (id, before, after) => call(id, 'edit', { key, before, after, targetKey, nth: 0, sig: sigOf(LONG) })
  const one = edit('first', '新烘的豆子', '刚烘的豆子')
  const two = edit('second', '刚烘的豆子', '今天烘的豆子')
  say(file, { calls: [one, two] })
  await until(() => receipt(f, 'second'))
  assert.match(text(), /今天烘的豆子/)
  assert.equal(receipt(f, 'second').answer.data.prev, receipt(f, 'first').answer.data.sig)
  const replay = direction => call(direction, 'replay', { direction, targetKey, changeId: 'local:second' }, false)
  say(file, { calls: [one, two, replay('undo')] })
  await until(() => read(file).done.undo)
  assert.match(text(), /刚烘的豆子/)
  say(file, { calls: [replay('redo')], keep: { told: ['first', 'second', 'undo'] } })
  await until(() => read(file).done.redo)
  assert.match(text(), /今天烘的豆子/)
  const sig = sigOf(text())
  const again = (id, before, after) => call(id, 'edit', { key, before, after, targetKey, nth: 0, sig })
  say(file, { calls: [again('third', '今天烘的豆子', '今天烘的咖啡豆'), again('fourth', '今天烘的咖啡豆', '今早烘的咖啡豆')] })
  await until(() => receipt(f, 'fourth'))
  assert.match(text(), /今早烘的咖啡豆/)
  fs.writeFileSync(page, text().replace('选一款', '只剩一款'))
  say(file, { calls: [again('late', '今早烘的咖啡豆', '不该写进去')] })
  await until(() => read(file).done.late)
  assert.equal(read(file).done.late.answer.data.reason, 'changed')
  assert.match(text(), /今早烘的咖啡豆.*只剩一款/)
})

test('new notes and layout use independent version chains, including the first empty signature', needsChrome, async t => {
  const f = await fixture(t, 'notes')
  const file = await show(f)
  const { targetKey, layoutRev } = read(file).state
  const page = 'index.html'
  const calls = []
  for (const n of [1, 2]) {
    const items = [{ id: 'a', page, title: '第' + n + '版' }]
    const base = { targetKey, root: f.dir, sig: n === 1 ? '' : 'local' }
    calls.push(call('ann' + n, 'annsave', { ...base, annotations: items }))
    calls.push(call('fix' + n, 'fixsave', { ...base, fixNotes: items }))
    calls.push(call('layout' + n, 'layout', { targetKey, expectedLayoutRev: layoutRev, positions: { [page]: { x: n, y: n } } }))
  }
  say(file, { calls })
  await until(() => receipt(f, 'layout2'))
  for (const { id } of calls) assert.equal(receipt(f, id).answer.data.ok, true, id + JSON.stringify(receipt(f, id).answer.data.reason))
  assert.equal(receipt(f, 'layout2').answer.data.layoutRev, layoutRev + 2)
  for (const name of ['annotations.json', 'fix-notes.json']) assert.match(fs.readFileSync(path.join(f.dir, name), 'utf8'), /第2版/)
})

test('hold, typing and repeated changes postpone a reload, a missing answer arrives once', needsChrome, async t => {
  const f = await fixture(t, 'refresh')
  const file = await show(f)
  const { mtimeMs } = fs.statSync(file)
  const query = { dest: '.', inspect: '1' }
  const key = answerKey('project', query)
  assert.equal(read(file).answers[key], undefined)
  const asks = [{ key, at: Date.now(), route: 'project', query }]
  say(file, { asks, touch: { hold: true, at: Date.now() } })
  fs.writeFileSync(path.join(f.dir, 'index.html'), LONG.replace('新烘的豆子', '周一到家'))
  await delay(3300)
  assert.equal(fs.statSync(file).mtimeMs, mtimeMs)
  const typing = setInterval(() => say(file, { asks, touch: { typing: Date.now(), at: Date.now() } }), 100)
  try {
    await delay(1200)
    assert.equal(fs.statSync(file).mtimeMs, mtimeMs)
  } finally { clearInterval(typing) }
  say(file, { asks })
  await until(() => read(file).answers[key])
  assert.equal(read(file).answers[key].status, 200)
  assert.match(read(file).answers[bundle()].data.html, /周一到家/)
  say(file, {})
  const then = fs.statSync(file).mtimeMs
  await delay(3500)
  assert.equal(fs.statSync(file).mtimeMs, then, 'nothing changed')
  fs.writeFileSync(path.join(f.dir, 'index.html'), LONG.replace('新烘的豆子', '周二到家'))
  await until(() => read(file).answers[bundle()].data.html.includes('周二到家'))
  assert.equal(read(file).answers[key].status, 200, 'a question stays available after asks is cleared')
})

test('large exports are collected in time and a restart never writes the same id again', needsChrome, async t => {
  const f = await fixture(t, 'exports')
  fs.mkdirSync(path.join(f.dir, 'exports'))
  const old = path.join(f.dir, 'exports/保留.png')
  fs.writeFileSync(old, 'original')
  const file = await show(f)
  const { state, dirs } = read(file)
  assert.equal(dirs.exports, path.join(f.dir, 'exports'))
  assert.deepEqual(dirs.taken, ['保留.png'])
  const png = Buffer.concat([Buffer.from(PNG, 'base64'), Buffer.alloc(600_000)]).toString('base64')
  const exportOne = call('large', 'export', { name: '成品', png, targetKey: state.targetKey })
  const ref = call('photo', 'ref', { name: '参考图-abc1', data: PNG, targetKey: state.targetKey })
  const home = call('home', 'ref', { name: '首页-abc2', data: PNG, newDesign: true })
  const collide = call('race', 'export', { name: '保留', png: PNG })
  const calls = [exportOne, ref, home, collide]
  say(file, { calls })
  assert.equal(readPanel(file), readPanel(file), 'unchanged payload is cached')
  await until(() => receipt(f, 'race'), 2300)
  const target = path.join(dirs.exports, '成品.png')
  assert.equal(receipt(f, 'large').answer.data.path, target)
  assert.equal(fs.readFileSync(target).toString('base64'), png)
  assert.equal(fs.readFileSync(old, 'utf8'), 'original')
  assert.equal(receipt(f, 'race').answer.data.path, path.join(dirs.exports, '保留-2.png'))
  assert.equal(fs.readFileSync(path.join(dirs.refs, '参考图-abc1.png')).toString('base64'), PNG)
  assert.equal(fs.readFileSync(path.join(dirs.newRefs, '首页-abc2.png')).toString('base64'), PNG)
  await f.stop()
  const journal = journalOf(f.paths, f.sessionId)
  const interrupted = call('during', 'export', { name: '不能重做', png: PNG })
  fs.writeFileSync(journal, JSON.stringify({ ...JSON.parse(fs.readFileSync(journal)), active: { id: 'during', route: 'export', quiet: true } }))
  say(file, { calls: [...calls, interrupted] })
  await f.start()
  await until(() => read(file).done.during)
  assert.equal(read(file).done.during.answer.data.reason, 'interrupted')
  assert.deepEqual(fs.readdirSync(dirs.exports).sort(), ['保留-2.png', '保留.png', '成品.png'].sort())
})

test('a daemon which is writing for a panel counts as busy, so an upgrade waits for the result', needsChrome, async t => {
  let opened
  const f = await fixture(t, 'busy', { openWindow: () => new Promise(resolve => { opened = resolve }) })
  const file = await show(f)
  await until(() => !f.daemon.host.hasActiveTasks())
  say(file, { calls: [call('slow', 'window.open', {})] })
  await until(() => opened)
  assert.equal(f.daemon.host.hasActiveTasks(), true)
  opened({ mode: 'app' })
  await until(() => receipt(f, 'slow'))
  await until(() => !f.daemon.host.hasActiveTasks())
})

test('untrusted state cannot redirect a session or call actions outside the panel protocol', needsChrome, async t => {
  const f = await fixture(t, 'malicious')
  const file = await show(f)
  const { targetKey } = read(file).state
  const { sessionId } = f.daemon.sessions.open({ workspace: f.dir, sessionId: 'unrelated' })
  const exportBody = { name: '不要写', png: PNG }
  const bad = [call('bad:id', 'export', exportBody), call('__proto__', 'export', exportBody),
    call('no', 'delivery.begin', {}), call('other', 'live.start', {}), call('fake', 'asset.grant', {}),
    // A script of the design could have written these: each starts a program or acts on GitHub.
    call('run', 'renderreply', { id: 'x', run: true }), call('build', 'implcmp', { screen: 'index.html', url: f.dir }), call('impl', 'impl', { screen: 'index.html', url: f.dir }),
    call('exe', 'browser', { path: process.execPath }), call('exe-test', 'browser', { path: process.execPath, test: true }), call('login', 'ghauth', { op: 'start' }), call('submit', 'submit', { path: '/x.zip' }),
    // And these would let others in.
    call('share', 'pubshare', { on: true, screens: [{ key: 'index.html' }] }), call('tool', 'pubshare', { download: true }), call('tool2', 'pubshare', { update: true, download: true }), call('lan', 'phone', { on: true, path: '/' }),
    call('redirect', 'export', { ...exportBody, sessionId }), call('moved', 'export', { ...exportBody, targetKey: 'another-target' })]
  const asks = [...[['pubshare', { peek: 1, on: true }], ['phone', { keep: 1, on: true }]].map(([route, body]) => ({ route, key: answerKey(route, body, true), body, at: Date.now() })),
    { route: 'history', key: bundle(), query: {}, at: Date.now() },
    { route: 'history', key: 'history {}', query: { x: { toString: null } }, at: Date.now() },
    { route: 'export', key: answerKey('export', exportBody, true), body: exportBody, at: Date.now() }]
  const wanted = note('good', '〔选中元素〕h1\n\n  改小  ', { kind: 'fix', targetKey, sourceRev: 3, attachments: [{ label: '标题', kind: 'pick' }], fixNoteIds: ['n1'], sessionId })
  say(file, { calls: bad, asks, sent: [note('bad:id', '坏消息'), note('__proto__', '坏消息'), note('broken', '', { attachments: null }), wanted] })
  assert.deepEqual(readPanel(file).asks, [])
  assert.deepEqual(readPanel(file).calls.map(c => c.id), ['redirect', 'moved'])
  // Stopping and saying no are not.
  const fine = [call('no-run', 'renderreply', { id: 'x', run: false }), call('stop-pub', 'pubshare', { on: false }), call('stop-tool', 'pubshare', { cancel: true }), call('stop-lan', 'phone', { on: false })]
  const before = fs.readFileSync(dataFileOf(file), 'utf8')
  fs.writeFileSync(dataFileOf(file), JSON.stringify({ calls: fine }))
  assert.deepEqual(readPanel(file).calls.map(c => c.id), fine.map(c => c.id))
  fs.writeFileSync(dataFileOf(file), before)
  const { items } = (await f.tool('wait_for_feedback')).structuredContent
  assert.equal(items.length, 1)
  for (const key of ['kind', 'targetKey', 'text', 'sourceRev', 'fixNoteIds', 'attachments']) assert.deepEqual(items[0][key], wanted[key])
  assert.equal(items[0].requestId, 'panel:good')
  assert.equal(items[0].sessionId, f.sessionId)
  await until(() => read(file).done.moved)
  assert.equal(read(file).done.redirect.answer.data.reason, 'session-mismatch')
  assert.equal(read(file).done.moved.answer.data.reason, 'moved')
  assert.equal(fs.existsSync(path.join(f.dir, 'exports/不要写.png')), false)
  assert.match(read(file).answers[bundle()].data.html, /新烘的豆子/)
  fs.writeFileSync(dataFileOf(file), '{"sent":')
  assert.equal(readPanel(file), undefined)
  assert.equal(holdsWords(f.paths, listRecords(f.paths)[0]), true)
})

test('a conversation that takes over a project gets only new messages, even after restart', needsChrome, async t => {
  const f = await fixture(t, 'handover')
  const file = await show(f)
  const older = note('old', '给上一个对话')
  say(file, { sent: [older] })
  const { sessionId } = f.daemon.sessions.open({ workspace: f.dir, sessionId: 'another-session' })
  const tool = async name => (await f.daemon.host.callTool(sessionId, name, {}, { pane: true, owner: 'mcp' })).structuredContent
  assert.equal((await tool('open_studio')).canvasFile, file)
  assert.deepEqual((await f.tool('wait_for_feedback')).structuredContent.items.map(item => item.text), ['给上一个对话'])
  assert.deepEqual(strandedNotes(f.paths, sessionId, { afterMs: 0 }), [])
  await f.stop()
  await f.start()
  assert.equal((await tool('wait_for_feedback')).items.length, 0)
  say(file, { sent: [older, note('new', '给这个对话')] })
  assert.deepEqual((await tool('wait_for_feedback')).items.map(item => item.text), ['给这个对话'])
  await f.stop()
  say(file, { sent: [note('later', '没人接时发的')] })
  assert.deepEqual(strandedNotes(f.paths, sessionId, { afterMs: 0 }), ['panel:later'])
  await f.start()
  await until(() => peekOutbox(f.paths.outboxDir, sessionId).includes('panel:later'))
  assert.deepEqual((await tool('wait_for_feedback')).items.map(item => item.text), ['没人接时发的'])
})

test('projects with one slug have separate owners, uninstall preserves unsent drafts', needsChrome, async t => {
  const f = await fixture(t, 'twins')
  const other = path.join(f.home, 'My-project 1')
  fs.mkdirSync(other)
  assert.equal(projectSlug(other), projectSlug(f.dir))
  const { sessionId } = f.daemon.sessions.open({ workspace: other })
  const open = async () => (await f.daemon.host.callTool(sessionId, 'open_studio', {}, { pane: true, owner: 'mcp' })).structuredContent.canvasFile
  const [first, second] = await Promise.all([show(f, null), open()])
  assert.notEqual(first, second)
  assert.equal(listRecords(f.paths).length, 2)
  say(first, { keep: { heldText: [], unsaved: [] } })
  assert.equal(holdsWords(f.paths, { sessionId: f.sessionId, file: first }), false)
  say(first, { keep: { sysForm: { id: 'a', f: { name: '暖色' }, base: { name: '暖色' } } } })
  assert.equal(holdsWords(f.paths, { sessionId: f.sessionId, file: first }), false, 'opened, and nothing changed')
  for (const keep of [{ heldText: [{ text: '没写进去的字' }] }, { unsaved: [{ route: 'annsave' }] }, { sysForm: { id: 'a', f: { name: '更暖' }, base: { name: '暖色' } } }, { sysForm: { f: { name: '新的' }, base: null } },
    { sysForm: { f: { name: '暖色' }, base: { name: '暖色' }, hexes: { accent: '#a1' } } }, { newDraft: { kind: 'web', base: { mode: 'url', url: 'https://example.com/' } } }]) {
    say(first, { keep })
    assert.equal(holdsWords(f.paths, { sessionId: f.sessionId, file: first }), true)
  }
  say(first, { keep: { drafts: { 'd|note-drafts|fix': { detail: '改到一半' } } } })
  say(second, { keep: { sessionStorage: { ['ds-standalone-drafts:origin:' + sessionId]: JSON.stringify({ design: { text: '没写完' } }) } } })
  assert.deepEqual(removeNativeCanvases(f.paths).map(row => row.kept).sort(), [dataFileOf(first), dataFileOf(second)].sort())
  assert.ok(!fs.existsSync(first) && !fs.existsSync(second))
  await delay(600)
  assert.ok(fs.existsSync(dataFileOf(first)) && fs.existsSync(dataFileOf(second)))
  assert.equal(await open(), second)
})

test('dev server produces a static DOM with CSSOM, live forms, images and a refreshable snapshot', needsChrome, async t => {
  const f = await fixture(t, 'proxy')
  let label = '开发页'
  const server = http.createServer((req, res) => {
    if (req.url.startsWith('/icon.png')) { res.writeHead(200, { 'content-type': 'image/png' }); return res.end(Buffer.from(PNG, 'base64')) }
    if (req.url.startsWith('/site.css')) { res.writeHead(200, { 'content-type': 'text/css' }); return res.end('h1{padding:12px;background-image:url(/icon.png)}') }
    res.writeHead(200, { 'content-type': 'text/html;charset=utf-8' })
    res.end(`<!doctype html><html><head><link rel="stylesheet" href="/site.css"><style id="css"></style></head><body>
      <main><h1 onclick="alert(1)">${label}</h1><input value="old"><img src="/icon.png"><canvas width="10" height="10"></canvas></main>
      <script>document.querySelector('input').value='current'; document.querySelector('#css').sheet.insertRule('main{margin: 13px}')
      const sheet=new CSSStyleSheet(); sheet.replaceSync('h1{font-size: 37px}'); document.adoptedStyleSheets=[sheet]</script></body></html>`)
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => { server.closeAllConnections(); server.close() })
  const file = await show(f, 'http://127.0.0.1:' + server.address().port + '/')
  await until(() => fs.readFileSync(file, 'utf8').includes('const DATA = '))
  const { state, answers } = read(file)
  const key = bundle(state.focus)
  const page = answers[key].data
  assert.equal(page.snapshot, true, JSON.stringify(page).slice(0, 240))
  assert.equal(page.strict, true)
  assert.match(page.html, /<main><h1>开发页<\/h1>/)
  assert.match(page.html, /font-size: 37px/)
  assert.match(page.html, /margin: 13px/)
  assert.match(page.html, /padding: 12px/)
  assert.match(page.html, /value="current"/)
  assert.ok(page.html.match(/data:image\/png/g)?.length >= 3)
  assert.doesNotMatch(page.html, /onclick|<canvas|<script(?! type="ds\/page")|src="\//i)
  label = '开发页更新'
  say(file, { asks: [{ at: Date.now(), route: 'bundle', key, query: { key: state.focus, mode: 'mcp-app', fresh: '1' } }] })
  await until(() => read(file).answers[key].data.at > page.at)
  assert.match(read(file).answers[key].data.html, /开发页更新/)
})

test('a failed shared rule falls back to inline, and local clipboard ids and revisions follow it', needsChrome, async t => {
  const f = await fixture(t, 'clipboard')
  const file = await show(f)
  const { targetKey, rev } = read(file).state
  const key = 'index.html'
  const style = call('css', 'style', {
    targetKey, key, name: 'h1', rule: { href: '', sel: '.gone', n: 0 },
    loc: { tag: 'h1', n: 0, total: 1, cls: [], sig: sigOf(LONG) }, css: { color: '#123456' },
  }, false)
  const base = { targetKey, keys: [key], expectedRev: rev }
  say(file, { calls: [style, call('copy', 'screenop', { ...base, op: 'copy' }),
    call('paste', 'screenop', { ...base, op: 'paste', clipId: 'local:copy' }, false)] })
  await until(() => read(file).done.paste)
  for (const id of ['css', 'copy', 'paste']) assert.equal(receipt(f, id).answer.data.ok, true, JSON.stringify(receipt(f, id).answer.data))
  assert.match(fs.readFileSync(path.join(f.dir, 'index-copy.html'), 'utf8'), /#123456/)
})

test('a slow dev server opens one panel promptly and fills it in when ready', needsChrome, async t => {
  const f = await fixture(t, 'slow')
  let resume
  const gate = new Promise(resolve => { resume = resolve })
  const server = http.createServer(async (_req, res) => {
    await gate
    res.writeHead(200, { 'content-type': 'text/html;charset=utf-8' })
    res.end(LONG)
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => { resume(); server.closeAllConnections(); server.close() })
  await f.tool('preview_page', { target: 'http://127.0.0.1:' + server.address().port + '/' })
  const started = Date.now()
  const file = await show(f, null)
  assert.ok(Date.now() - started < 3500)
  const browser = createBrowser({ home: f.home })
  t.after(() => browser.destroy())
  const timer = setTimeout(resume, 300)
  t.after(() => clearTimeout(timer))
  await openPanel(browser, file, async ui => {
    assert.equal(await ui.design("document.querySelector('h1').textContent"), '新烘的豆子')
    await ui.toast('这是页面当时的样子')
    assert.deepEqual(await ui.problems(), [])
    assert.equal(ui.starts, 1)
  })
  assert.equal(listRecords(f.paths).length, 1)
})

test('an old export never runs in the project’s next conversation, including after restart', needsChrome, async t => {
  const f = await fixture(t, 'old-call')
  const file = await show(f)
  say(file, { calls: [call('once', 'export', { name: '原件', png: PNG })] })
  const { sessionId } = f.daemon.sessions.open({ workspace: f.dir, sessionId: 'new' })
  await f.daemon.host.callTool(sessionId, 'preview_page', { target: 'index.html' }, { pane: true, owner: 'mcp' })
  const open = async () => (await f.daemon.host.callTool(sessionId, 'open_studio', {}, { pane: true, owner: 'mcp' })).structuredContent
  assert.equal((await open()).canvasFile, file)
  await f.stop()
  await f.start()
  assert.equal((await open()).canvasFile, file)
  await until(() => read(file).boot.sessionId === sessionId)
  assert.deepEqual(fs.readdirSync(path.join(f.dir, 'exports')), ['原件.png'])
  assert.equal(read(file).done.once.answer.data.path, undefined)
})
