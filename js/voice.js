/* ============================================================
 * 语音记账（js/voice.js，懒加载模块）
 * ------------------------------------------------------------
 * 编辑器上的「语音记账」按钮：用 Web Speech API 把一句话转成文字，
 * 然后**走现有 AI 管道**（js/ai.js 的 aiParse）整理成结构化账目，
 * 再灌回已经开着的记账面板。
 *
 * 老实现只做关键词匹配（文本里出现「打车」就选「打车」分类），
 * 遇到「昨天微信支付打车 38 元」这种带时间和支付方式的句子就废了。
 *
 * 设计取舍（改之前先读）：
 *   · 识别出的文字先按老的关键词规则立刻填一份（不等网络，断网也有东西可看），
 *     AI 回来后再覆盖成精确结果。宁可闪一下，也不让人对着空表单发呆；
 *   · AI 任何一步失败（离线 / 配额 / 模型抽风）都保留本地那份，
 *     只在 toast 里说清原因，绝不清空用户已经看到的内容；
 *   · 权限拒绝、没说话、断网、语言不支持分开提示，别一律「识别失败请重试」；
 *   · 弹层被关掉 / 记账面板重绘过就立刻停嘴（调用方的 alive() 把关），
 *     不把识别结果写到用户已经不看的东西上。
 * ============================================================ */
window.Voice = (function () {
  const F = window.Fmt

  function supported() {
    return !!(window.SpeechRecognition || window.webkitSpeechRecognition)
  }

  /* 权限 / 环境类错误分开说清楚。e.error 的取值见 Web Speech API 规范。 */
  function errMsg(code) {
    if (code === 'not-allowed' || code === 'service-not-allowed') {
      return '麦克风权限被拒绝：请在浏览器地址栏左侧的权限设置里允许后重试'
    }
    if (code === 'no-speech') return '没听到声音，靠近麦克风再试一次'
    if (code === 'audio-capture') return '找不到麦克风，请检查设备'
    if (code === 'network') return '语音识别需要联网；也可以直接在「AI 记账」里打字'
    if (code === 'language-not-supported') return '当前浏览器不支持中文语音识别，请用 Chrome / Edge 手机版'
    if (code === 'aborted') return ''
    return '语音识别失败，请重试'
  }

  /* 识别出一句话之后的处理：本地关键词先兜底，AI 再精修 */
  async function handle(txt, o) {
    const clean = String(txt || '').trim()
    if (!clean) { o.toast('没听清，请再说一次'); return }
    /* 1) 关键词兜底：立刻填一份，断网 / 没配额也有东西可看 */
    try { o.local(clean) } catch (e) { /* 忽略：AI 那条路还会再试 */ }
    /* 2) AI 精修：复用 ai.js 的 aiParse，和「AI 智能记账」面板同一条管道 */
    let A = null
    try { A = await window.Lazy.need('ai') } catch (e) { A = null }
    if (!A || typeof A.aiParse !== 'function') { o.toast('AI 未就绪，已按关键词填入'); return }
    let r = null
    try { r = await A.aiParse(clean) } catch (e) { r = { error: 'AI 调用失败' } }
    if (!r || r.error) {
      o.toast((r && r.error) || 'AI 识别失败，已按关键词填入')
      return
    }
    try {
      o.ai(r)
      o.toast('AI 已按这句话整理好，确认后保存')
    } catch (e) { /* 保留本地那份，不清空 */ }
  }

  /* o = { btn, alive, local, ai, toast } */
  function start(o) {
    const opt = o || {}
    const Ctor = window.SpeechRecognition || window.webkitSpeechRecognition
    if (!Ctor) {
      opt.toast('当前浏览器不支持语音记账，请用 Chrome / Edge 手机版；也可以直接在「AI 记账」里打字')
      return
    }
    let rec
    try { rec = new Ctor() } catch (e) { opt.toast('语音初始化失败'); return }
    rec.lang = 'zh-CN'
    rec.interimResults = true
    rec.continuous = false
    const btn = opt.btn
    const alive = opt.alive || (() => true)
    const orig = btn ? btn.innerHTML : ''
    const setBtn = html => { if (alive() && btn) btn.innerHTML = html }
    const reset = () => setBtn(orig)
    if (btn) btn.innerHTML = window.ic('mic') + ' 正在听…'
    let settled = false
    rec.onresult = e => {
      if (!alive()) { try { rec.stop() } catch (err) { /* 忽略 */ } ; return }
      let txt = ''
      for (let i = e.resultIndex; i < e.results.length; i++) txt += e.results[i][0].transcript
      const isFinal = e.results[e.results.length - 1].isFinal
      if (!isFinal) { setBtn(window.ic('mic') + ' ' + F.escapeHtml(txt.slice(-14))); return }
      settled = true
      reset()
      try { rec.stop() } catch (err) { /* 忽略 */ }
      handle(txt, opt)
    }
    rec.onerror = e => {
      const msg = errMsg(e && e.error)
      if (msg) opt.toast(msg)
      reset()
    }
    rec.onend = () => { if (!settled) reset() }
    try { rec.start() } catch (e) { reset(); opt.toast('无法启动语音，请检查麦克风权限') }
  }

  return { start: start, supported: supported }
})()
