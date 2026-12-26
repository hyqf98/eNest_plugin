/** 快捷窗口和工作区共用计算、记忆与历史；小窗从键盘直接跳到记录。 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { calculate, formatNumber, parseAssignment, isVariableName } from '../js/core.mjs'
import { TooltipProvider, MoreMenu, SettingsGear } from '../ui/index.jsx'
import { SettingsDialog } from './SettingsDialog.jsx'
import { logDebug, errorText } from '@enest/plugin-kit/log'
import { pkIcon } from '@enest/plugin-kit/icons'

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

  const persist = useCallback(async (rows) => {
    const kit = kitRef.current
    if (!kit) return
    await kit.save('calculator.history.v1', rows).catch((e) => kit.toast('记录保存失败：' + e.message, 'error'))
  }, [])

  /** Enter 记录（等价原 confirmEntry()） */
  const confirmEntry = useCallback(() => {
    const value = recompute(exprRef.current ? exprRef.current.value : expr)
    if (value == null) return
    const source = (exprRef.current ? exprRef.current.value : expr).trim()
    const assign = parseAssignment(source)
    const resultText = fmt(value)
    setHistory((prev) => {
      const previous = prev.find((r) => r.expr === source && r.result === resultText)
      let rows = prev.filter((r) => r !== previous)
      rows.unshift({ id: previous?.id || crypto.randomUUID(), expr: source, result: resultText, favorite: previous?.favorite || false, at: Date.now() })
      const limit = Math.max(20, Math.min(500, Number(settingsRef.current.historyLimit) || 100))
      let kept = 0
      rows = rows.filter((r) => r.favorite || ++kept <= limit)
      void persist(rows)
      return rows
    })
    ansRef.current = value
    if (assign) {
      varsRef.current[assign.name] = value
      kitRef.current?.save(VARS_KEY, varsRef.current).catch((e) => logDebug('vars', `变量保存失败，重启后变量会丢失：${errorText(e)}`))
    }
    // Group separators are presentation only; continuation must remain a valid expression.
    const nextExpression = formatNumber(value, settingsRef.current.precision, { group: false })
    setExpr(nextExpression)
    kitRef.current?.setQuery(nextExpression)
    setSelected(-1)
    recompute(nextExpression)
  }, [expr, fmt, persist, recompute])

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
    if (!input) return
    const start = input.selectionStart ?? input.value.length
    const end = input.selectionEnd ?? start
    const next = input.value.slice(0, start) + text + input.value.slice(end)
    setExpr(next)
    setSelected(-1)
    requestAnimationFrame(() => { input.focus(); input.setSelectionRange(start + text.length, start + text.length) })
  }, [])

  const applyKey = useCallback((key) => {
    const input = exprRef.current
    if (key === '=') { confirmEntry(); input?.focus(); return }
    if (key === 'AC') { setExpr(''); setSelected(-1); input?.focus(); return }
    if (key === '⌫') {
      if (!input) return
      const start = input.selectionStart ?? input.value.length
      const end = input.selectionEnd ?? start
      const from = start === end ? Math.max(0, start - 1) : start
      const next = input.value.slice(0, from) + input.value.slice(end)
      setExpr(next)
      setSelected(-1)
      requestAnimationFrame(() => { input.focus(); input.setSelectionRange(from, from) })
      return
    }
    insert(key)
  }, [confirmEntry, insert])

  const focusExpression = () => {
    setSelected(-1)
    exprRef.current?.closest('.workbench')?.scrollTo(0, 0)
    exprRef.current?.focus()
  }

  const onExprKeyDown = (event) => {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Enter' && !event.metaKey && !event.ctrlKey) {
      event.preventDefault()
      if (selectedClamped >= 0 && records[selectedClamped]) {
        setExpr(records[selectedClamped].expr)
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
  const insertRef = useRef(insert)
  insertRef.current = insert

  useEffect(() => {
    const kit = PluginKit.create({
      title: '计算器',
      quickPlaceholder: '输入表达式记录',
      height: 470,
      prefs: true,
      defaults: { precision: 12, historyLimit: 100, angleUnit: 'rad' },
      onQuery: (value) => { setExpr(value); setSelected(-1) },
      onAction: (action) => {
        if (action === 'submit') confirmRef.current()
        else if (action === 'clear') { setExpr(''); setSelected(-1) }
        else moveRef.current(action === 'next' ? 1 : -1)
      },
    })
    kitRef.current = kit
    setQuickMode(kit.mode === 'quick')
    kit.onMode((mode) => setQuickMode(mode === 'quick'))
    kit.onSettings(() => { setSettings({ ...kit.settings }) })
    api?.onEnter?.(({ payload }) => {
      const text = typeof payload === 'string' ? payload : payload?.text
      if (typeof text === 'string' && text) setExpr(text)
      exprRef.current?.focus()
    })
    let alive = true
    void (async () => {
      await kit.ready
      if (!alive) return
      setSettings({ ...kit.settings })
      setDegrees(kit.settings.angleUnit === 'deg')
      const loaded = await kit.load('calculator.history.v1', [])
      if (!alive) return
      setHistory(
        Array.isArray(loaded)
          ? loaded.filter((r) => r && typeof r.expr === 'string' && typeof r.result === 'string').slice(0, 1000)
          : []
      )
      const savedVars = await kit.load(VARS_KEY, {})
      if (!alive) return
      if (savedVars && typeof savedVars === 'object' && !Array.isArray(savedVars)) {
        for (const [k, v] of Object.entries(savedVars)) {
          if (isVariableName(k) && Number.isFinite(Number(v))) varsRef.current[k] = Number(v)
        }
        recomputeRef.current(exprRef.current?.value ?? '')
      }
    })()
    return () => { alive = false; kit.destroy() }
  }, [])
  const moveRef = useRef(move)
  moveRef.current = move

  return (
    <TooltipProvider>
      <main className="calculator">
        <section className="workbench">
          <div className="calculation">
            <div className="expression-head">
              <label htmlFor="expr" className="caption">表达式</label>
              <div className="toolbar pk-float-tools" role="group" aria-label="计算选项">
                <button id="angle" type="button" aria-pressed={degrees}
                  onClick={() => setDegrees((d) => !d)}>{degrees ? 'DEG' : 'RAD'}</button>
                <button id="group-toggle" type="button" aria-pressed={group} title="结果千分位分组"
                  onClick={() => setGroup((g) => !g)}>{group ? '千分位' : '原始'}</button>
                <button id="toggle-pad" type="button" aria-expanded={padOpen}
                  onClick={() => setPadOpen((p) => !p)}>键盘</button>
                <button className="jump-history shell-only" type="button" title="查看计算记录" onClick={() => {
                  historySearchRef.current?.closest('.history')?.scrollIntoView({ block: 'start' })
                  historySearchRef.current?.focus()
                }}>记录</button>
                <SettingsGear className="pk-set-inline" onClick={() => setSettingsOpen(true)} />
              </div>
            </div>
            <input
              id="expr" ref={exprRef} spellCheck="false" autoComplete="off"
              placeholder="输入算式，如 200 × 10%" title="输入算式，或输入 x = 5 给变量赋值"
              aria-label="计算表达式"
              value={expr}
              onChange={(e) => { setExpr(e.target.value); setSelected(-1) }}
              onKeyDown={onExprKeyDown}
            />
            <div className="answer">
              <output id="result" aria-live="polite" title={result.text} className={result.error ? 'error' : ''}>{result.text}</output>
              <button id="copy" type="button" className="pk-iconbtn" disabled={result.value == null}
                aria-label="复制结果" title="复制结果"
                onClick={() => result.value != null && copy(fmt(result.value))}
                dangerouslySetInnerHTML={{ __html: pkIcon('copy') }} />
            </div>
            <nav className="memory" aria-label="记忆操作">
              <button type="button" onClick={() => insert('Ans')}>Ans</button>
              <button type="button" onClick={() => insert('M')}>MR</button>
              <button id="memory-add" type="button" onClick={() => {
                const source = exprRef.current?.value ?? expr
                const { value } = computeText(source)
                if (value != null) {
                  memoryRef.current += value
                  recompute(source)
                }
              }}>M+</button>
              <button id="memory-clear" type="button" onClick={() => {
                memoryRef.current = 0
                recompute(exprRef.current?.value ?? expr)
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
          <aside className="history">
            <div className="history-head">
              <h2 title="↑ ↓ 选择历史">计算记录</h2>
              <span id="history-count">{history.length ? String(history.length) : ''}</span>
              <button className="jump-history shell-only" type="button" onClick={focusExpression}>返回计算</button>
              <button id="favorites" type="button" className="pk-iconbtn pk-iconbtn--sm" aria-pressed={onlyFavorites}
                aria-label="收藏" title="收藏"
                onClick={() => { setOnlyFavorites((favorite) => !favorite); setSelected(-1) }}
                dangerouslySetInnerHTML={{ __html: pkIcon('star') }} />
              <MoreMenu
                ariaLabel="历史记录操作"
                buttonClassName="pk-btn-sm"
                items={[
                  { key: 'export', label: '导出全部可见记录', disabled: !records.length, onSelect: () => saveText('calculations.txt', records.map((r) => r.expr + ' = ' + r.result).join('\n')) },
                  { key: 'clear', label: '清空未收藏', danger: true, disabled: !history.some((r) => !r.favorite), onSelect: () => {
                    const rows = history.filter((r) => r.favorite)
                    setHistory(rows)
                    void persist(rows)
                  } },
                ]}
              />
            </div>
            <div className="filters shell-only">
              <input id="history-search" ref={historySearchRef} type="search" placeholder="搜索表达式或结果" aria-label="搜索记录"
                value={search} onChange={(e) => { setSearch(e.target.value); setSelected(-1) }} />
            </div>
            <div id="history-list" className="history-list" ref={listRef}>
              {records.length === 0 ? (
                <div className="pk-empty-state">
                  <strong className="pk-empty-title">{!history.length ? '暂无计算记录' : historySearch ? '没有匹配的记录' : '暂无收藏'}</strong>
                  <p className="pk-empty-hint">{!history.length ? '输入表达式并按 Enter 保存结果。' : historySearch ? '试试更短的表达式或结果。' : '收藏一条计算记录后，就能在这里找到。'}</p>
                  {!history.length && !quickMode && !expr && EXAMPLES.map(example => (
                    <button type="button" key={example} className="example" onClick={() => { setExpr(example); focusExpression() }}>{example}</button>
                  ))}
                  {historySearch && history.length > 0 && <button type="button" className="pk-iconbtn pk-iconbtn--sm"
                    aria-label="清除搜索" title="清除搜索"
                    onClick={() => { setSearch(''); setSelected(-1) }}
                    dangerouslySetInnerHTML={{ __html: pkIcon('close') }} />}
                </div>
              ) : (
                records.map((r, i) => (
                  <article key={r.id} data-row-actions className={'record' + (i === selectedClamped ? ' selected' : '')}>
                    <button type="button" className="recall" title={`回填 ${r.expr}`}
                      onClick={() => { setExpr(r.expr); focusExpression() }}>
                      <span className="expression">{r.expr} =</span>
                      <span className="value" title={r.result}>{r.result}</span>
                    </button>
                    <span className="pk-row-actions">
                      <button type="button" className="pk-iconbtn pk-iconbtn--sm star" aria-pressed={r.favorite}
                        aria-label={r.favorite ? '已收藏' : '收藏'} title={r.favorite ? '已收藏' : '收藏'}
                        onClick={() => {
                          const rows = historyRef.current.map((row) => row.id === r.id ? { ...row, favorite: !row.favorite } : row)
                          setHistory(rows)
                          void persist(rows)
                        }}
                        dangerouslySetInnerHTML={{ __html: pkIcon('star') }} />
                      <button type="button" className="pk-iconbtn pk-iconbtn--sm"
                        aria-label="复制" title="复制"
                        onClick={() => copy(r.result)}
                        dangerouslySetInnerHTML={{ __html: pkIcon('copy') }} />
                    </span>
                  </article>
                ))
              )}
            </div>
          </aside>
        </section>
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
