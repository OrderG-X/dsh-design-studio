/**
 * 修复便签：和页面说明分开存的 fix-notes.json。
 *   node test/test-fix-notes.mjs
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { parseFixNotes, readFixNotes, saveFixNotes, FIX_NOTES_FILE, MAX_FIX_NOTES } from '../lib/fix-notes.js'
import { annotationSection, saveAnnotations } from '../lib/annotations.js'
import { createHistory } from '../lib/history.js'
import { createTracker, parseTarget } from '../lib/core.js'

let pass = 0
let fail = 0
function check(name, ok, extra = '') {
  if (ok) { pass++; console.log(`ok ${name}`) } else { fail++; console.log(`FAIL ${name} ${extra}`) }
}
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-fixnotes-')))
const one = (o = {}) => ({ id: 'home-fix-01', page: 'home.html', title: '按钮没对齐', detail: '把按钮和输入框左对齐', ...o })

{
  const r = parseFixNotes(JSON.stringify({ fixNotes: [one({ status: 'sent', state: 'paid', by: 'user', selector: '.go', anchorLabel: '提交' })] }))
  const a = r.list[0]
  check('合法的修复便签读得出来（status/state/by/锚点）', !r.errors.length && a.id === 'home-fix-01' && a.status === 'sent' && a.state === 'paid' && a.by === 'user' && a.selector === '.go', JSON.stringify(r))
  check('status 默认 open，数组顶层也接受', parseFixNotes(JSON.stringify([one()])).list[0].status === 'open')
  const untitled = parseFixNotes(JSON.stringify([one({ id: 'h9', title: '', detail: '只写内容也能记' })]))
  check('修复便签可以不要标题，只写内容；旧带 title 的数据也照样读', untitled.errors.length === 0 && untitled.list[0].title === '' &&
    untitled.list[0].detail === '只写内容也能记' && parseFixNotes(JSON.stringify([one()])).list[0].title === '按钮没对齐', JSON.stringify(untitled))
  check('不是 JSON、缺数组说清楚', /不是合法的 JSON/.test(parseFixNotes('{oops').errors[0]) && /fixNotes/.test(parseFixNotes('{}').errors[0] || ''))
  const bad = parseFixNotes(JSON.stringify([one({ status: 'done' }), one({ id: 'h2', page: '../x.html' }), one({ id: 'h3', title: '', detail: '' })]))
  check('坏 status / page / 空内容报出来，不默默丢掉', bad.list.length === 0 && bad.errors.length === 3 && /status/.test(bad.errors[0]) && /page/.test(bad.errors[1]) && /内容/.test(bad.errors[2]), JSON.stringify(bad.errors))
  check('id 重复报错', /重复/.test(parseFixNotes(JSON.stringify([one(), one()])).errors[0] || ''))
  const many = parseFixNotes(JSON.stringify(Array.from({ length: MAX_FIX_NOTES + 2 }, (_, i) => one({ id: 'h' + i }))))
  check('上限封住', many.list.length === MAX_FIX_NOTES && /最多/.test(many.errors[0] || ''))
}

{
  const d = path.join(tmp, 'read')
  fs.mkdirSync(d)
  check('没有 fix-notes.json 是 null', readFixNotes(d) === null)
  fs.writeFileSync(path.join(d, FIX_NOTES_FILE), JSON.stringify([one({ status: 'open' })]))
  const a = readFixNotes(d)
  check('读到修复便签，带修改时间和签名', !!a && a.list.length === 1 && a.mtime > 0 && /\d/.test(a.sig))
  check('同一个文件再读走缓存', readFixNotes(d) === a)
  const wrong = saveFixNotes(d, [one({ title: '改过' })], 'stale')
  check('签名不对不覆盖', wrong.ok === false && wrong.reason === 'changed' && readFixNotes(d).list[0].title === '按钮没对齐')
  const good = saveFixNotes(d, [one({ id: 'h1', title: '改过', status: 'resolved' })], a.sig)
  const b = readFixNotes(d)
  const rawAfter = JSON.parse(fs.readFileSync(path.join(d, FIX_NOTES_FILE), 'utf8'))
  const firstAfter = Array.isArray(rawAfter) ? rawAfter[0] : rawAfter.fixNotes[0]
  check('签名对，写回规范 JSON（旧文件顶层是数组仍保持数组），且不存 n', good.ok && b.list[0].title === '改过' && b.list[0].status === 'resolved' &&
    Array.isArray(rawAfter) && !('n' in firstAfter), JSON.stringify(good))
  const bad = saveFixNotes(d, [one({ status: 'nope' })], b.sig)
  check('非法 status 不写', bad.ok === false && bad.reason === 'invalid')
  const broken = path.join(tmp, 'broken')
  fs.mkdirSync(broken)
  const brokenText = JSON.stringify([one({ status: 'done' })])
  fs.writeFileSync(path.join(broken, FIX_NOTES_FILE), brokenText)
  const rb = readFixNotes(broken)
  const refused = saveFixNotes(broken, [one()], rb.sig)
  check('原文件有写坏的条目时不允许用界面保存把它悄悄盖掉', rb.errors.length === 1 && refused.ok === false && refused.reason === 'invalid' &&
    fs.readFileSync(path.join(broken, FIX_NOTES_FILE), 'utf8') === brokenText)
  const d2 = path.join(tmp, 'new')
  fs.mkdirSync(d2)
  const created = saveFixNotes(d2, [one()], '')
  check('没有文件可从空签名新建', created.ok && readFixNotes(d2).list.length === 1)
  check('没有 root 不写', saveFixNotes('', [one()], '').ok === false)
}

{
  const section = annotationSection()
  check('ui-design 技能段提到修复便签、fix-notes.json 与 resolved 收尾', /fix-notes\.json/.test(section) && /修复便签/.test(section) && /resolved/.test(section))
}

{
  const d = path.join(tmp, 'history')
  fs.mkdirSync(d)
  fs.writeFileSync(path.join(d, 'home.html'), '<h1>home</h1>')
  fs.writeFileSync(path.join(d, FIX_NOTES_FILE), JSON.stringify([one()]))
  const h = createHistory({ base: path.join(tmp, 'history-base') })
  const a = h.snapshot(d, 'before')
  fs.writeFileSync(path.join(d, FIX_NOTES_FILE), JSON.stringify([one({ status: 'resolved' })]))
  const b = h.snapshot(d, 'after')
  check('修复便签也进版本历史（只改它也算一版）', !!a && !!b && b.n > a.n)
}

{
  const index = fs.readFileSync(new URL('../lib/index.js', import.meta.url), 'utf8')
  const serve = fs.readFileSync(new URL('../lib/serve.js', import.meta.url), 'utf8')
  check('保存路由 / state 轮询 / 文件监视都接上修复便签',
    index.includes('fixsave: fixSaveRoute') && index.includes('fixNotes = readFixNotes') &&
    index.includes("query.get('fx')") && serve.includes('FIX_NOTES.test(rel)'))
}

{
  const d = path.join(tmp, 'single-file')
  fs.mkdirSync(d)
  const file = path.join(d, 'home.html')
  fs.writeFileSync(file, '<h1>home</h1>')
  const tr = createTracker({ open: async () => ({ origin: 'http://127.0.0.1:11' }) })
  await tr.setTarget('single', parseTarget(file), { source: 'user' })
  const pageSave = tr.editDir('single', (root) => saveAnnotations(root, [one({ id: 's1', page: 'home.html' })], ''), '新增页面便签', undefined, undefined, { allowSingleFile: true })
  const fixSave = tr.editDir('single', (root) => saveFixNotes(root, [one({ id: 's2', page: 'home.html' })], ''), '新增修复便签', undefined, undefined, { allowSingleFile: true })
  check('单文件 HTML（不是目录）也能通过事务写入页面便签 / 修复便签', pageSave.ok && fixSave.ok &&
    JSON.parse(fs.readFileSync(path.join(d, 'annotations.json'), 'utf8')).annotations[0].id === 's1' &&
    JSON.parse(fs.readFileSync(path.join(d, FIX_NOTES_FILE), 'utf8')).fixNotes[0].id === 's2', JSON.stringify([pageSave, fixSave]))
}

// ── AI 修复状态：「加入聊天草稿」和真正「已发送」不是一回事 ──
{
  const draft = parseFixNotes(JSON.stringify([one({ id: 'draft-01', status: 'draft' })]))
  check('draft（已加入聊天草稿）是合法状态，不是 sent', !draft.errors.length && draft.list[0].status === 'draft')
}

// ── 旧便签的数据兼容：顶层 / 条目里不认识的合法字段要原样留着 ──
{
  const d = path.join(tmp, 'compat')
  fs.mkdirSync(d)
  const raw = {
    schema: 2,
    generatedBy: 'model',
    fixNotes: [{
      ...one({ id: 'legacy-fix', page: 'home.html', detail: '旧修复', status: 'draft' }),
      legacy: { owner: 'design', count: 2 },
      customEmpty: '',
      customList: [],
    }],
  }
  fs.writeFileSync(path.join(d, FIX_NOTES_FILE), JSON.stringify(raw))
  const a = readFixNotes(d)
  check('旧修复便签的其它合法字段与顶层额外字段读得出来',
    !a.errors.length && a.list[0].legacy?.owner === 'design' && a.list[0].customEmpty === '' &&
    Array.isArray(a.list[0].customList) && a.extra?.schema === 2 && a.extra?.generatedBy === 'model',
    JSON.stringify({ list: a.list, extra: a.extra }))
  const list = a.list.map(({ n, ...x }) => x)
  list[0].detail = '界面改过的修复'
  const saved = saveFixNotes(d, list, a.sig)
  const out = JSON.parse(fs.readFileSync(path.join(d, FIX_NOTES_FILE), 'utf8'))
  check('界面编辑修复便签后，顶层 / 条目的其它合法字段都还在',
    saved.ok && out.schema === 2 && out.generatedBy === 'model' && out.fixNotes[0].detail === '界面改过的修复' &&
    out.fixNotes[0].legacy?.owner === 'design' && out.fixNotes[0].customEmpty === '' &&
    Array.isArray(out.fixNotes[0].customList) && out.fixNotes[0].customList.length === 0,
    JSON.stringify(out))

  const d2 = path.join(tmp, 'compat-array')
  fs.mkdirSync(d2)
  fs.writeFileSync(path.join(d2, FIX_NOTES_FILE), JSON.stringify([one({ id: 'arr-fix', legacy: { keep: true }, customEmpty: '' })]))
  const arr = readFixNotes(d2)
  const arrList = arr.list.map(({ n, ...x }) => x)
  arrList[0].detail = '数组里的旧便签改过'
  const arrSaved = saveFixNotes(d2, arrList, arr.sig)
  const arrOut = JSON.parse(fs.readFileSync(path.join(d2, FIX_NOTES_FILE), 'utf8'))
  check('旧 fix-notes.json 顶层是数组时保存仍是数组，未知字段也保留',
    arrSaved.ok && Array.isArray(arrOut) && arrOut[0].detail === '数组里的旧便签改过' &&
    arrOut[0].legacy?.keep === true && arrOut[0].customEmpty === '', JSON.stringify(arrOut))
}

// ── 历史记录不占待处理容量：100 条已修好之后仍能新建一条待修 ──
{
  const d = path.join(tmp, 'history-capacity')
  fs.mkdirSync(d)
  const history = Array.from({ length: MAX_FIX_NOTES }, (_, i) => one({ id: 'history-' + i, status: 'resolved', title: '已修 ' + i }))
  fs.writeFileSync(path.join(d, FIX_NOTES_FILE), JSON.stringify({ fixNotes: history }))
  const before = readFixNotes(d)
  check('全部是历史（resolved）时不算占满待处理容量，也不报错',
    !before.errors.length && before.list.length === MAX_FIX_NOTES && before.list.every((x) => x.status === 'resolved'))
  const next = [...before.list.map(({ n, ...x }) => x), one({ id: 'new-open-01', status: 'open', title: '新修复' })]
  const saved = saveFixNotes(d, next, before.sig)
  const after = readFixNotes(d)
  check('100 条已修好历史仍在，新的待修便签能保存并读出来',
    saved.ok && after.list.length === MAX_FIX_NOTES + 1 && !after.errors.length &&
    after.list.filter((x) => x.status === 'resolved').length === MAX_FIX_NOTES &&
    after.list.some((x) => x.id === 'new-open-01' && x.status === 'open'), JSON.stringify({ saved, errors: after.errors, n: after.list.length }))

  const d2 = path.join(tmp, 'history-over-cap')
  fs.mkdirSync(d2)
  const old = Array.from({ length: 205 }, (_, i) => one({ id: 'old-' + i, status: 'resolved', title: '旧历史 ' + i }))
  const latest = one({ id: 'just-marked', status: 'open', title: '刚标修好' })
  fs.writeFileSync(path.join(d2, FIX_NOTES_FILE), JSON.stringify({ fixNotes: [...old, latest] }))
  const b2 = readFixNotes(d2)
  const marked = [...b2.list.map(({ n, ...x }) => x).map((x) => x.id === 'just-marked' ? { ...x, status: 'resolved' } : x)]
  const s2 = saveFixNotes(d2, marked, b2.sig)
  const a2 = readFixNotes(d2)
  check('历史超过 200 条也不截断，刚标为已修好的那条仍在文件里',
    !b2.errors.length && s2.ok && a2.list.length === 206 &&
    a2.list.filter((x) => x.status === 'resolved').length === 206 &&
    a2.list.some((x) => x.id === 'just-marked' && x.status === 'resolved') &&
    a2.list.some((x) => x.id === 'old-0' && x.status === 'resolved'),
    JSON.stringify({ b2: b2.errors, s2, n: a2.list.length }))
}

fs.rmSync(tmp, { recursive: true, force: true })
console.log(`\n${pass} 通过，${fail} 失败`)
process.exit(fail ? 1 : 0)
