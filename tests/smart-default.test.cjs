const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { JSDOM } = require('jsdom')

const turn = () => new Promise(r => setImmediate(r))

function bucketOf(d) {
  const h = d.getHours()
  return h >= 5 && h < 11 ? 0 : h >= 11 && h < 15 ? 1 : h >= 15 && h < 18 ? 2 : h >= 18 && h < 22 ? 3 : 4
}
const BUCKET_HOURS = [6, 13, 16, 20, 23]

function setup(rows) {
  const dom = new JSDOM(
    '<main id="mainView"><div id="content">当前记录</div></main>' +
    '<div id="sheet" tabindex="-1"></div><div id="mask"></div><div id="toast"></div>',
    { url: 'https://ledger.test', runScripts: 'outside-only', pretendToBeVisual: true })
  const w = dom.window
  let saved = 0
  const accounts = [{ id: 1, name: '现金', icon: '钞', currency: 'CNY' }]
  const categories = [{ id: 1, name: '餐饮', txn_type: 'expense' }, { id: 2, name: '购物', txn_type: 'expense' }]
  w.eval(fs.readFileSync(path.join(__dirname, '..', 'js/format.js'), 'utf8'))
  w.TXN_TYPE_LABEL = { expense: '支出', income: '收入', transfer: '转账' }
  w.Lazy = { need: async () => null }
  w.DB = { mode: 'guest', state: { sourceId: 'one', categories }, accounts: () => accounts, allAccounts: () => accounts,
    category: id => categories.find(c => c.id === id), rootCategories: () => categories, childCategories: () => [],
    categoryName: id => (categories.find(c => c.id === id) || {}).name || '', accountName: () => '现金', budgetOf: () => null,
    listTransactions: async () => ({ rows: rows, total: rows.length }), listAttachments: async () => [],
    addTransaction: async () => { saved++; return { id: 1 } } }
  w.App = { state: { attachments: {}, tab: 'home' }, refresh: async () => {}, renderTab: () => {} }
  w.eval(fs.readFileSync(path.join(__dirname, '..', 'js/ui.js'), 'utf8'))
  return { w, dom, saved: () => saved, $: s => w.document.querySelector(s), turn }
}

const row = (id, catId, hour) => ({
  id, note: '样例', amount: '20', txn_type: 'expense', category_id: catId, account_id: 1,
  occurred_at: '2026-11-' + String(10 + (id % 18)) + 'T' + String(hour).padStart(2, '0') + ':00:00',
})

test('近 60 天同时段高频分类（≥3 笔）自动预填为新账目默认分类', async () => {
  const myBucket = bucketOf(new Date())
  /* 五个时段都构造样本：当前时段购物 4 笔、餐饮 2 笔 → 无论何时跑测试，购物都胜出 */
  const rows = []
  let id = 1
  for (const hour of BUCKET_HOURS) {
    for (let i = 0; i < 4; i++) rows.push(row(id++, 2, hour))
    rows.push(row(id++, 1, hour)); rows.push(row(id++, 1, hour))
  }
  const h = setup(rows)
  try {
    await h.w.UI.openEditor(null)
    await turn(); await turn()
    assert.ok(h.$('[data-cid="2"]').classList.contains('on'), '购物成为默认选中分类')
    assert.equal(h.$('[data-cid="2"]').getAttribute('aria-pressed'), 'true')
    assert.equal(h.$('[data-cid="1"]').classList.contains('on'), false)
  } finally { h.dom.window.close() }
})

test('样本不足 3 笔时不改预填；用户手动选分类后细化让位', async () => {
  const myBucket = bucketOf(new Date())
  const hour = BUCKET_HOURS[myBucket]
  const h = setup([row(1, 2, hour), row(2, 2, hour)])
  try {
    await h.w.UI.openEditor(null)
    await turn(); await turn()
    assert.ok(h.$('[data-cid="1"]').classList.contains('on'), '样本不足保持默认分类')
    /* 用户手动点分类后，catFromMemory 变 false，异步细化不再覆盖 */
    h.$('[data-cid="2"]').click()
    await turn(); await turn()
    assert.ok(h.$('[data-cid="2"]').classList.contains('on'), '用户手选保持不变')
  } finally { h.dom.window.close() }
})
