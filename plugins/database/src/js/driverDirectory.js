/**
 * driverDirectory.js — 驱动目录：按 id 查描述符（标签 / 语言 / 传输 / 字段 / 能力）、编辑器模式与补全支持判定，以及驱动偏好的读写。
 */
import { toStorageJson } from './storageJson.js'

let descriptors = new Map()
const preferences = new Map()
const legacyPreferencesKey = 'db.driverPreferences'
let revision = 0

export function replaceDriverDirectory(values) {
  descriptors = new Map(values.map(descriptor => [descriptor.id, descriptor]))
  for (const id of preferences.keys()) if (!descriptors.has(id)) preferences.delete(id)
  revision++
}

export const driverDescriptor = id => descriptors.get(id)
export const driverDirectoryRevision = () => revision
export const driverEditorDefinition = id => driverDescriptor(id)?.editor
export const driverUsesSqlSyntax = id => (driverDescriptor(id)?.language || 'sql').toLowerCase() === 'sql'
export function driverEditorMode(id) {
  const mode = driverEditorDefinition(id)?.mode
  return ['sql', 'json', 'text'].includes(mode) ? mode : driverUsesSqlSyntax(id) ? 'sql' : 'text'
}
export const driverUsesSqlCompletion = id => driverEditorMode(id) === 'sql' && driverUsesSqlSyntax(id)

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const isPreferenceValue = value => ['string', 'boolean'].includes(typeof value) || Number.isFinite(value)
const isSettingKey = key => typeof key === 'string' && /^[a-z][\w.-]{0,79}$/i.test(key) && !['constructor', 'prototype', '__proto__'].includes(key)
  && !/password|secret|credential|privatekey|apikey|token/i.test(key.replace(/[._-]/g, ''))

function preferenceKey(driver) {
  if (!driver || driverDescriptor(driver.id) !== driver || !/^[a-z][a-z0-9-]{0,47}$/.test(driver.id)) throw new Error('驱动目录已改变，请重新打开设置')
  return `${legacyPreferencesKey}.${driver.id}`
}

export async function loadDriverPreferences(storage, driver, readLegacy = () => storage.get(legacyPreferencesKey)) {
  const key = preferenceKey(driver)
  if (!driver.settings?.length) return {}
  if (typeof storage?.get !== 'function') throw new Error('宿主存储不可用')
  let saved = await storage.get(key)
  if (saved == null) {
    preferenceKey(driver)
    const legacy = await readLegacy()
    if (isRecord(legacy) && Object.hasOwn(legacy, driver.id)) saved = legacy[driver.id]
  }
  preferenceKey(driver)
  if (!isRecord(saved)) return {}
  return Object.fromEntries(driver.settings.flatMap(({ key }) => isSettingKey(key) && Object.hasOwn(saved, key) && isPreferenceValue(saved[key]) ? [[key, saved[key]]] : []))
}

export async function refreshDriverPreferences(storage) {
  const directory = descriptors
  let legacy
  const readLegacy = () => legacy ??= storage.get(legacyPreferencesKey)
  await Promise.all([...directory.values()].filter(driver => driver.settings?.length).map(async driver => {
    const before = preferences.get(driver.id)
    try {
      const values = await loadDriverPreferences(storage, driver, readLegacy)
      if (directory === descriptors && preferences.get(driver.id) === before) preferences.set(driver.id, values)
    } catch (error) {
      if (directory === descriptors) throw error
    }
  }))
}

export async function saveDriverPreferences(storage, driver, values) {
  const key = preferenceKey(driver)
  const fields = new Set((driver.settings || []).map(field => field.key).filter(isSettingKey))
  if (!isRecord(values) || Object.entries(values).some(([field, value]) => !fields.has(field) || !isPreferenceValue(value))) throw new Error('只能保存本驱动声明的非敏感字段')
  if (typeof storage?.commit !== 'function') throw new Error('宿主存储不可用')
  const committedValues = toStorageJson(values)
  const receipt = await storage.commit([{ op: 'set', key, value: committedValues }])
  if (receipt === false) throw new Error('宿主拒绝保存驱动设置')
  preferenceKey(driver)
  preferences.set(driver.id, committedValues)
}

export function driverOptions(id) {
  const fields = driverDescriptor(id)?.settings
  if (!Array.isArray(fields)) return {}
  return Object.fromEntries(fields.flatMap(field => {
    if (!isSettingKey(field.key) || !/^[a-z][a-zA-Z0-9_]{0,63}$/.test(field.key) || /^(host|port|username|readOnly|uri|endpoint|file|requireConfirm)|api.?key/i.test(field.key)) return []
    const value = preferences.get(id)?.[field.key] ?? field.default
    return isPreferenceValue(value) ? [[field.key, value]] : []
  }))
}
