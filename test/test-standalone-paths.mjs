import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import test from 'node:test'
import { promisify } from 'node:util'
import { createSessionStore, createTracker, parseTarget } from '../lib/core.js'
import { atomicWrite, createTransactions } from '../lib/design-transactions.js'
import { createHistory } from '../lib/history.js'
import { apply, previewTool, studio } from '../lib/index.js'
import { resolveStudioPaths } from '../lib/paths.js'
import { createLibrary } from '../lib/works.js'
import { FRAMES_DIR } from '../lib/frames.js'
import { SYSTEMS_DIR, resolveSource } from '../lib/system.js'
import { REFS_DIR } from '../lib/tools/shared.js'

const runNode = promisify(execFile)
const open = async () => ({ origin: 'http://127.0.0.1:46223' })

function fixture(t) {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'studio-paths-')))
  t.after(() => fs.rmSync(home, { recursive: true, force: true }))
  const root = path.join(home, 'project')
  const file = path.join(root, 'index.html')
  fs.mkdirSync(root)
  fs.writeFileSync(file, '<p>Hello</p>')
  const paths = resolveStudioPaths({ home, mode: 'standalone', env: {} })
  return { home, root, file, paths }
}

test('DSH keeps all legacy defaults and overrides, standalone shares only project locks', t => {
  const { home, paths } = fixture(t)
  const dsh = resolveStudioPaths({ home, env: {} })
  const root = path.join(home, '.dsh')
  const cache = path.join(root, 'cache')
  const plugin = path.join(cache, 'dsh-design-studio')
  const defaults = {
    mode: 'dsh', rootDir: root, cacheDir: plugin, libraryDir: path.join(root, 'dsh-design-studio'),
    storeFile: path.join(cache, 'dsh-design-studio.json'), settingsFile: path.join(cache, 'dsh-design-studio-settings.json'),
    disabledDir: path.join(cache, 'dsh-design-studio-disabled'), historyDir: path.join(plugin, 'history'),
    refsDir: path.join(plugin, 'refs'), implFile: path.join(plugin, 'impl.json'), pubDir: path.join(plugin, 'pub'),
    systemsDir: path.join(root, 'design-systems'), framesDir: path.join(root, 'design-frames'),
    canvasThumbDir: path.join(plugin, 'canvas'), worksThumbDir: path.join(plugin, 'works', 'thumbs'),
    transactionsDir: path.join(root, 'dsh-design-studio', 'transactions'), sharedRootLocksDir: path.join(plugin, 'root-locks'),
  }
  const overrides = { LIBRARY_DIR: 'libraryDir', SYSTEMS_DIR: 'systemsDir', FRAMES_DIR: 'framesDir' }
  for (const kind of ['icons', 'photos', 'materials', 'fonts', 'gallery']) {
    defaults[kind + 'Cache'] = path.join(plugin, kind)
    overrides[kind.toUpperCase() + '_CACHE'] = kind + 'Cache'
  }
  for (const [key, expected] of Object.entries(defaults)) assert.equal(dsh[key], expected, key)

  const env = { DESIGN_STUDIO_HOME: path.join(home, 'custom') }
  for (const key of Object.keys(overrides)) env['DSH_DESIGN_' + key] = path.join(home, 'override', key)
  const overridden = resolveStudioPaths({ home, env, mode: 'dsh' })
  for (const [name, key] of Object.entries(overrides)) assert.equal(overridden[key], env['DSH_DESIGN_' + name])
  assert.equal(overridden.transactionsDir, path.join(overridden.libraryDir, 'transactions'))
  assert.equal(paths.rootDir, path.join(home, '.design-studio'))
  assert.deepEqual(resolveStudioPaths({ home, env: { DESIGN_STUDIO_MODE: 'standalone' } }), dsh)
  assert.deepEqual(resolveStudioPaths({ home, env }), overridden)
  assert.deepEqual(resolveStudioPaths({ home, env: { ...env, DESIGN_STUDIO_MODE: 'standalone' } }), overridden)
  const independent = resolveStudioPaths({ home, env, mode: 'standalone' })
  assert.equal(independent.mode, 'standalone')
  assert.equal(independent.rootDir, env.DESIGN_STUDIO_HOME)
  for (const key of [...Object.keys(defaults), 'runtimeDir', 'sessionsDir', 'outboxDir']) {
    if (['mode', 'rootDir', 'sharedRootLocksDir'].includes(key)) continue
    assert.ok(independent[key].startsWith(independent.rootDir + path.sep), key)
    assert.notEqual(independent[key], dsh[key])
  }
  assert.equal(paths.sharedRootLocksDir, dsh.sharedRootLocksDir)
  env.DESIGN_STUDIO_LOCK_DIR = path.join(home, 'locks')
  for (const mode of ['dsh', 'standalone']) {
    assert.equal(resolveStudioPaths({ home, env, mode, rootDir: paths.rootDir }).sharedRootLocksDir, env.DESIGN_STUDIO_LOCK_DIR)
  }
  assert.equal(resolveStudioPaths({ home, env, rootDir: paths.rootDir }).rootDir, paths.rootDir)
  assert.deepEqual(fs.readdirSync(home), ['project'])
})

