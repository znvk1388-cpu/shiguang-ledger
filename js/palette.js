/* ============================================================
 * 命令面板（js/palette.js，懒加载）：Ctrl/⌘+K 的单一入口
 * ------------------------------------------------------------
 * 「找任何东西、做任何事」：搜最近账目直达编辑、搜分类直达筛选，
 * 动作区覆盖记一笔 / 重复上一笔 / 导出 / 切期 / 回收站等高频操作。
 * 数据面刻意窄：分类与账户来自内存缓存，账目只取最近 60 条，
 * 不做全表扫描；输入匹配用「前缀 > 包含 > 子序列」三档评分。
 * 最近使用入口记在本机 localStorage（稳定 id，上限 8 条），空查询时排前。
 * 快捷键绑定在 app.js（否则模块没加载时按键无人响应）。
 * ============================================================ */
;(function () {
  'use strict'
  function esc(s) {
    return window.Fmt && window.Fmt.escapeHtml ? window.Fmt.escapeHtml(s) : String(s == null ? '' : s)
  }
  let items = []
  let sel = 0
  let recent = []
  const RECENT_KEY = 'ledger10_palette_recent'

  /* 评分：3 前缀命中 / 2 包含 / 1 子序列 / 0 不匹配；空查询视为普通匹配 */
  function score(q, text) {
    const t = String(text || '').toLowerCase()
    if (!q) return 1
    if (!t) return 0
    const at = t.indexOf(q)
    if (at === 0) return 3
    if (at > 0) return 2
    let p = 0
    for (let i = 0; i < t.length && p < q.length; i++) if (t[i] === q[p]) p++
    return p === q.length ? 1 : 0
  }

  function filterCategory(id) {
    const App = window.App, U = window.UI, S = window.DB
    if (!App || !App.state || !S) return
    Object.assign(App.state.filters, { accountId: null, keyword: '', tag: '', minAmount: '', maxAmount: '', reimbursable: false })
    App.state.filters.categoryId = id
    App.state.filters.type = 'expense'
    App.state.calDay = null
    App.state.homeView = 'list'
    App.setTab('home')
    if (U && U.toast) U.toast('已按「' + (S.categoryName(id) || '该分类') + '」筛选明细')
  }

  /* 重复上一笔（灵感：ExpenseOwl 的快记哲学）：按最近一笔带出金额/分类/账户/备注 */
  function repeatLast() {
    const S = window.DB, U = window.UI
    if (!S || typeof S.listTransactions !== 'function' || !U) return Promise.resolve()
    return S.listTransactions({ limit: 1 }).then(r => {
      const t = r && r.rows && r.rows[0]
      if (!t) {
        if (U.toast) U.toast('还没有可重复的账目')
        return
      }
      return U.openEditor(null, t.txn_type, {
        amount: t.amount, categoryId: t.category_id, accountId: t.account_id,
        toAccountId: t.to_account_id, note: t.note, tags: t.tags,
      })
    })
  }

  function txnLabel(t) {
    const S = window.DB, F = window.Fmt
    const name = t.note || (S && S.categoryName ? S.categoryName(t.category_id) : '') || '账目'
    const amt = F && F.toCents && F.yuan ? '¥' + F.yuan(F.toCents(t.amount)) : '¥' + t.amount
    return name + ' · ' + amt
  }

  /* ---------- 最近使用（本机 localStorage，稳定 id） ---------- */
  function loadRecentIds() {
    try {
      const v = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]')
      return Array.isArray(v) ? v.filter(x => x && x.id).slice(0, 8) : []
    } catch (e) { return [] }
  }
  function remember(item) {
    if (!item || !item.id) return
    try {
      const ids = loadRecentIds().filter(x => x.id !== item.id)
      ids.unshift({ id: item.id, label: item.label, sub: item.sub || '' })
      localStorage.setItem(RECENT_KEY, JSON.stringify(ids.slice(0, 8)))
    } catch (e) { /* 私隐/容量问题忽略 */ }
  }

  function buildItems(q) {
    const U = window.UI, App = window.App, S = window.DB
    if (!U || !S || !App) return []
    const list = []
    const idMap = {}
    const run = fn => () => {
      U.closeSheet()
      try {
        const r = fn()
        if (r && typeof r.catch === 'function') r.catch(() => { /* 懒加载失败不打断面板 */ })
      } catch (e) { if (U.toast) U.toast((e && e.message) || '操作未完成') }
    }
    const hit = (id, keys, label, sub, fn) => {
      const rank = Math.max.apply(null, keys.split(' ').map(k => score(q, k)).concat([q ? 0 : 1]))
      if (rank) list.push({ id: id, label: label, sub: sub, rank: rank, fn: run(fn) })
      idMap[id] = fn
    }
    /* 动作区 */
    hit('act:add', '记一笔 记账 新增 添加', '记一笔', '新建账目', () => U.openEditor(null))
    hit('act:repeat', '重复 上一笔 同款 再来一笔 又记', '再记一笔同款', '按最近一笔带出金额与分类', () => repeatLast())
    hit('act:export', '导出 csv 备份 表格', '导出 CSV', '全部账目导出为表格', () => U.exportCsv())
    hit('act:ai', 'ai 智能 识别 拍照', 'AI 记一笔', '拍照或一句话，自动识别', () =>
      window.Lazy.need('smart').then(m => m && m.openAiSheet()))
    hit('act:trash', '回收站 删除 恢复', '打开回收站', '恢复或彻底删除', () =>
      window.Lazy.need('manage').then(m => m && m.openTrash && m.openTrash()))
    hit('act:demo', '示例 演示 预览 试用', '查看记账示例', '虚构数据预览，不写账本', () => U.openDemoData())
    hit('tab:stats', '统计 报表 图表', '切换到「统计」', '页面', () => App.setTab('stats'))
    hit('tab:home', '明细 列表 流水', '切换到「明细」', '页面', () => App.setTab('home'))
    hit('tab:assets', '资产 账户 净值', '切换到「资产」', '页面', () => App.setTab('assets'))
    hit('tab:me', '我的 设置', '切换到「我的」', '页面', () => App.setTab('me'))
    hit('act:prev', '上月 上个月 上一期', '切到上个月', '期间', () => App.shiftPeriod(-1))
    hit('act:next', '下月 下个月 下一期', '切到下个月', '期间', () => App.shiftPeriod(1))
    /* 分类：名称匹配即达 */
    const roots = S.rootCategories ? S.rootCategories() || [] : []
    const kids = S.childCategories ? S.childCategories() || [] : []
    roots.concat(kids).forEach(c => {
      const rank = q ? score(q, c.name) : 0
      if (rank) list.push({ id: 'cat:' + c.id, label: '分类：' + c.name, sub: '筛选明细', rank: rank, fn: run(() => filterCategory(c.id)) })
      idMap['cat:' + c.id] = () => filterCategory(c.id)
    })
    /* 最近账目（open 时已取回） */
    recent.forEach(t => {
      const day = String(t.occurred_at || '').slice(0, 10)
      const hay = txnLabel(t) + ' ' + (S.categoryName(t.category_id) || '') + ' ' +
        (S.accountName(t.account_id) || '') + ' ' + day
      const rank = q ? score(q, hay) : 0
      if (rank) list.push({ id: 'txn:' + t.id, label: txnLabel(t), sub: day, rank: rank, fn: run(() => U.openEditor(t.id)) })
      idMap['txn:' + t.id] = () => U.openEditor(t.id)
    })
    /* 排序：命中的动作/结果按分数降序，同分保持加入顺序（动作区在前） */
    if (!q) {
      /* 空查询：最近使用（本机记忆）排前，再前 6 个动作 + 最近 3 笔账目 */
      const used = []
      loadRecentIds().forEach(r => {
        if (used.length >= 3) return
        const fn = idMap[r.id]
        if (fn) used.push({ id: r.id, label: '′ ' + r.label, sub: r.sub || '最近使用', rank: 1, fn: run(fn) })
      })
      const acts = list.slice(0, 6)
      used.push.apply(used, acts)
      recent.slice(0, 3).forEach(t => {
        const day = String(t.occurred_at || '').slice(0, 10)
        used.push({ id: 'txn:' + t.id, label: txnLabel(t), sub: day, rank: 1, fn: run(() => U.openEditor(t.id)) })
      })
      return used
    }
    list.sort((a, b) => b.rank - a.rank)
    return list.slice(0, 9)
  }

  function repaint(q) {
    items = buildItems(q)
    if (sel >= items.length) sel = 0
    const box = document.querySelector('#palList')
    if (!box) return
    box.innerHTML = items.length
      ? items.map((it, i) =>
          '<button type="button" role="option" aria-selected="' + (i === sel) + '" class="pal-item' + (i === sel ? ' on' : '') + '" data-pal="' + i + '">' +
          '<span class="pal-label">' + esc(it.label) + '</span>' +
          (it.sub ? '<span class="pal-sub">' + esc(it.sub) + '</span>' : '') + '</button>'
        ).join('')
      : '<div class="empty" style="padding:18px">没有匹配的结果</div>'
    Array.prototype.forEach.call(box.querySelectorAll('[data-pal]'), b => {
      b.addEventListener('click', () => pick(Number(b.getAttribute('data-pal'))))
    })
  }

  function pick(i) {
    const it = items[i]
    if (!it) return
    remember(it)
    it.fn()
  }

  function loadRecent() {
    const S = window.DB
    if (!S || typeof S.listTransactions !== 'function') return Promise.resolve()
    return S.listTransactions({ limit: 60 }).then(res => {
      recent = (res && res.rows) || []
    }).catch(() => { recent = [] })
  }

  function open() {
    const U = window.UI
    if (!U || typeof U.openSheet !== 'function') return
    sel = 0
    U.openSheet(
      '<div class="sheet-head"><span class="sheet-title">命令面板</span>' +
      '<button id="palClose" class="btn sm line">关闭</button></div>' +
      '<div class="pal-row"><input id="palInput" class="input" type="text" autocomplete="off" ' +
      'placeholder="搜账目、分类，或直接挑一个动作…" aria-label="搜索或选择命令"></div>' +
      '<div id="palList" class="pal-list" role="listbox" aria-label="命令与结果"></div>'
    )
    const close = document.querySelector('#palClose')
    if (close) close.addEventListener('click', () => U.closeSheet())
    const input = document.querySelector('#palInput')
    if (!input) return
    input.addEventListener('input', () => { sel = 0; repaint(input.value.trim().toLowerCase()) })
    input.addEventListener('keydown', e => {
      if (e.isComposing || e.keyCode === 229) return
      if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(items.length - 1, sel + 1); repaint(input.value.trim().toLowerCase()) }
      else if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(0, sel - 1); repaint(input.value.trim().toLowerCase()) }
      else if (e.key === 'Enter') { e.preventDefault(); pick(sel) }
    })
    repaint('')
    loadRecent().then(() => {
      if (input.isConnected) repaint(input.value.trim().toLowerCase())
    })
    try { input.focus({ preventScroll: true }) } catch (e) { input.focus() }
  }

  window.Palette = { open: open, repeatLast: repeatLast }
})()
