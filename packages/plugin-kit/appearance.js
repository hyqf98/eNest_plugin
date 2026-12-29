/**
 * appearance.js — 外观令牌、修订号及布局订阅；每个 PluginKit 组合根只创建一个适配器。
 */
export function createAppearanceAdapter() {
  function safeAttribute(value) {
    return String(value ?? '').replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 128)
  }

  function cssNumber(value, fallback, minimum, maximum, unit = '') {
    const number = Number(value)
    const bounded = Number.isFinite(number) ? Math.min(maximum, Math.max(minimum, number)) : fallback
    return `${bounded}${unit}`
  }

  // 旧快照可能晚于外观变更事件返回。同一修订仍允许系统深浅色发生变化。
  function applyAppearance(appearance) {
    if (!appearance || typeof appearance !== 'object' || appearance.version !== 2) return null
    const revision = Number(appearance.revision)
    if (Number.isFinite(revision)) {
      if (revision < appearanceRevision) return null
      appearanceRevision = revision
    }
    const root = document.documentElement
    const theme = appearance.theme || {}
    const mode = appearance.mode === 'dark' ? 'dark' : 'light'
    const legacy = Boolean(theme.legacy || theme.id === 'legacy-custom')
    const requestedVariant = appearance.layout?.variant
    const variant = typeof requestedVariant === 'string' && /^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(requestedVariant)
      ? requestedVariant : legacy ? 'warm' : 'default'
    const bodyScale = Number(appearance.fonts?.scale)
    const scale = Number.isFinite(bodyScale) ? Math.min(1.3, Math.max(.85, bodyScale)) : 1
    const attributes = {
      theme: mode,
      appearanceTheme: safeAttribute(theme.id || 'legacy-custom'),
      appearanceLayout: variant,
      appearanceEffect: safeAttribute(appearance.background?.effect || 'none'),
      appearanceTexture: safeAttribute(appearance.background?.texture || 'none'),
      appearanceContinuous: String(appearance.animation?.continuous === true),
      runner: appearance.animation?.runner === 'courier' ? 'courier' : 'sprout',
      anim: ['low', 'medium', 'high'].includes(appearance.animation?.effective) ? appearance.animation.effective : 'medium',
    }
    for (const [key, value] of Object.entries(attributes)) {
      if (root.dataset[key] !== value) root.dataset[key] = value
    }
    if (root.style.colorScheme !== mode) root.style.colorScheme = mode

    // 宿主可能已经注入同一批变量。只写差异，并清掉上一主题独有的颜色。
    const properties = {
      '--font': String(appearance.fonts?.body || ''),
      '--font-heading': String(appearance.fonts?.heading || appearance.fonts?.body || ''),
      '--font-mono': String(appearance.fonts?.mono || ''),
      '--appearance-font-scale': String(scale),
      '--font-size-base': `${13 * scale}px`,
      '--appearance-control-radius': cssNumber(appearance.components?.controlRadius, 8, 0, 24, 'px'),
      '--appearance-card-radius': cssNumber(appearance.components?.cardRadius, 12, 0, 32, 'px'),
      '--appearance-panel-radius': cssNumber(appearance.components?.panelRadius, 10, 0, 40, 'px'),
      '--appearance-border-width': cssNumber(appearance.components?.borderWidth, 1, 0, 6, 'px'),
      '--appearance-density': cssNumber(appearance.layout?.density, 1, .8, 1.2),
      '--appearance-card-opacity': cssNumber(appearance.layout?.cardOpacity, .2, 0, 1),
      '--appearance-gap': cssNumber(appearance.layout?.gap, 12, 0, 32, 'px'),
      '--appearance-sidebar-width': cssNumber(appearance.layout?.sidebarWidth, 232, 220, 440, 'px'),
      '--appearance-content-width': cssNumber(appearance.layout?.contentWidth, 1440, 640, 1920, 'px'),
      '--appearance-columns': String(Math.round(Math.min(6, Math.max(1, Number(appearance.layout?.columns) || 3)))),
      '--appearance-bg-effect': attributes.appearanceEffect,
      '--appearance-bg-texture': attributes.appearanceTexture,
      '--appearance-bg-intensity': cssNumber(appearance.background?.intensity, .45, 0, 1),
      '--appearance-bg-speed': cssNumber(appearance.background?.speed, 1, .25, 2),
      '--appearance-bg-direction': cssNumber(appearance.background?.direction, 0, 0, 360, 'deg'),
      '--appearance-bg-warmth': cssNumber(appearance.background?.warmth, .5, 0, 1),
      '--appearance-bg-grain': cssNumber(appearance.background?.grain, .12, 0, 1),
      '--appearance-bg-scale': cssNumber(appearance.background?.scale, 1, .25, 2),
      '--appearance-bg-wash': cssNumber(appearance.background?.wash, .35, 0, 1),
    }
    const tokenKeys = new Set()
    for (const [key, value] of Object.entries(appearance.tokens || {})) {
      if (!/^--[A-Za-z0-9_-]{1,126}$/.test(key) || value == null) continue
      tokenKeys.add(key)
      properties[key] = String(value)
    }
    for (const key of appearanceTokenKeys) {
      if (!(key in properties)) root.style.removeProperty(key)
    }
    appearanceTokenKeys = tokenKeys
    for (const [key, value] of Object.entries(properties)) {
      if (root.style.getPropertyValue(key) === value) continue
      if (value) root.style.setProperty(key, value)
      else root.style.removeProperty(key)
    }
    return appearance
  }

  const appearanceListeners = new Set()
  let subscribed = false
  let resizeFrame = 0
  let appearanceRevision = -1
  let appearanceTokenKeys = new Set()

  function receive(appearance) {
    if (!subscribed || !applyAppearance(appearance)) return
    for (const listener of appearanceListeners) listener(appearance)
    // 终端和画布沿用各自的尺寸同步入口。连续拖动外观滑杆时每帧只触发一次。
    if (resizeFrame) return
    resizeFrame = requestAnimationFrame(() => {
      resizeFrame = 0
      window.dispatchEvent(new Event('resize'))
    })
  }

  function subscribe(host) {
    subscribed = true
    // 先订阅再读取，避免首次异步读取覆盖新外观。宿主销毁后忽略尚未返回的快照。
    const unsubscribe = host?.theme?.onAppearanceChange?.(receive)
    Promise.resolve(host?.theme?.getAppearance?.()).then(receive).catch(() => {})
    host?.onDestroy?.(() => {
      subscribed = false
      if (typeof unsubscribe === 'function') unsubscribe()
      cancelAnimationFrame(resizeFrame)
      resizeFrame = 0
      appearanceListeners.clear()
    })
  }

  /** 标记插件已经挂载的分区，沿用各自的编辑器和终端节点。 */
  function useAppearanceLayout({ family = 'workbench', scope = '#root', plugin = '', regions = {} } = {}) {
    const safeFamily = ['workbench', 'editor', 'collection', 'instrument', 'flow'].includes(family) ? family : 'workbench'
    const target = document.querySelector(scope) || document.documentElement
    // 材质和首页布局分别标记，主题切换时直接沿用宿主的 layout.variant。
    document.documentElement.dataset.pkGlass = ''
    target.dataset.layoutFamily = safeFamily
    const query = new URLSearchParams(location.search)
    const identity = plugin || query.get('pid')?.split('.').at(-1) || query.get('plugin') || location.pathname.split('/').filter(Boolean).at(-2) || ''
    target.dataset.plugin = safeAttribute(identity)
    target.classList.add('pk-appearance')
    const tagRegions = () => {
      for (const [region, selector] of Object.entries(regions)) {
        if (!['navigation', 'toolbar', 'main', 'auxiliary', 'status'].includes(region) || typeof selector !== 'string') continue
        for (const element of target.querySelectorAll(selector)) {
          if (element.dataset.appearanceRegion !== region) element.dataset.appearanceRegion = region
        }
      }
    }
    // React 在入口之后挂载，首帧补标记，销毁时与外观监听一起失效。
    appearanceListeners.add(tagRegions)
    const regionFrame = requestAnimationFrame(() => {
      if (appearanceListeners.has(tagRegions)) tagRegions()
    })
    if (!subscribed) subscribe(window.enest || window.zapi)
    const ownListeners = new Set()
    return {
      root: target,
      family: safeFamily,
      onChange(listener) {
        if (typeof listener !== 'function') return () => {}
        ownListeners.add(listener)
        appearanceListeners.add(listener)
        return () => { ownListeners.delete(listener); appearanceListeners.delete(listener) }
      },
      destroy() {
        cancelAnimationFrame(regionFrame)
        appearanceListeners.delete(tagRegions)
        for (const listener of ownListeners) appearanceListeners.delete(listener)
        ownListeners.clear()
      },
    }
  }

  return { useAppearanceLayout }
}
