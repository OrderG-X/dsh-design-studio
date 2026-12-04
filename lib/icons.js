import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { createHash } from 'node:crypto'
import { atomicWrite, designWriteScope } from './design-transactions.js'
import { tokenize } from './gallery/html.js'

export const ICONS_CACHE = process.env.DSH_DESIGN_ICONS_CACHE || path.join(os.homedir(), '.dsh', 'cache', 'dsh-design-studio', 'icons')
const hash = data => createHash('sha256').update(data).digest('hex')
const error = (code, message) => Object.assign(new Error(message), { code })
const weights = { tabler: ['outline', 'filled'], phosphor: ['regular', 'bold', 'fill'] }
function readJSON(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return null }
}

export function loadIconIndex(file = new URL('./icons-index.json', import.meta.url)) {
  const i = readJSON(file)
  if (i?.format !== 1 || i.package !== 'dsh-design-icons' || !/^\d+\.\d+\.\d+$/.test(i.version) || !Array.isArray(i.icons)) return null
  return i.icons.every(p => p && Object.hasOwn(weights, p.set) && weights[p.set].includes(p.weight)
    && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(p.name) && p.id === [p.set, p.name, p.weight].join('-')
    && p.file === 'icons/' + p.id + '.svg' && /^[a-f0-9]{64}$/.test(p.sha256)
    && Number.isInteger(p.size) && p.size > 0 && p.size < 65536 && Array.isArray(p.tags)) ? i : null
}

export function loadBuiltinIcons(file = new URL('./icons-builtin.json', import.meta.url)) {
  return readJSON(file) || {}
}
export const findIcon = (index, id) => {
  const clean = stripIc(id)
  return index?.icons.find(p => p.id === clean)
}
const normalize = s => String(s || '').normalize('NFKC').trim().toLowerCase()
const stripIc = s => normalize(s).replace(/^ic-/, '')
export function searchIcons(index, { query = '', set, weight, cat, builtinOnly, count = 12 } = {}) {
  const q = stripIc(query)
  const words = q.split(/[\s-]+/).filter(Boolean)
  const hits = []
  for (const p of index?.icons || []) {
    if ((set && p.set !== set) || (weight && p.weight !== weight) || (cat && p.cat !== cat) || (builtinOnly && !p.builtin)) continue
    const terms = [p.name, p.zh, ...p.tags].map(normalize)
    const primary = new Set([p.name, p.zh, ...p.tags.slice(0, 6)].map(normalize))
    const scores = words.map(w => primary.has(w) ? 10 : terms.includes(w) ? 4 : terms.some(t => t.includes(w)) ? 1 : 0)
    if (q !== p.id && scores.includes(0)) continue
    const exact = q === p.id ? 200 : q === p.name || q === p.zh ? 120 : primary.has(q) ? 80 : terms.includes(q) ? 30 : 0
    hits.push({ p, score: exact + scores.reduce((a, b) => a + b, 0) })
  }
  hits.sort((a, b) => b.score - a.score || Number(b.p.builtin) - Number(a.p.builtin) || a.p.name.length - b.p.name.length)
  return hits.slice(0, Math.max(1, Math.min(30, Math.floor(Number(count)) || 12))).map(h => h.p)
}

function alternatives(index, icon) {
  const terms = new Set(icon.tags.map(normalize))
  return index.icons.filter(p => p.builtin && p.id !== icon.id).map(p => {
    const shared = p.tags.filter(t => terms.has(normalize(t))).length
    const concept = p.name === icon.name || p.zh === icon.zh || terms.has(p.zh)
    return { id: p.id, score: Number(concept) * 100 + shared * 3 + Number(p.cat === icon.cat) * 2 }
  }).sort((a, b) => b.score - a.score).slice(0, 3).map(p => p.id)
}

