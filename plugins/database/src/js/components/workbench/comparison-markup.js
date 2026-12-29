/** Pure workbench markup. No DOM, events, storage or asynchronous work. */
import { escapeHtml as esc } from '@enest/plugin-kit/workbench'
import { svgIcon } from '@db/icons.js'
import { COMPARE_STATUS_LABEL } from '../../constants.js'
import { textValue } from './shared.js'

export function comparisonSessionOptionsMarkup(sessions, activeSessionId) {
  return sessions.map((session) => `<option value="${esc(session.id)}" ${session.id === activeSessionId ? 'selected' : ''}>${esc(session.connectionName)} / ${esc(session.name || '控制台')}${session.database ? ` / ${esc(session.database)}` : ''}${session.transactionActive ? ' · 事务进行中' : ''}</option>`).join('')
}

export function comparisonMarkup({ options, sql, hasSessions }) {
  return `<div class="wb-page-title"><h1>数据与结构比较</h1></div><div class="wb-compare-controls"><label>比较内容<select data-kind><option value="data">数据</option><option value="structure">结构</option></select></label><label data-data-only>对齐键列<input data-keys placeholder="id 或 id,region"></label><label data-data-only>每侧行数上限<input data-limit type="number" value="1000" min="1" max="10000"></label><button class="btn icon" data-swap title="交换左右" aria-label="交换左右">${svgIcon('swap')}</button><button class="btn primary" data-compare ${!hasSessions ? 'disabled' : ''}>开始比较</button><button class="btn" data-cancel-compare hidden>取消比较</button></div>${hasSessions ? '' : '<p class="muted" role="status">请先连接至少一个数据源。</p>'}<details class="wb-compare-advanced" data-data-only><summary>列映射与比较规则</summary><p class="muted">留空时按同名列比较；填写后仅比较映射的列。对齐键使用左侧列名。两侧分别读取，不是同一时刻的事务快照。</p><label>默认规则<select data-default-rule><option value="strict">严格类型</option><option value="text">文本</option><option value="numeric">数值</option><option value="json">JSON 结构</option></select></label><div data-mappings></div><button class="btn" data-add-mapping>添加列映射</button></details><div class="wb-compare-inputs">${['left', 'right'].map((side) => `<section><label>${side === 'left' ? '左侧来源' : '右侧来源'}<select data-side="${side}">${options}</select></label><textarea data-query="${side}" rows="4" spellcheck="false" placeholder="输入只读 SQL" aria-label="${side === 'left' ? '左' : '右'}侧查询或表名">${esc(sql)}</textarea></section>`).join('')}</div><div class="wb-compare-summary" role="status" aria-live="polite"></div><div class="wb-compare-actions" hidden><label><input type="checkbox" data-diff-only> 仅看差异</label><button class="btn icon" data-prev title="上一个差异" aria-label="上一个差异">${svgIcon('chevronUp')}</button><button class="btn icon" data-next title="下一个差异" aria-label="下一个差异">${svgIcon('chevronDown')}</button><span class="wb-compare-selection" data-selection-status aria-live="polite"></span><span class="spacer"></span><button class="btn" data-export>导出比较结果</button><button class="btn" data-ask-ai disabled>发送当前差异</button></div><div class="wb-compare-results"></div>`
}

export function comparisonMappingsMarkup(mappings) {
  return mappings.map((mapping, index) => `<div class="wb-mapping-row"><input data-mapping="${index}" data-prop="left" aria-label="左侧列名" placeholder="左侧列名" value="${esc(mapping.left)}"><span>→</span><input data-mapping="${index}" data-prop="right" aria-label="右侧列名" placeholder="右侧列名" value="${esc(mapping.right)}"><select data-mapping="${index}" data-prop="rule" aria-label="比较规则">${Object.entries({ '': '默认规则', strict: '严格类型', text: '文本', numeric: '数值', json: 'JSON 结构' }).map(([id, label]) => `<option value="${id}" ${mapping.rule === id ? 'selected' : ''}>${label}</option>`).join('')}</select><button class="btn" data-remove-mapping="${index}" aria-label="移除映射">×</button></div>`).join('')
}

export function comparisonStructureFields(row) {
  const left = row.left && typeof row.left === 'object' ? row.left : {}
  const right = row.right && typeof row.right === 'object' ? row.right : {}
  const own = (value, field) => Object.hasOwn(value, field) ? value[field] : undefined
  return [...new Set([...Object.keys(left), ...Object.keys(right)])].sort((a, b) => a.localeCompare(b)).map((field) => ({
    field,
    left: own(left, field),
    right: own(right, field),
    changed: JSON.stringify(own(left, field)) !== JSON.stringify(own(right, field))
  }))
}

export function comparisonSideMarkup({ side, columnPairs = [], kind, rows, selectedIndex = -1 }) {
  const label = side === 'left' ? '左侧比较结果' : '右侧比较结果'
  const columnMarkup = kind === 'data'
    ? columnPairs.map((column) => `<th scope="col">${esc(side === 'left' ? column.leftName : column.rightName)}</th>`).join('')
    : '<th scope="col">字段</th>'
  const body = rows.map((row) => {
    const index = row.__index
    const selected = index === selectedIndex
    const cells = kind === 'data'
      ? columnPairs.map((column, position) => {
          const sourceIndex = side === 'left' ? column.leftIndex : column.rightIndex
          const value = row[side]?.[sourceIndex]
          const changed = row.differentColumns?.includes(column.leftName) || (!row.differentColumns && row.status === 'different')
          return `<td class="${changed ? 'wb-diff-cell' : ''}" data-diff-field="${changed ? 'true' : 'false'}" data-column-index="${position}" data-source-index="${sourceIndex}">${changed ? '<span class="wb-diff-mark" aria-label="字段不同">≠</span>' : ''}<span class="wb-diff-value">${esc(textValue(value))}</span></td>`
        }).join('')
      : comparisonStructureFields(row).map((property) => {
          const value = side === 'left' ? property.left : property.right
          return `<div class="wb-diff-property" data-field-different="${property.changed ? 'true' : 'false'}"><span class="wb-diff-property-name">${property.changed ? '<span class="wb-diff-mark" aria-label="字段不同">≠</span>' : ''}${esc(property.field)}</span><code class="wb-diff-property-value">${esc(value === undefined ? '—' : textValue(value))}</code></div>`
        }).join('')
    return `<tr data-diff-row="${index}" data-diff-key="${esc(row.key)}" data-status="${row.status}" aria-selected="${selected ? 'true' : 'false'}" tabindex="${selected ? '0' : '-1'}" class="${selected ? 'diff-current' : ''}"><td class="wb-diff-status" data-status="${row.status}"><span class="wb-diff-status-symbol" aria-hidden="true">${{ equal: '=', different: '≠', 'left-only': '←', 'right-only': '→', ambiguous: '!' }[row.status]}</span>${COMPARE_STATUS_LABEL[row.status]}</td>${cells}</tr>`
  }).join('')
  const empty = rows.length ? '' : `<tr><td colspan="${kind === 'data' ? columnPairs.length + 1 : 2}"><div class="pk-empty-state is-compact"><span>没有可比较的行</span></div></td></tr>`
  return `<section class="wb-diff-pane" data-pane="${side}" aria-label="${label}"><div class="wb-diff-scroll"><table class="wb-table" role="grid" aria-label="${label}"><thead><tr><th scope="col">差异</th>${columnMarkup}</tr></thead><tbody>${body || empty}</tbody></table></div></section>`
}
