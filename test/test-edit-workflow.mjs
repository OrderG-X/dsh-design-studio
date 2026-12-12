import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFile, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { createLibrary } from '../lib/works.js'
import { createLibraryRoutes } from '../lib/gallery/routes.js'
import { createHub } from '../lib/serve.js'
import { promisify } from 'node:util'
import { atomicWrite, createTransactions, fingerprint } from '../lib/design-transactions.js'
import { createSessionStore, createTracker, parseTarget } from '../lib/core.js'
import { createHistory } from '../lib/history.js'
import { applyTweaks } from '../lib/tweaks.js'
import { savePages, patchPages, readPages } from '../lib/page-settings.js'
import { packDesign, zipOf } from '../lib/gallery/pack.js'
import { readZip } from '../lib/gallery/zip.js'
import { preparePack, installPack } from '../lib/gallery/use.js'
import { pickedDest, projectFor } from '../lib/handoff.js'

const fixture = t => {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'studio-edit-')))
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }))
  const root = path.join(tmp, 'design')
  fs.mkdirSync(root)
  return { tmp, root, write: (key, bytes) => fs.writeFileSync(path.join(root, key), bytes) }
}
const page = (kind, title) => '<!doctype html><html><head><meta name="dsh-design" content="' + kind + '"><title>' + title + ' · Studio</title></head><body><p>Example</p></body></html>'
const open = async () => ({ origin: 'http://127.0.0.1:46223' })

test('a shared-rule edit and a token edit keep every original when one backup is unreadable', async t => {
  const { tmp, root, write } = fixture(t)
  const css = ':root{--brand:#123456}\n.thing{color:red}'
  const html = '<html><body><p class="thing" style="color:blue">A</p></body></html>'
  write('a.html', html)
  write('tokens.css', css)
  const history = createHistory({ base: path.join(tmp, 'versions') })
  const tk = createTracker({ open, history })
  await tk.setTarget('s', parseTarget(root), { source: 'user' })
  const v = history.snapshot(root) || history.list(root)[0]
  write('tokens.css', css + 'b{}')
  history.snapshot(root)
  write('tokens.css', css)
  assert.ok(history.verifyBackup(root, ['a.html', 'tokens.css']), 'a matching older snapshot is enough')
  const backup = history.fileOf(root, v.n, 'tokens.css')
  fs.writeFileSync(backup, 'broken')
  assert.equal(history.verifyBackup(root, ['a.html', 'tokens.css']), false)
  const before = fs.readFileSync(path.join(root, 'tokens.css'), 'utf8')
  const r = tk.editRule('s', { key: 'a.html', file: path.join(root, 'tokens.css'), sel: '.thing', css: { color: '#abcdef' }, loc: { tag: 'p', n: 0, total: 1, cls: ['thing'] } })
  assert.equal(r.reason, 'backup')
  assert.equal(fs.readFileSync(path.join(root, 'a.html'), 'utf8'), html)
  let preparedFonts = false
  const changeTokens = () => applyTweaks(root, {}, { '--brand': '#888888' }, { beforeWrite: () => { preparedFonts = true } })
  assert.equal(tk.editDir('s', changeTokens, 'slide', root, -1).reason, 'changed')
  assert.equal(tk.editDir('s', changeTokens, 'slide', root).reason, 'backup')
  assert.equal(preparedFonts, false)
  assert.equal(fs.readFileSync(path.join(root, 'tokens.css'), 'utf8'), before)
  fs.renameSync(path.join(root, 'a.html'), path.join(root, 'moved.html'))
  assert.equal(tk.editRule('s', { key: 'a.html', file: path.join(root, 'tokens.css'), sel: '.thing', css: { color: '#ffffff' } }).reason, 'changed')
  assert.equal(fs.readFileSync(path.join(root, 'tokens.css'), 'utf8'), before)
})

test('local ZIP round trip retains validated settings for included pages and device conflicts are detected', t => {
  const { tmp, root, write } = fixture(t)
  const screens = ['a.html', 'b.html']
  const a = { original: { kind: 'app', size: '390x844' }, current: { kind: 'app', size: '393x852' } }
  const b = { original: { kind: 'tablet', size: '820x1180' }, followSource: true }
  const devices = ['390x844', '820x1180']
  write('a.html', page('app 390x844', 'Phone'))
  write('b.html', page('tablet 820x1180', 'Tablet'))
  const doc = { screens: { 'a.html': { ...a, privateDraft: 'secret' }, 'b.html': b, 'missing.html': a }, devices }
  savePages(root, doc)
  assert.throws(() => patchPages(doc, screens, { expectedDevices: ['884x1104'], devices: [] }), /设备组合已更新/)
  assert.deepEqual(patchPages(doc, screens, { expectedDevices: devices, devices: [devices[1]] }).devices, [devices[1]])
  const packed = packDesign(root, { screens })
  assert.ok(packed.ok, JSON.stringify(packed.errors))
  const files = readZip(zipOf(packed)).files
  assert.ok(!files.some(f => f.path === 'page-settings.json'))
  const m = files.find(f => f.path === 'design.json')
  assert.ok(!m.data.includes('secret') && !m.data.includes('missing.html'))
  assert.throws(() => preparePack(files, { localZip: false }))
  const options = { base: tmp, name: 'Imported', trust: 'zip', from: { zip: 'input.zip' } }
  const { dir } = installPack(preparePack(files), options)
  assert.deepEqual(readPages(dir), { screens: { 'a.html': a, 'b.html': b }, devices })
  const legacy = JSON.parse(m.data)
  delete legacy.pageSettings
  const old = installPack(preparePack(files.map(f => f === m ? { ...m, data: Buffer.from(JSON.stringify(legacy)) } : f)), options)
  assert.deepEqual(readPages(old.dir), {})
  assert.match(fs.readFileSync(path.join(old.dir, 'b.html'), 'utf8'), /tablet 820x1180/)
})

test('restoring a renamed page respects whether the user selected its folder or a single file', async t => {
  const { root, write } = fixture(t)
  write('a.html', page('app', 'Old'))
  let saved
  const store = { load: () => saved, save: value => { saved = structuredClone(value) } }
  const tracker = createTracker({ open, store })
  const old = path.join(root, 'a.html')
  await tracker.setTarget('folder', parseTarget(root), { source: 'user' })
  await tracker.setTarget('file', parseTarget(old), { source: 'user' })
  fs.renameSync(old, path.join(root, 'renamed.html'))
  const next = createTracker({ open, store })
  next.snapshot('folder')
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(next.snapshot('folder').target.file, path.join(root, 'renamed.html'))
  assert.equal(next.snapshot('file').target, null)
  assert.equal(next.snapshot('file').missingTarget, old)
  assert.equal(saved.file.target.file, old)
})

test('observable progress and a completed text question are distinct from a question card', () => {
  let clock = 1000000
  const tk = createTracker({ open, now: () => clock })
  const emit = (type, data = {}) => tk.observe('s', { type, time: clock, data })
  emit('turn/start')
  clock += 31000
  assert.equal(tk.snapshot('s').progressAt, 1000000)
  emit('assistant/message', { message: { content: [{ type: 'text', text: '你想用蓝色吗？' }] } })
  assert.equal(tk.snapshot('s').progressAt, clock)
  emit('turn/end', { reason: { kind: 'completed' } })
  assert.equal(tk.snapshot('s').textQuestion, true)
  assert.equal(tk.snapshot('s').asking, false)
  emit('turn/start')
  assert.equal(tk.snapshot('s').textQuestion, false)
})