const emptySprite = '<svg xmlns="http://www.w3.org/2000/svg" style="display:none"></svg>'
// Work with source offsets so comments, custom attributes, defs, and formatting survive.
function mergeSymbols(src, symbols) {
  const pending = new Map(symbols)
  const stack = []
  const edits = []
  let closed = false
  const malformed = () => error('sprite', '现有 icons.svg 结构不完整，无法合并。')
  for (const t of tokenize(src)) {
    const tag = t.tag
    if (!tag) continue
    if (tag.eof) throw malformed()
    if (t.type === 'tag') {
      if (!stack.length && (closed || tag.name !== 'svg')) throw malformed()
      const id = tag.name === 'symbol' && tag.attrs.find(a => a.name === 'id')?.value
      if (!tag.selfClosing) { stack.push({ name: tag.name, start: t.start, id }); continue }
      if (!stack.length) {
        edits.push([t.end - 2, t.end, '>' + [...pending.values()].join('\n') + '</svg>'])
        closed = true
      } else if (symbols.has(id)) { edits.push([t.start, t.end, pending.get(id) || '']); pending.delete(id) }
    } else if (t.type === 'endtag') {
      const item = stack.pop()
      if (item?.name !== tag.name) throw malformed()
      if (symbols.has(item.id)) { edits.push([item.start, t.end, pending.get(item.id) || '']); pending.delete(item.id) }
      if (!stack.length) { edits.push([t.start, t.start, [...pending.values()].join('\n')]); closed = true }
    }
  }
  if (stack.length || !closed) throw malformed()
  let boundary = src.length
  for (const [start, end, replacement] of edits.reverse()) {
    if (end > boundary) throw malformed()
    src = src.slice(0, start) + replacement + src.slice(end)
    boundary = start
  }
  return src
}

function destination(dir, allowed) {
  const denied = () => error('link', '图标目录或 icons.svg 超出可写范围，或包含不安全的链接。')
  if (!dir || typeof allowed !== 'function' || !allowed(dir)) throw denied()
  let probe = path.resolve(dir)
  while (!fs.lstatSync(probe, { throwIfNoEntry: false })) probe = path.dirname(probe)
  let real
  try { real = fs.realpathSync(probe) } catch { throw denied() }
  if (!allowed(real)) throw denied()
  const root = path.join(real, path.relative(probe, path.resolve(dir)))
  if (!allowed(root)) throw denied()
  const file = path.join(root, 'icons.svg')
  const stat = fs.lstatSync(file, { throwIfNoEntry: false })
  if (stat && (!stat.isFile() || stat.nlink !== 1 || stat.size > 2 * 1024 * 1024)) throw denied()
  return { root, file, stat }
}

