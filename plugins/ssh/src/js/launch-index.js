/**
 * launch-index.js — 宿主 Quick 启动索引接入：登记 SSH 插件的连接入口、前台判定、已保存连接 id 校验
 */
import { createIndexedView, createLaunchIndex } from '@enest/plugin-kit/launch-index'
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
api?.onOut?.(() => { foreground = false })
export const sshIndexedView = createIndexedView({
  api: indexedApi, index: sshLaunchIndex,
  acceptsEnter: event => { foreground = true; return event?.code === SSH_CONNECT_CODE || event?.mode === 'shell' && (!event.code || event.code === 'main') },
  onError: error => report(error?.message || 'SSH 工作台启动失败，请重新打开插件')
})
sshIndexedView.isForeground = () => foreground

// 仅启动失败时结束骨架中的等待，后续单次连接失败仍由原来的提示处理。
export function failSshStartup(error) {
  sshIndexedView.fail(error)
  for (const node of document.querySelectorAll('#term-empty.pk-loading-state, #tree > .pk-loading-state, #right-body > .pk-loading-state')) {
    node.classList.replace('pk-loading-state', 'pk-empty-state')
    node.textContent = '工作区加载失败，请重新打开插件。'
  }
}
