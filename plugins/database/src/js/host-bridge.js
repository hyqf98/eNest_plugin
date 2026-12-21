import { toStorageJson } from './storageJson.js'
import { createDatabaseApi } from './backend-api.mjs'

export const api = createDatabaseApi(window.enest || window.zapi || null)

/** 深路径调用 host API；方法不存在时抛 HOST_LAG */
export async function hostCall(path, args = []) {
  const parts = String(path).split('.')
  let parent = api
  if (!parent) {
    const err = new Error('eNest API 不可用')
    err.code = 'NO_API'
    throw err
  }
  for (let i = 0; i < parts.length - 1; i++) {
    parent = parent?.[parts[i]]
  }
  const fn = parent?.[parts[parts.length - 1]]
  if (typeof fn !== 'function') {
    const err = new Error('功能未就绪')
    err.code = 'HOST_LAG'
    throw err
  }
  try {
    return await fn.apply(parent, args)
  } catch (e) {
    const msg = String(e?.message || e)
    if (msg.includes('unknown method') || msg.includes('permission denied')) {
      const err = new Error(msg)
      err.code = msg.includes('permission') ? 'PERM' : 'HOST_LAG'
      throw err
    }
    throw e
  }
}

export function hostLag(err) {
  return err?.code === 'HOST_LAG' || err?.code === 'NO_API' || err?.code === 'PERM'
}

export async function toast(message, type = 'info') {
  try {
    await api?.ui?.toast?.({ message, type })
  } catch {
    /* ignore */
  }
}

export async function notify(payload) {
  try {
    return await api?.notify?.(payload)
  } catch {
    return false
  }
}

export async function setTitle(title) {
  try {
    return await api?.ui?.setTitle?.(title)
  } catch {
    return false
  }
}

export async function clipboardWrite(text) {
  try {
    return await api?.clipboard?.writeText?.(text)
  } catch {
    return false
  }
}

/* ── storage KV（Spec 2.0 键空间）── */

export const StorageKeys = {
  connections: 'db.connections',
  sessions: 'db.sessions',
  activeSessionId: 'db.activeSessionId',
  queryHistory: 'db.queryHistory',
  completionUsage: 'db.completionUsage',
  connectionGroups: 'db.connectionGroups',
  ui: 'db.ui',
  followShellTheme: 'db.followShellTheme'
}

export async function storageGet(key, fallback = null) {
  try {
    const v = await api?.storage?.get?.(key)
    return v === undefined || v === null ? fallback : v
  } catch {
    return fallback
  }
}

export async function storageSet(key, value) {
  try {
    if (typeof api?.storage?.set !== 'function') throw new Error('宿主存储不可用')
    const result = await api.storage.set(key, toStorageJson(value))
    if (result === false) throw new Error('宿主拒绝写入')
    return result
  } catch (e) {
    const error = new Error(`保存失败：${e?.message || String(e)}`)
    error.code = 'STORAGE_WRITE_FAILED'
    // Background saves also need a visible failure; explicit saves still reject.
    void toast(error.message, 'error')
    throw error
  }
}

export async function storageRemove(key) {
  try {
    return await api?.storage?.remove?.(key)
  } catch {
    return false
  }
}

/* ── vault（密钥只经 set → secretRef）── */

export const Vault = {
  async set(key, secret) {
    return hostCall('vault.set', [key, String(secret ?? '')])
  },
  async has(secretRef) {
    return hostCall('vault.has', [secretRef])
  },
  async remove(secretRef) {
    return hostCall('vault.remove', [secretRef])
  }
}
