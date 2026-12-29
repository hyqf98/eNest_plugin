import { showLoading } from '@db/loading.js'
import { DbHost, saveTextFile } from '../../api.js'
import { state, getConnection } from '../../store.js'
import { structureDiff } from '../../comparison.js'
import { activeWorkspaceTab, openWorkspaceTab } from '../../workspaceState.js'
import { runDatabaseTask } from '../../operationTask.js'
import { openAssistantWithContext } from '../../ai/launcher.mjs'
import { comparisonMappingsMarkup, comparisonMarkup, comparisonSessionOptionsMarkup, comparisonSideMarkup } from './comparison-markup.js'
import {
  COMPARISON_CANCEL_PATTERN as CANCEL_PATTERN,
  comparisonAssistantPayload,
  comparisonPairs,
  comparisonSelectionLabel,
  comparisonStateMarkup,
  comparisonSummary,
  comparisonVisibleRows,
  createComparisonId
} from './comparison-view-model.js'

export function openComparison(wb) {
  if (wb.mode === 'quick') return wb.openShellAnd('compare')
  wb.ctx.beforeNavigate?.()
  openWorkspaceTab({ kind: 'compare', title: '比较' }, { activate: true })
  wb.page = 'compare'
  wb.render()
  wb.navigation.close(false)
}

