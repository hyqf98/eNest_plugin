/** 编解码面板：处理快捷入口、最近转换和用户选定的复制、导出操作。 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { pkIcon } from '@enest/plugin-kit/icons'
import { logDebug, errorText } from '@enest/plugin-kit/log'
import { Button, MoreMenu, Select, SettingsGear } from '../ui/index.jsx'
import { SettingsDialog } from './SettingsDialog.jsx'
import { useConversion } from './useConversion.js'
import {
  MODES,
  HISTORY_KEY,
  HISTORY_TEXT_LIMIT,
  pushHistory,
  normalizeHistory,
  formatHistoryTime,
} from '../js/core.mjs'

const api = window.enest || window.zapi
const defaults = { defaultMode: 'base64', liveConversion: true, strictUtf8: true }
const count = text => text ? text.length + ' 字符 · ' + new TextEncoder().encode(text).length + ' B' : ''
const bytesLabel = size =>
  size >= 1024 * 1024 ? (size / 1024 / 1024).toFixed(1) + ' MB' : size >= 1024 ? (size / 1024).toFixed(1) + ' KB' : size + ' B'

export function App() {
  const kitRef = useRef(null)
  const inputRef = useRef(null)
  const fileInputRef = useRef(null)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [history, setHistory] = useState([])
  const historyRef = useRef([])
  const historyRevision = useRef(0)
  const historyReady = useRef(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [settings, setSettings] = useState(defaults)
  const live = settings.liveConversion !== false
  const { view, change, pickMode, applyDefault, run, paste, importFile, cancel } = useConversion(kitRef)
  const { mode, direction, input, batch, result } = view
  const { output = '', rows: batchRows, status, error, file } = result ?? {}
  const fileChip = result?.imported ? file : null
  const inSize = useMemo(() => count(input), [input])
  const outSize = useMemo(() => fileChip ? bytesLabel(fileChip.size) : count(output), [fileChip, output])
  const canSwap = output && mode !== 'jwt' && !(mode === 'dataurl' && direction === 'decode')
    && !batchRows?.some(row => !row.ok || row.value.includes('\n'))

  const saveHistory = useCallback(rows => {
    historyRef.current = rows
    setHistory(rows)
    kitRef.current.save(HISTORY_KEY, rows).catch(error => logDebug('history', `转换历史保存失败：${errorText(error)}`))
  }, [])

  const remember = useCallback(async (snapshot, revision) => {
    const { input, mode, direction, batch } = snapshot
    if (!input || input.length > HISTORY_TEXT_LIMIT || mode === 'jwt') return
    if (!(await historyReady.current) || historyRevision.current !== revision) return
    const entry = { source: 'input', text: input, mode, direction, batch, at: Date.now() }
    saveHistory(pushHistory(historyRef.current, entry))
  }, [saveHistory])

  const sendResult = useCallback(async (action, snapshot) => {
    if (!snapshot?.result?.output) return
    const { file, output } = snapshot.result
    const kit = kitRef.current
    const revision = historyRevision.current
    try {
      if (action === 'copy') {
        await kit.copy(output)
      } else if (action === 'file') {
        if (!file || !(await kit.saveFile(file.name, file.dataUrl))?.ok) return
      } else if (!(await kit.saveText(`codec-${snapshot.mode}.txt`, output))?.ok) return
      await remember(snapshot, revision)
    } catch (error) {
      kit.toast(error.message, 'error')
    }
  }, [remember])

  const clear = useCallback(() => {
    change({ input: '' })
    inputRef.current?.focus()
  }, [change])

  const swap = () => {
    if (!canSwap) return
    void remember(view, historyRevision.current)
    change({ input: output, direction: direction === 'encode' ? 'decode' : 'encode' })
  }

  const recallHistory = row => {
    setHistoryOpen(false)
    const options = { mode: row.mode, direction: row.direction, batch: row.batch === true }
    if (row.source === 'input') change({ ...options, input: row.text })
    else change({ ...options, input: '', result: { output: row.text, status: '这条旧记录只保留了结果' } })
    inputRef.current?.focus()
  }

  const modeHelp =
    mode === 'jwt'
      ? '只查看，不验证签名'
      : mode === 'query'
        ? '解码 URL；编码二维字符串数组'
        : mode === 'dataurl'
          ? '解码 Data URL；编码文本'
          : 'UTF-8'
  const placeholder =
    mode === 'query'
      ? direction === 'decode'
        ? 'https://example.com/?key=value'
        : '[["key","value"]]'
      : mode === 'jwt'
        ? '粘贴 JWT，离线查看 Header / Payload'
        : mode === 'dataurl'
          ? fileChip ? '输入文本可替换当前文件' : '输入文本或 Data URL，也可选择文件'
          : '输入或粘贴需要转换的内容'

  useEffect(() => {
    const onKey = event => {
      if (event.isComposing || event.defaultPrevented || document.querySelector('[role="dialog"], [role="menu"], [role="listbox"]')) return
      if (event.key === 'Escape') setHistoryOpen(false)
      if (!event.metaKey && !event.ctrlKey) return
      if (event.key === 'Enter') {
        event.preventDefault()
        const snapshot = run()
        if (!event.shiftKey) void sendResult('copy', snapshot)
      }
      if (event.key.toLowerCase() === 'u') {
        event.preventDefault()
        setHistoryOpen(open => !open)
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [run, sendResult])

  useEffect(() => {
    if (!historyOpen) return
    const onClick = event => {
      if (!event.target.closest('#history-panel, #history')) setHistoryOpen(false)
    }
    document.addEventListener('pointerdown', onClick)
    return () => document.removeEventListener('pointerdown', onClick)
  }, [historyOpen])

  useEffect(() => {
    const kit = PluginKit.create({
      title: '编解码',
      quickPlaceholder: '输入待转换文本',
      height: 490,
      prefs: true,
      defaults,
      onQuery(value) {
        change({ input: value })
      },
      onAction(action) {
        if (action === 'submit') void sendResult('copy', run())
        else if (action === 'clear') clear()
      },
    })
    kitRef.current = kit
    kit.onSettings((values, key) => {
      setSettings({ ...values })
      if (key === 'liveConversion' && !values.liveConversion) cancel()
      else if (key === 'liveConversion' || key === 'strictUtf8') run()
    })
    const handleEnter = ({ code, payload }) => {
      const text = typeof payload === 'string' ? payload : payload?.text
      if (code && Object.hasOwn(MODES, code)) {
        pickMode(code, text)
      } else if (typeof text === 'string') change({ input: text })
      inputRef.current?.focus()
    }
    const offEnter = api?.onEnter?.(handleEnter)
    const initialCode = api?.getEnterCode?.()
    if (initialCode) handleEnter({ code: initialCode })
    let alive = true
    void kit.ready.then(() => {
      if (alive && Object.hasOwn(MODES, kit.settings.defaultMode)) applyDefault(kit.settings.defaultMode)
    })
    const revision = historyRevision.current
    historyReady.current = kit.load(HISTORY_KEY, []).then(value => {
      if (!alive || revision !== historyRevision.current) return true
      historyRef.current = normalizeHistory(value)
      setHistory(historyRef.current)
      return true
    }).catch(error => {
      logDebug('history', `转换历史读取失败：${errorText(error)}`)
      return false
    })
    return () => {
      alive = false
      historyRevision.current++
      offEnter?.()
      kit.destroy()
    }
  }, [applyDefault, cancel, change, clear, pickMode, run, sendResult])

  return (
    <main className="codec">
      <div className="chrome">
        <header className="topbar">
          <Select
            className="modes"
            ariaLabel="转换类型"
            value={mode}
            options={Object.entries(MODES).map(([key, label]) => ({ value: key, label }))}
            onChange={pickMode}
          />
          <div className="segmented dir" role="group" aria-label="方向" hidden={mode === 'jwt'}>
            <button
              id="dir-enc"
              type="button"
              className={direction === 'encode' ? 'active' : undefined}
              aria-pressed={direction === 'encode'}
              onClick={() => direction !== 'encode' && change({ direction: 'encode' })}
            >
              编码 →
            </button>
            <button
              id="dir-dec"
              type="button"
              className={direction === 'decode' ? 'active' : undefined}
              aria-pressed={direction === 'decode'}
              onClick={() => direction !== 'decode' && change({ direction: 'decode' })}
            >
              ← 解码
            </button>
          </div>
          <MoreMenu label={batch ? '逐行' : live ? '即时' : '选项'} ariaLabel="转换选项" buttonClassName="pk-btn-sm"
            items={[
              { key: 'live', label: '即时转换', as: 'check', checked: live, onCheckedChange: value => kitRef.current.setPref('liveConversion', value) },
              { key: 'batch', label: '逐行转换', as: 'check', checked: batch, onCheckedChange: value => change({ batch: value }) },
            ]} />
          <span id="mode-help" className="hint">{modeHelp}</span>
          <span className="flex"></span>
          <SettingsGear className="pk-set-inline" onClick={() => setSettingsOpen(true)} />
          <Button
            id="history"
            variant="ghost"
            aria-haspopup="true"
            aria-expanded={historyOpen}
            onClick={() => setHistoryOpen(!historyOpen)}
          >
            最近
          </Button>
          <input
            id="file-input"
            ref={fileInputRef}
            type="file"
            hidden
            onChange={event => {
              const file = event.target.files?.[0]
              event.target.value = ''
              if (file) void importFile(file)
            }}
          />
          <div id="history-panel" className="history" hidden={!historyOpen}>
            <div className="history-head">
              <span className="history-title">最近转换</span>
              <Button
                id="history-clear"
                size="sm"
                variant="ghost"
                onClick={() => {
                  historyRevision.current++
                  saveHistory([])
                }}
              >
                清空记录
              </Button>
            </div>
            <ul id="history-list" hidden={!history.length}>
              {history.map((row, index) => (
                <li key={row.at + '-' + index}>
                  <button type="button" className="history-item" onClick={() => recallHistory(row)}>
                    <code className="history-text">{row.text.replace(/\s+/g, ' ').slice(0, 60)}</code>
                    <span className="history-meta">
                      {MODES[row.mode]} · {row.batch ? '逐行' : ''}{row.direction === 'encode' ? '编码' : '解码'} · {formatHistoryTime(row.at)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            <div id="history-empty" className="pk-empty-state" hidden={history.length > 0}>
              <strong className="pk-empty-title">暂无转换记录</strong>
              <p className="pk-empty-hint">复制、导出或回填后记录原文。文件、JWT 和超过 {HISTORY_TEXT_LIMIT} 个字符的文本不记录。</p>
            </div>
          </div>
        </header>
      </div>

      <section className="panes">
        <div className="pane">
          <div className="pane-head">
            <label htmlFor="input">输入</label>
            <button
              id="file-chip"
              type="button"
              className="chipfile"
              hidden={!fileChip}
              title={fileChip ? `另存 ${fileChip.name} · ${bytesLabel(fileChip.size)}` : undefined}
              onClick={() => sendResult('file', view)}
            >
              {fileChip?.name}
            </button>
            <span id="in-size" className="hint num">{inSize}</span>
            <Button id="file-btn" size="sm" variant="ghost" title="选择文件，生成 Data URL" hidden={mode !== 'dataurl'}
              onClick={() => fileInputRef.current?.click()}>选文件</Button>
            <Button id="paste" size="sm" variant="ghost" onClick={paste}>粘贴</Button>
            <button id="clear" type="button" className="pk-iconbtn" onClick={clear} aria-label="清空输入" title="清空输入"
              dangerouslySetInnerHTML={{ __html: pkIcon('trash') }} />
          </div>
          <textarea
            id="input"
            ref={inputRef}
            spellCheck="false"
            placeholder={placeholder}
            value={input}
            onChange={event => change({ input: event.target.value }, true)}
          ></textarea>
        </div>
        <div className="pane">
          <div className="pane-head">
            <label htmlFor="output">结果</label>
            <span id="out-size" className="hint num">{outSize}</span>
            <div className="pk-float-tools codec-result-tools" role="group" aria-label="转换和结果操作">
              <Button id="run" size="sm" variant="primary" onClick={run}>执行</Button>
              <button id="copy" type="button" className="pk-iconbtn" disabled={!output}
                aria-label="复制结果" title="复制结果"
                onClick={() => sendResult('copy', view)}
                dangerouslySetInnerHTML={{ __html: pkIcon('copy') }} />
              <MoreMenu ariaLabel="结果操作" buttonClassName="pk-btn-sm" items={[
                { key: 'save-file', label: '存为文件', disabled: !file, onSelect: () => sendResult('file', view) },
                { key: 'export', label: '导出', disabled: !output, onSelect: () => sendResult('export', view) },
              ]} />
              <button type="button" className="pk-iconbtn" aria-label="回填反转" title="回填结果并切换方向"
                disabled={!canSwap} onClick={swap} dangerouslySetInnerHTML={{ __html: pkIcon('convert') }} />
            </div>
          </div>
          <textarea
            id="output"
            readOnly
            spellCheck="false"
            placeholder="转换结果"
            aria-live="polite"
            value={output}
          ></textarea>
          <div id="batch-list" className="batch" role="region" aria-label="逐行结果" aria-live="polite" tabIndex={0} hidden={!batchRows}>
            {batchRows?.map(row => (
              <div key={row.line} className={'batch-row' + (row.ok ? '' : ' bad')}>
                <span className="batch-line num">{String(row.line)}</span>
                <code>{row.value}</code>
              </div>
            ))}
          </div>
        </div>
      </section>

      {error && (
        <div id="error" role="alert">
          <span>转换失败：{error.message}</span>
          {error.index > 0 && (
            <button
              type="button"
              className="err-locate"
              onClick={() => {
                const field = inputRef.current
                field?.focus()
                field?.setSelectionRange(error.index, error.index + 1)
              }}
            >
              定位第 {error.index + 1} 个字符
            </button>
          )}
        </div>
      )}
      <footer>
        <span id="status">{status}</span>
      </footer>
      <SettingsDialog
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        settings={settings}
        onChange={(key, value) => kitRef.current.setPref(key, value)}
      />
    </main>
  )
}
