/**
 * index.js — api 聚合：组装页面 ctx.api 的默认导出单例
 * 子模块按职责分：host（enest 底座 + mw/callBackend）/ config（连接映射 + kinds 桥）/ sessions（会话 + vault/storage/session）/ system（UI 与系统通道）。
 * 页面代码只经 ctx.api 调用，不直接 import 子模块。
 */
import { mw, callBackend, sessionKeyOf, sessionInfoKey } from './host.js'
import { toMwConfig, bindKindsBridge, bindDriverSettings } from './config.js'
import { kinds, testConnection, openConnection, closeConnection, listSessions, forgetConnection, vault, storage, session } from './sessions.js'
import {
  toast, notify, copy, onMwData, onMwError, mode, onModeChange, openInShell, setTitle,
  onEnter, onBeforeClose, onDestroy, applyTheme
} from './system.js'

export {
  mw, callBackend, sessionKeyOf, sessionInfoKey, toMwConfig, bindKindsBridge, bindDriverSettings,
  kinds, testConnection, openConnection, closeConnection, listSessions, forgetConnection, vault, storage, session,
  toast, notify, copy, onMwData, onMwError, mode, onModeChange, openInShell, setTitle,
  onEnter, onBeforeClose, onDestroy, applyTheme
}

const api = {
  mw,
  kinds,
  testConnection,
  openConnection,
  closeConnection,
  listSessions,
  forgetConnection,
  vault,
  storage,
  session,
  toast,
  notify,
  copy,
  onMwData,
  onMwError,
  mode,
  onModeChange,
  openInShell,
  setTitle,
  onEnter,
  onBeforeClose,
  onDestroy,
  applyTheme,
  toMwConfig,
  sessionKeyOf,
  sessionInfoKey
}

export default api
