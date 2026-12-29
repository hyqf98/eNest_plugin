/** 快捷窗口和工作区共用计算、记忆与历史；小窗从键盘直接跳到记录。 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { calculate, formatNumber, parseAssignment, isVariableName } from '../js/core.mjs'
import { Button, Dialog, DialogContent, DialogDescription, DialogOverlay, DialogTitle, TooltipProvider, MoreMenu } from '../ui/index.jsx'
import { SettingsDialog } from './SettingsDialog.jsx'
import { logDebug, errorText } from '@enest/plugin-kit/log'

const VARS_KEY = 'calculator.vars.v1'
const KEYS = [
  'sin(', 'cos(', 'tan(', 'log(', 'ln(',
  '(', ')', '^', '⌫', 'AC',
  '7', '8', '9', '/', 'sqrt(',
  '4', '5', '6', '*', 'π',
  '1', '2', '3', '-', 'g',
  '0', '.', '%', '+', '=',
]
const KEY_LABELS = { 'sqrt(': '√', 'sin(': 'sin', 'cos(': 'cos', 'tan(': 'tan', 'log(': 'log', 'ln(': 'ln', '*': '×', '/': '÷', '-': '−' }
const EXAMPLES = ['(1280 + 720) × 0.85', 'sqrt(144) × 32', 'x = 2^10']

const api = window.enest || window.zapi

export function App() {
  const kitRef = useRef(null)
  const exprRef = useRef(null)
  const historySearchRef = useRef(null)
  const listRef = useRef(null)

  const [expr, setExpr] = useState('')
  const latestExpr = useRef('')
  const [useHostInput, setUseHostInput] = useState(false)
  const [activePane, setActivePane] = useState('calculate')
  const [confirmClear, setConfirmClear] = useState(false)
  const [clearing, setClearing] = useState(false)
  const clearingRef = useRef(false)
  const historyReady = useRef(false)
  const writes = useRef(Promise.resolve())
  const updateExpression = useCallback((value, fromHost = false) => {
    latestExpr.current = value
    setExpr(value)
    setSelected(-1)
    if (!fromHost) kitRef.current?.setQuery(value)
  }, [])
  const [result, setResult] = useState({ text: '即输即算', error: false, value: null })
  const [memoryText, setMemoryText] = useState('M = 0')
  const [history, setHistory] = useState([])
  const [selected, setSelected] = useState(-1)
  const [onlyFavorites, setOnlyFavorites] = useState(false)
  const [search, setSearch] = useState('')
  const [quickMode, setQuickMode] = useState(
    () => (api?.getLaunchMode?.() || new URLSearchParams(location.search).get('mode')) === 'quick',
  )
  const [degrees, setDegrees] = useState(false)
  const [group, setGroup] = useState(true)
  const [padOpen, setPadOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [settings, setSettings] = useState({ precision: 12, historyLimit: 100, angleUnit: 'rad' })

  const ansRef = useRef(0)
  const memoryRef = useRef(0)
  const varsRef = useRef({})
  const historyRef = useRef([])
  historyRef.current = history
  const settingsRef = useRef(settings)
  settingsRef.current = settings

  const fmt = useCallback((value) => formatNumber(value, settingsRef.current.precision, { group: groupRef.current }), [])
  const groupRef = useRef(true)
  groupRef.current = group
  const degreesRef = useRef(false)
  degreesRef.current = degrees

  const computeText = useCallback((source) => {
    try {
      const assign = parseAssignment(source)
      const target = assign ? assign.expr : source
      const value = calculate(target, { ans: ansRef.current, memory: memoryRef.current, degrees: degreesRef.current, vars: varsRef.current })
      return { value, assign }
    } catch (error) {
      return { error }
    }
  }, [])

  /** 计算 + 更新结果区（等价原 compute()） */
  const recompute = useCallback((source) => {
    const { value, assign, error } = computeText(source)
    const vars = varsRef.current
    const memory = memoryRef.current
    setMemoryText(
      Object.keys(vars).length
        ? `M = ${fmt(memory)} · ${Object.entries(vars).map(([key, number]) => `${key}=${fmt(number)}`).join(' ')}`
        : `M = ${fmt(memory)}`
    )
    if (error) {
      setResult({ text: error.message, error: true, value: null })
      return null
    }
    setResult({
      text: assign ? `${assign.name} = ${fmt(value)}` : value == null ? '即输即算' : fmt(value),
      error: false,
      value,
    })
    return value
  }, [computeText, fmt])

  const persist = useCallback(rows => {
    const kit = kitRef.current
    if (!kit || !historyReady.current) return Promise.reject(new Error('原计算记录尚未成功读取'))
    const task = writes.current.catch(() => {}).then(() => kit.api.storage.commit([{ op: 'set', key: "calculator.history.v1", value: rows }]))
    writes.current = task
    return task
  }, [])

  const saveRecords = (rows) => {
    historyRef.current = rows
    setHistory(rows)
    void persist(rows).catch(error => kitRef.current?.toast('记录保存失败：' + error.message, 'error'))
  }

  async function clearRecords() {
    if (clearingRef.current) return
    clearingRef.current = true
    setClearing(true)
    try {
      const rows = historyRef.current.filter(row => row.favorite)
      await persist(rows)
      historyRef.current = rows
      setHistory(rows)
      setSelected(-1)
      setConfirmClear(false)
    } catch (error) { kitRef.current?.toast(error.message, 'error') }
    finally { clearingRef.current = false; setClearing(false) }
  }

  /** Enter 记录（等价原 confirmEntry()） */
  const confirmEntry = useCallback(() => {
    if (clearingRef.current) return
    const source = latestExpr.current.trim()
    const value = recompute(source)
    if (value == null) return
    const assign = parseAssignment(source)
    const resultText = fmt(value)
    const previous = historyRef.current.find(row => row.expr === source && row.result === resultText)
    let rows = historyRef.current.filter(row => row !== previous)
    rows.unshift({ id: previous?.id || crypto.randomUUID(), expr: source, result: resultText, favorite: previous?.favorite || false, at: Date.now() })
    const limit = Math.max(20, Math.min(500, Number(settingsRef.current.historyLimit) || 100))
    let kept = 0
    rows = rows.filter(row => row.favorite || ++kept <= limit)
    if (historyReady.current) {
      historyRef.current = rows
      setHistory(rows)
      void persist(rows).catch(error => kitRef.current?.toast('记录保存失败：' + error.message, 'error'))
    }
    ansRef.current = value
    if (assign) {
      varsRef.current[assign.name] = value
      kitRef.current?.save(VARS_KEY, varsRef.current).catch(error => logDebug('vars', '变量保存失败：' + errorText(error)))
    }
    const nextExpression = formatNumber(value, settingsRef.current.precision, { group: false })
    updateExpression(nextExpression)
    recompute(nextExpression)
  }, [fmt, persist, recompute, updateExpression])

  const historySearch = quickMode ? '' : search.trim().toLowerCase()
  const records = useMemo(() => history.filter((record) =>
    (!onlyFavorites || record.favorite) && `${record.expr} ${record.result}`.toLowerCase().includes(historySearch)
  ), [history, onlyFavorites, historySearch])
  const selectedClamped = Math.min(selected, records.length - 1)
  const recordsRef = useRef(records)
  recordsRef.current = records

  const move = useCallback((delta) => {
    const count = recordsRef.current.length
    if (!count) return
    setSelected((previous) => {
      const current = Math.min(previous, count - 1)
      return Math.max(0, Math.min(count - 1, current + delta))
    })
  }, [])

  useEffect(() => { setSelected(-1) }, [quickMode])

  useEffect(() => {
    if (selectedClamped >= 0) listRef.current?.querySelector('.selected')?.scrollIntoView({ block: 'nearest' })
  }, [selectedClamped])

  /** 键区插入（受控光标管理，等价原 insert()） */
  const insert = useCallback((text) => {
    const input = exprRef.current
    const source = latestExpr.current
    const start = input?.selectionStart ?? source.length
    const end = input?.selectionEnd ?? start
    updateExpression(source.slice(0, start) + text + source.slice(end))
    if (input) requestAnimationFrame(() => { input.focus(); input.setSelectionRange(start + text.length, start + text.length) })
  }, [updateExpression])

  const applyKey = useCallback(key => {
    const input = exprRef.current
    if (key === '=') { confirmEntry(); input?.focus(); return }
    if (key === 'AC') { updateExpression(''); input?.focus(); return }
    if (key === '⌫') {
      const source = latestExpr.current
      const start = input?.selectionStart ?? source.length
      const end = input?.selectionEnd ?? start
      const from = start === end ? Math.max(0, start - 1) : start
      updateExpression(source.slice(0, from) + source.slice(end))
      if (input) requestAnimationFrame(() => { input.focus(); input.setSelectionRange(from, from) })
      return
    }
    insert(key)
  }, [confirmEntry, insert, updateExpression])

  const focusExpression = () => {
    setActivePane('calculate')
    setSelected(-1)
    requestAnimationFrame(() => exprRef.current?.focus())
  }

  const onExprKeyDown = (event) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229 || event.repeat) return
    if (event.key === 'Enter' && !event.metaKey && !event.ctrlKey) {
      event.preventDefault()
      if (selectedClamped >= 0 && records[selectedClamped]) {
        updateExpression(records[selectedClamped].expr)
        focusExpression()
      } else confirmEntry()
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      move(event.key === 'ArrowDown' ? 1 : -1)
    }
  }

  const copy = (text) =>
    kitRef.current?.copy(text).catch((error) => {
      kitRef.current?.toast(error.message, 'error')
      return false
    })
  const saveText = (name, content) =>
    kitRef.current?.saveText(name, content).catch((error) => {
      kitRef.current?.toast(error.message, 'error')
      return null
    })

  /** 表达式变化即重算（等价原 oninput → compute） */
  useEffect(() => { recompute(expr) }, [expr, degrees, settings.precision, recompute])
  useEffect(() => { recompute(expr) }, [group]) // eslint-disable-line react-hooks/exhaustive-deps

  /** 宿主适配器：quick 查询 / 动作 / 设置变化 / onEnter（latest-ref 桥接） */
  const confirmRef = useRef(confirmEntry)
  confirmRef.current = confirmEntry
  const recomputeRef = useRef(recompute)
  recomputeRef.current = recompute
  const selectedRecord = useRef(null)
  selectedRecord.current = records[selectedClamped] ?? null
  const selectedMatch = useRef('')
  selectedMatch.current = expr

  useEffect(() => {
    const kit = PluginKit.create({
      title: '计算器',
      quickPlaceholder: '输入算式，回车保存结果',
      height: 470,
      prefs: true,
      defaults: { precision: 12, historyLimit: 100, angleUnit: 'rad' },
      onQuery: value => updateExpression(value, true),
      onAction: (action) => {
        if (document.querySelector('[role="dialog"], [role="menu"]')) return
        if (action === 'submit') {
          const item = selectedRecord.current
          if (item && latestExpr.current === selectedMatch.current) updateExpression(item.expr)
          else confirmRef.current()
        } else if (action === 'clear') updateExpression('', true)
        else if (action === 'next' || action === 'previous') moveRef.current(action === 'next' ? 1 : -1)
      },
    })
    kitRef.current = kit
    setQuickMode(kit.mode === 'quick')
    const offMode = kit.onMode(mode => { setQuickMode(mode === 'quick'); setActivePane('calculate') })
    const offSettings = kit.onSettings((values, key) => {
      setSettings({ ...values })
      if (key === 'angleUnit') setDegrees(values.angleUnit === 'deg')
    })
    const offClose = api?.onBeforeClose?.(() => writes.current.catch(() => {}))
    const offSuspend = api?.onBeforeSuspend?.(() => writes.current.catch(() => {}))
    const offEnter = api?.onEnter?.(({ payload }) => {
      const text = typeof payload === 'string' ? payload : payload?.text
      if (typeof text === 'string' && text) updateExpression(text)
      exprRef.current?.focus()
    })
    let alive = true
    void (async () => {
      await kit.ready
      if (!alive) return
      setSettings({ ...kit.settings })
      setDegrees(kit.settings.angleUnit === 'deg')
      const loaded = await kit.load('calculator.history.v1', []).catch(error => { kit.toast(error.message, 'error'); return null })
      if (!alive) return
      historyReady.current = Array.isArray(loaded)
      setHistory(
        Array.isArray(loaded)
          ? loaded.filter((r) => r && typeof r.expr === 'string' && typeof r.result === 'string').slice(0, 1000)
          : []
      )
      const savedVars = await kit.load(VARS_KEY, {}).catch(() => ({}))
      if (!alive) return
      if (savedVars && typeof savedVars === 'object' && !Array.isArray(savedVars)) {
        for (const [k, v] of Object.entries(savedVars)) {
          if (isVariableName(k) && Number.isFinite(Number(v))) varsRef.current[k] = Number(v)
        }
        recomputeRef.current(latestExpr.current)
      }
    })()
    return () => { alive = false; offMode(); offSettings(); offEnter?.(); offClose?.(); offSuspend?.(); kit.destroy() }
  }, [updateExpression])
  useEffect(() => {
    if (!quickMode || !api?.quickInput?.configure) return
    let current = true
    void api.quickInput.configure({ placeholder: '输入算式，回车保存结果', value: latestExpr.current }).then(ok => {
      if (current) setUseHostInput(ok === true && Boolean(api.quickInput.onChange && api.quickInput.onAction))
    }).catch(() => { if (current) setUseHostInput(false) })
    return () => { current = false }
  }, [quickMode])

  const moveRef = useRef(move)
  moveRef.current = move

  return (
    <TooltipProvider>
      <main className="calculator" data-pane={activePane}>
        <section className="workbench">
          <div className="calculation">
            <div className="expression-head">
              {quickMode && useHostInput ? <span className="caption">计算选项</span> : <label htmlFor="expr" className="caption">表达式</label>}
              <div className="toolbar pk-float-tools" role="group" aria-label="计算选项">
                <button id="angle" type="button" aria-pressed={degrees}
                  onClick={() => { const angle = !degrees; setDegrees(angle); void kitRef.current?.setPref('angleUnit', angle ? 'deg' : 'rad') }}>{degrees ? 'DEG' : 'RAD'}</button>
                <button id="group-toggle" type="button" aria-pressed={group} title="结果千分位分组"
                  onClick={() => setGroup((g) => !g)}>{group ? '千分位' : '原始'}</button>
                <button id="toggle-pad" type="button" aria-expanded={padOpen}
                  onClick={() => setPadOpen((p) => !p)}>键盘</button>
                <button className="jump-history shell-only" type="button" title="查看计算记录" onClick={() => {
                  setActivePane('history')
                  requestAnimationFrame(() => historySearchRef.current?.focus())
                }}>记录</button>
                <Button size="sm" onClick={() => setSettingsOpen(true)}>设置</Button>
              </div>
            </div>
            {(!quickMode || !useHostInput) && <input
              id="expr" ref={exprRef} spellCheck="false" autoComplete="off"
              placeholder="输入算式，如 200 × 10%" title="输入算式，或输入 x = 5 给变量赋值"
              aria-label="计算表达式"
              value={expr}
              onChange={event => updateExpression(event.target.value)}
              onKeyDown={onExprKeyDown}
            />}
            <div className="answer">
              <output id="result" aria-live="polite" title={result.text} className={result.error ? 'error' : ''}>{result.text}</output>
              <Button id="copy" size="sm" disabled={result.value == null}
                onClick={() => { const { value } = computeText(latestExpr.current); if (value != null) void copy(fmt(value)) }}>复制结果</Button>
            </div>
            <nav className="memory" aria-label="记忆操作">
              <button type="button" onClick={() => insert('Ans')}>Ans</button>
              <button type="button" onClick={() => insert('M')}>MR</button>
              <button id="memory-add" type="button" onClick={() => {
                const source = latestExpr.current
                const { value } = computeText(source)
                if (value != null) {
                  memoryRef.current += value
                  recompute(source)
                }
              }}>M+</button>
              <button id="memory-clear" type="button" onClick={() => {
                memoryRef.current = 0
                recompute(latestExpr.current)
              }}>MC</button>
              <span id="memory-value" title={memoryText}>{memoryText}</span>
            </nav>
            <div id="keypad" className={'keypad' + (padOpen ? ' expanded' : '')}>
              {KEYS.map((key) => (
                <button key={key} type="button" data-operation={'+-*/'.includes(key) || undefined}
                  className={key === '=' ? 'equal' : /^[0-9.]$/.test(key) ? 'digit' : 'function'}
                  title={key === 'π' ? '圆周率' : key === 'g' ? '重力加速度 9.80665' : undefined}
                  onClick={() => applyKey(key)}>{KEY_LABELS[key] ?? key}</button>
              ))}
            </div>
          </div>
          <aside className="history" hidden={quickMode && padOpen}>
            <div className="history-head">
              <h2 title="↑ ↓ 选择历史">计算记录</h2>
              <span id="history-count">{history.length ? '匹配 ' + records.length + ' · 全部 ' + history.length : ''}</span>
              <button className="jump-history shell-only" type="button" onClick={focusExpression}>返回计算</button>
              <Button id="favorites" size="sm" pressed={onlyFavorites}
                onClick={() => { setOnlyFavorites(value => !value); setSelected(-1) }}>只看收藏</Button>
              <MoreMenu
                label="更多" ariaLabel="历史记录操作"
                buttonClassName="pk-btn-sm"
                items={[
                  { key: 'export', label: '导出匹配记录', disabled: !records.length, onSelect: () => saveText('calculations.txt', records.map((r) => r.expr + ' = ' + r.result).join('\n')) },
                  { key: 'clear', label: '清空未收藏', danger: true, disabled: !history.some(row => !row.favorite), onSelect: () => setConfirmClear(true) },
                ]}
              />
            </div>
            <div className="filters shell-only">
              <input id="history-search" ref={historySearchRef} type="search" placeholder="搜索表达式或结果" aria-label="搜索记录"
                value={search} onChange={(e) => { setSearch(e.target.value); setSelected(-1) }} />
            </div>
            <div id="history-list" className="history-list" ref={listRef}>
              {records.length === 0 ? (
                <div className="pk-empty-state is-compact">
                  <strong className="pk-empty-title">{!history.length ? '暂无计算记录' : historySearch ? '没有匹配的记录' : '暂无收藏'}</strong>
                  <p className="pk-empty-hint">{!history.length ? '按 Enter 保存计算结果。' : historySearch ? '试试更短的表达式或结果。' : '收藏的计算记录会显示在这里。'}</p>
                  {!history.length && !quickMode && !expr && <div className="calc-examples">
                    <span>试算示例</span>
                    {EXAMPLES.map(example => <button type="button" key={example} className="example" onClick={() => {
                      updateExpression(example); focusExpression()
                    }}>{example}</button>)}
                  </div>}
                  {historySearch && history.length > 0 && <Button size="sm" onClick={() => { setSearch(''); setSelected(-1) }}>清除搜索</Button>}
                </div>
              ) : (
                records.map((r, i) => (
                  <article key={r.id} data-row-actions className={'record' + (i === selectedClamped ? ' selected' : '')}>
                    <button type="button" className="recall" title={`回填 ${r.expr}`}
                      onClick={() => { updateExpression(r.expr); focusExpression() }}>
                      <span className="expression">{r.expr} =</span>
                      <span className="value" title={r.result}>{r.result}</span>
                    </button>
                    <span className="pk-row-actions">
                      <Button size="sm" pressed={Boolean(r.favorite)} onClick={() => saveRecords(historyRef.current.map(row =>
                        row.id === r.id ? { ...row, favorite: !row.favorite } : row))}>{r.favorite ? '取消收藏' : '收藏'}</Button>
                      <Button size="sm" onClick={() => void copy(r.result)}>复制</Button>
                    </span>
                  </article>
                ))
              )}
            </div>
          </aside>
        </section>
        {confirmClear && <Dialog open onOpenChange={open => { if (!open && !clearingRef.current) setConfirmClear(false) }}>
          <DialogOverlay />
          <DialogContent className="calc-clear-dialog" data-input-context="overlay">
            <DialogTitle>清空未收藏记录</DialogTitle>
            <DialogDescription>{'将删除整个历史中的 ' + history.filter(row => !row.favorite).length + ' 条未收藏记录。已收藏记录会保留。'}</DialogDescription>
            <div className="calc-dialog-actions">
              <Button disabled={clearing} onClick={() => setConfirmClear(false)}>取消</Button>
              <Button variant="danger" disabled={clearing} onClick={() => void clearRecords()}>{clearing ? '清空中…' : '确认清空'}</Button>
            </div>
          </DialogContent>
        </Dialog>}
        <SettingsDialog
          open={settingsOpen}
          onClose={() => setSettingsOpen(false)}
          settings={settings}
          onChange={(key, value) => {
            setSettings((prev) => ({ ...prev, [key]: value }))
            kitRef.current?.setPref(key, value)
            if (key === 'angleUnit') setDegrees(value === 'deg')
          }}
        />
      </main>
    </TooltipProvider>
  )
}
