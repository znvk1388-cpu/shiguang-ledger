/* ============================================================
 * 本机每日净值快照（js/networth.js，懒加载模块）
 * ------------------------------------------------------------
 * 要解决的老问题：资产趋势图原来只有「每月末一个点」，而且是每次打开
 * 资产页都把全部账目重新拉一遍、按当前汇率倒推出来的。两个后果：
 *   1) 月中的波动看不见——月底前花光、月中又收回来的形状是一条平线；
 *   2) 云端模式每打开一次资产页就是一次全量账目扫描，账目越多越慢。
 *
 * 现在的做法（评审第四章第 7 项）：
 *   · 每天首次打开记一行「今天的净资产」，只存本机 IndexedDB，
 *     不新增云端表、不上传；游客模式与登录模式都用本机这一份；
 *   · 画图时以快照为锚，用窗口内的账目增量向前后逐日推算，得到每天
 *     一个点的曲线。锚点是实测值，不是插值猜的；
 *   · 一个快照都没有时，回退到原来的「全量账目倒推」，行为不变。
 *
 * 口径（改代码前先读，别改坏）：
 *   · 金额一律「分」；币种一律记快照生成时的基准币种。基准币种改过之后
 *     老快照整体不参与（宁可回退，也不把两种币种的数画在同一根轴上）；
 *   · 转账只是把钱换个口袋，不改变净资产，所以不计入每日增量；
 *   · 账户「期初余额」的改动不是账目，两个快照之间的这段空隙捕不到。
 *     所以每次渲染资产页都会用页面上的真实净资产把「今天」这行刷新一次，
 *     把误差压到一天以内；
 *   · 本地日期键不能用 toISOString()：那是 UTC，东八区晚上记的账
 *     会被算到第二天。
 * ============================================================ */
