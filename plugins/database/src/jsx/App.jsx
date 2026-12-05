/**
 * App.jsx — IDE 四区壳子的静态骨架（React）：左竖条 + 树窗口 / 主区（Tab 条 · 编辑区 · 底部工具窗口）/ 右竖条 + 工具窗口 / 状态栏；内容各自由命令式模块填充。
 */
function TabBarAction({ label, children, ...props }) {
  return (
    <button type="button" className="btn icon ghost" aria-label={label} title={label} {...props}>
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
        {children}
      </svg>
    </button>
  )
}

/**
 * IDE 四区壳子：左工具条 + 树窗口 / 主区（Tab 条 · 编辑区 · 底部工具窗口）/ 右竖条 + 工具窗口 / 状态栏。
 * 左工具条与右竖条的内容由 schemaTree.js / main.js 按连接状态填充，这里只给容器。
 */
export function App() {
  return (
    <>
      <div className="app ide-shell" id="app">
        <div className="workspace" id="workspace">
          <nav className="ide-rail left" id="ide-rail" aria-label="工作台工具"></nav>
          <aside className="side ide-side" id="side"></aside>
          <div className="resizer left" id="resizer-left" role="separator" aria-label="侧栏宽度" aria-orientation="vertical" tabIndex={0}></div>

          <div className="mid-col ide-main">
            <div className="ide-tabbar" id="ide-tabbar">
              <div className="workspace-tabs" id="workspace-tabs" role="tablist" aria-label="工作标签"></div>
              <div className="ide-tabbar-actions">
                <TabBarAction label="新建查询" data-wb="newQuery"><path d="M8 3v10M3 8h10" /></TabBarAction>
                <button type="button" className="btn ide-primary-action" id="ide-primary-action" data-tip="执行" hidden></button>
                <TabBarAction label="所有标签" data-wb="tabs" aria-haspopup="dialog"><path d="m3.5 5.75 4.5 4.5 4.5-4.5" /></TabBarAction>
                <button type="button" className="btn" data-wb="openShell" hidden>桌面继续</button>
                <TabBarAction label="更多操作" id="top-more" data-tip="更多操作" aria-haspopup="menu">
                  <g fill="currentColor" stroke="none"><circle cx="3" cy="8" r="1" /><circle cx="8" cy="8" r="1" /><circle cx="13" cy="8" r="1" /></g>
                </TabBarAction>
              </div>
            </div>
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

          <div className="resizer right" id="resizer-right" role="separator" aria-label="工具窗口宽度" aria-orientation="vertical" tabIndex={0} hidden></div>
          <aside className="right-panel ide-right" id="right-panel" aria-label="工具窗口" hidden>
            <header className="ide-tool-head" id="ide-right-head"></header>
            <div className="ide-tool-body" id="ide-right-body"></div>
          </aside>
          <nav className="ide-rail right" id="ide-rail-right" aria-label="工具窗口栏"></nav>

          <footer className="ide-statusbar" id="ide-statusbar" aria-label="状态栏"></footer>
        </div>
      </div>

      <div id="modal-root"></div>
      <div id="local-toast" hidden></div>
    </>
  )
}
