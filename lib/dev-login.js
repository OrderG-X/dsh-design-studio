/**
 * 开发服务器上要登录才看得到的页面：你在右侧栏里登录过，check_design / look_design 用的无头浏览器（全新身份）跟着用。
 *
 * 规矩（改这里先看一遍）：
 *   - 只放内存，不写盘、不进日志、不给模型看；预览关了、插件停了就没了
 *   - 只进不出：页面能交，没有任何接口能读回去
 *   - 只收右侧栏里这个预览自己的页面交的（serve.js 验来源；手机和公网入口到不了）
 *   - 只用在交它的那个本机地址上，每次开一个独立的浏览器身份，用完就扔，不和别的预览串
 *   - 换了项目（同一个端口也算）、关了预览、开发服务器停了：清掉
 *   - 地址里带的登录凭据（?access_token=…）不进给模型的字，也不拿去后台再开一次
 *
 * 这里全是纯函数，收和用分别在 serve.js、browser.js / tools/inspect.js。
 */

export const LOGIN_MAX = 512 * 1024 // 一次最多收多少
const MAX_COOKIES = 180 // 浏览器对一个域也就存这么多
const MAX_PAIRS = 400

/**
 * 「侧栏收没收起来」这类排版上的记忆不带：右侧栏窄，后台一打开就自己收了侧栏还记进 Cookie，
 * 带过去的话 1440 宽的截图里侧栏也是收着的，看着像坏了。只认名字像、值又是个开关的，别的照带
 */
const remembersLayout = (name, value) => /side-?_?(?:bar|menu|nav)|sider|collaps|drawer|(?:menu|nav)[-_.]?(?:open|status|state|fold)/i.test(name) &&
  /^(?:0|1|true|false|null|open(?:ed)?|closed?|show|hide|hidden|mini|expand(?:ed)?|collapsed?|fold(?:ed)?)$/i.test(String(value).replace(/^(?:%22|")|(?:%22|")$/g, ''))

/**
 * 请求头里的 Cookie → [{ name, value, httpOnly }]。
 * visible：页面脚本自己看得到的名字；请求头里有、它看不到的就是 HttpOnly，照样标上（无头浏览器里的页面脚本也不该看到）
 */
export function cookiesOf(header, visible) {
  const seen = new Set((Array.isArray(visible) ? visible : []).map(String))
  const out = new Map()
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=')
    const name = (i < 0 ? '' : part.slice(0, i)).trim()
    if (!name || /[\s,;=\x00-\x1f\x7f]/.test(name)) continue
    if (remembersLayout(name, part.slice(i + 1).trim())) continue
    if (!out.has(name)) out.set(name, { name, value: part.slice(i + 1).trim(), httpOnly: !seen.has(name) }) // 同名的浏览器把最贴近的排前面
    if (out.size >= MAX_COOKIES) break
  }
  return [...out.values()]
}

/** 页面交来的 localStorage / sessionStorage：[[键, 值], …]，不成样子的丢掉 */
export function pairsOf(list) {
  const out = []
  for (const x of Array.isArray(list) ? list : []) {
    if (!Array.isArray(x) || typeof x[0] !== 'string' || typeof x[1] !== 'string') continue
    if (/^__d(?:sh|dp)/.test(x[0]) || remembersLayout(x[0], x[1])) continue // 设计台自己存的、收没收侧栏
    out.push([x[0], x[1]])
    if (out.length >= MAX_PAIRS) break
  }
  return out
}

/** 收下来的一份：什么都没有给 null（等于没登录过） */
export function loginState(cookieHeader, body) {
  const b = body && typeof body === 'object' ? body : {}
  const s = { cookies: cookiesOf(cookieHeader, b.names), local: pairsOf(b.local), session: pairsOf(b.session) }
  return s.cookies.length || s.local.length || s.session.length ? s : null
}

/** 空身份：看登录页本身时用（带着登录状态去开登录页，多半直接被送回首页） */
export const NOBODY = Object.freeze({ cookies: [], local: [], session: [] })

/** 一个地址的路由：路径 + 单页应用的 #/ 路由，不要查询串 */
export function routeOf(url) {
  let u
  try { u = new URL(url, 'http://localhost') } catch { return '' }
  const dec = (x) => { try { return decodeURIComponent(x) } catch { return x } }
  const hash = /^#!?\//.test(u.hash) ? u.hash.split('?')[0] : ''
  return dec(u.pathname + hash)
}

