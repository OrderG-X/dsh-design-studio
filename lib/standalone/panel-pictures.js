import fs from 'node:fs'
import path from 'node:path'
import { dataText } from './page-code.js'
import { assertWithinWorkspace } from './policy.js'

/**
 * The local pictures which the scripts of a page name. The panel of Grok Build reaches no address on this
 * computer, so whatever a script may show has to be in the canvas file. page-frame.js puts it in place.
 */
const TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif', svg: 'image/svg+xml' }
const PICTURE = /\.(png|jpe?g|webp|gif|avif|svg)$/i
const MAX_ONE = 2 * 1024 * 1024
const MAX_NAMES = 80
const MAX_KEPT = 32 * 1024 * 1024 // Characters of all pictures which are kept in memory.
const HOLE = '\0'

const OURS = /^\s*(?:\(function appShim\(|window\.__DSH)/ // The runtime and picker.js name no pictures of the design.
const FILE = /["'`]((?:\$\{[^}`]*\}|[\w@%+./~ \u0080-\uffff-]){1,300}?\.(?:png|jpe?g|webp|gif|avif|svg))(?:[?#][^"'`\n]*)?["'`]/gi
const FOLDER = /["'`]([\w./-]*[\w-]\/)["'`]/g

/** 'a/b.png', `a/${name}.png` as "a/\0.png", and 'a/' + name as "a/\0". */
export function picturesNamed(html) {
  const found = new Set()
  for (const script of scriptsOf(html)) {
    for (const [, text] of script.matchAll(FILE)) if (!text.startsWith('//')) found.add(text.replace(/(?:\$\{[^}]*\})+/g, HOLE).trim())
    for (const [, text] of script.matchAll(FOLDER)) found.add(text + HOLE)
  }
  return found
}

/** Modules, and files a page loads late, are data: addresses by now, in `src` or in the import map. */
function* scriptsOf(html) {
  for (const [, attrs, body] of html.matchAll(/<script\b((?:[^>"']|"[^"]*"|'[^']*')*)>([\s\S]*?)<\/script>/gi)) {
    if (OURS.test(body)) continue
    yield body
    const linked = /\ssrc\s*=\s*(?:"(data:[^"]*)"|'(data:[^']*)')/i.exec(attrs)
    const more = [linked?.[1] ?? linked?.[2]]
    if (/\stype\s*=\s*["']?importmap/i.test(attrs)) try { more.push(...Object.values(JSON.parse(body).imports)) } catch { /* The browser ignores it as well. */ }
    for (const url of more) {
      const text = typeof url === 'string' && dataText(url)
      if (text) yield text
    }
  }
}

/** Relative to the directory of the design. '' when it is outside. */
function place(key, name) {
  try { name = decodeURIComponent(name) } catch { /* A plain percent sign. */ }
  const at = path.posix.normalize(name.startsWith('/') ? name.slice(1) : path.posix.join(path.posix.dirname(key), name))
  return at.startsWith('..') || path.posix.isAbsolute(at) ? '' : at
}

/** `whole`: those named in full. Otherwise the ones which fit a name put together at run time. */
export function picturesOf(names, key, root, whole) {
  const out = new Set()
  for (const name of names) {
    const at = name.includes(HOLE) !== whole && place(key, name)
    if (!at) continue
    if (!at.includes(HOLE)) out.add(at)
    else {
      const dir = path.posix.dirname(at)
      if (dir.includes(HOLE)) continue
      const like = new RegExp('^' + path.posix.basename(at).split(HOLE).map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*') + '$', 'i')
      let files = []
      try { files = fs.readdirSync(assertWithinWorkspace(dir, root).resolved).sort() } catch { /* No such directory. */ }
      for (const file of files) if (PICTURE.test(file) && like.test(file)) out.add(path.posix.join(dir, file))
    }
    if (out.size >= MAX_NAMES) break
  }
  return [...out].slice(0, MAX_NAMES)
}

/** Reads each picture once, until it changes. */
export function pictureReader() {
  const read = new Map()
  let size = 0
  const drop = file => { size -= read.get(file)?.url.length ?? 0; read.delete(file) }
  return {
    clear() { read.clear(); size = 0 },
    read(root, rel) {
      const file = assertWithinWorkspace(rel, root).resolved
      const stat = file && fs.statSync(file, { throwIfNoEntry: false })
      if (!stat?.isFile() || stat.size > MAX_ONE) return ''
      const stamp = [stat.ino, stat.size, stat.mtimeMs].join(':')
      const had = read.get(file)
      if (had?.stamp === stamp) return had.url
      const url = `data:${TYPES[PICTURE.exec(rel)[1].toLowerCase()]};base64,${fs.readFileSync(file).toString('base64')}`
      drop(file)
      read.set(file, { stamp, url })
      size += url.length
      while (size > MAX_KEPT && read.size > 1) drop(read.keys().next().value)
      return url
    },
  }
}
