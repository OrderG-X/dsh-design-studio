import { randomBytes, timingSafeEqual } from 'node:crypto'

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])
const HOSTS = new Set(['127.0.0.1', 'localhost'])
const SINGLE_HEADERS = ['host', 'origin', 'authorization', 'sec-fetch-site', 'sec-fetch-mode', 'sec-fetch-dest']
const WRITE = new Set(['POST', 'PUT', 'DELETE', 'PATCH'])
const SESSION_FIELDS = ['session', 'sessionId']
const secret = () => randomBytes(32).toString('base64url')
const isSecret = value => typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value)
const deny = (reason, status = 403) => ({ ok: false, status, reason })

// A grant is for one literal URL pathname. Do not let URL normalization or a
// caller-supplied route label turn a different request target into that path.
function validPath(pathname) {
  if (typeof pathname !== 'string' || !pathname.startsWith('/') || pathname.startsWith('//') ||
      /[?#\\\s\x00-\x1f\x7f]/.test(pathname)) return false
  try {
    return new URL(pathname, 'http://localhost').pathname === pathname &&
      !/[\x00-\x1f\x7f\\]/.test(decodeURIComponent(pathname)) && !/%2f/i.test(pathname)
  } catch { return false }
}

function sameSession(id, requested, query, req) {
  if (requested !== '' && requested !== id) return false
  let body = req.body
  if (Buffer.isBuffer(body) || typeof body === 'string') {
    try { body = JSON.parse(body.toString() || '{}') } catch { return false }
  }
  for (const key of SESSION_FIELDS) {
    if (query.getAll(key).some(value => value !== id)) return false
    if (req.query instanceof URLSearchParams) {
      if (req.query.getAll(key).some(value => value !== id)) return false
    } else if (req.query != null && Object.hasOwn(req.query, key) && req.query[key] !== id) return false
    if (body != null && Object.hasOwn(body, key) && body[key] !== id) return false
  }
  return true
}

/** Process-local credentials. No cookies, persisted tokens or proxy headers. */
export function createConsoleAuth({
  port, hosts = ['127.0.0.1', 'localhost'], ticketTtlMs = 60_000,
  resourceGrantTtlMs = 30_000, maxSessions = 128, now = () => Date.now(),
}) {
  if (!/^[1-9]\d{0,4}$/.test(String(port)) || Number(port) > 65535) throw new RangeError('invalid console port')
  if (!Number.isSafeInteger(maxSessions) || maxSessions < 1) throw new RangeError('invalid maxSessions')
  if (![ticketTtlMs, resourceGrantTtlMs].every(n => Number.isSafeInteger(n) && n >= 0)) throw new RangeError('invalid TTL')
  const allowedHosts = new Set(hosts.map(h => h.toLowerCase()).filter(h => HOSTS.has(h)).map(h => h + ':' + port))
  const sessions = new Map()

  // Keep all credentials under their session so eviction and revocation are atomic.
  function touch(entry) {
    sessions.delete(entry.id)
    sessions.set(entry.id, entry)
    if (sessions.size > maxSessions) sessions.delete(sessions.keys().next().value)
  }

  function issueTicket(sessionId, ttlMs = ticketTtlMs) {
    if (typeof sessionId !== 'string' || !sessionId || sessionId.trim() !== sessionId || sessionId.length > 256) {
      throw new TypeError('invalid sessionId')
    }
    const time = now()
    for (const entry of sessions.values()) {
      for (const [key, expires] of entry.tickets) if (expires <= time) entry.tickets.delete(key)
      if (!entry.tickets.size && !entry.tokens.length) sessions.delete(entry.id)
    }
    const entry = sessions.get(sessionId) || { id: sessionId, tickets: new Map(), tokens: [], grants: new Map() }
    const ticket = secret()
    entry.tickets.set(ticket, time + ttlMs)
    touch(entry)
    return ticket
  }

  function exchangeTicket(ticket) {
    if (isSecret(ticket)) {
      for (const entry of sessions.values()) {
        const expires = entry.tickets.get(ticket)
        if (!entry.tickets.delete(ticket)) continue
        if (expires <= now()) return { ok: false, reason: 'expired-ticket' }
        const token = secret()
        entry.tokens.push(Buffer.from(token))
        touch(entry)
        return { ok: true, token, sessionId: entry.id }
      }
    }
    return { ok: false, reason: 'invalid-ticket' }
  }

  function sessionFor(token) {
    if (!isSecret(token)) return null
    const bytes = Buffer.from(token)
    let found = null
    for (const entry of sessions.values()) {
      for (const expected of entry.tokens) {
        if (timingSafeEqual(expected, bytes)) found = entry
      }
    }
    return found
  }

  // Return the opaque grant string (or null). A client can shorten its lifetime only.
  function issueResourceGrant(token, { sessionId, pathname, ttlMs = resourceGrantTtlMs } = {}) {
    const entry = sessionFor(token)
    if (!entry || sessionId !== entry.id || !validPath(pathname) || !Number.isSafeInteger(ttlMs) || ttlMs <= 0) return null
    const time = now()
    for (const [key, item] of entry.grants) if (item.expires <= time) entry.grants.delete(key)
    const grant = secret()
    entry.grants.set(grant, { pathname, expires: time + Math.min(ttlMs, resourceGrantTtlMs) })
    touch(entry)
    return grant
  }

  // IncomingMessage is a stream. The dispatcher must pass the same JSON body
  // it forwards to the handler as req.body (parsed, string or Buffer).
  function verifyRequest(req, { kind = 'api', sessionId = '', allowResourceGrant = false, pathname = '' } = {}) {
    if (!LOOPBACK.has(req.socket?.remoteAddress)) return deny('non-loopback')
    const headers = req.headers || {}
    const distinct = req.headersDistinct
    for (const key of SINGLE_HEADERS) {
      if (distinct?.[key]?.length > 1 || (headers[key] !== undefined && typeof headers[key] !== 'string')) {
        return deny('invalid-header')
      }
    }
    const host = headers.host?.toLowerCase()
    if (!allowedHosts.has(host)) return deny('invalid-host')
    const { method } = req
    const read = method === 'GET' || method === 'HEAD'
    const publicRead = kind === 'page' || kind === 'static'
    const site = headers['sec-fetch-site']
    const topNav = kind === 'page' && site === 'cross-site' &&
      headers['sec-fetch-mode'] === 'navigate' && headers['sec-fetch-dest'] === 'document'
    if (site !== undefined && site !== 'same-origin' && !(publicRead && site === 'none') && !topNav) return deny('fetch-site')
    const browser = headers['sec-fetch-mode'] !== undefined
    const { origin } = headers
    // Match the complete serialized origin, including this spelling of Host and
    // port. A URL with credentials, a path or a list of origins is never valid.
    if (origin !== undefined && origin.toLowerCase() !== 'http://' + host) return deny('invalid-origin')
    if (publicRead) return read ? { ok: true, sessionId: '', token: '' } : deny('method')
    if (kind !== 'exchange' && kind !== 'api') return deny('unknown-kind')
    if (WRITE.has(method) && browser && !origin) return deny('missing-origin')
    if (kind === 'exchange') {
      if (method !== 'POST') return deny('method')
      if (!origin) return deny('missing-origin')
      if (browser && site !== 'same-origin') return deny('fetch-site')
      return { ok: true, sessionId: '', token: '' }
    }
    if (!read && !WRITE.has(method)) return deny('method')

    const target = req.url ?? (pathname || '/')
    if (typeof target !== 'string' || !target.startsWith('/') || target.startsWith('//') || /[#\\\x00-\x1f\x7f]/.test(target)) {
      return deny('invalid-url')
    }
    const url = new URL(target, 'http://' + host)
    const grants = url.searchParams.getAll('_grant')
    let entry
    let token = ''
    if (grants.length) {
      if (allowResourceGrant !== true || method !== 'GET' || headers.authorization !== undefined ||
          grants.length !== 1 || !isSecret(grants[0])) return deny('invalid-grant', 401)
      const rawPath = target.split('?', 1)[0]
      if (!validPath(rawPath) || (pathname !== '' && pathname !== rawPath)) return deny('grant-path')
      for (const candidate of sessions.values()) {
        const grant = candidate.grants.get(grants[0])
        if (!grant) continue
        if (grant.expires <= now()) {
          candidate.grants.delete(grants[0])
          return deny('expired-grant', 401)
        }
        if (grant.pathname !== rawPath) return deny('grant-path')
        entry = candidate
        break
      }
      if (!entry) return deny('invalid-grant', 401)
    } else {
      token = /^Bearer ([A-Za-z0-9_-]{43})$/i.exec(headers.authorization || '')?.[1]
      entry = sessionFor(token)
      if (!entry) return deny('invalid-token', 401)
    }
    if (!sameSession(entry.id, sessionId, url.searchParams, req)) return deny('session-mismatch')
    touch(entry)
    // Never exchange a resource grant back into its issuer's bearer token.
    return { ok: true, sessionId: entry.id, token }
  }

  return { issueTicket, exchangeTicket, revokeSession: id => sessions.delete(id), issueResourceGrant, verifyRequest }
}

function previewOrigin(value) {
  if (typeof value !== 'string') return false
  const match = /^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::([1-9]\d{0,4}))?\/?$/i.exec(value)
  return match && (!match[1] || Number(match[1]) <= 65535)
}

export function applySecurityHeaders(res, { kind = 'api', nonce = '', previewOrigins = [] } = {}) {
  for (const key of res.getHeaderNames?.() || []) {
    if (/^access-control-allow-/i.test(key)) res.removeHeader(key)
  }
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader('Cache-Control', kind === 'static' ? 'private, max-age=300' : 'no-store')
  if (kind !== 'page') return
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
  const frames = new Set(["'self'", 'blob:']) // 'self': the component demos, which bring a stricter policy of their own
  for (const value of previewOrigins) if (previewOrigin(value)) frames.add(new URL(value).origin)
  const nonceSource = typeof nonce === 'string' && /^[\w+/-]+={0,2}$/.test(nonce) ? " 'nonce-" + nonce + "'" : ''
  res.setHeader('Content-Security-Policy', [
    "default-src 'self'",
    "script-src 'self'" + nonceSource,
    "style-src 'self'" + nonceSource,
    'frame-src ' + [...frames].join(' '),
    "connect-src 'self' blob:",
    "img-src 'self' data: blob:",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
  ].join('; '))
}
