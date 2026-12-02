/* 数据体检（懒加载模块 js/integrity.js · window.Integrity）
 * ------------------------------------------------------------------
 * 为什么要有这一页：P0/P1 修的是「别再产生坏数据」，但已经存在的坏数据
 * （删除账本时中断留下的孤儿行、同步幂等标记、账目没了的凭证）没人看得见。
 * 这里把本机 IndexedDB 全量扫一遍，列出问题与样例，并做一次「恢复演练」。
 *
 * 纪律：默认只读。唯一会改动数据的是「清理幂等标记」——只摘 tags 里的
 * `_op:` 标记，不碰金额、时间与关联，且点之前会二次确认。
 * ------------------------------------------------------------------ */
;(function () {
  'use strict'
  const MAX_SAMPLES = 3

  function F() { return window.Fmt }
  function U() { return window.UI }
  function ic(name) { return window.ic ? window.ic(name) : '' }
  function sv(v) { return v == null ? '' : String(v) }

  function idSet(rows) {
    const m = new Set()
    ;(rows || []).forEach(r => { if (r && r.id != null) m.add(sv(r.id)) })
    return m
  }
  function push(list, o) {
    if (!o || !o.count) return
    list.push({
      key: o.key, label: o.label, level: o.level || 'warn', count: o.count,
      samples: (o.samples || []).slice(0, MAX_SAMPLES),
      hint: o.hint || '', fix: o.fix || '',
    })
  }

  /* ---------------- 扫描 ---------------- */
  async function scan() {
    const Idb = window.Idb
    if (!Idb) return { ok: false, error: '本机数据库不可用，无法体检' }
    const d = {}
    for (const name of Idb.STORES) {
      try { d[name] = await Idb.all(name) } catch (e) { d[name] = [] }
    }
    const books = d.books || []
    const cats = d.categories || []
    const accs = d.accounts || []
    const txns = d.transactions || []
    const atts = d.attachments || []
    const blobs = d.attachment_blobs || []
    const bookIds = idSet(books)
    const catIds = idSet(cats)
    const accIds = idSet(accs)
    const txnIds = idSet(txns)
    const blobIds = idSet(blobs)
    const live = txns.filter(t => t && !t.deleted_at)
    const issues = []

    /* 1. 账本 id 悬空：删除账本时子表搬移中断会留下这类行 */
    if (books.length) {
      let n = 0
      const sm = []
      const tables = [['accounts', accs], ['categories', cats], ['transactions', txns],
        ['budgets', d.budgets], ['recurring', d.recurring], ['goals', d.goals], ['templates', d.templates]]
      tables.forEach(pair => {
        (pair[1] || []).forEach(r => {
          if (r && r.book_id != null && !bookIds.has(sv(r.book_id))) {
            n++
            if (sm.length < MAX_SAMPLES) sm.push(pair[0] + ' #' + sv(r.id))
          }
        })
      })
      push(issues, { key: 'orphanBook', label: '账本 id 悬空（指向已不存在的账本）', level: 'bad', count: n, samples: sm,
        hint: '多为删除账本时子表搬移中断留下，会让统计与同步对不上' })
    }

    /* 2. 分类悬空 */
    {
      let n = 0
      const sm = []
      live.forEach(t => {
        if (t.category_id != null && !catIds.has(sv(t.category_id))) {
          n++
          if (sm.length < MAX_SAMPLES) sm.push('#' + sv(t.id) + ' ' + sv(t.note))
        }
      })
      push(issues, { key: 'orphanCat', label: '账目的分类已不存在', level: 'warn', count: n, samples: sm,
        hint: '在明细里重新选一次分类即可' })
    }

    /* 3. 账户悬空：会影响余额与统计 */
    {
      let n = 0
      const sm = []
      live.forEach(t => {
        const bad = !accIds.has(sv(t.account_id)) ||
          (t.txn_type === 'transfer' && !accIds.has(sv(t.to_account_id)))
        if (bad) {
          n++
          if (sm.length < MAX_SAMPLES) sm.push('#' + sv(t.id) + ' ' + sv(t.note))
        }
      })
      push(issues, { key: 'orphanAcc', label: '账目的账户已不存在', level: 'bad', count: n, samples: sm,
        hint: '会影响余额与统计，建议在明细里改到现有账户' })
    }

    /* 4. 凭证与账目对账 */
    {
      let n = 0
      const sm = []
      atts.forEach(a => {
        if (a && a.transaction_id != null && !txnIds.has(sv(a.transaction_id))) {
          n++
          if (sm.length < MAX_SAMPLES) sm.push(sv(a.file_name) || ('#' + sv(a.id)))
        }
      })
      push(issues, { key: 'orphanAtt', label: '凭证挂在不存在的账目上', level: 'warn', count: n, samples: sm,
        hint: '账目已彻底删除但凭证没清掉，可到文件柜里清理' })
    }

    /* 5. 凭证图片缺失（只有元数据行，没有 blob） */
    {
      let n = 0
      const sm = []
      atts.forEach(a => {
        if (a && !blobIds.has(sv(a.id)) && !a.blob) {
          n++
          if (sm.length < MAX_SAMPLES) sm.push(sv(a.file_name) || ('#' + sv(a.id)))
        }
      })
      push(issues, { key: 'missingBlob', label: '凭证只有记录、图片已丢失', level: 'warn', count: n, samples: sm,
        hint: '常见于老版本升级，可重新上传' })
    }

    /* 6. 同步幂等标记残留（唯一支持一键清理的项） */
    {
      let n = 0
      let tags = 0
      const sm = []
      txns.forEach(t => {
        const arr = (t && Array.isArray(t.tags)) ? t.tags : []
        const hit = arr.filter(x => typeof x === 'string' && x.indexOf('_op:') === 0)
        if (hit.length) {
          n++
          tags += hit.length
          if (sm.length < MAX_SAMPLES) sm.push('#' + sv(t.id) + ' ' + sv(t.note))
        }
      })
      push(issues, { key: 'opTags', label: '同步幂等标记残留在标签里', level: 'warn', count: n, samples: sm,
        fix: 'opTags', hint: '共 ' + tags + ' 个标记；清理只动标签，不改金额' })
    }

    /* 7. 同表重复 id */
    {
      let n = 0
      const sm = []
      Idb.STORES.forEach(name => {
        const seen = new Set()
        ;(d[name] || []).forEach(r => {
          const k = r && sv(r.id)
          if (!k) return
          if (seen.has(k)) {
            n++
            if (sm.length < MAX_SAMPLES) sm.push(name + ' #' + k)
          }
          seen.add(k)
        })
      })
      push(issues, { key: 'dupId', label: '同一张表里出现重复 id', level: 'bad', count: n, samples: sm,
        hint: '可能导致账目互相覆盖，建议先导出备份再处理' })
    }

    /* 8. 金额 / 类型 / 时间不合法 */
    {
      let n = 0
      const sm = []
      live.forEach(t => {
        const cents = F().toCents(t.amount)
        const bad = ['expense', 'income', 'transfer'].indexOf(t.txn_type) < 0 ||
          !(Number(t.amount) > 0) || !Number.isSafeInteger(cents) ||
          !isFinite(new Date(t.occurred_at).getTime())
        if (bad) {
          n++
          if (sm.length < MAX_SAMPLES) sm.push('#' + sv(t.id) + ' ' + sv(t.note))
        }
      })
      push(issues, { key: 'badAmount', label: '金额 / 类型 / 时间不合法', level: 'bad', count: n, samples: sm,
        hint: '这类账目会让统计与备份校验失败' })
    }

    /* 9. 净值快照异常（字段是 cents + day） */
    {
      let n = 0
      const sm = []
      ;(d.networth_snapshots || []).forEach(r => {
        if (!r || !isFinite(Number(r.cents)) || !/^\d{4}-\d{2}-\d{2}$/.test(sv(r.day))) {
          n++
          if (sm.length < MAX_SAMPLES) sm.push(sv(r && r.id))
        }
      })
      push(issues, { key: 'badSnap', label: '净值快照数据异常', level: 'warn', count: n, samples: sm,
        hint: '删掉这一行即可，趋势图会按账目重算' })
    }

    /* 10. 备份新鲜度 */
    const backup = { days: null, level: 'ok', message: '' }
    try {
      const v = window.Lazy ? await window.Lazy.need('vault') : null
      const days = v && v.daysSinceBackup ? v.daysSinceBackup() : null
      backup.days = days
      if (days == null) {
        backup.level = 'warn'
        backup.message = '还没有备份过，换手机或清缓存就找不回来'
      } else if (days > 30) {
        backup.level = 'warn'
        backup.message = '上次备份是 ' + days + ' 天前，建议现在导一份'
      } else {
        backup.message = '上次备份 ' + (days === 0 ? '就在今天' : days + ' 天前') + '，没问题'
      }
    } catch (e) { backup.message = '备份状态读取失败' }

    /* 11. 恢复演练：把当前数据当成一份备份，跑一遍只读校验（不写库） */
    let drill = { ok: false, message: '' }
    try {
      const G = window.GuestStore
      const mode = (window.DB && window.DB.mode) || 'guest'
      if (G && G.dump && G.validate) {
        const r = G.validate({ app: 'ledger10', version: 2, data: await G.dump() })
        drill = {
          ok: true,
          message: '本机 ' + r.transactions + ' 笔账目、' + r.attachments + ' 个凭证结构完整，可无损恢复' +
            (mode === 'guest' ? '' : '（当前为登录模式，演练基于本机副本）'),
        }
      } else {
        drill.message = '恢复演练需要本机数据模块，请刷新后重试'
      }
    } catch (e) {
      drill = { ok: false, message: '恢复演练未通过：' + ((e && e.message) || '结构异常') }
    }

    return { ok: true, at: F().iso(new Date()), mode: (window.DB && window.DB.mode) || 'guest', issues: issues, backup: backup, drill: drill }
  }

  /* ---------------- 一键修复：清理幂等标记 ---------------- */
  async function fixOpTags() {
    const Idb = window.Idb
    if (!Idb) return 0
    const rows = await Idb.all('transactions')
    let fixed = 0
    for (const t of rows) {
      if (!t || !Array.isArray(t.tags)) continue
      const next = t.tags.filter(x => !(typeof x === 'string' && x.indexOf('_op:') === 0))
      if (next.length === t.tags.length) continue
      await Idb.put('transactions', Object.assign({}, t, { tags: next }))
      fixed++
    }
    if (fixed && window.GuestStore && window.GuestStore.state) {
      /* 让内存缓存与 IndexedDB 对齐，列表页不用重开 */
      try { if (window.GuestStore.invalidateTxnCache) window.GuestStore.invalidateTxnCache() } catch (e) { /* 忽略 */ }
    }
    return fixed
  }

  /* ---------------- 面板 ---------------- */
  function head() {
    return '<div class="sheet-head"><span class="sheet-title">' + ic('check') + ' 数据体检</span>' +
      '<button id="itClose" class="btn sm line">关闭</button></div>'
  }

  function issueHtml(x) {
    const color = x.level === 'bad' ? 'var(--expense)' : 'var(--warn-ink)'
    return '<div class="list-item" style="align-items:flex-start">' +
      '<div class="grow" style="min-width:0">' +
      '<div style="font-weight:600">' + F().escapeHtml(x.label) +
      '<span class="small" style="color:' + color + ';margin-left:6px">' + x.count + ' 处</span></div>' +
      (x.hint ? '<div class="small muted">' + F().escapeHtml(x.hint) + '</div>' : '') +
      (x.samples.length ? '<div class="tiny muted" style="margin-top:2px">例：' + F().escapeHtml(x.samples.join('、')) + '</div>' : '') +
      '</div>' +
      (x.fix ? '<button class="btn sm line" data-itfix="' + x.fix + '" style="flex:none">清理</button>' : '') +
      '</div>'
  }

  async function render() {
    const box = document.getElementById('itBody')
    if (!box) return
    box.innerHTML = '<div class="small muted">正在检查…</div>'
    let r
    try { r = await scan() } catch (e) { r = { ok: false, error: (e && e.message) || '检查失败' } }
    if (!box) return
    if (!r.ok) {
      box.innerHTML = '<div class="card" style="color:var(--expense)">' + F().escapeHtml(r.error || '检查失败') + '</div>' +
        '<button class="btn line block" id="itAgain" style="margin-top:8px">重新检查</button>'
      bind()
      return
    }
    const bad = r.issues.filter(x => x.level === 'bad').length
    const warn = r.issues.length - bad
    const summary = r.issues.length
      ? '<div class="card" style="background:var(--brand-soft);box-shadow:none">' +
        '<b>' + (bad ? '发现 ' + bad + ' 类需要处理的问题' : '没有严重问题') + '</b>' +
        '<div class="small muted" style="margin-top:4px">' +
        (warn ? '另有 ' + warn + ' 类小问题' : '其余检查都通过') +
        ' · 检查时间 ' + F().escapeHtml(r.at.replace('T', ' ').slice(0, 19)) + '</div></div>'
      : '<div class="card" style="background:var(--brand-soft);box-shadow:none"><b>' + ic('check') + ' 一切正常</b>' +
        '<div class="small muted" style="margin-top:4px">孤儿行、幂等残留、凭证对账、金额校验全部通过</div></div>'
    const list = r.issues.length
      ? '<div class="divider">问题清单</div><div class="card" style="padding:0">' + r.issues.map(issueHtml).join('') + '</div>'
      : ''
    const bk = '<div class="divider">备份</div>' +
      '<div class="card" style="box-shadow:none">' +
      '<div class="small" style="color:' + (r.backup.level === 'warn' ? 'var(--warn-ink)' : 'var(--text)') + '">' +
      F().escapeHtml(r.backup.message) + '</div></div>'
    const dr = '<div class="divider">恢复演练</div>' +
      '<div class="card" style="box-shadow:none">' +
      '<div class="small" style="color:' + (r.drill.ok ? 'var(--text)' : 'var(--expense)') + '">' +
      F().escapeHtml(r.drill.message) + '</div>' +
      '<div class="tiny muted" style="margin-top:4px">只读校验，不会写入或改动任何数据</div></div>'
    box.innerHTML = summary + list + bk + dr +
      '<button class="btn line block" id="itAgain" style="margin-top:10px">重新检查</button>' +
      '<div class="small muted" style="margin-top:8px">体检只读。唯一会改动数据的是「清理」幂等标记——只摘标签，不动金额与关联。</div>'
    bind()
  }

  function bind() {
    const again = document.getElementById('itAgain')
    if (again) again.addEventListener('click', render)
    const UU = U()
    document.querySelectorAll('[data-itfix]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const kind = btn.getAttribute('data-itfix')
        if (kind !== 'opTags') return
        if (!await UU.confirm('清理同步幂等标记？\n\n只会摘掉标签里以 _op: 开头的内部标记，金额、时间、分类、账户都不变。')) return
        btn.disabled = true
        try {
          const n = await fixOpTags()
          UU.toast(n ? '已清理 ' + n + ' 笔账目的幂等标记' : '没有需要清理的标记')
        } catch (e) { UU.toast('清理失败：' + ((e && e.message) || '未知原因')) }
        await render()
      })
    })
  }

  async function open() {
    const UU = U()
    UU.openSheet(head() + '<div id="itBody"><div class="small muted">正在检查…</div></div>')
    const close = document.getElementById('itClose')
    if (close) close.addEventListener('click', UU.closeSheet)
    await render()
  }

  window.Integrity = { scan: scan, fixOpTags: fixOpTags, open: open }
})()