test('module defaults keep DSH paths even if both standalone environment variables are inherited', async t => {
  const { home, paths } = fixture(t)
  const program = `
    import { LIBRARY_DIR } from '../lib/works.js'
    import { SYSTEMS_DIR } from '../lib/system.js'
    import { FRAMES_DIR } from '../lib/frames.js'
    import { REFS_DIR } from '../lib/tools/shared.js'
    import { IMPL_FILE } from '../lib/impl.js'
    import { THUMB_DIR } from '../lib/canvthumb.js'
    import { ICONS_CACHE } from '../lib/icons.js'
    import { PHOTOS_CACHE } from '../lib/photos.js'
    import { MATERIALS_CACHE } from '../lib/materials.js'
    import { FONTS_CACHE } from '../lib/fonts.js'
    import { CACHE_DIR } from '../lib/gallery/market.js'
    import { DATA_DIR } from '../lib/tunnel.js'
    console.log(JSON.stringify({
      libraryDir: LIBRARY_DIR, systemsDir: SYSTEMS_DIR, framesDir: FRAMES_DIR, refsDir: REFS_DIR,
      implFile: IMPL_FILE, canvasThumbDir: THUMB_DIR, iconsCache: ICONS_CACHE, photosCache: PHOTOS_CACHE,
      materialsCache: MATERIALS_CACHE, fontsCache: FONTS_CACHE, galleryCache: CACHE_DIR, pubDir: DATA_DIR,
    }))
  `
  const env = { ...process.env, HOME: home, USERPROFILE: home, DESIGN_STUDIO_MODE: '', DESIGN_STUDIO_HOME: '' }
  for (const key of ['LIBRARY_DIR', 'SYSTEMS_DIR', 'FRAMES_DIR', 'ICONS_CACHE', 'PHOTOS_CACHE', 'MATERIALS_CACHE', 'FONTS_CACHE', 'GALLERY_CACHE']) {
    env['DSH_DESIGN_' + key] = path.join(home, 'legacy', key)
  }
  const expected = resolveStudioPaths({ home, env })
  for (const overrides of [{}, { DESIGN_STUDIO_HOME: paths.rootDir, DESIGN_STUDIO_MODE: 'standalone' }]) {
    Object.assign(env, overrides)
    const { stdout } = await runNode(process.execPath, ['--input-type=module', '-e', program], { cwd: new URL('./', import.meta.url), env })
    for (const [key, actual] of Object.entries(JSON.parse(stdout))) assert.equal(actual, expected[key], key)
  }
  assert.deepEqual(fs.readdirSync(home), ['project'])
})

