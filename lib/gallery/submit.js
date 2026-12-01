/**
 * 一键投稿到设计市场（不用离开 DSH、不用拖 zip、不用装 git）：
 *
 *   1. 连 GitHub：设备授权——插件给一个码，用户在 github.com/login/device 输进去点同意。
 *      拿到的令牌只要 public_repo（动自己的公开仓库、开 issue），存在这台电脑上（只有自己能读），
 *      不发给页面、不进日志；「断开」就删掉。
 *   2. 投稿：zip 放进投稿人自己的仓库——内容仓库的主人直接放内容仓库的一个分支，
 *      别人（包括有写权限的协作者）先 fork 一份放进去；只放一个提交，地址按提交号钉死（之后改不了内容）。
 *      机器人只认「仓库主人 = 投稿人」的地址，所以协作者也得走自己的 fork。
 *   3. 用投稿人的身份开投稿 issue，格式和网页表单一样（四个确认在插件里勾过了）。
 *      之后和网页表单投稿完全一样：机器人下载、检查、转 PR、贴审核卡。
 */

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { LIBRARY_DIR } from '../works.js'
import { readZip } from './zip.js'
import { isDerivedLicense } from './policy.js'

// OAuth 应用「DSH Design Studio」（OrderG-X 名下，开了设备授权）的 Client ID：公开的，不是密钥
export const GH_CLIENT_ID = process.env.DSH_DESIGN_GH_CLIENT_ID ?? 'Ov23li7T6UcUOBKYE7Tc'
export const GALLERY = 'OrderG-X/dsh-design-gallery'
export const AUTH_FILE = path.join(LIBRARY_DIR, 'github.json')
const API = 'https://api.github.com'
const SCOPE = 'public_repo'
const UA = 'dsh-design-studio'
export const ZIP_MAX = 8 * 1024 * 1024 // 和机器人收稿的上限一样

// 投稿表单「授权」「确认」两栏的原文（机器人按表单的格式读）。开源改写件的许可（MIT 这类）表单里没有选项，直接写许可名
export const FORM_LIC = { 'CC0-1.0': 'CC0-1.0（谁都能随便用，不用署名 / anyone can use it, no credit needed）', 'CC-BY-4.0': 'CC-BY-4.0（别人用要署你的名 / others must credit you）' }
const FORM_AGREE = [
  '这是我自己（或用设计台）做的原创设计，图片都是自己做的或 CC0 / 公有领域 / This is my original design; all images are mine or CC0 / public domain',
  '品牌是虚构的，没有仿冒真实网站、应用或机构 / The brand is made up and does not imitate a real site, app or organization',
  '里面没有真实的个人信息 / It contains no real personal data',
  '同意按上面选的授权公开，并收进设计市场 / I agree to publish it under the license above in the design gallery',
]
// 开源改写件（MIT 这类）不是原创：第一条换成改写的说法（机器人只对改写件许可的包认这句）
const FORM_AGREE_DER = '是我改写的开源模板，出处和署名都留在 ATTRIBUTION.md，图片都是自己做的或 CC0 / 公有领域 / It is my adaptation of an open-source template, with the source and credits kept in ATTRIBUTION.md; all images are mine or CC0 / public domain'

/** 出错的种类（页面按 code 出提示）：auth 要重新连、net 连不上 GitHub、denied 用户点了拒绝、expired 码过期… */
export class GhError extends Error {
  constructor(code, msg = '', status = 0) {
    super(msg || code)
    this.code = code
    this.status = status
  }
}

/** 投稿 issue 的正文：和网页表单交出来的一样（「### 标题」一段一段），机器人照常读；开头记着包的指纹（重试时认出投过了） */
export function issueBody({ zipUrl, slug = '', license = 'CC0-1.0', pack = '' }) {
  return [
    '<!-- 设计台一键投稿 / Submitted from the design studio -->',
    ...(/^[0-9a-f]{64}$/.test(pack) ? [`<!-- dsh-pack: ${pack} -->`] : []),
    '### 设计包 / Design pack',
    '',
    zipUrl,
    '',
    '### 短名 / Short name',
    '',
    /^[a-z0-9-]{3,40}$/.test(slug) ? slug : '_No response_',
    '',
    '### 授权 / License',
    '',
    // 开源改写件（MIT 这类）照原许可写；认不出的才按 CC0
    FORM_LIC[license] || (isDerivedLicense(license) ? license : FORM_LIC['CC0-1.0']),
    '',
    '### 确认 / Confirm',
    '',
    ...(isDerivedLicense(license) ? [FORM_AGREE_DER, ...FORM_AGREE.slice(1)] : FORM_AGREE).map((x) => `- [X] ${x}`),
    '',
  ].join('\n')
}

