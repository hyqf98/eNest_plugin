/**
 * extensions.js — 驱动市场 / 驱动设置 / 扩展视图：桥接 @enest/workbench-market 与插件后端，维护每种驱动的 settings
 */
import { hasDriverSettings, openDriverMarket, openDriverSettings, openDriverSettingsPage, openExtensionView, selectDriverSetting } from '@enest/workbench-market'
import { releaseHandles } from '@enest/plugin-kit/file-inputs'
import api, { bindDriverSettings, callBackend } from './api.js'
import { descriptorOf, driverCatalogIssue, initKinds, invalidateKinds } from './kinds.js'

const settingsByKind = new Map()
const settingsKey = kind => `mw.extensionSettings:${kind}`
const settingsFields = descriptor => Array.isArray(descriptor?.settings) ? descriptor.settings : []
const scopedSettings = (fields, values) => Object.fromEntries(fields.map(field => [field.key, values?.[field.key] ?? field.default]))

export async function refreshDrivers() {
  try {
    const drivers = await initKinds()
    await Promise.all(drivers.map(async driver => {
      const fields = settingsFields(driver)
      if (!fields.length) return
      const saved = await api.storage.get(settingsKey(driver.kind), {})
      if (descriptorOf(driver.kind) === driver) settingsByKind.set(driver.kind, scopedSettings(fields, saved))
    }))
  } finally {
    for (const kind of settingsByKind.keys()) if (!settingsFields(descriptorOf(kind)).length) settingsByKind.delete(kind)
    document.dispatchEvent(new CustomEvent('mw-drivers-changed'))
  }
}

export const settingsOf = kind => settingsByKind.get(kind)
bindDriverSettings(settingsOf)

// 与驱动市场使用同一安装入口，文件只授权给本次导入。取消选择时停留在原页。
let importing = false
export async function importDriverPackage(button) {
  if (importing) return
  importing = button.disabled = true
  const files = window.enest.localFiles
  try {
    const picked = await files.pick({ kind: 'file', access: 'read', multiple: false })
    try {
      const file = picked[0]
      if (!file || !button.isConnected) return
      if (!/\.zip$/i.test(file.name)) throw new Error('请选择 .zip 格式的驱动包')
      await installedDrivers()
      if (!button.isConnected) return
      await callBackend('extensions.importLocal', [{ handleId: file.id }], { timeoutMs: 300000 })
      await refreshDrivers()
      void api.toast('已导入驱动', 'success')
    } finally { await releaseHandles(files, picked) }
  } finally { importing = button.disabled = false }
}

export async function installedDrivers() {
  const state = await callBackend('extensions.state', [{}], { timeoutMs: 60000 })
  if (!Array.isArray(state?.installed)) throw new Error('未能读取已装驱动，请在驱动市场重试')
  return state.installed
}

export async function showDriverMarket() {
  return openDriverMarket({ target: 'middleware', call: callBackend, hasSettings: id => hasDriverSettings(descriptorOf(id)), onSettings: async id => {
    const descriptor = descriptorOf(id)
    if (!hasDriverSettings(descriptor)) return
    const { applyDriverSettings } = await import('./tabs.js')
    return showDriverSettings(descriptor, () => applyDriverSettings(id))
  }, onChange: refreshDrivers, onReadStatus: issue => {
    if (!issue) return driverCatalogIssue() ? refreshDrivers() : undefined
    invalidateKinds(issue)
    settingsByKind.clear()
    document.dispatchEvent(new CustomEvent('mw-drivers-changed'))
  } })
}

export async function showDriverSettings(descriptor, onSaved, viewId) {
  if (!hasDriverSettings(descriptor)) return
  const fields = settingsFields(descriptor)
  const isCurrent = () => descriptorOf(descriptor.kind) === descriptor
  const assertCurrent = () => { if (!isCurrent()) throw new Error('驱动已更新或停用，请重新打开设置') }
  assertCurrent()
  const entry = await selectDriverSetting(descriptor, viewId)
  if (!entry) return
  assertCurrent()
  const load = async () => {
    assertCurrent()
    const saved = await api.storage.get(settingsKey(descriptor.kind), {})
    assertCurrent()
    return scopedSettings(fields, saved)
  }
  const save = async values => {
    assertCurrent()
    const saved = Object.fromEntries(fields.filter(field => Object.hasOwn(values, field.key)).map(field => [field.key, values[field.key]]))
    await api.storage.set(settingsKey(descriptor.kind), saved)
    await api.storage.flush()
    assertCurrent()
    settingsByKind.set(descriptor.kind, saved)
    onSaved?.()
  }
  if (entry.view) return openDriverSettingsPage({ call: callBackend, extensionId: descriptor.kind, view: entry.view, fields, load, save, isCurrent })
  return openDriverSettings({ title: `${descriptor.label} 设置`, fields, values: await load(), onSave: save })
}

export function showSessionView(descriptor, view, taskApi, isCurrent) {
  const declared = new Set(Array.isArray(view.actions) ? view.actions : [])
  return openExtensionView({ call: (method, args, options) => taskApi.openView(method, args, options, callBackend), extensionId: descriptor.kind, viewId: view.id, title: view.title, invoke: (action, input, { signal, token }) => {
    if (signal.aborted || !isCurrent() || !declared.has(action) || /^(?:session\.|tail\.|test$|kinds\.list$)/.test(action)) throw new Error('扩展视图不能执行此会话操作')
    return taskApi.invokeView(action, input, token, callBackend)
  } })
}
