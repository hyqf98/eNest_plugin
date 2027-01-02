/**
 * launch-index.js — 宿主 Quick 启动索引接入：登记 SSH 插件的连接入口、前台判定、已保存连接 id 校验
 */
import { createIndexedView, createLaunchIndex } from '@enest/plugin-kit/launch-index'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
import { createResourceWidget } from './resource-widget.js'

const api = window.enest || window.zapi
export const SSH_CONNECT_CODE = 'connect-profile'

export function savedProfileId(value) {
  if (typeof value !== 'string' || !value || value !== value.trim() || value.length > 160 || /[\u0000-\u001f\u007f]/.test(value)) {
    throw new Error('连接标识无效')
  }
  return value
}

export function profileLaunchEntries(profiles) {
  if (!Array.isArray(profiles)) throw new Error('已保存的 SSH 连接格式无效')
  const ids = new Set()
  return profiles.map(profile => {
    const id = savedProfileId(profile?.id)
    if (ids.has(id)) throw new Error('已保存的 SSH 连接标识重复')
    ids.add(id)
    const title = (typeof profile.name === 'string' ? profile.name.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 256) : '') || 'SSH 连接'
    return { id, title, subtitle: 'SSH · 已保存连接', aliases: [title], code: SSH_CONNECT_CODE, payload: { profileId: id } }
  })
}

function report(message) {
  const result = api?.ui?.toast?.({ message, type: 'error' })
  result?.catch?.(() => {})
}

export const sshLaunchIndex = createLaunchIndex({
  api, storageKey: 'ssh.profiles', toEntries: profileLaunchEntries,
  onIndexError: () => report('连接已保存，Quick 目录同步失败，正在重试')
})

export const sshResourceWidget = createResourceWidget(api, () => sshLaunchIndex.readRecords())

const launch = api?.launch
const indexedApi = launch?.registerHandlers
  ? { ...api, launch: { ...launch, registerHandlers: handlers => launch.registerHandlers({ ...handlers, command: sshResourceWidget.command }) } }
  : api

let foreground = false
let startupFailure
api?.onOut?.(() => { foreground = false })
export const sshIndexedView = createIndexedView({
  api: indexedApi, index: sshLaunchIndex,
  acceptsEnter: event => { foreground = true; return event?.code === SSH_CONNECT_CODE || event?.mode === 'shell' && (!event.code || event.code === 'main') },
  onError(error) {
    // 加载视图和排队中的打开请求可能同时收到同一个启动错误，只通知一次。
    if (startupFailure && startupFailure.cause === error) {
      if (startupFailure.reported) return
      startupFailure.reported = true
    }
    report(error?.message || 'SSH 工作台启动失败，请重新打开插件。')
  }
})
sshIndexedView.isForeground = () => foreground

// 仅启动失败时结束骨架中的等待，后续单次连接失败仍由原来的提示处理。
export function failSshStartup(error) {
  if (startupFailure) return
  startupFailure = { cause: error, reported: false }
  sshIndexedView.fail(error)
  const message = pluginErrorMessage(error, 'SSH 工作台加载失败，请重新打开插件。')
  const root = document.getElementById('root')
  if (root && !root.hasChildNodes()) {
    // 视图模块本身加载失败时，页面还没有挂载骨架。
    root.setAttribute('role', 'alert')
    root.textContent = message
  }
  for (const node of document.querySelectorAll('#term-empty.pk-loading-state, #tree > .pk-loading-state, #right-body > .pk-loading-state')) {
    node.classList.replace('pk-loading-state', 'pk-empty-state')
    node.textContent = message
  }
}
