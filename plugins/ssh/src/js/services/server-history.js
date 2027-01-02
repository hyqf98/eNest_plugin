/** SSH 首页只保存登录次数和硬件规格。终端文本、连接参数和进程数据都留在会话中。 */
import { createDashboardHistory } from '@enest/plugin-kit/dashboard-history'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'

let errorShown = false
export const serverHistory = createDashboardHistory({
  storage: globalThis.SshApi?.raw?.storage,
  namespace: 'ssh',
  onError(error) {
    if (errorShown) return
    errorShown = true
    const reason = pluginErrorMessage(error, '请稍后重新打开插件。')
    globalThis.SshApi?.toast('首页历史暂不可用。' + reason, 'warn')
  },
})

/** 连接档案的地址可能在认证中被编辑。此标记仅在内存比较，避免把旧主机的读数给新主机。 */
export function destination(profile) {
  if (!profile) return null
  const address = target => [target.username || profile.username, target.host, Number(target.port) || 22]
  const jumps = Array.isArray(profile.jumps) && profile.jumps.length ? profile.jumps : profile.jump?.host ? [profile.jump] : []
  const proxy = profile.proxy
  const route = proxy?.host ? [proxy.type, proxy.username || '', proxy.host, Number(proxy.port) || 1080] : null
  return JSON.stringify([route, ...jumps.map(address), address(profile)])
}

export function recordHardware(id, sample) {
  const previous = serverHistory.get(id).snapshot
  const at = sample.ts || Date.now()
  if (previous && at <= previous.at) return
  const hardware = {
    platform: sample.platform,
    cpuCores: sample.cpuCores,
    memTotal: sample.memTotal,
    disks: (sample.disks || []).filter(disk => Number.isFinite(disk.total)).map(disk => ({ mount: disk.mount, total: disk.total })),
  }
  if (!hardware.platform && !hardware.cpuCores && !hardware.memTotal && !hardware.disks.length) return
  // 相同规格每五分钟更新一次记录时间，避免每轮都重写全部主机。
  if (previous && at - previous.at < 300000 && JSON.stringify({ ...previous, at }) === JSON.stringify({ ...hardware, at })) return
  serverHistory.update(id, { snapshot: { ...hardware, at } })
}
