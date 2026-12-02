/* ============================================================
 * AI 调用配额与失败退避（js/aiq.js · window.AIQ）· 懒加载
 * ------------------------------------------------------------
 * AI 记账 / AI 问账都打到同一个公开端点。客户端没有闸门的话，
 * 脚本出错时的死循环、或者被拿去刷量，都会直接把额度打穿。
 * 这里做两层保护：
 *   1) 每日上限：一天最多 N 次（成功失败都算一次），用 localStorage 计数；
 *   2) 失败退避：连续失败时逐步延长等待，成功一次立即清零。
 * 两者都只影响本设备，服务端自己的限流才是最终兜底 —— 这里是为了
 * 「别在本机就把额度烧完」，不是安全边界。
 * ============================================================ */
window.AIQ = (function () {
  const K = 'ledger10_aiq'
  const DAY_MAX = 60
  const MAX_BACKOFF = 60000
  let fails = 0

  function today() { const d = new Date(); return d.getFullYear() + '-' + d.getMonth() + '-' + d.getDate() }
  function load() {
    try { return JSON.parse(localStorage.getItem(K) || 'null') || {} } catch (e) { return {} }
  }
  function save(o) {
    try { localStorage.setItem(K, JSON.stringify(o)); return true } catch (e) { return false }
  }

  /* 今天已用次数（跨天自动清零） */
  function used() {
    const s = load()
    if (s.day !== today()) { s.day = today(); s.n = 0; save(s) }
    return s.n || 0
  }

  /* 调用前问一句：返回 '' 表示可以，否则返回一句人话 */
  function before() {
    if (fails >= 3) {
      const wait = Math.min(MAX_BACKOFF, 1000 * Math.pow(2, fails - 3))
      return '刚才几次都没成功，请等 ' + Math.ceil(wait / 1000) + ' 秒再试'
    }
    if (used() >= DAY_MAX) return '今天的 AI 次数已经用完了（每天 ' + DAY_MAX + ' 次），明天再来；账目也可以直接手记'
    return ''
  }

  /* 调用结束后回报结果：成功清零退避，失败累计一次 */
  function after(ok) {
    const s = load()
    s.day = today()
    s.n = (s.day === today() ? (s.n || 0) : 0) + 1
    save(s)
    if (ok) fails = 0
    else fails = Math.min(6, fails + 1)
  }

  function left() { return Math.max(0, DAY_MAX - used()) }
  function reset() { fails = 0; save({ day: today(), n: 0 }) }

  return { before: before, after: after, left: left, reset: reset, DAY_MAX: DAY_MAX }
})()