test('a handoff destination whose parent is now a file is replaced by a usable folder', t => {
  const { tmp, root } = fixture(t)
  const gone = path.join(tmp, 'now-a-file')
  fs.mkdirSync(gone)
  assert.equal(projectFor(gone).destExists, true)
  fs.rmdirSync(gone)
  assert.equal(projectFor(gone).destExists, false)
  fs.writeFileSync(gone, 'content')
  assert.equal(pickedDest(path.join(gone, 'child'), root).dest, path.join(tmp, 'design-app'))
  assert.equal(pickedDest(path.join(tmp, 'new-code'), root).dest, path.join(tmp, 'new-code'))
})

test('file, sibling and directory have independent identities, settings, pages and histories', async t => {
  const { tmp, root, write } = fixture(t)
  write('a.html', '<meta name="dsh-design" content="app 390x844"><link rel="stylesheet" href="a.css"><img src="a.svg"><a href="b.html">A</a>')
  write('b.html', page('web 1280x800', 'B'))
  write('a.css', 'body{color:red}')
  write('a.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>')
  let data
  const store = { load: () => data, save: value => { data = structuredClone(value) } }
  const history = createHistory({ base: path.join(tmp, 'versions') })
  const opts = { open, history, store, transactionBase: path.join(tmp, 'transactions') }
  const tracker = createTracker(opts)
  await tracker.setTarget('a', parseTarget(path.join(root, 'a.html')), { source: 'user' })
  const a = tracker.snapshot('a')
  assert.equal(a.scope, 'file')
  assert.deepEqual(a.pages, ['a.html'])
  assert.deepEqual(a.writableKeys, ['a.html'])
  assert.equal(a.assetRoot, root)
  assert.equal(fs.existsSync(path.join(root, 'page-settings.json')), false)
  tracker.keepVersion('a', 'A')
  const v1 = tracker.versions('a')[0]
  assert.equal(v1.viewports['a.html'].kind, 'app')
  assert.deepEqual([...history.contents(a.target, history.find(a.target, v1.n, v1.at)).keys()].sort(), ['a.css', 'a.html', 'a.svg'])
  await tracker.setTarget('b', parseTarget(path.join(root, 'b.html')), { source: 'user' })
  await tracker.setTarget('d', parseTarget(root), { source: 'user' })
  assert.equal(new Set(['a', 'b', 'd'].map(id => tracker.snapshot(id).designId)).size, 3)
  assert.deepEqual(tracker.snapshot('d').pages, ['a.html', 'b.html'])
  const directorySettings = fs.readFileSync(path.join(root, 'page-settings.json'), 'utf8')
  await tracker.setTarget('a', parseTarget(path.join(root, 'b.html')), { source: 'tool', kind: 'web' })
  assert.equal(tracker.snapshot('a').designId, a.designId)
  assert.equal(tracker.snapshot('a').focus, 'a.html')
  assert.equal(tracker.editText('a', { key: 'b.html', before: 'Example', after: 'Wrong' }).reason, 'no-screen')
  assert.equal(tracker.editDir('a', () => assert.fail('directory writer ran'), 'shared change', root).reason, 'scope')
  await assert.rejects(tracker.setView('a', { focus: 'b.html' }), /没有这一屏/)
  await assert.rejects(tracker.setView('a', { settings: { target: 'file|' + root, devices: [] } }), /设计已切换/)
  const changed = await tracker.setView('a', { targetKey: a.targetKey, settings: { page: 'a.html', current: { kind: 'web', size: '1200x800' }, devices: [] } })
  assert.equal(changed.change.designId, a.designId)
  assert.equal(fs.readFileSync(path.join(root, 'page-settings.json'), 'utf8'), directorySettings)
  assert.equal(tracker.versions('a')[0].viewports['a.html'].kind, 'web')
  assert.deepEqual(tracker.versions('a')[0].devices, [])
  assert.equal(tracker.versions('a')[1].viewports['a.html'].kind, 'app')
  const rebuilt = createTracker(opts)
  assert.equal((await rebuilt.readySnapshot('a')).pageSettings.screens['a.html'].current.kind, 'web')
  assert.equal((await rebuilt.readySnapshot('b')).pageSettings.devices, undefined)
  const alias = path.join(tmp, 'alias')
  fs.symlinkSync(root, alias, 'dir')
  await rebuilt.setTarget('alias', parseTarget(path.join(alias, 'a.html')), { source: 'user' })
  assert.equal(rebuilt.snapshot('alias').designId, a.designId)
})

test('restore revalidates the inventory, archives owned pages and replays file bytes and focus', async t => {
  const { tmp, root, write } = fixture(t)
  write('a.html', page('app 390x844', 'A'))
  const history = createHistory({ base: path.join(tmp, 'versions') })
  const tracker = createTracker({ open, history, transactionBase: path.join(tmp, 'transactions') })
  await tracker.setTarget('s', parseTarget(root), { source: 'user' })
  const { targetKey } = tracker.snapshot('s')
  tracker.keepVersion('s', 'old')
  const old = tracker.versions('s')[0]
  const version = { targetKey, at: old.at }
  write('a.html', page('app 390x844', 'A changed'))
  write('b.html', page('tablet 820x1180', 'B'))
  write('private.txt', 'keep')
  write('unregistered.html', '<p>other project</p>')
  assert.throws(() => tracker.restoreVersion('s', old.n, { ...version, op: 'plan' }), /unregistered\.html/)
  fs.unlinkSync(path.join(root, 'unregistered.html'))
  tracker.changed(root, ['a.html', 'b.html'])
  await tracker.setView('s', { focus: 'b.html', targetKey })
  await tracker.setView('s', { targetKey, settings: { page: 'b.html', current: { kind: 'web', size: '1200x800' } } })
  const plan = tracker.restoreVersion('s', old.n, { ...version, op: 'plan' })
  assert.deepEqual(plan.archive, ['b.html'])
  assert.deepEqual(plan.overwrite, ['a.html', 'page-settings.json'])
  write('a.html', page('app 390x844', 'Raced edit'))
  assert.throws(() => tracker.restoreVersion('s', old.n, { ...version, planId: plan.planId }), /范围已更新/)
  const approved = tracker.restoreVersion('s', old.n, { ...version, op: 'plan' })
  tracker.observe('s', { type: 'turn/start' })
  assert.throws(() => tracker.restoreVersion('s', old.n, { ...version, planId: approved.planId }), /模型正在写/)
  tracker.observe('s', { type: 'turn/end' })
  const restored = tracker.restoreVersion('s', old.n, { ...version, planId: approved.planId, requestId: 'restore' })
  assert.deepEqual(restored.state.pages, ['a.html'])
  assert.equal(restored.state.focus, 'a.html')
  assert.equal(fs.readFileSync(path.join(root, 'private.txt'), 'utf8'), 'keep')
  assert.equal(fs.existsSync(path.join(root, 'b.html')), false)
  const undo = { targetKey, changeId: restored.change.id, direction: 'undo', requestId: 'undo' }
  const undone = tracker.replay('s', undo)
  assert.equal(undone.state.focus, 'b.html')
  assert.equal(undone.state.pageSettings.screens['b.html'].current.kind, 'web')
  assert.equal(tracker.replay('s', undo).change.id, undone.change.id)
  write('b.html', '<p>external edit</p>')
  assert.equal(tracker.replay('s', { ...undo, direction: 'redo', requestId: 'redo' }).reason, 'changed')
  assert.equal(fs.readFileSync(path.join(root, 'b.html'), 'utf8'), '<p>external edit</p>')
  assert.equal(tracker.restoreVersion('s', old.n, { ...version, planId: approved.planId, requestId: 'restore' }).change.id, restored.change.id)
})

