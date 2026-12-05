/**
 * config.js — 连接对象 → MwConnectionConfig 映射（绝不含明文密码）+ kinds 注册表桥
 * toMwConfig 按 kinds 注册表 connectionFields 声明映射 kind 专属字段；注册表缺失时兜底拷贝。
 * bindKindsBridge / bindDriverSettings 由 kinds.js、extensions.js 启动时注入，避免与 api 循环 import。
 */

function clean(obj) {
  const out = {}
  for (const [k, v] of Object.entries(obj || {})) {
    if (v !== undefined && v !== null && v !== '') out[k] = v
  }
  return out
}

function getPath(obj, path) {
  let cur = obj
  for (const seg of path.split('.')) {
    if (!cur || typeof cur !== 'object') return undefined
    cur = cur[seg]
  }
  return cur
}

function setPath(obj, path, value) {
  const segs = path.split('.')
  if (segs.some(segment => !/^[a-zA-Z][\w-]{0,63}$/.test(segment) || ['constructor', 'prototype'].includes(segment))) return
  let cur = obj
  for (let i = 0; i < segs.length - 1; i++) {
    if (!cur[segs[i]] || typeof cur[segs[i]] !== 'object') cur[segs[i]] = {}
    cur = cur[segs[i]]
  }
  cur[segs[segs.length - 1]] = value
}

let kindsBridge = null
let readDriverSettings = () => undefined
export function bindDriverSettings(read) { readDriverSettings = read }
/** kinds.js 启动时注入自身（initKinds 调用）；未注入时 connectionFieldsOf 返回 [] */
export function bindKindsBridge(module) {
  kindsBridge = module
}
function descriptorFieldsOf(kind) {
  return kindsBridge?.connectionFieldsOf?.(kind) ?? []
}

export function toMwConfig(conn, overrides = {}) {
  const config = clean({
    kind: conn.kind,
    name: conn.name,
    env: conn.env,
    readOnly: !!conn.readOnly,
    note: conn.note,
    secretRef: conn.secretRef
  })
  const fields = descriptorFieldsOf(conn.kind)
  for (const field of fields) {
    if (field.type === 'password' && !field.secretRefPath) continue
    const path = field.type === 'password' ? field.secretRefPath : field.path ?? field.key
    const source = getPath(conn, path)
    if (source === undefined || source === null || source === '') continue
    setPath(config, path, source)
  }
  if (conn.options && typeof conn.options === 'object') config.options = conn.options
  const settings = readDriverSettings(conn.kind)
  if (settings) config.settings = settings
  return { ...config, ...overrides }
}
