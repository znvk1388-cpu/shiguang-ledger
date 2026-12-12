/* ============================================================
 * 同步状态、待上传队列与冲突处理（js/sync.js · window.Sync）
 * ------------------------------------------------------------
 * 同步模型：登录态是「在线优先」，每次写入直接打云端。要兜住四件事：
 *   1) 断网写失败 → 进「待上传队列」，联网后自动补传；
 *   2) 响应丢失（落库了但响应没回来）→ 写入前盖稳定的客户端操作 ID
 *      （`_op:<id>` 写进 tags），重试前按该 ID 查一次，查到就判定已写入；
 *      绝不用「同日期+金额+账户+备注」判重 —— 那会把真实的同额消费误吞；
 *   3) 多设备不一致 → 回前台/联网时对齐云端（见「自动拉取」段）；
 *   4) 串账号 → 队列与水位按数据所有者隔离（`guest` / `u:<uid>`）。
 * 面板 UI 与旧版无主队列的认领都在 js/sync-sheet.js（懒加载）。
 * ============================================================ */
window.Sync = (function () {
  const F = window.Fmt
  const U = () => window.UI

  /* 命名空间：所有队列/水位键都带所有者后缀 */
  const NS = 'ledger10_sync2'
  const OUT_MAX = 500                        /* 硬上限：到顶后拒绝入队并明确告知，绝不静默丢弃 */

  const OP_TAG = '_op:'
  const DK = 'ledger10_dk'      /* 本机混淆密钥（待上传队列用） */

  /* 运行时状态（集中声明，避免 TDZ 陷阱） */
  let retrying = false       /* 重试进行中：抑制写钩子再次入队 */
  let lastPull = 0
  let lastWriteAt = 0
  let lastError = ''
  let pullTimer = null
  let pulling = false
  let deferredNotified = false   /* 「云端有更新」提示只弹一次，别每 45 秒打断一次编辑 */

  const WRITES = [
    'addTransaction', 'updateTransaction', 'deleteTransaction', 'restoreTransaction', 'purgeTransaction',
    'addAccount', 'updateAccount', 'deleteAccount', 'addCategory', 'deleteCategory',
    'addBook', 'renameBook', 'deleteBook',
    'setBudget', 'addGoal', 'updateGoal', 'deleteGoal', 'goalDeposit',
    'addRecurring', 'updateRecurring', 'deleteRecurring',
    'addTemplate', 'updateTemplate', 'deleteTemplate',
    'addAttachments', 'removeAttachment',
  ]
  /* 重放时会新建记录、需要幂等保护的操作。值 = 能盖 `_op` 标记的表名，
     1 表示那张表没有 tags 列，只能靠「入队时同名行的 id 快照」判重。 */
  const CREATES = { addTransaction: 'transactions', addAccount: 1, addCategory: 1, addBook: 1, addGoal: 1, addRecurring: 'recurring_rules', addTemplate: 'transaction_templates' }
  /* 删除类操作：记录已经不在了，说明上一次其实删成功了，重放时按成功处理 */
  const isDel = m => /^(delete|purge|remove)/.test(m)

  /* ---------------- 小工具 ---------------- */
  function readJson(key, fb) {
    try { const v = JSON.parse(localStorage.getItem(key) || 'null'); return v == null ? fb : v } catch (e) { return fb }
  }
  function writeJson(key, v) {
    try { localStorage.setItem(key, JSON.stringify(v)); return true } catch (e) { return false }
  }
  function online() {
    try { return navigator.onLine !== false } catch (e) { return true }
  }
  function isNetworkError(e) {
    /* 冲突是服务端明确答复的结果，不是网络问题。
       必须放在最前面：某些环境下 navigator.onLine 会误报 false，
       若走到最后那行 `!online()` 就会把冲突当成网络失败塞进待上传队列。 */
    if (e && e.code === 'CONFLICT') return false
    const m = String((e && (e.message || e.error_description || e.details || e)) || '')
    if (/Failed to fetch|NetworkError|network|fetch failed|ERR_|ECONN|timeout|timed out|aborted|offline/i.test(m)) return true
    return !online()
  }
  function newId() {
    try { if (window.crypto && crypto.randomUUID) return crypto.randomUUID() } catch (e) { /* 忽略 */ }
    return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10)
  }
  /* 操作的中文名（面板展示用）。留在懒加载的 js/sync-sheet.js 里，不占首屏。 */

  /* ---------------- 数据所有者 ----------------
     '' 表示「当前没有可归属的身份」（云端模式但拿不到 uid）——这时一律不写队列，
     宁可让调用方报错，也不要把操作落到一个不属于任何账号的桶里。 */
  function owner() {
    const DB = window.DB
    if (!DB) return ''
    if (DB.mode !== 'cloud') return 'guest'
    const uid = DB.state && DB.state.uid
    return uid ? 'u:' + uid : ''
  }
  function outKey(o) { return NS + ':out:' + o }
  function markKey(o) { return NS + ':mark:' + o }

  /* ---------------- 待上传队列 ----------------
     队列里有金额、备注、账户名，是实打实的财务数据。存 localStorage 时套一层
     设备密钥混淆（XOR + base64）：密钥就在同一台设备上，这**不是加密**，
     只是让随手翻 localStorage 看不到明文。隐私说明里已如实披露。 */
  function devKey() {
    let k = ''
    try { k = localStorage.getItem(DK) || '' } catch (e) { /* 忽略 */ }
    if (!k) {
      k = newId() + newId()
      try { localStorage.setItem(DK, k) } catch (e) { /* 忽略 */ }
    }
    return k
  }
  function obf(str) {
    const k = devKey()
    const t = encodeURIComponent(str)
    let o = ''
    for (let i = 0; i < t.length; i++) o += String.fromCharCode(t.charCodeAt(i) ^ k.charCodeAt(i % k.length))
    return btoa(o)
  }
  function deobf(str) {
    try {
      const k = devKey()
      const raw = atob(str)
      let t = ''
      for (let i = 0; i < raw.length; i++) t += String.fromCharCode(raw.charCodeAt(i) ^ k.charCodeAt(i % k.length))
      return decodeURIComponent(t)
    } catch (e) { return '' }
  }
  function outbox(o) {
    const own = o || owner()
    if (!own) return []
    let raw = ''
    try { raw = localStorage.getItem(outKey(own)) || '' } catch (e) { return [] }
    if (!raw) return []
    let v = null
    /* 老版本是明文 JSON 数组：照常读，下次写入自动转成混淆格式 */
    const text = raw.charAt(0) === '[' ? raw : deobf(raw)
    try { v = text ? JSON.parse(text) : null } catch (e) { return [] }
    return Array.isArray(v) ? v : []
  }
  function saveOutbox(own, list) {
    try { localStorage.setItem(outKey(own), obf(JSON.stringify(list || []))); return true } catch (e) { return false }
  }
  function outboxCount(o) { return outbox(o).length }

  /* 入队。返回 null 表示没能入队（没有身份 / 队列已满），调用方必须如实告知用户。 */
  function enqueue(method, args, err, opId, extra) {
    const own = owner()
    if (!own) return null
    const list = outbox(own)
    if (list.length >= OUT_MAX) return null
    const item = {
      id: newId(),
      opId: opId || newId(),
      owner: own,
      method: method,
      args: args,
      at: new Date().toISOString(),
      tries: 0,
      state: 'pending',
      msg: String((err && (err.message || err)) || '网络异常').slice(0, 160),
    }
    const a = args && args[0]
    if (CREATES[method] && a && typeof a === 'object') {
      const s = namedIds(method, a)
      if (s) item.seen = s
    }
    if (extra && extra.expect != null) item.expect = extra.expect
    list.push(item)
    return saveOutbox(own, list) ? item : null
  }

  function drop(id) {
    const own = owner()
    if (!own) return
    saveOutbox(own, outbox(own).filter(x => x.id !== id))
  }
  function clearOutbox() {
    const own = owner()
    if (own) saveOutbox(own, [])
  }

  /* 重试失败只更新这一条的状态，不再入队 —— 避免「越重试越多」 */
  function failItem(own, id, e) {
    const list = outbox(own)
    const it = list.find(x => x.id === id)
    if (!it) return
    it.tries = (it.tries || 0) + 1
    it.lastTryAt = new Date().toISOString()
    /* 冲突不是「网络失败」—— 再重试一百次也不会成功，必须由人决定保留哪一版 */
    it.state = (e && e.code === 'CONFLICT') ? 'conflict' : 'failed'
    it.msg = String((e && (e.message || e)) || '网络异常').slice(0, 160)
    saveOutbox(own, list)
  }

  /* ---------------- 幂等：稳定操作 ID ---------------- */
  /* 发请求前把 `_op:<opId>` 盖进参数，「请求落库但响应丢了」的重试据此认出已写入。
     ⚠️ 只盖云端模式：游客模式没有待上传队列也没有第二台设备，盖了只会把内部
     标记写进本机标签栏（游客侧读回来不摘标记）。 */
  function stampOp(name, args, opId) {
    if (typeof CREATES[name] !== 'string') return
    if (window.DB && window.DB.mode !== 'cloud') return
    const a = args && args[0]
    if (!a || typeof a !== 'object') return
    const t = Array.isArray(a.tags) ? a.tags.slice() : []
    for (let i = 0; i < t.length; i++) {
      if (typeof t[i] === 'string' && t[i].slice(0, OP_TAG.length) === OP_TAG) return   /* 已有标记，别叠加 */
    }
    t.push(OP_TAG + opId)
    a.tags = t
  }

  /* 命名实体（账户/分类/账本/目标）没有 tags 列，盖不了行内标记。以前用
     「同名即已写入」判重 —— 用户合法建两个同名账户时第二条会被丢弃。
     现在入队时记下当时同名行的 id（item.seen），重试时只有出现**新的**同名行
     才算已写入：响应丢失那次能认出来，合法重复创建不会被误吞。 */
  function namedIds(method, x) {
    const DB = window.DB
    if (!DB || !x || typeof x !== 'object') return null
    try {
      if (method === 'addAccount') return DB.allAccounts().filter(z => z.name === x.name).map(z => z.id)
      if (method === 'addCategory') return (DB.state.categories || []).filter(z => z.name === x.name && z.kind === x.kind).map(z => z.id)
      if (method === 'addBook') return DB.books().filter(z => z.name === x.name).map(z => z.id)
      if (method === 'addGoal') return DB.listGoals().filter(z => z.name === x.name).map(z => z.id)
    } catch (e) { /* 取不到就当空集，退回同名判定 */ }
    return null
  }

  /* 新建成功后把新行 id 记进同批待上传条目，同名的第二条才不会被误判已写入 */
  function noteCreated(method, x, row) {
    const id = row && row.id
    if (id == null || !x || typeof x !== 'object') return
    const own = owner()
    if (!own) return
    const list = outbox(own)
    if (!list.length) return
    let dirty = false
    for (let i = 0; i < list.length; i++) {
      const it = list[i]
      if (it.method !== method || !Array.isArray(it.seen)) continue
      const a = (it.args && it.args[0]) || {}
      if (a.name !== x.name) continue
      if (method === 'addCategory' && a.kind !== x.kind) continue
      if (it.seen.indexOf(id) < 0) { it.seen.push(id); dirty = true }
    }
    if (dirty) saveOutbox(own, list)
  }

  /* 这个操作是不是已经落库了。查不到就返回 false（交给重试真正写一次）。 */
  async function alreadySaved(item) {
    const DB = window.DB
    const table = CREATES[item.method]
    if (item.opId && typeof table === 'string' && DB.hasOp) {
      try { return await DB.hasOp(table, item.opId) } catch (e) { return false }
    }
    const now = namedIds(item.method, (item.args || [])[0])
    if (!now) return false
    /* 老版本入队的条目没有 seen，只能退回「同名即已写入」（保守，宁可少写不重复） */
    const seen = Array.isArray(item.seen) ? item.seen : []
    for (let i = 0; i < now.length; i++) if (seen.indexOf(now[i]) < 0) return true
    return false
  }

  /* ---------------- 重试 ---------------- */
  async function retryOne(id) {
    const own = owner()
    if (!own) return { error: '当前没有登录身份，无法重试' }
    const item = outbox(own).find(x => x.id === id)
    if (!item) return { error: '这条记录已经不在队列里了' }
    /* 身份核对：绝不能把 A 账号的操作重放到 B 账号或游客账本 */
    if (item.owner && item.owner !== own) return { error: '这条待上传属于另一个账号，不能在当前账号重放' }
    const DB = window.DB
    if (!DB || typeof DB[item.method] !== 'function') return { error: '当前版本不支持重试这个操作（' + item.method + '）' }
    if (DB.mode !== 'cloud') return { error: '当前不是登录模式，无法上传到云端' }

    /* 攒钱目标是「加一笔」语义：写入成功但响应丢了时云端 saved_amount 已经涨过，
       直接重放会翻倍。入队时记下「这次应该变成多少」，对上了就说明已经写进去了。 */
    if (item.method === 'goalDeposit' && item.expect != null) {
      const g = ((DB.state && DB.state.goals) || []).find(z => z.id === (item.args || [])[0])
      const done = !g || Math.abs(Number(g.saved_amount) - Number(item.expect)) < 0.005
      if (done) { drop(id); return { ok: true, skipped: true } }
    }
    if (CREATES[item.method]) {
      const dup = await alreadySaved(item)
      if (dup) { drop(id); return { ok: true, skipped: true } }
    }
    retrying = true
    try {
      const row = await DB[item.method].apply(DB, item.args || [])
      if (CREATES[item.method]) noteCreated(item.method, (item.args || [])[0], row)
      drop(id)
      markWrite()
      return { ok: true }
    } catch (e) {
      /* 删除类操作：记录本来就不在了，说明上一次其实删成功了，按成功处理 */
      if (e && e.code === 'RLS_NO_ROWS' && isDel(item.method)) {
        drop(id)
        return { ok: true, skipped: true }
      }
      failItem(own, id, e)
      if (e && e.code === 'CONFLICT') {
        return { conflict: true, error: '这条在云端已被其他设备改过，重试不会生效，需要你选择保留哪一版' }
      }
      return { error: '重试仍然失败：' + ((e && e.message) || '网络异常') }
    } finally { retrying = false }
  }

  async function retryAll() {
    const own = owner()
    if (!own) return { ok: 0, skipped: 0, fail: 0, left: 0, error: '当前没有登录身份' }
    const list = outbox(own).slice()
    let ok = 0, skipped = 0, fail = 0, conflict = 0
    for (const it of list) {
      /* 「待核对」与「已冲突」都不参与批量重试：
         前者来自旧版无主队列，必须人工核对；后者再试也不会成功，得由人决定保留哪一版 */
      if (it.state === 'review') { fail++; continue }
      if (it.state === 'conflict') { conflict++; continue }
      if (it.owner && it.owner !== owner()) { fail++; continue }
      const r = await retryOne(it.id)
      if (r.conflict) { conflict++; continue }
      if (r.error) { fail++; continue }
      if (r.skipped) skipped++; else ok++
    }
    return { ok: ok, skipped: skipped, fail: fail, conflict: conflict, left: outboxCount() }
  }

  /* ---------------- 水位标记（同样按账号隔离） ---------------- */
  function mark() {
    const own = owner()
    if (!own) return {}
    return readJson(markKey(own), {}) || {}
  }
  function saveMark(m) {
    const own = owner()
    if (!own) return false
    return writeJson(markKey(own), m || {})
  }
  function markWrite() {
    const m = mark()
    m.localAt = new Date().toISOString()
    saveMark(m)
    lastWriteAt = Date.now()
  }
  /* 只有「数据真的拉下来并应用成功」之后才允许调用 */
  /* 水位分两段存：txnSig（账目）与 smallSig（5 张小表）。
     老水位只有 cloudSig，没有这两段 —— 那种情况下当作「都变了」走全量，
     下一次成功同步后就有分段水位可用了。 */
  function markPull(cloudAt, cloudCount, cloudSig, txnSig, smallSig) {
    const m = mark()
    m.checkedAt = new Date().toISOString()
    m.cloudAt = cloudAt || ''
    m.cloudCount = cloudCount || 0
    if (cloudSig != null) m.cloudSig = cloudSig
    if (txnSig != null) m.txnSig = txnSig
    if (smallSig != null) m.smallSig = smallSig
    saveMark(m)
  }

  /* ---------------- 安装写操作钩子 ---------------- */
  function install() {
    const DB = window.DB
    if (!DB) return
    WRITES.forEach(name => {
      const orig = DB[name]
      if (typeof orig !== 'function') return
      if (orig.__syncWrapped) return          /* 已经包过，别重复包（会套娃） */
      const wrapped = function () {
        const args = [].slice.call(arguments)
        /* 先盖操作 ID，再发请求 —— 否则响应丢失时无从判定是否已写入 */
        const opId = newId()
        if (CREATES[name]) stampOp(name, args, opId)
        /* 攒钱目标是累加语义：入队时要记下「这次应该变成多少」，重放才不会重复加 */
        let extra = null
        if (name === 'goalDeposit') {
          const g = ((DB.state && DB.state.goals) || []).find(z => z.id === args[0])
          if (g) extra = { expect: Math.max(0, Number(g.saved_amount) + Number(args[1])) }
        }
        let p
        try { p = orig.apply(DB, args) } catch (e) { p = Promise.reject(e) }
        if (!p || typeof p.then !== 'function') return p
        return p.then(
          r => {
            if (DB.mode === 'cloud') {
              markWrite()
              if (CREATES[name]) noteCreated(name, args[0], r)
            }
            return r
          },
          e => {
            /* 冲突是服务端明确答复的结果，不是网络问题 —— 绝不入队，
               否则会被当成「待上传」反复重放。原样抛给界面去弹对比。 */
            if (e && e.code === 'CONFLICT') throw e
            /* 只处理云端模式下的网络类失败；逻辑错误原样抛出，不污染队列。
               retrying 期间不再入队 —— 重试失败由 failItem 更新原条目。 */
            if (DB.mode === 'cloud' && !retrying && isNetworkError(e)) {
              const it = enqueue(name, args, e, opId, extra)
              const err = new Error(it
                ? '网络异常，这一笔没能保存到云端。已放进「待上传」，联网后可在 我的 → 数据与同步 里重试'
                : '网络异常，这一笔没能保存到云端，且本机待上传队列已满（上限 ' + OUT_MAX + ' 条），请先到 我的 → 数据与同步 处理')
              err.__queued = !!it
              err.cause = e
              throw err
            }
            throw e
          }
        )
      }
      wrapped.__syncWrapped = true
      DB[name] = wrapped
    })
  }

  /* ---------------- 状态检查 ----------------
     实现放在懒加载的 js/sync-sheet.js：只有那个面板用得上，不占首屏预算。 */
  function inspect() {
    return window.Lazy.need('syncui').then(m => (m && m.inspect ? m.inspect() : null))
  }

  /* ---------------- 自动拉取（多设备一致性） ----------------
     只探 transactions 是不够的：另一台设备只改了预算/账户/分类时，
     账目水位根本不动，这台就永远看不到。所以指纹要覆盖所有会被同步的表。
     做法：5 张「小表」直接整表取回（个人账本量级很小）算指纹，
     账目只取「按 updated_at 倒序的前 20 条 + 总数」——足以捕捉新增、
     软删除和近期修改，又不用把整本账拉回来。指纹变了才真正重拉并重绘。
     评审 3.5-3：指纹本身已含这 5 张小表的内容，所以「只有账目变了」时
     没必要再把小表读一遍。签名因此拆成 txnSig / smallSig 两段存，
     reloadAll() 按哪段没动决定跳过哪一半。 */
  const FP_TABLES = ['accounts', 'categories', 'budgets', 'books', 'savings_goals']
  const PULL_GAP = 8000       /* 两次自动拉取最短间隔 */
  const WRITE_GUARD = 12000   /* 本机写入后多久内不自动拉取 */
  const POLL_MS = 45000       /* 可见期间轮询间隔 */

  function h32(s) {
    let h = 5381
    for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0
    return (h >>> 0).toString(36)
  }

  async function fingerprint() {
    const db = window.Cloud && window.Cloud.cloud && window.Cloud.cloud.database
    if (!db) return null
    const res = await Promise.all(FP_TABLES.map(t => db.from(t).select('*')))
    const parts = []
    for (let i = 0; i < res.length; i++) {
      if (res[i].error) return null
      const rows = res[i].data || []
      parts.push(FP_TABLES[i] + '.' + rows.length + '.' + h32(JSON.stringify(rows)))
    }
    const smallSig = parts.join('|')
    const t = await db.from('transactions').select('id,updated_at', { count: 'exact' })
      .order('updated_at', { ascending: false }).limit(20)
    if (t.error) return null
    const rows = t.data || []
    const txnSig = 'txn.' + (t.count || 0) + '.' + h32(rows.map(x => x.id + ':' + x.updated_at).join(','))
    return { sig: smallSig + '|' + txnSig, txnSig: txnSig, smallSig: smallSig, at: (rows[0] && rows[0].updated_at) || '', count: t.count || 0 }
  }

  /* 错误必须向上抛：拉取失败却写水位、还提示成功，是比不同步更糟的事。
     opt.skipSmall=true 表示指纹里 5 张小表那段没变，不必再整表读一遍。 */
  async function reloadAll(opt) {
    const DB = window.DB
    if (!DB) throw new Error('数据层未就绪')
    if (DB.mode !== 'cloud') throw new Error('当前不是登录模式')
    if (!(opt && opt.skipSmall) || DB.state.ready !== true) await DB.init(DB.state.uid)
    if (window.App && window.App.refresh) await window.App.refresh()
  }

  /* force=true 时不看指纹直接重拉（供面板「以云端为准」用） */
  async function autoPull(reason, force) {
    if (pulling) return { skipped: 'busy' }
    if (!window.DB || window.DB.mode !== 'cloud') return { skipped: 'guest' }
    if (!online()) return { skipped: 'offline' }
    const now = Date.now()
    if (!force && now - lastPull < PULL_GAP) return { skipped: 'throttled' }
    if (!force && now - lastWriteAt < WRITE_GUARD) return { skipped: 'just-wrote' }
    /* 弹层开着时不重绘（会把用户填了一半的表单刷掉），但仍然要查云端：
       只算指纹、不动界面，并如实提示「云端有更新」。水位不推进，
       等弹层关掉后的下一次轮询再真正拉取。 */
    const editing = !force && document.body && document.body.classList.contains('sheet-open')
    pulling = true
    lastPull = Date.now()
    try {
      const fp = await fingerprint()
      if (!fp) { lastError = '无法读取云端状态（网络或权限问题）'; return { error: lastError } }
      const m = mark()
      /* 旧版水位没有指纹 → 当作「变了」，强制对齐一次，之后就有指纹可比 */
      if (!force && m.cloudSig && m.cloudSig === fp.sig) return { ok: true, changed: false }
      if (editing) {
        if (!deferredNotified && reason !== 'poll' && reason !== 'boot' && U() && U().toast) {
          deferredNotified = true
          U().toast('云端有更新，关掉当前面板后会自动同步')
        }
        return { ok: true, changed: true, deferred: true }
      }
      await reloadAll({ skipSmall: !!(m.smallSig && m.smallSig === fp.smallSig) })
      markPull(fp.at, fp.count, fp.sig, fp.txnSig, fp.smallSig)   /* 只有真的拉下来并应用成功才写水位 */
      lastError = ''
      deferredNotified = false
      const pend = outboxCount()
      if (reason !== 'poll' && reason !== 'boot' && U() && U().toast) {
        U().toast(pend ? '已从云端同步；本机还有 ' + pend + ' 条待上传' : '已从云端同步最新数据')
      }
      return { ok: true, changed: true, pending: pend }
    } catch (e) {
      lastError = (e && e.message) || '同步失败'
      if (reason !== 'poll' && reason !== 'boot' && U() && U().toast) U().toast('同步失败：' + lastError)
      return { error: lastError }
    } finally { pulling = false }
  }

  /* 恢复联网时自动补传：队列里都是用户自己刚才没传上去的操作，重放是幂等的
     （见 alreadySaved）。冲突和「待核对」仍然留给人处理，不自动碰。 */
  function flush() {
    if (retrying || !online()) return Promise.resolve(null)
    if (!window.DB || window.DB.mode !== 'cloud') return Promise.resolve(null)
    if (!outboxCount()) return Promise.resolve(null)
    return retryAll().then(r => {
      if (U() && U().toast && (r.ok || r.fail)) {
        U().toast(r.fail
          ? '联网后自动补传：成功 ' + r.ok + ' 条，仍有 ' + r.fail + ' 条没成功'
          : '联网后已自动补传 ' + r.ok + ' 条')
      }
      return r
    }).catch(() => null)
  }

  /* 装上「回到前台就对齐云端」的四重监听 + 可见期轮询 */
  function startAuto() {
    if (pullTimer) return
    const kick = () => { if (!document.hidden) autoPull('visible').catch(() => {}) }
    try {
      document.addEventListener('visibilitychange', () => { if (!document.hidden) kick() })
      window.addEventListener('focus', kick)
      window.addEventListener('pageshow', e => { if (e.persisted) kick() })
    } catch (e) { /* 忽略 */ }
    pullTimer = setInterval(() => { if (!document.hidden) autoPull('poll').catch(() => {}) }, POLL_MS)
    setTimeout(() => autoPull('boot').catch(() => {}), 1800)
  }
  function stopAuto() { if (pullTimer) { clearInterval(pullTimer); pullTimer = null } }

  /* ---------------- 界面 ---------------- */
  function openCenter() {
    return window.Lazy.need('syncui').then(m => (m && m.open ? m.open() : null))
  }

  function boot() {
    install()
    try {
      /* 恢复联网：自动把待上传补传一次，不用用户再点 */
      const resume = async () => {
        const db = window.DB
        if (!online() || !db || db.mode !== 'cloud') return
        const uid = db.state.uid
        const cloud = window.Cloud
        let session = await cloud.getSession()
        if (!session && cloud.hasStoredSession()) session = await cloud.refreshSession()
        if (!session || session.user?.id !== uid || db !== window.DB || db.mode !== 'cloud' || db.state.uid !== uid) return
        if (!document.hidden) autoPull('visible').catch(() => {})
        flush()
      }
      window.addEventListener('online', () => { setTimeout(() => { resume().catch(() => {}) }, 1200) })
    } catch (e) { /* 忽略 */ }
    /* 上次退出时还没传上去的，这次开机就补 —— 云端模式才有效 */
    setTimeout(() => { flush() }, 6000)
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot)
  else boot()

  return {
    install, outbox, outboxCount, enqueue, drop, clearOutbox,
    retryOne, retryAll, inspect, mark, markPull, markWrite,
    isNetworkError, openCenter, WRITES,
    autoPull, startAuto, stopAuto, fingerprint, reloadAll, flush,
    owner, OUT_MAX, OP_TAG, lastError: () => lastError,
    saveOutbox, newId,
  }
})()
