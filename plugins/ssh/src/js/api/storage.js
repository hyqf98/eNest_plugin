/**
 * storage.js — 私有 KV、密钥库及旧设置读取
 */
import { errMessage, has, missing } from './common.js'

export function createStorageApi(api) {
  async function storageGet(key, fallback) {
    if (!has(api?.storage?.get)) return fallback
    try {
      const v = await api.storage.get(key)
      return v === undefined || v === null ? fallback : v
    } catch (e) {
      throw new Error('storage.get(' + key + '): ' + errMessage(e))
    }
  }

  async function storageSet(key, value) {
    if (!has(api?.storage?.set)) throw missing('storage.set')
    return api.storage.set(key, value)
  }

  async function storageRemove(key) {
    if (!has(api?.storage?.remove)) throw missing('storage.remove')
    return api.storage.remove(key)
  }

  async function vaultSet(key, secret) {
    if (!has(api?.vault?.set)) throw missing('vault.set')
    const res = await api.vault.set(key, String(secret))
    const ref = res && (res.secretRef || res.ref || res)
    if (res && typeof res === 'object' && res.secretRef) return res
    if (typeof ref === 'string') return { secretRef: ref }
    return res || {}
  }

  async function vaultHas(secretRef) {
    if (!has(api?.vault?.has) || !secretRef) return false
    try {
      return Boolean(await api.vault.has(secretRef))
    } catch {
      return false
    }
  }

  async function vaultRemove(secretRef) {
    if (!has(api?.vault?.remove) || !secretRef) return false
    return api.vault.remove(secretRef)
  }

  async function settingsGet(key, fallback) {
    try {
      const f = api?.settings?.get
      if (!has(f)) return fallback
      const v = await f.call(api.settings, key)
      return v === undefined || v === null ? fallback : v
    } catch (_) {
      return fallback
    }
  }

  return { storageGet, storageSet, storageRemove, vaultSet, vaultHas, vaultRemove, settingsGet }
}
