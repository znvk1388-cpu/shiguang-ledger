const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { JSDOM } = require('jsdom')

function setup(rows, baseCurrency = 'CNY') {
  const dom = new JSDOM('<div id="sheet" aria-hidden="true"></div>', { url: 'https://ledger.test', runScripts: 'outside-only' })
  const w = dom.window
  const DateClass = w.Date
  w.Date = class extends DateClass {
    constructor(...args) { super(...(args.length ? args : [2026, 10, 29, 12])) }
  }
  const sheet = w.document.querySelector('#sheet')
  const state = { uid: 1, bookId: 1 }
  w.DB = {
    mode: 'cloud', state,
    activeBookId: () => state.bookId,
    allAccounts: () => [{ id: 1, currency: baseCurrency }],
    listTransactions: async () => ({ rows, total: rows.length }),
  }
  w.UI = {
    openSheet: html => { sheet.setAttribute('aria-hidden', 'false'); sheet.innerHTML = html },
    closeSheet: () => { sheet.setAttribute('aria-hidden', 'true') },
    toast: () => {},
    $: s => w.document.querySelector(s),
  }
  for (const file of ['format.js', 'charts.js', 'insight.js']) {
    w.eval(fs.readFileSync(path.join(__dirname, '..', 'js', file), 'utf8'))
  }
  w.Lazy = { need: async () => w.Charts }
  w.Fmt.setBaseCurrency(baseCurrency)
  return { w, dom, sheet, $: s => w.document.querySelector(s) }
}

const row = (id, day, amount, type) => ({
  id, note: '样例' + id, amount: String(amount), txn_type: type || 'expense',
  category_id: 1, account_id: 1, occurred_at: day + 'T12:00:00',
})

test('weekdayRhythm：84 天窗口按星期取日平均，窗口外与收入不参与', () => {
  const h = setup([])
  try {
    /* 2026-11-29 是周日：窗口 = 2026-09-07 ~ 2026-11-29，每个星期几恰好出现 12 天。 */
    const today = new Date(2026, 10, 29)
    const rows = [
      row(1, '2026-11-27', 1200),
      row(2, '2026-11-20', 100),
      row(3, '2026-09-06', 9999),
      row(4, '2026-11-26', 500, 'income'),
      row(5, '2026-11-25', 0),
      row(6, '2026-11-30', 9999),
    ]
    const r = h.w.Insight.weekdayRhythm(rows, today)
    assert.deepEqual(Array.from(r.items, x => x.name), ['周一', '周二', '周三', '周四', '周五', '周六', '周日'])
    assert.equal(r.items.find(x => x.name === '周五').value, Math.round((1200 + 100) * 100 / 12))
    assert.equal(r.items.find(x => x.name === '周一').value, 0)
    assert.equal(r.items.find(x => x.name === '周日').value, 0)
  } finally { h.dom.window.close() }
})

test('openWeekRhythm：无记录时显示可关闭的空状态', async () => {
  const h = setup([])
  try {
    await h.w.Insight.openWeekRhythm()
    assert.match(h.sheet.textContent, /近 12 周还没有支出记录/)
    h.$('#wrClose').click()
    assert.equal(h.sheet.getAttribute('aria-hidden'), 'true')
  } finally { h.dom.window.close() }
})

test('openWeekRhythm：保留零支出日并用基准币种和隐私文本展示金额', async () => {
  const h = setup([row(1, '2026-11-27', 1200)], 'USD')
  try {
    await h.w.Insight.openWeekRhythm()
    assert.match(h.sheet.textContent, /周五.*平均支出最高.*\$100\.00\/天/)
    const values = Array.from(h.sheet.querySelectorAll('.bar-item .val'), node => node.textContent)
    assert.deepEqual(values, ['$0.00', '$0.00', '$0.00', '$0.00', '$100.00', '$0.00', '$0.00'])
    assert.equal(h.sheet.querySelectorAll('.bar-fill').length, 1, '零值用空轨道，不绘制有最小宽度的填充')
    assert.doesNotMatch(h.sheet.innerHTML, /占比|¥/)
    h.w.localStorage.setItem('ledger10_privacy', '1')
    await h.w.Insight.openWeekRhythm()
    assert.doesNotMatch(h.sheet.innerHTML, /100\.00|0\.00|\$\*\*\*\*/)
    assert.match(h.sheet.textContent, /\*\*\*\*/)
  } finally { h.dom.window.close() }
})

test('openWeekRhythm：请求迟到时保留后开的面板、已关闭状态及当前账本', async () => {
  const h = setup([])
  try {
    for (const change of [
      () => h.w.UI.openSheet('<p id="laterPanel">后打开的面板</p>'),
      () => h.w.UI.closeSheet(),
      () => { h.w.DB.state.bookId = 2 },
      () => { h.w.DB.state.uid = 2 },
    ]) {
      let finish
      h.w.DB.listTransactions = () => new Promise(resolve => { finish = resolve })
      const report = h.w.Insight.openWeekRhythm()
      change()
      const laterPanel = h.$('#laterPanel')
      const hidden = h.sheet.getAttribute('aria-hidden')
      finish({ rows: [row(1, '2026-11-27', 1200)], total: 1 })
      await report
      assert.equal(h.$('#laterPanel'), laterPanel)
      assert.equal(h.sheet.getAttribute('aria-hidden'), hidden)
      assert.doesNotMatch(h.sheet.textContent, /100\.00/)
    }
  } finally { h.dom.window.close() }
})
