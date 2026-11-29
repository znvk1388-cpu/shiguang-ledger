const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { JSDOM } = require('jsdom')

function setup({ prevRows, transactions, month = 11 } = {}) {
  const dom = new JSDOM('<main id="mainView"><div id="overview"></div></main>', {
    url: 'https://ledger.test', runScripts: 'outside-only', pretendToBeVisual: true })
  const w = dom.window
  const RealDate = w.Date
  w.Date = class extends RealDate {
    constructor(...args) { super(...(args.length ? args : [2026, 10, 15, 12])) }
  }
  const entries = transactions || [
    row(100, 1000, 'expense', '2026-11-10'),
    ...(prevRows || [])
  ]
  const inRange = (from, to) => entries.filter(t =>
    (!from || new Date(t.occurred_at) >= new Date(from)) &&
    (!to || new Date(t.occurred_at) < new Date(to)))
  const accounts = [{ id: 1, name: '现金', currency: 'CNY' }]
  const categories = [{ id: 1, name: '餐饮', txn_type: 'expense' }]
  w.eval(fs.readFileSync(path.join(__dirname, '..', 'js/format.js'), 'utf8'))
  w.TXN_TYPE_LABEL = { expense: '支出', income: '收入', transfer: '转账' }
  w.Lazy = { need: async () => null }
  w.DB = { mode: 'guest', state: { sourceId: 'one', categories }, accounts: () => accounts, allAccounts: () => accounts,
    category: id => categories.find(c => c.id === id), rootCategories: () => categories, childCategories: () => [],
    categoryName: () => '餐饮', accountName: () => '现金', budgetOf: () => null,
    monthlySummary: async (from, to) => {
      const rows = inRange(from, to)
      return [{ income: 0, expense: rows.filter(t => t.txn_type === 'expense').reduce((n, t) => n + Number(t.amount), 0), txn_count: rows.length }]
    },
    listTransactions: async ({ from, to, limit }) => {
      const rows = inRange(from, to)
      return { rows: rows.slice(0, limit), total: rows.length }
    },
    listRecurring: async () => [] }
  w.App = { state: { tab: 'home', scope: 'month', year: 2026, month }, refresh: async () => {}, setTab: () => {} }
  w.eval(fs.readFileSync(path.join(__dirname, '..', 'js/ui.js'), 'utf8'))
  return { w, dom, $: s => w.document.querySelector(s), turn: () => new Promise(r => setImmediate(r)) }
}

const row = (id, amount, type, day = '2026-10-15') => ({
  id, note: '样例' + id, amount: String(amount), txn_type: type || 'expense',
  category_id: 1, account_id: 1, occurred_at: day + 'T12:00:00',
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

test('历史二月按完整的一月比较，纳入一月 31 日的支出', async () => {
  const h = setup({ month: 2, transactions: [
    row(1, 500, 'expense', '2026-01-28'),
    row(2, 500, 'expense', '2026-01-31'),
    row(3, 500, 'expense', '2026-02-01'),
  ] })
  try {
    await h.w.UI.renderOverview(h.w.App.state)
    assert.equal(h.$('.ov-delta').textContent, '↓50%')
  } finally { h.dom.window.close() }
})

test('本月环比排除本月尚未到日期的支出，概览保留整月金额', async () => {
  const h = setup({ transactions: [
    row(1, 200, 'expense', '2026-10-15'),
    row(2, 800, 'expense', '2026-10-20'),
    row(3, 100, 'expense', '2026-11-15'),
    row(4, 900, 'expense', '2026-11-20'),
  ] })
  try {
    await h.w.UI.renderOverview(h.w.App.state)
    assert.equal(h.$('.ov-delta').textContent, '↓50%')
    assert.match(h.$('.ov-delta').parentElement.textContent, /1,000/)
  } finally { h.dom.window.close() }
})

test('切换月份后，较晚返回的旧概览不覆盖新卡片', async () => {
  const h = setup({ transactions: [
    row(1, 80, 'expense', '2026-10-01'),
    row(2, 900, 'expense', '2026-11-01'),
  ] })
  const st = h.w.App.state
  const realSummary = h.w.DB.monthlySummary
  let release
  let first = true
  const gate = new Promise(resolve => { release = resolve })
  h.w.DB.monthlySummary = async (...args) => {
    if (first) { first = false; await gate }
    return realSummary(...args)
  }
  try {
    const late = h.w.UI.renderOverview(st)
    await h.turn()
    st.month = 10
    await h.w.UI.renderOverview(st)
    assert.match(h.$('#overview .balance').textContent, /80/)
    release()
    await late
    assert.match(h.$('#overview .balance').textContent, /80/)
  } finally { release(); h.dom.window.close() }
})

test('开启隐私模式立即收起旧环比，刷新后也不显示', async () => {
  const h = setup({ prevRows: [row(1, 500)] })
  try {
    await h.w.UI.renderOverview(h.w.App.state)
    assert.ok(h.$('.ov-delta'))
    h.w.document.body.classList.add('privacy')
    const pending = h.w.UI.renderOverview(h.w.App.state)
    const hiddenImmediately = !h.$('.ov-delta')
    await pending
    assert.equal(hiddenImmediately, true)
    assert.equal(h.$('.ov-delta'), null)
  } finally { h.dom.window.close() }
})
