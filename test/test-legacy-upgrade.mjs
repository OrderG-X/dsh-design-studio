import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createTracker, parseTarget } from '../lib/core.js'
import { createHistory } from '../lib/history.js'
import { createLibrary } from '../lib/works.js'

const sha1 = value => createHash('sha1').update(value).digest('hex')

function fixture(t) {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'studio-15-upgrade-')))
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }))
  const root = path.join(tmp, 'design')
  const base = path.join(tmp, 'history')
  const dir = path.join(tmp, 'library')
  fs.mkdirSync(root)
  const write = (key, data) => {
    const dest = path.join(root, key)
    fs.mkdirSync(path.dirname(dest), { recursive: true })
    fs.writeFileSync(dest, data)
  }
  const read = key => fs.readFileSync(path.join(root, key))
  const legacyArchive = (folder, inventory, { at = 10, label = '旧版' } = {}) => {
    const dest = path.join(base, sha1(path.resolve(folder)).slice(0, 16))
    const objects = path.join(dest, 'objects')
    fs.mkdirSync(objects, { recursive: true })
    const files = Object.fromEntries(Object.entries(inventory).map(([key, data]) => {
      const hash = sha1(data)
      fs.writeFileSync(path.join(objects, hash), data)
      return [key, hash]
    }))
    const record = { n: 1, at, label, by: 'ai', files }
    fs.writeFileSync(path.join(dest, 'index.json'), JSON.stringify([record]))
    return record
  }
  const legacySession = (folder, viewport = {}) => ({ target: { kind: 'file', root: folder, file: path.join(folder, 'index.html') },
    source: 'user', design: true, order: ['index.html'], at: 100000, ...viewport })
  const library = createLibrary({ dir })
  const history = createHistory({ base, findDesign: folder => library.get(folder)?.designId })
  function app(records) {
    const store = { load: () => structuredClone(records), save: value => { records = structuredClone(value); library.sync(value) } }
    const reopen = () => createTracker({ store, history, resolveDesign: library.resolveTarget,
      open: async () => ({ origin: 'http://127.0.0.1:46223' }), transactionBase: path.join(tmp, 'transactions') })
    return { tracker: reopen(), reopen }
  }
  return { tmp, root, dir, history, library, write, read, legacyArchive, legacySession, app }
}

function restore(tracker, state, version, checkPlan = () => {}) {
  const args = { targetKey: state.targetKey, at: version.at }
  const plan = tracker.restoreVersion('s', version.n, { ...args, op: 'plan' })
  checkPlan(plan)
  return tracker.restoreVersion('s', version.n, { ...args, planId: plan.planId })
}

test('1.5.0 project page-settings.json survives opening and is restored byte for byte', async t => {
  const { root, write, read, legacyArchive, legacySession, app } = fixture(t)
  const html = '<meta name="dsh-design" content="app 390x844"><script>fetch("page-settings.json")</script>'
  const old = Buffer.from('\uFEFF{\r\n  "title": "项目的标题"\r\n}\r\n')
  const current = Buffer.from('{  "screens": {} }\n') // Even valid plugin-shaped JSON belongs to this project.
  const version = legacyArchive(root, { 'index.html': html, 'page-settings.json': old })
  write('index.html', html)
  write('page-settings.json', current)
  const { tracker, reopen } = app({ s: legacySession(root) })
  const state = await tracker.readySnapshot('s')
  assert.deepEqual(read('page-settings.json'), current)
  assert.equal(state.pageSettings.screens?.['index.html']?.original.kind, 'app')
  const restored = restore(tracker, state, version, plan => {
    assert.ok(plan.overwrite.includes('page-settings.json'))
    assert.deepEqual(plan.settingsFiles, [])
  })
  assert.deepEqual(read('page-settings.json'), old)
  assert.equal(tracker.replay('s', { targetKey: state.targetKey, changeId: restored.change.id, direction: 'undo' }).ok, true)
  assert.deepEqual(read('page-settings.json'), current)
  assert.equal(tracker.replay('s', { targetKey: state.targetKey, changeId: restored.change.id, direction: 'redo' }).ok, true)
  assert.deepEqual(read('page-settings.json'), old)
  assert.equal(tracker.snapshot('s').pageSettings.screens?.['index.html']?.original.kind, 'app')
  assert.equal((await reopen().readySnapshot('s')).pageSettings.screens['index.html'].original.kind, 'app')
})

