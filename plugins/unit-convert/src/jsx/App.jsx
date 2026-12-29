/**
 * 单位与汇率主界面 —— React 版（原 src/js/main.js 命令式逻辑等价迁移）
 * 业务核心（CATEGORIES / convertAll / formulaText / fx 系列 / rmb 等）复用 core.js（未改动）。
 * 原生 select 仍由 plugin-kit upgradeSelects 接管。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Button, Select } from '../ui/index.jsx'
import { SettingsDialog } from './SettingsDialog.jsx'
import * as core from '../js/core.js'

const api = window.enest || window.zapi
const FX_URL = 'https://open.er-api.com/v6/latest/USD'
const FAV_KEY = 'unit-convert.favorites.v1'
const PREF_KEY = 'unit-convert.prefs.v1'
const PRECISION_OPTIONS = [6, 8, 10, 12, 15]
const symbols = {
  length: 'm', area: 'm²', volume: 'm³', mass: 'kg', temp: '°C', speed: 'm/s',
  data: 'MB', time: 's', pressure: 'Pa', energy: 'J', radix: '0x', fx: '¥',
}
const compactLayout = window.matchMedia('(max-width: 720px), (max-height: 430px)')
const tabForMode = (tab, mode) =>
  core.TAB_ORDER.includes(tab) && !(mode === 'quick' && tab === 'fx') ? tab : 'length'

export function App() {
  const kitRef = useRef(null)
  const rowsRef = useRef(null)
  const [compact, setCompact] = useState(compactLayout.matches)
  const [presetFocus, setPresetFocus] = useState(null)

  const [mode, setMode] = useState(() =>
    api?.getLaunchMode?.() || new URLSearchParams(location.search).get('mode') || 'shell',
  )
  const modeRef = useRef(mode)
  const [activeTab, setActiveTab] = useState('length')
  const [favorites, setFavorites] = useState([])
  const [precision, setPrecision] = useState(12)
  const [scientific, setScientific] = useState(false)
  const [inputs, setInputs] = useState({})
  const [radixError, setRadixError] = useState(null)
  const pendingFx = useRef(false)
  // 主换算区的目标单位：从「输入单位」指向它，交换钮对调两边。
  const [targetUnit, setTargetUnit] = useState('')
  const [targetDraft, setTargetDraft] = useState(null)
  const [radixValues, setRadixValues] = useState({ 2: '0', 8: '0', 10: '0', 16: '0' })
  const [fxBase, setFxBase] = useState('USD')
  const [fxAmount, setFxAmount] = useState('1')
  const [fxState, setFxState] = useState('')
  const [fxRates, setFxRates] = useState(null)
  const [fxInfo, setFxInfo] = useState({ fetchedAt: 0, source: '' })
  const [rmbInput, setRmbInput] = useState('')
  const [settings, setSettings] = useState({ baseCurrency: 'USD' })
  const [settingsOpen, setSettingsOpen] = useState(false)

  const stateRef = useRef({})
  stateRef.current = { ...stateRef.current, activeTab, favorites, precision, scientific, fxBase, fxAmount, fxRates, fxInfo }
  useEffect(() => {
    const syncLayout = () => setCompact(compactLayout.matches)
    compactLayout.addEventListener('change', syncLayout)
    return () => compactLayout.removeEventListener('change', syncLayout)
  }, [])
  const favId = (tab, unit) => `${tab}:${unit}`
  const isFav = useCallback(
    (tab, unit) => stateRef.current.favorites.includes(favId(tab, unit)),
    [],
  )

  const toggleFav = useCallback((tab, unit) => {
    const id = favId(tab, unit)
    setFavorites((prev) => {
      const next = prev.includes(id) ? prev.filter((f) => f !== id) : [...prev, id]
      kitRef.current?.save(FAV_KEY, next).catch(() => {})
      return next
    })
  }, [])

  // —— 数值行（收藏单位置顶） ——//
  const unitRows = useCallback(
    (tab) => {
      if (tab === 'radix') return core.RADIX_BASES.map((b) => ({ id: String(b), name: `${b} 进制`, radix: b }))
      const units = tab === 'temp' ? core.TEMP_UNITS : core.CATEGORIES[tab].units
      return [...units].sort((a, b) => Number(isFav(tab, b.id)) - Number(isFav(tab, a.id)))
    },
    [isFav],
  )

  /** 单位行输入联动（等价原 rows input 委托） */
  const onUnitInput = useCallback(
    (unit, value) => {
      const tab = stateRef.current.activeTab
      setTargetDraft(null)
      setInputs(previous => ({ ...previous, [tab]: { unit, value } }))
      // 首次输入时把目标单位定成列表里下一个单位，主换算区才有「从 → 到」可读。
      setTargetUnit((prev) => {
        const rows = core.TAB_ORDER.includes(tab) ? unitRows(tab) : []
        if (prev !== unit && rows.some(row => row.id === prev)) return prev
        const next = rows.find((row) => row.id !== unit)
        return next?.id ?? ''
      })
    },
    [unitRows],
  )

  const onRadixInput = useCallback(
    (baseId, value) => {
      const base = Number(baseId)
      const text = core.normalizeDigits(value).trim().toLowerCase()
      const prefix = { 2: '0b', 8: '0o', 16: '0x' }[base]
      const offset = prefix && text.startsWith(prefix) ? 2 : 0
      const n = core.parseRadix(text, base)
      const allowed = { 2: '0、1', 8: '0–7', 10: '0–9', 16: '0–9、A–F' }[base]
      const invalid = [...text.slice(offset)].findIndex(char => !Number.isFinite(parseInt(char, base)))
      let error = ''
      if (Number.isNaN(n)) error = '数值过大，请输入不超过 9007199254740991 的整数'
      else if (invalid >= 0) error = '第 ' + (invalid + offset + 1) + ' 位无效，请输入 ' + allowed
      else if (n === null) error = '请继续输入 ' + allowed
      setRadixError(error ? { baseId, error } : null)
      setRadixValues((prev) => {
        const next = { ...prev, [baseId]: value }
        for (const other of core.RADIX_BASES) {
          if (String(other) === String(baseId)) continue
          next[other] = n === null || Number.isNaN(n) ? '' : core.formatRadix(n, other, { group: other === 2 })
        }
        return next
      })
    },
    [],
  )

  // —— 汇率（等价原 ensureFx/refreshFx/renderFxRows） ——//
  const ensureFx = useCallback(async () => {
    const cache = await kitRef.current.load('fx_cache', null)
    if (cache?.rates) {
      setFxRates(cache.rates)
      setFxInfo({ fetchedAt: cache.fetchedAt, source: 'cache' })
    } else {
      setFxRates(core.FX_FALLBACK_RATES)
      setFxInfo({ fetchedAt: 0, source: 'fallback' })
    }
    await refreshFx({ background: Boolean(cache?.rates) })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const refreshFx = useCallback(async ({ background = false } = {}) => {
    const kit = kitRef.current
    if (!kit) return
    setFxState('更新中…')
    try {
      const res = await api.net.fetch({ url: FX_URL, timeoutMs: 12000 })
      if (kitRef.current !== kit) return
      const parsed = core.parseFxResponse(res.body)
      setFxRates(parsed.rates)
      setFxInfo({ fetchedAt: parsed.fetchedAt, source: 'live' })
      await kit.save('fx_cache', { rates: parsed.rates, fetchedAt: parsed.fetchedAt })
      if (!background && stateRef.current.activeTab === 'fx' && kitRef.current === kit) kit.toast('汇率已更新', 'success')
    } catch (error) {
      if (kitRef.current !== kit) return
      // 后台刷新失败时既不 toast 也不落日志，用户只知道汇率没变；起码留一条排查记录。
      try {
        void Promise.resolve(api?.log?.write?.({ level: 'debug', source: 'fx', message: `汇率刷新失败${background ? '（后台）' : ''}：${error?.message || error}` }))?.catch?.(() => {})
      } catch { /* 旧宿主无日志桥 */ }
      const cache = await kit.load('fx_cache', null)
      if (kitRef.current !== kit) return
      if (core.isCacheFresh(cache) || cache?.rates) {
        setFxRates(cache.rates)
        setFxInfo({ fetchedAt: cache.fetchedAt, source: 'cache' })
        if (!background && stateRef.current.activeTab === 'fx') kitRef.current.toast(`网络失败，使用 ${new Date(cache.fetchedAt).toLocaleString()} 的缓存`, 'info')
      } else {
        setFxRates(core.FX_FALLBACK_RATES)
        setFxInfo({ fetchedAt: 0, source: 'fallback' })
        if (!background && stateRef.current.activeTab === 'fx') kitRef.current.toast('网络失败，使用静态参考汇率', 'error')
      }
    } finally {
      if (kitRef.current === kit) setFxState('')
    }
  }, [])

  async function copyText(text, message) {
    try {
      await api.clipboard.writeText(text)
      kitRef.current.toast(message || '已复制', 'success')
    } catch (e) {
      kitRef.current.toast(e.message || '复制失败', 'error')
    }
  }

  // —— 复制全部结果（等价原 copy-all） ——//
  // —— 人民币大写（等价原 rmb-input oninput） ——//
  const rmb = useCallback(() => {
    const n = core.parseInput(core.normalizeDigits(rmbInput))
    return { upper: core.toRmbUpper(n), cn: core.toChineseNumber(n) }
  }, [rmbInput])

  // —— Tabs 切换（等价原 tabs click） ——//
  const saveDisplayPrefs = useCallback((patch) => {
    const next = { ...stateRef.current.savedPrefs, ...patch }
    stateRef.current.savedPrefs = next
    const kit = kitRef.current
    if (kit) void kit.save(PREF_KEY, next).then(() => kit.flush()).catch(() => kit.toast('无法保存换算显示偏好', 'error'))
  }, [])
  const pickTab = useCallback((tab) => {
    const next = tabForMode(tab, modeRef.current)
    if (next === stateRef.current.activeTab) return
    stateRef.current.activeTab = next
    setActiveTab(next)
    setTargetUnit('')
    setTargetDraft(null)
    saveDisplayPrefs({ lastTab: next })
  }, [saveDisplayPrefs])

  // 宿主迁移现有窗口，收到模式变化后再进入汇率页。
  async function openFx() {
    if (pendingFx.current) return
    pendingFx.current = true
    try {
      if (await api?.ui?.openInShell?.()) return
    } catch { /* 保留当前类目 */ }
    pendingFx.current = false
    kitRef.current?.toast('未能打开桌面窗口，请重试', 'error')
  }

  const navigateTabs = (event) => {
    const tabs = core.TAB_ORDER.filter(id => mode !== 'quick' || id !== 'fx')
    const index = tabs.indexOf(activeTab)
    const next = { Home: 0, End: tabs.length - 1, ArrowLeft: index - 1, ArrowRight: index + 1,
      ArrowUp: index - 2, ArrowDown: index + 2 }[event.key]
    if (!Number.isInteger(next) || event.altKey || event.ctrlKey || event.metaKey) return
    event.preventDefault()
    const id = tabs[(next + tabs.length) % tabs.length]
    pickTab(id)
    document.getElementById(`tab-${id}`)?.focus()
  }

  const applyPreset = (value) => {
    const [amount, unit, , , destination] = value.split(' ')
    const tab = core.TAB_ORDER.find(id => core.CATEGORIES[id].units.some(item => item.id === unit))
    if (!tab) return
    pickTab(tab)
    onUnitInput(unit, amount)
    setTargetUnit(destination)
    setPresetFocus({ unit })
  }

  const updateDisplay = (key, value) => {
    if (key === 'precision') setPrecision(value)
    else setScientific(value)
    saveDisplayPrefs({ [key]: value })
  }

  /* —— 生命周期：PluginKit 一次初始化 + latest-ref 桥接 —— */
  useEffect(() => {
    const kit = PluginKit.create({
      title: '单位与汇率',
      quickPlaceholder: '输入数值即时换算',
      height: 420,
      prefs: true,
      defaults: { baseCurrency: 'USD' },
    })
    kitRef.current = kit
    const syncMode = (nextMode) => {
      modeRef.current = nextMode
      setMode(nextMode)
      if (pendingFx.current && nextMode === 'shell') {
        pendingFx.current = false
        pickTab('fx')
        return
      }
      const currentTab = stateRef.current.activeTab
      const nextTab = tabForMode(currentTab, nextMode)
      if (nextTab !== currentTab) {
        const focusHidden = document.activeElement?.closest('#tab-fx, #fx-section, #rmb-section')
        stateRef.current.activeTab = nextTab
        setActiveTab(nextTab)
        if (focusHidden) (document.getElementById(`tab-${nextTab}`) ?? document.querySelector('.uc-picker'))?.focus()
      }
    }
    // 初始模式与后续切换都先归一 Tab，不能只隐藏汇率入口。
    const offMode = kit.onMode(syncMode)
    syncMode(kit.mode)
    let alive = true
    let offSettings
    void (async () => {
      const savedFav = await kit.load(FAV_KEY, [])
      if (!alive) return
      const savedPrefs = await kit.load(PREF_KEY, {})
      if (!alive) return
      let prefs = { precision: 12, scientific: false, lastTab: '' }
      if (Array.isArray(savedFav)) setFavorites(savedFav.filter((f) => typeof f === 'string' && f.includes(':')).slice(0, 24))
      if (savedPrefs && typeof savedPrefs === 'object') {
        if (Number.isFinite(Number(savedPrefs.precision))) prefs.precision = Math.max(4, Math.min(15, Number(savedPrefs.precision)))
        prefs.scientific = Boolean(savedPrefs.scientific)
        if (typeof savedPrefs.lastTab === 'string' && core.TAB_ORDER.includes(savedPrefs.lastTab)) prefs.lastTab = savedPrefs.lastTab
      }
      setPrecision(prefs.precision)
      setScientific(prefs.scientific)
      if (prefs.lastTab) {
        const nextTab = tabForMode(prefs.lastTab, modeRef.current)
        stateRef.current.activeTab = nextTab
        setActiveTab(nextTab)
        setTargetUnit('')
      }
      stateRef.current.savedPrefs = prefs
      await kit.ready
      if (!alive) return
      setSettings({ ...kit.settings })
      setFxBase(String(kit.settings.baseCurrency || 'USD'))
      offSettings = kit.onSettings(() => {
        setSettings({ ...kit.settings })
        setFxBase(String(kit.settings.baseCurrency || 'USD'))
      })
    })()
    const offEnter = api?.onEnter?.(async (event) => {
      const payload = event?.payload
      const text = typeof payload === 'string' ? payload : payload?.text
      if (text != null && Number.isFinite(core.parseInput(text))) {
        if (stateRef.current.activeTab === 'fx') return setFxAmount(String(text))
        if (stateRef.current.activeTab === 'radix') return onRadixInput('10', String(text))
        const first = unitRowsRef.current(stateRef.current.activeTab)[0]
        if (first) onUnitInputRef.current(first.id, String(text))
      }
    })
    return () => {
      alive = false
      offMode()
      offSettings?.()
      offEnter?.()
      kit.destroy()
      if (kitRef.current === kit) kitRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const unitRowsRef = useRef(unitRows)
  unitRowsRef.current = unitRows
  const onUnitInputRef = useRef(onUnitInput)
  onUnitInputRef.current = onUnitInput

  /* —— fx 生命周期：切到 fx 时拉取（等价原 renderRows 内 ensureFx） —— */
  const ensureFxRef = useRef(ensureFx)
  ensureFxRef.current = ensureFx
  useEffect(() => {
    if (activeTab === 'fx' && mode !== 'quick') void ensureFxRef.current()
  }, [activeTab, mode])

  /* —— 表格行渲染数据 —— */
  const rows = unitRows(activeTab)
  const isRadix = activeTab === 'radix'
  const isFx = activeTab === 'fx' && mode !== 'quick'

  const input = inputs[activeTab]
  const converted = input ? core.convertAll(activeTab, input.unit, core.parseInput(core.normalizeDigits(input.value)), { precision }) : {}
  /* 主换算区：只对有单位的普通类目显示（进制和汇率有自己的面板）。
     目标单位必须仍在当前类目里，切类目后残留的旧值要回落到列表首项。 */
  const showConvert = !isRadix && !isFx && rows.length > 1
  const fromUnit = input?.unit ?? rows[0]?.id
  const target = rows.some((row) => row.id === targetUnit && row.id !== fromUnit)
    ? targetUnit
    : rows.find((row) => row.id !== fromUnit)?.id
  const targetValue = target && Number.isFinite(converted[target])
    ? core.formatNumber(converted[target], { scientific, precision }).replace(/,/g, '') : ''

  // 在右侧输入时固定两侧单位，保留负号、小数点等尚未输完的内容。
  function editTarget(value) {
    const amount = core.parseInput(value)
    const sourceValue = core.convertAll(activeTab, target, amount, { precision })[fromUnit]
    setTargetDraft(value)
    setInputs(previous => ({ ...previous, [activeTab]: { unit: fromUnit, value: Number.isFinite(sourceValue) ? String(sourceValue) : '' } }))
  }

  function swapUnits() {
    onUnitInput(target, Number.isFinite(converted[target]) ? String(converted[target]) : '')
    setTargetUnit(fromUnit)
  }
  const rowValue = (id) => {
    if (isRadix) return radixValues[id] ?? ''
    if (input?.unit === id) return input.value
    return Number.isFinite(converted[id]) ? core.formatNumber(converted[id], { scientific, precision }).replace(/,/g, '') : ''
  }
  const formula = showConvert ? core.formulaText(activeTab, fromUnit, target) : ''
  const draft = targetDraft ?? input?.value ?? ''
  const validNumber = Number.isFinite(core.parseInput(draft)) && Number.isFinite(converted[fromUnit])
  const validRows = isRadix ? !radixError : validNumber

  /* —— fx 行计算（等价原 renderFxRows） ——*/
  const base = String(stateRef.current.fxBase || 'USD')
  const fxAmountValue = core.parseInput(fxAmount)
  const fxResult = fxRates && Number.isFinite(fxAmountValue) ? core.fxConvert(fxRates, base, fxAmountValue) : null
  const rmbText = rmb()

  const canCopyAll = isFx
    ? core.FX_CURRENCIES.every(item => Number.isFinite(fxResult?.[item.id]))
    : validRows && rows.every(item => rowValue(item.id))
  const copyAll = () => {
    if (!canCopyAll) return
    const results = isFx
      ? core.FX_CURRENCIES.filter(item => item.id !== base).map(item => `${item.id}: ${core.formatNumber(fxResult[item.id], { scientific })}`)
      : rows.map(item => `${item.name}: ${rowValue(item.id)}`)
    void copyText(results.join('\n'), '已复制全部结果')
  }

  useEffect(() => {
    document.getElementById('pane')?.scrollTo(0, 0)
    document.getElementById(`tab-${activeTab}`)?.scrollIntoView({ block: 'nearest' })
  }, [activeTab])

  useEffect(() => {
    if (presetFocus) rowsRef.current?.querySelector(`[data-unit="${CSS.escape(presetFocus.unit)}"]`)?.focus()
  }, [presetFocus])

  return (
    <main className="uc">
      <div className="uc-head">
        {compact ? (
          <Select className="uc-picker" value={activeTab} ariaLabel="换算类目" onChange={pickTab}
            options={core.TAB_ORDER.filter(id => mode !== 'quick' || id !== 'fx').map(id => ({
              value: id,
              label: core.CATEGORIES[id].name + ' · ' + symbols[id] + (favorites.some(item => item.startsWith(id + ':')) ? ' ★' : ''),
            }))} />
        ) : (
          <nav className="tabs" id="tabs" role="tablist" aria-label="换算类目" onKeyDown={navigateTabs}>
            {core.TAB_ORDER.map(id => (
              <button key={id} id={'tab-' + id} type="button" role="tab" data-tab={id}
                tabIndex={activeTab === id ? 0 : -1} aria-selected={activeTab === id} aria-controls="uc-content"
                hidden={id === 'fx' && mode === 'quick'}
                className={'chip' + (activeTab === id ? ' active' : '') + (favorites.some(item => item.startsWith(id + ':')) ? ' has-fav' : '')}
                onClick={() => pickTab(id)}>
                <span aria-hidden="true" className="uc-symbol">{symbols[id]}</span>
                {core.CATEGORIES[id].name}
              </button>
            ))}
          </nav>
        )}
        <div className="uc-tools">
          {mode === 'quick' && api?.ui?.openInShell && <Button onClick={openFx}>汇率 · 桌面继续</Button>}
          <Button onClick={() => setSettingsOpen(true)}>设置</Button>
        </div>
      </div>

      <div className="uc-content" id="uc-content" role={compact ? 'region' : 'tabpanel'} aria-label={core.CATEGORIES[activeTab].name}>
      <section className="pane" id="pane" hidden={isFx}>
        {showConvert && <div className="display-bar shell-only">
          <label className="ctl">
            精度
            <select
              id="precision"
              aria-label="有效数字位数"
              value={String(precision)}
              onChange={(e) => updateDisplay('precision', Number(e.target.value))}
            >
              {(!PRECISION_OPTIONS.includes(precision) ? [...PRECISION_OPTIONS, precision] : PRECISION_OPTIONS).map(value => (
                <option key={value} value={value}>{value} 位</option>
              ))}
            </select>
          </label>
          <Button
            id="scientific"
            variant="ghost"
            size="sm"
            pressed={scientific}
            title="科学计数法切换"
            onClick={() => updateDisplay('scientific', !scientific)}
          >
            科学计数
          </Button>
        </div>}
        {/* 主换算区：左边是输入单位和数值，右边是目标单位和结果，中间交换钮对调。
            这是插件的核心交互，所以用大号字段，和下面的全单位列表拉开主次。 */}
        {showConvert && (
          <div className="uc-convert" aria-label="主换算">
            <div className="uc-field">
              <label className="uc-field-label" htmlFor="uc-from-value">
                <span className="uc-unit-select">
                  <select
                    aria-label="源单位"
                    value={fromUnit ?? ''}
                    onChange={(event) => {
                      const nextUnit = event.target.value
                      onUnitInput(nextUnit, input?.value ?? '')
                      if (nextUnit === target) setTargetUnit(fromUnit)
                    }}
                  >
                    {rows.map((row) => (
                      <option key={row.id} value={row.id}>{row.name}</option>
                    ))}
                  </select>
                </span>
              </label>
              <input
                id="uc-from-value"
                className="uc-value mono"
                inputMode="decimal"
                placeholder="0"
                spellCheck={false}
                value={input?.value ?? ''}
                onChange={(event) => onUnitInput(fromUnit ?? '', event.target.value)}
              />
            </div>
            <Button className="uc-swap" onClick={swapUnits}>交换单位</Button>
            <div className="uc-field">
              <label className="uc-field-label" htmlFor="uc-to-value">
                <span className="uc-unit-select">
                  <select
                    aria-label="目标单位"
                    value={target ?? ''}
                    onChange={(event) => {
                      setTargetDraft(null)
                      setTargetUnit(event.target.value)
                    }}
                  >
                    {rows.filter((row) => row.id !== fromUnit).map((row) => (
                      <option key={row.id} value={row.id}>{row.name}</option>
                    ))}
                  </select>
                </span>
              </label>
              <input
                id="uc-to-value"
                className="uc-value mono"
                inputMode="decimal"
                placeholder="0"
                spellCheck={false}
                value={targetDraft ?? targetValue}
                onChange={event => editTarget(event.target.value)}
                onBlur={() => { if (validNumber) setTargetDraft(null) }}
              />
            </div>
          </div>
        )}
        <div className="uc-results-bar">
          {showConvert && <span className="formula mono" aria-live="polite">
            {draft && !validNumber ? '请继续输入有效数值' : formula}
          </span>}
          {radixError && isRadix && <span role="alert">{radixError.baseId} 进制 · {radixError.error}</span>}
          <Button disabled={!canCopyAll} onClick={copyAll}>复制全部结果</Button>
        </div>
        <div className="rows" id="rows" ref={rowsRef}>
          {isRadix
            ? rows.map((r) => (
                <div key={r.id} className="row radix-row">
                  <label className="row-name" htmlFor={'radix-' + r.id}>{r.name}</label>
                  <input id={'radix-' + r.id} className="mono" data-radix={r.id} spellCheck={false}
                    aria-invalid={radixError?.baseId === r.id} value={radixValues[r.id] || ''}
                    onKeyDown={event => {
                      if (event.key === 'Enter' && !event.nativeEvent.isComposing && validRows) void copyText(rowValue(r.id))
                    }}
                    onChange={event => onRadixInput(r.id, event.target.value)} />
                  <Button size="sm" disabled={!validRows} aria-label={'复制' + r.name} onClick={() => copyText(rowValue(r.id))}>复制</Button>
                </div>
              ))
            : rows.map((r) => (
                <div key={r.id} className={'row' + (isFav(activeTab, r.id) ? ' faved' : '')}>
                  <button
                    type="button"
                    className="uc-pin"
                    title={isFav(activeTab, r.id) ? '取消置顶' : '置顶常用'}
                    aria-label={`${r.name}${isFav(activeTab, r.id) ? '取消置顶' : '置顶常用'}`}
                    aria-pressed={isFav(activeTab, r.id)}
                    onClick={() => toggleFav(activeTab, r.id)}
                  >
                    {isFav(activeTab, r.id) ? '取消' : '置顶'}
                  </button>
                  <span className="row-name">{r.name}</span>
                  <input
                    className="mono"
                    inputMode="decimal"
                    aria-label={r.name}
                    onKeyDown={event => {
                      if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
                      const value = rowValue(r.id)
                      if (validRows && value) void copyText(value, '已复制' + r.name + '数值')
                    }}
                    data-unit={r.id}
                    value={rowValue(r.id)}
                    key={activeTab + ':' + r.id}
                    placeholder="0"
                    spellCheck={false}
                    onChange={(event) => onUnitInput(r.id, event.target.value)}
                    title={rowValue(r.id) || undefined}
                  />
                  <Button size="sm" disabled={!validRows || !rowValue(r.id)} aria-label={'复制' + r.name} onClick={() => copyText(rowValue(r.id))}>复制</Button>
                </div>
              ))}
        </div>
        <details className="presets shell-only" id="presets">
          <summary className="eyebrow">常用换算</summary>
          <div className="preset-list">
            {core.PRESETS.map((preset) => (
              <button key={preset.value} type="button" className="preset" data-preset={preset.value}
                onClick={() => applyPreset(preset.value)}>{preset.label}</button>
            ))}
          </div>
        </details>
      </section>

      <section className="fx shell-only" id="fx-section" hidden={!isFx}>
        <div className="fx-head">
          <label>
            基准
            <select id="fx-base" value={base} onChange={(e) => {
              setFxBase(e.target.value)
              if (kitRef.current) kitRef.current.settings.baseCurrency = e.target.value
              void kitRef.current?.setPref('baseCurrency', e.target.value)
            }}>
              {core.FX_CURRENCIES.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.id} {c.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            换汇金额<input id="fx-amount" aria-invalid={!Number.isFinite(fxAmountValue)} className="mono" inputMode="decimal" value={fxAmount} onInput={(e) => setFxAmount(e.target.value)} onChange={() => {}} />
          </label>
          <Button id="fx-refresh" disabled={Boolean(fxState)} onClick={() => void refreshFx()}>{fxState || '刷新汇率'}</Button>
          <span id="fx-state" className="muted">
            {
              (fxInfo.source === 'live'
                ? `更新于 ${new Date(fxInfo.fetchedAt).toLocaleTimeString()} · open.er-api.com`
                : fxInfo.source === 'cache'
                  ? `缓存 · ${new Date(fxInfo.fetchedAt).toLocaleString()}`
                  : '静态参考汇率（仅供参考）')}
          </span>
        </div>
        <div className="uc-results-bar">
          {!Number.isFinite(fxAmountValue) && <span role="status">请输入有效的换汇金额</span>}
          <Button disabled={!canCopyAll} onClick={copyAll}>复制全部结果</Button>
        </div>
        <div className="rows" id="fx-rows">
          {!fxRates ? (
            <div className="pk-loading-state" role="status">正在获取汇率…</div>
          ) : (
            core.FX_CURRENCIES.map((c) => {
              if (c.id === base) return null
              const v = fxResult?.[c.id]
              return (
                <div
                  key={c.id}
                  className="row fx-row"
                  data-fx={c.id}
                >
                  <span className="row-name">
                    {c.id} <span className="muted">{c.name}</span>
                  </span>
                  <span className="row-value mono">{core.formatNumber(v, { scientific })}</span>
                  <Button size="sm" disabled={!Number.isFinite(v)} aria-label={'复制' + c.name}
                    onClick={() => copyText(core.formatNumber(v, { scientific }), c.id + ' 已复制')}>复制</Button>
                </div>
              )
            })
          )}
        </div>
      </section>

      <section className="rmb shell-only" id="rmb-section" hidden={!isFx}>
        <div className="rmb-head">
          <span className="eyebrow">人民币大写 / 中文数字</span>
          <label>
            人民币金额<input id="rmb-input" className="mono" inputMode="decimal" placeholder="如 1024.50" value={rmbInput} onInput={(e) => setRmbInput(e.target.value)} onChange={() => {}} />
          </label>
        </div>
        <div className="rmb-results">
          {Object.entries({ upper: '票据大写', cn: '中文数字' }).map(([key, name]) => (
            <div key={key} className="rmb-row">
              <span className="cap">{name}</span>
              <span id={'rmb-' + key} className="mono">{rmbText[key] || '—'}</span>
              <Button size="sm" disabled={!rmbText[key] || rmbText[key] === '—'}
                onClick={() => copyText(rmbText[key])}>复制{name}</Button>
            </div>
          ))}
        </div>
      </section>
      </div>

      <SettingsDialog
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        settings={settings}
        onChange={(key, value) => {
          setSettings((prev) => ({ ...prev, [key]: value }))
          kitRef.current?.setPref(key, value)
        }}
      />
    </main>
  )
}
