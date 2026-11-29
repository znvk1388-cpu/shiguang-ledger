const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { JSDOM } = require('jsdom')

const turn = () => new Promise(r => setImmediate(r))

function setup(rows) {
  const dom = new JSDOM('<div id="sheet"></div>', { url: 'https://ledger.test', runScripts: 'outside-only' })
  const w = dom.window
  const toasts = []
  w.Fmt = {
    privacy: () => false,
    escapeHtml: s => String(s == null ? '' : s),
    toCents: v => Math.round(parseFloat(v) * 100),
    toBase: c => c,
    yuan: c => (c / 100).toFixed(2),
    iso: d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'),
    money: c => '¥' + (c / 100).toFixed(2),
    moneySym: c => '¥' + (c / 100).toFixed(2),
  }
  w.DB = { allAccounts: () => [{ id: 1, currency: 'CNY' }], listTransactions: async () => ({ rows: rows, total: rows.length }) }
  w.UI = {
    openSheet: html => { w.document.querySelector('#sheet').innerHTML = html },
    closeSheet: () => { w.document.querySelector('#sheet').innerHTML = '' },
    toast: m => toasts.push(m),
    $: s => w.document.querySelector(s),
  }
  w.Charts = { barList: items => items.map(i => '<div class="bar">' + i.name + ':' + i.value + '</div>').join('') }
  w.Lazy = { need: async () => w.Charts }
  w.eval(fs.readFileSync(path.join(__dirname, '..', 'js/insight.js'), 'utf8'))
  return { w, dom, toasts, $: s => w.document.querySelector(s), turn }
}

const row = (id, day, amount, type) => ({
  id, note: '样例' + id, amount: String(amount), txn_type: type || 'expense',
  category_id: 1, account_id: 1, occurred_at: day + 'T12:00:00',
})

test('weekdayRhythm：84 天窗口按星期取日平均，窗口外与收入不参与', () => {
  const h = setup([])
  try {
    /* 2026-11-29 是周日：窗口 = 2026-08-27 ~ 2026-11-29，每个星期几恰好出现 12 天 */
    const today = new Date(2026, 10, 29)
    const rows = [
      row(1, '2026-11-27', 1200),          /* 周五：1200 ÷ 12 = 100/天 */
      row(2, '2026-11-20', 100),           /* 周五：另一笔小额 */
      row(3, '2026-08-20', 9999),          /* 窗口开始之前，不参与 */
      row(4, '2026-11-26', 500, 'income'), /* 收入不参与 */
      row(5, '2026-11-25', 0),             /* 0 元不产生偏差但也无害 */
    ]
    const r = h.w.Insight.weekdayRhythm(rows, today)
    assert.equal(r.items.length, 7, '84 天覆盖全部星期几')
    /* jsdom realm 里创建的数组跨 realm deepStrictEqual 会因原型不同而失败，转成 Node 数组再比 */
    assert.deepEqual(Array.from(r.items.map(x => x.name)), ['周一', '周二', '周三', '周四', '周五', '周六', '周日'], '周一开头排序')
    const fri = r.items.find(x => x.name === '周五')
    /* 返回口径是「分」：与 barList / F.yuan 的展示口径一致 */
    assert.equal(fri.value, Math.round((1200 + 100) * 100 / 12))
    assert.equal(r.items.find(x => x.name === '周一').value, 0)
  } finally { h.dom.window.close() }
})

test('openWeekRhythm：无记录提示；有数据出条形图与最高日提示', async () => {
  const empty = setup([])
  try {
    await empty.w.Insight.openWeekRhythm()
    assert.ok(empty.toasts.some(m => String(m).includes('近 12 周还没有支出记录')))
  } finally { empty.dom.window.close() }

  const h = setup([row(1, '2026-11-27', 1200)])
  try {
    await h.w.Insight.openWeekRhythm()
    const html = h.$('#sheet').innerHTML
    assert.ok(html.includes('周内节奏'))
    assert.ok(html.includes('周五'))
    assert.ok(html.includes('「周五」平均支出最高 · ¥100.00/天'))
  } finally { h.dom.window.close() }
})
