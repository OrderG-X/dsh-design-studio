/**
 * 无地址栏的画布窗口：没有原生面板的宿主（终端里的 Claude Code、OpenCode 等）用它开画布。
 *
 *   1. 找本机的 Chromium 系浏览器，用 --app 开独立窗口，配单独的用户目录，不碰日常浏览器
 *   2. 一次性票据只写进 0600 的本地跳转文件，命令行里只有文件路径，ps 看不到票据
 *   3. 跳转文件用完即删。浏览器不可用、后台不接受跳转或启动失败时，回退默认浏览器并说明原因
 *   4. SSH 和没有桌面的环境不开窗，由调用方显示链接
 */

import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { detectBrowser } from '../browser.js'

// The daemon expires a ticket after 60 seconds. A cold browser start gets half of that.
const HANDOFF_TTL_MS = 30_000
const PROFILE_TTL_MS = 30 * 24 * 60 * 60_000
const LAUNCH_GRACE_MS = 800
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]'])
const CLEANER = 'const [, file, ms] = process.argv; setTimeout(() => import("node:fs").then(fs => fs.rm(file, { force: true }, () => {})), Number(ms))'

export function localCanvasUrl(value) {
  const url = new URL(value)
  if (!['http:', 'https:'].includes(url.protocol) || !LOOPBACK.has(url.hostname)) throw new Error('Expected a local canvas URL')
  return url
}

/** Whether this process can put a window in front of the user. */
export function desktopSession({ platform = process.platform, env = process.env } = {}) {
  if (env.SSH_CONNECTION || env.SSH_CLIENT || env.SSH_TTY) return { available: false, reason: 'ssh' }
  if (!['darwin', 'win32'].includes(platform) && !env.DISPLAY && !env.WAYLAND_DISPLAY) return { available: false, reason: 'headless' }
  return { available: true, reason: '' }
}

/** A Chromium browser that can show a window. Headless shells may be configured for screenshots only. */
export function findAppBrowser({ custom = '', env = process.env, platform = process.platform, home = os.homedir(), detect = detectBrowser, ...probe } = {}) {
  const headless = bin => /headless[-_ ]?shell[^\\/]*$/i.test(bin ?? '')
  let { bin } = detect({ custom, env, platform, home, ...probe })
  if (headless(bin)) {
    const { DSH_DESIGN_BROWSER, CHROME_BIN, ...rest } = env
    bin = detect({ env: rest, platform, home, ...probe }).bin
  }
  return bin && !headless(bin) ? bin : null
}

export function browserName(bin) {
  const names = [[/edge/i, 'Microsoft Edge'], [/brave/i, 'Brave'], [/vivaldi/i, 'Vivaldi'], [/chromium/i, 'Chromium'], [/(?:^|[\\/])arc$/i, 'Arc'], [/chrome/i, 'Google Chrome']]
  const file = String(bin).split(/[\\/]/).at(-1)
  return names.find(([pattern]) => pattern.test(file))?.[1] ?? file
}

