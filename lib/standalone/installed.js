import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const packageFile = fileURLToPath(new URL('../../package.json', import.meta.url))
const { name: packageName, version } = JSON.parse(fs.readFileSync(packageFile, 'utf8'))
export { version }

/** Whether version a came after b. Anything unreadable counts as the oldest, so it never replaces a daemon. */
export function isNewerVersion(a, b) {
  const parse = value => /^(\d+)\.(\d+)\.(\d+)(?:-([\w.-]+))?(?:\+.*)?$/.exec(typeof value === 'string' ? value : '') ?? [0, 0, 0, 0, '0']
  const x = parse(a), y = parse(b)
  for (let i = 1; i < 4; i++) if (+x[i] !== +y[i]) return +x[i] > +y[i]
  if (!x[4] || !y[4]) return !x[4] && !!y[4]
  const m = x[4].split('.'), n = y[4].split('.')
  for (let i = 0; i < Math.max(m.length, n.length); i++) {
    if (m[i] === n[i]) continue
    if (m[i] === undefined || n[i] === undefined) return n[i] === undefined
    const digits = [m[i], n[i]].map(part => /^\d+$/.test(part))
    if (digits[0] && digits[1]) return +m[i] > +n[i]
    return digits[0] === digits[1] ? m[i] > n[i] : digits[1]
  }
  return false
}
const own = fileURLToPath(new URL('./daemon.js', import.meta.url))
export const intact = () => fs.existsSync(packageFile) && fs.existsSync(own)
const versioned = dir => /^v?\d+\.\d+\.\d+([-+][\w.+-]+)?$/.test(path.basename(dir))
/**
 * The daemon file to start, an older one only if asked for. A host keeps the process of the old version after an upgrade, although its files
 * are gone. Codex puts every version in a folder of its own named after it, so the new one is next to the
 * old one. A folder with any other name is somebody's copy or backup, which nobody chose to run.
 */
export function daemonFile(older) {
  if (intact()) return own
  const root = path.dirname(packageFile), parent = path.dirname(root)
  if (!versioned(root)) return undefined
  let best
  let names = []
  try { names = fs.readdirSync(parent) } catch { /* Everything was removed. */ }
  for (const name of names.filter(versioned)) {
    const dir = path.join(parent, name)
    try {
      const found = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'))
      const file = path.join(dir, path.relative(root, own))
      if (found.name === packageName && fs.existsSync(file) && (older || isNewerVersion(found.version, version)) && (!best || isNewerVersion(found.version, best.version))) best = { file, version: found.version }
    } catch { /* Another folder. */ }
  }
  return best?.file
}
/** The package to run from now on: this one, or the one which has taken its place. */
export const installedRoot = () => {
  const file = daemonFile(true)
  return file ? path.resolve(path.dirname(file), path.relative(path.dirname(own), path.dirname(packageFile))) : path.dirname(packageFile)
}
