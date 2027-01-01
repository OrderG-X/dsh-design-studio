import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { describeWork } from '../gallery/routes.js'
import { createSessionStore, listScreens } from '../core.js'
import { createLibrary } from '../works.js'
import { isProjectDirectory } from './mcp.js'
import { assertWithinWorkspace } from './policy.js'

const MAX_DESIGNS = 60
const PICK_MS = 10 * 60_000
const deny = (reason, status = 400) => Object.assign(new Error(reason), { status })
const NAMES = { zh: '新设计', en: 'New design', ru: 'Новый дизайн' }
const PROMPTS = { zh: '选择要打开的文件夹', en: 'Choose the folder to open', ru: 'Выберите папку' }

/** The folder dialog of the system. Resolves to '' when the user cancels it. */
export function chooseFolder(prompt, { platform = process.platform, run = execFile } = {}) {
  const attempts = platform === 'darwin'
    ? [['osascript', ['-e', 'activate', '-e', `POSIX path of (choose folder with prompt ${JSON.stringify(prompt)})`]]]
    : platform === 'win32'
      ? [['powershell.exe', ['-NoProfile', '-STA', '-Command', [
        '[Console]::OutputEncoding=[Text.Encoding]::UTF8', 'Add-Type -AssemblyName System.Windows.Forms',
        '$d=New-Object System.Windows.Forms.FolderBrowserDialog', `$d.Description='${prompt.replace(/'/g, "''")}'`,
        '$o=New-Object System.Windows.Forms.Form -Property @{TopMost=$true}', "if($d.ShowDialog($o) -eq 'OK'){$d.SelectedPath}",
      ].join(';')]]]
      : [['zenity', ['--file-selection', '--directory', '--title=' + prompt]], ['kdialog', ['--title', prompt, '--getexistingdirectory']]]
  const attempt = ([[file, args], ...rest]) => new Promise((resolve, reject) => {
    run(file, args, { timeout: PICK_MS, windowsHide: true, encoding: 'utf8' }, (error, stdout) => {
      if (error?.code === 'ENOENT') return rest.length ? attempt(rest).then(resolve, reject) : reject(deny('folder-dialog-unavailable', 501))
      resolve(error ? '' : String(stdout).replace(/[\r\n]+$/, ''))
    })
  })
  return attempt(attempts)
}

/**
 * What a canvas shows when the user opened it from the menu of the host: no conversation and no project says
 * what it belongs to, so the user picks a design, starts one or opens a folder. The canvas only ever names
 * ids and tokens given out here, never a path.
 */
