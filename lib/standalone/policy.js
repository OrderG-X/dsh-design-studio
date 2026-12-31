import fs from 'node:fs'
import path from 'node:path'

export const STANDALONE_CAPABILITIES = Object.freeze({
  pubshare: false,
  phone: false,
  submit: false,
  ghauth: false,
  reveal: false,
  browserConfigWrite: false,
  marketWrite: false,
  importZip: false,
  importHtml: false,
  localCompile: false,
  fontsWrite: false,
  framesWrite: false,
  systemsWrite: false,
  outbox: true,
  fixNotes: true,
  existingProject: true,
})

// Exact keys from the plugin registry, including the spread market routes.
// The shell may read the global frame/system libraries, but cannot modify them.
// The standalone host must keep the market and font providers offline.
const GET = new Set([
  'state', 'history', 'colors', 'showcase', 'art', 'motion', 'rules', 'comps', 'bundle',
  'browser', 'fonts', 'systems', 'frames', 'systhumb', 'project',
  'works', 'workthumb', 'scrthumb', 'verthumb', 'inspire', 'inspimg', 'market', 'mthumb',
])
const POST = new Set([
  'open', 'view', 'before', 'close', 'rules', 'restore', 'replay', 'layout', 'screenop',
  'hidden', 'edit', 'style', 'sharecheck', 'compcheck', 'drift', 'states', 'ref', 'export',
  'doc', 'htmlpack', 'check', 'look', 'locate', 'tweak', 'mocksave', 'annsave', 'fixsave',
  'works',
])
const TOOLS = new Set([
  'preview_page', 'check_design', 'look_design', 'read_design_changes', 'studio_context',
  'wait_for_feedback', 'ack_feedback', 'begin_design_task', 'finish_design_task',
])

// MCP Apps hosts only. Kept out of TOOLS so that the CLI and text hosts never
// see them: studio_read and studio_write also need a canvas handle.
const UI_TOOLS = new Set(['open_studio', 'studio_read', 'studio_write'])

// Canvas actions beside the registry routes, by the bridge tool which may run them.
// Messages leave a native canvas through delivery.* only, never a direct outbox write.
const READ_ACTIONS = new Set(['capabilities', 'outbox.status', 'delivery.status', 'asset.grant', 'live.frame'])
const WRITE_ACTIONS = new Set([
  'task.cancel', 'asset.grant', 'window.open', 'live.start', 'live.stop', 'live.input',
  'delivery.claim', 'delivery.begin', 'delivery.complete', 'delivery.fail', 'delivery.uncertain', 'delivery.dismiss', 'delivery.resend', 'delivery.reminded',
])

// Export snapshots for discovery. Mutating either Set cannot change admission.
export const ALLOWED_ROUTES = new Set([...GET, ...POST])
export const STANDALONE_TOOLS = new Set(TOOLS)
export const STANDALONE_UI_TOOLS = new Set(UI_TOOLS)
export const isAllowedTool = name => TOOLS.has(name)
export const isUiTool = name => UI_TOOLS.has(name)

const denied = (reason, status = 403) => ({ allowed: false, status, reason })

/**
 * Pass the parsed body for POST and the query (URLSearchParams or object) for GET.
 * Route admission does not replace validating paths against the bound workspace.
 */
export function checkRoutePolicy(routeKey, method, body = {}) {
  if (!GET.has(routeKey) && !POST.has(routeKey)) return denied('route-disabled')
  if (!(method === 'GET' && GET.has(routeKey)) && !(method === 'POST' && POST.has(routeKey))) {
    return denied('method-disabled', 405)
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return denied('invalid-parameters')
  if (method === 'GET') {
    const has = key => body instanceof URLSearchParams ? body.has(key) : Object.hasOwn(body, key)
    if (has('op') || has('action')) return denied('action-disabled')
    // refresh can fetch a catalog, and indexed market thumbnails stage a download.
    if ((routeKey === 'market' && has('refresh')) || (routeKey === 'mthumb' && has('i'))) {
      return denied('market-download-disabled')
    }
  } else {
    if (body instanceof URLSearchParams || 'action' in body) return denied('action-disabled')
    switch (routeKey) {
      case 'works':
        // Only library metadata. Relocation accepts a new directory, reveal launches the OS.
        if (!['pin', 'unpin', 'keep', 'restore', 'hide'].includes(body.op)) return denied('action-disabled')
        break
      case 'screenop':
        if (!['copy', 'paste', 'remove'].includes(body.op)) return denied('action-disabled')
        break
      case 'restore':
        // Only allow the two-step restore flow. The tracker verifies plan ownership.
        if (body.op !== 'plan' && (body.op !== undefined || typeof body.planId !== 'string' || !body.planId)) {
          return denied('restore-plan-required')
        }
        break
      default:
        if ('op' in body) return denied('action-disabled')
    }
  }
  return { allowed: true, status: 200, reason: '' }
}

/** Admission for studio_read (GET) and studio_write (POST). `action` tells a canvas action from a registry route. */
export function checkBridgePolicy(route, method, params = {}) {
  if (typeof route !== 'string') return denied('route-disabled')
  if (READ_ACTIONS.has(route) || WRITE_ACTIONS.has(route)) {
    if (!(method === 'GET' ? READ_ACTIONS : WRITE_ACTIONS).has(route)) return denied('method-disabled', 405)
    return { allowed: true, status: 200, reason: '', action: true }
  }
  return checkRoutePolicy(route, method, params)
}

function inside(root, candidate) {
  const rel = path.relative(root, candidate)
  return !path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep)
}

/**
 * Relative paths start at workspaceRoot. Use the returned canonical path for I/O.
 * lstat distinguishes a missing name from a dangling link, which must fail closed.
 */
export function assertWithinWorkspace(targetPath, workspaceRoot, { allowMissingLeaf = false } = {}) {
  if (typeof targetPath !== 'string' || !targetPath || targetPath.includes('\0') ||
      typeof workspaceRoot !== 'string' || !workspaceRoot || workspaceRoot.includes('\0')) {
    return { ok: false, reason: 'invalid-path' }
  }
  // Check before resolve can collapse a parent segment following a symlink.
  if (targetPath.split(/[\\/]/).includes('..')) return { ok: false, reason: 'outside-workspace' }
  try {
    const base = path.resolve(workspaceRoot)
    const root = fs.realpathSync.native(base)
    if (!fs.statSync(root).isDirectory()) return { ok: false, reason: 'invalid-workspace' }
    let existing = path.resolve(base, targetPath)
    // An ancestor can be an alias (macOS /var → /private/var). Only the
    // canonical existing ancestor can be compared with the session root.
    const missing = []
    if (allowMissingLeaf === true) {
      while (!fs.lstatSync(existing, { throwIfNoEntry: false })) {
        const parent = path.dirname(existing)
        if (parent === existing) return { ok: false, reason: 'not-found' }
        missing.push(path.basename(existing))
        existing = parent
      }
    }
    const real = fs.realpathSync.native(existing)
    if (!inside(root, real)) return { ok: false, reason: 'outside-workspace' }
    if (missing.length && !fs.statSync(real).isDirectory()) return { ok: false, reason: 'not-directory' }
    const resolved = path.join(real, ...missing.reverse())
    return { ok: true, resolved }
  } catch (err) {
    return { ok: false, reason: err.code === 'ENOENT' ? 'not-found' : 'invalid-path' }
  }
}