test('unmarked 2.0 development page settings restore beside a colliding project file', async t => {
  const { root, write, read, history, legacyArchive, legacySession, app } = fixture(t)
  const html = '<meta name="dsh-design" content="app 390x844">'
  const settings = { screens: { 'index.html': { original: { kind: 'app', size: '390x844' }, current: { kind: 'app', size: '414x896' } } } }
  const version = legacyArchive(root, { 'index.html': html, 'page-settings.json': JSON.stringify(settings, null, 2) + '\n' })
  const index = path.join(history.dirOf(root), 'index.json')
  fs.writeFileSync(index, JSON.stringify([{ ...version, screens: ['index.html'], owned: ['index.html'], settingsPresent: true, settings }]))
  write('index.html', html)
  write('page-settings.json', JSON.stringify(settings))
  const { tracker } = app({ s: { ...legacySession(root), target: parseTarget(root) } })
  const state = await tracker.readySnapshot('s')
  assert.equal(state.pageSettings.screens['index.html'].current.size, '414x896')
  const project = Buffer.from('{"title":"用户刚加的配置"}\n')
  write('page-settings.json', project)
  restore(tracker, state, version, plan => {
    assert.ok(!plan.overwrite.includes('page-settings.json'))
    assert.deepEqual(plan.settingsFiles, ['.dsh-page-settings.json'])
  })
  assert.deepEqual(read('page-settings.json'), project)
  assert.equal(tracker.snapshot('s').pageSettings.screens['index.html'].current.size, '414x896')
})

test('1.5.0 restore follows archived mock images and module imports, and restores annotations', async t => {
  const { root, write, read, legacyArchive, legacySession, app } = fixture(t)
  const old = {
    'index.html': '<img data-mock-attr="src:cards[0].image"><script type="module" src="js/main.mjs"></script>',
    'annotations.json': '{"annotations":[{"id":"price","page":"index.html","type":"rule","title":"旧价格规则"}]}',
    'mock.json': '{"cards":[{"image":"./img/card.svg"}]}',
    'img/card.svg': '<svg>old</svg>',
    'js/main.mjs': 'import { color } from "./theme.mjs"; export { color };\n// import "./other.mjs";\nconst words = `import "./other.mjs"`; const pattern = /import "\\/js\\/other.mjs"/;',
    'js/theme.mjs': 'export { color } from "./colors.mjs";',
    'js/colors.mjs': 'export const color = "red";',
    'js/other.mjs': 'export const privateFile = 1;',
  }
  const version = legacyArchive(root, old)
  for (const key of Object.keys(old)) write(key, 'new bytes for ' + key)
  const { tracker } = app({ s: legacySession(root) })
  const state = await tracker.readySnapshot('s')
  restore(tracker, state, version, plan => assert.deepEqual(plan.skipped, ['js/other.mjs']))
  for (const [key, data] of Object.entries(old)) {
    assert.equal(read(key).toString(), key === 'js/other.mjs' ? 'new bytes for ' + key : data, key)
  }
})

