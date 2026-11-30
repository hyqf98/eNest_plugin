function TabBarAction({ label, children, ...props }) {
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
      <div className="app" id="app">
        {/* 单条 chrome：侧栏开关 + 查询 Tab + 连接状态 + ⋯ */}
        <div className="workspace">
          <aside className="side" id="side"></aside>
          <div className="resizer left" id="resizer-left"></div>

          <div className="mid-col">
            <div className="mid-chrome">
              <button type="button" className="btn icon" id="side-toggle" title="展开/收起侧栏" aria-label="展开/收起侧栏" data-tip="展开/收起侧栏">≡</button>
              <div className="sql-tabs" id="editor-tabs" hidden></div>
              <div className="workspace-tabs" id="workspace-tabs" role="tablist" aria-label="工作标签"></div>
              <TabBarAction label="新建查询" data-wb="newQuery"><path d="M8 3v10M3 8h10" /></TabBarAction>
              <TabBarAction label="所有标签" data-wb="tabs" aria-haspopup="dialog"><path d="m3.5 5.75 4.5 4.5 4.5-4.5" /></TabBarAction>
              <button type="button" className="btn" data-wb="openShell" hidden>桌面继续</button>
              <div className="mid-chip" id="toolbar"></div>
              <div className="spacer"></div>
              <TabBarAction label="更多操作" id="top-more" data-tip="更多操作" aria-haspopup="menu">
                <g fill="currentColor" stroke="none"><circle cx="3" cy="8" r="1" /><circle cx="8" cy="8" r="1" /><circle cx="13" cy="8" r="1" /></g>
              </TabBarAction>
            </div>
            <div className="query-surface" id="query-surface" role="tabpanel">
              <div className="editor-pane">
                <div className="editor-host" id="editor-host"></div>
              </div>
              <div className="resizer bottom" id="resizer-bottom" hidden></div>
              <div className="results" id="results" hidden></div>
            </div>
          </div>

          <div className="resizer right" id="resizer-right" hidden></div>
          <aside className="right-panel" id="right-panel" hidden></aside>
        </div>
      </div>

      <div id="modal-root"></div>
      <div id="local-toast" hidden></div>
    </>
  )
}
