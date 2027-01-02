/**
 * App.jsx — SSH 插件 React 主界面：复刻静态骨架，提交后动态引导 app.js / workbench.js
 * 骨架的 DOM 结构 / 类名 / id 必须与引擎查询的节点逐字一致；生成型 DOM（树/标签/SFTP/右键菜单/补全浮层）
 * 仍由引擎 innerHTML 渲染到对应容器，React 不接管其子树。原生 <select> 保留，由 plugin-kit 升级。
 */
import { Component, useEffect } from 'react'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
import { failSshStartup } from '@ssh/js/launch-index.js'
import { icon } from '@ssh/js/icons.js'

/** 原版静态骨架逐字复刻（不含 vendor script 与模块脚本，二者由 entry/index.html 承担） */
function AppSkeleton() {
  return (
    <>
      {/* 手绘描边位移滤镜：隐藏 svg 供 paper-theme.css 的 ::before filter:url(#ink-rough) 引用。 */}
      <svg className="ssh-filter-definitions" aria-hidden="true" focusable="false" width="0" height="0">
        <defs>
          <filter id="ink-rough" x="-10%" y="-10%" width="120%" height="120%">
            <feTurbulence type="fractalNoise" baseFrequency="0.02 0.028" numOctaves="3" seed="11" result="noise" />
            <feDisplacementMap in="SourceGraphic" in2="noise" scale="3.2" xChannelSelector="R" yChannelSelector="G" />
          </filter>
          <filter id="ink-rough-fine" x="-8%" y="-8%" width="116%" height="116%">
            <feTurbulence type="fractalNoise" baseFrequency="0.05 0.065" numOctaves="2" seed="5" result="noise" />
            <feDisplacementMap in="SourceGraphic" in2="noise" scale="1.6" xChannelSelector="R" yChannelSelector="G" />
          </filter>
        </defs>
      </svg>
      <div className="app" id="app">
        {/* 左侧：可收起侧栏（收起后只剩 rail —— 搜索/抽屉/更多都住在这里） */}
        <aside className="sidebar" id="sidebar" data-collapsed="0">
          <div className="side-rail" id="side-rail">
            <button className="rail-btn" id="btn-toggle-side" title="展开侧栏" aria-label="展开侧栏" data-tip="展开侧栏" dangerouslySetInnerHTML={{ __html: icon('sidebar', { size: 19 }) }} />
            <button className="rail-btn" id="rail-new" title="新建连接" aria-label="新建连接" data-tip="新建连接" dangerouslySetInnerHTML={{ __html: icon('plus', { size: 19 }) }} />
            <button className="rail-btn" id="rail-search" title="搜索连接" aria-label="搜索连接" data-tip="搜索连接" dangerouslySetInnerHTML={{ __html: icon('search', { size: 19 }) }} />
            <button className="rail-btn" id="rail-drawer" title="历史与常用" aria-label="历史与常用" data-tip="历史与常用" dangerouslySetInnerHTML={{ __html: icon('history', { size: 19 }) }} />
            <div className="rail-spacer"></div>
            <button className="rail-btn" id="rail-more" title="更多操作" aria-label="更多操作" data-tip="更多操作" dangerouslySetInnerHTML={{ __html: icon('more') }} />
          </div>

          <div className="side-body" id="side-body">
            <div className="side-tools">
              {/* 与数据库工作台共用搜索、分组、连接的操作顺序。 */}
              <div className="side-search-row">
                <label className="side-search-box">
                  <span aria-hidden="true" dangerouslySetInnerHTML={{ __html: icon('search', { size: 16 }) }} />
                  <input id="search-input" type="search" placeholder="搜索连接或主机" aria-label="搜索连接" title="按名称、分组、主机、用户名或标签搜索" />
                </label>
                <button type="button" className="icon-btn" id="btn-new-group" title="新建分组" aria-label="新建分组"
                  dangerouslySetInnerHTML={{ __html: icon('files', { size: 16 }) }} />
                <button type="button" className="icon-btn" id="btn-new-connection" title="新建连接" aria-label="新建连接">
                  <span dangerouslySetInnerHTML={{ __html: icon('plus', { size: 16 }) }} />
                  <span className="side-new-label">新建连接</span>
                </button>
              </div>
            </div>
            <form id="quick-address" className="sov-address" hidden>
              <input aria-label="服务器地址" autoComplete="off" spellCheck="false" placeholder="用户名@主机:端口" required />
              <button className="sov-btn sov-btn-primary" type="submit">快速填入</button>
            </form>
            <div className="tree" id="tree">
              <div className="pk-loading-state" role="status">正在读取连接…</div>
            </div>
          </div>
        </aside>

        {/* 中央 */}
        <main className="main">
          <div className="topbar" id="top-status" hidden>
            <span className="status-dot" id="top-dot"></span>
            <span className="top-name" id="top-name"></span>
            <span className="top-sub" id="top-sub"></span>
          </div>

          <div className="session-tabs" id="session-tabs"></div>

          <div className="workspace">
            <div className="view-chip" id="view-chip" hidden>
              <button className="icon-btn" id="btn-view-back" title="返回终端" aria-label="返回终端" dangerouslySetInnerHTML={{ __html: icon('back', { size: 15 }) }} />
              <span id="view-chip-label">视图</span>
              <div className="spacer"></div>
              <button className="icon-btn" id="btn-view-close" title="关闭视图" aria-label="关闭" dangerouslySetInnerHTML={{ __html: icon('close', { size: 15 }) }} />
            </div>

            <section className="panel active" id="panel-term">
              <div className="term-wrap" id="term-wrap">
                <div className="term-banner" id="term-banner"></div>
                <div className="term-empty pk-loading-state" id="term-empty" role="status"><span>正在读取工作区…</span></div>
                <div id="term-host" className="term-host"></div>
                {/* 补全浮层叠在终端上，不再单独提供命令输入条 */}
                <div className="completion-list" id="completion-list"></div>
                <div className="hint-meta" id="hint-meta"></div>
              </div>
            </section>

            <section className="panel" id="panel-metrics">
              <div className="metrics-toolbar">
                <button className="btn sm" id="metrics-toggle">开启</button>
                <label className="field-inline">
                  <span>ms</span>
                  <input id="metrics-interval" type="number" min="2000" max="60000" step="1000" />
                </label>
                <span className="session-status" id="metrics-status"></span>
              </div>
              <div className="metrics-body" id="metrics-body">
                <div className="pk-empty-state is-compact"><span>未开启监控</span></div>
              </div>
            </section>

            <section className="panel" id="panel-sftp">
              <div className="sftp-toolbar">
                <input id="sftp-path" type="text" placeholder="路径" aria-label="远程路径" />
                <button className="icon-btn" id="btn-sftp-up" title="上一级" aria-label="上一级" dangerouslySetInnerHTML={{ __html: icon('chevronUp', { size: 15 }) }} />
                <button className="icon-btn" id="btn-sftp-refresh" title="刷新" aria-label="刷新" dangerouslySetInnerHTML={{ __html: icon('refresh', { size: 15 }) }} />
                <button className="icon-btn" id="btn-sftp-more" title="更多" aria-label="更多" dangerouslySetInnerHTML={{ __html: icon('more', { size: 15 }) }} />
              </div>
              <div className="sftp-meta" id="sftp-meta"></div>
              <div className="sftp-list" id="sftp-list">
                <div className="pk-empty-state is-compact"><span>未连接</span></div>
              </div>
            </section>
          </div>
        </main>

        {/* 右侧浮层抽屉：历史 / 常用 */}
        <aside className="drawer" id="drawer" aria-hidden="true">
          <div className="drawer-head">
            <div className="drawer-tabs" role="tablist">
              <button data-tab="history" className="active" role="tab">历史</button>
              <button data-tab="snippets" role="tab">常用</button>
            </div>
            <button className="icon-btn" id="btn-drawer-close" title="关闭" aria-label="关闭" dangerouslySetInnerHTML={{ __html: icon('close', { size: 15 }) }} />
          </div>
          <div className="drawer-tools">
            <input id="right-search" type="search" placeholder="过滤" aria-label="过滤" />
            <select id="right-scope" aria-label="范围">
              <option value="current">当前</option>
              <option value="all">全部</option>
            </select>
            <button className="icon-btn" id="btn-drawer-more" title="更多" aria-label="更多" dangerouslySetInnerHTML={{ __html: icon('more', { size: 15 }) }} />
          </div>
          <div className="right-body" id="right-body">
            <div className="pk-loading-state" role="status">正在读取…</div>
          </div>
        </aside>
        <div className="drawer-scrim" id="drawer-scrim" hidden></div>
      </div>

      {/* 单一主操作 FAB */}
      <button className="fab" id="fab" title="新建连接" aria-label="新建连接" data-tip="新建连接">+</button>

      <div className="ctx-menu" id="ctx-menu" role="menu" hidden></div>

      {/* 连接表单：基础字段 + 高级折叠 */}
      <div className="modal-root" id="form-root" role="dialog" aria-modal="true" aria-labelledby="form-title">
        <div className="modal">
          <div className="modal-head">
            <h2 id="form-title">新建连接</h2>
            <button className="icon-btn" id="btn-form-cancel" title="关闭" aria-label="关闭" dangerouslySetInnerHTML={{ __html: icon('close', { size: 15 }) }} />
          </div>
          <div className="modal-body">
            <div className="form-error" id="f-form-error" role="alert"></div>
            <div className="form-grid">
              <label className="field">连接名称 *
                <input id="f-name" type="text" placeholder="如 生产网关" />
              </label>
              <div className="field">
                <span className="field-lbl" id="f-group-label">分组</span>
                <div className="input-row">
                  <button type="button" className="cs-trigger" id="f-group" data-value="" aria-labelledby="f-group-label f-group-value" aria-haspopup="listbox" aria-expanded="false">
                    <span className="cs-label" id="f-group-value">未分组</span>
                    <span className="cs-caret" aria-hidden="true" dangerouslySetInnerHTML={{ __html: icon('chevronDown', { size: 14 }) }} />
                  </button>
                  <button type="button" className="btn" id="btn-form-group" aria-haspopup="dialog" aria-label="新建分组" title="新建分组" dangerouslySetInnerHTML={{ __html: icon('plus', { size: 16 }) }} />
                </div>
              </div>
              <div className="connection-address span2">
                <label className="field">主机 *
                  <input id="f-host" type="text" placeholder="如 10.0.0.1 或 example.com" />
                </label>
                <label className="field">端口
                  <input id="f-port" type="number" defaultValue="22" min="1" max="65535" />
                </label>
              </div>
              <label className="field">用户名 *
                <input id="f-username" type="text" placeholder="如 root" />
              </label>
              <label className="field">认证
                <select id="f-auth" aria-label="认证方式">
                  <option value="password">密码</option>
                  <option value="key">私钥</option>
                  <option value="agent">SSH Agent</option>
                  <option value="keyboard-interactive">交互认证 / 双因素</option>
                </select>
              </label>
              <div className="connection-auth span2" role="group" aria-label="认证凭据">
                <div className="field" id="f-password-wrap">
                  <label htmlFor="f-password">密码</label>
                  <input id="f-password" type="password" placeholder="••••" autoComplete="new-password" aria-describedby="password-secret-hint" />
                  <div className="secret-state" id="password-secret-state"><span id="password-secret-hint" role="status"></span></div>
                </div>
                <div className="field" id="f-keypath-wrap" hidden>
                  <label htmlFor="f-keypath">私钥文件</label>
                  <div className="input-row">
                    <input id="f-keypath" type="text" readOnly placeholder="通过宿主选择文件并授权" />
                    <button type="button" className="btn sm" id="btn-keypath-browse" title="从电脑选择私钥文件">选择文件</button>
                  </div>
                </div>
                <div className="field" id="f-passphrase-wrap" hidden>
                  <label htmlFor="f-passphrase">私钥口令（选填）</label>
                  <input id="f-passphrase" type="password" placeholder="••••" autoComplete="new-password" aria-describedby="passphrase-secret-hint" />
                  <div className="secret-state" id="passphrase-secret-state"><span id="passphrase-secret-hint" role="status"></span></div>
                </div>
                <p id="f-auth-help" className="connection-auth-help" hidden></p>
              </div>
            </div>
            <details className="adv-block" id="form-metadata">
              <summary>环境、标签与备注</summary>
              <div className="form-grid adv-grid">
                <label className="field">环境
                  <select id="f-env" aria-label="环境" defaultValue="dev">
                    <option value="prod">生产</option>
                    <option value="staging">预发</option>
                    <option value="dev">开发</option>
                    <option value="test">测试</option>
                    <option value="custom">自定义</option>
                  </select>
                </label>
                <div className="field">
                  <span className="field-lbl" id="f-color-label">颜色</span>
                  <div className="color-pick">
                    <button type="button" className="color-trigger" id="f-color-trigger" aria-labelledby="f-color-label f-color-value" aria-haspopup="dialog" aria-expanded="false">
                      <span className="color-chip" id="f-color-chip" data-empty="true"></span>
                      <span className="color-value" id="f-color-value">未设置</span>
                      <span className="cs-caret">▾</span>
                    </button>
                    <div className="color-pop" id="f-color-pop" role="dialog" aria-label="选择颜色" hidden>
                      <div className="color-wheel">
                        <canvas id="f-color-wheel" width="176" height="176" role="application" aria-label="色轮，点击取色" />
                      </div>
                      <label className="color-brightness">
                        <span>明度</span>
                        <input id="f-color-brightness" type="range" min="0" max="100" defaultValue="100" aria-label="明度" />
                      </label>
                      <div className="color-swatches" id="f-color-swatches"></div>
                      <div className="color-custom">
                        <input id="f-color" type="text" className="color-hex" placeholder="#5b8cff" maxLength={9} spellCheck="false" />
                        <button type="button" className="btn sm ghost" id="btn-color-clear" title="清除颜色">清除</button>
                      </div>
                    </div>
                  </div>
                </div>
                <label className="field span2">标签（逗号分隔）<input id="f-tags" type="text" placeholder="production, api" /></label>
                <label className="field span2">备注<textarea id="f-note" placeholder="这台机器的用途、登录注意事项"></textarea></label>
                <label className="connection-favorite span2"><input id="f-favorite" type="checkbox" /> 收藏连接</label>
                <label className="connection-favorite span2"><input id="f-monitor" type="checkbox" /> 连接后在首页采集资源</label>
              </div>
            </details>
            <details className="adv-block" id="adv-block">
              <summary>高级连接选项</summary>
              <div className="form-grid adv-grid">
                <label className="field">保活（秒）
                  <input id="f-keepalive" type="number" defaultValue="30" min="0" />
                </label>
                <label className="field">超时（毫秒）
                  <input id="f-timeout" type="number" defaultValue="20000" min="1000" />
                </label>
                <label className="field">终端类型
                  <input id="f-term" type="text" defaultValue="xterm-256color" />
                </label>
                <label className="field">主机指纹策略
                  <select id="f-fp" aria-label="主机指纹策略" defaultValue="tofu">
                    <option value="tofu">首次信任</option>
                    <option value="accept-new">自动接受新主机</option>
                    <option value="strict">严格校验</option>
                  </select>
                </label>
                <label className="field">列数
                  <input id="f-cols" type="number" defaultValue="120" />
                </label>
                <label className="field">行数
                  <input id="f-rows" type="number" defaultValue="32" />
                </label>
                <label className="field span2">此连接的网络代理
                  <select id="f-proxy-type" aria-label="网络代理类型"><option value="">直连</option><option value="http-connect">HTTP CONNECT</option><option value="socks5">SOCKS5</option></select>
                </label>
                <div className="form-grid span2 wb-proxy-fields" id="f-proxy-fields" hidden>
                  <label className="field">代理主机<input id="f-proxy-host" type="text" placeholder="127.0.0.1" autoComplete="off" /></label>
                  <label className="field">代理端口<input id="f-proxy-port" type="number" min="1" max="65535" defaultValue="1080" /></label>
                  <label className="field">代理用户名<input id="f-proxy-user" type="text" placeholder="留空表示不认证" autoComplete="off" /></label>
                  <label className="field">代理密码<input id="f-proxy-password" type="password" placeholder="留空保留已保存密码" autoComplete="new-password" /></label>
                  <div className="field span2" id="proxy-secret-state"></div>
                </div>
                <label className="field span2">多级跳板链<textarea id="f-jumps" rows="3" placeholder={'公网跳板\n内网跳板'}></textarea></label>
                <details className="ssh-inline-help span2">
                  <summary>代理与跳板填写说明</summary>
                  <p>代理只用于第一跳，不读取 eNest 的 HTTP 代理设置。HTTP CONNECT 使用 Basic 认证；SOCKS5 可免认证或使用用户名和密码。密码仅保存在凭据库。</p>
                  <p>跳板链按连接顺序填写，每行一个已有连接名称，最多 8 层。填写后优先于单级跳板，各跳板沿用自己的认证方式。</p>
                </details>
                <div className="field span2">
                  <span className="field-lbl">单级跳板机</span>
                  <button type="button" className="cs-trigger" id="f-jump-profile" data-value="" aria-haspopup="listbox" aria-expanded="false">
                    <span className="cs-label">不使用跳板</span>
                    <span className="cs-caret">▾</span>
                  </button>
                </div>
                <label className="field">跳板主机
                  <input id="f-jump-host" type="text" placeholder="如 jump.example.com" />
                </label>
                <label className="field">跳板端口
                  <input id="f-jump-port" type="number" defaultValue="22" min="1" max="65535" />
                </label>
                <label className="field">跳板用户
                  <input id="f-jump-user" type="text" placeholder="默认同连接用户" />
                </label>
                <label className="field">跳板认证
                  <select id="f-jump-auth" aria-label="跳板认证方式">
                    <option value="password">密码</option>
                    <option value="key">私钥</option>
                    <option value="agent">SSH Agent</option>
                    <option value="keyboard-interactive">交互认证 / 双因素</option>
                  </select>
                </label>
                <div className="field span2" id="f-jump-keypath-wrap">
                  <span className="field-lbl">跳板私钥文件</span>
                  <div className="input-row">
                    <input id="f-jump-keypath" type="text" readOnly placeholder="通过宿主选择文件并授权" />
                    <button type="button" className="btn sm" id="btn-jump-key-browse" title="从电脑选择跳板私钥文件">选择文件</button>
                  </div>
                </div>
              </div>
            </details>
          </div>
          <div className="modal-foot">
            <button className="btn ghost" id="btn-form-test">测试连接</button>
            <div className="host-status" id="form-test-status" role="status"></div>
            <button className="btn ghost" id="btn-form-dismiss">取消</button>
            <button className="btn primary" id="btn-form-save">保存</button>
          </div>
        </div>
      </div>

      <div className="modal-root" id="confirm-root">
        <div className="modal small">
          <div className="modal-head">
            <h2 id="confirm-title">确认</h2>
          </div>
          <div className="modal-body">
            <div id="confirm-body" className="confirm-body"></div>
          </div>
          <div className="modal-foot">
            <button className="btn ghost" id="confirm-cancel">取消</button>
            <button className="btn primary" id="confirm-ok">确定</button>
          </div>
        </div>
      </div>

      <div className="modal-root" id="prompt-root" role="dialog" aria-modal="true" aria-labelledby="prompt-title">
        <div className="modal small">
          <div className="modal-head">
            <h2 id="prompt-title">输入</h2>
          </div>
          <div className="modal-body">
            <input id="prompt-input" type="text" aria-label="输入" />
            <div className="prompt-note" id="prompt-note" aria-live="polite"></div>
          </div>
          <div className="modal-foot">
            <button className="btn ghost" id="prompt-cancel">取消</button>
            <button className="btn primary" id="prompt-ok">确定</button>
          </div>
        </div>
      </div>
    </>
  )
}

