const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { JSDOM } = require('jsdom')

function setup() {
  const dom = new JSDOM(
    '<main id="mainView"><div id="content">当前记录</div></main>' +
    '<div id="sheet" tabindex="-1"></div><div id="mask"></div><div id="toast"></div>',
    { url: 'https://ledger.test', runScripts: 'outside-only', pretendToBeVisual: true })
  const w = dom.window
  let saved = 0
  const accounts = [{ id: 1, name: '现金', icon: '钞', currency: 'CNY' }]
  const categories = [{ id: 1, name: '餐饮', txn_type: 'expense' }]
  /* 该分类近 90 天有 5 笔 ¥10 的小额支出：P90 = ¥10 */
  const history = [1, 2, 3, 4, 5].map(i => ({
    id: i, note: '小额', amount: '10', txn_type: 'expense', category_id: 1, account_id: 1,
    occurred_at: '2026-11-' + String(10 + i) + 'T12:00:00', deleted_at: null,
  }))
  w.eval(fs.readFileSync(path.join(__dirname, '..', 'js/format.js'), 'utf8'))
  w.TXN_TYPE_LABEL = { expense: '支出', income: '收入', transfer: '转账' }
  w.Lazy = { need: async () => null }
  w.DB = { mode: 'guest', state: { sourceId: 'one', categories }, accounts: () => accounts, allAccounts: () => accounts,
    category: id => categories.find(c => c.id === id), rootCategories: () => categories, childCategories: () => [],
    categoryName: id => (categories.find(c => c.id === id) || {}).name || '', accountName: () => '现金', budgetOf: () => null,
    listTransactions: async () => ({ rows: history, total: history.length }), listAttachments: async () => [],
    addTransaction: async () => { saved++; return { id: 100 + saved } } }
  w.App = { state: { attachments: {}, tab: 'home' }, refresh: async () => {}, renderTab: () => {} }
  w.eval(fs.readFileSync(path.join(__dirname, '..', 'js/ui.js'), 'utf8'))
  return { w, dom, saved: () => saved, $: s => w.document.querySelector(s), turn: () => new Promise(r => setImmediate(r)) }
}

async function fillAndSave(h, amount) {
  await h.w.UI.openEditor(null)
  h.$('#amtInput').value = amount
  if (h.$('[data-cid="1"]')) h.$('[data-cid="1"]').click()
  if (h.$('#accChips [data-aid="1"]')) h.$('#accChips [data-aid="1"]').click()
  h.$('#edSave').click()
  await h.turn()
  await h.turn()
}

test('新记支出超过该分类 P90 时保存前轻确认；确认后落账', async () => {
  const h = setup()
  try {
    await fillAndSave(h, '500')
    assert.ok(h.$('#cfYes'), '出现「金额比平时大」确认层')
    assert.ok(h.$('#cfBody').textContent.includes('500'))
    assert.equal(h.saved(), 0, '确认前不落账')
    h.$('#cfYes').click()
    await h.turn()
    assert.equal(h.saved(), 1, '确认无误后保存')
  } finally { h.dom.window.close() }
})

test('取消确认不落账；金额在平日水平内不打扰；开关关闭后跳过检查', async () => {
  const h = setup()
  try {
    await fillAndSave(h, '500')
    assert.ok(h.$('#cfYes'))
    h.$('#cfNo').click()
    await h.turn()
    assert.equal(h.saved(), 0, '取消后不保存')

    await fillAndSave(h, '9')
    await h.turn()
    assert.equal(h.saved(), 1, '低于 P90 直接保存，无确认层')

    h.w.localStorage.setItem('ledger10_amount_check', 'off')
    await fillAndSave(h, '500')
    await h.turn()
    assert.equal(h.saved(), 2, '开关关闭后不再检查')
  } finally { h.dom.window.close() }
})
