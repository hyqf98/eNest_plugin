/**
 * sessions.js — 会话生命周期（open/close/list/forget）+ vault 凭据库 + storage 持久化 KV + session 会话级 KV
 * 密码只进 vault，连接对象只存 secretRef；storage 为插件私有持久化；session 关 Tab 即清。
 */
import { host } from './bridge.js'
import { mw, sessionKeyOf, sessionInfoKey, wrapError } from './host.js'
import { toMwConfig } from './config.js'

export async function kinds() {
  const list = await mw('kinds.list', {})
  if (!Array.isArray(list)) throw new Error('驱动清单格式无效')
  return list
}

export async function testConnection(config) {
  return mw('test', { config })
}

/** session.open；成功后把会话信息（capabilities/messageQueryModes）写入会话级缓存供 ctx 组装 */
export async function openConnection(conn, options = {}) {
  const sessionKey = options.sessionKey || sessionKeyOf(conn.id)
  const res = await mw('session.open', { sessionKey, config: toMwConfig(conn, { readOnly: options.readOnly ?? !!conn.readOnly }) })
  const info = res && typeof res === 'object' ? res : {}
  try {
    await session.set(sessionInfoKey(conn.id), {
      sessionKey: info.sessionKey || sessionKey,
      capabilities: info.capabilities || null,
      messageQueryModes: info.messageQueryModes || null,
      connectedAt: Date.now()
    })
  } catch { /* 会话缓存失败不阻断连接 */ }
  return info
}

export async function closeConnection(sessionKey) {
  const key = typeof sessionKey === 'string' ? sessionKey : sessionKey?.sessionKey
  return mw('session.close', { sessionKey: key })
}

export async function listSessions() {
  const list = await mw('session.list', {})
  return Array.isArray(list) ? list : list?.sessions || []
}

/** 丢弃某连接的会话信息缓存（关 Tab / 删连接时） */
export async function forgetConnection(connId) {
  try {
    await rawSessionCall('remove', sessionInfoKey(connId))
  } catch { /* ignore */ }
}

/* —— vault（密码只进 vault，连接对象只存 secretRef） —— */

export const vault = {
  /** 成功返回 secretRef 字符串 */
  async set(key, secret) {
    const v = host()?.vault
    if (!v || typeof v.set !== 'function') throw new Error('宿主未提供凭据库（vault）')
    try {
      const r = await v.set(key, String(secret ?? ''))
      const ref = r?.secretRef ?? (typeof r === 'string' ? r : null)
      if (!ref) throw new Error('凭据库未返回引用')
      return ref
    } catch (e) {
      throw wrapError(e)
    }
  },
  async has(key) {
    try {
      return (await host()?.vault?.has?.(key)) === true
    } catch {
      return false
    }
  },
  async remove(key) {
    const v = host()?.vault
    if (!v || typeof v.remove !== 'function') throw new Error('宿主未提供凭据库（vault）')
    try {
      await v.remove(key)
      return true
    } catch (e) {
      throw wrapError(e)
    }
  }
}

/* —— 持久化 KV —— */

export const storage = {
  async get(key, fallback = null, { strict = false } = {}) {
    try {
      const s = host()?.storage
      if (typeof s?.get !== 'function') throw new Error('宿主存储不可用')
      const v = await s.get(key)
      return v === undefined || v === null ? fallback : v
    } catch {
      if (strict) throw new Error('无法读取本机连接或工作区，请重新打开中间件重试。')
      return fallback
    }
  },
  async commit(key, value) {
    const s = host()?.storage
    if (typeof s?.commit !== 'function') throw new Error('宿主存储不可用，请重新打开中间件重试。')
    try {
      const result = await s.commit([{ op: 'set', key, value }])
      if (result === false) throw new Error('宿主拒绝写入')
    } catch {
      throw new Error('未能保存连接，请检查本机存储后重试。')
    }
  },
  async set(key, value) {
    const s = host()?.storage
    if (!s || typeof s.set !== 'function') throw new Error('宿主存储不可用')
    try {
      const ok = await s.set(key, value)
      if (ok === false) throw new Error('宿主拒绝写入')
      return true
    } catch (e) {
      throw new Error(`保存失败：${e?.message || e}`)
    }
  },
  async flush() {
    const storage = host()?.storage
    if (!storage?.flush || await storage.flush() === false) throw new Error('宿主未能确认保存')
  },
  async remove(key) {
    try {
      return (await host()?.storage?.remove?.(key)) !== false
    } catch {
      return false
    }
  }
}

/* —— 会话级 KV（关 Tab 即清；tail 状态 / 轮询开关 / 会话能力缓存） —— */

async function rawSessionCall(op, key, value) {
  const s = host()?.storage?.session
  return s?.[op]?.(key, value)
}

export const session = {
  async get(key) {
    try {
      return (await rawSessionCall('get', key)) ?? null
    } catch {
      return null
    }
  },
  async set(key, value) {
    try {
      return (await rawSessionCall('set', key, value)) !== false
    } catch {
      return false
    }
  },
  async remove(key) {
    try {
      return (await rawSessionCall('remove', key)) !== false
    } catch {
      return false
    }
  }
}