test('screen paste, layout and removing the last group are recoverable', async t => {
  const { tmp, root, write } = fixture(t)
  const source = '<meta name="dsh-design" content="app 390x844"><link rel="stylesheet" href="local.css"><a href="b.html">A</a>'
  write('a.html', source)
  write('b.html', page('web 1200x800', 'B'))
  const history = createHistory({ base: path.join(tmp, 'versions') })
  let data
  const store = { load: () => data, save: value => { data = structuredClone(value) } }
  const opts = { open, history, store, transactionBase: path.join(tmp, 'transactions') }
  const tracker = createTracker(opts)
  await tracker.setTarget('s', parseTarget(root), { source: 'user' })
  const { targetKey } = tracker.snapshot('s')
  const run = (op, fields) => tracker.screenop('s', { targetKey, expectedRev: tracker.snapshot('s').rev, op, ...fields })
  const layout = tracker.layout('s', { targetKey, expectedLayoutRev: 0, requestId: 'layout-1', positions: { 'a.html': { x: 30, y: -20 } } })
  assert.equal(layout.state.layoutRev, 1)
  assert.equal(tracker.layout('s', { targetKey, expectedLayoutRev: 0, positions: {} }).reason, 'changed')
  const copy = run('copy', { keys: ['b.html', 'a.html'] })
  assert.deepEqual(copy.keys, ['a.html', 'b.html'])
  const paste = run('paste', { clipId: copy.clipId, requestId: 'paste-one' })
  assert.deepEqual(paste.newKeys, ['a-copy.html', 'b-copy.html'])
  assert.equal(fs.readFileSync(path.join(root, 'a-copy.html'), 'utf8'), source)
  assert.deepEqual(paste.state.positions['a-copy.html'], { x: 62, y: 12 })
  assert.equal(run('paste', { clipId: copy.clipId, requestId: 'paste-one' }).change.id, paste.change.id)
  const removed = run('remove', { keys: paste.state.pages, requestId: 'remove' })
  assert.deepEqual(removed.state.pages, [])
  assert.equal(removed.state.designId, targetKey)
  const reopened = createTracker(opts)
  assert.deepEqual((await reopened.readySnapshot('s')).pages, [])
  assert.equal(reopened.replay('s', { targetKey, changeId: removed.change.id, direction: 'undo', requestId: 'revive' }).state.pages.length, 4)
  assert.deepEqual(reopened.snapshot('s').positions['a.html'], { x: 30, y: -20 })
})

test('unread changes persist and only a matching successful tool result advances the cursor', async t => {
  const { tmp, root, write } = fixture(t)
  write('a.html', '<p>Hello</p>')
  write('b.html', '<p>Hello</p>')
  const history = createHistory({ base: path.join(tmp, 'versions') })
  const opts = { open, history, transactionBase: path.join(tmp, 'transactions') }
  const one = createTracker(opts)
  const a = parseTarget(path.join(root, 'a.html'))
  const b = parseTarget(path.join(root, 'b.html'))
  await one.setTarget('first', a, { source: 'user' })
  assert.ok(one.editText('first', { before: 'Hello', after: 'Saved' }).change)
  const two = createTracker(opts)
  await two.setTarget('second', b, { source: 'user' })
  assert.deepEqual(two.unreadEdits('second'), [])
  await two.setTarget('second', a, { source: 'user' })
  const { targetKey } = two.snapshot('second')
  const read = two.readChanges('second', { targetKey })
  assert.equal(read.files['a.html'].text, '<p>Saved</p>')
  const emit = (type, data) => two.observe('second', { type, data })
  const toolCall = callId => emit('tool/call', { callId, name: 'read_design_changes', arguments: { targetKey } })
  const toolResult = (callId, isError, receipt = read.receipt) => emit('tool/result', { callId, message: { isError, content: [{ type: 'text', text: JSON.stringify({ receipt }) }] } })
  toolResult('unrelated', false)
  toolCall('failed')
  toolResult('failed', true)
  assert.equal(two.unreadEdits('second').length, 1)
  assert.ok(two.editText('second', { before: 'Saved', after: 'Later' }).change)
  toolCall('ack')
  toolResult('ack', false)
  assert.deepEqual(two.unreadEdits('second').map(e => e.seq), [2])
  assert.deepEqual(one.unreadEdits('first').map(e => e.seq), [1, 2])
  const three = createTracker(opts)
  await three.setTarget('second', a, { source: 'user' })
  assert.deepEqual(three.unreadEdits('second').map(e => e.seq), [2])
})

test('a failed multi-file write rolls back byte-for-byte and a restarted tracker recovers a journal', async t => {
  const { tmp, root, write } = fixture(t)
  const oldA = page('app 390x844', 'A')
  const oldB = page('app 390x844', 'B')
  write('a.html', oldA)
  write('b.html', oldB)
  const base = path.join(tmp, 'versions')
  const transactionBase = path.join(tmp, 'transactions')
  const history = createHistory({ base })
  const options = { open, history, transactionBase }
  const source = createTracker({ ...options, transactionWrite: () => { throw Error('injected write failure') } })
  await source.setTarget('s', parseTarget(root), { source: 'user' })
  source.keepVersion('s', 'before')
  const snap = source.snapshot('s')
  const old = source.versions('s')[0]
  const changedA = page('app 390x844', 'A edited')
  const changedB = page('app 390x844', 'B edited')
  write('a.html', changedA)
  write('b.html', changedB)
  const args = { targetKey: snap.targetKey, at: old.at }
  const plan = source.restoreVersion('s', old.n, { ...args, op: 'plan' })
  assert.throws(() => source.restoreVersion('s', old.n, { ...args, planId: plan.planId }), /injected/)
  assert.equal(source.snapshot('s').rev, snap.rev)
  assert.deepEqual(source.unreadEdits('s'), [])
  assert.equal(fs.readFileSync(path.join(root, 'a.html'), 'utf8'), changedA)
  const transactionFile = new URL('../lib/design-transactions.js', import.meta.url).href
  const program = [
    'import { createTransactions, atomicWrite } from ' + JSON.stringify(transactionFile),
    'const [base,root,designId] = process.argv.slice(1)',
    'let count = 0',
    'const tx = createTransactions({base, write(file,data,mode) { atomicWrite(file,data,mode); if (++count === 1) process.exit(43) }})',
    'tx.update({root,designId,scope:"directory"}, {kind:"dir",rev:0,writes:new Map([["a.html","partial write"],["b.html","should not be written"]])})',
  ].join('\n')
  const interrupted = spawnSync(process.execPath, ['--input-type=module', '-e', program, transactionBase, root, snap.designId])
  assert.equal(interrupted.status, 43, interrupted.stderr.toString())
  assert.equal(fs.readFileSync(path.join(root, 'a.html'), 'utf8'), 'partial write')
  const reopened = createTracker(options)
  await reopened.setTarget('s', parseTarget(root), { source: 'user' })
  assert.equal(fs.readFileSync(path.join(root, 'a.html'), 'utf8'), changedA)
  assert.equal(fs.readFileSync(path.join(root, 'b.html'), 'utf8'), changedB)
  assert.deepEqual(reopened.unreadEdits('s'), [])
  assert.equal(fs.existsSync(path.join(transactionBase, snap.designId, 'pending.json')), false)

  let writes = 0
  const later = createTracker({ ...options, transactionWrite(file, contents, mode) {
    if (++writes === 2) throw Error('second file failed')
    atomicWrite(file, contents, mode)
  } })
  await later.setTarget('s', parseTarget(root), { source: 'user' })
  const redo = later.restoreVersion('s', old.n, { ...args, op: 'plan' })
  assert.throws(() => later.restoreVersion('s', old.n, { ...args, planId: redo.planId }), /second file failed/)
  assert.equal(fs.readFileSync(path.join(root, 'a.html'), 'utf8'), changedA)
  assert.equal(fs.readFileSync(path.join(root, 'b.html'), 'utf8'), changedB)
})

