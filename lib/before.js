/**
 * 改现有项目时的「改前」：右侧栏把页面刚打开时的样子截一张留着，改完随时拿来和现在对比。
 * 图只留在用户自己的浏览器里（client.js 的 beforeStore），这里只回答一件事：从某一刻起，源码动过没有——
 * 动过之后才第一次看到的页面，不能拿它冒充「改前」。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { within } from './handoff.js'

const SRC = /\.(?:vue|svelte|astro|mdx|[cm]?[jt]sx?|css|scss|sass|less|styl|html?|php|phtml|twig|blade|py|rb|erb|haml|slim|jsp|jspf|ftlh?|hbs|ejs|njk|pug|cshtml|razor|mustache|tmpl|templ|svg)$/i
// 开发服务器自己会重新生成的、为了让项目跑起来常要动的构建配置，不算改过界面（tailwind 的配置管配色，照算）
const MADE = /\.d\.[cm]?ts$|\.gen\.[jt]sx?$|\.min\.(?:js|css)$|^(?:vue|vite|vitest|webpack|rspack|rsbuild|rollup|next|nuxt|astro|svelte|babel|eslint|jest|playwright)\.config\.[cm]?[jt]s$/i
const SKIP = new Set(['node_modules', 'bower_components', 'vendor', 'dist', 'build', 'out', 'target', 'coverage', 'tmp', 'temp', 'logs', '__pycache__', 'venv', 'unpackage', 'miniprogram_npm'])
const MAX_FILES = 30000
const MAX_MS = 2500

const isRepo = (dir) => ['.git', 'package.json', 'pnpm-workspace.yaml'].some((f) => fs.existsSync(path.join(dir, f)))
const isHome = (dir) => path.resolve(String(dir || '')) === os.homedir()

/**
 * 目录里有没有源码在 since（毫秒）之后改过。
 * @returns {Promise<boolean|null>} true 动过；false 没动过；null 说不准（目录太大没看完、是家目录、读不了）
 */
export async function touchedSince(dir, since, { maxFiles = MAX_FILES, maxMs = MAX_MS } = {}) {
  const root = path.resolve(String(dir || ''))
  if (!dir || root === path.parse(root).root || isHome(root)) return null
  const end = Date.now() + maxMs
  const dirs = [root]
  let seen = 0
  while (dirs.length) {
    if (Date.now() > end) return null
    const at = dirs.pop()
    let list
    try { list = await fs.promises.readdir(at, { withFileTypes: true }) } catch { if (at === root) return null; continue }
    const files = []
    for (const e of list) {
      if (e.name.startsWith('.')) continue
      if (e.isDirectory()) { if (!SKIP.has(e.name)) dirs.push(path.join(at, e.name)) }
      else if ((e.isFile() || e.isSymbolicLink()) && SRC.test(e.name) && !MADE.test(e.name)) files.push(path.join(at, e.name)) // 软链接的文件看它指向的那份；软链接的目录不跟（项目里的本来就会走到，也免得绕圈）
    }
    for (let i = 0; i < files.length; i += 64) {
      const hit = await Promise.all(files.slice(i, i + 64).map((f) => fs.promises.stat(f).then((s) => s.mtimeMs > since, () => false)))
      if (hit.includes(true)) return true
    }
    if ((seen += files.length) > maxFiles) return null
  }
  return false
}

/**
 * 这个会话的项目从 since 起动过没有。dirs：会话目录 + 用户在「改现有项目」里挑的文件夹。
 * 会话开在家目录、或者放着一堆项目的文件夹里，又挑过项目：只看那个项目（同一个仓库的上级照看，共用的包在那儿）。idle：从那一刻起模型还没干过活——目录说不准时就当没动过
 */
export async function projectTouched(dirs, since, { idle = false, ...opts } = {}) {
  const all = [...new Set(dirs.filter(Boolean).map((d) => path.resolve(d)))]
  const list = all.filter((d) => all.length < 2 || !(isHome(d) || (!isRepo(d) && all.some((x) => within(x, d) && !within(d, x)))))
  const said = await Promise.all(list.map((d) => touchedSince(d, since, opts)))
  if (said.includes(true)) return true
  return said.length && !said.includes(null) ? false : idle ? false : null
}
