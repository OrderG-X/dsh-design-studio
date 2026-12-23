/**
 * 真素材库（博物馆公开藏品）：目录写得全、说人话能搜到、按类下载核对、工具把摆法讲清楚、分享和转代码认得出处
 *   node test/test-materials.mjs
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { loadMaterialIndex, createMaterials, isMaterialAsset, materialSource, materialHint, MATERIAL_KINDS, MATERIAL_USE } from '../lib/materials.js'
import { searchPhotos, onlyByTheme, loadPhotoIndex, isPhotoAsset } from '../lib/photos.js'
import { photoTool, studio } from '../lib/index.js'
import { packDesign } from '../lib/gallery/pack.js'
import { createTracker } from '../lib/core.js'

let pass = 0
let fail = 0
function check(name, ok, extra = '') {
  if (ok) { pass++; console.log(`✓ ${name}`) } else { fail++; console.log(`✗ ${name} ${extra}`) }
}
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ddp-materials-')))
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex')
const KINDS = Object.keys(MATERIAL_KINDS)
const real = loadMaterialIndex()
const all = KINDS.flatMap((k) => (real ? real[k].photos : []))
const bad = (list, ok) => list.filter((p) => !ok(p)).map((p) => p.id).join()

// ── 目录 ──
check('三类都读得出来', !!real && KINDS.every((k) => real[k].photos.length > 0 && real[k].package === `dsh-design-materials-${k}`))
{
  const raw = JSON.parse(fs.readFileSync(new URL('../lib/materials-index.json', import.meta.url), 'utf8'))
  check('没有条目因为格式不对被丢掉', all.length === raw.items.length, `${all.length}/${raw.items.length}`)
}
check('编号不重复（三类之间也不）', new Set(all.map((p) => p.id)).size === all.length)
check('每件都有中英文名字、长什么样、主色', !bad(all, (p) => p.alt && p.altEn && p.look && p.look.length >= 10 && p.hex.length >= 1 && p.hex.every((x) => /^#[0-9a-f]{6}$/.test(x))), bad(all, (p) => p.alt && p.altEn && p.look && p.look.length >= 10 && p.hex.length))
check('每件都有能点开的馆藏出处', !bad(all, (p) => /^https:\/\/clevelandart\.org\/art\/[\w.%-]+$/.test(p.source)), bad(all, (p) => /^https:\/\/clevelandart\.org\/art\/[\w.%-]+$/.test(p.source)))
check('每件都有中英文标签和适合的题材', !bad(all, (p) => p.tags.some((t) => /^[a-z0-9 -]+$/.test(t)) && p.tags.some((t) => /\p{Script=Han}/u.test(t)) && p.fits.length > 0))
check('实物写明放什么底', !bad(real.object.photos, (p) => ['any', 'dark', 'light'].includes(p.on)))
check('画写了「空」的，位置、颜色、字色都全', !bad(real.art.photos.filter((p) => p.quiet), (p) => /^(top|bottom|left|right)$/.test(p.quiet.side) && /^#[0-9a-f]{6}$/.test(p.quiet.hex) && /^(dark|light)$/.test(p.quiet.ink)))
{
  const doc = fs.readFileSync(new URL('../skills/ui-design/references/materials.md', import.meta.url), 'utf8')
  const lost = all.filter((p) => !doc.includes(p.alt)).map((p) => p.alt)
  check('用法说明里的名单一件不少（模型照着名字搜）', !lost.length && doc.includes(`${all.length} 件`), lost.join())
}

// ── 说人话能搜到 ──
const top = (kind, query, n = 3) => searchPhotos(real[kind], { query, count: n, seed: '/x' }).map((p) => p.alt)
const has = (kind, query, re, n = 3) => { const r = top(kind, query, n); return [r.length > 0 && r.every((x) => re.test(x)), `${query} → ${r.join('、')}`] }
check('按名字搜，每件都排第一', !bad(all, (p) => top(p.kind, p.alt, 1)[0] === p.alt), bad(all, (p) => top(p.kind, p.alt, 1)[0] === p.alt))
check('按英文名搜，每件都排第一', !bad(all, (p) => top(p.kind, p.altEn, 1)[0] === p.alt), bad(all, (p) => top(p.kind, p.altEn, 1)[0] === p.alt))
for (const [kind, query, re, n] of [
  ['object', '银茶壶', /银茶壶/, 1], ['object', '红色 椅子', /红.*椅/, 1], ['object', '戒指', /戒指|扳指/], ['object', '香水', /香水/, 2], ['object', '猫', /猫/, 2],
  ['object', '茶叶店海报', /茶|壶|碗/, 1], ['object', 'teapot', /壶/, 1], ['object', '古典吉他', /吉他|琴/, 1], ['art', '下雪 夜晚', /雪/, 1], ['art', '玫瑰', /玫瑰/, 2], ['art', 'ocean', /海|浪/, 1], ['texture', '条纹', /条/, 1],
]) check(`「${query}」找得准`, ...has(kind, query, re, n))
check('说明里举的例子真的搜得到', ...(() => {
  const doc = fs.readFileSync(new URL('../skills/ui-design/references/materials.md', import.meta.url), 'utf8')
  const words = [...doc.split('## 先想「像什么」')[1].split('搜不到就换说法')[0].matchAll(/→ ([^；\n]+)/g)].flatMap((m) => m[1].split('、')).filter((w) => !w.startsWith('一'))
  const lost = words.filter((w) => !KINDS.some((k) => top(k, w).some((x) => x.includes(w))))
  return [words.length >= 10 && !lost.length, `${words.join()} → ${lost.join()}`]
})())
check('名字的一段、口语说法也搜得到', ['夜雨', '篮子', '梅花', '老虎', '帆船'].every((w) => KINDS.some((k) => top(k, w).length)), ['夜雨', '篮子', '梅花', '老虎', '帆船'].filter((w) => !KINDS.some((k) => top(k, w).length)).join())
check('只说花纹样子的，不往不相干的东西上带', !searchPhotos(real.object, { query: '条纹衬衫' }).some((p) => p.alt.includes('头盔')) || onlyByTheme(real.object, { query: '条纹衬衫' }))
check('只说颜色也给（真素材当点缀用）', top('object', '红色').length > 0 && top('texture', '蓝色').length > 0)
check('库里没有的照实说没有', KINDS.every((k) => top(k, '火箭发射台').length === 0))
check('只对上题材时工具要说明，说了东西就不说', !onlyByTheme(real.object, { query: '银茶壶' }))
check('AI 照片库的搜法没被带歪（没有「适合」这一项）', loadPhotoIndex().photos.every((p) => !p.fits))

// ── 看不见图也知道怎么摆 ──
{
  const by = (id) => all.find((p) => p.id === id)
  const paper = real.art.photos.find((p) => p.paper)
  const quiet = real.art.photos.find((p) => p.quiet && !p.paper)
  const full = real.art.photos.find((p) => !p.paper && !p.quiet)
  check('实物：说放什么底', /底/.test(materialHint(by('object-silver-teapot'))))
  check('纸底干净的画：给出底色', materialHint(paper).includes(paper.paper))
  check('有空处的画：说哪边、压什么字', /(上方|下方|左侧|右侧)空.*可压(深|浅)色字/.test(materialHint(quiet)), materialHint(quiet))
  check('画面满的：叫它把字放外面', materialHint(full).includes('字放画外'))
  check('每件都有主色', all.every((p) => materialHint(p).startsWith('主色 #')))
}

// ── 认文件名、查出处 ──
check('认得出真素材的文件名', isMaterialAsset('assets/museum-object-silver-teapot.webp') && isMaterialAsset('a\\museum-art-calm-sea.webp') && !isMaterialAsset('assets/museum.webp') && !isMaterialAsset('assets/ai-photo-hotel-01.jpg'))
check('不会和 AI 示意图混', !isPhotoAsset('assets/museum-object-silver-teapot.webp'))
check('出处查得到，用户自己起的同样前缀查不到', /^https:/.test(materialSource('assets/museum-object-silver-teapot.webp')) && materialSource('assets/museum-my-shop.webp') === '')

// ── 用到哪类才下哪类，逐张核对 ──
const webp = (id) => Buffer.concat([Buffer.from('RIFF\x1a\0\0\0WEBPVP8L', 'latin1'), Buffer.from(id)])
const mini = Object.fromEntries(KINDS.map((k) => [k, { ...real[k], photos: real[k].photos.slice(0, 12).map((p) => ({ ...p, size: webp(p.id).length, sha256: sha(webp(p.id)) })) }]))
const calls = []
let online = true
const market = {
  fetchPackage: async (name, version, opt) => {
    calls.push(name)
    if (!online) throw Object.assign(new Error('off'), { code: 'off' })
    const kind = name.replace('dsh-design-materials-', '')
    return opt.check(mini[kind].photos.map((p) => ({ path: `${kind}/${p.id}.webp`, data: webp(p.id) })))
  },
}
{
  const lib = createMaterials({ market, index: mini, cacheDir: path.join(tmp, 'c1') })
  const dir = path.join(tmp, 'd1')
  const r = await lib.object.provide({ dir, pick: () => [mini.object.photos[0]] })
  check('只下用到的那一类', calls.join() === 'dsh-design-materials-object' && !lib.art.ready(), calls.join())
  check('放进 assets，带 museum- 前缀，内容一字不差', r[0].rel === `assets/museum-${mini.object.photos[0].id}.webp` && fs.readFileSync(path.join(dir, r[0].rel)).equals(webp(mini.object.photos[0].id)), r[0].rel)
  const again = await lib.object.provide({ dir, pick: (used) => searchPhotos(mini.object, { query: '玻璃', count: 1, used }) })
  check('同一套设计先给没用过的', again.length === 1 && again[0].p.id !== mini.object.photos[0].id, again.map((x) => x.p.id).join())
}

// ── 工具 ──
{
  const saved = { materials: studio.materials, photos: studio.photos, tracker: studio.tracker, sessionCwd: studio.sessionCwd }
  const cwd = path.join(tmp, 'work')
  fs.mkdirSync(cwd)
  studio.tracker = createTracker({ open: () => {} })
  studio.sessionCwd = async () => cwd
  studio.materials = createMaterials({ market, index: mini, cacheDir: path.join(tmp, 'c2') })
  studio.photos = { index: loadPhotoIndex(), provide: async () => { throw new Error('不该下照片') } }
  const run = async (a) => (await photoTool.execute(a, { agent: { session: { id: 's1' } } })).text
  const p = mini.object.photos[0]
  let text = ''
  try { text = await run({ query: p.alt, kind: 'object', dir: 'design', count: 1 }) } catch (e) { text = String(e && e.stack) }
  check('返回文件、长相、主色和摆法', text.includes(`assets/museum-${p.id}.webp`) && text.includes(p.look) && text.includes(p.hex[0]) && text.includes(MATERIAL_USE.object), text.slice(0, 300))
  check('说明可以上线、但不是用户的商品', text.includes('CC0') && text.includes('真商品') && !text.includes('AI 生成'))
  check('文件真的在设计目录里', fs.existsSync(path.join(cwd, 'design', 'assets', `museum-${p.id}.webp`)))
  text = await run({ query: '蓝色', kind: 'object', dir: 'blue' })
  check('只说颜色：不说「没有对得上的画面」，免得能用的被扔掉', text.includes('按颜色或花纹找到') && !text.includes('不合适就用 CSS'), text.slice(0, 200))
  calls.length = 0
  text = await run({ query: '孔雀羽纹玻璃花瓶', kind: 'texture', dir: 'design' })
  check('这类没有、别的类有：指过去，也不白下载', text.includes('kind: "object"') && calls.length === 0, text)
  text = await run({ query: '孔雀羽纹玻璃花瓶', dir: 'design' })
  check('照片库里没有：指到真素材', text.includes('kind: "object"'), text)
  text = await run({ query: '猫', kind: '乱写', dir: 'design' })
  check('kind 写错当照片找，不报错', typeof text === 'string' && text.length > 0)
  online = false
  text = await run({ query: mini.art.photos[0].alt, kind: 'art', dir: 'design' })
  check('不联网开着：说清楚怎么开', text.includes('素材库不联网'), text)
  studio.materials = null
  text = await run({ query: '猫', kind: 'object', dir: 'design' })
  check('没带真素材库也不崩', text.includes('没带真素材库'), text)
  Object.assign(studio, saved)
}

// ── 分享：没用上的不带，用上的自动登记出处 ──
{
  const d = path.join(tmp, 'share')
  fs.mkdirSync(path.join(d, 'assets'), { recursive: true })
  const px = Buffer.from('UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==', 'base64')
  for (const n of ['museum-object-silver-teapot', 'museum-art-calm-sea', 'museum-my-shop']) fs.writeFileSync(path.join(d, `assets/${n}.webp`), px)
  fs.writeFileSync(path.join(d, 'home.html'), '<!doctype html><html lang="zh"><head><meta charset="utf-8"><title>首页</title></head><body><h1>一个页面</h1><img src="assets/museum-object-silver-teapot.webp" alt="a"><img src="assets/museum-my-shop.webp" alt="b"></body></html>')
  const opt = { screens: ['home.html'], version: '1.0.0', title: 't', description: 'd' }
  const r = packDesign(d, { ...opt, sourceOf: (n) => materialSource(n) })
  const names = r.files.map((f) => f.path).filter((x) => x.includes('museum')).sort().join()
  check('分享只带页面用到的', names === 'assets/museum-my-shop.webp,assets/museum-object-silver-teapot.webp', names)
  const a = r.manifest.assets || []
  check('用上的真素材自动登记出处，用户自己的不乱写', a.length === 1 && a[0].path === 'assets/museum-object-silver-teapot.webp' && a[0].source === 'cc0' && a[0].url === materialSource(a[0].path), JSON.stringify(a))
  check('同名但内容被换成别的图：不替它写出处', !(packDesign(d, opt).manifest.assets || []).length)
  fs.writeFileSync(path.join(d, 'design.json'), JSON.stringify({ assets: [{ path: 'assets/Museum-object-silver-teapot.webp', source: 'self' }] }))
  const own = packDesign(d, { ...opt, sourceOf: (n) => materialSource(n) }).manifest.assets
  check('已经写过出处的不重复登记（大小写不同也算）', own.length === 1, JSON.stringify(own))
  check('不当成 AI 示意图提醒', !r.notes.some((n) => n.code === 'aiPhoto'), JSON.stringify(r.notes))
}

fs.rmSync(tmp, { recursive: true, force: true })
console.log(`\n${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
