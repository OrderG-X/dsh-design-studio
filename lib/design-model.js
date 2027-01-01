/**
 * 设计专用模型（#68）：做设计的对话优先用用户选的模型，别的对话不动。默认关，关着时什么都不碰。
 *
 * 模型和密钥都归 DSH 管（设置 › 模型），这里只记「选了哪一个」。切换走 DSH 给每个对话的 agent.model.select()，
 * 从下一步开始生效，输入框旁的模型按钮跟着变，也不会改掉 DSH 的全局默认模型。
 *
 * 怎么认出「现在这个模型是我们换上的」：DSH 每换一次模型，对话记录里就多一条 model/selection。
 * 我们换的时候记下那一条（时间 + 模型）和换之前用的模型。最近一次换模型正好是它，就是我们换的，换得回去；
 * 不是它，就是用户自己换的，不动。分支会原样带走这些记录，所以分出来的对话也认得出，不用另外处理。
 * 不记序号：DSH 升级时会给旧记录重新编号，时间不变。
 *
 * 谁后说听谁的：换上以后用户手动换了别的，就不再动；他之后又在这个对话里打开开关、存设置，或 AI 才开始做设计，再换上。
 *
 * 换回去不查清单、不等人，当场就换；换上去才要先问这个模型还能不能用。
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

const LOOKUP_MS = 4000 // 问一次模型最多等这么久：新对话不能因为某家接口不通就卡住
const TURN_MS = 300 // 别的 DSH 正在换，最多等它这么久
const LABEL_MAX = 300

const text = (v) => (typeof v === 'string' && v.trim() && v.length <= LABEL_MAX ? v.trim() : '')
const alike = (a, b) => same(a, b) && a.reasoningEffort === b.reasoningEffort
const same = (a, b) => !!a && !!b && a.provider === b.provider && a.model === b.model
/** 只留认得的字段；缺一样就当没有 */
function pickOf(v) {
  const provider = text(v?.provider), model = text(v?.model)
  if (!provider || !model) return null
  return { provider, model, ...(text(v.reasoningEffort) ? { reasoningEffort: text(v.reasoningEffort) } : {}) }
}
const within = (ms, job) => {
  let timer
  return Promise.race([job, new Promise((_, fail) => { timer = setTimeout(() => fail(new Error('timeout')), ms); timer.unref?.() })]).finally(() => clearTimeout(timer))
}

/**
 * @param file 设置存哪
 * @param dir 每换一次记一个小文件，放这里
 * @param write (file, text) 原子写
 * @param lock (file, fn, deadline) 跨进程锁，当场拿、当场放
 * @param service 取 DSH 的可选服务
 * @param counts (session, preset?) 这个对话算不算做设计：'yes' 算；'keep' 已经换上的留着，但不主动换；'' 不算
 * @param fresh (session) 全新的对话：没聊过，也不是从别的对话分出来的
 */