export function createLauncher({ paths, sessions, thumbnail, log = () => {}, choose = chooseFolder, now = () => new Date() }) {
  const library = createLibrary({ dir: paths.libraryDir, home: paths.home, log })
  const store = createSessionStore(paths.storeFile)
  const picks = new Map() // token -> { done: Promise, folder? }, one for every click on Open folder
  const given = new Map() // directory made for a new design -> the canvas which has it
  let dialog // The one on screen. There is never a second.

  const known = () => library.list().filter(work => !work.hidden && work.kind !== 'system').map(work => describeWork(work)).filter(work => work.exists && work.first)
  // `within`: the host named the project, or several, so the canvas shows the designs of those only.
  const inside = (work, within) => !within || [within].flat().some(root => assertWithinWorkspace(work.dir, root).ok)
  function find(id, within) {
    const work = known().find(item => item.id === id)
    if (!work || !inside(work, within)) throw deny('unknown-design', 404)
    return work
  }
  /** The project around a design: the innermost directory somebody worked in, or its own. Never more than the host named. */
  function projectOf(work, within) {
    const limits = within ? [within].flat() : []
    const roots = [...limits, ...sessions.list().map(row => row.workspaceRoot).filter(root => !within || limits.some(limit => assertWithinWorkspace(root, limit).ok))]
      .filter(root => isProjectDirectory(root, paths.home) && assertWithinWorkspace(work.dir, root).ok)
    return roots.reduce((best, root) => root.length > best.length ? root : best, '') || work.dir
  }

  function list({ within } = {}) {
    // Designs only an agent has opened so far are not in the library yet.
    try { library.sync(store.load()) } catch (error) { if (error.code !== 'ENOENT') log(error) }
    const designs = known().filter(work => inside(work, within)).sort((a, b) => b.pinned - a.pinned || b.updated - a.updated).slice(0, MAX_DESIGNS)
    return { ok: true, designs: designs.map(work => ({
      id: work.id, title: work.title, kind: work.kind, screens: work.screens, updated: work.updated, project: path.basename(projectOf(work, within)),
    })) }
  }

  async function thumb({ id, within }) {
    const work = find(id, within)
    return { ok: true, ...await thumbnail({ id: work.id, dir: work.dir }) }
  }

  function create(lang, canvas, within) {
    // In the project the host named: the conversation may write nowhere else.
    const root = within ? [within].flat()[0] : path.join(paths.home, 'Design Studio')
    const at = now(), two = value => String(value).padStart(2, '0')
    const name = `${NAMES[lang] ?? NAMES.en} ${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`
    fs.mkdirSync(root, { recursive: true })
    for (let n = 1; ; n++) {
      const dir = path.join(root, n > 1 ? `${name} ${n}` : name)
      try {
        fs.mkdirSync(dir)
        given.set(dir, canvas)
        return dir
      } catch (error) { if (error.code !== 'EEXIST' || n > 999) throw error }
      // One started earlier in which nothing was made yet. Not if it belongs to another window, which may be about to.
      if (given.has(dir) ? given.get(dir) !== canvas : usedBefore(dir)) continue
      try {
        // A link may lead out of the project.
        if (!fs.lstatSync(dir).isDirectory() || !fs.readdirSync(dir).every(entry => entry === '.DS_Store')) continue
        given.set(dir, canvas)
        return dir
      } catch { /* A file has the name. */ }
    }
  }

  function usedBefore(dir) {
    try { return sessions.list({ workspace: dir }).length > 0 } catch { return true }
  }

  function pick({ lang }) {
    // Somebody else asked for the dialog on screen. What is chosen there must not open in this window too.
    if (dialog) throw deny('folder-dialog-open', 409)
    const token = randomUUID(), mine = dialog = {}
    picks.set(token, mine)
    if (picks.size > 16) picks.delete(picks.keys().next().value)
    mine.done = Promise.resolve().then(() => choose(PROMPTS[lang] ?? PROMPTS.en))
      .then(folder => { mine.folder = folder }, error => { mine.folder = ''; mine.error = error.message })
      .finally(() => { dialog = undefined })
    return { ok: true, token }
  }

  /** Answers within waitMs, so no host gives up on the call while the dialog is open. */
  async function picked({ token, waitMs = 7000 }) {
    const mine = picks.get(token)
    if (!mine) throw deny('unknown-pick', 404)
    let timer
    await Promise.race([mine.done, new Promise(resolve => { timer = setTimeout(resolve, waitMs) })])
    clearTimeout(timer)
    if (mine.folder === undefined) return { ok: true, state: 'waiting' }
    if (mine.error) return { ok: false, state: 'failed', error: mine.error }
    if (!mine.folder) return { ok: true, state: 'cancelled' }
    return isProjectDirectory(mine.folder, paths.home) ? { ok: true, state: 'chosen', name: path.basename(mine.folder) } : { ok: false, state: 'failed', error: 'not-a-project' }
  }

  /** The directory to work in, and the design to show there. */
  function open({ id, token, create: fresh, lang, within, canvas }) {
    if (id !== undefined) {
      const work = find(id, within)
      return { workspace: projectOf(work, within), target: work.target, workId: work.id }
    }
    if (token !== undefined) {
      const workspace = picks.get(token)?.folder
      if (!workspace || !isProjectDirectory(workspace, paths.home)) throw deny('unknown-pick', 404)
      picks.delete(token)
      let screens = []
      try { screens = listScreens(workspace) } catch { /* Its own home page says what can be done there. */ }
      return { workspace, ...(screens.length && { target: workspace }) }
    }
    if (fresh !== true) throw deny('nothing-to-open')
    return { workspace: create(lang, canvas, within) }
  }

  return { list, thumb, pick, picked, open }
}
