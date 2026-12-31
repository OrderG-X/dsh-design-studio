import { prepare } from '../look.js'
import { devBrowser } from '../tools/inspect.js'
import { designFor, studio } from '../tools/shared.js'

/** Runs inside the same disposable browser context as inspection. Keep DOM paths intact for the picker. */
async function capture() {
  const single = 2 * 1024 * 1024
  let room = 7 * 1024 * 1024
  const deadline = Date.now() + 4000
  const blank = 'data:,'
  const keep = text => {
    if (!text || text.length > single || text.length > room) return blank
    room -= text.length
    return text
  }
  const fetched = new Map()
  async function load(url) {
    if (url.protocol === 'data:') return url.href
    if (!['http:', 'https:', 'blob:'].includes(url.protocol) || Date.now() >= deadline) return ''
    const response = await fetch(url, { signal: AbortSignal.timeout(Math.max(1, deadline - Date.now())), credentials: 'same-origin' })
    const type = response.headers.get('content-type')?.split(';')[0] || ''
    if (!response.ok || !/^(image\/|font\/|application\/(?:octet-stream|font-|x-font-|vnd.ms-fontobject))/.test(type) ||
        Number(response.headers.get('content-length')) > single) { await response.body?.cancel(); return '' }
    const reader = response.body.getReader()
    const chunks = []
    let size = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if ((size += value.length) > single) { await reader.cancel(); return '' }
      chunks.push(value)
    }
    return new Promise(resolve => {
      const file = new FileReader()
      file.onloadend = () => resolve(file.result || '')
      file.readAsDataURL(new Blob(chunks, { type }))
    })
  }
  async function asset(value, base) {
    if (!value || value.startsWith('#')) return value
    let url
    try { url = new URL(value, base || document.baseURI) } catch { return blank }
    if (!fetched.has(url.href)) {
      if (fetched.size >= 256 || room <= 0) return blank
      fetched.set(url.href, load(url).catch(() => ''))
    }
    return keep(await fetched.get(url.href))
  }
  async function css(text, base) {
    const parts = text.split(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*?))\s*\)/gi)
    let result = parts[0]
    for (let i = 1; i < parts.length; i += 4) {
      const url = await asset(parts[i] ?? parts[i + 1] ?? parts[i + 2], base)
      result += 'url("' + url.replace(/"/g, '%22') + '")' + parts[i + 3]
    }
    return result.replace(/<\/style/gi, '<\\/style')
  }
  async function rules(sheet, depth = 0) {
    if (!sheet || sheet.disabled || depth > 8) return ''
    try {
      const lines = []
      for (const rule of sheet.cssRules) {
        if (rule.type !== CSSRule.IMPORT_RULE) lines.push(await css(rule.cssText, sheet.href))
        else {
          const imported = await rules(rule.styleSheet, depth + 1)
          lines.push(rule.media.mediaText ? '@media ' + rule.media.mediaText + '{' + imported + '}' : imported)
        }
      }
      return lines.join('\n')
    } catch { return '' } // A cross-origin sheet may be opaque.
  }
  window.scrollTo({ top: 0, left: 0, behavior: 'instant' })
  const root = document.documentElement
  const clone = root.cloneNode(true)
  const originals = [root, ...root.querySelectorAll('*')]
  const copies = [clone, ...clone.querySelectorAll('*')]
  const jobs = []
  for (const [i, node] of copies.entries()) {
    const original = originals[i], tag = node.localName
    if (node.matches('script, noscript, template, base, iframe, object, embed, meta[http-equiv], [data-dsh-design]')) { node.remove(); continue }
    for (const attr of [...node.attributes]) {
      const name = attr.name.toLowerCase()
      if (/^(?:on|src$|srcset$|srcdoc$|poster$|action$|formaction$|ping$|nonce$|integrity$|autofocus$)/.test(name) ||
          (attr.localName === 'href' && !attr.value.startsWith('#'))) node.removeAttribute(attr.name)
      if (/url\(/i.test(attr.value) && node.hasAttribute(attr.name)) jobs.push(async () => node.setAttribute(attr.name, await css(attr.value)))
    }
    if (tag === 'link' || tag === 'style') {
      if (!original.sheet) { node.remove(); continue }
      const style = document.createElement('style')
      if (original.media) style.media = original.media
      node.replaceWith(style)
      jobs.push(async () => { style.textContent = await rules(original.sheet) })
    } else if (tag === 'img' || tag === 'image' || tag === 'video') {
      const url = tag === 'img' ? original.currentSrc || original.src : tag === 'video' ? original.poster : original.href.baseVal
      if (url) jobs.push(async () => node.setAttribute(tag === 'img' ? 'src' : tag === 'video' ? 'poster' : 'href', await asset(url)))
    } else if (tag === 'canvas') {
      const img = document.createElement('img')
      for (const attr of node.attributes) img.setAttribute(attr.name, attr.value)
      try { if (original.width * original.height <= 8_000_000) img.src = keep(original.toDataURL()) } catch { /* Tainted canvas. */ }
      node.replaceWith(img)
    } else if (tag === 'input') {
      if (['password', 'hidden', 'file'].includes(original.type)) node.removeAttribute('value')
      else node.setAttribute('value', original.value)
      node.toggleAttribute('checked', original.checked)
    } else if (tag === 'textarea') node.textContent = original.value
    else if (tag === 'option') node.toggleAttribute('selected', original.selected)
  }
  for (const sheet of document.adoptedStyleSheets || []) {
    const style = document.createElement('style')
    clone.querySelector('head').append(style)
    jobs.push(async () => { style.textContent = await rules(sheet) })
  }
  let at = 0
  const run = async () => { while (at < jobs.length) await jobs[at++]() }
  await Promise.all(Array.from({ length: 6 }, run))
  return '<!doctype html>' + clone.outerHTML
}

export async function snapshotBundle(id, query) {
  const { snap, size: [w, h] } = designFor(id, query.key)
  const screen = snap.screens.find(each => each.key === query.key)
  if (!screen || snap.target.kind !== 'proxy' || query.targetKey !== snap.targetKey) return { status: 409, data: { error: 'moved' } }
  const { browser } = devBrowser(studio.browser, snap, id)
  if (!browser?.available()) return { status: 503, data: { error: 'no-browser' } }
  try {
    const html = await browser.withPage({ url: screen.url, w, h, allow: url => new URL(url).origin === snap.origin }, async page => {
      await prepare(page, false)
      await page.guard()
      return page.eval('(' + capture + ')()')
    })
    return { data: { html, targetKey: snap.targetKey, origin: snap.origin, root: '', href: screen.url, deps: [], strict: true, snapshot: true, at: Date.now() } }
  } catch { return { status: 502, data: { error: 'snapshot-failed' } } }
}