test('relocated directory keeps verified history, security records, working sessions and ZIP versions', async t => {
  const { tmp, root, write } = fixture(t)
  const original = page('app 390x844', 'Original')
  write('a.html', original)
  const history = createHistory({ base: path.join(tmp, 'versions'), findDesign: folder => library.get(folder)?.designId })
  const libDir = path.join(tmp, 'library')
  const beforeMove = (work, target) => history.validateMove(work, target, work.scope)
  let library = createLibrary({ dir: libDir, beforeMove: (work, target) => beforeMove({ ...work, root: work.dir }, target) })
  const work = library.put(root, { trust: 'zip', kind: 'system', hashes: { a: 'f'.repeat(64) }, pinned: true })
  let data
  const store = { load: () => data, save: value => { data = structuredClone(value); library.sync(value) } }
  const opts = { open, store, history, resolveDesign: (...args) => library.resolveTarget(...args), transactionBase: path.join(tmp, 'transactions') }
  let tracker = createTracker(opts)
  await tracker.setTarget('work', parseTarget(root), { source: 'user' })
  const snap = tracker.snapshot('work')
  await tracker.setView('work', { targetKey: snap.targetKey, settings: { page: 'a.html', current: { kind: 'app', size: '402x874' }, devices: [] } })
  const before = tracker.versions('work')[0]
  const update = tracker.editText('work', { before: 'Example', after: 'Changed' })
  assert.ok(update.change)
  const backup = history.fileOf(snap.target, before.n, 'a.html')
  const moved = path.join(tmp, 'moved')
  fs.renameSync(root, moved)
  fs.writeFileSync(backup, 'corrupt')
  assert.throws(() => library.move(root, moved), /文件不全/)
  assert.equal(library.get(root).designId, work.designId)
  fs.writeFileSync(backup, original)
  const accepted = library.move(root, moved)
  await tracker.relocate(accepted, root)
  assert.equal(accepted.workId, work.workId)
  assert.equal(tracker.snapshot('work').target.root, moved)
  assert.equal(tracker.snapshot('work').designId, snap.designId)
  assert.equal(library.strictVersions(moved), true)
  assert.equal(library.list().length, 1)
  assert.equal(history.fileOf(moved, before.n, 'a.html'), backup)
  library = createLibrary({ dir: libDir })
  tracker = createTracker(opts)
  await tracker.readySnapshot('work')
  assert.equal(tracker.versions('work').find(v => v.n === before.n).viewports['a.html'].w, 402)
  assert.equal(tracker.unreadEdits('work').length, 2)
  const roads = createLibraryRoutes({ tracker, library, history, admit: () => true, readBody: req => req.body,
    json: (res, code, value) => Object.assign(res, { code, value }), inspiration: {}, studio: {}, open, storeLoad: store.load,
    downloads: path.join(tmp, 'downloads'), exported: new Set() })
  const zipRequest = { session: 'work', targetKey: snap.targetKey, n: before.n, at: before.at, dir: moved }
  const res = {}
  await roads.pack({ method: 'POST', body: zipRequest }, res)
  assert.equal(res.code, 200, JSON.stringify(res.value))
  assert.equal(res.value.ok, true, JSON.stringify(res.value))
  const zip = readZip(fs.readFileSync(res.value.path)).files
  assert.match(zip.find(file => file.path === 'a.html').data.toString(), /Example/)
  assert.deepEqual(JSON.parse(zip.find(file => file.path === 'design.json').data).pageSettings.devices, [])
  assert.equal(JSON.parse(zip.find(file => file.path === 'design.json').data).pageSettings.screens['a.html'].current.size, '402x874')
  const bad = {}
  fs.writeFileSync(backup, 'corrupt again')
  await roads.pack({ method: 'POST', body: zipRequest }, bad)
  assert.equal(bad.value.error, 'backup')
  assert.match(bad.value.msg, /a\.html/)
  assert.equal(fs.readdirSync(path.join(tmp, 'downloads')).length, 1)
  assert.equal(tracker.replay('work', { targetKey: snap.targetKey, changeId: update.change.id, direction: 'undo' }).ok, true)
  assert.equal(fs.readFileSync(path.join(moved, 'a.html'), 'utf8'), original)
})

test('a historical zip keeps all .htm screens, links and viewport settings through import', async t => {
  const { tmp, root, write } = fixture(t)
  const pages = ['index.html', 'detail.htm', 'next.HTM', 'more.HTML']
  write('index.html', page('app', 'Home').replace('Example', '<a href="./detail.htm?item=1#price">detail.htm</a>'))
  write('detail.htm', page('app', 'Detail').replace('Example', '<span id="price" data-href="next.HTM">Archived</span>'))
  write('next.HTM', page('app', 'Next').replace('Example', '<a href="more.HTML">more</a>'))
  write('more.HTML', page('app', 'Last'))
  const history = createHistory({ base: path.join(tmp, 'versions') })
  const tracker = createTracker({ open, history, transactionBase: path.join(tmp, 'transactions') })
  await tracker.setTarget('s', parseTarget(root), { source: 'user' })
  const snap = tracker.snapshot('s')
  const settings = { screens: { 'detail.htm': { original: { kind: 'app', size: '390x844' } } } }
  const version = history.take(snap.target, '', true, '', { scope: 'directory', pages, owned: pages, settings })
  write('detail.htm', '<p>Live</p>')
  const downloads = path.join(tmp, 'downloads')
  const routes = createLibraryRoutes({ tracker, history, library: createLibrary({ dir: path.join(tmp, 'library') }),
    admit: () => true, readBody: req => req.body, json: (res, code, value) => Object.assign(res, { code, value }),
    downloads, exported: new Set() })
  const request = { method: 'POST', body: { session: 's', targetKey: snap.targetKey, n: version.n, at: version.at } }
  const res = {}
  await routes.pack(request, res)
  assert.equal(res.value.ok, true, JSON.stringify(res.value))
  assert.equal(res.value.screens, 4)
  const pack = preparePack(readZip(fs.readFileSync(res.value.path)).files)
  assert.deepEqual(pack.screens, ['index.html', 'detail.html', 'next.html', 'more.html'])
  const body = key => pack.files.find(f => f.path === key).data.toString()
  assert.match(body('index.html'), /href="\.\/detail\.html\?item=1#price">detail\.htm</)
  assert.match(body('detail.html'), /data-href="next\.html">Archived/)
  assert.match(body('next.html'), /href="more\.html"/)
  assert.deepEqual(pack.manifest.pageSettings.screens['detail.html'], settings.screens['detail.htm'])
  assert.equal(fs.readFileSync(path.join(root, 'detail.htm'), 'utf8'), '<p>Live</p>')

  // 旧索引可能声明了一屏，却没有对应的文件键。当前目录里有同名页面也不能代替。
  const index = path.join(history.dirOf(snap.target), 'index.json')
  const rows = JSON.parse(fs.readFileSync(index))
  delete rows.at(-1).files['detail.htm']
  fs.writeFileSync(index, JSON.stringify(rows))
  const bad = {}
  await routes.pack(request, bad)
  assert.equal(bad.value.ok, false)
  assert.ok(bad.value.errors.some(e => e.code === 'screenMissing' && e.x === 'detail.htm'))
  assert.equal(fs.readdirSync(downloads).length, 1)
})

