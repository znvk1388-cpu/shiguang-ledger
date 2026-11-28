const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { JSDOM } = require('jsdom')

async function setup() {
  const dom = new JSDOM(
    '<main id="mainView"><div id="content">当前记录</div></main>' +
    '<div id="sheet" tabindex="-1"></div><div id="mask"></div><div id="toast"></div>',
    { url: 'https://ledger.test', runScripts: 'outside-only', pretendToBeVisual: true })
  const w = dom.window
  let saved = 0
  const accounts = [{ id: 1, name: '现金', icon: '钞', currency: 'CNY' }]
  const categories = [{ id: 1, name: '餐饮', txn_type: 'expense' }]
  w.eval(fs.readFileSync(path.join(__dirname, '..', 'js/format.js'), 'utf8'))
  w.TXN_TYPE_LABEL = { expense: '支出', income: '收入', transfer: '转账' }
  w.Lazy = { need: async () => null }
  w.DB = { mode: 'guest', state: { sourceId: 'one', categories }, accounts: () => accounts, allAccounts: () => accounts,
    category: id => categories.find(c => c.id === id), rootCategories: () => categories, childCategories: () => [],
    categoryName: id => (categories.find(c => c.id === id) || {}).name || '', accountName: () => '现金', budgetOf: () => null,
    listTransactions: async () => ({ rows: [], total: 0 }), listAttachments: async () => [],
    addTransaction: async () => { saved++; return { id: 1 } } }
  w.App = { state: { attachments: {}, tab: 'home' }, refresh: async () => {}, renderTab: () => {} }
  w.eval(fs.readFileSync(path.join(__dirname, '..', 'js/ui.js'), 'utf8'))
  await w.UI.openEditor(null)
  /* 展开数字键盘（桌面端点金额区即展开） */
  w.document.querySelector('#amtBox').click()
  const kd = key => w.document.dispatchEvent(new w.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
  return { w, dom, saved: () => saved, $: s => w.document.querySelector(s), kd, turn: () => new Promise(r => setImmediate(r)) }
}

test('数字键盘展开时，物理键盘数字/运算符/退格等效按键', async () => {
  const h = await setup()
  try {
    const input = h.$('#amtInput')
    input.value = ''
    h.kd('5'); h.kd('8')
    assert.equal(input.value, '58')
    h.kd('+')
    assert.equal(input.value, '58+')
    h.kd('Backspace')
    assert.equal(input.value, '58', '物理退格等效键盘 ⌫')
    h.kd('-')
    assert.equal(input.value, '58−', '减号归一成键盘上的 −')
    h.kd('.')
    assert.equal(input.value, '58−0.', '算式项开头的小数点自动补 0')
  } finally { h.dom.window.close() }
})

test('焦点在备注输入框时物理按键不劫持；正文 Enter 直接提交', async () => {
  const h = await setup()
  try {
    const input = h.$('#amtInput')
    const note = h.$('#noteInput')
    note.dispatchEvent(new h.w.KeyboardEvent('keydown', { key: '5', bubbles: true, cancelable: true }))
    assert.equal(input.value, '', '输入框焦点内不触发键盘按键')
    h.kd('5')
    assert.equal(input.value, '5')
    /* 焦点回到正文，Enter 提交：编辑器已预选分类/账户，金额 5 直接保存成功 */
    h.kd('Enter')
    await h.turn()
    await h.turn()
    assert.equal(h.saved(), 1, '正文 Enter 触发保存')
  } finally { h.dom.window.close() }
})
