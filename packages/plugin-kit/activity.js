// 水滴屏仅展示固定任务名和数字。业务自己持有句柄，文件、命令和错误详情留在插件内。
const START_DELAY = 450
const UPDATE_INTERVAL = 500
const REJECTION_COOLDOWN = 10_000
let unavailableUntil = 0

const idle = { update() {}, end() {} }

/**
 * 每个任务创建一次，短于 450 毫秒的操作直接略过。
 * @param {string} label 固定的任务概述，如“视频导出”。不拼接业务数据。
 * @returns {{ update(progress: number | null, count?: number): void, end(result?: 'success' | 'error' | 'cancelled'): void }}
 */
export function startActivity(label) {
  const host = globalThis.enest ?? globalThis.zapi
  const api = host?.droplet
  if (!api?.startActivity || !api.updateActivity || !api.endActivity || Date.now() < unavailableUntil) return idle
  if (typeof label !== 'string' || !label.trim() || label.length > 48 || /[\r\n\t/\\]/.test(label)) return idle

  let id = null
  let closed = false
  let sending = false
  let progress = null
  let count = 0
  let revision = 0
  let delivered = -1
  let timer = setTimeout(begin, START_DELAY)
  const subscriptions = []

  // onOut 只是切到后台。任务继续，休眠、关闭和实例销毁才释放活动。
  const dispose = () => end()
  try {
    subscriptions.push(host.onBeforeClose?.(dispose))
    subscriptions.push(host.onBeforeSuspend?.(dispose))
    subscriptions.push(host.onDestroy?.(dispose))
  } catch {
    end()
    return idle
  }

  function caption() {
    return count > 0 ? label + ' · ' + count + ' 项' : label
  }

  function rejected() {
    unavailableUntil = Date.now() + REJECTION_COOLDOWN
    end()
  }

  async function begin() {
    timer = null
    if (closed || Date.now() < unavailableUntil) return end()
    delivered = revision
    try {
      const handle = await api.startActivity({ title: caption(), icon: true, ...(progress === null ? {} : { progress }) })
      if (!handle) return rejected()
      // 请求飞行期间可能已被取消、结束，或其组件已卸载。旧响应只能释放自己的活动。
      if (closed) {
        await release(handle, 'cancelled')
        return
      }
      id = handle
      schedule()
    } catch { rejected() }
  }

  // 只保留最新快照。最多一个请求在途，后台也不依赖动画帧。
  function schedule() {
    if (!closed && id && !timer && !sending && delivered !== revision) timer = setTimeout(send, UPDATE_INTERVAL)
  }

  async function send() {
    timer = null
    if (closed || !id) return
    delivered = revision
    sending = true
    try {
      const found = await api.updateActivity(id, { title: caption(), progress })
      if (closed) return
      if (!found) {
        id = null
        rejected()
      }
    } catch {
      if (!closed) rejected()
    } finally {
      sending = false
      schedule()
    }
  }

  function update(value, total = count) {
    if (closed) return
    const next = Number.isFinite(value) ? Math.min(1, Math.max(0, Math.floor(value * 100) / 100)) : null
    const size = Number.isSafeInteger(total) && total > 0 ? total : 0
    if (progress === next && count === size) return
    progress = next
    count = size
    revision++
    schedule()
  }

  async function release(handle, result) {
    try {
      // endActivity 带结果时固定生成成功通知。失败单独发一次错误消息，取消静默结束。
      const completed = result === 'success' ? { title: caption() + '完成' } : undefined
      const found = await api.endActivity(handle, completed)
      if (found && result === 'error') await api.notify?.({ title: caption() + '失败', level: 'error', icon: true })
    } catch { unavailableUntil = Date.now() + REJECTION_COOLDOWN }
  }

  function end(result = 'cancelled') {
    if (closed) return
    closed = true
    clearTimeout(timer)
    for (const off of subscriptions.splice(0)) {
      try { off?.() } catch { /* 宿主正在回收实例。 */ }
    }
    if (id) void release(id, result)
    id = null
  }

  return { update, end }
}

/**
 * 上传、下载按一个连续批次合并，避免占满宿主活动名额。任务编号只用于本地合并。
 * @param {string} label
 */
export function createTransferActivity(label) {
  const running = new Map()
  let task = null
  let total = 0
  let failed = false
  let cancelled = false

  /** @param {'success' | 'error' | 'cancelled'} [result] */
  function end(result = 'cancelled') {
    task?.end(result)
    task = null
    running.clear()
    total = 0
    failed = false
    cancelled = false
  }

  /** @param {string} key @param {string} state @param {number} [percent] */
  function report(key, state, percent) {
    if (['done', 'failed', 'cancelled'].includes(state)) {
      if (!running.delete(key)) return
      failed ||= state === 'failed'
      cancelled ||= state === 'cancelled'
      if (!running.size) return end(failed ? 'error' : cancelled ? 'cancelled' : 'success')
    } else {
      if (!running.has(key)) total++
      running.set(key, Number.isFinite(percent) ? Math.max(0, Math.min(100, percent)) : null)
      task ??= startActivity(label)
    }
    let sum = (total - running.size) * 100
    for (const value of running.values()) {
      if (value === null) return task.update(null, total)
      sum += value
    }
    task.update(sum / total / 100, total)
  }

  return { report, end }
}
