/**
 * kinds.js — 驱动注册表：拉取 kinds.list 描述符，提供 presentation / connectionFields / pageColumns 等只读访问器
 */
import api, { bindKindsBridge } from './api.js'

let catalog = []
let catalogError = null
let generation = 0

export async function initKinds() {
  const revision = ++generation
  try {
    const list = await api.kinds()
    const descriptors = list.filter(item => typeof item?.kind === 'string' && /^[a-z][a-z0-9_-]{0,79}$/.test(item.kind))
    if (list.length && !descriptors.length) throw new Error('驱动清单格式无效')
    if (revision === generation) {
      catalog = descriptors
      catalogError = null
    }
  } catch (error) {
    if (revision === generation) {
      catalog = []
      catalogError = error
    }
    throw error
  }
  return catalog
}

export const kindList = () => catalog
export function invalidateKinds(issue) {
  generation++
  catalog = []
  catalogError = Object.assign(new Error(issue.detail), { code: issue.denied ? 'PERM' : issue.code })
}
export function driverCatalogIssue() {
  if (!catalogError) return null
  if (catalogError.code === 'PERM') return { code: 'PERM', title: '未获后台权限', hint: '在插件权限管理中允许本机 Node 后端，再重试。' }
  if (catalogError.code === 'HOST_LAG') return { title: '本机后端不可用', hint: '请更新 eNest 和中间件插件后重试。' }
  return { title: '无法读取驱动清单', hint: '若重试仍失败，请重新打开中间件工作台。' }
}
export const descriptorOf = kind => catalog.find(item => item.kind === kind) ?? null
export const presentationOf = kind => descriptorOf(kind)?.ui ?? {}
export const connectionFieldsOf = kind => descriptorOf(kind)?.connectionFields ?? []
export const pageColumnsOf = (kind, page) => descriptorOf(kind)?.pageColumns?.find(item => item.page === page)?.columns ?? null
export const metricsSpecOf = kind => descriptorOf(kind)?.metricsSpec ?? null
export const sendFieldsOf = kind => descriptorOf(kind)?.sendFields ?? []
export const kindLabel = kind => descriptorOf(kind)?.label ?? kind
export const topicLabelOf = kind => presentationOf(kind).topicLabel ?? '目标'

export function pathValue(object, path) {
  return String(path ?? '').split('.').reduce((value, key) => value && Object.hasOwn(value, key) ? value[key] : undefined, object)
}

bindKindsBridge({ connectionFieldsOf, descriptorOf })
