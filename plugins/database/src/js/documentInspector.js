import { showLoading } from '@db/loading.js'
/**
 * documentInspector.js — 单元格值查看器：把 JSON / 结构化字符串解析成可展开的树。
 * 完整窗口使用非阻断侧滑面，Quick 继续使用紧凑模态框；支持按路径复制和发送当前节点到助手。
 */
import { svgIcon } from './icons.js'
import { clipboardWrite } from './api.js'
import { openAdaptivePanel } from './sideSheet.js'
import { openAssistantWithContext } from './ai/launcher.mjs'

export function structuredValue(value) {
  if (value && typeof value === 'object') return value
  if (typeof value === 'string' && /^[\[{]/.test(value.trim())) {
    try {
      return JSON.parse(value, (_key, item, context) => (
        typeof item === 'number' && !Number.isSafeInteger(item) && Number.isInteger(item) && context?.source
          ? { $numberLong: context.source }
          : item
      ))
    } catch { /* plain cell */ }
  }
  return null
}

function jsonReplacer(_key, item) {
  return typeof item === 'bigint' ? item.toString() : item
}

function valueSource(value) {
  if (typeof value === 'string') return value
  if (value === undefined) return 'NULL'
  try { return JSON.stringify(value, jsonReplacer, 2) ?? String(value) } catch { return String(value) }
}

function childPath(parent, key, arrayParent) {
  if (arrayParent) return `${parent}[${key}]`
  const text = String(key)
  return /^[A-Za-z_$][\w$]*$/.test(text)
    ? `${parent}.${text}`
    : `${parent}[${JSON.stringify(text)}]`
}

function inspectorContext(options = {}) {
  const context = options.context && typeof options.context === 'object' ? options.context : options
  return {
    connectionId: context.connectionId || '',
    taskId: context.taskId || '',
    editorId: context.editorId || '',
    resultId: context.resultId || '',
    column: context.column || '',
    row: context.row,
    columns: context.columns || [],
    sql: context.sql || ''
  }
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[character])
}

/** Lazy child rendering keeps large documents navigable without expanding the full tree. */
export function openValueInspector(value, title = '单元格详情', options = {}) {
  const parsed = structuredValue(value)
  const display = parsed ?? value
  const source = valueSource(value)
  const context = inspectorContext(options)
  const panel = openAdaptivePanel({
    title,
    className: 'wb-document-inspector db-value-sheet',
    content: `<div class="wb-document-actions" role="toolbar" aria-label="内容操作">
      <div class="db-segmented" role="group" aria-label="显示方式">
        <button type="button" class="btn sm is-active" data-tree aria-pressed="true">树形</button>
        <button type="button" class="btn sm" data-source aria-pressed="false">原始内容</button>
      </div>
      <span class="spacer"></span>
      <span class="muted" data-copy-status role="status" aria-live="polite"></span>
      <button type="button" class="btn sm" data-copy-path title="复制当前节点的 JSON 路径"><code data-current-path>$</code></button>
      <button type="button" class="btn sm icon" data-copy title="复制当前节点的内容" aria-label="复制当前节点的内容">${svgIcon('copy')}</button>
      <button type="button" class="btn sm" data-ai-compose title="把当前节点加入助手草稿">加入草稿</button>
      <button type="button" class="btn sm primary" data-ai-send title="把当前节点发送给助手">问助手</button>
    </div>
    <div class="db-value-selection" data-selection-summary aria-live="polite"></div>
    <div class="wb-document-tree" role="tree" aria-label="${escapeHtml(title)}"></div>
    <pre class="wb-document-source" hidden></pre>`
  })
  const root = panel.body.querySelector('.wb-document-tree')
  const raw = panel.body.querySelector('.wb-document-source')
  const treeButton = panel.body.querySelector('[data-tree]')
  const sourceButton = panel.body.querySelector('[data-source]')
  const currentPath = panel.body.querySelector('[data-current-path]')
  const selectionSummary = panel.body.querySelector('[data-selection-summary]')
  const status = panel.body.querySelector('[data-copy-status]')
  const nodeValues = new Map()
  let selectedPath = '$'
  let selectedValue = display
  raw.textContent = source ?? 'NULL'

  const selectNode = (path, item, label, type) => {
    selectedPath = path
    selectedValue = item
    currentPath.textContent = path
    selectionSummary.textContent = `${label} · ${type}`
    root.querySelectorAll('.is-selected').forEach((element) => element.classList.remove('is-selected'))
    root.querySelector(`[data-json-path="${CSS.escape(path)}"]`)?.classList.add('is-selected')
    status.textContent = ''
  }
  nodeValues.set('$', { value: display, label: 'root', type: Array.isArray(display) ? 'array' : display === null ? 'null' : typeof display })

  const append = (parent, key, item, depth = 0, path = '$', arrayParent = false) => {
    const complex = item !== null && typeof item === 'object'
    const node = document.createElement(complex ? 'details' : 'div')
    node.className = 'wb-json-node'
    node.dataset.jsonPath = path
    node.setAttribute('role', 'treeitem')
    const label = document.createElement(complex ? 'summary' : 'span')
    label.className = 'wb-json-line'
    const name = document.createElement('span')
    name.className = 'wb-json-key'
    name.textContent = key
    if (!complex) {
      label.tabIndex = 0
      label.setAttribute('role', 'button')
      label.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return
        event.preventDefault()
        selectNode(path, item, key, typeText)
      })
    }
    label.append(name)
    const typeText = item === null ? 'null' : Array.isArray(item) ? `array · ${item.length}` : complex ? `object · ${Object.keys(item).length}` : typeof item
    const type = document.createElement('small')
    type.textContent = typeText
    label.append(type)
    if (!complex) {
      const scalar = document.createElement('span')
      scalar.className = `wb-json-value is-${item === null ? 'null' : typeof item}`
      scalar.textContent = item === null || item === undefined ? 'null' : String(item)
      label.append(scalar)
    }
    node.append(label)
    parent.append(node)
    nodeValues.set(path, { value: item, label: key, type: typeText })
    label.addEventListener('click', () => selectNode(path, item, key, typeText))
    if (complex) {
      let loaded = false
      node.addEventListener('toggle', () => {
        if (!node.open || loaded) return
        loaded = true
        const children = document.createElement('div')
        children.className = 'wb-json-children'
        children.setAttribute('role', 'group')
        node.append(children)
        const entries = Array.isArray(item) ? item.map((child, index) => [String(index), child]) : Object.entries(item)
        let offset = 0
        const more = document.createElement('button')
        more.type = 'button'
        more.className = 'btn sm'
        const batch = () => {
          more.remove()
          for (const [childKey, child] of entries.slice(offset, offset + 100)) {
            append(children, childKey, child, depth + 1, childPath(path, childKey, Array.isArray(item)), Array.isArray(item))
          }
          offset += 100
          if (offset < entries.length) {
            more.textContent = `继续加载 ${Math.min(100, entries.length - offset)} 项`
            children.append(more)
          }
        }
        more.addEventListener('click', batch)
        batch()
      })
      if (depth === 0) node.open = true
    }
  }
  append(root, 'root', display, 0, '$', false)
  selectNode('$', display, 'root', nodeValues.get('$').type)

  const setMode = (treeMode) => {
    root.hidden = !treeMode
    raw.hidden = treeMode
    treeButton.classList.toggle('is-active', treeMode)
    treeButton.setAttribute('aria-pressed', String(treeMode))
    sourceButton.classList.toggle('is-active', !treeMode)
    sourceButton.setAttribute('aria-pressed', String(!treeMode))
  }
  treeButton.onclick = () => setMode(true)
  sourceButton.onclick = () => setMode(false)
  panel.body.querySelector('[data-copy-path]').onclick = async () => {
    const copied = await clipboardWrite(selectedPath)
    status.textContent = copied === false ? '复制失败' : '已复制路径'
  }
  panel.body.querySelector('[data-copy]').onclick = async () => {
    const copied = await clipboardWrite(valueSource(selectedValue))
    status.textContent = copied === false ? '复制失败' : '已复制内容'
  }
  const sendToAssistant = async (mode) => {
    if (!context.connectionId) {
      status.textContent = '当前内容没有来源连接'
      return
    }
    showLoading(status, mode === 'send' ? '正在发送…' : '正在加入草稿…')
    try {
      const result = await openAssistantWithContext({
        kind: 'cell',
        connectionId: context.connectionId,
        taskId: context.taskId,
        editorId: context.editorId,
        resultId: context.resultId,
        prompt: mode === 'send'
          ? `请分析字段 ${title} 中路径 ${selectedPath} 的值及其可能含义。`
          : '',
        payload: {
          column: context.column || title,
          title,
          path: selectedPath,
          value: selectedValue,
          row: context.row,
          columns: context.columns,
          sql: context.sql
        }
      }, { mode })
      if (result?.ok === false || result?.cancelled) {
        status.textContent = result?.message || '已取消发送'
      } else if (result?.inserted === false && !result?.contexts) {
        status.textContent = result?.deferred ? '助手正在切换会话，请稍后重试' : '上下文未加入助手'
      } else {
        panel.close()
      }
    } catch (error) {
      status.textContent = error?.message || String(error)
    }
  }
  panel.body.querySelector('[data-ai-compose]').onclick = () => sendToAssistant('compose')
  panel.body.querySelector('[data-ai-send]').onclick = () => sendToAssistant('send')
  return panel
}
