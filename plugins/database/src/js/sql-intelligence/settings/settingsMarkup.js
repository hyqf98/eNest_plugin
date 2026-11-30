import { DEFAULT_CONFIG } from '@db/sql-intelligence/configuration/index.js'
import { esc, field, select } from './formMarkup.js'
import { helpDisclosure } from '@db/helpDisclosure.js'

export function settingsMarkup(draft, { initialIssue, canClearUsage, hasLists }) {
  return `
    <section class="wb-prefs-card sql-settings-overview">
      <header class="wb-prefs-cardhead"><h2>SQL 补全</h2><button type="button" class="btn primary" data-save-completion>保存补全设置</button></header>
      ${helpDisclosure('补全说明', '修改保留为草稿，保存后在查询编辑器中生效。试验区使用当前草稿，不保存也不执行 SQL。星号只在接受候选后展开，COUNT(*) 不展开；点号后的字段提示不受最少字符数限制。')}
      <p class="sql-save-state" data-save-state data-error="${!!initialIssue}" role="status" aria-live="polite">${esc(initialIssue)}</p>
    </section>
    ${behaviorSection(draft, canClearUsage)}
    ${diagnosticsSection(draft)}
    ${hasLists ? extrasSection() : ''}
    ${playgroundSection()}
    ${metadataSection(draft)}
    ${advancedSection(draft)}
  `
}

function extrasSection() {
  return `
    <details class="sql-extras" data-sql-disclosure="extras">
      <summary class="wb-prefs-card sql-group-summary">字段组、查询模板、函数、枚举与局部规则</summary>
      <div class="wb-prefs-stack sql-extras-stack">
        ${helpDisclosure('扩展配置说明', '函数和枚举只用于补全，不在数据库中创建对象。接受函数候选后，按 Tab 填写参数。局部规则按全局、方言、连接、数据库或 Schema、表依次覆盖；同层后列的规则优先。取消勾选可恢复继承，表级规则仅在 SQL 明确指向单一表时应用。')}
        <section class="wb-prefs-card sql-config-section" data-column-sets></section>
        <section class="wb-prefs-card sql-config-section" data-query-templates></section>
        <section class="wb-prefs-card sql-config-section" data-custom-functions></section>
        <section class="wb-prefs-card sql-config-section" data-static-enums></section>
        <section class="wb-prefs-card sql-config-section" data-scoped-profiles></section>
      </div>
    </details>
  `
}

/** 试验区是调试工具，默认收起，避免挡在日常设置之前。 */
function playgroundSection() {
  return `
    <details class="wb-prefs-card sql-config-section" data-sql-disclosure="playground">
      <summary class="sql-group-summary">补全试验区</summary>
      <div class="sql-disclosure-body" data-completion-playground></div>
    </details>
  `
}

function behaviorSection(draft, canClearUsage) {
  const behavior = { ...DEFAULT_CONFIG.behavior, ...draft.behavior }
  const ranking = { ...DEFAULT_CONFIG.ranking, ...draft.ranking }
  return `
    <section class="wb-prefs-card sql-config-section">
      <header class="wb-prefs-cardhead"><h3>补全行为</h3>${canClearUsage ? '<button type="button" class="btn" data-clear-completion-usage>清除补全学习记录</button>' : ''}</header>
      <div class="sql-check-grid">
        ${field('输入时自动提示', 'behavior.automatic', behavior.automatic, 'checkbox')}
        ${field('Enter 接受候选', 'behavior.acceptOnEnter', behavior.acceptOnEnter, 'checkbox')}
        ${field('Tab 接受候选', 'behavior.acceptOnTab', behavior.acceptOnTab, 'checkbox')}
        ${field('表名补全附加别名', 'behavior.autoAlias', behavior.autoAlias, 'checkbox')}
        ${field('按使用频率排序', 'behavior.learnUsage', behavior.learnUsage, 'checkbox')}
        ${field('搜索字段备注', 'behavior.commentSearch', behavior.commentSearch, 'checkbox')}
      </div>
      <div class="sql-config-rows">
        ${field('提示延迟（毫秒）', 'behavior.delayMs', behavior.delayMs, 'number', 'min="0" max="2000" step="10"')}
        ${field('最少输入字符', 'behavior.minPrefixLength', behavior.minPrefixLength, 'number', 'min="0" max="8"')}
        ${select('关键词大小写', 'behavior.keywordCase', behavior.keywordCase, [['upper', '大写'], ['lower', '小写'], ['preserve', '保持原样']])}
        ${select('星号展开', 'behavior.starExpansion', behavior.starExpansion, [['suggest', '显示展开建议'], ['off', '关闭展开建议']])}
        ${field('最多候选数', 'behavior.maxItems', behavior.maxItems, 'number', 'min="10" max="500"')}
        ${field('使用频率权重', 'ranking.usageWeight', ranking.usageWeight, 'number', 'min="0" max="20"')}
      </div>
    </section>
  `
}

