/** 页面后端和本机上传服务是独立进程。双方先登记占用，再从宿主读取同一份键列表。
 * 上传可以并行，云端删除独占目标。任何冲突都先撤销整批登记再等待，避免交叉持锁。
 */
import { setTimeout as delay } from 'node:timers/promises'
import type { Bed } from '../src/shared/contracts.ts'
import { requestHost, storageSet } from './runtime.ts'
import { hex, randomId } from './sign.ts'

const prefix = 'gallery.access.'
const local = new Set<string>()

// 相同服务地址的不同配置也可能指向同一文件。只保存目标摘要，不写入地址和凭据。
function scope(bed: Bed): string {
  let target = bed.id
  if (bed.kind === 's3') {
    const endpoint = bed.config.endpoint.trim()
    const host = new URL(/^https?:\/\//i.test(endpoint) ? endpoint : 'https://' + endpoint).host
    target = JSON.stringify([host, bed.config.bucketName.trim()])
  } else if (bed.kind === 'webdav') {
    target = new URL(bed.config.host.trim()).host
  }
  return hex('sha256', bed.kind + ':' + target)
}

async function clear(key: string) {
  local.delete(key)
  await requestHost('storage.remove', { key }).catch(() => {})
}

function alive(key: string, pid: number): boolean {
  if (pid === process.pid) return local.has(key)
  if (!Number.isSafeInteger(pid) || pid <= 0) return false
  try {
    // 信号 0 只检查进程是否存在。不能确认已退出时仍按占用处理。
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== 'ESRCH'
  }
}

export async function acquireTargetAccess(mode: 'upload' | 'remove', beds: Bed[], signal?: AbortSignal) {
  const scopes = new Set(beds.map(scope))
  const keys = () => requestHost<string[]>('storage.keys', { prefix }, 3000)
  try { await keys() }
  catch (error) {
    // 旧宿主缺少共享键枚举时仍能上传，只允许在相册中移除本地记录。
    if (!String(error).includes('Unsupported')) throw error
    if (mode === 'upload') return async () => {}
    throw new Error('请更新 eNest 后再删除云端图片，或取消勾选「同时删除云端」。')
  }
  const deadline = Date.now() + 4000
  do {
    signal?.throwIfAborted()
    const suffix = [mode, process.pid, randomId()].join('.')
    const owned = new Set<string>()
    const release = async () => {
      for (const key of owned) await clear(key)
    }
    let granted = false
    try {
      for (const target of scopes) {
        const key = prefix + target + '.' + suffix
        owned.add(key)
        local.add(key)
        await storageSet(key, true)
      }
      const active = await keys()
      if (![...owned].every(key => active.includes(key))) throw new Error('图床操作状态已变化，请刷新后重试')
      const conflict = active.some(key => {
        if (owned.has(key)) return false
        const [target, operation, pid] = key.slice(prefix.length).split('.')
        if (!scopes.has(target)) return false
        if (!alive(key, Number(pid))) { void clear(key); return false }
        return mode === 'remove' || operation === 'remove'
      })
      if (!conflict) {
        granted = true
        return release
      }
    } finally {
      if (!granted) await release()
    }
    await delay(175 + Math.random() * 100, undefined, { signal })
  } while (Date.now() < deadline)
  throw new Error('图床正在上传或删除图片，请稍后刷新相册再重试')
}
