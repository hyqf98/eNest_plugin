/**
 * App.jsx — 中间件控制台 · React 壳
 * 布局：苹果风玻璃外壳。.app 外层是网格：第一行三张卡（竖条 52 | 连接列 | 主区），第二行一张状态栏卡，
 * 卡与卡之间留 10px 缝透出暖色画布；.mw-frame 是第一行的三列网格。「在桌面打开」quick 专属浮钮居右上。
 * 动态区域（#tree / #conn-tabs / #subnav / #page-host / #statusbar）仍由 src/js 原引擎
 * （el() 工厂 + simpleGrid）驱动 —— 数据区 HTML 原样生成，React 不参与逐节点 diff。
 * boot 生命周期（主题 / store / 快捷键 / onEnter / onBeforeClose / onDestroy）
 * 在唯一 useEffect 中执行一次；业务核心与 mw.* 宿主调用层未改动。
 */
import { useEffect } from 'react'

import { svgFilled } from '../js/icons.js'
import { boot, fatal } from '../js/workbench.js'
import { disposeNavigation } from '../js/tree.js'

export function App() {
  useEffect(() => {
    void boot().catch(fatal)
    return () => disposeNavigation()
  }, [])
  return (
    <div className="app" id="app">
      <div className="mw-frame">
        <button type="button" id="nav-scrim" aria-label="收起侧栏" aria-hidden="true" hidden></button>
        <button id="open-shell" className="btn sm shell-float" hidden>在桌面打开</button>
        {/* 竖条：单独一张玻璃卡。实心图标按 20×20 视图框绘制，渲染尺寸固定 20。 */}
        <nav id="mw-nav-rail" className="wb-toolrail mw-rail" aria-label="工作台导航">
          <button type="button" id="nav-connections" className="wb-toolrail-button" aria-label="连接" title="连接" aria-controls="tree" aria-current="page" dangerouslySetInnerHTML={{ __html: svgFilled('connections') }} />
          <button type="button" id="nav-settings" className="wb-toolrail-button" aria-label="设置" title="设置" aria-controls="mw-settings-nav" data-open-settings="" dangerouslySetInnerHTML={{ __html: svgFilled('settings') }} />
          <span className="mw-rail-spacer" aria-hidden="true"></span>
          <button type="button" id="mw-ai-rail" className="wb-toolrail-button mw-rail-ai" aria-label="AI 助手" title="AI 助手" aria-controls="mw-ai-pane" aria-pressed="false" dangerouslySetInnerHTML={{ __html: svgFilled('sparkles') }} />
          <button type="button" id="nav-toggle" className="wb-toolrail-button mw-rail-collapse" aria-label="收起侧栏" title="收起侧栏" aria-controls="mw-nav-panel" dangerouslySetInnerHTML={{ __html: svgFilled('collapse') }} />
        </nav>
        <aside id="mw-side" className="mw-side" aria-label="工作台侧栏">
          <div className="mw-nav-panel" id="mw-nav-panel">
            <div className="tree" id="tree" role="region" aria-label="连接导航"></div>
            <nav className="wb-prefs-nav mw-settings-nav" id="mw-settings-nav" aria-label="设置分类" hidden></nav>
          </div>
        </aside>
        {/* 拖宽把手：绝对定位贴在连接列右缘、压在 10px 卡缝上，不占网格列 */}
        <div className="resizer tree-resizer" id="resizer-tree" role="separator" aria-label="侧栏宽度" aria-orientation="vertical" tabIndex={0}></div>
        <main className="content">
          <div className="conn-tabs" id="conn-tabs" role="tablist" aria-label="工作标签"></div>
          <div className="page-host" id="page-host"></div>
        </main>
      </div>
      {/* AI 助手列：.app 网格的第 4 列，关时宽 0、开时 400；列宽过渡就是它从右侧长出来的动画。内容在第一次打开时才加载。 */}
      <aside id="mw-ai-pane" className="mw-ai-pane" aria-label="AI 助手" hidden>
        <div class="mw-ai-body" id="mw-ai-body"></div>
      </aside>
      <footer className="mw-statusbar" id="statusbar" role="status" aria-live="off" aria-label="工作台状态"></footer>
    </div>
  )
}
