import api, { bindKindsBridge } from './api.js'

let catalog = []
let generation = 0

export async function initKinds() {
  const revision = ++generation
  try {
    const list = await api.kinds()
    if (revision === generation) catalog = list.filter(item => item && /^[a-z][a-z0-9_-]{0,79}$/.test(item.kind))
  } catch (error) {
    if (revision === generation) catalog = []
    throw error
  }
  return catalog
}

export const kindList = () => catalog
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

export function kindColor(kind) {
  const color = presentationOf(kind).color
  return /^#[\da-f]{6}$/i.test(color) ? color : 'var(--text-3)'
}
export const kindDot = kind => `<span class="kind-dot" style="background:${kindColor(kind)}"></span>`

bindKindsBridge({ connectionFieldsOf, descriptorOf })
