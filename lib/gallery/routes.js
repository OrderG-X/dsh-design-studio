/**
 * 设计库的接口（右侧栏 › 设计库）：
 *
 *   GET  works                       我的作品（顺手从设计台缓存补回以前的设计）
 *   POST works      { op, dir, to? } pin / unpin / keep（保留试用）/ hide（移出列表）/ reveal（在文件夹里显示）/ relocate（挪走了，重新定位）
 *   GET  workthumb  ?id=&i=          作品缩略图（第 i 屏，默认第一屏，最多第三屏；无头浏览器截的，按文件修改时间缓存）
 *   POST pack       { dir, license } 打成 zip：先规范化，再用和机器人同一份规则查；过了存到「下载」
 *   POST usezip     { session, name, data } 拖进来的 zip →「用这个开始」：查、落到新文件夹、登记、打开
 *   GET  inspire                     灵感（参考图、网址、我的风格）
 *   POST inspire    { op, … }        addImage / addUrl / addStyle / addMarket / addComponent / remove
 *   GET  inspimg    ?id=             灵感里的图片
 *   GET/POST ghauth { op }           一键投稿：连 GitHub（设备授权）、断开
 *   POST submit     { path, op? }    一键投稿、核对投稿单、查看进度或撤回尚未成为投稿单的上传
 */

import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { listScreens, allScreens } from '../core.js'
import { matchesTarget } from '../design-scope.js'
import { fileDependencies } from '../history.js'
import { parseMeta, metaOfFile, sizeOf, KIND_SIZE, prepare } from '../look.js'
import { packDesign, zipOf, splitTitle } from './pack.js'
import { PERSONAL_CODES, isDerivedLicense } from './policy.js'
import { pageUsesComponents, dirReader } from '../comp-io.js'
import { readZip, ZipError } from './zip.js'
import { renderPack } from './render.js'
import { preparePack, installPack, baseFor, slugOf, UseError } from './use.js'
import { LIBRARY_DIR } from '../works.js'
import { resolveStudioPaths, userHome } from '../paths.js'
import { createGitHub, GhError, issueNumber, packPrint, submissionFiles, ZIP_MAX } from './submit.js'

const THUMB_DIR = resolveStudioPaths().worksThumbDir
const MAX_ZIP_BODY = 12 * 1024 * 1024 // base64 的 8MB zip
const MAX_IMG_BODY = 9 * 1024 * 1024

const idOf = (dir) => crypto.createHash('sha1').update(path.resolve(dir)).digest('hex').slice(0, 16)

/** 页面开头的 <title>（只读前 16KB） */
function headTitle(file) {
  let fd
  try {
    fd = fs.openSync(file, 'r')
    const buf = Buffer.alloc(16384)
    const n = fs.readSync(fd, buf, 0, buf.length, 0)
    const m = /<title[^>]*>([^<]{0,200})<\/title>/i.exec(buf.subarray(0, n).toString('utf8'))
    return m ? m[1].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim() : ''
  } catch { return '' } finally { if (fd != null) try { fs.closeSync(fd) } catch { /* 关过了 */ } }
}

function localManifest(dir) {
  try {
    const m = JSON.parse(fs.readFileSync(path.join(dir, 'design.json'), 'utf8'))
    return m && typeof m === 'object' && !Array.isArray(m) ? m : null
  } catch { return null }
}
/** 设计目录 design.json 里是开源改写件（MIT 这类许可）：打包、分享都照原许可和出处，不让选 CC0。不是就 null
 *  design.json 被改坏、被删了许可：按从市场装下来时作品库记的来源（from.license）照样锁 */
function licenseLock(dir, records) {
  const m = localManifest(dir)
  const mine = m && typeof m.derivedFrom === 'string' ? m.derivedFrom.slice(0, 300) : ''
  // 装的时候记下的原许可说了算（design.json 后来被改成别的许可也不跟）；出处优先用 design.json 里的原网址
  const from = records.map((r) => r && r.from).find((f) => f && isDerivedLicense(f.license))
  if (from) {
    const id = from.id && from.rev ? `${from.id}@${from.rev}` : typeof from.url === 'string' ? from.url : ''
    return { license: from.license, derivedFrom: (mine || id).slice(0, 300) }
  }
  if (m && isDerivedLicense(m.license)) return { license: m.license, derivedFrom: mine }
  return null
}
function manifestTitle(dir) {
  const t = (localManifest(dir) || {}).title
  return t && typeof t === 'object' ? String(t.zh || t.en || '').slice(0, 40) : ''
}
const TOKEN_RE = /^[0-9a-f]{32}$/
const DESIGN_LANGS = ['zh', 'en', 'both'] // design.json 的 lang：设计里的文字是哪种语言
/** 分享记号 → 目录里的指纹（sha256 前 32 位）和给人看的短号 */
export const shareHashOf = (token) => crypto.createHash('sha256').update(String(token)).digest('hex').slice(0, 32)
const manifestToken = (manifest) => typeof manifest?.shareToken === 'string' && TOKEN_RE.test(manifest.shareToken) ? manifest.shareToken : ''
function shareOf(token) {
  if (!token) return null
  const hash = shareHashOf(token)
  return { hash, ref: hash.slice(0, 12) }
}
/** 投稿表单的「短名」：标题或文件夹名能拼成 a-z0-9- 就预填，不然留空让机器人生成 */
const slugFor = (...xs) => { for (const x of xs) { const s = String(x || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40); if (s.length >= 3) return s } return '' }

