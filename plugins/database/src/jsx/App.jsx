/**
 * App.jsx — 数据库插件静态外壳：左侧主导航、当前工具列、主工作区与状态栏。
 * 具体内容由命令式模块填充；这里只保留稳定容器和宿主需要的焦点入口。
 */
function ToolbarAction({ label, children, ...props }) {
  return (
    <button type="button" className="btn icon ghost" aria-label={label} title={label} {...props}>
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
        {children}
      </svg>
    </button>
  )
}

export function App() {
  return (
    <>
      <div className="app ide-shell" id="app">
        <div className="workspace" id="workspace">
          <nav className="ide-rail left" id="ide-rail" aria-label="数据库插件主导航"></nav>

          <div className="context-shell" id="context-shell">
            <aside className="side ide-side" id="side"></aside>
            <section className="assistant-sessions-shell" id="assistant-sessions" aria-label="助手会话列表" hidden></section>
          </div>
          <div className="resizer left" id="resizer-left" role="separator" aria-label="侧栏宽度" aria-orientation="vertical" tabIndex={0}></div>

          <div className="mid-col ide-main">
            <div className="ide-tabbar" id="ide-tabbar">
              <button type="button" className="shell-context-toggle" id="shell-context-toggle" aria-label="展开或收起当前工具列" title="展开或收起当前工具列">
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="2" y="2.5" width="12" height="11" rx="2.5" /><path d="M6 2.5v11" /></svg>
              </button>
              <div className="shell-toolbar-context" id="shell-toolbar-context"></div>
              <div className="workspace-tabs top-tabs" id="workspace-tabs" role="tablist" aria-label="工作标签"></div>
              <div className="ide-tabbar-actions">
                <ToolbarAction label="新建查询" data-wb="newQuery"><path d="M8 3v10M3 8h10" /></ToolbarAction>
                <button type="button" className="btn ide-primary-action" id="ide-primary-action" data-tip="执行" hidden></button>
                <ToolbarAction label="格式化查询" id="ide-format-action" data-wb="format" data-tip="格式化查询"><path d="M2.5 4h11M4.5 8h9M2.5 12h11" /></ToolbarAction>
                <ToolbarAction label="所有标签" data-wb="tabs" aria-haspopup="dialog"><path d="m3.5 5.75 4.5 4.5 4.5-4.5" /></ToolbarAction>
                <button type="button" className="btn" data-wb="openShell" hidden>桌面继续</button>
              </div>
            </div>

            <div className="ide-workspace" id="ide-workspace">
              <div className="ide-editor-area" id="ide-editor-area">
                <div className="query-surface" id="query-surface" role="tabpanel">
                  <div className="editor-pane">
                    <div className="editor-host" id="editor-host"></div>
                  </div>
                </div>
              </div>
              <div className="resizer bottom" id="resizer-bottom" role="separator" aria-label="底部工具窗口高度" aria-orientation="horizontal" tabIndex={0} hidden></div>
              <section className="ide-bottom" id="ide-bottom" aria-label="底部工具窗口" hidden>
                <header className="ide-tool-head" id="ide-bottom-head"></header>
                <div className="ide-tool-body">
                  <div className="results" id="results" hidden></div>
                </div>
              </section>
            </div>
          </div>

          <div className="resizer right" id="resizer-right" role="separator" aria-label="工具窗口宽度" aria-orientation="vertical" tabIndex={0} hidden></div>
          <aside className="right-panel ide-right" id="right-panel" aria-label="工具窗口" hidden>
            <header className="ide-tool-head" id="ide-right-head"></header>
            <div className="ide-tool-body" id="ide-right-body"></div>
          </aside>

          <footer className="ide-statusbar" id="ide-statusbar" aria-label="状态栏"></footer>
        </div>
      </div>

      <div id="modal-root"></div>
      <div id="local-toast" hidden></div>
    </>
  )
}
