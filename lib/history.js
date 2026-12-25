/**
 * 设计版本：本地文件预览的目录，每轮对话前后各存一份，能翻回去看、和现在对比、回到那一版。
 *
 *   <base>/<目录哈希>/index.json          [{ n, at, label, files: { 相对路径: sha1 } }]，旧的在前
 *   <base>/<目录哈希>/objects/<sha1>      文件内容（按内容存，几版之间没改的文件只存一份）
 *
 * 只存做设计用的文件（HTML / CSS / JS / 图片 / 字体，单个 ≤ 2MB，一共 ≤ 30MB、≤ 300 个），
 * 跳过 node_modules、.git、隐藏目录、exports/（导出的图片）和 refs/（参考图）。目录太大（多半是整个项目）就不存。
 */
import fs from 'node:fs'
export { designWriteScope } from './design-transactions.js'

import path from 'node:path'
import crypto from 'node:crypto'
import { bundle, dataAssets, srcsetParts } from './bundle.js'
import { tokenize } from './gallery/html.js'
import { scanCss } from './gallery/css.js'
import { expandPreview } from './comp-io.js'
import { designOf, originalOf, metaOfFile, parseMeta } from './look.js'
import { portablePages } from './page-settings.js'
import { PAGE_SETTINGS, SIDE_PAGE_SETTINGS, pageSettingsBytes, readPageSettingsBytes } from './design-page-settings.js'
import { atomicWrite, readItem, studioError } from './design-transactions.js'
import { isLibFontRel } from './fonts.js'
import { versionAction } from './edits.js'
import { MOCK_FILE, mockOfBuf } from './mock.js'

const KEEP_EXT = /\.(html?|css|m?js|json|svg|txt|md|png|jpe?g|webp|gif|avif|ico|woff2?|ttf|otf)$/i
const SKIP_DIR = /^(node_modules|\.git|\.next|\.cache|\.turbo|dist|build|exports|refs|handoff)$|^\./
const MAX_FILE = 2 * 1024 * 1024
const MAX_TOTAL = 30 * 1024 * 1024
const MAX_FILES = 300
const MAX_SCAN = 3000 // 最多看这么多个目录项，再多就当不是设计目录
const MAX_DEPTH = 3
const MAX_VERSIONS = 40

const HASH = /^[0-9a-f]{40}$/
const sharedFiles = new Set(['design.json', 'system.json', 'tokens.css', 'tweaks.json', MOCK_FILE, 'rules.md', 'annotations.json', 'fix-notes.json'])

const sha1 = (buf) => crypto.createHash('sha1').update(buf).digest('hex')

/** 某一版里这个文件的内容哈希：只认它自己的键（toString / __proto__ 这种名字不会摸到原型上去），格式不对给 null */
function hashOf(v, key) {
  const files = v && v.files
  if (!files || typeof files !== 'object' || !Object.hasOwn(files, key)) return null
  return typeof files[key] === 'string' && HASH.test(files[key]) ? files[key] : null
}

/** dest 写下去会落在哪个真实目录里（还没建的几层往上找已有的那层）；那层是坏掉的软链接给 null */
function realParent(dest) {
  let dir = path.dirname(dest)
  for (;;) {
    try { fs.lstatSync(dir); break } catch { /* 还没有这一层 */ }
    const up = path.dirname(dir)
    if (up === dir) return null
    dir = up
  }
  try { return fs.realpathSync(dir) } catch { return null }
}

/** 目录里要存的文件 → { 相对路径: 绝对路径 }；不像设计目录（太大）给 null */
export function collect(root) {
  const out = {}
  let scanned = 0
  let count = 0
  let total = 0
  const walk = (dir, rel, depth) => {
    let list
    try { list = fs.readdirSync(dir, { withFileTypes: true }) } catch { return true }
    for (const d of list) {
      if (++scanned > MAX_SCAN) return false
      const r = rel ? rel + '/' + d.name : d.name
      const abs = path.join(dir, d.name)
      if (d.isDirectory()) {
        if (SKIP_DIR.test(d.name) || depth >= MAX_DEPTH) continue
        if (!walk(abs, r, depth + 1)) return false
        continue
      }
      if (!d.isFile() || d.name.startsWith('.') || !KEEP_EXT.test(d.name)) continue
      if (isLibFontRel(r)) continue // 字体库复制进来的字体（#31）：库里随时能再拿，不占版本记录的空间
      let st
      try { st = fs.statSync(abs) } catch { continue }
      if (st.size > MAX_FILE) continue
      if (++count > MAX_FILES || (total += st.size) > MAX_TOTAL) return false
      out[r] = abs
    }
    return true
  }
  return walk(root, '', 0) ? out : null
}

