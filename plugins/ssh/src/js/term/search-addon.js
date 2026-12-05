/**
 * search-addon.js — 按窗口缓存既有 xterm UMD 搜索扩展的懒加载状态
 */
export function createSearchAddonLoader(global) {
  const searchAddonState = { promise: null, Ctor: null, failed: false }

  /** 加载 assets/vendor/xterm/addon-search.js（UMD → global.SearchAddon）；幂等 */
  function loadSearchAddon() {
    if (searchAddonState.Ctor) return Promise.resolve(searchAddonState.Ctor)
    if (searchAddonState.promise) return searchAddonState.promise
    const fallbackCtor =
      (global.SearchAddon && (global.SearchAddon.SearchAddon || global.SearchAddon)) || null
    if (fallbackCtor) {
      searchAddonState.Ctor = fallbackCtor
      return Promise.resolve(fallbackCtor)
    }
    searchAddonState.promise = new Promise((resolve) => {
      try {
        const s = global.document.createElement('script')
        s.src = 'assets/vendor/xterm/addon-search.js'
        s.async = false
        s.onload = () => {
          const Ctor = (global.SearchAddon && (global.SearchAddon.SearchAddon || global.SearchAddon)) || null
          searchAddonState.Ctor = Ctor
          resolve(Ctor)
        }
        s.onerror = () => {
          searchAddonState.failed = true
          resolve(null)
        }
        global.document.head.appendChild(s)
      } catch {
        searchAddonState.failed = true
        resolve(null)
      }
    })
    return searchAddonState.promise
  }

  return loadSearchAddon
}
