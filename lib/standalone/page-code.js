import { createHash } from 'node:crypto'
import vm from 'node:vm'

/**
 * Turns a bundled page into something the panel of Grok Build can show.
 *
 * Its Content Security Policy allows neither frames nor scripts made at run time. Everything that runs has
 * to be written in the canvas file itself. So the page is split: the HTML without any script, and one
 * function with all of its scripts. web/page-frame.js puts the two together again and hands the function
 * a window and a document of its own.
 */

// What a page takes from its window without writing `window.`. These become parameters.
export const SCOPE = [
  'window', 'document', 'self', 'globalThis', 'frames', 'top', 'parent', 'location', 'history', 'navigator', 'localStorage', 'sessionStorage',
  'addEventListener', 'removeEventListener', 'dispatchEvent', 'postMessage', 'matchMedia', 'getSelection', 'scrollTo', 'scrollBy', 'scroll',
  'open', 'close', 'focus', 'blur', 'print', 'alert', 'confirm', 'prompt', 'fetch', 'visualViewport', 'navigation', 'customElements', 'origin',
  'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'requestAnimationFrame', 'cancelAnimationFrame', 'MutationObserver', 'IntersectionObserver', 'ResizeObserver', 'History', 'Image',
]
// These change over time. A parameter would keep the first value.
const LIVE = ['innerWidth', 'innerHeight', 'outerWidth', 'outerHeight', 'scrollX', 'scrollY', 'pageXOffset', 'pageYOffset', 'onresize', 'onscroll', 'onload', 'onhashchange', 'onpopstate',
  'XMLHttpRequest', 'EventSource', 'WebSocket'] // Mock data puts its own in their place.

// What stands beside a page in the canvas file. A parameter without a value hides it.
const HIDDEN = ['DATA', 'CODE', 'PAGES', 'startPanel', 'installPageFrames', 'answerKey', 'DesignStudio']

const WORD = /[\p{ID_Start}$_][\p{ID_Continue}$\u200c\u200d]*/uy
// After these words a slash starts a regular expression.
const BEFORE_REGEX = new Set(['return', 'typeof', 'case', 'in', 'of', 'delete', 'void', 'throw', 'new', 'else', 'do', 'instanceof', 'yield', 'await'])

/**
 * Splits JavaScript into tokens: words, punctuation, and everything which must stay as it is (strings,
 * comments, numbers, regular expressions). A template literal is several text tokens with code in between.
 */
