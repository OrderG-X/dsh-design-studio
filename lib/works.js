/**
 * 我的作品库（设计库 › 我的作品）和「哪些文件是别人做的」的记录。
 *
 *   <库>/works.json   { format: 1, works: [{ dir, title, kind, screens, added, updated, seen, pinned, trial, hidden, hiddenAt, trust, hashes, pastHashes, from }] }
 *     trust：'market'（设计库市场来的）/ 'zip'（拖进来的 zip）/ 不写（自己做的）
 *     trial：市场模板试用中；编辑或手动保留后移除
 *     hidden：用户「移出列表」了（只藏记录，不动文件夹，trust 也留着：藏起来的照样按别人做的预览）；
 *             之后又在这个目录上做设计（seen 比 hiddenAt 新）就重新显示
 *     hashes：别人做的那些 HTML 落地时的 sha256；文件内容还和它一样，预览时就加硬规矩（不准跑脚本、不准联网、不准跳走），
 *             模型改过（内容变了）就当用户自己的，恢复普通预览
 *     pastHashes：同一个目录以前装过的各版的 HTML 哈希（去重，留最近 PAST_MAX 个；就地更新时记下以前各版的、退回旧版前记下退回来的，这些页面照样加规矩。版本快照本身的预览见 strictVersions）
 *
 * 记录放在插件自己的数据目录（~/.dsh/dsh-design-studio/），不放设计目录：模型能写设计目录，信任记号不能让它改。
 * 测试时用环境变量 DSH_DESIGN_LIBRARY_DIR 换位置。
 */

import crypto from 'node:crypto'
import fs from 'node:fs'
import { resolveStudioPaths, userHome } from './paths.js'
import path from 'node:path'
import { directoryId, fileId } from './design-scope.js'

/** 一套装好的设计系统最多记多少个旧页面哈希（去重后；只有退回旧版、或就地更新时才会加） */
export const PAST_MAX = 4000

/** 旧哈希合进去：去重，新加的排最后（不会先被挤掉），现在这版的（cur）不用记，留最近 PAST_MAX 个 */
export function mergePast(old, add, cur = new Set()) {
  const ok = (h) => typeof h === 'string' && /^[0-9a-f]{64}$/.test(h)
  const all = [...(Array.isArray(old) ? old.flat() : []), ...(add || [])].filter(ok)
  const seen = new Set()
  const out = []
  for (let i = all.length - 1; i >= 0; i--) if (!seen.has(all[i]) && !cur.has(all[i])) { seen.add(all[i]); out.unshift(all[i]) }
  return out.slice(-PAST_MAX)
}

export const LIBRARY_DIR = resolveStudioPaths().libraryDir
const MAX_WORKS = 2000

export const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex')

/** 真实路径；还不存在的部分接在最近一层存在的目录的真实路径后面（/var → /private/var 这种也对得上） */
function realOf(p) {
  let cur = path.resolve(p)
  const rest = []
  for (let i = 0; i < 64; i++) {
    try { return path.join(fs.realpathSync(cur), ...rest.reverse()) } catch { /* 往上找 */ }
    const up = path.dirname(cur)
    if (up === cur) break
    rest.push(path.basename(cur))
    cur = up
  }
  return path.resolve(p)
}

