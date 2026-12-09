/**
 * 订阅宿主主题变化。宿主会把明暗模式写到根元素的 data-theme 上，
 * 这里同时监听属性变化和宿主提供的外观事件，返回当前是否深色。
 * 图表靠这个值触发重绘，否则切主题后曲线颜色不会更新。
 */
import { useEffect, useState } from 'react'
import { isDark } from './format'

interface AppearanceApi {
  onThemeChange?: (handler: () => void) => () => void
  onAppearanceChange?: (handler: () => void) => () => void
}

export function useThemeMode(): boolean {
  const [dark, setDark] = useState(isDark)

  useEffect(() => {
    const update = () => setDark(isDark())
    // 宿主注入主题时会改根元素的属性，监听属性变化是最稳的信号
    const observer = new MutationObserver(update)
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-scheme', 'data-paper'] })
    // 有的宿主还会额外发外观事件，能拿到就一起用
    const host = (window as unknown as { enest?: AppearanceApi }).enest
    const off = host?.onThemeChange?.(update) ?? host?.onAppearanceChange?.(update)
    return () => {
      observer.disconnect()
      if (typeof off === 'function') off()
    }
  }, [])

  return dark
}