export function tokens(code) {
  const out = []
  const stack = []
  let at = 0
  let last = null // The last token which is neither space nor comment.
  const push = (type, end) => {
    const token = { type, text: code.slice(at, end), at, depth: stack.length, inside: stack.at(-1)?.open || '' }
    out.push(token)
    if (type !== 'space') last = token
    at = end
  }
  const template = start => {
    let i = start
    for (; i < code.length; i++) {
      if (code[i] === '\\') i++
      else if (code[i] === '`') return push('text', i + 1)
      else if (code[i] === '$' && code[i + 1] === '{') {
        push('text', i + 2)
        stack.push({ open: '${' })
        last = null
        return
      }
    }
    push('text', code.length)
  }
  const regexHere = () => {
    if (!last) return true
    if (last.type === 'word') return BEFORE_REGEX.has(last.text) && out.findLast(token => token !== last && token.type !== 'space')?.text !== '.'
    if (last.type !== 'mark') return false
    if (last.text === ')') return !!last.control
    return !/^(?:\]|\}|\+\+|--)$/.test(last.text) || last.text === '}' && last.block
  }
  while (at < code.length) {
    const c = code[at]
    if (/\s/.test(c)) { let i = at + 1; while (i < code.length && /\s/.test(code[i])) i++; push('space', i); continue }
    if (c === '/' && code[at + 1] === '/') { const i = code.slice(at).search(/[\n\r\u2028\u2029]/); push('space', i < 0 ? code.length : at + i); continue }
    if (c === '/' && code[at + 1] === '*') { const i = code.indexOf('*/', at + 2); push('space', i < 0 ? code.length : i + 2); continue }
    if (c === '"' || c === "'") {
      let i = at + 1
      while (i < code.length && code[i] !== c && code[i] !== '\n') i += code[i] === '\\' ? 2 : 1
      push('text', Math.min(i + 1, code.length))
      continue
    }
    if (c === '`') { template(at + 1); continue }
    if (/[0-9]/.test(c) || c === '.' && /[0-9]/.test(code[at + 1] || '')) {
      const m = /^(?:0[xob][\da-f_]+n?|(?:\d[\d_]*)?\.?[\d_]*(?:e[+-]?\d+)?n?)/i.exec(code.slice(at, at + 400))
      push('number', at + Math.max(1, m[0].length))
      continue
    }
    if (c === '/' && regexHere()) {
      let i = at + 1
      for (let set = false; i < code.length && (set || code[i] !== '/') && code[i] !== '\n'; i++) {
        if (code[i] === '\\') i++
        else if (code[i] === '[') set = true
        else if (code[i] === ']') set = false
      }
      i++
      while (i < code.length && /[a-z]/i.test(code[i])) i++
      push('text', Math.min(i, code.length))
      continue
    }
    WORD.lastIndex = at
    const word = WORD.exec(code)
    if (word) { push('word', at + word[0].length); continue }
    if (c === '#') { push('mark', at + 1); continue }
    if ('({['.includes(c)) {
      const before = last
      push('mark', at + 1)
      // `if (x) /re/` and `{ … } /re/`: what a closing bracket means depends on what stood before the opening one.
      stack.push({
        open: c, token: last,
        control: c === '(' && before?.type === 'word' && /^(?:if|while|for|with)$/.test(before.text),
        block: c === '{' && (!before || /^(?:[;{}]|\)|=>)$/.test(before.text) || /^(?:else|do|try|finally)$/.test(before.text)),
      })
      continue
    }
    if (')}]'.includes(c)) {
      const open = stack.pop()
      if (c === '}' && open?.open === '${') { at++; last = null; at--; out.push({ type: 'text', text: '', at, depth: stack.length, inside: '' }); template(at + 1); continue }
      push('mark', at + 1)
      last.control = open?.control
      last.block = open?.block
      last.pair = open?.token
      continue
    }
    const two = /^(?:=>|\+\+|--|\?\.(?!\d)|\.\.\.)/.exec(code.slice(at, at + 3))
    push('mark', at + (two ? two[0].length : 1))
  }
  return out
}

const near = (list, i, step) => { for (i += step; list[i]; i += step) if (list[i].type !== 'space' && list[i].text) return list[i]; return null }

/** `{ innerWidth }` is a property and not a use, and so is `innerWidth:`. */
function isUse(list, i) {
  const before = near(list, i, -1), after = near(list, i, 1)
  if (before?.text === '.' || before?.text === '?.' || before?.text === '#') return false
  if (/^(?:var|let|const|function|class|import|break|continue)$/.test(before?.text)) return false
  if (list[i].inside === '{' && (before?.text === '{' || before?.text === ',') && /^[,}=:(]$/.test(after?.text || '')) return false
  return !(after?.text === ':' && before?.text !== '?' && list[i].inside === '{')
}

/**
 * The canvas file is TypeScript, where `f(a < b, c > (d))` is a call with type arguments. `(0, b)` cannot
 * be a type, so the comparison stays one.
 */
