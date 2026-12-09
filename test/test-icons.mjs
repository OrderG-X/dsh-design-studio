import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createIcons, loadIconIndex, loadBuiltinIcons, findIcon, searchIcons } from '../lib/icons.js'
import { designWriteScope } from '../lib/design-transactions.js'
import { checkPack } from '../lib/gallery/policy.js'
import { packDesign } from '../lib/gallery/pack.js'
import { tokenize } from '../lib/gallery/html.js'
import { studio, findIconsTool, useIconsTool } from '../lib/index.js'
import { embeddedAssetsMd } from '../lib/handoff-embedded.js'

const root = fileURLToPath(new URL('../', import.meta.url))
const src = process.env.DSH_ICON_SOURCES || path.join(os.homedir(), 'Projects/dsh-plugins/dsh-design-icons/node_modules')
const index = loadIconIndex(), builtin = loadBuiltinIcons()
const core = index.icons.filter(i => i.builtin)
const ext = index.icons.find(i => !i.builtin && i.name === core[0].name)
function folder(t) {
  const dir = fs.mkdtempSync(path.join(root, '.icon-test-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}
function assertAsset(i, svg) {
  assert.equal(Buffer.byteLength(svg), i.size)
  assert.equal(createHash('sha256').update(svg).digest('hex'), i.sha256)
  const style = i.weight === 'outline' ? 'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"' : 'fill="currentColor"'
  const start = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${i.viewBox}" ${style}>`
  assert.ok(svg.startsWith(start), i.id)
  assert.match(svg.slice(start.length), /^(?:<path d="[MmLlHhVvCcSsQqTtAaZz\dEe.,+\s-]+"(?: (?:fill|stroke)="(?:none|currentColor)")*\/>)+<\/svg>$/)
}
test('shipped catalog and every builtin digest', () => {
  assert.equal(index.format, 1)
  assert.equal(index.package, 'dsh-design-icons')
  assert.equal(index.version, '1.0.0')
  assert.ok(index.icons.length >= 1200 && index.icons.length <= 1600)
  assert.ok(core.length >= 100 && core.length <= 120 && index.icons.length - core.length >= 1000)
  assert.ok(core.every(i => i.set === 'tabler' && i.weight === 'outline'), 'builtin icons should share one consistent stroke weight')
  assert.equal(new Set(index.icons.map(i => i.id)).size, index.icons.length)
  assert.deepEqual(Object.keys(builtin).sort(), core.map(i => i.id).sort())
  assert.doesNotMatch(JSON.stringify(index), /lucide/i)
  for (const i of index.icons) {
    assert.equal(findIcon(index, i.id), i)
    assert.match(i.zh, /\p{Script=Han}/u)
    assert.ok(i.tags.includes(i.zh))
    assert.ok((i.set === 'tabler' ? ['outline', 'filled'] : ['regular', 'bold', 'fill']).includes(i.weight))
    if (i.builtin) assertAsset(i, builtin[i.id])
  }
})
test('rebuild package and verify every geometry and license', { skip: fs.existsSync(src) ? false : 'upstream npm packages unavailable' }, t => {
  const dir = folder(t)
  for (const d of ['tools', 'lib']) fs.mkdirSync(path.join(dir, d))
  for (const f of ['build-icons.mjs', 'icon-catalog.mjs']) fs.copyFileSync(path.join(root, 'tools', f), path.join(dir, 'tools', f))
  execFileSync(process.execPath, ['tools/build-icons.mjs', '--src', src, '--out-pkg', 'pkg'], { cwd: dir })
  for (const f of ['icons-builtin.json', 'icons-index.json']) assert.deepEqual(fs.readFileSync(path.join(dir, 'lib', f)), fs.readFileSync(path.join(root, 'lib', f)))
  assert.equal(fs.readdirSync(path.join(dir, 'pkg/icons')).length, index.icons.length)
  for (const i of index.icons) assertAsset(i, fs.readFileSync(path.join(dir, 'pkg', i.file), 'utf8'))
  for (const name of ['TABLER', 'PHOSPHOR']) assert.match(fs.readFileSync(path.join(dir, 'pkg/licenses', name + '-MIT.txt'), 'utf8'), /MIT License/)
  assert.ok(fs.existsSync(path.join(dir, 'pkg/README.md')))
})
test('Chinese and English HMI and UI queries, filters and limits', () => {
  for (const q of '温度 温控 湿度 风扇 空调 报警 告警 电源 开关 电池 电量 充电 信号 蓝牙 心率 设置 返回 锁 音量 主页 搜索 确认 关闭 加 减 上 下 左 右 刷新 保存 编辑 删除 用户 消息 图表 时钟 定位 购物车 pressure battery fan search shopping-cart'.split(' ')) {
    assert.ok(searchIcons(index, { query: q, builtinOnly: true }).length, q)
  }
  assert.equal(searchIcons(index, { query: '湿度' })[0].zh, '湿度')
  assert.equal(searchIcons(index, { query: 'back' })[0].id, 'tabler-arrow-left-outline')
  assert.equal(searchIcons(index, { query: 'battery' })[0].id, 'tabler-battery-outline')
  assert.equal(findIcon(index, 'ic-' + core[0].id)?.id, core[0].id)
  assert.equal(searchIcons(index, { query: 'ic-' + core[0].id })[0]?.id, core[0].id)
  assert.deepEqual(searchIcons(index, { query: 'banana-impossible' }), [])
  assert.equal(searchIcons(index).length, 12)
  assert.equal(searchIcons(index, { count: 300 }).length, 30)
  const hits = searchIcons(index, { query: '电池', set: 'phosphor', weight: 'bold', cat: 'hardware' })
  assert.ok(hits.length && hits.every(i => i.cat === 'hardware' && i.set === 'phosphor' && i.weight === 'bold'))
})
test('offline writes, lossless sprite merging, partial results and scoped writes', async t => {
  const dir = folder(t), allow = p => p === dir
  let calls = 0
  const lib = createIcons({ market: { fetchPackage() { calls++; throw Object.assign(new Error(), { code: 'off' }) } }, cacheDir: path.join(dir, 'cache') })
  const file = path.join(dir, 'icons.svg')
  const custom = "<defs><!-- </svg> --><symbol id='custom'><title>A &amp; B</title><path d='M1 2'/></symbol></defs>"
  fs.writeFileSync(file, '<svg>' + custom + "<symbol id='ic-" + core[0].id + "'/></svg>")
  await lib.writeIconsSvg(dir, [core[0].id, core[1].id], allow)
  assert.equal(calls, 0)
  const mixed = await lib.writeIconsSvg(dir, ['ic-' + core[2].id, ext.id, 'tabler-not-real-outline'], allow)
  assert.equal(calls, 1)
  assert.deepEqual(mixed.written, [core[2].id])
  assert.equal(mixed.missing.length, 2)
  assert.equal(mixed.missing[0].reason, '素材库不联网')
  assert.ok(mixed.missing[0].alternatives.includes(core[0].id))
  assert.equal(mixed.missing[1].id, 'tabler-not-real-outline')
  assert.equal(mixed.missing[1].reason, '未找到该图标 id')
  assert.ok(mixed.missing[1].alternatives.length > 0)
  const sprite = fs.readFileSync(file, 'utf8')
  assert.ok(sprite.includes(custom))
  for (const i of core.slice(0, 3)) assert.equal(sprite.split('id="ic-' + i.id + '"').length, 2)
  let staged
  await designWriteScope.run({ root: dir, read: () => staged ?? Buffer.from(sprite), put(k, b) { assert.equal(k, 'icons.svg'); staged = b } }, async () => {
    for (const i of core.slice(3, 5)) await lib.writeIconsSvg(dir, [i.id], allow)
  })
  for (const i of core.slice(3, 5)) assert.ok(staged.toString().includes(i.id))
  assert.equal(fs.readFileSync(file, 'utf8'), sprite)
  fs.writeFileSync(file, '<svg><symbol>')
  await assert.rejects(lib.writeIconsSvg(dir, [core[0].id], allow), { code: 'sprite' })
  assert.equal(fs.readFileSync(file, 'utf8'), '<svg><symbol>')
})
test('reject traversal, output symlinks, and links swapped during download', async t => {
  const dir = folder(t), outside = folder(t)
  const allowed = p => p === dir || p.startsWith(dir + path.sep)
  const alias = path.join(dir, 'alias'), to = path.join(dir, 'icons.svg')
  fs.symlinkSync(outside, alias)
  const lib = createIcons({ market: { fetchPackage() { fs.symlinkSync(path.join(outside, 'target'), to); throw Error('offline') } }, cacheDir: path.join(dir, 'cache') })
  for (const p of [path.join(dir, '../blocked'), alias, path.join(alias, 'new')]) await assert.rejects(lib.writeIconsSvg(p, [core[0].id], allowed), { code: 'link' })
  await assert.rejects(lib.writeIconsSvg(dir, ['../oops'], allowed), { code: 'ids' })
  await assert.rejects(lib.writeIconsSvg(dir, [core[0].id, ext.id], allowed), { code: 'link' })
  assert.deepEqual(fs.readdirSync(outside), [])
})
test('extension package validates before caching, retries and repairs damaged bytes', async t => {
  const dir = folder(t), p = { ...core[0], builtin: false }, q = { ...core[1], builtin: false }
  const fixture = { ...index, icons: [p, q, core[2]] }
  let calls = 0, time = 0, bad = true
  const lib = createIcons({ index: fixture, cacheDir: path.join(dir, 'cache'), now: () => time, market: {
    async fetchPackage(name, version, { check }) {
      calls++
      assert.equal(name, index.package); assert.equal(version, index.version)
      await Promise.resolve()
      return check([p, q].map(i => ({ path: i.file, data: Buffer.from(bad && i === q ? 'corrupt' : builtin[i.id]) })))
    },
  } })
  const write = ids => lib.writeIconsSvg(dir, ids, s => s === dir)
  assert.equal((await write([p.id])).missing[0].reason, '图标校验失败')
  assert.ok(!fs.existsSync(path.join(dir, 'cache')))
  await write([q.id])
  assert.equal(calls, 1)
  time += 60001; bad = false
  await Promise.all([write([p.id]), write([q.id])])
  assert.equal(calls, 2)
  const sprite = fs.readFileSync(path.join(dir, 'icons.svg'), 'utf8')
  for (const i of [p, q]) assert.ok(sprite.includes('ic-' + i.id))
  await write([q.id]); assert.equal(calls, 2)
  fs.writeFileSync(path.join(dir, 'cache', index.version, q.id + '.svg'), Buffer.alloc(q.size))
  assert.deepEqual((await write([q.id])).written, [q.id])
  assert.equal(calls, 3)
})
test('registered tool HTML resolves to sprite symbols and passes checkPack', async t => {
  const dir = folder(t)
  const old = { ...studio }
  t.after(() => Object.assign(studio, old))
  Object.assign(studio, { tracker: { cwdOf: () => dir, stateOf: () => ({ target: { kind: 'file', root: dir }, kind: 'app' }) }, sessionCwd: null, icons: createIcons() })
  assert.match(findIconsTool.execute({ query: '温度' }).text, /温度.*内置/)
  const { text } = await useIconsTool.execute({ ids: [core[0].id] }, { agent: { session: { id: 'test' } } })
  const html = text.split('\n').find(s => s.startsWith('<svg '))
  assert.ok(html)
  assert.doesNotMatch(text, /LVGL|QML/, 'non-embedded design should not inject LVGL/QML hints')
  Object.assign(studio, { tracker: { cwdOf: () => dir, stateOf: () => ({ target: { kind: 'file', root: dir }, kind: 'embedded' }) }, sessionCwd: null, icons: createIcons() })
  const emb = await useIconsTool.execute({ ids: [core[0].id] }, { agent: { session: { id: 'test' } } })
  assert.match(emb.text, /LVGL.*QML/, 'embedded design should receive LVGL/QML export hint')
  const href = tokenize(html).find(t => t.tag?.name === 'use').tag.attrs.find(a => a.name === 'href').value
  const [filename, id] = href.split('#')
  const sprite = fs.readFileSync(path.join(dir, filename), 'utf8')
  assert.equal(id, 'ic-' + core[0].id)
  assert.ok(tokenize(sprite).some(t => t.tag?.name === 'symbol' && t.tag.attrs.some(a => a.name === 'id' && a.value === id)))
  assert.match(embeddedAssetsMd('lvgl', { root: dir, htmlByKey: new Map([['home.html', html]]), rows: [] }).join('\n'), /icons\.svg/)
  const manifest = { format: 1, type: 'template', title: { zh: '仪表盘' }, description: { zh: '查看设备电源状态' }, kind: 'app', screens: [{ file: 'home.html', title: { zh: '首页' } }], style: 'custom', categories: ['tools'], tags: ['device'], lang: 'zh', dark: false, license: 'CC0-1.0', ai: { generated: true, tool: 'studio' } }
  const pack = checkPack([{ path: 'design.json', data: JSON.stringify(manifest) }, { path: 'home.html', data: '<!doctype html><html><head><meta name="dsh-design" content="app"><title>首页 · 仪表盘</title></head><body>' + html + '</body></html>' }, { path: filename, data: sprite }])
  assert.deepEqual(pack.errors, [])
  fs.writeFileSync(path.join(dir, 'design.json'), JSON.stringify(manifest))
  fs.writeFileSync(path.join(dir, 'home.html'), '<!doctype html><html><head><meta name="dsh-design" content="app"><title>首页 · 仪表盘</title></head><body>' + html + '</body></html>')
  fs.writeFileSync(path.join(dir, 'ATTRIBUTION.md'), '# Icon credits\n\nTabler Icons (MIT)\n')
  const packed = packDesign(dir, { screens: ['home.html'], single: true, dependencies: { 'home.html': path.join(dir, 'home.html'), [filename]: path.join(dir, filename) }, mode: 'zip', inherit: { attribution: true } })
  assert.equal(packed.ok, true)
  assert.ok(packed.files.some(f => f.path === 'ATTRIBUTION.md'), 'single-screen pack preserves ATTRIBUTION.md for CC0 designs with MIT icons')
})
