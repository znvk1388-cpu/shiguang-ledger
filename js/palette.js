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

  function filterCategory(id, kind) {
    const App = window.App, U = window.UI, S = window.DB
    if (!App || !App.state || !S) return
    Object.assign(App.state.filters, { accountId: null, keyword: '', tag: '', minAmount: '', maxAmount: '', reimbursable: false })
    App.state.filters.categoryId = id
    App.state.filters.type = kind
    App.state.calDay = null
    App.state.homeView = 'list'
    App.setTab('home')
    if (U && U.toast) U.toast('已按「' + (S.categoryName(id) || '该分类') + '」筛选明细')
  }

  function source() {
    const S = window.DB
    return JSON.stringify([S.mode, S.state?.sourceId, S.state?.uid, S.activeBookId?.()])
  }

  function ready() {
    return !document.getElementById('mainView')?.classList.contains('hidden')
  }

  /* 重复上一笔只带用户字段，读取期间关闭面板或切换账本即取消。 */
  async function repeatLast(active = ready, close = () => {}) {
    const S = window.DB, U = window.UI
    if (!S || typeof S.listTransactions !== 'function' || !U || !active()) return
    const context = source()
    const result = await S.listTransactions({ limit: 1 })
    if (!active() || source() !== context) return
    const t = result?.rows?.[0]
    if (!t) { U.toast?.('还没有可重复的账目'); return }
    const tags = Array.isArray(t.tags) ? t.tags.filter(tag => tag !== 'auto' && !/^_(ord|op):/.test(tag)) : []
    close()
    return U.openEditor(null, t.txn_type, {
      amount: t.amount, categoryId: t.category_id, accountId: t.account_id,
      toAccountId: t.to_account_id, note: t.note, tags,
    })
  }

  function txnLabel(t) {
    const S = window.DB, F = window.Fmt
    const name = t.note || S.categoryName(t.category_id) || '账目'
    if (F?.privacy?.()) return name + ' · ****'
    const account = S.allAccounts?.().find(a => String(a.id) === String(t.account_id))
    const currency = F?.currencySym?.(account?.currency || 'CNY') || '¥'
    const amount = F?.toCents && F?.yuan ? F.yuan(F.toCents(t.amount)) : t.amount
    return name + ' · ' + currency + amount
  }

  /* ---------- 最近使用（本机 localStorage，稳定 id） ---------- */
  function loadRecentIds() {
    try {
      const raw = localStorage.getItem(RECENT_KEY)
      const rows = JSON.parse(raw || '[]')
      if (!Array.isArray(rows)) return []
      const ids = rows.filter(x => typeof x?.id === 'string')
        .filter(x => x.scope || !/^(cat|txn):/.test(x.id))
        .slice(0, 8).map(({ id, scope }) => ({ id, scope }))
      // 清理旧版缓存的备注、金额和重复前缀。
      const clean = JSON.stringify(ids)
      if (raw && raw !== clean) localStorage.setItem(RECENT_KEY, clean)
      return ids
    } catch (e) { return [] }
  }
  function remember(id, context) {
    try {
      const scope = /^(cat|txn):/.test(id) ? context : undefined
      const ids = loadRecentIds().filter(x => x.id !== id || x.scope !== scope)
      ids.unshift({ id, scope })
      localStorage.setItem(RECENT_KEY, JSON.stringify(ids.slice(0, 8)))
    } catch (e) { /* 私隐/容量问题忽略 */ }
  }

  function buildItems(q, recent, context, repeat, openModule, activeCallback) {
    const U = window.UI, App = window.App, S = window.DB
    if (!U || !S || !App) return []
    const list = []
    const idMap = new Map()
    const add = (id, label, sub, rank, fn, keepOpen = false) => {
      const item = { id, label, sub, rank, fn, keepOpen }
      if (rank) list.push(item)
      idMap.set(id, item)
    }
    const hit = (id, keys, label, sub, fn, keepOpen) => {
      const rank = Math.max(...keys.split(' ').map(k => score(q, k)))
      add(id, label, sub, rank, fn, keepOpen)
    }
    /* 动作区 */
    hit('act:add', '记一笔 记账 新增 添加', '记一笔', '新建账目', () => U.openEditor(null))
    hit('act:repeat', '重复 上一笔 同款 再来一笔 又记', '再记一笔同款', '带出上一笔，核对后保存', repeat, true)
    hit('act:export', '导出 csv 备份 表格', '导出 CSV', '全部账目导出为表格', () => U.exportCsv())
    hit('act:ai', 'ai 智能 识别 拍照', 'AI 记一笔', '拍照或一句话，自动识别', () =>
      U.proOk() ? openModule('ai', 'openAiSheet') : U.openProSheet('ai'), true)
    hit('act:trash', '回收站 删除 恢复', '打开回收站', '恢复或彻底删除', () =>
      openModule('manage', 'openTrash', activeCallback), true)
    hit('act:demo', '示例 演示 预览 试用', '查看记账示例', '虚构数据预览，不写账本', () => U.openDemoData())
    hit('tab:stats', '统计 报表 图表', '切换到「统计」', '页面', () => App.setTab('stats'))
    hit('tab:home', '明细 列表 流水', '切换到「明细」', '页面', () => App.setTab('home'))
    hit('tab:assets', '资产 账户 净值', '切换到「资产」', '页面', () => App.setTab('assets'))
    hit('tab:me', '我的 设置', '切换到「我的」', '页面', () => App.setTab('me'))
    hit('act:prev', '上月 上个月 上一期', '切到上个月', '期间', () => App.shiftPeriod(-1))
    hit('act:next', '下月 下个月 下一期', '切到下个月', '期间', () => App.shiftPeriod(1))
    /* 分类：名称匹配即达 */
    ;['expense', 'income'].forEach(kind => {
      const roots = S.rootCategories?.(kind) || []
      const categories = roots.flatMap(root => [root, ...(S.childCategories?.(root.id) || [])])
      categories.forEach(c => {
        const rank = q ? score(q, c.name) : 0
        add('cat:' + c.id, '分类：' + c.name, '筛选明细', rank, () => filterCategory(c.id, kind))
      })
    })
    recent.forEach(t => {
      const day = String(t.occurred_at || '').slice(0, 10)
      const label = txnLabel(t)
      const hay = label + ' ' + (S.categoryName(t.category_id) || '') + ' ' +
        (S.accountName(t.account_id) || '') + ' ' + day
      add('txn:' + t.id, label, day, q ? score(q, hay) : 0, () => U.openEditor(t))
    })
    if (!q) {
      const defaults = [...list.slice(0, 6), ...recent.slice(0, 3).map(t => idMap.get('txn:' + t.id))]
      const used = []
      const seen = new Set()
      for (const { id, scope } of loadRecentIds()) {
        const item = idMap.get(id)
        if (used.length >= 3) break
        if (!item || seen.has(id) || (scope && scope !== context)) continue
        used.push({ ...item, used: true })
        seen.add(id)
      }
      return used.concat(defaults.filter(item => !seen.has(item.id)))
    }
    list.sort((a, b) => b.rank - a.rank)
    return list.slice(0, 9)
  }

  function open() {
    const U = window.UI
    if (!U || !window.DB || !ready() || typeof U.openSheet !== 'function') return
    const sheet = document.getElementById('sheet')
    if (sheet?.getAttribute('aria-hidden') === 'false') {
      sheet.querySelector('#palInput')?.focus({ preventScroll: true })
      return
    }
    const context = source()
    let recent = [], items = [], sel = 0, working = false
    U.openSheet(
      '<div class="sheet-head"><span class="sheet-title">命令面板</span>' +
      '<button id="palClose" class="btn sm line">关闭</button></div>' +
      '<div class="pal-row"><input id="palInput" class="input" type="text" autocomplete="off" ' +
      'placeholder="搜账目、分类，或直接挑一个动作…" aria-label="搜索或选择命令"></div>' +
      '<div id="palList" class="pal-list" role="listbox" aria-label="命令与结果"></div>'
    )
    const input = document.getElementById('palInput'), box = document.getElementById('palList')
    if (!input || !box) return
    const active = () => ready() && input.isConnected && !input.closest('[inert], [aria-hidden="true"]') &&
      source() === context
    const close = () => U.closeSheet()
    const repeat = () => repeatLast(active, close)
    const reportError = () => { if (active()) U.toast?.('操作未完成，请重试') }
    async function openModule(name, method, ...args) {
      const module = await window.Lazy.need(name)
      if (!active()) return
      if (typeof module?.[method] !== 'function') { reportError(); return }
      return module[method](...args)
    }

    function pick(i) {
      const item = items[i]
      if (!active() || !item || working) return
      remember(item.id, context)
      if (!item.keepOpen) close()
      try {
        const result = item.fn()
        if (item.keepOpen) {
          working = true
          Promise.resolve(result).catch(reportError).finally(() => { working = false })
        } else if (result?.catch) {
          result.catch(() => { if (ready() && source() === context) U.toast?.('操作未完成，请重试') })
        }
      } catch (e) {
        if (ready() && source() === context) U.toast?.('操作未完成，请重试')
      }
    }

    function repaint(keepSelection = false) {
      if (!active()) return
      const id = keepSelection ? items[sel]?.id : null
      items = buildItems(input.value.trim().toLowerCase(), recent, context, repeat, openModule, active)
      if (id) sel = Math.max(0, items.findIndex(it => it.id === id))
      if (sel >= items.length) sel = 0
      box.innerHTML = items.length
        ? items.map((it, i) =>
            '<button type="button" role="option" aria-selected="' + (i === sel) + '" class="pal-item' + (i === sel ? ' on' : '') + '" data-pal="' + i + '">' +
            '<span class="pal-label">' + esc((it.used ? '′ ' : '') + it.label) + '</span>' +
            (it.sub ? '<span class="pal-sub">' + esc(it.sub) + '</span>' : '') + '</button>'
          ).join('')
        : '<div class="empty" style="padding:18px">没有匹配的结果</div>'
      box.querySelectorAll('[data-pal]').forEach(b => b.addEventListener('click', () => pick(Number(b.dataset.pal))))
    }

    document.getElementById('palClose')?.addEventListener('click', close)
    input.addEventListener('input', () => { sel = 0; repaint() })
    input.addEventListener('keydown', e => {
      if (e.isComposing || e.keyCode === 229) return
      if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.max(0, Math.min(items.length - 1, sel + 1)); repaint() }
      else if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(0, sel - 1); repaint() }
      else if (e.key === 'Enter') { e.preventDefault(); pick(sel) }
    })
    repaint()
    window.DB.listTransactions({ limit: 60 }).then(res => {
      if (!active()) return
      recent = res?.rows || []
      repaint(true)
    }).catch(() => {})
    try { input.focus({ preventScroll: true }) } catch (e) { input.focus() }
  }

  window.Palette = { open: open, repeatLast: repeatLast }
})()
