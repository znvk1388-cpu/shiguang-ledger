const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { JSDOM } = require('jsdom')

/* 编辑器域：与 editor-interaction 同一套最小桩，额外补删除/恢复与列表查询 */
function setupEditor() {
  const dom = new JSDOM(
    '<main id="mainView"><div id="content">当前记录</div></main>' +
    '<div id="sheet" tabindex="-1"></div><div id="mask"></div><div id="toast"></div>',
    { url: 'https://ledger.test', runScripts: 'outside-only', pretendToBeVisual: true })
  const w = dom.window
  const deleted = [], restored = []
  const accounts = [{ id: 1, name: '现金', icon: '钞', currency: 'CNY' }]
  const categories = [{ id: 1, name: '餐饮', txn_type: 'expense' }]
  w.eval(fs.readFileSync(path.join(__dirname, '..', 'js/format.js'), 'utf8'))
  w.TXN_TYPE_LABEL = { expense: '支出', income: '收入', transfer: '转账' }
  w.Lazy = { need: async () => null }
  w.DB = { mode: 'guest', state: { sourceId: 'one', categories }, accounts: () => accounts, allAccounts: () => accounts,
    category: id => categories.find(c => c.id === id), rootCategories: () => categories, childCategories: () => [],
    categoryName: id => (categories.find(c => c.id === id) || {}).name || '', accountName: () => '现金', budgetOf: () => null,
    listTransactions: async () => ({ rows: [], total: 0 }), listAttachments: async () => [],
    getTransaction: async id => ({ id }),
    deleteTransaction: async id => { deleted.push(id) },
    restoreTransaction: async id => { restored.push(id) },
    addTransaction: async () => ({ id: 1 }) }
  w.App = { state: { attachments: {}, tab: 'home' }, refresh: async () => {}, renderTab: () => {} }
  w.eval(fs.readFileSync(path.join(__dirname, '..', 'js/ui.js'), 'utf8'))
  return { w, dom, deleted, restored, $: s => w.document.querySelector(s), turn: () => new Promise(r => setImmediate(r)) }
}

const txn = { id: 7, note: '老账', amount: '20', txn_type: 'expense', category_id: 1, account_id: 1,
  occurred_at: '2026-11-20T12:00:00', updated_at: '2026-11-20T12:00:01', reimbursable: false, tags: [] }

test('toast 支持操作按钮：点击执行 fn 并收起', () => {
  const h = setupEditor()
  try {
    let ran = 0
    h.w.UI.toast('已删除', { action: { label: '撤销', fn: () => { ran++ } } })
    const el = h.$('#toast')
    const btn = el.querySelector('.toast-act')
    assert.ok(btn, '操作按钮已渲染')
    assert.equal(btn.textContent, '撤销')
    assert.ok(el.classList.contains('has-act'))
    btn.click()
    assert.equal(ran, 1)
    assert.ok(!el.classList.contains('on'), '点击后立即收起')
  } finally { h.dom.window.close() }
})

test('普通 toast 不渲染操作按钮', () => {
  const h = setupEditor()
  try {
    h.w.UI.toast('已保存')
    assert.ok(!h.$('#toast .toast-act'))
  } finally { h.dom.window.close() }
})

test('编辑器删除账目后，5 秒内可一键撤销（恢复进原账本）', async () => {
  const h = setupEditor()
  try {
    await h.w.UI.openEditor(txn)
    h.$('#edDelete').click()
    assert.ok(h.$('#cfYes'), '删除前有确认层')
    h.$('#cfYes').click()
    await h.turn()
    await h.turn()
    assert.deepEqual(h.deleted, [7])
    const btn = h.$('#toast .toast-act')
    assert.ok(btn, '删除后的 toast 带撤销按钮')
    btn.click()
    await h.turn()
    assert.deepEqual(h.restored, [7], '点击撤销调用 restoreTransaction')
  } finally { h.dom.window.close() }
})

test('统计下钻：明细页出现面包屑，返回按钮清筛选回统计页', async () => {
  const dom = new JSDOM('<main id="mainView"><div id="content"></div></main>', { url: 'https://ledger.test', runScripts: 'outside-only' })
  const w = dom.window
  try {
    const backCalls = []
    w.localStorage.setItem('ledger10_home_budget', 'off')
    const accounts = [{ id: 1, currency: 'CNY' }]
    const row = { id: 3, note: '午饭', account_id: 1, amount: '12', txn_type: 'expense', occurred_at: '2026-11-20T12:00:00', category_id: 1 }
    w.DB = { mode: 'guest', activeBookId: () => 1,
      listTransactions: async () => ({ rows: [row], total: 1 }),
      listRecurring: async () => [], listAttachments: async () => ({}),
      accounts: () => accounts, allAccounts: () => accounts, category: () => ({ id: 1, name: '餐饮' }), categoryName: () => '餐饮', accountName: () => '' }
    const state = { tab: 'home', homeView: 'list', scope: 'month', year: 2026, month: 11, loaded: 100, drillFrom: 'stats',
      filters: { type: 'expense', accountId: null, categoryId: 1, keyword: '', tag: '', minAmount: '', maxAmount: '', reimbursable: false } }
    w.eval(fs.readFileSync(path.join(__dirname, '..', 'js/format.js'), 'utf8'))
    w.eval(fs.readFileSync(path.join(__dirname, '..', 'js/ui.js'), 'utf8'))
    w.App = { state, refresh: () => w.UI.renderHome(state), drillBackToStats: () => { backCalls.push(1); return true } }
    await w.UI.renderHome(state)
    const crumb = w.document.querySelector('#crumbBack')
    assert.ok(crumb, '面包屑返回按钮存在')
    assert.ok(w.document.querySelector('.crumb-bar').textContent.includes('餐饮'))
    crumb.click()
    assert.equal(backCalls.length, 1)
  } finally { dom.window.close() }
})