/** 包的内容指纹：文件路径 + 内容（不含 zip 里的时间），同一套内容重新打包也一样 */
export function packPrint(files) {
  const h = crypto.createHash('sha256')
  for (const f of [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))) {
    const d = Buffer.from(f.data)
    h.update(`${f.path}\0${d.length}\0`)
    h.update(d)
  }
  return h.digest('hex')
}

const PACK_RE = /^[0-9a-f]{64}$/
const LOGIN_RE = /^[A-Za-z0-9-]{1,39}$/
const activeSubmissions = new Set()
const issueBase = `https://github.com/${GALLERY}/issues/`
const digest = value => crypto.createHash('sha256').update(value).digest('hex')

/** Private records, separate from both github.json and the designer's files. */
export function submissionFiles(dir) {
  const fileOf = (key) => path.join(dir, digest(key) + '.json')
  return {
    read(key) {
      try { return JSON.parse(fs.readFileSync(fileOf(key), 'utf8')) }
      catch (e) { if (e.code === 'ENOENT') return null; throw e }
    },
    write(key, record) {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
      const file = fileOf(key), tmp = file + '.' + crypto.randomUUID() + '.tmp'
      try {
        fs.writeFileSync(tmp, JSON.stringify(record, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
        fs.renameSync(tmp, file)
      } finally { fs.rmSync(tmp, { force: true }) }
    },
  }
}

export function issueNumber(value) {
  const input = String(value ?? '').trim()
  const raw = input.toLowerCase().startsWith(issueBase.toLowerCase())
    ? input.slice(issueBase.length).split(/[?#]/, 1)[0].replace(/\/$/, '') : input
  const n = /^[1-9][0-9]{0,14}$/.test(raw) ? Number(raw) : 0
  return Number.isSafeInteger(n) ? n : 0
}

function receipt(issue) {
  const number = issueNumber(issue?.number)
  if (!number || issue?.pull_request || String(issue.html_url).toLowerCase() !== (issueBase + number).toLowerCase()) return null
  const state = issue.state === 'closed' ? 'closed' : 'open'
  const labels = Array.isArray(issue.labels) ? issue.labels.map(l => typeof l === 'string' ? l : l?.name) : []
  return { number, url: issueBase + number, state: labels.includes('rejected') ? 'rejected' : state, login: issue.user?.login || '' }
}

const attach = /https:\/\/github\.com\/user-attachments\/(?:files|assets)\/[\w-]+\/[^\s)"'<>]+?\.zip\b/gi
const allowedAttachment = url => url.protocol === 'https:' && !url.username && !url.password && !url.port
  && (url.hostname === 'github.com' || url.hostname.endsWith('.githubusercontent.com') || /^github-production-user-asset-[a-z0-9]+\.s3\.amazonaws\.com$/.test(url.hostname))
const packMarker = pack => `<!-- dsh-pack: ${pack} -->`
const hasMarker = (issue, pack) => String(issue?.body || '').split(/\r?\n/).includes(packMarker(pack))
const packTitle = (issue, ref) => ref && String(issue?.title || '').startsWith('投稿 / Submission:') && issue.title.endsWith(' · ' + ref)

function attachmentOf(issue) {
  const field = /^### 设计包 \/ Design pack\s*\r?\n([\s\S]*?)(?=^### |$(?![\s\S]))/m.exec(String(issue?.body || ''))?.[1]
  const urls = [...new Set(field?.match(attach) || [])]
  return urls.length === 1 ? urls[0] : ''
}

export function createGitHub({ file = AUTH_FILE, records = submissionFiles(path.join(path.dirname(file), 'gallery-uploads')), clientId = GH_CLIENT_ID, fetcher = (...a) => globalThis.fetch(...a), wait = (ms) => new Promise((r) => setTimeout(r, ms)), now = () => Date.now(), log = () => {} } = {}) {
  let flow = null // 正在等用户输码：{ code, uri, expiresAt, interval, error }
  const busyKey = path.resolve(file)
  let epoch = 0 // 每次「断开」加一：断开前发出去的换令牌、等输码，回来时作废，不能把授权又写回来
  let gen = 0 // 每次开始连、取消、断开都加一：要码的请求回来时对不上就作废（不能在取消之后又冒出一个码）

  function load() {
    try {
      const a = JSON.parse(fs.readFileSync(file, 'utf8'))
      return a && typeof a.token === 'string' && a.token && typeof a.login === 'string' ? a : null
    } catch { return null }
  }
  function save(a) {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    const tmp = `${file}.${process.pid}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(a, null, 2) + '\n', { mode: 0o600 })
    fs.renameSync(tmp, file)
    try { fs.chmodSync(file, 0o600) } catch { /* Windows 不认，没关系 */ }
  }
  function clear() {
    try { fs.rmSync(file, { force: true }) } catch { /* 删不掉下次再说 */ }
  }

  async function form(url, params) {
    let r
    try {
      r = await fetcher(url, { method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': UA }, body: new URLSearchParams(params).toString(), signal: AbortSignal.timeout(20000) })
    } catch (e) { throw new GhError('net', String((e && e.message) || e)) }
    // GitHub 临时出毛病（限流、5xx）：算连不上，授权留着，等会儿再试
    if (r.status === 429 || r.status >= 500) throw new GhError('net', `HTTP ${r.status}`)
    let j = null
    try { j = await r.json() } catch { j = null }
    if (!j || typeof j !== 'object') throw new GhError('net', `HTTP ${r.status}`)
    return j
  }

  async function call(token, method, p, body) {
    let r
    try {
      r = await fetcher(API + p, {
        method,
        headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': UA, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(90000),
      })
    } catch (e) { throw new GhError('net', String((e && e.message) || e)) }
    let j = null
    try { j = await r.json() } catch { j = null }
    // 令牌被拒：只删这一个（请求途中用户可能已经断开又重新连上了，新令牌不能跟着删）
    if (token && r.status === 401) {
      const a = load()
      if (a && a.token === token) clear()
      throw new GhError('auth', 'token rejected', 401)
    }
    if (r.status === 204) return null
    if (r.status < 200 || r.status >= 300) throw new GhError('api', String((j && j.message) || `HTTP ${r.status}`).slice(0, 200), r.status)
    // 回包读不全（被截断、不是 JSON）：当连不上，别把「没读到」当成「没有」接着往下走
    if (!j || typeof j !== 'object') throw new GhError('net', `bad response ${r.status}`)
    return j
  }

  const record = (j, who) => ({
    token: j.access_token,
    refresh: typeof j.refresh_token === 'string' ? j.refresh_token : '',
    expiresAt: Number(j.expires_in) > 0 ? now() + Number(j.expires_in) * 1000 : 0,
    refreshExpiresAt: Number(j.refresh_token_expires_in) > 0 ? now() + Number(j.refresh_token_expires_in) * 1000 : 0,
    login: String(who.login),
    id: Number(who.id) || 0,
  })

  /** 能用的令牌：快过期了先换新的；换不了就要重新连 */
  async function token() {
    const a = load()
    if (!a) throw new GhError('auth')
    if (!a.expiresAt || now() < a.expiresAt - 120000) return a.token
    if (a.refresh && (!a.refreshExpiresAt || now() < a.refreshExpiresAt)) {
      // 连不上 GitHub（form 抛 net）：原样抛出去，授权留着，等会儿再试；GitHub 明说不行才要重新连
      const at = epoch
      const j = await form('https://github.com/login/oauth/access_token', { client_id: clientId, grant_type: 'refresh_token', refresh_token: a.refresh })
      if (at !== epoch) throw new GhError('auth') // 等回包的时候用户断开了
      if (typeof j.access_token === 'string' && j.access_token) {
        save(record(j, a))
        return j.access_token
      }
      // 没给令牌也没说为什么：当临时故障，授权留着
      if (typeof j.error !== 'string' || !j.error) throw new GhError('net', 'refresh: no token')
    }
    clear()
    throw new GhError('auth')
  }

  async function poll(f, deviceCode) {
    const at = epoch
    while (flow === f && at === epoch) {
      await wait(f.interval * 1000)
      if (flow !== f) return
      if (now() > f.expiresAt) { f.error = 'expired'; return }
      let j
      try {
        j = await form('https://github.com/login/oauth/access_token', { client_id: clientId, device_code: deviceCode, grant_type: 'urn:ietf:params:oauth:grant-type:device_code' })
      } catch { continue } // 网络抖一下：接着等，码过期了自然停
      if (flow !== f) return
      if (j.error === 'authorization_pending') continue
      if (j.error === 'slow_down') { f.interval = Math.max(f.interval + 5, Number(j.interval) || 0); continue }
      if (j.error || typeof j.access_token !== 'string' || !j.access_token) { f.error = j.error === 'access_denied' ? 'denied' : j.error === 'expired_token' ? 'expired' : 'device'; return }
      const who = await call(j.access_token, 'GET', '/user')
      if (flow !== f || at !== epoch) return
      save(record(j, who))
      flow = null
      return
    }
  }

  /** 给页面看的状态：连上的账号、或者正在等输的码（令牌不出这个文件） */
  function status() {
    const a = load()
    return { ready: !!clientId, login: a ? a.login : '', flow: flow ? { code: flow.code, uri: flow.uri, expiresAt: flow.expiresAt, error: flow.error } : null, busy: activeSubmissions.has(busyKey) }
  }

  async function start() {
    if (!clientId) throw new GhError('noApp')
    flow = null
    const my = ++gen
    const j = await form('https://github.com/login/device/code', { client_id: clientId, scope: SCOPE })
    if (my !== gen) return status() // 等码的时候点了取消、断开或者又点了一次连
    if (typeof j.device_code !== 'string' || typeof j.user_code !== 'string') throw new GhError('device', String(j.error_description || j.error || ''))
    const uri = /^https:\/\/github\.com\/login\/device\b/.test(String(j.verification_uri)) ? String(j.verification_uri) : 'https://github.com/login/device'
    const f = { code: j.user_code.slice(0, 20), uri, expiresAt: now() + Math.min(Number(j.expires_in) || 900, 1800) * 1000, interval: Math.max(5, Number(j.interval) || 5), error: '' }
    flow = f
    poll(f, j.device_code).catch((e) => {
      if (flow === f) f.error = e instanceof GhError ? e.code : 'device'
      log(e)
    })
    return status()
  }

  function cancel() { gen++; flow = null }
  function logout() {
    epoch++
    gen++
    flow = null
    clear()
  }

  async function account(as) {
    const at = epoch
    const tok = await token()
    const api = (...args) => {
      if (at !== epoch) throw new GhError('auth')
      return call(tok, ...args)
    }
    const me = await api('GET', '/user')
    const login = String(me.login || '')
    if (at !== epoch) throw new GhError('auth')
    if (!LOGIN_RE.test(login)) throw new GhError('api', 'no login')
    if (as && String(as).toLowerCase() !== login.toLowerCase()) throw new GhError('who', login)
    return { api, login, id: Number(me.id) || 0 }
  }

  const uploadKey = (who, pack) => `${who.id || who.login.toLowerCase()}:${pack}`
  const zipUrlOf = r => r?.sha ? `https://github.com/${r.target}/raw/${r.sha}/submission.zip` : ''
  const showProgress = (r, login) => r ? {
    stage: r.issue ? 'submitted' : ({ pending: 'publicationUnknown', public: 'uploaded', removed: 'withdrawn' })[r.branchState] || 'uploading',
    login, issue: r.issue || null,
    branch: r.branch || '', repo: r.target || '',
    branchUrl: r.branch ? `https://github.com/${r.target}/tree/${r.branch}` : '',
    zipUrl: r.branch && r.branchState !== 'removed' ? zipUrlOf(r) : '',
    canWithdraw: !r.issue && (r.branchState === 'public' || r.branchState === 'pending'),
  } : null

  function progress(pack) {
    const who = load()
    return who && PACK_RE.test(pack) ? showProgress(records.read(uploadKey(who, pack)), who.login) : null
  }

  async function matchesAttachment(issue, pack) {
    const start = attachmentOf(issue)
    if (!start) return false
    let url = new URL(start)
    for (let i = 0; i < 5; i++) {
      if (!allowedAttachment(url)) break
      let reply
      try { reply = await fetcher(url.href, { redirect: 'manual', signal: AbortSignal.timeout(30000), headers: { 'User-Agent': UA } }) }
      catch { throw new GhError('net', 'could not download the submission attachment') }
      if (reply.status >= 300 && reply.status < 400 && reply.headers.get('location')) {
        url = new URL(reply.headers.get('location'), url)
        continue
      }
      if (reply.status !== 200 || !reply.body) throw new GhError('api', 'could not download the submission attachment', reply.status)
      if (Number(reply.headers.get('content-length')) > ZIP_MAX) { await reply.body.cancel?.(); return false }
      const chunks = []
      let size = 0
      try {
        for await (const chunk of reply.body) {
          size += chunk.length
          if (size > ZIP_MAX) return false
          chunks.push(Buffer.from(chunk))
        }
      } catch { throw new GhError('net', 'could not read the submission attachment') }
      try { return packPrint(readZip(Buffer.concat(chunks)).files) === pack }
      catch { return false }
    }
    return false
  }

  async function getIssue(number) {
    const found = await call(null, 'GET', `/repos/${GALLERY}/issues/${number}`)
    if (receipt(found)?.number !== number) throw new GhError('issueMismatch')
    return found
  }

  async function verify({ issue, pack, manualRef, ref, previous }) {
    const number = issueNumber(issue)
    if (!number) throw new GhError('issueNumber')
    const found = await getIssue(number)
    if (number === previous?.number || hasMarker(found, pack)
      || ((packTitle(found, manualRef) || packTitle(found, ref)) && await matchesAttachment(found, pack))) return receipt(found)
    throw new GhError('issueMismatch')
  }

  async function findIssue({ api, login }, { pack, manualRef }, known) {
    if (known) {
      const found = await api('GET', `/repos/${GALLERY}/issues/${known.number}`)
      if (receipt(found)?.number !== known.number) throw new GhError('issueMismatch')
      return receipt(found)
    }
    // The bot also closes issues, including submissions already merged.
    for (let page = 1; page <= 10; page++) {
      const mine = await api('GET', `/repos/${GALLERY}/issues?creator=${encodeURIComponent(login)}&state=all&per_page=100&page=${page}`)
      if (!Array.isArray(mine)) throw new GhError('net', 'issues: not a list')
      for (const issue of mine) {
        const got = receipt(issue)
        if (got && (hasMarker(issue, pack) || (packTitle(issue, manualRef) && await matchesAttachment(issue, pack)))) return got
      }
      if (mine.length < 100) return null
    }
    throw new GhError('api', 'too many issues to check for duplicates')
  }

  async function branchExists(api, r) {
    try {
      const ref = await api('GET', `/repos/${r.target}/git/ref/heads/${r.branch}`)
      if (ref?.object?.sha !== r.sha) throw new GhError('branchChanged')
      return true
    } catch (e) {
      if (e.status === 404) return false
      throw e
    }
  }

  async function upload(api, login, opts, saved, save) {
    const r = saved.branchState === 'removed' ? { target: saved.target } : { ...saved }
    if (!r.target) {
      r.target = GALLERY
      if (login.toLowerCase() !== GALLERY.split('/')[0].toLowerCase()) {
        const fk = await api('POST', `/repos/${GALLERY}/forks`, { default_branch_only: true })
        const owner = String(fk.owner?.login || '')
        if (typeof fk.full_name !== 'string' || owner.toLowerCase() !== login.toLowerCase()
          || fk.full_name.split('/')[0].toLowerCase() !== login.toLowerCase()
          || !/^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/.test(fk.full_name)) throw new GhError('fork', String(fk.full_name || ''))
        r.target = fk.full_name
      }
      save(r)
    }
    const git = `/repos/${r.target}/git`
    if (!r.blob) {
      for (let i = 0; ; i++) {
        try {
          const blob = await api('POST', git + '/blobs', { content: opts.zip.toString('base64'), encoding: 'base64' })
          if (!/^[0-9a-f]{40}$/.test(String(blob.sha))) throw new GhError('api', 'no blob')
          r.blob = blob.sha
          save(r)
          break
        } catch (e) {
          if (i >= 14 || (e.status !== 404 && e.status !== 409)) throw e
          await wait(5000)
        }
      }
    }
    if (!r.tree) {
      const tree = await api('POST', git + '/trees', { tree: [{ path: 'submission.zip', mode: '100644', type: 'blob', sha: r.blob }] })
      if (!/^[0-9a-f]{40}$/.test(String(tree.sha))) throw new GhError('api', 'no tree')
      r.tree = tree.sha
      save(r)
    }
    if (!r.sha) {
      const commit = await api('POST', git + '/commits', { message: `design submission ${opts.ref}`, tree: r.tree, parents: [] })
      if (!/^[0-9a-f]{40}$/.test(String(commit.sha))) throw new GhError('api', 'no commit')
      r.sha = commit.sha
      save(r)
    }
    const hadBranch = !!r.branch
    if (!hadBranch) {
      const ref = /^[a-z0-9-]{1,40}$/.test(opts.ref) ? opts.ref : opts.pack.slice(0, 12)
      r.branch = `dsh-submit/${ref}-${crypto.randomBytes(8).toString('hex')}`
      r.branchState = 'pending'
      save(r) // A lost create-ref response must leave enough information to check the exact ref.
    }
    if (!hadBranch || !await branchExists(api, r)) {
      try { await api('POST', git + '/refs', { ref: 'refs/heads/' + r.branch, sha: r.sha }) }
      catch (e) {
        if (!await branchExists(api, r)) throw e
      }
    }
    r.branchState = 'public'
    save(r)
    return r
  }

  async function submitOnce({ zip, title, ref, slug, license, pack: fp = '', manualRef, as = '' }) {
    if (!Buffer.isBuffer(zip) || !zip.length) throw new GhError('zip')
    if (zip.length > ZIP_MAX) throw new GhError('big')
    const who = await account(as)
    const { api, login } = who
    const pack = PACK_RE.test(fp) ? fp : digest(zip)
    const key = uploadKey(who, pack)
    let r = records.read(key) || {}
    const save = next => { records.write(key, next); r = { ...next } }
    try {
      let match = await findIssue(who, { pack, manualRef }, r.issue)
      if (!match && r.issueAttempt) {
        // Give an accepted POST with a lost response a chance to appear in the issue list.
        await wait(2000)
        match = await findIssue(who, { pack, manualRef })
      }
      let issue = match
      if (!issue) {
        await upload(api, login, { zip, ref, pack }, r, save)
        save({ ...r, issueAttempt: true })
        const created = await api('POST', `/repos/${GALLERY}/issues`, {
          title: `投稿 / Submission: ${String(title).replace(/\s+/g, ' ').trim().slice(0, 60)} · ${ref}`,
          body: issueBody({ zipUrl: zipUrlOf(r), slug, license, pack }),
          labels: ['submission'],
        })
        issue = receipt(created)
        if (!issue) throw new GhError('api', 'no issue')
      }
      issue = { ...issue, login: issue.login || login }
      save({ ...r, issue, issueAttempt: false })
      return { ...issue, fork: r.target && r.target !== GALLERY ? r.target : '', again: !!match, progress: showProgress(r, login) }
    } catch (e) {
      e.progress = showProgress(r, login)
      throw e
    }
  }

  async function withdrawOnce({ pack, manualRef, as = '' }) {
    if (!PACK_RE.test(pack)) throw new GhError('zip')
    const who = await account(as)
    const { api, login } = who
    const key = uploadKey(who, pack)
    let r = records.read(key)
    if (!r?.branch) throw new GhError('notUploaded')
    try {
      const issue = await findIssue(who, { pack, manualRef }, r.issue)
      if (issue) {
        r = { ...r, issue }
        records.write(key, r)
        throw new GhError('alreadySubmitted')
      }
      if (r.branchState !== 'removed' && await branchExists(api, r)) {
        try { await api('DELETE', `/repos/${r.target}/git/refs/heads/${r.branch}`) }
        catch (e) { if (await branchExists(api, r)) throw e }
      }
      r = { ...r, branchState: 'removed' }
      records.write(key, r)
      return showProgress(r, login)
    } catch (e) {
      e.progress = showProgress(r, login)
      throw e
    }
  }

  async function run(op, opts) {
    if (activeSubmissions.has(busyKey)) throw new GhError('busy')
    activeSubmissions.add(busyKey)
    try { return await op(opts) } finally { activeSubmissions.delete(busyKey) }
  }

  return { status, start, cancel, logout, submit: opts => run(submitOnce, opts), withdraw: opts => run(withdrawOnce, opts), verify, progress, token }
}
