/* 应用锁的密码学部分（懒加载模块 js/lock.js）
 * ------------------------------------------------------------------
 * 为什么单独拆出来：这段代码只在「锁已开启」时才用得上，但 PBKDF2、旧格式
 * 兼容与 WebAuthn 合计约 3KB gzip，放在 app.js（首屏 eager）会白占预算。
 * 首屏只保留 lockConfig / lockWaitMs 这类同步读，验证与写入走这里。
 *
 * 4 位 PIN 只有 1 万种组合：单轮 SHA-256 在本地毫秒级就能穷举完，
 * 所以改用 PBKDF2-SHA256 15 万轮 + 每台设备独立随机盐，把穷举成本抬到
 * 分钟级以上；再叠加连续失败退避（5 次以内不罚，之后 30 秒起步翻倍，
 * 封顶 30 分钟）。这条锁的定位仍是「防身边人随手翻手机」，不防取证。
 *
 * 指纹 / 面容（WebAuthn）：私钥永远留在系统安全芯片里，这里只存凭据 id。
 * PIN 始终保留为后备 —— 换设备、系统重置、认证器被删掉时都还能进。
 * ------------------------------------------------------------------ */
;(function () {
  'use strict'
  const ITER = 150000
  const MAX_TRY = 5

  function hexOf(buf) {
    return Array.prototype.map.call(new Uint8Array(buf), b => b.toString(16).padStart(2, '0')).join('')
  }
  function subtleOk() {
    return !!(window.crypto && window.crypto.subtle && window.crypto.getRandomValues && window.TextEncoder)
  }
  /* FNV-1a：非安全上下文（crypto.subtle 不可用）时的降级散列 */
  function fnv(s) {
    let h = 0x811c9dc5
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i)
      h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24))) >>> 0
    }
    return 'fnv' + h.toString(16)
  }
  async function pbkdf2(pin, saltHex) {
    const enc = new TextEncoder()
    const base = await window.crypto.subtle.importKey('raw', enc.encode('ledger10|' + pin), 'PBKDF2', false, ['deriveBits'])
    const bits = await window.crypto.subtle.deriveBits(
      { name: 'PBKDF2', salt: enc.encode('lock:' + saltHex), iterations: ITER, hash: 'SHA-256' }, base, 256)
    return hexOf(bits)
  }
  /* 旧版本只存了单轮 sha256 / fnv 的结果，保留校验能力，验证通过后自动升级 */
  async function legacyHashes(pin) {
    const s = 'ledger10|' + pin
    const out = [fnv(s)]
    try {
      if (subtleOk()) out.push('sha256-' + hexOf(await window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))))
    } catch (e) { /* 降级到 fnv */ }
    return out
  }
  async function hashOf(pin) {
    if (!subtleOk()) {
      const l = await legacyHashes(pin)
      return { hash: l[l.length - 1], algo: l.length > 1 ? 'sha256' : 'fnv', salt: '' }
    }
    const a = new Uint8Array(16)
    window.crypto.getRandomValues(a)
    const salt = hexOf(a.buffer)
    return { hash: 'pbkdf2-' + await pbkdf2(pin, salt), algo: 'pbkdf2', salt: salt }
  }

  /* 写锁配置时保留生物识别字段：改 PIN、记失败次数都不该把指纹凭据抹掉 */
  function cfgSave(patch) {
    const c = window.App.lockConfig()
    const next = {
      on: true, hash: c.hash, algo: c.algo, salt: c.salt, fail: 0, until: 0,
      bio: c.bio || '', bioAt: c.bioAt || '',
    }
    if (patch) Object.keys(patch).forEach(k => { next[k] = patch[k] })
    window.App.saveLock(next)
  }
  function save(h) { cfgSave({ hash: h.hash, algo: h.algo, salt: h.salt, fail: 0, until: 0 }) }
  async function enable(pin) {
    const h = await hashOf(pin)
    save(h)
    return h.hash
  }
  async function verify(pin) {
    const c = window.App.lockConfig()
    if (!c.on) return true
    if (window.App.lockWaitMs() > 0) return false
    let ok = false
    if (c.algo === 'pbkdf2' && c.salt && subtleOk()) {
      try { ok = ('pbkdf2-' + await pbkdf2(pin, c.salt)) === c.hash } catch (e) { ok = false }
    } else {
      ok = (await legacyHashes(pin)).indexOf(c.hash) >= 0
      if (ok && subtleOk()) { await enable(pin); return true }
    }
    if (ok) {
      if (c.fail || c.until) cfgSave({ fail: 0, until: 0 })
      return true
    }
    const fail = (c.fail || 0) + 1
    const over = fail - MAX_TRY
    const delay = over > 0 ? Math.min(1800000, 30000 * Math.pow(2, over - 1)) : 0
    cfgSave({ fail: fail, until: delay ? Date.now() + delay : 0 })
    return false
  }

  /* ---------------- 指纹 / 面容（WebAuthn） ---------------- */
  function b64u(buf) {
    const bytes = new Uint8Array(buf)
    let s = ''
    for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i])
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  }
  function unb64u(str) {
    const s = String(str || '').replace(/-/g, '+').replace(/_/g, '/')
    const pad = s.length % 4 ? '='.repeat(4 - (s.length % 4)) : ''
    const bin = atob(s + pad)
    const out = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
    return out
  }
  /* 只有 HTTPS（或 localhost）下浏览器才给 WebAuthn；不支持时整块静默降级到 PIN */
  function bioEnv() {
    return !!(window.PublicKeyCredential && navigator.credentials &&
      typeof navigator.credentials.create === 'function' &&
      typeof navigator.credentials.get === 'function' &&
      window.isSecureContext !== false &&
      window.crypto && window.crypto.getRandomValues)
  }
  async function bioRegister(label) {
    if (!bioEnv()) throw new Error('这台设备或浏览器不支持指纹/面容解锁，用 PIN 就好')
    const challenge = new Uint8Array(32)
    window.crypto.getRandomValues(challenge)
    const uid = new Uint8Array(16)
    window.crypto.getRandomValues(uid)
    let cred = null
    try {
      cred = await navigator.credentials.create({
        publicKey: {
          challenge: challenge,
          rp: { name: '拾光记账', id: window.location.hostname || undefined },
          user: { id: uid, name: label || 'ledger10-local', displayName: label || '本机用户' },
          pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
          authenticatorSelection: {
            authenticatorAttachment: 'platform',
            userVerification: 'required',
            residentKey: 'preferred',
          },
          timeout: 60000,
          attestation: 'none',
        },
      })
    } catch (e) {
      const name = (e && e.name) || ''
      if (name === 'NotAllowedError') throw new Error('录入被取消，或这台设备还没设置指纹/面容')
      if (name === 'NotSupportedError' || name === 'SecurityError') throw new Error('当前环境不支持指纹/面容解锁（需要 HTTPS 或 localhost）')
      throw new Error('录入失败：' + ((e && e.message) || '未知原因'))
    }
    if (!cred || !cred.rawId) throw new Error('录入未完成，请重试')
    const id = b64u(cred.rawId)
    cfgSave({ bio: id, bioAt: new Date().toISOString() })
    return id
  }
  async function bioVerify() {
    const c = window.App.lockConfig()
    if (!c.bio || !bioEnv()) return false
    const challenge = new Uint8Array(32)
    window.crypto.getRandomValues(challenge)
    try {
      const cred = await navigator.credentials.get({
        publicKey: {
          challenge: challenge,
          allowCredentials: [{ type: 'public-key', id: unb64u(c.bio) }],
          userVerification: 'required',
          timeout: 60000,
        },
      })
      return !!cred
    } catch (e) { return false }
  }
  function bioRemove() { cfgSave({ bio: '', bioAt: '' }) }

  /* 锁屏上的「用指纹/面容解锁」按钮。由 app.js 的 requireUnlock 在锁已录入时调用，
     按钮节点与逻辑都留在这个懒加载模块里，首屏只多一行调用。 */
  function attachBio(view, finish) {
    const c = window.App.lockConfig()
    if (!c.bio || !bioEnv()) return null
    const old = document.getElementById('lockBio')
    if (old && old.parentNode) old.parentNode.removeChild(old)
    const btn = document.createElement('button')
    btn.id = 'lockBio'
    btn.className = 'btn block'
    btn.style.marginBottom = '10px'
    btn.textContent = '用指纹 / 面容解锁'
    let busy = false
    btn.addEventListener('click', async () => {
      if (busy) return
      busy = true
      btn.disabled = true
      btn.textContent = '等待系统确认…'
      const ok = await bioVerify()
      busy = false
      btn.disabled = false
      btn.textContent = '用指纹 / 面容解锁'
      if (ok) { if (finish) finish(true); return }
      const err = document.getElementById('lockErr')
      if (err) err.textContent = '指纹/面容未通过，可改用下面的 PIN'
    })
    const submit = document.getElementById('lockSubmit')
    if (submit && submit.parentNode) submit.parentNode.insertBefore(btn, submit)
    else if (view) view.appendChild(btn)
    return btn
  }

  window.Lock = {
    verify: verify, enable: enable, hashOf: hashOf, ITER: ITER, MAX_TRY: MAX_TRY,
    bioEnv: bioEnv, bioRegister: bioRegister, bioVerify: bioVerify, bioRemove: bioRemove, attachBio: attachBio,
  }
})()
