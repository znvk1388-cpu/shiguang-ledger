const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { JSDOM } = require('jsdom')

function setup({ rows } = {}) {
  const dom = new JSDOM('<div id="sheet"></div><div id="toast"></div>', { url: 'https://ledger.test', runScripts: 'outside-only' })
  const w = dom.window
  const toasts = [], opened = [], tabs = [], shifts = []
  const categories = [{ id: 1, name: '餐饮', kind: 'expense' }, { id: 2, name: '工资', kind: 'income' }]
  w.Fmt = {
    escapeHtml: s => String(s == null ? '' : s),
    toCents: v => Math.round(parseFloat(v) * 100),
    yuan: c => (c / 100).toFixed(2),
  }
  w.DB = {
    rootCategories: kind => categories.filter(c => c.kind === kind),
    childCategories: () => [],
    categoryName: id => (categories.find(c => c.id === id) || {}).name || '',
    accountName: () => '现金',
    listTransactions: async () => ({ rows: rows || [], total: (rows || []).length }),
  }
  w.UI = {
    openSheet: html => { w.document.querySelector('#sheet').innerHTML = html },
    closeSheet: () => { w.document.querySelector('#sheet').innerHTML = '' },
    toast: m => toasts.push(m),
    openEditor: (...a) => opened.push(a),
    exportCsv: () => {},
    openDemoData: () => {},
    proOk: () => true,
  }
  w.App = {
    state: { filters: { accountId: null, keyword: '', tag: '', minAmount: '', maxAmount: '', reimbursable: false, type: '' }, calDay: null, homeView: 'list' },
    setTab: t => tabs.push(t),
    shiftPeriod: d => shifts.push(d),
  }
  w.eval(fs.readFileSync(path.join(__dirname, '..', 'js/palette.js'), 'utf8'))
  return { w, dom, toasts, opened, tabs, shifts, $: s => w.document.querySelector(s), turn: () => new Promise(r => setImmediate(r)) }
}

const txnRow = { id: 5, note: '午餐', amount: '25', occurred_at: '2026-11-20T12:00:00', category_id: 1, account_id: 1, txn_type: 'expense' }

test('打开面板：动作区可见，最近账目加载后进入结果列表', async () => {
  const h = setup({ rows: [txnRow] })
  try {
    h.w.Palette.open()
    assert.ok(h.$('#palInput'), '搜索框存在')
    assert.ok(h.$('#palList').textContent.includes('记一笔'))
    assert.ok(h.$('#palList').textContent.includes('导出 CSV'))
    await h.turn()
    assert.ok(h.$('#palList').textContent.includes('午餐'), '最近账目出现在默认列表')
  } finally { h.dom.window.close() }
})

test('输入匹配：分类、期间切换与账目按相关性出现，点选执行', async () => {
  const h = setup({ rows: [txnRow] })
  try {
    h.w.Palette.open()
    await h.turn()
    const input = h.$('#palInput')
    input.value = '餐饮'
    input.dispatchEvent(new h.w.Event('input', { bubbles: true }))
    assert.ok(h.$('#palList').textContent.includes('分类：餐饮'))
    h.$('[data-pal="0"]').click()
    assert.deepEqual(h.tabs, ['home'])
    assert.equal(h.w.App.state.filters.categoryId, 1)
    assert.equal(h.w.App.state.filters.type, 'expense')
    assert.ok(h.toasts.some(m => String(m).includes('餐饮')))
  } finally { h.dom.window.close() }
})

test('重复上一笔：带出最近一笔金额/分类/账户进入编辑器', async () => {
  const h = setup({ rows: [txnRow] })
  try {
    h.w.Palette.open()
    await h.turn()
    const input = h.$('#palInput')
    input.value = '同款'
    input.dispatchEvent(new h.w.Event('input', { bubbles: true }))
    assert.ok(h.$('#palList').textContent.includes('再记一笔同款'))
    h.$('[data-pal="0"]').click()
    await h.turn()
    assert.equal(h.opened.length, 1)
    assert.equal(h.opened[0][0], null, '新建而非编辑')
    assert.equal(h.opened[0][1], 'expense', '类型跟随上一笔')
    assert.equal(h.opened[0][2].amount, '25')
    assert.equal(h.opened[0][2].categoryId, 1)
  } finally { h.dom.window.close() }
})

