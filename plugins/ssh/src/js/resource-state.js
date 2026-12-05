/**
 * resource-state.js — 资源快照与会话采样合并，避免工作台和小窗并发读取同一 SSH 会话。
 */
let state = { sessionId: null, name: '', target: '', status: 'idle', sample: null, sampledAt: 0, loading: false, error: '' }

export function publishResourceState(patch) {
  state = { ...state, ...patch }
}

const activeReads = new Map()

export function readSessionResources(sessionId, read) {
  const existing = activeReads.get(sessionId)
  if (existing) return existing
  const request = Promise.resolve().then(() => read(sessionId)).finally(() => {
    if (activeReads.get(sessionId) === request) activeReads.delete(sessionId)
  })
  activeReads.set(sessionId, request)
  return request
}

export function lastActiveSessionResource(sessionId) {
  return state.sessionId === sessionId && state.sample && !state.error ? state.sample : undefined
}
