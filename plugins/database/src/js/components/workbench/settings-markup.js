/** Pure HTML builders. Callers provide display data; storage, events and async work stay in controllers. */
import { escapeHtml as esc } from '@enest/plugin-kit/workbench'
import { svgIcon } from '@db/icons.js'
import { DATABASE_SETTINGS_SECTIONS, SHORTCUT_GROUPS } from '../../constants.js'
import { helpDisclosure } from '../../helpDisclosure.js'

export function settingsMarkup({ ui, appearance = {} }) {
  return `<div class="wb-prefs-stack">
    <header class="db-settings-header">
      <h1>数据库设置</h1>
      <nav class="db-settings-tabs" role="tablist" aria-label="设置分区" data-settings-tabs>${DATABASE_SETTINGS_SECTIONS.map(([id, title]) => `<button type="button" role="tab" data-settings-tab="${id}" aria-selected="false" title="${title}">${title}</button>`).join('')}</nav>
      <button type="button" class="btn icon" data-back title="返回查询" aria-label="返回查询">${svgIcon('back')}</button>
    </header>
      <section class="wb-settings-section wb-prefs-card" id="settings-appearance">
        <header class="wb-prefs-cardhead"><h2>外观</h2></header>
        <div class="db-appearance-follow"><span class="db-appearance-swatch" aria-hidden="true"></span><div><strong>跟随 eNest</strong><p>浅色、深色和强调色由 eNest 统一管理。数据库插件不再单独保存纸面主题，玻璃、动效和对比度也会跟随宿主与系统偏好。</p></div><span class="db-appearance-badge">当前生效</span></div>
        <div class="wb-prefs-row"><span>当前宿主外观</span><div class="db-appearance-statuses"><span>${esc(appearance.mode || '浅色')}</span><span>${esc(appearance.accent || '宿主强调色')}</span><span>${esc(appearance.motion || '正常动态')}</span><span>${esc(appearance.transparency || '明显玻璃')}</span><span>${esc(appearance.contrast || '标准对比')}</span></div></div>
        <div class="wb-prefs-row"><span>显示底部状态栏</span><label class="wb-setting-check"><input type="checkbox" data-pref="statusBarVisible" ${ui.statusBarVisible !== false ? 'checked' : ''}> 连接、事务、运行状态与返回上限</label></div>
      </section>
      <section class="wb-settings-section wb-prefs-card" id="settings-editor">
        <header class="wb-prefs-cardhead"><h2>编辑器与查询</h2></header>
        <div class="wb-prefs-row"><label for="db-setting-max-rows">工作台最大返回行数</label><input class="db-prefs-control" id="db-setting-max-rows" type="number" min="200" max="10000" step="200" data-pref="maxRows" value="${ui.maxRows || 1000}"></div>
        <div class="wb-prefs-row"><label for="db-setting-editor-size">编辑器字号</label><input class="db-prefs-control" id="db-setting-editor-size" type="number" min="11" max="24" data-pref="editorFontSize" value="${ui.editorFontSize || 13}"></div>
        <div class="wb-prefs-row"><span>资源中心自动刷新</span><label class="wb-setting-check"><input type="checkbox" data-pref="resourceAutoRefresh" ${ui.resourceAutoRefresh ? 'checked' : ''}> 可见时每 5 秒刷新</label></div>
      </section>
      <section class="wb-settings-section wb-prefs-card" id="settings-layout">
        <header class="wb-prefs-cardhead"><h2>布局与数据</h2></header>
        <div class="wb-prefs-row"><span>工作台布局</span><div><button type="button" class="btn" data-reset-layout>重置侧栏与工具窗口</button></div></div>
        <div class="wb-prefs-row"><span>查询历史</span><div><button type="button" class="btn" data-clear-history>清空本插件历史</button></div></div>
      </section>
      <section class="wb-settings-section wb-prefs-card" id="settings-drivers">
        <header class="wb-prefs-cardhead"><h2>数据库驱动</h2><button type="button" class="btn" data-driver-market>驱动市场</button></header>
        <div data-driver-settings-list></div>
      </section>
      <section class="wb-settings-section wb-shortcuts" id="settings-shortcuts">
        <div class="wb-prefs-card">
          <header class="wb-prefs-cardhead"><h2>快捷键</h2><button type="button" class="btn" data-reset-keys>恢复全部默认</button></header>
          <div class="db-shortcut-filters"><input type="search" class="wb-search" data-shortcut-search aria-label="搜索快捷键" placeholder="搜索命令、按键或作用域"><select data-shortcut-group aria-label="快捷键分组"><option value="">全部分组</option>${SHORTCUT_GROUPS.map(group => `<option>${group}</option>`).join('')}</select></div>
          ${helpDisclosure('录制说明', '聚焦快捷键后按下组合键。Backspace 停用，Escape 退出录制。Mod 在 macOS 为 Command，在 Windows/Linux 为 Ctrl。普通输入框保留系统编辑快捷键。')}
          <p class="db-shortcut-status" data-shortcut-status role="status" aria-live="polite"></p>
        </div>
        <div class="wb-prefs-stack" data-shortcut-list></div>
      </section>
      <section class="wb-settings-section wb-prefs-stack" id="settings-ai" data-ai-settings><div class="wb-prefs-card"><header class="wb-prefs-cardhead"><h2>AI 助手</h2></header></div></section>
      <section class="wb-settings-section wb-prefs-stack" id="settings-completion" data-completion-settings><div class="wb-prefs-card"><header class="wb-prefs-cardhead"><h2>SQL 补全</h2></header></div></section>
  </div>`
}

