/**
 * App.jsx — 中间件控制台 · React 壳
 * 布局：无顶栏，左栏工具轨切换连接导航和设置目录，
 * 「在桌面打开」quick 专属浮钮居右上。动态区域（#tree / #conn-tabs / #subnav /
 * #page-host）仍由 src/js 原引擎（el() 工厂 + simpleGrid）驱动 ——
 * 与「dangerouslySetInnerHTML + 事件委托」同一密度：数据区 HTML 原样生成，React 不参与逐节点 diff。
 * boot 生命周期（主题 / store / 快捷键 / onEnter / onBeforeClose / onDestroy）
 * 在唯一 useEffect 中执行一次；业务核心与 mw.* 宿主调用层未改动。
 */
import { useEffect } from 'react'

import { svg } from '../js/icons.js'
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
        <button type="button" id="nav-scrim" aria-label="收起侧栏" hidden></button>
        <button id="open-shell" className="btn sm shell-float" hidden>在桌面打开</button>
        <aside id="mw-side" className="mw-side" aria-label="工作台侧栏">
          <nav id="mw-nav-rail" className="wb-toolrail" aria-label="工作台导航">
            <button type="button" id="nav-connections" className="wb-toolrail-button" aria-label="连接" title="连接" aria-controls="tree" aria-current="page" dangerouslySetInnerHTML={{ __html: svg('connections') }} />
            <button type="button" id="nav-settings" className="wb-toolrail-button" aria-label="设置" title="设置" aria-controls="mw-settings-nav" data-open-settings="" dangerouslySetInnerHTML={{ __html: svg('settings') }} />
            <button type="button" id="nav-toggle" className="wb-toolrail-button" aria-label="收起侧栏" title="收起侧栏" aria-controls="mw-nav-panel" dangerouslySetInnerHTML={{ __html: svg('navigation') }} />
          </nav>
          <div className="mw-nav-panel" id="mw-nav-panel">
            <div className="tree" id="tree" role="region" aria-label="连接导航"></div>
            <nav className="wb-prefs-nav mw-settings-nav" id="mw-settings-nav" aria-label="设置分类" hidden></nav>
          </div>
        </aside>
        <div className="resizer tree-resizer" id="resizer-tree" role="separator" aria-label="侧栏宽度" aria-orientation="vertical" tabIndex={0}></div>
        <main className="content">
          <div className="conn-tabs" id="conn-tabs" role="tablist" aria-label="工作标签"></div>
          <div className="subnav" id="subnav"></div>
          <div className="page-host" id="page-host"></div>
        </main>
      </div>
    </div>
  )
}