export function appWindowArgs({ file, profile, platform = process.platform }) {
  return [
    `--app=${pathToFileURL(file).href}`, `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', '--disable-default-apps', '--disable-sync',
    // These otherwise download shared components again for every session profile.
    '--disable-background-networking', '--disable-component-update',
    ...(platform === 'darwin' ? ['--use-mock-keychain'] : platform === 'win32' ? [] : ['--password-store=basic']),
  ]
}

function handoffPage(url) {
  const target = JSON.stringify(url).replaceAll('<', '\\u003c')
  return '<!doctype html><html><head><meta charset="utf-8"><meta name="referrer" content="no-referrer">' +
    '<meta name="color-scheme" content="light dark"><title>Design Studio</title></head>' +
    `<body><script>location.replace(${target})</script></body></html>\n`
}

/**
 * A page opened from file:// is a cross-site navigation for the console. An
 * older daemon that is still running may refuse it, so ask before opening a
 * window that would only show an error. The ticket is never sent.
 */
export function acceptsHandoff(value, { timeoutMs = 1500 } = {}) {
  const { hostname, port, pathname } = new URL(value)
  return new Promise(resolve => {
    const request = http.get({
      hostname: hostname.replace(/^\[|\]$/g, ''), port, path: pathname, timeout: timeoutMs, agent: false,
      headers: { 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document' },
    }, response => {
      response.resume()
      resolve(response.statusCode === 200)
    })
    request.once('timeout', () => request.destroy())
    request.once('error', () => resolve(false))
    request.once('close', () => resolve(false))
  })
}

const exists = (io, file) => io.lstat(file).then(() => true, () => false)

async function windowRoot({ io, bin, paths, home, platform }) {
  // Snap confines Chromium to its own folder: it cannot read hidden folders in HOME.
  const snap = platform === 'linux' && (bin.startsWith('/snap/') || (/chromium/i.test(path.basename(bin)) && await exists(io, '/snap/bin/chromium')))
  if (snap) return path.join(home, 'snap', 'chromium', 'common', 'design-studio')
  return path.join(paths?.cacheDir ?? path.join(paths?.rootDir ?? path.join(home, '.design-studio'), 'cache'), 'app-window')
}

async function privateDir(io, dir) {
  await io.mkdir(dir, { recursive: true, mode: 0o700 })
  if (!(await io.lstat(dir)).isDirectory()) throw new Error(`Expected a directory at ${dir}`)
  await io.chmod(dir, 0o700)
  return dir
}

async function profileInUse(io, profile) {
  if (await exists(io, path.join(profile, 'lockfile'))) return true
  const owner = await io.readlink(path.join(profile, 'SingletonLock')).catch(() => '')
  const pid = Number(/-(\d+)$/.exec(owner)?.[1])
  if (!pid) return false
  try { process.kill(pid, 0); return true } catch (error) { return error.code === 'EPERM' }
}

// Best effort: a leftover file must not stop the canvas from opening.
async function sweep(io, handoffs, profiles, now) {
  const older = async (dir, name, ttl) => now - (await io.stat(path.join(dir, name))).mtimeMs > ttl
  for (const name of await io.readdir(handoffs).catch(() => [])) {
    try { if (await older(handoffs, name, HANDOFF_TTL_MS)) await io.rm(path.join(handoffs, name), { force: true }) } catch { /* Next time. */ }
  }
  for (const name of await io.readdir(profiles).catch(() => [])) {
    const profile = path.join(profiles, name)
    try {
      if (/^[0-9a-f]{16}$/.test(name) && await older(profiles, name, PROFILE_TTL_MS) && !await profileInUse(io, profile)) {
        await io.rm(profile, { recursive: true, force: true })
      }
    } catch { /* Next time. */ }
  }
}

function start(launch, bin, args) {
  return new Promise((resolve, reject) => {
    const child = launch(bin, args, { detached: true, stdio: 'ignore' })
    const timer = setTimeout(done, LAUNCH_GRACE_MS)
    function done(error) {
      clearTimeout(timer)
      child.removeAllListeners?.()
      // A late failure has no one left to report to.
      child.on?.('error', () => {})
      child.unref?.()
      if (error instanceof Error) reject(error)
      else resolve()
    }
    child.once('error', done)
    // Exit code 0 means a running window of the same profile took over. A
    // browser stopped by a signal has no exit code: it crashed or was killed.
    child.once('exit', (code, signal) => done(code === 0 && !signal ? undefined
      : new Error(signal ? `stopped by ${signal}` : `exited with code ${code}`)))
  })
}

/** The window is open by now, so a cleaner which cannot start must not fail the launch. */
function removeLater(io, launch, file, ms) {
  try {
    const child = launch(process.execPath, ['-e', CLEANER, file, String(ms)], { detached: true, stdio: 'ignore', windowsHide: true })
    child.on?.('error', () => {})
    child.unref?.()
  } catch { /* Handled below. */ }
  // The cleaner may also start and then crash or be killed. If this process lives that long it removes
  // the file as well, and twice does no harm. The next launch sweeps up otherwise.
  setTimeout(() => io.rm(file, { force: true }).catch(() => {}), ms).unref()
}

async function openWindow({ io, launch, bin, url, sessionId, paths, home, platform, now }) {
  const root = await privateDir(io, await windowRoot({ io, bin, paths, home, platform }))
  const handoffs = await privateDir(io, path.join(root, 'handoff'))
  const profiles = await privateDir(io, path.join(root, 'profiles'))
  await sweep(io, handoffs, profiles, now())
  const profile = await privateDir(io, path.join(profiles, createHash('sha256').update(sessionId || url.origin).digest('hex').slice(0, 16)))
  const time = new Date(now())
  await io.utimes(profile, time, time)
  const file = path.join(handoffs, `${randomUUID()}.html`)
  await io.writeFile(file, handoffPage(url.href), { flag: 'wx', mode: 0o600 })
  try {
    await start(launch, bin, appWindowArgs({ file, profile, platform }))
    removeLater(io, launch, file, HANDOFF_TTL_MS)
  } catch (error) {
    await io.rm(file, { force: true })
    throw error
  }
  return { profile, file }
}

/**
 * Open the canvas for a person. Returns how it was opened:
 *   { mode: 'app', browser }               its own window
 *   { mode: 'browser', reason, detail }    the default browser, with the reason
 *   { mode: 'link', reason }               nothing was opened, show the link
 */
export async function openAppWindow(value, {
  sessionId = '', paths, env = process.env, platform = process.platform, home = os.homedir(), custom = '',
  preferBrowser = false, openBrowser, io = fs, launch = spawn, findBrowser = findAppBrowser, accepts = acceptsHandoff, now = Date.now,
} = {}) {
  const url = localCanvasUrl(value)
  const desktop = desktopSession({ platform, env })
  if (!desktop.available && !(preferBrowser && desktop.reason === 'ssh')) return { mode: 'link', reason: desktop.reason }
  let reason = 'requested'
  let detail = ''
  if (!preferBrowser) {
    const bin = findBrowser({ custom, env, platform, home })
    if (!bin) reason = 'no-chromium'
    else if (!await accepts(url.href)) reason = 'handoff-refused'
    else {
      try {
        const opened = await openWindow({ io, launch, bin, url, sessionId, paths, home, platform, now })
        return { mode: 'app', browser: browserName(bin), ...opened }
      } catch (error) {
        reason = 'launch-failed'
        detail = `${browserName(bin)}: ${error.message}`
      }
    }
  }
  await openBrowser(url.href)
  return { mode: 'browser', reason, detail }
}
