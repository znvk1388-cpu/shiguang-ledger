/* ============================================================
 * 错误 → 人话（js/errmap.js · window.ErrMap）· 懒加载
 * ------------------------------------------------------------
 * 全局兜底以前直接把 `e.message` 抛给用户（"出了点小状况：Unexpected token <"），
 * 既看不懂、又泄露技术细节。这里把常见错误归类成一句人话，技术细节留给
 * console 与「数据与同步 → 复制诊断信息」。
 * 只有真的出错才会加载本模块，不进首屏。
 * ============================================================ */
window.ErrMap = (function () {
  /* 按顺序匹配，第一条命中即返回。规则用「关键词 → 人话」，比堆 if 更好维护 */
  const RULES = [
    [/quota|QuotaExceeded|storage full/i, '本机存储空间不足，请清理一些凭证图片后重试'],
    [/Failed to fetch|NetworkError|network|offline|ERR_|ECONN|timeout|timed out/i, '网络不太稳，这次没连上。检查网络后重试'],
    [/CONFLICT|已被其他设备改过/i, '这条在另一台设备上改过了，请重新打开确认'],
    [/RLS_NO_ROWS|permission|not authorized|401|403/i, '没有权限改这条记录，可能已不在你的账本里'],
    [/duplicate key|unique constraint/i, '这条已经存在了，不用重复添加'],
    [/Unexpected token|JSON|SyntaxError|parse/i, '数据格式不对，这一步没有生效'],
    [/undefined|not a function|null is not/i, '这个功能没加载完整，请刷新页面后重试'],
    [/AbortError|aborted/i, '操作被取消了'],
    [/未登录|不是登录模式|没有登录身份/i, '请先登录账号再操作'],
    [/image|blob|decode|createImageBitmap/i, '这张图片读不出来，换一张试试'],
  ]

  /* 返回一句人话。永远返回字符串，绝不返回空 —— 空提示比技术错误更糟 */
  function human(e) {
    const raw = String((e && (e.message || e.reason || e)) || '')
    for (let i = 0; i < RULES.length; i++) if (RULES[i][0].test(raw)) return RULES[i][1]
    if (!raw) return '这一步没有完成，请重试'
    /* 认不出来的错误：说清「没生效」，不把技术字符串怼给用户 */
    return '这一步没有完成，请重试（如果反复失败，到「我的 → 数据与同步」复制诊断信息）'
  }

  /* 技术详情：给「复制诊断信息」用，也是排查线上问题的唯一线索 */
  function detail(e) {
    const raw = String((e && (e.message || e.reason || e)) || '')
    const lines = []
    try {
      lines.push('版本 ' + ((window.App && window.App.version) || '—'))
      lines.push('环境 ' + ((window.Env && window.Env.containerName && window.Env.containerName()) || '浏览器'))
      lines.push('模式 ' + ((window.DB && window.DB.mode) || '—'))
      lines.push('网络 ' + (navigator.onLine === false ? '离线' : '在线'))
      lines.push('UA ' + String(navigator.userAgent || '').slice(0, 120))
      lines.push('错误 ' + raw.slice(0, 300))
      if (e && e.stack) lines.push('堆栈 ' + String(e.stack).split('\n').slice(0, 4).join(' | '))
      const S = window.Sync
      if (S) lines.push('待上传 ' + S.outboxCount() + ' 条' + (S.lastError && S.lastError() ? ' / 上次同步失败：' + S.lastError() : ''))
    } catch (err) { /* 诊断信息本身失败也不能再抛 */ }
    return lines.join('\n')
  }

  /* 复制到剪贴板：优先 navigator.clipboard，失败退回 textarea + execCommand */
  function copy(e) {
    const text = detail(e)
    const done = () => true
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        return navigator.clipboard.writeText(text).then(done).catch(() => fallback(text))
      }
    } catch (err) { /* 落到兜底 */ }
    return Promise.resolve(fallback(text))
  }
  function fallback(text) {
    try {
      const ta = document.createElement('textarea')
      ta.value = text
      ta.style.position = 'fixed'
      ta.style.opacity = '0'
      document.body.appendChild(ta)
      ta.select()
      const ok = document.execCommand && document.execCommand('copy')
      document.body.removeChild(ta)
      return !!ok
    } catch (e) { return false }
  }

  return { human: human, detail: detail, copy: copy }
})()
