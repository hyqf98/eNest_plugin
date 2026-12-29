/**
 * 密码工具箱主界面 —— React 版（原 src/js/main.js 命令式逻辑等价迁移）
 * 生成模式放在参数面板中，右侧按模式显示生成结果或强度报告。
 * 业务核心 generatePassword/generatePassphrase/uuidV4/熵估算 复用 core.mjs（未改动）。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  CHARACTER_SETS,
  generatePassword,
  generatePassphrase,
  generatePin,
  uuidV4,
  entropyEstimate,
  passphraseEntropy,
  pinEntropy,
  guessEntropy,
  crackTimeEstimate,
  strengthIssues,
} from '../js/core.mjs'
import { Button, Dialog, DialogContent, DialogDescription, DialogOverlay, DialogTitle, Select } from '../ui/index.jsx'
import { SettingsDialog } from './SettingsDialog.jsx'
import { pkIcon } from '@enest/plugin-kit/icons'

const api = window.enest || window.zapi
const HISTORY_KEY = 'password_kit.history.v1'

const HISTORY_POLICY_KEY = 'generator.historyPolicy.v1'
const HISTORY_LIMIT = 12
const HISTORY_FALLBACK = { enabled: null, rows: [], ready: false, issue: '' }
const isCompact = () => window.matchMedia('(max-width: 583px)').matches

// —— 模式描述（footer 隐私提示随模式切换，传达「责任」）——
const TOOL_MODES = [
  { value: 'password', label: '随机密码' },
  { value: 'passphrase', label: '密码短语' },
  { value: 'pin', label: '数字 PIN' },
  { value: 'uuid', label: 'UUID v4' },
  { value: 'inspect', label: '强度检查' },
]
const KIND_META = {
  password: { title: '生成结果', privacy: '密码仅在当前会话保留，关闭插件后清除' },
  passphrase: { title: '生成结果', privacy: '密码短语在本地生成，会话结束即清除' },
  pin: { title: '生成结果', privacy: 'PIN 在本地生成，会话结束即清除' },
  uuid: { title: '生成结果', privacy: '随机 UUID v4 · 本地生成' },
  inspect: { title: '强度报告', privacy: '分析完全本地进行：不上传、不存储输入的密码' },
}

const LEVEL_WORDS = { weak: '弱', fair: '一般', strong: '强' }
const levelOf = (bits) => (bits < 45 ? 'weak' : bits < 70 ? 'fair' : 'strong')

export function App() {
  const kitRef = useRef(null)
  const [historyState, setHistoryState] = useState(HISTORY_FALLBACK)
  const historyRef = useRef(HISTORY_FALLBACK)
  const historyQueue = useRef(Promise.resolve())
  const historyBusy = useRef(false)
  const [historySaving, setHistorySaving] = useState(false)
  const [historyConfirm, setHistoryConfirm] = useState(null)
  const [historyError, setHistoryError] = useState('')
  const quickIntent = useRef(null)
  const conditionsFocus = useRef(null)
  const layoutRef = useRef(null)
  const generateButtonRef = useRef(null)
  const boardTitleRef = useRef(null)

  const [kind, setKind] = useState('password')
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [values, setValues] = useState([])
  const { rows: history } = historyState
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [copyStatus, setCopyStatus] = useState('')
  const [masked, setMasked] = useState(true)
  const [inspectText, setInspectText] = useState('')
  const [errorText, setErrorText] = useState('')

  // —— password 面板参数 ——//
  const [length, setLength] = useState(16)
  const [lengthDraft, setLengthDraft] = useState(null)
  const [lower, setLower] = useState(true)
  const [upper, setUpper] = useState(true)
  const [digit, setDigit] = useState(true)
  const [symbol, setSymbol] = useState(true)
  const [ambiguous, setAmbiguous] = useState(false)
  const [exclude, setExclude] = useState('')
  // —— passphrase ——//
  const [words, setWords] = useState(4)
  const [phraseSeparator, setPhraseSeparator] = useState('-')
  const [phraseCapitalize, setPhraseCapitalize] = useState(false)
  const [phraseNumber, setPhraseNumber] = useState(true)
  // —— pin ——//
  const [pinLength, setPinLength] = useState(6)
  // —— uuid ——//
  const [uppercase, setUppercase] = useState(false)
  const [hyphens, setHyphens] = useState(true)
  const [separator, setSeparator] = useState('newline')
  const [count, setCount] = useState(1)

  const stateRef = useRef({})
  stateRef.current = {
    kind, values, length, lengthDraft,
    lower, upper, digit, symbol, ambiguous, exclude,
    words, phraseSeparator, phraseCapitalize, phraseNumber,
    pinLength, uppercase, hyphens, separator, count,
  }

  const clamp = (value, min, max, fallback) => Math.max(min, Math.min(max, Math.round(Number(value) || fallback)))

  // —— 参数面板（等价原 passwordOptions / passphraseOptions / bitsForCurrent）——//
  const passwordOptions = useCallback((s = stateRef.current) => {
    return {
      length: s.length,
      sets: Object.keys(CHARACTER_SETS).filter((key) =>
        key === 'lower' ? s.lower : key === 'upper' ? s.upper : key === 'digit' ? s.digit : s.symbol),
      avoidAmbiguous: s.ambiguous,
      exclude: s.exclude,
    }
  }, [])

  const passphraseOptions = useCallback(() => {
    const s = stateRef.current
    return {
      words: s.words,
      separator: s.phraseSeparator,
      capitalize: s.phraseCapitalize,
      appendNumber: s.phraseNumber,
    }
  }, [])

  const bitsForCurrent = useCallback(() => {
    const s = stateRef.current
    if (s.kind === 'password') return entropyEstimate(passwordOptions())
    if (s.kind === 'passphrase') return passphraseEntropy(passphraseOptions())
    if (s.kind === 'pin') return pinEntropy(s.pinLength)
    return null
  }, [passwordOptions, passphraseOptions])

  const entropyLine = (() => {
    try {
      const bits = bitsForCurrent()
      return bits == null ? '' : `约 ${bits} bits 随机熵（字符池上限估计）`
    } catch {
      return ''
    }
  })()

  // —— 强度校验（等价原 strength()：password 面板参数非法时禁用生成）——//
  const [generateDisabled, setGenerateDisabled] = useState(false)
  useEffect(() => {
    if (kind !== TOOL_MODES[0].value) { setGenerateDisabled(false); return }
    try {
      entropyEstimate(passwordOptions())
      setErrorText('')
      setGenerateDisabled(false)
    } catch (e) {
      if (kind === 'password') {
        setErrorText(e.message)
        setGenerateDisabled(true)
      }
    }
  }, [kind, length, lower, upper, digit, symbol, ambiguous, exclude, passwordOptions])

  // —— 强度检查报告（等价原 renderInspect）——//
  const report = (() => {
    if (kind !== 'inspect' || !inspectText) return null
    const bits = guessEntropy(inspectText)
    const level = levelOf(bits)
    const crack = crackTimeEstimate(bits)
    const issues = strengthIssues(inspectText)
    return { bits, level, crack, issues }
  })()

  // —— 结果行展示文本（掩码 + 悬停临时揭示，等价原 row()）——//
  // 掩码点数如实等于真实长度：此前截到 24 个点，长度设 32 时看着像没生效。
  function updateHistory(patch) {
    const next = { ...historyRef.current, ...patch }
    historyRef.current = next
    setHistoryState(next)
  }

  async function readHistory(legacy) {
    const [stored, rows] = await Promise.all([api.storage.get(HISTORY_POLICY_KEY), api.storage.get(HISTORY_KEY)])
    const enabled = typeof stored === 'boolean' ? stored : stored == null && typeof legacy === 'boolean' ? legacy : null
    return { enabled, rows: Array.isArray(rows) ? rows.filter(item => typeof item === 'string') : [] }
  }

  // 历史写入串行。关闭保留和清空记录提交在同一个存储事务中。
  function writeHistory(operations) {
    const next = historyQueue.current.catch(() => {}).then(() => api.storage.commit(operations))
    historyQueue.current = next
    return next
  }

  async function changeHistory(action) {
    if (!historyRef.current.ready || historyBusy.current) return
    historyBusy.current = true
    setHistorySaving(true)
    setHistoryError('')
    const clear = action !== 'enable'
    try {
      const operations = []
      if (action !== 'clear') operations.push({ op: 'set', key: HISTORY_POLICY_KEY, value: action === 'enable' })
      if (clear) operations.push({ op: 'set', key: HISTORY_KEY, value: [] })
      await writeHistory(operations)
      updateHistory({
        enabled: action === 'clear' ? historyRef.current.enabled : action === 'enable',
        rows: clear ? [] : historyRef.current.rows,
        issue: '',
      })
      setHistoryConfirm(null)
    } catch {
      const observed = await readHistory(kitRef.current?.settings.keepHistory).catch(() => null)
      updateHistory({ ...(observed || {}), issue: '本地记录待核对，已暂停追加。' })
      setHistoryError('保存失败。请核对保留状态与记录条数后重试。')
    } finally {
      historyBusy.current = false
      setHistorySaving(false)
    }
  }

  async function copy(text, count = 1) {
    try {
      const copied = await api.clipboard.writeText(String(text), { excludeFromHistory: true })
      if (copied === false) throw new Error('剪贴板写入被拒绝')
      setCopyStatus('已复制 ' + count + ' 条')
      kitRef.current?.toast('已复制 ' + count + ' 条', 'success')
      return true
    } catch {
      setCopyStatus('复制失败，结果已保留')
      kitRef.current?.toast('复制失败，请重试。', 'error')
      return false
    }
  }

  function formatted(rows, settings = stateRef.current) {
    if (settings.kind !== 'uuid' || settings.separator === 'newline') return rows.join('\n')
    if (settings.separator === 'json') return JSON.stringify(rows, null, 2)
    return rows.join(',')
  }

  const generate = useCallback((copyAfter = false, intent = null) => {
    const s = { ...stateRef.current, ...intent }
    if (s.kind === 'inspect') return
    try {
      const n = Number(s.count)
      if (!Number.isInteger(n) || n < 1 || n > 100) throw new Error('数量应为 1–100 的整数')
      if (s.kind === TOOL_MODES[0].value && s.lengthDraft !== null) {
        const typed = Number(s.lengthDraft)
        if (!Number.isInteger(typed) || typed < 6 || typed > 128) throw new Error('长度应为 6–128 的整数')
        s.length = typed
      }
      const makeOne = () => {
        if (s.kind === TOOL_MODES[0].value) return generatePassword(passwordOptions(s))
        if (s.kind === 'passphrase') return generatePassphrase(passphraseOptions())
        if (s.kind === 'pin') return generatePin(s.pinLength)
        return uuidV4({ uppercase: s.uppercase, hyphens: s.hyphens })
      }
      const next = Array.from({ length: n }, makeOne)
      setValues(next)
      setErrorText('')
      setCopyStatus('')
      const previous = historyRef.current
      if (s.kind !== 'uuid' && previous.ready && previous.enabled === true && !previous.issue && !historyBusy.current) {
        const rows = [...next, ...previous.rows].slice(0, HISTORY_LIMIT)
        updateHistory({ rows })
        void writeHistory([{ op: 'set', key: HISTORY_KEY, value: rows }]).catch(async () => {
          const observed = await readHistory(kitRef.current?.settings.keepHistory).catch(() => null)
          if (historyRef.current.rows !== rows || historyBusy.current) return
          updateHistory({ ...(observed || {}), issue: '本地记录待核对，已暂停追加。' })
        })
      }
      if (copyAfter) void copy(formatted(next, s), next.length)
      if (isCompact()) {
        const layout = layoutRef.current
        conditionsFocus.current = { target: document.activeElement, top: layout?.scrollTop ?? 0 }
        requestAnimationFrame(() => {
          boardTitleRef.current?.scrollIntoView({ block: 'start' })
          boardTitleRef.current?.focus({ preventScroll: true })
        })
      }
    } catch (error) { setErrorText(error.message) }
  }, [passwordOptions, passphraseOptions])

  const generateRef = useRef(generate)
  generateRef.current = generate
  const setLengthClamped = useCallback(value => { setLengthDraft(null); setLength(clamp(value, 6, 128, 16)) }, [])
  const changeKind = useCallback(next => {
    if (next === stateRef.current.kind) return
    setValues([])
    setErrorText('')
    setCopyStatus('')
    setInspectText('')
    setKind(next)
  }, [])

  // —— 宿主适配器（latest-ref 桥接，等价原 PluginKit.create 配置）——//
  useEffect(() => {
    const kit = PluginKit.create({
      title: '密码工具箱',
      quickPlaceholder: '输入长度、UUID 或强度，回车生成',
      height: 540,
      prefs: true,
      defaults: {
        defaultLength: 16,
        avoidAmbiguous: false,
        maskResults: true,
        uuidUppercase: false,
        uuidHyphens: true,
        keepHistory: null,
      },
      onQuery(text) {
        const query = text.trim()
        quickIntent.current = null
        if (/strength|强度/i.test(query)) quickIntent.current = { kind: 'inspect' }
        else if (/uuid/i.test(query)) quickIntent.current = { kind: 'uuid' }
        else if (/^\d{1,3}$/.test(query)) quickIntent.current = { kind: TOOL_MODES[0].value, lengthDraft: query }
      },
      onAction(action) {
        if (action !== 'submit' || document.querySelector('[role="dialog"]')) return
        const intent = quickIntent.current
        if (intent) {
          changeKind(intent.kind)
          if (intent.lengthDraft !== undefined) setLengthDraft(intent.lengthDraft)
        }
        generateRef.current(false, intent)
      },
    })
    kitRef.current = kit
    const offSettings = kit.onSettings((settings, changed) => {
      if (!changed || changed === 'defaultLength') setLengthClamped(settings.defaultLength)
      if (!changed || changed === 'avoidAmbiguous') setAmbiguous(Boolean(settings.avoidAmbiguous))
      if (!changed || changed === 'maskResults') setMasked(settings.maskResults !== false)
      if (!changed || changed === 'uuidUppercase') setUppercase(Boolean(settings.uuidUppercase))
      if (!changed || changed === 'uuidHyphens') setHyphens(settings.uuidHyphens !== false)
    })
    const offClose = api?.onBeforeClose?.(() => historyQueue.current.catch(() => {}))
    const offSuspend = api?.onBeforeSuspend?.(() => historyQueue.current.catch(() => {}))
    const offEnter = api?.onEnter?.(({ code, payload }) => {
      const text = typeof payload === 'string' ? payload : payload?.text
      if (code === 'uuid' || text === 'uuid') changeKind('uuid')
      else if (code === 'password') changeKind('password')
      else if (code === 'inspect') changeKind('inspect')
      if (/^\d{1,3}$/.test(text || '')) setLengthClamped(Number(text))
    })
    const offDestroy = api?.onDestroy?.(() => {
      setValues([])
      updateHistory(HISTORY_FALLBACK)
      setInspectText('')
    })
    let alive = true
    void (async () => {
      const settings = await kit.ready
      try {
        const saved = await readHistory(settings.keepHistory)
        if (alive) updateHistory({ ...saved, ready: true })
      } catch {
        if (alive) updateHistory({ issue: '无法读取本地记录，已暂停追加。' })
      }
    })()
    return () => { alive = false; offSettings(); offEnter?.(); offClose?.(); offSuspend?.(); offDestroy?.(); kit.destroy?.() }
  }, [changeKind, setLengthClamped])

  // —— Enter 生成（等价原 document keydown）——//
  useEffect(() => {
    const onKeyDown = (e) => {
      if (
        e.key === 'Enter' &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.isComposing &&
        !e.repeat &&
        e.keyCode !== 229 &&
        !e.defaultPrevented &&
        !document.querySelector('[role="dialog"], [role="listbox"], [role="menu"]') &&
        e.target.closest?.('.pkgen') &&
        !e.target.closest?.('button, summary, select, [contenteditable="true"]') &&
        e.target.id !== 'inspect-input'
      ) {
        e.preventDefault()
        generateRef.current(e.shiftKey)
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [])

  const panelName = kind === 'inspect' ? 'inspect' : kind
  const genOnly = kind !== 'inspect'

  return (
    <main className="pkgen">
      <div className="layout" ref={layoutRef}>
        <aside className="params" aria-label="参数">
          <header className="app-bar">
            <span className="mode-icon" aria-hidden="true" dangerouslySetInnerHTML={{ __html: pkIcon(genOnly ? 'lock' : 'search', 19) }} />
            <Select className="mode-selector" ariaLabel="工具模式" options={TOOL_MODES} value={kind} onChange={changeKind} />
            <Button size="sm" className="pk-set-inline" onClick={() => setSettingsOpen(true)}>设置</Button>
          </header>
          <section className="panel" data-panel="password" hidden={panelName !== 'password'}>
            <div className="length-control">
              <label className="field-label" htmlFor="length-number">长度</label>
              <input id="length-number" type="number" min="6" max="128" value={lengthDraft ?? length}
                onChange={event => {
                  const raw = event.target.value
                  setLengthDraft(raw)
                  const next = Number(raw)
                  if (Number.isInteger(next) && next >= 6 && next <= 128) setLength(next)
                }} />
              <input id="length" type="range" min="6" max="128" value={length} aria-label="密码长度"
                onInput={event => setLengthClamped(event.target.value)} />
            </div>
            <div className="presets">
              {[12, 16, 24, 32, 64].map((n) => (
                <button type="button" key={n} data-length={n} aria-pressed={length === n && (lengthDraft === null || Number(lengthDraft) === n)} onClick={() => setLengthClamped(n)}>{n}</button>
              ))}
            </div>
            <fieldset>
              <legend>字符集</legend>
              <label><input id="lower" type="checkbox" checked={lower} onChange={(e) => setLower(e.target.checked)} /> 小写 a–z</label>
              <label><input id="upper" type="checkbox" checked={upper} onChange={(e) => setUpper(e.target.checked)} /> 大写 A–Z</label>
              <label><input id="digit" type="checkbox" checked={digit} onChange={(e) => setDigit(e.target.checked)} /> 数字 0–9</label>
              <label><input id="symbol" type="checkbox" checked={symbol} onChange={(e) => setSymbol(e.target.checked)} /> 符号 !@#</label>
            </fieldset>
            <Button size="sm" aria-expanded={advancedOpen} onClick={() => setAdvancedOpen(value => !value)}>高级</Button>
            {advancedOpen && <div className="advanced">
              <label className="check"><input id="ambiguous" type="checkbox" checked={ambiguous} onChange={event => setAmbiguous(event.target.checked)} /> 排除易混淆字符 O0oIl1|</label>
              <label className="field-label" htmlFor="exclude">自定义排除字符</label>
              <input id="exclude" aria-label="排除字符" placeholder='例如 {}[]/\' value={exclude}
                onChange={(e) => setExclude(e.target.value)} />
            </div>}
          </section>

          <section className="panel" data-panel="passphrase" hidden={panelName !== 'passphrase'}>
            <label className="field-label" htmlFor="words">单词数 <output id="words-value">{words}</output></label>
            <input id="words" type="range" min="2" max="12" value={words} aria-label="单词数"
              onInput={(e) => setWords(clamp(e.target.value, 2, 12, 4))} />
            <div className="presets">
              {[3, 4, 5, 6].map((n) => (
                <button key={n} data-words={n} onClick={() => setWords(n)}>{n} 词</button>
              ))}
            </div>
            <label className="field-label" htmlFor="phrase-separator">分隔符</label>
            <select id="phrase-separator" value={phraseSeparator} onChange={(e) => setPhraseSeparator(e.target.value)}>
              <option value="-">连字符 -</option>
              <option value=".">点 .</option>
              <option value="_">下划线 _</option>
              <option value=" ">空格</option>
              <option value="">无分隔</option>
            </select>
            <label className="check"><input id="phrase-capitalize" type="checkbox" checked={phraseCapitalize} onChange={(e) => setPhraseCapitalize(e.target.checked)} /> 首字母大写</label>
            <label className="check"><input id="phrase-number" type="checkbox" checked={phraseNumber} onChange={(e) => setPhraseNumber(e.target.checked)} /> 末尾追加两位数字</label>
            <p className="panel-note">内置 1500+ 英文短词，词表与拼接全部本地随机。</p>
          </section>

          <section className="panel" data-panel="pin" hidden={panelName !== 'pin'}>
            <label className="field-label" htmlFor="pin-length">位数 <output id="pin-length-value">{pinLength}</output></label>
            <input id="pin-length" type="range" min="4" max="16" value={pinLength} aria-label="PIN 位数"
              onInput={(e) => setPinLength(clamp(e.target.value, 4, 16, 6))} />
            <div className="presets">
              {[4, 6, 8, 12].map((n) => (
                <button key={n} data-pin={n} onClick={() => setPinLength(n)}>{n} 位</button>
              ))}
            </div>
            <p className="panel-note">纯数字。适合设备配对码、取件码等短窗口场景，不建议做主密码。</p>
          </section>

          <section className="panel" data-panel="uuid" hidden={panelName !== 'uuid'}>
            <p className="panel-note">
              随机 UUID v4，适合记录 ID、测试数据与本地开发。每个 UUID 携带约 122 位随机性。
            </p>
            <label className="check"><input id="uppercase" type="checkbox" checked={uppercase} onChange={(e) => setUppercase(e.target.checked)} /> 大写字母</label>
            <label className="check"><input id="hyphens" type="checkbox" checked={hyphens} onChange={(e) => setHyphens(e.target.checked)} /> 保留连字符</label>
            <label className="field-label" htmlFor="separator">批量复制格式</label>
            <select id="separator" value={separator} onChange={(e) => setSeparator(e.target.value)}>
              <option value="newline">每行一个</option>
              <option value="comma">逗号分隔</option>
              <option value="json">JSON 数组</option>
            </select>
          </section>

          <section className="panel" data-panel="inspect" hidden={panelName !== 'inspect'}>
            <label className="field-label" htmlFor="inspect-input">要检查的密码</label>
            <textarea
              id="inspect-input"
              rows="3"
              spellCheck="false"
              placeholder="输入或粘贴密码，分析只在本插件内进行"
              value={inspectText}
              onChange={(e) => setInspectText(e.target.value)}
            ></textarea>
            <p className="panel-note">完全本地分析：估算熵、覆盖字符类、常见结构弱点，不联网、不存储。</p>
          </section>

          <p id="entropy-line" className="panel-note" data-gen-only hidden={!genOnly}>{entropyLine}</p>

          {errorText && <p id="error" role="alert">{errorText}</p>}
        </aside>

        <section className="board">
          <div className="board-head">
            <h2 id="board-title" ref={boardTitleRef} tabIndex={-1}>{KIND_META[kind].title}</h2>
            <span id="result-count" className="muted">{values.length ? values.length + ' 条' : ''}</span>
            <div className="secret-result-tools" role="group" aria-label="生成结果操作">
              {values.length > 0 && <>
                <Button size="sm" onClick={() => void copy(formatted(values), values.length)}>复制全部</Button>
                <Button size="sm" onClick={() => { generateButtonRef.current?.focus(); setValues([]); setCopyStatus('') }}>清空</Button>
                <Button size="sm" className="return-conditions" onClick={() => {
                  const previous = conditionsFocus.current
                  if (layoutRef.current) layoutRef.current.scrollTop = previous?.top ?? 0
                  const target = previous?.target?.matches?.('.params :is(input,button)') ? previous.target : document.getElementById('length-number')
                  if (target?.isConnected && target.offsetWidth) target.focus({ preventScroll: true })
                  else generateButtonRef.current?.focus({ preventScroll: true })
                }}>返回条件</Button>
              </>}
            </div>
          </div>
          <div className="board-scroll">
            {!report && !values.length && (!history.length || !genOnly) && (
              <div className="pk-empty-state" role="status">
                <span>{genOnly ? '暂无生成结果' : '输入密码后查看强度'}</span>
                {genOnly && <p className="mode-shortcuts"><kbd>Enter</kbd> 生成 <kbd>Shift + Enter</kbd> 生成并复制</p>}
              </div>
            )}
            <div id="inspect-report" className="report" hidden={!report}>
              {report && (
                <>
                  <div className="verdict">
                    <span className="score-word" data-level={report.level}>{LEVEL_WORDS[report.level]}</span>
                    <span className="score-bits">≈ {report.bits} bits</span>
                  </div>
                  <div className="meter"><i data-level={report.level} style={{ width: Math.min(100, report.bits) + '%' }}></i></div>
                  <p className="crack-line">离线慢哈希场景下，估算破解时间 <b>{report.crack.value}</b></p>
                  {report.issues.length > 0 && (
                    <ul className="issues">
                      {report.issues.map((issue, i) => <li key={i}>{issue}</li>)}
                    </ul>
                  )}
                </>
              )}
            </div>
            <div id="results" className="results">
              {values.map((value, index) => <SecretRow key={index} value={value} index={index}
                masked={kind !== 'uuid' && masked} onCopy={() => void copy(value)} />)}
            </div>
            {genOnly && history.length > 0 && <details id="history-details" className="recent">
              <summary>生成历史 · {history.length} 条</summary>
              <div id="history">
                {history.map((value, index) => <SecretRow key={index} value={value} index={index} masked onCopy={() => void copy(value)} />)}
              </div>
            </details>}
          </div>
        </section>
      </div>

      <footer className="generation-footer">
        <div className="generation-policy">
          <span id="privacy">{!genOnly ? KIND_META.inspect.privacy : historyState.issue || (!historyState.ready ? '正在读取本地记录…' : historyState.enabled === true
            ? '本机保留最近 12 条生成记录' : history.length ? '已暂停追加，保留原有 ' + history.length + ' 条记录' : '生成结果保留到会话结束')}</span>
          {copyStatus && <span className="copy-status" role="status">{copyStatus}</span>}
        </div>
        {genOnly && <div className="generation-submit">
          <div className="quantity">
            <label htmlFor="count">数量</label>
            <input id="count" type="number" min="1" max="100" value={count}
              onChange={event => setCount(event.target.value === '' ? '' : Number(event.target.value))} />
          </div>
          <div className="gen-actions">
            <button type="button" className="pk-btn pk-btn-primary" id="generate" ref={generateButtonRef} disabled={generateDisabled} onClick={() => generate()}>生成</button>
            <Button id="generate-copy" disabled={generateDisabled} onClick={() => generate(true)}>生成并复制</Button>
          </div>
        </div>}
      </footer>
      <SettingsDialog open={settingsOpen} onClose={() => { if (!historyBusy.current) setSettingsOpen(false) }}
        settings={kitRef.current?.settings ?? {}} onChange={(key, value) => void kitRef.current?.setPref(key, value)}
        history={{ ...historyState, count: history.length, saving: historySaving, error: historyError }}
        onKeepHistory={enabled => {
          setHistoryError('')
          if (enabled) void changeHistory('enable')
          else setHistoryConfirm('disable')
        }}
        onClearHistory={() => { setHistoryError(''); setHistoryConfirm('clear') }} />
      {historyConfirm && <Dialog open onOpenChange={open => { if (!open && !historyBusy.current) setHistoryConfirm(null) }}>
        <DialogOverlay />
        <DialogContent className="history-confirm" data-input-context="overlay">
          <DialogTitle>{historyConfirm === 'disable' ? '关闭并清空本地记录' : '清空历史'}</DialogTitle>
          <DialogDescription>{'将清除本机的 ' + history.length + ' 条生成记录。'}</DialogDescription>
          {historyError && <p role="alert">{historyError}</p>}
          <div className="history-confirm-actions">
            <Button disabled={historySaving} onClick={() => setHistoryConfirm(null)}>取消</Button>
            <Button variant="danger" disabled={historySaving} onClick={() => void changeHistory(historyConfirm)}>{historySaving ? '处理中…' : '确认清空'}</Button>
          </div>
        </DialogContent>
      </Dialog>}
    </main>
  )
}

/** 遮罩由本行的显式操作控制，焦点离开该行立即恢复。 */
function SecretRow({ value, index, masked, onCopy }) {
  const [revealedValue, setRevealedValue] = useState(null)
  const shown = revealedValue === value
  return (
    <div className="secret-row" onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget)) setRevealedValue(null)
    }}>
      <span className="secret">{!masked || shown ? value : '•'.repeat(value.length)}</span>
      {masked && <Button size="sm" aria-pressed={shown} onClick={() => setRevealedValue(shown ? null : value)}>{shown ? '隐藏' : '显示'}</Button>}
      <Button size="sm" aria-label={'复制第 ' + (index + 1) + ' 条'} onClick={onCopy}>复制</Button>
    </div>
  )
}