export function createDesignModel({ file, dir, write, lock, service, counts, fresh, log = () => {}, lookupMs = LOOKUP_MS }) {
  /** rev 每存一次加一；0 就是从没用过这个功能。since 是这次打开的时间 */
  function read() {
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
      const pick = pickOf(raw?.pick)
      return { on: raw?.on === true && !!pick, pick, since: Number(raw?.since) || 0, rev: Number.isSafeInteger(raw?.rev) && raw.rev > 0 ? raw.rev : 1 }
    } catch (e) { return { on: false, pick: null, since: 0, rev: e.code === 'ENOENT' ? 0 : 1 } }
  }

  const agentOf = (id) => { const a = service('agents')?.get?.(id); return typeof a?.model?.select === 'function' ? a : null }
  const reader = (session) => [session?.readEvents, session?.snapshotEvents].find((fn) => typeof fn === 'function')
  const idOf = (a) => a.id ?? a.session?.id
  /** DSH 够新才有：对话能自己换模型，插件能问到有哪些模型 */
  const supported = () => {
    const llm = service('llm')
    if (typeof llm?.listProviders !== 'function' || typeof llm.listModels !== 'function') return false
    const first = service('agents')?.list?.()?.[0]
    return !first || (typeof first.model?.select === 'function' && !!reader(first.session))
  }

  // ── 最近一次换模型是哪一条 ──
  // 连着几条是同一个模型（只调了思考强度）算一次，认最早那条
  const marks = new Map() // 对话 → { key 认的那条, last 最后一条, provider, model, seq }；null = 读过了，从没换过
  const moved = (was, event) => {
    if (event?.type !== 'model/selection') return was
    const { provider, model } = event.data
    const key = [event.time, provider, model].join('\0')
    // 我们换回去的那条单独算，哪怕模型没变、只是思考强度变了
    return same(was, event.data) && !recOf(key)?.back ? { ...was, last: key } : { key, last: key, provider, model, seq: event.seq }
  }
  /** 来不及等的时候当场读；没有这个接口、或没读成，就还是不知道 */
  function learnNow(session) {
    if (marks.has(session.id) || typeof session.snapshotEvents !== 'function') return
    try { marks.set(session.id, session.snapshotEvents().reduce(moved, null)) } catch (e) { log(e) }
  }
  const learning = new Map()
  /** 刚打开的对话：从头读一遍它的记录。之后靠 note 接着记 */
  function learn(session) {
    if (marks.has(session.id)) return undefined
    let job = learning.get(session.id)
    if (!job) {
      job = (async () => {
        for (let tries = 1; ; tries++) {
          try {
            let at = 0, mark = null
            while (at < session.seq) { // 读的时候又来了新的，接着读
              const part = await reader(session).call(session, at)
              if (!part.length) break
              for (const event of part) mark = moved(mark, event)
              at += part.length
            }
            if (learning.get(session.id) === job && !marks.has(session.id)) marks.set(session.id, mark) // 中途关了又开的，以新的那次为准
            return
          } catch (e) { if (tries === 3) throw e; await new Promise((r) => { setTimeout(r, 50 * tries) }) } // 偶尔读失败一次：再来，别就此认不出来
        }
      })().finally(() => { if (learning.get(session.id) === job) learning.delete(session.id) })
      learning.set(session.id, job)
    }
    return job
  }
  const hands = new Map() // 用户在每个对话里亲手换过几次：我们等清单、读记录的时候他又换了，就听他的
  const handOf = (id) => hands.get(id) ?? 0
  let selecting = false
  let lastAt = 0
  /** 一毫秒只换一个对话：记录靠时间分清是哪一次。同时开着几个 DSH 时也一样，所以排队换，过了这一毫秒才轮到下一个 */
  function select(agent, pick) {
    const tick = () => { while (Date.now() === lastAt) { /* 不到一毫秒 */ } }
    const run = () => {
      tick()
      selecting = true
      try { agent.model.select(pick) } finally { selecting = false; lastAt = Date.now() }
    }
    let ran = false, failure = null
    try {
      lock(file + '.turn', () => {
        ran = true
        try { run() } catch (e) { failure = { e } }
        tick()
      }, Date.now() + TURN_MS)
    } catch (e) { log(e); if (!ran) run() } // 排不上队也得换：换回去的那次等不得
    if (failure) throw failure.e
  }
  function note(id, event) {
    if (event?.type !== 'model/selection') return
    if (marks.has(id)) marks.set(id, moved(marks.get(id), event))
    if (!selecting) { hands.set(id, handOf(id) + 1); lastAt = Date.now() }
  }

  const recFile = (key) => path.join(dir, crypto.createHash('sha256').update(key).digest('hex') + '.json')
  const kept = new Map() // 写不了盘时先记在这里：这次开着的时候照样认得出
  function recOf(key) {
    if (kept.has(key)) return kept.get(key)
    try { return JSON.parse(fs.readFileSync(recFile(key), 'utf8')) } catch (e) { if (e.code !== 'ENOENT') log(e); return null }
  }
  /**
   * 换之前先写好怎么换回去，这时还不知道会是哪一条，先按对话存，记下它会排第几；换完改成那一条的名字。
   * 换完没来得及改名（刚好退出、文件被占着），下次照样从这里认出来
   */
  const nextOf = (id) => 'next\0' + id
  function settle(id, mark) {
    const rec = recOf(nextOf(id))
    if (!rec || rec.seq !== mark.seq || !same(rec.to, mark)) return null
    try { fs.renameSync(recFile(nextOf(id)), recFile(mark.key)) } catch (e) { log(e) }
    return rec
  }
  /** 现在这个模型是我们换上的吗？是就给出换之前用的 */
  function ours(id, agent) {
    const mark = marks.get(id)
    if (!mark || !same(agent.model.current(), mark)) return null
    const rec = recOf(mark.key) ?? settle(id, mark)
    const from = pickOf(rec?.from)
    return from && { from, since: rec.since }
  }
  /** 最近一次是我们换回去的：不算用户自己换的 */
  const returned = (mark) => recOf(mark.key)?.back === true

  /** 不该再用它了就当场换回去。全程不等，所以赶得上马上要开始的这一步 */
  function align(id, preset) {
    const agent = agentOf(id)
    const session = agent?.session
    if (!session) return
    if (!marks.has(id)) {
      if (!read().rev) return
      learnNow(session)
      if (!marks.has(id)) { if (reader(session)) void sync(id); return } // 读完再对
    }
    if (!marks.get(id)) return
    const rec = ours(id, agent)
    const { on, since } = read()
    // 中间关过一次（这个对话当时没开着）：上次换的先还回去，别接着用上次那家
    if (!rec || (on && rec.since === since && counts(session, fresh(session) ? preset : undefined))) return
    select(agent, rec.from)
    if (same(marks.get(id), rec.from)) returnedAt(id)
  }
  /** 最后那条是我们换回去的，记下来 */
  function returnedAt(id) {
    const mark = marks.get(id)
    const back = { back: true }
    try { write(recFile(mark.last), JSON.stringify(back)) } catch (e) { kept.set(mark.last, back); log(e) }
    marks.set(id, { ...mark, key: mark.last })
  }

  // ── 问模型 ──
  async function groups() {
    const llm = service('llm')
    let providers = []
    let unread = false
    try { providers = llm.listProviders() } catch (e) { log(e); unread = true }
    const all = await Promise.all(providers.map(async (p) => {
      try {
        const models = await within(lookupMs, llm.listModels(p.id))
        return { id: p.id, name: p.name || p.id, models: models.map((m) => ({ id: m.id, name: m.name || m.id })) }
      } catch (e) { log(e); return { id: p.id, name: p.name || p.id, models: [], failed: true } }
    }))
    return { unread, list: all.filter((g) => g.models.length || g.failed) }
  }
  const checks = new Map()
  /** 选的那个现在还能不能用：这家的配置被删了、模型下架了，就不切，照旧用原来的。同时问的合成一次 */
  function usable(pick) {
    const key = JSON.stringify(pick)
    let job = checks.get(key)
    if (!job) {
      const llm = service('llm')
      job = within(lookupMs, (async () => {
        if (!(await llm.listModels(pick.provider)).some((m) => m.id === pick.model)) return false
        if (typeof llm.resolveCallConfig === 'function') await llm.resolveCallConfig({ ...pick })
        return true
      })()).catch((e) => { log(e); return false }).finally(() => checks.delete(key))
      checks.set(key, job)
    }
    return job
  }

  // ── 换上去 ──
  // 同一个对话一件一件来：开关连点两下时，后一下不会抢在前一下前面
  const queue = new Map()
  /**
   * 让这个对话的模型和设置对上。
   * @param why 'created' 对话刚挂上（只动全新的）；'asked' 用户在这个对话里点的（聊过的也换）
   * @param checked 刚确认过能用的那个，不用再问一遍
   * @param hand 用户点下去的那一刻，他在这个对话里亲手换过几次模型
   */
  function sync(id, why = 'created', { preset, checked, hand = handOf(id) } = {}) {
    try { if (marks.has(id)) align(id, preset) } catch (e) { log(e) }
    const run = (queue.get(id) ?? Promise.resolve()).then(() => step(id, why, preset, checked, hand)).catch((e) => { log(e) })
    queue.set(id, run)
    void run.then(() => { if (queue.get(id) === run) queue.delete(id) })
    return run
  }
  async function step(id, why, preset, checked, hand) {
    if (!read().rev) return // 从没用过：什么都不碰
    const agent = agentOf(id)
    const session = agent?.session
    if (!session || !reader(session)) return // 读不到记录就认不出是谁换的：不碰
    await learn(session)
    if (!marks.has(id)) return // 读的时候对话关了。再打开会另外来一次
    align(id, preset)
    const wanted = () => {
      const { on, pick } = read()
      // 恢复旧对话也会报一次模式，以对话自己记的为准
      if (!on || counts(session, fresh(session) ? preset : undefined) !== 'yes') return null
      if (why !== 'asked' && !fresh(session)) return null // 聊过的、分出来的都不换
      return pick
    }
    const pick = wanted()
    const now = pickOf(agent.model.current())
    if (!pick || !now || same(now, pick)) return
    const { header } = session
    if (header?.origin === 'subagent' || (header?.parentSession && !header.origin && !header.isSeeded)) return // 子代理跟着父对话走
    const mark = marks.get(id)
    if (why !== 'asked' && mark && !returned(mark) && !ours(id, agent)) return // 新对话里用户已经自己挑了
    if (!same(checked, pick) && !(await usable(pick))) return
    // 等的时候用户可能改了设置，或自己换了模型：都听用户的
    if (!same(wanted(), pick) || handOf(id) !== hand || marks.get(id) !== mark) return
    // 写不下来就不换
    fs.mkdirSync(dir, { recursive: true })
    const from = ours(id, agent)?.from ?? now
    const next = recFile(nextOf(id))
    write(next, JSON.stringify({ from, to: pick, seq: session.seq, since: read().since }))
    try { select(agent, pick) } catch (e) { fs.rmSync(next, { force: true }); throw e }
    if (alike(pickOf(agent.model.current()), from)) { // 换了一圈又选回原来那个：等于换回去了
      fs.rmSync(next, { force: true })
      return returnedAt(id)
    }
    if (!ours(id, agent)) { select(agent, now); throw new Error('model change not seen') }
  }

  return {
    sync, align, note,
    forget(id) { marks.delete(id); hands.delete(id); learning.delete(id) },
    /** 打开以后才有的对话吗？以前的对话不主动换 */
    covers: (session) => { const { on, since } = read(); return on && session?.header?.createdAt >= since },
    async info(id) {
      if (!supported()) return { supported: false, on: false, pick: null, rev: 0, groups: [], missing: false }
      const { unread, list } = await groups()
      const { on, pick, rev } = read() // 等清单的时候别处可能改过，以现在的为准
      const at = pick && list.find((g) => g.id === pick.provider)
      const found = at?.models.find((m) => m.id === pick.model)
      return {
        supported: true, on, rev, pick: pick && { ...pick, name: found?.name || pick.model, providerName: at?.name || pick.provider },
        groups: list, missing: !!pick && !found && !at?.failed && !unread, // 清单没读到，不等于它没了
        using: pickOf(agentOf(id)?.model.current()),
      }
    },
    /**
     * 打开：先确认能用，等的时候别处改过设置就不存。关掉：马上存，不等。
     * @param next { on, provider, model, rev 用户看着的是第几次的设置 }。关掉只关，记着现在选的是哪个（别的窗口可能刚换过），下次打开不用重选
     */
    async save(next, id) {
      const pick = pickOf(next)
      const rev = next.rev ?? read().rev
      const before = new Map(hands)
      const stale = () => { if (next.on && read().rev !== rev) throw new Error('model changed elsewhere') }
      stale()
      if (next.on && !(pick && await usable(pick))) throw new Error('model unavailable')
      lock(file + '.lock', () => {
        stale()
        const now = read()
        write(file, JSON.stringify({ on: !!next.on, pick: next.on ? pick : now.pick, since: now.on ? now.since : Date.now(), rev: now.rev + 1 }, null, 2))
      })
      // 打开、换一个：只动当前对话和还没聊过的；关掉：换过的都换回去
      const todo = (service('agents')?.list?.() ?? []).filter((a) => a.session && (!next.on || idOf(a) === id || fresh(a.session)))
      await Promise.all(todo.map((a) => sync(idOf(a), idOf(a) === id ? 'asked' : 'created', { checked: next.on ? pick : undefined, hand: before.get(idOf(a)) ?? 0 })))
    },
  }
}
