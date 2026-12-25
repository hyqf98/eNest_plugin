/**
 * search.js — xterm 搜索扩展、兼容搜索钩子及结果计数回调
 */
export function createTerminalSearch(term, { cssVar, loadSearchAddon }) {
  /* —— search addon：注入成功后挂载；失败则 search() 返回 { ok:false } 由 UI 降级 —— */
  let searchSelection = null
  const searchBox = { addon: null, disposed: false, onResults: null }
  void loadSearchAddon().then((Ctor) => {
    if (!Ctor || searchBox.disposed) return
    try {
      const addon = new Ctor()
      term.loadAddon(addon)
      searchBox.addon = addon
      // 透传 { resultIndex, resultCount }（decorations 生效时 addon 会 fire）。
      // addon.onDidChangeResults 是 event getter 返回的订阅函数（非对象），直接调用订阅
      if (typeof addon.onDidChangeResults === 'function') {
        addon.onDidChangeResults((r) => {
          if (!searchBox.disposed && typeof searchBox.onResults === 'function') searchBox.onResults(r)
        })
      }
    } catch {
      searchBox.addon = null
    }
  })

  // 当前命中用蓝色框，其他命中用琥珀色。前后跳转共用相同的选项和高亮。
  function search(query, options = {}, previous = false) {
    if (!query) return false
    try {
      const addon = searchBox.addon
      if (!addon) return Boolean(term.__enestSearch?.findNext?.(String(query)))
      const settings = {
        caseSensitive: !!options.caseSensitive,
        wholeWord: !!options.wholeWord,
        regex: !!options.regex,
        incremental: !!options.incremental
      }
      if (options.highlight !== false) {
        const active = cssVar('--wb-ring', '#3571dc')
        const dark = document.documentElement.matches('[data-paper="dark"], [data-paper="board"], :not([data-paper]):is([data-theme="dark"],[data-scheme="dark"])')
        settings.decorations = {
          matchBackground: dark ? '#63490f' : '#ffecac',
          matchOverviewRuler: dark ? '#f8c965' : '#b77400',
          activeMatchBackground: dark ? '#204878' : '#c7deff',
          activeMatchBorder: active,
          activeMatchColorOverviewRuler: active
        }
      }
      const matched = previous ? addon.findPrevious(String(query), settings) : addon.findNext(String(query), settings)
      searchSelection = matched ? term.getSelectionPosition?.() : null
      return matched
    } catch { return false }
  }

  return {
    search(q, opts) { return { ok: search(q, opts) } },
    searchPrev(q, opts) { return { ok: search(q, opts, true) } },
    clearSearch() {
      try {
        if (searchBox.addon && typeof searchBox.addon.clearDecorations === 'function') {
          searchBox.addon.clearDecorations()
          const selected = term.getSelectionPosition?.()
          if (searchSelection && selected && selected.start.x === searchSelection.start.x && selected.start.y === searchSelection.start.y
            && selected.end.x === searchSelection.end.x && selected.end.y === searchSelection.end.y) term.clearSelection()
          searchSelection = null
        } else if (term.__enestSearch && term.__enestSearch.clear) {
          term.__enestSearch.clear()
        }
      } catch { /* ignore */ }
    },
    hasSearch() {
      return !!searchBox.addon
    },
    /** 搜索结果计数回调：onResults({ resultIndex, resultCount }) */
    setOnSearchResults(fn) {
      searchBox.onResults = typeof fn === 'function' ? fn : null
    },
    /** 旧兼容入口（true=找到） */
    searchNext(q) {
      if (!q) return false
      return search(q)
    },
    dispose() { searchBox.disposed = true },
  }
}
