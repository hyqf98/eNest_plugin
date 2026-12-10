/**
 * plugin-kit.js — PluginKit 静态组合根，保持公开对象与 select、模式镜像和 HMR 的初始化顺序。
 */
import { openMenu, closeMenu, attachContextMenu, hoverFlyout, bindHoverPanel, mountIconHint } from './menus.js'
import { pkIconPaths, pkIcon, pkIconHtml } from './icons.js'
import { createIconButton as pkIconButton } from './icon-button.js'

import { createAppearanceAdapter } from './appearance.js'
import { dataTable, hexDump, workbench, badge, quickBar, commandPalette } from './components.js'
import { bindModeMirror } from './mode-mirror.js'
import { create, escape } from './runtime.js'
import { createSelectAdapter } from './selects.js'

const PluginKit = (() => {
  const { useAppearanceLayout } = createAppearanceAdapter()
  // 先增强 select，再读取宿主；与拆分前的观察器/DOM 就绪注册顺序一致。
  const { upgradeSelects, bindSelectLifecycle } = createSelectAdapter()
  const hostMirror = window.enest || window.zapi
  const disposeSelects = bindSelectLifecycle(hostMirror)
  if (import.meta.hot) import.meta.hot.dispose(disposeSelects)
  const disposeModeMirror = bindModeMirror(hostMirror)
  if (import.meta.hot) import.meta.hot.dispose(disposeModeMirror)

  return {
    create, escape, upgradeSelects, useAppearanceLayout,
    dataTable, hexDump, workbench, badge, quickBar, commandPalette,
    openMenu, closeMenu, attachContextMenu, hoverFlyout, bindHoverPanel,
    pkIcons: pkIconPaths, pkIcon, pkIconHtml, mountIconHint, pkIconButton
  }
})()
window.PluginKit = PluginKit
export default PluginKit
