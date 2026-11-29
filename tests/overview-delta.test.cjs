const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { JSDOM } = require('jsdom')

function setup({ prevRows, summary } = {}) {
  const dom = new JSDOM('<main id="mainView"><div id="overview"></div></main>', {
    url: 'https://ledger.test', runScripts: 'outside-only', pretendToBeVisual: true })
  const w = dom.window
  const accounts = [{ id: 1, name: '现金', currency: 'CNY' }]
  const categories = [{ id: 1, name: '餐饮', txn_type: 'expense' }]
  w.eval(fs.readFileSync(path.join(__dirname, '..', 'js/format.js'), 'utf8'))
  w.TXN_TYPE_LABEL = { expense: '支出', income: '收入', transfer: '转账' }
  w.Lazy = { need: async () => null }
  w.DB = { mode: 'guest', state: { sourceId: 'one', categories }, accounts: () => accounts, allAccounts: () => accounts,
    category: id => categories.find(c => c.id === id), rootCategories: () => categories, childCategories: () => [],
    categoryName: () => '餐饮', accountName: () => '现金', budgetOf: () => null,
    monthlySummary: async () => summary || [{ month_key: '2026-11', income: '0', expense: '1000', txn_count: 5 }],
    listTransactions: async o => {
      /* 空账本探测（limit 1）与环比查询共用一个桩 */
      if (o && o.limit === 1) return { rows: [], total: 1 }
      return { rows: prevRows || [], total: (prevRows || []).length }
    },
    listRecurring: async () => [] }
  w.App = { state: { tab: 'home', scope: 'month', year: 2026, month: 11 }, refresh: async () => {}, setTab: () => {} }
  w.eval(fs.readFileSync(path.join(__dirname, '..', 'js/ui.js'), 'utf8'))
  return { w, dom, $: s => w.document.querySelector(s), turn: () => new Promise(r => setImmediate(r)) }
}

const row = (id, amount, type) => ({
  id, note: '样例' + id, amount: String(amount), txn_type: type || 'expense',
  category_id: 1, account_id: 1, occurred_at: '2026-10-15T12:00:00',
})

test('月环比：本月支出高于上月同期显示 ↑，颜色用支出色', async () => {
  const h = setup({ prevRows: [row(1, 500)] })
  try {
    await h.w.UI.renderOverview(h.w.App.state)
    const html = h.$('#overview').innerHTML
    assert.ok(html.includes('↑100%'), '¥1000 vs ¥500 → +100%')
    assert.ok(html.includes('ov-delta'))
    assert.ok(html.includes('var(--expense)'))
  } finally { h.dom.window.close() }
})

test('月环比：低于上月同期显示 ↓，颜色用收入色；上月无支出则不显示', async () => {
  const h = setup({ prevRows: [row(1, 2000)] })
  try {
    await h.w.UI.renderOverview(h.w.App.state)
    assert.ok(h.$('#overview').innerHTML.includes('↓50%'))
    assert.ok(h.$('#overview').innerHTML.includes('var(--income)'))
  } finally { h.dom.window.close() }

  const none = setup({ prevRows: [] })
  try {
    await none.w.UI.renderOverview(none.w.App.state)
    assert.ok(!none.$('#overview').innerHTML.includes('ov-delta'), '除数无意义时隐藏')
  } finally { none.dom.window.close() }
})

test('月环比：只在月范围出现，年/全部范围不显示', async () => {
  const h = setup({ prevRows: [row(1, 500)] })
  try {
    h.w.App.state.scope = 'year'
    await h.w.UI.renderOverview(h.w.App.state)
    assert.ok(!h.$('#overview').innerHTML.includes('ov-delta'))
  } finally { h.dom.window.close() }
})