function diagnosticsSection(draft) {
  const diagnostics = { ...DEFAULT_CONFIG.diagnostics, ...draft.diagnostics }
  return `
    <section class="wb-prefs-card sql-config-section">
      <header class="wb-prefs-cardhead"><h3>SQL 提醒</h3></header>
      <div class="sql-config-rows">
        ${select('SELECT *', 'diagnostics.selectStar', diagnostics.selectStar, levels())}
        ${select('重复别名', 'diagnostics.duplicateAlias', diagnostics.duplicateAlias, levels(true))}
        ${select('无法确认的字段', 'diagnostics.unknownColumn', diagnostics.unknownColumn, levels())}
        ${select('无条件 UPDATE / DELETE', 'diagnostics.unsafeMutation', diagnostics.unsafeMutation, levels())}
      </div>
    </section>
  `
}

function metadataSection(draft) {
  const metadata = { ...DEFAULT_CONFIG.metadata, ...draft.metadata }
  return `
    <details class="wb-prefs-card sql-config-section" data-sql-disclosure="metadata">
      <summary class="sql-group-summary">元数据缓存</summary>
      <div class="sql-disclosure-body">
        ${helpDisclosure('缓存范围', '只读取对象结构，不读取业务行数据。读取失败时保留可用的本地候选。')}
        <div class="sql-config-rows">
          ${field('缓存有效期（毫秒）', 'metadata.ttlMs', metadata.ttlMs, 'number', 'min="1000" max="86400000"')}
          ${field('缓存对象上限', 'metadata.maxObjects', metadata.maxObjects, 'number', 'min="10" max="10000"')}
          ${select('预取范围', 'metadata.prefetch', metadata.prefetch, [['referenced', '当前 SQL 引用的表'], ['none', '按需读取']])}
        </div>
      </div>
    </details>
  `
}

function advancedSection(draft) {
  return `
    <details class="wb-prefs-card sql-config-section" data-sql-disclosure="advanced">
      <summary class="sql-group-summary">高级配置（JSON）</summary>
      <div class="sql-disclosure-body">
        <textarea class="sql-config-json" data-completion-json rows="16" aria-label="SQL 智能提示 JSON 配置" spellcheck="false">${esc(JSON.stringify(draft, null, 2))}</textarea>
        <div class="sql-inline-actions">
          <button type="button" class="btn" data-apply-completion-json>校验并应用到草稿</button>
          <button type="button" class="btn" data-export-completion>导出配置</button>
          <button type="button" class="btn" data-import-completion>导入配置</button>
          <button type="button" class="btn" data-reset-completion>恢复默认草稿</button>
        </div>
        <input type="file" data-import-file accept="application/json,.json" hidden>
        <p class="sql-config-issues" data-json-issues role="status"></p>
        <div data-import-preview hidden></div>
      </div>
    </details>
  `
}

function levels(includeError = false) {
  return [['off', '关闭'], ['hint', '提示'], ['warning', '警告'], ...(includeError ? [['error', '错误']] : [])]
}