// 首次渲染和同步初始化失败时，通知宿主结束等待工作台就绪。
export class App extends Component {
  state = { message: '' }

  static getDerivedStateFromError(error) {
    return { message: pluginErrorMessage(error, 'SSH 工作台加载失败，请重新打开插件。') }
  }

  componentDidCatch(error) {
    failSshStartup(error)
  }

  render() {
    if (this.state.message) return <div className="pk-empty-state" role="alert">{this.state.message}</div>
    return <Workbench />
  }
}

function Workbench() {
  /* 静态骨架就位后按原 script 执行顺序引导业务引擎（模块 import 去重，只会运行一次）。
     app.js 的 boot 依赖以上静态节点；workbench.js 等 ssh-workbench-ready 后自举。 */
  useEffect(() => {
    const kit = PluginKit.create({ title: 'SSH', height: 420 })
    let alive = true
    void (async () => {
      await import('@ssh/js/tips-global.js')
      await import('@ssh/js/api.js')
      await import('@ssh/js/dict.js')
      await import('@ssh/js/store.js')
      await import('@ssh/js/commandCompletion.js')
      await import('@ssh/js/sshCompletion.js')
      if (!alive) return
      await import('@ssh/js/term.js')
      await import('@ssh/js/app.js')
      await import('@ssh/js/workbench.js')
    })().catch(error => { if (alive) failSshStartup(error) })
    return () => { alive = false; kit.destroy() }
  }, [])

  return <div className="ssh-workbench-surface"><AppSkeleton /></div>
}