test('最近使用：选中入口写入本机记忆，重开面板排前', async () => {
  const h = setup({ rows: [] })
  try {
    h.w.Palette.open()
    const input = h.$('#palInput')
    input.dispatchEvent(new h.w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    assert.equal(h.opened.length, 1, '首项「记一笔」被执行')
    const stored = JSON.parse(h.w.localStorage.getItem('ledger10_palette_recent') || '[]')
    assert.ok(stored.some(x => x.id === 'act:add'), '稳定 id 写入 localStorage')
    h.w.Palette.open()
    assert.ok(h.$('#palList').textContent.includes('′ '), '最近使用排前且带 ′ 标记')
  } finally { h.dom.window.close() }
})


test('键盘操作：ArrowDown/Up 移动选中，Enter 执行首个动作（记一笔）', async () => {
  const h = setup({ rows: [] })
  try {
    h.w.Palette.open()
    const input = h.$('#palInput')
    input.dispatchEvent(new h.w.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }))
    assert.ok(h.$('.pal-item.on').getAttribute('data-pal') === '1')
    input.dispatchEvent(new h.w.KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }))
    assert.ok(h.$('.pal-item.on').getAttribute('data-pal') === '0')
    input.dispatchEvent(new h.w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    assert.equal(h.opened.length, 1, '回车执行选中项：记一笔 → openEditor(null)')
  } finally { h.dom.window.close() }
})

test('最近账目打开正确的编辑对象，外币和隐私金额正确显示', async () => {
  const row = { ...txnRow, amount: '125.50' }
  const h = setup({ rows: [row] })
  try {
    h.w.DB.allAccounts = () => [{ id: 1, currency: 'USD' }]
    h.w.Fmt.currencySym = code => code === 'USD' ? '$' : '¥'
    h.w.Fmt.privacy = () => h.w.localStorage.getItem('ledger10_privacy') === '1'
    h.w.Palette.open()
    await h.turn()
    const item = () => Array.from(h.w.document.querySelectorAll('.pal-item')).find(x => x.textContent.includes('午餐'))
    assert.match(item().textContent, /\$125\.50/)
    item().click()
    assert.equal(h.opened[0][0].id, row.id)
    assert.equal(h.opened[0][0].note, '午餐')
    h.w.localStorage.setItem('ledger10_privacy', '1')
    h.w.Palette.open()
    await h.turn()
    assert.match(item().textContent, /\*\*\*\*/)
    assert.doesNotMatch(h.$('#palList').textContent, /125\.50/)
    assert.doesNotMatch(h.w.localStorage.getItem('ledger10_palette_recent'), /午餐|125\.50/)
  } finally { h.dom.window.close() }
})

test('最近动作重复使用只显示一次，并始终只有一个最近标记', async () => {
  const h = setup()
  try {
    for (let i = 0; i < 3; i++) {
      h.w.Palette.open()
      h.$('[data-pal="0"]').click()
    }
    h.w.Palette.open()
    const labels = Array.from(h.w.document.querySelectorAll('.pal-label'), x => x.textContent)
    assert.deepEqual(labels.filter(x => x.replace(/′ /g, '') === '记一笔'), ['′ 记一笔'])
  } finally { h.dom.window.close() }
})

test('重新打开命令面板时不显示旧账本，也不接受迟到的数据', async () => {
  const h = setup()
  try {
    h.w.DB.mode = 'guest'
    h.w.DB.state = { sourceId: 'A' }
    let finishOld
    let calls = 0
    h.w.DB.listTransactions = () => ++calls === 1
      ? Promise.resolve({ rows: [txnRow] })
      : calls === 2 ? new Promise(resolve => { finishOld = resolve }) : Promise.resolve({ rows: [] })
    h.w.Palette.open()
    await h.turn()
    assert.match(h.$('#palList').textContent, /午餐/)
    h.w.UI.closeSheet()
    h.w.Palette.open()
    h.w.UI.closeSheet()
    h.w.DB.state.sourceId = 'B'
    h.w.Palette.open()
    assert.doesNotMatch(h.$('#palList').textContent, /午餐/)
    finishOld({ rows: [txnRow] })
    await h.turn()
    h.$('#palInput').dispatchEvent(new h.w.Event('input'))
    assert.doesNotMatch(h.$('#palList').textContent, /午餐/)
  } finally { h.dom.window.close() }
})

test('再记一笔清除内部标记，关闭面板或切换账本后不打开迟到草稿', async () => {
  const h = setup()
  try {
    const row = { ...txnRow, tags: ['工作餐', '_ord:imported', '_op:rec:operation', 'auto'] }
    h.w.DB.mode = 'guest'
    h.w.DB.state = { sourceId: 'A' }
    let book = 'first'
    let finishRepeat
    h.w.DB.activeBookId = () => book
    h.w.DB.listTransactions = ({ limit }) => limit === 60 ? Promise.resolve({ rows: [] }) :
      new Promise(resolve => { finishRepeat = resolve })
    function pickRepeat() {
      h.w.Palette.open()
      const input = h.$('#palInput')
      input.value = '同款'
      input.dispatchEvent(new h.w.Event('input'))
      h.$('[data-pal="0"]').click()
    }
    pickRepeat()
    finishRepeat({ rows: [row] })
    await h.turn()
    assert.deepEqual(Array.from(h.opened[0][2].tags), ['工作餐'])
    pickRepeat()
    book = 'second'
    finishRepeat({ rows: [row] })
    await h.turn()
    assert.equal(h.opened.length, 1)
    h.w.UI.closeSheet()
    pickRepeat()
    h.w.UI.closeSheet()
    finishRepeat({ rows: [row] })
    await h.turn()
    assert.equal(h.opened.length, 1)
  } finally { h.dom.window.close() }
})

