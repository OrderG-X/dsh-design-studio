// node tools/build-icons.mjs [--src <upstream node_modules>] [--out-pkg <package dir>]
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { concepts } from './icon-catalog.mjs'

const { values } = parseArgs({ options: { src: { type: 'string' }, 'out-pkg': { type: 'string' } } })
const src = values.src || path.join(os.homedir(), 'Projects/dsh-plugins/dsh-design-icons/node_modules')
const out = values['out-pkg']
const lib = fileURLToPath(new URL('../lib/', import.meta.url))
const roots = { tabler: path.join(src, '@tabler/icons'), phosphor: path.join(src, '@phosphor-icons/core') }
const meta = JSON.parse(fs.readFileSync(path.join(roots.tabler, 'icons.json')))
const variants = {
  off: '禁用', minus: '减少', plus: '新增', check: '已确认', x: '取消', exclamation: '异常',
  down: '下降', up: '上升', search: '查找', cog: '设置',
  open: '打开', lock: '已锁定',
}
const entries = new Map()
const builtin = {}
const files = new Map()
const selection = []
const explicit = new Set(Object.values(concepts).flatMap(block =>
  block.trim().split('\n').map(row => row.replace(/^\*/, '').split(/[ /]/)[0])))

// Both official sets use path geometry. Reconstruct from allowlisted attributes and reject
// unfamiliar geometry rather than silently dropping parts when an upstream package changes.
function clean(raw, weight) {
  const viewBox = raw.match(/\bviewBox="(0 0 (?:24 24|256 256))"/)?.[1]
  if (!viewBox) throw new Error('Unexpected viewBox')
  const outline = weight === 'outline'
  const paint = outline ? 'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"' : 'fill="currentColor"'
  const paths = []
  const body = raw.replace(/<!--[\s\S]*?-->/g, '').trim().replace(/^<svg\b[^>]*>/, '').replace(/<\/svg>$/, '')
  const remainder = body.replace(/<path\s+([^<>]*?)(?:\s*\/>|><\/path>)/g, (_, attrs) => {
    const a = Object.fromEntries([...attrs.matchAll(/([\w-]+)="([^"]*)"/g)].map(m => [m[1], m[2]]))
    if (a.fill === 'none' && a.stroke === 'none') return ''
    if (!a.d || !/^[MmLlHhVvCcSsQqTtAaZz\dEe.,+\s-]+$/.test(a.d)) throw new Error('Unexpected path data')
    const overrides = []
    for (const [k, v] of Object.entries(a)) {
      if (k === 'd') continue
      if (!['fill', 'stroke'].includes(k) || !['none', 'currentColor'].includes(v)) throw new Error('Unexpected path paint: ' + k)
      overrides.push(` ${k}="${v}"`)
    }
    paths.push(`<path d="${a.d}"${overrides.join('')}/>`)
    return ''
  })
  if (remainder.trim() || !paths.length) throw new Error('Unexpected SVG geometry')
  return { viewBox, svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" ${paint}>${paths.join('')}</svg>` }
}

function add(set, name, weight, cat, words, aliases, core) {
  const id = `${set}-${name}-${weight}`
  if (entries.has(id)) return
  const rel = set === 'tabler' ? `icons/${weight}/${name}.svg` : `assets/${weight}/${name}${weight === 'regular' ? '' : '-' + weight}.svg`
  const source = path.join(roots[set], rel)
  if (!fs.existsSync(source)) return
  const { svg, viewBox } = clean(fs.readFileSync(source, 'utf8'), weight)
  const tags = [...new Set([...words, ...aliases.flatMap(s => s.split('-')), ...(set === 'tabler' ? meta[name].tags : [])])]
  const entry = { id, name, set, weight, cat, builtin: false, viewBox, zh: words[0], tags, size: Buffer.byteLength(svg), sha256: createHash('sha256').update(svg).digest('hex'), file: `icons/${id}.svg` }
  entries.set(id, entry)
  files.set(id, svg)
  if (core && (weight === 'outline' || weight === 'regular')) core.push(entry)
}

for (const [cat, lines] of Object.entries(concepts)) {
  for (const line of lines.trim().split('\n')) {
    const [key, ...words] = line.split(/\s+/)
    const [tabler, phosphor = tabler] = key.replace(/^\*/, '').split('/')
    const aliases = [tabler, phosphor]
    const core = []
    for (const weight of ['outline', 'filled']) add('tabler', tabler, weight, cat, words, aliases, core)
    for (const weight of ['regular', 'bold', 'fill']) add('phosphor', phosphor, weight, cat, words, aliases, core)
    if (!core.length) throw new Error('Missing concept: ' + key)
    if (key.startsWith('*')) {
      const chosen = core.find(e => e.set === 'tabler' && e.weight === 'outline') || core[0]
      chosen.builtin = true
      selection.push(chosen)
      builtin[chosen.id] = files.get(chosen.id)
    }
    for (const [suffix, zh] of Object.entries(variants)) {
      const name = tabler + '-' + suffix
      if (meta[name] && !explicit.has(name)) {
        add('tabler', name, 'outline', cat, [words[0] + '（' + zh + '）', ...words, zh], aliases)
      }
    }
  }
}
const icons = [...entries.values()]
if (icons.length < 1200 || icons.length > 1600 || selection.length < 100 || selection.length > 120) throw new Error(`Unexpected selection: ${icons.length} / ${selection.length}`)
// One record per line keeps catalog diffs readable.
const records = icons.map(i => '  ' + JSON.stringify(i)).join(',\n')
fs.writeFileSync(path.join(lib, 'icons-index.json'), `{"format":1,"package":"dsh-design-icons","version":"1.0.0","icons":[\n${records}\n]}\n`)
fs.writeFileSync(path.join(lib, 'icons-builtin.json'), JSON.stringify(builtin, null, 2) + '\n')
if (out) {
  for (const dir of ['icons', 'licenses']) fs.mkdirSync(path.join(out, dir), { recursive: true })
  for (const i of icons) fs.writeFileSync(path.join(out, i.file), files.get(i.id))
  for (const [set, root] of Object.entries(roots)) fs.copyFileSync(path.join(root, 'LICENSE'), path.join(out, 'licenses', set.toUpperCase() + '-MIT.txt'))
  fs.writeFileSync(path.join(out, 'README.md'), '# dsh-design-icons\n\nMonochrome SVG icons for DSH Design Studio. Tabler Icons and Phosphor Icons are used under the MIT licenses included in licenses/.\n')
}
console.log(`Built ${icons.length} icons including ${selection.length} builtin.`)