export function aiSettingsMarkup({ providers, confirmWrites }) {
  return `
      <div class="wb-prefs-card">
        <header class="wb-prefs-cardhead"><h2>AI 助手 · 模型供应商</h2><button type="button" class="btn" data-ai-add>添加供应商</button></header>
        ${providers.length ? `<ul class="db-provider-list" data-ai-provider-list>
        ${providers.map((provider) => `
          <li class="db-provider-row" data-ai-provider="${esc(provider.id)}">
            <div class="db-provider-copy"><strong>${esc(provider.name)}</strong>${provider.isDefault ? ' <span class="db-provider-default">默认</span>' : ''}<small class="muted">${esc(provider.model)} · ${esc(provider.displayBaseUrl)}${provider.secretRef ? ' · 已存密钥' : ' · 无密钥'}</small></div>
            <div class="db-provider-actions">
              ${provider.isDefault ? '' : `<button type="button" class="btn ghost" data-ai-default="${esc(provider.id)}">设为默认</button>`}
              <button type="button" class="btn ghost icon" data-ai-edit="${esc(provider.id)}" title="编辑" aria-label="编辑">${svgIcon('edit')}</button>
              <button type="button" class="btn ghost icon" data-ai-remove="${esc(provider.id)}" title="删除" aria-label="删除">${svgIcon('trash')}</button>
            </div>
          </li>`).join('')}
        </ul>` : '<p class="db-settings-empty">尚未添加可供助手使用的模型供应商。</p>'}
      </div>
      <section class="wb-prefs-card">
        <header class="wb-prefs-cardhead"><h3>助手行为</h3></header>
        <div class="wb-prefs-row"><span>写操作需确认</span><label class="wb-setting-check"><input type="checkbox" data-ai-confirm-writes ${confirmWrites ? 'checked' : ''}> AI 执行 INSERT/UPDATE/DELETE 等写操作前弹出确认卡</label></div>
      </section>
    `
}

export function providerFormMarkup(provider) {
  return `<div class="db-provider-fields">
          <label class="wb-prefs-row"><span>名称</span><input data-k="name" value="${esc(provider.name || '')}"></label>
          <label class="wb-prefs-row"><span>服务地址 Base URL</span><input data-k="baseUrl" inputmode="url" value="${esc(provider.baseUrl || '')}"></label>
          <div class="wb-prefs-row"><label for="db-provider-model">模型</label><div class="db-provider-model"><input id="db-provider-model" data-k="model" value="${esc(provider.model || '')}"><button type="button" class="btn" data-act="fetch-models">拉取模型列表</button></div></div>
          <label class="wb-prefs-row"><span>API Key</span><input data-k="secret" type="password" autocomplete="new-password"${provider.secretRef ? ' placeholder="已保存，留空保留"' : ''}></label>
          <div class="wb-prefs-row"><span>默认供应商</span><label class="wb-setting-check"><input data-k="isDefault" type="checkbox" ${provider.isDefault !== false ? 'checked' : ''}> 设为默认供应商</label></div>
        </div>${helpDisclosure('供应商接入说明', '接口需兼容 OpenAI Chat Completions。服务地址缺少协议或版本路径时默认补全 HTTPS 和 /v1。API Key 仅存本机凭据库，由宿主注入鉴权；联网需授权 net.fetch。')}<p class="hint" data-el="ai-hint" role="status"></p><div class="db-provider-footer"><button type="button" class="btn" data-act="cancel">取消</button><button type="button" class="btn primary" data-act="save">保存</button></div>`
}

export function modelOptionsMarkup(models) {
  return models.map((m) => `<option value="${esc(m)}"></option>`).join('')
}