test('apply accepts independent paths without DSH events or changing HOME, and notices do not consume edits', async t => {
  const { home, paths, root, file } = fixture(t)
  const original = [process.env.HOME, FRAMES_DIR, SYSTEMS_DIR, REFS_DIR]
  const routes = new Map()
  const cleanup = []
  const dispose = () => { while (cleanup.length) cleanup.pop()() }
  t.after(dispose)
  apply({
    get: name => name === 'studioPaths' ? paths : null,
    effect(fn) { const stop = fn(); if (typeof stop === 'function') cleanup.push(stop) },
    webServer: { getOrigin: () => 'http://127.0.0.1:3080', register: r => routes.set(r.path, r.handler) },
  })
  const post = async (route, body) => {
    const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), { method: 'POST', url: '/' + route, headers: {} })
    const res = { writeHead(code) { this.code = code }, end(raw) { this.data = JSON.parse(raw) } }
    await routes.get('/dsh-design-studio/api/' + route)(req, res, { principal: { kind: 'owner' } })
    assert.equal(res.code, 200, JSON.stringify(res.data))
    return res.data
  }
  assert.deepEqual([process.env.HOME, FRAMES_DIR, SYSTEMS_DIR, REFS_DIR], [original[0], paths.framesDir, paths.systemsDir, paths.refsDir])
  assert.equal(resolveSource('~/project/index.html').path, file)
  await post('browser', { path: '' })
  assert.equal(JSON.parse(fs.readFileSync(paths.settingsFile)).browserPath, '')
  const ref = await post('ref', { session: 's', data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB' })
  assert.equal(path.dirname(ref.path), paths.refsDir)
  studio.setEnabled('s', true)
  assert.ok(fs.readdirSync(paths.disabledDir).length)
  const tk = studio.tracker
  tk.setCwd('s', root)
  assert.equal(await studio.sessionCwd('s'), root)
  assert.equal(await studio.workspaceOf('s'), root)
  fs.writeFileSync(path.join(root, 'rules.md'), '使用衬线字体')
  await previewTool.execute({ target: 'index.html' }, { agent: { session: { id: 's' } } })
  assert.equal(tk.snapshot('s').target.file, file)
  assert.equal(JSON.parse(fs.readFileSync(paths.storeFile)).s.cwd, root)
  assert.ok(fs.existsSync(path.join(paths.libraryDir, 'works.json')))
  assert.equal(tk.editText('s', { before: 'Hello', after: 'Hi' }).ok, true)
  assert.ok(fs.existsSync(path.join(paths.transactionsDir, tk.snapshot('s').designId, 'state.json')))
  assert.ok(fs.readdirSync(paths.historyDir).length)
  const notes = await studio.collectNotices('s')
  assert.equal(notes.length, 3)
  assert.ok(notes.some(n => n.text.includes('index.html') && n.text.includes('当前设计')))
  assert.ok(notes.some(n => n.text.includes('rules.md') && n.text.includes('使用衬线字体')))
  assert.ok(notes.some(n => n.text.includes('read_design_changes') && n.text.includes(tk.snapshot('s').targetKey)))
  assert.deepEqual(await studio.collectNotices('s'), notes)
  assert.equal(tk.unreadEdits('s').length, 1)
  assert.ok(tk.ackChanges('s', tk.readChanges('s').receipt).ok)
  assert.equal((await studio.collectNotices('s', { lang: 'en' })).length, 2)
  assert.deepEqual(fs.readdirSync(path.join(home, '.dsh', 'cache', 'dsh-design-studio')), ['root-locks'])
  assert.deepEqual(fs.readdirSync(paths.sharedRootLocksDir), [])
  dispose()
  assert.equal(studio.collectNotices, null)
  assert.deepEqual([process.env.HOME, FRAMES_DIR, SYSTEMS_DIR, REFS_DIR], original)
})

test('DSH and standalone serialize a folder and a symlinked file in separate processes', async t => {
  const { home, paths, root, file } = fixture(t)
  const dsh = resolveStudioPaths({ home, env: {} })
  const alias = path.join(home, 'alias')
  fs.symlinkSync(root, alias, 'junction')
  const waiting = path.join(home, 'waiting')
  const child = `
    import fs from 'node:fs'
    import path from 'node:path'
    import { resolveStudioPaths } from '../lib/paths.js'
    import { createTransactions, fingerprint } from '../lib/design-transactions.js'
    const [home, root, waiting] = process.argv.slice(1)
    const paths = resolveStudioPaths({ home, mode: 'standalone', env: {} })
    const tx = createTransactions({ base: paths.transactionsDir, lockBase: paths.sharedRootLocksDir })
    const original = fs.openSync
    fs.openSync = (file, flags, ...args) => {
      try { return original(file, flags, ...args) }
      catch (e) {
        if (flags === 'wx' && e.code === 'EEXIST' && path.dirname(file) === paths.sharedRootLocksDir) fs.writeFileSync(waiting, 'locked')
        throw e
      }
    }
    try {
      tx.update({ root, designId: 'standalone-file', scope: 'file' }, {
        kind: 'text', rev: 0, expected: new Map([['index.html', fingerprint('<p>Hello</p>')]]),
        writes: new Map([['index.html', 'second']]),
      })
      console.log('saved')
    } catch (e) { console.log(e.code) }
    finally { if (!fs.existsSync(waiting)) fs.writeFileSync(waiting, 'missed') }
  `
  let result
  const tk = createTracker({
    open, transactionBase: dsh.transactionsDir, sharedRootLocksDir: dsh.sharedRootLocksDir,
    transactionWrite(...args) {
      // 第一个进程已核对旧内容，先让第二个进程真正尝试取锁，再完成替换。
      result = runNode(process.execPath, ['--input-type=module', '-e', child, home, alias, waiting], { cwd: new URL('./', import.meta.url) })
      const deadline = Date.now() + 8000
      const word = new Int32Array(new SharedArrayBuffer(4))
      while (!fs.existsSync(waiting) && Date.now() < deadline) Atomics.wait(word, 0, 0, 5)
      atomicWrite(...args)
    },
  })
  await tk.setTarget('s', parseTarget(root), { source: 'user' })
  const first = tk.editText('s', { before: 'Hello', after: 'First' })
  const second = await result
  assert.equal(first.ok, true)
  assert.equal(fs.readFileSync(waiting, 'utf8'), 'locked')
  assert.equal(second.stdout.trim(), 'changed')
  assert.equal(fs.readFileSync(file, 'utf8'), '<p>First</p>')
  assert.deepEqual(fs.readdirSync(paths.sharedRootLocksDir), [])
  const legacy = createTransactions({ base: dsh.transactionsDir })
  legacy.run({ root, designId: 'legacy' }, () => assert.equal(fs.readdirSync(path.join(dsh.transactionsDir, '.root-locks')).length, 1))
})