test('ZIP keeps same-stem .html and .htm/.HTML distinct, rewrites data-to/iframe src, and refuses missing screens', t => {
  const { root, write } = fixture(t)
  write('detail.html', page('web', 'First').replace('Example', '<a href="detail.htm">Next</a><button data-to="detail.htm">Go</button>'))
  write('detail.htm', page('web', 'Next'))
  const screens = ['detail.html', 'detail.htm']
  const pack = packDesign(root, { screens })
  assert.ok(pack.ok, JSON.stringify(pack.errors))
  const imported = preparePack(readZip(zipOf(pack)).files)
  assert.deepEqual(imported.screens, ['detail.html', 'detail-2.html'])
  const firstHtml = imported.files.find(f => f.path === 'detail.html').data.toString()
  assert.match(firstHtml, /href="detail-2.html"/)
  assert.match(firstHtml, /data-to="detail-2.html"/)
  // 同名大小写 .html 与 .HTML（如归档/Linux 来源）打包时顺延去重，不触发 dup
  const upperArchived = new Map([
    ['foo.html', Buffer.from(page('web', 'Lower').replace('Example', '<a href="foo.HTML">Upper</a>'))],
    ['foo.HTML', Buffer.from(page('web', 'Upper'))],
  ])
  const upperPack = packDesign(root, { screens: ['foo.html', 'foo.HTML'], archived: upperArchived })
  assert.ok(upperPack.ok, JSON.stringify(upperPack.errors))
  const upperImported = preparePack(readZip(zipOf(upperPack)).files)
  assert.deepEqual(upperImported.screens, ['foo.html', 'foo-2.html'])
  assert.match(upperImported.files.find(f => f.path === 'foo.html').data.toString(), /href="foo-2.html"/)
  // iframe 虽然本身被安全策略拦截，改名步骤仍同步改写 src 属性不留旧 .htm
  const withIframe = packDesign(root, {
    screens: ['index.htm', 'sub.htm'],
    archived: new Map([
      ['index.htm', Buffer.from(page('web', 'I').replace('Example', '<iframe src="sub.htm"></iframe>'))],
      ['sub.htm', Buffer.from(page('web', 'S'))],
    ]),
  })
  assert.match(withIframe.files.find(f => f.path === 'index.html').data.toString(), /src="sub\.html"/)
  const broken = packDesign(root, { screens, dependencies: {
    'detail.html': path.join(root, 'detail.html'), 'detail.htm': path.join(root, 'unreadable'),
  } })
  assert.equal(broken.ok, false)
  assert.ok(broken.errors.some(e => e.code === 'screenMissing' && e.x === 'detail.htm'))
  assert.throws(() => zipOf(broken), /detail\.htm/)
})

test('the single-file preview serves relative assets while denying other pages and directories', async t => {
  const { tmp, root, write } = fixture(t)
  write('a.html', '<link rel="stylesheet" href="a.css"><p>open</p><a href="b.html">link</a>')
  write('b.html', '<p>other</p>')
  write('a.css', 'p{color:red}')
  fs.mkdirSync(path.join(root, 'other'))
  write('other/index.html', '<p>nested page</p>')
  const history = createHistory({ base: path.join(tmp, 'versions') })
  const hub = createHub({ history })
  t.after(() => hub.closeAll())
  const tracker = createTracker({ open: target => hub.open(target), history })
  await tracker.setTarget('a', parseTarget(path.join(root, 'a.html')), { source: 'user' })
  tracker.keepVersion('a', 'initial')
  const { origin } = tracker.snapshot('a')
  const pageAt = async url => fetch(origin + url)
  assert.equal((await pageAt('/a.html')).status, 200)
  assert.equal(await (await pageAt('/a.css')).text(), 'p{color:red}')
  assert.equal((await pageAt('/b.html')).status, 404)
  assert.equal((await pageAt('/other/')).status, 404)
  assert.equal((await pageAt('/__dsh_design__/v/1/b.html')).status, 404)
  assert.equal(await (await pageAt('/__dsh_design__/v/1/a.css')).text(), 'p{color:red}')
})

test('preview_page reports the pinned file and leaves its devices alone', async t => {
  const { previewTool, studio } = await import('../lib/index.js')
  const { root, write } = fixture(t)
  for (const k of ['a', 'b']) write(k + '.html', page('app', k))
  const tracker = createTracker({ open })
  await tracker.setTarget('s', parseTarget(path.join(root, 'a.html')), { source: 'user' })
  const previous = studio.tracker
  studio.tracker = tracker
  t.after(() => { studio.tracker = previous })
  const reply = await previewTool.execute({ target: path.join(root, 'b.html'), devices: ['390x844'] }, { agent: { session: { id: 's' } } })
  assert.equal(tracker.snapshot('s').pageSettings.devices, undefined)
  assert.match(reply.url, /a\.html$/)
  assert.match(reply.text, /a\.html/)
  assert.match(reply.text, /打开 HTML.*b\.html/s)
  assert.match(reply.text, /没有切换到.*b\.html/)
  assert.match(reply.text, /左上.*a\.html.*更多.*打开 HTML….*打开设计文件夹/s)
  const folder = await previewTool.execute({ target: root }, { agent: {session:{id:'s'}} })
  assert.match(folder.text, /没有切换到.*更多.*打开设计文件夹/s)
  const hit = await previewTool.execute({ target: path.join(root, 'a.html'), devices: ['390x844'] }, { agent: { session: { id: 's' } } })
  assert.match(hit.text, /这个文件一改就自动刷新/)
  assert.deepEqual(tracker.snapshot('s').pageSettings.devices, ['390x844'])
})