window.NetWorth = (function () {
  const STORE = 'networth_snapshots'
  const KEEP_DAYS = 400        /* 约 13 个月，更老的自动清掉，本机库不无限长大 */
  const MAX_POINTS = 120       /* 折线图最多这么多点，再密就成一团 */
  const DAY_MS = 86400000
  let pruned = false           /* 每次打开页面最多清理一次，别在渲染路径上反复读库 */

  /* 本地日期键 'YYYY-MM-DD' */
  function dayKey(d) {
    return d.getFullYear() + '-' + window.Fmt.pad2(d.getMonth() + 1) + '-' + window.Fmt.pad2(d.getDate())
  }

  function uid() {
    try {
      const st = window.DB && window.DB.state
      return (st && st.uid) || 'guest'
    } catch (e) { return 'guest' }
  }

  /* 当前净资产（基准币种「分」）。一个账户都没有时返回 null——
     不写 0 占位行，否则空账本也会天天攒快照。 */
  async function currentCents() {
    const list = await window.DB.accountBalances()
    if (!list || !list.length) return null
    const base = window.Fmt.baseCurrency()
    let sum = 0
    list.forEach(x => {
      sum += window.Fmt.toBase(x.balance, x.account.currency || base)
    })
    return sum
  }

  async function write(day, cents) {
    const me = uid()
    await window.Idb.put(STORE, {
      id: me + '#' + day, uid: me, day: day,
      base: window.Fmt.baseCurrency(), cents: cents, at: Date.now(),
    })
    if (!pruned) { pruned = true; prune() }
  }

  /* 只留最近 KEEP_DAYS 行 */
  async function prune() {
    try {
      const rows = await window.Idb.all(STORE)
      if (rows.length <= KEEP_DAYS) return
      const me = uid()
      const mine = rows.filter(r => r && r.uid === me)
        .sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0))
      const drop = mine.slice(0, Math.max(0, mine.length - KEEP_DAYS))
      for (const r of drop) await window.Idb.del(STORE, r.id)
    } catch (e) { /* 清理失败不阻塞主流程 */ }
  }

  /* 每天首次打开记一行。今天已经有行就直接返回，不碰网络。 */
  async function tick() {
    try {
      const day = dayKey(new Date())
      const has = await window.Idb.get(STORE, uid() + '#' + day)
      if (has) return false
      /* 云端模式一次 accountBalances 就是一次全量账目扫描，空账本没必要扫。
         先用 limit:1 探一下有没有账目（游客模式这一步也只要几毫秒）。 */
      let probe = null
      try { probe = await window.DB.listTransactions({ limit: 1 }) } catch (e) { probe = null }
      const n = probe ? (probe.total != null ? probe.total : (probe.rows || []).length) : 0
      if (!n) return false
      const cents = await currentCents()
      if (cents == null) return false
      await write(day, cents)
      return true
    } catch (e) { return false }
  }

  /* 窗口内的每日增量（基准币种「分」）：收入 +、支出 -；转账不计。
     只拉这 n 个月的账目，不碰更早的历史。 */
  async function windowDelta(first, today) {
    const base = window.Fmt.baseCurrency()
    const accCur = {}
    ;(window.DB.allAccounts() || []).forEach(a => { accCur[a.id] = a.currency || base })
    const r = await window.DB.listTransactions({
      from: window.Fmt.iso(first),
      to: window.Fmt.iso(new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1)),
      limit: 100000, ignoreBook: true,
      cols: 'txn_type,amount,occurred_at,account_id',
    })
    const delta = {}
    ;(r.rows || []).forEach(t => {
      if (t.txn_type === 'transfer') return
      const k = dayKey(window.Fmt.parseIso(t.occurred_at))
      const c = window.Fmt.toBase(window.Fmt.toCents(t.amount), accCur[t.account_id] || base)
      delta[k] = (delta[k] || 0) + (t.txn_type === 'income' ? c : -c)
    })
    return delta
  }

  /* 净资产序列。
     nowCents：调用方手上已经算好的「当前净资产」，传了就顺手把今天的快照
     刷新成这个值，保证图上最后一个点恒等于页面上的大数字。
     返回 { points: [{label, value(分)}], mode: 'snapshot' | 'monthly' } */
  async function series(months, nowCents) {
    const n = months || 12
    const now = new Date()
    const base = window.Fmt.baseCurrency()
    const me = uid()
    const first = new Date(now.getFullYear(), now.getMonth() - (n - 1), 1)
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())

    /* 1) 读快照 */
    let rows = []
    try { rows = await window.Idb.all(STORE) } catch (e) { rows = [] }
    const snaps = {}
    rows.forEach(r => {
      if (!r || r.uid !== me || r.base !== base) return
      if (r.day < dayKey(first)) return
      snaps[r.day] = r.cents
    })
    const tKey = dayKey(today)
    if (nowCents != null && isFinite(nowCents)) {
      snaps[tKey] = nowCents
      write(tKey, nowCents).catch(() => { /* 刷新失败不影响本次绘图 */ })
    }

    const fallback = async () => {
      const pts = await window.DB.netWorthSeries(n).catch(() => [])
      return { points: pts || [], mode: 'monthly' }
    }
    const anchor0 = Object.keys(snaps).sort()[0]
    if (anchor0 == null) return fallback()

    /* 2) 窗口内每日增量。拉不到就不能拿一条平线糊弄人，直接回退。 */
    let delta = {}
    try {
      delta = await windowDelta(first, today)
    } catch (e) { return fallback() }

    /* 3) 逐日重建：以最早的快照为锚，向后累加、向前倒减；
         路上每遇到一个快照就重新对齐一次，把编辑旧账目带来的漂移吃掉。 */
    const days = []
    const cur = new Date(first)
    while (cur <= today) { days.push(dayKey(cur)); cur.setDate(cur.getDate() + 1) }
    const ai = days.indexOf(anchor0)
    if (ai < 0) return fallback()

    const val = {}
    let v = snaps[anchor0]
    val[anchor0] = v
    for (let i = ai - 1; i >= 0; i--) {
      v -= (delta[days[i + 1]] || 0)
      val[days[i]] = v
    }
    v = snaps[anchor0]
    for (let i = ai + 1; i < days.length; i++) {
      v += (delta[days[i]] || 0)
      if (snaps[days[i]] != null) v = snaps[days[i]]
      val[days[i]] = v
    }

    /* 4) 打标签 + 抽稀。日视图用 M/D，和按月倒推的「N月」区分开。 */
    let pts = days.map(k => {
      const p = k.split('-')
      return { label: Number(p[1]) + '/' + Number(p[2]), value: val[k] }
    })
    if (pts.length > MAX_POINTS) {
      const stride = Math.ceil(pts.length / MAX_POINTS)
      const out = []
      for (let i = 0; i < pts.length; i += stride) out.push(pts[i])
      if (out[out.length - 1] !== pts[pts.length - 1]) out.push(pts[pts.length - 1])
      pts = out
    }
    return { points: pts, mode: 'snapshot' }
  }

  /* 供备份用：本用户的所有快照行 */
  async function dump() {
    try {
      const rows = await window.Idb.all(STORE)
      return rows.filter(r => r && r.uid === uid())
    } catch (e) { return [] }
  }

  return { tick: tick, series: series, dump: dump, dayKey: dayKey }
})()
