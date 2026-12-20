/**
 * appearance.js —— 外观布局的登记（只在这里做一次）
 * entry.js 与 App.jsx 都从这里拿句柄：entry 负责先加载它完成登记，
 * App 用它的 onChange 订阅外观变化。单独成模块是为了不让 entry 与 App 互相导入。
 */
import '@enest/plugin-kit'
import { lockGlassLayout } from '@enest/plugin-kit/glass'

export const appearance = window.PluginKit.useAppearanceLayout({
  plugin: 'mindmap', family: 'flow', scope: '#root',
  regions: { toolbar: '.mm-topbar', navigation: '.mm-outline', main: '.mm-canvas', auxiliary: '.mm-inspector', status: '.mm-statusbar' },
})

// 宿主每次推外观都会把 data-appearance-layout 写回 layout.variant，必须持续锁定
lockGlassLayout(appearance)
