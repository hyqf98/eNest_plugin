/**
 * entry.js — 插件入口：通过索引视图启动（先解析 Quick 启动码再加载 view.js），启动失败交给宿主。
 */
import '@enest/plugin-kit/loading.css'
import { databaseIndexedView } from '@db/launch-index.js'
import { loadView } from '@db/main.js'

// 启动失败原本完全无痕：页面白着，日志里也查不到原因。
void databaseIndexedView.start(loadView).catch((error) => {
  try {
    void window.enest?.log?.write?.({ level: 'error', source: 'boot', message: `插件启动失败：${error?.message || error}` })?.catch?.(() => {})
  } catch { /* 旧宿主无日志桥 */ }
})
