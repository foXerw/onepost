import { seal } from './vault.mjs'

// IndexedDB transactions serialize competing tabs. Reject a stale checkpoint
// instead of silently overwriting the other tab's pending work.
let connection
function database() {
  if (!connection)
    connection = new Promise((resolve, reject) => {
      const req = indexedDB.open('onepost-device-v1', 1)
      req.onupgradeneeded = () => req.result.createObjectStore('profile')
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(Error('无法打开本机加密存储'))
    })
  return connection
}
async function transact(operation) {
  const db = await database()
  return new Promise((resolve, reject) => {
    const tx = db.transaction('profile', operation ? 'readwrite' : 'readonly')
    const store = tx.objectStore('profile')
    const read = store.get('active')
    let value, problem
    read.onsuccess = () => {
      try {
        value = operation ? operation(read.result, store) : read.result
      } catch (e) {
        problem = e
        tx.abort()
      }
    }
    tx.oncomplete = () => resolve(value)
    tx.onabort = () => reject(problem || Error('保存失败，请检查浏览器存储空间'))
  })
}
export const loadProfile = () => transact()
export async function saveProfile(expected, key, data) {
  const next = data
    ? {
        revision: crypto.randomUUID(),
        remembered: !!data.token,
        paired: !!data.workspace,
        box: await seal(key, 'device', data),
      }
    : undefined
  return transact((old, store) => {
    if (old?.revision !== expected?.revision)
      throw Error('另一标签页已更改本机数据，请导出备份后刷新')
    if (next) store.put(next, 'active')
    else store.clear()
    return next
  })
}

// Large local attachments live beside the profile, never in the sync payload.
// Use the profile salt to prevent a stale tab repopulating storage after logout.
export async function attachment(key, ref, data) {
  const name = 'photo:' + ref
  const box = data ? await seal(key, name, data) : null
  const db = await database()
  return new Promise((resolve, reject) => {
    const tx = db.transaction('profile', box ? 'readwrite' : 'readonly')
    const store = tx.objectStore('profile')
    const active = store.get('active')
    let read
    active.onsuccess = () => {
      if (active.result?.box?.salt !== key.salt) {
        tx.abort()
        return
      }
      if (box) store.put(box, name)
      else read = store.get(name)
    }
    tx.oncomplete = () => resolve(read?.result)
    tx.onabort = () => reject(Error('未能访问本机图片，请检查解锁状态和剩余空间'))
  })
}