/** 分享前体检：机器人会拒的那几类（被系统栏压住、图片坏了、跳到不存在的页…），名字和内容仓库的一样 */
const HARD_NAMES = {
  covered: ['内容被系统栏压住', 'content under the system bar'],
  capsule: ['被小程序胶囊挡住', 'covered by the mini-program capsule'],
  island: ['被灵动岛挡住', 'covered by the Dynamic Island'],
  winctl: ['被窗口按钮挡住', 'covered by the window buttons'],
  homebar: ['被底部横条压住', 'covered by the home bar'],
  img: ['图片坏了', 'broken image'],
  deadlink: ['跳到不存在的页', 'link to a missing page'],
}
const hardMsg = (x, en) => {
  const n = (HARD_NAMES[x.type] || [x.type, x.type])[en ? 1 : 0] + (x.text ? (en ? ` (${x.text})` : `（${x.text}）`) : '')
  return en ? `"${x.file}" has a serious layout problem: ${n}` : `「${x.file}」体检有严重问题：${n}`
}

/** 一条作品记录 → 右侧栏卡片要的样子（目录不在了 exists: false） */
// 缩略图的截法改了就换一个：签名带上它，旧图自然作废
const THUMB_V = '|t3'

/** 设计目录 components/ 下各组件文件的指纹（#30；没有组件给 ''，老封面的签名不变） */
function compSig(dir) {
  let names = []
  try { names = fs.readdirSync(path.join(dir, 'components')).filter((n) => /\.html$/i.test(n)).sort().slice(0, 200) } catch { return '' }
  let s = ''
  for (const n of names) { try { const st = fs.statSync(path.join(dir, 'components', n)); s += `|${n}:${Math.round(st.mtimeMs)}:${st.size}` } catch { /* 刚删了 */ } }
  return s
}

export function describeWork(w, publication) {
  const dir = w.dir
  let exists = false
  try { exists = w.file ? fs.lstatSync(w.file).isFile() : fs.statSync(dir).isDirectory() } catch { exists = false }
  const base = { id: w.workId || idOf(dir), workId: w.workId || idOf(dir), designId: w.designId, scope: w.scope || 'directory', target: w.file || dir, dir, file: w.file || '', name: path.basename(w.file || dir), pinned: !!w.pinned, trial: !!w.trial, trust: w.trust || '', from: w.from || null, added: w.added || 0, exists, share: ['submitted', 'published'].includes(publication?.state) ? publication.share : null, publication: publication || null }
  if (!exists) return { ...base, title: w.title || path.basename(dir), kind: w.kind || '', screens: w.screens || 0, updated: w.updated || w.seen || 0 }
  const screens = w.file ? [path.basename(w.file)] : listScreens(dir)
  let updated = 0
  let sig = ''
  for (const f of screens) {
    try {
      const st = fs.statSync(path.join(dir, f))
      updated = Math.max(updated, st.mtimeMs)
      if (!sig) sig = `${f}:${Math.round(st.mtimeMs)}:${st.size}`
    } catch { /* 刚删了 */ }
  }
  if (sig) sig += compSig(dir) // 组件（#30）改了，封面也要重截
  const first = screens[0] ? path.join(dir, screens[0]) : ''
  const product = first ? splitTitle(headTitle(first)).product : ''
  const kind = w.kind || (first ? parseMeta(metaOfFile(first)).kind : '') || 'web'
  if (sig) sig += '|' + kind + '|' + (localManifest(dir)?.size || '') + '|' + (screens.length === 1)
  return { ...base, title: (!w.file && manifestTitle(dir)) || product || w.title || path.basename(w.file || dir), kind, screens: screens.length, first: screens[0] || '', updated: Math.round(updated || w.updated || w.seen || 0), thumb: sig ? crypto.createHash('sha1').update(sig + THUMB_V).digest('hex').slice(0, 10) : '' }
}

