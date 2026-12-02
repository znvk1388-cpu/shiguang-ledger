/* 极简 IndexedDB 封装：游客模式的本地数据层 */
window.Idb = (function () {
  const DB_NAME = 'ledger10-guest'
  /* v4：附件「元数据」与「Blob」分表（评审 3.5-1）。
     老库里 attachments 每行都带着 blob，listAttachments / storageUsage 只想读元数据，
     却被逼把几百 MB 照片全拉进内存。v4 起 blob 搬到 attachment_blobs，
     原行只留元数据。
     v5：新增 networth_snapshots（每日净值快照，js/networth.js）。
     只在本机存一份「今天净资产是多少」，资产趋势图就不用每次把全部账目
     重新扫一遍倒推。keyPath 仍是 id，行里自带 id（uid#日期），不占自增序列。 */
  const VERSION = 5
  const STORES = ['accounts', 'categories', 'transactions', 'attachments', 'attachment_blobs', 'budgets', 'recurring', 'books', 'goals', 'templates', 'networth_snapshots']
  let dbPromise = null

  function open() {
    if (dbPromise) return dbPromise
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, VERSION)
      req.onupgradeneeded = (ev) => {
        const db = req.result
        const old = ev.oldVersion || 0
        STORES.forEach(name => {
          if (!db.objectStoreNames.contains(name)) {
            db.createObjectStore(name, { keyPath: 'id', autoIncrement: true })
          }
        })
        /* v3 → v4 数据搬运：必须在升级事务里做完，否则下次打开又是老结构。
           放在 try 里是因为个别浏览器在 versionchange 事务内 getAll 可能抛错，
           迁移失败不阻塞启动（元数据仍在，只是 blob 还挂在老行上，读取端两条路都认）。 */
        if (old > 0 && old < 4) {
          try {
            const src = req.transaction.objectStore('attachments')
            const dst = req.transaction.objectStore('attachment_blobs')
            const all = src.getAll()
            all.onsuccess = () => {
              ;(all.result || []).forEach(r => {
                if (r && r.blob) {
                  dst.put({ id: r.id, blob: r.blob })
                  delete r.blob
                  src.put(r)
                }
              })
            }
          } catch (e) { /* 忽略，见上 */ }
        }
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
    return dbPromise
  }

  function tx(db, store, mode) {
    return db.transaction(store, mode).objectStore(store)
  }

  function all(store) {
    return open().then(db => new Promise((resolve, reject) => {
      const req = tx(db, store, 'readonly').getAll()
      req.onsuccess = () => resolve(req.result || [])
      req.onerror = () => reject(req.error)
    }))
  }

  function get(store, id) {
    return open().then(db => new Promise((resolve, reject) => {
      const req = tx(db, store, 'readonly').get(id)
      req.onsuccess = () => resolve(req.result || null)
      req.onerror = () => reject(req.error)
    }))
  }

  function put(store, row) {
    return write(store, objectStore => objectStore.put(row))
  }

  function add(store, row) {
    return write(store, objectStore => objectStore.add(row))
  }

  function del(store, id) {
    return write(store, objectStore => objectStore.delete(id), true)
  }

  function clear(store) {
    return write(store, objectStore => objectStore.clear(), true)
  }

  // A request can succeed before its transaction aborts (quota / disk failure).
  // Only a completed transaction is a durable successful write.
  function write(store, operation, fixedResult) {
    return open().then(db => new Promise((resolve, reject) => {
      const transaction = db.transaction(store, 'readwrite')
      const req = operation(transaction.objectStore(store))
      transaction.oncomplete = () => resolve(fixedResult === undefined ? req.result : fixedResult)
      transaction.onabort = () => reject(transaction.error || req.error || new Error('本机存储未提交，请重试或导出备份'))
      transaction.onerror = () => reject(transaction.error || req.error || new Error('本机存储失败'))
    }))
  }

  /* All stores commit together; an invalid row or quota failure rolls back the clear. */
  function replaceAll(data) {
    return open().then(db => new Promise((resolve, reject) => {
      const transaction = db.transaction(STORES, 'readwrite')
      transaction.oncomplete = () => resolve(true)
      transaction.onabort = () => reject(transaction.error || new Error('恢复未提交，原数据已保留'))
      transaction.onerror = () => { /* onabort reports the final rolled-back result */ }
      try {
        STORES.forEach(name => {
          const store = transaction.objectStore(name)
          store.clear()
          ;(data[name] || []).forEach(row => store.add(row))
        })
      } catch (error) {
        transaction.abort()
        reject(error)
      }
    }))
  }

  function destroy() {
    return open().then(db => {
      db.close()
      dbPromise = null
      return new Promise((resolve, reject) => {
        const req = indexedDB.deleteDatabase(DB_NAME)
        req.onsuccess = () => resolve(true)
        req.onerror = () => reject(req.error)
      })
    })
  }

  return { all, get, put, add, del, clear, replaceAll, destroy, STORES }
})()
