/**
 * search.js — xterm 搜索扩展、兼容搜索钩子及结果计数回调
 */
export function createTerminalSearch(term, { cssVar, loadSearchAddon }) {
  /* —— search addon：注入成功后挂载；失败则 search() 返回 { ok:false } 由 UI 降级 —— */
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

  /** 统一搜索入口：addon 优先，其次 __enestSearch 钩子，最后 { ok:false } 降级 */
  const doSearch = (term, q, opts) => {
    const o = opts || {}
    try {
      if (searchBox.addon && typeof searchBox.addon.findNext === 'function') {
        return Boolean(searchBox.addon.findNext(q, {
          caseSensitive: !!o.caseSensitive,
          wholeWord: !!o.wholeWord,
          regex: !!o.regex,
          decorations: o.highlight === false
            ? undefined
            : {
                matchOverviewRuler: cssVar('--ansi-4', '#5b8cff'),
                activeMatchColorOverviewRuler: cssVar('--ansi-3', '#f5b942'),
              },
        }))
      }
      if (term.__enestSearch && typeof term.__enestSearch.findNext === 'function') {
        return Boolean(term.__enestSearch.findNext(q))
      }
    } catch {
      /* ignore */
    }
    return false
  }

  return {
    /* —— 搜索：addon-search 优先；__enestSearch 钩子次之；均无则 ok:false 降级 —— */
    search(q, opts) {
      if (!q) return { ok: false }
      const hit = doSearch(term, String(q), opts)
      return { ok: hit }
    },
    searchPrev(q, opts) {
      if (!q) return { ok: false }
      let hit = false
      try {
        if (searchBox.addon && typeof searchBox.addon.findPrevious === 'function') {
          hit = Boolean(searchBox.addon.findPrevious(String(q), {
            caseSensitive: !!(opts && opts.caseSensitive),
            decorations: {
              matchOverviewRuler: cssVar('--ansi-4', '#5b8cff'),
              activeMatchColorOverviewRuler: cssVar('--ansi-3', '#f5b942'),
            },
          }))
        } else if (term.__enestSearch && typeof term.__enestSearch.findNext === 'function') {
          hit = Boolean(term.__enestSearch.findNext(String(q)))
        }
      } catch {
        hit = false
      }
      return { ok: hit }
    },
    clearSearch() {
      try {
        if (searchBox.addon && typeof searchBox.addon.clearDecorations === 'function') {
          searchBox.addon.clearDecorations()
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
      return doSearch(term, String(q), {}) || false
    },
    dispose() { searchBox.disposed = true },
  }
}
