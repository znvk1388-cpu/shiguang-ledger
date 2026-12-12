/* 界面渲染层 */
window.UI = (function () {
  const F = window.Fmt
  const S = window.DB

  /* 图表模块按需加载：只在「统计 / 资产」tab 与月度报表里用到，
     不在首屏渲染路径上。首屏 gzip 预算很紧，把它从关键路径摘下来；
     它已加入 Service Worker 预缓存，点开统计几乎无等待。 */
  function charts() {
    return window.Lazy.need('charts').then(function (m) {
      if (!m) throw new Error('图表模块加载失败，请检查网络后重试')
      return m
    })
  }

  function $(sel, root) { return (root || document).querySelector(sel) }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)) }
  function esc(s) { return F.escapeHtml(s) }

  /* ---------- 图标（全站唯一一套 SVG，见 assets/icons.svg） ----------
     v1.11.0 之前界面里 emoji 与 SVG 混用（tabbar 是 icons.svg，内容区是 ' + ic('receipt') + '' + ic('chart-bar') + '' + ic('heart') + '…），
     同一操作系统上字形还各不相同。现在所有「功能性图标」都走这里：
        ic('receipt')        → 22px 描边图标（默认）
        ic('receipt', 20)    → 20px
     颜色继承 currentColor，深浅主题自动反色，不需要为深色模式再写一套。
     ' + ic('alert') + ' 分类 / 账户 / 攒钱目标 的 emoji 属于「用户数据里的头像」（存在 icon 字段），
        保持原样——那是用户对自己分类的识别符号，不是界面图标。 */
  function ic(name, size) {
    const s = size === 20 ? ' s20' : size === 24 ? ' s24' : ''
    return '<svg class="sg-icon' + s + '" aria-hidden="true"><use href="assets/icons.svg#' + name + '"></use></svg>'
  }
  /* 关键词高亮（P1-4）：搜索结果里把命中的字标出来，用户才知道为什么这条会出来 */
  function hl(text) {
    const kw = ((window.App && window.App.state && window.App.state.filters && window.App.state.filters.keyword) || '').trim()
    const str = String(text == null ? '' : text)
    if (!kw) return esc(str)
    const low = str.toLowerCase()
    const k = kw.toLowerCase()
    let i = low.indexOf(k)
    if (i < 0) return esc(str)
    let out = ''
    let pos = 0
    while (i >= 0) {
      out += esc(str.slice(pos, i)) + '<mark>' + esc(str.slice(i, i + kw.length)) + '</mark>'
      pos = i + kw.length
      i = low.indexOf(k, pos)
    }
    return out + esc(str.slice(pos))
  }

  /* ---------- 通用组件 ---------- */
  let toastTimer = null
  /* 3.4-2：toast 原是单例，连发两条时前一条直接被顶掉、用户来不及看。
     规则：同一条不重复排；正在展示时新消息**立刻抢台**（关键反馈不能被
     informational 提示压住两秒多，_measure-editor 的硬线），被顶掉的那条还回
     队列最前，等新消息展示完再补上，一条都不丢。队列上限 3 条，超出丢最旧的。
     ⚠️ 图标不能拼进 textContent —— ic() 返回 SVG 字符串，塞进去会原样显示标签文本。 */
  const toastQueue = []
  let toastBusy = false
  let toastShown = null
  function toastShow(m) {
    const el = $('#toast')
    if (!el) { toastBusy = false; toastShown = null; return }
    toastShown = m
    el.textContent = m
    el.classList.add('on')
    clearTimeout(toastTimer)
    toastTimer = setTimeout(() => {
      el.classList.remove('on')
      setTimeout(toastStep, 200)      /* 等淡出再取下一条，避免两条糊在一起 */
    }, 2200)
  }
  function toastStep() {
    const m = toastQueue.shift()
    if (m === undefined) { toastBusy = false; toastShown = null; return }
    toastShow(m)
  }
  function toast(msg) {
    const text = String(msg)
    if (toastShown === text) return
    if (toastBusy) {
      /* 抢台：被顶掉的还回队列最前，新消息立刻上屏 */
      if (toastShown !== null && toastQueue.indexOf(toastShown) < 0) toastQueue.unshift(toastShown)
      toastQueue.unshift(text)
      if (toastQueue.length > 3) toastQueue.length = 3
      toastBusy = true
      toastShow(toastQueue.shift())
      return
    }
    if (toastQueue.indexOf(text) < 0) toastQueue.push(text)
    if (toastQueue.length > 3) toastQueue.shift()
    toastBusy = true
    toastStep()
  }

  /* ---------- 应用内确认 / 输入框 ----------
     原生 confirm / prompt 在深色模式下是一块刺眼的白板，长文案还会被浏览器截断，
     而且会阻塞整个页面。这里换成一层覆盖在弹层之上的小对话框：
     `if (!await UI.confirm('确定删除？', '删除')) return` / `await UI.askText('起个名字', 默认值)`。
     ⚠️ 不替换弹层内容 —— 很多确认发生在面板里，换掉就等于把面板弄丢了。 */
  let dlgEl = null
  function dialog(o) {
    return new Promise(resolve => {
      if (!dlgEl) {
        dlgEl = document.createElement('div')
        dlgEl.className = 'dlg'
        dlgEl.setAttribute('role', 'dialog')
        dlgEl.setAttribute('aria-modal', 'true')
        document.body.appendChild(dlgEl)
      }
      const opt = o || {}
      dlgEl.innerHTML = '<div class="dlg-card">' +
        (opt.title ? '<div class="dlg-title">' + esc(opt.title) + '</div>' : '') +
        '<div class="dlg-body">' + esc(opt.text || '').replace(/\n/g, '<br>') + '</div>' +
        (opt.input ? '<input id="dlgInput" class="dlg-input" type="text" value="' + esc(opt.value || '') + '">' : '') +
        '<div class="dlg-foot">' +
        '<button class="btn line" id="dlgNo">' + esc(opt.cancelText || '取消') + '</button>' +
        '<button class="btn" id="dlgYes">' + esc(opt.okText || '确定') + '</button></div></div>'
      dlgEl.classList.add('on')
      /* 焦点圈 + 归还：进入时记住触发元素，Tab 锁在小对话框内，关闭后归还焦点 */
      const opener = document.activeElement
      const inp = document.getElementById('dlgInput')
      const finish = v => {
        dlgEl.classList.remove('on')
        dlgEl.innerHTML = ''
        document.removeEventListener('keydown', onKey, true)
        if (opener && opener.isConnected) { try { opener.focus({ preventScroll: true }) } catch (e) { opener.focus() } }
        resolve(v)
      }
      const onKey = e => {
        if (e.key === 'Escape') { e.stopPropagation(); finish(opt.input ? null : false) }
        else if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); finish(opt.input ? (inp ? inp.value.trim() : '') : true) }
        else if (e.key === 'Tab') {
          /* 两个按钮（或输入框+按钮）之间循环，Tab 不逃出对话框 */
          const focusables = [inp, document.getElementById('dlgNo'), document.getElementById('dlgYes')].filter(Boolean)
          const i = focusables.indexOf(document.activeElement)
          e.preventDefault()
          const next = e.shiftKey ? (i <= 0 ? focusables.length - 1 : i - 1) : (i === focusables.length - 1 || i < 0 ? 0 : i + 1)
          focusables[next].focus()
        }
      }
      document.addEventListener('keydown', onKey, true)
      document.getElementById('dlgNo').addEventListener('click', () => finish(opt.input ? null : false))
      document.getElementById('dlgYes').addEventListener('click', () => finish(opt.input ? (inp ? inp.value.trim() : '') : true))
      if (inp) { inp.focus(); inp.select() } else { const y = document.getElementById('dlgYes'); if (y) y.focus() }
    })
  }
  function confirmBox(text, okText, title) {
    return dialog({ text: text, okText: okText || '确定', title: title }).then(v => v === true)
  }
  /* 按钮防重：异步操作期间禁用按钮，结束（含失败）恢复 —— 与编辑器 editorSaving 同一思路，
     防连点重复写库（存钱/建账户/保存额度等）。fn 抛错会继续向上抛，由调用处决定提示。 */
  async function guardBtn(btn, fn) {
    if (!btn || btn.disabled) return undefined
    btn.disabled = true
    try { return await fn() } finally { btn.disabled = false }
  }
  function askText(text, def, okText) {
    return dialog({ text: text, input: true, value: def == null ? '' : String(def), okText: okText || '确定' }).then(v => v == null ? null : v)
  }

  /* Tab 切换的「有反应」提示：弱网下 renderHome/renderStats 要等查询回来，
     期间界面一点变化都没有，用户会以为点空了。这里给内容区一个很轻的呼吸效果
     —— 不改布局、不闪白块，200ms 内渲染完就什么都不发生。 */
  let skelTimer = null
  function tabSkeleton(on) {
    const c = $('#content')
    if (!c) return
    clearTimeout(skelTimer)
    if (!on) { c.classList.remove('skel'); return }
    skelTimer = setTimeout(() => { c.classList.add('skel') }, 200)
  }

  let sheetReturnFocus = null
  let sheetOpen = false
  let sheetVersion = 0
  let sheetFrame = null
  let guardBusy = false
  /* 触感反馈（细节 v1.27.2）：Android 上保存 / 删除成功震一下，加强「已生效」的确认感。
     iOS / 桌面没有 navigator.vibrate，静默跳过。 */
  function buzz(ms) {
    try { if (navigator.vibrate) navigator.vibrate(ms || 15) } catch (e) { /* 忽略 */ }
  }
  /* 返回键接管（细节 v1.27.2）：PWA 里按手机返回键原来会直接退出应用。
     打开弹层时压一条 history 记录，返回键改为「关弹层」。用户主动关闭时
     不回退这条记录（留着无害：被下一次开弹层复用，或被返回键吃掉一次），
     避开「关闭后立刻再开」时 history.back() 弹错条目的竞态。 */
  let histArmed = false
  window.addEventListener('popstate', () => {
    histArmed = false
    if (!sheetOpen) return
    closeSheet()
    /* 被未保存确认拦下（用户选继续编辑）→ 把记录压回去，下次返回键仍只关弹层 */
    if (sheetOpen) { try { history.pushState({ sg: 1 }, ''); histArmed = true } catch (e) { /* 忽略 */ } }
  })
  /* 记账弹窗里有没有「丢了会心疼」的内容（细节 v1.27.2）：
     新建 —— 敲过任何字（含 AI / 模板预填进来的）就算没保存；
     编辑 —— 与打开时的快照逐项比，有变化才算。 */
  function editorDirty() {
    if (!document.getElementById('edSave')) return false
    const g = id => { const el = document.getElementById(id); return el ? String(el.value == null ? '' : el.value).trim() : '' }
    const amt = g('amtInput')
    const note = g('noteInput')
    const tags = g('tagInput')
    if (!draft._editing) {
      return !!(amt || note || tags || draft.freq ||
        (draft.newFiles && draft.newFiles.length) || draft.reimbStatus)
    }
    if (amt !== String(draft._amt0 == null ? '' : draft._amt0).trim()) return true
    if (note !== String(draft._note0 == null ? '' : draft._note0).trim()) return true
    if (tags !== String(draft._tags0 == null ? '' : draft._tags0).trim()) return true
    const tEl = document.getElementById('timeInput')
    if (tEl && tEl.value.trim() !== String(draft._time0 == null ? '' : draft._time0)) return true
    if (draft.type !== draft._type0 || draft.categoryId !== draft._cat0 || draft.accountId !== draft._acc0) return true
    if (draft.type === 'transfer' && draft.toAccountId !== draft._toAcc0) return true
    if (draft.freq) return true
    if (draft.reimbStatus !== draft._reim0) return true
    const re = document.getElementById('reimExpect')
    if (re && re.value.trim() !== draft._expect0) return true
    if ((draft.newFiles && draft.newFiles.length) || (draft.keepAtts || []).length !== draft._atts0) return true
    return false
  }
  function openSheet(html) {
    const sheet = $('#sheet')
    if (editorSaving) return
    if (!sheetOpen) {
      sheetReturnFocus = document.activeElement
      if (!histArmed) { try { history.pushState({ sg: 1 }, ''); histArmed = true } catch (e) { /* 忽略 */ } }
    }
    sheetOpen = true
    sheetVersion++
    cancelAnimationFrame(sheetFrame)
    sheet.removeAttribute('inert')
    sheet.setAttribute('aria-hidden', 'false')
    sheet.innerHTML = html
    const title = $('.sheet-title', sheet)
    sheet.setAttribute('aria-label', title ? title.textContent : '操作面板')
    sheet.scrollTop = 0
    $('#mask').classList.add('on')
    document.body.classList.add('sheet-open')
    sheet.onkeydown = e => {
      if (e.key !== 'Tab') return
      const focusable = $$('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex="0"]', sheet)
        .filter(el => el.getClientRects().length && !el.closest('[inert]'))
      const first = focusable[0], last = focusable[focusable.length - 1]
      if (!first) { e.preventDefault(); sheet.focus(); return }
      if (e.shiftKey && (document.activeElement === first || document.activeElement === sheet)) {
        e.preventDefault(); last.focus()
      } else if (!e.shiftKey && (document.activeElement === last || document.activeElement === sheet)) {
        e.preventDefault(); first.focus()
      }
    }
    sheetFrame = requestAnimationFrame(() => {
      sheet.classList.add('on')
      sheet.focus({ preventScroll: true })
    })
    return sheetVersion
  }
  function closeSheet(force) {
    if (editorSaving) return
    if (!sheetOpen) return
    /* 未保存保护（细节 v1.27.2）：误触遮罩 / 关闭按钮 / Esc / 返回键时，
       记账弹窗里有内容先问一句，别一句话不说就丢。保存成功后的关闭传 true 跳过。 */
    if (force !== true && editorDirty()) {
      if (guardBusy) return
      guardBusy = true
      confirmBox('内容还没保存，确定不要了？', '不保存')
        .then(ok => { guardBusy = false; if (ok) closeSheet(true) })
        .catch(() => { guardBusy = false })
      return
    }
    cancelAnimationFrame(sheetFrame)
    $('#sheet').classList.remove('on')
    $('#mask').classList.remove('on')
    document.body.classList.remove('sheet-open')
    if (sheetReturnFocus && sheetReturnFocus.isConnected) sheetReturnFocus.focus({ preventScroll: true })
    $('#sheet').setAttribute('aria-hidden', 'true')
    $('#sheet').setAttribute('inert', '')
    sheetReturnFocus = null
    sheetOpen = false
    sheetVersion++
  }

  function lightbox(url) {
    const box = document.createElement('div')
    box.className = 'lightbox'
    box.innerHTML = '<img src="' + url + '" alt="凭证"><button class="close">' + ic('close') + '</button>'
    box.addEventListener('click', () => box.remove())
    $('#lightboxRoot').appendChild(box)
  }

  function catChip(c, active, onclickAttr) {
    return '<button class="chip' + (active ? ' on' : '') + '" ' + onclickAttr + '>' + esc(c.icon || '') + ' ' + esc(c.name) + '</button>'
  }

  /* ---------- 概览卡 ---------- */
  function periodTitle(st) {
    if (st.scope === 'month') return st.year + '年' + st.month + '月'
    if (st.scope === 'year') return st.year + '年'
    return '全部时间'
  }

  function periodRange(st) {
    if (st.scope === 'month') {
      return { from: F.iso(F.monthStart(st.year, st.month)), to: F.iso(F.monthEnd(st.year, st.month)) }
    }
    if (st.scope === 'year') {
      return { from: F.iso(new Date(st.year, 0, 1)), to: F.iso(new Date(st.year + 1, 0, 1)) }
    }
    return { from: F.iso(new Date(2000, 0, 1)), to: F.iso(new Date(2100, 0, 1)) }
  }

  /* 终审 P1（3.1）：账本是否一条记录都没有。
     空账本时隐藏「0 结余」摘要条、「今天 ¥0.00」快捷条与「尚未备份」提示行 ——
     0 值没有信息量，空账本提示备份只会制造焦虑。查询失败时按「非空」处理，
     避免因为一次读失败把正常界面藏掉。 */
  async function ledgerEmpty() {
    try {
      const r = await S.listTransactions({ limit: 1 })
      return !(r && r.total > 0)
    } catch (e) { return false }
  }

  async function renderOverview(st) {
    const box = $('#overview')
    if (!box) return
    const tab = st.tab || 'home'
    /* 资产 / 我的页不需要概览：那里有自己的口径卡片，留着只会重复占首屏。
       明细页要的是「最近几笔」，统计页才是「看总数」的地方 —— 概览卡只在这两处出现。 */
    if (tab !== 'home' && tab !== 'stats') { box.innerHTML = ''; return }

    /* 终审 P1（3.1 / 3.2）：账本全空时，「0 结余」摘要条与「0 收支」对比条都不展示 ——
       0 值没有信息量（验收清单：0 数据页面不出现空图表和零值卡）。
       统计页此时靠 seg + 报表入口 + 「本月还没有支出记录 · 记一笔」指引。 */
    if ((tab === 'home' || tab === 'stats') && await ledgerEmpty()) { box.innerHTML = ''; return }

    const r = periodRange(st)
    const rows = await S.monthlySummary(r.from, r.to)
    let income = 0
    let expense = 0
    rows.forEach(m => { income += F.toCents(m.income); expense += F.toCents(m.expense) })
    const balance = income - expense
    const count = rows.reduce((s, m) => s + Number(m.txn_count || 0), 0)

    /* 摘要条只有一行 56px，百万级金额会把收支数字压成「¥13,9…」。
       超过 11 个字符就改用「122万」这类缩写；完整数字点进统计页看。 */
    const shortMoney = c => {
      const s = F.money(c)
      return s.length > 11 ? '¥' + F.compactYuan(c) : s
    }
    const stripCells =
      '<div class="grid">' +
      '<div class="cell"><div class="k">支出</div><div class="v num">' + shortMoney(expense) + '</div></div>' +
      '<div class="cell"><div class="k">收入</div><div class="v num">' + shortMoney(income) + '</div></div>' +
      '<div class="cell"><div class="k">笔数</div><div class="v">' + count + '</div></div>' +
      '</div>'

    if (tab === 'stats') {
      /* 终审 3.2：统计页不再重复明细页顶部的「结余」大卡（那里已经有了），
         换成支出/收入对比条 —— 一眼看出本期是净流出还是净流入，结构图让回第一位 */
      const maxV = Math.max(expense, income, 1)
      const cmpRow = (k, cents, cls) => '<div class="cmp-row"><span class="cmp-k">' + k + '</span>' +
        '<div class="cmp-bar"><i class="' + cls + '" style="width:' + Math.max(2, Math.round(cents / maxV * 100)) + '%"></i></div>' +
        '<span class="cmp-v num">¥' + F.yuan(cents) + '</span></div>'
      box.innerHTML = '<div class="card cmp-card">' +
        '<div class="label">' + esc(periodTitle(st)) + '收支对比</div>' +
        cmpRow('支出', expense, 'e') + cmpRow('收入', income, 'i') + '</div>'
      return
    }

    /* 明细页摘要条改成两行：第一行结余，第二行支出 / 收入 / 笔数（终审 细节 3）。
       一行塞五样东西在 390px 下挤成一团，拆两行只多 ~24px，读起来清楚得多 */
    /* 首页锚点（v1.13 起）：有预算时第一眼该看到的是「今天还能花多少」——
       结余是记账结果，「还能花多少」才是每天做决定时要用的数（v4 建议 3.2）。
       没预算时保留结余，右上角的「›」换成「设预算」，点一下就能设，不额外占高度。 */
    const nowDate = new Date()
    const isCurMonth = st.scope === 'month' && nowDate.getFullYear() === st.year && (nowDate.getMonth() + 1) === st.month
    const monthKey = F.monthKey(new Date(st.year, st.month - 1, 1))
    const budRaw = isCurMonth ? S.budgetOf(monthKey, null) : null
    const budgetCents = budRaw != null ? F.toCents(budRaw) : 0
    const hasBudget = budgetCents > 0
    const remain = budgetCents - expense
    const lastDayNum = new Date(st.year, st.month, 0).getDate()
    const daysLeft = Math.max(lastDayNum - nowDate.getDate() + 1, 1)
    /* 「今天还能花」＝(预算 − 已花 − 本月剩余天数内还没扣的固定支出) ÷ 剩余天数。
       不先扣固定支出的话，月中看着还有 3000，月底房租一扣就穿仓。 */
    let daily = null
    if (hasBudget && isCurMonth) {
      let upcoming = 0
      const todayStr = F.dstr(nowDate)
      const endStr = F.dstr(new Date(st.year, st.month - 1, lastDayNum))
      try {
        ;(await S.listRecurring() || []).forEach(r => {
          if (!r.active || r.txn_type === 'income') return
          const due = F.nextDue(r.last_run_date || null, String(r.start_date).slice(0, 10), r.freq)
          if (due && due >= todayStr && due <= endStr) upcoming += F.toCents(r.amount)
        })
      } catch (e) { /* 周期读不到就不扣，宁可乐观 */ }
      daily = Math.floor((remain - upcoming) / daysLeft)
    }
    const over = hasBudget && remain < 0
    /* 文案里必须带「预算」二字：原来写「本月已超支」，旁边又是收入/支出，
       用户会读成「本月收支为负」（v4 缺陷 2） */
    const anchorLabel = hasBudget ? (over ? '预算已超支' : '今天还能花') : esc(periodTitle(st)) + '结余'
    const balText = hasBudget
      ? shortMoney(over ? Math.abs(remain) : Math.max(daily == null ? remain : daily, 0))
      : shortMoney(balance)
    /* 副标题挤进 label 同一行，不额外占高度 —— 首屏第一条流水离 520px 硬线只剩 7px */
    const ovSub = hasBudget && isCurMonth
      ? '<span class="ov-sub">剩 ' + daysLeft + ' 天 · 已用 ' + Math.round(expense / budgetCents * 100) + '%</span>'
      : ''
    box.innerHTML =
      '<div class="overview ov-strip" id="ovStrip" role="button" tabindex="0" aria-label="' +
      esc(anchorLabel) + '，点按查看未来 30 天">' +
      '<div class="ov-top"><span class="label">' + anchorLabel + '</span>' + ovSub +
      (hasBudget
        ? '<span class="ov-go" aria-hidden="true">›</span>'
        : '<span class="ov-bud" id="ovSetBudget" role="button" tabindex="0">设预算 ›</span>') + '</div>' +
      /* 长金额降一档字号：百万级 + 桌面窄栏时会顶出卡片 */
      '<div class="balance num' + (balText.length > 10 ? ' long' : '') + (over ? ' over' : '') + '">' + balText + '</div>' +
      stripCells + '</div>'
    const strip = $('#ovStrip')
    if (strip) {
      /* 有预算时点开「未来 30 天」（v4 建议 3.2）；没预算时仍去统计页看结余构成 */
      const go = () => {
        if (hasBudget) Lazy.need('wealth').then(m => m && m.openForecast())
        else if (window.App && window.App.setTab) window.App.setTab('stats')
      }
      strip.addEventListener('click', go)
      strip.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go() }
      })
      const budBtn = $('#ovSetBudget')
      if (budBtn) {
        const openBud = ev => {
          ev.stopPropagation()
          ev.preventDefault()
          openMonthBudget(window.App.state)
        }
        budBtn.addEventListener('click', openBud)
        budBtn.addEventListener('keydown', e => {
          if (e.key === 'Enter' || e.key === ' ') openBud(e)
        })
      }
    }
  }

  /* ---------- 本月预算执行卡片（P0-2） ---------- */
  /* 明细页与统计页共用：设了预算才谈得上执行，这里把「已花/预算/进度/还能花多少」讲清楚 */
  async function budgetExecCard(st, spentCents, forceMonth) {
    if (!forceMonth && st.scope !== 'month') return ''
    const key = F.monthKey(new Date(st.year, st.month - 1, 1))
    const b = S.budgetOf(key, null)
    const total = b != null ? F.toCents(b) : 0
    const lastDay = new Date(st.year, st.month, 0)
    const rangeLabel = st.month + '月1日 – ' + st.month + '月' + lastDay.getDate() + '日'
    const now = new Date()
    const isCurrent = now.getFullYear() === st.year && (now.getMonth() + 1) === st.month
    const periodName = isCurrent ? '本月' : st.month + '月'

    if (!(total > 0)) {
      /* 明细页（非统计页）不显示「未设预算」的空卡：那张 58px 的提示条会把
         第一条流水推到 520px 以下（P0-1 验收线）。预算入口在「我的 · 账户与预算」
         和统计页都有，明细页只显示真正有内容的预算执行情况。 */
      if (!forceMonth) return ''
      return '<div class="card budget-card budget-card--empty">' +
        '<div class="between"><span class="small muted">还没设' + periodName + '预算 · 定个额度就知道还能花多少</span>' +
        '<button class="btn sm line" id="budgetSetBtn" style="flex:none">设置</button></div>' +
        '</div>'
    }

    let spent = spentCents
    if (spent == null) {
      const rows = await S.monthlySummary(F.iso(F.monthStart(st.year, st.month)), F.iso(F.monthEnd(st.year, st.month)))
      spent = 0
      ;(rows || []).forEach(r => { spent += F.toCents(r.expense) })
    }

    const pctRaw = spent / total * 100
    const pct = Math.min(100, pctRaw)
    const over = spent > total
    const barColor = over ? 'var(--expense)' : pctRaw > 70 ? 'var(--warn)' : 'var(--income)'
    const cls = over ? 'over' : pctRaw > 70 ? 'warn' : ''

    let tip
    if (over) {
      tip = '支出已超过预算，可查看分类明细或调整预算。'
    } else if (isCurrent) {
      const remainDays = Math.max(lastDay.getDate() - now.getDate() + 1, 1)
      const perDay = Math.round((total - spent) / remainDays)
      tip = '含今天还剩 ' + remainDays + ' 天，日均可花 <span class="num">¥' + F.yuan(perDay) + '</span>'
    } else {
      tip = '预算剩余额度；不等同于账户余额或收支结余。'
    }

    const timePct = now.getDate() / lastDay.getDate() * 100
    const pace = isCurrent
      ? '<div class="budget-pace small muted">时间已过 ' + timePct.toFixed(0) + '% · 预算已用 ' + pctRaw.toFixed(0) + '%' +
        (pctRaw > timePct + 10 ? '，支出快于时间进度' : '，可结合固定账单安排支出') + '</div>' : ''

    const bar = '<div class="progress ' + cls + '" style="margin-top:8px;height:10px" role="progressbar" aria-label="预算使用进度" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + Math.round(pct) + '"><i style="width:' + pct + '%;background:' + barColor + '"></i></div>'
    const head = '<div class="between" style="margin-bottom:8px"><b>' + periodName + '预算</b>' +
      '<button class="btn sm line" id="budgetSetBtn">调整预算</button></div>'

    /* 明细页：大数字已经由顶部锚点（本月还能花 / 本月已超支）承担，
       这里再放一个同样的 26px 数字就是重复 —— 只留进度、已花和建议，省 40px 高度 */
    if (!forceMonth) {
      return '<div class="card budget-card">' + head +
        '<div class="small muted">' + rangeLabel + ' · 已花 <span class="num">¥' + F.yuan(spent) + '</span> / <span class="num">¥' + F.yuan(total) + '</span></div>' +
        bar +
        '<div class="small budget-tip" style="margin-top:8px;color:' + (over ? 'var(--expense)' : 'var(--sub)') + '">' + tip + '</div>' + pace +
        '</div>'
    }

    return '<div class="card budget-card">' + head +
      '<div class="small muted">' + rangeLabel + ' · ' + (over ? '已超出' : '还可花') + '</div>' +
      '<div class="row budget-nums" style="justify-content:space-between;align-items:baseline">' +
      '<span style="font-size:26px;font-weight:800" class="num">¥' + F.yuan(Math.abs(total - spent)) + '</span>' +
      '<span class="small muted">已花 <span class="num">¥' + F.yuan(spent) + '</span> / <span class="num">¥' + F.yuan(total) + '</span></span></div>' +
      bar +
      '<div class="small budget-tip" style="margin-top:8px;color:' + (over ? 'var(--expense)' : 'var(--sub)') + '">' + tip + '</div>' + pace +
      '</div>'
  }

  /* 预算卡片上的「设置本月预算」入口 */
  function bindBudgetCard() {
    const btn = $('#budgetSetBtn')
    if (btn) btn.addEventListener('click', () => openMonthBudget(window.App.state))
  }

  /* A combined budget is a summary, never an editable amount for one book. */
  function requireBudgetBook(resume) {
    const books = typeof S.books === 'function' ? S.books() : []
    if (books.length < 2 || S.activeBookId() != null) return true
    openSheet('<div class="sheet-head"><span class="sheet-title">选择要调整预算的账本</span><button id="budgetBookClose" class="btn sm line">关闭</button></div>' +
      '<p class="small muted">全部账本显示预算合计。请选择一本账本，单独查看和调整额度。</p>' +
      books.map((b, i) => '<button class="btn line block" style="margin-bottom:10px" data-budget-book="' + i + '">' + esc(b.name) + '</button>').join(''))
    $('#budgetBookClose').addEventListener('click', closeSheet)
    $$('#sheet [data-budget-book]').forEach(button => button.addEventListener('click', () => {
      S.setActiveBook(books[Number(button.getAttribute('data-budget-book'))].id)
      closeSheet()
      if (window.App) Promise.resolve(window.App.refresh()).catch(() => toast('请刷新后查看账本'))
      resume()
    }))
    return false
  }

  function openMonthBudget(st) {
    if (!requireBudgetBook(() => openMonthBudget(st))) return
    const key = F.monthKey(new Date(st.year, st.month - 1, 1))
    const bookId = S.currentBookId()
    const ownBudget = S.state.budgets.find(b => b.month_key === key && !b.category_id && (b.book_id || S.defaultBookId()) === bookId)
    const amount = ownBudget ? ownBudget.amount : null
    const targetBook = S.bookName(bookId) || '日常账本'
    openSheet('<div class="sheet-head"><span class="sheet-title">' + st.year + '年' + st.month + '月预算</span>' +
      '<button id="mbClose" class="btn sm line">关闭</button></div>' +
      '<div class="field"><label for="mbAmount">这个月计划花多少（元）</label>' +
      '<input id="mbAmount" class="input num" type="number" inputmode="decimal" min="0" step="0.01" value="' + (amount || '') + '" placeholder="例如 3000"></div>' +
      '<p class="small muted">正在调整「' + esc(targetBook) + '」的月度总预算。填 0 可取消额度；全部账本视图会汇总各账本预算。</p>' +
      '<div id="mbError" class="err" role="alert"></div><button id="mbSave" class="btn block">保存预算</button>')
    $('#mbClose').addEventListener('click', closeSheet)
    const input = $('#mbAmount'), button = $('#mbSave'), error = $('#mbError')
    const save = async () => {
      if (button.disabled) return
      const value = input.value.trim()
      if (!/^\d+(\.\d{1,2})?$/.test(value) || !Number.isSafeInteger(F.toCents(value))) {
        error.textContent = '请输入不小于 0 的金额，最多两位小数'; return
      }
      button.disabled = true
      try {
        await S.setBudget(key, null, Number(value))
        closeSheet(); toast('已保存 ' + key + ' 的预算'); await window.App.refresh()
      } catch (e) { error.textContent = '保存失败，请重试' }
      finally { button.disabled = false }
    }
    button.addEventListener('click', save)
    input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); save() } })
  }

  /* ---------- 空状态：区分「首次使用」「本期无记录」「筛选无结果」 ---------- */
  async function emptyStateHtml(st) {
    if (filterActive(st.filters || {})) {
      return '<div class="empty"><div class="big">' + ic('search') + '</div><div>没有符合条件的记录</div>' +
        '<div class="small" style="margin-top:6px">试试放宽条件，或清空筛选</div>' +
        '<button class="btn sm line" id="emptyClearFilter" style="margin-top:12px">清空筛选条件</button></div>'
    }
    let anyTxn = 0
    try { anyTxn = (await S.listTransactions({ limit: 1 })).total || 0 } catch (e) { anyTxn = 0 }
    if (!anyTxn) {
      /* 空账本只留一张卡：三件事按「先做什么」排 —— 记一笔、设预算、看示例。
         设预算放在这里，是因为它就是首页锚点（本月还能花）的来源，
         没有预算的人从第一屏就知道这个数怎么来的。 */
      return '<div class="card onboard-card">' +
        '<div class="between" style="margin-bottom:8px"><b>' + ic('sparkles') + ' 欢迎使用拾光记账</b></div>' +
        '<div class="small muted" style="margin-bottom:12px">记一笔就能看到结余与趋势；想省事就导入一份账单。</div>' +
        '<div class="row" style="gap:8px">' +
        '<button class="btn grow" id="emptyAdd">＋ 记第一笔</button>' +
        '<button class="btn line grow" id="emptyImport">导入微信/支付宝</button>' +
        '</div>' +
        '<div class="row" style="gap:8px;margin-top:8px">' +
        '<button class="btn line grow" id="emptyBudget">设个预算</button>' +
        '<button class="btn line grow" id="emptyDemo">载入示例数据</button>' +
        '</div>' +
        '</div>'
    }
    return '<div class="empty"><div class="big">' + ic('receipt') + '</div><div>这段时间还没有记录</div>' +
      '<div class="small" style="margin-top:6px">点下方 ＋ 记第一笔</div></div>'
  }

  function clearFilters(st) {
    Object.assign(st.filters, { type: '', accountId: null, categoryId: null, keyword: '', tag: '', minAmount: '', maxAmount: '', reimbursable: false })
    st.filterOpen = false
    window.App.renderTab()
  }

  function bindEmptyState(st) {
    const clear = $('#emptyClearFilter')
    if (clear) clear.onclick = () => clearFilters(st)
    const add = $('#emptyAdd')
    if (add) add.addEventListener('click', () => openEditor(null))
    const bud = $('#emptyBudget')
    if (bud) bud.addEventListener('click', () => openMonthBudget(window.App.state))
    const demo = $('#emptyDemo')
    if (demo) demo.addEventListener('click', () => openDemoData())
    const imp = $('#emptyImport')
    if (imp) imp.addEventListener('click', () => Lazy.csv().then(m => m && m.openImportGuide()))
  }

  /* ---------- 示例数据 ----------
     分类×备注配对表约 130 行，只在空账本点一次，放首屏白占 gzip 预算，
     已整体搬进懒加载模块 js/demo.js（SW 预缓存，断网可用）。 */
  function openDemoData() {
    return Lazy.need('demo').then(m => m && m.openDemoData())
  }


  /* ---------- 明细 ---------- */
  function homeOpt(st, extra) {
    const r = periodRange(st)
    const opt = { from: r.from, to: r.to, limit: st.loaded || st.pageSize, offset: 0 }
    if (st.filters.type) opt.type = st.filters.type
    if (st.filters.reimbursable) opt.reimbursable = true
    if (st.filters.accountId) opt.accountId = st.filters.accountId
    if (st.filters.categoryId) opt.categoryId = st.filters.categoryId
    if (st.filters.keyword) opt.keyword = st.filters.keyword
    if (st.filters.tag) opt.tag = st.filters.tag
    if (st.filters.minAmount) opt.minAmount = st.filters.minAmount
    if (st.filters.maxAmount) opt.maxAmount = st.filters.maxAmount
    return Object.assign(opt, extra || {})
  }

  /* 每日记账提醒横幅：开启后过了设定时间还没记账就显示 */
  async function reminderBanner(st) {
    if (st.scope !== 'month') return ''
    let cfg = null
    try { cfg = JSON.parse(localStorage.getItem('ledger10_reminder') || 'null') } catch (e) { /* 忽略 */ }
    if (!cfg || !cfg.on || !cfg.time) return ''
    const now = new Date()
    if (now.getFullYear() !== st.year || (now.getMonth() + 1) !== st.month) return ''
    const hm = cfg.time.split(':')
    const due = new Date(now); due.setHours(+hm[0] || 21, +hm[1] || 30, 0, 0)
    if (now < due) return ''
    const todayKey = F.dstr(now)
    let dismissed = ''
    try { dismissed = localStorage.getItem('ledger10_remind_dismiss') || '' } catch (e) { /* 忽略 */ }
    if (dismissed === todayKey) return ''
    const from = F.iso(new Date(now.getFullYear(), now.getMonth(), now.getDate()))
    const to = F.iso(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1))
    const res = await S.listTransactions({ from, to, limit: 1 }).catch(() => ({ total: 0 }))
    if ((res.total || 0) > 0) return ''
    return '<div class="remind-banner"><span style="font-size:18px">' + ic('clock') + '</span>' +
      '<div class="grow">今天还没记账，花 5 秒钟记一笔吧</div>' +
      '<button class="btn sm" id="remindAdd">记一笔</button>' +
      '<button class="btn sm line" id="remindDismiss">明天再说</button></div>'
  }

  /* 首页卡片显隐（P2：首页可定制）。只存本机，默认全开 */
  function homeShow(key) {
    try { return localStorage.getItem('ledger10_home_' + key) !== 'off' } catch (e) { return true }
  }

  /* 备份提醒横幅：距上次备份超过 30 天，就在首页顶部提一次。
     复用 remind-banner 的样式与「当天不再出现」的做法，不新增视觉元素。
     时间戳由 js/vault.js 的 markBackup 记录：本机加密 / 云端加密 / JSON
     三种备份完成时都记，以前只有本机加密文件记，另两种做完还被天天催。
     一次都没备份过时不在这里吵，那种情况交给「我的」页的状态卡。 */
  function backupBanner() {
    let dismissed = ''
    try { dismissed = localStorage.getItem('ledger10_bk_dismiss') || '' } catch (e) { /* 忽略 */ }
    if (dismissed === F.dstr(new Date())) return ''
    let v = null
    try { v = JSON.parse(localStorage.getItem('ledger10_vault') || 'null') } catch (e) { /* 忽略 */ }
    const last = (v && v.lastBackup && v.lastBackup.at) || (v && v.localAt) || ''
    if (!last) return ''
    const t = new Date(last).getTime()
    if (!isFinite(t)) return ''
    const d = Math.floor((Date.now() - t) / 86400000)
    if (d < 30) return ''
    return '<div class="remind-banner" id="bkBanner">' +
      '<span style="font-size:18px">' + ic('database') + '</span>' +
      '<div class="grow">已经 <b>' + d + ' 天</b>没备份了，导出一份存好</div>' +
      '<button class="btn sm" id="bkGo">去备份</button>' +
      '<button class="btn sm line" id="bkDismiss">今天不再提醒</button></div>'
  }

  /* 筛选只改变明细，页顶的账本概览仍表示整个期间。列表、月历、保存的视图共用同一套口径。 */
  function ledgerAmounts() {
    const currencies = new Map(S.allAccounts().map(a => [a.id, a.currency || 'CNY']))
    const base = F.baseCurrency()
    const code = t => currencies.get(t.account_id) || 'CNY'
    return {
      base, code, symbol: esc(F.currencySym(base)),
      cents: t => F.toBase(F.toCents(t.amount), code(t)),
    }
  }

  function resultHead(st, res) {
    if (!filterActive(st.filters)) return ''
    const caption = document.body.classList.contains('privacy') ? '已筛选' : esc(filterSummary(st.filters))
    return '<section class="search-head" aria-label="筛选结果">' +
      '<div class="result-title"><b>共 ' + res.total + ' 笔</b>' +
      '<span class="result-criteria">' + caption + '</span>' +
      '<button id="saveResults" aria-label="把本次筛选保存为视图">' + ic('star') + '保存</button>' +
      '<button id="clearResults" aria-label="清空全部筛选">清空</button></div>' +
      '<div id="resultAmounts" role="status" aria-live="polite"></div></section>'
  }

  function daySum(exp, inc) {
    return (exp ? '支 ' + F.yuan(exp) : '') + (exp && inc ? '　' : '') + (inc ? '收 ' + F.yuan(inc) : '')
  }

  function bindResults(st, opt, res, amounts, current, lastDay) {
    const box = $('#resultAmounts')
    if (!box) return
    $('#clearResults').onclick = () => clearFilters(st)
    $('#saveResults').onclick = () => openViewsSheet(st)
    if (!res.rows.length) return
    const labels = [['expense', '支出'], ['income', '收入'], ['transfer', '转账']]
    function add(batch, sum) {
      for (const t of batch) {
        if (amounts.code(t) !== amounts.base) sum.converted = true
        sum[t.txn_type] = (sum[t.txn_type] || 0) + amounts.cents(t)
      }
    }
    function show(sum, status) {
      box.innerHTML = labels.filter(([k]) => sum[k] != null).map(([k,label]) =>
        '<span class="result-sum">' + label + ' <strong class="num ' + k + '">' +
        amounts.symbol + F.yuan(sum[k]) + '</strong></span>').join('') +
        (sum.converted ? '<span>已折算为 ' + esc(amounts.base) + '</span>' : '') + (status || '')
    }
    const page = Object.create(null)
    add(res.rows, page)
    if (res.rows.length === res.total) { show(page); return }
    /* 仅补查必要列，逐页累加。数量不符、网络失败或重复行都不能把小计标成总额。 */
    async function complete() {
      box.textContent = '正在汇总全部记录…'
      const sums = Object.assign(Object.create(null), page)
      const ids = new Set(res.rows.map(t => t.id))
      const tail = Object.create(null)
      if (lastDay) add(lastDay.items, tail)
      let offset = res.rows.length
      try {
        while (offset < res.total && box.isConnected && current()) {
          const limit = Math.min(res.total - offset, S.mode === 'guest' ? Infinity : 1000)
          const next = await S.listTransactions({ ...opt, offset, limit, cols: 'id,txn_type,amount,account_id,occurred_at' })
          if (!box.isConnected || !current()) return
          if (next.total !== res.total || !next.rows.length) throw Error('记录数变化')
          next.rows.forEach(t => ids.add(t.id))
          offset += next.rows.length
          if (ids.size !== offset) throw Error('分页重复')
          add(next.rows, sums)
          if (lastDay) add(next.rows.filter(t => F.isoDay(t.occurred_at) === lastDay.day), tail)
        }
        if (!box.isConnected || !current()) return
        if (offset !== res.total) throw Error('汇总不完整')
        show(sums)
        const day = $('#partialDay')
        if (lastDay && day) day.textContent = daySum(tail.expense, tail.income)
      } catch (err) {
        if (!box.isConnected || !current()) return
        show(page, '<span class="sum-warning">仅显示前 ' + res.rows.length +
          ' 笔小计</span><button id="retryResults">重试</button>')
        $('#retryResults').onclick = () => window.App.renderTab()
      }
    }
    complete()
  }

  let homeRevision = 0
  async function renderHome(st) {
    const revision = ++homeRevision
    const input = $('#kwInput')
    const typed = input && input.value
    const source = S.state
    const book = S.activeBookId()
    const current = () => homeRevision === revision && (!st.tab || st.tab === 'home') &&
      source === S.state && book === S.activeBookId() && (!input || !input.isConnected || typed === input.value)
    const opt = homeOpt(st)
    const amounts = ledgerAmounts()

    const banner = pendingBanner() + backupBanner() + (await dueBanner(st)) + (await reminderBanner(st))
    const bCard = homeShow('budget') ? await budgetExecCard(st) : ''
    if (!current()) return
    const toggle = '<div class="view-toggle" id="viewToggle">' +
      '<button class="' + (st.homeView !== 'cal' ? 'on' : '') + '" data-hv="list">' + ic('list') + '<span class="vt-t">列表</span></button>' +
      '<button class="' + (st.homeView === 'cal' ? 'on' : '') + '" data-hv="cal">' + ic('calendar') + '<span class="vt-t">日历</span></button></div>'

    if (st.homeView === 'cal') {
      await renderCalendar(st, banner + bCard, toggle, opt, amounts, current)
      return
    }

    let res
    try {
      res = await S.listTransactions(opt)
      if (!current()) return
    } catch (e) {
      if (!current()) return
      $('#content').innerHTML = bCard + '<div class="empty"><div class="big">' + ic('alert') + '</div>加载失败：' + esc(e.message || '请检查网络') + '</div>'
      bindBudgetCard()
      return
    }
    st.txns = res.rows
    st.total = res.total

    await reimbPending()
    if (!current()) return
    const filterBar = renderFilterBar(st, toggle)
    if (!res.rows.length) {
      const emptyHtml = await emptyStateHtml(st)
      if (!current()) return
      /* 首次使用（账本全空）时把引导卡提到预算卡之前，保证「记第一笔」在首屏可见；
         本期无记录 / 筛选无结果时预算卡仍在前——此时用户已有数据，更关心预算执行 */
      const firstRun = emptyHtml.indexOf('onboard-card') >= 0
      /* 首次使用：账本全空，搜索框和「支出/收入/转账」筛选都没有可筛的东西，
         一起藏掉，只留一张引导卡（终审 3.1「空态收成一张卡」）。
         引导卡垂直居中：否则手机上一张 180px 的卡下面挂着近 500px 空白，
         看起来像页面没加载完。 */
      $('#content').innerHTML = firstRun
        ? banner + '<div class="home-empty">' + emptyHtml + '</div>'
        : banner + bCard + filterBar + emptyHtml
      bindReminderEvents(st)
      bindHomeTools(st)
      bindBudgetCard()
      bindEmptyState(st)
      return
    }

    const atts = await S.listAttachments(res.rows.map(t => t.id))
    if (!current()) return
    st.attachments = atts

    const groups = groupByDay(res.rows)
    const searchHead = resultHead(st, res)
    let html = banner + bCard + filterBar + searchHead
    html += groups.map((g, index) => {
      let dayExp = 0
      let dayInc = 0
      g.items.forEach(t => {
        const c = amounts.cents(t)
        if (t.txn_type === 'expense') dayExp += c
        else if (t.txn_type === 'income') dayInc += c
      })
      const head = '<div class="day-head"><span>' + F.humanDay(g.items[0].occurred_at) + '</span>' +
        (index === groups.length - 1 && res.total > res.rows.length
          ? '<span class="num" id="partialDay">' + (dayExp || dayInc ? '已显示 · ' : '')
          : '<span class="num">') + daySum(dayExp, dayInc) + '</span></div>'
      const body = '<div class="card" style="padding:0">' + g.items.map(t => txnRow(t, atts[t.id] || [], amounts)).join('') + '</div>'
      return '<div class="day-group">' + head + body + '</div>'
    }).join('')

    if (res.total > res.rows.length) {
      html += '<button class="btn line block" id="loadMore" style="margin-top:4px">加载更多（共 ' + res.total + ' 笔，已显示 ' + res.rows.length + '）</button>'
    }
    $('#content').innerHTML = html
    if (searchHead) bindResults(st, opt, res, amounts, current, groups[groups.length - 1])
    fillImages(st)
    bindTxnClicks()
    bindReminderEvents(st)
    bindHomeTools(st)
    bindBudgetCard()
  }

  function bindReminderEvents(st) {
    const add = $('#remindAdd')
    if (add) add.addEventListener('click', () => openEditor(null))
    const dis = $('#remindDismiss')
    if (dis) dis.addEventListener('click', () => {
      try { localStorage.setItem('ledger10_remind_dismiss', F.dstr(new Date())) } catch (e) { /* 忽略 */ }
      renderHome(st).then(() => window.App.bindContentEvents())
    })
    const due = $('#dueView')
    if (due) due.addEventListener('click', () => Lazy.need('manage').then(m => m && m.openRecurringManager()))
    const pend = $('#pendView')
    if (pend) pend.addEventListener('click', () => Lazy.need('review').then(m => m && m.openReview()))
    /* 备份提醒：游客走 JSON 备份，登录用户走加密备份中心 */
    const bkGo = $('#bkGo')
    if (bkGo) bkGo.addEventListener('click', () => {
      const guest = window.DB.mode === 'guest'
      Lazy.need(guest ? 'manage' : 'vault').then(m => {
        if (!m) return
        if (guest) m.openBackupSheet()
        else m.openCenter()
      })
    })
    const bkDis = $('#bkDismiss')
    if (bkDis) bkDis.addEventListener('click', () => {
      try { localStorage.setItem('ledger10_bk_dismiss', F.dstr(new Date())) } catch (e) { /* 忽略 */ }
      renderHome(st).then(() => window.App.bindContentEvents())
    })
  }

  /* 导入完一批账单后，它们先待在「待确认」队列里等用户过一眼。
     这里只读本机 localStorage，不查库，所以放在首页渲染路径上也不拖速度。 */
  function pendingBanner() {
    let n = 0
    try {
      const a = JSON.parse(localStorage.getItem('ledger10_pending') || '[]')
      n = Array.isArray(a) ? a.length : 0
    } catch (e) { n = 0 }
    if (!n) return ''
    return '<div class="remind-banner" id="pendBanner">' +
      '<span style="font-size:18px">' + ic('square-check') + '</span>' +
      '<div class="grow"><b>' + n + ' 笔</b>账目等你确认分类</div>' +
      '<button class="btn sm line" id="pendView">去确认</button></div>'
  }

  /* 未来 7 天到期的周期账单：固定支出（房租/话费/会员）是高频场景，
     以前只能在「记一笔 → 更多选项 → 周期」里建，建完就再也看不见了。
     这里给一条最小提示，点「查看」进到期视图。 */
  async function dueBanner(st) {
    if (st.scope !== 'month') return ''
    let rules = []
    try { rules = await S.listRecurring() } catch (e) { return '' }
    const active = (rules || []).filter(r => r.active !== false)
    if (!active.length) return ''
    const today = new Date()
    today.setHours(0, 0, 0, 0)
    let best = null
    active.forEach(r => {
      const due = F.nextDue(r.last_run_date || null, String(r.start_date).slice(0, 10), r.freq)
      if (!due) return
      const days = Math.round((new Date(due + 'T00:00:00') - today) / 86400000)
      if (days < 0 || days > 7) return
      if (!best || days < best.days) best = { r: r, due: due, days: days }
    })
    if (!best) return ''
    const name = best.r.note || (best.r.category_id ? S.categoryName(best.r.category_id) : '') || '周期账目'
    const when = best.days === 0 ? '今天' : best.days === 1 ? '明天' : best.due.slice(5) + ' · ' + best.days + ' 天后'
    return '<div class="remind-banner" id="dueBanner">' +
      '<span style="font-size:18px">' + ic('repeat') + '</span>' +
      '<div class="grow">未来 7 天：' + esc(name) + ' <b class="num">¥' + F.yuan(F.toCents(best.r.amount)) + '</b>（' + esc(when) + '）</div>' +
      '<button class="btn sm line" id="dueView">查看</button></div>'
  }

  /* ---------- 月历视图（鲨鱼式） ---------- */
  async function renderCalendar(st, banner, toggle, opt, amounts, current) {
    if (st.scope !== 'month') {
      $('#content').innerHTML = banner + '<div class="card"><div class="between"><b>日历视图</b>' + toggle + '</div>' +
        '<div class="empty" style="padding:24px">日历视图只在「月」范围内可用，点右上角切回月</div></div>'
      bindBudgetCard()
      return
    }
    const res = await S.listTransactions({ ...opt, limit: 100000 })
    if (!current()) return
    if (res.rows.length < res.total) throw Error('月历记录未能全部加载，请缩小筛选范围')
    st.total = res.total
    const daily = {}
    /* 分类查一次就够：原来每条目都调 S.category()（全表扫描），几千笔就是几十万次比较 */
    const catCache = new Map()
    const catOf = id => {
      if (id == null) return null
      let c = catCache.get(id)
      if (c === undefined) { c = S.category(id) || null; catCache.set(id, c) }
      return c
    }
    res.rows.forEach(t => {
      const k = F.isoDay(t.occurred_at)
      if (!daily[k]) daily[k] = { exp: 0, inc: 0, items: [] }
      const c = amounts.cents(t)
      if (t.txn_type === 'expense') daily[k].exp += c
      else if (t.txn_type === 'income') daily[k].inc += c
      daily[k].items.push(t)
    })

    const first = F.monthStart(st.year, st.month)
    /* 周一开始 */
    const offset = (first.getDay() + 6) % 7
    const start = new Date(first); start.setDate(start.getDate() - offset)
    const todayKey = F.dstr(new Date())
    /* 热力基准：当月单日最大支出 */
    let maxExp = 1
    Object.keys(daily).forEach(k => { if (daily[k].exp > maxExp) maxExp = daily[k].exp })
    let cells = ''
    const heads = ['一', '二', '三', '四', '五', '六', '日'].map(d => '<div class="cal-head">' + d + '</div>').join('')
    for (let i = 0; i < 42; i++) {
      const d = new Date(start); d.setDate(d.getDate() + i)
      const key = F.dstr(d)
      const inMonth = d.getMonth() === (st.month - 1)
      const v = daily[key]
      /* 花得越多底色越深（只在当月内着色） */
      let heat = 0
      if (v && v.exp > 0 && inMonth) {
        const r = v.exp / maxExp
        heat = r > 0.66 ? 3 : r > 0.33 ? 2 : 1
      }
      /* 圆点：按分类颜色标记当天有记录的分类，收入用绿色 */
      let dots = ''
      if (v && v.items.length) {
        const seen = {}
        const list = []
        v.items.forEach(t => {
          const c = catOf(t.category_id)
          const col = t.txn_type === 'income' ? 'var(--income)' : (c && c.color ? c.color : 'var(--expense)')
          const k2 = col + '|' + (c ? c.name : t.txn_type)
          if (seen[k2]) return
          seen[k2] = 1
          list.push({ col, name: (c ? c.name : '未分类') })
        })
        dots = '<div class="dots">' + list.slice(0, 4).map(x =>
          '<i title="' + esc(x.name) + '" style="background:' + x.col + '"></i>').join('') +
          (list.length > 4 ? '<i style="background:var(--sub)"></i>' : '') + '</div>'
      }
      /* 无障碍：纯 div + click 键盘根本进不去。加 role/tabindex 与可读的日期金额，
         Enter / 空格 也能选中（绑定在下面的 keydown 里）。 */
      const dayTxt = document.body.classList.contains('privacy') ? key : key + (v && v.exp ? ' 支出 ' + amounts.symbol + F.yuan(v.exp) : '') + (v && v.inc ? ' 收入 ' + amounts.symbol + F.yuan(v.inc) : '')
      cells += '<div class="cal-cell' + (inMonth ? '' : ' other') + (key === todayKey ? ' today' : '') +
        (st.calDay === key ? ' sel' : '') + (heat ? ' h' + heat : '') + '" data-day="' + key + '"' +
        ' role="button" tabindex="0" aria-label="' + dayTxt + '" aria-pressed="' + (st.calDay === key ? 'true' : 'false') + '"' +
        ' title="' + dayTxt + '">' +
        '<div class="d num">' + d.getDate() + '</div>' +
        (v && v.inc ? '<div class="a inc num">+' + F.compactYuan(v.inc) + '</div>' : '') +
        (v && v.exp ? '<div class="a exp num">-' + F.compactYuan(v.exp) + '</div>' : '') +
        dots +
        '</div>'
      if (i >= 28 && d.getMonth() !== (st.month - 1) && d.getDay() === 0) break
    }

    /* 选中日期的账目 */
    let dayList = ''
    if (st.calDay && daily[st.calDay]) {
      const dd = daily[st.calDay]
      const atts = await S.listAttachments(dd.items.map(t => t.id))
      if (!current()) return
      st.attachments = atts
      st.txns = dd.items
      const sumTxt = daySum(dd.exp, dd.inc)
      dayList = '<div class="day-head" style="margin-top:4px"><span>' + F.humanDay(st.calDay + 'T12:00') + '</span>' +
        '<span class="num">' + sumTxt + '</span></div>' +
        '<div class="card" style="padding:0">' + dd.items.map(t => txnRow(t, atts[t.id] || [], amounts)).join('') + '</div>'
    } else if (st.calDay) {
      st.txns = []
      dayList = '<div class="empty" style="padding:18px">这一天没有记录</div>'
    } else {
      st.txns = res.rows
    }

    $('#content').innerHTML = banner + resultHead(st, res) +
      '<div class="card"><div class="between" style="margin-bottom:8px"><b>' + st.year + '年' + st.month + '月</b>' + toggle + '</div>' +
      '<div class="cal-grid">' + heads + cells + '</div></div>' +
      dayList
    bindResults(st, opt, res, amounts, current)
    $$('#content .cal-cell').forEach(c => {
      const pick = () => {
        const key = c.getAttribute('data-day')
        st.calDay = st.calDay === key ? null : key
        renderHome(st).then(() => window.App.bindContentEvents())
      }
      c.addEventListener('click', pick)
      c.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') { e.preventDefault(); pick() }
      })
    })
    if (st.calDay && daily[st.calDay]) {
      fillImages(st)
      bindTxnClicks()
    }
    bindReminderEvents(st)
    bindBudgetCard()
  }

  function groupByDay(rows) {
    const map = {}
    const order = []
    rows.forEach(t => {
      const k = F.isoDay(t.occurred_at)
      if (!map[k]) { map[k] = []; order.push(k) }
      map[k].push(t)
    })
    return order.map(k => ({ day: k, items: map[k] }))
  }

  function txnRow(t, atts, amounts) {
    const currency = amounts.code(t)
    const unit = currency === 'CNY' && amounts.base === 'CNY' ? '' : esc(F.currencySym(currency))
    const cat = t.category_id ? S.category(t.category_id) : null
    const icon = cat ? (cat.icon || '📦') : (t.txn_type === 'transfer' ? '🔄' : t.txn_type === 'income' ? '💰' : '📦')
    const color = cat ? (cat.color || '#8a93a6') : (t.txn_type === 'transfer' ? '#7c5cff' : '#8a93a6')
    const name = t.txn_type === 'transfer'
      ? (S.accountName(t.account_id) + ' → ' + S.accountName(t.to_account_id))
      : (cat ? (cat.parent_id ? S.categoryName(cat.parent_id) + ' · ' + cat.name : cat.name) : '未分类')
    const time = F.isoLocal(t.occurred_at).slice(11)
    const sub = [time, t.txn_type !== 'transfer' ? S.accountName(t.account_id) : '', t.note].filter(Boolean).join(' · ')
    const sign = t.txn_type === 'income' ? '+' : t.txn_type === 'expense' ? '-' : ''
    const thumbs = atts.length
      ? '<span class="row" style="gap:3px">' + atts.slice(0, 2).map(a => '<img class="thumb" data-aid="' + a.id + '" alt="">').join('') +
        (atts.length > 2 ? '<span class="tiny muted">+' + (atts.length - 2) + '</span>' : '') + '</span>'
      : ''
    /* 报销徽标：待报销 / 部分 / 已报销 三态都标出来，已收的用中性色，
       避免「已报销」和「还没拿回来」看起来一样 */
    const rst = reimbStatusOf(t)
    const reim = !rst ? '' :
      '<span class="tiny reim-badge ' + rst + '" style="border-radius:5px;padding:0 4px;margin-left:4px">' +
      (rst === 'done' ? '已报销' : rst === 'partial' ? '部分报销' : '待报销') + '</span>'
    /* 周期记账补记出来的账目带 tags:['auto']，标出来才能一眼分辨「我没记过这笔」 */
    const auto = (Array.isArray(t.tags) && t.tags.indexOf('auto') >= 0)
      ? '<span class="tiny auto-badge">自动</span>' : ''
    return '<div class="txn" role="button" tabindex="0" aria-label="编辑 ' + esc(name) + '" data-id="' + t.id + '">' +
      '<div class="ico" style="background:' + color + '1f">' + icon + '</div>' +
      '<div class="grow"><div class="ellipsis">' + hl(name) + reim + auto + '</div>' +
      '<div class="small muted ellipsis">' + hl(sub) + '</div></div>' +
      thumbs +
      '<div class="amt ' + t.txn_type + ' num">' + sign + unit + F.yuan(F.toCents(t.amount)) + '</div>' +
      '</div>'
  }

  async function fillImages(st) {
    const byId = {}
    const map = st.attachments || {}
    Object.keys(map).forEach(k => map[k].forEach(a => { byId[a.id] = a }))
    const imgs = $$('#content img[data-aid]')
    await Promise.all(imgs.map(async img => {
      const att = byId[img.getAttribute('data-aid')]
      if (!att) return
      const url = await S.imageUrl(att)
      if (url) img.src = url
      img.addEventListener('click', ev => {
        ev.stopPropagation()
        if (img.src) lightbox(img.src)
      })
    }))
  }

  function bindTxnClicks() {
    $$('#content .txn').forEach(el => {
      el.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); el.click() } })
      el.addEventListener('click', () => {
        const id = Number(el.getAttribute('data-id'))
        const txn = window.App.state.txns.find(t => t.id === id)
        if (txn) openEditor(txn)
      })
    })
  }

  function renderFilterBar(st, toggle) {
    const f = st.filters
    const types = [['', '全部'], ['expense', '支出'], ['income', '收入'], ['transfer', '转账']]
    /* v4 缺陷 5：「待报销 ¥128.00」比「待报销 ¥128」宽 28px，390px 下正好把 chip
       顶出这一行的右缘，而这一行是单行横滚，顶出去等于被裁掉。所以金额做紧凑化：
       整元不显示小数；过千用过 k/万，把 chip 宽度封在 ~110px 以内。
       （不能改成换行：多出来的 48px 会把首屏第一条流水顶破 520px 硬线） */
    const reimbCents = reimbCache.cents
    const reimbTxt = reimbCents >= 100000 ? F.compactYuan(reimbCents) : F.yuan(reimbCents).replace(/\.00$/, '')
    const reimbAmt = reimbCache.count ? ' ¥' + reimbTxt : ''
    /* 有超期垫付时在 chip 上点出来：钱是自己先垫的，压一个月以上多半是忘了催。
       颜色走 --warn-ink（深色主题下也看得见），不新增元素、不加高度。 */
    const odTxt = reimbCache.odCount
      ? ' <span class="tiny" style="color:var(--warn-ink);font-weight:600">· ' + reimbCache.odCount + ' 笔超期</span>'
      : ''
    const chips = types.map(([v, label]) =>
      '<button class="chip' + (f.type === v ? ' on' : '') + '" data-ftype="' + v + '">' + label + '</button>').join('') +
      '<button class="chip" id="reimEntry" title="查看待报销的账目' +
      (reimbCache.odCount ? '；其中 ' + reimbCache.odCount + ' 笔已垫付超过 30 天，合计 ¥' +
        F.yuan(reimbCache.odCents).replace(/\.00$/, '') : '') + '">' +
      ic('receipt') + ' 待报销' + reimbAmt + odTxt + '</button>'
    /* 「筛选」是工具不是过滤条件，放进搜索行做图标按钮：
       一是它和「支出/收入/转账」并排本来就不合语义，二是 chips 行在 390px 下会把它挤出卡片右缘 */
    const fActive = !!(f.tag || f.minAmount || f.maxAmount)
    const filterBtn = '<button class="chip filter-tool' + (st.filterOpen || fActive ? ' on' : '') +
      '" data-fpanel="1" aria-label="筛选" aria-expanded="' + (st.filterOpen ? 'true' : 'false') + '">' +
      ic('filter') + '</button>'
    /* v1.27 我的视图：有视图时才显示一行 chips（一键应用 + 管理）。
       无视图时不占行 —— 筛选栏每一行都在挤「首屏第一条流水 ≤520px」的硬线
       （v4 缺陷 5 的教训），空引导行会把流水顶出首屏。入口在筛选展开区的工具行。 */
    const views = viewsLoad()
    const filterMatch = v => VIEW_FIELDS.every(k => (f[k] == null ? '' : f[k]) === (v.f[k] == null ? '' : v.f[k]))
    const viewRow = views.length
      ? '<div class="chips scroll mask-fade" style="margin-top:8px">' +
        views.map(v => '<button class="chip' + (filterMatch(v) ? ' on' : '') + '" data-vquick="' + v.id + '" title="' + esc(filterSummary(v.f)) + '">' + ic('star') + ' ' + esc(v.name) + '</button>').join('') +
        '<button class="chip" data-vquick-manage="1">' + ic('settings') + ' 管理</button></div>'
      : ''
    const accs = S.accounts()
    const accChips = accs.length > 1 && (st.filterOpen || f.accountId)
      ? '<div class="chips" style="margin-top:8px">' +
        '<button class="chip' + (!f.accountId ? ' on' : '') + '" data-facc="">全部账户</button>' +
        accs.map(a => '<button class="chip' + (f.accountId === a.id ? ' on' : '') + '" data-facc="' + a.id + '">' + esc(a.icon) + ' ' + esc(a.name) + '</button>').join('') +
        '</div>'
      : ''
    /* 从统计页跳转过来时带着分类筛选，这里给一个可清除的提示 chip */
    const catChip = f.categoryId
      ? '<div class="chips" style="margin-top:8px">' +
        '<button class="chip on" data-fcatclear="1">' + ic('tag') + ' ' + esc(S.categoryName(f.categoryId)) + ' ' + ic('close') + '</button>' +
        '</div>'
      : ''
    const panel = st.filterOpen
      ? '<div class="filter-panel">' +
        '<div class="row" style="gap:8px">' +
        '<input id="fMinAmt" class="input" style="height:38px" type="number" min="0" step="0.01" inputmode="decimal" aria-label="最小金额" placeholder="最小金额" value="' + esc(f.minAmount || '') + '">' +
        '<span class="muted">—</span>' +
        '<input id="fMaxAmt" class="input" style="height:38px" type="number" min="0" step="0.01" inputmode="decimal" aria-label="最大金额" placeholder="最大金额" value="' + esc(f.maxAmount || '') + '">' +
        '</div>' +
        '<div class="row" style="gap:8px;margin-top:8px">' +
        '<input id="fTag" aria-label="按标签筛选" class="input grow" style="height:38px" placeholder="按标签筛选，如「聚餐」" value="' + esc(f.tag || '') + '">' +
        '<button class="btn sm" id="fApply" style="flex:none">应用</button>' +
        '<button class="btn sm line" id="fClear" style="flex:none">清空</button>' +
        '<button class="btn sm line" id="fSaveView" aria-label="保存为视图" style="flex:none" title="把当前筛选保存成一键视图">' + ic('star') + '</button>' +
        '</div></div>'
      : ''
    return '<div class="card filter-bar">' +
      '<div class="row"><input id="kwInput" type="search" aria-label="搜索账单" class="input grow" placeholder="搜索备注 / 分类 / 账户 / 金额" value="' + esc(f.keyword) + '">' +
      filterBtn + (toggle || '') + '</div>' +
      '<div class="chips scroll mask-fade" style="margin-top:8px">' + chips + '</div>' + viewRow + catChip + accChips +
      '<div class="chips scroll mask-fade' + (st.filterOpen ? '' : ' hidden') + '" style="margin-top:8px">' +
      (views.length ? '' : '<button class="chip" id="homeViews">' + ic('star') + ' 我的视图</button>') +
      '<button class="chip" id="homeGallery">' + ic('image') + ' 凭证相册</button>' +
      '<button class="chip" id="homeTag">' + ic('tag') + ' 标签</button>' +
      '<button class="chip" id="homeReport">' + ic('chart-bar') + ' 报表中心</button>' +
      '</div>' + panel +
      '</div>'
  }

  /* ---------- 我的视图（v1.27）：把首页筛选组合存成一键报表 ----------
     只存 localStorage（ledger10_views），不进数据库、不参与云同步（硬约束）；
     f 只收白名单字段，应用时先重置再覆盖，行为与「清空筛选」一致、可预期。 */
  const VIEW_KEY = 'ledger10_views'
  const VIEW_FIELDS = ['type', 'accountId', 'categoryId', 'keyword', 'tag', 'minAmount', 'maxAmount', 'reimbursable']
  function viewsLoad() {
    try {
      const arr = JSON.parse(localStorage.getItem(VIEW_KEY) || '[]')
      return Array.isArray(arr) ? arr.filter(v => v && v.name && v.f) : []
    } catch (e) { return [] }
  }
  function viewsSave(list) {
    try { localStorage.setItem(VIEW_KEY, JSON.stringify(list.slice(0, 12))) } catch (e) {}
  }
  function filterActive(f) {
    return !!(f.type || f.accountId || f.categoryId || f.keyword || f.tag ||
      f.minAmount || f.maxAmount || f.reimbursable)
  }
  function filterSummary(f) {
    const parts = []
    if (f.type) parts.push({ expense: '支出', income: '收入', transfer: '转账' }[f.type] || f.type)
    if (f.categoryId) { try { parts.push(S.categoryName(f.categoryId)) } catch (e) {} }
    if (f.accountId) { const a = S.accounts().find(x => x.id === f.accountId); if (a) parts.push(a.name) }
    if (f.keyword) parts.push('“' + f.keyword + '”')
    if (f.tag) parts.push('#' + f.tag)
    if (f.minAmount && f.maxAmount) parts.push('¥' + f.minAmount + '~' + f.maxAmount)
    else if (f.minAmount) parts.push('≥¥' + f.minAmount)
    else if (f.maxAmount) parts.push('≤¥' + f.maxAmount)
    if (f.reimbursable) parts.push('待报销')
    return parts.length ? parts.join(' · ') : '全部记录'
  }
  function applyView(st, id) {
    const v = viewsLoad().find(x => x.id === id)
    if (!v) return
    Object.assign(st.filters, {
      type: '', accountId: null, categoryId: null, keyword: '', tag: '',
      minAmount: '', maxAmount: '', reimbursable: false,
    }, v.f)
    st.filterOpen = false
    closeSheet()
    window.App.renderTab()
  }
  function openViewsSheet(st) {
    const list = viewsLoad()
    const active = filterActive(st.filters)
    const saveRow = active
      ? '<div class="row" style="gap:8px;margin:10px 0 4px">' +
        '<button class="btn line grow" id="viewSaveNow">' + ic('star') + ' 把当前筛选保存为视图</button></div>' +
        '<div class="tiny muted" style="margin:2px 0 8px">将保存：' + esc(filterSummary(st.filters)) + '</div>'
      : '<div class="tiny muted" style="margin:10px 0">先在明细页设置筛选（类型 / 账户 / 分类 / 关键词 / 标签 / 金额），再保存成视图。</div>'
    const items = list.length
      ? list.map(v =>
        '<div class="row" style="gap:8px;padding:9px 0;border-bottom:1px solid var(--line)">' +
        '<div class="grow" style="min-width:0"><b>' + esc(v.name) + '</b>' +
        '<div class="tiny muted" style="margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' +
        esc(filterSummary(v.f)) + '</div></div>' +
        '<button class="btn sm" data-vapply="' + v.id + '" style="flex:none">查看</button>' +
        '<button class="btn sm line" data-vdel="' + v.id + '" style="flex:none" aria-label="删除视图 ' + esc(v.name) + '">' + ic('close') + '</button>' +
        '</div>').join('')
      : '<div class="empty" style="padding:22px 0"><div class="big">' + ic('star') + '</div>' +
        '<div>还没有保存的视图</div><div class="small" style="margin-top:4px">筛选好账目后，在这里一键保存</div></div>'
    openSheet('<div class="sheet-title">我的视图</div>' + saveRow + items)
    const sv = $('#viewSaveNow')
    if (sv) sv.addEventListener('click', () => {
      askText('给这个筛选起个名字（12 字以内）', '', '保存').then(name => {
        if (name == null) return
        const nm = name.trim().slice(0, 12)
        if (!nm) { toast('先给视图起个名字'); return }
        const f = {}
        VIEW_FIELDS.forEach(k => { if (st.filters[k]) f[k] = st.filters[k] })
        const list2 = viewsLoad().filter(x => x.name !== nm)
        list2.unshift({ id: 'v' + Date.now().toString(36), name: nm, f: f, at: Date.now() })
        viewsSave(list2)
        toast('视图「' + nm + '」已保存')
        window.App.renderTab()
        openViewsSheet(st)
      })
    })
    $$('#sheet [data-vapply]').forEach(b =>
      b.addEventListener('click', () => applyView(st, b.getAttribute('data-vapply'))))
    $$('#sheet [data-vdel]').forEach(b =>
      b.addEventListener('click', () => {
        const id = b.getAttribute('data-vdel')
        const v = viewsLoad().find(x => x.id === id)
        confirmBox('删除视图「' + (v ? v.name : '') + '」？账目不受影响。').then(ok => {
          if (!ok) return
          viewsSave(viewsLoad().filter(x => x.id !== id))
          toast('视图已删除')
          window.App.renderTab()
          openViewsSheet(st)
        })
      }))
  }

  /* 明细页工具入口：相册 / 标签 / 报表中心 / 我的视图 */
  function bindHomeTools(st) {
    const rb = $('#reimEntry')
    if (rb) rb.addEventListener('click', () => { Lazy.need('reimb').then(m => m && m.openPanel()) })
    const g = $('#homeGallery')
    if (g) g.addEventListener('click', () => { Lazy.need('insight').then(m => m && m.openGallerySheet()) })
    const t = $('#homeTag')
    if (t) t.addEventListener('click', () => { Lazy.need('insight').then(m => m && m.openTagManager()) })
    const r = $('#homeReport')
    if (r) r.addEventListener('click', () => { Lazy.need('insight').then(m => m && m.openReportCenter()) })
    const w = $('#homeViews')
    if (w) w.addEventListener('click', () => openViewsSheet(st))
    const mg = $('[data-vquick-manage]')
    if (mg) mg.addEventListener('click', () => openViewsSheet(st))
    $$('.filter-bar [data-vquick]').forEach(b =>
      b.addEventListener('click', () => applyView(st, b.getAttribute('data-vquick'))))
  }

  async function loadMore(st) {
    /* 防连点（细节 v1.27.2）：按钮在重绘完成前还挂在页上，快速双击会把
       loaded 加两次、连查两遍。flag 挡住第一轮 renderHome 期间的重复点击。 */
    if (st.loadingMore) return
    st.loadingMore = true
    try {
      /* 分页的正确做法是「扩大本次查询的条数」而不是追加：
         renderHome 会整体重绘并重新查询，若仍按首页条数取，追加的内容会被覆盖掉 */
      st.loaded = (st.loaded || st.pageSize) + st.pageSize
      await renderHome(st)
      if (window.App && window.App.bindContentEvents) window.App.bindContentEvents()
    } finally { st.loadingMore = false }
  }

  /* ---------- 统计 ---------- */
  async function renderStats(st) {
    const seg = '<div class="seg" id="statSeg">' +
      [['month', '本月'], ['year', '本年'], ['decade', '全部']].map(([v, l]) =>
        '<button class="' + (st.statRange === v ? 'on' : '') + '" data-sr="' + v + '">' + l + '</button>').join('') +
      '</div>'
    let body = ''
    try {
      if (st.statRange === 'month') body = await statsMonth(st)
      else if (st.statRange === 'year') body = await statsYear(st)
      else body = await statsDecade(st)
    } catch (e) {
      body = '<div class="empty"><div class="big">' + ic('alert') + '</div>统计失败：' + esc(e.message || '') + '</div>'
    }
    const tools = '<div class="row" style="gap:8px;margin-bottom:12px">' +
      '<button class="btn line grow" id="stReport">' + ic('chart-bar') + ' 报表中心</button>' +
      '<button class="btn line grow" id="stHealth">' + ic('heart') + ' 财务健康度</button>' +
      '</div>'
    $('#content').innerHTML = seg + tools + body
    $$('#statSeg button').forEach(b => {
      b.addEventListener('click', () => {
        const v = b.getAttribute('data-sr')
        st.statRange = v
        /* 一套控件管一个期间（P1-2）：顶部期间栏在统计页是隐藏的，
           这里把 scope 一起改掉，概览卡的结余/支出/收入才会跟着变 */
        st.scope = v === 'year' ? 'year' : v === 'decade' ? 'all' : 'month'
        if (v === 'month' || v === 'year') {
          const now = new Date()
          if (v === 'month' && (st.year !== now.getFullYear())) st.year = now.getFullYear()
          if (v === 'month') st.month = now.getMonth() + 1
        }
        renderStats(st)
        if (window.App && window.App.renderOverview) window.App.renderOverview()
      })
    })
    const stR = $('#stReport')
    if (stR) stR.addEventListener('click', () => { Lazy.need('insight').then(m => m && m.openReportCenter()) })
    const stH = $('#stHealth')
    if (stH) stH.addEventListener('click', () => { Lazy.need('insight').then(m => m && m.openHealth()) })
    /* 终审 3.2：支出结构空态里的「记一笔」 */
    const sea = $('#stEmptyAdd')
    if (sea) sea.addEventListener('click', () => openEditor(null))
    bindBudgetCard()
    /* 年度热力图默认滚到当前月份：自然年日历有 53 列，窄屏只能露出 1 月，
       不滚的话用户看不到当月数据，会误以为「没记账」 */
    const hs = $('#heatScroll')
    if (hs && st.year === new Date().getFullYear()) {
      const m = new Date().getMonth()
      requestAnimationFrame(() => {
        hs.scrollLeft = Math.max(0, Math.round(hs.scrollWidth * (m / 12) - hs.clientWidth / 2))
      })
    }
    /* renderStats 会被「本月/本年/十年」切换直接再次调用，重绘后需要重新绑定
       分类排行跳转、逐月跳转等由 bindContentEvents 负责的交互 */
    if (window.App && window.App.bindContentEvents) window.App.bindContentEvents()
  }

  /* ---------- 资金流向（账户 → 支出分类） ----------
     评审 3.5-2：原先把全表拉进来再用字符串拼 key 建三张映射表。
     现在只取聚合要的三列（服务端按列裁剪，payload 小 3~4 倍），
     链接 key 改成数字组合 (账户+1)*1e6+(分类+1)（null 映射成 0，保证可逆）。 */
  async function flowData(from, to) {
    const { rows } = await S.listTransactions({
      from, to, type: 'expense', limit: 100000, cols: 'account_id,category_id,amount',
    })
    const accMap = new Map()
    const catMap = new Map()
    const links = new Map()
    const K = 1000000
    rows.forEach(t => {
      const cents = F.toCents(t.amount)
      const a = t.account_id == null ? 0 : t.account_id + 1
      const c = t.category_id == null ? 0 : t.category_id + 1
      accMap.set(a, (accMap.get(a) || 0) + cents)
      catMap.set(c, (catMap.get(c) || 0) + cents)
      const k = a * K + c
      links.set(k, (links.get(k) || 0) + cents)
    })
    const accArr = Array.from(accMap.entries()).map(([a0, value]) => {
      const id = a0 - 1
      return {
        key: 'a' + id, id: id,
        name: id < 0 ? '未选账户' : (S.accountName(id) || '账户'), color: '#2f6bff', value: value,
      }
    }).sort((x, y) => y.value - x.value).slice(0, 5)
    const catArr = Array.from(catMap.entries()).map(([c0, value]) => {
      const id = c0 - 1
      const c = id < 0 ? null : S.category(id)
      return { key: 'c' + id, id: id, name: c ? c.name : '未分类', color: c ? c.color : '#e5484d', value: value }
    }).sort((x, y) => y.value - x.value).slice(0, 7)
    const accKeys = new Set(accArr.map(x => x.id + 1))
    const catKeys = new Set(catArr.map(x => x.id + 1))
    const linkArr = []
    links.forEach((value, k) => {
      const a = Math.floor(k / K)
      const c = k % K
      if (accKeys.has(a) && catKeys.has(c)) linkArr.push({ l: 'a' + (a - 1), r: 'c' + (c - 1), value: value })
    })
    return { left: accArr, right: catArr, links: linkArr }
  }

  async function renderFlowCard(st) {
    const C = await charts()
    const { from, to } = periodRange(st)
    let flow
    try { flow = await flowData(from, to) } catch (e) { return '' }
    if (!flow.left.length || !flow.right.length) return ''
    return '<div class="card">' +
      '<div class="between" style="margin-bottom:10px"><b>资金流向</b><span class="small muted">账户 → 支出分类</span></div>' +
      '<div class="chart-scroll">' + C.sankey(flow) + '</div>' +
      '<div class="small muted" style="margin-top:6px">越粗的连线代表花得越多，点击可看金额</div>' +
      '</div>'
  }

  async function statsMonth(st) {
    const C = await charts()
    const from = F.iso(F.monthStart(st.year, st.month))
    const to = F.iso(F.monthEnd(st.year, st.month))
    const prev = new Date(st.year, st.month - 2, 1)
    const pFrom = F.iso(F.monthStart(prev.getFullYear(), prev.getMonth() + 1))
    const pTo = F.iso(F.monthEnd(prev.getFullYear(), prev.getMonth() + 1))
    const [cats, days, pCats, pDays] = await Promise.all([
      S.categorySummary(from, to, 'expense'), S.monthlySummary(from, to),
      S.categorySummary(pFrom, pTo, 'expense'), S.monthlySummary(pFrom, pTo),
    ])
    let expense = 0
    let income = 0
    days.forEach(d => { expense += F.toCents(d.expense); income += F.toCents(d.income) })
    let pExpense = 0
    let pIncome = 0
    pDays.forEach(d => { pExpense += F.toCents(d.expense); pIncome += F.toCents(d.income) })
    const items = cats.filter(c => c.category_id != null).map(c => {
      const cat = S.category(c.category_id)
      return { name: cat ? cat.name : '未分类', value: F.toCents(c.total), color: cat ? cat.color : '#8a93a6', id: c.category_id }
    }).sort((a, b) => b.value - a.value)

    const flowCard = await renderFlowCard(st)
    const budgetCard = await budgetExecCard(st, expense, true)
    const dnum = new Date(st.year, st.month, 0).getDate()
    const passed = (new Date() >= F.monthStart(st.year, st.month) && new Date() < F.monthEnd(st.year, st.month))
      ? new Date().getDate() : dnum

    /* 环比卡片（一木式结论） */
    const momLine = (label, cur, prevV, isExpense) => {
      if (!prevV) return '<div class="kv"><span>' + label + '</span><span class="muted small">上月无数据</span></div>'
      const diff = cur - prevV
      const pct = Math.round(diff / prevV * 100)
      const up = diff > 0
      const bad = isExpense ? up : !up
      return '<div class="kv"><span>' + label + '</span><span class="num" style="color:' + (bad ? 'var(--expense)' : 'var(--income)') + '">' +
        (up ? '↑' : '↓') + ' ' + Math.abs(pct) + '%（' + (up ? '+' : '-') + F.money(Math.abs(diff)) + '）</span></div>'
    }
    /* 分类异动：比上月涨得最多的 3 类 */
    const pMap = {}
    pCats.forEach(c => { if (c.category_id != null) pMap[c.category_id] = F.toCents(c.total) })
    const movers = items.map(it => ({ name: it.name, diff: it.value - (pMap[it.id] || 0), value: it.value, prev: pMap[it.id] || 0 }))
      .filter(m => m.diff !== 0)
      .sort((a, b) => b.diff - a.diff)
      .slice(0, 3)
    const moverHtml = movers.length
      ? movers.map(m => '<div class="kv"><span>' + esc(m.name) + '</span><span class="num" style="color:' + (m.diff > 0 ? 'var(--expense)' : 'var(--income)') + '">' +
          (m.diff > 0 ? '↑ +' : '↓ -') + F.money(Math.abs(m.diff)) + '</span></div>').join('')
      : '<div class="small muted">与上月持平</div>'

    /* 分类预算进度（本月） */
    const monthKey = F.monthKey(new Date(st.year, st.month - 1, 1))
    const catBudgetRows = S.rootCategories('expense').map(c => {
      const b = S.budgetOf(monthKey, c.id)
      if (b == null || F.toCents(b) <= 0) return null
      const spentItem = items.find(it => {
        const cat = S.category(it.id)
        return cat && (cat.id === c.id || cat.parent_id === c.id)
      })
      /* 含子分类合计 */
      let spent = 0
      items.forEach(it => {
        const cat = S.category(it.id)
        if (cat && (cat.id === c.id || cat.parent_id === c.id)) spent += it.value
      })
      const total = F.toCents(b)
      const pct = Math.min(100, total ? spent / total * 100 : 0)
      const cls = spent > total ? 'over' : pct > 80 ? 'warn' : ''
      return '<div style="margin-bottom:10px">' +
        '<div class="row" style="font-size:13px;justify-content:space-between"><span>' + esc(c.icon) + ' ' + esc(c.name) + '</span>' +
        '<span class="num small muted">¥' + F.yuan(spent) + ' / ¥' + F.yuan(total) + '</span></div>' +
        '<div class="progress ' + cls + '" style="margin-top:4px"><i style="width:' + pct + '%"></i></div></div>'
    }).filter(Boolean).join('')

    /* 预算卡移到最后（P1-2）：进统计页先看到「钱花在哪」的图，
       预算执行是看完结构之后才关心的第二层信息 */
    return '<div class="card">' +
      (items.length
        ? '<div class="between" style="margin-bottom:10px"><b>支出结构</b><span class="small muted">共 ' + items.length + ' 类</span></div>' + C.donut(items)
        : /* 终审 3.2 / 细节 11：空态时藏起「共 0 类」（像数据而不是空态），
             压到 80px 以内，并把「记一笔」放进空态当动作 */
          '<div class="between" style="margin-bottom:10px"><b>支出结构</b></div>' +
          '<div class="empty" style="padding:14px 8px">本月还没有支出记录<br>' +
          '<button class="btn sm line" id="stEmptyAdd" style="margin-top:10px">记一笔</button></div>') +
      '</div>' +
      '<div class="card">' +
      '<div class="between" style="margin-bottom:6px"><b>环比上月</b><span class="small muted">' + (prev.getMonth() + 1) + '月 → ' + st.month + '月</span></div>' +
      /* 终审 3.2：上月整月无记录时，两行「上月无数据」+ Top3 合并成一句人话 */
      ((pExpense > 0 || pIncome > 0)
        ? momLine('支出', expense, pExpense, true) +
          momLine('收入', income, pIncome, false) +
          '<div style="margin-top:6px;margin-bottom:2px" class="small muted">分类异动 Top3</div>' + moverHtml
        : '<div class="small muted">上月没有记录，下个月就能看到环比</div>') +
      '</div>' +
      (catBudgetRows
        ? '<div class="card"><div class="between" style="margin-bottom:10px"><b>分类预算</b><span class="small muted">本月进度</span></div>' + catBudgetRows + '</div>'
        : '') +
      '<div class="card">' +
      '<div class="between" style="margin-bottom:10px"><b>分类排行</b></div>' +
      (items.length ? C.barList(items.slice(0, 12)) : '<div class="small muted">暂无数据</div>') +
      '</div>' +
      flowCard +
      '<div class="card">' +
      '<div class="kv"><span>本月支出</span><b class="num" style="color:var(--expense)">¥' + F.yuan(expense) + '</b></div>' +
      '<div class="kv"><span>本月收入</span><b class="num" style="color:var(--income)">¥' + F.yuan(income) + '</b></div>' +
      '<div class="kv"><span>日均支出</span><b class="num">¥' + F.yuan(Math.round(expense / Math.max(passed, 1))) + '</b></div>' +
      '</div>' + budgetCard
  }

  async function statsYear(st) {
    const C = await charts()
    const from = F.iso(new Date(st.year, 0, 1))
    const to = F.iso(new Date(st.year + 1, 0, 1))
    const [rows, cats] = await Promise.all([S.monthlySummary(from, to), S.categorySummary(from, to, 'expense')])
    const byMonth = {}
    rows.forEach(r => { byMonth[r.month_key] = r })
    const trendData = []
    for (let m = 1; m <= 12; m++) {
      const key = st.year + '-' + F.pad2(m)
      const r = byMonth[key]
      trendData.push({ label: m + '月', income: r ? F.toCents(r.income) : 0, expense: r ? F.toCents(r.expense) : 0 })
    }
    const items = cats.filter(c => c.category_id != null).map(c => {
      const cat = S.category(c.category_id)
      return { name: cat ? cat.name : '未分类', value: F.toCents(c.total), color: cat ? cat.color : '#8a93a6', id: c.category_id }
    }).sort((a, b) => b.value - a.value)
    const flowCard = await renderFlowCard(st)
    /* 月均口径：当年只统计到当前月份，避免「今年才 10 月却除以 12」把均值拉低 */
    const nowD = new Date()
    const isCurYear = st.year === nowD.getFullYear()
    const monthCount = isCurYear ? (nowD.getMonth() + 1) : 12
    const avgLabel = isCurYear ? '月均支出（1–' + monthCount + '月）' : '月均支出'
    let yExpense = 0
    let yIncome = 0
    rows.forEach(r => { yExpense += F.toCents(r.expense); yIncome += F.toCents(r.income) })

    /* 只需要五列，按列裁剪后同样拉 2 万行，payload 小一半以上（3.5-2） */
    const res = await S.listTransactions({
      from, to, limit: 20000, cols: 'amount,txn_type,note,category_id,occurred_at',
    })
    const txns = res.rows
    let biggest = null
    const daySet = {}
    const monthExp = {}
    txns.forEach(t => {
      const c = F.toCents(t.amount)
      if (t.txn_type === 'expense') {
        if (!biggest || c > biggest.cents) biggest = { cents: c, note: t.note || S.categoryName(t.category_id), day: F.isoDay(t.occurred_at) }
        const mk = F.monthOf(t.occurred_at)
        monthExp[mk] = (monthExp[mk] || 0) + c
      }
      if (t.txn_type !== 'transfer') daySet[F.isoDay(t.occurred_at)] = true
    })
    let topMonth = null
    Object.keys(monthExp).forEach(k => { if (!topMonth || monthExp[k] > topMonth.v) topMonth = { k, v: monthExp[k] } })
    /* 连续记账天数（截至今天/年末往前推） */
    let streak = 0
    {
      const end = new Date(Math.min(new Date().getTime(), F.monthEnd(st.year, 12).getTime()))
      const d = new Date(end)
      if (!daySet[F.dstr(d)]) d.setDate(d.getDate() - 1) /* 今天还没记不算断 */
      while (daySet[F.dstr(d)]) { streak++; d.setDate(d.getDate() - 1) }
    }
    const topCat = items[0]
    const reportHtml = txns.length
      ? '<div class="report-hero">' +
        '<div class="sub">' + st.year + ' 年度账单</div>' +
        '<div class="big-num num">¥' + F.yuan(yExpense) + '</div>' +
        '<div class="sub">全年支出 · 收入 ¥' + F.yuan(yIncome) + '</div>' +
        '<div class="report-grid" style="margin-top:12px">' +
        '<div class="report-cell"><div class="k">记账天数</div><div class="v num">' + Object.keys(daySet).length + ' 天</div></div>' +
        '<div class="report-cell"><div class="k">连续记账</div><div class="v num">' + streak + ' 天</div></div>' +
        '<div class="report-cell"><div class="k">最大单笔支出</div><div class="v num" style="font-size:14px">¥' + (biggest ? F.yuan(biggest.cents) : '0.00') + '</div>' +
        '<div class="k ellipsis">' + (biggest ? esc(biggest.note) + ' · ' + biggest.day.slice(5) : '') + '</div></div>' +
        '<div class="report-cell"><div class="k">花钱最多的月份</div><div class="v num">' + (topMonth ? Number(topMonth.k.slice(5)) + '月' : '—') + '</div>' +
        '<div class="k">' + (topCat ? '最爱花在 ' + esc(topCat.name) : '') + '</div></div>' +
        '</div></div>'
      : ''

    /* 无数据的月份显示灰色「—」而不是红绿 0.00，避免整片零值噪音 */
    const cellV = (val, color) =>
      '<div class="v num" style="color:' + (val > 0 ? color : 'var(--sub)') + ';opacity:' + (val > 0 ? '1' : '.5') + '">' +
      (val > 0 ? F.yuan(val) : '—') + '</div>'
    const grid = '<div class="year-grid">' + trendData.map((d, i) => {
      const mm = st.year + '-' + F.pad2(i + 1)
      return '<div class="year-cell" data-month="' + mm + '"><div class="m">' + (i + 1) + '月</div>' +
        cellV(d.expense, 'var(--expense)') + cellV(d.income, 'var(--income)') + '</div>'
    }).join('') + '</div>'

    return reportHtml +
      '<div class="card">' +
      '<div class="between" style="margin-bottom:6px"><b>' + st.year + ' 年月度趋势</b>' +
      '<span class="tiny muted"><i style="display:inline-block;width:8px;height:8px;border-radius:2px;background:var(--income)"></i> 收入　<i style="display:inline-block;width:8px;height:8px;border-radius:2px;background:var(--expense)"></i> 支出</span></div>' +
      C.trend(trendData) + '</div>' +
      '<div class="card"><div class="between" style="margin-bottom:10px"><b>年度支出结构</b></div>' +
      (items.length ? C.donut(items) : '<div class="small muted">暂无数据</div>') + '</div>' +
      '<div class="card"><div class="between" style="margin-bottom:10px"><b>逐月明细</b><span class="small muted">点击可跳转</span></div>' + grid + '</div>' +
      flowCard +
      '<div class="card">' +
      '<div class="kv"><span>全年支出</span><b class="num" style="color:var(--expense)">¥' + F.yuan(yExpense) + '</b></div>' +
      '<div class="kv"><span>全年收入</span><b class="num" style="color:var(--income)">¥' + F.yuan(yIncome) + '</b></div>' +
      '<div class="kv"><span>' + avgLabel + '</span><b class="num">¥' + F.yuan(Math.round(yExpense / monthCount)) + '</b></div>' +
      '</div>'
  }

  async function statsDecade(st) {
    const C = await charts()
    const nowYear = new Date().getFullYear()
    const fromYear = nowYear - 9
    const from = F.iso(new Date(fromYear, 0, 1))
    const to = F.iso(new Date(nowYear + 1, 0, 1))
    const rows = await S.monthlySummary(from, to)
    const byYear = {}
    rows.forEach(r => {
      const y = r.month_key.slice(0, 4)
      byYear[y] = byYear[y] || { income: 0, expense: 0, months: 0 }
      byYear[y].income += F.toCents(r.income)
      byYear[y].expense += F.toCents(r.expense)
      byYear[y].months++
    })
    const trendData = []
    for (let y = fromYear; y <= nowYear; y++) {
      const v = byYear[String(y)] || { income: 0, expense: 0 }
      trendData.push({ label: String(y).slice(2) + '年', income: v.income, expense: v.expense })
    }

    /* 热力图：当前年份每日支出 */
    const hFrom = F.iso(new Date(st.year, 0, 1))
    const hTo = F.iso(new Date(st.year + 1, 0, 1))
    const res = await S.listTransactions({ from: hFrom, to: hTo, limit: 5000, cols: 'txn_type,occurred_at,amount' })
    const daily = {}
    res.rows.forEach(t => {
      if (t.txn_type !== 'expense') return
      const k = F.isoDay(t.occurred_at)
      daily[k] = (daily[k] || 0) + F.toCents(t.amount)
    })

    const yearRows = Object.keys(byYear).sort().map(y => {
      const v = byYear[y]
      return '<div class="kv"><span>' + y + ' 年</span>' +
        '<span><b class="num" style="color:var(--expense)">¥' + F.yuan(v.expense) + '</b>' +
        ' <span class="muted">/</span> <b class="num" style="color:var(--income)">¥' + F.yuan(v.income) + '</b></span></div>'
    }).join('')

    return '<div class="card">' +
      '<div class="between" style="margin-bottom:6px"><b>近十年收支趋势</b><span class="tiny muted">单位：元</span></div>' +
      C.trend(trendData) + '</div>' +
      '<div class="card"><div class="between" style="margin-bottom:10px"><b>' + st.year + ' 年支出日历</b>' +
      '<span class="tiny muted">颜色越深花得越多</span></div>' +
      C.heatmap(st.year, daily) + '</div>' +
      '<div class="card"><div class="between" style="margin-bottom:6px"><b>年度汇总</b></div>' +
      (yearRows || '<div class="small muted">暂无数据</div>') + '</div>'
  }

  /* ---------- 攒钱目标 × 账户联动 ----------
     目标表结构不可改（无法加列），关联关系存本机 localStorage。
     auto=true 时目标进度自动跟随关联账户余额（封顶在目标金额）。 */
  const GOALLINK_KEY = 'ledger10_goallink'
  function goalLinks() {
    try { return JSON.parse(localStorage.getItem(GOALLINK_KEY) || '{}') || {} } catch (e) { return {} }
  }
  function goalLink(id) { return goalLinks()[String(id)] || null }
  function setGoalLink(id, link) {
    const m = goalLinks()
    if (!link || !link.accountId) delete m[String(id)]
    else m[String(id)] = link
    try { localStorage.setItem(GOALLINK_KEY, JSON.stringify(m)) } catch (e) { /* 忽略 */ }
  }
  /* 攒钱目标的「每月自动存入」配置：只存本机（不改表结构）。
     每次打开应用补记该补的月份，和手动存入同一个口径（只改进度，不动账户余额）。 */
  const GOALAUTO_KEY = 'ledger10_goalauto'
  function goalAutoAll() {
    try { return JSON.parse(localStorage.getItem(GOALAUTO_KEY) || '{}') || {} } catch (e) { return {} }
  }
  function setGoalAuto(id, cfg) {
    const m = goalAutoAll()
    if (!cfg || !(Number(cfg.amount) > 0)) delete m[String(id)]
    else m[String(id)] = cfg
    try { localStorage.setItem(GOALAUTO_KEY, JSON.stringify(m)) } catch (e) { /* 忽略 */ }
  }
  async function applyGoalAuto() {
    const m = goalAutoAll()
    const keys = Object.keys(m)
    if (!keys.length) return 0
    const goals = S.listGoals() || []
    const today = new Date()
    today.setHours(0, 0, 0, 0)
    let made = 0
    for (const key of keys) {
      const cfg = m[key]
      const g = goals.find(x => String(x.id) === key)
      if (!g || g.done) continue
      const cents = F.toCents(cfg.amount)
      if (!(cents > 0)) continue
      let cursor = cfg.last ? new Date(cfg.last + 'T00:00:00') : today
      for (let guard = 0; guard < 12; guard++) {
        const next = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1)
        if (next > today) break
        try { await S.goalDeposit(g.id, cents) } catch (e) { break }
        cursor = next
        made++
      }
      cfg.last = F.dstr(cursor)
    }
    try { localStorage.setItem(GOALAUTO_KEY, JSON.stringify(m)) } catch (e) { /* 忽略 */ }
    return made
  }

  /* 反向推算：按目标金额与期限算每月该存多少；再按「当前速度」反推预计达成月份，
     跟目标日期差几个月也一并说出来 —— 这就是 YNAB Targets 那句「晚 3 个月」。 */
  function goalAdvice(g, saved) {
    const target = F.toCents(g.target_amount)
    const remain = Math.max(0, target - saved)
    if (g.done || remain <= 0) return ''
    const head = '还差 <b>¥' + F.yuan(remain) + '</b>'
    const t0 = Date.parse(g.created_at || '')
    let rate = 0
    if (isFinite(t0) && saved > 0 && Date.now() > t0) {
      rate = saved / Math.max(1, (Date.now() - t0) / (86400000 * 30.4))
    }
    const etaMonths = rate > 0 ? Math.max(1, Math.ceil(remain / rate)) : 0
    const eta = new Date()
    if (etaMonths) eta.setMonth(eta.getMonth() + etaMonths)
    const etaLabel = eta.getFullYear() + '-' + F.pad2(eta.getMonth() + 1)
    if (g.deadline) {
      const dl = new Date(String(g.deadline).slice(0, 10) + 'T00:00:00')
      if (!isNaN(dl)) {
        const today = new Date(); today.setHours(0, 0, 0, 0)
        const days = Math.ceil((dl - today) / 86400000)
        if (days <= 0) return head + '，目标日期已过'
        const need = Math.max(1, Math.ceil(days / 30.4))
        let out = head + ' · 每月存 <b>¥' + F.yuan(Math.ceil(remain / need)) + '</b> 可赶上 ' + F.dstr(dl)
        if (etaMonths) {
          const late = etaMonths - need
          out += ' · 按当前速度预计 <b>' + etaLabel + '</b>' + (late > 0 ? '，晚 ' + late + ' 个月' : '，来得及')
        }
        return out
      }
    }
    if (etaMonths) return head + ' · 按当前速度每月约存 ¥' + F.yuan(Math.round(rate)) + '，预计 <b>' + etaLabel + '</b> 达成'
    return head + ' · 填个目标日期，就能算出每月该存多少'
  }

  /* ---------- 资产 ---------- */
  async function renderAssets(st) {
    /* wealth.js 是懒加载模块（借贷 / 对账 / 预算 / 信用卡），
       首屏绘制完成后由 Lazy 预取；这里 await 一次，之后全程用 W。 */
    const W = await Lazy.need('wealth')
    const list = await S.accountBalances()
    /* 多币种：总资产按基准币种折算，账户行保留原币种金额 */
    const base = F.baseCurrency()
    let total = 0
    let foreignCount = 0
    list.forEach(x => {
      const cur = x.account.currency || base
      if (cur !== base) foreignCount++
      total += F.toBase(x.balance, cur)
    })
    /* 净资产趋势：有本机每日快照就用真实历史，没有才回退按月倒推。
       total 一并传入，图上最后一点恒等于上面的大数字，也顺手刷新今天的快照。 */
    const Nw = await Lazy.need('networth')
    const C = await charts()
    const [netRes, cards, anyTxn] = await Promise.all([
      (Nw ? Nw.series(12, total) : S.netWorthSeries(12)).catch(() => ({ points: [], mode: 'monthly' })),
      W ? W.listCards(list).catch(() => []) : Promise.resolve([]),
      S.listTransactions({ limit: 1 }).catch(() => null),
    ])
    const netSeries = (netRes && netRes.points) || []
    const netMode = (netRes && netRes.mode) || 'monthly'
    /* 终审 3.3：净值趋势的展示条件从「非零」放宽到「非零 或 记满 5 笔」——
       一天记 10 笔但净额正好抵平的用戶不该看空图 */
    const txnTotal = anyTxn && anyTxn.total ? anyTxn.total : 0
    const cardMap = {}
    cards.forEach(c => { cardMap[c.account.id] = c })
    const baseSym = F.currencySym(base)
    const debtTotal = list.reduce((s, x) => {
      if (!W || !W.isDebtAccount(x.account)) return s
      const v = x.account.kind === W.LOAN_IN ? Math.max(0, -x.balance) : Math.max(0, x.balance)
      return s + F.toBase(v, x.account.currency || base)
    }, 0)
    const rows = list.map(x => {
      const a = x.account
      const debt = W ? W.isDebtAccount(a) : false
      const card = cardMap[a.id]
      const cur = a.currency || base
      const isForeign = cur !== base
      const kindLabel = window.ACCOUNT_KIND_LABEL[a.kind] || '账户'
      const sub = ((kindLabel && a.name !== kindLabel) ? kindLabel : '') +
        (isForeign ? ' · ' + cur : '') +
        (card && card.limit > 0 ? ' · 可用 ¥' + F.yuan(card.available) : '') +
        (card && card.dueDay && card.used > 0 ? ' · 还款日 ' + card.dueDay + ' 号' : '')
      const amtColor = x.balance < 0 ? 'var(--expense)' : 'var(--text)'
      const amtHtml = isForeign
        ? '<div style="text-align:right"><div class="num" style="font-weight:700;color:' + amtColor + '">' +
            F.moneySym(x.balance, F.currencySym(cur)) + '</div>' +
          '<div class="tiny muted">≈ ' + baseSym + F.yuan(F.toBase(x.balance, cur)) + '</div></div>'
        : '<div class="num" style="font-weight:700;color:' + amtColor + '">' + F.moneySym(x.balance, baseSym) + '</div>'
      return '<div class="list-item">' +
        '<div class="ico">' + esc(a.icon || '💰') + '</div>' +
        '<div class="grow"><div>' + esc(a.name) +
        (debt ? ' <span class="pill ' + (a.kind === W.LOAN_IN ? 'pill-exp' : 'pill-inc') + '">' +
          (a.kind === W.LOAN_IN ? '我欠别人' : '别人欠我') + '</span>' : '') + '</div>' +
        '<div class="small muted">' + sub + '</div></div>' +
        amtHtml +
        /* 终审 3.3 / 细节 5：0 余额没有可对的账，隐藏「对账」（整行也不再放一个空动作） */
        (debt || x.balance === 0 ? '' : '<button class="btn sm line" data-recon="' + a.id + '" style="flex:none">对账</button>') +
        '</div>'
    }).join('')

    /* 攒钱目标 —— 先做一次「自动跟随」同步，再渲染 */
    const balMap = {}
    list.forEach(x => { balMap[x.account.id] = x.balance })
    const accById = {}
    S.allAccounts().forEach(a => { accById[a.id] = a })
    const goals0 = S.listGoals()
    let synced = false
    for (const g of goals0) {
      const lk = goalLink(g.id)
      if (!lk || !lk.auto || !lk.accountId) continue
      const b = balMap[lk.accountId]
      if (b == null) continue
      const tgt = F.toCents(g.target_amount)
      const next = Math.max(0, Math.min(tgt, b))
      if (Math.abs(next - F.toCents(g.saved_amount)) >= 1) {
        try {
          await S.updateGoal(g.id, { saved_amount: next / 100, done: next >= tgt && tgt > 0 })
          synced = true
        } catch (e) { /* 同步失败不阻塞渲染 */ }
      }
    }
    const goals = synced ? S.listGoals() : goals0

    const goalHtml = goals.map(g => {
      const target = F.toCents(g.target_amount)
      const saved = F.toCents(g.saved_amount)
      const pct = target > 0 ? Math.min(100, saved / target * 100) : 0
      const lk = goalLink(g.id)
      const linkedAcc = lk && lk.accountId ? accById[lk.accountId] : null
      const linkedCur = linkedAcc ? (linkedAcc.currency || base) : base
      const advice = goalAdvice(g, saved)
      const linkLine = linkedAcc
        ? '<div class="row" style="gap:6px;margin-top:4px;align-items:center">' +
          '<span class="small muted grow" style="min-width:0;overflow-wrap:anywhere">' + ic('link') + ' 「' + esc(linkedAcc.name) + '」' +
          F.moneySym(balMap[linkedAcc.id] || 0, F.currencySym(linkedCur)) +
          (lk.auto ? ' · 自动跟随' : ' · 差 ¥' + F.yuan(Math.max(0, target - Math.max(0, balMap[linkedAcc.id] || 0)))) +
          '</span>' +
          (lk.auto ? '' : '<button class="btn sm ghost" data-gsync="' + g.id + '" style="flex:none;padding:2px 8px">同步</button>') +
          '</div>'
        : ''
      return '<div class="goal-card">' +
        '<div class="top"><span style="font-size:20px">' + esc(g.icon || '🎯') + '</span>' +
        '<div class="grow"><div class="name">' + esc(g.name) + (g.done ? ' <span class="goal-done">已达成</span>' : '') + '</div>' +
        '<div class="deadline">' + (g.deadline ? '目标日期 ' + esc(String(g.deadline).slice(0, 10)) : '无期限') + '</div></div>' +
        '<div class="num" style="font-weight:700">' + baseSym + F.yuan(saved) + '<span class="muted small"> / ' + baseSym + F.yuan(target) + '</span></div></div>' +
        '<div class="progress' + (g.done ? '' : pct > 80 ? ' warn' : '') + '"><i style="width:' + pct + '%;' + (g.done ? 'background:var(--income)' : '') + '"></i></div>' +
        linkLine +
        (advice ? '<div class="small muted" style="margin-top:4px">' + advice + '</div>' : '') +
        '<div class="row" style="gap:8px;margin-top:8px">' +
        '<button class="btn sm ghost grow" data-gdep="' + g.id + '">存入</button>' +
        '<button class="btn sm line grow" data-gwd="' + g.id + '">取出</button>' +
        '<button class="btn sm line grow" data-gedit="' + g.id + '">' + (linkedAcc ? '设置' : '关联') + '</button>' +
        '<button class="btn sm danger" data-gdel="' + g.id + '" style="flex:none">删</button>' +
        '</div></div>'
    }).join('')

    $('#content').innerHTML =
      '<div class="card">' +
      '<div class="between" style="margin-bottom:8px"><b>净资产</b>' +
      '<span class="ic-info" title="净资产 = 全部账户余额（含负债）之和，与「本月结余」不是同一口径">' + ic('info') + '</span>' +
      '<button class="btn sm ghost" id="fxBtn" style="padding:2px 10px">' + ic('exchange') + ' ' +
      (foreignCount ? base + ' 折算 · ' + foreignCount + ' 个外币账户' : '汇率设置') + '</button></div>' +
      '<div style="font-size:26px;font-weight:700" class="num" id="netWorthVal">' + baseSym + F.yuan(total) + '</div>' +
      (debtTotal > 0 ? '<div class="small muted" style="margin-top:4px">含未结清的借入借出 ' + baseSym + F.yuan(debtTotal) + '</div>' : '') +
      '</div>' +
      ((netSeries.length && netSeries.some(p => p.value !== 0)) || txnTotal >= 5
        ? '<div class="card"><div class="between" style="margin-bottom:6px"><b>净资产趋势</b>' +
          '<span class="tiny muted">近 12 个月' + (netMode === 'snapshot' ? ' · 每日快照' : ' · 按月推算') +
          (foreignCount ? ' · 折算为 ' + base : '') + '</span></div>' + C.line(netSeries) + '</div>'
        : '<div class="card"><div class="between" style="margin-bottom:6px"><b>净资产趋势</b></div>' +
          '<div class="empty" style="padding:20px 8px">记一笔，这里会出现净值趋势</div></div>') +
      '<div class="card" style="padding:0">' + (rows || '<div class="empty" style="padding:24px">还没有账户</div>') + '</div>' +
      '<div style="margin-bottom:12px">' +
      '<div class="row" style="gap:8px">' +
      '<button class="btn line grow" id="addAccountBtn">＋ 新建账户</button>' +
      '<button class="btn grow" id="transferBtn">账户转账</button>' +
      '</div>' +
      '<div class="row" style="gap:8px;margin-top:8px">' +
      '<button class="btn sm line grow" id="debtBtn">' + ic('users') + ' 借入借出</button>' +
      '<button class="btn sm line grow" id="cardBtn">' + ic('credit-card') + ' 信用卡</button>' +
      '<button class="btn sm line grow" id="budgetCenterBtn">' + ic('target') + ' 预算</button>' +
      '</div>' +
      '</div>' +
      '<div class="card">' +
      '<div class="between" style="margin-bottom:' + (goals.length ? '10' : '0') + 'px"><b>攒钱目标</b>' +
      '<button class="btn sm ghost" id="addGoalBtn">＋ 新目标</button></div>' +
      (goalHtml || '<div class="small muted" style="margin-top:8px">还没目标。设一个「旅行基金」或「换手机」，每存一笔都能看到进度。</div>') +
      '</div>'
    $('#addAccountBtn').addEventListener('click', openAccountEditor)
    $('#transferBtn').addEventListener('click', () => openEditor(null, 'transfer'))
    $('#debtBtn').addEventListener('click', () => { Lazy.need('wealth').then(m => m && m.openDebtSheet()) })
    $('#cardBtn').addEventListener('click', () => { Lazy.need('wealth').then(m => m && m.openCardSheet()) })
    $('#budgetCenterBtn').addEventListener('click', () => { Lazy.need('wealth').then(m => m && m.openBudgetCenter()) })
    $$('#content [data-recon]').forEach(b => {
      b.addEventListener('click', () => {
        Lazy.need('wealth').then(m => m && m.openReconcile(Number(b.getAttribute('data-recon'))))
      })
    })
    $('#addGoalBtn').addEventListener('click', () => openGoalEditor())
    const fxB = $('#fxBtn')
    if (fxB) fxB.addEventListener('click', () => openFxSettings())
    $$('#content [data-gdep]').forEach(b => {
      b.addEventListener('click', () => openGoalDeposit(Number(b.getAttribute('data-gdep')), 1))
    })
    $$('#content [data-gwd]').forEach(b => {
      b.addEventListener('click', () => openGoalDeposit(Number(b.getAttribute('data-gwd')), -1))
    })
    $$('#content [data-gdel]').forEach(b => {
      b.addEventListener('click', async () => {
        const gid = Number(b.getAttribute('data-gdel'))
        if (!await UI.confirm('删除这个攒钱目标？')) return
        await S.deleteGoal(gid)
        setGoalLink(gid, null)
        toast('已删除')
        renderAssets(st)
      })
    })
    $$('#content [data-gedit]').forEach(b => {
      b.addEventListener('click', () => openGoalEditor(Number(b.getAttribute('data-gedit'))))
    })
    $$('#content [data-gsync]').forEach(b => {
      b.addEventListener('click', async () => {
        const gid = Number(b.getAttribute('data-gsync'))
        const g = S.listGoals().find(x => x.id === gid)
        const lk = goalLink(gid)
        if (!g || !lk) return
        const b0 = (balMap[lk.accountId] != null) ? balMap[lk.accountId] : 0
        const tgt = F.toCents(g.target_amount)
        const next = Math.max(0, Math.min(tgt, b0))
        try {
          await S.updateGoal(gid, { saved_amount: next / 100, done: next >= tgt && tgt > 0 })
          toast('已同步为账户余额')
          renderAssets(st)
        } catch (e) { toast('同步失败') }
      })
    })
  }

  /* 目标编辑器已搬进 wealth.js（攒钱目标是理财模块的事，也顺带省首屏预算） */
  function openGoalEditor(id) { return Lazy.need('wealth').then(m => m && m.openGoalEditor(id)) }

  function openGoalDeposit(id, sign) {
    const g = S.listGoals().find(x => x.id === id) || S.state.goals.find(x => x.id === id)
    if (!g) return
    const lk = goalLink(g.id)
    const la = lk && lk.accountId ? S.allAccounts().find(a => a.id === lk.accountId) : null
    const autoNote = (la && lk.auto)
      ? '<div class="small" style="color:var(--warn,#e08b00);margin-bottom:8px">该目标已开启「自动跟随」，下次打开资产页会用「' + esc(la.name) + '」的余额覆盖这里的手动调整。</div>'
      : (la ? '<div class="small muted" style="margin-bottom:8px">关联账户：「' + esc(la.name) + '」</div>' : '')
    openSheet(
      '<div class="sheet-head"><span class="sheet-title">' + (sign > 0 ? '存入' : '取出') + ' · ' + esc(g.name) + '</span>' +
      '<button id="gdClose" class="btn sm line">关闭</button></div>' +
      '<div class="small muted" style="margin-bottom:8px">已存 ¥' + F.yuan(F.toCents(g.saved_amount)) + ' / 目标 ¥' + F.yuan(F.toCents(g.target_amount)) + '（不影响账户余额与收支统计）</div>' +
      autoNote +
      '<div class="field"><label>金额（元）</label><input id="gdAmt" class="input" type="number" step="0.01" min="0.01" inputmode="decimal" placeholder="100"></div>' +
      '<div class="err" id="gdErr"></div>' +
      '<button class="btn block" id="gdSave">确认' + (sign > 0 ? '存入' : '取出') + '</button>'
    )
    $('#gdClose').addEventListener('click', closeSheet)
    $('#gdSave').addEventListener('click', () => guardBtn($('#gdSave'), async () => {
      const v = Number($('#gdAmt').value)
      if (!v || v <= 0) { $('#gdErr').textContent = '请输入大于 0 的金额'; return }
      if (sign < 0 && v > Number(g.saved_amount)) { $('#gdErr').textContent = '取出不能超过已存金额'; return }
      try {
        await S.goalDeposit(id, sign * v)
        closeSheet()
        toast(sign > 0 ? '已存入，离目标更近了' : '已取出')
        window.App.renderTab()
      } catch (e) { $('#gdErr').textContent = '操作失败' }
    }))
  }

  function openAccountEditor() {
    /* 借入 / 借出账户由「借入借出」统一创建，这里不暴露，避免余额方向搞反 */
    const kinds = Object.keys(window.ACCOUNT_KIND_LABEL).filter(k => k !== 'loan_in' && k !== 'loan_out')
    openSheet(
      '<div class="sheet-head"><span class="sheet-title">新建账户</span><button id="accClose" class="btn sm line">关闭</button></div>' +
      '<div class="field"><label>名称</label><input id="accName" class="input" placeholder="如：招行储蓄卡" maxlength="20"></div>' +
      '<div class="field"><label>类型</label><div class="chips" id="accKinds">' +
      kinds.map((k, i) => '<button class="chip' + (i === 0 ? ' on' : '') + '" data-kind="' + k + '">' + window.ACCOUNT_KIND_LABEL[k] + '</button>').join('') +
      '</div></div>' +
      '<div class="field"><label>币种</label><select id="accCur" class="select">' +
      F.CURRENCIES.map(c => '<option value="' + c.code + '"' + (c.code === F.baseCurrency() ? ' selected' : '') + '>' +
        c.code + ' · ' + c.name + '</option>').join('') +
      '</select></div>' +
      '<div class="field"><label>期初余额</label><input id="accInit" class="input" type="number" step="0.01" value="0" inputmode="decimal"></div>' +
      '<div class="field"><label>图标（emoji）</label><input id="accIcon" class="input" value="💰" maxlength="4"></div>' +
      '<div class="err" id="accErr"></div>' +
      '<button class="btn block" id="accSave">保存</button>'
    )
    let kind = kinds[0]
    $$('#accKinds .chip').forEach(b => {
      b.addEventListener('click', () => {
        $$('#accKinds .chip').forEach(x => x.classList.remove('on'))
        b.classList.add('on')
        kind = b.getAttribute('data-kind')
      })
    })
    $('#accClose').addEventListener('click', closeSheet)
    $('#accSave').addEventListener('click', () => guardBtn($('#accSave'), async () => {
      const name = $('#accName').value.trim()
      if (!name) { $('#accErr').textContent = '请填写账户名称'; return }
      try {
        await S.addAccount({
          name, kind, icon: $('#accIcon').value.trim() || '💰',
          color: '#2f6bff', initial_balance: Number($('#accInit').value || 0), sort_order: 99,
          currency: $('#accCur').value || F.baseCurrency(),
        })
        closeSheet()
        toast('账户已添加')
        window.App.renderTab()
      } catch (e) {
        $('#accErr').textContent = '保存失败：' + (e.message || '请重试')
      }
    }))
  }

  /* ---------- 汇率设置 ---------- */

  /* ---------- 期间快选（点顶部年月标题） ---------- */
  async function openPeriodPicker(st) {
    let y = st.year || new Date().getFullYear()
    const curM = st.month || (new Date().getMonth() + 1)
    const today = new Date()
    let monthsWithData = {}

    async function loadMarks() {
      monthsWithData = {}
      try {
        const rows = await S.monthlySummary(F.iso(new Date(y, 0, 1)), F.iso(new Date(y + 1, 0, 1)))
        ;(rows || []).forEach(r => {
          if (F.toCents(r.expense) > 0 || F.toCents(r.income) > 0) monthsWithData[Number(String(r.month_key).slice(5))] = true
        })
      } catch (e) { /* 拿不到就不显示小圆点 */ }
    }

    function body() {
      const cells = []
      for (let m = 1; m <= 12; m++) {
        const on = st.scope === 'month' && y === st.year && m === curM
        const future = y > today.getFullYear() || (y === today.getFullYear() && m > today.getMonth() + 1)
        cells.push('<button class="pp-cell' + (on ? ' on' : '') + (future ? ' future' : '') + (monthsWithData[m] ? ' has' : '') +
          '" data-pp-month="' + m + '">' + m + '月<span class="dot"></span></button>')
      }
      return '<div class="pp-yearbar">' +
        '<button class="period-btn" id="ppPrev" aria-label="上一年">‹</button>' +
        '<span class="pp-year num">' + y + ' 年</span>' +
        '<button class="period-btn" id="ppNext" aria-label="下一年">›</button>' +
        '</div>' +
        '<div class="pp-grid" id="ppGrid">' + cells.join('') + '</div>' +
        '<div class="pp-quick">' +
        '<button class="btn sm line grow" id="ppThisMonth">回到本月</button>' +
        '<button class="btn sm line grow" id="ppThisYear">看本年</button>' +
        '<button class="btn sm line grow" id="ppAll">全部时间</button>' +
        '</div>' +
        '<div class="hint">点月份直接跳转；有记录的月份下方会有小圆点</div>'
    }

    openSheet('<div class="sheet-head"><span class="sheet-title">选择期间</span><button id="ppClose" class="btn sm line">关闭</button></div>' +
      '<div id="ppBody"><div class="small muted" style="padding:10px 0">加载中…</div></div>')
    $('#ppClose').addEventListener('click', closeSheet)

    async function paint() {
      await loadMarks()
      const box = $('#ppBody')
      if (!box) return
      box.innerHTML = body()
      $('#ppPrev').addEventListener('click', () => { y--; paint() })
      $('#ppNext').addEventListener('click', () => { y++; paint() })
      $$('#ppGrid .pp-cell').forEach(b => b.addEventListener('click', () => {
        st.year = y
        st.month = Number(b.getAttribute('data-pp-month'))
        st.scope = 'month'
        st.calDay = null
        closeSheet()
        window.App.setTab('home')
      }))
      $('#ppThisMonth').addEventListener('click', () => {
        const n = new Date()
        st.year = n.getFullYear(); st.month = n.getMonth() + 1; st.scope = 'month'; st.calDay = null
        closeSheet(); window.App.setTab('home')
      })
      $('#ppThisYear').addEventListener('click', () => {
        st.year = new Date().getFullYear(); st.scope = 'year'; st.calDay = null
        closeSheet(); window.App.setTab('home')
      })
      $('#ppAll').addEventListener('click', () => {
        st.scope = 'all'; st.calDay = null
        closeSheet(); window.App.setTab('home')
      })
    }
    await paint()
  }

  /* ---------- 我的 ---------- */
  /* 数据安全状态卡：按「登录态 + 上次备份时间」分级提示。
     目的是把「防丢失」变成一个顺手的小习惯，而不是靠吓唬用户。
     实现放在懒加载的 vault.js（statusCardHtml），避免占首屏体积。 */
  /* 数据状态卡（P2-2）：原来「游客模式」和「备份状态」是两张卡，
     说的是同一件事、合计 321px，深色模式下标题还是浅色叠浅底（对比度 1.13:1）。
     现在合并成一张：懒加载模块就绪前先给一个同步兜底卡，加载后原地替换。 */
  function backupStatusCard() {
    const isGuest = window.DB.mode === 'guest'
    return '<div id="bkCard"><div class="card callout callout--warn">' +
      '<div class="callout-title">' + (isGuest ? '数据只在这台设备上' : '数据在云端，建议留一份本机备份') + '</div>' +
      '<p class="small" style="margin:6px 0 0">' +
      (isGuest ? '换手机、清浏览器数据都会丢。登录可跨设备同步，或先导出一份备份。'
               : '备份文件在你自己手里，是最后的保险。') +
      '</p></div></div>'
  }

  async function fillBackupCard() {
    const box = document.getElementById('bkCard')
    if (!box) return
    try {
      const V = await Lazy.need('vault')
      if (V && V.statusCardHtml) box.innerHTML = V.statusCardHtml()
    } catch (e) { /* 忽略 */ }
  }

  async function renderMe(st) {
    const isGuest = window.DB.mode === 'guest'
    const usage = await S.storageUsage().catch(() => ({ count: 0, bytes: 0 }))
    const txnCount = await S.listTransactions({ limit: 1 }).catch(() => ({ total: 0 }))
    const monthKey = F.monthKey(new Date(st.year, st.month - 1, 1))
    const budget = S.budgetOf(monthKey, null)
    /* 周期补记的账目数：只取 total，不拉正文 */
    const autoN = await S.listTransactions({ tag: 'auto', limit: 1 }).then(r => r.total || 0).catch(() => 0)

    /* 顶层聚合入口：把「数据在哪儿 / 怎么不丢」收成一页，随时可查 */
    const syncHubCard = '<div class="card" style="padding:0">' +
      '<div class="list-item" id="syncHubBtn"><div class="ico">' + (isGuest ? '' + ic('smartphone') + '' : '' + ic('cloud') + '') + '</div>' +
      '<div class="grow"><div>账号与同步</div>' +
      '<div class="small muted">' + (isGuest ? '数据只在本机 · 登录可跨设备同步' : '数据已绑账号 · 换设备不丢') +
      '</div></div><span class="muted">›</span></div></div>'

    /* 我的页重排（P1-5）：39 项平铺 4.3 屏、没有分组标题，找「加密备份」要滑很久。
       现在按五组归类（记账设置 / 账户与预算 / 报表与凭证 / 数据与安全 / 外观与提醒
       / 帮助与关于），演示与开发项收进折叠的「高级」。 */
    const it = (id, icon, title, sub, subId, label, labelId) =>
      '<div class="list-item" id="' + id + '"><div class="ico">' + icon + '</div>' +
      '<div class="grow"><div>' + title + '</div>' +
      (sub ? '<div class="small muted"' + (subId ? ' id="' + subId + '"' : '') + '>' + sub + '</div>' : '') +
      '</div><span class="muted"' + (labelId ? ' id="' + labelId + '"' : '') + '>' + (label || '›') + '</span></div>'
    const grp = (title, items) => '<div class="me-group"><div class="grp-title">' + title + '</div>' +
      '<div class="card" style="padding:0">' + items.join('') + '</div></div>'

    $('#content').innerHTML =
      backupStatusCard() +
      '<div class="card me-stats">' +
      '<div class="kv"><span>累计记录</span><b class="num">' + (txnCount.total || 0) + ' 笔</b></div>' +
      '<div class="kv"><span>凭证图片</span><b class="num">' + usage.count + ' 张' + (usage.bytes ? ' · ' + F.bytes(usage.bytes) : '') + '</b></div>' +
      '<div class="kv"><span>' + (isGuest ? '数据位置' : '云端存储') + '</span><b>' + (isGuest ? '本机浏览器（未同步）' : '已开通 · 换设备不丢') + '</b></div>' +
      '</div>' +
      '<div class="card" style="padding:0"><div class="list-item" id="budgetRow">' +
      '<div class="ico">' + ic('target') + '</div>' +
      '<div class="grow"><div>本月总预算</div><div class="small muted" id="budgetVal">' + (budget != null ? '¥' + budget : '未设置') + '</div></div>' +
      '<span class="muted">›</span></div>' +
      '</div>' +
      grp('记账设置', [
        it('smartRulesBtn', '' + ic('wand') + '', '记账规则', '备注命中关键词自动归类 · 打标签'),
        it('aiBtn', '' + ic('sparkles') + '', 'AI 智能记账', '说一句话 / 拍张小票，自动填好单子'),
        it('tplBtn', '' + ic('star') + '', '记账模板', '常用的一笔快速套用'),
        it('recManage', '' + ic('repeat') + '', '周期记账', '房租 / 话费等到期自动补记'),
        it('undoAutoBtn', '' + ic('undo') + '', '撤销自动补记', autoN ? '现有 <b class="num">' + autoN + '</b> 笔周期补记 · 可一键清掉' : '暂无周期补记的账目'),
        it('catManage', '' + ic('tag') + '', '分类管理', '增删改 · 图标与颜色'),
        it('tagBtn', '' + ic('tag') + '', '标签管理', '重命名 · 合并 · 删除 · 标签报表'),
        it('trashBtn', '' + ic('trash') + '', '回收站', '误删可恢复'),
      ]) +
      grp('账户与预算', [
        it('accManage', '' + ic('briefcase') + '', '账户管理', '余额 · 信用卡 · 负债'),
        it('catBudgetBtn', ic('target'), '分类预算', '给每个分类定一个额度'),
        it('subBtn', '' + ic('pin') + '', '固定支出 · 订阅追踪', '识别每月重复扣款'),
        it('debtBtn2', '' + ic('users') + '', '借入借出', '我欠别人 / 别人欠我，还款不计收支'),
        it('cardBtn2', ic('credit-card'), '信用卡管家', '额度 · 账单日 · 还款提醒'),
        it('bookManage', '' + ic('book') + '', '账本管理', '多账本切换'),
        it('fxSettingsBtn', '' + ic('exchange') + '', '汇率与基准币种', '多币种账户折算 · 当前基准 <b id="fxBaseLabel">¥ CNY</b>', 'fxSub'),
      ]) +
      grp('报表与凭证', [
        it('reportCenterBtn', '' + ic('chart-bar') + '', '报表中心', '财务健康度 · 年同比 · 分类趋势 · 海报'),
        it('reportBtn', '' + ic('printer') + '', '生成月度报表', '海报 / PDF'),
        it('galleryBtn', '' + ic('image') + '', '凭证相册', '所有小票的图片墙'),
        it('filesBtn', '' + ic('folder') + '', '文件柜', '保单 / 合同 / 保修卡，不挂账也能存'),
      ]) +
      grp('数据与安全', [
        it('syncHubBtn', isGuest ? '' + ic('smartphone') + '' : '' + ic('cloud') + '', '账号与同步', isGuest ? '数据只在本机 · 登录可跨设备同步' : '数据已绑账号 · 换设备不丢'),
        it('syncBtn', '' + ic('refresh') + '', '数据与同步', '连接状态 · 待上传 · 冲突检查', 'syncSub'),
        it('backupBtn', '' + ic('database') + '', 'JSON 备份 / 恢复', '完整数据，可跨设备导入'),
        it('vaultBtn', '' + ic('lock') + '', '加密备份到云端', '口令加密后上传，服务端只存密文'),
        it('localEncBtn', '' + ic('database') + '', '导出加密文件到本机', '不经过服务器，最保险的一招'),
        it('exportBtn', '' + ic('upload') + '', '导出 CSV', '含全部明细，可用 Excel 打开'),
        it('importGuideBtn', '' + ic('smartphone') + '', '导入微信 / 支付宝账单', '下载路径指引 · 也能直接粘贴'),
        it('importCsvBtn', '' + ic('download') + '', '导入 CSV 文件', '银行 / 其他平台，自己挑文件'),
        it('shareBtn', '' + ic('users') + '', '共享账本', '加密发布 / 用共享码加入'),
        it('lockBtn', '' + ic('lock') + '', '应用锁', 'PIN 或指纹 / 面容', '', '›', 'lockLabel'),
      ]) +
      grp('外观与提醒', [
        it('themeBtn', '' + ic('palette') + '', '外观 · 深色模式', '跟随系统 / 常亮 / 常暗', '', '›', 'themeModeLabel'),
        it('uiBtn', '' + ic('sliders') + '', '界面与配色', '字号大小 · 涨跌配色', '', '›', 'uiModeLabel'),
        it('remindBtn', '' + ic('clock') + '', '每日记账提醒', '到点还没记账就提醒一次'),
        it('installBtn', '' + ic('smartphone') + '', '添加到主屏幕', '像 App 一样打开，离线也能记账', 'installSub'),
      ]) +
      grp('帮助与关于', [
        it('helpBtn', '' + ic('book') + '', '新手指引 · 使用帮助', '3 分钟上手，含快捷键与常见问题'),
        it('feedbackBtn', ic('send'), '意见反馈', '遇到问题 / 想要什么功能'),
        it('privacyBtn2', '' + ic('shield') + '', '用户隐私保护指引', '我们收集什么、怎么用、你有哪些权利'),
        it('aboutBtn', '' + ic('info') + '', '关于拾光记账', '版本 · 数据与隐私说明', 'aboutSub'),
      ]) +
      '<details class="me-adv"><summary>高级 · 演示与开发</summary>' +
      '<div class="card" style="padding:0">' +
      it('demoBtn', '' + ic('zap') + '', '载入示例数据', '快速体验统计 / 预算 / 报表') +
      it('seedBtn', '' + ic('sparkles') + '', '重置为推荐分类', '在现有分类之外补充一套') +
      '</div></details>' +
      (isGuest ? '' : '<button class="btn danger block" id="logoutBtn" style="margin-top:12px">退出登录</button>') +
      '<p class="hint">v' + (window.App.version || '—') + ' · ' + (isGuest ? '绑定后数据只属于你本人，服务端按账号隔离' : '数据只属于你本人，服务端按账号隔离') + '</p>'

    const shb2 = $('#syncHubBtn')
    if (shb2) shb2.addEventListener('click', openSyncHub)
    /* 数据安全状态卡：登录 / 导出加密备份（卡片内容由懒加载模块填充） */
    fillBackupCard().then(() => {
      const bkLocal = $('#bkLocal')
      if (bkLocal) bkLocal.addEventListener('click', () => {
        Lazy.need('vault').then(m => m && m.openLocalSheet && m.openLocalSheet())
      })
      const bkLogin = $('#bkLogin')
      if (bkLogin) bkLogin.addEventListener('click', () => window.App.backToAuth())
    })
    const budgetRowEl = $('#budgetRow')
    if (budgetRowEl) budgetRowEl.addEventListener('click', () => openMonthBudget(st))
    $('#recManage').addEventListener('click', openRecurringManager)
    const uab = $('#undoAutoBtn')
    if (uab) uab.addEventListener('click', undoAutoTxns)
    $('#catManage').addEventListener('click', openCategoryManager)
    $('#accManage').addEventListener('click', openAccountManager)
    const shb = $('#shareBtn')
    if (shb) shb.addEventListener('click', () => { Lazy.need('share').then(m => m && m.openShareCenter()) })
    const vtb = $('#vaultBtn')
    if (vtb) vtb.addEventListener('click', () => { Lazy.need('vault').then(m => m && m.openCenter()) })
    const leb = $('#localEncBtn')
    if (leb) leb.addEventListener('click', () => { Lazy.need('vault').then(m => m && m.openLocalSheet()) })
    const syb = $('#syncBtn')
    if (syb) {
      syb.addEventListener('click', () => { if (window.Sync) window.Sync.openCenter() })
      const sub = $('#syncSub')
      if (sub && window.Sync) {
        const n = window.Sync.outboxCount()
        sub.innerHTML = (S.mode === 'cloud' ? '云端同步中' : '本机存储（游客）') +
          (n ? ' · <b style="color:var(--warn,#d98600)">待上传 ' + n + ' 条</b>' : ' · 无待上传') +
          ' · 冲突检查'
      }
    }
    const fxsb = $('#fxSettingsBtn')
    if (fxsb) {
      fxsb.addEventListener('click', openFxSettings)
      const lbl = $('#fxBaseLabel')
      if (lbl && window.Fmt) lbl.textContent = window.Fmt.currencySym(window.Fmt.baseCurrency()) + ' ' + window.Fmt.baseCurrency()
    }
    $('#exportBtn').addEventListener('click', () => Lazy.csv().then(m => m && m.exportCsv()))
    $('#bookManage').addEventListener('click', openBookSheet)
    $('#catBudgetBtn').addEventListener('click', openCategoryBudget)
    $('#subBtn').addEventListener('click', openSubscriptionSheet)
    $('#remindBtn').addEventListener('click', openReminderSettings)
    $('#themeBtn').addEventListener('click', openThemeSettings)
    const tml = $('#themeModeLabel')
    if (tml) {
      const m = window.App.themeMode()
      tml.innerHTML = m === 'dark' ? '' + ic('moon') + ' 深色' : m === 'light' ? '' + ic('sun') + ' 浅色' : '' + ic('sun') + ' 跟随系统'
    }
    $('#importCsvBtn').addEventListener('click', () => Lazy.csv().then(m => m && m.importCsv()))
    const igb = $('#importGuideBtn')
    if (igb) igb.addEventListener('click', () => Lazy.csv().then(m => m && m.openImportGuide()))
    $('#tplBtn').addEventListener('click', openTemplateManager)
    $('#trashBtn').addEventListener('click', openTrash)
    $('#reportBtn').addEventListener('click', openMonthReport)
    $('#backupBtn').addEventListener('click', openBackupSheet)
    const sr = $('#smartRulesBtn')
    if (sr) sr.addEventListener('click', () => Lazy.need('smart').then(m => m && m.openRuleManager()))
    const ai = $('#aiBtn')
    if (ai) ai.addEventListener('click', () => Lazy.need('smart').then(m => m && m.openAiSheet()))
    const dbt2 = $('#debtBtn2')
    if (dbt2) dbt2.addEventListener('click', () => { Lazy.need('wealth').then(m => m && m.openDebtSheet()) })
    const cc2 = $('#cardBtn2')
    if (cc2) cc2.addEventListener('click', () => { Lazy.need('wealth').then(m => m && m.openCardSheet()) })
    const rc = $('#reportCenterBtn')
    if (rc) rc.addEventListener('click', () => { Lazy.need('insight').then(m => m && m.openReportCenter()) })
    const gl = $('#galleryBtn')
    if (gl) gl.addEventListener('click', () => { Lazy.need('insight').then(m => m && m.openGallerySheet()) })
    const fbtn = $('#filesBtn')
    if (fbtn) fbtn.addEventListener('click', () => { Lazy.need('files').then(m => m && m.openFiles()) })
    const tg = $('#tagBtn')
    if (tg) tg.addEventListener('click', () => { Lazy.need('insight').then(m => m && m.openTagManager()) })
    const ub = $('#uiBtn')
    if (ub) ub.addEventListener('click', openUiSettings)
    const lb = $('#lockBtn')
    if (lb) lb.addEventListener('click', openLockSettings)
    const hb = $('#helpBtn')
    if (hb) hb.addEventListener('click', openHelp)
    const fb = $('#feedbackBtn')
    if (fb) fb.addEventListener('click', openFeedback)
    const ib = $('#installBtn')
    if (ib) {
      /* 小程序 web-view 里没有「添加到主屏幕」这回事。P1-5 重排我的页时
         把原来的 .no-mp 隐藏丢了，这里按 body.mp 判断补回来（App 启动时会加这个类）。 */
      if (document.body.classList.contains('mp')) ib.classList.add('hidden')
      ib.addEventListener('click', openInstallGuide)
    }
    const db2 = $('#demoBtn')
    if (db2) db2.addEventListener('click', () => openDemoData())
    const pv2 = $('#privacyBtn2')
    if (pv2) pv2.addEventListener('click', openPrivacy)
    const ab = $('#aboutBtn')
    if (ab) ab.addEventListener('click', openAbout)
    const iSub = $('#installSub')
    if (iSub && window.App.isStandalone && window.App.isStandalone()) iSub.innerHTML = '已在独立窗口中运行 ' + ic('check') + ''
    const aSub = $('#aboutSub')
    if (aSub) aSub.textContent = '版本 ' + (window.App.version || '—') + ' · 数据与隐私说明'
    const lkl = $('#lockLabel')
    if (lkl) lkl.textContent = window.App.lockConfig().on ? '已开启' : '未开启'
    const uil = $('#uiModeLabel')
    if (uil) {
      const u = window.App.uiSettings()
      const parts = []
      if (u.scale === 'compact') parts.push('小字')
      else if (u.scale === 'large') parts.push('大字')
      if (u.palette === 'colorblind') parts.push('色盲友好')
      uil.textContent = parts.length ? parts.join(' · ') : '›'
    }
    $('#seedBtn').addEventListener('click', async () => {
      if (!await UI.confirm('会在现有分类之外补充一套推荐分类，确定继续？')) return
      try { await S.seedPresets(); toast('已补充推荐分类'); window.App.renderTab() } catch (e) { toast('操作失败') }
    })
    if (!isGuest) {
      $('#logoutBtn').addEventListener('click', async () => {
        if (!await UI.confirm('退出后需要重新验证手机号才能查看账目，确定退出？')) return
        await window.Cloud.signOut()
        location.reload()
      })
    }
  }

  /* ---------- 月度报表（海报 / PDF） ---------- */
  /* 月度报表整块搬进懒加载的 insight.js（94 行，只在点「报表中心」时用）：
     首屏 gzip 硬线 158720B，v4 新增的「今天还能花」要占地方，这里让出来。 */
  function openMonthReport() { return Lazy.need('insight').then(m => m && m.openMonthReport()) }

  /* ---------- 管理类面板转发层 ----------
     分类/账户管理、回收站、周期规则、汇率、界面配色合计约 12KB 源码，
     只在「我的」里点进去才用，已整体搬进懒加载模块 js/manage.js。 */
  const needManage = () => Lazy.need('manage')
  function openCategoryManager() { return needManage().then(m => m && m.openCategoryManager()) }
  function openAccountManager() { return needManage().then(m => m && m.openAccountManager()) }
  function openTrash() { return needManage().then(m => m && m.openTrash()) }
  function openRecurringManager() { return needManage().then(m => m && m.openRecurringManager()) }
  function openFxSettings() { return needManage().then(m => m && m.openFxSettings()) }
  function openUiSettings() { return needManage().then(m => m && m.openUiSettings()) }
  /* 周期记账规则管理 */

  /* 一键撤销周期补记：只删带 auto 标记的，手工记的不动。软删除，回收站可恢复。 */
  async function undoAutoTxns() {
    let rows = []
    try {
      const r = await S.listTransactions({ tag: 'auto', limit: 2000 })
      rows = r.rows || []
    } catch (e) { toast('读取失败，请重试'); return }
    const n = rows.length
    if (!n) { toast('没有需要撤销的自动补记账目'); return }
    const sample = rows.slice(0, 3).map(t => '· ' + F.isoDay(t.occurred_at) + ' ' + (t.note || '周期账目') + ' ¥' + F.yuan(F.toCents(t.amount)))
    if (!await UI.confirm('将删除 ' + n + ' 笔由周期规则自动补记的账目（手工记的不受影响）：\n\n' + sample.join('\n') +
      (n > 3 ? '\n· 另有 ' + (n - 3) + ' 笔…' : '') + '\n\n删除后可在「回收站」恢复，确定继续？')) return
    let ok = 0
    for (const t of rows) {
      try { await S.deleteTransaction(t.id); ok++ } catch (e) { /* 单条失败继续 */ }
    }
    toast(ok === n ? '已撤销 ' + ok + ' 笔自动补记' : '已撤销 ' + ok + '/' + n + ' 笔')
    window.App.refresh()
  }



  /* ---------- 多账本（随手记式） ---------- */
  function openBookSheet() { return Lazy.need('manage').then(m => m && m.openBookSheet()) }

  /* ---------- 分类预算：信封模型（待分配 + 结转 + 挪钱） ----------
     实现在懒加载的 wealth.js（预算中心本来就在那儿）。这段 UI 有 170 行，
     留在首屏会把 gzip 硬线顶穿，这里只留转发层，接口名不变。 */
  function openCategoryBudget() {
    return Lazy.need('wealth').then(m => m && m.openCategoryBudget())
  }

  /* ---------- 固定支出 / 订阅追踪（一木式） ---------- */
  /* 固定支出 · 订阅面板已搬到懒加载模块 js/manage.js（首屏 gzip 硬线 158720B，
     低频面板不占首屏；SW 已预缓存，断网也能打开） */
  function openSubscriptionSheet() { return Lazy.need('manage').then(m => m && m.openSubscriptionSheet()) }

  /* ---------- 每日记账提醒 ---------- */
  /* 备份/恢复面板与提醒设置已搬进懒加载 manage.js，这里只留转发层（省首屏 gzip） */
  function openReminderSettings() { return needManage().then(m => m && m.openReminderSettings()) }
  function openBackupSheet() { return needManage().then(m => m && m.openBackupSheet()) }

  /* ---------- 报销状态（本机覆盖层） ----------
     账目表只有 reimbursable 一个布尔位，不能加列；三态（待报销 / 部分 / 已收）
     存 localStorage 的 ledger10_reimb 覆盖层。台账面板见 js/reimb.js（懒加载）。 */
  function reimbMap() {
    try { return JSON.parse(localStorage.getItem('ledger10_reimb') || '{}') || {} } catch (e) { return {} }
  }
  function reimbStatusOf(t) {
    const r = reimbMap()[String(t.id)]
    if (r && r.status) return r.status
    return t.reimbursable ? 'pending' : ''
  }
  function writeReimb(id, status, expectYuan) {
    if (id == null) return
    let m = {}
    try { m = JSON.parse(localStorage.getItem('ledger10_reimb') || '{}') || {} } catch (e) { m = {} }
    const key = String(id)
    if (!status) {
      delete m[key]
    } else {
      m[key] = Object.assign({}, m[key] || {}, { status: status, at: new Date().toISOString() })
      const cents = F.toCents(Number(String(expectYuan || '').replace(/[^\d.]/g, '')) || 0)
      if (cents > 0) m[key].expect = cents
    }
    try { localStorage.setItem('ledger10_reimb', JSON.stringify(m)) } catch (e) { /* 忽略 */ }
    reimbCache.at = 0
  }
  /* 待收合计：明细页筛选条上要显示「待报销 ¥N」，这里做 60 秒缓存，
     避免每次重绘都多打一次云查询。
     顺手算「超期垫付」：垫付超过 30 天还没核销的笔数与金额（评审第四章第 4 项）。
     钱是自己先垫出去的，压一个月以上通常是「忘了催」而不是「不急」，
     这个数每天在首页都能看到，比躺在报销面板里更有用。行已经全在手里，
     加这两个数不产生任何额外查询。 */
  const REIMB_OVERDUE_DAYS = 30
  let reimbCache = { at: 0, cents: 0, count: 0, odCount: 0, odCents: 0 }
  /* 数据变了要重算「待报销」合计：App.refresh() 里会调它 */
  function invalidateReimb() { reimbCache.at = 0 }
  async function reimbPending() {
    if (Date.now() - reimbCache.at < 60000) return reimbCache
    try {
      const res = await S.listTransactions({ reimbursable: true, limit: 2000, ignoreBook: true })
      const map = reimbMap()
      const now = Date.now()
      let cents = 0
      let count = 0
      let odCount = 0
      let odCents = 0
      ;(res.rows || []).forEach(t => {
        const r = map[String(t.id)] || {}
        if (r.status === 'done') return
        count++
        const left = Math.max(0, F.toCents(t.amount) - Number(r.received || 0))
        cents += left
        const age = Math.floor((now - F.parseIso(t.occurred_at).getTime()) / 86400000)
        if (age >= REIMB_OVERDUE_DAYS) { odCount++; odCents += left }
      })
      reimbCache = { at: now, cents: cents, count: count, odCount: odCount, odCents: odCents }
    } catch (e) { reimbCache = { at: Date.now(), cents: 0, count: 0, odCount: 0, odCents: 0 } }
    return reimbCache
  }

  /* ---------- 常用分类记忆（只存本机，用于把常用分类排到前面） ---------- */
  const CATUSE_KEY = 'ledger10_catuse'

  function catUse() {
    try { return JSON.parse(localStorage.getItem(CATUSE_KEY) || '{}') || {} } catch (e) { return {} }
  }
  function bumpCatUse(id) {
    if (!id) return
    try {
      const m = catUse()
      m[id] = (Number(m[id]) || 0) + 1
      const keys = Object.keys(m)
      /* 上限保护：只留最常用的 150 个，避免长期使用后无限增长 */
      if (keys.length > 300) {
        keys.sort((a, b) => m[b] - m[a]).slice(150).forEach(k => { delete m[k] })
      }
      localStorage.setItem(CATUSE_KEY, JSON.stringify(m))
    } catch (e) { /* 忽略 */ }
  }
  /* 按使用频次降序；同频次保持原有顺序（稳定排序），没用过的分类不会被打乱 */
  function sortByUse(list) {
    const m = catUse()
    return list.map((c, i) => ({ c: c, i: i }))
      .sort((a, b) => {
        const d = (Number(m[b.c.id]) || 0) - (Number(m[a.c.id]) || 0)
        return d !== 0 ? d : a.i - b.i
      })
      .map(x => x.c)
  }

  /* ---------- 上次用过的账户 / 分类（只存本机，新建时预选；编辑账目时不影响） ----------
     主流记账 App（钱迹 / 鲨鱼 / 随手记）都会记住「上次用的账户与分类」，
     让连续记账时不用反复点。这里按「收支类型」分别记忆，
     账户 + 分类各一份，删掉或归档过的会回退到默认值。 */
  const LASTPICK_KEY = 'ledger10_lastpick'
  function lastPick() {
    try { return JSON.parse(localStorage.getItem(LASTPICK_KEY) || '{}') || {} } catch (e) { return {} }
  }
  function saveLastPick(type, accId, catId) {
    if (!type) return
    try {
      const m = lastPick()
      m.acc = m.acc || {}; m.cat = m.cat || {}
      if (accId) m.acc[type] = Number(accId)
      if (catId) m.cat[type] = Number(catId)
      localStorage.setItem(LASTPICK_KEY, JSON.stringify(m))
    } catch (e) { /* 忽略 */ }
  }
  /* 记忆的账户可能已被删除或归档 → 回退到传入的默认账户 */
  function pickAccount(type, fallbackId) {
    const id = Number((lastPick().acc || {})[type])
    if (!id) return fallbackId
    const hit = S.accounts().filter(a => a.id === id)[0]
    return hit ? hit.id : fallbackId
  }
  /* 记忆的分类必须仍存在、且收支类型对得上，否则视为没有记忆 */
  function pickCategory(type) {
    const id = Number((lastPick().cat || {})[type])
    if (!id) return null
    const hit = S.category(id)
    return (hit && hit.kind === type) ? hit.id : null
  }

  /* 记账后即时校验本月预算：只在「跨过 80% / 100% 阈值」的那一笔提示，不每笔都弹 */
  async function checkBudgetAlert(addedCents) {
    try {
      const now = new Date()
      const b = S.budgetOf(F.monthKey(now), null)
      const total = b != null ? F.toCents(b) : 0
      if (!(total > 0)) return
      const rows = await S.monthlySummary(
        F.iso(F.monthStart(now.getFullYear(), now.getMonth() + 1)),
        F.iso(F.monthEnd(now.getFullYear(), now.getMonth() + 1))
      )
      let spent = 0
      ;(rows || []).forEach(r => { spent += F.toCents(r.expense) })
      const after = spent / total * 100
      const before = (spent - (addedCents || 0)) / total * 100
      if (before < 100 && after >= 100) {
        toast('本月预算已超支 ¥' + F.yuan(spent - total))
      } else if (before < 80 && after >= 80) {
        toast('本月预算已用 ' + Math.round(after) + '%，还剩 ¥' + F.yuan(total - spent))
      }
    } catch (e) { /* 预算提醒失败不影响记账本身 */ }
  }

  /* ---------- 记账编辑器 ---------- */
  const draft = {
    type: 'expense',
    amount: '',
    categoryId: null,
    accountId: null,
    toAccountId: null,
    occurred: F.localInput(new Date()),
    note: '',
    tags: '',
    newFiles: [],
    keepAtts: [],
    freq: '',
    reimbursable: false,
    /* 报销三态（'' / pending / partial / done）与预计报销金额 */
    reimbStatus: '',
    reimbExpect: '',
    /* 机器（AI / 规则 / 纠正记忆）给出的分类建议，用于在保存时学习用户的纠正 */
    suggestedCatId: null,
    /* 当前选中的分类是否只是「上次用过」的记忆值（不是用户主动选的） */
    catFromMemory: false,
    /* 分类的子分类行是否展开（用户主动点父分类才展开） */
    subOpen: false,
  }

  /* 编辑器每次重绘自增，用来作废过期的异步回调（如备注补全） */
  let editorSeq = 0
  /* 「更多选项」展开状态，跨重绘保持 */
  let editorMoreOpen = false
  /* 数字键盘是否展开（默认收起，点金额框才展开），跨重绘保持 */
  let editorKpOpen = false
  /* 下次重绘是否抢焦点（只在真正打开弹窗时置位） */
  let editorFocusPending = false
  /* 下次重绘是否滚到弹窗底部（只在真正打开弹窗时置位）。
     v4 缺陷 5：sticky 保存栏是不透明的，记账面板比弹层高时，
     「更多选项」会整段停在保存栏后面；打开时滚到底它才露出来。 */
  let editorScrollBottom = false

  /* 草稿里的本地预览图是 objectURL：不 revoke 会一直占内存（长会话越攒越多，
     而且每张图都是一份完整的原始文件）。换草稿 / 删除图片 / 保存完成都要回收。 */
  function dropDraftFiles() {
    ;(draft.newFiles || []).forEach(f => { try { URL.revokeObjectURL(f.url) } catch (e) { /* 忽略 */ } })
    draft.newFiles = []
  }

  async function openEditor(txn, forceType, preset) {
    if (editorSaving) return
    const editing = !!txn
    draft.aiReview = !editing && !!(preset && preset.aiReview === true)
    draft.aiCurrency = draft.aiReview && typeof preset.aiCurrency === 'string' && /^[A-Z]{3}$/.test(preset.aiCurrency) ? preset.aiCurrency : null
    editorMoreOpen = false
    editorKpOpen = false
    editorFocusPending = true
    editorScrollBottom = true
    draft.type = forceType || (txn ? txn.txn_type : 'expense')
    draft.amount = txn ? String(txn.amount) : ''
    draft.categoryId = txn ? txn.category_id : null
    const defAcc = S.accounts()[0] ? S.accounts()[0].id : null
    draft.accountId = txn ? txn.account_id : pickAccount(draft.type, defAcc)
    draft.toAccountId = txn ? txn.to_account_id : (S.accounts()[1] ? S.accounts()[1].id : null)
    /* 新建时预选「上次用过的分类」；编辑已有账目时一律以账目自身的值为准。
       标记为「记忆来的」，这样规则填充 / AI 建议仍可以覆盖它（见 applyRulesToDraft）。 */
    draft.catFromMemory = false
    if (!txn && draft.type !== 'transfer') {
      const memCat = pickCategory(draft.type)
      if (memCat) { draft.categoryId = memCat; draft.catFromMemory = true }
      else {
        /* 第一次记账：给最常用的分类一个默认选中态（支出默认「餐饮美食」），
           避免用户以为「没选分类」而反复点，或点了保存才报错。
           仍标记为「记忆值」，规则 / AI 可以覆盖它。 */
        const roots = sortByUse(S.rootCategories(draft.type))
        if (roots.length) { draft.categoryId = roots[0].id; draft.catFromMemory = true }
      }
    }
    /* 子分类行只在「明确选过子分类」时展开：编辑已有账目、AI 记账预填、从分类点进来。
       「记住上次分类」不展开 —— 那只是默认值，展开会让弹层变高、把保存按钮挤出屏幕。 */
    draft.subOpen = false
    const preCat = (txn && txn.category_id != null)
      ? S.category(txn.category_id)
      : (draft.categoryId != null && !draft.catFromMemory ? S.category(draft.categoryId) : null)
    if (preCat && preCat.parent_id != null) draft.subOpen = true
    draft.occurred = txn ? F.localInput(F.parseIso(txn.occurred_at)) : F.localInput(new Date())
    draft.note = txn ? (txn.note || '') : ''
    draft.tags = txn ? (txn.tags || []).filter(t => String(t).slice(0, 5) !== '_ord:').join(',') : ''
    /* 导入时记下的交易单号（隐藏标记）：编辑保存要原样带上，
       否则改过备注的账目会失去「导过没导过」的判据 */
    draft.ordNo = txn
      ? (txn._ord || ((txn.tags || []).find(t => String(t).slice(0, 5) === '_ord:') || '').slice(5))
      : ''
    dropDraftFiles()
    draft.keepAtts = editing ? ((window.App.state.attachments || {})[txn.id] || []).slice() : []
    draft.freq = ''
    draft.reimbursable = txn ? !!txn.reimbursable : false
    draft.reimbStatus = ''
    draft.reimbExpect = ''
    if (txn) {
      const rr = reimbMap()[String(txn.id)] || {}
      draft.reimbStatus = rr.status || (txn.reimbursable ? 'pending' : '')
      if (rr.expect) draft.reimbExpect = String(F.toCents(rr.expect) / 100)
    }
    draft.suggestedCatId = null
    /* 乐观锁版本：保存时带上它，若云端已被别的设备改过就会检出冲突而不是静默覆盖 */
    draft.baseUpdatedAt = txn ? (txn.updated_at || '') : ''

    /* 未保存守卫的基线快照（细节 v1.27.2）：必须在 AI / 模板预填之前取 ——
       预填进来的内容丢了同样要拦，所以预填造成的差异要能被 editorDirty 看见 */
    draft._editing = editing
    draft._amt0 = draft.amount
    draft._note0 = draft.note
    draft._tags0 = draft.tags
    draft._time0 = draft.occurred
    draft._type0 = draft.type
    draft._cat0 = draft.categoryId
    draft._acc0 = draft.accountId
    draft._toAcc0 = draft.toAccountId
    draft._reim0 = draft.reimbStatus
    draft._expect0 = draft.reimbExpect
    draft._atts0 = (draft.keepAtts || []).length

    /* 预填（AI 识别结果 / 规则命中 / 模板）——只在新建时生效，不覆盖已有账目 */
    if (preset && !editing) {
      if (preset.type) draft.type = preset.type
      if (preset.amount != null && preset.amount !== '') draft.amount = String(preset.amount)
      const aiReview = preset.aiReview === true
      if (preset.categoryId || (aiReview && Object.prototype.hasOwnProperty.call(preset, 'categoryId'))) {
        draft.categoryId = preset.categoryId; draft.catFromMemory = false
      }
      if (preset.accountId || (aiReview && Object.prototype.hasOwnProperty.call(preset, 'accountId'))) draft.accountId = preset.accountId
      if (preset.toAccountId || (aiReview && Object.prototype.hasOwnProperty.call(preset, 'toAccountId'))) draft.toAccountId = preset.toAccountId
      if (preset.occurred) draft.occurred = preset.occurred
      if (preset.note) draft.note = preset.note
      if (preset.tags) draft.tags = Array.isArray(preset.tags) ? preset.tags.join(',') : String(preset.tags)
      if (preset.reimbursable != null) draft.reimbursable = !!preset.reimbursable
      if (!draft.reimbStatus && draft.reimbursable) draft.reimbStatus = 'pending'
      if (preset.suggestedCatId) draft.suggestedCatId = preset.suggestedCatId
    }

    renderEditor(editing ? txn.id : null)
  }

  /* 只绑定一次，始终点击当前编辑器的保存按钮，不捕获历史记录的 id。Esc 交给应用统一处理。 */
  if (typeof document !== 'undefined') document.addEventListener('keydown', e => {
    if (!sheetOpen || e.defaultPrevented || e.isComposing || e.repeat ||
        e.key !== 'Enter' || !(e.ctrlKey || e.metaKey)) return
    const save = $('#edSave')
    if (save) { e.preventDefault(); save.click() }
  })
  /* 规则引擎：命中后只填补空白字段，不覆盖用户已经选好的分类 / 账户 */
  function applySmartRules(silent, explicit) {
    if (!window.Smart || (draft.aiReview && !explicit)) return []
    syncDraftFromInputs()
    const amtEl = $('#amtInput')
    const amt = amtEl ? evalAmount(amtEl.value) : NaN
    const payload = {
      txn_type: draft.type,
      amount: isNaN(amt) ? 0 : amt,
      /* 「上次用过的分类」不算用户主动选择：交给规则/AI 判断，命中就覆盖它 */
      category_id: draft.catFromMemory ? null : draft.categoryId,
      account_id: draft.accountId,
      note: draft.note || '',
      tags: (draft.tags || '').split(/[,，\s]+/).map(s => s.trim()).filter(Boolean),
    }
    const hits = window.Smart.applyRules(payload, { fillOnly: true })
    if (!hits.length) return []
    draft.tags = payload.tags.join(',')
    if (payload.category_id) {
      /* 记住「这是自动给的分类」，用户若改动，保存时记入纠正记忆 */
      if (payload.category_id !== draft.categoryId) draft.suggestedCatId = payload.category_id
      draft.categoryId = payload.category_id
      draft.catFromMemory = false
    }
    if (payload.account_id) draft.accountId = payload.account_id
    if (!silent) toast('规则命中：' + hits.join('、'))
    return hits
  }

  function syncDraftFromInputs() {
    const amt = $('#amtInput')
    if (amt) draft.amount = amt.value
    const note = $('#noteInput')
    if (note) draft.note = note.value
    const tags = $('#tagInput')
    if (tags) draft.tags = tags.value
    const time = $('#timeInput')
    if (time) draft.occurred = time.value
    const expect = $('#reimExpect')
    if (expect) draft.reimbExpect = expect.value
  }

  /* 分类单元格点击绑定：带「只绑一次」守卫（原地同步会重复建单元格，不能重复绑） */
  function bindCatCells(editingId) {
    $$('#catGrid .cat-cell, #subGrid .cat-cell').forEach(b => {
      if (b.dataset.catBound) return
      b.dataset.catBound = '1'
      b.addEventListener('click', () => {
        syncDraftFromInputs()
        draft.categoryId = Number(b.getAttribute('data-cid'))
        draft.catFromMemory = false
        draft.subOpen = true
        renderEditor(editingId)
      })
    })
  }

  /* blur 触发规则命中后，只原地同步选中态，不整体重绘。
     整体重绘会把用户正点击的元素换掉（那一击被吞掉）、收起已展开的键盘、弹回顶部。
     这里补齐重绘本会产生的三处变化：根分类选中、子分类行、账户 ✓。 */
  function syncEditorSelection(editingId) {
    const selCat = draft.categoryId ? S.category(draft.categoryId) : null
    const rootId = selCat ? (selCat.parent_id || selCat.id) : null
    $$('#catGrid .cat-cell').forEach(c => c.classList.toggle('on', Number(c.getAttribute('data-cid')) === rootId))
    const subs = (rootId && draft.subOpen) ? S.childCategories(rootId) : []
    let sub = $('#subGrid')
    if (subs.length) {
      const html = subs.map(c => '<button type="button" class="cat-cell' + (draft.categoryId === c.id ? ' on' : '') + '" data-cid="' + c.id + '">' +
        '<span class="cn">' + esc(c.name) + '</span></button>').join('')
      if (sub) { sub.innerHTML = html }
      else {
        sub = document.createElement('div')
        sub.className = 'cat-grid sub'
        sub.id = 'subGrid'
        sub.style.marginTop = '8px'
        sub.innerHTML = html
        const grid = $('#catGrid')
        if (grid && grid.parentNode) grid.parentNode.insertBefore(sub, grid.nextSibling)
      }
      bindCatCells(editingId)
    } else if (sub) { sub.remove() }
    const accs = S.accounts()
    const acc = accs.find(a => a.id === draft.accountId)
    if (acc) $$('#accChips .chip').forEach(ch => {
      const on = Number(ch.getAttribute('data-aid')) === draft.accountId
      ch.classList.toggle('on', on)
      ch.innerHTML = (on ? '✓ ' : '') + esc(acc.icon) + ' ' + esc(acc.name)
    })
  }

  /* 安全四则运算：只允许数字与 + - * / ( ) . 空格 */
  function evalAmount(expr) {
    /* 自研键盘输出的是 × ÷ −（跟主流记账 App 一致，可读性更好），
       求值前统一归一化成 JS 能算的符号。 */
    const s = String(expr || '').trim().replace(/×/g, '*').replace(/÷/g, '/').replace(/−/g, '-')
    if (!s) return NaN
    if (!/^[0-9+\-*/().\s]+$/.test(s)) return NaN
    try {
      const v = Function('"use strict"; return (' + s + ')')()
      if (typeof v !== 'number' || !isFinite(v)) return NaN
      return Math.round(v * 100) / 100
    } catch (e) { return NaN }
  }

  /* ---------- 语音记账（Web Speech API → AI 管道） ---------- */
  /* 实现已挪到懒加载模块 js/voice.js：语音 + AI 两条链路首屏都用不上，
     搬出去能给首屏让出约 1KB gz。这里只留转发层，把「怎么把结果写回草稿」
     这件事以回调的形式交给它 —— 草稿和重绘逻辑留在 ui.js，不外泄。 */
  function startVoice(editingId) {
    const btn = $('#voiceBtn')
    const revision = sheetVersion
    Lazy.need('voice').then(m => {
      if (!m || !m.start) { toast('语音组件加载失败，请重试'); return }
      m.start({
        btn: btn,
        toast: toast,
        /* 弹层被关掉 / 记账面板重绘过就立刻停嘴 */
        alive: () => sheetOpen && sheetVersion === revision && $('#voiceBtn') === btn,
        /* 关键词兜底：立刻填一份，断网也有东西可看 */
        local: txt => applyVoice(txt, editingId),
        /* AI 精修：走 ai.js 的 aiParse，覆盖成结构化结果 */
        ai: parsed => applyAiVoice(parsed, editingId),
      })
    }).catch(() => toast('语音组件加载失败，请重试'))
  }

  /* 语音识别出的文字经 AI 整理后，把结果灌回已经开着的记账面板。
     字段口径与 openEditor 的 preset 分支保持一致（AI 记账面板走的是那条路），
     同一个识别结果从两个入口进来必须长得一样。 */
  function applyAiVoice(parsed, editingId) {
    const A = window.AI
    if (!A || !A.mapAiToDraft) return
    syncDraftFromInputs()
    const p = A.mapAiToDraft(parsed)
    if (p.type) draft.type = p.type
    if (p.amount != null && p.amount !== '') draft.amount = p.amount
    if (p.categoryId != null) { draft.categoryId = p.categoryId; draft.catFromMemory = false }
    if (p.accountId != null) draft.accountId = p.accountId
    if (p.toAccountId != null) draft.toAccountId = p.toAccountId
    if (p.occurred) draft.occurred = F.localInput(F.parseInput(p.occurred))
    if (p.note) draft.note = p.note
    if (p.tags) draft.tags = p.tags
    draft.aiReview = !editingId
    draft.aiCurrency = p.aiCurrency || null
    /* 选中的常是子分类（如「餐饮·零食饮料」），必须展开子分类行，
       否则界面上只看到父分类被选中，用户以为没识别出来 */
    const c = draft.categoryId != null ? S.category(draft.categoryId) : null
    if (c && c.parent_id != null) draft.subOpen = true
    renderEditor(editingId)
  }

  function applyVoice(txt, editingId) {
    syncDraftFromInputs()
    const m = txt.match(/(\d+(?:\.\d+)?)/)
    if (m) draft.amount = m[1]
    const cats = S.state.categories || []
    let found = null
    for (const c of cats) { if (c.name && txt.indexOf(c.name) >= 0) { found = c; break } }
    if (!found) {
      const kw = [
        ['工资', '工资'], ['发工资', '工资'], ['吃饭', '餐饮'], ['吃', '餐饮'], ['外卖', '外卖'],
        ['打车', '打车'], ['地铁', '公交地铁'], ['公交', '公交地铁'], ['买菜', '日用'], ['超市', '日用'],
        ['购物', '购物'], ['衣服', '服饰'], ['租房', '房租'], ['房租', '房租'], ['电影', '电影演出'],
        ['健身', '运动健身'], ['红包', '红包'], ['转账', '转账'], ['报销', '报销'],
        ['水电', '水电燃气'], ['话费', '话费'], ['充值', '话费'], ['药', '药品'], ['医院', '门诊'],
        ['学习', '学费'], ['书', '书籍'], ['游戏', '游戏'], ['旅游', '旅行'], ['加油', '加油'],
        ['咖啡', '零食饮料'], ['奶茶', '零食饮料'], ['零食', '零食饮料'],
      ]
      for (const pair of kw) { if (txt.indexOf(pair[0]) >= 0) { found = cats.find(c => c.name === pair[1]) || null; if (found) break } }
    }
    if (found) { draft.categoryId = found.id; draft.type = found.kind }
    draft.note = txt
    renderEditor(editingId)
    toast('已填入语音内容，确认后保存')
  }

  function renderEditor(editingId) {
    if (editorSaving) return
    editorSeq++
    /* 每次重绘都保留滚动位置：点分类/账户后弹窗不会跳回顶部，避免「点了这个却落到别的账户」 */
    const sheetEl = $('#sheet')
    const keepScroll = sheetEl ? sheetEl.scrollTop : 0
    const accs = S.accounts()
    /* 常用分类置顶：按本机记录的使用频次降序，对齐主流记账 App 的"高频优先" */
    const cats = sortByUse(S.rootCategories(draft.type))
    const useMap = catUse()
    const selCat = draft.categoryId ? S.category(draft.categoryId) : null
    const rootId = selCat ? (selCat.parent_id || selCat.id) : null
    /* 子分类只在「用户主动点了父分类」或「编辑的子分类本来就属于它」时展开。
       否则默认预选的父分类会立刻多带一排子分类，把账户区顶出首屏。 */
    const subCats = (rootId && draft.subOpen) ? S.childCategories(rootId) : []

    const typeSeg = ['expense', 'income', 'transfer'].map(t =>
      '<button class="' + (draft.type === t ? 'on' : '') + '" data-etype="' + t + '">' + window.TXN_TYPE_LABEL[t] + '</button>').join('')

    const catBlock = draft.type === 'transfer' ? '' :
      '<div class="field"><label>分类</label><div class="cat-grid five" id="catGrid">' +
      cats.map(c => '<button type="button" class="cat-cell' + (rootId === c.id ? ' on' : '') + '" data-cid="' + c.id + '">' +
        ((Number(useMap[c.id]) || 0) >= 2 ? '<span class="cat-freq">常用</span>' : '') +
        '<span class="ci">' + esc(c.icon || '📁') + '</span><span class="cn">' + esc(c.name) + '</span></button>').join('') +
      '</div>' +
      (subCats.length ? '<div class="cat-grid sub" style="margin-top:8px" id="subGrid">' +
        subCats.map(c => '<button type="button" class="cat-cell' + (draft.categoryId === c.id ? ' on' : '') + '" data-cid="' + c.id + '">' +
          '<span class="cn">' + esc(c.name) + '</span></button>').join('') +
        '</div>' : '') +
      '</div>'

    /* P0-5（终审）：账户不再横滑 —— 6 个账户 3×2 换行网格一次看全。
       横滑找账户的成本比多一行高，而且渐隐末尾那个没文字的白块会被当成渲染残留。 */
    const accBlock = '<div class="field"><label>' + (draft.type === 'transfer' ? '转出账户' : '账户') + '</label>' +
      '<div class="chips" id="accChips">' +
      accs.map(a => '<button class="chip' + (draft.accountId === a.id ? ' on' : '') + '" data-aid="' + a.id + '">' + (draft.accountId === a.id ? '✓ ' : '') + esc(a.icon) + ' ' + esc(a.name) + '</button>').join('') +
      '</div></div>' +
      (draft.type === 'transfer'
        ? '<div class="field"><label>转入账户</label><div class="chips scroll mask-fade" id="toAccChips">' +
          accs.map(a => '<button class="chip' + (draft.toAccountId === a.id ? ' on' : '') + '" data-aid="' + a.id + '">' + (draft.toAccountId === a.id ? '✓ ' : '') + esc(a.icon) + ' ' + esc(a.name) + '</button>').join('') +
          '</div></div>'
        : '')

    const imgBlock = '<div class="field"><label>凭证图片（可多张' + (window.DB.mode === 'guest' ? '，存在本机' : '，自动压缩后上传云端') + '）</label>' +
      '<div class="img-grid" id="imgGrid">' +
      draft.keepAtts.map(a => '<div class="img-cell"><img data-aid="' + a.id + '" alt=""><button class="img-del" data-remove="' + a.id + '" data-path="' + esc(a.storage_path || '') + '">' + ic('close') + '</button></div>').join('') +
      draft.newFiles.map((f, i) => '<div class="img-cell"><img src="' + f.url + '" alt=""><button class="img-del" data-removenew="' + i + '">' + ic('close') + '</button></div>').join('') +
      '<button class="img-add" id="pickImg">＋</button>' +
      '</div>' +
      '<input type="file" id="fileInput" accept="image/*" multiple class="hidden">' +
      '</div>'

    const extraBlock = (editingId ? '' :
      '<div class="field"><label>周期记账（到期自动补记）</label><div class="chips" id="freqChips">' +
      [['', '不重复'], ['daily', '每天'], ['weekly', '每周'], ['monthly', '每月'], ['yearly', '每年']].map(([v, l]) =>
        '<button class="chip' + (draft.freq === v ? ' on' : '') + '" data-freq="' + v + '">' + l + '</button>').join('') +
      '</div></div>') +
      '<div class="field"><label>报销 <span class="tiny muted" style="font-weight:400">代垫已计入支出，核销不改收支</span></label>' +
      '<div class="chips" id="reimChips">' +
      [['', '不用报销'], ['pending', '' + ic('receipt') + ' 待报销'], ['partial', '部分已收'], ['done', '已报销']].map(([v, l]) =>
        '<button class="chip' + (draft.reimbStatus === v ? ' on' : '') + '" data-reim="' + v + '">' + l + '</button>').join('') +
      '</div>' +
      (draft.reimbStatus && draft.reimbStatus !== 'done'
        ? '<input id="reimExpect" class="input" style="height:34px;margin-top:8px" type="number" inputmode="decimal" placeholder="预计报销金额（可留空）" value="' + esc(draft.reimbExpect || '') + '">'
        : '') +
      '</div>'

    /* 顺序即优先级（P0-2）：金额 → 分类 → 账户 → 备注，四个必填项全在首屏；
       键盘默认收起、点金额框才展开 —— 原来「5 排键盘」插在分类前面，把分类顶到
       吸底保存栏下面（下沿被盖 63%），用户以为「分类只有 4 个」，这是记账中断的主因。 */
    openSheet(
      '<div class="sheet-head"><span class="sheet-title">' + (editingId ? '编辑记录' : '记一笔') + '</span>' +
      '<span class="row" style="gap:6px;flex:none">' +
      (!editingId ? '<button class="btn sm line" id="tplPickBtn" aria-label="套用模板" aria-controls="tplPanel" aria-expanded="false">模板</button>' : '') +
      '<button id="edMore" class="btn sm line" aria-label="更多操作" aria-haspopup="true" aria-expanded="false">⋯</button>' +
      '<button id="edClose" class="btn sm line">关闭</button></span></div>' +
      '<div class="ed-menu hidden" id="edMenu">' +
      (!editingId ? '<button class="btn sm line block" id="edContinue">保存，再记一笔</button>' : '') +
      '<button class="btn sm line block" id="edTpl">' + ic('star') + ' 存为模板</button>' +
      (editingId ? '<button class="btn sm line block" id="tplPickBtn">' + ic('star') + ' 套用模板</button>' : '') +
      '<button class="btn sm line block" id="edRuleBtn">' + ic('wand') + ' 按规则填充</button>' +
      '<button class="btn sm line block" id="edRuleCfg">' + ic('settings') + ' 规则设置</button>' +
      (editingId ? '<button class="btn sm line block" id="edDup">复制再记一笔</button>' : '') +
      (editingId ? '<button class="btn danger block" id="edDelete">删除这笔</button>' : '') +
      '</div>' +
      '<div id="tplPanel"></div>' +
      '<div class="seg" id="typeSeg">' + typeSeg + '</div>' +
      (draft.aiReview && draft.aiCurrency ? '<div class="small muted">本次识别币种：' + esc(draft.aiCurrency) + '，请选择同币种账户；不会自动换算。</div>' : '') +
      '<div class="amount-box" id="amtBox"><span class="sym">' + (draft.aiReview && draft.aiCurrency ? esc(F.currencySym(draft.aiCurrency)) : '¥') + '</span>' +
      '<input id="amtInput" class="amount-input num" type="text" inputmode="none" placeholder="0.00" aria-label="金额" value="' + esc(draft.amount) + '"></div>' +
      '<div class="calc-row"><div class="calc-echo grow" id="calcEcho">支持算式，如 12+8.5×2</div>' +
      '<button type="button" class="qt" id="voiceBtn" aria-label="语音记账">' + ic('mic') + '</button>' +
      '<button type="button" class="qt" id="edAiBtn" aria-label="AI 记账">' + ic('sparkles') + '</button></div>' +
      catBlock + accBlock +
      '<div class="field"><label>备注</label><input id="noteInput" class="input" placeholder="如：和室友吃火锅" maxlength="80" value="' + esc(draft.note) + '"></div>' +
      '<div class="chips scroll" id="noteSug" style="margin:-6px 0 10px"></div>' +
      '<button class="btn sm line block" id="moreToggle" style="margin:12px 0">' +
      (editorMoreOpen ? '收起更多选项 ⌃' : '更多选项：时间 · 标签 · 周期 · 报销 · 凭证图片 ⌄') + '</button>' +
      '<div id="moreBox"' + (editorMoreOpen ? '' : ' class="hidden"') + '>' +
      '<div class="field"><label>时间</label>' +
      '<div class="row"><input id="timeInput" class="input grow" type="datetime-local" value="' + draft.occurred + '">' +
      '<button class="btn sm line" id="nowBtn" style="flex:none">此刻</button></div></div>' +
      '<div class="field"><label>标签（逗号分隔，可留空）</label><input id="tagInput" class="input" placeholder="如：聚餐,AA" maxlength="40" value="' + esc(draft.tags) + '"></div>' +
      extraBlock +
      imgBlock +
      '</div>' +
      '<div class="err" id="edErr" role="alert"></div>' +
      '<div class="sheet-foot editor-actions">' +
      /* 全弹层只有一个「保存」。键盘贴着它展开，右下角是「完成」（只收起键盘）。
         v1.27：新增态左边加一个「再记」（保存后不关弹层接着记下一笔），
         原来它只在 ⋯ 菜单里，连记场景要多点两次才发现；宽度固定不挤压主按钮，
         高度不变，P0-2 尺寸验收不受影响。 */
      (!editingId ? '<button class="btn line" id="edQuickAdd" style="flex:0 0 92px" aria-label="保存并再记一笔">再记</button>' : '') +
      '<button class="btn' + (!editingId ? '' : ' block') + '" id="edSave"' + (!editingId ? ' style="flex:1"' : '') + '>' + (editingId ? '保存修改' : '保存') + '</button>' +
      '<div class="keypad-wrap hidden" id="keypadWrap">' +
      '<div class="keypad" id="keypad">' +
      [['7', ''], ['8', ''], ['9', ''], ['⌫', 'fn'],
       ['4', ''], ['5', ''], ['6', ''], ['+', 'op'],
       ['1', ''], ['2', ''], ['3', ''], ['−', 'op'],
       ['.', ''], ['0', ''], ['×', 'op'], ['÷', 'op'],
       ['清空', 'fn wide'], ['完成', 'ok wide']].map(([k, cls]) =>
        '<button type="button" class="' + cls + '" data-k="' + esc(k) + '">' + esc(k) + '</button>').join('') +
      '</div></div>' +
      '</div>'
    )

    /* 打开弹层 / 异步插入「常用备注」后调用。v4 缺陷 5 要让「更多选项」不被吸底的保存栏
     盖住，所以得往下滚；但一滚到底在横屏手机（390px 高）会把金额和分类顶出首屏，
     用户第一眼只剩保存栏（_audit2 报了两期的老问题）。矮视口下保存栏是静态的、
     排在内容流末尾，压根不遮挡 —— 那种情况不滚，停在工作区顶部。
     保存栏吸在滚动区底部，它当前的上沿就是遮挡线，直接拿真实位置算最准。 */
  function revealMoreOption() {
    const s = $('#sheet'), f = s.querySelector('.sheet-foot')
    if (getComputedStyle(f).position === 'static') return
    const m = s.querySelector('#moreToggle')
    s.scrollTop += Math.ceil(m.getBoundingClientRect().bottom - f.getBoundingClientRect().top) + 8
  }

  /* 重绘后恢复滚动位置：打开时滚到「更多选项」露出为止（见 revealMoreOption）。 */
    const s0 = $('#sheet')
    if (editorScrollBottom && s0) {
      editorScrollBottom = false
      revealMoreOption()
    }
    else if (keepScroll) { const s = $('#sheet'); if (s) s.scrollTop = keepScroll }
    const moreBtn = $('#moreToggle')
    if (moreBtn) moreBtn.addEventListener('click', () => {
      syncDraftFromInputs()
      editorMoreOpen = !editorMoreOpen
      renderEditor(editingId)
      const box = $('#moreBox')
      if (box && editorMoreOpen && typeof box.scrollIntoView === 'function') box.scrollIntoView({ block: 'nearest' })
    })

    /* 事件绑定 */
    $('#edClose').addEventListener('click', closeSheet)
    $$('#typeSeg button').forEach(b => {
      b.addEventListener('click', () => {
        syncDraftFromInputs()
        draft.type = b.getAttribute('data-etype')
        /* 换了收支类型 → 换成该类型「上次用过的分类」（各自独立记忆） */
        draft.categoryId = draft.type === 'transfer' ? null : pickCategory(draft.type)
        draft.catFromMemory = !!draft.categoryId
        renderEditor(editingId)
      })
    })
    bindCatCells(editingId)
    $$('#accChips .chip').forEach(b => {
      b.addEventListener('click', () => {
        syncDraftFromInputs()
        draft.accountId = Number(b.getAttribute('data-aid'))
        renderEditor(editingId)
      })
    })

    $$('#toAccChips .chip').forEach(b => {
      b.addEventListener('click', () => {
        syncDraftFromInputs()
        draft.toAccountId = Number(b.getAttribute('data-aid'))
        renderEditor(editingId)
      })
    })
    $('#nowBtn').addEventListener('click', () => { $('#timeInput').value = F.localInput(new Date()) })
    $$('#freqChips .chip').forEach(b => {
      b.addEventListener('click', () => {
        $$('#freqChips .chip').forEach(x => x.classList.remove('on'))
        b.classList.add('on')
        draft.freq = b.getAttribute('data-freq')
      })
    })
    $$('#reimChips .chip').forEach(b => {
      b.addEventListener('click', () => {
        syncDraftFromInputs()

        draft.reimbStatus = b.getAttribute('data-reim') || ''
        draft.reimbursable = !!draft.reimbStatus
        renderEditor(editingId)
      })
    })
    $('#pickImg').addEventListener('click', () => $('#fileInput').click())
    $('#fileInput').addEventListener('change', e => {
      syncDraftFromInputs()
      const files = Array.prototype.slice.call(e.target.files || [])
      files.forEach(f => draft.newFiles.push({ file: f, url: URL.createObjectURL(f) }))
      renderEditor(editingId)
    })
    $$('[data-removenew]').forEach(b => {
      b.addEventListener('click', () => {
        syncDraftFromInputs()
        const i = Number(b.getAttribute('data-removenew'))
        const gone = draft.newFiles.splice(i, 1)[0]
        if (gone) { try { URL.revokeObjectURL(gone.url) } catch (e) { /* 忽略 */ } }
        renderEditor(editingId)
      })
    })
    $$('[data-remove]').forEach(b => {
      b.addEventListener('click', async () => {
        const id = Number(b.getAttribute('data-remove'))
        const path = b.getAttribute('data-path')
        /* 删除已上传凭证是永久操作（云端对象直接删），必须确认；失败要给提示 */
        const ok = await confirmBox('删除这张凭证图片？删除后无法恢复。')
        if (!ok) return
        b.disabled = true
        try {
          await S.removeAttachment(id, path)
          if (!sheetOpen || !b.isConnected) return
          syncDraftFromInputs()
          draft.keepAtts = draft.keepAtts.filter(a => a.id !== id)
          renderEditor(editingId)
        } catch (e) {
          b.disabled = false
          toast('删除失败，请重试')
        }
      })
    })
    /* 已有图片取显示 URL */
    $$('#imgGrid img[data-aid]').forEach(async img => {
      const att = draft.keepAtts.find(a => String(a.id) === img.getAttribute('data-aid'))
      if (!att) return
      const url = await S.imageUrl(att)
      if (url) img.src = url
      img.addEventListener('click', () => { if (img.src) lightbox(img.src) })
    })

    /* 右上角「⋯」：把「再记一笔 / 存为模板 / 删除」从吸底栏收进来，
       吸底栏只留一个主按钮（全站唯一的「保存」） */
    const moreOp = $('#edMore')
    const edMenu = $('#edMenu')
    if (moreOp && edMenu) {
      moreOp.addEventListener('click', () => {
        const on = edMenu.classList.contains('hidden')
        if (on && $('#tplPanel').childElementCount) {
          $('#tplPanel').replaceChildren()
          $('#tplPickBtn').setAttribute('aria-expanded', 'false')
        }
        edMenu.classList.toggle('hidden', !on)
        moreOp.setAttribute('aria-expanded', on ? 'true' : 'false')
      })
    }
    $('#edSave').addEventListener('click', () => saveEditor(editingId))
    const cont = $('#edContinue')
    if (cont) cont.addEventListener('click', () => saveEditor(null, false, true))
    const qa = $('#edQuickAdd')
    if (qa) qa.addEventListener('click', () => saveEditor(null, false, true))
    const tplBtn = $('#edTpl')
    if (tplBtn) tplBtn.addEventListener('click', () => saveAsTemplate())
    const vb = $('#voiceBtn')
    if (vb) vb.addEventListener('click', () => startVoice(editingId))
    const tpb = $('#tplPickBtn')
    if (tpb) tpb.addEventListener('click', () => guardBtn(tpb, () => openTemplatePicker(true)))
    const aiBtn = $('#edAiBtn')
    if (aiBtn) aiBtn.addEventListener('click', () => Lazy.need('smart').then(m => m && m.openAiSheet()))
    const ruleBtn = $('#edRuleBtn')
    if (ruleBtn) ruleBtn.addEventListener('click', () => {
      if (editingId) { toast('编辑已有账目时不套用规则'); return }
      const hits = applySmartRules(false, true)
      if (!hits.length) { toast('没有命中任何规则'); return }
      /* 规则命中的常是子分类（如「餐饮·零食饮料」），必须展开子分类行，
         否则界面上只看到父分类被选中，用户以为规则没生效 */
      draft.subOpen = true
      renderEditor(editingId)
    })
    const ruleCfg = $('#edRuleCfg')
    if (ruleCfg) ruleCfg.addEventListener('click', () => Lazy.need('smart').then(m => m && m.openRuleManager()))

    /* 备注智能补全：点历史备注直接填，并顺手跑一遍规则 */
    const noteInput = $('#noteInput')
    if (noteInput) {
      /* 备注框回车 = 保存（桌面键盘习惯；备注是单行 input，回车别浪费） */
      noteInput.addEventListener('keydown', e => {
        if (e.key === 'Enter' && !e.isComposing && !e.repeat) { e.preventDefault(); const s = $('#edSave'); if (s) s.click() }
      })
      noteInput.addEventListener('blur', () => {
        if (editingId) return
        const before = JSON.stringify([draft.categoryId, draft.accountId, draft.tags])
        const hits = applySmartRules()
        const after = JSON.stringify([draft.categoryId, draft.accountId, draft.tags])
        /* 只原地同步选中态：整体重绘会吞掉用户接下来的那一击（焦点切换与点击同程），
           还会收起已展开的键盘、把弹层弹回顶部 */
        if (hits.length && before !== after) { draft.subOpen = true; syncEditorSelection(editingId) }
      })
    }
    Lazy.need('smart').then(m => {
      if (!m) return
      const seq = editorSeq
      m.noteSuggestions().then(list => {
        if (seq !== editorSeq) return
        const box = $('#noteSug')
        if (!box || !list || !list.length) return
        const cur = (draft.note || '').trim()
        const hits = list.filter(n => n !== cur).slice(0, 10)
        if (!hits.length) { box.innerHTML = ''; return }
        box.innerHTML = '<span class="tiny muted" style="align-self:center">常用：</span>' +
          hits.map(n => '<button class="chip" data-note="' + esc(n) + '">' + esc(n) + '</button>').join('')
        /* 这一行是懒加载异步出现的，出现时会把下面的内容顶下去 ~46px，
           刚贴底的滚动位置就失效了，「更多选项」又躲回保存栏后面（v4 缺陷 5）。
           同样只滚到「刚好露出」，不一滚到底（见 revealMoreOption）。 */
        if (!editorKpOpen) revealMoreOption()
        $$('#noteSug .chip').forEach(b => b.addEventListener('click', () => {
          const el = $('#noteInput')
          if (!el) return
          el.value = b.getAttribute('data-note')
          draft.note = el.value
          if (!editingId && applySmartRules()) renderEditor(editingId)
        }))
      })
    })
    /* 计算器实时回显：以运算符结尾时先算前面一段，当作「当前累计」，
       这样边按边算（7 → + → 8 → ×）都能看到数，而不是一直提示算式错误 */
    const amtEl = $('#amtInput')
    const echoEl = $('#calcEcho')
    const echo = () => {
      const s = amtEl.value.trim()
      if (!s) { echoEl.textContent = '支持算式，如 12+8.5×2'; return }
      if (/^[0-9.]+$/.test(s)) { echoEl.textContent = ''; return }
      const tail = /[+\-*/×÷−]$/.test(s)
      const v = evalAmount(tail ? s.slice(0, -1) : s)
      echoEl.innerHTML = isNaN(v)
        ? '<span style="color:var(--expense)">算式无法识别</span>'
        : (tail ? '当前 ' : '= ') + '<b>¥' + F.yuan(F.toCents(v)) + '</b>'
    }
    amtEl.addEventListener('input', echo)
    echo()

    /* 自研键盘：数字/小数点直接追加；连按运算符替换上一个；小数点每段只允许一个 */
    const kp = $('#keypad')
    const kpWrap = $('#keypadWrap')
    const setKp = on => {
      editorKpOpen = on
      if (kpWrap) kpWrap.classList.toggle('hidden', !on)
      const s = $('#sheet')
      if (s) {
        s.classList.toggle('kp-open', on)
        /* 键盘展开后保存栏长高 5 行（实测 345px），「更多选项」会被整段盖住。
           这时不能滚到底（金额框会被顶出视口，用户输不了数），
           而是把金额框送到可视区顶部，表单其余部分照常滚动（v4 缺陷 5）。 */
        if (on) {
          const box = $('#amtBox')
          if (box) s.scrollTop = Math.max(0, box.offsetTop - 8)
        }
      }
    }
    /* 点金额区才展开键盘：默认收起，让「分类 / 账户 / 保存」都在首屏 */
    const amtBox = $('#amtBox')
    if (amtBox) amtBox.addEventListener('click', () => { if (!editorKpOpen) setKp(true) })
    if (kpWrap) setKp(!!editorKpOpen)
    if (kp) kp.addEventListener('click', e => {
      const btn = e.target.closest ? e.target.closest('button[data-k]') : null
      if (!btn) return
      const k = btn.getAttribute('data-k')
      /* 「完成」只收起键盘，不提交 —— 提交只有一个入口：#edSave */
      if (k === '完成') { setKp(false); return }
      let v = amtEl.value
      if (k === '清空') v = ''
      else if (k === '⌫') v = v.slice(0, -1)
      else if (k === '+' || k === '−' || k === '×' || k === '÷') {
        v = /[+\-*/×÷−]$/.test(v) ? v.slice(0, -1) + k : v + k
      } else if (k === '.') {
        const seg = v.split(/[+\-*/×÷−]/).pop()
        if (seg.indexOf('.') >= 0) return
        v = v + (seg === '' ? '0.' : '.')
      } else v = v + k
      amtEl.value = v
      draft.amount = v
      echo()
    })
    /* Enter 直接保存 */
    amtEl.addEventListener('keydown', e => {
      if (e.key === 'Enter' && !e.isComposing && !e.repeat) { e.preventDefault(); saveEditor(editingId) }
    })
    /* 桌面端打开时自动聚焦金额并全选，省去一次点击（重绘时不重复抢焦点） */
    if (editorFocusPending) {
      editorFocusPending = false
      if (window.innerWidth >= 640) { try { amtEl.focus(); amtEl.select() } catch (e) { /* 忽略 */ } }
    }
    if (editingId) {
      $('#edDup').addEventListener('click', () => saveEditor(editingId, true))
      $('#edDelete').addEventListener('click', async () => {
        if (!await UI.confirm('删除后会进入回收站，可随时恢复，确定删除？')) return
        await S.deleteTransaction(editingId)
        buzz(20)
        closeSheet(true)
        toast('已移入回收站')
        window.App.refresh()
      })
    }
  }

  /* 校验失败必须「看得见」：原来 #edErr 在表单最末尾（moreBox 之后），
     弹层滚到中间时完全看不到，用户以为「点了保存没反应」。
     现在同时做三件事：toast 提示 + 滚到出错字段 + 字段红框。 */
  function edFail(msg, fieldId) {
    const err = $('#edErr')
    if (err) err.textContent = msg
    toast(msg)
    if (!fieldId) return
    const el = $('#' + fieldId)
    if (!el) return
    el.classList.add('invalid')
    try { if (el.scrollIntoView) el.scrollIntoView({ block: 'center', behavior: 'smooth' }) } catch (e) { /* 忽略 */ }
    setTimeout(() => { try { el.classList.remove('invalid') } catch (e) { /* 忽略 */ } }, 2400)
  }

  let editorSaving = false
  async function saveEditor(editingId, duplicate, keepAdding) {
    if (editorSaving) return
    const amount = evalAmount($('#amtInput').value)
    if (!amount || amount <= 0) { edFail('请输入大于 0 的金额（可用算式）', 'amtBox'); return }

    /* AI 未匹配的字段须由用户确认，保存时不能被规则悄悄填回默认项。 */
    if (draft.aiReview) {
      if (!draft.accountId) { edFail('请确认并选择账户', 'accChips'); return }
      if (draft.type !== 'transfer' && !draft.categoryId) { edFail('请确认并选择分类', 'catGrid'); return }
    }

    /* 规则引擎兜底：只在字段为空时补齐，并合并规则里的标签 */
    let ruleHits = []
    if (window.Smart && draft.type !== 'transfer') {
      const preview = {
        txn_type: draft.type,
        amount: amount,
        /* 同 applySmartRules：记忆来的分类不阻挡规则命中 */
        category_id: draft.catFromMemory ? null : draft.categoryId,
        account_id: draft.accountId,
        note: $('#noteInput').value.trim(),
        tags: $('#tagInput').value.split(/[,，\s]+/).map(s => s.trim()).filter(Boolean),
      }
      ruleHits = window.Smart.applyRules(preview, { fillOnly: true })
      if (preview.category_id) { draft.categoryId = preview.category_id; draft.catFromMemory = false }
      if (preview.account_id) draft.accountId = preview.account_id
      $('#tagInput').value = preview.tags.join(',')
    }

    if (draft.type !== 'transfer' && !draft.categoryId) { edFail('请选择分类', 'catGrid'); return }
    if (!draft.accountId) { edFail('请选择账户', 'accChips'); return }
    if (draft.type === 'transfer' && (!draft.toAccountId || draft.toAccountId === draft.accountId)) {
      edFail('转账需要选择两个不同账户', 'toAccChips'); return
    }

    /* AI 的已知币种必须跟随草稿到最终选定账户，避免人工选账户时丢失单位。 */
    if (draft.aiReview) {
      const account = S.accounts().find(a => a.id === draft.accountId)
      const toAccount = draft.type === 'transfer' ? S.accounts().find(a => a.id === draft.toAccountId) : null
      if (!account || (draft.type === 'transfer' && !toAccount)) {
        $('#edErr').textContent = '账户已不可用，请重新选择'; return
      }
      if (draft.aiCurrency && (account.currency || 'CNY') !== draft.aiCurrency) {
        $('#edErr').textContent = '识别金额币种为 ' + draft.aiCurrency + '，请选择同币种账户；如需换算，请退出后手动核对金额'; return
      }
      if (toAccount && (account.currency || 'CNY') !== (toAccount.currency || 'CNY')) {
        $('#edErr').textContent = '跨币种转账不能沿用同一个识别金额，请退出后手动核对两边金额'; return
      }
    }

    const payload = {
      txn_type: draft.type,
      amount: amount,
      occurred_at: F.iso(F.parseInput($('#timeInput').value)),
      account_id: draft.accountId,
      to_account_id: draft.type === 'transfer' ? draft.toAccountId : null,
      category_id: draft.type === 'transfer' ? null : draft.categoryId,
      note: $('#noteInput').value.trim(),
      tags: $('#tagInput').value.split(/[,，\s]+/).map(s => s.trim()).filter(Boolean),
      /* 三种报销状态都保留 reimbursable=true（「这笔是代垫」），
         具体到哪一步由本机覆盖层记录 —— 已报销的也要能在台账里看到 */
      reimbursable: draft.type === 'expense' && !!draft.reimbStatus,
    }
    /* 复制一笔时不继承单号：那是原账目的身份，复制品不该冒用 */
    if (draft.ordNo && !duplicate) payload.tags = payload.tags.concat('_ord:' + draft.ordNo)

    const btn = $('#edSave')
    editorSaving = true
    btn.disabled = true
    btn.textContent = '保存中…'
    let committedId = null
    let partialWarning = ''
    /* 用户把 AI / 规则给的分类改了 → 记住「这条备注 → 你选的分类」，下次自动套用 */
    let learnedFix = null
    if (window.Smart && draft.suggestedCatId && payload.txn_type !== 'transfer' &&
        payload.category_id && payload.category_id !== draft.suggestedCatId && payload.note) {
      try { learnedFix = window.Smart.learnCategoryFix(payload.note, payload.category_id, { kind: payload.txn_type }) } catch (e) { learnedFix = null }
    }
    try {
      let id = editingId
      if (editingId && !duplicate) {
        await S.updateTransaction(editingId, payload, draft.baseUpdatedAt)
        committedId = editingId
      } else {
        if (duplicate) payload.occurred_at = F.iso(new Date())
        const t = await S.addTransaction(payload)
        id = t.id
        committedId = id
        if (!duplicate && draft.freq) {
          const day = F.dstr(F.parseInput($('#timeInput').value))
          await S.addRecurring({
            txn_type: payload.txn_type, amount: payload.amount,
            account_id: payload.account_id, to_account_id: payload.to_account_id,
            category_id: payload.category_id, note: payload.note, tags: payload.tags,
            reimbursable: payload.reimbursable,
            freq: draft.freq,
            start_date: day,
            last_run_date: day,   /* 当前这条本身就是第一期，补记从下一期开始 */
            active: true,
          })
        }
      }
      if (!duplicate && draft.newFiles.length) {
        btn.textContent = '上传图片…'
        const uploaded = []
        for (const f of draft.newFiles) {
          try {
            const up = await S.uploadImage(f.file)
            uploaded.push(up)
          } catch (e) { partialWarning = '部分凭证上传失败，请重新添加' }
        }
        if (uploaded.length) await S.addAttachments(id, uploaded)
        dropDraftFiles()
      }
      editorSaving = false
      /* 报销状态写本机覆盖层（不改表结构）：核销只改状态，不写新账目，
         所以月支出 / 收入 / 净资产都不变 */
      try {
        const exEl = $('#reimExpect')
        writeReimb(committedId, draft.type === 'expense' ? draft.reimbStatus : '', exEl ? exEl.value : draft.reimbExpect)
      } catch (e) { /* 忽略 */ }
      buzz(15)
      closeSheet(true)
      if (window.Smart) window.Smart.invalidateNoteCache()
      /* 记录分类使用频次，下次打开记账弹窗时常用分类排到前面 */
      if (!editingId || duplicate) bumpCatUse(payload.category_id)
      /* 记住这次用的账户与分类，下次新建时预选（编辑已有账目时也更新，跟随最近习惯） */
      saveLastPick(payload.txn_type, payload.account_id, payload.category_id)
      let msg = duplicate ? '已复制再记一笔（时间取现在，图片不复制）' : editingId ? '已更新' : '已记录'
      if (ruleHits.length) msg += ' · 自动归类：' + ruleHits.join('、')
      if (learnedFix) msg += ' · 已记住「' + learnedFix.kw + '」以后归到' + (S.categoryName(payload.category_id) || '该分类')
      /* 保存后仍保留用户的筛选。当前页看不到新记录时给出原因，避免误以为没保存又记一遍。 */
      const st = window.App.state
      const checkingList = st.tab === 'home' && st.homeView === 'list' && filterActive(st.filters)
      const hint = checkingList ? filterSummary(st.filters) : ''
      const feedback = msg + (partialWarning ? ' · ' + partialWarning : '')
      toast(feedback)
      const refreshed = window.App.refresh()
      if (checkingList && !keepAdding && !partialWarning) {
        Promise.resolve(refreshed).then(() => {
          if (st.tab === 'home' && st.homeView === 'list' && hint === filterSummary(st.filters) && filterActive(st.filters) &&
              !sheetOpen && toastShown === feedback && $('#kwInput') && !st.txns.some(t => t.id === committedId)) {
            toastShow(msg + ' · 当前列表已筛选，可清空筛选查看')
          }
        }).catch(() => {})
      }
      if (keepAdding && !partialWarning) openEditor(null, payload.txn_type, { accountId: payload.account_id, categoryId: payload.category_id })
      /* 预算阈值提醒（异步执行，不阻塞保存；只在跨过阈值时提示） */
      if (payload.txn_type === 'expense') checkBudgetAlert(F.toCents(amount))
    } catch (e) {
      if (e && e.code === 'CONFLICT') {
        /* 别的设备在我们编辑期间改过这条。绝不静默覆盖 —— 把两版摆出来让用户选。 */
        editorSaving = false
        showConflictLazy(e, editingId, payload)
        return
      }
      if (committedId != null) {
        editorSaving = false
        closeSheet(true)
        window.App.refresh()
        openSheet('<div class="sheet-head"><b class="sheet-title">账目已保存</b><button class="btn sm line" id="partialClose">关闭</button></div>' +
          '<p>账目已保存，但周期规则或凭证未完成：' + esc(e.message || '请检查网络') + '</p><p class="small muted">请在已保存的账目中补充凭证，或在周期记账中检查规则。无需重新记账。</p>')
        $('#partialClose').addEventListener('click', closeSheet)
      } else {
        btn.disabled = false
        btn.textContent = editingId ? '保存修改' : '保存'
        $('#edErr').textContent = '保存失败：' + (e.message || '请检查网络后重试')
      }
    } finally { editorSaving = false }
  }

  /* 冲突弹窗放在懒加载模块 js/sync-sheet.js 里 —— 只有真的冲突时才用得上，
     首屏余量极薄（155KB 硬线），这类长文案不该占预算。 */
  function showConflictLazy(err, id, payload) {
    window.Lazy.need('syncui').then(function (m) {
      if (!m || !m.showConflict) throw new Error('模块不可用')
      m.showConflict(err, id, payload)
    }).catch(function () {
      const b = $('#edSave')
      if (b) { b.disabled = false; b.textContent = '保存修改' }
      const box = $('#edErr')
      if (box) box.textContent = '这条已被其他设备改过。请刷新页面后重新打开这条记录再保存。'
    })
  }

  /* ---------- 记账模板 ---------- */
  async function saveAsTemplate() {
    syncDraftFromInputs()
    const amount = String(draft.amount || '').trim() ? evalAmount(draft.amount) : null
    if (amount !== null && !(amount > 0 && isFinite(amount))) return edFail('请填写有效金额，或留空后再存为模板', 'amtBox')
    const def = draft.note || (draft.categoryId ? S.categoryName(draft.categoryId) : '')
    const name = ((await UI.askText('给这个模板起个名字（如：午饭、地铁通勤）：', def)) || '').trim()
    if (!name) return
    try {
      await S.addTemplate({
        name,
        txn_type: draft.type,
        amount,
        account_id: draft.accountId || null,
        to_account_id: draft.type === 'transfer' ? draft.toAccountId : null,
        category_id: draft.type === 'transfer' ? null : draft.categoryId,
        note: draft.note || '',
        tags: (draft.tags || '').split(/[,，\s]+/).map(s => s.trim()).filter(Boolean),
        book_id: S.currentBookId(),
      })
      toast('已存为模板「' + name + '」')
    } catch (e) { toast('保存模板失败') }
  }

  /* 模板只预填白名单字段。重新走新建流程，清除上一笔的订单号、报销、凭证和版本。 */
  function applyTemplate(tpl) {
    return openEditor(null, tpl.txn_type, {
      amount: tpl.amount, categoryId: tpl.category_id, accountId: tpl.account_id,
      toAccountId: tpl.to_account_id, note: tpl.note, tags: tpl.tags,
    })
  }

  async function openTemplatePicker(inline) {
    const version = sheetVersion
    const panel = inline && $('#tplPanel')
    if (inline && !panel) return
    if (panel && panel.childElementCount) { panel.replaceChildren(); $('#tplPickBtn').setAttribute('aria-expanded', 'false'); return }
    let tpls
    try { tpls = await S.listTemplates() } catch (e) { toast('模板加载失败，请重试'); return }
    if (version !== sheetVersion || editorSaving) return
    let html = '<div class="sheet-head"><span class="sheet-title">套用模板</span><button id="tplClose" class="btn sm line">' + (inline ? '收起' : '关闭') + '</button></div>'
    if (!tpls.length) {
      html += '<div class="empty" style="padding:12px">还没有模板<div class="small" style="margin-top:4px">填好常用的一笔，点「⋯ → 存为模板」</div></div>'
    } else {
      html += tpls.map(t => {
        const cat = t.category_id ? S.categoryName(t.category_id) : ''
        const acc = t.account_id && S.accounts().find(a => a.id === t.account_id)
        const symbol = esc(F.currencySym((acc && acc.currency) || 'CNY'))
        const amt = t.amount != null ? F.moneySym(F.toCents(t.amount), symbol) + ' · ' : ''
        return '<div class="list-item tpl-item"><button class="tpl-use grow" data-tpl="' + t.id + '">' +
          '<span class="ico">' + ic('star') + '</span>' +
          '<span class="grow"><b>' + esc(t.name) + '</b>' +
          '<span class="small muted">' + (amt ? '<span class="num">' + amt + '</span>' : '') +
          esc(cat) + (t.note && t.note !== t.name ? ' · ' + esc(t.note) : '') + '</span></span>' +
          '</button>' + (inline ? '' : '<button class="btn sm line" aria-label="删除模板 ' + esc(t.name) + '" data-tpldel="' + t.id + '">删除</button>') + '</div>'
      }).join('')
    }
    if (inline) {
      $('#edMenu').classList.add('hidden')
      $('#edMore').setAttribute('aria-expanded', 'false')
      panel.innerHTML = html
      $('#tplPickBtn').setAttribute('aria-expanded', 'true')
      $('#sheet').scrollTop = 0
      $('#tplClose').addEventListener('click', () => { panel.replaceChildren(); $('#tplPickBtn').setAttribute('aria-expanded', 'false'); $('#tplPickBtn').focus() })
    } else {
      openSheet(html)
      $('#tplClose').addEventListener('click', closeSheet)
    }
    $$('#sheet [data-tpl]').forEach(el => {
      el.addEventListener('click', async (e) => {
        if (e.target.hasAttribute('data-tpldel')) return
        const tpl = tpls.find(x => x.id === Number(el.getAttribute('data-tpl')))
        if (!tpl) return
        if (inline && editorDirty() && !await confirmBox('套用模板会替换未保存的内容，原账目不会改变。', '套用模板')) return
        if (sheetOpen && el.isConnected) applyTemplate(tpl)
      })
    })
    $$('#sheet [data-tpldel]').forEach(b => {
      b.addEventListener('click', async (e) => {
        e.stopPropagation()
        if (!await UI.confirm('删除该模板？')) return
        await S.deleteTemplate(Number(b.getAttribute('data-tpldel')))
        if (!sheetOpen || !b.isConnected) return
        if (panel) panel.replaceChildren()
        openTemplatePicker(inline)
      })
    })
  }

  async function openTemplateManager() { await openTemplatePicker() }

  /* ---------- 回收站 ---------- */

  /* ---------- 界面与配色（字号 / 涨跌配色） ---------- */

  /* ---------- 应用锁（本机 PIN）→ 已搬进 manage.js ---------- */
  function openLockSettings() { return Lazy.need('manage').then(m => m && m.openLockSettings()) }

  function openThemeSettings() { return Lazy.need('manage').then(m => m && m.openThemeSettings()) }

  /* ---------- 新手指引 / 安装引导 / 关于 ---------- */
  /* 帮助 / 安装指引 / 关于：长静态文案搬到懒加载模块 js/legal.js，
     这里只留转发层（首屏 gzip 预算硬线，见 tests/_perf4.js） */
  function openHelp() { return Lazy.need('legal').then(m => m && m.openHelp()) }
  function openFeedback() { return Lazy.need('legal').then(m => m && m.openFeedback()) }
  function openInstallGuide() { return Lazy.need('legal').then(m => m && m.openInstallGuide()) }
  function openAbout() { return Lazy.need('legal').then(m => m && m.openAbout()) }

  /* ---------- 账号与同步 / 首次引导（转发到懒加载模块）----------
     这三个界面不常用但很重要，代码放懒加载的 vault.js，避免顶破首屏 150KB 硬线。 */
  const hub = fn => Lazy.need('vault').then(m => m && m[fn] && m[fn]())
  function openSyncHub() { return hub('openSyncHub') }
  function replayOnboard() { return hub('replayOnboard') }


  /* ---------- 法律文本 ----------
     主体名称与联系方式从 window.APP_INFO 读取（见 js/config.js）。
     留空时不静默使用占位符，而是在文首插一条醒目的「未配置」提示条，
     避免开发者忘了填就提交审核（微信审核会核对主体与联系方式是否真实）。 */
  const APP_INFO = window.APP_INFO || {}
  const OPERATOR = String(APP_INFO.operator || '').trim()
  const CONTACT = String(APP_INFO.contact || '').trim()
  /* 隐私指引 / 用户协议同样搬进 js/legal.js */
  function privacyHtml() { return '' }
  function termsHtml() { return '' }
  function openPrivacy() { return Lazy.need('legal').then(m => m && m.openPrivacy()) }
  function openTerms() { return Lazy.need('legal').then(m => m && m.openTerms()) }

  /* 隐私同意标记（P1-12 起确认前移到登录页勾选，这里只读写标记） */
  function needConsent() {
    try { return localStorage.getItem('ledger10_privacy_ok') !== '1' } catch (e) { return false }
  }
  function markConsent() {
    try { localStorage.setItem('ledger10_privacy_ok', '1') } catch (e) { /* 忽略 */ }
  }
  /* ---------- CSV 导入/导出转发层（实现已迁到懒加载 js/csv.js，v1.9.4 首屏瘦身） ---------- */
  async function importCsvText(text) {
    const m = await Lazy.csv()
    if (!m) throw new Error('CSV 解析组件未加载，请刷新页面后重试')
    return m.importCsvText(text)
  }
  async function parseCsvText(text) {
    const m = await Lazy.csv()
    if (!m) throw new Error('CSV 解析组件未加载，请刷新页面后重试')
    return m.parseCsvText(text)
  }
  function commitRows(rows, options) {
    return Lazy.csv().then(m => m.commitRows(rows, options))
  }
  function openImportPreview(parsed, fileName) {
    return Lazy.csv().then(m => m.openImportPreview(parsed, fileName))
  }
  function exportCsv() {
    return Lazy.csv().then(m => m.exportCsv())
  }

  return {
    $, $$, toast, openSheet, closeSheet, lightbox, ic, requireBudgetBook, tabSkeleton,
    confirm: confirmBox, askText: askText,
    renderOverview, renderHome, renderStats, renderAssets, renderMe, ledgerEmpty,
    openEditor, loadMore, periodRange, periodTitle, openPeriodPicker,
    openBookSheet, openCategoryBudget, openSubscriptionSheet, openReminderSettings,
    openThemeSettings, openBackupSheet, openGoalEditor, evalAmount, openUiSettings, applyGoalAuto,
    goalLink, setGoalLink, goalAutoAll, setGoalAuto,
    openFxSettings, invalidateReimb,
    importCsvText, parseCsvText, commitRows, openImportPreview, budgetExecCard, openMonthBudget, openLockSettings,
    openHelp, openFeedback, openInstallGuide, openAbout, openDemoData,
    openPrivacy, openTerms, needConsent, markConsent,
    openSyncHub, replayOnboard, exportCsv, openViewsSheet, filterActive, guardBtn,
  }
})()

/* 各模块直接调 ic()，挂全局别名 */
window.ic = window.UI.ic