test('bound workspace survives tool metadata and restore, and scopes proxy ownership to the real directory', async t => {
  const { home, root, file, paths } = fixture(t)
  const alias = path.join(home, 'alias')
  fs.symlinkSync(root, alias, 'junction')
  const store = createSessionStore(paths.storeFile)
  const claims = []
  const tk = createTracker({ open, store, home, onTarget: (id, target) => claims.push([tk.cwdOf(id, ''), target?.designId]) })
  assert.throws(() => tk.setCwd('s', 'project'))
  assert.equal(tk.setCwd('s', alias), root)
  assert.throws(() => tk.setCwd('s', file))
  tk.observe('s', { type: 'tool/result', data: { meta: { cwd: home } } })
  assert.equal(tk.cwdOf('s'), root)
  assert.equal(parseTarget('index.html', tk.cwdOf('s')).file, file)
  await tk.setTarget('s', parseTarget('5173'), { source: 'user' })
  const before = tk.snapshot('s').designId
  assert.deepEqual(claims.at(-1), [root, before])
  const other = path.join(home, 'second')
  fs.mkdirSync(other)
  tk.setCwd('s', other)
  assert.notEqual(tk.snapshot('s').designId, before)
  assert.deepEqual(claims.at(-1), [other, tk.snapshot('s').designId])
  const restored = createTracker({ open, store, home })
  assert.equal(restored.cwdOf('s'), other)
  assert.equal((await restored.readySnapshot('s')).designId, tk.snapshot('s').designId)
  tk.observe('dsh', { type: 'tool/result', data: { meta: { cwd: root } } })
  assert.equal(tk.cwdOf('dsh'), root)
})

test('receipts are scoped, expire, preserve gaps, and advance a session only through the delivered batch', async t => {
  const { root, file, paths } = fixture(t)
  const other = path.join(root, 'other.html')
  fs.writeFileSync(other, '<p>Other</p>')
  let time = 10_000
  const options = { open, transactionBase: paths.transactionsDir, now: () => time }
  const tk = createTracker(options)
  const select = (id, target = file) => tk.setTarget(id, parseTarget(target), { source: 'user' })
  await select('one')
  await select('two')
  const { targetKey } = tk.snapshot('one')
  assert.ok(tk.editText('one', { before: 'Hello', after: 'Hi' }).ok)
  const expired = tk.readChanges('one', { targetKey })
  time += 120001
  assert.equal(tk.ackChanges('one', expired.receipt).reason, 'expired')
  assert.equal(tk.ackChanges('one', 'forged').ok, false)
  const first = tk.readChanges('one', { targetKey })
  assert.equal(tk.ackChanges('two', first.receipt).reason, 'session')
  await select('one', other)
  assert.equal(tk.ackChanges('one', first.receipt).reason, 'moved')
  await select('one')
  assert.ok(tk.editText('one', { before: 'Hi', after: 'Changed' }).ok)
  const later = tk.readChanges('one', { targetKey, from: 2 })
  assert.equal(tk.ackChanges('one', later.receipt).reason, 'gap')
  assert.deepEqual(tk.unreadEdits('one').map(row => row.seq), [1, 2])
  assert.deepEqual(tk.ackChanges('one', first.receipt), { ok: true, through: 1, reason: '' })
  assert.equal(tk.ackChanges('one', first.receipt).ok, false)
  assert.deepEqual(tk.unreadEdits('one').map(row => row.seq), [2])
  assert.equal(tk.ackChanges('one', later.receipt).through, 2)
  assert.equal(tk.unreadEdits('two').length, 2)
  const restarted = createTracker(options)
  await restarted.setTarget('one', parseTarget(file), { source: 'user' })
  assert.deepEqual(restarted.unreadEdits('one'), [])
})

