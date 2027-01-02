/**
 * entry.js — 插件入口：经 launch-index 预热后再动态加载 view.js（React 视图）
 */
import { failSshStartup, sshIndexedView } from '@ssh/js/launch-index.js'

void sshIndexedView.start(() => import('./view.js').catch(failSshStartup)).catch(() => {})