function plain(list) {
  for (let i = 0; i < list.length; i++) {
    if (list[i].text !== '<' || list[i].type !== 'mark') continue
    const before = near(list, i, -1)
    if (before?.type !== 'word' && !/^[)\]]$/.test(before?.text || '')) continue
    if (list[i + 1]?.text === '<' || list[i + 1]?.text === '=' || list[i - 1]?.text === '<') continue
    let end = i + 1
    for (let depth = 0; end < list.length && end < i + 400; end++) {
      const { type, text } = list[end]
      if (type === 'mark' && /^[([{]$/.test(text)) depth++
      else if (type === 'mark' && /^[)\]}]$/.test(text) && --depth < 0) break
      else if (type === 'mark' && !depth && /^[;=]$/.test(text)) break
      else if (text === '>' && !depth) break
    }
    if (list[end]?.text !== '>' || !/^[(`]/.test(near(list, end, 1)?.text || '')) continue
    const first = list.findIndex((token, k) => k > i && token.type !== 'space')
    if (list[first].type === 'word' || list[first].type === 'number' || list[first].type === 'text') list[first].text = `(0,${list[first].text})`
  }
}

/** Names at the top level of classic scripts. In a browser they are properties of the window. */
function declared(list, only = /^(?:var|let|const|function|class)$/) {
  const names = new Set()
  for (let i = 0; i < list.length; i++) {
    const { type, text, depth } = list[i]
    if (type !== 'word' || depth || !only.test(text)) continue
    if (text === 'function' || text === 'class') {
      const name = near(list, i, 1)
      const word = name?.text === '*' ? near(list, list.indexOf(name), 1) : name
      if (word?.type === 'word') names.add(word.text)
    } else if (/^(?:var|let|const)$/.test(text)) {
      // The first name, and each one after a comma at the same level.
      for (let k = i + 1, fresh = true; k < list.length && !(list[k].depth === 0 && list[k].text === ';'); k++) {
        if (list[k].type === 'space' || list[k].depth) continue
        if (fresh && list[k].type === 'word') names.add(list[k].text)
        fresh = list[k].text === ','
        if (list[k].type === 'word' && /^(?:var|let|const|function|class|if|for|while|return)$/.test(list[k].text)) break
      }
    }
  }
  return names
}

/** Names a page only ever puts on its window and later uses without `window.`. */
function assigned(list, names) {
  const found = new Set()
  list.forEach((token, i) => {
    if (token.type !== 'word' || !/^(?:window|self|globalThis)$/.test(token.text) || !isUse(list, i)) return
    const dot = near(list, i, 1)
    const name = dot?.text === '.' ? near(list, list.indexOf(dot), 1) : null
    if (name?.type !== 'word' || names.has(name.text) || SCOPE.includes(name.text)) return
    const equals = near(list, list.indexOf(name), 1)
    if (equals?.text === '=' && near(list, list.indexOf(equals), 1)?.text !== '=') found.add(name.text)
  })
  return found
}

const same = text => createHash('sha256').update(text).digest('hex').slice(0, 16)
const unescape = text => text.replace(/&(?:quot|#34);/g, '"').replace(/&(?:apos|#39);/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')

/** Code which can stand in the canvas file, or '' with a reason when it cannot. */
export function compile(scripts, handlers = []) {
  const parsed = scripts.map(({ code, module }) => ({ module, list: tokens(String(code).replace(/^\s*<!--.*$/gm, '')) }))
  const names = new Set(parsed.flatMap(({ list, module }) => (module ? [] : [...declared(list)])))
  const loose = new Set(parsed.flatMap(({ list }) => [...assigned(list, names)]))
  const handled = handlers.map(code => tokens(code))
  const render = list => {
    list.forEach((token, i) => {
      if (token.type !== 'word' || !(LIVE.includes(token.text) && !names.has(token.text) || loose.has(token.text)) || !isUse(list, i)) return
      token.text = 'window.' + token.text
    })
    plain(list)
    // Comments only cost time: the host compiles the whole file each time.
    return list.map(token => (token.type !== 'space' ? token.text : /[\n\r\u2028\u2029]/.test(token.text) ? '\n' : ' ')).join('')
  }
  const classic = parsed.filter(part => !part.module).map(part => render(part.list) + '\n;')
  const modules = parsed.filter(part => part.module).map(part => `__ds.module(async function () {\n${render(part.list)}\n});`)
  const reach = [...names].filter(name => /^[\p{ID_Start}$_][\p{ID_Continue}$]*$/u.test(name) && !SCOPE.includes(name))
  const body = `{\n__ds.names({ ${reach.map(name => `${name}: [() => ${name}]`).join(', ')} });
__ds.handlers([${handled.map(list => `function (event) {\n${render(list)}\n}`).join(', ')}]);
${classic.join('\n')}
${modules.join('\n')}
}`
  const text = `function (${[...SCOPE, '__ds', ...HIDDEN].join(', ')}) { return (function () ${body}).call(window) }`
  try { new vm.Script(`'use strict';(${text})`) } catch (error) { return { code: '', error: String(error.message) } }
  // A module, which the canvas is, reserves this word everywhere.
  if (parsed.some(part => !part.module && part.list.some((token, i) => token.text === 'await' && token.type === 'word' && token.depth === 0 && isUse(part.list, i)))) return { code: '', error: 'await' }
  return { code: text, error: '' }
}

const JS_TYPE = /^(?:|(?:text|application)\/(?:x-)?(?:java|ecma)script(?:;.*)?|module)$/i
const ATTRS = `(?:[^>"']|"[^"]*"|'[^']*')*`
const attr = (tag, name) => { const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>"']+))`, 'i').exec(tag); return m ? unescape(m[1] ?? m[2] ?? m[3]) : null }

/** data:text/javascript;base64,… → its text. Anything else is not here. */
export function dataText(url) {
  const m = /^data:(?:text|application)\/(?:x-)?javascript[^,]*?(;base64)?,([\s\S]*)$/i.exec(url || '')
  if (!m) return null
  try { return m[1] ? Buffer.from(m[2], 'base64').toString('utf8') : decodeURIComponent(m[2]) } catch { return null }
}

const closing = (list, open) => {
  let end = open + 1
  while (end < list.length && !(list[end].type === 'mark' && /^[)\]}]$/.test(list[end].text) && list[end].depth === list[open].depth)) end++
  return end
}
/** `name(…) {` */
const isMethod = (list, open) => near(list, closing(list, open), 1)?.text === '{'

/** Is the bracket at `open` a pattern which declares names, and not a literal? */
function isPattern(list, open) {
  const after = near(list, closing(list, open), 1), next = after && near(list, list.indexOf(after), 1)
  if (after?.text === '=>' || after?.text === 'of' || after?.text === '=' && next?.text !== '=') return true
  if (list[open].text === '(' && after?.text === '{') {
    const before = near(list, open, -1)
    return !(before?.type === 'word' && /^(?:if|while|for|switch|with)$/.test(before.text))
  }
  // A pattern can be inside of another one or of parameters.
  let out = open - 1
  while (out >= 0 && !(list[out].type === 'mark' && /^[([{]$/.test(list[out].text) && list[out].depth === list[open].depth - 1)) out--
  return out >= 0 && list[out].text !== '{' && isPattern(list, out)
}

/**
 * Puts `value` in place of an imported name, so that each use reads what the export is by then. Where the
 * module gives the name another meaning as well, telling the two apart takes a real parser: false, nothing done.
 */
function readLive(list, name, value, call) {
  const uses = []
  for (let i = 0; i < list.length; i++) {
    if (list[i].type !== 'word' || list[i].text !== name) continue
    const before = near(list, i, -1), after = near(list, i, 1)
    if (before?.text === '.' || before?.text === '?.' || before?.text === '#') continue
    if (/^(?:var|let|const|function|class)$/.test(before?.text) || after?.text === '=>') return false
    let open = i - 1
    while (open >= 0 && !(list[open].type === 'mark' && /^[([{]$/.test(list[open].text) && list[open].depth === list[i].depth - 1)) open--
    if (open >= 0 && list[i].inside !== '${' && isPattern(list, open)) return false
    // `let a = 1, name = 2`
    let start = i - 1
    while (start >= 0 && !(list[start].depth < list[i].depth || list[start].depth === list[i].depth && /^[;{}]$/.test(list[start].text))) {
      if (before?.text === ',' && list[start].depth === list[i].depth && /^(?:var|let|const)$/.test(list[start].text)) return false
      start--
    }
    const literal = list[i].inside === '{' && /^[{,]$/.test(before?.text || '')
    if (before?.text === 'static' || after?.text === '=' && near(list, list.indexOf(after), 1)?.text !== '=') return false
    if (literal && after?.text === ':' || after?.text === '(' && isMethod(list, list.indexOf(after))) continue
    if (literal && /^[,}]$/.test(after?.text || '')) uses.push([i, `${name}: ${value}`])
    else uses.push([i, before?.text !== 'new' && /^(?:\(|\?\.|`)/.test(after?.text || '') ? call : value])
  }
  for (const [i, text] of uses) list[i].text = text
  return true
}

/**
 * The modules of a page as plain functions, dependencies first. bundle.js writes them as data: addresses
 * and joins them with an import map.
 */
function linkModules(entries, map, page) {
  const done = new Map() // specifier → index
  const order = []
  const changing = [] // index → the exports which may get another value, null while in progress
  let broken = ''
  const visit = (code, spec, address) => {
    if (done.has(spec)) return done.get(spec)
    const index = changing.push(null) - 1
    done.set(spec, index)
    const list = tokens(code)
    const exports = []
    const needs = new Set()
    const imports = [] // { at, from, name, local }
    const stars = []
    list.forEach((token, i) => {
      const dot = token.type === 'word' && token.text === 'import' && near(list, i, -1)?.text !== '.' && near(list, i, 1)
      const meta = dot?.text === '.' && near(list, list.indexOf(dot), 1)
      if (meta?.text !== 'meta') return
      for (let k = i; k <= list.indexOf(meta); k++) if (k > i) list[k] = { ...list[k], type: 'space', text: '' }
      token.text = '__ds_meta'
    })
    const cut = (from, to) => { for (let i = from; i <= to; i++) list[i] = { ...list[i], type: 'space', text: '' } }
    const target = name => {
      const url = map[name] ?? name
      const text = dataText(url)
      if (text === null) { broken ||= `import ${name.slice(0, 80)}`; return -1 }
      const index = visit(text, map[name] ? name : url, map[name] && URL.canParse(name) ? name : url)
      needs.add(index)
      return index
    }
    const quoted = token => { try { return JSON.parse(token.text.startsWith("'") ? '"' + token.text.slice(1, -1).replace(/"/g, '\\"') + '"' : token.text) } catch { return '' } }
    for (let i = 0; i < list.length; i++) {
      const token = list[i]
      if (token.type !== 'word' || token.depth || !/^(?:import|export)$/.test(token.text) || near(list, i, -1)?.text === '.') continue
      const next = near(list, i, 1)
      if (token.text === 'import') {
        if (next?.text === '(' || next?.text === '.') continue
        let end = i + 1
        while (end < list.length && list[end].type !== 'text') end++
        if (!list[end]) { broken = 'import'; break }
        const clause = list.slice(i + 1, end).map(part => part.text).join('').replace(/\bfrom\s*$/, '').trim()
        const from = target(quoted(list[end]))
        cut(i, end)
        const whole = /\*\s*as\s+([\w$]+)/.exec(clause)
        const braces = /\{([\s\S]*)\}/.exec(clause)
        const first = /^([\w$]+)/.exec(clause)
        list[i].text = whole ? `const ${whole[1]} = __ds_m[${from}];` : ''
        if (first) imports.push({ at: i, from, name: 'default', local: first[1] })
        for (const part of (braces?.[1] || '').split(',').map(part => part.trim()).filter(Boolean)) {
          const [, name, local = name] = /^([\w$]+)(?:\s+as\s+([\w$]+))?$/.exec(part) || []
          if (name) imports.push({ at: i, from, name, local })
        }
        i = end
        continue
      }
      if (next?.text === 'default') {
        const at = list.indexOf(next)
        const what = near(list, at, 1)
        const name = /^(?:function|class|async)$/.test(what?.text) ? list.slice(at + 1).filter(part => part.type !== 'space').slice(0, 4).find(part => part.type === 'word' && !/^(?:function|class|async|extends)$/.test(part.text)) : null
        cut(i, at)
        if (name && list.slice(at + 1, list.indexOf(name)).every(part => !/[({]/.test(part.text))) exports.push(['default', name.text])
        else list[i].text = '__ds_e.default = '
        continue
      }
      if (next?.text === '{' || next?.text === '*') {
        let end = list.indexOf(next)
        const inner = []
        if (next.text === '{') { while (list[end] && list[end].text !== '}') inner.push(list[++end]?.text || '') } else {
          const as = near(list, end, 1)
          if (as?.text === 'as') { const name = near(list, list.indexOf(as), 1); inner.push('* as ' + name.text); end = list.indexOf(name) }
        }
        const from = near(list, end, 1)
        const source = from?.text === 'from' ? near(list, list.indexOf(from), 1) : null
        const index = source ? target(quoted(source)) : -1
        cut(i, source ? list.indexOf(source) : end)
        const text = inner.join('').replace(/\}\s*$/, '')
        if (next.text === '*' && !text) { list[i].text = `__ds_all(__ds_e, __ds_m[${index}]);`; stars.push(index) }
        else if (next.text === '*') exports.push([text.slice(5), `__ds_m[${index}]`])
        else for (const part of text.split(',').map(part => part.trim()).filter(Boolean)) {
          const [, local, name = local] = /^([\w$]+)(?:\s+as\s+([\w$]+))?$/.exec(part) || []
          if (local) exports.push([name, source ? `__ds_m[${index}].${local}` : local, source && (!changing[index] || changing[index].has(local))])
        }
        continue
      }
      // export const a = 1, export function b() {}
      cut(i, i)
      for (const name of declared([...list.slice(i + 1).map(part => ({ ...part }))].slice(0, 4000))) {
        const rest = list.slice(i + 1)
        const own = rest.findIndex(part => part.type === 'word' && part.text === name && !part.depth)
        const stop = rest.findIndex((part, k) => k && !part.depth && (part.text === ';' || part.type === 'word' && /^(?:export|import)$/.test(part.text)))
        if (own >= 0 && (stop < 0 || own < stop)) exports.push([name, name])
      }
    }
    const own = declared(list, /^(?:var|let)$/)
    for (const { at, from, name, local } of imports) {
      const value = `__ds_m[${from}].${name}`
      const live = !changing[from] || changing[from].has(name)
      if (live && readLive(list, local, value, `__ds_get(${from}, '${name}')`)) {
        for (const row of exports) if (row[1] === local) { row[1] = value; row[2] = true }
      } else list[at].text += ` const ${local} = ${value};`
    }
    changing[index] = new Set(exports.filter(([, value, live]) => live || own.has(value)).map(([name]) => name))
    for (const from of stars) for (const name of changing[from] || []) if (name !== 'default') changing[index].add(name)
    // Getters: a module may read a name which gets its value later.
    order.push(`await __ds_run(${index}, [${[...needs]}], async function (__ds_e) {\nconst __ds_meta = { url: ${JSON.stringify(address)}, resolve: to => new URL(to, ${JSON.stringify(address)}).href };\nObject.defineProperties(__ds_e, { ${exports.map(([name, value]) => `${JSON.stringify(name)}: { enumerable: true, configurable: true, get: () => ${value} }`).join(', ')} });\n${list.map(part => part.text).join('')}\n});`)
    return index
  }
  entries.forEach((code, i) => visit(code, `:${i}`, page))
  if (broken) return { code: '', error: broken }
  if (!order.length) return { code: '', error: '' }
  // Like in a browser, a module which fails takes those along which need it, and no others.
  return { code: `const __ds_m = [${changing.map(() => '{}').join(', ')}], __ds_bad = new Set();
const __ds_get = (from, name) => __ds_m[from][name];
const __ds_all = (to, from) => { for (const name of Object.keys(from)) if (name !== 'default' && !(name in to)) Object.defineProperty(to, name, { enumerable: true, configurable: true, get: () => from[name] }); };
const __ds_run = async (index, needs, run) => {
if (needs.some(need => __ds_bad.has(need))) return void __ds_bad.add(index);
try { await run(__ds_m[index]) } catch (error) { __ds_bad.add(index); __ds.failed(error) }
};
${order.join('\n')}`, error: '' }
}

const OWN = { config: 'window.__DSH_DESIGN__=', store: '(function appShim(' }

/**
 * @returns { html, id, code, error }: `id` names `code` in the canvas file. An empty one with an `error`
 * means that this page is shown, but does not run.
 */
export function splitPage(source, { run = true } = {}) {
  let config = null, store = null, error = ''
  const scripts = [], modules = [], handlers = []
  let map = {}
  let html = String(source).replace(new RegExp(`<!--[\\s\\S]*?-->|<meta\\b${ATTRS}>|<script\\b(${ATTRS})>([\\s\\S]*?)<\\/script\\s*>`, 'gi'), (whole, attrs, body) => {
    if (attrs === undefined) return /^<meta\b/i.test(whole) && /http-equiv\s*=\s*["']?content-security-policy/i.test(whole) ? '' : whole
    const code = body.trimStart()
    if (code.startsWith(OWN.config)) {
      const end = code.indexOf(';\n')
      try { config = JSON.parse(code.slice(OWN.config.length, end)) } catch { config = {} }
      return ''
    }
    if (code.startsWith(OWN.store)) {
      const m = /\)\((\{[^{}]*\}),(\/\*ds-app-store\*\/\{\})\)\s*$/.exec(code)
      store = m ? m[1] : '{}'
      return ''
    }
    const type = (attr(attrs, 'type') ?? '').trim()
    if (/^importmap$/i.test(type)) { try { map = { ...map, ...JSON.parse(body).imports } } catch { /* A browser ignores it too. */ } return '' }
    if (!JS_TYPE.test(type)) return whole
    if (/\snomodule(?=[\s=]|$)/i.test(attrs)) return ''
    const src = attr(attrs, 'src')
    const text = src === null ? body : dataText(src)
    if (text === null) { error ||= `script ${src.slice(0, 120)}`; return '' }
    if (/^module$/i.test(type)) modules.push(text)
    else scripts.push({ code: text, module: false })
    return ''
  })
  html = html.replace(new RegExp(`<!--[\\s\\S]*?-->|<style\\b${ATTRS}>[\\s\\S]*?<\\/style\\s*>|<[a-z][\\w:-]*${ATTRS}>`, 'gi'), tag => {
    if (/^<(?:!--|style)/i.test(tag) || !/\son[a-z]+\s*=/i.test(tag)) return tag
    // Outside of quotes only: title="press on=off" is not a handler.
    const own = []
    const rest = tag.replace(/(\s)([a-z][\w:.-]*)(\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']+)))?/gi, (part, space, name, value, a, b, c) => {
      if (!value || !/^on[a-z]+$/i.test(name)) return part
      own.push(`${name.slice(2).toLowerCase()}:${handlers.push(unescape(a ?? b ?? c)) - 1}`)
      return ''
    })
    return own.length ? rest.replace(/^<[a-z][\w:-]*/i, start => `${start} data-ds-on="${own.join(' ')}"`) : tag
  })
  let code = ''
  if (run && (scripts.length || modules.length || handlers.length)) {
    const link = entries => { const { code, error } = linkModules(entries, map, config?.href || 'https://page.invalid/'); return { code, error, module: true } }
    const linked = link(modules)
    if (linked.error) error ||= linked.error
    // One broken handler or script must not take the others with it.
    const sound = handlers.map(text => (compile([], [text]).code ? text : ''))
    const works = part => !!part.code && !!compile([part]).code
    let made = compile(linked.code ? [...scripts, linked] : scripts, sound)
    if (!made.code || linked.error) {
      error ||= made.error
      const rest = link(modules.filter(code => works(link([code]))))
      made = compile([...scripts, rest].filter(works), sound)
    }
    code = made.code
  }
  const id = code ? same(code) : ''
  const seed = `<script type="ds/store">/*ds-app-store*/{}</script>`
  const boot = `<script type="ds/page">${JSON.stringify({ id, config, store: store && JSON.parse(store), error }).replace(/</g, '\\u003c')}</script>`
  const head = /<head\b[^>]*>/i.exec(html)
  const lead = (store === null ? '' : seed) + boot
  html = head ? html.slice(0, head.index + head[0].length) + lead + html.slice(head.index + head[0].length) : lead + html
  return { html, id, code, error }
}
