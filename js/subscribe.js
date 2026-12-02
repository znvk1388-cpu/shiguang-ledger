/* ============================================================
 * 订阅识别引擎（js/subscribe.js）
 * ------------------------------------------------------------
 * 解决的问题：用户不会主动去设「周期记账」，但每月被扣的钱是真实存在的。
 * 这里从已有账目里把固定扣款捞出来 —— 不用用户填任何东西。
 *
 * 三步：
 *   1) 商户名归一（CSV 导入写的是「商品 · 交易对方」，手工记账就是名字本身）
 *   2) 同商户下按金额近似聚类（会员费精确同价，水电燃气会浮动，给 3% 容差）
 *   3) 看相邻两次的日期间隔是否稳定落在 周 / 月 / 年 的窗口里
 *
 * 纯函数：detect() 不读库、不写库、不碰 DOM，便于直接喂合成数据做断言。
 * 频率只认 weekly / monthly / yearly —— 和 Fmt.nextDue 支持的取值保持一致，
 * 多出「每季」会写出补记循环认不出的规则（cursor 不前进 = 死循环）。
 * ============================================================ */
;(function () {
  'use strict'

  const IGN_KEY = 'ledger10_subign'

  const CYCLES = [
    { id: 'weekly', label: '每周', min: 6, max: 8, perMonth: 4.33, months: 0, days: 7 },
    { id: 'monthly', label: '每月', min: 26, max: 35, perMonth: 1, months: 1, days: 0 },
    { id: 'yearly', label: '每年', min: 350, max: 385, perMonth: 1 / 12, months: 12, days: 0 },
  ]

  /* 名字里带这些词的，两次扣款就敢报（否则只报三次以上的） */
  const HINT_SUB = /会员|续费|订阅|月费|包月|包年|季卡|年卡|vip|plus|membership|subscription|netflix|spotify|icloud|youtube|apple|google\s*one|wps|office|notion|keep|腾讯视频|爱奇艺|优酷|芒果|网易云|qq音乐|酷狗|喜马拉雅|百度网盘|迅雷|知乎|微博|得到|樊登|多邻国|duolingo|chatgpt|claude|openai|midjourney|cursor|语雀|幕布|印象笔记|1password/i
  /* 固定生活支出也算「每月被吃掉的钱」，虽然不叫订阅 */
  const HINT_BILL = /房租|租金|物业|水费|电费|燃气|宽带|话费|流量|加油|停车|车位|保险|学费|月供|分期|还款|保洁|健身/i

  function ymd(s) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s == null ? '' : s))
    return m ? m[1] + '-' + m[2] + '-' + m[3] : ''
  }
  function toDate(day) { return new Date(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10)) }
  function fmtDay(d) {
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
  }
  function dayDiff(a, b) { return Math.round((toDate(b) - toDate(a)) / 86400000) }

  /* 备注 → 商户名。取「·」最后一段（交易对方比商品名稳定），
     再去掉括号补充、长数字串（单号/卡号）与「订单号：xxx」这类尾巴。 */
  function merchantOf(note) {
    let s = String(note == null ? '' : note).trim()
    if (!s) return ''
    const parts = s.split(/\s*[·|｜]\s*/).filter(Boolean)
    if (parts.length > 1 && parts[parts.length - 1].length >= 2) s = parts[parts.length - 1]
    s = s.replace(/[（(][^）)]*[）)]/g, ' ')
    s = s.replace(/\d{6,}/g, ' ')
    s = s.replace(/(订单|单号|编号|流水)\s*[:：]?\s*\S*/g, ' ')
    s = s.replace(/[-_/]+$/, '')
    return s.replace(/\s+/g, ' ').trim().slice(0, 40)
  }
  function keyOf(name) { return String(name).toLowerCase().replace(/[\s\-_·.,，。、:：]/g, '') }

  function median(list) {
    if (!list.length) return 0
    const a = list.slice().sort(function (x, y) { return x - y })
    const m = Math.floor(a.length / 2)
    return a.length % 2 ? a[m] : Math.round((a[m - 1] + a[m]) / 2)
  }
  function modeOf(list) {
    const cnt = {}
    let best = null, n = 0
    list.forEach(function (v) {
      if (v == null || v === '') return
      const k = String(v)
      cnt[k] = (cnt[k] || 0) + 1
      if (cnt[k] > n) { n = cnt[k]; best = v }
    })
    return best
  }

  function nextDayOf(day, cycle) {
    const d = toDate(day)
    if (cycle.months) d.setMonth(d.getMonth() + cycle.months)
    else d.setDate(d.getDate() + cycle.days)
    return fmtDay(d)
  }

  /* 间隔落在哪个周期窗口里：命中率 ≥70% 才算。都命中时优先月（订阅最常见的形态）。 */
  function pickCycle(gaps) {
    if (!gaps.length) return null
    let best = null
    CYCLES.forEach(function (c) {
      let hit = 0
      gaps.forEach(function (g) { if (g >= c.min && g <= c.max) hit++ })
      const ratio = hit / gaps.length
      if (ratio < 0.7) return
      const score = ratio * 1000 + (c.id === 'monthly' ? 30 : c.id === 'weekly' ? 20 : 0)
      if (!best || score > best.score) best = { cycle: c, ratio: ratio, score: score }
    })
    return best
  }

  function judge(g, cluster, now, opts, out) {
    const days = []
    cluster.items.forEach(function (it) { if (days.indexOf(it.day) < 0) days.push(it.day) })
    days.sort()
    if (days.length < (opts.minCount || 2)) return
    const gaps = []
    for (let i = 1; i < days.length; i++) gaps.push(dayDiff(days[i - 1], days[i]))
    const pick = pickCycle(gaps)
    if (!pick) return
    const hinted = HINT_SUB.test(g.name) || HINT_BILL.test(g.name)
    /* 三次以上且间隔稳定 = 强信号；只扣过两次的，得靠名字里有「会员/房租」这类词兜底，
       否则「同一天在同一个超市花了两次 50」也会被当成订阅 */
    const strong = (days.length >= 3 && pick.ratio >= 0.7) || (days.length === 2 && pick.ratio === 1 && hinted)
    if (!strong && !opts.keepWeak) return
    const centsList = cluster.items.map(function (it) { return it.cents })
    const sortedCents = centsList.slice().sort(function (a, b) { return a - b })
    const cents = median(sortedCents)
    const minC = sortedCents[0], maxC = sortedCents[sortedCents.length - 1]
    const cycle = pick.cycle
    const last = days[days.length - 1]
    const span = cycle.months ? cycle.months * 30.4 : cycle.days
    /* 两个周期都没再扣 → 多半已取消。提醒用户去确认，比继续算进月供有用。 */
    const stale = dayDiff(last, now) > span * 2 + 7
    /* 涨价：金额有波动，且后半段中位数比前半段高 10% 以上 */
    let priceUp = null
    if (maxC > minC && days.length >= 4) {
      const byDay = cluster.items.slice().sort(function (a, b) { return a.day < b.day ? -1 : a.day > b.day ? 1 : 0 })
      const half = Math.floor(byDay.length / 2)
      const early = median(byDay.slice(0, half).map(function (x) { return x.cents }))
      const late = median(byDay.slice(half).map(function (x) { return x.cents }))
      if (early > 0 && late > early * 1.1) priceUp = { from: early, to: late }
    }
    out.push({
      key: g.key + '|' + cycle.id,
      nameKey: g.key,
      name: g.name,
      cycle: cycle.id,
      cycleLabel: cycle.label,
      count: days.length,
      cents: cents,
      centsMin: minC,
      centsMax: maxC,
      monthlyCost: Math.round(cents * cycle.perMonth),
      firstDay: days[0],
      lastDay: last,
      nextDay: nextDayOf(last, cycle),
      stale: stale,
      priceUp: priceUp,
      categoryId: modeOf(cluster.items.map(function (x) { return x.t.category_id })),
      accountId: modeOf(cluster.items.map(function (x) { return x.t.account_id })),
      hinted: hinted,
      strong: strong,
      ratio: pick.ratio,
    })
  }

  /* 涨价会把同一笔订阅劈成两个金额簇（10 元那半年、12 元这半年）。
     每个簇单独看都是「短期订阅」，合起来才是真相。
     规则：同商户 + 同周期 + 时间上前后接续且不重叠 → 并成一条，记下 from → to。
     重叠的不并（同时订了两档会员是两笔钱，不是涨价）。 */
  function mergePriceChanges(list) {
    const byName = new Map()
    list.forEach(function (c) {
      const k = c.nameKey + '|' + c.cycle
      if (!byName.has(k)) byName.set(k, [])
      byName.get(k).push(c)
    })
    const merged = []
    byName.forEach(function (arr) {
      if (arr.length < 2) { arr.forEach(function (c) { merged.push(c) }); return }
      arr.sort(function (a, b) { return a.firstDay < b.firstDay ? -1 : 1 })
      let cur = null
      arr.forEach(function (c) {
        if (cur && cur.lastDay < c.firstDay) {
          cur.priceUp = { from: cur.cents, to: c.cents }
          cur.cents = c.cents
          cur.count += c.count
          cur.lastDay = c.lastDay
          cur.nextDay = c.nextDay
          cur.stale = c.stale
          cur.centsMin = Math.min(cur.centsMin, c.centsMin)
          cur.centsMax = Math.max(cur.centsMax, c.centsMax)
          cur.monthlyCost = c.monthlyCost
          cur.categoryId = c.categoryId != null ? c.categoryId : cur.categoryId
          cur.accountId = c.accountId != null ? c.accountId : cur.accountId
          cur.strong = cur.strong || c.strong
          return
        }
        if (cur) merged.push(cur)
        cur = Object.assign({}, c)
      })
      if (cur) merged.push(cur)
    })
    return merged
  }

  /* 主入口。txns 只要有 txn_type / amount / occurred_at / note / category_id 就够。 */
  function detect(txns, options) {
    const o = options || {}
    const now = ymd(o.now) || fmtDay(o.now ? new Date(o.now) : new Date())
    const groups = new Map()
    ;(txns || []).forEach(function (t) {
      if (!t || t.txn_type !== 'expense') return
      const cents = Math.round(Number(t.amount) * 100)
      if (!isFinite(cents) || cents <= 0) return
      const day = ymd(t.occurred_at)
      if (!day) return
      const name = merchantOf(t.note)
      const key = keyOf(name)
      if (key.length < 2) return
      let g = groups.get(key)
      if (!g) { g = { key: key, name: name, items: [] }; groups.set(key, g) }
      g.items.push({ cents: cents, day: day, t: t })
    })
    const out = []
    groups.forEach(function (g) {
      /* 同商户下按金额聚类：升序扫一遍，落在容差内的并进同一个簇 */
      const items = g.items.slice().sort(function (a, b) { return a.cents - b.cents })
      const clusters = []
      items.forEach(function (it) {
        const last = clusters[clusters.length - 1]
        const tol = last ? Math.max(1, Math.round(last.base * 0.03)) : 0
        if (last && it.cents - last.base <= tol) { last.items.push(it); return }
        clusters.push({ base: it.cents, items: [it] })
      })
      clusters.forEach(function (c) { judge(g, c, now, o, out) })
    })
    const list = mergePriceChanges(out)
    list.sort(function (a, b) {
      if (a.stale !== b.stale) return a.stale ? 1 : -1
      return b.monthlyCost - a.monthlyCost
    })
    return list
  }

  function ignored() {
    try {
      const a = JSON.parse(localStorage.getItem(IGN_KEY) || '[]')
      return Array.isArray(a) ? a : []
    } catch (e) { return [] }
  }
  function ignore(key) {
    const list = ignored()
    if (list.indexOf(key) < 0) list.push(key)
    try { localStorage.setItem(IGN_KEY, JSON.stringify(list.slice(-200))) } catch (e) { /* 忽略 */ }
    return list
  }
  function unignore(key) {
    const list = ignored().filter(function (k) { return k !== key })
    try { localStorage.setItem(IGN_KEY, JSON.stringify(list)) } catch (e) { /* 忽略 */ }
    return list
  }
  function monthlyTotal(list) {
    return (list || []).reduce(function (s, x) { return s + (Number(x.monthlyCost) || 0) }, 0)
  }

  window.Subscribe = {
    detect: detect, merchantOf: merchantOf, keyOf: keyOf, nextDayOf: nextDayOf,
    ignored: ignored, ignore: ignore, unignore: unignore, monthlyTotal: monthlyTotal,
    CYCLES: CYCLES, HINT_SUB: HINT_SUB, HINT_BILL: HINT_BILL,
  }
})()