test('folder restore follows archived dependencies and preserves unowned files through undo', async t => {
  const { tmp, root, write } = fixture(t)
  write('a.html', '<link rel="stylesheet" href="site.css"><!-- <link rel="stylesheet" href="other.css"> --><script>const example=\'<img src="other.css">\'</script><p>A</p>')
  write('site.css', '@import "theme.css"; /* url(other.css) */body{color:red;background:url(missing.png)}')
  write('theme.css', 'p{color:red}')
  write('other.css', '/* private old */')
  const history = createHistory({ base: path.join(tmp, 'versions') })
  const old = history.snapshot(root)
  write('a.html', '<p>A2</p>')
  write('site.css', 'body{color:blue}')
  write('theme.css', 'p{color:blue}')
  write('other.css', '/* private current */')
  const tracker = createTracker({ open, history })
  await tracker.setTarget('s', parseTarget(root), { source: 'user' })
  const { targetKey } = tracker.snapshot('s')
  const plan = tracker.restoreVersion('s', old.n, { targetKey, at: old.at, op: 'plan' })
  assert.deepEqual(plan.overwrite.sort(), ['a.html', 'site.css', 'theme.css'])
  assert.deepEqual(plan.missing, ['missing.png'])
  assert.deepEqual(plan.skipped, ['other.css'])
  const restored = tracker.restoreVersion('s', old.n, { targetKey, at: old.at, planId: plan.planId })
  assert.equal(restored.restored, 3)
  assert.deepEqual(restored.missing, ['missing.png'])
  assert.deepEqual(restored.skipped, ['other.css'])
  assert.equal(fs.readFileSync(path.join(root,'theme.css'),'utf8'), 'p{color:red}')
  assert.equal(fs.readFileSync(path.join(root,'other.css'),'utf8'), '/* private current */')
  assert.ok(tracker.replay('s', { targetKey, changeId: restored.change.id, direction:'undo' }).ok)
  assert.equal(fs.readFileSync(path.join(root,'theme.css'),'utf8'), 'p{color:blue}')
})

test('legacy folder scope follows the saved order or the entry in directory history', async t => {
  const { tmp, root, write } = fixture(t)
  write('a.html', page('web', 'A'))
  const target = { kind:'file', root, file:path.join(root,'a.html') }
  const history = createHistory({ base:path.join(tmp,'versions') })
  history.snapshot(root)
  const tagged = { ...target, scope: 'file', designId: 'file-0123456789abcdef' }
  let records = {
    one: { target, source: 'tool', order: ['a.html'] },
    two: { target, source: 'user', order: ['b.html', 'a.html'] },
    wrong: { target: tagged, source: 'tool', order: ['a.html'] },
    single: { target: tagged, source: 'user', order: ['a.html'] },
  }
  const opts = { open, history, store: { load: () => structuredClone(records), save: value => { records = structuredClone(value) } } }
  const tracker = createTracker(opts)
  assert.equal((await tracker.readySnapshot('one')).scope, 'directory')
  assert.equal(tracker.versions('one').length, 1)
  write('b.html', page('app', 'B'))
  const two = await tracker.readySnapshot('two')
  assert.deepEqual(two.screens.map(s=>s.key), ['b.html','a.html'])
  assert.equal(two.focus,'a.html')
  const wrong = await tracker.readySnapshot('wrong')
  assert.equal(wrong.scope, 'directory')
  assert.notEqual(wrong.designId, tagged.designId)
  assert.equal((await createTracker(opts).readySnapshot('wrong')).designId, wrong.designId)
  const single = await tracker.readySnapshot('single')
  assert.equal(single.scope, 'file')
  assert.equal(single.designId, tagged.designId)
  await tracker.setTarget('explicit',parseTarget(target.file),{source:'user'})
  assert.equal(tracker.snapshot('explicit').scope,'file')
})

async function editableSet(t) {
  const { tmp, root, write } = fixture(t)
  for (const name of ['a','b','c']) write(name+'.html',page('app',name))
  const tracker = createTracker({open,history:createHistory({base:path.join(tmp,'versions')})})
  await tracker.setTarget('s',parseTarget(root),{source:'user',order:['b.html','c.html','a.html']})
  const state = tracker.snapshot('s')
  const remove = () => tracker.screenop('s',{op:'remove',keys:['b.html'],expectedRev:state.rev,targetKey:state.targetKey})
  const replay = (change,direction) => tracker.replay('s',{changeId:change.id,targetKey:state.targetKey,direction})
  return { tracker, state, root, remove, replay }
}

test('undoing the first removal restores the displayed order and the archived order',async t => {
  const { tracker, state, remove, replay } = await editableSet(t)
  const restored = replay(remove().change,'undo')
  assert.deepEqual(restored.state.screens,state.screens)
  assert.deepEqual(tracker.versions('s')[0].screens,state.screens.map(s=>s.key))
})

test('undoing the first paste or version restore uses the full prior page order', async t => {
  for (const operation of ['paste', 'restore']) {
    const { tracker, state, root, replay } = await editableSet(t)
    const { targetKey, rev } = state
    let change
    let before = state.screens.map(sc => sc.key)
    if (operation === 'paste') {
      const { clipId } = tracker.screenop('s', { op: 'copy', keys: ['c.html'], targetKey, expectedRev: rev })
      change = tracker.screenop('s', { op: 'paste', clipId, targetKey, expectedRev: rev }).change
    } else {
      tracker.keepVersion('s', 'old')
      const old = tracker.versions('s')[0]
      fs.writeFileSync(path.join(root, 'd.html'), page('app', 'D'))
      tracker.changed(root, ['d.html'])
      before = tracker.snapshot('s').screens.map(sc => sc.key)
      const plan = tracker.restoreVersion('s', old.n, { targetKey, at: old.at, op: 'plan' })
      change = tracker.restoreVersion('s', old.n, { targetKey, at: old.at, planId: plan.planId }).change
    }
    assert.deepEqual(replay(change, 'undo').state.screens.map(sc => sc.key), before, operation)
  }
})

test('an empty stored order is rebased when new pages arrive after the last removal', async t => {
  const { tracker, state, root, replay } = await editableSet(t)
  const { targetKey } = state
  const remove = keys => tracker.screenop('s', { op:'remove', keys, targetKey, expectedRev:tracker.snapshot('s').rev })
  assert.ok(remove(state.pages).ok)
  for (const key of ['first.html', 'second.html']) fs.writeFileSync(path.join(root, key), page('app', key))
  tracker.changed(root, ['first.html', 'second.html'])
  const before = tracker.snapshot('s').screens.map(sc => sc.key)
  const restored = replay(remove([before[0]]).change, 'undo')
  assert.deepEqual(restored.state.screens.map(sc => sc.key), before)
})

test('edit notice reports replay direction and the saved page settings',async t => {
  const { editsNotice } = await import('../lib/edits.js')
  const { tracker,state,replay } = await editableSet(t)
  const { change } = await tracker.setView('s',{targetKey:state.targetKey,settings:{page:'a.html',current:{kind:'web',size:'1200x800'},devices:['390x844']}})
  replay(change,'undo'); replay(change,'redo')
  assert.match(editsNotice(tracker.unreadEdits('s'), 'en').text,/Undid Page settings/)
  const notice = editsNotice(tracker.unreadEdits('s')).text
  for (const match of [/a\.html.*1200.*800/,/390.*844/,/撤销了.*页面设置/,/重做了.*页面设置/]) assert.match(notice,match)
})

test('version previews return their own display settings',async t => {
  const {tracker,state} = await editableSet(t)
  for (const dark of [true,false]) await tracker.setView('s',{targetKey:state.targetKey,display:{dark,fit:!dark}})
  assert.deepEqual(tracker.versions('s').slice(0,2).map(v=>v.display),[{dark:false,fit:true},{dark:true,fit:false}])
})

test('replayed versions identify undo and redo separately',async t => {
  const {tracker,remove,replay} = await editableSet(t)
  const {change} = remove()
  replay(change,'undo'); replay(change,'redo')
  const names=tracker.versions('s').slice(0,3).map(v=>v.label)
  assert.match(names[0],/重做.*移除屏幕/)
  assert.match(names[1],/撤销.*移除屏幕/)
  assert.doesNotMatch(names[2],/撤销|重做/)
})

