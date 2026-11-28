const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { JSDOM } = require('jsdom')

function setup({ rows } = {}) {
  const dom = new JSDOM('<div id="sheet"></div><div id="toast"></div>', { url: 'https://ledger.test', runScripts: 'outside-only' })
  const w = dom.window
  const toasts = [], opened = [], tabs = [], shifts = []
  const categories = [{ id: 1, name: '餐饮' }, { id: 2, name: '交通' }]
  w.Fmt = {
    escapeHtml: s => String(s == null ? '' : s),
    toCents: v => Math.round(parseFloat(v) * 100),
    yuan: c => (c / 100).toFixed(2),
  }
  w.DB = {
    rootCategories: () => categories,
    childCategories: () => [],
    categoryName: id => (categories.find(c => c.id === id) || {}).name || '',
    accountName: () => '现金',
    listTransactions: async () => ({ rows: rows || [], total: (rows || []).length }),
  }
  w.UI = {
    openSheet: html => { w.document.querySelector('#sheet').innerHTML = html },
    closeSheet: () => { w.document.querySelector('#sheet').innerHTML = '' },
    toast: m => toasts.push(m),
    openEditor: t => opened.push(t),
    exportCsv: () => {},
    openDemoData: () => {},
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
