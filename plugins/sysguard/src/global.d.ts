import type {} from '@enest/plugin-sdk'

/**
 * 全局类型声明：只声明本插件用到的宿主注入接口。
 * 主题与后端调用走自己封装的模块，这里只补 window 上的桥接。
 */
interface AppearanceLayoutOptions {
  plugin?: string
  family?: string
  scope?: string
  regions?: Record<string, string>
}

type MenuSource = Element | { currentTarget?: Element; target?: EventTarget | null; clientX?: number; clientY?: number }
type MenuItem = [key: string, label: string, options?: { danger?: boolean; disabled?: boolean; hint?: string }] | { sep: true }

interface PluginKitBridge {
  useAppearanceLayout(options: AppearanceLayoutOptions): unknown
  /** 右键菜单：Esc 与点击外部关闭，选择后回调 key */
  openMenu(source: MenuSource, items: MenuItem[], onPick?: (key: string) => void, options?: { align?: string; ariaLabel?: string }): unknown
}

declare global {
  interface Window {
    PluginKit?: PluginKitBridge
  }
}

export {}
