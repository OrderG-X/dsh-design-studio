/**
 * 只读素材网关：给沙箱里的原生画布取本地设计的样式、脚本、字体和图片。
 *
 * 和控制台分成两个端口。这里没有 Cookie、没有写操作、没有任何接口，只有
 *   GET /g/<256 位能力码>/<相对路径>
 * 能力码绑定一个会话的一个目标，换目标即作废。控制台仍然不回任何 CORS 头。
 *
 * HEAD /g/<能力码>/ 是探测：204 还有效，404 已作废，连不上才是网关不通。不列目录，GET 照旧 404。
 */

import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { MIME, resolveInRoot } from '../serve.js'

const TARGET = /^\/g\/([A-Za-z0-9_-]{43})\/([^?#]*)(?:\?[^#]*)?$/
const METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])
const DEFAULT_TTL = 30 * 60_000
const MAX_TTL = 12 * 60 * 60_000
const MAX_GRANTS = 16 // 每个会话
// 直接打开网页或 SVG 时也关在不透明来源里，不同会话的页面碰不到彼此的存储
const DOCUMENT = /\.(?:html?|svg|xml)$/i
const { O_RDONLY, O_NOFOLLOW = 0, O_NONBLOCK = 0 } = fs.constants

/** 日志里只留能力码前 6 位。 */
export const redactGrant = value => String(value).replace(/(\/g\/[A-Za-z0-9_-]{6})[A-Za-z0-9_-]+/g, '$1…')

const refuse = (status, reason) => Object.assign(new Error(reason), { status })

function openAsset(grant, raw) {
  let decoded
  try { decoded = decodeURIComponent(raw) } catch { throw refuse(400, 'invalid-path') }
  if (!decoded) throw refuse(404, 'not-found')
  // resolveInRoot 会把 .. 夹回根目录。这里不该出现，直接拒绝。
  if (/[\\\0]/.test(decoded) || decoded.split('/').some(part => part === '..' || part === '.')) throw refuse(403, 'forbidden')
  let root
  try { root = fs.realpathSync.native(grant.root) } catch { throw refuse(404, 'not-found') }
  if (root !== grant.root) throw refuse(403, 'forbidden') // 目录被挪走，原处换成了链接
  const hit = resolveInRoot(root, '/' + raw)
  if (!hit) throw refuse(403, 'forbidden')
  if (!hit.real) throw refuse(404, 'not-found')
  const rel = path.relative(root, hit.real).split(path.sep).join('/')
  if (grant.allow && !grant.allow(rel)) throw refuse(404, 'not-found')
  let fd
  try {
    // 检查之后最后一段又被换成链接或管道时，打开会失败或立即返回
    fd = fs.openSync(hit.real, O_RDONLY | O_NOFOLLOW | O_NONBLOCK)
    const stat = fs.fstatSync(fd)
    if (!stat.isFile()) throw refuse(404, 'not-found')
    return { fd, size: stat.size, file: hit.real }
  } catch (e) {
    if (fd !== undefined) fs.closeSync(fd)
    throw e.status ? e : refuse(404, 'not-found')
  }
}

