/**
 * 「用这个开始」：把一个设计包（朋友传的 zip，以后还有市场下载的）落到用户电脑上的一个新文件夹里
 *
 *   1. 规范化（去注释、站外链接改成 #）后，用和机器人同一份规则再查一遍；不过就拒
 *   2. 定目标目录：<会话目录>/<名字>，重名加 -2；会话目录是家目录或没有时放 ~/DSH 设计/<名字>
 *   3. 新建目录（必须是新的），防软链接越界，按清单里屏的顺序逐个写（画布按创建时间排，清单也认）
 *   4. design.json 带上来源（from），CC-BY 的写 ATTRIBUTION.md
 *   5. 在作品库登记：trust（zip / market）+ 每个 HTML 落地时的 sha256 —— 预览时内容没变就按「别人做的」加严格规矩
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { checkPack, normalizeHtml, message, cleanPath } from './policy.js'
import { sha256 } from '../works.js'
import { portablePages } from '../page-settings.js'
import { randomUUID } from 'node:crypto'
import { atomicWrite } from '../design-transactions.js'
import { sizeFits } from '../kinds.js'

/** 文件夹名：去掉路径和系统不让用的字符，限长；空了用 fallback */
export function slugOf(name, fallback = 'template') {
  const s = [...String(name || '').normalize('NFC')
    .replace(/\.zip$/i, '')
    .replace(/[\x00-\x1f\x7f/\\:*?"<>|]+/g, ' ')
    .replace(/^[.\s_-]+|[.\s]+$/g, '')
    .replace(/\s+/g, '-')].slice(0, 40).join('').replace(/[.-]+$/, '')
  return s && !/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(s) ? s : fallback
}

/** 目标目录：base/<slug>，有了就 -2、-3… */
export function freshDir(base, slug) {
  for (let i = 1; i < 100; i++) {
    const p = path.join(base, i === 1 ? slug : `${slug}-${i}`)
    if (!fs.existsSync(p)) return p
  }
  throw new Error('同名的文件夹太多了')
}

/** 放在哪个目录下：会话目录（不是家目录、存在）→ 它；不然 ~/DSH 设计 */
export function baseFor(cwd, home = os.homedir()) {
  try {
    if (cwd && path.resolve(cwd) !== path.resolve(home) && fs.statSync(cwd).isDirectory()) return path.resolve(cwd)
  } catch { /* 用默认 */ }
  return path.join(home, 'DSH 设计')
}

class UseError extends Error {
  constructor(msg, errors = []) {
    super(msg)
    this.errors = errors
  }
}

/**
 * 包（[{ path, data: Buffer }]）→ 检查过的、要写的文件 + 清单；不过关抛 UseError（errors 里是每条问题）
 * 规范化只做「去掉 / 改掉」的事（注释、站外链接、表单地址），别的照原样
 */
export function preparePack(files, { lang = 'zh', localZip = true } = {}) {
  const fixed = files.map((f) => {
    if (/\.html$/i.test(f.path) && Buffer.isBuffer(f.data)) {
      const r = normalizeHtml(f.data.toString('utf8'), { file: f.path })
      return { path: f.path, data: Buffer.from(r.text, 'utf8') }
    }
    return f
  })
  const r = checkPack(fixed, { mode: 'install', localZip })
  if (!r.ok) {
    const errors = r.errors.map((p) => ({ ...p, msg: message(p, lang) }))
    throw new UseError(errors.some((e) => e.code === 'noManifest') ? 'noManifest' : 'check', errors)
  }
  if (r.type !== 'template') throw new UseError('type')
  // 清单写的画幅这个类型收不下（旧的网页模板写了 160x80）：不拦导入，当没写，导入后用页面写的画幅
  const manifest = r.manifest.size !== undefined && !sizeFits(String(r.manifest.size), r.manifest.kind) ? (({ size, ...rest }) => rest)(r.manifest) : r.manifest
  return { files: fixed, manifest, screens: r.screens, kind: r.kind, flags: r.flags.map((p) => ({ ...p, msg: message(p, lang) })) }
}

/** 旧版文件先留在同目录，登记成功才清掉备份。出错只撤销自己刚写的内容，不递归删用户目录。 */
export function installFiles(root, files, previous, register) {
  const dirs = previous ? [] : [root]
  const changes = []
  const locate = (rel, create) => {
    const abs = path.resolve(root, rel)
    if (!abs.startsWith(root + path.sep)) throw new UseError('path')
    if (fs.realpathSync(root) !== root) throw new UseError('path')
    let cur = root
    for (const part of rel.split('/').slice(0, -1)) {
      cur = path.join(cur, part)
      const st = fs.lstatSync(cur, { throwIfNoEntry: false })
      if (!st && create) { fs.mkdirSync(cur); dirs.push(cur) }
      else if (!st?.isDirectory()) throw new UseError('path')
    }
    if (fs.realpathSync(cur) !== path.dirname(abs)) throw new UseError('path')
    return abs
  }
  const digest = abs => {
    const st = fs.lstatSync(abs, { throwIfNoEntry: false })
    if (!st) return null
    if (!st.isFile() || st.nlink !== 1) throw new UseError('path')
    return sha256(fs.readFileSync(abs))
  }
  try {
    for (const [rel, data] of files) {
      const abs = locate(rel, data !== null)
      const before = previous?.get(rel) ?? null
      const after = data === null ? null : sha256(data)
      if (before ? digest(abs) !== before : fs.lstatSync(abs, { throwIfNoEntry: false })) throw new UseError('path')
      if (before === after) continue
      const backup = before && path.join(path.dirname(abs), '.dsh-backup-' + randomUUID())
      if (backup) fs.copyFileSync(abs, backup, fs.constants.COPYFILE_EXCL)
      if (backup) {
        changes.push({ rel, backup, before, after })
        if (data === null) fs.unlinkSync(abs)
        else atomicWrite(abs, data, 0o666)
      } else {
        const fd = fs.openSync(abs, 'wx')
        try {
          fs.writeFileSync(fd, data)
          changes.push({ rel, before, after })
        } catch (e) {
          const own = fs.fstatSync(fd), st = fs.lstatSync(locate(rel, false))
          if (own.dev === st.dev && own.ino === st.ino) fs.unlinkSync(abs)
          throw e
        } finally { fs.closeSync(fd) }
      }
    }
    try { register() } catch (cause) {
      throw Object.assign(Error('作品登记失败', { cause }), { code: 'worksUnavailable' })
    }
  } catch (cause) {
    let conflict = false
    for (const { rel, backup, before, after } of changes.reverse()) {
      try {
        const abs = locate(rel, false)
        const current = digest(abs)
        if (current === before) { if (backup) fs.unlinkSync(backup); continue }
        if (current !== after) throw new UseError('changed')
        if (backup) fs.renameSync(backup, abs)
        else fs.unlinkSync(abs)
      } catch { conflict = true } // 不要用旧备份覆盖同时写入的用户数据
    }
    for (const dir of dirs.reverse()) {
      try { if (fs.realpathSync(dir) === dir) fs.rmdirSync(dir) } catch { /* 只清空目录 */ }
    }
    if (conflict) throw Object.assign(Error('安装回滚未完成，请检查设计目录', { cause }), { code: 'installRollback' })
    throw cause
  }
  for (const { backup } of changes) if (backup) {
    try { fs.unlinkSync(backup) } catch { /* 已登记，不能再回滚 */ }
  }
}

/**
 * 落地。from：{ zip: 文件名 } 或 { id, rev, author, license, url }（市场）
 * 返回 { dir, first, screens, manifest }
 */
export function installPack(prepared, { base, name, trust, from, library, trial = false, now = Date.now() }) {
  const { files, manifest, screens } = prepared
  library?.checkAvailable()
  fs.mkdirSync(base, { recursive: true })
  const realBase = fs.realpathSync(base)
  const dest = freshDir(realBase, slugOf(name))
  fs.mkdirSync(dest)
  const realDest = fs.realpathSync(dest)
  if (path.dirname(realDest) !== realBase) throw new UseError('path')
  const pending = new Map()
  const rank = new Map(screens.map((s, i) => [s.toLowerCase(), i]))
  const ordered = [...files].filter((f) => f.path !== 'design.json').sort((a, b) => {
    const ra = rank.has(a.path.toLowerCase()) ? rank.get(a.path.toLowerCase()) : -1
    const rb = rank.has(b.path.toLowerCase()) ? rank.get(b.path.toLowerCase()) : -1
    // 样式、图片先写（屏一出来就有样子），屏按清单顺序最后写
    if ((ra < 0) !== (rb < 0)) return ra < 0 ? -1 : 1
    return ra - rb || a.path.localeCompare(b.path)
  })
  const hashes = {}
  for (const f of ordered) {
    const rel = cleanPath(f.path)
    if (!rel) throw new UseError('path')
    if (pending.has(rel)) throw new UseError('path')
    pending.set(rel, f.data)
    // 屏：原样没改就加硬规矩预览；rules.md（2.0 项目规矩）：原样没改就是模板作者写的，不当成用户的要求
    if (/\.html$/i.test(rel) || /^rules\.md$/i.test(rel)) hashes[rel] = sha256(f.data)
  }
  // 包里没带 rules.md：记一笔空的（以后用户自己写的都算用户的，不当成包里的）
  if (!Object.keys(hashes).some((k) => /^rules\.md$/i.test(k))) hashes['rules.md'] = ''
  const m = { ...manifest, from: { ...from, at: new Date(now).toISOString() } }
  if (trust === 'zip' && m.pageSettings) pending.set('page-settings.json', JSON.stringify(portablePages(m.pageSettings, screens), null, 2) + '\n')
  delete m.pageSettings
  delete m.shareToken
  delete m.shareHash // 别人分享时的记号，不是你的
  pending.set('design.json', JSON.stringify(m, null, 2) + '\n')
  if (manifest.license === 'CC-BY-4.0') {
    const who = (manifest.author && (manifest.author.name || manifest.author.login)) || (from && from.author) || ''
    const title = (manifest.title && (manifest.title.zh || manifest.title.en)) || ''
    // CC BY 要写清：名字、作者、来源、授权（来源只认 GitHub 上的链接：目录签过名，这里再挡一下）
    const src = from && typeof from.url === 'string' && /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/[\w./%-]*$/.test(from.url) ? from.url : ''
    const line = `这套设计基于「${title}」${who ? `（作者：${who}）` : ''}，按 CC BY 4.0 授权使用。${src ? `来源：${src}` : ''}\nBased on "${title}"${who ? ` by ${who}` : ''}, licensed under CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/).${src ? ` Source: ${src}` : ''}\n`
    // 包里已经有署名（转手的 CC BY 设计）：原来的留着，这一手接在后面
    const had = ordered.find((f) => f.path.toLowerCase() === 'attribution.md')
    if (had) pending.set(cleanPath(had.path), Buffer.concat([had.data, Buffer.from('\n' + line)]))
    else pending.set('ATTRIBUTION.md', `# 署名 / Attribution\n\n${line}`)
  }
  const title = (manifest.title && (manifest.title.zh || manifest.title.en)) || path.basename(realDest)
  installFiles(realDest, pending, null, () => library?.put(realDest, { title, kind: manifest.kind, screens: screens.length, trust, hashes, from: m.from, hidden: undefined, trial: trial ? true : undefined }))
  return { dir: realDest, first: path.join(realDest, screens[0]), screens, manifest: m }
}

export { UseError }