const runNode = promisify(execFile)
const transactionModule = new URL('../lib/design-transactions.js', import.meta.url).href
const coreModule = new URL('../lib/core.js', import.meta.url).href

// Rendezvous on disk so the second process enters while the first holds the lock.
async function overlappingSaves(root, program) {
  const script = `
    import fs from 'node:fs'
    import path from 'node:path'
    import { createTransactions, atomicWrite, fingerprint } from ${JSON.stringify(transactionModule)}
    import { createSessionStore } from ${JSON.stringify(coreModule)}
    import { identifyTarget } from ${JSON.stringify(new URL('../lib/design-scope.js', import.meta.url).href)}
    const [root, role] = process.argv.slice(1)
    const base = path.join(root, 'transactions')
    const sleep = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
    function meet(me, other) {
      fs.writeFileSync(path.join(root, me), '')
      const end = Date.now() + 8000
      while (!fs.existsSync(path.join(root, other))) {
        if (Date.now() >= end) throw Error('Second writer did not reach the rendezvous')
        sleep(5)
      }
    }
    if (role === 'b') meet('b-started', 'a-writing')
    ${program}
  `
  await Promise.all(['a', 'b'].map(role => runNode(process.execPath, ['--input-type=module', '-e', script, root, role], { timeout: 15000 })))
}

test('two processes recover and commit different pages without rolling back a live writer', async t => {
  const { root, write } = fixture(t)
  write('a.html', 'first')
  write('b.html', 'second')
  await overlappingSaves(root, `
    const tx = createTransactions({ base, write(file, data, mode) {
      atomicWrite(file, data, mode)
      if (role === 'a') {
        fs.utimesSync(path.join(base, 'shared', 'write.lock'), new Date(0), new Date(0))
        meet('a-writing', 'b-started')
        sleep(200)
      }
    } })
    const target = { root, designId: 'shared', scope: 'directory' }
    tx.recover(target)
    tx.update(target, { kind: 'text', rev: 0, writes: new Map([[role + '.html', role]]), requestId: role })
  `)
  for (const role of ['a', 'b']) assert.equal(fs.readFileSync(path.join(root, role + '.html'), 'utf8'), role)
  const dir = path.join(root, 'transactions', 'shared')
  const state = JSON.parse(fs.readFileSync(path.join(dir, 'state.json')))
  assert.deepEqual(state.edits.map(edit => edit.files), [['a.html'], ['b.html']])
  assert.deepEqual(state.edits.map(edit => edit.seq), [1, 2])
  assert.equal(Object.keys(state.requests).length, 2)
  assert.equal(fs.existsSync(path.join(dir, 'pending.json')), false)
  assert.equal(fs.existsSync(path.join(dir, 'write.lock')), false)
})

test('direct and folder handles serialize writes to the same Index.html across processes', async t => {
  const { root, write } = fixture(t)
  write('Index.html', 'original')
  await overlappingSaves(root, `
    const alias = path.join(path.dirname(root), path.basename(root).toUpperCase())
    const selected = role === 'b' && fs.existsSync(alias) ? alias : root
    const target = identifyTarget({ kind: 'file', root: selected, file: path.join(selected, 'Index.html'), directory: role === 'b' })
    const atLock = path.join(root, 'b-at-lock-or-done')
    if (role === 'b') {
      const open = fs.openSync
      fs.openSync = (file, flags, ...args) => {
        try { return open(file, flags, ...args) } catch (e) {
          if (flags === 'wx' && e.code === 'EEXIST') fs.writeFileSync(atLock, '')
          throw e
        }
      }
    }
    const tx = createTransactions({ base, write(file, bytes, mode) {
      if (role === 'a') meet('a-writing', 'b-at-lock-or-done')
      atomicWrite(file, bytes, mode)
    } })
    let outcome = 'saved'
    try {
      tx.update(target, { kind: 'text', rev: 0, writes: new Map([['Index.html', role]]),
        expected: new Map([['Index.html', fingerprint('original')]]) })
    } catch (e) { outcome = e.code || e.message }
    if (role === 'b') fs.writeFileSync(atLock, '')
    fs.writeFileSync(path.join(root, role + '-result'), outcome)
  `)
  const read = key => fs.readFileSync(path.join(root, key), 'utf8')
  assert.equal(read('a-result'), 'saved')
  assert.equal(read('b-result'), 'changed')
  assert.equal(read('Index.html'), 'a')
})