test('1.5.0 unedited market single screen keeps its directory work when reopened', async t => {
  const { root, dir, write, library, legacySession, app } = fixture(t)
  const html = '<meta name="dsh-design" content="app 390x844"><p>Marketplace</p>'
  const from = { id: 'author__design', rev: 'old' }
  write('index.html', html)
  write('other.html', '<p>Unrelated entry</p>')
  write('design.json', JSON.stringify({ from, screens: [{ file: 'index.html' }] }))
  fs.mkdirSync(dir)
  fs.writeFileSync(path.join(dir, 'works.json'), JSON.stringify({ format: 1, works: [{ dir: root, title: '模板',
    trust: 'market', from, screens: 1, added: 1, hashes: { 'index.html': createHash('sha256').update(html).digest('hex') } }] }))
  const legacy = legacySession(root, { kind: 'app', size: '390x844' })
  const { tracker, reopen } = app({ s: legacy, other: { ...legacy, target: { ...legacy.target, file: path.join(root, 'other.html') } } })
  const id = library.get(root).designId
  assert.equal((await tracker.readySnapshot('s')).designId, id)
  assert.equal(tracker.snapshot('s').scope, 'directory')
  assert.equal(library.list().length, 1)
  assert.equal((await reopen().readySnapshot('s')).scope, 'directory')
  assert.equal((await tracker.readySnapshot('other')).scope, 'file')
  await tracker.setTarget('explicit', parseTarget(path.join(root, 'index.html')), { source: 'user' })
  assert.equal(tracker.snapshot('explicit').scope, 'file')
})

test('1.5.0 symlink history is available through the resolved work, with or without conflicts', async t => {
  for (const conflict of [false, true]) {
    const { tmp, root, write, history, legacyArchive, legacySession, app } = fixture(t)
    const alias = path.join(tmp, 'alias')
    fs.symlinkSync(root, alias, 'dir')
    const archive = legacyArchive(alias, { 'index.html': '<p>alias history</p>' }, { label: 'alias' })
    if (conflict) legacyArchive(root, { 'index.html': '<p>real history</p>' }, { label: 'real' })
    write('index.html', '<p>live</p>')
    const { tracker, reopen } = app({ s: legacySession(alias), duplicate: legacySession(alias) })
    const state = await tracker.readySnapshot('s')
    assert.equal(state.scope, 'directory')
    const versions = tracker.versions('s')
    assert.deepEqual(new Set(versions.map(v => v.label)), new Set(conflict ? ['alias', 'real'] : ['alias']))
    assert.equal(new Set(versions.map(v => v.n)).size, versions.length)
    const imported = versions.find(v => v.label === archive.label)
    assert.equal(imported.at, archive.at)
    assert.equal(fs.readFileSync(history.fileOf(state.target, imported.n, 'index.html'), 'utf8'), '<p>alias history</p>')
    if (conflict) assert.equal(fs.readFileSync(history.fileOf(state.target, 1, 'index.html'), 'utf8'), '<p>real history</p>')
    const restarted = reopen()
    await restarted.readySnapshot('duplicate')
    assert.deepEqual(restarted.versions('duplicate'), versions)
    await restarted.readySnapshot('s')
    assert.deepEqual(restarted.versions('s'), versions)
  }
})

test('1.5.0 archive preview uses saved viewport when HTML omits it, and honors explicit HTML', async t => {
  const { root, write, legacyArchive, legacySession, history, app } = fixture(t)
  const html = '<p>Same imported page</p>'
  const tablet = '<meta name="dsh-design" content="tablet 820x1180"><p>Explicit page</p>'
  legacyArchive(root, { 'index.html': html, 'tablet.html': tablet })
  write('index.html', html)
  write('tablet.html', tablet)
  const { tracker, reopen } = app({ s: legacySession(root, { kind: 'app', size: '414x896', order: ['index.html', 'tablet.html'] }) })
  const state = await tracker.readySnapshot('s')
  const expected = { kind: 'app', w: 414, h: 896, os: '' }
  assert.deepEqual(tracker.versions('s')[0].viewports['index.html'], expected)
  assert.deepEqual(history.list(state.target)[0].viewports['tablet.html'], { kind: 'tablet', w: 820, h: 1180, os: '' })
  await tracker.setView('s', { kind: 'web', size: '1280x800' })
  const restarted = reopen()
  await restarted.readySnapshot('s')
  assert.deepEqual(restarted.versions('s')[0].viewports['index.html'], expected)
})
