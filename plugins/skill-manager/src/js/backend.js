/**
 * backend.js —— backend.call 的包装。
 * window.__preview（截图和隔离预览环境）或后端接口不可用时切到演示模式，返回写死的演示数据，
 * 界面保持完整可见。预览夹具对没登记的后端方法一律回 true，所以不能只看接口在不在。
 * 每个方法对应后端 index.ts 里的一个 case，演示方法的参数签名和后端保持一致。
 */

import { demo } from './demo.js'

const api = () => window.enest || window.zapi

export function demoMode() {
  return Boolean(window.__preview) || !api()?.backend?.call
}

async function call(method, args = [], options) {
  if (demoMode()) {
    const handler = demo[method]
    if (typeof handler === 'function') return handler(...args)
    throw new Error(`演示模式不支持 ${method}`)
  }
  const host = api()
  if (!host?.backend?.call) throw new Error('后端接口不可用，请更新 eNest 壳子后重试')
  return host.backend.call(method, args, options)
}

const SCAN = { timeoutMs: 30_000 }
const NET = { timeoutMs: 60_000 }

export const backend = {
  getSettings: () => call('settings.get'),
  patchSettings: patch => call('settings.patch', [patch]),
  scanInstalled: () => call('installed.scan', [], SCAN),
  skillTree: dir => call('skill.tree', [dir]),
  skillRead: (dir, path) => call('skill.read', [{ dir, path }]),
  skillReadForEdit: (dir, path) => call('skill.readForEdit', [{ dir, path }]),
  skillSave: (dir, path, text, hash) => call('skill.save', [{ dir, path, text, hash }]),
  install: input => call('skill.install', [input], NET),
  uninstall: dir => call('skill.uninstall', [{ dir }], { timeoutMs: 300_000 }),
  relink: (dir, toolIds, expected) => call('skill.relink', [{ dir, toolIds, expected }]),
  update: input => call('skill.update', [input], { timeoutMs: 300_000 }),
  search: (query, limit) => call('discover.search', [{ query, limit }], NET),
  listRepo: url => call('discover.listRepo', [url], NET),
  translate: dir => call('skill.translate', [{ dir }], { timeoutMs: 180_000 }),
}