test('a cold Windows PID probe can reclaim a reused PID after PowerShell takes over a second', async t => {
  const { root } = fixture(t)
  // Isolate the platform and process mocks from the rest of the test runner.
  await runNode(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict'
    import fs from 'node:fs'
    import childProcess from 'node:child_process'
    import { syncBuiltinESMExports } from 'node:module'
    import { withFileLock } from ${JSON.stringify(transactionModule)}
    const lock = process.argv[1]
    fs.writeFileSync(lock, JSON.stringify({ pid: process.ppid, fd: 4, at: 1 }))
    fs.utimesSync(lock, new Date(0), new Date(0))
    Object.defineProperty(process, 'platform', { value: 'win32' })
    let probes = 0
    childProcess.execFileSync = (command, args, options) => {
      assert.equal(command, 'powershell.exe')
      probes++
      if (options.timeout < 2000) throw Error('cold start timeout')
      return String(Date.now())
    }
    syncBuiltinESMExports()
    assert.equal(withFileLock(lock, () => 'acquired', Date.now() + 250), 'acquired')
    assert.ok(probes > 0)
    assert.equal(fs.existsSync(lock), false)
  `, path.join(root, 'write.lock')])
})

test('polls reuse parsed state, observe external commits and quarantine damaged state byte-for-byte', t => {
  const { root, tmp } = fixture(t)
  const base = path.join(tmp, 'transactions')
  const id = 'shared'
  const target = { root, designId: id }
  const file = path.join(base, id, 'state.json')
  const lock = path.join(base, id, 'write.lock')
  const edit = (tx, n) => tx.update(target, { kind: 'text', rev: n, writes: new Map([['a.html', String(n)]]) })
  const writer = createTransactions({ base })
  edit(writer, 1)
  const reader = createTransactions({ base })
  const read = fs.readFileSync
  let reads = 0
  t.mock.method(fs, 'readFileSync', function (path, ...args) {
    if (path === file) reads++
    return read.call(this, path, ...args)
  })
  const first = reader.load(id)
  first.edits.length = 0
  for (let i = 0; i < 5; i++) assert.equal(reader.load(id).edits.length, 1)
  assert.equal(reads, 1)
  edit(writer, 2)
  assert.equal(reader.load(id).edits.length, 2)
  for (const bytes of ['', '{truncated', 'null']) {
    atomicWrite(file, bytes)
    const existing = new Set(fs.readdirSync(path.dirname(file)))
    assert.deepEqual(reader.load(id).edits, [])
    const broken = fs.readdirSync(path.dirname(file)).filter(f => /^state\.json\.corrupt\.\d+$/.test(f) && !existing.has(f))
    assert.equal(broken.length, 1)
    assert.equal(fs.readFileSync(path.join(path.dirname(file), broken[0]), 'utf8'), bytes)
    fs.writeFileSync(lock, bytes ? JSON.stringify({ pid: process.pid, at: 1, fd: 999999 }) : '')
    fs.utimesSync(lock, new Date(0), new Date(0))
    edit(writer, bytes.length + 10)
    assert.equal(reader.load(id).edits[0].seq, 1)
    assert.equal(fs.existsSync(lock), false)
  }
})

test('retention bounds hot state, collects orphan blobs and preserves issued undo and redo IDs', async t => {
  const { root, tmp, write } = fixture(t)
  const id = 'shared'
  const base = path.join(tmp, 'transactions')
  const target = { root, designId: id, scope: 'directory' }
  const tx = createTransactions({ base })
  const change = (key, value, rev) => tx.update(target, {
    kind: 'text', rev, requestId: 'save-' + rev, writes: new Map([[key, value]]),
  }).change
  write('older.html', 'original')
  const older = change('older.html', 'saved', 0)
  tx.replay(target, { changeId: older.id, direction: 'undo', rev: 1 })
  const other = change('asset.css', 'unique bytes', 2)
  const orphan = path.join(base, id, 'objects', fingerprint('orphan'))
  fs.writeFileSync(orphan, 'orphan')
  const quarantine = path.join(base, id, 'state.json.corrupt.1')
  fs.writeFileSync(quarantine, 'old damaged state')
  for (let n = 3; n <= 207; n++) change('screen.html', String(n), n)
  const restarted = createTransactions({ base })
  const db = restarted.load(id)
  assert.equal(Object.keys(db.records).length, 200)
  assert.equal(Object.keys(db.requests).length, 200)
  assert.equal(db.edits.length, 200)
  assert.ok(db.edits[0].seq > 1)
  assert.ok(db.managed.includes('asset.css'))
  assert.equal(fs.existsSync(orphan), false)
  assert.equal(restarted.cached(target, 'text', 'save-0'), undefined)
  assert.equal(restarted.cached(target, 'text', 'save-207').change.id, db.lastCommit)
  assert.equal(restarted.replay(target, { changeId: older.id, direction: 'redo', rev: 208 }).ok, true)
  assert.equal(fs.readFileSync(path.join(root, 'older.html'), 'utf8'), 'saved')
  assert.equal(restarted.replay(target, { changeId: other.id, direction: 'undo', rev: 209 }).ok, true)
  assert.equal(fs.existsSync(path.join(root, 'asset.css')), false)
  const tracker = createTracker({ open, transactionBase: base })
  await tracker.setTarget('reader', { ...parseTarget(root), designId: id }, { source: 'user' })
  const { targetKey } = tracker.snapshot('reader')
  const batch = tracker.readChanges('reader', { targetKey })
  assert.ok(batch.entries[0].seq > 1)
  tracker.observe('reader', { type: 'tool/call', data: { callId: 'ack', name: 'read_design_changes', arguments: { targetKey } } })
  tracker.observe('reader', { type: 'tool/result', data: { callId: 'ack', message: { content: [{ type: 'text', text: JSON.stringify({ receipt: batch.receipt }) }] } } })
  assert.equal(tracker.unreadEdits('reader')[0].seq, batch.entries.at(-1).seq + 1)
})

test('archived undo follows a→b after an unrelated c→d rename, even with identical current bytes', t => {
  const { root, tmp, write } = fixture(t)
  const base = path.join(tmp, 'transactions')
  const tx = createTransactions({ base })
  const designId = 'multi-rename'
  const target = key => ({ root, designId, scope: 'file', file: path.join(root, key) })
  function spill(key) {
    write(key, key + ' original')
    let first
    for (let n = 0; n <= 200; n++) {
      const value = n === 0 || n === 200 ? 'same bytes' : String(n)
      const { change } = tx.update(target(key), { kind: 'text', pages: [key], rev: n, writes: new Map([[key, value]]) })
      first ||= change.id
    }
    assert.ok(!Object.hasOwn(tx.load(designId).records, first))
    return first
  }
  const rename = (from, to) => {
    fs.renameSync(path.join(root, from), path.join(root, to))
    tx.relocateFile(designId, from, to)
  }
  const a = spill('a.html')
  rename('a.html', 'b.html')
  const c = spill('c.html')
  rename('c.html', 'd.html')
  const reopened = createTransactions({ base })
  const undo = (id, key) => reopened.replay(target(key), { changeId: id, direction: 'undo', rev: 402 })
  assert.deepEqual(undo(a, 'b.html').change.pages, ['b.html'])
  assert.equal(fs.readFileSync(path.join(root, 'b.html'), 'utf8'), 'a.html original')
  assert.equal(fs.readFileSync(path.join(root, 'd.html'), 'utf8'), 'same bytes')
  assert.deepEqual(undo(c, 'd.html').change.pages, ['d.html'])
  assert.equal(fs.readFileSync(path.join(root, 'd.html'), 'utf8'), 'c.html original')
  for (const old of ['a.html', 'c.html']) assert.equal(fs.existsSync(path.join(root, old)), false)
})

test('a legacy archived rename without a known destination cannot write either matching file', t => {
  const { root, tmp, write } = fixture(t)
  const base = path.join(tmp, 'transactions')
  const target = { root, designId: 'legacy' }
  const tx = createTransactions({ base })
  write('a.html', 'original')
  const { change } = tx.update(target, { rev: 0, kind: 'text', writes: new Map([['a.html', 'same']]) })
  tx.modify(target, db => {
    db.archive = randomUUID()
    db.fileEntry = 'd.html'
    const dir = path.join(base, target.designId, db.archive)
    fs.mkdirSync(dir)
    atomicWrite(path.join(dir, change.id), JSON.stringify({ entry: 'a.html', record: db.records[change.id] }))
    delete db.records[change.id]
  })
  write('d.html', 'same')
  assert.throws(() => tx.replay(target, { changeId: change.id, direction: 'undo', rev: 1 }), { code: 'changed' })
  for (const file of ['a.html', 'd.html']) assert.equal(fs.readFileSync(path.join(root, file), 'utf8'), 'same')
})

test('independent trackers merge session writes and clears across restarts', async t => {
  const { tmp } = fixture(t)
  const file = path.join(tmp, 'sessions.json')
  const tracker = () => createTracker({ open, store: createSessionStore(file) })
  const put = (tk, id, port) => tk.setTarget(id, parseTarget(String(port)), { source: 'user' })
  const first = tracker()
  await put(first, 'a', 5101)
  const second = tracker()
  await put(second, 'b', 5102)
  await put(first, 'a', 5103)
  const restored = tracker()
  assert.equal((await restored.readySnapshot('b')).target.port, 5102)
  first.clear('a')
  await put(second, 'b', 5104)
  const disk = createSessionStore(file).load()
  assert.deepEqual(Object.keys(disk), ['b'])
  assert.equal(disk.b.target.port, 5104)
  assert.equal((await tracker().readySnapshot('a')).target, null)
})

test('overlapping file-store merges see the last committed sessions', async t => {
  const { root } = fixture(t)
  await overlappingSaves(root, `
    const store = createSessionStore(path.join(root, 'sessions.json'))
    store.update(data => {
      if (role === 'a') { meet('a-writing', 'b-started'); sleep(200) }
      return { ...data, [role]: { at: 1 } }
    })
  `)
  assert.deepEqual(createSessionStore(path.join(root, 'sessions.json')).load(), { a: { at: 1 }, b: { at: 1 } })
  assert.deepEqual(fs.readdirSync(root).sort(), ['a-writing', 'b-started', 'sessions.json'])
})
