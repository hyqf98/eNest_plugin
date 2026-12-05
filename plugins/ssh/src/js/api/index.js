/**
 * index.js — SSH 前端 API 组合根，接收已适配宿主并为每个实例持有独立的句柄授权集合
 */
import { errMessage, has, isAuthError } from './common.js'
import { createCompletionApi } from './completion.js'
import { createFileApi } from './files.js'
import { createHostUi } from './host-ui.js'
import { createMonitoringApi } from './monitoring.js'
import { createSessionApi } from './sessions.js'
import { createStorageApi } from './storage.js'
import { createThemeApi } from './theme.js'

export function createSshApi(api, global) {
  const hostUi = createHostUi(api)
  return {
    raw: api,
    errMessage,
    isAuthError,
    hasHostSsh: () => has(api?.ssh?.connect),
    hasVault: () => has(api?.vault?.set),
    ...hostUi,
    ...createStorageApi(api),
    ...createSessionApi(api),
    ...createMonitoringApi(api, global),
    ...createCompletionApi(api),
    ...createFileApi(api, hostUi),
    ...createThemeApi(api, global),
  }
}