export function createAssetGateway({ log = () => {}, now = () => Date.now() } = {}) {
  /** @type {Map<string, object>} 能力码 → 授权 */
  const grants = new Map()
  let origin = ''
  let host = ''
  let closing

  const drop = match => {
    let count = 0
    for (const [token, grant] of grants) if (match(grant) && grants.delete(token)) count++
    return count
  }

  function lookup(token) {
    const grant = grants.get(token)
    if (!grant) return null
    if (grant.expiresAt > now() && (!grant.isCurrent || grant.isCurrent())) return grant
    grants.delete(token)
    return null
  }

  function handle(req, res) {
    const { method, headersDistinct } = req
    if (!METHODS.has(method)) {
      res.setHeader('Allow', [...METHODS].join(', '))
      throw refuse(405, 'method-not-allowed')
    }
    // 防 DNS 重绑定：只认自己的 IP 和端口，连 localhost 也不认
    if (headersDistinct.host?.length !== 1 || headersDistinct.host[0] !== host) throw refuse(403, 'invalid-host')
    const origins = headersDistinct.origin ?? []
    if (origins.length > 1 || (origins.length && origins[0] !== 'null')) throw refuse(403, 'invalid-origin')
    const match = TARGET.exec(req.url)
    const grant = match && lookup(match[1])
    // 沙盒里来探测的，作废了也回 CORS 头：不然它的 fetch 只会报网络错误，分不清是作废还是网关不通。只透露「作废」这一件事
    const root = match?.[2] === ''
    const probing = root && origins.length > 0 &&
      (method === 'HEAD' || (method === 'OPTIONS' && req.headers['access-control-request-method'] === 'HEAD'))
    if (!grant && !probing) throw refuse(404, 'not-found')
    if (origins.length) res.setHeader('Access-Control-Allow-Origin', 'null')
    if (method === 'OPTIONS') {
      if (origins.length) {
        res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD')
        if (req.headers['access-control-request-private-network'] === 'true') {
          res.setHeader('Access-Control-Allow-Private-Network', 'true')
        }
      }
      res.writeHead(204)
      return res.end()
    }
    if (!grant) throw refuse(404, 'not-found')
    if (root && method === 'HEAD') {
      res.writeHead(204)
      return res.end()
    }
    const { fd, size, file } = openAsset(grant, match[2])
    res.setHeader('Content-Type', MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream')
    res.setHeader('Content-Length', size)
    if (DOCUMENT.test(file)) res.setHeader('Content-Security-Policy', 'sandbox allow-scripts')
    res.writeHead(200)
    if (method === 'HEAD' || !size) {
      fs.closeSync(fd)
      return res.end()
    }
    const stream = fs.createReadStream('', { fd, end: size - 1 })
    stream.on('error', e => { log('asset-gateway ' + e.code); res.destroy() })
    res.on('close', () => stream.destroy())
    stream.pipe(res)
  }

  const server = http.createServer((req, res) => {
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Vary', 'Origin')
    try { handle(req, res) } catch (e) {
      req.resume()
      const status = e.status ?? 500
      if (status === 500) log(`asset-gateway ${req.method} ${redactGrant(req.url)} ${redactGrant(e.message)}`)
      if (res.headersSent) return res.destroy()
      res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end(req.method === 'HEAD' ? '' : status === 500 ? 'internal' : e.message)
    }
  })

  /** 尽量用回上次的端口：宿主会留着画布和它的 CSP，端口一换图片就只能走慢通道。被占了就另挑一个 */
  async function listen(preferred = 0) {
    const on = port => new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen(port, '127.0.0.1', () => { server.off('error', reject); server.on('error', log); resolve() })
    })
    if (Number.isInteger(preferred) && preferred > 1023 && preferred < 65536) await on(preferred).catch(() => on(0))
    else await on(0)
    host = '127.0.0.1:' + server.address().port
    origin = 'http://' + host
    return origin
  }

  /**
   * 同一会话、目标、代次、版本再次申请时续期并沿用原能力码。
   * 目标或代次变了，这个会话先前的能力码全部作废。
   * @param grant.isCurrent 每次请求时再问一次目标是否仍然打开，不用等画布重新申请
   * @param grant.allow 按相对路径收窄范围，例如单文件设计不给同目录的其他网页
   */
  function issueGrant({ sessionId, targetKey, root, generation = '', version = '', ttlMs = DEFAULT_TTL, isCurrent, allow } = {}) {
    if (!origin || closing) throw new Error('Asset gateway is not running')
    for (const [name, value] of Object.entries({ sessionId, targetKey, root })) {
      if (typeof value !== 'string' || !value) throw new TypeError(name + ' is required')
    }
    if (!Number.isSafeInteger(ttlMs) || ttlMs < 1) throw new RangeError('Invalid ttlMs')
    const real = fs.realpathSync.native(root)
    if (!fs.statSync(real).isDirectory()) throw new TypeError('root must be a directory')
    const at = now()
    drop(grant => grant.expiresAt <= at || (grant.sessionId === sessionId &&
      (grant.targetKey !== targetKey || grant.generation !== generation || grant.root !== real)))
    const expiresAt = at + Math.min(ttlMs, MAX_TTL)
    let token = [...grants].find(([, grant]) => grant.sessionId === sessionId && grant.version === version)?.[0]
    if (token) {
      const grant = grants.get(token)
      Object.assign(grant, { expiresAt: Math.max(grant.expiresAt, expiresAt), isCurrent, allow })
    } else {
      const own = [...grants].filter(([, grant]) => grant.sessionId === sessionId)
      for (const [old] of own.slice(0, Math.max(0, own.length + 1 - MAX_GRANTS))) grants.delete(old)
      token = randomBytes(32).toString('base64url')
      grants.set(token, { sessionId, targetKey, root: real, generation, version, expiresAt, isCurrent, allow })
    }
    return { origin, token, baseUrl: `${origin}/g/${token}/`, expiresAt: grants.get(token).expiresAt }
  }

  function close() {
    return closing ??= (async () => {
      grants.clear()
      if (!server.listening) return
      const done = new Promise(resolve => server.close(resolve))
      server.closeAllConnections()
      await done
    })()
  }

  return {
    listen, close, issueGrant,
    get origin() { return origin },
    revokeSession: sessionId => drop(grant => grant.sessionId === sessionId),
    revokeTarget: (sessionId, targetKey) => drop(grant => grant.sessionId === sessionId && grant.targetKey === targetKey),
  }
}
