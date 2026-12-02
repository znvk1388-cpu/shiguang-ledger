/* 运行环境探测与小程序桥接
   ------------------------------------------------------------------
   为什么需要它：
   同一个页面要同时跑在「普通浏览器 / 微信内置浏览器 / 微信小程序 web-view / PWA」
   四种容器里，各容器的能力差别很大：
     · 小程序 web-view 里没有地址栏，OAuth 跳转会被拦截 → 微信登录必须换路子
     · 小程序 web-view 里 PWA 安装没有意义 → 要隐藏安装入口
     · 小程序的分享要经 wx.miniProgram.postMessage 回传，不能直接调 JS-SDK
     · 小程序的导航栏标题由原生控制，页面内改了没用 → 要调 setNavigationBarTitle
   所以这里做统一探测，其余模块只问 Env 要结论，不各自嗅探 UA。
   小程序 web-view 的 JSSDK 桥接（注入 SDK / 原生标题 / 回传分享数据）
   在懒加载的 js/mp.js 里，只有真跑在小程序里才下载。 */
(function () {
  'use strict'

  function ua() {
    try { return navigator.userAgent || '' } catch (e) { return '' }
  }

  /* 是否在微信里（含公众号、聊天窗口、小程序 web-view） */
  function isWechat() {
    return /MicroMessenger/i.test(ua())
  }

  /* 是否在小程序的 web-view 里
     两个判据都看：JSSDK 注入的全局变量最准，UA 里的 miniProgram 作为兜底
     （部分安卓机型 / 旧版客户端不写 UA） */
  function isMiniProgram() {
    try {
      if (window.__wxjs_environment === 'miniProgram') return true
    } catch (e) { /* 忽略 */ }
    return /miniProgram/i.test(ua())
  }

  function isIOS() {
    var s = ua()
    return /iPhone|iPad|iPod/i.test(s) ||
      (/Macintosh/i.test(s) && 'ontouchend' in document) /* iPadOS 13+ 伪装成 Mac */
  }

  function isAndroid() { return /Android/i.test(ua()) }

  function isTouch() {
    try { return ('ontouchstart' in window) || navigator.maxTouchPoints > 0 } catch (e) { return false }
  }

  /* 已作为独立应用运行（PWA 装到桌面 / iOS 添加到主屏幕） */
  function isStandalone() {
    try {
      return (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
        window.navigator.standalone === true
    } catch (e) { return false }
  }

  /* 小程序 web-view 的 JSSDK 桥接（注入 SDK / 原生标题 / 回传分享数据 / 关闭页）
     已整体搬到懒加载的 js/mp.js —— 普通浏览器一次都不会下载它。 */

  /* 当前容器的一句话描述，用于「关于」页展示与问题排查 */
  function containerName() {
    if (isMiniProgram()) return '微信小程序'
    if (isWechat()) return '微信内置浏览器'
    if (isStandalone()) return '已安装的应用'
    return '浏览器'
  }

  window.Env = {
    isWechat: isWechat,
    isMiniProgram: isMiniProgram,
    isIOS: isIOS,
    isAndroid: isAndroid,
    isTouch: isTouch,
    isStandalone: isStandalone,
    containerName: containerName,
  }
})()
