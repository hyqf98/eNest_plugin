/**
 * entry.js — 插件入口：通过索引视图启动（先解析 Quick 启动码再加载 view.js），启动失败静默交给宿主。
 */
import { databaseIndexedView } from '@db/launch-index.js'

void databaseIndexedView.start(() => import('./view.js')).catch(() => {})