export function createLibrary({ dir = LIBRARY_DIR, home: libraryHome = userHome(), log = () => {}, beforeMove = () => {} } = {}) {
  const file = path.join(dir, 'works.json')
  let cache = null
  let cacheKey = ''
  let hashSet = null // 所有「别人做的、还没改过」的 HTML 的 sha256
  let roots = null // 别人做的设计在哪些目录（真实路径）
  let sysRoots = null // 其中装好的设计系统
  let trustSig = '' // 上面三样的指纹（trustRev）

  function load({ forWrite = false } = {}) {
    let data, key
    try {
      const st = fs.statSync(file, { throwIfNoEntry: false })
      // 悬空链接、stat 与读取之间消失的文件都不当作新库。
      if (!st && fs.lstatSync(file, { throwIfNoEntry: false })) throw Error('作品索引不可用')
      key = st ? `${st.dev}:${st.ino}:${st.ctimeMs}:${st.mtimeMs}:${st.size}` : 'none'
      // 将要落盘的操作（包括 GET 同步会话）必须重读，不能拿旧缓存覆盖现在读不出的索引。
      if (!forWrite && cache && key === cacheKey) return cache
      data = st ? JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(fs.readFileSync(file))) : { works: [] }
      if (!Array.isArray(data?.works) || (data.format !== undefined && data.format !== 1)
        || data.works.some(w => typeof w?.dir !== 'string' || !w.dir
          || ['file', 'designId', 'workId'].some(k => w[k] != null && typeof w[k] !== 'string')
          || (w.trust != null && !['market', 'zip', ''].includes(w.trust))
          || (w.hashes != null && (typeof w.hashes !== 'object' || Array.isArray(w.hashes)))
          || (w.pastHashes != null && !Array.isArray(w.pastHashes)))) {
        throw Error('作品索引格式有误')
      }
      data.format = 1
    } catch (cause) {
      cache = hashSet = null
      log(cause)
      throw Object.assign(Error('作品索引读取失败', { cause }), { code: 'worksUnavailable' })
    }
    let upgraded = false
    for (const w of data.works) {
      if (w.designId && w.workId) continue
      w.scope = w.file ? 'file' : 'directory'
      w.designId ||= w.file ? fileId(realOf(w.file)) : directoryId(path.resolve(w.dir))
      w.workId ||= w.designId.split('-').at(-1)
      upgraded = true
    }
    if (upgraded) { save(data); return data }
    cache = data
    cacheKey = key
    hashSet = null
    roots = null
    sysRoots = null
    return data
  }

  function save(data) {
    cache = hashSet = null // 即使写入失败也不能让未保存的改动进入缓存
    data.works = data.works.slice(-MAX_WORKS)
    fs.mkdirSync(dir, { recursive: true })
    const tmp = `${file}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`
    let written = false
    try {
      fs.writeFileSync(tmp, JSON.stringify(data, null, 1), { flag: 'wx', mode: 0o600 })
      written = true
      fs.renameSync(tmp, file)
    } catch (e) {
      if (written || e.code !== 'EEXIST') try { fs.unlinkSync(tmp) } catch { /* 未创建或已移走 */ }
      throw e
    }
  }

  function index() {
    const data = load()
    if (hashSet) return
    hashSet = new Set()
    roots = new Set()
    sysRoots = new Set()
    for (const w of data.works) {
      if (w.trust !== 'market' && w.trust !== 'zip') continue
      roots.add(realOf(w.dir))
      if (w.kind === 'system') sysRoots.add(realOf(w.dir))
      for (const h of [...Object.values(w.hashes || {}), ...(Array.isArray(w.pastHashes) ? w.pastHashes.flat() : [])]) if (typeof h === 'string' && /^[0-9a-f]{64}$/.test(h)) hashSet.add(h)
    }
    trustSig = sha256([[...hashSet].sort().join(','), [...roots].sort().join(','), [...sysRoots].sort().join(',')].join('|')).slice(0, 16)
  }

  /**
   * 「哪些算别人做的」现在的指纹：只随信任相关的记录变（装了、退回旧版记下的、删了），
   * 「我的作品」里记个打开时间这种不算。远程看的右侧栏拿它判断留着的打包结果还能不能用
   */
  function trustRev() {
    index()
    return trustSig
  }

  /** 这份 HTML 是不是别人做的、还没改过（要加硬规矩预览） */
  function strictHtml(buf) {
    index()
    return hashSet.size > 0 && hashSet.has(sha256(buf))
  }

  /**
   * 2.0 项目规矩：这套设计（按目录）的 rules.md 是不是别人的设计带来的、原样没改（buf = 现在的内容，没有给 null）。
   * 只比这套自己记下的（别的设计里一模一样的字不算）。新装的落地时记了 rules.md 的哈希（包里没有记空串）；
   * 旧版本装的没记过：2.0 之前没有项目规矩，第一次看到时目录里已有的 rules.md 只可能是包里带的（或市场更新写的），
   * 补记它的哈希；那时没有就记空串，以后用户写的都算用户的。设计系统更新前那几版的也算（pastHashes）
   */
  function rulesFromPackage(root, buf) {
    const w = get(root)
    if (!w || (w.trust !== 'market' && w.trust !== 'zip')) {
      // 没登记成导入的、却带着导入来源（导入的设计整个复制了一份、拿到别的电脑上；设计系统 system.json 记着市场来源）：
      // 核对不了是不是原样，规矩先当模板作者的；用户在右侧栏存过这一版就算采纳（adoptRules）。自己从头做的设计没有来源记录，算用户的
      if (!buf) return false
      if (w && mineOf(w).includes(sha256(buf))) return false
      return importedFrom(root)
    }
    const key = Object.keys(w.hashes || {}).find((k) => /^rules\.md$/i.test(k))
    let rec = key ? w.hashes[key] : null
    if (rec === null) {
      let cur = null
      try { cur = fs.readFileSync(path.join(root, 'rules.md')) } catch { /* 没有 */ }
      rec = cur ? sha256(cur) : ''
      put(root, { hashes: { ...(w.hashes || {}), 'rules.md': rec } })
    }
    if (!buf) return false
    const h = sha256(buf)
    return (!!rec && rec === h) || (Array.isArray(w.pastHashes) && w.pastHashes.flat().includes(h))
  }

  /** 用户采纳过的几版规矩的哈希（旧数据是一个字符串） */
  function mineOf(w) {
    const m = w && w.rulesMine
    return Array.isArray(m) ? m : typeof m === 'string' && m ? [m] : []
  }

  /**
   * 目录里写着从哪导入的吗：design.json 的 from（导入时写的）、system.json 的 market（装设计系统时写的）。
   * 带 BOM 的也认；文件在、却解析不了的，看原文里有没有这个键（宁可当模板的，别把作者的话当用户要求）
   */
  function importedFrom(root) {
    const obj = (f, k) => {
      let raw
      try { raw = fs.readFileSync(path.join(root, f), 'utf8').replace(/^\uFEFF/, '') } catch { return false }
      try { const m = JSON.parse(raw); return !!m && typeof m[k] === 'object' && m[k] !== null && !Array.isArray(m[k]) } catch { return new RegExp(`"${k}"\\s*:\\s*\\{`).test(raw) }
    }
    return obj('design.json', 'from') || obj('system.json', 'market')
  }

  /** 用户在右侧栏存了这套的规矩：记下这一版（带导入来源的副本，存过的那版算用户采纳的） */
  function adoptRules(root) {
    let buf = null
    try { buf = fs.readFileSync(path.join(root, 'rules.md')) } catch { /* 清空了 */ }
    const w = get(root)
    if (w && (w.trust === 'market' || w.trust === 'zip')) return // 登记过的导入按落地时的哈希认，改过就是用户的
    if (!buf) return // 清空了：下次有人写的规矩照样先看来源
    const h = sha256(buf)
    const mine = mineOf(w).filter((x) => x !== h)
    // 存过的每一版都记着（最多 50 版）：从版本里退回自己存过的旧版，还认得是自己的
    put(root, { rulesMine: [...mine, h].slice(-50) })
  }

  /** 这个目录（或它里面）是别人做的设计吗（SVG 当页面打开时也加规矩） */
  function strictRoot(root) {
    index()
    if (!roots.size) return false
    const r = realOf(root)
    for (const x of roots) if (r === x || r.startsWith(x + path.sep)) return true
    return false
  }

  /**
   * 这个目录（或它里面）是装好的别人的设计系统吗：它的旧版本快照里的页面一律加规矩
   * （系统会就地更新，旧版本里哪些页面是别人原样的，不靠记下的哈希猜）
   */
  function strictVersions(root) {
    index()
    if (!sysRoots.size) return false
    const r = realOf(root)
    for (const x of sysRoots) if (r === x || r.startsWith(x + path.sep)) return true
    return false
  }

  /**
   * 从版本记录退回旧版之前：退回来的页面在装好的别人的设计系统目录里 → 它们的哈希记进那套的 pastHashes
   * （和旧版本快照预览一样，一律按别人做的加规矩；之后再改过就是自己的）。不是这种目录 → false
   */
  function addPast(root, hashes) {
    const r = realOf(root)
    const data = load()
    const w = data.works.find((x) => (x.trust === 'market' || x.trust === 'zip') && x.kind === 'system' && (r === realOf(x.dir) || r.startsWith(realOf(x.dir) + path.sep)))
    if (!w) return false
    const past = mergePast(w.pastHashes, hashes, new Set(Object.values(w.hashes || {})))
    put(w.dir, { pastHashes: past.length ? past : undefined })
    return true
  }

  /** 找一套（按目录） */
  function get(d) {
    const r = realOf(d)
    return load().works.find(w => w.file ? realOf(w.file) === r : realOf(w.dir) === r) || null
  }

  /** 记一套（有就合并）：别人做的要带 trust 和 hashes */
  function put(d, info) {
    const data = load({ forWrite: true })
    const r = realOf(d)
    const now = Date.now()
    let w = data.works.find(x => x.file ? realOf(x.file) === r : realOf(x.dir) === r)
    if (!w) {
      const designId = newId(data.works, directoryId(r))
      w = { dir: path.resolve(d), designId, workId: designId.split('-').at(-1), scope: 'directory', added: now }
      data.works.push(w)
    }
    for (const [k, v] of Object.entries(info || {})) {
      if (v === undefined) delete w[k]
      else w[k] = v
    }
    w.updated = now
    save(data)
    return w
  }

  const newId = (works, preferred) => works.some(w => w.designId === preferred)
    ? preferred.split('-')[0] + '-' + crypto.randomBytes(8).toString('hex') : preferred

  function resolveTarget(target, { restore = false } = {}) {
    if (target.kind !== 'file') return target
    const r = realOf(target.root)
    const file = target.file ? path.join(r, path.basename(target.file)) : ''
    const records = load().works
    const byCurrent = w => w.file ? !target.directory && file && realOf(w.file) === file : target.directory && realOf(w.dir) === r
    const byAlias = w => restore && w.aliases?.includes(w.file ? file : r) && (w.file ? !target.directory : target.directory)
    const legacyMarket = restore && !target.scope && !target.designId && file && records.find(w =>
      !w.file && w.trust === 'market' && realOf(w.dir) === r && Object.hasOwn(w.hashes || {}, path.basename(file)))
    const w = records.find(w => w.designId === target.designId) || legacyMarket || records.find(byCurrent) || records.find(byAlias)
    if (!w) {
      const preferred = target.directory ? directoryId(r) : fileId(file)
      return { ...target, designId: newId(records, preferred) }
    }
    const root = realOf(w.dir) === r ? path.resolve(target.root) : w.dir
    let entry = file && path.join(root, path.basename(file))
    if (w.file) entry = path.join(root, path.basename(w.file))
    else if (!entry || !fs.existsSync(entry)) {
      let list
      try { list = fs.readdirSync(root, { withFileTypes: true }) } catch { list = [] }
      const first = list.find(d => d.isFile() && /^[^._].*\.html?$/i.test(d.name))
      entry = first ? path.join(root, first.name) : ''
    }
    return { ...target, root, file: entry, directory: !w.file, designId: w.designId }
  }

  /** 移出列表：只藏起来（不动文件夹；别人做的那份信任记录要留着，不然藏起来的设计就按普通预览了） */
  function hide(d) {
    const w = get(d)
    if (!w) return false
    put(d, { hidden: true, hiddenAt: Date.now(), pinned: undefined })
    return true
  }

  function promote(target) {
    if (!target) return false
    const r = realOf(target)
    const data = load({ forWrite: true })
    const i = data.works.findIndex(w => w.trial && realOf(w.file || w.dir) === r)
    if (i < 0) return false
    const works = data.works.slice()
    const w = { ...works[i], updated: Date.now() }
    delete w.trial
    works[i] = w
    save({ ...data, works })
    return true
  }

  /**
   * 设计台缓存里记着的会话（tracker 的 saved：会话 → { target, source, design, kind, at }）→ 补进作品库：
   * 本地文件、在做设计（模型调了预览工具 / 用户自己打开 / 记着 design）、目录还在、不是家目录或根目录
   * 已有的只更新最近一次看到的时间；藏起来的、后来又做过的重新显示。打开试用作品不改变 trial。有变化才写盘
   */
  function sync(saved, { home = libraryHome } = {}) {
    const data = load({ forWrite: true })
    const homeReal = realOf(home)
    let changed = false
    for (const rec of Object.values(saved || {})) {
      const t = rec?.target
      if (t?.kind !== 'file' || typeof t.root !== 'string') continue
      if (!(rec.design || rec.source === 'tool' || rec.source === 'user')) continue
      const r = realOf(t.root)
      if (r === homeReal || path.dirname(r) === r) continue
      const at = Number(rec.at) || 0
      const directory = t.directory || (!t.scope && !t.designId)
      const location = directory ? r : t.file && realOf(t.file)
      if (!location) continue
      const sameLocation = w => directory ? !w.file && realOf(w.dir) === r : w.file && realOf(w.file) === location
      let w = data.works.find(w => t.designId && w.designId === t.designId) || data.works.find(sameLocation)
      if (!w && !t.designId) w = data.works.find(w => w.aliases?.includes(location))
      if (!w) {
        try { if (directory ? !fs.statSync(r).isDirectory() : !fs.statSync(location).isFile()) continue } catch { continue }
        const designId = t.designId || newId(data.works, directory ? directoryId(r) : fileId(location))
        w = { dir: r, ...(directory ? {} : { file: location }), designId, workId: designId.split('-').at(-1),
          scope: directory ? 'directory' : 'file', added: at || Date.now(), seen: at, ...(rec.kind ? { kind: rec.kind } : {}) }
        data.works.push(w)
        changed = true
        continue
      }
      if (at > (w.seen || 0) + 60000 || (w.hidden && at > (w.hiddenAt || 0))) {
        w.seen = at
        if (rec.kind && !w.kind) w.kind = rec.kind
        if (w.hidden && at > (w.hiddenAt || 0)) { delete w.hidden; delete w.hiddenAt }
        changed = true
      }
    }
    if (changed) save(data)
    return changed
  }

  /** 文件夹挪走了、用户重新定位：记录搬到新目录（信任记号跟着走：按内容哈希认，内容没变照样算别人做的） */
  function move(from, to) {
    const data = load({ forWrite: true })
    const r = realOf(from)
    const i = data.works.findIndex(x => realOf(x.file || x.dir) === r)
    if (i < 0) return null
    const previous = data.works[i]
    const t = realOf(to)
    const stat = (p) => {
      try { return fs.statSync(p, { bigint: true }) } catch { return null }
    }
    const target = stat(t)
    const occupied = data.works.some((other, j) => {
      if (j === i) return false
      if (!!other.file !== !!previous.file) return false
      const otherDir = realOf(other.file || other.dir)
      if (otherDir === t) return true
      // 在不区分大小写的卷上，realpath 仍可能保留调用者提供的拼写。
      if (!target?.ino) return false
      const otherStat = stat(otherDir)
      return otherStat?.dev === target.dev && otherStat.ino === target.ino
    })
    if (occupied) {
      throw Object.assign(new Error('所选目录已有作品，请重新选择。'), { code: 'workDestinationConflict' })
    }
    beforeMove(previous, t)
    const w = { ...previous, dir: previous.file ? path.dirname(path.resolve(to)) : path.resolve(to), ...(previous.file ? { file: path.resolve(to) } : {}),
      aliases: [...new Set([...(previous.aliases || []), r])].filter(alias => alias !== t), updated: Date.now() }
    delete w.hidden
    delete w.hiddenAt
    const works = data.works.slice()
    works[i] = w
    save({ ...data, works })
    return w
  }

  function stagePast(root, hashes) {
    if (!hashes.length) return
    const w = get(root)
    const previous = w?.pastHashes
    if (!addPast(root, hashes)) return
    return () => put(root, { pastHashes: previous })
  }

  function checkAvailable() { load({ forWrite: true }) }

  return { checkAvailable, resolveTarget, stagePast, strictHtml, rulesFromPackage, adoptRules, strictRoot, strictVersions, trustRev, addPast, get, put, hide, promote, move, sync, list: () => load().works.slice(), file }
}
