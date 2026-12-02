/* 管理类面板（懒加载模块）
 * ------------------------------------------------------------------
 * 分类管理 / 账户管理 / 回收站 / 周期记账 / 汇率设置 / 界面配色，
 * 都是从「我的」里点进去才用的低频面板，合计约 12KB 源码。
 * 放首屏会白占 gzip 预算（硬线 158720B），因此搬到懒加载模块；
 * Service Worker 已预缓存，断网也能打开。
 * ------------------------------------------------------------------ */
;(function () {
  'use strict'
  const F = window.Fmt
  const U = window.UI
  const S = window.DB
  const $ = U.$
  const $$ = U.$$
  const esc = F.escapeHtml
  const openSheet = U.openSheet
  const closeSheet = U.closeSheet
  const toast = U.toast

  const FREQ_LABEL = { daily: '每天', weekly: '每周', monthly: '每月', yearly: '每年' }

  function openCategoryManager() {
    const kinds = ['expense', 'income']
    let html = '<div class="sheet-head"><span class="sheet-title">分类管理</span><button id="catClose" class="btn sm line">关闭</button></div>'
    kinds.forEach(k => {
      html += '<div class="field"><label>' + (k === 'expense' ? '支出' : '收入') + '</label><div style="display:flex;flex-wrap:wrap;gap:6px">'
      S.rootCategories(k).forEach(p => {
        html += '<span class="chip" style="background:' + p.color + '1f">' + esc(p.icon) + ' ' + esc(p.name) + '</span>'
        S.childCategories(p.id).forEach(c => {
          html += '<span class="chip" style="opacity:.75">' + esc(c.name) + '</span>'
        })
      })
      html += '</div></div>'
    })
    html += '<div class="field"><label>新增顶级分类</label>' +
      '<div class="row"><select id="newCatKind" class="select" style="width:96px;flex:none"><option value="expense">支出</option><option value="income">收入</option></select>' +
      '<input id="newCatName" class="input grow" placeholder="分类名，如「宠物」" maxlength="12">' +
      '<input id="newCatIcon" class="input" style="width:64px;flex:none" value="📦" maxlength="4"></div></div>' +
      '<div class="err" id="catErr"></div>' +
      '<button class="btn block" id="newCatSave">添加分类</button>'
    openSheet(html)
    $('#catClose').addEventListener('click', closeSheet)
    $('#newCatSave').addEventListener('click', async () => {
      const name = $('#newCatName').value.trim()
      if (!name) { $('#catErr').textContent = '请填写分类名'; return }
      try {
        await S.addCategory({
          name, kind: $('#newCatKind').value, icon: $('#newCatIcon').value.trim() || '📦',
          color: '#8a93a6', sort_order: 99,
        })
        toast('已添加')
        closeSheet()
      } catch (e) { $('#catErr').textContent = '添加失败' }
    })
  }

  function openAccountManager() {
    const base = F.baseCurrency()
    const list = S.allAccounts()
    let html = '<div class="sheet-head"><span class="sheet-title">账户管理</span><button id="amClose" class="btn sm line">关闭</button></div>'
    if (list.length) {
      html += '<div class="field" style="margin:0 0 10px"><label>各账户币种</label>' +
        '<div class="small muted">记账金额按账户币种保存；总资产会按「汇率设置」折算成 ' + base + '。</div></div>'
    }
    html += list.map(a => {
      const cur = a.currency || 'CNY'
      return '<div class="list-item"><div class="ico">' + esc(a.icon || '💰') + '</div>' +
      '<div class="grow"><div>' + esc(a.name) + '</div><div class="small muted">期初 ' +
        F.moneySym(F.toCents(a.initial_balance), F.currencySym(cur)) + '</div></div>' +
      '<select class="select" data-cur="' + a.id + '" style="width:104px;flex:none;padding:6px 8px">' +
      F.CURRENCIES.map(c => '<option value="' + c.code + '"' + (c.code === cur ? ' selected' : '') + '>' + c.code + '</option>').join('') +
      '</select>' +
      '<button class="btn sm danger" data-del="' + a.id + '" style="flex:none">删除</button></div>'
    }).join('') || '<div class="small muted">暂无账户</div>'
    html += '<div class="hint">删除账户不会删除已有账目。修改币种不会换算历史金额，仅改变后续统计的折算口径。</div>'
    openSheet(html)
    $('#amClose').addEventListener('click', closeSheet)
    $$('[data-cur]', $('#sheet')).forEach(sel => {
      sel.addEventListener('change', async () => {
        const id = Number(sel.getAttribute('data-cur'))
        try {
          await S.updateAccount(id, { currency: sel.value })
          toast('已改为 ' + sel.value)
          window.App.renderTab()
        } catch (e) { toast('保存失败') }
      })
    })
    $$('[data-del]', $('#sheet')).forEach(b => {
      b.addEventListener('click', async () => {
        if (!await window.UI.confirm('确定删除该账户？')) return
        await S.deleteAccount(Number(b.getAttribute('data-del')))
        toast('已删除')
        openAccountManager()
      })
    })
  }

  async function openTrash() {
    const { rows } = await S.listTransactions({ includeDeleted: 'deleted', limit: 100000 }).catch(() => ({ rows: [] }))
    let html = '<div class="sheet-head"><span class="sheet-title">回收站</span><button id="trashClose" class="btn sm line">关闭</button></div>'
    if (!rows.length) {
      html += '<div class="empty" style="padding:24px"><div class="big">' + ic('trash') + '</div><div>回收站是空的</div><div class="small" style="margin-top:6px">删除的账目会先到这里，可恢复或彻底删除</div></div>'
    } else {
      html += rows.map(t => {
        const cat = t.category_id ? S.categoryName(t.category_id) : (t.txn_type === 'transfer' ? '转账' : '')
        return '<div class="list-item" data-trash="' + t.id + '">' +
          '<div class="ico">' + (t.txn_type === 'income' ? '💰' : t.txn_type === 'transfer' ? '' + ic('refresh') + '' : '' + ic('receipt') + '') + '</div>' +
          '<div class="grow"><div>' + (cat ? esc(cat) + ' · ' : '') + F.money(F.toCents(t.amount)) + '</div>' +
          '<div class="small muted">' + esc(t.note || '') + ' · ' + F.humanDay(t.occurred_at) + '</div></div>' +
          '<button class="btn sm" data-restore="' + t.id + '">恢复</button>' +
          '<button class="btn sm danger" data-purge="' + t.id + '" style="margin-left:4px">彻底删</button></div>'
      }).join('')
    }
    openSheet(html)
    $('#trashClose').addEventListener('click', closeSheet)
    $$('#sheet [data-restore]').forEach(b => {
      b.addEventListener('click', async () => {
        await S.restoreTransaction(Number(b.getAttribute('data-restore')))
        toast('已恢复')
        openTrash()
        window.App.refresh()
      })
    })
    $$('#sheet [data-purge]').forEach(b => {
      b.addEventListener('click', async () => {
        if (!await window.UI.confirm('彻底删除后无法恢复，确定？')) return
        await S.purgeTransaction(Number(b.getAttribute('data-purge')))
        toast('已彻底删除')
        openTrash()
        window.App.refresh()
      })
    })
  }

  /* 周期账单：按「下次到期」排的到期视图（Firefly recurring / Actual schedules）。
     以前只有一张平铺列表，用户看不到「下个月房租几号扣」，也没法补记或跳过某一期。 */
  async function openRecurringManager() {
    const rules = await S.listRecurring()
    const today = new Date()
    today.setHours(0, 0, 0, 0)
    const items = rules.map(r => {
      const due = F.nextDue(r.last_run_date || null, String(r.start_date).slice(0, 10), r.freq)
      const days = due ? Math.round((new Date(due + 'T00:00:00') - today) / 86400000) : 9999
      return { r: r, due: due, days: days }
    }).sort((a, b) => a.days - b.days)

    const dueText = it => {
      if (!it.due) return '未排期'
      if (it.days < 0) return it.due.slice(5) + '（逾期 ' + Math.abs(it.days) + ' 天）'
      if (it.days === 0) return '今天到期'
      if (it.days === 1) return '明天到期'
      return it.due.slice(5) + '（' + it.days + ' 天后）'
    }
    const rowHtml = it => {
      const r = it.r
      const name = r.note || (r.category_id ? S.categoryName(r.category_id) : window.TXN_TYPE_LABEL[r.txn_type] || '周期账目')
      const late = it.days < 0
      return '<div class="list-item" style="flex-wrap:wrap;align-items:flex-start">' +
        '<div class="ico">' + (r.txn_type === 'income' ? '💰' : ic('repeat')) + '</div>' +
        '<div class="grow" style="min-width:0"><div class="ellipsis">' + esc(name) + (r.active ? '' : ' <span class="tiny muted">已暂停</span>') + '</div>' +
        '<div class="small ' + (late ? '' : 'muted') + '"' + (late ? ' style="color:var(--expense)"' : '') + '>' +
        (FREQ_LABEL[r.freq] || r.freq) + ' · ' + esc(dueText(it)) + '</div></div>' +
        '<div class="num" style="font-weight:700;flex:none">¥' + F.yuan(F.toCents(r.amount)) + '</div>' +
        '<div class="row" style="gap:4px;margin-top:6px;flex-basis:100%">' +
        '<button class="btn sm line" data-post="' + r.id + '">补记本期</button>' +
        '<button class="btn sm line" data-skip="' + r.id + '">跳过本期</button>' +
        '<button class="btn sm line" data-toggle="' + r.id + '">' + (r.active ? '停用' : '启用') + '</button>' +
        '<button class="btn sm danger" data-rdel="' + r.id + '">删</button>' +
        '</div></div>'
    }
    const group = (title, list) => list.length
      ? '<div class="divider">' + title + '（' + list.length + '）</div>' + list.map(rowHtml).join('')
      : ''

    let html = '<div class="sheet-head"><span class="sheet-title">周期账单</span><button id="recClose" class="btn sm line">关闭</button></div>'
    if (!rules.length) {
      html += '<div class="empty" style="padding:24px"><div class="big">' + ic('repeat') + '</div><div>还没有周期规则</div>' +
        '<div class="small" style="margin-top:6px">记一笔时选择「周期」，房租 / 话费 / 会员就会按期自动补记</div></div>'
    } else {
      const late = items.filter(x => x.days < 0 && x.r.active)
      const soon = items.filter(x => x.days >= 0 && x.days <= 7 && x.r.active)
      const month = items.filter(x => x.days > 7 && x.days <= 30 && x.r.active)
      const rest = items.filter(x => x.days > 30 || !x.r.active)
      const monthly = items.filter(x => x.r.active && x.r.txn_type === 'expense')
        .reduce((s, x) => s + F.toCents(x.r.amount), 0)
      html += '<div class="card" style="box-shadow:none;background:var(--brand-soft)">' +
        '<div class="small muted">在用的周期支出合计</div>' +
        '<div class="num" style="font-size:24px;font-weight:800">¥' + F.yuan(monthly) + '</div>' +
        '<div class="tiny muted">按月计；按「下次到期」排序，到期后打开应用会自动补记</div></div>' +
        group('已到期未补记', late) + group('未来 7 天', soon) +
        group('8–30 天', month) + group('更远 / 已暂停', rest)
    }
    openSheet(html)
    $('#recClose').addEventListener('click', closeSheet)

    const byId = id => rules.find(x => x.id === Number(id))
    $$('#sheet [data-post]').forEach(b => {
      b.addEventListener('click', async () => {
        const it = items.find(x => x.r.id === Number(b.getAttribute('data-post')))
        if (!it || !it.due) return
        const r = it.r
        b.disabled = true
        try {
          const d = new Date(it.due + 'T12:00:00')
          await S.addTransaction({
            txn_type: r.txn_type, amount: Number(r.amount), occurred_at: F.iso(d),
            account_id: r.account_id, to_account_id: r.to_account_id, category_id: r.category_id,
            note: r.note || '', tags: (Array.isArray(r.tags) ? r.tags.slice() : []).concat('auto'),
            reimbursable: !!r.reimbursable, book_id: r.book_id,
          })
          await S.updateRecurring(r.id, { last_run_date: it.due })
          toast('已补记 ' + it.due.slice(5) + ' 这一期')
          await openRecurringManager()
          window.App.refresh()
        } catch (e) { toast('补记失败：' + (e.message || '请重试')); b.disabled = false }
      })
    })
    $$('#sheet [data-skip]').forEach(b => {
      b.addEventListener('click', async () => {
        const it = items.find(x => x.r.id === Number(b.getAttribute('data-skip')))
        if (!it || !it.due) return
        if (!await window.UI.confirm('跳过 ' + it.due.slice(5) + ' 这一期？之后仍按周期继续。')) return
        b.disabled = true
        try {
          await S.updateRecurring(it.r.id, { last_run_date: it.due })
          toast('已跳过这一期')
          await openRecurringManager()
        } catch (e) { toast('操作失败'); b.disabled = false }
      })
    })
    $$('#sheet [data-toggle]').forEach(b => {
      b.addEventListener('click', async () => {
        const r = byId(b.getAttribute('data-toggle'))
        if (!r) return
        await S.updateRecurring(r.id, { active: !r.active })
        openRecurringManager()
      })
    })
    $$('#sheet [data-rdel]').forEach(b => {
      b.addEventListener('click', async () => {
        if (!await window.UI.confirm('删除该规则？已生成的账目不受影响')) return
        await S.deleteRecurring(Number(b.getAttribute('data-rdel')))
        openRecurringManager()
      })
    })
  }

  /* ---------- 汇率一键更新 ----------
     评审 3.4-8：汇率原先纯手工维护。这里接三个公开免费端点（都不用注册、不带 key），
     依次尝试，任一成功即用。请求只带币种代码，不带任何账目数据；
     失败时**不动**用户已填的输入框，绝不拿默认值覆盖手填值。 */
  /* 顺序有讲究：er-api 的 v6 免费端点覆盖币种最全（含 TWD），放第一个；
     frankfurter（ECB 数据）没有 TWD 等少数币种，作第二备选；
     v4 端点是同一家的旧版，兜底。 */
  const FX_ENDPOINTS = [
    { url: 'https://open.er-api.com/v6/latest/CNY', src: 'exchangerate-api' },
    { url: 'https://api.frankfurter.app/latest?from=CNY', src: 'frankfurter' },
    { url: 'https://api.exchangerate-api.com/v4/latest/CNY', src: 'exchangerate-api' },
  ]
  const FX_AT_KEY = 'ledger10_fx_at'

  function fxLastAt() {
    try {
      const o = JSON.parse(localStorage.getItem(FX_AT_KEY) || 'null')
      if (!o || !o.at) return ''
      const d = new Date(o.at)
      const p = n => (n < 10 ? '0' : '') + n
      return p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes())
    } catch (e) { return '' }
  }

  async function fetchFxRates() {
    let lastErr = null
    for (const ep of FX_ENDPOINTS) {
      try {
        /* 8 秒超时：端点挂住时不能让按钮一直转 */
        let ctl = null, timer = null
        if (typeof AbortController === 'function') {
          ctl = new AbortController()
          timer = setTimeout(() => { try { ctl.abort() } catch (e) { /* 忽略 */ } }, 8000)
        }
        const r = await fetch(ep.url, ctl ? { signal: ctl.signal } : undefined)
        if (timer) clearTimeout(timer)
        if (!r || !r.ok) throw new Error('HTTP ' + (r && r.status))
        const j = await r.json()
        const rates = j && j.rates
        /* frankfurter 不含 CNY 自身；er-api 的 rates 里 CNY 恒为 1，都无所谓 */
        if (!rates || typeof rates !== 'object') throw new Error('返回格式不对')
        return { rates, src: ep.src }
      } catch (e) { lastErr = e }
    }
    throw lastErr || new Error('汇率接口都没连上')
  }

  function openFxSettings() {
    const base = F.baseCurrency()
    const rates = F.fxRates()
    const rows = F.CURRENCIES.filter(c => c.code !== 'CNY').map(c =>
      '<div class="row" style="gap:10px;margin-bottom:8px;align-items:center">' +
      '<span class="grow small">' + c.code + ' <span class="muted">' + esc(c.name) + '</span></span>' +
      '<input class="input num" style="width:112px;flex:none;text-align:right" type="number" step="0.0001" min="0" ' +
      'data-fx="' + c.code + '" value="' + (rates[c.code] != null ? rates[c.code] : '') + '">' +
      '<span class="tiny muted" style="flex:none">CNY</span></div>').join('')
    const at = fxLastAt()

    openSheet(
      '<div class="sheet-head"><span class="sheet-title">汇率设置</span><button id="fxClose" class="btn sm line">关闭</button></div>' +
      '<div class="card">' +
      '<div class="field" style="margin:0"><label>基准币种</label>' +
      '<select id="fxBase" class="select">' +
      F.CURRENCIES.map(c => '<option value="' + c.code + '"' + (c.code === base ? ' selected' : '') + '>' +
        c.code + ' · ' + c.name + '</option>').join('') +
      '</select></div>' +
      '<div class="small muted" style="margin-top:8px">所有账户的余额与净资产都会折算成基准币种显示。</div>' +
      '</div>' +
      '<div class="card"><div class="between" style="margin-bottom:8px"><b>汇率</b>' +
      '<span class="tiny muted">1 单位外币 = ? 人民币</span></div>' +
      rows +
      '<div class="small muted" style="margin-top:4px">留空或填 0 表示恢复默认值。汇率只存在本机，不会上传。</div></div>' +
      '<button class="btn line block" id="fxFetch">一键更新汇率' + (at ? '（上次 ' + at + '）' : '') + '</button>' +
      '<div class="small muted" id="fxTip" style="margin:6px 0 10px">从公开汇率接口拉取当日中间价，只填不保存；检查后点下面「保存汇率」生效。请求只带币种代码，不带任何账目数据。</div>' +
      '<button class="btn block" id="fxSave">保存汇率</button>' +
      '<button class="btn line block" id="fxReset" style="margin-top:8px">恢复默认汇率</button>' +
      '<div class="hint">汇率只存在本机，不会上传。设置后，外币账户的余额、净资产趋势、收支与分类统计都会折算成基准币种后再汇总；账户列表里仍显示原币种金额。</div>'
    )
    $('#fxClose').addEventListener('click', closeSheet)
    $('#fxFetch').addEventListener('click', async () => {
      const btn = $('#fxFetch')
      const tip = $('#fxTip')
      if (!btn || btn.disabled) return
      btn.disabled = true
      const label = btn.textContent
      btn.textContent = '正在获取…'
      if (tip) tip.textContent = '正在连接公开汇率接口…'
      try {
        const { rates: live, src } = await fetchFxRates()
        /* 接口给的是「1 人民币 = ? 外币」，界面要的是「1 外币 = ? 人民币」，取倒数 */
        let n = 0, miss = []
        $$('#sheet [data-fx]').forEach(inp => {
          const code = inp.getAttribute('data-fx')
          const v = Number(live[code])
          if (isFinite(v) && v > 0) {
            const r = 1 / v
            inp.value = String(Math.round(r * 10000) / 10000)
            n++
          } else miss.push(code)
        })
        try { localStorage.setItem(FX_AT_KEY, JSON.stringify({ at: Date.now(), src: src })) } catch (e) { /* 忽略 */ }
        if (tip) tip.textContent = '已填入 ' + n + ' 个币种（来源：' + src + (miss.length ? '；接口没有 ' + miss.join('、') : '') + '）。检查后点「保存汇率」。'
        toast('已填入 ' + n + ' 个币种汇率')
      } catch (e) {
        const why = (e && e.name === 'AbortError') ? '接口超时' : ((e && e.message) || '网络不可用')
        if (tip) tip.textContent = '更新失败：' + why + '。已保留你填写的数值，可继续手填或稍后重试。'
        toast('汇率更新失败，可继续手填')
      } finally {
        btn.disabled = false
        btn.textContent = label
      }
    })
    $('#fxSave').addEventListener('click', () => {
      F.setBaseCurrency($('#fxBase').value)
      $$('#sheet [data-fx]').forEach(inp => {
        const v = inp.value.trim()
        F.setFxRate(inp.getAttribute('data-fx'), v === '' ? 0 : Number(v))
      })
      closeSheet()
      toast('汇率已保存')
      window.App.renderTab()
    })
    $('#fxReset').addEventListener('click', () => {
      F.resetFxRates()
      closeSheet()
      toast('已恢复默认汇率')
      window.App.renderTab()
    })
  }

  function openUiSettings() {
    const u = window.App.uiSettings()
    const chip = (group, v, label, on) =>
      '<button class="chip' + (on ? ' on' : '') + '" data-ui-' + group + '="' + v + '">' + label + '</button>'
    const homeOn = key => { try { return localStorage.getItem('ledger10_home_' + key) !== 'off' } catch (e) { return true } }
    const homeChip = (key, label) =>
      '<button class="chip' + (homeOn(key) ? ' on' : '') + '" data-home="' + key + '">' + label + (homeOn(key) ? ' · 显示' : ' · 隐藏') + '</button>'
    openSheet(
      '<div class="sheet-head"><span class="sheet-title">界面与配色</span><button id="uiClose" class="btn sm line">关闭</button></div>' +
      '<div class="field"><label>字号大小</label><div class="chips">' +
      chip('scale', 'compact', '小 · 一屏看更多', u.scale === 'compact') +
      chip('scale', 'normal', '标准', u.scale === 'normal') +
      chip('scale', 'large', '大 · 看得更清楚', u.scale === 'large') +
      '</div></div>' +
      '<div class="field"><label>支出 / 收入配色</label><div class="chips">' +
      chip('palette', 'bright', '标准（红出绿进）', u.palette === 'bright') +
      chip('palette', 'colorblind', '色盲友好（蓝出橙进）', u.palette === 'colorblind') +
      '</div><div class="small muted" style="margin-top:6px">标准配色沿用国内习惯：支出红、收入绿。色盲友好模式改用蓝 / 橙，靠明暗而非红绿区分。</div></div>' +
      /* 首页卡片可定制：明细页顶部那两块，不是每个人都要 */
      '<div class="field"><label>首页显示</label><div class="chips">' +
      homeChip('quick', '快捷记账条') +
      homeChip('budget', '预算卡') +
      '</div><div class="small muted" style="margin-top:6px">关掉后明细页更清爽，功能入口在「记一笔」和统计页里都还在。</div></div>' +
      '<div class="hint">设置只影响本机显示，不会改动任何账目数据</div>'
    )
    const c = $('#uiClose')
    if (c) c.addEventListener('click', closeSheet)
    $$('#sheet [data-ui-scale]').forEach(b => b.addEventListener('click', () => {
      window.App.setUiSettings({ scale: b.getAttribute('data-ui-scale') })
      openUiSettings()
    }))
    $$('#sheet [data-ui-palette]').forEach(b => b.addEventListener('click', () => {
      window.App.setUiSettings({ palette: b.getAttribute('data-ui-palette') })
      openUiSettings()
    }))
    $$('#sheet [data-home]').forEach(b => b.addEventListener('click', () => {
      const key = 'ledger10_home_' + b.getAttribute('data-home')
      try {
        if (homeOn(b.getAttribute('data-home'))) localStorage.setItem(key, 'off')
        else localStorage.removeItem(key)
      } catch (e) { /* 忽略 */ }
      openUiSettings()
      window.App.refresh()
    }))
  }
  function openBookSheet() {
    const ic = window.ic || function () { return '' }
    const books = S.books()
    const active = S.activeBookId()
    let html = '<div class="sheet-head"><span class="sheet-title">账本管理</span><button id="bkClose" class="btn sm line">关闭</button></div>'
    html += '<div class="list-item" data-book="" style="cursor:pointer">' +
      '<div class="ico">' + ic('globe') + '</div><div class="grow"><div>全部账本</div><div class="small muted">合并查看所有账目</div></div>' +
      (active == null ? '<span style="color:var(--brand)">' + ic('check') + '</span>' : '') + '</div>'
    html += books.map(b =>
      '<div class="list-item" data-book="' + b.id + '" style="cursor:pointer">' +
      '<div class="ico">' + esc(b.icon || '📒') + '</div><div class="grow"><div>' + esc(b.name) + '</div></div>' +
      (active === b.id ? '<span style="color:var(--brand)">' + ic('check') + '</span>' : '') +
      (books.length > 1 ? '<button class="btn sm danger" data-bkdel="' + b.id + '" style="margin-left:6px">删</button>' : '') +
      '</div>').join('')
    html += '<div class="field" style="margin-top:10px"><label>新建账本（如：旅行、装修、恋爱）</label>' +
      '<div class="row"><input id="bkIcon" class="input" style="width:60px;flex:none" value="📒" maxlength="4">' +
      '<input id="bkName" class="input grow" placeholder="账本名称" maxlength="12">' +
      '<button class="btn" id="bkAdd" style="flex:none">创建</button></div></div>' +
      '<div class="hint">账户与分类所有账本共用；账目、预算、周期、攒钱目标按账本分开</div>'
    openSheet(html)
    $('#bkClose').addEventListener('click', closeSheet)
    $$('#sheet [data-book]').forEach(el => {
      el.addEventListener('click', async (ev) => {
        if (ev.target && ev.target.getAttribute && ev.target.getAttribute('data-bkdel')) return
        const v = el.getAttribute('data-book')
        S.setActiveBook(v ? Number(v) : null)
        closeSheet()
        window.App.refresh()
      })
    })
    $$('#sheet [data-bkdel]').forEach(b => {
      b.addEventListener('click', async () => {
        const id = Number(b.getAttribute('data-bkdel'))
        if (!await window.UI.confirm('删除该账本？其中的账目/预算/周期会转移到另一个账本，不会丢失')) return
        try {
          await S.deleteBook(id)
          toast('账本已删除，数据已转移')
          openBookSheet()
          window.App.refresh()
        } catch (e) { toast(e.message || '删除失败') }
      })
    })
    $('#bkAdd').addEventListener('click', async () => {
      const name = $('#bkName').value.trim()
      if (!name) { toast('请填写账本名称'); return }
      await S.addBook({ name, icon: $('#bkIcon').value.trim() || '📒', sort_order: S.books().length })
      toast('账本已创建')
      openBookSheet()
    })
  }

  /* ---------- 应用锁（本机 PIN） ---------- */
  function openLockSettings() {
    const ic = window.ic || function () { return '' }
    const cfg = window.App.lockConfig()
    /* 生物识别可用性只看环境，不依赖懒加载模块；不支持时整块降级为说明文字 */
    const bioOk = !!(window.PublicKeyCredential && navigator.credentials &&
      typeof navigator.credentials.create === 'function' && window.isSecureContext !== false)
    if (!cfg.on) {
      openSheet(
        '<div class="sheet-head"><span class="sheet-title">开启应用锁</span><button id="lkClose" class="btn sm line">关闭</button></div>' +
        '<div class="small muted" style="margin-bottom:12px">打开 App 时先输入 4 位 PIN，防止别人随手翻到你的账目。</div>' +
        '<div class="field"><label>设置 4 位 PIN</label><input id="lkPin1" class="input num" type="password" inputmode="numeric" maxlength="4" placeholder="••••" autocomplete="off"></div>' +
        '<div class="field"><label>再输一次</label><input id="lkPin2" class="input num" type="password" inputmode="numeric" maxlength="4" placeholder="••••" autocomplete="off"></div>' +
        '<div class="err" id="lkErr"></div>' +
        '<button class="btn block" id="lkSave">开启应用锁</button>' +
        '<div class="hint">PIN 只保存在这台设备上；忘记时可以清除，账目不会丢</div>'
      )
      $('#lkClose').addEventListener('click', closeSheet)
      $('#lkSave').addEventListener('click', async () => {
        const a = ($('#lkPin1').value || '').trim()
        const b = ($('#lkPin2').value || '').trim()
        const err = $('#lkErr')
        if (!/^\d{4}$/.test(a)) { err.textContent = 'PIN 需要是 4 位数字'; return }
        if (a !== b) { err.textContent = '两次输入不一致'; return }
        try { await window.App.enableLock(a) } catch (e) { err.textContent = (e && e.message) || '开启失败，请重试'; return }
        closeSheet()
        toast('应用锁已开启')
        window.App.renderTab()
      })
      return
    }

    openSheet(
      '<div class="sheet-head"><span class="sheet-title">应用锁</span><button id="lkClose" class="btn sm line">关闭</button></div>' +
      '<div class="card" style="background:var(--brand-soft);box-shadow:none">' +
      '<div class="between"><b>' + ic('lock') + ' 应用锁已开启</b><span class="small muted">' +
      (cfg.bio ? '指纹/面容或 PIN' : '打开时需输入 PIN') + '</span></div></div>' +
      '<div class="divider">修改 PIN</div>' +
      '<div class="field"><label>当前 PIN</label><input id="lkOld" class="input num" type="password" inputmode="numeric" maxlength="4" placeholder="••••" autocomplete="off"></div>' +
      '<div class="field"><label>新 PIN</label><input id="lkPin1" class="input num" type="password" inputmode="numeric" maxlength="4" placeholder="••••" autocomplete="off"></div>' +
      '<div class="field"><label>再输一次</label><input id="lkPin2" class="input num" type="password" inputmode="numeric" maxlength="4" placeholder="••••" autocomplete="off"></div>' +
      '<div class="err" id="lkErr"></div>' +
      '<button class="btn block" id="lkSave">保存新 PIN</button>' +
      '<div class="divider">指纹 / 面容解锁</div>' +
      (cfg.bio
        ? '<div class="card" style="box-shadow:none"><div class="small">' + ic('check') + ' 已录入' +
          (cfg.bioAt ? ' · ' + F.isoDay(new Date(cfg.bioAt).toISOString()) : '') +
          '</div><div class="tiny muted" style="margin-top:4px">私钥在系统安全芯片里，应用只存一个凭据编号</div></div>' +
          '<button class="btn line block" id="lkBioOff" style="margin-top:8px">移除指纹 / 面容</button>'
        : bioOk
          ? '<div class="small muted" style="margin-bottom:8px">用系统的指纹或面容代替输 PIN，更快；PIN 仍作为后备。</div>' +
            '<button class="btn line block" id="lkBioOn">录入指纹 / 面容</button>'
          : '<div class="small muted">当前环境不支持指纹/面容解锁（需要 HTTPS 或 localhost），继续用 PIN 就好。</div>') +
      '<button class="btn ghost block" id="lkOff" style="margin-top:8px">关闭应用锁</button>' +
      '<div class="hint">PIN 用 PBKDF2 慢哈希存在本机，连续输错会逐步延长等待时间</div>'
    )
    $('#lkClose').addEventListener('click', closeSheet)
    $('#lkSave').addEventListener('click', async () => {
      const err = $('#lkErr')
      const oldPin = ($('#lkOld').value || '').trim()
      const a = ($('#lkPin1').value || '').trim()
      const b = ($('#lkPin2').value || '').trim()
      const wait = window.App.lockWaitMs ? window.App.lockWaitMs() : 0
      if (wait > 0) { err.textContent = '错误次数过多，请等 ' + Math.ceil(wait / 1000) + ' 秒后再试'; return }
      if (!await window.App.verifyPin(oldPin)) { err.textContent = '当前 PIN 不正确'; return }
      if (!/^\d{4}$/.test(a)) { err.textContent = '新 PIN 需要是 4 位数字'; return }
      if (a !== b) { err.textContent = '两次输入不一致'; return }
      try { await window.App.enableLock(a) } catch (e) { err.textContent = (e && e.message) || '保存失败，请重试'; return }
      closeSheet()
      toast('PIN 已更新')
    })
    const bioOn = $('#lkBioOn')
    if (bioOn) bioOn.addEventListener('click', async () => {
      const err = $('#lkErr')
      bioOn.disabled = true
      try {
        const m = await window.Lazy.need('lock')
        if (!m || !m.bioRegister) throw new Error('应用锁模块未加载，请刷新后重试')
        await m.bioRegister('拾光记账')
        toast('已录入，下次打开可以用指纹/面容解锁')
        openLockSettings()
      } catch (e) {
        bioOn.disabled = false
        if (err) err.textContent = (e && e.message) || '录入失败，请重试'
      }
    })
    const bioOff = $('#lkBioOff')
    if (bioOff) bioOff.addEventListener('click', async () => {
      if (!await window.UI.confirm('移除指纹/面容解锁？之后仍可用 PIN 打开。')) return
      const m = await window.Lazy.need('lock')
      if (m && m.bioRemove) m.bioRemove()
      toast('已移除指纹/面容解锁')
      openLockSettings()
    })
    $('#lkOff').addEventListener('click', async () => {
      if (!await window.UI.confirm('关闭应用锁？之后打开 App 不再需要 PIN。')) return
      window.App.disableLock()
      closeSheet()
      toast('应用锁已关闭')
      window.App.renderTab()
    })
  }

  /* ---------- 外观（深色模式） ---------- */
  function openThemeSettings() {
    const ic = window.ic || function () { return '' }
    const cur = window.App.themeMode()
    const opts = [['auto', '' + ic('sun') + ' 跟随系统'], ['light', '' + ic('sun') + ' 浅色'], ['dark', '' + ic('moon') + ' 深色']]
    const chip = (v, l) =>
      '<button class="chip" data-theme-v="' + v + '" style="' +
      (v === cur ? 'background:var(--brand);color:#fff;border-color:var(--brand);font-weight:600' : '') +
      ';text-align:left;padding:13px 15px;font-size:15px;width:100%">' + l + '</button>'
    openSheet(
      '<div class="sheet-head"><div class="sheet-title">外观</div>' +
      '<button class="period-btn" id="sheetClose">' + ic('close') + '</button></div>' +
      '<div class="row" style="margin-bottom:4px"><div class="grow small muted">深色模式让夜间记账更护眼，选择「跟随系统」会自动随手机设置切换</div></div>' +
      '<div style="display:flex;flex-direction:column;gap:10px;margin-top:10px">' +
      opts.map(o => chip(o[0], o[1])).join('') + '</div>'
    )
    const c = $('#sheetClose')
    if (c) c.addEventListener('click', closeSheet)
    $$('#sheet [data-theme-v]').forEach(b => b.addEventListener('click', async () => {
      window.App.setThemeMode(b.getAttribute('data-theme-v'))
      closeSheet()
      toast('外观已更新')
      window.App.renderTab()
    }))
  }

  /* 近 N 个月的支出账目（分页读完）。只读，供订阅识别用。
     识别要「看历史」，所以必须拿全量而不是首页那 200 条。 */
  async function recentExpenses(months) {
    const now = new Date()
    const from = F.iso(new Date(now.getFullYear(), now.getMonth() - (months || 15), 1))
    const to = F.iso(new Date(now.getFullYear(), now.getMonth() + 1, 1))
    const rows = []
    let offset = 0
    for (let guard = 0; guard < 40; guard++) {
      const res = await S.listTransactions({ from: from, to: to, limit: 1000, offset: offset })
      if (!res || !Array.isArray(res.rows)) break
      for (let i = 0; i < res.rows.length; i++) rows.push(res.rows[i])
      offset += res.rows.length
      if (!res.rows.length) break
      if (Number.isFinite(res.total) ? offset >= res.total : res.rows.length < 1000) break
    }
    return rows
  }

  /* 已经设过周期记账的，不再重复建议（同商户名 + 金额相近） */
  function coveredByRule(c, rules, mod) {
    return rules.some(r => {
      if (r.txn_type !== 'expense') return false
      if (mod.keyOf(mod.merchantOf(r.note || '')) !== c.nameKey) return false
      const cents = F.toCents(r.amount)
      return Math.abs(cents - c.cents) <= Math.max(1, Math.round(c.cents * 0.03))
    })
  }

  function candidateCard(c, ic) {
    const notes = []
    if (c.stale) notes.push('最后扣款 ' + c.lastDay + '，之后两个周期都没再扣，可能已取消')
    if (c.priceUp) notes.push('疑似涨价 ¥' + F.yuan(c.priceUp.from) + ' → ¥' + F.yuan(c.priceUp.to))
    else if (c.centsMax > c.centsMin) notes.push('金额有浮动 ¥' + F.yuan(c.centsMin) + '~' + F.yuan(c.centsMax))
    return '<div class="card" style="padding:10px 12px">' +
      '<div class="between">' +
      '<div style="min-width:0"><div class="small ellipsis"><b>' + esc(c.name) + '</b></div>' +
      '<div class="tiny muted">' + c.cycleLabel + ' · 已扣 ' + c.count + ' 次 · 下次约 ' + c.nextDay + '</div></div>' +
      '<div style="text-align:right;flex:none"><div class="num" style="font-weight:700">¥' + F.yuan(c.cents) + '</div>' +
      '<div class="tiny muted">月均 ¥' + F.yuan(c.monthlyCost) + '</div></div></div>' +
      (notes.length ? '<div class="tiny" style="color:var(--warn);margin-top:6px">' + esc(notes.join('；')) + '</div>' : '') +
      '<div class="row" style="gap:8px;margin-top:8px">' +
      '<button class="btn sm grow" data-subadd="' + esc(c.key) + '">设为周期记账</button>' +
      '<button class="btn sm line" data-subign="' + esc(c.key) + '">不是订阅</button></div></div>'
  }

  /* 识别区块：先出占位，再异步填。识别要翻 15 个月账目，不能挡着面板打开。
     fixedTotal 是「已设周期记账」的月均合计，用来决定顶部大数字报哪个。 */
  async function fillSubscriptions(fixedTotal) {
    const fixed = Number(fixedTotal) || 0
    const ic = window.ic || function () { return '' }
    let mod = null
    let list = []
    try {
      mod = await window.Lazy.need('subscribe')
      if (!mod || !mod.detect) throw new Error('订阅识别模块没加载成功，请刷新后重试')
      const rows = await recentExpenses(15)
      const ign = mod.ignored()
      const rules = (await S.listRecurring()).filter(r => r.active)
      list = mod.detect(rows, {}).filter(c => ign.indexOf(c.key) < 0 && !coveredByRule(c, rules, mod))
    } catch (e) {
      const errBox = $('#subFound')
      if (errBox) errBox.innerHTML = '<div class="card"><div class="small muted">自动识别没跑起来：' + esc(e.message || '请刷新重试') + '</div></div>'
      return
    }
    const byKey = {}
    list.forEach(c => { byKey[c.key] = c })
    const box = () => $('#subFound')

    function render() {
      const el = box()
      if (!el) return
      const total = mod.monthlyTotal(list)
      /* 顶部大数字跟着「眼前最有用的那个数」走：
         设过规则就报规则合计；一条都没设但识别到了，就报识别合计，
         免得订阅页顶着一个 ¥0.00、下面却列着一堆扣款。 */
      const shown = fixed > 0 ? fixed : total
      const lbl = $('#subTotalLabel'), big = $('#subTotal'), sub2 = $('#subTotalSub'), hint = $('#subFoundHint')
      if (lbl) lbl.textContent = fixed > 0 ? '已设周期记账 · 每月合计' : (total > 0 ? '自动识别 · 每月约' : '已设周期记账 · 每月合计')
      if (big) big.textContent = '¥' + F.yuan(shown)
      if (sub2) sub2.textContent = '每年约 ¥' + F.yuan(shown * 12)
      if (hint) {
        hint.textContent = fixed > 0
          ? (total > 0 ? '另有 ' + list.length + ' 项疑似固定扣款，约 ¥' + F.yuan(total) + '/月' : '没发现其他重复扣款')
          : (total > 0 ? '点「设为周期记账」后，这里变成固定支出并自动补记' : '还没发现重复扣款')
      }
      el.innerHTML = '<div class="between" style="margin:4px 0 8px"><b>自动识别</b>' +
        '<span class="tiny muted">' + (list.length ? '约 ¥' + F.yuan(total) + '/月' : '') + '</span></div>' +
        (list.length
          ? list.map(c => candidateCard(c, ic)).join('')
          : '<div class="card"><div class="small muted">最近 15 个月里没找到重复扣款。' +
            '从微信 / 支付宝账单导入之后，这里会自动列出疑似订阅。</div></div>')
      el.querySelectorAll('[data-subadd]').forEach(btn => {
        btn.addEventListener('click', async () => {
          const c = byKey[btn.getAttribute('data-subadd')]
          if (!c || btn.disabled) return
          btn.disabled = true
          btn.textContent = '保存中…'
          try {
            const accs = S.allAccounts ? S.allAccounts() : []
            await S.addRecurring({
              txn_type: 'expense', amount: c.cents / 100,
              account_id: c.accountId != null ? c.accountId : (accs[0] ? accs[0].id : null),
              to_account_id: null,
              category_id: c.categoryId != null ? c.categoryId : null,
              note: c.name, tags: [], reimbursable: false,
              freq: c.cycle, start_date: c.nextDay, last_run_date: c.lastDay, active: true,
            })
            toast('已加入周期记账，下次扣款 ' + c.nextDay)
            openSubscriptionSheet()
          } catch (err) {
            btn.disabled = false
            btn.textContent = '设为周期记账'
            toast('保存失败：' + (err.message || '请重试'))
          }
        })
      })
      el.querySelectorAll('[data-subign]').forEach(btn => {
        btn.addEventListener('click', () => {
          const key = btn.getAttribute('data-subign')
          if (mod.ignore) mod.ignore(key)
          list = list.filter(c => c.key !== key)
          delete byKey[key]
          render()
          toast('这条以后不再提示')
        })
      })
    }
    render()
  }

  /* 固定支出 · 订阅：把「周期记账」里激活的支出规则按月均成本汇总，
     再把历史账目里识别到的重复扣款列出来 —— 用户没设过规则的订阅也能被看见。
     （v1.16 从 ui.js 搬来；v1.22 加自动识别） */
  async function openSubscriptionSheet() {
    const ic = window.ic || function () { return '' }
    const rules = (await S.listRecurring()).filter(r => r.active && r.txn_type === 'expense')
    const FREQ = FREQ_LABEL
    const monthlyCost = r => {
      const c = F.toCents(r.amount)
      if (r.freq === 'daily') return Math.round(c * 30)
      if (r.freq === 'weekly') return Math.round(c * 4.33)
      if (r.freq === 'yearly') return Math.round(c / 12)
      return c
    }
    const nextDue = r => {
      const last = r.last_run_date ? String(r.last_run_date).slice(0, 10) : null
      const start = String(r.start_date).slice(0, 10)
      const base = last || start
      const d = new Date(+base.slice(0, 4), +base.slice(5, 7) - 1, +base.slice(8, 10))
      if (last) {
        if (r.freq === 'daily') d.setDate(d.getDate() + 1)
        else if (r.freq === 'weekly') d.setDate(d.getDate() + 7)
        else if (r.freq === 'monthly') d.setMonth(d.getMonth() + 1)
        else d.setFullYear(d.getFullYear() + 1)
      }
      return F.dstr(d)
    }
    let total = 0
    rules.forEach(r => { total += monthlyCost(r) })
    const rows = rules.map(r => {
      const name = r.note || (r.category_id ? S.categoryName(r.category_id) : '支出')
      return '<div class="list-item"><div class="ico">' + ic('pin') + '</div>' +
        '<div class="grow"><div>' + esc(name) + '</div>' +
        '<div class="small muted">' + (FREQ[r.freq] || r.freq) + ' · 下次 ' + nextDue(r) + '</div></div>' +
        '<div style="text-align:right"><div class="num" style="font-weight:700">¥' + F.yuan(F.toCents(r.amount)) + '</div>' +
        '<div class="tiny muted">月均 ¥' + F.yuan(monthlyCost(r)) + '</div></div></div>'
    }).join('')
    openSheet(
      '<div class="sheet-head"><span class="sheet-title">固定支出 · 订阅</span><button id="subClose" class="btn sm line">关闭</button></div>' +
      '<div class="card" style="background:var(--brand-soft);box-shadow:none">' +
      '<div class="small muted" id="subTotalLabel">已设周期记账 · 每月合计</div>' +
      '<div class="sub-total num" id="subTotal">¥' + F.yuan(total) + '</div>' +
      '<div class="small muted" id="subTotalSub" style="margin-top:2px">每年约 ¥' + F.yuan(total * 12) + '</div>' +
      '<div class="small muted" id="subFoundHint" style="margin-top:4px">正在翻最近 15 个月的账目…</div></div>' +
      '<div id="subFound"><div class="small muted" style="padding:10px 2px">正在识别重复扣款…</div></div>' +
      '<div class="divider">已设周期记账</div>' +
      (rows
        ? '<div class="card" style="padding:0">' + rows + '</div>'
        : '<div class="empty" style="padding:20px">还没有设过周期记账<br><span class="small">记一笔时选「周期」就会自动出现在这里</span></div>') +
      '<p class="hint">识别只读本机账目，不上传。同一商户连续扣款、间隔稳定才会列出来；判断错了点「不是订阅」即可。</p>'
    )
    $('#subClose').addEventListener('click', closeSheet)
    fillSubscriptions(total)
  }

  /* JSON 备份 / 恢复：导出整库或从文件恢复。游客走本机 restore（单事务），
     登录走云端合并导入。两条路径都必须先提示「会覆盖/会合并」。 */
  function openBackupSheet() {
    const isGuest = window.DB.mode === 'guest'
    openSheet(
      '<div class="sheet-head"><span class="sheet-title">JSON 备份 / 恢复</span><button id="bakClose" class="btn sm line">关闭</button></div>' +
      '<div class="small muted" style="margin-bottom:12px">' +
      (isGuest ? '游客数据只存在本机，建议定期备份。备份文件含账目、图片、账本、预算、目标全部数据。'
               : '此备份包含账目、账户、分类、账本、预算、周期规则和目标，不包含云端图片凭证。请另行保存重要凭证原图。') + '</div>' +
      '<button class="btn block" id="bakExport">导出备份文件</button>' +
      '<div class="divider">恢复</div>' +
      '<input type="file" id="bakFile" accept=".json,application/json" class="hidden">' +
      '<button class="btn line block" id="bakImport">选择备份文件并恢复</button>' +
      '<div class="err" id="bakErr"></div>' +
      '<div class="hint">' + (isGuest ? '恢复会覆盖本机现有游客数据' : '恢复会把备份内容合并进云端账号') + '，建议先导出一份当前数据</div>'
    )
    $('#bakClose').addEventListener('click', closeSheet)
    $('#bakExport').addEventListener('click', async () => {
      try {
        let payload
        if (isGuest) {
          payload = await window.GuestStore.backup()
        } else {
          const dump = {
            accounts: S.allAccounts(),
            categories: S.state.categories,
            transactions: (await S.listTransactions({ limit: 100000, ignoreBook: true })).rows,
            attachments: [],
            budgets: S.state.budgets,
            recurring: (await S.listRecurring()),
            books: S.books(),
            goals: S.state.goals,
          }
          payload = { app: 'ledger10', version: 2, exportedAt: F.iso(new Date()), data: dump }
        }
        const blob = new Blob([JSON.stringify(payload)], { type: 'application/json' })
        const a = document.createElement('a')
        a.href = URL.createObjectURL(blob)
        a.download = '拾光记账-备份-' + F.dstr(new Date()) + '.json'
        a.click()
        setTimeout(() => URL.revokeObjectURL(a.href), 3000)
        /* JSON 备份也是备份：把时间记到 js/vault.js 管的那一份里，
           首页的备份提醒和「我的」页状态卡都读它。以前这里只写了
           ledger10_bk1，那条从来不被人读，等于备份完还是被天天催。 */
        try {
          window.Lazy.need('vault').then(v => { if (v && v.markBackup) v.markBackup('json', {}) }).catch(() => {})
          localStorage.setItem('ledger10_bk1', F.iso(new Date()))
        } catch (e) { /* 忽略 */ }
        toast('已发起备份下载，请确认文件已保存')
      } catch (e) { $('#bakErr').textContent = '导出失败：' + (e.message || '') }
    })
    $('#bakImport').addEventListener('click', () => $('#bakFile').click())
    $('#bakFile').addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0]
      if (!file) return
      try {
        const text = await file.text()
        const payload = JSON.parse(text)
        if (isGuest) {
          if (!await window.UI.confirm('恢复会覆盖本机现有游客数据，确定继续？')) return
          const r = await window.GuestStore.restore(payload)
          await S.useGuest()
          toast('已恢复 ' + r.txns + ' 笔账目')
        } else {
          if (!await window.UI.confirm('会把备份内容合并进当前云端账号（重复的账户/分类自动跳过），确定继续？')) return
          const data = payload && payload.data ? payload.data : payload
          /* 把备份的导出时间带进去：导入日志与 `_op` 标记要按「来源」隔离，
             否则游客迁移与备份导入会共用一套本机 id 空间而互相顶掉 */
          if (data && !data.exportedAt && payload && payload.exportedAt) data.exportedAt = payload.exportedAt
          const r = await window.DB.importDumpToCloud(data, m => toast(m))
          toast('已导入 ' + r.txns + ' 笔账目')
        }
        closeSheet()
        window.App.refresh()
      } catch (err) {
        $('#bakErr').textContent = '恢复失败：' + (err.message || '文件格式不正确')
      }
    })
  }

  /* 每日记账提醒：只存本机 localStorage，不改表结构 */
  function openReminderSettings() {
    let cfg = { on: false, time: '21:30' }
    try { cfg = Object.assign(cfg, JSON.parse(localStorage.getItem('ledger10_reminder') || '{}')) } catch (e) { /* 忽略 */ }
    openSheet(
      '<div class="sheet-head"><span class="sheet-title">每日记账提醒</span><button id="rmClose" class="btn sm line">关闭</button></div>' +
      '<div class="small muted" style="margin-bottom:12px">到点后如果今天还没记账，打开应用时会看到醒目提醒。</div>' +
      '<div class="field"><label>开关</label><div class="chips" id="rmOnChips">' +
      '<button class="chip' + (cfg.on ? ' on' : '') + '" data-rmon="1">开启</button>' +
      '<button class="chip' + (!cfg.on ? ' on' : '') + '" data-rmon="0">关闭</button></div></div>' +
      '<div class="field"><label>提醒时间</label><input id="rmTime" class="input" type="time" value="' + esc(cfg.time) + '"></div>' +
      '<button class="btn block" id="rmSave">保存</button>'
    )
    let on = cfg.on
    $$('#rmOnChips .chip').forEach(b => {
      b.addEventListener('click', () => {
        $$('#rmOnChips .chip').forEach(x => x.classList.remove('on'))
        b.classList.add('on')
        on = b.getAttribute('data-rmon') === '1'
      })
    })
    $('#rmClose').addEventListener('click', closeSheet)
    $('#rmSave').addEventListener('click', () => {
      try {
        localStorage.setItem('ledger10_reminder', JSON.stringify({ on, time: $('#rmTime').value || '21:30' }))
        localStorage.removeItem('ledger10_remind_dismiss')
      } catch (e) { /* 忽略 */ }
      closeSheet()
      toast('提醒设置已保存')
      window.App.refresh()
    })
  }

  window.Manage = {
    openBackupSheet: openBackupSheet,
    openReminderSettings: openReminderSettings,
    openCategoryManager: openCategoryManager,
    openLockSettings: openLockSettings,
    openBookSheet: openBookSheet,
    openThemeSettings: openThemeSettings,
    openAccountManager: openAccountManager,
    openTrash: openTrash,
    openRecurringManager: openRecurringManager,
    openFxSettings: openFxSettings,
    openUiSettings: openUiSettings,
    openSubscriptionSheet: openSubscriptionSheet,
  }
})()