export function createLibraryRoutes({
  admit, readBody, json, tracker, library, history, inspiration, studio, open, storeLoad, version = '', exported, log = () => {},
  home = userHome(), thumbDir = THUMB_DIR, downloads = path.join(home, 'Downloads'), sessionCwd = async (id) => tracker.cwdOf(id),
  render = renderPack, vocab = () => ({ categories: [], tags: [] }), catalog = () => null, marketThumb = () => null,
  libraryDir = library.file ? path.dirname(library.file) : LIBRARY_DIR,
  github = createGitHub({ log, file: path.join(libraryDir, 'github.json') }),
  records = submissionFiles(path.join(libraryDir, 'gallery-shares')),
  reaches = () => true, // (dir) 这个项目看得到那套设计吗（独立版按项目分开）
}) {
  const lang = (body) => (body && body.lang === 'en' ? 'en' : 'zh')
  const dirKey = (dir) => {
    try { return 'work:' + fs.realpathSync(dir) } catch { return 'work:' + path.resolve(dir) }
  }
  const tokenOf = (dir, manifest = localManifest(dir)) => {
    const work = library.get(dir)
    return manifestToken(manifest) || records.read(dirKey(dir))?.token ||
      work?.aliases?.map(alias => records.read(dirKey(alias))?.token).find(Boolean) || ''
  }
  const shareKey = hash => 'share:' + hash
  const zipKey = file => 'zip:' + file
  const progressOf = s => github.progress?.(s.pack) || records.read('progress:' + s.pack)
  function publicationOf(share, listed) {
    if (!share) return null
    const row = records.read(shareKey(share.hash))
    const entry = listed.get(share.hash)
    const issue = row?.issue || (issueNumber(entry?.submission) ? { number: issueNumber(entry.submission), url: entry.submission } : null)
    const details = { share, issue, issuePath: row?.issuePath || '' }
    if (entry) return { state: 'published', ...details, entryId: entry.id }
    if (issue) return { state: issue.state === 'open' ? 'submitted' : issue.state, ...details }
    if (row?.file) return { state: 'prepared', ...details }
    return null
  }
  const knownIssue = s => records.read('issue:' + s.pack)
  function rememberIssue(s, file, issue) {
    if (!issueNumber(issue.number) || issueNumber(issue.url) !== issue.number) throw new GhError('issueMismatch')
    const key = shareKey(s.hash)
    const row = records.read(key) || {}
    const checked = { ...issue, checkedAt: Date.now() }
    records.write('issue:' + s.pack, checked)
    if (!row.issue || issue.number >= row.issue.number) records.write(key, { ...row, issue: checked, issuePath: file })
    return checked
  }
  function rememberProgress(s, file, progress) {
    if (!progress) return
    records.write('progress:' + s.pack, progress)
    const key = shareKey(s.hash)
    const row = records.read(key) || {}
    const uploads = { ...row.uploads }
    const attempt = s.pack + ':' + progress.login.toLowerCase()
    if (progress.canWithdraw) uploads[attempt] = { path: file, pack: s.pack, progress }
    else delete uploads[attempt]
    records.write(key, { ...row, uploads })
  }

  // 作品库里登记的、目录在哪（id → 记录）：只认列得出来的，别让请求指到别的目录
  const byId = (id) => library.list().find(w => (w.workId || idOf(w.dir)) === id) || null
  const byDir = (dir) => {
    const w = library.get(String(dir || ''))
    return w && !w.hidden ? w : null
  }

  async function works(req, res) {
    if (!admit(req, res)) return
    try { return await handleWorks(req, res) } catch (e) {
      if (e.code !== 'worksUnavailable') throw e
      return json(res, 503, { error: e.code })
    }
  }

  async function handleWorks(req, res) {
    if (req.method === 'GET') {
      let saved
      try { saved = storeLoad() } catch (e) { if (e.code !== 'ENOENT') log(e) }
      try { library.sync(saved) } catch (e) {
        if (e.code === 'worksUnavailable') throw e
        log(e) // 同步落盘失败仍可展示原有的健康记录
      }
      const market = catalog()
      const listed = new Map([...(market?.designs || []), ...(market?.systems || [])].filter(e => e.shareHash).map(e => [e.shareHash, e]))
      const all = library.list()
      const removed = all.filter(w => w.hidden && w.kind !== 'system').map(({ dir, file, title, workId }) => ({ dir, file, title, id: workId, workId }))
      const list = all.filter(w => !w.hidden).map(w => describeWork(w, w.file ? null : publicationOf(shareOf(tokenOf(w.dir)), listed)))
      list.sort((a, b) => (b.pinned - a.pinned) || (b.exists - a.exists) || (b.updated - a.updated))
      return json(res, 200, { works: list.slice(0, 500), removed })
    }
    if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' })
    let body
    try { body = await readBody(req) } catch (e) { return json(res, 400, { error: e.message }) }
    const allowHidden = body.op === 'restore' || body.op === 'keep'
    const w = body.workId || body.id ? byId(body.workId || body.id)
      : allowHidden ? library.get(String(body.dir || '')) : byDir(body.dir)
    if (!w || w.hidden && !allowHidden) return json(res, 404, { error: 'not in library' })
    const location = w.file || w.dir
    switch (body.op) {
      case 'pin':
      case 'unpin':
        library.put(location, { pinned: body.op === 'pin' ? true : undefined })
        break
      case 'keep':
        if (w.kind === 'system') return json(res, 400, { error: 'not a work' })
        if (w.hidden) library.put(location, { hidden: undefined, hiddenAt: undefined })
        library.promote(location)
        break
      case 'restore':
        if (w.kind === 'system') return json(res, 400, { error: 'not a work' })
        library.put(location, { hidden: undefined, hiddenAt: undefined })
        break
      case 'hide':
        library.hide(location)
        break
      case 'reveal': {
        if (!fs.existsSync(w.dir)) return json(res, 404, { error: 'gone' })
        const [cmd, args] = process.platform === 'darwin' ? ['open', [w.dir]] : process.platform === 'win32' ? ['explorer', [w.dir]] : ['xdg-open', [w.dir]]
        execFile(cmd, args, (e) => { if (e && process.platform !== 'win32') log(e) })
        break
      }
      case 'relocate': {
        if (typeof body.to !== 'string' || !body.to.trim()) return json(res, 400, { error: 'noScreens' })
        let to = path.resolve(body.to)
        if (w.file) {
          try {
            if (fs.statSync(to).isDirectory()) {
              const files = listScreens(to)
              const name = path.basename(w.file)
              const selected = files.includes(name) ? name : files.length === 1 ? files[0] : ''
              if (!selected) return json(res, 400, { error: 'noScreens', msg: '请选择要重新定位的 HTML 文件' })
              to = path.join(to, selected)
            }
          } catch { /* regular path validation below */ }
        }
        let ok = false
        try {
          const stat = fs.statSync(to)
          ok = w.file ? fs.lstatSync(to).isFile() && /\.html?$/i.test(to) : stat.isDirectory() && listScreens(to).length > 0
        } catch { /* show the selected destination error */ }
        if (!ok) return json(res, 400, { error: 'noScreens' })
        try {
          const moved = library.move(location, to)
          if (!moved) return json(res, 404, { error: 'not in library' })
          await tracker.relocate?.(moved, location)
          return json(res, 200, { ok: true, work: describeWork(moved), ...(body.session ? { state: tracker.snapshot(String(body.session)) } : {}) })
        } catch (e) {
          if (e.code === 'worksUnavailable') throw e
          log(e)
          return json(res, e.code === 'workDestinationConflict' ? 409 : 400, { error: e.code || 'backup', msg: e.message })
        }
      }
      default:
        return json(res, 400, { error: 'bad op' })
    }
    json(res, 200, { ok: true })
  }

  // 缩略图一次只截一张（无头浏览器同时开的页面有限，别挤掉体检）
  let chain = Promise.resolve()
  const making = new Map()
  function makeThumb(w, d, file, offline = library.strictRoot(w.dir)) {
    if (making.has(file)) return making.get(file)
    const job = chain.then(async () => {
      const browser = studio.browser
      if (!browser) throw new Error('no browser')
      const { origin } = await open({ kind: 'file', root: w.dir, file: path.join(w.dir, d.first) })
      const declared = parseMeta(metaOfFile(path.join(w.dir, d.first))).size
      const [vw, vh] = sizeOf(declared, d.kind) || sizeOf(localManifest(w.dir)?.size, d.kind) || KIND_SIZE[d.kind] || KIND_SIZE.web
      const scale = Math.min(1, 480 / vw)
      const jpg = await browser.withPage({ url: `${origin}/${d.first.split('/').map(encodeURIComponent).join('/')}`, w: vw, h: vh, scale, offline }, async (page) => {
        await prepare(page, false)
        if (d.screens !== 1) return page.shot({ quality: 70 })
        // 保持页面原来的布局视口，按整张文档取图。长页按比例降低输出分辨率。
        const [width, height] = await page.eval('[Math.max(innerWidth, document.documentElement.scrollWidth, document.body.scrollWidth), Math.max(innerHeight, document.documentElement.scrollHeight, document.body.scrollHeight)]')
        return page.shot({ quality: 70, clip: { x: 0, y: 0, width, height, scale: Math.min(1, 1920 / (Math.max(width, height) * scale)) } })
      })
      fs.mkdirSync(thumbDir, { recursive: true })
      fs.writeFileSync(file + '.tmp', jpg)
      fs.renameSync(file + '.tmp', file)
      return file
    })
    chain = job.catch(() => {})
    making.set(file, job)
    job.finally(() => making.delete(file)).catch(() => {})
    return job
  }

  async function renderMarketThumb(staged, first) {
    const { entry, dir } = staged
    const sig = crypto.createHash('sha256').update([entry.digest, entry.rev, first, THUMB_V].join('|')).digest('hex')
    const file = path.join(thumbDir, 'market-' + sig + '.jpg')
    if (!fs.existsSync(file)) await makeThumb({ dir }, { first, kind: entry.kind, screens: entry.screens.length }, file, true)
    return fs.readFileSync(file)
  }

  async function workthumb(req, res) {
    if (!admit(req, res)) return
    const id = new URL(req.url, 'http://x').searchParams.get('id') || ''
    const w = /^[0-9a-f]{16}$/.test(id) ? byId(id) : null
    if (!w) return json(res, 404, { error: 'no such work' })
    const i = Math.max(0, Math.min(2, Number(new URL(req.url, 'http://x').searchParams.get('i')) || 0))
    let d = describeWork(w)
    if (!d.exists || !d.first || !d.thumb) return json(res, 404, { error: 'no screens' })
    // 首页卡片摆前三屏：第二、三屏各截一张，按那屏自己的修改时间缓存（文件名 <id>~<i>-<签名>，和第一屏的分开清）
    let pre = d.id + '-'
    if (i > 0) {
      const f = w.file ? '' : listScreens(w.dir)[i]
      if (!f) return json(res, 404, { error: 'no screens' })
      let sig = ''
      try { const st = fs.statSync(path.join(w.dir, f)); sig = `${f}:${Math.round(st.mtimeMs)}:${st.size}` + compSig(w.dir) } catch { return json(res, 404, { error: 'no screens' }) }
      d = { ...d, first: f, thumb: crypto.createHash('sha1').update(sig + THUMB_V).digest('hex').slice(0, 10) }
      pre = `${d.id}~${i}-`
    }
    const file = path.join(thumbDir, `${pre}${d.thumb}.jpg`)
    if (!fs.existsSync(file)) {
      try {
        await makeThumb(w, d, file)
        // 旧版本的缩略图清掉
        for (const f of fs.readdirSync(thumbDir)) if (f.startsWith(pre) && f !== path.basename(file)) fs.rmSync(path.join(thumbDir, f), { force: true })
      } catch (e) {
        log(e)
        // 无头浏览器没截出来（没装、超时等）时，从市场装的模板第一屏先用现成封面兜底，别直接露裂图
        const fb = i === 0 && w.trust === 'market' && w.from?.id ? marketThumb(w.from.id) : null
        if (Buffer.isBuffer(fb) && fb.length) {
          res.writeHead(200, { 'Content-Type': 'image/webp', 'Content-Length': fb.length, 'Cache-Control': 'no-store' })
          return res.end(fb)
        }
        if (typeof fb === 'string' && fb && fs.existsSync(fb)) {
          res.writeHead(200, { 'Content-Type': 'image/webp', 'Cache-Control': 'no-store' })
          return fs.createReadStream(fb).on('error', () => res.end()).pipe(res)
        }
        return json(res, 503, { error: 'thumb failed' })
      }
    }
    res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=86400' })
    fs.createReadStream(file).on('error', () => res.end()).pipe(res)
  }

  // 分类、标签只收词表里有的（机器人按同一份词表查，不在里面会被拒）；没传就沿用 design.json 里原来的
  const vocabNow = () => { try { const v = vocab() || {}; return { categories: Array.isArray(v.categories) ? v.categories : [], tags: Array.isArray(v.tags) ? v.tags : [] } } catch { return { categories: [], tags: [] } } }
  function shareMeta(body, preferences) {
    const v = vocabNow()
    // 词表拿不到（没联网也没种子）：这两栏表单里不显示，design.json 里原来的留着
    const ids = (k, max) => (Array.isArray(body[k]) && v[k].length ? [...new Set(body[k].filter((x) => typeof x === 'string' && v[k].some((y) => y.id === x)))].slice(0, max) : preferences?.[k])
    return { categories: ids('categories', 2), tags: ids('tags', 8), designLang: DESIGN_LANGS.includes(body.designLang) ? body.designLang : preferences?.lang }
  }

  async function pack(req, res) {
    if (!admit(req, res)) return
    if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' })
    let body
    try { body = await readBody(req) } catch (e) { return json(res, 400, { error: e.message }) }
    // 只打包作品库里的、或者某个会话正在预览的设计目录
    const snap = body.session ? await (tracker.readySnapshot?.(String(body.session)) || tracker.snapshot(String(body.session))) : null
    const targetKey = body.targetKey || body.target
    const versionNumber = Number(body.n || body.v) || 0
    const registered = body.workId ? byId(body.workId) : body.dir ? byDir(body.dir) : null
    const live = snap?.target?.kind === 'file' ? snap.target : null
    const matchingActive = live && (!body.dir || path.resolve(body.dir) === live.root || path.resolve(body.dir) === live.file)
      && (!body.workId || registered?.designId === live.designId)
    if (targetKey && (!matchingActive || !matchesTarget(live, targetKey))) return json(res, 409, { error: 'moved' })
    if (versionNumber && (!targetKey || !body.at || !matchingActive || body.share || !history)) return json(res, 400, { error: 'scope' })
    const work = matchingActive ? null : registered
    if (!matchingActive && (!work || work.hidden)) return json(res, 404, { error: 'not a design here' })
    const dir = matchingActive ? live.root : work.dir
    const single = matchingActive ? live.scope === 'file' : !!work.file
    let versionRow, archived
    if (versionNumber) {
      try {
        const version = history.find(live, versionNumber, body.at)
        if (!version) return json(res, 404, { error: 'gone' })
        archived = history.contents(live, version)
        versionRow = history.list(live).find(row => row.n === versionNumber && row.at === version.at)
        if (!versionRow) return json(res, 404, { error: 'gone' })
      } catch (e) { return json(res, 400, { error: e.code || 'backup', msg: e.message }) }
    }
    const screens = versionRow ? versionRow.screens : (matchingActive ? tracker.scopeFor?.(live).pages || allScreens(dir) : single ? [path.basename(work.file)] : allScreens(dir))
    if (!Array.isArray(screens) || !screens.length) return json(res, 400, { error: 'noScreens' })
    const rd = archived ? key => archived.get(key) || null : dirReader(dir)
    if (screens.some(key => { try { return pageUsesComponents(rd(key)?.toString('utf8') || '', rd) } catch { return false } })) return json(res, 400, { error: 'compShare' })
    if (single && body.share) return json(res, 400, { error: 'scope' })
    const local = versionRow || single ? null : localManifest(dir)
    const retained = versionRow || single ? '' : tokenOf(dir, local)
    const claim = shareOf(retained)
    const saved = claim ? records.read(shareKey(claim.hash)) : null
    const preferences = saved?.preferences
    // 开源改写件：许可、出处跟着设计目录走（整套、只打一屏、打旧版本都一样），表单和上次填的都不算
    const lock = licenseLock(dir, [registered, library.get(dir)]) // 单个文件那条记录没有安装来源：再按设计目录找一次
    // 分享向导的上次参数留在作品之外，原始设计清单只供读取。
    if (body.info === true) {
      const pick = (v) => (v && typeof v === 'object' ? String(v[lang(body)] || v.zh || v.en || '') : '')
      const v = vocabNow()
      const meta = preferences || local || {}
      const known = (k, max) => (Array.isArray(meta[k]) ? meta[k].filter((x) => v[k].some((y) => y.id === x)).slice(0, max) : [])
      const prepared = saved?.file ? records.read(zipKey(saved.file)) : null
      return json(res, 200, {
        title: pick(meta.title) || manifestTitle(dir) || path.basename(dir), description: pick(meta.description),
        license: lock ? lock.license : meta.license === 'CC-BY-4.0' ? 'CC-BY-4.0' : 'CC0-1.0', lock, share: claim, screens: screens.length,
        categories: known('categories', 2), tags: known('tags', 8), designLang: DESIGN_LANGS.includes(meta.lang) ? meta.lang : '', vocab: v,
        prepared: prepared ? { ...prepared.result, path: saved.file, share: prepared.share, issue: knownIssue(prepared), progress: progressOf(prepared) } : null,
        uploads: Object.values(saved?.uploads || {}),
      })
    }
    const share = body.share === true
    const license = lock ? lock.license : (body.license || (share ? preferences?.license : '')) === 'CC-BY-4.0' ? 'CC-BY-4.0' : 'CC0-1.0'
    // 分享到市场：四个确认都要勾，包里只带认领记号的指纹。
    if (share && !['own', 'brand', 'private', 'rules'].every((k) => body.agree && body.agree[k] === true)) return json(res, 400, { error: 'agree' })
    const token = share ? retained || crypto.randomBytes(16).toString('hex') : ''
    if (share && !retained) records.write(dirKey(dir), { token })
    const shareHash = token ? shareHashOf(token) : ''
    let p
    try {
      const language = lang(body)
      const prefill = (k) => preferences?.[k]?.[language] || preferences?.[k]?.zh || preferences?.[k]?.en || ''
      p = packDesign(dir, {
        screens, version, license, archived, versionRow, single,
        dependencies: single && !archived ? fileDependencies(dir, screens[0]) : null,
        settings: versionRow?.settings || (matchingActive ? snap.pageSettings : undefined),
        author: license === 'CC-BY-4.0' ? String(body.author || (share ? preferences?.author?.name : '') || '') : '',
        mode: share ? 'share' : 'zip', lang: language,
        title: share ? String(body.title || prefill('title')) : '',
        description: share ? String(body.description || prefill('description')) : '',
        ...(share ? shareMeta(body, preferences) : {}), shareHash,
        secrets: [...new Set([token, retained, local?.shareToken].filter(Boolean))],
        inherit: lock || (() => { try { return fs.readdirSync(dir).some((n) => n.toLowerCase() === 'attribution.md') ? { attribution: true } : null } catch { return null } })(),
      })
    } catch (e) {
      log(e)
      return json(res, 500, { error: e.message })
    }
    // 分享前体检：断网开出来量一遍（同机器人那套），机器人会拒的先在这拦住；没装 Chrome 就跳过（机器人那边还会查）
    const flags = [...p.flags]
    if (share && p.ok) {
      const browser = studio && studio.browser
      if (!browser || typeof browser.available !== 'function' || !browser.available()) flags.push({ code: 'noRender', msg: lang(body) === 'en' ? 'Chrome not found, so the layout check was skipped; the review bot will run it after you submit' : '没找到 Chrome，没做分享前体检；投稿后机器人会查' })
      else {
        const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ddp-share-'))
        try {
          for (const f of p.files) {
            const to = path.join(tmp, f.path)
            fs.mkdirSync(path.dirname(to), { recursive: true })
            fs.writeFileSync(to, f.data)
          }
          const r = await render(tmp, { screens: p.manifest.screens.map((x) => x.file), kind: p.manifest.kind || 'web', shots: false, browser, qr: true })
          // 像是有二维码：先提醒（插件不解码）；真能扫出来的，机器人会退回
          flags.unshift(...(r.qrLike || []).slice(0, 5).map((x) => ({ code: 'qr', x: x.file, msg: lang(body) === 'en' ? `"${x.file}" seems to contain a QR code: the gallery does not accept scannable QR codes, so replace it with a placeholder square (otherwise the review bot will send it back)` : `「${x.file}」里像是有二维码：市场不收能扫的二维码，换成一个占位方块（不然机器人会退回）` })))
          for (const x of r.hard || []) p.errors.push({ code: 'hard', x: x.file, sev: 'error', msg: hardMsg(x, lang(body) === 'en') })
          // 开不出来的屏：机器人那边也会拒（同一套体检）
          for (const x of r.errors || []) p.errors.push({ code: 'render', x: x.file, sev: 'error', msg: lang(body) === 'en' ? `"${x.file}" could not be opened for the check (${String(x.error || '').slice(0, 80)}): open it on the canvas to see what is wrong, then try again` : `「${x.file}」没能打开量一遍（${String(x.error || '').slice(0, 80)}）：先在画布上打开看看哪里不对，再试一次` })
        } catch (e) {
          log(e)
          flags.push({ code: 'noRender', msg: lang(body) === 'en' ? 'The layout check could not run; the review bot will run it after you submit' : '分享前体检没跑成；投稿后机器人会查' })
        } finally {
          fs.rmSync(tmp, { recursive: true, force: true })
        }
        if (p.errors.length) p.ok = false
      }
    }
    flags.sort((a, b) => Number(PERSONAL_CODES.has(b.code)) - Number(PERSONAL_CODES.has(a.code))) // 个人信息的提醒排最前面
    const out = { ok: p.ok, errors: p.errors.slice(0, 60), more: Math.max(0, p.errors.length - 60), flags: flags.slice(0, 30), flagsMore: Math.max(0, flags.length - 30), notes: p.notes.filter((x) => x.code !== 'aiPhoto').slice(0, 60), aiPhotos: p.notes.filter((x) => x.code === 'aiPhoto').length, skipped: p.skipped, bytes: p.bytes, title: p.manifest.title, screens: p.manifest.screens.length }
    if (!p.ok) return json(res, 200, out)
    try {
      fs.mkdirSync(downloads, { recursive: true })
      const t = p.manifest.title
      const stem = slugOf(t.zh || t.en || path.basename(dir), 'design') + (versionRow ? '-v' + versionRow.n : '')
      let file = path.join(downloads, `${stem}.zip`)
      for (let i = 2; fs.existsSync(file) && i < 100; i++) file = path.join(downloads, `${stem}-${i}.zip`)
      const zip = zipOf(p)
      fs.writeFileSync(file, zip, { flag: 'wx' })
      exported.add(file)
      if (!share) return json(res, 200, { ...out, path: file, ...(versionRow ? { n: versionRow.n, at: versionRow.at } : {}) })
      const pack = packPrint(p.files)
      const sh = {
        ...shareOf(token), slug: slugFor(t.en, t.zh, path.basename(dir)), title: t.zh || t.en || '',
        license, pack, manualRef: pack.slice(0, 16), ...(lock ? { derivedFrom: p.manifest.derivedFrom || lock.derivedFrom } : {}),
      }
      records.write(zipKey(file), { dir, hash: shareHash, pack, share: sh, result: out, zipSha: crypto.createHash('sha256').update(zip).digest('hex') })
      const shareId = shareKey(shareHash)
      const previous = records.read(shareId)
      const { title, description, author, categories = [], tags = [], lang: designLang } = p.manifest
      records.write(shareId, { ...previous, file, preferences: { title, description, license, author, categories, tags, lang: designLang } })
      json(res, 200, { ...out, path: file, share: sh, issue: knownIssue({ pack }), progress: progressOf({ pack }) })
    } catch (e) {
      log(e)
      json(res, 500, { error: e.message })
    }
  }

  async function usezip(req, res) {
    if (!admit(req, res)) return
    if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' })
    let body
    try { body = await readBody(req, MAX_ZIP_BODY) } catch (e) { return json(res, 400, { error: e.message === 'too large' ? 'big' : e.message }) }
    const session = String(body.session || '')
    if (!session) return json(res, 400, { error: '缺 session' })
    const buf = Buffer.from(String(body.data || ''), 'base64')
    let prepared
    try {
      const { files } = readZip(buf)
      prepared = preparePack(files, { lang: lang(body) })
    } catch (e) {
      if (e instanceof ZipError) return json(res, 400, { error: 'zip', code: e.code, x: e.x })
      if (e instanceof UseError) return json(res, 400, { error: e.message, errors: (e.errors || []).slice(0, 40), more: Math.max(0, (e.errors || []).length - 40) })
      log(e)
      return json(res, 500, { error: e.message })
    }
    try {
      const name = String(body.name || '').replace(/\.zip$/i, '')
      const t = prepared.manifest.title
      const r = installPack(prepared, {
        base: baseFor(await sessionCwd(session), home),
        name: (t && (t.zh || t.en)) || name,
        trust: 'zip',
        from: { zip: [...name].slice(0, 80).join('') || 'design.zip' },
        library,
      })
      await tracker.setTarget(session, { kind: 'file', file: r.first, root: r.dir, directory: true }, { source: 'user', popup: false, kind: prepared.manifest.kind, size: prepared.manifest.size || '' })
      json(res, 200, { snap: tracker.snapshot(session), dir: r.dir, title: t, screens: r.screens, license: prepared.manifest.license, derivedFrom: typeof prepared.manifest.derivedFrom === 'string' ? prepared.manifest.derivedFrom.slice(0, 300) : '', kind: prepared.manifest.kind, flags: prepared.flags.slice(0, 20) })
    } catch (e) {
      log(e)
      if (e.code === 'worksUnavailable') return json(res, 503, { error: e.code })
      json(res, 500, { error: e.message })
    }
  }

  async function inspire(req, res) {
    if (!admit(req, res)) return
    if (req.method === 'GET') return json(res, 200, { items: inspiration.list(), trash: inspiration.trashList() })
    if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' })
    let body
    try { body = await readBody(req, MAX_IMG_BODY) } catch (e) { return json(res, 400, { error: e.message }) }
    try {
      let item = null
      if (body.op === 'addImage') item = inspiration.addImage({ name: body.name, data: Buffer.from(String(body.data || ''), 'base64') })
      else if (body.op === 'addUrl') item = inspiration.addUrl({ url: body.url, name: body.name })
      else if (body.op === 'addStyle') item = inspiration.addStyle({ name: body.name, style: body.style, mid: body.mid })
      else if (body.op === 'addMarket') item = inspiration.addMarket({ mid: body.mid, mtype: body.mtype, name: body.name })
      else if (body.op === 'addComponent') item = inspiration.addComponent({ mid: body.mid })
      else if (body.op === 'trashImage') inspiration.trashImage(String(body.id || ''))
      else if (body.op === 'restoreImage') inspiration.restoreImage(String(body.id || ''))
      else if (body.op === 'remove') inspiration.remove(String(body.id || ''))
      else return json(res, 400, { error: 'bad op' })
      json(res, 200, { item, items: inspiration.list(), trash: inspiration.trashList() })
    } catch (e) {
      json(res, 400, { error: e.message, code: e.code })
    }
  }

  function inspimg(req, res) {
    if (!admit(req, res)) return
    const id = new URL(req.url, 'http://x').searchParams.get('id') || ''
    const file = /^[0-9a-f]{16}$/.test(id) ? inspiration.imageFile(id) : null
    if (!file) return json(res, 404, { error: 'no such image' })
    const ext = path.extname(file).slice(1)
    res.writeHead(200, { 'Content-Type': ext === 'jpg' ? 'image/jpeg' : `image/${ext}`, 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff' })
    fs.createReadStream(file).on('error', () => res.end()).pipe(res)
  }

  // 一键投稿的错误：auth 要重新连 GitHub（不用 401，免得和 DSH 自己的登录混了）
  const ghFail = (res, e) => {
    if (!(e instanceof GhError)) { log(e); return json(res, 500, { error: 'device' }) }
    const code = ['auth', 'who', 'issueMismatch', 'alreadySubmitted', 'branchChanged'].includes(e.code) ? 409
      : e.code === 'busy' ? 429 : e.code === 'issueNumber' ? 400 : e.code === 'notUploaded' || e.status === 404 ? 404 : 502
    json(res, code, { error: e.code, msg: String(e.message || '').slice(0, 200), status: e.status || 0, ...(e.progress ? { progress: e.progress } : {}) })
  }

  /** GET：连没连 GitHub、正在等输的码；POST { op: start | cancel | logout } */
  async function ghauth(req, res) {
    if (!admit(req, res)) return
    if (req.method === 'GET') return json(res, 200, github.status())
    if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' })
    let body
    try { body = await readBody(req) } catch (e) { return json(res, 400, { error: e.message }) }
    try {
      if (body.op === 'start') return json(res, 200, await github.start())
      if (body.op === 'cancel') github.cancel()
      else if (body.op === 'logout') github.logout()
      else return json(res, 400, { error: 'bad op' })
      json(res, 200, github.status())
    } catch (e) { ghFail(res, e) }
  }

  async function submit(req, res) {
    if (!admit(req, res)) return
    if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' })
    let body
    try { body = await readBody(req) } catch (e) { return json(res, 400, { error: e.message }) }
    const op = body.op || 'submit'
    if (!['submit', 'verify', 'status', 'withdraw'].includes(op)) return json(res, 400, { error: 'bad op' })
    if (op === 'withdraw' && (typeof body.login !== 'string' || !/^[a-z0-9-]{1,39}$/i.test(body.login))) return json(res, 400, { error: 'loginRequired' })
    const file = String(body.path || '')
    const s = records.read(zipKey(file))
    if (!s || !reaches(s.dir)) return json(res, 404, { error: 'notShared' })
    const { pack, share } = s
    const { title, ref, slug, license, manualRef } = share
    const as = typeof body.login === 'string' ? body.login.slice(0, 39) : ''
    try {
      const previous = knownIssue(s)
      if (op === 'verify' || op === 'status') {
        const found = op === 'verify'
          ? await github.verify({ issue: body.issue, pack, manualRef, ref, previous })
          : previous && body.refresh === true ? await github.verify({ issue: previous.number, pack, previous }) : previous
        const issue = found && found !== previous ? rememberIssue(s, file, found) : found
        return json(res, 200, { ok: true, issue, progress: progressOf(s) })
      }
      if (op === 'withdraw') {
        if (previous) throw new GhError('alreadySubmitted')
        const progress = await github.withdraw({ pack, manualRef, as })
        rememberProgress(s, file, progress)
        return json(res, 200, { ok: true, progress })
      }
      // A manually verified issue also counts before invoking any write against GitHub.
      if (previous) {
        const issue = rememberIssue(s, file, await github.verify({ issue: previous.number, pack, previous }))
        return json(res, 200, { ok: true, ...issue, issue, again: true, progress: progressOf(s) })
      }
      let zip
      try {
        const st = fs.statSync(file)
        if (st.isFile()) {
          if (st.size > ZIP_MAX) throw new GhError('big')
          zip = fs.readFileSync(file)
        }
      } catch (e) { if (e instanceof GhError) throw e } // A deleted zip still allows status and withdrawal.
      if (!zip || crypto.createHash('sha256').update(zip).digest('hex') !== s.zipSha) return json(res, 404, { error: 'notShared' })
      const r = await github.submit({ zip, title, ref, slug, license, pack, manualRef, as })
      const issue = rememberIssue(s, file, { number: r.number, url: r.url, state: r.state || 'open', login: r.login })
      rememberProgress(s, file, r.progress)
      json(res, 200, { ok: true, ...r, issue })
    } catch (e) {
      if (e instanceof GhError) {
        rememberProgress(s, file, e.progress)
        e.progress ||= progressOf(s)
        if (e.progress?.issue) rememberIssue(s, file, e.progress.issue)
      }
      ghFail(res, e)
    }
  }

  return { works, workthumb, renderMarketThumb, pack, usezip, inspire, inspimg, ghauth, submit }
}