export function renderComparison(wb) {
  const compareTabId = activeWorkspaceTab()?.id
  const sessions = state.sessions.filter((session) => state.runtime.consoleSessionKeys.has(session.id))
  const options = comparisonSessionOptionsMarkup(
    sessions.map((session) => ({ ...session, connectionName: getConnection(session.connectionId)?.name || '连接已删除' })),
    wb.ctx.session()?.id
  )
  const sql = wb.ctx.editor().getValue()
  const root = wb.pageRoot
  root.innerHTML = comparisonMarkup({ options, sql, hasSessions: !!sessions.length })

  const query = (selector) => root.querySelector(selector)
  const resultsHost = query('.wb-compare-results')
  const summary = query('.wb-compare-summary')
  const actions = query('.wb-compare-actions')
  const compareButton = query('[data-compare]')
  const cancelButton = query('[data-cancel-compare]')
  const selectionStatus = query('[data-selection-status]')
  const prevButton = query('[data-prev]')
  const nextButton = query('[data-next]')
  const askButton = query('[data-ask-ai]')
  const exportButton = query('[data-export]')
  const diffOnly = query('[data-diff-only]')
  const mappings = []
  let result = null
  let resultKind = 'data'
  let resultConfig = null
  let selectedIndex = -1
  let stale = false
  let running = null

  const pageAlive = () => wb.pages.get(compareTabId) === root || (!compareTabId && root.isConnected)

  const renderMappings = () => {
    query('[data-mappings]').innerHTML = comparisonMappingsMarkup(mappings)
    root.querySelectorAll('[data-mapping]').forEach((control) => {
      const update = () => {
        mappings[Number(control.dataset.mapping)][control.dataset.prop] = control.value.trim()
      }
      control.addEventListener('input', update)
      control.addEventListener('change', update)
    })
    root.querySelectorAll('[data-remove-mapping]').forEach((button) => {
      button.addEventListener('click', () => {
        mappings.splice(Number(button.dataset.removeMapping), 1)
        renderMappings()
        invalidateComparison('列映射已变化')
        query('[data-add-mapping]')?.focus({ preventScroll: true })
      })
    })
  }

  query('[data-add-mapping]').addEventListener('click', () => {
    mappings.push({ left: '', right: '', rule: '' })
    renderMappings()
    invalidateComparison('列映射已变化')
    root.querySelector(`[data-mapping="${mappings.length - 1}"][data-prop="left"]`)?.focus()
  })

  const visibleRows = () => {
    return comparisonVisibleRows(result, diffOnly.checked, resultKind)
  }

  const selectedRow = () => (result && selectedIndex >= 0 ? result.rows[selectedIndex] : null)

  const scrollSelectedIntoView = () => {
    if (!result || selectedIndex < 0) return
    resultsHost.querySelectorAll('.wb-diff-scroll').forEach((pane) => {
      const row = pane.querySelector(`tr[data-diff-row="${selectedIndex}"]`)
      if (!row) return
      const paneRect = pane.getBoundingClientRect()
      const rowRect = row.getBoundingClientRect()
      const delta = rowRect.top - paneRect.top - (pane.clientHeight - rowRect.height) / 2
      pane.scrollTop = Math.max(0, pane.scrollTop + delta)
    })
  }

  const syncSelection = ({ focus = false, focusSide = 'left', scroll = false } = {}) => {
    if (!result || stale) return
    resultsHost.querySelectorAll('tr[data-diff-row]').forEach((row) => {
      const current = Number(row.dataset.diffRow) === selectedIndex
      row.classList.toggle('diff-current', current)
      row.setAttribute('aria-selected', String(current))
      row.tabIndex = current ? 0 : -1
    })
    const row = selectedRow()
    const differences = visibleRows().filter((entry) => entry.status !== 'equal')
    prevButton.disabled = differences.length === 0
    nextButton.disabled = differences.length === 0
    askButton.disabled = !row || row.status === 'equal'
    exportButton.disabled = false
    askButton.title = askButton.disabled ? '请先选择一项差异' : '只把当前选中的差异发送到助手'
    if (row) {
      selectionStatus.textContent = comparisonSelectionLabel(result, row, resultConfig, resultKind)
      selectionStatus.title = selectionStatus.textContent
    } else {
      selectionStatus.textContent = comparisonSelectionLabel(result, row, resultConfig, resultKind)
      selectionStatus.removeAttribute('title')
    }
    if (focus && selectedIndex >= 0) {
      resultsHost.querySelector(`[data-pane="${focusSide}"] tr[data-diff-row="${selectedIndex}"]`)?.focus({ preventScroll: true })
    }
    if (scroll) scrollSelectedIntoView()
  }

  const renderResults = () => {
    if (!result || stale) return
    const focusedRow = document.activeElement?.closest?.('tr[data-diff-row]')
    const focusSide = focusedRow?.closest?.('[data-pane]')?.dataset.pane || 'left'
    const rows = visibleRows()
    if (!rows.some((row) => row.__index === selectedIndex)) {
      const firstDifference = rows.find((row) => row.status !== 'equal')
      selectedIndex = (firstDifference || rows[0])?.__index ?? -1
    }
    const pairs = comparisonPairs(result, resultKind)
    resultsHost.innerHTML = comparisonSideMarkup({
      side: 'left', columnPairs: pairs, kind: resultKind, rows, selectedIndex
    }) + comparisonSideMarkup({
      side: 'right', columnPairs: pairs, kind: resultKind, rows, selectedIndex
    })
    const panes = [...resultsHost.querySelectorAll('.wb-diff-scroll')]
    let synchronizing = false
    panes.forEach((pane, index) => {
      pane.onscroll = () => {
        if (synchronizing || !panes[1 - index]) return
        synchronizing = true
        panes[1 - index].scrollTop = pane.scrollTop
        panes[1 - index].scrollLeft = pane.scrollLeft
        requestAnimationFrame(() => { synchronizing = false })
      }
    })
    syncSelection({ focus: !!focusedRow, focusSide })
  }

  const selectRow = (index, options = {}) => {
    if (!visibleRows().some((row) => row.__index === index)) return
    selectedIndex = index
    syncSelection(options)
  }

  const jump = (direction) => {
    const differences = visibleRows().filter((row) => row.status !== 'equal').map((row) => row.__index)
    if (!differences.length) {
      summary.textContent = '当前结果没有差异项。'
      return
    }
    const position = differences.indexOf(selectedIndex)
    const target = position < 0
      ? (direction > 0 ? differences[0] : differences.at(-1))
      : differences[(position + direction + differences.length) % differences.length]
    selectRow(target, { focus: true, focusSide: 'left', scroll: true })
  }

  const invalidateComparison = (reason = '比较配置已变化') => {
    if (running) {
      void cancelActive(`${reason}，正在取消旧比较…`)
      return
    }
    if (!result && !stale) return
    result = null
    resultConfig = null
    selectedIndex = -1
    stale = true
    actions.hidden = true
    summary.textContent = `${reason}，结果已过期；请重新开始比较。`
    resultsHost.innerHTML = comparisonStateMarkup('stale', '比较结果已过期', `${reason}，旧结果已隐藏。重新比较后会替换为当前配置的结果。`)
  }

  const readConfiguration = (kind) => {
    const leftSelect = query('[data-side="left"]')
    const rightSelect = query('[data-side="right"]')
    const leftSession = sessions.find((session) => session.id === leftSelect.value)
    const rightSession = sessions.find((session) => session.id === rightSelect.value)
    const leftKey = state.runtime.consoleSessionKeys.get(leftSession?.id)
    const rightKey = state.runtime.consoleSessionKeys.get(rightSession?.id)
    if (!leftKey || !rightKey) {
      const error = new Error('所选来源已断开，请重新连接后比较')
      error.focus = !leftKey ? leftSelect : rightSelect
      throw error
    }
    const leftQuery = query('[data-query="left"]')
    const rightQuery = query('[data-query="right"]')
    const leftSql = leftQuery.value.trim()
    const rightSql = rightQuery.value.trim()
    if (!leftSql || !rightSql) {
      const error = new Error('请填写左右两侧的查询或表名')
      error.focus = !leftSql ? leftQuery : rightQuery
      throw error
    }
    const base = {
      kind,
      left: { sessionId: leftSession.id, connectionId: leftSession.connectionId, sessionKey: leftKey, sql: leftSql },
      right: { sessionId: rightSession.id, connectionId: rightSession.connectionId, sessionKey: rightKey, sql: rightSql }
    }
    if (kind !== 'data') return { ...base, keyColumns: [], columnMappings: [], defaultRule: 'strict', maxRows: 1000 }
    const keyInput = query('[data-keys]')
    const keyColumns = keyInput.value.trim().split(/[,\s]+/).filter(Boolean)
    if (!keyColumns.length) {
      const error = new Error('请选择可唯一标识数据行的对齐键列')
      error.focus = keyInput
      throw error
    }
    if (new Set(keyColumns).size !== keyColumns.length) {
      const error = new Error('对齐键列不能重复')
      error.focus = keyInput
      throw error
    }
    if (mappings.some((mapping) => !mapping.left || !mapping.right)) {
      const error = new Error('请填写每行映射的左右列名')
      error.focus = root.querySelector('[data-mapping][data-prop="left"]')
      throw error
    }
    if (new Set(mappings.map((mapping) => mapping.left)).size !== mappings.length || new Set(mappings.map((mapping) => mapping.right)).size !== mappings.length) {
      const error = new Error('每一侧的列只能映射一次')
      error.focus = root.querySelector('[data-mapping][data-prop="left"]')
      throw error
    }
    return {
      ...base,
      keyColumns,
      columnMappings: mappings.map((mapping) => ({ left: mapping.left, right: mapping.right, ...(mapping.rule ? { rule: mapping.rule } : {}) })),
      defaultRule: query('[data-default-rule]').value,
      maxRows: Math.min(10000, Math.max(1, Number(query('[data-limit]').value) || 1000))
    }
  }

  const busyControls = () => [...root.querySelectorAll('[data-kind], [data-keys], [data-limit], [data-side], [data-query], [data-default-rule], [data-mapping], [data-add-mapping], [data-remove-mapping], [data-swap]')]

  const setBusy = (busy) => {
    root.setAttribute('aria-busy', String(busy))
    busyControls().forEach((control) => {
      if (busy) {
        control.dataset.compareWasDisabled = String(control.disabled)
        control.disabled = true
      } else if (control.dataset.compareWasDisabled !== undefined) {
        control.disabled = control.dataset.compareWasDisabled === 'true'
        delete control.dataset.compareWasDisabled
      }
    })
    compareButton.disabled = busy || !sessions.length
    if (busy) showLoading(compareButton, '比较中…')
    else compareButton.textContent = '开始比较'
    cancelButton.hidden = !busy
    if (busy) {
      cancelButton.disabled = false
      cancelButton.textContent = '取消比较'
    }
  }

  const cancelActive = async (message = '正在取消比较…') => {
    const current = running
    if (!current || current.cancelRequested) return
    current.cancelRequested = true
    cancelButton.disabled = true
    cancelButton.textContent = '正在取消…'
    summary.textContent = message
    try {
      const acknowledged = await DbHost.cancel({ comparisonId: current.comparisonId })
      if (running === current && acknowledged === false) {
        current.cancelRequested = false
        cancelButton.disabled = false
        cancelButton.textContent = '取消比较'
        summary.textContent = '比较已经结束，请在结果出现后重试。'
      }
    } catch (error) {
      if (running !== current) return
      current.cancelRequested = false
      cancelButton.disabled = false
      cancelButton.textContent = '取消比较'
      summary.textContent = `取消比较失败：${error.message}`
    }
  }

  const startComparison = async () => {
    if (running) return
    const kind = query('[data-kind]').value
    let config
    try {
      config = readConfiguration(kind)
    } catch (error) {
      summary.textContent = error.message
      error.focus?.focus()
      return
    }
    clearResult()
    const run = { comparisonId: createComparisonId(), kind, cancelRequested: false }
    running = run
    setBusy(true)
    summary.textContent = kind === 'data' ? '正在读取两侧并比较…' : '正在读取并比较两侧结构…'
    try {
      if (kind === 'data') {
        const task = {
          kind: 'compare',
          tabId: compareTabId,
          sessionKey: config.left.sessionKey,
          consoleIds: [config.left.sessionId, config.right.sessionId].filter((id, index, list) => list.indexOf(id) === index)
        }
        const data = await runDatabaseTask(task, () => DbHost.compare({
          comparisonId: run.comparisonId,
          left: { sessionKey: config.left.sessionKey, sql: config.left.sql },
          right: { sessionKey: config.right.sessionKey, sql: config.right.sql },
          keyColumns: config.keyColumns,
          defaultRule: config.defaultRule,
          columnMappings: config.columnMappings,
          maxRows: config.maxRows
        }))
        if (!pageAlive() || running !== run) return
        if (run.cancelRequested) throw Object.assign(new Error('comparison cancelled'), { code: 'COMPARISON_CANCELLED' })
        result = data
      } else {
        const task = {
          kind: 'compare',
          tabId: compareTabId,
          sessionKey: config.left.sessionKey,
          consoleIds: [config.left.sessionId, config.right.sessionId].filter((id, index, list) => list.indexOf(id) === index)
        }
        const data = await runDatabaseTask(task, () => DbHost.compareStructure({
          comparisonId: run.comparisonId,
          left: { sessionKey: config.left.sessionKey, table: config.left.sql },
          right: { sessionKey: config.right.sessionKey, table: config.right.sql }
        }))
        if (!pageAlive() || running !== run) return
        if (run.cancelRequested) throw Object.assign(new Error('comparison cancelled'), { code: 'COMPARISON_CANCELLED' })
        const left = data.left
        const right = data.right
        result = {
          left,
          right,
          rows: structureDiff(left, right),
          comparedAt: data.comparedAt || Date.now(),
          partial: false,
          snapshot: data.snapshot || 'independent-query-snapshots'
        }
      }
      if (!pageAlive() || running !== run) return
      resultKind = kind
      resultConfig = config
      stale = false
      selectedIndex = -1
      summary.textContent = comparisonSummary(result, kind)
      actions.hidden = false
      renderResults()
    } catch (error) {
      if (!pageAlive() || running !== run) return
      const cancelled = run.cancelRequested || error?.code === 'COMPARISON_CANCELLED' || CANCEL_PATTERN.test(error?.message || '')
      result = null
      resultConfig = null
      selectedIndex = -1
      stale = false
      actions.hidden = true
      summary.textContent = cancelled
        ? '比较已取消，未保留部分结果。'
        : `比较失败：${error?.message || String(error)}`
      resultsHost.innerHTML = cancelled
        ? comparisonStateMarkup('cancelled', '比较已取消', kind === 'data' ? '已停止两侧隔离查询，未保留部分结果。' : '已停止两侧结构读取，未保留部分结果。')
        : comparisonStateMarkup('error', '比较失败', error?.message || '请检查来源与比较配置后重试。')
    } finally {
      if (running === run) {
        const cancelHadFocus = document.activeElement === cancelButton
        running = null
        setBusy(false)
        if (cancelHadFocus && root.isConnected) compareButton.focus({ preventScroll: true })
      }
    }
  }

  const clearResult = () => {
    result = null
    resultConfig = null
    selectedIndex = -1
    stale = false
    actions.hidden = true
    resultsHost.replaceChildren()
  }

  query('[data-kind]').addEventListener('change', (event) => {
    const kind = event.target.value
    root.querySelectorAll('[data-data-only]').forEach((element) => { element.hidden = kind !== 'data' })
    root.querySelectorAll('[data-query]').forEach((input) => {
      input.placeholder = kind === 'data' ? '输入只读 SQL' : '表名'
      input.value = ''
    })
  })
  query('[data-swap]').addEventListener('click', () => {
    for (const attr of ['data-side', 'data-query']) {
      const left = query(`[${attr}="left"]`)
      const right = query(`[${attr}="right"]`)
      ;[left.value, right.value] = [right.value, left.value]
    }
    invalidateComparison('左右来源已交换')
  })

  compareButton.addEventListener('click', () => { void startComparison() })
  cancelButton.addEventListener('click', () => { void cancelActive() })
  prevButton.addEventListener('click', () => jump(-1))
  nextButton.addEventListener('click', () => jump(1))
  diffOnly.addEventListener('change', renderResults)

  root.addEventListener('input', (event) => {
    if (!event.target.closest('.wb-compare-actions')) invalidateComparison()
  })
  root.addEventListener('change', (event) => {
    if (!event.target.closest('.wb-compare-actions')) invalidateComparison()
  })

  resultsHost.addEventListener('click', (event) => {
    if (event.target.closest('[data-retry-compare]')) {
      void startComparison()
      return
    }
    const row = event.target.closest('tr[data-diff-row]')
    if (!row) return
    selectRow(Number(row.dataset.diffRow), {
      focus: true,
      focusSide: row.closest('[data-pane]')?.dataset.pane || 'left'
    })
  })

  resultsHost.addEventListener('keydown', (event) => {
    const row = event.target.closest('tr[data-diff-row]')
    if (!row || !result || stale) return
    const rows = visibleRows()
    const positions = rows.map((entry) => entry.__index)
    const position = positions.indexOf(Number(row.dataset.diffRow))
    const side = row.closest('[data-pane]')?.dataset.pane || 'left'
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const next = positions[(position + (event.key === 'ArrowDown' ? 1 : -1) + positions.length) % positions.length]
      if (next !== undefined) selectRow(next, { focus: true, focusSide: side })
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault()
      const next = event.key === 'Home' ? positions[0] : positions.at(-1)
      if (next !== undefined) selectRow(next, { focus: true, focusSide: side })
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      const targetSide = event.key === 'ArrowLeft' ? 'left' : 'right'
      if (targetSide === side) return
      event.preventDefault()
      resultsHost.querySelector(`[data-pane="${targetSide}"] tr[data-diff-row="${selectedIndex}"]`)?.focus()
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      selectRow(Number(row.dataset.diffRow), { focus: true, focusSide: side })
    }
  })

  exportButton.addEventListener('click', () => {
    if (!result || stale) return
    void saveTextFile(`database-${resultKind}-comparison.json`, JSON.stringify({ kind: resultKind, ...result }, null, 2))
  })

  askButton.addEventListener('click', () => {
    const row = selectedRow()
    if (!result || stale || !row || row.status === 'equal') {
      wb.ctx.message('请先选择一项差异', 'warn')
      return
    }
    const connectionId = state.sessions.find((session) => session.id === resultConfig.left.sessionId)?.connectionId || wb.ctx.connection()?.id
    if (!connectionId) {
      wb.ctx.message('请先完成比较并保持来源连接', 'warn')
      return
    }
    const { keyLabel, payload } = comparisonAssistantPayload(result, row, resultConfig, resultKind)
    void openAssistantWithContext({
      kind: 'diff',
      connectionId,
      taskId: compareTabId,
      prompt: `请只看这条选中的比较差异（${keyLabel}），说明可能原因、影响范围和下一步核对方式。`,
      payload
    }, { mode: 'compose' }).catch((error) => wb.ctx.message(error.message, 'error'))
  })

  renderMappings()
}
