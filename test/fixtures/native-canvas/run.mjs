/**
 * Runs the panel canvas of Grok Build in an ordinary browser page. Its host compiles the file itself. We have
 * no compiler here, so this turns the little JSX our own template uses into calls, and Node removes the types.
 */
import fs from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'

const vendor = name => fs.readFileSync(new URL('../../../lib/standalone/web/vendor/' + name, import.meta.url), 'utf8')

function skipString(source, at) {
  const quote = source[at++]
  while (source[at] !== quote) {
    if (source[at] === '\\') at++
    else if (quote === '`' && source.startsWith('${', at)) at = skipBraces(source, at + 1) - 1
    at++
  }
  return at + 1
}

/** From an opening brace to the position after its closing one. */
function skipBraces(source, at) {
  for (let depth = 0; ;) {
    const c = source[at]
    if (c === undefined) throw new Error('Unbalanced braces')
    if (c === '"' || c === "'" || c === '`') { at = skipString(source, at); continue }
    if (c === '{') depth++
    if (c === '}' && --depth === 0) return at + 1
    at++
  }
}

function element(source, at) {
  const name = /^[\w.]*/.exec(source.slice(at + 1))[0]
  at += 1 + name.length
  const props = [], children = []
  for (;;) {
    at += /^\s*/.exec(source.slice(at))[0].length
    if (source.startsWith('/>', at)) return { at: at + 2, code: call(name, props, children) }
    if (source[at] === '>') { at++; break }
    const key = /^[\w-]+/.exec(source.slice(at))?.[0]
    if (!key) throw new Error('Cannot read JSX at ' + source.slice(at, at + 60))
    at += key.length
    if (source[at] !== '=') { props.push(`${JSON.stringify(key)}: true`); continue }
    at++
    const end = source[at] === '{' ? skipBraces(source, at) : skipString(source, at)
    props.push(`${JSON.stringify(key)}: ${source[at] === '{' ? jsx(source.slice(at + 1, end - 1)) : source.slice(at, end)}`)
    at = end
  }
  for (;;) {
    const text = /^[^<{]*/.exec(source.slice(at))[0]
    at += text.length
    const said = text.replace(/\s*\n\s*/g, ' ').trim()
    if (said) children.push(JSON.stringify(said))
    if (source.startsWith('</', at)) return { at: source.indexOf('>', at) + 1, code: call(name, props, children) }
    if (source[at] === '{') {
      const end = skipBraces(source, at), inside = source.slice(at + 1, end - 1)
      if (!/^\s*\/\*[^]*\*\/\s*$/.test(inside)) children.push(jsx(inside))
      at = end
    } else {
      const child = element(source, at)
      children.push(child.code)
      at = child.at
    }
  }
}
const call = (name, props, children) =>
  `React.createElement(${[!name ? 'React.Fragment' : /^[a-z]/.test(name) ? JSON.stringify(name) : name, props.length ? `{${props.join(', ')}}` : 'null', ...children].join(', ')})`

function jsx(source) {
  let out = '', at = 0
  while (at < source.length) {
    const c = source[at]
    if (source.startsWith('//', at) || source.startsWith('/*', at)) {
      const end = source.startsWith('//', at) ? source.indexOf('\n', at) : source.indexOf('*/', at) + 2
      out += source.slice(at, end)
      at = end
    } else if (c === '"' || c === "'" || c === '`') {
      const end = skipString(source, at)
      out += source.slice(at, end)
      at = end
    } else if (c === '<' && /^<[\w>]/.test(source.slice(at)) && /(?:[(,=?:{&|]|=>|return|^)\s*$/.test(out.slice(-40))) {
      const made = element(source, at)
      out += made.code
      at = made.at
    } else { out += c; at++ }
  }
  return out
}

export function compile(source) {
  // The data is JSON of any size. It has no JSX in it.
  const [, head, data, tail] = /^([^]*?const DATA: Data = )(.*)(;\n[^]*)$/.exec(source)
  const imports = /import \{([^}]*)\} from "cursor\/canvas";/.exec(source)
  if (!imports || (source.match(/^import /gm) ?? []).length !== 1) throw new Error('A canvas imports from cursor/canvas and nothing else')
  const code = stripTypeScriptTypes(jsx(head + 'null' + tail), { mode: 'strip' })
    .replace(/import\s*\{[^}]*\}\s*from "cursor\/canvas";/, `const {${imports[1]}} = kit;`)
    .replace('export default function', 'return function').replace(/(const DATA\s*= )null/, () => 'const DATA = ' + data)
  return code
}

/** A page which behaves like the host: same policy, margins around the component, state kept outside of it. */
export function hostPage(source, { state = {}, dark = true, lang = '' } = {}) {
  const ink = dark ? '255,255,255' : '20,20,20', paper = dark ? '#181818' : '#ffffff'
  const theme = {
    bg: { editor: paper, chrome: dark ? '#141414' : '#f4f4f4', elevated: dark ? '#1e1e1e' : '#ffffff' },
    text: { primary: `rgba(${ink},.92)`, secondary: `rgba(${ink},.7)`, tertiary: `rgba(${ink},.55)`, quaternary: `rgba(${ink},.36)`, onAccent: '#ffffff' },
    stroke: { primary: `rgba(${ink},.2)`, secondary: `rgba(${ink},.14)`, tertiary: `rgba(${ink},.09)`, focused: '#3b82f6' },
    fill: { primary: `rgba(${ink},.2)`, secondary: `rgba(${ink},.14)`, tertiary: `rgba(${ink},.08)`, quaternary: `rgba(${ink},.06)` },
    accent: { primary: '#5b9bff', control: '#2f6fdd', controlHover: '#2a63c6' }, radius: { md: 6, lg: 8 },
  }
  const script = text => `<script nonce="canvas">${text.replace(/<\/script/gi, '<\\/script')}</script>`
  return `<!doctype html><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-canvas'; style-src 'unsafe-inline'; img-src data: blob:; connect-src 'none'; frame-src 'none'">
<style>*{margin:0;padding:0;box-sizing:border-box}html,body{min-height:100vh}body{padding:24px 32px;background:${paper};font-family:system-ui}#root{min-height:calc(100vh - 48px);width:100%;overflow-x:auto;position:relative;contain:paint}</style>
<div id="root"></div>
${script(vendor('react.production.min.js'))}${script(vendor('react-dom.production.min.js'))}
${script(`${lang ? `Object.defineProperty(navigator, 'language', { value: ${JSON.stringify(lang)} });` : ''}
window.panel = ${JSON.stringify(state)}; window.failures = []
addEventListener('error', e => failures.push(String(e.message))); addEventListener('securitypolicyviolation', e => failures.push('blocked ' + e.violatedDirective))
const { useState, useEffect, useMemo, useRef } = React, theme = ${JSON.stringify(theme)}
const kit = { useState, useEffect, useMemo, useRef, useHostTheme: () => theme, useCanvasState(key, start) {
  const [value, set] = useState(() => key in panel ? panel[key] : start)
  return [value, next => set(old => (panel[key] = typeof next === 'function' ? next(old) : next))]
} }
const Canvas = (() => { ${compile(source)} })()
ReactDOM.createRoot(document.getElementById('root')).render(React.createElement(Canvas))`)}`
}
