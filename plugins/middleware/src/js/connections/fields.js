/**
 * fields.js — 连接字段路径的读写工具，不依赖 DOM 或宿主。
 */
/** 连接对象里按 path 取值（path=a.b → conn.a.b；缺省平铺顶层） */
export function getByPath(obj, field) {
  if (!field.path) return obj[field.key]
  let cur = obj
  for (const seg of field.path.split('.')) {
    if (!cur || typeof cur !== 'object') return undefined
    cur = cur[seg]
  }
  return cur
}

/** 按 path 写值（组装嵌套对象）；段名非法或命中原型链键时静默丢弃 */
export function setByPath(obj, field, value) {
  const segs = (field.path ?? field.key).split('.')
  if (segs.some(segment => !/^[a-zA-Z][\w-]{0,63}$/.test(segment) || ['constructor', 'prototype'].includes(segment))) return
  let cur = obj
  for (let i = 0; i < segs.length - 1; i++) {
    if (!cur[segs[i]] || typeof cur[segs[i]] !== 'object') cur[segs[i]] = {}
    cur = cur[segs[i]]
  }
  cur[segs[segs.length - 1]] = value
}