export function createIcons({ market, index = loadIconIndex(), builtin = loadBuiltinIcons(), cacheDir = ICONS_CACHE, log = () => {}, now = Date.now } = {}) {
  const cache = path.join(cacheDir, index.version)
  let fetching, lastError, retryAt = 0
  const valid = (p, data) => data != null && Buffer.byteLength(data) === p.size && hash(data) === p.sha256
  function cached(p) {
    const file = path.join(cache, p.id + '.svg')
    for (const dir of [cacheDir, cache]) if (!fs.lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) return null
    const st = fs.lstatSync(file, { throwIfNoEntry: false })
    if (!st?.isFile() || st.size !== p.size) return null
    const data = fs.readFileSync(file)
    return valid(p, data) ? data.toString() : null
  }
  async function download() {
    const verified = await market.fetchPackage(index.package, index.version, {
      cap: 8 * 1024 * 1024, limits: { files: 2000, file: 65536, total: 12 * 1024 * 1024 },
      check(files) {
        const by = new Map(files.map(f => [f.path, f.data]))
        return index.icons.filter(p => !p.builtin).map(p => {
          const data = by.get(p.file)
          if (!valid(p, data)) throw error('mismatch', p.id + ' 校验失败')
          return [p, data]
        })
      },
    })
    for (const dir of [cacheDir, cache]) {
      fs.mkdirSync(dir, { recursive: true })
      if (!fs.lstatSync(dir).isDirectory()) throw error('link', '图标缓存目录包含软链接。')
    }
    for (const [p, data] of verified) atomicWrite(path.join(cache, p.id + '.svg'), data)
  }
  function ensure() {
    if (lastError && now() < retryAt) throw lastError
    fetching ||= download().then(() => {
      lastError = null
      retryAt = 0
    }).catch(e => {
      log(e)
      if (e.code === 'off') { lastError = null; retryAt = 0 }
      else { lastError = e; retryAt = now() + 60000 }
      throw e
    }).finally(() => { fetching = null })
    return fetching
  }
  function suggestForUnknown(rawId) {
    const stem = rawId.replace(/^(?:tabler|phosphor)-/, '').replace(/-(?:outline|filled|regular|bold|fill)$/, '')
    const hit = searchIcons(index, { query: stem.replace(/-/g, ' '), builtinOnly: true, count: 3 })
    if (hit.length) return hit.map(p => p.id)
    for (const part of stem.split('-').filter(w => w.length >= 2)) {
      const m = searchIcons(index, { query: part, builtinOnly: true, count: 3 })
      if (m.length) return m.map(p => p.id)
    }
    return index.icons.filter(p => p.builtin).slice(0, 3).map(p => p.id)
  }
  async function writeIconsSvg(dir, ids, allowed) {
    destination(dir, allowed)
    if (!Array.isArray(ids) || !ids.length || ids.length > 24) throw error('ids', '请提供 1 至 24 个图标 id。')
    const picks = [], unknown = []
    const seen = new Set()
    for (const raw of ids) {
      if (typeof raw !== 'string') throw error('ids', '图标 id 无效，请用 find_icons 查询。')
      const clean = stripIc(raw)
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(clean)) throw error('ids', '图标 id 无效，请用 find_icons 查询。')
      if (seen.has(clean)) continue
      seen.add(clean)
      const p = findIcon(index, clean)
      if (p) picks.push(p)
      else unknown.push(clean)
    }
    let issue
    if (picks.some(p => !p.builtin && !cached(p))) {
      try { await ensure() } catch (e) { issue = e }
    }
    const symbols = new Map(), written = [], missing = []
    for (const p of picks) {
      const svg = p.builtin ? builtin[p.id] : cached(p)
      if (!valid(p, svg)) {
        const reason = p.builtin ? '图标校验失败' : issue?.code === 'off' ? '素材库不联网' : issue?.code === 'mismatch' ? '图标校验失败' : '扩展包暂不可用'
        missing.push({ id: p.id, reason, alternatives: alternatives(index, p) })
        continue
      }
      symbols.set('ic-' + p.id, svg.replace('<svg xmlns="http://www.w3.org/2000/svg"', '<symbol id="ic-' + p.id + '"').replace('</svg>', '</symbol>'))
      written.push(p.id)
    }
    for (const id of unknown) missing.push({ id, reason: '未找到该图标 id', alternatives: suggestForUnknown(id) })
    if (written.length) {
      const { root, file, stat } = destination(dir, allowed)
      const scope = designWriteScope.getStore()
      if (scope && fs.realpathSync(scope.root) !== root) throw error('link', '图标目录不在当前设计事务内。')
      const prior = scope?.read ? scope.read('icons.svg') : stat ? fs.readFileSync(file) : null
      const next = mergeSymbols(prior == null ? emptySprite : prior.toString(), symbols)
      if (next !== prior?.toString()) {
        if (scope?.put) scope.put('icons.svg', Buffer.from(next))
        else { fs.mkdirSync(root, { recursive: true }); atomicWrite(file, next, stat ? stat.mode & 0o777 : 0o644) }
      }
    }
    return { written, missing }
  }
  return { index, writeIconsSvg }
}
