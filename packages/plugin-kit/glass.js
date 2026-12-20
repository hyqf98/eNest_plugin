/**
 * glass.js — 锁定插件的玻璃外观。
 *
 * 宿主的 applyAppearance 每次收到外观对象都会把 `data-appearance-layout` 写回
 * 宿主的 `layout.variant`。只在 entry 里设一次不够：异步返回的外观会把它覆盖成
 * `default`，玻璃层随之失效。
 *
 * 用法（放在 useAppearanceLayout 之后）：
 *   const kit = window.PluginKit.useAppearanceLayout({ ... })
 *   lockGlassLayout(kit)
 *
 * 也可以不传 kit，只靠 MutationObserver 兜底：
 *   lockGlassLayout()
 */

const GLASS = 'glass'

export function lockGlassLayout(adapter) {
  const root = document.documentElement
  const apply = () => {
    if (root.dataset.appearanceLayout !== GLASS) root.dataset.appearanceLayout = GLASS
  }
  apply()

  const disposers = []

  // 宿主每次推外观都会重写这个属性，订阅它的变更通知是最直接的时机。
  if (adapter && typeof adapter.onChange === 'function') {
    disposers.push(adapter.onChange(apply))
  }

  // 兜底：有些宿主版本不会触发 onChange，用观察器保证最终一致。
  const observer = new MutationObserver(apply)
  observer.observe(root, { attributes: true, attributeFilter: ['data-appearance-layout'] })
  disposers.push(() => observer.disconnect())

  return () => { for (const dispose of disposers.splice(0)) dispose() }
}
