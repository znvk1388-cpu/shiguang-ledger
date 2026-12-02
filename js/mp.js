/* ============================================================
 * 微信小程序 web-view 桥接（js/mp.js · window.Mp）· 懒加载
 * ------------------------------------------------------------
 * 从 js/env.js + js/app.js 里拆出来：JSSDK 注入、原生导航栏标题、
 * 回传分享摘要、关闭 web-view。只有真的跑在小程序 web-view 里才会被
 * 加载（app.js 用 Env.isMiniProgram() 判断后按需 need('mp')），
 * 普通浏览器/公众号/桌面 PWA 一次都不会下载它。
 *
 * 注意：wx.miniProgram.* 依赖微信 JS-SDK，而 JS-SDK 是外部 CDN 资源。
 * 这里按需注入，加载失败不影响页面其它功能。
 * ============================================================ */
window.Mp = (function () {
  var JSSDK_URL = 'https://res.wx.qq.com/open/js/jweixin-1.6.0.js'
  var jssdkPromise = null

  /* 按需注入微信 JS-SDK */
  function ensure() {
    if (jssdkPromise) return jssdkPromise
    jssdkPromise = new Promise(function (resolve) {
      if (window.wx && window.wx.miniProgram) { resolve(window.wx); return }
      var done = false
      function finish() { if (!done) { done = true; resolve(window.wx || null) } }
      var s = document.createElement('script')
      s.src = JSSDK_URL
      s.async = true
      s.onload = finish
      s.onerror = finish
      /* CDN 不可达时别把调用方吊死 */
      setTimeout(finish, 3000)
      document.head.appendChild(s)
    })
    return jssdkPromise
  }

  /* 异步复核：JSSDK 的 getEnv 比 UA 更权威，用来纠正误判。
     返回 true=在小程序里 / false=确定不在 / null=查不出来（SDK 没加载成功）。
     ⚠️ 必须区分「查不出来」和「确定不在」：SDK 从 CDN 拉不到时若返回 false，
     调用方会把已经加好的 .mp 适配全撤掉 —— 小程序里反而变成没适配的样子。 */
  function detect() {
    return ensure().then(function (wx) {
      if (!wx || !wx.miniProgram || !wx.miniProgram.getEnv) return null
      return new Promise(function (resolve) {
        var settled = false
        function done(v) { if (!settled) { settled = true; resolve(v) } }
        try {
          wx.miniProgram.getEnv(function (res) {
            var inMp = !!(res && res.miniprogram)
            if (inMp) window.__wxjs_environment = 'miniProgram'
            done(inMp)
          })
        } catch (e) { done(null) }
        setTimeout(function () { done(null) }, 1500)
      })
    })
  }

  /* 把数据回传给小程序宿主页（宿主用 <web-view bindmessage> 接收）。
     微信只在「页面被分享 / 后退 / 组件销毁」这几个时机投递消息，
     不能当实时双向通道用。 */
  function postMessage(data) {
    return ensure().then(function (wx) {
      try {
        if (wx && wx.miniProgram && wx.miniProgram.postMessage) {
          wx.miniProgram.postMessage({ data: data })
          return true
        }
      } catch (e) { /* 忽略 */ }
      return false
    })
  }

  function setNavigationBarTitle(title) {
    return ensure().then(function (wx) {
      try {
        if (wx && wx.miniProgram && wx.miniProgram.setNavigationBarTitle) {
          wx.miniProgram.setNavigationBarTitle({ title: String(title || '') })
        }
      } catch (e) { /* 忽略 */ }
      return true
    })
  }

  function navigateBack(delta) {
    return ensure().then(function (wx) {
      try {
        if (wx && wx.miniProgram && wx.miniProgram.navigateBack) wx.miniProgram.navigateBack({ delta: delta || 1 })
      } catch (e) { /* 忽略 */ }
      return true
    })
  }

  function navigateTo(url) {
    return ensure().then(function (wx) {
      try {
        if (wx && wx.miniProgram && wx.miniProgram.navigateTo) wx.miniProgram.navigateTo({ url: url })
      } catch (e) { /* 忽略 */ }
      return true
    })
  }

  /* 容器适配：导航栏标题、隐藏安装入口、禁用微信登录（web-view 会拦 OAuth 跳转） */
  function setup() {
    document.body.classList.add('mp')
    setNavigationBarTitle('拾光记账')
    var installRow = document.getElementById('installBtn')
    if (installRow) installRow.classList.add('hidden')
    var wb = document.getElementById('wechatBtn')
    if (wb) {
      wb.textContent = '小程序内请用手机号或邮箱登录'
      wb.disabled = true
      wb.style.opacity = '.6'
      wb.style.cursor = 'default'
    }
    /* 异步复核一次：UA 误判时纠正（部分安卓机型不写 miniProgram 标识）。
       只有 SDK 明确回答「不在小程序里」才撤销适配，查不出来就保持现状。 */
    detect().then(function (real) {
      if (real !== false) return
      document.body.classList.remove('mp')
      if (installRow) installRow.classList.remove('hidden')
      if (wb) { wb.textContent = '微信登录'; wb.disabled = false; wb.style.opacity = ''; wb.style.cursor = '' }
    }).catch(function () { /* 探测失败就按 UA 结论走 */ })
    return true
  }

  /* 把「当前这一个月」的摘要回传宿主，供 onShareAppMessage 生成带数据的分享卡片 */
  function shareSummary(st) {
    var F = window.Fmt
    var expense = 0
    var income = 0
    ;(st.txns || []).forEach(function (x) {
      var c = F.toCents(x.amount)
      if (x.txn_type === 'expense') expense += c
      else if (x.txn_type === 'income') income += c
    })
    return postMessage({
      action: 'summary',
      month: st.year + '-' + F.pad2(st.month),
      expense: expense / 100,
      income: income / 100,
    })
  }

  return {
    ensure: ensure, detect: detect, postMessage: postMessage,
    setNavigationBarTitle: setNavigationBarTitle, navigateBack: navigateBack, navigateTo: navigateTo,
    setup: setup, shareSummary: shareSummary,
  }
})()