test('task and DSH hooks share version history, release busy roots, and report even very short tasks', async t => {
  const { root, file, paths } = fixture(t)
  const history = createHistory({ base: paths.historyDir })
  const tk = createTracker({ open, history, now: () => 12345 })
  const snapshot = () => tk.snapshot('s')
  assert.equal(snapshot().taskSeq, 0)
  const early = tk.beginTask('s')
  assert.equal(snapshot().activeTask.id, early.taskId)
  assert.deepEqual(tk.finishTask('s'), { ok: false, reason: 'moved' })
  assert.equal(snapshot().busy, true)
  assert.equal(tk.finishTask('s', early).taskSeq, 1)
  assert.equal(snapshot().activeTask, null)
  for (const id of ['s', 'other']) await tk.setTarget(id, parseTarget(root), { source: 'user' })
  tk.beginTask('s', { taskId: 'work', label: 'First pass' })
  assert.deepEqual(snapshot().activeTask, { id: 'work', startedAt: 12345, status: 'running' })
  assert.equal(tk.finishTask('s', { taskId: early.taskId }).ok, false)
  assert.equal(snapshot().busy, true)
  assert.equal(tk.snapshot('other').rootBusy, true)
  assert.equal(tk.editText('other', { before: 'Hello', after: 'conflict' }).reason, 'busy')
  fs.writeFileSync(file, '<p>Changed</p>')
  assert.equal(tk.finishTask('s', { taskId: 'work', status: 'aborted' }).taskSeq, 2)
  assert.equal(snapshot().end, 'aborted')
  assert.equal(tk.versions('s').length, 2)
  assert.equal(tk.versions('s')[0].label, 'First pass')
  assert.equal(tk.snapshot('other').rootBusy, false)
  assert.ok(tk.editText('other', { before: 'Changed', after: 'Edited' }).ok)
  const failed = tk.beginTask('s')
  tk.finishTask('s', { taskId: failed.taskId, status: 'failed' })
  assert.equal(snapshot().end, 'error')
  assert.equal(snapshot().busy, false)
  assert.equal(snapshot().taskSeq, 3)
  const last = tk.beginTask('s')
  tk.finishTask('s', last)
  tk.observe('s', { type: 'turn/start' })
  assert.ok(snapshot().activeTask)
  tk.observe('s', { type: 'turn/end', data: { reason: { kind: 'completed' } } })
  assert.equal(snapshot().turn, false)
  assert.equal(snapshot().activeTask, null)
  assert.equal(snapshot().taskSeq, 5)
  assert.equal(snapshot().turns, 5)
})

test('overlapping works saves use separate temporary files and clean up failed renames', t => {
  const { root, paths } = fixture(t)
  const first = createLibrary({ dir: paths.libraryDir })
  const second = createLibrary({ dir: paths.libraryDir })
  const rename = fs.renameSync
  const staged = []
  t.mock.method(fs, 'renameSync', (tmp, dest) => {
    if (dest === first.file) {
      staged.push(tmp)
      // 第二个写入在第一个写完临时文件、尚未替换索引时发生，二者共用一个 PID。
      if (staged.length === 1) {
        second.put(root, { title: 'nested' })
        assert.equal(JSON.parse(fs.readFileSync(tmp)).works[0].title, 'outer')
      }
      if (staged.length === 3) throw Error('simulated rename failure')
    }
    return rename(tmp, dest)
  })
  first.put(root, { title: 'outer' })
  assert.equal(new Set(staged).size, 2)
  for (const tmp of staged) assert.match(tmp.slice(first.file.length), new RegExp('^[.]' + process.pid + '[.][a-f0-9]{12}[.]tmp$'))
  assert.throws(() => first.put(root, { title: 'failed' }), /simulated rename failure/)
  assert.equal(first.get(root).title, 'outer')
  assert.deepEqual(fs.readdirSync(paths.libraryDir), ['works.json'])
})