test('命令面板不会越过锁屏或覆盖已打开的编辑器', () => {
  const h = setup()
  try {
    const main = h.w.document.createElement('main')
    main.id = 'mainView'
    main.className = 'hidden'
    h.w.document.body.append(main)
    h.w.Palette.open()
    assert.equal(h.$('#palInput'), null)
    main.className = ''
    h.$('#sheet').setAttribute('aria-hidden', 'false')
    h.$('#sheet').innerHTML = '<input id="noteInput" value="未保存的备注">'
    h.w.Palette.open()
    assert.equal(h.$('#noteInput').value, '未保存的备注')
    assert.equal(h.$('#palInput'), null)
  } finally { h.dom.window.close() }
})

test('可按真实根分类接口搜索收入的子分类，并以收入筛选', () => {
  const h = setup()
  try {
    h.w.DB.childCategories = id => id === 2 ? [{ id: 3, name: '奖金', kind: 'income', parent_id: 2 }] : []
    h.w.Palette.open()
    const input = h.$('#palInput')
    input.value = '奖金'
    input.dispatchEvent(new h.w.Event('input'))
    assert.match(h.$('#palList').textContent,/分类：奖金/)
    h.$('[data-pal="0"]').click()
    assert.equal(h.w.App.state.filters.categoryId,3)
    assert.equal(h.w.App.state.filters.type,'income')
  } finally { h.dom.window.close() }
})

test('关闭命令面板后，迟到的懒加载面板不会覆盖新的记账草稿', async () => {
  const h = setup()
  try {
    let finish, openedAI = 0
    h.w.Lazy = { need: () => new Promise(resolve => { finish = resolve }) }
    h.w.Palette.open()
    const input = h.$('#palInput')
    input.value = 'ai'
    input.dispatchEvent(new h.w.Event('input'))
    h.$('[data-pal="0"]').click()
    h.w.UI.closeSheet()
    h.w.UI.openSheet('<input id="draftNote" value="未保存的草稿">')
    finish({ openAiSheet: () => { openedAI++; h.w.UI.openSheet('AI') } })
    await h.turn()
    assert.equal(openedAI,0)
    assert.equal(h.$('#draftNote').value,'未保存的草稿')
  } finally { h.dom.window.close() }
})

test('命令面板中的未激活用户看到 Pro 说明，已激活后直接等待最终 AI 模块', async () => {
  const h = setup()
  try {
    const requests = [], prompts = []
    let pro = false
    h.w.UI.proOk = () => pro
    h.w.UI.openProSheet = from => { prompts.push(from); h.w.UI.openSheet('Pro 说明') }
    h.w.Lazy = { need: async name => { requests.push(name); return { openAiSheet: () => h.w.UI.openSheet('AI 面板') } } }
    const pickAi = () => {
      h.w.Palette.open()
      const input = h.$('#palInput')
      input.value = 'ai'
      input.dispatchEvent(new h.w.Event('input'))
      h.$('[data-pal="0"]').click()
    }
    pickAi()
    assert.deepEqual(prompts,['ai'])
    assert.deepEqual(requests,[])
    pro = true
    pickAi()
    await h.turn()
    assert.deepEqual(requests,['ai'])
    assert.equal(h.$('#sheet').textContent,'AI 面板')
  } finally { h.dom.window.close() }
})

test('命令面板调用真实回收站，回收站查询迟到后不接管后开的草稿', async () => {
  const h = setup()
  try {
    let finishReads
    h.w.DB.listTransactions = ({ includeDeleted }) => includeDeleted ? new Promise(resolve => { finishReads = resolve }) : Promise.resolve({ rows: [] })
    h.w.UI.$ = h.$
    h.w.UI.$$ = selector => Array.from(h.w.document.querySelectorAll(selector))
    h.w.UI.ic = h.w.ic = () => ''
    h.w.eval(fs.readFileSync(path.join(__dirname, '..', 'js/manage.js'), 'utf8'))
    h.w.Lazy = { need: async () => h.w.Manage }
    h.w.Palette.open()
    const input = h.$('#palInput')
    input.value = '回收站'
    input.dispatchEvent(new h.w.Event('input'))
    h.$('[data-pal="0"]').click()
    await h.turn()
    h.w.UI.closeSheet()
    h.w.UI.openSheet('<input id="draftNote" value="未保存的草稿">')
    finishReads({ rows: [] })
    await h.turn()
    assert.equal(h.$('#draftNote')?.value,'未保存的草稿')
  } finally { h.dom.window.close() }
})