/** Read only dependencies reachable from the opened HTML. They are never write targets. */
export function fileDependencies(root, entry) {
  const found = {}
  let total = 0
  const read = rel => {
    if (!rel || !KEEP_EXT.test(rel) || rel.split('/').some(part => SKIP_DIR.test(part))) return null
    if (/\.html?$/i.test(rel) && rel !== entry && !rel.startsWith('components/')) return null
    const abs = path.join(root, rel)
    let item
    try { item = readItem(root, rel) } catch { return null }
    if (!item.data || item.data.length > MAX_FILE) return null
    if (!Object.hasOwn(found, rel)) {
      if (Object.keys(found).length >= MAX_FILES || total + item.data.length > MAX_TOTAL) return null
      total += item.data.length
      found[rel] = abs
    }
    return item.data
  }
  const source = read(entry)
  if (source) {
    const expanded = expandPreview(source.toString('utf8'), read, entry).html
    bundle(expanded, { key: entry, read, base: 'http://localhost/' + encodeURIComponent(entry) })
    if (/\b(?:data-mock(?:-|=)|mock\.|\$mock\b)/i.test(expanded)) read('mock.json')
  }
  return found
}

// Scan literal module specifiers only. Skip comments and strings as whole tokens.
function moduleRefs(source, reference) {
  const lex = /\/\/[^\r\n]*|\/\*[\s\S]*?\*\/|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|`(?:\\[\s\S]|[^`\\])*`|[\w$]+|[^\s]/g
  const regex = /\/(?:\\[^\n\r]|\[(?:\\[^\n\r]|[^\]\\\n\r])*\]|[^/\[\\\n\r])+\/[a-z]*/y
  const tokens = []
  for (let match; (match = lex.exec(source));) {
    const [token] = match
    if (/^\/[/\*]/.test(token)) continue
    if (token === '/' && /^(?:|[=(\[{,:;!?&|]|return|throw|case|yield)$/.test(tokens.at(-1) || '')) {
      regex.lastIndex = match.index
      const literal = regex.exec(source)
      if (literal) { tokens.push(literal[0]); lex.lastIndex = regex.lastIndex; continue }
    }
    tokens.push(token)
  }
  const local = token => /^["']\.{0,2}\/(?!\/)/.test(token || '')
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i], next = tokens[i + 1]
    if ((token !== 'import' && token !== 'export') || tokens[i - 1] === '.') continue
    if (token === 'import' && (next === '(' || /^["']/.test(next || ''))) {
      const spec = next === '(' ? tokens[i + 2] : next
      if (local(spec) && (next !== '(' || [')', ','].includes(tokens[i + 3]))) reference(spec.slice(1, -1))
      continue
    }
    if (token === 'export' && next !== '*' && next !== '{') continue
    for (let j = i + 1; j < tokens.length && /^[\w$*{},]+$/.test(tokens[j]); j++) {
      if (tokens[j] !== 'from' || !/^["']/.test(tokens[j + 1] || '')) continue
      if (local(tokens[j + 1])) reference(tokens[j + 1].slice(1, -1))
      break
    }
  }
}

// Derive write ownership using only the archived bytes.
function archivedDependencies(files, screens, missing) {
  const owned = new Set()
  const visited = new Set()
  const expanding = new Set()
  const origin = 'https://design.invalid'
  const fileUrl = key => new URL('/' + key.split('/').map(encodeURIComponent).join('/'), origin)
  function visit(key, base = fileUrl(key)) {
    if (!files.has(key)) { missing.add(key); return }
    owned.add(key)
    const id = key + '|' + base.href
    if (visited.has(id)) return
    visited.add(id)
    const reference = raw => {
      if (!raw || /^\s*(?:#|\?|\/\/|[a-z][\w+.-]*:)/i.test(raw)) return
      let url, rel
      try { url = new URL(raw, base); rel = decodeURIComponent(url.pathname.slice(1)) } catch { return }
      if (url.origin !== origin || !rel || rel.split('/').some(part => !part || part === '..' || part === '.')) return
      if (!/\.html?$/i.test(rel)) visit(rel)
    }
    const css = source => { for (const { url } of scanCss(source, { importUrls: true }).refs) reference(url) }
    if (/\.css$/i.test(key)) { css(files.get(key).toString('utf8')); return }
    if (/\.m?js$/i.test(key)) { moduleRefs(files.get(key).toString('utf8'), reference); return }
    if (!/\.(?:html?|svg)$/i.test(key)) return
    const tokens = tokenize(files.get(key).toString('utf8'))
    const baseHref = tokens.find(t => t.type === 'tag' && t.tag.name === 'base' && t.tag.attrs.some(a => a.name === 'href'))
    if (baseHref) {
      try { base = new URL(baseHref.tag.attrs.find(a => a.name === 'href').value, base) } catch { return }
    }
    let inlineModule = false
    for (const token of tokens) {
      if (token.type === 'text' && token.raw === 'style') { css(token.text); continue }
      if (token.type === 'text' && token.raw === 'script' && inlineModule) { moduleRefs(token.text, reference); continue }
      if (token.type !== 'tag') continue
      const { name, attrs } = token.tag
      const a = Object.fromEntries(attrs.filter(a => !a.dup && !a.unknown.length).map(a => [a.name, a.value]))
      if (name === 'script') inlineModule = !a.src && a.type?.trim().toLowerCase() === 'module'
      if (a.style) css(a.style)
      if (name === 'link' && (a.rel || '').split(/\s+/).some(r => /^(?:stylesheet|icon|preload|modulepreload|manifest)$/i.test(r))) reference(a.href)
      if (['img', 'script', 'source', 'audio', 'video', 'track', 'embed'].includes(name) || (name === 'input' && a.type?.toLowerCase() === 'image')) reference(a.src)
      if (name === 'img' || name === 'source') for (const [url] of srcsetParts(a.srcset || '')) reference(url)
      if (name === 'video') reference(a.poster)
      if (name === 'image' || name === 'use') reference(a.href || a['xlink:href'])
      if (name === 'object') reference(a.data)
      if (/^c-[a-z][\w-]*$/.test(name)) {
        const component = 'components/' + name.slice(2) + '.html'
        if (files.has(component) && !expanding.has(component)) {
          expanding.add(component)
          visit(component, base)
          expanding.delete(component)
        }
      }
    }
  }
  for (const key of screens) visit(key)
  const mock = mockOfBuf(files.get(MOCK_FILE))
  if (mock && !mock.err) dataAssets(mock.data, key => { visit(key); return null })
  return owned
}

export function historicalViewports(screens, settings, fileOf, defaults = {}, legacyViewport = {}) {
  return Object.fromEntries(screens.map(key => {
    const row = settings?.screens?.[key]
    const file = fileOf(key)
    const meta = file ? metaOfFile(file) : ''
    const declared = parseMeta(meta)
    const result = row?.followSource ? originalOf(defaults, meta)
      : row?.current ? designOf(row.current, () => meta)
      : row?.original ? designOf(row.original, () => meta)
      : designOf(declared.kind || declared.size ? defaults : { ...legacyViewport, ...defaults }, () => meta)
    const [w, h] = result.size
    const os = /\b(?:windows|win(?:10|11)?)\b/i.test(meta) ? 'win' : defaults.os || ''
    return [key, { kind: result.kind, w, h, os, ...(result.auto ? { auto: true } : {}), ...(defaults.view ? { view: defaults.view } : {}) }]
  }))
}

/** 两版之间改了哪些文件（新增、改了、删了） */
export function diffFiles(a = {}, b = {}) {
  const changed = []
  for (const k of Object.keys(b)) if (a[k] !== b[k]) changed.push(k)
  for (const k of Object.keys(a)) if (!(k in b)) changed.push(k)
  return changed.sort()
}

/**
 * @param opts.base 存放目录
 * @param opts.now  取时间（测试用）
 */
export function createHistory({ base, now = Date.now, log = () => {}, findDesign = () => null }) {
  const legacyDir = root => path.join(base, sha1(path.resolve(root)).slice(0, 16))
  const rootOf = ref => typeof ref === 'string' ? ref : ref.root
  const dirOf = ref => {
    const designId = (typeof ref === 'string' ? findDesign(ref) : ref.designId) || ''
    if (!/^(?:file|directory)-[0-9a-f]{16}$/.test(designId)) return legacyDir(rootOf(ref))
    const stable = path.join(base, designId.startsWith('directory-') ? designId.slice(10) : designId)
    return stable
  }
  const skipKey = ref => dirOf(ref)
  const skips = new Map() // root → { at }：最近一次因为目录太大没存成（存成了 / 没改动就清掉），版本面板据此提示

  function readIndex(dir, forWrite = false) {
    const file = path.join(dir, 'index.json')
    let data
    try {
      data = fs.readFileSync(file, 'utf8')
    } catch (e) {
      if (e.code === 'ENOENT' && !fs.lstatSync(file, { throwIfNoEntry: false })) return []
      throw e
    }
    const rows = JSON.parse(data)
    if (!Array.isArray(rows) || rows.some((v, i) => !Number.isSafeInteger(v?.n) || v.n <= (i ? rows[i - 1].n : 0)
      || !v.files || typeof v.files !== 'object' || Array.isArray(v.files))) throw Error('版本索引格式有误')
    // 只读预览仍可访问未损坏的文件；引用不完整的索引不能用来决定清理范围。
    if (forWrite && rows.some(v => Object.keys(v.files).some(key => !hashOf(v, key)))) throw Error('版本文件索引有误')
    return rows
  }

  const load = ref => {
    try { return readIndex(dirOf(ref)) } catch (e) { log(e); return [] }
  }

  function save(dir, list) {
    fs.mkdirSync(dir, { recursive: true })
    const tmp = path.join(dir, `index.json.${process.pid}.tmp`)
    fs.writeFileSync(tmp, JSON.stringify(list))
    fs.renameSync(tmp, path.join(dir, 'index.json'))
  }

  function migrateLegacy(root, ref) {
    const source = legacyDir(root), destination = dirOf(ref)
    if (source === destination) return
    try {
      const legacySource = path.basename(source)
      const legacy = readIndex(source, true).filter(row => !row.screens)
      if (!legacy.length) return
      const current = readIndex(destination, true)
      const imported = new Set(current.filter(v => v.legacySource === legacySource).map(v => v.legacyNumber))
      const pending = legacy.filter(v => !imported.has(v.n))
      if (!pending.length) return
      const objects = path.join(destination, 'objects')
      fs.mkdirSync(objects, { recursive: true })
      let n = current.at(-1)?.n || 0
      const copied = new Set()
      for (const v of pending) {
        for (const key of Object.keys(v.files)) {
          const hash = hashOf(v, key)
          if (!hash) throw Error('旧版本文件索引有误：' + key)
          if (copied.has(hash)) continue
          const bytes = fs.readFileSync(path.join(source, 'objects', hash))
          if (sha1(bytes) !== hash) throw Error('旧版本文件校验失败：' + key)
          const file = path.join(objects, hash)
          if (!fs.existsSync(file) || !fs.readFileSync(file).equals(bytes)) atomicWrite(file, bytes)
          copied.add(hash)
        }
        n = Math.max(n + 1, v.n)
        current.push({ ...v, n, legacySource, legacyNumber: v.n })
      }
      save(destination, current)
    } catch (e) { log(e) }
  }

  /** 旧版本删掉后，没人用的文件内容一起清掉 */
  function gc(objDir, list) {
    const keep = new Set()
    for (const v of list) for (const h of Object.values(v.files)) keep.add(h)
    let names = []
    try { names = fs.readdirSync(objDir) } catch { return }
    for (const n of names) if (!keep.has(n)) fs.rmSync(path.join(objDir, n), { force: true })
  }

  /**
   * 存一版：和最近一版一模一样就不存。
   * @returns 新的一版 { n, at, label, files } / null（没变、不像设计目录、出错）
   */
  function snapshot(root, label = '', by = '', scope) {
    try {
      return take(root, label, false, by, scope)
    } catch (e) {
      log(e)
      return null
    }
  }

  /** snapshot 的本体：出错直接抛；strict 时目录太大（存不下）也抛 */
  function take(ref, label, strict, by = '', scope) {
    const root = rootOf(ref)
    const found = scope?.scope === 'file' ? fileDependencies(root, scope.entry) : collect(root)
    if (!found) skips.set(skipKey(ref), { at: now() })
    if (!found && strict) throw new Error('目录太大（多半是整个项目），存不了现在的样子')
    if (!found || !scope && !Object.keys(found).length) return null
    skips.delete(skipKey(ref))
    if (scope?.scope === 'directory') {
      for (const key of Object.keys(found)) {
        if (/^[^/]+\.html?$/i.test(key) && !scope.pages.includes(key)) delete found[key]
      }
      if (scope.settingsPresent && scope.settingsFile === SIDE_PAGE_SETTINGS) found[SIDE_PAGE_SETTINGS] = path.join(root, SIDE_PAGE_SETTINGS)
    }
    // 先确认完整的版本记录可读，再写快照、裁剪版本或清理对象。
    const dir = dirOf(ref)
    const list = readIndex(dir, true)
    const objDir = path.join(dir, 'objects')
    fs.mkdirSync(objDir, { recursive: true })
    const files = {}
    for (const [rel, abs] of Object.entries(found)) {
      let buf
      try { buf = fs.readFileSync(abs) } catch (e) { if (strict) throw e; continue }
      const h = sha1(buf)
      const obj = path.join(objDir, h)
      if (!fs.existsSync(obj)) atomicWrite(obj, buf)
      files[rel] = h
    }
    const last = list[list.length - 1]
    const metadata = scope ? {
      screens: scope.pages,
      ...(scope.pages.some(key => !Object.hasOwn(files, key)) ? { incomplete: scope.pages.filter(key => !Object.hasOwn(files, key)) } : {}),
      owned: scope.owned.filter(key => Object.hasOwn(files, key)),
      managed: Object.keys(files).filter(key => sharedFiles.has(key) || scope.managed?.includes(key)),
      settings: portablePages(scope.settings, scope.pages),
    } : {}
    if (scope) {
      metadata.viewports = historicalViewports(metadata.screens, metadata.settings, key => found[key], scope)
      if (Object.hasOwn(metadata.settings, 'devices')) metadata.devices = metadata.settings.devices
      if (scope.scope === 'directory') metadata.settingsFile = scope.settingsPresent ? scope.settingsFile : null
      if (scope.display) metadata.display = scope.display
    }
    const prev = last && Object.fromEntries(Object.keys(metadata).map(key => [key, last[key]]))
    if (last && !diffFiles(last.files, files).length && JSON.stringify(prev) === JSON.stringify(metadata)) return null
    // by：谁改出来的这一版（ai 模型这一轮改完、me 手调写回、pre 手调写回之前；空的是这轮开始前 / 回退前）
    const v = { n: last ? last.n + 1 : 1, at: now(), label: String(label || '').slice(0, 80), ...(by ? { by: String(by) } : {}), files, ...metadata }
    list.push(v)
    // Imported alias archives retain their own quota, even if the destination is already full.
    const regular = list.filter(v => !v.legacySource)
    const cut = new Set(regular.slice(0, Math.max(0, regular.length - MAX_VERSIONS)))
    const retained = cut.size ? list.filter(v => !cut.has(v)) : list
    save(dir, retained)
    if (cut.size) {
      try {
        if (retained.every(v => Object.keys(v.files).every(key => hashOf(v, key)))) gc(objDir, retained)
      } catch (e) { log(e) }
    }
    return v
  }

  function verifyBackup(ref, paths) {
    const root = rootOf(ref)
    try {
      const originals = paths.map(rel => {
        if (fs.statSync(path.join(root, rel)).size > MAX_FILE) return null
        const current = fs.readFileSync(path.join(root, rel))
        const hash = sha1(current)
        const archived = fs.readFileSync(path.join(dirOf(ref), 'objects', hash))
        return archived.equals(current) ? { rel, hash } : null
      })
      if (!originals.length) return true
      return originals.every(Boolean) && load(ref).some(v => originals.every(({ rel, hash }) => hashOf(v, rel) === hash))
    } catch { return false }
  }

  const screensOf = version => version.screens || Object.keys(version.files).filter(f => /^[^/]+\.html?$/i.test(f))

  function find(ref, n, at) {
    return load(ref).find(v => v && v.n === Number(n) && (at === undefined || Number(v.at) === Number(at)))
  }

  function fileOf(ref, n, rel) {
    const v = find(ref, n)
    if (!v) return null
    const key = String(rel || '').replace(/^\/+/, '') || 'index.html'
    const h = hashOf(v, key) || (key.endsWith('/') ? hashOf(v, key + 'index.html') : null)
    if (!h) return null
    const file = path.join(dirOf(ref), 'objects', h)
    try { return sha1(fs.readFileSync(file)) === h ? file : null } catch { return null }
  }

  function archivedSettingsFile(v, bytes) {
    if (Object.hasOwn(v, 'settingsFile')) return v.settingsFile
    if (v.settingsPresent && readPageSettingsBytes(bytes)) return PAGE_SETTINGS
    return null // 1.5.0 never wrote a page settings file.
  }

  function legacyProjectSettings(ref, bytes) {
    const hash = sha1(bytes)
    const all = load(ref)
    const matching = all.filter(v => hashOf(v, PAGE_SETTINGS) === hash)
    if (matching.length) return matching.some(v => archivedSettingsFile(v, bytes) !== PAGE_SETTINGS)
    return all.some(v => !v.screens && hashOf(v, PAGE_SETTINGS))
  }

  function list(ref) {
    const all = load(ref)
    return all.map((v, i) => {
      const screens = screensOf(v)
      const settings = v.settings || { screens: {} }
      const changed = i ? diffFiles(all[i - 1].files, v.files) : []
      if (i && JSON.stringify(all[i - 1].settings || { screens: {} }) !== JSON.stringify(settings) && !changed.some(key => key === PAGE_SETTINGS || key === SIDE_PAGE_SETTINGS)) changed.push(PAGE_SETTINGS)
      return {
        n: v.n, at: v.at, label: v.label, ...versionAction(v), by: v.by || '', changed, first: !i,
        count: Object.keys(v.files).length, screens,
        viewports: v.viewports || historicalViewports(screens, settings, key => fileOf(ref, v.n, key), {}, ref.legacyViewport),
        devices: v.devices ?? settings.devices ?? null, settings, ...(v.display ? { display: v.display } : {}),
      }
    }).reverse()
  }

  function contents(ref, version) {
    if (version.incomplete?.length) throw studioError('backup', '第 ' + version.n + ' 版缺少文件：' + version.incomplete.join('、'))
    return new Map(Object.keys(version.files).map(key => {
      const file = fileOf(ref, version.n, key)
      if (!file) throw studioError('backup', `第 ${version.n} 版的文件不全（${key}）`)
      return [key, fs.readFileSync(file)]
    }))
  }

  function versionHtmlHashes(ref, version) {
    return screensOf(version).map(key => {
      const file = fileOf(ref, version.n, key)
      return file && crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
    }).filter(Boolean)
  }

  function plan(ref, version, scope) {
    const files = contents(ref, version)
    const archivedSettings = archivedSettingsFile(version, files.get(PAGE_SETTINGS))
    const projectSettingsFile = files.has(PAGE_SETTINGS) && archivedSettings !== PAGE_SETTINGS
    const archivedScreens = screensOf(version)
    const wanted = new Set(scope.scope === 'file' ? scope.entry ? [scope.entry] : [] : archivedScreens)
    const owned = new Set(scope.owned)
    const beforeScreens = new Set(scope.pages)
    const unknown = scope.pages.filter(key => !wanted.has(key) && !owned.has(key))
    if (unknown.length) throw studioError('scope', '无法确认这些文件属于此设计：' + unknown.join('、'))
    const skipped = new Set(), missing = new Set()
    const dependencies = scope.scope === 'directory' ? archivedDependencies(files, wanted, missing) : new Set()
    const writes = new Map()
    const settingsFiles = []
    const overwrite = [], add = [], archive = []
    const hashes = []
    const root = rootOf(ref)
    function compare(key, data) {
      const current = readItem(root, key)
      const present = current.data !== null
      if (data ? current.data?.equals(data) : !present) return
      if (present && current.data.length > MAX_FILE && !isLibFontRel(key)) throw studioError('backup', key + ' 超过 2MB，无法备份')
      if (present && wanted.has(key) && !owned.has(key) && !version.owned?.includes(key) && !scope.initial.includes(key)) throw studioError('scope', '无法确认文件归属：' + key)
      writes.set(key, data)
      hashes.push([key, current.hash, data ? sha1(data) : null])
      if (!data) archive.push(key)
      else (present ? overwrite : add).push(key)
    }
    function noteSkipped(key, data) {
      try { if (!readItem(root, key).data?.equals(data)) skipped.add(key) } catch { skipped.add(key) }
    }
    for (const [key, data] of files) {
      if (key === archivedSettings) continue
      if (scope.scope === 'file') {
        if (key === archivedScreens[0] && scope.entry) compare(scope.entry, data)
        else noteSkipped(key, data)
        continue
      }
      if (/^[^/]+\.html?$/i.test(key)) {
        if (!wanted.has(key)) continue
      } else if (key !== PAGE_SETTINGS && !dependencies.has(key) && !sharedFiles.has(key) && !version.managed?.includes(key) && !scope.managed?.includes(key)) {
        // An old folder snapshot can include neighbouring work. Report only differences.
        noteSkipped(key, data)
        continue
      }
      compare(key, data)
    }
    for (const key of owned) if (beforeScreens.has(key) && !wanted.has(key)) compare(key, null)
    const rawSettings = version.settings || { screens: {} }
    const settings = scope.scope === 'file' && archivedScreens[0] !== scope.entry
      ? { ...rawSettings, screens: rawSettings.screens?.[archivedScreens[0]] && scope.entry ? { [scope.entry]: rawSettings.screens[archivedScreens[0]] } : {} }
      : rawSettings
    if (scope.scope === 'directory') {
      const current = scope.settingsPresent ? scope.settingsFile : null
      const compareSettings = (key, data) => {
        compare(key, data)
        if (writes.has(key)) settingsFiles.push(key)
      }
      if (projectSettingsFile && !archivedSettings && !version.settings) {
        // A project file from 1.5.0 replaces only its own path. Keep any newer plugin settings.
        if (current === PAGE_SETTINGS) compareSettings(SIDE_PAGE_SETTINGS, pageSettingsBytes(scope.settings))
      } else {
        const next = archivedSettings && (projectSettingsFile || scope.settingsFile === SIDE_PAGE_SETTINGS ? SIDE_PAGE_SETTINGS : PAGE_SETTINGS)
        if (current && current !== next && !(projectSettingsFile && current === PAGE_SETTINGS)) compareSettings(current, null)
        if (next) compareSettings(next, pageSettingsBytes(settings))
      }
    }
    return { writes, overwrite, add, archive, settingsFiles, skipped: [...skipped].sort(), missing: [...missing].sort(), hashes, settings, screens: [...wanted], display: version.display || null }
  }

  function validateMove(ref, to, scope) {
    const source = dirOf(ref)
    const destination = scope === 'file' ? dirOf({ root: path.dirname(to), designId: 'file-' + sha1(path.resolve(to)).slice(0, 16) }) : legacyDir(to)
    if (source !== destination && fs.existsSync(path.join(destination, 'index.json'))) throw studioError('workDestinationConflict', '所选目录已有版本记录，请重新选择。')
    for (const version of load(ref)) contents(ref, version)
  }

  /**
   * 回到某一版：先把那一版的文件全读出来，再把现在的存一版（随时能再切回来），最后写回目录。
   * 先读：存「回退前」那一版时满 40 版会裁掉最旧的，要回的正好是它的话内容会被一起清掉。
   * 现在的存不下（目录太大、出错）就不回，免得盖掉没存过的改动；
   * 要被盖掉的文件有没进存档的（单个超过 2MB、读不了）也整次不回，说明是哪几个。
   * 那一版之后新加的文件不删；落到目录外的（父目录是指到外面的软链接）不写。
   * @returns { restored: 文件数, saved: 回退前存的那一版 | null }
   */
  function restore(root, n, { before = null } = {}) {
    const v = load(root).find((x) => x && x.n === Number(n))
    if (!v) throw new Error(`没有第 ${n} 版`)
    const objDir = path.join(dirOf(root), 'objects')
    const wanted = []
    for (const rel of Object.keys(v.files || {})) {
      const h = hashOf(v, rel)
      let buf = null
      try { buf = h && fs.readFileSync(path.join(objDir, h)) } catch { buf = null }
      if (!buf) throw new Error(`第 ${n} 版的文件不全（${rel}），没有回退`)
      wanted.push([rel, buf])
    }
    // 写之前先告诉调用方要退回哪些页面（sha256）：装好的别人的设计系统要先记下来，写进去的那一刻起就按别人做的预览；它出错就不回
    if (before) before(wanted.filter(([rel]) => /\.html?$/i.test(rel)).map(([, buf]) => crypto.createHash('sha256').update(buf).digest('hex')))
    let saved
    try {
      saved = take(root, '回退前', true)
    } catch (e) {
      log(e)
      throw new Error(`回退前没能先存一份现在的样子（${e.message}），没有回退`)
    }
    const realRoot = fs.realpathSync(root)
    const inside = (p) => p === realRoot || p.startsWith(realRoot + path.sep)
    const latest = load(root).at(-1) // 现在的样子（刚存的「回退前」，或和它一样的上一版）
    const plan = []
    const unsaved = []
    for (const [rel, buf] of wanted) {
      const dest = path.resolve(realRoot, rel)
      if (!dest.startsWith(realRoot + path.sep)) continue // 不往目录外写
      try { if (fs.lstatSync(dest).isSymbolicLink()) continue } catch { /* 现在没有这个文件 */ }
      const parent = realParent(dest)
      if (!parent || !inside(parent)) continue // 父目录是指到外面的软链接：不顺着写出去
      let cur = null
      try { cur = fs.readFileSync(dest) } catch { /* 现在没有这个文件 */ }
      if (cur && cur.equals(buf)) continue
      // 要盖掉的内容得在存档里（超过 2MB 的文件存档时被跳过，盖了就找不回来）
      if (cur && hashOf(latest, rel) !== sha1(cur)) unsaved.push(rel)
      plan.push([dest, buf])
    }
    if (unsaved.length) {
      throw new Error(`${unsaved.slice(0, 5).join('、')}${unsaved.length > 5 ? ` 等 ${unsaved.length} 个文件` : ''}现在的内容没法存进版本（单个超过 2MB 或读不了），回退会把它盖掉、找不回来，所以没有回退`)
    }
    let restored = 0
    for (const [dest, buf] of plan) {
      fs.mkdirSync(path.dirname(dest), { recursive: true })
      fs.writeFileSync(dest, buf)
      restored++
    }
    return { restored, saved }
  }

  /** 最近一次没存成（目录超过 300 个文件 / 30 MB）：{ at, files, total }；没有给 null */
  const skipped = (root) => { const s = skips.get(skipKey(root)); return s ? { ...s, files: MAX_FILES, mb: MAX_TOTAL / 1024 / 1024 } : null }
  function legacyEntry(root, entry) {
    try {
      const versions = JSON.parse(fs.readFileSync(path.join(legacyDir(root), 'index.json'), 'utf8'))
      return versions.some(v => !v.screens && hashOf(v, entry))
    } catch { return false }
  }
  return { snapshot, take, list, find, legacyEntry, legacyProjectSettings, migrateLegacy, latest: ref => load(ref).at(-1), fileOf, contents, versionHtmlHashes, plan, validateMove, restore, dirOf, skipped, verifyBackup }
}