/**
 * 路由里的登录凭据去掉：单点登录回来，地址栏里常带着 ?access_token=…、?code=…。
 * 这个路由会拿去在后台再开一次、也会写进给模型看的字里，两处都不该有它们。别的参数（?page=users）留着
 */
export function safeRoute(route) {
  const [, path = '', search = '', hash = ''] = /^([^?#]*)(\?[^#]*)?(#.*)?$/s.exec(String(route || '')) || []
  const clean = (q) => {
    const keep = q.replace(/^\?/, '').split('&').filter((p) => {
      const i = p.indexOf('=')
      const dec = (x) => { try { return decodeURIComponent(x) } catch { return x } }
      const k = dec(i < 0 ? p : p.slice(0, i)), v = dec(i < 0 ? '' : p.slice(i + 1))
      if (!p || /token|jwt|secret|passw|pwd|signature|credential|api[-_]?key|session|^(?:sid|sig|auth|ticket|otp)$/i.test(k)) return false
      return !(/^(?:code|state|key|nonce)$/i.test(k) && v.length >= 12) && v.length <= 64 && !/^eyJ/.test(v)
    })
    return keep.length ? '?' + keep.join('&') : ''
  }
  const h = /^#!?\//.test(hash) ? hash : /[=&]|^#.{41,}/.test(hash) ? '' : hash // #access_token=… 这种不是路由
  const at = h.indexOf('?')
  return path + clean(search) + (at < 0 ? h : h.slice(0, at) + clean(h.slice(at)))
}

const DOORS = /^(?:(?:user|member|account)?-?(?:log|sign)[-_]?(?:in|on|up)|sso|register|registration|forgot(?:[-_]?(?:password|pwd))?|(?:reset|find)[-_]?(?:password|pwd))(?:\.\w{2,5})?$/
const HALLS = /^(?:users?|accounts?|members?|auth|oauth2?|sessions?|passport|admin|public|app|web|index\.php|index\.html|[a-z]{2}(?:-[a-z]{2})?)$/

/**
 * 是不是登录、注册、找回密码这类没登录才看得到的页面。
 * 前面只能是 /user、/auth、/admin、/zh 这种前厅：/settings/sso、/logs/login、/device/register 是登录后的正常页面
 */
export function isLoginRoute(route) {
  const r = String(route || '')
  const hash = r.indexOf('#')
  const parts = (hash < 0 ? r : r.slice(hash).replace(/^#!?/, '')).split('?')[0].toLowerCase().split('/').filter(Boolean)
  for (const x of parts) {
    if (DOORS.test(x)) return true
    if (!HALLS.test(x)) return false
  }
  return /^(?:auth|passport)$/.test(parts[parts.length - 1] || '')
}

/**
 * 要看 url，页面实际停在 info.href：给 null（就是它）或 { at, moved, login }。
 * moved：换了路由。login：看到的是登录页 / 登录框，不是要看的那屏
 */
export function strayOf(url, info) {
  if (!info || !info.href) return null
  const flat = (r) => r.replace(/\/#!?\/$/, '/').replace(/(.)\/+$/, '$1') // /#/ 就是 /，结尾的 / 不算
  const want = flat(routeOf(url)), at = flat(routeOf(info.href))
  const moved = want !== at
  if (isLoginRoute(want)) return moved ? { at, moved, login: false } : null
  const login = !!info.gate || (moved && isLoginRoute(at)) // 跳去的地址不像登录页（/console/login），页面上却是登录框，也算
  return moved || login ? { at, moved, login } : null
}

/** 在页面自己的脚本跑之前把存储放好；同一个标签页里只放一次，之后页面自己改的不盖回去 */
export function seedScript(origin, state) {
  const data = JSON.stringify({ o: origin, l: state.local, s: state.session }).replace(/</g, '\\u003c')
  return `(()=>{const d=${data};if(location.origin!==d.o)return;try{if(sessionStorage.getItem('__dsh_seeded'))return;sessionStorage.setItem('__dsh_seeded','1')}catch{return}` +
    'for(const [k,v] of d.l)try{localStorage.setItem(k,v)}catch{}for(const [k,v] of d.s)try{sessionStorage.setItem(k,v)}catch{}})()'
}
